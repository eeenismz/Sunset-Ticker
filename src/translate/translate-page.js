// Translator phone (/translate): opened from the laptop's translator QR. It joins as the translator, keeps the
// translation PIN on this phone, then listens to the microphone and sends the translated words to the room.
// This page has no slide controls. The laptop decides who gets in; this page shows what the room says.
import { connectRelay } from '../shared/db.js?v=__V__';
import { deviceName, prettyCode, startHeartbeat, watchPeer } from '../shared/room.js?v=__V__';
import { TRANSLATE, SPEED_TEST } from '../shared/flags.js?v=__V__';
import * as listen from './listen.js?v=__V__';

const $ = (id) => document.getElementById(id);
const SAVED_PIN = 'sunset-translator-pin';    // the translation PIN, kept on this phone only (the test build renames it)
const SAVED_ROOM = 'sunset-translator-room';  // the room this phone was the translator for
const SAVED_PASS = 'sunset-translator-pass';  // "<room>|<pass>": proves to the server that the PIN was typed (12 h)
const SAVED_LANG = 'sunset-translator-lang';  // the language spoken last time: th or en
const SAVED_SPEED = 'sunset-translator-speed'; // speed test only: 'faster' or empty
const SAVED_MIC = 'sunset-translator-mic';    // the microphone picked last time
const JOIN_TIMEOUT_MS = 60 * 1000;            // no answer from the laptop in this time: no connection screen
const NET_MSG = "No connection. Check your internet and try again.";

const params = new URLSearchParams(location.search);
const roomParam = (params.get('room') || '').replace(/\D/g, '').slice(0, 6);
const tokenParam = (params.get('t') || '').toLowerCase();
const tokenOk = /^[0-9a-f]{32}$/.test(tokenParam); // the invite token the laptop put in the QR

const SCREENS = ['unavailable', 'join', 'pin', 'checking', 'ready', 'live', 'still', 'stopped', 'expired', 'taken', 'refused', 'removed', 'ended', 'noconn', 'notme'];
const IN_ROOM = ['ready', 'live', 'still', 'stopped']; // this phone is the translator
const inRoom = () => IN_ROOM.includes(phase);
let relay = null;          // the connected relay (Firebase, or the fake one in tests)
let me = '';              // this phone's uid
let room = '';            // the room code this page works with
let phase = '';           // the screen on show
let online = true;
let laptopLost = false;   // the laptop has been quiet for 10 s
let stopWatch = () => {};
let stopBeat = () => {};
let stopState = () => {};
let stopJoinWatch = () => {};
let verifying = false;    // a PIN check is running (a double tap must not send two)
let joinTimer = 0;
let forgotTimer = 0;

