// MUGEN CITY — offline DSP toolkit for the procedural sound library and the radio instruments.
//
// Pure functions on Float32Arrays (no WebAudio, no G): the same code renders sound effects in the
// browser and in Node analysis tools. Everything is deterministic for a given seed.

export const TAU = Math.PI * 2;

/** mulberry32 → () => [0, 1) */
export function rng(seed) {
  let a = seed >>> 0 || 0x9e3779b9;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32-bit string / number hash */
export function hash(s, seed) {
  let h = (seed >>> 0) ^ 0x811c9dc5;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  return (h ^ (h >>> 15)) >>> 0;
}

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

/** render context handed to recipes */
export class Ctx {
  constructor(sr, seed) {
    this.sr = sr;
    this.r = rng(seed);
  }
  /** samples for seconds */
  n(sec) {
    return Math.max(1, Math.round(sec * this.sr));
  }
  buf(sec) {
    return new Float32Array(this.n(sec));
  }
  /** uniform [a, b) */
  u(a, b) {
    return a + (b - a) * this.r();
  }
  /** ±v */
  j(v) {
    return (this.r() * 2 - 1) * v;
  }
  pick(arr) {
    return arr[Math.floor(this.r() * arr.length) % arr.length];
  }
}

// ------------------------------------------------------------------------------------------------
// noise
// ------------------------------------------------------------------------------------------------

export function white(c, n) {
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = c.r() * 2 - 1;
  return o;
}

/** pink noise (Paul Kellet's economy filter) */
export function pink(c, n) {
  const o = new Float32Array(n);
  let b0 = 0,
    b1 = 0,
    b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = c.r() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    o[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
  }
  return o;
}

/** brown (red) noise, leaky integrator */
export function brown(c, n) {
  const o = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y = y * 0.996 + (c.r() * 2 - 1) * 0.06;
    o[i] = y;
  }
  return o;
}

// ------------------------------------------------------------------------------------------------
// filters
// ------------------------------------------------------------------------------------------------

/**
 * TPT state-variable filter. `f` may be a number or a function (t seconds) → Hz evaluated every 32
 * samples. mode 'lp' | 'hp' | 'bp' | 'notch'. In place, returns x.
 */
export function svf(x, sr, mode, f, q, from, to) {
  const k = 1 / Math.max(0.05, q || 0.707);
  let ic1 = 0,
    ic2 = 0,
    a1 = 0,
    a2 = 0,
    a3 = 0;
  const fn = typeof f === 'function';
  const s0 = from || 0;
  const s1 = to === undefined ? x.length : to;
  const m = mode === 'lp' ? 0 : mode === 'hp' ? 1 : mode === 'bp' ? 2 : 3;
  const set = (hz) => {
    const g = Math.tan((Math.PI * clamp(hz, 10, sr * 0.49)) / sr);
    a1 = 1 / (1 + g * (g + k));
    a2 = g * a1;
    a3 = g * a2;
  };
  if (!fn) set(f);
  for (let i = s0; i < s1; i++) {
    if (fn && ((i - s0) & 31) === 0) set(f(i / sr));
    const v0 = x[i];
    const v3 = v0 - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    x[i] = m === 0 ? v2 : m === 1 ? v0 - k * v1 - v2 : m === 2 ? v1 * k : v0 - k * v1;
  }
  return x;
}

export const lp = (x, sr, f, q) => svf(x, sr, 'lp', f, q);
export const hp = (x, sr, f, q) => svf(x, sr, 'hp', f, q);
export const bp = (x, sr, f, q) => svf(x, sr, 'bp', f, q);

/** one-pole lowpass (gentle), in place */
export function lp1(x, sr, f) {
  const a = Math.exp((-TAU * f) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y = x[i] + (y - x[i]) * a;
    x[i] = y;
  }
  return x;
}

