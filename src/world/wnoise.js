// MUGEN CITY — fast seeded 2D noise for world generation (pure helper, no system).
//
// `createNoise(seed)` returns an object of closures over a seeded permutation table:
//   n.s(x, y)                → simplex noise in [-1, 1]
//   n.sd(x, y, out)          → simplex value + analytic gradient: out = [v, dv/dx, dv/dy]
//   n.fbm(x, y, oct)         → fractal sum (gain 0.5, lacunarity ~2.03, rotated octaves) ≈ [-1, 1]
//   n.ridged(x, y, oct)      → ridged multifractal in [0, 1] (sharp crests, eroded valleys)
//   n.eroded(x, y, oct)      → derivative-damped fbm ("erosion" look: smooth valleys, crisp spurs)
// The permutation lookups are ~3x faster than hash-based noise, which matters for the
// millions of samples of the island height grid. Deterministic for a given seed.

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
// octave rotation (≈ 37°) to hide grid alignment between octaves
const RC = Math.cos(0.6435);
const RS = Math.sin(0.6435);

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * createNoise(seed) → noise object (see file header).
 * @param {number} seed
 */
export function createNoise(seed) {
  const rnd = mulberry((seed >>> 0) ^ 0x9e3779b9);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  // unit gradients at random angles (isotropic)
  const GX = new Float64Array(256);
  const GY = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const a = rnd() * Math.PI * 2;
    GX[i] = Math.cos(a);
    GY[i] = Math.sin(a);
  }

  function s(xin, yin) {
    const t0s = (xin + yin) * F2;
    const i = Math.floor(xin + t0s);
    const j = Math.floor(yin + t0s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    let i1 = 0;
    let j1 = 1;
    if (x0 > y0) {
      i1 = 1;
      j1 = 0;
    }
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let tt = 0.5 - x0 * x0 - y0 * y0;
    if (tt > 0) {
      const g = perm[ii + perm[jj]];
      tt *= tt;
      n += tt * tt * (GX[g] * x0 + GY[g] * y0);
    }
    tt = 0.5 - x1 * x1 - y1 * y1;
    if (tt > 0) {
      const g = perm[ii + i1 + perm[jj + j1]];
      tt *= tt;
      n += tt * tt * (GX[g] * x1 + GY[g] * y1);
    }
    tt = 0.5 - x2 * x2 - y2 * y2;
    if (tt > 0) {
      const g = perm[ii + 1 + perm[jj + 1]];
      tt *= tt;
      n += tt * tt * (GX[g] * x2 + GY[g] * y2);
    }
    return n * 99.2;
  }

  function sd(xin, yin, out) {
    const t0s = (xin + yin) * F2;
    const i = Math.floor(xin + t0s);
    const j = Math.floor(yin + t0s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    let i1 = 0;
    let j1 = 1;
    if (x0 > y0) {
      i1 = 1;
      j1 = 0;
    }
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let dx = 0;
    let dy = 0;
    for (let c = 0; c < 3; c++) {
      let x;
      let y;
      let g;
      if (c === 0) {
        x = x0;
        y = y0;
        g = perm[ii + perm[jj]];
      } else if (c === 1) {
        x = x0 - i1 + G2;
        y = y0 - j1 + G2;
        g = perm[ii + i1 + perm[jj + j1]];
      } else {
        x = x0 - 1 + 2 * G2;
        y = y0 - 1 + 2 * G2;
        g = perm[ii + 1 + perm[jj + 1]];
      }
      const tt = 0.5 - x * x - y * y;
      if (tt <= 0) continue;
      const gd = GX[g] * x + GY[g] * y;
      const t2 = tt * tt;
      const t4 = t2 * t2;
      n += t4 * gd;
      const k = -8 * t2 * tt * gd;
      dx += k * x + t4 * GX[g];
      dy += k * y + t4 * GY[g];
    }
    out[0] = n * 99.2;
    out[1] = dx * 99.2;
    out[2] = dy * 99.2;
    return out;
  }

  function fbm(x, y, oct) {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let o = 0; o < oct; o++) {
      sum += amp * s(x, y);
      norm += amp;
      const nx = (x * RC - y * RS) * 2.03 + 17.1;
      y = (x * RS + y * RC) * 2.03 + 3.7;
      x = nx;
      amp *= 0.5;
    }
    return sum / norm;
  }

  function ridged(x, y, oct) {
    let sum = 0;
    let amp = 0.5;
    let w = 1;
    let norm = 0;
    for (let o = 0; o < oct; o++) {
      let v = 1 - Math.abs(s(x, y));
      v *= v;
      v *= w;
      w = v * 1.6;
      if (w > 1) w = 1;
      sum += v * amp;
      norm += amp;
      const nx = (x * RC - y * RS) * 2.03 + 11.3;
      y = (x * RS + y * RC) * 2.03 + 5.9;
      x = nx;
      amp *= 0.5;
    }
    return sum / norm;
  }

  const tmp = [0, 0, 0];
  function eroded(x, y, oct) {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let gx = 0;
    let gy = 0;
    let f = 1;
    for (let o = 0; o < oct; o++) {
      sd(x, y, tmp);
      gx += tmp[1] * f;
      gy += tmp[2] * f;
      sum += (amp * tmp[0]) / (1 + 0.6 * (gx * gx + gy * gy));
      norm += amp;
      const nx = (x * RC - y * RS) * 2.03 + 7.7;
      y = (x * RS + y * RC) * 2.03 + 13.1;
      x = nx;
      f *= 2.03 * 0.5;
      amp *= 0.5;
    }
    return sum / norm;
  }

  return { s, sd, fbm, ridged, eroded };
}
