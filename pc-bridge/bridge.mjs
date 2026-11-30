// SteamLink-Tesla PC Köprüsü (v0.1 — %100 Açık Kaynak Node.js Betiği, .exe YOK!)
// Çalıştırma:
//   npm install
//   node bridge.mjs --server https://oyun.alanadin.com
//
// Görev:
//   1) Yerel bilgisayardaki resmi steam.exe'yi Steam Link UDP 27036 keşif paketiyle bulur.
//   2) Hostinger'a PC adını bildirir (heartbeat) ve SSE ile bağlantı isteği bekler.
//   3) Tarayıcı "Oynamaya Başla" dediğinde doğrudan WebRTC P2P (werift) kurar;
//      P2P kurulunca Hostinger sinyalleşme bağlantısı kapanır (0 Hostinger yükü!).

import dgram from 'node:dgram';
import os from 'node:os';
import crypto from 'node:crypto';
import { RTCPeerConnection, RTCSessionDescription, RTCIceCandidate } from 'werift';
import { startSteamPinPairing, loadSavedCreds } from './steam-auth.mjs';
import { requestSteamStream } from './steam-stream.mjs';

const args = process.argv.slice(2);
const serverIdx = args.indexOf('--server');
const SERVER_URL = (serverIdx >= 0 ? args[serverIdx + 1] : process.env.STEAMLINK_SERVER || 'https://breezy-dodgerblue-rabbit-18.hostingersite.com').replace(/\/$/, '');
const HOST_NAME = os.hostname();
const HOST_ID = crypto.createHash('sha256').update(HOST_NAME).digest('hex').slice(0, 16);

// Steam Remote Play Discovery Magic: 0xFFFFFFFF 0x214C5FA0 (APK libmain.so doğrulandı)
const STEAM_DISCOVERY_MAGIC = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x21, 0x4c, 0x5f, 0xa0]);
let steamFound = false;

function probeLocalSteam() {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    let done = false;
    const finish = (found) => {
      if (done) return;
      done = true;
      steamFound = found;
      try { sock.close(); } catch {}
      resolve(found);
    };

    // Minimal CMsgRemoteClientBroadcastHeader (msg_type=0 discovery) + boş body
    const header = Buffer.from([0x08, 0x01, 0x10, 0x00]);
    const body = Buffer.from([0x08, 0x01]);
    const pkt = Buffer.alloc(8 + 4 + header.length + 4 + body.length);
    STEAM_DISCOVERY_MAGIC.copy(pkt, 0);
    pkt.writeUInt32LE(header.length, 8);
    header.copy(pkt, 12);
    pkt.writeUInt32LE(body.length, 12 + header.length);
    body.copy(pkt, 16 + header.length);

    sock.on('message', (msg) => {
      if (msg.length > 8 && msg.subarray(0, 8).equals(STEAM_DISCOVERY_MAGIC)) {
        finish(true);
      }
    });
    sock.on('error', () => finish(false));
    sock.bind(0, () => {
      sock.send(pkt, 27036, '127.0.0.1');
    });
    setTimeout(() => finish(false), 1200);
  });
}

