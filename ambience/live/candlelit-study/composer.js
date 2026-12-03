// Candlelit Study: the generative composer behind the piano mode (WR-1871, rework after the owner's 1 of 5, Dec 2:
// "too simplistic and sporadic ... more deeper, piano is the main factor"). Pure code, no audio: it writes the notes, piano.js
// plays them. Original composition by rule; no sample, no recording, no known melody, no AI music, no voices.
//
//   one cycle = 4 to 8 chords (6 or 8 beats each, about 56 beats a minute, a slow drift and a ritardando at the cycle end)
//   harmony:  the white-key modes D dorian, A aeolian, G mixolydian and C ionian (the tonic wanders now and then); chords are
//             the diatonic triads of the mode (the one with a tritone is left out), often with a 7th or 9th, chosen by a
//             weighted walk (falling fifths and thirds favoured, no chord twice in a row), drawn fresh for every cycle
//   left hand: a low root (A1..A2) with an open fifth and tenth rolled over it, three patterns, rung into the next chord
//   inner:    three voices that move to the nearest chord tone (voice leading: common tones stay), played as a slow
//             broken chord, one note a beat (sometimes two)
//   melody:   1 to 3 soft notes a chord in G4..C6, a random walk on the scale that lands on chord tones on the strong
//             beats, an arch over the cycle, a little late (rubato), now and then a rest
//   pedal:    an event at every chord change; piano.js lets the old chord's notes die away then, the way a pedal change does
// Nothing repeats: every cycle's chord progression and its melody are checked against the last HISTORY_MAX (1024) ones
// (bounded memory) and redrawn when they were used. Randomness: prng.js xoshiro128** (128-bit), time in seconds (doubles).
import { rng } from '../shared/prng.js';

export const MAJOR = [0, 2, 4, 5, 7, 9, 11];
export const TONICS = [{ name: 'D dorian', root: 2, w: 4 }, { name: 'A aeolian', root: 9, w: 2 }, { name: 'G mixolydian', root: 7, w: 2 }, { name: 'C ionian', root: 0, w: 2 }];
export const BPM_LO = 48, BPM_HI = 62;
export const BASS_LO = 33, BASS_HI = 45; // A1 .. A2 (the root)
export const BASS_VEL = 0.108, TENTH_AT = 0.9, INNER_FROM = 1.0; // the start of a chord (WR-1913)
export const INNER_LO = 60, INNER_HI = 74; // C4 .. D5: the inner voices stay out of the bass's octaves
export const MEL_LO = 67, MEL_HI = 84; // G4 .. C6
const T_WEIGHT = [0.05, 1.2, 1.6, 2.6, 1.6, 1.8, 2.0]; // weight of a root move of 0..6 scale steps up (6 = a step down)

// The fingerprints of the cycles played so far are kept for the last HISTORY_MAX cycles only (about 14 h of music at 50 s a cycle),
// the oldest is dropped first (a Set keeps insertion order): a page left open for days does not grow in memory.
export const HISTORY_MAX = 1024;
function remember(set, key) {
  set.delete(key); set.add(key);
  while (set.size > HISTORY_MAX) set.delete(set.values().next().value);
}

const pick = (r, items, w) => { // weighted choice; w may be omitted
  if (!w) return items[Math.floor(r.next() * items.length)];
  let t = 0; for (const x of w) t += x;
  let u = r.next() * t;
  for (let i = 0; i < items.length; i++) { u -= w[i]; if (u < 0) return items[i]; }
  return items[items.length - 1];
};

// Chord pitch classes of scale degree d (0..6) in the mode with tonic index ti (into MAJOR); null for the tritone chord.
export function chordPcs(ti, d, extra = {}) {
  const at = (k) => MAJOR[(ti + d + k) % 7];
  const root = at(0), third = at(2), fifth = at(4);
  if ((fifth - root + 12) % 12 === 6) return null;
  const pcs = { root, third, fifth, all: [root, third, fifth] };
  // a 7th or 9th is only added when it does not rub against a tone of the chord (no minor 2nd, major 7th or tritone)
  for (const [on, pc] of [[extra.seventh, at(6)], [extra.ninth, at(1)]]) if (on && pcs.all.every((p) => !clashPc(p, pc))) pcs.all.push(pc);
  return pcs;
}
// Two pitch classes that grind against each other when they sound together: a semitone, a major 7th or a tritone apart.
export const clashPc = (a, b) => { const d = Math.abs(a - b) % 12; return d === 1 || d === 11 || d === 6; };
export function allowedDegrees(ti) { return [0, 1, 2, 3, 4, 5, 6].filter((d) => chordPcs(ti, d)); }

