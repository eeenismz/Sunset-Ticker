# Sunset Ticker — memory

## Decisions
- 2026-11-23 No build step: plain ES modules loaded straight by the browser; `build.sh` only copies `src/` to `dist/`. PDF.js, Firebase and the QR library come from CDN as ES modules.
- 2026-11-23 The phone never loads PDF.js. It only shows the JPEG thumbnails the laptop pushes, so the PWA stays small and fast on mobile data.
- 2026-11-23 Both sides sign in with Firebase Anonymous Auth so the database rules can tell the laptop (room owner) from the paired phone (room remote).
- 2026-11-23 A room locks to the first phone that joins. The QR and room code are on the projector, so anyone in the audience could otherwise scan and take control. A laptop key releases the lock for a backup phone.
- 2026-11-23 Phone commands go into a queue that the laptop applies in order and then removes, so fast repeated taps are never lost. The laptop alone writes `state` (page, black), so it is the source of truth.
- 2026-11-23 Connection status is based on when each heartbeat arrives locally, not on comparing timestamps, so clock differences between laptop and phone don't matter.

- 2026-11-23 Hosting on the droplet (estains-tech.com/apps/sunset-ticker/, HTTPS via Cloudflare) instead of Firebase Hosting: already set up, no firebase CLI or Node 20 needed. Firebase is used only for Realtime Database + Anonymous Auth; rules are pasted in the console.
- 2026-11-23 Stale rooms are removed by lazy cleanup only (each new session deletes rooms idle > 2 h); no cron job.
- 2026-11-23 Laptop reload means picking the PDF again; nothing is stored on the borrowed laptop.
- 2026-11-23 Black screen is pure black with a short fade. Status dot on the laptop is always on.
- 2026-11-23 Timer counts up from the first Next (phone or keyboard); its start time lives in the room so it survives a phone reload.

