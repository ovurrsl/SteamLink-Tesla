// SteamLink-Tesla Tarayıcı İstemcisi (Chrome & Tesla Chromium 148 uyumlu)
// - Hostinger yalnızca ilk WebRTC el sıkışmasını yapar; DataChannel açılınca SSE kapatılır.
// - Gamepad API (60 Hz) + isteğe bağlı Klavye/Fare DataChannel üzerinden doğrudan PC'ye akar.

const hostShelf = document.getElementById('hostShelf');
const userKeyForm = document.getElementById('userKeyForm');
const userKeyInput = document.getElementById('userKeyInput');
const btnPlay = document.getElementById('btnPlay');
const btnPin = document.getElementById('btnPin');
const btnRefresh = document.getElementById('btnRefresh');
const btnSettings = document.getElementById('btnSettings');
const statusLine = document.getElementById('statusLine');
const pillNet = document.getElementById('pillNet');
const pillPad = document.getElementById('pillPad');

const pinModal = document.getElementById('pinModal');
const pinMessage = document.getElementById('pinMessage');
const pinDisplay = document.getElementById('pinDisplay');
const pinForm = document.getElementById('pinForm');
const pinInput = document.getElementById('pinInput');
const pinError = document.getElementById('pinError');
const btnSubmitPin = document.getElementById('btnSubmitPin');
const btnClosePin = document.getElementById('btnClosePin');

const settingsModal = document.getElementById('settingsModal');
const chkKbMouse = document.getElementById('chkKbMouse');
const selQuality = document.getElementById('selQuality');

const streamView = document.getElementById('streamView');
const remoteVideo = document.getElementById('remoteVideo');
const audioOverlay = document.getElementById('audioOverlay');
const btnUnmuteOverlay = document.getElementById('btnUnmuteOverlay');
const btnMute = document.getElementById('btnMute');
const btnDisconnect = document.getElementById('btnDisconnect');
const streamStats = document.getElementById('streamStats');

const INPUT_INTERVAL_MS = 1000 / 60;
const STATS_INTERVAL_MS = 1000;
const MOUSE_MOVE_INTERVAL_MS = 8;
const USER_KEY_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const USER_KEY_STORAGE_KEY = 'sl_user_key';

let userKey = '';
let hosts = [];
let selectedHostId = null;
let pc = null;
let controlChannel = null;
let inputChannel = null;
let remoteStream = null;
let roomEs = null;
let padIntervalId = null;
let statsIntervalId = null;
let lastFramesDecoded = null;
let lastFramesTs = null;
let lastMouseMoveAt = 0;
let prevMenuButtons = [];

function sanitizeUserKey(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return USER_KEY_RE.test(trimmed) ? trimmed : '';
}

function persistUserKey(key) {
  try {
    if (key) localStorage.setItem(USER_KEY_STORAGE_KEY, key);
    else localStorage.removeItem(USER_KEY_STORAGE_KEY);
  } catch {}
}

function updateUrlUserKey(key) {
  try {
    const url = new URL(window.location.href);
    if (key) url.searchParams.set('u', key);
    else url.searchParams.delete('u');
    history.replaceState(null, '', url.toString());
  } catch {}
}

function initUserKey() {
  const params = new URLSearchParams(window.location.search);
  const urlKey = sanitizeUserKey(params.get('u'));
  let storedKey = '';
  try {
    storedKey = sanitizeUserKey(localStorage.getItem(USER_KEY_STORAGE_KEY));
  } catch {}

  userKey = urlKey || storedKey;
  if (userKey) {
    persistUserKey(userKey);
    if (userKeyInput) userKeyInput.value = userKey;
    if (!urlKey) updateUrlUserKey(userKey);
  } else {
    if (userKeyInput) userKeyInput.value = '';
    if (params.has('u')) updateUrlUserKey('');
  }
}

function loadSettings() {
  try {
    const savedKb = localStorage.getItem('steamlink.kbMouse');
    if (savedKb !== null) chkKbMouse.checked = savedKb === 'true';
    const savedQ = localStorage.getItem('steamlink.quality');
    if (savedQ && [...selQuality.options].some((o) => o.value === savedQ)) {
      selQuality.value = savedQ;
    }
  } catch {}
}

function saveSettings() {
  try {
    localStorage.setItem('steamlink.kbMouse', String(chkKbMouse.checked));
    localStorage.setItem('steamlink.quality', selQuality.value);
  } catch {}
}

function setStatus(text) {
  statusLine.textContent = text;
}

