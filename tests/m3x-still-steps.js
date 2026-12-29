// M7 Milestone 3, edge cases that still-steps.js doesn't cover. Run on tests/m3-harness.html like still-steps.js.
const report = {};
try {
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(40); } return null; };
const el = (id) => doc('trPh').getElementById(id);
const tick = (id) => doc('phA').getElementById(id);
const lw = () => $('lap').contentWindow;
const room = (c) => (T.db().rooms || {})[c] || {};
const vis = (s) => !el('s-' + s).hidden;
const screen = () => [...doc('trPh').querySelectorAll('.screen')].filter((s) => !s.hidden).map((s) => s.id).join();
$('lap').src = '../src/view/?fakedb&translate';
await T.sleep(1500);
await T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
T.openPhone('phA', '&translate');
await T.sleep(800);
T.typeCode('phA', code);
await waitFor(() => T.visible('phA', 'mainScreen'));
let w, socks, writes, errors = [];
const sock = () => socks[socks.length - 1];
const openTr = async () => {
  await lw().__relay.set(`rooms/${code}/translator`, { uid: 'trPh', name: 'iPhone' });
  localStorage.setItem('sunset-translator-pass', code + '|p1');
  $('trPh').src = 'about:blank'; await T.sleep(100);
  T.openTranslator('trPh', '&translate&room=' + code);
  await T.sleep(700);
  await hook();
};
const hook = async () => {
  w = $('trPh').contentWindow;
  w.addEventListener('error', (e) => errors.push(e.message));
  ({ socks } = T.stubSoniox('trPh'));
  writes = [];
  const set = w.Storage.prototype.setItem; // record every status this phone writes
  w.Storage.prototype.setItem = function (k, v) {
    set.call(this, k, v);
    if (k === 'sunset-fakedb') { const s = (((JSON.parse(v).rooms || {})[code] || {}).trStatus || {}).state || null; if (s !== writes[writes.length - 1]) writes.push(s); }
  };
  await waitFor(() => vis('ready') && el('startBtn').textContent === 'Start');
};
const R = (text, final = true) => ({ text, is_final: final, translation_status: 'translation', language: 'en' });
const listening = () => vis('live') && /^Listening/.test(el('liveState').textContent);
const start = async () => { (vis('stopped') ? el('againBtn') : el('startBtn')).click(); return waitFor(listening); };
const times = (stillMs, countMs) => { w.__sunsetTest = { stillMs, countMs }; };
const asks = () => waitFor(() => vis('still'));
$('trPh').style.flexShrink = '0'; // the harness row would squeeze the frame below its real width
await openTr();
times(900, 3000);
await start();

// Several rounds in one session; the countdown starts fresh each time
const rounds = [];
for (let i = 0; i < 4; i++) { await asks(); rounds.push(el('stillCount').textContent); await T.sleep(i ? 100 : 1200); el('keepBtn').click(); }
ok('4 rounds: fresh countdown, same session', rounds.every((r) => r === '3') && socks.length === 1 && vis('live'), rounds);

// Keep listening tapped twice: what is under the finger for the second tap?
await asks();
const r = el('keepBtn').getBoundingClientRect();
const x = r.left + r.width / 2;
el('keepBtn').click();
const under = [0.1, 0.5, 0.9].map((f) => { const e = doc('trPh').elementFromPoint(x, r.top + r.height * f); return e ? (e.id || e.className || e.tagName) : null; });
el('keepBtn').click();
ok('double tap: still live, Stop not under the second tap', vis('live') && socks.length === 1 && !under.includes('stopBtn'), under);

// Unfinished words count
await asks();
sock().tokens([R('Hal', false)]);
ok('unfinished words close the question', await waitFor(() => vis('live'), 1000));

// A word at the very end of the countdown; a late one after the stop
times(900, 2000);
el('keepBtn').click();
await asks();
let t0 = performance.now();
await T.sleep(1850);
const shown = el('stillCount').textContent;
sock().tokens([R('just in time')]);
await T.sleep(500);
ok('word at the last moment keeps it going', vis('live') && sock().readyState === 1, [shown, Math.round(performance.now() - t0), screen()]);
await asks();
await waitFor(() => vis('stopped'));
sock().tokens([R('too late')]);
await T.sleep(700);
ok('word after the stop: stays stopped', vis('stopped') && room(code).trStatus.state === 'stopped', [screen(), room(code).trStatus.state]);

