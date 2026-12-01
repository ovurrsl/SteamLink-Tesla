import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STEAM_DISCOVERY_MAGIC,
  ERemoteClientBroadcastMsg,
  ERemoteClientService,
  ERemoteDeviceAuthorizationResult,
  ERemoteDeviceStreamingResult,
  EStreamTransport,
  EStreamChannel,
  EStreamControlMessage,
  EStreamDataMessage,
  EStreamVersion,
  EStreamVideoCodec,
  EStreamAudioCodec,
  EStreamMouseButton,
  EStreamMouseWheelDirection,
  EHIDDeviceLocation,
  CMsgRemoteClientBroadcastHeader,
  CMsgRemoteClientBroadcastDiscovery,
  CMsgRemoteClientBroadcastStatus,
  CMsgRemoteDeviceAuthorizationRequest,
  CKeyEscrow_Ticket,
  CMsgRemoteDeviceAuthorizationResponse,
  CMsgRemoteDeviceAuthorizationConfirmed,
  CMsgRemoteDeviceStreamingRequest,
  CMsgRemoteDeviceStreamingResponse,
  CMsgRemoteClientStartStream,
  CMsgRemoteClientStartStreamResponse,
  CClientHandshakeMsg,
  CServerHandshakeMsg,
  CAuthenticationRequestMsg,
  CAuthenticationResponseMsg,
  CKeepAliveMsg,
  CNegotiationInitMsg,
  CNegotiationSetConfigMsg,
  CStartVideoDataMsg,
  CStartAudioDataMsg,
  CInputGamepadStateMsg,
  CInputKeyDownMsg,
  CInputKeyUpMsg,
  CInputTextMsg,
  CInputMouseMotionMsg,
  CInputMouseDownMsg,
  CInputMouseUpMsg,
  CInputMouseWheelMsg,
  CRemoteHIDMsg,
  CHIDMessageToRemote,
  CHIDMessageFromRemote,
  CCMRemoteClient_ServerMessage,
  encodeMessage,
  decodeMessage,
  encodeBroadcastPacket,
  decodeBroadcastPacket,
} from '../steam/proto.mjs';
import { CmRemotePlayClient } from '../steam/cm-remoteplay.mjs';

test('Discovery broadcast packet encode/decode round-trip and framing guards', () => {
  assert.deepEqual(
    STEAM_DISCOVERY_MAGIC,
    Buffer.from([0xff, 0xff, 0xff, 0xff, 0x21, 0x4c, 0x5f, 0xa0]),
  );

  const discoveryPkt = encodeBroadcastPacket(
    {
      client_id: 9876543210123456n,
      msg_type: ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgDiscovery,
      instance_id: 42,
    },
    { seq_num: 7, client_ids: [111n, 222n] },
    CMsgRemoteClientBroadcastDiscovery,
  );

  const parsedDiscovery = decodeBroadcastPacket(discoveryPkt);
  assert.ok(parsedDiscovery);
  assert.equal(parsedDiscovery.header.client_id, '9876543210123456');
  assert.equal(parsedDiscovery.header.instance_id, '42');
  assert.equal(parsedDiscovery.msgType, ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgDiscovery);

  const discoveryBody = decodeMessage(CMsgRemoteClientBroadcastDiscovery, parsedDiscovery.payload);
  assert.equal(discoveryBody.seq_num, 7);
  assert.deepEqual(discoveryBody.client_ids, ['111', '222']);

  // Status broadcast round-trip
  const statusPkt = encodeBroadcastPacket(
    {
      client_id: 1234567890n,
      msg_type: ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgStatus,
    },
    {
      version: 8,
      min_version: 6,
      connect_port: 27036,
      hostname: 'TESLA-PC',
      enabled_services:
        ERemoteClientService.k_ERemoteClientServiceRemoteControl |
        ERemoteClientService.k_ERemoteClientServiceGameStreaming,
      ostype: 16,
      is64bit: true,
      users: [{ steamid: 76561198000000001n, auth_key_id: 99 }],
      euniverse: 1,
      screen_locked: false,
      games_running: true,
      remoteplay_active: true,
      ip_addresses: ['127.0.0.1', '192.168.1.50'],
    },
    CMsgRemoteClientBroadcastStatus,
  );

  const parsedStatus = decodeBroadcastPacket(statusPkt);
  assert.ok(parsedStatus);
  assert.equal(parsedStatus.msgType, ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgStatus);
  const status = decodeMessage(CMsgRemoteClientBroadcastStatus, parsedStatus.payload);
  assert.equal(status.hostname, 'TESLA-PC');
  assert.equal(status.connect_port, 27036);
  assert.equal(status.enabled_services, 3);
  assert.equal(status.games_running, true);
  assert.equal(status.users.length, 1);
  assert.equal(status.users[0].steamid, '76561198000000001');
  assert.deepEqual(status.ip_addresses, ['127.0.0.1', '192.168.1.50']);

  // Reject malformed packets
  assert.equal(decodeBroadcastPacket(Buffer.alloc(10)), null);
  const badMagic = Buffer.from(discoveryPkt);
  badMagic[0] = 0x00;
  assert.equal(decodeBroadcastPacket(badMagic), null);
  assert.equal(decodeBroadcastPacket(discoveryPkt.subarray(0, discoveryPkt.length - 1)), null);
});

