// MUGEN CITY — procedural sound-effect library (recipes for every §17 sound name).
//
// Pure DSP (no WebAudio): `renderSfx(name, variant, sr)` → {ch:[Float32Array...], loop, dur}.
// `SFX_META[name]` holds playback metadata used by audio.js (priority, distance model, pitch
// jitter, bus, variants, loop flag). Families `footstep_<surface>`, `voice_<m|f>_<mood>`,
// `siren_<police|ambulance|fire>` and internal beds (`_cicada`, `_frogs`, ...) are resolved by
// `resolveSfx(name)`.

import {
  Ctx, hash, white, pink, brown, svf, lp, hp, bp, lp1, dcb, peak, formants, decay, ad, env, fades, gain, drive, mix,
  normalize, osc, partials, modal, fm, reverb, echoes, makeLoop, fitF, grain, thump, scatter, clamp, TAU,
} from './dsp.js';
import { VOICE_RECIPES } from './sfx_voice.js';

// ------------------------------------------------------------------------------------------------
// metadata
// ------------------------------------------------------------------------------------------------

// defaults: prio 5, ref 4 m, max 120 m, pj (pitch jitter ±) 0.04, var 1, bus 'sfx'
const M = {};
function meta(names, m) {
  for (const n of names.split(' ')) M[n] = Object.assign({}, M[n] || {}, m);
}
meta('ui_tap ui_open ui_close ui_error ui_buy ui_notify phone_open camera_zoom level_up wanted_up wanted_clear mission_start mission_pass mission_fail',
  { bus: 'ui', prio: 10, pj: 0, sr: 44100 });
meta('ui_tap', { pj: 0.03, var: 2 });
meta('pickup money shutter bell', { prio: 7, ref: 3, max: 60, sr: 44100 });
meta('gun_pistol gun_smg gun_shotgun gun_rifle gun_sniper gun_minigun', { prio: 8, ref: 8, max: 700, var: 3, pj: 0.05, delay: 1 });
meta('gun_minigun', { var: 2, prio: 7 });
meta('rocket tank_fire', { prio: 9, ref: 10, max: 900, delay: 1, sr: 32000 });
meta('explosion explosion_big', { prio: 10, ref: 18, max: 2000, var: 2, pj: 0.08, delay: 1, sr: 32000 });
meta('explosion_big', { ref: 30, max: 3000 });
meta('thunder', { prio: 9, bus: 'ambient', ref: 100, max: 1e9, var: 3, pj: 0.06, sr: 24000 });
meta('hit_body hit_metal hit_wood hit_glass punch', { prio: 6, ref: 3, max: 90, var: 3, pj: 0.08 });
meta('glass_break', { prio: 7, ref: 5, max: 150, var: 2, pj: 0.06 });
meta('crash_small crash_big', { prio: 8, ref: 6, max: 260, var: 2, pj: 0.06 });
meta('crash_big', { ref: 10, max: 400 });
meta('scrape tire_screech', { loop: 1, prio: 6, ref: 6, max: 160, pj: 0.03 });
meta('horn horn_truck horn_bike', { loop: 1, prio: 7, ref: 8, max: 300, pj: 0.015, sr: 32000 });
meta('siren siren_police siren_ambulance siren_fire', { loop: 1, prio: 8, ref: 14, max: 650, pj: 0, sr: 32000 });
meta('alarm', { loop: 1, prio: 6, ref: 8, max: 220, pj: 0, sr: 32000 });
meta('door_open door_close', { prio: 5, ref: 3, max: 50, var: 2, pj: 0.05 });
meta('engine_start', { prio: 6, ref: 4, max: 90, var: 2, pj: 0.06 });
meta('splash swim bubble', { prio: 4, ref: 3, max: 80, var: 3, pj: 0.08 });
meta('splash', { prio: 6, max: 120 });
meta('jump land whoosh', { prio: 3, ref: 2, max: 40, var: 3, pj: 0.07 });
meta('reload empty taser grapple parachute', { prio: 5, ref: 3, max: 60, var: 1, pj: 0.04 });
meta('reload', { var: 2 });
meta('ricochet', { prio: 5, ref: 4, max: 140, var: 3, pj: 0.1 });
meta('fire flame jetpack', { loop: 1, prio: 5, ref: 4, max: 120, pj: 0.03, sr: 32000 });
meta('heli jet prop boat', { loop: 1, prio: 6, ref: 12, max: 900, pj: 0.02, sr: 32000 });
meta('boat', { ref: 6, max: 300 });
meta('train', { prio: 6, ref: 15, max: 600, sr: 32000 });
meta('rain wind ocean city forest night _cicada _higurashi _frogs _underwater _suburb', { loop: 1, bus: 'ambient', prio: 3, ref: 1e9, max: 1e9, pj: 0, sr: 22050 });
meta('rain _cicada', { sr: 32000 });
meta('dog cat bird seagull crow cow', { prio: 3, ref: 4, max: 150, var: 3, pj: 0.06, bus: 'voice', sr: 32000 });
meta('bird', { var: 4, max: 90 });
meta('vending atm register', { prio: 5, ref: 3, max: 40, pj: 0.02 });
meta('scream_m scream_f', { prio: 7, ref: 5, max: 160, var: 3, pj: 0.05, bus: 'voice', sr: 32000 });
meta('_horn_far _siren_far', { bus: 'ambient', prio: 2, ref: 1e9, max: 1e9, pj: 0.05, var: 2, sr: 22050 });
meta('_radio_tune', { bus: 'music', prio: 9, pj: 0.1, var: 2 });
meta('_backfire', { prio: 6, ref: 4, max: 160, var: 3, pj: 0.1 });
meta('_tracks', { loop: 1, prio: 5, ref: 4, max: 150, pj: 0, sr: 32000 });
meta('_bicycle_bell', { prio: 6, ref: 4, max: 80, pj: 0.03 });

const FOOT_SURFACES = ['concrete', 'road', 'sidewalk', 'grass', 'dirt', 'sand', 'rock', 'snow', 'mud', 'water', 'wood', 'metal', 'gravel', 'tile', 'carpet'];
const SURF_ALIAS = { road: 'concrete', sidewalk: 'concrete', tile: 'concrete', asphalt: 'concrete', gravel: 'dirt', carpet: 'grass', farmland: 'dirt', forest_floor: 'grass', ice: 'snow', glass: 'metal' };
export const MOODS = ['neutral', 'happy', 'angry', 'scared', 'sad', 'surprised', 'question', 'laugh', 'pain', 'cheer', 'talk', 'call', 'panic', 'hey'];
const MOOD_ALIAS = { talk: 'neutral', call: 'hey', panic: 'scared', fear: 'scared', flee: 'scared', joy: 'happy', greet: 'hey', hi: 'hey', annoyed: 'angry', rage: 'angry', hurt: 'pain', cry: 'sad' };

/** aliases for names other modules use that are not in §17 */
const ALIAS = {
  throw: 'whoosh', impact_soft: 'hit_body', ui_click: 'ui_tap', ui_back: 'ui_close', ui_select: 'ui_tap', notify: 'ui_notify',
  coin: 'money', cash: 'money', tire_pop: '_backfire', backfire: '_backfire', siren_police: 'siren', bicycle_bell: '_bicycle_bell',
  explosion_small: 'explosion', hit_concrete: 'hit_wood', hit_flesh: 'hit_body', footstep: 'footstep_concrete', step: 'footstep_concrete',
  car_horn: 'horn', helicopter: 'heli', plane: 'prop', ship: 'boat', engine: 'engine_start', water_splash: 'splash', gun: 'gun_pistol',
  wave: 'ocean', crickets: 'night', birds: 'bird', meow: 'cat', bark: 'dog',
};

/**
 * resolveSfx(name) → {key, recipe, meta, arg} | null. key identifies the cached buffer family.
 */
export function resolveSfx(name) {
  let n = String(name);
  if (ALIAS[n]) n = ALIAS[n];
  if (n.indexOf('footstep_') === 0) {
    let s = n.slice(9);
    if (SURF_ALIAS[s]) s = SURF_ALIAS[s];
    if (!FOOT[s]) s = 'concrete';
    return { key: 'footstep_' + s, fn: FOOT[s], meta: FOOT_META, arg: s };
  }
  const vm = /^voice_([mf])_?([a-z]*)$/.exec(n);
  if (vm) {
    let mood = vm[2] || 'neutral';
    if (MOOD_ALIAS[mood]) mood = MOOD_ALIAS[mood];
    if (!VOICE_RECIPES.moods[mood]) mood = 'neutral';
    return { key: 'voice_' + vm[1] + '_' + mood, fn: (c, v) => VOICE_RECIPES.voice(c, v, vm[1], mood), meta: VOICE_META, arg: mood };
  }
  if (n === 'scream_m' || n === 'scream_f') return { key: n, fn: (c, v) => VOICE_RECIPES.scream(c, v, n.slice(-1)), meta: M[n], arg: null };
  const animal = VOICE_RECIPES.animals[n];
  if (animal) return { key: n, fn: animal, meta: M[n], arg: null };
  const r = R[n];
  if (!r) return null;
  return { key: n, fn: r, meta: M[n] || DEFAULT_META, arg: null };
}

const DEFAULT_META = { prio: 5, ref: 4, max: 120, pj: 0.04, var: 1 };
const FOOT_META = { prio: 2, ref: 2, max: 32, pj: 0.07, var: 4, sr: 32000 };
const VOICE_META = { prio: 5, ref: 2.5, max: 45, pj: 0.04, var: 4, bus: 'voice', sr: 24000 };
export const SFX_META = M;

/**
 * renderSfx(name, variant, sr) → {ch:[Float32Array], sr, loop, key, meta} | null.
 */
export function renderSfx(name, variant, sr) {
  const res = resolveSfx(name);
  if (!res) return null;
  const m = res.meta || DEFAULT_META;
  const rate = Math.min(sr || 44100, m.sr || 44100);
  const v = variant || 0;
  const c = new Ctx(rate, hash(res.key, 1234 + v * 7919));
  let out = res.fn(c, v);
  let ch = Array.isArray(out) ? out : [out];
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    for (let k = 0; k < x.length; k++) if (x[k] !== x[k]) x[k] = 0;
    // one-shots: 6 ms fade-out so a truncated tail never clicks
    if (!m.loop) {
      const f = Math.min(x.length >> 2, Math.round(rate * 0.006));
      for (let k = 0; k < f; k++) x[x.length - 1 - k] *= k / f;
    }
  }
  return { ch, sr: rate, loop: !!m.loop, key: res.key, meta: m };
}

/** list of every concrete playable name (tests / pre-warm) */
export function allSfxNames() {
  const out = [];
  for (const k in R) out.push(k);
  for (const k in VOICE_RECIPES.animals) out.push(k);
  out.push('scream_m', 'scream_f');
  for (const s in FOOT) out.push('footstep_' + s);
  for (const g of ['m', 'f']) for (const mood in VOICE_RECIPES.moods) out.push('voice_' + g + '_' + mood);
  return out;
}

