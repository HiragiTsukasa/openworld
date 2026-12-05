// MUGEN CITY — radio instrument samples (pure DSP renders, played back pitched by the radio).
//
// INSTRUMENTS[id] = {roots: [midi], dur s, loop: [start, end] s | null, att s, rel s, gain, drum,
//                    render(c, midi) → Float32Array}
// Tonal instruments are rendered at a few root pitches and transposed with playbackRate (≤ ±6
// semitones). Sustained ones (pads, organ, leads, shakuhachi) carry a cross-faded loop region.

import {
  Ctx, hash, white, pink, brown, svf, lp, hp, bp, lp1, dcb, peak, decay, ad, env, fades, gain, drive, crush, mix, normalize,
  osc, partials, modal, fm, pluck, makeLoop, grain, thump, mtof, TAU,
} from './dsp.js';

export const INST_SR = 24000;
const DRUM_SR = 32000;

/** sustained render helper: render `sec + 0.6` s then splice a seamless loop [ls, sec] */
function sustained(c, sec, ls, fn) {
  const xf = 0.25;
  const raw = fn(c.n(sec + xf + 0.05));
  const out = raw.slice(0, c.n(sec));
  // cross-fade the loop end into its start: out[ls .. ls+xf] blends with raw[sec .. sec+xf]
  const L0 = c.n(ls);
  const L1 = c.n(sec);
  const X = c.n(xf);
  for (let i = 0; i < X; i++) {
    const t = i / X;
    out[L0 + i] = out[L0 + i] * Math.sin(t * Math.PI * 0.5) + raw[L1 + i] * Math.cos(t * Math.PI * 0.5);
  }
  // remove DC from the sustained (looped) part, e.g. narrow pulse waves
  let m = 0;
  for (let i = L0; i < out.length; i++) m += out[i];
  m /= Math.max(1, out.length - L0);
  if (Math.abs(m) > 1e-4) for (let i = 0; i < out.length; i++) out[i] -= m;
  return out;
}

const I = {};

// ---- keys ----------------------------------------------------------------------------------------

