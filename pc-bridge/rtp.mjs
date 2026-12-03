import crypto from 'node:crypto';
import { RtpHeader, RtpPacket } from 'werift';

export const DEFAULT_MTU = 1200;
export const H264_CLOCK_RATE = 90000;
export const OPUS_CLOCK_RATE = 48000;
export const OPUS_FRAME_SAMPLES = 960; // 20ms at 48kHz

// Frame duration in ms per RFC 6716 Section 3.1 Opus TOC config (0..31)
const OPUS_CONFIG_DURATION_MS = [
  10, 20, 40, 60, // 0..3: SILK NB
  10, 20, 40, 60, // 4..7: SILK MB
  10, 20, 40, 60, // 8..11: SILK WB
  10, 20,         // 12..13: Hybrid SWB
  10, 20,         // 14..15: Hybrid FB
  2.5, 5, 10, 20, // 16..19: CELT NB
  2.5, 5, 10, 20, // 20..23: CELT WB
  2.5, 5, 10, 20, // 24..27: CELT SWB
  2.5, 5, 10, 20, // 28..31: CELT FB
];

/**
 * Determine the sample count of an encoded Opus packet at `clockRate` (default 48kHz)
 * by inspecting its RFC 6716 TOC byte. Falls back to `OPUS_FRAME_SAMPLES` (960).
 */
export function getOpusFrameSamples(frameInput, clockRate = OPUS_CLOCK_RATE) {
  const frame = toBuffer(frameInput);
  if (frame.length === 0) return 0;

  const toc = frame[0];
  const config = (toc >> 3) & 0x1f;
  const code = toc & 0x03;
  const frameMs = OPUS_CONFIG_DURATION_MS[config] ?? 20;

  let frameCount = 1;
  if (code === 1 || code === 2) {
    frameCount = 2;
  } else if (code === 3) {
    if (frame.length < 2) return OPUS_FRAME_SAMPLES;
    frameCount = frame[1] & 0x3f;
    if (frameCount === 0) frameCount = 1;
  }

  return Math.round((frameMs * frameCount * clockRate) / 1000);
}

function randomUint16() {
  return crypto.randomBytes(2).readUInt16BE(0);
}

function randomUint32() {
  return crypto.randomBytes(4).readUInt32BE(0);
}

function toBuffer(data) {
  if (!data || data.length === 0) return Buffer.alloc(0);
  if (Buffer.isBuffer(data)) return data;
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(data);
}

/**
 * Find the next Annex-B start code (0x000001 or 0x00000001) at or after `fromIndex`.
 * Returns `{ index, length }` or `null`.
 */
function findStartCode(buf, fromIndex = 0) {
  const len = buf.length;
  for (let i = fromIndex; i <= len - 3; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0) {
      if (buf[i + 2] === 1) {
        return { index: i, length: 3 };
      }
      if (i <= len - 4 && buf[i + 2] === 0 && buf[i + 3] === 1) {
        return { index: i, length: 4 };
      }
    }
  }
  return null;
}

/**
 * Split an H.264 Annex-B byte stream into individual raw NAL unit Buffers (without start codes).
 * If no Annex-B start code is present, treats the entire non-empty buffer as a single NAL unit.
 */
export function splitAnnexBNals(input) {
  const buf = toBuffer(input);
  if (buf.length === 0) return [];

  const first = findStartCode(buf, 0);
  if (!first) {
    return [buf];
  }

  const nals = [];
  let nalStart = first.index + first.length;
  if (first.index > 0) {
    nals.push(buf.subarray(0, first.index));
  }

  while (nalStart < buf.length) {
    const next = findStartCode(buf, nalStart);
    if (!next) {
      const tail = buf.subarray(nalStart);
      if (tail.length > 0) nals.push(tail);
      break;
    }
    const slice = buf.subarray(nalStart, next.index);
    if (slice.length > 0) nals.push(slice);
    nalStart = next.index + next.length;
  }

  return nals;
}

const HIGH_PROFILE_IDCS = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

function encodeUEBits(val) {
  const n = Math.max(0, Math.floor(Number(val) || 0)) + 1;
  const bin = n.toString(2);
  const zeros = bin.length - 1;
  const out = [];
  for (let i = 0; i < zeros; i++) out.push(0);
  for (let i = 0; i < bin.length; i++) out.push(bin[i] === '1' ? 1 : 0);
  return out;
}