// ------------------------------------------------------------------------------------------------
// shared building blocks
// ------------------------------------------------------------------------------------------------

/** gunshot layers: crack + body + thump + tail + outdoor echoes */
function gunshot(c, p) {
  const sr = c.sr;
  const n = c.n(p.dur);
  const out = new Float32Array(n);
  // supersonic / muzzle crack: N-wave + bright noise burst
  if (p.nwave) {
    const w = Math.max(4, Math.round(sr * 0.0004 * p.nwave));
    for (let i = 0; i < w; i++) out[i] += (1 - (2 * i) / w) * 1.2;
  }
  const cr = white(c, c.n(0.04));
  hp(cr, sr, p.crackHp || 1500, 0.7);
  ad(cr, sr, 0.0001, p.crackTau || 0.0045);
  mix(out, cr, 0, p.crack === undefined ? 1 : p.crack);
  // body: band of the muzzle blast, the centre drops quickly
  const b = white(c, c.n(0.4));
  const bf = p.bodyF * (1 + c.j(0.08));
  svf(b, sr, 'bp', (t) => bf * (1 + 1.8 * Math.exp(-t / 0.012)), p.bodyQ || 1.1);
  ad(b, sr, 0.0004, p.bodyTau || 0.035);
  mix(out, b, 0, p.body === undefined ? 1.4 : p.body);
  // low thump (gas expansion)
  const th = thump(c, 0.4, p.thumpF * 3, p.thumpF, 0.035, p.thumpTau || 0.07);
  mix(out, th, 0, p.thump === undefined ? 0.8 : p.thump);
  // early saturation (the blast compresses)
  drive(out, p.drive || 2.2);
  // tail: decaying filtered noise (environment)
  const tl = pink(c, c.n(p.tail));
  lp(tl, sr, (t) => 200 + p.tailLp * Math.exp(-t * 2.2), 0.6);
  ad(tl, sr, 0.006, p.tail * 0.22);
  mix(out, tl, c.n(0.003), p.tailAmt === undefined ? 0.5 : p.tailAmt);
  // mechanics (slide, bolt, pump)
  if (p.mech) p.mech(c, out);
  const e = echoes(out, sr, [
    [c.u(0.07, 0.13), 0.22 * (p.echo || 1), 2600],
    [c.u(0.18, 0.3), 0.14 * (p.echo || 1), 1600],
    [c.u(0.38, 0.6), 0.07 * (p.echo || 1), 900],
  ]);
  dcb(e, sr, 18);
  fades(e, sr, 0, 0.05);
  return normalize(e, 0.95);
}

/** short metallic click (mechanisms) */
function click(c, f, tau, amp) {
  const n = c.n(Math.max(0.03, tau * 6));
  const x = modal(c, n, [
    [f, 0.6, tau],
    [f * 1.71, 0.4, tau * 0.7],
    [f * 2.83, 0.3, tau * 0.5],
  ]);
  const ns = grain(c, tau * 4, f * 1.3, 1.2, tau * 0.6, 0.8);
  mix(x, ns, 0, 1);
  return gain(x, amp === undefined ? 1 : amp);
}

/** metal modes around base f */
function metalModes(c, f, tau, count) {
  const ratios = [1, 2.32, 3.17, 4.25, 5.46, 6.63, 7.9, 9.3];
  const out = [];
  for (let i = 0; i < (count || 6); i++) out.push([f * ratios[i] * (1 + c.j(0.03)), 1 / (1 + i * 0.6), tau * (1 - i * 0.08) * c.u(0.7, 1.2)]);
  return out;
}

/** crunch: noisy metal deformation burst with stick-slip amplitude */
function crunch(c, dur, f, amp) {
  const sr = c.sr;
  const x = white(c, c.n(dur));
  svf(x, sr, 'bp', (t) => f * (1 + 0.5 * Math.sin(t * 37)), 0.9);
  let g = 0;
  for (let i = 0; i < x.length; i++) {
    if ((i & 127) === 0) g = c.r() < 0.6 ? c.u(0.3, 1) : c.u(0, 0.2);
    x[i] *= g;
  }
  lp1(x, sr, 6000);
  ad(x, sr, 0.002, dur * 0.35);
  return gain(x, amp);
}

/** shards of glass: many tiny bright resonant grains */
function shards(c, out, at, count, spread, amp, fMin, fMax) {
  const sr = c.sr;
  for (let i = 0; i < count; i++) {
    const u = c.r();
    const t = at + Math.pow(u, 2.2) * spread;
    const f = c.u(fMin || 2500, fMax || 9000);
    const tau = c.u(0.008, 0.05);
    const g = modal(c, c.n(tau * 5), [
      [f, 1, tau],
      [f * c.u(1.4, 1.9), 0.6, tau * 0.7],
      [f * c.u(2.2, 2.9), 0.35, tau * 0.5],
    ]);
    mix(out, g, Math.round(t * sr), amp * c.u(0.2, 1) * (1 - 0.6 * u));
  }
  return out;
}

/** bubble chirp (rising sine) */
function bubbleChirp(c, f0, tau, amp) {
  const n = c.n(tau * 5);
  const x = osc(c, n, (t) => f0 * (1 + 3.2 * t / (tau * 5)), 'sine');
  ad(x, c.sr, 0.0015, tau);
  return gain(x, amp);
}

/** stereo from mono bed: right channel rotated by half (decorrelated) */
function stereoRot(x, frac) {
  const n = x.length;
  const r = new Float32Array(n);
  const off = Math.floor(n * (frac || 0.5));
  for (let i = 0; i < n; i++) r[i] = x[(i + off) % n];
  return [x, r];
}

/** loop-ready bed: render fn(c, len) for loop+xf seconds, crossfade wrap, stereo rotate */
function bed(c, sec, fn, stereo) {
  const xf = Math.min(1.5, sec * 0.2);
  const raw = fn(c, c.n(sec + xf));
  dcb(raw, c.sr, 12);
  const l = normalize(makeLoop(raw, c.sr, sec, xf), 0.8);
  return stereo === false ? l : stereoRot(l, 0.37);
}

/** smooth random walk sampled per block, returns fn(i) → value 0..1 */
function wander(c, n, block, smooth) {
  const m = Math.ceil(n / block) + 2;
  const pts = new Float32Array(m);
  let v = c.r();
  for (let i = 0; i < m; i++) {
    v += (c.r() - v) * (smooth || 0.5);
    pts[i] = v;
  }
  return (i) => {
    const p = i / block;
    const k = Math.floor(p);
    const u = p - k;
    const s = u * u * (3 - 2 * u);
    return pts[k] + (pts[k + 1] - pts[k]) * s;
  };
}

/** tone with soft attack/release for jingles: type, midi, start, dur, amp */
function note(c, out, type, midi, t0, dur, amp, opts) {
  const sr = c.sr;
  const f = 440 * Math.pow(2, (midi - 69) / 12);
  const n = c.n(dur + 0.6);
  let x;
  if (type === 'bell') {
    x = modal(c, n, [
      [f, 1, 0.9],
      [f * 2.0, 0.5, 0.5],
      [f * 2.76, 0.35, 0.35],
      [f * 4.07, 0.25, 0.2],
      [f * 5.4, 0.12, 0.12],
    ]);
    mix(x, grain(c, 0.01, f * 6, 2, 0.002, 0.3), 0, 1);
  } else if (type === 'mallet') {
    x = modal(c, n, [
      [f, 1, 0.35],
      [f * 3.93, 0.3, 0.08],
      [f * 9.2, 0.08, 0.02],
    ]);
  } else if (type === 'fm') {
    x = fm(c, n, f, 1, 1, (t) => 2.5 * Math.exp(-t * 5) + 0.3, 0);
    ad(x, sr, 0.004, dur * 0.6 + 0.1);
  } else if (type === 'brass') {
    x = osc(c, n, f, 'saw');
    const y = Float32Array.from(osc(c, n, f * 1.004, 'saw'));
    mix(x, y, 0, 1);
    svf(x, sr, 'lp', (t) => f * (2 + 6 * Math.min(1, t / 0.06)) * Math.exp(-t * 1.5), 1.2);
    env(x, sr, [[0, 0], [0.03, 1], [dur, 0.8], [dur + 0.15, 0]]);
  } else if (type === 'pad') {
    x = new Float32Array(n);
    for (const d of [-0.006, 0, 0.007]) mix(x, osc(c, n, f * (1 + d), 'saw'), 0, 0.4);
    lp(x, sr, f * 4, 0.7);
    env(x, sr, [[0, 0], [Math.min(0.25, dur * 0.4), 1], [dur, 0.8], [dur + 0.5, 0]]);
  } else if (type === 'square') {
    x = osc(c, n, f, 'pulse', { width: 0.25 });
    lp(x, sr, 5000);
    env(x, sr, [[0, 0], [0.005, 1], [dur, 0.6], [dur + 0.04, 0]]);
    gain(x, 0.5);
  } else {
    x = partials(c, n, f, [
      [1, 1, 0.6],
      [2, 0.4, 0.3],
      [3, 0.15, 0.15],
    ]);
    ad(x, sr, 0.003, dur * 0.5 + 0.05);
  }
  if (opts && opts.vib) {
    /* vibrato is baked in by callers through freq fns when needed */
  }
  mix(out, x, Math.round(t0 * sr), amp);
}

// ------------------------------------------------------------------------------------------------
// recipes
// ------------------------------------------------------------------------------------------------

const R = {};

// ---- UI ------------------------------------------------------------------------------------------

