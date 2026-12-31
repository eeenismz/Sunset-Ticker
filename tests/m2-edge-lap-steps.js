// M7 Milestone 2 edge cases, laptop and ticker: switch, new PDF, resize, R and re-pair, phone sizes (run at 1400x900).
// CHROME_FLAGS="--autoplay-policy=no-user-gesture-required --use-fake-device-for-media-stream --use-fake-ui-for-media-stream" node tests/m2-cdp.mjs <base>/tests/m3-harness.html tests/m2-edge-lap-steps.js
const report = {};
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(50); } return null; };
const el = (id) => doc('trPh').getElementById(id);
const lap = (id) => doc('lap').getElementById(id);
const tick = (id) => doc('phA').getElementById(id);
const lw = () => $('lap').contentWindow;
const room = (c) => (T.db().rooms || {})[c] || {};
const vis = (s) => { const e = el('s-' + s); return !!e && !e.hidden; };
const rect = (e) => e.getBoundingClientRect();
const canvas = () => lap('slide').querySelector('canvas');
const shown = () => lap('captionText').textContent + '|' + lap('captionLive').textContent;
const R = (text, is_final = true, language = 'en') => ({ text, is_final, translation_status: 'translation', language });
const END = { text: '<end>', is_final: true };
let w, socks = [], tracks = [], gumDelay = 0, keyStatus = 200;
const sock = () => socks[socks.length - 1];
const openTracks = () => tracks.filter((t) => t.readyState === 'live').length;
async function openTr(uid, code) {
  localStorage.setItem('sunset-translator-pass', code + '|p1');
  $('trPh').src = 'about:blank'; await T.sleep(100);
  T.openTranslator(uid, '&translate&room=' + code);
  await waitFor(() => doc('trPh') && el('startBtn'));
  await T.sleep(400);
  w = $('trPh').contentWindow;
  const md = w.navigator.mediaDevices, gum = md.getUserMedia.bind(md);
  md.getUserMedia = async (c) => { if (gumDelay) await T.sleep(gumDelay); const s = await gum(c); tracks.push(...s.getAudioTracks()); return s; };
  const realFetch = w.fetch.bind(w);
  w.fetch = async (u, o) => String(u).includes('soniox-key') ? new w.Response(JSON.stringify(keyStatus === 200 ? { api_key: 't' } : { error: 'bad_pass' }), { status: keyStatus }) : realFetch(u, o);
  w.WebSocket = class extends w.EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    constructor(url) { super(); Object.assign(this, { url, readyState: 0, audio: 0, bufferedAmount: 0 }); socks.push(this); setTimeout(() => { if (this.readyState) return; this.readyState = 1; this.fire('open', new w.Event('open')); }, 30); }
    fire(type, ev) { if (this['on' + type]) this['on' + type](ev); this.dispatchEvent(ev); }
    reply(o) { this.fire('message', new w.MessageEvent('message', { data: JSON.stringify(o) })); }
    tokens(tokens, more = {}) { this.reply({ tokens, final_audio_proc_ms: 0, total_audio_proc_ms: 0, ...more }); }
    send(d) { if (typeof d !== 'string') { this.audio += d.byteLength; if (!d.byteLength) this.tokens([], { finished: true }); return; } if (d === '') this.tokens([], { finished: true }); }
    close(c = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.fire('close', new w.CloseEvent('close', { code: c, wasClean: true })); }
  };
  await waitFor(() => vis('ready') && !el('startBtn').disabled, 10000);
}
async function goLive() { el('startBtn').click(); await waitFor(() => /^Listening/.test(el('liveState').textContent) && sock().audio > 0); }
async function setup(pdf = 'wide60') {
  $('lap').src = '../src/view/?fakedb&translate'; await T.sleep(1500);
  lw().__sunsetTest = { quietMs: 1500 };
  await T.pickPdf(pdf);
  const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
  T.openPhone('phA', '&translate'); await T.sleep(800);
  T.typeCode('phA', code);
  await waitFor(() => T.visible('phA', 'mainScreen'));
  await waitFor(() => T.visible('lap', 'stage'));
  return code;
}
const seat = (code, uid) => lw().__relay.set(`rooms/${code}/translator`, { uid, name: 'x' });
try {
$('lap').style.flex = 'none'; let code = await setup();
const sz = () => [canvas().width, canvas().height];
const clear = () => rect(canvas()).bottom <= rect(lap('caption')).top + 0.5 && rect(canvas()).top >= -0.5;
await waitFor(canvas); await T.sleep(300);
const full = sz();
// captions before any translator
tick('translatorBtn').click(); await T.sleep(200);
tick('trCaptions').click();
ok('H1 captions on with no translator', await waitFor(() => !lap('caption').hidden && canvas().height < full[1]) && shown() === '|');
await T.sleep(300);
ok('H2 ticker label says Captions on', tick('translatorBtn').textContent === 'Translator\nCaptions on', tick('translatorBtn').textContent);
// double taps
tick('trCaptions').click(); tick('trCaptions').click(); await T.sleep(500);
ok('H3 double tap on switch: ends Off once', lap('caption').hidden && tick('trCaptions').getAttribute('aria-checked') === 'false');
tick('trCaptions').click(); tick('trCaptions').click(); await T.sleep(500);
ok('H4 double tap on switch: ends On', !lap('caption').hidden && tick('trCaptions').getAttribute('aria-checked') === 'true');
// new PDF while captions on
await T.pickPdf('four3'); await waitFor(() => canvas() && Math.abs(canvas().width / canvas().height - 4 / 3) < 0.02); await T.sleep(1800);
ok('I1 new PDF with captions on: stays clear of the strip', !lap('caption').hidden && clear(), [rect(canvas()).bottom, rect(lap('caption')).top]);
await T.pickPdf('a4'); await T.sleep(2000);
ok('I2 A4 picked: clear', canvas().width < canvas().height && clear());
// resize
$('lap').style.flex = 'none';
for (const [W, H] of [[1920, 1080], [800, 600], [700, 900], [1280, 720]]) {
  $('lap').width = W; $('lap').height = H; await T.sleep(900);
  const s = rect(lap('caption'));
  ok(`J ${W}x${H}: slide clear, strip at bottom`, clear() && Math.abs(s.bottom - H) < 1 && rect(canvas()).right <= W + 0.5, [rect(canvas()).bottom, s.top]);
}
// invite column + captions + resize + black
tick('trCaptions'); await lw().__relay.push(`rooms/${code}/cmds`, { type: 'inviteShow', at: Date.now() });
await waitFor(() => !lap('invite').hidden); await T.sleep(500);
$('lap').width = 800; $('lap').height = 600; await T.sleep(900);
ok('J5 column + strip after resize 800x600: no overlap', clear() && rect(canvas()).right <= rect(lap('invite')).left + 0.5 && rect(lap('invite')).bottom <= rect(lap('caption')).top + 0.5);
{ const col = rect(lap('invite')); const parts = [...lap('invite').children].map(rect); ok('J6 column content fits at 800x600', parts.every((p) => p.top >= col.top - 0.5 && p.bottom <= col.bottom + 0.5), parts.map((p) => [p.top, p.bottom]).concat([[col.top, col.bottom]])); }
T.key('b'); await T.sleep(600);
ok('K1 black: column gone, black covers all', lap('invite').hidden && lw().getComputedStyle(lap('black')).opacity === '1');
T.key('b'); await T.sleep(400);
// R and re-pair
T.key('r'); await T.sleep(600);
ok('L1 R: pairing screen, stage (and strip) hidden', lap('stage').hidden && !lap('start').hidden);
$('phA').src = 'about:blank'; await T.sleep(200);
$('phA').src = '../src/remote/?fakedb&translate&fakeuid=phC'; await T.sleep(1000);
T.typeCode('phA', code); await waitFor(() => T.visible('phA', 'mainScreen')); await waitFor(() => !lap('stage').hidden); await T.sleep(600);
tick('translatorBtn').click(); await T.sleep(400);
ok('L2 new ticker sees switch On, strip still there, slide clear', tick('trCaptions').getAttribute('aria-checked') === 'true' && !lap('caption').hidden && clear(), tick('trCaptions').getAttribute('aria-checked'));
// translator phone sizes
await lw().__relay.set(`rooms/${code}/translator`, { uid: 'trPh', name: 'x' });
for (const [W, H] of [[375, 620], [390, 780]]) {
  $('trPh').style.flex = 'none'; $('trPh').width = W; $('trPh').height = H;
  await openTr('trPh', code);
  const wide = () => doc('trPh').documentElement.scrollWidth - doc('trPh').documentElement.clientWidth;
  const fit = (n) => ok(`M ${W}x${H} ${n}: no sideways scroll`, wide() <= 0, { over: wide(), tall: doc('trPh').documentElement.scrollHeight });
  fit('ready');
  await goLive(); sock().tokens([R('Supercalifragilistic'.repeat(12))]); await T.sleep(300);
  for (const s of doc('trPh').querySelectorAll('.mic-select')) { s.add(new w.Option('External USB Audio Interface With A Very Long Device Name (1234:abcd)', 'z')); s.value = 'z'; }
  fit('live, long word and mic name');
  el('liveNote').textContent = 'Microphone in use: ' + 'x'.repeat(60); fit('live, long note');
  sock().reply({ tokens: [], error_code: 402, error_type: 'organization_balance_exhausted', error_message: 'x' });
  await waitFor(() => vis('stopped')); fit('stopped');
}
// ticker sheet at phone size
$('phA').style.flex = 'none';
for (const [W, H] of [[375, 620], [390, 780]]) {
  $('phA').width = W; $('phA').height = H; await T.sleep(300);
  const d = doc('phA').documentElement;
  ok(`N ${W}x${H} ticker sheet: no sideways scroll`, d.scrollWidth <= d.clientWidth, { h: d.scrollHeight });
}
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