function stripEmulationPrevention(ebsp) {
  const out = [];
  let zeroCount = 0;
  for (let i = 0; i < ebsp.length; i++) {
    const b = ebsp[i];
    if (zeroCount === 2 && b === 0x03) {
      zeroCount = 0;
      continue;
    }
    out.push(b);
    zeroCount = b === 0 ? Math.min(2, zeroCount + 1) : 0;
  }
  return Buffer.from(out);
}

function addEmulationPrevention(rbsp) {
  const out = [];
  let zeroCount = 0;
  for (let i = 0; i < rbsp.length; i++) {
    const b = rbsp[i];
    if (zeroCount === 2 && b <= 0x03) {
      out.push(0x03);
      zeroCount = 0;
    }
    out.push(b);
    zeroCount = b === 0 ? zeroCount + 1 : 0;
  }
  return Buffer.from(out);
}

function packRbspBitsWithStopBit(bits, nalHeaderByte) {
  const full = bits.slice();
  full.push(1); // rbsp_stop_one_bit
  while (full.length % 8 !== 0) full.push(0);
  const rbsp = Buffer.allocUnsafe(full.length / 8);
  for (let i = 0; i < rbsp.length; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | (full[i * 8 + b] & 1);
    }
    rbsp[i] = byte;
  }
  const ebsp = addEmulationPrevention(rbsp);
  return Buffer.concat([Buffer.from([nalHeaderByte]), ebsp]);
}

function makeLowLatencyRestrictionBits(maxNumRefFrames) {
  // motion_vectors_over_pic_boundaries_flag=1, max_bytes_per_pic_denom=0, max_bits_per_mb_denom=0,
  // log2_max_mv_length_horizontal=10, log2_max_mv_length_vertical=10,
  // max_num_reorder_frames=0, max_dec_frame_buffering=max(1, maxNumRefFrames)
  return [
    1,
    ...encodeUEBits(0),
    ...encodeUEBits(0),
    ...encodeUEBits(10),
    ...encodeUEBits(10),
    ...encodeUEBits(0),
    ...encodeUEBits(Math.max(1, maxNumRefFrames)),
  ];
}

/**
 * Rewrites an H.264 SPS NAL unit (type 7) so VUI `bitstream_restriction_flag=1` and
 * `max_num_reorder_frames=0` are present (eliminating Chromium's 2-4 frame reorder buffer,
 * crbug.com/439294798). Falls back to returning the original NAL untouched if the SPS
 * is non-standard or truncated.
 * @param {Buffer|Uint8Array} nalInput
 * @returns {Buffer}
 */
