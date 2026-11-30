// Pure Node.js Steam Remote Play streaming session (StartStream + IHS UDP channels).
// Handles UDP control/video/audio channels, reliable/unreliable reassembly,
// keepalive, H.264 Annex-B NAL emission, Opus frame emission, and Gamepad/Keyboard/Mouse input.

import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  CAuthenticationRequestMsg,
  CAuthenticationResponseMsg,
  CClientHandshakeMsg,
  CDiscoveryPingRequest,
  CHIDMessageFromRemote,
  CHIDMessageToRemote,
  CInputGamepadStateMsg,
  CInputKeyDownMsg,
  CInputKeyUpMsg,
  CInputMouseDownMsg,
  CInputMouseMotionMsg,
  CInputMouseUpMsg,
  CInputMouseWheelMsg,
  CInputTextMsg,
  CKeepAliveMsg,
  CMsgRemoteDeviceProofRequest,
  CMsgRemoteDeviceProofResponse,
  CMsgRemoteDeviceStreamingCancelRequest,
  CMsgRemoteDeviceStreamingRequest,
  CMsgRemoteDeviceStreamingResponse,
  CNegotiationCompleteMsg,
  CNegotiationInitMsg,
  CNegotiationSetConfigMsg,
  CRemoteHIDMsg,
  CServerHandshakeMsg,
  CSetStreamingClientConfig,
  CSetTargetBitrateMsg,
  CStartAudioDataMsg,
  CStartVideoDataMsg,
  CStopRequest,
  CStreamDataLostMsg,
  CVideoDecoderInfoMsg,
  ERemoteClientBroadcastMsg,
  ERemoteDeviceStreamingResult,
  EStreamAudioCodec,
  EStreamChannel,
  EStreamControlMessage,
  EStreamDataMessage,
  EStreamDeviceFormFactor,
  EStreamDiscoveryMessage,
  EStreamInterface,
  EStreamMouseButton,
  EStreamMouseWheelDirection,
  EStreamTransport,
  EStreamVersion,
  EStreamVideoCodec,
  decodeBroadcastPacket,
  decodeMessage,
  encodeBroadcastPacket,
  encodeMessage,
} from './proto.mjs';
import {
  computeSessionAuthToken,
  crc32c,
  createDeviceToken,
  decryptControlPayload,
  encryptControlPayload,
  getStreamTimestamp1616,
  symmetricDecrypt,
  symmetricDecryptWithIV,
  symmetricEncrypt,
} from './crypto.mjs';
import { STEAM_DISCOVERY_PORT, generateClientId } from './discovery.mjs';
import { packConsoleHidReport, profileForKind } from '../input/hid-reports.mjs';

export const IHS_PACKET_HEADER_SIZE = 13;

export const PacketType = {
  Unconnected: 0,
  Connect: 1,
  ConnectACK: 2,
  Unreliable: 3,
  UnreliableFrag: 4,
  Reliable: 5,
  ReliableFrag: 6,
  ACK: 7,
  NACK: 8,
  Disconnect: 9,
  UnreliableNack: 10,
  UnreliableFEC: 11,
};

export const VideoFrameFlag = {
  NeedStartSequence: 0x01,
  NeedEscape: 0x02,
  SubFrameAdvance: 0x04,
  FrameFinish: 0x08,
  KeyFrame: 0x10,
  Encrypted: 0x20,
  ContentMode: 0x40,
};

const CONNECT_COOKIE = Buffer.from([0xc7, 0x3d, 0x8f, 0x3c]);

const PLAINTEXT_CONTROL_TYPES = new Set([
  EStreamControlMessage.k_EStreamControlAuthenticationRequest,
  EStreamControlMessage.k_EStreamControlAuthenticationResponse,
  EStreamControlMessage.k_EStreamControlClientHandshake,
  EStreamControlMessage.k_EStreamControlServerHandshake,
]);

const STREAMING_RESULT_NAMES = Object.fromEntries(
  Object.entries(ERemoteDeviceStreamingResult).map(([k, v]) => [v, k]),
);

// USB HID Usage Page 0x07 Keyboard/Keypad scancodes for browser KeyboardEvent.code
export const DOM_CODE_TO_HID_SCANCODE = {
  KeyA: 4, KeyB: 5, KeyC: 6, KeyD: 7, KeyE: 8, KeyF: 9, KeyG: 10, KeyH: 11,
  KeyI: 12, KeyJ: 13, KeyK: 14, KeyL: 15, KeyM: 16, KeyN: 17, KeyO: 18, KeyP: 19,
  KeyQ: 20, KeyR: 21, KeyS: 22, KeyT: 23, KeyU: 24, KeyV: 25, KeyW: 26, KeyX: 27,
  KeyY: 28, KeyZ: 29,
  Digit1: 30, Digit2: 31, Digit3: 32, Digit4: 33, Digit5: 34,
  Digit6: 35, Digit7: 36, Digit8: 37, Digit9: 38, Digit0: 39,
  Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44,
  Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48, Backslash: 49,
  Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56,
  CapsLock: 57,
  F1: 58, F2: 59, F3: 60, F4: 61, F5: 62, F6: 63,
  F7: 64, F8: 65, F9: 66, F10: 67, F11: 68, F12: 69,
  PrintScreen: 70, ScrollLock: 71, Pause: 72, Insert: 73, Home: 74, PageUp: 75,
  Delete: 76, End: 77, PageDown: 78,
  ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82,
  NumLock: 83, NumpadDivide: 84, NumpadMultiply: 85, NumpadSubtract: 86, NumpadAdd: 87,
  NumpadEnter: 88, Numpad1: 89, Numpad2: 90, Numpad3: 91, Numpad4: 92, Numpad5: 93,
  Numpad6: 94, Numpad7: 95, Numpad8: 96, Numpad9: 97, Numpad0: 98, NumpadDecimal: 99,
  ControlLeft: 224, ShiftLeft: 225, AltLeft: 226, MetaLeft: 227,
  ControlRight: 228, ShiftRight: 229, AltRight: 230, MetaRight: 231,
};

/**
 * Serialize a 13-byte IHS session packet (+ optional 4-byte CRC32C trailer).
 */
export function serializeSessionPacket(header, body = Buffer.alloc(0)) {
  const hasCrc = Boolean(header.hasCrc);
  const totalLen = IHS_PACKET_HEADER_SIZE + body.length + (hasCrc ? 4 : 0);
  const buf = Buffer.allocUnsafe(totalLen);
  buf[0] = (hasCrc ? 0x80 : 0) | (header.type & 0x7f);
  buf[1] = (header.retransmitCount ?? 0) & 0xff;
  buf[2] = (header.srcConnectionId ?? 0) & 0xff;
  buf[3] = (header.dstConnectionId ?? 0) & 0xff;
  buf[4] = (header.channelId ?? 0) & 0xff;
  buf.writeInt16LE(header.fragmentId ?? 0, 5);
  buf.writeUInt16LE((header.packetId ?? 0) & 0xffff, 7);
  buf.writeUInt32LE((header.sendTimestamp ?? getStreamTimestamp1616()) >>> 0, 9);
  if (body.length > 0) {
    body.copy(buf, IHS_PACKET_HEADER_SIZE);
  }
  if (hasCrc) {
    const c = crc32c(buf.subarray(0, IHS_PACKET_HEADER_SIZE + body.length));
    buf.writeUInt32LE(c, IHS_PACKET_HEADER_SIZE + body.length);
  }
  return buf;
}

/**
 * Parse a 13-byte IHS session packet and validate CRC32C if hasCrc bit is set.
 * @returns {{ header: object, body: Buffer } | null}
 */
export function parseSessionPacket(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  if (buf.length < IHS_PACKET_HEADER_SIZE) return null;

  const hasCrc = (buf[0] & 0x80) !== 0;
  const type = buf[0] & 0x7f;
  let bodyEnd = buf.length;
  if (hasCrc) {
    if (buf.length < IHS_PACKET_HEADER_SIZE + 4) return null;
    bodyEnd -= 4;
    const expected = buf.readUInt32LE(bodyEnd);
    const actual = crc32c(buf.subarray(0, bodyEnd));
    if (expected !== actual) return null;
  }

  return {
    header: {
      hasCrc,
      type,
      retransmitCount: buf[1],
      srcConnectionId: buf[2],
      dstConnectionId: buf[3],
      channelId: buf[4],
      fragmentId: buf.readInt16LE(5),
      packetId: buf.readUInt16LE(7),
      sendTimestamp: buf.readUInt32LE(9),
    },
    body: buf.subarray(IHS_PACKET_HEADER_SIZE, bodyEnd),
  };
}

/**
 * Append a video fragment into an Annex-B byte array, inserting start sequence (00 00 00 01)
 * and emulation prevention (0x03) bytes per ihslib frame_nal.c.
 */
