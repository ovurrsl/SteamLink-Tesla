import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { TurnServer, stunBindingRequest } from './turn-server.mjs';
import { buildIceConfig } from './ice-config.mjs';
import { MSG, attrValue, parseMessage, decodeXorAddress, ATTR } from './stun.mjs';

export async function queryStunPublicIp(host = 'stun.l.google.com', port = 19302, timeoutMs = 1500) {
  const sock = dgram.createSocket('udp4');
  const request = stunBindingRequest();
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        sock.close();
        reject(new Error('STUN zaman aşımı'));
      }, timeoutMs);
      sock.once('error', (err) => {
        clearTimeout(timer);
        try { sock.close(); } catch { /* ignore */ }
        reject(err);
      });
      sock.on('message', (msg) => {
        const parsed = parseMessage(msg);
        const xor = decodeXorAddress(attrValue(parsed, ATTR.XOR_MAPPED_ADDRESS));
        if (parsed?.type === MSG.BINDING_SUCCESS && xor?.ip) {
          clearTimeout(timer);
          sock.close();
          resolve(xor.ip);
        }
      });
      sock.send(request, port, host);
    });
  } catch (err) {
    try { sock.close(); } catch { /* ignore */ }
    throw err;
  }
}

export async function startNatServices(options = {}) {
  const username = options.username || `sl${crypto.randomBytes(4).toString('hex')}`;
  const password = options.password || crypto.randomBytes(12).toString('hex');
  let publicIp = options.publicIp || process.env.STEAMLINK_PUBLIC_IP || null;
  if (!publicIp && options.discoverPublicIp !== false) {
    try {
      publicIp = await queryStunPublicIp();
    } catch {
      publicIp = null;
    }
  }
  const relayIp = options.relayIp || (options.publicRelay && publicIp ? publicIp : '127.0.0.1');
  const turn = new TurnServer({
    username,
    password,
    udpPort: options.udpPort ?? 3478,
    tcpPort: options.tcpPort ?? 3479,
    relayIp,
  });
  let started = null;
  try {
    started = await turn.start();
  } catch (err) {
    if (options.udpPort || options.tcpPort) {
      const fallback = new TurnServer({ username, password, udpPort: 0, tcpPort: 0, relayIp });
      started = await fallback.start();
    } else {
      throw err;
    }
  }
  const active = started;
  const localIps = [];
  const ipv6 = [];
  const portMap = { ok: false, method: null, mappings: [], error: 'atlanadı' };
  const ice = buildIceConfig({
    publicIp,
    localIps,
    ipv6,
    turn: {
      udpPort: active.udpPort,
      tcpPort: active.tcpPort,
      username: active.username,
      password: active.password,
    },
    portMap,
  });
  return {
    turn: active,
    ice,
    portMap,
    publicIp,
    ipv6,
    localIps,
    async stop() { await active.stop(); },
  };
}
