// Candlelit Study: the sound modes (WR-1871). "Rain" is the page's sound as it always was (rain on the window, wind, room
// tone, the candle's sputter). "Piano" is the night-study version: a soft piano (piano.js) alone.
// A mode is only a preset of the voice's levels (sound.js: rain, wind, room, piano). The Rain, Wind and Piano sliders work
// on top of either preset: in the piano mode Rain and Wind start at 0 and bring their layer back underneath. Room tone and
// sputter have no slider. A preset is never stored, and neither is a level moved while the piano mode is on, so the
// visitor's own Rain and Wind levels of the rain mode survive; the Piano slider is for this visit only.
// Nothing here makes sound by itself: the page's "Sound on" does that.
//
//   import { mountPianoMode } from './modes.js';
//   const mixer = mountMixer({ ... }); mountPianoMode({ el: document.getElementById('sound'), sound, mixer });
//
// The mode is kept per visitor in localStorage (every access in try/catch) and can be set by the link: ?sound=piano.
// `doc`, `storage` and `search` are injectable for tests. No static imports: this file runs on the page, not in the worklet;
// the Christmas layer (christmas.js) is imported only when that scene is chosen (mountScenes).

export const MODE_KEY = 'wa-mode-candlelit-study';
export const MODES = [{ id: 'rain', label: 'Rain' }, { id: 'piano', label: 'Piano' }, { id: 'carols', label: 'Carols' }];
// The levels of each mode. Rain: the page's default mix, piano off. Piano: the piano alone, no rain, no wind, no room
// tone, no candle sputter (any background noise gets in the way here: the piano is the main thing).
// WR-2282: carols is the piano mix with `carols: 1`, which sound.js reads to put the carols (carols.js) on the piano.
export const MODE_MIX = { rain: { rain: 1, wind: 0.5, room: 1, piano: 0, carols: 0 }, piano: { rain: 0, wind: 0, room: 0, piano: 1, carols: 0 },
  carols: { rain: 0, wind: 0, room: 0, piano: 1, carols: 1 } };
// What a visitor reads under the mode buttons (only what is really there; claims_check scans this string).
const BOTH_OFF = 'Rain and wind are off; their sliders bring them back underneath.';
export const MODE_NOTE = {
  rain: '',
  piano: `Piano mode: a soft piano played live by our own code, slow chords with a low left hand and a quiet melody. ${BOTH_OFF}`,
  carols: `Carols: Silent Night, Jingle Bells and Deck the Halls, played live on a soft piano by our own code. ${BOTH_OFF}`,
};
// WR-2282: while it snows outside (the Christmas scene) the rain sound is not offered: no Rain button, no Rain slider, the
// rain layer held at 0, so nothing on the page sounds like rain at a window that shows snow. Wind stays.
export const noteFor = (id, snow) => (snow ? MODE_NOTE[id].replace(BOTH_OFF, 'Wind is off; its slider brings it back underneath.') : MODE_NOTE[id]);

const isMode = (m) => MODES.some((x) => x.id === m);

// The Christmas scene: off unless the link says ?christmas=1 or the visitor picks it. To switch it by date later, set XMAS
// to the first and last day as month * 100 + day, e.g. [1201, 106] (Dec 1 to Jan 6); ?christmas=0 then still shows the
// plain study.
export const XMAS = null;
export function christmasOn(search = '', date = new Date(), range = XMAS) {
  const q = /[?&]christmas=([01])(&|$)/.exec(search || '');
  if (q) return q[1] === '1';
  if (!range) return false;
  const day = (date.getMonth() + 1) * 100 + date.getDate(), [from, to] = range;
  return from <= to ? day >= from && day <= to : day >= from || day <= to;
}
export const SNOW_LABEL = 'A candle burning on a wooden desk in front of an arched window with snow falling outside, a fir garland with small lights around it';

// WR-2282: shows which button of a row is chosen (the forced-colors rule in index.html keeps it visible under a contrast
// theme). Also used by the Scene row.
export function mark(b, on) {
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.className = on ? 'wa-btn wa-btn-brass' : 'wa-btn';
}

// ?sound=piano wins, then the stored choice, else `fallback` (rain; carols on a Christmas visit).
export function pickMode(search, storage, fallback = 'rain') {
  try {
    const q = new URLSearchParams(search || '').get('sound');
    if (isMode(q)) return q;
  } catch { /* odd search string: ignore */ }
  try {
    const s = storage && storage.getItem(MODE_KEY);
    if (isMode(s)) return s;
  } catch { /* blocked storage */ }
  return isMode(fallback) ? fallback : 'rain';
}

