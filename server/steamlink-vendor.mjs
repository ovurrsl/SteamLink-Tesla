// Saf Node.js Steam Link resmi varlık çıkarıcı ve yerel önbellekleyici.
// Valve dosyaları yalnızca .gitignore altındaki vendor-steamlink klasörlerine yazılır; depoya eklenmez.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

export const DEFAULT_URL = 'https://repo.steampowered.com/steamlink/latest/steamlink-1.4.5.326.tgz';
export const VENDOR_SCHEMA_VERSION = 2;

export const NOTO_FONT_SOURCES = [
  {
    weight: 400,
    file: 'fonts/NotoSans-Regular.ttf',
    url: 'https://raw.githubusercontent.com/googlefonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Regular.ttf',
    localCandidates: [
      '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
      '/usr/share/fonts/noto/NotoSans-Regular.ttf',
      'C:\\Windows\\Fonts\\NotoSans-Regular.ttf',
    ],
  },
  {
    weight: 500,
    file: 'fonts/NotoSans-Medium.ttf',
    url: 'https://raw.githubusercontent.com/googlefonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Medium.ttf',
    localCandidates: [
      '/usr/share/fonts/truetype/noto/NotoSans-Medium.ttf',
      '/usr/share/fonts/noto/NotoSans-Medium.ttf',
    ],
  },
  {
    weight: 700,
    file: 'fonts/NotoSans-Bold.ttf',
    url: 'https://raw.githubusercontent.com/googlefonts/noto-fonts/main/hinted/ttf/NotoSans/NotoSans-Bold.ttf',
    localCandidates: [
      '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
      '/usr/share/fonts/noto/NotoSans-Bold.ttf',
      'C:\\Windows\\Fonts\\NotoSans-Bold.ttf',
    ],
  },
];

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const VERSION_NAME_SIG = Buffer.from('000b00d8c8b400760065007200730069006f006e002e007400780074', 'hex'); // len=11, qHash=0x00d8c8b4, "version.txt"

export function extractPngs(buffer) {
  const pngs = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = buffer.indexOf(PNG_SIG, offset);
    if (start < 0) break;
    const end = buffer.indexOf(Buffer.from('IEND'), start);
    if (end < 0) break;
    const stop = Math.min(buffer.length, end + 8);
    const bytes = buffer.subarray(start, stop);
    const width = bytes.length > 24 ? bytes.readUInt32BE(16) : 0;
    const height = bytes.length > 24 ? bytes.readUInt32BE(20) : 0;
    if (width < 1 || height < 1 || width > 8192 || height > 8192) {
      offset = start + 8;
      continue;
    }
    if (stop - start > 12_000_000) {
      offset = start + 8;
      continue;
    }
    pngs.push({ width, height, bytes: Buffer.from(bytes) });
    offset = stop;
  }
  return pngs;
}

export function extractSvgs(buffer) {
  const text = buffer.toString('latin1');
  const svgs = [];
  const re = /<svg\b[\s\S]*?<\/svg>/gi;
  let match = re.exec(text);
  while (match) {
    const raw = match[0];
    if (raw.includes('<') && raw.length < 200_000) svgs.push(raw);
    match = re.exec(text);
  }
  return svgs;
}

export function extractResourceNames(buffer) {
  const text = buffer.toString('latin1');
  return [...new Set(text.match(/\/resources\/[A-Za-z0-9_./-]+\.(?:png|svg|gif|qss)/g) || [])];
}

