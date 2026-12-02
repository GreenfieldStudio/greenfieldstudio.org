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
// The candle is a pillar (70 mm): it burns down about 1-2 mm an hour, under a pixel per 20 minutes here, so it is drawn
// at a fixed height (a taper would visibly shorten in a long play).
// Units: metres for the flame, pane units (canvas height = 1, x in [0, aspect], y up) for the layout; SCALE converts.

const TWO32 = 4294967296;

export const SCALE = 1 / 0.6;             // pane units per metre at the candle (the frame is 0.6 m tall there)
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
// Where the glass-plane point (x, y) is drawn, and its inverse (scene.js glassP is the inverse).
export function glassDrawn(x, y, aspect) {
  const vx = 0.5 * aspect, vy = REVEAL.VPY;
  return [vx + (x - vx) * (1 - REVEAL.S), vy + (y - vy) * (1 - REVEAL.S)];
}
export function glassOf(x, y, aspect) {
  const vx = 0.5 * aspect, vy = REVEAL.VPY;
  return [vx + (x - vx) / (1 - REVEAL.S), vy + (y - vy) / (1 - REVEAL.S)];
}
// The visible reveal around a window win (layout().win) on a canvas of this aspect, in pane units: the sill surface's height
// above the glass, and the left and right jamb widths (0 when the jamb faces away from the camera) at mid height.
export function revealSizes(win, aspect) {
  const bottom = glassDrawn(win.cx, win.sill, aspect)[1] - win.sill;
  const left = glassDrawn(win.x0, 0.5 * (win.sill + win.spring), aspect)[0] - win.x0;
  const right = win.x1 - glassDrawn(win.x1, 0.5 * (win.sill + win.spring), aspect)[0];
  return { bottom: Math.max(bottom, 0), left: Math.max(left, 0), right: Math.max(right, 0) };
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
// book floats (tools/study_books_test.mjs). spine: which end of the book carries the spine ('front' = the long edge towards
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
export function layout(aspect) {
  const ww = Math.min(0.44, 0.62 * aspect);                 // window width
  const r = ww / 2;                                         // arch radius
  // Window centre near the left third on wide screens: the fireplace's opening is centred, and a study framed the same
  // way read as the same picture (QD 2026-10-22, hero correlation 0.5 at 0.36).
  const cx = aspect * (aspect < 1 ? 0.5 : 0.28);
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
    books: { x0: candleX + 0.50, x1: candleX + 0.74, y0: 0.10, y1: 0.240 },   // off the right edge on phones
    // In-use things (QD 2026-10-25 fix 1): a glazed cup of tea beside the books, its old ring on the desk in front, and a
    // book left open face down to the candle's left (a tent: ridge x, desk y, half width, ridge height, depth seen on
    // screen). Both stand nearer the viewer than the candle and beyond the warm pool's crest (a prop on the crest has a
    // bright ring on its candle side, tools/contact.py, Oct 26); off the edges on phones, like the books.
    // QD 2026-10-26 fix 6: the open book sat in the bottom left corner (5 % in); its left edge now lies 15 % of a 16:9
    // frame's width in, a little further back on the desk.
    cup: { x: candleX + 0.83, base: 0.12, r: 0.030, h: 0.062 },
    // WR-1552 item 2: the open book is drawn by the shader (no sprite). x, y0: centre of its front edge on the desk; hw: half
    // the width over the two boards; h: the page block's crest height above the board; dd: the book's depth on screen.
    tent: { x: candleX - 0.285, y0: 0.06, hw: 0.15, h: 0.026, dd: 0.075 },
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
export function deskShadowR(L) {
  const hc = L.flame.base + 0.4 * L.flame.h - L.candle.base;     // flame centre above the desk
  const hr = L.candle.top - L.candle.base;                        // rim above the desk
  return L.candle.r * hc / (hc - hr);
}
