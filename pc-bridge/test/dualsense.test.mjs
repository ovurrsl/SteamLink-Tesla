import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RTCIceCandidate, RTCPeerConnection, useH264, useOPUS } from 'werift';

import {
  GAMEPAD_BINARY_BYTE_LENGTH,
  GAMEPAD_BINARY_MAGIC,
  GAMEPAD_BUTTON_COUNT,
  controllerLabel,
  detectControllerKind,
  detectDetailedControllerKind,
  encodeGamepadBinary,
  encodeGamepadJson,
  encodeGamepadPayload,
  decodeGamepadBinary,
  extractVidPid,
  filterGamepadApiPads,
  gamepadMatchesHidDevice,
  isAuxiliaryGamepadSubdevice,
  isDualSenseEdge,
  normalizeGamepad,
  playGamepadRumble,
} from '../../web/gamepad-map.js';

import {
  DUALSENSE_EDGE_PRODUCT_ID,
  DUALSENSE_PRODUCT_ID,
  DUALSENSE_TRIGGER_MODES,
  DualSenseHidManager,
  SONY_VENDOR_ID,
  buildAdaptiveTriggerEffect,
  buildDualSenseOutputReport,
  computeDualSenseCrc32,
  detectHidTransport,
  isWebHidSupported,
  parseDualSenseFeature05,
  parseDualSenseFeature09,
  parseDualSenseFeature20,
  parseDualSenseInputReport,
} from '../../web/dualsense-hid.js';

import {
  CONTROLLER_PROFILES,
  buildDualSenseFeatureReport,
  isDualSenseKind,
  packDualSenseReport,
  parseDualSenseOutputReport,
  profileForKind,
} from '../input/hid-reports.mjs';

import { SteamSession, parseHidRumbleReport } from '../steam/session.mjs';
import { createBridgeSession, dispatchInputMessage } from '../bridge.mjs';
import { CHIDMessageFromRemote, CHIDMessageToRemote, EStreamControlMessage, decodeMessage } from '../steam/proto.mjs';

