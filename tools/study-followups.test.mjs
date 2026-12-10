// WR-1903, the live-scene follow-ups: words after Pause all, the piano slider, Sound on before modes.js, a blocked
// funnel.js on the rain page, and the page rules behind the desk line, the hub picture and high-contrast buttons.
//   node --test tools/study-followups.test.mjs
// tools/ is never published (tools/deploy.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { mountPianoMode, pickMode } from '../ambience/live/candlelit-study/modes.js';
import { mountMixer } from '../ambience/live/shared/mixer.js';

const read = (p) => readFileSync(new URL(`../ambience/live/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const flush = () => new Promise((r) => setImmediate(r));

// loadguard.js as the page runs it, with the runtime's health(), the Pause all state and a Start button to set.
function loadGuard() {
  const msg = { textContent: '' }, winOn = {};
  const page = { paused: false, start: false, tick: () => {} };
  const stage = { getElementsByClassName: (c) => (c === 'wa-start' ? (page.start ? [{}] : []) : [msg]) };
  const document = { hidden: false, getElementById: (id) => (id === 'scene' ? { addEventListener() {} } : stage) };
  const window = { document, location: { origin: 'https://example.test' }, addEventListener: (k, f) => { winOn[k] = f; },
    setInterval: (f) => { page.tick = f; return 1; }, clearInterval: () => {} };
  runInNewContext(read('candlelit-study/loadguard.js'), { window });
  window.WA_CONTROLS = { state: () => ({ paused: page.paused }) };
  const health = (h) => { window.WA = { health: () => ({ firstFrameMs: null, errors: [], gated: false, running: true, ...h }) }; };
  const seconds = (n) => { for (let i = 0; i < n; i++) page.tick(); };
  // A tap on Pause all / Resume: the runtime has acted before the window hears the click.
  const tap = (paused, h) => { page.paused = paused; health({ running: !paused, ...h }); winOn.click?.(); };
  return { msg, page, health, seconds, tap };
}

test('Pause all before the first picture says paused at once, and Resume takes that back', () => {
  const g = loadGuard();
  g.health();
  g.tap(true);
  assert.match(g.msg.textContent, /^Paused\./);
  g.seconds(100);
  assert.match(g.msg.textContent, /^Paused\./, 'paused seconds are not waiting seconds');
  g.tap(false);
  assert.equal(g.msg.textContent, '');
});

test('Pause all after a long wait: paused words, then the wait words again', () => {
  const g = loadGuard();
  g.health();
  g.seconds(31);
  assert.match(g.msg.textContent, /Still building/);
  g.tap(true);
  assert.match(g.msg.textContent, /^Paused\./);
  g.tap(false);
  assert.match(g.msg.textContent, /Still building/);
});

test('paused words never cover a failure, and never stand beside a Start button still waiting', () => {
  const failed = loadGuard();
  failed.health();
  failed.tap(true, { failed: true });
  assert.match(failed.msg.textContent, /cannot be drawn/);
  const gated = loadGuard();
  gated.page.start = true;
  gated.tap(true, { gated: true });
  assert.equal(gated.msg.textContent, '');
  // A visitor with reduced motion who pressed Start, then Pause all: gated again for the runtime, paused for the words.
  const started = loadGuard();
  started.tap(true, { gated: true });
  assert.match(started.msg.textContent, /^Paused\./);
});

function element() {
  return {
    on: {}, attrs: {}, kids: [], textContent: '', className: '', value: '',
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(k, f) { this.on[k] = f; },
    appendChild(e) { this.kids.push(e); return e; },
    insertBefore(e) { this.kids.unshift(e); },
  };
}

test('the piano slider keeps the visitor\'s level over a visit to the rain mode', () => {
  const sent = [];
  const p = mountPianoMode({ el: element(), sound: { setMix: (m) => sent.push(m) }, mixer: null, doc: { createElement: element }, storage: null, search: '?sound=piano' });
  const move = (v) => { p.slider.value = String(v); p.slider.on.input(); };
  move(40);
  p.setMode('rain');
  assert.equal(p.slider.value, '0');
  move(70); // piano added under the rain: that is not the piano mode's level
  p.setMode('piano');
  assert.equal(p.slider.value, '40');
  assert.equal(sent.at(-1).piano, 0.4);
});

// The lines of scene.js from the early choice to the audio session, run with a page around them.
function earlyMode({ search = '', stored = null, blocked = false, loads = true, unsupported = false }) {
  const src = read('candlelit-study/scene.js');
  const from = src.indexOf('const XMAS_LINK'), to = src.indexOf('try { navigator.audioSession');
  assert.ok(from > 0 && to > from, 'scene.js sets no mix before modes.js');
  const heard = {}, saved = [], html = [];
  const sound = unsupported ? {} : { setMix: (m) => Object.assign(heard, m) };
  // The page's own mixer (shared/mixer.js), with a visitor's stored levels.
  const mixer = mountMixer({ el: element(), sound, key: 'k', layers: [{ id: 'rain', label: 'Rain' }, { id: 'wind', label: 'Wind' }],
    doc: { createElement: element }, storage: { getItem: () => '{"rain":0.6,"wind":0.2}', setItem: (_, v) => saved.push(v) } });
  let later;
  runInNewContext(src.slice(from, to).replace("import('./modes.js')", 'load()'), {
    URLSearchParams,
    location: { search },
    localStorage: { getItem: () => { if (blocked) throw new Error('blocked'); return stored; } },
    sound,
    mixer,
    afterLoad: (f) => { later = f; },
    load: () => (loads ? Promise.resolve({ mountPianoMode: () => {}, mountScenes: () => {}, christmasOn: () => false }) : Promise.reject(new Error('404'))),
    document: { getElementById: () => ({ insertAdjacentHTML: (_, h) => html.push(h) }) },
  });
  const sliders = () => mixer.inputs.map((s) => s.value);
  return { heard, saved, html, mixer, sliders, later: async () => { later(); await flush(); } };
}
const PIANO = { rain: 0, wind: 0, room: 0, piano: 1 };
const RAIN = { rain: 0.6, wind: 0.2 };

test('Sound on before modes.js has loaded starts in the mode modes.js would pick', () => {
  // WR-2282: carols is a piano mode with the carols on; a Christmas link with no other choice starts in the carols.
  for (const search of ['', '?sound=piano', '?sound=rain', '?sound=junk', '?x=1', '?sound=carols', '?christmas=1', '?christmas=1&sound=rain']) {
    for (const stored of [null, 'rain', 'piano', 'junk', 'carols']) {
      const { heard } = earlyMode({ search, stored });
      // A Christmas link never starts on rain (the snow moves rain to the carols, modes.js setSnow).
      const xmas = /christmas=1/.test(search), picked = pickMode(search, { getItem: () => stored }, xmas ? 'carols' : 'rain');
      const mode = xmas && picked === 'rain' ? 'carols' : picked;
      assert.deepEqual(heard, mode === 'piano' ? PIANO : mode === 'carols' ? { ...PIANO, carols: 1 } : RAIN, `${search} ${stored}`);
    }
  }
  assert.deepEqual(earlyMode({ search: '?sound=piano', blocked: true }).heard, PIANO, 'the link works with storage blocked');
  assert.deepEqual(earlyMode({ blocked: true }).heard, RAIN);
  earlyMode({ stored: 'piano', unsupported: true }); // no AudioWorklet: the lines must not throw
});

test('before modes.js, the sliders show the piano mode\'s silence and a move is not stored as the rain level', () => {
  const page = earlyMode({ stored: 'piano' });
  assert.deepEqual(page.sliders(), ['0', '0']);
  const rain = page.mixer.inputs[0];
  rain.value = '20';
  rain.on.input();
  assert.equal(page.heard.rain, 0.2, 'heard');
  assert.deepEqual(page.saved, []);
  assert.equal(page.mixer.own().rain, 0.6);
});

test('modes.js failing to load goes back to the visitor\'s rain and says so', async () => {
  const page = earlyMode({ stored: 'piano', loads: false });
  await page.later();
  assert.deepEqual(page.heard, { ...RAIN, room: 1, piano: 0 });
  assert.deepEqual(page.sliders(), ['60', '20']);
  assert.match(page.html.join(''), /did not load; reload the page/);
  const rain = earlyMode({ loads: false });
  await rain.later();
  assert.deepEqual(rain.heard, RAIN);
  assert.equal(rain.html.length, 1);
  const none = earlyMode({ unsupported: true, loads: false });
  await none.later();
  assert.equal(none.html.length, 0, 'no sound at all: nothing to say about its buttons');
});

test('the rain scene runs on when shared/funnel.js did not load', () => {
  const call = read('rain-window/scene.js').split('\n').find((l) => l.startsWith('window.WAFunnel'));
  assert.doesNotThrow(() => runInNewContext(call, { window: {}, document: { getElementById: () => null } }));
});

test('the desk\'s front edge is measured from the picture\'s foot, which an upright pane lowers', () => {
  const src = read('candlelit-study/scene.js');
  assert.match(src, /if \(p\.y - uView\.x < 0\.03\) col \*= mix\(0\.95, 1\.25, smoothstep\(0\.02, 0\.03, p\.y - uView\.x\)\);/);
  assert.ok(!/if \(p\.y < 0\.03\)/.test(src));
});

test('the hub\'s study card shows a still that is published', () => {
  const card = read('index.html').split('data-scene="candlelit-study"')[1].split('</li>')[0];
  const src = card.match(/<img src="([^"]+)"/)?.[1];
  assert.ok(src, 'the card has no picture');
  assert.ok(existsSync(new URL(`../ambience/live/${src}`, import.meta.url)), src);
});

test('a chosen sound button keeps a mark in a high-contrast theme', () => {
  const css = read('candlelit-study/index.html');
  assert.match(css, /@media \(forced-colors: active\) \{ \.wa-sound \[aria-pressed=true\] \{ border-width: 4px; \} \}/);
});
