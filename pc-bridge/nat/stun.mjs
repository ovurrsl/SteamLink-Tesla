import crypto from 'node:crypto';

export const STUN_MAGIC = 0x2112a442;
export const STUN_COOKIE_BUF = Buffer.from([0x21, 0x12, 0xa4, 0x42]);
export const FINGERPRINT_XOR = 0x5354554e;

export const ATTR = {
  USERNAME: 0x0006,
  MESSAGE_INTEGRITY: 0x0008,
  ERROR_CODE: 0x0009,
  CHANNEL_NUMBER: 0x000c,
  LIFETIME: 0x000d,
  XOR_PEER_ADDRESS: 0x0012,
  DATA: 0x0013,
  REALM: 0x0014,
  NONCE: 0x0015,
  XOR_RELAYED_ADDRESS: 0x0016,
  REQUESTED_TRANSPORT: 0x0019,
  XOR_MAPPED_ADDRESS: 0x0020,
  FINGERPRINT: 0x8028,
};

export const MSG = {
  BINDING_REQUEST: 0x0001,
  BINDING_SUCCESS: 0x0101,
  ALLOCATE_REQUEST: 0x0003,
  ALLOCATE_SUCCESS: 0x0103,
  ALLOCATE_ERROR: 0x0113,
  REFRESH_REQUEST: 0x0004,
  REFRESH_SUCCESS: 0x0104,
  CREATE_PERM_REQUEST: 0x0008,
  CREATE_PERM_SUCCESS: 0x0108,
  CHANNEL_BIND_REQUEST: 0x0009,
  CHANNEL_BIND_SUCCESS: 0x0109,
  SEND_INDICATION: 0x0016,
  DATA_INDICATION: 0x0017,
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function longTermKey(username, realm, password) {
  return crypto.createHash('md5').update(`${username}:${realm}:${password}`).digest();
}

export function randomTid() {
  return crypto.randomBytes(12);
}

function pad4(len) {
  return (4 - (len % 4)) % 4;
}

export function encodeAttr(type, value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const out = Buffer.alloc(4 + body.length + pad4(body.length));
  out.writeUInt16BE(type, 0);
  out.writeUInt16BE(body.length, 2);
  body.copy(out, 4);
  return out;
}

export function encodeXorAddress(ip, port) {
  const parts = String(ip).split('.').map((n) => Number(n) & 0xff);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`Geçersiz IPv4: ${ip}`);
  }
  const buf = Buffer.alloc(8);
  buf[1] = 0x01;
  buf.writeUInt16BE((port ^ (STUN_MAGIC >>> 16)) & 0xffff, 2);
  const addr = ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
  buf.writeUInt32BE((addr ^ STUN_MAGIC) >>> 0, 4);
  return buf;
}

export function decodeXorAddress(value) {
  if (!value || value.length < 8 || value[1] !== 0x01) return null;
  const port = (value.readUInt16BE(2) ^ (STUN_MAGIC >>> 16)) & 0xffff;
  const addr = (value.readUInt32BE(4) ^ STUN_MAGIC) >>> 0;
  const ip = [
    (addr >>> 24) & 0xff,
    (addr >>> 16) & 0xff,
    (addr >>> 8) & 0xff,
    addr & 0xff,
  ].join('.');
  return { ip, port };
}

export function encodeErrorCode(code, reason) {
  const text = Buffer.from(String(reason || 'Error'));
  const buf = Buffer.alloc(4 + text.length);
  buf[2] = Math.floor(code / 100);
  buf[3] = code % 100;
  text.copy(buf, 4);
  return buf;
}

export function buildMessage({ type, tid, attrs = [], integrityKey = null, fingerprint = true }) {
  const body = Buffer.concat(attrs);
  const header = Buffer.alloc(20);
  header.writeUInt16BE(type, 0);
  header.writeUInt32BE(STUN_MAGIC, 4);
  Buffer.from(tid).copy(header, 8, 0, 12);
  let msg = Buffer.concat([header, body]);
  msg.writeUInt16BE(msg.length - 20, 2);
  if (integrityKey) {
    const miLen = 24;
    msg.writeUInt16BE(msg.length - 20 + miLen, 2);
    const hmac = crypto.createHmac('sha1', integrityKey).update(msg).digest();
    const mi = Buffer.alloc(24);
    mi.writeUInt16BE(ATTR.MESSAGE_INTEGRITY, 0);
    mi.writeUInt16BE(20, 2);
    hmac.copy(mi, 4);
    msg = Buffer.concat([msg, mi]);
  }
  if (fingerprint) {
    msg.writeUInt16BE(msg.length - 20 + 8, 2);
    const fp = (crc32(msg) ^ FINGERPRINT_XOR) >>> 0;
    const fpAttr = Buffer.alloc(8);
    fpAttr.writeUInt16BE(ATTR.FINGERPRINT, 0);
    fpAttr.writeUInt16BE(4, 2);
    fpAttr.writeUInt32BE(fp, 4);
    msg = Buffer.concat([msg, fpAttr]);
  }
  return msg;
}

export function parseMessage(packet) {
  if (!packet || packet.length < 20) return null;
  if ((packet[0] & 0xc0) !== 0) return null;
  const type = packet.readUInt16BE(0);
  const length = packet.readUInt16BE(2);
  if (packet.readUInt32BE(4) !== STUN_MAGIC) return null;
  if (20 + length > packet.length) return null;
  const tid = packet.subarray(8, 20);
  const attrs = [];
  let offset = 20;
  const end = 20 + length;
  while (offset + 4 <= end) {
    const attrType = packet.readUInt16BE(offset);
    const attrLen = packet.readUInt16BE(offset + 2);
    const valueStart = offset + 4;
    const valueEnd = valueStart + attrLen;
    if (valueEnd > end) break;
    attrs.push({ type: attrType, value: packet.subarray(valueStart, valueEnd) });
    offset = valueEnd + pad4(attrLen);
  }
  return { type, length, tid, attrs, raw: packet.subarray(0, end) };
}

export function attrValue(msg, type) {
  return msg?.attrs?.find((a) => a.type === type)?.value ?? null;
}

export function verifyMessageIntegrity(msg, key) {
  const raw = msg.raw;
  let miOffset = -1;
  let offset = 20;
  while (offset + 4 <= raw.length) {
    const attrType = raw.readUInt16BE(offset);
    const attrLen = raw.readUInt16BE(offset + 2);
    if (attrType === ATTR.MESSAGE_INTEGRITY) {
      miOffset = offset;
      break;
    }
    offset += 4 + attrLen + pad4(attrLen);
  }
  if (miOffset < 0 || miOffset + 24 > raw.length) return false;
  const signedLen = miOffset + 24 - 20;
  const head = Buffer.from(raw.subarray(0, miOffset));
  head.writeUInt16BE(signedLen, 2);
  const expected = crypto.createHmac('sha1', key).update(head).digest();
  const actual = raw.subarray(miOffset + 4, miOffset + 24);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function readString(value) {
  return value ? value.toString('utf8') : '';
}
