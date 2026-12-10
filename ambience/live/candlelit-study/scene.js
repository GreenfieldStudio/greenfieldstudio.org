// Candlelit Study: a pillar candle on a wooden desk in front of a rainy arched window, at night.
// Passes: (1) night exterior (exterior.js, WR-1876); (2) rain drops on the glass (rain-window/drops.js) as height;
// (3) full-res composite: wall, desk, window, pillar, flame (candle.js) and halo.
import { run } from '../shared/core.js';
import { fullscreenTriangle, FULLSCREEN_VS, renderTarget, glCount } from '../shared/gl.js';
import { buildLater } from './warm.js';
import { startOffset } from '../shared/clock.js';
import { createRain, FLOATS_PER_INSTANCE, PX } from '../rain-window/drops.js';
import { createCandle, layout, studyRain, SCALE, MOTES, motesAt, BOOKS, BOOK_DEPTH_K, STEAM, steamAt, REVEAL,
  deskShadowR, meltDrop, poolAt, dripsAt, DRIPS, DESK_PROPS, DEPTH_K0, deskDepthK, LIP_H, SHELF, STUDY, LEAF, ATLAS, studyAt, leafPoly, penPoint, setPoems } from './candle.js';
import { exteriorPhases, fallRatios, BOKEH, REFL, bokehLevels, spillLevel, boltAt } from './exterior.js';
import { PLASTER_URL, PLASTER_UNIT, plasterSupported, withPlaster, loadPlaster, afterLoad } from './plaster.js';
import { mountSound } from '../shared/audio.js';
import { mountControls } from '../shared/controls.js';
import { mountMixer } from '../shared/mixer.js';

const FALL_K = fallRatios();
// WR-1874: room light = flame brightness averaged over TAPS s back, swing times GAIN (wall bounce moves more).
const ROOM = { TAPS: [0, 0.075, 0.15, 0.225, 0.3], GAIN: 1.6, MIN: 0.85, MAX: 1.15 };

// Rain on the arched window, soft wind, a quiet room tone, now and then the candle's soft sputter (sound.js).
const sound = mountSound({ el: document.getElementById('sound'), worklet: 'sound.worklet.js', processor: 'wa-candlelit-study', seed: 'candlelit-study' });
mountControls({ stage: document.getElementById('stage'), sound });
const mixer = mountMixer({ el: document.getElementById('sound'), sound, key: 'wa-mix-candlelit-study',
  layers: [{ id: 'rain', label: 'Rain' }, { id: 'wind', label: 'Wind', def: 0.5 }] });
// The piano choice holds before modes.js has loaded; nothing it moves is stored.
let early = false;
try { const q = new URLSearchParams(location.search).get('sound'); early = q === 'piano' || q !== 'rain' && localStorage.getItem('wa-mode-candlelit-study') === 'piano'; } catch {}
const preset = (on, m) => { mixer.keep(!on); for (const k of ['rain', 'wind']) mixer.set(k, m[k], { save: false }); sound.setMix?.({ room: +!on, piano: +on }); };
if (early) preset(true, { rain: 0, wind: 0 });
afterLoad(() => import('./modes.js').then((m) => m.mountPianoMode({ el: document.getElementById('sound'), sound, mixer })).catch(() => {
  if (!sound.setMix) return;
  if (early) preset(false, mixer.own());
  document.getElementById('sound').insertAdjacentHTML('beforeend', '<p class="wa-sound-status">Sound mode buttons did not load; reload the page.</p>');
}));
try { navigator.audioSession.type = 'playback'; } catch {} // before any AudioContext
afterLoad(() => import('./night.js').then((m) => m.mountNight(sound)).catch(() => {}));

window.WAFunnel?.mount(document.getElementById('card'), 'candlelit-study', { base: '../../', linksUrl: '../links.json' });

