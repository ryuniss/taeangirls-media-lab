'use strict';
/*
 * End-to-end over real WebSockets: coordinator + three simulated stations
 * (+ admin). Exercises the full exhibition cycle and failure handling.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const WebSocket = require('ws');
const { startCoordinator } = require('../src/coordinator/server.js');
const { startStationServer } = require('../src/station/server.js');
const { loadConfig } = require('../src/shared/config.js');

const ROLES = ['left', 'center', 'right'];

function client(port, onMsg) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
    ws.msgs = [];
    ws.waiters = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      ws.msgs.push(m);
      if (onMsg) onMsg(ws, m);
      ws.waiters = ws.waiters.filter((w) => { if (w.pred(m)) { w.resolve(m); return false; } return true; });
    });
    ws.waitFor = (pred, ms = 3000) => {
      const found = ws.msgs.find(pred);
      if (found) return Promise.resolve(found);
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('timeout waiting for message')), ms);
        ws.waiters.push({ pred, resolve: (m) => { clearTimeout(t); res(m); } });
      });
    };
    ws.json = (m) => ws.send(JSON.stringify(m));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

async function station(port, role) {
  const ws = await client(port);
  ws.role = role;
  ws.json({ type: 'hello', role, clientId: role + '-' + Math.random(), sessionId: null });
  const reset = await ws.waitFor((m) => m.type === 'reset');
  ws.sessionId = reset.sessionId;
  ws.n = 0;
  ws.event = (kind, extra = {}) => ws.json(Object.assign({ type: 'event', eventId: role + '-' + (++ws.n), sessionId: ws.sessionId, kind }, extra));
  return ws;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('full exhibition cycle over WebSockets', { timeout: 20000 }, async () => {
  const cfg = loadConfig();
  const coord = await startCoordinator({ config: cfg, port: 0, host: '127.0.0.1', quiet: true, coordinator: { startLeadMs: 400, readyTimeoutMs: 3000, finaleEndGraceMs: 500 }, tickMs: 50 });
  try {
    const admin = await client(coord.port);
    admin.json({ type: 'admin_hello' });
    await admin.waitFor((m) => m.type === 'state');

    const st = {};
    for (const r of ROLES) st[r] = await station(coord.port, r);
    assert.ok(ROLES.every((r) => st[r].sessionId === st.left.sessionId), 'all stations share a session');

    // Clock ping
    st.left.json({ type: 'ping', t0: 123 });
    const pong = await st.left.waitFor((m) => m.type === 'pong');
    assert.strictEqual(pong.t0, 123);
    assert.ok(Math.abs(pong.serverTime - Date.now()) < 1000);

    // Admin test trigger reaches only the right station
    admin.json({ type: 'admin_trigger', role: 'right' });
    await st.right.waitFor((m) => m.type === 'trigger');

    for (const r of ROLES) { st[r].event('recognized', { source: 'test' }); }
    st.left.event('individual_done'); st.center.event('individual_done');
    await sleep(100);
    assert.strictEqual(coord.core.phase, 'collecting');
    // duplicate event id from center must be ignored silently
    st.center.json({ type: 'event', eventId: 'center-2', sessionId: st.center.sessionId, kind: 'individual_done' });
    st.right.event('individual_done');
    for (const r of ROLES) await st[r].waitFor((m) => m.type === 'finale_prepare');
    assert.strictEqual(coord.core.phase, 'preparing');

    for (const r of ROLES) st[r].event('finale_ready', { duration: 0.6 });
    const starts = await Promise.all(ROLES.map((r) => st[r].waitFor((m) => m.type === 'finale_start')));
    assert.ok(starts.every((s) => s.startAt === starts[0].startAt), 'common start time');
    assert.ok(starts[0].startAt > Date.now(), 'start is in the future');

    await sleep(starts[0].startAt - Date.now() + 100);
    assert.strictEqual(coord.core.phase, 'playing');

    const oldSession = st.left.sessionId;
    for (const r of ROLES) st[r].event('finale_ended');
    for (const r of ROLES) await st[r].waitFor((m) => m.type === 'reset' && m.sessionId === oldSession + 1);
    assert.strictEqual(coord.core.phase, 'collecting');

    const snap = await admin.waitFor((m) => m.type === 'state' && m.state.sessionId === oldSession + 1);
    assert.ok(ROLES.every((r) => snap.state.stations[r].connected));

    for (const r of ROLES) st[r].close();
    admin.close();
  } finally {
    await coord.close();
  }
});

test('duplicate role connection replaces the old client; disconnect is tracked', { timeout: 10000 }, async () => {
  const coord = await startCoordinator({ config: loadConfig(), port: 0, host: '127.0.0.1', quiet: true, tickMs: 50 });
  try {
    const a = await station(coord.port, 'left');
    const b = await station(coord.port, 'left');
    await a.waitFor((m) => m.type === 'replaced');
    await sleep(100);
    assert.strictEqual(coord.core.stations.left.connected, true, 'new client still counts');
    b.close();
    await sleep(200);
    assert.strictEqual(coord.core.stations.left.connected, false);
  } finally { await coord.close(); }
});

test('station reconnecting mid-finale gets the shared start time', { timeout: 10000 }, async () => {
  const coord = await startCoordinator({ config: loadConfig(), port: 0, host: '127.0.0.1', quiet: true, coordinator: { startLeadMs: 300, finaleEndGraceMs: 5000 }, tickMs: 50 });
  try {
    const st = {};
    for (const r of ROLES) st[r] = await station(coord.port, r);
    const admin = await client(coord.port);
    admin.json({ type: 'admin_hello' });
    admin.json({ type: 'admin_force_finale' });
    for (const r of ROLES) await st[r].waitFor((m) => m.type === 'finale_prepare');
    for (const r of ROLES) st[r].event('finale_ready', { duration: 10 });
    const start = await st.right.waitFor((m) => m.type === 'finale_start');
    st.right.close();
    await sleep(400);
    const again = await client(coord.port);
    again.json({ type: 'hello', role: 'right', clientId: 'r-new', sessionId: st.left.sessionId });
    const s2 = await again.waitFor((m) => m.type === 'finale_start');
    assert.strictEqual(s2.startAt, start.startAt);
    again.close(); admin.close(); st.left.close(); st.center.close();
  } finally { await coord.close(); }
});

function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

test('station server: config, media check, range requests, traversal protection', { timeout: 10000 }, async () => {
  const s = await startStationServer({ role: 'right', port: 0, coordinator: 'ws://10.0.0.5:8080', quiet: true });
  try {
    const c = JSON.parse((await get(s.port, '/config.json')).body);
    assert.strictEqual(c.role, 'right');
    assert.strictEqual(c.coordinatorUrl, 'ws://10.0.0.5:8080');
    const mc = JSON.parse((await get(s.port, '/api/media-check')).body);
    assert.ok(mc.media.some((m) => m.kind === 'reference' && m.exists), 'placeholder reference exists');
    const r = await get(s.port, '/media/right/reference/PLACEHOLDER_reference.png', { Range: 'bytes=0-7' });
    assert.strictEqual(r.status, 206);
    assert.strictEqual(r.body.length, 8);
    assert.strictEqual(r.body[1], 0x50); // 'P' of PNG signature
    const bad = await get(s.port, '/media/..%2f..%2fpackage.json');
    assert.ok(bad.status === 403 || bad.status === 404);
    assert.strictEqual((await get(s.port, '/vendor/opencv/opencv.js', { Range: 'bytes=0-10' })).status, 206);
    assert.strictEqual((await get(s.port, '/vendor/three/build/three.module.js', { Range: 'bytes=0-10' })).status, 206);
    assert.strictEqual((await get(s.port, '/station/index.html')).status, 200);
    assert.strictEqual((await get(s.port, '/shared/stationMachine.js')).status, 200);
  } finally { await s.close(); }
});

test('local replacement protects original, rejects foreign origin and invalid formats',async t=>{
  const fs = require('fs'), path = require('path');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(),'station-media-'));
  const mediaDir = path.join(dir,'media');
  const file = path.join(mediaDir,'left','individual.mp4');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,'old');
  const station = await startStationServer({role:'left',port:0,mediaDir,quiet:true});
  t.after(async()=>{await station.close();fs.rmSync(dir,{recursive:true,force:true});});
  const local = 'http://127.0.0.1:'+station.port;
  const put = (data,origin=local,kind='individual') => new Promise((resolve,reject)=>{
    const req=http.request(local+'/api/replace?kind='+kind,{method:'PUT',headers:{origin,'X-Local-Media':'replace','Content-Length':data.length}},res=>{
      res.resume();res.on('end',()=>resolve(res.statusCode));
    });
    req.on('error',reject);req.end(data);
  });
  const data=Buffer.alloc(32);data.write('ftyp',4);
  assert.strictEqual(await put(data,'https://invalid.example'),403);
  assert.strictEqual(await put(data,local,'unknown'),400);
  assert.strictEqual(await put(Buffer.alloc(32)),400);
  assert.strictEqual(fs.readFileSync(file,'utf8'),'old');
  assert.strictEqual(await put(data),204);
  assert.deepStrictEqual(fs.readFileSync(file),data);
  const backup=path.join(dir,'backups');
  assert.strictEqual(fs.readFileSync(path.join(backup,fs.readdirSync(backup)[0],'media/left/individual.mp4'),'utf8'),'old');
});
