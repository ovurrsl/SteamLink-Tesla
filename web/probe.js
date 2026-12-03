import { detectTeslaHardware, probeGpuRenderer, viewportToStreamSize } from './stream-prefs.js';

async function checkVideoDecoder(codecStr) {
  if (typeof window.VideoDecoder !== 'function' || typeof VideoDecoder.isConfigSupported !== 'function') {
    return { supported: false, powerEfficient: false, reason: 'VideoDecoder API yok' };
  }
  try {
    const res = await VideoDecoder.isConfigSupported({
      codec: codecStr,
      hardwareAcceleration: 'prefer-hardware',
    });
    return { supported: Boolean(res?.supported), hardware: true };
  } catch (e) {
    return { supported: false, reason: e.message };
  }
}

async function runProbe() {
  const statusEl = document.getElementById('probeStatus');
  const cardsEl = document.getElementById('probeCards');
  const preEl = document.getElementById('probeJson');

  const dpr = window.devicePixelRatio || 1;
  const cores = navigator.hardwareConcurrency || 0;
  const gpuRenderer = probeGpuRenderer();
  const hw = detectTeslaHardware(navigator.userAgent, dpr, cores, {
    width: window.innerWidth,
    height: window.innerHeight,
    deviceMemory: navigator.deviceMemory || 0,
    coarsePointer: Boolean(window.matchMedia?.('(pointer: coarse)')?.matches),
    gpuRenderer,
  });
  const vp = viewportToStreamSize(window.innerWidth, window.innerHeight, {
    dpr,
    dataSaver: Boolean(navigator.connection?.saveData),
    mcuHint: hw.isMcu2 ? 'mcu2' : (hw.isMcu3 ? 'mcu3' : null),
  });

  const videoCaps = (RTCRtpReceiver?.getCapabilities?.('video')?.codecs || []).map((c) => c.mimeType);
  const audioCaps = (RTCRtpReceiver?.getCapabilities?.('audio')?.codecs || []).map((c) => c.mimeType);

  const [h264Base, h264High, hevcMain, av1Main] = await Promise.all([
    checkVideoDecoder('avc1.42e01f'),
    checkVideoDecoder('avc1.640028'),
    checkVideoDecoder('hvc1.1.6.L93.B0'),
    checkVideoDecoder('av01.0.04M.08'),
  ]);

  const report = {
    ua: navigator.userAgent,
    isSecureContext: Boolean(window.isSecureContext),
    hasWebRTC: typeof window.RTCPeerConnection === 'function',
    hasDataChannel: typeof window.RTCDataChannel === 'function',
    hasMicrophoneApi: Boolean(navigator.mediaDevices?.getUserMedia),
    hasGamepadApi: typeof navigator.getGamepads === 'function',
    hdrDisplay: Boolean(window.matchMedia?.('(dynamic-range: high)')?.matches),
    dpr,
    cores,
    viewport: { innerW: window.innerWidth, innerH: window.innerHeight, streamW: vp.width, streamH: vp.height },
    hardwareProfile: hw,
    videoDecoder: { h264Base, h264High, hevcMain, av1Main },
    rtpCapabilities: [...new Set(videoCaps)],
    audioCapabilities: [...new Set(audioCaps)],
  };

  const rows = [
    ['Güvenli Bağlam (isSecureContext)', report.isSecureContext ? 'Evet' : 'Hayır', report.isSecureContext],
    ['WebRTC (RTCPeerConnection)', report.hasWebRTC ? 'Destekleniyor' : 'Yok', report.hasWebRTC],
    ['Önerilen Yayın Çözünürlüğü', `${vp.width} x ${vp.height} (DPR ${dpr})`, true],
    ['H.264 Donanım Kod Çözme', h264High.supported || h264Base.supported ? 'Evet' : 'Hayır', h264High.supported || h264Base.supported],
    ['HEVC (H.265) WebCodecs', hevcMain.supported ? 'Destekleniyor' : 'Mevcut değil', hevcMain.supported],
    ['AV1 WebCodecs', av1Main.supported ? 'Destekleniyor' : 'Mevcut değil', av1Main.supported],
    ['Ses RED (RFC 2198)', audioCaps.some((c) => c.toLowerCase() === 'audio/red') ? 'Destekleniyor' : 'Desteklenmiyor', audioCaps.some((c) => c.toLowerCase() === 'audio/red')],
    ['Mikrofon (getUserMedia)', report.hasMicrophoneApi ? 'API Var' : 'Mevcut değil', report.hasMicrophoneApi],
  ];

  if (cardsEl) {
    cardsEl.innerHTML = rows.map(([label, val, ok]) => `
      <div class="probe-card">
        <div class="probe-label">${label}</div>
        <div class="probe-val ${ok ? 'probe-ok' : 'probe-bad'}">${val}</div>
      </div>
    `).join('');
  }
  if (preEl) preEl.textContent = JSON.stringify(report, null, 2);

  try {
    const res = await fetch('/api/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    });
    if (statusEl) {
      statusEl.textContent = res.ok
        ? 'Tarayıcı yetenekleri ölçüldü ve sunucuya kaydedildi.'
        : 'Ölçüm tamamlandı (sunucu kaydı yanıt vermedi).';
    }
  } catch {
    if (statusEl) statusEl.textContent = 'Ölçüm tamamlandı (çevrimdışı mod).';
  }
}

document.getElementById('btnReprobe')?.addEventListener('click', () => {
  void runProbe();
});
void runProbe();