R.ui_tap = (c, v) => {
  const x = new Float32Array(c.n(0.06));
  mix(x, modal(c, x.length, [[v ? 2100 : 1850, 0.5, 0.012], [3900, 0.2, 0.006]]), 0, 1);
  mix(x, grain(c, 0.01, 4500, 1, 0.0015, 0.3), 0, 1);
  return normalize(x, 0.5);
};
R.ui_open = (c) => {
  const n = c.n(0.22);
  const x = osc(c, n, (t) => 620 * Math.pow(1.7, Math.min(1, t / 0.09)), 'sine');
  const y = osc(c, n, (t) => 1240 * Math.pow(1.7, Math.min(1, t / 0.09)), 'sine');
  mix(x, y, 0, 0.25);
  env(x, c.sr, [[0, 0], [0.008, 1], [0.08, 0.6], [0.22, 0]]);
  return normalize(reverb(x, c.sr, { size: 0.4, wet: 0.15, tail: 0.25 }), 0.5);
};
R.ui_close = (c) => {
  const n = c.n(0.2);
  const x = osc(c, n, (t) => 980 * Math.pow(0.6, Math.min(1, t / 0.1)), 'sine');
  env(x, c.sr, [[0, 0], [0.006, 1], [0.07, 0.5], [0.2, 0]]);
  return normalize(reverb(x, c.sr, { size: 0.4, wet: 0.12, tail: 0.2 }), 0.45);
};
R.ui_error = (c) => {
  const x = new Float32Array(c.n(0.32));
  for (const t0 of [0, 0.13]) {
    const b = osc(c, c.n(0.1), 196, 'square');
    mix(b, osc(c, c.n(0.1), 207, 'square'), 0, 0.8);
    lp(b, c.sr, 1400, 0.9);
    env(b, c.sr, [[0, 0], [0.004, 1], [0.08, 0.8], [0.1, 0]]);
    mix(x, b, c.n(t0), 1);
  }
  return normalize(x, 0.5);
};
R.ui_buy = (c) => {
  const x = new Float32Array(c.n(0.9));
  // coin chink + two bright chime notes
  mix(x, modal(c, c.n(0.4), [[3520, 0.6, 0.12], [5280, 0.4, 0.08], [7920, 0.25, 0.05]]), 0, 0.6);
  note(c, x, 'bell', 88, 0.05, 0.25, 0.5);
  note(c, x, 'bell', 95, 0.13, 0.4, 0.6);
  return normalize(reverb(x, c.sr, { size: 0.5, wet: 0.2, tail: 0.4 }), 0.6);
};
R.ui_notify = (c) => {
  const x = new Float32Array(c.n(0.7));
  note(c, x, 'mallet', 84, 0, 0.2, 0.7);
  note(c, x, 'mallet', 91, 0.09, 0.3, 0.8);
  return normalize(reverb(x, c.sr, { size: 0.5, wet: 0.2, tail: 0.4 }), 0.5);
};
R.phone_open = (c) => {
  const x = new Float32Array(c.n(0.6));
  const sw = white(c, c.n(0.18));
  svf(sw, c.sr, 'bp', (t) => 800 + 5000 * (t / 0.18), 1.2);
  env(sw, c.sr, [[0, 0], [0.09, 1], [0.18, 0]]);
  mix(x, sw, 0, 0.25);
  note(c, x, 'mallet', 79, 0.1, 0.15, 0.6);
  note(c, x, 'mallet', 86, 0.16, 0.15, 0.6);
  note(c, x, 'mallet', 91, 0.22, 0.25, 0.7);
  return normalize(reverb(x, c.sr, { size: 0.5, wet: 0.18, tail: 0.3 }), 0.5);
};
R.camera_zoom = (c) => {
  const n = c.n(0.3);
  const x = osc(c, n, (t) => 140 + 220 * t, 'saw');
  mix(x, osc(c, n, (t) => 2900 + 600 * t, 'sine'), 0, 0.2);
  bp(x, c.sr, 1800, 0.8);
  env(x, c.sr, [[0, 0], [0.02, 1], [0.26, 0.9], [0.3, 0]]);
  return normalize(x, 0.35);
};
R.shutter = (c) => {
  const x = new Float32Array(c.n(0.25));
  mix(x, click(c, 2600, 0.006, 1), 0, 1);
  mix(x, grain(c, 0.04, 1800, 0.8, 0.008, 0.6), c.n(0.012), 1);
  mix(x, click(c, 1900, 0.008, 0.9), c.n(0.065), 1);
  mix(x, grain(c, 0.05, 900, 0.7, 0.01, 0.5), c.n(0.07), 1);
  return normalize(x, 0.8);
};
R.level_up = (c) => {
  const x = new Float32Array(c.n(2.0));
  const seq = [72, 76, 79, 84, 88];
  seq.forEach((m, i) => note(c, x, 'fm', m, i * 0.075, 0.18, 0.5));
  note(c, x, 'pad', 72, 0.36, 0.9, 0.35);
  note(c, x, 'pad', 76, 0.36, 0.9, 0.3);
  note(c, x, 'pad', 79, 0.36, 0.9, 0.3);
  note(c, x, 'bell', 96, 0.38, 0.6, 0.4);
  shards(c, x, 0.36, 26, 0.7, 0.08, 5000, 11000);
  return normalize(reverb(x, c.sr, { size: 0.7, wet: 0.25, tail: 0.6 }), 0.7);
};
R.wanted_up = (c) => {
  const x = new Float32Array(c.n(1.4));
  const hit = brown(c, c.n(0.6));
  lp(hit, c.sr, 300);
  ad(hit, c.sr, 0.002, 0.15);
  mix(x, hit, 0, 1.6);
  note(c, x, 'brass', 50, 0, 0.18, 0.5);
  note(c, x, 'brass', 51, 0, 0.18, 0.4);
  note(c, x, 'brass', 50, 0.24, 0.5, 0.55);
  note(c, x, 'brass', 56, 0.24, 0.5, 0.45);
  return normalize(reverb(x, c.sr, { size: 0.6, wet: 0.2, tail: 0.5 }), 0.8);
};
R.wanted_clear = (c) => {
  const x = new Float32Array(c.n(1.8));
  note(c, x, 'pad', 67, 0, 0.5, 0.4);
  note(c, x, 'pad', 71, 0, 0.5, 0.35);
  note(c, x, 'pad', 72, 0.45, 0.9, 0.4);
  note(c, x, 'pad', 76, 0.45, 0.9, 0.35);
  note(c, x, 'pad', 79, 0.45, 0.9, 0.35);
  note(c, x, 'mallet', 84, 0.45, 0.4, 0.4);
  return normalize(reverb(x, c.sr, { size: 0.75, wet: 0.3, tail: 0.7 }), 0.65);
};
R.mission_start = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(2.6));
  // rising swell into a low hit + minor chord stab
  const sw = pink(c, c.n(1.0));
  svf(sw, sr, 'bp', (t) => 300 + 3000 * t * t, 2);
  env(sw, sr, [[0, 0], [0.95, 1], [1.0, 0]]);
  mix(x, sw, 0, 0.5);
  const hit = thump(c, 1.2, 120, 40, 0.15, 0.35);
  mix(x, hit, c.n(1.0), 1.2);
  const bn = brown(c, c.n(1.2));
  lp(bn, sr, 500);
  ad(bn, sr, 0.002, 0.25);
  mix(x, bn, c.n(1.0), 1.4);
  for (const m of [45, 52, 57, 60, 64]) note(c, x, 'brass', m, 1.0, 0.7, 0.28);
  note(c, x, 'bell', 81, 1.0, 0.8, 0.25);
  return normalize(reverb(x, sr, { size: 0.8, wet: 0.3, tail: 0.9 }), 0.85);
};
R.mission_pass = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(3.2));
  // bVI - bVII - I fanfare with timpani-like hits
  const chords = [[56, 60, 63, 68], [58, 62, 65, 70], [60, 64, 67, 72, 76]];
  const times = [0, 0.32, 0.64];
  chords.forEach((ch, i) => {
    const d = i === 2 ? 1.6 : 0.28;
    for (const m of ch) note(c, x, 'brass', m, times[i], d, 0.22);
    mix(x, thump(c, 0.6, 140, 70, 0.05, 0.18), c.n(times[i]), 0.6);
  });
  [72, 76, 79, 84].forEach((m, i) => note(c, x, 'bell', m + 12, 0.64 + i * 0.07, 0.6, 0.18));
  shards(c, x, 0.64, 30, 1.2, 0.05, 6000, 12000);
  return normalize(reverb(x, sr, { size: 0.8, wet: 0.28, tail: 1.0 }), 0.85);
};
R.mission_fail = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(2.8));
  const seq = [[64, 0], [63, 0.3], [62, 0.6], [57, 0.9]];
  for (const [m, t] of seq) note(c, x, 'brass', m - 12, t, t < 0.8 ? 0.26 : 1.3, 0.35);
  note(c, x, 'pad', 45, 0.9, 1.4, 0.3);
  note(c, x, 'pad', 48, 0.9, 1.4, 0.25);
  mix(x, thump(c, 1.4, 90, 32, 0.3, 0.45), c.n(0.9), 1.1);
  return normalize(reverb(x, sr, { size: 0.85, wet: 0.3, tail: 1.0 }), 0.8);
};
R.bell = (c) => {
  const x = new Float32Array(c.n(1.4));
  note(c, x, 'bell', 88, 0, 0.6, 0.7);
  note(c, x, 'bell', 84, 0.16, 0.8, 0.6);
  return normalize(reverb(x, c.sr, { size: 0.6, wet: 0.2, tail: 0.6 }), 0.6);
};
R.pickup = (c) => {
  const x = new Float32Array(c.n(0.7));
  note(c, x, 'fm', 79, 0, 0.1, 0.5);
  note(c, x, 'fm', 86, 0.07, 0.25, 0.6);
  shards(c, x, 0.07, 10, 0.3, 0.06, 6000, 11000);
  return normalize(reverb(x, c.sr, { size: 0.5, wet: 0.2, tail: 0.3 }), 0.6);
};
R.money = (c) => {
  const x = new Float32Array(c.n(0.9));
  for (let i = 0; i < 7; i++) {
    const f = c.u(2600, 4200);
    mix(x, modal(c, c.n(0.25), [[f, 1, 0.06], [f * 1.48, 0.6, 0.05], [f * 2.31, 0.4, 0.03]]), c.n(i * 0.035 + c.u(0, 0.02)), c.u(0.3, 0.6));
  }
  note(c, x, 'bell', 91, 0.2, 0.4, 0.4);
  note(c, x, 'bell', 96, 0.28, 0.5, 0.45);
  return normalize(reverb(x, c.sr, { size: 0.5, wet: 0.18, tail: 0.3 }), 0.65);
};

// ---- weapons ---------------------------------------------------------------------------------------

R.gun_pistol = (c) =>
  gunshot(c, { dur: 1.1, bodyF: 900, bodyTau: 0.03, thumpF: 70, tail: 0.9, tailLp: 2500, crackTau: 0.004,
    mech: (cc, out) => mix(out, click(cc, 3100, 0.004, 0.08), cc.n(0.045), 1) });
R.gun_smg = (c) => gunshot(c, { dur: 0.7, bodyF: 1300, bodyTau: 0.02, thumpF: 85, thump: 0.5, tail: 0.55, tailLp: 3000, tailAmt: 0.35, crackTau: 0.003 });
R.gun_shotgun = (c) =>
  gunshot(c, { dur: 1.6, bodyF: 520, bodyQ: 0.8, bodyTau: 0.06, body: 1.8, thumpF: 52, thump: 1.2, thumpTau: 0.11, tail: 1.3, tailLp: 1900, tailAmt: 0.7, drive: 3,
    mech: (cc, out) => {
      // pump: back + forward
      mix(out, crunch(cc, 0.06, 1500, 0.08), cc.n(0.5), 1);
      mix(out, click(cc, 1700, 0.01, 0.1), cc.n(0.52), 1);
      mix(out, crunch(cc, 0.05, 1900, 0.07), cc.n(0.63), 1);
      mix(out, click(cc, 2300, 0.008, 0.12), cc.n(0.66), 1);
    } });