export class Composer {
  constructor(seed, opts = {}) {
    this.rh = rng(seed + ':harmony'); this.rm = rng(seed + ':melody'); this.rt = rng(seed + ':time'); this.rv = rng(seed + ':voices');
    this.ti = MAJOR.indexOf(TONICS[0].root);
    this.tonic = TONICS[0];
    this.t = Number.isFinite(opts.startAt) ? opts.startAt : 1.0; // first bass note
    this.bpm = 55;
    this.inner = [60, 64, 67]; this.bass = 38; this.mel = 74;
    this.progs = new Set(); this.melodies = new Set();
    this.cycles = 0; this.redraws = 0;
  }
  // The next cycle starts here (a piano switched on again later).
  restartAt(t) { this.t = t; }

  newTonic() {
    const options = TONICS.filter((x) => x !== this.tonic);
    this.tonic = pick(this.rh, options, options.map((x) => x.w));
    this.ti = MAJOR.indexOf(this.tonic.root);
  }

  progression() {
    const r = this.rh, ok = allowedDegrees(this.ti), n = 4 + Math.floor(r.next() * 5), degs = [];
    degs.push(r.next() < 0.7 ? 0 : pick(r, ok.filter((d) => d !== 0)));
    while (degs.length < n) {
      const d = degs[degs.length - 1];
      const cand = ok.filter((e) => e !== d);
      const w = cand.map((e) => T_WEIGHT[(e - d + 7) % 7] * (e === 0 && degs.length >= 2 ? 1.5 : 1));
      degs.push(pick(r, cand, w));
    }
    return degs.map((d) => ({ d, extra: { seventh: r.next() < 0.5, ninth: r.next() < 0.3 } }));
  }

  // Nearest-tone voice leading: each voice goes to the closest free chord tone; the third is always kept.
  voice(prev, pcs) {
    const r = this.rv, cand = [];
    for (let m = INNER_LO; m <= INNER_HI; m++) if (pcs.all.includes(m % 12)) cand.push(m);
    const used = new Set(), out = [];
    for (const p of prev) {
      let best = null, bd = 1e9;
      for (const c of cand) { if (used.has(c)) continue; const d = Math.abs(c - p) + r.next() * 0.6; if (d < bd) { bd = d; best = c; } }
      used.add(best); out.push(best);
    }
    if (!out.some((m) => m % 12 === pcs.third)) {
      let far = 0, fd = -1;
      out.forEach((m, i) => { const d = Math.abs(m - prev[i]); if (d > fd) { fd = d; far = i; } });
      let best = null, bd = 1e9;
      for (const c of cand) if (c % 12 === pcs.third && !used.has(c)) { const d = Math.abs(c - prev[far]); if (d < bd) { bd = d; best = c; } }
      if (best !== null) out[far] = best;
    }
    return out.sort((a, b) => a - b);
  }

  // The notes of one cycle: { events: [{ t, midi, vel, role, ring? }, { t, pedal: true }] sorted by t, end, key, tonic }.
  cycle() {
    let prog, progKey, melKey, events;
    const keep = { t: this.t, bpm: this.bpm, inner: this.inner, bass: this.bass, mel: this.mel };
    for (let tries = 0; ; tries++) {
      prog = this.progression();
      progKey = this.tonic.name + '|' + prog.map((c) => c.d + (c.extra.seventh ? 's' : '') + (c.extra.ninth ? 'n' : '')).join(',');
      if (!this.progs.has(progKey) || tries >= 64) break;
      this.redraws++;
    }
    remember(this.progs, progKey);
    // play it, redrawing the melody when it was used before (the progression stays)
    for (let m = 0; ; m++) {
      this.t = keep.t; this.bpm = keep.bpm; this.inner = keep.inner.slice(); this.bass = keep.bass; this.mel = keep.mel;
      events = this.play(prog);
      melKey = events.filter((e) => e.role === 'melody').map((e) => e.midi).join(',');
      if (!this.melodies.has(melKey) || m >= 64) break;
      this.redraws++;
    }
    remember(this.melodies, melKey);
    this.cycles++;
    const tonic = this.tonic.name, end = this.t;
    if (this.rt.next() < 0.35) this.newTonic();
    events.sort((a, b) => a.t - b.t);
    return { events, end, key: this.tonic.name + '|' + melKey, tonic, chords: prog.length };
  }

