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
    const nals = splitAnnexBNals(frameInput);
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