async function sendHeartbeat() {
  await probeLocalSteam();
  try {
    await fetch(`${SERVER_URL}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostId: HOST_ID, name: HOST_NAME, steamFound }),
    });
  } catch (e) {
    console.error('[heartbeat] hata:', e.message);
  }
}

async function listenSse(url, onEvent) {
  while (true) {
    try {
      const res = await fetch(url, { headers: { Accept: 'text/event-stream' } });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let ev = 'message', data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (data) {
            try { onEvent(ev, JSON.parse(data)); } catch {}
          }
        }
      }
    } catch (e) {
      console.error('[SSE] yeniden bağlanıyor:', e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function handleSession(roomId, mode = 'stream') {
  console.log(`[session] Yeni tarayıcı oturumu: ${roomId} (mod=${mode})`);

  if (mode === 'pair') {
    const { pin, promise } = startSteamPinPairing({
      deviceName: 'SteamLink-Tesla',
      onProgress: (msg) => console.log('[steam-pin]', msg),
    });
    console.log(`[steam-pin] Tarayıcıya PIN gönderildi: ${pin} — Windows Steam penceresinde bu kodu girin!`);
    await fetch(`${SERVER_URL}/api/room/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, from: 'host', type: 'pin_code', payload: { pin } }),
    }).catch(() => {});

    try {
      const creds = await promise;
      console.log(`[steam-pin] BAŞARILI! Steam eşleştirildi (steamId=${creds.steamId})`);
      await fetch(`${SERVER_URL}/api/room/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, from: 'host', type: 'pin_result', payload: { ok: true, steamId: creds.steamId } }),
      }).catch(() => {});
    } catch (e) {
      console.error('[steam-pin] HATA:', e.message);
      await fetch(`${SERVER_URL}/api/room/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, from: 'host', type: 'pin_result', payload: { ok: false, error: e.message } }),
      }).catch(() => {});
    }
    return;
  }

  const pc = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  });

  const abort = new AbortController();

  pc.connectionStateChange.subscribe((state) => {
    console.log(`[webrtc] Bağlantı durumu: ${state}`);
  });
  pc.iceConnectionStateChange.subscribe((state) => {
    console.log(`[webrtc] ICE durumu: ${state}`);
  });

  const pendingLocalIce = [];
  let answerSent = false;
  const sendLocalIce = async (candJson) => {
    await fetch(`${SERVER_URL}/api/room/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, from: 'host', type: 'ice', payload: candJson }),
    }).catch(() => {});
  };

  pc.onIceCandidate.subscribe(async (cand) => {
    if (!cand) return;
    const candJson = cand.toJSON();
    if (!answerSent) {
      pendingLocalIce.push(candJson);
      return;
    }
    await sendLocalIce(candJson);
  });

  pc.onDataChannel.subscribe((ch) => {
    console.log(`[webrtc] DataChannel açıldı: ${ch.label} — Hostinger sinyalleşme kapatılıyor (0 yük!)`);
    abort.abort();
    if (loadSavedCreds()) {
      console.log('[steam-stream] Yerel Steam akışı başlatılıyor (Big Picture)...');
      requestSteamStream({ maxWidth: 1920, maxHeight: 1080 })
        .then(({ port, sessionKey }) => {
          console.log(`[steam-stream] BAŞARILI! Steam akışı hazır -> UDP 127.0.0.1:${port} (sessionKey=${sessionKey.length} bayt)`);
        })
        .catch((e) => console.error('[steam-stream] HATA:', e.message));
    }
    ch.onMessage.subscribe((raw) => {
      const msg = typeof raw === 'string' ? raw : raw.toString('utf8');
      if (msg.includes('"t":"kd"') || msg.includes('"t":"md"')) {
        console.log('[input]', msg);
      }
    });
  });

  // Oda SSE'sinden tarayıcı offer ve ICE adaylarını al
  const pendingRemoteIce = [];
  let remoteDescSet = false;
  try {
    const res = await fetch(`${SERVER_URL}/api/room/events?roomId=${roomId}&role=host`, {
      signal: abort.signal,
      headers: { Accept: 'text/event-stream' },
    });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let ev = 'message', data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (ev !== 'signal' || !data) continue;
        const msg = JSON.parse(data);
        if (msg.type === 'offer') {
          console.log('[webrtc] Offer alındı, Answer hazırlanıyor...');
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp, msg.payload.type));
          remoteDescSet = true;
          while (pendingRemoteIce.length > 0) {
            await pc.addIceCandidate(new RTCIceCandidate(pendingRemoteIce.shift())).catch(() => {});
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await fetch(`${SERVER_URL}/api/room/signal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ roomId, from: 'host', type: 'answer', payload: { type: answer.type, sdp: answer.sdp } }),
          });
          answerSent = true;
          console.log('[webrtc] Answer gönderildi!');
          while (pendingLocalIce.length > 0) {
            await sendLocalIce(pendingLocalIce.shift());
          }
        } else if (msg.type === 'ice' && msg.payload && msg.payload.candidate) {
          if (!remoteDescSet) {
            pendingRemoteIce.push(msg.payload);
          } else {
            await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
          }
        }
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') console.error('[room] hata:', e.message);
  }
}

console.log(`SteamLink-Tesla Açık Kaynak PC Köprüsü v0.2`);
console.log(`PC: ${HOST_NAME} (${HOST_ID}) | Sunucu: ${SERVER_URL}`);
const saved = loadSavedCreds();
console.log(`Steam Eşleşme Durumu: ${saved ? `EŞLEŞMİŞ (steamId=${saved.steamId})` : 'Henüz eşleşmedi (tarayıcıdan PIN ile Eşleştir)'}`);
await sendHeartbeat();
console.log(`Yerel Steam (UDP 27036): ${steamFound ? 'BULUNDU!' : 'Henüz yanıt yok (Steam açık mı?)'}`);
setInterval(sendHeartbeat, 20_000);
listenSse(`${SERVER_URL}/api/host/events?hostId=${HOST_ID}`, (ev, data) => {
  if (ev === 'session_start' && data.roomId) handleSession(data.roomId, data.mode);
});