export function rewriteH264SpsLowLatency(nalInput) {
  const nal = toBuffer(nalInput);
  if (nal.length < 4 || (nal[0] & 0x1f) !== 7) return nal;

  try {
    const rbsp = stripEmulationPrevention(nal.subarray(1));
    if (rbsp.length < 3 || rbsp.length > 512) return nal;

    const rawBits = new Uint8Array(rbsp.length * 8);
    for (let i = 0; i < rbsp.length; i++) {
      const byte = rbsp[i];
      for (let b = 0; b < 8; b++) {
        rawBits[i * 8 + b] = (byte >> (7 - b)) & 1;
      }
    }

    // Locate rbsp_stop_one_bit from the end
    let stopIdx = rawBits.length - 1;
    while (stopIdx >= 0 && rawBits[stopIdx] === 0) stopIdx--;
    if (stopIdx < 24) return nal;
    const totalBits = stopIdx; // bits[0..totalBits-1] is SODB

    let pos = 0;
    const readBit = () => {
      if (pos >= totalBits) throw new Error('EOF');
      return rawBits[pos++];
    };
    const readBits = (n) => {
      let val = 0;
      for (let i = 0; i < n; i++) val = (val * 2) + readBit();
      return val;
    };
    const readUE = () => {
      let zeros = 0;
      while (readBit() === 0) {
        zeros++;
        if (zeros > 24) throw new Error('UE overflow');
      }
      return zeros === 0 ? 0 : ((1 << zeros) - 1 + readBits(zeros));
    };
    const readSE = () => {
      const code = readUE();
      const mag = Math.ceil(code / 2);
      return code % 2 === 1 ? mag : -mag;
    };
    const skipHrd = () => {
      const cpbCnt = readUE() + 1;
      if (cpbCnt > 32) throw new Error('HRD cpb overflow');
      readBits(4);
      readBits(4);
      for (let i = 0; i < cpbCnt; i++) {
        readUE();
        readUE();
        readBit();
      }
      readBits(5);
      readBits(5);
      readBits(5);
      readBits(5);
    };

    const profileIdc = readBits(8);
    readBits(8); // constraint_set flags + reserved
    readBits(8); // level_idc
    readUE();    // seq_parameter_set_id

    if (HIGH_PROFILE_IDCS.has(profileIdc)) {
      const chromaFormatIdc = readUE();
      if (chromaFormatIdc === 3) readBit();
      readUE(); // bit_depth_luma_minus8
      readUE(); // bit_depth_chroma_minus8
      readBit(); // qpprime_y_zero_transform_bypass_flag
      if (readBit() === 1) {
        const listCount = chromaFormatIdc !== 3 ? 8 : 12;
        for (let i = 0; i < listCount; i++) {
          if (readBit() === 1) {
            const size = i < 6 ? 16 : 64;
            let lastScale = 8;
            let nextScale = 8;
            for (let j = 0; j < size; j++) {
              if (nextScale !== 0) {
                const delta = readSE();
                nextScale = (lastScale + delta + 256) % 256;
              }
              lastScale = nextScale === 0 ? lastScale : nextScale;
            }
          }
        }
      }
    }

    readUE(); // log2_max_frame_num_minus4
    const pocType = readUE();
    if (pocType === 0) {
      readUE();
    } else if (pocType === 1) {
      readBit();
      readSE();
      readSE();
      const numRef = readUE();
      if (numRef > 256) throw new Error('POC ref overflow');
      for (let i = 0; i < numRef; i++) readSE();
    } else if (pocType !== 2) {
      return nal;
    }

    const maxNumRefFrames = readUE();
    readBit(); // gaps_in_frame_num_value_allowed_flag
    readUE();  // pic_width_in_mbs_minus1
    readUE();  // pic_height_in_map_units_minus1
    const frameMbsOnly = readBit();
    if (frameMbsOnly === 0) readBit();
    readBit(); // direct_8x8_inference_flag
    if (readBit() === 1) {
      readUE();
      readUE();
      readUE();
      readUE();
    }

    const vuiFlagPos = pos;
    const vuiPresent = readBit();
    const sodbArr = Array.from(rawBits.subarray(0, totalBits));

    if (vuiPresent === 0) {
      if (pos !== totalBits) return nal;
      const outBits = [
        ...sodbArr.slice(0, vuiFlagPos),
        1, // vui_parameters_present_flag = 1
        0, // aspect_ratio_info_present_flag
        0, // overscan_info_present_flag
        0, // video_signal_type_present_flag
        0, // chroma_loc_info_present_flag
        0, // timing_info_present_flag
        0, // nal_hrd_parameters_present_flag
        0, // vcl_hrd_parameters_present_flag
        0, // pic_struct_present_flag
        1, // bitstream_restriction_flag = 1
        ...makeLowLatencyRestrictionBits(maxNumRefFrames),
      ];
      return packRbspBitsWithStopBit(outBits, nal[0]);
    }

    // Parse existing VUI parameters
    if (readBit() === 1) {
      const aspectIdc = readBits(8);
      if (aspectIdc === 255) {
        readBits(16);
        readBits(16);
      }
    }
    if (readBit() === 1) readBit(); // overscan
    if (readBit() === 1) {
      readBits(3);
      readBit();
      if (readBit() === 1) readBits(24);
    }
    if (readBit() === 1) {
      readUE();
      readUE();
    }
    if (readBit() === 1) {
      readBits(32);
      readBits(32);
      readBit();
    }
    const nalHrd = readBit();
    if (nalHrd === 1) skipHrd();
    const vclHrd = readBit();
    if (vclHrd === 1) skipHrd();
    if (nalHrd === 1 || vclHrd === 1) readBit();
    readBit(); // pic_struct_present_flag

    const bsRestrictPos = pos;
    const bsRestrict = readBit();
    if (bsRestrict === 0) {
      if (pos !== totalBits) return nal;
      const outBits = [
        ...sodbArr.slice(0, bsRestrictPos),
        1,
        ...makeLowLatencyRestrictionBits(maxNumRefFrames),
      ];
      return packRbspBitsWithStopBit(outBits, nal[0]);
    }

    readBit(); // motion_vectors_over_pic_boundaries_flag
    readUE();  // max_bytes_per_pic_denom
    readUE();  // max_bits_per_mb_denom
    readUE();  // log2_max_mv_length_horizontal
    readUE();  // log2_max_mv_length_vertical
    const reorderStart = pos;
    const reorderVal = readUE();
    const reorderEnd = pos;
    const decBufStart = pos;
    const decBufVal = readUE();
    if (pos !== totalBits) return nal;
    if (reorderVal === 0) return nal;

    const outBits = [
      ...sodbArr.slice(0, reorderStart),
      ...encodeUEBits(0),
      ...encodeUEBits(Math.max(1, maxNumRefFrames, decBufVal > 0 ? 1 : 1)),
    ];
    void reorderEnd;
    void decBufStart;
    return packRbspBitsWithStopBit(outBits, nal[0]);
  } catch {
    return nal;
  }
}

