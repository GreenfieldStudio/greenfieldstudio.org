// The night outside the study window: its clocks (WR-1876).
// Before: sky 2400 s, rain streaks 60 s and tree sway 47 s, one wrapped phase each, so the outside returned to the same
// picture every 47 s / 60 s / 40 min. Now every exterior layer is driven by several waves with incommensurate periods
// (no period divides another, no pair is within 18 % of each other). Each wave's phase is its own time wrapped in
// double precision (wrapPhase), so the shader only ever sees a number in [0, 1) however long the page plays.
//
// The closest-joint-return rule: the outside has returned when ALL of a layer's phases are back at their start at the
// same moment, so the layer's best return in a span is the smallest, over every delay tau in the span, of the largest
// circular distance (in cycles, 0 to 0.5) of any of its phases from 0. A layer repeats if that falls below 0.05 of a
// cycle. closestJointReturn() measures it; tools/study_exterior_test.mjs holds every layer to MIN_RETURN over 10 hours.
// This is a measure of the exterior's clocks only. It is not a "No Loops" claim for the film or the page (film_gate).
import { wrapPhase } from '../shared/clock.js';

export const EXTERIOR = {
  sky: [2143.2, 3748.8, 4471.6],        // cloud drift: three circles of the noise field's offset
  sway: [54.9, 74.6, 113.7, 155.4],     // tree sway: four waves
  fall: [55.5, 66.9, 83.4, 118.3],      // distant rain streaks: four classes of streak columns, each with its own lap time
};
export const FALL_BASE_S = 60;          // the lap time the streak speeds are written for; a class runs at the same speed
export const HORIZON_S = 10 * 3600;     // no exterior layer may come back within this span
export const MIN_RETURN = 0.05;         // cycles

// Phase of every wave as a fraction of its cycle, in [0, 1).
export function exteriorPhases(t) {
  const frac = (P) => P.map((p) => wrapPhase(t, p) / p);
  return { sky: frac(EXTERIOR.sky), sway: frac(EXTERIOR.sway), fall: frac(EXTERIOR.fall) };
}

// Each fall class's lap time over FALL_BASE_S (the shader rounds its streak laps per cycle to whole numbers by it).
export const fallRatios = () => EXTERIOR.fall.map((p) => p / FALL_BASE_S);

// Smallest, over delays from the longest period to horizonS in steps of stepS, of the largest circular phase distance
// from 0 (cycles). Returns { dist, at } (at: the delay in seconds). A single exact period gives dist 0.
export function closestJointReturn(periods, horizonS = HORIZON_S, stepS = 0.25) {
  let dist = Infinity, at = 0;
  const start = Math.max(...periods);
  const n = Math.floor((horizonS - start) / stepS);
  for (let i = 0; i <= n; i++) {
    const tau = start + i * stepS;
    let d = 0;
    for (const p of periods) {
      const f = wrapPhase(tau, p) / p;
      d = Math.max(d, Math.min(f, 1 - f));
      if (d >= dist) break;
    }
    if (d < dist) { dist = d; at = tau; }
  }
  return { dist, at };
}
