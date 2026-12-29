// M7 Milestone 2: captions. Runs inside tests/m3-harness.html with the real Soniox SDK (from the CDN), Chrome's fake
// microphone, stubbed endpoints and a stubbed Soniox WebSocket: nothing is sent to Soniox.
// CHROME_FLAGS="--autoplay-policy=no-user-gesture-required --use-fake-device-for-media-stream --use-fake-ui-for-media-stream" PATH=<node24>/bin \
//   node tests/m2-cdp.mjs <base>/tests/m3-harness.html tests/translate-steps.js
const report = {};
try {
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(50); } return null; };
const el = (id) => doc('trPh').getElementById(id);
const lap = (id) => doc('lap').getElementById(id);
const tick = (id) => doc('phA').getElementById(id);
const lw = () => $('lap').contentWindow;
const room = (c) => (T.db().rooms || {})[c] || {};
const vis = (s) => !el('s-' + s).hidden;
const rect = (e) => e.getBoundingClientRect();
const canvas = () => lap('slide').querySelector('canvas');
const json = (w, status, data) => new w.Response(JSON.stringify(data), { status });

// ---------- Setup: laptop, ticker and an accepted translator ----------
$('lap').src = '../src/view/?fakedb&translate';
await T.sleep(1500);
lw().__sunsetTest = { quietMs: 1200 };
await T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
T.openPhone('phA', '&translate');
await T.sleep(800);
T.typeCode('phA', code);
await waitFor(() => T.visible('phA', 'mainScreen'));
await waitFor(() => T.visible('lap', 'stage'));
await lw().__relay.set(`rooms/${code}/translator`, { uid: 'trPh', name: 'iPhone' });
localStorage.setItem('sunset-translator-pass', code + '|p1');
localStorage.removeItem('sunset-translator-lang');
T.openTranslator('trPh', '&translate&room=' + code);
await T.sleep(700);

const w = $('trPh').contentWindow;
let keyAnswer = () => json(w, 200, { api_key: 'temp_test' });
const keyBodies = [];
const realFetch = w.fetch.bind(w);
w.fetch = async (u, o) => (String(u).includes('soniox-key') ? (keyBodies.push(JSON.parse(o.body)), keyAnswer()) : realFetch(u, o));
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
const sock = () => socks[socks.length - 1];
const O = (text, is_final, language = 'th') => ({ text, is_final, translation_status: 'original', language, start_ms: 0, end_ms: 200 });
const R = (text, is_final, language = 'en') => ({ text, is_final, translation_status: 'translation', language });
const END = { text: '<end>', is_final: true };

// ---------- Ready ----------
ok('ready screen, Start unlocks when the SDK is loaded', await waitFor(() => vis('ready') && !el('startBtn').disabled && el('startBtn').textContent === 'Start'), el('startBtn').textContent);
ok('Thai is the first choice', el('pickTh').getAttribute('aria-pressed') === 'true');
ok('ready: says the captions are not on the screen', el('s-ready').querySelector('.cap-title').textContent === 'Captions are not on the screen');
ok('ready status in the room', room(code).trStatus?.state === 'ready');

// ---------- The ticker's switch: only this changes the slide ----------
await waitFor(canvas);
await T.sleep(300);
const full = { w: canvas().width, h: canvas().height };
T.db(); tick('translatorBtn').click();
ok('switch shows Off', await waitFor(() => !tick('trCaptions').hidden && tick('trCaptions').getAttribute('aria-checked') === 'false'));
tick('trCaptions').click();
ok('captions on in the room', await waitFor(() => room(code).state?.captions === true));
ok('switch shows On', await waitFor(() => tick('trCaptions').getAttribute('aria-checked') === 'true'));
ok('strip shows', await waitFor(() => !lap('caption').hidden));
await waitFor(() => canvas().height < full.h);
const strip = rect(lap('caption'));
const slide1 = rect(canvas());
ok('slide ends above the strip', slide1.bottom <= strip.top + 0.5, { slide: slide1.bottom, strip: strip.top });
ok('slide keeps its shape', Math.abs(canvas().width / canvas().height - full.w / full.h) < 0.01);
ok('translator sees: captions are on the screen', await waitFor(() => el('s-ready').querySelector('.cap-title').textContent === 'Captions are on the screen'));

