import test from 'node:test';
import assert from 'node:assert/strict';
import { RtpHeader, RtpPacket, RTCPeerConnection, MediaStreamTrack } from 'werift';

process.env.STEAMLINK_NO_AUTO_LISTEN = '1';

const { createServer } = await import('../../server/index.mjs');
import {
  CFrameStatsListMsg,
  CStreamingServerConfig,
  CSetSupportedColorspacesMsg,
  CVideoFrameHeader,
  CStreamVideoOverflowMsg,
  CCaptureFailedMsg,
  CSystemSuspendMsg,
  CSetTitleMsg,
  CMsgRemoteDeviceStreamingRequest,
  EStreamBitrate,
  EFrameAccumulatedStat,
  EStreamChannel,
  EStreamControlMessage,
  ERemoteDeviceStreamingResult,
  encodeMessage,
  decodeMessage,
  decodeBroadcastPacket,
} from '../steam/proto.mjs';
import {
  SteamSession,
  PacketType,
  parseSessionPacket,
  streamingResultToTurkish,
  captureFailedReasonToTurkish,
  framerateLimiterLabels,
} from '../steam/session.mjs';
import { encryptControlPayload } from '../steam/crypto.mjs';
import { ExtendedNackCache, installExtendedNackCache } from '../rtp-nack.mjs';
import { RtpPacer } from '../rtp.mjs';
import { createRtcPeerConnection, dispatchInputMessage } from '../bridge.mjs';
import {
  detectTeslaHardware,
  viewportToStreamSize,
  nextBitrateKbps,
  RESOLUTION_LADDER,
  createAbrController,
} from '../../web/stream-prefs.js';
import {
  GAMEPAD_BINARY_MAGIC,
  GAMEPAD_BINARY_BYTE_LENGTH,
  isTeslaVirtualGamepad,
  normalizeGamepad,
  encodeGamepadBinary,
  decodeGamepadBinary,
} from '../../web/gamepad-map.js';

function makePacket(seqNum, payloadByte = 0x55) {
  const header = new RtpHeader({
    sequenceNumber: seqNum,
    timestamp: seqNum * 3000,
    ssrc: 0x12345678,
    payloadType: 96,
    marker: true,
  });
  return new RtpPacket(header, Buffer.from([payloadByte, seqNum & 0xff]));
}

test('P0-3: proto.mjs includes complete steammessages_remoteplay enums & messages', () => {
  assert.equal(EStreamBitrate.k_EStreamBitrateAutomatic, -1);
  assert.equal(EStreamBitrate.k_EStreamBitrateUnlimited, 0);
  assert.equal(EFrameAccumulatedStat.k_EFrameStatPingTimeMS, 14);
  assert.equal(EFrameAccumulatedStat.k_EFrameStatPacketLossPercentage, 18);
  assert.equal(ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSuccess, 0);
  assert.equal(ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingBusy, 4);
  assert.equal(EStreamControlMessage.k_EStreamControlSetTargetFramerate, 69);
  assert.equal(EStreamControlMessage.k_EStreamControlShowOnScreenKeyboard, 136);
  assert.equal(EStreamControlMessage.k_EStreamControlCaptureFailed, 147);

  const statsBuf = encodeMessage(CFrameStatsListMsg, {
    data_type: 2,
    latest_frame_id: 42,
    accumulated_stats: [
      { stat_type: EFrameAccumulatedStat.k_EFrameStatPingTimeMS, count: 1, average: 18, stddev: 0 },
      { stat_type: EFrameAccumulatedStat.k_EFrameStatPacketLossPercentage, count: 1, average: 0.5, stddev: 0 },
    ],
  });
  const decodedStats = decodeMessage(CFrameStatsListMsg, statsBuf);
  assert.equal(decodedStats.latest_frame_id, 42);
  assert.equal(decodedStats.accumulated_stats.length, 2);

  for (const [Type, sample] of [
    [CStreamingServerConfig, { change_desktop_resolution: true, enable_hardware_encoding: true }],
    [CSetSupportedColorspacesMsg, { colorspaces: [3, 1] }],
    [CVideoFrameHeader, { frame_id: 99, encoder_bitrate_kbps: 15000 }],
    [CStreamVideoOverflowMsg, { reason: 1 }],
    [CCaptureFailedMsg, { reason: 3 }],
    [CSystemSuspendMsg, {}],
  ]) {
    const encoded = encodeMessage(Type, sample);
    const decoded = decodeMessage(Type, encoded);
    assert.ok(decoded && typeof decoded === 'object');
  }
});

