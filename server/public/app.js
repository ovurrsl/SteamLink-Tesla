import {
  controllerLabel,
  detectControllerKind,
  encodeGamepadBinary,
  hintFaces,
  normalizeGamepad,
} from './gamepad-map.js';
import { detectTeslaHardware, viewportToStreamSize } from './stream-prefs.js';
import { createWebCodecsPlayer } from './webcodecs-player.js';
import {
  applyVendorTheme,
  syncVendorStatusRows,
  syncVendorControllerGlyphs,
  syncVendorMuteIcon,
  syncVendorHostLists,
} from './theme.js';
import { initOfficialScreens } from './steamlink-screens.js';

// SteamLink-Tesla Tarayıcı İstemcisi v0.6
// - Hostinger yalnızca ilk WebRTC el sıkışmasını yapar; DataChannel açılınca SSE kapatılır.
// - remoteVideo her zaman muted=true; ses ayrı audioStream -> <audio id="remoteAudio"> ile oynatılır.
// - Tam ekran yan sekmeli Steam Link Ayarları (#settingsView, z-index: 40) & #pinModal (z-index: 60)

const hostShelf = document.getElementById('hostShelf');
const userKeyForm = document.getElementById('userKeyForm');
const userKeyInput = document.getElementById('userKeyInput');
const btnConnectUser = document.getElementById('btnConnectUser');
const btnPlay = document.getElementById('btnPlay');
const btnPin = document.getElementById('btnPin') || document.getElementById('btnSettingsPin');
const btnRefresh = document.getElementById('btnRefresh') || document.getElementById('btnSettingsRefresh');
const btnSettings = document.getElementById('btnSettings');
const btnHelp = document.getElementById('btnHelp');
const hostSelect = document.getElementById('hostSelect');
const helpView = document.getElementById('helpView');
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

const settingsView = document.getElementById('settingsView');
const settingsTablist = document.getElementById('settingsTablist');
const settingsTabs = [...settingsTablist.querySelectorAll('[role="tab"]')];
const settingsPanels = [...settingsView.querySelectorAll('[role="tabpanel"]')];
const btnCloseSettings = document.getElementById('btnCloseSettings');

// Bilgisayar sekmesi elemanları
const settingsPcIcon = document.getElementById('settingsPcIcon');
const settingsPcName = document.getElementById('settingsPcName');
const settingsPcStatus = document.getElementById('settingsPcStatus');
const settingsUserKey = document.getElementById('settingsUserKey');
const btnSettingsPin = document.getElementById('btnSettingsPin');
const btnSettingsRefresh = document.getElementById('btnSettingsRefresh');
const settingsHostListCard = document.getElementById('settingsHostListCard');
const settingsHostList = document.getElementById('settingsHostList');

// Yayın ayarları
const selQuality = document.getElementById('selQuality');
const selResolution = document.getElementById('selResolution');
const selFps = document.getElementById('selFps');
const rngBitrate = document.getElementById('rngBitrate');
const valBitrate = document.getElementById('valBitrate');

// Ses ayarları
const chkAudioEnabled = document.getElementById('chkAudioEnabled');
const rngVolume = document.getElementById('rngVolume');
const valVolume = document.getElementById('valVolume');
const chkLowLatencyAudio = document.getElementById('chkLowLatencyAudio');

// Kontrolcü ayarları
const chkKbMouse = null;
const rngDeadzone = document.getElementById('rngDeadzone');
const valDeadzone = document.getElementById('valDeadzone');
const chkRumble = document.getElementById('chkRumble');
const selTouchMode = document.getElementById('selTouchMode');
const rngTouchOpacity = document.getElementById('rngTouchOpacity');
const valTouchOpacity = document.getElementById('valTouchOpacity');

// Ağ testi
const btnNetworkTest = document.getElementById('btnNetworkTest');
const networkTestResult = document.getElementById('networkTestResult');

// Akış görünümü, ayrılmış video/ses sinkleri ve dokunmatik kontrolcü
const streamView = document.getElementById('streamView');
const remoteVideo = document.getElementById('remoteVideo');
const webcodecsCanvas = document.getElementById('webcodecsCanvas');
const remoteAudio = document.getElementById('remoteAudio');
const audioOverlay = document.getElementById('audioOverlay');
const btnUnmuteOverlay = document.getElementById('btnUnmuteOverlay');
const btnTouchToggle = document.getElementById('btnTouchToggle');
const btnMute = document.getElementById('btnMute');
const btnDisconnect = document.getElementById('btnDisconnect');
const streamStats = document.getElementById('streamStats');

const touchController = document.getElementById('touchController');
const touchStickLeft = document.getElementById('touchStickLeft');
const touchStickRight = document.getElementById('touchStickRight');
const touchDpad = document.getElementById('touchDpad');

const STATS_INTERVAL_MS = 1000;
const MOUSE_MOVE_INTERVAL_MS = 8;
const MENU_POLL_INTERVAL_MS = 50;
const MENU_REPEAT_INITIAL_MS = 340;
const MENU_REPEAT_STEP_MS = 140;
const USER_KEY_RE = /^[a-zA-Z0-9_-]{3,48}$/;
const USER_KEY_STORAGE_KEY = 'sl_user_key';

const TESLA_HW = detectTeslaHardware(
  navigator.userAgent,
  window.devicePixelRatio || 1,
  navigator.hardwareConcurrency || 0,
);

function getViewportOptions() {
  return {
    dpr: window.devicePixelRatio || 1,
    dataSaver: Boolean(navigator.connection?.saveData),
    mcuHint: TESLA_HW.isMcu2 ? 'mcu2' : (TESLA_HW.isMcu3 ? 'mcu3' : null),
  };
}

const PRESET_DEFAULTS = {
  fast: { resolution: '1280x720', fps: '60', bitrate: 15 },
  balanced: { resolution: '1920x1080', fps: '60', bitrate: 20 },
  beautiful: { resolution: '1920x1080', fps: '60', bitrate: 35 },
};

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
let lastMouseMoveAt = 0;
let hadGamepadInput = false;
let streamHandoff = false;
let pendingDeviceApproval = false;
let currentRoomId = null;
let selectedGameId = null;
let activePadKind = 'generic';
const lastSlotPadState = new Map(); // slot -> { sig, sentAt }
let lastBytesReceived = null;
let lastBytesTs = null;
let lastSettingsInvoker = null;
let spectatorActive = false;

// Ping/Pong bekleyen ölçüm istekleri
const pendingPings = new Map();

// Dokunmatik kontrolcü durumu
let touchManualOverride = null; // null = moda göre otomatik, boolean = kullanıcı zorlaması
const touchButtons = new Float32Array(17); // 0..15 standart + 16 Steam Guide
const touchAxes = [0, 0, 0, 0]; // LX, LY, RX, RY

// Gamepad menü navigasyonu durumu
let prevMenuButtons = [];
let activeMenuDir = null;
let menuDirNextAt = 0;

function createMonitorSvg(state = 'waiting') {
  const screenFill = state === 'ready'
    ? '#1a3f66'
    : state === 'waiting'
      ? '#1a2b40'
      : '#121d2b';
  const bezelStroke = state === 'ready'
    ? '#66c0f4'
    : state === 'waiting'
      ? '#f5b942'
      : '#4f6d8e';
  const dotColor = state === 'ready'
    ? '#73c73a'
    : state === 'waiting'
      ? '#f5b942'
      : '#617992';

  return `
    <svg class="monitor-svg" viewBox="0 0 96 76" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="8" y="6" width="80" height="50" rx="5" fill="#0d1724" stroke="${bezelStroke}" stroke-opacity="0.72" stroke-width="2.5" />
      <rect x="13" y="11" width="70" height="40" rx="2.5" fill="${screenFill}" />
      <path d="M13 13.5C13 12.1193 14.1193 11 15.5 11H80.5C81.8807 11 83 12.1193 83 13.5V22L13 38V13.5Z" fill="#ffffff" fill-opacity="0.06" />
      <circle cx="48" cy="31" r="8.5" stroke="#ffffff" stroke-opacity="0.88" stroke-width="2" />
      <circle cx="51" cy="28" r="2.2" fill="#ffffff" fill-opacity="0.92" />
      <path d="M44.5 34.5L50 29" stroke="#ffffff" stroke-opacity="0.92" stroke-width="2" stroke-linecap="round" />
      <circle cx="77" cy="51.5" r="2" fill="${dotColor}" />
      <path d="M40 56L37 66H59L56 56" fill="#2b4562" />
      <rect x="28" y="65" width="40" height="4" rx="2" fill="#4f6d8e" />
    </svg>`;
}

function createKeySvg() {
  return `
    <svg class="key-svg" viewBox="0 0 72 72" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="26" cy="36" r="14" stroke="#66c0f4" stroke-width="3" fill="#132538" />
      <circle cx="24" cy="36" r="4.5" fill="#66c0f4" />
      <path d="M40 36H60M53 36V44M60 36V42" stroke="#66c0f4" stroke-width="3.2" stroke-linecap="round" />
    </svg>`;
}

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

function syncRangeVisual(slider, readoutEl, suffix) {
  if (!slider) return;
  const val = String(slider.value);
  slider.style.setProperty('--attr-min', slider.min || '0');
  slider.style.setProperty('--attr-max', slider.max || '100');
  slider.style.setProperty('--control-value', val);
  const label = `${val}${suffix}`;
  slider.setAttribute('aria-valuetext', label);
  if (readoutEl) readoutEl.textContent = label;
}

