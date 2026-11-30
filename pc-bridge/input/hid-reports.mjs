// Standart düğme dizisinden Steam RemoteHID raporu.
// 0 A/Cross, 1 B/Circle, 2 X/Square, 3 Y/Triangle,
// 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 L3, 11 R3,
// 12 Up, 13 Down, 14 Left, 15 Right, 16 Guide, 17 Touchpad.

export const CONTROLLER_PROFILES = {
  'xbox-360': {
    kind: 'xbox-360',
    vendorId: 0x045e,
    productId: 0x028e,
    manufacturer: 'Microsoft',
    product: 'Xbox 360 Controller',
    serial: 'SLT0001',
    generic: true,
    xinput: true,
    controllerType: 31,
    reportLength: 56,
  },
  'xbox-one': {
    kind: 'xbox-one',
    vendorId: 0x045e,
    productId: 0x02ea,
    manufacturer: 'Microsoft',
    product: 'Xbox One Controller',
    serial: 'SLT0002',
    generic: true,
    xinput: true,
    controllerType: 31,
    reportLength: 56,
  },
  'xbox-series': {
    kind: 'xbox-series',
    vendorId: 0x045e,
    productId: 0x0b12,
    manufacturer: 'Microsoft',
    product: 'Xbox Wireless Controller',
    serial: 'SLT0003',
    generic: true,
    xinput: true,
    controllerType: 31,
    reportLength: 56,
  },
  dualsense: {
    kind: 'dualsense',
    vendorId: 0x054c,
    productId: 0x0ce6,
    manufacturer: 'Sony Interactive Entertainment',
    product: 'DualSense Wireless Controller',
    serial: 'SLTDS01',
    generic: false,
    xinput: false,
    controllerType: 0,
    reportLength: 64,
  },
  ds4: {
    kind: 'ds4',
    vendorId: 0x054c,
    productId: 0x09cc,
    manufacturer: 'Sony Interactive Entertainment',
    product: 'DualShock 4',
    serial: 'SLTDS4',
    generic: false,
    xinput: false,
    controllerType: 0,
    reportLength: 64,
  },
  generic: null,
};

CONTROLLER_PROFILES.generic = CONTROLLER_PROFILES['xbox-360'];

export function profileForKind(kind) {
  return CONTROLLER_PROFILES[kind] || CONTROLLER_PROFILES['xbox-360'];
}

function pressed(buttons, index, threshold = 0.5) {
  return Number(buttons?.[index] || 0) > threshold;
}

function stickByte(value) {
  const n = Number(value) || 0;
  return Math.max(0, Math.min(255, Math.round((n + 1) * 127.5)));
}

function triggerByte(buttons, index) {
  return Math.max(0, Math.min(255, Math.round(Number(buttons?.[index] || 0) * 255)));
}

function dpadNibble(buttons) {
  const up = pressed(buttons, 12);
  const down = pressed(buttons, 13);
  const left = pressed(buttons, 14);
  const right = pressed(buttons, 15);
  if (up && right) return 1;
  if (right && down) return 3;
  if (down && left) return 5;
  if (left && up) return 7;
  if (up) return 0;
  if (right) return 2;
  if (down) return 4;
  if (left) return 6;
  return 8;
}

function writeStickPair(buf, axes) {
  const ax = axes || [];
  return [stickByte(ax[0]), stickByte(ax[1]), stickByte(ax[2]), stickByte(ax[3])];
}

