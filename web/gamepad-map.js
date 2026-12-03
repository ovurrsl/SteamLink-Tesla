// Gamepad API -> standart 19 tuşlu düğme dizisi + kompakt 18 baytlık ikili kodlayıcı.
// mapping === 'standard' masaüstü Chrome.
// mapping boşsa Tesla / Linux ham düzeni (Chromium DualSense ve XInput eşlemesi).

export const GAMEPAD_BINARY_MAGIC = 0x47; // 'G'
export const GAMEPAD_BINARY_VERSION = 1;
export const GAMEPAD_BINARY_BYTE_LENGTH = 18;
export const GAMEPAD_BUTTON_COUNT = 19; // 0..15 standart, 16 PS/Guide, 17 Touchpad, 18 Mute

const KIND_TO_ID = {
  generic: 0,
  'xbox-360': 1,
  'xbox-one': 2,
  'xbox-series': 3,
  ds4: 4,
  dualsense: 5,
  'dualsense-edge': 6,
};
const ID_TO_KIND = ['generic', 'xbox-360', 'xbox-one', 'xbox-series', 'ds4', 'dualsense', 'dualsense-edge'];

const DUALSENSE_VID_PID_RE = /(?:vendor:\s*0?54c\b.*product:\s*0?(?:ce6|df2)\b)|(?:\b0?54c[-:_]0?(?:ce6|df2)\b)/i;
const DUALSENSE_EDGE_VID_PID_RE = /(?:vendor:\s*0?54c\b.*product:\s*0?df2\b)|(?:\b0?54c[-:_]0?df2\b)/i;
const DUALSENSE_NAME_RE = /dualsense|playstation\s*5|\bps5\b/i;
const DUALSENSE_EDGE_NAME_RE = /dualsense\s+edge/i;
const OTHER_VENDOR_RE = /(?:vendor:\s*(?!0?54c\b)[0-9a-f]{4})|(?:^(?!0?54c\b)[0-9a-f]{4}[-:_][0-9a-f]{4})/i;
const DS4_VID_PID_RE = /(?:vendor:\s*0?54c\b.*product:\s*0?(?:5c4|9cc)\b)|(?:\b0?54c[-:_]0?(?:5c4|9cc)\b)/i;
const DS4_NAME_RE = /dualshock|playstation\s*4|\bps4\b/i;
const NON_SONY_NAME_RE = /xbox|x-box|xinput|nintendo|switch|pro controller|8bitdo|stadia|luna/i;

export function extractVidPid(id = '') {
  const s = String(id || '').toLowerCase();
  let m = /vendor:\s*([0-9a-f]{3,4})\b.*product:\s*([0-9a-f]{3,4})\b/i.exec(s);
  if (m) {
    return {
      vendorId: m[1].padStart(4, '0'),
      productId: m[2].padStart(4, '0'),
    };
  }
  m = /\b([0-9a-f]{4})[-:_]([0-9a-f]{4})\b/i.exec(s);
  if (m) {
    return {
      vendorId: m[1].toLowerCase(),
      productId: m[2].toLowerCase(),
    };
  }
  return null;
}

export function isDualSenseEdge(id = '') {
  const s = String(id || '').toLowerCase();
  if (DUALSENSE_EDGE_VID_PID_RE.test(s) || DUALSENSE_EDGE_NAME_RE.test(s)) return true;
  return !OTHER_VENDOR_RE.test(s) && /\b0?df2\b/i.test(s);
}

export function detectControllerKind(id = '') {
  const s = String(id || '').toLowerCase();
  if (
    DUALSENSE_VID_PID_RE.test(s)
    || DUALSENSE_NAME_RE.test(s)
    || (!OTHER_VENDOR_RE.test(s) && /\b0?(?:ce6|df2)\b/i.test(s))
  ) {
    return 'dualsense';
  }
  if (
    DS4_VID_PID_RE.test(s)
    || DS4_NAME_RE.test(s)
    || (!OTHER_VENDOR_RE.test(s) && /\b0?(?:5c4|9cc)\b/i.test(s))
    || (!OTHER_VENDOR_RE.test(s) && !NON_SONY_NAME_RE.test(s) && /\bwireless controller\b/i.test(s))
  ) {
    return 'ds4';
  }
  if (/xbox series|0b12|0b13|series x|series s/.test(s)) return 'xbox-series';
  if (/xbox one|02ea|02d1|02ff|02fd|0b20/.test(s)) return 'xbox-one';
  if (/xbox|x-box|xinput|045e|hid-compliant game controller|tesla virtual gamepad/.test(s)) return 'xbox-360';
  return 'generic';
}

