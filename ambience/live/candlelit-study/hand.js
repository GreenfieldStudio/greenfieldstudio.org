// WR-1869 round 2 (owner Dec 2, Q40: "make the pen bolder and let it write some beautiful readable poetry"): a single-line
// handwriting font, a poem layout and the pen's timeline over it, and the raster of a poem's ink into a small RGBA page. Pure
// (no DOM, no GL, no clock): candle.js reads the timeline, scene.js uploads the raster, tools/study_poem_test.mjs checks both.
//
// GLYPHS: each letter is a list of pen strokes, each stroke a list of points "x,y" in glyph units (x right, y up; the
// baseline is 0, the x-height 1, ascenders and capitals 1.75, descenders -0.75). A point ending in "*" is a corner; the rest are
// joined by a Catmull-Rom spline (converted to cubic Beziers below), so the letters are smooth, slightly slanted pen paths.
// Page raster, per texel: R ink coverage (the stroke's own width, with pressure), G the time the pen laid it within its line
// (0..1), B the line (16 + 32 * index), A ink density. Reading it with a clock P (line + fraction) shows exactly what the pen has written.
export const TEX = { W: 384, H: 232 };            // the text area of a page (a 2 x oversampled 192 x 116 px block at the live tier)
export const PAGE = { U0: 0.09, U_SPAN: 0.82, V_TOP: 0.93, V_BOT: 0.07 };   // where the text area lies on a page (s along, v depth)
export const INK = { WIDTH_PX: 3.4, TEX_PER_PX: 2.0, PRESS: [0.88, 1.15] };   // base stroke width (px at the live tier) and its pressure range