// ---------- Screens ----------
// Shows one screen and moves focus to its heading, so a screen reader and a keyboard start from the top.
function showScreen(name) {
  phase = name;
  for (const s of SCREENS) $('s-' + s).hidden = s !== name;
  if (!inRoom()) { stopBeat(); stopState(); listen.cancel(); clearInterval(liveTimer); } // lost the place: the mic must not stay open
  updateTop();
  $('h-' + name).focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// Top bar: the phone's own link state and the phase
function updateTop() {
  let text = 'Not joined yet';
  let color = 'grey';
  if (!online) { text = 'No connection'; color = 'red'; }
  else if (inRoom() && laptopLost) { text = 'Laptop not answering'; color = 'red'; }
  else if (inRoom()) { text = 'Connected'; color = 'green'; }
  $('statusText').textContent = text;
  $('dot').className = 'dot ' + color;
}

function pinNote(text, bad) {
  const el = $('pinMsg');
  el.textContent = text;
  el.classList.toggle('bad', !!bad);
}

// ---------- Saved on this phone only ----------
const store = {
  get(k) { try { return localStorage.getItem(k) || ''; } catch (err) { return ''; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (err) { /* private mode: asked again next time */ } },
};
function savedPin() {
  try { return localStorage.getItem(SAVED_PIN) || ''; } catch (err) { return ''; }
}
function savePin(pin) {
  try { localStorage.setItem(SAVED_PIN, pin); } catch (err) { /* private mode: asked again next time */ }
}
function forgetPin() {
  try { localStorage.removeItem(SAVED_PIN); } catch (err) { /* ignore */ }
}
function rememberRoom() {
  try { localStorage.setItem(SAVED_ROOM, room); } catch (err) { /* ignore */ }
}

// ---------- Server calls (src/api/translator.php) ----------
// Returns { status, data }. A network failure throws, and the callers show the no-connection message.
async function api(body) {
  const res = await fetch(new URL('../api/translator.php', location.href), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch (err) { /* not JSON: the status is enough */ }
  return { status: res.status, data };
}

// ---------- PIN ----------
const pinInput = $('pinInput');
const saveBtn = $('saveBtn');
pinInput.addEventListener('input', () => {
  pinInput.value = pinInput.value.trim();
  saveBtn.disabled = pinInput.value.length === 0;
});

$('pinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const pin = pinInput.value.trim();
  if (pin) verifyAndJoin(pin, false);
});

// Checks the PIN with the server. Saved on this phone only after the server accepted it.
// remembered = the PIN came from this phone's memory (the PIN screen is then only shown if it fails).
async function verifyAndJoin(pin, remembered) {
  if (verifying) return;
  verifying = true;
  let res;
  try {
    res = await api({ action: 'verify', pin, room, uid: me });
  } catch (err) {
    showScreen('pin');
    pinNote(NET_MSG, true);
    return;
  } finally {
    verifying = false;
  }
  if (res.status === 200 && res.data.pass) {
    savePin(pin);
    store.set(SAVED_PASS, room + '|' + res.data.pass);
    writeJoin(res.data.pass);
    return;
  }
  showScreen('pin');
  if (res.status === 403) {
    if (remembered) { forgetPin(); pinNote('The PIN has changed. Type the new one.', true); }
    else pinNote('Wrong PIN. Type it again.', true);
  } else if (res.status === 429) {
    saveBtn.disabled = true; // Save is off; Forgot PIN still works
    pinNote('Too many wrong PINs. Wait 15 minutes and try again.', true);
  } else {
    pinNote('Something went wrong. Try again.', true);
  }
}

// Forgot PIN: the server sends a new PIN to the church admin's Telegram. The old PIN works until the new one is used.
const forgotBtn = $('forgotBtn');
forgotBtn.addEventListener('click', async () => {
  forgotBtn.disabled = true;
  forgotBtn.textContent = 'Sending…';
  pinNote('');
  let res;
  try {
    res = await api({ action: 'forgot' });
  } catch (err) {
    forgotBtn.disabled = false;
    forgotBtn.textContent = 'Forgot PIN?';
    pinNote(NET_MSG, true);
    return;
  }
  if (res.status === 200) {
    pinNote("PIN sent to the church admin's Telegram. Ask them for it. Once you use it, the old PIN stops working.");
    countdownForgot(60);
    return;
  }
  forgotBtn.disabled = false;
  forgotBtn.textContent = 'Try sending again';
  if (res.status === 429) {
    const minutes = Math.max(1, Math.ceil((Number(res.data.wait) || 60) / 60));
    pinNote(`Please wait ${minutes} minute${minutes === 1 ? '' : 's'} before asking for a new PIN.`, true);
  } else {
    pinNote("Couldn't send to Telegram. Ask the church admin for the PIN.", true);
  }
});

// "Send again in N s" for a minute after a PIN was sent
function countdownForgot(s) {
  clearTimeout(forgotTimer);
  forgotBtn.disabled = s > 0;
  forgotBtn.textContent = s > 0 ? 'Send again in ' + s + ' s' : 'Forgot PIN?';
  if (s > 0) forgotTimer = setTimeout(() => countdownForgot(s - 1), 1000);
}

// ---------- Join ----------
$('joinBtn').addEventListener('click', () => {
  const pin = savedPin();
  if (pin) verifyAndJoin(pin, true); // a phone that remembers the PIN goes straight on
  else { pinInput.value = ''; saveBtn.disabled = true; pinNote(''); showScreen('pin'); }
});
$('notMeBtn').addEventListener('click', () => showScreen('notme'));
$('refusedBtn').addEventListener('click', () => showScreen('join'));
$('retryBtn').addEventListener('click', () => location.reload());

// Writes this phone's join (the laptop checks it), then waits for the answer.
async function writeJoin(pass) {
  stopJoinWatch();
  showScreen('checking');
  // Before the write: offline, Firebase keeps the write waiting without an error, and this phone would hang here.
  clearTimeout(joinTimer);
  joinTimer = setTimeout(() => {
    if (phase === 'checking') { stopJoinWatch(); stopJoinWatch = () => {}; showScreen('noconn'); }
  }, JOIN_TIMEOUT_MS);
  try {
    await relay.set(`rooms/${room}/joins/${me}`, { token: tokenParam, pass, name: deviceName(), at: relay.TS });
  } catch (err) {
    clearTimeout(joinTimer);
    // Rules refuse the join once the code has expired or been hidden; a dead connection is another matter.
    showScreen(online ? 'expired' : 'noconn');
    return;
  }
  if (phase !== 'checking') return; // gave up meanwhile, or already in
  // The laptop removes this join node after it has written the answer. Once it is gone, read the answer.
  // (Acceptance writes no answer: the translator node below tells this phone.)
  const offJoin = relay.on(`rooms/${room}/joins/${me}`, async (j) => {
    if (j) return;
    offJoin();
    stopJoinWatch = () => {};
    clearTimeout(joinTimer);
    let result = null;
    try { result = await relay.get(`rooms/${room}/joinResult/${me}`); } catch (err) { /* no answer */ }
    if (result === 'taken') showScreen('taken');
    else if (result === 'refused') showScreen('refused');
    else if (result === 'expired') showScreen('expired');
    else {
      // Accepted. If this phone was already the translator, its node didn't change, so no event comes: look.
      const t = await relay.get(`rooms/${room}/translator`).catch(() => null);
      if (t && t.uid === me && phase === 'checking') becomeReady();
    }
  });
  stopJoinWatch = offJoin;
}

// ---------- Room watch (translator node, laptop state, connection) ----------
// The translator node decides everything after the join: me = Ready, someone else = taken or removed.
function onTranslator(t) {
  if (t && t.uid === me) { if (!inRoom()) becomeReady(); return; }
  if (inRoom()) { lostPlace(); return; }   // removed, replaced, or the whole room is gone
  if (t && ['', 'join', 'pin', 'checking'].includes(phase)) showScreen('taken');
}

// The room's meta is readable by everyone, so it tells a closed session apart from being removed.
async function lostPlace() {
  let meta = true;
  try { meta = await relay.get(`rooms/${room}/meta`); } catch (err) { /* unknown: say removed */ }
  if (!meta) stopAll();
  showScreen(meta ? 'removed' : 'ended');
}

function becomeReady() {
  clearTimeout(joinTimer);
  stopJoinWatch(); stopJoinWatch = () => {};
  rememberRoom();
  showReady('');
  watchLaptop();
  stopBeat();
  stopBeat = startHeartbeat(relay, `rooms/${room}/hb/translator`); // "I am here", every 2 s
}

function watchRoom() {
  const offT = relay.on(`rooms/${room}/translator`, onTranslator);
  const offC = relay.connected((up) => { online = up; updateTop(); });
  stopWatch = () => { offT(); offC(); };
}

function stopAll() {
  stopWatch(); stopWatch = () => {};
  stopBeat(); stopBeat = () => {};
  stopState(); stopState = () => {};
  stopJoinWatch(); stopJoinWatch = () => {};
}

// ---------- The translator's screens: ready, live, stopped ----------
const LANGS = {
  th: { to: 'en', label: 'Thai to English' },
  en: { to: 'th', label: 'English to Thai' },
};
const BARS = 18;                 // level meter bars
const HEARD_RMS = 0.003;         // about -50 dB: quieter than this counts as silence
const HEARD_MS = 4000;           // "Not hearing you" after this much silence
const CAPTION_EVERY_MS = 125;    // at most 8 caption writes a second
const STILL_MS = 5 * 60 * 1000;  // no recognised words for this long: ask "Still speaking?"
const COUNT_MS = 60 * 1000;      // no answer in this time: stop, so a forgotten phone doesn't use up credit
// Tests may shorten the two times above (window.__sunsetTest = { stillMs, countMs, giveUpMs }). Live code never sets it.
const timing = () => window.__sunsetTest || {};
let lang = store.get(SAVED_LANG) === 'en' ? 'en' : 'th';
let laptop = { captions: false, black: false }; // from rooms/<code>/state
let heardAt = 0;                 // when sound or words last came in
let wordsAt = 0;                 // when words were last recognised (sound alone, like music, doesn't count)
let stillFrom = 0;               // when "Still speaking?" came up
let liveTimer = 0;
let reconnecting = false;        // the connection to Soniox dropped and is being repaired
let needTap = false;             // the phone gives no sound until it is tapped

// Tell the room (the ticker's phone reads this) what this phone is doing.
function sendStatus(state) {
  relay.set(`rooms/${room}/trStatus`, { state, at: relay.TS }).catch(() => {});
}

// Whether the words are on the laptop screen: the ticker decides, this phone only shows it.
// Runs only while this phone is the translator: the database rules refuse the listener before that.
function watchLaptop() {
  stopState();
  const offState = relay.on(`rooms/${room}/state`, (s) => {
    laptop = { captions: !!(s && s.captions), black: !!(s && s.black) };
    renderOnScreen();
  });
  laptopLost = false;
  const offBeat = watchPeer(relay, `rooms/${room}/hb/laptop`, (color) => { laptopLost = color === 'red'; updateTop(); });
  stopState = () => { offState(); offBeat(); };
}
function renderOnScreen() {
  const on = laptop.captions && !laptop.black;
  let note = 'The ticker person turns them on.';
  if (laptop.black) note = 'The screen is black for now.';
  else if (on) note = phase === 'live' ? 'Look up to read them.' : 'No words come until you start.';
  for (const card of document.querySelectorAll('.on-screen')) {
    card.classList.toggle('is', on);
    card.querySelector('.cap-title').textContent = on ? 'Captions are on the screen' : 'Captions are not on the screen';
    card.querySelector('.cap-note').textContent = note;
  }
}

function renderLang() {
  $('pickTh').setAttribute('aria-pressed', String(lang === 'th'));
  $('pickEn').setAttribute('aria-pressed', String(lang === 'en'));
  for (const el of document.querySelectorAll('.way')) el.textContent = LANGS[lang].label;
  $('latest').lang = LANGS[lang].to;
}
for (const [id, l] of [['pickTh', 'th'], ['pickEn', 'en']]) {
  $(id).addEventListener('click', () => { lang = l; store.set(SAVED_LANG, l); renderLang(); });
}

// Speed test (test build only): the same text in both modes shows whether Faster is worth it.
const isFaster = () => SPEED_TEST && store.get(SAVED_SPEED) === 'faster';
function renderSpeed() {
  $('speed').hidden = !SPEED_TEST;
  $('speedNormal').setAttribute('aria-pressed', String(!isFaster()));
  $('speedFaster').setAttribute('aria-pressed', String(isFaster()));
}
$('speedNormal').addEventListener('click', () => { store.set(SAVED_SPEED, ''); renderSpeed(); });
$('speedFaster').addEventListener('click', () => { store.set(SAVED_SPEED, 'faster'); renderSpeed(); });

async function renderMics() {
  const mics = await listen.listMics();
  const want = store.get(SAVED_MIC);
  for (const sel of document.querySelectorAll('.mic-select')) {
    sel.replaceChildren(new Option('Automatic', ''), ...mics.map((m) => new Option(m.name, m.id)));
    sel.value = mics.some((m) => m.id === want) ? want : '';
  }
}
for (const sel of document.querySelectorAll('.mic-select')) {
  sel.addEventListener('change', async () => {
    store.set(SAVED_MIC, sel.value);
    renderMics(); // the other copies follow
    const error = await listen.setMic(sel.value);
    if (error) $('liveNote').textContent = error;
  });
}
if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', renderMics);

// The translator code from Soniox loads here, before Start is tapped (iOS opens the mic only right inside a tap).
async function loadTranslator() {
  const btn = $('startBtn');
  btn.disabled = true;
  btn.textContent = 'Loading…';
  try {
    await listen.load();
    btn.textContent = 'Start';
    if (phase === 'ready') $('readyNote').textContent = 'Keep the phone unlocked and this page open.';
  } catch (err) {
    btn.textContent = 'Try again';
    $('readyNote').textContent = "Can't load the translator. Check the internet, then try again.";
  }
  btn.disabled = false;
}

function showReady(note) {
  renderLang();
  renderSpeed();
  renderMics();
  showScreen('ready');
  renderOnScreen();
  $('readyNote').textContent = note || 'Keep the phone unlocked and this page open.';
  if (!listen.loaded()) loadTranslator();
  sendStatus('ready');
}

function showStopped(reason) {
  $('stopReason').textContent = reason;
  showScreen('stopped');
  renderOnScreen();
  sendStatus('stopped');
}

// One short-lived Soniox key per start, from our server. The saved pass shows that this phone may have one.
async function getKey() {
  const [passRoom, pass] = store.get(SAVED_PASS).split('|');
  let res;
  const abort = new AbortController(); // weak Wi-Fi can leave a request hanging
  const timer = setTimeout(() => abort.abort(), 10000);
  try {
    res = await fetch(new URL('../api/soniox-key.php', location.href), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass: passRoom === room ? pass : '', room, uid: me }),
      signal: abort.signal,
    });
  } catch (err) {
    throw Object.assign(new Error('offline'), { code: 'offline' });
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.api_key) throw Object.assign(new Error('key'), { code: data.error || 'soniox' });
  return { api_key: data.api_key, region: data.region, terms: data.terms }; // the key only works in its own region
}

