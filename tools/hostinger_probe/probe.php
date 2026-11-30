<?php
// Hostinger Paylaşımlı / Cloud Hosting Yetenek Testi (Yalnızca Hostinger, 3. parti üyelik yok)
// 1) Giden ham UDP açık mı? (port 19302 STUN Binding Request - DNS portu 53 dışında gerçek UDP testi)
// 2) Steam CM WebSocket listesi çekilebiliyor mu?
// 3) LiteSpeed SSE / HTTP akışını tamponlamadan (<50 ms) anında gönderiyor mu?

$mode = $_GET['mode'] ?? 'ui';

if ($mode === 'sse') {
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-cache, no-transform');
    header('X-Accel-Buffering: no');
    header('X-LiteSpeed-Cache-Control: no-cache');
    @ini_set('zlib.output_compression', '0');
    @ini_set('output_buffering', 'off');
    while (ob_get_level() > 0) {
        @ob_end_flush();
    }
    ob_implicit_flush(true);

    // İlk 2 KB dolgu bazı proxy tamponlarını tetiklemek için isteğe bağlıdır; önce saf test yapıyoruz.
    for ($i = 1; $i <= 10; $i++) {
        $payload = json_encode([
            'seq' => $i,
            'server_ms' => (int) round(microtime(true) * 1000),
        ]);
        echo "data: {$payload}\n\n";
        @flush();
        usleep(200000); // 200 ms
    }
    echo "event: done\ndata: ok\n\n";
    @flush();
    exit;
}

if ($mode === 'json') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');

    $result = [
        'php_version' => PHP_VERSION,
        'sapi' => PHP_SAPI,
        'server_software' => $_SERVER['SERVER_SOFTWARE'] ?? 'unknown',
        'max_execution_time' => (int) ini_get('max_execution_time'),
        'ext_sockets' => extension_loaded('sockets'),
        'ext_curl' => extension_loaded('curl'),
        'udp_stun_19302' => test_udp_stun('stun.l.google.com', 19302),
        'steam_cm_api' => test_steam_cm_api(),
    ];
    echo json_encode($result, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    exit;
}

function test_udp_stun(string $host, int $port): array {
    $ip = @gethostbyname($host);
    if (!$ip || $ip === $host) {
        return ['ok' => false, 'error' => "DNS cozumlenemedi: {$host}"];
    }
    $txid = random_bytes(12);
    // RFC 5389 STUN Binding Request: Type 0x0001, Len 0x0000, Magic Cookie 0x2112A442, 12-byte TxID
    $pkt = "\x00\x01\x00\x00\x21\x12\xA4\x42" . $txid;

    $errno = 0;
    $errstr = '';
    $t0 = microtime(true);
    $sock = @stream_socket_client("udp://{$ip}:{$port}", $errno, $errstr, 2);
    if (!$sock) {
        return ['ok' => false, 'ip' => $ip, 'port' => $port, 'error' => "stream_socket_client hatasi ({$errno}): {$errstr}"];
    }
    stream_set_timeout($sock, 2);
    $written = @fwrite($sock, $pkt);
    if ($written !== strlen($pkt)) {
        fclose($sock);
        return ['ok' => false, 'ip' => $ip, 'port' => $port, 'error' => 'UDP fwrite basarisiz (muhtemelen firewall engeli)'];
    }
    $resp = @fread($sock, 512);
    $meta = stream_get_meta_data($sock);
    fclose($sock);
    $rttMs = round((microtime(true) - $t0) * 1000, 1);

    if ($resp !== false && strlen($resp) >= 20 && substr($resp, 0, 2) === "\x01\x01" && substr($resp, 8, 12) === $txid) {
        return [
            'ok' => true,
            'ip' => $ip,
            'port' => $port,
            'rtt_ms' => $rttMs,
            'bytes' => strlen($resp),
            'note' => 'GIDEN HAM UDP ACIK! (STUN Binding Success alindi)',
        ];
    }
    return [
        'ok' => false,
        'ip' => $ip,
        'port' => $port,
        'rtt_ms' => $rttMs,
        'timed_out' => $meta['timed_out'] ?? false,
        'bytes' => is_string($resp) ? strlen($resp) : 0,
        'note' => 'UDP yaniti gelmedi (Hostinger guvenlik duvari giden UDP paketlerini dusuruyor olabilir)',
    ];
}

function test_steam_cm_api(): array {
    $url = 'https://api.steampowered.com/ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets';
    $t0 = microtime(true);
    $ctx = stream_context_create(['http' => ['timeout' => 5, 'ignore_errors' => true]]);
    $body = @file_get_contents($url, false, $ctx);
    $rttMs = round((microtime(true) - $t0) * 1000, 1);
    if ($body === false) {
        return ['ok' => false, 'rtt_ms' => $rttMs, 'error' => 'HTTPS istegi basarisiz'];
    }
    $json = json_decode($body, true);
    $list = $json['response']['serverlist'] ?? [];
    return [
        'ok' => count($list) > 0,
        'rtt_ms' => $rttMs,
        'cm_count' => count($list),
        'sample_cm' => $list[0]['endpoint'] ?? null,
    ];
}
?>
<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <title>Hostinger Yetenek Testi (UDP + SSE + Steam CM)</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 780px; margin: 24px auto; padding: 0 16px; background: #111; color: #eee; }
    button { padding: 10px 16px; font-size: 15px; cursor: pointer; margin-right: 8px; }
    pre { background: #1d1d1d; padding: 14px; border-radius: 8px; overflow-x: auto; line-height: 1.45; }
  </style>
</head>
<body>
  <h2>Hostinger Yetenek Testi (Sıfır Cloudflare / Sıfır 3. Parti)</h2>
  <p>Bu sayfa Hostinger hesabının giden ham UDP, Steam CM API ve anlık SSE akışını destekleyip desteklemediğini ölçer.</p>
  <button onclick="runJson()">1. UDP + Steam CM Testi</button>
  <button onclick="runSse()">2. SSE Akış / Tamponlama Testi (2 sn)</button>
  <pre id="out">Hazır...</pre>
  <script>
    const out = document.getElementById('out');
    async function runJson() {
      out.textContent = 'Test çalışıyor...';
      const r = await fetch('?mode=json', { cache: 'no-store' });
      out.textContent = await r.text();
    }
    function runSse() {
      out.textContent = 'SSE başlatıldı (her 200 ms bir satır gelmeli)...\n';
      const t0 = performance.now();
      const times = [];
      const es = new EventSource('?mode=sse');
      es.onmessage = (e) => {
        const dt = Math.round(performance.now() - t0);
        times.push(dt);
        out.textContent += `[+${dt} ms] ${e.data}\n`;
      };
      es.addEventListener('done', () => {
        es.close();
        const span = times.length > 1 ? times[times.length - 1] - times[0] : 0;
        const verdict = span >= 1200
          ? 'SONUC: GERCEK ZAMANLI SSE CALISIYOR (tamponlama yok!)'
          : 'SONUC: UYARI - LiteSpeed yaniti tamponlayip toplu gonderdi (canli akisa uygun degil)!';
        out.textContent += '\n' + verdict + '\n';
      });
      es.onerror = () => {
        es.close();
        out.textContent += '\nSSE baglanti hatasi!\n';
      };
    }
  </script>
</body>
</html>
