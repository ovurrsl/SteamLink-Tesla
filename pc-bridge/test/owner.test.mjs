import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadOwnerIdentity, claimLink } from '../owner.mjs';
import { extractPngs, buildManifest } from '../../tools/steamlink-assets/extract.mjs';

test('owner identity is stable and unguessable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-'));
  const first = loadOwnerIdentity(dir);
  const second = loadOwnerIdentity(dir);
  assert.equal(first.bridgeToken, second.bridgeToken);
  assert.equal(first.claimCode, second.claimCode);
  assert.match(first.bridgeToken, /^[a-f0-9]{64}$/);
  assert.match(first.claimCode, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(claimLink('https://ornek.test', first.claimCode), `https://ornek.test/?claim=${first.claimCode}`);
});

test('png carver and manifest do not require Valve bytes', () => {
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea4cce64e0000000049454e44ae426082',
    'hex',
  );
  const found = extractPngs(Buffer.concat([Buffer.from('pad'), png, Buffer.from('end')]));
  assert.equal(found.length, 1);
  assert.equal(found[0].width, 1);
  const manifest = buildManifest({ pngs: found, svgs: ['<svg></svg>'], names: [], colors: ['#1A9FFF'] });
  assert.equal(manifest.counts.png, 1);
  assert.equal(manifest.counts.svg, 1);
  assert.ok(manifest.colors.includes('#1A9FFF'));
});

test('buildManifest maps QRC UI roles, controller glyphs, digits, fonts, and QSS metrics', async () => {
  const { parseQssMetrics } = await import('../../server/steamlink-vendor.mjs');
  const qss = parseQssMetrics(`
    QLabel[type="MainPanelTitle"] { font-size: 80px; }
    QToolButton[type="MainPanelPlayButton"] { min-width: 315px; min-height: 210px; qproperty-iconSize: 120px 120px; }
  `);
  const qrcFiles = [
    { resourcePath: '/resources/panelmain_1920x1080.png', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/computer_simple.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/steam_logo.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/status_ready.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/icons/play_button.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/icons/settings_button.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/icons/help_button.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/icons/chord_a.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/icons/chord_a_PS4.svg', bytes: Buffer.alloc(1) },
    { resourcePath: '/resources/icons/digit_5.svg', bytes: Buffer.alloc(1) },
  ];
  const fonts = [{ family: 'Noto Sans', weight: 400, file: 'fonts/NotoSans-Regular.ttf' }];
  const manifest = buildManifest({ pngs: [], svgs: [], names: [], colors: ['#078DDB'], qrcFiles, fonts, qss });
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(manifest.roles.play, 'resources/icons/play_button.svg');
  assert.equal(manifest.roles.settings, 'resources/icons/settings_button.svg');
  assert.equal(manifest.roles.check, 'resources/status_ready.svg');
  assert.equal(manifest.roles.chordXbox.a, 'resources/icons/chord_a.svg');
  assert.equal(manifest.roles.chordPs.a, 'resources/icons/chord_a_PS4.svg');
  assert.equal(manifest.roles.digits['5'], 'resources/icons/digit_5.svg');
  assert.equal(manifest.fonts.length, 1);
  assert.equal(manifest.qss.rules.playMinWidth, '315px');
});
