// SteamLink-Tesla PC Bridge (Pure Node.js, zero .exe / .wasm / native addons)
// Usage:
//   npm install
//   node bridge.mjs --server https://your-hostinger-domain.com

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  MediaStream,
  MediaStreamTrack,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
  useH264,
  useOPUS,
} from 'werift';
import { H264RtpPacketizer, OpusRtpPacketizer, getOpusFrameSamples, splitAnnexBNals } from './rtp.mjs';
import { discoverLocalSteam } from './steam/discovery.mjs';
import { DEFAULT_AUTH_PATH, getHostAuth, pairDevice, removeHostAuth } from './steam/auth.mjs';
import { ERemoteDeviceStreamingResult } from './steam/proto.mjs';
import { startSteamSession } from './steam/session.mjs';

export const DEFAULT_SERVER_URL = 'https://breezy-dodgerblue-rabbit-18.hostingersite.com';
export const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
export const DEFAULT_USER_KEY_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '.user-key',
);
export const USER_KEY_REGEX = /^[a-zA-Z0-9_-]{3,48}$/;
const USER_KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const QUALITY_PRESETS = {
  fast: { width: 1280, height: 720, framerate: 60, maxBitrateKbps: 15000 },
  balanced: { width: 1920, height: 1080, framerate: 60, maxBitrateKbps: 20000 },
  beautiful: { width: 1920, height: 1080, framerate: 60, maxBitrateKbps: 35000 },
};

const CUSTOM_QUALITY_RE = /^(\d{3,4})x(\d{3,4})@(\d{2,3}):(\d{3,5})$/i;

export function resolveQualityPreset(quality) {
  if (typeof quality === 'string') {
    const trimmed = quality.trim();
    if (QUALITY_PRESETS[trimmed]) {
      return QUALITY_PRESETS[trimmed];
    }
    const match = CUSTOM_QUALITY_RE.exec(trimmed);
    if (match) {
      const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
      return {
        width: clamp(Number.parseInt(match[1], 10), 640, 3840),
        height: clamp(Number.parseInt(match[2], 10), 360, 2160),
        framerate: clamp(Number.parseInt(match[3], 10), 15, 120),
        maxBitrateKbps: clamp(Number.parseInt(match[4], 10), 1000, 50000),
      };
    }
  }
  return QUALITY_PRESETS.balanced;
}

export function createRtcPeerConnection(options = {}) {
  const { iceServers = DEFAULT_ICE_SERVERS } = options;
  return new RTCPeerConnection({
    iceServers,
    codecs: {
      video: [useH264()],
      audio: [useOPUS({ parameters: 'minptime=10;ptime=10;maxptime=20;useinbandfec=1;stereo=1;sprop-stereo=1' })],
    },
  });
}

/**
 * Normalize and dispatch a DataChannel JSON message (current + v0.1 short schema).
 */
export function dispatchInputMessage(msg, steamSession) {
  if (!msg || typeof msg !== 'object' || !steamSession) return false;

  const type = msg.type;
  if (type === 'gamepad' || msg.t === 'gp') {
    return steamSession.sendGamepadState({
      buttons: msg.buttons ?? msg.b ?? [],
      axes: msg.axes ?? msg.a ?? [],
    });
  }

  if (type === 'key') {
    if (msg.action === 'down') {
      return steamSession.sendKeyDown(msg.code ?? msg.scancode, msg.modifiers ?? 0, msg.keycode ?? 0);
    }
    if (msg.action === 'up') {
      return steamSession.sendKeyUp(msg.code ?? msg.scancode, msg.modifiers ?? 0, msg.keycode ?? 0);
    }
    return false;
  }
  if (msg.t === 'kd') {
    return steamSession.sendKeyDown(msg.code ?? msg.scancode, msg.modifiers ?? 0, msg.keycode ?? 0);
  }
  if (msg.t === 'ku') {
    return steamSession.sendKeyUp(msg.code ?? msg.scancode, msg.modifiers ?? 0, msg.keycode ?? 0);
  }

  if (type === 'mouse') {
    if (msg.action === 'move') {
      return steamSession.sendMouseMotion({ x: msg.x, y: msg.y, dx: msg.dx, dy: msg.dy });
    }
    if (msg.action === 'down') {
      return steamSession.sendMouseDown(msg.button ?? 0);
    }
    if (msg.action === 'up') {
      return steamSession.sendMouseUp(msg.button ?? 0);
    }
    if (msg.action === 'wheel') {
      return steamSession.sendMouseWheel(msg.dy ?? msg.deltaY ?? 0);
    }
    return false;
  }
  if (msg.t === 'mm') {
    return steamSession.sendMouseMotion({ x: msg.x, y: msg.y, dx: msg.dx, dy: msg.dy });
  }
  if (msg.t === 'md') {
    return steamSession.sendMouseDown(msg.btn ?? msg.button ?? 0);
  }
  if (msg.t === 'mu') {
    return steamSession.sendMouseUp(msg.btn ?? msg.button ?? 0);
  }

  return false;
}