function syncAllSliders() {
  syncRangeVisual(rngBitrate, valBitrate, ' Mbps');
  syncRangeVisual(rngVolume, valVolume, '%');
  syncRangeVisual(rngDeadzone, valDeadzone, '%');
  syncRangeVisual(rngTouchOpacity, valTouchOpacity, '%');
}

function applyPresetToFields(preset) {
  const cfg = PRESET_DEFAULTS[preset];
  if (!cfg) return;
  selResolution.value = cfg.resolution;
  selFps.value = cfg.fps;
  rngBitrate.value = String(cfg.bitrate);
  syncRangeVisual(rngBitrate, valBitrate, ' Mbps');
}

function loadSettings() {
  try {
    const savedQ = localStorage.getItem('steamlink.quality');
    if (savedQ && [...selQuality.options].some((o) => o.value === savedQ)) {
      selQuality.value = savedQ;
    }
    if (selQuality.value !== 'custom') {
      applyPresetToFields(selQuality.value);
    }

    const savedRes = localStorage.getItem('steamlink.resolution');
    if (savedRes && [...selResolution.options].some((o) => o.value === savedRes)) {
      selResolution.value = savedRes;
    }
    const savedFps = localStorage.getItem('steamlink.fps');
    if (savedFps && [...selFps.options].some((o) => o.value === savedFps)) {
      selFps.value = savedFps;
    }
    const savedBitrate = Number(localStorage.getItem('steamlink.bitrate'));
    if (Number.isFinite(savedBitrate) && savedBitrate >= 5 && savedBitrate <= 50) {
      rngBitrate.value = String(Math.round(savedBitrate));
    }

    const savedAudio = localStorage.getItem('steamlink.audioEnabled');
    if (savedAudio !== null) chkAudioEnabled.checked = savedAudio === 'true';

    const savedVol = Number(localStorage.getItem('steamlink.volume'));
    if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 100) {
      rngVolume.value = String(Math.round(savedVol));
    }

    const savedLowLat = localStorage.getItem('steamlink.lowLatencyAudio');
    if (savedLowLat !== null) chkLowLatencyAudio.checked = savedLowLat === 'true';

    localStorage.removeItem('steamlink.kbMouse');

    const savedDeadzone = Number(localStorage.getItem('steamlink.deadzone'));
    if (Number.isFinite(savedDeadzone) && savedDeadzone >= 0 && savedDeadzone <= 30) {
      rngDeadzone.value = String(Math.round(savedDeadzone));
    }

    const savedRumble = localStorage.getItem('steamlink.rumble');
    if (savedRumble !== null) chkRumble.checked = savedRumble === 'true';
    else chkRumble.checked = TESLA_HW.defaultRumble;

    const savedTouchMode = localStorage.getItem('steamlink.touchMode');
    if (savedTouchMode && [...selTouchMode.options].some((o) => o.value === savedTouchMode)) {
      selTouchMode.value = savedTouchMode;
    }

    const savedOpacity = Number(localStorage.getItem('steamlink.touchOpacity'));
    if (Number.isFinite(savedOpacity) && savedOpacity >= 20 && savedOpacity <= 100) {
      rngTouchOpacity.value = String(Math.round(savedOpacity));
    }
  } catch {}

  syncAllSliders();
  applyAudioSettings({ sendDc: false });
  applyTouchOpacity();
}

function saveSettings() {
  try {
    localStorage.setItem('steamlink.quality', selQuality.value);
    localStorage.setItem('steamlink.resolution', selResolution.value);
    localStorage.setItem('steamlink.fps', selFps.value);
    localStorage.setItem('steamlink.bitrate', String(rngBitrate.value));
    localStorage.setItem('steamlink.audioEnabled', String(chkAudioEnabled.checked));
    localStorage.setItem('steamlink.volume', String(rngVolume.value));
    localStorage.setItem('steamlink.lowLatencyAudio', String(chkLowLatencyAudio.checked));
    localStorage.removeItem('steamlink.kbMouse');
    localStorage.setItem('steamlink.deadzone', String(rngDeadzone.value));
    localStorage.setItem('steamlink.rumble', String(chkRumble.checked));
    localStorage.setItem('steamlink.touchMode', selTouchMode.value);
    localStorage.setItem('steamlink.touchOpacity', String(rngTouchOpacity.value));
  } catch {}
}

function getEffectiveQualityParam() {
  const qp = window.__slQssPrefs;
  const vpOpts = getViewportOptions();
  if (qp) {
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
      : (qp.customFps > 0 ? Math.round(Number(qp.customFps)) : Number(selFps.value));
    const kbps = qp.customBandwidthMbps > 0
      ? Math.round(qp.customBandwidthMbps * 1000)
      : (qp.bandwidthLimit && qp.bandwidthLimit !== 'auto' && qp.bandwidthLimit !== 'Sınırsız'
        ? Math.round(Number(qp.bandwidthLimit) * 1000)
        : Math.round(Number(rngBitrate.value) * 1000));
    return `${w}x${h}@${fps}:${kbps}`;
  }
  const size = viewportToStreamSize(window.innerWidth, window.innerHeight, vpOpts);
  const kbps = Math.round(Number(rngBitrate.value) * 1000);
  if (selQuality.value !== 'custom') {
    return `${size.width}x${size.height}@${selFps.value}:${kbps}`;
  }
  return `${selResolution.value}@${selFps.value}:${kbps}`;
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

// --- Modal Yardımcıları (PIN Modalı z-index: 60) ---
function showModalDialog(dialog) {
  if (!dialog || dialog.open) return;
  try {
    dialog.showModal();
  } catch {
    dialog.setAttribute('open', '');
  }
}

function closeModalDialog(dialog) {
  if (!dialog || !dialog.open) return;
  try {
    dialog.close();
  } catch {
    dialog.removeAttribute('open');
  }
}

if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutsideDialog = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutsideDialog(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutsideDialog(e, dialog)) closeModalDialog(dialog);
      pressedOutside = false;
    });
  }
}

// --- Tam Ekran Steam Link Ayarları (#settingsView, z-index: 40) ---
function isSettingsOpen() {
  return Boolean(settingsView && !settingsView.hidden);
}

function selectSettingsTab(targetTab, { focusTab = false } = {}) {
  for (const tab of settingsTabs) {
    const active = tab === targetTab;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    const panel = settingsPanels.find((p) => p.getAttribute('aria-labelledby') === tab.id);
    if (panel) panel.hidden = !active;
  }
  targetTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (focusTab) targetTab.focus();
}

settingsTablist.addEventListener('click', (e) => {
  const tab = e.target.closest('[role="tab"]');
  if (tab) selectSettingsTab(tab);
});

settingsTablist.addEventListener('keydown', (e) => {
  const curIdx = settingsTabs.indexOf(document.activeElement);
  if (curIdx === -1) return;
  let nextIdx = curIdx;
  if (e.key === 'ArrowDown') nextIdx = (curIdx + 1) % settingsTabs.length;
  else if (e.key === 'ArrowUp') nextIdx = (curIdx - 1 + settingsTabs.length) % settingsTabs.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = settingsTabs.length - 1;
  else if (e.key === 'ArrowRight') {
    const activePanel = settingsPanels.find((p) => !p.hidden);
    const firstControl = activePanel?.querySelector('button:not(:disabled), input:not(:disabled), select:not(:disabled)');
    if (firstControl) {
      e.preventDefault();
      firstControl.focus();
    }
    return;
  } else return;
  e.preventDefault();
  selectSettingsTab(settingsTabs[nextIdx], { focusTab: true });
});

function renderSettingsComputerPanel() {
  const selectedHost = hosts.find((h) => h.hostId === selectedHostId) || null;
  if (settingsUserKey) {
    settingsUserKey.textContent = userKey || 'Tanımlı Değil';
  }
  if (selectedHost) {
    const ready = Boolean(selectedHost.steamFound);
    settingsPcName.textContent = selectedHost.name || 'Windows PC';
    settingsPcStatus.textContent = ready ? '● Steam Hazır' : '● Steam Bekleniyor';
    settingsPcStatus.className = `computer-summary-status ${ready ? 'ready' : 'waiting'}`;
    settingsPcIcon.innerHTML = createMonitorSvg(ready ? 'ready' : 'waiting');
    btnSettingsPin.disabled = false;
  } else {
    settingsPcName.textContent = userKey ? 'Bilgisayar Bulunamadı' : 'Kullanıcı Kodu Gerekli';
    settingsPcStatus.textContent = userKey ? '○ Bağlı PC Yok' : '○ Kod Girilmedi';
    settingsPcStatus.className = 'computer-summary-status';
    settingsPcIcon.innerHTML = userKey ? createMonitorSvg('empty') : createKeySvg();
    btnSettingsPin.disabled = true;
  }

  if (hosts.length > 0) {
    settingsHostListCard.hidden = false;
    settingsHostList.innerHTML = hosts.map((h) => {
      const isSelected = h.hostId === selectedHostId;
      const ready = Boolean(h.steamFound);
      return `
        <button type="button" class="settings-host-item ${isSelected ? 'selected' : ''}" data-host-id="${escapeHtml(h.hostId)}" aria-pressed="${isSelected}">
          <span>${escapeHtml(h.name || 'Windows PC')}</span>
          <span class="settings-host-badge ${ready ? 'ready' : 'waiting'}">${ready ? '● Hazır' : '● Bekliyor'}</span>
        </button>`;
    }).join('');
    for (const btn of settingsHostList.querySelectorAll('[data-host-id]')) {
      btn.addEventListener('click', () => {
        selectedHostId = btn.dataset.hostId;
        renderHosts();
      });
    }
  } else {
    settingsHostListCard.hidden = true;
    settingsHostList.innerHTML = '';
  }
  syncVendorHostLists(hosts, selectedHostId);
}