export function detectDetailedControllerKind(id = '') {
  const base = detectControllerKind(id);
  if (base === 'dualsense' && isDualSenseEdge(id)) return 'dualsense-edge';
  return base;
}

export function isTeslaVirtualGamepad(id = '') {
  return /tesla\s+virtual\s+gamepad/i.test(String(id || ''));
}

function buttonValue(buttons, index) {
  const item = buttons?.[index];
  if (typeof item === 'number') return clamp01(item);
  if (typeof item === 'boolean') return item ? 1 : 0;
  if (item && typeof item === 'object') {
    const value = Number(item.value);
    if (Number.isFinite(value)) return clamp01(value);
    return item.pressed ? 1 : 0;
  }
  return 0;
}

function axisValue(axes, index, fallback = 0) {
  const value = Number(axes?.[index]);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(-1, Math.min(1, value));
}

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function triggerFromAxis(value) {
  return clamp01((value + 1) / 2);
}

function hatButtons(axes, xIndex, yIndex) {
  const x = axisValue(axes, xIndex, 0);
  const y = axisValue(axes, yIndex, 0);
  return {
    up: y < -0.5 ? 1 : 0,
    down: y > 0.5 ? 1 : 0,
    left: x < -0.5 ? 1 : 0,
    right: x > 0.5 ? 1 : 0,
  };
}

function blankButtons() {
  return Array(GAMEPAD_BUTTON_COUNT).fill(0);
}

function maybeSwapTeslaAbxy(buttons, pad) {
  if (!isTeslaVirtualGamepad(pad?.id)) return;
  const b0 = buttons[0];
  const b1 = buttons[1];
  const b2 = buttons[2];
  const b3 = buttons[3];
  buttons[0] = b1;
  buttons[1] = b0;
  buttons[2] = b3;
  buttons[3] = b2;
}

function fromStandard(pad, kind) {
  const buttons = blankButtons();
  const count = Math.min(GAMEPAD_BUTTON_COUNT, pad.buttons?.length || 0);
  for (let i = 0; i < count; i += 1) buttons[i] = buttonValue(pad.buttons, i);
  maybeSwapTeslaAbxy(buttons, pad);
  const lx = axisValue(pad.axes, 0);
  const ly = axisValue(pad.axes, 1);
  const rx = axisValue(pad.axes, 2);
  const ry = axisValue(pad.axes, 3);
  let lt = buttons[6];
  let rt = buttons[7];
  // Bazı Tesla / Linux ham sürücüleri standard dese de tetikleri eksen 3/4'te (8 eksenli dizide) bırakır.
  if ((kind === 'dualsense' || kind === 'ds4') && lt < 0.02 && rt < 0.02 && (pad.axes?.length || 0) >= 8) {
    const altLt = triggerFromAxis(axisValue(pad.axes, 3, -1));
    const altRt = triggerFromAxis(axisValue(pad.axes, 4, -1));
    if (altLt > 0.04 || altRt > 0.04) {
      lt = altLt;
      rt = altRt;
      buttons[6] = lt;
      buttons[7] = rt;
    }
  }
  return finish(kind, 'standard', buttons, [lx, ly, rx, ry], lt, rt, pad);
}