test('Device authorization request, ticket, and response round-trips', () => {
  const ticketBuf = encodeMessage(CKeyEscrow_Ticket, {
    password: Buffer.from('1234', 'utf8'),
    identifier: 555666777n,
    payload: Buffer.from([1, 2, 3, 4]),
    timestamp: 1700000000,
    device_name: 'Tesla Model 3',
  });
  const ticket = decodeMessage(CKeyEscrow_Ticket, ticketBuf);
  assert.equal(ticket.password.toString('utf8'), '1234');
  assert.equal(ticket.identifier, '555666777');
  assert.equal(ticket.device_name, 'Tesla Model 3');

  const deviceToken = Buffer.alloc(32, 0xaa);
  const authKey = Buffer.alloc(32, 0xbb);
  const reqBuf = encodeMessage(CMsgRemoteDeviceAuthorizationRequest, {
    device_token: deviceToken,
    device_name: 'Tesla Model 3',
    encrypted_request: ticketBuf,
    auth_key: authKey,
    request_id: 101,
  });
  const req = decodeMessage(CMsgRemoteDeviceAuthorizationRequest, reqBuf);
  assert.deepEqual(req.device_token, deviceToken);
  assert.deepEqual(req.auth_key, authKey);
  assert.equal(req.device_name, 'Tesla Model 3');
  assert.equal(req.request_id, 101);

  const respBuf = encodeMessage(CMsgRemoteDeviceAuthorizationResponse, {
    result: ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess,
    steamid: 76561198012345678n,
    auth_key: Buffer.alloc(32, 0xcc),
    device_token: Buffer.alloc(32, 0xdd),
  });
  const resp = decodeMessage(CMsgRemoteDeviceAuthorizationResponse, respBuf);
  assert.equal(resp.result, ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess);
  assert.equal(resp.steamid, '76561198012345678');
  assert.deepEqual(resp.auth_key, Buffer.alloc(32, 0xcc));

  const confBuf = encodeMessage(CMsgRemoteDeviceAuthorizationConfirmed, {
    result: ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess,
  });
  const conf = decodeMessage(CMsgRemoteDeviceAuthorizationConfirmed, confBuf);
  assert.equal(conf.result, ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess);
});

