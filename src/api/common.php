<?php
// Shared by soniox-key.php and translator.php. Only constants and functions:
// opened directly in a browser it prints nothing and does nothing. PHP 7.4 compatible.

const DEFAULT_CONFIG = '/var/www/sunset-ticker-private/config.php';

const WRONG_PER_IP = 5;          // wrong PINs per address in WRONG_WINDOW
const WRONG_TOTAL = 50;          // wrong PINs from everyone in WRONG_WINDOW (stops guessing from many addresses)
const WRONG_WINDOW = 900;        // 15 minutes

const PASS_LIFETIME = 43200;     // a translator pass works for 12 hours

function reply($status, $data) {
    http_response_code($status);
    echo json_encode($data);
    exit;
}

// Sends the headers, refuses anything but a JSON POST and returns the body as an array.
function read_request() {
    ini_set('display_errors', '0');  // a PHP warning must never leak a path or a value
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        header('Allow: POST');
        reply(405, ['error' => 'method']);
    }
    // A JSON content type can't be sent from another website without a CORS permission we never give.
    if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) reply(415, ['error' => 'type']);
    $body = json_decode((string) file_get_contents('php://input', false, null, 0, 1000), true);
    return is_array($body) ? $body : [];
}

// A text value from the body, or '' (so arrays and numbers never reach the checks).
function text($body, $key) {
    return isset($body[$key]) && is_string($body[$key]) ? $body[$key] : '';
}

function config_file() {
    return getenv('SUNSET_CONFIG') ?: DEFAULT_CONFIG;
}

function load_config() {
    $file = config_file();
    $config = is_readable($file) ? require $file : null;
    return is_array($config) ? $config : [];
}

// Cloudflare puts the visitor's address in this header; REMOTE_ADDR is then Cloudflare itself.
function client_ip() {
    return $_SERVER['HTTP_CF_CONNECTING_IP'] ?? $_SERVER['REMOTE_ADDR'];
}

// limits.sqlite sits next to config.php. `hits` counts attempts; `settings` holds the PIN hash
// (after a reset) and the secret that signs passes.
function open_db() {
    $file = dirname(config_file()) . '/limits.sqlite';
    $db = new PDO('sqlite:' . $file);
    @chmod($file, 0600);
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->exec('PRAGMA busy_timeout = 3000');
    $db->exec('CREATE TABLE IF NOT EXISTS hits (kind TEXT, ip TEXT, at INTEGER)');
    $db->exec('CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT)');
    return $db;
}

// Takes the write lock, so parallel requests can't slip past a count, and drops old rows.
function begin($db) {
    $db->exec('BEGIN IMMEDIATE');
    $now = time();
    $db->exec('DELETE FROM hits WHERE at < ' . ($now - 86400));
    return $now;
}

function count_hits($db, $kind, $since, $ip = null) {
    $q = $db->prepare('SELECT COUNT(*) FROM hits WHERE kind = ? AND at > ?' . ($ip === null ? '' : ' AND ip = ?'));
    $q->execute($ip === null ? [$kind, $since] : [$kind, $since, $ip]);
    return (int) $q->fetchColumn();
}

// Returns the new row's id.
function add_hit($db, $kind, $ip, $now) {
    $db->prepare('INSERT INTO hits VALUES (?, ?, ?)')->execute([$kind, $ip, $now]);
    return $db->lastInsertId();
}

function setting($db, $name) {
    $q = $db->prepare('SELECT value FROM settings WHERE name = ?');
    $q->execute([$name]);
    $value = $q->fetchColumn();
    return $value === false ? null : $value;
}

// A PIN made by "forgot" (pin_hash_next) replaces the current one the first time it is used, not before:
// anyone can press Forgot PIN, and that alone must not lock the church out.
function pin_is_set($db, $config) {
    return setting($db, 'pin_hash') !== null || setting($db, 'pin_hash_next') !== null || strlen((string) ($config['pin'] ?? '')) >= 6;
}

// 'ok', 'bad_pin' or 'too_many_pins'. The try is counted as wrong before the PIN is compared and
// taken back if it was right: parallel guesses can't slip past, and the slow hash runs without the lock.
function check_pin($db, $config, $pin, $ip) {
    $now = begin($db);
    if (count_hits($db, 'wrong', $now - WRONG_WINDOW, $ip) >= WRONG_PER_IP
        || count_hits($db, 'wrong', $now - WRONG_WINDOW) >= WRONG_TOTAL) {
        $db->exec('COMMIT');
        return 'too_many_pins';
    }
    $id = add_hit($db, 'wrong', $ip, $now);
    $db->exec('COMMIT');

    $hash = setting($db, 'pin_hash');
    $next = setting($db, 'pin_hash_next'); // read before the slow check: another phone may use the new PIN meanwhile
    $old = (string) ($config['pin'] ?? '');
    $right = $hash !== null ? password_verify($pin, $hash) : (strlen($old) >= 6 && hash_equals($old, $pin));
    if (!$right) {
        $right = $next !== null && password_verify($pin, $next);
        if ($right) use_new_pin($db, $next);
    }
    if (!$right) return 'bad_pin';
    $db->prepare("DELETE FROM hits WHERE rowid = ? AND kind = 'wrong' AND ip = ?")->execute([$id, $ip]);
    return 'ok';
}

// First use of a new PIN: the old PIN stops working, and so does every pass given out before.
function use_new_pin($db, $hash) {
    $db->exec('BEGIN IMMEDIATE');
    // Checked again under the lock: two phones may type the new PIN at once, and only the first may end the passes.
    if (setting($db, 'pin_hash_next') === $hash) {
        $db->prepare("INSERT OR REPLACE INTO settings VALUES ('pin_hash', ?)")->execute([$hash]);
        $db->exec("DELETE FROM settings WHERE name IN ('pin_hash_next', 'pass_secret')");
    }
    $db->exec('COMMIT');
}

// ---------- Passes: "<expiry>.<signature>", tied to one room and one phone ----------

function valid_room_uid($room, $uid) {
    return preg_match('/^[0-9]{6}$/D', $room) && preg_match('/^[A-Za-z0-9_-]{1,128}$/D', $uid);
}

function sign_pass($secret, $room, $uid, $expires) {
    return hash_hmac('sha256', "translator|$room|$uid|$expires", $secret);
}

function make_pass($db, $room, $uid) {
    // OR IGNORE: if two requests make the first secret at once, both end up using the same one.
    $db->prepare("INSERT OR IGNORE INTO settings VALUES ('pass_secret', ?)")->execute([bin2hex(random_bytes(32))]);
    $expires = time() + PASS_LIFETIME;
    return $expires . '.' . sign_pass(setting($db, 'pass_secret'), $room, $uid, $expires);
}

// Bad passes are not counted: a 256-bit signature can't be guessed, and a counter would let
// someone in the audience use up the laptop's tries and lock the real translator out.
function pass_ok($pass, $room, $uid) {
    if (!valid_room_uid($room, $uid) || !preg_match('/^([0-9]{10})\.([0-9a-f]{64})$/D', $pass, $m)) return false;
    if ((int) $m[1] <= time()) return false;
    $secret = setting(open_db(), 'pass_secret');
    return $secret !== null && hash_equals(sign_pass($secret, $room, $uid, $m[1]), $m[2]);
}

// The database is the only protection, so when it fails refuse everything.
function db_failed($e) {
    error_log('sunset-ticker: private database failed: ' . $e->getMessage());
    reply(500, ['error' => 'not_configured']);
}