const G = {
  a: [0.85, ['0.78,0.82 0.55,1.0 0.25,0.95 0.08,0.62 0.18,0.18 0.45,0.0 0.72,0.2 0.8,0.5', '0.80,0.98 0.80,0.55 0.80,0.15 0.95,0.02']],
  b: [0.85, ['0.10,1.75 0.10,1.0 0.10,0.1', '0.10,0.55 0.35,0.98 0.70,0.85 0.82,0.45 0.62,0.05 0.35,0.0 0.10,0.25']],
  c: [0.8, ['0.78,0.82 0.55,1.0 0.22,0.92 0.08,0.5 0.22,0.1 0.5,0.0 0.76,0.18']],
  d: [0.9, ['0.74,0.82 0.5,1.0 0.2,0.9 0.08,0.5 0.2,0.1 0.48,0.0 0.76,0.22', '0.80,1.75 0.80,0.9 0.80,0.1 0.95,0.02']],
  e: [0.8, ['0.10,0.5 0.4,0.55 0.78,0.6 0.7,0.9 0.42,1.0 0.15,0.85 0.06,0.5 0.15,0.15 0.42,0.0 0.72,0.12']],
  f: [0.7, ['0.7,1.7 0.5,1.78 0.32,1.62 0.3,1.0 0.3,0.0', '0.05,1.0 0.3,1.0 0.6,1.0']],
  g: [0.9, ['0.76,0.82 0.5,1.0 0.2,0.9 0.08,0.55 0.2,0.15 0.5,0.05 0.76,0.3', '0.8,1.0 0.8,0.1 0.78,-0.5 0.5,-0.78 0.2,-0.65 0.08,-0.45']],
  h: [0.85, ['0.10,1.75 0.10,0.9 0.10,0.0', '0.10,0.6 0.3,0.98 0.58,0.95 0.72,0.6 0.72,0.0']],
  i: [0.3, ['0.15,1.0 0.15,0.0', '0.15,1.38 0.16,1.4']],
  j: [0.5, ['0.35,1.0 0.35,-0.3 0.25,-0.65 0.05,-0.72', '0.35,1.4 0.36,1.42']],
  k: [0.8, ['0.10,1.75 0.10,0.0', '0.7,1.0 0.1,0.45', '0.28,0.62 0.72,0.0']],
  l: [0.4, ['0.15,1.75 0.15,0.25 0.3,0.0']],
  m: [1.25, ['0.10,1.0 0.10,0.0', '0.10,0.55 0.3,0.98 0.55,0.95 0.64,0.5 0.64,0.0', '0.64,0.55 0.85,0.98 1.08,0.95 1.18,0.5 1.18,0.0']],
  n: [0.85, ['0.10,1.0 0.10,0.0', '0.10,0.55 0.3,0.98 0.58,0.95 0.7,0.5 0.7,0.0']],
  o: [0.85, ['0.45,1.0 0.15,0.8 0.08,0.45 0.25,0.08 0.52,0.02 0.78,0.3 0.72,0.75 0.45,1.0']],
  p: [0.9, ['0.10,1.0 0.10,-0.75', '0.10,0.6 0.3,0.98 0.6,0.95 0.8,0.55 0.65,0.1 0.38,0.0 0.10,0.22']],
  q: [0.95, ['0.78,0.82 0.5,1.0 0.2,0.9 0.08,0.5 0.2,0.1 0.5,0.0 0.8,0.25', '0.82,1.0 0.82,-0.75 0.95,-0.7']],
  r: [0.75, ['0.10,1.0 0.10,0.0', '0.10,0.55 0.3,0.92 0.55,0.98 0.72,0.88']],
  s: [0.75, ['0.7,0.88 0.5,1.0 0.22,0.95 0.18,0.72 0.42,0.52 0.68,0.3 0.62,0.06 0.35,0.0 0.1,0.12']],
  t: [0.7, ['0.3,1.45 0.3,0.2 0.45,0.0 0.65,0.1', '0.05,1.0 0.3,1.0 0.6,1.0']],
  u: [0.95, ['0.10,1.0 0.10,0.4 0.28,0.04 0.55,0.0 0.78,0.35', '0.8,1.0 0.8,0.0 0.95,0.02']],
  v: [0.8, ['0.05,1.0 0.4,0.0* 0.75,1.0']],
  w: [1.1, ['0.05,1.0 0.3,0.0* 0.55,0.8 0.8,0.0* 1.05,1.0']],
  x: [0.8, ['0.08,1.0 0.7,0.0', '0.7,1.0 0.08,0.0']],
  y: [0.85, ['0.08,1.0 0.25,0.3 0.43,0.0*', '0.78,1.0 0.6,0.5 0.43,0.0 0.28,-0.45 0.05,-0.72']],
  z: [0.8, ['0.08,1.0* 0.7,1.0* 0.1,0.0* 0.72,0.0']],
  A: [1.1, ['0.05,0.0 0.55,1.75* 1.05,0.0', '0.25,0.6 0.85,0.6']],
  B: [1.0, ['0.10,1.75 0.10,0.0', '0.10,1.75 0.6,1.75 0.8,1.5 0.6,0.95 0.10,0.95', '0.10,0.95 0.7,0.95 0.9,0.5 0.7,0.05 0.10,0.0']],
  C: [1.0, ['0.9,1.45 0.65,1.75 0.3,1.65 0.1,1.0 0.3,0.2 0.65,0.0 0.9,0.25']],
  D: [1.05, ['0.10,1.75 0.10,0.0', '0.10,1.75 0.6,1.7 0.95,1.2 0.9,0.5 0.6,0.05 0.10,0.0']],
  E: [0.9, ['0.85,1.75* 0.10,1.75* 0.10,0.0* 0.85,0.0', '0.10,0.9 0.65,0.9']],
  F: [0.85, ['0.85,1.75* 0.10,1.75* 0.10,0.0', '0.10,0.9 0.65,0.9']],
  G: [1.05, ['0.9,1.45 0.65,1.75 0.3,1.65 0.1,1.0 0.3,0.2 0.65,0.0 0.95,0.3 0.95,0.7 0.6,0.7']],
  H: [1.05, ['0.10,1.75 0.10,0.0', '0.9,1.75 0.9,0.0', '0.10,0.9 0.9,0.9']],
  I: [0.3, ['0.10,1.75 0.10,0.0']],
  J: [0.8, ['0.6,1.75 0.6,0.3 0.45,0.0 0.15,0.05 0.05,0.3']],
  K: [1.0, ['0.10,1.75 0.10,0.0', '0.9,1.75 0.1,0.8', '0.35,1.05 0.9,0.0']],
  L: [0.85, ['0.10,1.75 0.10,0.0* 0.8,0.0']],
  M: [1.25, ['0.10,0.0 0.10,1.75* 0.6,0.5* 1.1,1.75* 1.1,0.0']],
  N: [1.05, ['0.10,0.0 0.10,1.75* 0.9,0.0* 0.9,1.75']],
  O: [1.1, ['0.55,1.75 0.2,1.5 0.08,0.9 0.2,0.25 0.55,0.0 0.9,0.25 1.02,0.9 0.9,1.5 0.55,1.75']],
  P: [0.95, ['0.10,1.75 0.10,0.0', '0.10,1.75 0.65,1.75 0.9,1.45 0.7,0.95 0.10,0.9']],
  Q: [1.1, ['0.55,1.75 0.2,1.5 0.08,0.9 0.2,0.25 0.55,0.0 0.9,0.25 1.02,0.9 0.9,1.5 0.55,1.75', '0.65,0.3 1.0,-0.2']],
  R: [1.0, ['0.10,1.75 0.10,0.0', '0.10,1.75 0.65,1.75 0.9,1.45 0.7,0.95 0.10,0.9', '0.45,0.9 0.95,0.0']],
  S: [0.95, ['0.85,1.5 0.6,1.75 0.25,1.7 0.15,1.35 0.45,1.05 0.8,0.75 0.85,0.3 0.55,0.0 0.25,0.05 0.05,0.3']],
  T: [1.0, ['0.05,1.75 0.95,1.75', '0.5,1.75 0.5,0.0']],
  U: [1.0, ['0.10,1.75 0.10,0.45 0.3,0.05 0.6,0.0 0.85,0.4 0.9,1.75']],
  V: [1.0, ['0.05,1.75 0.5,0.0* 0.95,1.75']],
  W: [1.2, ['0.05,1.75 0.3,0.0* 0.6,1.3 0.9,0.0* 1.15,1.75']],
  X: [0.95, ['0.05,1.75 0.9,0.0', '0.9,1.75 0.05,0.0']],
  Y: [1.0, ['0.05,1.75 0.5,0.85* 0.95,1.75', '0.5,0.85 0.5,0.0']],
  Z: [1.0, ['0.08,1.75* 0.9,1.75* 0.08,0.0* 0.95,0.0']],
  ',': [0.3, ['0.12,0.08 0.1,-0.1 0.0,-0.35']],
  '.': [0.3, ['0.1,0.03 0.11,0.04']],
  '!': [0.3, ['0.1,1.7 0.1,0.45', '0.1,0.03 0.11,0.04']],
  '?': [0.9, ['0.1,1.35 0.2,1.7 0.55,1.75 0.75,1.45 0.55,1.1 0.4,0.8 0.4,0.45', '0.4,0.03 0.41,0.04']],
  "'": [0.25, ['0.12,1.75 0.1,1.4']],
  '-': [0.6, ['0.05,0.55 0.5,0.55']],
  ';': [0.3, ['0.12,0.7 0.13,0.71', '0.12,0.08 0.1,-0.1 0.0,-0.35']],
  ':': [0.3, ['0.12,0.7 0.13,0.71', '0.12,0.03 0.13,0.04']],
};
export const GLYPH_SET = Object.keys(G);
export const FONT = { SLANT: 0.22, GAP: 0.26, SPACE: 0.62, ASC: 1.75, DESC: 0.75, PITCH: 3.0, CHARS_MAX: 16 };

