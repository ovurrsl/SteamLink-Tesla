// Tarayıcı ve köprü aynı fonksiyonu kullanır (pc-bridge ../web/stream-prefs.js).

export function viewportToStreamSize(width, height) {
  let w = Math.round(Number(width) || 0);
  let h = Math.round(Number(height) || 0);
  if (w < 320 || h < 240) {
    return { width: 1280, height: 720 };
  }
  w = Math.min(1920, Math.max(640, w));
  h = Math.min(1200, Math.max(360, h));
  if (w % 2) w -= 1;
  if (h % 2) h -= 1;
  const pixels = w * h;
  const cap = 1920 * 1200;
  if (pixels > cap) {
    const scale = Math.sqrt(cap / pixels);
    w = Math.max(640, Math.floor((w * scale) / 2) * 2);
    h = Math.max(360, Math.floor((h * scale) / 2) * 2);
  }
  return { width: w, height: h };
}

export function nextBitrateKbps({ current, lossPct = 0, rttMs = 0, min = 3000, max = 35000 } = {}) {
  const now = Math.round(Number(current) || max);
  const loss = Number(lossPct) || 0;
  const rtt = Number(rttMs) || 0;
  let next = now;
  if (loss >= 8 || rtt >= 280) next = Math.round(now * 0.7);
  else if (loss >= 3 || rtt >= 160) next = Math.round(now * 0.85);
  else if (loss < 0.5 && rtt > 0 && rtt < 90) next = Math.round(now * 1.08);
  return Math.min(max, Math.max(min, next));
}
