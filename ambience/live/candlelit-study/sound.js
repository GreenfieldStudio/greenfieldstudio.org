// Candlelit Study: sound. Pure DSP (no WebAudio), run by sound.worklet.js in the page and by
// tools/audio_render.mjs --engine node. Nothing recorded, nothing looped; every layer is noise shaped live.
//   rain:    rain on the arched window, the rain-window voice (patter, glass ticks, fat drops, soft wind) a little
//            darker and further away, since the study's window is set in a deep reveal
//   room:    a quiet room tone: low pink noise under 220 Hz with a slow level drift, the air of a still stone room
//   sputter: now and then (one every SPUTTER_EVERY s on average, Poisson) the candle's soft sputter: a short hiss with
//            two to five tiny crackles in it, quiet and close, a little left of centre where the candle stands
// The sound does not follow the picture's clock (the picture's drafts are random access on its own time; the sound runs
// on its own sample count). Time is a sample count in doubles; randomness from prng.js (xoshiro128**, 128-bit state),
// one sub-seed per layer, so a seed always sounds the same and two layers never share a stream.
import { rng } from '../shared/prng.js';
import { Pink, OnePole, Drift, BandPass } from '../shared/dsp.js';
import { createVoice as createRain } from '../rain-window/sound.js';

// Overall trim: puts the 600 s render at about -22 LUFS at the default volume (audio.js DEFAULT_VOLUME 0.8).
export const MASTER = 1.29;
// Mean seconds between two sputters (rare by design: a 10 min listen hears about five).
export const SPUTTER_EVERY = 120;
// A sputter lasts SPUTTER_LO..SPUTTER_HI seconds.
export const SPUTTER_LO = 0.12, SPUTTER_HI = 0.45;
// Rain level in the mix and the low-pass that darkens it (the window is further away than in rain-window).
const RAIN_GAIN = 0.9, RAIN_LP = 6500;
const BLOCK = 4096;
const CRACKLES = 5;

// Mixer (W61): one gain per layer group, 0..1. 1 is today's mix, so the top of a slider is never louder than the default.
//   rain: the window rain; room: room tone and the candle's sputters. Gains glide over ~50 ms (no zipper noise).
export const MIX_LAYERS = ['rain', 'room'];
export function clampMix(m) {
  const out = {};
  for (const k of MIX_LAYERS) { const v = Number(m && m[k]); out[k] = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; }
  return out;
}

