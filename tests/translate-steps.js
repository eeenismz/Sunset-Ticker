// Live translation, Stage 1 (phone only). Runs inside tests/m3-harness.html with the real Soniox SDK (from the CDN),
// Chrome's fake microphone, a stubbed key endpoint and a stubbed Soniox WebSocket: nothing is sent to Soniox.
// CHROME_FLAGS="--autoplay-policy=no-user-gesture-required --use-fake-device-for-media-stream --use-fake-ui-for-media-stream" PATH=<node24>/bin \
//   node tests/m2-cdp.mjs <base>/tests/m3-harness.html tests/translate-steps.js
const report = {};
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(50); } return null; };
const el = (id) => doc('phA').getElementById(id);
const txt = (id) => el(id).textContent;

T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());

// Flag off: no Translate button, Disconnect keeps the full width.
T.openPhone('phA');
await T.sleep(800);
T.typeCode('phA', code);
await waitFor(() => T.visible('phA', 'mainScreen'));
ok('flag off: Translate button hidden', el('translateBtn').hidden);
ok('flag off: Disconnect is full width', Math.abs(el('disconnectBtn').offsetWidth - el('lastRow').offsetWidth) < 2);

// Flag on.
T.openPhone('phA', '&translate');
await T.sleep(1200);
await waitFor(() => T.visible('phA', 'mainScreen')); // resumes the room
const w = $('phA').contentWindow;
w.localStorage.removeItem('sunset-translate-pin');
let keyAnswer = () => new w.Response('{"api_key":"temp_test"}', { status: 200 });
const pins = [];
const realFetch = w.fetch.bind(w);
w.fetch = async (u, o) => (String(u).includes('soniox-key') ? (pins.push(JSON.parse(o.body).pin), keyAnswer()) : realFetch(u, o));

const socks = [];
w.WebSocket = class extends w.EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url, protocols) {
    super();
    Object.assign(this, { url, protocols, readyState: 0, audio: 0, config: null, bufferedAmount: 0 });
    socks.push(this);
    setTimeout(() => { this.readyState = 1; this.fire('open', new w.Event('open')); }, 30);
  }
  fire(type, ev) { if (this['on' + type]) this['on' + type](ev); this.dispatchEvent(ev); }
  reply(o) { this.fire('message', new w.MessageEvent('message', { data: JSON.stringify(o) })); }
  tokens(tokens, more = {}) { this.reply({ tokens, final_audio_proc_ms: 0, total_audio_proc_ms: 0, ...more }); }
  send(d) {
    if (typeof d !== 'string') { this.audio += d.byteLength; if (d.byteLength === 0) this.tokens([], { finished: true }); return; }
    if (d === '') { this.tokens([], { finished: true }); return; }
    const m = JSON.parse(d);
    if (m.model) this.config = m;
    if (m.type === 'ping') this.reply({ type: 'pong', id: m.id });
  }
  close(c = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.fire('close', new w.CloseEvent('close', { code: c, wasClean: true })); }
};

el('translateBtn').click();
ok('panel opens', await waitFor(() => T.visible('phA', 'translateScreen')));
ok('SDK loads and the PIN is asked for', await waitFor(() => /PIN/.test(txt('trStatus')) && !el('trPinForm').hidden), txt('trStatus'));
ok('language buttons locked without a PIN', el('trTh').disabled && el('trEn').disabled);
el('trPin').value = '246810';
el('trPinForm').requestSubmit();
ok('PIN saved: buttons unlocked, form gone', !el('trTh').disabled && el('trPinForm').hidden);

// Thai -> English
el('trTh').click();
ok('live after Speaking Thai', await waitFor(() => /Listening/.test(txt('trStatus'))), txt('trStatus'));
const s = socks[0];
const c = s.config || {};
ok('Soniox config: v6, one_way to English, 16 kHz PCM', c.model === 'stt-rt-v6' && c.translation?.type === 'one_way' && c.translation?.target_language === 'en' && c.audio_format === 'pcm_s16le' && c.sample_rate === 16000, c);
ok('PIN sent to our endpoint', pins[0] === '246810');
ok('audio is streaming', await waitFor(() => s.audio > 16000), s.audio);
ok('active mic name shown', /In use: .+/.test(txt('trActive')), txt('trActive'));
ok('mic picker filled', el('trMic').options.length > 1, el('trMic').options.length);
ok('level meter moves', await waitFor(() => !/scaleX\(0(\.0+)?\)/.test(el('trLevel').style.transform)), el('trLevel').style.transform);

