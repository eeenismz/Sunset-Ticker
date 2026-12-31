// Phone remote (/remote): join a laptop's room with the 6-digit code, then drive the slides:
// Next / Prev buttons, swipe, a thumbnail grid to jump to any page, and the connection status.
// The laptop owns the current page. The phone sends commands and shows what the laptop reports.
import { connectRelay } from '../shared/db.js?v=__V__';
import { prettyCode, deviceName, startHeartbeat, watchPeer, setDot } from '../shared/room.js?v=__V__';
import { TRANSLATE } from '../shared/flags.js?v=__V__';

const $ = (id) => document.getElementById(id);
const SAVED_ROOM = 'sunset-room'; // remembered so the app can rejoin after a reload (auto-resume)

// No pinch zoom: iOS Safari sends these gesture events for a pinch (the viewport meta covers the rest).
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

// Service worker: caches the app shell so the page opens offline. Skipped in ?fakedb test mode,
// so the test pages always load fresh files. A failed registration is ignored (the app works without it).
if ('serviceWorker' in navigator && !new URLSearchParams(location.search).has('fakedb')) {
  navigator.serviceWorker.register('sw.js?v=__V__', { scope: './' }).catch(() => {});
}

const STATUS_TEXT = {
  grey: 'Not connected',
  green: 'Connected',
  yellow: 'Reconnecting…',
  red: 'Disconnected',
};

let relay = null;
let relayError = '';      // why the relay isn't available ('not-configured' or other)
let code = null;          // room we're in, or null
let stopHeartbeat = () => {};
let stopPeer = () => {};
let stopMeta = () => {};
let stopState = () => {};
let stopThumbs = () => {};
let stopTimer = () => {};
let stopOffset = () => {};
let showtimeTimer = 0;
let joining = false;      // a join (or a resume) is in progress

// Slide state from the laptop: current page, page count, and thumbnails (page number -> data URL).
let page = 1;
let pageCount = 0;
let black = false;        // the laptop's black screen (state.black)
const thumbs = new Map();
const cells = new Map(); // page number -> { btn, img } in the grid, rebuilt when the page count changes

function setStatus(color) {
  setDot($('dot'), color);
  $('statusText').textContent = STATUS_TEXT[color];
}

function show(screen) {
  for (const id of ['joinScreen', 'showtimeScreen', 'wrapScreen', 'mainScreen', 'gridScreen', 'translatorScreen']) $(id).hidden = id !== screen;
  // The page grid scrolls inside the screen: only then is the layout capped to the viewport (see remote.css)
  document.querySelector('.remote').classList.toggle('grid-open', screen === 'gridScreen' || screen === 'translatorScreen');
}

function joinMessage(text, isError) {
  const el = $('joinMsg');
  el.textContent = text;
  el.classList.toggle('error', !!isError);
  $('joinHelper').hidden = !!text; // the message takes its place, above the boxes
}

// ---------- Code input ----------
const input = $('codeInput');
const boxes = document.querySelectorAll('.digits .cell');
function setCode(text) {
  input.value = text.replace(/\D/g, '').slice(0, 6); // digits only
  const n = input.value.length;
  $('joinBtn').disabled = n !== 6 || joining;
  $('clearBtn').disabled = $('deleteBtn').disabled = n === 0;
  boxes.forEach((box, i) => {
    box.textContent = input.value[i] || '';
    box.classList.toggle('next', i === n); // where the next digit goes
  });
}
// The same, for changes made by the person: an old message goes away and screen readers hear the digits.
function typeCode(text) {
  setCode(text);
  joinMessage('');
  $('codeSay').textContent = input.value ? input.value.split('').join(' ') : 'Empty';
}
input.addEventListener('input', () => typeCode(input.value));
$('keypad').addEventListener('click', (e) => {
  const key = e.target.closest('button');
  if (!key || joining) return;
  if (key.dataset.digit) typeCode(input.value + key.dataset.digit);
  else typeCode(key.id === 'clearBtn' ? '' : input.value.slice(0, -1));
  // A button that just turned off drops the keyboard focus: hand it on.
  if (key.disabled) $('keypad').querySelector('button').focus({ preventScroll: true });
});
// A real keyboard works too, without selecting the field first.
document.addEventListener('keydown', (e) => {
  if ($('joinScreen').hidden || joining || e.target === input || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[0-9]$/.test(e.key)) typeCode(input.value + e.key);
  else if (e.key === 'Backspace') typeCode(input.value.slice(0, -1));
});
document.addEventListener('paste', (e) => {
  if ($('joinScreen').hidden || joining || e.target === input) return;
  typeCode(e.clipboardData.getData('text'));
});
setCode('');