test('P0-5 & P0-1: Tesla hardware detection, dpr/MCU viewport scaling, REMB/TWCC & ABR ladder', () => {
  const mcu2 = detectTeslaHardware('Mozilla/5.0 (X11; GNU/Linux) QtCarBrowser Chrome/96.0.4664.110', 1, 4);
  assert.equal(mcu2.isTesla, true);
  assert.equal(mcu2.isMcu2, true);
  assert.equal(mcu2.defaultRumble, false);
  assert.equal(mcu2.maxWidth, 1280);

  const mcu3 = detectTeslaHardware('Mozilla/5.0 (X11; Linux x86_64) Tesla/2026 Chrome/120.0.0.0', 2, 8);
  assert.equal(mcu3.isTesla, true);
  assert.equal(mcu3.isMcu3, true);
  assert.equal(mcu3.defaultRumble, false);
  assert.equal(mcu3.maxWidth, 1920);

  // 2026.26+ Chromium 148 stripped "Tesla" from UA (DPR 1.53, 1254x784 / 773x601, deviceMemory 2, WebGL GPU)
  const mcu3UaLess = detectTeslaHardware(
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
    1.53,
    4,
    { width: 1254, height: 784, deviceMemory: 2, coarsePointer: true, gpuRenderer: 'ANGLE (AMD, AMD Radeon Graphics, OpenGL 4.6)' },
  );
  assert.equal(mcu3UaLess.isTesla, true);
  assert.equal(mcu3UaLess.isMcu3, true);
  assert.equal(mcu3UaLess.isMcu2, false);

  const mcu2UaLess = detectTeslaHardware(
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
    1.53,
    4,
    { width: 773, height: 601, deviceMemory: 2, coarsePointer: true, gpuRenderer: 'Mesa Intel(R) HD Graphics 505 (APL 3)' },
  );
  assert.equal(mcu2UaLess.isTesla, true);
  assert.equal(mcu2UaLess.isMcu2, true);
  assert.equal(mcu2UaLess.isMcu3, false);

  // Regular Linux desktop (fine pointer) and Android mobile must NOT be misclassified as Tesla
  const linuxDesktop = detectTeslaHardware(
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/148.0.0.0 Safari/537.36',
    1,
    16,
    { width: 1920, height: 1080, deviceMemory: 8, coarsePointer: false, gpuRenderer: 'AMD Radeon RX 7800 XT' },
  );
  assert.equal(linuxDesktop.isTesla, false);

  assert.deepEqual(viewportToStreamSize(960, 600, { dpr: 2, mcuHint: 'mcu3' }), { width: 1920, height: 1200 });
  assert.deepEqual(viewportToStreamSize(960, 600, { dpr: 2, mcuHint: 'mcu2' }), { width: 1280, height: 720 });
  assert.deepEqual(viewportToStreamSize(1280, 800, { dpr: 2, dataSaver: true }), { width: 1254, height: 784 });

  // REMB/TWCC caps ceiling
  assert.equal(nextBitrateKbps({ current: 20000, lossPct: 0, rttMs: 25, rembKbps: 10000, twccKbps: 15000 }), 9000);

  const abr = createAbrController({
    initialBitrateKbps: 20000,
    minBitrateKbps: 3000,
    maxBitrateKbps: 35000,
    dropCooldownMs: 5000,
    increaseIntervalMs: 2000,
    restoreCleanMs: 30000,
  });
  abr.setBaseResolution(1920, 1080);

  // 3 severe drops trigger resolution ladder downshift (1920x1080 -> 1600x900)
  let t = 1000;
  let r = abr.update({ lossPct: 6, rttMs: 60, nowMs: t });
  assert.equal(r.bitrateKbps, 14000);
  t += 1000;
  r = abr.update({ lossPct: 6, rttMs: 60, nowMs: t });
  assert.equal(r.bitrateKbps, 9800);
  t += 1000;
  r = abr.update({ lossPct: 6, rttMs: 60, nowMs: t });
  assert.equal(r.resolutionChanged, true);
  assert.deepEqual(r.resolution, RESOLUTION_LADDER[1]);

  // Cooldown prevents instant AIMD increase at t + 1000ms
  t += 1000;
  const blocked = abr.update({ lossPct: 0, rttMs: 30, nowMs: t });
  assert.equal(blocked.bitrateChanged, false);

  // After 5s cooldown, AIMD increases by ~5%
  t += 5500;
  const ramped = abr.update({ lossPct: 0, rttMs: 30, nowMs: t });
  assert.equal(ramped.bitrateChanged, true);
  assert.ok(ramped.bitrateKbps > blocked.bitrateKbps);

  // Clean for 30s restores base resolution ladder step
  t += 31000;
  const restored = abr.update({ lossPct: 0, rttMs: 25, nowMs: t });
  assert.equal(restored.resolutionChanged, true);
  assert.deepEqual(restored.resolution, RESOLUTION_LADDER[0]);
});