function openSettingsView(tabName = null) {
  lastSettingsInvoker = document.activeElement instanceof HTMLElement ? document.activeElement : btnSettings;
  renderSettingsComputerPanel();
  if (tabName) {
    const target = settingsTabs.find((t) => t.dataset.tab === tabName);
    if (target) selectSettingsTab(target);
  }
  settingsView.hidden = false;
  const selectedTab = settingsTabs.find((t) => t.getAttribute('aria-selected') === 'true') || settingsTabs[0];
  selectedTab?.focus({ preventScroll: true });
}

function closeSettingsView() {
  if (!isSettingsOpen()) return;
  saveSettings();
  settingsView.hidden = true;
  const target = lastSettingsInvoker && document.contains(lastSettingsInvoker) ? lastSettingsInvoker : btnSettings;
  target?.focus?.({ preventScroll: true });
  lastSettingsInvoker = null;
}

// --- Ayrılmış Sıfır Tamponlu Ses & Video Oynatma ---
// remoteVideo her zaman muted = true kalır (Chrome ses/video senkron tamponu açmaz).
// Ses ayrı audioStream üzerinden <audio id="remoteAudio"> sinkine gider.
function getExplicitBufferMs() {
  const buf = window.__slQssPrefs?.audioBuffer;
  if (buf === '10 ms') return 10;
  if (buf === '20 ms') return 20;
  if (buf === '30 ms') return 30;
  if (buf === '40 ms') return 40;
  if (buf === 'Otomatik (20 ms)') return null; // adaptive: 0ms -> 80ms on freeze -> 0ms
  return chkLowLatencyAudio.checked ? null : undefined;
}

function applyReceiverLatencyHints() {
  if (!pc || !pc.getReceivers) return;
  const explicitMs = getExplicitBufferMs();
  const targetMs = explicitMs === undefined
    ? undefined
    : (explicitMs === null ? adaptiveJitterFloorMs : explicitMs);

  for (const receiver of pc.getReceivers()) {
    try {
      if ('playoutDelayHint' in receiver) {
        receiver.playoutDelayHint = targetMs === undefined ? undefined : targetMs / 1000;
      }
      if ('jitterBufferTarget' in receiver) {
        receiver.jitterBufferTarget = targetMs;
      }
    } catch {}
  }
}

function updateMuteUi() {
  const isMuted = remoteAudio.muted || !chkAudioEnabled.checked;
  btnMute.textContent = isMuted ? '🔇' : '🔊';
  btnMute.setAttribute('aria-label', isMuted ? 'Sesi Aç' : 'Sesi Kapat');
  syncVendorMuteIcon(isMuted);
}

function applyAudioSettings({ sendDc = true } = {}) {
  const vol = Math.min(1, Math.max(0, Number(rngVolume.value) / 100));
  remoteVideo.muted = true;
  remoteAudio.volume = vol;

  const enabled = chkAudioEnabled.checked;
  if (!enabled) {
    remoteAudio.muted = true;
    audioOverlay.hidden = true;
  } else if (remoteAudio.srcObject && streamView.classList.contains('active')) {
    remoteAudio.muted = false;
    remoteAudio.play().catch(() => {
      audioOverlay.hidden = false;
    });
  }
  if (sendDc) {
    sendControl({ type: 'audio_mute', muted: !enabled });
  }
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
  return fetch(url, { ...options, headers });
}

async function refreshHosts() {
  if (new URLSearchParams(location.search).get('ekran')) return;
  const token = accountToken();
  if (!userKey && !token) {
    hosts = [];
    selectedHostId = null;
    if (btnPin) btnPin.disabled = true;
    if (pillNet) {
      pillNet.textContent = 'Ağ: Kod Gerekli';
      pillNet.classList.remove('ok');
    }
    setHomeRow('rowHostName', 'rowHostMark', 'No Computer', false);
    setHomeRow('rowNetName', 'rowNetMark', 'No Connection', false);
    renderSettingsComputerPanel();
    setStatus('Devam etmek için PC köprüsündeki Kullanıcı Kodunu üstte girin.');
    return;
  }

  setStatus('Bilgisayarlar aranıyor...');
  try {
    const r = token
      ? await apiFetch('/api/hosts', { cache: 'no-store' })
      : await fetch(`/api/hosts?u=${encodeURIComponent(userKey)}`, { cache: 'no-store' });
    const data = await r.json();
    hosts = data.hosts || [];
    renderHosts();
    if (pillNet) {
      pillNet.textContent = `Ağ: ${hosts.length} PC bulundu`;
      pillNet.classList.toggle('ok', hosts.length > 0);
    }
    setStatus(hosts.length ? '' : 'Açık PC bulunamadı. Windows bilgisayarda pc-bridge (node bridge.mjs) çalıştırın.');
  } catch (e) {
    setStatus('Sunucuya erişilemedi: ' + e.message);
  }
}

let lastPadRowKind = 'touch';

function setHomeRow(nameId, markId, label, ok, padKindOverride = null) {
  const name = document.getElementById(nameId);
  const mark = document.getElementById(markId);
  if (name) name.textContent = label;
  if (mark) {
    mark.classList.toggle('ok', Boolean(ok));
    mark.classList.toggle('bad', !ok);
    mark.classList.toggle('alert', !ok);
  }
  if (markId === 'rowHostMark') syncVendorStatusRows({ hostOk: Boolean(ok) });
  else if (markId === 'rowPadMark') {
    if (padKindOverride) lastPadRowKind = padKindOverride;
    syncVendorStatusRows({ padOk: Boolean(ok), padKind: lastPadRowKind });
  } else if (markId === 'rowNetMark') syncVendorStatusRows({ netOk: Boolean(ok) });
}

function renderHosts() {
  if (!hosts.length) {
    selectedHostId = null;
    if (btnPin) btnPin.disabled = true;
    setHomeRow('rowHostName', 'rowHostMark', 'Bilgisayar Yok', false);
    setHomeRow('rowNetName', 'rowNetMark', 'Ağ Testi Hazır', true);
    if (hostShelf) hostShelf.innerHTML = '';
    const gamesRow = document.getElementById('slHomeGames');
    if (gamesRow) { gamesRow.innerHTML = ''; gamesRow.hidden = true; }
    renderSettingsComputerPanel();
    renderGames();
    officialScreens?.refresh?.();
    return;
  }
  if (!selectedHostId || !hosts.some((h) => h.hostId === selectedHostId)) {
    selectedHostId = hosts[0].hostId;
  }
  if (btnPin) btnPin.disabled = false;
  const current = hosts.find((h) => h.hostId === selectedHostId);
  setHomeRow('rowHostName', 'rowHostMark', current?.name || 'Bilgisayar', Boolean(current?.steamFound));
  setHomeRow('rowNetName', 'rowNetMark', 'İyi Bağlantı', true);
  if (hostShelf) {
    hostShelf.innerHTML = hosts.map((h) => `
      <button type="button" class="host-row ${h.hostId === selectedHostId ? 'selected' : ''}" data-id="${escapeHtml(h.hostId)}">${escapeHtml(h.name || 'Bilgisayar')}</button>
    `).join('');
    hostShelf.querySelectorAll('[data-id]').forEach((el) => {
      el.addEventListener('click', () => {
        selectedHostId = el.dataset.id;
        renderHosts();
        if (hostSelect) hostSelect.hidden = true;
      });
    });
  }
  syncVendorHostLists(hosts, selectedHostId);
  renderSettingsComputerPanel();
  renderGames();
  officialScreens?.refresh?.();
}

function renderGames() {
  const shelf = document.getElementById('gameShelf');
  if (!shelf) return;
  const host = hosts.find((item) => item.hostId === selectedHostId);
  const games = host?.games || [];
  const cards = [`<button type="button" class="game-card ${selectedGameId ? '' : 'selected'}" data-game="">Masaüstü</button>`];
  for (const game of games) {
    cards.push(`<button type="button" class="game-card ${selectedGameId === game.appid ? 'selected' : ''}" data-game="${escapeHtml(game.appid)}">${escapeHtml(game.name)}</button>`);
  }
  shelf.innerHTML = cards.join('');
  shelf.querySelectorAll('[data-game]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedGameId = btn.dataset.game || null;
      renderGames();
    });
  });
}

// --- PIN Modalı ---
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
  updateTouchControllerVisibility();
  showModalDialog(pinModal);
}

function closePinModal() {
  closeModalDialog(pinModal);
  pinError.textContent = '';
  btnSubmitPin.disabled = false;
}

