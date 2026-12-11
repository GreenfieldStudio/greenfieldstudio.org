// WR-2282: the Christmas scene of Candlelit Study (ported from web-ambient PR 21). The switch, the Scene and Sound rows,
// no rain sound while it snows, the carols through the page's own voice (sound.js), the snow, where the decorations go,
// and that a plain visit loads none of the Christmas-only files.
//   node --test tools/study-christmas.test.mjs
// tools/ is never published (tools/deploy.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const STUDY = '../ambience/live/candlelit-study/';
const read = (f) => readFileSync(new URL(STUDY + f, import.meta.url), 'utf8');
const { createVoice } = await import(STUDY + 'sound.js');
const { CarolComposer, TUNES, parseNote, parseChord } = await import(STUDY + 'carols.js');
const { garlandPath, wreathAt, glowAt } = await import(STUDY + 'christmas.js');
const { MODES, MODE_MIX, MODE_NOTE, mountPianoMode, mountScenes, christmasOn, XMAS, SNOW_LABEL, noteFor } = await import(STUDY + 'modes.js');
const { createSnow, glassShape, LAYERS } = await import(STUDY + 'snow.js');
const { layout, REVEAL } = await import(STUDY + 'candle.js');

// A fake page element: enough DOM for modes.js.
const el = () => {
  const kids = [], on = {}, attrs = {};
  const node = { kids, attrs, className: '', textContent: '', hidden: false, style: {}, parentNode: null, get firstChild() { return kids[0] || null; },
    appendChild: (c) => { kids.push(c); c.parentNode = node; return c; },
    insertBefore: (c, ref) => { const i = kids.indexOf(ref); kids.splice(i < 0 ? kids.length : i, 0, c); c.parentNode = node; return c; },
    setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] ?? null, addEventListener: (k, f) => { on[k] = f; }, click: () => on.click?.() };
  return node;
};
// A fake mixer like shared/mixer.js: a box with a Rain and a Wind slider, each in its own label.
function fakeMixer() {
  const box = el(), levels = { rain: 1, wind: 0.5 }, inputs = ['rain', 'wind'].map(() => { const l = el(), s = el(); l.appendChild(s); box.appendChild(l); return s; });
  return { box, inputs, levels, mix: () => ({ ...levels }), own: () => ({ rain: 1, wind: 0.5 }), keep: () => {}, set: (id, v) => { levels[id] = v; return true; } };
}
function page(search, { mount, storage = null } = {}) {
  const canvas = el(); canvas.setAttribute('aria-label', 'rain words');
  const card = el(), calls = [], shown = [], mounts = [], sky = { snow: false }, mixer = fakeMixer();
  card.appendChild(mixer.box);
  const doc = { createElement: el, getElementById: () => canvas };
  const modes = mountPianoMode({ el: card, sound: { setMix: (m) => calls.push({ ...m }) }, mixer, doc, storage, search,
    fallback: christmasOn(search) ? 'carols' : 'rain' });
  const scenes = mountScenes({ el: card, sky, modes, doc, search, history: { replaceState() {} },
    mount: mount || ((s) => { mounts.push(s); return { show: (v) => shown.push(v) }; }) });
  return { canvas, card, calls, shown, mounts, sky, modes, scenes, mixer };
}
// Hidden the way the page needs it: style.display (the site CSS sets display on .wa-btn and .wa-sound-vol, which beats [hidden]).
const gone = (n) => n.style.display === 'none';
const settle = () => new Promise((r) => setTimeout(r, 0));
const note = (p) => p.card.kids.find((k) => k.className === 'wa-sound-status').textContent;

