<?php
// The translator phone's PIN and pass. POST JSON, answers JSON, errors are {"error": "<code>"}:
//   {"action":"verify", pin, room, uid}  -> {"pass": "..."}   the phone typed the PIN
//   {"action":"check", pass, room, uid}  -> {"ok": true}      the laptop asks if a pass is real
//   {"action":"forgot"}                  -> {"sent": true}    a new PIN goes to the owner's Telegram
// PHP 7.4 compatible.
require __DIR__ . '/common.php';

const RESET_GAP = 600;           // one new PIN per 10 minutes
const RESETS_PER_DAY = 3;        // and 3 per rolling 24 hours, for everyone together
const RESET_RETRY = 60;          // after a failed send (or while one is running)

$body = read_request();
$config = load_config();
try {
    switch (text($body, 'action')) {
        case 'verify': verify($config, text($body, 'pin'), text($body, 'room'), text($body, 'uid')); break;
        case 'check': check(text($body, 'pass'), text($body, 'room'), text($body, 'uid')); break;
        case 'forgot': forgot($config); break;
    }
} catch (Throwable $e) {
    db_failed($e);
}
reply(400, ['error' => 'bad_request']);

function verify($config, $pin, $room, $uid) {
    if (!valid_room_uid($room, $uid)) reply(400, ['error' => 'bad_request']);
    $db = open_db();
    if (empty($config['soniox_api_key']) || !pin_is_set($db, $config)) reply(500, ['error' => 'not_configured']);
    $result = check_pin($db, $config, $pin, client_ip());
    if ($result === 'bad_pin') reply(403, ['error' => 'bad_pin']);
    if ($result !== 'ok') reply(429, ['error' => $result]);
    reply(200, ['pass' => make_pass($db, $room, $uid)]);
}

function check($pass, $room, $uid) {
    if (!pass_ok($pass, $room, $uid)) reply(403, ['error' => 'bad_pass']);
    reply(200, ['ok' => true]);
}

function forgot($config) {
    if (empty($config['telegram_bot_token']) || empty($config['telegram_chat_id'])) {
        reply(500, ['error' => 'telegram_not_configured']);
    }
    // Book the attempt first, so of several calls at once only one gets through.
    $db = open_db();
    $now = begin($db);
    $wait = reset_wait($db, $now);
    $id = $wait > 0 ? null : add_hit($db, 'reset_try', '', $now);
    $db->exec('COMMIT');
    if ($wait > 0) reply(429, ['error' => 'too_soon', 'wait' => $wait]);

    // Send first, save after (and without holding the lock): if the message doesn't arrive, the old PIN still works.
    $pin = sprintf('%06d', random_int(0, 999999));
    if (!send_telegram($config, $pin)) reply(502, ['error' => 'telegram_failed']);
    $hash = password_hash($pin, PASSWORD_DEFAULT);

    begin($db);
    $db->prepare("INSERT OR REPLACE INTO settings VALUES ('pin_hash_next', ?)")->execute([$hash]);
    $db->prepare("UPDATE hits SET kind = 'reset' WHERE rowid = ? AND kind = 'reset_try'")->execute([$id]);
    // The old PIN keeps working until this one is used (check_pin).
    // Whoever locked themselves out guessing the old PIN can type the new one straight away.
    $db->exec("DELETE FROM hits WHERE kind = 'wrong'");
    $db->exec('COMMIT');
    reply(200, ['sent' => true]);
}

// Seconds until a reset is allowed again, 0 = now.
function reset_wait($db, $now) {
    $wait = 0;
    $last = $db->query("SELECT MAX(at) FROM hits WHERE kind = 'reset_try'")->fetchColumn();
    if ($last !== null) $wait = max($wait, $last + RESET_RETRY - $now);
    $resets = $db->query("SELECT at FROM hits WHERE kind = 'reset' ORDER BY at DESC")->fetchAll(PDO::FETCH_COLUMN);
    if ($resets) $wait = max($wait, $resets[0] + RESET_GAP - $now);
    if (count($resets) >= RESETS_PER_DAY) $wait = max($wait, $resets[RESETS_PER_DAY - 1] + 86401 - $now);
    return (int) $wait;
}

function send_telegram($config, $pin) {
    // The address contains the bot token, so it must never end up in a log.
    $ch = curl_init(($config['telegram_url'] ?? 'https://api.telegram.org') . '/bot' . $config['telegram_bot_token'] . '/sendMessage');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 10,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode([
            'chat_id' => $config['telegram_chat_id'],
            'text' => "Sunset Ticker: the new translation PIN is $pin\n\n"
                . "The old PIN works until someone uses this new one. After that, every translator signs in again with the new PIN.\n\n"
                . "Nobody asked for it? Then ignore this message: nothing changes.",
        ]),
    ]);
    $raw = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $errno = curl_errno($ch);
    curl_close($ch);
    $answer = json_decode((string) $raw, true);
    if ($status === 200 && is_array($answer) && ($answer['ok'] ?? false) === true) return true;
    error_log("sunset-ticker: Telegram message failed: HTTP $status, curl $errno");
    return false;
}
