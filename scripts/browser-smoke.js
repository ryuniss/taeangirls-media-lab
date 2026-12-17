'use strict';
/*
 * Browser smoke test (development machine / CI, NOT part of `npm test`):
 * starts the coordinator + three station servers, opens three headless
 * Chrome pages with a fake camera, triggers all stations via the admin
 * channel, and verifies the full cycle (individual -> synced finale -> reset)
 * in real browsers using the Chrome DevTools Protocol.
 *
 *   node scripts/browser-smoke.js [--chrome /path/to/chrome]
 */
const { spawn } = require('child_process');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const { startCoordinator } = require('../src/coordinator/server.js');
const { startStationServer } = require('../src/station/server.js');
const { loadConfig, deepMerge, parseArgs } = require('../src/shared/config.js');
const { makePattern, simulateCamera } = require('./lib/pattern.js');
const { writeY4M } = require('./lib/y4m.js');

const ROLES = ['left', 'center', 'right'];
const args = parseArgs(process.argv.slice(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const c = [args.chrome, process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  return c.find((p) => fs.existsSync(p));
}

function getJson(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

class Page {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.logs = []; }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.on('open', resolve); this.ws.on('error', reject);
      this.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.id && this.pending.has(m.id)) { this.pending.get(m.id)(m); this.pending.delete(m.id); }
        if (m.method === 'Runtime.consoleAPICalled') this.logs.push(m.params.args.map((a) => a.value).join(' '));
        if (m.method === 'Runtime.exceptionThrown') this.logs.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description));
      });
    });
  }
  cmd(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve) => { this.pending.set(id, resolve); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expr) {
    const r = await this.cmd('Runtime.evaluate', { expression: expr, returnByValue: true });
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
}

