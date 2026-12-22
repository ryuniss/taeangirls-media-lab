'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createFaceGate } = require('../public/shared/recognizerCore');

const W = 320, H = 240;
// A face box whose estimated distance is `cm`, centred at `at` (0..1 of the width).
const face = (cm, at = 0.5, w = W, h = H) => { const s = 26 * Math.min(w, h) / cm; return { x: at * w - s / 2, y: 60, width: s, height: s }; };

test('accepts a near centred face and asks a distant one to come closer', () => {
  const near = createFaceGate({ maxDistanceCm: 70 })([face(60)], W, H);
  assert.deepEqual(near, { ok: true, far: false, distanceCm: 60 });
  const far = createFaceGate({ maxDistanceCm: 70 })([face(100)], W, H);
  assert.deepEqual(far, { ok: false, far: true, distanceCm: 100 });
  assert.deepEqual(createFaceGate()([], W, H), { ok: false, far: false, distanceCm: null });
});
test('ignores faces at the side, near or far, without hiding a centred visitor', () => {
  const gate = createFaceGate({ maxDistanceCm: 70, centerWidth: 0.5 });
  for (const at of [0.15, 0.85]) for (const cm of [50, 100]) {
    assert.deepEqual(gate([face(cm, at)], W, H), { ok: false, far: false, distanceCm: null });
  }
  assert.equal(gate([face(45, 0.1), face(65)], W, H).ok, true);
});
test('the limit is configurable and does not depend on side cropping', () => {
  assert.equal(createFaceGate({ maxDistanceCm: 110 })([face(100)], W, H).ok, true);
  assert.equal(createFaceGate({ maxDistanceCm: 70 })([face(65, 0.5, 320, 180)], 320, 180).ok, true);
});
test('an accepted face survives small drift but must return inside the limit once lost', () => {
  const gate = createFaceGate({ maxDistanceCm: 70 });
  assert.equal(gate([face(75)], W, H).ok, false);
  assert.equal(gate([face(69)], W, H).ok, true);
  assert.equal(gate([face(78)], W, H).ok, true);
  assert.equal(gate([face(85)], W, H).ok, false);
  assert.equal(gate([face(78)], W, H).ok, false);
});
test('the closer prompt skips passers-by, stays readable and clears at once', () => {
  const page = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/station/inspect.js'), 'utf8'), page);
  const p = page.window.createCloserPrompt();
  for (let t = 0; t <= 600; t += 200) p.sample(true, t);
  assert.equal(p.active(600), false);
  p.sample(true, 2000);
  assert.equal(p.active(2000), false);
  for (let t = 2200; t <= 2800; t += 200) p.sample(true, t);
  assert.equal(p.active(4700), true);
  assert.equal(p.active(4800), false);
  p.sample(true, 4900); p.sample(true, 5500); p.sample(true, 5800);
  assert.equal(p.active(5800), true);
  p.clear();
  assert.equal(p.active(5800), false);
  p.sample(true, 9000, true);
  assert.equal(p.active(9000), true);
});