I.epiano = {
  roots: [48, 60, 72], dur: 2.6, att: 0.002, rel: 0.25, gain: 0.55,
  render(c, m) {
    const f = mtof(m);
    const n = c.n(2.6);
    const sr = c.sr;
    // tine: 1:1 FM body + 1:14 metallic attack
    const body = fm(c, n, f, 1, 1, (t) => 1.6 * Math.exp(-t * 2.2) + 0.25, 0);
    ad(body, sr, 0.002, 1.1 - (m - 48) * 0.012);
    const tine = fm(c, n, f, 1, 14, (t) => 1.2 * Math.exp(-t * 30), 0);
    ad(tine, sr, 0.001, 0.08);
    mix(body, tine, 0, 0.35);
    // tremolo-ish warmth
    for (let i = 0; i < n; i++) body[i] *= 1 + 0.06 * Math.sin((i / sr) * TAU * 4.5);
    drive(body, 1.3);
    return normalize(body, 0.8);
  },
};
I.piano = {
  roots: [36, 48, 60, 72, 84], dur: 3.2, att: 0.001, rel: 0.3, gain: 0.6,
  render(c, m) {
    const f = mtof(m);
    const n = c.n(3.2);
    const sr = c.sr;
    const B = 0.00025 * Math.pow(2, (m - 60) / 24);
    const modes = [];
    const tau0 = 2.4 * Math.pow(0.6, (m - 48) / 12);
    for (let k = 1; k <= 16; k++) {
      const fk = f * k * Math.sqrt(1 + B * k * k);
      if (fk > sr * 0.45) break;
      const a = (1 / Math.pow(k, 1.1)) * (k === 1 ? 1 : 0.8) * (1 - 0.6 * Math.abs(Math.sin((k * Math.PI) / 7.5)));
      // two strings, slightly detuned → beating
      modes.push([fk * 0.9993, a * 0.5, tau0 / (1 + k * 0.35)]);
      modes.push([fk * 1.0008, a * 0.5, (tau0 * 0.8) / (1 + k * 0.4)]);
    }
    const x = modal(c, n, modes);
    // hammer noise
    const hm = grain(c, 0.03, f * 4 < 6000 ? f * 4 : 6000, 0.8, 0.006, 0.15);
    mix(x, hm, 0, 1);
    ad(x, sr, 0.001, 50);
    return normalize(x, 0.8);
  },
};
I.organ = {
  roots: [48, 60, 72], dur: 2.0, loop: [0.6, 2.0], att: 0.008, rel: 0.08, gain: 0.32,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    return normalize(
      sustained(c, 2.0, 0.6, (n) => {
        const x = partials(c, n, f, [
          [0.5, 0.7, 0],
          [1, 1, 0],
          [1.5, 0.5, 0],
          [2, 0.6, 0],
          [3, 0.25, 0],
          [4, 0.3, 0],
          [6, 0.1, 0],
        ]);
        // percussion (2nd harmonic click decaying) + leslie (AM + slight vibrato feel)
        const perc = partials(c, n, f, [[3, 0.6, 0.18]]);
        mix(x, perc, 0, 1);
        for (let i = 0; i < n; i++) x[i] *= 1 + 0.12 * Math.sin((i / sr) * TAU * 6.1);
        drive(x, 1.5);
        return x;
      }),
      0.8,
    );
  },
};
I.bell = {
  roots: [72, 84], dur: 2.6, att: 0.001, rel: 0.4, gain: 0.3,
  render(c, m) {
    const f = mtof(m);
    const n = c.n(2.6);
    const x = fm(c, n, f, 1, 3.5, (t) => 3 * Math.exp(-t * 3) + 0.4, 0);
    ad(x, c.sr, 0.001, 0.9);
    mix(x, modal(c, n, [[f * 2.0, 0.2, 0.6], [f * 4.2, 0.1, 0.3]]), 0, 1);
    return normalize(x, 0.8);
  },
};
I.vibes = {
  roots: [60, 72], dur: 2.4, att: 0.001, rel: 0.3, gain: 0.38,
  render(c, m) {
    const f = mtof(m);
    const n = c.n(2.4);
    const sr = c.sr;
    const x = modal(c, n, [[f, 1, 1.0], [f * 4, 0.25, 0.25], [f * 10, 0.05, 0.05]]);
    for (let i = 0; i < n; i++) x[i] *= 1 + 0.25 * Math.sin((i / sr) * TAU * 5);
    mix(x, grain(c, 0.01, 3000, 1, 0.002, 0.1), 0, 1);
    return normalize(x, 0.8);
  },
};
I.marimba = {
  roots: [60, 72], dur: 1.2, att: 0.001, rel: 0.1, gain: 0.45,
  render(c, m) {
    const f = mtof(m);
    const x = modal(c, c.n(1.2), [[f, 1, 0.35], [f * 3.93, 0.35, 0.08], [f * 9.2, 0.08, 0.02]]);
    return normalize(x, 0.8);
  },
};

// ---- synths ---------------------------------------------------------------------------------------