test('P0-4 & P2-2: TESLA VIRTUAL GAMEPAD swaps ABXY and 18-byte binary gamepad round-trips slots 0..3', () => {
  assert.equal(isTeslaVirtualGamepad('TESLA VIRTUAL GAMEPAD (STANDARD GAMEPAD)'), true);
  const swapped = normalizeGamepad({
    id: 'TESLA VIRTUAL GAMEPAD',
    mapping: 'standard',
    index: 2,
    buttons: [
      { value: 1 }, // 0 -> should swap to 1
      { value: 0 }, // 1 -> should swap to 0
      { value: 1 }, // 2 -> should swap to 3
      { value: 0 }, // 3 -> should swap to 2
    ],
    axes: [0.5, -0.5, 0.25, -0.25],
  });
  assert.equal(swapped.buttons[0], 0);
  assert.equal(swapped.buttons[1], 1);
  assert.equal(swapped.buttons[2], 0);
  assert.equal(swapped.buttons[3], 1);

  const buttons = new Array(18).fill(0);
  buttons[1] = 1;
  buttons[6] = 0.75;
  buttons[7] = 0.5;
  buttons[16] = 1; // Guide
  const encoded = encodeGamepadBinary({
    slot: 3,
    kind: 'dualsense',
    buttons,
    axes: [-0.8, 0.4, 0.2, -0.6],
  });
  assert.equal(encoded.byteLength, GAMEPAD_BINARY_BYTE_LENGTH);
  assert.equal(encoded[0], GAMEPAD_BINARY_MAGIC);

  const decoded = decodeGamepadBinary(encoded);
  assert.equal(decoded.slot, 3);
  assert.equal(decoded.kind, 'dualsense');
  assert.equal(decoded.buttons[1], 1);
  assert.equal(decoded.buttons[16], 1);
  assert.ok(Math.abs(decoded.buttons[6] - 0.75) < 0.001);
  assert.ok(Math.abs(decoded.axes[0] + 0.8) < 0.001);
  assert.ok(Math.abs(decoded.axes[3] + 0.6) < 0.001);

  const sentStates = [];
  const dispatched = dispatchInputMessage(encoded, {
    sendGamepadState: (s) => {
      sentStates.push(s);
      return true;
    },
  });
  assert.equal(dispatched, true);
  assert.equal(sentStates[0].slot, 3);
});

test('P0-2: ExtendedNackCache stores 4096 packets and retransmits old sequences with RTX', async () => {
  const cache = new ExtendedNackCache(4096);
  for (let seq = 0; seq <= 500; seq += 1) {
    cache.store(makePacket(seq));
  }
  assert.ok(cache.lookup(10), 'seq 10 must survive beyond werift 128-packet window');
  assert.equal(cache.lookup(10).header.sequenceNumber, 10);

  let nackSubscriber = null;
  const rtxSent = [];
  const fakeSender = {
    sequenceNumber: 0,
    rtpCache: new Array(128),
    rtxPayloadType: 97,
    rtxSequenceNumber: 5000,
    rtxSsrc: 0xdeadbeef,
    stopped: false,
    dtlsTransport: {
      sendRtp: async (payload, header) => {
        rtxSent.push({ payload, header });
      },
    },
    onGenericNack: {
      subscribe(fn) {
        nackSubscriber = fn;
      },
    },
    async sendRtp(rtp) {
      this.sequenceNumber = rtp.header.sequenceNumber;
      this.rtpCache[this.sequenceNumber % 128] = rtp;
    },
  };

  installExtendedNackCache(fakeSender, { historySize: 4096 });
  for (let seq = 0; seq <= 300; seq += 1) {
    await fakeSender.sendRtp(makePacket(seq));
  }

  // Seq 290 is inside native 128 cache -> should be skipped by extended NACK handler
  // Seq 15 was overwritten inside native 128 cache by 15+128*2 -> must be retransmitted via RTX PT 97
  nackSubscriber({ lost: [290, 15] });
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(rtxSent.length, 1);
  assert.equal(rtxSent[0].header.payloadType, 97);
  assert.equal(rtxSent[0].header.ssrc, 0xdeadbeef);
  assert.equal(rtxSent[0].payload.readUInt16BE(0), 15);
});

