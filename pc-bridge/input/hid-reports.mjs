// Standart düğme dizisinden Steam RemoteHID raporu.
// 0 A/Cross, 1 B/Circle, 2 X/Square, 3 Y/Triangle,
// 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 L3, 11 R3,
// 12 Up, 13 Down, 14 Left, 15 Right, 16 Guide, 17 Touchpad, 18 Mute.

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
  'dualsense-edge': {
    kind: 'dualsense-edge',
    vendorId: 0x054c,
    productId: 0x0df2,
    manufacturer: 'Sony Interactive Entertainment',
    product: 'DualSense Edge Wireless Controller',
    serial: 'SLTDS02',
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

export function isDualSenseKind(kind) {
  return kind === 'dualsense' || kind === 'dualsense-edge';
}

export function profileForKind(kind) {
  return CONTROLLER_PROFILES[kind] || CONTROLLER_PROFILES['xbox-360'];
}

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, Math.round(n * 10000) / 10000));
}

function pressed(buttons, index, threshold = 0.5) {
  const item = buttons?.[index];
  if (typeof item === 'boolean') return item;
  if (typeof item === 'object' && item !== null) {
    const val = Number(item.value);
    return Number.isFinite(val) ? val > threshold : Boolean(item.pressed);
  }
  return Number(item || 0) > threshold;
}

function stickByte(value) {
  const n = Number(value) || 0;
  return Math.max(0, Math.min(255, Math.round((n + 1) * 127.5)));
}

function triggerByte(value) {
  if (typeof value === 'object' && value !== null) {
    value = Number.isFinite(Number(value.value)) ? value.value : (value.pressed ? 1 : 0);
  }
  return Math.max(0, Math.min(255, Math.round((Number(value) || 0) * 255)));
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

function writeStickPair(axes) {
  const ax = axes || [];
  return [stickByte(ax[0]), stickByte(ax[1]), stickByte(ax[2]), stickByte(ax[3])];
}

export function packDualSenseReport(state, seq = 0) {
  const buf = Buffer.alloc(64);
  const buttons = state?.buttons || [];
  const sticks = writeStickPair(state?.axes);
  buf[0] = 0x01;
  buf[1] = sticks[0];
  buf[2] = sticks[1];
  buf[3] = sticks[2];
  buf[4] = sticks[3];
  buf[5] = triggerByte(buttons[6] ?? state?.triggers?.[0]);
  buf[6] = triggerByte(buttons[7] ?? state?.triggers?.[1]);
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
  if (pressed(buttons, 18)) b2 |= 0x04; // Mute button
  const extra = Number(state?.extraButtons) || 0;
  b2 |= (extra & 0x0f) << 4; // DualSense Edge: Fn1 (0x10), Fn2 (0x20), LeftPaddle (0x40), RightPaddle (0x80)
  buf[10] = b2;

  const pktSeq = Number(state?.packetSequence ?? state?.packetSeq ?? seq) || 0;
  buf.writeUInt32LE(pktSeq >>> 0, 12);

  const gyro = state?.gyro || state?.imu?.gyro;
  if (Array.isArray(gyro)) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[0] || 0))), 16);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[1] || 0))), 18);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(gyro[2] || 0))), 20);
  }
  const accel = state?.accel || state?.imu?.accel;
  if (Array.isArray(accel)) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(accel[0] || 0))), 22);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(accel[1] || 0))), 24);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(accel[2] || 0))), 26);
  }

  const rawTs = state?.sensorTimestamp ?? state?.imu?.rawTimestamp;
  const usTs = state?.timestampUs ?? state?.imu?.timestampUs;
  const sensorTs = Number.isFinite(Number(rawTs))
    ? (Math.round(Number(rawTs)) >>> 0)
    : (Number.isFinite(Number(usTs)) ? (Math.round(Number(usTs) * 3) >>> 0) : (((seq & 0xff) * 24000) >>> 0));
  buf.writeUInt32LE(sensorTs, 28);

  buf[33] = 0x80;
  buf[37] = 0x80;
  const touch = state?.touch || state?.touchpad?.fingers;
  if (Array.isArray(touch)) {
    writeTouch(buf, 33, touch[0]);
    writeTouch(buf, 37, touch[1]);
  }

  const bat = state?.battery;
  const batLevel = bat && Number.isFinite(Number(bat.level)) ? Math.max(0, Math.min(10, Math.round(Number(bat.level)))) : 10;
  const batCharge = bat && Number.isFinite(Number(bat.charging)) ? Math.max(0, Math.min(15, Math.round(Number(bat.charging)))) : 2;
  buf[53] = ((batCharge & 0x0f) << 4) | (batLevel & 0x0f);
  let status1 = 0;
  if (bat?.headphone) status1 |= 0x01;
  if (bat?.mic) status1 |= 0x02;
  if (bat?.micMuted) status1 |= 0x04;
  buf[54] = status1;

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
  const sticks = writeStickPair(state?.axes);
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
  buf[8] = triggerByte(buttons[6] ?? state?.triggers?.[0]);
  buf[9] = triggerByte(buttons[7] ?? state?.triggers?.[1]);
  const gyro = state?.gyro || state?.imu?.gyro;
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

