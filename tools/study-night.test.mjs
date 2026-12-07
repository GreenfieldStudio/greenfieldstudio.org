// WR-1993: the study's sleep timer lays its fade again (web-ambient#10). The real mountSound (shared/audio.js) and
// mountNight (night.js) on a fake page, a fake AudioContext and a fake wall clock. No browser, no waiting.
//   node --test tools/study-night.test.mjs
// tools/ is never published (tools/deploy.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountSound } from '../ambience/live/shared/audio.js';
import { mountNight, ENDED } from '../ambience/live/candlelit-study/night.js';

const tick = () => new Promise((r) => setImmediate(r));
const db = (g) => (g > 0 ? 20 * Math.log10(g) : -Infinity);

// An AudioParam that follows its automation. With `stale` set, `.value` does not (reported for Firefox).
class Param {
  constructor(v, clock) { this.v = v; this.ev = []; this.clock = clock; this.stale = false; }
  at(t) {
    let v = this.v, from = 0;
    for (const e of this.ev) {
      if (e.t <= t) { v = e.v; from = e.t; continue; }
      if (e.k === 'lin') return v + (e.v - v) * (t - from) / (e.t - from);
      if (e.k === 'exp') return v * (e.v / v) ** ((t - from) / (e.t - from));
      return v;
    }
    return v;
  }
  get value() { return this.stale ? this.v : this.at(this.clock()); }
  set value(v) { this.v = v; }
  add(k, v, t) { this.ev.push({ k, v, t }); this.ev.sort((a, b) => a.t - b.t); }
  setValueAtTime(v, t) { this.add('set', v, t); }
  linearRampToValueAtTime(v, t) { this.add('lin', v, t); }
  exponentialRampToValueAtTime(v, t) { this.add('exp', v, t); }
  setTargetAtTime(v, t) { this.add('set', v, t + 0.2); }
  cancelScheduledValues(t) { this.ev = this.ev.filter((e) => e.t < t); }
}

// A page with the Sound button and a 45 min timer. `adv(s)` moves the wall clock and, while the context runs, the audio
// clock. `sleep(s)` moves the wall clock only and sends no event (laptop sleep, whole-page freeze).
async function page() {
  const w = { wall: 1_000_000, timers: [], ctx: null, paused: false, focused: null };
  const node = (tag = 'div') => ({
    tag, children: [], style: {}, attrs: {}, on: {}, textContent: '', className: '', offsetWidth: 1, isConnected: true,
    classList: { add() {} }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, f) { this.on[k] = f; },
    appendChild(c) { this.children.push(c); c.parent = this; return c; }, append(...c) { c.forEach((x) => this.appendChild(x)); },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); },
    focus() { doc.activeElement = this; },
  });
  const el = node(), body = node(), docOn = {};
  const doc = { createElement: node, getElementById: () => el, body, hidden: false, activeElement: body,
    baseURI: 'https://example.test/', addEventListener: (k, f) => { docOn[k] = f; } };
  const connectable = (n) => Object.assign(n, { out: new Set(), connect(to) { this.out.add(to); return to; }, disconnect() { this.out.clear(); } });
  class Ctx {
    constructor() {
      this.currentTime = 0; this.state = 'running'; this.on = []; this.sources = []; this.destination = {};
      this.audioWorklet = { addModule: async () => {} }; w.ctx = this;
    }
    createGain() { return connectable({ gain: new Param(1, () => this.currentTime) }); }
    createConstantSource() {
      const ctx = this, s = connectable({ offset: { value: 1 }, stopAt: Infinity, onended: null, done: false,
        start() {}, stop(t = ctx.currentTime) { this.stopAt = t; } });
      this.sources.push(s); return s;
    }
    addEventListener(k, f) { this.on.push(f); }
    to(state) { this.state = state; for (const f of this.on) f(); }
    resume() { if (this.state !== 'running') this.to('running'); return Promise.resolve(); }
    suspend() { if (this.state !== 'suspended') this.to('suspended'); return Promise.resolve(); }
    close() { return Promise.resolve(); }
  }
  Ctx.prototype.audioWorklet = null;
  Object.assign(globalThis, {
    document: doc, window: globalThis, AudioContext: Ctx,
    AudioWorkletNode: function () { return connectable({ port: { postMessage() {} } }); },
    GainNode: function (ctx, o) { return connectable({ gain: new Param(o.gain, () => ctx.currentTime) }); },
    DynamicsCompressorNode: function () { return connectable({}); },
  });
  const sound = mountSound({ el, worklet: 'sound.worklet.js', processor: 'p', seed: 's' });
  const btn = el.children[0], status = el.children[2];
  const win = { WA: { health: () => ({ gated: false, running: true }), pause() {}, start() {} },
    WA_CONTROLS: { state: () => ({ paused: w.paused }) }, setInterval: (f) => { w.every = f; return 1; },
    setTimeout: (f, ms) => { w.timers.push({ f, at: w.wall + ms }); return w.timers.length; },
    clearTimeout: (i) => { if (w.timers[i - 1]) w.timers[i - 1].f = null; } };
  const n = mountNight(sound, { doc, win, nav: {}, now: () => w.wall });
  n.choose(45);
  const press = async () => { await btn.on.click(); await tick(); };
  await press();
  const adv = (s) => {
    w.wall += s * 1000;
    const c = w.ctx;
    if (c.state !== 'running') return;
    c.currentTime += s;
    for (const src of c.sources) if (!src.done && src.stopAt <= c.currentTime) { src.done = true; src.onended?.(); }
  };
  const sleep = (s) => { w.wall += s * 1000; };
  const second = () => w.every();
  // The timer's gain: the node the end source's neighbour feeds the speakers with.
  const gain = () => [...w.ctx.sources.flatMap((s) => [...s.out])].pop().gain;
  const heard = (ahead = 0) => db(gain().at(w.ctx.currentTime + ahead));
  const runTimers = () => { for (const t of w.timers) if (t.f && t.at <= w.wall) { const f = t.f; t.f = null; f(); } };
  const cover = () => body.children.find((c) => c.className === 'wa-sleep');
  return { w, doc, docOn, node, sound, btn, status, n, press, adv, sleep, second, gain, heard, runTimers, cover };
}