function randomHex(bytes = 16) {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isChannelOpen(ch) {
  return Boolean(ch && ch.readyState === 'open');
}

function sendControl(obj) {
  const payload = JSON.stringify(obj);
  if (isChannelOpen(controlChannel)) {
    controlChannel.send(payload);
    return true;
  }
  if (isChannelOpen(inputChannel)) {
    inputChannel.send(payload);
    return true;
  }
  return false;
}

function sendInput(obj) {
  const payload = JSON.stringify(obj);
  if (isChannelOpen(inputChannel)) {
    inputChannel.send(payload);
    return true;
  }
  if (isChannelOpen(controlChannel)) {
    controlChannel.send(payload);
    return true;
  }
  return false;
}

async function refreshHosts() {
  if (!userKey) {
    hosts = [];
    selectedHostId = null;
    btnPlay.disabled = true;
    btnPin.disabled = true;
    pillNet.textContent = 'Ağ: Kod Gerekli';
    pillNet.classList.remove('ok');
    hostShelf.innerHTML = `
      <div class="host-card prompt-card">
        <div class="host-icon">🔑</div>
        <div class="host-name">Kullanıcı Kodu Gerekli</div>
        <div class="host-meta">PC köprüsündeki kodu üstte girin veya ?u=KOD linkiyle açın</div>
      </div>`;
    setStatus('Devam etmek için PC köprüsündeki Kullanıcı Kodunu üstte girin.');
    return;
  }

  setStatus('Bilgisayarlar aranıyor...');
  try {
    const r = await fetch(`/api/hosts?u=${encodeURIComponent(userKey)}`, { cache: 'no-store' });
    const data = await r.json();
    hosts = data.hosts || [];
    renderHosts();
    pillNet.textContent = `Ağ: ${hosts.length} PC bulundu`;
    pillNet.classList.toggle('ok', hosts.length > 0);
    setStatus(hosts.length ? '' : 'Açık PC bulunamadı. Windows bilgisayarda pc-bridge (node bridge.mjs) çalıştırın.');
  } catch (e) {
    setStatus('Sunucuya erişilemedi: ' + e.message);
  }
}

function renderHosts() {
  if (!hosts.length) {
    selectedHostId = null;
    btnPlay.disabled = true;
    btnPin.disabled = true;
    hostShelf.innerHTML = `
      <div class="host-card">
        <div class="host-icon">🖥️</div>
        <div class="host-name">Bilgisayar Bulunamadı</div>
        <div class="host-meta">PC'de bridge.mjs başlatın</div>
      </div>`;
    return;
  }
  if (!selectedHostId || !hosts.some((h) => h.hostId === selectedHostId)) {
    selectedHostId = hosts[0].hostId;
  }
  btnPlay.disabled = false;
  btnPin.disabled = false;
  hostShelf.innerHTML = hosts.map((h) => `
    <div class="host-card ${h.hostId === selectedHostId ? 'selected' : ''}" data-id="${escapeHtml(h.hostId)}">
      <div class="host-icon">🖥️</div>
      <div class="host-name">${escapeHtml(h.name || 'Windows PC')}</div>
      <div class="host-meta ${h.steamFound ? 'ready' : ''}">
        ${h.steamFound ? '● Steam Hazır' : '○ Steam Bekleniyor'}
      </div>
    </div>`).join('');

  hostShelf.querySelectorAll('.host-card').forEach((el) => {
    el.addEventListener('click', () => {
      selectedHostId = el.dataset.id;
      renderHosts();
    });
  });
}

function openPinModal({ message, pin } = {}) {
  pinMessage.textContent =
    message || 'Evdeki bilgisayarınızda Steam penceresinde görünen 4 haneli PIN kodunu girin:';
  pinError.textContent = '';

  if (pin) {
    pinDisplay.textContent = String(pin);
    pinDisplay.hidden = false;
    pinInput.hidden = true;
    btnSubmitPin.hidden = true;
  } else {
    pinDisplay.hidden = true;
    pinInput.hidden = false;
    btnSubmitPin.hidden = false;
    btnSubmitPin.disabled = !isChannelOpen(controlChannel) && !isChannelOpen(inputChannel);
    pinInput.value = '';
    setTimeout(() => pinInput.focus(), 50);
  }

  streamView.classList.remove('active');
  pinModal.classList.add('open');
}

function closePinModal() {
  pinModal.classList.remove('open');
  pinError.textContent = '';
  btnSubmitPin.disabled = false;
}

function handleDataChannelMessage(raw) {
  let msg;
  try {
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    msg = JSON.parse(text);
  } catch {
    return;
  }
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'pin_required') {
    openPinModal({
      message: msg.message || (msg.host ? `${msg.host} için 4 haneli Steam PIN kodunu girin:` : undefined),
      pin: msg.pin,
    });
    return;
  }

  if (msg.type === 'pin_ok') {
    pinInput.value = '';
    closePinModal();
    setStatus(msg.host ? `${msg.host} ile eşleştirme başarılı.` : 'Eşleştirme başarılı.');
    if (pc && (pc.connectionState === 'connected' || (remoteStream && remoteStream.getTracks().length > 0))) {
      streamView.classList.add('active');
    }
    return;
  }

  if (msg.type === 'pin_error') {
    if (!pinModal.classList.contains('open')) openPinModal();
    btnSubmitPin.disabled = false;
    pinError.textContent = msg.error || 'PIN doğrulanamadı. Tekrar deneyin.';
    pinInput.focus();
    pinInput.select();
  }
}