function fromPlayStationRaw(pad, kind) {
  const buttons = blankButtons();
  buttons[0] = buttonValue(pad.buttons, 1);
  buttons[1] = buttonValue(pad.buttons, 2);
  buttons[2] = buttonValue(pad.buttons, 0);
  buttons[3] = buttonValue(pad.buttons, 3);
  buttons[4] = buttonValue(pad.buttons, 4);
  buttons[5] = buttonValue(pad.buttons, 5);
  const lt = triggerFromAxis(axisValue(pad.axes, 3, -1));
  const rt = triggerFromAxis(axisValue(pad.axes, 4, -1));
  buttons[6] = lt;
  buttons[7] = rt;
  buttons[8] = buttonValue(pad.buttons, 8);
  buttons[9] = buttonValue(pad.buttons, 9);
  buttons[10] = buttonValue(pad.buttons, 10);
  buttons[11] = buttonValue(pad.buttons, 11);
  const hat = hatButtons(pad.axes, 6, 7);
  buttons[12] = hat.up;
  buttons[13] = hat.down;
  buttons[14] = hat.left;
  buttons[15] = hat.right;
  buttons[16] = buttonValue(pad.buttons, 12);
  buttons[17] = buttonValue(pad.buttons, 13);
  buttons[18] = buttonValue(pad.buttons, 14);
  const axes = [
    axisValue(pad.axes, 0),
    axisValue(pad.axes, 1),
    axisValue(pad.axes, 2),
    axisValue(pad.axes, 5),
  ];
  return finish(kind, 'tesla-playstation', buttons, axes, lt, rt, pad);
}

function fromXInputRaw(pad, kind) {
  const buttons = blankButtons();
  buttons[0] = buttonValue(pad.buttons, 0);
  buttons[1] = buttonValue(pad.buttons, 1);
  buttons[2] = buttonValue(pad.buttons, 2);
  buttons[3] = buttonValue(pad.buttons, 3);
  maybeSwapTeslaAbxy(buttons, pad);
  buttons[4] = buttonValue(pad.buttons, 4);
  buttons[5] = buttonValue(pad.buttons, 5);
  const lt = triggerFromAxis(axisValue(pad.axes, 2, -1));
  const rt = triggerFromAxis(axisValue(pad.axes, 5, -1));
  buttons[6] = lt;
  buttons[7] = rt;
  buttons[8] = buttonValue(pad.buttons, 6);
  buttons[9] = buttonValue(pad.buttons, 7);
  buttons[10] = buttonValue(pad.buttons, 9);
  buttons[11] = buttonValue(pad.buttons, 10);
  const hat = hatButtons(pad.axes, 6, 7);
  buttons[12] = hat.up;
  buttons[13] = hat.down;
  buttons[14] = hat.left;
  buttons[15] = hat.right;
  buttons[16] = buttonValue(pad.buttons, 8);
  const axes = [
    axisValue(pad.axes, 0),
    axisValue(pad.axes, 1),
    axisValue(pad.axes, 3),
    axisValue(pad.axes, 4),
  ];
  return finish(kind, 'xinput-raw', buttons, axes, lt, rt, pad);
}

function buildDeviceKey(pad, slot, controllerKind) {
  if (pad?.deviceKey) return String(pad.deviceKey);
  const vp = extractVidPid(pad?.id);
  if (vp) return `gamepad:${vp.vendorId}:${vp.productId}:${slot}`;
  return `gamepad:${controllerKind}:${slot}`;
}

function finish(kind, mapping, buttons, stickAxes, lt, rt, pad) {
  const slot = Number.isInteger(pad?.index) ? Math.max(0, Math.min(3, pad.index)) : 0;
  const isEdge = Boolean(pad?.isEdge ?? (kind === 'dualsense' && isDualSenseEdge(pad?.id)));
  const controllerKind = pad?.controllerKind || (isEdge ? 'dualsense-edge' : kind);
  const extraButtons = (Number(pad?.extraButtons) || 0) & 0x0f;
  const gyro = Array.isArray(pad?.gyro) ? pad.gyro.slice(0, 3).map(Number) : null;
  const accel = Array.isArray(pad?.accel) ? pad.accel.slice(0, 3).map(Number) : null;
  const touch = Array.isArray(pad?.touch) ? pad.touch : null;
  const imu = pad?.imu || (gyro || accel ? {
    gyro: gyro || [0, 0, 0],
    accel: accel || [0, 0, 0],
    timestampUs: Number(pad?.timestampUs) || 0,
  } : undefined);
  const touchpad = pad?.touchpad || (touch ? { fingers: touch } : undefined);

  const out = {
    source: pad?.source || 'gamepad',
    kind,
    controllerKind,
    isEdge,
    deviceKey: buildDeviceKey(pad, slot, controllerKind),
    mapping,
    slot,
    buttons,
    extraButtons,
    axes: [stickAxes[0], stickAxes[1], stickAxes[2], stickAxes[3], lt, rt],
    triggers: [lt, rt],
    gyro,
    accel,
    touch,
  };
  if (imu) out.imu = imu;
  if (touchpad) out.touchpad = touchpad;
  if (pad?.battery) out.battery = pad.battery;
  if (Number.isInteger(pad?.seq)) out.seq = pad.seq & 0xff;
  return out;
}

