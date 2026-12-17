// Out points in the original four-second takes. Wait for the raised hand
// to settle, or for a sideways glance to pass through the frontal pose.
(function(root){
  function handoff(role, name, time) {
    const exits = {
      left:   {greeting:[.21,2.43,3.82],waiting:[.38,1.99,3.83]},
      center: {greeting:[.16,2.68,2.94,3.84],waiting:[.35,2,3.85]},
      right:  {greeting:[.29,1.99,3.66],waiting:[.64,2.38,3.73]}
    };
    const points=exits[role][name];
    if (!points) return {rate:1,delay:.14};
    const end=points.find(t=>t>=time) || 4;
    const remain=Math.max(0,end-time);
    const rate=Math.min(1.38,1+remain*.23);
    return {rate,delay:Math.max(.06,(remain-.13)/rate)};
  }
  if(typeof module!=='undefined')module.exports=handoff;
  else root.cardHandoff=handoff;
})(typeof window!=='undefined'?window:globalThis);
