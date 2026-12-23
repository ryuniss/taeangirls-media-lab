// A separate, muted, preloaded take. The original player stays visible
// throughout the exit cue, including when decoding is slower than expected.
window.inspectionDeadline = () => performance.now() + 60000;
window.createInspection = function ({role, video, src, returnVideo:back, returnSrc, onError}) {
  let session = null;
  video.muted = true;
  video.src = src;
  if (back && returnSrc) { back.muted=true; back.src=returnSrc; }
  function clear() {
    if (!session) return;
    session.previous.playbackRate = 1;
    video.pause();
    video.style.opacity = '0';
    if (back) { back.pause(); back.style.opacity='0'; }
    session = null;
    setTimeout(()=>{ if (!session && video.readyState) video.currentTime=0; },220);
  }
  function begin(previous, name, deadline = window.inspectionDeadline()) {
    if (session) return;
    if (video.readyState && video.currentTime>.01) video.currentTime=0;
    const plan = cardHandoff(role, name, previous.currentTime || 0);
    previous.playbackRate = plan.rate;
    session = {previous, deadline, due:performance.now()+plan.delay*1000, started:false, lostAt:null, confirmed:false};
  }
  function step(now) {
    if (!session) return null;
    const s = session;
    if (!s.confirmed && now >= s.deadline) {
      if (!back || !returnSrc || back.error || s.backFailed) return 'timeout';
      if (!s.returning) {
        s.returning=true;
        s.returnAt=now;
        video.pause();
        back.currentTime=0;
        back.play().catch(()=>{s.backFailed=true;});
      }
      if (back.ended || now-s.returnAt>12000) return 'timeout';
      if (back.currentTime>0) back.style.opacity='1';
      if (back.currentTime>.2) video.style.opacity='0';
      return 'returning';
    }
    // A confirmed card must not get stuck behind a stalled decoder.
    if (s.confirmed && (video.error || s.failed ||
        (s.started && video.currentTime===s.lastTime && now-s.lastAdvance>1700))) return 'done';
    if (video.error || s.failed) {
      onError('inspect video unavailable');
      clear();
      return 'fallback';
    }
    if (!s.started) {
      if (now>=s.due && video.readyState>=2) {
        s.started=true; s.lastAdvance=now; s.lastTime=0;
        video.playbackRate=1.24;
        video.play().catch(()=>{s.failed=true;});
      } else if (now>s.due+1800) s.failed=true;
      return 'detecting';
    }
    const t=video.currentTime;
    if (t!==s.lastTime) {s.lastTime=t; s.lastAdvance=now;}
    if (!s.confirmed && video.paused && !video.ended && !video.seeking && now-s.lastAdvance>1200) {
      s.lastAdvance=now;
      video.play().catch(()=>{if(session===s)s.failed=true;});
    }
    if (t>0 && !s.shown) {
      s.shown=now;
      video.style.opacity='1';
    }
    if (s.shown && now-s.shown>220 && !s.previous.paused) s.previous.pause();
    // The approach only plays once. Frames 115–180 are a closed pose cycle.
    if (t>=2.9 && video.playbackRate!==1) video.playbackRate=1;
    if (!s.close && (t>=3.8 || video.ended)) { s.close=true; s.closeAt=now; }
    if (s.close && s.confirmed) return 'done';
    if (s.close && video.ended && !video.seeking) {
      video.currentTime=3.8;
      video.play().catch(()=>{if(session===s)s.failed=true;});
    }
    if (s.lostAt && now-s.lostAt>450) return 'retryCard';
    return s.close || t>=3.25 ? 'looking' : 'detecting';
  }
  return {
    begin, clear, step,
    previewReturn(){if(session && !session.confirmed) session.deadline=0;},
    get closeAt(){return session?.closeAt;},
    get active(){return !!session;},
    found(){if(session)session.lostAt=null;},
    lost(){if(session)session.lostAt=performance.now();},
    confirm(now=performance.now()){if(session && now<session.deadline){session.confirmed=true;session.lostAt=null;}}
  };
};

// Use capture timestamps, never worker completion times or a free-running timer.
window.createFaceHold = function () {
  let first, last;
  function reset(){ first=last=undefined; }
  return {
    reset,
    sample(ok, captured, eligibleAt, now) {
      if (!ok || eligibleAt==null || captured<eligibleAt || now-captured>800) {
        reset();
        return 0;
      }
      if (last==null || captured-last>800 || captured<=last) first=captured;
      last=captured;
      return Math.min(2000,last-first);
    }
  };
};

// Invite a distant visitor closer, but only after they have stayed in view for
// a moment, and keep the line up long enough to read.
window.createCloserPrompt = function () {
  let since, last, until = 0;
  return {
    clear(){ since=last=undefined; until=0; },
    // `instant`: this visitor was already accepted and has just stepped back.
    sample(far, now, instant) {
      if (!far) return;
      if (last==null || now-last>700) since=now;
      last=now;
      if (instant || now-since>=800) until=now+2000;
    },
    active(now){ return now<until; }
  };
};
