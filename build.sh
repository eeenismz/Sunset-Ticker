#!/bin/sh
# Copies src/ into dist/ (the deploy folder). No compiling, only a copy
# plus a version stamp so browsers and Cloudflare fetch fresh files after a deploy.
#   ./build.sh          the live app -> dist/
#   ./build.sh --test   a test copy with live translation switched on -> dist-test/
set -e
cd "$(dirname "$0")"

OUT=dist
[ "${1:-}" = "--test" ] && OUT=dist-test

V=$(date +%Y%m%d%H%M%S)
# The real Firebase config is kept out of git; on a fresh clone start from the empty
# template (the laptop then works keyboard-only until it is filled in).
if [ ! -f src/shared/firebase-config.js ]; then
  cp src/shared/firebase-config.example.js src/shared/firebase-config.js
  echo "Created src/shared/firebase-config.js from the template: fill it in, then build again."
fi

# The church words for live translation (not in git; without the file translation works, only without them).
# Made before the old build is deleted: a mistake in the words stops here and leaves that build whole.
WORDS=
if [ -f church-words.md ]; then
  WORDS=$(mktemp)
  php tools/church-words.php church-words.md "$WORDS"
  chmod 644 "$WORDS"
else
  echo "No church-words.md: built without the church words"
fi

rm -rf "$OUT"
mkdir "$OUT"
# shared/fake-db.js is a local test stand-in for Firebase and never ships; neither does the config template.
rsync -a --exclude '.DS_Store' --exclude 'config.php' --exclude '.env*' --exclude '*.sqlite' --exclude '*.db' --exclude 'shared/fake-db.js' --exclude 'shared/firebase-config.example.js' src/ "$OUT/"

[ -z "$WORDS" ] || mv "$WORDS" "$OUT/api/terms.php"

# Source files link with "?v=__V__"; replace the placeholder with this build's stamp.
# (sed -i '' is the macOS form.)
find "$OUT" -type f \( -name '*.html' -o -name '*.js' -o -name '*.css' \) \
  -exec sed -i '' "s/__V__/$V/g" {} +

# The test copy runs on the same domain as the live app, so it needs its own cache and saved-room names
# (otherwise its service worker deletes the live app's offline cache) and a name you can tell apart.
if [ "$OUT" = dist-test ]; then
  sed -i '' -e 's/const TRANSLATE_FLAG = false;/const TRANSLATE_FLAG = true;/' -e 's/const SPEED_TEST_FLAG = false;/const SPEED_TEST_FLAG = true;/' "$OUT/shared/flags.js"
  sed -i '' 's/sunset-remote-/sunset-test-remote-/g' "$OUT/remote/sw.js"
  # The translator page keeps its PIN and room on the phone under its own names too.
  sed -i '' "s/'sunset-translator-/'sunset-test-translator-/g" "$OUT/translate/translate-page.js"
  sed -i '' "s/'sunset-room'/'sunset-test-room'/" "$OUT/remote/remote.js"
  sed -i '' -e 's/Sunset Ticker remote/Sunset Ticker TEST/' -e 's/"Ticker"/"Ticker TEST"/' "$OUT/remote/manifest.webmanifest"
  sed -i '' 's/content="Ticker"/content="Ticker TEST"/' "$OUT/remote/index.html"
  [ "$(grep -c '_FLAG = true;' "$OUT/shared/flags.js")" = 2 ] || { echo "Flags not switched on"; exit 1; }
  grep -q 'sunset-test-translator-pin' "$OUT/translate/translate-page.js" || { echo "Translator storage name not renamed"; exit 1; }
fi

echo "$OUT/ built (v=$V)"
