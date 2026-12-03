// Candlelit Study: the candle's clock and the room layout. Pure (no DOM, no GL), shared by scene.js (uniforms) and
// tools/candle_test.mjs, so the picture and the tests read the same signals from the same seed and time.
//
// KNOWLEDGE\PHYSICS-AND-EFFECTS.md section 2: a candle in still air is nearly steady; the ~10 Hz puff is a 1-2 mm wobble;
// drafts bend and stretch it at 0.5-2 Hz. Checks there: flame-tip x/y std 1-4 px at 4K in still air, 5-15 px during a
// draft, wall-patch flicker < 5 % std. So: still-air wobble (10 Hz puff + 0.25 Hz drift) plus rare draft events (about
// one per 90 s, 3-8 s long, one sway frequency each) that lean and stretch the flame and dim it slightly (guttering).
// Every value is a random-access function of the time t (a JS double): value noise whose lattice values hash (seed,
// channel, integer index) with all 53 bits of the index, the same hash as fireplace/flicker.js, so nothing wraps or
// repeats within any play time and ?t0= needs no replay.
// WR-1868 (owner Dec 2: "can we make it melt slowly?"): the pillar burns down by MELT (burnedM below): about 3 mm the first hour,
// 21 mm after nine, the rim and the flame lower together, a wax pool grows and drips run (dripsAt). Layout values stay the unburnt ones.
// Units: metres for the flame, pane units (canvas height = 1, x in [0, aspect], y up) for the layout; SCALE converts.

// WR-1893: the page and atlas sizes live here (hand.js re-exports them) and hand.js itself is handed to setPoems, so the
// font and the raster load after the page, not with it.
export const TEX = { W: 384, H: 232 };            // the text area of a page (a 2 x oversampled 192 x 116 px block at the live tier)
export const PAGE = { U0: 0.09, U_SPAN: 0.82, V_TOP: 0.93, V_BOT: 0.07 };   // where the text area lies on a page (s along, v depth)
export const ATLAS = { COLS: 2, ROWS: 4 };        // the atlas the shader samples: COLS x ROWS cells of TEX.W x TEX.H

const TWO32 = 4294967296;

// WR-1877 (owner Dec 2: "I don't want it to look like a dollhouse"; audit: the candle was 125 px wide beside a 92 px cup, 1.4x its
// width): the candle stands behind the cup on the desk, so it must read smaller. The frame is 1.09 m tall at the candle now (0.6 m
// before), so the 70 mm pillar, its dish and its flame come out 0.55x as large on screen (69 px wide at 1080p, 0.75x the cup). The
// flame keeps the ratio the owner chose on Dec 2 (WR-1552 item 3: its width about 0.31 of the pillar's diameter, 2.7 x as tall).
export const SCALE = 0.55 / 0.6;          // pane units per metre at the candle
export const PX4K = 1 / 2160;             // one pixel of a 4K frame, in pane units
// WR-1552 item 3 (owner Dec 2: the flame is too small): 60 x 22 mm for this 70 mm pillar (was 35 x 10): the visible width is
// about 0.31 of the candle's diameter and the height 2.7 times the width. Flicker physics and light coupling unchanged.
export const FLAME = { H: 0.060, W: 0.024 };   // still-air flame height and width, metres
export const CANDLE = { R: 0.035, H: 0.10 };   // pillar radius and height, metres
// WR-1860 (owner Dec 2: "candle light animation is too stiff"): the still-air motion was a 10 Hz tremble plus a 0.25 Hz drift, so
// the flame shook in place and its shape never changed. Now most of the same tip travel comes from smooth sway at 0.7-2.3 Hz
// (SWAY), the length breathes (LEN_SWAY, WIDE) and the body bows sideways between base and tip (CURL), each a separate slow
// value noise; the 10 Hz puff is only a small shiver on top. The tip's std stays inside the 1-4 px gate (tools/candle_test.mjs).
export const STILL = { PUFF_HZ: 10, PUFF_M: 0.0005, DRIFT_HZ: 0.25, DRIFT_M: 0.0014, LEN_PUFF: 0.012, LEN_DRIFT: 0.012,   // WR-1552: scaled by 35/60 with the taller flame, so the tip's wobble in mm is as before
  SWAY_HZ: 0.9, SWAY_M: 0.0012, SWAY2_HZ: 2.3, SWAY2_M: 0.0005, LEN_SWAY_HZ: 1.7, LEN_SWAY: 0.024,
  CURL_HZ: 1.3, CURL_M: 0.0013, WIDE_HZ: 2.9, WIDE: 0.07 };
export const DRAFT = { SLOT_S: 10, P: 1 / 9, MIN_S: 3, MAX_S: 8, MIN_HZ: 0.5, MAX_HZ: 2, MIN_M: 0.0035, MAX_M: 0.007,
  STRETCH: 0.14, DIM: 0.06 };

function mix32(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}
export function seedKey(seed) {
  let h = 0x811c9dc5;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193);
  return mix32(h >>> 0);
}
// Hash of (key, channel, integer index >= 0, all 53 bits used) -> [0, 1).
export function h01(key, ch, i) {
  if (!(i >= 0)) i = 0;
  const lo = i % TWO32, hi = Math.floor(i / TWO32);
  let h = mix32((key ^ Math.imul(ch + 1, 0x9e3779b9)) >>> 0);
  h = mix32((h ^ lo) >>> 0);
  h = mix32((h ^ Math.imul(hi + 0x632be5ab, 0x85ebca6b)) >>> 0);
  return h / TWO32;
}
// Smooth value noise in [-1, 1] at position x (lattice step 1, quintic fade).
export function vnoise(key, ch, x) {
  const i = Math.floor(x), f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = h01(key, ch, i) * 2 - 1, b = h01(key, ch, i + 1) * 2 - 1;
  return a + (b - a) * u;
}

