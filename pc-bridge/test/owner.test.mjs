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