function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function mountPianoMode({ el, sound, mixer, doc = document, storage = defaultStorage(), search = globalThis.location ? globalThis.location.search : '', fallback = 'rain' }) {
  // No sound controller (a browser without AudioWorklet): mount nothing, a button or slider there would do nothing.
  if (!sound || !sound.setMix) return null;
  let mode = pickMode(search, storage, fallback);
  let snow = false, forced = false; // forced: the snow moved the sound off rain, so leaving the snow brings rain back

  const group = doc.createElement('div');
  group.className = 'wa-sound-vol wa-modes';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Sound mode');
  const name = doc.createElement('span');
  name.textContent = 'Sound ';
  group.appendChild(name);
  if (group.style) group.style.flexBasis = '100%';
  const buttons = MODES.map((m) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.className = 'wa-btn'; b.textContent = m.label;
    b.setAttribute('aria-pressed', 'false');
    // The pressed button keeps the visitor's levels; any press is the visitor's own choice, so the snow no longer owns the mode
    // and the choice is stored even when the snow had already picked it (review round 2).
    b.addEventListener('click', () => { forced = false; if (m.id !== mode) setMode(m.id); else store(m.id); });
    group.appendChild(b);
    return b;
  });
  const note = doc.createElement('p');
  note.className = 'wa-sound-status';
  note.setAttribute('aria-live', 'polite');

  // The piano slider joins the mixer's box (or gets one of its own when there is none).
  const label = doc.createElement('label');
  label.className = 'wa-sound-vol wa-mixer-layer';
  label.textContent = 'Piano ';
  const slider = doc.createElement('input');
  slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.step = '1';
  const showPiano = (v) => { slider.value = String(Math.round(v * 100)); slider.setAttribute('aria-valuetext', `${slider.value} %`); };
  let level = MODE_MIX.piano.piano; // the piano mode's level as the visitor left it, for this visit
  slider.addEventListener('input', () => {
    const v = Math.min(100, Math.max(0, Number(slider.value) || 0));
    slider.setAttribute('aria-valuetext', `${v} %`);
    if (mode !== 'rain') level = v / 100; // piano and carols share the piano's level
    if (sound && sound.setMix) sound.setMix({ piano: v / 100 });
  });
  label.appendChild(slider);
  showPiano(0);

  // A preset never overwrites what the visitor chose: Piano moves Rain and Wind to its levels without storing them (and
  // stops the mixer storing moves), Rain brings back the visitor's own levels (mixer.own(); the defaults until moved).
  function apply(id) {
    const m = MODE_MIX[id], own = mixer && mixer.own ? mixer.own() : null;
    const rain = snow ? 0 : id === 'rain' && own ? own.rain : m.rain, wind = id === 'rain' && own ? own.wind : m.wind;
    if (mixer && mixer.keep) mixer.keep(id === 'rain');
    if (mixer && mixer.set) { mixer.set('rain', rain, { save: false }); mixer.set('wind', wind, { save: false }); }
    const piano = m.piano > 0 ? level : m.piano;
    showPiano(piano);
    if (sound && sound.setMix) sound.setMix({ rain, wind, room: m.room, piano, carols: m.carols });
  }

  function setMode(id, { save = true } = {}) {
    if (!isMode(id) || (snow && id === 'rain')) return false;
    // (a new mode sets its own Rain level: the level the snow took away is no longer the visitor's, even if this mode is
    // left and chosen again before the snow ends; Codex review of greenfieldstudio.org#48)
    if (id !== mode) rainBefore = null;
    mode = id;
    buttons.forEach((b, i) => mark(b, MODES[i].id === id));
    note.textContent = noteFor(id, snow);
    apply(id);
    if (save) store(id);
    return true;
  }
  function store(id) {
    try { storage && storage.setItem(MODE_KEY, id); } catch { /* blocked storage: the mode lasts for this visit */ }
  }

  // WR-2282: the Christmas scene calls this. Snow hides the Rain button and the Rain slider (the rain layer stays at 0); a
  // rain mode moves to the carols for the snow, and back to rain when the snow ends, unless the visitor picked a sound since.
  // Nothing here is stored.
  // Review round 2: under the piano or the carols the snow moves only the rain layer (to 0) and gives the visitor's level
  // back when it ends, if the mode is still the same; Wind and the piano keep the levels the visitor set.
  const rainRow = mixer && mixer.inputs && mixer.inputs[0] ? mixer.inputs[0].parentNode : null;
  let rainBefore = null; // { mode, rain }: the Rain level the snow took away, for the end of the snow
  function holdRain(v) {
    if (mixer && mixer.set) mixer.set('rain', v, { save: false });
    if (sound && sound.setMix) sound.setMix({ rain: v });
  }
  function setSnow(on) {
    on = !!on;
    if (on === snow) return;
    snow = on;
    // style.display, not `hidden`: .wa-btn and .wa-sound-vol set display: inline-flex, which wins over [hidden].
    for (const x of [buttons[0], rainRow]) if (x && x.style) x.style.display = on ? 'none' : '';
    if (on && mode === 'rain') { forced = true; rainBefore = null; setMode('carols', { save: false }); }
    else if (!on && forced) { forced = false; setMode('rain', { save: false }); }
    else if (on) {
      const was = mixer && mixer.mix ? Number(mixer.mix().rain) : NaN;
      rainBefore = Number.isFinite(was) ? { mode, rain: was } : null;
      holdRain(0);
    } else if (rainBefore && rainBefore.mode === mode) holdRain(rainBefore.rain);
    if (!on) rainBefore = null;
    note.textContent = noteFor(mode, snow);
  }

  const host = mixer && mixer.box ? mixer.box : el;
  host.appendChild(label);
  if (el.insertBefore && mixer && mixer.box) el.insertBefore(group, mixer.box); else el.appendChild(group);
  el.appendChild(note);

  // A mode chosen earlier (or by the link) is applied at once; the rain mode leaves the visitor's own mixer levels as loaded.
  if (mode !== 'rain') setMode(mode, { save: false });
  else {
    mark(buttons[0], true);
    if (sound && sound.setMix) sound.setMix({ room: MODE_MIX.rain.room, piano: 0, carols: 0 });
  }
  return { mode: () => mode, setMode, setSnow, buttons, slider };
}

