#!/bin/sh
# Tests src/api/soniox-key.php with a made-up key and a mock Soniox (nothing leaves this Mac).
# Usage: tests/key-endpoint.sh      Needs php with curl + pdo_sqlite.
cd "$(dirname "$0")/.."
D=$(mktemp -d); fail=0
# Free ports, so another php -S on this Mac can't answer in our place.
port() { php -r '$s = stream_socket_server("tcp://127.0.0.1:0"); echo substr(strrchr(stream_socket_get_name($s, false), ":"), 1);'; }
MOCK=$(port); APP=$(port)
cat > "$D/mock.php" <<'M'
<?php
file_put_contents(__DIR__ . '/last.json', json_encode(['auth' => $_SERVER['HTTP_AUTHORIZATION'] ?? '', 'body' => json_decode(file_get_contents('php://input'), true)]));
http_response_code(is_file(__DIR__ . '/broke') ? 402 : 201);
echo is_file(__DIR__ . '/broke') ? '{"error_type":"x"}' : '{"api_key":"temp_test","expires_at":"2030-01-01T00:00:00Z"}';
M
conf() { echo "<?php return ['soniox_api_key'=>'REAL_TEST_KEY','pin'=>'$1','soniox_url'=>'http://127.0.0.1:$MOCK/'];" > "$D/config.php"; }
conf 246810
php -S 127.0.0.1:$MOCK "$D/mock.php" >/dev/null 2>&1 & A=$!
SUNSET_CONFIG="$D/config.php" php -S 127.0.0.1:$APP -t src >/dev/null 2>&1 & B=$!
trap 'kill $A $B 2>/dev/null; rm -rf "$D"' EXIT
sleep 1
U=http://127.0.0.1:$APP/api/soniox-key.php
post() { curl -s -w ' %{http_code}' -H 'Content-Type: application/json' -H "CF-Connecting-IP: $2" -d "{\"pin\":\"$1\"}" $U; }
check() { case "$2" in *"$3"*) echo "ok   $1";; *) echo "FAIL $1: got $2"; fail=1;; esac; }
reset() { rm -f "$D"/limits.sqlite*; }
check "GET refused" "$(curl -s -w ' %{http_code}' $U)" 405
check "form post refused" "$(curl -s -w ' %{http_code}' -d pin=246810 $U)" 415
check "right PIN gives a temporary key" "$(post 246810 1.1.1.1)" '"api_key":"temp_test"'
check "real key goes to Soniox only" "$(cat "$D/last.json")" 'Bearer REAL_TEST_KEY'
check "single use" "$(cat "$D/last.json")" '"single_use":true'
check "session capped" "$(cat "$D/last.json")" '"max_session_duration_seconds":10800'
case "$(post 246810 1.1.1.1)" in *REAL_TEST_KEY*) echo "FAIL real key leaked"; fail=1;; *) echo "ok   real key never in the answer";; esac
reset
check "wrong PIN" "$(post 000000 2.2.2.2)" 'bad_pin"} 403'
for i in 1 2 3 4; do post 000000 2.2.2.2 >/dev/null; done
check "6th try blocked, even with the right PIN" "$(post 246810 2.2.2.2)" 'too_many_pins"} 429'
check "another address still works" "$(post 246810 3.3.3.3)" 200
for i in 1 2 3 4 5 6 7 8 9; do post 246810 3.3.3.3 >/dev/null; done
check "11th key in 10 minutes blocked" "$(post 246810 3.3.3.3)" 'too_many_keys"} 429'
reset
for i in $(seq 1 50); do post 000000 9.9.9.$i >/dev/null; done
check "guessing from many addresses blocked" "$(post 000000 8.8.8.8)" 429
reset; post 246810 1.1.1.1 >/dev/null
sqlite3 "$D/limits.sqlite" "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<120) INSERT INTO hits SELECT 'key','5.5.5.5',strftime('%s','now')-3600 FROM n"
check "120 keys in a day: says it is the daily limit" "$(post 246810 1.1.1.1)" 'too_many_today"} 429'
reset; touch "$D/broke"
check "no credit" "$(post 246810 1.1.1.1)" 'no_credit"} 500'
rm "$D/broke"; reset
check "no words file: still works, empty list" "$(post 246810 1.1.1.1)" '"terms":[]'
trap 'rm -f src/api/terms.php; kill $A $B 2>/dev/null; rm -rf "$D"' EXIT
printf '| Thai | English | Only |\n| --- | --- | --- |\n| ก | it'"'"'s | th |\n| ข | two | |\n' > "$D/w.md"
php tools/church-words.php "$D/w.md" src/api/terms.php >/dev/null; sleep 2.2; reset
check "church words come with the key" "$(post 246810 1.1.1.1)" "it's\",\"th\"],["
check "wrong PIN gets no words" "$(post 000000 1.1.1.2)" '{"error":"bad_pin"} 403'
check "terms.php opened directly shows nothing" "[$(curl -s http://127.0.0.1:$APP/api/terms.php)]" '[]'
echo '<?php return [oops' > src/api/terms.php; sleep 2.2
check "a mistake in terms.php doesn't stop the key" "$(post 246810 1.1.1.1)" '"terms":[]'
rm src/api/terms.php
printf '| a | b | |\n| a | c | |\n' > "$D/w.md"
check "the same word twice is refused" "$(php tools/church-words.php "$D/w.md" "$D/x.php" 2>&1)" 'already on line 1'
check "no region set: US" "$(post 246810 1.1.1.1)" '"region":"us"'
sed -i '' "s/'pin'/'soniox_region'=>'jp','pin'/" "$D/config.php"; sleep 2.2; reset
check "Japan region reaches the phone" "$(post 246810 1.1.1.1)" '"region":"jp"'
sed -i '' "s/'jp'/'japan'/" "$D/config.php"; sleep 2.2; reset
check "unknown region counts as not set up" "$(post 246810 1.1.1.1)" not_configured
reset; conf 123; sleep 2.2
check "short PIN counts as not set up" "$(post 123 1.1.1.1)" not_configured
rm "$D/config.php"
check "missing config" "$(post 246810 1.1.1.1)" not_configured
exit $fail