function isAuthStreamingError(err) {
  if (!err) return false;
  const r = err.streamingResult;
  if (
    r === ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingUnauthorized ||
    r === ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingDenied
  ) {
    return true;
  }
  return /decrypt session key|unauthorized|denied/i.test(err.message || '');
}

/**
 * Create a self-contained WebRTC <-> Steam Remote Play bridge session.
 * Can be driven by signaling SSE in `handleSession` or directly in loopback/e2e tests.
 */
export function createBridgeSession(options = {}) {
  const {
    hostName = os.hostname(),
    authFilePath = DEFAULT_AUTH_PATH,
    mode = 'stream',
    quality = 'balanced',
    iceServers = DEFAULT_ICE_SERVERS,
    discoverHost = () => discoverLocalSteam({ timeoutMs: 1500 }),
    pairDeviceFn = pairDevice,
    startSteamSessionFn = startSteamSession,
    onClosed,
  } = options;

  const qualityCfg = resolveQualityPreset(quality);
  const pc = createRtcPeerConnection({ iceServers });
  const videoTrack = new MediaStreamTrack({ kind: 'video' });
  const audioTrack = new MediaStreamTrack({ kind: 'audio' });
  // Keep video and audio in separate MediaStreams so Chrome never holds back audio for A/V lip-sync.
  const videoStream = new MediaStream();
  const audioStream = new MediaStream();
  videoStream.addTrack(videoTrack);
  audioStream.addTrack(audioTrack);
  const videoSender = pc.addTrack(videoTrack, videoStream);
  const audioSender = pc.addTrack(audioTrack, audioStream);

  const h264Packetizer = new H264RtpPacketizer({
    mtu: 1200,
    fps: qualityCfg.framerate,
  });
  const opusPacketizer = new OpusRtpPacketizer({
    samplesPerFrame: 960,
  });

  let controlChannel = null;
  let inputChannel = null;
  let steamSession = null;
  let cachedHost = options.host ?? null;
  let pairingAbort = null;
  let pairingInFlight = false;
  let steamStarting = false;
  let flowStarted = false;
  let cleanedUp = false;
  let disconnectTimer = null;
  let streamStartMs = 0;
  let lastVideoTs = -1;
  let sentCodecData = false;
  let audioMuted = false;
  let isFirstAudioPacket = true;
  let opusFrameLogCount = 0;

  const sendControl = (obj) => {
    const payload = JSON.stringify(obj);
    if (controlChannel && controlChannel.readyState === 'open') {
      controlChannel.send(payload);
      return true;
    }
    if (inputChannel && inputChannel.readyState === 'open') {
      inputChannel.send(payload);
      return true;
    }
    return false;
  };

  videoSender.onPictureLossIndication.subscribe(() => {
    steamSession?.requestKeyframe();
  });

  const emitH264Frame = (frameData) => {
    if (cleanedUp || videoTrack.stopped) return;
    if (!streamStartMs) streamStartMs = performance.now();
    const elapsed90k = Math.round((performance.now() - streamStartMs) * 90);
    const ts = (elapsed90k <= lastVideoTs ? lastVideoTs + 1 : elapsed90k) >>> 0;
    lastVideoTs = ts;

    const packets = h264Packetizer.packetizeFrame(frameData, { timestamp: ts });
    for (const pkt of packets) {
      videoTrack.writeRtp(pkt);
    }
  };

  const emitOpusFrame = (audioData) => {
    if (cleanedUp || audioTrack.stopped || audioMuted) return;
    if (!audioData || audioData.length === 0) return;

    // Strictly derive RTP timestamp increment from the Opus TOC duration (e.g. 480 for 10ms, 960 for 20ms)
    // instead of Steam's raw timestamp, avoiding clock-scale mismatch that inflates Chrome's jitter buffer.
    const samples = getOpusFrameSamples(audioData, opusPacketizer.clockRate) || opusPacketizer.samplesPerFrame;
    if (opusFrameLogCount < 3) {
      opusFrameLogCount += 1;
      const tocHex = `0x${audioData[0].toString(16).padStart(2, '0')}`;
      const durationMs = Number(((samples / opusPacketizer.clockRate) * 1000).toFixed(2));
      console.log(
        `[steam-audio] Opus kare #${opusFrameLogCount}: ${audioData.length} bayt, TOC=${tocHex}, samples=${samples} (${durationMs}ms)`,
      );
    }

    const marker = isFirstAudioPacket;
    const pkt = opusPacketizer.packetizeFrame(audioData, {
      samples,
      marker,
    });
    if (pkt) {
      isFirstAudioPacket = false;
      audioTrack.writeRtp(pkt);
    }
  };

  const hasFixedHost = Boolean(options.host);
  const ensureHost = async (forceRefresh = false) => {
    if (hasFixedHost) return cachedHost;
    if (!forceRefresh && cachedHost) return cachedHost;
    cachedHost = await discoverHost();
    return cachedHost;
  };

  const attachSteamSession = (session) => {
    steamSession = session;
    streamStartMs = performance.now();
    lastVideoTs = -1;
    sentCodecData = false;
    isFirstAudioPacket = true;
    opusFrameLogCount = 0;

    let firstVideoLogged = false;
    let firstAudioLogged = false;
    const kfTimers = [];
    const clearKfTimers = () => {
      while (kfTimers.length > 0) clearTimeout(kfTimers.pop());
    };
    for (const delayMs of [1500, 3500]) {
      const t = setTimeout(() => {
        if (!firstVideoLogged && !cleanedUp && steamSession === session) {
          session.requestKeyframe?.();
        }
      }, delayMs);
      if (typeof t.unref === 'function') t.unref();
      kfTimers.push(t);
    }

    session.on('videoConfig', (cfg) => {
      console.log(`[steam] Video kanalı: ${cfg?.width ?? '?'}x${cfg?.height ?? '?'} codec=${cfg?.codec ?? '?'}`);
      if (!sentCodecData && cfg?.codecData && cfg.codecData.length > 0) {
        sentCodecData = true;
        const nals = splitAnnexBNals(cfg.codecData);
        const ts = Math.round((performance.now() - streamStartMs) * 90) >>> 0;
        for (const nal of nals) {
          const pkts = h264Packetizer.packetizeNal(nal, { timestamp: ts, marker: false });
          for (const pkt of pkts) {
            videoTrack.writeRtp(pkt);
          }
        }
      }
      session.requestKeyframe?.();
    });

    session.on('video', ({ data }) => {
      if (!firstVideoLogged) {
        firstVideoLogged = true;
        clearKfTimers();
        console.log(`[steam] İlk H.264 video karesi alındı (${data?.length || 0} bayt) -> WebRTC RTP aktarılıyor`);
      }
      emitH264Frame(data);
    });

    session.on('audio', ({ data }) => {
      if (!firstAudioLogged) {
        firstAudioLogged = true;
        console.log(`[steam] İlk Opus ses karesi alındı (${data?.length || 0} bayt) -> WebRTC RTP aktarılıyor`);
      }
      emitOpusFrame(data);
    });

    session.on('rumble', ({ strong = 0, weak = 0, durationMs = 200 } = {}) => {
      sendControl({
        type: 'rumble',
        strong,
        weak,
        durationMs,
      });
    });

    session.on('error', (err) => {
      console.error('[steam] oturum hatası:', err.message);
    });

    session.on('close', () => {
      clearKfTimers();
      if (steamSession === session) {
        steamSession = null;
      }
    });
  };

  const startSteam = async (host, authEntry) => {
    if (cleanedUp || steamStarting || steamSession) return;
    steamStarting = true;
    try {
      const secretKey = Buffer.from(authEntry.secretKeyHex, 'hex');
      console.log(`[steam] Akış isteniyor: ${host.hostname || host.address} (client_id=${host.client_id})`);
      const session = await startSteamSessionFn({
        host,
        secretKey,
        clientId: authEntry.clientId,
        steamId: authEntry.steamId,
        width: qualityCfg.width,
        height: qualityCfg.height,
        framerate: qualityCfg.framerate,
        maxBitrateKbps: qualityCfg.maxBitrateKbps,
        onProgress: (ev) => {
          console.log(`[steam] durum=${ev.state}${ev.result !== undefined ? ` result=${ev.result}` : ''}${ev.port ? ` port=${ev.port}` : ''}`);
        },
      });
      if (cleanedUp) {
        session.close('bridge_already_closed');
        return;
      }
      attachSteamSession(session);
      console.log(`[steam] Akış başladı: ${host.hostname || host.address} (${qualityCfg.width}x${qualityCfg.height}@${qualityCfg.framerate})`);
    } catch (err) {
      if (cleanedUp) return;
      if (isAuthStreamingError(err)) {
        await removeHostAuth(host, authFilePath).catch(() => {});
        sendControl({
          type: 'pin_required',
          host: host.hostname || hostName,
          message: 'Steam eşleştirme anahtarı geçersiz. 4 haneli yeni bir PIN girip PC’de onaylayın:',
        });
      } else {
        console.error('[steam] Akış başlatılamadı:', err.message);
        sendControl({
          type: 'pin_error',
          error: `Steam akışı başlatılamadı: ${err.message}`,
        });
      }
    } finally {
      steamStarting = false;
    }
  };

  const beginFlow = async () => {
    if (flowStarted || cleanedUp) return;
    flowStarted = true;

    const host = await ensureHost(true);
    if (cleanedUp) return;

    if (!host) {
      sendControl({
        type: 'pin_error',
        error: 'Yerel Steam istemcisi (UDP 27036) bulunamadı. PC’de Steam açık mı?',
      });
      return;
    }

    const hostAuth = await getHostAuth(host, authFilePath);
    if (cleanedUp) return;

    if (mode === 'pair' || !hostAuth?.secretKeyHex) {
      sendControl({
        type: 'pin_required',
        host: host.hostname || hostName,
        message: `${host.hostname || hostName} için 4 haneli PIN girin ve PC’deki Steam penceresinde onaylayın:`,
      });
      return;
    }

    await startSteam(host, hostAuth);
  };

  const handlePinSubmit = async (pin) => {
    const cleanPin = String(pin ?? '').trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      sendControl({ type: 'pin_error', error: 'PIN 4 haneli rakam olmalıdır.' });
      return;
    }

    const host = await ensureHost(true);
    if (!host) {
      sendControl({ type: 'pin_error', error: 'Yerel Steam bulunamadı.' });
      return;
    }

    if (pairingInFlight && pairingAbort) {
      pairingAbort.abort();
    }
    pairingAbort = new AbortController();
    pairingInFlight = true;

    try {
      console.log(`[steam-pin] Tarayıcıdan PIN alındı (${cleanPin}), yerel Steam ile eşleştiriliyor...`);
      const result = await pairDeviceFn({
        host,
        pin: cleanPin,
        deviceName: `SteamLink-${hostName}`,
        authFilePath,
        signal: pairingAbort.signal,
        onProgress: (ev) => {
          console.log(`[steam-pin] durum=${ev.state}${ev.result !== undefined ? ` result=${ev.result}` : ''}`);
        },
      });
      if (cleanedUp) return;

      console.log(`[steam-pin] Eşleştirme BAŞARILI! (steamId=${result.steamId})`);
      sendControl({ type: 'pin_ok', host: host.hostname || hostName });

      if (mode === 'stream') {
        await startSteam(host, {
          clientId: result.clientId,
          steamId: result.steamId,
          secretKeyHex: result.secretKey.toString('hex'),
        });
      }
    } catch (err) {
      if (err?.name === 'AbortError' || cleanedUp) return;
      sendControl({
        type: 'pin_error',
        error: err?.message || 'PIN doğrulanamadı. Tekrar deneyin.',
      });
    } finally {
      pairingInFlight = false;
    }
  };

  const handleChannelMessage = (raw, sourceChannel = null) => {
    let msg;
    try {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') {
      const pong = { type: 'pong', ts: msg.ts };
      if (sourceChannel && sourceChannel.readyState === 'open') {
        sourceChannel.send(JSON.stringify(pong));
      } else {
        sendControl(pong);
      }
      return;
    }

    if (msg.type === 'audio_mute') {
      const nextMuted = Boolean(msg.muted);
      if (audioMuted && !nextMuted) {
        isFirstAudioPacket = true;
      }
      audioMuted = nextMuted;
      return;
    }

    if (msg.type === 'pin_submit') {
      void handlePinSubmit(msg.pin);
      return;
    }

    dispatchInputMessage(msg, steamSession);
  };

  const registerChannel = (ch) => {
    if (ch.label === 'control' || (!controlChannel && ch.label !== 'input')) {
      controlChannel = ch;
    } else if (ch.label === 'input') {
      inputChannel = ch;
    }

    let opened = false;
    const onOpen = () => {
      if (opened) return;
      opened = true;
      if (!flowStarted) {
        // Give the peer a brief tick in case 'input' opens just before 'control'
        const t = setTimeout(() => {
          void beginFlow();
        }, 25);
        if (typeof t.unref === 'function') t.unref();
      }
    };

    ch.stateChanged.subscribe((state) => {
      if (state === 'open') onOpen();
      if (state === 'closed' && ch === controlChannel) {
        cleanup('control_channel_closed');
      }
    });

    if (ch.readyState === 'open') {
      onOpen();
    }

    ch.onMessage.subscribe((raw) => handleChannelMessage(raw, ch));
  };

  const cleanup = (reason = 'session_cleanup') => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (disconnectTimer) {
      clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }
    if (pairingAbort) {
      try { pairingAbort.abort(); } catch {}
      pairingAbort = null;
    }
    if (steamSession) {
      try { steamSession.close(reason, { stopGame: false }); } catch {}
      steamSession = null;
    }
    try { videoTrack.stop(); } catch {}
    try { audioTrack.stop(); } catch {}
    try { pc.close(); } catch {}
    onClosed?.(reason);
  };

  pc.onDataChannel.subscribe(registerChannel);

  pc.connectionStateChange.subscribe((state) => {
    console.log(`[webrtc] Bağlantı durumu: ${state}`);
    if (state === 'connected') {
      if (disconnectTimer) {
        clearTimeout(disconnectTimer);
        disconnectTimer = null;
      }
    } else if (state === 'failed' || state === 'closed') {
      cleanup(`webrtc_${state}`);
    } else if (state === 'disconnected') {
      if (!disconnectTimer) {
        disconnectTimer = setTimeout(() => cleanup('webrtc_disconnected_timeout'), 3000);
        if (typeof disconnectTimer.unref === 'function') disconnectTimer.unref();
      }
    }
  });

  pc.iceConnectionStateChange.subscribe((state) => {
    console.log(`[webrtc] ICE durumu: ${state}`);
    if (state === 'failed' || state === 'closed') {
      cleanup(`ice_${state}`);
    }
  });

  return {
    pc,
    videoTrack,
    audioTrack,
    videoSender,
    audioSender,
    videoStream,
    audioStream,
    mediaStream: videoStream,
    h264Packetizer,
    opusPacketizer,
    get steamSession() {
      return steamSession;
    },
    get controlChannel() {
      return controlChannel;
    },
    get inputChannel() {
      return inputChannel;
    },
    get audioMuted() {
      return audioMuted;
    },
    sendControl,
    cleanup,
  };
}

