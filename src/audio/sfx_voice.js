// MUGEN CITY — formant voices ("gibberish" syllables by gender / mood), screams and animal calls.
// Pure DSP (see dsp.js). Japanese-like CV syllables: consonant onset + one of a i u e o.

import { white, pink, svf, lp, hp, ad, env, gain, drive, mix, normalize, osc, formants, reverb, clamp, TAU } from './dsp.js';

// F1 F2 F3 (male); female ×1.16, child-ish brighter
const VOWELS = {
  a: [750, 1220, 2600],
  i: [300, 2250, 3000],
  u: [360, 1350, 2400],
  e: [480, 1900, 2600],
  o: [460, 860, 2600],
};
const VOWEL_KEYS = ['a', 'i', 'u', 'e', 'o'];
// consonant: [type, noise centre Hz, duration s]
const CONS = {
  '': null,
  k: ['plosive', 1900, 0.025],
  t: ['plosive', 4200, 0.02],
  p: ['plosive', 900, 0.02],
  s: ['fric', 6000, 0.07],
  sh: ['fric', 3600, 0.08],
  h: ['asp', 0, 0.05],
  m: ['nasal', 280, 0.05],
  n: ['nasal', 350, 0.045],
  r: ['flap', 0, 0.02],
  y: ['glide', 0, 0.03],
  w: ['glide', 0, 0.03],
  g: ['plosive', 1600, 0.015],
  d: ['plosive', 3500, 0.015],
};
const CONS_KEYS = ['', 'k', 't', 's', 'sh', 'h', 'm', 'n', 'r', 'y', 'w', 'g', 'd', 'k', 'n', 't', 'm', ''];

/**
 * mood: [pitch mult, contour fn(u 0..1 over the phrase) → mult, syllables [min, max], syl dur,
 *        breath 0..1, rough 0..1, loud, vibrato depth, pattern]
 */
const MOODS = {
  neutral: { p: 1, c: (u) => 1.04 - 0.1 * u, n: [2, 5], d: 0.13, br: 0.12, ro: 0.05, loud: 0.8 },
  happy: { p: 1.18, c: (u) => 1 + 0.12 * Math.sin(u * Math.PI) + 0.05 * u, n: [3, 5], d: 0.12, br: 0.12, ro: 0.03, loud: 0.9 },
  angry: { p: 1.04, c: (u) => 1.12 - 0.2 * u, n: [3, 6], d: 0.11, br: 0.05, ro: 0.35, loud: 1, drive: 2.4, accent: 0.18 },
  scared: { p: 1.38, c: (u) => 1.05 + 0.08 * Math.sin(u * 12), n: [3, 6], d: 0.1, br: 0.35, ro: 0.12, loud: 0.95, trem: 0.25 },
  sad: { p: 0.92, c: (u) => 1.06 - 0.18 * u, n: [2, 4], d: 0.17, br: 0.4, ro: 0.05, loud: 0.65 },
  surprised: { p: 1.3, c: (u) => 0.9 + 0.35 * u, n: [1, 3], d: 0.16, br: 0.2, ro: 0.05, loud: 0.95 },
  question: { p: 1.05, c: (u) => (u < 0.7 ? 1 - 0.05 * u : 1 + 0.6 * (u - 0.7)), n: [3, 5], d: 0.12, br: 0.12, ro: 0.04, loud: 0.85 },
  laugh: { p: 1.25, c: (u) => 1.15 - 0.25 * u, n: [4, 6], d: 0.1, br: 0.5, ro: 0.1, loud: 0.9, laugh: true },
  pain: { p: 1.1, c: (u) => 1.2 - 0.35 * u, n: [1, 2], d: 0.22, br: 0.3, ro: 0.4, loud: 1, drive: 2 },
  cheer: { p: 1.35, c: (u) => 0.95 + 0.25 * Math.sin(u * Math.PI), n: [1, 3], d: 0.2, br: 0.15, ro: 0.1, loud: 1 },
  hey: { p: 1.15, c: (u) => 1.1 - 0.15 * u, n: [1, 2], d: 0.2, br: 0.1, ro: 0.08, loud: 1 },
};

