// Joins the three exhibition screens. Every screen repeats its own state every
// couple of seconds, so a lost message or a dropped connection repairs itself.
// The center screen leads: it adds up whose films have played, sets the common
// start time of the finale, and starts a new round afterwards or once the room
// has been empty for a while. Pure logic: no network, no page.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.createGroup = factory().createGroup;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const ROLES = ['left', 'center', 'right'];
  const LOST_MS = 9000;     // a screen this quiet is off or cut off
  const LISTEN_MS = 3500;   // look for a screen already doing this job first
  const LEAD_MS = 3500;     // from "start" to the first finale frame
  const READY_MS = 20000;   // longest wait for a slow screen
  function createGroup({role, id, send, emptySec = 60, saved, save = () => {}, now, onChange = () => {}}) {
    now = now || (() => performance.timeOrigin + performance.now());
    // The leader's clock, from the fastest message each way in the last minutes.
    // Relays delay single messages by up to a second; the fastest ones are steady.
    let there = [], back = [], offset = 0;
    function timed(list, at, value) {
      list.push({at, value});
      while (list[0].at < at - 240000) list.shift();
      return Math.min(...list.map(x => x.value));
    }
    let born = now(), lastTick = born;
    const seen = {}, peers = {}, echo = {};
    let n = 0, activeAt = null, lastSent = -Infinity, lead = null, leadAt = -Infinity;
    const me = {doneRound:null, busy:false, readyRound:null, faceAt:null, finaleSec:null};
    // Leader only.
    let boss = null, visitorAt = born, prepareAt = 0;
    const leading = () => role === 'center' && activeAt !== null;
    const online = r => r === role ? activeAt !== null : !!peers[r] && now() - peers[r].at < LOST_MS;
    const connected = () => activeAt !== null && (leading() || now() - leadAt < LOST_MS);
    const state = r => r === role
      ? {doneRound:me.doneRound, busy:me.busy, readyRound:me.readyRound, faceAgo:me.faceAt === null ? null : now() - me.faceAt, finaleSec:me.finaleSec}
      : peers[r]?.state;

    function newRound() {
      // Always later than any earlier round, also one led by another computer.
      boss = {round:Math.max(Math.round(now()), (boss?.round || 0) + 1, (lead?.round || 0) + 1), done:[], phase:'collect', startAt:null, sec:null};
      visitorAt = now();
    }
    function runLead() {
      if (!leading()) return;
      const t = now();
      if (!boss) {
        // The center page was reloaded: carry on with the same round.
        if (saved && t - saved.at < 60000 && saved.boss.phase === 'collect') { boss = saved.boss; visitorAt = t; } else newRound();
      }
      const live = ROLES.filter(online), busy = live.some(r => state(r).busy);
      for (const r of live) {
        const s = state(r);
        if (s.faceAgo != null) visitorAt = Math.max(visitorAt, t - s.faceAgo);
        if (boss.phase === 'collect' && s.doneRound === boss.round && !boss.done.includes(r)) { boss.done.push(r); visitorAt = t; }
      }
      if (busy) visitorAt = t;
      if (boss.phase === 'collect') {
        if (ROLES.every(r => boss.done.includes(r))) { boss.phase = 'prepare'; prepareAt = t; }
        else if (boss.done.length && emptySec > 0 && t - visitorAt >= emptySec * 1000) newRound();
      }
      if (boss.phase === 'prepare') {
        if (busy) prepareAt = t; // a film is never cut off
        const ready = live.filter(r => state(r).readyRound === boss.round);
        if (ready.length === 3 || (ready.length && t - prepareAt > READY_MS)) {
          boss.phase = 'play';
          boss.startAt = t + LEAD_MS;
          boss.sec = Math.max(...ready.map(r => state(r).finaleSec || 0)) || 20;
        } else if (t - prepareAt > READY_MS * 2) newRound();
      } else if (boss.phase === 'play' && t > boss.startAt + boss.sec * 1000 + 1500) newRound();
      save({at:t, boss});
      setLead(boss);
    }
    function setLead(next) {
      leadAt = now();
      const text = JSON.stringify(next);
      if (lead && JSON.stringify(lead) === text) return;
      lead = JSON.parse(text);
      lastSent = -Infinity; // pass news on at once
      onChange(view());
    }
    function beat() {
      lastSent = now();
      const msg = {id, n:++n, role, up:activeAt === null ? -1 : now() - activeAt, t:now()};
      if (activeAt !== null) msg.state = state(role);
      if (leading() && boss) {
        msg.lead = boss; msg.echo = {};
        for (const r in echo) msg.echo[r] = {id:echo[r].id, t:echo[r].t, held:now() - echo[r].at};
      }
      send(msg);
    }
    function receive(msg) {
      if (!msg || msg.id === id || !ROLES.includes(msg.role) || !(msg.n > (seen[msg.id] || 0))) return;
      seen[msg.id] = msg.n; // the same message arrives through several relays
      if (!msg.state) return; // still listening
      if (msg.role === role) {
        // Two pages for one screen: the one that has been on longer keeps the job.
        const mine = activeAt === null ? -1 : now() - activeAt;
        if (msg.up > mine || (msg.up === mine && msg.id > id)) { rival = now(); if (activeAt !== null) { activeAt = null; lead = null; boss = null; onChange(view()); } }
        return;
      }
      const old = peers[msg.role];
      if (old && old.id !== msg.id && now() - old.at < LOST_MS && old.up + (now() - old.at) > msg.up) return;
      peers[msg.role] = {id:msg.id, at:now(), up:msg.up, state:msg.state};
      echo[msg.role] = {id:msg.id, t:msg.t, at:now()};
      if (msg.lead && msg.role === 'center' && activeAt !== null) {
        if (old && old.id !== msg.id) { there = []; back = []; }
        const e = msg.echo?.[role], t = now(), quickBack = timed(back, t, t - msg.t);
        if (e && e.id === id) offset = (timed(there, t, msg.t - e.held - e.t) - quickBack) / 2;
        setLead(msg.lead);
      }
    }
    let rival = -Infinity, wasConnected = false;
    function tick() {
      const t = now();
      // Back from sleep or a background tab: someone else may have this place now.
      if (t - lastTick > LOST_MS) { activeAt = null; lead = null; boss = null; born = t; }
      lastTick = t;
      if (activeAt === null && t - born > LISTEN_MS && t - rival > LOST_MS) { activeAt = t; lastSent = -Infinity; }
      runLead();
      if (connected() !== wasConnected) { wasConnected = !wasConnected; onChange(view()); }
      const quick = lead && lead.phase !== 'collect' || !leading() && there.length < 25;
      if (activeAt !== null && t - lastSent >= (quick ? 700 : 2000)) beat();
    }
    const view = () => ({connected:connected(), round:lead?.round ?? null, done:lead?.done || [], phase:lead?.phase || 'collect', startAt:lead?.startAt ?? null, sec:lead?.sec ?? null});
    const news = () => { lastSent = -Infinity; tick(); };
    return {
      receive, tick, view, online,
      serverNow: () => leading() ? now() : now() + offset,
      face() { me.faceAt = now(); },
      filmStarted() { me.busy = true; news(); },
      filmEnded(played = true) { me.busy = false; if (played && lead) me.doneRound = lead.round; news(); },
      finaleReady(sec) { me.readyRound = lead?.round ?? null; me.finaleSec = sec || null; news(); }
    };
  }
  return {createGroup};
});