// The draft event that starts in slot s (DRAFT.SLOT_S seconds each), or null. Deterministic per seed and slot.
export function draftIn(key, s) {
  if (s < 0 || h01(key, 20, s) >= DRAFT.P) return null;
  const S = DRAFT.SLOT_S;
  return {
    t0: s * S + h01(key, 21, s) * S,
    dur: DRAFT.MIN_S + (DRAFT.MAX_S - DRAFT.MIN_S) * h01(key, 22, s),
    hz: DRAFT.MIN_HZ + (DRAFT.MAX_HZ - DRAFT.MIN_HZ) * h01(key, 23, s),
    amp: (DRAFT.MIN_M + (DRAFT.MAX_M - DRAFT.MIN_M) * h01(key, 24, s)) * (h01(key, 25, s) < 0.5 ? -1 : 1),
    ph: h01(key, 26, s) * 2 * Math.PI,
  };
}

export function createCandle(seed = 'candlelit-study') {
  const K = seedKey(seed);
  const out = { t: 0, tipX: 0, len: 1, bright: 1, draft: 0, waxX: 0, curl: 0, wide: 1 };
  // An event lasts at most MAX_S < SLOT_S past its own slot's start plus SLOT_S, so only the current and the previous slot
  // can be active. WR-1860: both are summed. Returning only the first one made the flame jump (up to 14 px of length in one
  // frame at 4K) the moment the older of two overlapping drafts dropped out of the loop; each term is smooth and is 0 at
  // both ends of its event, so their sum is continuous.
  function draftAt(t) {
    const s = Math.floor(t / DRAFT.SLOT_S);
    let env = 0, x = 0;
    for (const k of [s, s - 1]) {
      const d = draftIn(K, k);
      if (!d) continue;
      const u = (t - d.t0) / d.dur;
      if (u <= 0 || u >= 1) continue;
      const e = Math.sin(Math.PI * u) ** 2;             // smooth in and out
      const lt = t - d.t0;                               // local time: small, so no precision loss at any play time
      env += e;
      x += d.amp * e * Math.sin(2 * Math.PI * d.hz * lt + d.ph);
    }
    return { env: Math.min(env, 1), x };
  }
  // State at time t (seconds, double). tipX in metres (+ = right); len and bright are multipliers around 1.
  function at(t) {
    if (!Number.isFinite(t) || t < 0) t = 0;
    const p = t * STILL.PUFF_HZ, d = t * STILL.DRIFT_HZ;
    const dr = draftAt(t);
    const sw = t * STILL.SWAY_HZ, sw2 = t * STILL.SWAY2_HZ, ls = t * STILL.LEN_SWAY_HZ;
    const tipX = STILL.PUFF_M * vnoise(K, 1, p) + STILL.DRIFT_M * vnoise(K, 2, d) + dr.x
      + STILL.SWAY_M * vnoise(K, 7, sw) + STILL.SWAY2_M * vnoise(K, 8, sw2);
    const lenSway = STILL.LEN_SWAY * vnoise(K, 9, ls);
    const len = 1 + STILL.LEN_PUFF * vnoise(K, 3, p + 0.5) + STILL.LEN_DRIFT * vnoise(K, 4, d + 0.5) + lenSway
      + DRAFT.STRETCH * dr.env;                                // a draft pulls the flame long and thin
    // Light follows the flame's size; a draft makes it gutter (slightly dimmer while it leans).
    const bright = 1 + 0.025 * vnoise(K, 5, p + 0.25) + 0.012 * vnoise(K, 6, d + 0.25) + 0.6 * lenSway - DRAFT.DIM * dr.env;
    out.t = t; out.tipX = tipX; out.len = len; out.bright = bright; out.draft = dr.env;
    // The body bows sideways between base and tip (metres at mid height), and its width breathes about 1.
    out.curl = STILL.CURL_M * vnoise(K, 10, t * STILL.CURL_HZ) + 0.25 * dr.x;
    out.wide = 1 + STILL.WIDE * vnoise(K, 11, t * STILL.WIDE_HZ);
    // The molten pool is a horizontal mirror under the flame: the flame's highlight in it sits under the flame's middle.
    out.waxX = 0.5 * tipX;
    return out;
  }
  return { at, key: K };
}

// WR-1866 (owner Dec 2: "the steam of the cup can be more defined"): three thin strands of steam rise from the tea. The old
// steam was two sine wisps that repeated every 60 s (phase / 60) and read as one soft smear. Now each strand's sideways
// position and its density are NOT a function of a phase: the air carries what the tea released, so the offset at height h
// and time t is the value noise of the strand's own channel at the delayed time t - h * RISE_S (a puff leaves the tea, then
// climbs at the plume's speed). The shader gets 8 offsets and 4 densities per strand, already sampled; no time reaches it, so
// nothing wraps and nothing repeats in any play time (value noise over the 53-bit index, T0 keeps the delayed time positive).
// x: sideways offset in pane units at heights j / (N - 1) of the plume; d: density 0..1 at heights j / 3.
export const STEAM = { STRANDS: 3, N: 8, RISE_S: 9, X_HZ: [0.32, 0.23, 0.27], AMP: 0.024, LEAN: 0.016, LEAN_HZ: 0.12,
  D_HZ: [0.21, 0.17, 0.25], T0: 1000, H: 0.19 };   // H: the plume's height on screen, pane units
