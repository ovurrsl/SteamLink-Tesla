// Hostinger Business Web Hosting (Node.js Web App) Tam Yetenek Testi
// Sıfır bağımlılık, sıfır Cloudflare, sıfır 3. parti üyelik.
//
// Ölçülen 5 kritik madde:
//   1) Süreç RAM'de kalıcı mı? (boot_id + persistent_udp_port — 105 sn kesintisiz SSE devri için şart)
//   2) Giden ham UDP (dgram -> stun.l.google.com:19302) gerçekten açık mı? (OLMAZSA OLMAZ)
//   3) Steam CM listesi (GetCMListForConnect) ve giden WebSocket (wss://<cm>/remoteplay/) açılıyor mu?
//   4) LiteSpeed proxy SSE / chunked yanıtı tamponlamadan (<50 ms) anlık iletiyor mu?
//   5) Hostinger CDN / önbellek başlıkları araya giriyor mu?

import http from 'node:http';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';

const PORT = Number(process.env.PORT || 3000);
const bootId = crypto.randomBytes(4).toString('hex');
const startedAt = new Date().toISOString();
let requestCount = 0;

let persistentSocket = null;
let persistentBoundPort = null;

function ensurePersistentUdp() {
  return new Promise((resolve, reject) => {
    if (persistentSocket) return resolve(persistentSocket);
    const sock = dgram.createSocket('udp4');
    sock.once('error', reject);
    sock.bind(0, () => {
      persistentSocket = sock;
      persistentBoundPort = sock.address().port;
      resolve(sock);
    });
  });
}

async function testUdpStun(host = 'stun.l.google.com', port = 19302) {
  const { address: ip } = await dns.lookup(host, { family: 4 });
  const txid = crypto.randomBytes(12);
  const req = Buffer.concat([
    Buffer.from([0x00, 0x01, 0x00, 0x00, 0x21, 0x12, 0xa4, 0x42]),
    txid,
  ]);
  const sock = await ensurePersistentUdp();
  const t0 = performance.now();

  return await new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      sock.off('message', onMsg);
      resolve({
        ok: false,
        ip,
        port,
        local_udp_port: persistentBoundPort,
        rtt_ms: Math.round(performance.now() - t0),
        note: 'UDP yaniti gelmedi (Hostinger guvenlik duvari giden ham UDP paketlerini dusuruyor!)',
      });
    }, 2500);

    function onMsg(msg) {
      if (done) return;
      if (msg.length >= 20 && msg[0] === 0x01 && msg[1] === 0x01 && msg.subarray(8, 20).equals(txid)) {
        done = true;
        clearTimeout(timer);
        sock.off('message', onMsg);
        resolve({
          ok: true,
          ip,
          port,
          local_udp_port: persistentBoundPort,
          rtt_ms: Math.round((performance.now() - t0) * 10) / 10,
          bytes: msg.length,
          note: 'GIDEN HAM UDP ACIK ve soket RAMde kalici!',
        });
      }
    }

    sock.on('message', onMsg);
    sock.send(req, port, ip, (err) => {
      if (err && !done) {
        done = true;
        clearTimeout(timer);
        sock.off('message', onMsg);
        resolve({ ok: false, ip, port, error: err.message });
      }
    });
  });
}

async function testSteamCmAndWs() {
  const t0 = performance.now();
  try {
    const res = await fetch(
      'https://api.steampowered.com/ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets',
      { signal: AbortSignal.timeout(5000) }
    );
    const data = await res.json();
    const list = data?.response?.serverlist || [];
    const sample = list[0]?.endpoint || null;
    const apiMs = Math.round(performance.now() - t0);

    let wsResult = { tested: false, note: 'Node 22+ WebSocket bulunamadi veya CM yok' };
    if (sample && typeof globalThis.WebSocket === 'function') {
      const wsUrl = `wss://${sample}/remoteplay/`;
      const wt0 = performance.now();
      wsResult = await new Promise((resolve) => {
        let settled = false;
        const ws = new globalThis.WebSocket(wsUrl);
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch {}
          resolve({ tested: true, ok: false, url: wsUrl, error: 'timeout (4s)' });
        }, 4000);
        ws.addEventListener('open', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const ms = Math.round(performance.now() - wt0);
          try { ws.close(); } catch {}
          resolve({ tested: true, ok: true, url: wsUrl, handshake_ms: ms });
        });
        ws.addEventListener('error', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ tested: true, ok: false, url: wsUrl, error: 'WebSocket acilamadi' });
        });
      });
    }

    return { ok: list.length > 0, api_ms: apiMs, cm_count: list.length, sample_cm: sample, outgoing_ws: wsResult };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

