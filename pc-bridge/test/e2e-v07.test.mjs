import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { RTCIceCandidate, RTCPeerConnection, useH264, useOPUS } from 'werift';

process.env.STEAMLINK_NO_AUTO_LISTEN = '1';
const { createServer: createRelayServer } = await import('../../server/index.mjs');

import { createBridgeSession } from '../bridge.mjs';
import { discoverLocalSteam } from '../steam/discovery.mjs';
import {
  encodeGamepadPayload,
  normalizeGamepad,
} from '../../web/gamepad-map.js';
import { computeDualSenseCrc32 } from '../../web/dualsense-hid.js';
import {
  computeSessionAuthToken,
  createDeviceToken,
  decryptControlPayload,
  encryptControlPayload,
  symmetricEncrypt,
} from '../steam/crypto.mjs';
import {
  CAuthenticationRequestMsg,
  CAuthenticationResponseMsg,
  CHIDMessageFromRemote,
  CHIDMessageToRemote,
  CKeepAliveMsg,
  CMsgRemoteClientBroadcastStatus,
  CMsgRemoteDeviceAuthorizationConfirmed,
  CMsgRemoteDeviceAuthorizationRequest,
  CMsgRemoteDeviceAuthorizationResponse,
  CMsgRemoteDeviceStreamingRequest,
  CMsgRemoteDeviceStreamingResponse,
  CNegotiationInitMsg,
  CNegotiationSetConfigMsg,
  CRemoteHIDMsg,
  CServerHandshakeMsg,
  CStartAudioDataMsg,
  CStartVideoDataMsg,
  ERemoteClientBroadcastMsg,
  ERemoteClientService,
  ERemoteDeviceAuthorizationResult,
  ERemoteDeviceStreamingResult,
  EStreamAudioCodec,
  EStreamChannel,
  EStreamControlMessage,
  EStreamTransport,
  EStreamVersion,
  EStreamVideoCodec,
  decodeBroadcastPacket,
  decodeMessage,
  encodeBroadcastPacket,
  encodeMessage,
} from '../steam/proto.mjs';
import {
  PacketType,
  parseSessionPacket,
  serializeSessionPacket,
} from '../steam/session.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const TESLA_AND_DESKTOP_VIEWPORTS = [
  { name: 'tesla-landscape', width: 1254, height: 784, dpr: 1.53 },
  { name: 'tesla-split', width: 773, height: 601, dpr: 1.53 },
  { name: 'tesla-mcu3', width: 1920, height: 1200, dpr: 1 },
  { name: 'desktop-ref', width: 1280, height: 720, dpr: 1 },
];

const PRIMARY_ROUTES = [
  { route: 'home', label: 'CPanelMain (Ana Ekran)' },
  { route: 'logo', label: 'CPanelLogo (Açılış)' },
  { route: 'welcome', label: 'CPanelWelcome (Hoş Geldiniz)' },
  { route: 'computers', label: 'CPanelComputers (Bilgisayarlar)' },
  { route: 'other-computer', label: 'CPINEntry / CHostEntry' },
  { route: 'connecting', label: 'CPanelConnect (Bağlanıyor)' },
  { route: 'pairing', label: 'Eşleştirme Kodu' },
  { route: 'settings', label: 'CPanelSettings' },
  { route: 'streaming-presets', label: 'CPanelStreaming Ön Ayarlar' },
  { route: 'streaming-topics', label: 'CPanelStreaming 2-Sütun Konular' },
  { route: 'topic-general', label: 'Konu: Genel' },
  { route: 'topic-video', label: 'Konu: Görüntü' },
  { route: 'topic-input', label: 'Konu: Girdi & DualSense WebHID' },
  { route: 'controllers', label: 'CPanelControllers' },
  { route: 'controller-test', label: 'Görsel Kontrolcü Test/Sihirbaz' },
  { route: 'support', label: 'CPanelSupport' },
  { route: 'pin', label: 'CPanelDialog PIN Girişi' },
  { route: 'menu', label: 'Yayın HUD & CControllerOverlay' },
];

function waitFor(conditionFn, { timeoutMs = 10_000, intervalMs = 25, label = 'condition' } = {}) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = async () => {
      try {
        const val = await conditionFn();
        if (val) {
          resolve(val);
          return;
        }
      } catch (err) {
        reject(err);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fsSync.existsSync(p)) return p;
  }
  return null;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(e.error || new Error('CDP WebSocket error')), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
        } else {
          entry.resolve(msg.result || {});
        }
      } else if (msg.method) {
        for (const fn of this.listeners) fn(msg);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close() {
    try { this.ws?.close(); } catch {}
    for (const entry of this.pending.values()) {
      entry.reject(new Error('CDP connection closed'));
    }
    this.pending.clear();
  }
}

async function launchHeadlessBrowser() {
  const exe = findBrowserExecutable();
  assert.ok(exe, 'Chrome or Edge executable must be installed on the host for E2E verification');

  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sl-e2e-chrome-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-extensions',
    '--mute-audio',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];

  const proc = spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderrBuf = '';
  let wsUrl = null;
  proc.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf8');
    const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) wsUrl = m[1];
  });

  try {
    await waitFor(() => wsUrl, { timeoutMs: 10_000, label: 'DevTools listening URL' });
    const cdp = new CdpClient(wsUrl);
    await cdp.connect();
    return {
      cdp,
      async close() {
        cdp.close();
        try { proc.kill('SIGTERM'); } catch {}
        await new Promise((r) => proc.once('exit', r)).catch(() => {});
        await new Promise((r) => setTimeout(r, 150));
        await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
      },
    };
  } catch (err) {
    try { proc.kill('SIGTERM'); } catch {}
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function createPageSession(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  return {
    targetId,
    sessionId,
    call: (method, params = {}) => cdp.send(method, params, sessionId),
    async evalJs(expression) {
      const res = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      }, sessionId);
      if (res.exceptionDetails) {
        const msg = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS error';
        throw new Error(`Page eval failed: ${msg}`);
      }
      return res.result?.value;
    },
    async close() {
      await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    },
  };
}

// ============================================================================
// 1. Sync & Extracted Reference Assets Parity
// ============================================================================

