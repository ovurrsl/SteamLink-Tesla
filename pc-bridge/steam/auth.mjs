// Pure Node.js Steam Remote Play 4-digit PIN pairing & local auth token persistence.

import dgram from 'node:dgram';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CKeyEscrow_Ticket,
  CMsgRemoteDeviceAuthorizationCancelRequest,
  CMsgRemoteDeviceAuthorizationConfirmed,
  CMsgRemoteDeviceAuthorizationRequest,
  CMsgRemoteDeviceAuthorizationResponse,
  ERemoteClientBroadcastMsg,
  ERemoteDeviceAuthorizationResult,
  decodeBroadcastPacket,
  decodeMessage,
  encodeBroadcastPacket,
  encodeMessage,
} from './proto.mjs';
import {
  completeAuthorizationKeyExchange,
  createAuthorizationKeyExchange,
  createDeviceToken,
  getSteamAuthPublicKey,
  rsaEncryptOAEP,
} from './crypto.mjs';
import { STEAM_DISCOVERY_PORT, generateClientId } from './discovery.mjs';

export const DEFAULT_AUTH_PATH = path.resolve(import.meta.dirname, '..', '.steam-auth.json');

const AUTH_RESULT_NAMES = Object.fromEntries(
  Object.entries(ERemoteDeviceAuthorizationResult).map(([k, v]) => [v, k]),
);

/**
 * Generate a 4-digit pairing PIN string ("0001".."9999").
 * @returns {string}
 */
export function generatePin() {
  const n = crypto.randomInt(1, 10000);
  return String(n).padStart(4, '0');
}

/**
 * Load auth store from disk. Returns an initialized empty store if file does not exist.
 * @param {string} [authFilePath]
 * @returns {Promise<{ clientId: string|null, deviceName: string, hosts: Record<string, object> }>}
 */
export async function loadAuthStore(authFilePath = DEFAULT_AUTH_PATH) {
  try {
    const raw = await fs.readFile(authFilePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      clientId: parsed.clientId ? String(parsed.clientId) : null,
      deviceName: typeof parsed.deviceName === 'string' && parsed.deviceName ? parsed.deviceName : 'SteamLink-Tesla',
      hosts: parsed.hosts && typeof parsed.hosts === 'object' ? parsed.hosts : {},
    };
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { clientId: null, deviceName: 'SteamLink-Tesla', hosts: {} };
    }
    throw err;
  }
}

/**
 * Persist auth store to disk (mode 0600 on POSIX).
 * @param {object} store
 * @param {string} [authFilePath]
 * @returns {Promise<void>}
 */
export async function saveAuthStore(store, authFilePath = DEFAULT_AUTH_PATH) {
  await fs.mkdir(path.dirname(authFilePath), { recursive: true });
  const payload = JSON.stringify(store, null, 2) + '\n';
  await fs.writeFile(authFilePath, payload, { encoding: 'utf8', mode: 0o600 });
}

/**
 * Return existing client identity from auth store or generate & persist a new one.
 * @param {string} [authFilePath]
 * @param {string} [deviceName='SteamLink-Tesla']
 * @returns {Promise<{ clientId: string, deviceName: string }>}
 */
export async function getOrCreateClientIdentity(
  authFilePath = DEFAULT_AUTH_PATH,
  deviceName = 'SteamLink-Tesla',
) {
  const store = await loadAuthStore(authFilePath);
  let dirty = false;
  if (!store.clientId) {
    store.clientId = generateClientId();
    dirty = true;
  }
  if (deviceName && store.deviceName !== deviceName) {
    store.deviceName = deviceName;
    dirty = true;
  }
  if (dirty) {
    await saveAuthStore(store, authFilePath);
  }
  return { clientId: store.clientId, deviceName: store.deviceName };
}