$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (input.value.length === 6 && !joining) join(input.value, false);
});

$('letsGoBtn').addEventListener('click', () => {
  clearTimeout(showtimeTimer);
  show('mainScreen');
});

// After "That's a wrap": back to the code entry, ready for the next session's code.
$('wrapAgainBtn').addEventListener('click', () => {
  show('joinScreen');
});

$('disconnectBtn').addEventListener('click', () => {
  endDrag(); // clear the laser first: after the release this phone may no longer write to the room
  // Let go of the room so another phone (or this one later) can pair.
  if (relay && code) {
    relay.update(`rooms/${code}/meta`, { remote: null, remoteName: null }).catch(() => {});
  }
  leave('');
});

// ---------- Slides: buttons, swipe, grid ----------
$('prevBtn').addEventListener('click', () => nav('prev'));
$('nextBtn').addEventListener('click', () => nav('next'));
$('gridBtn').addEventListener('click', () => {
  show('gridScreen');
  const cell = cells.get(page);
  if (cell) cell.btn.scrollIntoView({ block: 'center' }); // open the grid around the current slide
});
$('gridBackBtn').addEventListener('click', () => show('mainScreen'));

// Swipe left = next, swipe right = previous. A mostly vertical move is a scroll, not a swipe.
let swipeX = null;
let swipeY = 0;
const mainEl = $('mainScreen');
mainEl.addEventListener('touchstart', (e) => {
  swipeX = e.touches[0].clientX;
  swipeY = e.touches[0].clientY;
  laserEngaged = false; // a new touch; the laser hold (below) can only start after this
}, { passive: true });
mainEl.addEventListener('touchend', (e) => {
  if (swipeX === null) return;
  const dx = e.changedTouches[0].clientX - swipeX;
  const dy = e.changedTouches[0].clientY - swipeY;
  swipeX = null;
  if (laserEngaged) return; // this touch drew with the laser: no swipe, no page change
  if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) nav(dx < 0 ? 'next' : 'prev');
}, { passive: true });
mainEl.addEventListener('touchcancel', () => { swipeX = null; }, { passive: true });

// Send one command to the laptop. Every tap is its own child in the queue, so fast taps all count.
// The page on screen changes when the laptop reports it back.
function sendCommand(cmd) {
  if (!relay || !code) return;
  relay.push(`rooms/${code}/cmds`, { ...cmd, at: relay.TS }).catch(() => {});
}

// Next / Prev from the buttons or a swipe. It checks the last page the laptop reported,
// not a pending one, so a run of taps still sends one command per tap.
function nav(dir) {
  if (dir === 'next') {
    if (pageCount && page >= pageCount) return; // already on the last slide
    sendCommand({ type: 'next' });
  } else {
    if (page <= 1) return;
    sendCommand({ type: 'prev' });
  }
}

function jumpTo(n) {
  sendCommand({ type: 'goto', page: n });
  show('mainScreen');
}

// ---------- Black screen (M4) ----------
// The laptop owns state.black. The button shows that state and sends the value it wants (on: true / false),
// so a repeated tap can't toggle the screen back by mistake.
function renderBlack() {
  const btn = $('blackBtn');
  btn.textContent = 'Black screen: ' + (black ? 'on' : 'off');
  btn.setAttribute('aria-pressed', String(black));
  btn.classList.toggle('on', black);
}
$('blackBtn').addEventListener('click', () => sendCommand({ type: 'black', on: !black }));