/** core voice renderer: syllable list → audio */
function speak(c, gender, syl, o) {
  const sr = c.sr;
  const fem = gender === 'f';
  const base = (fem ? c.u(195, 240) : c.u(98, 135)) * (o.p || 1);
  const fScale = fem ? 1.17 : 1;
  // timeline
  let t = 0.02;
  const segs = [];
  for (const s of syl) {
    const cons = CONS[s.c];
    const cd = cons ? cons[2] : 0;
    segs.push({ t0: t, tc: t + cd, t1: t + cd + s.d, v: s.v, c: s.c, acc: s.acc || 0, gap: s.gap || 0.02 });
    t += cd + s.d + (s.gap || 0.02);
  }
  const D = t + 0.08;
  const n = c.n(D);
  // pitch contour + jitter
  const jit = new Float32Array(Math.ceil(n / 64) + 2);
  for (let i = 0; i < jit.length; i++) jit[i] = c.j(1);
  const segAt = (tt) => {
    for (let i = 0; i < segs.length; i++) if (tt < segs[i].t1 + segs[i].gap) return segs[i];
    return segs[segs.length - 1];
  };
  const f0 = (tt) => {
    const u = clamp(tt / D, 0, 1);
    const sg = segAt(tt);
    const vib = o.vib ? 1 + o.vib * Math.sin(tt * TAU * 5.5) : 1;
    const trem = o.trem ? 1 + o.trem * 0.08 * Math.sin(tt * TAU * 9) : 1;
    const ji = jit[Math.floor((tt * sr) / 64)] || 0;
    return base * (o.c ? o.c(u) : 1) * (1 + sg.acc) * vib * trem * (1 + ji * 0.012 * (1 + (o.ro || 0) * 4));
  };
  // glottal source: band-limited saw with spectral tilt + roughness (subharmonic AM)
  const src = osc(c, n, f0, 'saw');
  lp(src, sr, fem ? 2400 : 1800, 0.5);
  if (o.ro) {
    const sub = osc(c, n, (tt) => f0(tt) * 0.5, 'sine');
    for (let i = 0; i < n; i++) src[i] *= 1 + o.ro * 0.8 * sub[i];
  }
  const asp = white(c, n);
  hp(asp, sr, 800);
  // voicing gate / amplitude per sample
  const voiced = new Float32Array(n);
  const noiseAmt = new Float32Array(n);
  for (const s of segs) {
    const i0 = Math.round(s.t0 * sr),
      ic = Math.round(s.tc * sr),
      i1 = Math.round(s.t1 * sr);
    const cons = CONS[s.c];
    for (let i = ic; i < i1 && i < n; i++) {
      const u = (i - ic) / Math.max(1, i1 - ic);
      const a = Math.min(1, u * 12) * Math.min(1, (1 - u) * 5);
      voiced[i] = Math.max(voiced[i], a * (1 + s.acc * 2));
    }
    if (cons) {
      for (let i = i0; i < ic && i < n; i++) {
        const u = (i - i0) / Math.max(1, ic - i0);
        if (cons[0] === 'nasal' || cons[0] === 'glide' || cons[0] === 'flap') voiced[i] = Math.max(voiced[i], cons[0] === 'flap' ? 0.5 : 0.45 * Math.min(1, u * 6));
        else noiseAmt[i] = cons[0] === 'plosive' ? (u > 0.6 ? 1 - (u - 0.6) * 2.5 : u > 0.5 ? 1 : 0) : Math.sin(u * Math.PI);
      }
    }
  }
  // smooth the gate a little
  let g = 0;
  for (let i = 0; i < n; i++) {
    g += (voiced[i] - g) * 0.02;
    voiced[i] = g;
  }
  const exc = new Float32Array(n);
  for (let i = 0; i < n; i++) exc[i] = src[i] * voiced[i] + asp[i] * (o.br || 0.1) * voiced[i] * 0.6;
  // time-varying formants: per 32-sample block interpolate towards the active vowel
  const F = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let cur = VOWELS[segs[0].v].slice();
  for (let i = 0; i < n; i += 32) {
    const sg = segAt(i / sr);
    const tgt = VOWELS[sg.v];
    const nas = CONS[sg.c] && CONS[sg.c][0] === 'nasal' && i / sr < sg.tc;
    for (let k = 0; k < 3; k++) {
      const goal = nas && k === 0 ? 280 : nas && k === 1 ? 1100 : tgt[k];
      cur[k] += (goal - cur[k]) * 0.18;
      for (let j = i; j < i + 32 && j < n; j++) F[k][j] = cur[k] * fScale;
    }
  }
  const out = new Float32Array(n);
  const gains = [1, 0.6, 0.28];
  const qs = [5, 8, 10];
  for (let k = 0; k < 3; k++) {
    const y = Float32Array.from(exc);
    svf(y, sr, 'bp', (tt) => F[k][Math.min(n - 1, Math.floor(tt * sr))], qs[k]);
    mix(out, y, 0, gains[k] * (k === 0 ? 1.4 : 1));
  }
  // consonant noise
  const cn = white(c, n);
  for (const s of segs) {
    const cons = CONS[s.c];
    if (!cons || !cons[1]) continue;
    const i0 = Math.round(s.t0 * sr),
      ic = Math.round(s.tc * sr);
    const seg = cn.slice(i0, Math.min(n, ic + 1));
    svf(seg, sr, cons[0] === 'fric' ? 'hp' : 'bp', cons[1] * (fem ? 1.1 : 1), cons[0] === 'fric' ? 0.8 : 1.2);
    for (let i = 0; i < seg.length; i++) out[i0 + i] += seg[i] * noiseAmt[i0 + i] * (cons[0] === 'fric' ? 0.18 : 0.35);
  }
  // aspirated h
  for (const s of segs) {
    if (s.c !== 'h') continue;
    const i0 = Math.round(s.t0 * sr),
      ic = Math.round(s.tc * sr);
    const seg = asp.slice(i0, Math.min(n, ic + 1));
    const y = formants(seg, sr, VOWELS[s.v].map((f, k) => [f * fScale, 4, gains[k]]));
    for (let i = 0; i < y.length; i++) out[i0 + i] += y[i] * Math.sin((i / y.length) * Math.PI) * 0.5;
  }
  if (o.drive) drive(out, o.drive);
  hp(out, sr, fem ? 140 : 80);
  return normalize(out, 0.75 * (o.loud || 0.85));
}

