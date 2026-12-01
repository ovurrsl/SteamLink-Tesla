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
  extractFromPackageFile,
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
  extractFromPackageFile,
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
    const resolvedFile = path.resolve(opts.file);
    fs.mkdirSync(out, { recursive: true });
    const fonts = await ensureNotoFonts(out, { allowDownload: true });
    if (fs.statSync(resolvedFile).isDirectory()) {
      manifest = extractTree(resolvedFile, out, fonts);
    } else {
      manifest = extractFromPackageFile(resolvedFile, out, fonts);
    }
    if (copyTo) copyDirRecursive(out, copyTo);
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
    `PNG ${manifest.counts.png}, SVG ${manifest.counts.svg}, QRC ${manifest.counts.qrc}, yazı tipi ${manifest.counts.fonts}, ad ${manifest.counts.names}` +
    (manifest.counts.zstdSkipped ? `, zstd atlanan ${manifest.counts.zstdSkipped}` : '')
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