export function extractColors(buffer) {
  const text = buffer.toString('latin1');
  return [...new Set(text.match(/#[0-9A-Fa-f]{6}\b/g) || [])].slice(0, 60);
}

/**
 * Qt binary içindeki gömülü qt_resource_struct / qt_resource_name / qt_resource_data
 * tablosunu dinamik olarak bulup tüm Qt kaynaklarını (zlib + zstd sıkıştırmalılar dahil) çıkarır.
 */
export function extractQtResources(buffer) {
  const nameStart = buffer.indexOf(VERSION_NAME_SIG);
  if (nameStart < 0) return [];

  let structStart = -1;
  for (let pad = 0; pad <= 16; pad += 2) {
    let p = nameStart - pad;
    while (p - 22 >= Math.max(0, nameStart - 120_000)) {
      p -= 22;
      if (
        buffer[p] === 0 && buffer[p + 1] === 0 && buffer[p + 2] === 0 && buffer[p + 3] === 0 &&
        buffer[p + 4] === 0 && buffer[p + 5] === 2
      ) {
        const cnt = buffer.readUInt32BE(p + 6);
        const first = buffer.readUInt32BE(p + 10);
        if (cnt >= 1 && cnt < 100 && first === 1 && p + 22 < nameStart - pad) {
          const f1Flags = buffer.readUInt16BE(p + 22 + 4);
          const f1DataOff = buffer.readUInt32BE(p + 22 + 10);
          if ((f1Flags & 2) === 0 && f1DataOff === 0) {
            structStart = p;
            break;
          }
        }
      }
    }
    if (structStart >= 0) break;
  }
  if (structStart < 0) return [];

  // qt_resource_name tablosunun sonunu bul
  let pName = nameStart;
  while (pName + 6 < buffer.length) {
    const len = buffer.readUInt16BE(pName);
    if (len === 0 || len > 160 || pName + 6 + len * 2 > buffer.length) break;
    pName += 6 + len * 2;
  }

  let dataStart = -1;
  for (let probe = pName; probe < Math.min(buffer.length - 12, pName + 32); probe++) {
    const len = buffer.readUInt32BE(probe);
    if (len > 0 && len < 64) {
      const sample = buffer.subarray(probe + 4, probe + 4 + len).toString('utf8');
      if (/^\d+\.\d+\.\d+/.test(sample)) {
        dataStart = probe;
        break;
      }
    }
  }
  if (dataStart < 0) return [];

  const readName = (off) => {
    const p = nameStart + off;
    const len = buffer.readUInt16BE(p);
    const slice = buffer.subarray(p + 6, p + 6 + len * 2);
    const swapped = Buffer.allocUnsafe(slice.length);
    for (let i = 0; i < slice.length; i += 2) {
      swapped[i] = slice[i + 1];
      swapped[i + 1] = slice[i];
    }
    return swapped.toString('utf16le');
  };

  const readEntry = (idx) => {
    const p = structStart + idx * 22;
    const nameOff = buffer.readUInt32BE(p);
    const flags = buffer.readUInt16BE(p + 4);
    if (flags & 2) {
      return {
        dir: true,
        name: idx > 0 ? readName(nameOff) : '',
        flags,
        cnt: buffer.readUInt32BE(p + 6),
        first: buffer.readUInt32BE(p + 10),
      };
    }
    return {
      dir: false,
      name: readName(nameOff),
      flags,
      dataOff: buffer.readUInt32BE(p + 10),
    };
  };

  const out = [];
  const walk = (idx, prefix) => {
    const e = readEntry(idx);
    if (e.dir) {
      const cur = prefix + (e.name ? `/${e.name}` : '');
      for (let i = 0; i < e.cnt; i++) walk(e.first + i, cur);
      return;
    }
    const resourcePath = `${prefix}/${e.name}`;
    if (resourcePath.startsWith('/translations')) return;
    const p = dataStart + e.dataOff;
    if (p + 4 > buffer.length) return;
    const size = buffer.readUInt32BE(p);
    if (p + 4 + size > buffer.length) return;
    let raw = buffer.subarray(p + 4, p + 4 + size);
    try {
      if ((e.flags & 4) && typeof zlib.zstdDecompressSync === 'function') {
        raw = zlib.zstdDecompressSync(raw);
      } else if (e.flags & 1) {
        raw = zlib.inflateSync(raw.subarray(4));
      }
    } catch {
      return;
    }
    out.push({ resourcePath, bytes: Buffer.from(raw), flags: e.flags });
  };

  walk(0, '');
  return out;
}

export function parseQssMetrics(qssText) {
  if (!qssText) return null;
  const pick = (selector, prop) => {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`${esc}\\s*\\{([\\s\\S]*?)\\}`, 'm');
    const block = qssText.match(re)?.[1] || '';
    const m = block.match(new RegExp(`${prop}:\\s*([^;\\n]+)`, 'm'));
    return m ? m[1].trim() : null;
  };
  return {
    fontFamilyFallback: ['Noto Sans', 'Motiva Sans', 'Roboto', 'sans-serif'],
    colors: {
      buttonBg: 'rgba(7, 141, 219, 0.5)',
      buttonSelected: '#0099E6',
      buttonHover: '#1AB2FF',
      buttonPressed: '#33AAFF',
      separator: 'rgba(80, 160, 179, 0.5)',
      description: '#bbc5cd',
      statusText: '#9dacb8',
      statusReady: '#59BF40',
      disabledRed: '#E02728',
      dialogBg: '#1E2834',
      dialogAccentStart: '#0056D6',
      dialogAccentEnd: '#1A9FFF',
      inputBg: '#dadbdb',
      inputErrorBg: '#FF2C2C',
      sliderSub: '#dadbdb',
      sliderAdd: '#163f56',
    },
    rules: {
      mainTitleFontSize: pick('QLabel[type="MainPanelTitle"]', 'font-size') || '80px',
      panelTitleFontSize: pick('QLabel[type="PanelTitle"]', 'font-size') || '50px',
      playMinWidth: pick('QToolButton[type="MainPanelPlayButton"]', 'min-width') || '315px',
      playMinHeight: pick('QToolButton[type="MainPanelPlayButton"]', 'min-height') || '210px',
      playIconSize: pick('QToolButton[type="MainPanelPlayButton"]', 'qproperty-iconSize') || '120px 120px',
      mainRoundSize: pick('QPushButton[type="MainPanelSettingsButton"]', 'min-width') || '96px',
      subRoundSize: pick('QPushButton[type="PanelBackButton"]', 'min-width') || '64px',
      readyIconSize: pick('CImageLabel[type="MainPanelStatusReady"]', 'qproperty-iconSize') || '48px 48px',
      computerCardWidth: pick('QToolButton[type="ComputerWidget"]', 'min-width') || '355px',
      computerCardHeight: pick('QToolButton[type="ComputerWidget"]', 'min-height') || '246px',
      dialogMinWidth: pick('CDialogContent[type="PanelDialog"]', 'min-width') || '640px',
      topicButtonHeight: pick('QPushButton[type="StreamingSettingsTopicButton"]', 'min-height') || '80px',
    },
  };
}

function roleForName(name) {
  const n = name.toLowerCase();
  if (n.includes('panelmain')) return 'background';
  if (n.includes('controller') || n.includes('gamepad')) return 'controller';
  if (n.includes('wifi') || n.includes('network')) return 'wifi';
  if (n.includes('gear') || n.includes('settings')) return 'settings';
  if (n.includes('help') || n.includes('question')) return 'help';
  if (n.includes('monitor') || n.includes('computer') || n.includes('desktop')) return 'monitor';
  if (n.includes('check') || n.includes('status_ready')) return 'check';
  if (n.includes('play')) return 'play';
  return null;
}

export function buildManifest({ pngs = [], svgs = [], names = [], colors = [], qrcFiles = [], fonts = [], qss = null }) {
  const roles = {};
  const qrcMap = {};
  for (const q of qrcFiles) {
    const rel = q.resourcePath.replace(/^\/+/, '');
    qrcMap[q.resourcePath] = rel;
  }

  const images = pngs.map((png, index) => {
    const named = names.find((name) => name.endsWith(`${png.width}x${png.height}.png`));
    const file = named
      ? `images/${path.basename(named.replace(/[^A-Za-z0-9._-]/g, ''))}`
      : `images/png-${index}-${png.width}x${png.height}.png`;
    const role = named ? roleForName(named) : (png.width >= 960 ? 'background' : null);
    if (role === 'background' && !roles.background) roles.background = file;
    return { file, width: png.width, height: png.height, role, sourceName: named || null };
  });

  const touchIcons = {};
  const icons = svgs.map((svg, index) => {
    const file = `icons/svg-${String(index).padStart(3, '0')}.svg`;
    const docMatch = svg.match(/sodipodi:docname="([^"]+)"/);
    const docname = docMatch ? docMatch[1] : null;
    if (docname === 'link_touch_iconpower.svg' && !touchIcons.power) touchIcons.power = file;
    if (docname === 'srp_controlleroverlay_audiotrack.svg' && !touchIcons.audio) touchIcons.audio = file;
    if (docname === 'srp_controlleroverlay_iconmovemouse_default.svg' && !touchIcons.mouse) touchIcons.mouse = file;
    return { file, bytes: Buffer.byteLength(svg), role: null, docname };
  });

  // Gerçek QRC kaynak adları varsa rolleri bunlara bağla (eksiksiz harita)
  const q = (resPath) => qrcMap[resPath] || null;
  if (q('/resources/panelmain_1920x1080.png')) roles.background = q('/resources/panelmain_1920x1080.png');
  else if (q('/resources/panelmain_1280x720.png')) roles.background = q('/resources/panelmain_1280x720.png');

  const backgrounds = {};
  for (const dim of ['960x640', '1136x640', '1280x720', '1920x1080', '2048x1536']) {
    const f = q(`/resources/panelmain_${dim}.png`);
    if (f) backgrounds[dim] = f;
  }

  const mappedRoles = {
    ...roles,
    backgrounds,
    monitor: q('/resources/computer_simple.svg') || roles.monitor || null,
    computer: q('/resources/computer_icon.svg') || q('/resources/computer_simple.svg') || null,
    steamLogo: q('/resources/steam_logo.svg'),
    controller: q('/resources/game_controller_simple.svg') || roles.controller || null,
    gameController: q('/resources/game_controller.svg'),
    steamControllerSimple: q('/resources/steam_controller_simple.svg'),
    steamController: q('/resources/steam_controller.svg'),
    devices: q('/resources/devices_icon.svg'),
    tv: q('/resources/tv_icon.svg'),
    headset: q('/resources/headset_icon.svg'),
    wifi: q('/resources/network_icon.svg') || roles.wifi || null,
    check: q('/resources/status_ready.svg') || q('/resources/UI/radio_button_checked.svg') || null,
    error: q('/resources/icons/video_disabled.svg'),
    videoDisabled: q('/resources/icons/video_disabled.svg'),
    audioDisabled: q('/resources/icons/audio_disabled.svg'),
    inputDisabled: q('/resources/icons/input_disabled.svg'),
    microphoneEnabled: q('/resources/icons/microphone_enabled.svg'),
    play: q('/resources/icons/play_button.svg'),
    settings: q('/resources/icons/settings_button.svg'),
    settingsHover: q('/resources/icons/settings_button_hover.svg'),
    settingsSelected: q('/resources/icons/settings_button_selected.svg'),
    settingsPressed: q('/resources/icons/settings_button_pressed.svg'),
    help: q('/resources/icons/help_button.svg'),
    helpHover: q('/resources/icons/help_button_hover.svg'),
    helpSelected: q('/resources/icons/help_button_selected.svg'),
    helpPressed: q('/resources/icons/help_button_pressed.svg'),
    back: q('/resources/icons/back_button.svg'),
    backHover: q('/resources/icons/back_button_hover.svg'),
    backSelected: q('/resources/icons/back_button_selected.svg'),
    backPressed: q('/resources/icons/back_button_pressed.svg'),
    close: q('/resources/icons/close_button.svg'),
    closeHover: q('/resources/icons/close_button_hover.svg'),
    closeSelected: q('/resources/icons/close_button_selected.svg'),
    closePressed: q('/resources/icons/close_button_pressed.svg'),
    next: q('/resources/icons/next_button.svg'),
    nextHover: q('/resources/icons/next_button_hover.svg'),
    nextSelected: q('/resources/icons/next_button_selected.svg'),
    nextPressed: q('/resources/icons/next_button_pressed.svg'),
    radioChecked: q('/resources/UI/radio_button_checked.svg'),
    dialogBackground: q('/resources/UI/dialog_background.svg'),
    arrowLeft: q('/resources/UI/arrow_left.svg'),
    arrowRight: q('/resources/UI/arrow_right.svg'),
    connecting: q('/resources/connecting.gif'),
    supportQr: q('/resources/support_url.png'),
    virtualHere: q('/resources/virtualhere.svg'),
    power: touchIcons.power || q('/resources/icons/close_button.svg'),
    settingsDisplay: q('/resources/icons/settings_display.svg'),
    settingsAudio: q('/resources/icons/settings_audio.svg'),
    settingsController: q('/resources/icons/settings_controller.svg'),
    settingsNetwork: q('/resources/icons/settings_network.svg'),
    settingsSystem: q('/resources/icons/settings_system.svg'),
    presetDefault: q('/resources/streaming_preset_default.svg'),
    preset1080p: q('/resources/streaming_preset_1080p.svg'),
    preset4K: q('/resources/streaming_preset_4K.svg'),
    guide: q('/resources/icons/controller_button.svg'),
    chordXbox: {
      a: q('/resources/icons/chord_a.svg'),
      b: q('/resources/icons/chord_b.svg'),
      x: q('/resources/icons/chord_x.svg'),
      y: q('/resources/icons/chord_y.svg'),
    },
    chordPs: {
      a: q('/resources/icons/chord_a_PS4.svg'),
      b: q('/resources/icons/chord_b_PS4.svg'),
      x: q('/resources/icons/chord_x_PS4.svg'),
      y: q('/resources/icons/chord_y_PS4.svg'),
    },
    digits: {
      '0': q('/resources/icons/digit_0.svg'),
      '1': q('/resources/icons/digit_1.svg'),
      '2': q('/resources/icons/digit_2.svg'),
      '3': q('/resources/icons/digit_3.svg'),
      '4': q('/resources/icons/digit_4.svg'),
      '5': q('/resources/icons/digit_5.svg'),
      '6': q('/resources/icons/digit_6.svg'),
      '7': q('/resources/icons/digit_7.svg'),
      '8': q('/resources/icons/digit_8.svg'),
      '9': q('/resources/icons/digit_9.svg'),
      '<': q('/resources/icons/key_backspace.svg'),
    },
    touchIcons,
  };

  const mergedNames = [...new Set([...names, ...Object.keys(qrcMap)])];

  return {
    schemaVersion: VENDOR_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    note: 'Yerel çıkarım. Bu klasör git tarafından yok sayılır.',
    counts: {
      png: pngs.length,
      svg: svgs.length,
      qrc: qrcFiles.length,
      names: mergedNames.length,
      fonts: fonts.length,
    },
    resourceNames: mergedNames,
    resources: qrcMap,
    colors,
    qss,
    roles: mappedRoles,
    images,
    icons,
    fonts,
  };
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

/**
 * Paketteki Noto Sans yazı tiplerini veya yerel/resmi Google Fonts kopyalarını outDir/fonts içine indirir.
 */
export async function ensureNotoFonts(outDir, { allowDownload = true } = {}) {
  const fontsDir = path.join(outDir, 'fonts');
  fs.mkdirSync(fontsDir, { recursive: true });
  const installed = [];

  for (const entry of NOTO_FONT_SOURCES) {
    const dest = path.join(outDir, entry.file);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 10_000) {
      installed.push({ family: 'Noto Sans', weight: entry.weight, file: entry.file });
      continue;
    }
    let copied = false;
    for (const candidate of entry.localCandidates) {
      if (fs.existsSync(candidate)) {
        fs.copyFileSync(candidate, dest);
        copied = true;
        break;
      }
    }
    if (!copied && allowDownload) {
      try {
        const res = await fetch(entry.url, { signal: AbortSignal.timeout(15_000) });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 10_000) {
            fs.writeFileSync(dest, buf);
            copied = true;
          }
        }
      } catch {}
    }
    if (copied) {
      installed.push({ family: 'Noto Sans', weight: entry.weight, file: entry.file });
    }
  }
  return installed;
}

