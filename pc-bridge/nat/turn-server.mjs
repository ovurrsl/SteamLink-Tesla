import dgram from 'node:dgram';
import net from 'node:net';
import crypto from 'node:crypto';
import {
  ATTR,
  MSG,
  attrValue,
  buildMessage,
  decodeXorAddress,
  encodeAttr,
  encodeErrorCode,
  encodeXorAddress,
  longTermKey,
  parseMessage,
  readString,
  verifyMessageIntegrity,
} from './stun.mjs';

const REALM = 'steamlink.local';

function isPrivateOrLoopbackIpv4(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function isBlockedRelayPeer(peerIp, clientAddr) {
  const cleanClient = String(clientAddr || '').replace('::ffff:', '');
  if (cleanClient === '127.0.0.1' || cleanClient === '::1') return false;
  return isPrivateOrLoopbackIpv4(peerIp);
}

function bindUdp(port, host = '0.0.0.0') {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    sock.once('error', reject);
    sock.bind(port, host, () => {
      sock.off('error', reject);
      resolve(sock);
    });
  });
}

function listenTcp(port, host = '0.0.0.0') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

export class TurnServer {
  constructor(options = {}) {
    this.username = options.username || 'steamlink';
    this.password = options.password || crypto.randomBytes(12).toString('hex');
    this.requestedUdp = options.udpPort ?? 0;
    this.requestedTcp = options.tcpPort ?? 0;
    this.relayIp = options.relayIp || '127.0.0.1';
    this.relayBindHost = options.relayBindHost || (this.relayIp === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0');
    this.realm = options.realm || REALM;
    this.udpPort = 0;
    this.tcpPort = 0;
    this.udp = null;
    this.tcp = null;
    this.nonces = new Set();
    this.allocations = new Map();
    this.key = longTermKey(this.username, this.realm, this.password);
  }

  async start() {
    this.udp = await bindUdp(this.requestedUdp);
    this.udpPort = this.udp.address().port;
    this.udp.on('message', (msg, rinfo) => {
      this._onUdp(msg, rinfo).catch(() => {});
    });
    this.tcp = await listenTcp(this.requestedTcp);
    this.tcpPort = this.tcp.address().port;
    this.tcp.on('connection', (socket) => this._onTcp(socket));
    return this;
  }

  async stop() {
    for (const alloc of this.allocations.values()) {
      try { alloc.relay.close(); } catch { /* ignore */ }
    }
    this.allocations.clear();
    if (this.udp) {
      await new Promise((resolve) => this.udp.close(resolve));
      this.udp = null;
    }
    if (this.tcp) {
      await new Promise((resolve) => this.tcp.close(resolve));
      this.tcp = null;
    }
  }

  _issueNonce() {
    const nonce = crypto.randomBytes(12).toString('hex');
    this.nonces.add(nonce);
    if (this.nonces.size > 16) {
      const oldest = this.nonces.values().next().value;
      this.nonces.delete(oldest);
    }
    return nonce;
  }

  _allocKey(kind, remote) {
    return `${kind}:${remote.address}:${remote.port}`;
  }

  async _onUdp(msg, rinfo) {
    if (msg.length >= 4 && (msg[0] & 0xc0) === 0x40) {
      this._onChannelData(msg, rinfo, 'udp');
      return;
    }
    const parsed = parseMessage(msg);
    if (!parsed) return;
    const response = await this._handleStun(parsed, rinfo, 'udp');
    if (response) this.udp.send(response, rinfo.port, rinfo.address);
  }

  _onTcp(socket) {
    let buf = Buffer.alloc(0);
    const remote = { address: socket.remoteAddress?.replace('::ffff:', '') || '127.0.0.1', port: socket.remotePort };
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const framedLen = buf.readUInt16BE(0);
        if (framedLen < 4 || framedLen > 65535) {
          socket.destroy();
          return;
        }
        if (buf.length < 2 + framedLen) return;
        const packet = buf.subarray(2, 2 + framedLen);
        buf = buf.subarray(2 + framedLen);
        if ((packet[0] & 0xc0) === 0x40) {
          this._onChannelData(packet, remote, 'tcp', socket);
          continue;
        }
        const parsed = parseMessage(packet);
        if (!parsed) continue;
        this._handleStun(parsed, remote, 'tcp', socket).then((response) => {
          if (!response || socket.destroyed) return;
          const frame = Buffer.alloc(2 + response.length);
          frame.writeUInt16BE(response.length, 0);
          response.copy(frame, 2);
          socket.write(frame);
        }).catch(() => {});
      }
    });
    socket.on('close', () => {
      this._dropAllocation(this._allocKey('tcp', remote));
    });
    socket.on('error', () => {});
  }

  async _handleStun(msg, rinfo, kind, socket = null) {
    if (msg.type === MSG.BINDING_REQUEST) {
      return buildMessage({
        type: MSG.BINDING_SUCCESS,
        tid: msg.tid,
        attrs: [encodeAttr(ATTR.XOR_MAPPED_ADDRESS, encodeXorAddress(rinfo.address, rinfo.port))],
      });
    }
    if (msg.type === MSG.SEND_INDICATION) return this._sendIndication(msg, rinfo, kind);
    if (msg.type === MSG.ALLOCATE_REQUEST) return this._allocate(msg, rinfo, kind, socket);
    if (msg.type === MSG.REFRESH_REQUEST) return this._refresh(msg, rinfo, kind);
    if (msg.type === MSG.CREATE_PERM_REQUEST) return this._permission(msg, rinfo, kind);
    if (msg.type === MSG.CHANNEL_BIND_REQUEST) return this._channelBind(msg, rinfo, kind);
    return null;
  }

  _unauthorized(tid) {
    const nonce = this._issueNonce();
    return buildMessage({
      type: MSG.ALLOCATE_ERROR,
      tid,
      attrs: [
        encodeAttr(ATTR.ERROR_CODE, encodeErrorCode(401, 'Unauthorized')),
        encodeAttr(ATTR.REALM, Buffer.from(this.realm)),
        encodeAttr(ATTR.NONCE, Buffer.from(nonce)),
      ],
    });
  }

  _authed(msg) {
    const username = readString(attrValue(msg, ATTR.USERNAME));
    const realm = readString(attrValue(msg, ATTR.REALM));
    const nonce = readString(attrValue(msg, ATTR.NONCE));
    if (username !== this.username || realm !== this.realm || !this.nonces.has(nonce)) return false;
    return verifyMessageIntegrity(msg, this.key);
  }

  async _allocate(msg, rinfo, kind, socket) {
    if (!this._authed(msg)) return this._unauthorized(msg.tid);
    const requested = attrValue(msg, ATTR.REQUESTED_TRANSPORT);
    if (requested && requested[0] !== 17) {
      return buildMessage({
        type: MSG.ALLOCATE_ERROR,
        tid: msg.tid,
        integrityKey: this.key,
        attrs: [encodeAttr(ATTR.ERROR_CODE, encodeErrorCode(442, 'Unsupported Transport Protocol'))],
      });
    }
    const key = this._allocKey(kind, rinfo);
    this._dropAllocation(key);
    const relay = await bindUdp(0, this.relayBindHost);
    const relayPort = relay.address().port;
    const alloc = {
      key,
      kind,
      rinfo,
      socket,
      relay,
      relayPort,
      peers: new Set(),
      channels: new Map(),
    };
    relay.on('message', (data, peer) => {
      const peerIp = peer.address.replace('::ffff:', '');
      if (!alloc.peers.has(peerIp) && peerIp !== '127.0.0.1') return;
      const channel = [...alloc.channels.entries()].find(([, addr]) => addr.ip === peerIp && addr.port === peer.port);
      if (channel && kind === 'udp') {
        const header = Buffer.alloc(4);
        header.writeUInt16BE(channel[0], 0);
        header.writeUInt16BE(data.length, 2);
        this.udp.send(Buffer.concat([header, data]), rinfo.port, rinfo.address);
        return;
      }
      const indication = buildMessage({
        type: MSG.DATA_INDICATION,
        tid: crypto.randomBytes(12),
        fingerprint: true,
        attrs: [
          encodeAttr(ATTR.XOR_PEER_ADDRESS, encodeXorAddress(peerIp, peer.port)),
          encodeAttr(ATTR.DATA, data),
        ],
      });
      if (kind === 'udp') this.udp.send(indication, rinfo.port, rinfo.address);
      else if (socket && !socket.destroyed) {
        const frame = Buffer.alloc(2 + indication.length);
        frame.writeUInt16BE(indication.length, 0);
        indication.copy(frame, 2);
        socket.write(frame);
      }
    });
    this.allocations.set(key, alloc);
    return buildMessage({
      type: MSG.ALLOCATE_SUCCESS,
      tid: msg.tid,
      integrityKey: this.key,
      attrs: [
        encodeAttr(ATTR.XOR_RELAYED_ADDRESS, encodeXorAddress(this.relayIp, relayPort)),
        encodeAttr(ATTR.XOR_MAPPED_ADDRESS, encodeXorAddress(rinfo.address, rinfo.port)),
        encodeAttr(ATTR.LIFETIME, u32(600)),
      ],
    });
  }

  _refresh(msg, rinfo, kind) {
    if (!this._authed(msg)) return this._unauthorized(msg.tid);
    const lifetime = attrValue(msg, ATTR.LIFETIME);
    const seconds = lifetime && lifetime.length >= 4 ? lifetime.readUInt32BE(0) : 600;
    if (seconds === 0) this._dropAllocation(this._allocKey(kind, rinfo));
    return buildMessage({
      type: MSG.REFRESH_SUCCESS,
      tid: msg.tid,
      integrityKey: this.key,
      attrs: [encodeAttr(ATTR.LIFETIME, u32(seconds === 0 ? 0 : 600))],
    });
  }

  _permission(msg, rinfo, kind) {
    if (!this._authed(msg)) return this._unauthorized(msg.tid);
    const alloc = this.allocations.get(this._allocKey(kind, rinfo));
    const peer = decodeXorAddress(attrValue(msg, ATTR.XOR_PEER_ADDRESS));
    if (!alloc || !peer || isBlockedRelayPeer(peer.ip, rinfo.address)) {
      return buildMessage({
        type: MSG.ALLOCATE_ERROR,
        tid: msg.tid,
        integrityKey: this.key,
        attrs: [encodeAttr(ATTR.ERROR_CODE, encodeErrorCode(403, 'Forbidden Peer'))],
      });
    }
    alloc.peers.add(peer.ip);
    return buildMessage({ type: MSG.CREATE_PERM_SUCCESS, tid: msg.tid, integrityKey: this.key, attrs: [] });
  }

  _channelBind(msg, rinfo, kind) {
    if (!this._authed(msg)) return this._unauthorized(msg.tid);
    const alloc = this.allocations.get(this._allocKey(kind, rinfo));
    const peer = decodeXorAddress(attrValue(msg, ATTR.XOR_PEER_ADDRESS));
    const channelBuf = attrValue(msg, ATTR.CHANNEL_NUMBER);
    if (!alloc || !peer || !channelBuf || channelBuf.length < 2 || isBlockedRelayPeer(peer.ip, rinfo.address)) return null;
    const channel = channelBuf.readUInt16BE(0);
    alloc.peers.add(peer.ip);
    alloc.channels.set(channel, peer);
    return buildMessage({ type: MSG.CHANNEL_BIND_SUCCESS, tid: msg.tid, integrityKey: this.key, attrs: [] });
  }

  _sendIndication(msg, rinfo, kind) {
    const alloc = this.allocations.get(this._allocKey(kind, rinfo));
    if (!alloc) return null;
    const peer = decodeXorAddress(attrValue(msg, ATTR.XOR_PEER_ADDRESS));
    const data = attrValue(msg, ATTR.DATA);
    if (!peer || !data || isBlockedRelayPeer(peer.ip, rinfo.address)) return null;
    if (!alloc.peers.has(peer.ip) && peer.ip !== '127.0.0.1') return null;
    alloc.relay.send(Buffer.from(data), peer.port, peer.ip);
    return null;
  }

  _onChannelData(msg, rinfo, kind) {
    const alloc = this.allocations.get(this._allocKey(kind, rinfo));
    if (!alloc || msg.length < 4) return;
    const channel = msg.readUInt16BE(0);
    const len = msg.readUInt16BE(2);
    const peer = alloc.channels.get(channel);
    if (!peer) return;
    alloc.relay.send(msg.subarray(4, 4 + len), peer.port, peer.ip);
  }

  _dropAllocation(key) {
    const alloc = this.allocations.get(key);
    if (!alloc) return;
    this.allocations.delete(key);
    try { alloc.relay.close(); } catch { /* ignore */ }
  }
}

function u32(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0, 0);
  return buf;
}

export function stunBindingRequest() {
  return buildMessage({ type: MSG.BINDING_REQUEST, tid: crypto.randomBytes(12), fingerprint: true, attrs: [] });
}
