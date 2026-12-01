import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import {
  CCMRemoteClient_ClientMessage,
  CCMRemoteClient_ServerMessage,
  CKeyEscrow_Ticket,
  CMsgRemoteClientBroadcastHeader,
  CMsgRemoteDeviceAuthorizationConfirmed,
  CMsgRemoteDeviceAuthorizationRequest,
  CMsgRemoteDeviceAuthorizationResponse,
  CMsgRemoteDeviceStreamTransportSignal,
  CTransportSignalMsg,
  ERemoteClientBroadcastMsg,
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

const FALLBACK_CM_ENDPOINTS = [
  'ext1-fra1.steamserver.net:27019',
  'ext2-fra1.steamserver.net:27019',
  'ext1-ams1.steamserver.net:27019',
];

let cachedSdrConfig = { text: '', fetchedAt: 0 };

export async function fetchCmWebSocketEndpoints() {
  try {
    const res = await fetch(
      'https://api.steampowered.com/ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets',
      { signal: AbortSignal.timeout(5000) },
    );
    if (res.ok) {
      const data = await res.json();
      const list = (data?.response?.serverlist || [])
        .map((s) => s?.endpoint)
        .filter((e) => typeof e === 'string' && e.length > 0);
      if (list.length > 0) return list;
    }
  } catch {}
  return FALLBACK_CM_ENDPOINTS;
}

export async function fetchSdrConfig() {
  if (cachedSdrConfig.text && Date.now() - cachedSdrConfig.fetchedAt < 3600_000) {
    return cachedSdrConfig.text;
  }
  try {
    const res = await fetch('https://api.steampowered.com/ISteamApps/GetSDRConfig/v1?appid=353380', {
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const text = await res.text();
      if (text && text.includes('certs')) {
        cachedSdrConfig = { text, fetchedAt: Date.now() };
        return text;
      }
    }
  } catch {}
  return cachedSdrConfig.text || '';
}

export class CmRemotePlayClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.endpoints = options.endpoints || null;
    this.ws = null;
    this.sessionId = null;
    this.universe = 1;
    this.closed = false;
    this._pendingConnect = null;
    this._pendingStartPairing = null;
    this._pendingSetPairing = null;
  }

  async connect() {
    if (this.sessionId) return { sessionId: this.sessionId, universe: this.universe };
    const endpoints = this.endpoints || (await fetchCmWebSocketEndpoints());
    let lastErr = null;
    for (const ep of endpoints.slice(0, 5)) {
      try {
        return await this._connectEndpoint(ep);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Steam CM /remoteplay/ bağlantısı kurulamadı');
  }

  _connectEndpoint(endpoint) {
    return new Promise((resolve, reject) => {
      const url = endpoint.startsWith('ws') ? endpoint : `wss://${endpoint}/remoteplay/`;
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error(`CM timeout: ${endpoint}`));
      }, 7000);

      ws.addEventListener('open', () => {
        this.ws = ws;
        this._pendingConnect = {
          resolve: (info) => { clearTimeout(timer); resolve(info); },
          reject: (err) => { clearTimeout(timer); reject(err); },
        };
        this._sendEnvelope({ create_session_request: {} });
      });

      ws.addEventListener('message', (ev) => {
        const buf = Buffer.from(ev.data);
        this._handleServerFrame(buf);
      });

      ws.addEventListener('error', () => {
        clearTimeout(timer);
        if (this._pendingConnect) {
          const p = this._pendingConnect;
          this._pendingConnect = null;
          p.reject(new Error(`CM WebSocket error: ${endpoint}`));
        }
      });

      ws.addEventListener('close', () => {
        clearTimeout(timer);
        if (this.ws === ws) this.ws = null;
        this.sessionId = null;
        if (this._pendingConnect) {
          const p = this._pendingConnect;
          this._pendingConnect = null;
          p.reject(new Error(`CM closed before session: ${endpoint}`));
        }
        this.emit('close');
      });
    });
  }

  _sendEnvelope(obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('CM WebSocket not open');
    }
    const bytes = encodeMessage(CCMRemoteClient_ClientMessage, obj);
    this.ws.send(bytes);
  }

  _handleServerFrame(buf) {
    let msg;
    try {
      msg = decodeMessage(CCMRemoteClient_ServerMessage, buf);
    } catch {
      return;
    }
    const result = msg.result ?? 0;

    if (msg.create_session_response) {
      const p = this._pendingConnect;
      this._pendingConnect = null;
      if (result !== 1 || !msg.create_session_response.session_id) {
        p?.reject(new Error(`CreateSession failed: result=${result}`));
        return;
      }
      this.sessionId = String(msg.create_session_response.session_id);
      this.universe = Number(msg.create_session_response.euniverse || 1);
      p?.resolve({ sessionId: this.sessionId, universe: this.universe });
      return;
    }

    if (msg.start_pairing_response) {
      const p = this._pendingStartPairing;
      this._pendingStartPairing = null;
      if (result !== 1) {
        p?.reject(new Error(`StartPairing failed: result=${result}`));
        return;
      }
      const pinNum = Number(msg.start_pairing_response.pin || 0);
      const pin = String(pinNum).padStart(4, '0');
      p?.resolve({ pin });
      return;
    }

    if (msg.set_pairing_info_response) {
      const p = this._pendingSetPairing;
      this._pendingSetPairing = null;
      if (result !== 1) p?.reject(new Error(`SetPairingInfo failed: result=${result}`));
      else p?.resolve({ ok: true });
      return;
    }

    const payloads = msg.remote_packet?.payload;
    if (Array.isArray(payloads) && payloads.length > 0) {
      for (const item of payloads) {
        if (!item || !item.length) continue;
        const raw = Buffer.from(item);
        console.log(`[cm] reply_packet len=${raw.length} head=${raw.subarray(0, 16).toString('hex')}`);
        const pkt = decodeBroadcastPacket(raw);
        if (pkt) {
          console.log(`[cm] broadcast msg_type=${pkt.header?.msg_type} client_id=${pkt.header?.client_id}`);
          this.emit('remotePacket', {
            raw,
            header: pkt.header,
            body: pkt.payload,
            msgType: pkt.header?.msg_type,
            srcClientId: pkt.header?.client_id ? String(pkt.header.client_id) : null,
          });
          continue;
        }
        try {
          const resp = decodeMessage(CMsgRemoteDeviceAuthorizationResponse, raw);
          if (resp && (resp.result !== undefined || resp.steamid || resp.auth_key?.length)) {
            console.log(`[cm] raw auth_response result=${resp.result} steamid=${resp.steamid}`);
            this.emit('remotePacket', {
              raw,
              header: { msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse },
              body: raw,
              msgType: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse,
              srcClientId: null,
            });
          }
        } catch {}
      }
    }

    if (msg.notify_offline) {
      this.emit('offline', {
        steamId: msg.notify_offline.steamid ? String(msg.notify_offline.steamid) : null,
        clientId: msg.notify_offline.client_id ? String(msg.notify_offline.client_id) : null,
      });
    }
  }

  async startPairing() {
    if (!this.sessionId) await this.connect();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pendingStartPairing = null;
        reject(new Error('StartPairing timed out'));
      }, 8000);
      this._pendingStartPairing = {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      this._sendEnvelope({ start_pairing_request: { session_id: this.sessionId } });
    });
  }

  async publishAndAwaitPairing({ deviceId, pin, deviceName = 'SteamLink-Tesla', timeoutMs = 120_000 }) {
    if (!this.sessionId) await this.connect();
    let tempSecret;
    do {
      tempSecret = crypto.randomBytes(32);
    } while (tempSecret[0] === 0);
    const requestId = crypto.randomBytes(4).readUInt32BE(0) || 1;
    const kx = createAuthorizationKeyExchange(pin);
    const ticket = encodeMessage(CKeyEscrow_Ticket, {
      password: Buffer.from(String(pin), 'utf8'),
      identifier: String(deviceId),
      payload: tempSecret,
      timestamp: Math.floor(Date.now() / 1000),
      usage: 0,
      device_name: deviceName,
      device_model: 'SteamLink-Tesla',
      device_serial: String(deviceId),
      device_provisioning_id: 0,
    });
    const encryptedRequest = rsaEncryptOAEP(ticket, getSteamAuthPublicKey(this.universe));
    const reqBytes = encodeMessage(CMsgRemoteDeviceAuthorizationRequest, {
      device_token: createDeviceToken(deviceId, tempSecret),
      device_name: deviceName,
      encrypted_request: encryptedRequest,
      auth_key: kx.maskedPublicKey,
      request_id: requestId >>> 0,
    });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pendingSetPairing = null;
        reject(new Error('SetPairingInfo timed out'));
      }, 8000);
      this._pendingSetPairing = {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      this._sendEnvelope({
        set_pairing_info_request: {
          session_id: this.sessionId,
          device_id: String(deviceId),
          request: reqBytes,
        },
      });
    });

    console.log(`[cm-pair] SetPairingInfo OK (pin=${pin}, deviceId=${deviceId}), waiting for host response...`);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off('remotePacket', onPkt);
        reject(new Error('Steam PIN onayı zaman aşımına uğradı'));
      }, timeoutMs);

      const onPkt = ({ header, body, srcClientId }) => {
        if (header?.msg_type !== ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse) return;
        let resp;
        try {
          resp = decodeMessage(CMsgRemoteDeviceAuthorizationResponse, body);
        } catch {
          return;
        }
        console.log(`[cm-pair] auth_response result=${resp.result} steamid=${resp.steamid} authKeyLen=${resp.auth_key?.length || 0} tokenLen=${resp.device_token?.length || 0}`);
        clearTimeout(timer);
        this.off('remotePacket', onPkt);
        if (resp.result !== 0) {
          reject(new Error(`Eşleştirme reddedildi (result=${resp.result})`));
          return;
        }
        let secretKey = null;
        if (resp.auth_key?.length) {
          secretKey = completeAuthorizationKeyExchange(
            kx,
            Buffer.from(resp.auth_key),
            Buffer.from(resp.device_token || []),
            deviceId,
          );
        } else {
          secretKey = tempSecret;
        }
        if (!secretKey) {
          console.error(`[cm-pair] X25519 key exchange verification failed for deviceId=${deviceId}`);
          reject(new Error('Steam X25519 anahtar doğrulaması başarısız'));
          return;
        }
        const steamId = String(resp.steamid || '');
        if (steamId) {
          this.sendBroadcastPacket(
            steamId,
            { client_id: String(deviceId), msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationConfirmed },
            { result: 0 },
            CMsgRemoteDeviceAuthorizationConfirmed,
          );
        }
        resolve({
          steamId,
          hostClientId: srcClientId || String(header.client_id || ''),
          secretKeyHex: secretKey.toString('hex'),
          deviceId: String(deviceId),
        });
      };
      this.on('remotePacket', onPkt);
    });
  }

  registerStatusUpdate({ steamId, deviceId }) {
    if (!this.sessionId || !steamId || !deviceId) return false;
    this._sendEnvelope({
      register_status_update: {
        session_id: this.sessionId,
        steamid: String(steamId),
        device_id: String(deviceId),
        disable_polling: true,
      },
    });
    return true;
  }

  sendBroadcastPacket(steamId, headerObj, bodyObj = null, BodyType = null) {
    const packet = encodeBroadcastPacket(headerObj, bodyObj, BodyType);
    this._sendEnvelope({
      remote_packet: {
        session_id: this.sessionId,
        steamid: String(steamId),
        payload: packet,
      },
    });
  }

  close() {
    this.closed = true;
    try { this.ws?.close(); } catch {}
    this.ws = null;
    this.sessionId = null;
  }
}