// --- Rumble & DataChannel Mesajları ---
function triggerGamepadRumble(msg) {
  if (!chkRumble.checked) return;
  const now = performance.now();
  if (now - lastRumbleAt < 50) return;
  lastRumbleAt = now;

  const strong = Math.min(1, Math.max(0, Number(msg.strong) || 0));
  const weak = Math.min(1, Math.max(0, Number(msg.weak) || 0));
  const duration = Math.min(5000, Math.max(10, Number(msg.durationMs) || 200));

  for (const pad of getActiveGamepads()) {
    try {
      if (pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
        void pad.vibrationActuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration,
          weakMagnitude: weak,
          strongMagnitude: strong,
        }).catch(() => {});
      } else if (pad.hapticActuators?.[0]?.pulse) {
        void pad.hapticActuators[0].pulse(Math.max(strong, weak), duration).catch?.(() => {});
      }
    } catch {}
  }
}

function promptOnScreenKeyboard() {
  const txt = window.prompt('Steam Ekran Klavyesi (gönderilecek metin):', '');
  if (txt) sendControl({ type: 'text', text: txt });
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

  if (msg.type === 'rumble') {
    triggerGamepadRumble(msg);
    return;
  }

  if (msg.type === 'steam_title' && msg.title) {
    document.title = `${msg.title} — SteamLink-Tesla`;
    return;
  }

  if (msg.type === 'steam_capture_failed') {
    const errText = msg.message || 'Ekran yakalama başlatılamadı.';
    setStatus(errText);
    streamStats.textContent = errText;
    return;
  }

  if (msg.type === 'steam_framerate' && Array.isArray(msg.reasonLabels) && msg.reasonLabels.length) {
    setStatus(`FPS kısıtlandı (${msg.framerate} fps): ${msg.reasonLabels.join(', ')}`);
    return;
  }

  if (msg.type === 'steam_show_keyboard') {
    promptOnScreenKeyboard();
    return;
  }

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
    const hasTracks = Boolean(
      (videoStream && videoStream.getTracks().length > 0) ||
      (audioStream && audioStream.getTracks().length > 0)
    );
    if (pc && (pc.connectionState === 'connected' || hasTracks)) {
      if (isSettingsOpen()) closeSettingsView();
      streamView.classList.add('active');
      updateTouchControllerVisibility();
    }
    return;
  }

  if (msg.type === 'pin_error') {
    if (!pinModal.open) openPinModal();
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
    if (pinModal.open && !pinInput.hidden) {
      btnSubmitPin.disabled = false;
      pinError.textContent = '';
    }
    if (!chkAudioEnabled.checked) {
      sendControl({ type: 'audio_mute', muted: true });
    }
    startInputLoop();
    startStatsLoop();
  };
  ch.onmessage = (ev) => handleDataChannelMessage(ev.data);
}

async function attemptPlayback() {
  // Video sinki her zaman sessiz: anında donanım dekodlamasına başlar
  if (remoteVideo.srcObject) {
    remoteVideo.muted = true;
    try {
      await remoteVideo.play();
    } catch {}
  }

  // Ses sinki ayrı <audio id="remoteAudio"> üzerinde: düşük gecikme ve bağımsız oynatma
  if (!remoteAudio.srcObject) {
    updateMuteUi();
    return;
  }

  remoteAudio.volume = Math.min(1, Math.max(0, Number(rngVolume.value) / 100));

  if (!chkAudioEnabled.checked) {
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
    // Tarayıcı otomatik sesi engellediyse overlay üzerinden kullanıcı dokunuşu iste
    remoteAudio.muted = true;
    audioOverlay.hidden = false;
  }
  updateMuteUi();
}

async function unmuteFromUserGesture() {
  try {
    chkAudioEnabled.checked = true;
    saveSettings();
    remoteVideo.muted = true;
    remoteAudio.muted = false;
    remoteAudio.volume = Math.min(1, Math.max(0, Number(rngVolume.value) / 100));
    sendControl({ type: 'audio_mute', muted: false });
    if (remoteVideo.srcObject) {
      await remoteVideo.play().catch(() => {});
    }
    if (remoteAudio.srcObject) {
      await remoteAudio.play();
    }
    audioOverlay.hidden = true;
  } catch (e) {
    setStatus('Ses/video başlatılamadı: ' + e.message);
  }
  updateMuteUi();
}

function attachIncomingTrack(ev) {
  try {
    if (ev.receiver) {
      const explicitMs = getExplicitBufferMs();
      const targetMs = explicitMs === undefined
        ? undefined
        : (explicitMs === null ? adaptiveJitterFloorMs : explicitMs);
      if ('playoutDelayHint' in ev.receiver) {
        ev.receiver.playoutDelayHint = targetMs === undefined ? undefined : targetMs / 1000;
      }
      if ('jitterBufferTarget' in ev.receiver) {
        ev.receiver.jitterBufferTarget = targetMs;
      }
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
      if (!videoStream.getTracks().some((t) => t.id === track.id)) {
        videoStream.addTrack(track);
      }
      if (remoteVideo.srcObject !== videoStream) {
        remoteVideo.muted = true;
        remoteVideo.srcObject = videoStream;
      }
    } else if (track.kind === 'audio') {
      if (!audioStream.getTracks().some((t) => t.id === track.id)) {
        audioStream.addTrack(track);
      }
      if (remoteAudio.srcObject !== audioStream) {
        remoteAudio.srcObject = audioStream;
      }
      remoteAudio.volume = Math.min(1, Math.max(0, Number(rngVolume.value) / 100));
    }
  }

  if (ev.track && ev.track.kind === 'video' && !pinModal.open) {
    if (isSettingsOpen()) closeSettingsView();
    streamView.classList.add('active');
    updateTouchControllerVisibility();
  }
  attemptPlayback();
}

async function collectWebRtcMetrics() {
  if (!pc) return null;
  const iceState = pc.iceConnectionState || pc.connectionState || 'unknown';
  let rttMs = null;
  let jitterMs = null;
  let audioDelayMs = null;
  let packetsLost = 0;
  let packetsReceived = 0;
  let freezeCount = 0;
  let clientBitrateKbps = 0;
  let resText = remoteVideo.videoWidth && remoteVideo.videoHeight
    ? `${remoteVideo.videoWidth}x${remoteVideo.videoHeight}`
    : '--';
  let fpsText = '--';
  let bitrateText = '--';
  let pairText = 'aday yok';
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
        }
        if (typeof s.jitter === 'number') {
          const j = Math.round(s.jitter * 10000) / 10;
          jitterMs = jitterMs === null ? j : Math.max(jitterMs, j);
        }
        if (s.kind === 'video' || s.mediaType === 'video') {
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
        } else if (s.kind === 'audio' || s.mediaType === 'audio') {
          if (
            typeof s.jitterBufferDelay === 'number' &&
            typeof s.jitterBufferEmittedCount === 'number' &&
            s.jitterBufferEmittedCount > 0
          ) {
            if (
              lastAudioJbCount !== null &&
              s.jitterBufferEmittedCount > lastAudioJbCount &&
              s.jitterBufferDelay >= lastAudioJbDelay
            ) {
              const deltaDelay = s.jitterBufferDelay - lastAudioJbDelay;
              const deltaCount = s.jitterBufferEmittedCount - lastAudioJbCount;
              audioDelayMs = Math.round((deltaDelay / deltaCount) * 10000) / 10;
            } else {
              audioDelayMs = Math.round((s.jitterBufferDelay / s.jitterBufferEmittedCount) * 10000) / 10;
            }
            lastAudioJbDelay = s.jitterBufferDelay;
            lastAudioJbCount = s.jitterBufferEmittedCount;
          } else if (typeof s.jitter === 'number') {
            audioDelayMs = Math.round(s.jitter * 10000) / 10;
          }
        }
      }
      if (selectedPair) {
        const local = statsMap.get(selectedPair.localCandidateId);
        const remote = statsMap.get(selectedPair.remoteCandidateId);
        const label = (type) => ({ host: 'yerel', srflx: 'yansıma', prflx: 'eş', relay: 'TURN' }[type] || type || '?');
        pairText = `${label(local?.candidateType)} → ${label(remote?.candidateType)} ${local?.protocol || ''}`.trim();
      }
    }
  } catch {}

  // P0-1: 1 saniyelik delta paket kaybı hesabı (kümülatif toplam yerine)
  const deltaLost = prevPacketsLost !== null ? Math.max(0, packetsLost - prevPacketsLost) : 0;
  const deltaRecv = prevPacketsReceived !== null ? Math.max(0, packetsReceived - prevPacketsReceived) : packetsReceived;
  prevPacketsLost = packetsLost;
  prevPacketsReceived = packetsReceived;

  const freezeDelta = prevFreezeCount !== null ? Math.max(0, freezeCount - prevFreezeCount) : 0;
  prevFreezeCount = freezeCount;

  const deltaTotal = deltaLost + deltaRecv;
  const lossPct = deltaTotal > 0 ? Math.round((deltaLost / deltaTotal) * 1000) / 10 : 0;
  return {
    iceState,
    rttMs,
    jitterMs,
    audioDelayMs,
    packetsLost,
    deltaLost,
    lossPct,
    freezeDelta,
    clientBitrateKbps,
    resText,
    fpsText,
    bitrateText,
    pairText,
  };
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

    // P1-2: Donma / yüksek kayıp patlamasında adaptif jitter tabanını 80 ms'ye çıkar, 20 sn temiz kalınca 0'a indir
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
    streamStats.textContent = `Gecikme ${rttText} · ${m.fpsText} · kayıp ${m.lossPct}% · ${m.bitrateText} · ${m.pairText}`;
    const diag = document.getElementById('iceDiagBody');
    if (diag) {
      diag.textContent = `ICE ${m.iceState}. Seçilen çift: ${m.pairText}. RTT ${rttText}. Ses tamponu ${m.audioDelayMs != null ? `${m.audioDelayMs} ms` : '—'} (hedef ${adaptiveJitterFloorMs} ms).`;
    }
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

