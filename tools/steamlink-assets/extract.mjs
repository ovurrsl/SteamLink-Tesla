#!/usr/bin/env node
// Yerel çıkarım. Valve dosyaları yalnızca --out klasörüne yazılır; depoya eklenmez.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_URL = 'https://repo.steampowered.com/steamlink/latest/steamlink-1.4.5.326.tgz';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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
  return [...new Set(text.match(/#[0-9A-Fa-f]{6}\b/g) || [])].slice(0, 40);
}

function roleForName(name) {
  const n = name.toLowerCase();
  if (n.includes('panelmain')) return 'background';
  if (n.includes('controller') || n.includes('gamepad')) return 'controller';
  if (n.includes('wifi') || n.includes('network')) return 'wifi';
  if (n.includes('gear') || n.includes('settings')) return 'settings';
  if (n.includes('help') || n.includes('question')) return 'help';
  if (n.includes('monitor') || n.includes('computer') || n.includes('desktop')) return 'monitor';
  if (n.includes('check')) return 'check';
  if (n.includes('play')) return 'play';
  return null;
}

export function buildManifest({ pngs, svgs, names, colors }) {
  const roles = {};
  const images = pngs.map((png, index) => {
    const named = names.find((name) => name.endsWith(`${png.width}x${png.height}.png`));
    const file = named
      ? `images/${path.basename(named.replace(/[^A-Za-z0-9._-]/g, ''))}`
      : `images/png-${index}-${png.width}x${png.height}.png`;
    const role = named ? roleForName(named) : (png.width >= 960 ? 'background' : null);
    if (role === 'background' && !roles.background) roles.background = file;
    return { file, width: png.width, height: png.height, role, sourceName: named || null };
  });
  const icons = svgs.map((svg, index) => {
    const file = `icons/svg-${String(index).padStart(3, '0')}.svg`;
    return { file, bytes: Buffer.byteLength(svg), role: null };
  });
  return {
    generatedAt: new Date().toISOString(),
    note: 'Yerel çıkarım. Bu klasör git tarafından yok sayılır.',
    counts: { png: pngs.length, svg: svgs.length, names: names.length },
    resourceNames: names,
    colors,
    roles,
    images,
    icons,
    fonts: [],
    fontNote: 'Motiva Sans bu Linux paketinde ayrı dosya olarak yok. Noto yazı tipleri Valve CDN adresinde durur; buraya kopyalanmaz.',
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

export function extractTree(rootDir, outDir) {
  const files = walkFiles(rootDir);
  const pngs = [];
  const svgs = [];
  const names = [];
  const colors = new Set();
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
    }
  }
  const manifest = buildManifest({ pngs, svgs, names, colors: [...colors] });
  fs.mkdirSync(path.join(outDir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });
  pngs.forEach((png, index) => {
    const rel = manifest.images[index].file;
    fs.writeFileSync(path.join(outDir, rel), png.bytes);
  });
  svgs.forEach((svg, index) => {
    fs.writeFileSync(path.join(outDir, manifest.icons[index].file), svg);
  });
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

function download(url, dest) {
  const result = spawnSync('curl', ['-fsSL', '-o', dest, url], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`İndirme başarısız: ${url}`);
}

function unpack(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (archive.endsWith('.zip') || archive.endsWith('.apk')) {
    const result = spawnSync('unzip', ['-q', '-o', archive, '-d', dest], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('APK/zip açılamadı');
    return;
  }
  const result = spawnSync('tar', ['-xzf', archive, '-C', dest], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Arşiv açılamadı');
}

function parseArgs(argv) {
  const opts = { url: DEFAULT_URL, file: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url') opts.url = argv[++i];
    else if (arg === '--file' || arg === '--apk') opts.file = argv[++i];
    else if (arg === '--out') opts.out = argv[++i];
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const here = path.dirname(fileURLToPath(import.meta.url));
  const out = path.resolve(opts.out || path.join(here, '../../web/vendor-steamlink'));
  const tmp = fs.mkdtempSync(path.join(path.dirname(out), '.steamlink-extract-'));
  try {
    let archive = opts.file ? path.resolve(opts.file) : path.join(tmp, 'steamlink.tgz');
    if (!opts.file) download(opts.url, archive);
    const unpacked = path.join(tmp, 'unpacked');
    unpack(archive, unpacked);
    const manifest = extractTree(unpacked, out);
    console.log(`Çıkarıldı: ${out}`);
    console.log(`PNG ${manifest.counts.png}, SVG ${manifest.counts.svg}, ad ${manifest.counts.names}`);
    console.log(manifest.fontNote);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
