import { filterGamepadApiPads, gamepadMatchesHidDevice } from './gamepad-map.js';

export const SONY_VENDOR_ID = 0x054c;
export const DUALSENSE_PRODUCT_ID = 0x0ce6;
export const DUALSENSE_EDGE_PRODUCT_ID = 0x0df2;

export const DUALSENSE_HID_FILTERS = [
  { vendorId: SONY_VENDOR_ID, productId: DUALSENSE_PRODUCT_ID },
  { vendorId: SONY_VENDOR_ID, productId: DUALSENSE_EDGE_PRODUCT_ID },
];

export const DUALSENSE_TOUCHPAD_WIDTH = 1920;
export const DUALSENSE_TOUCHPAD_HEIGHT = 1080;

export const DUALSENSE_TRIGGER_MODES = {
  RESET: 0x00,
  CONTINUOUS: 0x01,
  SECTION: 0x02,
  OFF: 0x05,
  VIBRATION: 0x06,
  MULTI_ZONE: 0x21,
  BOW: 0x22,
  GALLOP: 0x23,
  WEAPON: 0x25,
  VIBRATION_EX: 0x26,
  MACHINE_GUN: 0x27,
};

export const DUALSENSE_PLAYER_LED_PRESETS = {
  0: 0x00,
  1: 0x04,
  2: 0x0a,
  3: 0x15,
  4: 0x1b,
  5: 0x1f,
};

export const DUALSENSE_MUTE_LED = {
  OFF: 0x00,
  ON: 0x01,
  PULSE: 0x02,
};

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function clampU8(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toDataViewAndBytes(data) {
  if (data instanceof DataView) {
    return {
      view: data,
      bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    };
  }
  if (data instanceof Uint8Array) {
    return {
      view: new DataView(data.buffer, data.byteOffset, data.byteLength),
      bytes: data,
    };
  }
  if (data instanceof ArrayBuffer) {
    const bytes = new Uint8Array(data);
    return { view: new DataView(data), bytes };
  }
  if (ArrayBuffer.isView(data)) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return { view: new DataView(data.buffer, data.byteOffset, data.byteLength), bytes };
  }
  return null;
}

function normalizeStickU8(u8) {
  if (u8 === 128) return 0;
  return u8 < 128 ? (u8 - 128) / 128 : (u8 - 128) / 127;
}

function decodeHatButtons(hatNibble) {
  // 0=N, 1=NE, 2=E, 3=SE, 4=S, 5=SW, 6=W, 7=NW, >=8=center
  return {
    up: (hatNibble === 0 || hatNibble === 1 || hatNibble === 7) ? 1 : 0,
    right: (hatNibble === 1 || hatNibble === 2 || hatNibble === 3) ? 1 : 0,
    down: (hatNibble === 3 || hatNibble === 4 || hatNibble === 5) ? 1 : 0,
    left: (hatNibble === 5 || hatNibble === 6 || hatNibble === 7) ? 1 : 0,
  };
}

function decodeTouchPoint(view, offset) {
  const contact = view.getUint8(offset);
  const active = (contact & 0x80) === 0;
  const id = contact & 0x7f;
  const b1 = view.getUint8(offset + 1);
  const b2 = view.getUint8(offset + 2);
  const b3 = view.getUint8(offset + 3);
  const x = Math.min(DUALSENSE_TOUCHPAD_WIDTH - 1, b1 | ((b2 & 0x0f) << 8));
  const y = Math.min(DUALSENSE_TOUCHPAD_HEIGHT - 1, (b2 >> 4) | (b3 << 4));
  return { active, id, x, y };
}

export function isWebHidSupported(nav = typeof navigator !== 'undefined' ? navigator : undefined) {
  return Boolean(nav && 'hid' in nav && nav.hid && typeof nav.hid.requestDevice === 'function');
}

export function isDualSenseHidDevice(device) {
  return Boolean(
    device
    && Number(device.vendorId) === SONY_VENDOR_ID
    && (Number(device.productId) === DUALSENSE_PRODUCT_ID || Number(device.productId) === DUALSENSE_EDGE_PRODUCT_ID),
  );
}