  play(prog) {
    const rt = this.rt, rm = this.rm, rv = this.rv, events = [];
    const total = prog.length;
    let beatT = this.t;
    prog.forEach((ch, ci) => {
      const pcs = chordPcs(this.ti, ch.d, ch.extra);
      this.bpm = Math.min(BPM_HI, Math.max(BPM_LO, this.bpm + rt.gauss() * 1.5));
      const last = ci === total - 1, beat = 60 / (last ? this.bpm * 0.88 : this.bpm); // ritardando at the cycle end
      const nb = rt.next() < 0.35 ? 6 : 8, c0 = beatT, prog01 = (ci + 0.5) / total, arch = 0.94 + 0.12 * Math.sin(Math.PI * prog01);
      events.push({ t: c0 - 0.05, pedal: true }); // the pedal comes up just before the new chord: the old one is dying away as it sounds

      // left hand: root in A1..A2 nearest the last bass, an open fifth and a tenth rolled above it
      let root = -1;
      for (let m = BASS_LO; m <= BASS_HI; m++) if (m % 12 === pcs.root && (root < 0 || Math.abs(m - this.bass) < Math.abs(root - this.bass))) root = m;
      this.bass = root;
      const tenth = root + 12 + ((pcs.third - pcs.root + 12) % 12), fifth = root + 7;
      // two notes a chord, about equally loud (piano.js levels them by the ear's curve): the root, then a rolled tenth, an
      // open fifth or the octave. WR-1913, a softer chord change: BASS_VEL, the tenth TENTH_AT s later, the inner voices from
      // INNER_FROM beats on.
      const pat = Math.floor(rv.next() * 3), bv = BASS_VEL * arch;
      events.push({ t: c0 + rv.range(-0.01, 0.01), midi: root, vel: bv, role: 'bass' });
      if (pat === 0) events.push({ t: c0 + TENTH_AT, midi: tenth, vel: bv * 0.9, role: 'bass' });
      else if (pat === 1) events.push({ t: c0 + beat * 2 + rv.range(-0.02, 0.02), midi: fifth, vel: bv * 0.9, role: 'bass' });
      else events.push({ t: c0 + beat * 4 + rv.range(-0.02, 0.02), midi: root + 12, vel: bv * 0.9, role: 'bass' });

      // inner voices: nearest-tone voice leading, a slow broken chord
      this.inner = this.voice(this.inner, pcs);
      const patterns = [[0, 1, 2, 1], [0, 2, 1, 2], [0, 1, 2, 1, 2, 1], [2, 1, 0, 1], [0, 2, 1, 0, 2, 1], [1, 0, 2, 1]];
      const order = patterns[Math.floor(rv.next() * patterns.length)], step = rt.next() < 0.5 ? 1.5 : 1;
      let k = 0;
      for (let x = INNER_FROM; x < nb + 0.3; x += step, k++) {
        const v = this.inner[order[k % order.length] % this.inner.length], late = rt.range(-0.02, 0.02);
        // (a place past the chord's end still draws its timing, so tempo and chord lengths are those of before WR-1913)
        if (x < nb - 0.2) events.push({ t: c0 + x * beat + late, midi: v, vel: (0.28 + 0.03 * Math.cos(k * 1.3)) * arch, role: 'inner' });
      }

      // melody: soft, a little late, on chord tones at the strong beats
      const nm = pick(rm, [0, 1, 2, 3], [0.12, 0.3, 0.38, 0.2]);
      let pos = pick(rm, [0, 1, 2], [0.5, 0.25, 0.25]);
      // the melody walks only on scale tones that do not grind against any tone of the chord (a passing tone that is a
      // semitone, a major 7th or a tritone from a chord tone is left out), so it never stands against what is ringing
      const scale = []; for (let m = MEL_LO; m <= MEL_HI; m++) if (MAJOR.includes(m % 12) && pcs.all.every((p) => !clashPc(p, m % 12))) scale.push(m);
      for (let n = 0; n < nm && pos < nb - 0.5; n++) {
        const down = prog01 > 0.55;
        const stepSc = pick(rm, [-3, -2, -1, 0, 1, 2, 3], [0.05, 0.1, 0.3, 0.1, 0.3, 0.1, 0.05]) + (rm.next() < 0.25 ? (down ? -1 : 1) : 0);
        let at = 0, bd = 1e9; scale.forEach((m, i) => { const d = Math.abs(m - this.mel); if (d < bd) { bd = d; at = i; } });
        let m = scale[Math.min(scale.length - 1, Math.max(0, at + stepSc))];
        if (pos % 2 === 0 || n === 0) { // a strong beat: the nearest chord tone
          let b2 = m, d2 = 1e9; for (const c of scale) if (pcs.all.includes(c % 12) && Math.abs(c - m) < d2) { d2 = Math.abs(c - m); b2 = c; } m = b2;
        }
        this.mel = m;
        events.push({ t: c0 + pos * beat + rm.range(0.0, 0.07), midi: m, vel: rm.range(0.30, 0.37) * arch, role: 'melody' });
        pos += pick(rm, [1.5, 2, 3, 4], [0.2, 0.35, 0.3, 0.15]) + (rm.next() < 0.25 ? 1 : 0);
      }
      beatT = c0 + nb * beat;
    });
    this.t = beatT;
    return events;
  }
}