export function sanitizeUserKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return USER_KEY_REGEX.test(trimmed) ? trimmed : null;
}

export function generateUserKey() {
  const bytes = crypto.randomBytes(6);
  let code = 'SL-';
  for (let i = 0; i < 6; i++) {
    code += USER_KEY_ALPHABET[bytes[i] % USER_KEY_ALPHABET.length];
  }
  return code;
}

export function parseArgs(argv = process.argv.slice(2)) {
  const args = Array.isArray(argv) ? argv : [];
  let rawServer = process.env.STEAMLINK_SERVER || DEFAULT_SERVER_URL;
  let rawAuthFile = null;
  let rawUser = process.env.STEAMLINK_USER || null;
  let rawUserKeyFile = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--server' && i + 1 < args.length) {
      rawServer = args[++i];
    } else if (arg.startsWith('--server=')) {
      rawServer = arg.slice('--server='.length);
    } else if (arg === '--auth-file' && i + 1 < args.length) {
      rawAuthFile = args[++i];
    } else if (arg.startsWith('--auth-file=')) {
      rawAuthFile = arg.slice('--auth-file='.length);
    } else if ((arg === '--user' || arg === '-u') && i + 1 < args.length) {
      rawUser = args[++i];
    } else if (arg.startsWith('--user=')) {
      rawUser = arg.slice('--user='.length);
    } else if (arg.startsWith('-u=')) {
      rawUser = arg.slice('-u='.length);
    } else if (arg === '--user-key-file' && i + 1 < args.length) {
      rawUserKeyFile = args[++i];
    } else if (arg.startsWith('--user-key-file=')) {
      rawUserKeyFile = arg.slice('--user-key-file='.length);
    }
  }

  const serverUrl = String(rawServer || DEFAULT_SERVER_URL).replace(/\/$/, '');
  const authFilePath = rawAuthFile ? path.resolve(rawAuthFile) : DEFAULT_AUTH_PATH;
  const userKeyFilePath = rawUserKeyFile ? path.resolve(rawUserKeyFile) : DEFAULT_USER_KEY_PATH;
  const userKey = sanitizeUserKey(rawUser);

  return { serverUrl, authFilePath, userKeyFilePath, userKey };
}

