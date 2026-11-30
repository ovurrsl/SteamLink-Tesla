import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RTCIceCandidate, RTCPeerConnection, useH264, useOPUS } from 'werift';

import { createBridgeSession, createRtcPeerConnection } from '../bridge.mjs';
import { OpusRtpPacketizer, getOpusFrameSamples } from '../rtp.mjs';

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

test('OpusRtpPacketizer auto-derives 10ms (480) and 20ms (960) sample increments from Opus TOC', () => {
  const pktizer = new OpusRtpPacketizer({
    payloadType: 111,
    ssrc: 0x55667788,
    initialSequenceNumber: 1,
    initialTimestamp: 10000,
  });

  // Config 12 (Hybrid SWB 10ms, 1 frame) -> 480 samples
  const opus10ms = Buffer.from([12 << 3, 0xaa, 0xbb]);
  assert.equal(getOpusFrameSamples(opus10ms, 48000), 480);

  // Config 31 (CELT FB 20ms, 1 frame) -> 960 samples
  const opus20ms = Buffer.from([31 << 3, 0xcc, 0xdd]);
  assert.equal(getOpusFrameSamples(opus20ms, 48000), 960);

  const p1 = pktizer.packetizeFrame(opus10ms, { marker: true });
  const p2 = pktizer.packetizeFrame(opus20ms, { marker: false });
  const p3 = pktizer.packetizeFrame(opus10ms, { marker: false });

  assert.equal(p1.header.timestamp, 10000);
  assert.equal(p2.header.timestamp, 10480);
  assert.equal(p3.header.timestamp, 11440);
  assert.equal(pktizer.timestamp, 11920);
});

test('createRtcPeerConnection negotiates low-latency useOPUS SDP parameters cleanly in werift', async () => {
  const serverPc = createRtcPeerConnection({ iceServers: [] });
  const clientPcDefault = new RTCPeerConnection({
    iceServers: [],
    codecs: {
      video: [useH264()],
      audio: [useOPUS()],
    },
  });
  const clientPcLowLatency = new RTCPeerConnection({
    iceServers: [],
    codecs: {
      video: [useH264()],
      audio: [useOPUS({ parameters: 'minptime=10;ptime=10;maxptime=20;useinbandfec=1;stereo=1;sprop-stereo=1' })],
    },
  });

  try {
    const opusCodec = serverPc.getConfiguration().codecs.audio[0];
    assert.equal(opusCodec.clockRate, 48000);
    assert.equal(opusCodec.channels, 2);
    assert.match(opusCodec.parameters, /minptime=10/);
    assert.match(opusCodec.parameters, /ptime=10/);
    assert.match(opusCodec.parameters, /maxptime=20/);
    assert.match(opusCodec.parameters, /stereo=1/);
    assert.match(opusCodec.parameters, /sprop-stereo=1/);
    assert.match(opusCodec.parameters, /useinbandfec=1/);

    // 1. Server-initiated offer emits all configured low-latency Opus fmtp parameters
    serverPc.addTransceiver('video', { direction: 'sendonly' });
    serverPc.addTransceiver('audio', { direction: 'sendonly' });
    const serverOffer = await serverPc.createOffer();
    assert.match(serverOffer.sdp, /a=rtpmap:\d+ OPUS\/48000\/2/i);
    assert.match(serverOffer.sdp, /a=fmtp:\d+ .*minptime=10/);
    assert.match(serverOffer.sdp, /a=fmtp:\d+ .*ptime=10/);
    assert.match(serverOffer.sdp, /a=fmtp:\d+ .*maxptime=20/);
    assert.match(serverOffer.sdp, /a=fmtp:\d+ .*stereo=1/);
    assert.match(serverOffer.sdp, /a=fmtp:\d+ .*sprop-stereo=1/);
    assert.match(serverOffer.sdp, /a=fmtp:\d+ .*useinbandfec=1/);

    // 2. Client-initiated offer with matching low-latency Opus parameters negotiates cleanly
    const answerPc = createRtcPeerConnection({ iceServers: [] });
    try {
      answerPc.addTransceiver('video', { direction: 'sendonly' });
      answerPc.addTransceiver('audio', { direction: 'sendonly' });
      clientPcLowLatency.addTransceiver('video', { direction: 'recvonly' });
      clientPcLowLatency.addTransceiver('audio', { direction: 'recvonly' });

      const offer = await clientPcLowLatency.createOffer();
      await clientPcLowLatency.setLocalDescription(offer);
      await answerPc.setRemoteDescription(offer);
      const answer = await answerPc.createAnswer();
      await answerPc.setLocalDescription(answer);
      await clientPcLowLatency.setRemoteDescription(answer);

      assert.match(answer.sdp, /a=rtpmap:\d+ opus\/48000\/2/i);
      assert.match(answer.sdp, /a=fmtp:\d+ .*minptime=10/);
      assert.match(answer.sdp, /a=fmtp:\d+ .*ptime=10/);
      assert.match(answer.sdp, /a=fmtp:\d+ .*maxptime=20/);
      assert.match(answer.sdp, /a=fmtp:\d+ .*stereo=1/);
    } finally {
      await answerPc.close().catch(() => {});
    }

    // 3. Default useOPUS() client offer also negotiates without SDP errors
    const compatPc = createRtcPeerConnection({ iceServers: [] });
    try {
      compatPc.addTransceiver('video', { direction: 'sendonly' });
      compatPc.addTransceiver('audio', { direction: 'sendonly' });
      clientPcDefault.addTransceiver('video', { direction: 'recvonly' });
      clientPcDefault.addTransceiver('audio', { direction: 'recvonly' });

      const compatOffer = await clientPcDefault.createOffer();
      await clientPcDefault.setLocalDescription(compatOffer);
      await compatPc.setRemoteDescription(compatOffer);
      const compatAnswer = await compatPc.createAnswer();
      await compatPc.setLocalDescription(compatAnswer);
      await clientPcDefault.setRemoteDescription(compatAnswer);

      assert.match(compatAnswer.sdp, /a=rtpmap:\d+ opus\/48000\/2/i);
    } finally {
      await compatPc.close().catch(() => {});
    }
  } finally {
    await clientPcDefault.close().catch(() => {});
    await clientPcLowLatency.close().catch(() => {});
    await serverPc.close().catch(() => {});
  }
});

