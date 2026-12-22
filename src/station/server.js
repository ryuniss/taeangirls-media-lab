'use strict';
/*
 * Local station server: runs on EACH iMac and serves the station UI, local
 * media and offline vendor libraries on http://localhost:<port>.
 * localhost is a secure context, so the browser allows camera access without
 * HTTPS. Camera frames never leave the browser.
 *
 *   node src/station/server.js --role left --coordinator auto
 *   node src/station/server.js --role left --coordinator ws://192.168.0.10:8080
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const P = require('../../public/shared/protocol.js');
const { ROOT, loadConfig, parseArgs } = require('../shared/config.js');
const { createStatic } = require('../shared/static.js');
const { attachRelay } = require('./relay.js');

function mediaPaths(stationCfg) {
  const list = [];
  (stationCfg.referenceImages || []).forEach((p) => list.push({ kind: 'reference', src: p }));
  if (stationCfg.individualVideo) list.push({ kind: 'individual', src: stationCfg.individualVideo.src });
  if (stationCfg.finaleSegment) list.push({ kind: 'finale', src: stationCfg.finaleSegment });
  const anims = stationCfg.animations || {};
  Object.keys(anims).forEach((k) => { if (anims[k] && anims[k].src) list.push({ kind: 'animation:' + k, src: anims[k].src }); });
  return list;
}

function checkMedia(cfg, role, mediaRoot) {
  const sc = cfg.stations[role];
  return mediaPaths(sc).map((m) => {
    const rel = m.src.replace(/^media\//, '');
    const full = path.join(mediaRoot, rel);
    let exists = false; let size = 0;
    try { const st = fs.statSync(full); exists = st.isFile(); size = st.size; } catch (e) { /* missing */ }
    return Object.assign({}, m, { exists, size });
  });
}

function startStationServer(options = {}) {
  const cfg = options.config || loadConfig(options.configPath);
  const role = options.role || 'center';
  if (!P.isRole(role)) throw new Error('role must be one of ' + P.ROLES.join(', '));
  const port = options.port != null ? options.port : (cfg.stationServer.port || 8081);
  const coordinatorUrl = options.coordinator || cfg.stationServer.defaultCoordinatorUrl;
  const auto = coordinatorUrl === 'auto';
  const mediaRoot = path.resolve(options.mediaDir || path.join(ROOT, 'media'));
  const quiet = !!options.quiet;
  const log = (...a) => { if (!quiet) console.log(new Date().toISOString(), '[station:' + role + ']', ...a); };

  const statics = createStatic([
    { prefix: '/shared/', dir: path.join(ROOT, 'public', 'shared') },
    { prefix: '/station/', dir: path.join(ROOT, 'public', 'station') },
    { prefix: '/media/', dir: mediaRoot },
    { prefix: '/vendor/opencv/', dir: path.join(ROOT, 'node_modules', '@techstark', 'opencv-js', 'dist'), cache: true },
    { prefix: '/vendor/three/', dir: path.join(ROOT, 'node_modules', 'three'), cache: true }
  ]);

  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/api/replace') return require('./replace')(req, res, mediaRoot, mediaPaths(cfg.stations[role]));
    if (url === '/') {
      res.writeHead(302, { Location: '/station/index.html' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '') });
      res.end();
      return;
    }
    if (url === '/config.json') {
      // Station role / coordinator can be overridden in the page URL (?role=&coordinator=)
      const body = {
        role,
        coordinatorUrl: auto ? 'ws://localhost:' + server.address().port : coordinatorUrl,
        station: cfg.stations[role],
        stations: cfg.stations,
        recognition: cfg.recognition,
        sync: cfg.sync,
        finale: cfg.finale
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
      return;
    }
    if (url === '/api/media-check') {
      const q = new URLSearchParams(req.url.split('?')[1] || '');
      const r = P.isRole(q.get('role')) ? q.get('role') : role;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ role: r, media: checkMedia(cfg, r, mediaRoot) }));
      return;
    }
    if (statics(req, res)) return;
    res.writeHead(404); res.end('Not found');
  });

  const relay = auto ? attachRelay(server, {
    udpPort: options.discoveryPort || cfg.coordinator.discoveryPort || cfg.coordinator.port,
    targets: options.discoveryTargets, log
  }) : null;

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    // Bind to loopback only: the station UI is for the local browser.
    server.listen(port, options.host || '127.0.0.1', () => {
      const actual = server.address().port;
      log('station UI: http://localhost:' + actual + '/  coordinator: ' + coordinatorUrl);
      const missing = checkMedia(cfg, role, mediaRoot).filter((m) => !m.exists);
      if (missing.length) log('WARNING missing media (placeholders will be shown):', missing.map((m) => m.src).join(', '));
      resolve({ server, port: actual, close: () => new Promise((d) => { if (relay) relay.close(); server.close(() => d()); }) });
    });
  });
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  startStationServer({
    role: args.role || process.env.STATION_ROLE || 'center',
    coordinator: args.coordinator || process.env.COORDINATOR_URL,
    port: args.port ? parseInt(args.port, 10) : undefined,
    mediaDir: args.media,
    configPath: args.config
  }).catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { startStationServer, checkMedia, mediaPaths };