// A glyph's strokes as arrays of {x, y, k} (k: corner). Returns null for a character without a glyph.
export function glyphStrokes(ch) {
  const g = G[ch];
  if (!g) return null;
  return g[1].map((s) => s.trim().split(/\s+/).map((p) => { const k = p.endsWith('*'); const [x, y] = p.replace('*', '').split(',').map(Number); return { x, y, k }; }));
}
export const glyphAdvance = (ch) => (ch === ' ' ? FONT.SPACE : G[ch] ? G[ch][0] + FONT.GAP : null);

// A stroke as cubic Beziers (Catmull-Rom tangents, zero at a corner): [[p0, c1, c2, p1], ...] of {x, y}.
export function strokeBeziers(pts) {
  const n = pts.length, out = [];
  if (n < 2) return out;
  const tan = (i) => {
    if (pts[i].k) return { x: 0, y: 0 };
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)], d = (i === 0 || i === n - 1) ? 1 : 0.5;
    return { x: (b.x - a.x) * d, y: (b.y - a.y) * d };
  };
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i], p1 = pts[i + 1], m0 = tan(i), m1 = tan(i + 1);
    out.push([p0, { x: p0.x + m0.x / 3, y: p0.y + m0.y / 3 }, { x: p1.x - m1.x / 3, y: p1.y - m1.y / 3 }, p1]);
  }
  return out;
}
const bez = (b, t) => {
  const u = 1 - t, a = u * u * u, c = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return { x: a * b[0].x + c * b[1].x + d * b[2].x + e * b[3].x, y: a * b[0].y + c * b[1].y + d * b[2].y + e * b[3].y };
};
// Points along the stroke at about `step` apart, with the arc length at each: { pts: [{x, y}], len: [..] }. The input points are in
// whatever units; `map` turns a glyph point into the output space first.
export function sampleStroke(pts, step, map) {
  const P = pts.map((p) => ({ ...map(p), k: p.k })), bz = strokeBeziers(P), out = [P[0]], len = [0];
  if (!bz.length) return { pts: out, len };
  for (const b of bz) {
    const chord = Math.hypot(b[3].x - b[0].x, b[3].y - b[0].y) + Math.hypot(b[1].x - b[0].x, b[1].y - b[0].y) + Math.hypot(b[3].x - b[2].x, b[3].y - b[2].y);
    const m = Math.max(2, Math.ceil(chord / step));
    for (let j = 1; j <= m; j++) {
      const q = bez(b, j / m), a = out[out.length - 1];
      out.push(q); len.push(len[len.length - 1] + Math.hypot(q.x - a.x, q.y - a.y));
    }
  }
  return { pts: out, len };
}

