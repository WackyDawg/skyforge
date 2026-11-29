// Static file server + multiplayer relay (no dependencies).
// Usage: node server.js [port] [--lan]
//   --lan  listen on all network interfaces so other devices on your network
//          can join (Windows may ask to allow Node through the firewall).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const root = __dirname;
const args = process.argv.slice(2);
const port = Number(args.find((a) => /^\d+$/.test(a))) || 8080;
const lan = args.includes('--lan');
const host = lan ? '0.0.0.0' : '127.0.0.1';
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.stp': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  const file = path.normalize(path.join(root, url === '/' ? 'index.html' : url));
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ------------------------------------------------------------ multiplayer relay
// A tiny RFC 6455 WebSocket implementation: text frames only, one room per
// map + code. The server only relays; each client simulates its own jet and
// reports hits on others (fine for friends, not for strangers).
const MAX_MSG = 4096, MAX_PER_ROOM = 8;
const rooms = new Map(); // key -> Map(id -> client)
let nextId = 1;

function frame(text) {
  const data = Buffer.from(text);
  const len = data.length;
  const head = len < 126 ? Buffer.from([0x81, len])
    : len < 65536 ? Buffer.from([0x81, 126, len >> 8, len & 255])
    : null;
  return head ? Buffer.concat([head, data]) : null;
}
function send(client, obj) {
  const f = frame(JSON.stringify(obj));
  if (f && !client.socket.destroyed) client.socket.write(f);
}
function broadcast(room, from, obj) {
  for (const c of room.values()) if (c !== from) send(c, obj);
}
const clean = (s, max, re) => String(s ?? '').replace(re, '').slice(0, max);

server.on('upgrade', (req, socket) => {
  const u = new URL(req.url, 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (u.pathname !== '/mp' || !key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') return socket.destroy();
  const map = clean(u.searchParams.get('map'), 16, /[^a-z0-9-]/g) || 'kargil';
  const code = clean(u.searchParams.get('room'), 16, /[^A-Z0-9-]/gi).toUpperCase() || 'ALPHA';
  const roomKey = map + ':' + code;
  const room = rooms.get(roomKey) || new Map();
  if (room.size >= MAX_PER_ROOM) return socket.destroy();
  rooms.set(roomKey, room);
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);

  const client = { id: nextId++, name: 'Pilot', socket, kills: 0 };
  let buf = Buffer.alloc(0);
  const leave = () => {
    if (!room.has(client.id)) return;
    room.delete(client.id);
    broadcast(room, client, { t: 'leave', id: client.id });
    if (!room.size) rooms.delete(roomKey);
  };
  socket.on('close', leave);
  socket.on('error', leave);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > MAX_MSG * 4) return socket.destroy();
    while (buf.length >= 2) {
      const op = buf[0] & 15, masked = buf[1] & 128;
      let len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) return socket.destroy();
      if (!masked || len > MAX_MSG) return socket.destroy();
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + 4 + len);
      if (op === 8) { socket.end(Buffer.from([0x88, 0])); return leave(); }
      if (op === 9) { socket.write(Buffer.concat([Buffer.from([0x8a, len]), data])); continue; }
      if (op !== 1) continue;
      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch { continue; }
      if (!msg || typeof msg !== 'object') continue;
      handle(msg);
    }
  });

  function handle(msg) {
    switch (msg.t) {
      case 'hello':
        client.name = clean(msg.name, 16, /[^\w .-]/g) || 'Pilot';
        room.set(client.id, client);
        send(client, { t: 'welcome', id: client.id, room: code, peers: [...room.values()].filter((c) => c !== client).map((c) => ({ id: c.id, name: c.name, kills: c.kills })) });
        broadcast(room, client, { t: 'join', id: client.id, name: client.name, kills: 0 });
        break;
      case 's': // flight state
        if (Array.isArray(msg.p) && Array.isArray(msg.q)) broadcast(room, client, { t: 's', id: client.id, p: msg.p, q: msg.q, v: msg.v, a: msg.a ? 1 : 0, ab: +msg.ab || 0 });
        break;
      case 'shot':
        if (Array.isArray(msg.o) && Array.isArray(msg.d)) broadcast(room, client, { t: 'shot', id: client.id, o: msg.o, d: msg.d });
        break;
      case 'hit': {
        const victim = room.get(+msg.to);
        if (victim) send(victim, { t: 'hit', by: client.id, dmg: Math.min(40, Math.max(0, +msg.dmg || 0)) });
        break;
      }
      case 'down': { // I was shot down by msg.by
        const killer = room.get(+msg.by);
        if (killer) killer.kills++;
        for (const c of room.values()) send(c, { t: 'down', id: client.id, by: killer ? killer.id : 0, kills: killer ? killer.kills : 0 });
        break;
      }
    }
  }
});

server.listen(port, host, () => {
  console.log(`Skyforge running at http://localhost:${port}`);
  if (lan) {
    for (const list of Object.values(os.networkInterfaces())) for (const a of list || [])
      if (a.family === 'IPv4' && !a.internal) console.log(`  on your network: http://${a.address}:${port}`);
  }
});