function makeMockHidDevice({
  vendorId = SONY_VENDOR_ID,
  productId = DUALSENSE_PRODUCT_ID,
  productName = 'DualSense Wireless Controller',
  transport = 'usb',
  openError = null,
  featureReports = {},
} = {}) {
  const emitter = new EventEmitter();
  const sentReports = [];
  const requestedFeatures = [];
  const collections = transport === 'bluetooth'
    ? [{ inputReports: [{ reportId: 0x31 }], outputReports: [{ reportId: 0x31 }], featureReports: [{ reportId: 0x05 }] }]
    : [{ inputReports: [{ reportId: 0x01 }], outputReports: [{ reportId: 0x02 }], featureReports: [{ reportId: 0x05 }] }];

  return {
    vendorId,
    productId,
    productName,
    opened: false,
    collections,
    sentReports,
    requestedFeatures,
    async open() {
      if (openError) throw openError;
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async receiveFeatureReport(reportId) {
      requestedFeatures.push(reportId);
      const buf = featureReports[reportId];
      if (buf) return new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const built = buildDualSenseFeatureReport(reportId, 0) || Buffer.alloc(16, reportId);
      return new DataView(built.buffer, built.byteOffset, built.byteLength);
    },
    async sendReport(reportId, data) {
      sentReports.push({ reportId, data: new Uint8Array(data) });
    },
    addEventListener(type, fn) {
      emitter.on(type, fn);
    },
    removeEventListener(type, fn) {
      emitter.off(type, fn);
    },
    emitInputReport(reportId, bytes) {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      emitter.emit('inputreport', {
        device: this,
        reportId,
        data: new DataView(u8.buffer, u8.byteOffset, u8.byteLength),
      });
    },
  };
}

function makeMockHidNavigator({ devices = [], requestResult = [], requestError = null } = {}) {
  const emitter = new EventEmitter();
  return {
    hid: {
      async getDevices() {
        return devices;
      },
      async requestDevice() {
        if (requestError) throw requestError;
        return requestResult;
      },
      addEventListener(type, fn) {
        emitter.on(type, fn);
      },
      removeEventListener(type, fn) {
        emitter.off(type, fn);
      },
      emitDisconnect(device) {
        emitter.emit('disconnect', { device });
      },
    },
  };
}

function buildUsbWebHidInputPayload({
  lx = 128,
  ly = 128,
  rx = 128,
  ry = 128,
  l2 = 0,
  r2 = 0,
  seq = 1,
  b0 = 0x08,
  b1 = 0x00,
  b2 = 0x00,
  packetSeq = 42,
  gyro = [0, 0, 0],
  accel = [0, 0, 0],
  sensorTimestamp = 9000,
  temp = 35,
  tp0 = { active: false, id: 0, x: 0, y: 0 },
  tp1 = { active: false, id: 0, x: 0, y: 0 },
  status0 = 0x18,
  status1 = 0x00,
} = {}) {
  const u8 = new Uint8Array(63);
  const view = new DataView(u8.buffer);
  u8[0] = lx;
  u8[1] = ly;
  u8[2] = rx;
  u8[3] = ry;
  u8[4] = l2;
  u8[5] = r2;
  u8[6] = seq;
  u8[7] = b0;
  u8[8] = b1;
  u8[9] = b2;
  view.setUint32(11, packetSeq, true);
  view.setInt16(15, gyro[0], true);
  view.setInt16(17, gyro[1], true);
  view.setInt16(19, gyro[2], true);
  view.setInt16(21, accel[0], true);
  view.setInt16(23, accel[1], true);
  view.setInt16(25, accel[2], true);
  view.setUint32(27, sensorTimestamp, true);
  u8[31] = temp;

  const writeTp = (off, tp) => {
    if (!tp?.active) {
      u8[off] = 0x80;
      return;
    }
    u8[off] = tp.id & 0x7f;
    u8[off + 1] = tp.x & 0xff;
    u8[off + 2] = ((tp.x >> 8) & 0x0f) | ((tp.y & 0x0f) << 4);
    u8[off + 3] = (tp.y >> 4) & 0xff;
  };
  writeTp(32, tp0);
  writeTp(36, tp1);
  u8[52] = status0;
  u8[53] = status1;
  return u8;
}

// ============================================================================
// Category 1: Gamepad API DualSense Mapping (web/gamepad-map.js)
// ============================================================================

test('DualSense Category 1: VID:PID detection separates 054C:0CE6 & 054C:0DF2 from DS4 and Xbox', () => {
  assert.equal(detectControllerKind('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), 'dualsense');
  assert.equal(detectControllerKind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), 'dualsense');
  assert.equal(detectControllerKind('054c-0df2-DualSense Edge Wireless Controller'), 'dualsense');
  assert.equal(detectDetailedControllerKind('DualSense Edge Wireless Controller (Vendor: 054c Product: 0df2)'), 'dualsense-edge');
  assert.equal(isDualSenseEdge('Vendor: 054c Product: 0df2'), true);
  assert.equal(isDualSenseEdge('Vendor: 054c Product: 0ce6'), false);
  assert.equal(controllerLabel('dualsense', 'Vendor: 054c Product: 0df2'), 'DualSense Edge');
  assert.equal(controllerLabel('dualsense'), 'DualSense');

  // No DS4 collision & no Xbox Wireless Controller false DS4 match
  assert.equal(detectControllerKind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)'), 'ds4');
  assert.equal(detectControllerKind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), 'ds4');
  assert.equal(detectControllerKind('Wireless Controller'), 'ds4');
  assert.equal(detectControllerKind('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b12)'), 'xbox-series');
  assert.equal(detectControllerKind('Vendor: 045e Product: 0ce6'), 'xbox-360');

  assert.deepEqual(extractVidPid('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), {
    vendorId: '054c',
    productId: '0ce6',
  });
  assert.deepEqual(extractVidPid('054c:0df2 DualSense Edge'), {
    vendorId: '054c',
    productId: '0df2',
  });
});

test('DualSense Category 1: tolerates 17-btn MapperPs4Ps5, 18-btn MapperDualSense, 19-btn Mute, vibrationActuator & binary round-trip', async () => {
  // 17-button Linux MapperPs4Ps5 (no touchpad click at 17, no Mute at 18)
  const linux17 = normalizeGamepad({
    id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
    mapping: 'standard',
    index: 0,
    buttons: Array.from({ length: 17 }, (_, i) => ({ value: i === 16 ? 1 : 0, pressed: i === 16 })),
    axes: [0, 0, 0, 0],
  });
  assert.equal(linux17.buttons.length, GAMEPAD_BUTTON_COUNT);
  assert.equal(linux17.buttons[16], 1);
  assert.equal(linux17.buttons[17], 0);
  assert.equal(linux17.buttons[18], 0);
  assert.equal(linux17.source, 'gamepad');
  assert.equal(linux17.controllerKind, 'dualsense');
  assert.equal(linux17.deviceKey, 'gamepad:054c:0ce6:0');

  // 18-button MapperDualSense + 6-axis standard pad should NOT falsely trigger L2=0.5
  const win18 = normalizeGamepad({
    id: 'DualSense Edge Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0df2)',
    mapping: 'standard',
    index: 1,
    buttons: Array.from({ length: 18 }, (_, i) => ({
      value: i === 6 ? 0.65 : (i === 17 ? 1 : 0),
      pressed: i === 6 || i === 17,
    })),
    axes: [-0.5, 0.25, 0.1, 0, 0, 0],
  });
  assert.equal(win18.controllerKind, 'dualsense-edge');
  assert.equal(win18.isEdge, true);
  assert.equal(win18.buttons[17], 1);
  assert.ok(Math.abs(win18.triggers[0] - 0.65) < 0.001);
  assert.equal(win18.axes[4], 0.65);
  assert.equal(win18.axes[5], 0);

  // 19-button Mute + extraButtons binary encode/decode round-trip
  const btns19 = new Array(19).fill(0);
  btns19[0] = 1;
  btns19[6] = 0.5;
  btns19[7] = 0.8;
  btns19[16] = 1;
  btns19[17] = 1;
  btns19[18] = 1; // Mute
  const bin = encodeGamepadBinary({
    slot: 2,
    kind: 'dualsense',
    controllerKind: 'dualsense-edge',
    buttons: btns19,
    extraButtons: 0b1010, // Fn2 + RightPaddle
    axes: [0.5, -0.5, 0.25, -0.25],
  });
  assert.equal(bin.byteLength, GAMEPAD_BINARY_BYTE_LENGTH);
  assert.equal(bin[0], GAMEPAD_BINARY_MAGIC);
  const dec = decodeGamepadBinary(bin);
  assert.equal(dec.slot, 2);
  assert.equal(dec.kind, 'dualsense');
  assert.equal(dec.controllerKind, 'dualsense-edge');
  assert.equal(dec.isEdge, true);
  assert.equal(dec.buttons.length, 19);
  assert.equal(dec.buttons[18], 1);
  assert.equal(dec.extraButtons, 0b1010);

  const jsonPayload = encodeGamepadPayload({
    ...win18,
    imu: { gyro: [1, 2, 3], accel: [4, 5, 6], timestampUs: 1000 },
  });
  assert.equal(jsonPayload.t, 'gp');
  assert.equal(jsonPayload.ck, 'dualsense-edge');
  assert.deepEqual(encodeGamepadJson(win18).triggers, [0.65, 0]);

  // vibrationActuator playEffect dual-rumble
  const calls = [];
  const ok = await playGamepadRumble({
    vibrationActuator: {
      async playEffect(type, params) {
        calls.push({ type, params });
      },
    },
  }, { strong: 0.75, weak: 0.25, durationMs: 300 });
  assert.equal(ok, true);
  assert.equal(calls[0].type, 'dual-rumble');
  assert.equal(calls[0].params.strongMagnitude, 0.75);
  assert.equal(calls[0].params.weakMagnitude, 0.25);
  assert.equal(calls[0].params.duration, 300);
});

// ============================================================================
// Category 2: WebHID DualSense Protocol (web/dualsense-hid.js)
// ============================================================================

test('DualSense Category 2: WebHID USB 0x01 & BT 0x31 parsing, CRC32 validation, Edge paddles, touchpad & IMU', () => {
  const usbPayload = buildUsbWebHidInputPayload({
    lx: 0,
    ly: 255,
    rx: 128,
    ry: 64,
    l2: 255,
    r2: 128,
    seq: 17,
    b0: 0x01 | 0x20, // NE (Up+Right) + Cross
    b1: 0x01 | 0x10 | 0x80, // L1 + Create + R3
    b2: 0x01 | 0x02 | 0x04 | 0x50, // PS + Touchpad + Mute + Edge Fn1 (0x10) + LeftPaddle (0x40)
    packetSeq: 1234,
    gyro: [111, -222, 333],
    accel: [1000, -2000, 8192],
    sensorTimestamp: 30000, // -> 10000 us
    tp0: { active: true, id: 5, x: 1234, y: 567 },
    tp1: { active: true, id: 9, x: 1919, y: 1079 },
    status0: 0x17, // charging=1, level=7 -> 75%
    status1: 0x05, // headphone + micMuted
  });

  const usbSnap = parseDualSenseInputReport(0x01, usbPayload, { productId: DUALSENSE_EDGE_PRODUCT_ID, slot: 1 });
  assert.equal(usbSnap.source, 'webhid');
  assert.equal(usbSnap.transport, 'usb');
  assert.equal(usbSnap.controllerKind, 'dualsense-edge');
  assert.equal(usbSnap.isEdge, true);
  assert.equal(usbSnap.axes[0], -1);
  assert.equal(usbSnap.axes[1], 1);
  assert.equal(usbSnap.axes[2], 0);
  assert.equal(usbSnap.axes[4], 1);
  assert.equal(usbSnap.buttons[0], 1);
  assert.equal(usbSnap.buttons[12], 1);
  assert.equal(usbSnap.buttons[15], 1);
  assert.equal(usbSnap.buttons[4], 1);
  assert.equal(usbSnap.buttons[8], 1);
  assert.equal(usbSnap.buttons[11], 1);
  assert.equal(usbSnap.buttons[16], 1);
  assert.equal(usbSnap.buttons[17], 1);
  assert.equal(usbSnap.buttons[18], 1);
  assert.equal(usbSnap.extraButtons, 0x05);
  assert.deepEqual(usbSnap.imu.gyro, [111, -222, 333]);
  assert.deepEqual(usbSnap.imu.accel, [1000, -2000, 8192]);
  assert.equal(usbSnap.imu.timestampUs, 10000);
  assert.deepEqual(usbSnap.touchpad.fingers[0], { active: true, id: 5, x: 1234, y: 567 });
  assert.deepEqual(usbSnap.touchpad.fingers[1], { active: true, id: 9, x: 1919, y: 1079 });
  assert.equal(usbSnap.battery.level, 7);
  assert.equal(usbSnap.battery.charging, 1);
  assert.equal(usbSnap.battery.headphone, true);
  assert.equal(usbSnap.battery.mic, false);
  assert.equal(usbSnap.battery.micMuted, true);

  // Bluetooth 0x31: 1-byte BT header at [0], payload at [1..63], 0xA1 CRC32 at [73..76]
  const btPayload = new Uint8Array(77);
  btPayload[0] = 0x30;
  btPayload.set(usbPayload, 1);
  const crc = computeDualSenseCrc32(0xa1, 0x31, btPayload.subarray(0, 73));
  new DataView(btPayload.buffer).setUint32(73, crc, true);

  const btSnap = parseDualSenseInputReport(0x31, btPayload, { productId: DUALSENSE_PRODUCT_ID });
  assert.equal(btSnap.transport, 'bluetooth');
  assert.equal(btSnap.controllerKind, 'dualsense');
  assert.equal(btSnap.buttons[18], 1);
  assert.deepEqual(btSnap.touchpad.fingers[0], { active: true, id: 5, x: 1234, y: 567 });

  // Corrupt CRC32 on BT 0x31 must be discarded
  const badBt = btPayload.slice();
  badBt[73] ^= 0xff;
  assert.equal(parseDualSenseInputReport(0x31, badBt), null);
});

test('DualSense Category 2: Feature parsers (0x05/0x09/0x20), BT unlock & output feedback (USB 0x02 / BT 0x31)', async () => {
  const f05 = parseDualSenseFeature05(buildDualSenseFeatureReport(0x05));
  assert.deepEqual(f05.gyroPlus, [8192, 8192, 8192]);
  assert.equal(f05.gyroSpeedPlus, 512);

  const f09 = parseDualSenseFeature09(buildDualSenseFeatureReport(0x09, 2));
  assert.match(f09.deviceMac, /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/);

  const f20 = parseDualSenseFeature20(buildDualSenseFeatureReport(0x20));
  assert.equal(f20.fwVersion, 0x00000356);

  // Output report construction (USB 0x02 & BT 0x31)
  const rightTrig = buildAdaptiveTriggerEffect({ mode: 'weapon', start: 0x20, end: 0x80, force: 0xe0 });
  assert.equal(rightTrig[0], DUALSENSE_TRIGGER_MODES.SECTION);
  assert.equal(rightTrig[3], 0xe0);

  const usbOut = buildDualSenseOutputReport({
    rumble: { strong: 1.0, weak: 0.5 },
    lightbar: [255, 64, 16],
    playerLeds: 0x0a,
    muteLed: 'amber',
    leftTrigger: [0x01, 0x10, 0x80],
    rightTrigger: rightTrig,
  }, { transport: 'usb' });
  assert.equal(usbOut.reportId, 0x02);
  assert.equal(usbOut.payload.length, 47);
  assert.equal(usbOut.payload[0] & 0x0f, 0x0f);
  assert.equal(usbOut.payload[2], 128);
  assert.equal(usbOut.payload[3], 255);
  assert.equal(usbOut.payload[8], 1);
  assert.equal(usbOut.payload[44], 255);
  assert.equal(usbOut.payload[45], 64);
  assert.equal(usbOut.payload[46], 16);

  const btOut = buildDualSenseOutputReport({
    rumble: { strong: 0.5, weak: 0.25 },
    lightbar: [10, 20, 30],
    playerSlot: 1,
  }, { transport: 'bluetooth', btSeq: 3, btStartupReset: true });
  assert.equal(btOut.reportId, 0x31);
  assert.equal(btOut.payload.length, 77);
  assert.equal(btOut.payload[0], 0x30);
  assert.equal(btOut.payload[1], 0x10);
  assert.equal(btOut.payload[2 + 41], 0x02);
  const expectedCrc = computeDualSenseCrc32(0xa2, 0x31, btOut.payload.subarray(0, 73));
  assert.equal(new DataView(btOut.payload.buffer).getUint32(73, true), expectedCrc);

  // Manager BT autoReconnect unlocks 0x05, sends startup reset, handles simple 0x01 & applyFeedback
  const btDev = makeMockHidDevice({ transport: 'bluetooth' });
  assert.equal(detectHidTransport(btDev), 'bluetooth');
  const nav = makeMockHidNavigator({ devices: [btDev] });
  const mgr = new DualSenseHidManager({ navigator: nav });
  const inputs = [];
  mgr.on('input', (snap) => inputs.push(snap));
  await mgr.autoReconnect();
  assert.ok(btDev.requestedFeatures.includes(0x05));
  assert.equal(btDev.sentReports[0].reportId, 0x31);

  // Simple 9-byte 0x01 report
  btDev.emitInputReport(0x01, new Uint8Array([128, 128, 128, 128, 0x28, 0x00, 0x00, 255, 0]));
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].simpleMode, true);
  assert.equal(inputs[0].buttons[0], 1);

  await mgr.applyFeedback({ lightbar: [0, 128, 255], rumble: { strong: 0.4, weak: 0.2, durationMs: 25 } });
  assert.equal(btDev.sentReports.at(-1).reportId, 0x31);
  await new Promise((r) => setTimeout(r, 60));
  // Auto-stop zero rumble sent after durationMs
  const lastOut = btDev.sentReports.at(-1).data;
  assert.equal(lastOut[4], 0);
  assert.equal(lastOut[5], 0);
  await mgr.destroy();
});

