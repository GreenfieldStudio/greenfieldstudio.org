// Candlelit Study: a pillar candle on a wooden desk in front of a rainy arched window, at night.
// Three passes per frame: (1) the night exterior seen through the window (sky, conifers, mist, distant rain) into a
// small target in window-local coordinates; (2) the rain drops on the glass from rain-window/drops.js (beads, sliding
// heads, trails), simulated in window-local units, into a height target the size of the window; (3) composite at full
// res: plaster wall and walnut desk lit by the candle (inverse-square falloff, the pillar's own shadow on the desk, wax
// glow), the arched window (deep reveal, wooden frame, mullion and transom, drops refracting the exterior and catching
// the flame), the pillar with a molten pool whose highlight follows the flame, the flame itself and a smooth halo.
// The outside's clocks (sky, tree sway, distant rain) are sums of waves with incommensurate periods (exterior.js, WR-1876).
// The flame comes from candle.js (random access).
import { run } from '../shared/core.js';
import { program, fullscreenTriangle, FULLSCREEN_VS, renderTarget, glCount } from '../shared/gl.js';
import { rng } from '../shared/prng.js';
import { startOffset } from '../shared/clock.js';
import { createRain, FLOATS_PER_INSTANCE, PX } from '../rain-window/drops.js';
import { createCandle, layout, studyRain, SCALE, MOTES, motesAt, BOOKS, BOOK_DEPTH_K, STEAM, steamAt, REVEAL,
  deskShadowR, meltDrop, poolAt, dripsAt, DRIPS, STUDY, LEAF, studyAt, leafPoly, penPoint, setPoems } from './candle.js';
import { ATLAS, rasterPoem, buildAtlas } from './hand.js';
import { exteriorPhases, fallRatios, BOKEH, REFL, bokehLevels, spillLevel, boltAt } from './exterior.js';
import { PLASTER_URL, PLASTER_UNIT, plasterSupported, withPlaster, loadPlaster } from './plaster.js';
import { mountSound } from '../shared/audio.js';
import { mountControls } from '../shared/controls.js';
import { mountMixer } from '../shared/mixer.js';

const FALL_K = fallRatios();
// WR-1874: how the room's soft light follows the flame (the average of the flame's brightness over TAPS seconds back, its
// swing GAIN times larger: a candle's bounce off the walls moves more than the flame's own light on a nearby surface).
const ROOM = { TAPS: [0, 0.075, 0.15, 0.225, 0.3], GAIN: 1.6, MIN: 0.85, MAX: 1.15 };

// Rain on the arched window, a quiet room tone, now and then the candle's soft sputter (sound.js).
const sound = mountSound({ el: document.getElementById('sound'), worklet: 'sound.worklet.js', processor: 'wa-candlelit-study', seed: 'candlelit-study' });
mountControls({ stage: document.getElementById('stage'), sound });
mountMixer({ el: document.getElementById('sound'), sound, key: 'wa-mix-candlelit-study',
  layers: [{ id: 'rain', label: 'Rain' }, { id: 'room', label: 'Room' }] });

window.WAFunnel.mount(document.getElementById('card'), 'candlelit-study', { base: '../../', linksUrl: '../links.json' });

const HIGHP = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;
const NOISE = `float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return s; }
// Gradient noise (about -0.7..0.7): unlike value noise its slope is not zero along the cell lines, so a relief normal
// taken from it shows no lattice (QD 2026-10-28 fix 1: the plaster's 100 % crosshatch).
vec2 grad2(vec2 i) { float a = 6.28318 * hash2(i); return vec2(cos(a), sin(a)); }
float gnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(dot(grad2(i), f), dot(grad2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
             mix(dot(grad2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(grad2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y);
}
`;

// A number as a GLSL float literal.
const gf = (x) => { const s = String(Number(x.toFixed(6))); return /[.e]/.test(s) ? s : s + '.0'; };
// WR-1880: the out-of-focus lights (exterior.js BOKEH) as GLSL: a soft disc with a brighter rim, swelling with uBokI[k].
const BOKEH_GLSL = BOKEH.map((b, k) => `  {
    float d = length(p - vec2(${gf(b.x)} * uAspect, ${gf(b.y)}));
    float disc = 1.0 - smoothstep(${gf(0.80 * b.r)}, ${gf(1.10 * b.r)}, d), q = (d - ${gf(0.95 * b.r)}) / ${gf(0.10 * b.r)}, rim = exp(-q * q);
    col += vec3(${gf(b.col[0])}, ${gf(b.col[1])}, ${gf(b.col[2])}) * ${gf(b.I)} * uBokI[${k}] * (0.70 * disc + 0.30 * rim);
  }`).join('\n');
// Lightning glow strength: window mean luma +4.6 % at a = 1 (limit BOLT.MAX_LUMA; tools/study_window_test.mjs).
const BOLT_GAIN = 0.60;

