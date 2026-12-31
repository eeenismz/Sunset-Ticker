// The slide is drawn with exactly as many pixels as it takes on screen (any difference makes text soft), fills a screen
// of its own shape, and has no empty edge. Runs in tests/m3-harness.html (command: see m7-steps.js).
const report = {};
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const engine = await import('../src/view/pdf-render.js');
// One-page PDF, painted red all over. 1706.6666 x 960 is the page size church-slide exports.
const redPdf = (w, h) => {
  const draw = `1 0 0 rg 0 0 ${w} ${h} re f`;
  return new Blob([`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Contents 4 0 R/Resources<<>>>>endobj\n4 0 obj<</Length ${draw.length}>>stream\n${draw}\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF`]);
};
const SCREENS = [[1920, 1080], [1920, 963], [1920, 896], [1344, 1080], [1280, 720], [1024, 768], [1440, 900], [1711, 963], [1366, 768]];
try {
  for (const [name, w, h] of [['church-slide', '1706.6666666666665151', '960.'], ['16:9', 960, 540], ['4:3', 720, 540], ['A4', 595.28, 841.89]]) {
    const pdf = await engine.openPdf(redPdf(w, h));
    for (const dpr of [1, 1.25, 2]) {
      Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
      const bad = [];
      for (const [W, H] of SCREENS) {
        const c = await engine.renderPage(pdf, 1, W, H).promise;
        const cw = parseFloat(c.style.width), ch = parseFloat(c.style.height);
        const px = (x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data];
        const red = (p) => p[0] > 240 && p[1] < 15 && p[3] > 240;
        if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) bad.push(`${W}x${H} drawn ${c.width}x${c.height}, shown ${cw * dpr}x${ch * dpr}`);
        if ((W - cw) % 2 || (H - ch) % 2 || cw > W || ch > H) bad.push(`${W}x${H} bars not whole pixels: ${cw}x${ch}`);
        if (!red(px(c.width - 1, c.height >> 1)) || !red(px(c.width >> 1, c.height - 1)) || !red(px(0, 0))) bad.push(`${W}x${H} empty edge`);
        if (name === 'church-slide' && W === 1920 && H === 1080 && (cw !== 1920 || ch !== 1080)) bad.push(`full screen not filled: ${cw}x${ch}`);
        engine.freeCanvas(c);
      }
      ok(`${name}, pixel ratio ${dpr}: ${SCREENS.length} screen sizes sharp`, !bad.length, bad.length ? bad : undefined);
    }
  }
} catch (e) { ok('no crash', false, String(e && e.stack || e)); }
return report;