async function main() {
  const chrome = findChrome();
  if (!chrome) { console.log('SKIP: Chrome not found'); return; }
  const cfg = deepMerge(loadConfig(), { recognition: { mode: 'card' }, finale: { durationSec: 4 } });
  for (const r of ROLES) cfg.stations[r].individualVideo.placeholderDurationSec = 2;

  const coord = await startCoordinator({ config: cfg, port: 0, host: '127.0.0.1', quiet: true, coordinator: { startLeadMs: 1500 } });
  const stations = {};
  for (const r of ROLES) stations[r] = await startStationServer({ config: cfg, role: r, port: 0, coordinator: 'ws://127.0.0.1:' + coord.port, quiet: true });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-smoke-'));
  // Fake camera shows the LEFT placeholder reference (slightly moving) to every page.
  const y4m = path.join(profile, 'camera.y4m');
  const ref = makePattern('left');
  const frames = [];
  for (let i = 0; i < 30; i++) frames.push(simulateCamera(ref, 640, 480, { scale: 0.55, angle: 0.1 + 0.01 * Math.sin(i / 5), tx: 0.5 + 0.01 * Math.cos(i / 4), seed: i + 1, noise: 10 }));
  writeY4M(y4m, frames);
  let dbgPort = null;
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + y4m, '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d; const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(stderr); if (m && !dbgPort) dbgPort = parseInt(m[1], 10); });
  let failed = false;
  const fail = (m) => { failed = true; console.log('FAIL:', m); };
  try {
    let version = null;
    for (let i = 0; i < 100 && !version; i++) { if (dbgPort) { try { version = await getJson(dbgPort, '/json/version'); } catch (e) { /* retry */ } } if (!version) await sleep(200); }
    if (!version) throw new Error('chrome did not start: ' + stderr.slice(-500));
    const pages = {};
    for (const r of ROLES) {
      const t = await new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: dbgPort, path: '/json/new?' + encodeURIComponent('http://localhost:' + stations[r].port + '/'), method: 'PUT' }, (res) => {
          let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve(JSON.parse(b)));
        });
        req.on('error', reject); req.end();
      });
      pages[r] = new Page(t.webSocketDebuggerUrl);
      await pages[r].open();
      await pages[r].cmd('Runtime.enable');
    }
    const snap = async () => {
      const o = {};
      for (const r of ROLES) o[r] = await pages[r].eval('window.MLStationDebug ? MLStationDebug() : null');
      return o;
    };
    const waitAll = async (pred, ms, label) => {
      const end = Date.now() + ms; let s;
      while (Date.now() < end) { s = await snap(); if (ROLES.every((r) => s[r] && pred(s[r], r))) return s; await sleep(250); }
      fail(label + ' :: ' + JSON.stringify(s, null, 1)); return s;
    };

    let s = await waitAll((x) => x.connected && x.state === 'idle', 15000, 'stations idle + connected');
    console.log('stations connected, idle. camera:', ROLES.map((r) => s[r].camera).join(','));
    s = await waitAll((x) => /^ready/.test(x.recognizer), 60000, 'OpenCV worker ready');
    console.log('recognizer:', ROLES.map((r) => s[r].recognizer).join(' | '));
    s = await waitAll((x) => x.clockOffset !== null, 5000, 'clock offset estimated');

    const admin = new WebSocket('ws://127.0.0.1:' + coord.port + '/ws');
    await new Promise((r) => admin.on('open', r));
    admin.send(JSON.stringify({ type: 'admin_hello' }));
    // LEFT must be recognized by the real camera -> OpenCV path; others must NOT (false positive check).
    const camEnd = Date.now() + 45000; let cs;
    while (Date.now() < camEnd) { cs = await snap(); if (cs.left.state !== 'idle' && cs.left.state !== 'greeting' && cs.left.state !== 'detecting') break; await sleep(250); }
    if (['recognized', 'individual', 'waiting'].includes(cs.left.state)) console.log('LEFT recognized via camera + OpenCV.js:', cs.left.state);
    else fail('left not recognized via camera: ' + JSON.stringify(cs.left));
    if (coord.core.stations.left.recognizedSource !== 'camera') fail('left recognizedSource=' + coord.core.stations.left.recognizedSource);
    for (const r of ['center', 'right']) if (coord.core.stations[r].recognized) fail(r + ' falsely recognized the left image');
    for (const r of ['center', 'right']) admin.send(JSON.stringify({ type: 'admin_trigger', role: r }));

    await waitAll((x) => ['recognized', 'individual', 'waiting', 'finale_loading', 'finale_ready', 'finale_playing'].includes(x.state), 5000, 'triggered');
    console.log('triggered; waiting for individual videos (local clips or fallback) ...');
    const sessionBefore = coord.core.sessionId;
    s = await waitAll((x) => x.state === 'finale_playing', 65000, 'finale playing');
    console.log('finale scheduled/playing. coordinator phase:', coord.core.phase, 'startAt', coord.core.finale && coord.core.finale.startAt);
    await sleep(2500);
    // Compare elapsed finale clocks across browsers (placeholder finale is clock-driven).
    const el = {};
    for (const r of ROLES) el[r] = await pages[r].eval('(function(){var d=MLStationDebug();return d.playback && d.playback.startAt ? (Date.now() + d.clockOffset - d.playback.startAt) : null})()');
    console.log('elapsed ms at same instant (sequential sampling):', JSON.stringify(el));
    await waitAll((x, r) => x.sessionId === sessionBefore + 1 && (r === 'left' ? !/^finale/.test(x.state) : ['idle','greeting','detecting'].includes(x.state)), 35000, 'reset after finale');
    console.log('reset to idle, new session', sessionBefore + 1);
    for (const r of ROLES) {
      const errs = pages[r].logs.filter((l) => /EXCEPTION/.test(l));
      if (errs.length) fail(r + ' page exceptions: ' + errs.join('\n'));
    }
    admin.close();
  } catch (e) {
    fail(e.stack || e.message);
  } finally {
    proc.kill('SIGKILL');
    await coord.close();
    for (const r of ROLES) await stations[r].close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
  console.log(failed ? 'BROWSER SMOKE: FAILED' : 'BROWSER SMOKE: PASSED');
  process.exit(failed ? 1 : 0);
}

main();