// ---------- Timer (M4) ----------
// The laptop writes timer/startAt (server time) at the first Next. Shown time = server now - startAt,
// so it is computed here and a phone reload simply reads the same start again.
let timerStartAt = null;  // server time of the first Next, or null (not started / reset)
let serverOffsetMs = 0;   // server clock minus this phone's clock
function formatTimer(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + sec : m + ':' + sec; // m:ss, h:mm:ss past an hour
}
function renderTimer() {
  $('timer').textContent = timerStartAt === null ? '0:00' : formatTimer(Date.now() + serverOffsetMs - timerStartAt);
}
// The 500 ms tick only runs while paired: started in attach() (join and every return), cleared in leave().
let timerTick = null;

// Reset has a confirm step (in-page, not window.confirm). A forgotten confirm closes itself after 6 s.
let resetHide = 0;
function setResetConfirm(on) {
  $('resetConfirm').hidden = !on;
  clearTimeout(resetHide);
  if (on) resetHide = setTimeout(() => setResetConfirm(false), 6000);
}
$('resetBtn').addEventListener('click', () => setResetConfirm(true));
$('resetNo').addEventListener('click', () => setResetConfirm(false));
$('resetYes').addEventListener('click', () => {
  setResetConfirm(false);
  sendCommand({ type: 'resetTimer' });
});

// ---------- Laser pointer (M4) ----------
// Hold a finger on the current slide for LASER_HOLD_MS: a red dot appears on the laptop and follows the
// finger until it lifts. A finger that moves before the hold ends is a swipe, so the laser never starts.
const LASER_HOLD_MS = 150;
const LASER_SLOP_PX = 8;   // movement that turns the touch into a swipe
const LASER_GAP_MS = 66;   // at most ~15 writes per second to the room
const nowBox = $('nowBox');
let laserPid = null;       // pointer that may start or drive a laser drag (null = none)
let laserStart = null;     // where the pointer went down
let laserLast = null;      // latest pointer position
let laserOn = false;       // the laser is drawing
let laserEngaged = false;  // this touch drew with the laser (the swipe handler ignores it)
let laserHold = 0;         // timer for the hold
let laserTrail = 0;        // pending throttled write
let laserSentAt = 0;

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// The rectangle the slide picture occupies inside its box (object-fit: contain leaves bars at the sides/top).
// null when no picture is shown yet, so there is nothing to point at.
function slideRect() {
  const img = $('nowImg');
  if (img.hidden || !img.complete || !img.naturalWidth) return null;
  const box = img.getBoundingClientRect();
  const s = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
  const w = img.naturalWidth * s;
  const h = img.naturalHeight * s;
  return { left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2, width: w, height: h };
}

nowBox.addEventListener('pointerdown', (e) => {
  if (laserPid !== null || !code) return;
  laserPid = e.pointerId;
  laserStart = { x: e.clientX, y: e.clientY };
  laserLast = laserStart;
  laserHold = setTimeout(startLaser, LASER_HOLD_MS);
});
nowBox.addEventListener('pointermove', (e) => {
  if (e.pointerId !== laserPid) return;
  laserLast = { x: e.clientX, y: e.clientY };
  if (laserOn) { moveLaser(); return; }
  if (Math.hypot(e.clientX - laserStart.x, e.clientY - laserStart.y) > LASER_SLOP_PX) endDrag(); // a swipe
});
nowBox.addEventListener('pointerup', (e) => { if (e.pointerId === laserPid) endDrag(); });
nowBox.addEventListener('pointercancel', (e) => { if (e.pointerId === laserPid) endDrag(); });

function startLaser() {
  laserHold = 0;
  if (laserPid === null || !slideRect()) { laserPid = null; return; }
  laserOn = true;
  laserEngaged = true;
  nowBox.classList.add('laser-on');
  try { nowBox.setPointerCapture(laserPid); } catch (err) { /* not a real pointer (tests): fine */ }
  moveLaser();
}

// Draw the dot on the phone at once; send to the laptop at most every LASER_GAP_MS.
// A position that arrives inside the gap is sent when the gap ends, so the last spot is never lost.
function moveLaser() {
  const box = nowBox.getBoundingClientRect();
  const dot = $('laserDot');
  dot.style.left = (laserLast.x - box.left) + 'px';
  dot.style.top = (laserLast.y - box.top) + 'px';
  const wait = LASER_GAP_MS - (Date.now() - laserSentAt);
  if (wait <= 0) sendLaser();
  else if (!laserTrail) laserTrail = setTimeout(sendLaser, wait);
}

