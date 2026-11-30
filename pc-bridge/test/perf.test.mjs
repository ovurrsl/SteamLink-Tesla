import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { H264RtpPacketizer } from '../rtp.mjs';
import { normalizeGamepad } from '../../web/gamepad-map.js';

test('packetize and gamepad normalize stay within a local budget', () => {
  const packetizer = new H264RtpPacketizer({ mtu: 1200, fps: 60 });
  const frame = Buffer.alloc(120_000, 0x7a);
  frame[0] = 0;
  frame[1] = 0;
  frame[2] = 0;
  frame[3] = 1;
  frame[4] = 0x65;
  const start = performance.now();
  let packets = 0;
  for (let i = 0; i < 60; i += 1) packets += packetizer.packetizeFrame(frame).length;
  const packetMs = performance.now() - start;
  const pad = {
    id: 'DualSense',
    mapping: '',
    buttons: Array.from({ length: 14 }, () => ({ value: 0 })),
    axes: [0.1, 0.2, 0.3, -1, 0.4, 0.5, 0, 0],
  };
  const mapStart = performance.now();
  for (let i = 0; i < 6000; i += 1) normalizeGamepad(pad);
  const mapMs = performance.now() - mapStart;
  console.log(`[perf] 60x120KB H.264 paketleme ${packetMs.toFixed(1)} ms, 6000 gamepad normalize ${mapMs.toFixed(1)} ms`);
  assert.ok(packets > 60);
  assert.ok(packetMs < 1500);
  assert.ok(mapMs < 1500);
});
