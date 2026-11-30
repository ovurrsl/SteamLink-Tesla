// Steam Link Akış Başlatma (v0.3b — %100 Saf Açık Kaynak Node.js, .exe YOK!)
// Kaynak protokol: mariotaku/ihslib src/client/streaming.c & client.c

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import {
  pbVarint,
  pbBytes,
  unpackSteamPacket,
  steamSymmetricEncrypt,
  steamSymmetricDecrypt,
  loadSavedCreds,
} from './steam-auth.mjs';

const MAGIC = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x21, 0x4c, 0x5f, 0xa0]);

function packClientPacket(msgType, bodyBuf, deviceId) {
  const header = Buffer.concat([
    pbVarint(1, deviceId),
    pbVarint(2, msgType),
  ]);
  const out = Buffer.alloc(8 + 4 + header.length + 4 + bodyBuf.length);
  MAGIC.copy(out, 0);
  out.writeUInt32LE(header.length, 8);
  header.copy(out, 12);
  out.writeUInt32LE(bodyBuf.length, 12 + header.length);
  bodyBuf.copy(out, 16 + header.length);
  return out;
}

export function requestSteamStream({ maxWidth = 1920, maxHeight = 1080 } = {}) {
  const creds = loadSavedCreds();
  if (!creds) {
    return Promise.reject(new Error('Steam henüz eşleştirilmedi. Önce tarayıcıdan "PIN ile Eşleştir" yapın.'));
  }

  const deviceId = BigInt(creds.deviceId);
  const secretKey = Buffer.from(creds.secretKey, 'hex');
  const idBuf = Buffer.alloc(8);
  idBuf.writeBigUInt64LE(deviceId, 0);
  const deviceToken = steamSymmetricEncrypt(idBuf, secretKey);
  const requestId = crypto.randomInt(1, 0x7fffffff);

  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    let hostClientId = null;
    let reqTimer = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearInterval(reqTimer);
      try { sock.close(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };

    function sendStreamingRequest() {
      if (hostClientId === null) return;
      const body = Buffer.concat([
        pbVarint(1, requestId),
        pbVarint(2, maxWidth),
        pbVarint(3, maxHeight),
        pbVarint(4, 2),                // audio_channel_count = 2
        pbVarint(6, 1),                // stream_desktop = true
        pbBytes(7, deviceToken),       // device_token = SymmetricEncrypt(u64le(deviceId), secretKey)
        pbBytes(8, Buffer.alloc(0)),   // pin = "" (has_pin = true)
        pbVarint(9, 1),                // enable_video_streaming = true
        pbVarint(10, 1),               // enable_audio_streaming = true
        pbVarint(11, 1),               // enable_input_streaming = true
        pbVarint(13, hostClientId),    // client_id = host.clientId
        pbVarint(14, 1),               // supported_transport = k_EStreamTransportUDP (1)
        pbVarint(15, 0),               // restricted = false
        pbVarint(16, 4),               // form_factor = TV (4)
        pbVarint(20, 0),               // stream_interface = Default/BigPicture (0)
      ]);
      sock.send(packClientPacket(5, body, deviceId), 27036, '127.0.0.1');
    }

    sock.on('message', (msg) => {
      const p = unpackSteamPacket(msg);
      if (!p) return;
      console.log(`[steam-stream] UDP paket alındı: msgType=${p.msgType}`);

      // 1) Status yanıtından hostClientId al
      if (p.msgType === 1 && hostClientId === null && p.header[1] !== undefined) {
        hostClientId = p.header[1];
        console.log(`[steam-stream] Steam hostClientId=${hostClientId}, StreamingRequest gönderiliyor...`);
        sendStreamingRequest();
        reqTimer = setInterval(sendStreamingRequest, 3000);
        return;
      }

      // 2) k_ERemoteDeviceProofRequest (7) -> challenge şifrele ve (8) gönder
      if (p.msgType === 7) {
        const reqId = Number(p.body[2] ?? requestId);
        const challenge = p.body[1];
        console.log(`[steam-stream] ProofRequest geldi (${challenge?.length || 0} bayt), ProofResponse gönderiliyor...`);
        const encrypted = steamSymmetricEncrypt(challenge, secretKey);
        const respBody = Buffer.concat([
          pbBytes(1, encrypted),
          pbVarint(2, reqId),
        ]);
        sock.send(packClientPacket(8, respBody, deviceId), 27036, '127.0.0.1');
        return;
      }

      // 3) k_ERemoteDeviceStreamingResponse (6)
      if (p.msgType === 6) {
        const result = Number(p.body[2] ?? -1);
        console.log(`[steam-stream] StreamingResponse geldi: result=${result}, port=${p.body[3] ?? 0}`);
        if (result === 5) return; // k_ERemoteDeviceStreamingInProgress = 5
        if (result !== 0) {
          return finish(new Error(`Steam akış başlatma hatası (kod=${result})`));
        }
        const port = Number(p.body[3] ?? 0);
        const encKey = p.body[4];
        const sessionKey = steamSymmetricDecrypt(encKey, secretKey);
        finish(null, { port, sessionKey, hostClientId: hostClientId.toString() });
      }
    });

    sock.on('error', (e) => finish(e));
    sock.bind(0, () => {
      const discBody = pbVarint(1, 1);
      sock.send(packClientPacket(0, discBody, deviceId), 27036, '127.0.0.1');
    });

    setTimeout(() => finish(new Error('Steam akış yanıtı zaman aşımına uğradı (20 sn)')), 20_000);
  });
}
