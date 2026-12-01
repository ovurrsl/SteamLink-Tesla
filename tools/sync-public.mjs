#!/usr/bin/env node
// Deterministik olarak web/ -> server/public/ senkronizasyonu yapar ve SHA-256 bütünlüğünü doğrular.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_EXCLUDES = [
  'api/signal.php',
  'vendor-steamlink',
  '.DS_Store',
  'Thumbs.db',
];

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

export function isExcludedRel(relPosix, excludes = DEFAULT_EXCLUDES) {
  const clean = relPosix.replace(/^\/+/, '');
  for (const rule of excludes) {
    const norm = rule.replace(/^\/+/, '').replace(/\/+$/, '');
    if (clean === norm || clean.startsWith(`${norm}/`)) return true;
  }
  return false;
}

export function listRelativeFiles(rootDir, excludes = DEFAULT_EXCLUDES) {
  if (!fs.existsSync(rootDir)) return [];
  const out = [];
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = toPosix(path.relative(rootDir, full));
      if (isExcludedRel(rel, excludes)) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(rel);
    }
  };
  walk(rootDir);
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function computePublicParity({
  srcDir = path.join(REPO_ROOT, 'web'),
  destDir = path.join(REPO_ROOT, 'server', 'public'),
  excludes = DEFAULT_EXCLUDES,
} = {}) {
  const srcFiles = listRelativeFiles(srcDir, excludes);
  const destFiles = listRelativeFiles(destDir, excludes);
  const srcSet = new Set(srcFiles);
  const destSet = new Set(destFiles);

  const hashes = {};
  const matched = [];
  const missingInDest = [];
  const extraInDest = [];
  const mismatched = [];

  for (const rel of srcFiles) {
    const srcHash = sha256File(path.join(srcDir, rel));
    hashes[rel] = srcHash;
    if (!destSet.has(rel)) {
      missingInDest.push(rel);
      continue;
    }
    const destHash = sha256File(path.join(destDir, rel));
    if (srcHash === destHash) {
      matched.push(rel);
    } else {
      mismatched.push({ file: rel, srcHash, destHash });
    }
  }

  for (const rel of destFiles) {
    if (!srcSet.has(rel)) {
      extraInDest.push(rel);
    }
  }

  const ok = missingInDest.length === 0 && extraInDest.length === 0 && mismatched.length === 0;
  return {
    ok,
    srcDir,
    destDir,
    totalSource: srcFiles.length,
    totalDest: destFiles.length,
    matched,
    missingInDest,
    extraInDest,
    mismatched,
    hashes,
  };
}

function pruneEmptyDirs(dir, rootDir, excludes) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    const rel = toPosix(path.relative(rootDir, full));
    if (isExcludedRel(rel, excludes)) continue;
    pruneEmptyDirs(full, rootDir, excludes);
    if (fs.readdirSync(full).length === 0) {
      fs.rmdirSync(full);
    }
  }
}

export function syncPublic({
  srcDir = path.join(REPO_ROOT, 'web'),
  destDir = path.join(REPO_ROOT, 'server', 'public'),
  check = false,
  excludes = DEFAULT_EXCLUDES,
} = {}) {
  const copied = [];
  const removed = [];

  if (!check) {
    fs.mkdirSync(destDir, { recursive: true });
    const pre = computePublicParity({ srcDir, destDir, excludes });

    for (const rel of pre.missingInDest) {
      const target = path.join(destDir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(srcDir, rel), target);
      copied.push(rel);
    }
    for (const item of pre.mismatched) {
      const target = path.join(destDir, item.file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(srcDir, item.file), target);
      copied.push(item.file);
    }
    for (const rel of pre.extraInDest) {
      fs.rmSync(path.join(destDir, rel), { force: true });
      removed.push(rel);
    }
    pruneEmptyDirs(destDir, destDir, excludes);
  }

  const parity = computePublicParity({ srcDir, destDir, excludes });
  return {
    ...parity,
    check,
    copied: copied.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    removed: removed.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  };
}

function parseArgs(argv) {
  const opts = {
    check: false,
    json: false,
    srcDir: path.join(REPO_ROOT, 'web'),
    destDir: path.join(REPO_ROOT, 'server', 'public'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check' || arg === '--verify') opts.check = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--src') opts.srcDir = path.resolve(argv[++i]);
    else if (arg === '--dest') opts.destDir = path.resolve(argv[++i]);
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const opts = parseArgs(process.argv.slice(2));
  const report = syncPublic(opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const mode = opts.check ? 'VERIFY' : 'SYNC';
    console.log(`[sync-public:${mode}] ${report.matched.length}/${report.totalSource} SHA-256 eşleşti` +
      (report.copied.length ? `, ${report.copied.length} kopyalandı` : '') +
      (report.removed.length ? `, ${report.removed.length} silindi` : ''));
    if (report.missingInDest.length) {
      console.error('Eksik dosyalar:', report.missingInDest.join(', '));
    }
    if (report.extraInDest.length) {
      console.error('Fazla dosyalar:', report.extraInDest.join(', '));
    }
    if (report.mismatched.length) {
      console.error('SHA-256 uyuşmayanlar:', report.mismatched.map((m) => m.file).join(', '));
    }
  }
  process.exit(report.ok ? 0 : 1);
}