// (1) Exterior in window-local coordinates: x in [0, uAspect] (window width / height), y up in [0, 1].
const BG_FS = HIGHP + `varying vec2 vUv;
uniform float uAspect;
uniform vec3 uSkyF;            // WR-1876: each wave's phase as a fraction of its cycle (exterior.js)
uniform vec4 uSwayF, uFallF, uFallK;
uniform vec4 uBokI;            // WR-1880: the lights' brightness factors (exterior.js bokehLevels)
uniform vec3 uBolt;            // WR-1880: lightning glow 0-1 and its place (exterior.js boltAt)
const float TAU = 6.2831853;
` + NOISE + `
float conifers(vec2 p, float cell, float base, float hmin, float hmax, float seed, float sway, float soft) {
  float id = floor(p.x / cell), cov = 0.0;
  for (int k = -2; k <= 2; k++) {
    float j = id + float(k);
    float r1 = hash2(vec2(j, seed)), r2 = hash2(vec2(seed + 3.1, j));
    float top = base + mix(hmin, hmax, r2);
    float dy = top - p.y;
    if (dy < 0.0) continue;
    float c = (j + 0.2 + 0.6 * r1) * cell + sway * dy * dy * (0.6 + 0.8 * r1);
    float tiers = 0.78 + 0.22 * fract(dy * (9.0 + 5.0 * r1) / (hmax - hmin + 0.1));
    float rag = 0.85 + 0.3 * noise(vec2(p.y * 70.0, j * 7.3));
    float hw = dy * (0.20 + 0.06 * r2) * tiers * rag + 0.002;
    cov = max(cov, 1.0 - smoothstep(hw - soft, hw + soft, abs(p.x - c)));
  }
  return cov;
}
void main() {
  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  // WR-1876: no exterior cycle repeats within 10 h. The clouds drift on three circles (periods 2143, 3749, 4472 s), the trees
  // sway on four waves and the streaks fall in four classes (exterior.js holds the periods and the closest-return rule).
  vec3 sk = TAU * uSkyF;
  float cA = (cos(sk.x) + 0.6 * cos(sk.y) + 0.4 * cos(sk.z)) * 0.5, sA = (sin(sk.x) + 0.6 * sin(sk.y) + 0.4 * sin(sk.z)) * 0.5;
  vec4 sw = TAU * uSwayF;
  // WR-1552 (owner Dec 2): a night with depth. A moonlit sky behind thin cloud, then four layers of land from far to near,
  // each darker and clearer than the one behind it and each melting into mist at its foot: far hills, far conifers, near
  // hills, near conifers; a few far-off lit windows and out-of-focus lamps; fine rain hanging in the air (two layers).
  vec3 hor = vec3(0.235, 0.265, 0.345), zen = vec3(0.055, 0.072, 0.140);
  vec3 col = mix(hor, zen, pow(smoothstep(0.28, 1.0, p.y), 0.85));
  vec2 mp = vec2(0.64 * uAspect, 0.79);                      // the moon, behind the cloud
  vec2 dm = p - mp;
  float md2 = dot(dm, dm);
  float cl = fbm(vec2(p.x * 1.7 + 0.8 * cA, p.y * 3.4 + 0.8 * sA));
  float cl2 = fbm(vec2(p.x * 4.4 - 0.5 * sA, p.y * 9.0 + 0.5 * cA) + 3.0);
  float cover = smoothstep(0.36, 0.72, 0.65 * cl + 0.35 * cl2);   // 0 clear sky, 1 cloud
  float cloudBand = smoothstep(0.30, 0.55, p.y);
  col = mix(col, vec3(0.20, 0.23, 0.30), 0.55 * cover * cloudBand);
  col += vec3(0.36, 0.43, 0.60) * (0.26 * exp(-md2 * 30.0) + 0.10 * exp(-md2 * 4.5)) * (1.0 - 0.45 * cover);   // halo, cloud-lit
  col += vec3(0.30, 0.34, 0.42) * cover * exp(-md2 * 7.0) * 0.45;                                              // the cloud's moonlit face
  col += vec3(0.80, 0.84, 0.92) * (1.0 - smoothstep(0.012, 0.050, sqrt(md2))) * (1.0 - 0.70 * cover) * 0.40;    // the disc, soft and veiled
  // WR-1880: distant lightning, a soft glow in the cloud (never a flash: boltAt ramps over 0.7 s or more); the land is drawn over it.
  if (uBolt.x > 0.0) {
    vec2 bq = p - vec2(uBolt.y * uAspect, uBolt.z);
    float gl = 0.55 * exp(-dot(bq * vec2(1.0, 1.7), bq * vec2(1.0, 1.7)) * 4.0) + 0.45 * exp(-dot(bq, bq) * 0.6);
    col += vec3(0.40, 0.50, 0.80) * ${gf(BOLT_GAIN)} * uBolt.x * gl * mix(0.35, 1.0, cover) * (0.4 + 0.6 * cloudBand);
  }
  float sway = 0.0028 * sin(sw.x + p.x * 0.7) + 0.0018 * sin(sw.y + p.x * 1.9 + 1.3)
             + 0.0012 * sin(sw.z + p.x * 2.3 + 2.1) + 0.0008 * sin(sw.w + p.x * 3.1 + 0.7);   // four incommensurate waves (WR-1876)
  vec3 haze = vec3(0.23, 0.26, 0.33);
  // Far hills: a long soft ridge, the most hazed layer.
  float r1 = 0.40 + 0.075 * (fbm(vec2(p.x * 2.3, 2.0)) - 0.5) * 2.0 + 0.012 * sin(p.x * 11.0);
  float fog1 = smoothstep(r1, r1 - 0.14, p.y);
  col = mix(col, mix(vec3(0.150, 0.175, 0.235), haze, 0.35 + 0.5 * fog1), 1.0 - smoothstep(r1 - 0.003, r1 + 0.003, p.y));
  // Far conifers on the hills.
  float farRow = conifers(p, 0.04, r1 - 0.12 + 0.02 * fbm(vec2(p.x * 2.0, 1.0)), 0.06, 0.15, 11.0, sway * 0.3, 0.005);
  col = mix(col, mix(vec3(0.120, 0.145, 0.190), haze, 0.30), farRow * 0.9);
  float r2 = 0.255 + 0.055 * (fbm(vec2(p.x * 3.1 + 5.0, 6.0)) - 0.5) * 2.0;   // the near hills' ridge
  // Far windows and lamps down in that valley: a few pin-pricks of warm light, soft because they are far and out of focus.
  float lampCell = floor(p.x * 13.0);
  float lh = hash2(vec2(lampCell, 71.0));
  float lx = (lampCell + 0.25 + 0.5 * hash2(vec2(lampCell, 3.7))) / 13.0;
  vec2 lp = vec2(lx, 0.255 + 0.055 * (fbm(vec2(lx * 3.1 + 5.0, 6.0)) - 0.5) * 2.0 + 0.012 + 0.07 * hash2(vec2(lampCell, 8.3)));
  vec2 ld = (p - lp) * vec2(1.0, 1.4);
  col += vec3(1.0, 0.66, 0.30) * step(0.70, lh) * (0.85 * exp(-dot(ld, ld) * 9000.0) + 0.16 * exp(-dot(ld, ld) * 700.0));
  // Near hills, clearer and darker, with a mist bank between them and the far layer.
  float fog2 = smoothstep(r2, r2 - 0.12, p.y);
  col = mix(col, haze * 0.95, 0.34 * exp(-pow((p.y - r2 + 0.03) / 0.045, 2.0)) * (0.7 + 0.5 * fbm(vec2(p.x * 3.0 + 0.4 * sA, 2.0))));
  col = mix(col, mix(vec3(0.100, 0.125, 0.165), haze, 0.12 + 0.35 * fog2), 1.0 - smoothstep(r2 - 0.003, r2 + 0.003, p.y));
  // Near conifers: the darkest layer, in front.
  float midRow = conifers(p, 0.08, 0.12 + 0.03 * fbm(vec2(p.x * 1.3, 4.0)), 0.16, 0.34, 23.0, sway * 0.6, 0.006);
  col = mix(col, vec3(0.085, 0.108, 0.130), midRow);
  col = mix(col, vec3(0.21, 0.24, 0.29), 0.40 * exp(-p.y * 5.0) * (0.8 + 0.4 * fbm(vec2(p.x * 3.0 + 0.4 * sA, p.y * 8.0))));
  // WR-1880: out-of-focus lamps and lit windows, the brightest things outside (the drops refract them).
${BOKEH_GLSL}
  // Rain in the air: two layers of faint streaks (finer and further back, coarser and nearer), slightly slanted by the wind;
  // whole cycles per 60 s so the wrap is seamless.
  for (int k = 0; k < 2; k++) {
    float dens = k == 0 ? 220.0 : 120.0;
    float px = p.x + 0.06 * p.y * (k == 0 ? 1.0 : 1.4);
    float cellX = floor(px * dens);
    float rnd = hash2(vec2(cellX, 5.0 + 9.0 * float(k)));
    float speed = 4.0 + floor(rnd * 4.0) + 2.0 * float(k);
    // WR-1876: the columns fall in four classes, each with its own lap time (uFallK = lap time / 60 s); the laps per cycle are
    // rounded to whole numbers so every class wraps seamlessly, and the speed stays within a few percent of the old one.
    float cc = floor(hash2(vec2(cellX, 31.0 + 7.0 * float(k))) * 4.0);
    float fcyc = cc < 0.5 ? uFallF.x : cc < 1.5 ? uFallF.y : cc < 2.5 ? uFallF.z : uFallF.w;
    float fk = cc < 0.5 ? uFallK.x : cc < 1.5 ? uFallK.y : cc < 2.5 ? uFallK.z : uFallK.w;
    float yy = fract(p.y * 3.0 + fcyc * floor(speed * 3.0 * fk + 0.5) + rnd);
    float streak = smoothstep(0.0, 0.02, yy) * (1.0 - smoothstep(0.03, 0.09 + 0.04 * float(k), yy)) * (1.0 - smoothstep(0.1, 0.35, abs(fract(px * dens) - 0.5)));
    col += (k == 0 ? vec3(0.036, 0.040, 0.046) : vec3(0.050, 0.054, 0.062)) * streak * step(k == 0 ? 0.55 : 0.72, rnd);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

// (2) Drop heights: the rain-window drop pass unchanged (positions in window-local units, y down).
const DROP_VS = `attribute vec2 aPos; attribute vec4 aAxis; attribute vec4 aShape; attribute vec4 aParam;
uniform float uAspect; varying vec2 vLocal; varying vec4 vParam;
void main() {
  vec2 d = aAxis.zw - aAxis.xy; float len = length(d);
  vec2 u = len > 1e-7 ? d / len : vec2(0.0, 1.0), n = vec2(-u.y, u.x);
  vec2 p = mix(aAxis.xy - u * aShape.y, aAxis.zw + u * aShape.y, aPos.y) + n * (aShape.x * aPos.x);
  vLocal = vec2(aPos.x, mix(aShape.z, aShape.w, aPos.y)); vParam = aParam;
  gl_Position = vec4(p.x / uAspect * 2.0 - 1.0, 1.0 - 2.0 * p.y, 0.0, 1.0);
}`;
const DROP_FS = HIGHP + `varying vec2 vLocal; varying vec4 vParam;
float hash(float n) { return fract(sin(n) * 43758.5453); }
float vnoise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }
void main() {
  float kind = vParam.x, amp = vParam.y, h = 0.0, wet = 0.0, head = 0.0;
  if (kind < 1.5) {
    vec2 q = vLocal;
    if (kind > 0.5) { q.y /= 1.25; q.x /= 1.0 - 0.28 * clamp(-q.y, 0.0, 1.0); }
    float r2 = dot(q, q);
    if (r2 >= 1.0) discard;
    h = amp * sqrt(1.0 - r2);
    if (kind > 0.5) head = 1.0;
  } else {
    float s = vLocal.y, age = vParam.z, seed = vParam.w;
    float n = 0.6 * vnoise(s * 0.11 + seed) + 0.4 * vnoise(s * 0.37 + seed * 1.7);
    float keep = smoothstep(age * 1.1 - 0.05, age * 1.1 + 0.12, n);
    float w = 0.75 + 0.25 * sin(s * 0.5 + seed);
    float c = 1.0 - vLocal.x * vLocal.x / (w * w);
    if (c <= 0.0 || keep <= 0.0) discard;
    h = amp * sqrt(c) * keep; wet = keep;
  }
  gl_FragColor = vec4(h, wet, head, 1.0);
}`;

// WR-1865: the book stack's boxes (candle.js BOOKS) as GLSL constants, so the picture and the tests read the same numbers.
const BK_GLSL = BOOKS.map((b, k) => {
  const a = b.yaw * Math.PI / 180;
  return `  if (k == ${k}) return Bk(vec2(${gf(b.cx)}, ${gf(b.cd)}), vec2(${gf(b.hx)}, ${gf(b.hd)}), vec2(${gf(Math.cos(a))}, ${gf(Math.sin(a))}), ${gf(b.zb)}, ${gf(b.zt)}, ${b.spine === 'left' ? '3.0' : '0.0'});`;
}).join('\n');
// The stack's depth on the desk (the lowest book's far edge) and its height, for the desk's shadow and shade.
const BK_DEP = Math.max(...BOOKS.map((b) => b.cd + b.hd * Math.cos(b.yaw * Math.PI / 180) + b.hx * Math.abs(Math.sin(b.yaw * Math.PI / 180))));
const BK_TOP = Math.max(...BOOKS.map((b) => b.zt));
const STEAM_H = STEAM.H;
const WAX_TRANS = 0.0032;   // WR-1873: strength of the flame's light carried through the pillar's wax (see the pillar sprite block)

// (3) Composite. p in pane units: x in [0, uAspect], y up in [0, 1].
const COMP_FS = HIGHP + `varying vec2 vUv;
uniform sampler2D uBg, uH;
uniform vec2 uHTexel;          // one texel of the drop target, in window uv
uniform float uAspect, uWinAspect, uSpring, uDesk, uShadowR, uGrain;
uniform float uRoom;           // WR-1874: the room's soft light, 1 +- a few percent, following the flame (smoothed, 0.3-3 Hz)
uniform float uSpill;          // WR-1881: the cool window spill, about 1 (exterior.js spillLevel); 0 with ?spill=0
uniform float uPx;             // one canvas pixel in pane units (edge coverage)
uniform vec4 uWin;            // window opening x0, sill, x1, top
uniform vec4 uCandle;          // pillar centre x, base y, rim y, radius
uniform vec4 uFlame;           // flame base y, height (len applied), half width, flame centre y
uniform vec4 uFl;              // tip x offset (pane units), len, brightness, wax highlight x offset
uniform vec2 uFl2;             // WR-1860: the flame body's sideways bow at mid height (pane units), its width factor about 1
uniform vec4 uBooks;           // book stack x0, y0, x1, y1
uniform vec4 uCup;             // cup centre x, base y, radius, height
uniform vec4 uTent;            // open book face down: ridge x, desk y, half width, ridge height
uniform float uTentD;          // its depth as seen on screen
uniform vec4 uStX[6];          // WR-1866: the steam strands' sideways offsets at 8 heights each (two vec4 a strand), pane units (candle.js steamAt)
uniform vec4 uStD[3];          // and their densities at 4 heights each
uniform sampler2D uCupC, uCupN;   // baked props (tools/bake_props.py): colour+alpha, camera-space normal
uniform float uSprites;        // 1 once the four sprites have loaded; the drawn cup stands in until then (the open book is drawn)
uniform vec4 uCupS, uPillarS;    // sprite centre x, y, box width (pane units), unused
uniform sampler2D uPillarC, uPillarN;    // the baked pillar candle (QD 2026-11-03 fix 1)
uniform vec4 uDrip;            // wax drip: centre x, length below the rim, half width, foot bead radius
uniform vec4 uMelt;            // WR-1868: how far the burn has lowered the rim (pane units), the wax pool's growth 0..1 (the rim uCandle.z and the flame are already lowered)
uniform vec4 uDr[6];           // WR-1868: new drips: x across the front face (-1..1), length run, rim drop at their start, half width (candle.js dripsAt)
uniform float uDrS[6];         // and how far each has set (0 liquid .. 1 solid)
#ifdef POEM_MAP
uniform sampler2D uPoem;       // WR-1869: the poems' ink atlas (hand.js buildAtlas): R coverage, G time in its line, B line, A density
#endif
uniform vec4 uPage;            // WR-1869: left page poem, right page poem (cells of the atlas, -1 none), the right page's clock (line + fraction; 99 all written), how far behind it ink is still wet
uniform vec4 uPage2;           // unused, marks fade (reduced motion), the turning leaf's front poem, its back poem
uniform vec4 uLeafT;           // leaf on 0/1, eased turn e 0..1
uniform vec4 uLx[4], uLz[4];   // the turning leaf's cross section: 16 points, x from the fold and z above the desk line (candle.js leafPoly)
uniform vec4 uPen;             // the pen's nib on the page (x, y), its presence 0..1, its lift above the page
uniform vec4 uPen2;            // pen: 1 drawing / 0.5 resting / 0 hopping, the pen's lean (radians from vertical), 0, 0
uniform vec3 uMoteCell;        // dust mote cell size per layer, pane units (candle.js MOTES)
uniform vec4 uMoteW[3];        // per layer: common wander x, y (cells), unused, unused
uniform vec4 uMoteE[3];        // per layer: eddy 1 x, y, eddy 2 x, y (cells)
` + NOISE + `
const vec3 FIRE = vec3(1.0, 0.62, 0.30);      // candle light, about 1,900 K
// WR-1878 (owner Dec 2: "doesn't look realistic enough"; audit: wall rings 84 / 57 / 40 / 33 then 39 at 1100-1400 px, 10 % of the
// frame under luma 20): the ambient is the moonlight through the window and nothing else, so it is 0.72x of the Dec 1 value and
// bluer; the candle's pool carries the picture (the frame's mean luma stays 30-55 through it, not through a fill).
const vec3 AMB = vec3(0.115, 0.130, 0.195);   // cool night ambient (blue floor, L-0017)
// WR-1881: the glass is a dim blue-grey light, about 1/8 of the flame's warm light where it lands (sill, jamb, desk's left half, candle's
// window-side rim); each place has its strength, uSpill flickers all on their own clock (tools/study_window_test.mjs: sill 8-20 %, hue).
const vec3 SPILL_COL = vec3(0.50, 0.63, 0.90);
const float SPILL_REVEAL = 0.20, SPILL_SILL = 0.34, SPILL_DESK = 0.36, SPILL_RIM = 0.45, SPILL_SHEEN = 0.045;
// Half the albedo is neutralised first, else cool light on cream or brown comes out grey (wet stone, varnish and wax mirror the pane).
vec3 spillLit(vec3 alb, float e) { return SPILL_COL * (e * (0.5 * alb + vec3(0.5 * (alb.r + alb.g + alb.b) / 3.0))); }
// The flame mirrored in the glass: drawn toward the vanishing point by REFL_K; REFL_R is the share of its light the pane gives back.
const float REFL_K = ${gf(REFL.K)}, REFL_R = ${gf(REFL.R)};   // exterior.js REFL
const float LENS_GAIN = 1.7;   // WR-1880: a drop's image against the exterior it shows (was 1.2)
vec3 blurBg(vec2 uv, float r) {
  vec2 d = vec2(r / uWinAspect, r);
  vec3 s = texture2D(uBg, uv).rgb * 0.2;
  s += texture2D(uBg, uv + d * vec2(1.0, 0.3)).rgb * 0.16 + texture2D(uBg, uv - d * vec2(1.0, 0.3)).rgb * 0.16;
  s += texture2D(uBg, uv + d * vec2(-0.3, 1.0)).rgb * 0.16 + texture2D(uBg, uv - d * vec2(-0.3, 1.0)).rgb * 0.16;
  s += texture2D(uBg, uv + d * vec2(0.7, -0.7)).rgb * 0.08 + texture2D(uBg, uv - d * vec2(0.7, -0.7)).rgb * 0.08;
  return s;
}
float H(vec2 uv) { return texture2D(uH, uv).r; }
// WR-1866: a value taken along 8 (or 4) samples packed in vec4s, g in [0, 7] ([0, 3]): a smooth blend between neighbours.
float hat4(vec4 v, float g) {
  float fi = floor(g), f = g - fi;
  g = fi + f * f * (3.0 - 2.0 * f);
  return dot(v, max(1.0 - abs(vec4(0.0, 1.0, 2.0, 3.0) - g), 0.0));
}
float hat8(vec4 a, vec4 b, float g) {
  float fi = floor(g), f = g - fi;
  g = fi + f * f * (3.0 - 2.0 * f);
  return dot(a, max(1.0 - abs(vec4(0.0, 1.0, 2.0, 3.0) - g), 0.0)) + dot(b, max(1.0 - abs(vec4(4.0, 5.0, 6.0, 7.0) - g), 0.0));
}
// Signed distance to the arched opening (negative inside): a rectangle from the sill to the spring line, a half circle above.
float archSD(vec2 p) {
  float cx = 0.5 * (uWin.x + uWin.z), r = 0.5 * (uWin.z - uWin.x);
  float d = max(abs(p.x - cx) - r, uWin.y - p.y);
  if (p.y > uSpring) d = max(d, length(p - vec2(cx, uSpring)) - r);
  return d;
}
float boxSD(vec2 q, vec2 b) { vec2 d = abs(q) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
vec2 flameC() { return vec2(uCandle.x + 0.5 * uFl.x, uFlame.w); }
// Dust motes in the air (QD 2026-10-27 fix 7), seen only where the candle lights them (soft inverse square, nothing
// beyond 0.4 pane units). Per layer (far to near) a jittered grid with a speck in 45 % of the cells, each moved by the layer's
// wander plus its own mix of the two eddies (candle.js motesAt); the near layer is larger, softer and fainter (out of
// focus). Sizes in 1080p pixels: 0.6 / 0.9 / 1.5.
vec3 motes(vec2 p, vec2 fc) {
  vec2 d = p - fc;
  float r2 = dot(d, d);
  if (r2 > 0.16) return vec3(0.0);
  float sum = 0.0;
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float cell = l == 0 ? uMoteCell.x : (l == 1 ? uMoteCell.y : uMoteCell.z);
    vec4 e = uMoteE[l];
    vec2 u = p / cell - uMoteW[l].xy;
    vec2 id = floor(u);
    float rad = max((l == 0 ? 0.6 : (l == 1 ? 0.9 : 1.5)) / 1080.0, 0.7 * uPx);
    float peak = l == 0 ? 1.0 : (l == 1 ? 0.8 : 0.45);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 c = id + vec2(float(i), float(j));
        if (hash2(c + vec2(17.0 * fl + 3.1, 0.7)) > 0.45) continue;
        vec2 a = vec2(hash2(c + vec2(5.3, fl)), hash2(c + vec2(fl, 9.7))) * 2.0 - 1.0;
        vec2 m = c + 0.5 + 0.6 * (vec2(hash2(c + 1.7 + fl), hash2(c + 8.3 - fl)) - 0.5) + a.x * e.xy + a.y * e.zw;
        float dm = length(u - m) * cell / rad;
        sum += peak * (0.4 + 0.6 * hash2(c + 4.4 + fl)) * exp(-dm * dm);
      }
    }
  }
  return FIRE * uFl.z * 0.14 * (0.02 / (r2 + 0.02)) * smoothstep(0.16, 0.09, r2) * sum;   // WA19: 0.10 * 0.004 / (r2 + 0.004) read +5 grey, unseen
}
// Candle light arriving at a wall point (the wall stands a little behind the candle: depth term 0.04), plus a broad
// warm fill (light bounced off the desk and the near wall). Away from the candle the wall falls to a cool night grade:
// bluer and darker towards the ceiling and the far corners (QD 2026-10-22 fix 1: the study's own mood).
const vec3 FILL = vec3(1.0, 0.55, 0.24);
// WR-1878: the wall's own night light, the flat floor under the candle's falloff: it was 0.28 / 0.225 / 0.205 (33 luma everywhere,
// so the far wall never fell below the middle one); now a deep blue-brown of about a third the strength.
const vec3 NIGHT = vec3(0.098, 0.104, 0.137);
const float WALL_FIRE = 0.092;     // WR-1878: the flame's direct light on the wall, K in K / (r2 + 0.04) (was 0.045): 1 / d^2 with the flame 0.2 in front
const float WALL_FILL = 0.17;      // and the warm bounce, narrower (was 0.30 over exp(-r2 / 0.22)): it is the pool's skirt, not a second ambient
const float WALL_FILL_R = 0.14;
const float RELIEF = 0.0065;   // height units to wall slope
// WR-1860 (owner Dec 2: "wall texture looks too rough"): at the live tier (render scale 0.6-0.85) the Dec 1 relief read as
// coarse crumbs with dark pits. The map's relief, the trowel and the fine read's relief and tone are all lower, so the
// wall reads as a calm, fine plaster; the photographic look (same map, same tiles) stays.
const float PHOTO_RELIEF = 0.045;  // the photographic map's normal x, y to wall slope (WR-1552; 0.07 before WR-1860)
const float PHOTO_TONE = 0.06;     // the map's tone detail to albedo, before the distance gain below (0.09 before WR-1860)
const float PHOTO_MOTTLE = 0.07;   // the large read's tone to albedo: kept faint, at 0.48 its blotches read as damp or mould
const float MAP_TROWEL = 0.50;     // (0.70 before WR-1860)with the map, the procedural trowel relief (plasterH) is softened to this share
const float WALL_SOFT = 0.8;       // WR-1879: mip bias of every read of the plaster map
const float FINE_TILE = 0.30;     // the fine grain read's tile in frame heights: about 1.3 px per map texel, 2160 lines
const float FINE_BIAS = 3.5;       // it keeps only what is finer than this many mip levels, so no blotches of its own
const float FINE_GRAIN = 0.50;  // THE grain knob (owner Dec 2: "less grain"): the share of the fine read's strength, relief and tone together, kept on the far-right wall; 1.0 = the Dec 1 look, 0 = none
const float FINE_SLANT = 0.50;  // the share of the fine read's lit relief (directional, reads as slanting strokes) kept on the far-right wall, on top of FINE_GRAIN; the tone grain has no direction
const vec2 FINE_FADE = vec2(1.00, 1.40);   // wall x (frame heights) over which the grain changes from the Dec 1 level to FINE_GRAIN: the far-right wall has std to spare (tiles 9-18), the tiles by the candle and left of it sit at 6.5-8 against the gate of 6
const float FINE_RELIEF = 0.47;    // its normal x, y to wall slope, lit by the candle (more read as combed streaks; 0.65 before WR-1860)
const float FINE_TONE = 1.30;      // its tone detail to albedo (1.65 before WR-1860; at 1.10 the dimmest wall tile measured std 6.05, gate 6)
const float FINE_UPPER = 0.45;     // extra grain on the dim upper wall, where the candle barely reaches
const float FINE_MAX = 1.20;       // the most any part of the wall gets
const float FINE_LEFT = 0.65;      // the share left of the window, which stays calm
vec3 wallLight(vec2 p) {
  vec2 d = p - flameC();
  float r2 = dot(d, d);
  float grade = (1.0 - 0.30 * smoothstep(0.5, 1.0, p.y)) * (1.0 - 0.30 * smoothstep(0.4, 1.2, abs(d.x)));   // WR-1878: the ceiling and the far corners fall away (was 0.18 / 0.15)
  return NIGHT * grade * uRoom + FIRE * uFl.z * WALL_FIRE / (r2 + 0.04) + FILL * uFl.z * WALL_FILL * exp(-r2 / WALL_FILL_R);
}
// Trowelled lime plaster as relief, not as albedo (QD 2026-10-24 fix 1: fbm albedo read as smoke). Height: overlapping
// a broad undulation, two layers of trowel swipes (soft-edged plateaus from thresholded noise, stretched and gently
// curved) and fine sand. Crisper swipe edges pass the texture gate but read as rock with cracks (STATUS.md, Oct 24).
float plasterH(vec2 p) {   // QD10-1 rewrite: low-relief lime plaster, wide soft trowel sweeps, no thresholded plateaus
  vec2 q = p + 0.06 * vec2(noise(p * 2.3 + 4.0), noise(p * 2.3 + 9.0));
  vec2 a = mat2(0.94, 0.34, -0.34, 0.94) * q;
  vec2 b = mat2(0.87, -0.50, 0.50, 0.87) * q;
  return 0.40 * noise(q * vec2(2.0, 3.5) + 1.3)
       + 0.30 * (0.5 + gnoise(a * vec2(2.5, 6.0)))
       + 0.18 * (0.5 + gnoise(b * vec2(4.0, 10.0) + 3.7))
       + 0.14 * (0.5 + gnoise(a * vec2(11.0, 15.0) + 5.1))   // QD12-1: trowel bellies, 80-200 px on a 2160-line frame
       + 0.06 * (0.5 + gnoise(q * 40.0));
}
#ifdef PLASTER_MAP
uniform sampler2D uPlaster;    // CC0 photographic plaster (plaster.js): R, G = surface normal x, y; B = tone detail
uniform float uPlasterOn;      // 1 once the map has loaded; 0 draws the procedural grain as before
#endif
// The map read twice, at two sizes (tile and 1.34 tiles) and angles, blended by slow noise and rescaled to keep its
// contrast, so the tile never shows as a repeat (L-0025). cut 1 subtracts each read's own coarser mip level and leaves
// the fine grain only. Returns (normal x, normal y, tone detail), each about -1..1; zero without the map.
vec3 plasterPhoto(vec2 p, float tile, float cut) {
#ifdef PLASTER_MAP
  mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
  vec2 ua = p / tile, ub = turn * p / (1.34 * tile) + vec2(0.37, 0.71);
  // WR-1879: a mip bias of 0.8 softens the whole wall by about 1.5 px (a far wall is out of focus; the objects are not)
  vec3 a = texture2D(uPlaster, ua, WALL_SOFT).rgb * 2.0 - 1.0;
  vec3 b = texture2D(uPlaster, ub, WALL_SOFT).rgb * 2.0 - 1.0;
  a -= cut * (texture2D(uPlaster, ua, FINE_BIAS).rgb * 2.0 - 1.0);
  b -= cut * (texture2D(uPlaster, ub, FINE_BIAS).rgb * 2.0 - 1.0);
  b.xy = b.xy * turn;                                          // the turned sample's slope, back in wall axes
  float w = smoothstep(0.35, 0.65, noise(p * 3.3 + 17.0));
  return uPlasterOn * mix(a, b, w) / sqrt(w * w + (1.0 - w) * (1.0 - w));
#else
  return vec3(0.0);
#endif
}
// The same photograph read once much larger, tone only: a faint unevenness of the limewash, about 100 px patches at
// 1080p. Zero without the map.
float plasterMottle(vec2 p) {
#ifdef PLASTER_MAP
  return uPlasterOn * (texture2D(uPlaster, p / 2.3 + vec2(0.13, 0.52)).b * 2.0 - 1.0);
#else
  return 0.0;
#endif
}
// The same light as wallLight, seen by a bumped surface: the candle and its fill rake across the wall (the flame stands
// 0.2 in front of it), so relief shows most where the light is low-angle; the night grade is soft room light from the
// window side. cav darkens hollows. Each factor is 1.0 on a flat wall, so the mean picture stays as before.
vec3 wallLightN(vec2 p, vec3 n, float cav) {
  vec2 d = flameC() - p;
  float r2 = dot(d, d);
  float side = smoothstep(0.4, 1.25, -d.x);                // the far side of the room, lit from the window
  // The wall left of the window gets the same soft room light spilling past the opening (QD 2026-10-26 fix 2: the
  // top-left corner read as a dark, busy patch; left-20 std 15.1).
  float sideL = smoothstep(0.25, 0.55, d.x);
  float grade = (1.0 - 0.30 * (1.0 - 0.6 * max(side, sideL)) * smoothstep(0.5, 1.0, p.y)) * (1.0 - 0.30 * smoothstep(0.4, 1.2, abs(d.x)));   // WR-1878: was 0.18 / 0.15
  vec2 dw = vec2(0.5 * (uWin.x + uWin.z), 0.65) - p;
  // Window light travels along the wall, so it arrives lower-angled (rakes the relief more) the further it gets.
  float gz = mix(0.5, 0.26, smoothstep(0.3, 1.0, length(dw)));
  vec3 lc = normalize(vec3(d, 0.2)), lf = normalize(vec3(d, 0.5)), ln = normalize(vec3(0.85 * normalize(dw), gz));
  float rc = max(dot(n, lc), 0.0) / lc.z, rf = max(dot(n, lf), 0.0) / lf.z, rn = max(dot(n, ln), 0.0) / ln.z;
  float lift = 1.0 + 0.30 * side + 0.15 * sideL * smoothstep(0.55, 0.95, p.y);   // window light bounced back off the room (QD 2026-10-24 fix 5; WR-1878: 0.90 / 0.45 made the far wall brighter than the middle one)
  return (NIGHT * grade * lift * rn * uRoom + FIRE * uFl.z * WALL_FIRE / (r2 + 0.04) * rc + FILL * uFl.z * WALL_FILL * exp(-r2 / WALL_FILL_R) * rf) * cav;
}
// One leather-bound book seen from its spine (u along the spine, v across its thickness, both 0-1) under light L: a
// rounded spine, two gilt bands, its own tint, and grain, rubbed gilt and sheen set by its roughness (QD 2026-10-24
// fix 7: the stack read as identical slabs). Smooth leather shows a soft highlight where the spine turns to the flame.
// The spine is rounded between the two boards (QD 2026-10-25 fix 6: flat slabs): lit like a half cylinder from above,
// a dark hinge groove where it meets each board, the boards' edges a shade darker outside the grooves.
vec3 bookSpine(vec2 p, float u, float v, vec3 leather, float rough, float seed, vec3 L) {
  leather *= 0.88 + 0.24 * hash2(vec2(seed, 1.7));
  float grain = noise(p * (220.0 + 160.0 * rough) + seed * 13.0);
  float sv = clamp((v - 0.10) / 0.80, 0.0, 1.0);           // across the rounded part
  float curve = 0.55 + 0.45 * pow(sin(3.14159 * sv), 0.6) + 0.18 * sv;
  float board = (v < 0.07 || v > 0.93) ? 0.80 : curve;
  float groove = 1.0 - 0.55 * exp(-pow((v - 0.085) / 0.018, 2.0)) - 0.55 * exp(-pow((v - 0.915) / 0.018, 2.0));
  leather *= board * groove + (0.04 + 0.10 * rough) * grain;
  float b0 = 0.15 + 0.06 * hash2(vec2(seed, 5.3));
  float gilt = max(step(abs(u - b0), 0.008), step(abs(u - 1.0 + b0), 0.008));
  gilt *= 0.8 * (1.0 - 0.7 * rough * noise(p * 900.0 + seed));
  leather = mix(leather, vec3(0.55, 0.40, 0.16), gilt);
  float sheen = (1.0 - rough) * exp(-pow((v - 0.72) / 0.13, 2.0));
  return leather * L * (v > 0.9 ? 1.25 : 1.0) + FIRE * uFl.z * 0.05 * sheen;   // the top edge catches the light
}
// A book lying the other way round, its fore-edge to the viewer (u along it, v across its thickness): the two boards'
// edges, the page block between them set back under the boards and hollowed (a rounded spine pushes the fore-edge in, so
// its lower half faces up to the light), signatures as faint lines, a grubby band where thumbs open it (QD 2026-10-25 fix 6).
vec3 bookFore(vec2 p, float u, float v, vec3 cloth, float seed, vec3 L) {
  if (v < 0.12 || v > 0.88) {
    cloth *= 0.90 + 0.10 * noise(p * 400.0 + seed * 7.0);
    return cloth * L * (v > 0.88 ? 1.20 : 0.80);         // the top board catches the light
  }
  float s = (v - 0.12) / 0.76;
  float hollow = 0.80 + 0.30 * (1.0 - s);
  hollow *= 1.0 - 0.55 * exp(-(1.0 - s) / 0.10);          // under the top board's overhang
  hollow *= 1.0 - 0.25 * exp(-s / 0.06);                  // and the bottom one's
  float sig = fract(s * 9.0 + 0.4 * noise(vec2(u * 4.0, seed)));
  float lines = (0.90 + 0.10 * noise(vec2(u * 8.0, s * 140.0) + seed)) * (1.0 - 0.18 * exp(-pow((sig - 0.5) / 0.07, 2.0)));
  float thumb = 1.0 - 0.14 * exp(-pow((u - 0.55) / 0.16, 2.0)) * (0.6 + 0.4 * noise(p * 120.0));
  vec3 paper = vec3(0.60, 0.50, 0.34) * (0.92 + 0.16 * hash2(vec2(seed, 2.9)));   // aged, warm under the blue floor
  return paper * hollow * lines * thumb * L;
}
// WR-1552 item 6: the painting on the wall (owner Dec 2: bigger, a proper frame, something beautiful and fitting). A calm,
// warm moonlit landscape drawn here from scratch: a veiled moon over soft cloud, two far ridges in haze, a still lake with the
// moon's path and the ridges mirrored in it, a lone tree on the near bank. pu in -1..1 across the canvas (x right, y up);
// wl is the lake's horizon. Colours are albedo (the wall light multiplies them), the palette of the room: amber and night blue.
vec3 paintAir(vec2 pu, float wl) {
  vec3 sky = mix(vec3(0.86, 0.60, 0.36), vec3(0.15, 0.20, 0.31), smoothstep(wl, 1.0, pu.y) );
  sky = mix(sky, vec3(0.30, 0.34, 0.44), 0.35 * smoothstep(0.1, 0.8, pu.y));
  float cl = fbm(vec2(pu.x * 1.6 + 2.0, pu.y * 7.0 + 1.0)) - 0.5;
  sky += vec3(0.30, 0.26, 0.20) * smoothstep(0.05, 0.30, cl) * smoothstep(-0.1, 0.5, pu.y) * 0.55;   // long moonlit cloud bars
  vec2 md = pu - vec2(0.38, 0.52);
  sky += vec3(0.62, 0.50, 0.30) * exp(-dot(md, md) * 7.0) * 0.55;                                   // the moon's glow
  sky = mix(sky, vec3(1.0, 0.93, 0.76), 1.0 - smoothstep(0.085, 0.100, length(md)));                  // the moon
  float h1 = -0.10 + 0.13 * sin(pu.x * 2.1 + 0.5) + 0.05 * sin(pu.x * 5.3 + 1.0) + 0.02 * sin(pu.x * 13.0);
  float h2 = -0.28 + 0.09 * sin(pu.x * 1.7 + 2.0) + 0.04 * sin(pu.x * 6.1) + 0.015 * sin(pu.x * 17.0 + 2.0);
  sky = mix(sky, vec3(0.34, 0.30, 0.34), smoothstep(0.012, -0.012, pu.y - h1) * 0.95);             // far ridge, in haze
  sky = mix(sky, vec3(0.20, 0.19, 0.22), smoothstep(0.012, -0.012, pu.y - h2));                    // nearer ridge
  sky = mix(sky, vec3(0.62, 0.50, 0.38), 0.45 * exp(-pow((pu.y - h2 + 0.02) / 0.05, 2.0)) * step(h2, pu.y));   // mist at its foot
  return sky;
}
vec3 paintLandscape(vec2 pu, vec2 p) {
  float wl = -0.42;
  vec3 c;
  if (pu.y > wl) {
    c = paintAir(pu, wl);
  } else {
    // the lake: the sky and ridges mirrored, rippled, a little darker; the moon's path breaks into bars
    vec2 rf = vec2(pu.x + 0.012 * sin(pu.y * 60.0 + pu.x * 5.0) * (wl - pu.y + 0.1), 2.0 * wl - pu.y);
    c = paintAir(rf, wl) * vec3(0.62, 0.66, 0.72) + vec3(0.02, 0.03, 0.05);
    float path = exp(-pow((pu.x - 0.38) / (0.025 + 0.07 * (wl - pu.y)), 2.0)) * smoothstep(wl - 0.55, wl - 0.02, pu.y);
    c += vec3(0.80, 0.62, 0.34) * path * (0.55 + 0.45 * sin(pu.y * 90.0 + 2.0 * noise(vec2(pu.x * 20.0, pu.y * 30.0)))) * 0.75;
  }
  // the near bank on the left with its lone tree
  float bank = -0.60 + 0.13 * exp(-pow((pu.x + 0.62) / 0.50, 2.0)) + 0.03 * sin(pu.x * 5.0 + 1.0) - 0.20 * smoothstep(-0.2, 0.9, pu.x);
  float inBank = smoothstep(0.010, -0.010, pu.y - bank);
  c = mix(c, vec3(0.055, 0.060, 0.050) * (0.8 + 0.4 * fbm(pu * 14.0)), inBank);
  vec2 tb = vec2(-0.58, bank + 0.04);                                                                   // the tree's foot
  vec2 tq = pu - tb;
  float trunk = step(abs(tq.x - 0.012 * tq.y), 0.016 - 0.010 * clamp(tq.y / 0.4, 0.0, 1.0)) * step(0.0, tq.y) * step(tq.y, 0.42);
  vec2 cq = tq - vec2(0.0, 0.50);
  float crown = 1.0 - smoothstep(0.0, 0.05, length(cq * vec2(1.0, 1.20)) - 0.20 - 0.09 * (fbm(cq * 9.0 + 3.0) - 0.4)
    + 0.0 * dot(cq, cq));
  crown = max(crown, 1.0 - smoothstep(0.0, 0.05, length((cq - vec2(0.13, -0.08)) * vec2(1.0, 1.3)) - 0.11 - 0.05 * (fbm(cq * 11.0 + 9.0) - 0.4)));
  float tree = max(trunk, crown);
  vec3 tc = vec3(0.045, 0.050, 0.043) + vec3(0.30, 0.24, 0.14) * smoothstep(0.0, 0.18, cq.x) * crown * 0.35;   // the moon lights its right edge
  c = mix(c, tc, tree);
  // oil on canvas: a weave and soft brushwork, a darker edge under the mat
  c *= (0.92 + 0.16 * fbm(p * vec2(60.0, 36.0))) * (0.96 + 0.06 * noise(p * vec2(900.0, 800.0)));
  return c;
}
// WR-1552 item 5 (owner Dec 2: books and cup are hard to see): a soft warm pool of light on the right-hand end of the desk, as
// if the candle's light came back off the plaster and the table: local (a gaussian about 0.2 wide), not a lift of the picture.
vec3 sideFill(vec2 p) {
  vec2 d = (p - vec2(uBooks.x + 0.21, 0.145)) * vec2(1.0, 2.0);
  return FIRE * uFl.z * 0.17 * exp(-dot(d, d) / 0.09);   // WR-1878: 0.12 -> 0.17 so the books and the cup stay readable (owner Dec 2) now the ambient is 0.72x
}
// WR-1552 item 2: the open book's page height above the cover board at distance s from the gutter (0 = fold, 1 = fore-edge),
// side -1 left page block, +1 right; v 0..1 front to back. The block dives to the bound fold, swells to a crest a little
// out from it and settles towards the fore-edge; the left block is thicker (more read), the right front corner curls up.
float pageZ(float s, float side, float v, float pb) {
  float g = 0.22 + 0.78 * smoothstep(0.0, 0.42, s) - 0.20 * smoothstep(0.45, 0.97, s);
  g *= side < 0.0 ? 1.06 : 0.92;
  float curl = side > 0.0 ? 0.32 * smoothstep(0.80, 1.0, s) * (1.0 - smoothstep(0.0, 0.5, v)) : 0.0;
  float rip = 0.012 * sin(v * 7.0 + s * 4.0) * smoothstep(0.1, 0.5, s);
  return pb * (g + curl + rip);
}
// WR-1869 round 2: the poem on a page (side +1 right, -1 left; s 0 fold .. 1 fore-edge; v 0..1 front to back; cell: the poem's cell in
// the atlas, -1 none). The page's text area is a ${gf(STUDY.U_SPAN)} wide block from s ${gf(STUDY.U0)} (the left page runs the other way, towards the fold) and
// from v ${gf(STUDY.V_BOT)} to ${gf(STUDY.V_TOP)}. prog: the right page's clock, line + fraction of the line (candle.js studyAt); a texel is ink once its own
// line + time (B, G of the atlas) is behind it, so exactly what the pen has passed is written. wet: how far behind prog ink is still wet.
// Returns (ink 0..1, sheen of wet ink 0..1, dryness 0 wet .. 1 dry); the colour of the ink is paperShade's.
vec3 pageInk(float side, float s, float v, float cell, float prog, float wet) {
#ifdef POEM_MAP
  float a = side > 0.0 ? (s - ${gf(STUDY.U0)}) / ${gf(STUDY.U_SPAN)} : (${gf(STUDY.U0 + STUDY.U_SPAN)} - s) / ${gf(STUDY.U_SPAN)};
  float tv = (${gf(STUDY.V_TOP)} - v) / ${gf(STUDY.V_TOP - STUDY.V_BOT)};
  if (cell < -0.5 || a < 0.0 || a > 1.0 || tv < 0.0 || tv > 1.0) return vec3(0.0, 0.0, 1.0);
  vec2 q = clamp(vec2(a, tv), vec2(0.0015), vec2(0.9985));
  vec4 t = texture2D(uPoem, (vec2(mod(cell + 0.5, ${gf(ATLAS.COLS)}) - 0.5, floor((cell + 0.5) / ${gf(ATLAS.COLS)})) + q) / vec2(${gf(ATLAS.COLS)}, ${gf(ATLAS.ROWS)}));
  float key = floor(t.b * 255.0 / 32.0) + t.g;
  float rev = 1.0 - smoothstep(prog - 0.0035, prog + 0.0035, key);
  float behind = max(prog - key, 0.0);
  float fresh = exp(-behind / max(wet, 1e-3)) * step(prog, 90.0);
  float ink = t.r * rev * (0.80 + 0.20 * t.a);
  return vec3(ink, ink * fresh, 1.0 - fresh);
#else
  return vec3(0.0, 0.0, 1.0);
#endif
}
// WR-1860 / WR-1869: the lit paper of a page or of the turning leaf, with the marks laid on it (mk: ink, glow), n the visible face's
// normal (x, up, depth), ldn the unit vector to the flame, nearB its inverse-square strength. The leaf and the page use this one
// function, so a leaf that has not lifted yet is the page it lies on.
vec3 paperShade(float bs, float bside, float v, vec3 n, vec3 ldn, float nearB, vec2 p, vec3 mk) {
  float lam = smoothstep(-0.30, 0.95, dot(n, ldn));   // WR-1860: a soft ramp, not a hard clamp: the clamp drew a vertical shade edge on the right page
  // WR-1860 (owner Dec 2: the pages look hatched): 24 hard-edged text rows were 3 px apart at the live tier and
  // beat into a hatch. Now 11 soft rows (about 7 px), faint, with soft word breaks, so the sheet's own shading
  // carries the picture: a curved leaf, brightest where it turns to the flame, falling off into the fold and
  // towards its outer edge and back.
  float row = fract(v * 11.0);
  float lineM = smoothstep(0.22, 0.50, row) * (1.0 - smoothstep(0.50, 0.78, row));
  float word = smoothstep(0.25, 0.60, noise(vec2(bs * 14.0 + bside * 3.0, floor(v * 11.0) * 3.7)));
  float margin = smoothstep(0.12, 0.20, bs) * smoothstep(0.88, 0.80, bs) * smoothstep(0.08, 0.16, v) * smoothstep(0.92, 0.84, v);
  vec3 paper = vec3(0.78, 0.69, 0.52) * (0.95 + 0.06 * noise(p * 300.0)) * (1.0 - 0.07 * lineM * word * margin);
  // WR-1869 round 2: iron-gall ink: black-brown while it is wet, drying to a warm brown (mk.z 0 wet .. 1 dry), soaked into the paper
  paper = mix(paper, mix(vec3(0.012, 0.009, 0.009), vec3(0.17, 0.105, 0.062), mk.z) * (0.9 + 0.2 * noise(p * 600.0)), clamp(mk.x, 0.0, 1.0) * 0.96);
  float gut = 1.0 - 0.60 * exp(-bs / 0.12);                         // the fold's own shade, a wide soft ramp
  gut *= 0.86 + 0.14 * smoothstep(0.0, 0.45, bs);                    // the leaf rises from the fold to its crest
  gut *= 1.0 - 0.20 * smoothstep(0.55, 1.0, bs);                     // and falls away to the outer edge
  gut *= 1.0 - 0.14 * v;                                              // the far part of the sheet lies further from the flame
  gut *= 1.0 - 0.40 * exp(-pow(bs / 0.010, 2.0));                    // the crease
  float rimB = exp(-(1.0 - ${gf(LEAF.INSET)} - v) / 0.04);                        // the back edge, turned to the flame
  return paper * gut * (AMB * 2.2 + FIRE * uFl.z * (nearB * (0.12 + 2.2 * lam) + 0.09))   // WR-1878: the page keeps its Dec 1 brightness under the dimmer ambient (the pen and the poem are read here)
    + FIRE * uFl.z * 0.10 * rimB * lam * nearB * 6.0
    + vec3(1.0, 0.80, 0.50) * mk.y * (0.025 + 0.22 * nearB * lam);   // the wet sheen of the ink just laid: a faint glint of the flame, the ink itself stays the darkest
}
// WR-1865 (owner Dec 2: the three books "look sideways ... 2D, like inside a bookshelf"): the stack is three boxes lying on the desk
// (candle.js BOOKS), seen from a camera a little above it like the open book: screen y = height z + depth d / ${BOOK_DEPTH_K}. Each
// pixel's ray runs in the plane x = const (z falls by 1 for every ${BOOK_DEPTH_K} of depth), meets each box's footprint (a rotated
// rectangle) and its top plane, and the nearest hit wins: the top cover, the long front edge or an end, each with its own
// shading and a contact shade where one book lies on the next. candle.js stackHit is the same test in JS (tools/study_look_test.mjs).
struct Bk { vec2 c; vec2 h; vec2 cs; float zb; float zt; float spine; };   // centre, half sizes, (cos, sin) of the yaw, z range, spine end (0 front, 3 left)
Bk bkGet(int k) {
${BK_GLSL}
  return Bk(vec2(0.0), vec2(0.1), vec2(1.0, 0.1), 0.0, 0.01, 0.0);
}
// The ray of stack-frame screen point (x, y) against book b: depth of the first hit (1000 when none), face 1 top, 2 front long
// edge, 3 right end, 4 left end, and the hit in the book's own axes (q, from its centre).
float bkHit(Bk b, float x, float y, out float face, out vec2 q) {
  float xr = x - b.c.x, c = b.cs.x, s = b.cs.y;
  float lo = -1000.0, hi = 1000.0;
  face = 2.0; q = vec2(0.0);
  float l1 = (-b.h.x - c * xr) / s, h1 = (b.h.x - c * xr) / s;
  float l = min(l1, h1);
  if (l > lo) { lo = l; face = s > 0.0 ? 4.0 : 3.0; }
  hi = min(hi, max(l1, h1));
  float l2 = (s * xr - b.h.y) / c, h2 = (s * xr + b.h.y) / c;
  if (l2 > lo) { lo = l2; face = 2.0; }
  hi = min(hi, h2);
  float dIn = b.c.y + lo, dOut = b.c.y + hi;
  float dTop = ${BOOK_DEPTH_K}.0 * (y - b.zt), dBot = ${BOOK_DEPTH_K}.0 * (y - b.zb);
  float dh = max(dIn, dTop);
  if (!(lo < hi) || dh > min(dOut, dBot)) return 1000.0;
  if (dTop > dIn) face = 1.0;
  float dd = dh - b.c.y;
  q = vec2(c * xr + s * dd, -s * xr + c * dd);
  return dh;
}
float bkSD(Bk b, vec2 xd) {   // distance on the desk (x, depth) to the book's footprint, negative inside
  vec2 r = xd - b.c;
  return boxSD(vec2(b.cs.x * r.x + b.cs.y * r.y, -b.cs.y * r.x + b.cs.x * r.y), b.h);
}
float bkFoot(vec2 xd) {       // the whole stack's footprint
  return min(bkSD(bkGet(0), xd), min(bkSD(bkGet(1), xd), bkSD(bkGet(2), xd)));
}
// The cover of a book seen from above: its cloth or leather, a rubbed lit edge, a tooled gilt border, the hinge groove beside the
// rounded spine and, on the top book, a lettered label. q: the book's own axes from its centre, h: its half sizes, es: distance
// from the spine edge.
vec3 bkCover(vec2 p, vec2 q, vec2 h, float es, vec3 cloth, float rough, float seed, float label) {
  float grain = noise(p * (240.0 + 160.0 * rough) + seed * 13.0);
  vec3 c = cloth * (0.88 + 0.24 * hash2(vec2(seed, 1.7))) * (0.90 + 0.20 * grain);
  float e = min(h.x - abs(q.x), h.y - abs(q.y));
  c *= 1.0 + 0.30 * exp(-e / 0.003);                                          // the rubbed edge catches the light
  float gil = max(step(abs(e - 0.0125), 0.0007), step(abs(e - 0.0158), 0.0003));
  c = mix(c, vec3(0.55, 0.40, 0.16), 0.75 * gil * (1.0 - 0.6 * rough * noise(p * 900.0 + seed)));
  c *= 1.0 - 0.40 * exp(-pow((es - 0.022) / 0.0032, 2.0));                    // the hinge groove
  c *= 0.78 + 0.22 * smoothstep(0.0, 0.020, es);                              // the rounded spine turns away
  if (label > 0.5) {
    vec2 lq = (q - vec2(0.012, 0.0)) / vec2(0.044, 0.021);
    float lin = 1.0 - smoothstep(0.92, 1.0, max(abs(lq.x), abs(lq.y)));
    float lr = max(abs(lq.x), abs(lq.y));
    vec3 lab = vec3(0.50, 0.40, 0.24) * (0.92 + 0.12 * noise(p * 700.0));
    lab = mix(lab, vec3(0.20, 0.13, 0.08), 0.55 * step(0.0, 0.5 - abs(fract(lq.y * 2.2 + 0.5) - 0.5) * 2.0) * step(abs(lq.x), 0.62) * step(abs(lq.y), 0.56));   // two printed lines
    lab = mix(lab, vec3(0.55, 0.40, 0.16), step(abs(lr - 0.90), 0.05));       // the label's gilt rule
    c = mix(c, lab, lin);
  }
  return c;
}
// One pixel of the stack: rgb and coverage 0 or 1.
vec4 bkShade(vec2 p) {
  float x = p.x - uBooks.x, y = p.y - uBooks.y;
  float bd = 1000.0, bface = 0.0;
  vec2 bq = vec2(0.0);
  int bk = 0;
  for (int k = 0; k < 3; k++) {
    float f; vec2 q;
    float d = bkHit(bkGet(k), x, y, f, q);
    if (d < bd) { bd = d; bface = f; bq = q; bk = k; }
  }
  if (bd > 100.0) return vec4(0.0);
  Bk b = bkGet(bk);
  float fk = float(bk);
  float hz = bface < 1.5 ? b.zt : y - bd / ${BOOK_DEPTH_K}.0;                // height of the hit
  float v = clamp((hz - b.zb) / (b.zt - b.zb), 0.0, 1.0);
  vec3 leather = bk == 0 ? vec3(0.10, 0.20, 0.14) : (bk == 1 ? vec3(0.30, 0.09, 0.07) : vec3(0.42, 0.28, 0.14));
  float rough = bk == 0 ? 0.75 : (bk == 1 ? 0.30 : 0.55);
  // The flame stands behind and to the left: the light's direction at the hit, the face's normal (x, height, depth).
  float dC = bd + ${BOOK_DEPTH_K}.0 * (uBooks.y - uCandle.y);
  vec3 Lv = vec3(uCandle.x + 0.5 * uFl.x - p.x, uFlame.w - uCandle.y - hz, -dC);
  float nearB = 0.05 / (dot(Lv, Lv) + 0.02);
  vec3 n3 = bface < 1.5 ? vec3(0.0, 1.0, 0.0) : (bface < 2.5 ? vec3(b.cs.y, 0.0, -b.cs.x) : (bface < 3.5 ? vec3(b.cs.x, 0.0, b.cs.y) : vec3(-b.cs.x, 0.0, -b.cs.y)));
  float lam = max(dot(n3, normalize(Lv)), 0.0);
  vec3 L = AMB * 1.5 + FIRE * uFl.z * (0.16 + nearB * (0.20 + 2.4 * lam)) + 2.2 * sideFill(p);
  vec3 col;
  if (bface < 1.5) {
    float es = b.spine > 2.5 ? bq.x + b.h.x : bq.y + b.h.y;
    col = bkCover(p, bq, b.h, es, leather, rough, fk + 1.0, bk == 2 ? 1.0 : 0.0) * L * 1.30;
    // The book above lies on this cover: a tight contact shade and a soft halo round its foot.
    if (bk < 2) {
      Bk up = bkGet(bk + 1);
      float su = bkSD(up, vec2(x, bd));
      col *= 1.0 - 0.62 * exp(-max(su, 0.0) / 0.0045) - 0.20 * exp(-max(su, 0.0) / 0.020);
    }
  } else {
    bool spineFace = (bface < 2.5 && b.spine < 0.5) || (bface > 3.5 && b.spine > 2.5);
    float u = bface < 2.5 ? (bq.x + b.h.x) / (2.0 * b.h.x) : (bq.y + b.h.y) / (2.0 * b.h.y);
    if (bface > 3.5 && b.spine > 2.5) u = 1.0 - u;
    col = spineFace ? bookSpine(p, u, v, leather, rough, fk + 1.0, L) : bookFore(p, u, v, leather * 1.5 + vec3(0.12, 0.08, 0.04), fk + 1.0, L);
    col *= 0.55 + 0.45 * smoothstep(0.0, bk == 0 ? 0.40 : 0.18, v);               // the foot, shaded by what it lies on
  }
  return vec4(col, 1.0);
}
// WR-1867 (owner Dec 2: the window looks "too flat, not really sitting inside the wall"): the glass and its frame lie behind the
// wall plane (candle.js REVEAL). A glass-plane point g is drawn at vp + (g - vp) * (1 - RV_S), vp the camera's vanishing point
// (the view's centre across, above the frame because the camera looks down); glassP is the inverse.
const float RV_S = ${gf(REVEAL.S)};
const float RV_VPY = ${gf(REVEAL.VPY)};
vec2 glassP(vec2 p) { vec2 vp = vec2(0.5 * uAspect, RV_VPY); return vp + (p - vp) / (1.0 - RV_S); }
// What the pixel p shows inside the wall's opening but outside the glass-plane opening: the reveal, the tunnel's own surface
// (the sill's top, the left jamb, the arch). The ray through p meets the opening's edge at some depth lam (found by bisection:
// the edge is archSD = 0 of the point vp + (p - vp) / (1 - lam)); its normal is the edge's inward direction, lit from the flame
// by the Lambert term, darker the deeper it lies, with the sky's cool light near the glass.
vec3 revealCol(vec2 p, vec3 plaster) {
  vec2 vp = vec2(0.5 * uAspect, RV_VPY);
  float lo = 0.0, hi = RV_S;
  for (int i = 0; i < 6; i++) {
    float m = 0.5 * (lo + hi);
    if (archSD(vp + (p - vp) / (1.0 - m)) > 0.0) hi = m; else lo = m;
  }
  float lam = 0.5 * (lo + hi);
  vec2 g = vp + (p - vp) / (1.0 - lam);
  float t = lam / RV_S;
  vec2 e = vec2(0.002, 0.0);
  vec2 n2 = -normalize(vec2(archSD(g + e.xy) - archSD(g - e.xy), archSD(g + e.yx) - archSD(g - e.yx)) + vec2(1e-6));
  float zS = g.y - uDesk;
  vec3 Lv = vec3(uCandle.x + 0.5 * uFl.x - g.x, uFlame.w - uCandle.y - zS, (uDesk - uCandle.y) * ${BOOK_DEPTH_K}.0 + t * ${gf(REVEAL.DEPTH)});   // the flame stands that far in front of the wall
  float r2 = dot(Lv, Lv);
  float lm = max(dot(vec3(n2, 0.0), normalize(Lv)), 0.0);
  float stone = smoothstep(0.55, 0.9, n2.y);                         // the bottom of the tunnel is the sill's stone
  vec3 alb = mix(plaster, vec3(0.50, 0.47, 0.43) * (0.85 + 0.2 * fbm(p * 30.0)), stone);
  vec3 li = NIGHT * vec3(0.90, 0.85, 0.70) + FIRE * uFl.z * (0.060 + 0.055 * (0.15 + 2.6 * lm) / (r2 + 0.04));   // WR-1878: NIGHT fell to a third, the tunnel keeps its old brightness (no black cut-out)
  vec3 c = alb * li * (1.0 - 0.50 * smoothstep(0.0, 1.0, t));
  c += vec3(0.016, 0.026, 0.044) * smoothstep(0.2, 1.0, t);          // the night sky's light off the glass
  // WR-1881: the glass lights the tunnel: more nearer the glass, most on the sill's stone.
  c += spillLit(alb, uSpill * SPILL_REVEAL * (0.30 + 0.70 * t) * (0.55 + 0.45 * stone));
  return c;
}
// WR-1879: the finish's numbers. BLOOM: the glare's share of the flame's brightness at its centre, falling over BLOOM_R (pane units,
// 0.185 = 200 px at 1080p); VIGNETTE: the corners lose 0.35 * 0.5 = 17 %; FILM_NOISE: the std of the shadow noise as a share of full
// scale (2 % = 5 levels; tools/study_realism_test.mjs gates 1.5-2.5 % on two stills of one tier).
const float BLOOM = 0.07, BLOOM_R = 0.185, VIGNETTE = 0.35, FILM_NOISE = 0.024;
// A filmic response: the toe sinks the darkest tones a little (to 0.86x), the shoulder rolls everything above 0.58 off towards 1
// (no clipped orange: a bright pool goes cream) and a bright highlight loses a third of its saturation, as on film.
vec3 filmic(vec3 x) {
  x = max(x, vec3(0.0));
  float l0 = dot(x, vec3(0.2126, 0.7152, 0.0722));
  x *= mix(0.86, 1.0, smoothstep(0.0, 0.20, l0));
  vec3 hi = max(x - 0.58, 0.0);
  x = min(x, vec3(0.58)) + 0.42 * (1.0 - exp(-hi / 0.42));
  float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
  return mix(x, vec3(l), 0.35 * smoothstep(0.55, 1.0, l));
}
void main() {
  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  vec2 fc = flameC();
  // Wall: warm plaster, uneven, lit by the candle with inverse-square falloff; contact shade above the desk.
  // Relief from plasterH (normal by finite differences), plus faint limewash patches with crisp edges and lime settled
  // in the hollows (QD 2026-10-24 fix 1).
  // WR-1552: with the photographic map its grain and tone replace the procedural sand and speckle.
  vec3 photo = plasterPhoto(p, 0.62, 0.0);
  // The slow warp bends the fine tile's wrap edge, which showed as a faint straight line.
  vec2 warp = 0.05 * vec2(noise(p * 6.0 + 31.0), noise(p * 6.0 + 47.0));
  vec3 fine = plasterPhoto(p + warp + vec2(0.19, 0.43), FINE_TILE, 1.0);
  float farGain = smoothstep(0.30, 1.0, length(flameC() - p));
  float farRight = smoothstep(FINE_FADE.x, FINE_FADE.y, p.x);
  float fineGain = min(0.4 + 0.6 * farGain + FINE_UPPER * smoothstep(0.55, 0.92, p.y), FINE_MAX)    // less by the flame
    * mix(1.0, FINE_GRAIN, farRight) * mix(1.0, FINE_LEFT, smoothstep(0.25, 0.55, flameC().x - p.x));
#ifdef PLASTER_MAP
  float onMap = uPlasterOn;
#else
  float onMap = 0.0;
#endif
  float sand = mix(0.04 * noise(p * 90.0) + 0.05 * gnoise(p * 210.0), 0.02 + 0.10 * photo.z, onMap);
  vec3 plaster = vec3(0.76, 0.67, 0.55) * (0.94 + 0.06 * fbm(p * 9.0) + sand);   // WR-1878: lime-washed cream (was 0.56 / 0.49 / 0.41): the lit pool reads cream, the rest falls to deep brown
  float ph = plasterH(p), pdx = 0.0012;
  vec2 pg = vec2(plasterH(p + vec2(pdx, 0.0)) - ph, plasterH(p + vec2(0.0, pdx)) - ph) / pdx;
  float farRel = 1.0 + 0.8 * smoothstep(0.35, 1.0, length(flameC() - p));   // QD8-1: the dark far wall needs more relief for the same grey std
  float trowel = RELIEF * mix(1.0, MAP_TROWEL, onMap);
  vec3 pn = normalize(vec3(-trowel * farRel * pg + PHOTO_RELIEF * farRel * photo.xy + FINE_RELIEF * mix(1.0, FINE_SLANT, farRight) * fineGain * fine.xy, 1.0));
  float wash = smoothstep(0.55, 0.59, 0.6 * noise(p * vec2(2.2, 3.4) + 11.0) + 0.3 * noise(p * 7.0 + 2.0) + 0.1 * noise(p * 23.0));
  float ph01 = ph / 2.18;                                  // plasterH spans about 0-2.18
  // QD11-2: one fine lime-and-sand grain pass at native scale (a pixel is 1/2160 of the frame height), albedo only,
  // so it reads as speckle in every tile and does not touch the relief normals (those made pits, QD10-1).
  float grain = mix(0.34 * (noise(p * 520.0 + 7.0) - 0.5) + 0.26 * gnoise(p * 240.0 + 3.0), PHOTO_TONE * photo.z, onMap);
  // The photograph needs a gentler distance gain than the noise did (at 3.1x its mottling read as rock).
  vec3 wallAlb = plaster * (1.0 - 0.04 * wash) * (0.94 + 0.12 * ph01) * (1.0 + grain * mix(0.8 + 2.3 * farGain, 0.9 + 1.75 * farGain, onMap));   // the dark far wall needs more grain for the same grey std, the bright wall by the flame less (WA31b: top tiles 5.1-5.9, flame tiles 14-17)
  wallAlb *= (1.0 + PHOTO_MOTTLE * (0.5 + 0.5 * farGain) * plasterMottle(p))
    * max(1.0 + FINE_TONE * fineGain * fine.z, 0.3);          // the darkest grain stays plaster, never a black speck
  vec3 col = wallAlb * wallLightN(p, pn, 0.90 + 0.20 * ph01) * (1.0 - 0.35 * exp(-max(p.y - uDesk, 0.0) / 0.02));
  // QD 2026-11-06 fix 2: a small framed print hangs on the empty upper-right wall. Oak frame with a lit top edge, cream
  // mat, aged print (pale sky over a darker field), and a soft cast shadow falling down and away from the candle.
  {
    // WR-1552 item 6: 1.9x the old print's area, a landscape frame: a bevelled walnut moulding with a gilt slip, a cream mat
    // with a cut bevel, and the painting (paintLandscape). Its shadow falls away from the flame (up and to the right).
    vec2 pc = vec2(uAspect - 0.285, 0.625), ph2 = vec2(0.135, 0.105);
    vec2 q = abs(p - pc) - ph2;
    float dd = max(q.x, q.y);
    vec2 away = normalize(pc - fc);
    vec2 qs = abs(p - pc - away * 0.014) - ph2;
    float shd = max(qs.x, qs.y);
    vec2 qc = abs(p - pc - away * 0.004) - ph2;
    col *= 1.0 - 0.42 * (1.0 - smoothstep(-0.008, 0.036, shd)) * step(0.0, dd);
    col *= 1.0 - 0.28 * (1.0 - smoothstep(-0.002, 0.007, max(qc.x, qc.y))) * step(0.0, dd);   // and the tight contact line
    if (dd < 0.0) {
      float inb = -dd;                                         // distance in from the outer edge
      float fr = 0.021, mat = 0.026;
      vec3 surf;
      vec2 on = q.x > q.y ? vec2(sign(p.x - pc.x), 0.0) : vec2(0.0, sign(p.y - pc.y));   // outward normal of the nearest side
      float facing = dot(on, normalize(fc - p));              // + : that side faces the flame
      if (inb < fr) {
        // Moulding: an outer bevel that rises, a flat with a fine bead, an inner bevel that falls to a gilt slip. The sides
        // facing the flame are lit on their outer bevel; the inner bevel is lit on the opposite sides.
        float t = inb / fr;
        float slope = t < 0.30 ? 1.0 : (t < 0.70 ? 0.0 : -1.0);
        float lit = 0.80 + 0.55 * slope * facing + 0.12 * (slope == 0.0 ? 1.0 : 0.0);
        vec3 wood = vec3(0.22, 0.135, 0.075) * (0.85 + 0.15 * noise(on.x != 0.0 ? vec2(p.y * 40.0, p.x * 300.0) : vec2(p.x * 40.0, p.y * 300.0)));
        wood *= 1.0 + 0.30 * exp(-pow((t - 0.50) / 0.035, 2.0));                 // the bead
        surf = wood * lit;
        float slip = smoothstep(0.76, 0.80, t) * (1.0 - smoothstep(0.93, 0.96, t));
        surf = mix(surf, vec3(0.72, 0.54, 0.22) * (0.80 - 0.25 * facing), slip);   // the gilt slip
        surf *= 1.0 - 0.30 * smoothstep(0.96, 1.0, t);
      } else if (inb < fr + mat) {
        float m = (inb - fr) / mat;
        surf = vec3(0.70, 0.64, 0.50) * (0.70 + 0.30 * smoothstep(0.0, 0.30, m)) * (0.94 + 0.06 * noise(p * 500.0));   // the frame's lip shades the mat's outer edge
        surf = mix(surf, vec3(0.90, 0.86, 0.72) * (0.85 - 0.20 * facing), smoothstep(0.88, 0.92, m) * (1.0 - smoothstep(0.97, 1.0, m)));   // the bevel cut's white core
      } else {
        float inP = inb - fr - mat;                           // distance in from the painting's edge
        vec2 pu = (p - pc) / (ph2 - vec2(fr + mat));
        surf = 1.75 * paintLandscape(pu, p) * (1.0 - 0.45 * exp(-inP / 0.005));   // the mat's shadow on the canvas; a painted canvas reads brighter than plaster in the same light
      }
      col = surf * wallLight(p) * 1.35;
    }
  }
  float sd = archSD(p);
  float cx = 0.5 * (uWin.x + uWin.z);
  // Cool spill from the window on the wall around it.
  col += vec3(0.020, 0.028, 0.045) * exp(-max(sd, 0.0) / 0.06) * step(0.0, sd);
  // WR-1867: the wall's own edge round the opening is a thin lit arris where the plaster turns into the reveal (the old flat
  // dark ring of constant width on all sides is gone: the reveal itself is drawn inside the opening, revealCol, and is only
  // visible where the camera can see it). Curved edges get one pixel of coverage (uPx, QD 2026-10-23 fix 5).
  if (sd > -uPx && sd < 2.2 * uPx) col *= 1.0 + 0.32 * smoothstep(2.2 * uPx, 0.0, sd) * smoothstep(-uPx, 0.0, sd);
  // The stone sill projects in front of the wall (WR-1867): seen from above, its top face runs from the opening's lower edge
  // towards the camera, then its front face, then the shade it throws on the wall. A screen row below the opening lies
  // lam0 of the way to the camera out of the wall plane: p = vp + (g - vp) * (1 + lam0).
  float r = 0.5 * (uWin.z - uWin.x);
  vec2 vps = vec2(0.5 * uAspect, ${gf(REVEAL.VPY)});
  float sx0 = uWin.x - ${gf(REVEAL.HORN)} - 0.012, sx1 = uWin.z + ${gf(REVEAL.HORN)} + 0.012;
  float lam0 = (vps.y - p.y) / (vps.y - uWin.y) - 1.0;
  float yFront = vps.y - (vps.y - uWin.y) * (1.0 + ${gf(REVEAL.LP)});
  float sillT = ${gf(REVEAL.SILL_T)};
  if (lam0 > 0.0 && p.y > yFront - sillT - 0.045) {
    float gxT = vps.x + (p.x - vps.x) / (1.0 + lam0);                // across, in the wall plane
    float gxF = vps.x + (p.x - vps.x) / (1.0 + ${gf(REVEAL.LP)});
    vec3 stone = vec3(0.50, 0.47, 0.43) * (0.85 + 0.2 * fbm(p * 30.0));
    float k = clamp(lam0 / ${gf(REVEAL.LP)}, 0.0, 1.0);
    if (lam0 < ${gf(REVEAL.LP)}) {
      if (gxT > sx0 && gxT < sx1) {
        col = stone * wallLight(p) * (1.02 + 0.30 * smoothstep(0.80, 1.0, k) - 0.20 * (1.0 - k));   // the top face; its nosing at the front lip catches the flame
        col *= 1.0 - 0.45 * smoothstep(0.010, 0.0, min(gxT - sx0, sx1 - gxT));                       // worn, rounded ends
        // WR-1881: the glass lights the sill's top, most at its back.
        col += spillLit(stone, uSpill * SPILL_SILL * (1.0 - 0.60 * k) * smoothstep(0.0, 0.012, min(gxT - sx0, sx1 - gxT)));
      }
    } else if (p.y > yFront - sillT) {
      if (gxF > sx0 && gxF < sx1) {
        float kf = (yFront - p.y) / sillT;
        col = stone * wallLight(p) * (0.62 - 0.20 * kf);                                           // the front face turns from the flame
        col += spillLit(stone, uSpill * SPILL_SILL * 0.30 * (1.0 - kf));                    // WR-1881: only its top catches the glass's light
        col *= 1.0 - 0.50 * exp(-pow((kf - 0.80) / 0.07, 2.0));                                    // a drip groove under the nosing
      }
    } else if (gxF > sx0 - 0.02 && gxF < sx1 + 0.02) {
      col *= 1.0 - 0.55 * exp(-(yFront - sillT - p.y) / 0.014);                                    // the shade it throws on the wall
    }
  }
  // The window: glass inside the frame band, wooden frame, mullion and transom.
  float fw = 0.012, mw = 0.009;
  if (sd < 0.5 * uPx) {
    vec3 outside = col;
    // WR-1867: the glass, its frame, the bars and the drops all lie in the glass plane, behind the wall's opening: they are
    // read at pg, and sdg is the glass-plane opening's distance in screen units (the wall's own edge, sd, still clips it).
    vec2 pg = glassP(p);
    float sdg = archSD(pg) * (1.0 - RV_S);
    vec2 wuv = vec2((pg.x - uWin.x) / (uWin.z - uWin.x), (pg.y - uWin.y) / (uWin.w - uWin.y));
    vec4 hs = texture2D(uH, wuv);
    float h = hs.r, wet = hs.g;
    float hx = H(wuv + vec2(uHTexel.x, 0.0)) - H(wuv - vec2(uHTexel.x, 0.0));
    float hy = H(wuv + vec2(0.0, uHTexel.y)) - H(wuv - vec2(0.0, uHTexel.y));
    vec2 g = vec2(hx, hy) / (2.0 * uHTexel.y) / 135.0;
    float cover = smoothstep(0.0, 0.05, h);
    vec3 glass = blurBg(wuv, 0.012);                     // WR-1879: the night outside is out of focus, about 1.5 px softer (was 0.009 / 0.003)
    vec3 clear = blurBg(wuv, 0.0045) * 0.93;
    vec3 gc = mix(glass, clear, wet * (1.0 - cover) * 0.7);
    // A drop is a small lens: it shows the exterior upside down and wide-angle. A point right of the drop's centre looks
    // left, one below it looks up, so the sky lands in the drop's lower half and the dark trees in its upper half (QD
    // 2026-10-25 fix 5; it was offset against the slope, which kept the image upright and the drops a flat grey). g
    // points uphill (towards the centre): sampling along +g inverts; the field widens towards the rim, capped at 0.42 of
    // the window so a rim does not wrap to the far edge.
    vec2 gi = g * 0.38;
    gi *= min(1.0, 0.42 / max(length(gi), 1e-4));
    vec2 off = gi * vec2(1.0 / uWinAspect, 1.0);
    // Gain kept low: a night exterior refracts dark; brighter beads than the glass read as snow (W32).
    // WR-1880: the drop gathers a wide field into a small spot: the sharp exterior (not the pane's blur) times LENS_GAIN, so the lamps
    // show in it as small, bright, upside-down discs.
    vec3 through = texture2D(uBg, clamp(wuv + off, 0.0, 1.0)).rgb * LENS_GAIN + 0.010;
    vec3 n = normalize(vec3(-g * 0.9, 1.0));
    float edge = 1.0 - n.z;
    // The rim refracts the dark room behind the viewer (total internal reflection band): a thin dark ring.
    through *= mix(1.0, 0.30, smoothstep(0.25, 0.75, edge));
    // Highlights: a cool one from the sky, a warm one from the candle, strong on drops near the flame.
    float spec = pow(max(dot(n, normalize(vec3(-0.35, 0.45, 1.0) + vec3(0.0, 0.0, 1.0))), 0.0), 36.0);
    vec2 toF = fc - p;
    vec3 lc = normalize(vec3(toF * 3.0, 1.0));
    float specF = pow(max(dot(n, normalize(lc + vec3(0.0, 0.0, 1.0))), 0.0), 28.0);
    float near = uFl.z * (0.25 + 1.6 * exp(-dot(toF, toF) / 0.03));
    through += vec3(0.70, 0.72, 0.78) * spec * 0.6 + FIRE * specF * near;
    through += vec3(0.04, 0.04, 0.045) * hs.b * (1.0 - smoothstep(0.2, 0.7, edge));   // was 0.12: milky grey heads
    gc = mix(gc, through, cover);
    gc += vec3(0.05, 0.052, 0.056) * wet * (1.0 - cover) * smoothstep(0.0, 0.02, h);
    // WR-1880: the flame mirrored in the pane (the old term sat on the flame itself, 0.1 below the pane): a faint teardrop, the
    // pillar's lit top under it and a veil of the room's glow, in the lower right pane; it follows the flame, the drops break it up.
    {
      vec2 vpR = vec2(0.5 * uAspect, RV_VPY);
      vec2 fi = vpR + (flameC() - vpR) * REFL_K;
      vec2 df = (p - fi) / REFL_K;
      float fhh = max(uFlame.y, 1e-3), sxw = uFlame.z * 2.1 * uFl2.y;
      float fs = (df.y + 0.05 * fhh) / (0.55 * fhh);
      float tear = exp(-(df.x * df.x) / (sxw * sxw * (0.4 + 0.9 * clamp(0.5 - fs * 0.5, 0.0, 1.0))) - fs * fs);
      float pyT = vpR.y + (uCandle.z - vpR.y) * REFL_K, pyB = vpR.y + (uCandle.y - vpR.y) * REFL_K, pxC = vpR.x + (uCandle.x - vpR.x) * REFL_K;
      float pwR = uCandle.w * REFL_K;
      float pill = (1.0 - smoothstep(0.80 * pwR, 1.20 * pwR, abs(p.x - pxC))) * smoothstep(pyB - 0.003, pyB + 0.003, p.y)
        * (1.0 - smoothstep(pyT - 0.002, pyT + 0.003, p.y)) * exp(-(pyT - p.y) / 0.035);
      vec2 dv = p - fi;
      float veil = exp(-dot(dv, dv) / 0.012);
      gc += (vec3(1.0, 0.74, 0.46) * 2.0 * tear + vec3(1.0, 0.60, 0.30) * (0.55 * pill + 0.50 * veil)) * (uFl.z * REFL_R) * (1.0 - 0.6 * cover);
    }
    col = gc;
    // Frame band along the opening, mullion, transom at the spring line: dark oak, lit from the room side.
    float inFrame = clamp((sdg + fw) / uPx + 0.5, 0.0, 1.0);
    float bars = clamp((mw * 0.5 - min(abs(pg.x - cx), abs(pg.y - uSpring))) / uPx + 0.5, 0.0, 1.0);
    float frame = max(inFrame, bars);
    if (frame > 0.0) {
      float grain = 0.85 + 0.15 * noise(vec2(p.x * 160.0, p.y * 8.0) + vec2(0.0, step(0.5, bars) * 40.0));
      vec3 oak = vec3(0.22, 0.14, 0.08) * grain;
      float bevel = 1.0 - smoothstep(0.0, 0.004, inFrame > 0.0 ? max(-sdg, 0.0) : 0.004);
      col = mix(col, oak * wallLight(p) * (0.75 + 0.35 * bevel), frame);
    }
    // Between the wall's opening and the glass-plane opening lies the reveal: the sill's top, the near jamb, the arch's edge.
    float inGl = clamp(0.5 - sdg / uPx, 0.0, 1.0);
    if (inGl < 1.0) col = mix(revealCol(p, plaster), col, inGl);
    col = mix(outside, col, clamp(0.5 - sd / uPx, 0.0, 1.0));
  }
  // Desk: walnut, the grain running across; lit from the flame above (cosine and distance), shaded around the
  // pillar's base by the pillar itself (shadow radius from candle.js), with a faint glow through the wax inside it.
  // The corner where the desk meets the wall gets a little less of the room's light on both sides (QD 2026-10-27 fix 8:
  // the seam read as a hard black line); the edge itself gets one pixel of coverage.
  col *= 1.0 - 0.14 * exp(-max(p.y - uDesk, 0.0) / 0.010);
  col *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 0.0012, p.y - uDesk)) * step(uDesk, p.y);   // WR-1872: the crease where wall meets desk lip
  vec3 wallC = col;
  if (p.y < uDesk + 0.5 * uPx) {
    float dz = (p.y - uCandle.y) * 3.0;                   // screen height below the back edge -> depth on the desk
    vec2 rel = vec2(p.x - uCandle.x - 0.3 * uFl.x, dz);
    float rho = length(rel);
    float hc = uFlame.w - uCandle.y;                       // flame centre above the desk
    float d2 = rho * rho + hc * hc;
    float lambert = hc / sqrt(d2);
    float shade = smoothstep(uShadowR * 0.80, uShadowR * 1.15, rho);
    float glow = 0.10 * exp(-rho / 0.05);
    // Contact shadows (QD 2026-10-24 fix 3: the books floated, nothing darkened where they meet the desk). On the desk
    // plane (depth = 3x screen height, as dz): the book stack blocks the flame's direct light, its shadow falling away
    // from the candle and softening with distance; each prop occludes the room light at its foot.
    vec2 q = vec2(p.x, p.y * 3.0);
    // WR-1865: the stack's footprint on the desk (x from its left to its right edge, depth ${gf(BK_DEP)} from the front line) and its height.
    vec2 bc = vec2(0.5 * (uBooks.x + uBooks.z), ${BOOK_DEPTH_K}.0 * uBooks.y + ${gf(0.5 * BK_DEP)});
    vec2 bh = vec2(0.5 * (uBooks.z - uBooks.x), ${gf(0.5 * BK_DEP)});
    float hb = ${gf(BK_TOP)};
    vec2 F = vec2(fc.x, uCandle.y * 3.0);
    float lit = 1.0;                                       // ('cast' is reserved in GLSL ES)
    for (int i = 1; i <= 4; i++) {
      float s = hb / hc * float(i) / 4.0;
      lit = min(lit, smoothstep(-0.004, 0.006 + 0.08 * s, boxSD(mix(q, F, s) - bc, bh)));
    }
    // The cup (a cylinder) and the open book (a roof: narrower the higher the ray crosses it) shade the desk the same way
    // (QD 2026-10-25 fix 1).
    vec2 cq = vec2(uCup.x, uCup.y * 3.0);
    vec2 tc = vec2(uTent.x, (uTent.y + 0.5 * uTentD) * 3.0), th = vec2(uTent.z, 1.5 * uTentD);
    for (int i = 1; i <= 4; i++) {
      float f = float(i) / 4.0;
      float s = uCup.w / hc * f;
      lit = min(lit, smoothstep(-0.004, 0.006 + 0.08 * s, length(mix(q, F, s) - cq) - uCup.z));
      s = uTent.w / hc * (f - 0.125);
      lit = min(lit, smoothstep(-0.004, 0.006 + 0.08 * s, boxSD(mix(q, F, s) - tc, vec2(th.x * (1.125 - f), th.y))));
    }
    // QD 2026-10-27 fix 3: the stack's shade reaches towards the viewer like the cup's (ring/far 0.902 -> under 0.9).
    // WR-1860 (owner Dec 2: the books and the cup look off, as if they hover): the old halo was one dark rectangle round the
    // whole stack, wider than the books, which the stack seemed to float over. The shade now follows the stack's own outline
    // (three boxes: the green and the red spine and the top book), a soft halo that is largest at the foot and a tight dark line
    // on every side, the candle's side too: where a book meets the desk the occlusion does not depend on the light's side.
    // WR-1865: the shade follows the three footprints on the desk themselves (bkFoot, x and depth), so the contact line runs along
    // the real front edge of the bottom book (tilted by its yaw), and the halo is the deeper the closer the floor is to its foot.
    // Distances are in desk units (depth is 3x the screen's), so the halo reaches 3x less far in front of the stack than beside it.
    float sdS = bkFoot(vec2(p.x - uBooks.x, ${BOOK_DEPTH_K}.0 * (p.y - uBooks.y)));
    float ao = 1.0 - 0.42 * exp(-max(sdS, 0.0) / 0.075) * smoothstep(-0.009, 0.0, sdS);
    ao *= 1.0 - 0.60 * exp(-max(sdS, 0.0) / 0.012) * smoothstep(-0.009, 0.0, sdS);
    ao *= 1.0 - 0.60 * exp(-max(length(vec2(p.x - uCandle.x, dz)) - uCandle.w * 2.0, 0.0) / 0.08);   // the saucer's foot (WR-1552: 2.0 radii)
    ao *= 1.0 - 0.45 * exp(-max(length(vec2(p.x - uCandle.x, dz)) - uCandle.w * 2.0, 0.0) / 0.012);  // and its tight contact line
    // Most of the light this far out is the wall's bounce, arriving from behind and above: each prop blocks it for the
    // desk in front of it, so its soft shade reaches further towards the viewer than behind it.
    vec2 dq = q - cq, dt = q - tc;
    dq.y *= dq.y < 0.0 ? 0.45 : 1.0;
    dt.y *= dt.y < 0.0 ? 0.45 : 1.0;
    ao *= 1.0 - 0.72 * exp(-max(length(dq) - uCup.z, 0.0) / 0.05);   // QD 2026-10-26 fix 6: deeper under the cup
    ao *= 1.0 - 0.66 * exp(-max(boxSD(dt, th), 0.0) / 0.05);   // QD 2026-10-27 fix 3: deeper under the open book
    // Walnut boards running across, each with its own tint, a dark seam between them; figured grain: growth lines warped
    // by slow noise, open pores along them (QD 2026-10-23 fix 1: the desk had a grey std of 1.5-8.4 per 400x300 crop).
    // QD 2026-10-26 fix 3 (even stripes: the growth lines repeated every 35 px, tools/desk.py peak 0.65): boards of uneven
    // width, wider towards the viewer, running the desk's whole length (butt joints read as a floor); each with its own
    // tint, hue, ring pitch and roughness. Growth lines: dark latewood after light earlywood, the pitch drifting across the
    // board, a cathedral arch or two along it.
    // WR-1552 item 4 (owner Dec 2: the wood is too dense and busy, make it an elegant real table): three wide planks (two
    // quiet joints), few long growth lines that drift slowly along the board, a calm figure, almost no pores; the finish
    // is satin (the broad warm sheen below), not a game texture.
    // WR-1872 (audit: the desk read as stacked paper bands): four boards of unequal width, wider towards the viewer, with real
    // seams (below), a growth line that is a soft wave, not a sawtooth, and long streaks along the board instead of terraces.
    float dd = uDesk - p.y, b0 = 0.0, bw = 0.05, bi = 0.0;
    for (int i = 0; i < 4; i++) {
      bw = i == 0 ? 0.047 : i == 1 ? 0.060 : i == 2 ? 0.073 : 0.090;   // 0.27 in all: the desk's depth
      if (dd < b0 + bw || i == 3) break;
      b0 += bw;
      bi += 1.0;
    }
    float bt = dd - b0, bb = b0 + bw - dd;                 // to this board's back and front edge
    float sb = bi;
    float hb1 = hash2(vec2(sb, 27.5)), hb2 = hash2(vec2(sb, 5.3)), rough = hash2(vec2(sb, 6.1));
    float tint = 0.89 + 0.22 * hb1;                         // each board its own tone, about +-11 %
    float lines = dd * (150.0 + 50.0 * hb2) + 2.2 * fbm(vec2(p.x * 0.60 + sb * 5.1, dd * 3.0))
                + 0.9 * fbm(vec2(p.x * 1.8 + sb * 3.7, dd * 11.0))
                + (0.6 + 1.2 * hb1) * exp(-pow((p.x - 0.5 - 1.1 * hb2) / (0.30 + 0.25 * rough), 2.0));
    float ring = 0.5 + 0.5 * (0.7 * cos(2.0 * lines) + 0.3 * cos(5.3 * lines + 1.7));   // WR-1872: a soft wave (the sawtooth's hard drop was the terrace edge)
    float streaks = fbm(vec2(p.x * 0.45 + sb * 3.1, dd * 90.0));                          // long irregular streaks along the board
    float figure = (0.93 + 0.14 * fbm(vec2(p.x * 0.9 + sb * 2.3, dd * 6.0))) * (0.95 + 0.10 * fbm(vec2(p.x * 0.5 + sb, dd * 70.0)));
    float pores = noise(vec2(p.x * 40.0, dd * 400.0));
    // The back board meets the wall, not another board: no seam line there (QD 2026-10-27 fix 8). A joint is a fine, soft line.
    // WR-1872: a seam is a dark groove about 2 px wide (uneven along its length) with a thin lit arris on the board in front of it.
    float groove = 0.34 + 0.22 * noise(vec2(p.x * 7.0 + sb * 11.0, 3.3));
    float seam = (bi > 0.5 ? 1.0 - groove * (1.0 - smoothstep(0.0004, 0.0015, bt)) : 1.0)
               * (bi < 2.5 ? 1.0 - groove * (1.0 - smoothstep(0.0004, 0.0015, bb)) : 1.0)
               * (1.0 + (bi > 0.5 ? 0.13 * smoothstep(0.0013, 0.0021, bt) * (1.0 - smoothstep(0.0021, 0.0040, bt)) : 0.0));
    // A worn lane where forearms rest, front middle: the varnish rubbed thin (lighter, duller), fine scratches along it.
    float lane = smoothstep(0.17, 0.03, p.y) * exp(-pow((p.x - 1.0) / 0.32, 2.0));
    float scratch = smoothstep(0.72, 0.92, noise(vec2(p.x * 9.0 + sb, p.y * 1500.0)));
    float wood = tint * (0.90 + 0.17 * ring) * (0.90 + 0.20 * streaks) * figure * (0.97 - 0.04 * rough + 0.05 * pores) * seam;
    wood *= (1.0 + 0.08 * lane) * (1.0 - 0.12 * lane * scratch);
    vec3 walnut = mix(vec3(0.36, 0.225, 0.125), vec3(0.34, 0.225, 0.150), hb2) * wood;
    // An old tea ring where the cup stood before: a thin dark circle on the desk plane, broken in places, faintly
    // darker inside.
    vec2 rs = vec2(p.x - uCup.x + 0.055, (p.y - uCup.y + 0.045) * 3.0) / (uCup.z * 0.95);
    float re = length(rs);
    float stain = exp(-pow((re - 1.0) / 0.09, 2.0)) * smoothstep(0.30, 0.75, noise(rs * 3.0 + 7.0)) + 0.06 * (1.0 - smoothstep(0.8, 1.0, re));
    walnut *= 1.0 - 0.22 * stain;
    // Room fill: the lit plaster wall bounces candle light back onto the whole desk (soft, slow falloff), over the
    // blue night floor; without it the desk away from the pool reads black (W32: desk luma 8.9, 98 % under 20).
    // QD7 fix 3 (pool 1.233x, needs 1.3x): the bounce comes off the wall nearest the flame, so it falls off faster
    // (was 0.6 + 0.4 * exp(-rho / 0.6)): +12 % at the candle's ring, -23 % at 0.5, -30 % at the desk's far end.
    float bounce = 0.17 * (0.34 + 0.75 * exp(-rho / 0.32));   // WR-1878: the far end of the desk falls with the room (was 0.20 * (0.44 + ...))
    // Warm pool (QD 2026-10-25 fix 3: the desk around the candle read as dark as its far end). The rim of a burning pillar
    // is a thin, glowing wall of wax: rays that cross it land in the outer part of the pillar's shadow, so most of the
    // flame's light still reaches the desk there; rays through the whole body (near the foot) do not. A ring of warm light
    // around the candle, darkest at its foot (tools/pool.py; tools/contact.py keeps the foot darker than 100-200 px out).
    // QD8 fix 2: more of the flame's light through the shadow's rim (0.8 -> 0.9, ramp from 0.20): the ring itself must brighten.
    float rimT = shade + 0.9 * (1.0 - shade) * smoothstep(0.20 * uShadowR, 0.70 * uShadowR, rho);
    // A higher blue floor, a little more towards the viewer (the open room behind the camera): the desk front read
    // black, 83 % of the bottom rows under grey 20 (QD 2026-10-26 fix 2). Direct light 0.12 -> 0.14 (QD5 fix 3: the per-board
    // tint of the new desk wood dropped the pool to 1.23x outside).
    vec3 L = AMB * (2.6 + 1.6 * smoothstep(0.14, 0.0, p.y)) * uRoom + FIRE * uFl.z * (0.14 * lambert / d2 * rimT * lit + glow + bounce) + sideFill(p);
    col = walnut * L * ao;
    // WR-1881: the window's cool spill on the desk's back edge under its left half (not right of the candle: the pool owns that).
    {
      float wcS = 0.5 * (uWin.x + uWin.z), wrS = 0.5 * (uWin.z - uWin.x);
      float across = smoothstep(wrS + 0.12, wrS * 0.55, abs(p.x - wcS)) * smoothstep(uCandle.x + 0.02, uCandle.x - 0.20, p.x);
      float dkS = max(uDesk - p.y, 0.0);
      col += (spillLit(walnut, uSpill * SPILL_DESK * across * exp(-dkS / 0.075)) + SPILL_COL * (uSpill * SPILL_SHEEN * across * exp(-dkS / 0.05))) * ao;   // + the pane mirrored in the varnish
    }
    // Cool rim light (QD 2026-11-06 fix 9): moon/sky light through the window grazes the desk's back edge below the
    // opening, a thin cool-blue line on the varnish that fades into the room within ~0.05 of screen height, and
    // spreads a little to either side of the opening. Skylight is rain-dimmed, so it stays faint.
    {
      float wcx = 0.5 * (uWin.x + uWin.z), wr = 0.5 * (uWin.z - uWin.x);
      float across = smoothstep(wr + 0.10, wr * 0.35, abs(p.x - wcx));
      float back = exp(-max(uDesk - p.y, 0.0) / 0.035);
      float rimM = across * back * (0.8 + 0.4 * pores) * ao;
      col *= vec3(1.0 - 0.30 * across * back, 1.0 - 0.18 * across * back, 1.0);   // the warm bounce is shaded from this edge (QD 2026-11-08 fix 5: softer, was 0.55/0.35)
      col += vec3(0.014, 0.036, 0.085) * rimM;   // was 0.030, 0.085, 0.230: stripe B-R 14-19 at x700-1140, y1584-1600
    }
    // Glossy varnish: the glowing pillar and the flame mirror in the desk as a soft streak towards the viewer, starting a
    // little below the dish (the bright band sits high on the pillar); the growth lines hold the sheen, the pores break it.
    float sx = (p.x - uCandle.x - 0.3 * uFl.x) / (uCandle.w * 0.9), below = uCandle.y - p.y;
    float streak = exp(-sx * sx) * smoothstep(0.01, 0.05, below) * exp(-below / 0.12);
    col += FIRE * uFl.z * 0.30 * streak * (0.47 + 0.65 * ring) * (0.85 + 0.30 * pores) * (1.15 - 0.3 * rough) * (1.0 - 0.5 * lane) * ao;
    // WR-1552 item 4: a satin finish: a broad, gentle warm sheen on the table under and in front of the candle, strongest along
    // the long grain, with no hard mirror.
    col += FIRE * uFl.z * 0.11 * exp(-sx * sx * 0.10) * smoothstep(0.0, 0.07, below) * exp(-below / 0.30) * (0.80 + 0.30 * ring) * ao;
    // WR-1872: the flame in the varnish: a soft vertical streak under the candle, narrow where it is near and wider and fainter the
    // further it falls towards the viewer (the varnish is rough, not a mirror). It leans with the flame (tip offset), stretches
    // with its length and flickers with its light; the growth lines and the pores break it up. The pillar and saucer cover its top.
    {
      float fw = 0.009 + 0.12 * max(below, 0.0);
      float fx = (p.x - uCandle.x - 0.6 * uFl.x) / fw;
      float fr = exp(-fx * fx) * smoothstep(0.010, 0.05, below) * exp(-below / (0.26 * uFl.y));
      col += vec3(1.0, 0.70, 0.40) * uFl.z * 0.26 * fr * (0.60 + 0.40 * ring) * (0.88 + 0.12 * streaks) * (0.9 + 0.2 * pores) * (1.0 - 0.5 * lane) * ao;
    }
    col *= 1.0 - 0.18 * exp(-max(uDesk - p.y, 0.0) / 0.016);   // contact shade at the wall (was 0.30 / 0.012)
    // WR-1872: the desk's back edge is a 3 px lip that catches the light, and a dark crease where it meets the wall.
    col *= (1.0 + 0.20 * (1.0 - smoothstep(0.0022, 0.0034, dd))) * (1.0 - 0.38 * (1.0 - smoothstep(0.0, 0.0010, dd)));
    // Front edge of the desk: a lit bevel, then the darker edge face.
    if (p.y < 0.03) col *= mix(0.95, 1.25, smoothstep(0.02, 0.03, p.y));
    col = mix(wallC, col, clamp((uDesk - p.y) / uPx + 0.5, 0.0, 1.0));
  }
  // WR-1552 item 5: the stack's reflection in the satin table: a faint, short, blurred copy of its green bottom board.
  {
    float rbk = uBooks.y - p.y;
    if (rbk > 0.0 && p.x > uBooks.x && p.x < uBooks.z)
      col += vec3(0.10, 0.20, 0.14) * (AMB * 1.3 + FIRE * uFl.z * 0.10 + 2.0 * sideFill(p)) * 0.40 * exp(-rbk / 0.013) * smoothstep(uBooks.x, uBooks.x + 0.02, p.x) * smoothstep(uBooks.z, uBooks.z - 0.02, p.x);
  }
  // WR-1865: three boxes lying on the desk (bkShade above), each pixel the nearest hit of its ray; three taps a third of a pixel
  // apart in y give the horizontal edges (the cover's front edge, a book's top) coverage instead of stairs.
  if (p.x > uBooks.x - 0.004 && p.x < uBooks.z + 0.004 && p.y > uBooks.y - 0.006 && p.y < uBooks.w) {
    vec4 s0 = bkShade(p + vec2(0.0, -0.33 * uPx)), s1 = bkShade(p), s2 = bkShade(p + vec2(0.0, 0.33 * uPx));
    float cv = s0.a + s1.a + s2.a;
    if (cv > 0.0) col = mix(col, (s0.rgb * s0.a + s1.rgb * s1.a + s2.rgb * s2.a) / cv, cv / 3.0);
  }
  // WR-1552 item 2 (owner Dec 2: the opening pages were not connected to the back and the cover): the open book is built
  // as a book. A cover board with thickness (tcb) lies on the desk; on it two page blocks, inset from the board, whose top
  // surfaces dive into the bound fold at the gutter (pageZ), with their stacked page edges showing at the front; a small
  // curl lifts the right front corner. Seen from the foot of the book, the camera a little above the desk: screen y is
  // the height z plus the depth v times the book's depth on screen (uTentD). The flame stands behind and to the right.
  {
    float hwB = uTent.z, tcb = 0.0065, pbk = uTent.w, Db = uTentD, inset = 0.035, sPage = 0.945;
    vec2 bp = p - uTent.xy;
    float bu = bp.x / hwB, bs = abs(bu), bside = bu < 0.0 ? -1.0 : 1.0;
    float covX = clamp((1.0 - bs) * hwB / uPx + 0.5, 0.0, 1.0);
    if (covX > 0.0 && bp.y > -0.02 && bp.y < tcb + Db + 2.0 * pbk) {
      // Contact: a crisp dark line under the front edge, softening away from the board.
      if (bp.y < 0.0) col *= 1.0 - 0.55 * exp(-(-bp.y) / 0.0035) * smoothstep(1.03, 0.92, bs);
      vec3 ldr = vec3(fc.x - p.x, uFlame.w - uTent.y, (uCandle.y - uTent.y - 0.5 * Db) * 3.0);
      float ld2 = dot(ldr, ldr), nearB = 0.05 / (ld2 + 0.02);
      vec3 ldn = normalize(ldr);
      vec3 cloth = vec3(0.34, 0.115, 0.090) * (0.88 + 0.24 * noise(p * vec2(900.0, 500.0)));
      vec3 bcol = col; float bcov = 0.0;
      float dyp = bp.y;
      float zf = tcb + pageZ(bs, bside, 0.0, pbk);
      if (dyp >= 0.0 && dyp < tcb) {
        // the cover board's front edge: cloth with a lit upper arris
        float up = dyp / tcb;
        bcol = cloth * (AMB * 1.5 + FIRE * uFl.z * (0.08 + 0.10 * nearB)) * (0.75 + 0.55 * smoothstep(0.55, 1.0, up));
        bcov = clamp(dyp / uPx + 0.5, 0.0, 1.0) * covX;
      } else if (dyp >= tcb) {
        if (bs >= sPage) {
          // the board's margin beyond the pages: turn-in cloth with a gilt rule, in the pages' shade
          float v = (dyp - tcb) / Db;
          if (v < 1.0) {
            float gilt = exp(-pow((bs - 0.965) * hwB / 0.0012, 2.0));
            float shd = 0.60 + 0.40 * smoothstep(sPage, sPage + 0.03, bs);
            bcol = (cloth * 1.25 * (AMB * 1.6 + FIRE * uFl.z * (0.14 + 0.9 * nearB * ldn.y)) * shd)
              + vec3(0.55, 0.40, 0.16) * gilt * (AMB + FIRE * uFl.z * 0.12);
            bcov = clamp((Db * (1.0 - v)) / uPx + 0.5, 0.0, 1.0) * covX;
          }
        } else {
          float yF = inset * Db;
          if (dyp < tcb + yF) {
            // the strip of board between the front edge and the page block
            float f = (dyp - tcb) / yF;
            bcol = cloth * 1.15 * (AMB * 1.6 + FIRE * uFl.z * 0.10) * (0.45 + 0.55 * f);
            bcov = covX;
          } else if (dyp < zf + yF) {
            // the page block's front face: stacked leaves following the curve into the fold
            float zr = (dyp - tcb - yF) / max(zf - tcb, 1e-4);
            // WR-1860: the stacked leaf edges are softer (contour lines read as a hatch at the live tier)
            float sig = fract(zr * 7.0 + 0.5 * noise(vec2(bs * 5.0, bside + 2.0)));
            float leaf = 1.0 - 0.12 * smoothstep(0.35, 1.0, sig) - 0.04 * noise(vec2(bs * 30.0, zr * 20.0));
            vec3 edge = vec3(0.62, 0.53, 0.37) * leaf * (0.50 + 0.50 * smoothstep(0.0, 0.18, bs));   // darker as the leaves close on the fold
            edge *= 1.0 - 0.55 * exp(-(dyp - tcb - yF) / 0.0022);                                // the block's foot on the board
            edge *= 1.0 - 0.60 * exp(-pow(bs / 0.018, 2.0));                                       // the bound fold
            bcol = edge * 1.45 * (AMB * 1.6 + FIRE * uFl.z * (0.12 + 0.70 * nearB));
            bcov = covX;
          } else {
            // the top surface: solve the depth v at this height (two fixed-point steps, the curl depends on v)
            float v = 0.5;
            v = (dyp - tcb - pageZ(bs, bside, v, pbk)) / Db;
            v = (dyp - tcb - pageZ(bs, bside, clamp(v, 0.0, 1.0), pbk)) / Db;
            float yBack = tcb + pageZ(bs, bside, 1.0 - inset, pbk) + (1.0 - inset) * Db;
            if (dyp < yBack) {
              float e = 0.01;
              float dzds = (pageZ(bs + e, bside, v, pbk) - pageZ(max(bs - e, 0.0), bside, v, pbk)) / (e + min(bs, e));
              float dzdx = dzds * bside / hwB * 1.2;
              vec3 n = normalize(vec3(-dzdx, 1.0, 0.0));
              // WR-1869: the page's own marks (the left page: the last leaf's back, all written; the right: what the pencil has laid so far)
              vec3 mk = bside > 0.0 ? pageInk(1.0, bs, v, uPage.y, uPage.z, uPage.w) : pageInk(-1.0, bs, v, uPage.x, 99.0, 1.0);
              mk.x *= bside > 0.0 ? 1.0 : 0.55;           // the left page's poem is an earlier one: faded
              mk.xy *= uPage2.y;
              bcol = paperShade(bs, bside, v, n, ldn, nearB, p, mk);
              bcov = clamp((yBack - dyp) / uPx + 0.5, 0.0, 1.0) * covX;
            }
          }
        }
      }
      col = mix(col, bcol, bcov);
    }
  }
  // WR-1869: the turning leaf. Its cross section (uLx, uLz: 16 points from the fold, candle.js leafPoly) is extruded along the book's depth,
  // so a pixel meets it where the segment under its x puts the depth v = (y - z) / depth inside the page's extent; the nearest hit
  // (smallest v) wins. It is shaded by paperShade, the page's own function, with the normal of the segment: the leaf at rest is the page.
  // Its front is the right page's marks, its back the next left page's; the face that looks away from the flame is lit through (paper).
  if (uLeafT.x > 0.5) {
    float hwL = uTent.z, DbL = uTentD, pbL = uTent.w;
    vec2 lp2 = p - uTent.xy;
    if (abs(lp2.x) < hwL * 1.08 && lp2.y > -0.01 && lp2.y < hwL * 1.2 + DbL + 0.03) {
      float bestV = 9.0, bestS = 0.0; vec2 bestT = vec2(1.0, 0.0);
      for (int k = 0; k < ${LEAF.N}; k++) {
        vec4 qx0 = uLx[k / 4], qz0 = uLz[k / 4], qx1 = uLx[(k + 1) / 4], qz1 = uLz[(k + 1) / 4];   // loop-index expressions only (WebGL 1 constant-index rule)
        int c0 = k - 4 * (k / 4), c1 = (k + 1) - 4 * ((k + 1) / 4);
        float x0 = c0 == 0 ? qx0.x : c0 == 1 ? qx0.y : c0 == 2 ? qx0.z : qx0.w;
        float z0 = c0 == 0 ? qz0.x : c0 == 1 ? qz0.y : c0 == 2 ? qz0.z : qz0.w;
        float x1 = c1 == 0 ? qx1.x : c1 == 1 ? qx1.y : c1 == 2 ? qx1.z : qx1.w;
        float z1 = c1 == 0 ? qz1.x : c1 == 1 ? qz1.y : c1 == 2 ? qz1.z : qz1.w;
        if (lp2.x >= min(x0, x1) - 0.6 * uPx && lp2.x <= max(x0, x1) + 0.6 * uPx) {
          float dxs = x1 - x0;
          float u = abs(dxs) > 1e-5 ? clamp((lp2.x - x0) / dxs, 0.0, 1.0) : 0.5;
          float s = (float(k) + u) / ${gf(LEAF.N)};
          float zz = mix(z0, z1, u);
          float v = (lp2.y - zz) / DbL;
          float cv = (1.0 - uLeafT.y) * 0.32 * pbL * smoothstep(0.80, 1.0, s) * (1.0 - smoothstep(0.0, 0.5, clamp(v, 0.0, 1.0)));   // the right page's curled corner lifts with the leaf
          v = (lp2.y - zz - cv) / DbL;
          if (v > ${gf(LEAF.INSET)} && v < ${gf(1 - LEAF.INSET)} && v < bestV) { bestV = v; bestS = s; bestT = normalize(vec2(dxs, z1 - z0) + vec2(1e-6, 0.0)); }
        }
      }
      if (bestV < 9.0) {
        vec2 n0 = vec2(-bestT.y, bestT.x);
        bool front = n0.y >= 0.0;
        vec3 nv = normalize(vec3(front ? n0 : -n0, 0.0));
        vec3 ldrL = vec3(fc.x - p.x, uFlame.w - uTent.y, (uCandle.y - uTent.y - 0.5 * DbL) * 3.0);
        float nearL = 0.05 / (dot(ldrL, ldrL) + 0.02);
        vec3 ldnL = normalize(ldrL);
        vec3 mkL = front ? pageInk(1.0, bestS, bestV, uPage2.z, 99.0, 1.0) : pageInk(-1.0, bestS, bestV, uPage2.w, 99.0, 1.0);
        mkL.x *= front ? 1.0 : 0.55;
        vec3 lc = paperShade(bestS, front ? 1.0 : -1.0, bestV, nv, ldnL, nearL, p, mkL);
        lc += vec3(1.0, 0.62, 0.30) * uFl.z * 1.6 * nearL * (0.25 + max(dot(-nv, ldnL), 0.0)) * vec3(0.78, 0.69, 0.52);   // the flame shining through the sheet
        float lcov = clamp((bestV - ${gf(LEAF.INSET)}) * DbL / uPx + 0.5, 0.0, 1.0) * clamp((${gf(1 - LEAF.INSET)} - bestV) * DbL / uPx + 0.5, 0.0, 1.0);
        // a soft shade where the leaf rises off the page, so it does not look pasted
        col = mix(col, lc, lcov);
      }
    }
  }
  // WR-1869 round 2 (owner Dec 2: "make the pen bolder"): the pen over the right page. Its nib is on the page where the ink is being laid
  // (uPen.xy, candle.js penPoint) and lifts in the hops between words; a soft shadow and the heel of the writing hand follow it, and
  // it leans a little further as the hand moves right (uPen2.y). It is eased in and out by candle.js studyAt, never a flash.
  if (uPen.z > 0.002) {
    float en = uPen.z, lift = uPen.w;
    vec2 sp = uPen.xy;                                           // where the nib touches the page
    vec2 tip = vec2(sp.x, sp.y + lift);
    vec2 ax = vec2(sin(uPen2.y), cos(uPen2.y)), pr = vec2(-ax.y, ax.x);   // along the barrel (up and to the right, away from the writer's hand), across it
    // its shadow on the page (softer the higher the pen is) and the heel of the writing hand resting below and to the right of the nib
    vec2 sb = sp + vec2(0.004, -0.003), sd = normalize(vec2(ax.x, ax.y * 0.32));
    float ds = length(p - sb - sd * clamp(dot(p - sb, sd), 0.0, 0.040));
    float shK = en / (1.0 + 80.0 * lift);
    col *= 1.0 - 0.30 * shK * exp(-pow(ds / (0.0042 + 0.9 * lift), 2.0));
    vec2 he = (p - (sp + vec2(0.040, -0.016))) / vec2(0.034, 0.011);
    col *= 1.0 - 0.13 * en * exp(-dot(he, he) * 1.4) * (0.55 + 0.45 * uPen2.x);
    vec2 q = p - tip;
    float al = dot(q, ax), ac = dot(q, pr);
    float LP = 0.115, hwA;
    // a fountain pen: a gold nib, a black grip, a gold ring, a lacquered barrel, a gold cap ring (zones along the axis, hw = half width)
    if (al < 0.017) hwA = 0.0041 * pow(max(al, 0.0) / 0.017, 0.75);
    else if (al < 0.042) hwA = 0.0041 + 0.0004 * (al - 0.017) / 0.025;
    else hwA = 0.0056 - 0.0005 * smoothstep(0.105, LP, al);
    if (al > -uPx && al < LP + uPx) {
      float pc = clamp((hwA - abs(ac)) / uPx + 0.5, 0.0, 1.0) * clamp(al / uPx + 0.5, 0.0, 1.0) * clamp((LP - al) / uPx + 0.5, 0.0, 1.0);
      vec3 base = vec3(0.20, 0.030, 0.040); float gold = 0.0;                 // the barrel: dark red lacquer
      if (al < 0.017) { base = vec3(0.86, 0.66, 0.26); gold = 1.0; if (abs(ac) < 0.00022 && al > 0.004) base *= 0.35; }   // the nib and its slit
      else if (al < 0.040) base = vec3(0.035, 0.032, 0.034);                  // the grip: black resin
      else if (al < 0.0455 || (al > 0.106 && al < 0.111)) { base = vec3(0.88, 0.68, 0.28); gold = 1.0; }   // gold rings
      else if (al > 0.111) base = vec3(0.04, 0.035, 0.036);
      float cs = clamp(ac / max(hwA, 1e-4), -1.0, 1.0);
      vec2 toF = normalize(fc - tip);
      float lamP = 0.25 + 0.75 * clamp(0.50 * sqrt(1.0 - cs * cs) + 0.70 * cs * dot(toF, pr), 0.0, 1.0);
      float hs = clamp(0.75 * dot(toF, pr), -0.75, 0.75);
      float spec = pow(max(1.0 - abs(cs - hs) * 2.2, 0.0), gold > 0.5 ? 3.0 : 7.0);
      vec3 pc3 = base * (AMB * 1.5 + FIRE * uFl.z * (0.18 + 1.5 * lamP)) + FIRE * uFl.z * spec * (gold > 0.5 ? vec3(1.0, 0.82, 0.45) * 0.85 : vec3(1.0, 0.85, 0.70) * 0.60);
      col = mix(col, pc3, pc * en);
    }
    float rq = dot(p - sp, p - sp);
    col += vec3(1.0, 0.78, 0.44) * en * uPen2.x * (0.20 * exp(-rq / 0.000045) + 0.05 * exp(-rq / 0.0009));   // a faint warm gleam where the ink leaves the nib
  }
  // The cup: glazed stoneware, speckled, with an unglazed foot and a handle away from the flame. Lit from behind and to
  // the left, so its left side glows, a glaze highlight runs down it, and the desk pool bounces warmth onto its base.
  // Inside: the tea, the flame mirrored in it, and a brown tide line on the inner wall where it stood higher (ringed).
  vec2 uc = p - uCup.xy;
  float cR = uCup.z, cH = uCup.w, ey = cR * 0.28;
  vec3 cl = normalize(vec3(fc.x - uCup.x, uFlame.w - uCup.y - 0.5 * cH, -(uCandle.y - uCup.y) * 3.0));
  vec2 hxz = normalize(vec2(cl.x, cl.z + 1.0));
  vec3 glaze = vec3(0.60, 0.60, 0.52) * (1.0 - 0.30 * smoothstep(0.88, 0.93, noise(p * 1500.0)));
  vec2 dcu = p - fc;
  float nearC = 0.05 / (dot(dcu, dcu) + 0.02);
  vec2 hp = (uc - vec2(cR * 1.02, cH * 0.52)) / vec2(0.020, 0.024);   // the handle
  float he = length(hp);
  if (uSprites < 0.5 && uc.x > cR * 0.85 && abs(he - 0.78) < 0.22 + uPx / 0.02) {
    float hcov = clamp((0.22 - abs(he - 0.78)) * 0.02 / uPx + 0.5, 0.0, 1.0);
    vec3 hc = glaze * (AMB * 1.2 + FIRE * uFl.z * (0.06 + 0.25 * nearC * max(hp.y / he, 0.0)));
    col = mix(col, hc, hcov);
  }
  float cnx = uc.x / cR;
  if (uSprites < 0.5 && abs(cnx) < 1.0 + uPx / cR) {
    float cs = sqrt(max(1.0 - cnx * cnx, 0.0));
    float yb = -ey * cs, ytF = cH - ey * cs, ytB = cH + ey * cs;
    float xcov = clamp((cR - abs(uc.x)) / uPx + 0.5, 0.0, 1.0);
    if (uc.y > yb - uPx && uc.y < ytF) {
      vec3 n = vec3(cnx, 0.0, cs);
      float lam = max(dot(n, cl), 0.0);
      float spec = pow(max(dot(vec2(cnx, cs), hxz), 0.0), 70.0);
      float hgt = (uc.y - yb) / cH;
      vec3 Lb = AMB * (1.2 + 0.4 * cs) + FIRE * uFl.z * (nearC * (0.15 + 2.4 * lam) + 0.08 + 0.10 * (1.0 - hgt) * (1.0 - hgt));
      vec3 body = (hgt < 0.10 ? vec3(0.46, 0.38, 0.29) : glaze) * Lb;   // the foot is bare clay
      body += FIRE * uFl.z * (0.55 * nearC * spec * smoothstep(0.08, 0.2, hgt) + 0.04 * pow(1.0 - cs, 3.0));
      col = mix(col, body, xcov * clamp((uc.y - yb) / uPx + 0.5, 0.0, 1.0));
    }
    float ce = length(vec2(cnx, (uc.y - cH) / ey));
    if (ce < 1.0 + uPx / ey) {
      vec3 open;
      if (ce > 0.86) {
        open = glaze * 1.15 * (AMB * 1.3 + FIRE * uFl.z * (0.10 + nearC * 0.9));   // the rim's lip catches the light
      } else {
        vec2 tiOld = vec2(cnx / 0.86, (uc.y - cH + 0.012) / (ey * 0.86));   // where the tea stood before
        vec2 ti = vec2(cnx / 0.86, (uc.y - cH + 0.021) / (ey * 0.86));      // QD7 fix 4: the level now sits lower
        float tea = step(length(ti), 1.0) * step(uc.y, cH + ey * 0.86 * sqrt(max(1.0 - (cnx / 0.86) * (cnx / 0.86), 0.0)));
        float wallH = (uc.y - (cH - 0.012)) / 0.024;
        open = glaze * 0.95 * (AMB * 1.1 + FIRE * uFl.z * (0.04 + 0.5 * nearC * smoothstep(0.3, -0.6, cnx)));
        // Tide line: a brown band where the tea stood higher, on a lighter inner glaze (QD 2026-10-27 fix 3: too faint to
        // read at 100 %).
        float tide = exp(-pow((length(ti) - 1.0 - 0.16) / 0.10, 2.0)) * step(1.0, length(ti));
        open = mix(open, open * vec3(0.42, 0.30, 0.20), tide);
        // The ring itself: a crisp 2 px dark line at the old level (geometry, not a blur), the glaze below it stained.
        float ringD = abs(length(tiOld) - 1.0) * ey * 0.86;
        float ring = clamp(1.0 - ringD / uPx, 0.0, 1.0) * (0.75 + 0.25 * noise(p * 900.0));
        open = mix(open, open * vec3(0.30, 0.20, 0.13), ring);
        open = mix(open, open * vec3(0.70, 0.60, 0.50), step(1.0, length(ti)) * step(length(tiOld), 1.0));
        if (tea > 0.0) {
          vec3 tcl = vec3(0.16, 0.07, 0.03) * (AMB * 1.2 + FIRE * uFl.z * 0.12);
          vec2 fh = vec2((cnx + 0.35) / 0.18, (ti.y - 0.45) / 0.22);
          tcl += FIRE * uFl.z * 0.45 * exp(-dot(fh, fh));             // the flame in the tea
          open = mix(open, tcl, smoothstep(1.0, 0.94, length(ti)));
        }
        open *= 0.85 + 0.15 * clamp(wallH, 0.0, 1.0);
      }
      col = mix(col, open, xcov * clamp((1.0 - ce) * ey / uPx + 0.5, 0.0, 1.0));
    }
  }
  // The pillar: brass dish, wax body glowing through near the rim, the molten pool with the flame's highlight.
  vec2 cp = p - uCandle.xy;
  float cr = uCandle.w, rim = uCandle.z, ry = cr * 0.20;
  // WR-1552 item 3 (owner Dec 2: the plate does not fit the candle): a chamberstick. A shallow brass saucer 2.0 candle
  // radii wide with a raised rim, a finger ring on the left, the pillar standing in a ring of pooled wax, and a contact
  // shadow on the desk (ao above). The saucer's top is an ellipse (hr x hry); its edge has a thickness (hth) that shows below.
  float hr = cr * 2.0, hry = 0.030, hth = 0.0075;
  vec2 hcn = vec2(uCandle.x, uCandle.y + 0.005);
  vec2 hs = (p - hcn) / vec2(hr, hry);
  float hd = length(hs);
  vec2 hs2 = (p - hcn + vec2(0.0, hth)) / vec2(hr, hry);
  float hd2 = length(hs2);
  vec2 lp = (p - vec2(hcn.x - hr - 0.003, hcn.y - 0.004)) / vec2(0.024, 0.0155);   // the finger ring
  float le = length(lp);
  if (abs(le - 0.75) < 0.25 + uPx / 0.0155 && lp.x < 0.55) {
    float lcov = clamp((0.25 - abs(le - 0.75)) * 0.0155 / uPx + 0.5, 0.0, 1.0);
    vec3 lb = vec3(0.50, 0.37, 0.15) * (AMB + FIRE * uFl.z * (0.30 + 0.30 * max(lp.y / le, 0.0)));
    col = mix(col, lb + FIRE * uFl.z * 0.20 * exp(-pow((lp.y / le - 0.8) / 0.2, 2.0)), lcov);
  }
  // WR-1873 (study audit Dec 2: "the saucer rim shows stair-step edges"): the coverage was (1 - hd) * hry / px, the distance in y only, so
  // along the ellipse's ends (where its edge runs up and down) a pixel's coverage jumped over a quarter of a pixel's width: stair steps. Now
  // the signed distance is (1 - hd) / |grad hd|, the same in every direction, and the band is drawn from a pixel inside the top's edge.
  float gw2 = length(hs2 / vec2(hr, hry)) / max(hd2, 1e-4);
  float gw1 = length(hs / vec2(hr, hry)) / max(hd, 1e-4);
  if (hd2 < 1.0 + 2.0 * uPx * gw2) {
    float cov2 = clamp((1.0 - hd2) / gw2 / uPx + 0.5, 0.0, 1.0);
    vec3 brass = vec3(0.46, 0.33, 0.13);
    if (hd >= 1.0 - 1.5 * uPx * gw1 && p.y < hcn.y) {
      // the saucer's edge below the rim: a band of brass, bright where it turns to the flame, dark under the lip
      float k = clamp((hcn.y - p.y) / hth, 0.0, 1.0);
      float sideLit = 0.55 + 0.45 * (1.0 - abs(hs.x));
      col = mix(col, brass * (AMB * 1.1 + FIRE * uFl.z * (0.10 + 0.22 * sideLit * (1.0 - 0.6 * k))) * (0.55 + 0.45 * (1.0 - k)), cov2);
    }
    if (hd < 1.0 + 2.0 * uPx * gw1) {
      float cov1 = clamp((1.0 - hd) / gw1 / uPx + 0.5, 0.0, 1.0);
      // WR-1873: the dotted pattern read as dirt (hard 160 x 420 cells): now long, soft brush marks and only a trace of fine grain, so the
      // brass reads as worn and polished.
      float pat = smoothstep(0.30, 0.80, 0.55 * noise(p * vec2(34.0, 120.0)) + 0.35 * noise(p * vec2(15.0, 52.0)) + 0.10 * noise(p * 700.0)) * 0.55;
      float lip = smoothstep(0.80, 0.90, hd) * (1.0 - smoothstep(0.96, 1.0, hd));              // the raised rim
      float well = 1.0 - smoothstep(0.74, 0.84, hd);                                             // the shallow well
      vec3 b = mix(vec3(0.46, 0.33, 0.13), vec3(0.20, 0.155, 0.09), 0.65 * pat * (1.0 - lip));
      vec2 hq = p - vec2(uCandle.x, uCandle.y);
      float near = exp(-dot(hq, hq) / 0.010);                                                    // lit by the glowing wax and the flame
      vec3 top = b * (AMB * 1.3 + FIRE * uFl.z * (0.20 + 0.9 * near)) * (0.75 + 0.35 * well);
      top += FIRE * uFl.z * 0.32 * lip * (0.5 + 0.5 * smoothstep(-0.2, 0.9, hs.y)) * (0.6 + 0.4 * noise(p * vec2(600.0, 90.0)));   // the rim catches the light, most on its far arc
      // the pillar stands in its own wax: a ring of cream wax with a rounded edge and a soft glow
      // WR-1868: the pool grows as the candle burns down (uMelt.y 0 at the start .. 1): the wax that left the pillar lies round its foot.
      vec2 wq = (p - vec2(uCandle.x, uCandle.y + 0.001)) / vec2(cr * (1.15 + 0.31 * uMelt.y), cr * (0.30 + 0.08 * uMelt.y));
      float wl = length(wq) + 0.10 * (noise(wq * 3.0 + 4.0) - 0.5);
      float wax = 1.0 - smoothstep(0.92, 1.0, wl);
      vec3 wc = vec3(0.90, 0.80, 0.62) * (AMB * 1.1 + FIRE * uFl.z * (0.35 + 0.8 * near)) * (0.75 + 0.35 * smoothstep(1.0, 0.45, wl));
      wc += FIRE * uFl.z * 0.12 * exp(-pow((wl - 0.85) / 0.10, 2.0));                           // the thin edge glows
      top = mix(top, wc, wax);
      col = mix(col, top, cov1);
    }
  }
  float nx = cp.x / cr;
  if (uSprites < 0.5 && abs(nx) < 1.0 && p.y > uCandle.y && p.y < rim) {
    vec3 wax = vec3(0.82, 0.75, 0.62);
    float side = sqrt(1.0 - nx * nx);
    vec3 c = wax * AMB * (0.55 + 0.45 * side) + wax * wallLight(vec2(p.x, rim)) * 0.12 * side;
    // Light scattered through the wax: bright just under the rim, more on the side the flame leans to.
    float lean = clamp(1.0 + 2.5 * uFl.w / cr * nx, 0.4, 2.2);
    c += vec3(1.0, 0.55, 0.22) * uFl.z * 0.85 * exp(-(rim - p.y) / 0.022) * lean * (0.6 + 0.4 * side);
    // Deeper scatter (QD 2026-10-25 fix 2): light carried down the wax fades over a few centimetres, so the body warms
    // gradually towards the flame end instead of a lit band over a flat base.
    c += vec3(1.0, 0.60, 0.30) * uFl.z * 0.10 * exp(-(rim - p.y) / 0.07) * (0.5 + 0.5 * side);
    // Rim glow (QD 2026-10-26 fix 4): the top few millimetres of the wall are thin wax around the pool, lit through.
    c += vec3(1.0, 0.62, 0.30) * uFl.z * 0.30 * exp(-(rim - p.y) / 0.005) * (0.4 + 0.6 * side);
    // One old drip down the left face (QD 2026-10-25 fix 2): a raised run of wax from the rim, narrowing as it wandered
    // down, ending in a round bead. Shaded as a small cylinder lit from the flame (above and to the right): a bright crest
    // and a gloss line on the flame side, a shadow edge on the far side; thin wax near the rim glows through.
    float dt = clamp((rim - p.y) / uDrip.y, 0.0, 1.0);
    float dxc = uDrip.x + 0.0016 * sin(dt * 6.0 + 1.3) * dt;
    float dw = uDrip.z * (1.0 - 0.30 * dt);
    vec2 bd = vec2(p.x - dxc, p.y - (rim - uDrip.y)) / uDrip.w;
    float run = p.y > rim - uDrip.y ? abs(p.x - dxc) / dw : 9.0;
    float dm = min(run, length(bd));
    float dcov = clamp((1.0 - dm) * dw / uPx + 0.5, 0.0, 1.0);
    if (dcov > 0.0) {
      bool onRun = run < length(bd);
      float du = clamp(onRun ? (p.x - dxc) / dw : bd.x / max(length(bd), 1e-4), -1.0, 1.0);
      float dh = sqrt(max(1.0 - dm * dm, 0.0));
      float up = onRun ? 0.0 : bd.y / max(length(bd), 1e-4);         // the bead's top faces the flame
      vec3 dc = c * (1.12 + 0.30 * du + 0.12 * up) * (0.84 + 0.16 * smoothstep(-0.95, -0.55, du));
      dc += vec3(1.0, 0.86, 0.66) * uFl.z * 0.22 * dh * exp(-pow((du - 0.40) / 0.22, 2.0));
      dc += vec3(1.0, 0.55, 0.22) * uFl.z * (0.25 * exp(-(rim - p.y) / 0.015) + 0.05 * dh);   // thin wax glows through
      c = mix(c, dc, dcov);
    }
    col = c;
  }
  vec2 pe = vec2(cp.x / cr, (p.y - rim) / ry);
  if (uSprites < 0.5 && dot(pe, pe) < 1.0) {
    // The top (QD 2026-10-26 fix 4): a glowing wall of solid wax around a recessed molten pool. The far inner wall faces
    // the flame and the near lip is thin wax lit through; the pool is clear liquid over the darker wax below, its glossy
    // surface mirrors the flame (moves with it). The pool's edge wanders a little, as a burnt rim does (static noise).
    float lip = smoothstep(0.75, 1.0, length(pe));
    vec3 wall = mix(vec3(1.0, 0.66, 0.34), vec3(0.95, 0.74, 0.50), lip) * uFl.z * (0.80 + 0.20 * max(pe.y, 0.0));
    vec2 pq = vec2(cp.x / cr, (p.y - rim + 0.10 * ry) / ry);
    float pr = 0.84 + 0.03 * (noise(pq * 4.0 + 7.3) - 0.5);
    float pin = clamp((pr - length(pq)) * ry / uPx * 0.7 + 0.5, 0.0, 1.0);
    vec3 pool = vec3(0.78, 0.45, 0.18) * uFl.z * (0.42 + 0.18 * (1.0 - length(pq) / pr));
    pool += vec3(1.0, 0.70, 0.40) * uFl.z * 0.16 * smoothstep(0.55, 1.0, length(pq) / pr);   // glow up through the edge
    vec2 hl = vec2((cp.x - uFl.w) / 0.007, (p.y - rim - ry * 0.05) / 0.0035);
    pool += vec3(1.0, 0.90, 0.70) * 0.9 * uFl.z * exp(-dot(hl, hl));
    col = mix(wall, pool, pin);
  }
  // The baked pillar (QD 2026-11-03 fix 1, props/pillar_*.png): body, drip and the top with its pool come from the sprite;
  // light carried through the wax is added by height below the rim, the pool face glows from within. Wick and flame follow.
  if (uSprites > 0.5) {
    // WR-1868: the burn. The unburnt top (the rim, the pool and the wick: the sprite rows within 0.03 of the rim) is drawn uMelt.x lower;
    // the body below keeps its own rows, so the old drip is cut off by the new rim as the candle burns down past it.
    float ysrc = p.y + (p.y > rim - 0.030 ? uMelt.x : 0.0);
    vec2 pq2 = (vec2(p.x, ysrc) - uPillarS.xy) / uPillarS.z + 0.5;
    if (pq2.x > 0.0 && pq2.x < 1.0 && pq2.y > 0.0 && pq2.y < 1.0) {
      vec4 c4 = texture2D(uPillarC, pq2);
      vec3 n = normalize(texture2D(uPillarN, pq2).rgb * 2.0 - 1.0);
      float side = clamp(n.z, 0.0, 1.0);
      float topF = smoothstep(0.55, 0.85, n.y);                 // the pool face looks up at the flame
      float lean = clamp(1.0 + 2.5 * uFl.w / cr * n.x, 0.4, 2.2);
      float dr = max(rim - p.y, 0.0);
      vec3 wc = c4.rgb * AMB * 0.62 * (0.55 + 0.45 * side) + c4.rgb * wallLight(vec2(p.x, rim)) * 0.12 * side;   // WR-1873: less cool ambient, the warmth comes from inside
      wc += vec3(1.0, 0.55, 0.22) * uFl.z * 0.85 * exp(-dr / 0.022) * lean * (0.6 + 0.4 * side);
      wc += c4.rgb * vec3(1.0, 0.60, 0.30) * uFl.z * (0.55 * exp(-dr / 0.09) + 0.12) * (0.5 + 0.5 * side);   // the whole body glows warm, brightest at the rim
      wc += vec3(1.0, 0.62, 0.30) * uFl.z * 0.30 * exp(-dr / 0.005) * (0.4 + 0.6 * side);
      // WR-1873 (study audit Dec 2: "the candle body is darker than the wall behind it"; the wax is 1-3 cm from the flame, so it should
      // be the brightest surface after the flame): wax is translucent, so the flame lights it from inside. Light reaches a point of the
      // front face by its distance to the flame's centre (inverse square, the same fall-off as the desk), warm and strongest on thin wax:
      // the silhouette edges (side -> 0) and the top few centimetres. The window side keeps a dim cool fill so the form turns.
      vec3 lw = vec3(fc.x - p.x, fc.y - p.y, -cr * side);
      float trans = ${gf(WAX_TRANS)} / (dot(lw, lw) + 0.0030);
      wc += c4.rgb * vec3(1.0, 0.64, 0.34) * uFl.z * (trans * (0.65 + 1.1 * pow(1.0 - side, 1.5)) + 0.05);
      wc += c4.rgb * vec3(0.20, 0.28, 0.46) * 0.16 * smoothstep(0.1, 0.9, -n.x) * (1.0 - 0.7 * exp(-dr / 0.05));
      // WR-1881: the glass rims the pillar's window side with a thin cool line, where the surface turns away; the sideways part counts six-fold.
      vec2 wdir = normalize(vec2(6.0 * (0.5 * (uWin.x + uWin.z) - uCandle.x), 0.45));
      wc += spillLit(c4.rgb, uSpill * SPILL_RIM * pow(1.0 - side, 1.3) * smoothstep(0.10, 0.70, dot(normalize(n.xy + vec2(1e-4)), wdir)));
      // WR-1868: the drips that have run down the pillar since the start (candle.js dripsAt): a ridge of wax from its start at the lip
      // down to a bead; liquid ones shine and glow, set ones are plain cream. The rim cuts them off as it burns past.
      for (int i = 0; i < ${DRIPS.MAX}; i++) {
        vec4 dd = uDr[i];
        // a drip leaves the pool over the lip: its top is the front edge of the rim's ellipse at its x (0.0215 below the rim at the middle)
        float lipY = 0.0215 * sqrt(max(1.0 - dd.x * dd.x, 0.0));
        if (dd.w > 0.0 && p.y < rim - lipY + 0.002) {
          float top = rim + uMelt.x - dd.z - lipY, ww = dd.w, yF = top - dd.y;
          float tt = clamp((top - p.y) / max(dd.y, 1e-4), 0.0, 1.0);
          float dcx = uCandle.x + dd.x * cr + 0.0014 * sin(tt * 5.0 + dd.x * 9.0) * tt;
          float dw2 = ww * (1.0 - 0.30 * tt);
          vec2 bd2 = vec2(p.x - dcx, p.y - yF) / (1.55 * ww);
          float rn = p.y > yF ? abs(p.x - dcx) / dw2 : 9.0;
          float dm2 = min(rn, length(bd2));
          float dcov2 = clamp((1.0 - dm2) * dw2 / uPx + 0.5, 0.0, 1.0) * step(p.y, top + uPx);
          if (dcov2 > 0.0) {
            float du2 = clamp(rn < length(bd2) ? (p.x - dcx) / dw2 : bd2.x / max(length(bd2), 1e-4), -1.0, 1.0);
            float dh2 = sqrt(max(1.0 - dm2 * dm2, 0.0));
            vec3 dcl = wc * (1.10 + 0.26 * du2) * (0.84 + 0.16 * smoothstep(-0.95, -0.55, du2));
            dcl += vec3(1.0, 0.86, 0.66) * uFl.z * 0.22 * dh2 * exp(-pow((du2 - 0.40) / 0.22, 2.0)) * (1.0 + 0.8 * (1.0 - uDrS[i]));
            dcl += vec3(1.0, 0.55, 0.22) * uFl.z * 0.18 * (1.0 - uDrS[i]) * dh2;   // still liquid: it glows from within
            wc = mix(wc, dcl, dcov2);
          }
        }
      }
      vec3 poolc = c4.rgb * vec3(1.0, 0.55, 0.22) * uFl.z * 1.1;
      vec3 sh = normalize(vec3(fc.x - p.x, fc.y - p.y, 0.15));
      poolc += vec3(1.0, 0.90, 0.70) * 0.9 * uFl.z * pow(max(dot(n, normalize(sh + vec3(0.0, 0.0, 1.0))), 0.0), 60.0);
      col = mix(col, mix(wc, poolc, topF), c4.a);
    }
  }
  // The wick: dark, curling slightly with the flame, its tip glowing.
  float fb = uFlame.x, fh = uFlame.y;
  float wx = uCandle.x + 0.25 * uFl.x * clamp((p.y - rim) / (fb + 0.006 - rim), 0.0, 1.0);
  if (abs(p.x - wx) < 0.0011 && p.y > rim - ry * 0.3 && p.y < fb + 0.006) {
    col = mix(vec3(0.04, 0.03, 0.02), vec3(0.9, 0.35, 0.08), smoothstep(fb - 0.002, fb + 0.006, p.y));
  }
  // The flame: a teardrop that leans with the tip offset, blue at the base, a dark inner cone over the wick,
  // a yellow-white luminous body and an orange tip that fades out.
  float s = (p.y - fb) / fh;
  if (s > -0.08 && s < 1.0) {
    float sc = clamp(s, 0.0, 1.0);
    float hw = uFlame.z * 2.1 * uFl2.y * sqrt(sc + 0.02) * pow(1.0 - sc, 1.1);
    if (s < 0.0) hw = uFlame.z * 0.30 * sqrt(max(0.0, 1.0 - (s / 0.08) * (s / 0.08)));
    // WR-1860: the lean (tip offset, rising as sc^2) plus a bow that is 0 at the base and the tip and largest mid-height, so
    // the body bends instead of sliding as one rigid shape.
    float q = abs(p.x - uCandle.x - uFl.x * sc * sc - uFl2.x * sin(3.14159 * sc)) / max(hw, 1e-4);
    float body = 1.0 - smoothstep(0.70, 1.0, q);
    if (body > 0.0) {
      vec3 outer = vec3(1.0, 0.52, 0.16) * 1.3;
      vec3 core = vec3(1.0, 0.93, 0.74) * 2.0;
      vec3 fcol = mix(outer, core, (1.0 - smoothstep(0.35, 0.80, q)) * smoothstep(0.04, 0.20, s) * (1.0 - smoothstep(0.55, 0.92, s)));
      fcol *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.32, s)) * (1.0 - smoothstep(0.15, 0.45, q));   // non-luminous cone
      float blue = (1.0 - smoothstep(0.06, 0.24, s)) * smoothstep(0.25, 0.85, q);
      fcol = mix(fcol, vec3(0.22, 0.32, 0.95) * 0.9, blue);
      float fa = body * (1.0 - smoothstep(0.72, 1.0, s)) * mix(1.0, 0.55, blue);
      col = col * (1.0 - 0.7 * fa) + fcol * uFl.z * fa;
    }
  }
  // Baked props (QD10 fix 2, CEO Oct 29 route): the kit's cup and open book rendered offline, relit here from the flame
  // through their normal maps, so the flicker reaches them. Soft contact shade on the desk under each, then the sprite.
  if (uSprites > 0.5) {
    for (int k = 0; k < 1; k++) {
      vec4 S = uCupS;
      vec2 q = (p - S.xy) / S.z + 0.5;
      // The saucer on the table: a tight dark contact line under its rim and a broad soft shade that falls away from the
      // candle (to the right); and a faint warm reflection of the glaze in the satin finish below it.
      float yb = S.y - 0.30 * S.z;
      float under = exp(-pow((p.x - S.x) / (0.34 * S.z), 2.0) - pow((p.y - yb) / (0.040 * S.z), 2.0));
      float soft = exp(-pow((p.x - S.x - 0.05 * S.z) / (0.50 * S.z), 2.0) - pow((p.y - yb + 0.010) / (0.10 * S.z), 2.0));
      col *= (1.0 - 0.70 * under) * (1.0 - 0.40 * soft);
      float rb = yb - p.y;
      col += vec3(0.60, 0.55, 0.47) * (AMB * 0.8 + FIRE * uFl.z * 0.10 + 1.5 * sideFill(p)) * 0.30 * step(0.0, rb) * exp(-rb / 0.011 - pow((p.x - S.x) / (0.30 * S.z), 2.0));
      // WR-1866 (owner Dec 2: the steam can be more defined): three thin strands rise from the tea, each a ribbon that starts narrow
      // and sharp, widens and fades as it climbs, its sideways position and its thickness carried up from what the tea released
      // earlier (candle.js steamAt: no phase, nothing that wraps). The flame's side of each ribbon is the brighter one.
      vec2 sp = vec2(p.x - uCup.x, p.y - (uCup.y + uCup.w - 0.004));
      if (sp.y > 0.0 && sp.y < ${gf(STEAM_H)} && abs(sp.x) < 0.08) {
        float hh = sp.y / ${gf(STEAM_H)}, st = 0.0;
        for (int w = 0; w < 3; w++) {
          float cx = (float(w) - 1.0) * 0.011 * (1.0 - 0.3 * hh) + hat8(uStX[2 * w], uStX[2 * w + 1], hh * 7.0) * (0.35 + 1.15 * hh);
          float dx = (sp.x - cx) / (0.0042 + 0.0105 * hh);
          float dens = mix(0.40, 1.0, hat4(uStD[w], hh * 3.0));
          st += exp(-dx * dx) * dens * (0.78 + 0.30 * clamp(-dx, -1.0, 1.0)) * smoothstep(0.0, 0.05, hh) * (1.0 - smoothstep(0.30, 1.0, hh));
        }
        col += (AMB * 0.9 + FIRE * uFl.z * 0.13 + sideFill(p)) * 1.05 * min(st, 1.3);
      }
      if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
        vec4 c4 = texture2D(uCupC, q);
        vec3 n = texture2D(uCupN, q).rgb * 2.0 - 1.0;
        n = normalize(n);
        vec3 ld = vec3(fc.x - p.x, fc.y - p.y, -(uCandle.y - S.y + 0.30 * S.z) * 3.0);
        float d2s = dot(ld, ld);
        ld = normalize(ld);
        float lam = max(dot(n, ld), 0.0);
        float nearS = 0.05 / (d2s + 0.02);
        vec3 hv = normalize(ld + vec3(0.0, 0.0, 1.0));
        float spc = pow(max(dot(n, hv), 0.0), 40.0);
        vec3 lit = c4.rgb * (AMB * (1.3 + 0.4 * n.z) + FIRE * uFl.z * (nearS * (0.15 + 2.4 * lam) + 0.06) + 1.8 * sideFill(p)) * 0.9;
        lit += FIRE * uFl.z * 0.35 * nearS * spc;
        col = mix(col, lit, c4.a);
      }
    }
  }
  col += motes(p, fc);
  // Halo: smooth radial falloff only (L-0021: no sparkle dots, no ghost bands).
  vec2 dh = p - fc;
  float r2 = dot(dh, dh);
  col += FIRE * uFl.z * (0.20 * exp(-r2 / 0.0010) + 0.06 * exp(-r2 / 0.018));
  // WR-1879 (audit: the grade was a 0.12 vignette and +-1/255 noise, nothing else): the camera's finish. A wide veiling glare round the
  // flame (about 200 px, 7 % of its brightness, which also lifts the blacks next to it), a real vignette, the filmic shoulder and
  // toe, then film noise, strongest in the shadows. The wall's and the window's softness (about 1.5 px) sits in plasterPhoto and blurBg.
  col += vec3(1.0, 0.74, 0.46) * uFl.z * BLOOM * exp(-sqrt(r2) / BLOOM_R);
  vec2 v = vUv - 0.5;
  col *= 1.0 - VIGNETTE * dot(v, v);
  col = filmic(col);
  float lm = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float tri = hash2(gl_FragCoord.xy + uGrain * 917.0) + hash2(gl_FragCoord.yx + uGrain * 613.0 + 11.7) - 1.0;   // triangular, std 0.408
  col += tri * (FILM_NOISE / 0.408) * sqrt(uPx * 1080.0) * mix(1.0, 0.40, smoothstep(0.12, 0.60, lm));   // sqrt: a canvas drawn at 0.6 is stretched, which softens its noise
  gl_FragColor = vec4(col, 1.0);
}`;

// W46 test switch, for measure.mjs --query only: ?gpudebug=nobg,nodrops,nocomp skips that whole pass so the GPU cost of
// each can be read off (the composite is then the plain page minus the other two). Without the query nothing changes.
const DEBUG_PARTS = ['nobg', 'nodrops', 'nocomp'];
const debugOff = new Set((new URLSearchParams(location.search).get('gpudebug') || '').split(',').filter((w) => DEBUG_PARTS.includes(w)));

// WR-1881 test switch: ?spill=0 draws the room without the cool spill (study_window_test.mjs). Without the query nothing changes.
let SPILL_ON = new URLSearchParams(location.search).get('spill') !== '0';
let boltNow = 0;   // the last frame's lightning glow (health().bolt)

const candle = createCandle('candlelit-study');
let L = layout(16 / 9);
const winAspect = (l) => (l.win.x1 - l.win.x0) / (l.win.top - l.win.sill);
// The window is only part of the view (0.58 of its height): drop size and landing rate from studyRain (candle.js).
const winH = L.win.top - L.win.sill;
const sim = createRain(Object.assign({ seed: 'candlelit-study', t0: startOffset(location.search), aspect: winAspect(L) },
  studyRain(winH, PX)));
sim.warm(15);   // the glass is already wet at the first frame
const grain = rng('candlelit-study-grain');
const insts = new Float32Array(sim.maxPrims * FLOATS_PER_INSTANCE);
const moteW = new Float32Array(4 * MOTES.LAYERS), moteE = new Float32Array(4 * MOTES.LAYERS);
const steamX = new Float32Array(STEAM.STRANDS * STEAM.N), steamD = new Float32Array(STEAM.STRANDS * 4);
const dripV = new Float32Array(4 * DRIPS.MAX), dripS = new Float32Array(DRIPS.MAX);   // WR-1868 uniforms
const leafX = new Float32Array(16), leafZ = new Float32Array(16);                      // WR-1869 leaf cross section (4 vec4 each)
const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;   // WR-1869: no flying leaf, the pages swap under a slow dip
const POEM_UNIT = 9;   // WR-1869: after the plaster map's unit 8
let last = candle.at(0);
let mapDrawn = false;   // whether the last composite draw used the photographic map (loaded is not yet drawn)
window.WA_STUDY = { candle, layout, stats: () => sim.stats(), beads: () => sim.beads(), instanced: null,
  setSpill(on) { SPILL_ON = !!on; } };   // WR-1881 test hook (see SPILL_ON)

run({
  canvas: document.getElementById('scene'),
  layers: {},   // the exterior's clocks are in exterior.js (several waves per layer), not one wrapped phase each
  init(ctx) {
    const gl = ctx.gl;
    const pBg = program(gl, FULLSCREEN_VS, BG_FS);
    const pDrop = program(gl, DROP_VS, DROP_FS);
    const mapOk = plasterSupported(gl);
    const poemsOk = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > POEM_UNIT;   // WR-1869: a tenth sampler would not link on a 9-unit device: the pages stay blank
    const pComp = program(gl, FULLSCREEN_VS, withPlaster((poemsOk ? '#define POEM_MAP\n' : '') + COMP_FS, mapOk));
    const tri = fullscreenTriangle(gl);
    const bg = renderTarget(gl, 1, 1), hRT = renderTarget(gl, 1, 1);
    const inst = ctx.version === 2
      ? { draw: (m, f, c, n) => gl.drawArraysInstanced(m, f, c, n), div: (l, d) => gl.vertexAttribDivisor(l, d) }
      : (() => {
        const e = gl.getExtension('ANGLE_instanced_arrays');
        return e && { draw: (m, f, c, n) => e.drawArraysInstancedANGLE(m, f, c, n), div: (l, d) => e.vertexAttribDivisorANGLE(l, d) };
      })();
    window.WA_STUDY.instanced = !!inst;
    const corners = gl.createBuffer(), ibo = gl.createBuffer(); glCount.buffers += 2;
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ARRAY_BUFFER, insts.byteLength, gl.DYNAMIC_DRAW);
    const locs = ['aAxis', 'aShape', 'aParam'].map((a) => gl.getAttribLocation(pDrop.prog, a));
    const ext = ctx.version === 2 ? null : gl.getExtension('EXT_blend_minmax');
    const MAX = ctx.version === 2 ? gl.MAX : ext ? ext.MAX_EXT : 0;
    // Baked prop sprites (props/*.png): colour+alpha and normal for the cup and the pillar (the open book is drawn, WR-1552).
    const sprites = {};
    let spritesReady = 0;
    const SPRITE_FILES = { cupC: 'cup_color', cupN: 'cup_normal', pillarC: 'pillar_color', pillarN: 'pillar_normal' };
    for (const name in SPRITE_FILES) {
      const tex = gl.createTexture(); glCount.textures++;
      sprites[name] = tex;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
      const img = new Image();
      img.onload = () => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        spritesReady++;
      };
      img.src = new URL('props/' + SPRITE_FILES[name] + '.png', import.meta.url).href;
    }
    // The photographic plaster map (WR-1552), after page load; the wall stays procedural until and unless it arrives.
    const plaster = mapOk ? loadPlaster(gl, new URL(PLASTER_URL, import.meta.url).href) : null;
    if (plaster) glCount.textures++;
    // WR-1869 round 2: the poems (poems.json, edit freely) are laid out and rasterised once into one atlas texture (hand.js); until
    // it arrives, and if it cannot (no file, too few texture units), the pages stay blank and the pen stays away (candle.js studyAt).
    const poemTex = poemsOk ? gl.createTexture() : null;
    if (poemTex) {
      glCount.textures++;
      gl.bindTexture(gl.TEXTURE_2D, poemTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
      Promise.resolve().then(() => fetch(new URL('poems.json', import.meta.url).href)).then((r) => r.json()).then((j) => {
        if (!gl.isTexture(poemTex)) return;
        const atlas = buildAtlas(setPoems(j.poems).map(rasterPoem));
        gl.bindTexture(gl.TEXTURE_2D, poemTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.w, atlas.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        window.WA_STUDY.poems = j.poems.length;
      }).catch((e) => { window.WA_STUDY.poemError = String(e); });
    }
    window.WA_STUDY.plaster = plaster;
    mapDrawn = false;   // a rebuilt scene has drawn nothing yet
    let W = 1, Hh = 1, hw = 1, hh = 1;
    return {
      resize(w, h) {
        W = w; Hh = h;
        L = layout(w / h);
        sim.setAspect(winAspect(L));
        hw = Math.max(1, Math.ceil((L.win.x1 - L.win.x0) * h));   // the drop target matches the window's pixels
        hh = Math.max(1, Math.ceil((L.win.top - L.win.sill) * h));
        bg.resize(Math.ceil(hw / 3), Math.ceil(hh / 3));           // the exterior is out of focus anyway
        hRT.resize(hw, hh);
      },
      frame(f) {
        sim.step(f.dt);
        // WR-1874: the walls and the desk answer the flame. candle.at(t) is random access, so the flame's light is averaged
        // over the last 0.3 s (its 10 Hz puff is gone, 0.3-3 Hz sway, drift and drafts stay) and read as a few percent of the
        // room's soft light. Read before last = candle.at(f.t): at() hands back one shared object.
        let rb = 0;
        for (const lag of ROOM.TAPS) rb += candle.at(f.t - lag).bright;
        const room = Math.min(ROOM.MAX, Math.max(ROOM.MIN, 1 + ROOM.GAIN * (rb / ROOM.TAPS.length - 1)));
        last = candle.at(f.t);
        const aspect = W / Hh, wa = winAspect(L);
        // WR-1880: the lights outside and the lightning (exterior.js, random access in t; steady and dark in reduced motion).
        const bl = bokehLevels(f.t, REDUCED), bolt = boltAt(f.t, REDUCED);
        boltNow = bolt.a;
        // (1) exterior
        bg.bind();
        if (!debugOff.has('nobg')) {
          gl.useProgram(pBg.prog);
          gl.uniform4f(pBg.loc('uBokI'), bl[0], bl[1], bl[2], bl[3]);
          gl.uniform3f(pBg.loc('uBolt'), bolt.a, bolt.fx, bolt.fy);
          gl.uniform1f(pBg.loc('uAspect'), wa);
          const ex = exteriorPhases(f.t);   // double time wrapped per wave (WR-1876: no exterior cycle within 10 h)
          gl.uniform3f(pBg.loc('uSkyF'), ex.sky[0], ex.sky[1], ex.sky[2]);
          gl.uniform4f(pBg.loc('uSwayF'), ex.sway[0], ex.sway[1], ex.sway[2], ex.sway[3]);
          gl.uniform4f(pBg.loc('uFallF'), ex.fall[0], ex.fall[1], ex.fall[2], ex.fall[3]);
          gl.uniform4f(pBg.loc('uFallK'), FALL_K[0], FALL_K[1], FALL_K[2], FALL_K[3]);
          tri.draw();
        }
        // (2) drop heights
        hRT.bind();
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const n = inst && !debugOff.has('nodrops') ? sim.fill(insts) : 0;
        if (n > 0) {
          gl.enable(gl.BLEND);
          if (MAX) gl.blendEquation(MAX); else gl.blendEquation(gl.FUNC_ADD);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.useProgram(pDrop.prog);
          gl.uniform1f(pDrop.loc('uAspect'), wa);
          gl.bindBuffer(gl.ARRAY_BUFFER, corners);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, ibo);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, insts.subarray(0, n * FLOATS_PER_INSTANCE));
          const stride = FLOATS_PER_INSTANCE * 4;
          locs.forEach((l, i) => {
            gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, stride, 16 * i); inst.div(l, 1);
          });
          inst.draw(gl.TRIANGLE_STRIP, 0, 4, n);
          locs.forEach((l) => { inst.div(l, 0); gl.disableVertexAttribArray(l); });
          gl.blendEquation(gl.FUNC_ADD);
          gl.disable(gl.BLEND);
        }
        // (3) composite
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, W, Hh);
        if (debugOff.has('nocomp')) return;
        gl.useProgram(pComp.prog);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, bg.tex);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, hRT.tex);
        gl.uniform1i(pComp.loc('uBg'), 0);
        gl.uniform1i(pComp.loc('uH'), 1);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sprites.cupC);
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, sprites.cupN);
        gl.uniform1i(pComp.loc('uCupC'), 2); gl.uniform1i(pComp.loc('uCupN'), 3);
        gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, sprites.pillarC);
        gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, sprites.pillarN);
        gl.uniform1i(pComp.loc('uPillarC'), 4); gl.uniform1i(pComp.loc('uPillarN'), 5);
        gl.uniform1f(pComp.loc('uSprites'), spritesReady === 4 ? 1 : 0);
        if (plaster) {
          gl.activeTexture(gl.TEXTURE0 + PLASTER_UNIT); gl.bindTexture(gl.TEXTURE_2D, plaster.tex);
          gl.uniform1i(pComp.loc('uPlaster'), PLASTER_UNIT);
          gl.uniform1f(pComp.loc('uPlasterOn'), plaster.ready ? 1 : 0);
        }
        // Sprite centres: the saucer's front edge on the cup's base line, the book's front edge on the old book's.
        gl.uniform4f(pComp.loc('uCupS'), L.sprites.cup.x, L.sprites.cup.y, L.sprites.cup.w, 0);
        gl.uniform4f(pComp.loc('uPillarS'), L.sprites.pillar.x, L.sprites.pillar.y, L.sprites.pillar.w, 0);
        gl.uniform2f(pComp.loc('uHTexel'), 1 / hw, 1 / hh);
        gl.uniform1f(pComp.loc('uAspect'), aspect);
        gl.uniform1f(pComp.loc('uWinAspect'), wa);
        gl.uniform1f(pComp.loc('uSpring'), L.win.spring);
        gl.uniform1f(pComp.loc('uDesk'), L.desk);
        // WR-1868: the burn. The rim and the flame drop together (the flame stays at the wick); the shadow on the desk shrinks with them.
        const drop = meltDrop(f.t);
        gl.uniform1f(pComp.loc('uShadowR'), deskShadowR(L, drop));
        gl.uniform1f(pComp.loc('uGrain'), grain.next());
        gl.uniform1f(pComp.loc('uRoom'), room);
        gl.uniform1f(pComp.loc('uSpill'), SPILL_ON ? spillLevel(f.t, REDUCED) * (1 + 1.6 * bolt.a) : 0);   // WR-1881: its own flicker, up a little with the lightning
        gl.uniform1f(pComp.loc('uPx'), 1 / Hh);
        gl.uniform4f(pComp.loc('uWin'), L.win.x0, L.win.sill, L.win.x1, L.win.top);
        gl.uniform4f(pComp.loc('uCandle'), L.candle.x, L.candle.base, L.candle.top - drop, L.candle.r);
        // len stretches the flame and thins it (volume roughly kept).
        const fh = L.flame.h * last.len, fw = 0.5 * L.flame.w / Math.sqrt(last.len);
        gl.uniform4f(pComp.loc('uFlame'), L.flame.base - drop, fh, fw, L.flame.base - drop + 0.4 * fh);
        gl.uniform4f(pComp.loc('uMelt'), drop, poolAt(f.t), 0, 0);
        const dr = dripsAt(candle.key, f.t);
        for (let i = 0; i < DRIPS.MAX; i++) {
          const d = dr[i] || { nx: 0, len: 0, drop: 0, w: 0, solid: 1 };
          dripV.set([d.nx, d.len, d.drop, d.w], 4 * i); dripS[i] = d.solid;
        }
        gl.uniform4fv(pComp.loc('uDr'), dripV);
        gl.uniform1fv(pComp.loc('uDrS'), dripS);
        // WR-1869: the open book's clock (candle.js studyAt): the pencil's marks, the turning leaf, the pencil itself.
        const bk = studyAt(candle.key, f.t, REDUCED);
        if (poemTex) {
          gl.activeTexture(gl.TEXTURE0 + POEM_UNIT); gl.bindTexture(gl.TEXTURE_2D, poemTex);
          gl.uniform1i(pComp.loc('uPoem'), POEM_UNIT);
        }
        gl.uniform4f(pComp.loc('uPage'), bk.leftId, bk.rightId, bk.prog, bk.freshSpan);
        gl.uniform4f(pComp.loc('uPage2'), 0, bk.fade, bk.frontId, bk.backId);
        gl.uniform4f(pComp.loc('uLeafT'), bk.turning ? 1 : 0, bk.e, 0, 0);
        if (bk.turning) {
          const lf = leafPoly(bk.e, L.tent.hw, L.tent.h);
          for (let i = 0; i < 16; i++) { leafX[i] = lf.xs[i]; leafZ[i] = lf.zs[i]; }
          gl.uniform4fv(pComp.loc('uLx'), leafX);
          gl.uniform4fv(pComp.loc('uLz'), leafZ);
        }
        const pp = penPoint(bk.pen, L.tent);
        gl.uniform4f(pComp.loc('uPen'), pp.x, pp.y, bk.pen.on, bk.pen.lift);
        gl.uniform4f(pComp.loc('uPen2'), bk.pen.down, 0.55 + 0.25 * bk.pen.a, 0, 0);   // the pen leans a little further as the hand moves right
        gl.uniform4f(pComp.loc('uFl'), last.tipX * SCALE, last.len, last.bright, last.waxX * SCALE);
        gl.uniform2f(pComp.loc('uFl2'), last.curl * SCALE, last.wide);
        gl.uniform4f(pComp.loc('uBooks'), L.books.x0, L.books.y0, L.books.x1, L.books.y1);
        gl.uniform4f(pComp.loc('uCup'), L.cup.x, L.cup.base, L.cup.r, L.cup.h);
        gl.uniform4f(pComp.loc('uTent'), L.tent.x, L.tent.y0, L.tent.hw, L.tent.h);
        gl.uniform1f(pComp.loc('uTentD'), L.tent.dd);
        const st = steamAt(candle.key, f.t);   // WR-1866: sideways offsets and densities of the steam strands, from the delayed noise (no phase)
        steamX.set(st.x); steamD.set(st.d);
        gl.uniform4fv(pComp.loc('uStX'), steamX);
        gl.uniform4fv(pComp.loc('uStD'), steamD);
        gl.uniform4f(pComp.loc('uDrip'), L.drip.x, L.drip.len, L.drip.w, L.drip.bead);
        const ms = motesAt(candle.key, f.t);
        gl.uniform3f(pComp.loc('uMoteCell'), MOTES.CELL[0], MOTES.CELL[1], MOTES.CELL[2]);
        ms.forEach((m, i) => { moteW.set([m.wx, m.wy, 0, 0], 4 * i); moteE.set([m.e1x, m.e1y, m.e2x, m.e2y], 4 * i); });
        gl.uniform4fv(pComp.loc('uMoteW'), moteW);
        gl.uniform4fv(pComp.loc('uMoteE'), moteE);
        tri.draw();
        mapDrawn = !!(plaster && plaster.ready);
        gl.activeTexture(gl.TEXTURE0);
      },
      dispose() {
        tri.dispose(); bg.dispose(); hRT.dispose();
        for (const k in sprites) { gl.deleteTexture(sprites[k]); glCount.textures--; }
        if (plaster) { plaster.disposed = true; gl.deleteTexture(plaster.tex); glCount.textures--; }
        gl.deleteBuffer(corners); gl.deleteBuffer(ibo); glCount.buffers -= 2;
        gl.deleteProgram(pBg.prog); gl.deleteProgram(pDrop.prog); gl.deleteProgram(pComp.prog);
        glCount.programs -= 3;
      },
    };
  },
  // The flame state the frame was drawn with (tip offset in 4K pixels for the PHYSICS section 2 check in a clip).
  health: () => ({ tipX4k: last.tipX * SCALE * 2160, len: last.len, bright: last.bright, draft: last.draft, bolt: boltNow,
    plasterMap: mapDrawn }),   // so a capture record says what it drew
});
