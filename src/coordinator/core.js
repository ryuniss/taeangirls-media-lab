'use strict';
/*
 * Coordinator core: authoritative exhibition state machine.
 * Transport-agnostic and deterministic: time comes from an injected now(),
 * deadlines are evaluated in tick(now). Outgoing messages go through
 * send(role, msg) / broadcast(msg); onChange(snapshot) fires after every change.
 */
const P = require('../../public/shared/protocol.js');

const DEFAULTS = {
  readyTimeoutMs: 20000,
  startLeadMs: 3000,
  finaleEndGraceMs: 5000,
  staleClientMs: 10000,
  proceedWithoutAllReady: true,
  maxShowingMs: 300000, // a film running longer than this no longer holds the finale back
  emptyResetSec: 60, // nobody at any screen for this long: forget whose films have played (0 = never)
  maxPrepareRetries: 2,
  finaleDurationSec: 60,
  maxProcessedEvents: 2000
};

function freshStation() {
  return {
    connected: false,
    clientId: null,
    lastSeen: 0,
    recognized: false,
    recognizedSource: null,
    individualDone: false,
    showingSince: null, // a visitor is watching this screen's film right now
    ready: false,
    readyDuration: null,
    ended: false,
    status: null // last STATUS report from the station (state, camera, playback, errors)
  };
}

class CoordinatorCore {
  constructor(opts = {}) {
    this.cfg = Object.assign({}, DEFAULTS, opts.config || {});
    this.now = opts.now || (() => Date.now());
    this.send = opts.send || (() => {});
    this.broadcast = opts.broadcast || (() => {});
    this.onChange = opts.onChange || (() => {});
    this.logger = opts.logger || (() => {});
    this.welcomeAt = this.now() + 1500;
    this.sessionId = opts.initialSessionId || Math.floor(this.now() / 1000); // unique across restarts
    this.lastVisitor = this.now(); // when anyone was last at any screen
    this.phase = P.PHASES.COLLECTING;
    this.stations = {};
    for (const r of P.ROLES) this.stations[r] = freshStation();
    this.finale = null; // { readyDeadline, retries, startAt, endDeadline }
    this.processed = new Set();
    this.processedOrder = [];
    this.history = [];
  }

  log(msg, data) {
    const entry = { t: this.now(), msg, data };
    this.history.push(entry);
    if (this.history.length > 200) this.history.shift();
    this.logger(msg, data);
  }

  snapshot() {
    const stations = {};
    for (const r of P.ROLES) {
      const s = this.stations[r];
      stations[r] = {
        connected: s.connected, clientId: s.clientId, lastSeen: s.lastSeen,
        recognized: s.recognized, recognizedSource: s.recognizedSource, individualDone: s.individualDone,
        ready: s.ready, ended: s.ended, status: s.status
      };
    }
    return {
      sessionId: this.sessionId,
      phase: this.phase,
      serverTime: this.now(),
      finale: this.finale ? Object.assign({}, this.finale) : null,
      stations,
      history: this.history.slice(-30)
    };
  }

  changed() { this.onChange(this.snapshot()); }

  // ---- connections -------------------------------------------------------

  /** Station says hello (new connection or reconnect). */
  hello(role, msg = {}) {
    if (!P.isRole(role)) return;
    const s = this.stations[role];
    const justJoined = !s.connected || s.clientId !== msg.clientId;
    s.connected = true;
    s.clientId = msg.clientId || null;
    s.lastSeen = this.now();
    this.log('station connected', { role, clientSession: msg.sessionId });

    const groupReady = justJoined && this.phase === P.PHASES.COLLECTING &&
      P.ROLES.every(r => this.stations[r].connected && !this.stations[r].recognized);
    if (groupReady) this.welcomeAt = this.now() + 1500;
    const welcome = { type: P.S2C.WELCOME, welcomeAt: this.welcomeAt, sessionId: this.sessionId, phase: this.phase, serverTime: this.now() };
    if (groupReady) this.broadcast(welcome);
    else this.send(role, welcome);

    if (msg.sessionId !== this.sessionId) {
      // Stale or fresh client: force it onto the current session.
      this.send(role, { type: P.S2C.RESET, welcomeAt: this.welcomeAt, sessionId: this.sessionId });
    } else if (msg.progress && this.phase === P.PHASES.COLLECTING) {
      // Merge progress the station made while disconnected (same session only).
      if (msg.progress.recognized) s.recognized = true;
      if (msg.progress.individualDone) { s.recognized = true; s.individualDone = true; }
    }

    this.sendProgress();
    s.showingSince = msg.sessionId === this.sessionId && msg.progress && msg.progress.showing ? (s.showingSince || this.now()) : null;

    if (this.phase === P.PHASES.PREPARING) {
      if (!s.ready) this.send(role, { type: P.S2C.FINALE_PREPARE, sessionId: this.sessionId });
    } else if (this.phase === P.PHASES.SCHEDULED || this.phase === P.PHASES.PLAYING) {
      // Late joiner: preload and join at the common clock position.
      this.send(role, { type: P.S2C.FINALE_PREPARE, sessionId: this.sessionId });
      this.send(role, { type: P.S2C.FINALE_START, sessionId: this.sessionId, startAt: this.finale.startAt });
    }
    this.maybeStartFinale();
    this.changed();
  }

