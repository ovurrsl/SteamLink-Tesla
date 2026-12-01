// Pure Node.js Steam Remote Play streaming session (StartStream + IHS UDP channels).
// Handles UDP control/video/audio channels, reliable/unreliable reassembly,
// keepalive, H.264 Annex-B NAL emission, Opus frame emission, and Gamepad/Keyboard/Mouse input.

import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { GnsSdrTransport, fetchSdrConfig } from './cm-remoteplay.mjs';
import {
  CAuthenticationRequestMsg,
  CAuthenticationResponseMsg,
  CCaptureFailedMsg,
  CClientHandshakeMsg,
  CDiscoveryPingRequest,
  CFrameStatsListMsg,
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
  CInputTouchFingerDownMsg,
  CInputTouchFingerMotionMsg,
  CInputTouchFingerUpMsg,
  CKeepAliveMsg,
  CMsgRemoteDeviceProofRequest,
  CMsgRemoteDeviceProofResponse,
  CMsgRemoteDeviceStreamingCancelRequest,
  CMsgRemoteDeviceStreamingProgress,
  CMsgRemoteDeviceStreamingRequest,
  CMsgRemoteDeviceStreamingResponse,
  CNegotiationCompleteMsg,
  CNegotiationInitMsg,
  CNegotiationSetConfigMsg,
  CPauseMsg,
  CRemoteHIDMsg,
  CRemotePlayTogetherGroupUpdateMsg,
  CResumeMsg,
  CServerHandshakeMsg,
  CSetActivityMsg,
  CSetBitrateOverrideMsg,
  CSetQualityOverrideMsg,
  CSetSpectatorModeMsg,
  CSetStreamingClientConfig,
  CSetSupportedColorspacesMsg,
  CSetTargetBitrateMsg,
  CSetTargetFramerateMsg,
  CSetTitleMsg,
  CShowOnScreenKeyboardMsg,
  CStartAudioDataMsg,
  CStartVideoDataMsg,
  CStopAudioDataMsg,
  CStopRequest,
  CStreamDataLostMsg,
  CStreamVideoOverflowMsg,
  CSystemSuspendMsg,
  CVideoDecoderInfoMsg,
  ECaptureFailedReason,
  EFrameAccumulatedStat,
  ERemoteClientBroadcastMsg,
  ERemoteDeviceStreamingResult,
  EStreamAudioCodec,
  EStreamBitrate,
  EStreamChannel,
  EStreamControlMessage,
  EStreamDataMessage,
  EStreamDeviceFormFactor,
  EStreamDiscoveryMessage,
  EStreamFrameEvent,
  EStreamFrameResult,
  EStreamFramerateLimiter,
  EStreamInterface,
  EStreamMouseButton,
  EStreamMouseWheelDirection,
  EStreamStatsMessage,
  EStreamTransport,
  EStreamVersion,
  EStreamVideoCodec,
  EStreamingDataType,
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
import {
  buildDualSenseFeatureReport,
  isDualSenseKind,
  packConsoleHidReport,
  parseDualSenseOutputReport,
  profileForKind,
} from '../input/hid-reports.mjs';

export { parseDualSenseOutputReport };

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

const STREAMING_RESULT_TR = {
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSuccess]: 'Başarılı',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingUnauthorized]: 'Yetkisiz cihaz — lütfen PIN ile yeniden eşleştirin',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingScreenLocked]: 'Bilgisayar ekranı kilitli',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingFailed]: 'Yayın başlatılamadı',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingBusy]: 'Steam şu anda meşgul',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingInProgress]: 'Yayın başlatılıyor...',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingCanceled]: 'Yayın isteği iptal edildi',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingDriversNotInstalled]: 'Gerekli ses/görüntü sürücüleri kurulu değil',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingDisabled]: 'Steam Remote Play bilgisayar ayarlarından devre dışı',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingBroadcastingActive]: 'Canlı Steam yayını (Broadcast) aktif olduğu için başlatılamadı',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingVRActive]: 'Bilgisayarda SteamVR oturumu açık',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingPINRequired]: 'Bağlantı için Steam PIN kodu gerekli',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingTransportUnavailable]: 'Aktarım protokolü kullanılamıyor',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingInvisible]: 'Bilgisayar görünmez/çevrimdışı durumda',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingGameLaunchFailed]: 'Oyun başlatılamadı',
  [ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSteamVRNotInstalled]: 'SteamVR kurulu değil',
};

export function streamingResultToTurkish(result) {
  return STREAMING_RESULT_TR[result] ?? `Bilinmeyen Steam yayın hatası (${result})`;
}

export function captureFailedReasonToTurkish(reason) {
  switch (reason) {
    case ECaptureFailedReason.k_ECaptureFailedReasonPipewireRequired:
      return 'Görüntü yakalama için PipeWire gerekli.';
    case ECaptureFailedReason.k_ECaptureFailedReasonPipewirePermissions:
      return 'PipeWire ekran yakalama izni reddedildi.';
    case ECaptureFailedReason.k_ECaptureFailedReasonMacOSPermissions:
      return 'macOS ekran kayıt izni gerekli.';
    case ECaptureFailedReason.k_ECaptureFailedReasonUnknown:
      return 'Bilgisayar ekran yakalaması başarısız oldu.';
    default:
      return 'Ekran yakalama başlatılamadı.';
  }
}

