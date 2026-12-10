// Candlelit Study, Christmas version (WR-2282): three public-domain carols on the study's own piano (piano.js).
// Synthesised live: no recording, no sample, no downloaded score. The melodies were typed from memory and compared with
// published notation (WR-1944, 2026-12-05); harmony and arrangement are our own.
//   Silent Night      F. X. Gruber (died 1863), 1818
//   Jingle Bells      J. L. Pierpont (died 1893), 1857 (today's chorus tune: author unknown, recorded by 1898)
//   Deck the Halls    Welsh traditional "Nos Galan", printed 1794
// The arranger is the one of the listening samples (tools/piano_variants.mjs, WR-1937). Pure DSP-side code: it runs in
// the audio worklet and in Node.
import { rng } from '../shared/prng.js';
import { BASS_VEL } from './composer.js';

const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const db = (x) => 10 ** (x / 20);
const toks = (s) => s.trim().split(/\s+/);
export const REST_S = 4; // the quiet between two carols

// "<note>[b|#]<octave>:<quarters>" or "r:<quarters>", else it throws naming the token.
export function parseNote(tok) {
  const m = /^(?:([A-G])(b|#)?(\d)|(r)):(\d+(?:\.\d+)?)$/.exec(String(tok).trim());
  if (!m || !(Number(m[5]) > 0)) throw new Error(`bad melody token "${tok}"`);
  const q = Number(m[5]);
  if (m[4]) return { midi: null, q };
  return { midi: LETTER[m[1]] + (m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0) + (Number(m[3]) + 1) * 12, q };
}

// "<root>[b|#][m][7]:<quarters>" or "r:<quarters>", else it throws naming the token.
export function parseChord(tok) {
  const m = /^(?:([A-G])(b|#)?(m)?(7)?|(r)):(\d+(?:\.\d+)?)$/.exec(String(tok).trim());
  if (!m || !(Number(m[6]) > 0)) throw new Error(`bad chord token "${tok}"`);
  const q = Number(m[6]);
  if (m[5]) return { pcs: null, q };
  const root = (LETTER[m[1]] + (m[2] === 'b' ? 11 : m[2] === '#' ? 1 : 0)) % 12;
  const pcs = [root, (root + (m[3] ? 3 : 4)) % 12, (root + 7) % 12];
  if (m[4]) pcs.push((root + 10) % 12);
  return { pcs, root, q };
}

// meter and pulse in quarter notes, bpm in quarters a minute, phrases: where a phrase ends (quarters from the start).
export const TUNES = [
  { id: 'silent-night', title: 'Silent Night', bpm: 56, meter: 3, pulse: 1.5, passes: 2, scale: [0, 2, 4, 5, 7, 9, 11], phrases: [6, 12, 18, 24, 30],
    melody: toks(`G4:0.75 A4:0.25 G4:0.5 E4:1.5   G4:0.75 A4:0.25 G4:0.5 E4:1.5
      D5:1 D5:0.5 B4:1.5   C5:1 C5:0.5 G4:1.5
      A4:1 A4:0.5 C5:0.75 B4:0.25 A4:0.5   G4:0.75 A4:0.25 G4:0.5 E4:1.5
      A4:1 A4:0.5 C5:0.75 B4:0.25 A4:0.5   G4:0.75 A4:0.25 G4:0.5 E4:1.5
      D5:1 D5:0.5 F5:0.75 D5:0.25 B4:0.5   C5:1.5 E5:1.5
      C5:0.75 G4:0.25 E4:0.5 G4:0.75 F4:0.25 D4:0.5   C4:3`),
    chords: toks('C:3 C:3  G7:3 C:3  F:3 C:3  F:3 C:3  G7:3 C:3  C:1.5 G7:1.5 C:3') },
  { id: 'jingle-bells', title: 'Jingle Bells', bpm: 88, meter: 4, pulse: 1, passes: 2, scale: [0, 2, 4, 5, 7, 9, 11], phrases: [8, 16, 24, 32, 40, 48, 56],
    melody: toks(`E4:1 E4:1 E4:2   E4:1 E4:1 E4:2   E4:1 G4:1 C4:1.5 D4:0.5   E4:4
      F4:1 F4:1 F4:1.5 F4:0.5   F4:1 E4:1 E4:1 E4:0.5 E4:0.5   E4:1 D4:1 D4:1 E4:1   D4:2 G4:2
      E4:1 E4:1 E4:2   E4:1 E4:1 E4:2   E4:1 G4:1 C4:1.5 D4:0.5   E4:4
      F4:1 F4:1 F4:1.5 F4:0.5   F4:1 E4:1 E4:1 E4:0.5 E4:0.5   G4:1 G4:1 F4:1 D4:1   C4:4`),
    chords: toks('C:4 C:4 C:4 C:4  F:4 F:1 C:3 D7:4 G7:4  C:4 C:4 C:4 C:4  F:4 F:1 C:3 G7:4 C:4') },
  { id: 'deck-the-halls', title: 'Deck the Halls', bpm: 80, meter: 4, pulse: 1, passes: 2, scale: [5, 7, 9, 10, 11, 0, 2, 4], phrases: [8, 16, 24, 32, 40, 48, 56],
    melody: toks(`C5:1.5 Bb4:0.5 A4:1 G4:1   F4:1 G4:1 A4:1 F4:1   G4:0.5 A4:0.5 Bb4:0.5 G4:0.5 A4:1.5 G4:0.5   F4:1 E4:1 F4:2
      C5:1.5 Bb4:0.5 A4:1 G4:1   F4:1 G4:1 A4:1 F4:1   G4:0.5 A4:0.5 Bb4:0.5 G4:0.5 A4:1.5 G4:0.5   F4:1 E4:1 F4:2
      G4:1.5 A4:0.5 Bb4:1 G4:1   A4:1.5 Bb4:0.5 C5:1 G4:1   A4:0.5 B4:0.5 C5:1 D5:0.5 E5:0.5 F5:1   E5:1 D5:1 C5:2
      C5:1.5 Bb4:0.5 A4:1 G4:1   F4:1 G4:1 A4:1 F4:1   D5:0.5 D5:0.5 D5:0.5 D5:0.5 C5:1.5 Bb4:0.5   A4:1 G4:1 F4:2`),
    chords: toks(`F:4 F:4 C7:2 F:2 F:1 C7:1 F:2   F:4 F:4 C7:2 F:2 F:1 C7:1 F:2
      C7:4 F:2 C:2 F:1 C:1 G7:2 C:1 G7:1 C:2   F:4 F:4 Bb:2 F:2 F:1 C7:1 F:2`) },
];

const sumQ = (list) => list.reduce((s, t) => s + t.q, 0);
const archDb = (x) => 2.5 * Math.sin(Math.PI * Math.min(1, Math.max(0, x))) - 1; // a soft arch over a phrase
const lean = (x, a) => x + a * Math.sin(2 * Math.PI * x) / (2 * Math.PI);        // rubato, always increasing

// The carols in turn, for ever: each one `passes` times (the second a little softer, the broken chord the other way
// round), then REST_S of quiet and the next. Timing and touch are drawn from the seed, so no two rounds are the same.
export class CarolComposer {
  constructor(seed = 'candlelit-study', startAt = 2.0, tunes = TUNES) {
    this.tunes = tunes.map((t) => {
      const mel = t.melody.map(parseNote), ch = t.chords.map(parseChord);
      if (Math.abs(sumQ(mel) - sumQ(ch)) > 1e-9) throw new Error(`tune ${t.id}: melody ${sumQ(mel)} quarters, chords ${sumQ(ch)}`);
      const low = Math.min(...mel.filter((n) => n.midi !== null).map((n) => n.midi));
      return { tune: t, mel, ch, innerLo: low - 15, innerHi: low - 1 };
    });
    this.r = rng(seed + ':carols');
    this.t = startAt; this.at = 0; this.pass = 0; this.inner = null; this.bass = null; this.cycles = 0;
  }

  restartAt(t) { this.t = t; }

  // quarters -> seconds from the pass start: each phrase leans and settles, a breath after it, the last one slows down.
  clock(tune, totalQ) {
    const ends = [...tune.phrases.filter((q) => q > 0 && q < totalQ), totalQ], spb = 60 / tune.bpm;
    const breath = ends.map(() => this.r.range(0.18, 0.35));
    return (q) => {
      let s = 0, from = 0;
      for (let i = 0; i < ends.length; i++) {
        const to = ends[i], last = i === ends.length - 1;
        if (q < to || last) {
          const x = Math.min(1, (q - from) / (to - from));
          return s + (to - from) * (last ? x + 0.12 * x * x * x : lean(x, 0.05)) * spb;
        }
        s += (to - from) * spb + breath[i]; from = to;
      }
      return s;
    };
  }

  cycle() {
    const r = this.r, { tune, mel, ch, innerLo, innerHi } = this.tunes[this.at], p = this.pass;
    const soft = db(-1.5 * Math.min(p, 2)), totalQ = sumQ(mel), sec = this.clock(tune, totalQ), t0 = this.t;
    const ends = [...tune.phrases, totalQ];
    const phraseX = (q) => { let from = 0; for (const to of ends) { if (q < to) return (q - from) / (to - from); from = to; } return 1; };
    const tones = (pcs, lo, hi) => { const out = []; for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) out.push(m); return out; };
    const events = [], melSpans = [];
    let q = 0, prev = null;
    for (const n of mel) { // the melody, a little after the beat, shaped by its phrase and its own contour
      if (n.midi !== null) {
        melSpans.push({ q0: q, q1: q + n.q, midi: n.midi });
        const g = 2 + archDb(phraseX(q)) + (prev === null ? 0 : Math.sign(n.midi - prev) * 0.5);
        events.push({ t: t0 + sec(q) + r.range(0.01, 0.05), midi: n.midi, vel: 0.30 * soft * db(g), role: 'melody' });
        prev = n.midi;
      }
      q += n.q;
    }
    const orders = [[0, 1, 2, 1], [2, 1, 0, 1], [0, 2, 1, 2]], order = orders[p % orders.length];
    q = 0; let k = 0;
    for (const c of ch) { // a pedal and a low root at each chord, chord tones on the following pulses
      if (c.pcs) {
        const at = t0 + sec(q), x = phraseX(q);
        events.push({ t: at - 0.05, pedal: true });
        const roots = tones([c.root], 33, 47);
        const root = this.bass === null ? roots[Math.floor(roots.length / 2)] : roots.reduce((b, m) => (Math.abs(m - this.bass) < Math.abs(b - this.bass) ? m : b));
        this.bass = root;
        const bv = BASS_VEL * soft * db(archDb(x) * 0.4);
        events.push({ t: at + r.range(-0.01, 0.01), midi: root, vel: bv, role: 'bass' });
        const pulses = Math.round(c.q / tune.pulse);
        if (p % 2 === 1 && pulses >= 2) events.push({ t: t0 + sec(q + tune.pulse) + r.range(-0.02, 0.02), midi: root + 7, vel: bv * 0.85, role: 'bass' });
        // inner voices move to the nearest chord tones; one a semitone from a melody note of this span is left out
        const span = melSpans.filter((m) => m.q1 > q + 1e-9 && m.q0 < q + c.q - 1e-9).map((m) => m.midi % 12);
        const clear = c.pcs.filter((pc) => span.every((m) => { const d = Math.abs(pc - m) % 12; return d !== 1 && d !== 11; }));
        const cand = tones(clear.length >= 2 ? clear : [c.root, (c.root + 7) % 12], innerLo, innerHi);
        const prevV = this.inner || [cand[0], cand[Math.floor(cand.length / 2)], cand[cand.length - 1]];
        const used = new Set();
        const nearest = (v, free) => { let best = null; for (const m of cand) if ((!free || !used.has(m)) && (best === null || Math.abs(m - v) < Math.abs(best - v))) best = m; return best; };
        this.inner = prevV.map((v) => { const best = nearest(v, true) ?? nearest(v, false); used.add(best); return best; }).sort((a, b) => a - b);
        const places = [];
        for (let j = 0; j < Math.max(1, pulses); j++) {
          if (j > 0) places.push(q + j * tune.pulse);
          if (tune.pulse > 1) places.push(q + j * tune.pulse + tune.pulse * 2 / 3);
        }
        for (let i = 1; i <= places.length; i++) {
          const qi = places[i - 1];
          if (qi >= q + c.q - 1e-9) break;
          const v = this.inner[order[k++ % order.length] % this.inner.length];
          const g = archDb(phraseX(qi)) * 0.6 - (i % 2 === 0 ? 1.2 : 0);
          events.push({ t: t0 + sec(qi) + r.range(-0.015, 0.015), midi: v, vel: 0.26 * soft * db(g), role: 'inner' });
        }
      }
      q += c.q;
    }
    let end = t0 + sec(totalQ) + 2 * tune.pulse * 60 / tune.bpm;
    events.sort((a, b) => a.t - b.t);
    this.cycles++;
    const key = `${tune.id}|round${this.cycles}`;
    if (++this.pass >= tune.passes) { // the next carol, after a quiet moment
      this.pass = 0; this.at = (this.at + 1) % this.tunes.length; this.inner = null; this.bass = null;
      end += REST_S;
    }
    this.t = end;
    return { events, end, key, tonic: tune.title, chords: ch.length };
  }
}

// Points the piano's own composer at the carols (piano.js asks it for the next cycle) and starts again from silence.
// Returns stop(): the composer's own methods (on its prototype) come back and the piano starts again with its own music.
export function playCarols(piano, seed, tunes) {
  const carols = new CarolComposer(seed, 2.0, tunes);
  piano.composer.cycle = () => carols.cycle();
  piano.composer.restartAt = (t) => carols.restartAt(t);
  piano.reset();
  return () => { delete piano.composer.cycle; delete piano.composer.restartAt; piano.reset(); };
}
