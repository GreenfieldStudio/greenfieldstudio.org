// Candlelit Study, Christmas scene (WR-2282): the Christmas decorations and snow, drawn on see-through canvases over the
// picture. Loaded only when the Christmas scene is chosen (modes.js mountScenes holds the Scene buttons and the switch).
// Positions come from the scene's own layout() (pane units: y up, the top of the view is 1), so they follow every window shape.
//   - a fir garland around the window arch with small warm lights that breathe slowly
//   - a wreath with a red bow on the empty wall (wide panes only: a tall pane has the picture there)
//   - snow falling outside the window (snow.js); the scene's rain is off meanwhile (the `sky` object scene.js reads)
// Decorations are drawn dim and warmer towards the candle, so they sit in the room's light.
import { layout, REVEAL } from './candle.js';
import { createSnow, glassShape } from './snow.js';
import { rng } from '../shared/prng.js';

export const FPS = 12;       // the lights
export const SNOW_FPS = 30;

// Where the garland runs: points up the left side of the arch, over it, and down the right, `out` pane units outside.
export function garlandPath(win, out = 0.018, step = 0.012) {
  const R = win.r + out, from = win.sill + 0.16, pts = [];
  for (let y = from; y < win.spring; y += step) pts.push([win.cx - R, y]);
  const n = Math.ceil(Math.PI * R / step);
  for (let i = 0; i <= n; i++) { const a = Math.PI * (1 - i / n); pts.push([win.cx + R * Math.cos(a), win.spring + R * Math.sin(a)]); }
  for (let y = win.spring - step; y > from; y -= step) pts.push([win.cx + R, y]);
  return pts;
}

// Centre and radius of the wreath, or null where the wall has no room for it.
export function wreathAt(L) {
  const va = L.view.aspect;
  if (va < 1.5) return null;
  const r = 0.085, x = L.win.x1 + (va * 0.76 - L.win.x1) * 0.52;
  return x - r > L.win.x1 + 0.06 ? { x, y: 0.72, r } : null;
}

// One needle cluster: short strokes fanning around a direction.
function sprig(g, x, y, dir, len, r, shade) {
  for (let i = 0; i < 11; i++) {
    const a = dir + r.range(-1.15, 1.15), l = len * r.range(0.55, 1.1);
    const green = Math.round(r.range(34, 62) * shade);
    g.strokeStyle = `rgb(${Math.round(green * 0.55)},${green},${Math.round(green * 0.5)})`;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
}

function berry(g, x, y, rad, shade) {
  const k = g.createRadialGradient(x - rad * 0.35, y - rad * 0.35, 0, x, y, rad);
  k.addColorStop(0, `rgb(${Math.round(215 * shade)},${Math.round(70 * shade)},${Math.round(52 * shade)})`);
  k.addColorStop(1, `rgb(${Math.round(92 * shade)},${Math.round(12 * shade)},${Math.round(14 * shade)})`);
  g.fillStyle = k; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
}

// The still parts, drawn once per size. W, H in canvas pixels. Returns the lights' places.
export function paint(g, W, H) {
  const L = layout(W / H), v = L.view, r = rng('candlelit-study:christmas');
  const px = (x) => x / v.aspect * W, py = (y) => (1 - y) / v.h * H, u = H / v.h; // u: canvas px per pane unit
  const shadeAt = (x, y) => Math.max(0.42, 1.25 - 1.35 * Math.hypot(x - L.candle.x, y - L.flame.base));
  g.clearRect(0, 0, W, H);
  g.lineCap = 'round'; g.lineWidth = Math.max(1, 0.0026 * u);
  const lights = [], path = garlandPath(L.win);
  path.forEach(([x, y], i) => {
    const [ax, ay] = path[Math.max(0, i - 1)], [bx, by] = path[Math.min(path.length - 1, i + 1)];
    const dir = Math.atan2(py(by) - py(ay), px(bx) - px(ax));
    const jx = px(x) + r.range(-0.004, 0.004) * u, jy = py(y) + r.range(-0.004, 0.004) * u;
    sprig(g, jx, jy, dir, 0.026 * u, r, shadeAt(x, y));
    sprig(g, jx, jy, dir + Math.PI, 0.022 * u, r, shadeAt(x, y));
    if (i % 17 === 9) berry(g, jx + r.range(-0.006, 0.006) * u, jy + r.range(-0.006, 0.006) * u, 0.0055 * u, shadeAt(x, y));
    if (i % 7 === 3) lights.push({ x: jx + r.range(-0.012, 0.012) * u, y: jy + r.range(-0.012, 0.012) * u, rad: 0.0036 * u, phase: r.range(0, 6.283), rate: r.range(0.35, 0.8) });
  });
  const w = wreathAt(L);
  if (w) {
    const shade = shadeAt(w.x, w.y) + 0.12;
    g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 0.025 * u; g.shadowOffsetX = 0.012 * u; g.shadowOffsetY = 0.008 * u;
    g.strokeStyle = `rgb(${Math.round(24 * shade)},${Math.round(36 * shade)},${Math.round(20 * shade)})`;
    g.lineWidth = w.r * 0.34 * u; g.beginPath(); g.arc(px(w.x), py(w.y), w.r * u, 0, Math.PI * 2); g.stroke(); g.restore();
    g.lineWidth = Math.max(1, 0.0026 * u);
    for (let i = 0; i < 120; i++) {
      const a = i / 120 * Math.PI * 2, rr = (w.r + r.range(-0.014, 0.014)) * u;
      sprig(g, px(w.x) + Math.cos(a) * rr, py(w.y) + Math.sin(a) * rr, a + Math.PI / 2 + r.range(-0.4, 0.4), 0.027 * u, r, shade * (1 - 0.18 * Math.sin(a)));
    }
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * Math.PI * 2 + 0.5;
      for (let k = 0; k < 3; k++) berry(g, px(w.x) + Math.cos(a) * w.r * u + r.range(-0.011, 0.011) * u, py(w.y) + Math.sin(a) * w.r * u + r.range(-0.011, 0.011) * u, 0.0065 * u, shade);
    }
    bow(g, px(w.x), py(w.y - w.r), 0.036 * u, shade);
  }
  return lights;
}