export function steamAt(key, t) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const x = [], d = [];
  for (let s = 0; s < STEAM.STRANDS; s++) {
    for (let j = 0; j < STEAM.N; j++) {
      const te = STEAM.T0 + t - (j / (STEAM.N - 1)) * STEAM.RISE_S;
      // each strand's own sway, plus the room's slow air current that carries all three the same way (channel 80)
      x.push(STEAM.AMP * vnoise(key, 60 + s, te * STEAM.X_HZ[s]) + STEAM.LEAN * vnoise(key, 80, te * STEAM.LEAN_HZ));
    }
    for (let j = 0; j < 4; j++) {
      const te = STEAM.T0 + t - (j / 3) * STEAM.RISE_S;
      d.push(0.5 + 0.5 * vnoise(key, 70 + s, te * STEAM.D_HZ[s]));
    }
  }
  return { x, d };
}

// WR-1867 (owner Dec 2: "from my perspective we are looking downwards forward from the camera, but the window looks too flat,
// not really sitting inside the wall"): the glass and its frame lie S (a share of the distance to the camera's vanishing point)
// behind the wall plane. A point g in the glass plane is drawn at vp + (g - vp) * (1 - S), vp = (aspect / 2, VPY): the point
// the camera's forward direction runs into (the horizon of a camera pitched down lies above the frame, VPY > 1). So the glass
// opening is drawn shifted towards vp relative to the wall's opening: the sill's top surface shows below the glass (the
// camera is above it), the jamb on the side the camera is NOT on shows (the window is left of the view centre, so its left
// jamb), and the lintel and the right jamb hide the glass behind them. LP: how far the stone sill projects in front of the
// wall (the same share, towards the camera), SILL_T its front face's height, HORN how far it extends past the opening.
export const REVEAL = { S: 0.07, VPY: 1.1, LP: 0.05, SILL_T: 0.016, HORN: 0.02, DEPTH: 0.12 };
// WR-1884: ONE horizon (y = REVEAL.VPY, above the frame) for every horizontal surface: sill, desk and shelf. A unit of depth is drawn
// deskDepthK(y) units up the screen at height y: 1/3 at the desk's middle (y 0.12, the desk's own foreshortening), less the higher it
// sits. Every board is below the horizon, so each shows its TOP face and front edge, never its underside.
export const DEPTH_K0 = 1 / (3 * (REVEAL.VPY - 0.12));
export const deskDepthK = (y) => (REVEAL.VPY - y) * DEPTH_K0;
// WR-1882 (owner Dec 2, Q43): what lies on the desk right of the candle (pane units: x from the candle's, y the desk point on screen;
// a prop's height adds to y). scene.js bakes these in; tools/study_desk_test.mjs checks them. Scale: the candle's 7 cm is 0.063.
export const DESK_PROPS = {
  matchbox: { x: 0.318, y: 0.100, ang: 0.30, hx: 0.023, hy: 0.016, h: 0.015, drawer: { dx: 0.0215, hx: 0.0215, hy: 0.0145, h: 0.0105 } },
  letter: { x: 0.165, y: 0.066, env: { hx: 0.078, hy: 0.046, ang: 0.10, h: 0.0020 }, sheet: { dx: 0.034, dy: 0.008, hx: 0.060, hy: 0.040, ang: -0.08, h: 0.0034 } },
  ink: { x: 0.165, y: 0.205, r: 0.024, h: 0.036 },
  pen: { x0: 0.247, y0: 0.150, x1: 0.375, y1: 0.172, r: 0.005 },
  glasses: { x: 1.000, y: 0.090, rx: 0.025, gap: 0.072 },
};
// The desk's back lip (height) and the shelf under the print: the plank's front-top edge y, width from the right edge, front face height,
// depth D (so its top face is deskDepthK(Y) * D high), the books' spine plane BASE of the way back from the front edge and their depth BD
// (top faces), books (x from the plank's left end, width, height, lean in x per unit of height; the 4th leans on the 3rd).
export const LIP_H = 0.0105;
export const SHELF = { Y: 0.335, W: 0.40, THICK: 0.020, D: 0.16, BASE: 0.30, BD: 0.11, BOOKS: [[0.030, 0.040, 0.120, 0], [0.080, 0.030, 0.104, 0], [0.115, 0.046, 0.130, 0], [0.180, 0.034, 0.093, -0.20]],
  POT: { x: 0.275, h: 0.065 } };
// Where the glass-plane point (x, y) is drawn, and its inverse (scene.js glassP is the inverse).
export function glassDrawn(x, y, aspect) {
  const vx = 0.5 * aspect, vy = REVEAL.VPY;
  return [vx + (x - vx) * (1 - REVEAL.S), vy + (y - vy) * (1 - REVEAL.S)];
}