export function createVoice(sampleRate, seed = 'candlelit-study', opts = {}) {
  const sr = sampleRate, R = (name) => rng(seed + ':' + name);
  let target = clampMix(opts.mix);
  let gRain = target.rain, gRoom = target.room;
  const glide = 1 - Math.exp(-1 / (0.05 * sr));

  // Rain: the rain-window voice on its own sub-seed, rendered a block ahead into scratch buffers.
  const rain = createRain(sr, seed + ':rain');
  const rainL = new Float32Array(BLOCK), rainR = new Float32Array(BLOCK);
  const rainLp = [new OnePole(sr, RAIN_LP), new OnePole(sr, RAIN_LP)];
  let rainAt = BLOCK;

  // Room tone.
  const pinkRoom = new Pink(R('room'));
  const roomLp = [new OnePole(sr, 220), new OnePole(sr, 220)], roomHp = new OnePole(sr, 30);
  const roomLvl = new Drift(R('roomLvl'), sr, { lo: 0.8, hi: 1.15, every: 40, glide: 20 });

  // Sputter: one at a time; the gap to the next is drawn when one ends (exponential, mean SPUTTER_EVERY).
  const spR = R('sputter'), spNoise = new Pink(R('sputterNoise')), tickNoise = R('sputterTick');
  const hissBp = new BandPass(sr, 3200, 1.2), hissLp = new OnePole(sr, 7000);
  const ticks = Array.from({ length: CRACKLES }, () => ({ at: 0, env: 0, mul: 0, bp: new BandPass(sr, 2000, 3), on: false }));
  const gapS = () => -Math.log(1 - spR.next()) * SPUTTER_EVERY;
  // The first sputter comes after at least 30 s, so a short visit does not start with one.
  let untilSputter = Math.round((30 + gapS()) * sr);
  const sp = { on: false, n: 0, len: 0, gain: 0, l: 0, r: 0 };
  let sputters = 0, crackles = 0, sputterPeak = 0;

  function startSputter() {
    sp.on = true; sp.n = 0; sp.len = Math.round(spR.range(SPUTTER_LO, SPUTTER_HI) * sr);
    sp.gain = spR.range(0.12, 0.26);
    hissBp.set(spR.range(2400, 4200), 1.2);
    const pan = spR.range(0.38, 0.48);
    sp.l = Math.cos(pan * Math.PI / 2) * 1.41; sp.r = Math.sin(pan * Math.PI / 2) * 1.41;
    // Two to five crackles at random places in the hiss, each a tiny resonant burst.
    const k = 2 + Math.floor(spR.next() * 4);
    for (let i = 0; i < CRACKLES; i++) {
      const t = ticks[i];
      t.on = i < k; t.env = 0;
      t.at = Math.floor(spR.next() * (sp.len - 1));
      t.amp = spR.range(0.08, 0.22);
      t.mul = Math.exp(-1 / (spR.range(0.0006, 0.0025) * sr));
      t.bp.x1 = t.bp.x2 = t.bp.y1 = t.bp.y2 = 0; t.bp.set(spR.range(1500, 5000), spR.range(1.5, 4));
      if (t.on) crackles++;
    }
    sputters++;
  }

  const trace = opts.trace ? { sputterAt: [] } : null;
  let samples = 0;

  return {
    // Fills L and R (Float32Array or arrays) with n samples.
    render(Lo, Ro, count) {
      for (let i = 0; i < count; i++) {
        if (rainAt >= BLOCK) { rain.render(rainL, rainR, BLOCK); rainAt = 0; }
        if (gRain !== target.rain) gRain = Math.abs(target.rain - gRain) < 1e-6 ? target.rain : gRain + (target.rain - gRain) * glide;
        if (gRoom !== target.room) gRoom = Math.abs(target.room - gRoom) < 1e-6 ? target.room : gRoom + (target.room - gRoom) * glide;
        // Every layer is scaled after its filters (filter states never see the gain), and x * 1 is exact, so at 1/1 the
        // output is sample-identical to the voice before the mixer.
        let l = rainLp[0].lp(rainL[rainAt]) * RAIN_GAIN * gRain, r = rainLp[1].lp(rainR[rainAt]) * RAIN_GAIN * gRain;
        rainAt++; samples++;

        // Room tone (one source, nearly mono: it is the room, not a direction).
        const room = roomHp.hp(roomLp[1].lp(roomLp[0].lp(pinkRoom.next()))) * 0.16 * roomLvl.next();
        l += room * gRoom; r += room * gRoom;

        // Sputter.
        if (!sp.on && --untilSputter <= 0) { startSputter(); if (trace) trace.sputterAt.push(samples / sr); }
        if (sp.on) {
          const k = sp.n, x = k / sp.len;
          // Quick rise, longer fall: the wick spits, then settles.
          const env = Math.min(1, x / 0.15) * (1 - x) ** 1.5;
          let y = hissLp.lp(hissBp.next(spNoise.next())) * env * sp.gain;
          for (const t of ticks) {
            if (!t.on) continue;
            if (k === t.at) t.env = t.amp;
            if (t.env > 0) {
              y += t.bp.next((tickNoise.next() * 2 - 1) * t.env) * sp.gain * 6;
              t.env *= t.mul; if (t.env < 1e-5) t.env = 0;
            }
          }
          sputterPeak = Math.max(sputterPeak, Math.abs(y) * MASTER);
          l += y * sp.l * gRoom; r += y * sp.r * gRoom;
          if (++sp.n >= sp.len) {
            sp.on = false;
            untilSputter = Math.max(Math.round(sr), Math.round(gapS() * sr));
          }
        }

        Lo[i] = l * MASTER; Ro[i] = r * MASTER;
      }
    },
    setMix(m) { target = clampMix(Object.assign({}, target, m)); },
    mix: () => ({ ...target }),
    trace,
    stats() {
      return { sputters, crackles, sputterPeak, rain: rain.stats(), seconds: samples / sr };
    },
  };
}
