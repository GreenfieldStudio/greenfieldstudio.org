// Candlelit Study: the rain on its window (WR-1898). Pure DSP, used by ./sound.js only. It is the study's own copy of the
// rain voice, so the study no longer changes when the rain-window page's sound does (and the other way round).
// Base: the rain-window voice of web-ambient 177f740 (rated 4 of 5). On top of it, clip "C" of the owner's listening card
// of Thu Dec 3 2026 ("rain C sounds best"): less background, more drops.
//   rain: patter (a stereo hiss above 1.4 kHz) and a little low body, both 11 dB under the base; glass ticks (18 per
//         second); rarer fat drops; and a layer of many soft drops (120 per second)
//   wind: soft low gusts behind the glass, 12 dB under the base, with a gust-coupled cutoff
// The two are written to separate buffers, so the study's mixer sets each without touching the other.
import { rng } from '../shared/prng.js';
import { Pink, OnePole, Drift, NoiseTicks } from '../shared/dsp.js';

const db = (x) => Math.pow(10, x / 20);
// The base voice's trim.
const MASTER = 3.63;
// Clip C: the balance of the two layers (the base voice's mixer at 0.8 / 0.6) and the cuts on top of it.
export const RAIN_MIX = 0.8, WIND_MIX = 0.6;
export const BED_DB = -11, BODY_DB = -11, GUST_DB = -12;
export const TICK_RATE = 18, SOFT_RATE = 120;

export function createRain(sampleRate, seed) {
  const sr = sampleRate, R = (name) => rng(seed + ':' + name);
  const rain = new Drift(R('rain'), sr, { lo: 0.72, hi: 1.12, every: 25, glide: 9 });

  // Patter: two independent pink sources (wide stereo), band 1.4-3.2 kHz, plus a low-passed body under 700 Hz.
  const pinkL = new Pink(R('pinkL')), pinkR = new Pink(R('pinkR')), pinkB = new Pink(R('pinkB'));
  const hiL = [new OnePole(sr, 1400), new OnePole(sr, 1400)], hiR = [new OnePole(sr, 1400), new OnePole(sr, 1400)];
  const loL = [new OnePole(sr, 3200), new OnePole(sr, 3200)], loR = [new OnePole(sr, 3200), new OnePole(sr, 3200)];
  const bodyLp = [new OnePole(sr, 700), new OnePole(sr, 700)], bodyHp = new OnePole(sr, 70);
  const shimmerL = new Drift(R('shimmerL'), sr, { lo: 0.85, hi: 1.15, every: 1.6, glide: 0.6 });
  const shimmerR = new Drift(R('shimmerR'), sr, { lo: 0.85, hi: 1.15, every: 1.6, glide: 0.6 });
  const bed = 0.34 * db(BED_DB), low = 0.16 * db(BODY_DB), gustCut = WIND_MIX * db(GUST_DB);

  // Glass ticks (many, small, bright), fat drops (rarer, lower, longer) and soft drops (very many, quiet).
  const ticks = new NoiseTicks(R('ticks'), R('ticksNoise'), sr,
    { rate: TICK_RATE, hzLo: 1800, hzHi: 4500, qLo: 2, qHi: 6, decayLo: 0.0006, decayHi: 0.0028, gainLo: 0.06, gainHi: 0.5, voices: 12 });
  const fat = new NoiseTicks(R('fat'), R('fatNoise'), sr,
    { rate: 1.6, hzLo: 900, hzHi: 2400, qLo: 3, qHi: 8, decayLo: 0.003, decayHi: 0.009, gainLo: 0.08, gainHi: 0.45, voices: 4 });
  const soft = new NoiseTicks(R('soft'), R('softNoise'), sr,
    { rate: SOFT_RATE, hzLo: 1000, hzHi: 3800, qLo: 3, qHi: 9, decayLo: 0.0012, decayHi: 0.005, gainLo: 0.056, gainHi: 0.196, voices: 48 });

  // Wind: one pink source, gust level and cutoff from one drift; slow pan drift so it moves across the window.
  const pinkW = new Pink(R('wind'));
  const gust = new Drift(R('gust'), sr, { lo: 0, hi: 1, every: 7, glide: 2.8 });
  const windPan = new Drift(R('windPan'), sr, { lo: 0.3, hi: 0.7, every: 15, glide: 8 });
  const windLp = [new OnePole(sr, 300), new OnePole(sr, 300)], windHp = new OnePole(sr, 35);

  const out = [0, 0];
  let n = 0, gustNow = 0;
  return {
    // Fills L, R (rain) and WL, WR (wind) with n samples.
    render(L, R, WL, WR, count) {
      for (let i = 0; i < count; i++, n++) {
        const k = rain.next();

        // Patter: high band (two cascaded high-passes for a steeper edge), shimmer per side.
        const l = loL[1].lp(loL[0].lp(hiL[1].hp(hiL[0].hp(pinkL.next())))) * shimmerL.next();
        const r = loR[1].lp(loR[0].lp(hiR[1].hp(hiR[0].hp(pinkR.next())))) * shimmerR.next();
        const body = bodyHp.hp(bodyLp[1].lp(bodyLp[0].lp(pinkB.next())));
        const pat = bed * k * k;
        out[0] = l * pat + body * low * k;
        out[1] = r * pat + body * low * k;

        ticks.add(out, k * k);
        fat.add(out, k);
        soft.add(out, k);
        L[i] = out[0] * RAIN_MIX * MASTER; R[i] = out[1] * RAIN_MIX * MASTER;

        // Wind: gust^2 for soft lulls and short swells; the cutoff opens with the gust (one-pole set every 32 samples).
        const g = gust.next(), gg = g * g;
        gustNow = g;
        if ((n & 31) === 0) { const hz = 160 + 420 * gg; windLp[0].set(hz); windLp[1].set(hz); }
        const w = windHp.hp(windLp[1].lp(windLp[0].lp(pinkW.next()))) * (0.05 + 0.5 * gg) * gustCut;
        const p = windPan.next();
        WL[i] = w * Math.cos(p * Math.PI / 2) * 1.41 * MASTER;
        WR[i] = w * Math.sin(p * Math.PI / 2) * 1.41 * MASTER;
      }
    },
    // The gust level (0..1) at the last sample rendered; the tests use it to find the gusts.
    gust: () => gustNow,
    stats() {
      return { ticks: ticks.count, ticksDropped: ticks.dropped, fat: fat.count, fatDropped: fat.dropped,
        soft: soft.count, softDropped: soft.dropped };
    },
  };
}