// Dust motes (QD 2026-10-27 fix 7): three layers of specks in the air between the camera and the wall, seen only where
// the candle lights them. No time reaches the shader: each layer gets a common wander (bounded, +-MOTES.WANDER cells)
// and two small eddy vectors (+-MOTES.EDDY cells) that every mote mixes with its own hashed weights, so the specks drift
// apart instead of moving as one sheet. All of it is value noise of the time, so cell ids stay small and nothing wraps.
// Speeds of a few mm/s, like dust in still room air warmed by a candle.
export const MOTES = { LAYERS: 3, CELL: [0.020, 0.028, 0.040], WANDER: 2.0, WANDER_HZ: 1 / 40, EDDY: 0.32, EDDY_HZ: 1 / 11 };
export function motesAt(key, t) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const out = [];
  for (let l = 0; l < MOTES.LAYERS; l++) {
    const c = 40 + 8 * l, w = t * MOTES.WANDER_HZ * (1 + 0.23 * l), e = t * MOTES.EDDY_HZ * (1 + 0.31 * l);
    out.push({
      wx: MOTES.WANDER * vnoise(key, c, w), wy: MOTES.WANDER * vnoise(key, c + 1, w + 0.5),
      e1x: MOTES.EDDY * vnoise(key, c + 2, e), e1y: MOTES.EDDY * vnoise(key, c + 3, e + 0.5),
      e2x: MOTES.EDDY * vnoise(key, c + 4, e * 1.37 + 0.25), e2y: MOTES.EDDY * vnoise(key, c + 5, e * 1.37 + 0.75),
    });
  }
  return out;
}

// WR-1865 (owner Dec 2: "the 3 books look sideways ... 2D, like inside a bookshelf"): the stack is three boxes lying on the
// desk, seen the way the open book is: the camera a little above the desk, looking forward and down, so a point's screen y is
// its height z plus its depth d divided by BOOK_DEPTH_K (the desk's own foreshortening, scene.js dz = 3 * y). Each box is a
// rotated rectangle on the desk (x across, d away from the viewer, centre cx, cd, half sizes hx, hd, yaw in degrees, positive
// = the right end further away) from height zb to zt, in pane units from the stack's left edge (layout().books.x0) and its
// front edge on the desk (books.y0). Each upper book lies inside the footprint of the one below, so nothing overhangs and no
// book floats (tools/study_look_test.mjs, tools/study_wr1865_pixels_test.mjs). spine: which end of the book carries the spine ('front' = the long edge towards
// the viewer, 'left' = the short end on the left); the other faces show the page block between the boards.
export const BOOK_DEPTH_K = 3;
export const BOOKS = [
  { name: 'green', cx: 0.121, cd: 0.088, hx: 0.113, hd: 0.082, yaw: 3.5, zb: 0.0, zt: 0.030, spine: 'front' },
  { name: 'red', cx: 0.123, cd: 0.088, hx: 0.092, hd: 0.064, yaw: -8.0, zb: 0.030, zt: 0.052, spine: 'front' },
  { name: 'tan', cx: 0.118, cd: 0.088, hx: 0.072, hd: 0.040, yaw: 13.0, zb: 0.052, zt: 0.079, spine: 'left' },
];
// The ray through screen point (x, y) of the camera hits the stack where? x, y in pane units relative to the stack's left
// edge and front-on-desk line (y = height z + d / BOOK_DEPTH_K). Returns the nearest hit { book, face: 'top' | 'front' |
// 'left' | 'right', d, z } or null. This is the same test the shader runs per pixel (scene.js bookHit), kept here so the tests
// read the same geometry; a hit on a side face is the first footprint edge the ray meets, on the top the first point below zt.
export function stackHit(x, y) {
  let best = null;
  BOOKS.forEach((b, k) => {
    const a = b.yaw * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), xr = x - b.cx;
    let lo = -Infinity, hi = Infinity, loFace = 'front';
    // |c*xr + s*dd| <= hx
    if (Math.abs(s) < 1e-6) { if (Math.abs(c * xr) > b.hx) return; }
    else {
      const l1 = (-b.hx - c * xr) / s, h1 = (b.hx - c * xr) / s;
      const l = Math.min(l1, h1), h = Math.max(l1, h1);
      if (l > lo) { lo = l; loFace = s > 0 ? 'left' : 'right'; }
      hi = Math.min(hi, h);
    }
    // |-s*xr + c*dd| <= hd
    const l2 = (s * xr - b.hd) / c, h2 = (s * xr + b.hd) / c;
    if (l2 > lo) { lo = l2; loFace = 'front'; }
    hi = Math.min(hi, h2);
    if (!(lo < hi)) return;
    const dIn = b.cd + lo, dOut = b.cd + hi;
    const dTop = BOOK_DEPTH_K * (y - b.zt), dBot = BOOK_DEPTH_K * (y - b.zb);
    const dHit = Math.max(dIn, dTop);
    if (dHit > Math.min(dOut, dBot)) return;
    if (!best || dHit < best.d) best = { book: k, face: dHit === dIn && dIn >= dTop ? loFace : 'top', d: dHit, z: y - dHit / BOOK_DEPTH_K };
  });
  return best;
}

