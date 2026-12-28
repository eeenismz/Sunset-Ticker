// Room code field: six digits must fit without the field scrolling sideways (seen on a real iPhone, 2026-12-29).
// PATH=<node24>/bin node tests/m2-cdp.mjs <base>/tests/m3-harness.html tests/code-field-steps.js
const report = {};
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, value: extra }; };
for (const width of [320, 390, 430]) {
  $('phA').width = width;
  T.openPhone('phA');
  await T.sleep(1200);
  const d = doc('phA'), input = d.getElementById('codeInput');
  input.value = '134074';
  input.dispatchEvent(new Event('input'));
  const measure = () => { input.scrollLeft = 999; const v = input.scrollLeft; input.scrollLeft = 0; return v; };
  const now = measure();
  input.style.width = '100%'; // the old width, to prove that this check can fail
  const old = measure();
  input.style.width = '';
  ok(width + ': six digits fit', now === 0, { canScroll: now, withOldWidth: old });
  ok(width + ': the old width did scroll', old > 0, old);
  const page = d.scrollingElement;
  page.scrollLeft = 999;
  ok(width + ': page does not scroll sideways', page.scrollLeft === 0, page.scrollLeft);
}
const all = Object.values(report);
report.summary = { passed: all.filter((r) => r.pass).length, total: all.length };
return report;
