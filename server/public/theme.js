// Resmi Steam Link varlıkları (vendor-steamlink/manifest.json) varsa
// tüm ekranlara gerçek çıkarılmış SVG/PNG ikonları, Noto Sans yazı tipini ve QSS renk/ölçülerini uygular.

let cachedManifest = null;
const cachedBase = './vendor-steamlink/';
let fontsLoaded = false;

export function getVendorManifest() {
  return cachedManifest;
}

export function resolveVendorAsset(roleOrQrcPath) {
  if (!cachedManifest || !roleOrQrcPath) return '';
  if (roleOrQrcPath.startsWith('/')) {
    const rel = cachedManifest.resources?.[roleOrQrcPath];
    return rel ? `${cachedBase}${rel}` : '';
  }
  const rel = cachedManifest.roles?.[roleOrQrcPath];
  return typeof rel === 'string' && rel ? `${cachedBase}${rel}` : '';
}

function assetUrl(rel) {
  return rel ? `${cachedBase}${rel}` : '';
}

const NET_TRANSPORT_ICONS = {
  lte: `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="4" y="20" width="3.5" height="6" rx="1" fill="#fff"/><rect x="10" y="16" width="3.5" height="10" rx="1" fill="#fff"/><rect x="16" y="11" width="3.5" height="15" rx="1" fill="#fff"/><rect x="22" y="6" width="3.5" height="20" rx="1" fill="#fff" opacity="0.92"/><text x="4" y="10.5" fill="#fff" font-family="sans-serif" font-size="6.8" font-weight="700" letter-spacing="0.2">LTE</text></svg>')}`,
  ethernet: `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="5" y="6" width="22" height="18" rx="3" fill="none" stroke="#fff" stroke-width="2"/><path d="M10 11h12v7h-3v2h-6v-2h-3z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/><path d="M13 11v2M16 11v2M19 11v2" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>')}`,
};

function makeImg(src, cls, alt = '') {
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  if (cls) img.className = cls;
  img.draggable = false;
  return img;
}

function setIconSlot(el, src, cls = 'sl-extracted-icon', alt = '') {
  if (!el || !src) return null;
  const firstCls = cls.split(' ')[0];
  let img = el.querySelector(`:scope > img.${firstCls}`);
  if (!img) {
    el.innerHTML = '';
    img = makeImg(src, cls, alt);
    el.appendChild(img);
  } else if (img.getAttribute('src') !== src) {
    img.src = src;
  }
  return img;
}

function wireStatefulButton(btn, rolesMap, prefix, root) {
  if (!btn || !rolesMap?.[prefix]) return;
  const normal = assetUrl(rolesMap[prefix]);
  const hover = assetUrl(rolesMap[`${prefix}Hover`] || rolesMap[prefix]);
  const selected = assetUrl(rolesMap[`${prefix}Selected`] || rolesMap[prefix]);
  const pressed = assetUrl(rolesMap[`${prefix}Pressed`] || rolesMap[prefix]);

  for (const pre of [hover, selected, pressed]) {
    if (pre && pre !== normal) {
      const preloadImg = new Image();
      preloadImg.src = pre;
    }
  }

  btn.classList.add('sl-has-vendor-icon');
  const img = setIconSlot(btn, normal, 'sl-round-icon');
  if (!img || btn.dataset.slStateful === '1') return;
  btn.dataset.slStateful = '1';

  const update = (state) => {
    if (state === 'pressed') img.src = pressed;
    else if (state === 'hover') img.src = hover;
    else if (state === 'selected') img.src = selected;
    else img.src = normal;
  };
  btn.addEventListener('pointerenter', () => update('hover'));
  btn.addEventListener('pointerleave', () => update(root.activeElement === btn ? 'selected' : 'normal'));
  btn.addEventListener('pointerdown', () => update('pressed'));
  btn.addEventListener('pointerup', () => update('hover'));
  btn.addEventListener('focus', () => update('selected'));
  btn.addEventListener('blur', () => update('normal'));
}

async function loadNotoFonts(manifest, root) {
  if (fontsLoaded || !manifest?.fonts?.length || typeof FontFace === 'undefined') return;
  fontsLoaded = true;
  const loads = manifest.fonts.map(async (entry) => {
    try {
      const face = new FontFace(entry.family || 'Noto Sans', `url("${assetUrl(entry.file)}")`, {
        weight: String(entry.weight || 400),
        style: 'normal',
        display: 'swap',
      });
      const loaded = await face.load();
      root.fonts?.add(loaded);
    } catch {}
  });
  await Promise.all(loads);
  root.documentElement.style.setProperty('--sl-font', '"Noto Sans", "Motiva Sans", "Segoe UI", sans-serif');
}