/**
 * RFC 6184 H.264 RTP packetizer (Single NAL Unit + FU-A fragmentation).
 */
export class H264RtpPacketizer {
  /**
   * @param {object} [options]
   * @param {number} [options.mtu=1200] Max RTP payload size in bytes
   * @param {number} [options.payloadType=96]
   * @param {number} [options.ssrc]
   * @param {number} [options.initialSequenceNumber]
   * @param {number} [options.initialTimestamp]
   * @param {number} [options.clockRate=90000]
   * @param {number} [options.fps=60]
   */
  constructor(options = {}) {
    const mtu = options.mtu ?? DEFAULT_MTU;
    if (mtu < 3) {
      throw new RangeError('H264RtpPacketizer mtu must be at least 3 bytes');
    }
    this.mtu = mtu;
    this.payloadType = options.payloadType ?? 96;
    this.ssrc = (options.ssrc ?? randomUint32()) >>> 0;
    this.sequenceNumber = (options.initialSequenceNumber ?? randomUint16()) & 0xffff;
    this.timestamp = (options.initialTimestamp ?? randomUint32()) >>> 0;
    this.clockRate = options.clockRate ?? H264_CLOCK_RATE;
    this.fps = options.fps ?? 60;
    this.defaultFrameDuration = Math.round(this.clockRate / this.fps);
    this.patchLowLatencySps = Boolean(options.patchLowLatencySps);
    this.injectParameterSetsBeforeIdr = options.injectParameterSetsBeforeIdr !== false;
    this.lastSps = null;
    this.lastPps = null;
  }

  /**
   * Cache SPS (NAL 7) and PPS (NAL 8) from out-of-band codecData so every subsequent
   * IDR frame is guaranteed to carry parameter sets even after packet loss or ICE restart.
   * @param {Buffer|Uint8Array} codecData
   */
  setParameterSets(codecData) {
    const nals = splitAnnexBNals(codecData);
    for (const raw of nals) {
      if (!raw || raw.length === 0) continue;
      const t = raw[0] & 0x1f;
      if (t === 7) {
        this.lastSps = this.patchLowLatencySps ? rewriteH264SpsLowLatency(raw) : Buffer.from(raw);
      } else if (t === 8) {
        this.lastPps = Buffer.from(raw);
      }
    }
  }

  _nextSeq() {
    const seq = this.sequenceNumber;
    this.sequenceNumber = (seq + 1) & 0xffff;
    return seq;
  }

  _makePacket(payload, timestamp, marker) {
    const header = new RtpHeader({
      version: 2,
      marker: Boolean(marker),
      payloadType: this.payloadType,
      sequenceNumber: this._nextSeq(),
      timestamp: timestamp >>> 0,
      ssrc: this.ssrc,
    });
    return new RtpPacket(header, payload);
  }

