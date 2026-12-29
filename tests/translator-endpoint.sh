#!/bin/sh
# Tests src/api/translator.php (and passes in soniox-key.php) with a mock Telegram and Soniox.
# Nothing leaves this Mac.   Usage: tests/translator-endpoint.sh   Needs php with curl + pdo_sqlite, and sqlite3.
cd "$(dirname "$0")/.."
D=$(mktemp -d); fail=0; pids=
trap 'kill $pids 2>/dev/null; rm -rf "$D"' EXIT
port() { php -r '$s = stream_socket_server("tcp://127.0.0.1:0"); echo substr(strrchr(stream_socket_get_name($s, false), ":"), 1);'; }
cat > "$D/mock.php" <<'M'
<?php
// Soniox, or Telegram for /bot<token>/sendMessage. Files in this folder switch the behaviour.
$body = file_get_contents('php://input');
if (strpos($_SERVER['REQUEST_URI'], '/bot') === 0) {
    file_put_contents(__DIR__ . '/telegram.log', $_SERVER['REQUEST_URI'] . ' ' . $body . "\n", FILE_APPEND);
    if (is_file(__DIR__ . '/slow')) sleep(2);
    if (is_file(__DIR__ . '/tg403')) { http_response_code(403); exit('{"ok":false}'); }
    exit(is_file(__DIR__ . '/tgnotok') ? '{"ok":false}' : '{"ok":true}');
}
http_response_code(201);
echo '{"api_key":"temp_test","expires_at":"2030-01-01T00:00:00Z"}';
M
MOCK=$(port)
conf() { cat > "$D/config.php" <<C
<?php return ['soniox_api_key'=>'REAL_TEST_KEY','pin'=>'$1','soniox_url'=>'http://127.0.0.1:$MOCK/','telegram_bot_token'=>'$2','telegram_chat_id'=>'CHAT_4242','telegram_url'=>'http://127.0.0.1:$MOCK'];
C
}
conf 246810 TG_SECRET
php -S 127.0.0.1:$MOCK "$D/mock.php" >/dev/null 2>&1 & pids="$pids $!"
# php -S answers one request at a time, so parallel calls go to four servers on the same private folder.
ports=
for i in 1 2 3 4; do
  p=$(port); ports="$ports $p"
  SUNSET_CONFIG="$D/config.php" php -d log_errors=1 -d error_log="$D/php.log" -S 127.0.0.1:$p -t src >/dev/null 2>&1 & pids="$pids $!"
done
set -- $ports; P1=$1; P2=$2
sleep 1
call() { curl -s -w ' %{http_code}' -H 'Content-Type: application/json' -H "CF-Connecting-IP: $3" -d "$2" "http://127.0.0.1:${4:-$P1}/api/$1.php" | tee -a "$D/answers.log"; }
verify() { call translator "{\"action\":\"verify\",\"pin\":\"$1\",\"room\":\"123456\",\"uid\":\"phoneA\"}" "$2" "$3"; }
checkp() { call translator "{\"action\":\"check\",\"pass\":\"$1\",\"room\":\"$2\",\"uid\":\"$3\"}" 5.5.5.5; }
key() { call soniox-key "{\"pass\":\"$1\",\"room\":\"$2\",\"uid\":\"$3\"}" "$4"; }
forgot() { call translator '{"action":"forgot"}' 7.7.7.7 "$1"; }
passof() { echo "$1" | sed -n 's/.*"pass":"\([^"]*\)".*/\1/p'; }
lastpin() { sed -n 's/.*PIN is \([0-9]\{6\}\).*/\1/p' "$D/telegram.log" | tail -1; }
sql() { sqlite3 -cmd '.timeout 3000' "$D/limits.sqlite" "$1"; }
check() { case "$2" in *"$3"*) echo "ok   $1";; *) echo "FAIL $1: got $2"; fail=1;; esac; }
absent() { if grep -qF -- "$2" $3 2>/dev/null; then echo "FAIL $1"; fail=1; else echo "ok   $1"; fi; }
reset() { rm -f "$D"/limits.sqlite* "$D/telegram.log"; }
U=http://127.0.0.1:$P1/api

# --- requests ---
check "GET refused" "$(curl -s -w ' %{http_code}' $U/translator.php)" 405
check "form post refused" "$(curl -s -w ' %{http_code}' -d action=forgot $U/translator.php)" 415
check "unknown action" "$(call translator '{"action":"x"}' 1.1.1.1)" 'bad_request"} 400'
check "bad room refused" "$(call translator '{"action":"verify","pin":"246810","room":"12","uid":"a"}' 1.1.1.1)" 400
check "common.php opened directly is empty" "[$(curl -s $U/common.php)]" '[]'

