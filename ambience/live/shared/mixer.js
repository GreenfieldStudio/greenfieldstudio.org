// web-ambient sound mixer (W55, BRIEF.md section 9): one range slider per sound layer, under the volume control.
// 100 % is today's mix and the top of every slider, so the mixer only ever makes a layer quieter (never louder than the
// default render). Levels are kept per visitor in localStorage (every access in try/catch; the page works without it).
//
//   import { mountMixer } from '../shared/mixer.js';
//   mountMixer({ el: document.getElementById('sound'), sound, key: 'wa-mix-rain-window',
//     layers: [{ id: 'glass', label: 'Rain on glass' }, { id: 'wind', label: 'Wind' }] });
//
// `sound` is the controller mountSound() returns (setMix); `doc`/`storage` are injectable for tests.
// Returns { mix(), own(), inputs, box, set(id, 0..1, { save }), keep(bool) }; without a sound controller set() returns false.

export function loadMix(storage, key, layers) {
  const mix = {};
  for (const l of layers) mix[l.id] = Number.isFinite(l.def) ? Math.min(1, Math.max(0, l.def)) : 1; // l.def: optional start level
  try {
    const saved = JSON.parse(storage.getItem(key) || 'null');
    if (saved && typeof saved === 'object') {
      for (const l of layers) {
        const v = Number(saved[l.id]);
        if (Number.isFinite(v)) mix[l.id] = Math.min(1, Math.max(0, v));
      }
    }
  } catch { /* blocked or corrupt storage: today's mix */ }
  return mix;
}

export function saveMix(storage, key, mix) {
  try { storage.setItem(key, JSON.stringify(mix)); return true; } catch { return false; }
}

function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function mountMixer({ el, sound, key, layers, doc = document, storage = defaultStorage() }) {
  const store = storage || { getItem: () => null, setItem: () => { throw new Error('no storage'); } };
  const mix = loadMix(store, key, layers);
  const own = { ...mix }; // the visitor's stored levels; a preset changes `mix` only
  if (!sound || !sound.setMix) return { mix: () => ({ ...mix }), own: () => ({ ...own }), inputs: [], set: () => false, keep: () => {} };
  sound.setMix(mix);
  let keeping = true; // false (keep(false)): a moved slider is heard but not the visitor's stored level

  const box = doc.createElement('fieldset');
  box.className = 'wa-mixer';
  const legend = doc.createElement('legend');
  legend.textContent = 'Sound mix';
  box.appendChild(legend);

  const inputs = [];
  for (const l of layers) {
    const label = doc.createElement('label');
    label.className = 'wa-sound-vol wa-mixer-layer';
    label.textContent = l.label + ' ';
    const slider = doc.createElement('input');
    slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.step = '1';
    slider.value = String(Math.round(mix[l.id] * 100));
    slider.setAttribute('aria-valuetext', `${slider.value} %`);
    slider.addEventListener('input', () => {
      const v = Math.min(100, Math.max(0, Number(slider.value) || 0));
      mix[l.id] = v / 100;
      slider.setAttribute('aria-valuetext', `${v} %`);
      sound.setMix({ [l.id]: mix[l.id] });
      if (keeping) { own[l.id] = mix[l.id]; saveMix(store, key, own); }
    });
    label.appendChild(slider);
    box.appendChild(label);
    inputs.push(slider);
  }
  el.appendChild(box);
  // set(id, 0..1, { save }): moves a slider from code; save: false (a preset) stores nothing, own() keeps the visitor's level.
  const set = (id, value, { save = true } = {}) => {
    const i = layers.findIndex((l) => l.id === id);
    if (i < 0) return false;
    const n = Number(value), v = Math.min(1, Math.max(0, Number.isFinite(n) ? n : 1)), s = inputs[i];
    mix[id] = v; s.value = String(Math.round(v * 100)); s.setAttribute('aria-valuetext', `${s.value} %`);
    sound.setMix({ [id]: v });
    if (save) { own[id] = v; saveMix(store, key, own); }
    return true;
  };
  return { mix: () => ({ ...mix }), own: () => ({ ...own }), inputs, box, set, keep: (on) => { keeping = !!on; } };
}
