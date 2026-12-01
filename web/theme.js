// Resmi Steam Link varlıkları (vendor-steamlink/manifest.json) varsa
// tüm ekranlara gerçek çıkarılmış SVG/PNG ikonları, Noto Sans yazı tipini ve QSS renk/ölçülerini uygular.

let cachedManifest = null;
let cachedBase = './vendor-steamlink/';
let fontsLoaded = false;

export function getVendorManifest() {
  return cachedManifest;
}

function assetUrl(rel) {
  return rel ? `${cachedBase}${rel}` : '';
}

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
  let img = el.querySelector(`:scope > img.${cls.split(' ')[0]}`);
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
      });
      const loaded = await face.load();
      root.fonts?.add(loaded);
    } catch {}
  });
  await Promise.all(loads);
  root.documentElement.style.setProperty('--sl-font', '"Noto Sans", "Motiva Sans", "Roboto", sans-serif');
}

function applyQssVariables(manifest, root) {
  const colors = manifest?.qss?.colors;
  if (!colors) return;
  const s = root.documentElement.style;
  if (colors.buttonBg) s.setProperty('--sl-qss-btn', colors.buttonBg);
  if (colors.buttonHover) s.setProperty('--sl-qss-btn-hover', colors.buttonHover);
  if (colors.buttonSelected) s.setProperty('--sl-qss-btn-selected', colors.buttonSelected);
  if (colors.buttonPressed) s.setProperty('--sl-qss-btn-pressed', colors.buttonPressed);
  if (colors.separator) s.setProperty('--sl-qss-sep', colors.separator);
  if (colors.description) s.setProperty('--sl-muted', colors.description);
  if (colors.statusText) s.setProperty('--sl-status-muted', colors.statusText);
  if (colors.statusReady) s.setProperty('--sl-ok', colors.statusReady);
  if (colors.disabledRed) s.setProperty('--sl-bad', colors.disabledRed);
  if (colors.dialogBg) s.setProperty('--sl-dialog-bg', colors.dialogBg);
}

/**
 * Ev satırlarını (PC, kontrolcü, ağ) ve tik/hata simgelerini günceller.
 */