/** DC blocker / 1-pole highpass at f Hz, in place */
export function dcb(x, sr, f) {
  const R = Math.exp((-TAU * (f || 15)) / sr);
  let px = 0,
    py = 0;
  for (let i = 0; i < x.length; i++) {
    const y = x[i] - px + R * py;
    px = x[i];
    py = y;
    x[i] = y;
  }
  return x;
}

/** RBJ peaking EQ, in place */
export function peak(x, sr, f, q, db) {
  const A = Math.pow(10, db / 40);
  const w = (TAU * f) / sr;
  const al = Math.sin(w) / (2 * q);
  const cw = Math.cos(w);
  const a0 = 1 + al / A;
  const b0 = (1 + al * A) / a0,
    b1 = (-2 * cw) / a0,
    b2 = (1 - al * A) / a0,
    a1 = (-2 * cw) / a0,
    a2 = (1 - al / A) / a0;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const y = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = xi;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** parallel resonator bank (formants / modes): returns new buffer = Σ bp(x, f_i, q_i) * g_i */
export function formants(x, sr, list) {
  const out = new Float32Array(x.length);
  for (let j = 0; j < list.length; j++) {
    const f = list[j];
    const y = svf(Float32Array.from(x), sr, 'bp', f[0], f[1]);
    const g = f[2] === undefined ? 1 : f[2];
    for (let i = 0; i < out.length; i++) out[i] += y[i] * g;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// envelopes / shaping
// ------------------------------------------------------------------------------------------------

/** multiply by exp decay with time constant tau (s) starting at sample `at` (zero before) */
export function decay(x, sr, tau, at) {
  const s = at || 0;
  const k = Math.exp(-1 / (tau * sr));
  let g = 1;
  for (let i = 0; i < x.length; i++) {
    if (i < s) {
      x[i] = 0;
      continue;
    }
    x[i] *= g;
    g *= k;
  }
  return x;
}

/** attack (linear, s) + exponential decay (tau s) envelope applied in place */
export function ad(x, sr, att, tau) {
  const na = Math.max(1, Math.round(att * sr));
  const k = Math.exp(-1 / (Math.max(1e-4, tau) * sr));
  let g = 1;
  for (let i = 0; i < x.length; i++) {
    if (i < na) x[i] *= i / na;
    else {
      x[i] *= g;
      g *= k;
    }
  }
  return x;
}

/** piecewise-linear envelope from [[t, v], ...] (seconds), in place */
export function env(x, sr, pts) {
  let j = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    while (j < pts.length - 2 && t > pts[j + 1][0]) j++;
    const p0 = pts[j],
      p1 = pts[Math.min(j + 1, pts.length - 1)];
    const span = p1[0] - p0[0];
    const u = span > 0 ? clamp((t - p0[0]) / span, 0, 1) : 1;
    x[i] *= t >= pts[pts.length - 1][0] ? pts[pts.length - 1][1] : p0[1] + (p1[1] - p0[1]) * u;
  }
  return x;
}

/** fade in / out (seconds), in place */
export function fades(x, sr, fin, fout) {
  const a = Math.min(x.length, Math.round((fin || 0) * sr));
  const b = Math.min(x.length, Math.round((fout || 0) * sr));
  for (let i = 0; i < a; i++) x[i] *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
  return x;
}

export function gain(x, g) {
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

/** tanh saturation with drive, in place */
export function drive(x, d) {
  const n = Math.tanh(d);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * d) / n;
  return x;
}

/** hard-ish bit/sample-rate crusher (chiptune grit), in place */
export function crush(x, bits, hold) {
  const q = Math.pow(2, bits - 1);
  let h = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % hold === 0) h = Math.round(x[i] * q) / q;
    x[i] = h;
  }
  return x;
}

/** dst += src * g starting at sample `at` */
export function mix(dst, src, at, g) {
  const s = Math.max(0, at | 0);
  const gg = g === undefined ? 1 : g;
  const n = Math.min(src.length, dst.length - s);
  for (let i = 0; i < n; i++) dst[s + i] += src[i] * gg;
  return dst;
}