// Soniox error while the question shows (one that trying again can't fix; a 503 reconnects, see reconnect-steps.js)
times(900, 3000);
await start();
await asks();
sock().reply({ error_code: 402, error_type: 'organization_balance_exhausted', error_message: 'x', tokens: [] });
ok('Soniox error during question: stopped with a reason', await waitFor(() => vis('stopped') && el('stopReason').textContent), [screen(), el('stopReason').textContent]);
await T.sleep(3500);
ok('...and the old countdown does nothing more', vis('stopped') && !/No words/.test(el('stopReason').textContent), el('stopReason').textContent);

// Stop now, then Start again
await start();
await asks();
el('stopNowBtn').click();
ok('Stop now: ready, socket closed', vis('ready') && sock().readyState === 3);
times(1500, 3000);
const n = socks.length;
await start();
await T.sleep(700);
ok('Start again: new session, no early question', socks.length === n + 1 && vis('live'));
ok('...then asks at the right time', await asks());
el('stopNowBtn').click();

// Long timer gap (locked phone) while live
times(60000, 30000);
await start();
const real = w.performance.now.bind(w.performance);
let off = 0;
w.performance.now = () => real() + off;
off += 3600000;
await T.sleep(800);
ok('1 h gap while live: question with the full countdown, not a stop', vis('still') && el('stillCount').textContent === '30', [screen(), el('stillCount').textContent]);
off += 3600000;
ok('1 h gap during the question: stops', await waitFor(() => vis('stopped'), 1500));

// Screen sizes
times(900, 30000);
await start();
await asks();
for (const [W, H] of [[375, 620], [390, 780]]) {
  $('trPh').width = W; $('trPh').height = H; await T.sleep(250);
  const d = doc('trPh').documentElement;
  const b = el('stopNowBtn').getBoundingClientRect(), h = el('h-still').getBoundingClientRect();
  ok(`question fits ${W}x${H}`, d.scrollHeight <= H && d.scrollWidth <= W && b.bottom <= H && h.top >= 0, { vw: w.innerWidth, vh: w.innerHeight, sh: d.scrollHeight, sw: d.scrollWidth, stopBottom: Math.round(b.bottom) });
}
$('trPh').width = 375; $('trPh').height = 620;

// Stop tapped, last words still on the way, and the question time is reached
el('keepBtn').click();
times(1200, 30000);
el('keepBtn').click();
await waitFor(() => vis('live'));
const s = sock(), send = s.send.bind(s);
s.send = (data) => { if (typeof data === 'string' ? data === '' : data.byteLength === 0) return; send(data); }; // "finished" never comes
await T.sleep(600);
el('stopBtn').click();
await T.sleep(1500);
ok('no question while Stop is finishing', !vis('still'), [screen(), writes.slice(-3)]);
await waitFor(() => vis('ready'), 6000);

// Reload while the question shows
times(900, 30000);
await start();
await asks();
w.location.reload();
await T.sleep(1200);
await hook();
ok('reload during question: Ready, status ready', vis('ready') && room(code).trStatus.state === 'ready', [screen(), room(code).trStatus]);
ok('...ticker says ready', await waitFor(() => /ready/.test(tick('translatorBtn').textContent)), tick('translatorBtn').textContent);

// Removed by the ticker while the question shows
times(900, 2000);
await start();
await asks();
await waitFor(() => /^Still speaking/.test(tick('translatorBtn').textContent));
ok('ticker: question is not marked red', !tick('translatorBtn').classList.contains('bad'));
tick('translatorBtn').click();
tick('trRemoveBtn').click();
tick('trRemoveYes').click();
ok('removed during question', await waitFor(() => vis('removed')), screen());
await T.sleep(3000);
ok('...mic closed, no status written afterwards', vis('removed') && sock().readyState === 3 && !room(code).trStatus, [writes.slice(-4), room(code).trStatus || null]);
ok('...ticker button back to plain Translator', /^Translator(\n|$)/.test(tick('translatorBtn').textContent) && !tick('translatorBtn').classList.contains('bad'), tick('translatorBtn').textContent);

// Room ends while the question shows
await openTr();
times(900, 2000);
await start();
await asks();
await lw().__relay.remove(`rooms/${code}`);
ok('room ends during question: says ended', await waitFor(() => vis('ended')), screen());
await T.sleep(3000);
ok('...mic closed, nothing written back', vis('ended') && sock().readyState === 3 && !room(code).trStatus, [writes.slice(-4), room(code)]);
ok('no page errors on the translator', !errors.length, errors);
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
