// Idle clips joined without a gap. Every clip starts and ends on the same
// front-facing pose, so the finished clip stays on screen until the next one
// has a decoded frame. Clips are kept in memory: once loaded, a slow or broken
// connection cannot interrupt the loop.
window.createClips = function ({role, players, order, onEnded, onError}) {
  const files = {};
  let [front, spare] = players;
  let token = 0, at = -1;
  for (const v of players) {
    v.muted = true;
    v.onended = () => { if (v === front) onEnded(); };
    v.onerror = () => { if (v.getAttribute('src')) onError(); };
  }
  async function load(name) {
    const r = await fetch(role + '-' + name + '.mp4');
    if (!r.ok) throw new Error(name + ' HTTP ' + r.status);
    files[name] = URL.createObjectURL(new Blob([await r.arrayBuffer()], {type:'video/mp4'}));
  }
  // Only the first clip is worth waiting for. A clip that fails to load is skipped.
  async function open(first) {
    await load(first);
    (async () => {
      for (const name of new Set(order)) {
        if (!files[name]) await load(name).catch(e => console.warn('Clip unavailable', e.message));
      }
    })();
  }
  // `shown` runs once the clip is actually visible.
  function play(name, shown) {
    const id = ++token, v = spare;
    at = order.indexOf(name);
    v.src = files[name];
    v.play().catch(() => { if (id === token) onError(); });
    (function reveal() {
      if (id !== token) return;
      if (v.readyState < 2 || !(v.currentTime > 0)) return requestAnimationFrame(reveal);
      spare = front;
      front = v;
      front.style.zIndex = 1;
      spare.style.zIndex = 0;
      shown?.();
    })();
  }
  // The next loaded clip in the order, leaving out any that `skip` rejects.
  function next(skip = () => false) {
    for (let i = 1; i <= order.length; i++) {
      const name = order[(at + i) % order.length];
      if (files[name] && !skip(name)) return name;
    }
    return order[0];
  }
  return {
    open, play, next,
    // Stay on the visible clip; drop one that was still being prepared.
    settle() { token++; spare.pause(); },
    get front() { return front; }
  };
};
