// Candlelit Study: sound. Pure DSP (no WebAudio), run by sound.worklet.js in the page and by
// tools/audio_render.mjs --engine node. Nothing recorded, nothing looped; every layer is noise shaped live.
//   rain:    rain on the arched window, the study's own voice in ./rain.js (patter, glass ticks, fat and soft drops), a
//            little darker and further away, since the study's window is set in a deep reveal
//   wind:    soft low gusts behind the glass (the same file, on their own buffers)
//   room:    a quiet room tone: low pink noise under 220 Hz with a slow level drift, the air of a still stone room
//   sputter: now and then (one every SPUTTER_EVERY s on average, Poisson) the candle's soft sputter: a short hiss with
//            two to five tiny crackles in it, quiet and close, a little left of centre where the candle stands
// The sound does not follow the picture's clock (the picture's drafts are random access on its own time; the sound runs
// on its own sample count). Time is a sample count in doubles; randomness from prng.js (xoshiro128**, 128-bit state),
// one sub-seed per layer, so a seed always sounds the same and two layers never share a stream.
import { rng } from '../shared/prng.js';
import { Pink, OnePole, Drift, BandPass } from '../shared/dsp.js';
import { createRain } from './rain.js';

// Overall trim of the rain, wind and room tone: puts the page's own 600 s render (Chrome, through the limiter of
// audio.js and its make-up gain of about 1.7 dB) at about -23.5 LUFS at the default volume (DEFAULT_VOLUME 0.8). The
// Node render has no limiter and reads about 1.7 LU lower. At SPUTTER_MASTER this is clip C of Dec 3 2026 as it was made.
export const MASTER = 2.55;
// The sputter has its own trim (the study's first one), so raising the rain does not raise it.
export const SPUTTER_MASTER = 1.29;
// The loudest drops would reach full scale at this level (the page's limiter is too slow for a click of a few ms), so
// the voice bends them itself: untouched up to PEAK_KNEE, never over PEAK_CEIL. Only rare drop peaks get there.
export const PEAK_KNEE = 0.45, PEAK_CEIL = 0.75;
export function softPeak(x) {
  const a = Math.abs(x), span = PEAK_CEIL - PEAK_KNEE;
  return a <= PEAK_KNEE ? x : Math.sign(x) * (PEAK_KNEE + span * Math.tanh((a - PEAK_KNEE) / span));
}
// Room tone level: clip C has it 12 dB under the first study mix.
const ROOM_GAIN = 0.16 * Math.pow(10, -12 / 20);
// Mean seconds between two sputters (rare by design: a 10 min listen hears about five).
export const SPUTTER_EVERY = 120;
// A sputter lasts SPUTTER_LO..SPUTTER_HI seconds.
export const SPUTTER_LO = 0.12, SPUTTER_HI = 0.45;
// Rain level in the mix and the low-pass that darkens it (the window is further away than in rain-window).
const RAIN_GAIN = 0.9, RAIN_LP = 6500;
const BLOCK = 4096;
const CRACKLES = 5;

// Mixer (W61, WR-1898): one slider per layer, 0..1. Room tone and sputter have no slider.
//   rain: patter, body and all drops; the top of the slider (and the default) is clip C.
//   wind: the gusts; the default, half way, is clip C and the top is 6 dB over it (gain = slider / MIX_DEFAULT.wind).
// Gains glide over ~50 ms (no zipper noise).
export const MIX_LAYERS = ['rain', 'wind'];
export const MIX_DEFAULT = Object.freeze({ rain: 1, wind: 0.5 });
export function clampMix(m) {
  const out = {};
  for (const k of MIX_LAYERS) { const v = Number(m && m[k]); out[k] = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : MIX_DEFAULT[k]; }
  return out;
}
const gainsOf = (mix) => ({ rain: mix.rain / MIX_DEFAULT.rain, wind: mix.wind / MIX_DEFAULT.wind });

export function createVoice(sampleRate, seed = 'candlelit-study', opts = {}) {
  const sr = sampleRate, R = (name) => rng(seed + ':' + name);
  let target = clampMix(opts.mix), want = gainsOf(target);
  let gRain = want.rain, gWind = want.wind;
  const glide = 1 - Math.exp(-1 / (0.05 * sr));

  // Rain and wind: ./rain.js on its own sub-seed, rendered a block ahead into scratch buffers.
  const rain = createRain(sr, seed + ':rain');
  const rainL = new Float32Array(BLOCK), rainR = new Float32Array(BLOCK);
  const windL = new Float32Array(BLOCK), windR = new Float32Array(BLOCK);
  const rainLp = [new OnePole(sr, RAIN_LP), new OnePole(sr, RAIN_LP)];
  const windLp = [new OnePole(sr, RAIN_LP), new OnePole(sr, RAIN_LP)];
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
  let sputters = 0, crackles = 0, sputterPeak = 0, bent = 0;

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
        if (rainAt >= BLOCK) { rain.render(rainL, rainR, windL, windR, BLOCK); rainAt = 0; }
        if (gRain !== want.rain) gRain = Math.abs(want.rain - gRain) < 1e-6 ? want.rain : gRain + (want.rain - gRain) * glide;
        if (gWind !== want.wind) gWind = Math.abs(want.wind - gWind) < 1e-6 ? want.wind : gWind + (want.wind - gWind) * glide;
        // Every layer is scaled after its filters (filter states never see the gain).
        let l = rainLp[0].lp(rainL[rainAt]) * RAIN_GAIN * gRain + windLp[0].lp(windL[rainAt]) * RAIN_GAIN * gWind;
        let r = rainLp[1].lp(rainR[rainAt]) * RAIN_GAIN * gRain + windLp[1].lp(windR[rainAt]) * RAIN_GAIN * gWind;
        rainAt++; samples++;

        // Room tone (one source, nearly mono: it is the room, not a direction).
        const room = roomHp.hp(roomLp[1].lp(roomLp[0].lp(pinkRoom.next()))) * ROOM_GAIN * roomLvl.next();
        l += room; r += room;

        // Sputter.
        let spitL = 0, spitR = 0;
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
          sputterPeak = Math.max(sputterPeak, Math.abs(y) * SPUTTER_MASTER);
          spitL = y * sp.l; spitR = y * sp.r;
          if (++sp.n >= sp.len) {
            sp.on = false;
            untilSputter = Math.max(Math.round(sr), Math.round(gapS() * sr));
          }
        }

        const outL = l * MASTER + spitL * SPUTTER_MASTER, outR = r * MASTER + spitR * SPUTTER_MASTER;
        if (Math.abs(outL) > PEAK_KNEE) bent++;
        if (Math.abs(outR) > PEAK_KNEE) bent++;
        Lo[i] = softPeak(outL); Ro[i] = softPeak(outR);
      }
    },
    setMix(m) { target = clampMix(Object.assign({}, target, m)); want = gainsOf(target); },
    mix: () => ({ ...target }),
    // The wind's gust level (0..1) in the block rendered ahead; for the tests.
    gust: () => rain.gust(),
    trace,
    stats() {
      return { sputters, crackles, sputterPeak, bent, rain: rain.stats(), seconds: samples / sr };
    },
  };
}
