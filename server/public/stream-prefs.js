// Tarayıcı ve köprü aynı fonksiyonu kullanır (pc-bridge ../web/stream-prefs.js).

export function detectTeslaHardware(ua = '', dpr = 1, cores = 0) {
  const s = String(ua || '');
  const isTesla = /Tesla|QtCarBrowser/i.test(s);
  const chromeMatch = /Chrome\/(\d+)/i.exec(s);
  const chromeMajor = chromeMatch ? Number(chromeMatch[1]) : 0;
  // MCU2 (Intel Atom) genellikle Chrome <= 96 / dpr 1 / düşük çekirdek; MCU3 (AMD Ryzen) daha yüksek dpr veya güncel Chrome
  const isMcu2 = isTesla && ((chromeMajor > 0 && chromeMajor < 100) || (dpr <= 1 && cores > 0 && cores <= 4));
  const isMcu3 = isTesla && !isMcu2;
  return {
    isTesla,
    isMcu2,
    isMcu3,
    defaultRumble: !isTesla,
    maxWidth: isMcu2 ? 1280 : 1920,
    maxHeight: isMcu2 ? 720 : 1200,
  };
}

export function viewportToStreamSize(width, height, options = {}) {
  const rawDpr = Number(options?.dpr ?? 1);
  const dpr = Number.isFinite(rawDpr) && rawDpr > 0 ? Math.min(3, Math.max(0.5, rawDpr)) : 1;
  const dataSaver = Boolean(options?.dataSaver);
  const mcuHint = options?.mcuHint || null;

  let w = Math.round((Number(width) || 0) * dpr);
  let h = Math.round((Number(height) || 0) * dpr);
  if (w < 320 || h < 240) {
    return { width: 1280, height: 720 };
  }

  let maxW = 1920;
  let maxH = 1200;
  if (dataSaver) {
    maxW = 1254;
    maxH = 784;
  } else if (mcuHint === 'mcu2') {
    maxW = 1280;
    maxH = 720;
  }

  w = Math.min(maxW, Math.max(640, w));
  h = Math.min(maxH, Math.max(360, h));
  if (w % 2) w -= 1;
  if (h % 2) h -= 1;

  const pixels = w * h;
  const cap = maxW * maxH;
  if (pixels > cap) {
    const scale = Math.sqrt(cap / pixels);
    w = Math.max(640, Math.floor((w * scale) / 2) * 2);
    h = Math.max(360, Math.floor((h * scale) / 2) * 2);
  }
  return { width: w, height: h };
}

export function nextBitrateKbps({
  current,
  lossPct = 0,
  rttMs = 0,
  rembKbps = 0,
  twccKbps = 0,
  min = 3000,
  max = 35000,
} = {}) {
  const now = Math.round(Number(current) || max);
  const loss = Number(lossPct) || 0;
  const rtt = Number(rttMs) || 0;
  const bweCandidates = [Number(rembKbps) || 0, Number(twccKbps) || 0].filter((v) => v > 0);
  const bweCap = bweCandidates.length ? Math.min(...bweCandidates) : Infinity;
  const effectiveMax = Math.max(min, Math.min(max, Math.round(bweCap)));

  let next = now;
  if (loss >= 8 || rtt >= 280) next = Math.round(now * 0.7);
  else if (loss >= 3 || rtt >= 160) next = Math.round(now * 0.85);
  else if (now > effectiveMax) next = Math.round(effectiveMax * 0.9);
  else if (loss < 0.5 && rtt > 0 && rtt < 90) next = Math.round(now * 1.08);
  return Math.min(effectiveMax, Math.max(min, next));
}

export const RESOLUTION_LADDER = [
  { width: 1920, height: 1080, label: '1920x1080' },
  { width: 1600, height: 900, label: '1600x900' },
  { width: 1280, height: 720, label: '1280x720' },
];

export function createAbrController({
  initialBitrateKbps = 20000,
  minBitrateKbps = 3000,
  maxBitrateKbps = 35000,
  ladder = RESOLUTION_LADDER,
  dropCooldownMs = 5000,
  increaseIntervalMs = 2000,
  restoreCleanMs = 30000,
} = {}) {
  let currentBitrate = Math.min(maxBitrateKbps, Math.max(minBitrateKbps, Math.round(initialBitrateKbps)));
  let lastDropAt = 0;
  let lastIncreaseAt = 0;
  let cleanSinceAt = 0;
  let consecutiveDrops = 0;
  let ladderIndex = 0;

  return {
    get state() {
      return {
        bitrateKbps: currentBitrate,
        ladderIndex,
        resolution: ladder[ladderIndex] || ladder[0],
        consecutiveDrops,
      };
    },
    setBaseResolution(width, height) {
      const idx = ladder.findIndex((r) => r.width <= width && r.height <= height);
      ladderIndex = idx >= 0 ? idx : ladder.length - 1;
    },
    update({ lossPct = 0, rttMs = 0, rembKbps = 0, twccKbps = 0, nowMs = Date.now() } = {}) {
      const loss = Number(lossPct) || 0;
      const rtt = Number(rttMs) || 0;
      const bweCandidates = [Number(rembKbps) || 0, Number(twccKbps) || 0].filter((v) => v > 0);
      const bweCap = bweCandidates.length ? Math.min(...bweCandidates) : Infinity;
      const ceiling = Math.max(minBitrateKbps, Math.min(maxBitrateKbps, Math.round(bweCap)));

      let bitrateChanged = false;
      let resolutionChanged = false;
      const prevBitrate = currentBitrate;
      const prevLadder = ladderIndex;

      const severe = loss >= 5 || rtt >= 240 || (bweCap < currentBitrate * 0.8);
      const mild = !severe && (loss >= 2 || rtt >= 150);

      if (severe || mild) {
        cleanSinceAt = 0;
        const factor = severe ? 0.7 : 0.85;
        const target = Math.max(minBitrateKbps, Math.min(ceiling, Math.round(currentBitrate * factor)));
        if (target < currentBitrate) {
          currentBitrate = target;
          bitrateChanged = currentBitrate !== prevBitrate;
        }
        if (nowMs - lastDropAt >= 900) {
          consecutiveDrops += 1;
          lastDropAt = nowMs;
        }
        if (consecutiveDrops >= 3 && ladderIndex < ladder.length - 1) {
          ladderIndex += 1;
          consecutiveDrops = 0;
          resolutionChanged = ladderIndex !== prevLadder;
        }
      } else {
        if (!cleanSinceAt) cleanSinceAt = nowMs;
        const isClean = loss < 0.5 && (rtt === 0 || rtt < 100);
        if (isClean) {
          if (nowMs - lastDropAt >= dropCooldownMs && nowMs - lastIncreaseAt >= increaseIntervalMs) {
            const step = Math.max(300, Math.round(currentBitrate * 0.05));
            const target = Math.min(ceiling, currentBitrate + step);
            if (target !== currentBitrate) {
              currentBitrate = target;
              bitrateChanged = true;
            }
            lastIncreaseAt = nowMs;
          }
          if (nowMs - cleanSinceAt >= restoreCleanMs && ladderIndex > 0) {
            ladderIndex -= 1;
            cleanSinceAt = nowMs;
            consecutiveDrops = 0;
            resolutionChanged = ladderIndex !== prevLadder;
          }
        } else {
          cleanSinceAt = 0;
        }
      }

      return {
        bitrateKbps: currentBitrate,
        bitrateChanged,
        resolution: ladder[ladderIndex] || ladder[0],
        resolutionChanged,
        ladderIndex,
      };
    },
  };
}
