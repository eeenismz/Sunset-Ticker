// M7 Milestone 2 edge cases, translator phone: mic closing, caption limits, offline, replaced, reload.
// CHROME_FLAGS="--autoplay-policy=no-user-gesture-required --use-fake-device-for-media-stream --use-fake-ui-for-media-stream" node tests/m2-cdp.mjs <base>/tests/m3-harness.html tests/m2-edge-tr-steps.js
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
const code = await setup();
await seat(code, 'trPh'); await openTr('trPh', code);
await goLive();
ok('A0 one open mic while live', openTracks() === 1, openTracks());
el('stopBtn').click(); await waitFor(() => vis('ready')); await T.sleep(400);
ok('A1 Stop closes the mic', openTracks() === 0, openTracks());
gumDelay = 1200;
el('startBtn').click(); await T.sleep(100); el('stopBtn').click(); await T.sleep(2200);
ok('A2 Stop before mic opened: mic closed', openTracks() === 0, openTracks());
keyStatus = 403;
el('startBtn').click(); await waitFor(() => vis('stopped'), 6000); await T.sleep(2200);
ok('A3 key refused while mic still opening: mic closed', openTracks() === 0, { open: openTracks(), stopped: vis('stopped') });
keyStatus = 200; el('changeBtn').click(); await T.sleep(200);
gumDelay = 0;
await goLive(); sock().reply({ tokens: [], error_code: 402, error_type: 'organization_balance_exhausted', error_message: 'x' });
await waitFor(() => vis('stopped')); await T.sleep(400);
ok('A4 Soniox error while live: mic closed', openTracks() === 0, openTracks());
el('againBtn').click(); el('againBtn').click();
await waitFor(() => openTracks() > 0); await T.sleep(600);
ok('A5 Start again tapped twice: one mic, live screen', openTracks() === 1 && vis('live'), openTracks());
el('stopBtn').click(); el('stopBtn').click(); await waitFor(() => vis('ready'));
el('startBtn').click(); el('startBtn').click(); await waitFor(() => openTracks() > 0); await T.sleep(600);
ok('A6 Start tapped twice: one mic', openTracks() === 1, openTracks());

// B: caption limit at a sentence end
const n0 = socks.length;
sock().tokens([R('a '.repeat(299) + 'ab')]);
await waitFor(() => (room(code).caption || {}).text?.length >= 590);
const len600 = room(code).caption.text.length;
sock().tokens([END]);
sock().tokens([R(' next', false)]);
await T.sleep(700);
ok('B1 caption after a sentence end stays <= 600 (rules limit)', room(code).caption.text.length <= 600, { before: len600, after: room(code).caption.text.length });
// C: long word and Thai cut
sock().tokens([R('ก้'.repeat(500))]); await T.sleep(500);
ok('C1 Thai with no spaces cut within limit, no leading mark', room(code).caption.text.length <= 600 && !/^\p{M}/u.test(room(code).caption.text), room(code).caption.text.length);
sock().tokens([R(' ' + 'W'.repeat(280))]); await T.sleep(500);
ok('C2 very long word wraps inside the screen', lap('captionBox').scrollWidth <= lap('captionBox').clientWidth + 1 && rect(lap('captionText')).right <= lw().innerWidth, [lap('captionBox').scrollWidth, lap('captionBox').clientWidth]);

// D: offline and back
const fdb = await w.eval("import('../shared/fake-db.js?v=__V__')");
fdb.setOffline(true); await T.sleep(200);
ok('D1 offline shows on the phone', el('statusText').textContent === 'No connection', el('statusText').textContent);
sock().tokens([R(' lost words', true)]); await T.sleep(600);
ok('D2 nothing written while offline', !/lost words/.test(room(code).caption.text));
fdb.setOffline(false); await T.sleep(500);
ok('D3 back online: still live with mic', vis('live') && openTracks() === 1);
sock().tokens([R(' back again', true)]);
ok('D4 captions resume after reconnect', await waitFor(() => /back again/.test(shown())));
// offline, removed meanwhile, back
fdb.setOffline(true); await lw().__relay.remove(`rooms/${code}/translator`); await T.sleep(300);
fdb.setOffline(false);
ok('D5 removed while offline: removed screen on return', await waitFor(() => vis('removed')), el('statusText').textContent);
await T.sleep(400);
ok('D6 and mic closed', openTracks() === 0, openTracks());

// E: replaced by another phone
await seat(code, 'trPh'); await openTr('trPh', code); await goLive();
await seat(code, 'other');
ok('E1 replaced: removed screen, mic closed', await waitFor(() => vis('removed')) && (await T.sleep(400), openTracks() === 0), openTracks());

// F: reload while live
await seat(code, 'trPh'); await openTr('trPh', code); await goLive();
sock().tokens([R('before reload')]); await waitFor(() => /before reload/.test(shown()));
await openTr('trPh', code);
ok('F1 reload: Ready screen, status ready', vis('ready') && room(code).trStatus?.state === 'ready', room(code).trStatus);
ok('F2 reload: old words fade', await waitFor(() => lap('captionBox').classList.contains('quiet'), 4000));
await goLive(); sock().tokens([R('after reload')]);
ok('F3 after reload captions appear', await waitFor(() => /after reload/.test(shown())));

// G: removed while the mic is still opening
el('stopBtn').click(); await waitFor(() => vis('ready')); await T.sleep(300);
gumDelay = 1200; el('startBtn').click(); await T.sleep(150);
await lw().__relay.remove(`rooms/${code}/translator`); await waitFor(() => vis('removed')); await T.sleep(2200);
ok('G1 removed while mic opening: mic closed', openTracks() === 0, openTracks());
gumDelay = 0;
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
