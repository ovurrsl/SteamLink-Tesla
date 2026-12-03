// SteamLink-Tesla Hostinger Business Node.js Sunucusu (Sıfır Bağımlılık, Sıfır Medya Yükü, Çok Kullanıcılı İzolasyon)
// Görev:
//   1) public/ (veya ../web/) içindeki Steam Link arayüzünü sunar.
//   2) Evdeki açık kaynak pc-bridge (bridge.mjs) ile tarayıcı arasında yalnızca
//      ilk WebRTC P2P el sıkışmasını (SDP/ICE) userKey ile izole ederek yapar.
//   3) WebRTC P2P kurulduğu anda Hostinger bağlantısı kapanır → 0 medya yükü, 0 kesinti.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.svg', '.json', '.webmanifest']);
import {
  BRIDGE_TOKEN_RE,
  CLAIM_CODE_RE,
  createAccountBook,
  hashBridgeToken,
  readBearer,
  readCookie,
} from './accounts.mjs';
import { ensureVendorAssets } from './steamlink-vendor.mjs';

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
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.qss': 'text/plain; charset=utf-8',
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
  const activeStreams = new Map(); // composite host key -> { roomId, deviceKey, generation, clientTs }
  const accounts = options.accounts || createAccountBook({
    storePath: options.storePath || process.env.STORE_PATH || null,
  });
  const pendingCloudPairs = new Map(); // pairingId -> { accountId, state, pin, cmClient, host, error, createdAt }
  const authHits = new Map();
  let cloudNat = options.cloudNat || null;
  let cloudNatPromise = null;

  if (!cloudNat && options.enableCloudTurn) {
    cloudNatPromise = import('../pc-bridge/nat/index.mjs')
      .then(({ startNatServices }) => startNatServices({
        udpPort: options.turnUdpPort ?? (Number(process.env.TURN_UDP_PORT) || 13478),
        tcpPort: options.turnTcpPort ?? (Number(process.env.TURN_TCP_PORT) || 13479),
        publicIp: options.publicIp || process.env.STEAMLINK_PUBLIC_IP || null,
        discoverPublicIp: options.discoverPublicIp !== false,
        publicRelay: true,
      }))
      .then((nat) => {
        cloudNat = nat;
        console.log(`[cloud-turn] Hazır udp=${nat.turn.udpPort} tcp=${nat.turn.tcpPort} publicIp=${nat.publicIp || 'auto'}`);
        return nat;
      })
      .catch((err) => {
        console.error('[cloud-turn] TURN başlatılamadı:', err?.message || err);
        return null;
      });
  }

  function clientIp(req) {
    return req.socket?.remoteAddress || 'local';
  }

  function allowAuth(req, limit = options.authRateLimit ?? 30) {
    const now = Date.now();
    const key = clientIp(req);
    let bucket = authHits.get(key);
    if (!bucket || now > bucket.reset) bucket = { n: 0, reset: now + 60_000 };
    bucket.n += 1;
    authHits.set(key, bucket);
    return bucket.n <= limit;
  }

  let requestUrl = null;
  function accountFrom(req) {
    const queryToken = requestUrl?.searchParams?.get('access') || '';
    const token = readBearer(req) || readCookie(req, 'sl_session') || (BRIDGE_TOKEN_RE.test(queryToken) ? queryToken : null);
    return accounts.accountForToken(token);
  }

  function isSecureReq(req) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    return proto === 'https';
  }

  function bridgeKey(token, hostId) {
    return `bridge:${hashBridgeToken(token)}:${hostId}`;
  }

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
    requestUrl = url;
    const p = url.pathname;

    if (p === '/api/auth/steam/start' && req.method === 'GET') {
      const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
        || (/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(String(req.headers.host || '')) ? 'http' : 'https');
      const origin = `${proto}://${req.headers.host || 'localhost'}`;
      const openidParams = new URLSearchParams({
        'openid.ns': 'http://specs.openid.net/auth/2.0',
        'openid.mode': 'checkid_setup',
        'openid.return_to': `${origin}/api/auth/steam/callback`,
        'openid.realm': origin,
        'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
        'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
      });
      res.writeHead(302, { Location: `https://steamcommunity.com/openid/login?${openidParams.toString()}` });
      return res.end();
    }

    if (p === '/api/auth/steam/callback' && req.method === 'GET') {
      try {
        const mode = url.searchParams.get('openid.mode');
        const claimed = url.searchParams.get('openid.claimed_id') || '';
        const match = /^https?:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/.exec(claimed);
        if (mode !== 'id_res' || !match) {
          res.writeHead(302, { Location: '/?steam_error=cancelled' });
          return res.end();
        }
        const steamId = match[1];
        let valid = false;
        if (typeof options.verifySteamOpenId === 'function') {
          valid = await options.verifySteamOpenId(url.searchParams);
        } else {
          const verifyParams = new URLSearchParams();
          for (const [k, v] of url.searchParams.entries()) {
            if (k.startsWith('openid.')) verifyParams.set(k, v);
          }
          verifyParams.set('openid.mode', 'check_authentication');
          const vr = await fetch('https://steamcommunity.com/openid/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: verifyParams.toString(),
          });
          const text = await vr.text();
          valid = /is_valid\s*:\s*true/i.test(text);
        }
        if (!valid) {
          res.writeHead(302, { Location: '/?steam_error=invalid' });
          return res.end();
        }
        const login = accounts.loginWithSteam(steamId);
        if (!login.ok) {
          res.writeHead(302, { Location: '/?steam_error=account' });
          return res.end();
        }
        const sec = isSecureReq(req) ? '; Secure' : '';
        res.writeHead(302, {
          'Set-Cookie': `sl_session=${encodeURIComponent(login.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${sec}`,
          Location: '/',
        });
        return res.end();
      } catch {
        res.writeHead(302, { Location: '/?steam_error=network' });
        return res.end();
      }
    }

    if (p === '/api/auth/me' && req.method === 'GET') {
      let account = accountFrom(req);
      if (!account) {
        const anon = accounts.createAnonSession();
        const sec = isSecureReq(req) ? '; Secure' : '';
        res.writeHead(200, {
          'Set-Cookie': `sl_session=${encodeURIComponent(anon.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${sec}`,
          'Content-Type': 'application/json; charset=utf-8',
        });
        return res.end(JSON.stringify({
          ok: true,
          user: { id: anon.accountId, username: anon.username, steamId: null, anon: true },
        }));
      }
      return sendJson(res, 200, { ok: true, user: account });
    }

    if (p === '/api/auth/logout' && req.method === 'POST') {
      const token = readBearer(req) || readCookie(req, 'sl_session');
      if (token) accounts.logoutToken(token);
      const sec = isSecureReq(req) ? '; Secure' : '';
      res.writeHead(200, {
        'Set-Cookie': `sl_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${sec}`,
        'Content-Type': 'application/json; charset=utf-8',
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    if (p === '/api/cloud/pair/start' && req.method === 'POST') {
      const account = accountFrom(req);
      if (!account) return sendJson(res, 401, { ok: false, error: 'Önce Steam ile giriş yapın' });
      const now = Date.now();
      for (const [oldId, oldEntry] of pendingCloudPairs.entries()) {
        if (now - oldEntry.createdAt > 10 * 60 * 1000 || (oldEntry.accountId === account.id && oldEntry.state === 'waiting')) {
          oldEntry.superseded = true;
          oldEntry.state = 'error';
          oldEntry.error = 'Yeni PIN oluşturuldu.';
          try { oldEntry.cmClient?.close?.(); } catch {}
          pendingCloudPairs.delete(oldId);
        }
      }
      try {
        const [{ CmRemotePlayClient }, { generateClientId }] = await Promise.all([
          import('../pc-bridge/steam/cm-remoteplay.mjs'),
          import('../pc-bridge/steam/discovery.mjs'),
        ]);
        const cmClient = new CmRemotePlayClient();
        await cmClient.connect();
        const { pin } = await cmClient.startPairing();
        const deviceId = generateClientId();
        const pairingId = crypto.randomBytes(12).toString('hex');
        const entry = {
          accountId: account.id,
          state: 'waiting',
          pin,
          cmClient,
          host: null,
          error: null,
          superseded: false,
          createdAt: Date.now(),
        };
        pendingCloudPairs.set(pairingId, entry);
        cmClient.publishAndAwaitPairing({ deviceId, pin, deviceName: 'SteamLink-Tesla' })
          .then((paired) => {
            if (entry.superseded) return;
            console.log(`[cloud-pair] paired account=${account.id} steamId=${paired.steamId} hostClientId=${paired.hostClientId} deviceId=${paired.deviceId}`);
            const hostId = `cloud-${paired.hostClientId || paired.deviceId}`;
            const saved = accounts.addPairedHost(account.id, {
              hostId,
              name: account.username ? `${account.username} PC` : 'Ev PC (Steam)',
              steamId: paired.steamId,
              hostClientId: paired.hostClientId,
              deviceId: paired.deviceId,
              secretKeyHex: paired.secretKeyHex,
            });
            entry.state = 'paired';
            entry.host = saved;
            cmClient.close();
          })
          .catch((err) => {
            if (entry.superseded) return;
            console.error(`[cloud-pair] error account=${account.id}: ${err?.message || err}`);
            entry.state = 'error';
            entry.error = err?.message || 'Eşleştirme başarısız';
            cmClient.close();
          });
        return sendJson(res, 200, { ok: true, pairingId, pin });
      } catch (err) {
        return sendJson(res, 502, { ok: false, error: err?.message || 'Steam bulut eşleştirme başlatılamadı' });
      }
    }

    if (p === '/api/cloud/pair/status' && req.method === 'GET') {
      const account = accountFrom(req);
      if (!account) return sendJson(res, 401, { ok: false, error: 'Giriş gerekli' });
      const pairingId = url.searchParams.get('id') || '';
      const entry = pendingCloudPairs.get(pairingId);
      if (!entry || entry.accountId !== account.id) {
        return sendJson(res, 404, { ok: false, error: 'Eşleştirme oturumu bulunamadı' });
      }
      return sendJson(res, 200, {
        ok: true,
        state: entry.state,
        pin: entry.pin,
        host: entry.host,
        error: entry.error,
      });
    }

    if (p === '/api/account/register' && req.method === 'POST') {
      if (!allowAuth(req)) return sendJson(res, 429, { ok: false, error: 'Çok fazla deneme' });
      try {
        const b = await readJson(req);
        const result = accounts.register(b.username, b.password);
        return sendJson(res, result.status, result.ok
          ? { ok: true, token: result.token, username: result.username }
          : { ok: false, error: result.error });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (p === '/api/account/login' && req.method === 'POST') {
      if (!allowAuth(req)) return sendJson(res, 429, { ok: false, error: 'Çok fazla deneme' });
      try {
        const b = await readJson(req);
        const result = accounts.login(b.username, b.password);
        return sendJson(res, result.status, result.ok
          ? { ok: true, token: result.token, username: result.username }
          : { ok: false, error: result.error });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (p === '/api/claim' && req.method === 'POST') {
      if (!allowAuth(req)) return sendJson(res, 429, { ok: false, error: 'Çok fazla deneme' });
      const account = accountFrom(req);
      if (!account) return sendJson(res, 401, { ok: false, error: 'Giriş gerekli' });
      try {
        const b = await readJson(req);
        const code = typeof b.code === 'string' ? b.code.trim().toUpperCase() : '';
        if (!CLAIM_CODE_RE.test(code)) return sendJson(res, 400, { ok: false, error: 'Kod 8 karakter olmalı' });
        let found = null;
        for (const host of hosts.values()) {
          if (host.claimCode === code) found = host;
        }
        if (!found) return sendJson(res, 404, { ok: false, error: 'Bu koda ait köprü yok' });
        if (found.ownerAccountId && found.ownerAccountId !== account.id) {
          return sendJson(res, 403, { ok: false, error: 'Bu köprü başka bir hesaba bağlı' });
        }
        found.ownerAccountId = account.id;
        return sendJson(res, 200, { ok: true, hostId: found.hostId, name: found.name });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    // --- API: PC Heartbeat ---
    if (p === '/api/host/heartbeat' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        const bridgeToken = typeof b.bridgeToken === 'string' && BRIDGE_TOKEN_RE.test(b.bridgeToken) ? b.bridgeToken : null;
        const userKey = sanitizeUserKey(b.userKey ?? b.u);
        const hostId = sanitizeId(b.hostId);
        if ((!bridgeToken && !userKey) || !hostId) {
          return sendJson(res, 400, { ok: false, error: 'Invalid or missing userKey or hostId' });
        }
        const compositeKey = bridgeToken ? bridgeKey(bridgeToken, hostId) : `${userKey}:${hostId}`;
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
          bridgeTokenHash: bridgeToken ? hashBridgeToken(bridgeToken) : null,
          claimCode: (typeof b.claimCode === 'string' && CLAIM_CODE_RE.test(b.claimCode.trim().toUpperCase()))
            ? b.claimCode.trim().toUpperCase()
            : (previous?.claimCode || null),
          steamId: (typeof b.steamId === 'string' && /^7656119\d{10}$/.test(b.steamId.trim()))
            ? b.steamId.trim()
            : (previous?.steamId || null),
          ownerAccountId: previous?.ownerAccountId || null,
          compositeKey,
        });
        return sendJson(res, 200, bridgeToken
          ? { ok: true, claimed: Boolean(previous?.ownerAccountId) }
          : { ok: true });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    // --- API: Açık PC Listesi (yalnızca eşleşen userKey için, asla sızıntı yapmaz) ---
    if (p === '/api/hosts' && req.method === 'GET') {
      const account = accountFrom(req);
      const userKey = sanitizeUserKey(url.searchParams.get('u'));
      if (!account && !userKey) {
        return sendJson(res, 200, { ok: true, hosts: [] });
      }
      const now = Date.now();
      const list = [];
      for (const h of hosts.values()) {
        const owned = account
          ? (h.ownerAccountId === account.id || (account.steamId && h.steamId && h.steamId === account.steamId) || (account.anon && userKey && h.userKey === userKey && !h.bridgeTokenHash))
          : h.userKey === userKey && !h.bridgeTokenHash;
        if (owned && now - h.lastSeen < hostTtlMs) {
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
      if (account) {
        for (const ch of accounts.getPairedHosts(account.id)) {
          if (!list.some((x) => x.hostId === ch.hostId)) list.push(ch);
        }
      }
      return sendJson(res, 200, { ok: true, hosts: list });
    }

    // --- API: PC Bridge SSE (100 sn sonra temiz yenileme) ---
    if (p === '/api/host/events' && req.method === 'GET') {
      const bridgeToken = BRIDGE_TOKEN_RE.test(url.searchParams.get('bridgeToken') || '')
        ? url.searchParams.get('bridgeToken')
        : null;
      const userKey = sanitizeUserKey(url.searchParams.get('u'));
      const hostId = sanitizeId(url.searchParams.get('hostId'));
      if ((!bridgeToken && !userKey) || !hostId) {
        return sendJson(res, 400, { ok: false, error: 'Missing or invalid u or hostId' });
      }
      const compositeKey = bridgeToken ? bridgeKey(bridgeToken, hostId) : `${userKey}:${hostId}`;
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
        const account = accountFrom(req);
        const userKey = sanitizeUserKey(b.userKey ?? b.u);
        const hostId = sanitizeId(b.hostId);
        const roomId = sanitizeId(b.roomId);
        if ((!account && !userKey) || !hostId || !roomId) {
          return sendJson(res, 400, { ok: false, error: 'Missing or invalid userKey, hostId, or roomId' });
        }
        let compositeKey = userKey ? `${userKey}:${hostId}` : null;
        let ownedHost = null;
        let cloudHostSecret = null;
        if (account) {
          ownedHost = [...hosts.values()].find((h) =>
            h.hostId === hostId && (
              h.ownerAccountId === account.id ||
              (account.steamId && h.steamId && h.steamId === account.steamId) ||
              (account.anon && userKey && h.userKey === userKey && !h.bridgeTokenHash)
            ),
          ) || null;
          if (!ownedHost) {
            cloudHostSecret = accounts.getPairedHostSecret(account.id, hostId);
            if (!cloudHostSecret) return sendJson(res, 403, { ok: false, error: 'Bu bilgisayar hesabınıza ait değil' });
            compositeKey = `cloud:${account.id}:${hostId}`;
          } else {
            compositeKey = ownedHost.compositeKey;
          }
        }
        const existingRoom = roomStreams.get(roomId);
        if (existingRoom?.userKey && userKey && existingRoom.userKey !== userKey) {
          return sendJson(res, 403, { ok: false, error: 'Room belongs to another user' });
        }
        if (existingRoom?.ownerAccountId && (!account || existingRoom.ownerAccountId !== account.id)) {
          return sendJson(res, 403, { ok: false, error: 'Room belongs to another user' });
        }
        const room = getRoom(roomId, userKey);
        if (account) room.ownerAccountId = account.id;
        if (ownedHost?.bridgeTokenHash) room.bridgeTokenHash = ownedHost.bridgeTokenHash;
        const listeners = hostStreams.get(compositeKey);
        const mode = typeof b.mode === 'string' && b.mode.trim() ? b.mode.trim() : 'stream';
        const quality = typeof b.quality === 'string' && b.quality.trim() ? b.quality.trim() : 'balanced';
        const deviceKey = sanitizeDeviceKey(b.deviceKey);
        const gameId = /^\d{1,10}$/.test(String(b.gameId || '')) ? String(b.gameId) : null;
        const viewport = b.viewport && Number(b.viewport.w) > 0 && Number(b.viewport.h) > 0
          ? {
            w: Math.round(Number(b.viewport.w)),
            h: Math.round(Number(b.viewport.h)),
            ...(Number(b.viewport.dpr) > 0 ? { dpr: Number(b.viewport.dpr) } : {}),
            ...(b.viewport.dataSaver ? { dataSaver: true } : {}),
            ...(typeof b.viewport.mcuHint === 'string' && b.viewport.mcuHint ? { mcuHint: b.viewport.mcuHint } : {}),
          }
          : null;
        const bitrateMode = b.bitrateMode === 'manual' || b.bitrateMode === 'adaptive'
          ? b.bitrateMode
          : null;
        const experimentalVideoCodec = b.experimentalVideoCodec === 'hevc' || b.experimentalVideoCodec === 'av1'
          ? b.experimentalVideoCodec
          : null;
        const enableMicrophone = Boolean(b.enableMicrophone);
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
        if (bitrateMode) startPayload.bitrateMode = bitrateMode;
        if (deviceKey) startPayload.deviceKey = deviceKey;
        if (gameId) startPayload.gameId = gameId;
        if (viewport) startPayload.viewport = viewport;
        if (experimentalVideoCodec) startPayload.experimentalVideoCodec = experimentalVideoCodec;
        if (enableMicrophone) startPayload.enableMicrophone = true;
        if (Number.isFinite(clientTs)) startPayload.clientTs = clientTs;

        let notified = 0;
        if (listeners) {
          for (const r of listeners) {
            sendSse(r, 'session_start', startPayload);
            notified++;
          }
        }
        if (cloudHostSecret) {
          notified = 1;
          const preReadySignals = [];
          let activeSignalHandler = async (sig) => {
            preReadySignals.push(sig);
          };
          room.onClientSignal = (sig) => {
            Promise.resolve(activeSignalHandler(sig)).catch(() => {});
          };
          (async () => {
            try {
              const emitToBrowser = (type, payload) => {
                const msg = { from: 'host', type, payload };
                pushRoomSignal(room.queue, msg, maxRoomQueue);
                for (const r of room.client) sendSse(r, 'signal', msg);
              };

              let bridge;
              let RTCIceCandidateCtor;
              let RTCSessionDescCtor;
              if (typeof options.createCloudBridge === 'function') {
                const custom = await options.createCloudBridge({
                  cloudHostSecret,
                  mode,
                  quality,
                  viewport,
                  bitrateMode,
                  experimentalVideoCodec,
                  enableMicrophone,
                  gameId,
                  emitToBrowser,
                  room,
                });
                bridge = custom.bridge;
                RTCIceCandidateCtor = custom.RTCIceCandidate || globalThis.RTCIceCandidate;
                RTCSessionDescCtor = custom.RTCSessionDescription || globalThis.RTCSessionDescription;
              } else {
                const [
                  { createBridgeSession, RTCIceCandidate, RTCSessionDescription },
                  { CmRemotePlayClient },
                  { startSteamSession },
                ] = await Promise.all([
                  import('../pc-bridge/bridge.mjs'),
                  import('../pc-bridge/steam/cm-remoteplay.mjs'),
                  import('../pc-bridge/steam/session.mjs'),
                ]);
                RTCIceCandidateCtor = RTCIceCandidate;
                RTCSessionDescCtor = RTCSessionDescription;
                const cmClient = new CmRemotePlayClient();
                await cmClient.connect();
                cmClient.registerStatusUpdate({
                  steamId: cloudHostSecret.steamId,
                  deviceId: cloudHostSecret.deviceId,
                });
                bridge = createBridgeSession({
                  hostName: cloudHostSecret.name,
                  mode,
                  quality,
                  viewport,
                  bitrateMode,
                  experimentalVideoCodec,
                  enableMicrophone,
                  gameId,
                  ...(cloudNat?.ice?.bridgeIceServers?.length ? { iceServers: cloudNat.ice.bridgeIceServers } : {}),
                  authEntry: {
                    clientId: cloudHostSecret.deviceId,
                    steamId: cloudHostSecret.steamId,
                    secretKeyHex: cloudHostSecret.secretKeyHex,
                  },
                  discoverHost: async () => ({
                    hostname: cloudHostSecret.name,
                    address: 'cloud',
                    client_id: cloudHostSecret.hostClientId,
                    steamId: cloudHostSecret.steamId,
                  }),
                  startSteamSessionFn: (opts) => startSteamSession({
                    ...opts,
                    cmClient,
                    steamId: cloudHostSecret.steamId,
                    clientId: cloudHostSecret.deviceId,
                    secretKey: Buffer.from(cloudHostSecret.secretKeyHex, 'hex'),
                  }),
                  onClosed: () => {
                    room.onClientSignal = null;
                    cmClient.close();
                  },
                });
              }

              const pendingIce = [];
              let remoteSet = false;
              let answerSent = false;
              const outIce = [];
              bridge.pc.onIceCandidate.subscribe((cand) => {
                if (!cand) return;
                const j = typeof cand.toJSON === 'function' ? cand.toJSON() : cand;
                if (!answerSent) outIce.push(j);
                else emitToBrowser('ice', j);
              });

              const waitIceGatherFallback = (timeoutMs = 1000) => new Promise((resolve) => {
                if (bridge.pc.iceGatheringState === 'complete') {
                  resolve();
                  return;
                }
                let done = false;
                const finish = () => {
                  if (done) return;
                  done = true;
                  clearTimeout(timer);
                  resolve();
                };
                const timer = setTimeout(finish, timeoutMs);
                if (typeof timer.unref === 'function') timer.unref();
                bridge.pc.iceGatheringStateChange?.subscribe((st) => {
                  if (st === 'complete') finish();
                });
              });

              const handleSignal = async ({ type, payload }) => {
                if (type === 'offer' && payload) {
                  await bridge.pc.setRemoteDescription(new RTCSessionDescCtor(payload.sdp, payload.type));
                  remoteSet = true;
                  while (pendingIce.length > 0) {
                    await bridge.pc.addIceCandidate(new RTCIceCandidateCtor(pendingIce.shift())).catch(() => {});
                  }
                  const ans = await bridge.pc.createAnswer();
                  await bridge.pc.setLocalDescription(ans);
                  await waitIceGatherFallback(1000);
                  const local = bridge.pc.localDescription || ans;
                  emitToBrowser('answer', { type: local.type, sdp: local.sdp });
                  answerSent = true;
                  while (outIce.length > 0) emitToBrowser('ice', outIce.shift());
                } else if (type === 'ice' && payload?.candidate) {
                  if (!remoteSet) pendingIce.push(payload);
                  else await bridge.pc.addIceCandidate(new RTCIceCandidateCtor(payload)).catch(() => {});
                }
              };

              activeSignalHandler = handleSignal;
              while (preReadySignals.length > 0) {
                await handleSignal(preReadySignals.shift());
              }
            } catch (err) {
              console.error('[cloud-stream] error:', err?.stack || err?.message || err);
              const msg = { from: 'host', type: 'stream_error', payload: { error: err?.message || 'Bulut akış başlatılamadı' } };
              pushRoomSignal(room.queue, msg, maxRoomQueue);
              for (const r of room.client) sendSse(r, 'signal', msg);
            }
          })();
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
      const existingRoom = roomStreams.get(roomId);
      if (existingRoom?.ownerAccountId && role === 'client') {
        const account = accountFrom(req);
        if (!account || account.id !== existingRoom.ownerAccountId) {
          return sendJson(res, 403, { ok: false, error: 'Bu oda size ait değil' });
        }
      }
      if (existingRoom?.bridgeTokenHash && role === 'host') {
        const token = url.searchParams.get('bridgeToken') || '';
        if (!BRIDGE_TOKEN_RE.test(token) || hashBridgeToken(token) !== existingRoom.bridgeTokenHash) {
          return sendJson(res, 403, { ok: false, error: 'Köprü jetonu geçersiz' });
        }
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
        const existingRoom = roomStreams.get(roomId);
        if (existingRoom?.ownerAccountId && from !== 'host') {
          const account = accountFrom(req);
          if (!account || account.id !== existingRoom.ownerAccountId) {
            return sendJson(res, 403, { ok: false, error: 'Bu oda size ait değil' });
          }
        }
        if (existingRoom?.bridgeTokenHash && from === 'host') {
          const token = typeof b.bridgeToken === 'string' ? b.bridgeToken : '';
          if (!BRIDGE_TOKEN_RE.test(token) || hashBridgeToken(token) !== existingRoom.bridgeTokenHash) {
            return sendJson(res, 403, { ok: false, error: 'Köprü jetonu geçersiz' });
          }
        }
        const room = getRoom(roomId);
        const msg = { from, type, payload: b.payload };
        pushRoomSignal(room.queue, msg, maxRoomQueue);
        const target = from === 'host' ? room.client : room.host;
        for (const r of target) sendSse(r, 'signal', msg);
        if (from === 'client' && typeof room.onClientSignal === 'function') {
          room.onClientSignal({ type, payload: b.payload });
        }
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (p === '/api/ice' && req.method === 'GET') {
      const account = accountFrom(req);
      const userKey = sanitizeUserKey(url.searchParams.get('u'));
      const hostId = sanitizeId(url.searchParams.get('hostId'));
      if ((!account && !userKey) || !hostId) return sendJson(res, 200, { ok: true, iceServers: [], nat: null });
      const host = account
        ? [...hosts.values()].find((h) =>
            h.hostId === hostId && (h.ownerAccountId === account.id || (account.steamId && h.steamId && h.steamId === account.steamId)),
          )
        : hosts.get(`${userKey}:${hostId}`);
      if (!host && account) {
        const cloudHost = accounts.getPairedHostSecret(account.id, hostId);
        if (cloudHost) {
          if (!cloudNat && cloudNatPromise) await cloudNatPromise;
          return sendJson(res, 200, {
            ok: true,
            iceServers: cloudNat?.ice?.iceServers || [],
            nat: cloudNat?.ice?.nat || null,
          });
        }
      }
      if (!host || (userKey && host.userKey !== userKey && !account)) return sendJson(res, 200, { ok: true, iceServers: [], nat: null });
      return sendJson(res, 200, {
        ok: true,
        iceServers: host.ice?.iceServers || [],
        nat: host.ice?.nat || null,
      });
    }

    if (p === '/api/probe' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        const summary = {
          ts: Date.now(),
          ua: String(b.ua || req.headers['user-agent'] || '').slice(0, 200),
          dpr: Number(b.dpr) || 1,
          isSecureContext: Boolean(b.isSecureContext),
          hasWebRTC: Boolean(b.hasWebRTC),
          videoDecoder: b.videoDecoder || {},
          rtpCapabilities: Array.isArray(b.rtpCapabilities) ? b.rtpCapabilities.slice(0, 20) : [],
        };
        if (!globalThis.__slProbeReports) globalThis.__slProbeReports = [];
        globalThis.__slProbeReports.push(summary);
        if (globalThis.__slProbeReports.length > 25) globalThis.__slProbeReports.shift();
        return sendJson(res, 200, { ok: true, stored: globalThis.__slProbeReports.length });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (p === '/api/probe' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, reports: globalThis.__slProbeReports || [] });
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
      const isImmutable = (url.searchParams.has('v') || rel.startsWith('/vendor-steamlink/'))
        && rel !== '/index.html'
        && rel !== '/sw.js';
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': isImmutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      };
      if (ext === '.html') {
        headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
      }
      let body = data;
      if (COMPRESSIBLE_EXTS.has(ext) && data.length >= 256) {
        const ae = String(req.headers['accept-encoding'] || '');
        headers.Vary = 'Accept-Encoding';
        if (/\bbr\b/i.test(ae)) {
          body = await brotliAsync(data);
          headers['Content-Encoding'] = 'br';
        } else if (/\bgzip\b/i.test(ae)) {
          body = await gzipAsync(data);
          headers['Content-Encoding'] = 'gzip';
        }
      }
      res.writeHead(200, headers);
      return res.end(body);
    } catch {
      return res.writeHead(404).end('Not found');
    }
  });

  server.on('close', () => {
    clearInterval(cleanupTimer);
    if (cloudNat) {
      cloudNat.stop().catch(() => {});
      cloudNat = null;
    } else if (cloudNatPromise) {
      cloudNatPromise.then((n) => n?.stop?.()).catch(() => {});
    }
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
  const server = createServer({
    enableCloudTurn: process.env.STEAMLINK_DISABLE_TURN !== '1',
  });
  server.listen(PORT, () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : PORT;
    console.log(`SteamLink-Tesla Hostinger server listening on port ${actualPort}`);
    if (process.env.STEAMLINK_AUTO_EXTRACT !== '0') {
      const vendorDir = path.join(WEB_DIR, 'vendor-steamlink');
      ensureVendorAssets({ outDir: vendorDir })
        .then((manifest) => {
          if (manifest) {
            console.log(`[vendor-theme] Hazır (${manifest.counts.qrc} QRC, ${manifest.counts.svg} SVG, ${manifest.counts.fonts} font)`);
          }
        })
        .catch((err) => {
          console.warn('[vendor-theme] Otomatik tema indirme atlandı:', err?.message || err);
        });
    }
  });
}