  disconnect(role, clientId) {
    if (!P.isRole(role)) return;
    const s = this.stations[role];
    if (clientId && s.clientId && clientId !== s.clientId) return; // an old socket closing after replacement
    if (!s.connected) return;
    s.connected = false;
    this.lastVisitor = this.now(); // it may have someone in front of it
    this.log('station disconnected', { role });
    this.changed();
  }

  seen(role) {
    if (P.isRole(role)) {
      const s = this.stations[role];
      s.lastSeen = this.now();
      if (!s.connected) { s.connected = true; this.changed(); }
    }
  }

  status(role, status) {
    if (!P.isRole(role)) return;
    if (typeof status.faceAgoMs === 'number') this.lastVisitor = Math.max(this.lastVisitor, this.now() - Math.max(0, status.faceAgoMs));
    this.stations[role].status = Object.assign({ at: this.now() }, status);
    this.seen(role);
    this.changed();
  }

  // ---- station events ----------------------------------------------------

  event(role, msg) {
    if (!P.isRole(role) || !msg) return { accepted: false, reason: 'bad-role' };
    this.seen(role);
    if (msg.sessionId !== this.sessionId) {
      this.log('stale event ignored', { role, kind: msg.kind, sessionId: msg.sessionId });
      this.send(role, { type: P.S2C.RESET, welcomeAt: this.welcomeAt, sessionId: this.sessionId });
      return { accepted: false, reason: 'stale-session' };
    }
    if (msg.eventId) {
      const key = role + ':' + msg.eventId;
      if (this.processed.has(key)) return { accepted: false, reason: 'duplicate' };
      this.processed.add(key);
      this.processedOrder.push(key);
      if (this.processedOrder.length > this.cfg.maxProcessedEvents) this.processed.delete(this.processedOrder.shift());
    }
    this.lastVisitor = this.now();
    const s = this.stations[role];
    let accepted = false;
    switch (msg.kind) {
      case P.EVENTS.RECOGNIZED:
        s.showingSince = this.now(); // also for repeat visitors
        if (this.phase === P.PHASES.COLLECTING && !s.recognized) {
          s.recognized = true; s.recognizedSource = msg.source || 'camera'; accepted = true;
          this.log('recognized', { role, source: s.recognizedSource });
        }
        break;
      case P.EVENTS.INDIVIDUAL_DONE:
        s.showingSince = null;
        if (this.phase === P.PHASES.COLLECTING && !s.individualDone) {
          s.recognized = true; s.individualDone = true; accepted = true;
          this.log('individual video done', { role });
          this.sendProgress();
          this.maybeStartFinale();
        }
        break;
      case P.EVENTS.FINALE_READY:
        if (this.phase === P.PHASES.PREPARING && !s.ready) {
          s.ready = true; accepted = true;
          if (typeof msg.duration === 'number' && isFinite(msg.duration) && msg.duration > 0) s.readyDuration = msg.duration;
          this.log('finale ready', { role, duration: s.readyDuration });
          if (P.ROLES.every((r) => this.stations[r].ready)) this.scheduleFinale('all-ready');
        } else if (this.phase !== P.PHASES.PREPARING) {
          s.ready = true; // late joiner ack; harmless
        }
        break;
      case P.EVENTS.FINALE_ENDED:
        if ((this.phase === P.PHASES.PLAYING || this.phase === P.PHASES.SCHEDULED) && !s.ended) {
          s.ended = true; accepted = true;
          this.log('finale ended', { role });
          const live = P.ROLES.filter((r) => this.stations[r].connected);
          if (live.every((r) => this.stations[r].ended)) this.reset('finale-complete');
        }
        break;
      default:
        return { accepted: false, reason: 'unknown-kind' };
    }
    this.changed();
    return { accepted, reason: accepted ? 'ok' : 'ignored-in-state' };
  }

  // ---- finale ------------------------------------------------------------

  maybeStartFinale() {
    if (this.phase !== P.PHASES.COLLECTING) return false;
    if (!P.ROLES.every((r) => this.stations[r].individualDone)) return false;
    this.prepareFinale('all-individual-done');
    return true;
  }

  /** Tells every screen whose film has played, so characters can send visitors to the others. */
  sendProgress() {
    this.broadcast({ type: P.S2C.PROGRESS, sessionId: this.sessionId, done: P.ROLES.filter((r) => this.stations[r].individualDone) });
  }

  /** Screens in the middle of a visitor's film; they join when it ends. */
  showing() {
    return P.ROLES.filter((r) => {
      const s = this.stations[r];
      return s.connected && s.showingSince != null && this.now() - s.showingSince < this.cfg.maxShowingMs;
    });
  }

