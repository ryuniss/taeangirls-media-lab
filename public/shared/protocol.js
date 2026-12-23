/*
 * Shared protocol constants (browser + Node). UMD so it can be loaded with a
 * <script> tag in the browser and require()'d in Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MLProtocol = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ROLES = ['left', 'center', 'right'];

  // Messages station -> coordinator
  var C2S = {
    HELLO: 'hello',            // { role, clientId, sessionId, progress:{recognized, individualDone} }
    PING: 'ping',              // { t0 }
    EVENT: 'event',            // { eventId, sessionId, kind, ...data }
    STATUS: 'status'           // { state, camera, recognizer, playback, errors }
  };

  // Event kinds carried in C2S.EVENT
  var EVENTS = {
    RECOGNIZED: 'recognized',
    INDIVIDUAL_DONE: 'individual_done',
    FINALE_READY: 'finale_ready',
    FINALE_ENDED: 'finale_ended'
  };

  // Messages coordinator -> station
  var S2C = {
    WELCOME: 'welcome',        // { sessionId, phase, serverTime }
    PONG: 'pong',              // { t0, serverTime }
    TRIGGER: 'trigger',        // { sessionId } test/admin recognition trigger
    FINALE_PREPARE: 'finale_prepare', // { sessionId }
    FINALE_START: 'finale_start',     // { sessionId, startAt }
    RESET: 'reset',            // { sessionId }
    PROGRESS: 'progress',      // { sessionId, done:[roles whose film has played] }
    REPLACED: 'replaced',      // another client took over this role
    STATE: 'state'             // full snapshot (admin)
  };

  // Admin -> coordinator
  var ADMIN = {
    HELLO: 'admin_hello',
    RESET: 'admin_reset',
    TRIGGER: 'admin_trigger',          // { role }
    FORCE_FINALE: 'admin_force_finale',
    RELOAD: 'admin_reload'             // { role? } ask station browser(s) to reload
  };

  var PHASES = {
    COLLECTING: 'collecting',   // waiting for each station to recognize + finish individual video
    PREPARING: 'preparing',     // finale segments preloading, waiting for ready acks
    SCHEDULED: 'scheduled',     // common start time sent, not yet reached
    PLAYING: 'playing'          // finale running
  };

  function isRole(r) { return ROLES.indexOf(r) !== -1; }

  function makeId() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  return { ROLES: ROLES, C2S: C2S, S2C: S2C, ADMIN: ADMIN, EVENTS: EVENTS, PHASES: PHASES, isRole: isRole, makeId: makeId };
});