function sendLaser() {
  laserTrail = 0;
  laserSentAt = Date.now();
  const r = slideRect();
  if (!laserOn || !r || !relay || !code) return;
  // Normalised 0..1 of the slide picture; the laptop maps it onto its own letterboxed slide.
  relay.set(`rooms/${code}/laser`, {
    x: clamp01((laserLast.x - r.left) / r.width),
    y: clamp01((laserLast.y - r.top) / r.height),
  }).catch(() => {});
}

// Finger lifted, cancelled, or a swipe started: stop the hold and remove the dot on the laptop.
// The trailing write is cancelled first so nothing re-creates the node after the removal.
function endDrag() {
  clearTimeout(laserHold);
  laserHold = 0;
  laserPid = null;
  if (!laserOn) return;
  laserOn = false;
  clearTimeout(laserTrail);
  laserTrail = 0;
  nowBox.classList.remove('laser-on');
  if (relay && code) relay.remove(`rooms/${code}/laser`).catch(() => {});
}
// A reload or app switch in the middle of a drag must not leave the dot on the laptop.
window.addEventListener('pagehide', endDrag);

// Build one grid cell per page. Called when the laptop reports the page count.
function setPageCount(n) {
  if (n === pageCount) return;
  pageCount = n;
  cells.clear();
  $('grid').replaceChildren();
  for (let p = 1; p <= n; p++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'thumb-cell';
    const img = document.createElement('img');
    img.alt = '';
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = p;
    btn.append(img, num);
    btn.addEventListener('click', () => jumpTo(p));
    $('grid').append(btn);
    cells.set(p, { btn, img });
    setImg(img, p);
  }
  renderMain();
}

// Show page n's thumbnail, or hide the image until it arrives (the placeholder text shows instead).
function setImg(img, n) {
  const url = thumbs.get(n);
  if (url && img.src !== url) img.src = url;
  img.hidden = !url;
}

// A thumbnail arrived or was removed: update wherever that page is on screen.
function paintThumb(n) {
  if (n === page) { setImg($('nowImg'), n); setImg($('trMockImg'), n); }
  if (n === page + 1) setImg($('nextImg'), n);
  const cell = cells.get(n);
  if (cell) setImg(cell.img, n);
}

// Paint the main view from the laptop's page and page count.
function renderMain() {
  const total = pageCount;
  $('pageLabel').textContent = total ? 'Page ' + page + ' of ' + total : 'Waiting for slides…';
  $('nextPh').textContent = total && page >= total ? 'Last slide' : 'Loading…';
  $('prevBtn').disabled = page <= 1;
  $('trPrevBtn').disabled = page <= 1; // the translator sheet has its own Prev / Next (same commands)
  $('nextBtn').disabled = !!total && page >= total;
  setImg($('nowImg'), page);
  setImg($('trMockImg'), page); // the translator sheet's preview
  setImg($('nextImg'), page + 1);
  for (const [n, cell] of cells) cell.btn.classList.toggle('current', n === page);
  renderBlack();
}

function resetSlides() {
  stopState(); stopThumbs(); stopTimer(); stopOffset();
  stopState = stopThumbs = stopTimer = stopOffset = () => {};
  page = 1;
  pageCount = 0;
  black = false;
  timerStartAt = null;
  setResetConfirm(false);
  thumbs.clear();
  cells.clear();
  $('grid').replaceChildren();
  renderMain();
  renderTimer();
}

// ---------- Translator sheet (feature flag, off by default) ----------
// The translator joins from their own phone (src/translate/). This phone only invites them and watches:
// Show translator QR, slide to confirm (or tap twice), then the laptop shows the code and the translator joins.
// The laptop decides everything; this phone shows what the room says.
const TR_SHOW_MS = 90 * 1000;      // same as the laptop's QR time (view.js INVITE_SHOW_MS)
const TR_LIFE_MS = 5 * 60 * 1000;  // same as the code's life (view.js INVITE_LIFE_MS)
const TR_ALT_LABEL = "Can't slide? Tap twice here";
let trInvite = null;       // rooms/<code>/invite as the laptop wrote it, or null
let trTranslator = null;   // rooms/<code>/translator, or null
let trHb = 'grey';         // the translator's heartbeat colour (from watchPeer)
let trPreview = false;     // the sheet shows the slide-to-confirm step
let trSince = 0;           // when the current translator appeared (their first heartbeat needs a moment)
let trWaitTimer = 0;       // waiting for the laptop to answer inviteShow
let trStatus = '';         // what the translator's phone is doing: ready | live | still | stopped
let captions = false;      // the laptop's caption strip (state.captions)
let stopTrWatch = () => {};

