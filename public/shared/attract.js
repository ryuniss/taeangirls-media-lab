// Every screen computes the same order from the coordinator's start time.
// The clock is never advanced by a local 'ended' event or random draw.
(function (root) {
  'use strict';
  const roles = ['left','center','right'];
  const orders = [[0,1,2],[1,0,2],[2,0,1],[0,2,1],[1,2,0],[2,1,0]];
  function mix(n) {
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
    return (n ^ (n >>> 16)) >>> 0;
  }
  function score(epoch, elapsed, role, inPlace) {
    if (inPlace) {
      const beat = Math.floor(elapsed/20000);
      elapsed = beat*32000 + 12000 + elapsed%20000;
    }
    const cycle = Math.floor(elapsed / 32000);
    const t = elapsed % 32000;
    const slot = t < 12000 ? 0 : Math.floor(t / 4000) - 2;
    const id = cycle * 6 + slot;
    if (!slot) return { id, name:'together', time:t / 1000, cue:null };
    // Use all six permutations once per deck, avoiding a repeated opener.
    const order = orders[(mix(epoch) % 6 + cycle * (mix(epoch + 1) % 2 ? 1 : 5)) % 6];
    const index = order.indexOf(roles.indexOf(role));
    const pause = mix(epoch + cycle + 3) % 2 ? 2 : 3;
    const lead = slot - (slot > pause ? 2 : 1);
    let name, cue;
    if (slot === pause) {
      name = 'idle';
      cue = 'hold';
    } else if (slot === 5) {
      name = index === 0 ? 'idle' : 'waiting';
      cue = 'lens';
    } else {
      name = index === lead ? 'greeting' : index === (lead + 1) % 3 ? 'waiting' : 'idle';
      cue = name === 'greeting' ? 'hello' : name === 'waiting' ? 'card' : 'close';
    }
    return {id, name, time:(t % 4000) / 1000, cue};
  }
  if (typeof module !== 'undefined') module.exports = score;
  else root.attractScore = score;
})(typeof window !== 'undefined' ? window : globalThis);
