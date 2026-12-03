import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MTU,
  H264_CLOCK_RATE,
  OPUS_CLOCK_RATE,
  OPUS_FRAME_SAMPLES,
  H264RtpPacketizer,
  OpusRtpPacketizer,
  rewriteH264SpsLowLatency,
  splitAnnexBNals,
} from '../rtp.mjs';

/**
 * Reassemble RFC 6184 RTP packets (Single NAL + FU-A) back into raw NAL buffers.
 */
function reassembleH264RtpPackets(packets) {
  const nals = [];
  let fuChunks = null;
  let fuNalHeader = 0;

  for (const pkt of packets) {
    const payload = Buffer.from(pkt.payload);
    assert.ok(payload.length >= 1, 'RTP payload must not be empty');
    const nalType = payload[0] & 0x1f;

    if (nalType >= 1 && nalType <= 23) {
      assert.equal(fuChunks, null, 'Received single NAL while FU-A was incomplete');
      nals.push(payload);
    } else if (nalType === 28) {
      assert.ok(payload.length >= 2, 'FU-A packet must have indicator + header');
      const fuIndicator = payload[0];
      const fuHeader = payload[1];
      const startBit = (fuHeader & 0x80) !== 0;
      const endBit = (fuHeader & 0x40) !== 0;
      const forbiddenZero = (fuHeader & 0x20) !== 0;
      assert.equal(forbiddenZero, false, 'FU header R bit must be 0');

      const origNalType = fuHeader & 0x1f;
      const reconstructedHeader = (fuIndicator & 0xe0) | origNalType;

      if (startBit) {
        assert.equal(fuChunks, null, 'Unexpected FU-A start before previous FU-A ended');
        fuNalHeader = reconstructedHeader;
        fuChunks = [Buffer.from([fuNalHeader]), payload.subarray(2)];
      } else {
        assert.ok(fuChunks !== null, 'FU-A continuation without start bit');
        assert.equal(reconstructedHeader, fuNalHeader, 'FU-A NAL header mismatch across fragments');
        fuChunks.push(payload.subarray(2));
      }

      if (endBit) {
        nals.push(Buffer.concat(fuChunks));
        fuChunks = null;
      }
    } else {
      assert.fail(`Unexpected H.264 RTP NAL type: ${nalType}`);
    }
  }

  assert.equal(fuChunks, null, 'Dangling incomplete FU-A fragment at end of stream');
  return nals;
}

test('splitAnnexBNals handles 3-byte, 4-byte, mixed start codes, raw NAL fallback, and empty input', () => {
  assert.deepEqual(splitAnnexBNals(Buffer.alloc(0)), []);

  const raw = Buffer.from([0x65, 0x88, 0x84, 0x21]);
  assert.deepEqual(splitAnnexBNals(raw), [raw]);

  const sps = Buffer.from([0x67, 0x42, 0xe0, 0x1f]);
  const pps = Buffer.from([0x68, 0xce, 0x3c, 0x80]);
  const idr = Buffer.from([0x65, 0x88, 0x00, 0x01, 0x02]);

  const annexB = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x01]),
    sps,
    Buffer.from([0x00, 0x00, 0x01]),
    pps,
    Buffer.from([0x00, 0x00, 0x00, 0x01]),
    idr,
  ]);

  const split = splitAnnexBNals(annexB);
  assert.equal(split.length, 3);
  assert.deepEqual(split[0], sps);
  assert.deepEqual(split[1], pps);
  assert.deepEqual(split[2], idr);
});

test('H264RtpPacketizer emits Single NAL packet when NAL <= MTU', () => {
  const pktizer = new H264RtpPacketizer({
    mtu: DEFAULT_MTU,
    payloadType: 96,
    ssrc: 0x12345678,
    initialSequenceNumber: 65535,
    initialTimestamp: 90000,
    fps: 60,
  });

  const nal = Buffer.alloc(DEFAULT_MTU);
  nal[0] = 0x65; // NRI=3, type=5 (IDR)
  for (let i = 1; i < nal.length; i++) nal[i] = i & 0xff;

  const packets = pktizer.packetizeNal(nal);
  assert.equal(packets.length, 1);

  const pkt = packets[0];
  assert.equal(pkt.header.version, 2);
  assert.equal(pkt.header.payloadType, 96);
  assert.equal(pkt.header.ssrc, 0x12345678);
  assert.equal(pkt.header.sequenceNumber, 65535);
  assert.equal(pkt.header.timestamp, 90000);
  assert.equal(pkt.header.marker, true);
  assert.deepEqual(Buffer.from(pkt.payload), nal);

  // Sequence number wraps cleanly from 65535 -> 0
  const next = pktizer.packetizeNal(Buffer.from([0x61, 0x01, 0x02]), { marker: false });
  assert.equal(next[0].header.sequenceNumber, 0);
  assert.equal(next[0].header.marker, false);
});