test('Stream start, handshake, auth, negotiation, and media config round-trips', () => {
  // Enum sanity
  assert.equal(EStreamChannel.k_EStreamChannelControl, 1);
  assert.equal(EStreamChannel.k_EStreamChannelDataChannelStart, 3);
  assert.equal(EStreamControlMessage.k_EStreamControlKeepAlive, 9);
  assert.equal(EStreamDataMessage.k_EStreamDataPacket, 1);

  const streamReqBuf = encodeMessage(CMsgRemoteDeviceStreamingRequest, {
    request_id: 77,
    maximum_resolution_x: 1920,
    maximum_resolution_y: 1080,
    audio_channel_count: 2,
    stream_desktop: true,
    device_token: Buffer.alloc(32, 0x11),
    enable_video_streaming: true,
    enable_audio_streaming: true,
    enable_input_streaming: true,
    client_id: 999888777n,
    supported_transport: [EStreamTransport.k_EStreamTransportUDP],
    maximum_framerate_numerator: 60,
    maximum_framerate_denominator: 1,
  });
  const streamReq = decodeMessage(CMsgRemoteDeviceStreamingRequest, streamReqBuf);
  assert.equal(streamReq.request_id, 77);
  assert.equal(streamReq.maximum_resolution_x, 1920);
  assert.equal(streamReq.maximum_resolution_y, 1080);
  assert.equal(streamReq.stream_desktop, true);
  assert.deepEqual(streamReq.supported_transport, [EStreamTransport.k_EStreamTransportUDP]);

  const streamRespBuf = encodeMessage(CMsgRemoteDeviceStreamingResponse, {
    request_id: 77,
    result: ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSuccess,
    port: 27031,
    encrypted_session_key: Buffer.alloc(48, 0x5a),
    transport: EStreamTransport.k_EStreamTransportUDP,
  });
  const streamResp = decodeMessage(CMsgRemoteDeviceStreamingResponse, streamRespBuf);
  assert.equal(streamResp.request_id, 77);
  assert.equal(streamResp.result, ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSuccess);
  assert.equal(streamResp.port, 27031);
  assert.equal(streamResp.encrypted_session_key.length, 48);

  const legacyStartBuf = encodeMessage(CMsgRemoteClientStartStream, {
    app_id: 0,
    gamepad_count: 1,
    maximum_resolution_x: 1280,
    maximum_resolution_y: 720,
    supported_transport: [EStreamTransport.k_EStreamTransportUDP],
  });
  const legacyStart = decodeMessage(CMsgRemoteClientStartStream, legacyStartBuf);
  assert.equal(legacyStart.gamepad_count, 1);
  assert.equal(legacyStart.maximum_resolution_x, 1280);

  const legacyRespBuf = encodeMessage(CMsgRemoteClientStartStreamResponse, {
    e_launch_result: 1,
    stream_port: 27031,
    auth_token: Buffer.from('token123'),
    transport: EStreamTransport.k_EStreamTransportUDP,
  });
  const legacyResp = decodeMessage(CMsgRemoteClientStartStreamResponse, legacyRespBuf);
  assert.equal(legacyResp.e_launch_result, 1);
  assert.equal(legacyResp.stream_port, 27031);

  const clientHs = decodeMessage(
    CClientHandshakeMsg,
    encodeMessage(CClientHandshakeMsg, { info: { network_test: 0 } }),
  );
  assert.equal(clientHs.info.network_test, 0);

  const serverHs = decodeMessage(
    CServerHandshakeMsg,
    encodeMessage(CServerHandshakeMsg, { info: { mtu: 1400 } }),
  );
  assert.equal(serverHs.info.mtu, 1400);

  const authReq = decodeMessage(
    CAuthenticationRequestMsg,
    encodeMessage(CAuthenticationRequestMsg, {
      token: Buffer.alloc(32, 0x22),
      version: EStreamVersion.k_EStreamVersionCurrent,
      steamid: 76561198000000001n,
    }),
  );
  assert.equal(authReq.version, EStreamVersion.k_EStreamVersionCurrent);
  assert.equal(authReq.token.length, 32);

  const authResp = decodeMessage(
    CAuthenticationResponseMsg,
    encodeMessage(CAuthenticationResponseMsg, {
      result: 0,
      version: EStreamVersion.k_EStreamVersionCurrent,
    }),
  );
  assert.equal(authResp.result, 0);

  assert.deepEqual(decodeMessage(CKeepAliveMsg, encodeMessage(CKeepAliveMsg, {})), {});

  const negInit = decodeMessage(
    CNegotiationInitMsg,
    encodeMessage(CNegotiationInitMsg, {
      reliable_data: true,
      supported_audio_codecs: [EStreamAudioCodec.k_EStreamAudioCodecOpus],
      supported_video_codecs: [EStreamVideoCodec.k_EStreamVideoCodecH264],
      supports_remote_hid: true,
    }),
  );
  assert.equal(negInit.reliable_data, true);
  assert.deepEqual(negInit.supported_video_codecs, [EStreamVideoCodec.k_EStreamVideoCodecH264]);

  const negCfg = decodeMessage(
    CNegotiationSetConfigMsg,
    encodeMessage(CNegotiationSetConfigMsg, {
      config: {
        reliable_data: true,
        selected_audio_codec: EStreamAudioCodec.k_EStreamAudioCodecOpus,
        selected_video_codec: EStreamVideoCodec.k_EStreamVideoCodecH264,
        enable_remote_hid: true,
      },
      streaming_client_config: {
        desired_resolution_x: 1920,
        desired_resolution_y: 1080,
        desired_framerate_numerator: 60,
        desired_framerate_denominator: 1,
      },
    }),
  );
  assert.equal(negCfg.config.selected_video_codec, EStreamVideoCodec.k_EStreamVideoCodecH264);
  assert.equal(negCfg.streaming_client_config.desired_resolution_x, 1920);

  const startVideo = decodeMessage(
    CStartVideoDataMsg,
    encodeMessage(CStartVideoDataMsg, {
      channel: 3,
      codec: EStreamVideoCodec.k_EStreamVideoCodecH264,
      width: 1920,
      height: 1080,
      codec_data: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67]),
    }),
  );
  assert.equal(startVideo.channel, 3);
  assert.equal(startVideo.width, 1920);

  const startAudio = decodeMessage(
    CStartAudioDataMsg,
    encodeMessage(CStartAudioDataMsg, {
      channel: 4,
      codec: EStreamAudioCodec.k_EStreamAudioCodecOpus,
      frequency: 48000,
      channels: 2,
    }),
  );
  assert.equal(startAudio.channel, 4);
  assert.equal(startAudio.frequency, 48000);
});