function applyQssVariables(manifest, root) {
  const colors = manifest?.qss?.colors;
  if (!colors) return;
  const s = root.documentElement.style;
  if (colors.buttonBg) {
    s.setProperty('--sl-btn', colors.buttonBg);
    s.setProperty('--qss-btn', colors.buttonBg);
  }
  if (colors.buttonHover) {
    s.setProperty('--sl-btn-hover', colors.buttonHover);
    s.setProperty('--qss-btn-hover', colors.buttonHover);
  }
  if (colors.buttonSelected) {
    s.setProperty('--sl-btn-selected', colors.buttonSelected);
    s.setProperty('--qss-btn-selected', colors.buttonSelected);
  }
  if (colors.buttonPressed) {
    s.setProperty('--sl-btn-pressed', colors.buttonPressed);
    s.setProperty('--qss-btn-pressed', colors.buttonPressed);
  }
  if (colors.separator) s.setProperty('--qss-sep', colors.separator);
  if (colors.description) {
    s.setProperty('--sl-muted', colors.description);
    s.setProperty('--qss-desc', colors.description);
  }
  if (colors.statusText) {
    s.setProperty('--sl-status-muted', colors.statusText);
    s.setProperty('--qss-status-muted', colors.statusText);
  }
  if (colors.statusReady) {
    s.setProperty('--sl-ok', colors.statusReady);
    s.setProperty('--qss-ready', colors.statusReady);
  }
  if (colors.disabledRed) {
    s.setProperty('--sl-bad', colors.disabledRed);
    s.setProperty('--qss-error', colors.disabledRed);
  }
  if (colors.dialogBg) s.setProperty('--qss-dialog-bg', colors.dialogBg);
}

/**
 * Ana ekran durum satırlarını (PC, kontrolcü, ağ) ve tik/hata simgelerini günceller.
 */
export function syncVendorStatusRows({ hostOk, padOk, netOk, padKind = 'generic', netKind = null } = {}, root = document) {
  if (!cachedManifest) return;
  const roles = cachedManifest.roles || {};

  const hostBtn = root.getElementById('btnHostRow');
  if (hostBtn && roles.monitor) {
    let wrap = hostBtn.querySelector('.sl-status-icon-wrap');
    if (!wrap) {
      const oldIcon = hostBtn.querySelector('.sl-status-icon');
      wrap = document.createElement('span');
      wrap.className = 'sl-status-icon sl-status-icon-wrap';
      if (oldIcon) oldIcon.replaceWith(wrap);
      else hostBtn.prepend(wrap);
    }
    let mainImg = wrap.querySelector('img.sl-status-main');
    if (!mainImg) {
      mainImg = makeImg(assetUrl(roles.monitor), 'sl-status-main');
      wrap.appendChild(mainImg);
    }
    let badgeImg = wrap.querySelector('img.sl-status-steam-badge');
    if (roles.steamLogo) {
      if (!badgeImg) {
        badgeImg = makeImg(assetUrl(roles.steamLogo), 'sl-status-steam-badge');
        wrap.appendChild(badgeImg);
      }
      badgeImg.hidden = !hostOk;
    }
  }

  const padEl = root.querySelector('#btnPadRow .sl-status-icon');
  const padIcon = padKind === 'touch' && roles.devices
    ? roles.devices
    : (padKind === 'steam' && roles.steamControllerSimple ? roles.steamControllerSimple : roles.controller);
  if (padEl && padIcon) {
    if (padEl.tagName === 'IMG') {
      if (padEl.getAttribute('src') !== assetUrl(padIcon)) padEl.src = assetUrl(padIcon);
    } else {
      padEl.replaceWith(makeImg(assetUrl(padIcon), 'sl-status-icon'));
    }
  }

  const netBtn = root.getElementById('btnNetRow');
  const resolvedNetKind = netKind || netBtn?.dataset?.netKind || 'wifi';
  if (netBtn) netBtn.dataset.netKind = resolvedNetKind;
  const netEl = root.querySelector('#btnNetRow .sl-status-icon');
  const netIconSrc = (resolvedNetKind === 'lte' || resolvedNetKind === 'ethernet')
    ? NET_TRANSPORT_ICONS[resolvedNetKind]
    : (roles.wifi ? assetUrl(roles.wifi) : '');
  if (netEl && netIconSrc) {
    if (netEl.tagName === 'IMG') {
      if (netEl.getAttribute('src') !== netIconSrc) netEl.src = netIconSrc;
    } else {
      netEl.replaceWith(makeImg(netIconSrc, 'sl-status-icon'));
    }
  }

  const markDefs = [
    { id: 'rowHostMark', ok: hostOk, errRole: roles.videoDisabled || roles.error },
    { id: 'rowPadMark', ok: padOk, errRole: roles.inputDisabled || roles.error },
    { id: 'rowNetMark', ok: netOk, errRole: roles.close || roles.error },
  ];
  for (const def of markDefs) {
    if (def.ok === undefined) continue;
    const mark = root.getElementById(def.id);
    if (!mark) continue;
    const iconFile = def.ok ? roles.check : def.errRole;
    if (iconFile) {
      mark.classList.add('sl-mark-has-icon');
      setIconSlot(mark, assetUrl(iconFile), 'sl-mark-img');
    }
  }
}

