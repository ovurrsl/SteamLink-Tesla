// Steam Link 4 Haneli PIN Eşleştirme (v0.2 — %100 Saf Açık Kaynak Node.js, .exe YOK!)
// Kaynak protokol: mariotaku/ihslib PR #4 (authorization.c, authorization_kx.c, pubkeys.h)
// Görev:
//   1) 127.0.0.1:27036 üzerindeki resmi steam.exe'ye k_ERemoteDeviceAuthorizationRequest gönderir.
//   2) Windows'ta gerçek Steam 4 haneli PIN giriş penceresini açar.
//   3) Kullanıcı tarayıcıdaki 4 haneli PIN'i Steam'e girdiğinde X25519 + AES-256-CBC el sıkışmasını
//      tamamlayıp kalıcı kimliği (steam_creds.json) kaydeder.

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CREDS_PATH = path.join(__dirname, 'steam_creds.json');
const MAGIC = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x21, 0x4c, 0x5f, 0xa0]);

// Valve Public Universe RSA-2048 SPKI anahtarı (ihslib pubkeys.h)
const VALVE_PUBKEY_DER = Buffer.from([
  0x30, 0x82, 0x01, 0x20, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05,
  0x00, 0x03, 0x82, 0x01, 0x0d, 0x00, 0x30, 0x82, 0x01, 0x08, 0x02, 0x82, 0x01, 0x01, 0x00, 0xc7, 0xb8, 0x90,
  0x2e, 0xa4, 0x24, 0x9b, 0x5e, 0xe1, 0x24, 0xfa, 0x46, 0x88, 0xea, 0x5b, 0xfd, 0x02, 0x47, 0xb5, 0x0a, 0x62,
  0x2a, 0x4d, 0xa9, 0x9b, 0x5c, 0xe8, 0x9a, 0x2b, 0xaa, 0xb3, 0x74, 0xb8, 0x6f, 0x03, 0xab, 0xa1, 0x9f, 0xa6,
  0x5f, 0xdc, 0x86, 0xca, 0xce, 0x46, 0xa4, 0x4e, 0xb5, 0xab, 0x42, 0x1a, 0x69, 0xd1, 0x03, 0x78, 0xc3, 0xb8,
  0x67, 0x23, 0xdf, 0xc2, 0x39, 0x5b, 0xea, 0x4a, 0xb3, 0x9d, 0xab, 0x91, 0x27, 0x61, 0xe3, 0xe3, 0x43, 0xab,
  0x98, 0x24, 0xb0, 0x45, 0x6e, 0x57, 0xda, 0xba, 0xde, 0xfd, 0xa4, 0xd1, 0xc1, 0xc7, 0xab, 0x28, 0x5e, 0x64,
  0x7d, 0xb1, 0x18, 0x8b, 0xcc, 0xf8, 0xef, 0xe5, 0x8a, 0x75, 0x95, 0xcc, 0xdd, 0x31, 0x84, 0x5c, 0x0c, 0xf7,
  0x5b, 0x8a, 0xb4, 0xb2, 0x70, 0x7d, 0x21, 0x8e, 0xf6, 0xd4, 0x6a, 0x11, 0x5d, 0x08, 0x5f, 0xcc, 0x75, 0x4a,
  0x75, 0xc5, 0x0d, 0xd8, 0xd0, 0x18, 0x93, 0x6c, 0xf5, 0xe9, 0x64, 0x2c, 0x66, 0x45, 0x63, 0x7e, 0xc3, 0xb5,
  0x09, 0x48, 0x11, 0xb9, 0xce, 0xed, 0xb1, 0x7d, 0x23, 0x47, 0x81, 0xce, 0x54, 0x45, 0xc2, 0xdd, 0xb3, 0x8a,
  0x78, 0x7c, 0x95, 0x85, 0x12, 0x16, 0x7d, 0x7a, 0x2f, 0x3f, 0x34, 0x79, 0xac, 0x27, 0x21, 0xaa, 0xdd, 0x98,
  0x11, 0x9e, 0xe8, 0x32, 0xf3, 0x21, 0xc6, 0x29, 0xc6, 0x57, 0x24, 0x34, 0xa2, 0x42, 0xf5, 0xaf, 0xf5, 0x13,
  0x07, 0xce, 0xda, 0x08, 0x23, 0x2e, 0xf5, 0x64, 0x60, 0xd4, 0xf1, 0x91, 0xc8, 0xf4, 0x88, 0x4a, 0x3e, 0x2a,
  0x14, 0x36, 0x17, 0x10, 0x0c, 0x43, 0xcf, 0x55, 0xad, 0x1f, 0xc7, 0xc7, 0x05, 0x20, 0x7d, 0x86, 0x86, 0x97,
  0xcc, 0x9b, 0x23, 0xde, 0xed, 0x46, 0x07, 0x63, 0x2f, 0x7e, 0xa5, 0x4d, 0x49, 0x89, 0x83, 0x3d, 0xc9, 0x20,
  0xe7, 0x02, 0x01, 0x11,
]);

