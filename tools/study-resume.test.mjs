// Sound on while AudioContext.resume() does not settle (a phone call): the tap must come back. Everything goes through the
// page's real Sound button (shared/audio.js mountSound), with and without candlelit-study/night.js. Fake timers, no waiting.
//   node --test tools/study-resume.test.mjs
// tools/ is never published (tools/deploy.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountSound } from '../ambience/live/shared/audio.js';
import { mountNight } from '../ambience/live/candlelit-study/night.js';

const flush = () => new Promise((r) => setImmediate(r));

function element() {
  return {
    on: {}, attrs: {}, style: {}, kids: [], textContent: '', className: '', value: '',
    classList: { add: () => {} },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(k, f) { this.on[k] = f; },
    append(...e) { this.kids.push(...e); },
    appendChild(e) { this.kids.push(e); },
  };
}
const param = () => ({ value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
class Node { constructor() { this.gain = param(); this.offset = param(); this.port = { postMessage() {} }; } connect(n) { return n; } disconnect() {} start() {} stop() {} }

class Context {
  static made = [];
  constructor() {
    this.state = 'running'; this.currentTime = 0; this.destination = new Node(); this.listeners = [];
    this.audioWorklet = { addModule: async () => {} };
    this.mode = 'ok'; this.resumes = 0; this.pending = [];
    Context.made.push(this);
  }
  to(s) { if (this.state !== s) { this.state = s; for (const f of this.listeners) f(); } }
  addEventListener(k, f) { if (k === 'statechange') this.listeners.push(f); }
  resume() {
    this.resumes++;
    if (this.mode === 'fail') return Promise.reject(new Error('no device'));
    if (this.mode === 'hang') return new Promise((ok, no) => { this.pending.push({ settle: () => { this.to('running'); ok(); }, fail: () => no(new Error('late')) }); });
    this.to('running');
    return Promise.resolve();
  }
  suspend() { this.to('suspended'); return Promise.resolve(); }
  close() { this.to('closed'); return Promise.resolve(); }
  createGain() { return new Node(); }
  createConstantSource() { return new Node(); }
}
Context.prototype.audioWorklet = null;

// A page with the sound switched on once and off again, so the next Sound on has to resume a suspended context.
async function page(t, withNight) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const el = element();
  const doc = { baseURI: 'https://example.test/study/', createElement: element, getElementById: () => el, addEventListener: () => {} };
  Object.assign(globalThis, { document: doc, window: globalThis, AudioContext: Context, AudioWorkletNode: Node, GainNode: Node, DynamicsCompressorNode: Node });
  const sound = mountSound({ el, worklet: 'sound.js', processor: 'x' });
  const [btn, , status] = el.kids;
  if (withNight) {
    const win = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (id) => clearTimeout(id), setInterval: (f, ms) => setInterval(f, ms) };
    assert.ok(mountNight(sound, { doc, win, nav: {}, now: () => 0 }));
  }
  const p = {
    sound, btn, status,
    async tap() { btn.on.click(); for (let i = 0; i < 4; i++) await flush(); },
    async wait(ms) { t.mock.timers.tick(ms); for (let i = 0; i < 4; i++) await flush(); },
  };
  await p.tap();
  await p.tap();
  await p.wait(400);
  p.ctx = Context.made.at(-1);
  assert.equal(p.ctx.state, 'suspended');
  return p;
}

for (const withNight of [false, true]) {
  const who = withNight ? 'with night.js' : 'without night.js';

  test(`${who}: a resume that never settles gives the tap back after 1.5 s, and the next tap works`, async (t) => {
    const p = await page(t, withNight);
    p.ctx.mode = 'hang';
    await p.tap();
    await p.wait(1499);
    assert.equal(p.status.textContent, 'Sound is off.');
    await p.wait(1);
    assert.equal(p.status.textContent, 'Sound did not start. Tap Sound on again.');
    assert.equal(p.btn.textContent, 'Sound on');
    assert.equal(p.btn.attrs['aria-pressed'], 'false');
    assert.equal(p.sound.state().on, false);
    p.ctx.mode = 'ok';
    await p.tap();
    assert.equal(p.sound.state().on, true);
    assert.equal(p.btn.textContent, 'Sound off');
  });

  test(`${who}: a resume that settles just late leaves the context ready for the next tap, then suspends it`, async (t) => {
    const p = await page(t, withNight);
    p.ctx.mode = 'hang';
    await p.tap();
    await p.wait(1500);
    p.ctx.pending[0].settle();
    await p.wait(0);
    await p.wait(29999);
    assert.equal(p.ctx.state, 'running');
    assert.equal(p.sound.state().on, false);
    await p.wait(1);
    assert.equal(p.ctx.state, 'suspended');
  });

  test(`${who}: a slow device switches on with the second tap and is not suspended later`, async (t) => {
    const p = await page(t, withNight);
    p.ctx.mode = 'hang';
    await p.tap();
    await p.wait(1500);
    p.ctx.pending[0].settle();
    await p.wait(100);
    p.ctx.mode = 'ok';
    await p.tap();
    await p.wait(60000);
    assert.equal(p.sound.state().on, true);
    assert.equal(p.ctx.state, 'running');
  });

  test(`${who}: Pause all while a resume is pending: its late settling leaves the page quiet, also after Sound on`, async (t) => {
    const p = await page(t, withNight);
    p.ctx.mode = 'hang';
    await p.tap();
    await p.sound.suspend();
    await p.wait(1500);
    p.ctx.pending[0].settle();
    await p.wait(0);
    assert.equal(p.ctx.state, 'suspended');
    await p.tap();
    assert.equal(p.sound.state().on, true);
    assert.equal(p.ctx.state, 'suspended');
    p.ctx.mode = 'ok';
    await p.sound.resume();
    assert.equal(p.ctx.state, 'running');
  });

  test(`${who}: Pause all while a resume that then settles in time: still quiet`, async (t) => {
    const p = await page(t, withNight);
    p.ctx.mode = 'hang';
    await p.tap();
    await p.sound.suspend();
    p.ctx.pending[0].settle();
    await p.wait(0);
    assert.equal(p.ctx.state, 'suspended');
  });

  test(`${who}: a resume that fails says so, a late failure is swallowed`, async (t) => {
    const p = await page(t, withNight);
    p.ctx.mode = 'fail';
    await p.tap();
    assert.equal(p.status.textContent, 'Sound could not start in this browser.');
    p.ctx.mode = 'hang';
    await p.tap();
    await p.wait(1500);
    p.ctx.pending[0].fail();
    await p.wait(60000);
    assert.equal(p.sound.state().on, false);
    assert.equal(p.status.textContent, 'Sound did not start. Tap Sound on again.');
  });
}