/**
 * Kontrolcü türüne göre PS (Çarpı/Daire/Kare/Üçgen) veya Xbox (A/B/X/Y) SVG glyphlerini uygular.
 */
export function syncVendorControllerGlyphs(kind = 'generic', root = document) {
  if (!cachedManifest) return;
  const roles = cachedManifest.roles || {};
  const isPs = kind === 'dualsense' || kind === 'dualsense-edge' || kind === 'ds4' || kind === 'ps';
  const set = isPs ? (roles.chordPs || roles.chordXbox) : roles.chordXbox;
  if (!set) return;

  for (const key of ['a', 'b', 'x', 'y']) {
    const file = set[key];
    if (!file) continue;
    const url = assetUrl(file);
    root.querySelectorAll(`.hintbar .badge.${key}`).forEach((badge) => {
      badge.classList.add('badge-glyph');
      setIconSlot(badge, url, 'badge-glyph-img');
    });
    root.querySelectorAll(`.touch-controller .tc-face.tc-${key}`).forEach((btn) => {
      btn.classList.add('tc-face-glyph');
      setIconSlot(btn, url, 'tc-glyph-img');
    });
  }
  if (roles.guide) {
    const guideBtn = root.querySelector('.touch-controller .tc-guide');
    if (guideBtn) {
      guideBtn.classList.add('tc-face-glyph');
      setIconSlot(guideBtn, assetUrl(roles.guide), 'tc-glyph-img');
    }
  }
}

/**
 * Yayın içi ses kapat/aç ikonu (CControllerOverlay srp_controlleroverlay_audiotrack.svg / audio_disabled.svg).
 */
export function syncVendorMuteIcon(muted, root = document) {
  if (!cachedManifest) return;
  const roles = cachedManifest.roles || {};
  const touchIcons = roles.touchIcons || {};
  const btn = root.getElementById('btnMute');
  if (!btn) return;
  const file = muted ? roles.audioDisabled : (touchIcons.audio || roles.settingsAudio);
  if (!file) return;
  btn.classList.add('sl-has-vendor-icon');
  setIconSlot(btn, assetUrl(file), 'hud-icon-img');
}

/**
 * Yayın içi CControllerOverlay fare modu ve hız ikonlarını senkronize eder.
 */
export function syncVendorMouseUi(mouseEnabled, mouseSpeed = 1, root = document) {
  const btnMouse = root.getElementById('btnMouseMode');
  const btnSpeed = root.getElementById('btnMouseSpeed');
  if (btnMouse) {
    btnMouse.setAttribute('aria-pressed', String(Boolean(mouseEnabled)));
    if (cachedManifest) {
      const ti = cachedManifest.roles?.touchIcons || {};
      const file = mouseEnabled ? ti.mouse : (ti.mouseOff || ti.mouse);
      if (file) {
        btnMouse.classList.add('sl-has-vendor-icon');
        setIconSlot(btnMouse, assetUrl(file), 'hud-icon-img');
      }
    }
  }
  if (btnSpeed) {
    btnSpeed.hidden = !mouseEnabled;
    if (cachedManifest) {
      const ti = cachedManifest.roles?.touchIcons || {};
      const file = mouseSpeed >= 3 ? (ti.mouseSpeed3 || ti.mouseSpeed1) : ti.mouseSpeed1;
      if (file) {
        btnSpeed.classList.add('sl-has-vendor-icon');
        setIconSlot(btnSpeed, assetUrl(file), 'hud-icon-img');
      } else {
        btnSpeed.textContent = `${mouseSpeed}x`;
      }
    } else {
      btnSpeed.textContent = `${mouseSpeed}x`;
    }
  }
}