export function computeDualSenseCrc32(seedByte, reportId, data) {
  let crc = 0xffffffff;
  const step = (b) => {
    crc = CRC32_TABLE[(crc ^ (b & 0xff)) & 0xff] ^ (crc >>> 8);
  };
  if (seedByte !== null && seedByte !== undefined) step(seedByte);
  if (reportId !== null && reportId !== undefined) step(reportId);
  if (data) {
    const bytes = data instanceof Uint8Array
      ? data
      : (ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data));
    for (let i = 0; i < bytes.length; i += 1) {
      step(bytes[i]);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function detectHidTransport(device, reportId = null, byteLength = 0) {
  if (reportId === 0x31) return 'bluetooth';
  if (reportId === 0x01 && byteLength > 0 && byteLength < 63) return 'bluetooth';
  if (reportId === 0x01 && byteLength >= 63) return 'usb';

  const collections = device?.collections;
  if (Array.isArray(collections)) {
    for (const col of collections) {
      const lists = [col?.inputReports, col?.outputReports, col?.featureReports];
      for (const list of lists) {
        if (Array.isArray(list) && list.some((r) => r?.reportId === 0x31)) {
          return 'bluetooth';
        }
      }
    }
  }
  return 'usb';
}

export function parseDualSenseFeature05(raw) {
  const pair = toDataViewAndBytes(raw);
  if (!pair || pair.view.byteLength < 35) return null;
  const { view } = pair;
  const offset = view.getUint8(0) === 0x05 ? 1 : 0;
  if (view.byteLength < offset + 34) return null;
  return {
    gyroBias: [
      view.getInt16(offset + 0, true),
      view.getInt16(offset + 2, true),
      view.getInt16(offset + 4, true),
    ],
    gyroPlus: [
      view.getInt16(offset + 6, true),
      view.getInt16(offset + 10, true),
      view.getInt16(offset + 14, true),
    ],
    gyroMinus: [
      view.getInt16(offset + 8, true),
      view.getInt16(offset + 12, true),
      view.getInt16(offset + 16, true),
    ],
    gyroSpeedPlus: view.getInt16(offset + 18, true),
    gyroSpeedMinus: view.getInt16(offset + 20, true),
    accelPlus: [
      view.getInt16(offset + 22, true),
      view.getInt16(offset + 26, true),
      view.getInt16(offset + 30, true),
    ],
    accelMinus: [
      view.getInt16(offset + 24, true),
      view.getInt16(offset + 28, true),
      view.getInt16(offset + 32, true),
    ],
  };
}

export function parseDualSenseFeature09(raw) {
  const pair = toDataViewAndBytes(raw);
  if (!pair || pair.bytes.length < 16) return null;
  const { bytes } = pair;
  const offset = bytes[0] === 0x09 ? 1 : 0;
  if (bytes.length < offset + 15) return null;
  const fmt = (slice) => Array.from(slice).reverse().map((b) => b.toString(16).padStart(2, '0')).join(':');
  return {
    deviceMac: fmt(bytes.subarray(offset, offset + 6)),
    hostMac: fmt(bytes.subarray(offset + 9, offset + 15)),
  };
}

export function parseDualSenseFeature20(raw) {
  const pair = toDataViewAndBytes(raw);
  if (!pair || pair.view.byteLength < 46) return null;
  const { view, bytes } = pair;
  const offset = bytes[0] === 0x20 ? 1 : 0;
  if (bytes.length < offset + 45) return null;
  const ascii = (start, end) => String.fromCharCode(...bytes.subarray(start, end)).replace(/\0+$/, '').trim();
  return {
    buildDate: ascii(offset + 0, offset + 11),
    buildTime: ascii(offset + 11, offset + 19),
    hwVersion: view.getUint32(offset + 23, true),
    fwVersion: view.getUint32(offset + 27, true),
    updateVersion: view.getUint16(offset + 43, true),
  };
}

export function parseDualSenseInputReport(reportId, rawData, options = {}) {
  const pair = toDataViewAndBytes(rawData);
  if (!pair) return null;
  let { view, bytes } = pair;

  if (options.includesReportId && bytes.length > 0 && bytes[0] === reportId) {
    bytes = bytes.subarray(1);
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  const productId = Number(options.productId ?? DUALSENSE_PRODUCT_ID);
  const isEdge = Boolean(options.isEdge ?? (productId === DUALSENSE_EDGE_PRODUCT_ID));
  const controllerKind = isEdge ? 'dualsense-edge' : 'dualsense';
  const slot = Number.isInteger(options.slot) ? Math.max(0, Math.min(3, options.slot)) : 0;
  const deviceKey = options.deviceKey || `webhid:054c:${productId.toString(16).padStart(4, '0')}:${slot}`;

  // Bluetooth minimal simple report 0x01 (9 bytes after stripped reportId)
  if (reportId === 0x01 && view.byteLength >= 9 && view.byteLength < 63) {
    const lx = normalizeStickU8(view.getUint8(0));
    const ly = normalizeStickU8(view.getUint8(1));
    const rx = normalizeStickU8(view.getUint8(2));
    const ry = normalizeStickU8(view.getUint8(3));
    const b0 = view.getUint8(4);
    const b1 = view.getUint8(5);
    const b2 = view.getUint8(6);
    const l2 = view.getUint8(7) / 255;
    const r2 = view.getUint8(8) / 255;
    const hat = decodeHatButtons(b0 & 0x0f);
    const buttons = new Array(19).fill(0);
    buttons[0] = (b0 & 0x20) ? 1 : 0;
    buttons[1] = (b0 & 0x40) ? 1 : 0;
    buttons[2] = (b0 & 0x10) ? 1 : 0;
    buttons[3] = (b0 & 0x80) ? 1 : 0;
    buttons[4] = (b1 & 0x01) ? 1 : 0;
    buttons[5] = (b1 & 0x02) ? 1 : 0;
    buttons[6] = l2;
    buttons[7] = r2;
    buttons[8] = (b1 & 0x10) ? 1 : 0;
    buttons[9] = (b1 & 0x20) ? 1 : 0;
    buttons[10] = (b1 & 0x40) ? 1 : 0;
    buttons[11] = (b1 & 0x80) ? 1 : 0;
    buttons[12] = hat.up;
    buttons[13] = hat.down;
    buttons[14] = hat.left;
    buttons[15] = hat.right;
    buttons[16] = (b2 & 0x01) ? 1 : 0;
    buttons[17] = (b2 & 0x02) ? 1 : 0;
    return {
      source: 'webhid',
      kind: 'dualsense',
      controllerKind,
      isEdge,
      transport: 'bluetooth',
      simpleMode: true,
      deviceKey,
      slot,
      seq: 0,
      buttons,
      extraButtons: 0,
      axes: [lx, ly, rx, ry, l2, r2],
      triggers: [l2, r2],
    };
  }

  let baseOffset = 0;
  let transport = 'usb';
  if (reportId === 0x31) {
    if (view.byteLength < 77) return null;
    if (options.verifyCrc !== false) {
      const expected = view.getUint32(73, true);
      const actual = computeDualSenseCrc32(0xa1, 0x31, bytes.subarray(0, 73));
      if (expected !== actual) return null;
    }
    baseOffset = 1;
    transport = 'bluetooth';
  } else if (reportId === 0x01) {
    if (view.byteLength < 63) return null;
    baseOffset = 0;
    transport = 'usb';
  } else {
    return null;
  }

  const b = baseOffset;
  const lx = normalizeStickU8(view.getUint8(b + 0));
  const ly = normalizeStickU8(view.getUint8(b + 1));
  const rx = normalizeStickU8(view.getUint8(b + 2));
  const ry = normalizeStickU8(view.getUint8(b + 3));
  const l2 = view.getUint8(b + 4) / 255;
  const r2 = view.getUint8(b + 5) / 255;
  const seq = view.getUint8(b + 6);

  const b0 = view.getUint8(b + 7);
  const b1 = view.getUint8(b + 8);
  const b2 = view.getUint8(b + 9);
  const hat = decodeHatButtons(b0 & 0x0f);

  const buttons = new Array(19).fill(0);
  buttons[0] = (b0 & 0x20) ? 1 : 0; // Cross
  buttons[1] = (b0 & 0x40) ? 1 : 0; // Circle
  buttons[2] = (b0 & 0x10) ? 1 : 0; // Square
  buttons[3] = (b0 & 0x80) ? 1 : 0; // Triangle
  buttons[4] = (b1 & 0x01) ? 1 : 0; // L1
  buttons[5] = (b1 & 0x02) ? 1 : 0; // R1
  buttons[6] = l2;
  buttons[7] = r2;
  buttons[8] = (b1 & 0x10) ? 1 : 0; // Create
  buttons[9] = (b1 & 0x20) ? 1 : 0; // Options
  buttons[10] = (b1 & 0x40) ? 1 : 0; // L3
  buttons[11] = (b1 & 0x80) ? 1 : 0; // R3
  buttons[12] = hat.up;
  buttons[13] = hat.down;
  buttons[14] = hat.left;
  buttons[15] = hat.right;
  buttons[16] = (b2 & 0x01) ? 1 : 0; // PS
  buttons[17] = (b2 & 0x02) ? 1 : 0; // Touchpad click
  buttons[18] = (b2 & 0x04) ? 1 : 0; // Mute

  const extraButtons = (b2 >> 4) & 0x0f; // Fn1, Fn2, LeftPaddle, RightPaddle

  const packetSequence = view.getUint32(b + 11, true);
  const gyro = [
    view.getInt16(b + 15, true),
    view.getInt16(b + 17, true),
    view.getInt16(b + 19, true),
  ];
  const accel = [
    view.getInt16(b + 21, true),
    view.getInt16(b + 23, true),
    view.getInt16(b + 25, true),
  ];
  const rawTimestamp = view.getUint32(b + 27, true);
  const timestampUs = Math.round(rawTimestamp / 3);
  const sensorTemp = view.getUint8(b + 31);

  const tp0 = decodeTouchPoint(view, b + 32);
  const tp1 = decodeTouchPoint(view, b + 36);
  const touch = [tp0, tp1];

  const status0 = b + 52 < view.byteLength ? view.getUint8(b + 52) : 0x2a;
  const status1 = b + 53 < view.byteLength ? view.getUint8(b + 53) : 0;
  const rawLevel = status0 & 0x0f;
  const charging = (status0 >> 4) & 0x0f;
  const levelPct = charging === 2 ? 100 : Math.min(100, rawLevel * 10 + 5);
  const headphone = Boolean(status1 & 0x01);
  const mic = Boolean(status1 & 0x02);
  const micMuted = Boolean(status1 & 0x04);

  return {
    source: 'webhid',
    kind: 'dualsense',
    controllerKind,
    isEdge,
    transport,
    simpleMode: false,
    deviceKey,
    slot,
    seq,
    packetSequence,
    buttons,
    extraButtons,
    axes: [lx, ly, rx, ry, l2, r2],
    triggers: [l2, r2],
    imu: {
      gyro,
      accel,
      timestampUs,
      rawTimestamp,
      temp: sensorTemp,
    },
    gyro,
    accel,
    touchpad: { fingers: touch },
    touch,
    battery: {
      level: rawLevel,
      levelPct,
      charging,
      headphone,
      mic,
      micMuted,
    },
  };
}

export function buildAdaptiveTriggerEffect(spec) {
  const out = new Uint8Array(11);
  if (!spec) {
    out[0] = DUALSENSE_TRIGGER_MODES.OFF;
    return out;
  }
  if (Array.isArray(spec) || ArrayBuffer.isView(spec)) {
    const src = Array.from(spec);
    for (let i = 0; i < Math.min(11, src.length); i += 1) {
      out[i] = clampU8(src[i]);
    }
    return out;
  }

  const modeMap = {
    off: DUALSENSE_TRIGGER_MODES.OFF,
    reset: DUALSENSE_TRIGGER_MODES.RESET,
    continuous: DUALSENSE_TRIGGER_MODES.CONTINUOUS,
    section: DUALSENSE_TRIGGER_MODES.SECTION,
    weapon: DUALSENSE_TRIGGER_MODES.SECTION,
    vibration: DUALSENSE_TRIGGER_MODES.VIBRATION,
    'multi-zone': DUALSENSE_TRIGGER_MODES.MULTI_ZONE,
    bow: DUALSENSE_TRIGGER_MODES.BOW,
    gallop: DUALSENSE_TRIGGER_MODES.GALLOP,
    'weapon-ex': DUALSENSE_TRIGGER_MODES.WEAPON,
    'vibration-ex': DUALSENSE_TRIGGER_MODES.VIBRATION_EX,
    'machine-gun': DUALSENSE_TRIGGER_MODES.MACHINE_GUN,
  };
  const mode = typeof spec.mode === 'string'
    ? (modeMap[spec.mode.toLowerCase()] ?? DUALSENSE_TRIGGER_MODES.OFF)
    : clampU8(spec.mode ?? DUALSENSE_TRIGGER_MODES.OFF);
  out[0] = mode;

  if (Array.isArray(spec.params)) {
    for (let i = 0; i < Math.min(10, spec.params.length); i += 1) {
      out[1 + i] = clampU8(spec.params[i]);
    }
    return out;
  }

  if (mode === DUALSENSE_TRIGGER_MODES.CONTINUOUS) {
    out[1] = clampU8(spec.start ?? spec.startPosition ?? 0);
    out[2] = clampU8(spec.force ?? spec.strength ?? 128);
  } else if (mode === DUALSENSE_TRIGGER_MODES.SECTION) {
    out[1] = clampU8(spec.start ?? spec.startPosition ?? 0x20);
    out[2] = clampU8(spec.end ?? spec.endPosition ?? 0xa0);
    out[3] = clampU8(spec.force ?? spec.strength ?? 0xff);
  } else if (mode === DUALSENSE_TRIGGER_MODES.VIBRATION) {
    out[1] = clampU8(spec.position ?? spec.start ?? 0x10);
    out[2] = clampU8(spec.amplitude ?? spec.force ?? 0x80);
    out[3] = clampU8(spec.frequency ?? 20);
  }
  return out;
}

export function buildDualSenseOutputReport(feedback = {}, options = {}) {
  const transport = options.transport === 'bluetooth' ? 'bluetooth' : 'usb';
  const btSeq = Number(options.btSeq) || 0;
  const reportId = transport === 'bluetooth' ? 0x31 : 0x02;
  const payload = new Uint8Array(transport === 'bluetooth' ? 77 : 47);

  let c = 0;
  if (transport === 'bluetooth') {
    payload[0] = (btSeq & 0x0f) << 4;
    payload[1] = 0x10; // DS_OUTPUT_TAG
    c = 2;
  }

  let validFlag0 = 0;
  let validFlag1 = 0;
  let validFlag2 = 0;

  const hasRumble = feedback.rumble !== undefined
    || feedback.strong !== undefined
    || feedback.weak !== undefined;
  if (hasRumble) {
    const strong = feedback.rumble ? feedback.rumble.strong : feedback.strong;
    const weak = feedback.rumble ? feedback.rumble.weak : feedback.weak;
    validFlag0 |= 0x01 | 0x02; // COMPATIBLE_VIBRATION | HAPTICS_SELECT
    payload[c + 2] = Math.round(clamp01(weak) * 255);
    payload[c + 3] = Math.round(clamp01(strong) * 255);
    if (options.vibrationV2) validFlag2 |= 0x04;
  }

  if (feedback.rightTrigger !== undefined) {
    validFlag0 |= 0x04;
    const rt = buildAdaptiveTriggerEffect(feedback.rightTrigger);
    payload.set(rt, c + 10);
  }
  if (feedback.leftTrigger !== undefined) {
    validFlag0 |= 0x08;
    const lt = buildAdaptiveTriggerEffect(feedback.leftTrigger);
    payload.set(lt, c + 21);
  }

  if (feedback.muteLed !== undefined) {
    validFlag1 |= 0x01;
    if (typeof feedback.muteLed === 'string') {
      const m = feedback.muteLed.toLowerCase();
      payload[c + 8] = m === 'pulse' ? 2 : (m === 'on' || m === 'amber' ? 1 : 0);
    } else {
      payload[c + 8] = clampU8(feedback.muteLed) & 0x03;
    }
  }

  if (feedback.lightbar !== undefined) {
    validFlag1 |= 0x04;
    const lb = Array.isArray(feedback.lightbar)
      ? feedback.lightbar
      : [feedback.lightbar?.r, feedback.lightbar?.g, feedback.lightbar?.b];
    payload[c + 44] = clampU8(lb[0]);
    payload[c + 45] = clampU8(lb[1]);
    payload[c + 46] = clampU8(lb[2]);
  }

  if (feedback.playerLeds !== undefined || feedback.playerSlot !== undefined) {
    validFlag1 |= 0x10;
    const rawMask = feedback.playerLeds !== undefined
      ? Number(feedback.playerLeds)
      : (DUALSENSE_PLAYER_LED_PRESETS[Number(feedback.playerSlot)] ?? 0);
    payload[c + 43] = (rawMask & 0x1f) | (feedback.instantPlayerLeds === false ? 0 : 0x20);
  }

  if (feedback.ledBrightness !== undefined) {
    payload[c + 42] = clampU8(feedback.ledBrightness) & 0x03;
  }

  if (options.btStartupReset) {
    validFlag2 |= 0x02;
    payload[c + 41] = 0x02;
  }
  if (options.releaseLeds) {
    validFlag1 |= 0x08;
  }

  payload[c + 0] = validFlag0;
  payload[c + 1] = validFlag1;
  payload[c + 38] = validFlag2;

  if (transport === 'bluetooth') {
    const crc = computeDualSenseCrc32(0xa2, 0x31, payload.subarray(0, 73));
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    view.setUint32(73, crc, true);
  }

  return { reportId, payload, transport };
}

export class DualSenseHidManager {
  constructor(options = {}) {
    this._nav = options.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined);
    this._hid = options.hid ?? this._nav?.hid ?? null;
    this._slotStart = Number.isInteger(options.slotStart) ? Math.max(0, options.slotStart) : 0;
    this._verifyCrc = options.verifyCrc !== false;
    this._onInput = typeof options.onInput === 'function' ? options.onInput : null;
    this._onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;
    this._onDisconnect = typeof options.onDisconnect === 'function' ? options.onDisconnect : null;
    this._onError = typeof options.onError === 'function' ? options.onError : null;
    this._listeners = new Map();
    this._entries = new Map(); // deviceKey -> { device, deviceKey, slot, transport, btSeq, btUnlocked, latestState, rumbleTimer, onReport }
    this._status = this.isSupported() ? 'ready' : 'unavailable';
    this._hidDisconnectAttached = false;
    this._onHidDisconnect = (ev) => {
      const dev = ev?.device;
      if (!dev) return;
      for (const [key, entry] of this._entries.entries()) {
        if (entry.device === dev) {
          void this._teardownEntry(key, 'device_disconnected');
        }
      }
    };
  }

  isSupported() {
    if (this._hid && typeof this._hid.requestDevice === 'function') return true;
    return isWebHidSupported(this._nav);
  }

  getStatus() {
    return this._status;
  }

  isActive() {
    return this._entries.size > 0;
  }

  getDevices() {
    return [...this._entries.values()].map((e) => ({
      deviceKey: e.deviceKey,
      slot: e.slot,
      transport: e.transport,
      vendorId: e.device.vendorId,
      productId: e.device.productId,
      productName: e.device.productName || 'DualSense Wireless Controller',
      isEdge: Number(e.device.productId) === DUALSENSE_EDGE_PRODUCT_ID,
      device: e.device,
    }));
  }

  getLatestState(deviceKey = null) {
    if (deviceKey) return this._entries.get(deviceKey)?.latestState ?? null;
    const first = this._entries.values().next();
    return first.done ? null : first.value.latestState;
  }

  on(event, fn) {
    if (typeof fn !== 'function') return this;
    let set = this._listeners.get(event);
    if (!set) {
      set = new Set();
      this._listeners.set(event, set);
    }
    set.add(fn);
    return this;
  }

  off(event, fn) {
    this._listeners.get(event)?.delete(fn);
    return this;
  }

  addEventListener(event, fn) {
    return this.on(event, fn);
  }

  removeEventListener(event, fn) {
    return this.off(event, fn);
  }

  _emit(event, detail) {
    if (event === 'input' && this._onInput) this._onInput(detail);
    else if (event === 'status' && this._onStatus) this._onStatus(detail);
    else if (event === 'disconnect' && this._onDisconnect) this._onDisconnect(detail);
    else if (event === 'error' && this._onError) this._onError(detail);

    const set = this._listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(detail);
      } catch {}
    }
  }

  _setStatus(status, extra = {}) {
    this._status = status;
    this._emit('status', { status, supported: this.isSupported(), activeCount: this._entries.size, ...extra });
  }

  _nextSlot() {
    const used = new Set([...this._entries.values()].map((e) => e.slot));
    for (let s = this._slotStart; s < 4; s += 1) {
      if (!used.has(s)) return s;
    }
    return Math.min(3, this._entries.size);
  }

  _deviceKeyFor(device, slot) {
    const vid = Number(device?.vendorId || SONY_VENDOR_ID).toString(16).padStart(4, '0');
    const pid = Number(device?.productId || DUALSENSE_PRODUCT_ID).toString(16).padStart(4, '0');
    return `webhid:${vid}:${pid}:${slot}`;
  }

  _attachHidDisconnect() {
    if (this._hidDisconnectAttached || !this._hid) return;
    if (typeof this._hid.addEventListener === 'function') {
      this._hid.addEventListener('disconnect', this._onHidDisconnect);
      this._hidDisconnectAttached = true;
    }
  }

  async _openDevice(device) {
    if (!device || !isDualSenseHidDevice(device)) return null;
    for (const existing of this._entries.values()) {
      if (existing.device === device) return existing;
    }

    const slot = this._nextSlot();
    const deviceKey = this._deviceKeyFor(device, slot);
    let transport = detectHidTransport(device);

    try {
      if (!device.opened && typeof device.open === 'function') {
        await device.open();
      }
    } catch (err) {
      this._emit('error', { error: err, phase: 'open', device });
      if (this._entries.size === 0) {
        this._setStatus('disconnected', { reason: 'open_failed', error: err });
      }
      return null;
    }

    let btUnlocked = transport === 'usb';
    let calibration = null;
    let pairing = null;
    let firmware = null;

    // Bluetooth DualSense requires receiving Feature Report 0x05 to switch from 0x01 simple to 0x31 enhanced mode.
    if (typeof device.receiveFeatureReport === 'function') {
      try {
        const f05 = await device.receiveFeatureReport(0x05);
        calibration = parseDualSenseFeature05(f05);
        btUnlocked = true;
      } catch {}
      try {
        pairing = parseDualSenseFeature09(await device.receiveFeatureReport(0x09));
      } catch {}
      try {
        firmware = parseDualSenseFeature20(await device.receiveFeatureReport(0x20));
      } catch {}
    }

    const entry = {
      device,
      deviceKey,
      slot,
      transport,
      btSeq: 0,
      btUnlocked,
      btLightbarInitialized: false,
      calibration,
      pairing,
      firmware,
      latestState: null,
      rumbleTimer: null,
      onReport: null,
    };

    const onReport = (ev) => {
      const reportId = ev?.reportId;
      const data = ev?.data;
      const len = data?.byteLength ?? 0;
      const detected = detectHidTransport(device, reportId, len);
      if (detected !== entry.transport) {
        entry.transport = detected;
      }
      if (reportId === 0x01 && len > 0 && len < 63 && !entry.btUnlocked && typeof device.receiveFeatureReport === 'function') {
        entry.btUnlocked = true;
        void device.receiveFeatureReport(0x05).catch(() => {});
      }

      const snap = parseDualSenseInputReport(reportId, data, {
        productId: device.productId,
        slot: entry.slot,
        deviceKey: entry.deviceKey,
        verifyCrc: this._verifyCrc,
      });
      if (!snap) return;
      entry.latestState = snap;
      this._emit('input', snap);
    };

    entry.onReport = onReport;
    if (typeof device.addEventListener === 'function') {
      device.addEventListener('inputreport', onReport);
    }

    this._entries.set(deviceKey, entry);
    this._attachHidDisconnect();

    if (entry.transport === 'bluetooth' && typeof device.sendReport === 'function') {
      try {
        const initPkt = buildDualSenseOutputReport({}, {
          transport: 'bluetooth',
          btSeq: entry.btSeq,
          btStartupReset: true,
        });
        entry.btSeq = (entry.btSeq + 1) & 0x0f;
        entry.btLightbarInitialized = true;
        await device.sendReport(initPkt.reportId, initPkt.payload);
      } catch {}
    }

    this._setStatus('connected', { deviceKey, transport: entry.transport, slot });
    return entry;
  }

  async autoReconnect() {
    if (!this.isSupported() || typeof this._hid?.getDevices !== 'function') {
      if (!this.isSupported()) this._setStatus('unavailable', { reason: 'unsupported' });
      return [];
    }
    try {
      const devices = await this._hid.getDevices();
      const opened = [];
      for (const dev of (devices || [])) {
        if (!isDualSenseHidDevice(dev)) continue;
        const entry = await this._openDevice(dev);
        if (entry) opened.push(entry);
      }
      return opened;
    } catch (err) {
      this._emit('error', { error: err, phase: 'autoReconnect' });
      return [];
    }
  }

  async requestDevice() {
    if (!this.isSupported()) {
      this._setStatus('unavailable', { reason: 'unsupported' });
      return null;
    }
    try {
      const selected = await this._hid.requestDevice({ filters: DUALSENSE_HID_FILTERS });
      const list = Array.isArray(selected) ? selected : (selected ? [selected] : []);
      if (list.length === 0) {
        if (this._entries.size === 0) {
          this._setStatus('disconnected', { reason: 'empty_selection' });
        }
        return null;
      }
      const opened = [];
      for (const dev of list) {
        const entry = await this._openDevice(dev);
        if (entry) opened.push(entry);
      }
      return opened[0] ?? null;
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        this._setStatus('denied', { reason: name, error: err });
      } else {
        this._emit('error', { error: err, phase: 'requestDevice' });
        if (this._entries.size === 0) {
          this._setStatus('disconnected', { reason: 'request_failed', error: err });
        }
      }
      return null;
    }
  }

  async applyFeedback(feedback = {}, targetDeviceKey = null) {
    const entries = targetDeviceKey
      ? [this._entries.get(targetDeviceKey)].filter(Boolean)
      : [...this._entries.values()];
    if (entries.length === 0) return false;

    let anySent = false;
    for (const entry of entries) {
      if (typeof entry.device?.sendReport !== 'function') continue;

      if (entry.rumbleTimer) {
        clearTimeout(entry.rumbleTimer);
        entry.rumbleTimer = null;
      }

      const btStartupReset = entry.transport === 'bluetooth' && !entry.btLightbarInitialized && feedback.lightbar !== undefined;
      if (btStartupReset) entry.btLightbarInitialized = true;

      const pkt = buildDualSenseOutputReport(feedback, {
        transport: entry.transport,
        btSeq: entry.btSeq,
        btStartupReset,
        vibrationV2: Boolean(entry.firmware?.fwVersion >= 0x0224),
      });
      if (entry.transport === 'bluetooth') {
        entry.btSeq = (entry.btSeq + 1) & 0x0f;
      }

      try {
        await entry.device.sendReport(pkt.reportId, pkt.payload);
        anySent = true;
      } catch (err) {
        this._emit('error', { error: err, phase: 'sendReport', deviceKey: entry.deviceKey });
        continue;
      }

      const strong = feedback.rumble ? feedback.rumble.strong : feedback.strong;
      const weak = feedback.rumble ? feedback.rumble.weak : feedback.weak;
      const durationMs = Number(feedback.rumble?.durationMs ?? feedback.durationMs ?? 0);
      if (durationMs > 0 && ((Number(strong) || 0) > 0 || (Number(weak) || 0) > 0)) {
        entry.rumbleTimer = setTimeout(() => {
          entry.rumbleTimer = null;
          void this.applyFeedback({ rumble: { strong: 0, weak: 0 } }, entry.deviceKey);
        }, Math.min(5000, Math.max(10, durationMs)));
        if (typeof entry.rumbleTimer.unref === 'function') entry.rumbleTimer.unref();
      }
    }
    return anySent;
  }

  isGamepadSuppressed(pad) {
    if (!pad || this._entries.size === 0) return false;
    for (const entry of this._entries.values()) {
      if (gamepadMatchesHidDevice(pad, entry.device)) return true;
    }
    return false;
  }

  filterGamepads(pads) {
    const activeDevices = [...this._entries.values()].map((e) => e.device);
    return filterGamepadApiPads(pads, activeDevices);
  }

  async _teardownEntry(deviceKey, reason = 'closed') {
    const entry = this._entries.get(deviceKey);
    if (!entry) return;
    this._entries.delete(deviceKey);

    if (entry.rumbleTimer) {
      clearTimeout(entry.rumbleTimer);
      entry.rumbleTimer = null;
    }
    if (entry.onReport && typeof entry.device?.removeEventListener === 'function') {
      entry.device.removeEventListener('inputreport', entry.onReport);
    }
    if (reason === 'closed' && entry.device?.opened && typeof entry.device?.sendReport === 'function') {
      try {
        const stopPkt = buildDualSenseOutputReport(
          { rumble: { strong: 0, weak: 0 } },
          { transport: entry.transport, btSeq: entry.btSeq, releaseLeds: true },
        );
        await entry.device.sendReport(stopPkt.reportId, stopPkt.payload);
      } catch {}
    }
    if (entry.device?.opened && typeof entry.device?.close === 'function') {
      try {
        await entry.device.close();
      } catch {}
    }

    this._emit('disconnect', { deviceKey, slot: entry.slot, reason });
    if (this._entries.size === 0) {
      this._setStatus('disconnected', { reason, deviceKey });
    }
  }

  async closeDevice(deviceKey) {
    await this._teardownEntry(deviceKey, 'closed');
  }

  async destroy() {
    for (const key of [...this._entries.keys()]) {
      await this._teardownEntry(key, 'closed');
    }
    if (this._hidDisconnectAttached && typeof this._hid?.removeEventListener === 'function') {
      this._hid.removeEventListener('disconnect', this._onHidDisconnect);
      this._hidDisconnectAttached = false;
    }
  }
}