test('P1-1: RtpPacer emits small P-frames synchronously and paces large IDR bursts', async () => {
  const pacer = new RtpPacer({ burstPackets: 4, minIntervalMs: 2, maxIntervalMs: 3, targetBitrateKbps: 10000 });
  const fastOut = [];
  pacer.enqueue([makePacket(1), makePacket(2), makePacket(3)], (p) => fastOut.push(p.header.sequenceNumber));
  assert.deepEqual(fastOut, [1, 2, 3]);

  const pacedOut = [];
  const largeBurst = Array.from({ length: 10 }, (_, i) => makePacket(100 + i));
  pacer.enqueue(largeBurst, (p) => pacedOut.push(p.header.sequenceNumber));
  // First 4 packets emit immediately, remaining 6 follow asynchronously
  assert.deepEqual(pacedOut, [100, 101, 102, 103]);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(pacedOut.length, 10);
  pacer.stop();
});

test('P0-3, P1-3, P1-7 & P2: SteamSession adaptive defaults, stats channel 2, keyframe throttle, and control handlers', () => {
  assert.match(streamingResultToTurkish(4), /meşgul/i);
  assert.match(captureFailedReasonToTurkish(2), /PipeWire/i);
  assert.deepEqual(framerateLimiterLabels(1 | 4), ['yakalama', 'kodlama']);

  const session = new SteamSession({
    port: 27031,
    sessionKey: Buffer.alloc(32, 7),
  });
  assert.equal(session.disableClientCursor, true);
  assert.equal(session.bitrateMode, 'adaptive');
  assert.equal(session.keyframeThrottleMs, 300);
  assert.equal(session.hostSilenceTimeoutMs, 10000);

  const sentDatagrams = [];
  session.sock = {
    send(buf) {
      sentDatagrams.push(Buffer.from(buf));
    },
    close() {},
  };
  session.state = 'connected';
  session.hostConnectionId = 42;
  session.videoChannelId = 3;

  // Keyframe 300ms throttle & force override
  assert.equal(session.requestKeyframe(), true);
  assert.equal(session.requestKeyframe(), false);
  assert.equal(session.requestKeyframe({ force: true }), true);

  // Stats channel (2) CFrameStatsListMsg omits stat 6 and carries stats 14..18
  session.recordClientMetrics({ rttMs: 22, packetLossPct: 0.4, linkBandwidthKbps: 28000, clientBitrateKbps: 18500 });
  assert.equal(session.sendStatsList(), true);
  const lastPkt = parseSessionPacket(sentDatagrams.at(-1));
  assert.equal(lastPkt.header.channelId, EStreamChannel.k_EStreamChannelStats);
  assert.equal(lastPkt.header.type, PacketType.Unreliable);
  const statsMsg = decodeMessage(CFrameStatsListMsg, lastPkt.body.subarray(1));
  const statTypes = statsMsg.accumulated_stats.map((s) => s.stat_type);
  assert.deepEqual(statTypes, [14, 15, 16, 17, 18]);
  assert.equal(statTypes.includes(6), false);

  // Control commands: pause, resume, suspend, spectator, quality/bitrate override, mic, touch, multi-slot gamepad
  const beforeCtrl = sentDatagrams.length;
  assert.equal(session.pause(), true);
  assert.equal(session.resume(), true);
  assert.equal(session.systemSuspend(), true);
  assert.equal(session.setSpectatorMode(true), true);
  assert.equal(session.setQualityOverride(3), true);
  assert.equal(session.setBitrateOverride(12000), true);
  assert.equal(session.startMicrophone({ frequency: 48000, channels: 1 }), true);
  assert.equal(session.sendMicrophoneData(Buffer.from([0xf8, 0x01, 0x02])), true);
  assert.equal(session.stopMicrophone(), true);
  assert.equal(session.sendTouchFingerDown(1, 0.2, 0.3), true);
  assert.equal(session.sendTouchFingerMotion(1, 0.25, 0.35), true);
  assert.equal(session.sendTouchFingerUp(1, 0.25, 0.35), true);
  assert.equal(session.sendGamepadState({ slot: 0, buttons: [1], axes: [0, 0, 0, 0] }), true);
  session.negotiatedConfig = { enable_remote_hid: true };
  assert.equal(session.sendGamepadState({ slot: 0, buttons: [1], axes: [0, 0, 0, 0] }), true);
  assert.equal(session.sendGamepadState({ slot: 2, buttons: [0, 1], axes: [0, 0, 0, 0] }), true);
  assert.ok(session._announcedSlots.has(0));
  assert.ok(session._announcedSlots.has(2));
  assert.ok(sentDatagrams.length > beforeCtrl + 10);

  // Incoming control notifications emit cleanly
  const events = [];
  session.on('title', (t) => events.push(['title', t]));
  session.on('captureFailed', (c) => events.push(['captureFailed', c]));
  session.on('showKeyboard', (k) => events.push(['showKeyboard', k]));

  session._handleControlFrame(Buffer.concat([
    Buffer.from([EStreamControlMessage.k_EStreamControlSetTitle]),
    encryptControlPayload(encodeMessage(CSetTitleMsg, { text: 'Half-Life 2' }), session.sessionKey, 0n),
  ]));
  session._handleControlFrame(Buffer.concat([
    Buffer.from([EStreamControlMessage.k_EStreamControlCaptureFailed]),
    encryptControlPayload(encodeMessage(CCaptureFailedMsg, { reason: 1 }), session.sessionKey, 1n),
  ]));
  session._handleControlFrame(Buffer.concat([
    Buffer.from([EStreamControlMessage.k_EStreamControlShowOnScreenKeyboard]),
    encryptControlPayload(Buffer.alloc(0), session.sessionKey, 2n),
  ]));
  assert.equal(events.some(([k, v]) => k === 'title' && v?.title === 'Half-Life 2'), true);
  assert.equal(events.some(([k]) => k === 'captureFailed'), true);
  assert.equal(events.some(([k]) => k === 'showKeyboard'), true);
});

