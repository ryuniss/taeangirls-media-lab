'use strict';
/*
 * Central coordinator: HTTP (admin UI) + WebSocket (/ws) on the LAN.
 * Run on one iMac (usually the center one):
 *   node src/coordinator/server.js [--port 8080] [--host 0.0.0.0]
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const { WebSocketServer, WebSocket } = require('ws');
const P = require('../../public/shared/protocol.js');
const { CoordinatorCore } = require('./core.js');
const { ROOT, loadConfig, parseArgs } = require('../shared/config.js');
const { createStatic } = require('../shared/static.js');
const { answerDiscovery } = require('../shared/discovery.js');

function startCoordinator(options = {}) {
  const cfg = options.config || loadConfig(options.configPath);
  const ccfg = Object.assign({}, cfg.coordinator, options.coordinator || {});
  const port = options.port != null ? options.port : ccfg.port;
  const host = options.host || ccfg.host || '0.0.0.0';
  const quiet = !!options.quiet;
  const log = (...a) => { if (!quiet) console.log(new Date().toISOString(), '[coordinator]', ...a); };

  const roleSockets = {};      // role -> ws
  const admins = new Set();

  function sendRaw(ws, msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify(msg)); } catch (e) { log('send failed', e.message); }
    }
  }

  const core = new CoordinatorCore({
    config: Object.assign({}, ccfg, { finaleDurationSec: (cfg.finale && cfg.finale.durationSec) || 60 }),
    now: options.now,
    send: (role, msg) => sendRaw(roleSockets[role], msg),
    broadcast: (msg) => { for (const r of P.ROLES) sendRaw(roleSockets[r], msg); },
    onChange: (snap) => { const m = { type: P.S2C.STATE, state: snap }; for (const a of admins) sendRaw(a, m); },
    logger: (msg, data) => log(msg, data ? JSON.stringify(data) : '')
  });

  const statics = createStatic([
    { prefix: '/shared/', dir: path.join(ROOT, 'public', 'shared') },
    { prefix: '/admin/', dir: path.join(ROOT, 'public', 'admin') }
  ]);

  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url === '/admin') { res.writeHead(302, { Location: '/admin/' }); res.end(); return; }
    if (req.url.split('?')[0] === '/admin/') { req.url = '/admin/index.html'; }
    if (req.url === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(core.snapshot()));
      return;
    }
    if (req.url === '/api/time') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ serverTime: Date.now() }));
      return;
    }
    if (statics(req, res)) return;
    res.writeHead(404); res.end('Not found');
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.role = null;
    ws.remote = req.socket.remoteAddress;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch (e) { return; }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === P.C2S.PING) {
        // Answer immediately for best clock-offset accuracy.
        sendRaw(ws, { type: P.S2C.PONG, t0: msg.t0, serverTime: Date.now() });
        if (ws.role && ws.role !== 'admin') core.seen(ws.role);
        return;
      }

      if (msg.type === P.C2S.HELLO) {
        if (!P.isRole(msg.role)) { sendRaw(ws, { type: 'error', error: 'unknown role' }); return; }
        const prev = roleSockets[msg.role];
        if (prev && prev !== ws) {
          // Duplicate role: newest connection wins (e.g. reloaded browser).
          sendRaw(prev, { type: P.S2C.REPLACED });
          prev.replaced = true;
          try { prev.close(4000, 'replaced'); } catch (e) { /* ignore */ }
        }
        ws.role = msg.role;
        ws.clientId = msg.clientId;
        roleSockets[msg.role] = ws;
        log('hello', msg.role, 'from', ws.remote);
        core.hello(msg.role, msg);
        return;
      }

      if (msg.type === P.ADMIN.HELLO) {
        ws.role = 'admin';
        admins.add(ws);
        sendRaw(ws, { type: P.S2C.STATE, state: core.snapshot() });
        return;
      }

      if (ws.role === 'admin') {
        if (msg.type === P.ADMIN.RELOAD) {
          for (const r of P.ROLES) if (!msg.role || msg.role === r) sendRaw(roleSockets[r], { type: 'reload' });
          return;
        }
        core.admin(msg);
        return;
      }

      if (!ws.role || ws.replaced) return;
      if (msg.type === P.C2S.EVENT) core.event(ws.role, msg);
      else if (msg.type === P.C2S.STATUS) core.status(ws.role, msg.status || {});
    });

    ws.on('close', () => {
      if (ws.role === 'admin') { admins.delete(ws); return; }
      if (ws.role && roleSockets[ws.role] === ws) {
        delete roleSockets[ws.role];
        core.disconnect(ws.role, ws.clientId);
      }
    });
    ws.on('error', () => {});
  });

  // Heartbeat: detect dead TCP connections (e.g. iMac sleeping, cable pulled).
  const hb = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { try { ws.terminate(); } catch (e) { /* ignore */ } continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch (e) { /* ignore */ }
    }
  }, options.heartbeatMs || 5000);
  const ticker = setInterval(() => core.tick(), options.tickMs || 200);

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const actual = server.address().port;
      log('listening on http://' + host + ':' + actual + '  (admin: /admin/, websocket: /ws)');
      // Loopback-only runs (rehearsal, tests) must not answer other machines.
      const discovery = host === '127.0.0.1' ? null
        : answerDiscovery({ udpPort: options.discoveryPort || ccfg.discoveryPort || actual, wsPort: actual, log });
      resolve({
        core, server, wss, port: actual,
        close: () => new Promise((done) => {
          clearInterval(hb); clearInterval(ticker);
          if (discovery) discovery.close();
          for (const ws of wss.clients) { try { ws.terminate(); } catch (e) { /* ignore */ } }
          wss.close(() => server.close(() => done()));
        })
      });
    });
  });
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const opts = { configPath: args.config };
  if (args.port) opts.port = parseInt(args.port, 10);
  if (args.host) opts.host = args.host;
  const logDir = path.join(ROOT, 'logs');
  try { fs.mkdirSync(logDir, { recursive: true }); } catch (e) { /* ignore */ }
  startCoordinator(opts).catch((e) => { console.error(e); process.exit(1); });
  process.on('uncaughtException', (e) => console.error('[coordinator] uncaught', e));
}

module.exports = { startCoordinator };
