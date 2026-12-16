'use strict';
/*
 * Runs the real OpenCV.js (bundled npm package, WASM) recognition pipeline in
 * Node against synthetic placeholder patterns and a simulated camera view.
 */
const test = require('node:test');
const assert = require('node:assert');
const RC = require('../public/shared/recognizerCore.js');
const { makePattern, simulateCamera } = require('../scripts/lib/pattern.js');

let cvPromise = null;
function loadCv() {
  if (!cvPromise) {
    // NB: the Emscripten Module is a thenable that resolves to itself, so it
    // must never be passed to resolve() directly (infinite adoption loop).
    cvPromise = new Promise((resolve, reject) => {
      const cv = require('@techstark/opencv-js');
      const timer = setTimeout(() => { clearInterval(poll); reject(new Error('opencv load timeout')); }, 60000);
      const poll = setInterval(() => {
        if (cv && cv.Mat && cv.ORB) { clearInterval(poll); clearTimeout(timer); resolve({ cv }); }
      }, 50);
    });
  }
  return cvPromise; // resolves to { cv }
}

const OPTS = { orbFeatures: 500, referenceMaxSize: 480, ratioTest: 0.75, minGoodMatches: 15, minInliers: 14, minInlierRatio: 0.35 };

test('geometry check accepts identity, rejects mirror and tiny projections', () => {
  assert.strictEqual(RC.checkGeometry([1, 0, 0, 0, 1, 0, 0, 0, 1], 100, 100, 200, 200).ok, true);
  assert.strictEqual(RC.checkGeometry([-1, 0, 100, 0, 1, 0, 0, 0, 1], 100, 100, 200, 200).reason, 'mirrored');
  assert.strictEqual(RC.checkGeometry([0.01, 0, 0, 0, 0.01, 0, 0, 0, 1], 100, 100, 200, 200).reason, 'too-small');
});

test('confidence tracker needs N consecutive verified frames of the same image', () => {
  const t = new RC.ConfidenceTracker({ requiredConsecutiveFrames: 3, detectingInliers: 5, lostAfterFrames: 2 });
  const ok = { id: 'a', ok: true, inliers: 30 };
  const bad = { id: 'a', ok: false, inliers: 0 };
  assert.strictEqual(t.update(ok).event, 'candidate');
  assert.strictEqual(t.update(ok).event, null);
  assert.strictEqual(t.update(bad).event, null); // streak broken
  t.update(ok); t.update({ id: 'b', ok: true, inliers: 30 }); // switching image resets streak
  t.update({ id: 'b', ok: true, inliers: 30 });
  assert.strictEqual(t.update({ id: 'b', ok: true, inliers: 30 }).event, 'recognized');
  assert.strictEqual(t.update({ id: 'b', ok: true, inliers: 30 }).event, null, 'fires once');
  t.update(bad);
  assert.strictEqual(t.update(bad).event, 'lost');
});

test('OpenCV.js pipeline recognizes the correct placeholder and rejects others', { timeout: 120000 }, async () => {
  const { cv } = await loadCv();
  const rec = new RC.Recognizer(cv, OPTS);
  const refs = {};
  for (const role of ['left', 'center', 'right']) {
    refs[role] = makePattern(role);
    const info = rec.addReference(role, refs[role]);
    assert.ok(info.keypoints > 100, role + ' reference has features: ' + info.keypoints);
  }
  // Camera sees the CENTER reference, rotated and scaled, with noise.
  const frame = simulateCamera(refs.center, 320, 240, { scale: 0.6, angle: 0.2, seed: 3 });
  const out = rec.processFrame(frame);
  assert.strictEqual(out.best.id, 'center', JSON.stringify(out.results));
  assert.strictEqual(out.best.ok, true, JSON.stringify(out.best));
  for (const r of out.results) if (r.id !== 'center') assert.strictEqual(r.ok, false, 'false positive on ' + r.id);

  // Empty scene (only noise) -> no recognition.
  const blank = simulateCamera({ width: 1, height: 1, data: new Uint8ClampedArray([90, 80, 70, 255]) }, 320, 240, { scale: 0.01, seed: 9 });
  const none = rec.processFrame(blank);
  assert.strictEqual(none.best.ok, false);
  rec.dispose();
});
