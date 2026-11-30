// SteamLink-Tesla Hostinger Business Node.js Sunucusu (v0.1 — Sıfır Bağımlılık, Sıfır Medya Yükü)
// Görev:
//   1) ../web/ içindeki Steam Link APK arayüzünü sunar.
//   2) Evdeki açık kaynak pc-bridge (bridge.mjs) ile tarayıcı arasında yalnızca
//      ilk WebRTC P2P el sıkışmasını (SDP/ICE) yapar.
//   3) WebRTC P2P kurulduğu anda Hostinger bağlantısı kapanır → 0 medya yükü, 0 kesinti.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import fsSync from 'node:fs';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const WEB_DIR = fsSync.existsSync(PUBLIC_DIR) ? PUBLIC_DIR : path.resolve(__dirname, '../web');
const PORT = Number(process.env.PORT || 3000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// RAM'de tutulan hafif durum (Hostinger disk/inode yükü = 0)
const hosts = new Map();       // hostId -> { hostId, name, steamFound, localIp, lastSeen }
const hostStreams = new Map(); // hostId -> Set<ServerResponse>
const roomStreams = new Map(); // roomId -> { host: Set<res>, client: Set<res>, queue: [] }

function sendSse(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {}
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 128 * 1024) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function getRoom(roomId) {
  let room = roomStreams.get(roomId);
  if (!room) {
    room = { host: new Set(), client: new Set(), queue: [], createdAt: Date.now() };
    roomStreams.set(roomId, room);
  }
  return room;
}

// Eski kayıtları temizle (30 sn'de bir)
setInterval(() => {
  const now = Date.now();
  for (const [id, h] of hosts) {
    if (now - h.lastSeen > 60_000) hosts.delete(id);
  }
  for (const [id, r] of roomStreams) {
    if (now - r.createdAt > 180_000 && r.host.size === 0 && r.client.size === 0) {
      roomStreams.delete(id);
    }
  }
}, 30_000).unref();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const p = url.pathname;

  // --- API: PC Heartbeat ---
  if (p === '/api/host/heartbeat' && req.method === 'POST') {
    try {
      const b = await readJson(req);
      const hostId = String(b.hostId || '').slice(0, 48);
      if (!hostId) return res.writeHead(400).end('{"ok":false}');
      hosts.set(hostId, {
        hostId,
        name: String(b.name || 'Windows PC').slice(0, 40),
        steamFound: Boolean(b.steamFound),
        localIp: String(b.localIp || ''),
        lastSeen: Date.now(),
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end('{"ok":true}');
    } catch (e) {
      return res.writeHead(400).end(JSON.stringify({ ok: false, error: e.message }));
    }
  }

  // --- API: Açık PC Listesi ---
  if (p === '/api/hosts' && req.method === 'GET') {
    const now = Date.now();
    const list = [...hosts.values()].filter((h) => now - h.lastSeen < 45_000);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, hosts: list }));
  }

  // --- API: PC Bridge SSE (Gelen bağlantı bildirimlerini anında alır; 100 sn sonra temiz yenileme) ---
  if (p === '/api/host/events' && req.method === 'GET') {
    const hostId = url.searchParams.get('hostId') || '';
    if (!hostId) return res.writeHead(400).end('Missing hostId');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'X-LiteSpeed-Cache-Control': 'no-cache',
    });
    if (!hostStreams.has(hostId)) hostStreams.set(hostId, new Set());
    hostStreams.get(hostId).add(res);
    sendSse(res, 'ready', { hostId });

    const ping = setInterval(() => sendSse(res, 'ping', { t: Date.now() }), 20_000);
    // Hostinger 120 sn limitine takılmadan 100. sn'de temiz kapanış (köprü anında yeniden açar)
    const rotate = setTimeout(() => { sendSse(res, 'rotate', {}); res.end(); }, 100_000);
    req.on('close', () => {
      clearInterval(ping);
      clearTimeout(rotate);
      hostStreams.get(hostId)?.delete(res);
    });
    return;
  }

  // --- API: Tarayıcı PC'ye bağlanmak istediğinde oda açar ve PC'ye bildirir ---
  if (p === '/api/session/start' && req.method === 'POST') {
    try {
      const b = await readJson(req);
      const { hostId, roomId, mode } = b;
      if (!hostId || !roomId) return res.writeHead(400).end('{"ok":false}');
      getRoom(roomId);
      const listeners = hostStreams.get(hostId);
      let notified = 0;
      if (listeners) {
        for (const r of listeners) {
          sendSse(r, 'session_start', { roomId, mode: mode || 'stream' });
          notified++;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, notified }));
    } catch (e) {
      return res.writeHead(400).end(JSON.stringify({ ok: false, error: e.message }));
    }
  }

  // --- API: Oda SSE (WebRTC SDP/ICE sinyalleşme) ---
  if (p === '/api/room/events' && req.method === 'GET') {
    const roomId = url.searchParams.get('roomId') || '';
    const role = url.searchParams.get('role') === 'host' ? 'host' : 'client';
    if (!roomId) return res.writeHead(400).end('Missing roomId');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'X-LiteSpeed-Cache-Control': 'no-cache',
    });
    const room = getRoom(roomId);
    room[role].add(res);
    sendSse(res, 'ready', { roomId, role });
    // Karşı tarafın önceden yolladığı sinyalleri ilet
    for (const msg of room.queue) {
      if (msg.from !== role) sendSse(res, 'signal', msg);
    }
    const rotate = setTimeout(() => { sendSse(res, 'rotate', {}); res.end(); }, 100_000);
    req.on('close', () => {
      clearTimeout(rotate);
      room[role].delete(res);
    });
    return;
  }

  // --- API: Sinyal Gönder (offer / answer / ice / pin) ---
  if (p === '/api/room/signal' && req.method === 'POST') {
    try {
      const b = await readJson(req);
      const { roomId, from, type, payload } = b;
      if (!roomId || !from || !type) return res.writeHead(400).end('{"ok":false}');
      const room = getRoom(roomId);
      const msg = { from, type, payload };
      if (room.queue.length < 100) room.queue.push(msg);
      const target = from === 'host' ? room.client : room.host;
      for (const r of target) sendSse(r, 'signal', msg);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end('{"ok":true}');
    } catch (e) {
      return res.writeHead(400).end(JSON.stringify({ ok: false, error: e.message }));
    }
  }

  // --- Statik Web Arayüzü (../web/) ---
  const rel = p === '/' ? '/index.html' : p;
  const fullPath = path.resolve(WEB_DIR, '.' + rel);
  if (!fullPath.startsWith(WEB_DIR)) {
    return res.writeHead(403).end('Forbidden');
  }
  try {
    const data = await fs.readFile(fullPath);
    const ext = path.extname(fullPath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    return res.end(data);
  } catch {
    return res.writeHead(404).end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`SteamLink-Tesla Hostinger server listening on port ${PORT}`);
});