// Watch the invite, the translator and the translator's heartbeat for this room.
function attachTranslator(c) {
  stopTrWatch();
  const offInvite = relay.on(`rooms/${c}/invite`, (v) => {
    trInvite = v;
    if (v && v.showing) { trPreview = false; clearTimeout(trWaitTimer); } // the code is up: the slide step is over
    renderTranslator();
  });
  const offTr = relay.on(`rooms/${c}/translator`, (v) => {
    if (v && (!trTranslator || trTranslator.uid !== v.uid)) trSince = Date.now();
    trTranslator = v;
    if (v) trPreview = false;
    renderTranslator();
  });
  const stopHb = watchPeer(relay, `rooms/${c}/hb/translator`, (color) => { trHb = color; renderTranslator(); });
  const offSt = relay.on(`rooms/${c}/trStatus`, (v) => { trStatus = v ? v.state : ''; renderTranslator(); });
  stopTrWatch = () => { offInvite(); offTr(); offSt(); stopHb(); };
}

// Which panel the sheet shows. The room's state wins over this phone's own step.
function trStateName() {
  // Lost only after 10 s of silence (red), so a short network hiccup doesn't raise an alarm.
  if (trTranslator) return trHb === 'red' && Date.now() - trSince > 10000 ? 'lost' : 'ready';
  if (trInvite && trInvite.showing) return 'showing';
  if (trPreview) return 'preview';
  return 'none';
}

// While the translator is in: main button label, card title and card text for each thing their phone can be doing.
const TR_DOING = {
  ready: ['Translator: ready', 'Translator is ready', "Their phone is connected. They haven't started yet."],
  live: ['Translator: live', 'Translator is live', 'They are speaking into their phone.'],
  still: ['Still speaking?', 'Still speaking?', 'No words for 5 minutes, so their phone is asking. It stops after a minute unless they keep listening.'],
  stopped: ['Translator: stopped', 'Translation stopped', 'It stopped on their phone. They can start it again there.'],
};
// Only touch the text when it changes: this runs twice a second, and a screen reader would repeat it.
function setText(id, text) { if ($(id).textContent !== text) $(id).textContent = text; }

// Paints the sheet and the Translator button label.
function renderTranslator() {
  const st = trStateName();
  const panels = { none: 'trNone', preview: 'trPreview', showing: 'trShowing', ready: 'trReady', lost: 'trLost' };
  for (const name of Object.keys(panels)) $(panels[name]).hidden = name !== st;
  $('trRemoveRow').hidden = !(st === 'ready' || st === 'lost');
  const doing = TR_DOING[trStatus] || TR_DOING.ready;
  const label = st === 'ready' ? doing[0] : st === 'lost' ? 'Translator: lost' : 'Translator';
  setText('translatorBtn', label + (captions ? '\nCaptions on' : trStatus === 'live' && st === 'ready' ? '\nCaptions off' : ''));
  $('translatorBtn').classList.toggle('bad', st === 'lost' || (st === 'ready' && trStatus === 'stopped'));
  setText('trReadyTitle', doing[1]);
  setText('trReadyText', doing[2]);
  $('trReadyCard').classList.toggle('bad', trStatus === 'stopped');
  $('trCaptions').hidden = st === 'preview' || st === 'showing';
  $('trCaptions').setAttribute('aria-checked', String(captions));
  setText('trCaptionsNote', captions ? 'On. The slide is smaller to make room.' : 'Off. The slide uses the full screen.');
  renderTrLeft();
}