// ============================================================================
// Category 3: Graceful Fallback & Deduplication
// ============================================================================

test('DualSense Category 3: graceful fallback on missing navigator.hid, NotAllowedError, open() error, disconnect & 1-to-1 deduplication', async () => {
  // 1. navigator.hid missing (Tesla Chromium)
  assert.equal(isWebHidSupported({}), false);
  const statuses1 = [];
  const noHidMgr = new DualSenseHidManager({
    navigator: {},
    onStatus: (s) => statuses1.push(s.status),
  });
  assert.equal(noHidMgr.getStatus(), 'unavailable');
  assert.equal(await noHidMgr.requestDevice(), null);
  assert.equal(statuses1.at(-1), 'unavailable');

  // 2. NotAllowedError on requestDevice()
  const errDenied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
  const deniedNav = makeMockHidNavigator({ requestError: errDenied });
  const deniedMgr = new DualSenseHidManager({ navigator: deniedNav });
  assert.equal(await deniedMgr.requestDevice(), null);
  assert.equal(deniedMgr.getStatus(), 'denied');

  // 3. Empty selection
  const emptyMgr = new DualSenseHidManager({ navigator: makeMockHidNavigator({ requestResult: [] }) });
  assert.equal(await emptyMgr.requestDevice(), null);
  assert.equal(emptyMgr.getStatus(), 'disconnected');

  // 4. open() failure
  const badDev = makeMockHidDevice({ openError: new Error('Device locked by OS') });
  const failOpenMgr = new DualSenseHidManager({ navigator: makeMockHidNavigator({ requestResult: [badDev] }) });
  assert.equal(await failOpenMgr.requestDevice(), null);
  assert.equal(failOpenMgr.getStatus(), 'disconnected');

  // 5. Deduplication & disconnect recovery
  const dsDev = makeMockHidDevice({ productId: DUALSENSE_PRODUCT_ID, transport: 'usb' });
  const nav = makeMockHidNavigator({ requestResult: [dsDev] });
  const mgr = new DualSenseHidManager({ navigator: nav });
  await mgr.requestDevice();
  assert.equal(mgr.getStatus(), 'connected');

  const padDualSense = { id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', index: 0 };
  const padXbox = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b12)', index: 1 };
  assert.equal(gamepadMatchesHidDevice(padDualSense, dsDev), true);
  assert.equal(gamepadMatchesHidDevice(padXbox, dsDev), false);
  assert.equal(mgr.isGamepadSuppressed(padDualSense), true);
  assert.equal(mgr.isGamepadSuppressed(padXbox), false);

  const filteredActive = mgr.filterGamepads([padDualSense, padXbox]);
  assert.deepEqual(filteredActive, [padXbox]);
  assert.deepEqual(filterGamepadApiPads([padDualSense, padDualSense], [dsDev]), [padDualSense]);

  // Disconnect restores Tier 1 Gamepad API immediately
  nav.hid.emitDisconnect(dsDev);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mgr.getStatus(), 'disconnected');
  assert.equal(mgr.isGamepadSuppressed(padDualSense), false);
  assert.deepEqual(mgr.filterGamepads([padDualSense, padXbox]), [padDualSense, padXbox]);

  // Linux / Tesla hid-playstation auxiliary nodes (Motion Sensors & Touchpad) must NEVER leak into gamepad slots
  const padMotion = {
    id: 'Sony Interactive Entertainment DualSense Wireless Controller Motion Sensors (Vendor: 054c Product: 0ce6)',
    index: 1,
    mapping: '',
    buttons: [],
    axes: [0.01, -0.02, 0.98, 0, 0, 0],
  };
  const padTouch = {
    id: 'Sony Interactive Entertainment DualSense Wireless Controller Touchpad (Vendor: 054c Product: 0ce6)',
    index: 2,
    mapping: '',
    buttons: [{ pressed: false, value: 0 }],
    axes: [0.4, -0.3],
  };
  const padRawLinuxDs = {
    id: 'Sony Interactive Entertainment DualSense Wireless Controller (Vendor: 054c Product: 0ce6)',
    index: 0,
    mapping: '',
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, -1, -1, 0],
  };
  assert.equal(isAuxiliaryGamepadSubdevice(padMotion), true);
  assert.equal(isAuxiliaryGamepadSubdevice(padTouch), true);
  assert.equal(isAuxiliaryGamepadSubdevice(padRawLinuxDs), false);
  assert.deepEqual(filterGamepadApiPads([padMotion, padTouch, padRawLinuxDs], []), [padRawLinuxDs]);
  await mgr.destroy();
});

