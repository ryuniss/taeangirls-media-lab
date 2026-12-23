'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/shared/protocol.js');
const { CoordinatorCore } = require('../src/coordinator/core.js');

function setup(cfg = {}) {
  const clock = { t: 1000000 };
  const sent = [];
  const broadcasts = [];
  const core = new CoordinatorCore({
    config: Object.assign({ readyTimeoutMs: 5000, startLeadMs: 3000, finaleEndGraceMs: 2000, staleClientMs: 10000, finaleDurationSec: 30 }, cfg),
    now: () => clock.t,
    initialSessionId: 1,
    send: (role, msg) => sent.push({ role, msg }),
    broadcast: (msg) => broadcasts.push(msg)
  });
  let n = 0;
  const ev = (role, kind, extra = {}) => core.event(role, Object.assign({ type: 'event', eventId: 'e' + (++n), sessionId: core.sessionId, kind }, extra));
  const connectAll = () => P.ROLES.forEach((r) => core.hello(r, { clientId: r + '-c', sessionId: core.sessionId }));
  return { core, clock, sent, broadcasts, ev, connectAll };
}

function completeIndividuals(h) {
  for (const r of P.ROLES) { h.ev(r, 'recognized'); h.ev(r, 'individual_done'); }
}

test('initial state is collecting with disconnected stations', () => {
  const { core } = setup();
  const s = core.snapshot();
  assert.strictEqual(s.phase, 'collecting');
  for (const r of P.ROLES) assert.strictEqual(s.stations[r].connected, false);
});

test('finale is not prepared until all three individual videos finish', () => {
  const h = setup(); h.connectAll();
  h.ev('left', 'recognized'); h.ev('left', 'individual_done');
  h.ev('center', 'recognized'); h.ev('center', 'individual_done');
  h.ev('right', 'recognized');
  assert.strictEqual(h.core.phase, 'collecting');
  h.ev('right', 'individual_done');
  assert.strictEqual(h.core.phase, 'preparing');
  assert.ok(h.broadcasts.some((m) => m.type === 'finale_prepare'));
});

test('recognition alone does not trigger finale', () => {
  const h = setup(); h.connectAll();
  P.ROLES.forEach((r) => h.ev(r, 'recognized'));
  assert.strictEqual(h.core.phase, 'collecting');
});

test('all ready acknowledgments schedule a common future start time', () => {
  const h = setup(); h.connectAll(); completeIndividuals(h);
  h.ev('left', 'finale_ready', { duration: 40 });
  h.ev('center', 'finale_ready', { duration: 41 });
  assert.strictEqual(h.core.phase, 'preparing');
  h.ev('right', 'finale_ready', { duration: 40 });
  assert.strictEqual(h.core.phase, 'scheduled');
  const start = h.broadcasts.find((m) => m.type === 'finale_start');
  assert.ok(start);
  assert.strictEqual(start.startAt, h.clock.t + 3000);
  assert.strictEqual(h.core.finale.durationSec, 41);
  h.clock.t += 3000; h.core.tick();
  assert.strictEqual(h.core.phase, 'playing');
});

test('duplicate events are ignored (same eventId)', () => {
  const h = setup(); h.connectAll();
  const msg = { type: 'event', eventId: 'dup1', sessionId: h.core.sessionId, kind: 'recognized' };
  assert.strictEqual(h.core.event('left', msg).accepted, true);
  assert.strictEqual(h.core.event('left', msg).reason, 'duplicate');
});

test('repeated semantic events with new ids are idempotent', () => {
  const h = setup(); h.connectAll();
  h.ev('left', 'individual_done');
  const r = h.ev('left', 'individual_done');
  assert.strictEqual(r.accepted, false);
  assert.strictEqual(h.core.phase, 'collecting');
});

test('stale-session events are rejected and the station is told to reset', () => {
  const h = setup(); h.connectAll();
  const old = h.core.sessionId;
  h.core.reset('test');
  h.sent.length = 0;
  const r = h.core.event('left', { type: 'event', eventId: 'x', sessionId: old, kind: 'individual_done' });
  assert.strictEqual(r.reason, 'stale-session');
  assert.ok(h.sent.some((s) => s.role === 'left' && s.msg.type === 'reset' && s.msg.sessionId === old + 1));
  assert.strictEqual(h.core.stations.left.individualDone, false);
});

