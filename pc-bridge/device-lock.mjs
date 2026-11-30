import crypto from 'node:crypto';
import fs from 'node:fs';

const DEVICE_KEY_RE = /^[a-zA-Z0-9_-]{6,80}$/;

export function sanitizeDeviceKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return DEVICE_KEY_RE.test(trimmed) ? trimmed : null;
}

/**
 * Yeni tarayıcı bir kez PC'de görünen PIN ile onaylanır.
 * Onaysız cihazın offer'ı yanıtlanmaz ve girdisi köprüde düşer.
 */
export function createDeviceLock(options = {}) {
  const ttlMs = options.ttlMs ?? 5 * 60 * 1000;
  const filePath = options.filePath || null;
  const devices = new Map();
  let challenge = null;

  if (filePath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.devices) {
        for (const [key, row] of Object.entries(parsed.devices)) {
          if (sanitizeDeviceKey(key)) devices.set(key, row);
        }
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
  }

  function persist() {
    if (!filePath) return;
    const devicesObj = {};
    for (const [key, row] of devices) devicesObj[key] = row;
    fs.mkdirSync(filePath.includes('/') || filePath.includes('\\') ? requireDir(filePath) : '.', { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ devices: devicesObj }, null, 2), { mode: 0o600 });
  }

  return {
    isApproved(deviceKey) {
      const key = sanitizeDeviceKey(deviceKey);
      return Boolean(key && devices.has(key));
    },

    begin(deviceKey, now = Date.now()) {
      const key = sanitizeDeviceKey(deviceKey);
      if (!key) return null;
      if (devices.has(key)) return null;
      const pin = String(crypto.randomInt(0, 10000)).padStart(4, '0');
      challenge = { deviceKey: key, pin, expires: now + ttlMs };
      return pin;
    },

    peek(now = Date.now()) {
      if (!challenge || now > challenge.expires) return null;
      return { deviceKey: challenge.deviceKey, pin: challenge.pin, expires: challenge.expires };
    },

    submit(deviceKey, pin, now = Date.now()) {
      const key = sanitizeDeviceKey(deviceKey);
      if (!key || !challenge || challenge.deviceKey !== key) return false;
      if (now > challenge.expires) {
        challenge = null;
        return false;
      }
      if (String(pin ?? '').trim() !== challenge.pin) return false;
      devices.set(key, { approvedAt: now });
      challenge = null;
      try {
        persist();
      } catch {
        // Onay bellekte kalsın; disk hatası yayını kesmesin.
      }
      return true;
    },

    forget(deviceKey) {
      const key = sanitizeDeviceKey(deviceKey);
      if (!key) return false;
      const removed = devices.delete(key);
      if (removed) {
        try { persist(); } catch { /* ignore */ }
      }
      return removed;
    },
  };
}

function requireDir(filePath) {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx > 0 ? filePath.slice(0, idx) : '.';
}