# --- verify and check ---
A=$(verify 246810 1.1.1.1); PASS=$(passof "$A")
check "right PIN gives a pass" "$A" '"} 200'
check "pass accepted" "$(checkp $PASS 123456 phoneA)" '{"ok":true} 200'
check "other room refused" "$(checkp $PASS 123457 phoneA)" 'bad_pass"} 403'
check "other phone refused" "$(checkp $PASS 123456 phoneB)" 'bad_pass"} 403'
check "no pass refused" "$(checkp '' 123456 phoneA)" 'bad_pass"} 403'
last=$(printf %s "$PASS" | tail -c 1); [ "$last" = 0 ] && new=1 || new=0
check "changed signature refused" "$(checkp "${PASS%?}$new" 123456 phoneA)" 'bad_pass"} 403'
check "changed expiry refused" "$(checkp "9999999999.${PASS#*.}" 123456 phoneA)" 'bad_pass"} 403'
signed() { php -r '$e = time() + (int) $argv[2]; echo $e . "." . hash_hmac("sha256", "translator|123456|phoneA|$e", $argv[1]);' "$(sql "SELECT value FROM settings WHERE name='pass_secret'")" "$1"; }
check "a correctly signed pass works (checks the next test)" "$(checkp "$(signed 60)" 123456 phoneA)" 200
check "expired pass refused" "$(checkp "$(signed -1)" 123456 phoneA)" 'bad_pass"} 403'
left=$(( ${PASS%%.*} - $(date +%s) ))
[ $left -gt 43100 ] && [ $left -le 43200 ] && echo "ok   pass lasts 12 hours" || { echo "FAIL pass lasts $left s"; fail=1; }

# --- soniox-key.php with a pass ---
check "pass gives a temporary key" "$(key $PASS 123456 phoneA 1.1.1.1)" '"api_key":"temp_test"'
check "key: other room refused" "$(key $PASS 654321 phoneA 1.1.1.1)" 'bad_pass"} 403'
check "key: other phone refused" "$(key $PASS 123456 phoneB 1.1.1.1)" 'bad_pass"} 403'
check "key: PIN still works" "$(call soniox-key '{"pin":"246810"}' 1.1.1.1)" 200

# --- lockout, shared by both files ---
check "wrong PIN" "$(verify 000000 2.2.2.2)" 'bad_pin"} 403'
for i in 1 2; do verify 000000 2.2.2.2 >/dev/null; done
for i in 1 2; do call soniox-key '{"pin":"000000"}' 2.2.2.2 >/dev/null; done
check "6th try blocked, even with the right PIN" "$(verify 246810 2.2.2.2)" 'too_many_pins"} 429'
check "blocked in soniox-key.php too" "$(call soniox-key '{"pin":"246810"}' 2.2.2.2)" 'too_many_pins"} 429'
check "a pass still gets a key from the blocked address" "$(key $PASS 123456 phoneA 2.2.2.2)" 200
for i in $(seq 1 60); do checkp "9999999999.$(printf '%064d' $i)" 123456 phoneA >/dev/null; done
check "60 bad passes don't block a real one" "$(checkp $PASS 123456 phoneA)" 200
for i in 1 2 3 4 5 6; do verify 246810 3.3.3.3 >/dev/null; done
check "right PINs don't count as tries" "$(verify 246810 3.3.3.3)" 200
for i in 1 2 3; do for p in $ports; do verify 000000 4.4.4.4 $p > "$D/par.$i.$p" & g="$g $!"; done; wait $g; g=; done
check "12 parallel guesses: only 5 tried" "$(cat "$D"/par.* | grep -o bad_pin | wc -l | tr -d ' ') tried" '5 tried'

# --- forgot ---
touch "$D/tg403"
check "failed Telegram" "$(forgot)" 'telegram_failed"} 502'
rm "$D/tg403"; FAILED=$(lastpin)
check "old PIN still works after a failed send" "$(verify 246810 1.1.1.1)" 200
check "the PIN that failed to send doesn't work" "$(verify $FAILED 1.1.1.2)" bad_pin
check "short wait after a failed send" "$(forgot | sed -E 's/"wait":(5[0-9]|60)}/"wait":SHORT}/')" '"too_soon","wait":SHORT} 429'
sql "UPDATE hits SET at = at - 61 WHERE kind = 'reset_try'"; touch "$D/tgnotok"
check "Telegram answering ok:false is a failure" "$(forgot)" 502
rm "$D/tgnotok"; sql "UPDATE hits SET at = at - 61 WHERE kind = 'reset_try'"
check "reset works after failures" "$(forgot)" '{"sent":true} 200'
NEW=$(lastpin)
check "message goes to the right chat" "$(tail -1 "$D/telegram.log")" '/botTG_SECRET/sendMessage {"chat_id":"CHAT_4242"'
check "message explains when the old PIN stops" "$(tail -1 "$D/telegram.log")" 'old PIN works until'
check "old PIN still works while the new one is unused" "$(verify 246810 1.1.1.3)" 200
check "older pass still works while the new PIN is unused" "$(checkp $PASS 123456 phoneA)" 200
check "new PIN works, from an address that was locked out" "$(verify $NEW 2.2.2.2)" 200
check "old PIN refused after a reset" "$(verify 246810 1.1.1.3)" 'bad_pin"} 403'
check "old PIN refused in soniox-key.php" "$(call soniox-key '{"pin":"246810"}' 1.1.1.3)" 'bad_pin"} 403'
check "new PIN works" "$(verify $NEW 1.1.1.4)" 200
check "new PIN works in soniox-key.php" "$(call soniox-key "{\"pin\":\"$NEW\"}" 1.1.1.4)" 200
check "older pass ended with the first use of the new PIN" "$(checkp $PASS 123456 phoneA)" 'bad_pass"} 403'
check "older pass gets no key" "$(key $PASS 123456 phoneA 1.1.1.5)" 'bad_pass"} 403'
PASS=$(passof "$(verify $NEW 1.1.1.4)"); verify $NEW 1.1.1.6 >/dev/null
check "using the PIN again keeps newer passes" "$(checkp $PASS 123456 phoneA)" 200
check "second reset within 10 minutes blocked" "$(forgot | sed -E 's/"wait":(59[0-9]|600)}/"wait":TEN}/')" '"too_soon","wait":TEN} 429'
sql "UPDATE hits SET at = at - 601 WHERE kind = 'reset'"
check "reset 2" "$(forgot)" 200
FIRST=$(lastpin); sql "UPDATE hits SET at = at - 601 WHERE kind = 'reset'"
check "reset 3 (failed sends didn't use up the day)" "$(forgot)" 200
sql "UPDATE hits SET at = at - 601 WHERE kind = 'reset'"
check "an unused new PIN is replaced by a newer one" "$(verify $FIRST 1.1.1.7)" bad_pin
check "4th reset in a day blocked" "$(forgot | sed -E 's/"wait":8[0-9]{4}}/"wait":DAY}/')" '"too_soon","wait":DAY} 429'
sql "UPDATE hits SET at = at - 86400 + 1802 WHERE kind = 'reset'"
check "allowed again once the first is a day old" "$(forgot)" 200

# --- at the same time ---
reset; touch "$D/slow"
for p in $ports; do forgot $p > "$D/f.$p" & g="$g $!"; done
sleep 1
check "database not locked while Telegram is slow" "$(sqlite3 "$D/limits.sqlite" "BEGIN IMMEDIATE; SELECT 'lock free'; ROLLBACK")" 'lock free'
wait $g; rm "$D/slow"
check "4 parallel resets: one sent" "$(cat "$D"/f.* | grep -o '"sent":true' | wc -l | tr -d ' ') sent, $(wc -l < "$D/telegram.log" | tr -d ' ') message" '1 sent, 1 message'
check "3 told to wait" "$(cat "$D"/f.* | grep -o too_soon | wc -l | tr -d ' ') waiting" '3 waiting'
check "the PIN in the message is the one saved" "$(verify $(lastpin) 1.1.1.1)" 200
LAST=$(lastpin)

# --- leaks and setup ---
SECRET=$(sql "SELECT value FROM settings WHERE name='pass_secret'")
kill $(echo $pids | cut -d' ' -f1); sql "DELETE FROM hits"
check "Telegram unreachable" "$(forgot)" 502
check "the failure is logged" "$(cat "$D/php.log")" 'Telegram message failed'
for s in TG_SECRET REAL_TEST_KEY CHAT_4242 "$NEW" "$LAST" "$SECRET"; do
  absent "no secret in answers or the log" "$s" "$D/answers.log $D/php.log"
done
check "PIN is stored hashed" "$(sql "SELECT value FROM settings WHERE name='pin_hash_next' OR name='pin_hash'")" '$2y$'
check "private database readable by its owner only" "$(ls -l "$D/limits.sqlite")" '-rw-------'
check "config.php not changed by the app" "$(cat "$D/config.php")" "'pin'=>'246810'"
conf 246810 ''
check "no Telegram settings" "$(forgot)" 'telegram_not_configured"} 500'
conf 123 TG_SECRET
check "saved PIN is enough without one in config.php" "$(verify $LAST 1.1.1.1)" 200
reset
check "short PIN counts as not set up" "$(verify 123 1.1.1.1)" 'not_configured"} 500'
rm "$D/config.php"
check "missing config" "$(verify 246810 1.1.1.1)" not_configured
exit $fail