// ============================================================================
// Category 4: PC-Bridge DualSense RemoteHID & Feedback Relay
// ============================================================================

test('DualSense Category 4: packDualSenseReport Mute/Edge/IMU/Touch/Battery & parseDualSenseOutputReport USB/BT', () => {
  assert.equal(isDualSenseKind('dualsense'), true);
  assert.equal(isDualSenseKind('dualsense-edge'), true);
  assert.equal(isDualSenseKind('ds4'), false);
  assert.equal(profileForKind('dualsense-edge').productId, 0x0df2);
  assert.equal(CONTROLLER_PROFILES.dualsense.productId, 0x0ce6);

  const buttons = new Array(19).fill(0);
  buttons[0] = 1; // Cross
  buttons[6] = 0.5;
  buttons[17] = 1; // Touchpad click
  buttons[18] = 1; // Mute
  const packed = packDualSenseReport({
    buttons,
    extraButtons: 0b1101, // Fn1 + LeftPaddle + RightPaddle
    axes: [0, 0, 0, 0],
    imu: { gyro: [11, -22, 33], accel: [100, -200, 8192], timestampUs: 1500 },
    touchpad: {
      fingers: [
        { active: true, id: 3, x: 960, y: 540 },
        { active: false, id: 0, x: 0, y: 0 },
      ],
    },
    battery: { level: 8, charging: 1, headphone: true, mic: true, micMuted: true },
  }, 0x5a);

  assert.equal(packed.length, 64);
  assert.equal(packed[0], 0x01);
  assert.equal(packed[7], 0x5a);
  assert.equal(packed[8] & 0x20, 0x20);
  assert.equal(packed[10] & 0x07, 0x06); // Touchpad (0x02) + Mute (0x04)
  assert.equal(packed[10] & 0xf0, 0xd0); // Edge extraButtons
  assert.equal(packed.readUInt32LE(12), 0x5a);
  assert.equal(packed.readInt16LE(16), 11);
  assert.equal(packed.readInt16LE(22), 100);
  assert.equal(packed.readUInt32LE(28), 4500); // 1500 us * 3
  assert.equal(packed[33], 3);
  assert.equal(packed[37], 0x80);
  assert.equal(packed[53], 0x18);
  assert.equal(packed[54], 0x07);

  // Parse USB 0x02 output report
  const usbOut = Buffer.alloc(48);
  usbOut[0] = 0x02;
  usbOut[1] = 0x0f; // rumble + haptics + R2 + L2
  usbOut[2] = 0x15; // muteLed + lightbar + playerLeds
  usbOut[3] = 128; // weak
  usbOut[4] = 255; // strong
  usbOut[9] = 2; // muteLed pulse
  usbOut[11] = 0x02; // rightTrigger mode
  usbOut[22] = 0x01; // leftTrigger mode
  usbOut[44] = 0x35; // playerLeds -> 0x15
  usbOut[45] = 200;
  usbOut[46] = 100;
  usbOut[47] = 50;

  const parsedUsb = parseDualSenseOutputReport(usbOut);
  assert.equal(parsedUsb.transport, 'usb');
  assert.equal(parsedUsb.rumble.strong, 1);
  assert.ok(Math.abs(parsedUsb.rumble.weak - 128 / 255) < 0.001);
  assert.equal(parsedUsb.muteLed, 2);
  assert.equal(parsedUsb.playerLeds, 0x15);
  assert.deepEqual(parsedUsb.lightbar, [200, 100, 50]);
  assert.equal(parsedUsb.rightTrigger[0], 0x02);
  assert.equal(parsedUsb.leftTrigger[0], 0x01);

  // parseHidRumbleReport delegates 0x02 / 0x31 cleanly
  assert.deepEqual(parseHidRumbleReport(usbOut), parsedUsb.rumble);

  // LED-only BT 0x31 report has no rumble
  const btLedOnly = Buffer.alloc(78);
  btLedOnly[0] = 0x31;
  btLedOnly[1] = 0x20;
  btLedOnly[2] = 0x10;
  btLedOnly[4] = 0x04; // lightbar only
  btLedOnly[47] = 10;
  btLedOnly[48] = 20;
  btLedOnly[49] = 30;
  const parsedBt = parseDualSenseOutputReport(btLedOnly);
  assert.equal(parsedBt.transport, 'bt');
  assert.equal(parsedBt.rumble, undefined);
  assert.deepEqual(parsedBt.lightbar, [10, 20, 30]);
  assert.equal(parseHidRumbleReport(btLedOnly), null);
});