test('audio and wall clock agree, or the audio clock stands still: the once-a-second check lays nothing again', async () => {
  const p = await page();
  p.adv(1800); p.second();
  const laid = p.w.ctx.sources.length;
  for (let i = 0; i < 60; i++) { p.adv(1); p.second(); }
  p.sleep(480);
  for (let i = 0; i < 60; i++) { p.sleep(1); p.second(); }
  assert.equal(p.w.ctx.sources.length, laid);
});

test('after a 9 min laptop sleep the fade is laid where the wall clock says, and the end is no cut from a loud level', async () => {
  const p = await page();
  p.adv(1800); p.second();
  p.sleep(600); // 5 min left on the wall, 15 min on the audio clock
  p.adv(1); p.second();
  assert.ok(Math.abs(p.heard(1.5) + 30) < 0.5, `${p.heard(1.5).toFixed(1)} dB, expected about -30`);
  p.adv(296); p.second();
  assert.ok(p.sound.state().on && p.heard() < -55, `${p.heard().toFixed(1)} dB just before the end`);
  p.adv(3); p.second();
  assert.ok(!p.sound.state().on);
  assert.equal(p.status.textContent, ENDED);
});

test('a paused page: nothing is laid while the context is suspended, once when it resumes', async () => {
  const p = await page();
  p.adv(600);
  p.w.paused = true; await p.sound.suspend();
  const idle = p.w.ctx.sources.length;
  for (let i = 0; i < 120; i++) { p.adv(1); p.second(); }
  assert.equal(p.w.ctx.sources.length, idle);
  p.w.paused = false; await p.sound.resume();
  assert.equal(p.w.ctx.sources.length, idle + 1);
});

test('a fade laid again starts from the level being heard, also where AudioParam.value stays behind', async () => {
  const p = await page();
  p.adv(40 * 60); // half way down the fade
  const g = p.gain(), before = p.heard();
  g.stale = true;
  p.docOn.visibilitychange();
  assert.ok(before < -29 && Math.abs(p.heard() - before) < 0.5, `${before.toFixed(1)} -> ${p.heard().toFixed(1)} dB`);
});

test('after an ended timer the next one is not laid from the old fade', async () => {
  const p = await page();
  p.adv(2701);
  assert.ok(!p.sound.state().on);
  await p.press(); p.adv(2);
  assert.ok(p.sound.state().on && Math.abs(p.heard()) < 0.01, `${p.heard().toFixed(1)} dB`);
});

test('a tap on the dimmed sleep screen gives the keyboard focus back', async () => {
  const p = await page();
  const had = p.node('button');
  had.focus();
  p.adv(35 * 60 + 1); p.second(); // the fade starts: the screen darkens
  p.adv(200); p.runTimers(); // half way: the cover takes the focus
  assert.equal(p.doc.activeElement, p.cover());
  p.cover().on.click();
  assert.equal(p.cover(), undefined);
  assert.equal(p.doc.activeElement, had);
});