test('the switch: off by default, ?christmas=1 on, ?christmas=0 wins over a date window, look-alikes do nothing', () => {
  assert.equal(XMAS, null);
  assert.equal(christmasOn('', new Date(2026, 11, 24)), false);
  assert.ok(christmasOn('?christmas=1') && christmasOn('?a=2&christmas=1'));
  assert.ok(!christmasOn('?christmas=0', new Date(2026, 11, 24), [1201, 106]) && !christmasOn('?christmas=11') && !christmasOn('?nochristmas=1'));
  const range = [1201, 106];
  assert.ok(christmasOn('', new Date(2026, 11, 1), range) && christmasOn('', new Date(2027, 0, 6), range));
  assert.ok(!christmasOn('', new Date(2026, 10, 30), range) && !christmasOn('', new Date(2027, 0, 7), range));
});

test('a plain visit: the Study scene, rain, and no Christmas layer fetched', async () => {
  const p = page('');
  await settle();
  assert.deepEqual(p.scenes.buttons.map((b) => b.textContent), ['Study', 'Christmas']);
  assert.deepEqual(p.modes.buttons.map((b) => b.textContent), ['Rain', 'Piano', 'Carols']);
  assert.equal(p.card.kids[0].attrs['aria-label'], 'Scene');
  assert.ok(!p.sky.snow && p.mounts.length === 0 && p.modes.mode() === 'rain');
  assert.equal(p.calls.at(-1).carols, 0);
  assert.ok(!gone(p.modes.buttons[0]) && !gone(p.mixer.inputs[0].parentNode));
});

test('a Christmas visit: snow, the carols, and the picture is described with snow', async () => {
  const p = page('?christmas=1');
  await settle();
  assert.ok(p.sky.snow && p.mounts.length === 1 && p.shown.join() === 'true');
  assert.equal(p.modes.mode(), 'carols');
  assert.equal(p.calls.findLast((c) => 'carols' in c).carols, 1);
  assert.equal(p.calls.at(-1).rain, 0);
  assert.equal(p.canvas.attrs['aria-label'], SNOW_LABEL);
  p.modes.buttons[1].click();
  assert.equal(p.modes.mode(), 'piano');
  assert.deepEqual(p.calls.at(-1), { ...MODE_MIX.piano, piano: 1 });
  p.scenes.buttons[0].click();
  await settle();
  assert.ok(!p.sky.snow && p.shown.at(-1) === false && p.modes.mode() === 'piano' && p.canvas.attrs['aria-label'] === 'rain words');
  assert.equal(page('?christmas=1&sound=piano').modes.mode(), 'piano');
});

test('while it snows the rain sound is not offered: no Rain button, no Rain slider, rain at 0, words without rain', async () => {
  const p = page('?sound=rain');
  assert.equal(p.modes.mode(), 'rain');
  p.scenes.buttons[1].click();
  await settle();
  assert.ok(gone(p.modes.buttons[0]), 'the Rain button is hidden in the Christmas scene');
  assert.ok(gone(p.mixer.inputs[0].parentNode), 'the Rain slider is hidden in the Christmas scene');
  assert.ok(!gone(p.mixer.inputs[1].parentNode), 'the Wind slider stays');
  assert.equal(p.modes.mode(), 'carols', 'a rain mode moves to the carols for the snow');
  assert.equal(p.calls.at(-1).rain, 0);
  assert.equal(p.modes.setMode('rain'), false, 'the rain mode cannot be chosen while it snows');
  assert.doesNotMatch(note(p), /rain/i);
  assert.equal(note(p), noteFor('carols', true));
  p.scenes.buttons[0].click();
  await settle();
  assert.equal(p.modes.mode(), 'rain', 'back to Study: the rain the snow replaced comes back');
  assert.ok(!gone(p.modes.buttons[0]) && !gone(p.mixer.inputs[0].parentNode));
  assert.equal(p.calls.at(-1).rain, 1);
  assert.equal(note(p), MODE_NOTE.rain);
});

