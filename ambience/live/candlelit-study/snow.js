// Candlelit Study, Christmas scene (WR-2282): snow falling outside the window. No imports from the page: pure numbers in,
// pure numbers out, so tools/study_christmas_test.mjs runs it in Node.
//   - three depths: far (many, small, slow, faint), middle, near (few, large, soft)
//   - every flake that reaches the sill is born again at the top with a new place, size, speed and sway, drawn from the
//     study's 128-bit generator
//   - time only ever enters as a step dt that is added up; no absolute clock goes into a sine, so nothing drifts
// Units are pane units as in candle.js (y up).
import { rng } from '../shared/prng.js';

const TAU = Math.PI * 2;
export const LAYERS = [
  { name: 'far', per: 2200,r: [0.0011, 0.0019], fall: [0.016, 0.028], sway: 0.004, alpha: 0.50, wind: 0.35 },
  { name: 'mid', per: 750,r: [0.0022, 0.0034], fall: [0.032, 0.052], sway: 0.008, alpha: 0.72, wind: 0.65 },
  { name: 'near', per: 160,r: [0.0045, 0.0072], fall: [0.065, 0.100], sway: 0.014, alpha: 0.85, wind: 1.0 },
]; // per: flakes per unit of pane area
const GUST = 0.018; // the strongest sideways drift, pane units a second

export function createSnow(win, seed = 'candlelit-study:snow') {
  const r = rng(seed), width = win.x1 - win.x0, height = win.top - win.sill, flakes = [];
  const born = (f, y) => {
    const k = LAYERS[f.layer];
    f.x = r.range(win.x0, win.x1); f.y = y; f.r = r.range(k.r[0], k.r[1]); f.fall = r.range(k.fall[0], k.fall[1]);
    f.phase = r.range(0, TAU); f.rate = r.range(0.4, 1.3); f.born += 1;
    return f;
  };
  LAYERS.forEach((k, layer) => {
    for (let i = 0, n = Math.round(k.per * width * height); i < n; i++) flakes.push(born({ layer, born: -1 }, r.range(win.sill, win.top)));
  });
  let wind = 0, target = r.range(-GUST, GUST), until = r.range(3, 9);
  return {
    flakes,
    wind: () => wind,
    step(dt) {
      if (!(dt > 0)) return;
      const d = Math.min(dt, 0.25); // a long gap (hidden tab) is not a leap of the snow
      until -= d;
      if (until <= 0) { target = r.range(-GUST, GUST); until = r.range(3, 9); }
      wind += (target - wind) * Math.min(1, d / 2.5);
      for (const f of flakes) {
        const k = LAYERS[f.layer];
        f.phase = (f.phase + f.rate * d) % TAU;
        f.y -= f.fall * d;
        f.x += (wind * k.wind + Math.sin(f.phase) * k.sway * f.rate) * d;
        if (f.x < win.x0) f.x += width; else if (f.x > win.x1) f.x -= width;
        if (f.y < win.sill - f.r) born(f, win.top + r.range(0, 0.05));
      }
    },
  };
}

// The window's glass as the scene draws it (scene.js: glassP, the 0.016 frame, the 0.010 bars), for clipping: `at` maps a
// point of the glass plane to the screen plane; `pane` is the arch inside the frame, `bars` the half width of a bar.
export function glassShape(L, reveal, aspect) {
  const w = L.win, k = 1 - reveal.S, vx = 0.5 * aspect, vy = reveal.VPY, inset = 0.016 / k;
  return {
    at: (x, y) => [vx + (x - vx) * k, vy + (y - vy) * k],
    pane: { cx: w.cx, r: w.r - inset, sill: w.sill + inset, spring: w.spring },
    bars: 0.005 / k + 0.0006,
  };
}