test('E2E-1: web/ <-> server/public/ SHA-256 sync, ?v=0.7.8 cache-busters, and 90 QRC + 7 CControllerOverlay assets', async () => {
  const { stdout, stderr } = await execFileAsync(process.execPath, [
    path.join(REPO_ROOT, 'tools/sync-public.mjs'),
    '--check',
    '--json',
  ], { cwd: REPO_ROOT });
  assert.equal(stderr.trim(), '', `sync-public stderr should be empty: ${stderr}`);
  const syncReport = JSON.parse(stdout);
  assert.equal(syncReport.ok, true, 'web/ and server/public/ must be byte-identical');
  assert.equal(syncReport.mismatched.length, 0);
  assert.equal(syncReport.missingInDest.length, 0);
  assert.equal(syncReport.extraInDest.length, 0);
  assert.ok(syncReport.matched.length >= 18, `Expected >=18 matched files, got ${syncReport.matched.length}`);

  // Verify index.html ?v=0.7.8 cache-busters and zero inline style= attributes
  for (const dir of ['web', 'server/public']) {
    const html = await fs.readFile(path.join(REPO_ROOT, dir, 'index.html'), 'utf8');
    assert.match(html, /style\.css\?v=0\.7\.8/);
    assert.match(html, /home\.css\?v=0\.7\.8/);
    assert.match(html, /steamlink-qss\.css\?v=0\.7\.8/);
    assert.match(html, /app\.js\?v=0\.7\.8/);
    assert.equal(/\sstyle\s*=/i.test(html), false, `${dir}/index.html must not contain inline style= (CSP)`);
  }

  // Verify extracted Steam Link reference assets in server/public/vendor-steamlink/
  const vendorDir = path.join(REPO_ROOT, 'server/public/vendor-steamlink');
  const manifest = JSON.parse(await fs.readFile(path.join(vendorDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.counts.qrc, 90, 'Must extract all 90 QRC entries');
  assert.equal(manifest.fonts.length, 3, 'Must extract 3 Noto Sans font weights');
  assert.equal(manifest.qss.colors.dialogBg, '#1E2834');
  assert.equal(manifest.qss.colors.statusReady, '#59BF40');
  assert.equal(manifest.qss.colors.disabledRed, '#E02728');

  const touchKeys = ['power', 'audio', 'mouse', 'mouseOff', 'mouseSpeed1', 'mouseSpeed3', 'diagonalLine'];
  for (const key of touchKeys) {
    const rel = manifest.roles.touchIcons?.[key];
    assert.ok(rel, `Missing touchIcons.${key} in manifest`);
    const svg = await fs.readFile(path.join(vendorDir, rel), 'utf8');
    assert.match(svg, /<svg[\s>]/i, `touchIcons.${key} must be valid SVG`);
  }

  const qssContent = await fs.readFile(path.join(vendorDir, 'resources/shell.qss'), 'utf8');
  assert.match(qssContent, /#80078DDB/i, 'shell.qss must contain official button palette');
  assert.match(qssContent, /dialog_background\.svg/i, 'shell.qss must reference official dialog background');
  const dialogBgSvg = await fs.readFile(path.join(vendorDir, manifest.roles.dialogBackground), 'utf8');
  assert.match(dialogBgSvg, /#1e2834/i, 'dialog_background.svg must contain #1E2834 dialog palette');
});

// ============================================================================
// 2. Opaque-Box Headless Browser E2E across Tesla & Desktop Viewports + Parity
// ============================================================================

test('E2E-2: Headless Chrome CDP renders all primary screens across 4 viewports with 0 errors, 0 failed assets, and visual parity', async () => {
  const server = createRelayServer({ port: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Register a real host via /api/host/heartbeat
  const hbRes = await fetch(`${baseUrl}/api/host/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userKey: 'e2e_v07',
      hostId: 'e2e-pc-1',
      name: 'E2E-GAMING-PC',
      steamFound: true,
      localIp: '127.0.0.1',
      games: [
        { appid: '570', name: 'Dota 2' },
        { appid: '730', name: 'Counter-Strike 2' },
      ],
    }),
  });
  assert.equal(hbRes.status, 200);

  const browser = await launchHeadlessBrowser();
  const page = await createPageSession(browser.cdp);
  const screenshotDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sl-e2e-shots-'));

  const consoleErrors = [];
  const exceptions = [];
  const failedRequests = [];

  const offEvents = browser.cdp.onEvent((msg) => {
    if (msg.sessionId !== page.sessionId) return;
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      consoleErrors.push(msg.params.args?.map((a) => a.value ?? a.description).join(' ') || 'console.error');
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const det = msg.params?.exceptionDetails;
      exceptions.push(det?.exception?.description || det?.text || 'uncaught exception');
    }
    if (msg.method === 'Network.responseReceived') {
      const resp = msg.params?.response;
      if (resp && resp.status >= 400 && !resp.url.endsWith('/favicon.ico')) {
        failedRequests.push(`${resp.status} ${resp.url}`);
      }
    }
    if (msg.method === 'Network.loadingFailed' && !msg.params?.canceled) {
      failedRequests.push(`FAILED ${msg.params?.errorText} (${msg.params?.type})`);
    }
  });

  try {
    // Part A: Authentic interactive first-run user journey at 1280x720
    await page.call('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.call('Page.navigate', { url: `${baseUrl}/?u=e2e_v07` });

    // Wait for ES module boot -> CPanelLogo splash (or auto-transitioned CPanelWelcome)
    await waitFor(() => page.evalJs(`(() => {
      const host = document.getElementById('slScreenHost');
      return Boolean(window.__slQssPrefs) && host && !host.hidden &&
        (host.classList.contains('is-logo') || Boolean(document.getElementById('qssBtnGetStarted')));
    })()`), { timeoutMs: 6000, label: 'CPanelLogo/CPanelWelcome splash render' });

    // If still on CPanelLogo, click #slScreenHost to transition CPanelLogo -> CPanelWelcome
    await page.evalJs(`if (document.getElementById('slScreenHost')?.classList.contains('is-logo')) document.getElementById('slScreenHost')?.click()`);
    await waitFor(() => page.evalJs(`Boolean(document.getElementById('qssBtnGetStarted'))`), {
      timeoutMs: 4000,
      label: 'CPanelWelcome transition',
    });

    const welcomeCheck = await page.evalJs(`(() => ({
      title: document.querySelector('.qss-welcome-title')?.textContent?.trim(),
      btn: document.querySelector('#qssBtnGetStarted')?.textContent?.trim(),
    }))()`);
    assert.match(welcomeCheck.title || '', /HOŞ GELDİNİZ/i);
    assert.match(welcomeCheck.btn || '', /BAŞLAYIN/i);

    await page.evalJs(`document.getElementById('qssBtnGetStarted')?.click()`);
    await waitFor(() => page.evalJs(`Boolean(document.getElementById('qssCompSkip'))`), {
      timeoutMs: 4000,
      label: 'CPanelComputers transition',
    });

    await page.evalJs(`document.getElementById('qssCompSkip')?.click()`);
    await waitFor(() => page.evalJs(`document.getElementById('slScreenHost')?.hidden === true`), {
      timeoutMs: 4000,
      label: 'CPanelMain home reveal',
    });

    await waitFor(() => page.evalJs(`document.getElementById('rowHostName')?.textContent?.trim() === 'E2E-GAMING-PC'`), {
      timeoutMs: 4000,
      label: 'Home screen host name',
    });

    // Interactive settings -> streaming-presets -> streaming-topics + PanelDescription
    await page.evalJs(`document.getElementById('btnSettings')?.click()`);
    await waitFor(() => page.evalJs(`Boolean(document.querySelector('[data-nav-screen="streaming-presets"]'))`), {
      label: 'settings screen',
    });
    await page.evalJs(`document.querySelector('[data-nav-screen="streaming-presets"]')?.click()`);
    await waitFor(() => page.evalJs(`Boolean(document.getElementById('qssBtnCustomize'))`), {
      label: 'streaming-presets screen',
    });
    await page.evalJs(`document.getElementById('qssBtnCustomize')?.click()`);
    await waitFor(() => page.evalJs(`Boolean(document.getElementById('qssTopicDescTitle'))`), {
      label: 'streaming-topics screen',
    });

    const topicDescCheck = await page.evalJs(`(() => {
      const btnNet = document.querySelector('[data-topic-key="network"]');
      btnNet?.dispatchEvent(new Event('focus'));
      const netTitle = document.getElementById('qssTopicDescTitle')?.textContent?.trim();
      const btnVid = document.querySelector('[data-topic-key="video"]');
      btnVid?.dispatchEvent(new Event('focus'));
      const vidTitle = document.getElementById('qssTopicDescTitle')?.textContent?.trim();
      return { netTitle, vidTitle };
    })()`);
    assert.equal(topicDescCheck.netTitle, 'İpucu: Ağ Bağlantısı');
    assert.equal(topicDescCheck.vidTitle, 'İpucu: Görüntü');

    // Part B: Sweep all 18 primary routes across all 4 viewports (Tesla + Desktop)
    for (const vp of TESLA_AND_DESKTOP_VIEWPORTS) {
      await page.call('Emulation.setDeviceMetricsOverride', {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: vp.dpr,
        mobile: false,
      });

      for (const item of PRIMARY_ROUTES) {
        const routeUrl = item.route === 'home'
          ? `${baseUrl}/?u=e2e_v07&ekran=ana`
          : `${baseUrl}/?u=e2e_v07&ekran=${encodeURIComponent(item.route)}`;

        await page.call('Page.navigate', { url: routeUrl });
        await waitFor(() => page.evalJs('document.readyState === "complete" && Boolean(window.__slQssPrefs)'), {
          timeoutMs: 6000,
          label: `${vp.name}/${item.route} load`,
        });
        await new Promise((r) => setTimeout(r, 140));

        const audit = await page.evalJs(`(async () => {
          const host = document.getElementById('slScreenHost');
          const stream = document.getElementById('streamView');
          const dialog = document.getElementById('cpDialog');
          const overflow = document.documentElement.scrollWidth - window.innerWidth;

          const imgs = [...document.querySelectorAll('img')].filter((img) => {
            const rect = img.getBoundingClientRect();
            const cs = getComputedStyle(img);
            return cs.display !== 'none' && cs.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
          });
          const brokenImgs = imgs
            .filter((img) => !img.complete || img.naturalWidth === 0)
            .map((img) => img.getAttribute('src'));

          const csRoot = getComputedStyle(document.documentElement);
          const qssBtn = csRoot.getPropertyValue('--qss-btn').trim();
          const notoLoaded = document.fonts ? document.fonts.check('16px "Noto Sans"') : false;

          return {
            screen: host && !host.hidden ? 'qss' : (stream?.classList.contains('active') ? 'stream' : 'home'),
            dialogOpen: Boolean(dialog?.open),
            overflow,
            visibleImgCount: imgs.length,
            brokenImgs,
            qssBtn,
            notoLoaded,
          };
        })()`);

        assert.ok(
          audit.overflow <= 1,
          `Horizontal overflow on ${vp.name} (${vp.width}x${vp.height}) route=${item.route}: overflow=${audit.overflow}px`,
        );
        assert.deepEqual(
          audit.brokenImgs,
          [],
          `Broken images on ${vp.name} route=${item.route}: ${audit.brokenImgs.join(', ')}`,
        );
        assert.ok(audit.qssBtn.length > 0, `QSS CSS variable --qss-btn missing on ${vp.name} route=${item.route}`);

        if (item.route === 'home') {
          const uiScaleAttr = await page.evalJs('document.documentElement.dataset.uiScale || ""');
          const expectedScale = vp.width <= 900 ? '0.85' : '1';
          assert.equal(uiScaleAttr, expectedScale, `Expected auto uiScale=${expectedScale} on ${vp.name} (${vp.width}px)`);
        }
        if (item.route === 'topic-general') {
          const hasUiScaleOpt = await page.evalJs('Boolean(document.querySelector(\'[data-opt-key="uiScale"]\'))');
          assert.equal(hasUiScaleOpt, true, `Arayüz Ölçeği selector must exist in topic-general (${vp.name})`);
        }

        if (item.route === 'pin') {
          assert.equal(audit.dialogOpen, true, `CPanelDialog must be open on pin route (${vp.name})`);
        }
        if (item.route === 'menu') {
          assert.equal(audit.screen, 'stream', `Stream view must be active on menu route (${vp.name})`);
          const overlayCheck = await page.evalJs(`(() => {
            const tc = document.getElementById('touchController');
            if (tc?.hidden) document.getElementById('btnTouchToggle')?.click();
            const hud = document.querySelector('.stream-hud');
            const perfHud = document.getElementById('perfHud');
            const quickHiddenDisplay = getComputedStyle(document.getElementById('btnOverlayQuick')).display;
            const l2Rect = tc?.querySelector('[data-btn="6"]')?.getBoundingClientRect();
            const perfRect = perfHud && !perfHud.hidden ? perfHud.getBoundingClientRect() : null;
            const perfOverlapsL2 = Boolean(
              l2Rect && perfRect &&
              !(perfRect.right <= l2Rect.left || perfRect.left >= l2Rect.right || perfRect.bottom <= l2Rect.top || perfRect.top >= l2Rect.bottom)
            );
            const btnMouse = document.getElementById('btnMouseMode');
            btnMouse?.click();
            const mouseSpeedBtn = document.getElementById('btnMouseSpeed');
            const speedVisibleAfterClick = !mouseSpeedBtn?.hidden;
            const mouseImgSrc = btnMouse?.querySelector('img')?.getAttribute('src') || '';
            const muteImgSrc = document.getElementById('btnMute')?.querySelector('img')?.getAttribute('src') || '';
            const discImgSrc = document.getElementById('btnDisconnect')?.querySelector('img')?.getAttribute('src') || '';
            return {
              touchHidden: tc?.hidden,
              hudWidth: hud?.getBoundingClientRect()?.width || 0,
              quickHiddenDisplay,
              perfOverlapsL2,
              speedVisibleAfterClick,
              mouseImgSrc,
              muteImgSrc,
              discImgSrc,
            };
          })()`);
          assert.equal(overlayCheck.touchHidden, false, 'CControllerOverlay touchController must be visible');
          assert.ok(overlayCheck.hudWidth > 100, 'Stream HUD must render');
          assert.equal(overlayCheck.quickHiddenDisplay, 'none', '#btnOverlayQuick[hidden] must be display:none');
          assert.equal(overlayCheck.perfOverlapsL2, false, `perfHud must not overlap L2 (${vp.name})`);
          assert.equal(overlayCheck.speedVisibleAfterClick, true, 'Mouse speed button must appear when mouse mode enabled');
          assert.match(overlayCheck.mouseImgSrc, /vendor-steamlink/);
          assert.match(overlayCheck.muteImgSrc, /vendor-steamlink/);
          assert.match(overlayCheck.discImgSrc, /vendor-steamlink/);
        }

        if (
          (vp.name === 'desktop-ref' || vp.name === 'tesla-landscape') &&
          ['home', 'settings', 'streaming-topics', 'controller-test', 'menu'].includes(item.route)
        ) {
          const shot = await page.call('Page.captureScreenshot', { format: 'png' });
          const buf = Buffer.from(shot.data, 'base64');
          assert.equal(buf.subarray(0, 4).toString('hex'), '89504e47', 'Captured screenshot must be valid PNG');
          assert.ok(buf.length > 5000, `Screenshot for ${vp.name}/${item.route} too small (${buf.length}B)`);
          await fs.writeFile(path.join(screenshotDir, `${vp.name}-${item.route}.png`), buf);
        }
      }
    }

    assert.deepEqual(exceptions, [], `Uncaught JS exceptions observed: ${exceptions.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `Console errors observed: ${consoleErrors.join(' | ')}`);
    assert.deepEqual(failedRequests, [], `Failed network requests observed: ${failedRequests.join(' | ')}`);
  } finally {
    offEvents();
    await page.close();
    await browser.close();
    await new Promise((r) => server.close(r));
    await fs.rm(screenshotDir, { recursive: true, force: true }).catch(() => {});
  }
});

// ============================================================================
// 3. Opaque-Box Browser WebHID-Absent / Denied Fallback & DualSense Gamepad API
// ============================================================================

test('E2E-3: Browser DualSense Gamepad API detection, controller-test live/wizard, and WebHID absent/denied graceful fallback', async () => {
  const server = createRelayServer({ port: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await launchHeadlessBrowser();

  // Case A: WebHID absent (Tesla Chromium) + Mocked DualSense Gamepad API (19 buttons)
  const pageA = await createPageSession(browser.cdp);
  const errorsA = [];
  const offA = browser.cdp.onEvent((msg) => {
    if (msg.sessionId !== pageA.sessionId) return;
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      errorsA.push(msg.params.args?.map((a) => a.value ?? a.description).join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      errorsA.push(msg.params?.exceptionDetails?.text || 'exception');
    }
  });

  try {
    await pageA.call('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        Object.defineProperty(navigator, 'hid', { value: undefined, configurable: true });
        window.__mockPadState = { cross: 1, mute: 1 };
        navigator.getGamepads = () => [{
          id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
          index: 0,
          connected: true,
          mapping: 'standard',
          axes: [0.25, -0.5, 0, 0],
          buttons: Array.from({ length: 19 }, (_, i) => {
            const pressed = (i === 0 && window.__mockPadState.cross) || (i === 18 && window.__mockPadState.mute);
            return { pressed: Boolean(pressed), touched: Boolean(pressed), value: pressed ? 1 : 0 };
          }),
          vibrationActuator: { playEffect: async () => 'complete' },
        }];
      `,
    });

    await pageA.call('Emulation.setDeviceMetricsOverride', { width: 1254, height: 784, deviceScaleFactor: 1.53, mobile: false });
    await pageA.call('Page.navigate', { url: `${baseUrl}/?u=e2e_pad&ekran=ana` });
    await waitFor(() => pageA.evalJs(`document.getElementById('rowPadName')?.textContent?.includes('DualSense')`), {
      timeoutMs: 6000,
      label: 'DualSense detection on home row',
    });

    await waitFor(() => pageA.evalJs(`
      (document.querySelector('#homeHintbar .hint .badge.a')?.innerHTML || '').includes('chord_a_PS4.svg')
    `), { timeoutMs: 4000, label: 'PlayStation Cross SVG glyph synced on home hintbar' });

    // Simulate desktop without gamepad (no touch): must NOT falsely show Dokunmatik Kontrolcü, and check LTE vs Wi-Fi network icon
    await pageA.evalJs(`
      navigator.getGamepads = () => [];
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: { type: 'cellular', effectiveType: '4g', rtt: 70, downlink: 8, addEventListener() {} },
      });
      window.dispatchEvent(new Event('online'));
    `);
    await waitFor(() => pageA.evalJs(`
      document.getElementById('rowPadName')?.textContent?.trim() === 'Bağlı Kontrolcü Yok' &&
      document.getElementById('btnNetRow')?.dataset?.netKind === 'lte' &&
      document.getElementById('rowNetName')?.textContent?.includes('LTE') &&
      (document.querySelector('#btnNetRow .sl-status-icon')?.getAttribute('src') || '').startsWith('data:image/svg+xml')
    `), { timeoutMs: 4000, label: 'Desktop no-pad label + LTE transport icon' });

    await pageA.evalJs(`
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: { type: 'wifi', effectiveType: '4g', rtt: 12, downlink: 80, addEventListener() {} },
      });
      window.dispatchEvent(new Event('online'));
      window.__slRestorePad && window.__slRestorePad();
    `);
    await waitFor(() => pageA.evalJs(`
      document.getElementById('btnNetRow')?.dataset?.netKind === 'wifi' &&
      document.getElementById('rowNetName')?.textContent?.includes('Wi-Fi')
    `), { timeoutMs: 4000, label: 'Wi-Fi transport switch' });

    // Restore DualSense mock pad for subsequent sub-checks
    await pageA.evalJs(`
      navigator.getGamepads = () => [{
        id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
        index: 0,
        connected: true,
        mapping: 'standard',
        axes: [0.25, -0.5, 0, 0],
        buttons: Array.from({ length: 19 }, (_, i) => {
          const pressed = (i === 0 && window.__mockPadState.cross) || (i === 18 && window.__mockPadState.mute);
          return { pressed: Boolean(pressed), touched: Boolean(pressed), value: pressed ? 1 : 0 };
        }),
        vibrationActuator: { playEffect: async () => 'complete' },
      }];
    `);

    // Check topic-input reports WebHID unavailable cleanly without throwing
    await pageA.call('Page.navigate', { url: `${baseUrl}/?u=e2e_pad&ekran=topic-input` });
    await waitFor(() => pageA.evalJs(`Boolean(document.querySelector('#qssBody .qss-inline-bar'))`), {
      label: 'topic-input HID inline bar',
    });
    const hidAbsentText = await pageA.evalJs(`document.querySelector('#qssBody .qss-inline-bar')?.textContent || ''`);
    assert.match(hidAbsentText, /desteklenmiyor|Standart Oyun Kolu Modu/i);

    // Check controller-test highlights Cross (btn 0) and Mute (btn 18) from Gamepad API
    await pageA.call('Page.navigate', { url: `${baseUrl}/?u=e2e_pad&ekran=controller-test` });
    await waitFor(() => pageA.evalJs(`
      document.querySelector('[data-chip-btn="0"]')?.classList.contains('active') &&
      document.querySelector('[data-chip-btn="18"]')?.classList.contains('active')
    `), { timeoutMs: 5000, label: 'controller-test live DualSense buttons' });

    // Switch to mapping wizard tab and verify step visual SVG loads cleanly
    await pageA.evalJs(`document.getElementById('qssTabWizard')?.click()`);
    await waitFor(() => pageA.evalJs(`Boolean(document.querySelector('#qssWizSkip'))`), {
      label: 'controller-test wizard tab',
    });

    assert.deepEqual(errorsA, [], `WebHID-absent/Gamepad path errors: ${errorsA.join(' | ')}`);
  } finally {
    offA();
    await pageA.close();
  }

  // Case B: WebHID present, user denies permission (NotAllowedError)
  const pageB = await createPageSession(browser.cdp);
  const errorsB = [];
  const offB = browser.cdp.onEvent((msg) => {
    if (msg.sessionId !== pageB.sessionId) return;
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      errorsB.push(msg.params.args?.map((a) => a.value ?? a.description).join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      errorsB.push(msg.params?.exceptionDetails?.text || 'exception');
    }
  });

  try {
    await pageB.call('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        Object.defineProperty(navigator, 'hid', {
          configurable: true,
          value: {
            getDevices: async () => [],
            requestDevice: async () => { throw new DOMException('User denied permission', 'NotAllowedError'); },
            addEventListener: () => {},
            removeEventListener: () => {},
          },
        });
      `,
    });
    await pageB.call('Page.navigate', { url: `${baseUrl}/?u=e2e_hid_deny&ekran=topic-input` });
    await waitFor(() => pageB.evalJs(`Boolean(document.getElementById('qssHidPairBtn'))`), {
      label: 'topic-input pair button',
    });
    await new Promise((r) => setTimeout(r, 200));
    await pageB.evalJs(`document.getElementById('qssHidPairBtn')?.click()`);
    await waitFor(() => pageB.evalJs(`
      Boolean(document.getElementById('cpDialog')?.open) ||
      /izni verilmedi|izin verilmedi/i.test(document.querySelector('#qssBody .qss-inline-bar')?.textContent || '')
    `), { timeoutMs: 4000, label: 'WebHID NotAllowedError fallback status' }).catch(async (err) => {
      const diag = await pageB.evalJs(`({
        hasBtn: Boolean(document.getElementById('qssHidPairBtn')),
        inlineText: document.querySelector('#qssBody .qss-inline-bar')?.textContent?.trim() || '',
        dialogOpen: Boolean(document.getElementById('cpDialog')?.open),
        hidType: typeof navigator.hid,
      })`);
      throw new Error(`${err.message} | diag=${JSON.stringify(diag)}`);
    });
    const denyState = await pageB.evalJs(`({
      dialogOpen: Boolean(document.getElementById('cpDialog')?.open),
      dialogTitle: document.getElementById('cpDialogTitle')?.textContent?.trim() || '',
      inlineText: document.querySelector('#qssBody .qss-inline-bar')?.textContent?.trim() || '',
    })`);
    assert.equal(denyState.dialogOpen, true, `Expected denied dialog open, got: ${JSON.stringify(denyState)}`);
    assert.match(denyState.dialogTitle, /İzni Verilmedi/i);
    assert.match(denyState.inlineText, /izni verilmedi|izin verilmedi/i);

    assert.deepEqual(errorsB, [], `WebHID-denied path errors: ${errorsB.join(' | ')}`);
  } finally {
    offB();
    await pageB.close();
    await browser.close();
    await new Promise((r) => server.close(r));
  }
});

// ============================================================================
// 4. End-to-End DualSense Gamepad API -> pc-bridge -> Mock Steam & Feedback
// ============================================================================

async function startDualSenseMockSteam({ expectedPin = '4242', hostClientId = '888222333', steamId = '76561198000008888' } = {}) {
  const discoverySock = dgram.createSocket('udp4');
  const streamSock = dgram.createSocket('udp4');
  await new Promise((resolve) => discoverySock.bind(0, '127.0.0.1', resolve));
  await new Promise((resolve) => streamSock.bind(0, '127.0.0.1', resolve));

  const discoveryPort = discoverySock.address().port;
  const streamPort = streamSock.address().port;

  let sharedSecret = null;
  let pairedClientId = null;
  let sessionKey = null;
  let clientPeer = null;
  let clientConnId = 0;
  const hostConnId = 21;
  let hostCtrlPacketId = 0;
  let hostEncryptSeq = 0n;
  let expectedClientSeq = 0n;

  const events = {
    sessionConnected: false,
    dsReports: [],
    featureResponses: [],
  };

  function sendStreamControl(controlType, MessageType, obj, plaintext = false) {
    if (!clientPeer) return;
    const protoBytes = encodeMessage(MessageType, obj);
    const payload = plaintext
      ? protoBytes
      : encryptControlPayload(protoBytes, sessionKey, hostEncryptSeq++);
    const body = Buffer.allocUnsafe(1 + payload.length);
    body[0] = controlType & 0xff;
    payload.copy(body, 1);
    streamSock.send(serializeSessionPacket({
      hasCrc: false,
      type: PacketType.Reliable,
      srcConnectionId: hostConnId,
      dstConnectionId: clientConnId,
      channelId: EStreamChannel.k_EStreamChannelControl,
      fragmentId: 0,
      packetId: hostCtrlPacketId++ & 0xffff,
    }, body), clientPeer.port, clientPeer.address);
  }

  const plaintextCtrlTypes = new Set([
    EStreamControlMessage.k_EStreamControlClientHandshake,
    EStreamControlMessage.k_EStreamControlServerHandshake,
    EStreamControlMessage.k_EStreamControlAuthenticationRequest,
    EStreamControlMessage.k_EStreamControlAuthenticationResponse,
  ]);

  discoverySock.on('message', (raw, rinfo) => {
    const pkt = decodeBroadcastPacket(raw);
    if (!pkt) return;

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgDiscovery) {
      discoverySock.send(encodeBroadcastPacket(
        { client_id: hostClientId, msg_type: ERemoteClientBroadcastMsg.k_ERemoteClientBroadcastMsgStatus, instance_id: '1' },
        {
          version: 8,
          min_version: 6,
          connect_port: discoveryPort,
          hostname: 'E2E-DS-HOST',
          enabled_services: ERemoteClientService.k_ERemoteClientServiceRemoteControl | ERemoteClientService.k_ERemoteClientServiceGameStreaming,
          euniverse: 1,
          ostype: 20,
          is64bit: true,
          users: [{ steamid: steamId, auth_key_id: 1 }],
          ip_addresses: ['127.0.0.1'],
        },
        CMsgRemoteClientBroadcastStatus,
      ), rinfo.port, rinfo.address);
      return;
    }

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationRequest) {
      const req = decodeMessage(CMsgRemoteDeviceAuthorizationRequest, pkt.payload);
      pairedClientId = String(pkt.header.client_id);
      const pinHash = crypto.createHash('sha256').update(expectedPin, 'utf8').digest();
      const clientRawPub = Buffer.allocUnsafe(32);
      for (let i = 0; i < 32; i++) clientRawPub[i] = req.auth_key[i] ^ pinHash[i];
      const x25519Prefix = Buffer.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x03, 0x21, 0x00]);
      const clientPubKey = crypto.createPublicKey({ key: Buffer.concat([x25519Prefix, clientRawPub]), format: 'der', type: 'spki' });
      const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
      const hostRawPub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
      const maskedHostPub = Buffer.allocUnsafe(32);
      for (let i = 0; i < 32; i++) maskedHostPub[i] = hostRawPub[i] ^ pinHash[i];
      sharedSecret = crypto.createHash('sha256').update(crypto.diffieHellman({ privateKey, publicKey: clientPubKey })).digest();
      const deviceToken = createDeviceToken(pairedClientId, sharedSecret);

      discoverySock.send(encodeBroadcastPacket(
        { client_id: hostClientId, msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationResponse, instance_id: '1' },
        {
          result: ERemoteDeviceAuthorizationResult.k_ERemoteDeviceAuthorizationSuccess,
          steamid: steamId,
          auth_key: maskedHostPub,
          device_token: deviceToken,
        },
        CMsgRemoteDeviceAuthorizationResponse,
      ), rinfo.port, rinfo.address);
      return;
    }

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceAuthorizationConfirmed) {
      decodeMessage(CMsgRemoteDeviceAuthorizationConfirmed, pkt.payload);
      return;
    }

    if (pkt.msgType === ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingRequest) {
      const req = decodeMessage(CMsgRemoteDeviceStreamingRequest, pkt.payload);
      sessionKey = crypto.randomBytes(32);
      const encryptedSessionKey = symmetricEncrypt(sessionKey, sharedSecret);
      discoverySock.send(encodeBroadcastPacket(
        { client_id: hostClientId, msg_type: ERemoteClientBroadcastMsg.k_ERemoteDeviceStreamingResponse, instance_id: '1' },
        {
          request_id: req.request_id,
          result: ERemoteDeviceStreamingResult.k_ERemoteDeviceStreamingSuccess,
          port: streamPort,
          encrypted_session_key: encryptedSessionKey,
          transport: EStreamTransport.k_EStreamTransportUDP,
          virtualhere_licensed_device_count: 0,
        },
        CMsgRemoteDeviceStreamingResponse,
      ), rinfo.port, rinfo.address);
    }
  });

  streamSock.on('message', (raw, rinfo) => {
    const parsed = parseSessionPacket(raw);
    if (!parsed) return;
    const { header, body } = parsed;
    clientPeer = rinfo;
    clientConnId = header.srcConnectionId;

    if (header.type === PacketType.Connect) {
      streamSock.send(serializeSessionPacket({
        hasCrc: false,
        type: PacketType.ConnectACK,
        srcConnectionId: hostConnId,
        dstConnectionId: clientConnId,
        channelId: EStreamChannel.k_EStreamChannelDiscovery,
        fragmentId: 0,
        packetId: 0,
      }, Buffer.alloc(0)), rinfo.port, rinfo.address);
      return;
    }

    if (header.type === PacketType.Reliable && header.channelId === EStreamChannel.k_EStreamChannelControl) {
      const ackBody = Buffer.allocUnsafe(4);
      ackBody.writeUInt32LE(header.sendTimestamp >>> 0, 0);
      streamSock.send(serializeSessionPacket({
        hasCrc: false,
        type: PacketType.ACK,
        srcConnectionId: hostConnId,
        dstConnectionId: clientConnId,
        channelId: header.channelId,
        fragmentId: 0,
        packetId: header.packetId,
      }, ackBody), rinfo.port, rinfo.address);

      const ctrlType = body[0];
      let payload = body.subarray(1);
      if (!plaintextCtrlTypes.has(ctrlType)) {
        const dec = decryptControlPayload(payload, sessionKey);
        if (dec.sequence !== expectedClientSeq) return;
        expectedClientSeq++;
        payload = dec.payload;
      }

      if (ctrlType === EStreamControlMessage.k_EStreamControlClientHandshake) {
        sendStreamControl(EStreamControlMessage.k_EStreamControlServerHandshake, CServerHandshakeMsg, { info: { mtu: 1400 } }, true);
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlAuthenticationRequest) {
        const authReq = decodeMessage(CAuthenticationRequestMsg, payload);
        const ok = Buffer.from(authReq.token).equals(computeSessionAuthToken(sessionKey));
        sendStreamControl(EStreamControlMessage.k_EStreamControlAuthenticationResponse, CAuthenticationResponseMsg, {
          result: ok ? 0 : 1,
          version: EStreamVersion.k_EStreamVersionCurrent,
        }, true);
        if (ok) {
          sendStreamControl(EStreamControlMessage.k_EStreamControlNegotiationInit, CNegotiationInitMsg, {
            reliable_data: false,
            supported_audio_codecs: [EStreamAudioCodec.k_EStreamAudioCodecOpus],
            supported_video_codecs: [EStreamVideoCodec.k_EStreamVideoCodecH264],
            supports_remote_hid: true,
          });
        }
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlNegotiationSetConfig) {
        const setCfg = decodeMessage(CNegotiationSetConfigMsg, payload);
        sendStreamControl(EStreamControlMessage.k_EStreamControlNegotiationSetConfig, CNegotiationSetConfigMsg, { config: setCfg.config });
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlNegotiationComplete) {
        events.sessionConnected = true;
        sendStreamControl(EStreamControlMessage.k_EStreamControlStartVideoData, CStartVideoDataMsg, {
          channel: 3,
          codec: EStreamVideoCodec.k_EStreamVideoCodecH264,
          width: 1280,
          height: 720,
        });
        sendStreamControl(EStreamControlMessage.k_EStreamControlStartAudioData, CStartAudioDataMsg, {
          channel: 4,
          codec: EStreamAudioCodec.k_EStreamAudioCodecOpus,
          frequency: 48000,
          channels: 2,
        });
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlRemoteHID) {
        const wrapper = decodeMessage(CRemoteHIDMsg, payload);
        const hidFrom = decodeMessage(CHIDMessageFromRemote, wrapper.data);
        if (hidFrom.update_device_list?.devices?.length) {
          for (const dev of hidFrom.update_device_list.devices) {
            sendStreamControl(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
              data: encodeMessage(CHIDMessageToRemote, {
                request_id: 1,
                device_open: { info: dev },
              }),
            });
            sendStreamControl(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
              data: encodeMessage(CHIDMessageToRemote, {
                request_id: 2,
                device_start_input_reports: { device: dev.id || 1, length: 64 },
              }),
            });
          }
        }
        if (hidFrom.reports?.device_reports?.length) {
          for (const devRep of hidFrom.reports.device_reports) {
            for (const rep of devRep.reports ?? []) {
              if (rep.full_report?.length) {
                events.dsReports.push({ device: devRep.device, fullReport: Buffer.from(rep.full_report) });
              }
            }
          }
        }
        if (hidFrom.response) {
          events.featureResponses.push({
            requestId: hidFrom.response.request_id,
            result: hidFrom.response.result,
            data: Buffer.from(hidFrom.response.data || []),
          });
        }
      } else if (ctrlType === EStreamControlMessage.k_EStreamControlKeepAlive) {
        decodeMessage(CKeepAliveMsg, payload);
      }
    }
  });

  return {
    discoveryPort,
    events,
    sendStreamControl,
    close() {
      try { discoverySock.close(); } catch {}
      try { streamSock.close(); } catch {}
    },
  };
}