test('a piano mode with the rain slider raised: the snow puts the rain back to 0', async () => {
  const p = page('?sound=piano');
  p.mixer.levels.rain = 0.6;
  p.scenes.buttons[1].click();
  await settle();
  assert.equal(p.modes.mode(), 'piano');
  assert.equal(p.calls.at(-1).rain, 0);
  assert.equal(p.mixer.levels.rain, 0);
  assert.match(note(p), /Wind is off/);
});

test('a Christmas layer that cannot load leaves the plain study, and a later click tries again', async () => {
  let tries = 0;
  const p = page('', { mount: () => { tries++; return Promise.reject(new Error('offline')); } });
  p.scenes.buttons[1].click();
  await settle(); await settle();
  assert.ok(!p.sky.snow && !p.scenes.on() && p.modes.mode() === 'rain' && !gone(p.modes.buttons[0]));
  p.scenes.buttons[1].click();
  await settle(); await settle();
  assert.equal(tries, 2);
});

test('review round 1: the rain stops only once the snow layer is there; a failed load writes christmas=0 into the address', async () => {
  let release;
  const p = page('', { mount: () => new Promise((r) => { release = r; }) });
  p.scenes.buttons[1].click();
  await settle();
  assert.equal(p.sky.snow, false, 'no empty window while christmas.js loads');
  release({ show: () => {} });
  await settle();
  assert.equal(p.sky.snow, true);
  const urls = []; // page()'s fake history drops writes: a row of its own with a spy
  const card = el(), sky = { snow: false };
  globalThis.location = { href: 'https://example.test/ambience/live/candlelit-study/' };
  try {
    const s = mountScenes({ el: card, sky, modes: null, doc: { createElement: el, getElementById: () => el() }, search: '',
      history: { replaceState: (_, __, u) => urls.push(String(u)) }, mount: () => Promise.reject(new Error('offline')) });
    s.buttons[1].click();
    await settle(); await settle();
    assert.match(urls.at(-1), /christmas=0/);
  } finally { delete globalThis.location; }
});

test('review round 1: pressing the carols the snow chose makes them the visitor\'s own, so Study keeps them', async () => {
  const p = page('?sound=rain');
  p.scenes.buttons[1].click();
  await settle();
  assert.equal(p.modes.mode(), 'carols');
  p.modes.buttons[2].click();
  p.scenes.buttons[0].click();
  await settle();
  assert.equal(p.modes.mode(), 'carols');
});

test('review round 2: pressing the carols the snow chose is stored, so a later visit to the Study keeps them', async () => {
  const saved = new Map([['wa-mode-candlelit-study', 'rain']]);
  const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v); } };
  const p = page('', { storage });
  assert.equal(p.modes.mode(), 'rain');
  p.scenes.buttons[1].click();
  await settle();
  assert.equal(saved.get('wa-mode-candlelit-study'), 'rain', 'the snow alone stores nothing');
  p.modes.buttons[2].click();
  assert.equal(saved.get('wa-mode-candlelit-study'), 'carols');
  assert.equal(page('', { storage }).modes.mode(), 'carols', 'a reload on the Study keeps the carols');
});

test('review round 2: changing scene keeps the Wind level under the piano, and gives the Rain level back on the Study', async () => {
  // Built by hand (not page()) so the test itself enters through the page's own entry points, mountPianoMode and mountScenes.
  const card = el(), calls = [], mixer = fakeMixer(), sky = { snow: false }, doc = { createElement: el, getElementById: () => el() };
  card.appendChild(mixer.box);
  const modes = mountPianoMode({ el: card, sound: { setMix: (m) => calls.push({ ...m }) }, mixer, doc, storage: null, search: '?sound=piano' });
  const scenes = mountScenes({ el: card, sky, modes, doc, search: '', history: { replaceState() {} }, mount: () => ({ show() {} }) });
  mixer.levels.wind = 0.7; mixer.levels.rain = 0.6; // the visitor raised both sliders under the piano
  const before = calls.length;
  scenes.buttons[1].click();
  await settle();
  assert.equal(mixer.levels.wind, 0.7, 'the snow leaves Wind where the visitor put it');
  assert.ok(calls.slice(before).every((c) => !('wind' in c)), 'no wind level sent for the snow');
  assert.equal(mixer.levels.rain, 0);
  scenes.buttons[0].click();
  await settle();
  assert.equal(modes.mode(), 'piano');
  assert.equal(mixer.levels.wind, 0.7);
  assert.equal(mixer.levels.rain, 0.6, 'the Study gives back the Rain the snow took away');
  assert.equal(calls.at(-1).rain, 0.6);
});