/**
 * Build DualSense Feature Reports requested by Steam Input / SDL HIDAPI:
 * - 0x05: 41-byte IMU calibration report
 * - 0x09: 20-byte device/host Bluetooth MAC pairing report
 * - 0x20: 64-byte hardware/firmware version info report
 */
export function buildDualSenseFeatureReport(reportNum, slot = 0) {
  const s = Math.max(0, Math.min(3, Number(slot) || 0));
  if (reportNum === 0x05) {
    const buf = Buffer.alloc(41);
    buf[0] = 0x05;
    // Gyro biases = 0 (bytes 1..6)
    // Gyro pitch/yaw/roll plus/minus = +-8192 (bytes 7..18)
    for (let off = 7; off <= 15; off += 4) {
      buf.writeInt16LE(8192, off);
      buf.writeInt16LE(-8192, off + 2);
    }
    // Gyro speed plus/minus = 512 (bytes 19..22 -> speed_2x = 1024)
    buf.writeInt16LE(512, 19);
    buf.writeInt16LE(512, 21);
    // Accel x/y/z plus/minus = +-8192 (bytes 23..34)
    for (let off = 23; off <= 31; off += 4) {
      buf.writeInt16LE(8192, off);
      buf.writeInt16LE(-8192, off + 2);
    }
    return buf;
  }

  if (reportNum === 0x09) {
    const buf = Buffer.alloc(20);
    buf[0] = 0x09;
    // Device MAC (reversed in wire format)
    buf[1] = 0x01 + s;
    buf[2] = 0x20;
    buf[3] = 0x54;
    buf[4] = 0x4c;
    buf[5] = 0x53;
    buf[6] = 0x00;
    // Host MAC
    buf[10] = 0xaa;
    buf[11] = 0xbb;
    buf[12] = 0xcc;
    buf[13] = 0xdd;
    buf[14] = 0xee;
    buf[15] = 0xff;
    return buf;
  }

  if (reportNum === 0x20) {
    const buf = Buffer.alloc(64);
    buf[0] = 0x20;
    buf.write('Jan  1 2024', 1, 'ascii');
    buf.write('00:00:00', 12, 'ascii');
    buf.writeUInt32LE(0x00010500, 24); // hw_version
    buf.writeUInt32LE(0x00000356, 28); // fw_version (>= 0x0224)
    buf.writeUInt16LE(0x0356, 44); // update_version
    return buf;
  }

  return null;
}

/**
 * Parse incoming Steam RemoteHID DualSense output report (0x02 USB or 0x31 BT).
 */
export function parseDualSenseOutputReport(reportBuf) {
  if (!reportBuf) return null;
  const buf = Buffer.isBuffer(reportBuf)
    ? reportBuf
    : (reportBuf instanceof ArrayBuffer ? Buffer.from(reportBuf) : Buffer.from(reportBuf.buffer, reportBuf.byteOffset, reportBuf.byteLength));
  if (buf.length === 0) return null;

  let transport = null;
  let c = 0;
  if (buf[0] === 0x02 && buf.length >= 5) {
    transport = 'usb';
    c = 1;
  } else if (buf[0] === 0x31 && buf.length >= 7 && (buf[2] === 0x10 || buf.length >= 50)) {
    transport = 'bt';
    c = 3;
  } else {
    return null;
  }

  const validFlag0 = buf[c];
  const validFlag1 = buf[c + 1];
  const validFlag2 = buf.length > c + 38 ? buf[c + 38] : 0;

  const out = {
    reportId: buf[0],
    transport,
  };

  if (((validFlag0 & 0x03) !== 0 || (validFlag2 & 0x04) !== 0) && buf.length > c + 3) {
    out.rumble = {
      strong: clamp01(buf[c + 3] / 255),
      weak: clamp01(buf[c + 2] / 255),
      durationMs: 200,
    };
  }
  if ((validFlag1 & 0x01) !== 0 && buf.length > c + 8) {
    out.muteLed = buf[c + 8];
  }
  if ((validFlag0 & 0x04) !== 0 && buf.length >= c + 21) {
    out.rightTrigger = Array.from(buf.subarray(c + 10, c + 21));
  }
  if ((validFlag0 & 0x08) !== 0 && buf.length >= c + 32) {
    out.leftTrigger = Array.from(buf.subarray(c + 21, c + 32));
  }
  if ((validFlag1 & 0x10) !== 0 && buf.length > c + 43) {
    out.playerLeds = buf[c + 43] & 0x1f;
  }
  if ((validFlag1 & 0x04) !== 0 && buf.length > c + 46) {
    out.lightbar = [buf[c + 44], buf[c + 45], buf[c + 46]];
  }

  return out;
}