function startListening() {
  if (!listen.loaded()) { loadTranslator(); return; }
  capWanted = null;
  $('latest').textContent = '';
  $('liveNote').textContent = '';
  $('heard').textContent = '';
  $('stopBtn').disabled = false;
  $('stopBtn').textContent = 'Stop';
  liveState('Starting the microphone…', false);
  setLevel(0);
  reconnecting = needTap = false;
  renderTrouble();
  renderLang();
  // start() comes before the screen change: it has to run right inside the tap.
  const started = listen.start({
    from: lang,
    to: LANGS[lang].to,
    micId: store.get(SAVED_MIC),
    faster: isFaster(),
    giveUpMs: timing().giveUpMs,
    getKey,
    on: {
      live: onLive,
      level: (rms) => { setLevel(rms); if (rms > HEARD_RMS) heardAt = performance.now(); },
      words: () => { heardAt = wordsAt = performance.now(); if (phase === 'still') keepListening(); },
      caption: onCaption,
      mic: onMic,
      reconnecting: (yes) => {
        reconnecting = yes;
        if (!yes) heardAt = wordsAt = performance.now();
        renderTrouble();
      },
      needTap: (yes) => {
        needTap = yes;
        if (!yes) heardAt = performance.now();
        renderTrouble();
      },
      notice: (text) => { $('liveNote').textContent = text; },
      end: onEnd,
    },
  });
  if (started) { showScreen('live'); renderOnScreen(); }
}