function attachChannelHandlers(ch) {
  ch.onopen = () => {
    if (roomEs) {
      roomEs.close();
      roomEs = null;
    }
    if (pinModal.classList.contains('open') && !pinInput.hidden) {
      btnSubmitPin.disabled = false;
      pinError.textContent = '';
    }
    startInputLoop();
    startStatsLoop();
  };
  ch.onmessage = (ev) => handleDataChannelMessage(ev.data);
}

function updateMuteUi() {
  btnMute.textContent = remoteVideo.muted ? '🔇' : '🔊';
  btnMute.setAttribute('aria-label', remoteVideo.muted ? 'Sesi Aç' : 'Sesi Kapat');
}

async function attemptVideoPlayback() {
  if (!remoteVideo.srcObject) return;
  try {
    remoteVideo.muted = false;
    await remoteVideo.play();
    audioOverlay.hidden = true;
  } catch {
    // Tarayıcı (özellikle Tesla Chromium / Chrome) otomatik sesi engellediyse sessiz başlatıp dokunma katmanı göster.
    try {
      remoteVideo.muted = true;
      await remoteVideo.play();
    } catch {}
    audioOverlay.hidden = false;
  }
  updateMuteUi();
}

async function unmuteFromUserGesture() {
  try {
    remoteVideo.muted = false;
    remoteVideo.volume = 1;
    await remoteVideo.play();
    audioOverlay.hidden = true;
  } catch (e) {
    setStatus('Ses/video başlatılamadı: ' + e.message);
  }
  updateMuteUi();
}

function attachIncomingTrack(ev) {
  try {
    if (ev.receiver) {
      if ('playoutDelayHint' in ev.receiver) ev.receiver.playoutDelayHint = 0;
      if ('jitterBufferTarget' in ev.receiver) ev.receiver.jitterBufferTarget = 0;
    }
  } catch {}
  if (!remoteStream) remoteStream = new MediaStream();
  const tracks = ev.streams && ev.streams[0] ? ev.streams[0].getTracks() : [ev.track];
  for (const track of tracks) {
    if (track && !remoteStream.getTracks().some((t) => t.id === track.id)) {
      remoteStream.addTrack(track);
    }
  }
  if (remoteVideo.srcObject !== remoteStream) {
    remoteVideo.srcObject = remoteStream;
  }
  if (ev.track && ev.track.kind === 'video' && !pinModal.classList.contains('open')) {
    streamView.classList.add('active');
  }
  attemptVideoPlayback();
}

async function startStatsLoop() {
  if (statsIntervalId) return;
  lastFramesDecoded = null;
  lastFramesTs = null;

  const update = async () => {
    if (!pc) return;
    const iceState = pc.iceConnectionState || pc.connectionState || 'unknown';
    let rttText = '--';
    let resText = remoteVideo.videoWidth && remoteVideo.videoHeight
      ? `${remoteVideo.videoWidth}x${remoteVideo.videoHeight}`
      : '--';
    let fpsText = '--';

    try {
      const report = await pc.getStats();
      for (const s of report.values()) {
        if (s.type === 'candidate-pair' && (s.nominated || s.state === 'succeeded') && s.currentRoundTripTime != null) {
          rttText = `${Math.round(s.currentRoundTripTime * 1000)} ms`;
        }
        if (s.type === 'inbound-rtp' && (s.kind === 'video' || s.mediaType === 'video')) {
          if (s.frameWidth && s.frameHeight) {
            resText = `${s.frameWidth}x${s.frameHeight}`;
          }
          if (s.framesPerSecond != null) {
            fpsText = `${Math.round(s.framesPerSecond)} fps`;
          } else if (typeof s.framesDecoded === 'number') {
            if (lastFramesDecoded !== null && lastFramesTs !== null && s.timestamp > lastFramesTs) {
              const fps = ((s.framesDecoded - lastFramesDecoded) * 1000) / (s.timestamp - lastFramesTs);
              fpsText = `${Math.max(0, Math.round(fps))} fps`;
            }
            lastFramesDecoded = s.framesDecoded;
            lastFramesTs = s.timestamp;
          }
        }
      }
    } catch {}

    streamStats.textContent = `ICE: ${iceState} | RTT: ${rttText} | ${resText} @ ${fpsText}`;
  };

  await update();
  statsIntervalId = setInterval(update, STATS_INTERVAL_MS);
}

