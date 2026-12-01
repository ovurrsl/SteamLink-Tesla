// Resmi Steam Link 20 ekran yönlendirici, Türkçe metinler, QSS ayar depoları ve oyun kolu navigasyonu.
import { getVendorManifest } from './theme.js';
import { detectTeslaHardware } from './stream-prefs.js';

const PREFS_KEY = 'steamlink.qss.prefs.v1';
const _hwProfile = detectTeslaHardware(
  typeof navigator !== 'undefined' ? navigator.userAgent : '',
  typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1,
  typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 0) : 0,
);

export const DEFAULT_PREFS = {
  // Ekran 11: Genel
  perfOverlay: 'Simgeleri Göster', // Devre dışı | Simgeleri Göster | Detayları Göster
  launchMode: 'Geniş Ekran',       // Geniş Ekran | Masaüstü
  gameShortcuts: 'Etkin',          // Etkin | Devre dışı
  hostDisplayMode: 'İstemci',      // Yok | İstemci | Özel
  customDisplayDevice: '',
  // Ekran 9 & 12: Görüntü
  presetCard: 'default',           // default | 1080p | 4k
  videoQuality: 'Dengeli',         // Hızlı | Dengeli | Güzel
  resLimit: 'auto',                // auto | 852x480 | 1280x720 | 1600x900 | 1920x1080 | 2560x1440 | 3840x2160 | 7680x4320
  customResW: 1920,
  customResH: 1080,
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
  // Ekran 13: Girdi
  inputEnabled: 'Etkin',
  rumble: _hwProfile.defaultRumble ? 'Etkin' : 'Devre dışı',
  controllerOverlay: 'Varsayılan Buton',
  // Ekran 14: Ağ Bağlantısı
  bitrateMode: 'Otomatik (0)',     // Otomatik (0) | Manuel
  bandwidthLimit: 'auto',
  customBandwidthMbps: -1,
  lowLatencyNet: 'Devre dışı',
  allowDirect: 'Otomatik (etkin)',
  // Ekran 15: Ses
  audioMode: 'Stereo',
  hostPlayAudio: 'Varsayılan',     // Varsayılan | Her zaman
  microphone: typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia ? 'Devre dışı' : 'Mevcut değil',
  audioBuffer: 'Otomatik (20 ms)',
  uncompressedAudio: 'Devre dışı',
  // Destek / Derleme
  betaBuild: false,
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {}
  return { ...DEFAULT_PREFS };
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

function iconImg(roleName, cls = '', alt = '') {
  const m = getVendorManifest();
  const rel = m?.roles?.[roleName];
  if (!rel) return '';
  return `<img src="${assetUrl(rel)}" alt="${alt}" class="${cls}" draggable="false" />`;
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initOfficialScreens(bridgeApi) {
  const hostEl = document.getElementById('slScreenHost');
  const headerEl = document.getElementById('qssHeader');
  const titleEl = document.getElementById('qssTitle');
  const bodyEl = document.getElementById('qssBody');
  const btnBack = document.getElementById('qssBtnBack');
  const btnHelp = document.getElementById('qssBtnHelp');
  if (!hostEl || !headerEl || !titleEl || !bodyEl || !btnBack || !btnHelp) return null;

  const prefs = loadPrefs();
  const caps = detectVideoCapabilities();
  if (!caps.hevc) prefs.hevc = 'Mevcut değil';
  if (!caps.av1) prefs.av1 = 'Mevcut değil';
  if (!caps.mic) prefs.microphone = 'Mevcut değil';
  savePrefs(prefs);

  // WebCodecs üzerinden HEVC/AV1 desteğini eşzamansız algıla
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
      if (changed) savePrefs(prefs);
    });
  }

  let stack = ['home'];
  let activeTopicDescKey = 'general';
  let pairControllerChoice = null; // 'steam' | 'other'
  let testInterval = null;

  function applyHomeTurkishStrings() {
    const sub = document.querySelector('#homeStage .sl-sub');
    if (sub) sub.textContent = 'Bilgisayarınızdaki oyunları Steam aracılığıyla yayınlayın.';
    const playLbl = document.querySelector('#btnPlay .sl-start-label');
    if (playLbl) playLbl.textContent = 'Oynamaya Başla';

    // Ana ekrandaki devre dışı simgeler alanı (QSS MainPanelDisabledIconArea)
    const disArea = document.getElementById('slDisabledArea');
    if (disArea) {
      const icons = [];
      if (prefs.audioMode === 'Devre dışı') icons.push(iconImg('audioDisabled', '', 'Ses devre dışı'));
      if (prefs.inputEnabled === 'Devre dışı') icons.push(iconImg('inputDisabled', '', 'Girdi devre dışı'));
      disArea.innerHTML = icons.join('');
    }
    syncAppControls();
  }

  function syncAppControls() {
    // Mevcut app.js kontrolleriyle çift yönlü senkronizasyon
    const selQuality = document.getElementById('selQuality');
    const selResolution = document.getElementById('selResolution');
    const selFps = document.getElementById('selFps');
    const rngBitrate = document.getElementById('rngBitrate');
    const chkAudio = document.getElementById('chkAudioEnabled');
    const chkLowLat = document.getElementById('chkLowLatencyAudio');
    const chkRumble = document.getElementById('chkRumble');
    const videoEl = document.getElementById('remoteVideo');
    const canvasEl = document.getElementById('webcodecsCanvas');
    const perfHud = document.getElementById('perfHud');
    const gamesRow = document.getElementById('slHomeGames');

    if (selQuality) {
      const qMap = { Hızlı: 'fast', Dengeli: 'balanced', Güzel: 'beautiful' };
      selQuality.value = qMap[prefs.videoQuality] || 'custom';
    }
    if (selResolution && prefs.resLimit !== 'auto') {
      if (![...selResolution.options].some((o) => o.value === prefs.resLimit)) {
        const opt = document.createElement('option');
        opt.value = prefs.resLimit;
        opt.textContent = prefs.resLimit;
        selResolution.appendChild(opt);
      }
      selResolution.value = prefs.resLimit;
    }
    if (selFps && prefs.fpsLimit !== 'auto') {
      const fpsVal = String(Math.round(Number(prefs.fpsLimit)));
      if ([...selFps.options].some((o) => o.value === fpsVal)) selFps.value = fpsVal;
    }
    if (rngBitrate) {
      if (prefs.bandwidthLimit !== 'auto' && prefs.bandwidthLimit !== 'Sınırsız') {
        const n = Math.min(50, Math.max(5, Number(prefs.bandwidthLimit) || 20));
        rngBitrate.value = String(n);
      } else if (prefs.bandwidthLimit === 'Sınırsız') {
        rngBitrate.value = '50';
      }
    }
    if (chkAudio) {
      chkAudio.checked = prefs.audioMode !== 'Devre dışı';
    }
    if (chkLowLat) {
      chkLowLat.checked = prefs.lowLatencyNet === 'Etkin' || prefs.audioBuffer === '10 ms' || prefs.audioBuffer === 'Otomatik (20 ms)';
    }
    if (chkRumble) {
      chkRumble.checked = prefs.rumble === 'Etkin';
    }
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
      btnHelp.innerHTML = `<img src="${assetUrl(helpSvg)}" alt="Yardım" />`;
    } else {
      btnHelp.textContent = '?';
    }
  }

  function currentScreen() {
    return stack[stack.length - 1] || 'home';
  }

  function navigate(name, { replace = false } = {}) {
    if (testInterval) { clearInterval(testInterval); testInterval = null; }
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
    renderCurrent();
  }

  function goBack() {
    if (testInterval) { clearInterval(testInterval); testInterval = null; }
    if (stack.length <= 1) return;
    stack.pop();
    const next = currentScreen();
    if (next === 'home') navigate('home');
    else renderCurrent();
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
    const idx = Math.max(0, options.findIndex((o) => String(o) === String(prefs[key])));
    const shown = displayFn ? displayFn(prefs[key]) : prefs[key];

    return `
      <div class="qss-opt-row">
        <span class="qss-opt-label ${indented ? 'indented' : ''} ${disabled ? 'disabled' : ''}">${esc(label)}</span>
        <div class="qss-selector ${disabled ? 'disabled' : ''}" tabindex="${disabled ? -1 : 0}" data-opt-key="${esc(key)}" data-options="${esc(JSON.stringify(options))}" data-idx="${idx}">
          <button type="button" class="qss-arrow-btn" data-dir="-1" aria-label="Önceki" ${disabled ? 'disabled' : ''}>
            ${leftSrc ? `<img src="${leftSrc}" alt="" />` : '◀'}
          </button>
          <span class="qss-selector-val">${esc(shown)}</span>
          <button type="button" class="qss-arrow-btn" data-dir="1" aria-label="Sonraki" ${disabled ? 'disabled' : ''}>
            ${rightSrc ? `<img src="${rightSrc}" alt="" />` : '▶'}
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
        <p class="qss-desc">Yardım için http://support.steampowered.com/steamlink adresini ziyaret edin.</p>`;
    }
    return `
      <div class="qss-tiles-row">
        ${hosts.map((h) => {
          const isSel = h.hostId === selectedHostId;
          return `
            <button type="button" class="qss-tile ${isSel ? 'active' : ''}" data-select-host="${esc(h.hostId)}">
              ${isSel ? iconImg('radioChecked', 'qss-tile-check') : ''}
              ${iconImg('computer', 'qss-tile-icon')}
              <span>${esc(h.name || 'Windows PC')}</span>
            </button>`;
        }).join('')}
      </div>`;
  }

  function renderCurrent({ focusKey = null } = {}) {
    const scr = currentScreen();
    const state = bridgeApi?.getState?.() || { hosts: [], selectedHostId: null, userKey: '', pads: [] };
    const hosts = state.hosts || [];
    const hasHost = Boolean(state.selectedHostId && hosts.length > 0);
    const screenW = Math.round((window.innerWidth || 1280) * (window.devicePixelRatio || 1));
    const screenH = Math.round((window.innerHeight || 720) * (window.devicePixelRatio || 1));

    // 2) Hoş Geldiniz
    if (scr === 'welcome') {
      setHeader('', { showHeader: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <h1 class="qss-welcome-title">STEAM LİNK'E HOŞ GELDİNİZ</h1>
          <p class="qss-desc" style="text-align:center;">Bilgisayarınızdaki oyunları Steam aracılığıyla yayınlayın.</p>
          <button type="button" class="qss-btn qss-btn-lg" id="qssBtnGetStarted" autofocus>BAŞLAYIN</button>
        </div>`;
      bodyEl.querySelector('#qssBtnGetStarted')?.addEventListener('click', () => navigate('computers'));
      bodyEl.querySelector('#qssBtnGetStarted')?.focus();
      return;
    }

    // 3) Bir Bilgisayara Bağlanın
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

    // 4) Ayarlar (3 Büyük Karo)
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

    // 5) Bilgisayar Ayarları
    if (scr === 'computer-settings') {
      setHeader('Bilgisayar Ayarları', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        ${renderComputerCards(hosts, state.selectedHostId)}
        <div class="qss-inline-bar">
          <span>Kullanıcı Kodu: <strong>${esc(state.userKey || 'Tanımlı Değil')}</strong></span>
          <input type="text" id="qssUserKeyInput" value="${esc(state.userKey || '')}" placeholder="ör. ali-pc" maxlength="48" />
          <button type="button" class="qss-btn" id="qssBtnBindKey">Bağlan</button>
          <input type="text" id="qssClaimInput" placeholder="8 haneli PC kodu" maxlength="8" />
          <button type="button" class="qss-btn" id="qssBtnClaim">Bu PC'yi bağla</button>
          <button type="button" class="qss-btn" id="qssBtnVh">VirtualHere Ayarları</button>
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
        bridgeApi?.setUserKey?.(val);
        setTimeout(renderCurrent, 250);
      });
      bodyEl.querySelector('#qssBtnClaim')?.addEventListener('click', async () => {
        const val = bodyEl.querySelector('#qssClaimInput')?.value?.trim() || '';
        await bridgeApi?.claimCode?.(val);
        renderCurrent();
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

    // 6) Eşleştiriliyor (Resmi Steam Link Adımları + PIN)
    if (scr === 'pairing') {
      setHeader('Eşleştiriliyor', { showBack: true, showHelp: false });
      const pinCode = bridgeApi?.getGeneratedPin?.() || String(Math.floor(1000 + Math.random() * 9000));
      bodyEl.innerHTML = `
        <div class="qss-center-col" style="gap: 14px;">
          <div class="qss-pair-art">
            ${iconImg('devices', 'qss-pair-dev')}
            ${iconImg('connecting', 'qss-pair-gif')}
            ${iconImg('computer', 'qss-pair-pc')}
          </div>
          <p class="qss-desc" style="margin:0;">PIN Bekleniyor...</p>
          <div class="qss-pin-big" id="qssPairPinVal">${esc(pinCode)}</div>
          <div class="qss-pair-steps">
            1. Bilgisayarınızda Steam &gt; Ayarlar &gt; Remote Play'e gidin<br/>
            2. Steam Link'i Eşleştir'e tıklayın<br/>
            3. Devam etmek için çıkan PIN'i girin
          </div>
          <div class="qss-bottom-row" style="justify-content:center;">
            ${hasHost ? '<button type="button" class="qss-btn" id="qssPairStartReal">PC ile PIN Eşleştir</button>' : ''}
            <button type="button" class="qss-btn" id="qssPairManual">Manuel PIN Gir</button>
            <button type="button" class="qss-btn" id="qssPairCancel">İptal</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssPairStartReal')?.addEventListener('click', () => bridgeApi?.startPinPairing?.());
      bodyEl.querySelector('#qssPairManual')?.addEventListener('click', () => navigate('other-computer'));
      bodyEl.querySelector('#qssPairCancel')?.addEventListener('click', goBack);
      bodyEl.querySelector('#qssPairCancel')?.focus();
      return;
    }

    // 6b) Diğer Bilgisayar (Doğrudan PIN / IP girişi)
    if (scr === 'other-computer') {
      setHeader('Diğer Bilgisayar', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <p class="qss-desc" style="text-align:center;">Uzak bilgisayarınıza bağlanmak için sayısal bir PIN girin</p>
          <input type="text" id="qssOtherPin" class="qss-num-input" style="width:220px;height:56px;font-size:32px;letter-spacing:8px;" maxlength="4" placeholder="••••" />
          <div class="qss-bottom-row" style="justify-content:center;">
            <button type="button" class="qss-btn" id="qssOtherOk">TAMAM</button>
            <button type="button" class="qss-btn" id="qssOtherCancel">İptal</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssOtherOk')?.addEventListener('click', () => {
        const code = bodyEl.querySelector('#qssOtherPin')?.value?.trim() || '';
        if (code.length === 4) bridgeApi?.submitPinCode?.(code);
        goBack();
      });
      bodyEl.querySelector('#qssOtherCancel')?.addEventListener('click', goBack);
      bodyEl.querySelector('#qssOtherPin')?.focus();
      return;
    }

    // 7) Kontrolcü Ayarları
    if (scr === 'controllers') {
      setHeader('Kontrolcü Ayarları', { showBack: true, showHelp: false });
      const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
      bodyEl.innerHTML = `
        ${pads.length
          ? `<div class="qss-tiles-row">
              ${pads.map((p, idx) => `
                <button type="button" class="qss-tile" data-test-pad="${idx}">
                  ${iconImg(p.id.toLowerCase().includes('steam') ? 'steamController' : 'gameController', 'qss-tile-icon')}
                  <span>${esc(p.id.slice(0, 28))}</span>
                </button>`).join('')}
            </div>`
          : `<p class="qss-desc">Bağlı kontrolcü yok</p>`}
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssCtrlPair">Kontrolcü Eşleştir</button>
          ${pads.length ? '<button type="button" class="qss-btn" id="qssCtrlTest">Kontrolcüyü Test Et</button>' : ''}
          ${pads.length ? '<button type="button" class="qss-btn" id="qssCtrlReset">Atamaları Sıfırla</button>' : ''}
        </div>`;
      bodyEl.querySelector('#qssCtrlPair')?.addEventListener('click', () => navigate('pair-controller'));
      bodyEl.querySelector('#qssCtrlTest')?.addEventListener('click', () => navigate('controller-test'));
      bodyEl.querySelector('[data-test-pad]')?.addEventListener('click', () => navigate('controller-test'));
      bodyEl.querySelector('#qssCtrlReset')?.addEventListener('click', () => {
        prefs.controllerOverlay = 'Varsayılan Buton';
        savePrefs(prefs);
        renderCurrent();
      });
      bodyEl.querySelector('#qssCtrlPair')?.focus();
      return;
    }

    // 8) Kontrolcü Eşleştir (Outline Steam Kontrolcüsü + Başka kontrolcü)
    if (scr === 'pair-controller') {
      setHeader('Kontrolcü Eşleştir', { showBack: true, showHelp: false });
      const hintCopy = pairControllerChoice === 'steam'
        ? "Bluetooth ile eşleştirmek için Steam butonuna basılı tutarak Steam Controller'ınızı kapatın. Ardından zil sesini duyana kadar B + R1 + Steam butonlarına 4 saniye basılı tutun."
        : pairControllerChoice === 'other'
          ? "Steam Link uygulaması Steam Kontrolcüsünün yanı sıra aygıtınızla uyumlu tüm Bluetooth oyun kontrolcüleriyle çalışır. Kontrolcünüzü eşleştirme moduna alıp cihaz Bluetooth ayarlarından bağlayın."
          : '';
      bodyEl.innerHTML = `
        <div class="qss-tiles-row">
          <button type="button" class="qss-tile ${pairControllerChoice === 'steam' ? 'active' : ''}" id="qssChoiceSteam">
            ${iconImg('steamController', 'qss-tile-icon')}
            <span>Steam Kontrolcüsü</span>
          </button>
          <button type="button" class="qss-tile ${pairControllerChoice === 'other' ? 'active' : ''}" id="qssChoiceOther">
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
      (bodyEl.querySelector('#qssChoiceSteam'))?.focus();
      return;
    }

    // 8b) Kontrolcüyü Test Et
    if (scr === 'controller-test') {
      setHeader('Kontrolcüyü Test Et', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <p class="qss-desc" style="text-align:center;">Bağlı kontrolcünün düğme ve analog eksenlerini aşağıda canlı görebilirsiniz.</p>
          <div class="qss-net-box" id="qssPadLiveBox" style="min-width:520px;text-align:left;">Oyun kolunda bir tuşa basın...</div>
          <div class="qss-bottom-row">
            <button type="button" class="qss-btn" id="qssPadTestBack">Geri</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssPadTestBack')?.addEventListener('click', goBack);
      testInterval = setInterval(() => {
        const box = bodyEl.querySelector('#qssPadLiveBox');
        const p = navigator.getGamepads ? [...navigator.getGamepads()].find(Boolean) : null;
        if (!box) return;
        if (!p) { box.textContent = 'Bağlı kontrolcü yok'; return; }
        const pressed = p.buttons.map((b, i) => b.pressed ? `#${i}` : null).filter(Boolean);
        box.innerHTML = `<strong>${esc(p.id)}</strong><br/>Basılı Tuşlar: ${pressed.length ? pressed.join(', ') : 'Yok'}<br/>Eksenler: ${p.axes.slice(0, 4).map((a) => a.toFixed(2)).join(' , ')}`;
      }, 60);
      return;
    }

    // 9) Yayın Ayarları (Presets)
    if (scr === 'streaming-presets') {
      setHeader('Yayın Ayarları', { showBack: true, showHelp: false });
      const descMap = {
        default: 'Dengeli seçeneği, yüksek kare hızı ve düşük gecikme süresi sağlarken görsel kalitesini de yüksek tutmaya çalışır.',
        '1080p': 'Geliştirilmiş 1080p ön ayarı 1920 x 1080 (1080p) çözünürlükte yüksek bit hızıyla keskin görüntü sunar.',
        '4k': 'Güzel seçeneği, tepki süresi yerine görsel kaliteyi ön planda tutacak şekilde optimize eder.',
      };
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
        <p class="qss-desc">${esc(descMap[prefs.presetCard] || descMap.default)}</p>
        <div class="qss-bottom-row">
          <button type="button" class="qss-btn" id="qssBtnCustomize">Özelleştir</button>
          <button type="button" class="qss-btn" id="qssBtnNetTest" ${hasHost ? '' : 'disabled'}>Ağ Testi</button>
        </div>`;
      bodyEl.querySelectorAll('[data-preset-card]').forEach((b) => {
        b.addEventListener('click', () => {
          const p = b.dataset.presetCard;
          prefs.presetCard = p;
          if (p === 'default') { prefs.videoQuality = 'Dengeli'; prefs.resLimit = 'auto'; }
          else if (p === '1080p') { prefs.videoQuality = 'Dengeli'; prefs.resLimit = '1920x1080'; }
          else if (p === '4k') { prefs.videoQuality = 'Güzel'; prefs.resLimit = '3840x2160'; }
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

    // 10) Yayın Ayarları (Özelleştir 2-Sütun Topic Menüsü)
    if (scr === 'streaming-topics') {
      setHeader('Yayın Ayarları', { showBack: true, showHelp: false });
      const topics = [
        { id: 'topic-general', key: 'general', label: 'Genel', role: 'settingsSystem', tip: "Performans arayüzünü etkinleştirerek, oynadığınız sırada gerçek zamanlı bir yayın performansı grafiği görebilirsiniz." },
        { id: 'topic-video', key: 'video', label: 'Görüntü', role: 'settingsDisplay', tip: "Yayın kalitesini artırmak için çözünürlük sınırı, kare hızı, HDR ve donanım kod çözmesi üzerinde değişiklik yapabilirsiniz." },
        { id: 'topic-input', key: 'input', label: 'Girdi', role: 'settingsController', tip: "Yayın sırasında kontrolcü ve dokunmatik girdi davranışını ayarlayın." },
        { id: 'topic-network', key: 'network', label: 'Ağ Bağlantısı', role: 'settingsNetwork', tip: "Doğrudan bağlantıya izin verdiğinizde NAT'ı geçmek için kullandığınız ağ adresiniz paylaşılır ve bu, yakındaki bir bilgisayardan yaptığınız yayının gecikmesini azaltabilir." },
        { id: 'topic-audio', key: 'audio', label: 'Ses', role: 'settingsAudio', tip: "Sıkıştırılmamış ses, kaliteyi yükseltir ancak daha fazla bant genişliği kullanır." },
      ];
      const activeTip = topics.find((t) => t.key === activeTopicDescKey)?.tip || topics[0].tip;
      bodyEl.innerHTML = `
        <div class="qss-two-col">
          <div class="qss-topic-list">
            ${topics.map((t) => `
              <button type="button" class="qss-topic-btn ${activeTopicDescKey === t.key ? 'selected' : ''}" data-topic-nav="${t.id}" data-topic-key="${t.key}">
                ${iconImg(t.role)}
                <span>${esc(t.label)}</span>
              </button>`).join('')}
          </div>
          <div>
            <p class="qss-desc" id="qssTopicTip">${esc(activeTip)}</p>
          </div>
        </div>
        <div class="qss-bottom-row qss-bottom-row--end">
          <button type="button" class="qss-btn" id="qssBtnUndo">Geri Al</button>
        </div>`;
      bodyEl.querySelectorAll('[data-topic-nav]').forEach((b) => {
        b.addEventListener('pointerenter', () => {
          activeTopicDescKey = b.dataset.topicKey;
          const tip = topics.find((t) => t.key === activeTopicDescKey)?.tip;
          const tipEl = bodyEl.querySelector('#qssTopicTip');
          if (tipEl && tip) tipEl.textContent = tip;
        });
        b.addEventListener('focus', () => {
          activeTopicDescKey = b.dataset.topicKey;
          const tip = topics.find((t) => t.key === activeTopicDescKey)?.tip;
          const tipEl = bodyEl.querySelector('#qssTopicTip');
          if (tipEl && tip) tipEl.textContent = tip;
        });
        b.addEventListener('click', () => navigate(b.dataset.topicNav));
      });
      bodyEl.querySelector('#qssBtnUndo')?.addEventListener('click', () => {
        Object.assign(prefs, DEFAULT_PREFS);
        if (!caps.hevc) prefs.hevc = 'Mevcut değil';
        if (!caps.av1) prefs.av1 = 'Mevcut değil';
        savePrefs(prefs);
        syncAppControls();
        renderCurrent();
      });
      bodyEl.querySelector('.qss-topic-btn.selected')?.focus();
      return;
    }

    // 11) Genel
    if (scr === 'topic-general') {
      setHeader('Genel', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-two-col">
          <div class="qss-options-list">
            ${renderOptionSelector({ key: 'perfOverlay', label: 'Performans Arayüzü', options: ['Devre dışı', 'Simgeleri Göster', 'Detayları Göster'] })}
            ${renderOptionSelector({ key: 'launchMode', label: 'Başlatma Modu', options: ['Geniş Ekran', 'Masaüstü'] })}
            ${renderOptionSelector({ key: 'gameShortcuts', label: 'Oyun Kısayolları', options: ['Etkin', 'Devre dışı'] })}
            ${renderOptionSelector({
              key: 'hostDisplayMode', label: 'Ana Bilgisayar Ekranı', options: ['İstemci', 'Yok', 'Özel'],
              extraHtml: `<input type="text" class="qss-num-input qss-num-input--wide" id="qssDisplayDev" placeholder="DISPLAY1" value="${esc(prefs.customDisplayDevice)}" aria-label="Monitör Cihazı" />`,
            })}
          </div>
          <div>
            <p class="qss-desc">Performans arayüzünü etkinleştirerek, oynadığınız sırada gerçek zamanlı bir yayın performansı grafiği görebilirsiniz. Ana bilgisayar ekranı ayarı çoklu monitörde hedef ekranı seçer.</p>
          </div>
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

    // 12) Görüntü (Kaydırılabilir tam liste)
    if (scr === 'topic-video') {
      setHeader('Görüntü', { showBack: true, showHelp: false });
      const resOptions = ['auto', '852x480', '1280x720', '1600x900', '1920x1080', '2560x1440', '3840x2160', '7680x4320'];
      const resLabel = (v) => {
        if (v === 'auto') return `Otomatik (${screenW}x${screenH})`;
        const map = { '852x480': '852 x 480 (480p)', '1280x720': '1280 x 720 (720p)', '1600x900': '1600 x 900 (900p)', '1920x1080': '1920 x 1080 (1080p)', '2560x1440': '2560 x 1440 (1440p)', '3840x2160': '3840 x 2160 (4K)', '7680x4320': '7680x4320 (8K)' };
        return map[v] || v;
      };
      const fpsOptions = ['auto', '30', '50', '59.94', '60', '90', '120', '144', '240'];
      const fpsLabel = (v) => v === 'auto' ? 'Otomatik (önerilen)' : `${String(v).replace('.', ',')} FPS`;
      const pyroOn = prefs.pyrowave === 'Etkin';
      const pyroBitOpts = ['auto', '150', '200', '250', '300', '350', '400', '450', '500', '600', '700', '800', '900'];
      const pyroBitLabel = (v) => v === 'auto' ? 'Otomatik (önerilen)' : `${v} MBit/sn`;

      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'videoQuality', label: 'Görüntü', options: ['Hızlı', 'Dengeli', 'Güzel'] })}
          ${renderOptionSelector({
            key: 'resLimit', label: 'Çözünürlük Sınırı', options: resOptions, displayFn: resLabel,
            extraHtml: `<input type="number" class="qss-num-input" id="qssResW" value="${esc(prefs.customResW)}" min="320" max="7680" aria-label="Genişlik" /> <span>x</span> <input type="number" class="qss-num-input" id="qssResH" value="${esc(prefs.customResH)}" min="240" max="4320" aria-label="Yükseklik" />`,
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
          ${renderOptionSelector({
            key: 'yuv444', label: 'YUV 4:4:4', indented: true,
            options: pyroOn ? ['Devre dışı', 'Etkin'] : ['Devre dışı'],
            disabled: !pyroOn,
          })}
          ${renderOptionSelector({
            key: 'pyrowaveBitrate', label: 'PyroWave Bit Hızı', indented: true,
            options: pyroBitOpts, displayFn: pyroBitLabel, disabled: !pyroOn,
            extraHtml: `<input type="number" class="qss-num-input" id="qssPyroBitNum" value="${esc(prefs.customPyrowaveBitrate)}" ${pyroOn ? '' : 'disabled'} aria-label="PyroWave Bit Hızı" />`,
          })}
        </div>`;

      wireSelectors(bodyEl, (k, val) => {
        if (k === 'resLimit' && val !== 'auto') {
          const [w, h] = val.split('x').map(Number);
          if (w && h) { prefs.customResW = w; prefs.customResH = h; savePrefs(prefs); }
        }
        if (k === 'fpsLimit') {
          prefs.customFps = val === 'auto' ? 0 : Math.round(Number(val));
          savePrefs(prefs);
        }
      });
      bodyEl.querySelector('#qssResW')?.addEventListener('change', (e) => { prefs.customResW = Number(e.target.value) || 1920; savePrefs(prefs); syncAppControls(); });
      bodyEl.querySelector('#qssResH')?.addEventListener('change', (e) => { prefs.customResH = Number(e.target.value) || 1080; savePrefs(prefs); syncAppControls(); });
      bodyEl.querySelector('#qssFpsNum')?.addEventListener('change', (e) => { prefs.customFps = Number(e.target.value) || 0; savePrefs(prefs); syncAppControls(); });
      bodyEl.querySelector('#qssPyroBitNum')?.addEventListener('change', (e) => { prefs.customPyrowaveBitrate = Number(e.target.value); savePrefs(prefs); });
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // 13) Girdi
    if (scr === 'topic-input') {
      setHeader('Girdi', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'inputEnabled', label: 'Girdi', options: ['Etkin', 'Devre dışı'] })}
          ${renderOptionSelector({ key: 'rumble', label: 'Titreşim (Rumble)', options: ['Devre dışı', 'Etkin'] })}
          ${renderOptionSelector({ key: 'controllerOverlay', label: 'Kontrolcü Arayüzü', options: ['Varsayılan Buton', 'Geri Butonu', 'Kılavuz Butonu', 'Y Butonu'] })}
        </div>`;
      wireSelectors(bodyEl);
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // 14) Ağ Bağlantısı
    if (scr === 'topic-network') {
      setHeader('Ağ Bağlantısı', { showBack: true, showHelp: false });
      const bwOpts = ['auto', '3', '5', '10', '15', '20', '25', '30', '40', '50', '75', '100', 'Sınırsız'];
      const bwLabel = (v) => v === 'auto' ? 'Otomatik (önerilen)' : (v === 'Sınırsız' ? 'Sınırsız' : `${v} MBit/s`);
      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'bitrateMode', label: 'Steam Bit Hızı Modu', options: ['Otomatik (0)', 'Manuel'] })}
          ${renderOptionSelector({
            key: 'bandwidthLimit', label: 'Bant Genişliği Sınırı', options: bwOpts, displayFn: bwLabel,
            extraHtml: `<input type="number" class="qss-num-input" id="qssBwNum" value="${esc(prefs.customBandwidthMbps)}" aria-label="Bant Genişliği Sayısı" />`,
          })}
          ${renderOptionSelector({ key: 'lowLatencyNet', label: 'Düşük Gecikmeli Ağ', options: ['Devre dışı', 'Etkin'] })}
          ${renderOptionSelector({ key: 'allowDirect', label: 'Doğrudan Bağlantıya İzin Ver', options: ['Otomatik (etkin)', 'Aygıtlarım', 'Bütün Aygıtlar', 'Devre dışı'] })}
        </div>
        <p class="qss-desc">Otomatik (0) modunda Steam kendi dinamik bit hızı kontrolcüsünü çalıştırır. Düşük gecikmeli ağ, gecikmeyi azaltır ancak daha fazla bant genişliği kullanır.</p>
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
      setHeader('Ses', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-options-list">
          ${renderOptionSelector({ key: 'audioMode', label: 'Ses', options: ['Stereo', 'Dört Sesli (2 ön, 2 arka)', '5.1 Surround', '7.1 Surround', 'Devre dışı'] })}
          ${renderOptionSelector({ key: 'hostPlayAudio', label: 'Bilgisayar Hoparlörü', options: ['Varsayılan', 'Her zaman'] })}
          ${renderOptionSelector({
            key: 'microphone', label: 'Mikrofon',
            options: caps.mic ? ['Devre dışı', 'Etkin'] : ['Mevcut değil'],
            disabled: !caps.mic,
          })}
          ${renderOptionSelector({ key: 'audioBuffer', label: 'Ses Arabellek Boyutu', options: ['Otomatik (20 ms)', '10 ms', '20 ms', '30 ms', '40 ms'] })}
          ${renderOptionSelector({ key: 'uncompressedAudio', label: 'Sıkıştırılmamış Ses', options: ['Devre dışı', 'Etkin'] })}
        </div>
        <p class="qss-desc">Otomatik (20 ms) arabellek donma durumunda 80 ms'ye yükselip normale döner. Sıkıştırılmamış ses daha fazla bant genişliği kullanır.</p>`;
      wireSelectors(bodyEl);
      (focusKey ? bodyEl.querySelector(`[data-opt-key="${focusKey}"]`) : bodyEl.querySelector('.qss-selector'))?.focus();
      return;
    }

    // Ekstra Resmi Ekranlar: Ağ Testi / Destek / Bağlanılıyor / VirtualHere
    if (scr === 'network-test') {
      setHeader('Ağ Test Ediliyor', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <div class="qss-pair-art">
            ${iconImg('devices', 'qss-pair-dev')}
            ${iconImg('connecting', 'qss-pair-gif')}
            ${iconImg('computer', 'qss-pair-pc')}
          </div>
          <div class="qss-net-box" id="qssNetLive">Ağ Test Ediliyor...</div>
          <div class="qss-bottom-row">
            <button type="button" class="qss-btn" id="qssNetDone">TAMAM</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssNetDone')?.addEventListener('click', goBack);
      bridgeApi?.runNetworkProbe?.().then((res) => {
        const box = bodyEl.querySelector('#qssNetLive');
        if (!box) return;
        setHeader('Ağ Testi Tamamlandı', { showBack: true, showHelp: false });
        box.innerHTML = `<strong>Harika!</strong><br/>Yayın bant genişliği testi ${esc(res.mbps || 50)} Mb/sn'ye kadar başarılı oldu.<br/>(%${esc(res.lossPct ?? '0.0')} kare kaybı, ${esc(res.rttMs ?? 12)} ms ağ farkı)`;
      }).catch(() => {
        const box = bodyEl.querySelector('#qssNetLive');
        if (box) box.innerHTML = `<strong>Ağ Testi Başarısız Oldu</strong><br/>Bilgisayar veya sinyalleşme bağlantısını kontrol edin.`;
      });
      return;
    }

    if (scr === 'connecting') {
      setHeader('Bağlanılıyor...', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          <div class="qss-pair-art">
            ${iconImg('devices', 'qss-pair-dev')}
            ${iconImg('connecting', 'qss-pair-gif')}
            ${iconImg('computer', 'qss-pair-pc')}
          </div>
          <p class="qss-desc" style="text-align:center;">Uzak bilgisayara bağlanılıyor...</p>
          <div class="qss-bottom-row">
            <button type="button" class="qss-btn" id="qssConnCancel">İptal Et</button>
          </div>
        </div>`;
      bodyEl.querySelector('#qssConnCancel')?.addEventListener('click', () => {
        bridgeApi?.disconnect?.();
        navigate('home');
      });
      return;
    }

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
            <p class="qss-desc">Steam Link sürümü: 1.4.5.326</p>
            <p class="qss-desc">Aygıtınızdaki sorunları giderin ve diğer Steam Link kullanıcılarıyla iletişime geçin: https://support.steampowered.com/steamlink</p>
            ${qr ? `<img class="qss-support-qr" src="${qr}" alt="Destek QR Kodu" />` : ''}
          </div>
        </div>`;
      bodyEl.querySelector('#qssSupWifi')?.addEventListener('click', () => {
        bodyEl.querySelector('.qss-desc:nth-of-type(2)').textContent = "Ağınız için en iyi tecrübe adına kablolu bağlantı veya 5 GHz Wi-Fi kullanın ve modeme yakın olun.";
      });
      bodyEl.querySelector('#qssSupTroubleshoot')?.addEventListener('click', () => {
        bodyEl.querySelector('.qss-desc:nth-of-type(2)').textContent = "Steam istemcisinin açık, giriş yapılmış ve Remote Play ayarının etkin olduğundan emin olun.";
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

    if (scr === 'virtualhere') {
      setHeader('VirtualHere Ayarları', { showBack: true, showHelp: false });
      bodyEl.innerHTML = `
        <div class="qss-center-col">
          ${iconImg('virtualHere', 'qss-tile-icon')}
          <p class="qss-desc" style="text-align:center;">Takılı bir USB aygıtı yok.</p>
          <p class="qss-desc" style="text-align:center;">Yarış direksiyonları ve kumanda kolları gibi USB cihazları, Steam Mağazasından satın alabileceğiniz VirtualHere kullanarak uzak bilgisayarla paylaşabilirsiniz.</p>
        </div>`;
      return;
    }
  }

  // Tüm alt ekranlar için tam oyun kolu (D-Pad / Sol Analog / A / B) navigasyonu
  let lastNavAt = 0;
  let prevA = false;
  let prevB = false;
  function pollScreenGamepad() {
    if (!hostEl.hidden && navigator.getGamepads) {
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
    if (!hostEl.hidden && e.key === 'Escape') {
      e.preventDefault();
      goBack();
    }
  });

  applyHomeTurkishStrings();

  return {
    navigate,
    goBack,
    refresh: () => {
      applyHomeTurkishStrings();
      if (!hostEl.hidden) renderCurrent();
    },
    getPrefs: () => prefs,
    syncHomeStatusIcons: applyHomeTurkishStrings,
  };
}
