// Stage 3: dropped connections, a locked phone, Stop during a reconnect, error messages. Command and CHROME_FLAGS: translate-steps.js.
const report = {};
try {
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(30); } return null; };
const el = (id) => doc('trPh').getElementById(id);
const vis = (n) => !el('s-' + n).hidden;
$('trPh').style.flex = 'none';
$('lap').src = '../src/view/?fakedb&translate';
await T.sleep(1200);
await T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
await $('lap').contentWindow.__relay.set(`rooms/${code}/translator`, { uid: 'trPh', name: 'iPhone' });
localStorage.setItem('sunset-translator-pass', code + '|p1');
T.openTranslator('trPh', '&translate&room=' + code);
await T.sleep(700);
const w = $('trPh').contentWindow;
const { socks, keyBodies, key } = T.stubSoniox('trPh');
key.resume = true;
const ctxs = []; const AC = w.AudioContext;
w.AudioContext = class extends AC { constructor(...a) { super(...a); ctxs.push(this); } };
const tracks = []; const md = w.navigator.mediaDevices, gum = md.getUserMedia.bind(md);
md.getUserMedia = async (c) => { const s = await gum(c); tracks.push(...s.getAudioTracks()); return s; };
const sock = () => socks[socks.length - 1];
const state = () => el('liveState').textContent;
const listening = () => waitFor(() => vis('live') && /^Listening/.test(state()) && sock().readyState === 1 && sock().audio > 3000, 15000);
const say = (text) => sock().tokens([{ text, is_final: true, translation_status: 'translation', language: 'en' }]);
const shown = () => T.db().rooms[code].caption?.text || '';
const offline = () => { key.down = true; key.answer = () => { throw new TypeError('offline'); }; };
const back = () => { key.down = false; key.answer = () => new w.Response('{"api_key":"temp_test"}', { status: 200 }); };
const begin = async () => { await waitFor(() => vis('ready') || vis('stopped')); (vis('ready') ? el('startBtn') : el('againBtn')).click(); return listening(); };
await waitFor(() => el('startBtn').textContent === 'Start');

// ---------- 5 s: the same Soniox session goes on ----------
await begin();
ok('asks Soniox to keep the session', sock().config.enable_reconnect === true);
say('Before the drop.'); await waitFor(() => /Before/.test(shown()));
let n = keyBodies.length;
offline(); sock().drop();
ok('drop: says Reconnecting', await waitFor(() => state() === 'Reconnecting…', 2000), state());
await T.sleep(5000);
ok('5 s later: still on the live screen, still trying', vis('live') && state() === 'Reconnecting…');
back();
ok('back after 5 s: listening again', await listening(), state());
ok('same session continued, no new key', !!sock().resumed && keyBodies.length === n, keyBodies.length - n);
say(' After it.');
ok('words go on in the same caption', await waitFor(() => /Before the drop\. After it\./.test(shown())), shown());

// ---------- 30 s: a new session ----------
n = keyBodies.length; const old = socks.length;
offline(); sock().drop();
await T.sleep(30000);
ok('30 s later: still trying', vis('live') && state() === 'Reconnecting…');
back();
ok('back after 30 s: listening again within 5 s', await waitFor(() => /^Listening/.test(state()), 5000), state());
await listening();
ok('a new session with one new key and the same languages', !sock().resumed && sock().config?.translation.target_language === 'en' && socks.length > old, keyBodies.length - n);
ok('sound kept during the drop is sent, 10 s at most', sock().audio >= 32000 * 8 && sock().audio < 32000 * 13, Math.round(sock().audio / 32000));
say('New session.');
ok('words come on a new line', await waitFor(() => /New session\.$/.test(shown())), shown());
ok('microphone opened once for all of this', tracks.length === 1, tracks.length);

// ---------- Stop while reconnecting ----------
offline(); sock().drop();
await waitFor(() => state() === 'Reconnecting…');
el('stopBtn').click();
ok('Stop while reconnecting: Ready at once, mic closed', await waitFor(() => vis('ready'), 500) && tracks.every((t) => t.readyState === 'ended'), el('readyNote').textContent);
const quiet = socks.length; back(); await T.sleep(2500);
ok('nothing keeps trying after Stop', vis('ready') && socks.slice(quiet).every((s) => !s.config));

// ---------- The phone was locked: no sound data ----------
await begin();
let c = ctxs[ctxs.length - 1];
const realResume = c.resume.bind(c); c.resume = () => Promise.reject(new Error('needs a tap'));
await c.suspend();
ok('no sound data: a Tap to continue button', await waitFor(() => !el('wakeBtn').hidden, 6000) && /paused/.test(state()), state());
ok('screen still fits 375x620', doc('trPh').documentElement.scrollHeight <= 620 && el('stopBtn').getBoundingClientRect().bottom <= 620, doc('trPh').documentElement.scrollHeight);
c.resume = realResume;
n = keyBodies.length; let a = sock().audio;
const opened = tracks.length; el('wakeBtn').click();
ok('one tap opens a fresh microphone', await waitFor(() => tracks.length > opened, 4000), tracks.length);
ok('one tap: listening again, same session', await waitFor(() => el('wakeBtn').hidden && /^Listening/.test(state()) && sock().audio > a, 4000) && keyBodies.length === n, state());
// iOS took the microphone away
const t0 = tracks[tracks.length - 1]; t0.stop();
ok('microphone taken away: the button again', await waitFor(() => !el('wakeBtn').hidden, 6000));
a = sock().audio; el('wakeBtn').click();
ok('one tap: a new microphone', await waitFor(() => el('wakeBtn').hidden && tracks[tracks.length - 1] !== t0 && sock().audio > a, 4000), tracks.length);
t0.stop(); tracks[tracks.length - 1].stop();
w.document.dispatchEvent(new w.Event('visibilitychange'));
ok('opening the page again brings it back without a tap', await T.sleep(2500).then(() => el('wakeBtn').hidden && tracks[tracks.length - 1].readyState === 'live'));

// ---------- A reason that trying again cannot fix ----------
offline(); key.down = false; key.answer = () => new w.Response('{"error":"no_credit"}', { status: 500 });
key.resume = false; sock().reply({ type: 'reconnect' }); sock().drop();
ok('no credit: stops at once and says so', await waitFor(() => vis('stopped') && /no credit/.test(el('stopReason').textContent), 4000), el('stopReason').textContent);
key.answer = () => new w.Response('{"error":"bad_pass"}', { status: 403 });
el('againBtn').click();
ok('sign-in ended: says what to do', await waitFor(() => vis('stopped') && /show a new code/.test(el('stopReason').textContent), 4000));
md.getUserMedia = async () => { throw new w.DOMException('no', 'NotAllowedError'); };
back(); el('againBtn').click();
ok('microphone blocked: says so, no reconnecting', await waitFor(() => vis('stopped') && /microphone is blocked/.test(el('stopReason').textContent), 4000), el('stopReason').textContent);
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