R.gun_rifle = (c) => gunshot(c, { dur: 1.3, nwave: 1, bodyF: 1100, bodyTau: 0.03, thumpF: 65, thump: 0.9, tail: 1.1, tailLp: 2800, tailAmt: 0.6, crackTau: 0.003, crackHp: 2200 });
R.gun_sniper = (c) =>
  gunshot(c, { dur: 2.4, nwave: 1.6, bodyF: 700, bodyTau: 0.05, body: 1.6, thumpF: 48, thump: 1.3, thumpTau: 0.12, tail: 2.0, tailLp: 2200, tailAmt: 0.8, drive: 3, echo: 1.5,
    mech: (cc, out) => {
      mix(out, click(cc, 1500, 0.012, 0.07), cc.n(0.85), 1);
      mix(out, crunch(cc, 0.08, 1300, 0.05), cc.n(0.9), 1);
      mix(out, click(cc, 2100, 0.01, 0.08), cc.n(1.05), 1);
    } });
R.gun_minigun = (c) => gunshot(c, { dur: 0.32, bodyF: 1500, bodyTau: 0.015, body: 1.1, thumpF: 95, thump: 0.5, thumpTau: 0.04, tail: 0.25, tailLp: 3500, tailAmt: 0.25, crackTau: 0.0025, echo: 0.4 });
R.empty = (c) => {
  const x = new Float32Array(c.n(0.12));
  mix(x, click(c, 2800, 0.005, 1), 0, 1);
  mix(x, click(c, 1900, 0.004, 0.5), c.n(0.03), 1);
  return normalize(x, 0.6);
};
R.reload = (c, v) => {
  const x = new Float32Array(c.n(1.0));
  // mag out, mag in, slide/charging handle
  mix(x, click(c, 1400, 0.01, 0.6), 0, 1);
  mix(x, crunch(c, 0.05, 2200, 0.3), c.n(0.02), 1);
  mix(x, click(c, 1200, 0.014, 1), c.n(0.38), 1);
  mix(x, grain(c, 0.03, 600, 1, 0.01, 0.8), c.n(0.38), 1);
  mix(x, crunch(c, 0.07, 1800, 0.35), c.n(v ? 0.62 : 0.66), 1);
  mix(x, click(c, 2300, 0.008, 0.9), c.n(v ? 0.7 : 0.74), 1);
  return normalize(x, 0.7);
};
R.ricochet = (c, v) => {
  const n = c.n(0.6);
  const f0 = c.u(2600, 4200);
  const f1 = f0 * c.u(0.3, 0.5);
  const x = osc(c, n, (t) => (f0 + (f1 - f0) * Math.min(1, t / 0.45)) * (1 + 0.03 * Math.sin(t * 90)), 'sine');
  mix(x, osc(c, n, (t) => (f0 + (f1 - f0) * Math.min(1, t / 0.45)) * 2.01, 'sine'), 0, 0.25);
  env(x, c.sr, [[0, 0], [0.01, 1], [0.15, 0.6], [0.55, 0]]);
  const imp = grain(c, 0.03, 3500, 0.8, 0.004, 1.4);
  mix(x, imp, 0, 1);
  return normalize(reverb(x, c.sr, { size: 0.4, wet: 0.15, tail: 0.3 }), 0.8);
};
R.rocket = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(2.4));
  mix(x, thump(c, 0.4, 160, 55, 0.05, 0.08), 0, 1.2);
  const pop = white(c, c.n(0.05));
  hp(pop, sr, 900);
  ad(pop, sr, 0.0003, 0.008);
  mix(x, pop, 0, 1.2);
  // motor: hissing roar that recedes (doppler-ish downward sweep)
  const h = white(c, c.n(2.3));
  svf(h, sr, 'bp', (t) => 2400 * Math.exp(-t * 0.7) + 400, 0.7);
  const cr = new Float32Array(h.length);
  for (let i = 0; i < cr.length; i++) cr[i] = c.r() < 0.02 ? c.u(-1, 1) : 0;
  mix(h, cr, 0, 0.6);
  env(h, sr, [[0, 0], [0.04, 1], [0.6, 0.7], [2.3, 0]]);
  mix(x, h, c.n(0.01), 0.9);
  return normalize(echoes(x, sr, [[0.15, 0.2, 2000], [0.35, 0.1, 1200]]), 0.9);
};
R.tank_fire = (c) => {
  const x = gunshot(c, { dur: 3.2, nwave: 2.2, bodyF: 380, bodyQ: 0.7, bodyTau: 0.09, body: 2, thumpF: 34, thump: 1.6, thumpTau: 0.25, tail: 2.8, tailLp: 1400, tailAmt: 1.0, drive: 3.5, echo: 1.8 });
  const sr = c.sr;
  const rum = brown(c, c.n(2.8));
  lp(rum, sr, 160);
  ad(rum, sr, 0.01, 0.9);
  mix(x, rum, c.n(0.02), 1.2);
  // spent casing clank
  mix(x, modal(c, c.n(0.6), metalModes(c, 420, 0.18, 5)), c.n(1.4), 0.15);
  return normalize(x, 0.95);
};
R.taser = (c) => {
  const sr = c.sr;
  const n = c.n(0.9);
  const x = osc(c, n, 52, 'saw');
  mix(x, osc(c, n, 104.5, 'square'), 0, 0.5);
  drive(x, 4);
  hp(x, sr, 300);
  const cr = white(c, n);
  for (let i = 0; i < n; i++) cr[i] *= c.r() < 0.06 ? 1 : 0.05;
  hp(cr, sr, 2000);
  mix(x, cr, 0, 0.7);
  env(x, sr, [[0, 0], [0.01, 1], [0.8, 0.9], [0.9, 0]]);
  mix(x, click(c, 3000, 0.004, 1), 0, 1);
  return normalize(x, 0.8);
};
R.flame = (c) =>
  bed(c, 2.2, (cc, n) => {
    const sr = cc.sr;
    const x = white(cc, n);
    const w = wander(cc, n, 512, 0.6);
    svf(x, sr, 'bp', (t) => 700 + 900 * w(Math.floor(t * sr)), 0.6);
    const r = brown(cc, n);
    lp(r, sr, 220);
    mix(x, r, 0, 2.5);
    for (let i = 0; i < n; i++) x[i] *= 0.65 + 0.35 * w(i + 3000);
    return normalize(x, 0.8);
  }, false);
R.grapple = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.9));
  mix(x, click(c, 1700, 0.01, 1), 0, 1);
  const wh = white(c, c.n(0.25));
  svf(wh, sr, 'bp', (t) => 1200 + 5000 * t, 1);
  env(wh, sr, [[0, 0], [0.03, 1], [0.25, 0]]);
  mix(x, wh, c.n(0.01), 0.7);
  const zip = osc(c, c.n(0.6), (t) => 300 + 1600 * t, 'saw');
  bp(zip, sr, 2000, 1.5);
  env(zip, sr, [[0, 0], [0.05, 0.6], [0.5, 0.4], [0.6, 0]]);
  mix(x, zip, c.n(0.15), 0.35);
  mix(x, click(c, 1100, 0.015, 0.9), c.n(0.72), 1);
  return normalize(x, 0.75);
};
R.jetpack = (c) =>
  bed(c, 2.0, (cc, n) => {
    const sr = cc.sr;
    const x = white(cc, n);
    lp(x, sr, 2400, 0.6);
    const r = brown(cc, n);
    lp(r, sr, 180);
    mix(x, r, 0, 2.2);
    const w = wander(cc, n, 256, 0.7);
    for (let i = 0; i < n; i++) x[i] *= 0.75 + 0.25 * w(i) + 0.08 * Math.sin((i / sr) * TAU * 31);
    return normalize(x, 0.8);
  }, false);
R.parachute = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(1.6));
  const fl = white(c, c.n(0.6));
  bp(fl, sr, 900, 0.8);
  for (let i = 0; i < fl.length; i++) fl[i] *= 0.5 + 0.5 * Math.sin((i / sr) * TAU * (18 + 30 * (i / fl.length)));
  env(fl, sr, [[0, 0], [0.4, 1], [0.6, 0.6]]);
  mix(x, fl, 0, 0.7);
  const wo = brown(c, c.n(1.0));
  lp(wo, sr, 400);
  env(wo, sr, [[0, 0], [0.05, 1], [1.0, 0]]);
  mix(x, wo, c.n(0.5), 2.5);
  mix(x, thump(c, 0.5, 110, 50, 0.08, 0.12), c.n(0.5), 0.9);
  return normalize(x, 0.8);
};
R.whoosh = (c, v) => {
  const sr = c.sr;
  const d = 0.22 + v * 0.05;
  const x = pink(c, c.n(d + 0.05));
  svf(x, sr, 'bp', (t) => 500 + 2600 * Math.sin(Math.PI * Math.min(1, t / d)), 1.4);
  env(x, sr, [[0, 0], [d * 0.45, 1], [d, 0]]);
  return normalize(x, 0.6);
};

// jump: shoe scuff on take-off + short cloth swish
R.jump = (c, v) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.3));
  const sc = white(c, c.n(0.06));
  svf(sc, sr, 'bp', c.u(1400, 2200), 1.1);
  ad(sc, sr, 0.002, 0.018);
  mix(x, sc, 0, 0.7);
  const tap = thump(c, 0.08, 160, 90, 0.03, 0.02);
  mix(x, tap, 0, 0.5);
  const sw = pink(c, c.n(0.2));
  svf(sw, sr, 'bp', (t) => 700 + 1800 * Math.sin(Math.PI * Math.min(1, t / 0.2)), 1.3);
  env(sw, sr, [[0, 0], [0.07 + v * 0.01, 1], [0.2, 0]]);
  mix(x, sw, c.n(0.02), 0.45);
  return normalize(x, 0.55);
};
// land: body-weight thud + grit scuff
R.land = (c, v) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.4));
  mix(x, thump(c, 0.3, 120, 55, 0.06, 0.07 + v * 0.01), 0, 1);
  const body = pink(c, c.n(0.12));
  lp(body, sr, 900);
  ad(body, sr, 0.001, 0.03);
  mix(x, body, 0, 0.7);
  const grit = white(c, c.n(0.18));
  svf(grit, sr, 'bp', c.u(2500, 4000), 0.9);
  env(grit, sr, [[0, 0], [0.004, 1], [0.05, 0.35], [0.18, 0]]);
  scatter(c, grit, 6, (i) => 0.01 + i * 0.018 + c.u(0, 0.01), () => grain(c, 0.02, c.u(3000, 6000), 2, 0.004, c.u(0.2, 0.5)));
  mix(x, grit, c.n(0.005), 0.35);
  return normalize(x, 0.85);
};

// ---- explosions / impacts ---------------------------------------------------------------------------