/**
 * topic-input içindeki Kontrolcü Arayüzü tercihine göre hızlı aksiyon düğmesini günceller.
 */
export function syncVendorOverlayQuick(prefMode = 'Varsayılan Buton', kind = 'generic', root = document) {
  const btn = root.getElementById('btnOverlayQuick');
  if (!btn) return;
  if (!prefMode || prefMode === 'Varsayılan Buton') {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  btn.dataset.overlayAction = prefMode;
  btn.title = prefMode;
  btn.setAttribute('aria-label', prefMode);
  if (!cachedManifest) {
    btn.textContent = prefMode === 'Geri Butonu' ? '↩' : (prefMode === 'Kılavuz Butonu' ? 'S' : 'Y');
    return;
  }
  const roles = cachedManifest.roles || {};
  const isPs = kind === 'dualsense' || kind === 'dualsense-edge' || kind === 'ds4';
  let file = roles.guide;
  if (prefMode === 'Geri Butonu') file = roles.back;
  else if (prefMode === 'Y Butonu') file = isPs ? (roles.chordPs?.y || roles.chordXbox?.y) : roles.chordXbox?.y;
  if (file) {
    btn.classList.add('sl-has-vendor-icon');
    setIconSlot(btn, assetUrl(file), 'hud-icon-img');
  }
}

function wireInStreamUi(roles, root) {
  const ti = roles.touchIcons || {};
  const btnPerf = root.getElementById('btnPerfHud');
  if (btnPerf && roles.wifi) {
    btnPerf.classList.add('sl-has-vendor-icon');
    setIconSlot(btnPerf, assetUrl(roles.wifi), 'hud-icon-img');
  }
  const btnTouch = root.getElementById('btnTouchToggle');
  if (btnTouch && roles.controller) {
    btnTouch.classList.add('sl-has-vendor-icon');
    setIconSlot(btnTouch, assetUrl(roles.controller), 'hud-icon-img');
  }
  const btnDisc = root.getElementById('btnDisconnect');
  if (btnDisc && (ti.power || roles.power || roles.close) && !btnDisc.querySelector('.hud-btn-icon')) {
    btnDisc.prepend(makeImg(assetUrl(ti.power || roles.power || roles.close), 'hud-btn-icon'));
  }
  const btnResume = root.getElementById('btnStreamResume');
  if (btnResume && roles.play && !btnResume.querySelector('.stream-menu-icon')) {
    btnResume.prepend(makeImg(assetUrl(roles.play), 'stream-menu-icon'));
  }
  const btnDiscMenu = root.getElementById('btnDisconnectMenu');
  if (btnDiscMenu && (ti.power || roles.power || roles.close) && !btnDiscMenu.querySelector('.stream-menu-icon')) {
    btnDiscMenu.prepend(makeImg(assetUrl(ti.power || roles.power || roles.close), 'stream-menu-icon'));
  }
  syncVendorMouseUi(false, 1, root);
}

export async function applyVendorTheme(root = document) {
  let manifest;
  try {
    const res = await fetch('./vendor-steamlink/manifest.json', { cache: 'default' });
    if (!res.ok) return false;
    manifest = await res.json();
  } catch {
    return false;
  }

  cachedManifest = manifest;
  const roles = manifest.roles || {};

  void loadNotoFonts(manifest, root);
  applyQssVariables(manifest, root);

  if (roles.background) {
    const bgUrl = `url("${assetUrl(roles.background)}")`;
    root.documentElement.style.setProperty('--sl-vendor-bg', bgUrl);
    const bg = root.querySelector('.sl-bg');
    if (bg) {
      bg.style.backgroundImage = bgUrl;
      bg.style.backgroundSize = 'cover';
      bg.style.backgroundPosition = 'center';
    }
  }

  wireStatefulButton(root.getElementById('btnSettings'), roles, 'settings', root);
  wireStatefulButton(root.getElementById('btnHelp'), roles, 'help', root);
  wireStatefulButton(root.getElementById('btnStreamMenu'), roles, 'settings', root);

  const playBadge = root.querySelector('#btnPlay .sl-play-badge');
  if (playBadge && roles.play) {
    playBadge.classList.add('sl-play-badge-themed');
    setIconSlot(playBadge, assetUrl(roles.play), 'sl-play-svg');
  }

  syncVendorStatusRows({}, root);
  wireInStreamUi(roles, root);

  const audioEl = root.getElementById('remoteAudio');
  syncVendorMuteIcon(Boolean(audioEl?.muted), root);
  syncVendorControllerGlyphs('generic', root);

  root.documentElement.dataset.vendorTheme = '1';
  return true;
}
