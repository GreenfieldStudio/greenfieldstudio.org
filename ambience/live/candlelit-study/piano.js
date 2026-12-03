// Candlelit Study: the piano (WR-1871; round 3 after the owner's "notes are still sometimes too opponent"). Pure DSP, no
// samples, no recordings: every note is a sum of damped sine modes (a port of sound-engine's PianoKernel, rated 5/5 on Oct 14),
// played by composer.js (A1 to C6).
//   level:  a note's gain comes from its A-weighted partial energy (A_COMP), so register does not decide loudness, and a
//           note is never more than LEAD_DB (3 dB) over the recent note level (LEVELER.lead_db, 1 dB, is the master's own); the master has a look-ahead leveler (LEVELER) and a
//           slow level control (MACRO) so no onset stands out.
//   pedal:  at a pedal change the earlier notes die to -30 dB within 0.6 s (no two chords sound against each other);
//           at most MAX_HELD notes are held.
//   master: 40 Hz high-pass, -4 dB shelf at 150 Hz, 20 ms pre-delay, a 200 Hz high-passed send into a small hall.
import { Composer } from './composer.js';
import { rng } from '../shared/prng.js';

export const FIRST_AFTER_S = 2.0; // the first bass note comes this long after the piano is switched on (the page's own fade-in is 2 s)

export const DAMP_TO = 0.03, DAMP_S = 0.6, DAMP_AFTER_S = 0.05;
export const MAX_HELD = 8, A_COMP = 0.7, LEVEL_K = 0.105, LEAD_DB = 3, PHASE_SPREAD = 0.5;
// LEVELER: what is more than lead_db over the 2 s level (A-like sidechain, 12 ms ahead) is turned down at ratio 6.
// MACRO: the 3 s level is pulled towards target (ratio 4, at most +-5 dB).
export const MACRO = { target: 2.9e-4, ratio: 4, max: 10 ** (5 / 20), detect_s: 3, glide_s: 1.5, floor: 2e-6 }; // 2.9e-4 = -35.4 dBFS rms
export const LEVELER = { lead_db: 1, ratio: 6, look_s: 0.012, attack_s: 0.005, release_s: 0.3, fast_s: 0.008, slow_s: 2, floor: 4e-5 };

// The A-weighting curve in dB at f Hz (IEC 61672), used to level notes across the keyboard.
export function aDb(f) {
  const f2 = f * f;
  const ra = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return 20 * Math.log10(ra + 1e-12) + 2.0;
}

