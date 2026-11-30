// Hostinger Node.js Web App Yetenek Testi (Sıfır bağımlılık, sıfır Cloudflare, sıfır 3. parti)
// Testler:
//   1) Süreç RAM'de kalıcı mı? (bootId + requestCount — 105 sn kesintisiz SSE devri için şart)
//   2) Giden ham UDP (dgram -> port 19302 STUN) açık mı?
//   3) LiteSpeed proxy chunked/SSE akışını tamponlamadan (<50 ms) iletiyor mu?

import http from 'node:http';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';

const PORT = Number(process.env.PORT || 3000);
const bootId = crypto.randomBytes(4).toString('hex');
const startedAt = new Date().toISOString();
let requestCount = 0;

// Uzun ömürlü süreçte UDP soketini RAM'de tutma testi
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
        note: 'UDP yaniti gelmedi (Hostinger firewall giden UDP paketlerini engelliyor olabilir)',
      });
    }, 2000);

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
    let udpResult;
    try {
      udpResult = await testUdpStun();
    } catch (e) {
      udpResult = { ok: false, error: String(e) };
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      node_version: process.version,
      boot_id: bootId,
      started_at: startedAt,
      request_count_in_same_process: requestCount,
      persistent_udp_port: persistentBoundPort,
      udp_stun_19302: udpResult,
    }, null, 2));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="tr"><meta charset="utf-8"><title>Hostinger Node.js Probe</title>
<body style="font-family:system-ui;background:#111;color:#eee;max-width:780px;margin:24px auto;padding:0 16px">
<h2>Hostinger Node.js Yetenek Testi (Sıfır Cloudflare)</h2>
<button onclick="runJson()">1. Kalıcı Süreç + Giden UDP Testi (2 kez bas!)</button>
<button onclick="runSse()">2. SSE Tamponlama Testi (2 sn)</button>
<pre id="out" style="background:#1d1d1d;padding:14px;border-radius:8px">Hazır...</pre>
<script>
const out = document.getElementById('out');
async function runJson(){
  out.textContent = 'Çalışıyor...';
  const r = await fetch('/json', { cache: 'no-store' });
  out.textContent = await r.text();
}
function runSse(){
  out.textContent = 'SSE başladı...\\n';
  const t0 = performance.now(), times = [];
  const es = new EventSource('/sse');
  es.onmessage = e => { const dt = Math.round(performance.now()-t0); times.push(dt); out.textContent += '[+'+dt+' ms] '+e.data+'\\n'; };
  es.addEventListener('done', () => {
    es.close();
    const span = times.length > 1 ? times[times.length-1]-times[0] : 0;
    out.textContent += '\\n' + (span >= 1200 ? 'SONUC: GERCEK ZAMANLI SSE ACIK!' : 'SONUC: UYARI - LiteSpeed tamponluyor!') + '\\n';
  });
  es.onerror = () => { es.close(); out.textContent += '\\nSSE hatasi!\\n'; };
}
</script></body></html>`);
});

server.listen(PORT, () => {
  console.log(`Hostinger Node probe listening on ${PORT} (bootId=${bootId})`);
});