function bow(g, x, y, s, shade) {
  const red = (k) => `rgb(${Math.round(140 * shade * k)},${Math.round(22 * shade * k)},${Math.round(22 * shade * k)})`;
  for (const side of [-1, 1]) {
    g.fillStyle = red(1); g.beginPath(); g.moveTo(x, y);
    g.bezierCurveTo(x + side * s * 0.9, y - s * 0.85, x + side * s * 1.45, y + s * 0.25, x, y + s * 0.08); g.fill();
    g.fillStyle = red(0.78); g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + side * s * 0.35, y + s * 1.35); g.lineTo(x + side * s * 0.62, y + s * 1.18); g.lineTo(x + side * s * 0.78, y + s * 1.28); g.closePath(); g.fill();
  }
  g.fillStyle = red(1.15); g.beginPath(); g.arc(x, y + s * 0.03, s * 0.17, 0, Math.PI * 2); g.fill();
}

// How bright a light is at time t (seconds): slow, between 0.55 and 1, never all together.
export const glowAt = (light, t) => 0.775 + 0.225 * Math.sin(light.phase + t * light.rate) * Math.sin(light.phase * 1.7 + t * light.rate * 0.37);

function drawLights(g, lights, t) {
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const l of lights) {
    const a = glowAt(l, t), R = l.rad * 4.5;
    const k = g.createRadialGradient(l.x, l.y, 0, l.x, l.y, R);
    k.addColorStop(0, `rgba(255,226,166,${(0.95 * a).toFixed(3)})`);
    k.addColorStop(0.22, `rgba(255,180,90,${(0.6 * a).toFixed(3)})`);
    k.addColorStop(1, 'rgba(255,140,50,0)');
    g.fillStyle = k; g.beginPath(); g.arc(l.x, l.y, R, 0, Math.PI * 2); g.fill();
  }
  g.restore();
}

// One soft flake, drawn once and stamped for every flake.
function flakeSprite() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d'), k = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  k.addColorStop(0, 'rgba(236,242,255,1)'); k.addColorStop(0.45, 'rgba(226,234,252,.85)'); k.addColorStop(1, 'rgba(220,230,250,0)');
  g.fillStyle = k; g.fillRect(0, 0, 32, 32);
  return c;
}

