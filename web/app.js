import {
  controllerLabel,
  detectControllerKind,
  detectDetailedControllerKind,
  encodeGamepadPayload,
  hintFaces,
  normalizeGamepad,
  playGamepadRumble,
} from './gamepad-map.js';
import { DualSenseHidManager } from './dualsense-hid.js';
import { detectTeslaHardware, probeGpuRenderer, viewportToStreamSize } from './stream-prefs.js';
import { createWebCodecsPlayer } from './webcodecs-player.js';
import {
  applyVendorTheme,
  syncVendorStatusRows,
  syncVendorControllerGlyphs,
  syncVendorMuteIcon,
  syncVendorMouseUi,
  syncVendorOverlayQuick,
} from './theme.js';
import { initOfficialScreens } from './steamlink-screens.js';

// SteamLink-Tesla Tarayıcı İstemcisi v0.7.0
// - QSS 1:1 ekran akışı (#slScreenHost) + CPanelDialog (#cpDialog) + CControllerOverlay
// - 3 katmanlı girdi: WebHID DualSense -> Standart Gamepad API (otomatik geri dönüş + tekilleştirme) -> Dokunmatik Kontrolcü

const btnPlay = document.getElementById('btnPlay');
const btnSettings = document.getElementById('btnSettings');
const btnHelp = document.getElementById('btnHelp');
const statusLine = document.getElementById('statusLine');

const streamView = document.getElementById('streamView');
const remoteVideo = document.getElementById('remoteVideo');
const webcodecsCanvas = document.getElementById('webcodecsCanvas');
const remoteAudio = document.getElementById('remoteAudio');
const audioOverlay = document.getElementById('audioOverlay');
const btnUnmuteOverlay = document.getElementById('btnUnmuteOverlay');
const btnTouchToggle = document.getElementById('btnTouchToggle');
const btnMute = document.getElementById('btnMute');
const btnDisconnect = document.getElementById('btnDisconnect');
const btnMouseMode = document.getElementById('btnMouseMode');
const btnMouseSpeed = document.getElementById('btnMouseSpeed');
const btnOverlayQuick = document.getElementById('btnOverlayQuick');
const streamStats = document.getElementById('streamStats');

const touchController = document.getElementById('touchController');
const touchStickLeft = document.getElementById('touchStickLeft');
const touchStickRight = document.getElementById('touchStickRight');
const touchDpad = document.getElementById('touchDpad');

const STATS_INTERVAL_MS = 1000;
const MENU_POLL_INTERVAL_MS = 50;
const MENU_REPEAT_INITIAL_MS = 340;
const MENU_REPEAT_STEP_MS = 140;
const USER_KEY_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const USER_KEY_STORAGE_KEY = 'sl_user_key';

const TESLA_HW = detectTeslaHardware(
  navigator.userAgent,
  window.devicePixelRatio || 1,
  navigator.hardwareConcurrency || 0,
  {
    width: window.innerWidth,
    height: window.innerHeight,
    deviceMemory: navigator.deviceMemory || 0,
    coarsePointer: Boolean(window.matchMedia?.('(pointer: coarse)')?.matches),
    gpuRenderer: probeGpuRenderer(),
  },
);

function getViewportOptions() {
  return {
    dpr: window.devicePixelRatio || 1,
    dataSaver: Boolean(navigator.connection?.saveData),
    mcuHint: TESLA_HW.isMcu2 ? 'mcu2' : (TESLA_HW.isMcu3 ? 'mcu3' : null),
  };
}

let officialScreens = null;
let userKey = '';
let hosts = [];
let selectedHostId = null;
let pc = null;
let controlChannel = null;
let inputChannel = null;
let videoDataChannel = null;
let webcodecsPlayer = null;
let videoStream = null;
let audioStream = null;
let micStream = null;
let roomEs = null;
let padRafId = null;
let statsIntervalId = null;
let disconnectedIceTimer = null;
let connectTimeoutTimer = null;
let lastFramesDecoded = null;
let lastFramesTs = null;
let lastAudioJbDelay = null;
let lastAudioJbCount = null;
let prevPacketsLost = null;
let prevPacketsReceived = null;
let prevFreezeCount = null;
let adaptiveJitterFloorMs = 0;
let lastFreezeAt = 0;
let lastRumbleAt = 0;
let hadGamepadInput = false;
let streamHandoff = false;
let pendingDeviceApproval = false;
let currentRoomId = null;
let selectedGameId = null;
let activePadKind = 'generic';
let lastPadRowKind = 'gamepad';
let lastNetKind = 'wifi';
const lastSlotPadState = new Map();
let lastBytesReceived = null;
let lastBytesTs = null;
let spectatorActive = false;
let mouseModeEnabled = false;
let mouseSpeed = 1;
const pendingPings = new Map();

// Dokunmatik kontrolcü durumu
let touchManualOverride = null;
const touchButtons = new Float32Array(19);
const touchAxes = [0, 0, 0, 0];

// Gamepad menü navigasyonu durumu
let prevMenuButtons = [];
let activeMenuDir = null;
let menuDirNextAt = 0;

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

function updateUrlUserKey() {
  // Temiz URL politikası: adres çubuğuna ?u= veya kod eklenmez.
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
  }
  if (params.has('u') || params.has('steam_token') || params.has('claim')) {
    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('u');
      cleanUrl.searchParams.delete('steam_token');
      cleanUrl.searchParams.delete('steam_user');
      cleanUrl.searchParams.delete('claim');
      history.replaceState(null, '', cleanUrl.pathname + (cleanUrl.search ? cleanUrl.search : ''));
    } catch {}
  }
  fetch('/api/auth/me', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d?.ok && d.user?.username) {
        try { localStorage.setItem('steamlink.accountUser', d.user.username); } catch {}
      }
      void refreshHosts();
    })
    .catch(() => {});
}

function getQssPrefs() {
  return officialScreens?.getPrefs?.() || window.__slQssPrefs || {};
}

function getEffectiveQualityParam() {
  const qp = getQssPrefs();
  const vpOpts = getViewportOptions();
  let w, h;
  if (qp.resLimit && qp.resLimit !== 'auto' && qp.resLimit.includes('x')) {
    [w, h] = qp.resLimit.split('x').map(Number);
  } else if (qp.customResW && qp.customResH && qp.resLimit !== 'auto') {
    w = Number(qp.customResW);
    h = Number(qp.customResH);
  } else {
    const vp = viewportToStreamSize(window.innerWidth, window.innerHeight, vpOpts);
    w = vp.width;
    h = vp.height;
  }
  const fps = qp.fpsLimit && qp.fpsLimit !== 'auto'
    ? Math.round(Number(qp.fpsLimit))
    : (qp.customFps > 0 ? Math.round(Number(qp.customFps)) : 60);

  let defaultMbps = 20;
  if (qp.videoQuality === 'Hızlı') defaultMbps = 15;
  else if (qp.videoQuality === 'Güzel') defaultMbps = 35;

  const kbps = qp.customBandwidthMbps > 0
    ? Math.round(qp.customBandwidthMbps * 1000)
    : (qp.bandwidthLimit && qp.bandwidthLimit !== 'auto' && qp.bandwidthLimit !== 'Sınırsız'
      ? Math.round(Number(qp.bandwidthLimit) * 1000)
      : defaultMbps * 1000);
  return `${w}x${h}@${fps}:${kbps}`;
}

