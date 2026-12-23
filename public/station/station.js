/* global MLProtocol, MLClock, MLStationMachine, MLRecognizerCore, MLMediaLayer */
/*
 * Station runtime: wires camera -> recognizer worker -> state machine ->
 * media layer, and talks to the coordinator over WebSocket.
 * URL overrides: ?role=left&coordinator=ws://192.168.0.10:8080&debug=1
 */
(function () {
  'use strict';
  var P = MLProtocol; var M = MLStationMachine; var S = M.S; var E = M.E;
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);

  var welcomeAt = null;
  var ensemble = false;
  var playedSlot = -1;
  var scheduledCue = null;
  var curtainTimer = null;
  var sound;
  var lastFaceSeen=true, faceHold = window.createFaceHold(), faceMs = 0, capturedAt, frameTime;
  var closer = window.createCloserPrompt();
  function clearHold() {
    faceHold.reset(); lastFaceSeen=true;
    faceMs=0;
    $('faceLight').classList.remove('visible');
    $('confidenceBar').style.width='0%';
  }
  var inspection = null;
  var inspectionCue = null;
  var detectUntil = 0;
  var discardThrough = 0;
  var available = new Set();
  var cfg = null; var role = null; var media = null;
  var clock = new MLClock.ClockSync(8);
  var ctx = M.initialContext();
  var clientId = P.makeId();
  var sessionId = null;
  var faceAt = null; var faceRun = 0; // last time a face, near or far, was really there
  var doneRoles = []; // screens whose film has played this round
  var ws = null; var wsConnected = false; var reconnectDelay = 1000; var replaced = false;
  var outbox = [];
  var errors = [];
  var camera = { state: 'off', error: null, stream: null };
  var worker = null; var workerState = 'loading'; var inFlight = false; var frameSeq = 0;
  var tracker = null; var lastResult = null; var lastMs = 0;
  var scanning = false; var scanTimer = null;
  var prevSmall = null; var restTimer = null; var greetingTimer = null; var lastGreetingAt = 0;

  // Restore session progress across a page reload (same browser tab only).
  try {
    var saved = JSON.parse(sessionStorage.getItem('ml-station') || 'null');
    if (saved && saved.sessionId) { sessionId = saved.sessionId; ctx.recognized = !!saved.recognized; ctx.individualDone = !!saved.individualDone; }
  } catch (e) { /* ignore */ }
  function persist() {
    try { sessionStorage.setItem('ml-station', JSON.stringify({ sessionId: sessionId, recognized: ctx.recognized, individualDone: ctx.individualDone })); } catch (e) { /* ignore */ }
  }

  function logError(msg) {
    var line = new Date().toLocaleTimeString() + ' ' + msg;
    errors.push(line); if (errors.length > 20) errors.shift();
    console.warn('[station]', msg);
  }

  function notice(text) {
    var n = $('notice');
    if (!text) { n.classList.add('hidden'); n.textContent = ''; return; }
    n.textContent = text; n.classList.remove('hidden');
  }

  // ------------------------------------------------------------ state machine
  function dispatch(event) {
    if (inspection && inspection.active) {
      if (event.type === E.RECOGNIZED || event.type === E.TRIGGER) {
        var acceptedAt = performance.now();
        if (expireDetection(acceptedAt)) return;
        inspection.confirm(acceptedAt);
      }
      if (event.type === E.CANDIDATE_LOST) { inspection.lost(); return; }
      if (event.type === E.CANDIDATE) { inspection.found(); return; }
      if (event.type === E.TRIGGER && ctx.state === S.RECOGNIZED) return;
      if (event.type === E.RESET || (event.type === E.FINALE_PREPARE && (event.force || !M.isShowing(ctx.state)))) {
        inspection.clear();
        inspectionCue = null;
      }
    }
    var r = M.transition(ctx, event);
    ctx = r.ctx;
    if (r.changed && window.faceMode && ctx.state !== S.RECOGNIZED) clearHold();
    if (r.changed) detectUntil = ctx.state === S.DETECTING ? window.inspectionDeadline() : 0;
    r.effects.forEach(runEffect);
    if (r.changed) { updateInstruction(); persist(); sendStatus(); }
  }

  function runEffect(fx) {
    switch (fx.type) {
      case 'play_animation':
        scheduledCue = null;
        clearTimeout(curtainTimer);
        if (inviting() && !fx.behindCurtain) {
          // The film's last picture fades to black first; the character changes unseen.
          curtainTimer = setTimeout(function () {
            if (ctx.state === S.WAITING) runEffect({ type: fx.type, name: fx.name, behindCurtain: true });
          }, 1000);
          break;
        }
        if (inspection && fx.name === 'detecting') {
          media.prepareIndividual();
          inspection.begin(media.animVideo, (media.playback.kind || '').split(':')[1], detectUntil);
          inspectionCue = 'detecting';
          break;
        }
        if (inspection && inspection.active && fx.name === 'recognized') {
          break;
        }
        media.playAnimation(fx.name, function () {
          if (fx.name === 'greeting') dispatch({ type: E.GREETING_DONE });
          else if (fx.name === 'recognized') dispatch({ type: E.RECOGNIZED_ANIM_DONE });
        });
        if (fx.name === 'greeting') {
          clearTimeout(greetingTimer);
          greetingTimer = setTimeout(function () { dispatch({ type: E.GREETING_DONE }); }, (cfg.recognition.greetingHoldMs || 6000));
        }
        break;
      case 'play_individual':
        sound.success();
        media.playIndividual(function () { dispatch({ type: E.INDIVIDUAL_DONE }); });
        break;
      case 'rest':
        clearTimeout(restTimer);
        restTimer = setTimeout(function () { dispatch({ type: E.WAITING_DONE }); }, cfg.recognition.waitingHoldMs || 8000);
        break;
      case 'send_event':
        sendEvent(fx);
        break;
      case 'stop_scanning': stopScanning(); break;
      case 'start_scanning': startScanning(); break;
      case 'preload_finale':
        media.preloadFinale().then(function (r) {
          if (r.superseded && ctx.state !== S.FINALE_LOADING) return;
          dispatch({ type: E.PRELOADED, duration: r.duration });
        });
        break;
      case 'schedule_finale':
        media.startFinale(fx.startAt, function () { dispatch({ type: E.FINALE_ENDED }); });
        break;
      case 'show_blank': media.showBlank(); break;
      case 'stop_all_media': media.stopAll(); break;
      default: break;
    }
  }

  // Between a film and the next visitor: only words on black, naming the friends left.
  function inviting() {
    return ctx.state === S.WAITING && window.inviteCue(role, doneRoles) !== 'ready';
  }

  function updateInstruction() {
    document.body.classList.toggle('curtain', inviting());
    var cue = inspectionCue || (ctx.state === S.IDLE ? scheduledCue : null);
    var waitingForFace = ctx.state === S.IDLE || cue === 'retryCard';
    if (window.faceMode && waitingForFace && closer.active(performance.now())) cue = 'closer';
    if (ctx.state === S.WAITING) cue = window.inviteCue(role, doneRoles);
    window.showDialogue(role, ctx.state, media.playback.kind, media.animVideo.currentTime || 0, cue);
  }

  // Scanning owns the state machine; the attract sequence only owns idle media.
  // Expire only this attempt. Do not reset the coordinator or the other screens.
  function expireDetection(now) {
    if (ctx.state !== S.DETECTING || now < detectUntil) return false;
    stopScanning();
    if (window.faceMode) clearHold();
    if (inspection && inspection.active) return true;
    return finishExpiry();
  }

  function finishExpiry() {
    if (inspection) inspection.clear();
    inspectionCue = null;
    discardThrough = frameSeq;
    lastResult = null;
    $('confidenceBar').style.width = '0%';
    startScanning();
    dispatch({type:E.CANDIDATE_LOST});
    return true;
  }

  function tick() {
    var now = performance.now();
    if (window.faceMode && (faceMs || $('faceLight').classList.contains('visible')) && ctx.state===S.DETECTING && (now-capturedAt>450 || camera.state!=='on')) clearHold();
    if (expireDetection(now) && !(inspection && inspection.active)) return;
    if (inspection && inspection.active) {
      var status = inspection.step(now);
      if (status === 'timeout') return finishExpiry();
      if (status === 'done' || status === 'fallback') {
        inspection.clear();
        inspectionCue = null;
        if (status === 'fallback') {
          inspection = null;
          runEffect({type:'play_animation',name:ctx.state});
        } else dispatch({type:E.RECOGNIZED_ANIM_DONE});
      } else inspectionCue = status;
    }
    if (ensemble && welcomeAt != null && clock.estimate && ctx.state === S.IDLE && !replaced) {
      var elapsed = clock.serverNow() - welcomeAt;
      if (elapsed >= 0) {
        var slot = window.attractScore(welcomeAt, elapsed, role, !!inspection);
        var name = available.has(slot.name) ? slot.name : 'idle';
        if (slot.id !== playedSlot && (slot.time < 0.8 || (slot.id === 0 && slot.time < 3))) {
          playedSlot = slot.id;
          scheduledCue = slot.cue;
          media.playAnimation(name);
        }
        var video = media.animVideo;
        if (slot.id === playedSlot && !media.switching && media.playback.kind === 'animation:' + name) {
          if (media.playback.placeholder && name !== 'idle') {
            available.delete(name);
            media.playAnimation('idle');
          } else if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - slot.time) > 0.16) {
            video.currentTime = slot.time;
          }
        }
      }
    }
    updateInstruction();
    const pb = currentPlayback();
    const soundName = (pb.kind || '').replace(/^animation:/,'');
    const player = soundName==='return' ? $('returnVideo') : soundName==='inspect' ? $('inspectVideo') : media.animVideo;
    sound.follow(pb.placeholder ? '' : soundName, player);
  }

  // ---------------------------------------------------------------- network
  function coordinatorWsUrl() {
    var u = params.get('coordinator') || cfg.coordinatorUrl || ('ws://' + location.hostname + ':8080');
    if (!/^wss?:\/\//.test(u)) u = 'ws://' + u;
    if (!/\/ws\/?$/.test(u)) u = u.replace(/\/$/, '') + '/ws';
    return u;
  }

  function wsSend(msg) {
    if (ws && ws.readyState === 1) { ws.send(JSON.stringify(msg)); return true; }
    return false;
  }

  function sendEvent(fx) {
    var msg = Object.assign({ type: P.C2S.EVENT, eventId: P.makeId(), sessionId: sessionId }, fx);
    delete msg.type; msg.type = P.C2S.EVENT;
    if (!wsSend(msg)) {
      outbox.push(msg);
      if (outbox.length > 50) outbox.shift();
    }
  }

  function connect() {
    if (replaced) return;
    var url = coordinatorWsUrl();
    try { ws = new WebSocket(url); } catch (e) { logError('WebSocket: ' + e.message); return scheduleReconnect(); }
    ws.onopen = function () {
      wsConnected = true; reconnectDelay = 1000;
      $('offline').classList.add('hidden');
      wsSend({ type: P.C2S.HELLO, role: role, clientId: clientId, sessionId: sessionId,
        progress: { recognized: ctx.recognized, individualDone: ctx.individualDone, showing: M.isShowing(ctx.state) } });
      // Burst of pings for a quick clock estimate, then periodic.
      for (var i = 0; i < 5; i++) setTimeout(ping, i * 150);
      // Flush queued events (coordinator drops stale/duplicate ones).
      var q = outbox; outbox = [];
      q.forEach(function (m) { if (m.sessionId === sessionId) wsSend(m); });
      sendStatus();
    };
    ws.onmessage = function (ev) {
      var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
      handleMessage(msg);
    };
    ws.onclose = function () {
      wsConnected = false;
      if (!replaced) $('offline').classList.remove('hidden');
      scheduleReconnect();
    };
    ws.onerror = function () { /* onclose follows */ };
  }

  function scheduleReconnect() {
    if (replaced) return;
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(5000, reconnectDelay * 1.5);
  }

  function ping() { wsSend({ type: P.C2S.PING, t0: clock.now() }); }

  function handleMessage(msg) {
    switch (msg.type) {
      case P.S2C.PONG: clock.addPong(msg.t0, msg.serverTime, clock.now()); break;
      case P.S2C.WELCOME:
        if (msg.welcomeAt !== welcomeAt) playedSlot = -1;
        welcomeAt = msg.welcomeAt;
        break;
      case P.S2C.RESET:
        welcomeAt = msg.welcomeAt; playedSlot = -1;
        sessionId = msg.sessionId; outbox = []; doneRoles = [];
        dispatch({ type: E.RESET });
        break;
      case P.S2C.PROGRESS:
        if (msg.sessionId === sessionId) doneRoles = msg.done || [];
        break;
      case P.S2C.TRIGGER:
        if (msg.sessionId === sessionId) dispatch({ type: E.TRIGGER, source: msg.source || 'admin' });
        break;
      case P.S2C.FINALE_PREPARE:
        if (msg.sessionId === sessionId) dispatch({ type: E.FINALE_PREPARE, force: !!msg.force });
        break;
      case P.S2C.FINALE_START:
        if (msg.sessionId === sessionId) dispatch({ type: E.FINALE_START, startAt: msg.startAt });
        break;
      case P.S2C.REPLACED:
        replaced = true;
        notice('나를 만나려면 옆 화면을 봐 줄래?');
        stopScanning(); media.stopAll();
        break;
      case 'reload': location.reload(); break;
      default: break;
    }
  }

  function currentPlayback() {
    if (inspection && inspection.active) {
      var returning = inspectionCue === 'returning';
      var v = $(returning ? 'returnVideo' : 'inspectVideo');
      return {kind: returning ? 'animation:return' : 'animation:inspect', time:v.currentTime, paused:v.paused, ready:v.readyState, rate:v.playbackRate};
    }
    return media && media.playback;
  }

  function sendStatus() {
    wsSend({ type: P.C2S.STATUS, status: {
      state: ctx.state,
      camera: camera.state + (camera.error ? ': ' + camera.error : ''),
      recognizer: workerState,
      lastMatch: lastResult ? { id: lastResult.id, good: lastResult.good, inliers: lastResult.inliers, ok: lastResult.ok, ms: lastMs } : null,
      streak: tracker ? tracker.streak : 0,
      clockOffsetMs: clock.estimate ? Math.round(clock.offset()) : null,
      rttMs: clock.estimate ? Math.round(clock.estimate.rtt) : null,
      playback: currentPlayback(),
      missingMedia: media ? Object.keys(media.missing) : [],
      faceAgoMs: faceAt === null ? null : Math.round(performance.now() - faceAt),
      errors: errors.slice(-5),
      userAgent: navigator.userAgent
    } });
  }

  // ----------------------------------------------------------------- camera
  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camera.state = 'error'; camera.error = 'getUserMedia 미지원 (localhost로 접속했는지 확인)';
      notice('카메라가 잠들었어. 선생님을 불러 줄래?');
      return;
    }
    camera.state = 'starting';
    var vc = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 30 } };
    if (cfg.station.cameraDeviceId) vc.deviceId = { exact: cfg.station.cameraDeviceId };
    navigator.mediaDevices.getUserMedia({ video: vc, audio: false }).then(function (stream) {
      camera.stream = stream; camera.state = 'on'; camera.error = null;
      if (!replaced && !/^(error|no-references)/.test(workerState)) notice(null);
      var pv = $('cameraPreview'); pv.srcObject = stream; pv.play().catch(function () {});
      stream.getVideoTracks().forEach(function (t) {
        t.onended = function () { camera.state = 'error'; camera.error = 'camera disconnected'; notice('잠깐만, 카메라를 다시 켜 볼게!'); logError('카메라 연결 끊김'); retryCamera(); };
      });
    }).catch(function (err) {
      camera.state = 'error';
      var name = err && err.name;
      camera.error = name || String(err);
      var text = name === 'NotAllowedError' ? '카메라 권한이 거부되었습니다 (브라우저 설정 확인)'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? '카메라를 찾을 수 없습니다'
        : name === 'NotReadableError' ? '카메라를 다른 프로그램이 사용 중입니다'
        : '카메라 오류: ' + camera.error;
      notice('지금은 그림이 안 보여. 선생님을 불러 줄래?');
      logError('camera: ' + camera.error);
      retryCamera();
    });
  }
  function retryCamera() {
    if (camera.stream) { camera.stream.getTracks().forEach(function (t) { t.stop(); }); camera.stream = null; }
    setTimeout(startCamera, 5000);
  }

  // ------------------------------------------------------------- recognizer
  function loadImageData(url, maxSize) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var s = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        var g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
        resolve(g.getImageData(0, 0, c.width, c.height));
      };
      img.onerror = function () { reject(new Error('reference image missing: ' + url)); };
      img.src = url;
    });
  }

  function startWorker() {
    var rc = cfg.recognition;
    tracker = new MLRecognizerCore.ConfidenceTracker(rc);
    try { worker = new Worker('/station/recognizer.worker.js'); } catch (e) { workerState = 'error: ' + e.message; return; }
    worker.onmessage = function (ev) {
      var m = ev.data;
      if (m.type === 'cv_ready') workerState = 'opencv-ready';
      else if (m.type === 'refs_ready') { workerState = 'ready (' + m.refs.length + ' refs)'; }
      else if (m.type === 'error') { workerState = 'error'; logError(m.error); notice('나랑 같이 선생님을 불러 볼까?'); }
      else if (m.type === 'result') onResult(m);
    };
    worker.onerror = function (e) { workerState = 'error'; logError('worker: ' + (e.message || 'unknown')); };
    if (rc.mode === 'face') {
      worker.postMessage({type:'init', options:rc, refs:[]});
      return;
    }
    var refs = cfg.station.referenceImages || [];
    Promise.all(refs.map(function (p, i) {
      return loadImageData('/' + p.replace(/^\/+/, ''), rc.referenceMaxSize || 480)
        .then(function (d) { return { id: p, imageData: d }; })
        .catch(function (e) { logError(e.message); return null; });
    })).then(function (list) {
      list = list.filter(Boolean);
      if (!list.length) { workerState = 'no-references'; notice('내 그림을 못 찾겠어. 선생님을 불러 줄래?'); }
      worker.postMessage({ type: 'init', options: rc, refs: list });
    });
  }

  function startScanning() {
    scanning = true;
    if (tracker) tracker.reset();
    if (window.faceMode) { clearHold(); discardThrough=frameSeq; frameTime=undefined; }
    prevSmall = null;
    if (!scanTimer) scanTimer = setInterval(scanTick, cfg.recognition.intervalMs || 200);
  }
  function stopScanning() { scanning = false; clearTimeout(greetingTimer); }

  function scanTick() {
    if (!scanning || !M.isScanning(ctx.state) || camera.state !== 'on') return;
    var v = $('cameraPreview');
    if (!v.videoWidth) return;
    var c = $('frameCanvas');
    var w = cfg.recognition.processWidth || 320;
    var h = Math.round(w * v.videoHeight / v.videoWidth);
    if (c.width !== w) { c.width = w; c.height = h; }
    var g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(v, 0, 0, w, h);
    var data = g.getImageData(0, 0, w, h);
    detectMotion(data);
    if (worker && !inFlight && workerState.indexOf('ready (') === 0) {
      if (window.faceMode && (v.readyState<2 || v.paused || v.currentTime===frameTime)) {
        clearHold();
        return;
      }
      frameTime=v.currentTime;
      capturedAt=performance.now();
      inFlight = true;
      worker.postMessage({ type: 'frame', seq: ++frameSeq, imageData: data }, [data.data.buffer]);
    }
  }

  function detectMotion(img) {
    // 40x30 luminance grid, mean abs difference between frames.
    var gw = 40; var gh = 30; var small = new Float32Array(gw * gh);
    var sx = img.width / gw; var sy = img.height / gh;
    for (var y = 0; y < gh; y++) for (var x = 0; x < gw; x++) {
      var i = ((Math.floor(y * sy) * img.width) + Math.floor(x * sx)) * 4;
      small[y * gw + x] = (img.data[i] * 0.3 + img.data[i + 1] * 0.59 + img.data[i + 2] * 0.11) / 255;
    }
    if (prevSmall) {
      var sum = 0; for (var k = 0; k < small.length; k++) sum += Math.abs(small[k] - prevSmall[k]);
      var cooldown = (cfg.recognition.greetingCooldownMs || 20000);
      if (!ensemble && sum / small.length > (cfg.recognition.motionThreshold || 0.04) && ctx.state === S.IDLE && Date.now() - lastGreetingAt > cooldown) {
        lastGreetingAt = Date.now();
        dispatch({ type: E.MOTION });
      }
    }
    prevSmall = small;
  }

  function onResult(m) {
    inFlight = false;
    if (m.seq <= discardThrough || expireDetection(performance.now())) return;
    if (window.faceMode && (m.error || m.skipped)) clearHold();
    if (m.error) { logError('recognizer: ' + m.error); return; }
    if (m.skipped || !scanning || !M.isScanning(ctx.state)) return;
    lastResult = m.best; lastMs = m.ms;
    // Two frames in a row, so a one-frame false detection is not a visitor.
    faceRun = m.best && (m.best.ok || m.best.far) ? faceRun + 1 : 0;
    if (faceRun >= 2) faceAt = performance.now();
    if (window.faceMode) {
      var now=performance.now();
      var seen=!!(m.best && m.best.ok && camera.state==='on' && now-capturedAt<=450);
      if (seen) closer.clear(); else closer.sample(!!(m.best && m.best.far), now, ctx.state===S.DETECTING);
      if (ctx.state!==S.DETECTING) {
        if (seen) dispatch({type:E.CANDIDATE});
        return;
      }
      var eligibleAt=inspection ? inspection.closeAt : detectUntil-60000;
      faceMs=faceHold.sample(seen,capturedAt,eligibleAt,now);
      $('confidenceBar').style.width=(faceMs/20)+'%';
      const stars=$('faceLight');
      if (faceMs===0 && stars.classList.contains('visible')) {
        stars.classList.remove('visible');
        void stars.offsetWidth;
      }
      stars.classList.toggle('visible',seen && eligibleAt!=null && capturedAt>=eligibleAt);
      if (inspection && inspection.active) {
        if (seen) inspection.found();
        else if (lastFaceSeen) inspection.lost();
      }
      lastFaceSeen=seen;
      if (faceMs===2000) dispatch({type:E.RECOGNIZED});
      return;
    }
    var u = tracker.update(m.best);
    $('confidenceBar').style.width = Math.round(u.confidence * 100) + '%';
    if (inspection && inspection.active && m.best && m.best.ok) inspection.found();
    if (u.event === 'recognized') dispatch({type:E.RECOGNIZED});
    else if (u.event === 'candidate' && m.best && m.best.ok) dispatch({ type: E.CANDIDATE });
    else if (u.streak === 1 && ctx.state !== S.DETECTING) dispatch({type:E.CANDIDATE});
    else if (u.event === 'lost') dispatch({ type: E.CANDIDATE_LOST });
  }

  // ------------------------------------------------------------------ debug
  function renderDebug() {
    if ($('debug').classList.contains('hidden')) return;
    var lines = [
      'role: ' + role + '   session: ' + sessionId,
      'state: ' + ctx.state,
      'coordinator: ' + (wsConnected ? 'connected' : 'DISCONNECTED') + '  ' + coordinatorWsUrl(),
      'clock offset: ' + (clock.estimate ? Math.round(clock.offset()) + 'ms (rtt ' + Math.round(clock.estimate.rtt) + 'ms)' : '-'),
      'sound: ' + JSON.stringify(sound.status()),
      'camera: ' + camera.state + (camera.error ? ' (' + camera.error + ')' : ''),
      'recognizer: ' + workerState + (lastResult ? '  best=' + lastResult.id.split('/').pop() + ' good=' + lastResult.good + ' inl=' + lastResult.inliers + (lastResult.ok ? ' OK' : '') + ' ' + lastMs + 'ms' : ''),
      window.faceMode ? '얼굴 연속 감지 '+faceMs+' / 2000 ms   추정 거리 '+(lastResult && lastResult.distanceCm ? lastResult.distanceCm+'cm' : '-')+' (기준 '+cfg.recognition.face.maxDistanceCm+'cm)' : 'streak: ' + (tracker ? tracker.streak : 0) + '/' + cfg.recognition.requiredConsecutiveFrames,
      'playback: ' + JSON.stringify(media.playback),
      'missing media: ' + Object.keys(media.missing).length,
      'errors:\n  ' + errors.slice(-5).join('\n  ')
    ];
    $('debugText').innerHTML = '<pre></pre>';
    $('debugText').firstChild.textContent = lines.join('\n');
  }

  function toggleDebug() {
    var d = $('debug'); d.classList.toggle('hidden');
    document.body.classList.toggle('debug-on', !d.classList.contains('hidden'));
  }
  function fullscreen() {
    var el = document.documentElement;
    (el.requestFullscreen || el.webkitRequestFullscreen || function () {}).call(el);
  }
  function testTrigger(src) { dispatch({ type: E.TRIGGER, source: src || 'keyboard' }); }

  function bindUi() {
    document.addEventListener('keydown', function (e) {
      var k = e.key.toLowerCase();
      if (k === 't') testTrigger('keyboard');
      else if (k === 'd') toggleDebug();
      else if (k === 'f') fullscreen();
      else if (k === 's') media.skip();
    });
    $('btnTrigger').onclick = function () { testTrigger('debug-button'); };
    $('btnSkip').onclick = function () { media.skip(); };
    $('btnFullscreen').onclick = fullscreen;
    $('startOverlay').onclick = function () {
      $('startOverlay').classList.add('hidden');
      media.unlockAudio();
    };
    document.addEventListener('click', function () { media.unlockAudio(); }, { once: false });
  }

  // Read-only snapshot for automated browser smoke tests / console debugging.
  window.MLStationDebug = function () {
    return { role: role, state: ctx.state, sessionId: sessionId, connected: wsConnected, camera: camera.state,
      faceMs:faceMs, sound: sound && sound.status(), cameraError: camera.error, recognizer: workerState, playback: currentPlayback(),
      clockOffset: clock.estimate ? clock.offset() : null, errors: errors.slice(),
      missing: media ? Object.keys(media.missing) : [] };
  };

  // ------------------------------------------------------------------- boot
  fetch('/config.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (c) {
    cfg = c;
    if (['face','card'].includes(params.get('mode'))) cfg.recognition.mode=params.get('mode');
    cfg.recognition.face = Object.assign({ maxDistanceCm: 70, centerWidth: 0.5 }, cfg.recognition.face);
    if (Number(params.get('distance')) > 0) cfg.recognition.face.maxDistanceCm = Number(params.get('distance'));
    window.faceMode = cfg.recognition.mode === 'face';
    role = P.isRole(params.get('role')) ? params.get('role') : c.role;
    if (role !== c.role) cfg.station = c.stations[role];
    $('faceLight').dataset.role=role;
    document.title = '미디어랩 — ' + (cfg.station.label || role);
    sound = window.createCharacterSound(role);
    media = new MLMediaLayer({
      role: role, stationConfig: cfg.station, syncConfig: cfg.sync, finaleConfig: cfg.finale, clock: clock,
      onError: logError,
      onAutoplayBlocked: function () { $('startOverlay').classList.remove('hidden'); }
    });
    fetch('/api/media-check?role=' + role).then(function (r) { return r.json(); }).then(function (report) {
      report.media.forEach(function (item) {
        if (item.exists && item.kind.startsWith('animation:')) available.add(item.kind.slice(10));
      });
      if (available.has('inspect')) {
        inspection = createInspection({role:role, video:$('inspectVideo'),src:media.src(cfg.station.animations.inspect.src),
          returnVideo:$('returnVideo'), returnSrc:cfg.station.animations.return && media.src(cfg.station.animations.return.src), onError:logError});
      }
      ensemble = available.has('together') || !!inspection;
    }).catch(function (e) { logError(e.message); });
    setInterval(tick, 50);
    bindUi();
    if (params.get('debug') === '1') toggleDebug();
    // Sessions restored from sessionStorage resume in the right visual state.
    ctx.state = S.IDLE; ctx.recognized = false; // a finished film stays counted (individualDone)
    runEffect({ type: 'play_animation', name: 'idle' });
    updateInstruction();
    startCamera();
    startWorker();
    startScanning();
    connect();
    setInterval(ping, (cfg.sync && cfg.sync.pingIntervalMs) || 2000);
    setInterval(sendStatus, 2000);
    setInterval(renderDebug, 300);
  }).catch(function (e) {
    document.body.style.cursor = 'default';
    logError(e.message); notice('아직 준비 중이야. 선생님을 불러 줄래?');
  });
})();