// Room layout for a canvas of the given aspect, pane units (x in [0, aspect], y up in [0, 1]).
// The arched window stands in the wall behind the desk; the pillar candle stands on the desk in front of its lower right
// part, so the flame is seen against the dark rainy glass; a stack of two books lies to the right.
// A pillar's flame burns just above its rim, so the pillar shades the desk around its own base: the shadow radius on
// the desk is R * Hc / (Hc - H) with Hc the flame centre's height (deskShadowR); the light pool lies beyond it, and the
// translucent wax adds a faint glow inside it. The shader uses the same geometry.
// WR-1893, panes taller than wide: the view's widening and least width and the front row's line on the desk (below y = 0).
// WIDEN leaves desk under the front row for the page's own buttons (Pause all, Fullscreen).
export const TALL = { WIDEN: 1.35, MIN_ASPECT: 0.80, ROW: -0.17 };
// WR-1893: the narrowest view the wide layout fits in (the cup and saucer end at 0.28 * view + 0.989). A squarer pane than this
// shows this view and more desk below it.
export const WIDE_FIT = 1.40;
export function layout(aspect) {
  // WR-1893 (portrait): a tall pane showed neither the cup, the picture nor the book stack the page text names. There the view
  // is widened (never narrower than TALL.MIN_ASPECT pane units) and reaches below the old foot, so the desk comes toward the
  // viewer: the window narrows and moves left, the picture and shelf get the wall right of it, the stack and cup a front row.
  const tall = aspect < 1;
  const va = tall ? Math.max(aspect * TALL.WIDEN, TALL.MIN_ASPECT) : Math.max(aspect, WIDE_FIT);   // the view's width
  const vh = va / aspect;                                                      // and height (square pixels)
  const ww = tall ? 0.32 + 0.2 * (va - TALL.MIN_ASPECT) : Math.min(0.44, 0.62 * va);   // window width
  const r = ww / 2;                                         // arch radius
  // Window centre near the left third on wide screens: the fireplace's opening is centred, and a study framed the same
  // way read as the same picture (QD 2026-10-22, hero correlation 0.5 at 0.36).
  const cx = va * (tall ? 0.225 : 0.28);
  const sill = 0.36, top = 0.94, spring = top - r;
  const desk = 0.27;                                        // back edge of the desk top (wall above)
  const cr = CANDLE.R * SCALE, ch = CANDLE.H * SCALE;
  const candleX = cx + 0.45 * r, base = 0.20;               // base: towards the back of the desk, rim above the sill
  const L = {
    win: { x0: cx - r, x1: cx + r, sill, spring, top, cx, r },
    desk,
    candle: { x: candleX, base, top: base + ch, r: cr },
    flame: { base: base + ch + 0.004, h: FLAME.H * SCALE, w: FLAME.W * SCALE },
    // Books outside the pillar's own shadow on the desk (deskShadowR), so they catch the light.
    deskShadowR: 0,
    // WR-1865: y1 is the top of the highest back corner (BOOKS: 0.079 high plus the depth 0.169 / 3, and a little), no longer
    // the 0.08 of three flat spines; x0..x1 and the front line y0 are as before.
    books: tall ? { x0: va - 0.46, x1: va - 0.22, y0: TALL.ROW, y1: TALL.ROW + 0.140 }
      : { x0: candleX + 0.50, x1: candleX + 0.74, y0: 0.10, y1: 0.240 },
    // A glazed cup of tea beside the books (QD 2026-10-25 fix 1).
    cup: { x: tall ? va - 0.12 : candleX + 0.83, base: tall ? TALL.ROW + 0.040 : 0.12, r: 0.030, h: 0.062 },
    view: { aspect: va, y0: 1 - vh, h: vh },
    // The open book (WR-1552, drawn by the shader). x, y0: centre of its front edge on the desk; hw: half the width over the
    // boards; h: the page block's crest above the board; dd: depth on screen. As large as the desk left of the saucer allows,
    // up to 0.31 (WR-1869: readable poems); on narrow windows it stays on screen and runs on below the saucer.
    tent: ((hw) => ({ x: Math.max(hw + 0.005, candleX - 0.14 - hw), y0: 0.04, hw, h: 0.13 * hw, dd: 0.58 * hw }))(Math.min(0.31, Math.max(0.15, (candleX - 0.14 - 0.04) / 2))),
    // An old drip down the pillar's left face (QD 2026-10-25 fix 2): centre x, length below the rim, half width at the
    // rim, radius of the bead at its foot (about 100 x 24 px on a 4K frame; QD 2026-10-26 fix 4 thickened it from 18 px).
    drip: { x: candleX - 0.55 * cr, len: 0.048, w: 0.0055, bead: 0.0066 },
  };
  // Baked sprites (props/, tools/bake_props.py; QD10 fix 2): box centre x, y and width in pane units. The cup's saucer
  // front edge sits on the cup's base line, the book's front edge on the old book's; tools/contact.py reads the same boxes.
  L.sprites = {
    cup: { x: L.cup.x, y: L.cup.base + 0.021, w: 0.20 },
    // The pillar sprite is 384 px for 2 * cr / 181 pane units a px: its base ellipse centre (row 316) sits on the base line.
    pillar: { x: candleX, y: base + (124 / 384) * (384 * 2 * cr / 181), w: 384 * 2 * cr / 181 },
  };
  L.deskShadowR = deskShadowR(L);
  return L;
}

// Drop simulation options for a window winH pane units tall (sim units: window height = 1). The window is only part of
// the view, so the drops are scaled to keep rain-window's on-screen size (W32: at pane scale they were 1-3 px squares
// and read as snow). The landing rate is 3.5x rain-window's on-screen density: the window is a 475x626 crop of a 1080p
// view, and at 1x it held a median of 6 sliding heads with 60 px+ trails (QD 2026-10-23 fix 6 asks for 10+; 3.5x gives
// 10+ in 95 % of samples, tools/study_trails_test.mjs). QD 2026-10-25 fix 5 asks for fewer, larger drops: 1.6x with
// landing radii 2-9 px (rain-window: 1.1-5.5) halves the beads on the glass (1,614 -> 756 mean) and keeps 10+ trailed
// heads in 97.6 % of samples. px: one 1080p view pixel in pane units.
export function studyRain(winH, px) {
  // WR-1552 (owner Dec 2: "the rain drops are too big"): landing radii 1.1-6.9 px drawn as u^3 (mean 2.8, median 1.9, was
  // 2-9 as u^2, mean 4.3, median 3.2), so most beads are tiny (never below rain-window's 1.1 px floor: smaller specks read as
  // stars), a few are medium and only the rare large ones release and run (tools/study_trails_test.mjs: 10+ trailed heads in >= 90 %).
  // WR-1860 (owner Dec 2: "raindrops flowing down the window are too thick"): a trail is 0.20 of its drop's radius wide (was
  // 0.34: 3-4 px wide at the live tier, now 2 px or less). The number of trails is not cut: a larger release size (crit 4.9
  // instead of 4.6) already drops tools/study_trails_test.mjs to 74.8 % of samples with 10+ trailed heads (gate 90 %, L-0028).
  return { px: px / winH, rate: 2.0 * 150 * winH * winH, dropR: [1.1, 5.8], dropPow: 3, trailW: 0.20 };
}