function onLive() {
  heardAt = wordsAt = performance.now();
  sendStatus('live');
  liveTick();
  clearInterval(liveTimer);
  liveTimer = setInterval(liveTick, 500);
}

// Twice a second while the microphone is on.
function liveTick() {
  const now = performance.now();
  if (phase === 'still') {
    const left = (timing().countMs || COUNT_MS) - (now - stillFrom);
    if (left > 0) { $('stillCount').textContent = Math.ceil(left / 1000); return; }
    listen.cancel();
    onEnd('No words for 5 minutes, so translation stopped by itself. Start again when someone speaks.');
    return;
  }
  renderHeard();
  if (now - wordsAt < (timing().stillMs || STILL_MS)) return;
  stillFrom = now;
  $('stillCount').textContent = Math.ceil((timing().countMs || COUNT_MS) / 1000);
  showScreen('still');
  sendStatus('still');
}
function keepListening() {
  wordsAt = performance.now();
  showScreen('live');
  renderOnScreen();
  liveTick();
  sendStatus('live');
}

// The phone may use another microphone than the picked one (iOS decides): then say which.
async function onMic(name) {
  await renderMics();
  const sel = $('s-live').querySelector('.mic-select');
  if (name && sel.value && sel.selectedOptions[0].textContent !== name) $('liveNote').textContent = 'Microphone in use: ' + name;
}