  /**
   * Packetize a single raw NAL unit (without Annex-B start code).
   * @param {Buffer|Uint8Array} nalInput
   * @param {object} [options]
   * @param {number} [options.timestamp] 90kHz RTP timestamp
   * @param {boolean} [options.marker=true] Set RTP marker bit on the last packet of this NAL
   * @returns {RtpPacket[]}
   */
  packetizeNal(nalInput, options = {}) {
    const nal = toBuffer(nalInput);
    if (nal.length === 0) return [];

    const ts = (options.timestamp ?? this.timestamp) >>> 0;
    const isLastNal = options.marker ?? true;

    if (nal.length <= this.mtu) {
      return [this._makePacket(nal, ts, isLastNal)];
    }

    // RFC 6184 Section 5.8: FU-A Fragmentation Unit
    const nalHeader = nal[0];
    const fnri = nalHeader & 0xe0;
    const nalType = nalHeader & 0x1f;
    const fuIndicator = fnri | 28; // Type 28 = FU-A

    const maxFragmentPayload = this.mtu - 2;
    const packets = [];
    let offset = 1; // Skip original 1-byte NAL header

    while (offset < nal.length) {
      const end = Math.min(offset + maxFragmentPayload, nal.length);
      const isStart = offset === 1;
      const isEnd = end === nal.length;

      const fuHeader = (isStart ? 0x80 : 0) | (isEnd ? 0x40 : 0) | nalType;
      const fragment = Buffer.allocUnsafe(2 + (end - offset));
      fragment[0] = fuIndicator;
      fragment[1] = fuHeader;
      nal.copy(fragment, 2, offset, end);

      packets.push(this._makePacket(fragment, ts, isLastNal && isEnd));
      offset = end;
    }

    return packets;
  }

  /**
   * Packetize an H.264 Annex-B frame (may contain multiple NALs, e.g. SPS+PPS+IDR).
   * Marker bit is set ONLY on the very last RTP packet of the frame.
   * @param {Buffer|Uint8Array} frameInput
   * @param {object} [options]
   * @param {number} [options.timestamp] Explicit 90kHz RTP timestamp
   * @param {number} [options.durationTicks] Ticks to advance internal clock when timestamp is omitted
   * @returns {RtpPacket[]}
   */
  packetizeFrame(frameInput, options = {}) {
    const rawNals = splitAnnexBNals(frameInput);
    if (rawNals.length === 0) return [];

    let hasSps = false;
    let hasPps = false;
    let hasIdr = false;
    const processedNals = [];

    for (const nal of rawNals) {
      if (!nal || nal.length === 0) continue;
      const t = nal[0] & 0x1f;
      if (t === 7) {
        hasSps = true;
        const outSps = this.patchLowLatencySps ? rewriteH264SpsLowLatency(nal) : nal;
        this.lastSps = Buffer.from(outSps);
        processedNals.push(outSps);
      } else if (t === 8) {
        hasPps = true;
        this.lastPps = Buffer.from(nal);
        processedNals.push(nal);
      } else {
        if (t === 5) hasIdr = true;
        processedNals.push(nal);
      }
    }

    const nals = [];
    if (hasIdr && this.injectParameterSetsBeforeIdr) {
      if (!hasSps && this.lastSps) nals.push(this.lastSps);
      if (!hasPps && this.lastPps) nals.push(this.lastPps);
    }
    for (const nal of processedNals) nals.push(nal);
    if (nals.length === 0) return [];

    const ts = (options.timestamp ?? this.timestamp) >>> 0;
    const durationTicks = options.durationTicks ?? this.defaultFrameDuration;
    const packets = [];

    for (let i = 0; i < nals.length; i++) {
      const isLastNal = i === nals.length - 1;
      const nalPackets = this.packetizeNal(nals[i], {
        timestamp: ts,
        marker: isLastNal,
      });
      for (const pkt of nalPackets) {
        packets.push(pkt);
      }
    }

    if (options.timestamp === undefined) {
      this.timestamp = (ts + durationTicks) >>> 0;
    } else {
      this.timestamp = (ts + durationTicks) >>> 0;
    }

    return packets;
  }
}

/**
 * RFC 7587 Opus RTP packetizer (48kHz clock, 20ms / 960 samples default).
 */
export class OpusRtpPacketizer {
  /**
   * @param {object} [options]
   * @param {number} [options.payloadType=111]
   * @param {number} [options.ssrc]
   * @param {number} [options.initialSequenceNumber]
   * @param {number} [options.initialTimestamp]
   * @param {number} [options.clockRate=48000]
   * @param {number} [options.samplesPerFrame=960]
   */
  constructor(options = {}) {
    this.payloadType = options.payloadType ?? 111;
    this.ssrc = (options.ssrc ?? randomUint32()) >>> 0;
    this.sequenceNumber = (options.initialSequenceNumber ?? randomUint16()) & 0xffff;
    this.timestamp = (options.initialTimestamp ?? randomUint32()) >>> 0;
    this.clockRate = options.clockRate ?? OPUS_CLOCK_RATE;
    this.samplesPerFrame = options.samplesPerFrame ?? OPUS_FRAME_SAMPLES;
  }

