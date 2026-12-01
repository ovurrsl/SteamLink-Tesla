import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RTCIceCandidate, RTCPeerConnection, useH264, useOPUS } from 'werift';

import { createBridgeSession } from '../bridge.mjs';
import { discoverLocalSteam } from '../steam/discovery.mjs';
import {
  computeSessionAuthToken,
  createDeviceToken,
  decryptControlPayload,
  encryptControlPayload,
  symmetricDecrypt,
  symmetricEncrypt,
} from '../steam/crypto.mjs';
import {
  CAuthenticationRequestMsg,
  CAuthenticationResponseMsg,
  CHIDMessageFromRemote,
  CHIDMessageToRemote,
  CKeepAliveMsg,
  CMsgRemoteClientBroadcastStatus,
  CMsgRemoteDeviceAuthorizationConfirmed,
  CMsgRemoteDeviceAuthorizationRequest,
  CMsgRemoteDeviceAuthorizationResponse,
  CMsgRemoteDeviceStreamingRequest,
  CMsgRemoteDeviceStreamingResponse,
  CNegotiationCompleteMsg,
  CNegotiationInitMsg,
  CNegotiationSetConfigMsg,
  CRemoteHIDMsg,
  CServerHandshakeMsg,
  CStartAudioDataMsg,
  CStartVideoDataMsg,
  ERemoteClientBroadcastMsg,
  ERemoteClientService,
  ERemoteDeviceAuthorizationResult,
  ERemoteDeviceStreamingResult,
  EStreamAudioCodec,
  EStreamChannel,
  EStreamControlMessage,
  EStreamDataMessage,
  EStreamTransport,
  EStreamVersion,
  EStreamVideoCodec,
  decodeBroadcastPacket,
  decodeMessage,
  encodeBroadcastPacket,
  encodeMessage,
} from '../steam/proto.mjs';
import {
  PacketType,
  VideoFrameFlag,
  parseSessionPacket,
  serializeSessionPacket,
} from '../steam/session.mjs';