// --- Minimal Zero-Dep Protobuf Yardımcıları ---
function encodeVarint(val) {
  let v = BigInt(val);
  const out = [];
  while (v > 0x7fn) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}
export function pbVarint(field, val) {
  return Buffer.concat([encodeVarint((field << 3) | 0), encodeVarint(val)]);
}
export function pbBytes(field, buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  return Buffer.concat([encodeVarint((field << 3) | 2), encodeVarint(b.length), b]);
}
export function pbDecode(buf) {
  const fields = {};
  let i = 0;
  while (i < buf.length) {
    let tag = 0n, shift = 0n;
    while (i < buf.length) {
      const b = buf[i++];
      tag |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7n;
    }
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      let v = 0n; shift = 0n;
      while (i < buf.length) {
        const b = buf[i++];
        v |= BigInt(b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7n;
      }
      fields[field] = v;
    } else if (wire === 1) {
      fields[field] = buf.readBigUInt64LE(i);
      i += 8;
    } else if (wire === 2) {
      let len = 0n; shift = 0n;
      while (i < buf.length) {
        const b = buf[i++];
        len |= BigInt(b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7n;
      }
      fields[field] = buf.subarray(i, i + Number(len));
      i += Number(len);
    } else if (wire === 5) {
      fields[field] = buf.readUInt32LE(i);
      i += 4;
    } else break;
  }
  return fields;
}

export function packSteamPacket(msgType, bodyBuf, deviceId, deviceToken) {
  const header = Buffer.concat([
    pbVarint(1, deviceId),
    pbVarint(2, msgType),
    pbVarint(4, deviceId),
    pbBytes(5, deviceToken),
  ]);
  const out = Buffer.alloc(8 + 4 + header.length + 4 + bodyBuf.length);
  MAGIC.copy(out, 0);
  out.writeUInt32LE(header.length, 8);
  header.copy(out, 12);
  out.writeUInt32LE(bodyBuf.length, 12 + header.length);
  bodyBuf.copy(out, 16 + header.length);
  return out;
}

export function unpackSteamPacket(msg) {
  if (msg.length < 16 || !msg.subarray(0, 8).equals(MAGIC)) return null;
  const hLen = msg.readUInt32LE(8);
  if (12 + hLen + 4 > msg.length) return null;
  const header = pbDecode(msg.subarray(12, 12 + hLen));
  const bLen = msg.readUInt32LE(12 + hLen);
  const body = pbDecode(msg.subarray(16 + hLen, 16 + hLen + bLen));
  return { msgType: Number(header[2] ?? -1), header, body };
}

export function steamSymmetricEncrypt(plainBuf, key32) {
  const iv = crypto.randomBytes(16);
  const ecb = crypto.createCipheriv('aes-256-ecb', key32, null);
  ecb.setAutoPadding(false);
  const encIv = Buffer.concat([ecb.update(iv), ecb.final()]);
  const cbc = crypto.createCipheriv('aes-256-cbc', key32, iv);
  const cipher = Buffer.concat([cbc.update(plainBuf), cbc.final()]);
  return Buffer.concat([encIv, cipher]);
}

export function steamSymmetricDecrypt(cipherBuf, key32) {
  if (cipherBuf.length < 32) throw new Error('Kısa şifreli blok');
  const ecb = crypto.createDecipheriv('aes-256-ecb', key32, null);
  ecb.setAutoPadding(false);
  const iv = Buffer.concat([ecb.update(cipherBuf.subarray(0, 16)), ecb.final()]);
  const cbc = crypto.createDecipheriv('aes-256-cbc', key32, iv);
  return Buffer.concat([cbc.update(cipherBuf.subarray(16)), cbc.final()]);
}

export function loadSavedCreds() {
  try {
    if (fs.existsSync(CREDS_PATH)) {
      return JSON.parse(fs.readFileSync(CREDS_PATH, 'utf8'));
    }
  } catch {}
  return null;
}

export function startSteamPinPairing({ deviceName = 'SteamLink-Tesla', onProgress } = {}) {
  const pin = String(Math.floor(1000 + Math.random() * 9000));
  const deviceId = crypto.randomBytes(8).readBigUInt64LE(0) & 0x7fffffffffffffffn;
  const deviceToken = crypto.randomBytes(32);
  const initialSecret = crypto.randomBytes(32);
  const requestId = crypto.randomInt(1, 0x7fffffff);

  // X25519 anahtar çifti + PIN maskeleme (authorization_kx.c)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const rawPub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const pinHash = crypto.createHash('sha256').update(pin, 'utf8').digest();
  const maskedPub = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) maskedPub[i] = rawPub[i] ^ pinHash[i];

  // CKeyEscrowTicket -> RSA-OAEP-SHA1 şifreleme
  const ticket = Buffer.concat([
    pbBytes(1, Buffer.from(pin, 'utf8')),
    pbVarint(2, deviceId),
    pbBytes(3, initialSecret),
    pbVarint(5, 0), // k_EKeyEscrowUsageStreamingDevice
    pbBytes(6, Buffer.from(deviceName, 'utf8')),
  ]);
  const valvePub = crypto.createPublicKey({ key: VALVE_PUBKEY_DER, format: 'der', type: 'spki' });
  const encryptedRequest = crypto.publicEncrypt(
    { key: valvePub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
    ticket
  );

  // CMsgRemoteDeviceAuthorizationRequest (msg_type = 3)
  const reqBody = Buffer.concat([
    pbBytes(1, deviceToken),
    pbBytes(2, Buffer.from(deviceName, 'utf8')),
    pbBytes(3, encryptedRequest),
    pbBytes(4, maskedPub),
    pbVarint(5, requestId),
  ]);
  const packet = packSteamPacket(3, reqBody, deviceId, deviceToken);

  const promise = new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    let timer = null;
    let settled = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      try { sock.close(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };

    sock.on('message', (msg) => {
      const p = unpackSteamPacket(msg);
      if (!p || p.msgType !== 4) return; // k_ERemoteDeviceAuthorizationResponse = 4
      const result = Number(p.body[1] ?? -1);
      if (result === 5) { // InProgress
        if (onProgress) onProgress('Steam PIN penceresi açıldı, 4 haneli kodu girmeniz bekleniyor...');
        return;
      }
      if (result !== 0) {
        return finish(new Error(`Steam eşleştirme reddedildi (kod=${result})`));
      }

      const steamId = p.body[2] ? p.body[2].toString() : '0';
      const hostAuthKey = p.body[3];
      const hostDeviceToken = p.body[4];
      let finalSecret = initialSecret;

      if (hostAuthKey && hostAuthKey.length === 32 && hostDeviceToken) {
        const hostRawPub = Buffer.alloc(32);
        for (let i = 0; i < 32; i++) hostRawPub[i] = hostAuthKey[i] ^ pinHash[i];
        const x25519Prefix = Buffer.from('302a300506032b656e032100', 'hex');
        const peerPubObj = crypto.createPublicKey({
          key: Buffer.concat([x25519Prefix, hostRawPub]),
          format: 'der',
          type: 'spki',
        });
        const shared = crypto.diffieHellman({ privateKey, publicKey: peerPubObj });
        const derived = crypto.createHash('sha256').update(shared).digest();
        let verified = false;
        try {
          const dec = steamSymmetricDecrypt(hostDeviceToken, derived);
          if (dec.length === 8 && dec.readBigUInt64LE(0) === deviceId) verified = true;
        } catch {}

        // k_ERemoteDeviceAuthorizationConfirmed = 14
        const confBody = pbVarint(1, verified ? 0 : 1);
        sock.send(packSteamPacket(14, confBody, deviceId, deviceToken), 27036, '127.0.0.1');
        if (!verified) return finish(new Error('Anahtar doğrulaması başarısız (yanlış PIN?)'));
        finalSecret = derived;
      }

      const idBuf = Buffer.alloc(8);
      idBuf.writeBigUInt64LE(deviceId, 0);
      const finalDeviceToken = steamSymmetricEncrypt(idBuf, finalSecret);
      const creds = {
        deviceId: deviceId.toString(),
        deviceToken: finalDeviceToken.toString('hex'),
        secretKey: finalSecret.toString('hex'),
        steamId,
        pairedAt: new Date().toISOString(),
      };
      fs.writeFileSync(CREDS_PATH, JSON.stringify(creds, null, 2));
      finish(null, creds);
    });

    sock.bind(0, () => {
      sock.send(packet, 27036, '127.0.0.1');
      timer = setInterval(() => sock.send(packet, 27036, '127.0.0.1'), 1500);
    });
    setTimeout(() => finish(new Error('PIN girişi zaman aşımına uğradı (90 sn)')), 90_000);
  });

  return { pin, promise };
}
