import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { randomBridgeToken, randomClaimCode, BRIDGE_TOKEN_RE, CLAIM_CODE_RE } from '../server/accounts.mjs';

export function loadOwnerIdentity(dir) {
  const secretPath = path.join(dir, '.owner-secret');
  const claimPath = path.join(dir, '.claim-code');
  let bridgeToken = '';
  let claimCode = '';
  try { bridgeToken = fs.readFileSync(secretPath, 'utf8').trim().toLowerCase(); } catch { bridgeToken = ''; }
  try { claimCode = fs.readFileSync(claimPath, 'utf8').trim().toUpperCase(); } catch { claimCode = ''; }
  if (!BRIDGE_TOKEN_RE.test(bridgeToken)) bridgeToken = randomBridgeToken();
  if (!CLAIM_CODE_RE.test(claimCode)) claimCode = randomClaimCode();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(secretPath, `${bridgeToken}\n`, { mode: 0o600 });
  fs.writeFileSync(claimPath, `${claimCode}\n`, { mode: 0o600 });
  return { bridgeToken, claimCode };
}

export function claimLink(serverUrl, claimCode) {
  const base = String(serverUrl || '').replace(/\/$/, '');
  return `${base}/?claim=${encodeURIComponent(claimCode)}`;
}

export function fingerprint(token) {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
}
