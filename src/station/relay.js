'use strict';
/*
 * Used when the coordinator address is "auto": the page connects to its own
 * station server, which finds the coordinator and passes messages through.
 * If the coordinator's IP changes, the next reconnect simply finds it again.
 */
const { WebSocketServer, WebSocket } = require('ws');
const { findCoordinator } = require('../shared/discovery.js');

function attachRelay(server, { udpPort, targets, silenceMs = 15000, log = () => {} }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  let known = null;

  async function openUpstream() {
    const url = known || await findCoordinator({ udpPort, targets });
    if (!url) throw new Error('coordinator not found on this network');
    if (url !== known) log('coordinator found:', url);
    known = url;
    return new Promise((resolve, reject) => {
      const up = new WebSocket(url + '/ws', { handshakeTimeout: 3000 });
      up.once('open', () => resolve(up));
      up.once('error', (e) => { known = null; reject(e); });
    });
  }

  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => {});
    const local = ['localhost', '127.0.0.1'].map((h) => h + ':' + server.address().port);
    const origin = req.headers.origin;
    if (req.url.split('?')[0] !== '/ws' || !local.includes(req.headers.host) || (origin && !local.includes(origin.replace(/^http:\/\//, '')))) {
      socket.destroy();
      return;
    }
    let up;
    try { up = await openUpstream(); } catch (e) {
      log('waiting for coordinator:', e.message);
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    // Hold early messages until the page side is ready.
    up.pause();
    up.on('error', () => {});
    if (socket.destroyed) { up.terminate(); return; }
    wss.handleUpgrade(req, socket, head, (page) => {
      // The coordinator pings every 5 s; silence means a pulled cable or a sleeping Mac.
      let silence;
      const heard = () => { clearTimeout(silence); silence = setTimeout(() => up.terminate(), silenceMs); };
      heard();
      up.on('ping', heard);
      up.on('message', (data) => { heard(); if (page.readyState === WebSocket.OPEN) page.send(data.toString()); });
      page.on('message', (data) => { if (up.readyState === WebSocket.OPEN) up.send(data.toString()); });
      page.on('error', () => {});
      page.on('close', () => { clearTimeout(silence); up.close(); });
      up.on('close', () => { clearTimeout(silence); known = null; page.close(); });
      up.resume();
    });
  });

  return { close: () => { for (const c of wss.clients) c.terminate(); } };
}

module.exports = { attachRelay };
