// "Join the room" on the ticker's phone: our own number buttons, no phone keyboard, everything fits on the screen.
// Runs in tests/m3-harness.html (command: see m7-steps.js).
const report = {};
const ok = (name, cond, extra) => { report[name] = { pass: !!cond, ...(extra === undefined ? {} : { value: extra }) }; };
const waitFor = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await T.sleep(50); } return null; };
const el = (id) => doc('phA').getElementById(id);
const digit = (n) => doc('phA').querySelector(`.key[data-digit="${n}"]`);
const type = (s) => [...s].forEach((n) => digit(n).click());
const val = () => el('codeInput').value;
const next = () => [...doc('phA').querySelectorAll('.cell')].findIndex((c) => c.classList.contains('next'));
try {
  // Visible page sizes: iPhone SE 1 and SE 2/3 in Safari, 12 mini, 15, and Ee's Pro Max in Chrome and as an app.
  for (const [w, h] of [[320, 460], [375, 553], [375, 629], [393, 660], [430, 740], [430, 932]]) {
    $('phA').style.flex = 'none'; $('phA').width = w; $('phA').height = h;
    T.openPhone('phA');
    await waitFor(() => el('keypad') && el('clearBtn').disabled);
    await doc('phA').fonts.ready; await T.sleep(500);
    const page = doc('phA').scrollingElement, join = el('joinBtn').getBoundingClientRect();
    ok(`${w}x${h}: everything fits without scrolling`, h < 500 || (join.bottom <= h && page.scrollHeight <= h), { joinBottom: Math.round(join.bottom), page: page.scrollHeight });
    page.scrollLeft = 99; ok(`${w}x${h}: nothing sticks out sideways`, page.scrollLeft === 0);
    const k = [...doc('phA').querySelectorAll('.key')].map((b) => b.getBoundingClientRect());
    ok(`${w}x${h}: 12 buttons, each at least 44 px`, k.length === 12 && k.every((r) => r.width >= 44 && r.height >= 44), Math.round(k[0].height));
  }
  $('phA').width = 390; $('phA').height = 760;
  $('lap').src = '../src/view/?fakedb';
  await T.sleep(900); await T.pickPdf('wide60');
  const code = await waitFor(() => T.roomCode().length === 6 && T.roomCode());
  T.openPhone('phA'); await waitFor(() => el('keypad') && el('clearBtn').disabled); await T.sleep(500);
  ok('phone keyboard off, a tap on the boxes selects nothing', el('codeInput').inputMode === 'none' && doc('phA').defaultView.getComputedStyle(el('codeInput')).pointerEvents === 'none');
  ok('start: box 1 lit, Clear, delete and Join off', next() === 0 && el('clearBtn').disabled && el('deleteBtn').disabled && el('joinBtn').disabled);
  type('1203');
  ok('digits land in order, next box lit', val() === '1203' && next() === 4 && el('joinBtn').disabled, val());
  el('deleteBtn').click();
  ok('delete takes the last digit', val() === '120' && next() === 3, val());
  type('45678');
  ok('each box shows its own digit', [...doc('phA').querySelectorAll('.cell')].map((c) => c.textContent).join('') === '120456');
  ok('stops at 6 digits, Join on, no box lit', val() === '120456' && !el('joinBtn').disabled && next() === -1, val());
  el('clearBtn').focus(); el('clearBtn').click();
  ok('Clear empties all, Join off, focus stays on the buttons', val() === '' && next() === 0 && el('joinBtn').disabled && el('keypad').contains(doc('phA').activeElement));
  const K = $('phA').contentWindow.KeyboardEvent;
  for (const key of ['4', 'x', '2', 'Backspace', '9']) doc('phA').body.dispatchEvent(new K('keydown', { key, bubbles: true }));
  ok('a real keyboard types too', val() === '49', val());
  el('clearBtn').click();
  const wrong = code === '111111' ? '222222' : '111111';
  type(wrong); el('joinBtn').click();
  await waitFor(() => el('joinMsg').classList.contains('error'));
  ok('wrong code: message shown on screen, digits kept', /No room/.test(el('joinMsg').textContent) && val() === wrong && !el('joinBtn').disabled && el('joinMsg').getBoundingClientRect().top >= 0 && el('joinHelper').hidden, el('joinMsg').textContent);
  el('clearBtn').click();
  ok('Clear removes the message too', !el('joinMsg').textContent && !el('joinHelper').hidden);
  type(code); el('joinBtn').click();
  ok('right code: joined', await waitFor(() => el('joinScreen').hidden));
  ok('nothing left in the boxes for next time', val() === '' && next() === 0);
} catch (e) { ok('no crash', false, String(e && e.stack || e)); }
return report;