function explosion(c, big) {
  const sr = c.sr;
  const D = big ? 5.5 : 3.8;
  const x = new Float32Array(c.n(D));
  // sub thump
  mix(x, thump(c, big ? 1.4 : 1.0, big ? 75 : 95, big ? 22 : 28, big ? 0.25 : 0.18, big ? 0.45 : 0.32), 0, 1.6);
  // crack
  const cr = white(c, c.n(0.08));
  hp(cr, sr, 700);
  ad(cr, sr, 0.0002, big ? 0.02 : 0.012);
  mix(x, cr, 0, 1.4);
  // body: noise with a closing lowpass
  const b = brown(c, c.n(big ? 2.4 : 1.6));
  mix(b, white(c, b.length), 0, 0.05);
  svf(b, sr, 'lp', (t) => 140 + (big ? 2400 : 3000) * Math.exp(-t * 3), 0.7);
  ad(b, sr, 0.003, big ? 0.6 : 0.4);
  mix(x, b, 0, big ? 4.5 : 3.8);
  drive(x, 2.6);
  // rumble
  const rm = brown(c, c.n(D));
  lp(rm, sr, big ? 110 : 140, 0.8);
  const w = wander(c, rm.length, 2048, 0.6);
  for (let i = 0; i < rm.length; i++) rm[i] *= 0.6 + 0.7 * w(i);
  env(rm, sr, [[0, 0], [0.08, 1], [D * 0.35, 0.55], [D, 0]]);
  mix(x, rm, 0, big ? 3.2 : 2.4);
  // debris tail: falling bits, gravel, a few metal pings
  const nd = big ? 90 : 55;
  for (let i = 0; i < nd; i++) {
    const t = 0.25 + Math.pow(c.r(), 1.7) * (D - 0.8);
    const kind = c.r();
    let g;
    if (kind < 0.75) g = grain(c, 0.05, c.u(1500, 5500), c.u(1, 3), c.u(0.004, 0.015), 1);
    else if (kind < 0.92) g = gain(modal(c, c.n(0.2), metalModes(c, c.u(500, 1600), 0.05, 4)), 0.6);
    else g = shards(c, new Float32Array(c.n(0.3)), 0, 6, 0.2, 0.5);
    mix(x, g, Math.round(t * sr), c.u(0.05, 0.22) * (1 - (t / D) * 0.7));
  }
  const e = echoes(x, sr, [[c.u(0.2, 0.35), 0.3, 900], [c.u(0.5, 0.9), 0.18, 600]]);
  dcb(e, sr, 12);
  fades(e, sr, 0, 0.3);
  return normalize(e, 0.97);
}
R.explosion = (c) => explosion(c, false);
R.explosion_big = (c) => explosion(c, true);

R.hit_body = (c, v) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.25));
  mix(x, thump(c, 0.2, 170 + v * 20, 70, 0.03, 0.04), 0, 1);
  const sl = white(c, c.n(0.08));
  svf(sl, sr, 'bp', 1200 + v * 300, 0.8);
  ad(sl, sr, 0.0005, 0.012);
  mix(x, sl, 0, 0.7);
  const cl = pink(c, c.n(0.12));
  lp(cl, sr, 700);
  ad(cl, sr, 0.002, 0.03);
  mix(x, cl, 0, 1.2);
  drive(x, 1.6);
  dcb(x, sr, 30);
  return normalize(fades(x, sr, 0, 0.03), 0.85);
};
R.punch = (c, v) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.35));
  const sw = pink(c, c.n(0.09));
  svf(sw, sr, 'bp', (t) => 900 + 2500 * t / 0.09, 1.2);
  env(sw, sr, [[0, 0], [0.07, 1], [0.09, 0]]);
  mix(x, sw, 0, 0.35);
  mix(x, R.hit_body(c, v), c.n(0.085), 1);
  const sn = white(c, c.n(0.03));
  hp(sn, sr, 2500);
  ad(sn, sr, 0.0002, 0.004);
  mix(x, sn, c.n(0.085), 0.8);
  return normalize(x, 0.9);
};
R.hit_metal = (c, v) => {
  const f = c.u(380, 900) * (1 + v * 0.15);
  const n = c.n(1.1);
  const x = modal(c, n, metalModes(c, f, c.u(0.18, 0.45), 7));
  mix(x, grain(c, 0.02, 4000, 0.7, 0.002, 2), 0, 1);
  mix(x, thump(c, 0.15, 220, 90, 0.02, 0.025), 0, 0.6);
  return normalize(x, 0.85);
};
R.hit_wood = (c, v) => {
  const f = c.u(170, 320) * (1 + v * 0.1);
  const n = c.n(0.4);
  const x = modal(c, n, [
    [f, 1, 0.06],
    [f * 2.71, 0.5, 0.03],
    [f * 5.3, 0.25, 0.015],
    [f * 8.1, 0.1, 0.008],
  ]);
  mix(x, grain(c, 0.03, 1800, 0.9, 0.004, 1.5), 0, 1);
  return normalize(x, 0.85);
};
R.hit_glass = (c) => {
  const x = new Float32Array(c.n(0.8));
  mix(x, modal(c, x.length, [[c.u(1800, 2600), 1, 0.2], [c.u(4200, 5200), 0.6, 0.12], [c.u(6500, 8000), 0.3, 0.07]]), 0, 0.8);
  mix(x, grain(c, 0.02, 5000, 0.7, 0.002, 1.5), 0, 1);
  shards(c, x, 0.01, 6, 0.15, 0.25);
  return normalize(x, 0.8);
};
R.glass_break = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(1.6));
  mix(x, grain(c, 0.03, 3000, 0.6, 0.003, 2), 0, 1);
  const cr = white(c, c.n(0.15));
  svf(cr, sr, 'bp', 2500, 0.6);
  ad(cr, sr, 0.001, 0.035);
  mix(x, cr, 0, 1.2);
  shards(c, x, 0.005, 70, 0.25, 0.6);
  shards(c, x, 0.2, 50, 1.2, 0.35, 2000, 7000);
  return normalize(x, 0.9);
};
R.crash_small = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(1.4));
  mix(x, thump(c, 0.4, 130, 55, 0.04, 0.09), 0, 1.4);
  mix(x, crunch(c, 0.45, 900, 1.2), 0, 1);
  mix(x, crunch(c, 0.3, 2400, 0.6), c.n(0.01), 1);
  mix(x, modal(c, c.n(0.9), metalModes(c, c.u(180, 320), 0.14, 6)), 0, 0.35);
  // plastic crack
  mix(x, grain(c, 0.04, 1300, 0.6, 0.008, 1.2), c.n(0.03), 1);
  shards(c, x, 0.05, 12, 0.5, 0.15);
  drive(x, 1.8);
  return normalize(x, 0.9);
};
R.crash_big = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(2.6));
  mix(x, thump(c, 0.7, 110, 38, 0.06, 0.16), 0, 1.6);
  mix(x, crunch(c, 0.9, 700, 1.3), 0, 1);
  mix(x, crunch(c, 0.7, 1900, 0.8), c.n(0.02), 1);
  mix(x, crunch(c, 0.5, 3200, 0.4), c.n(0.12), 1);
  mix(x, modal(c, c.n(1.4), metalModes(c, c.u(120, 220), 0.22, 7)), 0, 0.35);
  mix(x, modal(c, c.n(1.0), metalModes(c, c.u(400, 700), 0.12, 5)), c.n(0.15), 0.25);
  const rb = brown(c, c.n(1.2));
  lp(rb, sr, 300);
  ad(rb, sr, 0.004, 0.25);
  mix(x, rb, 0, 2.5);
  shards(c, x, 0.04, 60, 0.9, 0.3);
  // settling debris
  for (let i = 0; i < 10; i++) mix(x, grain(c, 0.04, c.u(1500, 4000), 2, 0.01, 1), c.n(c.u(0.5, 2.2)), c.u(0.05, 0.15));
  drive(x, 2);
  return normalize(x, 0.95);
};
R.scrape = (c) =>
  bed(c, 2.0, (cc, n) => {
    const sr = cc.sr;
    const x = white(cc, n);
    const y = formants(x, sr, [[1150, 8, 1], [2700, 10, 0.7], [4600, 12, 0.45], [380, 3, 0.6]]);
    const w = wander(cc, n, 300, 0.9);
    for (let i = 0; i < n; i++) y[i] *= 0.35 + 0.9 * w(i) * (cc.r() < 0.85 ? 1 : 0.4);
    drive(y, 1.5);
    return normalize(y, 0.8);
  }, false);
R.tire_screech = (c) =>
  bed(c, 2.0, (cc, n) => {
    const sr = cc.sr;
    const w = wander(cc, n, 900, 0.7);
    const w2 = wander(cc, n, 120, 0.8);
    const f0 = 1150;
    const x = osc(cc, n, (t) => f0 * (0.92 + 0.16 * w(Math.floor(t * sr))) * (1 + 0.012 * (w2(Math.floor(t * sr)) - 0.5)), 'saw');
    const s = formants(x, sr, [[f0, 3, 1], [f0 * 2, 4, 0.5], [3400, 2, 0.3]]);
    const ns = white(cc, n);
    bp(ns, sr, 2200, 0.8);
    mix(s, ns, 0, 0.25);
    for (let i = 0; i < n; i++) s[i] *= 0.7 + 0.3 * w2(i + 777);
    drive(s, 1.4);
    return normalize(s, 0.8);
  }, false);

// ---- vehicles: horns, sirens, doors ------------------------------------------------------------------

/** sustained tone loop: tones [[f, amp]] fitted to the loop length, brassy horn colouring */
function hornLoop(c, tones, body, bright) {
  const sr = c.sr;
  const L = 1.0;
  const n = c.n(L);
  const x = new Float32Array(n);
  for (const [f, a] of tones) {
    const ff = fitF(f, L);
    mix(x, osc(c, n, ff, bright ? 'saw' : 'square'), 0, a);
  }
  const y = formants(x, sr, body);
  drive(y, 2.2);
  hp(y, sr, 150);
  return normalize(y, 0.85);
}
R.horn = (c) => hornLoop(c, [[415, 0.6], [520, 0.5]], [[500, 2, 0.8], [1900, 3, 1], [3100, 4, 0.4]], false);
R.horn_truck = (c) => hornLoop(c, [[233, 0.5], [294, 0.45], [349, 0.4]], [[400, 1.5, 1], [1100, 2.5, 0.8], [2300, 3, 0.4]], true);
R.horn_bike = (c) => hornLoop(c, [[620, 0.6], [780, 0.4]], [[800, 2, 0.6], [2600, 4, 1], [4000, 4, 0.3]], false);
R._bicycle_bell = (c) => {
  const x = new Float32Array(c.n(1.2));
  for (const t of [0, 0.16]) mix(x, modal(c, c.n(1.0), [[2950, 1, 0.5], [3010, 0.8, 0.45], [6300, 0.3, 0.2], [8800, 0.15, 0.1]]), c.n(t), 0.7);
  return normalize(x, 0.7);
};

