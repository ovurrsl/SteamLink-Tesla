// Steam Link Akış Başlatma (v0.3 — %100 Saf Açık Kaynak Node.js, .exe YOK!)
// Kaynak protokol: mariotaku/ihslib src/client/streaming.c
// Görev:
//   1) 127.0.0.1:27036'dan Steam host client_id bilgisini alır.
//   2) Kayıtlı steam_creds.json ile k_ERemoteDeviceStreamingRequest (5) gönderir.
//   3) k_ERemoteDeviceProofRequest (7) -> k_ERemoteDeviceProofResponse (8) şifreli yanıtlar.
//   4) k_ERemoteDeviceStreamingResponse (6) ile Steam Big Picture'ı başlatıp UDP port + sessionKey alır.

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import {
  pbVarint,
  pbBytes,
  packSteamPacket,
  unpackSteamPacket,
  steamSymmetricEncrypt,
  steamSymmetricDecrypt,
  loadSavedCreds,
} from './steam-auth.mjs';

export function requestSteamStream({ maxWidth = 1920, maxHeight = 1080 } = {}) {
  const creds = loadSavedCreds();
  if (!creds) {
    return Promise.reject(new Error('Steam henüz eşleştirilmedi. Önce tarayıcıdan "PIN ile Eşleştir" yapın.'));
  }

  const deviceId = BigInt(creds.deviceId);
  const deviceToken = Buffer.from(creds.deviceToken, 'hex');
  const secretKey = Buffer.from(creds.secretKey, 'hex');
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
      // CMsgRemoteDeviceStreamingRequest (msg_type = 5)
      const body = Buffer.concat([
        pbVarint(1, requestId),
        pbVarint(2, maxWidth),
        pbVarint(3, maxHeight),
        pbVarint(4, 2),            // stereo Opus
        pbVarint(6, 1),            // stream_desktop = true
        pbBytes(7, deviceToken),
        pbVarint(9, 1),            // enable_video_streaming = true
        pbVarint(10, 1),           // enable_audio_streaming = true
        pbVarint(11, 1),           // enable_input_streaming = true
        pbVarint(13, hostClientId),
        pbVarint(14, 1),           // supported_transport = k_EStreamTransportUDP (1)
        pbVarint(15, 0),           // restricted = false
        pbVarint(16, 4),           // form_factor = TV (4)
        pbVarint(20, 0),           // stream_interface = Default/BigPicture (0)
      ]);
      sock.send(packSteamPacket(5, body, deviceId, deviceToken), 27036, '127.0.0.1');
    }

    sock.on('message', (msg) => {
      const p = unpackSteamPacket(msg);
      if (!p) return;

      // 1) Status yanıtından hostClientId al
      if (p.msgType === 1 && hostClientId === null && p.header[1] !== undefined) {
        hostClientId = p.header[1];
        sendStreamingRequest();
        reqTimer = setInterval(sendStreamingRequest, 3000);
        return;
      }

      // 2) k_ERemoteDeviceProofRequest (7) -> challenge şifrele ve (8) gönder
      if (p.msgType === 7 && Number(p.body[2]) === requestId) {
        const challenge = p.body[1];
        const encrypted = steamSymmetricEncrypt(challenge, secretKey);
        const respBody = Buffer.concat([
          pbBytes(1, encrypted),
          pbVarint(2, requestId),
        ]);
        sock.send(packSteamPacket(8, respBody, deviceId, deviceToken), 27036, '127.0.0.1');
        return;
      }

      // 3) k_ERemoteDeviceStreamingResponse (6)
      if (p.msgType === 6 && Number(p.body[1]) === requestId) {
        const result = Number(p.body[2] ?? -1);
        if (result === 1) return; // InProgress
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
      // Önce keşif (msg_type = 0) atıp hostClientId'yi al
      const discBody = pbVarint(1, 1);
      sock.send(packSteamPacket(0, discBody, deviceId, deviceToken), 27036, '127.0.0.1');
    });

    setTimeout(() => finish(new Error('Steam akış yanıtı zaman aşımına uğradı (15 sn)')), 15_000);
  });
}