test('finale ends when all connected stations report ended, then everything resets', () => {
  const h = setup(); h.connectAll(); completeIndividuals(h);
  P.ROLES.forEach((r) => h.ev(r, 'finale_ready', { duration: 10 }));
  h.clock.t += 3000; h.core.tick();
  const sid = h.core.sessionId;
  P.ROLES.forEach((r) => h.ev(r, 'finale_ended'));
  assert.strictEqual(h.core.phase, 'collecting');
  assert.strictEqual(h.core.sessionId, sid + 1);
  for (const r of P.ROLES) {
    assert.strictEqual(h.core.stations[r].individualDone, false);
    assert.strictEqual(h.core.stations[r].connected, true);
  }
  assert.ok(h.broadcasts.some((m) => m.type === 'reset' && m.sessionId === sid + 1));
});

test('finale end deadline resets even if a station never reports', () => {
  const h = setup(); h.connectAll(); completeIndividuals(h);
  P.ROLES.forEach((r) => h.ev(r, 'finale_ready', { duration: 10 }));
  h.clock.t += 3000; h.core.tick();
  h.ev('left', 'finale_ended');
  h.clock.t += 10000 + 2000; h.core.tick();
  assert.strictEqual(h.core.phase, 'collecting');
});

test('ready timeout proceeds with ready stations when allowed', () => {
  const h = setup(); h.connectAll(); completeIndividuals(h);
  h.ev('left', 'finale_ready'); h.ev('center', 'finale_ready');
  h.clock.t += 5000; h.core.tick();
  assert.strictEqual(h.core.phase, 'scheduled');
  assert.strictEqual(h.core.finale.scheduleReason, 'ready-timeout');
});

test('ready timeout with nobody ready retries, then gives up and resets', () => {
  const h = setup({ maxPrepareRetries: 1 }); h.connectAll(); completeIndividuals(h);
  const sid = h.core.sessionId;
  h.clock.t += 5000; h.core.tick();
  assert.strictEqual(h.core.phase, 'preparing');
  assert.strictEqual(h.core.finale.retries, 1);
  h.clock.t += 5000; h.core.tick();
  assert.strictEqual(h.core.phase, 'collecting');
  assert.strictEqual(h.core.sessionId, sid + 1);
});

test('ready timeout waits (retries) when proceedWithoutAllReady is false', () => {
  const h = setup({ proceedWithoutAllReady: false, maxPrepareRetries: 3 }); h.connectAll(); completeIndividuals(h);
  h.ev('left', 'finale_ready');
  h.clock.t += 5000; h.core.tick();
  assert.strictEqual(h.core.phase, 'preparing');
});

test('admin force finale skips collection', () => {
  const h = setup(); h.connectAll();
  h.core.admin({ type: P.ADMIN.FORCE_FINALE });
  assert.strictEqual(h.core.phase, 'preparing');
});

test('admin trigger sends a trigger to that station only', () => {
  const h = setup(); h.connectAll(); h.sent.length = 0;
  h.core.admin({ type: P.ADMIN.TRIGGER, role: 'right' });
  assert.deepStrictEqual(h.sent.map((s) => [s.role, s.msg.type]), [['right', 'trigger']]);
});

test('admin reset bumps session and clears progress', () => {
  const h = setup(); h.connectAll(); h.ev('left', 'individual_done');
  h.core.admin({ type: P.ADMIN.RESET });
  assert.strictEqual(h.core.stations.left.individualDone, false);
});

test('disconnect keeps progress; reconnect with same session merges progress', () => {
  const h = setup(); h.connectAll();
  h.ev('left', 'individual_done');
  h.core.disconnect('left', 'left-c');
  assert.strictEqual(h.core.stations.left.connected, false);
  assert.strictEqual(h.core.stations.left.individualDone, true);
  // center finished offline and reconnects reporting progress
  h.core.hello('center', { clientId: 'c2', sessionId: h.core.sessionId, progress: { recognized: true, individualDone: true } });
  assert.strictEqual(h.core.stations.center.individualDone, true);
});

test('reconnect with an old session is told to reset', () => {
  const h = setup(); h.sent.length = 0;
  h.core.hello('left', { clientId: 'x', sessionId: 999 });
  assert.ok(h.sent.some((s) => s.role === 'left' && s.msg.type === 'reset'));
});