export function peakOf(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i] < 0 ? -x[i] : x[i];
    if (a > p) p = a;
  }
  return p;
}

export function rmsOf(x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, x.length));
}

/** scale to the given peak (0..1), in place; NaN-safe */
export function normalize(x, to) {
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (v !== v) x[i] = 0;
    else if (Math.abs(v) > p) p = Math.abs(v);
  }
  if (p > 1e-9) gain(x, (to || 0.9) / p);
  return x;
}

// ------------------------------------------------------------------------------------------------
// oscillators
// ------------------------------------------------------------------------------------------------

function blep(t, dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

/**
 * osc(c, n, freq, type, opts) → buffer. freq: Hz or fn(t) → Hz (evaluated per sample).
 * type 'sine' | 'saw' | 'square' | 'tri' | 'pulse' (opts.width). opts.phase start phase 0..1.
 */
export function osc(c, n, freq, type, opts) {
  const o = new Float32Array(n);
  const sr = c.sr;
  const fn = typeof freq === 'function';
  const w = (opts && opts.width) || 0.5;
  let ph = (opts && opts.phase) || 0;
  let tri = 0;
  for (let i = 0; i < n; i++) {
    const f = fn ? freq(i / sr) : freq;
    const dt = Math.min(0.5, Math.max(0, f / sr));
    let v;
    if (type === 'sine') v = Math.sin(TAU * ph);
    else if (type === 'saw') v = 2 * ph - 1 - blep(ph, dt);
    else {
      const pw = type === 'pulse' ? w : 0.5;
      v = (ph < pw ? 1 : -1) + blep(ph, dt) - blep((ph + 1 - pw) % 1, dt);
      if (type === 'tri') {
        tri = tri * 0.999 + v * 4 * dt;
        v = tri;
      }
    }
    o[i] = v;
    ph += dt;
    if (ph >= 1) ph -= 1;
  }
  return o;
}

/** additive partials [[ratio, amp, tau(s) | 0 = sustain], ...] at f0 (Hz or fn) */
export function partials(c, n, f0, list, opts) {
  const o = new Float32Array(n);
  const sr = c.sr;
  const fn = typeof f0 === 'function';
  const inharm = (opts && opts.inharm) || 0;
  for (let j = 0; j < list.length; j++) {
    const p = list[j];
    const r = p[0] * Math.sqrt(1 + inharm * p[0] * p[0]);
    const amp = p[1];
    const kd = p[2] ? Math.exp(-1 / (p[2] * sr)) : 1;
    let g = amp;
    let ph = c.r();
    for (let i = 0; i < n; i++) {
      const f = (fn ? f0(i / sr) : f0) * r;
      if (f >= sr * 0.48) break;
      o[i] += Math.sin(TAU * ph) * g;
      ph += f / sr;
      if (ph >= 1) ph -= 1;
      g *= kd;
      if (g < 1e-5 && kd < 1) break;
    }
  }
  return o;
}

/**
 * modal impact: inharmonic decaying sines. modes [[freq Hz, amp, tau s]], each with random phase.
 */
export function modal(c, n, modes) {
  const o = new Float32Array(n);
  const sr = c.sr;
  for (let j = 0; j < modes.length; j++) {
    const [f, a, tau] = modes[j];
    if (f >= sr * 0.48) continue;
    const k = Math.exp(-1 / (tau * sr));
    const w = (TAU * f) / sr;
    // recursive sine oscillator
    const ph = c.r() * TAU;
    let y1 = Math.sin(ph),
      y2 = Math.sin(ph - w);
    const cw = 2 * Math.cos(w);
    let g = a;
    for (let i = 0; i < n; i++) {
      const y = cw * y1 - y2;
      y2 = y1;
      y1 = y;
      o[i] += y * g;
      g *= k;
      if (g < 1e-5) break;
    }
  }
  // never end on a cut: fade the last 4 %
  const fl = Math.max(1, Math.floor(n * 0.04));
  for (let i = 0; i < fl; i++) o[n - 1 - i] *= i / fl;
  return o;
}

/** 2-operator FM: carrier ratio cr, modulator ratio mr, index fn(t) or number */
export function fm(c, n, f0, cr, mr, index, fb) {
  const o = new Float32Array(n);
  const sr = c.sr;
  const fnI = typeof index === 'function';
  const fnF = typeof f0 === 'function';
  let pc = 0,
    pm = 0,
    prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = fnF ? f0(t) : f0;
    const I = fnI ? index(t) : index;
    const m = Math.sin(TAU * pm + (fb || 0) * prev);
    prev = m;
    o[i] = Math.sin(TAU * pc + I * m);
    pc += (f * cr) / sr;
    pm += (f * mr) / sr;
    if (pc > 1) pc -= Math.floor(pc);
    if (pm > 1) pm -= Math.floor(pm);
  }
  return o;
}