// "1:12 left": the laptop shows the code for 90 s from when the invite was made (expiresAt minus 5 min).
function renderTrLeft() {
  if (!trInvite || !trInvite.showing || typeof trInvite.expiresAt !== 'number') return;
  const shownUntil = trInvite.expiresAt - TR_LIFE_MS + TR_SHOW_MS;
  const s = Math.max(0, Math.ceil((shownUntil - (Date.now() + serverOffsetMs)) / 1000));
  $('trLeft').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' left. Ask your translator to scan it.';
}

// Slide to show: the thumb is dragged to 90% of the track. A short drag does nothing. Enter or Space on the
// thumb also confirms. The two-tap button is the single-pointer alternative (WCAG 2.5.7).
const trSlider = $('trSlider');
const trThumb = $('trThumb');
let trDragX = null;
const trTrack = () => trSlider.clientWidth - trThumb.offsetWidth - 8;
const trSetThumb = (px) => { trThumb.style.transform = `translateX(${px}px)`; };
function trResetSlider() {
  trSlider.classList.remove('done', 'drag');
  $('trSliderText').textContent = 'Slide to show on screen';
  trSetThumb(0);
}
function trConfirm() {
  if (trSlider.classList.contains('done')) return;
  trSlider.classList.add('done');
  trSlider.classList.remove('drag');
  trSetThumb(trTrack());
  $('trSliderText').textContent = 'Shown on screen';
  sendCommand({ type: 'inviteShow' });
  trPreview = true; // stays on the preview until the laptop answers with the code
  clearTimeout(trWaitTimer);
  trWaitTimer = setTimeout(trResetSlider, 6000); // no answer (laptop offline): let them slide again
}
trThumb.addEventListener('pointerdown', (e) => {
  if (trSlider.classList.contains('done')) return;
  trDragX = e.clientX;
  trSlider.classList.add('drag');
  try { trThumb.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer (tests): fine */ }
});
trThumb.addEventListener('pointermove', (e) => {
  if (trDragX !== null) trSetThumb(Math.max(0, Math.min(trTrack(), e.clientX - trDragX)));
});
function trDragEnd(e) {
  if (trDragX === null) return;
  const moved = e.clientX - trDragX;
  trDragX = null;
  if (e.type === 'pointerup' && moved >= trTrack() * 0.9) trConfirm();
  else { trSlider.classList.remove('drag'); trSetThumb(0); }
}
trThumb.addEventListener('pointerup', trDragEnd);
trThumb.addEventListener('pointercancel', trDragEnd);
trThumb.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); trConfirm(); }
});
let trTapArmed = 0;
$('trAltBtn').addEventListener('click', () => {
  if (trSlider.classList.contains('done')) return;
  if (trTapArmed) { // second tap within 3 s
    clearTimeout(trTapArmed);
    trTapArmed = 0;
    $('trAltBtn').textContent = TR_ALT_LABEL;
    trConfirm();
    return;
  }
  $('trAltBtn').textContent = 'Tap again to show the code';
  trTapArmed = setTimeout(() => { trTapArmed = 0; $('trAltBtn').textContent = TR_ALT_LABEL; }, 3000);
});

$('translatorBtn').addEventListener('click', () => {
  if (!code) return; // the session ended
  trPreview = false;
  trResetSlider();
  $('trRemoveConfirm').hidden = true;
  show('translatorScreen');
  renderTranslator();
});
$('trBackBtn').addEventListener('click', () => {
  trPreview = false;
  $('trRemoveConfirm').hidden = true;
  show('mainScreen');
});
$('trShowBtn').addEventListener('click', () => {
  trPreview = true;
  trResetSlider();
  renderTranslator();
});
$('trHideBtn').addEventListener('click', () => {
  trPreview = false;
  sendCommand({ type: 'inviteHide' });
  renderTranslator();
});
$('trRemoveBtn').addEventListener('click', () => { $('trRemoveConfirm').hidden = false; });
$('trRemoveNo').addEventListener('click', () => { $('trRemoveConfirm').hidden = true; });
$('trRemoveYes').addEventListener('click', () => {
  $('trRemoveConfirm').hidden = true;
  sendCommand({ type: 'removeTranslator' });
});
// Sends the value it wants, so a repeated tap can't switch back by mistake. The laptop's answer (state) moves the switch.
$('trCaptions').addEventListener('click', () => sendCommand({ type: 'captions', on: !captions }));
$('trPrevBtn').addEventListener('click', () => nav('prev'));
$('trNextBtn').addEventListener('click', () => nav('next'));
if (TRANSLATE) $('translatorBtn').hidden = false;
if (TRANSLATE) $('lastRow').classList.remove('one');

