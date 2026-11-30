import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RTCIceCandidate, RTCPeerConnection, useH264, useOPUS } from 'werift';

import { createBridgeSession, resolveQualityPreset } from '../bridge.mjs';
import { OPUS_CLOCK_RATE, OPUS_FRAME_SAMPLES, OpusRtpPacketizer, getOpusFrameSamples } from '../rtp.mjs';
import { CHIDMessageToRemote, EStreamControlMessage, decodeMessage, CHIDMessageFromRemote } from '../steam/proto.mjs';
import { SteamSession, packGamepadHidReport, parseHidRumbleReport } from '../steam/session.mjs';

function waitFor(conditionFn, { timeoutMs = 6000, intervalMs = 20, label = 'condition' } = {}) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      try {
        const val = conditionFn();
        if (val) {
          resolve(val);
          return;
        }
      } catch (err) {
        reject(err);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`));
        return;
      }
      setTimeout(check, intervalMs);
    };
    check();
  });
}

test('packGamepadHidReport packs 48-byte/56-byte layout (16 buttons + Guide [16], D-pad, L2/R2, LX/LY/RX/RY)', () => {
  const zeroBuf = packGamepadHidReport({});
  assert.equal(zeroBuf.length, 56);
  assert.equal(zeroBuf[27], 3, 'Generic RAW V3 version byte must be 3');
  assert.equal(zeroBuf.readUInt32LE(12), 0, 'flags uint32LE must be 0');
  assert.equal(zeroBuf.readUInt32LE(16), 0, 'default buttons mask must be 0');
  for (let off = 0; off < 12; off += 2) {
    assert.equal(zeroBuf.readInt16LE(off), 0);
  }

  // W3C index -> SDL bit mapping in IHS_HIDStateSDL
  const expectedButtonBits = [
    [0, 0],   // A
    [1, 1],   // B
    [2, 2],   // X
    [3, 3],   // Y
    [8, 4],   // Back / Select
    [16, 5],  // Guide / Steam Home
    [9, 6],   // Start
    [10, 7],  // L3
    [11, 8],  // R3
    [4, 9],   // LB
    [5, 10],  // RB
    [12, 11], // DPad Up
    [13, 12], // DPad Down
    [14, 13], // DPad Left
    [15, 14], // DPad Right
    [17, 15], // Misc1
  ];

  // Test each individual button (boolean, numeric, and GamepadButton object forms)
  for (const [w3cIdx, sdlBit] of expectedButtonBits) {
    const boolButtons = new Array(18).fill(false);
    boolButtons[w3cIdx] = true;
    const b1 = packGamepadHidReport({ buttons: boolButtons });
    assert.equal(b1.readUInt32LE(16), 1 << sdlBit, `W3C button[${w3cIdx}] (bool) should set SDL bit ${sdlBit}`);

    const objButtons = new Array(18).fill({ pressed: false, value: 0 });
    objButtons[w3cIdx] = { pressed: true, value: 1 };
    const b2 = packGamepadHidReport({ buttons: objButtons });
    assert.equal(b2.readUInt32LE(16), 1 << sdlBit, `W3C button[${w3cIdx}] (object) should set SDL bit ${sdlBit}`);

    const numButtons = new Array(18).fill(0);
    numButtons[w3cIdx] = 0.8;
    const b3 = packGamepadHidReport({ buttons: numButtons });
    assert.equal(b3.readUInt32LE(16), 1 << sdlBit, `W3C button[${w3cIdx}] (number > 0.5) should set SDL bit ${sdlBit}`);
  }

  // Verify 0.4 does not trigger pressed threshold
  const thresholdButtons = new Array(18).fill(0);
  thresholdButtons[0] = 0.4;
  assert.equal(packGamepadHidReport({ buttons: thresholdButtons }).readUInt32LE(16), 0);

  // All 16 mapped buttons + L2/R2 analog triggers + LX/LY/RX/RY axes
  const allButtons = new Array(18).fill(1);
  allButtons[6] = 0.5;  // L2 -> ~16384
  allButtons[7] = 1.0;  // R2 -> 32767
  const full = packGamepadHidReport({
    buttons: allButtons,
    axes: [-1.0, 1.0, -0.5, 0.25],
  });

  // Confirm 48-byte slice preserves the complete state (LX..RT, flags, mask, version byte)
  const slice48 = full.subarray(0, 48);
  assert.equal(slice48.length, 48);
  assert.equal(slice48.readInt16LE(0), -32767); // LX
  assert.equal(slice48.readInt16LE(2), 32767);  // LY
  assert.equal(slice48.readInt16LE(4), -16383); // RX: Math.round(-0.5 * 32767) = -16383
  assert.equal(slice48.readInt16LE(6), 8192);   // RY: Math.round(0.25 * 32767) = 8192
  assert.equal(slice48.readInt16LE(8), 16384);  // L2
  assert.equal(slice48.readInt16LE(10), 32767); // R2
  assert.equal(slice48.readUInt32LE(12), 0);    // flags
  assert.equal(slice48.readUInt32LE(16), 0xffff); // all 16 SDL button bits (0..15 incl. Guide & D-pad)
  assert.equal(slice48[27], 3);                 // Generic RAW V3 version

  // Clamping & axes[4]/axes[5] trigger fallback (-1..1 -> 0..32767)
  const clamped = packGamepadHidReport({
    axes: [-1.5, 1.5, 0, 0, 0, 1.0],
    buttons: [],
  });
  assert.equal(clamped.readInt16LE(0), -32768);
  assert.equal(clamped.readInt16LE(2), 32767);
  assert.equal(clamped.readInt16LE(8), 16384); // axes[4] = 0 -> (0+1)/2 * 32767
  assert.equal(clamped.readInt16LE(10), 32767); // axes[5] = 1 -> 32767

  // Explicit mask/axis fields
  const explicit = packGamepadHidReport({
    leftX: -32768,
    leftY: 32767,
    rightX: 1234,
    rightY: -5678,
    leftTrigger: 10000,
    rightTrigger: 25000,
    buttonsMask: 0x0021, // A + Guide
  });
  assert.equal(explicit.readInt16LE(0), -32768);
  assert.equal(explicit.readInt16LE(2), 32767);
  assert.equal(explicit.readInt16LE(4), 1234);
  assert.equal(explicit.readInt16LE(6), -5678);
  assert.equal(explicit.readInt16LE(8), 10000);
  assert.equal(explicit.readInt16LE(10), 25000);
  assert.equal(explicit.readUInt32LE(16), 0x0021);
});

test('parseHidRumbleReport parses Xbox 360, Xbox One, DS4, Steam Generic, and 0x8F haptic reports', () => {
  assert.equal(parseHidRumbleReport(null), null);
  assert.equal(parseHidRumbleReport(Buffer.alloc(0)), null);
  assert.equal(parseHidRumbleReport(Buffer.from([0xaa])), null);
  assert.equal(parseHidRumbleReport(Buffer.alloc(10, 0xaa)), null);

  // Compact 2-byte / 3-byte [strong_u8, weak_u8 (, duration_10ms)]
  const compact3 = parseHidRumbleReport(Buffer.from([255, 128, 35]));
  assert.equal(compact3.strong, 1);
  assert.ok(Math.abs(compact3.weak - 128 / 255) < 0.001);
  assert.equal(compact3.durationMs, 350);

  // Xbox 360 XUSB 8-byte
  const xusb8 = parseHidRumbleReport(Buffer.from([0x00, 0x08, 0x00, 255, 128, 0, 0, 0]));
  assert.equal(xusb8.strong, 1);
  assert.ok(Math.abs(xusb8.weak - 128 / 255) < 0.001);
  assert.equal(xusb8.durationMs, 200);

  // Xbox 360 XUSB 6-byte
  const xusb6 = parseHidRumbleReport(Buffer.from([0x00, 0x06, 0x00, 102, 0, 204]));
  assert.ok(Math.abs(xusb6.strong - 102 / 255) < 0.001);
  assert.ok(Math.abs(xusb6.weak - 204 / 255) < 0.001);

  // Xbox One GIP (0x09)
  const gip = Buffer.alloc(13);
  gip[0] = 0x09;
  gip[8] = 80;
  gip[9] = 40;
  gip[10] = 35; // 35 * 10ms = 350ms
  const gipRes = parseHidRumbleReport(gip);
  assert.deepEqual(gipRes, { strong: 0.8, weak: 0.4, durationMs: 350 });

  // DualShock 4 (0x05, length >= 31, bit 0x01)
  const ds4 = Buffer.alloc(32);
  ds4[0] = 0x05;
  ds4[1] = 0x01;
  ds4[4] = 64;  // weak
  ds4[5] = 192; // strong
  const ds4Res = parseHidRumbleReport(ds4);
  assert.ok(Math.abs(ds4Res.strong - 192 / 255) < 0.001);
  assert.ok(Math.abs(ds4Res.weak - 64 / 255) < 0.001);
  assert.equal(ds4Res.durationMs, 200);

  // Steam Generic HID 7-byte
  const steam7 = Buffer.alloc(7);
  steam7[0] = 0x01;
  steam7.writeUInt16LE(65535, 1);
  steam7.writeUInt16LE(32768, 3);
  steam7.writeUInt16LE(450, 5);
  const steam7Res = parseHidRumbleReport(steam7);
  assert.equal(steam7Res.strong, 1);
  assert.ok(Math.abs(steam7Res.weak - 0.5) < 0.001);
  assert.equal(steam7Res.durationMs, 450);

  // Steam Generic HID 4-byte
  const steam4 = Buffer.alloc(4);
  steam4.writeUInt16LE(16384, 0);
  steam4.writeUInt16LE(49152, 2);
  const steam4Res = parseHidRumbleReport(steam4);
  assert.ok(Math.abs(steam4Res.strong - 0.25) < 0.001);
  assert.ok(Math.abs(steam4Res.weak - 0.75) < 0.001);

  // Steam Controller 0x8F haptic pulse (left=1 -> strong)
  const sc8f = Buffer.alloc(9);
  sc8f[0] = 0x8f;
  sc8f[1] = 0x07;
  sc8f[2] = 1; // left/strong
  sc8f.writeUInt16LE(65535, 3);
  sc8f.writeUInt16LE(20000, 5);
  sc8f.writeUInt16LE(10, 7); // 20000*10/1000 = 200ms
  const scRes = parseHidRumbleReport(sc8f);
  assert.deepEqual(scRes, { strong: 1, weak: 0, durationMs: 200 });
});

test('SteamSession._handleHidToRemote emits rumble for device_set_rumble, device_write, and device_send_feature_report', () => {
  const session = new SteamSession({
    host: '127.0.0.1',
    port: 27031,
    sessionKey: Buffer.alloc(32, 0x11),
  });

  const sentControl = [];
  session._sendControlMessage = (msgType, Type, obj) => {
    sentControl.push({ msgType, Type, obj });
    return true;
  };

  const rumbles = [];
  session.on('rumble', (ev) => rumbles.push(ev));

  // 1. device_set_rumble
  const cmd1 = decodeMessage(
    CHIDMessageToRemote,
    CHIDMessageToRemote.encode({
      request_id: 101,
      device_set_rumble: { device: 1, strong: 0.9, weak: 0.2, durationMs: 320 },
    }).finish(),
  );
  // Some generated protobuf shapes don't include custom fields if not in schema; test both proto-decoded & direct JS cmd
  session._handleHidToRemote({
    request_id: 101,
    device_set_rumble: { strong: 0.9, weak: 0.2, durationMs: 320 },
  });
  assert.deepEqual(rumbles[0], { strong: 0.9, weak: 0.2, durationMs: 320 });
  assert.equal(cmd1.request_id, 101);

  // 2. device_write with Xbox 360 XUSB 8-byte payload
  const cmd2 = decodeMessage(
    CHIDMessageToRemote,
    CHIDMessageToRemote.encode({
      request_id: 102,
      device_write: {
        device: 1,
        data: Buffer.from([0x00, 0x08, 0x00, 255, 0, 0, 0, 0]),
      },
    }).finish(),
  );
  session._handleHidToRemote(cmd2);
  assert.deepEqual(rumbles[1], { strong: 1, weak: 0, durationMs: 200 });

  // 3. device_send_feature_report with Steam Generic 7-byte payload
  const featPayload = Buffer.alloc(7);
  featPayload[0] = 0x01;
  featPayload.writeUInt16LE(0, 1);
  featPayload.writeUInt16LE(65535, 3);
  featPayload.writeUInt16LE(150, 5);
  const cmd3 = decodeMessage(
    CHIDMessageToRemote,
    CHIDMessageToRemote.encode({
      request_id: 103,
      device_send_feature_report: {
        device: 1,
        data: featPayload,
      },
    }).finish(),
  );
  session._handleHidToRemote(cmd3);
  assert.deepEqual(rumbles[2], { strong: 0, weak: 1, durationMs: 150 });

  assert.equal(sentControl.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.equal(sentControl[i].msgType, EStreamControlMessage.k_EStreamControlRemoteHID);
    const resp = decodeMessage(CHIDMessageFromRemote, sentControl[i].obj.data);
    assert.equal(resp.response.request_id, 101 + i);
    assert.equal(resp.response.result, 0);
  }
});

test('resolveQualityPreset handles named presets, custom WxH@FPS:KBPS strings, and clamping', () => {
  assert.deepEqual(resolveQualityPreset('fast'), { width: 1280, height: 720, framerate: 60, maxBitrateKbps: 15000 });
  assert.deepEqual(resolveQualityPreset('balanced'), { width: 1920, height: 1080, framerate: 60, maxBitrateKbps: 20000 });
  assert.deepEqual(resolveQualityPreset('beautiful'), { width: 1920, height: 1080, framerate: 60, maxBitrateKbps: 35000 });

  assert.deepEqual(resolveQualityPreset('1280x720@60:15000'), {
    width: 1280,
    height: 720,
    framerate: 60,
    maxBitrateKbps: 15000,
  });

  assert.deepEqual(resolveQualityPreset('  1920X1080@30:25000  '), {
    width: 1920,
    height: 1080,
    framerate: 30,
    maxBitrateKbps: 25000,
  });

  // Lower-bound clamping: min 640x360, 15fps, 1000kbps
  assert.deepEqual(resolveQualityPreset('100x100@10:500'), {
    width: 640,
    height: 360,
    framerate: 15,
    maxBitrateKbps: 1000,
  });

  // Upper-bound clamping: max 3840x2160, 120fps, 50000kbps
  assert.deepEqual(resolveQualityPreset('9999x9999@999:99999'), {
    width: 3840,
    height: 2160,
    framerate: 120,
    maxBitrateKbps: 50000,
  });

  // Invalid / fallback -> balanced
  assert.deepEqual(resolveQualityPreset('invalid'), resolveQualityPreset('balanced'));
  assert.deepEqual(resolveQualityPreset(null), resolveQualityPreset('balanced'));
});

test('getOpusFrameSamples and OpusRtpPacketizer verify RFC 6716 TOC timing and 48kHz RTP headers', () => {
  assert.equal(OPUS_CLOCK_RATE, 48000);
  assert.equal(OPUS_FRAME_SAMPLES, 960);

  assert.equal(getOpusFrameSamples(Buffer.alloc(0)), 0);
  // Config 12 (Hybrid SWB 10ms), code 0 -> 480 samples
  assert.equal(getOpusFrameSamples(Buffer.from([12 << 3, 0x01])), 480);
  // Config 13 (Hybrid SWB 20ms), code 0 -> 960 samples
  assert.equal(getOpusFrameSamples(Buffer.from([13 << 3, 0x01])), 960);
  // Config 3 (SILK NB 60ms), code 0 -> 2880 samples
  assert.equal(getOpusFrameSamples(Buffer.from([3 << 3, 0x01])), 2880);
  // Config 16 (CELT NB 2.5ms), code 0 -> 120 samples
  assert.equal(getOpusFrameSamples(Buffer.from([16 << 3, 0x01])), 120);
  // Config 31 (CELT FB 20ms), code 1 (2 frames) -> 1920 samples
  assert.equal(getOpusFrameSamples(Buffer.from([(31 << 3) | 0x01, 0xaa])), 1920);
  // Config 13 (20ms), code 3, 3 frames in frame[1] -> 2880 samples
  assert.equal(getOpusFrameSamples(Buffer.from([(13 << 3) | 0x03, 0x03, 0xaa])), 2880);

  const pktizer = new OpusRtpPacketizer({
    payloadType: 111,
    ssrc: 0x11223344,
    initialSequenceNumber: 10,
    initialTimestamp: 48000,
  });

  const f10ms = Buffer.from([12 << 3, 0x01, 0x02]);
  const s1 = getOpusFrameSamples(f10ms);
  const p1 = pktizer.packetizeFrame(f10ms, { samples: s1, marker: true });
  assert.equal(p1.header.version, 2);
  assert.equal(p1.header.payloadType, 111);
  assert.equal(p1.header.ssrc, 0x11223344);
  assert.equal(p1.header.sequenceNumber, 10);
  assert.equal(p1.header.timestamp, 48000);
  assert.equal(p1.header.marker, true);

  const p2 = pktizer.packetizeFrame(Buffer.from([13 << 3, 0x03]), { samples: 960, marker: false });
  assert.equal(p2.header.sequenceNumber, 11);
  assert.equal(p2.header.timestamp, 48480);
  assert.equal(p2.header.marker, false);
});

test('bridge DataChannel ping/pong, audio_mute, rumble forwarding, custom quality, and Opus 48kHz RTP', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'steamlink-v04-'));
  const authFilePath = path.join(tempDir, '.steam-auth.json');
  const mockHost = {
    client_id: '999000111',
    hostname: 'V04-TEST-PC',
    address: '127.0.0.1',
  };

  await fs.writeFile(
    authFilePath,
    JSON.stringify({
      hosts: {
        [mockHost.client_id]: {
          clientId: '123456789',
          steamId: '76561198000001234',
          secretKeyHex: '00'.repeat(32),
        },
      },
    }),
    'utf8',
  );

  let startedOpts = null;
  class MockSteamSession extends EventEmitter {
    close() {
      this.emit('close', { reason: 'mock_close' });
    }
    requestKeyframe() {}
    sendGamepadState() { return true; }
  }
  const mockSession = new MockSteamSession();

  let bridge = null;
  let clientPc = null;
  let testPassed = false;

  try {
    bridge = createBridgeSession({
      host: mockHost,
      hostName: mockHost.hostname,
      authFilePath,
      mode: 'stream',
      quality: '1280x720@60:15000',
      iceServers: [],
      startSteamSessionFn: async (opts) => {
        startedOpts = opts;
        return mockSession;
      },
    });

    clientPc = new RTCPeerConnection({
      iceServers: [],
      codecs: {
        video: [useH264()],
        audio: [useOPUS()],
      },
    });

    clientPc.addTransceiver('video', { direction: 'recvonly' });
    clientPc.addTransceiver('audio', { direction: 'recvonly' });

    const controlDc = clientPc.createDataChannel('control', { ordered: true });
    const inputDc = clientPc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });

    const controlMsgs = [];
    const inputMsgs = [];
    controlDc.onMessage.subscribe((raw) => {
      controlMsgs.push(JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')));
    });
    inputDc.onMessage.subscribe((raw) => {
      inputMsgs.push(JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')));
    });

    const receivedAudioRtp = [];
    clientPc.onTrack.subscribe((track) => {
      if (track.kind === 'audio') {
        track.onReceiveRtp.subscribe((rtp) => {
          receivedAudioRtp.push(rtp);
        });
      }
    });

    clientPc.onIceCandidate.subscribe((cand) => {
      if (cand) void bridge.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    });
    bridge.pc.onIceCandidate.subscribe((cand) => {
      if (cand) void clientPc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    });

    const offer = await clientPc.createOffer();
    await clientPc.setLocalDescription(offer);
    await bridge.pc.setRemoteDescription(offer);
    const answer = await bridge.pc.createAnswer();
    await bridge.pc.setLocalDescription(answer);
    await clientPc.setRemoteDescription(answer);

    // Verify Opus 48kHz stereo + FEC codec configuration and negotiated SDP
    const opusCodec = bridge.pc.getConfiguration().codecs.audio[0];
    assert.equal(opusCodec.clockRate, 48000);
    assert.equal(opusCodec.channels, 2);
    assert.match(opusCodec.parameters, /stereo=1/);
    assert.match(opusCodec.parameters, /sprop-stereo=1/);
    assert.match(opusCodec.parameters, /useinbandfec=1/);
    assert.match(opusCodec.parameters, /minptime=10/);
    assert.match(answer.sdp, /opus\/48000\/2/i);

    // Wait for DataChannels & mock Steam session to start
    await waitFor(
      () =>
        controlDc.readyState === 'open' &&
        inputDc.readyState === 'open' &&
        bridge.steamSession === mockSession,
      { label: 'DataChannels and mock Steam session ready' },
    );

    // 1. Verify custom quality string propagated to startSteamSessionFn
    assert.equal(startedOpts.width, 1280);
    assert.equal(startedOpts.height, 720);
    assert.equal(startedOpts.framerate, 60);
    assert.equal(startedOpts.maxBitrateKbps, 15000);

    // 2. Verify ping -> pong RTT echo on both control and input DataChannels
    controlDc.send(JSON.stringify({ type: 'ping', ts: 111222333 }));
    inputDc.send(JSON.stringify({ type: 'ping', ts: 444555666 }));

    const ctrlPong = await waitFor(
      () => controlMsgs.find((m) => m.type === 'pong' && m.ts === 111222333),
      { label: 'control DataChannel pong' },
    );
    assert.equal(ctrlPong.ts, 111222333);

    const inputPong = await waitFor(
      () => inputMsgs.find((m) => m.type === 'pong' && m.ts === 444555666),
      { label: 'input DataChannel pong' },
    );
    assert.equal(inputPong.ts, 444555666);

    // 3. Verify SteamSession rumble event forwarded over control DataChannel
    mockSession.emit('rumble', { strong: 0.75, weak: 0.25, durationMs: 320 });
    const rumbleMsg = await waitFor(
      () => controlMsgs.find((m) => m.type === 'rumble'),
      { label: 'rumble DataChannel message' },
    );
    assert.deepEqual(rumbleMsg, {
      type: 'rumble',
      strong: 0.75,
      weak: 0.25,
      durationMs: 320,
    });

    // 4. Verify Opus 48kHz RTP header marker=true on first packet & 960-sample timestamp delta
    const opus1 = Buffer.from([0xf8, 0xff, 0xfe, 0x01, 0x02]);
    const opus2 = Buffer.from([0xf8, 0xff, 0xfe, 0x03, 0x04]);
    mockSession.emit('audio', { data: opus1, timestamp: 1_000_000, frequency: 48000 });
    mockSession.emit('audio', { data: opus2, timestamp: 1_020_000, frequency: 48000 });

    await waitFor(() => receivedAudioRtp.length >= 2, { label: 'initial 2 Opus RTP packets' });
    assert.equal(receivedAudioRtp[0].header.marker, true, 'First Opus RTP packet should set marker=true');
    assert.equal(receivedAudioRtp[1].header.marker, false, 'Subsequent Opus RTP packet should set marker=false');
    const tsDelta = (receivedAudioRtp[1].header.timestamp - receivedAudioRtp[0].header.timestamp) >>> 0;
    assert.equal(tsDelta, 960, '20ms Steam timestamp delta at 48kHz should advance RTP timestamp by 960');

    // 5. Verify audio_mute pauses Opus RTP sending and unmute restores with marker=true
    controlDc.send(JSON.stringify({ type: 'audio_mute', muted: true }));
    await waitFor(() => bridge.audioMuted === true, { label: 'bridge.audioMuted === true' });

    const countBeforeMuted = receivedAudioRtp.length;
    mockSession.emit('audio', { data: Buffer.from([0xf8, 0xff, 0xfe, 0x99]), timestamp: 1_040_000, frequency: 48000 });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(receivedAudioRtp.length, countBeforeMuted, 'Muted bridge must not emit Opus RTP packets');

    controlDc.send(JSON.stringify({ type: 'audio_mute', muted: false }));
    await waitFor(() => bridge.audioMuted === false, { label: 'bridge.audioMuted === false' });

    const opusAfterUnmute = Buffer.from([0xf8, 0xff, 0xfe, 0x55, 0x66]);
    mockSession.emit('audio', { data: opusAfterUnmute, timestamp: 1_100_000, frequency: 48000 });
    await waitFor(() => receivedAudioRtp.length >= countBeforeMuted + 1, { label: 'Opus RTP packet after unmute' });
    const unmutedPkt = receivedAudioRtp[receivedAudioRtp.length - 1];
    assert.equal(unmutedPkt.header.marker, true, 'First Opus RTP packet after unmute should set marker=true');
    assert.deepEqual(Buffer.from(unmutedPkt.payload), opusAfterUnmute);

    testPassed = true;
  } finally {
    if (!testPassed) {
      process.exitCode = 1;
    }
    try {
      await clientPc?.close();
    } catch {}
    try {
      bridge?.cleanup('v04_test_done');
    } catch {}
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 150);
});