test('H264RtpPacketizer FU-A fragments large NALs and reassembles byte-for-byte', () => {
  const mtu = 1200;
  const pktizer = new H264RtpPacketizer({
    mtu,
    payloadType: 102,
    ssrc: 0xabcdef01,
    initialSequenceNumber: 100,
    initialTimestamp: 1000,
  });

  // 3500-byte IDR NAL (NRI=3, type=5 -> header 0x65)
  const nal = Buffer.alloc(3500);
  nal[0] = 0x65;
  for (let i = 1; i < nal.length; i++) {
    nal[i] = (i * 7 + 3) & 0xff;
  }

  const packets = pktizer.packetizeNal(nal);
  // Payload after 1-byte NAL header is 3499 bytes; max fragment payload = 1198 -> ceil(3499/1198) = 3 packets
  assert.equal(packets.length, 3);

  for (let i = 0; i < packets.length; i++) {
    const p = packets[i];
    const payload = Buffer.from(p.payload);
    assert.ok(payload.length <= mtu, `Packet ${i} exceeds MTU`);
    assert.equal(p.header.sequenceNumber, 100 + i);
    assert.equal(p.header.timestamp, 1000);
    assert.equal(p.header.payloadType, 102);
    assert.equal(p.header.ssrc, 0xabcdef01);
    assert.equal(p.header.marker, i === packets.length - 1);

    // FU indicator: (0x65 & 0xe0) | 28 = 0x60 | 28 = 0x7c
    assert.equal(payload[0], 0x7c);
    const fuHeader = payload[1];
    assert.equal(fuHeader & 0x1f, 5);
    assert.equal((fuHeader & 0x80) !== 0, i === 0);
    assert.equal((fuHeader & 0x40) !== 0, i === packets.length - 1);
  }

  const reassembled = reassembleH264RtpPackets(packets);
  assert.equal(reassembled.length, 1);
  assert.deepEqual(reassembled[0], nal);
});

test('H264RtpPacketizer packetizeFrame handles multi-NAL Annex-B frames and 90kHz clock', () => {
  const pktizer = new H264RtpPacketizer({
    mtu: 100,
    initialSequenceNumber: 1,
    initialTimestamp: 5000,
    clockRate: H264_CLOCK_RATE,
    fps: 60,
  });

  const sps = Buffer.from([0x67, 0x42, 0xe0, 0x1f, 0xaa, 0xbb]);
  const pps = Buffer.from([0x68, 0xce, 0x3c, 0x80]);
  const idr = Buffer.alloc(250, 0x55);
  idr[0] = 0x65;

  const frame = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x01]),
    sps,
    Buffer.from([0x00, 0x00, 0x00, 0x01]),
    pps,
    Buffer.from([0x00, 0x00, 0x01]),
    idr,
  ]);

  const packets = pktizer.packetizeFrame(frame);
  // SPS (1) + PPS (1) + IDR (249 / 98 = 3 fragments) = 5 packets
  assert.equal(packets.length, 5);

  for (let i = 0; i < packets.length; i++) {
    assert.equal(packets[i].header.timestamp, 5000);
    assert.equal(packets[i].header.sequenceNumber, 1 + i);
    assert.equal(packets[i].header.marker, i === packets.length - 1);
  }

  const reassembled = reassembleH264RtpPackets(packets);
  assert.equal(reassembled.length, 3);
  assert.deepEqual(reassembled[0], sps);
  assert.deepEqual(reassembled[1], pps);
  assert.deepEqual(reassembled[2], idr);

  // Next frame timestamp advances by 90000/60 = 1500 ticks
  const nextPackets = pktizer.packetizeFrame(Buffer.from([0x00, 0x00, 0x01, 0x41, 0x9a]));
  assert.equal(nextPackets.length, 1);
  assert.equal(nextPackets[0].header.timestamp, 6500);
  assert.equal(nextPackets[0].header.marker, true);
});