test('E2E-4: DualSense Gamepad API -> DataChannel -> pc-bridge -> SteamSession & dualsense-feedback return', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sl-e2e-ds-'));
  const authFilePath = path.join(tmpDir, '.steam-auth.json');
  const mockSteam = await startDualSenseMockSteam({ expectedPin: '4242' });

  let bridge = null;
  let clientPc = null;

  try {
    bridge = createBridgeSession({
      hostName: 'E2E-DS-HOST',
      authFilePath,
      mode: 'stream',
      quality: 'balanced',
      iceServers: [],
      discoverHost: () => discoverLocalSteam({
        host: '127.0.0.1',
        port: mockSteam.discoveryPort,
        timeoutMs: 1500,
      }),
    });

    clientPc = new RTCPeerConnection({
      iceServers: [],
      codecs: { video: [useH264()], audio: [useOPUS()] },
    });
    clientPc.addTransceiver('video', { direction: 'recvonly' });
    clientPc.addTransceiver('audio', { direction: 'recvonly' });

    const controlDc = clientPc.createDataChannel('control', { ordered: true });
    const inputDc = clientPc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });

    const receivedControlMsgs = [];
    controlDc.onMessage.subscribe((raw) => {
      try {
        receivedControlMsgs.push(JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')));
      } catch {}
    });

    clientPc.onIceCandidate.subscribe((cand) => {
      if (cand) void bridge.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    });
    bridge.pc.onIceCandidate.subscribe((cand) => {
      if (cand) void clientPc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    });

    const offer = await clientPc.createOffer();
    await clientPc.setLocalDescription(offer);
    await bridge.pc.setRemoteDescription(offer);
    const answer = await bridge.pc.createAnswer();
    await bridge.pc.setLocalDescription(answer);
    await clientPc.setRemoteDescription(answer);

    await waitFor(() => receivedControlMsgs.find((m) => m.type === 'pin_required'), { label: 'pin_required' });
    controlDc.send(JSON.stringify({ type: 'pin_submit', pin: '4242' }));
    await waitFor(() => receivedControlMsgs.find((m) => m.type === 'pin_ok'), { label: 'pin_ok' });
    await waitFor(() => mockSteam.events.sessionConnected, { label: 'SteamSession connected' });

    // Normalize DualSense Edge Gamepad API input with Cross + Mute + Left Trigger
    const padSnap = normalizeGamepad({
      id: 'DualSense Edge Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0df2)',
      index: 0,
      mapping: 'standard',
      axes: [0.3, -0.4, 0, 0],
      buttons: Array.from({ length: 19 }, (_, i) => ({
        pressed: i === 0 || i === 18 || i === 6,
        value: i === 6 ? 0.75 : (i === 0 || i === 18 ? 1 : 0),
      })),
    });
    padSnap.extraButtons = 0x05; // Fn1 + Left Paddle

    // Send first binary packet to trigger RemoteHID device open, wait for device_open/initial report, then send 2 live updates
    const binPayload = encodeGamepadPayload(padSnap);
    assert.ok(binPayload instanceof Uint8Array);
    inputDc.send(Buffer.from(binPayload));
    await waitFor(() => mockSteam.events.dsReports.filter((r) => r.fullReport[0] === 0x01 && r.fullReport.length >= 64).length >= 1, {
      label: 'Steam host opening DualSense RemoteHID device',
    });
    await new Promise((r) => setTimeout(r, 50));

    const baseCount = mockSteam.events.dsReports.filter((r) => r.fullReport[0] === 0x01 && r.fullReport.length >= 64).length;
    inputDc.send(Buffer.from(binPayload));
    await new Promise((r) => setTimeout(r, 40));
    controlDc.send(JSON.stringify({
      type: 'gamepad',
      slot: 0,
      kind: padSnap.kind,
      controllerKind: padSnap.controllerKind,
      buttons: padSnap.buttons,
      extraButtons: padSnap.extraButtons,
      axes: padSnap.axes,
      triggers: padSnap.triggers,
    }));

    await waitFor(() => mockSteam.events.dsReports.filter((r) => r.fullReport[0] === 0x01 && r.fullReport.length >= 64).length >= baseCount + 2, {
      label: 'Steam host receiving 2 DualSense 64B HID reports',
    });

    const dsReps = mockSteam.events.dsReports.filter((r) => r.fullReport[0] === 0x01 && r.fullReport.length >= 64);
    const first = dsReps[dsReps.length - 2].fullReport;
    const second = dsReps[dsReps.length - 1].fullReport;
    assert.equal(first[8] & 0x20, 0x20, 'Cross button must be set');
    assert.equal(first[10] & 0x04, 0x04, 'Mute button must be set at byte 10 bit 2');
    assert.equal(first[10] & 0x10, 0x10, 'Edge Fn1 bit must be set at byte 10 bit 4');
    assert.ok(second.readUInt32LE(12) > first.readUInt32LE(12), 'DualSense seq counter must increment');

    // Host requests Calibration Feature Report 0x05
    mockSteam.sendStreamControl(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
      data: encodeMessage(CHIDMessageToRemote, {
        request_id: 9,
        device_get_feature_report: {
          device: dsReps[0].device,
          report_number: Buffer.from([0x05]),
        },
      }),
    });
    await waitFor(() => mockSteam.events.featureResponses.some((r) => r.requestId === 9), { label: 'Feature Report 0x05 response' });
    const f05 = mockSteam.events.featureResponses.find((r) => r.requestId === 9);
    assert.equal(f05.result, 0);
    assert.equal(f05.data.length, 41);
    assert.equal(f05.data[0], 0x05);

    // Host sends DualSense BT 0x31 output feedback -> verify client DataChannel receives dualsense-feedback + rumble
    const out = Buffer.alloc(78, 0);
    out[0] = 0x31;
    out[1] = 0x10;
    out[2] = 0x10;
    out[3] = 0x03;
    out[4] = 0x01 | 0x04 | 0x10;
    out[5] = 96;  // weak
    out[6] = 192; // strong
    out[11] = 1;  // muteLed
    out[46] = 0x04; // playerLeds
    out[47] = 0; out[48] = 153; out[49] = 230;
    const crc = computeDualSenseCrc32(0xa2, 0x31, out.subarray(1, 74));
    out.writeUInt32LE(crc >>> 0, 74);

    mockSteam.sendStreamControl(EStreamControlMessage.k_EStreamControlRemoteHID, CRemoteHIDMsg, {
      data: encodeMessage(CHIDMessageToRemote, {
        request_id: 10,
        device_write: { device: dsReps[0].device, data: out },
      }),
    });

    await waitFor(() => receivedControlMsgs.some((m) => m.type === 'dualsense-feedback'), {
      label: 'DataChannel dualsense-feedback event',
    });
    const fb = receivedControlMsgs.find((m) => m.type === 'dualsense-feedback');
    assert.deepEqual(fb.lightbar, [0, 153, 230]);
    assert.equal(fb.playerLeds, 0x04);
    assert.equal(fb.muteLed, 1);
    assert.ok(fb.rumble.strong > 0.7 && fb.rumble.weak > 0.3);
    assert.ok(receivedControlMsgs.some((m) => m.type === 'rumble'), 'Legacy rumble fallback message must also be emitted');
  } finally {
    try { await clientPc?.close(); } catch {}
    bridge?.cleanup('test_done');
    mockSteam.close();
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 150);
});
