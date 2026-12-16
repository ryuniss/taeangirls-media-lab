'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../public/shared/clock.js');

test('offset from a symmetric exchange', () => {
  // local 1000 send, server says 6050 at midpoint, local receives 1100 -> offset 5000
  const s = C.sampleFromPong(1000, 6050, 1100);
  assert.strictEqual(s.offset, 5000);
  assert.strictEqual(s.rtt, 100);
});

test('estimate prefers low-RTT samples and rejects jittery outliers', () => {
  const samples = [
    { offset: 5000, rtt: 10 }, { offset: 5002, rtt: 12 }, { offset: 4999, rtt: 11 },
    { offset: 5400, rtt: 400 }, { offset: 4600, rtt: 350 }, { offset: 5300, rtt: 300 }
  ];
  const e = C.estimateOffset(samples);
  assert.ok(Math.abs(e.offset - 5000) <= 2, 'offset ' + e.offset);
});

test('ClockSync converts between server and local time', () => {
  let now = 1000;
  const cs = new C.ClockSync(4, () => now);
  cs.addPong(1000, 3010, 1020); // offset 2000
  assert.strictEqual(cs.offset(), 2000);
  now = 5000;
  assert.strictEqual(cs.serverNow(), 7000);
  assert.strictEqual(cs.toLocal(7000), 5000);
});

test('simulated network with asymmetric jitter converges within 10ms', () => {
  const trueOffset = 123456;
  const cs = new C.ClockSync(8, () => 0);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 8; i++) {
    const t0 = i * 2000;
    const up = 2 + rnd() * (i % 3 === 0 ? 200 : 8);
    const down = 2 + rnd() * 8;
    cs.addPong(t0, t0 + up + trueOffset, t0 + up + down);
  }
  assert.ok(Math.abs(cs.offset() - trueOffset) < 10, 'offset error ' + (cs.offset() - trueOffset));
});

test('drift: small error -> no change', () => {
  assert.deepStrictEqual(C.computeDriftCorrection(10, 10.01).rate, 1);
});

test('drift: behind -> speed up gently, clamped', () => {
  const r = C.computeDriftCorrection(10.2, 10);
  assert.strictEqual(r.action, 'rate');
  assert.ok(r.rate > 1 && r.rate <= 1.05);
  const r2 = C.computeDriftCorrection(10.4, 10);
  assert.strictEqual(r2.rate, 1.05);
});

test('drift: ahead -> slow down', () => {
  const r = C.computeDriftCorrection(10, 10.1);
  assert.ok(r.rate < 1 && r.rate >= 0.95);
});

test('drift: large error -> hard seek', () => {
  const r = C.computeDriftCorrection(12, 10);
  assert.deepStrictEqual([r.action, r.to], ['seek', 12]);
});