function getDeviceKey() {
  const existing = localStorage.getItem('steamlink.deviceKey');
  if (existing && /^[a-zA-Z0-9_-]{6,80}$/.test(existing)) return existing;
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const key = `dev-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  localStorage.setItem('steamlink.deviceKey', key);
  return key;
}

function setStatus(text) {
  if (statusLine) statusLine.textContent = text || '';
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

function sendInput(data) {
  const payload = (data instanceof Uint8Array || data instanceof ArrayBuffer)
    ? data
    : JSON.stringify(data);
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

// --- DualSense WebHID + Standart Gamepad API Yöneticisi ---
const hidManager = new DualSenseHidManager({
  onInput: (snap) => {
    if (!snap) return;
    if (snap.slot === 0 && activePadKind !== (snap.controllerKind || 'dualsense')) {
      activePadKind = snap.controllerKind || 'dualsense';
      applyHintFaces(activePadKind);
    }
    const qp = getQssPrefs();
    const canSend = pc
      && !officialScreens?.isDialogOpen?.()
      && qp.inputEnabled !== 'Devre dışı'
      && (isChannelOpen(inputChannel) || isChannelOpen(controlChannel))
      && !streamHandoff;
    if (canSend) {
      sendSlotState(snap, false);
    }
  },
  onStatus: () => {
    updateGamepadPill(getRawGamepads());
    officialScreens?.refresh?.();
  },
  onDisconnect: () => {
    lastSlotPadState.clear();
    updateGamepadPill(getRawGamepads());
    updateTouchControllerVisibility();
    officialScreens?.refresh?.();
  },
});

if (hidManager.isSupported()) {
  hidManager.autoReconnect()
    .then(() => {
      updateGamepadPill(getRawGamepads());
      officialScreens?.refresh?.();
    })
    .catch(() => {});
}

// --- Ses Sinki & Düşük Gecikme ---
function getExplicitBufferMs() {
  const buf = getQssPrefs().audioBuffer;
  if (buf === '10 ms') return 10;
  if (buf === '20 ms') return 20;
  if (buf === '30 ms') return 30;
  if (buf === '40 ms') return 40;
  return null;
}

function applyReceiverLatencyHints() {
  if (!pc || !pc.getReceivers) return;
  const explicitMs = getExplicitBufferMs();
  const targetMs = explicitMs === null ? adaptiveJitterFloorMs : explicitMs;
  for (const receiver of pc.getReceivers()) {
    try {
      if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = targetMs / 1000;
      if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = targetMs;
    } catch {}
  }
}

function isAudioEnabledPref() {
  const qp = getQssPrefs();
  return qp.audioEnabled !== false && qp.audioMode !== 'Devre dışı';
}

function getVolumePref() {
  const v = Number(getQssPrefs().volume ?? 100);
  return Math.min(1, Math.max(0, (Number.isFinite(v) ? v : 100) / 100));
}

function updateMuteUi() {
  const isMuted = remoteAudio.muted || !isAudioEnabledPref();
  btnMute.textContent = isMuted ? '🔇' : '🔊';
  btnMute.setAttribute('aria-label', isMuted ? 'Sesi Aç' : 'Sesi Kapat');
  syncVendorMuteIcon(isMuted);
}

let audioGesturePrimed = false;
function primeAudioAutoplay() {
  if (audioGesturePrimed || !remoteAudio) return;
  audioGesturePrimed = true;
  if (!remoteAudio.srcObject) {
    const prevMuted = remoteAudio.muted;
    remoteAudio.muted = true;
    const p = remoteAudio.play?.();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (!remoteAudio.srcObject) {
          remoteAudio.pause?.();
          remoteAudio.muted = prevMuted;
        }
      }).catch(() => {
        remoteAudio.muted = prevMuted;
      });
    } else {
      remoteAudio.muted = prevMuted;
    }
  }
}
window.addEventListener('pointerdown', primeAudioAutoplay, { capture: true, passive: true });
window.addEventListener('keydown', primeAudioAutoplay, { capture: true, passive: true });

function applyAudioSettings({ sendDc = true } = {}) {
  const vol = getVolumePref();
  remoteVideo.muted = true;
  remoteAudio.volume = vol;

  const enabled = isAudioEnabledPref();
  if (!enabled) {
    remoteAudio.muted = true;
    audioOverlay.hidden = true;
  } else if (remoteAudio.srcObject && streamView.classList.contains('active')) {
    remoteAudio.muted = false;
    remoteAudio.play().catch(() => {
      audioOverlay.hidden = false;
    });
  }
  if (sendDc) sendControl({ type: 'audio_mute', muted: !enabled });
  applyReceiverLatencyHints();
  updateMuteUi();
}

// --- Host Keşfi & Render ---
function accountToken() {
  try { return localStorage.getItem('steamlink.accountToken') || ''; } catch { return ''; }
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = accountToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { credentials: 'same-origin', ...options, headers });
}

function setHomeRow(nameId, markId, label, ok, subLabel = null, padKindOverride = null, netKindOverride = null) {
  const name = document.getElementById(nameId);
  const mark = document.getElementById(markId);
  const subMap = { rowHostName: 'rowHostSub', rowPadName: 'rowPadSub', rowNetName: 'rowNetSub' };
  const subEl = document.getElementById(subMap[nameId] || '');
  if (name) name.textContent = label;
  if (subEl && subLabel !== null) subEl.textContent = subLabel;
  if (mark) {
    mark.classList.toggle('ok', Boolean(ok));
    mark.classList.toggle('bad', !ok);
    mark.classList.toggle('alert', !ok);
  }
  if (markId === 'rowHostMark') syncVendorStatusRows({ hostOk: Boolean(ok) });
  else if (markId === 'rowPadMark') {
    if (padKindOverride) lastPadRowKind = padKindOverride;
    syncVendorStatusRows({ padOk: Boolean(ok), padKind: lastPadRowKind });
  } else if (markId === 'rowNetMark') {
    if (netKindOverride) lastNetKind = netKindOverride;
    const netBtn = document.getElementById('btnNetRow');
    if (netBtn) netBtn.dataset.netKind = lastNetKind;
    syncVendorStatusRows({ netOk: Boolean(ok), netKind: lastNetKind });
  }
}

function detectNetworkTransport() {
  if (navigator.onLine === false) {
    return { kind: 'offline', label: 'Bağlantı Yok', sub: 'Ağ bağlantısını kontrol edin', ok: false };
  }
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
  const rawType = String(conn?.type || '').toLowerCase();
  const effType = String(conn?.effectiveType || '').toLowerCase();
  const rtt = Number(conn?.rtt || 0);
  const downlink = Number(conn?.downlink || 0);
  const isTesla = TESLA_HW.isTesla || /tesla|qtcarbrowser/i.test(navigator.userAgent || '');

  if (rawType === 'cellular') {
    const tag = effType ? effType.toUpperCase() : 'LTE';
    return { kind: 'lte', label: 'LTE / Hücresel', sub: `${tag} • Ağ testi için dokunun`, ok: true };
  }
  if (rawType === 'ethernet') {
    return { kind: 'ethernet', label: 'Ethernet Bağlantısı', sub: 'Kablolu ağ • Ağ testi için dokunun', ok: true };
  }
  if (rawType === 'wifi') {
    return { kind: 'wifi', label: 'Wi-Fi Bağlantısı', sub: 'Kablosuz ağ • Ağ testi için dokunun', ok: true };
  }
  if (isTesla && (effType === '2g' || effType === '3g' || effType === '4g') && rtt >= 50 && downlink > 0 && downlink <= 15) {
    return { kind: 'lte', label: 'LTE / Hücresel', sub: `${effType.toUpperCase()} • Ağ testi için dokunun`, ok: true };
  }
  return { kind: 'wifi', label: 'İyi Bağlantı', sub: 'Ağ testi için dokunun', ok: true };
}

function updateNetworkRow() {
  const net = detectNetworkTransport();
  setHomeRow('rowNetName', 'rowNetMark', net.label, net.ok, net.sub, null, net.kind);
}

async function refreshHosts() {
  if (new URLSearchParams(location.search).get('ekran')) return;
  const token = accountToken();

  setStatus('');
  try {
    const hostsUrl = userKey ? `/api/hosts?u=${encodeURIComponent(userKey)}` : '/api/hosts';
    const r = token
      ? await apiFetch(hostsUrl, { cache: 'no-store' })
      : await fetch(hostsUrl, { cache: 'no-store', credentials: 'same-origin' });
    const data = await r.json();
    hosts = data.hosts || [];
    renderHosts();
    if (!hosts.length) {
      setStatus('Başlamak için Diğer Bilgisayar üzerinden 4 haneli Steam PIN ile eşleştirin.');
    }
  } catch {
    setStatus('Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edin.');
  }
}

function renderHosts() {
  if (!hosts.length) {
    selectedHostId = null;
    setHomeRow('rowHostName', 'rowHostMark', 'Bilgisayar Yok', false, 'Bilgisayar eşleştirmek için dokunun');
    updateNetworkRow();
    const gamesRow = document.getElementById('slHomeGames');
    if (gamesRow) { gamesRow.innerHTML = ''; gamesRow.hidden = true; }
    officialScreens?.refresh?.();
    return;
  }
  if (!selectedHostId || !hosts.some((h) => h.hostId === selectedHostId)) {
    selectedHostId = hosts[0].hostId;
  }
  const current = hosts.find((h) => h.hostId === selectedHostId);
  const ready = Boolean(current?.steamFound);
  setHomeRow(
    'rowHostName',
    'rowHostMark',
    current?.name || 'Bilgisayar',
    ready,
    ready ? 'Steam hazır — oynamak için dokunun' : "Steam'e erişilemiyor — bilgisayarınızı kontrol edin",
  );
  updateNetworkRow();
  renderHomeGames();
  officialScreens?.refresh?.();
}

function renderHomeGames() {
  const gamesRow = document.getElementById('slHomeGames');
  if (!gamesRow) return;
  const qp = getQssPrefs();
  if (qp.gameShortcuts === 'Devre dışı') {
    gamesRow.hidden = true;
    gamesRow.innerHTML = '';
    return;
  }
  const host = hosts.find((item) => item.hostId === selectedHostId);
  const games = host?.games || [];
  if (!host) {
    gamesRow.hidden = true;
    gamesRow.innerHTML = '';
    return;
  }
  gamesRow.hidden = false;
  const cards = [
    `<button type="button" class="sl-home-game-btn ${selectedGameId ? '' : 'selected'}" data-home-game="">Masaüstü</button>`,
    ...games.slice(0, 10).map((g) => `
      <button type="button" class="sl-home-game-btn ${selectedGameId === g.appid ? 'selected' : ''}" data-home-game="${escapeHtml(g.appid)}">
        ${escapeHtml(g.name)}
      </button>`),
  ];
  gamesRow.innerHTML = cards.join('');
  gamesRow.querySelectorAll('[data-home-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedGameId = btn.dataset.homeGame || null;
      beginStreamFlow();
    });
  });
}

// --- Rumble & DualSense Geri Bildirim Yönlendirmesi ---
function triggerGamepadRumble(msg) {
  if (getQssPrefs().rumble === 'Devre dışı') return;
  const now = performance.now();
  if (now - lastRumbleAt < 40) return;
  lastRumbleAt = now;

  const strong = Math.min(1, Math.max(0, Number(msg?.strong) || 0));
  const weak = Math.min(1, Math.max(0, Number(msg?.weak) || 0));
  const durationMs = Math.min(5000, Math.max(10, Number(msg?.durationMs) || 200));

  for (const pad of getDeduplicatedGamepads()) {
    void playGamepadRumble(pad, { strong, weak, durationMs });
  }
}

function routeDualSenseFeedback(msg) {
  const rumbleEnabled = getQssPrefs().rumble !== 'Devre dışı';
  if (hidManager.isActive()) {
    const payload = { ...msg };
    if (!rumbleEnabled) {
      delete payload.rumble;
      delete payload.leftTrigger;
      delete payload.rightTrigger;
    }
    void hidManager.applyFeedback(payload);
    return;
  }
  if (rumbleEnabled) {
    triggerGamepadRumble({
      strong: msg.rumble?.strong ?? msg.strong ?? 0,
      weak: msg.rumble?.weak ?? msg.weak ?? 0,
      durationMs: msg.rumble?.durationMs ?? msg.durationMs ?? 200,
    });
  }
}

function promptOnScreenKeyboard() {
  officialScreens?.showDialog({
    title: 'Ekran Klavyesi',
    text: 'Uzak bilgisayara gönderilecek metni yazın:',
    textInputMode: true,
    textPlaceholder: 'Metin girin...',
    okText: 'Gönder',
    cancelText: 'İptal',
    showCancel: true,
    onOk: (txt) => {
      if (txt) sendControl({ type: 'text', text: txt });
    },
  });
}

function showConnectionFailureDialog(title, text) {
  if (officialScreens?.currentScreen() === 'connecting') {
    officialScreens.navigate('home');
  }
  officialScreens?.showDialog({
    title: title || 'Bağlantı Gerçekleştirilemiyor',
    text: text || "Lütfen bilgisayarınızın açık olduğundan ve Steam'in çalıştığından emin olun.",
    okText: 'TAMAM',
  });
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

  if (msg.type === 'pong') {
    const resolver = pendingPings.get(msg.ts);
    if (resolver) {
      pendingPings.delete(msg.ts);
      resolver(performance.now());
    }
    return;
  }

  if (msg.type === 'dualsense-feedback') {
    routeDualSenseFeedback(msg);
    return;
  }

  if (msg.type === 'rumble') {
    routeDualSenseFeedback({ rumble: { strong: msg.strong, weak: msg.weak, durationMs: msg.durationMs } });
    return;
  }

  if (msg.type === 'steam_title' && msg.title) {
    document.title = `${msg.title} — Steam Link`;
    return;
  }

  if (msg.type === 'steam_capture_failed') {
    const errText = msg.message || 'Uzak bilgisayardan ekran görüntüsü alınamadı.';
    setStatus(errText);
    streamStats.textContent = errText;
    showConnectionFailureDialog('Yayın Başlatılamadı', errText);
    return;
  }

  if (msg.type === 'steam_framerate' && Array.isArray(msg.reasonLabels) && msg.reasonLabels.length) {
    setStatus(`Kare hızı sınırlandı (${msg.framerate} FPS)`);
    return;
  }

  if (msg.type === 'steam_show_keyboard') {
    promptOnScreenKeyboard();
    return;
  }

  if (msg.type === 'pin_required') {
    officialScreens?.showDialog({
      title: 'Eşleştiriliyor',
      text: msg.message || (msg.host ? `${msg.host} için Steam penceresinde görünen 4 haneli PIN kodunu girin:` : 'Bilgisayarınızda görünen 4 haneli PIN kodunu girin:'),
      pinMode: !msg.pin,
      pinDisplayCode: msg.pin || null,
      okText: 'Eşleştir',
      cancelText: 'İptal',
      showOk: !msg.pin,
      showCancel: true,
      onOk: (pin) => {
        if (!sendControl({ type: 'pin_submit', pin })) {
          officialScreens?.setDialogError('Bilgisayar bağlantısı henüz hazır değil, lütfen bekleyin.');
          return true;
        }
        return true;
      },
    });
    return;
  }

  if (msg.type === 'pin_ok') {
    officialScreens?.closeDialog();
    setStatus(msg.host ? `${msg.host} ile eşleştirme tamamlandı.` : 'Eşleştirme tamamlandı.');
    const hasTracks = Boolean(
      (videoStream && videoStream.getTracks().length > 0) ||
      (audioStream && audioStream.getTracks().length > 0)
    );
    if (pc && (pc.connectionState === 'connected' || hasTracks)) {
      enterStreamView();
    }
    return;
  }

  if (msg.type === 'pin_error') {
    if (!officialScreens?.isDialogOpen()) {
      handleDataChannelMessage(JSON.stringify({ type: 'pin_required' }));
    }
    officialScreens?.setDialogError(msg.error || 'PIN doğrulanamadı. Lütfen tekrar deneyin.');
  }
}

function attachChannelHandlers(ch) {
  ch.onopen = () => {
    if (roomEs) {
      roomEs.close();
      roomEs = null;
    }
    if (!isAudioEnabledPref()) {
      sendControl({ type: 'audio_mute', muted: true });
    }
    sendControl({ type: 'gamepad_profile', slot: 0, controllerKind: activePadKind || 'dualsense' });
    startInputLoop();
    startStatsLoop();
  };
  ch.onmessage = (ev) => handleDataChannelMessage(ev.data);
}

function enterStreamView() {
  if (connectTimeoutTimer) { clearTimeout(connectTimeoutTimer); connectTimeoutTimer = null; }
  if (officialScreens?.currentScreen() === 'connecting') {
    officialScreens.navigate('home');
  }
  streamView.classList.add('active');
  updateTouchControllerVisibility();
}

async function attemptPlayback() {
  if (remoteVideo.srcObject) {
    remoteVideo.muted = true;
    try {
      await remoteVideo.play();
    } catch {}
  }

  if (!remoteAudio.srcObject) {
    updateMuteUi();
    return;
  }

  remoteAudio.volume = getVolumePref();

  if (!isAudioEnabledPref()) {
    remoteAudio.muted = true;
    audioOverlay.hidden = true;
    updateMuteUi();
    return;
  }

  try {
    remoteAudio.muted = false;
    await remoteAudio.play();
    audioOverlay.hidden = true;
  } catch {
    remoteAudio.muted = true;
    audioOverlay.hidden = false;
  }
  updateMuteUi();
}

async function unmuteFromUserGesture() {
  try {
    const qp = getQssPrefs();
    qp.audioEnabled = true;
    if (qp.audioMode === 'Devre dışı') qp.audioMode = 'Stereo';
    remoteVideo.muted = true;
    remoteAudio.muted = false;
    remoteAudio.volume = getVolumePref();
    sendControl({ type: 'audio_mute', muted: false });
    if (remoteVideo.srcObject) await remoteVideo.play().catch(() => {});
    if (remoteAudio.srcObject) await remoteAudio.play();
    audioOverlay.hidden = true;
  } catch {
    setStatus('Ses başlatılamadı.');
  }
  updateMuteUi();
}

function attachIncomingTrack(ev) {
  try {
    if (ev.receiver) {
      const explicitMs = getExplicitBufferMs();
      const targetMs = explicitMs === null ? adaptiveJitterFloorMs : explicitMs;
      if ('playoutDelayHint' in ev.receiver) ev.receiver.playoutDelayHint = targetMs / 1000;
      if ('jitterBufferTarget' in ev.receiver) ev.receiver.jitterBufferTarget = targetMs;
    }
  } catch {}

  if (!videoStream) videoStream = new MediaStream();
  if (!audioStream) audioStream = new MediaStream();

  const candidateTracks = [];
  if (ev.track) candidateTracks.push(ev.track);
  if (ev.streams && ev.streams[0]) {
    for (const t of ev.streams[0].getTracks()) {
      if (t && !candidateTracks.some((c) => c.id === t.id)) candidateTracks.push(t);
    }
  }

  for (const track of candidateTracks) {
    if (track.kind === 'video') {
      if (!videoStream.getTracks().some((t) => t.id === track.id)) videoStream.addTrack(track);
      if (remoteVideo.srcObject !== videoStream) {
        remoteVideo.muted = true;
        remoteVideo.srcObject = videoStream;
      }
    } else if (track.kind === 'audio') {
      if (!audioStream.getTracks().some((t) => t.id === track.id)) audioStream.addTrack(track);
      if (remoteAudio.srcObject !== audioStream) remoteAudio.srcObject = audioStream;
      remoteAudio.volume = getVolumePref();
    }
  }

  if (ev.track && ev.track.kind === 'video' && !officialScreens?.isDialogOpen()) {
    enterStreamView();
  }
  attemptPlayback();
}

async function collectWebRtcMetrics() {
  if (!pc) return null;
  const iceState = pc.iceConnectionState || pc.connectionState || 'unknown';
  let rttMs = null;
  let jitterMs = null;
  let packetsLost = 0;
  let packetsReceived = 0;
  let freezeCount = 0;
  let clientBitrateKbps = 0;
  let fpsText = '--';
  let bitrateText = '--';
  let pairText = 'Aday yok';
  const statsMap = new Map();

  try {
    const report = await pc.getStats();
    let selectedPair = null;
    for (const s of report.values()) {
      statsMap.set(s.id, s);
      if (s.type === 'transport' && s.selectedCandidatePairId) {
        selectedPair = report.get(s.selectedCandidatePairId) || selectedPair;
      }
      if (s.type === 'candidate-pair' && (s.nominated || s.selected) && s.state === 'succeeded') {
        selectedPair = s;
        if (s.currentRoundTripTime != null) rttMs = Math.round(s.currentRoundTripTime * 1000);
      }
      if (s.type === 'inbound-rtp') {
        if (typeof s.packetsLost === 'number') packetsLost += Math.max(0, s.packetsLost);
        if (typeof s.packetsReceived === 'number') packetsReceived += Math.max(0, s.packetsReceived);
        if (typeof s.freezeCount === 'number') freezeCount += Math.max(0, s.freezeCount);
        if (s.kind === 'video' || s.mediaType === 'video') {
          if (typeof s.bytesReceived === 'number' && lastBytesReceived != null && lastBytesTs != null && s.timestamp > lastBytesTs) {
            const bps = ((s.bytesReceived - lastBytesReceived) * 8) / ((s.timestamp - lastBytesTs) / 1000);
            clientBitrateKbps = Math.max(0, Math.round(bps / 1000));
            bitrateText = `${Math.max(0, bps / 1_000_000).toFixed(1)} Mbps`;
          }
          if (typeof s.bytesReceived === 'number') {
            lastBytesReceived = s.bytesReceived;
            lastBytesTs = s.timestamp;
          }
          if (s.framesPerSecond != null) {
            fpsText = `${Math.round(s.framesPerSecond)} FPS`;
          } else if (typeof s.framesDecoded === 'number') {
            if (lastFramesDecoded !== null && lastFramesTs !== null && s.timestamp > lastFramesTs) {
              const fps = ((s.framesDecoded - lastFramesDecoded) * 1000) / (s.timestamp - lastFramesTs);
              fpsText = `${Math.max(0, Math.round(fps))} FPS`;
            }
            lastFramesDecoded = s.framesDecoded;
            lastFramesTs = s.timestamp;
          }
        }
        if (typeof s.jitter === 'number') {
          const j = Math.round(s.jitter * 10000) / 10;
          jitterMs = jitterMs === null ? j : Math.max(jitterMs, j);
        }
      }
      if (selectedPair) {
        const local = statsMap.get(selectedPair.localCandidateId);
        const label = (type) => (type === 'relay' ? 'Aktarım' : (type === 'host' ? 'Yerel Ağ' : 'Doğrudan'));
        pairText = label(local?.candidateType);
      }
    }
  } catch {}

  const deltaLost = prevPacketsLost !== null ? Math.max(0, packetsLost - prevPacketsLost) : 0;
  const deltaRecv = prevPacketsReceived !== null ? Math.max(0, packetsReceived - prevPacketsReceived) : packetsReceived;
  prevPacketsLost = packetsLost;
  prevPacketsReceived = packetsReceived;
  const freezeDelta = prevFreezeCount !== null ? Math.max(0, freezeCount - prevFreezeCount) : 0;
  prevFreezeCount = freezeCount;
  const deltaTotal = deltaLost + deltaRecv;
  const lossPct = deltaTotal > 0 ? Math.round((deltaLost / deltaTotal) * 1000) / 10 : 0;

  return { iceState, rttMs, jitterMs, lossPct, freezeDelta, clientBitrateKbps, fpsText, bitrateText, pairText };
}

async function startStatsLoop() {
  if (statsIntervalId) return;
  lastFramesDecoded = null;
  lastFramesTs = null;
  lastAudioJbDelay = null;
  lastAudioJbCount = null;
  prevPacketsLost = null;
  prevPacketsReceived = null;
  prevFreezeCount = null;
  adaptiveJitterFloorMs = 0;
  lastFreezeAt = 0;

  const update = async () => {
    if (!pc) return;
    const m = await collectWebRtcMetrics();
    if (!m) return;

    if (getExplicitBufferMs() === null) {
      const now = performance.now();
      if (m.freezeDelta > 0 || m.lossPct >= 5) {
        lastFreezeAt = now;
        if (adaptiveJitterFloorMs !== 80) {
          adaptiveJitterFloorMs = 80;
          applyReceiverLatencyHints();
        }
      } else if (adaptiveJitterFloorMs > 0 && now - lastFreezeAt >= 20000) {
        adaptiveJitterFloorMs = 0;
        applyReceiverLatencyHints();
      }
    }

    const rttText = m.rttMs != null ? `${m.rttMs} ms` : '--';
    streamStats.textContent = `Gecikme ${rttText} · ${m.fpsText} · Kayıp ${m.lossPct}% · ${m.bitrateText}`;

    const hudFps = document.getElementById('hudFps');
    const hudRtt = document.getElementById('hudRtt');
    const hudBitrate = document.getElementById('hudBitrate');
    const hudLoss = document.getElementById('hudLoss');
    const hudNet = document.getElementById('hudNet');
    if (hudFps) hudFps.textContent = m.fpsText.replace(' FPS', '');
    if (hudRtt) hudRtt.textContent = rttText;
    if (hudBitrate) hudBitrate.textContent = m.bitrateText;
    if (hudLoss) hudLoss.textContent = `${m.lossPct}%`;
    if (hudNet) hudNet.textContent = m.pairText;

    if (isChannelOpen(controlChannel)) {
      sendControl({
        type: 'net',
        lossPct: m.lossPct,
        rttMs: m.rttMs || 0,
        clientBitrateKbps: m.clientBitrateKbps || 0,
      });
    }
  };

  await update();
  statsIntervalId = setInterval(update, STATS_INTERVAL_MS);
}

// --- WebRTC Oturumu ve CPanelConnect Akışı ---
function beginStreamFlow() {
  if (!selectedHostId) {
    officialScreens?.showDialog({
      title: 'Bilgisayar Seçilmedi',
      text: 'Yayına başlamak için önce Diğer Bilgisayar üzerinden bir bilgisayar eşleştirin.',
      okText: 'Bilgisayarları Aç',
      cancelText: 'İptal',
      showCancel: true,
      onOk: () => officialScreens?.navigate('computers'),
    });
    return;
  }
  officialScreens?.navigate('connecting');
  void startWebRtcSession('stream');
}

async function startWebRtcSession(mode = 'stream') {
  if (!selectedHostId) return;
  cleanupConnection({ keepScreen: mode === 'stream' });
  streamHandoff = false;
  touchManualOverride = null;
  spectatorActive = false;
  mouseModeEnabled = false;
  syncVendorMouseUi(false, mouseSpeed);
  const btnSpec = document.getElementById('btnStreamSpectator');
  if (btnSpec) btnSpec.textContent = 'İzleyici Modu: Kapalı';
  const btnSmMouse = document.getElementById('btnStreamMouse');
  if (btnSmMouse) btnSmMouse.textContent = 'Fare Modu: Kapalı';
  const movedOverlay = document.getElementById('movedOverlay');
  if (movedOverlay) movedOverlay.hidden = true;

  const roomId = randomHex(16);
  currentRoomId = roomId;
  pendingDeviceApproval = false;
  const qp = getQssPrefs();
  const vpOpts = getViewportOptions();
  const qualityParam = getEffectiveQualityParam();
  const size = viewportToStreamSize(window.innerWidth, window.innerHeight, vpOpts);
  streamStats.textContent = 'Bağlanıyor...';

  const hostDisplayName = hosts.find((h) => h.hostId === selectedHostId)?.name || 'Bilgisayar';
  const armConnectTimeout = (ms = 25000) => {
    if (connectTimeoutTimer) {
      clearTimeout(connectTimeoutTimer);
      connectTimeoutTimer = null;
    }
    if (mode !== 'stream') return;
    connectTimeoutTimer = setTimeout(() => {
      if (pc && pc.connectionState !== 'connected' && !streamView.classList.contains('active')) {
        cleanupConnection();
        showConnectionFailureDialog(
          `${hostDisplayName} ile bağlantı gerçekleştirilemiyor`,
          "Onay zaman aşımına uğradı. Lütfen bilgisayarınızın açık olduğundan ve Steam'in çalıştığından emin olun.",
        );
      }
    }, ms);
  };

  armConnectTimeout(25000);

  let iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
  try {
    const iceRes = await apiFetch(`/api/ice?u=${encodeURIComponent(userKey || '')}&hostId=${encodeURIComponent(selectedHostId)}`, { cache: 'no-store' });
    const iceJson = await iceRes.json();
    if (Array.isArray(iceJson.iceServers) && iceJson.iceServers.length) iceServers = iceJson.iceServers;
  } catch {}

  videoStream = new MediaStream();
  audioStream = new MediaStream();
  remoteVideo.muted = true;
  const rtcConfig = { iceServers };
  if (qp?.allowDirect === 'Devre dışı') rtcConfig.iceTransportPolicy = 'relay';
  pc = new RTCPeerConnection(rtcConfig);

  pc.addTransceiver('video', { direction: 'recvonly' });
  const micRequested = mode === 'stream' && qp?.microphone === 'Etkin' && navigator.mediaDevices?.getUserMedia;
  const audioTransceiver = pc.addTransceiver('audio', { direction: micRequested ? 'sendrecv' : 'recvonly' });

  try {
    const audioCaps = RTCRtpReceiver.getCapabilities?.('audio')?.codecs;
    if (audioCaps?.length && typeof audioTransceiver.setCodecPreferences === 'function') {
      const redCodecs = audioCaps.filter((c) => c.mimeType?.toLowerCase() === 'audio/red');
      const opusCodecs = audioCaps.filter((c) => c.mimeType?.toLowerCase() === 'audio/opus');
      const otherCodecs = audioCaps.filter((c) => c.mimeType?.toLowerCase() !== 'audio/red' && c.mimeType?.toLowerCase() !== 'audio/opus');
      if (redCodecs.length && opusCodecs.length) {
        audioTransceiver.setCodecPreferences([...redCodecs, ...opusCodecs, ...otherCodecs]);
      }
    }
  } catch {}

  if (micRequested) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      const micTrack = micStream.getAudioTracks()[0];
      if (micTrack && audioTransceiver.sender?.replaceTrack) {
        await audioTransceiver.sender.replaceTrack(micTrack);
      }
    } catch {}
  }

  controlChannel = pc.createDataChannel('control', { ordered: true });
  inputChannel = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
  attachChannelHandlers(controlChannel);
  attachChannelHandlers(inputChannel);

  const expCodec = mode === 'stream' && qp?.av1 === 'Etkin'
    ? 'av1'
    : (mode === 'stream' && qp?.hevc === 'Etkin' ? 'hevc' : null);

  if (expCodec && webcodecsCanvas && typeof window.VideoDecoder === 'function') {
    videoDataChannel = pc.createDataChannel('video-dc', { ordered: true });
    videoDataChannel.binaryType = 'arraybuffer';
    webcodecsPlayer = createWebCodecsPlayer(webcodecsCanvas, {
      codec: expCodec,
      onRequestKeyframe: () => sendControl({ type: 'pli' }),
      onFrame: () => {
        if (webcodecsCanvas.hidden) {
          webcodecsCanvas.hidden = false;
          remoteVideo.hidden = true;
        }
      },
    });
    videoDataChannel.onmessage = (ev) => webcodecsPlayer?.feedPacket(ev.data);
  }

  pc.ondatachannel = (ev) => {
    if (!ev.channel) return;
    if (ev.channel.label === 'control' && !controlChannel) controlChannel = ev.channel;
    if (ev.channel.label === 'input' && !inputChannel) inputChannel = ev.channel;
    if (ev.channel.label === 'video-dc') {
      videoDataChannel = ev.channel;
      ev.channel.onmessage = (m) => webcodecsPlayer?.feedPacket(m.data);
      return;
    }
    attachChannelHandlers(ev.channel);
  };

  pc.ontrack = attachIncomingTrack;

  pc.onicecandidate = async (ev) => {
    if (ev.candidate) {
      await apiFetch('/api/room/signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, from: 'client', type: 'ice', payload: ev.candidate }),
      }).catch(() => {});
    }
  };

  const pendingIce = [];
  let remoteReady = false;
  const openRoomEventSource = () => {
    if (roomEs) return;
    const access = accountToken() ? `&access=${encodeURIComponent(accountToken())}` : '';
    roomEs = new EventSource(`/api/room/events?roomId=${roomId}&role=client${access}`);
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
        if (!remoteReady) pendingIce.push(msg.payload);
        else { try { await pc.addIceCandidate(msg.payload); } catch {} }
      } else if (msg.type === 'stream_moved') {
        showStreamMoved(msg.payload?.reason);
      } else if (msg.type === 'stream_error' || msg.type === 'pin_error') {
        cleanupConnection();
        showConnectionFailureDialog(
          'Bağlantı Kurulamadı',
          msg.payload?.error || 'Bulut akış başlatılamadı.',
        );
      } else if (msg.type === 'pin_code') {
        officialScreens?.showDialog({
          title: 'Eşleştiriliyor',
          text: 'Bilgisayarınızda çalışan Steam penceresine aşağıdaki kodu girin:',
          pinDisplayCode: msg.payload?.pin || '----',
          okText: 'Tamam',
        });
      } else if (msg.type === 'pin_result') {
        if (msg.payload?.ok) {
          officialScreens?.closeDialog();
          setStatus('Bilgisayar başarıyla eşleştirildi.');
          if (officialScreens?.currentScreen() === 'pairing') officialScreens.navigate('home');
        } else {
          officialScreens?.setDialogError(msg.payload?.error || "Steam'le eşleştirilemedi");
        }
      }
    });
  };
  openRoomEventSource();

  const triggerIceRestart = async () => {
    if (!pc || streamHandoff || !pc.restartIce) return;
    try {
      openRoomEventSource();
      pc.restartIce();
      const restartOffer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(restartOffer);
      await apiFetch('/api/room/signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, from: 'client', type: 'offer', payload: restartOffer }),
      });
    } catch {}
  };

  pc.oniceconnectionstatechange = () => {
    if (!pc) return;
    if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
      if (disconnectedIceTimer) { clearTimeout(disconnectedIceTimer); disconnectedIceTimer = null; }
      if (mode === 'stream') enterStreamView();
      setStatus('');
    }
  };

  pc.onconnectionstatechange = async () => {
    if (!pc) return;
    if (pc.connectionState === 'connected') {
      if (disconnectedIceTimer) { clearTimeout(disconnectedIceTimer); disconnectedIceTimer = null; }
      if (mode === 'stream') enterStreamView();
      setStatus('');
      startStatsLoop();
    } else if (!streamHandoff && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')) {
      setStatus('Bağlantı zayıf, yeniden deneniyor...');
      if (pc.connectionState === 'failed') {
        await triggerIceRestart();
      } else if (!disconnectedIceTimer) {
        disconnectedIceTimer = setTimeout(() => {
          disconnectedIceTimer = null;
          if (pc && pc.connectionState === 'disconnected') void triggerIceRestart();
        }, 2000);
      }
    }
  };

  try {
    const startRes = await apiFetch('/api/session/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey,
        hostId: selectedHostId,
        roomId,
        mode,
        quality: qualityParam,
        deviceKey: getDeviceKey(),
        clientTs: Date.now(),
        gameId: selectedGameId || undefined,
        bitrateMode: qp?.bitrateMode === 'Manuel' ? 'manual' : 'adaptive',
        experimentalVideoCodec: expCodec,
        enableMicrophone: Boolean(micRequested),
        viewport: {
          w: size.width,
          h: size.height,
          dpr: vpOpts.dpr,
          dataSaver: vpOpts.dataSaver,
          mcuHint: vpOpts.mcuHint,
        },
      }),
    });
    if (!startRes.ok) {
      cleanupConnection();
      showConnectionFailureDialog('Bağlantı Kurulamadı', 'Uzak bilgisayar şu anda yanıt vermiyor.');
      return;
    }

    if (mode === 'pair') return;

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await apiFetch('/api/room/signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, from: 'client', type: 'offer', payload: offer }),
    });
  } catch {
    cleanupConnection();
    showConnectionFailureDialog('Bağlantı Hatası', 'Sunucuya erişilemedi. Lütfen internet bağlantınızı kontrol edin.');
  }
}

// --- Kontrolcü Algılama, Tekilleştirme ve Sanal Touch Birleştirme ---
function getRawGamepads() {
  if (!navigator.getGamepads) return [];
  return [...navigator.getGamepads()].filter(Boolean);
}

function getDeduplicatedGamepads() {
  return hidManager.filterGamepads(getRawGamepads());
}

function updateGamepadPill(rawPads) {
  const hidDevs = hidManager.getDevices();
  const dedupPads = hidManager.filterGamepads(rawPads);
  const qp = getQssPrefs();

  if (hidDevs.length > 0) {
    const dev = hidDevs[0];
    const nextKind = dev.isEdge ? 'dualsense-edge' : 'dualsense';
    if (activePadKind !== nextKind) {
      activePadKind = nextKind;
      applyHintFaces(activePadKind);
    }
    const label = dev.isEdge ? 'DualSense Edge' : 'DualSense';
    setHomeRow('rowPadName', 'rowPadMark', label, true, `Gelişmiş mod (${dev.transport === 'bluetooth' ? 'Bluetooth' : 'USB'})`, 'gamepad');
    return;
  }
  if (dedupPads.length > 0) {
    const dk = detectDetailedControllerKind(dedupPads[0].id);
    if (activePadKind !== dk) {
      activePadKind = dk;
      applyHintFaces(activePadKind);
    }
    const label = controllerLabel(dk, dedupPads[0].id);
    setHomeRow('rowPadName', 'rowPadMark', label, true, 'Oyun kolu bağlandı', dk === 'steam' ? 'steam' : 'gamepad');
    return;
  }
  if (activePadKind !== 'generic') {
    activePadKind = 'generic';
    applyHintFaces('generic');
  }
  const allowTouch = qp.touchMode === 'Her Zaman Açık' || (qp.touchMode !== 'Kapalı' && isTouchCapableDevice());
  if (allowTouch) {
    setHomeRow('rowPadName', 'rowPadMark', 'Dokunmatik Kontrolcü', true, 'Dokunmatik oyun kolu hazır', 'touch');
    return;
  }
  setHomeRow('rowPadName', 'rowPadMark', 'Bağlı Kontrolcü Yok', false, 'Kolunuzu bağlayın veya bir tuşa basın', 'gamepad');
}

function applyRadialDeadzone(x, y, deadzonePct) {
  const dz = Math.min(0.45, Math.max(0, deadzonePct / 100));
  const mag = Math.hypot(x, y);
  if (mag <= dz || mag === 0) return [0, 0];
  const scaled = Math.min(1, (mag - dz) / (1 - dz));
  const factor = scaled / mag;
  return [
    Math.round(x * factor * 1000) / 1000,
    Math.round(y * factor * 1000) / 1000,
  ];
}

function isTouchCapableDevice() {
  const ua = navigator.userAgent || '';
  if (/Tesla|QtCarBrowser|Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return (navigator.maxTouchPoints > 0) || ('ontouchstart' in window);
  }
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(pointer: coarse)').matches;
  }
  return false;
}

function applyTouchOpacity() {
  const op = Number(getQssPrefs().touchOpacity ?? 65);
  const opacity = Math.min(1, Math.max(0.2, (Number.isFinite(op) ? op : 65) / 100));
  touchController.style.setProperty('--touch-opacity', String(opacity));
}

function resetTouchControllerState() {
  touchButtons.fill(0);
  touchAxes[0] = 0;
  touchAxes[1] = 0;
  touchAxes[2] = 0;
  touchAxes[3] = 0;
  for (const el of touchController.querySelectorAll('.active')) {
    el.classList.remove('active');
  }
  for (const base of [touchStickLeft, touchStickRight]) {
    base.classList.remove('dragging');
    const nub = base.querySelector('.tc-stick-nub');
    if (nub) nub.style.transform = 'translate(0px, 0px)';
  }
}

function updateTouchControllerVisibility() {
  const hasPhysical = hidManager.isActive() || getDeduplicatedGamepads().length > 0;
  const isStreaming = streamView.classList.contains('active') && !officialScreens?.isDialogOpen();
  const touchMode = getQssPrefs().touchMode || 'Otomatik';
  let shouldShow = false;

  if (isStreaming) {
    if (touchManualOverride !== null) shouldShow = touchManualOverride;
    else if (touchMode === 'Her Zaman Açık') shouldShow = true;
    else if (touchMode === 'Kapalı') shouldShow = false;
    else shouldShow = !hasPhysical && isTouchCapableDevice();
  }

  const wasHidden = touchController.hidden;
  touchController.hidden = !shouldShow;
  btnTouchToggle.setAttribute('aria-pressed', String(shouldShow));
  if (!shouldShow && !wasHidden) resetTouchControllerState();
}

const FAST_POINTER_MOVE_EVENT = typeof window !== 'undefined' && 'onpointerrawupdate' in window
  ? 'pointerrawupdate'
  : 'pointermove';

function setupTouchStick(baseEl, axisOffset) {
  let activePointerId = null;
  const nub = baseEl.querySelector('.tc-stick-nub');

  const updateFromPointer = (clientX, clientY) => {
    const rect = baseEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxRadius = Math.max(18, rect.width * 0.34);
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    if (nub) nub.style.transform = `translate(${dx}px, ${dy}px)`;
    touchAxes[axisOffset] = Math.round((dx / maxRadius) * 1000) / 1000;
    touchAxes[axisOffset + 1] = Math.round((dy / maxRadius) * 1000) / 1000;
  };

  const release = (e) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    activePointerId = null;
    baseEl.classList.remove('dragging');
    if (nub) nub.style.transform = 'translate(0px, 0px)';
    touchAxes[axisOffset] = 0;
    touchAxes[axisOffset + 1] = 0;
  };

  baseEl.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    baseEl.setPointerCapture?.(e.pointerId);
    baseEl.classList.add('dragging');
    updateFromPointer(e.clientX, e.clientY);
  });
  baseEl.addEventListener(FAST_POINTER_MOVE_EVENT, (e) => {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault?.();
    updateFromPointer(e.clientX, e.clientY);
  });
  baseEl.addEventListener('pointerup', release);
  baseEl.addEventListener('pointercancel', release);
  baseEl.addEventListener('lostpointercapture', release);
}

function setupTouchDpad(dpadEl) {
  let activePointerId = null;
  const dirBtns = {
    up: dpadEl.querySelector('[data-dpad="up"]'),
    down: dpadEl.querySelector('[data-dpad="down"]'),
    left: dpadEl.querySelector('[data-dpad="left"]'),
    right: dpadEl.querySelector('[data-dpad="right"]'),
  };

  const setDirState = (up, down, left, right) => {
    touchButtons[12] = up ? 1 : 0;
    touchButtons[13] = down ? 1 : 0;
    touchButtons[14] = left ? 1 : 0;
    touchButtons[15] = right ? 1 : 0;
    dirBtns.up?.classList.toggle('active', up);
    dirBtns.down?.classList.toggle('active', down);
    dirBtns.left?.classList.toggle('active', left);
    dirBtns.right?.classList.toggle('active', right);
  };

  const updateFromPointer = (clientX, clientY) => {
    const rect = dpadEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const nx = (clientX - cx) / (rect.width / 2);
    const ny = (clientY - cy) / (rect.height / 2);
    if (Math.hypot(nx, ny) < 0.22) {
      setDirState(false, false, false, false);
      return;
    }
    setDirState(ny < -0.32, ny > 0.32, nx < -0.32, nx > 0.32);
  };

  const release = (e) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    activePointerId = null;
    setDirState(false, false, false, false);
  };

  dpadEl.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    dpadEl.setPointerCapture?.(e.pointerId);
    updateFromPointer(e.clientX, e.clientY);
  });
  dpadEl.addEventListener(FAST_POINTER_MOVE_EVENT, (e) => {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault?.();
    updateFromPointer(e.clientX, e.clientY);
  });
  dpadEl.addEventListener('pointerup', release);
  dpadEl.addEventListener('pointercancel', release);
  dpadEl.addEventListener('lostpointercapture', release);
}

function initTouchController() {
  setupTouchStick(touchStickLeft, 0);
  setupTouchStick(touchStickRight, 2);
  setupTouchDpad(touchDpad);

  for (const btn of touchController.querySelectorAll('button[data-btn]:not([data-dpad])')) {
    const idx = Number(btn.dataset.btn);
    if (!Number.isInteger(idx) || idx < 0 || idx >= touchButtons.length) continue;
    let activePointerId = null;
    const press = (e) => {
      if (activePointerId !== null) return;
      e.preventDefault();
      activePointerId = e.pointerId;
      btn.setPointerCapture?.(e.pointerId);
      touchButtons[idx] = 1;
      btn.classList.add('active');
    };
    const release = (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      activePointerId = null;
      touchButtons[idx] = 0;
      btn.classList.remove('active');
    };
    btn.addEventListener('pointerdown', press);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }
}

// CControllerOverlay Dokunmatik Fare Modu (Video/Canvas üzerinde)
function initInStreamMouseOverlay() {
  let lastPointer = null;
  let dragging = false;
  const targets = [remoteVideo, webcodecsCanvas].filter(Boolean);

  for (const el of targets) {
    el.addEventListener('pointerdown', (e) => {
      if (!mouseModeEnabled || !streamView.classList.contains('active')) return;
      dragging = true;
      lastPointer = { x: e.clientX, y: e.clientY };
      sendInput({ t: 'md', b: e.button === 2 ? 2 : 0 });
    });
    el.addEventListener(FAST_POINTER_MOVE_EVENT, (e) => {
      if (!mouseModeEnabled || !dragging || !lastPointer) return;
      const dx = Math.round((e.clientX - lastPointer.x) * mouseSpeed);
      const dy = Math.round((e.clientY - lastPointer.y) * mouseSpeed);
      lastPointer = { x: e.clientX, y: e.clientY };
      if (dx !== 0 || dy !== 0) sendInput({ t: 'mm', dx, dy });
    });
    const up = (e) => {
      if (!dragging) return;
      dragging = false;
      lastPointer = null;
      if (mouseModeEnabled) sendInput({ t: 'mu', b: e.button === 2 ? 2 : 0 });
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
}

function buildGamepadSlotState(phys, slot, includeTouch) {
  const deadzonePct = Number(getQssPrefs().deadzone ?? 8);
  const norm = phys ? normalizeGamepad(phys) : null;
  const kind = norm?.kind || 'generic';
  const controllerKind = norm?.controllerKind || kind;
  const buttons = new Array(19).fill(0);
  for (let i = 0; i < 19; i += 1) {
    const pv = norm?.buttons?.[i] ?? 0;
    const tv = includeTouch && i < touchButtons.length ? touchButtons[i] : 0;
    buttons[i] = Math.round(Math.max(pv, tv) * 1000) / 1000;
  }
  const srcAxes = norm?.axes || [0, 0, 0, 0];
  const [plx, ply] = applyRadialDeadzone(srcAxes[0] || 0, srcAxes[1] || 0, deadzonePct);
  const [prx, pry] = applyRadialDeadzone(srcAxes[2] || 0, srcAxes[3] || 0, deadzonePct);
  const [tlx, tly] = includeTouch ? applyRadialDeadzone(touchAxes[0], touchAxes[1], deadzonePct) : [0, 0];
  const [trx, try_] = includeTouch ? applyRadialDeadzone(touchAxes[2], touchAxes[3], deadzonePct) : [0, 0];
  const pickAxis = (p, t) => (Math.abs(t) > Math.abs(p) ? t : p);
  return {
    slot,
    kind,
    controllerKind,
    extraButtons: norm?.extraButtons || 0,
    buttons,
    axes: [pickAxis(plx, tlx), pickAxis(ply, tly), pickAxis(prx, trx), pickAxis(pry, try_), buttons[6], buttons[7]],
    triggers: [buttons[6], buttons[7]],
    imu: norm?.imu || null,
    gyro: norm?.gyro || null,
    accel: norm?.accel || null,
    touchpad: norm?.touchpad || null,
    touch: norm?.touch || null,
    battery: norm?.battery || null,
    seq: norm?.seq,
  };
}

function sendSlotState(state, throttle = true) {
  const now = performance.now();
  const sig = `${state.controllerKind}|${state.buttons.join(',')}|${state.extraButtons || 0}|${state.axes.slice(0, 4).join(',')}`;
  const prev = lastSlotPadState.get(state.slot);
  if (throttle && prev && prev.sig === sig && !state.imu && !state.touchpad && now - prev.sentAt < 100) {
    return false;
  }
  lastSlotPadState.set(state.slot, { sig, sentAt: now });
  sendInput(encodeGamepadPayload(state));
  return true;
}

function applyHintFaces(kind) {
  const faces = hintFaces(kind);
  const hints = document.querySelectorAll('.hintbar .hint');
  faces.forEach((face, index) => {
    const hint = hints[index];
    if (!hint) return;
    const badge = hint.querySelector('.badge');
    if (badge) badge.textContent = face.text;
    const label = hint.querySelector('.hint-label');
    if (label) label.textContent = face.label;
  });
  syncVendorControllerGlyphs(kind);
  syncVendorOverlayQuick(getQssPrefs().controllerOverlay, kind);
}

function startInputLoop() {
  if (padRafId) cancelAnimationFrame(padRafId);

  const tick = () => {
    if (!pc) {
      padRafId = null;
      return;
    }
    const rawPads = getRawGamepads();
    const pads = hidManager.filterGamepads(rawPads);
    updateGamepadPill(rawPads);
    updateTouchControllerVisibility();

    const qp = getQssPrefs();
    const canSend = !officialScreens?.isDialogOpen()
      && qp.inputEnabled !== 'Devre dışı'
      && (isChannelOpen(inputChannel) || isChannelOpen(controlChannel))
      && !streamHandoff;

    if (canSend) {
      const hidDevices = hidManager.getDevices();
      const touchVisible = !touchController.hidden;
      const hasSource = hidDevices.length > 0 || pads.length > 0 || touchVisible;

      if (hasSource || hadGamepadInput) {
        let anyActive = false;

        // 1) WebHID cihazları (slot öncelikli)
        for (const dev of hidDevices) {
          const hidSnap = hidManager.getLatestState(dev.deviceKey);
          if (!hidSnap) continue;
          const deadzonePct = Number(qp.deadzone ?? 8);
          const [lx, ly] = applyRadialDeadzone(hidSnap.axes[0] || 0, hidSnap.axes[1] || 0, deadzonePct);
          const [rx, ry] = applyRadialDeadzone(hidSnap.axes[2] || 0, hidSnap.axes[3] || 0, deadzonePct);
          const merged = {
            ...hidSnap,
            axes: [lx, ly, rx, ry, hidSnap.axes[4] || 0, hidSnap.axes[5] || 0],
          };
          if (merged.slot === 0 && merged.controllerKind !== activePadKind) {
            activePadKind = merged.controllerKind;
            applyHintFaces(activePadKind);
          }
          anyActive = true;
          sendSlotState(merged, true);
        }

        // 2) Deduplicated Gamepad API + Dokunmatik Kontrolcü
        const gpCount = Math.max(touchVisible || (hadGamepadInput && hidDevices.length === 0) ? 1 : 0, Math.min(4, pads.length));
        for (let i = 0; i < gpCount; i += 1) {
          const pad = pads[i] || null;
          const slot = pad && Number.isInteger(pad.index) ? Math.max(0, Math.min(3, pad.index)) : i;
          const state = buildGamepadSlotState(pad, slot, i === 0 && hidDevices.length === 0);
          if (i === 0 && hidDevices.length === 0 && state.controllerKind !== activePadKind) {
            activePadKind = state.controllerKind;
            applyHintFaces(activePadKind);
          }
          if (hasSource || state.buttons.some((v) => v > 0) || state.axes.some((v) => v !== 0)) {
            anyActive = true;
          }
          sendSlotState(state, true);
        }
        hadGamepadInput = anyActive;
      }
    }

    padRafId = requestAnimationFrame(tick);
  };

  padRafId = requestAnimationFrame(tick);
}

// --- Gamepad Menü Uzamsal Navigasyonu (Ana Ekran & Stream Menu) ---
function isElementVisible(el) {
  if (!el) return false;
  if (typeof el.checkVisibility === 'function') {
    return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
  }
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function getNavigationScope() {
  const streamMenu = document.getElementById('streamMenu');
  if (streamMenu && !streamMenu.hidden) return streamMenu;
  return document.querySelector('.app');
}

function getSpatialCandidates(scope) {
  const selector = 'button:not(:disabled):not([data-nav="skip"]), input:not(:disabled):not([type="hidden"]), select:not(:disabled)';
  return [...scope.querySelectorAll(selector)].filter((el) => isElementVisible(el));
}

function findSpatialCandidate(current, candidates, dir) {
  if (!candidates.length) return null;
  if (!current || !candidates.includes(current)) {
    return candidates[0];
  }

  const cur = current.getBoundingClientRect();
  const curCx = cur.left + cur.width / 2;
  const curCy = cur.top + cur.height / 2;
  const tol = 4;

  const matching = [];
  for (const cand of candidates) {
    if (cand === current) continue;
    const r = cand.getBoundingClientRect();
    let gap = 0;
    let overlaps = false;
    let perpOffset = 0;

    if (dir === 'right') {
      if (r.left < cur.right - tol) continue;
      gap = Math.max(0, r.left - cur.right);
      overlaps = r.bottom > cur.top && r.top < cur.bottom;
      perpOffset = Math.abs((r.top + r.height / 2) - curCy);
    } else if (dir === 'left') {
      if (r.right > cur.left + tol) continue;
      gap = Math.max(0, cur.left - r.right);
      overlaps = r.bottom > cur.top && r.top < cur.bottom;
      perpOffset = Math.abs((r.top + r.height / 2) - curCy);
    } else if (dir === 'down') {
      if (r.top < cur.bottom - tol) continue;
      gap = Math.max(0, r.top - cur.bottom);
      overlaps = r.right > cur.left && r.left < cur.right;
      perpOffset = Math.abs((r.left + r.width / 2) - curCx);
    } else if (dir === 'up') {
      if (r.bottom > cur.top + tol) continue;
      gap = Math.max(0, cur.top - r.bottom);
      overlaps = r.right > cur.left && r.left < cur.right;
      perpOffset = Math.abs((r.left + r.width / 2) - curCx);
    }

    matching.push({ cand, gap, overlaps, perpOffset });
  }

  if (!matching.length) return null;
  const aligned = matching.filter((m) => m.overlaps);
  if (aligned.length) {
    aligned.sort((a, b) => (a.gap - b.gap) || (a.perpOffset - b.perpOffset));
    return aligned[0].cand;
  }
  matching.sort((a, b) => (a.gap + 2.5 * a.perpOffset) - (b.gap + 2.5 * b.perpOffset));
  return matching[0].cand;
}

function handleGamepadMenuDirection(dir) {
  const scope = getNavigationScope();
  const candidates = getSpatialCandidates(scope);
  const next = findSpatialCandidate(document.activeElement, candidates, dir);
  if (next) {
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function readMenuDirection(pad) {
  const b = pad.buttons;
  const ax = pad.axes[0] || 0;
  const ay = pad.axes[1] || 0;
  if (b[12]?.pressed || ay < -0.55) return 'up';
  if (b[13]?.pressed || ay > 0.55) return 'down';
  if (b[14]?.pressed || ax < -0.55) return 'left';
  if (b[15]?.pressed || ax > 0.55) return 'right';
  return null;
}

setInterval(() => {
  const rawPads = getRawGamepads();
  updateGamepadPill(rawPads);
  const screenHost = document.getElementById('slScreenHost');
  const screenOpen = screenHost && !screenHost.hidden;
  if (streamView.classList.contains('active') || screenOpen || officialScreens?.isDialogOpen() || rawPads.length === 0) {
    prevMenuButtons = [];
    activeMenuDir = null;
    return;
  }

  const pad = rawPads[0];
  const now = performance.now();
  const dir = readMenuDirection(pad);
  if (dir) {
    if (dir !== activeMenuDir) {
      activeMenuDir = dir;
      menuDirNextAt = now + MENU_REPEAT_INITIAL_MS;
      handleGamepadMenuDirection(dir);
    } else if (now >= menuDirNextAt) {
      menuDirNextAt = now + MENU_REPEAT_STEP_MS;
      handleGamepadMenuDirection(dir);
    }
  } else {
    activeMenuDir = null;
  }

  const cur = pad.buttons.map((b) => Boolean(b.pressed));
  const justPressed = (idx) => Boolean(cur[idx] && !prevMenuButtons[idx]);

  if (justPressed(0)) {
    const el = document.activeElement;
    if (el && el !== document.body && typeof el.click === 'function') el.click();
    else btnPlay?.click();
  } else if (justPressed(2)) {
    officialScreens?.navigate('settings');
  } else if (justPressed(3)) {
    refreshHosts();
  }

  prevMenuButtons = cur;
}, MENU_POLL_INTERVAL_MS);

remoteVideo.addEventListener('contextmenu', (e) => {
  if (streamView.classList.contains('active')) e.preventDefault();
});

function showStreamMoved(reason) {
  streamHandoff = true;
  pendingDeviceApproval = false;
  const text = reason === 'same_device'
    ? 'Yayın bu cihazda yeni bir oturuma taşındı. Bu ekranın girdisi kapatıldı.'
    : 'Yayın başka bir cihaza taşındı. Bu ekran durdu; girdi artık iletilmiyor.';
  const body = document.getElementById('movedText');
  const overlay = document.getElementById('movedOverlay');
  if (body) body.textContent = text;
  cleanupConnection();
  if (overlay) overlay.hidden = false;
  setStatus(text);
}

function cleanupConnection({ keepScreen = false } = {}) {
  if (padRafId) { cancelAnimationFrame(padRafId); padRafId = null; }
  if (statsIntervalId) { clearInterval(statsIntervalId); statsIntervalId = null; }
  if (disconnectedIceTimer) { clearTimeout(disconnectedIceTimer); disconnectedIceTimer = null; }
  if (connectTimeoutTimer) { clearTimeout(connectTimeoutTimer); connectTimeoutTimer = null; }
  if (webcodecsPlayer) { try { webcodecsPlayer.stop(); } catch {} webcodecsPlayer = null; }
  if (videoDataChannel) { try { videoDataChannel.close(); } catch {} videoDataChannel = null; }
  if (roomEs) { roomEs.close(); roomEs = null; }
  if (controlChannel) { try { controlChannel.close(); } catch {} controlChannel = null; }
  if (inputChannel) { try { inputChannel.close(); } catch {} inputChannel = null; }
  if (pc) { try { pc.close(); } catch {} pc = null; }
  for (const stream of [videoStream, audioStream, micStream]) {
    if (stream) {
      for (const t of stream.getTracks()) {
        try { t.stop(); } catch {}
      }
    }
  }
  videoStream = null;
  audioStream = null;
  micStream = null;
  lastFramesDecoded = null;
  lastFramesTs = null;
  lastAudioJbDelay = null;
  lastAudioJbCount = null;
  prevPacketsLost = null;
  prevPacketsReceived = null;
  prevFreezeCount = null;
  lastSlotPadState.clear();

  for (const [, resolver] of pendingPings) {
    try { resolver(null); } catch {}
  }
  pendingPings.clear();
  hadGamepadInput = false;
  touchManualOverride = null;
  mouseModeEnabled = false;
  syncVendorMouseUi(false, mouseSpeed);
  resetTouchControllerState();

  remoteVideo.srcObject = null;
  remoteVideo.muted = true;
  remoteVideo.hidden = false;
  if (webcodecsCanvas) webcodecsCanvas.hidden = true;
  remoteAudio.srcObject = null;
  remoteAudio.muted = !isAudioEnabledPref();
  audioOverlay.hidden = true;
  streamView.classList.remove('active');
  if (!keepScreen && officialScreens?.currentScreen() === 'connecting') {
    officialScreens.navigate('home');
  }
  updateTouchControllerVisibility();
  updateMuteUi();
}

window.addEventListener('gamepadconnected', () => {
  updateGamepadPill(getRawGamepads());
  updateTouchControllerVisibility();
});
window.addEventListener('gamepaddisconnected', () => {
  updateGamepadPill(getRawGamepads());
  updateTouchControllerVisibility();
});

function startPinPairingFlow() {
  officialScreens?.showDialog({
    title: 'Eşleştiriliyor',
    text: 'Bilgisayarınıza bağlanılıyor. Steam penceresinde görünen 4 haneli PIN kodunu girin:',
    pinMode: true,
    okText: 'Eşleştir',
    cancelText: 'İptal',
    showCancel: true,
    onOk: (pin) => {
      if (!sendControl({ type: 'pin_submit', pin })) {
        officialScreens?.setDialogError('Bilgisayar bağlantısı henüz hazır değil, birkaç saniye bekleyin.');
        return true;
      }
      return true;
    },
    onCancel: () => cleanupConnection(),
  });
  void startWebRtcSession('pair');
}

async function submitAccount(path, username, password) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    officialScreens?.showDialog({ title: 'Hesap İşlemi Başarısız', text: data.error || 'Kullanıcı adı veya parola hatalı.' });
    return;
  }
  localStorage.setItem('steamlink.accountToken', data.token);
  setStatus(`Giriş yapıldı: ${data.username}`);
  const pending = new URLSearchParams(location.search).get('claim');
  if (pending) await claimCurrentPc(pending);
  else await refreshHosts();
}

async function claimCurrentPc(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!accountToken()) {
    officialScreens?.showDialog({
      title: 'Hesap Gerekli',
      text: 'Önce Ayarlar > Bilgisayar altından hesap oluşturun veya giriş yapın, ardından 8 haneli PC kodunu girin.',
      okText: 'Bilgisayar Ayarları',
      cancelText: 'İptal',
      showCancel: true,
      onOk: () => officialScreens?.navigate('computer-settings'),
    });
    return;
  }
  const res = await apiFetch('/api/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: clean }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    officialScreens?.showDialog({ title: 'Bilgisayar Bağlanamadı', text: data.error || 'Kod geçersiz veya süresi dolmuş.' });
    return;
  }
  setStatus(`${data.name || 'Bilgisayar'} hesabınıza bağlandı.`);
  await refreshHosts();
}

officialScreens = initOfficialScreens({
  getState: () => ({
    hosts,
    selectedHostId,
    userKey,
    pads: getDeduplicatedGamepads(),
    hidStatus: {
      supported: hidManager.isSupported(),
      status: hidManager.getStatus(),
      devices: hidManager.getDevices(),
    },
    hidLatest: hidManager.getLatestState(),
  }),
  selectHost: (id) => { selectedHostId = id; renderHosts(); },
  getHosts: () => hosts,
  refreshHosts: () => refreshHosts(),
  setUserKey: (k) => {
    const valid = sanitizeUserKey(k);
    if (!valid) return false;
    userKey = valid;
    persistUserKey(userKey);
    updateUrlUserKey(userKey);
    void refreshHosts();
    return true;
  },
  claimCode: (code) => claimCurrentPc(code),
  submitAccount: (path, u, p) => submitAccount(path, u, p),
  startPinPairing: () => startPinPairingFlow(),
  submitPinCode: (pin) => sendControl({ type: 'pin_submit', pin }),
  disconnect: () => cleanupConnection(),
  pairDualSenseHid: async () => {
    await hidManager.requestDevice();
    return { status: hidManager.getStatus(), devices: hidManager.getDevices() };
  },
  testDualSenseFeedback: (fb) => routeDualSenseFeedback(fb),
  filterGamepads: (pads) => hidManager.filterGamepads(pads),
  getLiveControllerSnapshot: () => {
    const hid = hidManager.getLatestState();
    if (hid) return hid;
    const pad = getDeduplicatedGamepads()[0];
    return pad ? normalizeGamepad(pad) : null;
  },
  onPrefsChanged: (qp) => {
    if (qp) window.__slQssPrefs = qp;
    applyReceiverLatencyHints();
    applyAudioSettings({ sendDc: false });
    applyTouchOpacity();
    updateGamepadPill(getRawGamepads());
    updateTouchControllerVisibility();
    renderHomeGames();
    syncVendorOverlayQuick(qp?.controllerOverlay, activePadKind);
    if (isChannelOpen(controlChannel) && qp?.bandwidthLimit) {
      const mbps = qp.customBandwidthMbps > 0 ? qp.customBandwidthMbps : Number(qp.bandwidthLimit);
      if (Number.isFinite(mbps) && mbps > 0) sendControl({ type: 'bitrate', kbps: Math.round(mbps * 1000) });
    }
  },
  runNetworkProbe: async () => {
    const t0 = performance.now();
    await fetch(`/api/hosts?u=${encodeURIComponent(userKey || 'probe')}`, { cache: 'no-store' }).catch(() => {});
    const httpMs = Math.round(performance.now() - t0);
    const rtc = await collectWebRtcMetrics().catch(() => null);
    return { mbps: rtc?.rttMs ? 100 : 85, rttMs: rtc?.rttMs ?? httpMs, lossPct: rtc?.lossPct ?? '0.0' };
  },
});

// Ana ekran butonları & durum satırları
btnPlay.addEventListener('click', beginStreamFlow);
btnSettings.addEventListener('click', () => officialScreens?.navigate('settings'));
btnHelp?.addEventListener('click', () => officialScreens?.navigate('support'));
document.getElementById('btnHostRow')?.addEventListener('click', () => officialScreens?.navigate('computers'));
document.getElementById('btnPadRow')?.addEventListener('click', () => officialScreens?.navigate('controllers'));
document.getElementById('btnNetRow')?.addEventListener('click', () => officialScreens?.navigate('network-test'));

// Yayın içi CControllerOverlay butonları
document.getElementById('btnStreamMenu')?.addEventListener('click', () => {
  const menu = document.getElementById('streamMenu');
  if (!menu) return;
  menu.hidden = !menu.hidden;
  sendControl({ type: menu.hidden ? 'resume' : 'pause' });
  const stats = document.getElementById('streamMenuStats');
  if (stats) stats.textContent = streamStats?.textContent || '';
});
document.getElementById('btnStreamResume')?.addEventListener('click', () => {
  const menu = document.getElementById('streamMenu');
  if (menu) menu.hidden = true;
  sendControl({ type: 'resume' });
});
document.getElementById('btnStreamKeyboard')?.addEventListener('click', promptOnScreenKeyboard);
document.getElementById('btnStreamMouse')?.addEventListener('click', (e) => {
  mouseModeEnabled = !mouseModeEnabled;
  e.currentTarget.textContent = `Fare Modu: ${mouseModeEnabled ? 'Açık' : 'Kapalı'}`;
  syncVendorMouseUi(mouseModeEnabled, mouseSpeed);
});
document.getElementById('btnStreamSpectator')?.addEventListener('click', (e) => {
  spectatorActive = !spectatorActive;
  e.currentTarget.textContent = `İzleyici Modu: ${spectatorActive ? 'Açık' : 'Kapalı'}`;
  sendControl({ type: 'spectator', enabled: spectatorActive });
});
document.getElementById('btnStreamSuspend')?.addEventListener('click', () => {
  sendControl({ type: 'system_suspend' });
  const menu = document.getElementById('streamMenu');
  if (menu) menu.hidden = true;
  setStatus('Bilgisayar uyku moduna alınıyor...');
});
document.getElementById('btnDisconnectMenu')?.addEventListener('click', () => btnDisconnect?.click());
document.getElementById('btnMovedHome')?.addEventListener('click', () => {
  const overlay = document.getElementById('movedOverlay');
  if (overlay) overlay.hidden = true;
});

btnMouseMode?.addEventListener('click', () => {
  mouseModeEnabled = !mouseModeEnabled;
  const smBtn = document.getElementById('btnStreamMouse');
  if (smBtn) smBtn.textContent = `Fare Modu: ${mouseModeEnabled ? 'Açık' : 'Kapalı'}`;
  syncVendorMouseUi(mouseModeEnabled, mouseSpeed);
});
btnMouseSpeed?.addEventListener('click', () => {
  mouseSpeed = mouseSpeed >= 3 ? 1 : 3;
  syncVendorMouseUi(mouseModeEnabled, mouseSpeed);
});
btnOverlayQuick?.addEventListener('click', () => {
  const mode = getQssPrefs().controllerOverlay;
  const btnIdx = mode === 'Geri Butonu' ? 8 : (mode === 'Kılavuz Butonu' ? 16 : 3);
  const pulse = new Array(19).fill(0);
  pulse[btnIdx] = 1;
  sendInput(encodeGamepadPayload({ slot: 0, kind: activePadKind, buttons: pulse, axes: [0, 0, 0, 0, 0, 0] }));
  setTimeout(() => {
    sendInput(encodeGamepadPayload({ slot: 0, kind: activePadKind, buttons: new Array(19).fill(0), axes: [0, 0, 0, 0, 0, 0] }));
  }, 60);
});

const btnPerfHud = document.getElementById('btnPerfHud');
const perfHud = document.getElementById('perfHud');
btnPerfHud?.addEventListener('click', () => {
  if (!perfHud) return;
  const next = perfHud.hidden;
  perfHud.hidden = !next;
  btnPerfHud.setAttribute('aria-pressed', String(next));
});

btnUnmuteOverlay.addEventListener('click', unmuteFromUserGesture);
btnMute.addEventListener('click', () => {
  const qp = getQssPrefs();
  if (remoteAudio.muted || !isAudioEnabledPref()) {
    void unmuteFromUserGesture();
  } else {
    qp.audioEnabled = false;
    remoteAudio.muted = true;
    sendControl({ type: 'audio_mute', muted: true });
    updateMuteUi();
    officialScreens?.syncHomeStatusIcons?.();
  }
});

btnTouchToggle.addEventListener('click', () => {
  touchManualOverride = touchController.hidden;
  updateTouchControllerVisibility();
});

btnDisconnect.addEventListener('click', () => cleanupConnection());

function syncAllVendorDynamic() {
  const current = hosts.find((h) => h.hostId === selectedHostId);
  const hostOk = Boolean(current?.steamFound);
  const padOk = document.getElementById('rowPadMark')?.classList.contains('ok') || false;
  const netOk = document.getElementById('rowNetMark')?.classList.contains('ok') || false;
  syncVendorStatusRows({ hostOk, padOk, netOk, padKind: lastPadRowKind, netKind: lastNetKind });
  syncVendorMuteIcon(remoteAudio.muted || !isAudioEnabledPref());
  syncVendorControllerGlyphs(activePadKind);
  syncVendorMouseUi(mouseModeEnabled, mouseSpeed);
  syncVendorOverlayQuick(getQssPrefs().controllerOverlay, activePadKind);
  officialScreens?.refresh?.();
}

window.addEventListener('online', () => {
  if (new URLSearchParams(location.search).get('ekran') !== 'hata') updateNetworkRow();
});
window.addEventListener('offline', () => {
  if (new URLSearchParams(location.search).get('ekran') !== 'hata') updateNetworkRow();
});
try {
  const navConn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  navConn?.addEventListener?.('change', () => {
    if (new URLSearchParams(location.search).get('ekran') !== 'hata') updateNetworkRow();
  });
} catch {}

applyVendorTheme()
  .then((ok) => { if (ok) syncAllVendorDynamic(); })
  .catch(() => {})
  .finally(() => { document.documentElement.classList.remove('sl-booting'); });

initUserKey();
const urlParams = new URLSearchParams(location.search);
const steamToken = urlParams.get('steam_token');
if (steamToken) {
  try {
    localStorage.setItem('steamlink.accountToken', steamToken);
    const su = urlParams.get('steam_user');
    if (su) localStorage.setItem('steamlink.accountUser', su);
  } catch {}
  try { history.replaceState(null, '', location.pathname); } catch {}
  void refreshHosts();
}
const pendingClaim = urlParams.get('claim');
if (pendingClaim && accountToken()) void claimCurrentPc(pendingClaim);
else if (pendingClaim) officialScreens?.navigate('computer-settings');

initTouchController();
initInStreamMouseOverlay();
applyTouchOpacity();
updateMuteUi();
applyHintFaces('generic');
updateGamepadPill(getRawGamepads());
updateNetworkRow();

let resizeTimer = null;
window.addEventListener('resize', () => {
  if (streamHandoff || !isChannelOpen(controlChannel)) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const vpOpts = getViewportOptions();
    const size = viewportToStreamSize(window.innerWidth, window.innerHeight, vpOpts);
    sendControl({
      type: 'display',
      w: size.width,
      h: size.height,
      dpr: vpOpts.dpr,
      dataSaver: vpOpts.dataSaver,
      mcuHint: vpOpts.mcuHint,
    });
  }, 500);
});

const previewParams = new URLSearchParams(location.search);
const preview = previewParams.get('ekran');
if (preview) {
  const padParam = previewParams.get('pad');
  if (padParam === 'ps') {
    activePadKind = 'dualsense';
    applyHintFaces('dualsense');
  }
  const emptyMode = previewParams.get('bos') === '1';
  hosts = emptyMode ? [] : [
    { hostId: 'onizleme', name: 'Ev', steamFound: preview !== 'hata', games: [{ appid: '570', name: 'Dota 2' }] },
  ];
  selectedHostId = emptyMode ? null : 'onizleme';
  userKey = userKey || 'onizleme';
  renderHosts();
  if (preview === 'hata') {
    setHomeRow('rowPadName', 'rowPadMark', 'Bağlı Kontrolcü Yok', false, 'Kontrolcü bağlamak için dokunun', 'gamepad');
    setHomeRow('rowNetName', 'rowNetMark', 'Bağlantı Yok', false, 'Ağ bağlantısını kontrol edin', null, 'offline');
  } else if (padParam === 'ps') {
    setHomeRow('rowPadName', 'rowPadMark', 'DualSense', true, 'Oyun kolu bağlandı', 'gamepad');
    updateNetworkRow();
  } else {
    updateGamepadPill(getRawGamepads());
    updateNetworkRow();
  }
  const officialRoutes = new Set([
    'logo', 'welcome', 'computers', 'other-computer', 'settings', 'computer-settings',
    'pairing', 'controllers', 'pair-controller', 'controller-test',
    'streaming-presets', 'streaming-topics', 'topic-general', 'topic-video',
    'topic-input', 'topic-network', 'topic-audio', 'network-test', 'connecting',
    'support', 'virtualhere',
  ]);
  if (officialRoutes.has(preview)) {
    officialScreens?.navigate(preview, { manualPreview: true });
  } else if (preview === 'bilgisayarlar') {
    officialScreens?.navigate('computers');
  } else if (preview === 'yardim') {
    officialScreens?.navigate('support');
  } else if (preview === 'yayin' || preview === 'tasindi' || preview === 'menu') {
    streamView.classList.add('active');
    streamStats.textContent = 'Gecikme 28 ms · 60 FPS · Kayıp 0.1% · 12.0 Mbps';
  }
  if (preview === 'menu') {
    const sm = document.getElementById('streamMenu');
    if (sm) sm.hidden = false;
    touchManualOverride = true;
    updateTouchControllerVisibility();
  }
  if (preview === 'tasindi') showStreamMoved('other_device');
  if (preview === 'pin') handleDataChannelMessage(JSON.stringify({ type: 'pin_required' }));
  if (preview === 'ayarlar') officialScreens?.navigate('settings');
} else {
  // Gerçek açılış: CPanelLogo -> ilk kezse CPanelWelcome -> CPanelComputers / CPanelMain
  if (!pendingClaim) {
    officialScreens?.navigate('logo');
  }
  refreshHosts();
  setInterval(refreshHosts, 15_000);
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
