// Speed test (test build only): Normal / Faster, the Soniox region, and the delay numbers. Command and CHROME_FLAGS: translate-steps.js.
const report = {};
try {
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(30); } return null; };
const el = (id) => doc('trPh').getElementById(id);
$('trPh').style.flex = 'none';
$('lap').src = '../src/view/?fakedb&translate';
await T.sleep(1200);
await T.pickPdf('wide60');
const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
await $('lap').contentWindow.__relay.set(`rooms/${code}/translator`, { uid: 'trPh', name: 'iPhone' });
localStorage.setItem('sunset-translator-pass', code + '|p1');
localStorage.removeItem('sunset-translator-speed');
T.openTranslator('trPh', '&translate&speedtest&room=' + code);
await T.sleep(700);
const w = $('trPh').contentWindow;
const { socks, key } = T.stubSoniox('trPh');
const sock = () => socks[socks.length - 1];
const live = () => waitFor(() => /^Listening/.test(el('liveState').textContent) && !el('s-live').hidden && sock()?.config && sock().audio > 32000);
const ready = () => waitFor(() => !el('s-ready').hidden && el('startBtn').textContent === 'Start');
await ready();
ok('speed choice shows, Normal first', !el('speed').hidden && el('speedNormal').getAttribute('aria-pressed') === 'true');
ok('ready screen still fits 375x620', doc('trPh').documentElement.scrollHeight <= 620, doc('trPh').documentElement.scrollHeight);

// ---------- Normal ----------
el('startBtn').click();
await live();
ok('no church words: no empty lists', sock().config.context.general.length === 2 && !('terms' in sock().config.context));
ok('Normal: no extra settings, US server', !('endpoint_latency_adjustment_level' in sock().config) && /\/\/stt-rt\.soniox\.com/.test(sock().url), sock().url);
// Three sentences whose first words were spoken 1 s, 2 s and 6 s ago (16 kHz, 2 bytes: 32 bytes per ms)
for (const ago of [1000, 2000]) await say(ago);
await waitFor(() => sock().audio / 32 > 6200, 9000);
await say(6000);
async function say(ago) {
  await waitFor(() => sock().audio / 32 > ago + 100);
  const at = Math.round(sock().audio / 32) - ago;
  sock().tokens([{ text: 'คำ', is_final: true, translation_status: 'original', language: 'th', start_ms: at, end_ms: at + 100 },
    { text: 'word', is_final: true, translation_status: 'translation', language: 'en' }, { text: '<end>', is_final: true }]);
  await T.sleep(60);
}
el('stopBtn').click();
await ready();
const m = el('readyNote').textContent.match(/Normal: typical delay ([\d.]+) s, slowest ([\d.]+) s, 3 sentences/) || [];
ok('typical is the middle one, slowest the largest', Math.abs(m[1] - 2) <= 0.3 && Math.abs(m[2] - 6) <= 0.3, el('readyNote').textContent);

// ---------- Faster, Japan ----------
key.answer = () => new w.Response(JSON.stringify({ api_key: 'temp_test', region: 'jp', terms: [['มหาสนิท', 'Communion'], ['มาระโก', 'Mark', 'th'], ['ครับ', 'yes', 'en'], ...Array.from({ length: 400 }, (_, i) => ['คำ' + i, 'word' + i])] }), { status: 200 });
el('speedFaster').click();
ok('Faster is remembered', localStorage.getItem('sunset-translator-speed') === 'faster' && el('speedFaster').getAttribute('aria-pressed') === 'true');
el('startBtn').click();
await live();
const c = sock().config;
ok("Faster: Soniox's low-delay settings are sent", c.endpoint_latency_adjustment_level === 2 && c.endpoint_sensitivity === 0.3 && c.max_endpoint_delay_ms === 1500);
ok('Japan key: the Japan server is used', /\/\/stt-rt\.jp\.soniox\.com/.test(sock().url), sock().url);
ok('church words: the spoken language first, only the right ones', c.context.terms.slice(0, 3).join() === 'มหาสนิท,มาระโก,คำ0' && c.context.translation_terms[0].source === 'มหาสนิท' && c.context.translation_terms[0].target === 'Communion');
ok('church words: a long list is cut', JSON.stringify(c.context).length < 6000 && c.context.terms.length > 50, JSON.stringify(c.context).length);
el('stopBtn').click();
await ready();
ok('nothing measured: plain Stopped', el('readyNote').textContent === 'Stopped.', el('readyNote').textContent);
el('pickEn').click(); el('startBtn').click(); await live();
const e = sock().config.context;
ok('English spoken: the pairs turned around', e.translation_terms[0].source === 'Communion' && e.translation_terms[0].target === 'มหาสนิท' && e.terms.includes('yes') && !e.terms.includes('Mark'));
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 400) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
