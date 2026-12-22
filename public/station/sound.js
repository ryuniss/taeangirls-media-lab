// All offsets follow the visible clip's media clock, including rate changes.
// The inspection track ends at the close-up loop boundary (3.8 s).
(function () {
  'use strict';
  const Context = window.AudioContext || window.webkitAudioContext;
  let ctx, bus, muted = false;
  const quiet = {follow(){}, success(){}, status(){return 'unavailable';}};
  function initialize() {
    ctx = new Context({latencyHint:'interactive'});
    bus = ctx.createGain();
    bus.gain.value = .85;
    bus.connect(ctx.destination);
    function unlock() {
      if (ctx.state === 'suspended') ctx.resume().catch(()=>{});
    }
    window.addEventListener('pointerdown',unlock);
    window.addEventListener('keydown',e=>{
      unlock();
      if (e.code==='KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        muted = !muted;
        bus.gain.setTargetAtTime(muted ? 0 : .85,ctx.currentTime,.012);
      }
    });
  }
  window.createCharacterSound = function(role,embedded) {
    if (!Context || new URLSearchParams(location.search).get('sound')==='off') return quiet;
    try { if(!ctx) initialize(); } catch { return quiet; }
    const buffers = {};
    const names=['greeting','inspect','return','together','success'];
    for(const name of names) {
      const key=role+'-'+name;
      if(embedded && !embedded[key]) continue;
      const url=embedded ? 'data:audio/wav;base64,'+embedded[key] : '/station/sounds/'+key+'.wav';
      fetch(url).then(r=>{
        if(!r.ok) throw new Error('HTTP '+r.status);
        return r.arrayBuffer();
      }).then(data=>ctx.decodeAudioData(data)).then(b=>{buffers[name]=b;})
        .catch(e=>console.warn('Sound unavailable',key,e.message));
    }
    let current=null, count=0;
    function stop() {
      if (!current) return;
      current.level.gain.setTargetAtTime(0,ctx.currentTime,.009);
      current.node.stop(ctx.currentTime+.045);
      current=null;
    }
    function start(name,t,rate) {
      const node=ctx.createBufferSource(),level=ctx.createGain();
      node.buffer=buffers[name];
      node.playbackRate.value=rate;
      node.connect(level).connect(bus);
      const now=ctx.currentTime;
      level.gain.value=0;
      level.gain.linearRampToValueAtTime(1,now+.005);
      node.start(now,t);
      count++;
      current={node,level,name,t,now,rate};
    }
    function follow(name,video) {
      if(name==='individual' && current?.name==='success') return;
      const b=buffers[name], t=video?.currentTime || 0;
      if(!b || ctx.state!=='running' || !video || video.paused || video.ended ||
        video.seeking || video.readyState<2 || t>=b.duration-.002) return stop();
      const rate=video.playbackRate;
      if(current && current.name===name) {
        const now=ctx.currentTime;
        const predicted=current.t+(now-current.now)*current.rate;
        if(Math.abs(predicted-t)<.105) {
          if(rate!==current.rate) {
            current.node.playbackRate.value=rate;
            Object.assign(current,{t:predicted,rate,now});
          }
          return;
        }
      }
      stop();
      start(name,t,rate);
    }
    function success() {
      stop();
      if(ctx.state==='running' && buffers.success) start('success',0,1);
    }
    return {follow,success,status:()=>({state:ctx.state,muted,loaded:Object.keys(buffers).length,
      track:current?.name || null,starts:count})};
  };
})();