  _nextSeq() {
    const seq = this.sequenceNumber;
    this.sequenceNumber = (seq + 1) & 0xffff;
    return seq;
  }

  /**
   * Packetize a single encoded Opus frame into one RFC 7587 RTP packet.
   * @param {Buffer|Uint8Array} frameInput
   * @param {object} [options]
   * @param {number} [options.timestamp] Explicit 48kHz RTP timestamp
   * @param {number} [options.samples=960] Sample count for timestamp increment
   * @param {boolean} [options.marker=false]
   * @returns {RtpPacket|null}
   */
  packetizeFrame(frameInput, options = {}) {
    const frame = toBuffer(frameInput);
    if (frame.length === 0) return null;

    const ts = (options.timestamp ?? this.timestamp) >>> 0;
    const samples = options.samples ?? (getOpusFrameSamples(frame, this.clockRate) || this.samplesPerFrame);
    const marker = Boolean(options.marker ?? false);

    const header = new RtpHeader({
      version: 2,
      marker,
      payloadType: this.payloadType,
      sequenceNumber: this._nextSeq(),
      timestamp: ts,
      ssrc: this.ssrc,
    });

    this.timestamp = (ts + samples) >>> 0;
    return new RtpPacket(header, frame);
  }
}

/**
 * Token-bucket IDR / large-frame pacer (P1-1).
 * Small P-frames (<= burstPackets) emit synchronously with 0ms added delay;
 * large IDR keyframes are paced at ~1.5x sustained bitrate in 1-2ms intervals
 * so LTE / Tesla UDP buffers do not overflow on micro-bursts.
 */
export class RtpPacer {
  constructor(options = {}) {
    this.burstPackets = Math.max(2, options.burstPackets ?? 4);
    this.burstMultiplier = options.burstMultiplier ?? 1.5;
    this.minIntervalMs = options.minIntervalMs ?? 1;
    this.maxIntervalMs = options.maxIntervalMs ?? 3;
    this.targetBitrateKbps = options.targetBitrateKbps ?? 20000;
    this._timers = new Set();
    this._pendingFlush = [];
  }

  setTargetBitrate(kbps) {
    if (Number.isFinite(Number(kbps)) && Number(kbps) > 0) {
      this.targetBitrateKbps = Number(kbps);
    }
  }

  flush() {
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    while (this._pendingFlush.length > 0) {
      const job = this._pendingFlush.shift();
      job();
    }
  }

  stop() {
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    this._pendingFlush = [];
  }

  enqueue(packets, writeFn, { targetBitrateKbps } = {}) {
    if (!Array.isArray(packets) || packets.length === 0) return;

    // Flush any tail packets from an older frame first so frame order never inverts
    if (this._pendingFlush.length > 0) {
      this.flush();
    }

    if (packets.length <= this.burstPackets) {
      for (const pkt of packets) writeFn(pkt);
      return;
    }

    const firstEnd = this.burstPackets;
    for (let i = 0; i < firstEnd; i += 1) {
      writeFn(packets[i]);
    }

    const kbps = Math.max(1000, targetBitrateKbps ?? this.targetBitrateKbps);
    const kbpsBurst = kbps * this.burstMultiplier;
    let offset = firstEnd;
    let elapsedMs = 0;

    while (offset < packets.length) {
      const chunk = packets.slice(offset, offset + this.burstPackets);
      offset += chunk.length;
      const chunkBytes = chunk.reduce((acc, p) => acc + (p?.payload?.length || 1200) + 12, 0);
      const stepMs = Math.max(
        this.minIntervalMs,
        Math.min(this.maxIntervalMs, Math.ceil((chunkBytes * 8) / kbpsBurst)),
      );
      elapsedMs += stepMs;

      let sent = false;
      const emitChunk = () => {
        if (sent) return;
        sent = true;
        for (const pkt of chunk) writeFn(pkt);
      };
      this._pendingFlush.push(emitChunk);

      const timer = setTimeout(() => {
        this._timers.delete(timer);
        const idx = this._pendingFlush.indexOf(emitChunk);
        if (idx >= 0) this._pendingFlush.splice(idx, 1);
        emitChunk();
      }, elapsedMs);
      if (typeof timer.unref === 'function') timer.unref();
      this._timers.add(timer);
    }
  }
}

