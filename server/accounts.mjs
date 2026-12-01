import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;
export const BRIDGE_TOKEN_RE = /^[a-f0-9]{64}$/;
export const CLAIM_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

const CLAIM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function hashBridgeToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function randomBridgeToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function randomClaimCode() {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i += 1) code += CLAIM_ALPHABET[bytes[i] % CLAIM_ALPHABET.length];
  return code;
}

export function hashPassword(password, salt = crypto.randomBytes(16)) {
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

export function checkPassword(password, saltHex, hashHex) {
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const expected = Buffer.from(hashHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function loadOrCreateMasterKey(storePath, providedKey) {
  if (providedKey) {
    return crypto.createHash('sha256').update(String(providedKey)).digest();
  }
  if (!storePath) return crypto.randomBytes(32);
  const keyPath = `${storePath}.key`;
  try {
    const hex = fs.readFileSync(keyPath, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  } catch {}
  const key = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600 });
  return key;
}

function encryptSecret(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(packed, key) {
  const parts = String(packed || '').split(':');
  if (parts.length !== 3) return null;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[0], 'hex'));
  decipher.setAuthTag(Buffer.from(parts[1], 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(parts[2], 'hex')), decipher.final()]).toString('utf8');
}

export function createAccountBook(opts = {}) {
  const storePath = opts.storePath || null;
  const masterKey = loadOrCreateMasterKey(storePath, opts.masterKey || process.env.STORE_MASTER_KEY);
  const accounts = new Map();
  const sessions = new Map();
  const pairedHosts = new Map(); // accountId -> Map<hostId, record>
  let seq = 0;

  if (storePath) {
    try {
      const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      seq = Number(raw.seq || 0);
      for (const [k, v] of raw.accounts || []) accounts.set(k, v);
      for (const [k, v] of raw.sessions || []) sessions.set(k, v);
      for (const [acctId, list] of raw.pairedHosts || []) {
        pairedHosts.set(acctId, new Map(list));
      }
    } catch {}
  }

  const persist = () => {
    if (!storePath) return;
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true, mode: 0o700 });
      const data = JSON.stringify({
        seq,
        accounts: [...accounts.entries()],
        sessions: [...sessions.entries()],
        pairedHosts: [...pairedHosts.entries()].map(([k, m]) => [k, [...m.entries()]]),
      });
      const tmp = `${storePath}.tmp`;
      fs.writeFileSync(tmp, data, { mode: 0o600 });
      fs.renameSync(tmp, storePath);
    } catch {}
  };

  return {
    register(username, password) {
      const name = String(username || '').trim();
      if (!USERNAME_RE.test(name)) return { ok: false, status: 400, error: 'Geçersiz kullanıcı adı' };
      if (typeof password !== 'string' || password.length < 8) return { ok: false, status: 400, error: 'Parola en az 8 karakter' };
      const key = name.toLowerCase();
      if (accounts.has(key)) return { ok: false, status: 409, error: 'Bu ad alınmış' };
      seq += 1;
      const record = { id: `acct-${seq}`, username: name, ...hashPassword(password) };
      accounts.set(key, record);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, record.id);
      persist();
      return { ok: true, status: 200, token, accountId: record.id, username: name };
    },

    login(username, password) {
      const name = String(username || '').trim().toLowerCase();
      const record = accounts.get(name);
      if (!record || !checkPassword(password || '', record.salt, record.hash)) {
        return { ok: false, status: 401, error: 'Ad veya parola yanlış' };
      }
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, record.id);
      persist();
      return { ok: true, status: 200, token, accountId: record.id, username: record.username };
    },

    createAnonSession() {
      seq += 1;
      const record = { id: `anon-${seq}`, username: `Tesla_${seq}`, steamId: null, anon: true };
      accounts.set(`anon:${record.id}`, record);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, record.id);
      persist();
      return { ok: true, status: 200, token, accountId: record.id, username: record.username };
    },

    loginWithSteam(steamId) {
      const sid = String(steamId || '').trim();
      if (!/^7656119\d{10}$/.test(sid)) {
        return { ok: false, status: 400, error: 'Geçersiz Steam ID' };
      }
      const key = `steam:${sid}`;
      let record = accounts.get(key);
      if (!record) {
        seq += 1;
        record = { id: `acct-${seq}`, username: `Steam_${sid.slice(-6)}`, steamId: sid };
        accounts.set(key, record);
      }
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, record.id);
      persist();
      return { ok: true, status: 200, token, accountId: record.id, username: record.username, steamId: sid };
    },

    logoutToken(token) {
      if (typeof token === 'string' && sessions.delete(token)) {
        persist();
      }
    },

    addPairedHost(accountId, { hostId, name, steamId, hostClientId, deviceId, secretKeyHex }) {
      if (!accountId || !hostId || !secretKeyHex) return null;
      let map = pairedHosts.get(accountId);
      if (!map) {
        map = new Map();
        pairedHosts.set(accountId, map);
      }
      const entry = {
        hostId: String(hostId),
        name: String(name || 'Ev PC'),
        steamId: String(steamId || ''),
        hostClientId: String(hostClientId || ''),
        deviceId: String(deviceId || ''),
        secretEnc: encryptSecret(secretKeyHex, masterKey),
        pairedAt: Date.now(),
      };
      map.set(entry.hostId, entry);
      persist();
      return { hostId: entry.hostId, name: entry.name, steamId: entry.steamId };
    },

    getPairedHosts(accountId) {
      const map = pairedHosts.get(accountId);
      if (!map) return [];
      return [...map.values()].map((h) => ({
        hostId: h.hostId,
        name: h.name,
        steamId: h.steamId,
        hostClientId: h.hostClientId,
        deviceId: h.deviceId,
        cloud: true,
        steamFound: true,
        lastSeen: Date.now(),
      }));
    },

    getPairedHostSecret(accountId, hostId) {
      const h = pairedHosts.get(accountId)?.get(String(hostId));
      if (!h) return null;
      const secretKeyHex = decryptSecret(h.secretEnc, masterKey);
      if (!secretKeyHex) return null;
      return {
        hostId: h.hostId,
        name: h.name,
        steamId: h.steamId,
        hostClientId: h.hostClientId,
        deviceId: h.deviceId,
        secretKeyHex,
      };
    },

    accountForToken(token) {
      if (typeof token !== 'string' || !BRIDGE_TOKEN_RE.test(token)) return null;
      const id = sessions.get(token);
      if (!id) return null;
      for (const record of accounts.values()) {
        if (record.id === id) return { id: record.id, username: record.username, steamId: record.steamId || null, anon: Boolean(record.anon) };
      }
      return null;
    },
  };
}

export function readCookie(req, name) {
  const raw = req.headers?.cookie || '';
  for (const part of String(raw).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export function readBearer(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  const match = /^Bearer\s+([a-f0-9]{64})$/i.exec(String(header).trim());
  return match ? match[1].toLowerCase() : null;
}

export function loadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}