// ---------- Live, Thai to English ----------
el('startBtn').click();
ok('live screen at once', vis('live'));
ok('listening', await waitFor(() => /^Listening/.test(el('liveState').textContent)), el('liveState').textContent);
const c = sock().config || {};
ok('Soniox config: v6, one_way to English, 16 kHz PCM', c.model === 'stt-rt-v6' && c.translation?.type === 'one_way' && c.translation?.target_language === 'en' && c.audio_format === 'pcm_s16le' && c.sample_rate === 16000, c);
ok('key asked with the pass, never the PIN', keyBodies[0].pass === 'p1' && keyBodies[0].uid === 'trPh' && keyBodies[0].room === code && !('pin' in keyBodies[0]), keyBodies[0]);
ok('audio is streaming', await waitFor(() => sock().audio > 16000), sock().audio);
ok('level meter moves', await waitFor(() => el('vu').querySelectorAll('.lit').length > 0));
ok('says Hearing you', await waitFor(() => el('heard').textContent === 'Hearing you'));
ok('live status in the room', room(code).trStatus?.state === 'live');
ok('ticker: Translator: live, Captions on', await waitFor(() => tick('translatorBtn').textContent === 'Translator: live\nCaptions on'), tick('translatorBtn').textContent);
ok('ticker sheet says live', tick('trReadyTitle').textContent === 'Translator is live');

const box = lap('captionBox');
const shown = () => lap('captionText').textContent + '|' + lap('captionLive').textContent;
sock().tokens([O('พระเจ้า', false), R('God', false)]);
sock().tokens([O('พระเจ้า', true), R('God', false), R(' loves', false)]);
ok('unfinished words replace each other', await waitFor(() => shown() === '|God loves'), shown());
sock().tokens([O('ทรงรัก', true), R('God', true), R(' loves', true), END]);
ok('finished words appear once', await waitFor(() => lap('captionText').textContent.trim() === 'God loves' && !lap('captionLive').textContent), shown());
sock().tokens([{ text: ' John 3:16', is_final: true, translation_status: 'none', language: 'en' }]);
ok('English inside Thai speech is shown as is, on a new line', await waitFor(() => shown() === 'God loves\nJohn 3:16|'), shown());
ok('never writes the mark <end>', !/<end>/.test(JSON.stringify(room(code).caption)));
ok('caption text fits the strip', rect(box).bottom <= strip.bottom + 0.5 && rect(box).top >= strip.top);
ok('phone shows the latest line only', el('latest').textContent === 'John 3:16', el('latest').textContent);

// ---------- A pause: words fade, nothing else moves ----------
ok('words fade after the quiet time', await waitFor(() => box.classList.contains('quiet'), 4000));
await T.sleep(800);
ok('faded words are invisible, the strip stays', lw().getComputedStyle(box).opacity === '0' && !lap('caption').hidden);
const slide2 = rect(canvas());
ok('a pause does not move or resize the slide', slide2.top === slide1.top && slide2.width === slide1.width && slide2.height === slide1.height);
sock().tokens([R(' Amen', true), END]);
ok('new words bring the caption back at once', await waitFor(() => !box.classList.contains('quiet') && /Amen/.test(shown())) && lw().getComputedStyle(box).opacity === '1');
const n1 = room(code).caption.n;
ok('no resize when words come back', rect(canvas()).height === slide1.height);

// ---------- Long talk: stays inside the database limits and shows the newest words ----------
for (let i = 0; i < 40; i++) sock().tokens([R(` sentence number ${i} about grace`, true), ...(i % 3 === 2 ? [END] : [])]);
ok('long talk: newest words shown', await waitFor(() => /number 39 about grace/.test(shown())), shown().slice(-60));
ok('long talk: within 600 characters', room(code).caption.text.length <= 600, room(code).caption.text.length);
{ const r = lap('captionText').getClientRects(); const last = r[r.length - 1]; ok('long talk: last line is visible inside the strip', last.bottom <= strip.bottom + 1 && last.top >= strip.top, { last: last.bottom, strip: strip.bottom }); }
sock().tokens([R('x'.repeat(900), false)]);
ok('unfinished words within 300 characters', await waitFor(() => room(code).caption.live.length === 300), room(code).caption.live.length);
sock().tokens([R(' done', true), END]);
await waitFor(() => /done/.test(shown()));

// ---------- Black screen hides everything ----------
T.key('b');
await T.sleep(600);
{ const s = rect(lap('caption')); const top = doc('lap').elementsFromPoint(s.left + s.width / 2, s.top + s.height / 2); const b = lw().getComputedStyle(lap('black'));
  ok('black covers the strip', b.opacity === '1' && rect(lap('black')).bottom >= s.bottom && (lap('stage').compareDocumentPosition(lap('black')) & 4), top.length); }
ok('translator is told the screen is black', await waitFor(() => /black/.test(el('s-live').querySelector('.cap-note').textContent)));
T.key('b');

// ---------- Slides still work; the translator QR column and the strip together ----------
tick('trNextBtn').click();
ok('Next works while captions run', await waitFor(() => room(code).state?.page === 2));
const a0 = sock().audio;
await T.sleep(400);
ok('audio keeps streaming meanwhile', sock().audio > a0);