test('bridge separates videoStream/audioStream and locks Opus RTP timestamps to TOC despite Steam timestamp jumps', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'steamlink-v05-'));
  const authFilePath = path.join(tempDir, '.steam-auth.json');
  const mockHost = {
    client_id: '999000555',
    hostname: 'V05-TEST-PC',
    address: '127.0.0.1',
  };

  await fs.writeFile(
    authFilePath,
    JSON.stringify({
      hosts: {
        [mockHost.client_id]: {
          clientId: '123456789',
          steamId: '76561198000005555',
          secretKeyHex: '11'.repeat(32),
        },
      },
    }),
    'utf8',
  );

  class MockSteamSession extends EventEmitter {
    close() {
      this.emit('close', { reason: 'mock_close' });
    }
    requestKeyframe() {}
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
      quality: 'balanced',
      iceServers: [],
      startSteamSessionFn: async () => mockSession,
    });

    // 1. Separate videoStream and audioStream + mediaStream alias
    assert.ok(bridge.videoStream, 'videoStream must exist');
    assert.ok(bridge.audioStream, 'audioStream must exist');
    assert.notEqual(bridge.videoStream, bridge.audioStream, 'videoStream and audioStream must be distinct objects');
    assert.notEqual(bridge.videoStream.id, bridge.audioStream.id, 'videoStream.id and audioStream.id must differ');
    assert.equal(bridge.mediaStream, bridge.videoStream, 'mediaStream must alias videoStream for compatibility');
    assert.deepEqual(bridge.videoStream.getTracks(), [bridge.videoTrack]);
    assert.deepEqual(bridge.audioStream.getTracks(), [bridge.audioTrack]);

    clientPc = new RTCPeerConnection({
      iceServers: [],
      codecs: {
        video: [useH264()],
        audio: [useOPUS({ parameters: 'minptime=10;ptime=10;maxptime=20;useinbandfec=1;stereo=1;sprop-stereo=1' })],
      },
    });

    clientPc.addTransceiver('video', { direction: 'recvonly' });
    clientPc.addTransceiver('audio', { direction: 'recvonly' });
    clientPc.createDataChannel('control', { ordered: true });

    const receivedAudioRtp = [];
    const remoteTracks = [];
    clientPc.onTrack.subscribe((track) => {
      remoteTracks.push(track);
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

    // Distinct msid lines in negotiated SDP for video and audio streams
    assert.ok(
      answer.sdp.includes(`a=msid:${bridge.videoStream.id} `),
      'SDP answer must carry videoStream.id msid',
    );
    assert.ok(
      answer.sdp.includes(`a=msid:${bridge.audioStream.id} `),
      'SDP answer must carry audioStream.id msid',
    );
    assert.match(answer.sdp, /minptime=10/);
    assert.match(answer.sdp, /ptime=10/);
    assert.match(answer.sdp, /maxptime=20/);
    assert.match(answer.sdp, /stereo=1/);

    await waitFor(
      () => bridge.steamSession === mockSession && remoteTracks.length >= 2,
      { label: 'mock Steam session and remote tracks ready' },
    );

    // 2. Strict monotonic Opus TOC-based RTP timestamping even when Steam timestamps jump wildly
    const frame10a = Buffer.from([12 << 3, 0x01, 0x02]); // 10ms -> 480
    const frame20a = Buffer.from([0xf8, 0xff, 0xfe, 0x03]); // 20ms -> 960
    const frame10b = Buffer.from([12 << 3, 0x04, 0x05]); // 10ms -> 480
    const frame20b = Buffer.from([13 << 3, 0x06, 0x07]); // 20ms -> 960
    const frame10c = Buffer.from([12 << 3, 0x08, 0x09]); // 10ms -> 480

    mockSession.emit('audio', { data: frame10a, timestamp: 100, frequency: 48000 });
    mockSession.emit('audio', { data: frame20a, timestamp: 999_999_999, frequency: 48000 });
    mockSession.emit('audio', { data: frame10b, timestamp: 50, frequency: 48000 });
    mockSession.emit('audio', { data: frame20b, timestamp: 42_000_000, frequency: 48000 });
    mockSession.emit('audio', { data: frame10c, timestamp: 0, frequency: 48000 });

    await waitFor(() => receivedAudioRtp.length >= 5, { label: '5 Opus RTP packets received' });

    assert.equal(receivedAudioRtp[0].header.marker, true);
    for (let i = 1; i < 5; i++) {
      assert.equal(receivedAudioRtp[i].header.marker, false);
    }

    const deltas = [];
    for (let i = 1; i < 5; i++) {
      deltas.push((receivedAudioRtp[i].header.timestamp - receivedAudioRtp[i - 1].header.timestamp) >>> 0);
    }
    assert.deepEqual(deltas, [480, 960, 480, 960], 'RTP timestamps must track Opus TOC durations with zero drift');

    testPassed = true;
  } finally {
    if (!testPassed) {
      process.exitCode = 1;
    }
    try {
      await clientPc?.close();
    } catch {}
    try {
      bridge?.cleanup('v05_test_done');
    } catch {}
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 150);
});
