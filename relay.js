// Carries the screens' short state messages through public MQTT relays (no
// account). All relays are used at once, so one failing is not noticed. Messages
// are encrypted with the room code from the exhibition link: without that link
// nobody can read them or join. No picture, sound or face data is ever sent.
'use strict';
// Random name for a page; crypto.randomUUID is missing before Safari 15.4.
window.randomId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
window.createRelay = async function ({room, onMessage, urls}) {
  urls = urls || window.RELAYS || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
  const text = new TextEncoder(), hash = s => crypto.subtle.digest('SHA-256', text.encode(s));
  const topic = 'ml/' + [...new Uint8Array(await hash('topic:' + room))].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.importKey('raw', await hash('key:' + room), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const join = (...parts) => { const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; };
  const str = s => { const b = text.encode(s); return join([b.length >> 8, b.length & 255], b); };
  function packet(type, ...body) {
    const data = join(...body), size = [];
    let n = data.length;
    do { size.push((n % 128) | (n > 127 ? 128 : 0)); n = n >> 7; } while (n);
    return join([type], size, data);
  }
  const links = urls.map(url => {
    const link = {url, ready:false};
    let ws, wait = 1000, heard = 0, inbox = new Uint8Array(0);
    function open() {
      inbox = new Uint8Array(0);
      try { ws = new WebSocket(url, 'mqtt'); } catch { return again(); }
      ws.binaryType = 'arraybuffer';
      heard = performance.now();
      const mine = ws;
      ws.onopen = () => ws.send(packet(0x10, str('MQTT'), [4, 2, 0, 40], str('ml' + randomId().slice(0, 20))));
      ws.onmessage = e => { if (mine === ws) { heard = performance.now(); inbox = join(inbox, new Uint8Array(e.data)); read(); } };
      ws.onclose = () => { if (mine === ws) { ws = null; link.ready = false; again(); } };
    }
    function again() { setTimeout(open, wait * (0.8 + Math.random() * 0.4)); wait = Math.min(15000, wait * 1.7); }
    function read() {
      for (;;) {
        let size = 0, shift = 0, at = 1, b;
        do { if (at >= inbox.length) return; b = inbox[at++]; size += (b & 127) * 2 ** shift; shift += 7; } while (b & 128 && shift < 28);
        if (inbox.length < at + size) return;
        const type = inbox[0] >> 4, body = inbox.slice(at, at + size);
        inbox = inbox.slice(at + size);
        if (type === 2) { if (body[1] === 0) ws.send(packet(0x82, [0, 1], str(topic), [0])); else ws.close(); }
        else if (type === 9) { link.ready = true; wait = 1000; }
        else if (type === 3) decode(body.slice(2 + body[0] * 256 + body[1]));
      }
    }
    // Relays drop silent connections; a connection that has gone silent is replaced.
    setInterval(() => {
      if (!ws) return;
      if (performance.now() - heard > 25000) { const dead = ws; ws = null; link.ready = false; dead.onclose = null; dead.close(); return again(); }
      if (link.ready) ws.send(packet(0xc0));
    }, 8000);
    link.send = data => { if (link.ready && ws?.readyState === 1 && ws.bufferedAmount < 20000) ws.send(data); };
    open();
    return link;
  });
  async function decode(data) {
    try { onMessage(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM', iv:data.slice(0, 12)}, key, data.slice(12))))); }
    catch { /* not from our screens */ }
  }
  return {
    status: () => links.map(l => new URL(l.url).hostname + (l.ready ? ' on' : ' off')),
    async send(msg) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = packet(0x30, str(topic), iv, new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, text.encode(JSON.stringify(msg)))));
      links.forEach(l => l.send(data));
    }
  };
};