I.pad = {
  roots: [48, 60, 72], dur: 3.0, loop: [0.8, 3.0], att: 0.35, rel: 0.9, gain: 0.16,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    return normalize(
      sustained(c, 3.0, 0.8, (n) => {
        const x = new Float32Array(n);
        const det = [-0.011, -0.006, -0.002, 0, 0.003, 0.007, 0.012];
        for (const d of det) mix(x, osc(c, n, f * (1 + d), 'saw', { phase: c.r() }), 0, 0.3);
        svf(x, sr, 'lp', (t) => f * 3.2 * (1 + 0.15 * Math.sin(t * 1.3)), 0.8);
        return x;
      }),
      0.8,
    );
  },
};
I.strings = {
  roots: [48, 60, 72], dur: 3.0, loop: [0.8, 3.0], att: 0.5, rel: 1.0, gain: 0.18,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    return normalize(
      sustained(c, 3.0, 0.8, (n) => {
        const x = new Float32Array(n);
        for (const d of [-0.004, 0, 0.005]) {
          const vib = c.u(4.5, 6);
          mix(x, osc(c, n, (t) => f * (1 + d) * (1 + 0.004 * Math.sin(t * TAU * vib)), 'saw', { phase: c.r() }), 0, 0.4);
        }
        lp(x, sr, f * 5 < 5000 ? f * 5 : 5000, 0.6);
        peak(x, sr, 1200, 1, 3);
        return x;
      }),
      0.8,
    );
  },
};
I.choir = {
  roots: [48, 60], dur: 3.0, loop: [0.8, 3.0], att: 0.6, rel: 1.2, gain: 0.2,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    return normalize(
      sustained(c, 3.0, 0.8, (n) => {
        const src = new Float32Array(n);
        for (const d of [-0.006, 0, 0.007]) mix(src, osc(c, n, (t) => f * (1 + d) * (1 + 0.005 * Math.sin(t * TAU * 5.2)), 'saw', { phase: c.r() }), 0, 0.4);
        const y = new Float32Array(n);
        for (const [ff, q, g] of [[750, 6, 1], [1150, 8, 0.6], [2700, 10, 0.25]]) {
          const z = Float32Array.from(src);
          svf(z, sr, 'bp', ff, q);
          mix(y, z, 0, g);
        }
        return y;
      }),
      0.8,
    );
  },
};
I.lead = {
  roots: [60, 72, 84], dur: 2.0, loop: [0.5, 2.0], att: 0.01, rel: 0.18, gain: 0.22,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    return normalize(
      sustained(c, 2.0, 0.5, (n) => {
        const x = osc(c, n, (t) => f * (1 + 0.006 * Math.sin(t * TAU * 5.5) * Math.min(1, t * 2)), 'saw');
        mix(x, osc(c, n, (t) => f * 1.006 * (1 + 0.006 * Math.sin(t * TAU * 5.5) * Math.min(1, t * 2)), 'saw'), 0, 0.8);
        svf(x, sr, 'lp', (t) => f * (3 + 4 * Math.exp(-t * 6)), 1.4);
        drive(x, 1.4);
        return x;
      }),
      0.8,
    );
  },
};
I.lead_sq = {
  roots: [60, 72, 84], dur: 1.2, loop: [0.2, 1.2], att: 0.002, rel: 0.05, gain: 0.16,
  render(c, m) {
    const f = mtof(m);
    return normalize(
      sustained(c, 1.2, 0.2, (n) => {
        const x = osc(c, n, (t) => f * (1 + (t > 0.25 ? 0.008 * Math.sin(t * TAU * 6) : 0)), 'pulse', { width: 0.25 });
        crush(x, 6, 1);
        return x;
      }),
      0.8,
    );
  },
};
I.tri = {
  roots: [36, 48], dur: 1.0, loop: [0.1, 1.0], att: 0.002, rel: 0.03, gain: 0.5,
  render(c, m) {
    const f = mtof(m);
    return normalize(
      sustained(c, 1.0, 0.1, (n) => {
        const x = osc(c, n, f, 'tri');
        crush(x, 5, 1);
        return x;
      }),
      0.8,
    );
  },
};
I.brass = {
  roots: [48, 60, 72], dur: 1.2, att: 0.005, rel: 0.12, gain: 0.26,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const n = c.n(1.2);
    const x = osc(c, n, f, 'saw');
    mix(x, osc(c, n, f * 1.005, 'saw'), 0, 0.9);
    mix(x, osc(c, n, f * 0.497, 'saw'), 0, 0.3);
    svf(x, sr, 'lp', (t) => f * (1.5 + 7 * Math.min(1, t / 0.03) * Math.exp(-t * 3)), 1.2);
    env(x, sr, [[0, 0], [0.02, 1], [0.25, 0.75], [1.2, 0.5]]);
    drive(x, 1.6);
    return normalize(x, 0.8);
  },
};
I.pluck = {
  roots: [48, 60, 72, 84], dur: 1.4, att: 0.001, rel: 0.1, gain: 0.3,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const n = c.n(1.4);
    const x = osc(c, n, f, 'saw');
    mix(x, osc(c, n, f * 1.008, 'pulse', { width: 0.3 }), 0, 0.6);
    svf(x, sr, 'lp', (t) => f * (1.2 + 10 * Math.exp(-t * 14)), 2);
    ad(x, sr, 0.001, 0.35);
    return normalize(x, 0.8);
  },
};