/**
 * Karplus-Strong plucked string. opts: {decay 0.99.., bright 0..1 (initial excitation lowpass),
 * pick 0..1 (pick position comb), buzz 0..1 (shamisen sawari)}
 */
export function pluck(c, n, f, opts) {
  const o = opts || {};
  const sr = c.sr;
  const period = sr / f;
  const N = Math.max(2, Math.floor(period));
  const frac = period - N;
  const line = new Float32Array(N + 2);
  // excitation: filtered noise burst
  const br = o.bright === undefined ? 0.7 : o.bright;
  let lpS = 0;
  for (let i = 0; i < line.length; i++) {
    const w = c.r() * 2 - 1;
    lpS += (w - lpS) * (0.15 + 0.85 * br);
    line[i] = lpS;
  }
  if (o.pick) {
    const d = Math.max(1, Math.floor(N * o.pick));
    for (let i = line.length - 1; i >= d; i--) line[i] -= line[i - d];
  }
  const out = new Float32Array(n);
  const fbk = o.decay === undefined ? 0.996 : o.decay;
  const damp = o.damp === undefined ? 0.5 : o.damp;
  const buzz = o.buzz || 0;
  let idx = 0;
  let last = 0;
  let ap = 0;
  const apc = (1 - frac) / (1 + frac); // allpass fractional delay
  for (let i = 0; i < n; i++) {
    const cur = line[idx];
    const nx = line[(idx + 1) % line.length];
    let y = (cur * (1 - damp) + nx * damp) * fbk;
    // fractional tuning allpass
    const a = apc * (y - ap) + last;
    ap = a;
    last = y;
    y = a;
    if (buzz) y = y * (1 - buzz) + (buzz * Math.tanh(y * 3)) / 3;
    line[idx] = y;
    out[i] = cur;
    idx++;
    if (idx >= N) idx = 0;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// space
// ------------------------------------------------------------------------------------------------

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const APS = [556, 441, 341, 225];

/**
 * reverb(x, sr, {size 0..1, damp 0..1, wet, dry, tail s, spread}) → new buffer (x.length + tail)
 * Freeverb-style mono reverb (offline). `spread` offsets the comb lengths (stereo decorrelation).
 */
export function reverb(x, sr, o) {
  const size = o.size === undefined ? 0.7 : o.size;
  const damp = o.damp === undefined ? 0.4 : o.damp;
  const wet = o.wet === undefined ? 0.3 : o.wet;
  const dry = o.dry === undefined ? 1 : o.dry;
  const tail = Math.round((o.tail === undefined ? 1.5 : o.tail) * sr);
  const sc = sr / 44100;
  const spread = o.spread || 0;
  const n = x.length + tail;
  const out = new Float32Array(n);
  const fb = 0.7 + size * 0.28;
  const combs = COMBS.map((l) => ({ b: new Float32Array(Math.round((l + spread) * sc)), i: 0, s: 0 }));
  const aps = APS.map((l) => ({ b: new Float32Array(Math.round((l + spread) * sc)), i: 0 }));
  for (let i = 0; i < n; i++) {
    const inp = (i < x.length ? x[i] : 0) * 0.015;
    let acc = 0;
    for (let j = 0; j < 8; j++) {
      const cb = combs[j];
      const y = cb.b[cb.i];
      cb.s = y * (1 - damp) + cb.s * damp;
      cb.b[cb.i] = inp + cb.s * fb;
      if (++cb.i >= cb.b.length) cb.i = 0;
      acc += y;
    }
    for (let j = 0; j < 4; j++) {
      const a = aps[j];
      const bo = a.b[a.i];
      const v = -acc + bo;
      a.b[a.i] = acc + bo * 0.5;
      if (++a.i >= a.b.length) a.i = 0;
      acc = v;
    }
    out[i] = acc * wet + (i < x.length ? x[i] : 0) * dry;
  }
  return out;
}

/** discrete echoes [[delay s, gain, lowpass Hz]] added to a copy of x extended by the longest delay */
export function echoes(x, sr, list) {
  let maxD = 0;
  for (const e of list) maxD = Math.max(maxD, e[0]);
  const out = new Float32Array(x.length + Math.round(maxD * sr));
  out.set(x);
  for (const e of list) {
    const y = Float32Array.from(x);
    if (e[2]) svf(y, sr, 'lp', e[2], 0.6);
    mix(out, y, Math.round(e[0] * sr), e[1]);
  }
  return out;
}

/**
 * makeLoop(x, sr, loopSec, xfSec) → seamless loop of loopSec seconds: x must be at least
 * loopSec + xfSec long; the head is cross-faded (equal power) with the material after the end.
 */
export function makeLoop(x, sr, loopSec, xfSec) {
  const L = Math.round(loopSec * sr);
  const X = Math.min(Math.round(xfSec * sr), x.length - L);
  const out = x.slice(0, L);
  for (let i = 0; i < X; i++) {
    const t = i / X;
    const a = Math.sin(t * Math.PI * 0.5);
    const b = Math.cos(t * Math.PI * 0.5);
    out[i] = x[i] * a + x[L + i] * b;
  }
  return out;
}

/** frequency that fits an integer number of cycles into `sec` seconds */
export function fitF(f, sec) {
  return Math.max(1, Math.round(f * sec)) / sec;
}

/** sum of ar(), returning new buffer of length n */
export function sum(n, ...bufs) {
  const o = new Float32Array(n);
  for (const b of bufs) if (b) mix(o, b, 0, 1);
  return o;
}

/** granular scatter: calls make(i) → buffer, places it at time t(i) seconds, count times */
export function scatter(c, out, count, timeFn, make) {
  for (let i = 0; i < count; i++) {
    const t = timeFn(i);
    const g = make(i);
    if (g) mix(out, g, Math.round(t * c.sr), 1);
  }
  return out;
}

/** short noise grain: duration s, bandpass f, q, decay tau */
export function grain(c, dur, f, q, tau, amp) {
  const g = white(c, c.n(dur));
  svf(g, c.sr, 'bp', f, q);
  ad(g, c.sr, 0.0005, tau);
  return gain(g, amp === undefined ? 1 : amp);
}

/** pitch sweep sine "thump": f0 → f1 over sweep s with decay tau */
export function thump(c, dur, f0, f1, sweep, tau) {
  const n = c.n(dur);
  const k = Math.log(f1 / f0) / Math.max(1e-3, sweep);
  const x = osc(c, n, (t) => (t < sweep ? f0 * Math.exp(k * t) : f1), 'sine');
  return ad(x, c.sr, 0.001, tau);
}