// Radius (pane units, measured on the desk) of the pillar's shadow around its base, from the flame centre at len = 1.
// drop: how far the burn has lowered the rim and the flame (pane units, meltDrop): both heights fall by it, so the shadow shrinks.
export function deskShadowR(L, drop = 0) {
  const hc = L.flame.base + 0.4 * L.flame.h - L.candle.base - drop;     // flame centre above the desk
  const hr = L.candle.top - L.candle.base - drop;                        // rim above the desk
  return L.candle.r * hc / (hc - hr);
}

// WR-1868 (owner Dec 2: "can we make [the candle] melt slowly?"): the pillar burns down and the flame stays at the wick. The burnt
// length is ONE smooth, strictly increasing function of the time (a JS double): MAX_M * (1 - exp(-t / TAU_S)). It starts at about
// 3 mm an hour (a 7 cm pillar in still air) and slows as the wick sinks into the cup it has made, so a long play never ends the
// candle and never resets: 8.5 mm at 3 h, 15.4 at 6 h, 20.9 at 9 h, 22.5 at 10 h. Nothing in it wraps (no phase, no period).
export const MELT = { MAX_M: 0.044, TAU_S: 14 * 3600 };
export function burnedM(t) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  return MELT.MAX_M * (1 - Math.exp(-t / MELT.TAU_S));
}
// How far the rim and the flame have dropped, in pane units.
export function meltDrop(t) { return burnedM(t) * SCALE; }
// The wax pool in the saucer round the base: 0 at the start, towards 1 as the candle gives up its wax (share of MAX_M).
export function poolAt(t) { return burnedM(t) / MELT.MAX_M; }

// A drip: a slot of SLOT_S seconds holds one with probability P, starting at a hashed time inside the slot (all 53 bits of the
// slot index in the hash, so the start times do not repeat and nothing wraps; random access, ?t0= needs no replay). It runs down
// the pillar's front face for RUN_S (decelerating), then sets (solid 0 -> 1 over SOLID_S). It stays on the pillar as a ridge until
// the rim has burnt down to its foot, or until LIFE_S after its start (it sinks back into the body over the last FADE_S);
// BACK slots of SLOT_S are scanned: (BACK - 1) * SLOT_S >= LIFE_S, or a drip leaves the scan still visible. nx: across the front face (-1 left edge .. +1 right), len: how far it has run (pane units),
// drop: how far the rim had dropped when it started (its top hangs that far below the unburnt rim), w: half width (pane units).
// A set ridge is warmed and sinks back into the body between LIFE_S - FADE_S and LIFE_S after its start (its width goes to 0).
export const DRIPS = { SLOT_S: 900, P: 0.5, RUN_MIN_S: 150, RUN_MAX_S: 420, LEN_MIN_M: 0.012, LEN_MAX_M: 0.026, NX: 0.78,
  W_MIN: 0.0026, W_MAX: 0.0042, SOLID_S: 90, LIFE_S: 3.5 * 3600, FADE_S: 3600, BACK: 15, MAX: 6, PUSH_S: 600 };
export function dripIn(key, s) {
  if (s < 0 || h01(key, 100, s) >= DRIPS.P) return null;
  const r = (ch) => h01(key, ch, s);
  return {
    t0: (s + r(101)) * DRIPS.SLOT_S,
    run: DRIPS.RUN_MIN_S + (DRIPS.RUN_MAX_S - DRIPS.RUN_MIN_S) * r(102),
    lenM: DRIPS.LEN_MIN_M + (DRIPS.LEN_MAX_M - DRIPS.LEN_MIN_M) * r(103),
    nx: DRIPS.NX * (2 * r(104) - 1),
    w: DRIPS.W_MIN + (DRIPS.W_MAX - DRIPS.W_MIN) * r(105),
  };
}
const sstep = (a, b, x) => { const u = Math.min(Math.max((x - a) / (b - a), 0), 1); return u * u * (3 - 2 * u); };
// The shader holds DRIPS.MAX ridges: one with MAX newer drips would vanish in one step, so it sinks over PUSH_S before the MAXth starts.
function pushed(key, s, t) {
  for (let q = s + 1, n = 0; q * DRIPS.SLOT_S <= t + DRIPS.PUSH_S; q++) {
    const d = dripIn(key, q);
    if (d && ++n === DRIPS.MAX) return sstep(d.t0 - DRIPS.PUSH_S, d.t0, t);
  }
  return 0;
}
// The drips on the pillar at time t, newest first (at most DRIPS.MAX): started, and their foot is still above the rim.
export function dripsAt(key, t) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const s1 = Math.floor(t / DRIPS.SLOT_S), burnNow = meltDrop(t), out = [];
  for (let s = s1; s >= 0 && s > s1 - DRIPS.BACK && out.length < DRIPS.MAX; s--) {
    const d = dripIn(key, s);
    if (!d || d.t0 > t) continue;
    const age = t - d.t0, u = Math.min(age / d.run, 1), len = d.lenM * SCALE * (1 - (1 - u) ** 2.2), drop = meltDrop(d.t0);
    if (drop + len < burnNow) continue;               // the rim has burnt down past its foot: it is gone
    const sink = (1 - sstep(DRIPS.LIFE_S - DRIPS.FADE_S, DRIPS.LIFE_S, age)) * (1 - pushed(key, s, t));
    if (sink <= 0) continue;
    out.push({ nx: d.nx, len, drop, w: d.w * sink, solid: sstep(d.run, d.run + DRIPS.SOLID_S, age), age });
  }
  return out;
}

