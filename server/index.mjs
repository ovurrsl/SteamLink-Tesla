// SteamLink-Tesla Hostinger Business Node.js Sunucusu (Sıfır Bağımlılık, Sıfır Medya Yükü, Çok Kullanıcılı İzolasyon)
// Görev:
//   1) public/ (veya ../web/) içindeki Steam Link arayüzünü sunar.
//   2) Evdeki açık kaynak pc-bridge (bridge.mjs) ile tarayıcı arasında yalnızca
//      ilk WebRTC P2P el sıkışmasını (SDP/ICE) userKey ile izole ederek yapar.
//   3) WebRTC P2P kurulduğu anda Hostinger bağlantısı kapanır → 0 medya yükü, 0 kesinti.

import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const WEB_DIR = fsSync.existsSync(PUBLIC_DIR) ? PUBLIC_DIR : path.resolve(__dirname, '../web');

export const MAX_HOSTS = 500;
export const MAX_ROOMS = 500;
export const MAX_ROOM_QUEUE = 64;
export const HOST_TTL_MS = 45_000;
export const ROOM_TTL_MS = 120_000;

const USER_KEY_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const ID_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const SSE_ROTATE_MS = 100_000;
const SSE_PING_MS = 20_000;
const CLEANUP_INTERVAL_MS = 30_000;
const MAX_JSON_BYTES = 256 * 1024;
const DEVICE_KEY_RE = /^[a-zA-Z0-9_-]{6,80}$/;

export function sanitizeDeviceKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return DEVICE_KEY_RE.test(trimmed) ? trimmed : null;
}

export function sanitizeIceConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const list = Array.isArray(raw.iceServers) ? raw.iceServers : [];
  const iceServers = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const urls = Array.isArray(entry.urls) ? entry.urls : (typeof entry.urls === 'string' ? [entry.urls] : []);
    const clean = urls
      .filter((url) => typeof url === 'string' && /^(stun|stuns|turn|turns):/i.test(url))
      .slice(0, 8);
    if (!clean.length) continue;
    const out = { urls: clean.length === 1 ? clean[0] : clean };
    if (typeof entry.username === 'string' && entry.username) out.username = entry.username.slice(0, 128);
    if (typeof entry.credential === 'string' && entry.credential) out.credential = entry.credential.slice(0, 256);
    iceServers.push(out);
    if (iceServers.length >= 6) break;
  }
  const natIn = raw.nat && typeof raw.nat === 'object' ? raw.nat : {};
  const manual = Array.isArray(natIn.manual)
    ? natIn.manual.filter((line) => typeof line === 'string').slice(0, 8).map((line) => line.slice(0, 240))
    : [];
  return {
    iceServers,
    nat: {
      publicIp: typeof natIn.publicIp === 'string' ? natIn.publicIp.slice(0, 64) : null,
      ipv6: Array.isArray(natIn.ipv6) ? natIn.ipv6.filter((ip) => typeof ip === 'string').slice(0, 4) : [],
      portMapOk: Boolean(natIn.portMapOk),
      portMapMethod: typeof natIn.portMapMethod === 'string' ? natIn.portMapMethod.slice(0, 24) : null,
      turnUdp: Number.isFinite(Number(natIn.turnUdp)) ? Number(natIn.turnUdp) : null,
      turnTcp: Number.isFinite(Number(natIn.turnTcp)) ? Number(natIn.turnTcp) : null,
      manual,
    },
  };
}

export function sanitizeGames(raw) {
  if (!Array.isArray(raw)) return [];
  const games = [];
  for (const row of raw) {
    const appid = String(row?.appid ?? '').trim();
    const name = String(row?.name ?? '').trim();
    if (!/^\d{1,10}$/.test(appid) || !name) continue;
    games.push({ appid, name: name.slice(0, 80) });
    if (games.length >= 200) break;
  }
  return games;
}