test('Codex on #48: a sound changed away and back during the snow does not bring back the Rain level from before it', async () => {
  const card = el(), mixer = fakeMixer(), sky = { snow: false }, doc = { createElement: el, getElementById: () => el() };
  card.appendChild(mixer.box);
  const modes = mountPianoMode({ el: card, sound: { setMix() {} }, mixer, doc, storage: null, search: '?sound=piano' });
  const scenes = mountScenes({ el: card, sky, modes, doc, search: '', history: { replaceState() {} }, mount: () => ({ show() {} }) });
  mixer.levels.rain = 0.6; // the visitor's Rain under the piano
  scenes.buttons[1].click();
  await settle();
  const carols = modes.buttons.findIndex((b) => b.textContent === undefined ? false : /carol/i.test(b.textContent));
  const piano = modes.buttons.findIndex((b) => b.textContent === undefined ? false : /piano/i.test(b.textContent));
  modes.buttons[carols >= 0 ? carols : 2].click();
  assert.equal(modes.mode(), 'carols');
  modes.buttons[piano >= 0 ? piano : 1].click();
  assert.equal(modes.mode(), 'piano');
  const chosen = mixer.levels.rain; // the Rain level choosing the piano again sets
  scenes.buttons[0].click();
  await settle();
  assert.equal(modes.mode(), 'piano');
  assert.equal(mixer.levels.rain, chosen, 'the Study keeps the level the piano set, not the 0.6 from before the snow');
  assert.notEqual(mixer.levels.rain, 0.6);
});

test('review round 2: the card names no rain, so it is true in the snow too (a text change: no added page weight)', () => {
  const card = 'A candle burning on a desk by a window at night,';
  const links = JSON.parse(readFileSync(new URL('../ambience/live/links.json', import.meta.url), 'utf8'));
  const sentence = JSON.stringify(links).match(/"sentence":"(A candle burning on a desk[^"]*)"/)[1];
  for (const [name, text] of [['links.json', sentence], ['index.html', read('index.html')], ['live index', readFileSync(new URL('../ambience/live/index.html', import.meta.url), 'utf8')]]) {
    assert.ok(text.includes(card), `${name} card says "by a window"`);
    assert.doesNotMatch(text, /desk by a rainy window/, name);
  }
});

test('review round 1: show(false) really hides the Christmas canvases (ui.css display: block beats [hidden])', async () => {
  const made = [], stub = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => stub()), set: (t, k, v) => { t[k] = v; return true; } });
  const canvas = () => { const c = { style: {}, setAttribute() {}, getContext: () => stub() }; made.push(c); return c; };
  const g = globalThis, keep = { document: g.document, window: g.window, ResizeObserver: g.ResizeObserver, requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: g.cancelAnimationFrame };
  Object.assign(g, { document: { createElement: canvas }, window: { matchMedia: () => ({ matches: true }), devicePixelRatio: 1 },
    ResizeObserver: class { observe() {} }, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });
  try {
    const { mountChristmas } = await import(STUDY + 'christmas.js');
    const layer = mountChristmas({ clientWidth: 0, clientHeight: 0, insertAdjacentElement() {} });
    const shown = made.filter((c) => c.id === 'christmas' || c.id === 'christmas-snow');
    assert.equal(shown.length, 2);
    assert.ok(shown.every((c) => c.style.display === 'none'), 'hidden at mount');
    layer.show(true);
    assert.ok(shown.every((c) => c.style.display === ''));
    layer.show(false);
    assert.ok(shown.every((c) => c.style.display === 'none'), 'hidden again on Study');
  } finally { Object.assign(g, keep); }
});