test('Input messages (Gamepad, Keyboard, Mouse, RemoteHID) encode/decode round-trips', () => {
  const gp = decodeMessage(
    CInputGamepadStateMsg,
    encodeMessage(CInputGamepadStateMsg, {
      input_mark: 12,
      controller_id: 0,
      buttons: 0x1001,
      left_stick_x: -16384,
      left_stick_y: 32767,
      right_stick_x: 0,
      right_stick_y: -500,
      left_trigger: 128,
      right_trigger: 255,
    }),
  );
  assert.equal(gp.input_mark, 12);
  assert.equal(gp.buttons, 0x1001);
  assert.equal(gp.left_stick_x, -16384);
  assert.equal(gp.right_trigger, 255);

  const kd = decodeMessage(
    CInputKeyDownMsg,
    encodeMessage(CInputKeyDownMsg, { input_mark: 1, scancode: 26, modifiers: 2, keycode: 87 }),
  );
  assert.equal(kd.scancode, 26);
  assert.equal(kd.modifiers, 2);

  const ku = decodeMessage(
    CInputKeyUpMsg,
    encodeMessage(CInputKeyUpMsg, { input_mark: 2, scancode: 26, keycode: 87 }),
  );
  assert.equal(ku.scancode, 26);

  const txt = decodeMessage(
    CInputTextMsg,
    encodeMessage(CInputTextMsg, { input_mark: 3, text_utf8: 'hello' }),
  );
  assert.equal(txt.text_utf8, 'hello');

  const mm = decodeMessage(
    CInputMouseMotionMsg,
    encodeMessage(CInputMouseMotionMsg, {
      input_mark: 4,
      x_normalized: 0.5,
      y_normalized: 0.25,
      dx: 10,
      dy: -5,
    }),
  );
  assert.ok(Math.abs(mm.x_normalized - 0.5) < 1e-6);
  assert.ok(Math.abs(mm.y_normalized - 0.25) < 1e-6);
  assert.equal(mm.dx, 10);
  assert.equal(mm.dy, -5);

  const md = decodeMessage(
    CInputMouseDownMsg,
    encodeMessage(CInputMouseDownMsg, {
      input_mark: 5,
      button: EStreamMouseButton.k_EStreamMouseButtonLeft,
    }),
  );
  assert.equal(md.button, EStreamMouseButton.k_EStreamMouseButtonLeft);

  const mu = decodeMessage(
    CInputMouseUpMsg,
    encodeMessage(CInputMouseUpMsg, {
      input_mark: 6,
      button: EStreamMouseButton.k_EStreamMouseButtonRight,
    }),
  );
  assert.equal(mu.button, EStreamMouseButton.k_EStreamMouseButtonRight);

  const mw = decodeMessage(
    CInputMouseWheelMsg,
    encodeMessage(CInputMouseWheelMsg, {
      input_mark: 7,
      direction: EStreamMouseWheelDirection.k_EStreamMouseWheelUp,
      amount: 1.5,
    }),
  );
  assert.equal(mw.direction, EStreamMouseWheelDirection.k_EStreamMouseWheelUp);
  assert.ok(Math.abs(mw.amount - 1.5) < 1e-6);

  // RemoteHID envelope + CHIDMessageFromRemote / CHIDMessageToRemote
  const hidFrom = decodeMessage(
    CHIDMessageFromRemote,
    encodeMessage(CHIDMessageFromRemote, {
      update_device_list: {
        devices: [
          {
            location: EHIDDeviceLocation.k_EDeviceLocationRemote,
            path: 'tesla-gamepad-0',
            vendor_id: 0x045e,
            product_id: 0x02ea,
            is_generic_gamepad: true,
            session_id: 1,
          },
        ],
      },
    }),
  );
  assert.equal(hidFrom.update_device_list.devices[0].path, 'tesla-gamepad-0');
  assert.equal(hidFrom.update_device_list.devices[0].vendor_id, 0x045e);

  const hidTo = decodeMessage(
    CHIDMessageToRemote,
    encodeMessage(CHIDMessageToRemote, {
      request_id: 1,
      device_start_input_reports: { device: 1, length: 64 },
    }),
  );
  assert.equal(hidTo.request_id, 1);
  assert.equal(hidTo.device_start_input_reports.device, 1);

  const hidWrap = decodeMessage(
    CRemoteHIDMsg,
    encodeMessage(CRemoteHIDMsg, {
      data: encodeMessage(CHIDMessageFromRemote, { close_all_devices: {} }),
      active_input: true,
    }),
  );
  assert.equal(hidWrap.active_input, true);
  assert.ok(hidWrap.data.length > 0);
});

