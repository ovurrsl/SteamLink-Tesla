import http from 'node:http';

export function createStatusServer(getState) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(getState()));
      return;
    }
    const state = getState();
    const lines = (state.logs || []).map((line) => escapeHtml(line)).join('\n');
    const pin = state.approvalPin
      ? `<p class="pin">Onay PIN: <strong>${escapeHtml(state.approvalPin)}</strong></p>`
      : '<p>Bekleyen cihaz onayı yok.</p>';
    const claim = state.claimCode
      ? `<p class="pin">Hesaba bağlama kodu: <strong>${escapeHtml(state.claimCode)}</strong></p><p>${escapeHtml(state.claimUrl || '')}</p>`
      : '';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><title>Steam Link köprü</title>
<style>
body{font:16px/1.45 system-ui,sans-serif;background:#0e1620;color:#e8eef5;margin:0;padding:24px}
h1{font-size:22px} code{color:#8fd0ff} .pin{font-size:28px}
pre{white-space:pre-wrap;background:#091018;padding:12px;border-radius:8px}
</style></head><body>
<h1>Steam Link köprü durumu</h1>
<p>Steam: <strong>${state.steamFound ? 'görünüyor' : 'henüz yok'}</strong>
 · Yayın: <strong>${escapeHtml(state.stream || 'yok')}</strong></p>
<p>TURN UDP <code>${state.turnUdp ?? '—'}</code> TCP <code>${state.turnTcp ?? '—'}</code>
 · UPnP: <strong>${state.portMapOk ? 'oldu' : 'olmadı'}</strong></p>
${pin}
${claim}
<p>Genel IPv4: <code>${escapeHtml(state.publicIp || 'yok')}</code></p>
<pre>${lines || 'Henüz günlük yok.'}</pre>
</body></html>`);
  });
  return server;
}

export function listenStatus(getState, port = 47989) {
  const server = createStatusServer(getState);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : port });
    });
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