test('DualSense Category 4: SteamSession seq 0..255 wrap, Feature Reports 0x05/0x09/0x20, and dualsense-feedback events', () => {
  const session = new SteamSession({
    host: '127.0.0.1',
    port: 27031,
    sessionKey: Buffer.alloc(32, 0x22),
  });

  const sentControl = [];
  session._sendControlMessage = (msgType, Type, obj) => {
    sentControl.push({ msgType, Type, obj });
    return true;
  };
  session.state = 'connected';
  session.negotiatedConfig = { enable_remote_hid: true };

  // Open virtual DualSense slot 0
  session.setControllerProfile('dualsense', 0);
  const slot0 = session._getOrCreateHidSlot(0);
  slot0.open = true;
  session._announcedSlots.add(0);

  // Feature Reports 0x05 (41B), 0x09 (20B), 0x20 (64B) must NOT truncate to 21B
  for (const [reportId, expectedLen] of [[0x05, 41], [0x09, 20], [0x20, 64]]) {
    session._handleHidToRemote({
      request_id: reportId,
      device_get_feature_report: {
        device: 1,
        report_number: Buffer.from([reportId]),
        length: expectedLen,
      },
    });
    const last = decodeMessage(CHIDMessageFromRemote, sentControl.at(-1).obj.data);
    assert.equal(last.response.request_id, reportId);
    assert.equal(last.response.data.length, expectedLen);
    assert.equal(last.response.data[0], reportId);
  }

  // Per-slot seq increments 0..255 and wraps to 0
  const seqs = [];
  for (let i = 0; i < 258; i += 1) {
    session.sendGamepadState({ slot: 0, kind: 'dualsense', buttons: [1], axes: [0, 0, 0, 0] });
    seqs.push(slot0.lastBuf[7]);
  }
  assert.equal(seqs[0], 0);
  assert.equal(seqs[255], 255);
  assert.equal(seqs[256], 0);
  assert.equal(seqs[257], 1);

  // _handleHidToRemote emits dualsense-feedback + rumble (and suppresses rumble on LED-only)
  const feedbacks = [];
  const rumbles = [];
  session.on('dualsense-feedback', (ev) => feedbacks.push(ev));
  session.on('rumble', (ev) => rumbles.push(ev));

  const usbRumble = Buffer.alloc(48);
  usbRumble[0] = 0x02;
  usbRumble[1] = 0x03;
  usbRumble[2] = 0x04;
  usbRumble[3] = 64;
  usbRumble[4] = 192;
  usbRumble[45] = 255;
  session._handleHidToRemote(decodeMessage(
    CHIDMessageToRemote,
    CHIDMessageToRemote.encode({ request_id: 1, device_write: { device: 1, data: usbRumble } }).finish(),
  ));
  assert.equal(feedbacks.length, 1);
  assert.deepEqual(feedbacks[0].lightbar, [255, 0, 0]);
  assert.equal(rumbles.length, 1);

  const ledOnly = Buffer.alloc(48);
  ledOnly[0] = 0x02;
  ledOnly[2] = 0x10;
  ledOnly[44] = 0x04;
  session._handleHidToRemote({
    request_id: 2,
    device_write: { device: 1, data: ledOnly },
  });
  assert.equal(feedbacks.length, 2);
  assert.equal(feedbacks[1].playerLeds, 0x04);
  assert.equal(rumbles.length, 1, 'LED-only DualSense report must not emit spurious rumble');
});

