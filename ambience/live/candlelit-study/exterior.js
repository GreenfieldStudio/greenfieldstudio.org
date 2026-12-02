// The night outside the study window: its clocks (WR-1876).
// Before: sky 2400 s, rain streaks 60 s and tree sway 47 s, one wrapped phase each, so the outside returned to the same
// picture every 47 s / 60 s / 40 min. Now every exterior layer is driven by several waves with incommensurate periods
// (no period divides another, no pair is within 18 % of each other). Each wave's phase is its own time wrapped in
// double precision (wrapPhase), so the shader only ever sees a number in [0, 1) however long the page plays.
// The closest-joint-return rule (no layer returns within 10 h) lives in tools/exterior_return.mjs (not loaded by the page); it measures
// the exterior's clocks only and is not a "No Loops" claim (film_gate).
import { wrapPhase } from '../shared/clock.js';
import { h01, seedKey } from './candle.js';

export const EXTERIOR = {
  sky: [2143.2, 3748.8, 4471.6],        // cloud drift: three circles of the noise field's offset
  sway: [54.9, 74.6, 113.7, 155.4],     // tree sway: four waves
  fall: [55.5, 66.9, 83.4, 118.3],      // distant rain streaks: four classes of streak columns, each with its own lap time
  // WR-1880: the lights outside swell on two waves each (light k: 2k, 2k + 1); WR-1881: the cool spill flickers on six waves.
  bokeh: [23.1, 31.7, 43.9, 61.3, 83.7, 113.9, 157.9, 218.3],
  spill: [1.73, 3.19, 5.87, 11.3, 23.9, 47.1],
};
export const FALL_BASE_S = 60;          // the lap time the streak speeds are written for; a class runs at the same speed

// Phase of every wave as a fraction of its cycle, in [0, 1).
export function exteriorPhases(t) {
  const frac = (P) => P.map((p) => wrapPhase(t, p) / p);
  return { sky: frac(EXTERIOR.sky), sway: frac(EXTERIOR.sway), fall: frac(EXTERIOR.fall), bokeh: frac(EXTERIOR.bokeh), spill: frac(EXTERIOR.spill) };
}

// WR-1880: four out-of-focus lights in the valley: window-local x (share of the aspect) and y (up, 0-1), radius in window heights,
// peak brightness added to the night, colour.
export const BOKEH = [
  { x: 0.18, y: 0.335, r: 0.052, I: 0.60, col: [1.00, 0.66, 0.30] },   // street lamp
  { x: 0.60, y: 0.285, r: 0.040, I: 0.46, col: [1.00, 0.62, 0.27] },   // far street lamp
  { x: 0.37, y: 0.440, r: 0.030, I: 0.40, col: [1.00, 0.72, 0.38] },   // lit window
  { x: 0.76, y: 0.415, r: 0.026, I: 0.36, col: [1.00, 0.80, 0.52] },   // far window (clear of the mullion and the flame's image)
];
// The flame mirrored in the glass (scene.js): drawn toward the vanishing point by K; R is the share of its light the pane gives back.
export const REFL = { K: 0.78, R: 0.16 };
export const BOKEH_SWING = [0.12, 0.07];   // the two waves of a light: share of its brightness
// The lights' brightness factors at time t (1 +- 19 %); steady in reduced motion.
export function bokehLevels(t, reduced = false) {
  const ph = exteriorPhases(t).bokeh;
  return BOKEH.map((_, k) => (reduced ? 1 : 1 + BOKEH_SWING[0] * Math.sin(2 * Math.PI * (ph[2 * k] + 0.13 * k)) + BOKEH_SWING[1] * Math.sin(2 * Math.PI * (ph[2 * k + 1] + 0.29 * k))));
}

// The cool spill's factor, about 1 (0.55-1.45), from six waves that are not the flame's; steady in reduced motion.
export const SPILL_SWING = [0.05, 0.07, 0.09, 0.10, 0.10, 0.08];
export function spillLevel(t, reduced = false) {
  if (reduced) return 1;
  const ph = exteriorPhases(t).spill;
  return ph.reduce((s, f, i) => s + SPILL_SWING[i] * Math.sin(2 * Math.PI * (f + 0.17 * i)), 1);
}

// Distant lightning (WR-1880): a soft glow, never a flash. Slot s holds ONE event SPREAD_S * u after its start (u: h01 of the 53-bit
// slot index): 300-900 s apart, random access. A main glow and a weaker one 1.4-2.6 s later; rises ramp over RISE_S (limit 0.4 s).
export const BOLT = { SLOT_S: 600, SPREAD_S: 300, RISE_S: 0.9, RISE2_S: 0.7, FALL_S: 3.2, MIN_RAMP_S: 0.4, MAX_LUMA: 0.08 };
const BOLT_KEY = seedKey('candlelit-study:bolt');
export function boltIn(s) {
  if (!(s >= 0)) return null;
  const r = (ch) => h01(BOLT_KEY, ch, s);
  return {
    t0: s * BOLT.SLOT_S + BOLT.SPREAD_S * r(1),
    amp: 0.55 + 0.45 * r(2),
    dt2: 1.4 + 1.2 * r(3), amp2: 0.45 + 0.30 * r(4),
    fx: 0.15 + 0.70 * r(5), fy: 0.62 + 0.26 * r(6),   // place in the sky (window-local)
  };
}
const sstep = (x) => { const u = Math.min(Math.max(x, 0), 1); return u * u * (3 - 2 * u); };
const pulse = (x, rise, fall) => (x <= 0 ? 0 : x < rise ? sstep(x / rise) : 1 - sstep((x - rise) / fall));
// The glow at time t: { a: 0..1, fx, fy } (an event is over 12 s in).
export function boltAt(t, reduced = false) {
  if (reduced || !Number.isFinite(t) || t < 0) return { a: 0, fx: 0.5, fy: 0.75 };
  const s1 = Math.floor(t / BOLT.SLOT_S);
  for (let s = s1; s >= 0 && s >= s1 - 1; s--) {
    const e = boltIn(s), x = t - e.t0;
    if (x < 0 || x > 12) continue;
    const a = e.amp * pulse(x, BOLT.RISE_S, BOLT.FALL_S) + e.amp * e.amp2 * pulse(x - e.dt2, BOLT.RISE2_S, BOLT.FALL_S);
    return { a: Math.min(1, a), fx: e.fx, fy: e.fy };
  }
  return { a: 0, fx: 0.5, fy: 0.75 };
}

// Each fall class's lap time over FALL_BASE_S (the shader rounds its streak laps per cycle to whole numbers by it).
export const fallRatios = () => EXTERIOR.fall.map((p) => p / FALL_BASE_S);
