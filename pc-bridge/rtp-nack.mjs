import { wrapRtx } from 'werift';

const uint16Add = (a, b) => (a + b) & 0xffff;

/**
 * 4096-packet ring buffer extending werift's built-in 128-packet NACK history
 * without patching node_modules.
 */
export class ExtendedNackCache {
  constructor(historySize = 4096) {
    if (!Number.isInteger(historySize) || historySize < 128 || (historySize & (historySize - 1)) !== 0) {
      throw new RangeError('historySize must be a power of 2 >= 128');
    }
    this.historySize = historySize;
    this.mask = historySize - 1;
    this.ring = new Array(historySize);
  }

  store(packet) {
    if (!packet?.header) return;
    const seqNum = packet.header.sequenceNumber & 0xffff;
    this.ring[seqNum & this.mask] = { seqNum, packet };
  }

  lookup(seqNum) {
    const id = seqNum & 0xffff;
    const entry = this.ring[id & this.mask];
    return entry && entry.seqNum === id ? entry.packet : null;
  }

  clear() {
    this.ring.fill(undefined);
  }
}

/**
 * Wrap an RTCRtpSender so every sent RTP packet is also cached in a 4096-slot NACK ring buffer,
 * and NACK requests for sequence numbers outside werift's 128-slot cache are retransmitted (with RTX if negotiated).
 */
export function installExtendedNackCache(sender, { historySize = 4096, rtpHistoryWindow = 128 } = {}) {
  if (!sender || typeof sender.sendRtp !== 'function') return null;
  if (sender.__extendedNackCache) return sender.__extendedNackCache;

  const cache = new ExtendedNackCache(historySize);
  const origSendRtp = sender.sendRtp.bind(sender);

  sender.sendRtp = async function sendRtpWithExtendedCache(rtp) {
    const res = await origSendRtp(rtp);
    // After origSendRtp runs, werift has populated rtp.header.sequenceNumber/ssrc/payloadType
    // and cached the final packet inside sender.rtpCache[seq % 128].
    const seq = sender.sequenceNumber;
    if (seq !== undefined) {
      const recent = sender.rtpCache?.[seq % rtpHistoryWindow];
      if (recent && recent.header?.sequenceNumber === seq) {
        cache.store(recent);
      } else if (rtp?.header) {
        cache.store(rtp);
      }
    }
    return res;
  };

  if (sender.onGenericNack?.subscribe) {
    sender.onGenericNack.subscribe((feedback) => {
      if (!feedback?.lost || !sender.dtlsTransport || sender.stopped) return;
      for (const seqNum of feedback.lost) {
        // If werift's own 128-packet cache still holds this exact seqNum, werift already retransmitted it.
        const nativeHit = sender.rtpCache?.[seqNum % rtpHistoryWindow];
        if (nativeHit && nativeHit.header?.sequenceNumber === seqNum) {
          continue;
        }
        let packet = cache.lookup(seqNum);
        if (!packet) continue;
        if (sender.rtxPayloadType !== undefined) {
          packet = wrapRtx(packet, sender.rtxPayloadType, sender.rtxSequenceNumber, sender.rtxSsrc);
          sender.rtxSequenceNumber = uint16Add(sender.rtxSequenceNumber ?? 0, 1);
        }
        void sender.dtlsTransport.sendRtp(packet.payload, packet.header).catch(() => {});
      }
    });
  }

  sender.__extendedNackCache = cache;
  return cache;
}
