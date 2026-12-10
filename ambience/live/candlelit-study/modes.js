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
// `doc`, `storage` and `search` are injectable for tests. No imports: this file runs on the page, not in the worklet.

export const MODE_KEY = 'wa-mode-candlelit-study';
export const MODES = [{ id: 'rain', label: 'Rain' }, { id: 'piano', label: 'Piano' }];
// The levels of each mode. Rain: the page's default mix, piano off. Piano: the piano alone, no rain, no wind, no room
// tone, no candle sputter (any background noise gets in the way here: the piano is the main thing).
export const MODE_MIX = { rain: { rain: 1, wind: 0.5, room: 1, piano: 0 }, piano: { rain: 0, wind: 0, room: 0, piano: 1 } };
// What a visitor reads under the mode buttons (only what is really there; claims_check scans this string).
export const MODE_NOTE = {
  rain: '',
  piano: 'Piano mode: a soft piano played live by our own code, slow chords with a low left hand and a quiet melody. Rain and wind are off; their sliders bring them back underneath.',
};

const isMode = (m) => MODES.some((x) => x.id === m);

// ?sound=piano wins, then the stored choice, else rain.
export function pickMode(search, storage) {
  try {
    const q = new URLSearchParams(search || '').get('sound');
    if (isMode(q)) return q;
  } catch { /* odd search string: ignore */ }
  try {
    const s = storage && storage.getItem(MODE_KEY);
    if (isMode(s)) return s;
  } catch { /* blocked storage */ }
  return 'rain';
}

function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function mountPianoMode({ el, sound, mixer, doc = document, storage = defaultStorage(), search = globalThis.location ? globalThis.location.search : '' }) {
  // No sound controller (a browser without AudioWorklet): mount nothing, a button or slider there would do nothing.
  if (!sound || !sound.setMix) return null;
  let mode = pickMode(search, storage);

  const group = doc.createElement('div');
  group.className = 'wa-sound-vol wa-modes';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Sound mode');
  const buttons = MODES.map((m) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.className = 'wa-btn'; b.textContent = m.label;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => { if (m.id !== mode) setMode(m.id); }); // the pressed button keeps the visitor's levels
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
    if (mode === 'piano') level = v / 100;
    if (sound && sound.setMix) sound.setMix({ piano: v / 100 });
  });
  label.appendChild(slider);
  showPiano(0);

  // A preset never overwrites what the visitor chose: Piano moves Rain and Wind to its levels without storing them (and
  // stops the mixer storing moves), Rain brings back the visitor's own levels (mixer.own(); the defaults until moved).
  function apply(id) {
    const m = MODE_MIX[id], own = mixer && mixer.own ? mixer.own() : null;
    const rain = id === 'rain' && own ? own.rain : m.rain, wind = id === 'rain' && own ? own.wind : m.wind;
    if (mixer && mixer.keep) mixer.keep(id === 'rain');
    if (mixer && mixer.set) { mixer.set('rain', rain, { save: false }); mixer.set('wind', wind, { save: false }); }
    const piano = id === 'piano' ? level : m.piano;
    showPiano(piano);
    if (sound && sound.setMix) sound.setMix({ rain, wind, room: m.room, piano });
  }

  function setMode(id, { save = true } = {}) {
    if (!isMode(id)) return false;
    mode = id;
    buttons.forEach((b, i) => {
      const on = MODES[i].id === id;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.className = on ? 'wa-btn wa-btn-brass' : 'wa-btn';
    });
    note.textContent = MODE_NOTE[id];
    apply(id);
    if (save) { try { storage && storage.setItem(MODE_KEY, id); } catch { /* blocked storage: the mode lasts for this visit */ } }
    return true;
  }

  const host = mixer && mixer.box ? mixer.box : el;
  host.appendChild(label);
  if (el.insertBefore && mixer && mixer.box) el.insertBefore(group, mixer.box); else el.appendChild(group);
  el.appendChild(note);

  // A mode chosen earlier (or by the link) is applied at once; the rain mode leaves the visitor's own mixer levels as loaded.
  if (mode === 'piano') setMode('piano', { save: false });
  else {
    buttons[0].setAttribute('aria-pressed', 'true'); buttons[0].className = 'wa-btn wa-btn-brass';
    if (sound && sound.setMix) sound.setMix({ room: MODE_MIX.rain.room, piano: 0 });
  }
  return { mode: () => mode, setMode, buttons, slider };
}