// WR-2282: the Scene buttons (Study, Christmas), above the sound buttons. `sky` is the object scene.js reads each frame,
// `modes` what mountPianoMode returned (or null). The decorations and the snow (christmas.js, snow.js) are fetched only when
// the Christmas scene is first chosen: `mount(scene)` returns the layer or a promise of it.
const loadChristmas = (scene) => import('./christmas.js').then((x) => x.mountChristmas(scene));
export function mountScenes({ el, sky, modes = null, doc = document, search = globalThis.location ? globalThis.location.search : '',
  history = globalThis.history, mount = loadChristmas }) {
  const scene = doc.getElementById('scene'), plain = scene ? scene.getAttribute('aria-label') : null;
  let layer = null, now = false;
  const group = doc.createElement('div');
  group.className = 'wa-sound-vol wa-modes wa-scenes';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Scene');
  const name = doc.createElement('span');
  name.textContent = 'Scene ';
  if (group.style) group.style.flexBasis = '100%';
  group.appendChild(name);
  const buttons = ['Study', 'Christmas'].map((label, i) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.className = 'wa-btn'; b.textContent = label;
    b.addEventListener('click', () => { if (!!i !== now) set(!!i, true); });
    group.appendChild(b);
    return b;
  });
  function set(xmas, byClick) {
    now = xmas;
    buttons.forEach((b, i) => mark(b, !!i === xmas));
    if (modes && modes.setSnow) modes.setSnow(xmas);
    if (plain) scene.setAttribute('aria-label', xmas ? SNOW_LABEL : plain);
    // The rain outside stops only once the snow layer is there (no empty window while christmas.js loads or hangs).
    if (!xmas) sky.snow = false;
    if (xmas && !layer) {
      // A layer that cannot load leaves the plain study (rain, address back to christmas=0); the next click tries again.
      const p = layer = Promise.resolve().then(() => mount(scene)).catch(() => null);
      p.then((l) => { if (!l && layer === p) { layer = null; if (now) set(false, true); } });
    }
    if (layer) layer.then((l) => { if (l) { l.show(now); sky.snow = now; } });
    if (!byClick) return;
    try { // keep the choice in the address, so a reload keeps it
      const url = new URL(globalThis.location.href); url.searchParams.set('christmas', xmas ? '1' : '0'); history.replaceState(null, '', url);
    } catch { /* an odd address: the choice lasts for this visit */ }
  }
  el.insertBefore(group, el.firstChild);
  set(christmasOn(search), false);
  return { buttons, set: (xmas) => set(xmas, true), on: () => now, ready: () => layer || Promise.resolve(null) };
}