function waitFor(conditionFn, { timeoutMs = 8000, intervalMs = 20, label = 'condition' } = {}) {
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

function reassembleH264Rtp(packets) {
  const nals = [];
  let fuChunks = null;
  let fuHeaderByte = 0;

  for (const pkt of packets) {
    const payload = Buffer.from(pkt.payload);
    const type = payload[0] & 0x1f;
    if (type >= 1 && type <= 23) {
      nals.push(payload);
    } else if (type === 28) {
      const fuInd = payload[0];
      const fuHdr = payload[1];
      const start = (fuHdr & 0x80) !== 0;
      const end = (fuHdr & 0x40) !== 0;
      const nalHdr = (fuInd & 0xe0) | (fuHdr & 0x1f);
      if (start) {
        fuHeaderByte = nalHdr;
        fuChunks = [Buffer.from([fuHeaderByte]), payload.subarray(2)];
      } else if (fuChunks) {
        fuChunks.push(payload.subarray(2));
      }
      if (end && fuChunks) {
        nals.push(Buffer.concat(fuChunks));
        fuChunks = null;
      }
    }
  }
  return nals;
}

/**
 * Create a local mock Steam Remote Play responder on 127.0.0.1 supporting:
 * - UDP Discovery (Status)
 * - X25519 PIN pairing
 * - Streaming request + session key encryption
 * - IHS UDP session handshake, auth, negotiation, RemoteHID gamepad, and video/audio streaming
 */
async function startMockSteamServer({ expectedPin = '4242', hostClientId = '777000111', steamId = '76561198000009999' } = {}) {
  const discoverySock = dgram.createSocket('udp4');
  const streamSock = dgram.createSocket('udp4');

  await new Promise((resolve) => discoverySock.bind(0, '127.0.0.1', resolve));
  await new Promise((resolve) => streamSock.bind(0, '127.0.0.1', resolve));

  const discoveryPort = discoverySock.address().port;
  const streamPort = streamSock.address().port;

  let sharedSecret = null;
  let pairedClientId = null;
  let sessionKey = null;
  let clientPeer = null;
  let clientConnId = 0;
  const hostConnId = 7;
  let hostCtrlPacketId = 0;
  let hostVideoPacketId = 0;
  let hostAudioPacketId = 0;
  let hostEncryptSeq = 0n;
  let expectedClientSeq = 0n;
  let videoSeq = 0;
  let frameCounter = 0;

  const events = {
    discoveryCount: 0,
    authRequests: 0,
    authConfirmed: false,
    streamRequests: 0,
    sessionConnected: false,
    gamepadReports: [],
    disconnectReceived: false,
  };

  function sendStreamControl(controlType, MessageType, obj, plaintext = false) {
    if (!clientPeer) return;
    const protoBytes = encodeMessage(MessageType, obj);
    const payload = plaintext
      ? protoBytes
      : encryptControlPayload(protoBytes, sessionKey, hostEncryptSeq++);
    const body = Buffer.allocUnsafe(1 + payload.length);
    body[0] = controlType & 0xff;
    payload.copy(body, 1);

    const pkt = serializeSessionPacket(
      {
        hasCrc: false,
        type: PacketType.Reliable,
        srcConnectionId: hostConnId,
        dstConnectionId: clientConnId,
        channelId: EStreamChannel.k_EStreamChannelControl,
        fragmentId: 0,
        packetId: hostCtrlPacketId++ & 0xffff,
      },
      body,
    );
    streamSock.send(pkt, clientPeer.port, clientPeer.address);
  }

  function sendMockVideoFrame(rawNal, isKeyFrame = true) {
    if (!clientPeer) return;
    const frameId = frameCounter++ & 0xffff;
    const timestamp = (frameCounter * 16667) >>> 0;

    // Raw NAL payload (NeedStartSequence + NeedEscape=false since we supply Annex-B directly or NeedStartSequence without NeedEscape)
    const annexB = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x01]), rawNal]);
    const header = Buffer.allocUnsafe(1 + 12 + 7);
    header[0] = EStreamDataMessage.k_EStreamDataPacket;
    header.writeUInt16LE(frameId, 1);
    header.writeUInt32LE(timestamp, 3);
    // Remaining 6 bytes of 12B IHS_SessionDataFrameHeader = 0
    header.fill(0, 7, 13);
    // 7B video fragment header
    header.writeUInt16LE(videoSeq++ & 0xffff, 13);
    header[15] = VideoFrameFlag.FrameFinish | (isKeyFrame ? VideoFrameFlag.KeyFrame : 0);
    header.writeUInt16LE(0, 16);
    header.writeUInt16LE(0, 18);

    const frameBody = Buffer.concat([header, annexB]);
    const mtuLimit = 1000;
    if (frameBody.length <= mtuLimit) {
      const pkt = serializeSessionPacket(
        {
          hasCrc: false,
          type: PacketType.Unreliable,
          srcConnectionId: hostConnId,
          dstConnectionId: clientConnId,
          channelId: 3,
          fragmentId: 0,
          packetId: hostVideoPacketId++ & 0xffff,
        },
        frameBody,
      );
      streamSock.send(pkt, clientPeer.port, clientPeer.address);
      return;
    }

    const numFrags = Math.ceil(frameBody.length / mtuLimit);
    for (let i = 0; i < numFrags; i++) {
      const slice = frameBody.subarray(i * mtuLimit, (i + 1) * mtuLimit);
      const isHead = i === 0;
      const pkt = serializeSessionPacket(
        {
          hasCrc: false,
          type: isHead ? PacketType.Unreliable : PacketType.UnreliableFrag,
          srcConnectionId: hostConnId,
          dstConnectionId: clientConnId,
          channelId: 3,
          fragmentId: isHead ? numFrags - 1 : i - 1,
          packetId: hostVideoPacketId++ & 0xffff,
        },
        slice,
      );
      streamSock.send(pkt, clientPeer.port, clientPeer.address);
    }
  }

  function sendMockAudioFrame(opusFrame) {
    if (!clientPeer) return;
    const header = Buffer.allocUnsafe(1 + 12);
    header[0] = EStreamDataMessage.k_EStreamDataPacket;
    header.writeUInt16LE(frameCounter & 0xffff, 1);
    header.writeUInt32LE((frameCounter * 20000) >>> 0, 3);
    header.fill(0, 7, 13);
    const frameBody = Buffer.concat([header, opusFrame]);
    const pkt = serializeSessionPacket(
      {
        hasCrc: false,
        type: PacketType.Unreliable,
        srcConnectionId: hostConnId,
        dstConnectionId: clientConnId,
        channelId: 4,
        fragmentId: 0,
        packetId: hostAudioPacketId++ & 0xffff,
      },
      frameBody,
    );
    streamSock.send(pkt, clientPeer.port, clientPeer.address);
  }

  discoverySock.on('message', (raw, rinfo) => {
    const pkt = decodeBroadcastPacket(raw);
    if (!pkt) return;

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgDiscovery) {
      events.discoveryCount++;
      const statusPkt = encodeBroadcastPacket(
        {
          client_id: hostClientId,
          msg_type: ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgStatus,
          instance_id: '1',
        },
        {
          version: 8,
          min_version: 6,
          connect_port: discoveryPort,
          hostname: 'MOCK-STEAM-PC',
          enabled_services:
            ERemoteClientService.k_ERemoteClientServiceRemoteControl |
            ERemoteClientService.k_ERemoteClientServiceGameStreaming,
          euniverse: 1,
          ostype: 20,
          is64bit: true,
          users: [{ steamid: steamId, auth_key_id: 1 }],
          ip_addresses: ['127.0.0.1'],
        },
        CMsgRemoteClientBroadcastStatus,
      );
      discoverySock.send(statusPkt, rinfo.port, rinfo.address);
      return;
    }

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationRequest) {
      events.authRequests++;
      const req = decodeMessage(CMsgRemoteDeviceAuthorizationRequest, pkt.payload);
      pairedClientId = String(pkt.header.client_id);

      const pinHash = crypto.createHash('sha256').update(expectedPin, 'utf8').digest();
      const clientRawPub = Buffer.allocUnsafe(32);
      for (let i = 0; i < 32; i++) {
        clientRawPub[i] = req.auth_key[i] ^ pinHash[i];
      }

      const x25519Prefix = Buffer.from([
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x03, 0x21, 0x00,
      ]);
      const clientPubKey = crypto.createPublicKey({
        key: Buffer.concat([x25519Prefix, clientRawPub]),
        format: 'der',
        type: 'spki',
      });
      const { publicKey: hostPub, privateKey: hostPriv } = crypto.generateKeyPairSync('x25519');
      const hostSpki = hostPub.export({ format: 'der', type: 'spki' });
      const hostRawPub = hostSpki.subarray(hostSpki.length - 32);
      const maskedHostPub = Buffer.allocUnsafe(32);
      for (let i = 0; i < 32; i++) {
        maskedHostPub[i] = hostRawPub[i] ^ pinHash[i];
      }

      const dhSecret = crypto.diffieHellman({ privateKey: hostPriv, publicKey: clientPubKey });
      sharedSecret = crypto.createHash('sha256').update(dhSecret).digest();
      const deviceToken = createDeviceToken(pairedClientId, sharedSecret);

      const respPkt = encodeBroadcastPacket(
        {
          client_id: hostClientId,
          msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse,
        },
        {
          result: ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess,
          steamid: steamId,
          auth_key: maskedHostPub,
          device_token: deviceToken,
        },
        CMsgRemoteDeviceAuthorizationResponse,
      );
      discoverySock.send(respPkt, rinfo.port, rinfo.address);
      return;
    }

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationConfirmed) {
      const msg = decodeMessage(CMsgRemoteDeviceAuthorizationConfirmed, pkt.payload);
      if (msg.result === ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess) {
        events.authConfirmed = true;
      }
      return;
    }

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingRequest) {
      events.streamRequests++;
      const req = decodeMessage(CMsgRemoteDeviceStreamingRequest, pkt.payload);
      const decToken = symmetricDecrypt(req.device_token, sharedSecret);
      assert.equal(decToken.readBigUInt64LE(0), BigInt(pairedClientId));

      sessionKey = crypto.randomBytes(32);
      const encSessionKey = symmetricEncrypt(sessionKey, sharedSecret);

      const respPkt = encodeBroadcastPacket(
        {
          client_id: hostClientId,
          msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingResponse,
        },
        {
          request_id: req.request_id,
          result: ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSuccess,
          port: streamPort,
          encrypted_session_key: encSessionKey,
          transport: EStreamTransport.k_EStreamTransportUDP,
        },
        CMsgRemoteDeviceStreamingResponse,
      );
      discoverySock.send(respPkt, rinfo.port, rinfo.address);
    }
  });

  const plaintextCtrlTypes = new Set([
    EStreamControlMessage.k_EStreamControlAuthenticationRequest,
    EStreamControlMessage.k_EStreamControlClientHandshake,
  ]);

  streamSock.on('message', (raw, rinfo) => {
    const pkt = parseSessionPacket(raw);
    if (!pkt) return;
    const { header, body } = pkt;

    if (header.type === PacketType.Connect) {
      clientPeer = { address: rinfo.address, port: rinfo.port };
      clientConnId = header.srcConnectionId;
      const ack = serializeSessionPacket({
        hasCrc: false,
        type: PacketType.ConnectACK,
        srcConnectionId: hostConnId,
        dstConnectionId: clientConnId,
        channelId: EStreamChannel.k_EStreamChannelDiscovery,
        fragmentId: 0,
        packetId: 0,
      });
      streamSock.send(ack, rinfo.port, rinfo.address);
      return;
    }

    if (header.type === PacketType.Disconnect) {
      events.disconnectReceived = true;
      return;
    }

    if (header.type === PacketType.Reliable && header.channelId === EStreamChannel.k_EStreamChannelControl) {
      const ackBody = Buffer.allocUnsafe(4);
      ackBody.writeUInt32LE(header.sendTimestamp >>> 0, 0);
      const ackPkt = serializeSessionPacket(
        {
          hasCrc: false,
          type: PacketType.ACK,
          srcConnectionId: hostConnId,
          dstConnectionId: clientConnId,
          channelId: header.channelId,
          fragmentId: 0,
          packetId: header.packetId,
        },
        ackBody,
      );
      streamSock.send(ackPkt, rinfo.port, rinfo.address);

      const ctrlType = body[0];
      let payload = body.subarray(1);
      if (!plaintextCtrlTypes.has(ctrlType)) {
        const dec = decryptControlPayload(payload, sessionKey);
        if (dec.sequence !== expectedClientSeq) return;
        expectedClientSeq++;
        payload = dec.payload;
      }

      if (ctrlType === EStreamControlMessage.k_EStreamControlClientHandshake) {
        sendStreamControl(
          EStreamControlMessage.k_EStreamControlServerHandshake,
          CServerHandshakeMsg,
          { info: { mtu: 1400 } },
          true,
        );
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlAuthenticationRequest) {
        const authReq = decodeMessage(CAuthenticationRequestMsg, payload);
        const expectedTok = computeSessionAuthToken(sessionKey);
        const ok = Buffer.from(authReq.token).equals(expectedTok);
        sendStreamControl(
          EStreamControlMessage.k_EStreamControlAuthenticationResponse,
          CAuthenticationResponseMsg,
          { result: ok ? 0 : 1, version: EStreamVersion.k_EStreamVersionCurrent },
          true,
        );
        if (ok) {
          sendStreamControl(
            EStreamControlMessage.k_EStreamControlNegotiationInit,
            CNegotiationInitMsg,
            {
              reliable_data: false,
              supported_audio_codecs: [EStreamAudioCodec.k_EStreamAudioCodecOpus],
              supported_video_codecs: [EStreamVideoCodec.k_EStreamVideoCodecH264],
              supports_remote_hid: true,
            },
          );
        }
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlNegotiationSetConfig) {
        const setCfg = decodeMessage(CNegotiationSetConfigMsg, payload);
        sendStreamControl(
          EStreamControlMessage.k_EStreamControlNegotiationSetConfig,
          CNegotiationSetConfigMsg,
          { config: setCfg.config },
        );
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlNegotiationComplete) {
        events.sessionConnected = true;
        sendStreamControl(EStreamControlMessage.k_EStreamControlStartVideoData, CStartVideoDataMsg, {
          channel: 3,
          codec: EStreamVideoCodec.k_EStreamVideoCodecH264,
          width: 1920,
          height: 1080,
        });
        sendStreamControl(EStreamControlMessage.k_EStreamControlStartAudioData, CStartAudioDataMsg, {
          channel: 4,
          codec: EStreamAudioCodec.k_EStreamAudioCodecOpus,
          frequency: 48000,
          channels: 2,
        });
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlRemoteHID) {
        const wrapper = decodeMessage(CRemoteHIDMsg, payload);
        const hidFrom = decodeMessage(CHIDMessageFromRemote, wrapper.data);
        if (hidFrom.update_device_list?.devices?.length) {
          sendStreamControl(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
            data: encodeMessage(CHIDMessageToRemote, {
              request_id: 1,
              device_open: { info: hidFrom.update_device_list.devices[0] },
            }),
          });
          sendStreamControl(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
            data: encodeMessage(CHIDMessageToRemote, {
              request_id: 2,
              device_start_input_reports: { device: 1, length: 56 },
            }),
          });
        } else if (hidFrom.reports?.device_reports?.length) {
          for (const devRep of hidFrom.reports.device_reports) {
            for (const rep of devRep.reports ?? []) {
              if (rep.full_report && rep.full_report.length >= 28) {
                const buf = Buffer.from(rep.full_report);
                events.gamepadReports.push({
                  leftX: buf.readInt16LE(0),
                  leftY: buf.readInt16LE(2),
                  rightX: buf.readInt16LE(4),
                  rightY: buf.readInt16LE(6),
                  leftTrigger: buf.readInt16LE(8),
                  rightTrigger: buf.readInt16LE(10),
                  buttonsMask: buf.readUInt16LE(16),
                });
              }
            }
          }
        }
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlKeepAlive) {
        decodeMessage(CKeepAliveMsg, payload);
      }
    }
  });

  return {
    discoveryPort,
    streamPort,
    events,
    sendMockVideoFrame,
    sendMockAudioFrame,
    close() {
      try { discoverySock.close(); } catch {}
      try { streamSock.close(); } catch {}
    },
  };
}