// --- Canlı Ağ Testi (Ağ Sekmesi) ---
function measureDataChannelPing(timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!isChannelOpen(controlChannel) && !isChannelOpen(inputChannel)) {
      resolve(null);
      return;
    }
    const ts = Math.round(performance.now() * 1000) / 1000;
    const timer = setTimeout(() => {
      pendingPings.delete(ts);
      resolve(null);
    }, timeoutMs);

    pendingPings.set(ts, (ackAt) => {
      clearTimeout(timer);
      resolve(Math.max(0, Math.round((ackAt - ts) * 10) / 10));
    });

    if (!sendControl({ type: 'ping', ts })) {
      clearTimeout(timer);
      pendingPings.delete(ts);
      resolve(null);
    }
  });
}

async function runNetworkTest() {
  btnNetworkTest.disabled = true;
  networkTestResult.innerHTML = '<div class="net-placeholder">Ağ gecikmesi ölçülüyor...</div>';

  try {
    const httpSamples = [];
    let httpFailed = false;
    const probeKey = userKey || 'net-probe';

    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      try {
        const res = await fetch(`/api/hosts?u=${encodeURIComponent(probeKey)}`, { cache: 'no-store' });
        if (!res.ok) httpFailed = true;
        httpSamples.push(Math.round(performance.now() - t0));
      } catch {
        httpFailed = true;
      }
    }

    const httpAvg = httpSamples.length
      ? Math.round(httpSamples.reduce((a, b) => a + b, 0) / httpSamples.length)
      : null;
    const httpMin = httpSamples.length ? Math.min(...httpSamples) : null;

    const dcRtt = await measureDataChannelPing();
    const rtcMetrics = await collectWebRtcMetrics();

    let summaryText = 'Hostinger sinyalleşme sunucusuna bağlantı hazır.';
    let summaryClass = 'net-summary';
    if (httpFailed && httpSamples.length === 0) {
      summaryText = 'Hostinger sunucusuna erişilemedi.';
      summaryClass = 'net-summary bad';
    } else if (httpAvg != null && httpAvg > 180) {
      summaryText = `Sunucu gecikmesi yüksek (${httpAvg} ms). Bit hızını düşürmeyi deneyin.`;
      summaryClass = 'net-summary warn';
    } else if (rtcMetrics?.rttMs != null) {
      summaryText = `WebRTC P2P aktif (${rtcMetrics.rttMs} ms RTT). Yayın akıcı görünüyor.`;
    }

    const rtcRttVal = rtcMetrics?.rttMs != null ? `${rtcMetrics.rttMs} ms` : 'Yayında ölçülür';
    const rtcJitterVal = rtcMetrics?.jitterMs != null ? `${rtcMetrics.jitterMs} ms` : '--';
    const rtcLossVal = rtcMetrics ? `${rtcMetrics.lossPct}% (${rtcMetrics.packetsLost})` : '--';
    const dcVal = dcRtt != null ? `${dcRtt} ms` : 'Bağlı değil';
    const httpVal = httpAvg != null ? `${httpAvg} ms (min ${httpMin} ms)` : 'Hata';

    networkTestResult.innerHTML = `
      <div class="${summaryClass}">${escapeHtml(summaryText)}</div>
      <div class="net-grid">
        <div class="net-metric">
          <div class="net-metric-label">Hostinger HTTP RTT</div>
          <div class="net-metric-val">${escapeHtml(httpVal)}</div>
        </div>
        <div class="net-metric">
          <div class="net-metric-label">WebRTC P2P RTT</div>
          <div class="net-metric-val">${escapeHtml(rtcRttVal)}</div>
        </div>
        <div class="net-metric">
          <div class="net-metric-label">DataChannel Ping</div>
          <div class="net-metric-val">${escapeHtml(dcVal)}</div>
        </div>
        <div class="net-metric">
          <div class="net-metric-label">Jitter / Paket Kaybı</div>
          <div class="net-metric-val">${escapeHtml(rtcJitterVal)} / ${escapeHtml(rtcLossVal)}</div>
        </div>
      </div>`;
  } finally {
    btnNetworkTest.disabled = false;
  }
}

// --- WebRTC Oturum Başlatma ---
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
  streamHandoff = false;
  touchManualOverride = null;
  spectatorActive = false;
  const btnSpec = document.getElementById('btnStreamSpectator');
  if (btnSpec) btnSpec.textContent = 'İzleyici Modu: Kapalı';
  const movedOverlay = document.getElementById('movedOverlay');
  if (movedOverlay) movedOverlay.hidden = true;

  const roomId = randomHex(16);
  currentRoomId = roomId;
  pendingDeviceApproval = false;
  const qp = window.__slQssPrefs;
  const vpOpts = getViewportOptions();
  const qualityParam = getEffectiveQualityParam();
  const size = viewportToStreamSize(window.innerWidth, window.innerHeight, vpOpts);
  setStatus('Bağlantı kuruluyor...');
  streamStats.textContent = 'Bağlanıyor...';

  let iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
  try {
    const iceRes = await apiFetch(`/api/ice?u=${encodeURIComponent(userKey || '')}&hostId=${encodeURIComponent(selectedHostId)}`, { cache: 'no-store' });
    const iceJson = await iceRes.json();
    if (Array.isArray(iceJson.iceServers) && iceJson.iceServers.length) iceServers = iceJson.iceServers;
    const natBox = document.getElementById('natBox');
    if (natBox) {
      const lines = iceJson.nat?.manual || [];
      natBox.textContent = lines.length ? lines.join(' ') : (iceJson.nat?.portMapOk ? 'UPnP port yönlendirmesi hazır.' : 'ICE yapılandırması köprüden geldi.');
    }
  } catch {}

  videoStream = new MediaStream();
  audioStream = new MediaStream();
  remoteVideo.muted = true;
  const allowDirect = qp?.allowDirect;
  const rtcConfig = { iceServers };
  if (allowDirect === 'Devre dışı') rtcConfig.iceTransportPolicy = 'relay';
  pc = new RTCPeerConnection(rtcConfig);

  pc.addTransceiver('video', { direction: 'recvonly' });
  const micRequested = mode === 'stream' && qp?.microphone === 'Etkin' && navigator.mediaDevices?.getUserMedia;
  const audioTransceiver = pc.addTransceiver('audio', { direction: micRequested ? 'sendrecv' : 'recvonly' });

  // P1-6: Ses için audio/red destekleniyorsa Opus'tan önce tercih et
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
        if (!remoteReady) {
          pendingIce.push(msg.payload);
        } else {
          try { await pc.addIceCandidate(msg.payload); } catch {}
        }
      } else if (msg.type === 'stream_moved') {
        showStreamMoved(msg.payload?.reason);
      } else if (msg.type === 'device_required') {
        pendingDeviceApproval = true;
        openPinModal({ message: 'Bu tarayıcı henüz onaylı değil. PC konsolunda veya http://127.0.0.1:47989 sayfasında görünen 4 haneli PIN’i girin.' });
      } else if (msg.type === 'device_ok') {
        pendingDeviceApproval = false;
        closePinModal();
        setStatus('Cihaz onaylandı. Yayın başlıyor...');
      } else if (msg.type === 'device_denied') {
        pinError.textContent = 'PIN yanlış veya süresi doldu. PC konsolundaki yeni PIN’i deneyin.';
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
      if (mode === 'stream') {
        if (isSettingsOpen()) closeSettingsView();
        streamView.classList.add('active');
        updateTouchControllerVisibility();
      }
      setStatus('');
    }
  };

  pc.onconnectionstatechange = async () => {
    if (!pc) return;
    if (pc.connectionState === 'connected') {
      if (disconnectedIceTimer) { clearTimeout(disconnectedIceTimer); disconnectedIceTimer = null; }
      if (mode === 'stream') {
        if (isSettingsOpen()) closeSettingsView();
        streamView.classList.add('active');
        updateTouchControllerVisibility();
      }
      setStatus('');
      startStatsLoop();
    } else if (!streamHandoff && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')) {
      setStatus('Bağlantı zayıf, yeniden deneniyor...');
      if (pc.connectionState === 'failed') {
        await triggerIceRestart();
      } else if (!disconnectedIceTimer) {
        // P1-7: 2 saniye boyunca disconnected kalırsa ICE restart başlat
        disconnectedIceTimer = setTimeout(() => {
          disconnectedIceTimer = null;
          if (pc && pc.connectionState === 'disconnected') {
            void triggerIceRestart();
          }
        }, 2000);
      }
    }
  };

  await apiFetch('/api/session/start', {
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

  if (mode === 'pair') return;

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await apiFetch('/api/room/signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId, from: 'client', type: 'offer', payload: offer }),
  });
}