function findMatchingHostKey(store, hostOrClientId) {
  const hosts = store.hosts ?? {};
  const isHostObj = hostOrClientId && typeof hostOrClientId === 'object';
  const rawId = isHostObj ? hostOrClientId.client_id ?? hostOrClientId.clientId : hostOrClientId;
  const key = rawId !== undefined && rawId !== null ? String(rawId) : '';

  if (key && key in hosts) {
    return key;
  }

  if (isHostObj) {
    const targetSteamId = hostOrClientId.users?.[0]?.steamid
      ? String(hostOrClientId.users[0].steamid)
      : hostOrClientId.steamId
        ? String(hostOrClientId.steamId)
        : '';
    const targetHostname = hostOrClientId.hostname ? String(hostOrClientId.hostname).toLowerCase() : '';

    for (const [entryKey, entry] of Object.entries(hosts)) {
      if (targetSteamId && targetSteamId !== '0' && entry?.steamId && String(entry.steamId) === targetSteamId) {
        return entryKey;
      }
      if (targetHostname && entry?.hostname && String(entry.hostname).toLowerCase() === targetHostname) {
        return entryKey;
      }
    }
  }

  return null;
}

/**
 * Retrieve persisted credentials for a Steam host (by client_id, or fallback by steamId/hostname), if paired.
 * Returns `clientId` as our local bridge client_id and `hostClientId` as the paired host's client_id.
 * @param {string|bigint|number|object} hostOrClientId
 * @param {string} [authFilePath]
 * @returns {Promise<object|null>}
 */
export async function getHostAuth(hostOrClientId, authFilePath = DEFAULT_AUTH_PATH) {
  const store = await loadAuthStore(authFilePath);
  const matchedKey = findMatchingHostKey(store, hostOrClientId);
  if (!matchedKey) return null;
  const entry = store.hosts[matchedKey];
  if (!entry) return null;
  return {
    ...entry,
    hostClientId: String(entry.hostClientId ?? entry.clientId ?? matchedKey),
    clientId: String(store.clientId || entry.clientId),
  };
}

/**
 * Persist paired credentials for a Steam host.
 * @param {object} hostEntry
 * @param {string} [authFilePath]
 * @returns {Promise<object>}
 */
export async function saveHostAuth(hostEntry, authFilePath = DEFAULT_AUTH_PATH) {
  const store = await loadAuthStore(authFilePath);
  if (!store.clientId) {
    store.clientId = generateClientId();
  }
  const key = String(hostEntry.clientId);
  store.hosts[key] = {
    ...hostEntry,
    clientId: key,
    pairedAt: hostEntry.pairedAt ?? new Date().toISOString(),
  };
  await saveAuthStore(store, authFilePath);
  return store.hosts[key];
}

/**
 * Remove persisted credentials for a Steam host.
 * @param {string|bigint|number|object} hostOrClientId
 * @param {string} [authFilePath]
 * @returns {Promise<boolean>}
 */
export async function removeHostAuth(hostOrClientId, authFilePath = DEFAULT_AUTH_PATH) {
  const store = await loadAuthStore(authFilePath);
  const matchedKey = findMatchingHostKey(store, hostOrClientId);
  if (!matchedKey || !(matchedKey in store.hosts)) return false;
  delete store.hosts[matchedKey];
  await saveAuthStore(store, authFilePath);
  return true;
}

/**
 * Build a CMsgRemoteDeviceAuthorizationRequest UDP packet.
 */
export function buildAuthorizationRequestPacket({
  clientId,
  deviceName = 'SteamLink-Tesla',
  pin,
  tempSecret,
  kx,
  requestId,
  universe = 1,
}) {
  const ticketBytes = encodeMessage(CKeyEscrow_Ticket, {
    password: Buffer.from(String(pin), 'utf8'),
    identifier: String(clientId),
    payload: tempSecret,
    timestamp: Math.floor(Date.now() / 1000),
    usage: 0, // k_EKeyEscrowUsageStreamingDevice
    device_name: deviceName,
    device_model: 'SteamLink-Tesla',
    device_serial: String(clientId),
    device_provisioning_id: 0,
  });

  const pubKey = getSteamAuthPublicKey(universe);
  const encryptedRequest = rsaEncryptOAEP(ticketBytes, pubKey);
  const deviceToken = createDeviceToken(clientId, tempSecret);

  return encodeBroadcastPacket(
    {
      client_id: String(clientId),
      msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationRequest,
    },
    {
      device_token: deviceToken,
      device_name: deviceName,
      encrypted_request: encryptedRequest,
      auth_key: kx.maskedPublicKey,
      request_id: requestId >>> 0,
    },
    CMsgRemoteDeviceAuthorizationRequest,
  );
}

