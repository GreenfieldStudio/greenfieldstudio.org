// WR-1895: node tests of the study's loading guard, the runtime's phoneScale and health().failed, and the page weight budgets.
//   node --test tools/study-load.test.mjs
// tools/ is never published (tools/deploy.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { run } from '../ambience/live/shared/core.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const GUARD = read('ambience/live/candlelit-study/loadguard.js');

// A fake page and a fake second timer around loadguard.js.
function fakePage() {
  const msg = { textContent: '' }, winOn = {}, canvasOn = {}, timer = { tick: () => {}, cleared: false };
  const canvas = { addEventListener: (k, f) => { canvasOn[k] = f; } };
  const document = { hidden: false, getElementById: (id) => (id === 'scene' ? canvas : { getElementsByClassName: () => [msg] }) };
  const window = { document, location: { origin: 'https://example.test' }, addEventListener: (k, f) => { winOn[k] = f; },
    setInterval: (f) => { timer.tick = f; return 1; }, clearInterval: () => { timer.cleared = true; } };
  return {
    window, document, msg, canvasOn, timer,
    failedScript: (path) => winOn.error({ target: { src: `https://example.test/ambience/live/${path}` } }),
    health: (h) => { window.WA = { health: () => ({ firstFrameMs: null, errors: [], gated: false, running: true, failed: false, ...h }) }; },
    seconds: (n) => { for (let i = 0; i < n; i++) timer.tick(); },
  };
}

test('a blocked funnel.js says nothing, a needed script that fails is said', () => {
  const g = fakePage();
  runInNewContext(GUARD, { window: g.window });
  g.failedScript('shared/funnel.js');
  assert.equal(g.msg.textContent, '');
  for (const needed of ['candlelit-study/scene.js', 'shared/core.js']) {
    const f = fakePage();
    runInNewContext(GUARD, { window: f.window });
    f.failedScript(needed);
    assert.match(f.msg.textContent, /did not load/, needed);
  }
});

test('the words change at 30 and 90 waited seconds, and hidden or gated seconds do not count', () => {
  const g = fakePage();
  runInNewContext(GUARD, { window: g.window });
  g.health();
  g.document.hidden = true;
  g.seconds(100);
  g.document.hidden = false;
  g.health({ gated: true });
  g.seconds(100);
  g.health();
  g.seconds(29);
  assert.equal(g.msg.textContent, '');
  g.seconds(1);
  assert.match(g.msg.textContent, /Still building/);
  g.seconds(59);
  assert.match(g.msg.textContent, /Still building/);
  g.seconds(1);
  assert.match(g.msg.textContent, /taking too long/);
});

test('a failed build is said, and a first live frame stops the timer', () => {
  const g = fakePage();
  runInNewContext(GUARD, { window: g.window });
  g.health({ failed: true });
  g.seconds(1);
  assert.match(g.msg.textContent, /cannot be drawn/);
  const f = fakePage();
  runInNewContext(GUARD, { window: f.window });
  f.health({ firstFrameMs: 5 });
  f.seconds(1);
  assert.equal(f.timer.cleared, true);
  assert.equal(f.msg.textContent, '');
});

test('a context lost keeps the runtime\'s words, and a second early loss is not rebuilt', () => {
  const g = fakePage();
  runInNewContext(GUARD, { window: g.window });
  g.health();
  g.seconds(31);
  g.canvasOn.webglcontextlost();
  g.msg.textContent = 'runtime words';
  g.health({ running: false });
  g.seconds(60);
  assert.equal(g.msg.textContent, 'runtime words');
  g.canvasOn.webglcontextrestored({ stopImmediatePropagation: () => assert.fail('one loss is rebuilt') });
  g.canvasOn.webglcontextlost();
  g.seconds(1);
  assert.match(g.msg.textContent, /stopped twice/);
  let stopped = false;
  g.canvasOn.webglcontextrestored({ stopImmediatePropagation: () => { stopped = true; } });
  assert.equal(stopped, true);
});

// Runs the runtime's run() on a fake browser; the globals it reads are put back afterwards.
function startRuntime({ phone, still, opts, then }) {
  const element = () => ({ style: {}, hidden: false, textContent: '', setAttribute() {}, appendChild() {}, addEventListener() {}, remove() {} });
  const stage = element();
  const canvas = { ...element(), parentElement: stage, width: 0, height: 0, getContext: () => ({}), getBoundingClientRect: () => ({ width: 360, height: 640 }) };
  const fake = {
    window: { devicePixelRatio: 3, addEventListener() {} },
    document: { hidden: false, readyState: 'complete', createElement: element, addEventListener() {} },
    location: { search: '' },
    navigator: { deviceMemory: 8, hardwareConcurrency: 8 },
    screen: phone ? { width: 390, height: 844 } : { width: 1920, height: 1080 },
    matchMedia: (q) => ({ matches: q.includes('coarse') ? phone : still }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  const saved = Object.keys(fake).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  try {
    for (const [k, value] of Object.entries(fake)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
    const api = run({ canvas, init: () => ({ frame: () => true }), ...opts });
    return then ? then(api) : api.health();
  } finally {
    for (const [k, d] of saved) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

test('phoneScale starts a phone on fewer pixels and leaves a desktop alone', () => {
  const scale = (phone, opts) => startRuntime({ phone, still: true, opts }).scale;
  assert.equal(scale(true, { phoneScale: 0.6 }), 0.6);
  assert.equal(scale(true, {}), 0.85);
  assert.equal(scale(false, { phoneScale: 0.6 }), 1);
  assert.match(read('ambience/live/candlelit-study/scene.js'), /^\s*phoneScale: 0\.6,/m);
});

test('health().failed is true after a build that throws and false after one that works', () => {
  const bad = startRuntime({ phone: false, still: false, opts: { init: () => { throw new Error('link failed'); } } });
  assert.equal(bad.failed, true);
  assert.deepEqual(bad.errors, ['link failed']);
  assert.equal(startRuntime({ phone: false, still: false, opts: {} }).failed, false);
});

test('a frame drawn on a lost context is not the first frame; the next good one is', () => {
  let lost = true;
  const init = ({ gl }) => { gl.isContextLost = () => lost; return { frame: () => true }; };
  startRuntime({ phone: false, still: false, opts: { init }, then: (api) => {
    assert.equal(api.step(1, 0.016).firstFrameMs, null);
    lost = false;
    assert.notEqual(api.step(1, 0.016).firstFrameMs, null);
  } });
});

// CLAUDE.md: pages stay under 300 KB at load. tools/audit.mjs needs a browser, so its budget lines are read from the source.
test('no page has a load budget above 300 KB', () => {
  const audit = read('tools/audit.mjs');
  assert.match(audit, /^const BUDGET_KB = 300;/m);
  assert.doesNotMatch(audit, /PAGE_BUDGET_KB/);
});