async function startWebRtcSession(mode = 'stream') {
  if (!userKey) {
    setStatus('Önce geçerli bir Kullanıcı Kodu girin.');
    userKeyInput?.focus();
    return;
  }
  if (!selectedHostId) {
    setStatus('Önce bir bilgisayar seçin.');
    return;
  }
  cleanupConnection();

  const roomId = randomHex(16);
  setStatus('Doğrudan WebRTC P2P bağlantısı kuruluyor...');
  streamStats.textContent = 'ICE: bağlanıyor | RTT: -- | --';

  remoteStream = new MediaStream();
  pc = new RTCPeerConnection({
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ],
  });

  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.addTransceiver('audio', { direction: 'recvonly' });

  controlChannel = pc.createDataChannel('control', { ordered: true });
  inputChannel = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
  attachChannelHandlers(controlChannel);
  attachChannelHandlers(inputChannel);

  pc.ondatachannel = (ev) => {
    if (!ev.channel) return;
    if (ev.channel.label === 'control' && !controlChannel) controlChannel = ev.channel;
    if (ev.channel.label === 'input' && !inputChannel) inputChannel = ev.channel;
    attachChannelHandlers(ev.channel);
  };

  pc.ontrack = attachIncomingTrack;

  pc.onicecandidate = async (ev) => {
    if (ev.candidate) {
      await fetch('/api/room/signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, from: 'client', type: 'ice', payload: ev.candidate }),
      }).catch(() => {});
    }
  };

  pc.oniceconnectionstatechange = () => {
    if (!pc) return;
    if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
      if (mode === 'stream') streamView.classList.add('active');
      setStatus('');
    }
  };

  pc.onconnectionstatechange = () => {
    if (!pc) return;
    if (pc.connectionState === 'connected') {
      if (mode === 'stream') streamView.classList.add('active');
      setStatus('');
      startStatsLoop();
    } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
      setStatus('WebRTC bağlantısı koptu (' + pc.connectionState + ')');
    }
  };

  const pendingIce = [];
  let remoteReady = false;
  roomEs = new EventSource(`/api/room/events?roomId=${roomId}&role=client`);
  roomEs.addEventListener('signal', async (ev) => {
    if (!pc) return;
    const msg = JSON.parse(ev.data);
    if (msg.type === 'answer') {
      await pc.setRemoteDescription(msg.payload);
      remoteReady = true;
      while (pendingIce.length > 0) {
        try { await pc.addIceCandidate(pendingIce.shift()); } catch {}
      }
    } else if (msg.type === 'ice' && msg.payload) {
      if (!remoteReady) {
        pendingIce.push(msg.payload);
      } else {
        try { await pc.addIceCandidate(msg.payload); } catch {}
      }
    } else if (msg.type === 'pin_code') {
      openPinModal({ pin: msg.payload?.pin });
    } else if (msg.type === 'pin_result') {
      if (msg.payload?.ok) {
        closePinModal();
        setStatus('✓ Steam başarıyla eşleştirildi! Artık Oynamaya Başla diyebilirsiniz.');
      } else {
        pinError.textContent = msg.payload?.error || 'Eşleştirme hatası';
        setStatus('Eşleştirme hatası: ' + (msg.payload?.error || 'bilinmeyen hata'));
      }
    }
  });

  await fetch('/api/session/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userKey,
      hostId: selectedHostId,
      roomId,
      mode,
      quality: selQuality.value,
    }),
  });

  if (mode === 'pair') return;

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await fetch('/api/room/signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId, from: 'client', type: 'offer', payload: offer }),
  });
}