export function normalizeGamepad(pad) {
  if (!pad) {
    return finish('generic', 'empty', blankButtons(), [0, 0, 0, 0], 0, 0, {});
  }
  const kind = pad.kind || detectControllerKind(pad.id);
  const mapping = pad.mapping || '';
  if (mapping === 'standard') return fromStandard(pad, kind);
  if (kind === 'dualsense' || kind === 'ds4') return fromPlayStationRaw(pad, kind);
  return fromXInputRaw(pad, kind === 'generic' ? 'xbox-360' : kind);
}

/**
 * Compact 18-byte binary gamepad frame for low-overhead WebRTC DataChannel transmission:
 * [0] magic = 0x47 ('G')
 * [1] meta  = ((version & 0x03) << 6) | ((kindId & 0x0f) << 2) | (slot & 0x03)
 * [2..5]  uint32LE W3C button bitmask: bits 0..18 (18=Mute), bits 19..22 (Edge extraButtons)
 * [6..17] 6 x int16LE: lx, ly, rx, ry (-32767..32767), lt, rt (0..32767)
 */
export function encodeGamepadBinary(state) {
  const buf = new ArrayBuffer(GAMEPAD_BINARY_BYTE_LENGTH);
  const view = new DataView(buf);
  const kindKey = state?.controllerKind || state?.kind;
  const kindId = KIND_TO_ID[kindKey] ?? KIND_TO_ID[state?.kind] ?? 0;
  const slot = Math.max(0, Math.min(3, Number(state?.slot) || 0));
  view.setUint8(0, GAMEPAD_BINARY_MAGIC);
  view.setUint8(1, ((GAMEPAD_BINARY_VERSION & 0x03) << 6) | ((kindId & 0x0f) << 2) | (slot & 0x03));

  const btns = state?.buttons || [];
  let mask = 0;
  const len = Math.min(GAMEPAD_BUTTON_COUNT, btns.length);
  for (let i = 0; i < len; i += 1) {
    if (Number(btns[i]) > 0.5) mask |= (1 << i);
  }
  const extra = (Number(state?.extraButtons) || 0) & 0x0f;
  if (extra) mask |= (extra << 19);
  view.setUint32(2, mask >>> 0, true);

  const clampI16 = (v) => Math.max(-32767, Math.min(32767, Math.round((Number(v) || 0) * 32767)));
  const clampU15 = (v) => Math.max(0, Math.min(32767, Math.round((Number(v) || 0) * 32767)));
  const axes = state?.axes || [];
  view.setInt16(6, clampI16(axes[0]), true);
  view.setInt16(8, clampI16(axes[1]), true);
  view.setInt16(10, clampI16(axes[2]), true);
  view.setInt16(12, clampI16(axes[3]), true);
  view.setInt16(14, clampU15(btns[6] ?? state?.triggers?.[0] ?? axes[4]), true);
  view.setInt16(16, clampU15(btns[7] ?? state?.triggers?.[1] ?? axes[5]), true);
  return new Uint8Array(buf);
}

