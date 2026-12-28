// Translator phone (/translate): opened from the laptop's translator QR. It joins as the translator, keeps the
// translation PIN on this phone, and then only answers "I am here" (heartbeat). Captions come in Milestone 2.
// This page has no slide controls. The laptop decides who gets in; this page shows what the room says.
import { connectRelay } from '../shared/db.js?v=__V__';
import { deviceName, prettyCode, startHeartbeat } from '../shared/room.js?v=__V__';
import { TRANSLATE } from '../shared/flags.js?v=__V__';

const $ = (id) => document.getElementById(id);
const SAVED_PIN = 'sunset-translator-pin';    // the translation PIN, kept on this phone only (the test build renames it)
const SAVED_ROOM = 'sunset-translator-room';  // the room this phone was the translator for
const JOIN_TIMEOUT_MS = 60 * 1000;            // no answer from the laptop in this time: no connection screen
const NET_MSG = "No connection. Check your internet and try again.";

const params = new URLSearchParams(location.search);
const roomParam = (params.get('room') || '').replace(/\D/g, '').slice(0, 6);
const tokenParam = (params.get('t') || '').toLowerCase();
const tokenOk = /^[0-9a-f]{32}$/.test(tokenParam); // the invite token the laptop put in the QR

const SCREENS = ['unavailable', 'join', 'pin', 'checking', 'ready', 'expired', 'taken', 'refused', 'removed', 'ended', 'noconn', 'notme'];
let relay = null;          // the connected relay (Firebase, or the fake one in tests)
let me = '';              // this phone's uid
let room = '';            // the room code this page works with
let phase = '';           // the screen on show
let online = true;
let stopWatch = () => {};
let stopBeat = () => {};
let stopJoinWatch = () => {};
let verifying = false;    // a PIN check is running (a double tap must not send two)
let joinTimer = 0;
let forgotTimer = 0;

// ---------- Screens ----------
// Shows one screen and moves focus to its heading, so a screen reader and a keyboard start from the top.
function showScreen(name) {
  phase = name;
  for (const s of SCREENS) $('s-' + s).hidden = s !== name;
  if (name !== 'ready') stopBeat();
  updateTop();
  $('h-' + name).focus({ preventScroll: false });
}

// Top bar: the phone's own link state and the phase
function updateTop() {
  let text = 'Not joined yet';
  let color = 'grey';
  if (!online) { text = 'No connection'; color = 'red'; }
  else if (phase === 'ready') { text = 'Connected'; color = 'green'; }
  $('statusText').textContent = text;
  $('dot').className = 'dot ' + color;
}

function pinNote(text, bad) {
  const el = $('pinMsg');
  el.textContent = text;
  el.classList.toggle('bad', !!bad);
}

// ---------- Saved PIN and room (this phone only) ----------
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

// Forgot PIN: the server sends a new PIN to the church admin's Telegram. The old PIN stops working.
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
    pinNote("PIN sent to the church admin's Telegram. Ask them for it. The old PIN no longer works.");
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
  try {
    await relay.set(`rooms/${room}/joins/${me}`, { token: tokenParam, pass, name: deviceName(), at: relay.TS });
  } catch (err) {
    // Rules refuse the join once the code has expired or been hidden; a dead connection is another matter.
    showScreen(online ? 'expired' : 'noconn');
    return;
  }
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
  clearTimeout(joinTimer);
  joinTimer = setTimeout(() => {
    if (phase === 'checking') { stopJoinWatch(); stopJoinWatch = () => {}; showScreen('noconn'); }
  }, JOIN_TIMEOUT_MS);
}

// ---------- Room watch (translator node, laptop state, connection) ----------
// The translator node decides everything after the join: me = Ready, someone else = taken or removed.
function onTranslator(t) {
  if (t && t.uid === me) { if (phase !== 'ready') becomeReady(); return; }
  if (phase === 'ready') { lostPlace(); return; }   // removed, replaced, or the whole room is gone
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
  showScreen('ready');
  stopBeat();
  stopBeat = startHeartbeat(relay, `rooms/${room}/hb/translator`); // "I am here", every 2 s
  relay.set(`rooms/${room}/trStatus`, { state: 'ready', at: relay.TS }).catch(() => {});
}

function watchRoom() {
  const offT = relay.on(`rooms/${room}/translator`, onTranslator);
  const offC = relay.connected((up) => { online = up; updateTop(); });
  stopWatch = () => { offT(); offC(); };
}

function stopAll() {
  stopWatch(); stopWatch = () => {};
  stopBeat(); stopBeat = () => {};
  stopJoinWatch(); stopJoinWatch = () => {};
}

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
