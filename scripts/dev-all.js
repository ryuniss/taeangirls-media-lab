'use strict';
// Single-computer development / rehearsal: coordinator + three station servers.
//   node scripts/dev-all.js
// Then open (three browser windows):
//   http://localhost:8081/?debug=1   (left)
//   http://localhost:8082/?debug=1   (center)
//   http://localhost:8083/?debug=1   (right)
//   http://localhost:8080/admin/
const { startCoordinator } = require('../src/coordinator/server.js');
const { startStationServer } = require('../src/station/server.js');
const { loadConfig } = require('../src/shared/config.js');

(async () => {
  const cfg = loadConfig();
  const coord = await startCoordinator({ config: cfg, host: '127.0.0.1' });
  const ports = { left: 8081, center: 8082, right: 8083 };
  for (const role of Object.keys(ports)) {
    await startStationServer({ config: cfg, role, port: ports[role], coordinator: 'ws://localhost:' + coord.port });
  }
  console.log('\nAdmin:  http://localhost:' + coord.port + '/admin/');
  for (const r of Object.keys(ports)) console.log(r.padEnd(7) + ' http://localhost:' + ports[r] + '/?debug=1');
  console.log('Note: one webcam is shared by all three windows; use T (test trigger) or the admin buttons.');
})().catch((e) => { console.error(e); process.exit(1); });
