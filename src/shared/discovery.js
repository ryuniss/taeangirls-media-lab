'use strict';
/*
 * Finds the coordinator on the exhibition LAN so nobody has to type an IP.
 * A station broadcasts a UDP question; the coordinator answers the sender from
 * its own address. Works without internet or a fixed IP, including the
 * 169.254.x.x addresses Macs give themselves on a plain switch.
 */
const dgram = require('dgram');
const os = require('os');

const QUESTION = 'taean-media-lab:where-is-coordinator:1';
const ANSWER = 'taean-media-lab:coordinator:1:';

/** Directed broadcast address of every IPv4 network this machine is on. */
function broadcastTargets(interfaces = os.networkInterfaces()) {
  const out = new Set(['127.0.0.1', '255.255.255.255']);
  for (const list of Object.values(interfaces)) {
    for (const a of list || []) {
      if (a.internal || (a.family !== 'IPv4' && a.family !== 4)) continue;
      const mask = a.netmask.split('.').map(Number);
      out.add(a.address.split('.').map((n, i) => (Number(n) | (~mask[i] & 255))).join('.'));
    }
  }
  return [...out];
}

/** Coordinator side: answer questions on UDP `udpPort` with the HTTP/WebSocket port. */
function answerDiscovery({ udpPort, wsPort, log = () => {} }) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  socket.on('message', (data, from) => {
    if (data.toString() === QUESTION) socket.send(ANSWER + wsPort, from.port, from.address, () => {});
  });
  // Discovery is a convenience: a fixed address still works without it.
  socket.on('error', (e) => { log('discovery unavailable:', e.message); });
  socket.bind(udpPort);
  return { close: () => { try { socket.close(); } catch (e) { /* already closed */ } } };
}

/** Station side: resolves to 'ws://<ip>:<port>', or null when nobody answers in time. */
function findCoordinator({ udpPort, timeoutMs = 2500, targets }) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let retry; let timer;
    const finish = (url) => {
      clearInterval(retry); clearTimeout(timer);
      try { socket.close(); } catch (e) { /* already closed */ }
      resolve(url);
    };
    const ask = () => {
      // Networks can change while the exhibition runs, so list them every time.
      for (const host of targets || broadcastTargets()) socket.send(QUESTION, udpPort, host, () => {});
    };
    socket.on('error', () => finish(null));
    socket.on('message', (data, from) => {
      const text = data.toString();
      const port = text.startsWith(ANSWER) ? Number(text.slice(ANSWER.length)) : NaN;
      if (Number.isInteger(port) && port > 0 && port < 65536) finish('ws://' + from.address + ':' + port);
    });
    socket.bind(0, () => {
      socket.setBroadcast(true);
      ask();
      retry = setInterval(ask, 400);
    });
    timer = setTimeout(() => finish(null), timeoutMs);
  });
}

module.exports = { answerDiscovery, findCoordinator, broadcastTargets };
