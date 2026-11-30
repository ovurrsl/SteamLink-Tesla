// Pure Node.js Steam Remote Play UDP 27036 host discovery.

import dgram from 'node:dgram';
import crypto from 'node:crypto';
import {
  CMsgRemoteClientBroadcastDiscovery,
  CMsgRemoteClientBroadcastStatus,
  ERemoteClientBroadcastMsg,
  decodeBroadcastPacket,
  decodeMessage,
  encodeBroadcastPacket,
} from './proto.mjs';

export const STEAM_DISCOVERY_PORT = 27036;

/**
 * Generate a non-zero random 64-bit Steam discovery client_id as a decimal string.
 * @returns {string}
 */
export function generateClientId() {
  let id = 0n;
  while (id === 0n) {
    id = crypto.randomBytes(8).readBigUInt64LE(0);
  }
  return id.toString();
}

/**
 * Parse a raw Steam discovery datagram into normalized host info if it is a Status packet.
 * @param {Buffer|Uint8Array} raw
 * @param {{ address?: string, port?: number }} [rinfo]
 * @returns {object|null}
 */
export function parseDiscoveryStatus(raw, rinfo = {}) {
  const pkt = decodeBroadcastPacket(raw);
  if (!pkt) return null;
  if (pkt.msgType !== ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgStatus) {
    return null;
  }
  const status = decodeMessage(CMsgRemoteClientBroadcastStatus, pkt.payload);
  return {
    client_id: pkt.header.client_id ?? '0',
    instance_id: pkt.header.instance_id ?? '0',
    hostname: status.hostname ?? '',
    connect_port: status.connect_port ?? 27036,
    enabled_services: status.enabled_services ?? 0,
    supported_services: status.supported_services ?? 0,
    euniverse: status.euniverse ?? 1,
    ostype: status.ostype ?? 0,
    is64bit: Boolean(status.is64bit),
    screen_locked: Boolean(status.screen_locked),
    games_running: Boolean(status.games_running),
    remoteplay_active: Boolean(status.remoteplay_active),
    ip_addresses: status.ip_addresses ?? [],
    public_ip_address: status.public_ip_address ?? '',
    users: (status.users ?? []).map((u) => ({
      steamid: u.steamid ?? '0',
      auth_key_id: u.auth_key_id ?? 0,
    })),
    steam_version: status.steam_version ?? '0',
    address: rinfo.address ?? '127.0.0.1',
    discovery_port: rinfo.port ?? STEAM_DISCOVERY_PORT,
  };
}

/**
 * Discover Steam hosts via UDP discovery packet (magic 0xFFFFFFFF214C5FA0).
 *
 * @param {object} [options]
 * @param {string} [options.host='127.0.0.1'] Target IP/broadcast address
 * @param {number} [options.port=27036] Target UDP discovery port
 * @param {number} [options.timeoutMs=1500] Wait window in milliseconds
 * @param {string|bigint|number} [options.clientId] Optional client_id to advertise
 * @param {string|bigint|number} [options.instanceId=0] Optional instance_id
 * @param {number} [options.seqNum=1] Discovery sequence number
 * @param {boolean} [options.broadcast=false] Enable SO_BROADCAST on socket
 * @param {number} [options.maxHosts=0] Stop early once this many unique hosts reply (0 = wait full timeout)
 * @returns {Promise<Array<object>>}
 */
export function discoverSteamHosts(options = {}) {
  const {
    host = '127.0.0.1',
    port = STEAM_DISCOVERY_PORT,
    timeoutMs = 1500,
    clientId = generateClientId(),
    instanceId = 0,
    seqNum = 1,
    broadcast = false,
    maxHosts = 0,
  } = options;

  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const hostsById = new Map();
    let settled = false;
    let timer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        sock.close();
      } catch {
        // Ignore socket close races
      }
      resolve(Array.from(hostsById.values()));
    };

    const packet = encodeBroadcastPacket(
      {
        client_id: String(clientId),
        msg_type: ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgDiscovery,
        instance_id: String(instanceId),
      },
      { seq_num: seqNum },
      CMsgRemoteClientBroadcastDiscovery,
    );

    sock.on('message', (msg, rinfo) => {
      try {
        const info = parseDiscoveryStatus(msg, rinfo);
        if (!info) return;
        // Ignore echoes of our own client_id if any
        if (String(info.client_id) === String(clientId)) return;
        hostsById.set(String(info.client_id), info);
        if (maxHosts > 0 && hostsById.size >= maxHosts) {
          finish();
        }
      } catch {
        // Ignore malformed datagrams
      }
    });

    sock.on('error', () => finish());

    sock.bind(0, () => {
      try {
        if (broadcast) sock.setBroadcast(true);
        sock.send(packet, port, host);
      } catch {
        finish();
      }
    });

    timer = setTimeout(finish, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

/**
 * Discover a single Steam host on 127.0.0.1:27036 (or custom host/port), resolving
 * immediately upon the first valid Status reply or null after timeoutMs.
 *
 * @param {object} [options]
 * @returns {Promise<object|null>}
 */
export async function discoverLocalSteam(options = {}) {
  const hosts = await discoverSteamHosts({
    host: '127.0.0.1',
    port: STEAM_DISCOVERY_PORT,
    timeoutMs: 1200,
    ...options,
    maxHosts: 1,
  });
  return hosts[0] ?? null;
}

/**
 * Convenience boolean probe for local Steam on 127.0.0.1:27036.
 * @param {object} [options]
 * @returns {Promise<boolean>}
 */
export async function probeLocalSteam(options = {}) {
  const host = await discoverLocalSteam(options);
  return host !== null;
}
