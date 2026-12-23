'use strict';
window.faceMode=true;
// Visitors further than this (estimated from face size) are asked to come closer.
// Try another value without editing: add ?distance=90 to the address.
const FACE={maxDistanceCm:Number(new URLSearchParams(location.search).get('distance'))||150,centerWidth:.5};
// One link per computer: ?pc=left, ?pc=center or ?pc=right skips the picker and
// keeps that character on screen, visitor after visitor. Works with ?distance=.
// Also /left/, /center/ and /right/, which lead here. Capitals and stray spaces do no harm.
const named=/[?&#](?:pc=)?\W*(left|center|right)\b/i.exec((location.search+location.hash).replace(/%20|\+/g,' '));
const fixed=named?named[1].toLowerCase():null;
if(fixed)document.body.classList.add('fixed');
// Screens opened with ?pc= are joined (see group.js). All use the exhibition's room
// unless the link names another: add &room=test1 to try things without disturbing it.
const query=new URLSearchParams(location.search);
const room=fixed&&(query.get('room')||'3b0d6b5062');
// The films played are forgotten once nobody has been at any screen for this long.
// Set on the center screen's link to change it: &empty=90 (seconds, 0 = never).
const EMPTY_SEC=query.has('empty')?Number(query.get('empty'))||0:120;
const LOST_INVITE_MS=15000; // the words on black go away this long after the other screens are gone
const LAST_PICTURE_SEC=3; // how long the finale's last picture stays before everything starts over
const $=id=>document.getElementById(id);
const cam=$('cam'), light=$('faceLight'), movie=$('movie');
// Played in this order while nobody is recognised. `together` walks up to the
// glass and back, so it only starts when nobody has been in view for a while.
const IDLE_CLIPS=['greeting','idle','waiting','together','detecting','recognized'];
const IDLE_LINES={greeting:'hello',idle:'close',waiting:'card',recognized:'close',detecting:'lens'};
const EMPTY_MS=8000;
let stream,worker,timer,finished=false;
function release(){
 clearInterval(timer);
 stream?.getTracks().forEach(t=>t.stop());
 worker?.terminate();
}
function leave(message=''){
 if(finished)return;
 finished=true;release();
 if(fixed)return recover(message);
 sessionStorage.setItem('demoNote',message);
 location.reload();
}
// Nobody may be around to press a button, so a fixed screen retries by itself.
function recover(message){
 $('scene').hidden=true;$('home').style.display='';
 $('msg').textContent=message;
 setTimeout(()=>location.reload(),5000);
}
$('msg').textContent=sessionStorage.getItem('demoNote')||'';
sessionStorage.removeItem('demoNote');
$('exit').onclick=()=>leave();
window.addEventListener('pagehide',release);
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>start(b.dataset.id));
async function start(role){
 document.querySelectorAll('nav button').forEach(b=>b.disabled=true);
 $('msg').textContent='카메라를 허용해 줘. 곧 만날 수 있어!';
 const sound=createCharacterSound(role);
 const src=name=>role+'-'+name+'.mp4';
 const hold=createFaceHold(),closer=createCloserPrompt();
 const fail=()=>leave(fixed?'잠깐만 기다려 줘. 금방 다시 올게!':'잠시 후 다시 눌러 줄래? 인터넷 연결도 확인해 줘.');
 const inspect=createInspection({role,video:$('closeup'),src:src('inspect'),returnVideo:$('back'),returnSrc:src('return'),onError:fail});
 light.dataset.role=role;
 const filmSrc=src('movie')+'?v=4'; // raise v when a film is replaced
 movie.src=filmSrc;movie.onended=()=>fixed?afterFilm():leave();movie.onerror=fail;
 // Keep the whole film in memory once it has arrived, so weak Wi-Fi cannot stall it.
 // Until then it streams from the site. Never swapped while it is on screen.
 // no-store: the player's paused preload locks the cached copy and would block this.
 let film=null;
 const useFilm=()=>{if(film&&movie.src!==film)movie.src=film;};
 fetch(filmSrc,{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.arrayBuffer();})
  .then(async data=>{
   const blob=new Blob([data],{type:'video/mp4'});
   await blob.slice(-1).arrayBuffer(); // a full disk can leave an unreadable copy
   film=URL.createObjectURL(blob);if(!playing)useFilm();
  })
  .catch(e=>console.warn('Film not kept in memory',e.message));
 // Films play with their own sound. A browser that refuses sound before the
 // first click still shows the film, and that click turns the sound on.
 async function playFilm(){
  movie.muted=false;
  try{await movie.play();}
  catch(e){
   if(e.name!=='NotAllowedError')throw e;
   movie.muted=true;await movie.play();
  }
 }
 window.addEventListener('pointerdown',()=>{movie.muted=false;});
 let name='greeting',ready=false,busy=false,deadline=0,last=-1,seenAt=0,visible=false,playing=false,restUntil=0;
 let faceAt=-Infinity,pending=false,faceRun=0;
 // Joined screens: '' while greeting or showing the film, then 'invite' or 'finale'.
 let mode='',group=null,relay=null,inviteRound=0,inviteText='',scheduled=null,finaleTimer=0,lostAt=0;
 const finale=$('finale');
 const clips=createClips({role,players:[$('idle'),$('idleNext')],order:IDLE_CLIPS,onEnded:advance,onError:fail});
 function show(clip,shown){
  clips.play(clip,()=>{if(finished)return;name=clip;shown?.();});
 }
 function advance(){
  if(mode==='finale')return show('waiting');
  if(inspect.active||playing)return;
  if(pending)return approach();
  const occupied=performance.now()-faceAt<EMPTY_MS;
  show(clips.next(clip=>clip==='together'&&occupied));
 }
 function approach(){
  pending=false;clips.settle();
  deadline=inspectionDeadline();inspect.begin(clips.front,name,deadline);
 }
 // Wait for the next visitor without reloading, so the camera and sound stay on.
 // The last picture stays up until the greeting is ready to replace it.
 function again(){
  clearInterval(finaleTimer);
  mode='';scheduled=null;playing=true;
  show('greeting',()=>{
   if(mode)return; // the finale became due meanwhile
   document.body.classList.remove('curtain');
   finale.pause();finale.style.opacity='0';finale.playbackRate=1;
   inspect.clear();hold.reset();closer.clear();light.classList.remove('visible');
   movie.style.opacity='0';
   setTimeout(()=>{movie.currentTime=0;useFilm();$('back').currentTime=0;},300);
   deadline=0;seenAt=0;visible=false;playing=false;
   restUntil=performance.now()+4000; // let the greeting finish first
   requestAnimationFrame(tick);
  });
 }
 // The film is over: count it, then name the friends whose films are still to come.
 function afterFilm(){
  group?.filmEnded();
  const view=group?.view();
  if(!view?.connected)return again();
  if(due(view))return standBy();
  const cue=inviteCue(role,view.done);
  if(cue==='ready')return standBy();
  mode='invite';inviteRound=view.round;inviteText=cue;lostAt=0;
  document.body.classList.add('curtain');
  showDialogue(role,'waiting','',0,cue);
 }
 // The words stay until the finale is due. They give way to the greeting when a new
 // round begins (nobody was around for a while) or the other screens are out of reach.
 function keepInviting(view){
  if(due(view))return standBy();
  if(!view.connected){
   lostAt=lostAt||performance.now();
   if(performance.now()-lostAt>LOST_INVITE_MS)again();
   return;
  }
  lostAt=0;
  if(view.round!==inviteRound)return again();
  const cue=inviteCue(role,view.done);
  if(cue!==inviteText&&cue!=='ready'){inviteText=cue;showDialogue(role,'waiting','',0,cue);}
 }
 // The finale is due: keep the character waiting until all screens start together.
 function standBy(){
  if(mode==='finale')return;
  mode='finale';playing=true;pending=false;lostAt=0;
  inspect.clear();hold.reset();closer.clear();light.classList.remove('visible');visible=false;
  clips.front.playbackRate=1;
  sound.follow('',clips.front);
  show('waiting',()=>{
   if(mode!=='finale')return;
   movie.style.opacity='0';document.body.classList.remove('curtain');
   showDialogue(role,'finale_ready','',0);
  });
  loadFinale();
 }
 let finaleBlob=null;
 function loadFinale(){
  finale.muted=true;finale.playbackRate=1;
  const tell=()=>{if(mode==='finale')group.finaleReady(finale.duration||null);};
  const url=finaleBlob||src('finale')+'?v=8'; // raise v when a finale film is replaced
  if(!finale.src.endsWith(url))finale.src=url;
  finale.currentTime=0;
  if(finale.readyState>=3)tell();else finale.addEventListener('canplay',tell,{once:true});
 }
 function playFinale(startAt){
  if(scheduled===startAt)return;
  scheduled=startAt;
  const passed=()=>(group.serverNow()-startAt)/1000;
  const mine=()=>mode==='finale'&&scheduled===startAt;
  // The last picture stays up; counted from the common start, so all screens leave it together.
  const over=()=>{
   if(!mine())return;
   finale.onended=null;clearInterval(finaleTimer);
   const left=(finale.duration||20)+LAST_PICTURE_SEC-passed();
   setTimeout(()=>{if(mine())again();},Math.min(Math.max(left,0),LAST_PICTURE_SEC+1)*1000);
  };
  finale.onended=over;
  (async function wait(){
   if(!mine())return;
   if(passed()<-.004)return passed()<-.3?setTimeout(wait,100):requestAnimationFrame(wait);
   if(passed()>(finale.duration||20))return again(); // far too late to join
   if(passed()>.1)finale.currentTime=passed(); // joined late
   finale.muted=false; // each film carries what is heard on its own side; the music is in the center one
   try{await finale.play();}
   catch(e){if(e.name==='NotAllowedError'){finale.muted=true;await finale.play().catch(()=>{});}}
   if(!mine())return;
   finale.style.opacity='1';showDialogue(role,'finale_playing','',0);
   clearInterval(finaleTimer);
   finaleTimer=setInterval(()=>{
    if(passed()>(finale.duration||20)+1)return over();
    if(finale.paused||finale.seeking||finale.readyState<2)return;
    const fix=MLClock.computeDriftCorrection(passed(),finale.currentTime,
     role==='center'?{}:{gain:2,maxRateAdjust:.06}); // the music screen is nudged most gently
    if(fix.action==='seek')finale.currentTime=fix.to;else finale.playbackRate=fix.rate;
    drift=fix.drift;
   },400);
  })();
 }
 let drift=null;
 // The finale is coming or running, and not already at its end.
 function due(view){
  return view.connected&&(view.phase==='prepare'||view.phase==='play'&&group.serverNow()<view.startAt+((view.sec||20)-2)*1000);
 }
 // Called whenever the leading screen has news or the connection comes or goes.
 function onGroup(view){
  if(finished||$('scene').hidden)return;
  if(mode==='finale'){
   if(view.connected)lostAt=0;else lostAt=lostAt||performance.now();
   if(view.phase==='play'&&view.connected)playFinale(view.startAt);
   // Called off, or cut off before a start time arrived: greet visitors again.
   else if(scheduled===null&&(view.phase==='collect'||lostAt&&performance.now()-lostAt>15000))again();
   else if(view.phase==='prepare'&&finale.readyState>=3)group.finaleReady(finale.duration||null);
  }else if(mode==='invite')keepInviting(view);
  else if(due(view)&&!playing)standBy();
 }
 async function joinScreens(){
  if(!window.isSecureContext)return;
  document.fonts.load('300 40px "Noto Sans KR Light"','순희').catch(()=>{});
  fetch(src('finale')+'?v=8').then(r=>r.ok?r.blob():null).then(b=>{if(b){finaleBlob=URL.createObjectURL(new Blob([b],{type:'video/mp4'}));if(mode!=='finale')finale.src=finaleBlob;}}).catch(()=>{});
  let saved=null;
  try{saved=JSON.parse(sessionStorage.getItem('mlRound'));}catch{}
  let last='';
  relay=await createRelay({room,onMessage:m=>{group?.receive(m);}});
  group=createGroup({role,id:randomId(),emptySec:EMPTY_SEC,saved,send:m=>relay.send(m),onChange:v=>setTimeout(onGroup,0,v),
   save:s=>{const t=JSON.stringify(s.boss);if(t!==last||s.at%5000<250){last=t;try{sessionStorage.setItem('mlRound',JSON.stringify(s));}catch{}}}});
  // A page in a background tab leaves its place to one that is on show.
  setInterval(()=>{if(document.hidden)return;group.tick();onGroup(group.view());},200);
 }
 // Seen in the console with MLScreens(): is this screen joined, and what is it doing?
 window.MLScreens=()=>({role,mode,playing,clip:name,cam:cam.readyState,relays:relay?.status(),...group?.view(),drift,clockOff:group?Math.round(group.serverNow()-performance.timeOrigin-performance.now()):null,finaleTime:finale.currentTime,finaleMuted:finale.muted,movieMuted:movie.muted,sound:sound.status()});
 try{
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640}},audio:false});
  if(fixed)stream.getVideoTracks()[0].onended=fail;
  cam.srcObject=stream;await cam.play();
 }catch{leave(fixed?'카메라 사용을 허용해 줘. Safari나 Chrome에서 열어 줘!':'카메라 사용을 허용한 뒤 다시 골라 줘. Safari나 Chrome에서 열어 줘!');return;}
 $('home').style.display='none';$('scene').hidden=false;
 try{await clips.open('greeting');}catch{return fail();}
 if(finished)return;
 show('greeting');
 const canvas=document.createElement('canvas'),g=canvas.getContext('2d',{willReadFrequently:true});
 canvas.width=320;canvas.height=Math.round(320*cam.videoHeight/cam.videoWidth);
 worker=new Worker('recognizer.worker.js?v=6');worker.onerror=fail;
 function lost(){
  hold.reset();light.classList.remove('visible');
  if(pending){pending=false;clips.front.playbackRate=1;}
  if(visible)inspect.lost();
  visible=false;
 }
 worker.onmessage=({data:m})=>{
  if(m.type==='error'||m.error)return fail();
  if(m.type==='refs_ready')ready=true;
  if(m.type!=='result')return;
  busy=false;
  const now=performance.now();
  if(m.best?.ok||m.best?.far){
   faceAt=now;
   if(++faceRun>1)group?.face(); // two in a row: a single false one is nobody
  }else faceRun=0;
  if(playing || now<restUntil || (deadline && now>=deadline))return;
  if(!m.best?.ok || now-m.seq>800){closer.sample(!!m.best?.far,now,inspect.active);lost();return;}
  closer.clear();
  visible=true;seenAt=m.seq;
  if(!inspect.active){
   // The close-up starts from the standing pose, so hurry the walk to its end.
   if(name==='together'&&!clips.front.ended){pending=true;clips.front.playbackRate=2;return;}
   approach();
  }
  inspect.found();
  if(inspect.closeAt==null||m.seq<inspect.closeAt)return;
  const ms=hold.sample(true,m.seq,inspect.closeAt,now);
  if(!ms){light.classList.remove('visible');void light.offsetWidth;}
  light.classList.add('visible');
  if(ms>=2000){inspect.confirm(now);if(!fixed)release();}
 };
 if(room)joinScreens().catch(e=>console.warn('Screens not joined',e.message));
 worker.postMessage({type:'init',options:{mode:'face',face:FACE}});
 timer=setInterval(()=>{
  if(!ready||busy||playing||cam.readyState<2||last===cam.currentTime)return;
  last=cam.currentTime;
  g.drawImage(cam,0,0,canvas.width,canvas.height);
  const imageData=g.getImageData(0,0,canvas.width,canvas.height);
  busy=true;worker.postMessage({type:'frame',seq:performance.now(),imageData},[imageData.data.buffer]);
 },200);
 function tick(now){
  if(finished||mode)return;
  if(fixed)$('soundHint').hidden=sound.status().state!=='suspended';
  if(visible && now-seenAt>800)lost();
  const cue=inspect.step(now);
  if(cue==='done'){
   playing=true;light.classList.remove('visible');sound.success();
   group?.filmStarted();
   showDialogue(role,'finale_movie','movie',0); // no caption over the film
   playFilm().catch(fail);
   (function reveal(){
    if(finished)return;
    if(movie.currentTime>0)movie.style.opacity='1';else requestAnimationFrame(reveal);
   })();
   return;
  }
  if(cue==='timeout')return again();
  if(cue==='returning')lost();
  const v=cue?(cue==='returning'?$('back'):$('closeup')):clips.front;
  sound.follow(cue?(cue==='returning'?'return':'inspect'):name,v);
  const nudge=(!cue||cue==='retryCard')&&closer.active(now)?'closer':cue;
  showDialogue(role,cue?'detecting':'idle','animation:'+name,v.currentTime,nudge||(pending?'detecting':IDLE_LINES[name]));
  requestAnimationFrame(tick);
 }
 requestAnimationFrame(tick);
}
window.MLStarted=true; // see the end of index.html
if(fixed)start(fixed);