// A small deterministic hash (a poem's own letter jitter: the same poem always looks the same; the order of the poems in time is candle.js's).
function hz(a, b, c) {
  let h = (Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b) ^ Math.imul(c + 13, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

// Width of a line in glyph units (with the slant's overhang of the last letter).
export function lineWidth(text) {
  let w = 0;
  for (const ch of text) { const a = glyphAdvance(ch); if (a === null) throw new Error(`no glyph for "${ch}"`); w += a; }
  return w - FONT.GAP + FONT.SLANT * FONT.ASC;
}

// Lay out a poem ({ id, lines: [...], speed }) in the page's text area and time the pen over it.
// Returns { unit, lines: [{ text, t0, t1 }], strokes: [{ line, ch, pts, len, t0, t1, u0 }], segs, duration, lineSecs }.
//   unit: texels per glyph unit; stroke.pts in texels (y down); t0/t1 in seconds of the pen's own time (speed 1 = poem.speed).
// segs: the pen's path, in order: { t0, t1, type: 'draw' | 'hop' | 'rest', stroke?, from, to }.
export function layoutPoem(poem) {
  const lines = poem.lines, n = lines.length;
  if (!n) throw new Error('poem without lines');
  const wMax = Math.max(...lines.map(lineWidth));
  const unit = Math.min(TEX.W * 0.97 / wMax, TEX.H * 0.94 / (n * FONT.PITCH), 24);
  const left = (TEX.W - wMax * unit) / 2, top = (TEX.H - n * FONT.PITCH * unit) * 0.38;
  const seed = hashStr(poem.id || lines[0]);
  const strokes = [], lineInfo = [];
  for (let li = 0; li < n; li++) {
    const text = lines[li], base = top + (li * FONT.PITCH + FONT.ASC + 0.15) * unit;
    let x = left, ci = 0;
    for (const ch of text) {
      const adv = glyphAdvance(ch);
      if (adv === null) throw new Error(`no glyph for "${ch}"`);
      const sg = glyphStrokes(ch);
      if (sg) {
        const sc = unit * (0.95 + 0.11 * hz(seed, li, ci * 5 + 1)), rot = (hz(seed, li, ci * 5 + 2) - 0.5) * 0.10,
          dy = (hz(seed, li, ci * 5 + 3) - 0.5) * 0.10 * unit, sl = FONT.SLANT + (hz(seed, li, ci * 5 + 4) - 0.5) * 0.12;
        const cr = Math.cos(rot), sr = Math.sin(rot), wch = G[ch][0];
        const map = (p) => {
          const gx = p.x - wch / 2, gy = p.y - 0.5, hx = gx + sl * p.y, hy = gy;   // shear the letter, then tilt it about its middle
          return { x: x + (wch / 2 + hx * cr - hy * sr) * sc, y: base + dy - (0.5 + hx * sr + hy * cr) * sc };
        };
        for (const s of sg) {
          const sm = sampleStroke(s, 0.6, map);   // the Beziers are made in texel space, so the step is in texels
          strokes.push({ line: li, ch: ci, char: ch, pts: sm.pts, len: sm.len });
        }
      }
      x += adv * unit; ci++;
    }
    lineInfo.push({ text });
  }
  // The pen's timeline. Speeds in texels per second: drawing 55 * speed, a hop 4x faster; rests at spaces, commas and line ends.
  const speed = poem.speed || 1, vd = 55 * speed, segs = [];
  let t = 0, pos = null, prev = null;
  const rest = (sec, why) => { if (sec > 0 && pos) { segs.push({ t0: t, t1: t + sec / speed, type: 'rest', why, from: pos, to: pos }); t += sec / speed; } };
  strokes.forEach((s, i) => {
    const a = s.pts[0], b = s.pts[s.pts.length - 1];
    if (prev) {
      const sameLine = prev.line === s.line;
      if (prev.line !== s.line || prev.ch !== s.ch) {   // a letter is done: its punctuation rests, then the line end or the gap to the next word
        if (/[,;:]/.test(prev.char)) rest(0.45, 'comma');
        if (/[.!?]/.test(prev.char)) rest(0.8, 'stop');
      }
      if (!sameLine) rest(0.25, 'line');
      else if (prev.ch !== s.ch && lines[s.line].slice(prev.ch + 1, s.ch).includes(' ')) rest(0.12, 'space');
      const d = Math.hypot(a.x - pos.x, a.y - pos.y), hd = Math.max(0.06, d / (vd * (sameLine ? 4 : 3)) + (sameLine ? 0 : 0.25));
      segs.push({ t0: t, t1: t + hd, type: 'hop', from: pos, to: a, hop: Math.min(1, d / 40) }); t += hd;
    }
    const total = s.len[s.len.length - 1], dt = Math.max(0.05, total / vd);
    s.t0 = t; s.t1 = t + dt; s.i = i;
    segs.push({ t0: t, t1: t + dt, type: 'draw', stroke: i, from: a, to: b }); t += dt;
    pos = b; prev = s;
  });
  if (prev && /[.!?]/.test(prev.char)) rest(0.8, 'stop');
  rest(0.6, 'end');
  const lines2 = lineInfo.map((l, li) => {
    const ss = strokes.filter((s) => s.line === li);
    return { text: l.text, t0: ss[0].t0, t1: ss[ss.length - 1].t1 };
  });
  return { id: poem.id, unit, lines: lines2, strokes, segs, duration: t, lineSecs: lines2.reduce((a, l) => a + (l.t1 - l.t0), 0) / n, speed };
}

// The pen at poem-time tw (seconds from its first stroke): { x, y (texels), down: 0..1, hop: 0..1 (how high the hop is) , line, frac }.
// prog is the page clock P the shader compares with a texel's line + time fraction.
export function penAtTime(L, tw) {
  const S = L.segs;
  let lo = 0, hi = S.length - 1;
  if (tw <= 0) return { x: S[0].from.x, y: S[0].from.y, down: 0, hop: 0, prog: 0 };
  if (tw >= L.duration) { const e = S[S.length - 1].to; return { x: e.x, y: e.y, down: 0, hop: 0, prog: L.lines.length }; }
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m].t0 <= tw) lo = m; else hi = m - 1; }
  const sg = S[lo], f = (tw - sg.t0) / Math.max(sg.t1 - sg.t0, 1e-9);
  let x, y, down = 0, hop = 0;
  if (sg.type === 'draw') {
    const st = L.strokes[sg.stroke], target = f * st.len[st.len.length - 1];
    let a = 0, b = st.pts.length - 1;
    while (a < b - 1) { const m = (a + b) >> 1; if (st.len[m] <= target) a = m; else b = m; }
    const r = (target - st.len[a]) / Math.max(st.len[b] - st.len[a], 1e-9);
    x = st.pts[a].x + (st.pts[b].x - st.pts[a].x) * r; y = st.pts[a].y + (st.pts[b].y - st.pts[a].y) * r; down = 1;
  } else {
    const e = f * f * (3 - 2 * f);
    x = sg.from.x + (sg.to.x - sg.from.x) * e; y = sg.from.y + (sg.to.y - sg.from.y) * e;
    if (sg.type === 'hop') hop = Math.sin(Math.PI * f) * (sg.hop ?? 0.3);
    else down = 0.5;
  }
  return { x, y, down, hop, prog: progAt(L, tw) };
}
// The page clock: line index + the fraction of that line's time, 0 .. lines. It holds at the end of a line over the carriage hop.
export function progAt(L, tw) {
  let i = -1;
  for (let k = 0; k < L.lines.length; k++) if (L.lines[k].t0 <= tw) i = k;
  if (i < 0) return 0;
  const ln = L.lines[i];
  return i + Math.min(1, Math.max(0, (tw - ln.t0) / Math.max(ln.t1 - ln.t0, 1e-9)));
}