function randomSyllables(c, mood, o) {
  const cnt = Math.floor(c.u(o.n[0], o.n[1] + 1));
  const out = [];
  for (let i = 0; i < cnt; i++) {
    let cons = c.pick(CONS_KEYS);
    let v = c.pick(VOWEL_KEYS);
    if (o.laugh) {
      cons = 'h';
      v = i === 0 ? c.pick(['a', 'u']) : out[0].v;
    }
    if (mood === 'pain') {
      cons = c.pick(['', 'g', '']);
      v = c.pick(['u', 'a', 'o']);
    }
    if (mood === 'hey' && i === 0) {
      cons = c.pick(['h', 'o', 'n'].map((s) => (CONS[s] ? s : '')));
      v = c.pick(['e', 'o', 'a']);
    }
    const last = i === cnt - 1;
    const d = o.d * c.u(0.8, 1.2) * (last && mood !== 'laugh' ? 1.5 : 1);
    out.push({ c: cons, v, d, acc: (o.accent || 0.04) * (c.r() < 0.4 ? 1 : 0), gap: o.laugh ? 0.05 : c.r() < 0.2 ? 0.06 : 0.015 });
  }
  return out;
}

export const VOICE_RECIPES = {
  moods: MOODS,

  voice(c, v, gender, mood) {
    const o = MOODS[mood] || MOODS.neutral;
    const syl = randomSyllables(c, mood, o);
    const x = speak(c, gender, syl, Object.assign({ vib: mood === 'sad' || mood === 'cheer' ? 0.02 : 0.005 }, o));
    return reverb(x, c.sr, { size: 0.25, wet: 0.06, tail: 0.12 });
  },

  scream(c, v, gender) {
    const fem = gender === 'f';
    const sr = c.sr;
    const D = c.u(1.0, 1.4);
    const n = c.n(D);
    const base = (fem ? c.u(780, 980) : c.u(340, 460)) * (1 + v * 0.05);
    const f0 = (t) => base * (t < 0.15 ? 0.8 + 1.4 * t : 1 + 0.06 * Math.sin(t * TAU * 6) - (t > D * 0.6 ? 0.35 * (t - D * 0.6) / (D * 0.4) : 0));
    const src = osc(c, n, f0, 'saw');
    const sub = osc(c, n, (t) => f0(t) * 0.5, 'sine');
    for (let i = 0; i < n; i++) src[i] *= 1 + 0.6 * sub[i];
    const ns = white(c, n);
    mix(src, ns, 0, 0.12);
    const fs = fem ? 1.2 : 1;
    const y = formants(src, sr, [[900 * fs, 6, 1.4], [1400 * fs, 8, 0.8], [2900 * fs, 10, 0.5], [3900 * fs, 10, 0.2]]);
    env(y, sr, [[0, 0], [0.05, 1], [D * 0.75, 0.9], [D, 0]]);
    drive(y, 2.6);
    hp(y, sr, 200);
    return normalize(reverb(y, sr, { size: 0.4, wet: 0.1, tail: 0.3 }), 0.9);
  },

  animals: {
    dog(c, v) {
      const sr = c.sr;
      const big = v === 2;
      const x = new Float32Array(c.n(0.9));
      const barks = v === 1 ? 3 : 2;
      for (let b = 0; b < barks; b++) {
        const d = c.u(0.11, 0.16);
        const f = (big ? 260 : 420) * c.u(0.9, 1.1);
        const s = osc(c, c.n(d), (t) => f * (1.25 - 0.6 * (t / d)), 'saw');
        const ns = white(c, s.length);
        mix(s, ns, 0, 0.25);
        const y = formants(s, sr, [[big ? 600 : 850, 4, 1], [big ? 1250 : 1700, 6, 0.7], [2800, 6, 0.3]]);
        env(y, sr, [[0, 0], [0.008, 1], [d * 0.4, 0.8], [d, 0]]);
        drive(y, 2);
        mix(x, y, c.n(b * c.u(0.24, 0.3)), 1);
      }
      return normalize(reverb(x, sr, { size: 0.4, wet: 0.12, tail: 0.3 }), 0.85);
    },
    cat(c) {
      const sr = c.sr;
      const D = c.u(0.6, 0.9);
      const n = c.n(D);
      const b = c.u(480, 620);
      const s = osc(c, n, (t) => b * (1 + 0.45 * Math.sin(Math.PI * Math.min(1, t / (D * 0.7)))), 'saw');
      lp(s, sr, 3500);
      const F = (t) => {
        const u = t / D;
        return u < 0.25 ? [400, 2200] : u < 0.7 ? [900, 1500] : [500, 1000];
      };
      const y = new Float32Array(n);
      for (let k = 0; k < 2; k++) {
        const z = Float32Array.from(s);
        let cur = F(0)[k];
        svf(z, sr, 'bp', (t) => (cur += (F(t)[k] - cur) * 0.04), 6);
        mix(y, z, 0, k ? 0.6 : 1);
      }
      env(y, sr, [[0, 0], [0.05, 1], [D * 0.7, 0.8], [D, 0]]);
      return normalize(y, 0.7);
    },
    bird(c, v) {
      const sr = c.sr;
      const x = new Float32Array(c.n(1.2));
      const type = v % 4;
      const f0 = c.u(2800, 4800);
      let t = 0;
      const cnt = type === 0 ? 3 : type === 1 ? 6 : type === 2 ? 2 : 8;
      for (let i = 0; i < cnt; i++) {
        const d = type === 3 ? 0.03 : c.u(0.05, 0.12);
        const up = c.r() < 0.5;
        const g = osc(c, c.n(d), (tt) => f0 * (up ? 0.8 + 0.6 * (tt / d) : 1.3 - 0.5 * (tt / d)) * (1 + 0.04 * Math.sin(tt * TAU * 70)), 'sine');
        env(g, sr, [[0, 0], [d * 0.2, 1], [d, 0]]);
        mix(x, g, c.n(t), c.u(0.5, 1));
        t += d + (type === 3 ? 0.012 : c.u(0.03, 0.12));
        if (t > 1.0) break;
      }
      return normalize(x, 0.5);
    },
    seagull(c) {
      const sr = c.sr;
      const x = new Float32Array(c.n(1.6));
      const calls = Math.floor(c.u(2, 4.99));
      let t = 0;
      for (let k = 0; k < calls; k++) {
        const d = k === 0 ? c.u(0.3, 0.42) : c.u(0.16, 0.24);
        const b = c.u(1100, 1400);
        const s = osc(c, c.n(d), (tt) => b * (0.85 + 0.5 * Math.sin(Math.PI * (tt / d)) - 0.15 * (tt / d)), 'saw');
        const y = formants(s, sr, [[1800, 4, 1], [3000, 6, 0.6], [4200, 6, 0.2]]);
        env(y, sr, [[0, 0], [0.02, 1], [d * 0.6, 0.9], [d, 0]]);
        drive(y, 1.6);
        mix(x, y, c.n(t), 1);
        t += d + c.u(0.06, 0.12);
      }
      return normalize(reverb(x, sr, { size: 0.5, wet: 0.15, tail: 0.3 }), 0.7);
    },
    crow(c) {
      const sr = c.sr;
      const x = new Float32Array(c.n(1.5));
      const calls = Math.floor(c.u(2, 3.99));
      for (let k = 0; k < calls; k++) {
        const d = c.u(0.25, 0.34);
        const b = c.u(520, 640);
        const s = osc(c, c.n(d), (tt) => b * (1.05 - 0.15 * (tt / d)), 'saw');
        const sub = osc(c, s.length, b * 0.5, 'sine');
        for (let i = 0; i < s.length; i++) s[i] *= 1 + 0.9 * sub[i];
        mix(s, white(c, s.length), 0, 0.3);
        const y = formants(s, sr, [[1100, 5, 1], [1700, 6, 0.8], [2600, 6, 0.3]]);
        env(y, sr, [[0, 0], [0.03, 1], [d * 0.7, 0.8], [d, 0]]);
        drive(y, 2.5);
        mix(x, y, c.n(k * 0.42), 1);
      }
      return normalize(reverb(x, sr, { size: 0.5, wet: 0.15, tail: 0.3 }), 0.75);
    },
    cow(c) {
      const sr = c.sr;
      const D = c.u(1.3, 1.8);
      const n = c.n(D);
      const b = c.u(95, 125);
      const s = osc(c, n, (t) => b * (0.9 + 0.3 * Math.sin(Math.PI * Math.min(1, t / D)) * (t < D * 0.5 ? 1 : 0.8)), 'saw');
      const y = new Float32Array(n);
      const tg = (t) => (t < 0.25 ? [300, 900, 2200] : [500 + 200 * Math.min(1, (t - 0.25) * 2), 850, 2400]);
      for (let k = 0; k < 3; k++) {
        const z = Float32Array.from(s);
        svf(z, sr, 'bp', (t) => tg(t)[k], 5);
        mix(y, z, 0, [1.3, 0.6, 0.25][k]);
      }
      env(y, sr, [[0, 0], [0.12, 1], [D * 0.8, 0.9], [D, 0]]);
      drive(y, 1.5);
      return normalize(reverb(y, sr, { size: 0.5, wet: 0.12, tail: 0.4 }), 0.8);
    },
  },
};
