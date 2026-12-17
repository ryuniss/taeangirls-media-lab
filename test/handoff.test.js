const test=require('node:test');
const assert=require('node:assert/strict');
const plan=require('../public/shared/handoff.js');
test('card entry from every 30fps idle frame has a short, forward-only release',()=>{
  for(const role of ['left','center','right']) for(const name of ['idle','greeting','waiting']){
    for(let frame=0;frame<120;frame++){
      const {rate,delay}=plan(role,name,frame/30);
      assert.ok(delay>0 && delay<1.8 && rate>=1 && rate<=1.38);
    }
  }
});