// --- Fiziksel Gamepad & Ölü Bölge & Sanal Touch Birleştirme ---
function getActiveGamepads() {
  if (!navigator.getGamepads) return [];
  return [...navigator.getGamepads()].filter(Boolean);
}

function updateGamepadPill(pads) {
  if (pads.length > 0) {
    const kind = detectControllerKind(pads[0].id);
    const label = controllerLabel(kind);
    if (pillPad) {
      pillPad.textContent = 'Kol: ' + label;
      pillPad.classList.add('ok');
    }
    setHomeRow('rowPadName', 'rowPadMark', label, true, kind === 'steam' ? 'steam' : 'gamepad');
  } else if (selTouchMode?.value !== 'off') {
    if (pillPad) {
      pillPad.textContent = 'Kol: Dokunmatik Kontrolcü';
      pillPad.classList.add('ok');
    }
    setHomeRow('rowPadName', 'rowPadMark', 'Dokunmatik Kontrolcü', true, 'touch');
  } else {
    if (pillPad) {
      pillPad.textContent = 'Kol: Bağlı Değil';
      pillPad.classList.remove('ok');
    }
    setHomeRow('rowPadName', 'rowPadMark', 'Bağlı Kontrolcü Yok', false, 'gamepad');
  }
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
  return (navigator.maxTouchPoints > 0) || ('ontouchstart' in window);
}

function applyTouchOpacity() {
  const opacity = Math.min(1, Math.max(0.2, Number(rngTouchOpacity.value) / 100));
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
  const pads = getActiveGamepads();
  const isStreaming = streamView.classList.contains('active') && !pinModal.open;
  let shouldShow = false;

  if (isStreaming) {
    if (touchManualOverride !== null) {
      shouldShow = touchManualOverride;
    } else if (selTouchMode.value === 'on') {
      shouldShow = true;
    } else if (selTouchMode.value === 'off') {
      shouldShow = false;
    } else {
      shouldShow = pads.length === 0 && isTouchCapableDevice();
    }
  }

  const wasHidden = touchController.hidden;
  touchController.hidden = !shouldShow;
  btnTouchToggle.setAttribute('aria-pressed', String(shouldShow));
  if (!shouldShow && !wasHidden) {
    resetTouchControllerState();
  }
}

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
  baseEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault();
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
  dpadEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault();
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

function buildGamepadSlotState(phys, slot, includeTouch) {
  const deadzonePct = Number(rngDeadzone.value) || 0;
  const norm = phys ? normalizeGamepad(phys) : null;
  const kind = norm?.kind || 'generic';
  const buttons = new Array(18).fill(0);
  for (let i = 0; i < 18; i++) {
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
    buttons,
    axes: [pickAxis(plx, tlx), pickAxis(ply, tly), pickAxis(prx, trx), pickAxis(pry, try_)],
    triggers: [buttons[6], buttons[7]],
    gyro: norm?.gyro || null,
    accel: norm?.accel || null,
    touch: norm?.touch || null,
  };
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
}

function startInputLoop() {
  if (padRafId) cancelAnimationFrame(padRafId);

  const tick = () => {
    if (!pc) {
      padRafId = null;
      return;
    }
    const pads = getActiveGamepads();
    updateGamepadPill(pads);
    updateTouchControllerVisibility();

    const canSend = !pinModal.open
      && window.__slQssPrefs?.inputEnabled !== 'Devre dışı'
      && (isChannelOpen(inputChannel) || isChannelOpen(controlChannel))
      && !streamHandoff;

    if (canSend) {
      const touchVisible = !touchController.hidden;
      const hasSource = pads.length > 0 || touchVisible;
      if (hasSource || hadGamepadInput) {
        const slotCount = Math.max(touchVisible || hadGamepadInput ? 1 : 0, Math.min(4, pads.length));
        const now = performance.now();
        let anyActive = false;

        for (let i = 0; i < slotCount; i += 1) {
          const pad = pads[i] || null;
          const slot = pad && Number.isInteger(pad.index) ? Math.max(0, Math.min(3, pad.index)) : i;
          const state = buildGamepadSlotState(pad, slot, i === 0);
          if (i === 0 && state.kind !== activePadKind) {
            activePadKind = state.kind;
            pillPad.textContent = `Kol: ${controllerLabel(state.kind)}`;
            applyHintFaces(state.kind);
          }
          if (hasSource || state.buttons.some((v) => v > 0) || state.axes.some((v) => v !== 0)) {
            anyActive = true;
          }

          const sig = `${state.kind}|${state.buttons.join(',')}|${state.axes.join(',')}`;
          const prev = lastSlotPadState.get(slot);
          if (prev && prev.sig === sig && now - prev.sentAt < 100) continue;
          lastSlotPadState.set(slot, { sig, sentAt: now });

          if (state.gyro || state.accel || state.touch) {
            sendInput({
              t: 'gp',
              i: state.slot,
              k: state.kind,
              b: state.buttons,
              a: state.axes,
              gyro: state.gyro,
              accel: state.accel,
              touch: state.touch,
            });
          } else {
            // P0-4: Kompakt 18 baytlık ikili WebRTC DataChannel paketi
            sendInput(encodeGamepadBinary(state));
          }
        }
        hadGamepadInput = anyActive;
      }
    }

    padRafId = requestAnimationFrame(tick);
  };

  padRafId = requestAnimationFrame(tick);
}

// --- Gamepad Menü Uzamsal Navigasyonu (Ana Ekran, #settingsView & #pinModal) ---
function isElementVisible(el) {
  if (!el) return false;
  if (typeof el.checkVisibility === 'function') {
    return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
  }
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function getNavigationScope() {
  if (pinModal.open) return pinModal;
  if (isSettingsOpen()) return settingsView;
  if (hostSelect && !hostSelect.hidden) return hostSelect;
  if (helpView && !helpView.hidden) return helpView;
  const streamMenu = document.getElementById('streamMenu');
  if (streamMenu && !streamMenu.hidden) return streamMenu;
  return document.querySelector('.app');
}

function getSpatialCandidates(scope) {
  const selector = '.host-row[data-id], button:not(:disabled):not([data-nav="skip"]), input:not(:disabled):not([type="hidden"]), select:not(:disabled)';
  return [...scope.querySelectorAll(selector)].filter((el) => isElementVisible(el));
}

function findSpatialCandidate(current, candidates, dir) {
  if (!candidates.length) return null;
  if (!current || !candidates.includes(current)) {
    const selected = candidates.find((el) => el.classList.contains('selected'));
    return selected || candidates[0];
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

function stepRangeInput(rangeEl, deltaSign) {
  const min = Number(rangeEl.min || 0);
  const max = Number(rangeEl.max || 100);
  const step = Number(rangeEl.step || 1);
  const next = Math.min(max, Math.max(min, Number(rangeEl.value) + deltaSign * step));
  if (next !== Number(rangeEl.value)) {
    rangeEl.value = String(next);
    rangeEl.dispatchEvent(new Event('input', { bubbles: true }));
    rangeEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function handleGamepadMenuDirection(dir) {
  const scope = getNavigationScope();
  const active = document.activeElement;

  if (isSettingsOpen() && active) {
    if (active.getAttribute('role') === 'tab' && (dir === 'up' || dir === 'down')) {
      const idx = settingsTabs.indexOf(active);
      if (idx !== -1) {
        if (dir === 'down' && idx === settingsTabs.length - 1) {
          btnCloseSettings.focus({ preventScroll: true });
          return;
        }
        const nextIdx = (idx + (dir === 'down' ? 1 : -1) + settingsTabs.length) % settingsTabs.length;
        selectSettingsTab(settingsTabs[nextIdx], { focusTab: true });
        return;
      }
    }
    if (active === btnCloseSettings && dir === 'up') {
      const lastTab = settingsTabs[settingsTabs.length - 1];
      if (lastTab) {
        selectSettingsTab(lastTab, { focusTab: true });
        return;
      }
    }
    if (active.matches?.('input[type="range"]') && (dir === 'left' || dir === 'right')) {
      stepRangeInput(active, dir === 'right' ? 1 : -1);
      return;
    }
  }

  const candidates = getSpatialCandidates(scope);
  const next = findSpatialCandidate(active, candidates, dir);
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

function activateFocusedMenuElement() {
  const el = document.activeElement;
  if (!el || el === document.body) {
    if (!pinModal.open && !isSettingsOpen() && !btnPlay.disabled) {
      startWebRtcSession('stream');
    }
    return;
  }

  if (el.classList.contains('host-row') && el.dataset.id) {
    selectedHostId = el.dataset.id;
    renderHosts();
    if (hostSelect) hostSelect.hidden = true;
    btnPlay?.focus();
    return;
  }
  if (el.id === 'btnHostRow') {
    if (hostSelect) hostSelect.hidden = false;
    hostSelect?.querySelector('[data-id], button')?.focus();
    return;
  }
  if (el.tagName === 'SELECT') {
    const nextIdx = (el.selectedIndex + 1) % el.options.length;
    el.selectedIndex = nextIdx;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }

  if (typeof el.click === 'function') {
    el.click();
  }
}

setInterval(() => {
  const pads = getActiveGamepads();
  updateGamepadPill(pads);
  if (streamView.classList.contains('active') || pads.length === 0) {
    prevMenuButtons = [];
    activeMenuDir = null;
    return;
  }

  const pad = pads[0];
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

  if (justPressed(1)) {
    if (pinModal.open) closePinModal();
    else if (isSettingsOpen()) closeSettingsView();
    else if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
  } else if (justPressed(0)) {
    activateFocusedMenuElement();
  } else if (!pinModal.open && isSettingsOpen() && (justPressed(4) || justPressed(5))) {
    const curTabIdx = settingsTabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    const step = justPressed(5) ? 1 : -1;
    const nextIdx = (Math.max(0, curTabIdx) + step + settingsTabs.length) % settingsTabs.length;
    selectSettingsTab(settingsTabs[nextIdx], { focusTab: true });
  } else if (!pinModal.open && !isSettingsOpen()) {
    if (justPressed(2)) openSettingsView();
    if (justPressed(3)) refreshHosts();
  }

  prevMenuButtons = cur;
}, MENU_POLL_INTERVAL_MS);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isSettingsOpen() && !pinModal.open) {
    e.preventDefault();
    closeSettingsView();
  }
});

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

function cleanupConnection() {
  if (padRafId) { cancelAnimationFrame(padRafId); padRafId = null; }
  if (statsIntervalId) { clearInterval(statsIntervalId); statsIntervalId = null; }
  if (disconnectedIceTimer) { clearTimeout(disconnectedIceTimer); disconnectedIceTimer = null; }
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
  resetTouchControllerState();

  remoteVideo.srcObject = null;
  remoteVideo.muted = true;
  remoteVideo.hidden = false;
  if (webcodecsCanvas) webcodecsCanvas.hidden = true;
  remoteAudio.srcObject = null;
  remoteAudio.muted = !chkAudioEnabled.checked;
  audioOverlay.hidden = true;
  streamView.classList.remove('active');
  updateTouchControllerVisibility();
  updateMuteUi();
}

window.addEventListener('gamepadconnected', () => {
  updateGamepadPill(getActiveGamepads());
  updateTouchControllerVisibility();
});
window.addEventListener('gamepaddisconnected', () => {
  updateGamepadPill(getActiveGamepads());
  updateTouchControllerVisibility();
});

// --- Olay Dinleyicileri ---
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
  if (pendingDeviceApproval) {
    apiFetch('/api/room/signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: currentRoomId, from: 'client', type: 'device_pin', payload: { pin } }),
    }).catch(() => {
      pinError.textContent = 'PIN gönderilemedi.';
    });
    return;
  }
  if (!sendControl({ type: 'pin_submit', pin })) {
    pinError.textContent = 'PC bağlantısı henüz hazır değil, birkaç saniye bekleyin.';
    return;
  }
  pinError.textContent = '';
  btnSubmitPin.disabled = true;
});