// Raster: the poem's ink into a TEX.W x TEX.H RGBA array (see the header). Strokes are discs of the pen's width at about a texel's step,
// the width following a smooth pressure (light entry, firm middle, a slightly lighter lift-off), the density a touch higher where the
// pressure is.
export function rasterPoem(L) {
  const { W, H } = TEX, data = new Uint8Array(W * H * 4), cov = new Float32Array(W * H), tim = new Float32Array(W * H).fill(-1);
  const base = INK.WIDTH_PX * INK.TEX_PER_PX / 2;   // radius in texels
  const [p0, p1] = INK.PRESS;
  const seed = hashStr(L.id || 'x');
  L.strokes.forEach((s, si) => {
    const total = s.len[s.len.length - 1], li = L.lines[s.line], ph = hz(seed, si, 77) * 6.28;
    const dot = total < 3;
    for (let k = 0; k < s.pts.length; k++) {
      const q = s.pts[k], u = total > 0 ? s.len[k] / total : 0, arc = s.len[k];
      let press = p0 + (p1 - p0) * (0.5 + 0.5 * Math.sin(arc / 38 + ph) * 0.8 + 0.5 * 0.2 * Math.sin(arc / 11 + ph * 2));
      press *= dot ? 1.08 : Math.min(1, 0.78 + 0.22 * Math.min(arc / 7, 1)) * (0.88 + 0.12 * Math.min((total - arc) / 9, 1));
      const r = base * press;
      const tt = s.t0 + u * (s.t1 - s.t0), frac = Math.min(1, Math.max(0, (tt - li.t0) / Math.max(li.t1 - li.t0, 1e-9)));
      const x0 = Math.max(0, Math.floor(q.x - r - 2)), x1 = Math.min(W - 1, Math.ceil(q.x + r + 2));
      const y0 = Math.max(0, Math.floor(q.y - r - 2)), y1 = Math.min(H - 1, Math.ceil(q.y + r + 2));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - q.x, y + 0.5 - q.y), c = Math.min(1, Math.max(0, r - d + 0.5)), o = y * W + x;
        if (d <= r + 1.5 && (tim[o] < 0 || cov[o] < 0.35)) { tim[o] = frac; data[o * 4 + 2] = 16 + 32 * s.line; }
        if (c > cov[o]) { cov[o] = c; data[o * 4 + 3] = Math.round(255 * (0.80 + 0.20 * (press - p0) / (p1 - p0))); }
      }
    }
  });
  for (let o = 0; o < W * H; o++) { data[o * 4] = Math.round(cov[o] * 255); data[o * 4 + 1] = tim[o] < 0 ? 0 : Math.round(tim[o] * 255); }
  return data;
}

// The atlas the shader samples: COLS x ROWS cells of TEX.W x TEX.H, the poem k in cell (k % COLS, floor(k / COLS)); row 0 is the top of the cell.
export const ATLAS = { COLS: 2, ROWS: 4 };
export function buildAtlas(rasters) {
  const w = TEX.W * ATLAS.COLS, h = TEX.H * ATLAS.ROWS, out = new Uint8Array(w * h * 4);
  rasters.forEach((r, k) => {
    if (k >= ATLAS.COLS * ATLAS.ROWS) return;
    const cx = (k % ATLAS.COLS) * TEX.W, cy = Math.floor(k / ATLAS.COLS) * TEX.H;
    for (let y = 0; y < TEX.H; y++) out.set(r.subarray(y * TEX.W * 4, (y + 1) * TEX.W * 4), ((cy + y) * w + cx) * 4);
  });
  return { w, h, data: out };
}
