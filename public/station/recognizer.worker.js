/* global importScripts, MLRecognizerCore */
/*
 * Web Worker: runs OpenCV.js feature matching off the main thread so video
 * playback stays smooth. Receives ImageData frames; never sends them anywhere.
 */
'use strict';
var cvLib = null;
var recognizer = null;
var pendingRefs = [];
var options = {};

function post(type, data) { self.postMessage(Object.assign({ type: type }, data || {})); }

try {
  importScripts('/vendor/opencv/opencv.js', '/shared/recognizerCore.js');
} catch (e) {
  post('error', { error: 'OpenCV.js 로드 실패: ' + e.message });
}

// The Emscripten Module is a self-resolving thenable: never pass it to resolve()/await.
var waited = 0;
var poll = setInterval(function () {
  waited += 50;
  var c = self.cv;
  if (c && c.Mat && c.ORB) {
    clearInterval(poll);
    cvLib = c;
    post('cv_ready', {});
    if (pendingRefs.length) loadRefs();
  } else if (waited > 60000) {
    clearInterval(poll);
    post('error', { error: 'OpenCV.js 초기화 시간 초과' });
  }
}, 50);

function loadRefs() {
  if (!cvLib) return;
  try {
    if (recognizer) recognizer.dispose();
    recognizer = new MLRecognizerCore.Recognizer(cvLib, options);
    var infos = pendingRefs.map(function (r) { return recognizer.addReference(r.id, r.imageData); });
    pendingRefs = [];
    post('refs_ready', { refs: infos });
  } catch (e) {
    post('error', { error: 'reference: ' + (e && e.message ? e.message : String(e)) });
  }
}

self.onmessage = function (ev) {
  var m = ev.data || {};
  if (m.type === 'init') {
    options = m.options || {};
    pendingRefs = m.refs || [];
    loadRefs();
  } else if (m.type === 'frame') {
    if (!recognizer) { post('result', { seq: m.seq, skipped: true }); return; }
    try {
      var t = Date.now();
      var out = recognizer.processFrame(m.imageData);
      post('result', { seq: m.seq, best: out.best, results: out.results, frameFeatures: out.frameFeatures, ms: Date.now() - t });
    } catch (e) {
      post('result', { seq: m.seq, error: (e && e.message) ? e.message : String(e) });
    }
  }
};