export function framerateLimiterLabels(reasonsMask = 0) {
  const m = Number(reasonsMask) || 0;
  const labels = [];
  if (m & EStreamFramerateLimiter.k_EStreamFramerateSlowCapture) labels.push('yakalama');
  if (m & EStreamFramerateLimiter.k_EStreamFramerateSlowConvert) labels.push('dönüştürme');
  if (m & EStreamFramerateLimiter.k_EStreamFramerateSlowEncode) labels.push('kodlama');
  if (m & EStreamFramerateLimiter.k_EStreamFramerateSlowNetwork) labels.push('ağ');
  if (m & EStreamFramerateLimiter.k_EStreamFramerateSlowDecode) labels.push('çözme');
  if (m & EStreamFramerateLimiter.k_EStreamFramerateSlowGame) labels.push('oyun');
  if (m & EStreamFramerateLimiter.k_EStreamFramerateSlowDisplay) labels.push('ekran');
  return labels;
}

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
      lt = trigToI16(btnVal(6));
    }
    if (b[7] !== undefined) {
      rt = trigToI16(btnVal(7));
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

  if (buf[0] === 0x02 || buf[0] === 0x31) {
    const ds = parseDualSenseOutputReport(buf);
    if (ds) return ds.rumble ?? null;
  }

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
    steamId = host?.steamId ?? null,
    cmClient = null,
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
        supported_transport: cmClient
          ? [EStreamTransport.k_EStreamTransportUDP, EStreamTransport.k_EStreamTransportSDR]
          : [EStreamTransport.k_EStreamTransportUDP],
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
    const sock = cmClient ? null : dgram.createSocket('udp4');
    let settled = false;
    let retryTimer = null;
    let timeoutTimer = null;

    const cleanup = () => {
      if (retryTimer) clearInterval(retryTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (cmClient) {
        cmClient.off('remotePacket', onCmPacket);
      } else {
        try { sock.close(); } catch {}
      }
    };

    const fail = (err, sendCancel = false) => {
      if (settled) return;
      settled = true;
      if (retryTimer) clearInterval(retryTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (cmClient) {
        cmClient.off('remotePacket', onCmPacket);
        if (sendCancel && steamId) {
          try {
            cmClient.sendBroadcastPacket(
              steamId,
              { client_id: String(clientId), msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingCancelRequest },
              { request_id: requestId },
              CMsgRemoteDeviceStreamingCancelRequest,
            );
          } catch {}
        }
        reject(err);
        return;
      }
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

    const handlePacket = (pkt, remoteAddr = targetHost) => {
      if (settled || !pkt?.header) return;
      const rinfo = { address: remoteAddr };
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
          if (cmClient) {
            cmClient.sendBroadcastPacket(
              steamId,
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
          } else {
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
          }
          onProgress?.({ state: 'proof_request', challengeBytes: challenge.length });
        } catch {
          // Ignore malformed proof request
        }
        return;
      }

      if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingProgress) {
        try {
          const prog = decodeMessage(CMsgRemoteDeviceStreamingProgress, pkt.payload);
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
        const tr = streamingResultToTurkish(result);
        const err = new Error(`${tr} (${name})`);
        err.streamingResult = result;
        err.streamingResultName = name;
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
    };

    const sendRawBroadcast = (buf) => {
      if (cmClient) {
        cmClient.sendBroadcastPacket(
          steamId,
          { client_id: String(clientId), msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingRequest },
        );
      }
    };
    void sendRawBroadcast;

    const onCmPacket = ({ raw }) => {
      try {
        const pkt = decodeBroadcastPacket(raw);
        handlePacket(pkt, 'cloud');
      } catch {}
    };

    if (cmClient) {
      if (!steamId) {
        fail(new Error('requestStream over cmClient requires steamId'), false);
        return;
      }
      cmClient.on('remotePacket', onCmPacket);
      const sendReq = () => {
        if (settled) return;
        try {
          const pkt = buildRequestPacket();
          cmClient._sendEnvelope({
            remote_packet: {
              session_id: cmClient.sessionId,
              steamid: String(steamId),
              payload: pkt,
            },
          });
        } catch (err) {
          fail(err, false);
        }
      };
      sendReq();
      retryTimer = setInterval(sendReq, retryIntervalMs);
      if (typeof retryTimer.unref === 'function') retryTimer.unref();
    } else {
      sock.on('error', (err) => fail(err, false));
      sock.on('message', (raw, rinfo) => {
        if (settled) return;
        try {
          handlePacket(decodeBroadcastPacket(raw), rinfo.address);
        } catch {}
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
    }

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
    this.bitrateMode = options.bitrateMode ?? 'adaptive'; // 'adaptive' (desired=0) | 'manual'
    this.disableClientCursor = options.disableClientCursor ?? true;
    this.keyframeThrottleMs = options.keyframeThrottleMs ?? 300;
    this.hostSilenceTimeoutMs = options.hostSilenceTimeoutMs ?? 10000;
    this.statsIntervalMs = options.statsIntervalMs ?? 1000;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10000;
    this.keepAliveIntervalMs = options.keepAliveIntervalMs ?? 5000;
    this.enableHevc = Boolean(options.enableHevc);
    this.enableAv1 = Boolean(options.enableAv1);
    this.enableMicrophone = Boolean(options.enableMicrophone);
    this.qualityPreference = options.qualityPreference ?? 2; // k_EStreamQualityBalanced
    this.serverConfig = options.serverConfig ?? null;
    this.supportedVideoCodecs = Array.isArray(options.supportedVideoCodecs) && options.supportedVideoCodecs.length
      ? [...options.supportedVideoCodecs]
      : [
        ...(this.enableAv1 ? [EStreamVideoCodec.k_EStreamVideoCodecAV1] : []),
        ...(this.enableHevc ? [EStreamVideoCodec.k_EStreamVideoCodecHEVC] : []),
        EStreamVideoCodec.k_EStreamVideoCodecH264,
      ];

    this.transport = options.transport ?? null;
    if (!this.port && !this.transport) throw new Error('SteamSession requires port or transport');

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
    this.micChannelId = EStreamChannel.k_EStreamChannelDataChannelStart + 2;
    this.micStarted = false;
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

    // Multi-gamepad Virtual HID state (slots 0..3 -> deviceId 1..4)
    this._hidDeviceId = 1;
    this._hidDeviceOpen = false;
    this._hidReportStarted = false;
    const initialProfile = profileForKind(options.controllerKind || 'dualsense') || profileForKind('dualsense');
    this._controllerKind = initialProfile.kind;
    this._controllerProfile = initialProfile;
    this._hidReportLen = initialProfile.reportLength || 56;
    const initialSony = isDualSenseKind(initialProfile.kind) || initialProfile.kind === 'ds4';
    this._lastGamepadBuf = initialSony ? packConsoleHidReport(initialProfile.kind, {}, 0) : packGamepadHidReport({});
    this._hidDevices = new Map(); // slot -> { deviceId, open, started, kind, profile, reportLen, lastBuf }
    this._announcedSlots = new Set();

    // Frame / network statistics reported on k_EStreamChannelStats at 1Hz (P0-3)
    this._lastHostPacketAt = Date.now();
    this._lastKeyframeRequestAt = 0;
    this._statsWindowStartMs = Date.now();
    this._stats = {
      latestFrameId: 0,
      framesDisplayed: 0,
      framesDropped: 0,
      serverBytesWindow: 0,
      serverBitrateKbps: 0,
      clientBitrateKbps: 0,
      linkBandwidthKbps: 0,
      rttMs: 0,
      packetLossPct: 0,
      recentFrames: [],
    };

    this._connectTimer = null;
    this._retransmitTimer = null;
    this._keepAliveTimer = null;
    this._statsTimer = null;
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

      const startTimers = () => {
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
      };

      if (this.transport) {
        this.transport.on('error', (err) => this.emit('error', err));
        this.transport.on('message', (raw) => this._handleIncomingDatagram(raw));
        this.transport.on('close', () => {
          if (this.state !== 'closed') this.close('transport_closed');
        });
        this.transport.start?.();
        startTimers();
        return;
      }

      this.sock = dgram.createSocket('udp4');
      this.sock.on('error', (err) => {
        this.emit('error', err);
      });
      this.sock.on('message', (raw) => {
        this._handleIncomingDatagram(raw);
      });

      this.sock.bind(0, () => {
        try { this.sock.setRecvBufferSize(4 * 1024 * 1024); } catch {}
        try { this.sock.setSendBufferSize(1024 * 1024); } catch {}
        startTimers();
      });
    });
  }

  /**
   * Request a fresh keyframe from the Steam host.
   */
  setControllerProfile(kind, slot = 0) {
    const profile = profileForKind(kind);
    if (!profile) return false;
    const s = Math.max(0, Math.min(3, Number(slot) || 0));
    const entry = this._getOrCreateHidSlot(s);
    const changed = entry.kind !== profile.kind;
    entry.kind = profile.kind;
    entry.profile = profile;
    entry.reportLen = profile.reportLength;
    if (changed) {
      const sony = isDualSenseKind(profile.kind) || profile.kind === 'ds4';
      entry.lastBuf = sony ? packConsoleHidReport(profile.kind, {}, entry.seq ?? 0) : packGamepadHidReport({});
    }
    if (s === 0) {
      this._controllerKind = profile.kind;
      this._controllerProfile = profile;
      this._hidReportLen = profile.reportLength;
    }
    if (changed && this.state === 'connected' && this.negotiatedConfig?.enable_remote_hid) {
      this._announceVirtualGamepad(s);
    }
    return changed;
  }

  _getOrCreateHidSlot(slot = 0) {
    const s = Math.max(0, Math.min(3, Number(slot) || 0));
    let entry = this._hidDevices.get(s);
    if (!entry) {
      const baseProfile = s === 0 ? this._controllerProfile : profileForKind('xbox-360');
      const sony = isDualSenseKind(baseProfile.kind) || baseProfile.kind === 'ds4';
      entry = {
        slot: s,
        deviceId: s + 1,
        open: false,
        started: false,
        kind: baseProfile.kind,
        profile: baseProfile,
        reportLen: baseProfile.reportLength || 56,
        seq: 0,
        lastBuf: sony ? packConsoleHidReport(baseProfile.kind, {}, 0) : packGamepadHidReport({}),
      };
      this._hidDevices.set(s, entry);
    }
    return entry;
  }

  setTargetBitrate(kbps) {
    const raw = Number(kbps);
    if (!Number.isFinite(raw) || raw < 0) return false;
    const bitrate = raw === 0 ? 0 : Math.max(500, Math.min(50000, Math.round(raw)));
    if (bitrate > 0) this.maxBitrateKbps = bitrate;
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(
      EStreamControlMessage.k_EStreamControlSetTargetBitrate,
      CSetTargetBitrateMsg,
      { bitrate },
    );
  }

  applyDisplay({ width, height, bitrateKbps, bitrateMode } = {}) {
    if (width) this.width = Math.round(width);
    if (height) this.height = Math.round(height);
    if (bitrateKbps !== undefined) this.maxBitrateKbps = Math.round(bitrateKbps);
    if (bitrateMode) this.bitrateMode = bitrateMode;
    if (this.state !== 'connected') return false;
    const desiredBitrate = this.bitrateMode === 'adaptive'
      ? EStreamBitrate.k_EStreamBitrateUnlimited
      : (this.maxBitrateKbps > 0 ? this.maxBitrateKbps : EStreamBitrate.k_EStreamBitrateAutomatic);
    return this._sendControlMessage(
      EStreamControlMessage.k_EStreamControlSetStreamingClientConfig,
      CSetStreamingClientConfig,
      {
        config: {
          desired_resolution_x: this.width,
          desired_resolution_y: this.height,
          desired_framerate_numerator: this.framerate,
          desired_framerate_denominator: 1,
          desired_bitrate_kbps: desiredBitrate,
          enable_video_streaming: true,
          enable_audio_streaming: true,
          enable_input_streaming: true,
          enable_video_hevc: this.enableHevc,
          enable_video_av1: this.enableAv1,
          enable_video_pyrowave: false,
        },
      },
    );
  }

  pause() {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlPause, CPauseMsg, {});
  }

  resume() {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlResume, CResumeMsg, {});
  }

  systemSuspend() {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlSystemSuspend, CSystemSuspendMsg, {});
  }

  setSpectatorMode(enabled) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlSetSpectatorMode, CSetSpectatorModeMsg, {
      enabled: Boolean(enabled),
    });
  }

  setQualityOverride(value) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlSetQualityOverride, CSetQualityOverrideMsg, {
      value: Math.round(Number(value) || 0),
    });
  }

  setBitrateOverride(value) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlSetBitrateOverride, CSetBitrateOverrideMsg, {
      value: Math.round(Number(value) || 0),
    });
  }

  setSupportedColorspaces(colorspaces = [3]) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(
      EStreamControlMessage.k_EStreamControlSetSupportedColorspaces,
      CSetSupportedColorspacesMsg,
      { supported_colorspaces: colorspaces },
    );
  }

  applyServerConfig(serverConfig = {}) {
    this.serverConfig = { ...(this.serverConfig || {}), ...serverConfig };
    const payload = encodeMessage(CStreamingServerConfig, {
      host_play_audio: serverConfig.hostPlayAudio === 'always'
        ? EStreamHostPlayAudioPreference.k_EStreamHostPlayAudioAlways
        : EStreamHostPlayAudioPreference.k_EStreamHostPlayAudioDefault,
      custom_display_device: serverConfig.customDisplayDevice || undefined,
      display_resolution_setting: serverConfig.displayResolutionSetting
        ?? EStreamHostDisplaySetting.k_EStreamHostDisplaySettingClient,
      custom_display_resolution_x: serverConfig.customResolutionX || this.width,
      custom_display_resolution_y: serverConfig.customResolutionY || this.height,
      display_refresh_rate_setting: serverConfig.displayRefreshRateSetting
        ?? EStreamHostDisplaySetting.k_EStreamHostDisplaySettingClient,
      custom_display_refresh_rate: serverConfig.customRefreshRate ? String(serverConfig.customRefreshRate) : undefined,
    });
    return payload;
  }

  /**
   * Record real-time WebRTC link/decoder telemetry for Steam stats channel reporting (P0-3).
   */
  recordClientMetrics({ rttMs, packetLossPct, linkBandwidthKbps, clientBitrateKbps } = {}) {
    if (Number.isFinite(Number(rttMs))) this._stats.rttMs = Math.max(0, Number(rttMs));
    if (Number.isFinite(Number(packetLossPct))) this._stats.packetLossPct = Math.max(0, Math.min(100, Number(packetLossPct)));
    if (Number.isFinite(Number(linkBandwidthKbps))) this._stats.linkBandwidthKbps = Math.max(0, Number(linkBandwidthKbps));
    if (Number.isFinite(Number(clientBitrateKbps))) this._stats.clientBitrateKbps = Math.max(0, Number(clientBitrateKbps));
  }

  /**
   * Build and send CFrameStatsListMsg over k_EStreamChannelStats (channel 2) using 16.16 fixed-point
   * timestamps and stats 14..18 (never NetworkDurationMS stat 6 due to clock skew).
   */
  sendStatsList() {
    if (this.state !== 'connected' || (!this.sock && !this.transport)) return false;
    const nowMs = Date.now();
    const elapsedSec = Math.max(0.2, (nowMs - this._statsWindowStartMs) / 1000);
    const serverBitrateKbps = Math.round((this._stats.serverBytesWindow * 8) / elapsedSec / 1000);
    this._stats.serverBitrateKbps = serverBitrateKbps;
    this._stats.serverBytesWindow = 0;
    this._statsWindowStartMs = nowMs;

    const totalFrames = this._stats.framesDisplayed + this._stats.framesDropped;
    const clientBitrate = this._stats.clientBitrateKbps || serverBitrateKbps;
    const linkBw = this._stats.linkBandwidthKbps || this.maxBitrateKbps || 35000;
    const lossPct = this._stats.packetLossPct
      || (totalFrames > 0 ? Math.round((this._stats.framesDropped / totalFrames) * 1000) / 10 : 0);

    const frameStats = this._stats.recentFrames.splice(0, 12);
    const protoBytes = encodeMessage(CFrameStatsListMsg, {
      data_type: EStreamingDataType.k_EStreamingVideoData,
      stats: frameStats,
      accumulated_stats: [
        { stat_type: EFrameAccumulatedStat.k_EFrameStatPingTimeMS, count: 1, average: this._stats.rttMs || 0, stddev: 0 },
        { stat_type: EFrameAccumulatedStat.k_EFrameStatServerBitrateKbitPerSec, count: 1, average: serverBitrateKbps, stddev: 0 },
        { stat_type: EFrameAccumulatedStat.k_EFrameStatClientBitrateKbitPerSec, count: 1, average: clientBitrate, stddev: 0 },
        { stat_type: EFrameAccumulatedStat.k_EFrameStatLinkBandwidthKbitPerSec, count: 1, average: linkBw, stddev: 0 },
        { stat_type: EFrameAccumulatedStat.k_EFrameStatPacketLossPercentage, count: 1, average: lossPct, stddev: 0 },
      ],
      latest_frame_id: this._stats.latestFrameId,
    });

    const body = Buffer.concat([
      Buffer.from([EStreamStatsMessage.k_EStreamStatsFrameEvents]),
      protoBytes,
    ]);
    const channelId = EStreamChannel.k_EStreamChannelStats;
    const packetId = this._nextPacketId(channelId);
    const pkt = serializeSessionPacket({
      hasCrc: this.crcRequired,
      type: PacketType.Unreliable,
      srcConnectionId: this.connectionId,
      dstConnectionId: this.hostConnectionId,
      channelId,
      fragmentId: 0,
      packetId,
    }, body);
    this._sendRaw(pkt);
    return true;
  }

  requestKeyframe({ force = false } = {}) {
    if (this.videoChannelId === null || this.state !== 'connected') return false;
    const now = Date.now();
    if (!force && this.keyframeThrottleMs > 0 && now - this._lastKeyframeRequestAt < this.keyframeThrottleMs) {
      return false;
    }
    this._lastKeyframeRequestAt = now;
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
   * Supports multi-gamepad slots 0..3 via RemoteHID or CInputGamepadStateMsg fallback.
   */
  sendGamepadState(gamepadState) {
    if (this.state !== 'connected') return false;
    const slot = Math.max(0, Math.min(3, Number(gamepadState?.slot ?? gamepadState?.controllerId ?? 0) || 0));
    const entry = this._getOrCreateHidSlot(slot);
    const kind = gamepadState?.controllerKind || gamepadState?.kind;
    if (kind) this.setControllerProfile(kind, slot);
    const isDs = isDualSenseKind(entry.kind);
    const sony = isDs || entry.kind === 'ds4';
    const seq = entry.seq & 0xff;
    if (sony) entry.seq = (entry.seq + 1) & 0xff;
    const reportBuf = sony ? packConsoleHidReport(entry.kind, gamepadState, seq) : packGamepadHidReport(gamepadState);
    entry.lastBuf = reportBuf;
    if (slot === 0) this._lastGamepadBuf = reportBuf;
    const reportLen = sony ? reportBuf.length : Math.min(entry.reportLen, reportBuf.length);

    if (this.negotiatedConfig?.enable_remote_hid) {
      if (!this._announcedSlots.has(slot)) {
        this._announceVirtualGamepad(slot);
      }
      if (entry.open) {
        const hidFromRemote = encodeMessage(CHIDMessageFromRemote, {
          reports: {
            device_reports: [
              {
                device: entry.deviceId,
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
    }

    // Direct CInputGamepadStateMsg fallback
    const buttons = reportBuf.readUInt16LE(16);
    return this._sendControlMessage(
      EStreamControlMessage.k_EStreamControlInputGamepadEvent_OBSOLETE,
      CInputGamepadStateMsg,
      {
        controller_id: slot,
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

  sendTouchFingerDown(fingerId, x, y) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputTouchFingerDown, CInputTouchFingerDownMsg, {
      fingerid: String(fingerId ?? 0),
      x_normalized: Number(x) || 0,
      y_normalized: Number(y) || 0,
    });
  }

  sendTouchFingerMotion(fingerId, x, y) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputTouchFingerMotion, CInputTouchFingerMotionMsg, {
      fingerid: String(fingerId ?? 0),
      x_normalized: Number(x) || 0,
      y_normalized: Number(y) || 0,
    });
  }

  sendTouchFingerUp(fingerId, x, y, canceled = false) {
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlInputTouchFingerUp, CInputTouchFingerUpMsg, {
      fingerid: String(fingerId ?? 0),
      x_normalized: Number(x) || 0,
      y_normalized: Number(y) || 0,
      canceled: Boolean(canceled),
    });
  }

  startMicrophone({ frequency = 48000, channels = 1 } = {}) {
    if (this.state !== 'connected') return false;
    this.micStarted = true;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlStartMicrophoneData, CStartAudioDataMsg, {
      channel: this.micChannelId,
      codec: EStreamAudioCodec.k_EStreamAudioCodecOpus,
      frequency,
      channels,
    });
  }

  sendMicrophoneData(opusFrame, { frameId = 0 } = {}) {
    if (this.state !== 'connected' || !this.micStarted || !opusFrame?.length) return false;
    const hdr = Buffer.allocUnsafe(13);
    hdr[0] = EStreamDataMessage.k_EStreamDataPacket;
    hdr.writeUInt16LE(frameId & 0xffff, 1);
    hdr.writeUInt32LE(getStreamTimestamp1616(), 3);
    hdr.fill(0, 7, 13);
    const body = Buffer.concat([hdr, Buffer.from(opusFrame)]);
    const packetId = this._nextPacketId(this.micChannelId);
    const pkt = serializeSessionPacket({
      hasCrc: this.crcRequired,
      type: PacketType.Unreliable,
      srcConnectionId: this.connectionId,
      dstConnectionId: this.hostConnectionId,
      channelId: this.micChannelId,
      fragmentId: 0,
      packetId,
    }, body);
    this._sendRaw(pkt);
    return true;
  }

  stopMicrophone() {
    if (!this.micStarted) return false;
    this.micStarted = false;
    if (this.state !== 'connected') return false;
    return this._sendControlMessage(EStreamControlMessage.k_EStreamControlStopMicrophoneData, CStopAudioDataMsg, {});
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
    if (this._statsTimer) clearInterval(this._statsTimer);
    this._connectTimer = null;
    this._retransmitTimer = null;
    this._keepAliveTimer = null;
    this._statsTimer = null;
    this.outgoingReliable.clear();

    if (this.transport) {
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
          this.transport.send(pkt);
        } catch {}
      }
      try { this.transport.close?.(); } catch {}
    } else if (sock) {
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
    if (this.state === 'closed') return;
    if (this.transport) {
      try {
        this.transport.send(buf);
      } catch {}
      return;
    }
    if (!this.sock) return;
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

  _sendNack(channelId, rx, echoedTimestamp) {
    if (!rx || rx.expectedId === null || rx.packets.size === 0) return;
    const now = Date.now();
    if (now - (rx.lastNackAt || 0) < 20) return;

    const firstMissing = rx.expectedId & 0xffff;
    let maxOff = 0;
    for (const pid of rx.packets.keys()) {
      const off = (pid - firstMissing) & 0xffff;
      if (off > 0 && off < 512 && off > maxOff) {
        maxOff = off;
      }
    }
    if (maxOff === 0) return;

    rx.lastNackAt = now;
    const maskLen = Math.min(64, Math.ceil((maxOff + 1) / 8));
    const body = Buffer.alloc(6 + maskLen);
    body.writeUInt32LE(echoedTimestamp >>> 0, 0);
    body.writeUInt16LE((firstMissing - 1) & 0xffff, 4);
    for (let offset = 0; offset < maskLen * 8; offset++) {
      if (rx.packets.has((firstMissing + offset) & 0xffff)) {
        body[6 + (offset >> 3)] |= 1 << (offset & 7);
      }
    }

    const pkt = serializeSessionPacket(
      {
        hasCrc: this.crcRequired,
        type: PacketType.NACK,
        srcConnectionId: this.connectionId,
        dstConnectionId: this.hostConnectionId,
        channelId,
        fragmentId: 0,
        packetId: firstMissing,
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
    if ((!this.sock && !this.transport) || this.state === 'closed') return false;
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

    this._lastHostPacketAt = Date.now();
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
        const bits = body[6 + j];
        for (let k = 0; k < 8; k++) {
          const id = (header.packetId + j * 8 + k) & 0xffff;
          const key = `${header.channelId}:${id}`;
          if ((bits >> k) & 1) {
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
      rx = { expectedId: null, packets: new Map(), lastNackAt: 0 };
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
    } else if (rel > 0) {
      this._sendNack(ch, rx, header.sendTimestamp);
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
        const supportedVideo = Array.isArray(init.supported_video_codecs) ? init.supported_video_codecs : [];
        const selectedAudioCodec =
          supportedAudio.length === 0 || supportedAudio.includes(EStreamAudioCodec.k_EStreamAudioCodecOpus)
            ? EStreamAudioCodec.k_EStreamAudioCodecOpus
            : supportedAudio[0];
        let selectedVideoCodec = EStreamVideoCodec.k_EStreamVideoCodecH264;
        if (supportedVideo.length > 0) {
          const preferred = this.supportedVideoCodecs.find((c) => supportedVideo.includes(c));
          if (preferred) selectedVideoCodec = preferred;
        }
        const config = {
          reliable_data: Boolean(init.reliable_data),
          selected_audio_codec: selectedAudioCodec,
          selected_video_codec: selectedVideoCodec,
          enable_remote_hid: Boolean(init.supports_remote_hid ?? true),
          enable_touch_input: Boolean(init.supports_touch_input),
          disable_client_cursor: Boolean(this.disableClientCursor),
        };
        this.negotiatedConfig = config;
        const desiredBitrate = this.bitrateMode === 'adaptive'
          ? EStreamBitrate.k_EStreamBitrateUnlimited
          : (this.maxBitrateKbps > 0 ? this.maxBitrateKbps : EStreamBitrate.k_EStreamBitrateAutomatic);
        const capKbps = this.maxBitrateKbps > 0 ? this.maxBitrateKbps : 35000;
        this._sendControlMessage(
          EStreamControlMessage.k_EStreamControlNegotiationSetConfig,
          CNegotiationSetConfigMsg,
          {
            config,
            streaming_client_config: {
              quality: this.qualityPreference,
              desired_resolution_x: this.width,
              desired_resolution_y: this.height,
              desired_framerate_numerator: this.framerate,
              desired_framerate_denominator: 1,
              desired_bitrate_kbps: desiredBitrate,
              enable_hardware_decoding: true,
              enable_performance_overlay: false,
              enable_video_streaming: true,
              enable_audio_streaming: true,
              enable_input_streaming: true,
              audio_channels: 2,
              enable_video_hevc: this.enableHevc,
              enable_performance_icons: false,
              enable_microphone_streaming: this.enableMicrophone,
              enable_audio_uncompressed: false,
              enable_unreliable_fec: false,
              enable_video_av1: this.enableAv1,
              enable_video_pyrowave: false,
            },
            streaming_client_caps: {
              system_info: 'SteamLink-Tesla Node.js Bridge',
              system_can_suspend: true,
              maximum_decode_bitrate_kbps: capKbps,
              maximum_burst_bitrate_kbps: Math.round(capKbps * 1.5),
              disable_client_cursor: Boolean(this.disableClientCursor),
              form_factor: EStreamDeviceFormFactor.k_EStreamDeviceFormFactorComputer,
              has_on_screen_keyboard: true,
              supported_colorspaces: [3], // BT709
              supported_audio_codecs: [
                EStreamAudioCodec.k_EStreamAudioCodecOpus,
                EStreamAudioCodec.k_EStreamAudioCodecRaw,
              ],
              supported_video_codecs: this.supportedVideoCodecs,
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
          this._announceVirtualGamepad(0);
        }
        this.emit('connected', {
          mtu: this.mtu,
          videoCodec: this.negotiatedConfig?.selected_video_codec ?? EStreamVideoCodec.k_EStreamVideoCodecH264,
          audioCodec: this.negotiatedConfig?.selected_audio_codec ?? EStreamAudioCodec.k_EStreamAudioCodecOpus,
          remoteHid: Boolean(this.negotiatedConfig?.enable_remote_hid),
          disableClientCursor: Boolean(this.negotiatedConfig?.disable_client_cursor ?? this.disableClientCursor),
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

      case EStreamControlMessage.k_EStreamControlSetTitle: {
        try {
          const msg = decodeMessage(CSetTitleMsg, payload);
          this.emit('title', { title: msg.text || '' });
        } catch {}
        break;
      }

      case EStreamControlMessage.k_EStreamControlSetActivity: {
        try {
          const msg = decodeMessage(CSetActivityMsg, payload);
          this.emit('activity', {
            activity: msg.activity,
            appid: msg.appid ?? 0,
            gameid: msg.gameid ?? '0',
            gameName: msg.game_name || '',
          });
        } catch {}
        break;
      }

      case EStreamControlMessage.k_EStreamControlSetTargetFramerate: {
        try {
          const msg = decodeMessage(CSetTargetFramerateMsg, payload);
          this.emit('targetFramerate', {
            framerate: msg.framerate ?? 60,
            reasons: msg.reasons ?? 0,
            reasonLabels: framerateLimiterLabels(msg.reasons ?? 0),
          });
        } catch {}
        break;
      }

      case EStreamControlMessage.k_EStreamControlVideoOverflow: {
        try {
          const msg = decodeMessage(CStreamVideoOverflowMsg, payload);
          this.emit('videoOverflow', {
            firstFrameId: msg.first_frame_id ?? 0,
            lastFrameId: msg.last_frame_id ?? 0,
          });
          this.requestKeyframe();
        } catch {}
        break;
      }

      case EStreamControlMessage.k_EStreamControlCaptureFailed: {
        try {
          const msg = decodeMessage(CCaptureFailedMsg, payload);
          const reason = msg.reason ?? ECaptureFailedReason.k_ECaptureFailedReasonUnknown;
          this.emit('captureFailed', {
            reason,
            message: captureFailedReasonToTurkish(reason),
          });
        } catch {}
        break;
      }

      case EStreamControlMessage.k_EStreamControlShowOnScreenKeyboard: {
        try {
          decodeMessage(CShowOnScreenKeyboardMsg, payload);
        } catch {}
        this.emit('showKeyboard', {});
        break;
      }

      case EStreamControlMessage.k_EStreamControlRemotePlayTogetherGroupUpdate: {
        try {
          const msg = decodeMessage(CRemotePlayTogetherGroupUpdateMsg, payload);
          this.emit('remotePlayTogether', msg);
        } catch {}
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
    if (this._statsTimer) clearInterval(this._statsTimer);
    this._lastHostPacketAt = Date.now();

    const watchdogMs = Math.min(this.keepAliveIntervalMs, 2000);
    let lastPingAt = 0;
    this._keepAliveTimer = setInterval(() => {
      if (this.state !== 'connected') return;
      const now = Date.now();
      if (this.hostSilenceTimeoutMs > 0 && now - this._lastHostPacketAt > this.hostSilenceTimeoutMs) {
        this.emit('hostSilence', { silentMs: now - this._lastHostPacketAt });
        this.close('host_silence_timeout');
        return;
      }
      if (now - lastPingAt >= this.keepAliveIntervalMs) {
        lastPingAt = now;
        this._sendControlMessage(EStreamControlMessage.k_EStreamControlKeepAlive, CKeepAliveMsg, {});
      }
    }, watchdogMs);
    if (typeof this._keepAliveTimer.unref === 'function') this._keepAliveTimer.unref();

    if (this.statsIntervalMs > 0) {
      this._statsTimer = setInterval(() => {
        if (this.state === 'connected') {
          this.sendStatsList();
        }
      }, this.statsIntervalMs);
      if (typeof this._statsTimer.unref === 'function') this._statsTimer.unref();
    }
  }

  _announceVirtualGamepad(slot = 0) {
    const s = Math.max(0, Math.min(3, Number(slot) || 0));
    this._getOrCreateHidSlot(s);
    this._announcedSlots.add(s);

    const devices = [];
    for (const activeSlot of [...this._announcedSlots].sort((a, b) => a - b)) {
      const entry = this._getOrCreateHidSlot(activeSlot);
      devices.push({
        location: 0, // k_EDeviceLocationLocal
        path: `steamlink-tesla://gamepad/${activeSlot}`,
        vendor_id: entry.profile.vendorId,
        product_id: entry.profile.productId,
        serial_number: `${entry.profile.serial}-${activeSlot}`,
        release_number: 0x0110,
        manufacturer_string: entry.profile.manufacturer,
        product_string: entry.profile.product,
        usage_page: 1,
        usage: 5,
        interface_number: -1,
        ostype: 16, // Windows
        is_generic_gamepad: entry.profile.generic,
        caps_bits: 0x8343ff,
      });
    }

    const hidFromRemote = encodeMessage(CHIDMessageFromRemote, {
      update_device_list: { devices },
    });
    this._sendControlMessage(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
      data: hidFromRemote,
      active_input: false,
    });
  }

  _findSlotByDeviceCommand(cmdDeviceId) {
    if (cmdDeviceId >= 1 && cmdDeviceId <= 4) {
      return this._getOrCreateHidSlot(cmdDeviceId - 1);
    }
    return this._getOrCreateHidSlot(0);
  }

  _findSlotForOpenPath(openCmd) {
    const pathStr = openCmd?.info?.path || '';
    const match = /gamepad\/(\d+)/.exec(pathStr);
    if (match) {
      return this._getOrCreateHidSlot(Number(match[1]));
    }
    for (const s of [0, 1, 2, 3]) {
      const entry = this._hidDevices.get(s);
      if (entry && !entry.open) return entry;
    }
    return this._getOrCreateHidSlot(0);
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
      const entry = this._findSlotForOpenPath(cmd.device_open);
      entry.open = true;
      if (entry.slot === 0) this._hidDeviceOpen = true;
      sendResponse(entry.deviceId);
    } else if (cmd.device_close) {
      const entry = this._findSlotByDeviceCommand(cmd.device_close.device);
      entry.open = false;
      entry.started = false;
      if (entry.slot === 0) {
        this._hidDeviceOpen = false;
        this._hidReportStarted = false;
      }
      sendResponse(0);
    } else if (cmd.device_get_vendor_string) {
      const entry = this._findSlotByDeviceCommand(cmd.device_get_vendor_string.device);
      sendResponse(0, Buffer.from(`${entry.profile.manufacturer}\0`, 'utf8'));
    } else if (cmd.device_get_product_string) {
      const entry = this._findSlotByDeviceCommand(cmd.device_get_product_string.device);
      sendResponse(0, Buffer.from(`${entry.profile.product}\0`, 'utf8'));
    } else if (cmd.device_get_serial_number_string) {
      const entry = this._findSlotByDeviceCommand(cmd.device_get_serial_number_string.device);
      sendResponse(0, Buffer.from(`${entry.profile.serial}-${entry.slot}\0`, 'utf8'));
    } else if (cmd.device_get_feature_report) {
      const req = cmd.device_get_feature_report;
      const entry = this._findSlotByDeviceCommand(req.device);
      const reportNum = typeof req.report_number === 'number'
        ? req.report_number
        : (req.report_number?.[0] ?? 0);
      if (isDualSenseKind(entry.kind)) {
        const dsFeature = buildDualSenseFeatureReport(reportNum, entry.slot);
        if (dsFeature) {
          const reqLen = req.length ? Math.min(dsFeature.length, Math.max(1, req.length)) : dsFeature.length;
          sendResponse(0, dsFeature.subarray(0, reqLen));
          return;
        }
      }
      const len = Math.min(21, Math.max(1, req.length ?? 21));
      const payload = Buffer.alloc(21);
      payload[0] = reportNum;
      if (reportNum === 0x04 && entry.profile.xinput) {
        payload[1] = 1;
        payload[2] = 1;
        payload.writeInt32LE(entry.profile.controllerType || 31, 3);
        payload.writeUInt32LE(0x0f, 7);
      } else if (reportNum === 0x02) {
        payload[1] = 4; // Wired power
      } else if (reportNum === 0x10) {
        payload[1] = 1; // Wired connection
      }
      sendResponse(0, payload.subarray(0, len));
    } else if (cmd.device_start_input_reports) {
      const entry = this._findSlotByDeviceCommand(cmd.device_start_input_reports.device);
      const requested = cmd.device_start_input_reports.length ?? entry.profile.reportLength;
      const cap = entry.profile.reportLength || 56;
      entry.reportLen = requested > 0 ? Math.min(requested, cap) : cap;
      entry.started = true;
      if (entry.slot === 0) {
        this._hidReportLen = entry.reportLen;
        this._hidReportStarted = true;
      }
      sendResponse(0);
      this._sendHidFullReport(entry.slot);
    } else if (cmd.device_request_full_report) {
      const entry = this._findSlotByDeviceCommand(cmd.device_request_full_report.device);
      this._sendHidFullReport(entry.slot);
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
      this._handleHidOutputPayload(cmd.device_write.data);
      sendResponse(0);
    } else if (cmd.device_send_feature_report) {
      this._handleHidOutputPayload(cmd.device_send_feature_report.data);
      sendResponse(0);
    } else if (cmd.device_read) {
      sendResponse(0);
    }
  }

  _handleHidOutputPayload(data) {
    const dsFeedback = parseDualSenseOutputReport(data);
    if (dsFeedback) {
      const ev = { type: 'dualsense-feedback' };
      if (dsFeedback.rumble) ev.rumble = dsFeedback.rumble;
      if (dsFeedback.lightbar) ev.lightbar = dsFeedback.lightbar;
      if (dsFeedback.playerLeds !== undefined) ev.playerLeds = dsFeedback.playerLeds;
      if (dsFeedback.muteLed !== undefined) ev.muteLed = dsFeedback.muteLed;
      if (dsFeedback.leftTrigger) ev.leftTrigger = dsFeedback.leftTrigger;
      if (dsFeedback.rightTrigger) ev.rightTrigger = dsFeedback.rightTrigger;
      this.emit('dualsense-feedback', ev);
      if (dsFeedback.rumble) {
        this.emit('rumble', dsFeedback.rumble);
      }
      return;
    }
    const rumble = parseHidRumbleReport(data);
    if (rumble) {
      this.emit('rumble', rumble);
    }
  }

  _sendHidFullReport(slot = 0) {
    const entry = this._getOrCreateHidSlot(slot);
    if (!entry.open) return;
    const hidFromRemote = encodeMessage(CHIDMessageFromRemote, {
      reports: {
        device_reports: [
          {
            device: entry.deviceId,
            reports: [{ full_report: entry.lastBuf.subarray(0, entry.reportLen) }],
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
      this._stats.framesDropped += 1;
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
        this._stats.framesDropped += 1;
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
        this._stats.framesDropped += 1;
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

      this._stats.latestFrameId = frameId;
      this._stats.framesDisplayed += 1;
      this._stats.serverBytesWindow += frameBuf.length;
      if (this._stats.recentFrames.length < 24) {
        const ts16 = getStreamTimestamp1616();
        this._stats.recentFrames.push({
          frame_id: frameId,
          result: EStreamFrameResult.k_EStreamFrameResultDisplayed,
          ping_time: this._stats.rttMs || 0,
          server_bitrate: this._stats.serverBitrateKbps || 0,
          client_bitrate: this._stats.clientBitrateKbps || 0,
          link_bandwidth: this._stats.linkBandwidthKbps || this.maxBitrateKbps || 35000,
          packet_loss: this._stats.packetLossPct || 0,
          frame_size: frameBuf.length,
          events: [
            { event_id: EStreamFrameEvent.k_EStreamFrameEventRecv, timestamp: ts16 },
            { event_id: EStreamFrameEvent.k_EStreamFrameEventComplete, timestamp: ts16 },
          ],
        });
      }

      this.emit('video', {
        frameId,
        timestamp,
        isKeyFrame: completedKey,
        codec: this.videoConfig?.codec ?? EStreamVideoCodec.k_EStreamVideoCodecH264,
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
    cmClient = null,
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
    steamId,
    cmClient,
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

  let transport = sessionOpts.transport ?? null;
  if (!transport && connInfo.transport === EStreamTransport.k_EStreamTransportSDR && cmClient) {
    const sdrConfigJson = await fetchSdrConfig();
    transport = new GnsSdrTransport({
      certBase64: connInfo.cert || '',
      sdrConfigJson,
      cmClient,
      steamId: steamId || host?.steamId,
      clientId,
      streamSessionKey: connInfo.sessionKey,
    });
  }

  const session = new SteamSession({
    host: connInfo.hostAddress,
    port: connInfo.streamPort,
    sessionKey: connInfo.sessionKey,
    steamId,
    transport,
    width,
    height,
    framerate,
    ...sessionOpts,
  });

  await session.connect();
  return session;
}