export class GnsSdrTransport extends EventEmitter {
  constructor({
    binPath = process.env.GNS_SDR_TUNNEL_BIN || '/opt/steamlink-tesla/bin/gns-sdr-tunnel',
    certBase64 = '',
    sdrConfigJson = '',
    cmClient,
    steamId,
    clientId,
    streamSessionKey,
  }) {
    super();
    this.binPath = binPath;
    this.certBase64 = certBase64;
    this.sdrConfigJson = sdrConfigJson;
    this.cmClient = cmClient;
    this.steamId = String(steamId);
    this.clientId = String(clientId);
    this.streamSessionKey = Buffer.from(streamSessionKey);
    this.proc = null;
    this._rxBuf = Buffer.alloc(0);
    this._closed = false;

    this._onRemotePacket = ({ header, body }) => {
      if (header?.msg_type !== ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamTransportSignal) return;
      try {
        const wrapper = decodeMessage(CMsgRemoteDeviceStreamTransportSignal, body);
        const payload = Buffer.from(wrapper.payload || []);
        const expectedMac = crypto.createHmac('sha256', this.streamSessionKey).update(payload).digest();
        if (wrapper.token?.length && !crypto.timingSafeEqual(Buffer.from(wrapper.token), expectedMac)) {
          return;
        }
        const sig = decodeMessage(CTransportSignalMsg, payload);
        for (const sdrBlob of sig.sdr || []) {
          this._writeFrame(0x02, Buffer.from(sdrBlob));
        }
      } catch {}
    };
  }