export function packDualSenseReport(state, seq = 0) {
  const buf = Buffer.alloc(64);
  const buttons = state?.buttons || [];
  const sticks = writeStickPair(buf, state?.axes);
  buf[0] = 0x01;
  buf[1] = sticks[0];
  buf[2] = sticks[1];
  buf[3] = sticks[2];
  buf[4] = sticks[3];
  buf[5] = triggerByte(buttons, 6);
  buf[6] = triggerByte(buttons, 7);
  buf[7] = seq & 0xff;
  let b0 = dpadNibble(buttons);
  if (pressed(buttons, 2)) b0 |= 0x10;
  if (pressed(buttons, 0)) b0 |= 0x20;
  if (pressed(buttons, 1)) b0 |= 0x40;
  if (pressed(buttons, 3)) b0 |= 0x80;
  buf[8] = b0;
  let b1 = 0;
  if (pressed(buttons, 4)) b1 |= 0x01;
  if (pressed(buttons, 5)) b1 |= 0x02;
  if (pressed(buttons, 6)) b1 |= 0x04;
  if (pressed(buttons, 7)) b1 |= 0x08;
  if (pressed(buttons, 8)) b1 |= 0x10;
  if (pressed(buttons, 9)) b1 |= 0x20;
  if (pressed(buttons, 10)) b1 |= 0x40;
  if (pressed(buttons, 11)) b1 |= 0x80;
  buf[9] = b1;
  let b2 = 0;
  if (pressed(buttons, 16)) b2 |= 0x01;
  if (pressed(buttons, 17)) b2 |= 0x02;
  buf[10] = b2;
  const gyro = state?.gyro;
  if (Array.isArray(gyro)) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[0] || 0))), 16);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[1] || 0))), 18);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[2] || 0))), 20);
  }
  const accel = state?.accel;
  if (Array.isArray(accel)) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(accel[0] || 0))), 22);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(accel[1] || 0))), 24);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(accel[2] || 0))), 26);
  }
  buf[33] = 0x80;
  buf[37] = 0x80;
  const touch = state?.touch;
  if (Array.isArray(touch)) {
    writeTouch(buf, 33, touch[0]);
    writeTouch(buf, 37, touch[1]);
  }
  return buf;
}

function writeTouch(buf, offset, point) {
  if (!point || !point.active) {
    buf[offset] = 0x80;
    return;
  }
  const id = Number(point.id) & 0x7f;
  const x = Math.max(0, Math.min(1919, Math.round(Number(point.x) || 0)));
  const y = Math.max(0, Math.min(1079, Math.round(Number(point.y) || 0)));
  buf[offset] = id;
  buf[offset + 1] = x & 0xff;
  buf[offset + 2] = ((x >> 8) & 0x0f) | ((y & 0x0f) << 4);
  buf[offset + 3] = (y >> 4) & 0xff;
}

export function packDs4Report(state, seq = 0) {
  const buf = Buffer.alloc(64);
  const buttons = state?.buttons || [];
  const sticks = writeStickPair(buf, state?.axes);
  buf[0] = 0x01;
  buf[1] = sticks[0];
  buf[2] = sticks[1];
  buf[3] = sticks[2];
  buf[4] = sticks[3];
  let b0 = dpadNibble(buttons);
  if (pressed(buttons, 2)) b0 |= 0x10;
  if (pressed(buttons, 0)) b0 |= 0x20;
  if (pressed(buttons, 1)) b0 |= 0x40;
  if (pressed(buttons, 3)) b0 |= 0x80;
  buf[5] = b0;
  let b1 = 0;
  if (pressed(buttons, 4)) b1 |= 0x01;
  if (pressed(buttons, 5)) b1 |= 0x02;
  if (pressed(buttons, 6)) b1 |= 0x04;
  if (pressed(buttons, 7)) b1 |= 0x08;
  if (pressed(buttons, 8)) b1 |= 0x10;
  if (pressed(buttons, 9)) b1 |= 0x20;
  if (pressed(buttons, 10)) b1 |= 0x40;
  if (pressed(buttons, 11)) b1 |= 0x80;
  buf[6] = b1;
  let b2 = (seq & 0x3f) << 2;
  if (pressed(buttons, 16)) b2 |= 0x01;
  if (pressed(buttons, 17)) b2 |= 0x02;
  buf[7] = b2;
  buf[8] = triggerByte(buttons, 6);
  buf[9] = triggerByte(buttons, 7);
  const gyro = state?.gyro;
  if (Array.isArray(gyro)) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[0] || 0))), 13);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[1] || 0))), 15);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[2] || 0))), 17);
  }
  return buf;
}

export function packConsoleHidReport(kind, state, seq = 0) {
  if (kind === 'ds4') return packDs4Report(state, seq);
  return packDualSenseReport(state, seq);
}