test('Christmas-only code is not in the page load: no static import of christmas.js, snow.js or carols.js on the page', () => {
  const html = read('index.html'), scene = read('scene.js'), modes = read('modes.js');
  for (const f of ['christmas.js', 'snow.js', 'carols.js']) assert.ok(!html.includes(f), `index.html names ${f}`);
  assert.doesNotMatch(scene, /^import[^\n]*(christmas|snow|carols)\.js/m);
  assert.doesNotMatch(modes, /^import /m);
  assert.match(modes, /import\('\.\/christmas\.js'\)/);
  assert.doesNotMatch(read('christmas.js'), /from '\.\/modes\.js'/);
});

test('while it snows the scene draws no rain streaks, no drops on the glass and no lightning', () => {
  const src = read('scene.js');
  assert.match(src, /if \(sky\.snow\) bolt\.a = 0;/);
  assert.match(src, /!sky\.snow && !debugOff\.has\('nodrops'\)/);
  assert.match(src, /pBg\.loc\('uDry'\), sky\.snow \? 1 : 0/);
  assert.match(src, /\* \(1\.0 - uDry\)/);
  assert.match(src, /sky = \{ snow: false \}/);
  assert.match(src, /\.catch\(\(\) => \{\r?\n  sky\.snow = false;/);
});

test('the tunes: melody and chords the same length, the melody in the key, junk tokens refused by name', () => {
  for (const t of TUNES) {
    const mel = t.melody.map(parseNote), ch = t.chords.map(parseChord), sum = (a) => a.reduce((s, x) => s + x.q, 0);
    assert.ok(Math.abs(sum(mel) - sum(ch)) < 1e-9, t.title);
    assert.ok(mel.every((n) => n.midi === null || t.scale.includes(n.midi % 12)), t.title);
  }
  assert.throws(() => parseNote('H4:1'), /H4:1/);
  const c = new CarolComposer('t'), titles = [];
  let last = 0, ordered = true;
  for (let i = 0; i < 12; i++) {
    const x = c.cycle();
    titles.push(x.tonic);
    ordered = ordered && x.events.every((e, j) => e.t >= last - 0.2 && (j === 0 || e.t >= x.events[j - 1].t)) && x.end > x.events[x.events.length - 1].t;
    last = x.end;
  }
  assert.deepEqual(titles, [0, 1].flatMap(() => ['Silent Night', 'Silent Night', 'Jingle Bells', 'Jingle Bells', 'Deck the Halls', 'Deck the Halls']));
  assert.ok(ordered);
});

const SR = 48000;
function render(opts, seconds) {
  const v = createVoice(SR, 'candlelit-study', opts), n = Math.round(seconds * SR), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i += 4096) v.render(L.subarray(i, Math.min(n, i + 4096)), R.subarray(i, Math.min(n, i + 4096)), Math.min(4096, n - i));
  return { L, R, stats: v.stats() };
}
const sha = (a) => createHash('sha256').update(Buffer.from(a.buffer)).digest('hex');

test('the carols play through the page voice, and switching fades without a click', () => {
  const PIANO = { rain: 0, wind: 0, room: 0, piano: 1 };
  const carol = render({ mix: MODE_MIX.carols }, 20), plain = render({ mix: PIANO }, 20);
  const peak = carol.L.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  assert.ok(carol.stats.piano.notes > 10 && peak > 0.01 && peak < 0.99, `${carol.stats.piano.notes} notes, peak ${peak}`);
  assert.notEqual(sha(carol.L), sha(plain.L));
  assert.equal(carol.stats.piano.tonic, 'Silent Night');
  const v = createVoice(SR, 'candlelit-study', { mix: PIANO }), L = new Float32Array(4096), R = new Float32Array(4096);
  let prev = 0, jump = 0;
  const run = (s) => { for (let i = 0; i < s * SR; i += 4096) { v.render(L, R, 4096); for (const x of L) { jump = Math.max(jump, Math.abs(x - prev)); prev = x; } } };
  run(8); const own = v.stats().piano.tonic, quiet = jump; jump = 0;
  v.setMix(MODE_MIX.carols); run(8); const there = v.stats().piano.tonic, over = jump; jump = 0;
  v.setMix(MODE_MIX.piano); run(8); const back = v.stats().piano.tonic;
  assert.ok(there === 'Silent Night' && own !== 'Silent Night' && back !== 'Silent Night', `${own} / ${there} / ${back}`);
  assert.ok(over <= Math.max(quiet * 2, 0.05), `largest step ${over}, playing ${quiet}`);
});

test('the snow: three depths, every flake falls, stays in the window, no flake born twice, no leap after a gap', () => {
  const fall = layout(16 / 9).win, a = createSnow(fall), b = createSnow(fall);
  assert.ok(LAYERS.length === 3 && [0, 1, 2].every((i) => a.flakes.some((f) => f.layer === i)) && a.flakes.length > 150 && a.flakes.length < 900);
  const y0 = a.flakes.map((f) => f.y);
  a.step(0.1);
  assert.ok(a.flakes.every((f, i) => f.y < y0[i] || f.born > 0));
  const births = new Set(), seen = a.flakes.map((f) => f.born);
  let inside = true, finite = true;
  for (let i = 0; i < 30 * 60 * 20; i++) {
    a.step(1 / 30);
    if (i % 30) continue;
    a.flakes.forEach((f, j) => {
      if (f.born !== seen[j]) { seen[j] = f.born; births.add(`${f.x},${f.fall},${f.phase}`); }
      inside = inside && f.x >= fall.x0 - 0.01 && f.x <= fall.x1 + 0.01 && f.y >= fall.sill - 0.02 && f.y <= fall.top + 0.06;
      finite = finite && Number.isFinite(f.x + f.y + f.phase) && f.phase >= 0 && f.phase < 6.2832;
    });
  }
  assert.ok(inside && finite);
  assert.ok(births.size > 5000 && births.size === seen.reduce((s, n) => s + n, 0), `${births.size} births`);
  b.step(100);
  assert.ok(b.flakes.every((f) => f.y > fall.sill - 0.03));
  const sh = glassShape(layout(16 / 9), REVEAL, 16 / 9), vp = sh.at(0.5 * 16 / 9, REVEAL.VPY);
  assert.ok(Math.abs(vp[0] - 0.5 * 16 / 9) < 1e-9 && Math.abs(vp[1] - REVEAL.VPY) < 1e-9 && sh.pane.r < fall.r && sh.bars > 0.005);
});

test('decorations stay off the glass, the wreath on bare wall only on wide panes, the lights only breathe', () => {
  const wide = layout(16 / 9), tall = layout(390 / 540);
  for (const L of [wide, tall]) {
    const p = garlandPath(L.win);
    assert.ok(p.length > 40 && p.every(([x, y]) => y > L.win.sill && !(Math.abs(x - L.win.cx) < L.win.r && (y < L.win.spring || Math.hypot(x - L.win.cx, y - L.win.spring) < L.win.r))));
  }
  const w = wreathAt(wide);
  assert.ok(w && w.x - w.r > wide.win.x1 && w.x + w.r < wide.view.aspect && wreathAt(tall) === null);
  let lo = 9, hi = -9;
  for (let t = 0; t < 600; t += 0.1) { const a = glowAt({ phase: 1.3, rate: 0.6 }, t); lo = Math.min(lo, a); hi = Math.max(hi, a); }
  assert.ok(lo >= 0.55 && hi <= 1);
});