- 2026-11-23 Changing slides while the black screen is on keeps it black (lets the presenter line up the next slide during prayer); only B / "." or the phone turns it off. Unlike PowerPoint, where any key un-blacks.
- 2026-11-23 The "Click or press F for full screen" hint shows whenever the slide isn't full screen (also after Esc) and hides only in full screen. Ee chose this over hiding it after the first key; the audience sees it if presenting without full screen.
- 2026-11-23 Theme moved forward: designed and built right after M1, before M2 (Ee's call), so every test shows the real look. Vibe is an original neon Miami-sunset feel inspired by GTA VI's mood; no Rockstar logo, Pricedown font, characters or artwork.
- 2026-11-23 Device name shown to other phones is auto-detected ("iPhone · iOS 18"), not typed. Timer reset goes back to 0:00 and waits for the next Next.

- 2026-11-23 Local Firebase stand-in (`src/shared/fake-db.js`, `?fakedb` in the URL): same path-based API as the Firebase wrapper in `db.js`, backed by localStorage so laptop and phone frames of one browser can pair. Lets M2+ be tested without the Firebase project; build.sh excludes it from dist/. It applies no security rules, so rules still need one real-Firebase test.
- 2026-11-23 A phone only auto-resumes a saved room if it still holds it (`meta.remote === uid`); after the laptop's R release it does not grab the room back, so a backup phone can pair. A phone also checks `meta.remote` before the claim transaction, because Firebase may answer a held room with permission-denied instead of an aborted transaction.
- 2026-11-23 Accepted for v1: room codes are 6 digits and the `meta` of any room is readable by any signed-in user, so codes can be probed and a free room claimed by anyone who guesses the code. Mitigated by the one-phone lock, the R release and the laptop owning all state.
- 2026-11-23 If Firebase is not configured or unreachable (8 s timeout), the laptop goes straight to the slides, keyboard-only.

- 2026-11-24 Phone commands more than 10 s old are removed without being applied when the laptop reconnects, so a burst of taps from a Wi-Fi drop doesn't make the slides jump.
- 2026-11-24 The laser pointer starts after a 150 ms press-and-hold on the slide. Moving more than 8 px before that counts as a swipe. Only Next starts the timer, not grid jumps or Home/End.
- 2026-11-24 Pinch zoom is blocked on the phone remote, which hurts accessibility (WCAG 1.4.4). This is open for Ee to review.
- 2026-11-24 "That's a wrap" shows only when the laptop deletes the room. It doesn't show on the phone's Disconnect or the R release.
- 2026-11-24 The repo is public, so the filled-in `src/shared/firebase-config.js` is gitignored; `firebase-config.example.js` is the committed template and `build.sh` copies it in when the real file is missing (Ee's choice over committing a restricted key).
- 2026-11-24 The stale-room query uses an exact cutoff: Firebase time minus 2 h, rounded down to the minute, minus 2 min. The rules accept only cutoffs 1-3 minutes past the 2 h mark, which still keeps fresh room codes unlistable.

- 2026-11-24 Phone Prev/Next is "option C" (Ee's pick from 3 product-designer mockups): a quiet outlined Prev square and a big gradient Next, so the button used ~95% of the time is obvious and a mis-tap on Prev is less likely.
- 2026-11-25 The M1 test harness runs on `src/` with `?fakedb`, not on `dist/`, so tests never create rooms in the real Firebase database. Check `dist/` with a manual pass before deploying.

- 2026-12-27 Live translation runs phone to Soniox directly (`stt-rt-v6`, `one_way`, SDK 2.7.2 from the CDN); the server only issues single-use temporary keys (60 s to start, 2 h session cap). The real key, PIN and counter are in a private folder outside the web root. The SDK's `PcmMicrophoneSource` (raw 16 kHz PCM, ~29 MB per 15 min) is used instead of its default recorder, because iPhone recordings can be MP4 and Soniox doesn't list MP4 as auto-detected.
- 2026-12-27 Test copies are built with `./build.sh --test` into `dist-test/`: flag on, and its own cache and saved-room names. On the same domain, the test service worker would otherwise delete the live app's `sunset-remote-*` cache.
- 2026-12-27 Phone wake lock is held whenever the app is open, not only while paired (Ee's request).
- 2026-12-27 Caption design (Ee's choice from 3 concepts in design-system/captions.html): A, Horizon band. Solid night bar, always two lines, sunset line on top, Noto Sans Thai Looped 600 self-hosted. It covers the bottom of the slide (the slide is not shrunk), fades out smoothly after 8 s of silence and fades back in with the next words. Black screen hides it.
- 2026-12-27 Translation keeps its PIN although the clicker has none: the page is public, anyone can pair a phone with their own laptop page, and each minute costs Soniox credit. Typed once per phone.
- 2026-12-29 Captions get their own strip under a smaller slide (82% for a 16:9 slide on a 16:9 screen), replacing the Horizon band chosen on 2026-12-27: Ee does not want anything covering the slide. Only the ticker's switch changes the slide's size; pauses just fade the words.
- 2026-12-29 The translator is a separate person on their own phone, invited by a QR the ticker shows on the laptop. The laptop checks the translator's sign-in with our server, because Firebase rules can't check a PIN.
- 2026-12-29 Forgot PIN always makes a new PIN and sends it to the admin's Telegram; it never sends the current one (Ee, for better security).
- 2026-12-31 Church words for the translation live in `church-words.md`, outside git (Ee's wish, public repo). `build.sh` turns them into `api/terms.php`, and only a phone that has signed in gets them.
- 2026-12-31 Forgot PIN: the old PIN works until the new one is first used, so a stranger pressing the button can't lock the church out. That first use also ends every older translator sign-in.
- 2026-12-31 The ticker's phone doesn't show "Reconnecting" when the translator's connection drops: a new status needs new Firebase rules. It shows "Translator: lost" after about 10 s without internet.
- 2026-12-31 Live translation went live with Soniox's Normal setting. The Faster choice was removed; if Normal feels too slow, its settings are in git before `0b478c3` (`FASTER` in `src/translate/listen.js`).
- 2026-12-31 The join screen uses its own number buttons instead of the phone's keyboard, which covered part of the screen. The translator's PIN screen keeps the keyboard, because a PIN can contain letters.

## Rejected Approaches
- 2026-11-23 Firebase Hosting (spec's choice): dropped for the droplet, see Decisions.
- 2026-11-23 Vite (mentioned in the spec as an option): rejected to keep the no-build, plain-JS stack.
- 2026-11-23 "Auto-cleanup with rules" (spec wording): Realtime Database rules can't delete data on their own. Cleanup must be done by a client or a scheduled job. Cloud Functions scheduled jobs need the paid Blaze plan, so not used.
- 2026-11-23 Deleting the room with `onDisconnect().remove()` on the laptop: a short Wi-Fi drop would wipe the room mid-service. `onDisconnect` only marks the laptop offline.

- 2026-11-24 Full screen on/off from the phone: dropped (Ee). Browsers only enter full screen after a click or key press on the laptop itself, so the phone could only ever exit it; F / click on the laptop is enough.

- 2026-11-25 Clean-up: removed tests/m2-harness.html (unreferenced; tests/m3-harness.html covers the same laptop + phone setup and the M3–M5 suites run on it). Recover with `git show <commit>^:tests/m2-harness.html` if a pairing-only harness is needed.
- 2026-12-31 Clean-up: removed the merged branch `feature/live-captions` and an unused test file. The PIN check inside `src/api/soniox-key.php` is unused too (the app signs in through `translator.php`); left in place until the App Check work, because its server tests change with it.

## Gotchas
- 2026-11-23 iOS Camera opens a scanned QR link in Safari, not in the installed Home Screen PWA (separate storage). The PWA needs its own way in: typing the 6-digit code (and optionally an in-app scanner). BarcodeDetector doesn't exist on iPhone.
- 2026-11-23 Browsers only allow full screen after a click or key press on the laptop. It can't switch to full screen automatically when the phone pairs; the presenter clicks once (or presses F) before the service.
- 2026-11-23 Chrome/Edge show "Press Esc to exit full screen" for a few seconds when entering full screen; on Duplicate the audience sees it. Enter full screen before people arrive.
- 2026-11-23 Screen Wake Lock inside a Home Screen PWA was broken on iOS until 18.4; it's released whenever the app goes to the background and must be requested again on return. Low Power Mode can refuse it.
- 2026-11-23 Wake lock, service worker and camera need HTTPS. MAMP over the LAN is plain HTTP, so real iPhone tests need a deployed HTTPS URL.
- 2026-11-23 PDF.js needs `cMapUrl` + `standardFontDataUrl` (CDN paths of the same version) or Thai/Japanese text and non-embedded fonts silently go missing; it only warns in the console, so Latin-only test PDFs never catch it.
- 2026-11-23 Full-screen slide canvases are big (~30 MB each on Retina/4K). Cancel PDF.js render tasks and set canvas width/height to 0 when dropping pages from the cache, and skip pre-rendering while a key auto-repeats, or a held arrow key can eat hundreds of MB.
- 2026-11-23 Load the CDN PDF engine with a dynamic `import()`: a failed static import stops the whole module silently, leaving a dead page with no message.
- 2026-11-23 Cloudflare caches CSS/JS for 4 h and the PWA service worker caches too: bump `?v=` / the cache name on every deploy. Add estains-tech.com to Firebase Auth's authorized domains or anonymous sign-in fails.
- 2026-11-23 Duplicate mode often drops to a shared resolution (sometimes 4:3), so slides must be fit with letterboxing and re-rendered on resize.
- 2026-11-23 Realtime Database rules cascade: a `.write` granted on a parent can't be taken away on a child. Remote permissions must be granted only on the specific child paths.
- 2026-11-23 Theme mockups made (design-system/): sunset-sun-over-grid art on the start panel and phone moments only; main remote view stays plain dark. Buttons use dark ink (#1a0830) on the pink-orange gradient because white on pink fails AA. Anton is Latin-only, so Thai/Japanese text never uses it. Awaiting Ee's approval before building.
- 2026-11-23 `database.rules.json` ends every room with `$other: .validate false`: any new path (M3 state/cmds/thumbs) is rejected until the rules are extended and re-pasted in the console.
- 2026-11-23 For driving headless Chrome over DevTools, Node 24 at ~/.nvm/versions/node/v24.16.0 has a built-in WebSocket (Node 18, the nvm default, doesn't); see tests/m2-cdp.mjs.
- 2026-11-24 The owner's room-level `.write` covers every path inside the room, so the laptop *can* delete `laser`. A builder assumed it couldn't.
- 2026-11-24 Rooms created without a `roomIndex` entry are never cleaned up by the lazy 2 h cleanup (parked in todo.md under "Later").
- 2026-11-24 `sw.js` and the manifest have fixed URLs, and Cloudflare caches .js for 4 h, so they need `no-cache` at nginx or phones pick up new versions late.
- 2026-11-24 Realtime Database rules: `query.endAt` (likely all query bounds) only works with `==`; `<`, `<=` against it are always false, even against a constant, so `query.endAt <= now - 7200000` never passed. Found with throwaway `diag/` rule nodes, one clause each.
- 2026-11-24 Firebase JS SDK v11 rejects `ref(db, '')` ("invalid path"); use `ref(db)` for root multi-path updates. The `?fakedb` stand-in accepted '', so room creation only failed against real Firebase. Always run one real-Firebase pass after fake-db tests.
- 2026-11-24 Testing with real Firebase needs separate Chrome profiles for laptop and phone: frames of one browser share one anonymous uid, so the rules can't tell them apart.
- 2026-11-24 iPhone WebKit (Safari and Chrome on iOS) squeezes boxes whose height comes only from `aspect-ratio` when their flex column or grid runs short: grid rows overlapped and the Next-up preview ran into the buttons. Desktop Chrome never showed it. Phone boxes are sized with `height: 0; padding-top: N%` instead; keep a `padding` shorthand from coming after it (it reset the padding-top and made every cell 0 px tall).
- 2026-11-24 nginx `no-cache` on sw.js was not enough: Cloudflare's zone Browser Cache TTL (4 h) rewrote it to `max-age=14400` and kept serving its edge copy (HIT). A Cloudflare Cache Rule (URI Path equals /apps/sunset-ticker/remote/sw.js → Bypass cache) fixed it; the manifest needed no rule because Cloudflare doesn't cache .webmanifest. Check the origin directly with `curl --resolve` to tell nginx from Cloudflare.
- 2026-11-24 The laptop's file-change handler is async, so any throw inside it is silently swallowed. Anything shown at the start (like the loading screen) must be closed in a `finally`, not on each path.
- 2026-11-25 A PDF.js 4.10 document opened with a shared `worker:` option can be destroyed without ending the worker, because PDF.js only ends workers it created itself. Bump `thumbRun` and drop cached page renders before calling `destroy()`, or the old thumbnail loop renders from a destroyed document.
- 2026-11-25 `tests/run.sh` takes the test name and query as two separate arguments. A zsh loop with `set -- $t` doesn't split them, so call it once per case.
- 2026-11-25 iOS saves the Home Screen icon when the shortcut is added. After changing apple-touch-icon, delete the shortcut and add it again to see the new one.
- 2026-12-27 The Soniox SDK removes the `<end>` marker from `result` tokens and sends a separate `endpoint` event right after; use that event for sentence breaks.
- 2026-12-27 Headless Chrome blocks AudioContext without a tap: run tests/translate-steps.js with `--autoplay-policy=no-user-gesture-required` plus the fake-mic flags, or no audio flows and the level meter stays at 0.
- 2026-12-27 Running five or more browser suites at once can make M3 and M5 fail at the join step, because the phone frame gets a fixed 800 ms to load; run them two at a time.
- 2026-12-29 Room code field: letter-spacing also adds space after the 6th digit, so the text was wider than the field and could scroll sideways, hiding digit 1 (seen on an iPhone, the scrolling reproduced in Chrome). First fixed with a wider field; since 2026-12-31 each digit sits in its own box and the real field is invisible.
- 2026-12-29 The local test database (`?fakedb`) applies no security rules, so a missing permission never shows in the browser tests. Check every new read and write against `database.rules.json`, then on real Firebase.
- 2026-12-29 Browser tests stall when the Mac sleeps with the lid closed: keep it on power and run `caffeinate -s -i` during long runs.
- 2026-12-29 `tests/m3-harness.html` squeezes its frames to fit the window: set `style.flex = 'none'` on a frame before measuring sizes in it.
- 2026-12-31 Soniox ends a session at `max_session_seconds` (private config.php), and the phone doesn't reconnect after that. Keep it longer than the longest service (now 3 hours, Soniox allows 5).
- 2026-12-31 Blurry slides usually come from the PDF: church-slide exported every slide as a 1280x720 picture, stretched 1.5 times in full screen. Check the picture size inside the PDF first.
- 2026-12-31 A slide width can come out as 1919.9999, and rounding down made it 2 px short and soft in full screen. The canvas must have exactly as many pixels as it takes on screen (tests/slide-size-steps.js).