function onEnd(reason) {
  clearInterval(liveTimer);
  if (!inRoom()) return;
  if (reason) { showStopped(reason); return; }
  const d = listen.delayStats();
  const mode = SPEED_TEST ? (isFaster() ? 'Faster: ' : 'Normal: ') : '';
  showReady(d ? `Stopped. ${mode}typical delay ${d.typical.toFixed(1)} s, slowest ${d.slowest.toFixed(1)} s, ${d.count} sentence${d.count === 1 ? '' : 's'}.` : 'Stopped.');
}

function liveState(text, warn) {
  const el = $('liveState');
  if (el.textContent !== text) el.textContent = text; // only on a change, or a screen reader repeats it
  el.classList.toggle('warn', warn);
}
// A dropped connection, or a microphone that needs a tap (after a lock or a call).
function renderTrouble() {
  const showWake = needTap;
  $('wakeBtn').hidden = !showWake;
  $('vu').hidden = showWake;
  $('s-live').querySelector('.latest').hidden = showWake;
  if (phase === 'live') renderHeard();
}
$('wakeBtn').addEventListener('click', async () => {
  const error = await listen.wake(true);
  if (error) $('liveNote').textContent = error;
});
function renderHeard() {
  if (reconnecting || needTap) {
    liveState(needTap ? 'The microphone is paused' : 'Reconnecting…', true);
    $('heard').textContent = needTap ? '' : 'Please wait';
    $('heard').classList.add('warn');
    return;
  }
  const heard = performance.now() - heardAt < HEARD_MS;
  liveState(heard ? 'Listening' : 'Listening, but silent', !heard);
  $('heard').textContent = heard ? 'Hearing you' : 'Not hearing you';
  $('heard').classList.toggle('warn', !heard);
}

