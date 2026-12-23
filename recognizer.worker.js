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
  importScripts('./opencv.js', './recognizerCore.js');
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
    if (pendingRefs.length || options.mode === 'face') loadRefs();
  } else if (waited > 60000) {
    clearInterval(poll);
    post('error', { error: 'OpenCV.js 초기화 시간 초과' });
  }
}, 50);

// Only presence and an estimated distance leave the worker. No identity features or face crops.
async function faceDetector(cv) {
  const response = await fetch('./face.xml');
  if (!response.ok) throw new Error('face model HTTP ' + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  cv.FS_createDataFile('/', 'face.xml', bytes, true, false, false);
  const classifier = new cv.CascadeClassifier();
  if (!classifier.load('face.xml')) throw new Error('face model unavailable');
  const gray = new cv.Mat();
  const tall = new cv.Mat();
  const faces = new cv.RectVector();
  const gate = MLRecognizerCore.createFaceGate(options.face);
  return {
    processFrame(image) {
      const frame = cv.matFromImageData(image);
      try {
        cv.cvtColor(frame, gray, cv.COLOR_RGBA2GRAY);
        cv.equalizeHist(gray, gray);
        // Smallest face worth finding: a little beyond the limit, for the "come closer" line.
        const least = Math.max(24, Math.round(26 * Math.min(image.width, image.height) / ((options.face && options.face.maxDistanceCm || 150) * 1.25)));
        const boxes = [];
        const find = picture => {
          classifier.detectMultiScale(picture, faces, 1.12, 4, 0, new cv.Size(least,least), new cv.Size(0,0));
          for (let i = 0; i < faces.size(); i++) boxes.push(faces.get(i));
        };
        find(gray);
        if (!boxes.length) {
          // Seen from a low camera a face looks shorter: look again with the picture made taller.
          cv.resize(gray, tall, new cv.Size(image.width, Math.round(image.height * 1.22)), 0, 0, cv.INTER_LINEAR);
          find(tall);
        }
        const {ok, far, distanceCm} = gate(boxes, image.width, image.height);
        return {best:{id:'face', ok, far, distanceCm, good:Number(ok), inliers:0}};
      } finally { frame.delete(); }
    },
    dispose() {
      faces.delete(); gray.delete(); tall.delete(); classifier.delete(); cv.FS_unlink('/face.xml');
    }
  };
}

async function loadRefs() {
  if (!cvLib) return;
  try {
    if (recognizer) recognizer.dispose();
    if (options.mode === 'face') {
      recognizer = await faceDetector(cvLib);
      post('refs_ready', {refs:['face']});
      return;
    }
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
