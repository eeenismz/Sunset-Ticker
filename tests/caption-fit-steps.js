// M7 Milestone 2: the caption strip never covers the slide, on 16:9 and 4:3 projectors, with 16:9, 4:3 and A4 slides,
// in Thai and English, with and without the translator column. Runs in tests/m3-harness.html (command: see m7-steps.js).
const report = {};
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(50); } return null; };
const TEXT = {
  en: ['For God so loved the world that he gave his one and only Son,\n', 'that whoever believes in him shall not perish but have eternal life. This is the promise we hold on to every single day'],
  th: ['เพราะว่าพระเจ้าทรงรักโลก จนได้ทรงประทานพระบุตรองค์เดียวของพระองค์\n', 'เพื่อทุกคนที่วางใจในพระบุตรนั้นจะไม่พินาศ แต่มีชีวิตนิรันดร์ นี่คือพระสัญญาที่เรายึดมั่นอยู่ทุกวัน ทั้งที่ปู่ผู้นั้น'],
};
const FIXTURES = ['wide60', 'four3', 'a4']; // 16:9, 4:3 and A4 portrait slides
const lap = (id) => doc('lap').getElementById(id);
const r = (e) => e.getBoundingClientRect();
const canvas = () => lap('slide').querySelector('canvas');
try {
  for (const [screen, W, H] of [['16:9', 1280, 720], ['4:3', 1024, 768]]) {
    $('lap').style.flex = 'none'; $('lap').width = W; $('lap').height = H; // flex none: or the harness squeezes it
    for (const pdf of FIXTURES) {
      $('lap').src = '../src/view/?fakedb&translate&' + pdf;
      await T.sleep(900);
      await T.pickPdf(pdf);
      const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
      const relay = $('lap').contentWindow.__relay;
      const cmd = (type, on) => relay.push(`rooms/${code}/cmds`, { type, ...(on === undefined ? {} : { on }), at: relay.TS });
      T.key('ArrowRight');
      await waitFor(() => !lap('stage').hidden && canvas());
      await T.sleep(150);
      const full = r(canvas());
      await cmd('captions', true);
      await waitFor(() => !lap('caption').hidden && r(canvas()).bottom <= r(lap('caption')).top + 0.5);
      await T.sleep(300); // the slide is drawn again at its new size
      const strip = r(lap('caption'));
      ok(`${screen} ${pdf}: real screen shape`, doc('lap').defaultView.innerWidth === W && doc('lap').defaultView.innerHeight === H);
      const on = r(canvas());
      const pct = Math.round((on.height / full.height) * 100);
      ok(`${screen} ${pdf}: slide above the strip`, on.bottom <= strip.top + 0.5 && on.top >= 0 && on.left >= 0 && on.right <= W, pct + '% size, strip ' + (strip.height / H * 100).toFixed(1) + '%');
      for (const lang of ['en', 'th']) {
        await relay.set(`rooms/${code}/caption`, { text: TEXT[lang][0], live: TEXT[lang][1], lang, n: lang === 'en' ? 1 : 2 });
        await doc('lap').fonts.ready;
        await T.sleep(60);
        const lines = [...lap('captionLive').getClientRects()];
        const last = lines[lines.length - 1];
        ok(`${screen} ${pdf} ${lang}: newest line inside the strip, slide unmoved`, last.bottom <= strip.bottom + 0.5 && last.right <= W && r(canvas()).height === on.height && r(canvas()).top === on.top);
      }
      await cmd('inviteShow');
      await waitFor(() => !lap('invite').hidden && r(canvas()).right <= r(lap('invite')).left + 0.5);
      await waitFor(() => lap('inviteQr').querySelector('svg'));
      const col = r(lap('invite'));
      const parts = [...lap('invite').children].map(r);
      ok(`${screen} ${pdf}: slide, translator column and strip don't overlap`, r(canvas()).right <= col.left + 0.5 && col.bottom <= strip.top + 0.5 && r(canvas()).bottom <= strip.top + 0.5);
      ok(`${screen} ${pdf}: column content fits`, parts.every((p) => p.top >= col.top && p.bottom <= col.bottom + 0.5), { top: parts[0].top, bottom: parts[2].bottom, col: col.bottom });
      await cmd('inviteHide');
      doc('lap').defaultView.dispatchEvent(new Event('pagehide'));
    }
  }
} catch (e) { report.EXCEPTION = { pass: false, value: String((e && e.stack) || e).slice(0, 400) }; }
const all = Object.values(report);
report.summary = { passed: all.filter((x) => x.pass).length, total: all.length };
return report;