export function pushRoomSignal(queue, msg, max) {
  if (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'stream_moved') {
    const idx = queue.findIndex((item) => item.type === msg.type && item.from === msg.from);
    if (idx >= 0) queue.splice(idx, 1);
  }
  queue.push(msg);
  while (queue.length > max) {
    const drop = queue.findIndex((item) => item.type !== 'offer' && item.type !== 'answer' && item.type !== 'stream_moved');
    if (drop >= 0) queue.splice(drop, 1);
    else queue.shift();
  }
  return queue;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

/**
 * Kullanıcı anahtarını doğrular ve temizler (`/^[a-zA-Z0-9_-]{3,48}$/`).
 * @param {unknown} raw
 * @returns {string|null}
 */
export function sanitizeUserKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return USER_KEY_RE.test(trimmed) ? trimmed : null;
}

/**
 * Host veya oda kimliğini doğrular ve temizler (`/^[a-zA-Z0-9_.-]{1,64}$/`).
 * @param {unknown} raw
 * @returns {string|null}
 */
export function sanitizeId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return ID_RE.test(trimmed) ? trimmed : null;
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  return res.end(JSON.stringify(data));
}

function sendSse(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {}
}

function beginSse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-LiteSpeed-Cache-Control': 'no-cache',
  });
  res.flushHeaders?.();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      raw += chunk;
      if (raw.length > MAX_JSON_BYTES) {
        req.destroy();
        fail(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', fail);
  });
}

/**
 * İzole çok kullanıcılı Hostinger sinyalleşme sunucusu oluşturur (sıfır disk yazımı).
 * @param {object} [options]
 * @returns {http.Server}
 */