function startPinPairingFlow() {
  openPinModal({
    message: 'PC köprüsüne bağlanılıyor. Steam’de görünen 4 haneli PIN kodunu girin:',
  });
  startWebRtcSession('pair');
}

const officialScreens = initOfficialScreens({
  getState: () => ({ hosts, selectedHostId, userKey, pads: getActiveGamepads() }),
  selectHost: (id) => { selectedHostId = id; renderHosts(); },
  refreshHosts: () => refreshHosts(),
  setUserKey: (k) => {
    const valid = sanitizeUserKey(k);
    if (valid) {
      userKey = valid;
      if (userKeyInput) userKeyInput.value = userKey;
      persistUserKey(userKey);
      updateUrlUserKey(userKey);
      refreshHosts();
    }
  },
  claimCode: (code) => claimCurrentPc(code),
  startPinPairing: () => startPinPairingFlow(),
  submitPinCode: (pin) => {
    if (pinInput) pinInput.value = pin;
    pinForm?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  },
  disconnect: () => cleanupConnection(),
  onPrefsChanged: (qp) => {
    applyReceiverLatencyHints();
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

btnPlay.addEventListener('click', () => startWebRtcSession('stream'));
btnPin.addEventListener('click', startPinPairingFlow);
btnSettingsPin.addEventListener('click', startPinPairingFlow);
btnRefresh.addEventListener('click', refreshHosts);
btnSettingsRefresh.addEventListener('click', refreshHosts);
btnSettings.addEventListener('click', () => officialScreens ? officialScreens.navigate('settings') : openSettingsView());
btnHelp?.addEventListener('click', () => officialScreens ? officialScreens.navigate('support') : (helpView && (helpView.hidden = false)));
document.getElementById('btnCloseHelp')?.addEventListener('click', () => { if (helpView) helpView.hidden = true; btnHelp?.focus(); });
document.getElementById('btnHostRow')?.addEventListener('click', () => officialScreens ? officialScreens.navigate('computers') : (hostSelect && (hostSelect.hidden = false)));
document.getElementById('btnPadRow')?.addEventListener('click', () => officialScreens?.navigate('controllers'));
document.getElementById('btnNetRow')?.addEventListener('click', () => officialScreens?.navigate(selectedHostId ? 'network-test' : 'streaming-presets'));
document.getElementById('btnCloseHosts')?.addEventListener('click', () => { if (hostSelect) hostSelect.hidden = true; });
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
document.getElementById('btnStreamKeyboard')?.addEventListener('click', () => {
  promptOnScreenKeyboard();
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
  setStatus('PC uyku moduna alınıyor...');
});
document.getElementById('btnDisconnectMenu')?.addEventListener('click', () => {
  document.getElementById('btnDisconnect')?.click();
});

function fitStages() {
  const scale = Math.min(window.innerWidth / 1024, window.innerHeight / 498);
  const x = (window.innerWidth - 1024 * scale) / 2;
  const y = (window.innerHeight - 498 * scale) / 2;
  document.querySelectorAll('.sl-stage').forEach((stage) => {
    stage.style.transform = `scale(${scale})`;
    stage.style.left = `${x}px`;
    stage.style.top = `${y}px`;
  });
}
fitStages();
window.addEventListener('resize', fitStages);
function syncAllVendorDynamic() {
  const current = hosts.find((h) => h.hostId === selectedHostId);
  const hostOk = Boolean(current?.steamFound);
  const padOk = document.getElementById('rowPadMark')?.classList.contains('ok') || false;
  const netOk = document.getElementById('rowNetMark')?.classList.contains('ok') || false;
  syncVendorStatusRows({ hostOk, padOk, netOk, padKind: lastPadRowKind });
  syncVendorHostLists(hosts, selectedHostId);
  syncVendorMuteIcon(remoteAudio.muted || !chkAudioEnabled.checked);
  syncVendorControllerGlyphs(activePadKind);
  officialScreens?.refresh?.();
  const q = selQuality?.value;
  document.querySelectorAll('#streamPresetRow .preset-card-btn').forEach((n) => {
    n.classList.toggle('active', n.dataset.preset === q);
  });
}
applyVendorTheme().then((ok) => { if (ok) syncAllVendorDynamic(); }).catch(() => {});
btnPlay?.focus();
btnClosePin.addEventListener('click', closePinModal);
btnCloseSettings.addEventListener('click', closeSettingsView);

// Ayar kontrolleri
selQuality.addEventListener('change', () => {
  if (selQuality.value !== 'custom') applyPresetToFields(selQuality.value);
  document.querySelectorAll('#streamPresetRow .preset-card-btn').forEach((n) => {
    n.classList.toggle('active', n.dataset.preset === selQuality.value);
  });
  saveSettings();
});
for (const customCtrl of [selResolution, selFps]) {
  customCtrl.addEventListener('change', () => {
    selQuality.value = 'custom';
    saveSettings();
  });
}
rngBitrate.addEventListener('input', () => {
  selQuality.value = 'custom';
  syncRangeVisual(rngBitrate, valBitrate, ' Mbps');
  saveSettings();
});

chkAudioEnabled.addEventListener('change', () => {
  applyAudioSettings({ sendDc: true });
  saveSettings();
});
rngVolume.addEventListener('input', () => {
  syncRangeVisual(rngVolume, valVolume, '%');
  applyAudioSettings({ sendDc: false });
  saveSettings();
});
chkLowLatencyAudio.addEventListener('change', () => {
  applyReceiverLatencyHints();
  saveSettings();
});

rngDeadzone.addEventListener('input', () => {
  syncRangeVisual(rngDeadzone, valDeadzone, '%');
  saveSettings();
});
chkRumble.addEventListener('change', saveSettings);
selTouchMode.addEventListener('change', () => {
  touchManualOverride = null;
  updateTouchControllerVisibility();
  saveSettings();
});
rngTouchOpacity.addEventListener('input', () => {
  syncRangeVisual(rngTouchOpacity, valTouchOpacity, '%');
  applyTouchOpacity();
  saveSettings();
});

btnNetworkTest.addEventListener('click', runNetworkTest);

btnUnmuteOverlay.addEventListener('click', unmuteFromUserGesture);
btnMute.addEventListener('click', () => {
  if (remoteAudio.muted || !chkAudioEnabled.checked) {
    unmuteFromUserGesture();
  } else {
    chkAudioEnabled.checked = false;
    remoteAudio.muted = true;
    sendControl({ type: 'audio_mute', muted: true });
    saveSettings();
    updateMuteUi();
  }
});

btnTouchToggle.addEventListener('click', () => {
  const currentlyVisible = !touchController.hidden;
  touchManualOverride = !currentlyVisible;
  updateTouchControllerVisibility();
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

document.getElementById('accountForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  await submitAccount('/api/account/login');
});
document.getElementById('btnRegister')?.addEventListener('click', () => submitAccount('/api/account/register'));
document.getElementById('claimForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  await claimCurrentPc(document.getElementById('claimCode')?.value || '');
});

async function submitAccount(path) {
  const username = document.getElementById('accountName')?.value || '';
  const password = document.getElementById('accountPass')?.value || '';
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    setStatus(data.error || 'Hesap işlemi başarısız');
    return;
  }
  localStorage.setItem('steamlink.accountToken', data.token);
  setStatus(`Giriş yapıldı: ${data.username}`);
  const pending = new URLSearchParams(location.search).get('claim');
  if (pending) await claimCurrentPc(pending);
  else refreshHosts();
}

async function claimCurrentPc(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!accountToken()) {
    setStatus('Önce hesap oluşturun veya giriş yapın, sonra PC kodunu girin.');
    openSettingsView('computer');
    return;
  }
  const res = await apiFetch('/api/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: clean }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setStatus(data.error || 'PC bağlanamadı');
    return;
  }
  setStatus(`${data.name || 'PC'} hesabınıza bağlandı`);
  refreshHosts();
}

initUserKey();
const pendingClaim = new URLSearchParams(location.search).get('claim');
if (pendingClaim && accountToken()) claimCurrentPc(pendingClaim);
else if (pendingClaim) openSettingsView('computer');
initTouchController();
loadSettings();
updateMuteUi();
refreshHosts();
setInterval(refreshHosts, 15_000);
applyHintFaces('generic');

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
    setHomeRow('rowPadName', 'rowPadMark', 'Bağlı Kontrolcü Yok', false, 'gamepad');
    setHomeRow('rowNetName', 'rowNetMark', 'Bağlantı Yok', false);
  } else if (padParam === 'ps') {
    setHomeRow('rowPadName', 'rowPadMark', 'DualSense Wireless Controller', true, 'gamepad');
    setHomeRow('rowNetName', 'rowNetMark', 'İyi Bağlantı', true);
  } else {
    setHomeRow('rowPadName', 'rowPadMark', 'Dokunmatik Kontrolcü', true, 'touch');
    setHomeRow('rowNetName', 'rowNetMark', 'İyi Bağlantı', true);
  }
  const officialRoutes = new Set([
    'welcome', 'computers', 'other-computer', 'settings', 'computer-settings',
    'pairing', 'controllers', 'pair-controller', 'controller-test',
    'streaming-presets', 'streaming-topics', 'topic-general', 'topic-video',
    'topic-input', 'topic-network', 'topic-audio', 'network-test', 'connecting',
    'support', 'virtualhere',
  ]);
  if (officialRoutes.has(preview)) {
    officialScreens?.navigate(preview);
  } else if (preview === 'bilgisayarlar') {
    officialScreens?.navigate('computers');
  } else if (preview === 'yardim') {
    officialScreens?.navigate('support');
  } else if (preview === 'yayin' || preview === 'tasindi' || preview === 'menu') {
    streamView.classList.add('active');
    streamStats.textContent = 'Gecikme 28 ms · 60 fps · kayıp 0.1% · 12.0 Mbps · yerel → yerel udp';
  }
  if (preview === 'menu') {
    const sm = document.getElementById('streamMenu');
    if (sm) sm.hidden = false;
    touchController.hidden = false;
  }
  if (preview === 'tasindi') showStreamMoved('other_device');
  if (preview === 'pin') openPinModal({ message: 'PC konsolundaki 4 haneli PIN’i girin.' });
  if (preview === 'ayarlar') officialScreens?.navigate('settings');
}