// ---- strings (plucked) -------------------------------------------------------------------------------

I.guitar = {
  roots: [40, 52, 64, 76], dur: 2.2, att: 0.001, rel: 0.08, gain: 0.38,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const x = pluck(c, c.n(2.2), f, { decay: 0.997, bright: 0.75, pick: 0.18, damp: 0.42 });
    peak(x, sr, 2400, 1, 4);
    peak(x, sr, 200, 1, 2);
    dcb(x, sr, 50);
    return normalize(x, 0.8);
  },
};
I.nylon = {
  roots: [40, 52, 64, 76], dur: 2.2, att: 0.002, rel: 0.1, gain: 0.4,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const x = pluck(c, c.n(2.2), f, { decay: 0.995, bright: 0.45, pick: 0.13, damp: 0.5 });
    peak(x, sr, 180, 1.2, 4);
    lp(x, sr, 4500, 0.6);
    dcb(x, sr, 50);
    return normalize(x, 0.8);
  },
};
I.power = {
  roots: [40, 45, 50], dur: 1.8, att: 0.001, rel: 0.06, gain: 0.3,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const n = c.n(1.8);
    const x = pluck(c, n, f, { decay: 0.998, bright: 0.9, pick: 0.15, damp: 0.35 });
    mix(x, pluck(c, n, f * 1.4983, { decay: 0.998, bright: 0.9, pick: 0.17, damp: 0.35 }), 0, 0.9);
    mix(x, pluck(c, n, f * 2, { decay: 0.998, bright: 0.9, pick: 0.2, damp: 0.35 }), 0, 0.6);
    drive(normalize(x, 1), 9);
    // cabinet
    lp(x, sr, 3600, 0.9);
    peak(x, sr, 1600, 1, 4);
    hp(x, sr, 90);
    return normalize(x, 0.8);
  },
};
I.lead_gtr = {
  roots: [64, 76], dur: 2.0, loop: [0.6, 2.0], att: 0.003, rel: 0.12, gain: 0.2,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    return normalize(
      sustained(c, 2.0, 0.6, (n) => {
        const x = osc(c, n, (t) => f * (1 + 0.012 * Math.sin(t * TAU * 5.5) * Math.min(1, Math.max(0, t - 0.3) * 2)), 'saw');
        mix(x, osc(c, n, (t) => f * 2.003, 'sine'), 0, 0.3);
        drive(normalize(x, 1), 7);
        lp(x, sr, 3400, 1);
        peak(x, sr, 1300, 1, 5);
        return x;
      }),
      0.8,
    );
  },
};
I.bass = {
  roots: [28, 40], dur: 2.0, att: 0.002, rel: 0.08, gain: 0.7,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const x = pluck(c, c.n(2.0), f, { decay: 0.9985, bright: 0.5, pick: 0.25, damp: 0.5 });
    lp(x, sr, 1600, 0.7);
    mix(x, osc(c, x.length, f, 'sine'), 0, 0.25);
    ad(x, sr, 0.002, 1.4);
    dcb(x, sr, 25);
    drive(x, 1.4);
    return normalize(x, 0.8);
  },
};
I.bass_synth = {
  roots: [28, 40], dur: 1.2, att: 0.002, rel: 0.05, gain: 0.55,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const n = c.n(1.2);
    const x = osc(c, n, f, 'saw');
    mix(x, osc(c, n, f * 0.5, 'pulse', { width: 0.5 }), 0, 0.6);
    svf(x, sr, 'lp', (t) => f * (2 + 12 * Math.exp(-t * 9)), 2.5);
    env(x, sr, [[0, 0], [0.004, 1], [0.4, 0.8], [1.2, 0.6]]);
    drive(x, 1.8);
    return normalize(x, 0.8);
  },
};
I.bass808 = {
  roots: [36], dur: 1.8, att: 0.001, rel: 0.08, gain: 0.7,
  render(c, m) {
    const f = mtof(m);
    const x = osc(c, c.n(1.8), (t) => f * (1 + 0.8 * Math.exp(-t * 30)), 'sine');
    ad(x, c.sr, 0.002, 0.9);
    drive(x, 2.2);
    return normalize(x, 0.85);
  },
};