export function syncVendorStatusRows({ hostOk, padOk, netOk, padKind = 'generic' } = {}, root = document) {
  if (!cachedManifest) return;
  const roles = cachedManifest.roles || {};

  // Host satırı ikonu (+ Steam hazır ise küçük Steam logosu)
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

  // Kontrolcü satırı ikonu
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

  // Ağ satırı ikonu
  const netEl = root.querySelector('#btnNetRow .sl-status-icon');
  if (netEl && roles.wifi) {
    if (netEl.tagName === 'IMG') {
      if (netEl.getAttribute('src') !== assetUrl(roles.wifi)) netEl.src = assetUrl(roles.wifi);
    } else {
      netEl.replaceWith(makeImg(assetUrl(roles.wifi), 'sl-status-icon'));
    }
  }

  // Durum işaretleri (check = status_ready.svg, error = video_disabled / input_disabled / close)
  const markDefs = [
    { id: 'rowHostMark', ok: hostOk, errRole: roles.videoDisabled || roles.error, kind: 'host' },
    { id: 'rowPadMark', ok: padOk, errRole: roles.inputDisabled || roles.error, kind: 'pad' },
    { id: 'rowNetMark', ok: netOk, errRole: roles.close || roles.error, kind: 'net' },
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
 * Kontrolcü türüne göre PS (Cross/Circle/Square/Triangle) veya Xbox (A/B/X/Y) SVG glyphlerini uygular.
 */
export function syncVendorControllerGlyphs(kind = 'generic', root = document) {
  if (!cachedManifest) return;
  const roles = cachedManifest.roles || {};
  const isPs = kind === 'dualsense' || kind === 'ds4' || kind === 'ps';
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
 * Yayın içi ses kapat/aç ikonu.
 */
export function syncVendorMuteIcon(muted, root = document) {
  if (!cachedManifest) return;
  const roles = cachedManifest.roles || {};
  const btn = root.getElementById('btnMute');
  if (!btn) return;
  const file = muted ? roles.audioDisabled : roles.settingsAudio;
  if (!file) return;
  btn.classList.add('sl-has-vendor-icon');
  setIconSlot(btn, assetUrl(file), 'hud-icon-img');
}

/**
 * Bilgisayar Seç (#hostSelect) ve Ayarlar Bilgisayar sekmesindeki gerçek ikonları günceller.
 */
export function syncVendorHostLists(hosts, selectedHostId, root = document) {
  if (!cachedManifest) return;
  const roles = cachedManifest.roles || {};

  // Bilgisayar Seç katmanı
  root.querySelectorAll('#hostShelf .host-row').forEach((row) => {
    const hostId = row.dataset.id;
    const host = hosts.find((h) => h.hostId === hostId);
    const isSelected = hostId === selectedHostId;
    if (row.querySelector('.host-row-icon')) return;
    const nameText = row.textContent.trim();
    row.textContent = '';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'host-row-icon';
    if (roles.computer) iconWrap.appendChild(makeImg(assetUrl(roles.computer), 'host-row-pc-img'));
    if (host?.steamFound && roles.steamLogo) {
      iconWrap.appendChild(makeImg(assetUrl(roles.steamLogo), 'host-row-steam-img'));
    }

    const label = document.createElement('span');
    label.className = 'host-row-name';
    label.textContent = nameText;

    const radio = document.createElement('span');
    radio.className = 'host-row-radio';
    if (isSelected && roles.radioChecked) {
      radio.appendChild(makeImg(assetUrl(roles.radioChecked), 'host-row-radio-img'));
    }

    row.append(iconWrap, label, radio);
  });

  // Ayarlar -> Bilgisayar özet ikonu & host listesi
  const pcIconEl = root.getElementById('settingsPcIcon');
  const selected = hosts.find((h) => h.hostId === selectedHostId);
  if (pcIconEl && roles.computer) {
    pcIconEl.classList.add('sl-pc-icon-themed');
    setIconSlot(pcIconEl, assetUrl(roles.computer), 'settings-pc-img');
    if (selected?.steamFound && roles.steamLogo) {
      pcIconEl.appendChild(makeImg(assetUrl(roles.steamLogo), 'settings-pc-steam-img'));
    }
  }

  root.querySelectorAll('#settingsHostList .settings-host-item').forEach((btn) => {
    if (btn.querySelector('.settings-host-item-icon')) return;
    const hostId = btn.dataset.hostId;
    const host = hosts.find((h) => h.hostId === hostId);
    const ready = Boolean(host?.steamFound);
    if (roles.monitor) {
      const icon = makeImg(assetUrl(roles.monitor), 'settings-host-item-icon');
      btn.prepend(icon);
    }
    const badge = btn.querySelector('.settings-host-badge');
    const markFile = ready ? roles.check : (roles.videoDisabled || roles.error);
    if (badge && markFile) {
      const markImg = makeImg(assetUrl(markFile), 'settings-host-mark-img');
      badge.prepend(markImg);
    }
  });
}

function wirePairingDialog(roles, root) {
  const modal = root.getElementById('pinModal');
  if (!modal) return;
  modal.classList.add('sl-dialog-themed');

  // Bağlantı görseli (Cihaz -> connecting.gif / ok -> Bilgisayar)
  const surface = modal.querySelector('.modal-surface');
  if (surface && !surface.querySelector('.pin-visual-bridge') && roles.devices && roles.computer) {
    const bridge = document.createElement('div');
    bridge.className = 'pin-visual-bridge';
    bridge.setAttribute('aria-hidden', 'true');
    bridge.appendChild(makeImg(assetUrl(roles.devices), 'pin-bridge-dev'));
    if (roles.connecting) bridge.appendChild(makeImg(assetUrl(roles.connecting), 'pin-bridge-anim'));
    bridge.appendChild(makeImg(assetUrl(roles.computer), 'pin-bridge-pc'));
    const header = surface.querySelector('.modal-header');
    if (header) header.after(bridge);
  }

  // Kapat butonu (köşe X ikonu)
  const closeBtn = root.getElementById('btnClosePin');
  if (closeBtn && roles.close && !closeBtn.querySelector('.pin-close-icon')) {
    closeBtn.prepend(makeImg(assetUrl(roles.close), 'pin-close-icon'));
  }

  // 0-9 + Backspace gerçek SVG PIN tuş takımı
  const keypad = root.getElementById('pinKeypad');
  const pinInput = root.getElementById('pinInput');
  if (keypad && pinInput && roles.digits && !keypad.dataset.built) {
    keypad.dataset.built = '1';
    keypad.hidden = false;
    const order = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '<', '0'];
    for (const d of order) {
      const src = roles.digits[d];
      if (!src) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pin-key-btn';
      b.setAttribute('aria-label', d === '<' ? 'Sil' : `Rakam ${d}`);
      b.appendChild(makeImg(assetUrl(src), 'pin-key-img'));
      b.addEventListener('click', () => {
        if (d === '<') pinInput.value = pinInput.value.slice(0, -1);
        else if (pinInput.value.length < 4) pinInput.value += d;
        pinInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      keypad.appendChild(b);
    }
  }
}

function wireSettingsIcons(roles, root) {
  const brandBadge = root.querySelector('.settings-sidebar-head .brand-badge');
  if (brandBadge && roles.steamLogo) {
    setIconSlot(brandBadge, assetUrl(roles.steamLogo), 'sl-brand-img');
  }

  const tabIcons = {
    'tab-computer': roles.computer || roles.settingsSystem,
    'tab-stream': roles.settingsDisplay,
    'tab-audio': roles.settingsAudio,
    'tab-controller': roles.settingsController,
    'tab-network': roles.settingsNetwork,
  };
  for (const [id, file] of Object.entries(tabIcons)) {
    const tab = root.getElementById(id);
    if (!tab || !file) continue;
    const oldSvg = tab.querySelector('svg');
    if (oldSvg) oldSvg.replaceWith(makeImg(assetUrl(file), 'settings-tab-icon'));
  }

  const backBtn = root.getElementById('btnCloseSettings');
  if (backBtn && roles.back) {
    const oldSvg = backBtn.querySelector('svg');
    if (oldSvg) oldSvg.replaceWith(makeImg(assetUrl(roles.back), 'settings-back-icon'));
  }

  // Yayın sekmesi ön ayar kartlarına gerçek streaming_preset_*.svg ikonları
  const presetRow = root.getElementById('streamPresetRow');
  if (presetRow && !presetRow.dataset.built && (roles.presetDefault || roles.preset1080p || roles.preset4K)) {
    presetRow.dataset.built = '1';
    presetRow.hidden = false;
    const presets = [
      { key: 'fast', label: 'Hızlı (720p)', file: roles.presetDefault },
      { key: 'balanced', label: 'Dengeli (1080p)', file: roles.preset1080p },
      { key: 'beautiful', label: 'Güzel (Yüksek)', file: roles.preset4K || roles.preset1080p },
    ];
    for (const p of presets) {
      if (!p.file) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'preset-card-btn';
      card.dataset.preset = p.key;
      card.appendChild(makeImg(assetUrl(p.file), 'preset-card-img'));
      const txt = document.createElement('span');
      txt.textContent = p.label;
      card.appendChild(txt);
      if (roles.radioChecked) {
        card.appendChild(makeImg(assetUrl(roles.radioChecked), 'preset-card-active'));
      }
      card.addEventListener('click', () => {
        const sel = root.getElementById('selQuality');
        if (sel) {
          sel.value = p.key;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        presetRow.querySelectorAll('.preset-card-btn').forEach((n) => n.classList.toggle('active', n === card));
      });
      presetRow.appendChild(card);
    }
  }
}

function wireHelpView(roles, root) {
  const helpView = root.getElementById('helpView');
  if (!helpView) return;
  const stage = helpView.querySelector('.home-stage');
  if (stage && !stage.querySelector('.sl-help-visual') && (roles.supportQr || roles.steamLogo)) {
    const box = document.createElement('div');
    box.className = 'sl-help-visual';
    if (roles.supportQr) box.appendChild(makeImg(assetUrl(roles.supportQr), 'sl-help-qr'));
    else if (roles.steamLogo) box.appendChild(makeImg(assetUrl(roles.steamLogo), 'sl-help-qr'));
    stage.appendChild(box);
  }
}

function wireInStreamUi(roles, root) {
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
  if (btnDisc && (roles.power || roles.close) && !btnDisc.querySelector('.hud-btn-icon')) {
    btnDisc.prepend(makeImg(assetUrl(roles.power || roles.close), 'hud-btn-icon'));
  }
  const btnResume = root.getElementById('btnStreamResume');
  if (btnResume && roles.play && !btnResume.querySelector('.stream-menu-icon')) {
    btnResume.prepend(makeImg(assetUrl(roles.play), 'stream-menu-icon'));
  }
  const btnDiscMenu = root.getElementById('btnDisconnectMenu');
  if (btnDiscMenu && (roles.power || roles.close) && !btnDiscMenu.querySelector('.stream-menu-icon')) {
    btnDiscMenu.prepend(makeImg(assetUrl(roles.power || roles.close), 'stream-menu-icon'));
  }
}

export async function applyVendorTheme(root = document) {
  let manifest;
  try {
    const res = await fetch('./vendor-steamlink/manifest.json', { cache: 'no-store' });
    if (!res.ok) return false;
    manifest = await res.json();
  } catch {
    return false;
  }

  cachedManifest = manifest;
  const roles = manifest.roles || {};

  // 1) Noto Sans yazı tipini yükle + QSS renk/ölçü değişkenlerini uygula
  await loadNotoFonts(manifest, root);
  applyQssVariables(manifest, root);

  // 2) Resmi panelmain arka plan görselini (.sl-bg ve katmanlar) uygula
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

  // 3) Üst & gezinme yuvarlak butonları (Ayarlar, Yardım, Geri, Yayın İçi Menü)
  wireStatefulButton(root.getElementById('btnSettings'), roles, 'settings', root);
  wireStatefulButton(root.getElementById('btnHelp'), roles, 'help', root);
  wireStatefulButton(root.getElementById('btnCloseHosts'), roles, 'back', root);
  wireStatefulButton(root.getElementById('btnCloseHelp'), roles, 'back', root);
  wireStatefulButton(root.getElementById('btnStreamMenu'), roles, 'settings', root);

  // 4) Start Playing dairesi (play_button.svg)
  const playBadge = root.querySelector('#btnPlay .sl-play-badge');
  if (playBadge && roles.play) {
    playBadge.classList.add('sl-play-badge-themed');
    setIconSlot(playBadge, assetUrl(roles.play), 'sl-play-svg');
  }

  // 5) Ana ekran durum satırları, Eşleştirme, Ayarlar, Yardım, Yayın içi menü ve kontrolcü glyphleri
  syncVendorStatusRows({}, root);
  wirePairingDialog(roles, root);
  wireSettingsIcons(roles, root);
  wireHelpView(roles, root);
  wireInStreamUi(roles, root);

  const audioEl = root.getElementById('remoteAudio');
  const chkAudio = root.getElementById('chkAudioEnabled');
  syncVendorMuteIcon(Boolean(audioEl?.muted || (chkAudio && !chkAudio.checked)), root);
  syncVendorControllerGlyphs('generic', root);

  root.documentElement.dataset.vendorTheme = '1';
  return true;
}