export function appendVideoNalFragment(chunks, data, flags, tailHistory) {
  if (!(flags & VideoFrameFlag.NeedEscape)) {
    if (data.length > 0) {
      chunks.push(Buffer.from(data));
      const n = data.length;
      if (n >= 2) {
        tailHistory[0] = data[n - 2];
        tailHistory[1] = data[n - 1];
      } else if (n === 1) {
        tailHistory[0] = tailHistory[1];
        tailHistory[1] = data[0];
      }
      tailHistory[2] += n;
    }
    return;
  }

  const start = (flags & VideoFrameFlag.NeedStartSequence) !== 0;
  const out = [];
  let offset = 0;

  if (start) {
    out.push(0, 0, 0, 1);
    const direct = Math.min(data.length, 3);
    for (let i = 0; i < direct; i++) {
      out.push(data[i]);
    }
    offset = direct;
    tailHistory[2] += 4 + direct;
    if (out.length >= 2) {
      tailHistory[0] = out[out.length - 2];
      tailHistory[1] = out[out.length - 1];
    }
  }

  for (let i = offset; i < data.length; i++) {
    const val = data[i];
    if (val <= 3 && tailHistory[2] >= 2 && tailHistory[0] === 0 && tailHistory[1] === 0) {
      out.push(3);
      tailHistory[0] = tailHistory[1];
      tailHistory[1] = 3;
      tailHistory[2]++;
    }
    out.push(val);
    tailHistory[0] = tailHistory[1];
    tailHistory[1] = val;
    tailHistory[2]++;
  }

  if (out.length > 0) {
    chunks.push(Buffer.from(out));
  }
}

/**
 * Split an Annex-B bitstream buffer into individual NAL unit payloads (without start codes).
 * @param {Buffer} annexB
 * @returns {Buffer[]}
 */
export function splitAnnexBNals(annexB) {
  const nals = [];
  let i = 0;
  let nalStart = -1;

  while (i < annexB.length) {
    let scLen = 0;
    if (i + 3 < annexB.length && annexB[i] === 0 && annexB[i + 1] === 0 && annexB[i + 2] === 0 && annexB[i + 3] === 1) {
      scLen = 4;
    } else if (i + 2 < annexB.length && annexB[i] === 0 && annexB[i + 1] === 0 && annexB[i + 2] === 1) {
      scLen = 3;
    }
    if (scLen > 0) {
      if (nalStart >= 0 && i > nalStart) {
        nals.push(annexB.subarray(nalStart, i));
      }
      i += scLen;
      nalStart = i;
    } else {
      i++;
    }
  }
  if (nalStart >= 0 && annexB.length > nalStart) {
    nals.push(annexB.subarray(nalStart));
  } else if (nalStart < 0 && annexB.length > 0) {
    nals.push(annexB);
  }
  return nals;
}

/**
 * Pack a 56-byte IHS_HIDStateSDL Generic Gamepad wire report (version 3).
 * Compatible with 48-byte and 56-byte Steam RemoteHID Generic RAW layouts:
 * - bytes 0..11: LX, LY, RX, RY, LT, RT (int16LE)
 * - bytes 12..15: flags (uint32LE = 0)
 * - bytes 16..19: SDL_GamepadButton bitmask (uint32LE; bits 0..15 cover all 16 buttons + Guide [16])
 * - byte 27: Generic RAW V3 version byte (3)
 *
 * Accepts either Web Gamepad API shape ({ buttons: [...], axes: [...] })
 * or explicit mask/axes ({ buttonsMask, leftX, leftY, rightX, rightY, leftTrigger, rightTrigger }).
 */
export function packGamepadHidReport(input) {
  const buf = Buffer.alloc(56);
  let lx = 0;
  let ly = 0;
  let rx = 0;
  let ry = 0;
  let lt = 0;
  let rt = 0;
  let mask = 0;

  const clampI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(Number(v) || 0)));
  const axisToI16 = (v) => clampI16((Number(v) || 0) * 32767);
  const trigToI16 = (v) => Math.max(0, Math.min(32767, Math.round((Number(v) || 0) * 32767)));

  if (Array.isArray(input?.axes)) {
    lx = axisToI16(input.axes[0]);
    ly = axisToI16(input.axes[1]);
    rx = axisToI16(input.axes[2]);
    ry = axisToI16(input.axes[3]);
    if (input.axes.length > 4) lt = trigToI16((Number(input.axes[4]) + 1) / 2);
    if (input.axes.length > 5) rt = trigToI16((Number(input.axes[5]) + 1) / 2);
  } else {
    if (input?.leftX !== undefined) lx = clampI16(input.leftX);
    if (input?.leftY !== undefined) ly = clampI16(input.leftY);
    if (input?.rightX !== undefined) rx = clampI16(input.rightX);
    if (input?.rightY !== undefined) ry = clampI16(input.rightY);
    if (input?.leftTrigger !== undefined) lt = Math.max(0, clampI16(input.leftTrigger));
    if (input?.rightTrigger !== undefined) rt = Math.max(0, clampI16(input.rightTrigger));
  }

  if (Array.isArray(input?.buttons)) {
    const b = input.buttons;
    const pressed = (idx) => {
      const item = b[idx];
      if (typeof item === 'boolean') return item;
      if (typeof item === 'number') return item > 0.5;
      if (item && typeof item === 'object') return Boolean(item.pressed || item.value > 0.5);
      return false;
    };
    const btnVal = (idx) => {
      const item = b[idx];
      if (typeof item === 'boolean') return item ? 1 : 0;
      if (typeof item === 'number') return item;
      if (item && typeof item === 'object') return Number(item.value ?? (item.pressed ? 1 : 0));
      return 0;
    };
    // W3C Standard Gamepad -> Steam SDL_GamepadButton bits
    const map = [
      [0, 0],   // A / South
      [1, 1],   // B / East
      [2, 2],   // X / West
      [3, 3],   // Y / North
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
      [17, 15], // Misc1 / Touchpad Click
    ];
    for (const [w3cIdx, sdlBit] of map) {
      if (pressed(w3cIdx)) mask |= 1 << sdlBit;
    }
    if (b[6] !== undefined) {
      const btnLt = trigToI16(btnVal(6));
      lt = Array.isArray(input?.axes) && input.axes.length > 4 ? Math.max(lt, btnLt) : btnLt;
    }
    if (b[7] !== undefined) {
      const btnRt = trigToI16(btnVal(7));
      rt = Array.isArray(input?.axes) && input.axes.length > 5 ? Math.max(rt, btnRt) : btnRt;
    }
  } else if (typeof input?.buttonsMask === 'number') {
    mask = input.buttonsMask >>> 0;
  } else if (typeof input?.buttons === 'number') {
    mask = input.buttons >>> 0;
  }

  buf.writeInt16LE(lx, 0);
  buf.writeInt16LE(ly, 2);
  buf.writeInt16LE(rx, 4);
  buf.writeInt16LE(ry, 6);
  buf.writeInt16LE(lt, 8);
  buf.writeInt16LE(rt, 10);
  buf.writeUInt32LE(0, 12); // flags
  buf.writeUInt32LE(mask >>> 0, 16);
  buf[27] = 3; // Generic RAW V2/V3 version byte
  return buf;
}

/**
 * Parse a Steam RemoteHID output / feature report buffer for controller rumble parameters.
 * Supports Xbox 360 XUSB (8B / 6B), Xbox One GIP (0x09), DualShock 4 (0x05),
 * Steam Generic HID 16-bit rumble reports, and Steam Controller 0x8F haptic reports.
 * @param {Buffer|Uint8Array} data
 * @returns {{ strong: number, weak: number, durationMs: number } | null}
 */
export function parseHidRumbleReport(data) {
  if (!data || data.length === 0) return null;
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const clamp01 = (v) => Math.max(0, Math.min(1, Math.round(v * 10000) / 10000));

  // Xbox 360 wired output report:
  // 8-byte XUSB: [0x00, 0x08, 0x00, leftStrong(0..255), rightWeak(0..255), 0x00, 0x00, 0x00]
  // 6-byte variant: [0x00, 0x06, 0x00, leftStrong(0..255), 0x00|rightWeak, rightWeak|0x00]
  if (buf.length >= 6 && buf[0] === 0x00 && (buf[1] === 0x08 || buf[1] === 0x06)) {
    const strong = buf[3] / 255;
    const weak = buf[1] === 0x08
      ? buf[4] / 255
      : ((buf[4] > 0 && buf[5] === 0) ? buf[4] : buf[5]) / 255;
    return { strong: clamp01(strong), weak: clamp01(weak), durationMs: 200 };
  }

  // Xbox One GIP rumble: [0x09, 0x00, ..., strong(0..100), weak(0..100), duration_10ms, ...]
  if (buf[0] === 0x09 && buf.length >= 11) {
    return {
      strong: clamp01(buf[8] / 100),
      weak: clamp01(buf[9] / 100),
      durationMs: Math.max(0, (buf[10] || 20) * 10),
    };
  }

  // DualShock 4 USB/BT rumble output report (0x05, length >= 31, rumble flag bit 0x01)
  if (buf[0] === 0x05 && buf.length >= 31 && (buf[1] & 0x01) !== 0) {
    return {
      strong: clamp01(buf[5] / 255),
      weak: clamp01(buf[4] / 255),
      durationMs: 200,
    };
  }

  // Steam Generic HID 16-bit rumble:
  // 7-byte [reportId, strong_u16LE, weak_u16LE, durationMs_u16LE]
  if (buf.length === 7 && (buf[0] === 0x01 || buf[0] === 0x05 || buf[0] === 0x06 || buf[0] === 0x07)) {
    return {
      strong: clamp01(buf.readUInt16LE(1) / 65535),
      weak: clamp01(buf.readUInt16LE(3) / 65535),
      durationMs: buf.readUInt16LE(5) || 200,
    };
  }

  // 5-byte [reportId, strong_u16LE, weak_u16LE]
  if (buf.length === 5 && (buf[0] === 0x00 || buf[0] === 0x01 || buf[0] === 0x05 || buf[0] === 0x06 || buf[0] === 0x07)) {
    return {
      strong: clamp01(buf.readUInt16LE(1) / 65535),
      weak: clamp01(buf.readUInt16LE(3) / 65535),
      durationMs: 200,
    };
  }

  // 4-byte raw [strong_u16LE, weak_u16LE]
  if (buf.length === 4) {
    return {
      strong: clamp01(buf.readUInt16LE(0) / 65535),
      weak: clamp01(buf.readUInt16LE(2) / 65535),
      durationMs: 200,
    };
  }

  // Steam Controller 0x8F haptic pulse: [0x8f, 0x07, side(0=right/weak,1=left/strong), amplitude_u16LE, period_u16LE, count_u16LE]
  if (buf[0] === 0x8f && buf.length >= 8) {
    const side = buf[2];
    const amp = clamp01(buf.readUInt16LE(3) / 65535);
    const period = buf.readUInt16LE(5);
    const count = buf.length >= 9 ? buf.readUInt16LE(7) : 1;
    const durationMs = period > 0 && count > 0 ? Math.min(2000, Math.max(20, Math.round((period * count) / 1000))) : 200;
    return {
      strong: side === 1 ? amp : 0,
      weak: side === 0 ? amp : 0,
      durationMs,
    };
  }

  // Compact 2-3 byte [strong_u8, weak_u8 (, duration_10ms)]
  if (buf.length === 2 || buf.length === 3) {
    return {
      strong: clamp01(buf[0] / 255),
      weak: clamp01(buf[1] / 255),
      durationMs: buf.length === 3 && buf[2] > 0 ? buf[2] * 10 : 200,
    };
  }

  return null;
}

