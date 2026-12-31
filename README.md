# Sunset Ticker

A church laptop shows a PDF full screen; an iPhone PWA controls it as a clicker, through Firebase Realtime Database.
A second phone can translate the speaker live, with captions under the slide (Thai and English, through Soniox).

- **Laptop:** open `/view/` in Chrome or Edge, pick the PDF, scan the QR (or type the 6-digit code) on the phone.
  A loading screen covers the few seconds while the PDF opens and the room is set up. Its tips live in the
  `TIPS` list at the top of `src/view/view.js`.
- **Phone:** `/remote/`, added to the Home Screen. Next/prev, swipe, thumbnail grid (tap to jump),
  laser pointer (press and hold on the slide, then drag), black screen, count-up timer (starts on the first Next).
- **Joining:** scan the QR, or type the 6-digit code with the app's own number buttons.
- **Translator:** `/translate/`, opened from the QR that the ticker shows on the laptop. Needs the PIN.
- **Sharp slides:** export the PDF at 1920x1080 or larger. Slides saved as smaller pictures look soft in full screen.
- One phone at a time. A second phone sees "In use by <device>". Press **R** on the laptop to release it.
- The PDF never leaves the laptop. Only low-res page thumbnails go through the relay and are deleted when the session ends or after 2 hours idle.

Full spec: `Sunset Ticker v1 Spec.md`. Tasks: `todo.md`.

## Setup

- Source lives in `src/`. Run `./build.sh` to copy it into `dist/` (the deploy folder) with a fresh cache-busting version stamp. No build tools needed.
- Local test: http://localhost:8888/workplaces/sunset-ticker/dist/view/ (MAMP).
- Local test without Firebase: add `?fakedb` to the `src/` URLs (laptop and phone in the same browser). Never shipped in `dist/`.
- Automated tests (all on `src/` with the local stand-in, so they never touch the real Firebase):
  - Laptop viewer: `tests/run.sh <name> "<query>"`, e.g. `tests/run.sh wide "pdf=wide60&w=1280&h=720"`.
  - Laptop + phone: `tests/m3-steps.js`, `m4-steps.js`, `m5-steps.js`, `m6-steps.js` (picking a new PDF),
    `keypad-steps.js` (join screen) and `slide-size-steps.js` (sharpness) run with `tests/m2-cdp.mjs` on Node 24.
  - Tests don't check `dist/`: open it once on MAMP before uploading.
- Hosting: the droplet at estains-tech.com/apps/sunset-ticker/ (upload `dist/`).

### Firebase (one-time)
1. Create a project with a Realtime Database (Singapore) and Anonymous sign-in turned on.
2. Copy `src/shared/firebase-config.example.js` to `src/shared/firebase-config.js` and fill it in from the web app config, then run `./build.sh`. The filled-in file is kept out of git (public repo); `build.sh` creates an empty one if it's missing.
3. Paste `database.rules.json` into Realtime Database → Rules. Re-paste it whenever it changes.
4. Add `estains-tech.com` to Authentication → Authorized domains.

Without the config, the laptop still works keyboard-only.

### Deploy notes
- nginx (`/etc/nginx/sites-enabled/estains-tech.conf`, edit with `sudo`): two `location =` blocks give
  `remote/sw.js` and `remote/manifest.webmanifest` `Cache-Control: no-cache`, and serve the manifest as
  `application/manifest+json`.
- Cloudflare: a Cache Rule (URI Path equals `/apps/sunset-ticker/remote/sw.js` → Bypass cache) stops Cloudflare's
  4 h browser cache overriding the `no-cache`. Check with `curl -sI …/remote/sw.js`: `cf-cache-status: DYNAMIC`.
- Phone app features (install, wake lock, service worker) need HTTPS, so test on the deployed URL, not on MAMP over the LAN.

## Live translation

A second person speaks into their phone and the translated words appear under the slide. The ticker invites them (Translator button)
and turns the captions on. `src/shared/flags.js` can hide all of it. `./build.sh --test` builds `dist-test/` for a separate test
folder on the server (needs HTTPS for the microphone).

One-time server setup, outside the web root so it can never be downloaded:
1. `sudo mkdir /var/www/sunset-ticker-private`
2. `sudo nano /var/www/sunset-ticker-private/config.php`: paste `docs/soniox-config.example.php`, fill in the key and a PIN (6+ characters).
3. `sudo chown -R www-data:www-data /var/www/sunset-ticker-private && sudo chmod 700 /var/www/sunset-ticker-private`

Church words: copy `docs/church-words.example.md` to `church-words.md` (not in git) and fill it in; `build.sh` adds them.

Limits (top of `src/api/soniox-key.php`): 5 wrong PINs per address in 15 minutes, 10 keys per address in 10 minutes, 120 keys a day.
Tests: `tests/key-endpoint.sh`, `tests/translator-endpoint.sh`, and in the browser `tests/translate-steps.js`, `reconnect*-steps.js`, `words-delay-steps.js`, `long-run-steps.js`, `caption-fit-steps.js`,
`still-steps.js`, `m3x-still-steps.js`, `m2-edge-*-steps.js` and `m7-steps.js` (commands at the top of the files).

## Laptop keys

| Key | Action |
| --- | --- |
| → ↓ PageDown Space | Next slide |
| ← ↑ PageUp Shift+Space | Previous slide |
| Home / End | First / last slide |
| B or . | Black screen on/off |
| F | Full screen on/off |
| R | Release the phone (shows the QR again) |

## Before a service

- Laptop display set to **Duplicate**; turn on Focus Assist / Do Not Disturb so OS popups don't reach the projector.
- Open `/view/`, pick the PDF, click full screen **before** people arrive.
- Keyboard and Bluetooth clickers always work, even if the phone disconnects.