test('OpusRtpPacketizer produces RFC 7587 headers with 48kHz / 960-sample increments', () => {
  assert.equal(OPUS_CLOCK_RATE, 48000);
  assert.equal(OPUS_FRAME_SAMPLES, 960);

  const opus = new OpusRtpPacketizer({
    payloadType: 111,
    ssrc: 0x01020304,
    initialSequenceNumber: 65534,
    initialTimestamp: 0xfffffc40, // wraps cleanly after +960
  });

  assert.equal(opus.packetizeFrame(Buffer.alloc(0)), null);

  const frame1 = Buffer.from([0xf8, 0xff, 0xfe, 0x11, 0x22]);
  const frame2 = Buffer.from([0xf8, 0xff, 0xfe, 0x33, 0x44]);
  const frame3 = Buffer.from([0xf8, 0xff, 0xfe, 0x55, 0x66]);

  const p1 = opus.packetizeFrame(frame1);
  assert.equal(p1.header.version, 2);
  assert.equal(p1.header.payloadType, 111);
  assert.equal(p1.header.ssrc, 0x01020304);
  assert.equal(p1.header.sequenceNumber, 65534);
  assert.equal(p1.header.timestamp, 0xfffffc40);
  assert.equal(p1.header.marker, false);
  assert.deepEqual(Buffer.from(p1.payload), frame1);

  const p2 = opus.packetizeFrame(frame2, { marker: true });
  assert.equal(p2.header.sequenceNumber, 65535);
  assert.equal(p2.header.timestamp, 0);
  assert.equal(p2.header.marker, true);
  assert.deepEqual(Buffer.from(p2.payload), frame2);

  const p3 = opus.packetizeFrame(frame3);
  assert.equal(p3.header.sequenceNumber, 0);
  assert.equal(p3.header.timestamp, 960);
  assert.equal(p3.header.marker, false);
  assert.deepEqual(Buffer.from(p3.payload), frame3);
});

test('rewriteH264SpsLowLatency injects VUI max_num_reorder_frames=0 and H264RtpPacketizer prepends SPS+PPS before IDR', () => {
  // Build valid 1280x720 Constrained Baseline (profile_idc=66, POC=2, vui=0) SPS NAL
  // Bits after 0x67, 0x42, 0xc0, 0x1f:
  // sps_id=0(1), log2_fn=0(1), poc=2(011), num_ref=1(010), gaps=0(0),
  // w_mbs=79(0000001010000), h_mbs=44(00000101101), frame_mbs=1(1), direct8x8=1(1), crop=0(0), vui=0(0), stop=1 -> pad 0000
  const bitStr = '110110100' + '0000001010000' + '00000101101' + '1100' + '10000';
  const rbspBytes = [];
  for (let i = 0; i < bitStr.length; i += 8) {
    rbspBytes.push(parseInt(bitStr.slice(i, i + 8), 2));
  }
  const validBaselineSps = Buffer.from([0x67, 0x42, 0xc0, 0x1f, ...rbspBytes]);
  const patchedSps = rewriteH264SpsLowLatency(validBaselineSps);

  assert.equal(patchedSps[0], 0x67);
  assert.ok(patchedSps.length > validBaselineSps.length, 'Patched SPS should grow by VUI bitstream_restriction bytes');
  // Idempotent when max_num_reorder_frames is already 0
  const patchedAgain = rewriteH264SpsLowLatency(patchedSps);
  assert.deepEqual(patchedAgain, patchedSps);

  // Truncated/synthetic SPS must be returned byte-for-byte untouched
  const fakeSps = Buffer.from([0x67, 0x42, 0xe0, 0x1f, 0xaa, 0xbb]);
  assert.deepEqual(rewriteH264SpsLowLatency(fakeSps), fakeSps);

  // Verify H264RtpPacketizer caches out-of-band codecData and prepends SPS+PPS before bare IDR frames
  const pps = Buffer.from([0x68, 0xce, 0x3c, 0x80]);
  const codecData = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x01]),
    validBaselineSps,
    Buffer.from([0x00, 0x00, 0x00, 0x01]),
    pps,
  ]);
  const pktizer = new H264RtpPacketizer({
    mtu: 1200,
    initialSequenceNumber: 100,
    initialTimestamp: 9000,
    patchLowLatencySps: true,
    injectParameterSetsBeforeIdr: true,
  });
  pktizer.setParameterSets(codecData);

  const bareIdrFrame = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21]);
  const idrPkts = pktizer.packetizeFrame(bareIdrFrame, { timestamp: 18000 });
  const reassembled = reassembleH264RtpPackets(idrPkts);
  assert.equal(reassembled.length, 3, 'Bare IDR must have cached SPS and PPS prepended');
  assert.deepEqual(reassembled[0], patchedSps);
  assert.deepEqual(reassembled[1], pps);
  assert.deepEqual(reassembled[2], Buffer.from([0x65, 0x88, 0x84, 0x21]));
  assert.equal(idrPkts[0].header.marker, false);
  assert.equal(idrPkts[1].header.marker, false);
  assert.equal(idrPkts[2].header.marker, true);
  assert.equal(idrPkts[0].header.timestamp, 18000);
  assert.equal(idrPkts[2].header.timestamp, 18000);

  // Non-IDR P-frame must NOT have SPS/PPS prepended
  const pFrame = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x41, 0x9a, 0x22]);
  const pPkts = pktizer.packetizeFrame(pFrame, { timestamp: 19500 });
  assert.equal(pPkts.length, 1);
  assert.deepEqual(Buffer.from(pPkts[0].payload), Buffer.from([0x41, 0x9a, 0x22]));
});