// ---------- Mic switch ----------
{ const sel = el('s-live').querySelector('.mic-select');
  ok('mic picker filled', sel.options.length > 1, sel.options.length);
  sel.value = sel.options[sel.options.length - 1].value;
  sel.dispatchEvent(new w.Event('change'));
  await T.sleep(600);
  const b2 = sock().audio; await T.sleep(400);
  ok('switching the mic keeps the same session', sock().audio > b2 && socks.length === 1); }

// ---------- Stop, captions off ----------
el('stopBtn').click();
ok('Stop goes back to Ready', await waitFor(() => vis('ready')));
ok('Stop: ready status', room(code).trStatus?.state === 'ready');
{ const b = sock().audio; await T.sleep(300); ok('no audio after Stop', sock().audio === b); }
ok('delay is reported after Stop', /s behind on average/.test(el('readyNote').textContent), el('readyNote').textContent);
tick('trCaptions').click();
ok('captions off: the strip leaves', await waitFor(() => lap('caption').hidden));
ok('captions off: slide is full size again', await waitFor(() => canvas().height === full.h && canvas().width === full.w));
tick('trCaptions').click();
await waitFor(() => !lap('caption').hidden);

// ---------- English to Thai, then failures ----------
el('pickEn').click();
el('startBtn').click();
await waitFor(() => /^Listening/.test(el('liveState').textContent) && sock().config);
ok('second start: one_way to Thai', sock().config.translation.target_language === 'th' && el('h-live').textContent === 'English to Thai');
ok('language remembered', localStorage.getItem('sunset-translator-lang') === 'en');
sock().tokens([O('God', true, 'en'), R('พระเจ้า', true, 'th'), R('ทรงรักโลก', false, 'th')]);
ok('Thai caption: text and language', await waitFor(() => shown() === 'พระเจ้า|ทรงรักโลก' && box.lang === 'th'), shown());
ok('caption counter goes up', room(code).caption.n > n1);
await doc('lap').fonts.ready;
ok('Thai caption font is loaded from our server', doc('lap').fonts.check('600 20px "Noto Sans Thai Looped"', 'พระเจ้า') && [...doc('lap').fonts].some((f) => /Looped/.test(f.family) && f.status === 'loaded'));
sock().reply({ tokens: [], error_code: 403, error_type: 'temp_api_key_session_expired', error_message: 'x' });
ok('time limit: stopped screen says why', await waitFor(() => vis('stopped') && /time limit/.test(el('stopReason').textContent)), el('stopReason').textContent);
ok('stopped status, ticker sees it', await waitFor(() => /Translator: stopped/.test(tick('translatorBtn').textContent)), tick('translatorBtn').textContent);
el('againBtn').click();
ok('Start again: live, same language', await waitFor(() => vis('live') && /^Listening/.test(el('liveState').textContent) && sock().config?.translation.target_language === 'th'));
sock().reply({ tokens: [], error_code: 402, error_type: 'organization_balance_exhausted', error_message: 'x' });
ok('no credit: the message says so', await waitFor(() => vis('stopped') && /no credit left/.test(el('stopReason').textContent)));
keyAnswer = () => json(w, 403, { error: 'bad_pass' });
el('againBtn').click();
ok('pass ended: says what to do', await waitFor(() => vis('stopped') && /sign-in has ended/.test(el('stopReason').textContent)), el('stopReason').textContent);
keyAnswer = () => json(w, 200, { api_key: 'temp_test' });
el('changeBtn').click();
ok('Change language goes back to Ready', vis('ready'));

// Quick stop while starting, then the ticker removes the translator during a translation.
el('startBtn').click(); el('stopBtn').click();
await T.sleep(800);
ok('Stop while starting returns to Ready', vis('ready'));
el('startBtn').click();
await waitFor(() => /^Listening/.test(el('liveState').textContent) && sock().audio > 0);
sock().tokens([R('ลาก่อน', true, 'th')]);
await waitFor(() => /ลาก่อน/.test(shown()));
tick('trRemoveBtn').click(); tick('trRemoveYes').click();
ok('removed while live: removed screen', await waitFor(() => vis('removed')));
{ const b = sock().audio; await T.sleep(500); ok('removed while live: the mic is closed', sock().audio === b); }
ok('removed: the words leave the screen, the strip stays', shown() === '|' && !lap('caption').hidden);
await T.sleep(600);
ok('removed: no caption is written afterwards', !room(code).caption);

// ---------- Room ends ----------
doc('lap').defaultView.dispatchEvent(new Event('pagehide'));
await T.sleep(500);
ok('room is gone and stays gone', !(T.db().rooms || {})[code], (T.db().rooms || {})[code]);
ok('session over: the strip is gone', lap('caption').hidden);
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