// === Canlı Performans HUD'ı (Stream Overlay) & Tam Gamepad Menü Navigasyonu ===
(() => {
  const btnPerfHud = document.getElementById('btnPerfHud');
  const perfHud = document.getElementById('perfHud');
  const hudFps = document.getElementById('hudFps');
  const hudRtt = document.getElementById('hudRtt');
  const hudBitrate = document.getElementById('hudBitrate');
  const hudLoss = document.getElementById('hudLoss');
  const hudNet = document.getElementById('hudNet');

  let prevBytes = 0;
  let prevTs = 0;
  let hudPrevLost = null;
  let hudPrevRecv = null;

  if (btnPerfHud && perfHud) {
    btnPerfHud.addEventListener('click', () => {
      const next = perfHud.hidden;
      perfHud.hidden = !next;
      btnPerfHud.setAttribute('aria-pressed', String(next));
    });
  }

  setInterval(async () => {
    if (!perfHud || perfHud.hidden || typeof pc === 'undefined' || !pc || pc.connectionState !== 'connected') return;
    try {
      const stats = await pc.getStats();
      let fps = '--';
      let rtt = '-- ms';
      let bitrate = '-- Mbps';
      let loss = '0%';
      let net = '--';

      stats.forEach((r) => {
        if (r.type === 'inbound-rtp' && r.kind === 'video') {
          if (r.framesPerSecond) fps = Math.round(r.framesPerSecond);
          if (typeof r.packetsReceived === 'number' && typeof r.packetsLost === 'number') {
            const dLost = hudPrevLost !== null ? Math.max(0, r.packetsLost - hudPrevLost) : 0;
            const dRecv = hudPrevRecv !== null ? Math.max(0, r.packetsReceived - hudPrevRecv) : r.packetsReceived;
            hudPrevLost = r.packetsLost;
            hudPrevRecv = r.packetsReceived;
            const dTot = dLost + dRecv;
            if (dTot > 0) loss = `${((dLost / dTot) * 100).toFixed(1)}%`;
          }
          if (prevTs && r.timestamp > prevTs && r.bytesReceived >= prevBytes) {
            const mbps = ((r.bytesReceived - prevBytes) * 8) / ((r.timestamp - prevTs) * 1000);
            bitrate = `${mbps.toFixed(1)} Mbps`;
          }
          prevBytes = r.bytesReceived || 0;
          prevTs = r.timestamp || 0;
        }
        if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
          if (typeof r.currentRoundTripTime === 'number') {
            rtt = `${Math.round(r.currentRoundTripTime * 1000)} ms`;
          }
          const local = stats.get(r.localCandidateId);
          if (local) {
            net = local.candidateType === 'relay' ? 'TURN' : (local.candidateType === 'host' ? 'LAN' : 'WAN');
          }
        }
      });

      if (hudFps) hudFps.textContent = String(fps);
      if (hudRtt) hudRtt.textContent = rtt;
      if (hudBitrate) hudBitrate.textContent = bitrate;
      if (hudLoss) hudLoss.textContent = loss;
      if (hudNet) hudNet.textContent = net;
    } catch {}
  }, 1000);

  // Gamepad ile Menü Navigasyonu (streamView kapalıyken D-Pad / Sol Analog + A/B)
  let lastNavAt = 0;
  let lastBtnA = false;
  let lastBtnB = false;

  function getFocusableElements() {
    return [...document.querySelectorAll('button, [href], input, select, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled && el.offsetParent !== null);
  }

  function moveFocus(dir) {
    const els = getFocusableElements();
    if (!els.length) return;
    const cur = document.querySelector('.gp-focus') || document.activeElement;
    let idx = els.indexOf(cur);
    if (idx < 0) idx = 0;
    else idx = (idx + dir + els.length) % els.length;
    els.forEach((e) => e.classList.remove('gp-focus'));
    els[idx].classList.add('gp-focus');
    els[idx].focus({ preventScroll: false });
  }

  function pollMenuGamepad() {
    const sv = document.getElementById('streamView');
    const inStream = sv && sv.classList.contains('active');
    if (!inStream && navigator.getGamepads) {
      const pad = [...navigator.getGamepads()].find(Boolean);
      if (pad) {
        const now = performance.now();
        const up = pad.buttons[12]?.pressed || (pad.axes[1] ?? 0) < -0.6;
        const down = pad.buttons[13]?.pressed || (pad.axes[1] ?? 0) > 0.6;
        const left = pad.buttons[14]?.pressed || (pad.axes[0] ?? 0) < -0.6;
        const right = pad.buttons[15]?.pressed || (pad.axes[0] ?? 0) > 0.6;
        if ((up || left) && now - lastNavAt > 180) {
          moveFocus(-1);
          lastNavAt = now;
        } else if ((down || right) && now - lastNavAt > 180) {
          moveFocus(1);
          lastNavAt = now;
        }
        const aPressed = Boolean(pad.buttons[0]?.pressed);
        if (aPressed && !lastBtnA) {
          const target = document.querySelector('.gp-focus') || document.activeElement;
          if (target && typeof target.click === 'function') target.click();
        }
        lastBtnA = aPressed;

        const bPressed = Boolean(pad.buttons[1]?.pressed);
        if (bPressed && !lastBtnB) {
          const closeBtn = document.querySelector('.modal.open .btn-close, .sl-overlay:not([hidden]) button');
          if (closeBtn) closeBtn.click();
        }
        lastBtnB = bPressed;
      }
    }
    requestAnimationFrame(pollMenuGamepad);
  }
  requestAnimationFrame(pollMenuGamepad);
})();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
