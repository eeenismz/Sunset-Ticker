<?php
// Gives the phone a short-lived Soniox key for live translation.
// POST JSON {"pin": "..."} or {"pass": "...", "room": "...", "uid": "..."} (a pass from translator.php)
// -> {"api_key": "...", "expires_at": "...", "region": "us", "terms": [...]} or {"error": "<code>"}.
// The real API key, the PIN and the attempt counter live in a private folder outside the web root
// (see README "Live translation"). PHP 7.4 compatible.

require __DIR__ . '/common.php';

const KEYS_PER_IP = 10;          // keys per address in KEYS_WINDOW
const KEYS_WINDOW = 600;         // 10 minutes
const KEYS_PER_DAY = 120;        // keys for everyone in 24 hours: a ceiling on cost

const KEY_LIFETIME = 60;         // seconds to start a session with the key
const DEFAULT_SESSION = 10800;   // longest single session: 3 hours (Soniox allows 5)
const REGIONS = ['us', 'eu', 'jp', 'in'];

$body = read_request();
$config = load_config();
$ip = client_ip();
// A Soniox key only works in the region of its project, so the phone is told which one to use.
$region = $config['soniox_region'] ?? 'us';

// ---------- PIN or pass, then the key limits ----------
try {
    $db = open_db();
    if (empty($config['soniox_api_key']) || !in_array($region, REGIONS, true) || !pin_is_set($db, $config)) reply(500, ['error' => 'not_configured']);

    if (isset($body['pass'])) {
        // Someone else's wrong PINs on the same Wi-Fi don't stop a translator who already has a pass.
        if (!pass_ok(text($body, 'pass'), text($body, 'room'), text($body, 'uid'))) reply(403, ['error' => 'bad_pass']);
    } else {
        $result = check_pin($db, $config, text($body, 'pin'), $ip);
        if ($result === 'bad_pin') reply(403, ['error' => 'bad_pin']);
        if ($result !== 'ok') reply(429, ['error' => $result]);
    }

    $now = begin($db);
    $tooMany = '';
    if (count_hits($db, 'key', $now - KEYS_WINDOW, $ip) >= KEYS_PER_IP) $tooMany = 'too_many_keys';
    if (count_hits($db, 'key', $now - 86400) >= KEYS_PER_DAY) $tooMany = 'too_many_today';
    if (!$tooMany) add_hit($db, 'key', $ip, $now);
    $db->exec('COMMIT');
} catch (Throwable $e) {
    db_failed($e);
}
if ($tooMany) reply(429, ['error' => $tooMany]);

// ---------- Ask Soniox for the temporary key ----------
$host = $region === 'us' ? 'api.soniox.com' : 'api.' . $region . '.soniox.com';
$ch = curl_init($config['soniox_url'] ?? 'https://' . $host . '/v1/auth/temporary-api-key');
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

// The church words (terms.php, made by build.sh from church-words.md, not in git). A typing mistake in that file must never stop the translation.
function load_terms() {
    $file = __DIR__ . '/terms.php';
    try {
        $terms = is_file($file) ? require $file : [];
    } catch (Throwable $e) {
        error_log('sunset-ticker: terms.php has a mistake: ' . $e->getMessage());
        return [];
    }
    return is_array($terms) ? array_values($terms) : [];
}

reply(200, ['api_key' => $key['api_key'], 'expires_at' => $key['expires_at'] ?? null, 'region' => $region, 'terms' => load_terms()]);