// WR-1869 (owner Dec 2: "a magical pencil write into the book and then pages are moving to the next"; round 2, Q40: "make the pen
// bolder and let it write some beautiful readable poetry ... a variety of a few"). The open book is drawn by the shader
// (scene.js); this is its clock. Time is cut into slots of SLOT_S seconds. In every slot a pen appears above the right page
// (APPEAR_S), writes that slot's poem (poems.json, laid out and timed by hand.js: word by word, line by line, lifting between
// strokes, resting at commas and full stops), lifts away (FADE_S), and after a pause (the reader's time) the right leaf turns over
// the fold onto the left page (TURN, slow, with its free edge trailing). Which poem a slot writes, when the pen starts, how
// fast it goes and the pause and turn times are hashed per slot (all 53 bits of the slot index): the poems come in a shuffled
// order, every poem once per cycle of poems (never the same one twice in a row), no two slots alike. The leaf's front is the
// poem just written; its back is the previous poem (the left page that follows), so the book is continuous across slots and
// the left page always shows an earlier poem, faded. Everything is a function of t: nothing is stored, nothing wraps.
export const STUDY = { SLOT_S: 210, W0: [6, 36], SPEED_J: 0.08, FADE_S: 5, APPEAR_S: 3, HOLD: [12, 40], TURN: [8, 11], FRESH_S: 2.2,
  U0: PAGE.U0, U_SPAN: PAGE.U_SPAN, V_TOP: PAGE.V_TOP, V_BOT: PAGE.V_BOT };