// ---- Japanese ------------------------------------------------------------------------------------------

I.shamisen = {
  roots: [52, 64, 76], dur: 1.6, att: 0.001, rel: 0.06, gain: 0.4,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const x = pluck(c, c.n(1.6), f, { decay: 0.994, bright: 1, pick: 0.08, damp: 0.3, buzz: 0.35 });
    // bachi slap on the skin
    mix(x, grain(c, 0.03, 900, 0.8, 0.005, 0.6), 0, 1);
    peak(x, sr, 3000, 1.5, 5);
    peak(x, sr, 300, 1, 3);
    dcb(x, sr, 80);
    return normalize(x, 0.8);
  },
};
I.koto = {
  roots: [55, 67, 79], dur: 2.6, att: 0.001, rel: 0.2, gain: 0.38,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    const x = pluck(c, c.n(2.6), f, { decay: 0.9975, bright: 0.7, pick: 0.22, damp: 0.38, buzz: 0.08 });
    peak(x, sr, 1500, 1, 3);
    dcb(x, sr, 60);
    return normalize(x, 0.8);
  },
};
I.shaku = {
  roots: [62, 74], dur: 2.4, loop: [0.8, 2.4], att: 0.09, rel: 0.25, gain: 0.3,
  render(c, m) {
    const f = mtof(m);
    const sr = c.sr;
    return normalize(
      sustained(c, 2.4, 0.8, (n) => {
        const vib = (t) => 1 + 0.009 * Math.sin(t * TAU * 4.8) * Math.min(1, Math.max(0, t - 0.4) * 1.5);
        const x = partials(c, n, (t) => f * vib(t) * (t < 0.12 ? 0.97 + 0.25 * t : 1), [
          [1, 1, 0],
          [2, 0.18, 0],
          [3, 0.1, 0],
        ]);
        const br = pink(c, n);
        svf(br, sr, 'bp', f * 2, 1.5);
        mix(x, br, 0, 0.6);
        const ch = white(c, n);
        hp(ch, sr, 4000);
        for (let i = 0; i < n; i++) ch[i] *= Math.exp(-(i / sr) * 10) * 0.25;
        mix(x, ch, 0, 1);
        return x;
      }),
      0.8,
    );
  },
};

// ---- drums ------------------------------------------------------------------------------------------

const D = (dur, gain, fn, sr) => ({ drum: 1, roots: [60], dur, att: 0, rel: 0.02, gain, render: fn, sr: sr || INST_SR });