test('late joiner during finale gets prepare + start with the shared startAt', () => {
  const h = setup(); h.connectAll(); completeIndividuals(h);
  P.ROLES.forEach((r) => h.ev(r, 'finale_ready'));
  h.clock.t += 4000; h.core.tick();
  h.core.disconnect('right', 'right-c');
  h.sent.length = 0;
  h.core.hello('right', { clientId: 'r2', sessionId: h.core.sessionId });
  const types = h.sent.filter((s) => s.role === 'right').map((s) => s.msg.type);
  assert.ok(types.includes('finale_prepare'));
  const st = h.sent.find((s) => s.msg.type === 'finale_start');
  assert.strictEqual(st.msg.startAt, h.core.finale.startAt);
});

test('stale client heartbeat marks station disconnected', () => {
  const h = setup(); h.connectAll();
  h.clock.t += 11000; h.core.tick();
  assert.strictEqual(h.core.stations.left.connected, false);
});

test('disconnect from an old replaced socket is ignored', () => {
  const h = setup(); h.connectAll();
  h.core.hello('left', { clientId: 'new', sessionId: h.core.sessionId });
  h.core.disconnect('left', 'left-c');
  assert.strictEqual(h.core.stations.left.connected, true);
});

test('individual_done during finale is ignored', () => {
  const h = setup(); h.connectAll(); completeIndividuals(h);
  const r = h.ev('left', 'individual_done');
  assert.strictEqual(r.accepted, false);
  assert.strictEqual(h.core.phase, 'preparing');
});

test('films count whoever watched them, however far apart', () => {
  const h = setup({ staleClientMs: 1e12 }); h.connectAll();
  h.ev('left', 'recognized'); h.ev('left', 'individual_done');
  h.clock.t += 3 * 3600 * 1000; h.core.tick();
  assert.strictEqual(h.core.phase, 'collecting'); // no automatic finale
  h.ev('left', 'recognized'); h.ev('left', 'individual_done'); // the same screen again does not count twice
  h.ev('right', 'recognized'); h.ev('right', 'individual_done');
  assert.strictEqual(h.core.phase, 'collecting');
  h.ev('center', 'recognized'); h.ev('center', 'individual_done');
  assert.strictEqual(h.core.phase, 'preparing');
});

test('the finale waits for a repeat visitor to finish a film', () => {
  const h = setup({ staleClientMs: 1e12 }); h.connectAll();
  h.ev('left', 'recognized'); h.ev('left', 'individual_done');
  h.ev('center', 'recognized'); h.ev('center', 'individual_done');
  h.ev('left', 'recognized'); // someone else watches the left film again
  h.ev('right', 'recognized'); h.ev('right', 'individual_done');
  h.ev('center', 'finale_ready', { duration: 15 }); h.ev('right', 'finale_ready', { duration: 15 });
  h.clock.t += 60000; h.core.tick(); // far beyond readyTimeoutMs
  assert.strictEqual(h.core.phase, 'preparing');
  h.ev('left', 'individual_done');
  h.ev('left', 'finale_ready', { duration: 15 });
  assert.strictEqual(h.core.phase, 'scheduled');
});

test('a screen that vanishes mid-film does not block the finale', () => {
  const h = setup(); h.connectAll();
  completeIndividuals(h);
  h.ev('left', 'recognized');
  h.ev('center', 'finale_ready', { duration: 15 }); h.ev('right', 'finale_ready', { duration: 15 });
  h.core.disconnect('left', 'left-c');
  h.clock.t += 5000; h.core.tick();
  assert.strictEqual(h.core.phase, 'scheduled');
});

test('screens learn whose film has played, and a new round clears it', () => {
  const h = setup(); h.connectAll();
  const last = () => h.broadcasts.filter((m) => m.type === 'progress').pop();
  assert.deepStrictEqual(last().done, []);
  h.ev('left', 'recognized'); h.ev('left', 'individual_done');
  assert.deepStrictEqual(last(), { type: 'progress', sessionId: 1, done: ['left'] });
  h.ev('right', 'recognized'); h.ev('right', 'individual_done');
  assert.deepStrictEqual(last().done, ['left', 'right']);
  h.core.admin({ type: 'admin_reset' });
  h.core.hello('center', { clientId: 'center-c', sessionId: h.core.sessionId });
  assert.deepStrictEqual(last(), { type: 'progress', sessionId: 2, done: [] });
});