/**
 * Execute 4-digit PIN pairing against a discovered Steam host.
 *
 * Supports both modern Steam X25519 key-exchange responses (with `auth_key` +
 * `device_token` + `CMsgRemoteDeviceAuthorizationConfirmed`) and legacy/simple
 * `Success` responses without `auth_key`.
 *
 * @param {object} options
 * @param {object} options.host Discovered host object ({ client_id, hostname, address, discovery_port, euniverse })
 * @param {string} [options.pin] 4-digit PIN string (auto-generated if omitted)
 * @param {string|bigint|number} [options.clientId] Override client_id
 * @param {string} [options.deviceName='SteamLink-Tesla']
 * @param {string} [options.authFilePath] Path to .steam-auth.json
 * @param {number} [options.timeoutMs=30000]
 * @param {number} [options.retryIntervalMs=2000]
 * @param {(ev: { state: string, pin?: string, result?: number }) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{ ok: true, pin: string, clientId: string, hostClientId: string, steamId: string, secretKey: Buffer, deviceToken: Buffer }>}
 */
export async function pairDevice(options) {
  const {
    host,
    pin: providedPin,
    clientId: providedClientId,
    deviceName = 'SteamLink-Tesla',
    authFilePath = DEFAULT_AUTH_PATH,
    timeoutMs = 30000,
    retryIntervalMs = 2000,
    onProgress,
    signal,
  } = options ?? {};

  if (!host) throw new Error('pairDevice requires a host object');
  const pin = providedPin !== undefined && providedPin !== null ? String(providedPin) : generatePin();
  if (!/^\d{4}$/.test(pin)) {
    throw new Error('Pairing PIN must be a 4-digit numeric string');
  }

  const identity = providedClientId
    ? { clientId: String(providedClientId), deviceName }
    : await getOrCreateClientIdentity(authFilePath, deviceName);
  const clientId = identity.clientId;

  // Official Steam requires secret[0] !== 0
  let tempSecret;
  do {
    tempSecret = crypto.randomBytes(32);
  } while (tempSecret[0] === 0);

  const kx = createAuthorizationKeyExchange(pin);
  const requestId = crypto.randomBytes(4).readUInt32BE(0) || 1;
  const targetHost = host.address ?? '127.0.0.1';
  const targetPort = host.discovery_port ?? host.port ?? STEAM_DISCOVERY_PORT;

  const reqPacket = buildAuthorizationRequestPacket({
    clientId,
    deviceName: identity.deviceName,
    pin,
    tempSecret,
    kx,
    requestId,
    universe: host.euniverse ?? 1,
  });

  onProgress?.({ state: 'pin_generated', pin });

  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    let retryTimer = null;
    let timeoutTimer = null;

    const stopTimers = () => {
      if (retryTimer) {
        clearInterval(retryTimer);
        retryTimer = null;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };

    const closeSocket = () => {
      try {
        sock.close();
      } catch {
        // Ignore
      }
    };

    const cleanup = () => {
      stopTimers();
      closeSocket();
    };

    const sendAndFlush = (pktBuf, port = targetPort, addr = targetHost) =>
      new Promise((res) => {
        let done = false;
        const finishSend = () => {
          if (done) return;
          done = true;
          res();
        };
        const fallback = setTimeout(finishSend, 50);
        if (typeof fallback.unref === 'function') fallback.unref();
        try {
          sock.send(pktBuf, port, addr, () => {
            clearTimeout(fallback);
            finishSend();
          });
        } catch {
          clearTimeout(fallback);
          finishSend();
        }
      });

    const fail = async (err, sendCancelPkt = false) => {
      if (settled) return;
      settled = true;
      stopTimers();
      if (sendCancelPkt) {
        try {
          const cancelPkt = encodeBroadcastPacket(
            {
              client_id: clientId,
              msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationCancelRequest,
            },
            {},
            CMsgRemoteDeviceAuthorizationCancelRequest,
          );
          await sendAndFlush(cancelPkt, targetPort, targetHost);
        } catch {
          // Ignore
        }
      }
      closeSocket();
      reject(err);
    };

    const onAbort = () => {
      const err = new Error('Pairing aborted');
      err.name = 'AbortError';
      fail(err, true);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    sock.on('error', (err) => fail(err, false));

    sock.on('message', async (raw, rinfo) => {
      if (settled) return;
      let pkt;
      try {
        pkt = decodeBroadcastPacket(raw);
      } catch {
        return;
      }
      if (!pkt) return;
      if (pkt.msgType !== ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse) {
        return;
      }
      if (host.client_id && pkt.header.client_id && String(pkt.header.client_id) !== String(host.client_id)) {
        return;
      }

      let resp;
      try {
        resp = decodeMessage(CMsgRemoteDeviceAuthorizationResponse, pkt.payload);
      } catch {
        return;
      }

      const result = resp.result ?? ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationFailed;
      if (result === ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationInProgress) {
        onProgress?.({ state: 'in_progress', result });
        return;
      }

      if (result !== ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess) {
        const name = AUTH_RESULT_NAMES[result] ?? `Result(${result})`;
        const err = new Error(`Steam authorization failed: ${name}`);
        err.authResult = result;
        fail(err, false);
        return;
      }

      let secretKey = tempSecret;
      if (resp.auth_key && resp.auth_key.length > 0) {
        const derived = completeAuthorizationKeyExchange(
          kx,
          resp.auth_key,
          resp.device_token,
          clientId,
        );
        const confirmResult = derived
          ? ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess
          : ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationDenied;

        settled = true;
        stopTimers();

        try {
          const confirmPkt = encodeBroadcastPacket(
            {
              client_id: clientId,
              msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationConfirmed,
            },
            { result: confirmResult },
            CMsgRemoteDeviceAuthorizationConfirmed,
          );
          await sendAndFlush(confirmPkt, rinfo.port || targetPort, rinfo.address || targetHost);
        } catch {
          // Ignore send failure on confirm
        }

        if (!derived) {
          closeSocket();
          const err = new Error('Steam authorization key exchange verification failed');
          err.authResult = ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationDenied;
          reject(err);
          return;
        }
        secretKey = derived;
      } else {
        settled = true;
      }

      cleanup();

      const hostClientId = String(host.client_id ?? pkt.header.client_id ?? '0');
      const steamId = String(resp.steamid ?? '0');
      const deviceToken = createDeviceToken(clientId, secretKey);

      try {
        await saveHostAuth(
          {
            clientId: hostClientId,
            hostname: host.hostname ?? '',
            steamId,
            secretKeyHex: secretKey.toString('hex'),
            deviceTokenHex: deviceToken.toString('hex'),
          },
          authFilePath,
        );
        resolve({
          ok: true,
          pin,
          clientId,
          hostClientId,
          steamId,
          secretKey,
          deviceToken,
        });
      } catch (saveErr) {
        reject(saveErr);
      }
    });

    sock.bind(0, () => {
      try {
        sock.send(reqPacket, targetPort, targetHost);
      } catch (err) {
        fail(err, false);
        return;
      }
      retryTimer = setInterval(() => {
        if (settled) return;
        try {
          sock.send(reqPacket, targetPort, targetHost);
        } catch {
          // Ignore transient send errors during retry
        }
      }, retryIntervalMs);
      if (typeof retryTimer.unref === 'function') retryTimer.unref();
    });

    timeoutTimer = setTimeout(() => {
      const err = new Error(`Steam authorization timed out after ${timeoutMs}ms`);
      err.authResult = ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationTimedOut;
      fail(err, true);
    }, timeoutMs);
    if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
  });
}