/** siren loop from a frequency function over one cycle (phase normalised to integer cycles) */
function sirenLoop(c, L, fFn, wave, body) {
  const sr = c.sr;
  const n = c.n(L);
  // integrate phase, then rescale so the cycle closes
  let total = 0;
  for (let i = 0; i < n; i++) total += fFn(i / sr) / sr;
  const k = Math.max(1, Math.round(total)) / total;
  const x = osc(c, n, (t) => fFn(t) * k, wave);
  const y = formants(x, sr, body);
  drive(y, 2.5);
  hp(y, sr, 200);
  return normalize(y, 0.85);
}
// police: Japanese wail — slow rise, short hold, long fall ("ウゥーーー")
R.siren = (c) =>
  sirenLoop(c, 3.4, (t) => {
    if (t < 1.1) return 430 + 470 * Math.sin((t / 1.1) * Math.PI * 0.5);
    if (t < 1.5) return 900;
    return 900 - 470 * Math.sin(((t - 1.5) / 1.9) * Math.PI * 0.5);
  }, 'square', [[900, 1.5, 1], [1800, 2, 0.5], [2700, 3, 0.25]]);
// ambulance: two-tone ピーポー 960 / 770 Hz
R.siren_ambulance = (c) => sirenLoop(c, 1.3, (t) => 770 + 190 * clamp(t < 0.65 ? t / 0.018 : t < 0.668 ? 1 - (t - 0.65) / 0.018 : t > 1.282 ? (t - 1.282) / 0.018 : 0, 0, 1), 'square', [[880, 1.5, 1], [1900, 2, 0.5], [2900, 3, 0.2]]);
// fire engine: lower slower wail + bell strikes ("カンカン")
R.siren_fire = (c) => {
  const x = sirenLoop(c, 4.0, (t) => (t < 1.6 ? 380 + 400 * Math.sin((t / 1.6) * Math.PI * 0.5) : 780 - 400 * Math.sin(((t - 1.6) / 2.4) * Math.PI * 0.5)), 'saw', [[700, 1.2, 1], [1500, 2, 0.4]]);
  gain(x, 0.75);
  const sr = c.sr;
  for (let t = 0; t < 4.0 - 0.05; t += 0.5) {
    const b = modal(c, c.n(0.45), [[1320, 1, 0.25], [3170, 0.6, 0.12], [4300, 0.4, 0.08]]);
    const at = Math.round(t * sr);
    for (let i = 0; i < b.length; i++) x[(at + i) % x.length] += b[i] * 0.35;
  }
  return normalize(x, 0.85);
};
R.alarm = (c) =>
  sirenLoop(c, 2.0, (t) => {
    const ph = (t * 4) % 1;
    return t < 1.0 ? 900 + 900 * ph : t % 0.25 < 0.125 ? 1400 : 1000;
  }, 'square', [[1300, 1.5, 1], [2600, 2, 0.4]]);
R.door_open = (c, v) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.6));
  mix(x, click(c, 1500 + v * 200, 0.008, 0.9), 0, 1);
  mix(x, click(c, 900, 0.012, 0.6), c.n(0.04), 1);
  const air = pink(c, c.n(0.4));
  bp(air, sr, 600, 0.7);
  env(air, sr, [[0, 0], [0.05, 1], [0.4, 0]]);
  mix(x, air, c.n(0.05), 0.25);
  // weatherstrip release
  mix(x, thump(c, 0.12, 160, 90, 0.02, 0.02), c.n(0.05), 0.5);
  return normalize(x, 0.7);
};
R.door_close = (c, v) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.7));
  mix(x, thump(c, 0.4, 120 + v * 15, 60, 0.03, 0.07), 0, 1.4);
  const b = pink(c, c.n(0.2));
  lp(b, sr, 900);
  ad(b, sr, 0.001, 0.03);
  mix(x, b, 0, 1);
  mix(x, click(c, 1300, 0.01, 0.7), c.n(0.012), 1);
  mix(x, modal(c, c.n(0.5), metalModes(c, 260, 0.08, 4)), 0, 0.25);
  drive(x, 1.5);
  return normalize(reverb(x, sr, { size: 0.3, wet: 0.08, tail: 0.15 }), 0.8);
};
R.engine_start = (c, v) => {
  const sr = c.sr;
  const D = 1.9;
  const n = c.n(D);
  // starter motor whine + cranking pulses, then the engine catches and settles
  const crankEnd = 0.55 + v * 0.15;
  const rpm = (t) => (t < crankEnd ? 220 + 40 * Math.sin(t * 30) : t < crankEnd + 0.25 ? 220 + 2200 * ((t - crankEnd) / 0.25) : 900 + 1500 * Math.exp(-(t - crankEnd - 0.25) * 4));
  const fire = (t) => (rpm(t) / 60) * 2; // 4 cylinders
  const x = osc(c, n, fire, 'saw');
  mix(x, osc(c, n, (t) => fire(t) * 0.5, 'square'), 0, 0.5);
  lp(x, sr, (t) => (t < crankEnd ? 500 : 900 + 1400 * Math.exp(-(t - crankEnd) * 3)), 1.2);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    x[i] *= t < crankEnd ? 0.35 * (0.5 + 0.5 * Math.sin(t * TAU * 9)) : 1;
  }
  const st = osc(c, c.n(crankEnd + 0.05), (t) => 1300 + 300 * t, 'saw');
  bp(st, sr, 1500, 2);
  env(st, sr, [[0, 0], [0.03, 1], [crankEnd, 0.8], [crankEnd + 0.05, 0]]);
  mix(x, st, 0, 0.18);
  env(x, sr, [[0, 0], [0.02, 1], [D - 0.4, 1], [D, 0]]);
  drive(x, 1.8);
  return normalize(x, 0.8);
};
R._backfire = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.5));
  mix(x, thump(c, 0.3, 180, 60, 0.03, 0.05), 0, 1);
  const p = white(c, c.n(0.1));
  bp(p, sr, 1200, 0.6);
  ad(p, sr, 0.0003, 0.012);
  mix(x, p, 0, 1.5);
  drive(x, 3);
  return normalize(echoes(x, sr, [[0.09, 0.25, 2000]]), 0.9);
};
R._tracks = (c) =>
  bed(c, 1.0, (cc, n) => {
    const sr = cc.sr;
    const x = new Float32Array(n);
    for (let t = 0; t < n / sr; t += 0.125) {
      mix(x, modal(cc, cc.n(0.12), metalModes(cc, cc.u(300, 420), 0.03, 4)), Math.round((t + cc.j(0.004)) * sr), 0.5);
      mix(x, grain(cc, 0.05, 900, 0.8, 0.01, 0.7), Math.round(t * sr), 1);
    }
    const r = brown(cc, n);
    lp(r, sr, 200);
    mix(x, r, 0, 1.2);
    return normalize(x, 0.8);
  }, false);

// ---- water ---------------------------------------------------------------------------------------

R.splash = (c, v) => {
  const sr = c.sr;
  const D = 1.3;
  const x = new Float32Array(c.n(D));
  const sl = white(c, c.n(0.1));
  hp(sl, sr, 600);
  ad(sl, sr, 0.0008, 0.02);
  mix(x, sl, 0, 1.2);
  mix(x, thump(c, 0.25, 160, 70, 0.04, 0.05), 0, 0.6 + v * 0.1);
  const sp = white(c, c.n(1.0));
  svf(sp, sr, 'bp', (t) => 1800 + 2500 * Math.exp(-t * 3), 0.6);
  env(sp, sr, [[0, 0], [0.02, 1], [0.15, 0.5], [1.0, 0]]);
  mix(x, sp, 0, 0.9);
  for (let i = 0; i < 14; i++) mix(x, bubbleChirp(c, c.u(500, 1600), c.u(0.01, 0.03), c.u(0.1, 0.35)), c.n(c.u(0.03, 0.8)), 1);
  return normalize(x, 0.85);
};
R.swim = (c) => {
  const sr = c.sr;
  const x = pink(c, c.n(0.7));
  svf(x, sr, 'bp', (t) => 500 + 900 * Math.sin(Math.PI * Math.min(1, t / 0.6)), 0.7);
  env(x, sr, [[0, 0], [0.25, 1], [0.7, 0]]);
  for (let i = 0; i < 5; i++) mix(x, bubbleChirp(c, c.u(700, 1500), c.u(0.008, 0.02), 0.15), c.n(c.u(0.2, 0.6)), 1);
  return normalize(x, 0.6);
};
R.bubble = (c) => {
  const x = new Float32Array(c.n(0.4));
  for (let i = 0; i < 4; i++) mix(x, bubbleChirp(c, c.u(400, 1200), c.u(0.01, 0.025), c.u(0.4, 1)), c.n(i * 0.06 + c.u(0, 0.04)), 1);
  return normalize(x, 0.6);
};

// ---- machines / shops ---------------------------------------------------------------------------------

function beep(c, out, f, t, d, amp) {
  const b = osc(c, c.n(d), f, 'sine');
  mix(b, osc(c, c.n(d), f * 3, 'sine'), 0, 0.15);
  env(b, c.sr, [[0, 0], [0.004, 1], [d - 0.01, 1], [d, 0]]);
  mix(out, b, c.n(t), amp);
}
R.vending = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(1.7));
  beep(c, x, 2000, 0, 0.08, 0.3);
  // motor + coil turn
  const m = osc(c, c.n(0.6), 95, 'saw');
  bp(m, sr, 400, 1.2);
  env(m, sr, [[0, 0], [0.05, 1], [0.55, 1], [0.6, 0]]);
  mix(x, m, c.n(0.15), 0.25);
  // can drop: thud + rattle in the tray
  mix(x, thump(c, 0.3, 140, 70, 0.03, 0.05), c.n(0.85), 1);
  mix(x, modal(c, c.n(0.5), metalModes(c, 620, 0.07, 5)), c.n(0.85), 0.5);
  mix(x, modal(c, c.n(0.4), metalModes(c, 700, 0.05, 4)), c.n(1.02), 0.25);
  mix(x, modal(c, c.n(0.3), metalModes(c, 760, 0.04, 4)), c.n(1.12), 0.12);
  return normalize(x, 0.8);
};
R.atm = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(2.0));
  [1336, 1477, 1209, 1336].forEach((f, i) => {
    beep(c, x, f, i * 0.16, 0.09, 0.2);
    beep(c, x, [697, 770, 852, 941][i], i * 0.16, 0.09, 0.2);
  });
  // cash counting riffle
  const r = white(c, c.n(0.8));
  bp(r, sr, 3000, 0.8);
  for (let i = 0; i < r.length; i++) r[i] *= 0.3 + 0.7 * (Math.sin((i / sr) * TAU * 22) > 0.3 ? 1 : 0.1);
  env(r, sr, [[0, 0], [0.05, 1], [0.75, 1], [0.8, 0]]);
  mix(x, r, c.n(0.8), 0.4);
  const m = osc(c, c.n(0.8), 70, 'saw');
  lp(m, sr, 500);
  env(m, sr, [[0, 0], [0.05, 1], [0.8, 0]]);
  mix(x, m, c.n(0.8), 0.2);
  return normalize(x, 0.75);
};
R.register = (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(1.4));
  beep(c, x, 2600, 0, 0.07, 0.3);
  // drawer
  const d = pink(c, c.n(0.25));
  bp(d, sr, 700, 0.8);
  env(d, sr, [[0, 0], [0.03, 1], [0.2, 0.6], [0.25, 0]]);
  mix(x, d, c.n(0.15), 0.5);
  mix(x, thump(c, 0.2, 150, 80, 0.02, 0.04), c.n(0.38), 0.8);
  note(c, x, 'bell', 93, 0.4, 0.6, 0.6);
  return normalize(x, 0.75);
};

