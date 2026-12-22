/*
 * Image recognition core: ORB features + kNN ratio test + RANSAC homography
 * (geometric verification) + consecutive-frame confidence.
 * Takes an OpenCV.js `cv` instance so it runs in a Web Worker (exhibition)
 * and in Node (automated tests). Frames never leave the local machine.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MLRecognizerCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function toGray(cv, imageData, maxSize) {
    var rgba = cv.matFromImageData(imageData);
    var gray = new cv.Mat();
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    rgba.delete();
    var scale = 1;
    if (maxSize && Math.max(gray.cols, gray.rows) > maxSize) {
      scale = maxSize / Math.max(gray.cols, gray.rows);
      var small = new cv.Mat();
      cv.resize(gray, small, new cv.Size(Math.round(gray.cols * scale), Math.round(gray.rows * scale)), 0, 0, cv.INTER_AREA);
      gray.delete();
      gray = small;
    }
    return { mat: gray, scale: scale };
  }

  function cross(o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); }

  /** Validate a homography by projecting the reference corners into the frame. */
  function checkGeometry(h, refW, refH, frameW, frameH) {
    if (!h || h.length < 9) return { ok: false, reason: 'no-homography' };
    function proj(x, y) {
      var w = h[6] * x + h[7] * y + h[8];
      if (Math.abs(w) < 1e-9) return null;
      return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
    }
    var pts = [proj(0, 0), proj(refW, 0), proj(refW, refH), proj(0, refH)];
    if (pts.some(function (p) { return !p || !isFinite(p.x) || !isFinite(p.y); })) return { ok: false, reason: 'degenerate' };
    // Convex, consistently oriented quad (no twists / mirror images).
    var signs = [];
    for (var i = 0; i < 4; i++) signs.push(cross(pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]) > 0);
    if (!signs.every(function (s) { return s === signs[0]; })) return { ok: false, reason: 'not-convex' };
    if (!signs[0]) return { ok: false, reason: 'mirrored' }; // image y-axis points down -> positive cross = clockwise = original orientation
    var area = 0;
    for (var j = 0; j < 4; j++) area += pts[j].x * pts[(j + 1) % 4].y - pts[(j + 1) % 4].x * pts[j].y;
    area = Math.abs(area) / 2;
    var frac = area / (frameW * frameH);
    if (frac < 0.01) return { ok: false, reason: 'too-small', areaFraction: frac };
    if (frac > 4) return { ok: false, reason: 'too-large', areaFraction: frac };
    return { ok: true, corners: pts, areaFraction: frac };
  }

  function Recognizer(cv, opts) {
    this.cv = cv;
    this.opts = Object.assign({ orbFeatures: 500, referenceMaxSize: 480, ratioTest: 0.75, minGoodMatches: 15, minInliers: 14, minInlierRatio: 0.35, ransacThreshold: 5 }, opts || {});
    this.orb = new cv.ORB(this.opts.orbFeatures);
    this.matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
    this.refs = [];
  }

  Recognizer.prototype.detect = function (gray) {
    var cv = this.cv;
    var kp = new cv.KeyPointVector();
    var desc = new cv.Mat();
    var mask = new cv.Mat();
    this.orb.detectAndCompute(gray, mask, kp, desc);
    mask.delete();
    return { kp: kp, desc: desc };
  };

  Recognizer.prototype.addReference = function (id, imageData) {
    var g = toGray(this.cv, imageData, this.opts.referenceMaxSize);
    var f = this.detect(g.mat);
    var ref = { id: id, kp: f.kp, desc: f.desc, w: g.mat.cols, h: g.mat.rows, keypoints: f.kp.size() };
    g.mat.delete();
    this.refs.push(ref);
    return { id: id, keypoints: ref.keypoints, width: ref.w, height: ref.h };
  };

  Recognizer.prototype.matchOne = function (ref, frame, frameW, frameH) {
    var cv = this.cv;
    var o = this.opts;
    var res = { id: ref.id, good: 0, inliers: 0, inlierRatio: 0, ok: false, reason: '' };
    if (ref.desc.rows < 2 || frame.desc.rows < 2) { res.reason = 'too-few-features'; return res; }
    var matches = new cv.DMatchVectorVector();
    this.matcher.knnMatch(ref.desc, frame.desc, matches, 2);
    var src = []; var dst = [];
    for (var i = 0; i < matches.size(); i++) {
      var pair = matches.get(i);
      if (pair.size() >= 2) {
        var m = pair.get(0); var n = pair.get(1);
        if (m.distance < o.ratioTest * n.distance) {
          var a = ref.kp.get(m.queryIdx).pt; var b = frame.kp.get(m.trainIdx).pt;
          src.push(a.x, a.y); dst.push(b.x, b.y);
        }
      }
      pair.delete();
    }
    matches.delete();
    res.good = src.length / 2;
    if (res.good < Math.max(4, o.minGoodMatches)) { res.reason = 'few-good-matches'; return res; }
    var srcM = cv.matFromArray(res.good, 1, cv.CV_32FC2, src);
    var dstM = cv.matFromArray(res.good, 1, cv.CV_32FC2, dst);
    var inlierMask = new cv.Mat();
    var H = cv.findHomography(srcM, dstM, cv.RANSAC, o.ransacThreshold, inlierMask);
    var inl = 0;
    for (var k = 0; k < inlierMask.rows; k++) if (inlierMask.data[k]) inl++;
    res.inliers = inl;
    res.inlierRatio = res.good ? inl / res.good : 0;
    var hArr = (H && !H.empty()) ? Array.prototype.slice.call(H.data64F) : null;
    var geo = checkGeometry(hArr, ref.w, ref.h, frameW, frameH);
    res.geometry = geo.ok ? 'ok' : geo.reason;
    srcM.delete(); dstM.delete(); inlierMask.delete(); if (H) H.delete();
    res.ok = geo.ok && inl >= o.minInliers && res.inlierRatio >= o.minInlierRatio;
    if (!res.ok && !res.reason) res.reason = !geo.ok ? 'geometry-' + geo.reason : 'few-inliers';
    return res;
  };

  /** Process one camera frame (ImageData-like {data,width,height}). */
  Recognizer.prototype.processFrame = function (imageData) {
    var g = toGray(this.cv, imageData, 0);
    var frame = this.detect(g.mat);
    var results = [];
    for (var i = 0; i < this.refs.length; i++) results.push(this.matchOne(this.refs[i], frame, g.mat.cols, g.mat.rows));
    var featureCount = frame.kp.size();
    frame.kp.delete(); frame.desc.delete(); g.mat.delete();
    var best = null;
    results.forEach(function (r) {
      if (!best || (r.ok && !best.ok) || (r.ok === best.ok && r.inliers > best.inliers)) best = r;
    });
    return { best: best, results: results, frameFeatures: featureCount };
  };

  Recognizer.prototype.dispose = function () {
    this.refs.forEach(function (r) { r.kp.delete(); r.desc.delete(); });
    this.refs = [];
    try { this.orb.delete(); this.matcher.delete(); } catch (e) { /* ignore */ }
  };

  /**
   * Consecutive-frame confidence. Only N consecutive verified frames of the
   * SAME reference count as recognition; emits candidate/lost for UI states.
   */
  function ConfidenceTracker(opts) {
    this.required = (opts && opts.requiredConsecutiveFrames) || 4;
    this.detectingInliers = (opts && opts.detectingInliers) || 7;
    this.lostAfter = (opts && opts.lostAfterFrames) || 5;
    this.reset();
  }
  ConfidenceTracker.prototype.reset = function () {
    this.streak = 0; this.refId = null; this.misses = 0; this.candidate = false; this.fired = false;
  };
  ConfidenceTracker.prototype.update = function (best) {
    var out = { event: null, streak: 0, refId: null, confidence: 0 };
    var ok = !!(best && best.ok);
    var cand = ok || !!(best && best.inliers >= this.detectingInliers);
    if (ok) {
      if (this.refId === best.id) this.streak++; else { this.streak = 1; this.refId = best.id; }
    } else {
      this.streak = 0; this.refId = null;
    }
    if (cand) {
      this.misses = 0;
      if (!this.candidate) { this.candidate = true; out.event = 'candidate'; }
    } else if (this.candidate) {
      this.misses++;
      if (this.misses >= this.lostAfter) { this.candidate = false; this.misses = 0; out.event = 'lost'; }
    }
    if (this.streak >= this.required && !this.fired) { this.fired = true; out.event = 'recognized'; }
    out.streak = this.streak; out.refId = this.refId; out.confidence = Math.min(1, this.streak / this.required);
    return out;
  };

  // Distance is estimated from the face box: a face about 17 cm wide, seen by a
  // webcam whose short side covers about 36 degrees. Accurate to roughly +-20 %.
  var FACE_DISTANCE_CM = 26;

  /**
   * Decides whether one of the detected faces belongs to a visitor standing at
   * this screen. Once accepted, a face may drift 15 % further before it is lost,
   * so a visitor at the limit does not flicker in and out.
   */
  function createFaceGate(opts) {
    opts = opts || {};
    var maxCm = opts.maxDistanceCm > 0 ? opts.maxDistanceCm : 70;
    var centerWidth = opts.centerWidth > 0 ? opts.centerWidth : 0.5;
    var accepted = false;
    return function (boxes, width, height) {
      var slack = accepted ? 1.15 : 1;
      var nearest = null;
      boxes.forEach(function (b) {
        var cm = FACE_DISTANCE_CM * Math.min(width, height) / b.width;
        var offset = Math.abs((b.x + b.width / 2) / width - 0.5);
        if (offset <= centerWidth / 2 * slack && (!nearest || cm < nearest)) nearest = cm;
      });
      accepted = nearest !== null && nearest <= maxCm * slack;
      return { ok: accepted, far: nearest !== null && !accepted, distanceCm: nearest === null ? null : Math.ceil(nearest) };
    };
  }

  return { createFaceGate: createFaceGate, Recognizer: Recognizer, ConfidenceTracker: ConfidenceTracker, checkGeometry: checkGeometry, toGray: toGray };
});
