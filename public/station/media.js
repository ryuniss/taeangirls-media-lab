/* global MLClock */
/*
 * Media layer: animations (MP4 or optional GLB), individual video, finale
 * segment with clock-scheduled start and gentle drift correction.
 * Missing / broken assets fall back to clearly labeled PLACEHOLDER screens
 * so the exhibition flow never blocks.
 */
(function () {
  'use strict';

  function MediaLayer(opts) {
    this.role = opts.role;
    this.cfg = opts.stationConfig;
    this.syncCfg = opts.syncConfig || {};
    this.finaleCfg = opts.finaleConfig || {};
    this.clock = opts.clock;
    this.onError = opts.onError || function () {};
    this.onAutoplayBlocked = opts.onAutoplayBlocked || function () {};
    this.animVideo = document.getElementById('animVideo');   // the visible player
    this.spareVideo = document.getElementById('animVideoNext');
    this.switching = false;  // true until the requested clip has a decoded frame
    this.mainVideo = document.getElementById('mainVideo');
    this.canvas = document.getElementById('placeholder');
    this.glbLayer = document.getElementById('glbLayer');
    this.ctx2d = this.canvas.getContext('2d');
    this.placeholderTimer = null;
    this.placeholderRaf = null;
    this.watchdog = null;
    this.driftTimer = null;
    this.finaleStartTimer = null;
    this.glb = null;
    this.token = 0;          // invalidates callbacks of superseded playback
    this.playback = { kind: null, drift: null, rate: 1, placeholder: false };
    this.missing = {};
    this.audioUnlocked = false;
    this.finaleAudio = (this.finaleCfg.audioRoles || ['center']).indexOf(this.role) !== -1;
  }

  MediaLayer.prototype.show = function (which) {
    this.animVideo.classList.toggle('hidden', which !== 'anim');
    this.spareVideo.classList.toggle('hidden', which !== 'anim');
    this.mainVideo.classList.toggle('hidden', which !== 'main');
    this.canvas.classList.toggle('hidden', which !== 'placeholder');
    this.glbLayer.classList.toggle('hidden', which !== 'glb');
  };

  MediaLayer.prototype.clearTimers = function () {
    clearTimeout(this.placeholderTimer); this.placeholderTimer = null;
    if (this.placeholderRaf) cancelAnimationFrame(this.placeholderRaf); this.placeholderRaf = null;
    clearInterval(this.watchdog); this.watchdog = null;
    clearInterval(this.driftTimer); this.driftTimer = null;
    clearTimeout(this.finaleStartTimer); this.finaleStartTimer = null;
  };

  MediaLayer.prototype.src = function (p) { return '/' + String(p).replace(/^\/+/, ''); };

  /** Draws a labeled placeholder; `subtitle` may be a function returning text (animated). */
  MediaLayer.prototype.drawPlaceholder = function (title, subtitle, hue) {
    var self = this;
    var c = this.ctx2d; var W = this.canvas.width; var H = this.canvas.height;
    this.show('placeholder');
    var t0 = performance.now();
    function frame() {
      var t = (performance.now() - t0) / 1000;
      c.fillStyle = {left:'#ffe5cf',center:'#ffe2eb',right:'#e0ebff'}[self.role];
      c.fillRect(0,0,W,H);
      if (!self.playback.kind.startsWith('animation:')) {
        c.fillStyle = '#462842'; c.font = '86px Jua, "Apple SD Gothic Neo", sans-serif'; c.textAlign = 'center';
        c.fillText(self.playback.kind === 'individual' ? '네 그림 속으로 가 볼까?' : '우리 다시 만나자!', W/2,H/2+10*Math.sin(t*2));
      }
      self.placeholderRaf = requestAnimationFrame(frame);
    }
    if (this.placeholderRaf) cancelAnimationFrame(this.placeholderRaf);
    frame();
  };

  /** Try to play a <video>; resolves true/false. Handles autoplay rejections. */
  MediaLayer.prototype.tryPlay = function (video, wantsAudio) {
    var self = this;
    video.muted = !wantsAudio;
    var p;
    try { p = video.play(); } catch (e) { return Promise.resolve(false); }
    if (!p || !p.then) return Promise.resolve(true);
    return p.then(function () { return true; }, function (err) {
      if (err && err.name === 'NotAllowedError' && !video.muted) {
        // Autoplay with sound blocked: keep the show running muted, ask for one click.
        video.muted = true;
        self.onAutoplayBlocked();
        return video.play().then(function () { return true; }, function () { return false; });
      }
      return false;
    });
  };

  MediaLayer.prototype.unlockAudio = function () {
    this.audioUnlocked = true;
    if (!this.mainVideo.paused && this.mainVideo.dataset.wantsAudio === '1') this.mainVideo.muted = false;
  };

  // ---------------------------------------------------------------- animations

  /**
   * Play an animation state clip. onDone fires once for non-looping clips
   * (greeting / recognized). Returns nothing.
   */
  MediaLayer.prototype.playAnimation = function (name, onDone) {
    var self = this;
    var token = ++this.token;
    this.clearTimers();
    this.stopMain();
    var spec = (this.cfg.animations || {})[name];
    this.switching = false;
    var done = function () { if (token === self.token && onDone) { var f = onDone; onDone = null; f(); } };
    this.playback = { kind: 'animation:' + name, drift: null, rate: 1, placeholder: false };

    if (!spec || !spec.src) return this.animPlaceholder(name, spec, done, token);
    if (spec.type === 'glb') {
      this.show('glb');
      this.loadGlb().then(function (glb) {
        if (token !== self.token) return;
        return glb.play(self.src(spec.src), spec.clip || name, !!spec.loop, done);
      }).catch(function (e) {
        if (token !== self.token) return;
        self.reportMissing(spec.src, e);
        self.animPlaceholder(name, spec, done, token);
      });
      return;
    }
    // Load into the spare player. Whatever is on screen stays there until the
    // new clip has a frame, so changing clips never exposes the black stage.
    var old = this.animVideo;
    var v = this.spareVideo;
    old.onended = null; old.onerror = null;
    this.switching = true;
    v.loop = !!spec.loop;
    v.muted = true;
    v.onerror = function () {
      if (token !== self.token) return;
      self.switching = false;
      self.reportMissing(spec.src, v.error);
      self.animPlaceholder(name, spec, done, token);
    };
    v.onended = function () { if (!spec.loop) done(); };
    var url = this.src(spec.src);
    if (v.getAttribute('src') !== url) { v.src = url; } else { try { v.currentTime = 0; } catch (e) { /* ignore */ } }
    v.classList.remove('hidden');
    var reveal = function () {
      if (token !== self.token || !self.switching) return;
      self.switching = false;
      self.animVideo = v; self.spareVideo = old;
      v.style.zIndex = 0; old.style.zIndex = -1;
      self.show('anim');
      old.pause();
    };
    this.tryPlay(v, false).then(function (ok) { if (!ok) reveal(); });
    (function waitForFrame() {
      if (token !== self.token || !self.switching) return;
      if (v.readyState >= 2 && !v.seeking && v.currentTime > 0) reveal();
      else requestAnimationFrame(waitForFrame);
    })();
    // Safety: a non-looping clip that never ends (decode stall) still completes.
    if (!spec.loop) this.placeholderTimer = setTimeout(done, (spec.maxDurationSec || 20) * 1000);
  };

  MediaLayer.prototype.animPlaceholder = function (name, spec, done, token) {
    var self = this;
    this.playback.placeholder = true;
    var hue = { idle: 210, greeting: 160, detecting: 45, recognized: 120, waiting: 280 }[name] || 0;
    this.drawPlaceholder(this.role + ' / ' + name + ' 애니메이션', (spec && spec.src) ? spec.src : '(설정 없음)', hue);
    var loop = spec ? !!spec.loop : (name === 'idle' || name === 'detecting' || name === 'waiting');
    if (!loop) this.placeholderTimer = setTimeout(function () { if (token === self.token) done(); }, 2500);
  };

  MediaLayer.prototype.loadGlb = function () {
    if (!this.glb) {
      var layer = this.glbLayer;
      this.glb = import('/station/glb.js').then(function (mod) { return mod.createGlbPlayer(layer); });
    }
    return this.glb;
  };

  // ----------------------------------------------------------- individual video

  MediaLayer.prototype.stopMain = function () {
    var v = this.mainVideo;
    v.onended = null; v.onerror = null; v.ontimeupdate = null;
    try { v.pause(); } catch (e) { /* ignore */ }
    v.playbackRate = 1;
    v.classList.remove('finale');
  };

  // Decode the first frame under the existing character layer during approach.
  MediaLayer.prototype.prepareIndividual = function () {
    const spec = this.cfg.individualVideo;
    if (!spec || !spec.src) return;
    this.stopMain();
    this.mainVideo.preload = 'auto';
    this.mainVideo.src = this.src(spec.src);
  };

  MediaLayer.prototype.playIndividual = function (onDone) {
    var self = this;
    var token = ++this.token;
    this.clearTimers();
    var spec = this.cfg.individualVideo || {};
    var finished = false;
    var done = function () { if (!finished && token === self.token) { finished = true; self.currentDone = null; self.clearTimers(); onDone(); } };
    this.currentDone = done;
    this.playback = { kind: 'individual', drift: null, rate: 1, placeholder: false };
    var fallback = function (err) {
      if (token !== self.token) return;
      self.reportMissing(spec.src, err);
      self.playback.placeholder = true;
      var dur = spec.placeholderDurationSec || 8;
      var end = performance.now() + dur * 1000;
      self.drawPlaceholder(self.role + ' 개별 영상 (individual MP4)', function () { return Math.max(0, (end - performance.now()) / 1000).toFixed(1) + 's'; }, 20);
      self.placeholderTimer = setTimeout(done, dur * 1000);
    };
    if (!spec.src) return fallback(new Error('individualVideo.src not configured'));
    var v = this.mainVideo;
    this.stopMain();
    v.dataset.wantsAudio = spec.muted ? '0' : '1';
    v.loop = false;
    v.onerror = function () { fallback(v.error); };
    v.onended = done;
    if (v.error || v.getAttribute('src') !== this.src(spec.src)) v.src = this.src(spec.src);
    else if (v.currentTime > 0) v.currentTime = 0;
    // Keep the character on screen until the film has a frame to show.
    v.classList.remove('hidden');
    (function waitForFrame() {
      if (token !== self.token || self.playback.placeholder) return;
      if (v.readyState >= 2 && !v.seeking && v.currentTime > 0) self.show('main');
      else requestAnimationFrame(waitForFrame);
    })();
    this.tryPlay(v, !spec.muted).then(function (ok) { if (!ok && token === self.token) fallback(new Error('play() failed')); });
    // Watchdog: if playback stalls for 15s, move on so the exhibition never hangs.
    var last = -1; var stalled = 0;
    this.watchdog = setInterval(function () {
      if (token !== self.token || self.playback.placeholder) return;
      if (v.currentTime === last) stalled += 1; else stalled = 0;
      last = v.currentTime;
      if (stalled >= 15) { self.onError('individual video stalled; skipping'); done(); }
    }, 1000);
  };

  // --------------------------------------------------------------------- finale

  /** Preload the finale segment. Resolves { duration, placeholder }. */
  MediaLayer.prototype.preloadFinale = function () {
    var self = this;
    var token = ++this.token;
    this.clearTimers();
    var src = this.cfg.finaleSegment;
    var fallbackDur = this.finaleCfg.durationSec || 60;
    this.finalePlaceholder = false;
    this.stopMain();
    // Keep the waiting animation visible while loading.
    return new Promise(function (resolve) {
      var v = self.mainVideo;
      var settled = false;
      var failed = function () { finish(true, v.error); };
      var finish = function (placeholder, err) {
        if (settled) return; settled = true;
        clearTimeout(timer);
        v.oncanplaythrough = null; v.removeEventListener('error', failed);
        if (placeholder) { self.reportMissing(src, err); self.finalePlaceholder = true; }
        var d = (!placeholder && isFinite(v.duration) && v.duration > 0) ? v.duration : fallbackDur;
        self.finaleDuration = d;
        resolve({ duration: d, placeholder: placeholder, superseded: token !== self.token });
      };
      if (!src) return finish(true, new Error('finaleSegment not configured'));
      var timer = setTimeout(function () {
        // Slow disk: accept partially buffered media if it can at least start.
        if (v.readyState >= 2) finish(false); else finish(true, new Error('preload timeout'));
      }, 15000);
      // A listener, because starting the waiting clip clears v.onerror.
      v.addEventListener('error', failed);
      v.oncanplaythrough = function () { finish(false); };
      v.preload = 'auto';
      v.loop = false;
      v.dataset.wantsAudio = self.finaleAudio ? '1' : '0';
      v.muted = true; // muted while preloading
      v.src = self.src(src);
      v.load();
    });
  };

  /**
   * Start finale at serverStartAt (coordinator clock). Late joiners seek in.
   * onEnded fires once when playback finishes.
   */
  MediaLayer.prototype.startFinale = function (serverStartAt, onEnded) {
    var self = this;
    var token = ++this.token;
    this.clearTimers();
    var clock = this.clock;
    var duration = this.finaleDuration || this.finaleCfg.durationSec || 60;
    var ended = false;
    var end = function () { if (!ended && token === self.token) { ended = true; self.clearTimers(); onEnded(); } };
    var elapsed = function () { return (clock.serverNow() - serverStartAt) / 1000; };
    this.playback = { kind: 'finale', drift: null, rate: 1, placeholder: !!this.finalePlaceholder, startAt: serverStartAt };

    if (this.finalePlaceholder) {
      var startPh = function () {
        if (token !== self.token) return;
        self.drawPlaceholder(self.role + ' 피날레 세그먼트 (1920x1080)', function () {
          var e = elapsed();
          return 'T = ' + (e < 0 ? '-' : '') + Math.abs(e).toFixed(2) + 's / ' + duration.toFixed(1) + 's  (공통 시계)';
        }, { left: 0, center: 120, right: 240 }[self.role] || 0);
        self.driftTimer = setInterval(function () { if (elapsed() >= duration) end(); }, 100);
      };
      startPh();
      return;
    }

    var v = this.mainVideo;
    v.classList.add('finale');
    v.onended = end;
    v.onerror = function () { self.onError('finale playback error'); };
    try { v.currentTime = 0; } catch (e) { /* ignore */ }

    var begin = function () {
      if (token !== self.token) return;
      var e = elapsed();
      if (e > 0.05) { try { v.currentTime = Math.min(e, Math.max(0, duration - 0.1)); } catch (x) { /* ignore */ } }
      self.show('main');
      self.tryPlay(v, self.finaleAudio);
      self.driftTimer = setInterval(function () {
        if (token !== self.token) return;
        var exp = elapsed();
        if (exp >= duration + 1.0) { end(); return; }
        if (v.paused || v.seeking || v.readyState < 2) return;
        var c = MLClock.computeDriftCorrection(exp, v.currentTime, self.syncCfg);
        self.playback.drift = c.drift;
        if (c.action === 'seek') { try { v.currentTime = c.to; } catch (x) { /* ignore */ } v.playbackRate = 1; }
        else if (v.playbackRate !== c.rate) v.playbackRate = c.rate;
        self.playback.rate = v.playbackRate;
      }, 500);
    };

    // Coarse timeout, then a tight rAF wait for the exact moment.
    var waitMs = -elapsed() * 1000;
    if (waitMs <= 0) return begin();
    var spin = function () {
      if (token !== self.token) return;
      if (elapsed() >= -0.004) begin(); else requestAnimationFrame(spin);
    };
    this.finaleStartTimer = setTimeout(spin, Math.max(0, waitMs - 120));
  };

  MediaLayer.prototype.showBlank = function () {
    this.token++;
    this.clearTimers();
    this.stopMain();
    this.switching = false;
    try { this.animVideo.pause(); this.spareVideo.pause(); } catch (e) { /* ignore */ }
    this.show('none');
  };

  MediaLayer.prototype.stopAll = function () { this.showBlank(); };

  /** Ends the current individual/placeholder clip immediately (debug skip). */
  MediaLayer.prototype.skip = function () {
    if (this.playback.kind === 'individual' && this.currentDone) this.currentDone();
  };

  MediaLayer.prototype.reportMissing = function (src, err) {
    var key = String(src);
    if (!this.missing[key]) {
      this.missing[key] = true;
      this.onError('미디어 없음/재생 불가 → PLACEHOLDER: ' + key + (err && err.message ? ' (' + err.message + ')' : ''));
    }
  };

  window.MLMediaLayer = MediaLayer;
})();