// ---- misc vehicles as loops (non-engine contexts) ---------------------------------------------------

R.heli = (c) =>
  bed(c, 2.0, (cc, n) => {
    const sr = cc.sr;
    const bpf = fitF(19, 2.0);
    const x = brown(cc, n);
    lp(x, sr, 260);
    const ns = white(cc, n);
    bp(ns, sr, 900, 0.8);
    mix(x, ns, 0, 0.15);
    for (let i = 0; i < n; i++) {
      const ph = ((i / sr) * bpf) % 1;
      x[i] *= 0.15 + Math.pow(Math.max(0, Math.cos(ph * TAU)), 6) * 1.8;
    }
    mix(x, osc(cc, n, fitF(1480, 2.0), 'sine'), 0, 0.025);
    mix(x, osc(cc, n, fitF(96, 2.0), 'saw'), 0, 0.02);
    return normalize(x, 0.85);
  }, false);
R.jet = (c) =>
  bed(c, 2.5, (cc, n) => {
    const sr = cc.sr;
    const x = white(cc, n);
    lp(x, sr, 1600, 0.6);
    const r = brown(cc, n);
    lp(r, sr, 250);
    mix(x, r, 0, 2.5);
    mix(x, osc(cc, n, fitF(3800, 2.5), 'sine'), 0, 0.04);
    mix(x, osc(cc, n, fitF(5700, 2.5), 'sine'), 0, 0.02);
    return normalize(x, 0.8);
  }, false);
R.prop = (c) =>
  bed(c, 2.0, (cc, n) => {
    const sr = cc.sr;
    const x = osc(cc, n, fitF(82, 2.0), 'saw');
    mix(x, osc(cc, n, fitF(41, 2.0), 'square'), 0, 0.4);
    lp(x, sr, 1100, 1.1);
    const ns = white(cc, n);
    bp(ns, sr, 1500, 0.7);
    mix(x, ns, 0, 0.12);
    drive(x, 1.6);
    return normalize(x, 0.8);
  }, false);
R.boat = (c) =>
  bed(c, 2.0, (cc, n) => {
    const sr = cc.sr;
    const x = osc(cc, n, fitF(95, 2.0), 'saw');
    mix(x, osc(cc, n, fitF(47.5, 2.0), 'square'), 0, 0.3);
    lp(x, sr, 1400, 1.2);
    drive(x, 2);
    const w = white(cc, n);
    lp(w, sr, 900);
    const wd = wander(cc, n, 2000, 0.6);
    for (let i = 0; i < n; i++) w[i] *= 0.4 + 0.6 * wd(i);
    mix(x, w, 0, 0.8);
    return normalize(x, 0.8);
  }, false);
R.train = (c) => {
  const sr = c.sr;
  const D = 6;
  const x = new Float32Array(c.n(D));
  const r = brown(c, x.length);
  lp(r, sr, 240);
  mix(x, r, 0, 2);
  // ガタンゴトン: bogie pairs every carriage
  for (let t = 0.2; t < D - 0.3; t += 0.62) {
    for (const o of [0, 0.11]) {
      mix(x, modal(c, c.n(0.2), metalModes(c, c.u(160, 220), 0.05, 4)), c.n(t + o), 0.5);
      mix(x, thump(c, 0.15, 120, 60, 0.02, 0.03), c.n(t + o), 0.7);
    }
  }
  const sq = osc(c, x.length, (t) => 2300 + 120 * Math.sin(t * 2), 'sine');
  for (let i = 0; i < sq.length; i++) sq[i] *= 0.5 + 0.5 * Math.sin((i / sr) * 1.3);
  mix(x, sq, 0, 0.03);
  env(x, sr, [[0, 0], [2, 1], [4, 1], [D, 0]]);
  return normalize(x, 0.8);
};

// ---- weather & ambience beds -----------------------------------------------------------------------

R.thunder = (c, v) => {
  const sr = c.sr;
  const D = 7.5;
  const x = new Float32Array(c.n(D));
  // crack (close strikes)
  const cr = white(c, c.n(0.4));
  hp(cr, sr, 500);
  const w0 = wander(c, cr.length, 64, 0.95);
  for (let i = 0; i < cr.length; i++) cr[i] *= w0(i);
  ad(cr, sr, 0.002, 0.08);
  mix(x, cr, 0, v === 0 ? 1.2 : 0.4);
  // rolling rumbles
  const nr = 5 + v * 2;
  for (let k = 0; k < nr; k++) {
    const t0 = c.u(0, 2.8);
    const d = c.u(1.5, 4.0);
    const r = brown(c, c.n(d));
    lp(r, sr, c.u(90, 220), 0.9);
    const w = wander(c, r.length, 1024, 0.7);
    for (let i = 0; i < r.length; i++) r[i] *= 0.3 + w(i);
    env(r, sr, [[0, 0], [c.u(0.05, 0.4), 1], [d, 0]]);
    mix(x, r, c.n(t0), c.u(1.5, 3));
  }
  mix(x, thump(c, 1.5, 60, 25, 0.4, 0.5), 0, 0.8);
  drive(x, 1.6);
  dcb(x, sr, 15);
  fades(x, sr, 0.002, 1.0);
  return normalize(x, 0.95);
};
R.rain = (c) =>
  bed(c, 6, (cc, n) => {
    const sr = cc.sr;
    const x = pink(cc, n);
    hp(x, sr, 400, 0.6);
    lp(x, sr, 9000, 0.6);
    const w = wander(cc, n, 8000, 0.4);
    for (let i = 0; i < n; i++) x[i] *= 0.8 + 0.2 * w(i);
    // individual drops / patters
    for (let i = 0; i < n / sr * 90; i++) mix(x, grain(cc, 0.012, cc.u(2500, 7000), 1.5, 0.002, cc.u(0.2, 1)), Math.floor(cc.r() * (n - 600)), 0.25);
    const low = brown(cc, n);
    lp(low, sr, 300);
    mix(x, low, 0, 0.8);
    return normalize(x, 0.7);
  });
R.wind = (c) =>
  bed(c, 7, (cc, n) => {
    const sr = cc.sr;
    const w = wander(cc, n, 6000, 0.5);
    const x = pink(cc, n);
    svf(x, sr, 'bp', (t) => 250 + 700 * w(Math.floor(t * sr)), 0.9);
    const y = brown(cc, n);
    lp(y, sr, 180);
    mix(x, y, 0, 1.4);
    // faint whistle
    const wh = white(cc, n);
    svf(wh, sr, 'bp', (t) => 900 + 500 * w(Math.floor(t * sr) + 9000), 12);
    mix(x, wh, 0, 0.25);
    for (let i = 0; i < n; i++) x[i] *= 0.35 + 0.9 * w(i);
    return normalize(x, 0.75);
  });
R.ocean = (c) =>
  bed(c, 10, (cc, n) => {
    const sr = cc.sr;
    const x = new Float32Array(n);
    const per = 5;
    const r = brown(cc, n);
    lp(r, sr, 400, 0.7);
    const wsh = pink(cc, n);
    hp(wsh, sr, 900);
    lp(wsh, sr, 7000);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const ph = (t % per) / per;
      const swell = Math.pow(Math.sin(Math.PI * Math.min(1, ph / 0.55)), 2);
      const wash = ph > 0.42 ? Math.exp(-(ph - 0.42) * 7) * Math.min(1, (ph - 0.42) * 25) : 0;
      x[i] = r[i] * (0.35 + 0.9 * swell) * 1.5 + wsh[i] * wash * 0.9 + wsh[i] * 0.06;
    }
    return normalize(x, 0.75);
  });
R.city = (c) =>
  bed(c, 8, (cc, n) => {
    const sr = cc.sr;
    const x = brown(cc, n);
    lp(x, sr, 420, 0.6);
    gain(x, 2);
    const hum = pink(cc, n);
    bp(hum, sr, 900, 0.5);
    mix(x, hum, 0, 0.25);
    // distant pass-bys
    for (let k = 0; k < 7; k++) {
      const d = cc.u(2.5, 5);
      const p = pink(cc, cc.n(d));
      const fc = cc.u(500, 900);
      svf(p, sr, 'bp', (t) => fc * (1.15 - 0.3 * (t / d)), 0.8);
      for (let i = 0; i < p.length; i++) p[i] *= Math.pow(Math.sin((Math.PI * i) / p.length), 2);
      mix(x, p, Math.floor(cc.r() * (n - p.length)), cc.u(0.3, 0.7));
    }
    // a faint 60 Hz-ish electrical hum from signage / transformers
    mix(x, osc(cc, n, 120, 'sine'), 0, 0.01);
    return normalize(x, 0.7);
  });
R.forest = (c) =>
  bed(c, 8, (cc, n) => {
    const sr = cc.sr;
    const w = wander(cc, n, 5000, 0.5);
    const x = pink(cc, n);
    hp(x, sr, 900);
    lp(x, sr, 6000);
    for (let i = 0; i < n; i++) x[i] *= 0.2 + 0.8 * w(i);
    const lo = brown(cc, n);
    lp(lo, sr, 200);
    mix(x, lo, 0, 0.6);
    // a few distant birds baked in
    for (let k = 0; k < 5; k++) mix(x, VOICE_RECIPES.animals.bird(cc, k), Math.floor(cc.r() * (n - sr)), 0.06);
    return normalize(x, 0.6);
  });
R.night = (c) =>
  bed(c, 6, (cc, n) => {
    const sr = cc.sr;
    const x = new Float32Array(n);
    // crickets: pulsed carriers, groups of 3 pulses
    for (let k = 0; k < 6; k++) {
      const f = cc.u(3800, 5200);
      const rate = cc.u(1.6, 2.8);
      const amp = cc.u(0.15, 0.5);
      const off = cc.r();
      const car = osc(cc, n, f, 'sine');
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const cyc = (t * rate + off) % 1;
        const pulse = cyc < 0.18 ? Math.pow(Math.max(0, Math.sin(cyc * 3 / 0.18 * Math.PI)), 2) : 0;
        x[i] += car[i] * pulse * amp;
      }
    }
    const air = brown(cc, n);
    lp(air, sr, 200);
    mix(x, air, 0, 0.3);
    return normalize(x, 0.5);
  });