  prepareFinale(reason) {
    this.phase = P.PHASES.PREPARING;
    for (const r of P.ROLES) { this.stations[r].ready = false; this.stations[r].readyDuration = null; this.stations[r].ended = false; }
    this.finale = { reason, readyDeadline: this.now() + this.cfg.readyTimeoutMs, retries: 0, startAt: null, endDeadline: null, durationSec: null };
    const force = reason === 'admin-force';
    if (force) for (const r of P.ROLES) this.stations[r].showingSince = null;
    this.log('finale preparing', { reason });
    this.broadcast({ type: P.S2C.FINALE_PREPARE, sessionId: this.sessionId, force });
  }

  scheduleFinale(reason) {
    const durations = P.ROLES.map((r) => this.stations[r].readyDuration).filter((d) => d != null);
    const durationSec = durations.length ? Math.max.apply(null, durations) : this.cfg.finaleDurationSec;
    const startAt = this.now() + this.cfg.startLeadMs;
    this.phase = P.PHASES.SCHEDULED;
    Object.assign(this.finale, {
      startAt, durationSec, scheduleReason: reason,
      endDeadline: startAt + durationSec * 1000 + this.cfg.finaleEndGraceMs
    });
    this.log('finale scheduled', { reason, startAt, durationSec, notReady: P.ROLES.filter((r) => !this.stations[r].ready) });
    this.broadcast({ type: P.S2C.FINALE_START, sessionId: this.sessionId, startAt });
  }

  // ---- admin ------------------------------------------------------------

  admin(msg) {
    switch (msg && msg.type) {
      case P.ADMIN.RESET:
        this.reset('admin');
        break;
      case P.ADMIN.TRIGGER:
        if (P.isRole(msg.role) && this.phase === P.PHASES.COLLECTING) {
          this.log('admin test trigger', { role: msg.role });
          this.send(msg.role, { type: P.S2C.TRIGGER, sessionId: this.sessionId, source: 'admin' });
        }
        break;
      case P.ADMIN.FORCE_FINALE:
        if (this.phase === P.PHASES.COLLECTING) {
          for (const r of P.ROLES) { this.stations[r].recognized = true; this.stations[r].individualDone = true; }
          this.prepareFinale('admin-force');
        }
        break;
      default:
        return;
    }
    this.changed();
  }

  reset(reason) {
    this.sessionId += 1;
    this.welcomeAt = this.now() + 1500;
    this.phase = P.PHASES.COLLECTING;
    this.finale = null;
    for (const r of P.ROLES) {
      const s = this.stations[r];
      const keep = { connected: s.connected, clientId: s.clientId, lastSeen: s.lastSeen, status: s.status };
      this.stations[r] = Object.assign(freshStation(), keep);
    }
    this.processed.clear();
    this.processedOrder = [];
    this.log('reset', { reason, sessionId: this.sessionId });
    this.broadcast({ type: P.S2C.RESET, welcomeAt: this.welcomeAt, sessionId: this.sessionId });
    this.changed();
  }

  // ---- time --------------------------------------------------------------

  tick() {
    const now = this.now();
    let dirty = false;
    for (const r of P.ROLES) {
      const s = this.stations[r];
      if (s.connected && now - s.lastSeen > this.cfg.staleClientMs) {
        s.connected = false; dirty = true;
        this.lastVisitor = now;
        this.log('station timed out', { role: r });
      }
    }
    if (this.phase === P.PHASES.COLLECTING) {
      if (this.showing().length) this.lastVisitor = now;
      const played = P.ROLES.some((r) => this.stations[r].individualDone);
      if (played && this.cfg.emptyResetSec > 0 && now - this.lastVisitor >= this.cfg.emptyResetSec * 1000) {
        this.reset('nobody-here');
        return;
      }
    }
    if (this.phase === P.PHASES.PREPARING && this.showing().length) this.finale.readyDeadline = now + this.cfg.readyTimeoutMs;
    if (this.phase === P.PHASES.PREPARING && now >= this.finale.readyDeadline) {
      const ready = P.ROLES.filter((r) => this.stations[r].ready);
      if (ready.length > 0 && this.cfg.proceedWithoutAllReady) {
        this.scheduleFinale('ready-timeout');
      } else if (this.finale.retries < this.cfg.maxPrepareRetries) {
        this.finale.retries += 1;
        this.finale.readyDeadline = now + this.cfg.readyTimeoutMs;
        this.log('finale ready timeout, retrying prepare', { retries: this.finale.retries, ready });
        for (const r of P.ROLES) if (!this.stations[r].ready) this.send(r, { type: P.S2C.FINALE_PREPARE, sessionId: this.sessionId });
      } else {
        this.reset('ready-timeout-giveup');
        return;
      }
      dirty = true;
    }
    if (this.phase === P.PHASES.SCHEDULED && now >= this.finale.startAt) {
      this.phase = P.PHASES.PLAYING; dirty = true;
      this.log('finale playing');
    }
    if ((this.phase === P.PHASES.PLAYING) && now >= this.finale.endDeadline) {
      this.reset('finale-end-deadline');
      return;
    }
    if (dirty) this.changed();
  }
}

module.exports = { CoordinatorCore, DEFAULTS };
