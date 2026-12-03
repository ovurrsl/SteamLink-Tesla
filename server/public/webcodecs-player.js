// P3: Deneysel DataChannel (video-dc) üzerinden HEVC / AV1 WebCodecs oynatıcı.
// Üstbilgi (12 bayt): [0] codecId (5=HEVC, 8=AV1), [1] flags (bit0=keyframe),
// [2..5] ts uint32LE, [6..9] frameId uint32LE, [10..11] ayrılmış.

export function createWebCodecsPlayer(canvas, { codec = 'hevc', onError, onFrame, onRequestKeyframe } = {}) {
  if (!canvas || typeof window.VideoDecoder !== 'function' || typeof window.EncodedVideoChunk !== 'function') {
    return null;
  }
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true }) || canvas.getContext('2d');
  if (!ctx) return null;

  const codecStr = codec === 'av1' ? 'av01.0.04M.08' : 'hvc1.1.6.L93.B0';
  let waitingKey = true;
  let closed = false;

  const decoder = new VideoDecoder({
    output(frame) {
      if (closed) {
        frame.close();
        return;
      }
      try {
        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
          canvas.width = frame.displayWidth;
          canvas.height = frame.displayHeight;
        }
        ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
        onFrame?.({ width: frame.displayWidth, height: frame.displayHeight });
      } finally {
        frame.close();
      }
    },
    error(err) {
      waitingKey = true;
      onRequestKeyframe?.();
      onError?.(err);
    },
  });

  decoder.configure({
    codec: codecStr,
    optimizeForLatency: true,
    hardwareAcceleration: 'prefer-hardware',
  });

  return {
    feedPacket(raw) {
      if (closed || decoder.state !== 'configured') return;
      const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      if (u8.byteLength <= 12) return;
      const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      const flags = view.getUint8(1);
      const isKey = (flags & 1) !== 0;
      if (!isKey && decoder.decodeQueueSize > 4) {
        waitingKey = true;
        onRequestKeyframe?.();
        return;
      }
      if (waitingKey && !isKey) return;
      waitingKey = false;

      const timestamp = view.getUint32(2, true);
      const payload = u8.subarray(12);
      try {
        decoder.decode(new EncodedVideoChunk({
          type: isKey ? 'key' : 'delta',
          timestamp,
          data: payload,
        }));
      } catch (err) {
        waitingKey = true;
        onError?.(err);
      }
    },
    stop() {
      if (closed) return;
      closed = true;
      try {
        if (decoder.state !== 'closed') decoder.close();
      } catch {}
    },
  };
}