let POEMS = [], HAND = null;
// Install the poems (poems.json's "poems") with the hand.js module that lays them out and times the pen; scene.js after the
// fetch, the tests from the files. Returns the laid-out poems.
export function setPoems(list, hand) {
  HAND = hand;
  POEMS = (list || []).slice(0, ATLAS.COLS * ATLAS.ROWS).map(hand.layoutPoem);
  return POEMS;
}
export const getPoems = () => POEMS;
// The poem written on the right page of slot s (s may be down to -2 * count: the earlier left pages): the poems in a hashed shuffle
// per cycle of count slots, so each appears once per cycle; any two slots up to two apart carry different poems (the left page, the
// right page and the leaf never show the same poem): a cycle's first two poems are swapped for later ones when they equal one of the
// last two of the cycle before (needs five poems or more, so the last two of a cycle are never touched by its own fix).
export function poemOf(key, s) {
  const n = POEMS.length;
  if (!n) return -1;
  const q = s + 2 * n, c = Math.floor(q / n), j = q - c * n;
  const raw = (cy) => Array.from({ length: n }, (_, k) => k).sort((a, b) => h01(key, 130, cy * 16 + a) - h01(key, 130, cy * 16 + b) || a - b);
  const p = raw(c);
  if (c > 0 && n >= 5) {
    const prev = raw(c - 1), swap = (a, b) => { const x = p[a]; p[a] = p[b]; p[b] = x; };
    for (let i = 2; p[0] === prev[n - 1] || p[0] === prev[n - 2]; i++) swap(0, i);
    for (let i = 2; p[1] === prev[n - 1]; i++) swap(1, i);
  }
  return p[j];
}
// The page geometry the shader draws (scene.js: tcb, inset). Kept here so the pencil and the leaf use the same numbers.
export const LEAF = { N: 15, TCB: 0.0065, INSET: 0.035, BEND: 0.55 };
// Page height above the cover board at s (0 fold .. 1 fore-edge), side -1 left / +1 right, v 0..1 front to back (scene.js pageZ).
export function pageZ(s, side, v, pb) {
  const g = (0.22 + 0.78 * sstep(0, 0.42, s) - 0.20 * sstep(0.45, 0.97, s)) * (side < 0 ? 1.06 : 0.92);
  const curl = side > 0 ? 0.32 * sstep(0.80, 1.0, s) * (1 - sstep(0, 0.5, v)) : 0;
  const rip = 0.012 * Math.sin(v * 7 + s * 4) * sstep(0.1, 0.5, s);
  return pb * (g + curl + rip);
}
// The events of slot s (seconds into the slot): the pen starts at w0 and writes poem `poem` at its own pace (the poem's speed in
// poems.json, times a hashed +-SPEED_J), is done at w1, lifts away, and the leaf turns from tt0 to tt1.
function studyIn(key, s) {
  const r = (ch) => h01(key, ch, s), lerp = (a, b, x) => a + (b - a) * x;
  const poem = poemOf(key, s), L = POEMS[poem];
  const sj = 1 + STUDY.SPEED_J * (2 * r(121) - 1), w0 = lerp(STUDY.W0[0], STUDY.W0[1], r(120)), w1 = w0 + L.duration / sj;
  const tt0 = w1 + STUDY.FADE_S + lerp(STUDY.HOLD[0], STUDY.HOLD[1], r(122));
  return { poem, L, sj, w0, w1, tt0, tt1: tt0 + lerp(STUDY.TURN[0], STUDY.TURN[1], r(123)) };
}
// The book and the pencil at time t. reduced: prefers-reduced-motion: no leaf flies; the pages swap under a slow dip (fade 1 -> 0 -> 1).
// Pages are poem indices (poems.json order; -1 none): leftId / rightId the two pages, frontId / backId the turning leaf's faces.
// prog: the right page's clock (line + fraction of that line, what hand.js rasterPoem's G and B compare with; 99 = all written),
// freshSpan: how far behind prog the ink still reads as wet, in the same units. Pen: on 0..1 (appear / fade), a (0..1 along the text
// area), v (page depth), lift (pane units), down (1 drawing, 0.5 resting, 0 hopping). While the leaf flies the right page is the next
// poem, blank (prog 0). The pen position follows the poem's own timeline (hand.js penAtTime).
export function studyAt(key, t, reduced = false) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const s = Math.floor(t / STUDY.SLOT_S), lt = t - s * STUDY.SLOT_S;
  const o = { slot: s, lt, leftId: -1, rightId: -1, frontId: -1, backId: -1, prog: 0, freshSpan: 0, fade: 1, turning: false, e: 0,
    pen: { on: 0, a: 0, v: STUDY.V_TOP, lift: 0.05, down: 0 }, poem: -1 };
  if (!POEMS.length) return o;
  const ev = studyIn(key, s), L = ev.L, id = (k) => poemOf(key, k);
  const tw = (lt - ev.w0) * ev.sj, pn = HAND.penAtTime(L, tw), wk = sstep(ev.w0 - STUDY.APPEAR_S, ev.w0, lt), gone = sstep(ev.w1, ev.w1 + STUDY.FADE_S, lt);
  o.poem = ev.poem; o.leftId = id(s - 2); o.rightId = ev.poem;
  o.prog = lt < ev.w0 ? 0 : lt >= ev.w1 ? 99 : pn.prog;
  o.freshSpan = STUDY.FRESH_S * ev.sj / L.lineSecs;
  o.pen = { on: wk * (1 - gone), a: pn.x / TEX.W, v: PAGE.V_TOP - (PAGE.V_TOP - PAGE.V_BOT) * (pn.y / TEX.H),
    lift: (1 - wk) * 0.04 + gone * 0.05 + pn.hop * 0.011, down: lt < ev.w0 || lt >= ev.w1 ? 0 : pn.down };
  if (lt >= ev.tt1) { o.leftId = id(s - 1); o.rightId = id(s + 1); o.prog = 0; }
  else if (lt >= ev.tt0) {
    const tau = (lt - ev.tt0) / (ev.tt1 - ev.tt0);
    if (reduced) {
      o.fade = (2 * tau - 1) ** 2;
      if (tau >= 0.5) { o.leftId = id(s - 1); o.rightId = id(s + 1); o.prog = 0; }
    } else {
      o.turning = true; o.e = tau * tau * tau * (tau * (6 * tau - 15) + 10);
      o.frontId = ev.poem; o.backId = id(s - 1); o.rightId = id(s + 1); o.prog = 0;
    }
  }
  return o;
}
// The leaf's cross section at eased turn e (0 flat on the right page, 1 flat on the left), hw the page half width, pb the page block
// crest height: 16 points (x from the fold, z above the desk line incl. the board), the leaf as an inextensible sheet whose tangent
// turns from the right page's slope to the left's, with the free edge trailing (LEAF.BEND). e = 0 and e = 1 lie on the pages.
export function leafPoly(e, hw, pb) {
  const N = LEAF.N, lerp = (a, b, x) => a + (b - a) * x, v = 0.5;
  const slope = (side, s) => { const a = Math.max(s - 0.01, 0), b = Math.min(s + 0.01, 1); return (pageZ(b, side, v, pb) - pageZ(a, side, v, pb)) / ((b - a) * hw); };
  const xs = [0], zs = [LEAF.TCB + lerp(pageZ(0, 1, v, pb), pageZ(0, -1, v, pb), e)];
  for (let k = 0; k < N; k++) {
    const s = (k + 0.5) / N, phR = Math.atan(slope(1, s)), phL = Math.PI - Math.atan(slope(-1, s));
    const ph = (1 - e) * phR + e * phL - LEAF.BEND * Math.sin(Math.PI * e) * s;
    const len = hw / N / Math.cos(phR);
    xs.push(xs[k] + len * Math.cos(ph)); zs.push(zs[k] + len * Math.sin(ph));
  }
  const wc = e ** 8 + (1 - e) ** 8, xT = lerp(hw, -hw, e), zT = LEAF.TCB + lerp(pageZ(1, 1, v, pb), pageZ(1, -1, v, pb), e);
  const dx = (xT - xs[N]) * wc, dz = (zT - zs[N]) * wc;
  for (let k = 0; k <= N; k++) { xs[k] += dx * k / N; zs[k] += dz * k / N; }
  return { xs, zs };
}
// Where the pen's tip touches the page (screen pane units), for a studyAt() state and a layout().tent.
export function penPoint(pen, tent) {
  const s = STUDY.U0 + STUDY.U_SPAN * pen.a, v = pen.v;
  return { x: tent.x + tent.hw * s, y: tent.y0 + LEAF.TCB + pageZ(s, 1, v, tent.h) + v * tent.dd };
}