test('DualSense Category 4: bridge dispatchInputMessage & DataChannel dualsense-feedback relay', async () => {
  const forwarded = [];
  const mockSession = {
    sendGamepadState(s) {
      forwarded.push(s);
      return true;
    },
  };

  dispatchInputMessage({
    t: 'gp',
    i: 0,
    k: 'dualsense',
    ck: 'dualsense-edge',
    b: new Array(19).fill(0).map((_, i) => (i === 18 ? 1 : 0)),
    eb: 0x0f,
    a: [0.1, -0.2, 0.3, -0.4],
    imu: { gyro: [1, 2, 3], accel: [4, 5, 6], timestampUs: 777 },
    touchpad: { fingers: [{ active: true, id: 1, x: 100, y: 200 }, { active: false, id: 0, x: 0, y: 0 }] },
    battery: { level: 9, charging: 0, headphone: true, mic: false, micMuted: true },
  }, mockSession);

  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].controllerKind, 'dualsense-edge');
  assert.equal(forwarded[0].extraButtons, 0x0f);
  assert.equal(forwarded[0].buttons[18], 1);
  assert.equal(forwarded[0].sensorTimestamp, 777);
  assert.equal(forwarded[0].touch[0].x, 100);

  // Full WebRTC DataChannel relay of dualsense-feedback + extended binary/JSON input
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-bridge-'));
  const authFilePath = path.join(tempDir, 'auth.json');
  const mockHost = { client_id: '777123456', hostname: 'DS-PC', address: '127.0.0.1', connect_port: 27036 };
  await fs.writeFile(authFilePath, JSON.stringify({
    hosts: {
      [mockHost.client_id]: {
        clientId: '999',
        steamId: '76561198000001234',
        secretKeyHex: Buffer.alloc(32, 3).toString('hex'),
      },
    },
  }), 'utf8');

  const mockEmitterSession = new EventEmitter();
  mockEmitterSession.state = 'connected';
  mockEmitterSession.maxBitrateKbps = 15000;
  mockEmitterSession.close = () => { mockEmitterSession.emit('close', { reason: 'mock' }); };
  mockEmitterSession.requestKeyframe = () => {};
  mockEmitterSession.sendGamepadState = (s) => {
    forwarded.push(s);
    return true;
  };

  const clientPc = new RTCPeerConnection({
    iceServers: [],
    codecs: { video: [useH264()], audio: [useOPUS()] },
  });
  clientPc.addTransceiver('video', { direction: 'recvonly' });
  clientPc.addTransceiver('audio', { direction: 'recvonly' });

  const controlMsgs = [];
  const controlDc = clientPc.createDataChannel('control', { ordered: true });
  controlDc.onMessage.subscribe((raw) => {
    try {
      controlMsgs.push(JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')));
    } catch {}
  });
  const inputDc = clientPc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });

  const bridge = createBridgeSession({
    host: mockHost,
    hostName: mockHost.hostname,
    authFilePath,
    mode: 'stream',
    quality: 'fast',
    iceServers: [],
    startSteamSessionFn: async () => mockEmitterSession,
  });

  try {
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

    const startWait = Date.now();
    while ((controlDc.readyState !== 'open' || inputDc.readyState !== 'open' || bridge.steamSession !== mockEmitterSession) && Date.now() - startWait < 5000) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(controlDc.readyState, 'open');
    assert.equal(inputDc.readyState, 'open');

    // Send extended 18-byte binary packet with Mute (buttons[18]) + Edge extraButtons
    const binBtns = new Array(19).fill(0);
    binBtns[18] = 1;
    const binFrame = encodeGamepadBinary({
      slot: 1,
      kind: 'dualsense',
      controllerKind: 'dualsense-edge',
      buttons: binBtns,
      extraButtons: 0b0101,
      axes: [0, 0, 0, 0],
    });
    inputDc.send(Buffer.from(binFrame));

    mockEmitterSession.emit('dualsense-feedback', {
      rumble: { strong: 0.8, weak: 0.3, durationMs: 200 },
      lightbar: [12, 34, 56],
      playerLeds: 0x0a,
      muteLed: 1,
      leftTrigger: [0x01, 0x10, 0x80, 0, 0, 0, 0, 0, 0, 0, 0],
    });

    const fbWaitStart = Date.now();
    while (
      (!controlMsgs.some((m) => m.type === 'dualsense-feedback') || !forwarded.some((f) => f.slot === 1 && f.buttons?.[18] === 1))
      && Date.now() - fbWaitStart < 4000
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const fb = controlMsgs.find((m) => m.type === 'dualsense-feedback');
    assert.ok(fb, 'control DataChannel must receive dualsense-feedback');
    assert.deepEqual(fb.lightbar, [12, 34, 56]);
    assert.equal(fb.playerLeds, 0x0a);
    assert.equal(fb.muteLed, 1);
    assert.equal(fb.leftTrigger[0], 0x01);

    const fwdBin = forwarded.find((f) => f.slot === 1 && f.buttons?.[18] === 1);
    assert.ok(fwdBin, 'bridge must forward binary DualSense Edge Mute+extraButtons over DataChannel');
    assert.equal(fwdBin.controllerKind, 'dualsense-edge');
    assert.equal(fwdBin.extraButtons, 0b0101);
  } finally {
    try { await clientPc.close(); } catch {}
    bridge.cleanup('test_done');
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 150);
});
