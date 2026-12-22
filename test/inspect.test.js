'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const cardHandoff=require('../public/shared/handoff');
const score=require('../public/shared/attract');
function setup(clock={now:()=>100},withReturn=false){
  const page={window:{},performance:clock,cardHandoff,setTimeout};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/station/inspect.js'),'utf8'),page);
  const player=()=>({currentTime:0,paused:false,readyState:4,style:{},play(){this.paused=false;return Promise.resolve();},pause(){this.paused=true;}});
  const previous=player(),video=player(),back=withReturn ? player():null;
  const handler=page.window.createInspection({role:'center',video,src:'inspect.mp4',returnVideo:back,returnSrc:'return.mp4',onError(){}});
  previous.currentTime=.3;
  handler.begin(previous,'greeting');
  return {handler,previous,video,back};
}
test('in-place playlist never approaches before a card',()=>{
  for(let i=0;i<120000;i+=500)for(const r of ['left','center','right']){
    assert.ok(['greeting','waiting','idle'].includes(score(3456,i,r,true).name));
  }
});
test('a candidate loss does not cancel the approach',()=>{
  const {handler,previous}=setup();
  handler.lost();
  assert.equal(handler.step(450),'detecting');
  handler.clear();
  assert.equal(previous.playbackRate,1);
  assert.equal(handler.active,false);
});
test('early confirmation keeps the bow release and inspection before success',()=>{
  const {handler,video,previous}=setup();
  handler.confirm();
  assert.equal(handler.step(700),'detecting');
  assert.equal(previous.paused,false);
  handler.step(2000);video.currentTime=.1;handler.step(2100);
  assert.equal(video.style.opacity,'1');
  video.currentTime=3.6;
  assert.equal(handler.step(5100),'looking');
  assert.ok(previous.paused);
  video.currentTime=3.8;
  assert.equal(handler.step(7400),'done');
  handler.clear();
  assert.ok(video.paused);
  assert.equal(video.style.opacity,'0');
});
test('hold survives a lost card and many loops until an actual match',()=>{
  const {handler,video}=setup();
  handler.step(2100);handler.lost();
  video.currentTime=3.8;
  assert.equal(handler.step(4900),'retryCard');
  for(let j=0;j<23;j++) {
    video.currentTime=6;video.ended=true;
    assert.equal(handler.step(7000+2200*j),'retryCard');
    assert.equal(video.currentTime,3.8);
  }
  video.ended=false;
  handler.found();
  assert.equal(handler.step(59000),'looking');
  handler.confirm();
  assert.equal(handler.step(59001),'done');
});
test('a missing take yields the standard detecting fallback',()=>{
  const {handler,video}=setup();
  video.error={};
  assert.equal(handler.step(201),'fallback');
  assert.equal(handler.active,false);
});
test('stalled decoder releases only after a verified match',()=>{
  const {handler,video}=setup();
  handler.step(2000); video.currentTime=1;handler.step(2900);
  assert.equal(handler.step(40000),'detecting');
  handler.confirm();
  assert.equal(handler.step(40001),'done');
});

test('timeout at exactly one minute includes the approach and ignores reacquisition',()=>{
  const {handler,video,previous}=setup();
  handler.step(2100);video.currentTime=4;
  handler.lost();handler.found();
  assert.equal(handler.step(60099),'looking');
  assert.equal(handler.step(60100),'timeout');
  handler.clear();
  assert.equal(video.style.opacity,'0');
  assert.equal(previous.playbackRate,1);
});
test('a match just before the deadline survives a delayed tick, a late match does not',()=>{
  for(const offset of [-1,0,1]){
    let now=100;
    const {handler,video,previous}=setup({now:()=>now});
    handler.step(2100);video.currentTime=4;handler.step(5100);
    now=60100+offset;handler.confirm();
    assert.equal(handler.step(60200),offset<0?'done':'timeout');
    handler.clear();
    handler.begin(previous,'idle');
    assert.equal(handler.step(60500),'detecting');
  }
});

test('walk back once after expiry, ignore late matches and wait for last frame',()=>{
  const {handler,video,back}=setup(undefined,true);
  handler.step(2100);video.currentTime=4;
  assert.equal(handler.step(60099),'looking');
  assert.equal(handler.step(60100),'returning');
  handler.confirm(60101);
  back.currentTime=3;
  assert.equal(handler.step(63100),'returning');
  assert.equal(back.currentTime,3);
  assert.equal(video.style.opacity,'0');
  back.ended=true;
  assert.equal(handler.step(68300),'timeout');
  handler.clear();
  assert.equal(back.style.opacity,'0');
});
test('face hold ignores approach, resets on loss and requires two continuous seconds',()=>{
  const page={window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/station/inspect.js'),'utf8'),page);
  const hold=page.window.createFaceHold();
  const sample=(t,ok=true)=>hold.sample(ok,t,4000,t+20);
  for(let t=0;t<4000;t+=200) assert.equal(sample(t),0);
  for(let t=4000;t<6000;t+=200) assert.equal(sample(t),t-4000);
  assert.equal(sample(6000,false),0);
  for(let t=6200;t<=8200;t+=200) assert.equal(sample(t),t-6200);
  assert.equal(sample(9000),0);
  assert.equal(hold.sample(true,9200,4000,9900),0);
});
