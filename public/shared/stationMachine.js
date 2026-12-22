/*
 * Station (browser client) state machine. Pure: transition(state, event)
 * returns the next state plus a list of side-effect descriptors that the
 * station runtime executes (play animation, send event, preload, ...).
 *
 * States
 *   idle            idle animation, camera scanning
 *   greeting        motion seen, greeting animation, scanning
 *   detecting       partial feature match, detecting animation, scanning
 *   recognized      recognized animation (once), scanning stopped
 *   individual      individual MP4 playing
 *   waiting         individual done, short waiting animation, then back to idle
 *                   so the next visitor can watch this screen too; the done
 *                   mark is kept until the finale has played
 *   finale_loading  preloading finale segment
 *   finale_ready    preloaded, ack sent, waiting for common start time
 *   finale_playing  synchronized finale playback
 *   finale_done     finale ended locally, waiting for coordinator reset
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MLStationMachine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var S = {
    IDLE: 'idle', GREETING: 'greeting', DETECTING: 'detecting', RECOGNIZED: 'recognized',
    INDIVIDUAL: 'individual', WAITING: 'waiting', FINALE_LOADING: 'finale_loading',
    FINALE_READY: 'finale_ready', FINALE_PLAYING: 'finale_playing', FINALE_DONE: 'finale_done'
  };

  var E = {
    MOTION: 'MOTION', GREETING_DONE: 'GREETING_DONE', CANDIDATE: 'CANDIDATE', CANDIDATE_LOST: 'CANDIDATE_LOST',
    RECOGNIZED: 'RECOGNIZED', TRIGGER: 'TRIGGER', RECOGNIZED_ANIM_DONE: 'RECOGNIZED_ANIM_DONE',
    INDIVIDUAL_DONE: 'INDIVIDUAL_DONE', WAITING_DONE: 'WAITING_DONE', FINALE_PREPARE: 'FINALE_PREPARE', PRELOADED: 'PRELOADED',
    FINALE_START: 'FINALE_START', FINALE_ENDED: 'FINALE_ENDED', RESET: 'RESET'
  };

  var SCANNING = [S.IDLE, S.GREETING, S.DETECTING];
  var FINALE = [S.FINALE_LOADING, S.FINALE_READY, S.FINALE_PLAYING, S.FINALE_DONE];

  function isScanning(state) { return SCANNING.indexOf(state) !== -1; }
  function isShowing(state) { return state === S.RECOGNIZED || state === S.INDIVIDUAL; }
  function inFinale(state) { return FINALE.indexOf(state) !== -1; }

  function initialContext() {
    return { state: S.IDLE, recognized: false, individualDone: false, finalePending: false, finaleStartAt: null };
  }

  function anim(name) { return { type: 'play_animation', name: name }; }

  /**
   * ctx: { state, recognized, individualDone, finaleStartAt }
   * event: { type, ...payload }
   * returns { ctx, effects, changed }
   */
  function transition(ctx, event) {
    var st = ctx.state;
    var next = Object.assign({}, ctx);
    var fx = [];

    function go(state) { next.state = state; }
    function loadFinale() {
      go(S.FINALE_LOADING);
      next.finalePending = false;
      fx.push({ type: 'preload_finale' });
      fx.push(anim('waiting')); // loops while the other screens get ready
    }

    switch (event.type) {
      case E.MOTION:
        if (st === S.IDLE) { go(S.GREETING); fx.push(anim('greeting')); }
        break;
      case E.GREETING_DONE:
        if (st === S.GREETING) { go(S.IDLE); fx.push(anim('idle')); }
        break;
      case E.CANDIDATE:
        if (st === S.IDLE || st === S.GREETING) { go(S.DETECTING); fx.push(anim('detecting')); }
        break;
      case E.CANDIDATE_LOST:
        if (st === S.DETECTING) { go(S.IDLE); fx.push(anim('idle')); }
        break;
      case E.RECOGNIZED:
      case E.TRIGGER:
        if (isScanning(st) && !ctx.recognized) {
          go(S.RECOGNIZED);
          next.recognized = true;
          fx.push({ type: 'stop_scanning' });
          fx.push({ type: 'send_event', kind: 'recognized', source: event.type === E.TRIGGER ? (event.source || 'test') : 'camera' });
          fx.push(anim('recognized'));
        }
        break;
      case E.RECOGNIZED_ANIM_DONE:
        if (st === S.RECOGNIZED) { go(S.INDIVIDUAL); fx.push({ type: 'play_individual' }); }
        break;
      case E.INDIVIDUAL_DONE:
        if (st === S.INDIVIDUAL) {
          next.individualDone = true;
          fx.push({ type: 'send_event', kind: 'individual_done' });
          if (ctx.finalePending) {
            loadFinale();
          } else {
            go(S.WAITING);
            fx.push(anim('waiting'));
            fx.push({ type: 'rest' });
          }
        }
        break;
      case E.WAITING_DONE:
        if (st === S.WAITING) {
          go(S.IDLE);
          next.recognized = false;
          fx.push(anim('idle'));
          fx.push({ type: 'start_scanning' });
        }
        break;
      case E.FINALE_PREPARE:
        // A visitor's film is never cut off: join once it ends. The admin's
        // forced finale starts right away.
        if (isShowing(st) && !event.force) {
          next.finalePending = true;
        } else if (!inFinale(st)) {
          fx.push({ type: 'stop_scanning' });
          loadFinale();
        } else if (st === S.FINALE_READY) {
          // Coordinator re-asked (e.g. our ack was lost): re-ack.
          fx.push({ type: 'send_event', kind: 'finale_ready' });
        }
        break;
      case E.PRELOADED:
        if (st === S.FINALE_LOADING) {
          go(S.FINALE_READY);
          fx.push({ type: 'send_event', kind: 'finale_ready', duration: event.duration });
          if (ctx.finaleStartAt != null) {
            go(S.FINALE_PLAYING);
            fx.push({ type: 'schedule_finale', startAt: ctx.finaleStartAt });
          }
        }
        break;
      case E.FINALE_START:
        next.finaleStartAt = event.startAt;
        if (st === S.FINALE_READY) {
          fx.push({ type: 'schedule_finale', startAt: event.startAt });
        } else if (st === S.FINALE_LOADING) {
          // remember; scheduled once preloaded (late joiner)
        } else if (!inFinale(st)) {
          // Late joiner (e.g. reconnected browser): load then join in progress.
          go(S.FINALE_LOADING);
          fx.push({ type: 'stop_scanning' });
          fx.push({ type: 'preload_finale' });
        }
        if (st === S.FINALE_READY || st === S.FINALE_PLAYING) next.state = S.FINALE_PLAYING;
        break;
      case E.FINALE_ENDED:
        if (st === S.FINALE_PLAYING) {
          go(S.FINALE_DONE);
          fx.push({ type: 'send_event', kind: 'finale_ended' });
          fx.push({ type: 'show_blank' });
        }
        break;
      case E.RESET:
        next = initialContext();
        fx.push({ type: 'stop_all_media' });
        fx.push(anim('idle'));
        fx.push({ type: 'start_scanning' });
        break;
      default:
        break;
    }
    return { ctx: next, effects: fx, changed: next.state !== st || event.type === E.RESET };
  }

  return { S: S, E: E, transition: transition, initialContext: initialContext, isScanning: isScanning, isShowing: isShowing, inFinale: inFinale };
});