/**
 * Send CMsgRemoteDeviceStreamingRequest to a Steam host (UDP 27036) to initiate
 * a streaming session and obtain the session port + decrypted sessionKey.
 */
export function requestStream(options) {
  const {
    host,
    secretKey,
    clientId = generateClientId(),
    connectPin,
    width = 1920,
    height = 1080,
    framerate = 60,
    audioChannels = 2,
    gamepadCount = 1,
    gameId,
    streamDesktop = true,
    timeoutMs = 15000,
    retryIntervalMs = 2000,
    onProgress,
    onSecretUpdated,
  } = options ?? {};

  if (!host) throw new Error('requestStream requires a host object');
  if (!secretKey || secretKey.length !== 32) {
    throw new Error('requestStream requires a 32-byte secretKey');
  }

  let currentSecret = Buffer.from(secretKey);
  const requestId = crypto.randomBytes(4).readUInt32BE(0) || 1;
  const targetHost = host.address ?? '127.0.0.1';
  const targetPort = host.discovery_port ?? host.port ?? STEAM_DISCOVERY_PORT;

  const encryptedPin = connectPin
    ? symmetricEncrypt(Buffer.from(String(connectPin), 'utf8'), currentSecret)
    : undefined;

  const buildRequestPacket = () => {
    const deviceToken = createDeviceToken(clientId, currentSecret);
    return encodeBroadcastPacket(
      {
        client_id: String(clientId),
        msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingRequest,
      },
      {
        request_id: requestId,
        maximum_resolution_x: width,
        maximum_resolution_y: height,
        audio_channel_count: audioChannels,
        device_version: '1.3.32',
        stream_desktop: gameId ? false : streamDesktop,
        device_token: deviceToken,
        pin: encryptedPin ?? Buffer.alloc(0),
        enable_video_streaming: true,
        enable_audio_streaming: true,
        enable_input_streaming: true,
        client_id: String(host.client_id ?? clientId),
        supported_transport: [EStreamTransport.k_EStreamTransportUDP],
        restricted: false,
        form_factor: EStreamDeviceFormFactor.k_EStreamDeviceFormFactorComputer,
        gamepad_count: gamepadCount,
        gameid: gameId ? String(gameId) : undefined,
        stream_interface: EStreamInterface.k_EStreamInterfaceBigPicture,
        maximum_framerate_numerator: framerate,
        maximum_framerate_denominator: 1,
        display_hdr: false,
      },
      CMsgRemoteDeviceStreamingRequest,
    );
  };

  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    let retryTimer = null;
    let timeoutTimer = null;

    const cleanup = () => {
      if (retryTimer) clearInterval(retryTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      try {
        sock.close();
      } catch {
        // Ignore
      }
    };

    const fail = (err, sendCancel = false) => {
      if (settled) return;
      settled = true;
      if (retryTimer) clearInterval(retryTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      const closeSock = () => {
        try {
          sock.close();
        } catch {
          // Ignore
        }
      };
      if (sendCancel) {
        try {
          const cancelPkt = encodeBroadcastPacket(
            {
              client_id: String(clientId),
              msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingCancelRequest,
            },
            { request_id: requestId },
            CMsgRemoteDeviceStreamingCancelRequest,
          );
          const fallback = setTimeout(closeSock, 50);
          if (typeof fallback.unref === 'function') fallback.unref();
          sock.send(cancelPkt, targetPort, targetHost, () => {
            clearTimeout(fallback);
            closeSock();
          });
          reject(err);
          return;
        } catch {
          // Fall through to immediate close
        }
      }
      closeSock();
      reject(err);
    };

    sock.on('error', (err) => fail(err, false));

    sock.on('message', (raw, rinfo) => {
      if (settled) return;
      let pkt;
      try {
        pkt = decodeBroadcastPacket(raw);
      } catch {
        return;
      }
      if (!pkt) return;

      if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceProofRequest) {
        try {
          const proofReq = decodeMessage(CMsgRemoteDeviceProofRequest, pkt.payload);
          if (proofReq.request_id && proofReq.request_id !== requestId) return;
          const challenge = proofReq.challenge ?? Buffer.alloc(0);
          if (proofReq.update_secret) {
            currentSecret = crypto
              .createHash('sha256')
              .update(Buffer.concat([currentSecret, challenge]))
              .digest();
            onSecretUpdated?.(Buffer.from(currentSecret));
          }
          const encrypted = symmetricEncrypt(challenge, currentSecret);
          const proofResp = encodeBroadcastPacket(
            {
              client_id: String(clientId),
              msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceProofResponse,
            },
            {
              response: encrypted,
              request_id: requestId,
              updated_secret: Boolean(proofReq.update_secret),
            },
            CMsgRemoteDeviceProofResponse,
          );
          sock.send(proofResp, rinfo.port || targetPort, rinfo.address || targetHost);
          onProgress?.({ state: 'proof_request', challengeBytes: challenge.length });
        } catch {
          // Ignore malformed proof request
        }
        return;
      }

      if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingProgress) {
        try {
          const prog = decodeMessage(CMsgRemoteDeviceStreamingRequest, pkt.payload);
          if (prog.request_id === requestId) {
            onProgress?.({ state: 'progress', progress: prog.progress ?? 0 });
          }
        } catch {
          // Ignore
        }
        return;
      }

      if (pkt.msgType !== ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingResponse) {
        return;
      }

      let resp;
      try {
        resp = decodeMessage(CMsgRemoteDeviceStreamingResponse, pkt.payload);
      } catch {
        return;
      }
      if (resp.request_id !== requestId) return;

      const result = resp.result ?? ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingFailed;
      onProgress?.({ state: 'streaming_response', result, port: resp.port ?? 0 });
      if (
        result === ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingBusy ||
        result === ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingInProgress
      ) {
        onProgress?.({ state: 'in_progress', result });
        return;
      }

      if (result !== ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSuccess) {
        const name = STREAMING_RESULT_NAMES[result] ?? `Result(${result})`;
        const err = new Error(`Steam streaming request failed: ${name}`);
        err.streamingResult = result;
        fail(err, false);
        return;
      }

      let sessionKey;
      try {
        sessionKey = symmetricDecrypt(resp.encrypted_session_key, currentSecret);
      } catch (decErr) {
        fail(new Error(`Failed to decrypt session key: ${decErr.message}`), false);
        return;
      }

      settled = true;
      cleanup();
      resolve({
        requestId,
        streamPort: resp.port,
        sessionKey,
        transport: resp.transport ?? EStreamTransport.k_EStreamTransportUDP,
        hostAddress: rinfo.address || targetHost,
        hostClientId: String(pkt.header.client_id ?? host.client_id ?? '0'),
        cert: resp.cert ?? '',
        relayServer: resp.relay_server ?? '',
      });
    });

    sock.bind(0, () => {
      const sendReq = () => {
        if (settled) return;
        try {
          sock.send(buildRequestPacket(), targetPort, targetHost);
        } catch (err) {
          fail(err, false);
        }
      };
      sendReq();
      retryTimer = setInterval(sendReq, retryIntervalMs);
      if (typeof retryTimer.unref === 'function') retryTimer.unref();
    });

    timeoutTimer = setTimeout(() => {
      const err = new Error(`Steam streaming request timed out after ${timeoutMs}ms`);
      err.streamingResult = ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingFailed;
      fail(err, true);
    }, timeoutMs);
    if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
  });
}

/**
 * Pure Node.js Steam Remote Play IHS UDP streaming session.
 *
 * Events:
 * - 'connected' ({ mtu, videoCodec, audioCodec, remoteHid })
 * - 'videoConfig' ({ channel, codec, width, height, codecData })
 * - 'audioConfig' ({ channel, codec, frequency, channels, codecData })
 * - 'video' ({ frameId, timestamp, isKeyFrame, data: Buffer, nals: Buffer[] })
 * - 'nal' ({ frameId, timestamp, isKeyFrame, isLastInFrame, data: Buffer, nalType: number })
 * - 'audio' ({ frameId, timestamp, codec, frequency, channels, data: Buffer })
 * - 'rumble' ({ strong, weak, durationMs })
 * - 'videoStopped' ()
 * - 'audioStopped' ()
 * - 'error' (Error)
 * - 'close' ({ reason })
 */
