// M7 Milestone 1 steps: translator phone, invite and join flow. Runs in tests/m3-harness.html (fake relay):
//   PATH=<node24>/bin node tests/m2-cdp.mjs http://localhost:8888/workplaces/sunset-ticker/tests/m3-harness.html tests/m7-steps.js
// The api (src/api/translator.php) is stubbed in the laptop and translator frames: apiState below sets the answers.
// Timers are shortened with window.__sunsetTest on the laptop (showMs / lifeMs), so nothing waits 90 s or 5 min.
const report = {};
try {

const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; return !!cond; };
const waitFor = async (fn, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(100); }
  return null;
};
const $$ = (id, el) => doc(id).getElementById(el);
const vis = (id, el) => { const e = $$(id, el); return !!e && !e.hidden; };
const lapWin = () => $('lap').contentWindow;
const room = (code) => (T.db().rooms || {})[code] || {};
const apiLog = [];
const apiState = { pinOk: '1234', tooMany: false, checkNet: false, forgot: null };

// Stubbed api, installed in a frame after it loads (a new page load drops the stub).
function resp(w, status, data) { return new w.Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
function stubFrame(id) {
  const w = $(id).contentWindow;
  const real = w.fetch.bind(w);
  w.fetch = async (u, o) => {
    if (!String(u).includes('translator.php')) return real(u, o);
    const body = JSON.parse(o.body);
    apiLog.push(body.action);
    if (body.action === 'verify') {
      if (apiState.tooMany) return resp(w, 429, { error: 'too_many_pins' });
      if (body.pin === '9999') return resp(w, 200, { pass: 'bad' });  // a pass the check refuses
      return body.pin === apiState.pinOk ? resp(w, 200, { pass: 'p1' }) : resp(w, 403, { error: 'bad_pin' });
    }
    if (body.action === 'check') {
      if (apiState.checkNet) throw new TypeError('network down');
      return body.pass === 'p1' ? resp(w, 200, { ok: true }) : resp(w, 403, { error: 'bad_pass' });
    }
    if (body.action === 'forgot') { const f = apiState.forgot || { status: 200, data: { sent: true } }; return resp(w, f.status, f.data); }
    return resp(w, 400, { error: 'bad_request' });
  };
}
async function openTr(id, query) {
  T.openTranslator(id, '&translate' + (query || ''));
  await T.sleep(900);
  stubFrame(id);
}
function pointer(id, el, type, x) {
  const w = $(id).contentWindow;
  el.dispatchEvent(new w.PointerEvent(type, { clientX: x, pointerId: 1, bubbles: true }));
}
const typePin = (id, pin) => {
  const input = $$(id, 'pinInput');
  input.value = pin;
  input.dispatchEvent(new Event('input'));
  $$(id, 'pinForm').requestSubmit();
};
const tap = (id, el) => $$(id, el).click();
async function showInviteFromTicker() {
  tap('phA', 'translatorBtn');
  tap('phA', 'trShowBtn');
  const thumb = $$('phA', 'trThumb');
  const track = $$('phA', 'trSlider').clientWidth - thumb.offsetWidth - 8;
  pointer('phA', thumb, 'pointerdown', 100);
  pointer('phA', thumb, 'pointermove', 100 + track);
  pointer('phA', thumb, 'pointerup', 100 + track);
  return waitFor(() => (room(code).invite || {}).showing === true);
}

// ---------- Setup: laptop with the flag on, a ticker phone paired ----------
lapWin().__sunsetTest = {};
$('lap').src = '../src/view/?fakedb&translate';   // the flag is read when the page loads
await T.sleep(1500);
await T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
ok('room code shown (flag on)', code, code);
stubFrame('lap');
T.openPhone('phA', '&translate');
await T.sleep(800);
T.typeCode('phA', code);
ok('ticker reaches main view', await waitFor(() => vis('phA', 'mainScreen')));
ok('ticker shows the Translator button (flag on)', vis('phA', 'translatorBtn') && $$('phA', 'translatorBtn').textContent === 'Translator');
localStorage.removeItem('sunset-translator-pin');

// ---------- Slider: a short drag does nothing, a full drag shows the code ----------
tap('phA', 'translatorBtn');
ok('Translator opens its own screen', vis('phA', 'translatorScreen') && !vis('phA', 'mainScreen'));
tap('phA', 'trShowBtn');
{
  const thumb = $$('phA', 'trThumb');
  const track = $$('phA', 'trSlider').clientWidth - thumb.offsetWidth - 8;
  pointer('phA', thumb, 'pointerdown', 100);
  pointer('phA', thumb, 'pointermove', 100 + track * 0.4);
  pointer('phA', thumb, 'pointerup', 100 + track * 0.4);
  await T.sleep(500);
  ok('short slider drag: no code', !room(code).invite);
  ok('short slider drag: thumb back at start', $$('phA', 'trThumb').style.transform === 'translateX(0px)');
}
ok('full slider drag shows the code', await showInviteFromTicker());
ok('laptop shows the translator column', await waitFor(() => vis('lap', 'invite')));
const laneW = lapWin().innerWidth;
const slideCanvas = doc('lap').getElementById('slide').querySelector('canvas');
ok('slide is drawn in 70% width beside the column', slideCanvas && slideCanvas.width <= Math.round(laneW * 0.7) + 1, { canvas: slideCanvas && slideCanvas.width, lane: laneW });
ok('ticker shows Code is on the screen', await waitFor(() => vis('phA', 'trShowing')));
const token1 = room(code).invite.token;
ok('invite token is 32 lowercase hex', /^[0-9a-f]{32}$/.test(token1), token1);

// ---------- Join flow: scan, Join, PIN, accepted, Ready ----------
await openTr('trPh', '&room=' + code + '&t=' + token1);
ok('translator sees the join screen', await waitFor(() => vis('trPh', 's-join')));
ok('translator page has no slide controls', !$$('trPh', 'nextBtn') && !$$('trPh', 'prevBtn'));
tap('trPh', 'joinBtn');
ok('no saved PIN: PIN screen', await waitFor(() => vis('trPh', 's-pin')));
typePin('trPh', '1234');
ok('translator accepted: translator node written', await waitFor(() => (room(code).translator || {}).uid === 'trPh'), room(code).translator);
ok('translator page: Ready', await waitFor(() => vis('trPh', 's-ready')));
ok('invite removed after acceptance', await waitFor(() => !room(code).invite));
ok('laptop column hidden after acceptance', await waitFor(() => !vis('lap', 'invite')));
ok('laptop meta.remote is still the ticker', (room(code).meta || {}).remote === 'phA', (room(code).meta || {}).remote);
ok('translator uid differs from ticker uid', (room(code).translator || {}).uid !== 'phA');
ok('heartbeat from translator', await waitFor(() => !!(room(code).hb || {}).translator));
ok('trStatus ready written', (room(code).trStatus || {}).state === 'ready');
ok('ticker button says Translator: ready', await waitFor(() => $$('phA', 'translatorBtn').textContent === 'Translator: ready'));
ok('ticker shows Translator is ready', await waitFor(() => vis('phA', 'trReady')));
ok('PIN remembered on the phone', localStorage.getItem('sunset-translator-pin') === '1234');

// Reload of the translator page keeps the place
await openTr('trPh', '&room=' + code + '&t=' + token1);
ok('reload: straight back to Ready', await waitFor(() => vis('trPh', 's-ready')));

// Ticker R (release) must not kick the translator
T.key('r');
ok('R on laptop: translator still in', (room(code).translator || {}).uid === 'trPh');
await T.sleep(400);
ok('R on laptop: translator page still Ready', vis('trPh', 's-ready'));
T.openPhone('phA', '&translate');
await T.sleep(800);
T.typeCode('phA', code);
ok('ticker re-pairs after R', await waitFor(() => vis('phA', 'mainScreen')));
ok('ticker sees translator ready again', await waitFor(() => $$('phA', 'translatorBtn').textContent === 'Translator: ready'));

// Remove (confirm first)
tap('phA', 'translatorBtn');
tap('phA', 'trRemoveBtn');
ok('remove asks to confirm', vis('phA', 'trRemoveConfirm'));
tap('phA', 'trRemoveYes');
ok('translator removed from the room', await waitFor(() => !room(code).translator));
ok('translator page: removed screen', await waitFor(() => vis('trPh', 's-removed')));
ok('ticker button back to Translator', await waitFor(() => $$('phA', 'translatorBtn').textContent === 'Translator'));

// ---------- Expired / hidden code ----------
tap('phA', 'translatorBtn');
tap('phA', 'trHideBtn'); // no code up at the moment: nothing to hide, so show one first
lapWin().__sunsetTest = { showMs: 300, lifeMs: 60 * 1000 };
await waitFor(() => !vis('phA', 'trNone'), 1000);
tap('phA', 'trShowBtn');
{
  const thumb = $$('phA', 'trThumb');
  const track = $$('phA', 'trSlider').clientWidth - thumb.offsetWidth - 8;
  pointer('phA', thumb, 'pointerdown', 100); pointer('phA', thumb, 'pointermove', 100 + track); pointer('phA', thumb, 'pointerup', 100 + track);
}
const tokenOld = await waitFor(() => (room(code).invite || {}).token);
ok('code for the expired test is up', !!tokenOld);
tap('phA', 'trHideBtn');
ok('Hide cancels the code at once', await waitFor(() => !room(code).invite));
await openTr('trPh', '&room=' + code + '&t=' + tokenOld);
await waitFor(() => vis('trPh', 's-join'));
tap('trPh', 'joinBtn');
ok('hidden code: translator screen says expired', await waitFor(() => vis('trPh', 's-expired')));

// Time limit (90 s, faked to 300 ms): the column leaves, the code lives on until it expires.
lapWin().__sunsetTest = { showMs: 300 };
tap('phA', 'trShowBtn');
{
  const thumb = $$('phA', 'trThumb');
  const track = $$('phA', 'trSlider').clientWidth - thumb.offsetWidth - 8;
  pointer('phA', thumb, 'pointerdown', 100); pointer('phA', thumb, 'pointermove', 100 + track); pointer('phA', thumb, 'pointerup', 100 + track);
}
const tok90 = await waitFor(() => (room(code).invite || {}).showing === true && room(code).invite.token);
ok('90 s: column leaves', await waitFor(() => !vis('lap', 'invite'), 3000));
ok('90 s: invite still there with showing false', await waitFor(() => room(code).invite && room(code).invite.showing === false));
ok('90 s: code valid until expiresAt', room(code).invite.expiresAt > Date.now());
ok('90 s: the ticker can show a code again', await waitFor(() => vis('phA', 'trNone')));
tap('phA', 'trHideBtn');

// Black screen hides the code
lapWin().__sunsetTest = {};
ok('code up again for black test', await showInviteFromTicker());
T.key('b');
ok('black screen: column hidden', await waitFor(() => !vis('lap', 'invite')));
ok('black screen: invite showing false', await waitFor(() => room(code).invite && room(code).invite.showing === false));
T.key('b');
tap('phA', 'trHideBtn');
ok('Hide: invite gone', await waitFor(() => !room(code).invite));

// ---------- Refused: bad pass ----------
localStorage.removeItem('sunset-translator-pin'); // a remembered PIN would skip the PIN screen below
ok('code for refused test', await showInviteFromTicker());
const tokR = room(code).invite.token;
await openTr('trPh', '&room=' + code + '&t=' + tokR);
await waitFor(() => vis('trPh', 's-join'));
tap('trPh', 'joinBtn');
await waitFor(() => vis('trPh', 's-pin'));
typePin('trPh', '9999');
ok('bad pass: translator refused', await waitFor(() => vis('trPh', 's-refused')));
ok('bad pass: no translator', !room(code).translator);

ok('checkpoint 0: no translator yet', !room(code).translator, room(code).translator);
// ---------- Network failure of the check: retried, then refused ----------
apiState.checkNet = true;
await openTr('trPh', '&room=' + code + '&t=' + tokR);
await waitFor(() => vis('trPh', 's-join'));
tap('trPh', 'joinBtn');
await waitFor(() => vis('trPh', 's-pin'));
typePin('trPh', '1234');
ok('check network down: refused after retries', await waitFor(() => vis('trPh', 's-refused'), 9000));
await T.sleep(4000);
report.netDebug = { value: { translator: room(code).translator, joins: room(code).joins, joinResult: room(code).joinResult, log: apiLog.slice(-6) } };
apiState.checkNet = false;

ok('checkpoint 1: no translator yet', !room(code).translator, room(code).translator);
// ---------- Wrong PIN and too many tries ----------
await openTr('trPh', '&room=' + code + '&t=' + tokR);
await waitFor(() => vis('trPh', 's-join'));
localStorage.removeItem('sunset-translator-pin');
tap('trPh', 'joinBtn');
await waitFor(() => vis('trPh', 's-pin'));
typePin('trPh', '0000');
ok('wrong PIN message', await waitFor(() => $$('trPh', 'pinMsg').textContent.includes('Wrong PIN')));
apiState.tooMany = true;
typePin('trPh', '5555');
ok('too many tries: Save off', await waitFor(() => $$('trPh', 'saveBtn').disabled && $$('trPh', 'pinMsg').textContent.includes('Too many')));
apiState.tooMany = false;

ok('checkpoint 2: no translator yet', !room(code).translator, room(code).translator);
// ---------- Forgot PIN ----------
tap('trPh', 'forgotBtn');
ok('forgot PIN: sent message', await waitFor(() => $$('trPh', 'pinMsg').textContent.includes("church admin's Telegram")));
ok('forgot PIN: old PIN no longer works wording', $$('trPh', 'pinMsg').textContent.includes('old PIN no longer works'));
apiState.forgot = { status: 429, data: { error: 'too_soon', wait: 600 } };
await openTr('trPh', '&room=' + code + '&t=' + tokR);
await waitFor(() => vis('trPh', 's-join'));
tap('trPh', 'joinBtn');
await waitFor(() => vis('trPh', 's-pin'));
tap('trPh', 'forgotBtn');
ok('forgot PIN too soon: waits minutes', await waitFor(() => $$('trPh', 'pinMsg').textContent.includes('wait 10 minutes')));
apiState.forgot = { status: 502, data: { error: 'telegram_failed' } };
await openTr('trPh', '&room=' + code + '&t=' + tokR);
await waitFor(() => vis('trPh', 's-join'));
tap('trPh', 'joinBtn');
await waitFor(() => vis('trPh', 's-pin'));
tap('trPh', 'forgotBtn');
ok('Telegram failed: ask the admin', await waitFor(() => $$('trPh', 'pinMsg').textContent.includes("Couldn't send to Telegram")));
apiState.forgot = null;

ok('checkpoint 3: no translator yet', !room(code).translator, room(code).translator);
// ---------- Taken: a second phone during the join ----------
lapWin().__sunsetTest = {};
ok('code for taken test', await showInviteFromTicker());
const tokT = (room(code).invite || {}).token;
if (!tokT) report.takenDebug = { value: { translator: room(code).translator, cmds: room(code).cmds, meta: room(code).meta }, pass: false };
await $('lap').contentWindow.__relay.set(`rooms/${code}/translator`, { uid: 'trX', name: 'someone' });
await openTr('trPh', '&room=' + code + '&t=' + tokT);
await waitFor(() => vis('trPh', 's-join'));
tap('trPh', 'joinBtn');
await waitFor(() => vis('trPh', 's-pin'));
typePin('trPh', '1234');
ok('place taken', await waitFor(() => vis('trPh', 's-taken')));
ok('translator trX still in', (room(code).translator || {}).uid === 'trX');
ok('ticker: not answering (no heartbeat)', await waitFor(() => vis('phA', 'trLost'), 14000));
ok('ticker main button: Translator: lost', $$('phA', 'translatorBtn').textContent === 'Translator: lost');
tap('phA', 'trRemoveBtn');
tap('phA', 'trRemoveYes');
ok('remove the lost translator', await waitFor(() => !room(code).translator));
tap('phA', 'trHideBtn');

// ---------- Two taps alternative to the slider ----------
tap('phA', 'translatorBtn');
tap('phA', 'trHideBtn'); // make sure no earlier code is still up
await waitFor(() => !room(code).invite);
tap('phA', 'trShowBtn');
tap('phA', 'trAltBtn');
await T.sleep(300);
ok('preview shows the current slide', !$$('phA', 'trMockImg').hidden);
ok('one tap does not show the code', !room(code).invite);
tap('phA', 'trAltBtn');
ok('two taps show the code', await waitFor(() => (room(code).invite || {}).showing === true));
tap('phA', 'trHideBtn');
await waitFor(() => !room(code).invite); // or the next step reads the old code

// ---------- Room ends: translator sees the session ended ----------
ok('code for ended test', await showInviteFromTicker());
const tokE = room(code).invite.token;
await openTr('trPh', '&room=' + code + '&t=' + tokE);
await waitFor(() => vis('trPh', 's-join'));
tap('trPh', 'joinBtn');
// the PIN is remembered from the earlier tests, so Join is enough
ok('joined before the room ends', await waitFor(() => vis('trPh', 's-ready')));
await T.sleep(2500);
ok('ready status is not erased by the acceptance', (room(code).trStatus || {}).state === 'ready');
await lapWin().__relay.remove(`rooms/${code}`);
ok('room gone: session ended', await waitFor(() => vis('trPh', 's-ended')));

} catch (e) {
  report.apiLog = { value: apiLog };
  report.EXCEPTION = { pass: false, value: String(e && e.stack || e).slice(0, 300), debug: { invite: room(code).invite, translator: room(code).translator, cmds: room(code).cmds } };
}
const passed = Object.values(report).filter((r) => r.pass === true).length;
const total = Object.values(report).filter((r) => typeof r.pass === 'boolean').length;
report.summary = { passed, total };
return report;