I.kick = D(0.6, 0.9, (c) => {
  const x = thump(c, 0.6, 140, 48, 0.05, 0.22);
  mix(x, grain(c, 0.01, 3500, 0.7, 0.0015, 0.4), 0, 1);
  drive(x, 1.6);
  dcb(x, c.sr, 15);
  return normalize(x, 0.95);
});
I.kick_house = D(0.5, 0.95, (c) => {
  const x = thump(c, 0.5, 190, 50, 0.035, 0.16);
  mix(x, grain(c, 0.006, 5000, 0.7, 0.001, 0.7), 0, 1);
  drive(x, 2.4);
  dcb(x, c.sr, 15);
  return normalize(x, 0.95);
});
I.kick808 = D(1.2, 0.95, (c) => {
  const x = thump(c, 1.2, 120, 44, 0.06, 0.45);
  drive(x, 1.5);
  dcb(x, c.sr, 12);
  return normalize(x, 0.95);
});
I.kick_soft = D(0.4, 0.6, (c) => {
  const x = thump(c, 0.4, 100, 55, 0.04, 0.12);
  lp(x, c.sr, 600);
  return normalize(x, 0.9);
});
I.kick_chip = D(0.25, 0.8, (c) => {
  const x = osc(c, c.n(0.25), (t) => 180 * Math.exp(-t * 18) + 40, 'square');
  ad(x, c.sr, 0.001, 0.06);
  crush(x, 4, 2);
  return normalize(x, 0.9);
});
I.snare = D(0.5, 0.6, (c) => {
  const sr = c.sr;
  const x = modal(c, c.n(0.5), [[185, 1, 0.06], [330, 0.6, 0.04], [450, 0.3, 0.03]]);
  const nz = white(c, c.n(0.5));
  svf(nz, sr, 'bp', 4200, 0.6);
  ad(nz, sr, 0.001, 0.12);
  mix(x, nz, 0, 1.6);
  drive(x, 1.5);
  return normalize(x, 0.9);
});
I.snare808 = D(0.4, 0.55, (c) => {
  const sr = c.sr;
  const x = modal(c, c.n(0.4), [[238, 1, 0.05], [476, 0.4, 0.03]]);
  const nz = white(c, c.n(0.4));
  hp(nz, sr, 1800);
  ad(nz, sr, 0.001, 0.11);
  mix(x, nz, 0, 1.2);
  return normalize(x, 0.9);
});
I.clap = D(0.5, 0.55, (c) => {
  const sr = c.sr;
  const x = new Float32Array(c.n(0.5));
  for (const t of [0, 0.011, 0.022, 0.034]) {
    const g = white(c, c.n(t > 0.03 ? 0.3 : 0.02));
    svf(g, sr, 'bp', 1300, 1.2);
    ad(g, sr, 0.0005, t > 0.03 ? 0.09 : 0.006);
    mix(x, g, c.n(t), 1);
  }
  return normalize(x, 0.9);
});
I.rim = D(0.15, 0.45, (c) => {
  const x = modal(c, c.n(0.15), [[1650, 1, 0.025], [520, 0.6, 0.02]]);
  mix(x, grain(c, 0.01, 3000, 1, 0.001, 0.8), 0, 1);
  return normalize(x, 0.9);
});
I.snare_chip = D(0.2, 0.45, (c) => {
  const x = white(c, c.n(0.2));
  ad(x, c.sr, 0.001, 0.05);
  crush(x, 3, 3);
  return normalize(x, 0.8);
});
I.brush = D(0.35, 0.35, (c) => {
  const sr = c.sr;
  const x = pink(c, c.n(0.35));
  svf(x, sr, 'bp', (t) => 3000 + 2000 * t, 0.7);
  env(x, sr, [[0, 0], [0.04, 1], [0.35, 0]]);
  return normalize(x, 0.8);
});
I.hat = D(0.12, 0.3, (c) => {
  const sr = c.sr;
  const x = white(c, c.n(0.12));
  mix(x, modal(c, x.length, [[3400, 0.3, 0.03], [5300, 0.3, 0.03], [7700, 0.3, 0.02]]), 0, 1);
  hp(x, sr, 7000, 0.7);
  ad(x, sr, 0.0005, 0.025);
  return normalize(x, 0.8);
});
I.hat_open = D(0.6, 0.25, (c) => {
  const sr = c.sr;
  const x = white(c, c.n(0.6));
  mix(x, modal(c, x.length, [[3400, 0.3, 0.2], [5300, 0.3, 0.2], [7700, 0.3, 0.15]]), 0, 1);
  hp(x, sr, 6500, 0.7);
  ad(x, sr, 0.002, 0.18);
  return normalize(x, 0.8);
});
I.hat_chip = D(0.08, 0.25, (c) => {
  const x = white(c, c.n(0.08));
  hp(x, c.sr, 5000);
  ad(x, c.sr, 0.0005, 0.015);
  crush(x, 4, 1);
  return normalize(x, 0.7);
});
I.shaker = D(0.15, 0.2, (c) => {
  const sr = c.sr;
  const x = white(c, c.n(0.15));
  hp(x, sr, 5000);
  env(x, sr, [[0, 0], [0.03, 1], [0.15, 0]]);
  return normalize(x, 0.7);
});
I.ride = D(1.6, 0.18, (c) => {
  const sr = c.sr;
  const x = modal(c, c.n(1.6), [[2900, 0.5, 0.9], [4350, 0.4, 0.7], [5600, 0.3, 0.6], [7900, 0.2, 0.4]]);
  const nz = white(c, x.length);
  hp(nz, sr, 6000);
  ad(nz, sr, 0.001, 0.5);
  mix(x, nz, 0, 0.5);
  mix(x, grain(c, 0.01, 6000, 1, 0.002, 1), 0, 1);
  return normalize(x, 0.8);
});
I.crash = D(2.5, 0.3, (c) => {
  const sr = c.sr;
  const x = white(c, c.n(2.5));
  mix(x, modal(c, x.length, [[3100, 0.3, 1.2], [4700, 0.3, 1], [6300, 0.2, 0.9]]), 0, 1);
  hp(x, sr, 3500, 0.7);
  ad(x, sr, 0.002, 0.8);
  return normalize(x, 0.8);
});
I.tom = D(0.6, 0.6, (c) => {
  const x = thump(c, 0.6, 210, 120, 0.06, 0.18);
  mix(x, grain(c, 0.02, 1200, 0.8, 0.005, 0.5), 0, 1);
  return normalize(x, 0.9);
});
I.taiko = D(1.4, 0.95, (c) => {
  const sr = c.sr;
  const x = thump(c, 1.4, 110, 62, 0.05, 0.45);
  mix(x, modal(c, x.length, [[98, 0.6, 0.5], [166, 0.4, 0.3], [233, 0.2, 0.2]]), 0, 1);
  const sk = pink(c, c.n(0.1));
  lp(sk, sr, 900);
  ad(sk, sr, 0.001, 0.02);
  mix(x, sk, 0, 1);
  drive(x, 1.6);
  return normalize(x, 0.95);
});
I.tsuzumi = D(0.5, 0.5, (c) => {
  // "pon": pitched drum with a rising pitch
  const x = osc(c, c.n(0.5), (t) => 300 * (1 + 0.35 * Math.min(1, t / 0.06)), 'sine');
  mix(x, osc(c, x.length, (t) => 690 * (1 + 0.3 * Math.min(1, t / 0.05)), 'sine'), 0, 0.3);
  ad(x, c.sr, 0.002, 0.11);
  mix(x, grain(c, 0.01, 2500, 1, 0.0015, 0.5), 0, 1);
  return normalize(x, 0.9);
});
I.hyoshigi = D(0.4, 0.45, (c) => {
  const x = modal(c, c.n(0.4), [[1980, 1, 0.07], [3150, 0.5, 0.04], [5200, 0.3, 0.02]]);
  mix(x, grain(c, 0.008, 4000, 1, 0.001, 1), 0, 1);
  return normalize(x, 0.9);
});
I.kane = D(2.0, 0.25, (c) => {
  const x = modal(c, c.n(2.0), [[1020, 1, 0.9], [2650, 0.6, 0.6], [4100, 0.4, 0.35], [5800, 0.2, 0.2]]);
  return normalize(x, 0.8);
});
I.vinyl = D(4.0, 0.12, (c) => {
  const sr = c.sr;
  const n = c.n(4.4);
  const x = pink(c, n);
  bp(x, sr, 2500, 0.4);
  gain(x, 0.15);
  for (let i = 0; i < 60; i++) mix(x, grain(c, 0.004, c.u(1500, 6000), 1, 0.0006, c.u(0.3, 1)), Math.floor(c.r() * (n - 300)), 1);
  const l = makeLoop(x, sr, 4.0, 0.4);
  return normalize(l, 0.7);
});
I.vinyl.loop = [0, 4.0];
I.riser = D(2.0, 0.22, (c) => {
  const sr = c.sr;
  const x = white(c, c.n(2.0));
  svf(x, sr, 'bp', (t) => 400 + 6000 * t * t, 1.5);
  env(x, sr, [[0, 0], [1.9, 1], [2.0, 0]]);
  return normalize(x, 0.8);
});

export const INSTRUMENTS = I;

/** renderInstrument(id, root) → {x: Float32Array, sr} */
export function renderInstrument(id, root) {
  const d = I[id];
  if (!d) return null;
  const c = new Ctx(d.sr || INST_SR, hash(id + ':' + root, 99));
  const x = d.render(c, root);
  for (let i = 0; i < x.length; i++) if (x[i] !== x[i]) x[i] = 0;
  return { x, sr: c.sr };
}

// bright drums keep their air
for (const id of ['hat', 'hat_open', 'hat_chip', 'shaker', 'ride', 'crash', 'snare', 'snare808', 'clap', 'brush']) I[id].sr = DRUM_SR;