const HIGHP = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;
const NOISE = `float ssd(float a, float b, float x) { return 1.0 - smoothstep(b, a, x); }   // a fall from a down to b (a > b): GLSL leaves smoothstep undefined when edge0 >= edge1
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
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
  // WR-1876: no exterior cycle repeats within 10 h (exterior.js holds the periods and the closest-return rule).
  vec3 sk = TAU * uSkyF;
  float cA = (cos(sk.x) + 0.6 * cos(sk.y) + 0.4 * cos(sk.z)) * 0.5, sA = (sin(sk.x) + 0.6 * sin(sk.y) + 0.4 * sin(sk.z)) * 0.5;
  vec4 sw = TAU * uSwayF;
  // WR-1552: a night with depth: a moonlit sky behind thin cloud, four layers of land (each darker and clearer, melting into mist),
  // far lit windows and lamps, fine rain in the air.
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
  float fog1 = ssd(r1, r1 - 0.14, p.y);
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
  float fog2 = ssd(r2, r2 - 0.12, p.y);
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
uniform float uAspect, uWinAspect, uSpring, uDesk, uShadowR;
uniform vec2 uView;            // WR-1893: pane y at the picture's foot, pane height in view (candle.js layout view): 0, 1 on wide panes
uniform float uRoom;           // WR-1874: the room's soft light, 1 +- a few percent, following the flame (smoothed, 0.3-3 Hz)
uniform float uSpill;          // WR-1881: the cool window spill, about 1 (exterior.js spillLevel); 0 with ?spill=0
uniform float uPx;             // one canvas pixel in pane units (edge coverage)
uniform vec4 uWin;            // window opening x0, sill, x1, top
uniform vec4 uCandle;          // pillar centre x, base y, rim y, radius
uniform vec4 uFlame;           // flame base y, height (len applied), half width, flame centre y
uniform vec4 uFl;              // tip x offset (pane units), len, brightness, wax highlight x offset
uniform vec3 uFl2;             // WR-1860: flame body's bow at mid height (pane units), width factor about 1, upper tongue's wave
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
// WR-1878: the ambient is the moonlight through the window and nothing else (0.72x of the Dec 1 value, bluer); the candle's pool carries the picture.
const vec3 AMB = vec3(0.115, 0.130, 0.195);   // cool night ambient (blue floor, L-0017)
// WR-1881: the glass is a dim blue-grey light (about 1/8 of the flame's where it lands); uSpill flickers on its own clock.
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
// WR-1882: props on the desk. Height s over desk point (x, y) is drawn at (x, y + s); q = (x, 3 y) is the desk in metric units.
// deskBox: one slab test of the pixel's ray against a rotated footprint gives the highest height inside. Returns (s, top 1 / side 0, normal in q); s < 0: miss.
vec4 deskBox(vec2 pix, vec2 c, vec2 e, float ang, float h) {
  vec2 a = vec2(pix.x - c.x, 3.0 * (pix.y - c.y));
  float ca = cos(ang), sa = sin(ang);
  vec2 A = vec2(ca * a.x + sa * a.y, -sa * a.x + ca * a.y);
  vec2 D = vec2(-3.0 * sa, -3.0 * ca);
  float lo = 0.0, hi = h, topF = 1.0;
  vec2 nl = vec2(0.0);
  for (int i = 0; i < 2; i++) {
    float Ai = i == 0 ? A.x : A.y, Di = i == 0 ? D.x : D.y, ei = i == 0 ? e.x : e.y;
    if (abs(Di) < 1e-4) {
      if (abs(Ai) > ei) return vec4(-1.0, 0.0, 0.0, 0.0);
    } else {
      float t1 = (-ei - Ai) / Di, t2 = (ei - Ai) / Di;
      lo = max(lo, min(t1, t2));
      float th = max(t1, t2);
      if (th < hi) { hi = th; topF = 0.0; nl = i == 0 ? vec2(sign(Di), 0.0) : vec2(0.0, sign(Di)); }
    }
  }
  if (lo > hi) return vec4(-1.0, 0.0, 0.0, 0.0);
  return vec4(hi, topF, ca * nl.x - sa * nl.y, sa * nl.x + ca * nl.y);
}
// The box's coordinates at the hit (along its length and depth, metric units from its centre).
vec2 deskBoxLocal(vec2 pix, vec2 c, float ang, float s) {
  vec2 a = vec2(pix.x - c.x, 3.0 * (pix.y - s - c.y));
  float ca = cos(ang), sa = sin(ang);
  return vec2(ca * a.x + sa * a.y, -sa * a.x + ca * a.y);
}
// Light on a side face: the flame (at Fq, height hc) by cosine over squared distance, plus the room's light Lamb.
vec3 deskSideLight(vec3 Lamb, vec2 pix, float s, vec2 n, vec2 Fq, float hc) {
  vec3 v = vec3(Fq.x - pix.x, Fq.y - 3.0 * (pix.y - s), hc - s);
  float lam = max(dot(vec3(n, 0.0), v) / length(v), 0.0);
  return Lamb * 0.95 + FIRE * uFl.z * 0.14 * lam / dot(v, v);
}
// WR-1882: a shelf under the print (the right wall was empty): plank, two brackets, four books and a brass pot (candle.js SHELF).
const float SHELF_Y = ${gf(SHELF.Y)};
const float SHELF_W = ${gf(SHELF.W)};
// WR-1884: the shelf shares the sill's and the desk's horizon (candle.js deskDepthK): front face SHELF_T, top face SHELF_TD high.
const float SHELF_T = ${gf(SHELF.THICK)};
const float SHELF_TD = ${gf(deskDepthK(SHELF.Y) * SHELF.D)};
const float SHELF_YB = SHELF_Y + ${gf(SHELF.BASE)} * SHELF_TD;
const float SHELF_BD = ${gf(SHELF.BD)};
const float DEPTH_K0 = ${gf(DEPTH_K0)};
const float VPY0 = ${gf(REVEAL.VPY)};
const float LIP_H = ${gf(LIP_H)};
// A book on the shelf i (0..3): left edge from the plank's left end, width, height, lean (x per unit of height). candle.js SHELF.BOOKS.
vec4 shelfBook(int i) {
  return ${SHELF.BOOKS.map((b, i) => `i == ${i} ? vec4(${b.map((v) => gf(v)).join(', ')}) : `).join('')}vec4(0.0);
}
// A book's top face as a share of its height: its depth foreshortened at the height of its top.
float shelfTF(vec4 b) { return (VPY0 - SHELF_YB - b.z) * DEPTH_K0 * SHELF_BD / b.z; }
// Coverage (0..1) of the books and the pot at p, for a plank whose left end is sx0.
float shelfCover(vec2 p, float sx0) {
  float yb = SHELF_YB;
  float cov = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 b = shelfBook(i);
    float hy = (p.y - yb) / b.z;
    float lx = p.x - sx0 - b.x - b.w * (p.y - yb);
    cov = max(cov, step(0.0, lx) * step(lx, b.y) * step(0.0, hy) * step(hy, 1.0 + shelfTF(b)));
  }
  float hp = (p.y - yb) / ${gf(SHELF.POT.h)};
  float rp = 0.019 + 0.011 * sin(clamp(hp, 0.0, 1.0) * 2.6 + 0.2) - 0.006 * smoothstep(0.75, 1.0, hp);
  cov = max(cov, step(abs(p.x - sx0 - ${gf(SHELF.POT.x)}), rp) * step(0.0, hp) * step(hp, 1.0));
  return cov;
}
// A prop's shade (footprint: box e rounded by rr; rr = e a disc): a contact line round its foot and the light's (Fq, height hc) shadow
// thrown away from it, longer and softer the farther the light.
float deskPropShade(vec2 pix, vec2 c, vec2 e, float ang, float rr, float h, vec2 Fq, float hc) {
  vec2 a0 = vec2(pix.x - c.x, 3.0 * (pix.y - c.y));
  vec2 cd = vec2(c.x, 3.0 * c.y) - Fq, away = normalize(cd + vec2(1e-4));
  float len = min(h * length(cd) / max(hc - h, 0.03), 0.06);
  float ca = cos(ang), sa = sin(ang);
  float sdc = 1e3, sd0 = 1e3;
  for (int i = 0; i < 4; i++) {
    vec2 a = a0 - away * len * float(i) / 3.0;
    vec2 A = vec2(ca * a.x + sa * a.y, -sa * a.x + ca * a.y);
    float sd = boxSD(A, e - rr) - rr;
    if (i == 0) sd0 = sd;
    sdc = min(sdc, sd);
  }
  return (1.0 - 0.55 * (1.0 - smoothstep(-0.002, 0.006 + 0.10 * len, sdc))) * (1.0 - 0.45 * exp(-max(sd0, 0.0) / 0.006));
}
// The same for a rod from a to b (screen coordinates on the desk), radius r.
float capShade(vec2 pix, vec2 a, vec2 b, float r, float h, vec2 Fq, float hc) {
  vec2 d = (b - a) * vec2(1.0, 3.0);
  return deskPropShade(pix, 0.5 * (a + b), vec2(0.5 * length(d), r), atan(d.y, d.x), r, h, Fq, hc);
}
// Dust motes, only where the candle lights them (none beyond 0.4 pane units): jittered grids moved by candle.js motesAt.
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
  return FIRE * uFl.z * 0.14 * (0.02 / (r2 + 0.02)) * ssd(0.16, 0.09, r2) * sum;   // WA19: 0.10 * 0.004 / (r2 + 0.004) read +5 grey, unseen
}
// Candle light arriving at a wall point (the wall stands a little behind the candle: depth term 0.04), plus a broad
// warm fill (light bounced off the desk and the near wall). Away from the candle the wall falls to a cool night grade:
// bluer and darker towards the ceiling and the far corners (QD 2026-10-22 fix 1: the study's own mood).
const vec3 FILL = vec3(1.0, 0.55, 0.24);
// WR-1878: the wall's own night light (a deep blue-brown floor under the candle's falloff).
const vec3 NIGHT = vec3(0.098, 0.104, 0.137);
const float WALL_FIRE = 0.092;     // WR-1878: the flame's direct light on the wall, K in K / (r2 + 0.04) (was 0.045): 1 / d^2 with the flame 0.2 in front
const float WALL_FILL = 0.17;      // and the warm bounce, narrower (was 0.30 over exp(-r2 / 0.22)): it is the pool's skirt, not a second ambient
const float WALL_FILL_R = 0.14;
const float RELIEF = 0.0065;   // height units to wall slope
// WR-1860: a calmer, finer plaster at the live tier (lower relief and tone).
const float PHOTO_RELIEF = 0.037;  // the photographic map's normal x, y to wall slope (WR-1552)
const float PHOTO_TONE = 0.05;     // the map's tone detail to albedo, before the distance gain below
const float PHOTO_MOTTLE = 0.07;   // the large read's tone to albedo: kept faint, at 0.48 its blotches read as damp or mould
const float MAP_TROWEL = 0.50;     // with the map, the procedural trowel relief (plasterH) is softened to this share
const float WALL_SOFT = 0.8;       // WR-1879: mip bias of every read of the plaster map
const float FINE_TILE = 0.26;     // the fine grain read's tile in frame heights
const float FINE_SOFT = 1.25;      // WR-1860: its own mip bias: single-pixel specks read as noise, not plaster
const float FINE_BIAS = 3.5;       // it keeps only what is finer than this many mip levels, so no blotches of its own
const float FINE_GRAIN = 0.50;  // THE grain knob (lower = less grain): the share of the fine read kept on the far-right wall; 1.0 = the Dec 1 look
const float FINE_SLANT = 0.50;  // the share of its lit (directional) relief kept there, on top of FINE_GRAIN
const vec2 FINE_FADE = vec2(1.00, 1.40);   // wall x (frame heights) over which the grain changes from the Dec 1 level to FINE_GRAIN
const float FINE_RELIEF = 0.34;    // its normal x, y to wall slope, lit by the candle
const float FINE_TONE = 1.05;      // its tone detail to albedo (1.30 read as sensor noise on the dim wall)
const float FINE_UPPER = 0.45;     // extra grain on the dim upper wall, where the candle barely reaches
const float FINE_MAX = 1.20;       // the most any part of the wall gets
const float FINE_LEFT = 0.65;      // the share left of the window, which stays calm
vec3 wallLight(vec2 p) {
  vec2 d = p - flameC();
  float r2 = dot(d, d);
  float grade = (1.0 - 0.30 * smoothstep(0.5, 1.0, p.y)) * (1.0 - 0.30 * smoothstep(0.4, 1.2, abs(d.x)));   // WR-1878: the ceiling and the far corners fall away (was 0.18 / 0.15)
  return NIGHT * grade * uRoom + FIRE * uFl.z * WALL_FIRE / (r2 + 0.04) + FILL * uFl.z * WALL_FILL * exp(-r2 / WALL_FILL_R);
}
// Trowelled lime plaster as relief, not as albedo (QD 2026-10-24 fix 1): a broad undulation, trowel swipes and fine sand.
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
// The map read twice (two sizes and angles, blended by slow noise: no visible repeat, L-0025); cut 1 keeps the fine grain only.
// Returns (normal x, normal y, tone detail), each about -1..1; zero without the map.
vec3 plasterPhoto(vec2 p, float tile, float cut) {
#ifdef PLASTER_MAP
  mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
  vec2 ua = p / tile, ub = turn * p / (1.34 * tile) + vec2(0.37, 0.71);
  // WR-1879: a mip bias of 0.8 softens the whole wall by about 1.5 px (a far wall is out of focus; the objects are not)
  float soft = mix(WALL_SOFT, FINE_SOFT, cut);
  vec3 a = texture2D(uPlaster, ua, soft).rgb * 2.0 - 1.0;
  vec3 b = texture2D(uPlaster, ub, soft).rgb * 2.0 - 1.0;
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
// The same light as wallLight, seen by a bumped surface (the flame stands 0.2 in front of the wall, so relief shows most where
// the light is low-angle). cav darkens hollows. Each factor is 1.0 on a flat wall.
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
// One leather-bound book seen from its spine (u along it, v across its thickness, 0-1) under light L: a rounded spine lit like a
// half cylinder, two gilt bands, tint and grain, a sheen, a dark hinge groove at each board.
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
// A book lying the other way round, its fore-edge to the viewer: two board edges, the hollowed page block set back between them,
// signatures as faint lines, a grubby thumb band.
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
// WR-1552: the painting, a moonlit landscape. pu in -1..1 across the canvas; wl the lake's horizon. Colours are albedo.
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
  sky = mix(sky, vec3(0.34, 0.30, 0.34), ssd(0.012, -0.012, pu.y - h1) * 0.95);             // far ridge, in haze
  sky = mix(sky, vec3(0.20, 0.19, 0.22), ssd(0.012, -0.012, pu.y - h2));                    // nearer ridge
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
  float inBank = ssd(0.010, -0.010, pu.y - bank);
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
// WR-1552 item 5: a soft warm pool (gaussian about 0.2 wide) on the desk's right end: the candle's light bounced back.
vec3 sideFill(vec2 p) {
  vec2 d = (p - vec2(uBooks.x + 0.21, 0.145)) * vec2(1.0, 2.0);
  return FIRE * uFl.z * 0.17 * exp(-dot(d, d) / 0.09);   // WR-1878: 0.12 -> 0.17 so the books and the cup stay readable now the ambient is 0.72x
}
// WR-1552 item 2: the open book's page height at distance s from the gutter (0 fold .. 1 fore-edge), side -1 left, +1 right,
// v 0..1 front to back: dives to the fold, crests a little out, settles; the left block is thicker, the right front corner curls.
float pageZ(float s, float side, float v, float pb) {
  float g = 0.22 + 0.78 * smoothstep(0.0, 0.42, s) - 0.20 * smoothstep(0.45, 0.97, s);
  g *= side < 0.0 ? 1.06 : 0.92;
  float curl = side > 0.0 ? 0.32 * smoothstep(0.80, 1.0, s) * (1.0 - smoothstep(0.0, 0.5, v)) : 0.0;
  float rip = 0.012 * sin(v * 7.0 + s * 4.0) * smoothstep(0.1, 0.5, s);
  return pb * (g + curl + rip);
}
// WR-1869: the poem on a page (side +1 right, -1 left; s 0 fold .. 1 fore-edge; v 0..1 front to back; cell: atlas cell, -1 none),
// a ${gf(STUDY.U_SPAN)} wide block from s ${gf(STUDY.U0)}, v ${gf(STUDY.V_BOT)} to ${gf(STUDY.V_TOP)}. A texel is ink once the pen (prog) has passed it. Returns (ink, wet sheen, dryness).
vec3 pageInk(float side, float s, float v, float cell, float prog, float wet) {
#ifdef POEM_MAP
  float a = side > 0.0 ? (s - ${gf(STUDY.U0)}) / ${gf(STUDY.U_SPAN)} : (${gf(STUDY.U0 + STUDY.U_SPAN)} - s) / ${gf(STUDY.U_SPAN)};
  float tv = (${gf(STUDY.V_TOP)} - v) / ${gf(STUDY.V_TOP - STUDY.V_BOT)};
  if (cell < -0.5 || a < 0.0 || a > 1.0 || tv < 0.0 || tv > 1.0) return vec3(0.0, 0.0, 1.0);
  vec2 q = clamp(vec2(a, tv), vec2(0.0015), vec2(0.9985));
  vec4 t = texture2D(uPoem, (vec2(mod(cell + 0.5, ${gf(ATLAS.COLS)}) - 0.5, floor((cell + 0.5) / ${gf(ATLAS.COLS)})) + q) / vec2(${gf(ATLAS.COLS)}, ${gf(ATLAS.ROWS)}));
  float key = floor(t.b * 255.0 / 32.0) + t.g;
  float rev = (1.0 - smoothstep(prog - 0.0035, prog + 0.0035, key)) * smoothstep(0.0, 0.0035, prog);
  float behind = max(prog - key, 0.0);
  float fresh = exp(-behind / max(wet, 1e-3)) * step(prog, 90.0);
  float ink = t.r * rev * (0.80 + 0.20 * t.a);
  return vec3(ink, ink * fresh, 1.0 - fresh);
#else
  return vec3(0.0, 0.0, 1.0);
#endif
}
// Lit paper of a page or the turning leaf with its marks (mk: ink, glow); n normal, ldn to the flame, nearB inverse square.
// foreEdge: the leaves close on the board (WR-1883), w 1 at rest.
float foreEdge(float s, float w) { return 1.0 - 0.40 * w * smoothstep(0.915, 0.945, s); }
vec3 paperShade(float bs, float bside, float v, vec3 n, vec3 ldn, float nearB, vec2 p, vec3 mk) {
  float lam = smoothstep(-0.30, 0.95, dot(n, ldn));   // WR-1860: a soft ramp, not a hard clamp: the clamp drew a vertical shade edge on the right page
  // WR-1862: no painted text rows (they read as a hatch): the sheet's own curve shades it, the poem is its writing.
  vec3 paper = vec3(0.78, 0.69, 0.52) * (0.97 + 0.04 * noise(p * 260.0));
  // WR-1869 round 2: iron-gall ink: black-brown while it is wet, drying to a warm brown (mk.z 0 wet .. 1 dry), soaked into the paper
  paper = mix(paper, mix(vec3(0.012, 0.009, 0.009), vec3(0.17, 0.105, 0.062), mk.z) * (0.9 + 0.2 * noise(p * 600.0)), clamp(mk.x, 0.0, 1.0) * 0.96);
  float gut = 1.0 - 0.60 * exp(-bs / 0.12);                         // the fold's own shade, a wide soft ramp
  gut *= 0.86 + 0.14 * smoothstep(0.0, 0.45, bs);                    // the leaf rises from the fold to its crest
  gut *= 1.0 - 0.20 * smoothstep(0.55, 1.0, bs);                     // and falls away to the outer edge
  gut *= 1.0 - 0.14 * v;                                              // the far part of the sheet lies further from the flame
  gut *= 1.0 - 0.40 * exp(-pow(bs / 0.010, 2.0));                    // the crease
  gut *= 1.0 + 0.13 * exp(-pow((bs - 0.40) / 0.14, 2.0));            // WR-1862: a soft sheen along the crest of the curve
  gut *= 1.0 - 0.16 * exp(-pow((bs - 0.74) / 0.12, 2.0));            // and the soft hollow where the sheet settles again
  gut *= 1.0 + 0.20 * exp(-v / 0.022);                               // the top sheet's own front edge, apart from the block
  float rimB = exp(-(1.0 - ${gf(LEAF.INSET)} - v) / 0.04);                        // the back edge, turned to the flame
  return paper * gut * (AMB * 2.2 + FIRE * uFl.z * (nearB * (0.12 + 2.2 * lam) + 0.09))   // WR-1878: the page keeps its Dec 1 brightness under the dimmer ambient (the pen and the poem are read here)
    + FIRE * uFl.z * 0.10 * rimB * lam * nearB * 6.0
    + vec3(1.0, 0.80, 0.50) * mk.y * (0.025 + 0.22 * nearB * lam);   // the wet sheen of the ink just laid: a faint glint of the flame, the ink itself stays the darkest
}
// WR-1865: the stack is boxes on the desk (candle.js BOOKS): screen y = height z + depth d / ${BOOK_DEPTH_K}. Each pixel's ray meets
// each box's footprint and top plane; the nearest hit wins. candle.js stackHit is the same test in JS.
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
// WR-1867 (the window must sit inside the wall, not read flat): the glass and its frame lie behind the
// wall plane (candle.js REVEAL). A glass-plane point g is drawn at vp + (g - vp) * (1 - RV_S), vp the camera's vanishing point
// (the view's centre across, above the frame because the camera looks down); glassP is the inverse.
const float RV_S = ${gf(REVEAL.S)};
const float RV_VPY = ${gf(REVEAL.VPY)};
vec2 glassP(vec2 p) { vec2 vp = vec2(0.5 * uAspect, RV_VPY); return vp + (p - vp) / (1.0 - RV_S); }
// What p shows inside the wall's opening but outside the glass-plane opening: the reveal (sill top, left jamb, arch). The ray through p
// meets the opening's edge at depth lam (bisection: archSD = 0 of vp + (p - vp) / (1 - lam)); lit from the flame by Lambert, darker
// the deeper it lies, with the sky's cool light near the glass.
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
  // WR-1867 (Dec 5): the sill's stone runs on into the wall. At the wall line it carries the projecting slab's light (wallLight * 0.82,
  // the slab's top at its back) and loses it with depth, so there is no hard step from a lit slab to a flat grey shelf.
  c = mix(c, alb * wallLight(p) * (0.82 - 0.52 * smoothstep(0.0, 1.0, t)), stone);
  // Where two faces of the tunnel meet, less light gets in: the stone at both jambs, the jamb just above the stone, and the strip
  // tucked under the frame at the back.
  float cs = exp(-max(g.x - uWin.x, 0.0) / 0.020) + exp(-max(uWin.z - g.x, 0.0) / 0.020);
  c *= 1.0 - 0.42 * stone * min(cs, 1.0) - 0.30 * (1.0 - stone) * exp(-max(g.y - uWin.y, 0.0) / 0.028);
  c *= 1.0 - 0.34 * exp(-(1.0 - t) / 0.10);
  c += vec3(0.016, 0.026, 0.044) * smoothstep(0.2, 1.0, t);          // the night sky's light off the glass
  // WR-1881: the glass lights the tunnel: more nearer the glass, most on the sill's stone.
  c += spillLit(alb, uSpill * SPILL_REVEAL * (0.30 + 0.70 * t) * (0.55 + 0.45 * stone));
  return c;
}
// WR-1879: the finish: BLOOM the glare's share of the flame at its centre over BLOOM_R (0.185 = 200 px at 1080p), VIGNETTE (corners
// lose 17 %), DITHER the still pattern against banding in the dark gradients (at most 1/255 either way).
const float BLOOM = 0.07, BLOOM_R = 0.185, VIGNETTE = 0.35, DITHER = 1.0 / 255.0;
// WR-1910: a hash of the pixel's own position only (no time), so the dither stands still. It adds hash2 to a second hash:
// either one alone shows a repeat across a screen's pixels (hash2 every 100 rows).
float stillHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z + hash2(p)); }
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
  vec2 p = vec2(vUv.x * uAspect, vUv.y * uView.y + uView.x);   // WR-1893: portrait shows more desk toward the viewer
  vec2 fc = flameC();
  // Wall: warm plaster, uneven, lit by the candle with inverse-square falloff; contact shade above the desk.
  // Relief from plasterH, limewash patches; WR-1552: the photographic map replaces the procedural sand.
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
  // WR-1882: the shelf (shelfCover above). The flame is below it: the front face and the spines are lit, the top face only by the room.
  {
  float sx0 = uAspect - SHELF_W;
  if (sx0 > uWin.z + ${gf(REVEAL.HORN + 0.012)} && p.x > sx0 - 0.03 && p.y > SHELF_Y - 0.20 && p.y < SHELF_Y + 0.19) {   // portrait: no wall for it right of the sill
    vec2 awayS = normalize(vec2(sx0 + 0.15, SHELF_Y) - fc);
    // two lights, two shadows on the wall: the flame's (warm light blocked, the cool fill stays) grows longer and softer with distance,
    // the moon's falls to the right from the window (cool light blocked, the warm stays)
    float shS = max(shelfCover(p - awayS * 0.009, sx0), 0.7 * shelfCover(p - awayS * 0.022, sx0));
    float shM = 0.6 * shelfCover(p - vec2(0.013, -0.004), sx0) + 0.3 * shelfCover(p - vec2(0.030, -0.009), sx0);
    float plankW = step(sx0, p.x);
    col *= 1.0 - (0.28 * shS * vec3(1.0, 1.0, 0.8) + 0.17 * shM * vec3(0.5, 0.7, 1.0)) * (1.0 - step(0.5, shelfCover(p, sx0)));
    // the plank blocks the flame's light for the wall above its back edge; below its front face the wall is shaded, darkest under the lip
    float yR = SHELF_Y + SHELF_TD, yF = SHELF_Y - SHELF_T, plankS = plankW * smoothstep(0.0, 0.03, p.x - sx0);
    col *= 1.0 - 0.22 * plankS * exp(-max(p.y - yR, 0.0) / 0.014) * step(yR, p.y) * vec3(1.0, 1.0, 0.8);
    col *= 1.0 - plankS * step(p.y, yF) * (0.34 * exp((p.y - yF) / 0.016) + 0.12 * exp((p.y - yF) / 0.06)) * vec3(0.6, 0.8, 1.0);
    vec3 wl = wallLight(p) * 1.8 + FIRE * uFl.z * 0.040;   // a little more than the plaster gets, so the spines read
    float yb = SHELF_YB;
    // two brackets under the plank, then the plank's front and top face
    float br = step(abs(p.x - sx0 - 0.059), 0.004) + step(abs(p.x - sx0 - 0.344), 0.004);
    if (br * step(yF - 0.035, p.y) * step(p.y, yF) > 0.0) col = vec3(0.045, 0.03, 0.022) * wl * 1.4;
    vec3 wood = vec3(0.24, 0.15, 0.085) * (0.85 + 0.30 * noise(vec2(p.x * 25.0, p.y * 300.0)));
    if (plankW * step(yF, p.y) * step(p.y, SHELF_Y) > 0.0) col = wood * wl * 2.2 * (0.82 + 0.18 * smoothstep(0.0, 0.02, p.x - sx0)) * (0.80 + 0.35 * smoothstep(0.0, 0.5, (p.y - yF) / SHELF_T));
    if (plankW * step(SHELF_Y, p.y) * step(p.y, yR) > 0.0) col = wood * (wl * 0.55 + NIGHT * 0.6) * 1.8 * (1.2 - 0.6 * (p.y - SHELF_Y) / SHELF_TD) + FIRE * uFl.z * 0.012;   // the top face, lighter at its front edge
    if (shelfCover(p, sx0) > 0.5) {
      vec3 sc = vec3(0.0);
      float hit = 0.0;
      for (int i = 0; i < 4; i++) {
        vec4 b = shelfBook(i);
        float hy = (p.y - yb) / b.z;
        float u = (p.x - sx0 - b.x - b.w * (p.y - yb)) / b.y;
        if (u >= 0.0 && u <= 1.0 && hy >= 0.0 && hy <= 1.0 + shelfTF(b)) {
          vec3 spine = i == 0 ? vec3(0.085, 0.19, 0.125) : i == 1 ? vec3(0.30, 0.065, 0.055) : i == 2 ? vec3(0.12, 0.16, 0.24) : vec3(0.40, 0.29, 0.16);
          float fi = float(i), top = step(1.0, hy);
          spine *= 0.88 + 0.24 * noise(vec2(u * 6.0 + fi * 9.0, hy * 40.0));
          float gold = (exp(-pow((hy - 0.14) / 0.012, 2.0)) + exp(-pow((hy - 0.86) / 0.012, 2.0))) * step(0.12, u) * step(u, 0.88);
          spine = mix(spine, vec3(0.80, 0.58, 0.22), gold * 0.9);
          spine = mix(spine, vec3(0.52, 0.46, 0.34), 0.75 * step(0.14, u) * step(u, 0.86) * step(0.43 + 0.04 * fi, hy) * step(hy, 0.62 + 0.04 * fi) * step(0.5, mod(fi, 2.0) + 0.5 * step(2.5, fi)));   // a label on two of them
          // a rounded spine: the flame (left, low) lights its left shoulder, the right falls away, the moon rims the window side cool
          float rnd = 0.40 + 0.85 * exp(-pow((u - 0.30) / 0.30, 2.0)) - 0.25 * smoothstep(0.6, 1.0, u);
          float side = smoothstep(0.0, 0.12, min(u, 1.0 - u));
          sc = spine * wl * rnd * (0.55 + 0.45 * side) * (0.55 + 0.45 * smoothstep(0.0, 0.10, hy)) * 2.9;
          sc += (NIGHT * 1.5 * exp(-u / 0.06) + FIRE * uFl.z * 0.05 * exp(-pow((u - 0.28) / 0.07, 2.0))) * (spine * 4.0 + 0.1);
          vec3 pgs = vec3(0.50, 0.44, 0.32) * (NIGHT * 2.2 + wl * 1.1) * (0.8 + 0.2 * step(0.5, fract(u * 36.0)));   // the top: page edges between two boards
          sc = mix(sc, mix(pgs, spine * wl * 1.6, step(min(u, 1.0 - u), 0.10)), top);
          hit = 1.0;
        }
      }
      float hp = (p.y - yb) / ${gf(SHELF.POT.h)};
      float rp = 0.019 + 0.011 * sin(clamp(hp, 0.0, 1.0) * 2.6 + 0.2) - 0.006 * smoothstep(0.75, 1.0, hp);
      float cu = (p.x - sx0 - ${gf(SHELF.POT.x)}) / rp;
      if (hit < 0.5 && abs(cu) <= 1.0 && hp >= 0.0 && hp <= 1.0) {
        vec3 brass = vec3(0.42, 0.29, 0.11);
        float sh = 0.45 + 0.75 * exp(-pow((cu + 0.50) / 0.30, 2.0)) + 0.30 * (1.0 - smoothstep(-0.6, 0.9, cu)) - 0.45 * smoothstep(0.55, 1.0, cu);
        sc = brass * wl * sh * (0.85 + 0.2 * noise(vec2(p.x * 200.0, p.y * 60.0))) * 2.3;
        sc += vec3(1.0, 0.75, 0.42) * 0.030 * exp(-pow((cu + 0.58) / 0.07, 2.0)) * uFl.z * smoothstep(0.05, 0.4, hp);
        sc *= 0.7 + 0.3 * smoothstep(0.0, 0.10, hp);
        hit = 1.0;
      }
      if (hit > 0.5) col = sc;
    }
  }
  }
  float sd = archSD(p);
  float cx = 0.5 * (uWin.x + uWin.z);
  // Cool spill from the window on the wall around it.
  col += vec3(0.020, 0.028, 0.045) * exp(-max(sd, 0.0) / 0.06) * step(0.0, sd);
  // WR-1867: the wall's own edge round the opening is a thin lit arris where the plaster turns into the reveal (the old flat
  // dark ring of constant width on all sides is gone: the reveal itself is drawn inside the opening, revealCol, and is only
  // visible where the camera can see it). Curved edges get one pixel of coverage (uPx, QD 2026-10-23 fix 5).
  if (sd > -uPx && sd < 2.2 * uPx) col *= 1.0 + 0.32 * ssd(2.2 * uPx, 0.0, sd) * smoothstep(-uPx, 0.0, sd);
  // The stone sill projects in front of the wall (WR-1867): seen from above, its top face runs from the opening's lower edge
  // towards the camera, then its front face, then the shade it throws on the wall. A screen row below the opening lies
  // lam0 of the way to the camera out of the wall plane: p = vp + (g - vp) * (1 + lam0).
  float r = 0.5 * (uWin.z - uWin.x);
  vec2 vps = vec2(0.5 * uAspect, ${gf(REVEAL.VPY)});
  float sx0 = uWin.x - ${gf(REVEAL.HORN)} - 0.012, sx1 = uWin.z + ${gf(REVEAL.HORN)} + 0.012;
  float lam0 = (vps.y - p.y) / (vps.y - uWin.y) - 1.0;
  float yFront = vps.y - (vps.y - uWin.y) * (1.0 + ${gf(REVEAL.LP)});
  float sillT = ${gf(REVEAL.SILL_T)};
  if (lam0 > 0.0 && p.y > yFront - sillT - 0.10) {
    float gxT = vps.x + (p.x - vps.x) / (1.0 + lam0);                // across, in the wall plane
    float gxF = vps.x + (p.x - vps.x) / (1.0 + ${gf(REVEAL.LP)});
    vec3 stone = vec3(0.50, 0.47, 0.43) * (0.85 + 0.2 * fbm(p * 30.0));
    float k = clamp(lam0 / ${gf(REVEAL.LP)}, 0.0, 1.0);
    // WR-1885: the ends are anti-aliased (cT, cF), not a hard cut.
    float cT = clamp(min(gxT - sx0, sx1 - gxT) * (1.0 + lam0) / uPx + 0.5, 0.0, 1.0), cF = clamp(min(gxF - sx0, sx1 - gxF) * (1.0 + ${gf(REVEAL.LP)}) / uPx + 0.5, 0.0, 1.0);
    vec3 c0 = col;
    if (lam0 < ${gf(REVEAL.LP)}) {
      if (cT > 0.0) {
        col = stone * wallLight(p) * (1.02 + 0.30 * smoothstep(0.80, 1.0, k) - 0.20 * (1.0 - k));   // the top face; its nosing at the front lip catches the flame
        col *= 1.0 - 0.45 * ssd(0.010, 0.0, min(gxT - sx0, sx1 - gxT));                       // worn, rounded ends
        // WR-1881: the glass lights the sill's top, most at its back.
        col += spillLit(stone, uSpill * SPILL_SILL * (1.0 - 0.60 * k) * smoothstep(0.0, 0.012, min(gxT - sx0, sx1 - gxT)));
        col = mix(c0, col, cT);
      }
    } else if (p.y > yFront - sillT) {
      if (cF > 0.0) {
        float kf = (yFront - p.y) / sillT;
        col = stone * wallLight(p) * (0.62 - 0.20 * kf);                                           // the front face turns from the flame
        col += spillLit(stone, uSpill * SPILL_SILL * 0.30 * (1.0 - kf));                    // WR-1881: only its top catches the glass's light
        col *= 1.0 - 0.50 * exp(-pow((kf - 0.80) / 0.07, 2.0));                                    // a drip groove under the nosing
        col *= 1.0 + 0.30 * smoothstep(0.90, 1.0, kf);                                             // WR-1884: the underside's edge catches the flame
        col = mix(c0, col, cF);
      }
    } else {
      // WR-1884: the shade the sill throws on the wall: darkest right under the lip, soft at both ends, fading down in two terms
      // (contact, then penumbra); the candle's end keeps warm light, the far end is shaded cool.
      float dd = yFront - sillT - p.y, cx = 0.5 * (sx0 + sx1);
      float soft = smoothstep(sx0 - 0.016, sx0 + 0.016, gxF) * ssd(sx1 + 0.016, sx1 - 0.016, gxF);   // WR-1885: ends at the slab's ends (was +-0.05: a dark notch beside the lip)
      float ws = clamp(0.5 + (gxF - cx) / (sx1 - sx0) * sign(flameC().x - cx), 0.0, 1.0);
      col *= 1.0 - soft * (0.62 * exp(-dd / 0.008) + 0.42 * exp(-dd / 0.060)) * mix(vec3(0.82, 0.93, 1.0), vec3(1.0, 0.90, 0.78), ws);
    }
    // WR-1885: the right end face (seen when sx1 < vps.x): a cool, dark strip under the top face's slanted edge; contact shade on the wall beside it.
    float dE = sx1 - vps.x;
    if (dE < -0.002) {
      float lamE = (p.x - vps.x) / dE - 1.0, yE = vps.y - (vps.y - uWin.y) * (1.0 + lamE), tE = sillT * (1.0 + lamE) / (1.0 + ${gf(REVEAL.LP)});
      float u = (yE - p.y) / tE, nrm = inversesqrt(1.0 + pow((vps.y - uWin.y) / dE, 2.0));
      float cE = clamp(min(yE - p.y, p.y - yE + tE) * nrm / uPx + 0.5, 0.0, 1.0) * clamp(min(lamE, ${gf(REVEAL.LP)} - lamE) * -dE / uPx + 0.5, 0.0, 1.0);
      if (cE > 0.0) {
        vec3 ec = stone * wallLight(p) * (0.66 - 0.16 * u) * (0.75 + 0.25 * lamE / ${gf(REVEAL.LP)}) * vec3(0.92, 0.97, 1.0);
        ec += spillLit(stone, uSpill * SPILL_SILL * 0.20 * (1.0 - u));
        ec *= 1.0 + 0.30 * ssd(0.12, 0.0, u);                                                       // the arris at its top edge
        col = mix(col, ec, cE);
      } else if (lamE < 0.0) col *= 1.0 - 0.18 * exp(lamE * -dE / 0.010) * smoothstep(uWin.y - 0.020, uWin.y - 0.012, p.y) * ssd(uWin.y + 0.004, uWin.y, p.y);
    }
  }
  // The window: glass inside the frame band, wooden frame, mullion and transom.
  float fw = 0.016, mw = 0.010;
  const float FR_CH = 0.0045;   // the frame's chamfer towards the glass, pane units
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
    // A drop is a small lens: it shows the exterior upside down and wide-angle (QD 2026-10-25 fix 5): the sky lands in its lower half,
    // the dark trees in its upper. g points uphill (towards the centre): sampling along +g inverts; the field widens towards the rim,
    // capped at 0.42 of the window.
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
        * (1.0 - smoothstep(pyT - 0.002, pyT + 0.003, p.y)) * exp(-max(pyT - p.y, -0.003) / 0.035);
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
      vec3 oak = vec3(0.27, 0.175, 0.10) * grain;
      // WR-1867: frame and bars have a flat face and a chamfer (FR_CH) the flame lights; a shade line at the plaster.
      vec2 ef = vec2(0.002, 0.0);
      vec2 nIn = -normalize(vec2(archSD(pg + ef.xy) - archSD(pg - ef.xy), archSD(pg + ef.yx) - archSD(pg - ef.yx)) + vec2(1e-6));
      vec2 toFl = normalize(fc - p);
      float db = min(abs(pg.x - cx), abs(pg.y - uSpring));
      vec2 nBar = abs(pg.x - cx) < abs(pg.y - uSpring) ? vec2(sign(pg.x - cx), 0.0) : vec2(0.0, sign(pg.y - uSpring));
      bool onBar = bars > inFrame;
      float chw = onBar ? min(FR_CH, 0.3 * mw) : FR_CH;   // a bar is narrow: its chamfers leave it a flat face (0.4 of its width)
      float cham = clamp(((onBar ? db - 0.5 * mw : -sdg - fw) + chw) / (0.75 * chw), 0.0, 1.0);
      float face = dot(onBar ? nBar : nIn, toFl);
      float prof = mix(0.86, 0.50 + 1.05 * max(face, 0.0), cham);
      if (!onBar) prof *= 0.55 + 0.45 * smoothstep(0.0, 0.0030, -sdg);
      col = mix(col, oak * wallLight(p) * prof, frame);
    }
    // Between the wall's opening and the glass-plane opening lies the reveal: the sill's top, the near jamb, the arch's edge.
    float inGl = clamp(0.5 - sdg / uPx, 0.0, 1.0);
    if (inGl < 1.0) col = mix(revealCol(p, plaster), col, inGl);
    col = mix(outside, col, clamp(0.5 - sd / uPx, 0.0, 1.0));
  }
  // Desk: walnut lit from the flame, shaded round the pillar; the corner with the wall is a little darker.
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
    // Contact and cast shadows on the desk plane (depth = 3x screen height, as dz).
    vec2 q = vec2(p.x, p.y * 3.0);
    // WR-1865: the stack's footprint on the desk (x from its left to its right edge, depth ${gf(BK_DEP)} from the front line) and its height.
    vec2 bc = vec2(0.5 * (uBooks.x + uBooks.z), ${BOOK_DEPTH_K}.0 * uBooks.y + ${gf(0.5 * BK_DEP)});
    vec2 bh = vec2(0.5 * (uBooks.z - uBooks.x), ${gf(0.5 * BK_DEP)});
    float hb = ${gf(BK_TOP)};
    vec2 F = vec2(fc.x, uCandle.y * 3.0);
    // The cup and the open book shade the desk the same way, for two lights: the flame (lit) and the moon (litM, far and high: soft).
    vec2 cq = vec2(uCup.x, uCup.y * 3.0);
    vec2 tc = vec2(uTent.x, (uTent.y + 0.5 * uTentD) * 3.0), th = vec2(uTent.z, 1.5 * uTentD);
    float lit = 1.0, litM = 1.0;                           // ('cast' is reserved in GLSL ES)
    for (int j = 0; j < 2; j++) {
      vec2 Fj = j == 0 ? F : vec2(0.5 * (uWin.x + uWin.z), 3.0 * uDesk);
      float hj = j == 0 ? hc : 1.0, l = 1.0;
      for (int i = 1; i <= 4; i++) {
        float f = float(i) / 4.0;
        float s = hb / hj * f;
        l = min(l, smoothstep(-0.004, 0.006 + 0.08 * s, boxSD(mix(q, Fj, s) - bc, bh)));
        s = uCup.w / hj * f;
        l = min(l, smoothstep(-0.004, 0.006 + 0.08 * s, length(mix(q, Fj, s) - cq) - uCup.z));
        s = uTent.w / hj * (f - 0.125);
        l = min(l, smoothstep(-0.004, 0.006 + 0.08 * s, boxSD(mix(q, Fj, s) - tc, vec2(th.x * (1.125 - f), th.y))));
      }
      if (j == 0) lit = l; else litM = l;
    }
    // Books (WR-1860, WR-1865; the stack reaches towards the viewer like the cup's shade, QD 2026-10-27): the shade follows the three
    // footprints (bkFoot, desk units: depth is 3x the screen's): a soft halo, largest at the foot, and a tight line on every side.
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
    ao *= (1.0 - 0.66 * exp(-max(boxSD(dt, th), 0.0) / 0.05)) * (1.0 - 0.45 * exp(-max(boxSD(dt, th), 0.0) / 0.004));   // QD 2026-10-27 fix 3: deeper under the open book; WR-1883: and a tight line all round its foot
    // Walnut (WR-1872): four boards of unequal width, soft growth lines, long streaks, real seams, a satin finish.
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
    float lane = ssd(0.17, 0.03, p.y) * exp(-pow((p.x - 1.0) / 0.32, 2.0));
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
    // Room fill: the lit plaster wall bounces candle light back onto the whole desk (soft, slow falloff) over the blue night floor;
    // without it the desk away from the pool reads black (W32). QD7 fix 3: the bounce comes off the wall nearest the flame, so it falls
    // off faster than 0.6 + 0.4 * exp(-rho / 0.6) did.
    float bounce = 0.17 * (0.34 + 0.75 * exp(-rho / 0.32));   // WR-1878: the far end of the desk falls with the room (was 0.20 * (0.44 + ...))
    // WR-1861: the cup and the book stack also block the bounce off the lit wall by the flame: shadows from the foot, away
    // from the candle, slanting towards the viewer (the stack's steeper, so it falls on open desk in front of it).
    float shd = 1.0;
    const float SHD_BK = 0.17;     // reach of the stack's shade, desk units
    const float SHD_CUP = 0.105;   // and of the cup's
    const float SHD_FILL = 0.72;   // the share of the side fill the two shades take
    for (int i = 1; i <= 4; i++) {
      float f = float(i) / 4.0;
      vec2 o = normalize(vec2(bc.x - F.x, -0.80 * abs(bc.x - F.x))) * f;
      shd = min(shd, 1.0 - (1.0 - smoothstep(-0.012 - 0.020 * f, 0.012 + 0.050 * f, bkFoot(q - o * SHD_BK - vec2(uBooks.x, ${BOOK_DEPTH_K}.0 * uBooks.y)))) * (1.0 - 0.32 * f));   // WR-1865: the books' own outline
      o = normalize(vec2(cq.x - F.x, -0.45 * abs(cq.x - F.x))) * f;
      shd = min(shd, 1.0 - (1.0 - smoothstep(-0.006, 0.012 + 0.035 * f, length(q - o * SHD_CUP - cq) - uCup.z * (1.0 - 0.2 * f))) * (1.0 - 0.45 * f));
    }
    // Warm pool (QD 2026-10-25 fix 3, QD8 fix 2): the rim of a burning pillar is a thin glowing wall of wax, so rays through it still
    // reach the desk; rays through the whole body (near the foot) do not: a ring of warm light, darkest at the foot (tools/pool.py).
    float rimT = shade + 0.9 * (1.0 - shade) * smoothstep(0.20 * uShadowR, 0.70 * uShadowR, rho);
    // A higher blue floor, a little more towards the viewer (the open room behind the camera): the desk front read
    // black, 83 % of the bottom rows under grey 20 (QD 2026-10-26 fix 2). Direct light 0.12 -> 0.14 (QD5 fix 3: the per-board
    // tint of the new desk wood dropped the pool to 1.23x outside).
    vec3 L = AMB * (2.6 + 1.6 * ssd(0.14, 0.0, p.y)) * uRoom * (0.76 + 0.24 * litM) + FIRE * uFl.z * (0.14 * lambert / d2 * rimT * lit + glow + bounce * shd) + sideFill(p) * (1.0 - SHD_FILL + SHD_FILL * shd);
    // WR-1865: a shadow reads only on lit wood. The dim corner round the stack and cup gets more of the room's warm bounce
    // (a wide soft patch in front of them), and the cast and contact shades take all of it.
    const float BK_LIFT = 0.34;
    vec2 lq = (p - uBooks.xy - vec2(0.19, -0.020)) / vec2(0.23, 0.095);
    L += FIRE * uFl.z * BK_LIFT * exp(-dot(lq, lq)) * shd * shd;
    ao *= 1.0 - 0.50 * exp(-max(sdS, 0.0) / 0.0045) * smoothstep(-0.009, 0.0, sdS);   // WR-1861: the line where the lowest board touches the wood
    col = walnut * L * ao;
    // WR-1881: the window's cool spill on the desk's back edge under its left half (not right of the candle: the pool owns that).
    {
      float wcS = 0.5 * (uWin.x + uWin.z), wrS = 0.5 * (uWin.z - uWin.x);
      float across = ssd(wrS + 0.12, wrS * 0.55, abs(p.x - wcS)) * ssd(uCandle.x + 0.02, uCandle.x - 0.20, p.x);
      float dkS = max(uDesk - p.y, 0.0);
      col += (spillLit(walnut, uSpill * SPILL_DESK * across * exp(-dkS / 0.075)) + SPILL_COL * (uSpill * SPILL_SHEEN * across * exp(-dkS / 0.05))) * ao;   // + the pane mirrored in the varnish
    }
    // Cool rim light (QD 2026-11-06 fix 9): moon/sky light through the window grazes the desk's back edge below the
    // opening, a thin cool-blue line on the varnish that fades into the room within ~0.05 of screen height, and
    // spreads a little to either side of the opening. Skylight is rain-dimmed, so it stays faint.
    {
      float wcx = 0.5 * (uWin.x + uWin.z), wr = 0.5 * (uWin.z - uWin.x);
      float across = ssd(wr + 0.10, wr * 0.35, abs(p.x - wcx));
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
    // WR-1872: the flame in the rough varnish: a soft streak, wider and fainter towards the viewer, moving with the flame.
    {
      float fw = 0.009 + 0.12 * max(below, 0.0);
      float fx = (p.x - uCandle.x - 0.6 * uFl.x) / fw;
      float fr = exp(-fx * fx) * smoothstep(0.010, 0.05, below) * exp(-below / (0.26 * uFl.y));
      col += vec3(1.0, 0.70, 0.40) * uFl.z * 0.26 * fr * (0.60 + 0.40 * ring) * (0.88 + 0.12 * streaks) * (0.9 + 0.2 * pores) * (1.0 - 0.5 * lane) * ao;
    }
    col *= 1.0 - 0.28 * exp(-max(uDesk - p.y, 0.0) / 0.013);   // WR-1882: the back lip shades the desk in front of it (was 0.18 / 0.016; 0.30 / 0.012 before)
    // WR-1882: the lit wall mirrored in the satin varnish (foreshortened 1.5x), blurred by the grain: a warm band along the back.
    {
      float dkR = max(uDesk - p.y, 0.0);
      vec3 wr = wallLight(vec2(p.x, uDesk + 0.012 + dkR * 1.5)) * vec3(0.52, 0.40, 0.28);
      col += wr * 0.15 * exp(-dkR / 0.12) * (0.55 + 0.45 * ring) * (0.8 + 0.4 * streaks) * (1.0 - 0.5 * lane) * ao;
    }
    // WR-1872: the desk's back edge is a 3 px lip that catches the light, and a dark crease where it meets the wall.
    col *= (1.0 + 0.20 * (1.0 - smoothstep(0.0022, 0.0034, dd))) * (1.0 - 0.38 * (1.0 - smoothstep(0.0, 0.0010, dd)));
    // Front edge of the desk: a lit bevel, then the darker edge face.
    if (p.y - uView.x < 0.03) col *= mix(0.95, 1.25, smoothstep(0.02, 0.03, p.y - uView.x));
    // WR-1882: ink pot and pen, a letter on its envelope with a broken seal, a matchbox with its drawer out, and
    // spectacles at the far end, each with a contact line and a cast shade (layout: DESK_PROPS in candle.js, tools/study_desk_test.mjs).
    {
      vec2 Fq2 = vec2(fc.x, uCandle.y * 3.0);
      vec3 Lamb = L - FIRE * uFl.z * (0.14 * lambert / d2 * rimT * lit);
      float c0 = uCandle.x;
      // every size below comes from DESK_PROPS (candle.js), the same numbers tools/study_desk_test.mjs lays out
      vec2 mbC = vec2(c0 + ${gf(DESK_PROPS.matchbox.x)}, ${gf(DESK_PROPS.matchbox.y)}), mbE = vec2(${gf(DESK_PROPS.matchbox.hx)}, ${gf(DESK_PROPS.matchbox.hy)});
      float mbA = ${gf(DESK_PROPS.matchbox.ang)}, mbH = ${gf(DESK_PROPS.matchbox.h)}, mdH = ${gf(DESK_PROPS.matchbox.drawer.h)};
      vec2 mdC = mbC + vec2(cos(mbA), sin(mbA)) * vec2(${gf(DESK_PROPS.matchbox.drawer.dx)}, ${gf(DESK_PROPS.matchbox.drawer.dx / 3)}), mdE = vec2(${gf(DESK_PROPS.matchbox.drawer.hx)}, ${gf(DESK_PROPS.matchbox.drawer.hy)});
      vec2 enC = vec2(c0 + ${gf(DESK_PROPS.letter.x)}, ${gf(DESK_PROPS.letter.y)}), enE = vec2(${gf(DESK_PROPS.letter.env.hx)}, ${gf(DESK_PROPS.letter.env.hy)});
      float enA = ${gf(DESK_PROPS.letter.env.ang)}, enH = ${gf(DESK_PROPS.letter.env.h)};
      vec2 shC = enC + vec2(${gf(DESK_PROPS.letter.sheet.dx)}, ${gf(DESK_PROPS.letter.sheet.dy)}), shE = vec2(${gf(DESK_PROPS.letter.sheet.hx)}, ${gf(DESK_PROPS.letter.sheet.hy)});
      float shA = ${gf(DESK_PROPS.letter.sheet.ang)}, shH = ${gf(DESK_PROPS.letter.sheet.h)};
      vec2 ipC = vec2(c0 + ${gf(DESK_PROPS.ink.x)}, ${gf(DESK_PROPS.ink.y)});
      float ipR = ${gf(DESK_PROPS.ink.r)}, ipH = ${gf(DESK_PROPS.ink.h)}, ipRy = ipR / 3.0;
      vec2 pnA = vec2(c0 + ${gf(DESK_PROPS.pen.x0)}, ${gf(DESK_PROPS.pen.y0)}), pnB = vec2(c0 + ${gf(DESK_PROPS.pen.x1)}, ${gf(DESK_PROPS.pen.y1)});
      float pnR = ${gf(DESK_PROPS.pen.r)};
      vec2 glC = vec2(c0 + ${gf(DESK_PROPS.glasses.x)}, ${gf(DESK_PROPS.glasses.y)});
      float glRx = ${gf(DESK_PROPS.glasses.rx)}, glRy = glRx / 3.0, glGap = ${gf(DESK_PROPS.glasses.gap)};
      vec2 t1a = glC + vec2(-glRx * 0.95, glRy * 0.3), w1 = vec2(-glRx * 0.4, 0.043), t2a = glC + vec2(glGap + glRx * 0.95, glRy * 0.3), w2 = vec2(glRx * 0.2, 0.036);
      vec2 Mq = vec2(0.5 * (uWin.x + uWin.z), 3.0 * uDesk);
      // Shade first, on the desk itself: for two lights, the flame (psh) and the moon through the window (msh): contact line plus a cast
      // shadow that is longer and softer the farther the light.
      float psh = 1.0, msh = 1.0;
      bool nearP = p.x > c0 + 0.08 && p.x < c0 + 0.40 && p.y < 0.24, nearG = p.x > glC.x - 0.05 && p.x < glC.x + glGap + 0.05 && p.y < glC.y + 0.06;
      if (nearP || nearG) {
        for (int j = 0; j < 2; j++) {
          vec2 Fj = j == 0 ? Fq2 : Mq;
          float hj = j == 0 ? hc : 1.0, s = 1.0;
          if (nearP) {
            s *= deskPropShade(p, mbC, mbE, mbA, 0.002, mbH, Fj, hj);
            s *= deskPropShade(p, enC, enE, enA, 0.001, enH, Fj, hj) * deskPropShade(p, shC, shE, shA, 0.001, shH, Fj, hj);
            s *= deskPropShade(p, ipC, vec2(ipR), 0.0, ipR, ipH, Fj, hj);
            s *= capShade(p, pnA - vec2(0.0, pnR), pnB - vec2(0.0, pnR), pnR, 2.0 * pnR, Fj, hj);   // the pen's axis is its radius above the desk
          } else {
            vec2 ga = p - normalize(p - vec2(Fj.x, Fj.y / 3.0) + vec2(1e-4)) * 0.009 - glC;
            float ge = min(length(ga / vec2(glRx, glRy)), length((ga - vec2(glGap, 0.0)) / vec2(glRx, glRy)));
            s *= 1.0 - 0.55 * (1.0 - smoothstep(0.80, 1.10, ge)) * smoothstep(0.60, 0.84, ge);   // the frame's shade (the lens' own is faint)
            s *= capShade(p, t1a, t1a + w1, 0.0016, 0.0012, Fj, hj) * capShade(p, t2a, t2a + w2, 0.0016, 0.0012, Fj, hj);   // one shadow per temple
          }
          if (j == 0) psh = s; else msh = s;
        }
      }
      col *= 1.0 - (1.0 - psh) * vec3(1.0, 1.0, 0.8) - (1.0 - msh) * vec3(0.28, 0.34, 0.40);   // the flame's shadow keeps the cool fill, the moon's loses it
      // The pieces. Each pixel: the box with the largest hit height wins; the other items are screen-space shapes.
      if (p.x > c0 + 0.08 && p.x < c0 + 0.40 && p.y < 0.26) {
        // Boxes: the matchbox (sleeve, drawer), the envelope and the folded letter.
        vec4 hb0 = deskBox(p, mbC, mbE, mbA, mbH);
        vec4 hb1 = deskBox(p, mdC, mdE, mbA, mdH);
        vec4 hb2 = deskBox(p, shC, shE, shA, shH);
        vec4 hb3 = deskBox(p, enC, enE, enA, enH);
        float best = max(max(hb0.x, hb1.x), max(hb2.x, hb3.x));
        if (best >= 0.0) {
          vec4 hh = hb0.x >= best ? hb0 : hb1.x >= best ? hb1 : hb2.x >= best ? hb2 : hb3;
          vec3 pc3 = vec3(0.0);
          if (hh.y > 0.5) {                                   // a top face: lit like the desk under it
            vec3 Lt = L * ao;
            if (hb0.x >= best) {                              // the matchbox's lid: a red label in a cream border on kraft board
              vec2 lc = deskBoxLocal(p, mbC, mbA, mbH), al = abs(lc);
              float onLab = step(al.x, 0.0185) * step(al.y, 0.0125);
              vec3 lab = mix(vec3(0.62, 0.54, 0.38), vec3(0.30, 0.05, 0.035), step(al.x, 0.0165) * step(al.y, 0.0105));
              pc3 = mix(vec3(0.34, 0.25, 0.14), lab, onLab) * (0.9 + 0.2 * noise(lc * 200.0)) * Lt;
            } else if (hb1.x >= best) {                       // the drawer: match sticks with red heads at the open end
              vec2 lc = deskBoxLocal(p, mdC, mbA, mdH);
              float row = abs(fract(lc.y / 0.0042 + 0.5) - 0.5);
              pc3 = mix(vec3(0.50, 0.38, 0.20), vec3(0.32, 0.06, 0.035), smoothstep(0.012, 0.016, lc.x)) * (0.55 + 0.9 * ssd(0.50, 0.12, row)) * Lt;
            } else if (hb2.x >= best) {
              vec2 lc = deskBoxLocal(p, shC, shA, shH);
              vec3 paper = vec3(0.54, 0.485, 0.37) * (0.93 + 0.07 * noise(lc * 90.0));
              float rowI = (lc.y + 0.030) / 0.0085;
              float rowF = abs(fract(rowI) - 0.5), rowN = floor(rowI);
              float len = 0.030 + 0.020 * hash2(vec2(rowN, 4.1));
              float dash = smoothstep(0.55, 0.75, noise(vec2(lc.x * 210.0 + rowN * 7.7, rowN * 3.3)));
              float inkM = step(0.0, rowN) * step(rowN, 5.5) * step(abs(lc.x + 0.004), len) * (1.0 - smoothstep(0.10, 0.20, rowF)) * (0.35 + 0.65 * dash) * step(abs(lc.y), 0.030);
              paper = mix(paper, vec3(0.10, 0.075, 0.06), 0.72 * inkM);
              paper *= 1.0 - 0.16 * exp(-pow((lc.x + 0.020) / 0.0022, 2.0)) + 0.06 * exp(-pow((lc.x + 0.0235) / 0.0016, 2.0));   // the fold
              float sr = length(lc - vec2(0.040, -0.010)) / (0.0105 * (0.88 + 0.22 * noise(lc * 400.0)));
              vec3 wax = vec3(0.30, 0.035, 0.030) * (0.75 + 0.5 * smoothstep(0.55, 0.85, sr) * (1.0 - smoothstep(0.90, 1.0, sr))) * (1.0 + 0.9 * exp(-pow((lc.x - 0.0395) / 0.0035, 2.0) - pow((lc.y + 0.0045) / 0.003, 2.0)));
              paper = mix(paper, wax, 1.0 - smoothstep(0.92, 1.0, sr));
              pc3 = paper * Lt;
            } else {
              vec2 lc = deskBoxLocal(p, enC, enA, enH);
              vec3 paper = vec3(0.47, 0.42, 0.32) * (0.92 + 0.08 * noise(lc * 80.0));
              vec2 stp = abs(lc - vec2(-0.058, -0.026));
              paper = mix(paper, vec3(0.22, 0.30, 0.22) * (0.8 + 0.4 * noise(lc * 300.0)), step(stp.x, 0.0085) * step(stp.y, 0.0105));   // a stamp
              pc3 = paper * Lt;
            }
          } else {                                          // a side face
            vec3 Ls = deskSideLight(Lamb, p, hh.x, hh.zw, Fq2, hc);
            vec3 alb = hb0.x >= best ? vec3(0.36, 0.26, 0.145) : hb1.x >= best ? vec3(0.50, 0.37, 0.19) : vec3(0.58, 0.53, 0.40);
            float foot = 0.55 + 0.45 * smoothstep(0.0, 0.006, hh.x);        // darker at the foot
            pc3 = alb * Ls * foot * ao;
          }
          col = pc3;
        }
        // Ink pot: a squat glass bottle of dark ink. Seen from the front-above: the rim's ellipse over a body of the same width.
        {
          vec2 ipT = vec2(ipC.x, ipC.y + ipH);
          float hy = clamp((p.y - ipC.y) / ipH, 0.0, 1.0);
          float ipRt = 0.62 * ipR;                                          // the neck: a squat bottle with shoulders
          float wid = ipR * mix(1.0, 0.62, smoothstep(0.50, 0.80, hy));
          float ex = (p.x - ipC.x) / wid;
          float exT = (p.x - ipC.x) / ipRt;
          float topE = length(vec2(exT, (p.y - ipT.y) / (ipRt / 3.0)));
          float baseE = length(vec2((p.x - ipC.x) / ipR, (p.y - ipC.y) / ipRy));
          float aTop = clamp((1.0 - topE) * (ipRt / 3.0) / uPx + 0.5, 0.0, 1.0);
          float aBody = clamp((wid - abs(p.x - ipC.x)) / uPx + 0.5, 0.0, 1.0) * step(ipC.y, p.y) * step(p.y, ipT.y);
          float aFoot = clamp((1.0 - baseE) * ipRy / uPx + 0.5, 0.0, 1.0) * step(p.y, ipC.y);
          float aPot = max(aTop, max(aBody, aFoot));
          if (aPot > 0.0) {
            vec3 ic;
            ex = topE < 1.0 ? exT : ex;
            if (topE < 1.0) {                               // the opening: the glass lip round a dark pool of ink with the flame in it
              float rim = smoothstep(0.60, 0.68, topE);
              vec3 lip = Lamb * 1.1 + FIRE * uFl.z * 0.55 * pow(clamp(-ex * 0.7 + 0.6, 0.0, 1.0), 3.0) / (1.0 + 4.0 * d2);
              vec3 ink = vec3(0.010, 0.014, 0.030) * Lamb * 3.0 + FIRE * uFl.z * 0.55 * exp(-pow((ex + 0.28) / 0.22, 2.0) - pow((p.y - ipT.y + 0.0012) / (ipRy * 0.20), 2.0));
              ic = mix(ink, lip * vec3(0.24, 0.27, 0.32) + FIRE * uFl.z * 0.12, rim);
            } else {
              float hl = exp(-pow((ex + 0.52) / 0.085, 2.0)) * (0.35 + 0.65 * smoothstep(0.05, 0.40, hy)) * (1.0 - smoothstep(0.80, 0.98, hy));
              ic = vec3(0.016, 0.017, 0.028) * Lamb * 3.0 + FIRE * uFl.z * 0.95 * hl / (1.0 + 4.0 * d2) + vec3(0.05, 0.055, 0.07) * pow(abs(ex), 6.0) * Lamb * 2.0;
              ic *= 0.55 + 0.45 * smoothstep(0.0, 0.10, hy);   // the dark foot
              ic += vec3(0.30, 0.26, 0.22) * Lamb * 0.9 * smoothstep(0.80, 0.90, hy) * (0.8 + 0.4 * (1.0 - abs(ex)));   // the neck's thick glass ring
            }
            col = mix(col, ic, aPot);
          }
        }
        // The pen: a black lacquer barrel with a gold band, resting on the desk, nib to the right.
        {
          vec2 pa = p - pnA, ba = pnB - pnA;
          float pt = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
          vec2 pd = pa - ba * pt, perp = normalize(vec2(-ba.y, ba.x));
          float rad = pnR * (1.0 - 0.72 * smoothstep(0.86, 1.0, pt));
          float v = sign(dot(pd, perp) + 1e-7) * length(pd) / rad;
          float cov = clamp((1.0 - abs(v)) * rad / uPx + 0.5, 0.0, 1.0);
          if (cov > 0.0) {
            vec3 n3 = vec3(perp * v, sqrt(max(1.0 - v * v, 0.0)));
            vec3 lv = normalize(vec3((fc - p) * vec2(1.0, 3.0), 0.55));
            float lam = max(dot(n3, lv), 0.0);
            vec3 alb = vec3(0.020, 0.020, 0.026);
            float band = smoothstep(0.335, 0.34, pt) * (1.0 - smoothstep(0.375, 0.38, pt)) + smoothstep(0.865, 0.87, pt);
            alb = mix(alb, vec3(0.62, 0.42, 0.15), band);
            float spec = pow(lam, mix(70.0, 10.0, band)) * (mix(1.0, 2.2, band)) + 0.6 * pow(lam, 12.0);   // a sharp glint down the lacquer and a broad one
            vec3 pn = alb * (Lamb * 1.3 + FIRE * uFl.z * 0.14 * lam / (d2 + 0.02)) + FIRE * uFl.z * 0.95 * spec / (1.0 + 4.0 * d2) + vec3(0.04, 0.045, 0.06) * pow(abs(v), 4.0) * Lamb * 2.0;
            col = mix(col, pn, cov);
          }
        }
      }
      // Spectacles left open, lenses up: wire rims, a bridge, the temples running back to the wall; the flame glints on the glass.
      if (nearG) {
        vec2 la = p - glC, lb = la - vec2(glGap, 0.0), rw = vec2(glRx, glRy), lw = vec2(0.0, 0.0026);
        float e1 = length(la / rw), e2 = length(lb / rw), ee = min(e1, e2), fe = min(length((la + lw) / rw), length((lb + lw) / rw));
        vec2 u1 = p - t1a, u2 = p - t2a;
        float dT = min(length(u1 - w1 * clamp(dot(u1, w1) / dot(w1, w1), 0.0, 1.0)), length(u2 - w2 * clamp(dot(u2, w2) / dot(w2, w2), 0.0, 1.0)));
        float bridge = step(abs(p.y - glC.y - glRy * 0.3), 0.0010) * step(glC.x + glRx * 0.9, p.x) * step(p.x, glC.x + glGap - glRx * 0.9);
        // a thick rim: its top ring, and below it the same ring's outer wall (the frame has height), darker as it faces down
        float ring = smoothstep(0.72, 0.78, ee) * (1.0 - smoothstep(1.0, 1.06, ee));
        float wall = smoothstep(0.72, 0.78, fe) * (1.0 - smoothstep(1.0, 1.06, fe)) * (1.0 - ring);
        float metal = clamp(max(max(ring, 0.8 * wall), max(1.0 - smoothstep(0.0010, 0.0010 + uPx, dT), bridge)), 0.0, 1.0);
        vec3 rimC = vec3(0.40, 0.29, 0.12) * (Lamb * 2.6 + FIRE * uFl.z * 0.16 / (d2 + 0.02)) * (1.0 - 0.45 * wall / max(metal, 1e-3));
        vec2 gl1 = (e1 < e2 ? la : lb) / rw;
        rimC += FIRE * uFl.z * 0.06 * exp(-pow((gl1.x + 0.55) / 0.30, 2.0)) * ring / (1.0 + 4.0 * d2);   // the flame's glint on the wire
        float inL = 1.0 - smoothstep(0.72, 0.78, ee);
        // clear glass: a faint cool reflection of the window, a streak of the flame
        col += inL * (FIRE * uFl.z * 0.30 * exp(-pow((gl1.x + 0.35 + 0.4 * gl1.y) / 0.16, 2.0)) * smoothstep(-0.9, 0.2, gl1.y) / (1.0 + 4.0 * d2) + vec3(0.030, 0.042, 0.066) * smoothstep(-0.8, 0.8, 0.5 * gl1.x + 0.7 * gl1.y));
        col = mix(col, rimC, metal * 0.95);
      }
    }
    col = mix(wallC, col, clamp((uDesk - p.y) / uPx + 0.5, 0.0, 1.0));
  }
  // WR-1882: a back lip along the wall, a walnut moulding 1 cm tall with a rounded top: its front face faces the
  // candle (brightest under the flame), the top catches a thin highlight, a dark line at its foot and a crease where the wall meets it.
  {
    float top = uDesk + LIP_H;
    if (p.y >= top) col *= 1.0 - 0.20 * exp(-(p.y - top) / 0.008);
    if (p.y >= uDesk && p.y < top + uPx) {
      float t = (p.y - uDesk) / LIP_H;
      float dxL = p.x - uCandle.x - 0.3 * uFl.x, dzL = 3.0 * (uDesk - uCandle.y), hcL = uFlame.w - uCandle.y;
      float dl2 = dxL * dxL + dzL * dzL + hcL * hcL;
      float lamL = dzL / sqrt(dl2);
      vec3 LL = AMB * 2.6 * uRoom + FIRE * uFl.z * (0.17 * 0.34 + 0.14 * lamL / dl2 * 1.5) + sideFill(vec2(p.x, uDesk - 0.01));
      vec3 alb = vec3(0.34, 0.215, 0.12) * (0.88 + 0.24 * noise(vec2(p.x * 22.0, 1.7))) * (0.94 + 0.12 * noise(vec2(p.x * 300.0, t * 4.0)));
      vec3 lip = alb * LL * (0.55 + 0.45 * smoothstep(0.0, 0.22, t)) * (1.0 - 0.20 * smoothstep(0.50, 0.70, t));
      lip += FIRE * uFl.z * 0.95 * exp(-pow((t - 0.86) / 0.075, 2.0)) * lamL / (1.0 + 6.0 * dl2) * (0.8 + 0.4 * noise(vec2(p.x * 40.0, 2.3)));
      col = mix(lip, mix(wallC, lip, clamp((top - p.y) / uPx + 0.5, 0.0, 1.0)), step(top - uPx, p.y));
    }
  }
  // WR-1552 item 5: the stack's reflection in the satin table: a faint, short, blurred copy of its green bottom board.
  {
    float rbk = uBooks.y - p.y;
    if (rbk > 0.0 && p.x > uBooks.x && p.x < uBooks.z)
      col += vec3(0.10, 0.20, 0.14) * (AMB * 1.3 + FIRE * uFl.z * 0.10 + 2.0 * sideFill(p)) * 0.40 * exp(-rbk / 0.013) * smoothstep(uBooks.x, uBooks.x + 0.02, p.x) * ssd(uBooks.z, uBooks.z - 0.02, p.x);
  }
  // WR-1865: three boxes lying on the desk (bkShade above), each pixel the nearest hit of its ray; three taps a third of a pixel
  // apart in y give the horizontal edges (the cover's front edge, a book's top) coverage instead of stairs.
  if (p.x > uBooks.x - 0.004 && p.x < uBooks.z + 0.004 && p.y > uBooks.y - 0.006 && p.y < uBooks.w) {
    vec4 s0 = bkShade(p + vec2(0.0, -0.33 * uPx)), s1 = bkShade(p), s2 = bkShade(p + vec2(0.0, 0.33 * uPx));
    float cv = s0.a + s1.a + s2.a;
    if (cv > 0.0) col = mix(col, (s0.rgb * s0.a + s1.rgb * s1.a + s2.rgb * s2.a) / cv, cv / 3.0);
  }
  // The open book (WR-1552): a cover board (tcb) and two page blocks whose tops dive into the fold (pageZ), seen from its foot:
  // screen y = height + depth v * uTentD. The flame stands behind and to the right.
  {
    float hwB = uTent.z, tcb = 0.0065, pbk = uTent.w, Db = uTentD, inset = 0.035, sPage = 0.945;
    vec2 bp = p - uTent.xy;
    float bu = bp.x / hwB, bs = abs(bu), bside = bu < 0.0 ? -1.0 : 1.0;
    float covX = clamp((1.0 - bs) * hwB / uPx + 0.5, 0.0, 1.0);
    if (covX > 0.0 && bp.y > -0.02 && bp.y < tcb + Db + 2.0 * pbk) {
      // Contact: a crisp dark line under the front edge, softening away from the board.
      if (bp.y < 0.0) col *= 1.0 - 0.55 * exp(-(-bp.y) / 0.0035) * ssd(1.03, 0.92, bs);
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
            float rimE = smoothstep(0.972, 0.992, bs) * (bside > 0.0 ? 1.0 : 0.3);   // WR-1883: the board's rounded outer edge turns to the flame: a lit arris
            bcol = (cloth * 1.25 * (AMB * 1.6 + FIRE * uFl.z * (0.14 + 0.9 * nearB * ldn.y)) * shd * (1.0 + 1.5 * rimE) * (1.0 - 0.5 * smoothstep(0.996, 1.0, bs)))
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
            // WR-1862: a smooth rounded block with three gatherings barely parted (more lines read as a hatch at the live tier)
            float sig = 0.5 + 0.5 * cos(zr * 18.8 + 2.0 * noise(vec2(bs * 3.0, bside + 2.0)));
            float leaf = (1.0 - 0.07 * sig * sig * sig) * (0.80 + 0.28 * sin(3.14159 * clamp(0.15 + 0.7 * zr, 0.0, 1.0)));
            vec3 edge = vec3(0.60, 0.51, 0.36) * leaf * (0.50 + 0.50 * smoothstep(0.0, 0.18, bs));   // darker as the leaves close on the fold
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
              bcol = paperShade(bs, bside, v, n, ldn, nearB, p, mk) * foreEdge(bs, 1.0);
              bcov = clamp((yBack - dyp) / uPx + 0.5, 0.0, 1.0) * covX;
            }
          }
        }
      }
      col = mix(col, bcol, bcov);
    }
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
        open = glaze * 1.15 * (AMB * 1.3 + FIRE * uFl.z * (0.10 + nearC * 0.9 + 1.1 * nearC * exp(-pow((cnx + 0.50) / 0.20, 2.0))));   // the rim's lip catches the light, with a glint on the flame's side
      } else {
        vec2 tiOld = vec2(cnx / 0.86, (uc.y - cH + 0.012) / (ey * 0.86));   // where the tea stood before
        vec2 ti = vec2(cnx / 0.86, (uc.y - cH + 0.021) / (ey * 0.86));      // QD7 fix 4: the level now sits lower
        float tea = step(length(ti), 1.0) * step(uc.y, cH + ey * 0.86 * sqrt(max(1.0 - (cnx / 0.86) * (cnx / 0.86), 0.0)));
        float wallH = (uc.y - (cH - 0.012)) / 0.024;
        open = glaze * 0.95 * (AMB * 1.1 + FIRE * uFl.z * (0.04 + 0.5 * nearC * ssd(0.3, -0.6, cnx)));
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
          open = mix(open, tcl, ssd(1.0, 0.94, length(ti)));
        }
        open *= 0.85 + 0.15 * clamp(wallH, 0.0, 1.0);
      }
      col = mix(col, open, xcov * clamp((1.0 - ce) * ey / uPx + 0.5, 0.0, 1.0));
    }
  }
  // The pillar: brass dish, wax body glowing through near the rim, the molten pool with the flame's highlight.
  vec2 cp = p - uCandle.xy;
  float cr = uCandle.w, rim = uCandle.z, ry = cr * 0.20;
  // A brass chamberstick (WR-1552): a saucer with a raised rim and a finger ring; its top an ellipse (hr x hry), edge hth.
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
  // WR-1873 (saucer rim stair steps): the coverage is the signed distance (1 - hd) / |grad hd|, the same in every direction (it was
  // the y distance only), and the band is drawn from a pixel inside the top's edge.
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
      vec3 wc = vec3(0.90, 0.80, 0.62) * (AMB * 1.1 + FIRE * uFl.z * (0.35 + 0.8 * near)) * (0.75 + 0.35 * ssd(1.0, 0.45, wl));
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
      // WR-1873: translucent wax 1-3 cm from the flame: inverse-square light by the distance to the flame, strongest on thin wax.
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
          float dcov2 = clamp((1.0 - dm2) * dw2 / uPx + 0.5, 0.0, 1.0) * step(p.y, top + uPx) * min(2.0 * dw2 / uPx, 1.0);   // a sinking ridge fades out, no 1 px line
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
    float q = abs(p.x - uCandle.x - uFl.x * sc * sc - uFl2.x * sin(3.14159 * sc) - uFl2.z * sc * sin(6.28319 * sc)) / max(hw, 1e-4);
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
  // Baked props (QD10 fix 2): the kit's cup and open book rendered offline, relit here from the flame
  // through their normal maps, so the flicker reaches them. Soft contact shade on the desk under each, then the sprite.
  if (uSprites > 0.5) {
    for (int k = 0; k < 1; k++) {
      vec4 S = uCupS;
      vec2 q = (p - S.xy) / S.z + 0.5;
      // The saucer on the table: a tight dark contact line under its foot and a soft shade that leans away from the
      // candle (to the right, WR-1861); and a faint warm reflection of the glaze in the satin finish below it.
      float yb = S.y - 0.30 * S.z;
      float under = exp(-pow((p.x - S.x - 0.03 * S.z) / (0.33 * S.z), 2.0) - pow((p.y - yb) / (0.036 * S.z), 2.0));
      float soft = exp(-pow((p.x - S.x - 0.20 * S.z) / (0.40 * S.z), 2.0) - pow((p.y - yb + 0.004) / (0.075 * S.z), 2.0));
      col *= (1.0 - 0.82 * under) * (1.0 - 0.55 * soft);
      float rb = yb - p.y;
      // WR-1893: rb is clamped inside exp: far above the cup (a tall pane stands it lower) exp overflowed and step() * inf blacked the wall.
      col += vec3(0.60, 0.55, 0.47) * (AMB * 0.8 + FIRE * uFl.z * 0.10 + 1.5 * sideFill(p)) * 0.30 * step(0.0, rb) * exp(-max(rb, 0.0) / 0.011 - pow((p.x - S.x) / (0.30 * S.z), 2.0));
      // WR-1866: three ribbons carried up from what the tea released earlier (candle.js steamAt); the flame's side is brighter.
      vec2 sp = vec2(p.x - uCup.x, p.y - (uCup.y + uCup.w - 0.004));
      if (sp.y > 0.0 && sp.y < ${gf(STEAM_H)} && abs(sp.x) < ${gf(STEAM.BAND)}) {
        float hh = sp.y / ${gf(STEAM_H)}, st = 0.0;
        const float DENS_MIN = 0.55, STEAM_GAIN = 1.40;
        // Own start and height per strand, drawing together (candle.js steamLine); a folded sheet with gaps, not a comb.
        for (int w = 0; w < 3; w++) {
          float x0 = w == 0 ? ${gf(STEAM.X0[0])} : (w == 1 ? ${gf(STEAM.X0[1])} : ${gf(STEAM.X0[2])});
          float top = w == 0 ? ${gf(STEAM.TOP[0])} : (w == 1 ? ${gf(STEAM.TOP[1])} : ${gf(STEAM.TOP[2])});
          float cx = x0 * (1.0 - ${gf(STEAM.GATHER)} * hh) + hat8(uStX[2 * w], uStX[2 * w + 1], hh * 7.0) * (${gf(STEAM.SWAY0)} + ${gf(STEAM.SWAY1)} * hh);
          float dx = (sp.x - cx) / (${gf(STEAM.W0)} + ${gf(STEAM.W1)} * hh);
          float soft = w == 1 ? -dx : dx;                                     // the trailing side of the sheet
          float prof = exp(-dx * dx * (soft > 0.0 ? 0.45 : 1.3));
          float hs = hh / top;
          // never gone: a strand thins to DENS_MIN of itself at the rim, to half of that aloft, where the gaps show
          float dens = mix(DENS_MIN * (1.0 - 0.5 * hs), 1.0, smoothstep(0.22, 0.80, hat4(uStD[w], hh * 3.0)));
          float wt = w == 0 ? 1.0 : (w == 1 ? 0.65 : 0.82);                   // unequal strands
          st += wt * prof * dens * (0.80 + 0.28 * clamp(-dx, -1.0, 1.0)) * smoothstep(-0.03, 0.09, hs) * (1.0 - smoothstep(0.42, 1.0, hs));
        }
        // one soft root on the rim that the strands grow out of (no comb of lines on the tea)
        float rx = (sp.x - 0.5 * hat8(uStX[0], uStX[1], hh * 7.0)) / (0.015 + 0.12 * sp.y);
        st += (0.22 + 0.16 * hat4(uStD[0], 0.0)) * exp(-rx * rx - sp.y / 0.042) * smoothstep(0.0, 0.004, sp.y);
        col += (AMB * 0.9 + FIRE * uFl.z * 0.13 + sideFill(p)) * vec3(0.92, 0.97, 1.0) * STEAM_GAIN * min(st, 1.0);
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
  // WR-1869: the turning leaf: its cross section (uLx, uLz, candle.js leafPoly) extruded along the book's depth; the nearest hit wins,
  // shaded by paperShade. Front: the right page's marks, back: the next left page's; the far face is lit through.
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
        vec3 lc = paperShade(bestS, front ? 1.0 : -1.0, bestV, nv, ldnL, nearL, p, mkL) * foreEdge(bestS, front ? 1.0 - uLeafT.y : uLeafT.y);   // front: leaves the right page's shade as it lifts; back: lands on the left page's
        lc += vec3(1.0, 0.62, 0.30) * uFl.z * 1.6 * nearL * (0.25 + max(dot(-nv, ldnL), 0.0)) * vec3(0.78, 0.69, 0.52);   // the flame shining through the sheet
        float lcov = clamp((bestV - ${gf(LEAF.INSET)}) * DbL / uPx + 0.5, 0.0, 1.0) * clamp((${gf(1 - LEAF.INSET)} - bestV) * DbL / uPx + 0.5, 0.0, 1.0);
        // a soft shade where the leaf rises off the page, so it does not look pasted
        col = mix(col, lc, lcov);
      }
    }
  }
  // WR-1869: the pen over the right page: the nib is where the ink is laid (uPen.xy, candle.js penPoint), lifts between words, leans
  // further as the hand moves right (uPen2.y); a soft shadow and the writing hand's heel follow; eased in and out (studyAt).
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
  col += motes(p, fc);
  // Halo: smooth radial falloff only (L-0021: no sparkle dots, no ghost bands).
  vec2 dh = p - fc;
  float r2 = dot(dh, dh);
  col += FIRE * uFl.z * (0.20 * exp(-r2 / 0.0010) + 0.06 * exp(-r2 / 0.018));
  // WR-1879: the camera's finish: veiling glare round the flame, vignette, filmic shoulder and toe.
  col += vec3(1.0, 0.74, 0.46) * uFl.z * BLOOM * exp(-sqrt(r2) / BLOOM_R);
  vec2 v = vUv - 0.5;
  col *= 1.0 - VIGNETTE * dot(v, v);
  col = filmic(col);
  // WR-1910 (against shimmer and a washed screen on phones): no moving grain, and nothing that grows on a small canvas.
  col += (stillHash(gl_FragCoord.xy) + stillHash(gl_FragCoord.yx + 11.7) - 1.0) * DITHER;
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
const insts = new Float32Array(sim.maxPrims * FLOATS_PER_INSTANCE);
const moteW = new Float32Array(4 * MOTES.LAYERS), moteE = new Float32Array(4 * MOTES.LAYERS);
const steamX = new Float32Array(STEAM.STRANDS * STEAM.N), steamD = new Float32Array(STEAM.STRANDS * 4);
const dripV = new Float32Array(4 * DRIPS.MAX), dripS = new Float32Array(DRIPS.MAX);   // WR-1868 uniforms
const leafX = new Float32Array(16), leafZ = new Float32Array(16);                      // WR-1869 leaf cross section (4 vec4 each)
const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;   // WR-1869: no flying leaf, the pages swap under a slow dip
const POEM_UNIT = 7;   // WR-1869: after the plaster map's unit 6
let last = candle.at(0);
let mapDrawn = false;   // whether the last composite draw used the photographic map (loaded is not yet drawn)
window.WA_STUDY = { candle, layout, stats: () => sim.stats(), beads: () => sim.beads(), instanced: null,
  setSpill(on) { SPILL_ON = !!on; } };   // WR-1881 test hook (see SPILL_ON)

run({
  canvas: document.getElementById('scene'),
  layers: {},   // the exterior's clocks are in exterior.js (several waves per layer), not one wrapped phase each
  phoneScale: 0.6,   // WR-1895: the composite is heavy per pixel
  init(ctx) {
    const gl = ctx.gl;
    const mapOk = plasterSupported(gl);
    const poemsOk = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > POEM_UNIT;   // WR-1869: no unit for the atlas: the pages stay blank
    const build = buildLater(gl, [[FULLSCREEN_VS, BG_FS], [DROP_VS, DROP_FS],
      [FULLSCREEN_VS, withPlaster((poemsOk ? '#define POEM_MAP\n' : '') + COMP_FS, mapOk)]]);   // WR-1893 (warm.js)
    const [pBg, pDrop, pComp] = build.programs;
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
    let locs = null;   // asked for once the programs are built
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
        if (!gl.isTexture(tex)) return;   // a lost context's texture (plaster.js)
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
      // WR-1893: hand.js (the font and the raster) is asked for here too, so neither is page weight at load.
      new Promise((r) => afterLoad(r)).then(() => Promise.all([fetch(new URL('poems.json', import.meta.url).href).then((r) => r.json()), import('./hand.js')])).then(([j, hand]) => {
        if (!gl.isTexture(poemTex)) return;
        const atlas = hand.buildAtlas(setPoems(j.poems, hand).map(hand.rasterPoem));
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
        hw = Math.max(1, Math.ceil((L.win.x1 - L.win.x0) * h / L.view.h));   // the window's pixels
        hh = Math.max(1, Math.ceil((L.win.top - L.win.sill) * h / L.view.h));
        bg.resize(Math.ceil(hw / 3), Math.ceil(hh / 3));           // the exterior is out of focus anyway
        hRT.resize(hw, hh);
      },
      frame(f) {
        if (!build.step()) return false;   // the loading state stays up (core.js hides it and starts judging the frame rate on the first drawn frame)
        locs = locs || ['aAxis', 'aShape', 'aParam'].map((a) => gl.getAttribLocation(pDrop.prog, a));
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
        gl.uniform1f(pComp.loc('uAspect'), L.view.aspect);
        gl.uniform2f(pComp.loc('uView'), L.view.y0, L.view.h);
        gl.uniform1f(pComp.loc('uWinAspect'), wa);
        gl.uniform1f(pComp.loc('uSpring'), L.win.spring);
        gl.uniform1f(pComp.loc('uDesk'), L.desk);
        // WR-1868: the burn. The rim and the flame drop together (the flame stays at the wick); the shadow on the desk shrinks with them.
        const drop = meltDrop(f.t);
        gl.uniform1f(pComp.loc('uShadowR'), deskShadowR(L, drop));
        gl.uniform1f(pComp.loc('uRoom'), room);
        gl.uniform1f(pComp.loc('uSpill'), SPILL_ON ? spillLevel(f.t, REDUCED) * (1 + 1.6 * bolt.a) : 0);   // WR-1881: its own flicker, up a little with the lightning
        gl.uniform1f(pComp.loc('uPx'), L.view.h / Hh);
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
        gl.uniform3f(pComp.loc('uFl2'), last.curl * SCALE, last.wide, last.tongue * SCALE);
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
        if (poemTex) { gl.deleteTexture(poemTex); glCount.textures--; }
        gl.deleteBuffer(corners); gl.deleteBuffer(ibo); glCount.buffers -= 2;
        build.dispose();
      },
    };
  },
  // The flame state the frame was drawn with (tip offset in 4K pixels for the PHYSICS section 2 check in a clip).
  health: () => ({ tipX4k: last.tipX * SCALE * 2160, len: last.len, bright: last.bright, draft: last.draft, bolt: boltNow,
    plasterMap: mapDrawn }),   // so a capture record says what it drew
});
document.getElementById('first')?.remove();   // WR-1893: run() has put its own cover on the stage