export class SteamSession extends EventEmitter {
  constructor(options) {
    super();
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port;
    this.sessionKey = Buffer.from(options.sessionKey);
    this.steamId = options.steamId ? String(options.steamId) : '0';
    this.width = options.width ?? 1920;
    this.height = options.height ?? 1080;
    this.framerate = options.framerate ?? 60;
    this.maxBitrateKbps = options.maxBitrateKbps ?? 50000;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10000;
    this.keepAliveIntervalMs = options.keepAliveIntervalMs ?? 5000;

    if (!this.port) throw new Error('SteamSession requires port');

    this.sock = null;
    this.connectionId = (crypto.randomBytes(1)[0] % 254) + 1;
    this.hostConnectionId = 0;
    this.crcRequired = false;
    this.mtu = 1024;
    this.state = 'idle'; // idle | connecting | handshaking | authenticating | negotiating | connected | closed

    this.sendEncryptSeq = 0n;
    this.recvEncryptSeq = 0n;
    this.nextPacketIds = new Map(); // channelId -> uint16
    this.outgoingReliable = new Map(); // `${ch}:${id}` -> { packetBuf, packetId, channelId, retransmitCount, sentAt }

    // Reliable receive state (control channel = 1, or reliable data channels)
    this.reliableRx = new Map(); // channelId -> { expectedId: number|null, packets: Map<number, {header, body}> }

    // Unreliable receive state (audio/video channels)
    this.unreliableRx = new Map(); // channelId -> { frags: Map<number, {header, body}> }

    this.videoChannelId = null;
    this.videoConfig = null;
    this.audioChannelId = null;
    this.audioConfig = null;
    this.negotiatedConfig = null;

    // Video frame assembly state
    this._videoAssembly = {
      waitingKeyFrame: false,
      expectedSequence: null,
      expectedSubFrameStart: 0,
      frameStarted: false,
      isKeyFrame: false,
      frameId: 0,
      timestamp: 0,
      chunks: [],
      tailHistory: [0, 0, 0], // [prev2, prev1, len]
      lastRecoveryMs: 0,
    };

    // Virtual HID gamepad state
    this._hidDeviceId = 1;
    this._hidDeviceOpen = false;
    this._hidReportStarted = false;
    this._controllerKind = 'xbox-360';
    this._controllerProfile = profileForKind('xbox-360');
    this._hidReportLen = 56;
    this._lastGamepadBuf = packGamepadHidReport({});

    this._connectTimer = null;
    this._retransmitTimer = null;
    this._keepAliveTimer = null;
  }

