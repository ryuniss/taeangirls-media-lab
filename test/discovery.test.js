'use strict';
const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const { startCoordinator } = require('../src/coordinator/server.js');
const { startStationServer } = require('../src/station/server.js');
const { findCoordinator, broadcastTargets } = require('../src/shared/discovery.js');
const { loadConfig } = require('../src/shared/config.js');

const targets = ['127.0.0.1'];
const freePort = () => new Promise((resolve) => {
  const s = require('dgram').createSocket('udp4');
  s.bind(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await new Promise((r) => setTimeout(r, 25)); }
  assert.fail('timed out');
};

test('broadcast addresses follow each netmask, including self-assigned ones', () => {
  const v4 = (address, netmask, internal = false) => ({ family: 'IPv4', address, netmask, internal });
  const got = broadcastTargets({
    lo0: [v4('127.0.0.1', '255.0.0.0', true)],
    en0: [v4('192.168.0.23', '255.255.255.0'), { family: 'IPv6', address: 'fe80::1', netmask: 'ffff::', internal: false }],
    en1: [v4('169.254.7.9', '255.255.0.0')],
    en2: [v4('10.1.5.9', '255.255.252.0')]
  });
  assert.deepStrictEqual(got.sort(), ['10.1.7.255', '127.0.0.1', '169.254.255.255', '192.168.0.255', '255.255.255.255'].sort());
});

test('no coordinator: gives up quietly', async () => {
  assert.strictEqual(await findCoordinator({ udpPort: await freePort(), timeoutMs: 300, targets }), null);
});

test('station on auto relays to the coordinator and finds it again after it moves', { timeout: 20000 }, async () => {
  const discoveryPort = await freePort();
  const start = () => startCoordinator({ config: loadConfig(), port: 0, discoveryPort, quiet: true });
  const station = await startStationServer({ role: 'left', port: 0, coordinator: 'auto', discoveryPort, discoveryTargets: targets, quiet: true });
  const url = 'ws://localhost:' + station.port + '/ws';
  const join = () => new Promise((resolve, reject) => {
    const ws = new WebSocket(url); ws.messages = [];
    ws.on('message', (d) => ws.messages.push(JSON.parse(d.toString())));
    ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', role: 'left', clientId: 'x' })); resolve(ws); });
    ws.on('error', reject);
  });
  let coord;
  try {
    await assert.rejects(join(), /503/);
    coord = await start();
    let ws = await join();
    await until(() => ws.messages.some((m) => m.type === 'welcome'));
    assert.strictEqual(coord.core.stations.left.connected, true);

    const closed = new Promise((r) => ws.on('close', r));
    await coord.close();
    await closed;
    coord = await start(); // a new port, as if the center iMac had a new address
    ws = await join();
    await until(() => coord.core.stations.left.connected);
    ws.close();
    await until(() => !coord.core.stations.left.connected);

    await assert.rejects(new Promise((resolve, reject) => {
      const bad = new WebSocket(url, { origin: 'http://example.com' });
      bad.on('open', resolve); bad.on('error', reject);
    }));
  } finally { if (coord) await coord.close(); await station.close(); }
});
