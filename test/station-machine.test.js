'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../public/shared/stationMachine.js');
const { S, E } = M;

function run(events, ctx = M.initialContext()) {
  const all = [];
  for (const e of events) {
    const r = M.transition(ctx, typeof e === 'string' ? { type: e } : e);
    ctx = r.ctx; all.push(...r.effects);
  }
  return { ctx, effects: all };
}

test('idle -> greeting on motion -> idle after greeting', () => {
  let r = run([E.MOTION]);
  assert.strictEqual(r.ctx.state, S.GREETING);
  r = run([E.GREETING_DONE], r.ctx);
  assert.strictEqual(r.ctx.state, S.IDLE);
});

test('candidate -> detecting; lost -> idle', () => {
  let r = run([E.CANDIDATE]);
  assert.strictEqual(r.ctx.state, S.DETECTING);
  r = run([E.CANDIDATE_LOST], r.ctx);
  assert.strictEqual(r.ctx.state, S.IDLE);
});

test('full happy path emits the right side effects', () => {
  const r = run([E.MOTION, E.CANDIDATE, E.RECOGNIZED, E.RECOGNIZED_ANIM_DONE, E.INDIVIDUAL_DONE]);
  assert.strictEqual(r.ctx.state, S.WAITING);
  const sends = r.effects.filter((f) => f.type === 'send_event').map((f) => f.kind);
  assert.deepStrictEqual(sends, ['recognized', 'individual_done']);
  assert.ok(r.effects.some((f) => f.type === 'play_individual'));
  assert.ok(r.effects.some((f) => f.type === 'stop_scanning'));
});

test('duplicate recognition only fires once', () => {
  const r = run([E.RECOGNIZED, E.RECOGNIZED, E.TRIGGER]);
  assert.strictEqual(r.effects.filter((f) => f.kind === 'recognized').length, 1);
});

test('test trigger acts as recognition with source', () => {
  const r = run([{ type: E.TRIGGER, source: 'keyboard' }]);
  assert.strictEqual(r.ctx.state, S.RECOGNIZED);
  assert.strictEqual(r.effects.find((f) => f.kind === 'recognized').source, 'keyboard');
});

test('finale: prepare -> preloaded -> start -> ended', () => {
  let r = run([E.RECOGNIZED, E.RECOGNIZED_ANIM_DONE, E.INDIVIDUAL_DONE, E.FINALE_PREPARE]);
  assert.strictEqual(r.ctx.state, S.FINALE_LOADING);
  r = run([{ type: E.PRELOADED, duration: 30 }], r.ctx);
  assert.strictEqual(r.ctx.state, S.FINALE_READY);
  assert.strictEqual(r.effects.find((f) => f.kind === 'finale_ready').duration, 30);
  r = run([{ type: E.FINALE_START, startAt: 5000 }], r.ctx);
  assert.strictEqual(r.ctx.state, S.FINALE_PLAYING);
  assert.deepStrictEqual(r.effects.find((f) => f.type === 'schedule_finale'), { type: 'schedule_finale', startAt: 5000 });
  r = run([E.FINALE_ENDED], r.ctx);
  assert.strictEqual(r.ctx.state, S.FINALE_DONE);
  assert.ok(r.effects.some((f) => f.kind === 'finale_ended'));
});

test('late joiner: start arrives before preload completes', () => {
  let r = run([{ type: E.FINALE_START, startAt: 1234 }]);
  assert.strictEqual(r.ctx.state, S.FINALE_LOADING);
  assert.ok(r.effects.some((f) => f.type === 'preload_finale'));
  r = run([{ type: E.PRELOADED, duration: 10 }], r.ctx);
  assert.strictEqual(r.ctx.state, S.FINALE_PLAYING);
  assert.ok(r.effects.some((f) => f.type === 'schedule_finale' && f.startAt === 1234));
});

test('forced finale from idle stops scanning', () => {
  const r = run([E.FINALE_PREPARE]);
  assert.strictEqual(r.ctx.state, S.FINALE_LOADING);
  assert.ok(r.effects.some((f) => f.type === 'stop_scanning'));
});

test('repeated prepare while ready re-sends the ack', () => {
  const r = run([E.FINALE_PREPARE, E.PRELOADED, E.FINALE_PREPARE]);
  assert.strictEqual(r.effects.filter((f) => f.kind === 'finale_ready').length, 2);
});

test('duplicate finale start does not reschedule', () => {
  const r = run([E.FINALE_PREPARE, E.PRELOADED, { type: E.FINALE_START, startAt: 1 }, { type: E.FINALE_START, startAt: 1 }]);
  assert.strictEqual(r.effects.filter((f) => f.type === 'schedule_finale').length, 1);
});

test('reset returns to idle from anywhere and restarts scanning', () => {
  const r = run([E.RECOGNIZED, E.RECOGNIZED_ANIM_DONE, E.RESET]);
  assert.strictEqual(r.ctx.state, S.IDLE);
  assert.strictEqual(r.ctx.recognized, false);
  assert.ok(r.effects.some((f) => f.type === 'start_scanning'));
});

test('events in wrong state are ignored', () => {
  const r = run([E.INDIVIDUAL_DONE, E.RECOGNIZED_ANIM_DONE, E.FINALE_ENDED, E.PRELOADED]);
  assert.strictEqual(r.ctx.state, S.IDLE);
  assert.strictEqual(r.effects.length, 0);
});

test('after its film a screen welcomes the next visitor and stays counted', () => {
  let r = run([E.RECOGNIZED, E.RECOGNIZED_ANIM_DONE, E.INDIVIDUAL_DONE]);
  assert.ok(r.effects.some((f) => f.type === 'rest'));
  r = run([E.WAITING_DONE], r.ctx);
  assert.strictEqual(r.ctx.state, S.IDLE);
  assert.strictEqual(r.ctx.individualDone, true);
  assert.ok(r.effects.some((f) => f.type === 'start_scanning'));
  r = run([E.RECOGNIZED, E.RECOGNIZED_ANIM_DONE], r.ctx);
  assert.strictEqual(r.ctx.state, S.INDIVIDUAL);
  assert.ok(r.effects.some((f) => f.type === 'play_individual'));
});

test('a finale during a visitor film waits for the film to end', () => {
  let r = run([E.RECOGNIZED, E.FINALE_PREPARE]);
  assert.strictEqual(r.ctx.state, S.RECOGNIZED);
  r = run([E.RECOGNIZED_ANIM_DONE, E.FINALE_PREPARE], r.ctx);
  assert.strictEqual(r.ctx.state, S.INDIVIDUAL);
  assert.ok(!r.effects.some((f) => f.type === 'preload_finale'));
  r = run([E.INDIVIDUAL_DONE], r.ctx);
  assert.strictEqual(r.ctx.state, S.FINALE_LOADING);
  assert.strictEqual(r.effects.filter((f) => f.type === 'preload_finale').length, 1);
  assert.ok(!r.effects.some((f) => f.type === 'rest'));
});

test('a forced finale interrupts a film', () => {
  const r = run([E.RECOGNIZED, E.RECOGNIZED_ANIM_DONE, { type: E.FINALE_PREPARE, force: true }]);
  assert.strictEqual(r.ctx.state, S.FINALE_LOADING);
});

test('the waiting timer does nothing once the finale is loading', () => {
  const r = run([E.RECOGNIZED, E.RECOGNIZED_ANIM_DONE, E.INDIVIDUAL_DONE, E.FINALE_PREPARE, E.WAITING_DONE]);
  assert.strictEqual(r.ctx.state, S.FINALE_LOADING);
});