export function decodeGamepadBinary(raw) {
  let u8;
  if (raw instanceof Uint8Array) u8 = raw;
  else if (raw instanceof ArrayBuffer) u8 = new Uint8Array(raw);
  else if (ArrayBuffer.isView(raw)) u8 = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  else return null;

  if (u8.byteLength < GAMEPAD_BINARY_BYTE_LENGTH || u8[0] !== GAMEPAD_BINARY_MAGIC) {
    return null;
  }
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const meta = view.getUint8(1);
  const version = (meta >> 6) & 0x03;
  if (version !== GAMEPAD_BINARY_VERSION) return null;
  const rawKind = ID_TO_KIND[(meta >> 2) & 0x0f] || 'generic';
  const isEdge = rawKind === 'dualsense-edge';
  const kind = isEdge ? 'dualsense' : rawKind;
  const slot = meta & 0x03;
  const mask = view.getUint32(2, true);

  const buttons = new Array(GAMEPAD_BUTTON_COUNT).fill(0);
  for (let i = 0; i < GAMEPAD_BUTTON_COUNT; i += 1) {
    if ((mask & (1 << i)) !== 0) buttons[i] = 1;
  }
  const lt = Math.max(0, view.getInt16(14, true) / 32767);
  const rt = Math.max(0, view.getInt16(16, true) / 32767);
  buttons[6] = lt;
  buttons[7] = rt;

  const extraButtons = (mask >>> 19) & 0x0f;
  const lx = view.getInt16(6, true) / 32767;
  const ly = view.getInt16(8, true) / 32767;
  const rx = view.getInt16(10, true) / 32767;
  const ry = view.getInt16(12, true) / 32767;
  return {
    kind,
    controllerKind: rawKind,
    isEdge,
    slot,
    buttons,
    extraButtons,
    axes: [lx, ly, rx, ry, lt, rt],
    triggers: [lt, rt],
  };
}

export function encodeGamepadJson(state) {
  const buttons = Array.isArray(state?.buttons) ? state.buttons : blankButtons();
  const axes = Array.isArray(state?.axes) ? state.axes : [0, 0, 0, 0];
  const lt = Number(buttons[6] ?? state?.triggers?.[0] ?? axes[4] ?? 0);
  const rt = Number(buttons[7] ?? state?.triggers?.[1] ?? axes[5] ?? 0);
  const msg = {
    t: 'gp',
    i: Math.max(0, Math.min(3, Number(state?.slot) || 0)),
    k: state?.kind || 'generic',
    ck: state?.controllerKind || state?.kind || 'generic',
    b: buttons,
    eb: (Number(state?.extraButtons) || 0) & 0x0f,
    a: [axes[0] || 0, axes[1] || 0, axes[2] || 0, axes[3] || 0],
    triggers: [lt, rt],
  };
  if (state?.imu) {
    msg.imu = state.imu;
    msg.gyro = state.imu.gyro;
    msg.accel = state.imu.accel;
  } else {
    if (state?.gyro) msg.gyro = state.gyro;
    if (state?.accel) msg.accel = state.accel;
  }
  if (state?.touchpad) {
    msg.touchpad = state.touchpad;
    msg.touch = state.touchpad.fingers;
  } else if (state?.touch) {
    msg.touch = state.touch;
  }
  if (state?.battery) msg.battery = state.battery;
  if (Number.isInteger(state?.seq)) msg.seq = state.seq & 0xff;
  return msg;
}

export function encodeGamepadPayload(state, { forceJson = false } = {}) {
  const hasRich = Boolean(
    forceJson
    || state?.imu
    || state?.gyro
    || state?.accel
    || state?.touchpad
    || state?.touch
    || state?.battery,
  );
  return hasRich ? encodeGamepadJson(state) : encodeGamepadBinary(state);
}

export function supportsGamepadRumble(pad) {
  return Boolean(
    pad?.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function'
    || (pad?.hapticActuators?.[0] && typeof pad.hapticActuators[0].pulse === 'function'),
  );
}

