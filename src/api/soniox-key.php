<?php
// Gives the phone a short-lived Soniox key for live translation.
// POST JSON {"pin": "..."} -> {"api_key": "...", "expires_at": "..."} or {"error": "<code>"}.
// The real API key, the PIN and the attempt counter live in a private folder outside the web root
// (see README "Live translation"). PHP 7.4 compatible.

const DEFAULT_CONFIG = '/var/www/sunset-ticker-private/config.php';

const WRONG_PER_IP = 5;          // wrong PINs per address in WRONG_WINDOW
const WRONG_TOTAL = 50;          // wrong PINs from everyone in WRONG_WINDOW (stops guessing from many addresses)
const WRONG_WINDOW = 900;        // 15 minutes
const KEYS_PER_IP = 10;          // keys per address in KEYS_WINDOW
const KEYS_WINDOW = 600;         // 10 minutes
const KEYS_PER_DAY = 60;         // keys for everyone in 24 hours: a ceiling on cost

const KEY_LIFETIME = 60;         // seconds to start a session with the key
const DEFAULT_SESSION = 7200;    // longest single session: 2 hours

ini_set('display_errors', '0');  // a PHP warning must never leak a path or a value
header('Content-Type: application/json');
header('Cache-Control: no-store');

function reply($status, $data) {
    http_response_code($status);
    echo json_encode($data);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    reply(405, ['error' => 'method']);
}
// A JSON content type can't be sent from another website without a CORS permission we never give.
if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) reply(415, ['error' => 'type']);

$body = json_decode((string) file_get_contents('php://input', false, null, 0, 1000), true);
$pin = is_array($body) && isset($body['pin']) && is_string($body['pin']) ? $body['pin'] : '';

$configFile = getenv('SUNSET_CONFIG') ?: DEFAULT_CONFIG;
$config = is_readable($configFile) ? require $configFile : null;
if (!is_array($config) || empty($config['soniox_api_key']) || strlen((string) ($config['pin'] ?? '')) < 6) {
    reply(500, ['error' => 'not_configured']);
}

// Cloudflare puts the visitor's address in this header; REMOTE_ADDR is then Cloudflare itself.
$ip = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? $_SERVER['REMOTE_ADDR'];

// ---------- Rate limit + PIN check ----------
// One locked transaction, so parallel guesses can't slip past the count.
try {
    $db = new PDO('sqlite:' . dirname($configFile) . '/limits.sqlite');
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->exec('PRAGMA busy_timeout = 3000');
    $db->exec('CREATE TABLE IF NOT EXISTS hits (kind TEXT, ip TEXT, at INTEGER)');
    $db->exec('BEGIN IMMEDIATE');
    $now = time();
    $db->exec('DELETE FROM hits WHERE at < ' . ($now - 86400));

    $count = function ($kind, $seconds, $onlyIp) use ($db, $now, $ip) {
        $q = $db->prepare('SELECT COUNT(*) FROM hits WHERE kind = ? AND at > ?' . ($onlyIp ? ' AND ip = ?' : ''));
        $q->execute($onlyIp ? [$kind, $now - $seconds, $ip] : [$kind, $now - $seconds]);
        return (int) $q->fetchColumn();
    };

    if ($count('wrong', WRONG_WINDOW, true) >= WRONG_PER_IP || $count('wrong', WRONG_WINDOW, false) >= WRONG_TOTAL) {
        $result = 'too_many_pins';
    } elseif (!hash_equals((string) $config['pin'], $pin)) {
        $result = 'bad_pin';
    } elseif ($count('key', KEYS_WINDOW, true) >= KEYS_PER_IP || $count('key', 86400, false) >= KEYS_PER_DAY) {
        $result = 'too_many_keys';
    } else {
        $result = 'ok';
    }
    if ($result === 'ok' || $result === 'bad_pin') {
        $db->prepare('INSERT INTO hits VALUES (?, ?, ?)')->execute([$result === 'ok' ? 'key' : 'wrong', $ip, $now]);
    }
    $db->exec('COMMIT');
} catch (Exception $e) {
    // No counter means no protection, so refuse instead of handing out keys.
    error_log('sunset-ticker: rate limit database failed: ' . $e->getMessage());
    reply(500, ['error' => 'not_configured']);
}
if ($result === 'bad_pin') reply(403, ['error' => 'bad_pin']);
if ($result !== 'ok') reply(429, ['error' => $result]);

// ---------- Ask Soniox for the temporary key ----------
$ch = curl_init($config['soniox_url'] ?? 'https://api.soniox.com/v1/auth/temporary-api-key');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 10,
    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $config['soniox_api_key'], 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS => json_encode([
        'usage_type' => 'transcribe_websocket',
        'expires_in_seconds' => KEY_LIFETIME,
        'single_use' => true,
        'max_session_duration_seconds' => (int) ($config['max_session_seconds'] ?? DEFAULT_SESSION),
        'client_reference_id' => 'sunset-ticker',
    ]),
]);
$raw = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

$key = json_decode((string) $raw, true);
if ($status !== 201 || empty($key['api_key'])) {
    // Only the type goes to the log and only a code to the phone.
    error_log('sunset-ticker: Soniox key request failed: HTTP ' . $status . ' ' . ($key['error_type'] ?? ''));
    reply(500, ['error' => $status === 402 ? 'no_credit' : 'soniox']);
}
reply(200, ['api_key' => $key['api_key'], 'expires_at' => $key['expires_at'] ?? null]);