const spokenAt = Math.round(s.audio / 32) - 1000; // the first word was spoken about 1 s ago (16 kHz, 2 bytes)
const O = (text, is_final) => ({ text, is_final, translation_status: 'original', language: 'th', start_ms: spokenAt, end_ms: spokenAt + 200 });
const R = (text, is_final) => ({ text, is_final, translation_status: 'translation', language: 'en', source_language: 'th' });
s.tokens([O('พระเจ้า', false)]);
s.tokens([O('พระเจ้า', false), O('ทรงรัก', false), R('God', false)]);
s.tokens([O('พระเจ้า', true), O('ทรงรัก', false), R('God', false), R(' loves', false)]);
ok('unfinished text is replaced, not repeated', txt('trOrig') === 'พระเจ้าทรงรัก' && txt('trTrans') === 'God loves', [txt('trOrig'), txt('trTrans')]);
ok('unfinished part is in the dim span', el('trTrans').children[1].textContent === 'God loves' && el('trTrans').children[0].textContent === '');
s.tokens([O('ทรงรัก', true), R('God', true), R(' loves', true), { text: '<end>', is_final: true }]);
ok('final text is solid and appears once', el('trTrans').children[0].textContent === 'God loves\n' && el('trTrans').children[1].textContent === '', txt('trTrans'));
s.tokens([{ text: ' John 3:16', is_final: true, translation_status: 'none', language: 'en' }]);
ok('English inside Thai speech is shown as is', txt('trTrans') === 'God loves\nJohn 3:16', txt('trTrans'));
ok('delay measured from the spoken word (about 1 s here)', /delay (0\.[89]|1\.[0-3]) s, average/.test(txt('trInfo')), txt('trInfo'));

// The clicker still works while translating.
el('trBackBtn').click();
ok('back to the slides, button says Translating', T.visible('phA', 'mainScreen') && txt('translateBtn') === 'Translating');
el('nextBtn').click();
ok('Next works while translating', await waitFor(() => T.text('phA', 'pageLabel') === 'Page 2 of 60'), T.text('phA', 'pageLabel'));
const before = s.audio;
await T.sleep(500);
ok('audio keeps streaming meanwhile', s.audio > before);
el('translateBtn').click();
await waitFor(() => T.visible('phA', 'translateScreen'));
const mics = [...el('trMic').options];
el('trMic').value = mics[mics.length - 1].value;
el('trMic').dispatchEvent(new w.Event('change'));
await T.sleep(600);
const b2 = s.audio;
await T.sleep(400);
ok('switching the mic keeps the same session streaming', s.audio > b2 && socks.length === 1 && /In use/.test(txt('trActive')), txt('trActive'));

el('trStop').click();
ok('Stop finishes', await waitFor(() => /Stopped/.test(txt('trStatus')) && !el('trStart').hidden), txt('trStatus'));
ok('mic released after Stop', txt('trActive') === 'Not listening');
const b3 = s.audio; await T.sleep(300);
ok('no audio after Stop', s.audio === b3);

// English -> Thai, then a Soniox failure.
el('trEn').click();
await waitFor(() => /Listening/.test(txt('trStatus')));
ok('second start: one_way to Thai, old text cleared', socks[1]?.config?.translation?.target_language === 'th' && txt('trTrans') === '', socks[1]?.config?.translation);
socks[1].reply({ tokens: [], error_code: 403, error_type: 'temp_api_key_session_expired', error_message: 'x' });
ok('time limit: clear message, can start again', await waitFor(() => /time limit/.test(txt('trStatus')) && !el('trStart').hidden), txt('trStatus'));

el('trEn').click();
await waitFor(() => /Listening/.test(txt('trStatus')));
socks[socks.length - 1].reply({ tokens: [], error_code: 402, error_type: 'organization_balance_exhausted', error_message: 'x' });
ok('no credit: the message says so', await waitFor(() => /no credit left/.test(txt('trStatus')) && !el('trStart').hidden), txt('trStatus'));

// Wrong PIN.
keyAnswer = () => new w.Response('{"error":"bad_pin"}', { status: 403 });
el('trTh').click();
ok('wrong PIN: message and the form comes back', await waitFor(() => /Wrong PIN/.test(txt('trStatus')) && !el('trPinForm').hidden), txt('trStatus'));

// Quick stop while starting, then the laptop ends the session during a translation.
keyAnswer = () => new w.Response('{"api_key":"temp_test"}', { status: 200 });
el('trPin').value = '246810'; el('trPinForm').requestSubmit();
el('trTh').click(); el('trStop').click();
await T.sleep(1000);
ok('Stop while starting returns to idle', !el('trStart').hidden && txt('trActive') === 'Not listening', txt('trStatus'));
el('trTh').click();
await waitFor(() => /Listening/.test(txt('trStatus')));
const last = socks[socks.length - 1];
doc('lap').defaultView.dispatchEvent(new Event('pagehide'));
ok("session end: That's a wrap", await waitFor(() => T.visible('phA', 'wrapScreen')));
await T.sleep(800);
const b4 = last.audio; await T.sleep(400);
ok('session end stops the translation', last.audio === b4 && txt('trActive') === 'Not listening');

const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
