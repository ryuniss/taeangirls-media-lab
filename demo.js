'use strict';
window.faceMode=true;
// Visitors further than this (estimated from face size) are asked to come closer.
// Try another value without editing: add ?distance=90 to the address.
const FACE={maxDistanceCm:Number(new URLSearchParams(location.search).get('distance'))||70,centerWidth:.5};
const $=id=>document.getElementById(id);
const idle=$('idle'), cam=$('cam'), light=$('faceLight'), movie=$('movie');
let stream,worker,timer,finished=false;
function release(){
 clearInterval(timer);
 stream?.getTracks().forEach(t=>t.stop());
 worker?.terminate();
}
function leave(message=''){
 if(finished)return;
 finished=true;release();
 sessionStorage.setItem('demoNote',message);
 location.reload();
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
 const fail=()=>leave('잠시 후 다시 눌러 줄래? 인터넷 연결도 확인해 줘.');
 const inspect=createInspection({role,video:$('closeup'),src:src('inspect'),returnVideo:$('back'),returnSrc:src('return'),onError:fail});
 light.dataset.role=role;
 movie.src=src('movie');movie.onended=()=>leave();movie.onerror=fail;
 let name='greeting',ready=false,busy=false,deadline=0,last=-1,seenAt=0,visible=false,playing=false;
 function attract(){
  idle.src=src(name);idle.play().catch(fail);
 }
 idle.onended=()=>{if(!inspect.active&&!playing){name=name==='greeting'?'idle':'greeting';attract();}};
 idle.onerror=fail;
 try{
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640}},audio:false});
  cam.srcObject=stream;await cam.play();
 }catch{leave('카메라 사용을 허용한 뒤 다시 골라 줘. Safari나 Chrome에서 열어 줘!');return;}
 $('home').style.display='none';$('scene').hidden=false;attract();
 const canvas=document.createElement('canvas'),g=canvas.getContext('2d',{willReadFrequently:true});
 canvas.width=320;canvas.height=Math.round(320*cam.videoHeight/cam.videoWidth);
 worker=new Worker('recognizer.worker.js');worker.onerror=fail;
 function lost(){
  hold.reset();light.classList.remove('visible');
  if(visible)inspect.lost();
  visible=false;
 }
 worker.onmessage=({data:m})=>{
  if(m.type==='error'||m.error)return fail();
  if(m.type==='refs_ready')ready=true;
  if(m.type!=='result')return;
  busy=false;
  const now=performance.now();
  if(playing || (deadline && now>=deadline))return;
  if(!m.best?.ok || now-m.seq>450){closer.sample(!!m.best?.far,now,inspect.active);lost();return;}
  closer.clear();
  if(!inspect.active){deadline=inspectionDeadline();inspect.begin(idle,name,deadline);}
  visible=true;seenAt=m.seq;inspect.found();
  if(inspect.closeAt==null||m.seq<inspect.closeAt)return;
  const ms=hold.sample(true,m.seq,inspect.closeAt,now);
  if(!ms){light.classList.remove('visible');void light.offsetWidth;}
  light.classList.add('visible');
  if(ms>=2000){inspect.confirm(now);release();}
 };
 worker.postMessage({type:'init',options:{mode:'face',face:FACE}});
 timer=setInterval(()=>{
  if(!ready||busy||cam.readyState<2||last===cam.currentTime)return;
  last=cam.currentTime;
  g.drawImage(cam,0,0,canvas.width,canvas.height);
  const imageData=g.getImageData(0,0,canvas.width,canvas.height);
  busy=true;worker.postMessage({type:'frame',seq:performance.now(),imageData},[imageData.data.buffer]);
 },200);
 function tick(now){
  if(finished)return;
  if(visible && now-seenAt>450)lost();
  const cue=inspect.step(now);
  if(cue==='done'){
   playing=true;light.classList.remove('visible');sound.success();
   inspect.clear();idle.pause();movie.hidden=false;movie.play().catch(fail);return;
  }
  if(cue==='timeout')return leave();
  if(cue==='returning')lost();
  const v=cue?(cue==='returning'?$('back'):$('closeup')):idle;
  sound.follow(cue?(cue==='returning'?'return':'inspect'):name,v);
  const nudge=(!cue||cue==='retryCard')&&closer.active(now)?'closer':cue;
  showDialogue(role,cue?'detecting':'idle','animation:'+name,v.currentTime,nudge||(name==='greeting'?'hello':'close'));
  requestAnimationFrame(tick);
 }
 requestAnimationFrame(tick);
}