  start() {
    this.cmClient.on('remotePacket', this._onRemotePacket);
    const proc = spawn(this.binPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;

    const certBytes = this.certBase64 ? Buffer.from(this.certBase64, 'base64') : Buffer.alloc(0);
    const sdrBytes = Buffer.from(this.sdrConfigJson || '', 'utf8');
    const initPayload = Buffer.allocUnsafe(4 + certBytes.length + sdrBytes.length);
    initPayload.writeUInt32LE(certBytes.length, 0);
    certBytes.copy(initPayload, 4);
    sdrBytes.copy(initPayload, 4 + certBytes.length);
    this._writeFrame(0x01, initPayload);

    proc.stdout.on('data', (chunk) => {
      this._rxBuf = Buffer.concat([this._rxBuf, chunk]);
      while (this._rxBuf.length >= 5) {
        const type = this._rxBuf[0];
        const len = this._rxBuf.readUInt32LE(1);
        if (this._rxBuf.length < 5 + len) break;
        const payload = this._rxBuf.subarray(5, 5 + len);
        this._rxBuf = this._rxBuf.subarray(5 + len);
        this._handleHelperFrame(type, payload);
      }
    });

    proc.on('close', () => {
      if (!this._closed) this.close();
    });
  }

  _writeFrame(type, payload) {
    if (!this.proc || this._closed || !this.proc.stdin.writable) return;
    const hdr = Buffer.allocUnsafe(5);
    hdr[0] = type;
    hdr.writeUInt32LE(payload.length >>> 0, 1);
    this.proc.stdin.write(Buffer.concat([hdr, payload]));
  }

  _handleHelperFrame(type, payload) {
    if (type === 0x02) {
      const sigBytes = encodeMessage(CTransportSignalMsg, { sdr: [payload] });
      const mac = crypto.createHmac('sha256', this.streamSessionKey).update(sigBytes).digest();
      this.cmClient.sendBroadcastPacket(
        this.steamId,
        { client_id: this.clientId, msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamTransportSignal },
        { token: mac, payload: sigBytes },
        CMsgRemoteDeviceStreamTransportSignal,
      );
    } else if (type === 0x03) {
      this.emit('message', payload);
    } else if (type === 0x04) {
      const state = payload.toString('utf8');
      this.emit('state', state);
      if (state.startsWith('closed:')) this.close();
    }
  }

  send(buf) {
    if (this._closed) return;
    this._writeFrame(0x03, Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
  }

  close() {
    if (this._closed) return;
    this._closed = true;
    this.cmClient.off('remotePacket', this._onRemotePacket);
    try { this.proc?.kill('SIGTERM'); } catch {}
    this.proc = null;
    this.emit('close');
  }
}