// The snow canvas covers the window only. Returns draw(); clipped to the wall's opening, the glass inside the frame and the
// four panes, so the flakes are behind the frame and the bars.
function snowOn(canvas, snow, sprite, L, W, H) {
  const v = L.view, w = L.win, u = H / v.h, sh = glassShape(L, REVEAL, v.aspect);
  const px = (x) => x / v.aspect * W, py = (y) => (1 - y) / v.h * H;
  const left = Math.floor(px(w.x0)), top = Math.floor(py(w.top));
  canvas.width = Math.max(1, Math.ceil(px(w.x1)) - left); canvas.height = Math.max(1, Math.ceil(py(w.sill)) - top);
  const css = (n, of) => (100 * n / of) + '%';
  canvas.style.left = css(left, W); canvas.style.top = css(top, H); canvas.style.width = css(canvas.width, W); canvas.style.height = css(canvas.height, H);
  const g = canvas.getContext('2d');
  const arch = (p, a, map) => { // an arch (sill, spring, radius) as a path, through `map`
    const pt = (x, y) => { const [X, Y] = map(x, y); return [px(X) - left, py(Y) - top]; };
    p.moveTo(...pt(a.cx - a.r, a.sill)); p.lineTo(...pt(a.cx - a.r, a.spring));
    for (let i = 1; i <= 32; i++) { const t = Math.PI * (1 - i / 32); p.lineTo(...pt(a.cx + a.r * Math.cos(t), a.spring + a.r * Math.sin(t))); }
    p.lineTo(...pt(a.cx + a.r, a.sill)); p.closePath();
  };
  const wall = new Path2D(), glass = new Path2D(), panes = new Path2D();
  arch(wall, { cx: w.cx, r: w.r, sill: w.sill, spring: w.spring }, (x, y) => [x, y]);
  arch(glass, sh.pane, sh.at);
  const [bx, by] = sh.at(w.cx, w.spring), half = sh.bars * (1 - REVEAL.S) * u, X = px(bx) - left, Y = py(by) - top;
  for (const [x0, x1] of [[0, X - half], [X + half, canvas.width]]) {
    for (const [y0, y1] of [[0, Y - half], [Y + half, canvas.height]]) panes.rect(x0, y0, x1 - x0, y1 - y0);
  }
  return () => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.save(); g.clip(wall); g.clip(glass); g.clip(panes);
    for (const f of snow.flakes) {
      const [x, y] = sh.at(f.x, f.y), d = Math.max(1.4, 3.0 * f.r * u);
      g.globalAlpha = f.layer === 0 ? 0.55 : f.layer === 1 ? 0.78 : 0.9;
      g.drawImage(sprite, px(x) - left - d / 2, py(y) - top - d / 2, d, d);
    }
    // a little snow lying along the foot of the glass
    g.globalAlpha = 0.5; g.fillStyle = 'rgb(196,208,232)';
    const [, y0] = sh.at(w.cx, sh.pane.sill), base = py(y0) - top;
    g.beginPath(); g.moveTo(0, canvas.height);
    for (let i = 0; i <= 24; i++) g.lineTo(canvas.width * i / 24, base - u * (0.006 + 0.005 * Math.sin(i * 0.9) * Math.sin(i * 0.37 + 1)));
    g.lineTo(canvas.width, canvas.height); g.fill();
    g.restore();
  };
}

// The Christmas layer over #scene. show(false) hides it and stops its clock.
export function mountChristmas(scene = document.getElementById('scene')) {
  const falls = document.createElement('canvas'), top = document.createElement('canvas'), still = document.createElement('canvas');
  falls.id = 'christmas-snow'; top.id = 'christmas';
  for (const c of [falls, top]) { c.setAttribute('aria-hidden', 'true'); c.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none'; }
  top.style.width = top.style.height = '100%';
  scene.insertAdjacentElement('afterend', top);
  scene.insertAdjacentElement('afterend', falls);
  const g = top.getContext('2d'), calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, sprite = flakeSprite();
  let lights = [], W = 0, H = 0, on = false, held = false, snow = null, drawSnow = () => {}, shape = '';
  let clock = 0, lastLight = 0, lastSnow = 0, raf = 0;
  const drawTop = () => { g.clearRect(0, 0, W, H); g.drawImage(still, 0, 0); drawLights(g, lights, calm ? 0 : clock); };
  const size = () => {
    const w = scene.clientWidth, h = scene.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!w || !h || !on) return;
    W = Math.round(w * dpr); H = Math.round(h * dpr);
    top.width = still.width = W; top.height = still.height = H;
    const L = layout(W / H), next = [L.win.x0, L.win.x1, L.win.top].join();
    if (next !== shape) { shape = next; snow = createSnow(L.win); } // a new window shape starts its own fall
    lights = paint(still.getContext('2d'), W, H);
    drawSnow = snowOn(falls, snow, sprite, L, W, H);
    drawTop(); drawSnow();
  };
  const step = (dt) => { clock += dt; snow?.step(dt); drawSnow(); drawTop(); };
  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const paused = held || window.WA?.health?.().running === false;
    if (now - lastSnow >= 1000 / SNOW_FPS - 2) {
      const dt = lastSnow ? Math.min(0.25, (now - lastSnow) / 1000) : 0;
      lastSnow = now;
      if (!paused) { clock += dt; snow?.step(dt); drawSnow(); }
    }
    if (!paused && now - lastLight >= 1000 / FPS) { lastLight = now; drawTop(); }
  };
  new ResizeObserver(size).observe(scene);
  const show = (yes) => {
    on = yes;
    // style.display, not `hidden`: ui.css sets .wa-stage canvas { display: block }, which wins over [hidden].
    falls.style.display = top.style.display = yes ? '' : 'none';
    cancelAnimationFrame(raf); lastSnow = 0;
    if (!yes) return;
    size();
    if (!calm) raf = requestAnimationFrame(tick);
  };
  show(false);
  // For the capture tool: hold the page's own clock and advance by hand.
  window.WA_XMAS = { hold: (h) => { held = h; }, step };
  return { show };
}