export function writeExtractedToDir({ pngs, svgs, names, colors, qrcFiles = [], fonts = [], qss = null }, outDir) {
  const manifest = buildManifest({ pngs, svgs, names, colors, qrcFiles, fonts, qss });
  fs.mkdirSync(path.join(outDir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });

  pngs.forEach((png, index) => {
    const rel = manifest.images[index].file;
    fs.writeFileSync(path.join(outDir, rel), png.bytes);
  });
  svgs.forEach((svg, index) => {
    fs.writeFileSync(path.join(outDir, manifest.icons[index].file), svg);
  });
  for (const q of qrcFiles) {
    const rel = q.resourcePath.replace(/^\/+/, '');
    const target = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, q.bytes);
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function extractFromBinaryBuffer(buf, outDir, fonts = []) {
  const pngs = extractPngs(buf);
  const svgs = extractSvgs(buf);
  const names = extractResourceNames(buf);
  const colors = extractColors(buf);
  const qrcFiles = extractQtResources(buf);
  const qssItem = qrcFiles.find((q) => q.resourcePath === '/resources/shell.qss');
  const qss = qssItem ? parseQssMetrics(qssItem.bytes.toString('utf8')) : null;
  return writeExtractedToDir({ pngs, svgs, names, colors, qrcFiles, fonts, qss }, outDir);
}

export function extractTree(rootDir, outDir, fonts = []) {
  const files = walkFiles(rootDir);
  const pngs = [];
  const svgs = [];
  const names = [];
  const colors = new Set();
  const qrcFiles = [];
  let qss = null;

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    const buf = fs.readFileSync(file);
    if (ext === '.png') {
      const width = buf.length > 24 ? buf.readUInt32BE(16) : 0;
      const height = buf.length > 24 ? buf.readUInt32BE(20) : 0;
      pngs.push({ width, height, bytes: buf, sourceName: path.basename(file) });
    } else if (ext === '.svg') {
      svgs.push(buf.toString('utf8'));
    } else if (ext === '.apk' || ext === '.zip') {
      // caller unpacks archives before extractTree
    } else {
      pngs.push(...extractPngs(buf));
      svgs.push(...extractSvgs(buf));
      names.push(...extractResourceNames(buf));
      for (const color of extractColors(buf)) colors.add(color);
      const qrc = extractQtResources(buf);
      if (qrc.length) {
        qrcFiles.push(...qrc);
        const qssEntry = qrc.find((q) => q.resourcePath === '/resources/shell.qss');
        if (qssEntry && !qss) qss = parseQssMetrics(qssEntry.bytes.toString('utf8'));
      }
    }
  }
  return writeExtractedToDir({ pngs, svgs, names, colors: [...colors], qrcFiles, fonts, qss }, outDir);
}