function getActiveGamepads() {
  if (!navigator.getGamepads) return [];
  return [...navigator.getGamepads()].filter(Boolean);
}

function updateGamepadPill(pads) {
  if (pads.length > 0) {
    pillPad.textContent = 'Kol: ' + pads[0].id.slice(0, 22);
    pillPad.classList.add('ok');
  } else {
    pillPad.textContent = 'Kol: Bağlı Değil';
    pillPad.classList.remove('ok');
  }
}

function startInputLoop() {
  if (padIntervalId) clearInterval(padIntervalId);
  padIntervalId = setInterval(() => {
    const pads = getActiveGamepads();
    updateGamepadPill(pads);
    if (pads.length === 0 || pinModal.classList.contains('open')) return;
    if (!isChannelOpen(inputChannel) && !isChannelOpen(controlChannel)) return;

    const g = pads[0];
    sendInput({
      type: 'gamepad',
      buttons: g.buttons.map((b) => Math.round(b.value * 1000) / 1000),
      axes: g.axes.map((v) => Math.round(v * 1000) / 1000),
      ts: Math.round(performance.now()),
    });
  }, INPUT_INTERVAL_MS);
}

// Ana menüde A/X/Y/B kumanda kısayolları ve kol algılama
setInterval(() => {
  const pads = getActiveGamepads();
  updateGamepadPill(pads);
  if (streamView.classList.contains('active') || pads.length === 0) {
    prevMenuButtons = [];
    return;
  }
  const cur = pads[0].buttons.map((b) => Boolean(b.pressed));
  const justPressed = (idx) => Boolean(cur[idx] && !prevMenuButtons[idx]);

  if (justPressed(1)) {
    if (pinModal.classList.contains('open')) closePinModal();
    else if (settingsModal.classList.contains('open')) settingsModal.classList.remove('open');
  } else if (!pinModal.classList.contains('open') && !settingsModal.classList.contains('open')) {
    if (justPressed(0) && !btnPlay.disabled) startWebRtcSession('stream');
    if (justPressed(2)) settingsModal.classList.add('open');
    if (justPressed(3)) refreshHosts();
  }
  prevMenuButtons = cur;
}, 120);

function isStreamingInputActive() {
  return (
    streamView.classList.contains('active') &&
    chkKbMouse.checked &&
    !pinModal.classList.contains('open')
  );
}

function getNormalizedVideoCoords(clientX, clientY) {
  const rect = remoteVideo.getBoundingClientRect();
  if (!rect.width || !rect.height) return { x: 0, y: 0 };

  let left = rect.left;
  let top = rect.top;
  let width = rect.width;
  let height = rect.height;

  const vw = remoteVideo.videoWidth;
  const vh = remoteVideo.videoHeight;
  if (vw > 0 && vh > 0) {
    const videoRatio = vw / vh;
    const boxRatio = rect.width / rect.height;
    if (videoRatio > boxRatio) {
      height = rect.width / videoRatio;
      top = rect.top + (rect.height - height) / 2;
    } else {
      width = rect.height * videoRatio;
      left = rect.left + (rect.width - width) / 2;
    }
  }

  const nx = Math.min(1, Math.max(0, (clientX - left) / width));
  const ny = Math.min(1, Math.max(0, (clientY - top) / height));
  return {
    x: Math.round(nx * 10000) / 10000,
    y: Math.round(ny * 10000) / 10000,
  };
}

// Klavye ve Fare olayları (isteğe bağlı)
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (pinModal.classList.contains('open')) { closePinModal(); return; }
    if (settingsModal.classList.contains('open')) { settingsModal.classList.remove('open'); return; }
  }
  if (!isStreamingInputActive()) return;
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  e.preventDefault();
  sendInput({ type: 'key', action: 'down', code: e.code, key: e.key });
});

window.addEventListener('keyup', (e) => {
  if (!isStreamingInputActive()) return;
  e.preventDefault();
  sendInput({ type: 'key', action: 'up', code: e.code, key: e.key });
});

remoteVideo.addEventListener('mousemove', (e) => {
  if (!isStreamingInputActive()) return;
  const now = performance.now();
  if (now - lastMouseMoveAt < MOUSE_MOVE_INTERVAL_MS) return;
  lastMouseMoveAt = now;
  const { x, y } = getNormalizedVideoCoords(e.clientX, e.clientY);
  sendInput({ type: 'mouse', action: 'move', x, y });
});

