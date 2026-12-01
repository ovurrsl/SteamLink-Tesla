// Resmi Steam Link 1.4.9 / 1.4.5 QSS Ekran Yönlendiricisi, Türkçe Metinler,
// CPanelDialog, Görsel Kontrolcü Test/Atama Sihirbazı ve DualSense WebHID Arayüzü.
import { getVendorManifest, resolveVendorAsset } from './theme.js';
import { detectTeslaHardware } from './stream-prefs.js';
import { controllerLabel, detectDetailedControllerKind } from './gamepad-map.js';

const PREFS_KEY = 'steamlink.qss.prefs.v1';
const WELCOMED_KEY = 'steamlink.welcomed';

const _hwProfile = detectTeslaHardware(
  typeof navigator !== 'undefined' ? navigator.userAgent : '',
  typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1,
  typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 0) : 0,
);

export const DEFAULT_PREFS = {
  // Genel
  perfOverlay: 'Simgeleri Göster', // Devre dışı | Simgeleri Göster | Detayları Göster
  launchMode: 'Geniş Ekran',       // Geniş Ekran | Masaüstü
  gameShortcuts: 'Etkin',          // Etkin | Devre dışı
  hostDisplayMode: 'İstemci',      // Yok | İstemci | Özel
  customDisplayDevice: '',
  // Görüntü
  presetCard: 'default',           // default | 1080p | 4k
  videoQuality: 'Dengeli',         // Hızlı | Dengeli | Güzel
  resLimit: 'auto',                // auto | 852x480 | 1280x720 | 1600x900 | 1920x1080 | 2560x1440 | 3840x2160 | 7680x4320
  customResW: 0,
  customResH: 0,
  fpsLimit: 'auto',                // auto | 30 | 50 | 59.94 | 60 | 90 | 120 | 144 | 240
  customFps: 0,
  hdr: 'Otomatik',
  displayStyle: 'Geniş sinema ekranı', // Geniş sinema ekranı | Uzat | Yakınlaştır
  hwDecode: 'Etkin',
  hevc: 'Devre dışı',
  av1: 'Mevcut değil',
  pyrowave: 'Devre dışı',
  yuv444: 'Devre dışı',
  pyrowaveBitrate: 'auto',
  customPyrowaveBitrate: -1,
  // Girdi
  inputEnabled: 'Etkin',
  controllerOverlay: 'Varsayılan Buton', // Varsayılan Buton | Geri Butonu | Kılavuz Butonu | Y Butonu
  rumble: _hwProfile.defaultRumble ? 'Etkin' : 'Devre dışı',
  deadzone: 8,
  touchMode: 'Otomatik',           // Otomatik | Her Zaman Açık | Kapalı
  touchOpacity: 65,
  // Ağ Bağlantısı
  bitrateMode: 'Otomatik (0)',     // Otomatik (0) | Manuel
  bandwidthLimit: 'auto',
  customBandwidthMbps: -1,
  lowLatencyNet: 'Devre dışı',
  allowDirect: 'Otomatik (etkin)',
  // Ses
  audioMode: 'Stereo',
  audioEnabled: true,
  volume: 100,
  microphone: typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia ? 'Devre dışı' : 'Mevcut değil',
  audioBuffer: 'Otomatik (20 ms)',
  uncompressedAudio: 'Devre dışı',
  hostPlayAudio: 'Varsayılan',     // Varsayılan | Her zaman
  // Destek / Derleme
  betaBuild: false,
};

function migrateLegacyPrefs(base) {
  const next = { ...base };
  try {
    const q = localStorage.getItem('steamlink.quality');
    if (q === 'fast') next.videoQuality = 'Hızlı';
    else if (q === 'balanced') next.videoQuality = 'Dengeli';
    else if (q === 'beautiful') { next.videoQuality = 'Güzel'; next.presetCard = '4k'; }

    const res = localStorage.getItem('steamlink.resolution');
    if (res && res.includes('x')) next.resLimit = res;

    const fps = localStorage.getItem('steamlink.fps');
    if (fps) next.fpsLimit = fps;

    const br = Number(localStorage.getItem('steamlink.bitrate'));
    if (Number.isFinite(br) && br >= 5 && br <= 50) next.bandwidthLimit = String(Math.round(br));

    const ae = localStorage.getItem('steamlink.audioEnabled');
    if (ae !== null) {
      next.audioEnabled = ae === 'true';
      if (!next.audioEnabled) next.audioMode = 'Devre dışı';
    }
    const vol = Number(localStorage.getItem('steamlink.volume'));
    if (Number.isFinite(vol) && vol >= 0 && vol <= 100) next.volume = Math.round(vol);

    const dz = Number(localStorage.getItem('steamlink.deadzone'));
    if (Number.isFinite(dz) && dz >= 0 && dz <= 30) next.deadzone = Math.round(dz);

    const rmb = localStorage.getItem('steamlink.rumble');
    if (rmb !== null) next.rumble = rmb === 'true' ? 'Etkin' : 'Devre dışı';

    const tm = localStorage.getItem('steamlink.touchMode');
    if (tm === 'on') next.touchMode = 'Her Zaman Açık';
    else if (tm === 'off') next.touchMode = 'Kapalı';
    else if (tm === 'auto') next.touchMode = 'Otomatik';

    const to = Number(localStorage.getItem('steamlink.touchOpacity'));
    if (Number.isFinite(to) && to >= 20 && to <= 100) next.touchOpacity = Math.round(to);
  } catch {}
  return next;
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {}
  return migrateLegacyPrefs(DEFAULT_PREFS);
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
  window.__slQssPrefs = prefs;
}

export function detectVideoCapabilities() {
  const hdr = Boolean(window.matchMedia?.('(dynamic-range: high)')?.matches);
  const mic = Boolean(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia);
  let hevc = false;
  let av1 = false;
  try {
    const codecs = RTCRtpReceiver?.getCapabilities?.('video')?.codecs || [];
    for (const c of codecs) {
      const m = (c.mimeType || '').toLowerCase();
      if (m.includes('h265') || m.includes('hevc')) hevc = true;
      if (m.includes('av1')) av1 = true;
    }
  } catch {}
  return { hdr, hevc, av1, mic };
}

function assetUrl(rel) {
  return rel ? `./vendor-steamlink/${rel}` : '';
}