// Level meter: decibels, -60 dB = empty and 0 dB = full, which matches how loudness is heard.
for (let i = 0; i < BARS; i++) {
  const bar = document.createElement('i');
  bar.style.height = 22 + i * 4.5 + '%';
  if (i > 13) bar.className = 'hot';
  $('vu').append(bar);
}
function setLevel(rms) {
  const v = rms > 0 ? Math.min(1, Math.max(0, 1 + (20 * Math.log10(rms)) / 60)) : 0;
  [...$('vu').children].forEach((bar, i) => bar.classList.toggle('lit', i < Math.round(v * BARS)));
}

// ---------- Captions to the room ----------
// Only the newest caption matters: one write at a time, and whatever came in meanwhile goes out next.
// `n` makes two equal captions different ("Amen" twice), so the laptop shows the second one too.
let capWanted = null;
let capBusy = false;
let capN = 0;
function onCaption(c) {
  $('latest').textContent = (c.text + c.live).trim().split('\n').pop();
  capWanted = { text: c.text, live: c.live, lang: LANGS[lang].to, n: ++capN };
  sendCaption();
}
async function sendCaption() {
  if (capBusy || !capWanted) return;
  if (!online || !inRoom()) { capWanted = null; return; } // words from a dropout would arrive late: skip them
  const c = capWanted;
  capWanted = null;
  capBusy = true;
  await Promise.all([
    relay.set(`rooms/${room}/caption`, c).catch(() => {}),
    new Promise((r) => setTimeout(r, CAPTION_EVERY_MS)),
  ]);
  capBusy = false;
  sendCaption();
}

$('startBtn').addEventListener('click', startListening);
$('againBtn').addEventListener('click', startListening);
$('changeBtn').addEventListener('click', () => showReady(''));
$('keepBtn').addEventListener('click', () => { if (phase !== 'still') return; listen.wake(true); keepListening(); });
$('stopNowBtn').addEventListener('click', () => { listen.cancel(); onEnd(''); }); // nobody spoke: no last words to wait for
$('stopBtn').addEventListener('click', () => {
  $('stopBtn').disabled = true;
  $('stopBtn').textContent = 'Finishing…';
  clearInterval(liveTimer); // no "Still speaking?" while the last words come in
  listen.stop();
});

// ---------- Keep the screen awake while the page is open (iOS drops it in the background: asked again) ----------
let wakeLock = null;
async function keepAwake() {
  if (wakeLock || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (err) { /* refused (Low Power Mode): the page still works */ }
}
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('pointerup', keepAwake);

// ---------- Start ----------
async function start() {
  if (!TRANSLATE) { showScreen('unavailable'); return; }
  keepAwake();
  let saved = '';
  try { saved = localStorage.getItem(SAVED_ROOM) || ''; } catch (err) { /* ignore */ }
  room = roomParam || saved;
  if (room.length !== 6) { showScreen('expired'); return; }
  $('roomLabel').textContent = 'Room ' + prettyCode(room);
  try {
    relay = await connectRelay();
  } catch (err) {
    showScreen('noconn');
    return;
  }
  me = relay.uid;
  watchRoom();
  // Already the translator (a reload, or the phone came back): straight to Ready, no join again.
  let t = null;
  try { t = await relay.get(`rooms/${room}/translator`); } catch (err) { /* checked below */ }
  if (t && t.uid === me) { becomeReady(); return; }
  if (t) { showScreen('taken'); return; }
  if (!tokenOk) { showScreen('expired'); return; }
  showScreen('join');
}
start();