export function createServer(options = {}) {
  const maxHosts = options.maxHosts ?? MAX_HOSTS;
  const maxRooms = options.maxRooms ?? MAX_ROOMS;
  const maxRoomQueue = options.maxRoomQueue ?? MAX_ROOM_QUEUE;
  const hostTtlMs = options.hostTtlMs ?? HOST_TTL_MS;
  const roomTtlMs = options.roomTtlMs ?? ROOM_TTL_MS;
  const cleanupIntervalMs = options.cleanupIntervalMs ?? CLEANUP_INTERVAL_MS;

  // RAM'de tutulan hafif durum (Hostinger disk/inode yükü = 0)
  const hosts = new Map();       // `${userKey}:${hostId}` -> { userKey, hostId, name, steamFound, localIp, lastSeen, games, ice }
  const hostStreams = new Map(); // `${userKey}:${hostId}` -> Set<ServerResponse>
  const roomStreams = new Map(); // roomId -> { host: Set<res>, client: Set<res>, queue: [], createdAt, lastActivity, userKey }
  const activeStreams = new Map(); // `${userKey}:${hostId}` -> { roomId, deviceKey, generation, clientTs }

  function pruneExpiredHosts(now = Date.now()) {
    for (const [key, h] of hosts) {
      if (now - h.lastSeen >= hostTtlMs) hosts.delete(key);
    }
  }

  function ensureHostCapacity(incomingKey, now = Date.now()) {
    if (hosts.has(incomingKey) || hosts.size < maxHosts) return;
    pruneExpiredHosts(now);
    while (hosts.size >= maxHosts) {
      const oldestKey = hosts.keys().next().value;
      if (oldestKey === undefined) break;
      hosts.delete(oldestKey);
    }
  }

  function ensureHostStreamCapacity(incomingKey) {
    for (const [k, set] of hostStreams) {
      if (set.size === 0) hostStreams.delete(k);
    }
    if (hostStreams.has(incomingKey) || hostStreams.size < maxHosts) return;
    while (hostStreams.size >= maxHosts) {
      const oldestKey = hostStreams.keys().next().value;
      if (oldestKey === undefined) break;
      const set = hostStreams.get(oldestKey);
      hostStreams.delete(oldestKey);
      if (set) {
        for (const r of set) {
          try { r.end(); } catch {}
        }
      }
    }
  }

  function closeRoomStreams(room) {
    for (const r of room.host) {
      try { r.end(); } catch {}
    }
    for (const r of room.client) {
      try { r.end(); } catch {}
    }
  }

  function pruneExpiredRooms(now = Date.now()) {
    for (const [id, r] of roomStreams) {
      if (now - r.lastActivity >= roomTtlMs && r.host.size === 0 && r.client.size === 0) {
        roomStreams.delete(id);
      }
    }
  }

  function ensureRoomCapacity(incomingRoomId, now = Date.now()) {
    if (roomStreams.has(incomingRoomId) || roomStreams.size < maxRooms) return;
    pruneExpiredRooms(now);
    if (roomStreams.size >= maxRooms) {
      for (const [id, r] of roomStreams) {
        if (roomStreams.size < maxRooms) break;
        if (r.host.size === 0 && r.client.size === 0) {
          roomStreams.delete(id);
        }
      }
    }
    while (roomStreams.size >= maxRooms) {
      const oldestId = roomStreams.keys().next().value;
      if (oldestId === undefined) break;
      const oldRoom = roomStreams.get(oldestId);
      roomStreams.delete(oldestId);
      if (oldRoom) closeRoomStreams(oldRoom);
    }
  }

  function getRoom(roomId, userKey = null) {
    const now = Date.now();
    let room = roomStreams.get(roomId);
    if (room && now - room.lastActivity >= roomTtlMs && room.host.size === 0 && room.client.size === 0) {
      roomStreams.delete(roomId);
      room = undefined;
    }
    if (!room) {
      ensureRoomCapacity(roomId, now);
      room = {
        host: new Set(),
        client: new Set(),
        queue: [],
        createdAt: now,
        lastActivity: now,
        userKey: userKey || null,
      };
      roomStreams.set(roomId, room);
      return room;
    }
    room.lastActivity = now;
    if (userKey && !room.userKey) room.userKey = userKey;
    // Map sırasını en güncel aktiviteye göre tazele
    roomStreams.delete(roomId);
    roomStreams.set(roomId, room);
    return room;
  }

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    pruneExpiredHosts(now);
    pruneExpiredRooms(now);
    for (const [k, set] of hostStreams) {
      if (set.size === 0) hostStreams.delete(k);
    }
  }, cleanupIntervalMs);
  cleanupTimer.unref?.();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const p = url.pathname;

    // --- API: PC Heartbeat ---
    if (p === '/api/host/heartbeat' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        const userKey = sanitizeUserKey(b.userKey ?? b.u);
        const hostId = sanitizeId(b.hostId);
        if (!userKey || !hostId) {
          return sendJson(res, 400, { ok: false, error: 'Invalid or missing userKey or hostId' });
        }
        const compositeKey = `${userKey}:${hostId}`;
        const now = Date.now();
        ensureHostCapacity(compositeKey, now);
        const previous = hosts.get(compositeKey);
        hosts.delete(compositeKey);
        hosts.set(compositeKey, {
          userKey,
          hostId,
          name: String(b.name || 'Windows PC').slice(0, 40),
          steamFound: Boolean(b.steamFound),
          localIp: String(b.localIp || '').slice(0, 64),
          lastSeen: now,
          games: b.games === undefined ? (previous?.games || []) : sanitizeGames(b.games),
          ice: b.ice === undefined ? (previous?.ice || null) : sanitizeIceConfig(b.ice),
        });
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    // --- API: Açık PC Listesi (yalnızca eşleşen userKey için, asla sızıntı yapmaz) ---
    if (p === '/api/hosts' && req.method === 'GET') {
      const userKey = sanitizeUserKey(url.searchParams.get('u'));
      if (!userKey) {
        return sendJson(res, 200, { ok: true, hosts: [] });
      }
      const now = Date.now();
      const list = [];
      for (const h of hosts.values()) {
        if (h.userKey === userKey && now - h.lastSeen < hostTtlMs) {
          list.push({
            hostId: h.hostId,
            name: h.name,
            steamFound: h.steamFound,
            localIp: h.localIp,
            lastSeen: h.lastSeen,
            games: h.games || [],
            nat: h.ice?.nat || null,
          });
        }
      }
      return sendJson(res, 200, { ok: true, hosts: list });
    }

    // --- API: PC Bridge SSE (100 sn sonra temiz yenileme) ---
    if (p === '/api/host/events' && req.method === 'GET') {
      const userKey = sanitizeUserKey(url.searchParams.get('u'));
      const hostId = sanitizeId(url.searchParams.get('hostId'));
      if (!userKey || !hostId) {
        return sendJson(res, 400, { ok: false, error: 'Missing or invalid u or hostId' });
      }
      const compositeKey = `${userKey}:${hostId}`;
      ensureHostStreamCapacity(compositeKey);
      beginSse(res);

      let listeners = hostStreams.get(compositeKey);
      if (!listeners) {
        listeners = new Set();
        hostStreams.set(compositeKey, listeners);
      } else {
        hostStreams.delete(compositeKey);
        hostStreams.set(compositeKey, listeners);
      }
      listeners.add(res);
      sendSse(res, 'ready', { hostId, userKey });

      const ping = setInterval(() => sendSse(res, 'ping', { t: Date.now() }), SSE_PING_MS);
      ping.unref?.();
      const rotate = setTimeout(() => {
        sendSse(res, 'rotate', {});
        res.end();
      }, SSE_ROTATE_MS);
      rotate.unref?.();

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(ping);
        clearTimeout(rotate);
        const set = hostStreams.get(compositeKey);
        if (set) {
          set.delete(res);
          if (set.size === 0) hostStreams.delete(compositeKey);
        }
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    // --- API: Tarayıcı PC'ye bağlanmak istediğinde oda açar ve yalnızca hedef userKey:hostId'ye bildirir ---
    if (p === '/api/session/start' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        const userKey = sanitizeUserKey(b.userKey ?? b.u);
        const hostId = sanitizeId(b.hostId);
        const roomId = sanitizeId(b.roomId);
        if (!userKey || !hostId || !roomId) {
          return sendJson(res, 400, { ok: false, error: 'Missing or invalid userKey, hostId, or roomId' });
        }
        const existingRoom = roomStreams.get(roomId);
        if (existingRoom?.userKey && existingRoom.userKey !== userKey) {
          return sendJson(res, 403, { ok: false, error: 'Room belongs to another user' });
        }
        getRoom(roomId, userKey);

        const compositeKey = `${userKey}:${hostId}`;
        const listeners = hostStreams.get(compositeKey);
        const mode = typeof b.mode === 'string' && b.mode.trim() ? b.mode.trim() : 'stream';
        const quality = typeof b.quality === 'string' && b.quality.trim() ? b.quality.trim() : 'balanced';
        const deviceKey = sanitizeDeviceKey(b.deviceKey);
        const gameId = /^\d{1,10}$/.test(String(b.gameId || '')) ? String(b.gameId) : null;
        const viewport = b.viewport && Number(b.viewport.w) > 0 && Number(b.viewport.h) > 0
          ? { w: Math.round(Number(b.viewport.w)), h: Math.round(Number(b.viewport.h)) }
          : null;
        const clientTs = Number(b.clientTs);

        if (mode === 'stream') {
          const prev = activeStreams.get(compositeKey);
          if (Number.isFinite(clientTs) && prev && Number.isFinite(prev.clientTs) && clientTs < prev.clientTs) {
            return sendJson(res, 409, { ok: false, error: 'stale', activeRoomId: prev.roomId });
          }
          const generation = (prev?.generation || 0) + 1;
          const next = {
            roomId,
            deviceKey: deviceKey || roomId,
            generation,
            clientTs: Number.isFinite(clientTs) ? clientTs : Date.now(),
          };
          activeStreams.set(compositeKey, next);
          if (prev && prev.roomId !== roomId) {
            const oldRoom = roomStreams.get(prev.roomId);
            const moved = {
              from: 'host',
              type: 'stream_moved',
              payload: { reason: prev.deviceKey === next.deviceKey ? 'same_device' : 'other_device' },
            };
            if (oldRoom) {
              pushRoomSignal(oldRoom.queue, moved, maxRoomQueue);
              oldRoom.lastActivity = Date.now();
              for (const client of oldRoom.client) sendSse(client, 'signal', moved);
            }
          }
        }

        const startPayload = { roomId, mode, quality };
        if (deviceKey) startPayload.deviceKey = deviceKey;
        if (gameId) startPayload.gameId = gameId;
        if (viewport) startPayload.viewport = viewport;
        if (Number.isFinite(clientTs)) startPayload.clientTs = clientTs;

        let notified = 0;
        if (listeners) {
          for (const r of listeners) {
            sendSse(r, 'session_start', startPayload);
            notified++;
          }
        }
        return sendJson(res, 200, { ok: true, notified });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    // --- API: Oda SSE (WebRTC SDP/ICE sinyalleşme) ---
    if (p === '/api/room/events' && req.method === 'GET') {
      const roomId = sanitizeId(url.searchParams.get('roomId'));
      const role = url.searchParams.get('role') === 'host' ? 'host' : 'client';
      if (!roomId) {
        return sendJson(res, 400, { ok: false, error: 'Missing or invalid roomId' });
      }
      beginSse(res);
      const room = getRoom(roomId);
      room[role].add(res);
      sendSse(res, 'ready', { roomId, role });
      for (const msg of room.queue) {
        if (msg.from !== role) sendSse(res, 'signal', msg);
      }

      const rotate = setTimeout(() => {
        sendSse(res, 'rotate', {});
        res.end();
      }, SSE_ROTATE_MS);
      rotate.unref?.();

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearTimeout(rotate);
        room[role].delete(res);
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    // --- API: Sinyal Gönder (offer / answer / ice / pin) ---
    if (p === '/api/room/signal' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        const roomId = sanitizeId(b.roomId);
        const from = typeof b.from === 'string' ? b.from.trim() : '';
        const type = typeof b.type === 'string' ? b.type.trim() : '';
        if (!roomId || !from || !type) {
          return sendJson(res, 400, { ok: false, error: 'Missing or invalid roomId, from, or type' });
        }
        const room = getRoom(roomId);
        const msg = { from, type, payload: b.payload };
        pushRoomSignal(room.queue, msg, maxRoomQueue);
        const target = from === 'host' ? room.client : room.host;
        for (const r of target) sendSse(r, 'signal', msg);
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (p === '/api/ice' && req.method === 'GET') {
      const userKey = sanitizeUserKey(url.searchParams.get('u'));
      const hostId = sanitizeId(url.searchParams.get('hostId'));
      if (!userKey || !hostId) return sendJson(res, 200, { ok: true, iceServers: [], nat: null });
      const host = hosts.get(`${userKey}:${hostId}`);
      if (!host || host.userKey !== userKey) return sendJson(res, 200, { ok: true, iceServers: [], nat: null });
      return sendJson(res, 200, {
        ok: true,
        iceServers: host.ice?.iceServers || [],
        nat: host.ice?.nat || null,
      });
    }

    // --- Statik Web Arayüzü (public/ veya ../web/) ---
    const rel = p === '/' ? '/index.html' : p;
    const fullPath = path.resolve(WEB_DIR, '.' + rel);
    if (fullPath !== WEB_DIR && !fullPath.startsWith(WEB_DIR + path.sep)) {
      return res.writeHead(403).end('Forbidden');
    }
    try {
      const data = await fs.readFile(fullPath);
      const ext = path.extname(fullPath);
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      };
      if (ext === '.html') {
        headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
      }
      res.writeHead(200, headers);
      return res.end(data);
    } catch {
      return res.writeHead(404).end('Not found');
    }
  });

  server.on('close', () => {
    clearInterval(cleanupTimer);
    for (const set of hostStreams.values()) {
      for (const r of set) {
        try { r.end(); } catch {}
      }
    }
    hostStreams.clear();
    for (const room of roomStreams.values()) {
      closeRoomStreams(room);
    }
    roomStreams.clear();
  });

  return server;
}

if (process.env.STEAMLINK_NO_AUTO_LISTEN !== '1') {
  const rawPort = process.env.PORT;
  const parsedPort = rawPort !== undefined && rawPort !== '' ? Number(rawPort) : 3000;
  const PORT = Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 3000;
  const server = createServer();
  server.listen(PORT, () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : PORT;
    console.log(`SteamLink-Tesla Hostinger server listening on port ${actualPort}`);
  });
}
