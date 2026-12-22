'use strict';
/*
 * Tiny dependency-free static file server with HTTP Range support
 * (Safari/Chrome need byte ranges to seek inside MP4 files).
 */
const fs = require('fs');
const path = require('path');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.wav': 'audio/wav', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

/** Resolve urlPath inside baseDir, refusing path traversal. Returns null if outside. */
function safeJoin(baseDir, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); } catch (e) { return null; }
  if (decoded.indexOf('\0') !== -1) return null;
  const full = path.resolve(baseDir, '.' + path.posix.normalize('/' + decoded));
  const base = path.resolve(baseDir);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

function sendFile(req, res, filePath, opts = {}) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const type = TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': opts.cache ? 'public, max-age=3600' : 'no-cache'
    };
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] !== '' ? parseInt(m[1], 10) : NaN;
      let end = m && m[2] !== '' ? parseInt(m[2], 10) : NaN;
      if (isNaN(start) && !isNaN(end)) { start = Math.max(0, st.size - end); end = st.size - 1; }
      if (isNaN(start)) start = 0;
      if (isNaN(end) || end >= st.size) end = st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + st.size });
        res.end();
        return;
      }
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
      headers['Content-Length'] = end - start + 1;
      res.writeHead(206, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

/** Mount table: [{ prefix:'/shared/', dir }] -> handler(req,res) returns true if handled */
function createStatic(mounts) {
  return function (req, res) {
    const url = req.url.split('?')[0];
    for (const m of mounts) {
      if (url.startsWith(m.prefix)) {
        const file = safeJoin(m.dir, url.slice(m.prefix.length));
        if (!file) { res.writeHead(403); res.end('Forbidden'); return true; }
        sendFile(req, res, file, m);
        return true;
      }
    }
    return false;
  };
}

module.exports = { createStatic, sendFile, safeJoin, TYPES };