test('CCMRemoteClient_ServerMessage reply_packet decodes repeated broadcast and raw auth payloads', () => {
  const client = new CmRemotePlayClient();
  const seen = [];
  client.on('remotePacket', (ev) => seen.push(ev));

  const broadcastResp = encodeBroadcastPacket(
    {
      client_id: 555666777n,
      msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse,
    },
    { result: 0, steamid: 76561198000001111n },
    CMsgRemoteDeviceAuthorizationResponse,
  );
  const rawResp = encodeMessage(CMsgRemoteDeviceAuthorizationResponse, {
    result: 0,
    steamid: 76561198000002222n,
  });

  const frame = encodeMessage(CCMRemoteClient_ServerMessage, {
    result: 1,
    remote_packet: {
      payload: [broadcastResp, rawResp],
    },
  });
  client._handleServerFrame(frame);

  assert.equal(seen.length, 2);
  assert.equal(seen[0].srcClientId, '555666777');
  assert.equal(seen[0].msgType, ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse);
  const dec0 = decodeMessage(CMsgRemoteDeviceAuthorizationResponse, seen[0].body);
  assert.equal(dec0.steamid, '76561198000001111');
  assert.equal(seen[1].srcClientId, null);
  assert.equal(seen[1].msgType, ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse);
  const dec1 = decodeMessage(CMsgRemoteDeviceAuthorizationResponse, seen[1].body);
  assert.equal(dec1.steamid, '76561198000002222');
});