export async function playGamepadRumble(
  pad,
  { strong = 0, weak = 0, durationMs = 200, startDelay = 0 } = {},
) {
  if (!pad) return false;
  const s = clamp01(strong);
  const w = clamp01(weak);
  const duration = Math.max(0, Math.min(5000, Math.round(Number(durationMs) || 200)));
  const delay = Math.max(0, Math.round(Number(startDelay) || 0));

  try {
    if (pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
      if (s === 0 && w === 0 && typeof pad.vibrationActuator.reset === 'function') {
        await pad.vibrationActuator.reset();
        return true;
      }
      await pad.vibrationActuator.playEffect('dual-rumble', {
        startDelay: delay,
        duration,
        weakMagnitude: w,
        strongMagnitude: s,
      });
      return true;
    }
    if (pad.hapticActuators?.[0] && typeof pad.hapticActuators[0].pulse === 'function') {
      await pad.hapticActuators[0].pulse(Math.max(s, w), duration);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function gamepadMatchesHidDevice(pad, hidDevice) {
  if (!pad || !hidDevice) return false;
  const vp = extractVidPid(pad.id);
  const hidVid = Number(hidDevice.vendorId);
  const hidPid = Number(hidDevice.productId);
  if (vp && Number.isFinite(hidVid) && Number.isFinite(hidPid)) {
    return parseInt(vp.vendorId, 16) === hidVid && parseInt(vp.productId, 16) === hidPid;
  }
  const padKind = detectControllerKind(pad.id);
  if (hidVid === 0x054c && (hidPid === 0x0ce6 || hidPid === 0x0df2)) {
    if (padKind !== 'dualsense') return false;
    if (hidPid === 0x0df2 && isDualSenseEdge(pad.id)) return true;
    if (hidPid === 0x0ce6 && !isDualSenseEdge(pad.id)) return true;
    return true;
  }
  return false;
}

const AUXILIARY_SUBDEVICE_RE = /\bmotion\s*sensors?\b|\btouchpad\b|\baccelerometer\b|\bgyroscope\b|\bimc\s*sensor\b/i;

export function isAuxiliaryGamepadSubdevice(pad) {
  if (!pad || typeof pad !== 'object') return false;
  const id = String(pad.id || '');
  if (AUXILIARY_SUBDEVICE_RE.test(id)) return true;
  if (
    Array.isArray(pad.buttons)
    && pad.mapping !== 'standard'
    && pad.buttons.length < 8
    && Array.isArray(pad.axes)
    && pad.axes.length > 0
  ) {
    return true;
  }
  return false;
}

export function filterGamepadApiPads(gamepads, activeHidDevices) {
  const pads = Array.from(gamepads || []).filter((p) => Boolean(p) && !isAuxiliaryGamepadSubdevice(p));
  const hidList = Array.from(activeHidDevices || []).filter(Boolean);
  if (hidList.length === 0) return pads;

  const remainingHid = hidList.slice();
  const kept = [];
  for (const pad of pads) {
    const matchIdx = remainingHid.findIndex((dev) => gamepadMatchesHidDevice(pad, dev));
    if (matchIdx !== -1) {
      remainingHid.splice(matchIdx, 1);
      continue;
    }
    kept.push(pad);
  }
  return kept;
}

export function hintFaces(kind) {
  if (kind === 'dualsense' || kind === 'dualsense-edge' || kind === 'ds4') {
    return [
      { id: 'cross', text: '✕', label: 'Seç' },
      { id: 'square', text: '□', label: 'Ayarlar' },
      { id: 'triangle', text: '△', label: 'Yenile' },
      { id: 'circle', text: '○', label: 'Geri' },
    ];
  }
  return [
    { id: 'a', text: 'A', label: 'Seç' },
    { id: 'x', text: 'X', label: 'Ayarlar' },
    { id: 'y', text: 'Y', label: 'Yenile' },
    { id: 'b', text: 'B', label: 'Geri' },
  ];
}

export function controllerLabel(kind, id = '') {
  if (kind === 'dualsense-edge' || (kind === 'dualsense' && isDualSenseEdge(id))) {
    return 'DualSense Edge';
  }
  switch (kind) {
    case 'dualsense': return 'DualSense';
    case 'ds4': return 'DualShock 4';
    case 'xbox-one': return 'Xbox One';
    case 'xbox-series': return 'Xbox Series';
    case 'xbox-360': return 'Xbox 360';
    default: return 'Oyun kolu';
  }
}