R._cicada = (c) =>
  bed(c, 6, (cc, n) => {
    // ミンミンゼミ-like: "miin-min-min-min" phrases over a dense buzz
    const sr = cc.sr;
    const x = new Float32Array(n);
    for (let k = 0; k < 3; k++) {
      const f = cc.u(3600, 4600);
      const ns = white(cc, n);
      svf(ns, sr, 'bp', f, 6);
      const am = osc(cc, n, cc.u(80, 140), 'sine');
      const ph = cc.r() * 3;
      for (let i = 0; i < n; i++) {
        const t = (i / sr + ph) % 3;
        const ph1 = t < 0.9 ? Math.min(1, t * 4) : t < 2.6 ? (Math.sin((t - 0.9) * TAU * 3.2) > -0.2 ? 0.9 : 0.25) : Math.max(0, 1 - (t - 2.6) * 2.5);
        x[i] += ns[i] * (0.6 + 0.4 * am[i]) * ph1 * cc.u(0.95, 1);
      }
    }
    const bg = white(cc, n);
    svf(bg, sr, 'bp', 5200, 2);
    mix(x, bg, 0, 0.15);
    return normalize(x, 0.5);
  });
R._higurashi = (c) =>
  bed(c, 7, (cc, n) => {
    // evening "kana-kana-kana" descending trills
    const sr = cc.sr;
    const x = new Float32Array(n);
    for (let k = 0; k < 2; k++) {
      const start = cc.u(0, 3);
      const f0 = cc.u(4200, 4800);
      for (let p = 0; p < 22; p++) {
        const t = start + p * 0.13;
        const g = osc(cc, cc.n(0.09), (tt) => f0 * (1 - p * 0.006) * (1 - 0.06 * tt / 0.09), 'sine');
        env(g, sr, [[0, 0], [0.015, 1], [0.09, 0]]);
        mix(x, g, Math.round(t * sr) % n, 0.4 * (1 - p / 26));
      }
    }
    return normalize(x, 0.4);
  });
R._frogs = (c) =>
  bed(c, 6, (cc, n) => {
    const sr = cc.sr;
    const x = new Float32Array(n);
    for (let k = 0; k < 40; k++) {
      const t = cc.r() * (n / sr - 0.4);
      const f = cc.u(380, 700);
      const d = cc.u(0.12, 0.22);
      const g = osc(cc, cc.n(d), (tt) => f * (1 + 0.15 * tt / d), 'pulse', { width: 0.2 });
      for (let i = 0; i < g.length; i++) g[i] *= Math.sin((i / sr) * TAU * cc.u(28, 36)) > 0 ? 1 : 0.2;
      const y = formants(g, sr, [[f * 2, 3, 1], [1800, 4, 0.4]]);
      env(y, sr, [[0, 0], [0.01, 1], [d, 0]]);
      mix(x, y, Math.round(t * sr), cc.u(0.2, 0.6));
    }
    return normalize(x, 0.45);
  });
R._underwater = (c) =>
  bed(c, 6, (cc, n) => {
    const sr = cc.sr;
    const x = brown(cc, n);
    lp(x, sr, 300, 0.8);
    gain(x, 2);
    for (let i = 0; i < 26; i++) mix(x, bubbleChirp(cc, cc.u(300, 900), cc.u(0.01, 0.03), cc.u(0.05, 0.2)), Math.floor(cc.r() * (n - sr * 0.2)), 1);
    return normalize(x, 0.6);
  });
R._suburb = (c) =>
  bed(c, 6, (cc, n) => {
    const sr = cc.sr;
    const x = brown(cc, n);
    lp(x, sr, 300);
    const p = pink(cc, n);
    hp(p, sr, 1200);
    lp(p, sr, 5000);
    const w = wander(cc, n, 9000, 0.4);
    for (let i = 0; i < n; i++) p[i] *= 0.2 + 0.4 * w(i);
    mix(x, p, 0, 0.35);
    return normalize(x, 0.5);
  });
R.fire = (c) =>
  bed(c, 4, (cc, n) => {
    const sr = cc.sr;
    const x = brown(cc, n);
    lp(x, sr, 320, 0.7);
    gain(x, 2.2);
    const w = wander(cc, n, 1500, 0.6);
    for (let i = 0; i < n; i++) x[i] *= 0.5 + 0.6 * w(i);
    const hs = pink(cc, n);
    hp(hs, sr, 2500);
    mix(x, hs, 0, 0.12);
    // crackles and pops
    for (let k = 0; k < (n / sr) * 30; k++) {
      const big = cc.r() < 0.12;
      const g = big ? grain(cc, 0.03, cc.u(600, 1500), 1.5, 0.006, 1.6) : grain(cc, 0.008, cc.u(2000, 6000), 1.2, 0.0012, cc.u(0.3, 1));
      mix(x, g, Math.floor(cc.r() * (n - 2000)), big ? 0.8 : 0.5);
    }
    return normalize(x, 0.8);
  });
R._horn_far = (c, v) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(1.4));
  const h = R.horn(c);
  const d = v ? 0.25 : 0.55;
  const seg = h.slice(0, c.n(d));
  env(seg, sr, [[0, 0], [0.02, 1], [d - 0.03, 1], [d, 0]]);
  mix(x, seg, 0, 1);
  if (v) mix(x, seg, c.n(0.33), 1);
  lp(x, sr, 1200);
  return normalize(reverb(x, sr, { size: 0.8, wet: 0.5, dry: 0.6, tail: 1 }), 0.6);
};
R._siren_far = (c) => {
  const sr = c.sr;
  const s = R.siren(c);
  const x = new Float32Array(c.n(4));
  mix(x, s, 0, 1);
  lp(x, sr, 1500);
  env(x, sr, [[0, 0], [1.5, 1], [2.6, 1], [4, 0]]);
  return normalize(reverb(x, sr, { size: 0.85, wet: 0.5, dry: 0.5, tail: 1 }), 0.5);
};
R._radio_tune = (c, v) => {
  const sr = c.sr;
  const n = c.n(0.45);
  const x = white(c, n);
  svf(x, sr, 'bp', (t) => 1200 + 2500 * Math.sin(t * (v ? 30 : 22)), 1.2);
  const wl = osc(c, n, (t) => 900 + 2600 * t, 'sine');
  mix(x, wl, 0, 0.15);
  env(x, sr, [[0, 0], [0.02, 1], [0.35, 0.6], [0.45, 0]]);
  return normalize(x, 0.35);
};

// ---- footsteps ------------------------------------------------------------------------------------

function step(c, v, o) {
  const sr = c.sr;
  const x = new Float32Array(c.n(o.dur || 0.3));
  const hv = 1 + (v - 1.5) * 0.06;
  if (o.heel) mix(x, grain(c, 0.03, o.heel * hv, o.hq || 1.2, o.ht || 0.006, 1), 0, o.ha || 1);
  if (o.thump) mix(x, thump(c, 0.12, o.thump * 1.6, o.thump, 0.02, o.tt || 0.025), 0, o.ta || 0.8);
  if (o.grit) {
    const nGr = o.grit;
    for (let i = 0; i < nGr; i++) mix(x, grain(c, 0.02, c.u(o.gf0 || 1800, o.gf1 || 5000), 2, c.u(0.002, 0.006), 1), c.n(c.u(0, o.gs || 0.08)), c.u(0.1, 0.4) * (o.ga || 1));
  }
  if (o.scuff) {
    const s = pink(c, c.n(o.scuffD || 0.08));
    svf(s, sr, 'bp', o.scuff * hv, 0.8);
    env(s, sr, [[0, 0], [0.01, 1], [o.scuffD || 0.08, 0]]);
    mix(x, s, c.n(o.scuffAt || 0.035), o.sa || 0.4);
  }
  if (o.modes) mix(x, modal(c, x.length, o.modes(c)), 0, o.ma || 0.5);
  if (o.extra) o.extra(c, x);
  return normalize(x, o.peak || 0.7);
}
const FOOT = {
  concrete: (c, v) => step(c, v, { heel: 2600, ht: 0.005, thump: 85, ta: 0.7, scuff: 1600, sa: 0.35, grit: 3, ga: 0.4 }),
  grass: (c, v) => step(c, v, { thump: 70, ta: 0.5, tt: 0.03, grit: 18, gf0: 1500, gf1: 6000, gs: 0.12, ga: 0.6, scuff: 3000, sa: 0.3, scuffD: 0.12, peak: 0.5 }),
  dirt: (c, v) => step(c, v, { heel: 1400, ha: 0.4, thump: 75, ta: 0.7, grit: 14, gf0: 1200, gf1: 4500, gs: 0.07, ga: 0.8, scuff: 1100, sa: 0.3 }),
  sand: (c, v) => step(c, v, { thump: 60, ta: 0.4, tt: 0.03, scuff: 900, sa: 0.9, scuffD: 0.16, scuffAt: 0.005, grit: 8, gf0: 2000, gf1: 6000, ga: 0.2, peak: 0.5 }),
  rock: (c, v) => step(c, v, { heel: 3200, ht: 0.004, ha: 1.2, thump: 95, ta: 0.6, grit: 6, gf0: 2500, gf1: 7000, ga: 0.6, scuff: 2200, sa: 0.3 }),
  snow: (c, v) => step(c, v, { thump: 60, ta: 0.4, grit: 26, gf0: 1500, gf1: 3500, gs: 0.11, ga: 0.7, scuff: 2400, sa: 0.25, peak: 0.55 }),
  mud: (c, v) =>
    step(c, v, { thump: 65, ta: 0.6, tt: 0.04, dur: 0.4, peak: 0.6,
      extra: (cc, x) => {
        const s = pink(cc, cc.n(0.25));
        svf(s, cc.sr, 'bp', (t) => 900 - 2200 * t, 5);
        env(s, cc.sr, [[0, 0], [0.02, 1], [0.25, 0]]);
        mix(x, s, cc.n(0.02), 0.8);
        mix(x, bubbleChirp(cc, 350, 0.02, 0.4), cc.n(0.18), 1);
      } }),
  water: (c, v) =>
    step(c, v, { thump: 70, ta: 0.4, dur: 0.45, peak: 0.6,
      extra: (cc, x) => {
        const s = white(cc, cc.n(0.35));
        svf(s, cc.sr, 'bp', (t) => 2500 - 3000 * t, 0.8);
        env(s, cc.sr, [[0, 0], [0.01, 1], [0.08, 0.4], [0.35, 0]]);
        mix(x, s, 0, 0.9);
        for (let i = 0; i < 3; i++) mix(x, bubbleChirp(cc, cc.u(600, 1300), 0.012, 0.25), cc.n(cc.u(0.03, 0.25)), 1);
      } }),
  wood: (c, v) => step(c, v, { heel: 1800, ha: 0.5, thump: 110, ta: 0.6, modes: (cc) => [[cc.u(180, 240), 1, 0.05], [cc.u(480, 560), 0.6, 0.03], [cc.u(1100, 1300), 0.3, 0.015]], ma: 0.9, scuff: 1400, sa: 0.25 }),
  metal: (c, v) => step(c, v, { heel: 3000, ha: 0.6, thump: 120, ta: 0.4, modes: (cc) => metalModes(cc, cc.u(450, 700), 0.12, 6), ma: 0.35, scuff: 2500, sa: 0.2 }),
};