export function resolveUserKey(argv = process.argv.slice(2), keyFilePath) {
  const parsed = parseArgs(argv);
  if (parsed.userKey) {
    return parsed.userKey;
  }

  const resolvedFile = keyFilePath ? path.resolve(keyFilePath) : parsed.userKeyFilePath;
  try {
    const existing = sanitizeUserKey(fs.readFileSync(resolvedFile, 'utf8'));
    if (existing) return existing;
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }

  const generated = generateUserKey();
  fs.mkdirSync(path.dirname(resolvedFile), { recursive: true });
  fs.writeFileSync(resolvedFile, `${generated}\n`, { encoding: 'utf8', mode: 0o600 });
  return generated;
}

async function sendHeartbeat({ serverUrl, userKey, hostId, hostName }) {
  const host = await discoverLocalSteam({ timeoutMs: 1200 }).catch(() => null);
  const steamFound = Boolean(host);
  try {
    await fetch(`${serverUrl}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey,
        hostId,
        name: host?.hostname || hostName,
        steamFound,
      }),
    });
  } catch (e) {
    console.error('[heartbeat] hata:', e.message);
  }
  return host;
}

async function listenSse(url, onEvent, signal) {
  while (!signal?.aborted) {
    try {
      const res = await fetch(url, {
        signal,
        headers: { Accept: 'text/event-stream' },
      });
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
          let ev = 'message';
          let data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (data) {
            try {
              onEvent(ev, JSON.parse(data));
            } catch {}
          }
        }
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
      console.error('[SSE] yeniden bağlanıyor:', e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

let activeBridgeSession = null;

export async function handleSession(roomId, sessionOpts = {}) {
  const { serverUrl = DEFAULT_SERVER_URL, authFilePath = DEFAULT_AUTH_PATH, mode = 'stream', quality = 'balanced' } = sessionOpts;
  console.log(`[session] Yeni tarayıcı oturumu: ${roomId} (mode=${mode}, quality=${quality})`);

  if (activeBridgeSession) {
    activeBridgeSession.cleanup('superseded_by_new_session');
    activeBridgeSession = null;
  }

  const abort = new AbortController();
  const bridge = createBridgeSession({
    authFilePath,
    mode,
    quality,
    onClosed: () => {
      abort.abort();
      if (activeBridgeSession === bridge) {
        activeBridgeSession = null;
      }
    },
  });
  activeBridgeSession = bridge;

  const pendingLocalIce = [];
  let answerSent = false;
  const sendLocalIce = async (candJson) => {
    await fetch(`${serverUrl}/api/room/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, from: 'host', type: 'ice', payload: candJson }),
    }).catch(() => {});
  };

  bridge.pc.onIceCandidate.subscribe(async (cand) => {
    if (!cand) return;
    const candJson = cand.toJSON();
    if (!answerSent) {
      pendingLocalIce.push(candJson);
      return;
    }
    await sendLocalIce(candJson);
  });

  // Close Hostinger signaling SSE once DataChannel opens (0 signaling load during play)
  bridge.pc.onDataChannel.subscribe((ch) => {
    const closeSignaling = () => {
      console.log(`[webrtc] DataChannel açıldı: ${ch.label} — Hostinger sinyalleşme kapatılıyor`);
      abort.abort();
    };
    if (ch.readyState === 'open') {
      closeSignaling();
    } else {
      ch.stateChanged.subscribe((state) => {
        if (state === 'open') closeSignaling();
      });
    }
  });

  const pendingRemoteIce = [];
  let remoteDescSet = false;
  try {
    const res = await fetch(`${serverUrl}/api/room/events?roomId=${roomId}&role=host`, {
      signal: abort.signal,
      headers: { Accept: 'text/event-stream' },
    });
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
        let ev = 'message';
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (ev !== 'signal' || !data) continue;
        const msg = JSON.parse(data);
        if (msg.type === 'offer' && msg.payload) {
          console.log('[webrtc] Offer alındı, Answer hazırlanıyor...');
          await bridge.pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp, msg.payload.type));
          remoteDescSet = true;
          while (pendingRemoteIce.length > 0) {
            await bridge.pc.addIceCandidate(new RTCIceCandidate(pendingRemoteIce.shift())).catch(() => {});
          }
          const answer = await bridge.pc.createAnswer();
          await bridge.pc.setLocalDescription(answer);
          await fetch(`${serverUrl}/api/room/signal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              roomId,
              from: 'host',
              type: 'answer',
              payload: { type: answer.type, sdp: answer.sdp },
            }),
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
            await bridge.pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
          }
        }
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      console.error('[room] hata:', e.message);
    }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const { serverUrl, authFilePath, userKeyFilePath } = parseArgs(argv);
  const userKey = resolveUserKey(argv, userKeyFilePath);
  const hostName = os.hostname();
  const hostId = crypto.createHash('sha256').update(hostName).digest('hex').slice(0, 16);

  console.log('SteamLink-Tesla Açık Kaynak PC Köprüsü v0.2');
  console.log(`PC: ${hostName} (${hostId}) | Sunucu: ${serverUrl}`);
  console.log(`Kullanıcı Kodu: ${userKey}`);
  console.log(`Tarayıcı / Tesla URL: ${serverUrl}/?u=${userKey}`);

  const host = await sendHeartbeat({ serverUrl, userKey, hostId, hostName });
  console.log(
    `Yerel Steam (UDP 27036): ${host ? `BULUNDU (${host.hostname || 'Steam'})` : 'Henüz yanıt yok (Steam açık mı?)'}`,
  );

  const hbTimer = setInterval(() => {
    void sendHeartbeat({ serverUrl, userKey, hostId, hostName });
  }, 20_000);
  if (typeof hbTimer.unref === 'function') hbTimer.unref();

  const sseAbort = new AbortController();
  process.on('SIGINT', () => {
    sseAbort.abort();
    activeBridgeSession?.cleanup('sigint');
    process.exit(0);
  });

  await listenSse(
    `${serverUrl}/api/host/events?u=${encodeURIComponent(userKey)}&hostId=${hostId}`,
    (ev, data) => {
      if (ev === 'session_start' && data?.roomId) {
        void handleSession(data.roomId, {
          serverUrl,
          authFilePath,
          mode: data.mode || 'stream',
          quality: data.quality || 'balanced',
        });
      }
    },
    sseAbort.signal,
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  void main();
}