remoteVideo.addEventListener('mousedown', (e) => {
  if (!isStreamingInputActive()) return;
  const { x, y } = getNormalizedVideoCoords(e.clientX, e.clientY);
  sendInput({ type: 'mouse', action: 'down', button: e.button, x, y });
});

remoteVideo.addEventListener('mouseup', (e) => {
  if (!isStreamingInputActive()) return;
  const { x, y } = getNormalizedVideoCoords(e.clientX, e.clientY);
  sendInput({ type: 'mouse', action: 'up', button: e.button, x, y });
});

remoteVideo.addEventListener('wheel', (e) => {
  if (!isStreamingInputActive()) return;
  e.preventDefault();
  sendInput({ type: 'mouse', action: 'wheel', dx: Math.round(e.deltaX), dy: Math.round(e.deltaY) });
}, { passive: false });

remoteVideo.addEventListener('contextmenu', (e) => {
  if (streamView.classList.contains('active')) e.preventDefault();
});

function cleanupConnection() {
  if (padIntervalId) { clearInterval(padIntervalId); padIntervalId = null; }
  if (statsIntervalId) { clearInterval(statsIntervalId); statsIntervalId = null; }
  if (roomEs) { roomEs.close(); roomEs = null; }
  if (controlChannel) { try { controlChannel.close(); } catch {} controlChannel = null; }
  if (inputChannel) { try { inputChannel.close(); } catch {} inputChannel = null; }
  if (pc) { try { pc.close(); } catch {} pc = null; }
  if (remoteStream) {
    for (const t of remoteStream.getTracks()) {
      try { t.stop(); } catch {}
    }
    remoteStream = null;
  }
  remoteVideo.srcObject = null;
  remoteVideo.muted = false;
  audioOverlay.hidden = true;
  streamView.classList.remove('active');
  updateMuteUi();
}

window.addEventListener('gamepadconnected', () => updateGamepadPill(getActiveGamepads()));
window.addEventListener('gamepaddisconnected', () => updateGamepadPill(getActiveGamepads()));

pinInput.addEventListener('input', () => {
  pinInput.value = pinInput.value.replace(/\D/g, '').slice(0, 4);
  pinError.textContent = '';
});

pinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const pin = pinInput.value.trim();
  if (!/^\d{4}$/.test(pin)) {
    pinError.textContent = 'Lütfen 4 haneli sayısal PIN girin.';
    pinInput.focus();
    return;
  }
  if (!sendControl({ type: 'pin_submit', pin })) {
    pinError.textContent = 'PC bağlantısı henüz hazır değil, birkaç saniye bekleyin.';
    return;
  }
  pinError.textContent = '';
  btnSubmitPin.disabled = true;
});

btnPlay.addEventListener('click', () => startWebRtcSession('stream'));
btnPin.addEventListener('click', () => {
  openPinModal({
    message: 'PC köprüsüne bağlanılıyor. Steam’de görünen 4 haneli PIN kodunu girin:',
  });
  startWebRtcSession('pair');
});
btnRefresh.addEventListener('click', refreshHosts);
btnSettings.addEventListener('click', () => settingsModal.classList.add('open'));
btnClosePin.addEventListener('click', closePinModal);
document.getElementById('btnCloseSettings').addEventListener('click', () => {
  saveSettings();
  settingsModal.classList.remove('open');
});
chkKbMouse.addEventListener('change', saveSettings);
selQuality.addEventListener('change', saveSettings);

btnUnmuteOverlay.addEventListener('click', unmuteFromUserGesture);
btnMute.addEventListener('click', () => {
  if (remoteVideo.muted) {
    unmuteFromUserGesture();
  } else {
    remoteVideo.muted = true;
    updateMuteUi();
  }
});
btnDisconnect.addEventListener('click', cleanupConnection);

userKeyForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = userKeyInput?.value ?? '';
  if (!raw.trim()) {
    userKey = '';
    hosts = [];
    selectedHostId = null;
    persistUserKey('');
    updateUrlUserKey('');
    refreshHosts();
    return;
  }
  const valid = sanitizeUserKey(raw);
  if (!valid) {
    setStatus('Geçersiz Kullanıcı Kodu (3-48 karakter: harf, rakam, - veya _)');
    userKeyInput?.focus();
    return;
  }
  userKey = valid;
  if (userKeyInput) userKeyInput.value = userKey;
  selectedHostId = null;
  hosts = [];
  persistUserKey(userKey);
  updateUrlUserKey(userKey);
  refreshHosts();
});

initUserKey();
loadSettings();
updateMuteUi();
refreshHosts();
setInterval(refreshHosts, 15_000);