// One note: damped, slightly stiff string modes (strings a few cents apart), a soft hammer burst, soft pedal colour.
// role sets how long it rings: the low notes are held by the pedal for a long time, the high ones die sooner.
export function makeNote(sr, r, midi, velocity, role, born) {
  const f = 440 * 2 ** ((midi - 69) / 12), low = midi < 45;
  const base = role === 'bass' ? r.range(2.6, 3.4) : role === 'melody' ? r.range(1.8, 2.4) * 0.7 : r.range(1.9, 2.5) * 0.7;
  const decay = base * (220 / f) ** 0.15;
  const duration = Math.min(15, Math.max(6, 5.5 * decay));
  const attack = role === 'melody' ? r.range(0.02, 0.04) : role === 'bass' ? r.range(0.015, 0.03) : r.range(0.012, 0.025);
  const stiff = r.range(0.00003, 0.00015), pan = Math.min(0.3, Math.max(-0.3, (midi - 60) / 40)) + r.range(-0.08, 0.08); // low left, high right
  const strings = 2, partials = low ? 12 : midi < 67 ? 12 : 8; // two strings a few cents apart; fewer modes up high (they are dark anyway)
  const dark = 0.10 + 0.1 * Math.max(0, 1 - velocity / 0.4); // a quiet note is a darker one
  const c = [], r2 = [], a = [], b = [], gl = [], gr = [], ends = [];
  let loud2 = 0, own2 = 0, fullA2 = 0;
  const phase = [];
  for (let s = 0; s < strings; s++) {
    const fund = f * 2 ** (r.range(-3, 3) / 1200);
    for (let k = 1; k <= partials; k++) {
      const pitch = fund * k * Math.sqrt(1 + stiff * k * k);
      if (pitch >= 18000 || pitch >= 0.45 * sr) break;
      const amp = Math.exp(-k * dark) / k ** 0.8; // hammer contact and the soft pedal darken the upper modes
      const tau = decay / (1 + 0.18 * (k - 1)), rho = Math.exp(-1 / (tau * sr)), w = 2 * Math.PI * pitch / sr;
      // Each partial starts at its own random phase and a level within +-1 dB, so two notes of one pitch are two different
      // waveforms (not one waveform pasted twice; L-0233). The second string starts within PHASE_SPREAD of the first: with
      // two free phases they often cancelled, and one key at one velocity came out 7 to 10 dB apart (WR-1913).
      const ph = s > 0 && phase[k] !== undefined ? phase[k] + r.range(-PHASE_SPREAD, PHASE_SPREAD) : (phase[k] = r.range(0, 2 * Math.PI));
      const lv = amp * 10 ** (r.range(-1, 1) / 20); // y[n] = c y[n-1] - r2 y[n-2]
      c.push(2 * rho * Math.cos(w)); r2.push(rho * rho);
      a.push(lv * Math.sin(ph)); b.push(lv * rho * Math.sin(w + ph));
      if (s === 0) { loud2 += lv * lv * 10 ** (A_COMP * aDb(pitch) / 10); own2 += lv * lv; fullA2 += lv * lv * 10 ** (aDb(pitch) / 10); }
    }
    ends.push(c.length);
    const sp = Math.min(1, Math.max(-1, pan + (s - (strings - 1) / 2) * 0.22));
    gl.push(Math.sqrt((1 - sp) / 2) / strings); gr.push(Math.sqrt((1 + sp) / 2) / strings);
  }
  const total = Math.round(duration * sr);
  const gain = velocity * LEVEL_K * r.range(0.92, 1.08) / Math.sqrt(loud2); // equal ear-weighted loudness for equal vel
  return {
    c: Float64Array.from(c), r2: Float64Array.from(r2), a: Float64Array.from(a), b: Float64Array.from(b),
    gl, gr, ends, strings, n: 0, total, att: attack * sr, rel: 0.08 * sr, born, role, midi, fade: false,
    gain, ms: gain * gain * own2 / (2 * strings), msA: gain * gain * fullA2 / (2 * strings), tauS: decay * sr, // msA: the mean square the ear (A-weighted) hears

    gd: 1, damping: false, ham: 0, hamEnv: 1, hamK: Math.exp(-1 / (0.006 * sr)), hamLeft: Math.round(0.06 * sr), r,
    hamPole: Math.exp(-2 * Math.PI * (600 + 2400 * Math.min(0.5, velocity)) / sr), // soft pedal: the hammer burst is dark, darker when quiet
  };
}

// A small stereo hall: six damped combs and two all-passes a side (Schroeder/Freeverb shape), about rt seconds long.
class Room {
  constructor(sr, wet, rt = 3.0) {
    this.wet = wet;
    const ms = [25.3, 26.9, 28.9, 30.7, 32.3, 34.1], spread = 0.7;
    this.combs = [0, 1].map((side) => ms.map((m) => {
      const len = Math.round((m + side * spread) * 1e-3 * sr);
      return { buf: new Float32Array(len), at: 0, g: 10 ** (-3 * len / (sr * rt)), lp: 0 }; // g: a decay of rt s
    }));
    this.aps = [0, 1].map((side) => [12.6, 5.1].map((m) => ({ buf: new Float32Array(Math.round((m + side * spread) * 1e-3 * sr)), at: 0 })));
  }
  reset() {
    for (const side of this.combs) for (const c of side) { c.buf.fill(0); c.lp = 0; }
    for (const side of this.aps) for (const p of side) p.buf.fill(0);
  }
  tick(side, x) {
    let y = 0;
    for (const c of this.combs[side]) {
      const o = c.buf[c.at];
      c.lp = o * 0.5 + c.lp * 0.5; // damping: the room darkens the tail
      c.buf[c.at] = x + c.lp * c.g;
      if (++c.at >= c.buf.length) c.at = 0;
      y += o;
    }
    y /= 6;
    for (const p of this.aps[side]) {
      const o = p.buf[p.at];
      p.buf[p.at] = y + o * 0.5;
      y = o - y * 0.5;
      if (++p.at >= p.buf.length) p.at = 0;
    }
    return y;
  }
}