  /**
   * Connect to the Steam host streaming port and complete handshake, auth, and negotiation.
   * @returns {Promise<object>} resolves with connected session info
   */
  connect() {
    if (this.state !== 'idle') {
      return Promise.reject(new Error(`Cannot connect in state ${this.state}`));
    }
    this.state = 'connecting';

    return new Promise((resolve, reject) => {
      let settled = false;
      const onError = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.close('connect_error');
        reject(err);
      };
      const onConnected = (info) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.off('error', onError);
        resolve(info);
      };
      const timeout = setTimeout(() => {
        const err = new Error(`Steam session connect timed out after ${this.connectTimeoutMs}ms`);
        onError(err);
      }, this.connectTimeoutMs);
      if (typeof timeout.unref === 'function') timeout.unref();

      this.once('connected', onConnected);
      this.once('error', onError);

      this.sock = dgram.createSocket('udp4');
      this.sock.on('error', (err) => {
        this.emit('error', err);
      });
      this.sock.on('message', (raw) => {
        this._handleIncomingDatagram(raw);
      });

      this.sock.bind(0, () => {
        this._sendConnect();
        this._connectTimer = setInterval(() => {
          if (this.state === 'connecting') {
            this._sendConnect();
          } else {
            clearInterval(this._connectTimer);
            this._connectTimer = null;
          }
        }, 100);
        if (typeof this._connectTimer.unref === 'function') this._connectTimer.unref();

        this._retransmitTimer = setInterval(() => this._retransmitTick(), 50);
        if (typeof this._retransmitTimer.unref === 'function') this._retransmitTimer.unref();
      });
    });
  }

  /**
   * Request a fresh keyframe from the Steam host.
   */
  setControllerProfile(kind) {
    const profile = profileForKind(kind);
    if (!profile || profile.kind === this._controllerKind) return false;
    this._controllerKind = profile.kind;
    this._controllerProfile = profile;
    this._hidReportLen = profile.reportLength;
    if (this.state === 'connected' && this.negotiatedConfig?.enable_remote_hid) {
      this._announceVirtualGamepad();
    }
    return true;
  }

  setTargetBitrate(kbps) {
    const bitrate = Math.max(500, Math.min(50000, Math.round(Number(kbps) || 0)));
    if (!bitrate) return false;
    this.maxBitrateKbps = bitrate;
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(
      EStreamControlMessage.k_EStreamControlSetTargetBitrate,
      CSetTargetBitrateMsg,
      { bitrate },
    );
  }

  applyDisplay({ width, height, bitrateKbps } = {}) {
    if (width) this.width = Math.round(width);
    if (height) this.height = Math.round(height);
    if (bitrateKbps) this.maxBitrateKbps = Math.round(bitrateKbps);
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(
      EStreamControlMessage.k_EStreamControlSetStreamingClientConfig,
      CSetStreamingClientConfig,
      {
        config: {
          desired_resolution_x: this.width,
          desired_resolution_y: this.height,
          desired_bitrate_kbps: this.maxBitrateKbps,
          enable_video_streaming: true,
          enable_audio_streaming: true,
          enable_input_streaming: true,
          enable_video_hevc: false,
          enable_video_av1: false,
          enable_video_pyrowave: false,
        },
      },
    );
  }

  requestKeyframe() {
    if (this.videoChannelId === null || this.state !== 'connected') return false;
    const body = Buffer.concat([
      Buffer.from([EStreamDataMessage.k_EStreamDataLost]),
      encodeMessage(CStreamDataLostMsg, {}),
    ]);
    const packetId = this._nextPacketId(this.videoChannelId);
    const pkt = serializeSessionPacket({
      hasCrc: this.crcRequired,
      type: PacketType.Unreliable,
      srcConnectionId: this.connectionId,
      dstConnectionId: this.hostConnectionId,
      channelId: this.videoChannelId,
      fragmentId: 0,
      packetId,
    }, body);
    this._sendRaw(pkt);
    return true;
  }

  /**
   * Send gamepad state (accepts W3C Gamepad API { buttons, axes } or Steam mask/axes).
   * Uses RemoteHID if negotiated & opened, otherwise falls back to CInputGamepadStateMsg.
   */
  sendGamepadState(gamepadState) {
    if (this.state !== 'connected') return false;
    const kind = gamepadState?.kind;
    if (kind) this.setControllerProfile(kind);
    const sony = kind === 'dualsense' || kind === 'ds4';
    const reportBuf = sony ? packConsoleHidReport(kind, gamepadState) : packGamepadHidReport(gamepadState);
    this._lastGamepadBuf = reportBuf;
    const reportLen = sony ? reportBuf.length : Math.min(this._hidReportLen, reportBuf.length);

    if (this.negotiatedConfig?.enable_remote_hid && this._hidDeviceOpen) {
      const hidFromRemote = encodeMessage(CHIDMessageFromRemote, {
        reports: {
          device_reports: [
            {
              device: this._hidDeviceId,
              reports: [{ full_report: reportBuf.subarray(0, reportLen) }],
            },
          ],
        },
      });
      return this._sendControlMessage(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
        data: hidFromRemote,
        active_input: true,
      });
    }

    // Direct CInputGamepadStateMsg fallback
    const buttons = reportBuf.readUInt16LE(16);
    return this._sendControlMessage(
      EStreamControlMessage.k_EStreamControlInputGamepadEvent_OBSOLETE,
      CInputGamepadStateMsg,
      {
        controller_id: 0,
        buttons,
        left_stick_x: reportBuf.readInt16LE(0),
        left_stick_y: reportBuf.readInt16LE(2),
        right_stick_x: reportBuf.readInt16LE(4),
        right_stick_y: reportBuf.readInt16LE(6),
        left_trigger: reportBuf.readInt16LE(8),
        right_trigger: reportBuf.readInt16LE(10),
      },
    );
  }

  /**
   * Send keyboard key down event. Accepts DOM KeyboardEvent.code (e.g. 'KeyW') or numeric HID scancode.
   */
  sendKeyDown(codeOrScancode, modifiers = 0, keycode = 0) {
    if (this.state !== 'connected') return false;
    const scancode = typeof codeOrScancode === 'string'
      ? (DOM_CODE_TO_HID_SCANCODE[codeOrScancode] ?? 0)
      : (Number(codeOrScancode) || 0);
    if (!scancode) return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputKeyDown, CInputKeyDownMsg, {
      scancode,
      modifiers,
      keycode,
    });
  }

  /**
   * Send keyboard key up event. Accepts DOM KeyboardEvent.code (e.g. 'KeyW') or numeric HID scancode.
   */
  sendKeyUp(codeOrScancode, modifiers = 0, keycode = 0) {
    if (this.state !== 'connected') return false;
    const scancode = typeof codeOrScancode === 'string'
      ? (DOM_CODE_TO_HID_SCANCODE[codeOrScancode] ?? 0)
      : (Number(codeOrScancode) || 0);
    if (!scancode) return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputKeyUp, CInputKeyUpMsg, {
      scancode,
      modifiers,
      keycode,
    });
  }

  /**
   * Send UTF-8 text input event.
   */
  sendText(text) {
    if (this.state !== 'connected' || !text) return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputText, CInputTextMsg, {
      text_utf8: String(text),
    });
  }

  /**
   * Send mouse motion (normalized 0..1 coordinates and/or relative dx/dy).
   */
  sendMouseMotion({ x, y, dx, dy } = {}) {
    if (this.state !== 'connected') return false;
    const msg = {};
    if (x !== undefined) msg.x_normalized = Number(x);
    if (y !== undefined) msg.y_normalized = Number(y);
    if (dx !== undefined) msg.dx = Math.round(dx);
    if (dy !== undefined) msg.dy = Math.round(dy);
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputMouseMotion, CInputMouseMotionMsg, msg);
  }

  /**
   * Send mouse button down. Accepts browser button index (0=left,1=mid,2=right) or EStreamMouseButton value.
   */
  sendMouseDown(button = 0) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputMouseDown, CInputMouseDownMsg, {
      button: this._mapMouseButton(button),
    });
  }

  /**
   * Send mouse button up.
   */
  sendMouseUp(button = 0) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputMouseUp, CInputMouseUpMsg, {
      button: this._mapMouseButton(button),
    });
  }

  /**
   * Send mouse wheel scroll. Accepts dy delta (positive=down, negative=up) or EStreamMouseWheelDirection.
   */
  sendMouseWheel(deltaY, amount = 1) {
    if (this.state !== 'connected') return false;
    let direction = EStreamMouseWheelDirection.k_EStreamMouseWheelUp;
    if (
      deltaY === EStreamMouseWheelDirection.k_EStreamMouseWheelUp ||
      deltaY === EStreamMouseWheelDirection.k_EStreamMouseWheelDown ||
      deltaY === EStreamMouseWheelDirection.k_EStreamMouseWheelLeft ||
      deltaY === EStreamMouseWheelDirection.k_EStreamMouseWheelRight
    ) {
      direction = deltaY;
    } else if (deltaY > 0) {
      direction = EStreamMouseWheelDirection.k_EStreamMouseWheelDown;
    }
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputMouseWheel, CInputMouseWheelMsg, {
      direction,
      amount: Math.abs(amount) || 1,
    });
  }

  /**
   * Close the session cleanly (sends Disconnect packet, optionally StopRequest).
   */
  close(reason = 'client_close', { stopGame = false } = {}) {
    if (this.state === 'closed') return;
    if (stopGame && this.state === 'connected') {
      try {
        this._sendControlMessage(EStreamControlMessage.k_EStreamControlStopRequest, CStopRequest, {});
      } catch {
        // Ignore
      }
    }
    const sock = this.sock;
    const hostConnId = this.hostConnectionId;
    this.sock = null;
    this.state = 'closed';
    if (this._connectTimer) clearInterval(this._connectTimer);
    if (this._retransmitTimer) clearInterval(this._retransmitTimer);
    if (this._keepAliveTimer) clearInterval(this._keepAliveTimer);
    this._connectTimer = null;
    this._retransmitTimer = null;
    this._keepAliveTimer = null;
    this.outgoingReliable.clear();

    if (sock) {
      const closeSock = () => {
        try {
          sock.close();
        } catch {
          // Ignore
        }
      };
      if (hostConnId) {
        try {
          const pkt = serializeSessionPacket({
            hasCrc: this.crcRequired,
            type: PacketType.Disconnect,
            srcConnectionId: this.connectionId,
            dstConnectionId: hostConnId,
            channelId: EStreamChannel.k_EStreamChannelDiscovery,
            fragmentId: 0,
            packetId: 0,
          });
          const fallback = setTimeout(closeSock, 50);
          if (typeof fallback.unref === 'function') fallback.unref();
          sock.send(pkt, this.port, this.host, () => {
            clearTimeout(fallback);
            closeSock();
          });
        } catch {
          closeSock();
        }
      } else {
        closeSock();
      }
    }
    this.emit('close', { reason });
  }

  stop(opts) {
    this.close('stopped', opts);
  }

  // --- Internal Transport & Protocol Mechanics ---

  _mapMouseButton(btn) {
    if (btn === 0) return EStreamMouseButton.k_EStreamMouseButtonLeft;
    if (btn === 1) return EStreamMouseButton.k_EStreamMouseButtonMiddle;
    if (btn === 2) return EStreamMouseButton.k_EStreamMouseButtonRight;
    if (btn === 3) return EStreamMouseButton.k_EStreamMouseButtonX1;
    if (btn === 4) return EStreamMouseButton.k_EStreamMouseButtonX2;
    return btn || EStreamMouseButton.k_EStreamMouseButtonLeft;
  }

  _sendRaw(buf) {
    if (!this.sock || this.state === 'closed') return;
    try {
      this.sock.send(buf, this.port, this.host);
    } catch {
      // Ignore transient UDP send failure
    }
  }

  _nextPacketId(channelId) {
    const cur = this.nextPacketIds.get(channelId) ?? 0;
    this.nextPacketIds.set(channelId, (cur + 1) & 0xffff);
    return cur;
  }

  _sendConnect() {
    const pkt = serializeSessionPacket(
      {
        hasCrc: false,
        type: PacketType.Connect,
        srcConnectionId: this.connectionId,
        dstConnectionId: 0,
        channelId: EStreamChannel.k_EStreamChannelDiscovery,
        fragmentId: 0,
        packetId: 0,
      },
      CONNECT_COOKIE,
    );
    this._sendRaw(pkt);
  }

  _sendAck(channelId, packetId, echoedTimestamp) {
    const body = Buffer.allocUnsafe(4);
    body.writeUInt32LE(echoedTimestamp >>> 0, 0);
    const pkt = serializeSessionPacket(
      {
        hasCrc: this.crcRequired,
        type: PacketType.ACK,
        srcConnectionId: this.connectionId,
        dstConnectionId: this.hostConnectionId,
        channelId,
        fragmentId: 0,
        packetId,
      },
      body,
    );
    this._sendRaw(pkt);
  }

  _retransmitTick() {
    if (this.state === 'closed') return;
    const now = Date.now();
    for (const entry of this.outgoingReliable.values()) {
      if (now - entry.sentAt >= 50) {
        entry.retransmitCount = Math.min(255, entry.retransmitCount + 1);
        entry.sentAt = now;
        // Update retransmitCount (byte 1) & sendTimestamp (bytes 9..12) and CRC if needed
        const buf = Buffer.from(entry.packetBuf);
        buf[1] = entry.retransmitCount;
        buf.writeUInt32LE(getStreamTimestamp1616(), 9);
        if (this.crcRequired) {
          const c = crc32c(buf.subarray(0, buf.length - 4));
          buf.writeUInt32LE(c, buf.length - 4);
        }
        this._sendRaw(buf);
      }
    }
  }

  _sendControlMessage(controlType, MessageType, obj = {}) {
    if (!this.sock || this.state === 'closed') return false;
    const protoBytes = encodeMessage(MessageType, obj);
    const payload = PLAINTEXT_CONTROL_TYPES.has(controlType)
      ? protoBytes
      : encryptControlPayload(protoBytes, this.sessionKey, this.sendEncryptSeq++);

    const frameBody = Buffer.allocUnsafe(1 + payload.length);
    frameBody[0] = controlType & 0xff;
    payload.copy(frameBody, 1);

    const bodyLimit = Math.max(256, this.mtu - IHS_PACKET_HEADER_SIZE - 4);
    const channelId = EStreamChannel.k_EStreamChannelControl;

    if (frameBody.length <= bodyLimit) {
      const packetId = this._nextPacketId(channelId);
      const pkt = serializeSessionPacket(
        {
          hasCrc: this.crcRequired,
          type: PacketType.Reliable,
          srcConnectionId: this.connectionId,
          dstConnectionId: this.hostConnectionId,
          channelId,
          fragmentId: 0,
          packetId,
        },
        frameBody,
      );
      this.outgoingReliable.set(`${channelId}:${packetId}`, {
        packetBuf: pkt,
        packetId,
        channelId,
        retransmitCount: 0,
        sentAt: Date.now(),
      });
      this._sendRaw(pkt);
      return true;
    }

    const numFrags = Math.ceil(frameBody.length / bodyLimit);
    for (let i = 0; i < numFrags; i++) {
      const slice = frameBody.subarray(i * bodyLimit, (i + 1) * bodyLimit);
      const isHead = i === 0;
      const packetId = this._nextPacketId(channelId);
      const pkt = serializeSessionPacket(
        {
          hasCrc: this.crcRequired,
          type: isHead ? PacketType.Reliable : PacketType.ReliableFrag,
          srcConnectionId: this.connectionId,
          dstConnectionId: this.hostConnectionId,
          channelId,
          fragmentId: isHead ? numFrags - 1 : i - 1,
          packetId,
        },
        slice,
      );
      this.outgoingReliable.set(`${channelId}:${packetId}`, {
        packetBuf: pkt,
        packetId,
        channelId,
        retransmitCount: 0,
        sentAt: Date.now(),
      });
      this._sendRaw(pkt);
    }
    return true;
  }

  _handleIncomingDatagram(raw) {
    if (this.state === 'closed') return;
    const pkt = parseSessionPacket(raw);
    if (!pkt) return;

    const { header, body } = pkt;

    // Unconnected MTU discovery ping
    if (header.type === PacketType.Unconnected && header.channelId === EStreamChannel.k_EStreamChannelDiscovery) {
      this._handleUnconnected(body);
      return;
    }

    // Connection ID checks
    if (header.type !== PacketType.Connect && header.dstConnectionId !== this.connectionId) {
      return;
    }
    if (header.type === PacketType.ConnectACK) {
      this._handleConnectACK(header, body);
      return;
    }
    if (this.hostConnectionId && header.srcConnectionId !== this.hostConnectionId) {
      return;
    }

    if (header.type === PacketType.Disconnect) {
      this.close('host_disconnect');
      return;
    }

    if (header.type === PacketType.ACK) {
      this._ackThrough(header.channelId, (header.packetId + 1) & 0xffff);
      return;
    }

    if (header.type === PacketType.NACK) {
      this._handleNack(header, body);
      return;
    }

    if (header.type === PacketType.Reliable || header.type === PacketType.ReliableFrag) {
      this._handleReliablePacket(header, body);
      return;
    }

    if (
      header.channelId >= EStreamChannel.k_EStreamChannelDataChannelStart &&
      (header.type === PacketType.Unreliable || header.type === PacketType.UnreliableFrag)
    ) {
      this._handleUnreliablePacket(header, body);
    }
  }

  _handleUnconnected(body) {
    if (body.length < 5) return;
    const msgType = body[0];
    const msgSize = body.readUInt32LE(1);
    if (5 + msgSize > body.length) return;
    if (msgType === EStreamDiscoveryMessage.k_EStreamDiscoveryPingRequest) {
      const req = decodeMessage(CDiscoveryPingRequest, body.subarray(5, 5 + msgSize));
      const reqBytes = encodeMessage(CDiscoveryPingRequest, req);
      let respBody = Buffer.allocUnsafe(5 + reqBytes.length);
      respBody[0] = EStreamDiscoveryMessage.k_EStreamDiscoveryPingResponse;
      respBody.writeUInt32LE(reqBytes.length, 1);
      reqBytes.copy(respBody, 5);
      const targetLen = req.packet_size_requested ?? 0;
      const curLen = IHS_PACKET_HEADER_SIZE + respBody.length;
      if (targetLen > curLen) {
        const pad = Buffer.alloc(targetLen - curLen, 0xfe);
        respBody = Buffer.concat([respBody, pad]);
      }
      const pkt = serializeSessionPacket(
        {
          hasCrc: false,
          type: PacketType.Unconnected,
          srcConnectionId: 0,
          dstConnectionId: 0,
          channelId: EStreamChannel.k_EStreamChannelDiscovery,
          fragmentId: 0,
          packetId: 0,
        },
        respBody,
      );
      this._sendRaw(pkt);
    }
  }

  _handleConnectACK(header) {
    if (this.state !== 'connecting') return;
    this.hostConnectionId = header.srcConnectionId;
    this.crcRequired = header.hasCrc;
    if (this._connectTimer) {
      clearInterval(this._connectTimer);
      this._connectTimer = null;
    }
    this.state = 'handshaking';
    this._sendControlMessage(EStreamControlMessage.k_EStreamControlClientHandshake, CClientHandshakeMsg, {
      info: { network_test: 0 },
    });
  }

  _ackThrough(channelId, nextId) {
    for (const [key, entry] of this.outgoingReliable.entries()) {
      if (entry.channelId !== channelId) continue;
      // 16-bit signed modular distance: entry.packetId < nextId
      const diff = ((entry.packetId - nextId) << 16) >> 16;
      if (diff < 0) {
        this.outgoingReliable.delete(key);
      }
    }
  }

  _handleNack(header, body) {
    if (body.length >= 6) {
      const contiguous = body.readUInt16LE(4);
      this._ackThrough(header.channelId, (contiguous + 1) & 0xffff);
      const maskLen = body.length - 6;
      for (let j = 0; j < maskLen; j++) {
        let bits = body[6 + j];
        for (let k = 0; bits; k++, bits >>= 1) {
          const id = (header.packetId + j * 8 + k) & 0xffff;
          const key = `${header.channelId}:${id}`;
          if (bits & 1) {
            this.outgoingReliable.delete(key);
          } else {
            const entry = this.outgoingReliable.get(key);
            if (entry) {
              entry.sentAt = 0; // force resend on next tick
            }
          }
        }
      }
    }
  }

  _handleReliablePacket(header, body) {
    const ch = header.channelId;
    let rx = this.reliableRx.get(ch);
    if (!rx) {
      rx = { expectedId: null, packets: new Map() };
      this.reliableRx.set(ch, rx);
    }

    if (rx.expectedId === null) {
      // First reliable packet received on this channel establishes window start (usually 0)
      rx.expectedId = header.type === PacketType.Reliable ? header.packetId : 0;
    }

    // Ignore already-delivered packets (16-bit signed wrap)
    const rel = ((header.packetId - rx.expectedId) << 16) >> 16;
    if (rel >= 0 && !rx.packets.has(header.packetId)) {
      rx.packets.set(header.packetId, { header, body: Buffer.from(body) });
    }

    // Drain contiguous complete frames from rx.expectedId
    let deliveredAny = false;
    while (true) {
      const head = rx.packets.get(rx.expectedId);
      if (!head) break;

      if (head.header.type === PacketType.Reliable && head.header.fragmentId === 0) {
        rx.packets.delete(rx.expectedId);
        rx.expectedId = (rx.expectedId + 1) & 0xffff;
        deliveredAny = true;
        this._deliverCompleteFrame(ch, head.header, head.body);
      } else if (head.header.type === PacketType.Reliable && head.header.fragmentId > 0) {
        const total = 1 + head.header.fragmentId;
        let allPresent = true;
        for (let i = 1; i < total; i++) {
          if (!rx.packets.has((rx.expectedId + i) & 0xffff)) {
            allPresent = false;
            break;
          }
        }
        if (!allPresent) break;

        const parts = [];
        for (let i = 0; i < total; i++) {
          const pid = (rx.expectedId + i) & 0xffff;
          parts.push(rx.packets.get(pid).body);
          rx.packets.delete(pid);
        }
        rx.expectedId = (rx.expectedId + total) & 0xffff;
        deliveredAny = true;
        this._deliverCompleteFrame(ch, head.header, Buffer.concat(parts));
      } else {
        // Orphan fragment at head; advance past it
        rx.packets.delete(rx.expectedId);
        rx.expectedId = (rx.expectedId + 1) & 0xffff;
      }
    }

    if (deliveredAny || rel < 0) {
      const confirmedId = (rx.expectedId - 1) & 0xffff;
      this._sendAck(ch, confirmedId, header.sendTimestamp);
    }
  }

  _handleUnreliablePacket(header, body) {
    const ch = header.channelId;
    if (header.type === PacketType.Unreliable && header.fragmentId === 0) {
      this._deliverCompleteFrame(ch, header, body);
      return;
    }

    let rx = this.unreliableRx.get(ch);
    if (!rx) {
      rx = { packets: new Map() };
      this.unreliableRx.set(ch, rx);
    }

    rx.packets.set(header.packetId, { header, body: Buffer.from(body), ts: Date.now() });

    // Locate head of the group this packet belongs to
    const headId = header.type === PacketType.Unreliable
      ? header.packetId
      : (header.packetId - header.fragmentId - 1) & 0xffff;
    const head = rx.packets.get(headId);
    if (!head || head.header.type !== PacketType.Unreliable) {
      // Bound map growth
      if (rx.packets.size > 512) {
        const oldestKey = rx.packets.keys().next().value;
        rx.packets.delete(oldestKey);
      }
      return;
    }

    const total = 1 + Math.max(0, head.header.fragmentId);
    for (let i = 1; i < total; i++) {
      if (!rx.packets.has((headId + i) & 0xffff)) return;
    }

    const parts = [];
    for (let i = 0; i < total; i++) {
      const pid = (headId + i) & 0xffff;
      parts.push(rx.packets.get(pid).body);
      rx.packets.delete(pid);
    }
    this._deliverCompleteFrame(ch, head.header, Buffer.concat(parts));
  }

  _deliverCompleteFrame(channelId, header, frameBody) {
    if (channelId === EStreamChannel.k_EStreamChannelControl) {
      this._handleControlFrame(frameBody);
      return;
    }
    if (channelId >= EStreamChannel.k_EStreamChannelDataChannelStart) {
      this._handleDataFrame(channelId, header, frameBody);
    }
  }

  _handleControlFrame(frameBody) {
    if (frameBody.length < 1) return;
    const msgType = frameBody[0];
    let payload = frameBody.subarray(1);

    if (!PLAINTEXT_CONTROL_TYPES.has(msgType)) {
      const expectSeq = this.recvEncryptSeq++;
      try {
        const dec = decryptControlPayload(payload, this.sessionKey);
        if (dec.sequence !== expectSeq) {
          return;
        }
        payload = dec.payload;
      } catch {
        return;
      }
    }

    switch (msgType) {
      case EStreamControlMessage.k_EStreamControlServerHandshake: {
        if (this.state !== 'handshaking') return;
        const msg = decodeMessage(CServerHandshakeMsg, payload);
        this.mtu = msg.info?.mtu ?? 1024;
        this.state = 'authenticating';
        const authToken = computeSessionAuthToken(this.sessionKey);
        this._sendControlMessage(
          EStreamControlMessage.k_EStreamControlAuthenticationRequest,
          CAuthenticationRequestMsg,
          {
            token: authToken,
            version: EStreamVersion.k_EStreamVersionCurrent,
            steamid: this.steamId,
          },
        );
        break;
      }

      case EStreamControlMessage.k_EStreamControlAuthenticationResponse: {
        if (this.state !== 'authenticating') return;
        const msg = decodeMessage(CAuthenticationResponseMsg, payload);
        if (msg.result !== 0 || msg.version !== EStreamVersion.k_EStreamVersionCurrent) {
          this.emit('error', new Error(`Steam session authentication failed: result=${msg.result}`));
          this.close('auth_failed');
          return;
        }
        this.state = 'negotiating';
        break;
      }

      case EStreamControlMessage.k_EStreamControlNegotiationInit: {
        if (this.state !== 'negotiating') return;
        const init = decodeMessage(CNegotiationInitMsg, payload);
        const supportedAudio = Array.isArray(init.supported_audio_codecs) ? init.supported_audio_codecs : [];
        const selectedAudioCodec =
          supportedAudio.length === 0 || supportedAudio.includes(EStreamAudioCodec.k_EStreamAudioCodecOpus)
            ? EStreamAudioCodec.k_EStreamAudioCodecOpus
            : supportedAudio[0];
        const config = {
          reliable_data: Boolean(init.reliable_data),
          selected_audio_codec: selectedAudioCodec,
          selected_video_codec: EStreamVideoCodec.k_EStreamVideoCodecH264,
          enable_remote_hid: Boolean(init.supports_remote_hid ?? true),
          enable_touch_input: false,
          disable_client_cursor: false,
        };
        this.negotiatedConfig = config;
        this._sendControlMessage(
          EStreamControlMessage.k_EStreamControlNegotiationSetConfig,
          CNegotiationSetConfigMsg,
          {
            config,
            streaming_client_config: {
              quality: 2, // Balanced
              desired_resolution_x: this.width,
              desired_resolution_y: this.height,
              desired_framerate_numerator: this.framerate,
              desired_framerate_denominator: 1,
              desired_bitrate_kbps: this.maxBitrateKbps > 0 ? this.maxBitrateKbps : -1,
              enable_hardware_decoding: true,
              enable_performance_overlay: false,
              enable_video_streaming: true,
              enable_audio_streaming: true,
              enable_input_streaming: true,
              audio_channels: 2,
              enable_video_hevc: false,
              enable_performance_icons: false,
              enable_microphone_streaming: false,
              enable_audio_uncompressed: false,
              enable_unreliable_fec: false,
              enable_video_av1: false,
              enable_video_pyrowave: false,
            },
            streaming_client_caps: {
              system_info: 'SteamLink-Tesla Node.js Bridge',
              maximum_decode_bitrate_kbps: this.maxBitrateKbps,
              maximum_burst_bitrate_kbps: this.maxBitrateKbps,
              disable_client_cursor: false,
              form_factor: EStreamDeviceFormFactor.k_EStreamDeviceFormFactorComputer,
              supported_colorspaces: [3], // BT709
              supported_audio_codecs: [
                EStreamAudioCodec.k_EStreamAudioCodecOpus,
                EStreamAudioCodec.k_EStreamAudioCodecRaw,
              ],
              supported_video_codecs: [EStreamVideoCodec.k_EStreamVideoCodecH264],
            },
          },
        );
        break;
      }

      case EStreamControlMessage.k_EStreamControlNegotiationSetConfig: {
        if (this.state !== 'negotiating') return;
        const msg = decodeMessage(CNegotiationSetConfigMsg, payload);
        if (msg.config) {
          this.negotiatedConfig = msg.config;
        }
        this.state = 'connected';
        this._sendControlMessage(
          EStreamControlMessage.k_EStreamControlNegotiationComplete,
          CNegotiationCompleteMsg,
          {},
        );
        this._startKeepAlive();
        if (this.negotiatedConfig?.enable_remote_hid) {
          this._announceVirtualGamepad();
        }
        this.emit('connected', {
          mtu: this.mtu,
          videoCodec: this.negotiatedConfig?.selected_video_codec ?? EStreamVideoCodec.k_EStreamVideoCodecH264,
          audioCodec: this.negotiatedConfig?.selected_audio_codec ?? EStreamAudioCodec.k_EStreamAudioCodecOpus,
          remoteHid: Boolean(this.negotiatedConfig?.enable_remote_hid),
        });
        break;
      }

      case EStreamControlMessage.k_EStreamControlStartVideoData: {
        const msg = decodeMessage(CStartVideoDataMsg, payload);
        this.videoChannelId = msg.channel;
        this.videoConfig = {
          channel: msg.channel,
          codec: msg.codec ?? EStreamVideoCodec.k_EStreamVideoCodecH264,
          width: msg.width ?? this.width,
          height: msg.height ?? this.height,
          codecData: msg.codec_data ?? Buffer.alloc(0),
        };
        this._resetVideoAssembly();
        this._sendControlMessage(
          EStreamControlMessage.k_EStreamControlVideoDecoderInfo,
          CVideoDecoderInfoMsg,
          { info: 'WebRTC H264 Passthrough', threads: 1 },
        );
        this.emit('videoConfig', this.videoConfig);
        break;
      }

      case EStreamControlMessage.k_EStreamControlStopVideoData: {
        this.videoChannelId = null;
        this._resetVideoAssembly();
        this.emit('videoStopped');
        break;
      }

      case EStreamControlMessage.k_EStreamControlStartAudioData: {
        const msg = decodeMessage(CStartAudioDataMsg, payload);
        this.audioChannelId = msg.channel;
        this.audioConfig = {
          channel: msg.channel,
          codec: msg.codec ?? EStreamAudioCodec.k_EStreamAudioCodecOpus,
          frequency: msg.frequency ?? 48000,
          channels: msg.channels ?? 2,
          codecData: msg.codec_data ?? Buffer.alloc(0),
        };
        const audioCodecNames = {
          [EStreamAudioCodec.k_EStreamAudioCodecNone]: 'None',
          [EStreamAudioCodec.k_EStreamAudioCodecRaw]: 'Raw',
          [EStreamAudioCodec.k_EStreamAudioCodecVorbis]: 'Vorbis',
          [EStreamAudioCodec.k_EStreamAudioCodecOpus]: 'Opus',
          [EStreamAudioCodec.k_EStreamAudioCodecMP3]: 'MP3',
          [EStreamAudioCodec.k_EStreamAudioCodecAAC]: 'AAC',
        };
        const codecLabel = audioCodecNames[this.audioConfig.codec] ?? String(this.audioConfig.codec);
        console.log(
          `[steam] Ses kanalı: codec=${codecLabel}, frequency=${this.audioConfig.frequency}, channels=${this.audioConfig.channels}`,
        );
        this.emit('audioConfig', this.audioConfig);
        break;
      }

      case EStreamControlMessage.k_EStreamControlStopAudioData: {
        this.audioChannelId = null;
        this.emit('audioStopped');
        break;
      }

      case EStreamControlMessage.k_EStreamControlRemoteHID: {
        try {
          const wrapper = decodeMessage(CRemoteHIDMsg, payload);
          if (wrapper.data) {
            const toRemote = decodeMessage(CHIDMessageToRemote, wrapper.data);
            this._handleHidToRemote(toRemote);
          }
        } catch {
          // Ignore malformed HID command
        }
        break;
      }

      case EStreamControlMessage.k_EStreamControlStopRequest:
      case EStreamControlMessage.k_EStreamControlQuitRequest: {
        this.close('host_stop_request');
        break;
      }

      case EStreamControlMessage.k_EStreamControlKeepAlive:
      default:
        break;
    }
  }

  _startKeepAlive() {
    if (this._keepAliveTimer) clearInterval(this._keepAliveTimer);
    this._keepAliveTimer = setInterval(() => {
      if (this.state === 'connected') {
        this._sendControlMessage(EStreamControlMessage.k_EStreamControlKeepAlive, CKeepAliveMsg, {});
      }
    }, this.keepAliveIntervalMs);
    if (typeof this._keepAliveTimer.unref === 'function') this._keepAliveTimer.unref();
  }

  _announceVirtualGamepad() {
    const hidFromRemote = encodeMessage(CHIDMessageFromRemote, {
      update_device_list: {
        devices: [
          {
            location: 0, // k_EDeviceLocationLocal
            path: 'steamlink-tesla://gamepad/0',
            vendor_id: this._controllerProfile.vendorId,
            product_id: this._controllerProfile.productId,
            serial_number: this._controllerProfile.serial,
            release_number: 0x0110,
            manufacturer_string: this._controllerProfile.manufacturer,
            product_string: this._controllerProfile.product,
            usage_page: 1,
            usage: 5,
            interface_number: -1,
            ostype: 16, // Windows
            is_generic_gamepad: this._controllerProfile.generic,
            caps_bits: 0x8343ff,
          },
        ],
      },
    });
    this._sendControlMessage(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
      data: hidFromRemote,
      active_input: false,
    });
  }

  _handleHidToRemote(cmd) {
    const reqId = cmd.request_id ?? 0;
    const sendResponse = (result = 0, data = undefined) => {
      const hidFromRemote = encodeMessage(CHIDMessageFromRemote, {
        response: { request_id: reqId, result, data },
      });
      this._sendControlMessage(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
        data: hidFromRemote,
        active_input: false,
      });
    };

    if (cmd.device_open) {
      this._hidDeviceOpen = true;
      sendResponse(this._hidDeviceId);
    } else if (cmd.device_close) {
      this._hidDeviceOpen = false;
      this._hidReportStarted = false;
      sendResponse(0);
    } else if (cmd.device_get_vendor_string) {
      sendResponse(0, Buffer.from(`${this._controllerProfile.manufacturer}\0`, 'utf8'));
    } else if (cmd.device_get_product_string) {
      sendResponse(0, Buffer.from(`${this._controllerProfile.product}\0`, 'utf8'));
    } else if (cmd.device_get_serial_number_string) {
      sendResponse(0, Buffer.from(`${this._controllerProfile.serial}\0`, 'utf8'));
    } else if (cmd.device_get_feature_report) {
      const req = cmd.device_get_feature_report;
      const reportNum = req.report_number?.[0] ?? 0;
      const len = Math.min(21, Math.max(1, req.length ?? 21));
      const payload = Buffer.alloc(21);
      payload[0] = reportNum;
      if (reportNum === 0x04 && this._controllerProfile.xinput) {
        payload[1] = 1;
        payload[2] = 1;
        payload.writeInt32LE(this._controllerProfile.controllerType || 31, 3);
        payload.writeUInt32LE(0x0f, 7);
      } else if (reportNum === 0x02) {
        payload[1] = 4; // Wired power
      } else if (reportNum === 0x10) {
        payload[1] = 1; // Wired connection
      }
      sendResponse(0, payload.subarray(0, len));
    } else if (cmd.device_start_input_reports) {
      const requested = cmd.device_start_input_reports.length ?? this._controllerProfile.reportLength;
      const cap = this._controllerProfile.reportLength || 56;
      this._hidReportLen = requested > 0 ? Math.min(requested, cap) : cap;
      this._hidReportStarted = true;
      sendResponse(0);
      this._sendHidFullReport();
    } else if (cmd.device_request_full_report) {
      this._sendHidFullReport();
    } else if (cmd.device_set_rumble) {
      const r = cmd.device_set_rumble;
      const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
      this.emit('rumble', {
        strong: clamp01(r.strong ?? r.left_motor ?? r.low_frequency_rumble ?? 0),
        weak: clamp01(r.weak ?? r.right_motor ?? r.high_frequency_rumble ?? 0),
        durationMs: Math.max(0, Number(r.durationMs ?? r.duration_ms ?? r.duration ?? 200) || 0),
      });
      sendResponse(0);
    } else if (cmd.device_write) {
      const rumble = parseHidRumbleReport(cmd.device_write.data);
      if (rumble) {
        this.emit('rumble', rumble);
      }
      sendResponse(0);
    } else if (cmd.device_send_feature_report) {
      const rumble = parseHidRumbleReport(cmd.device_send_feature_report.data);
      if (rumble) {
        this.emit('rumble', rumble);
      }
      sendResponse(0);
    } else if (cmd.device_read) {
      sendResponse(0);
    }
  }

  _sendHidFullReport() {
    if (!this._hidDeviceOpen) return;
    const hidFromRemote = encodeMessage(CHIDMessageFromRemote, {
      reports: {
        device_reports: [
          {
            device: this._hidDeviceId,
            reports: [{ full_report: this._lastGamepadBuf.subarray(0, this._hidReportLen) }],
          },
        ],
      },
    });
    this._sendControlMessage(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
      data: hidFromRemote,
      active_input: false,
    });
  }

  _handleDataFrame(channelId, packetHeader, frameBody) {
    if (frameBody.length < 1) return;
    const dataType = frameBody[0];
    if (dataType !== EStreamDataMessage.k_EStreamDataPacket) return;
    if (frameBody.length < 13) return; // 1B type + 12B IHS_SessionDataFrameHeader

    const frameId = frameBody.readUInt16LE(1);
    const timestamp = frameBody.readUInt32LE(3);
    const payload = frameBody.subarray(13);

    if (channelId === this.audioChannelId) {
      this._handleAudioData(frameId, timestamp, payload);
      return;
    }

    if (channelId === this.videoChannelId) {
      this._handleVideoFragment(frameId, timestamp, payload);
    }
  }

  _handleAudioData(frameId, timestamp, payload) {
    if (!payload || payload.length === 0) return;
    // Emit immediately without buffering or copying so Opus frames hit RTP with zero queue delay.
    this.emit('audio', {
      frameId,
      timestamp,
      codec: this.audioConfig?.codec ?? EStreamAudioCodec.k_EStreamAudioCodecOpus,
      frequency: this.audioConfig?.frequency ?? 48000,
      channels: this.audioConfig?.channels ?? 2,
      data: payload,
    });
  }

  _resetVideoAssembly() {
    this._videoAssembly.waitingKeyFrame = false;
    this._videoAssembly.expectedSequence = null;
    this._videoAssembly.expectedSubFrameStart = 0;
    this._videoAssembly.frameStarted = false;
    this._videoAssembly.isKeyFrame = false;
    this._videoAssembly.chunks = [];
    this._videoAssembly.tailHistory = [0, 0, 0];
  }

  _handleVideoFragment(frameId, timestamp, payload) {
    if (payload.length < 7) return;
    const sequence = payload.readUInt16LE(0);
    const flags = payload[2];
    const subFrameStart = payload.readUInt16LE(3);
    const subFrameEnd = payload.readUInt16LE(5);
    let fragData = payload.subarray(7);

    const vs = this._videoAssembly;
    const isKey = (flags & VideoFrameFlag.KeyFrame) !== 0;

    if (vs.waitingKeyFrame && isKey) {
      vs.waitingKeyFrame = false;
      vs.expectedSequence = sequence;
      vs.expectedSubFrameStart = 0;
      vs.frameStarted = false;
      vs.chunks = [];
      vs.tailHistory = [0, 0, 0];
    }

    if (vs.expectedSequence !== null && sequence !== (vs.expectedSequence & 0xffff)) {
      const now = Date.now();
      if (now - vs.lastRecoveryMs > 150) {
        vs.lastRecoveryMs = now;
        this.requestKeyframe();
      }
      if (!isKey) {
        vs.waitingKeyFrame = true;
        vs.expectedSequence = (sequence + 1) & 0xffff;
        return;
      }
    }
    vs.expectedSequence = (sequence + 1) & 0xffff;

    if (vs.waitingKeyFrame) return;

    if (flags & VideoFrameFlag.Encrypted) {
      try {
        fragData = symmetricDecryptWithIV(fragData, Buffer.alloc(16, 0), this.sessionKey);
      } catch {
        const now = Date.now();
        if (now - vs.lastRecoveryMs > 150) {
          vs.lastRecoveryMs = now;
          this.requestKeyframe();
        }
        vs.waitingKeyFrame = true;
        return;
      }
    }

    if (subFrameEnd !== 0) {
      if (subFrameStart !== vs.expectedSubFrameStart) {
        // Out-of-order subframe gap: reset current frame and wait for keyframe
        vs.frameStarted = false;
        vs.chunks = [];
        vs.tailHistory = [0, 0, 0];
        vs.expectedSubFrameStart = 0;
        vs.waitingKeyFrame = true;
        this.requestKeyframe();
        return;
      }
      if (flags & VideoFrameFlag.SubFrameAdvance) {
        vs.expectedSubFrameStart = (flags & VideoFrameFlag.FrameFinish) ? 0 : subFrameEnd + 1;
      }
    }

    if (!vs.frameStarted) {
      vs.frameStarted = true;
      vs.frameId = frameId;
      vs.timestamp = timestamp;
      vs.isKeyFrame = isKey;
      vs.chunks = [];
      vs.tailHistory = [0, 0, 0];
    } else if (isKey) {
      vs.isKeyFrame = true;
    }

    appendVideoNalFragment(vs.chunks, fragData, flags, vs.tailHistory);

    if (flags & VideoFrameFlag.FrameFinish) {
      const frameBuf = Buffer.concat(vs.chunks);
      const nals = splitAnnexBNals(frameBuf);
      const completedKey = vs.isKeyFrame;
      vs.frameStarted = false;
      vs.chunks = [];
      vs.tailHistory = [0, 0, 0];
      vs.expectedSubFrameStart = 0;

      this.emit('video', {
        frameId,
        timestamp,
        isKeyFrame: completedKey,
        data: frameBuf,
        nals,
      });

      for (let i = 0; i < nals.length; i++) {
        const nalPayload = nals[i];
        const nalType = nalPayload.length > 0 ? nalPayload[0] & 0x1f : 0;
        this.emit('nal', {
          frameId,
          timestamp,
          isKeyFrame: completedKey,
          isLastInFrame: i === nals.length - 1,
          nalType,
          data: nalPayload,
        });
      }
    }
  }
}

/**
 * Convenience helper: send StartStream request, obtain streamPort + sessionKey,
 * and connect a SteamSession.
 *
 * @param {object} options
 * @returns {Promise<SteamSession>}
 */
export async function startSteamSession(options) {
  const {
    host,
    secretKey,
    clientId,
    steamId,
    connectPin,
    width,
    height,
    framerate,
    gameId,
    streamDesktop,
    timeoutMs,
    onProgress,
    onSecretUpdated,
    ...sessionOpts
  } = options ?? {};

  const connInfo = await requestStream({
    host,
    secretKey,
    clientId,
    connectPin,
    width,
    height,
    framerate,
    gameId,
    streamDesktop,
    timeoutMs,
    onProgress,
    onSecretUpdated,
  });

  const session = new SteamSession({
    host: connInfo.hostAddress,
    port: connInfo.streamPort,
    sessionKey: connInfo.sessionKey,
    steamId,
    width,
    height,
    framerate,
    ...sessionOpts,
  });

  await session.connect();
  return session;
}
