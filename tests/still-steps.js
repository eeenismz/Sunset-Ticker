// M7 Milestone 3: "Still speaking?", and what each screen says when a phone or the laptop drops out.
// Same command and CHROME_FLAGS as translate-steps.js. The 5 minutes and 60 s are shortened with __sunsetTest.
const report = {};
try {
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(50); } return null; };
const el = (id) => doc('trPh').getElementById(id);
const tick = (id) => doc('phA').getElementById(id);
const lw = () => $('lap').contentWindow;
const room = (c) => (T.db().rooms || {})[c] || {};
const vis = (s) => !el('s-' + s).hidden;
$('lap').src = '../src/view/?fakedb&translate';
await T.sleep(1500);
await T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
T.openPhone('phA', '&translate');
await T.sleep(800);
T.typeCode('phA', code);
await waitFor(() => T.visible('phA', 'mainScreen'));
await lw().__relay.set(`rooms/${code}/translator`, { uid: 'trPh', name: 'iPhone' });
localStorage.setItem('sunset-translator-pass', code + '|p1');
T.openTranslator('trPh', '&translate&room=' + code);
await T.sleep(700);
const w = $('trPh').contentWindow;
const { socks, key } = T.stubSoniox('trPh');
const sock = () => socks[socks.length - 1];
const R = (text) => ({ text, is_final: true, translation_status: 'translation', language: 'en' });
const listening = () => vis('live') && /^Listening/.test(el('liveState').textContent);
await waitFor(() => vis('ready') && el('startBtn').textContent === 'Start');

// ---------- Real times: nothing asks early ----------
el('startBtn').click();
await waitFor(listening);
await T.sleep(1500);
ok('normal times: no question after a short silence', vis('live'));

// ---------- The question, answered by a tap ----------
w.__sunsetTest = { stillMs: 1200, countMs: 3000, giveUpMs: 2000 };
sock().tokens([R('Hello')]);
ok('no words: Still speaking? shows', await waitFor(() => vis('still')));
ok('countdown runs', await waitFor(() => Number(el('stillCount').textContent) <= 2), el('stillCount').textContent);
ok('the room and the ticker know', room(code).trStatus.state === 'still' && await waitFor(() => /^Still speaking\?/.test(tick('translatorBtn').textContent)));
ok('the microphone stays on meanwhile', await (async () => { const a = sock().audio; await T.sleep(300); return sock().audio > a; })());
el('keepBtn').click();
ok('Keep listening: live again, same session', vis('live') && socks.length === 1 && room(code).trStatus.state === 'live');

// ---------- Answered by new words ----------
ok('asks again after the next silence', await waitFor(() => vis('still')));
sock().tokens([R(' again')]);
ok('new words close the question', await waitFor(() => vis('live')));
ok('and reach the screen', await waitFor(() => /again/.test(room(code).caption.text)));

// ---------- No answer: stops by itself ----------
await waitFor(() => vis('still'));
ok('no answer: stopped, and says why', await waitFor(() => vis('stopped') && /No words for 5 minutes/.test(el('stopReason').textContent)), el('stopReason').textContent);
{ const a = sock().audio; await T.sleep(400); ok('no answer: the microphone is closed', sock().audio === a && sock().readyState === 3); }
ok('ticker: Translator: stopped, marked red', await waitFor(() => tick('translatorBtn').classList.contains('bad') && /stopped/.test(tick('translatorBtn').textContent)));

// ---------- Stop now ----------
el('againBtn').click();
await waitFor(() => vis('still'));
el('stopNowBtn').click();
ok('Stop now: back to Ready at once', vis('ready'));
await T.sleep(300);
ok('Stop now: ready status', room(code).trStatus.state === 'ready');

// ---------- Sound without words (music) still counts as silence ----------
el('startBtn').click();
await waitFor(listening);
ok('sound without words: it still asks, and the meter moves', await waitFor(() => vis('still')) && await waitFor(() => el('vu').querySelectorAll('.lit').length > 0, 2500)); // the fake mic beeps once a second
w.__sunsetTest = {};
el('keepBtn').click();

// ---------- The connection to Soniox breaks ----------
await waitFor(listening);
key.answer = () => { throw new TypeError('offline'); };
sock().readyState = 3;
sock().fire('close', new w.CloseEvent('close', { code: 1006, wasClean: false }));
ok('connection lost: stopped, says to check the internet', await waitFor(() => vis('stopped') && /internet connection was lost for too long/.test(el('stopReason').textContent), 15000), [phaseOf(), el('stopReason').textContent, socks.length]);
function phaseOf() { return ['ready', 'live', 'still', 'stopped'].find(vis); }
el('changeBtn').click();

// ---------- The laptop goes quiet, then comes back ----------
lw().__relay.setOffline(true);
ok('laptop quiet for 10 s: the translator is told', await waitFor(() => /Laptop not answering/.test(el('statusText').textContent), 14000));
lw().__relay.setOffline(false);
ok('laptop back: Connected again', await waitFor(() => el('statusText').textContent === 'Connected', 6000));

// ---------- The translator's phone goes quiet, then comes back ----------
w.__relay.setOffline(true);
ok('phone offline: says No connection', await waitFor(() => /No connection/.test(el('statusText').textContent)));
ok('ticker: Translator: lost, marked red', await waitFor(() => /lost/.test(tick('translatorBtn').textContent) && tick('translatorBtn').classList.contains('bad'), 14000));
w.__relay.setOffline(false);
ok('phone back: ticker sees it again', await waitFor(() => /ready/.test(tick('translatorBtn').textContent), 6000), tick('translatorBtn').textContent);
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