// ---------- Joining ----------
// resuming = true when rejoining a saved room after a reload: skip the Showtime moment.
async function join(c, resuming) {
  if (!relay) {
    joinMessage(relayError === 'not-configured'
      ? 'The phone link is not set up yet.'
      : "Can't reach the connection service. Check your internet and try again.", true);
    return;
  }
  $('joinBtn').disabled = true;
  joinMessage('Joining…');
  joining = true;
  try {
    const meta = await relay.get(`rooms/${c}/meta`);
    if (!meta) {
      forgetRoom();
      joinMessage(resuming ? '' : `No room ${prettyCode(c)}. Check the code on the laptop.`, !resuming);
      return;
    }
    // Resuming after a reload: only if the room is still ours. If the laptop released
    // this phone meanwhile (R), don't grab it back; a backup phone may be pairing.
    if (resuming && meta.remote !== relay.uid) {
      forgetRoom();
      joinMessage('');
      return;
    }
    // One phone at a time: take the room only if nobody (or this phone) holds it.
    const inUse = () => {
      forgetRoom();
      const who = meta.remoteName || 'another phone';
      joinMessage(`In use by ${who}. This room already has a phone. Ask the presenter to press R on the laptop to release it, then try again.`, true);
    };
    if (meta.remote && meta.remote !== relay.uid) { inUse(); return; }
    let res;
    try {
      res = await relay.claim(`rooms/${c}/meta/remote`, relay.uid);
    } catch (err) {
      // Firebase may refuse the claim outright (permission denied) when another phone holds it.
      if (/permission/i.test(String(err && (err.code || err.message)))) { inUse(); return; }
      throw err;
    }
    if (!res.ok) { inUse(); return; }
    try {
      await relay.set(`rooms/${c}/meta/remoteName`, deviceName());
    } catch (err) {
      // Don't leave the room locked by a half-finished join.
      relay.update(`rooms/${c}/meta`, { remote: null }).catch(() => {});
      throw err;
    }
  } catch (err) {
    joinMessage("Couldn't join. Check your internet and try again.", true);
    return;
  } finally {
    joining = false;
    $('joinBtn').disabled = input.value.length !== 6;
  }

  code = c;
  relay.remove(`rooms/${c}/laser`).catch(() => {}); // a laser left over from an earlier phone
  try { localStorage.setItem(SAVED_ROOM, c); } catch (err) { /* private mode */ }
  $('roomLabel').textContent = 'Room ' + prettyCode(c);
  joinMessage('');
  setCode('');
  attach(c);
  keepAwake();

  if (resuming) {
    show('mainScreen');
  } else {
    show('showtimeScreen');
    showtimeTimer = setTimeout(() => show('mainScreen'), 2500);
  }
}

// Subscribe to everything the phone needs from the room. Runs on join and again on every return to the
// app: iOS can drop the listeners while the app sleeps, so the old ones are dropped first.
function attach(c) {
  stopHeartbeat(); stopPeer(); stopMeta(); stopState(); stopTimer(); stopOffset(); stopThumbs(); stopTrWatch();
  if (!timerTick) timerTick = setInterval(() => { renderTimer(); if (TRANSLATE) renderTranslator(); }, 500);
  stopHeartbeat = startHeartbeat(relay, `rooms/${c}/hb/remote`); // beats at once, then every 2 s
  stopPeer = watchPeer(relay, `rooms/${c}/hb/laptop`, setStatus);
  stopMeta = relay.on(`rooms/${c}/meta`, (meta) => {
    if (!meta) leave('', true);   // the room was deleted: the laptop ended the session
    else if (meta.remote !== relay.uid) leave('The laptop released this phone. Type the code to join again.');
    else setPageCount(meta.pageCount || 0);
  });
  // The laptop's current page, and its thumbnails (they arrive one by one, so listen to children).
  stopState = relay.on(`rooms/${c}/state`, (s) => {
    page = s && s.page ? s.page : 1;
    black = !!(s && s.black);
    captions = !!(s && s.captions);
    renderMain();
    if (TRANSLATE) renderTranslator();
  });
  stopTimer = relay.on(`rooms/${c}/timer`, (t) => {
    timerStartAt = t && typeof t.startAt === 'number' ? t.startAt : null;
    renderTimer();
  });
  stopOffset = relay.serverOffset((ms) => { serverOffsetMs = ms; renderTimer(); });
  stopThumbs = relay.children(`rooms/${c}/thumbs`, {
    added: (key, url) => { thumbs.set(Number(key), url); paintThumb(Number(key)); },
    removed: (key) => { thumbs.delete(Number(key)); paintThumb(Number(key)); },
  });
  if (TRANSLATE) attachTranslator(c);
}