function iconImg(roleOrPath, cls = '', alt = '') {
  const url = resolveVendorAsset(roleOrPath);
  if (!url) return '';
  return `<img src="${url}" alt="${esc(alt)}" class="${cls}" draggable="false" />`;
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const TOPIC_DESCRIPTIONS = {
  general: {
    title: 'Genel',
    tip: 'Performans arayüzünü etkinleştirerek, oynadığınız sırada gerçek zamanlı bir yayın performansı bilgisi görebilirsiniz.\n\nBaşlatma Modu olarak Geniş Ekran veya Masaüstü seçebilir, ana ekrandaki oyun kısayollarını açıp kapatabilirsiniz.',
  },
  network: {
    title: 'Ağ Bağlantısı',
    tip: 'Düşük gecikmeli ağ, gecikmeyi azaltır ancak daha fazla bant genişliği kullanır.\n\nDoğrudan bağlantıya izin verdiğinizde yakınınızdaki bilgisayarla doğrudan bağlantı kurulur ve tepki süresi iyileşir.',
  },
  video: {
    title: 'Görüntü',
    tip: 'Hızlı seçeneği, görsel kalite yerine düşük gecikme ve yüksek kare hızı alınacak şekilde optimize eder ve hızlı tempoya sahip oyunlar için kullanışlıdır.\n\nGüzel seçeneği, tepki süresi yerine görsel kaliteyi ön planda tutar.\n\nDengeli seçeneği, yüksek kare hızı ve düşük gecikme süresi sağlarken görsel kalitesini de yüksek tutmaya çalışır.',
  },
  audio: {
    title: 'Ses',
    tip: 'Ses çıkış modunu, arabellek boyutunu ve mikrofon paylaşımını yapılandırın.\n\nSıkıştırılmamış ses, kaliteyi yükseltir ancak daha fazla bant genişliği kullanır.',
  },
  input: {
    title: 'Girdi',
    tip: 'Oyun kolu, DualSense gelişmiş özellikleri, titreşim (Rumble), ölü bölge ve yayın içi dokunmatik kontrolcü arayüzünü ayarlayın.',
  },
};

const WIZARD_STEPS = [
  { btn: 0, label: 'A / Çarpı', img: '/resources/panelcontroller_map_a_south.svg', axis: null },
  { btn: 1, label: 'B / Daire', img: '/resources/panelcontroller_map_a_east.svg', axis: null },
  { btn: 2, label: 'X / Kare', img: '/resources/panelcontroller_map_a_south.svg', axis: null },
  { btn: 3, label: 'Y / Üçgen', img: '/resources/panelcontroller_map_a_east.svg', axis: null },
  { btn: 8, label: 'Geri veya Menü Butonu', img: '/resources/panelcontroller_map_back.svg', axis: null },
  { btn: 16, label: 'Kılavuz Düğmesi (PS / Steam)', img: '/resources/panelcontroller_map_ps.svg', axis: null },
  { btn: 12, label: 'D-Pad (Yukarı)', img: '/resources/game_controller.svg', axis: '/resources/icons/controller_axis_up.svg' },
  { btn: 13, label: 'D-Pad (Aşağı)', img: '/resources/game_controller.svg', axis: '/resources/icons/controller_axis_down.svg' },
  { btn: 14, label: 'D-Pad (Sol)', img: '/resources/game_controller.svg', axis: '/resources/icons/controller_axis_left.svg' },
  { btn: 15, label: 'D-Pad (Sağ)', img: '/resources/game_controller.svg', axis: '/resources/icons/controller_axis_right.svg' },
  { btn: 4, label: 'Sol Omuz Butonu (L1 / LB)', img: '/resources/game_controller.svg', axis: null },
  { btn: 5, label: 'Sağ Omuz Butonu (R1 / RB)', img: '/resources/game_controller.svg', axis: null },
];

export function initOfficialScreens(bridgeApi) {
  const hostEl = document.getElementById('slScreenHost');
  const headerEl = document.getElementById('qssHeader');
  const titleEl = document.getElementById('qssTitle');
  const bodyEl = document.getElementById('qssBody');
  const btnBack = document.getElementById('qssBtnBack');
  const btnHelp = document.getElementById('qssBtnHelp');
  const cpDialog = document.getElementById('cpDialog');
  const cpTitle = document.getElementById('cpDialogTitle');
  const cpText = document.getElementById('cpDialogText');
  const cpBody = document.getElementById('cpDialogBody');
  const cpError = document.getElementById('cpDialogError');
  const cpOk = document.getElementById('cpDialogOk');
  const cpCancel = document.getElementById('cpDialogCancel');
  if (!hostEl || !headerEl || !titleEl || !bodyEl || !btnBack || !btnHelp) return null;

  const prefs = loadPrefs();
  const caps = detectVideoCapabilities();
  if (!caps.hevc) prefs.hevc = 'Mevcut değil';
  if (!caps.av1) prefs.av1 = 'Mevcut değil';
  if (!caps.mic) prefs.microphone = 'Mevcut değil';
  savePrefs(prefs);

  if (typeof window.VideoDecoder === 'function' && typeof VideoDecoder.isConfigSupported === 'function') {
    Promise.all([
      VideoDecoder.isConfigSupported({ codec: 'hvc1.1.6.L93.B0', hardwareAcceleration: 'prefer-hardware' }).catch(() => ({ supported: false })),
      VideoDecoder.isConfigSupported({ codec: 'av01.0.04M.08', hardwareAcceleration: 'prefer-hardware' }).catch(() => ({ supported: false })),
    ]).then(([hevcRes, av1Res]) => {
      let changed = false;
      if (hevcRes?.supported && !caps.hevc) {
        caps.hevc = true;
        if (prefs.hevc === 'Mevcut değil') prefs.hevc = 'Devre dışı';
        changed = true;
      }
      if (av1Res?.supported && !caps.av1) {
        caps.av1 = true;
        if (prefs.av1 === 'Mevcut değil') prefs.av1 = 'Devre dışı';
        changed = true;
      }
      if (changed) {
        savePrefs(prefs);
        if (currentScreen() === 'topic-video') renderCurrent();
      }
    });
  }

  let stack = ['home'];
  let activeTopicDescKey = 'general';
  let pairControllerChoice = null; // 'steam' | 'other'
  let entryTab = 'pin'; // 'pin' | 'host'
  let testTab = 'live'; // 'live' | 'wizard'
  let wizardStepIdx = 0;
  let wizardPrevMask = 0;
  let testInterval = null;
  let logoTimer = null;
  let dialogCleanup = null;

  // --- CPanelDialog Birleşik Pencere Sistemi ---
  function closeDialog() {
    if (dialogCleanup) {
      dialogCleanup();
      dialogCleanup = null;
    }
    if (!cpDialog) return;
    if (cpError) cpError.textContent = '';
    if (cpBody) cpBody.innerHTML = '';
    try {
      if (cpDialog.open) cpDialog.close();
    } catch {
      cpDialog.removeAttribute('open');
    }
  }

  function showDialog({
    title = 'Steam Link',
    text = '',
    large = false,
    okText = 'TAMAM',
    cancelText = 'İptal',
    showOk = true,
    showCancel = false,
    pinMode = false,
    pinDisplayCode = null,
    textInputMode = false,
    textPlaceholder = '',
    onOk = null,
    onCancel = null,
  } = {}) {
    if (!cpDialog) return;
    closeDialog();

    cpDialog.classList.toggle('large', Boolean(large));
    if (cpTitle) cpTitle.textContent = title;
    if (cpText) {
      cpText.textContent = text;
      cpText.hidden = !text;
    }
    if (cpError) cpError.textContent = '';
    if (cpBody) cpBody.innerHTML = '';

    let pinInputEl = null;
    let textInputEl = null;

    if (pinDisplayCode) {
      const box = document.createElement('div');
      box.className = 'qss-pin-big qss-desc--center';
      box.textContent = String(pinDisplayCode);
      cpBody.appendChild(box);
    } else if (pinMode) {
      pinInputEl = document.createElement('input');
      pinInputEl.type = 'text';
      pinInputEl.inputMode = 'numeric';
      pinInputEl.maxLength = 4;
      pinInputEl.placeholder = '••••';
      pinInputEl.className = 'qss-line-edit';
      pinInputEl.setAttribute('aria-label', '4 haneli PIN');
      pinInputEl.addEventListener('input', () => {
        pinInputEl.value = pinInputEl.value.replace(/\D/g, '').slice(0, 4);
        pinInputEl.removeAttribute('data-error');
        if (cpError) cpError.textContent = '';
      });
      cpBody.appendChild(pinInputEl);

      const m = getVendorManifest();
      const digits = m?.roles?.digits;
      const keypad = document.createElement('div');
      keypad.className = 'qss-pin-keypad';
      for (const d of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '<', '0']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'qss-pin-key';
        b.setAttribute('aria-label', d === '<' ? 'Sil' : `Rakam ${d}`);
        if (digits?.[d]) {
          const img = document.createElement('img');
          img.src = assetUrl(digits[d]);
          img.alt = d === '<' ? 'Sil' : d;
          b.appendChild(img);
        } else {
          b.textContent = d === '<' ? '⌫' : d;
        }
        b.addEventListener('click', () => {
          if (d === '<') pinInputEl.value = pinInputEl.value.slice(0, -1);
          else if (pinInputEl.value.length < 4) pinInputEl.value += d;
          pinInputEl.dispatchEvent(new Event('input', { bubbles: true }));
        });
        keypad.appendChild(b);
      }
      cpBody.appendChild(keypad);
    } else if (textInputMode) {
      textInputEl = document.createElement('input');
      textInputEl.type = 'text';
      textInputEl.className = 'qss-line-edit qss-line-edit--host';
      textInputEl.placeholder = textPlaceholder || 'Metin girin...';
      textInputEl.setAttribute('aria-label', textPlaceholder || 'Metin');
      cpBody.appendChild(textInputEl);
    }

    if (cpOk) {
      cpOk.hidden = !showOk;
      cpOk.textContent = okText;
      cpOk.disabled = false;
    }
    if (cpCancel) {
      cpCancel.hidden = !showCancel;
      cpCancel.textContent = cancelText;
    }

    const handleOk = () => {
      if (pinMode && pinInputEl) {
        const val = pinInputEl.value.trim();
        if (!/^\d{4}$/.test(val)) {
          pinInputEl.setAttribute('data-error', 'true');
          if (cpError) cpError.textContent = 'Lütfen 4 haneli sayısal PIN girin.';
          pinInputEl.focus();
          return;
        }
        const keepOpen = onOk?.(val);
        if (keepOpen !== true) closeDialog();
        return;
      }
      if (textInputMode && textInputEl) {
        const val = textInputEl.value;
        closeDialog();
        onOk?.(val);
        return;
      }
      const keepOpen = onOk?.();
      if (keepOpen !== true) closeDialog();
    };

    const handleCancel = () => {
      closeDialog();
      onCancel?.();
    };

    const onKey = (e) => {
      if (e.key === 'Enter' && (pinInputEl || textInputEl)) {
        e.preventDefault();
        handleOk();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
      }
    };

    cpOk?.addEventListener('click', handleOk);
    cpCancel?.addEventListener('click', handleCancel);
    cpDialog.addEventListener('keydown', onKey);
    dialogCleanup = () => {
      cpOk?.removeEventListener('click', handleOk);
      cpCancel?.removeEventListener('click', handleCancel);
      cpDialog.removeEventListener('keydown', onKey);
    };

    try {
      if (!cpDialog.open) cpDialog.showModal();
    } catch {
      cpDialog.setAttribute('open', '');
    }

    setTimeout(() => {
      (pinInputEl || textInputEl || (showOk ? cpOk : cpCancel))?.focus?.();
    }, 30);
  }

  function setDialogError(msg) {
    if (cpError) cpError.textContent = msg || '';
    const inp = cpBody?.querySelector('.qss-line-edit');
    if (inp && msg) {
      inp.setAttribute('data-error', 'true');
      inp.focus();
      inp.select?.();
    }
    if (cpOk) cpOk.disabled = false;
  }

  function applyHomeTurkishStrings() {
    const sub = document.querySelector('#homeStage .sl-sub');
    if (sub) sub.textContent = 'Bilgisayarınızdaki oyunları Steam aracılığıyla yayınlayın.';
    const playLbl = document.querySelector('#btnPlay .sl-start-label');
    if (playLbl) playLbl.textContent = 'Oynamaya Başla';

    const disArea = document.getElementById('slDisabledArea');
    if (disArea) {
      const icons = [];
      if (prefs.audioMode === 'Devre dışı' || prefs.audioEnabled === false) {
        icons.push(iconImg('audioDisabled', '', 'Ses devre dışı'));
      }
      if (prefs.inputEnabled === 'Devre dışı') {
        icons.push(iconImg('inputDisabled', '', 'Girdi devre dışı'));
      }
      if (prefs.microphone === 'Etkin') {
        icons.push(iconImg('microphoneEnabled', '', 'Mikrofon etkin'));
      }
      disArea.innerHTML = icons.join('');
    }
    syncAppControls();
  }

  function syncAppControls() {
    const videoEl = document.getElementById('remoteVideo');
    const canvasEl = document.getElementById('webcodecsCanvas');
    const perfHud = document.getElementById('perfHud');
    const gamesRow = document.getElementById('slHomeGames');

    const fitVal = prefs.displayStyle === 'Uzat' ? 'fill' : (prefs.displayStyle === 'Yakınlaştır' ? 'cover' : 'contain');
    if (videoEl) videoEl.style.objectFit = fitVal;
    if (canvasEl) canvasEl.style.objectFit = fitVal;
    if (perfHud) {
      perfHud.hidden = prefs.perfOverlay === 'Devre dışı';
      perfHud.dataset.mode = prefs.perfOverlay === 'Detayları Göster' ? 'details' : 'icons';
    }
    if (gamesRow) {
      gamesRow.hidden = prefs.gameShortcuts !== 'Etkin';
    }
    bridgeApi?.onPrefsChanged?.(prefs);
  }

  function applyHeaderIcons() {
    const m = getVendorManifest();
    const backSvg = m?.roles?.back;
    const helpSvg = m?.roles?.help;
    if (backSvg) {
      btnBack.classList.add('has-svg');
      btnBack.innerHTML = `<img src="${assetUrl(backSvg)}" alt="Geri" />`;
    } else {
      btnBack.textContent = '←';
    }
    if (helpSvg) {
      btnHelp.classList.add('has-svg');
      btnHelp.innerHTML = `<img src="${assetUrl(helpSvg)}" alt="Destek" />`;
    } else {
      btnHelp.textContent = '?';
    }
  }

  function currentScreen() {
    return stack[stack.length - 1] || 'home';
  }

  function clearTimers() {
    if (testInterval) { clearInterval(testInterval); testInterval = null; }
    if (logoTimer) { clearTimeout(logoTimer); logoTimer = null; }
  }

  function navigate(name, { replace = false, manualPreview = false } = {}) {
    clearTimers();
    hostEl.classList.toggle('is-logo', name === 'logo');
    if (name === 'home') {
      stack = ['home'];
      hostEl.hidden = true;
      applyHomeTurkishStrings();
      document.getElementById('btnPlay')?.focus({ preventScroll: true });
      return;
    }
    if (replace && stack.length > 1) stack[stack.length - 1] = name;
    else if (currentScreen() !== name) stack.push(name);
    hostEl.hidden = false;
    renderCurrent({ manualPreview });
  }

  function goBack() {
    clearTimers();
    if (stack.length <= 1) return;
    stack.pop();
    const next = currentScreen();
    if (next === 'home') navigate('home');
    else {
      hostEl.classList.toggle('is-logo', next === 'logo');
      renderCurrent();
    }
  }

  btnBack.addEventListener('click', goBack);
  btnHelp.addEventListener('click', () => navigate('support'));

  function setHeader(title, { showHeader = true, showHelp = false, showBack = true } = {}) {
    headerEl.classList.toggle('no-header', !showHeader);
    titleEl.textContent = title || '';
    btnBack.style.visibility = showBack ? 'visible' : 'hidden';
    btnHelp.style.visibility = showHelp ? 'visible' : 'hidden';
    applyHeaderIcons();
  }

  function renderOptionSelector(opts) {
    const { key, label, options, displayFn, indented = false, disabled = false, extraHtml = '' } = opts;
    const m = getVendorManifest();
    const leftSrc = m?.roles?.arrowLeft ? assetUrl(m.roles.arrowLeft) : '';
    const rightSrc = m?.roles?.arrowRight ? assetUrl(m.roles.arrowRight) : '';
    const curVal = disabled ? options[0] : (options.some((o) => String(o) === String(prefs[key])) ? prefs[key] : options[0]);
    const idx = Math.max(0, options.findIndex((o) => String(o) === String(curVal)));
    const shown = displayFn ? displayFn(curVal) : curVal;

    return `
      <div class="qss-opt-row">
        <span class="qss-opt-label ${indented ? 'indented' : ''} ${disabled ? 'disabled' : ''}">${esc(label)}</span>
        <div class="qss-selector ${disabled ? 'disabled' : ''}" tabindex="${disabled ? -1 : 0}" data-opt-key="${esc(key)}" data-options="${esc(JSON.stringify(options))}" data-idx="${idx}">
          <button type="button" class="qss-arrow-btn" data-dir="-1" aria-label="Önceki" ${disabled ? 'disabled' : ''}>
            ${disabled ? '' : (leftSrc ? `<img src="${leftSrc}" alt="" />` : '◀')}
          </button>
          <span class="qss-selector-val">${esc(shown)}</span>
          <button type="button" class="qss-arrow-btn" data-dir="1" aria-label="Sonraki" ${disabled ? 'disabled' : ''}>
            ${disabled ? '' : (rightSrc ? `<img src="${rightSrc}" alt="" />` : '▶')}
          </button>
        </div>
        <div class="qss-extra-inputs">${extraHtml}</div>
      </div>`;
  }

  function wireSelectors(container, onChange) {
    container.querySelectorAll('.qss-selector:not(.disabled)').forEach((sel) => {
      const key = sel.dataset.optKey;
      const options = JSON.parse(sel.dataset.options || '[]');
      const step = (delta) => {
        if (!options.length) return;
        const cur = Number(sel.dataset.idx || 0);
        const next = (cur + delta + options.length) % options.length;
        prefs[key] = options[next];
        if (key === 'audioMode') prefs.audioEnabled = prefs.audioMode !== 'Devre dışı';
        savePrefs(prefs);
        syncAppControls();
        onChange?.(key, prefs[key]);
        renderCurrent({ focusKey: key });
      };
      sel.querySelectorAll('.qss-arrow-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          step(Number(btn.dataset.dir));
        });
      });
      sel.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
        else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(1); }
      });
    });
  }

  function renderComputerCards(hosts, selectedHostId) {
    if (!hosts.length) {
      return `
        <p class="qss-desc">Steam çalıştıran bir bilgisayar bulunamadı. Bilgisayarınızla eşleştirme yapmak için lütfen &quot;Diğer Bilgisayar&quot; butonunu kullanın.</p>
        <p class="qss-desc">Yardım için https://support.steampowered.com/steamlink adresini ziyaret edin.</p>`;
    }
    return `
      <div class="qss-tiles-row">
        ${hosts.map((h) => {
          const isSel = h.hostId === selectedHostId;
          const statusSub = h.steamFound ? 'Steam Hazır' : 'Steam Bekleniyor';
          return `
            <button type="button" class="qss-tile ${isSel ? 'active' : ''}" data-select-host="${esc(h.hostId)}">
              ${isSel ? iconImg('radioChecked', 'qss-tile-check') : ''}
              ${iconImg('computer', 'qss-tile-icon')}
              <span>${esc(h.name || 'Bilgisayar')}</span>
              <span class="qss-tile-sub">${esc(statusSub)}</span>
            </button>`;
        }).join('')}
      </div>`;
  }

  function renderHidStatusHtml(state) {
    const hid = state.hidStatus || { supported: false, status: 'unavailable', devices: [] };
    if (!hid.supported) {
      return `
        <div class="qss-inline-bar">
          <span class="qss-badge-pill warn">Standart Oyun Kolu Modu</span>
          <span class="qss-desc qss-desc--tight qss-desc--full">Bu tarayıcıda gelişmiş DualSense USB/Bluetooth sürücü erişimi desteklenmiyor; standart oyun kolu desteği otomatik olarak aktiftir.</span>
        </div>`;
    }
    const devs = hid.devices || [];
    if (devs.length > 0) {
      const d = devs[0];
      const latest = state.hidLatest;
      const batPct = latest?.battery?.levelPct != null ? `%${latest.battery.levelPct}` : 'Hazır';
      return `
        <div class="qss-inline-bar">
          <span class="qss-badge-pill ok">DualSense Gelişmiş Mod Etkin (${esc(d.transport === 'bluetooth' ? 'Bluetooth' : 'USB')})</span>
          <span class="qss-badge-pill">Pil: ${esc(batPct)}</span>
          <button type="button" class="qss-btn" id="qssHidTestRumble">Titreşim Testi</button>
          <button type="button" class="qss-btn" id="qssHidTestTrigger">Tetik Direnci</button>
          <button type="button" class="qss-btn" id="qssHidTestLed">Işık Çubuğu</button>
        </div>`;
    }
    const statusMsg = hid.status === 'denied'
      ? 'Tarayıcı erişim izni verilmedi. Standart oyun kolu modu otomatik çalışıyor.'
      : 'Gelişmiş titreşim, uyarlanabilir tetik, dokunmatik yüzey ve hareket algılama için DualSense bağlayabilirsiniz.';
    return `
      <div class="qss-inline-bar">
        <button type="button" class="qss-btn" id="qssHidPairBtn">DualSense Gelişmiş Bağla</button>
        <span class="qss-desc qss-desc--tight">${esc(statusMsg)}</span>
      </div>`;
  }

  function wireHidStatusButtons() {
    bodyEl.querySelector('#qssHidPairBtn')?.addEventListener('click', async () => {
      const res = await bridgeApi?.pairDualSenseHid?.();
      if (res?.status === 'denied') {
        showDialog({
          title: 'Kontrolcü İzni Verilmedi',
          text: 'Tarayıcı DualSense erişim iznini reddetti veya iptal etti. Standart oyun kolu modu kullanılmaya devam edecek.',
        });
      }
      renderCurrent();
    });
    bodyEl.querySelector('#qssHidTestRumble')?.addEventListener('click', () => {
      bridgeApi?.testDualSenseFeedback?.({ rumble: { strong: 0.7, weak: 0.4, durationMs: 320 } });
    });
    bodyEl.querySelector('#qssHidTestTrigger')?.addEventListener('click', () => {
      bridgeApi?.testDualSenseFeedback?.({
        leftTrigger: { mode: 'weapon', start: 0x20, end: 0x90, force: 0xe0 },
        rightTrigger: { mode: 'bow', start: 0x30, end: 0xb0, force: 0xd0 },
      });
    });
    bodyEl.querySelector('#qssHidTestLed')?.addEventListener('click', () => {
      const palette = [[0, 153, 230], [89, 191, 64], [255, 90, 60], [180, 70, 255]];
      const pick = palette[Math.floor(Math.random() * palette.length)];
      bridgeApi?.testDualSenseFeedback?.({ lightbar: pick, playerSlot: 1 });
    });
  }

  function renderCurrent({ focusKey = null, manualPreview = false } = {}) {
    const scr = currentScreen();
    const state = bridgeApi?.getState?.() || { hosts: [], selectedHostId: null, userKey: '', pads: [] };
    const hosts = state.hosts || [];
    const hasHost = Boolean(state.selectedHostId && hosts.length > 0);
    const screenW = Math.round((window.innerWidth || 1280) * (window.devicePixelRatio || 1));
    const screenH = Math.round((window.innerHeight || 720) * (window.devicePixelRatio || 1));

    // 1) CPanelLogo Siyah Açılış Ekranı
    if (scr === 'logo') {
      setHeader('', { showHeader: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          ${iconImg('steamLogo', 'qss-logo-img', 'Steam Link')}
        </div>`;
      const finishLogo = () => {
        clearTimers();
        const welcomed = (() => { try { return localStorage.getItem(WELCOMED_KEY) === '1'; } catch { return true; } })();
        navigate(welcomed ? 'home' : 'welcome', { replace: true });
      };
      if (!manualPreview) {
        logoTimer = setTimeout(finishLogo, 650);
        hostEl.addEventListener('click', finishLogo, { once: true });
      }
      return;
    }

    // 2) CPanelWelcome Hoş Geldiniz
    if (scr === 'welcome') {
      setHeader('', { showHeader: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <h1 class="qss-welcome-title">STEAM LİNK'E HOŞ GELDİNİZ</h1>
          <p class="qss-welcome-text">Bilgisayarınızdaki oyunları Steam aracılığıyla yayınlayın.</p>
          <button type="button" class="qss-btn qss-btn-lg" id="qssBtnGetStarted" autofocus>BAŞLAYIN</button>
        </div>`;
      bodyEl.querySelector('#qssBtnGetStarted')?.addEventListener('click', () => {
        try { localStorage.setItem(WELCOMED_KEY, '1'); } catch {}
        navigate('computers', { replace: true });
      });
      bodyEl.querySelector('#qssBtnGetStarted')?.focus();
      return;
    }

    // 3) CPanelComputers (Bir Bilgisayara Bağlanın)
    if (scr === 'computers') {
      setHeader('Bir Bilgisayara Bağlanın', { showBack: true, showHelp: true });
      bodyEl.innerHTML = `
        ${renderComputerCards(hosts, state.selectedHostId)}
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssCompSkip">Geç</button>
          <button type="button" class="qss-btn" id="qssCompRescan">Yeniden Tara</button>
          <button type="button" class="qss-btn" id="qssCompOther">Diğer Bilgisayar</button>
        </div>`;
      bodyEl.querySelectorAll('[data-select-host]').forEach((b) => {
        b.addEventListener('click', () => {
          bridgeApi?.selectHost?.(b.dataset.selectHost);
          navigate('home');
        });
      });
      bodyEl.querySelector('#qssCompSkip')?.addEventListener('click', () => navigate('home'));
      bodyEl.querySelector('#qssCompRescan')?.addEventListener('click', async () => {
        await bridgeApi?.refreshHosts?.();
        renderCurrent();
      });
      bodyEl.querySelector('#qssCompOther')?.addEventListener('click', () => navigate('pairing'));
      (bodyEl.querySelector('.qss-tile.active') || bodyEl.querySelector('#qssCompOther'))?.focus();
      return;
    }

    // 4) CPanelSettings (3 Büyük Karo + VirtualHere)
    if (scr === 'settings') {
      setHeader('Ayarlar', { showBack: true, showHelp: true });
      bodyEl.innerHTML = `
        <div class="qss-tiles-row">
          <button type="button" class="qss-tile" data-nav-screen="computer-settings">
            ${iconImg('computer', 'qss-tile-icon')}
            <span>Bilgisayar</span>
          </button>
          <button type="button" class="qss-tile" data-nav-screen="controllers">
            ${iconImg('controller', 'qss-tile-icon')}
            <span>Kontrolcü</span>
          </button>
          <button type="button" class="qss-tile" data-nav-screen="streaming-presets">
            ${iconImg('wifi', 'qss-tile-icon')}
            <span>Yayıncılık</span>
          </button>
        </div>`;
      bodyEl.querySelectorAll('[data-nav-screen]').forEach((b) => {
        b.addEventListener('click', () => navigate(b.dataset.navScreen));
      });
      bodyEl.querySelector('[data-nav-screen="computer-settings"]')?.focus();
      return;
    }

    // 5) Bilgisayar Ayarları (CPanelComputers Ayar Modu)
    if (scr === 'computer-settings') {
      setHeader('Bilgisayar Ayarları', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        ${renderComputerCards(hosts, state.selectedHostId)}
        <div class="qss-inline-bar">
          <span>Kullanıcı Kodu: <strong>${esc(state.userKey || 'Tanımlı Değil')}</strong></span>
          <input type="text" id="qssUserKeyInput" value="${esc(state.userKey || '')}" placeholder="ör. SL-2RZAJ2" maxlength="48" aria-label="Kullanıcı Kodu" />
          <button type="button" class="qss-btn" id="qssBtnBindKey">Bağlan</button>
          <input type="text" id="qssClaimInput" placeholder="8 haneli PC kodu" maxlength="8" aria-label="8 haneli PC kodu" />
          <button type="button" class="qss-btn" id="qssBtnClaim">Bu PC'yi Bağla</button>
          <button type="button" class="qss-btn" id="qssBtnVh">VirtualHere Ayarları</button>
        </div>
        <div class="qss-inline-bar">
          <input type="text" id="qssAccName" placeholder="hesap adı" maxlength="32" autocomplete="username" aria-label="Hesap adı" />
          <input type="password" id="qssAccPass" placeholder="parola" minlength="8" autocomplete="current-password" aria-label="Parola" />
          <button type="button" class="qss-btn" id="qssAccLogin">Giriş Yap</button>
          <button type="button" class="qss-btn" id="qssAccReg">Hesap Oluştur</button>
          <button type="button" class="qss-btn primary" id="qssAccSteam">Steam ile Giriş Yap (QR)</button>
        </div>
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssCsRescan">Yeniden Tara</button>
          <button type="button" class="qss-btn" id="qssCsOther">Diğer Bilgisayar</button>
        </div>`;
      bodyEl.querySelectorAll('[data-select-host]').forEach((b) => {
        b.addEventListener('click', () => {
          bridgeApi?.selectHost?.(b.dataset.selectHost);
          renderCurrent();
        });
      });
      bodyEl.querySelector('#qssBtnBindKey')?.addEventListener('click', () => {
        const val = bodyEl.querySelector('#qssUserKeyInput')?.value?.trim() || '';
        const ok = bridgeApi?.setUserKey?.(val);
        if (ok === false) {
          showDialog({ title: 'Geçersiz Kod', text: 'Lütfen 3 ile 48 karakter arasında geçerli bir Kullanıcı Kodu girin.' });
          return;
        }
        setTimeout(renderCurrent, 250);
      });
      bodyEl.querySelector('#qssBtnClaim')?.addEventListener('click', async () => {
        const val = bodyEl.querySelector('#qssClaimInput')?.value?.trim() || '';
        await bridgeApi?.claimCode?.(val);
        renderCurrent();
      });
      bodyEl.querySelector('#qssAccLogin')?.addEventListener('click', async () => {
        const u = bodyEl.querySelector('#qssAccName')?.value || '';
        const p = bodyEl.querySelector('#qssAccPass')?.value || '';
        await bridgeApi?.submitAccount?.('/api/account/login', u, p);
        renderCurrent();
      });
      bodyEl.querySelector('#qssAccReg')?.addEventListener('click', async () => {
        const u = bodyEl.querySelector('#qssAccName')?.value || '';
        const p = bodyEl.querySelector('#qssAccPass')?.value || '';
        await bridgeApi?.submitAccount?.('/api/account/register', u, p);
        renderCurrent();
      });
      bodyEl.querySelector('#qssAccSteam')?.addEventListener('click', () => {
        window.location.href = '/api/auth/steam/start';
      });
      bodyEl.querySelector('#qssBtnVh')?.addEventListener('click', () => navigate('virtualhere'));
      bodyEl.querySelector('#qssCsRescan')?.addEventListener('click', async () => {
        await bridgeApi?.refreshHosts?.();
        renderCurrent();
      });
      bodyEl.querySelector('#qssCsOther')?.addEventListener('click', () => navigate('pairing'));
      bodyEl.querySelector('#qssCsRescan')?.focus();
      return;
    }

    // 6) CPanelConnect Eşleştiriliyor
    if (scr === 'pairing') {
      setHeader('Eşleştiriliyor', { showBack: true, showHelp: false });
      const pinCode = bridgeApi?.getGeneratedPin?.() || '----';
      bodyEl.innerHTML = `
        <div class="qss-center-col qss-center-col--compact">
          <div class="qss-pair-art">
            ${iconImg('devices', 'qss-pair-dev')}
            ${iconImg('connecting', 'qss-pair-gif')}
            ${iconImg('computer', 'qss-pair-pc')}
          </div>
          <p class="qss-desc qss-desc--tight qss-desc--center">PIN Bekleniyor...</p>
          <div class="qss-pin-big" id="qssPairPinVal">${esc(pinCode)}</div>
          <div class="qss-pair-steps">
            1. Bilgisayarınızda Steam &gt; Ayarlar &gt; Remote Play'e gidin<br/>
            2. Steam Link'i Eşleştir'e tıklayın<br/>
            3. Devam etmek için çıkan PIN'i girin
          </div>
          <div class="qss-bottom-row qss-bottom-row--center">
            <button type="button" class="qss-btn primary" id="qssPairCloudStart">Bulut Steam PIN Al</button>
            ${hasHost ? '<button type="button" class="qss-btn" id="qssPairStartReal">PC ile PIN Eşleştir</button>' : ''}
            <button type="button" class="qss-btn" id="qssPairManual">PIN / Kod Gir</button>
            <button type="button" class="qss-btn" id="qssPairCancel">İptal</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssPairCloudStart')?.addEventListener('click', async () => {
        const pinEl = bodyEl.querySelector('#qssPairPinVal');
        const descEl = bodyEl.querySelector('.qss-desc');
        if (descEl) descEl.textContent = 'Steam bulut PIN alınıyor...';
        try {
          const r = await fetch('/api/cloud/pair/start', { method: 'POST', credentials: 'same-origin' });
          const d = await r.json();
          if (!r.ok || !d.ok) {
            if (descEl) descEl.textContent = d.error || 'Önce Steam ile giriş yapın.';
            return;
          }
          if (pinEl) pinEl.textContent = d.pin;
          if (descEl) descEl.textContent = 'PC Steam > Remote Play > Steam Link Eşleştir ekranına bu PIN’i girin:';
          const poll = setInterval(async () => {
            if (current !== 'pairing') { clearInterval(poll); return; }
            try {
              const sr = await fetch(`/api/cloud/pair/status?id=${encodeURIComponent(d.pairingId)}`, { credentials: 'same-origin' });
              const sd = await sr.json();
              if (sd.state === 'paired') {
                clearInterval(poll);
                await bridgeApi?.refreshHosts?.();
                navigate('home');
              } else if (sd.state === 'error') {
                clearInterval(poll);
                if (descEl) descEl.textContent = sd.error || 'Eşleştirme başarısız oldu.';
              }
            } catch {}
          }, 1500);
        } catch {
          if (descEl) descEl.textContent = 'Steam bulut sunucusuna bağlanılamadı.';
        }
      });
      bodyEl.querySelector('#qssPairStartReal')?.addEventListener('click', () => bridgeApi?.startPinPairing?.());
      bodyEl.querySelector('#qssPairManual')?.addEventListener('click', () => navigate('other-computer'));
      bodyEl.querySelector('#qssPairCancel')?.addEventListener('click', goBack);
      (bodyEl.querySelector('#qssPairStartReal') || bodyEl.querySelector('#qssPairManual'))?.focus();
      return;
    }

    // 6b) CPINEntry & CHostEntry (Diğer Bilgisayar — Sayısal PIN & Kod Tuş Takımı)
    if (scr === 'other-computer') {
      setHeader('Diğer Bilgisayar', { showBack: true, showHelp: false });
      const digits = getVendorManifest()?.roles?.digits || {};
      const backspaceImg = digits['<'] ? `<img src="${assetUrl(digits['<'])}" alt="Sil" />` : '⌫';
      const hostRows = [
        ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'],
        ['S', 'L', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'],
        ['J', 'K', 'M', 'N', 'O', 'P', 'R', 'T', 'U', 'V', 'W'],
        ['X', 'Y', 'Z', '.', ':', '_', '<'],
      ];
      bodyEl.innerHTML = `
        <div class="qss-entry-wrap">
          <div class="qss-mode-tabs">
            <button type="button" class="qss-mode-tab ${entryTab === 'pin' ? 'active' : ''}" id="qssModePin">PIN Girişi (4 Hane)</button>
            <button type="button" class="qss-mode-tab ${entryTab === 'host' ? 'active' : ''}" id="qssModeHost">Bilgisayar / Kullanıcı Kodu</button>
          </div>
          ${entryTab === 'pin' ? `
            <p class="qss-desc qss-desc--tight qss-desc--center">Uzak bilgisayarınıza bağlanmak için sayısal bir PIN girin</p>
            <input type="text" id="qssOtherPin" class="qss-line-edit" inputmode="numeric" maxlength="4" placeholder="••••" aria-label="4 haneli PIN" />
            <div class="qss-pin-keypad" id="qssPinKeypad">
              ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '<', '0'].map((d) => `
                <button type="button" class="qss-pin-key" data-pin-key="${d}" aria-label="${d === '<' ? 'Sil' : `Rakam ${d}`}">
                  ${digits[d] ? `<img src="${assetUrl(digits[d])}" alt="${d === '<' ? 'Sil' : d}" />` : (d === '<' ? '⌫' : d)}
                </button>`).join('')}
            </div>
          ` : `
            <p class="qss-desc qss-desc--tight qss-desc--center">Kullanıcı Kodunuzu (ör. SL-2RZAJ2) girin</p>
            <input type="text" id="qssOtherHost" class="qss-line-edit qss-line-edit--host" value="${esc(state.userKey || '')}" maxlength="48" placeholder="SL-XXXXXX" aria-label="Kullanıcı Kodu" />
            <div class="qss-host-keypad" id="qssHostKeypad">
              ${hostRows.map((row) => `
                <div class="qss-host-row">
                  ${row.map((k) => `
                    <button type="button" class="qss-host-key" data-host-key="${k}" aria-label="${k === '<' ? 'Sil' : k}">
                      ${k === '<' ? backspaceImg : esc(k)}
                    </button>`).join('')}
                </div>`).join('')}
            </div>
          `}
          <div class="qss-bottom-row qss-bottom-row--center">
            <button type="button" class="qss-btn" id="qssOtherOk">${entryTab === 'pin' ? 'Bitti' : 'Tamam'}</button>
            <button type="button" class="qss-btn" id="qssOtherCancel">İptal</button>
          </div>
        </div>`;

      bodyEl.querySelector('#qssModePin')?.addEventListener('click', () => { entryTab = 'pin'; renderCurrent(); });
      bodyEl.querySelector('#qssModeHost')?.addEventListener('click', () => { entryTab = 'host'; renderCurrent(); });

      if (entryTab === 'pin') {
        const pinEl = bodyEl.querySelector('#qssOtherPin');
        pinEl?.addEventListener('input', () => {
          pinEl.value = pinEl.value.replace(/\D/g, '').slice(0, 4);
          pinEl.removeAttribute('data-error');
        });
        bodyEl.querySelectorAll('[data-pin-key]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const k = btn.dataset.pinKey;
            if (!pinEl) return;
            if (k === '<') pinEl.value = pinEl.value.slice(0, -1);
            else if (pinEl.value.length < 4) pinEl.value += k;
            pinEl.dispatchEvent(new Event('input', { bubbles: true }));
          });
        });
        bodyEl.querySelector('#qssOtherOk')?.addEventListener('click', () => {
          const code = pinEl?.value?.trim() || '';
          if (!/^\d{4}$/.test(code)) {
            pinEl?.setAttribute('data-error', 'true');
            return;
          }
          bridgeApi?.submitPinCode?.(code);
          goBack();
        });
        pinEl?.focus();
      } else {
        const hostInp = bodyEl.querySelector('#qssOtherHost');
        bodyEl.querySelectorAll('[data-host-key]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const k = btn.dataset.hostKey;
            if (!hostInp) return;
            if (k === '<') hostInp.value = hostInp.value.slice(0, -1);
            else if (hostInp.value.length < 48) hostInp.value += k;
            hostInp.removeAttribute('data-error');
          });
        });
        bodyEl.querySelector('#qssOtherOk')?.addEventListener('click', () => {
          const val = hostInp?.value?.trim() || '';
          if (bridgeApi?.setUserKey?.(val) === false) {
            hostInp?.setAttribute('data-error', 'true');
            return;
          }
          navigate('computers', { replace: true });
        });
        hostInp?.focus();
      }
      bodyEl.querySelector('#qssOtherCancel')?.addEventListener('click', goBack);
      return;
    }

    // 7) CPanelControllers (Kontrolcü Ayarları + DualSense WebHID Durumu)
    if (scr === 'controllers') {
      setHeader('Kontrolcü Ayarları', { showBack: true, showHelp: false });
      const hidDevs = state.hidStatus?.devices || [];
      const rawPads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
      const gamepads = bridgeApi?.filterGamepads ? bridgeApi.filterGamepads(rawPads) : rawPads;
      const cards = [
        ...hidDevs.map((d) => ({
          key: d.deviceKey,
          name: d.productName || 'DualSense Wireless Controller',
          sub: `Gelişmiş WebHID (${d.transport === 'bluetooth' ? 'Bluetooth' : 'USB'})`,
          icon: 'gameController',
        })),
        ...gamepads.map((p, idx) => {
          const dk = detectDetailedControllerKind(p.id);
          return {
            key: `gp-${idx}`,
            name: controllerLabel(dk, p.id),
            sub: p.id.slice(0, 34),
            icon: p.id.toLowerCase().includes('steam') ? 'steamController' : 'gameController',
          };
        }),
      ];

      bodyEl.innerHTML = `
        ${cards.length
          ? `<div class="qss-tiles-row">
              ${cards.map((c, idx) => `
                <button type="button" class="qss-tile" data-test-pad="${idx}">
                  ${iconImg(c.icon, 'qss-tile-icon')}
                  <span>${esc(c.name)}</span>
                  <span class="qss-tile-sub">${esc(c.sub)}</span>
                </button>`).join('')}
            </div>`
          : `<p class="qss-desc">Bağlı kontrolcü yok</p>`}
        ${renderHidStatusHtml(state)}
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssCtrlPair">Kontrolcü Eşleştir</button>
          <button type="button" class="qss-btn" id="qssCtrlTest">Kontrolcüyü Test Et</button>
          <button type="button" class="qss-btn" id="qssCtrlReset">Atamaları Sıfırla</button>
        </div>`;
      wireHidStatusButtons();
      bodyEl.querySelector('#qssCtrlPair')?.addEventListener('click', () => navigate('pair-controller'));
      bodyEl.querySelector('#qssCtrlTest')?.addEventListener('click', () => navigate('controller-test'));
      bodyEl.querySelectorAll('[data-test-pad]').forEach((b) => {
        b.addEventListener('click', () => navigate('controller-test'));
      });
      bodyEl.querySelector('#qssCtrlReset')?.addEventListener('click', () => {
        prefs.controllerOverlay = 'Varsayılan Buton';
        prefs.deadzone = 8;
        prefs.rumble = _hwProfile.defaultRumble ? 'Etkin' : 'Devre dışı';
        savePrefs(prefs);
        syncAppControls();
        showDialog({
          title: 'Kontrolcüler sıfırlandı',
          text: 'Kontrolcü atamaları varsayılana sıfırlandı.',
        });
      });
      (bodyEl.querySelector('#qssHidPairBtn') || bodyEl.querySelector('#qssCtrlPair'))?.focus();
      return;
    }

    // 8) Kontrolcü Eşleştir
    if (scr === 'pair-controller') {
      setHeader('Kontrolcü Eşleştir', { showBack: true, showHelp: false });
      const hintCopy = pairControllerChoice === 'steam'
        ? "Bluetooth ile eşleştirmek için Steam butonuna basılı tutarak Steam Controller'ınızı kapatın. Ardından, kontrolcüden zil sesini duyana kadar B + R1 + Steam butonlarına 4 saniye basılı tutun. LED ışık hızla mavi renkte çift darbeli yanıp sönecektir."
        : pairControllerChoice === 'other'
          ? "Steam Link uygulaması Steam Kontrolcüsünün yanı sıra aygıtınızla uyumlu tüm Bluetooth ve USB oyun kontrolcüleriyle çalışır. Kontrolcünüzü eşleştirme moduna alıp cihaz Bluetooth ayarlarından bağlayın."
          : '';
      bodyEl.innerHTML = `
        <div class="qss-tiles-row">
          <button type="button" class="qss-tile qss-tile--tall ${pairControllerChoice === 'steam' ? 'active' : ''}" id="qssChoiceSteam">
            ${iconImg('steamController', 'qss-tile-icon')}
            <span>Steam Kontrolcüsü</span>
          </button>
          <button type="button" class="qss-tile qss-tile--tall ${pairControllerChoice === 'other' ? 'active' : ''}" id="qssChoiceOther">
            ${iconImg('gameController', 'qss-tile-icon')}
            <span>Başka kontrolcü</span>
          </button>
        </div>
        ${hintCopy ? `<p class="qss-desc">${esc(hintCopy)}</p>` : ''}
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssPairCtrlSkip">Atla</button>
        </div>`;
      bodyEl.querySelector('#qssChoiceSteam')?.addEventListener('click', () => { pairControllerChoice = 'steam'; renderCurrent(); });
      bodyEl.querySelector('#qssChoiceOther')?.addEventListener('click', () => { pairControllerChoice = 'other'; renderCurrent(); });
      bodyEl.querySelector('#qssPairCtrlSkip')?.addEventListener('click', goBack);
      bodyEl.querySelector('#qssChoiceSteam')?.focus();
      return;
    }

    // 8b) Görsel SVG Kontrolcü Testi & Atama Sihirbazı (controller-test)
    if (scr === 'controller-test') {
      setHeader('Kontrolcüyü Test Et', { showBack: true, showHelp: false });
      const wizardStep = WIZARD_STEPS[wizardStepIdx % WIZARD_STEPS.length];
      const chipNames = [
        [0, 'A / Çarpı'], [1, 'B / Daire'], [2, 'X / Kare'], [3, 'Y / Üçgen'],
        [4, 'L1 / LB'], [5, 'R1 / RB'], [6, 'L2'], [7, 'R2'],
        [8, 'Seç / Paylaş'], [9, 'Başlat / Seçenekler'], [10, 'L3'], [11, 'R3'],
        [12, 'Yukarı'], [13, 'Aşağı'], [14, 'Sol'], [15, 'Sağ'],
        [16, 'Kılavuz (PS)'], [17, 'Dokunmatik Tık'], [18, 'Mikrofon Sessiz'],
      ];

      bodyEl.innerHTML = `
        <div class="qss-mode-tabs">
          <button type="button" class="qss-mode-tab ${testTab === 'live' ? 'active' : ''}" id="qssTabLiveTest">Canlı Görsel Test</button>
          <button type="button" class="qss-mode-tab ${testTab === 'wizard' ? 'active' : ''}" id="qssTabWizard">Tuş Atama Sihirbazı</button>
        </div>
        <div class="qss-pad-wizard">
          <div class="qss-pad-visual">
            ${testTab === 'wizard'
              ? `${iconImg(wizardStep.img, 'qss-pad-svg-hero', wizardStep.label)}
                 ${wizardStep.axis ? `<div class="qss-pad-axis-row">${iconImg(wizardStep.axis, '', wizardStep.label)}</div>` : ''}
                 <p class="qss-desc qss-desc--tight qss-desc--center">Şu an atanan: <strong>${esc(wizardStep.label)}</strong></p>`
              : `${iconImg('gameController', 'qss-pad-svg-hero', 'Oyun Kontrolcüsü')}
                 <div class="qss-pad-axis-row">
                   ${iconImg('/resources/icons/controller_axis_up.svg', '', 'Yukarı')}
                   ${iconImg('/resources/icons/controller_axis_left.svg', '', 'Sol')}
                   ${iconImg('/resources/icons/controller_button.svg', '', 'Kılavuz')}
                   ${iconImg('/resources/icons/controller_axis_right.svg', '', 'Sağ')}
                   ${iconImg('/resources/icons/controller_axis_down.svg', '', 'Aşağı')}
                 </div>
                 <div class="qss-touchpad-box" id="qssTouchpadViz" aria-label="DualSense Dokunmatik Yüzey">
                   <div class="qss-touch-dot" id="qssTpDot0" hidden></div>
                   <div class="qss-touch-dot" id="qssTpDot1" hidden></div>
                 </div>`}
          </div>
          <div>
            <div class="qss-net-box" id="qssPadLiveMeta">Bağlı kontrolcü bekleniyor... Bir tuşa basın.</div>
            <div class="qss-pad-grid" id="qssPadChips">
              ${chipNames.map(([idx, lbl]) => `<span class="qss-pad-chip" data-chip-btn="${idx}">${esc(lbl)}</span>`).join('')}
            </div>
            <div class="qss-bottom-row">
              ${testTab === 'wizard' ? `
                <button type="button" class="qss-btn" id="qssWizSkip">Atla</button>
                <button type="button" class="qss-btn" id="qssWizRestart">Yeniden Başlat</button>
              ` : ''}
              <button type="button" class="qss-btn" id="qssPadTestBack">Geri</button>
            </div>
          </div>
        </div>`;

      bodyEl.querySelector('#qssTabLiveTest')?.addEventListener('click', () => { testTab = 'live'; renderCurrent(); });
      bodyEl.querySelector('#qssTabWizard')?.addEventListener('click', () => { testTab = 'wizard'; wizardStepIdx = 0; renderCurrent(); });
      bodyEl.querySelector('#qssWizSkip')?.addEventListener('click', () => {
        wizardStepIdx = (wizardStepIdx + 1) % WIZARD_STEPS.length;
        renderCurrent();
      });
      bodyEl.querySelector('#qssWizRestart')?.addEventListener('click', () => {
        wizardStepIdx = 0;
        renderCurrent();
      });
      bodyEl.querySelector('#qssPadTestBack')?.addEventListener('click', goBack);

      testInterval = setInterval(() => {
        const snap = bridgeApi?.getLiveControllerSnapshot?.();
        const metaEl = bodyEl.querySelector('#qssPadLiveMeta');
        if (!metaEl) return;
        if (!snap) {
          metaEl.textContent = 'Bağlı kontrolcü yok — bir kontrolcü bağlayın veya tuşa basın.';
          bodyEl.querySelectorAll('[data-chip-btn]').forEach((c) => c.classList.remove('active'));
          return;
        }
        const btns = snap.buttons || [];
        let mask = 0;
        for (let i = 0; i < 19; i += 1) {
          const active = Number(btns[i]) > 0.35;
          if (active) mask |= (1 << i);
          const chip = bodyEl.querySelector(`[data-chip-btn="${i}"]`);
          if (chip) chip.classList.toggle('active', active);
        }

        const axes = snap.axes || [0, 0, 0, 0, 0, 0];
        const imuTxt = snap.imu ? ` | Jiroskop: ${snap.imu.gyro.join(', ')}` : '';
        const edgeTxt = snap.extraButtons ? ` | Ek Tuşlar: 0x${snap.extraButtons.toString(16)}` : '';
        metaEl.textContent = `${controllerLabel(snap.controllerKind || snap.kind)} (${snap.source === 'webhid' ? 'WebHID' : 'Standart'}) — Sol (${(axes[0] || 0).toFixed(2)}, ${(axes[1] || 0).toFixed(2)}) · Sağ (${(axes[2] || 0).toFixed(2)}, ${(axes[3] || 0).toFixed(2)}) · L2 ${Math.round((btns[6] || 0) * 100)}% · R2 ${Math.round((btns[7] || 0) * 100)}%${edgeTxt}${imuTxt}`;

        const fingers = snap.touchpad?.fingers || snap.touch;
        for (let fi = 0; fi < 2; fi += 1) {
          const dot = bodyEl.querySelector(`#qssTpDot${fi}`);
          const f = fingers?.[fi];
          if (dot) {
            if (f && f.active) {
              dot.hidden = false;
              dot.style.left = `${Math.round((f.x / 1920) * 100)}%`;
              dot.style.top = `${Math.round((f.y / 1080) * 100)}%`;
            } else {
              dot.hidden = true;
            }
          }
        }

        if (testTab === 'wizard') {
          const expected = WIZARD_STEPS[wizardStepIdx % WIZARD_STEPS.length].btn;
          const justHit = (mask & (1 << expected)) !== 0 && (wizardPrevMask & (1 << expected)) === 0;
          wizardPrevMask = mask;
          if (justHit) {
            wizardStepIdx += 1;
            if (wizardStepIdx >= WIZARD_STEPS.length) {
              wizardStepIdx = 0;
              testTab = 'live';
              showDialog({
                title: 'Kontrolcü Kurulumu Tamamlandı',
                text: 'Tüm kontrolcü tuşları ve yön kontrolleri doğrulandı.',
              });
            }
            renderCurrent();
          }
        }
      }, 50);
      return;
    }

    // 9) Yayın Ayarları (CPanelStreaming Ön Ayarlar)
    if (scr === 'streaming-presets') {
      setHeader('Yayın Ayarları', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-tiles-row">
          <button type="button" class="qss-tile ${prefs.presetCard === 'default' ? 'active' : ''}" data-preset-card="default">
            ${prefs.presetCard === 'default' ? iconImg('radioChecked', 'qss-tile-check') : ''}
            ${iconImg('presetDefault', 'qss-tile-icon')}
            <span>Varsayılan</span>
          </button>
          <button type="button" class="qss-tile ${prefs.presetCard === '1080p' ? 'active' : ''}" data-preset-card="1080p">
            ${prefs.presetCard === '1080p' ? iconImg('radioChecked', 'qss-tile-check') : ''}
            ${iconImg('preset1080p', 'qss-tile-icon')}
            <span>Geliştirilmiş 1080p</span>
          </button>
          <button type="button" class="qss-tile ${prefs.presetCard === '4k' ? 'active' : ''}" data-preset-card="4k">
            ${prefs.presetCard === '4k' ? iconImg('radioChecked', 'qss-tile-check') : ''}
            ${iconImg('preset4K', 'qss-tile-icon')}
            <span>Geliştirilmiş 4K</span>
          </button>
        </div>
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssBtnCustomize">Özelleştir</button>
          <button type="button" class="qss-btn" id="qssBtnNetTest" ${hasHost ? '' : 'disabled'}>Ağ Testi</button>
        </div>`;
      bodyEl.querySelectorAll('[data-preset-card]').forEach((b) => {
        b.addEventListener('click', () => {
          const p = b.dataset.presetCard;
          prefs.presetCard = p;
          if (p === 'default') { prefs.videoQuality = 'Dengeli'; prefs.resLimit = 'auto'; prefs.bandwidthLimit = 'auto'; }
          else if (p === '1080p') { prefs.videoQuality = 'Dengeli'; prefs.resLimit = '1920x1080'; prefs.bandwidthLimit = '20'; }
          else if (p === '4k') { prefs.videoQuality = 'Güzel'; prefs.resLimit = '3840x2160'; prefs.bandwidthLimit = '35'; }
          savePrefs(prefs);
          syncAppControls();
          renderCurrent();
        });
      });
      bodyEl.querySelector('#qssBtnCustomize')?.addEventListener('click', () => navigate('streaming-topics'));
      bodyEl.querySelector('#qssBtnNetTest')?.addEventListener('click', () => { if (hasHost) navigate('network-test'); });
      bodyEl.querySelector('.qss-tile.active')?.focus();
      return;
    }

    // 10) Yayın Ayarları (Özelleştir 2-Sütun Konular + PanelDescription)
    if (scr === 'streaming-topics') {
      setHeader('Yayın Ayarları', { showBack: true, showHelp: false });
      const topics = [
        { id: 'topic-general', key: 'general', label: 'Genel', role: 'settingsSystem' },
        { id: 'topic-network', key: 'network', label: 'Ağ Bağlantısı', role: 'settingsNetwork' },
        { id: 'topic-video', key: 'video', label: 'Görüntü', role: 'settingsDisplay' },
        { id: 'topic-audio', key: 'audio', label: 'Ses', role: 'settingsAudio' },
        { id: 'topic-input', key: 'input', label: 'Girdi', role: 'settingsController' },
      ];
      const activeDesc = TOPIC_DESCRIPTIONS[activeTopicDescKey] || TOPIC_DESCRIPTIONS.general;
      bodyEl.innerHTML = `
        <div class="qss-two-col">
          <div class="qss-topic-list">
            ${topics.map((t) => `
              <button type="button" class="qss-topic-btn ${activeTopicDescKey === t.key ? 'selected' : ''}" data-topic-nav="${t.id}" data-topic-key="${t.key}">
                ${iconImg(t.role)}
                <span>${esc(t.label)}</span>
              </button>`).join('')}
          </div>
          <aside class="qss-topic-desc-panel" id="qssTopicDescPanel" aria-live="polite">
            <h2 class="qss-topic-tip-title" id="qssTopicDescTitle">İpucu: ${esc(activeDesc.title)}</h2>
            <p class="qss-topic-tip-copy" id="qssTopicDescCopy">${esc(activeDesc.tip)}</p>
          </aside>
        </div>`;

      const updateDesc = (key) => {
        activeTopicDescKey = key;
        const d = TOPIC_DESCRIPTIONS[key] || TOPIC_DESCRIPTIONS.general;
        const tEl = bodyEl.querySelector('#qssTopicDescTitle');
        const cEl = bodyEl.querySelector('#qssTopicDescCopy');
        if (tEl) tEl.textContent = `İpucu: ${d.title}`;
        if (cEl) cEl.textContent = d.tip;
        bodyEl.querySelectorAll('.qss-topic-btn').forEach((n) => n.classList.toggle('selected', n.dataset.topicKey === key));
      };
      bodyEl.querySelectorAll('[data-topic-nav]').forEach((b) => {
        b.addEventListener('focus', () => updateDesc(b.dataset.topicKey));
        b.addEventListener('pointerenter', () => updateDesc(b.dataset.topicKey));
        b.addEventListener('click', () => navigate(b.dataset.topicNav));
      });
      bodyEl.querySelector('.qss-topic-btn.selected')?.focus();
      return;
    }

    // 11) Genel
    if (scr === 'topic-general') {
      setHeader('Genel', { showBack: true, showHelp: true });
      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'perfOverlay', label: 'Performans Arayüzü', options: ['Devre dışı', 'Simgeleri Göster', 'Detayları Göster'] })}
          ${renderOptionSelector({ key: 'launchMode', label: 'Başlatma Modu', options: ['Geniş Ekran', 'Masaüstü'] })}
          ${renderOptionSelector({ key: 'gameShortcuts', label: 'Oyun Kısayolları', options: ['Etkin', 'Devre dışı'] })}
          ${renderOptionSelector({
            key: 'hostDisplayMode', label: 'Ana Bilgisayar Ekranı', options: ['İstemci', 'Yok', 'Özel'],
            extraHtml: `<input type="text" class="qss-num-input qss-num-input--wide" id="qssDisplayDev" placeholder="DISPLAY1" value="${esc(prefs.customDisplayDevice)}" aria-label="Monitör Cihazı" />`,
          })}
        </div>`;
      wireSelectors(bodyEl);
      bodyEl.querySelector('#qssDisplayDev')?.addEventListener('change', (e) => {
        prefs.customDisplayDevice = e.target.value.trim();
        savePrefs(prefs);
        syncAppControls();
      });
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // 12) Görüntü
    if (scr === 'topic-video') {
      setHeader('Görüntü', { showBack: true, showHelp: true });
      const resOptions = ['auto', '852x480', '1280x720', '1600x900', '1920x1080', '2560x1440', '3840x2160', '7680x4320'];
      const resLabel = (v) => {
        if (v === 'auto') return `Otomatik (${screenW}x${screenH})`;
        const map = {
          '852x480': '852 x 480 (480p)',
          '1280x720': '1280 x 720 (720p)',
          '1600x900': '1600 x 900 (900p)',
          '1920x1080': '1920 x 1080 (1080p)',
          '2560x1440': '2560 x 1440 (1440p)',
          '3840x2160': '3840 x 2160 (4K)',
          '7680x4320': '7680x4320 (8K)',
        };
        return map[v] || v;
      };
      const fpsOptions = ['auto', '30', '50', '59.94', '60', '90', '120', '144', '240'];
      const fpsLabel = (v) => v === 'auto' ? 'Otomatik (önerilen)' : `${String(v).replace('.', ',')} FPS`;
      const pyroBitOpts = ['auto', '150', '200', '250', '300', '350', '400', '450', '500', '600', '700', '800', '900'];
      const pyroBitLabel = (v) => v === 'auto' ? 'Otomatik (önerilen)' : `${v} MBit/sn`;

      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'videoQuality', label: 'Görüntü', options: ['Hızlı', 'Dengeli', 'Güzel'] })}
          ${renderOptionSelector({
            key: 'resLimit', label: 'Çözünürlük Sınırı', options: resOptions, displayFn: resLabel,
            extraHtml: `<input type="number" class="qss-num-input" id="qssResW" value="${esc(prefs.customResW)}" min="0" max="7680" aria-label="Genişlik" /> <span>x</span> <input type="number" class="qss-num-input" id="qssResH" value="${esc(prefs.customResH)}" min="0" max="4320" aria-label="Yükseklik" />`,
          })}
          ${renderOptionSelector({
            key: 'fpsLimit', label: 'Kare Sayısı (FPS) Sınırı', options: fpsOptions, displayFn: fpsLabel,
            extraHtml: `<input type="number" class="qss-num-input" id="qssFpsNum" value="${esc(prefs.customFps)}" min="0" max="240" aria-label="Özel FPS" />`,
          })}
          ${renderOptionSelector({
            key: 'hdr', label: 'HDR',
            options: caps.hdr ? ['Otomatik', 'Açık', 'Kapalı'] : ['Mevcut değil'],
            disabled: !caps.hdr,
          })}
          ${renderOptionSelector({ key: 'displayStyle', label: 'Görüntü Stili', options: ['Geniş sinema ekranı', 'Uzat', 'Yakınlaştır'] })}
          ${renderOptionSelector({ key: 'hwDecode', label: 'Donanım Kod Çözmesi', options: ['Etkin', 'Devre dışı'] })}
          ${renderOptionSelector({
            key: 'hevc', label: 'HEVC Video',
            options: caps.hevc ? ['Devre dışı', 'Etkin'] : ['Mevcut değil'],
            disabled: !caps.hevc,
          })}
          ${renderOptionSelector({
            key: 'av1', label: 'AV1 Video',
            options: caps.av1 ? ['Devre dışı', 'Etkin'] : ['Mevcut değil'],
            disabled: !caps.av1,
          })}
          ${renderOptionSelector({ key: 'pyrowave', label: 'PyroWave Görüntü', options: ['Devre dışı', 'Etkin'] })}
          ${renderOptionSelector({ key: 'yuv444', label: 'YUV 4:4:4', indented: true, options: ['Devre dışı', 'Etkin'] })}
          ${renderOptionSelector({
            key: 'pyrowaveBitrate', label: 'PyroWave Bit Hızı', indented: true,
            options: pyroBitOpts, displayFn: pyroBitLabel,
            extraHtml: `<input type="number" class="qss-num-input" id="qssPyroBitNum" value="${esc(prefs.customPyrowaveBitrate)}" aria-label="PyroWave Bit Hızı" />`,
          })}
        </div>`;

      wireSelectors(bodyEl, (k, val) => {
        if (k === 'resLimit') {
          if (val === 'auto') { prefs.customResW = 0; prefs.customResH = 0; }
          else {
            const [w, h] = val.split('x').map(Number);
            if (w && h) { prefs.customResW = w; prefs.customResH = h; }
          }
          savePrefs(prefs);
        }
        if (k === 'fpsLimit') {
          prefs.customFps = val === 'auto' ? 0 : Math.round(Number(val));
          savePrefs(prefs);
        }
      });
      bodyEl.querySelector('#qssResW')?.addEventListener('change', (e) => { prefs.customResW = Number(e.target.value) || 0; savePrefs(prefs); syncAppControls(); });
      bodyEl.querySelector('#qssResH')?.addEventListener('change', (e) => { prefs.customResH = Number(e.target.value) || 0; savePrefs(prefs); syncAppControls(); });
      bodyEl.querySelector('#qssFpsNum')?.addEventListener('change', (e) => { prefs.customFps = Number(e.target.value) || 0; savePrefs(prefs); syncAppControls(); });
      bodyEl.querySelector('#qssPyroBitNum')?.addEventListener('change', (e) => { prefs.customPyrowaveBitrate = Number(e.target.value); savePrefs(prefs); });
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // 13) Girdi (DualSense + Ölü Bölge + Kontrolcü Arayüzü + Dokunmatik)
    if (scr === 'topic-input') {
      setHeader('Girdi', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'inputEnabled', label: 'Girdi', options: ['Etkin', 'Devre dışı'] })}
          ${renderOptionSelector({ key: 'controllerOverlay', label: 'Kontrolcü Arayüzü', options: ['Varsayılan Buton', 'Geri Butonu', 'Kılavuz Butonu', 'Y Butonu'] })}
          ${renderOptionSelector({ key: 'rumble', label: 'Titreşim (Rumble)', options: ['Devre dışı', 'Etkin'] })}
          ${renderOptionSelector({ key: 'touchMode', label: 'Dokunmatik Kontrolcü', options: ['Otomatik', 'Her Zaman Açık', 'Kapalı'] })}
          <div class="qss-opt-row">
            <label class="qss-opt-label" for="qssDeadzoneSlider">Analog Ölü Bölge</label>
            <div class="qss-slider-wrap">
              <input type="range" id="qssDeadzoneSlider" min="0" max="30" step="1" value="${esc(prefs.deadzone)}" />
              <span class="qss-slider-val" id="qssDeadzoneVal">${esc(prefs.deadzone)}%</span>
            </div>
          </div>
          <div class="qss-opt-row">
            <label class="qss-opt-label" for="qssTouchOpSlider">Dokunmatik Saydamlık</label>
            <div class="qss-slider-wrap">
              <input type="range" id="qssTouchOpSlider" min="20" max="100" step="5" value="${esc(prefs.touchOpacity)}" />
              <span class="qss-slider-val" id="qssTouchOpVal">${esc(prefs.touchOpacity)}%</span>
            </div>
          </div>
        </div>
        ${renderHidStatusHtml(state)}`;
      wireSelectors(bodyEl);
      wireHidStatusButtons();
      const dz = bodyEl.querySelector('#qssDeadzoneSlider');
      const dzVal = bodyEl.querySelector('#qssDeadzoneVal');
      dz?.addEventListener('input', () => {
        prefs.deadzone = Number(dz.value);
        if (dzVal) dzVal.textContent = `${prefs.deadzone}%`;
        savePrefs(prefs);
        syncAppControls();
      });
      const op = bodyEl.querySelector('#qssTouchOpSlider');
      const opVal = bodyEl.querySelector('#qssTouchOpVal');
      op?.addEventListener('input', () => {
        prefs.touchOpacity = Number(op.value);
        if (opVal) opVal.textContent = `${prefs.touchOpacity}%`;
        savePrefs(prefs);
        syncAppControls();
      });
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // 14) Ağ Bağlantısı
    if (scr === 'topic-network') {
      setHeader('Ağ Bağlantısı', { showBack: true, showHelp: true });
      const bwOpts = ['auto', '3', '5', '10', '15', '20', '25', '30', '40', '50', '75', '100', 'Sınırsız'];
      const bwLabel = (v) => v === 'auto' ? 'Otomatik (önerilen)' : (v === 'Sınırsız' ? 'Sınırsız' : `${v} MBit/s`);
      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({
            key: 'bandwidthLimit', label: 'Bant Genişliği Sınırı', options: bwOpts, displayFn: bwLabel,
            extraHtml: `<input type="number" class="qss-num-input" id="qssBwNum" value="${esc(prefs.customBandwidthMbps)}" aria-label="Bant Genişliği Sayısı" />`,
          })}
          ${renderOptionSelector({ key: 'lowLatencyNet', label: 'Düşük Gecikmeli Ağ', options: ['Devre dışı', 'Etkin'] })}
          ${renderOptionSelector({ key: 'allowDirect', label: 'Doğrudan Bağlantıya İzin Ver', options: ['Otomatik (etkin)', 'Aygıtlarım', 'Bütün Aygıtlar', 'Devre dışı'] })}
          ${renderOptionSelector({ key: 'bitrateMode', label: 'Steam Bit Hızı Modu', options: ['Otomatik (0)', 'Manuel'] })}
        </div>
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssTopicNetTest" ${hasHost ? '' : 'disabled'}>Ağ Testi</button>
        </div>`;
      wireSelectors(bodyEl, (k, val) => {
        if (k === 'bandwidthLimit') {
          prefs.customBandwidthMbps = val === 'auto' ? -1 : (val === 'Sınırsız' ? 0 : Number(val));
          savePrefs(prefs);
        }
      });
      bodyEl.querySelector('#qssBwNum')?.addEventListener('change', (e) => { prefs.customBandwidthMbps = Number(e.target.value); savePrefs(prefs); syncAppControls(); });
      bodyEl.querySelector('#qssTopicNetTest')?.addEventListener('click', () => { if (hasHost) navigate('network-test'); });
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // 15) Ses
    if (scr === 'topic-audio') {
      setHeader('Ses', { showBack: true, showHelp: true });
      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'audioMode', label: 'Ses', options: ['Stereo', 'Dört Sesli (2 ön, 2 arka)', '5.1 Surround', '7.1 Surround', 'Devre dışı'] })}
          <div class="qss-opt-row">
            <label class="qss-opt-label" for="qssVolSlider">Ses Seviyesi</label>
            <div class="qss-slider-wrap">
              <input type="range" id="qssVolSlider" min="0" max="100" step="1" value="${esc(prefs.volume)}" />
              <span class="qss-slider-val" id="qssVolVal">${esc(prefs.volume)}%</span>
            </div>
          </div>
          ${renderOptionSelector({
            key: 'microphone', label: 'Mikrofon',
            options: caps.mic ? ['Devre dışı', 'Etkin'] : ['Mevcut değil'],
            disabled: !caps.mic,
          })}
          ${renderOptionSelector({ key: 'audioBuffer', label: 'Ses Arabellek Boyutu', options: ['Otomatik (20 ms)', '10 ms', '20 ms', '30 ms', '40 ms'] })}
          ${renderOptionSelector({ key: 'uncompressedAudio', label: 'Sıkıştırılmamış Ses', options: ['Devre dışı', 'Etkin'] })}
          ${renderOptionSelector({ key: 'hostPlayAudio', label: 'Bilgisayar Hoparlörü', options: ['Varsayılan', 'Her zaman'] })}
        </div>`;
      wireSelectors(bodyEl);
      const vol = bodyEl.querySelector('#qssVolSlider');
      const volVal = bodyEl.querySelector('#qssVolVal');
      vol?.addEventListener('input', () => {
        prefs.volume = Number(vol.value);
        if (volVal) volVal.textContent = `${prefs.volume}%`;
        savePrefs(prefs);
        syncAppControls();
      });
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // Ağ Testi (CPanelConnect Network Test)
    if (scr === 'network-test') {
      setHeader('Ağ Test Ediliyor', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <div class="qss-pair-art">
            ${iconImg('devices', 'qss-pair-dev')}
            ${iconImg('connecting', 'qss-pair-gif')}
            ${iconImg('computer', 'qss-pair-pc')}
          </div>
          <svg class="qss-net-graph" id="qssNetGraph" viewBox="0 0 600 140" aria-hidden="true">
            <line x1="20" y1="120" x2="580" y2="120" stroke="#50a0b3" stroke-width="2" />
            <polyline id="qssNetLine" fill="none" stroke="#1AB2FF" stroke-width="4" points="20,90 140,85 260,72 380,68 500,64" />
          </svg>
          <div class="qss-net-box" id="qssNetLive">Ağ Test Ediliyor...</div>
          <div class="qss-bottom-row qss-bottom-row--center">
            <button type="button" class="qss-btn" id="qssNetOptimize" hidden>Ayarları Optimize Et</button>
            <button type="button" class="qss-btn" id="qssNetDone">TAMAM</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssNetDone')?.addEventListener('click', goBack);
      bridgeApi?.runNetworkProbe?.().then((res) => {
        const box = bodyEl.querySelector('#qssNetLive');
        if (!box) return;
        const mbps = Number(res.mbps || 50);
        const loss = Number(res.lossPct ?? 0);
        const rtt = Number(res.rttMs ?? 12);
        const verdict = mbps >= 40 && loss < 1 ? 'Harika!' : (mbps >= 15 ? 'İyi' : 'Fena değil...');
        const advice = mbps >= 40
          ? 'Bağlantınız yayın yapmak için çok uygun.'
          : 'Düşük bant genişliği için ayarları optimize edebilirsiniz.';
        setHeader('Ağ Testi Tamamlandı', { showBack: true, showHelp: false });
        const line = bodyEl.querySelector('#qssNetLine');
        if (line) {
          const y = Math.max(22, Math.min(110, 118 - Math.round(mbps * 0.9)));
          line.setAttribute('points', `20,104 160,${y + 16} 300,${y + 6} 440,${y} 580,${y}`);
        }
        box.innerHTML = `<strong>${esc(verdict)}</strong><br/>Yayın bant genişliği testi ${esc(mbps)} Mb/sn'ye kadar başarılı oldu.<br/>(%${esc(loss)} kare kaybı, ${esc(rtt)} ms ağ farkı)<br/><small>${esc(advice)}</small>`;
        const optBtn = bodyEl.querySelector('#qssNetOptimize');
        if (optBtn) {
          optBtn.hidden = false;
          optBtn.addEventListener('click', () => {
            if (mbps >= 40) { prefs.videoQuality = 'Güzel'; prefs.bandwidthLimit = '35'; }
            else if (mbps >= 20) { prefs.videoQuality = 'Dengeli'; prefs.bandwidthLimit = '20'; }
            else { prefs.videoQuality = 'Hızlı'; prefs.bandwidthLimit = '10'; }
            savePrefs(prefs);
            syncAppControls();
            goBack();
          });
        }
      }).catch(() => {
        setHeader('Ağ Testi Başarısız Oldu', { showBack: true, showHelp: false });
        const box = bodyEl.querySelector('#qssNetLive');
        if (box) box.innerHTML = `<strong>Ağ Testi Başarısız Oldu</strong><br/>Bilgisayar bağlantısı kurulamadı. Lütfen bilgisayarın açık olduğundan ve Steam'in çalıştığından emin olun.`;
      });
      return;
    }

    // CPanelConnect Bağlanılıyor
    if (scr === 'connecting') {
      const selectedHost = hosts.find((h) => h.hostId === state.selectedHostId);
      const hostTitle = selectedHost?.name ? `${selectedHost.name} Ağına Bağlanılıyor` : 'Bağlanılıyor...';
      setHeader(hostTitle, { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <div class="qss-pair-art">
            ${iconImg('devices', 'qss-pair-dev')}
            ${iconImg('connecting', 'qss-pair-gif')}
            ${iconImg('computer', 'qss-pair-pc')}
          </div>
          <p class="qss-desc qss-desc--center" id="qssConnectingText">Uzak bilgisayara bağlanılıyor...</p>
          <div class="qss-bottom-row qss-bottom-row--center">
            <button type="button" class="qss-btn" id="qssConnCancel">İptal Et</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssConnCancel')?.addEventListener('click', () => {
        bridgeApi?.disconnect?.();
        navigate('home');
      });
      bodyEl.querySelector('#qssConnCancel')?.focus();
      return;
    }

    // CPanelSupport Destek
    if (scr === 'support') {
      setHeader('Destek', { showBack: true, showHelp: false });
      const m = getVendorManifest();
      const qr = m?.roles?.supportQr ? assetUrl(m.roles.supportQr) : '';
      bodyEl.innerHTML = `
        <div class="qss-support-grid">
          <div class="qss-topic-list">
            <button type="button" class="qss-btn" id="qssSupWifi">Kablosuz Bağlantıyı İyileştirme</button>
            <button type="button" class="qss-btn" id="qssSupTroubleshoot">Arıza Giderme</button>
            <button type="button" class="qss-btn" id="qssSupProbe">Tarayıcı Kodek &amp; Yetenek Testi</button>
            <button type="button" class="qss-btn" id="qssSupBeta">${prefs.betaBuild ? 'Ortak derlemeye geç' : 'Beta derlemesine geç'}</button>
            <button type="button" class="qss-btn" id="qssSupWelcome">Hoş Geldiniz Ekranını Aç</button>
          </div>
          <div>
            <p class="qss-desc">Steam Link sürümü: 1.4.9.332</p>
            <p class="qss-desc" id="qssSupportBody">Aygıtınızdaki sorunları giderin ve diğer Steam Link kullanıcılarıyla iletişime geçin: https://support.steampowered.com/steamlink</p>
            ${qr ? `<img class="qss-support-qr" src="${qr}" alt="Destek QR Kodu" />` : ''}
          </div>
        </div>`;
      bodyEl.querySelector('#qssSupWifi')?.addEventListener('click', () => {
        const el = bodyEl.querySelector('#qssSupportBody');
        if (el) el.textContent = "Ağınız için en iyi tecrübe adına kablolu bağlantı veya 5 GHz Wi-Fi kullanın ve modeme yakın olun.";
      });
      bodyEl.querySelector('#qssSupTroubleshoot')?.addEventListener('click', () => {
        const el = bodyEl.querySelector('#qssSupportBody');
        if (el) el.textContent = "Bilgisayarınızın açık, Steam istemcisinde giriş yapılmış ve Ayarlar > Remote Play seçeneğinin etkin olduğundan emin olun.";
      });
      bodyEl.querySelector('#qssSupProbe')?.addEventListener('click', () => {
        window.location.href = './probe.html';
      });
      bodyEl.querySelector('#qssSupBeta')?.addEventListener('click', () => {
        prefs.betaBuild = !prefs.betaBuild;
        savePrefs(prefs);
        renderCurrent();
      });
      bodyEl.querySelector('#qssSupWelcome')?.addEventListener('click', () => navigate('welcome'));
      bodyEl.querySelector('#qssSupWifi')?.focus();
      return;
    }

    // CPanelVirtualHere
    if (scr === 'virtualhere') {
      setHeader('VirtualHere Ayarları', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          ${iconImg('virtualHere', 'qss-tile-icon')}
          <p class="qss-desc qss-desc--center">Takılı bir USB aygıtı yok.</p>
          <p class="qss-desc qss-desc--center">Yarış direksiyonları ve kumanda kolları gibi USB cihazları, Steam Mağazasından satın alabileceğiniz VirtualHere kullanarak uzak bilgisayarla paylaşabilirsiniz.</p>
        </div>`;
    }
  }

  // Tüm alt ekranlar için oyun kolu (D-Pad / Sol Analog / A / B) navigasyonu
  let lastNavAt = 0;
  let prevA = false;
  let prevB = false;
  function pollScreenGamepad() {
    if (!hostEl.hidden && (!cpDialog || !cpDialog.open) && navigator.getGamepads) {
      const pad = [...navigator.getGamepads()].find(Boolean);
      if (pad) {
        const now = performance.now();
        const ax = pad.axes[0] || 0;
        const ay = pad.axes[1] || 0;
        const up = pad.buttons[12]?.pressed || ay < -0.55;
        const down = pad.buttons[13]?.pressed || ay > 0.55;
        const left = pad.buttons[14]?.pressed || ax < -0.55;
        const right = pad.buttons[15]?.pressed || ax > 0.55;

        const focused = document.activeElement;
        if (focused?.classList?.contains('qss-selector') && (left || right) && now - lastNavAt > 200) {
          focused.querySelector(left ? '[data-dir="-1"]' : '[data-dir="1"]')?.click();
          lastNavAt = now;
        } else if ((up || down || left || right) && now - lastNavAt > 180) {
          const focusables = [...hostEl.querySelectorAll('button:not(:disabled), .qss-selector:not(.disabled), input:not(:disabled)')];
          if (focusables.length) {
            const idx = Math.max(0, focusables.indexOf(focused));
            const next = (idx + (up || left ? -1 : 1) + focusables.length) % focusables.length;
            focusables[next].focus();
          }
          lastNavAt = now;
        }
        const a = Boolean(pad.buttons[0]?.pressed);
        if (a && !prevA) focused?.click?.();
        prevA = a;
        const b = Boolean(pad.buttons[1]?.pressed);
        if (b && !prevB) goBack();
        prevB = b;
      }
    }
    requestAnimationFrame(pollScreenGamepad);
  }
  requestAnimationFrame(pollScreenGamepad);

  window.addEventListener('keydown', (e) => {
    if (!hostEl.hidden && (!cpDialog || !cpDialog.open) && e.key === 'Escape') {
      e.preventDefault();
      goBack();
    }
  });

  applyHomeTurkishStrings();

  return {
    navigate,
    goBack,
    currentScreen,
    setConnectingStatus: (msg) => {
      const el = bodyEl.querySelector('#qssConnectingText');
      if (el && msg) el.textContent = msg;
    },
    showDialog,
    closeDialog,
    setDialogError,
    isDialogOpen: () => Boolean(cpDialog?.open),
    refresh: () => {
      applyHomeTurkishStrings();
      if (!hostEl.hidden) renderCurrent();
    },
    getPrefs: () => prefs,
    syncHomeStatusIcons: applyHomeTurkishStrings,
  };
}
