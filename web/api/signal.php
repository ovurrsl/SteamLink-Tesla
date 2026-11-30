<?php
declare(strict_types=1);

// Hostinger Business WebRTC Sinyalleşme API'si (Beyaz Şapkalı Güvenlik Sertleştirmeli)
// - Video/ses/kontrol verisi buradan GEÇMEZ; yalnızca kısa ömürlü SDP/ICE ve PC listesi taşır.
// - Path Traversal engeli: room_id ve host_id yalnızca ^[a-f0-9]{16,32}$ kabul eder.
// - HMAC-SHA256 + ±30 sn Replay Koruması + Timing-Safe hash_equals().
// - Web dışı / .htaccess korumalı dizinde 120 sn TTL ile saklanır.

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

// Kurulumda değiştirilecek paylaşılan gizli anahtar (veya env/config.php'den okunur)
$SECRET = getenv('STEAMLINK_SIGNAL_SECRET') ?: 'CHANGE_ME_TO_32_BYTE_RANDOM_HEX';
$DATA_DIR = __DIR__ . '/_signal_data';

if (!is_dir($DATA_DIR)) {
    @mkdir($DATA_DIR, 0700, true);
    @file_put_contents($DATA_DIR . '/.htaccess', "Require all denied\nDeny from all\n");
}

function fail(int $code, string $msg): never {
    http_response_code($code);
    echo json_encode(['ok' => false, 'error' => $msg], JSON_UNESCAPED_UNICODE);
    exit;
}

// Basit IP bazlı hız sınırı (dakikada en fazla 120 istek)
$ipHash = hash('sha256', $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
$rlFile = "{$DATA_DIR}/rl_{$ipHash}.json";
$now = time();
$rl = is_file($rlFile) ? (json_decode((string) @file_get_contents($rlFile), true) ?: []) : [];
$rl = array_values(array_filter($rl, static fn($t) => is_int($t) && ($now - $t) < 60));
if (count($rl) >= 120) {
    fail(429, 'Too many requests');
}
$rl[] = $now;
@file_put_contents($rlFile, json_encode($rl), LOCK_EX);

// Süresi dolmuş (>120 sn) sinyalleşme dosyalarını temizle
foreach (glob("{$DATA_DIR}/room_*.json") ?: [] as $f) {
    if ($now - (int) @filemtime($f) > 120) {
        @unlink($f);
    }
}

$action = $_GET['action'] ?? '';
$rawBody = file_get_contents('php://input') ?: '';
if (strlen($rawBody) > 65536) {
    fail(413, 'Payload too large');
}

// HMAC-SHA256 + ±30 sn Replay Koruması
$ts = (int) ($_SERVER['HTTP_X_TIMESTAMP'] ?? 0);
$sig = (string) ($_SERVER['HTTP_X_SIGNATURE'] ?? '');
if (abs($now - $ts) > 30) {
    fail(401, 'Expired timestamp');
}
$expectedSig = hash_hmac('sha256', "{$ts}|{$action}|{$rawBody}", $SECRET);
if (!hash_equals($expectedSig, $sig)) {
    fail(403, 'Invalid signature');
}

$body = $rawBody !== '' ? json_decode($rawBody, true) : [];
if (!is_array($body)) {
    fail(400, 'Invalid JSON');
}

if ($action === 'host_heartbeat') {
    $hostId = (string) ($body['host_id'] ?? '');
    $hostName = preg_replace('/[^a-zA-Z0-9._-]/', '', (string) ($body['host_name'] ?? 'PC'));
    if (!preg_match('/^[a-f0-9]{16,32}$/', $hostId)) {
        fail(400, 'Invalid host_id');
    }
    $hostsFile = "{$DATA_DIR}/hosts.json";
    $hosts = is_file($hostsFile) ? (json_decode((string) @file_get_contents($hostsFile), true) ?: []) : [];
    $hosts = array_filter($hosts, static fn($h) => ($now - (int) ($h['ts'] ?? 0)) < 45);
    $hosts[$hostId] = ['host_id' => $hostId, 'name' => substr($hostName, 0, 32), 'ts' => $now];
    @file_put_contents($hostsFile, json_encode($hosts), LOCK_EX);
    echo json_encode(['ok' => true]);
    exit;
}

if ($action === 'list_hosts') {
    $hostsFile = "{$DATA_DIR}/hosts.json";
    $hosts = is_file($hostsFile) ? (json_decode((string) @file_get_contents($hostsFile), true) ?: []) : [];
    $hosts = array_values(array_filter($hosts, static fn($h) => ($now - (int) ($h['ts'] ?? 0)) < 45));
    echo json_encode(['ok' => true, 'hosts' => $hosts]);
    exit;
}

if ($action === 'push' || $action === 'pull') {
    $roomId = (string) ($body['room_id'] ?? $_GET['room_id'] ?? '');
    if (!preg_match('/^[a-f0-9]{32}$/', $roomId)) {
        fail(400, 'Invalid room_id');
    }
    $roomFile = "{$DATA_DIR}/room_{$roomId}.json";
    $room = is_file($roomFile) ? (json_decode((string) @file_get_contents($roomFile), true) ?: []) : ['offer' => null, 'answer' => null, 'ice' => []];

    if ($action === 'push') {
        $type = (string) ($body['type'] ?? '');
        if ($type === 'offer' || $type === 'answer') {
            $room[$type] = $body['payload'] ?? null;
        } elseif ($type === 'ice') {
            if (count($room['ice']) < 64) {
                $room['ice'][] = $body['payload'] ?? null;
            }
        } else {
            fail(400, 'Invalid signal type');
        }
        @file_put_contents($roomFile, json_encode($room), LOCK_EX);
        echo json_encode(['ok' => true]);
        exit;
    }

    echo json_encode(['ok' => true, 'room' => $room]);
    exit;
}

fail(400, 'Unknown action');
