#!/usr/bin/env node
// Yerel çıkarım. Valve dosyaları yalnızca --out / --copy-to klasörlerine yazılır; depoya eklenmez.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_URL,
  extractPngs,
  extractSvgs,
  extractResourceNames,
  extractColors,
  extractQtResources,
  parseQssMetrics,
  buildManifest,
  extractTree,
  ensureNotoFonts,
  ensureVendorAssets,
  unpackArchiveToDir,
  copyDirRecursive,
} from '../../server/steamlink-vendor.mjs';

export {
  DEFAULT_URL,
  extractPngs,
  extractSvgs,
  extractResourceNames,
  extractColors,
  extractQtResources,
  parseQssMetrics,
  buildManifest,
  extractTree,
  ensureNotoFonts,
  ensureVendorAssets,
};

function parseArgs(argv) {
  const opts = { url: DEFAULT_URL, file: null, out: null, copyTo: null, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url') opts.url = argv[++i];
    else if (arg === '--file' || arg === '--apk') opts.file = argv[++i];
    else if (arg === '--out') opts.out = argv[++i];
    else if (arg === '--copy-to') opts.copyTo = argv[++i];
    else if (arg === '--force') opts.force = true;
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const here = path.dirname(fileURLToPath(import.meta.url));
  const out = path.resolve(opts.out || path.join(here, '../../web/vendor-steamlink'));
  const copyTo = opts.copyTo ? path.resolve(opts.copyTo) : null;

  let manifest;
  if (opts.file) {
    const tmp = fs.mkdtempSync(path.join(path.dirname(out), '.steamlink-extract-'));
    try {
      const unpacked = path.join(tmp, 'unpacked');
      unpackArchiveToDir(path.resolve(opts.file), unpacked);
      fs.mkdirSync(out, { recursive: true });
      const fonts = await ensureNotoFonts(out, { allowDownload: true });
      manifest = extractTree(unpacked, out, fonts);
      if (copyTo) copyDirRecursive(out, copyTo);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  } else {
    manifest = await ensureVendorAssets({
      outDir: out,
      copyTo,
      url: opts.url,
      allowDownload: true,
      force: opts.force,
    });
  }

  console.log(`Çıkarıldı: ${out}${copyTo ? ` (+ ${copyTo})` : ''}`);
  console.log(
    `PNG ${manifest.counts.png}, SVG ${manifest.counts.svg}, QRC ${manifest.counts.qrc}, yazı tipi ${manifest.counts.fonts}, ad ${manifest.counts.names}`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
