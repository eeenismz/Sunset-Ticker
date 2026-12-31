// Stage 3: 15 minutes of translation with a made-up Soniox: speech, pauses, slide changes and three drops.
// Takes about 16 minutes. Command: translate-steps.js, with TIMEOUT=1200000 and CHROME_FLAGS also --js-flags=--expose-gc --enable-precise-memory-info.
const report = {};
try {
const MINUTES = 15;
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(15); } return null; };
const el = (id) => doc('trPh').getElementById(id);
const lap = (id) => doc('lap').getElementById(id);
$('trPh').style.flex = 'none';
$('lap').src = '../src/view/?fakedb&translate';
await T.sleep(1200);
await T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
T.openPhone('phA', '&translate&room=' + code);
await waitFor(() => T.db().rooms[code].meta.remote === 'phA');
const relay = $('phA').contentWindow.__relay;
await $('lap').contentWindow.__relay.set(`rooms/${code}/translator`, { uid: 'trPh', name: 'iPhone' });
localStorage.setItem('sunset-translator-pass', code + '|p1');
T.openTranslator('trPh', '&translate&room=' + code);
await T.sleep(700);
const w = $('trPh').contentWindow;
const { socks, keyBodies, key } = T.stubSoniox('trPh');
key.resume = true;
const sock = () => socks[socks.length - 1];
const vis = (n) => !el('s-' + n).hidden;
const cmd = (c) => relay.push(`rooms/${code}/cmds`, { ...c, at: Date.now() });
await waitFor(() => el('startBtn').textContent === 'Start');
el('startBtn').click();
const listening = () => vis('live') && /^Listening/.test(el('liveState').textContent) && sock().readyState === 1 && sock().audio > 0;
await waitFor(() => listening());
await cmd({ type: 'captions', on: true });
ok('captions are on', await waitFor(() => T.db().rooms[code].state.captions === true));

const START = performance.now(), END = START + MINUTES * 60000;
const minutes = [];                 // one row a minute
const lags = []; let late = 0, last = performance.now();
const lagTimer = setInterval(() => { const n = performance.now(); if (n - last - 100 > 200) late++; last = n; }, 100); // the page was busy
const drops = [[4, 2000], [8, 25000], [12, 6000]];
const good = key.answer;
let n = 0, longest = 0, wrongScreen = 0, nextRow = START + 60000, nextSlide = START + 20000, recovered = 0;
const words = 'and the grace of our Lord be with all of you today as we worship together'.split(' ');
while (performance.now() < END) {
  // one sentence: unfinished words growing 4 times a second, then finished
  n++;
  const s = words.slice(0, 5 + (n % 10));
  for (let i = 1; i <= s.length; i++) {
    if (sock().readyState === 1) sock().tokens([{ text: 'คำ', is_final: true, translation_status: 'original', language: 'th' },
      { text: ' ' + s.slice(0, i).join(' '), is_final: false, translation_status: 'translation', language: 'en' }]);
    await T.sleep(250);
  }
  const mark = '#' + n;
  const t0 = performance.now();
  sock().tokens([{ text: ' ' + s.join(' ') + ' ' + mark, is_final: true, translation_status: 'translation', language: 'en' }, { text: '<end>', is_final: true }]);
  const seen = await waitFor(() => lap('captionText').textContent.includes(mark), 3000);
  lags.push(seen ? performance.now() - t0 : 3000);
  longest = Math.max(longest, T.db().rooms[code].caption.text.length);
  if (!vis('live')) wrongScreen++;
  if (n % 12 === 0) await T.sleep(9000); // the speaker is quiet: the words fade
  if (performance.now() > nextSlide) { nextSlide += 20000; await cmd({ type: n % 2 ? 'next' : 'prev' }); }
  if (drops.length && performance.now() - START > drops[0][0] * 60000) {
    const [, ms] = drops.shift();
    key.down = true; key.answer = () => { throw new TypeError('offline'); };
    sock().drop(); await T.sleep(ms);
    key.down = false; key.answer = good;
    if (await waitFor(listening, 15000)) recovered++;
    await T.sleep(300);
  }
  if (performance.now() > nextRow) {
    nextRow += 60000;
    window.gc && window.gc();
    minutes.push({ mb: +(performance.memory.usedJSHeapSize / 1e6).toFixed(1), nodes: doc('lap').querySelectorAll('*').length + doc('trPh').querySelectorAll('*').length,
      lag: Math.round(lags.slice(-8).sort((a, b) => a - b)[4] || 0), dbKB: Math.round((localStorage.getItem('sunset-fakedb') || '').length / 1000), late });
  }
}
clearInterval(lagTimer);
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const a = sock().audio; await T.sleep(5000);
ok('after 15 minutes: still live, sound still flows', listening() && Math.abs((sock().audio - a) / 32000 - 5) < 1, (sock().audio - a) / 32000);
ok('never left the live screen', wrongScreen === 0, wrongScreen);
ok('all three drops repaired', recovered === 3, recovered);
ok('every sentence reached the laptop', lags.every((l) => l < 3000), lags.length);
ok('not slower at the end', mid(lags.slice(-20)) <= mid(lags.slice(0, 20)) + 100, [Math.round(mid(lags.slice(0, 20))), Math.round(mid(lags.slice(-20))), Math.round(Math.max(...lags))]);
ok('caption never over 600 characters', longest <= 600, longest);
ok('page parts do not pile up', Math.abs(minutes.at(-1).nodes - minutes[1].nodes) <= 20, [minutes[1].nodes, minutes.at(-1).nodes]);
ok('memory does not keep growing', minutes.at(-1).mb - minutes[4].mb < 15, minutes.map((m) => m.mb));
ok('few keys used', keyBodies.length <= 20, keyBodies.length);
report.minutes = { pass: true, value: minutes };
el('stopBtn').click();
ok('Stop works at the end', await waitFor(() => vis('ready')), el('readyNote').textContent);
const quiet = sock().audio; await T.sleep(1000);
ok('microphone off after Stop', sock().audio === quiet);
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 500) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
