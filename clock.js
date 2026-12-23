/*
 * Clock offset estimation (NTP-style) and gentle playback drift correction.
 * Pure functions, shared by browser and Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MLClock = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * One ping/pong exchange.
   * t0: local send time, serverTime: server time on reply, t1: local receive time.
   * offset = serverTime - midpoint(t0, t1)   (server = local + offset)
   */
  function sampleFromPong(t0, serverTime, t1) {
    var rtt = Math.max(0, t1 - t0);
    return { offset: serverTime - (t0 + t1) / 2, rtt: rtt, at: t1 };
  }

  /**
   * Robust estimate: keep the lowest-RTT half of the samples (least network
   * jitter), return the median of their offsets.
   */
  function estimateOffset(samples) {
    if (!samples || samples.length === 0) return null;
    var sorted = samples.slice().sort(function (a, b) { return a.rtt - b.rtt; });
    var keep = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
    var offsets = keep.map(function (s) { return s.offset; }).sort(function (a, b) { return a - b; });
    var mid = Math.floor(offsets.length / 2);
    var median = offsets.length % 2 ? offsets[mid] : (offsets[mid - 1] + offsets[mid]) / 2;
    return { offset: median, rtt: keep[0].rtt, samples: samples.length };
  }

  /** Small stateful helper around the pure functions above. */
  function ClockSync(maxSamples, nowFn) {
    this.maxSamples = maxSamples || 8;
    this.samples = [];
    this.estimate = null;
    this.now = nowFn || function () {
      if (typeof performance !== 'undefined' && performance.timeOrigin) return performance.timeOrigin + performance.now();
      return Date.now();
    };
  }
  ClockSync.prototype.addPong = function (t0, serverTime, t1) {
    this.samples.push(sampleFromPong(t0, serverTime, t1 == null ? this.now() : t1));
    if (this.samples.length > this.maxSamples) this.samples.shift();
    this.estimate = estimateOffset(this.samples);
    return this.estimate;
  };
  ClockSync.prototype.offset = function () { return this.estimate ? this.estimate.offset : 0; };
  ClockSync.prototype.serverNow = function () { return this.now() + this.offset(); };
  ClockSync.prototype.toLocal = function (serverTime) { return serverTime - this.offset(); };
  ClockSync.prototype.reset = function () { this.samples = []; this.estimate = null; };

  /**
   * Decide how to correct a playing video.
   * expectedSec: where playback should be (from the shared clock)
   * actualSec: video.currentTime
   * Returns { action: 'seek', to } for large errors, otherwise
   * { action: 'rate', rate } with a proportional, clamped playbackRate nudge.
   */
  function computeDriftCorrection(expectedSec, actualSec, opts) {
    opts = opts || {};
    var hard = opts.hardSeekThresholdSec != null ? opts.hardSeekThresholdSec : 0.5;
    var soft = opts.softThresholdSec != null ? opts.softThresholdSec : 0.03;
    var maxAdj = opts.maxRateAdjust != null ? opts.maxRateAdjust : 0.05;
    var gain = opts.gain != null ? opts.gain : 0.5; // rate change per second of error
    var diff = expectedSec - actualSec; // >0 : video is behind -> speed up
    var abs = Math.abs(diff);
    if (abs >= hard) return { action: 'seek', to: Math.max(0, expectedSec), drift: diff };
    if (abs <= soft) return { action: 'rate', rate: 1, drift: diff };
    var adj = Math.max(-maxAdj, Math.min(maxAdj, diff * gain));
    return { action: 'rate', rate: Math.round((1 + adj) * 1000) / 1000, drift: diff };
  }

  return { sampleFromPong: sampleFromPong, estimateOffset: estimateOffset, ClockSync: ClockSync, computeDriftCorrection: computeDriftCorrection };
});