test('E2E loopback: discovery -> PIN pairing -> H.264/Opus RTP -> Gamepad DataChannel -> disconnect', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'steamlink-e2e-'));
  const authFilePath = path.join(tempDir, '.steam-auth.json');
  const mockSteam = await startMockSteamServer({ expectedPin: '4242' });

  let bridge = null;
  let clientPc = null;
  let testPassed = false;

  try {
    bridge = createBridgeSession({
      hostName: 'TEST-HOST',
      authFilePath,
      mode: 'stream',
      quality: 'balanced',
      iceServers: [],
      discoverHost: () =>
        discoverLocalSteam({
          host: '127.0.0.1',
          port: mockSteam.discoveryPort,
          timeoutMs: 1500,
        }),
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

    const receivedControlMsgs = [];
    controlDc.onMessage.subscribe((raw) => {
      const txt = typeof raw === 'string' ? raw : raw.toString('utf8');
      receivedControlMsgs.push(JSON.parse(txt));
    });

    const receivedVideoRtp = [];
    const receivedAudioRtp = [];
    clientPc.onTrack.subscribe((track) => {
      track.onReceiveRtp.subscribe((rtp) => {
        if (track.kind === 'video') {
          receivedVideoRtp.push(rtp);
        } else if (track.kind === 'audio') {
          receivedAudioRtp.push(rtp);
        }
      });
    });

    // Wire ICE candidates in-memory between clientPc and bridge.pc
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

    // 1. Wait for pin_required from bridge after discovery
    const pinReq = await waitFor(
      () => receivedControlMsgs.find((m) => m.type === 'pin_required'),
      { label: 'pin_required message' },
    );
    assert.equal(pinReq.host, 'MOCK-STEAM-PC');
    assert.ok(mockSteam.events.discoveryCount >= 1);

    // 2. Submit 4-digit PIN and verify pin_ok + Steam session connected
    controlDc.send(JSON.stringify({ type: 'pin_submit', pin: '4242' }));
    const pinOk = await waitFor(
      () => receivedControlMsgs.find((m) => m.type === 'pin_ok'),
      { label: 'pin_ok message' },
    );
    assert.equal(pinOk.host, 'MOCK-STEAM-PC');
    await waitFor(() => mockSteam.events.authConfirmed, {
      label: 'CMsgRemoteDeviceAuthorizationConfirmed received by mock Steam',
    });

    await waitFor(() => mockSteam.events.sessionConnected && bridge.steamSession?.videoChannelId === 3 && bridge.steamSession?.audioChannelId === 4, {
      label: 'Steam session video/audio channel start',
    });

    // Verify auth persistence file was written
    const savedAuth = JSON.parse(await fs.readFile(authFilePath, 'utf8'));
    assert.ok(savedAuth.hosts['777000111']?.secretKeyHex);

    // 3. Mock Steam emits a >MTU H.264 IDR NAL (forces FU-A over WebRTC) and an Opus frame
    const idrNal = Buffer.alloc(2600, 0x42);
    idrNal[0] = 0x65; // IDR slice
    const opusFrame = Buffer.from([0xf8, 0xff, 0xfe, 0x10, 0x20, 0x30, 0x40]);

    mockSteam.sendMockVideoFrame(idrNal, true);
    mockSteam.sendMockAudioFrame(opusFrame);

    // Wait for FU-A packets (>= 3 packets for 2600B @ 1200B MTU) and Opus packet
    await waitFor(() => receivedVideoRtp.length >= 3 && receivedAudioRtp.length >= 1, {
      label: 'WebRTC H.264 and Opus RTP packets',
    });

    assert.ok(receivedVideoRtp.length >= 3, 'Expected FU-A fragmented H.264 RTP packets');
    const reassembledNals = reassembleH264Rtp(receivedVideoRtp);
    assert.ok(reassembledNals.some((n) => n.equals(idrNal)), 'Reassembled H.264 NAL must match mock Steam IDR');
    assert.equal(receivedVideoRtp[receivedVideoRtp.length - 1].header.marker, true);

    assert.equal(Buffer.from(receivedAudioRtp[0].payload).equals(opusFrame), true);

    // 4. Wait for RemoteHID device open on bridge, then send Gamepad input over input DataChannel
    await waitFor(() => inputDc.readyState === 'open' && bridge.steamSession?._hidDeviceOpen, {
      label: 'RemoteHID gamepad ready',
    });

    inputDc.send(
      JSON.stringify({
        type: 'gamepad',
        kind: 'xbox-360',
        buttons: [1, 0, 0, 0, 0, 0, 0, 0.75], // A pressed, RT = 0.75
        axes: [0.5, -0.5, 0, 0],
        ts: Date.now(),
      }),
    );

    const activeReport = await waitFor(
      () => mockSteam.events.gamepadReports.find((r) => (r.buttonsMask & 1) === 1),
      { label: 'Gamepad HID report received by mock Steam' },
    );
    assert.equal(activeReport.buttonsMask & 1, 1);
    assert.ok(activeReport.leftX > 15000);
    assert.ok(activeReport.leftY < -15000);
    assert.ok(activeReport.rightTrigger > 20000);

    // 5. Disconnect WebRTC peer and verify Steam session stops cleanly
    await clientPc.close();
    bridge.cleanup('test_done');

    await waitFor(() => mockSteam.events.disconnectReceived && bridge.steamSession === null, {
      label: 'Steam session disconnect cleanup and PacketType.Disconnect',
    });
    testPassed = true;
  } finally {
    if (!testPassed) {
      process.exitCode = 1;
    }
    try {
      await clientPc?.close();
    } catch {}
    try {
      bridge?.cleanup('finally');
    } catch {}
    mockSteam.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

// werift@0.22.x leaves internal UDP/timer handles referenced after RTCPeerConnection.close().
// Allow node:test to flush TAP output and exit with its recorded exitCode.
after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 150);
});