// Back to the join screen, with an optional message explaining why.
// wrapUp = true shows "That's a wrap" instead (the laptop ended the session).
function leave(message, wrapUp = false) {
  endDrag();
  stopTrWatch(); stopTrWatch = () => {};
  trInvite = null; trTranslator = null; trPreview = false; trHb = 'grey'; trStatus = ''; captions = false;
  stopHeartbeat(); stopPeer(); stopMeta();
  stopHeartbeat = stopPeer = stopMeta = () => {};
  clearInterval(timerTick); timerTick = null;
  clearTimeout(showtimeTimer);
  code = null;
  forgetRoom();
  resetSlides();
  $('roomLabel').textContent = '';
  setStatus('grey');
  show(wrapUp ? 'wrapScreen' : 'joinScreen');
  joinMessage(wrapUp ? '' : message, false);
}

function forgetRoom() {
  try { localStorage.removeItem(SAVED_ROOM); } catch (err) { /* ignore */ }
}

// ---------- Wake lock: the screen stays on whenever the app is open ----------
// iOS drops the lock whenever the app goes to the background, so it is asked for again on every return.
// iOS can refuse it (Low Power Mode, or no tap yet after opening the app): a small note shows, and every tap tries again.
let wakeLock = null;
let wakeRequesting = false;
async function keepAwake() {
  if (wakeLock || wakeRequesting || document.visibilityState !== 'visible') return;
  if (!('wakeLock' in navigator)) { $('awakeNote').hidden = false; return; }
  wakeRequesting = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    wakeLock = lock;
    $('awakeNote').hidden = true;
    lock.addEventListener('release', () => {
      if (wakeLock === lock) wakeLock = null;
      setTimeout(keepAwake, 1000); // the system let go: ask again (keepAwake checks the page is visible)
    });
  } catch (err) {
    $('awakeNote').hidden = false;
  } finally {
    wakeRequesting = false;
  }
}
document.addEventListener('pointerup', keepAwake);

// ---------- Return to the app (after the background, the lock screen, or a reload) ----------
// The room code is saved, so the phone rejoins without a rescan and lands on the laptop's current page
// (the state listener sets the page). Re-attach the listeners, beat the heartbeat at once, and ask for the wake lock again.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  keepAwake();
  if (!relay) return;
  if (code) { attach(code); return; }
  // Not in a room, e.g. the resume failed while offline: try the saved room again.
  let saved = null;
  try { saved = localStorage.getItem(SAVED_ROOM); } catch (err) { /* ignore */ }
  if (saved && !joining) join(saved, true);
});

// ---------- Start ----------
setStatus('grey');
show('joinScreen');
keepAwake();

(async () => {
  try {
    relay = await connectRelay();
  } catch (err) {
    relayError = err.message;
    joinMessage(err.message === 'not-configured'
      ? 'The phone link is not set up yet.'
      : "Can't reach the connection service. Check your internet.", true);
    return;
  }
  // From a scanned QR code (…/remote/?room=482913) or a remembered room.
  const fromUrl = (new URLSearchParams(location.search).get('room') || '').replace(/\D/g, '');
  let saved = null;
  try { saved = localStorage.getItem(SAVED_ROOM); } catch (err) { /* ignore */ }
  if (fromUrl.length === 6) join(fromUrl, fromUrl === saved);
  else if (saved) join(saved, true);
})();