// opts.wet: room level (0 = dry), opts.startAt: seconds of the first note (default FIRST_AFTER_S), opts.trace: record notes,
// opts.comp = false: no compressor (tests).
export function createPiano(sr, seed = 'piano', opts = {}) {
  const composer = new Composer(seed, { startAt: Number.isFinite(opts.startAt) ? opts.startAt : FIRST_AFTER_S }), kernel = rng(seed + ':notes');
  const room = new Room(sr, Number.isFinite(opts.wet) ? opts.wet : 0.18);
  const dampStep = Math.exp(Math.log(DAMP_TO) / (DAMP_S * sr));
  // master filters per channel: 2-pole 40 Hz high-pass (Butterworth), -4 dB low shelf at 150 Hz, send high-pass at 200 Hz
  const hw = Math.tan(Math.PI * 40 / sr), hq = Math.SQRT1_2, hn = 1 / (1 + hw / hq + hw * hw);
  const hb0 = hn, hb1 = -2 * hn, hb2 = hn, ha1 = 2 * (hw * hw - 1) * hn, ha2 = (1 - hw / hq + hw * hw) * hn;
  const shelfA = 1 - Math.exp(-2 * Math.PI * 150 / sr), shelfG = 10 ** (-4 / 20) - 1, sendA = 1 - Math.exp(-2 * Math.PI * 200 / sr);
  const hp = [0, 1].map(() => ({ x1: 0, x2: 0, y1: 0, y2: 0, lo: 0, send: 0 }));
  const pre = [0, 1].map(() => ({ buf: new Float32Array(Math.round(0.02 * sr)), at: 0 }));
  const LV = LEVELER, comp = opts.comp !== false, lookN = Math.max(1, Math.round(LV.look_s * sr));
  const aFast = 1 - Math.exp(-1 / (LV.fast_s * sr)), aSlow = 1 - Math.exp(-1 / (LV.slow_s * sr));
  const gAtk = 1 - Math.exp(-16 / (LV.attack_s * sr)), gRel = 1 - Math.exp(-16 / (LV.release_s * sr)), leadP = 10 ** (LV.lead_db / 10), expo = -(1 - 1 / LV.ratio) / 2;
  const look = [0, 1].map(() => new Float32Array(lookN));
  const scA = 1 - Math.exp(-2 * Math.PI * 250 / sr);
  const mA = 1 - Math.exp(-1 / (MACRO.detect_s * sr)), mR = 1 - Math.exp(-64 / (MACRO.glide_s * sr));
  let mPow = MACRO.target, mg = 1, lookAt = 0, msFast = 0, msSlow = LV.floor, lg = 1, typ = 0, sc1 = 0, sc2 = 0;
  const leadMs = 10 ** (LEAD_DB / 10);
  let notes = [], queue = [], at = 0, clock = 0, nextOnset = Infinity;
  let started = 0, cycles = 0, peak = 0, maxActive = 0, pedals = 0, lowest = 127, highest = 0, soundSum = 0, soundN = 0, soundMax = 0, lastCycle = null;
  const trace = opts.trace ? { notes: [], cycles: [], sounding: [], pedals: [], cuts: [] } : null; // cuts: what the cap took

  function load() {
    const c = composer.cycle();
    lastCycle = c; cycles++;
    queue = c.events.map((e) => ({ ...e, s: Math.round(e.t * sr) }));
    at = 0; nextOnset = queue[0].s;
    if (trace) trace.cycles.push({ t: c.events[0].t, end: c.end, key: c.key, tonic: c.tonic, chords: c.chords });
  }
  load();

  // at most MAX_HELD notes are held: the oldest one is faded out when another starts. Never a left-hand note (WR-1913: it is
  // usually the oldest, and the cap pulled it from under the chord); the pedal and its own decay end it. A chord has two.
  function enforceCap() {
    let held = 0;
    for (const nt of notes) if (!nt.fade) held++;
    while (held > MAX_HELD) {
      let old = null;
      for (const nt of notes) if (!nt.fade && nt.born < clock && nt.role !== 'bass' && (old === null || nt.born < old.born)) old = nt;
      if (!old) break;
      if (trace) trace.cuts.push({ role: old.role, db: 20 * Math.log10(Math.exp(-old.n / old.tauS) * old.gd) }); // db: under its start
      old.fade = true; old.total = Math.min(old.total, old.n + Math.round(0.25 * sr)); old.rel = Math.min(old.rel, old.total - old.n); held--;
    }
  }

  return {
    // Writes n samples of piano into L and R (Float32Array or arrays); the caller scales them.
    render(Lo, Ro, count) {
      const wet = room.wet;
      for (let i = 0; i < count; i++) {
        while (clock >= nextOnset) {
          const e = queue[at];
          if (e.pedal) {
            pedals++; if (trace) trace.pedals.push(e.t);
            for (const nt of notes) if (clock - nt.born > DAMP_AFTER_S * sr) nt.damping = true;
          } else {
            notes.push(makeNote(sr, kernel, e.midi, e.vel, e.role, clock)); started++;
            let dbA = 0;
            { // never more than LEAD_DB over the running level of the notes played so far (an average of the notes' own levels)
              const nn = notes[notes.length - 1], own = nn.ms, g0 = nn.gain;
              if (typ > 0 && own > typ * leadMs) nn.gain *= Math.sqrt(typ * leadMs / own);
              typ = typ > 0 ? typ * 0.9 + own * 0.1 : own;
              if (trace) dbA = 10 * Math.log10(nn.msA * (nn.gain / g0) ** 2); // the level the ear hears, after the clamp
            }
            enforceCap();
            if (e.midi < lowest) lowest = e.midi; if (e.midi > highest) highest = e.midi;
            if (trace) trace.notes.push({ t: clock / sr, midi: e.midi, vel: e.vel, role: e.role, dbA });
          }
          if (++at >= queue.length) load(); else nextOnset = queue[at].s;
        }
        if (notes.length > maxActive) maxActive = notes.length;
        let dl = 0, dr = 0;
        for (let q = notes.length - 1; q >= 0; q--) {
          const nt = notes[q], { c, r2, a, b, ends, gl, gr } = nt;
          let nl = 0, nr = 0, from = 0;
          for (let s = 0; s < nt.strings; s++) {
            let acc = 0;
            for (let j = from; j < ends[s]; j++) {
              const y = a[j];
              acc += y;
              a[j] = b[j]; b[j] = c[j] * b[j] - r2[j] * y; // y[n+2] = c y[n+1] - r2 y[n]
            }
            from = ends[s];
            nl += acc * gl[s]; nr += acc * gr[s];
          }
          if (nt.hamLeft > 0) {
            // the hammer burst: dark noise that dies in about 6 ms, the same in both channels
            nt.ham = nt.ham * nt.hamPole + (1 - nt.hamPole) * ((nt.r.nextU32() / 2147483648 - 1) * nt.hamEnv);
            nt.hamEnv *= nt.hamK; nt.hamLeft--;
            nl += nt.ham * 0.055; nr += nt.ham * 0.055;
          }
          if (nt.damping && nt.gd > DAMP_TO) nt.gd *= dampStep;
          const env = smooth(nt.n / nt.att) * smooth((nt.total - nt.n) / nt.rel) * nt.gain * nt.gd;
          dl += nl * env; dr += nr * env;
          // a note that has died down 35 dB (by its own decay and the pedal) is let go with a short fade
          if ((nt.n & 255) === 0 && !nt.fade && nt.total - nt.n > nt.rel && Math.exp(-nt.n / nt.tauS) * nt.gd < 0.0178) { nt.total = nt.n + nt.rel; nt.fade = true; }
          if (++nt.n >= nt.total) notes.splice(q, 1);
        }
        // master: 40 Hz high-pass, -4 dB shelf at 150 Hz; the room gets a 200 Hz high-passed send after a 20 ms pre-delay
        const out = [0, 0];
        for (let ch = 0; ch < 2; ch++) {
          const f = hp[ch], x = ch ? dr : dl;
          const y = hb0 * x + hb1 * f.x1 + hb2 * f.x2 - ha1 * f.y1 - ha2 * f.y2;
          f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
          f.lo += (y - f.lo) * shelfA;
          const d = y + shelfG * f.lo;
          f.send += (d - f.send) * sendA;
          const p = pre[ch], delayed = p.buf[p.at]; p.buf[p.at] = d - f.send; if (++p.at >= p.buf.length) p.at = 0;
          out[ch] = d + wet * room.tick(ch, delayed);
        }
        let l = out[0], r = out[1];
        if (comp) {
          // leveler: the gain is worked out from the sound now and applied to the sound LOOK_S later (look-ahead)
          // the detector hears roughly what the ear does: two 1-pole high-passes at 250 Hz take the bass out of it
          sc1 += (l + r - sc1) * scA; sc2 += (l + r - sc1 - sc2) * scA;
          const s = l + r - sc1 - sc2, p2 = s * s * 0.5;
          msFast += (p2 - msFast) * aFast; msSlow += (p2 - msSlow) * aSlow;
          if ((clock & 15) === 0) {
            const ex = msFast / (Math.max(msSlow, LV.floor) * leadP), gt = ex > 1 ? ex ** expo : 1;
            lg += (gt - lg) * (gt < lg ? gAtk : gRel);
          }
          const dl2 = look[0][lookAt], dr2 = look[1][lookAt];
          look[0][lookAt] = l; look[1][lookAt] = r; if (++lookAt >= lookN) lookAt = 0;
          l = dl2 * lg; r = dr2 * lg;
          // slow level control: the 3 s level is pulled towards MACRO.target (ratio 4, at most +-5 dB = MACRO.max), so a thin
          // passage is not a drop and a full one is not a swell
          mPow += ((l * l + r * r) * 0.5 - mPow) * mA;
          if ((clock & 63) === 0 && mPow > MACRO.floor) {
            const gt = Math.min(MACRO.max, Math.max(1 / MACRO.max, (MACRO.target / mPow) ** (0.5 * (1 - 1 / MACRO.ratio))));
            mg += (gt - mg) * mR;
          }
          l *= mg; r *= mg;
        }
        Lo[i] = l; Ro[i] = r;
        const m = Math.max(Math.abs(l), Math.abs(r));
        if (m > peak) peak = m;
        clock++;
        if (clock % 4800 === 0) { // every 0.1 s: how many notes are still audible (within 30 dB of their start)
          let s = 0;
          for (const nt of notes) if (Math.exp(-nt.n / nt.tauS) * nt.gd > 0.0316) s++;
          soundSum += s; soundN++; if (s > soundMax) soundMax = s;
          if (trace) trace.sounding.push(s);
        }
      }
    },
    // Back to silence: no ringing notes, an empty room, the music starts again FIRST_AFTER_S from now. The harmony goes on
    // where it was (a new cycle), nothing already used is used again.
    reset() {
      notes = []; room.reset();
      for (const f of hp) { f.x1 = f.x2 = f.y1 = f.y2 = f.lo = f.send = 0; }
      for (const p of pre) p.buf.fill(0);
      for (const b of look) b.fill(0);
      msFast = 0; msSlow = LV.floor; lg = 1; typ = 0; sc1 = 0; sc2 = 0; mPow = MACRO.target; mg = 1;
      composer.restartAt(clock / sr + FIRST_AFTER_S);
      load();
    },
    composer,
    stats: () => ({ notes: started, cycles, peak, maxActive, active: notes.length, pedals, lowest: started ? lowest : null, highest: started ? highest : null,
      soundingAvg: soundN ? soundSum / soundN : 0, soundingMax: soundMax, redraws: composer.redraws, tonic: lastCycle ? lastCycle.tonic : null, seconds: clock / sr }),
    trace,
  };
}

function smooth(x) { const c = x < 0 ? 0 : x > 1 ? 1 : x; return c * c * (3 - 2 * c); }