test('P1-6 & P2-1: WebRTC RED/RTX codec negotiation & /api/probe POST/GET round-trip', async () => {
  const pc = createRtcPeerConnection();
  try {
    pc.addTrack(new MediaStreamTrack({ kind: 'video' }));
    pc.addTrack(new MediaStreamTrack({ kind: 'audio' }));
    const offer = await pc.createOffer();
    assert.match(offer.sdp, /a=rtpmap:97 rtx\/90000/);
    assert.match(offer.sdp, /a=rtpmap:63 red\/48000\/2/);
    assert.match(offer.sdp, /transport-cc/);
  } finally {
    await pc.close();
  }

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const postRes = await fetch(`${baseUrl}/api/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ua: 'TeslaTest/1.0',
        dpr: 2,
        isSecureContext: true,
        hasWebRTC: true,
        videoDecoder: { h264: { supported: true, powerEfficient: true } },
        rtpCapabilities: ['video/H264'],
      }),
    });
    assert.equal(postRes.status, 200);
    const postJson = await postRes.json();
    assert.equal(postJson.ok, true);
    assert.ok(postJson.stored >= 1);

    const getRes = await fetch(`${baseUrl}/api/probe`);
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.ok, true);
    assert.ok(getJson.reports.some((r) => r.ua === 'TeslaTest/1.0' && r.dpr === 2));
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Real-world: SteamSession defaults to DualSense (054C:0CE6) and handles reliable gap NACK', async () => {
  const { SteamSession, parseSessionPacket, serializeSessionPacket } = await import('../steam/session.mjs');
  const { dispatchInputMessage } = await import('../bridge.mjs');

  const session = new SteamSession({
    host: '127.0.0.1',
    port: 27031,
    sessionKey: Buffer.alloc(32, 0x11),
    steamId: '76561198000000001',
  });
  assert.equal(session._controllerKind, 'dualsense');
  assert.equal(session._controllerProfile.vendorId, 0x054c);
  assert.equal(session._controllerProfile.productId, 0x0ce6);

  let switchedKind = null;
  const fakeSession = {
    sendGamepadState() { return true; },
    setControllerProfile(kind) {
      switchedKind = kind;
      return true;
    },
  };
  assert.equal(dispatchInputMessage({ type: 'gamepad_profile', slot: 0, controllerKind: 'dualsense-edge' }, fakeSession), true);
  assert.equal(switchedKind, 'dualsense-edge');

  const sentPkts = [];
  session.hostConnectionId = 2;
  session.connectionId = 1;
  session._sendRaw = (buf) => sentPkts.push(parseSessionPacket(buf));

  // Deliver packetId=0 (reliable), skip packetId=1, deliver packetId=2 -> should emit PacketType.NACK for packetId=1
  const p0 = serializeSessionPacket({ type: 5, channelId: 1, packetId: 0, fragmentId: 0 }, Buffer.from([12])); // KeepAlive
  const p2 = serializeSessionPacket({ type: 5, channelId: 1, packetId: 2, fragmentId: 0 }, Buffer.from([12]));
  session._handleReliablePacket(parseSessionPacket(p0).header, parseSessionPacket(p0).body);
  session._handleReliablePacket(parseSessionPacket(p2).header, parseSessionPacket(p2).body);

  const nack = sentPkts.find((p) => p?.header?.type === 8);
  assert.ok(nack, 'Expected PacketType.NACK (8) on reliable gap');
  assert.equal(nack.header.packetId, 1);
  assert.equal(nack.body.readUInt16LE(4), 0); // contiguous = 0
  assert.equal(nack.body[6] & 0b11, 0b10); // bit 0 (pid 1) missing, bit 1 (pid 2) received
});

test('Steam OpenID login + steamId auto-lists matching home PC without claim code', async () => {
  const { createServer } = await import('../../server/index.mjs');
  const steamId = '76561198280598169';
  const server = createServer({
    verifySteamOpenId: async () => true,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // 1. /api/auth/steam/start redirects to Steam OpenID
    const startRes = await fetch(`${baseUrl}/api/auth/steam/start`, { redirect: 'manual' });
    assert.equal(startRes.status, 302);
    assert.ok(startRes.headers.get('location').startsWith('https://steamcommunity.com/openid/login?'));

    // 2. Home PC registers heartbeat with its local steamId
    const hbRes = await fetch(`${baseUrl}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'SL-TEST99',
        hostId: 'home-pc-1',
        bridgeToken: 'a'.repeat(32),
        name: 'Z890',
        steamFound: true,
        steamId,
      }),
    });
    assert.equal(hbRes.status, 200);

    // 3. /api/auth/steam/callback verifies OpenID, sets HttpOnly cookie, and redirects to clean '/'
    const cbRes = await fetch(
      `${baseUrl}/api/auth/steam/callback?openid.mode=id_res&openid.claimed_id=${encodeURIComponent(`https://steamcommunity.com/openid/id/${steamId}`)}`,
      { redirect: 'manual' },
    );
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), '/');
    const cookieHdr = cbRes.headers.get('set-cookie') || '';
    const m = /sl_session=([a-f0-9]{64})/i.exec(cookieHdr);
    assert.ok(m && m[1].length === 64, 'Expected HttpOnly sl_session cookie');
    const token = m[1];

    // 4. /api/hosts automatically returns Z890 for the Steam-authenticated account via cookie
    const hostsRes = await fetch(`${baseUrl}/api/hosts`, {
      headers: { Cookie: `sl_session=${token}` },
    });
    assert.equal(hostsRes.status, 200);
    const hostsJson = await hostsRes.json();
    assert.equal(hostsJson.hosts.length, 1);
    assert.equal(hostsJson.hosts[0].hostId, 'home-pc-1');
    assert.equal(hostsJson.hosts[0].name, 'Z890');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