/**
 * Saf JS POSIX TAR okuyucu (dış `tar` komutu gerektirmez, Hostinger/Windows dahil her yerde çalışır).
 */
export function findSteamLinkBinaryInTarGz(tgzBuffer) {
  const tar = zlib.gunzipSync(tgzBuffer);
  let offset = 0;
  let longName = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const fullName = longName || (prefix ? `${prefix}/${rawName}` : rawName);
    longName = null;
    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = sizeStr ? parseInt(sizeStr, 8) : 0;
    const typeFlag = String.fromCharCode(header[156] || 48);
    offset += 512;
    if (typeFlag === 'L') {
      longName = tar.subarray(offset, offset + size).toString('utf8').replace(/\0.*$/, '');
    } else if ((typeFlag === '0' || typeFlag === '\0') && /(?:^|\/)bin\/steamlink$/.test(fullName)) {
      return Buffer.from(tar.subarray(offset, offset + size));
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return null;
}

export function copyDirRecursive(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(destDir, entry.name);
    if (entry.isDirectory()) copyDirRecursive(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

export function unpackArchiveToDir(archivePath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  if (archivePath.endsWith('.zip') || archivePath.endsWith('.apk')) {
    const result = spawnSync('unzip', ['-q', '-o', archivePath, '-d', destDir], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('APK/zip açılamadı');
    return;
  }
  const result = spawnSync('tar', ['-xzf', archivePath, '-C', destDir], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Arşiv açılamadı');
}

let inFlightEnsure = null;

/**
 * outDir içinde geçerli V2 vendor-steamlink manifest'i yoksa Valve CDN'den bir kez indirip çıkarır.
 */
export async function ensureVendorAssets({
  outDir,
  copyTo = null,
  url = DEFAULT_URL,
  allowDownload = true,
  force = false,
} = {}) {
  if (!outDir) throw new Error('outDir gerekli');
  const manifestPath = path.join(outDir, 'manifest.json');

  if (!force && fs.existsSync(manifestPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const hasFonts = fs.existsSync(path.join(outDir, 'fonts', 'NotoSans-Regular.ttf'));
      if (existing.schemaVersion >= VENDOR_SCHEMA_VERSION && existing.roles?.play && hasFonts) {
        if (copyTo) copyDirRecursive(outDir, copyTo);
        return existing;
      }
    } catch {}
  }

  if (!allowDownload) return null;
  if (inFlightEnsure) return inFlightEnsure;

  inFlightEnsure = (async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`Valve CDN indirme hatası: HTTP ${res.status}`);
    const tgzBuf = Buffer.from(await res.arrayBuffer());
    const bin = findSteamLinkBinaryInTarGz(tgzBuf);
    if (!bin) throw new Error('Arşiv içinde bin/steamlink bulunamadı');
    fs.mkdirSync(outDir, { recursive: true });
    const fonts = await ensureNotoFonts(outDir, { allowDownload: true });
    const manifest = extractFromBinaryBuffer(bin, outDir, fonts);
    if (copyTo) copyDirRecursive(outDir, copyTo);
    return manifest;
  })();

  try {
    return await inFlightEnsure;
  } finally {
    inFlightEnsure = null;
  }
}
