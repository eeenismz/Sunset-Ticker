// Stage 3: bugs found by QA around reconnecting. Command and CHROME_FLAGS: translate-steps.js.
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

const count = (ms) => { const n = keyBodies.length; return T.sleep(ms).then(() => keyBodies.length - n); };

// ---------- Locked, then the connection drops, tapped before it is back ----------
await begin();
const c = ctxs[ctxs.length - 1], realResume = c.resume.bind(c);
c.resume = () => Promise.reject(new Error('needs a tap'));
await c.suspend();
await waitFor(() => !el('wakeBtn').hidden, 6000);
key.resume = false; offline(); sock().drop();
socks.length = 0;
await T.sleep(300); c.resume = realResume; el('wakeBtn').click();
await waitFor(() => el('wakeBtn').hidden, 4000);
back();
await waitFor(() => sock()?.config, 6000);
await T.sleep(1500); const a = sock().audio; await T.sleep(1500);
ok('lock + drop: sound really reaches Soniox again', sock().audio - a > 32000, [state(), sock().audio - a]);
el('stopBtn').click();

// ---------- Soniox answers every session with an error ----------
await waitFor(() => vis('ready'));
w.__sunsetTest = { giveUpMs: 12000 };
await begin();
const cfg = w.WebSocket.prototype.send;
w.WebSocket.prototype.send = function (d) { cfg.call(this, d); if (typeof d === 'string' && d.includes('"model"')) setTimeout(() => this.reply({ error_code: 503, error_type: 'service_unavailable', error_message: 'x', tokens: [] }), 20); };
let n = keyBodies.length; sock().drop();
ok('Soniox down: stops after the time limit, blames Soniox', await waitFor(() => vis('stopped'), 25000) && /Soniox has a problem/.test(el('stopReason').textContent), el('stopReason').textContent);
ok('...and uses few keys', keyBodies.length - n <= 5, keyBodies.length - n);
w.WebSocket.prototype.send = cfg;

// ---------- Our server can't get a key from Soniox ----------
await begin();
key.answer = () => new w.Response('{"error":"soniox"}', { status: 500 });
n = keyBodies.length; sock().drop();
ok('no key from Soniox: stops after the time limit, blames Soniox', await waitFor(() => vis('stopped'), 25000) && /Soniox has a problem/.test(el('stopReason').textContent), el('stopReason').textContent);
ok('...and asks our server only a few times', keyBodies.length - n <= 5, keyBodies.length - n);
back(); ok('nothing goes on afterwards', await count(2500) === 0);
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