const server = http.createServer(async (req, res) => {
  requestCount++;
  const url = new URL(req.url || '/', 'http://localhost');

  if (url.pathname === '/sse') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'X-LiteSpeed-Cache-Control': 'no-cache',
    });
    let seq = 0;
    const iv = setInterval(() => {
      seq++;
      res.write(`data: ${JSON.stringify({ seq, bootId, server_ms: Date.now() })}\n\n`);
      if (seq >= 10) {
        clearInterval(iv);
        res.write('event: done\ndata: ok\n\n');
        res.end();
      }
    }, 200);
    req.on('close', () => clearInterval(iv));
    return;
  }

  if (url.pathname === '/json') {
    const [udpResult, steamResult] = await Promise.all([
      testUdpStun().catch((e) => ({ ok: false, error: String(e) })),
      testSteamCmAndWs(),
    ]);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-LiteSpeed-Cache-Control': 'no-cache',
    });
    res.end(JSON.stringify({
      node_version: process.version,
      boot_id: bootId,
      started_at: startedAt,
      request_count_in_same_process: requestCount,
      persistent_udp_port: persistentBoundPort,
      udp_stun_19302: udpResult,
      steam_cm_and_ws: steamResult,
    }, null, 2));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><html lang="tr"><meta charset="utf-8"><title>Hostinger Business Node.js Testi</title>
<body style="font-family:system-ui;background:#111;color:#eee;max-width:820px;margin:24px auto;padding:0 16px">
<h2>Hostinger Business Web Hosting — Tam Yetenek Testi</h2>
<p>1. butona <b>2 kez</b> bas (<code>boot_id</code> ve <code>persistent_udp_port</code> ayni kalmali), sonra 2. butona bas.</p>
<button onclick="runJson()" style="padding:10px 16px;font-size:15px;cursor:pointer;margin-right:8px">1. Kalıcı Süreç + Giden UDP + Steam WS Testi</button>
<button onclick="runSse()" style="padding:10px 16px;font-size:15px;cursor:pointer">2. SSE Akış / Tamponlama Testi (2 sn)</button>
<pre id="out" style="background:#1d1d1d;padding:14px;border-radius:8px;overflow-x:auto;margin-top:16px">Hazır...</pre>
<script>
const out = document.getElementById('out');
async function runJson(){
  out.textContent = 'Test çalışıyor (UDP 19302 + Steam CM/WSS)...';
  const r = await fetch('/json', { cache: 'no-store' });
  const hcdn = r.headers.get('x-hcdn-cache-status');
  const txt = await r.text();
  out.textContent = (hcdn ? '[UYARI] Hostinger CDN aktif (x-hcdn-cache-status=' + hcdn + ') - bu subdomainde CDN kapatilmali!\\n\\n' : '') + txt;
}
function runSse(){
  out.textContent = 'SSE başladı (her 200 ms bir satır gelmeli)...\\n';
  const t0 = performance.now(), times = [];
  const es = new EventSource('/sse');
  es.onmessage = e => { const dt = Math.round(performance.now()-t0); times.push(dt); out.textContent += '[+'+dt+' ms] '+e.data+'\\n'; };
  es.addEventListener('done', () => {
    es.close();
    const span = times.length > 1 ? times[times.length-1]-times[0] : 0;
    out.textContent += '\\n' + (span >= 1200 ? 'SONUC: GERCEK ZAMANLI SSE ACIK (tamponlama yok!)' : 'SONUC: UYARI - LiteSpeed/CDN yaniti tamponluyor!') + '\\n';
  });
  es.onerror = () => { es.close(); out.textContent += '\\nSSE hatasi!\\n'; };
}
</script></body></html>`);
});

server.listen(PORT, () => {
  console.log(`Hostinger Node probe listening on ${PORT} (bootId=${bootId})`);
});
