// MUGEN CITY — ground texture generators (tex module): roads, pavements, natural ground,
// road-marking atlas, manhole / drain decals. Every generator is a generator function
// `*(key, seed) → raw set` (see textures.js) that yields often so it can be time-sliced.
//
// Metric scale: meta.tile = metres covered by one texture repeat (use it for UV scale).

import { RNG } from '../core/rng.js';
import {
  texSize, makeCanvas, css, lut, fbm, worley, blur, warp, white, sstep, overlay, readRGB, crack, wrapDraw,
  surfaceOut, Slicer, normalCanvas, flush, ormCanvas, imgCanvas, FONT_SANS, fillTextFit, rrect, cavity, alphaData,
} from './tex_core.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function newImg(S) {
  return makeCanvas(1, 1).getContext('2d').createImageData(S, S);
}

// ------------------------------------------------------------------------------------------------
// Asphalt (fine aggregate, repair patches, cracks, tar snakes, oil stains)
// ------------------------------------------------------------------------------------------------

function* asphalt(key, seed) {
  const worn = key === 'asphalt_worn';
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const macro = yield* fbm(S, { period: 3, octaves: 5, gain: 0.55, seed: seed + 1 });
  const mid = yield* fbm(S, { period: 24, octaves: 3, seed: seed + 2 });
  const A = yield* worley(S, { period: Math.round(S / 3.4), seed: seed + 3, jitter: 1 });
  const B = yield* worley(S, { period: Math.round(S / 9), seed: seed + 4, jitter: 1 });

  // overlay: R = cracks, G = repair patches, B = oil / tyre grime
  const o = overlay(S);
  o.globalCompositeOperation = 'lighter';
  const patches = worn ? 3 : 1;
  for (let p = 0; p < patches; p++) {
    const w = rng.range(0.18, 0.45) * S;
    const h = rng.range(0.12, 0.3) * S;
    const x = rng.next() * S;
    const y = rng.next() * S;
    const jit = [];
    for (let q = 0; q < 8; q++) jit.push(rng.gauss(0, 0.03) * S);
    const gval = worn ? 150 + rng.int(80) : 210;
    wrapDraw(S, x + w / 2, y + h / 2, Math.max(w, h), (cx, cy) => {
      o.fillStyle = 'rgb(0,' + gval + ',0)';
      o.beginPath();
      o.moveTo(cx - w / 2 + jit[0], cy - h / 2 + jit[1]);
      o.lineTo(cx + w / 2 + jit[2], cy - h / 2 + jit[3]);
      o.lineTo(cx + w / 2 + jit[4], cy + h / 2 + jit[5]);
      o.lineTo(cx - w / 2 + jit[6], cy + h / 2 + jit[7]);
      o.closePath();
      o.fill();
    });
  }
  o.strokeStyle = 'rgb(255,0,0)';
  o.lineCap = 'round';
  const cracks = worn ? 9 : 3;
  for (let c = 0; c < cracks; c++) crack(o, rng, rng.next() * S, rng.next() * S, rng.range(60, worn ? 260 : 140), rng.next() * 6.28, rng.range(0.9, 1.6), S, 0.12);
  // sealed cracks (tar snakes): wide glossy dark lines — encoded as R=128
  o.strokeStyle = 'rgb(110,0,0)';
  for (let c = 0; c < (worn ? 3 : 1); c++) crack(o, rng, rng.next() * S, rng.next() * S, rng.range(150, 320), rng.next() * 6.28, rng.range(5, 8), S, 0);
  for (let k = 0; k < (worn ? 7 : 4); k++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const r = rng.range(8, 34);
    wrapDraw(S, x, y, r * 1.6, (cx, cy) => {
      const g = o.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, 'rgba(0,0,255,0.9)');
      g.addColorStop(0.6, 'rgba(0,0,255,0.45)');
      g.addColorStop(1, 'rgba(0,0,255,0)');
      o.fillStyle = g;
      o.beginPath();
      o.ellipse(cx, cy, r * 1.5, r, rng.next() * 3, 0, Math.PI * 2);
      o.fill();
    });
  }
  yield;
  const ov = readRGB(o);

  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  const bin0 = worn ? [72, 72, 72] : [40, 41, 43];
  const bin1 = worn ? [98, 97, 94] : [62, 62, 63];
  const lightT = worn ? 0.34 : 0.62;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const m = macro[i];
      const t = clamp01((m - 0.3) * 1.6 + (mid[i] - 0.5) * 0.5);
      let r = bin0[0] + (bin1[0] - bin0[0]) * t;
      let g = bin0[1] + (bin1[1] - bin0[1]) * t;
      let b = bin0[2] + (bin1[2] - bin0[2]) * t;
      // aggregate
      const st = sstep(0.66, 0.3, A.f1[i]);
      const lit = A.id[i] > lightT ? (A.id[i] - lightT) / (1 - lightT) : 0;
      const bigSt = B.id[i] > (worn ? 0.72 : 0.9) ? sstep(0.6, 0.35, B.f1[i]) : 0;
      const stone = Math.max(st * (0.25 + 0.75 * lit), bigSt);
      const sv = (worn ? 86 : 70) + white(i, seed) * 42 + lit * 24;
      const patch = ov[j + 1] / 255;
      const pk = patch > 0.05 ? (worn ? 0.55 : 0.25) : 1;
      r += (sv * 1.02 - r) * stone * 0.6 * pk;
      g += (sv - g) * stone * 0.6 * pk;
      b += (sv * 0.96 - b) * stone * 0.6 * pk;
      const n = (white(i, seed + 9) - 0.5) * 14;
      r += n;
      g += n;
      b += n;
      if (patch > 0.05) {
        const pd = worn ? 0.9 : 0.93;
        r *= pd;
        g *= pd;
        b *= pd;
      }
      // patch seam: where the patch value changes (edge) → dark sealant
      const pe = patch > 0.05 ? Math.abs(patch - (ov[((y * S + ((x + 2) % S)) * 4) + 1] / 255)) + Math.abs(patch - (ov[((((y + 2) % S) * S + x) * 4) + 1] / 255)) : 0;
      const seam = pe > 0.3 ? 0.6 : 0;
      const cr = ov[j] / 255;
      const crackV = cr > 0.6 ? cr : 0;
      const tar = cr > 0.3 && cr <= 0.6 ? 1 : 0;
      const oil = ov[j + 2] / 255;
      const dk = 1 - Math.max(crackV * 0.75, seam * 0.5, tar * 0.55) - oil * 0.45;
      r *= dk;
      g *= dk;
      b *= dk * (1 + oil * 0.04);
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = 255;
      H[i] = 0.5 + stone * 0.22 + (mid[i] - 0.5) * 0.08 + (macro[i] - 0.5) * 0.05 - crackV * 0.4 + tar * 0.05 + (white(i, seed + 3) - 0.5) * 0.05;
      R[i] = clamp01(0.92 - stone * lit * 0.16 - oil * 0.5 - tar * 0.5 - (patch > 0.05 ? 0.06 : 0) + (white(i, seed + 5) - 0.5) * 0.06);
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 3.2, rough: R, aoK: 2.2, aoRadius: 2, ormSize: S / 2, meta: { tile: 3, kind: 'ground' } });
}

// ------------------------------------------------------------------------------------------------
// Concrete (slab with saw-cut joints, trowel swirls, pores, stains) + crosswalk + roof_flat
// ------------------------------------------------------------------------------------------------

function* concrete(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const wall = key === 'concrete_wall';
  const macro = yield* fbm(S, { period: 3, octaves: 5, gain: 0.6, seed: seed + 1 });
  const fine = yield* fbm(S, { period: 48, octaves: 3, gain: 0.55, seed: seed + 2 });
  const swirl = yield* fbm(S, { period: 10, periodY: wall ? 2 : 10, octaves: 3, mode: 'ridged', seed: seed + 3 });
  const pores = yield* worley(S, { period: Math.round(S / 7), seed: seed + 4 });
  const o = overlay(S);
  o.globalCompositeOperation = 'lighter';
  // joints: R channel (tile border; walls: formwork panel grid 2 × 4 per tile)
  o.fillStyle = 'rgb(255,0,0)';
  if (wall) {
    for (let k = 0; k <= 2; k++) o.fillRect(k * (S / 2) - 1, 0, 2, S);
    for (let k = 0; k <= 4; k++) o.fillRect(0, k * (S / 4) - 1, S, 2);
    // tie holes: B channel
    for (let px = 0; px < 2; px++) {
      for (let py = 0; py < 4; py++) {
        for (let ix = 0; ix < 2; ix++) {
          for (let iy = 0; iy < 2; iy++) {
            const cx = px * (S / 2) + (ix + 0.5) * (S / 4) ;
            const cy = py * (S / 4) + (iy + 0.5) * (S / 8);
            const g = o.createRadialGradient(cx, cy, 0, cx, cy, S / 64);
            g.addColorStop(0, 'rgba(0,0,255,1)');
            g.addColorStop(0.55, 'rgba(0,0,255,0.9)');
            g.addColorStop(1, 'rgba(0,0,255,0)');
            o.fillStyle = g;
            o.fillRect(cx - S / 32, cy - S / 32, S / 16, S / 16);
          }
        }
      }
    }
  } else {
    o.fillRect(0, 0, S, 2);
    o.fillRect(0, 0, 2, S);
    o.strokeStyle = 'rgb(200,0,0)';
    o.lineCap = 'round';
    for (let c = 0; c < 2; c++) crack(o, rng, rng.next() * S, rng.next() * S, rng.range(50, 140), rng.next() * 6.28, 1, S, 0.1);
  }
  // stains (G): water marks / rust drips (walls: vertical streaks)
  for (let k = 0; k < 6; k++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const r = rng.range(20, 70);
    wrapDraw(S, x, y, r * (wall ? 3 : 1), (cx, cy) => {
      const g = o.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, 'rgba(0,120,0,0.6)');
      g.addColorStop(1, 'rgba(0,120,0,0)');
      o.fillStyle = g;
      o.beginPath();
      o.ellipse(cx, cy, wall ? r * 0.35 : r, wall ? r * 2.6 : r * 0.8, 0, 0, Math.PI * 2);
      o.fill();
    });
  }
  yield;
  const ov = readRGB(o);
  const streak = wall ? yield* fbm(S, { period: 40, periodY: 2, octaves: 3, seed: seed + 6 }) : null;
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const tone = key === 'roof_flat' ? [112, 112, 110] : wall ? [150, 148, 142] : [156, 153, 146];
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const m = (macro[i] - 0.5) * 0.28 + (fine[i] - 0.5) * 0.12 + (swirl[i] - 0.5) * 0.05;
    const pore = pores.f1[i] < 0.12 && pores.id[i] > 0.55 ? 1 : 0;
    const joint = ov[j] / 255;
    const stain = ov[j + 1] / 255 + (streak ? sstep(0.55, 0.8, streak[i]) * 0.5 : 0);
    const tie = ov[j + 2] / 255;
    let k = 1 + m - stain * 0.22 - pore * 0.25 - joint * 0.45 - tie * 0.5 + (white(i, seed) - 0.5) * 0.05;
    d[j] = tone[0] * k * (1 + stain * 0.03);
    d[j + 1] = tone[1] * k;
    d[j + 2] = tone[2] * k * (1 - stain * 0.04);
    d[j + 3] = 255;
    H[i] = 0.5 + (fine[i] - 0.5) * 0.08 + (swirl[i] - 0.5) * 0.04 - pore * 0.25 - joint * 0.45 - tie * 0.6;
    R[i] = clamp01(0.86 + (fine[i] - 0.5) * 0.12 - stain * 0.08 - swirl[i] * 0.05);
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 2.2, rough: R, aoK: 2, aoRadius: 2, ormSize: S / 2, meta: { tile: wall ? 3.6 : 4, kind: wall ? 'wall' : 'ground' } });
}

function* crosswalk(key, seed) {
  // asphalt with zebra stripes across U (stripes run along V); one tile = 0.9 m stripe period
  const base = yield* asphalt('asphalt', seed);
  const S = base.map.width;
  const ctx = base.map.getContext('2d');
  const rng = new RNG(seed + 11);
  const wear = yield* fbm(S, { period: 24, octaves: 4, gain: 0.6, seed: seed + 3 });
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = x / S;
      const paint = u > 0.25 && u < 0.75 ? 1 : 0;
      if (!paint) continue;
      const w = wear[i] + (white(i, seed) - 0.5) * 0.3;
      const a = (0.35 + 0.6 * sstep(0.2, 0.36, w)) * 0.95;
      const j = i * 4;
      d[j] += (226 - d[j]) * a;
      d[j + 1] += (226 - d[j + 1]) * a;
      d[j + 2] += (220 - d[j + 2]) * a;
    }
  }
  ctx.putImageData(img, 0, 0);
  rng.next();
  base.meta = { tile: 0.9, kind: 'ground', stripes: 'v' };
  return base;
}

// ------------------------------------------------------------------------------------------------
// Pavers (interlocking blocks), tactile blocks, curb
// ------------------------------------------------------------------------------------------------

const PAVER_TONES = [0x9d988f, 0xa39e94, 0x98938a, 0xa8a297, 0x9a9389, 0xa29a8e];

function* pavers(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const p = new (class {
    constructor() {
      this.c = makeCanvas(S);
      this.h = makeCanvas(S);
      this.x = this.c.getContext('2d');
      this.y = this.h.getContext('2d');
    }
  })();
  const cx = p.x;
  const hx = p.y;
  cx.fillStyle = '#5d5850';
  cx.fillRect(0, 0, S, S);
  hx.fillStyle = 'rgb(40,40,40)';
  hx.fillRect(0, 0, S, S);
  const tile = 2; // metres per repeat
  const ppm = S / tile;
  const strip = key === 'sidewalk_tactile' ? { x0: Math.round(S / 2 - 0.15 * ppm), x1: Math.round(S / 2 + 0.15 * ppm) } : null;
  // running-bond 20 × 10 cm blocks (long side along V), 4 mm joints
  const bw = Math.round(0.1 * ppm);
  const bh = Math.round(0.2 * ppm);
  const cols = Math.round(S / bw);
  const rows = Math.round(S / bh);
  const jw = Math.max(1, Math.round(0.004 * ppm));
  const bev = Math.max(1, Math.round(0.008 * ppm));
  const S2 = new Slicer();
  for (let c = 0; c < cols; c++) {
    const off = c % 2 ? bh / 2 : 0;
    for (let r = -1; r < rows; r++) {
      const x = c * bw;
      const y = r * bh + off;
      if (strip && x + bw > strip.x0 && x < strip.x1) continue;
      const tone = PAVER_TONES[rng.int(PAVER_TONES.length)];
      const k = 0.95 + rng.next() * 0.08;
      cx.fillStyle = css(tone);
      cx.globalAlpha = 1;
      cx.fillRect(x + jw / 2, y + jw / 2, bw - jw, bh - jw);
      cx.globalAlpha = 1 - k + 0.1;
      cx.fillStyle = k > 1 ? '#fff' : '#000';
      cx.fillRect(x + jw / 2, y + jw / 2, bw - jw, bh - jw);
      cx.globalAlpha = 1;
      // bevelled top in height
      for (let b = 0; b < bev; b++) {
        const v = Math.round(120 + (110 * (b + 1)) / bev);
        hx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
        hx.fillRect(x + jw / 2 + b, y + jw / 2 + b, bw - jw - 2 * b, bh - jw - 2 * b);
      }
    }
    if (S2.due()) yield;
  }
  if (strip) yield* tactileInto(cx, hx, strip.x0, strip.x1, S, ppm, 'lines', rng);
  yield;
  const col = cx.getImageData(0, 0, S, S);
  const hd = readRGB(hx);
  const grime = yield* fbm(S, { period: 4, octaves: 5, seed: seed + 1 });
  const speck = yield* fbm(S, { period: 96, octaves: 2, seed: seed + 2 });
  const moss = yield* fbm(S, { period: 6, octaves: 4, seed: seed + 3 });
  const d = col.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const h = hd[j] / 255;
    const joint = h < 0.3 ? 1 : 0;
    const g = (grime[i] - 0.5) * 0.35;
    const sp = (speck[i] - 0.5) * 0.18 + (white(i, seed) - 0.5) * 0.08;
    let k = 1 + g * 0.6 + sp;
    const edge = 1 - sstep(0.45, 0.9, h);
    k -= edge * 0.12;
    const mz = joint ? sstep(0.55, 0.75, moss[i]) : 0;
    d[j] = d[j] * k * (1 - mz * 0.4);
    d[j + 1] = d[j + 1] * k * (1 - mz * 0.15);
    d[j + 2] = d[j + 2] * k * (1 - mz * 0.5);
    H[i] = h * 0.55 + (speck[i] - 0.5) * 0.05 + (white(i, seed + 1) - 0.5) * 0.03;
    R[i] = clamp01(0.84 + sp * 0.4 + joint * 0.1 - (g > 0 ? 0 : g * 0.1));
  }
  return yield* surfaceOut({ size: S, img: col, H, normal: 3.5, rough: R, aoK: 2.5, aoRadius: 3, ormSize: S / 2, meta: { tile, kind: 'ground', strip: strip ? { u0: strip.x0 / S, u1: strip.x1 / S } : null } });
}

/** yellow tactile blocks (30 cm) in a vertical strip x0..x1 of a pair of canvases */
function* tactileInto(cx, hx, x0, x1, S, ppm, kind, rng) {
  const bs = x1 - x0;
  const n = Math.round(S / bs);
  const bsy = S / n;
  for (let r = 0; r < n; r++) {
    const y = r * bsy;
    const shade = 0.92 + rng.next() * 0.1;
    cx.fillStyle = 'rgb(' + Math.round(222 * shade) + ',' + Math.round(178 * shade) + ',' + Math.round(38 * shade) + ')';
    cx.fillRect(x0 + 1, y + 1, bs - 2, bsy - 2);
    hx.fillStyle = 'rgb(150,150,150)';
    hx.fillRect(x0 + 1, y + 1, bs - 2, bsy - 2);
    if (kind === 'lines') {
      // 4 raised bars along V
      const bw = bs * 0.12;
      for (let k = 0; k < 4; k++) {
        const bx = x0 + bs * (0.16 + k * 0.226);
        const g = hx.createLinearGradient(bx, 0, bx + bw, 0);
        g.addColorStop(0, 'rgb(150,150,150)');
        g.addColorStop(0.35, 'rgb(235,235,235)');
        g.addColorStop(0.65, 'rgb(235,235,235)');
        g.addColorStop(1, 'rgb(150,150,150)');
        hx.fillStyle = g;
        rrect(hx, bx, y + bsy * 0.08, bw, bsy * 0.84, bw / 2);
        hx.fill();
        cx.fillStyle = 'rgba(255,230,120,0.35)';
        rrect(cx, bx, y + bsy * 0.08, bw, bsy * 0.84, bw / 2);
        cx.fill();
      }
    } else {
      // 5 × 5 domes
      for (let a = 0; a < 5; a++) {
        for (let b = 0; b < 5; b++) {
          const dx = x0 + bs * (0.14 + a * 0.18);
          const dy = y + bsy * (0.14 + b * 0.18);
          const rr = bs * 0.065;
          const g = hx.createRadialGradient(dx, dy, 0, dx, dy, rr);
          g.addColorStop(0, 'rgb(245,245,245)');
          g.addColorStop(0.7, 'rgb(205,205,205)');
          g.addColorStop(1, 'rgb(150,150,150)');
          hx.fillStyle = g;
          hx.beginPath();
          hx.arc(dx, dy, rr, 0, Math.PI * 2);
          hx.fill();
          cx.fillStyle = 'rgba(255,232,130,0.35)';
          cx.beginPath();
          cx.arc(dx - rr * 0.2, dy - rr * 0.2, rr * 0.6, 0, Math.PI * 2);
          cx.fill();
        }
      }
    }
    yield;
  }
}

function* tactile(key, seed) {
  const S = texSize(256);
  const N = S * S;
  const rng = new RNG(seed);
  const c = makeCanvas(S);
  const h = makeCanvas(S);
  const cx = c.getContext('2d');
  const hx = h.getContext('2d');
  cx.fillStyle = '#3a372f';
  cx.fillRect(0, 0, S, S);
  hx.fillStyle = 'rgb(60,60,60)';
  hx.fillRect(0, 0, S, S);
  // 2 × 2 blocks of 30 cm (tile 0.6 m)
  for (let col = 0; col < 2; col++) {
    const x0 = (col * S) / 2;
    const gen = tactileInto(cx, hx, x0, x0 + S / 2, S, S / 0.6, key === 'tactile_dots' ? 'dots' : 'lines', rng);
    while (!gen.next().done) yield;
  }
  const img = cx.getImageData(0, 0, S, S);
  const hd = readRGB(hx);
  const grime = yield* fbm(S, { period: 3, octaves: 4, seed: seed + 1 });
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const d = img.data;
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const k = 0.9 + (grime[i] - 0.5) * 0.3 + (white(i, seed) - 0.5) * 0.06;
    d[j] *= k;
    d[j + 1] *= k;
    d[j + 2] *= k;
    H[i] = hd[j] / 255;
    R[i] = 0.62 + (grime[i] - 0.5) * 0.2;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 4, rough: R, aoK: 2, aoRadius: 2, ormSize: S / 2, meta: { tile: 0.6, kind: 'ground' } });
}

function* curb(key, seed) {
  const S = texSize(512);
  const N = S * S;
  // U along the curb (2 blocks of 1 m per repeat), V across (top face = upper 40 %, face below)
  const macro = yield* fbm(S, { period: 4, octaves: 5, seed: seed + 1 });
  const grain = yield* worley(S, { period: Math.round(S / 4), seed: seed + 2 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    const v = y / S;
    const top = v < 0.4;
    const edgeHi = sstep(0.36, 0.4, v) * (1 - sstep(0.4, 0.46, v));
    const dirt = sstep(0.7, 1, v);
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const u = (x / S) * 2;
      const fu = u - Math.floor(u);
      const joint = fu < 0.006 || fu > 0.994 ? 1 : 0;
      const sp = grain.id[i] > 0.7 && grain.f1[i] < 0.35 ? (grain.id[i] > 0.88 ? 0.22 : -0.18) : 0;
      let k = 0.95 + (macro[i] - 0.5) * 0.25 + sp * 0.6 + (white(i, seed) - 0.5) * 0.08 + edgeHi * 0.08 - dirt * 0.32 - joint * 0.5;
      if (!top) k -= 0.04;
      d[j] = 168 * k;
      d[j + 1] = 166 * k;
      d[j + 2] = 160 * k * (1 - dirt * 0.08);
      d[j + 3] = 255;
      H[i] = 0.5 + (macro[i] - 0.5) * 0.06 + sp * 0.05 - joint * 0.4 + edgeHi * 0.05;
      R[i] = clamp01(0.8 + (macro[i] - 0.5) * 0.1 - dirt * 0.05);
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 2.4, rough: R, aoK: 1.5, ormSize: S / 2, meta: { tile: 2, kind: 'ground', topV: 0.4 } });
}

// ------------------------------------------------------------------------------------------------
// Grass / dry grass (blade clumps drawn as batched strokes)
// ------------------------------------------------------------------------------------------------

/** stroke batched quadratic blades [x0,y0,cx,cy,x1,y1,...] with wrap copies near the edges */
function* strokeBlades(ctx, P, style, width, S) {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  let n = 0;
  ctx.beginPath();
  for (let q = 0; q < P.length; q += 6) {
    const x0 = P[q];
    const y0 = P[q + 1];
    const near = x0 < 24 || y0 < 24 || x0 > S - 24 || y0 > S - 24;
    for (let ox = near ? -1 : 0; ox <= (near ? 1 : 0); ox++) {
      for (let oy = near ? -1 : 0; oy <= (near ? 1 : 0); oy++) {
        const dx = ox * S;
        const dy = oy * S;
        if (near && (x0 + dx < -24 || y0 + dy < -24 || x0 + dx > S + 24 || y0 + dy > S + 24)) continue;
        ctx.moveTo(x0 + dx, y0 + dy);
        ctx.quadraticCurveTo(P[q + 2] + dx, P[q + 3] + dy, P[q + 4] + dx, P[q + 5] + dy);
      }
    }
    if (++n >= 400) {
      ctx.stroke();
      flush(ctx);
      yield;
      ctx.beginPath();
      n = 0;
    }
  }
  ctx.stroke();
  flush(ctx);
  yield;
}

function* grass(key, seed) {
  const dry = key === 'grass_dry';
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const macro = yield* fbm(S, { period: 3, octaves: 4, seed: seed + 1 });
  const patchy = yield* fbm(S, { period: 6, octaves: 4, seed: seed + 2 });
  // soil base
  const soil = lut(dry ? [[0, 0x4a3d26], [0.5, 0x6b5a39], [1, 0x857254]] : [[0, 0x26301a], [0.5, 0x37421f], [1, 0x4b4a2a]]);
  const img = newImg(S);
  const d = img.data;
  const S0 = new Slicer();
  for (let i = 0; i < N; i++) {
    if ((i & 8191) === 0 && S0.due()) yield;
    const t = clamp01(patchy[i] * 0.8 + white(i, seed) * 0.2);
    const k = (t * 255) | 0;
    d[i * 4] = soil[k * 3];
    d[i * 4 + 1] = soil[k * 3 + 1];
    d[i * 4 + 2] = soil[k * 3 + 2];
    d[i * 4 + 3] = 255;
  }
  const c = imgCanvas(img);
  const cx = c.getContext('2d');
  const hcv = makeCanvas(S);
  const hx = hcv.getContext('2d');
  hx.fillStyle = 'rgb(40,40,40)';
  hx.fillRect(0, 0, S, S);
  cx.lineCap = 'round';
  hx.lineCap = 'round';
  // colour buckets
  const pal = dry
    ? [0x6e5f34, 0x8a7841, 0xa08c4e, 0xb9a560, 0xcbb773, 0x7d7a3c, 0x96904c, 0x5f5a2c]
    : [0x203f17, 0x2b521c, 0x376222, 0x447029, 0x527f30, 0x628c36, 0x76993f, 0x8ea64c];
  const NB = pal.length;
  const layers = 3;
  const blades = Math.round((dry ? 11000 : 18000) * (S / 512) * (S / 512));
  const per = Math.ceil(blades / layers);
  const paths = [];
  for (let L = 0; L < layers; L++) {
    paths.length = 0;
    for (let b = 0; b < NB; b++) paths.push([]);
    const hpaths = [[], [], []];
    let made = 0;
    while (made < per) {
      // clump centre
      const x = rng.next() * S;
      const y = rng.next() * S;
      const m = macro[((y | 0) % S) * S + ((x | 0) % S)];
      const density = dry ? 0.6 + m * 0.6 : 0.8 + m * 0.5;
      const n = Math.round((8 + rng.int(22)) * density);
      const lean = rng.next() * 6.28;
      for (let k = 0; k < n; k++) {
        const a = lean + rng.gauss(0, 0.9);
        const len = (7 + rng.next() * 10) * (S / 512) * (L === 2 ? 1.15 : 1);
        const rx = x + rng.gauss(0, 5) * (S / 512);
        const ry = y + rng.gauss(0, 5) * (S / 512);
        const tx = rx + Math.cos(a) * len;
        const ty = ry + Math.sin(a) * len;
        const bend = rng.gauss(0, 0.18);
        const mx = (rx + tx) / 2 - Math.sin(a) * len * bend;
        const my = (ry + ty) / 2 + Math.cos(a) * len * bend;
        let bi = Math.floor((L / layers) * NB * 0.55 + m * NB * 0.45 + rng.next() * 2.2);
        bi = bi < 0 ? 0 : bi >= NB ? NB - 1 : bi;
        paths[bi].push(rx, ry, mx, my, tx, ty);
        hpaths[L].push(rx, ry, mx, my, tx, ty);
        made++;
      }
    }
    const w = (L === 0 ? 1.35 : L === 1 ? 1.1 : 0.9) * Math.max(0.75, S / 512);
    for (let b = 0; b < NB; b++) {
      if (!paths[b].length) continue;
      yield* strokeBlades(cx, paths[b], css(pal[b]), w, S);
    }
    const hv = 110 + L * 60;
    yield* strokeBlades(hx, hpaths[L], 'rgb(' + hv + ',' + hv + ',' + hv + ')', w, S);
  }
  // tiny flowers / clover specks on fresh grass
  if (!dry) {
    for (let k = 0; k < 60 * (S / 512) * (S / 512); k++) {
      const x = rng.next() * S;
      const y = rng.next() * S;
      cx.fillStyle = rng.chance(0.6) ? 'rgba(240,240,225,0.85)' : 'rgba(236,206,70,0.85)';
      cx.beginPath();
      cx.arc(x, y, 1.1 * (S / 512), 0, 6.283);
      cx.fill();
    }
  }
  const out = cx.getImageData(0, 0, S, S);
  const hd = readRGB(hx);
  const o = out.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const t = (macro[i] - 0.5) * 0.3;
    // macro colour variation: yellowing / darker patches
    o[j] *= 1 + t * (dry ? 0.5 : 0.9);
    o[j + 1] *= 1 + t * 0.5;
    o[j + 2] *= 1 - t * 0.3;
    H[i] = hd[j] / 255;
    R[i] = clamp01((dry ? 0.9 : 0.82) - H[i] * 0.08 + (white(i, seed) - 0.5) * 0.08);
  }
  return yield* surfaceOut({ size: S, img: out, H, normal: 2.2, rough: R, aoK: 1.6, aoRadius: 2, ormSize: S / 2, meta: { tile: 3, kind: 'ground' } });
}

// ------------------------------------------------------------------------------------------------
// Natural ground: dirt, mud, sand, rock, cliff, snow, gravel, farmland, forest floor
// ------------------------------------------------------------------------------------------------

function* dirtLike(key, seed) {
  const mud = key === 'mud';
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const macro = yield* fbm(S, { period: 3, octaves: 5, gain: 0.55, seed: seed + 1 });
  const clod = yield* fbm(S, { period: 20, octaves: 4, mode: 'billow', seed: seed + 2 });
  const W = yield* worley(S, { period: Math.round(S / 10), seed: seed + 3 });
  const ramp = lut(mud ? [[0, 0x1d150e], [0.45, 0x35281b], [0.75, 0x4b3925], [1, 0x5f4b33]] : [[0, 0x3d2c1d], [0.4, 0x5c4630], [0.75, 0x7a6145], [1, 0x917a5c]]);
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const base = clamp01(macro[i] * 0.75 + clod[i] * 0.35 - 0.05);
    const pebble = W.id[i] > (mud ? 0.93 : 0.84) ? sstep(0.36, 0.16, W.f1[i]) : 0;
    let t = clamp01(base + (white(i, seed) - 0.5) * 0.12);
    const k = (t * 255) | 0;
    let r = ramp[k * 3];
    let g = ramp[k * 3 + 1];
    let b = ramp[k * 3 + 2];
    if (pebble > 0) {
      const pv = (mud ? 70 : 92) + white(i >> 3, seed) * 40;
      const pk = pebble * 0.7 * (0.75 + 0.25 * (1 - W.f1[i] * 2.5));
      r += (pv * 1.05 - r) * pk;
      g += (pv * 0.94 - g) * pk;
      b += (pv * 0.8 - b) * pk;
    }
    let wetPool = 0;
    if (mud) {
      wetPool = sstep(0.42, 0.34, macro[i]);
      const dk = 1 - wetPool * 0.35;
      r *= dk;
      g *= dk;
      b *= dk;
    }
    d[j] = r;
    d[j + 1] = g;
    d[j + 2] = b;
    d[j + 3] = 255;
    H[i] = clamp01(0.45 + (clod[i] - 0.5) * (mud ? 0.15 : 0.35) + (macro[i] - 0.5) * 0.2 + pebble * 0.25 - wetPool * 0.1);
    R[i] = mud ? clamp01(0.55 - wetPool * 0.5 + (clod[i] - 0.5) * 0.2) : clamp01(0.93 - pebble * 0.12);
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  if (mud) {
    // flatten heights inside pools
    for (let i = 0; i < N; i++) if (macro[i] < 0.38) H[i] = 0.4;
  }
  rng.next();
  return yield* surfaceOut({ size: S, img, H, normal: mud ? 2 : 3.2, rough: R, aoK: 1.8, aoRadius: 3, ormSize: S / 2, meta: { tile: 3, kind: 'ground' } });
}

function* sand(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const wx = yield* fbm(S, { period: 3, octaves: 3, seed: seed + 1 });
  const macro = yield* fbm(S, { period: 4, octaves: 4, seed: seed + 2 });
  const fine = yield* fbm(S, { period: 128, octaves: 1, seed: seed + 3 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const ripples = 14;
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const ph = ((x + y * 0.35) / S) * ripples * Math.PI * 2 + wx[i] * 9;
      // asymmetric ripple profile (gentle windward, steeper lee side)
      let s = Math.sin(ph);
      s = s > 0 ? s : s * 0.55;
      const amp = 0.35 + macro[i] * 0.65;
      const rip = s * amp;
      const g = white(i, seed);
      const t = 0.5 + rip * 0.08 + (macro[i] - 0.5) * 0.25 + (g - 0.5) * 0.14 + (fine[i] - 0.5) * 0.1;
      let r = 196 + t * 52;
      let gg = 176 + t * 50;
      let b = 132 + t * 46;
      if (g > 0.996) {
        r *= 0.6;
        gg *= 0.6;
        b *= 0.6;
      } else if (g < 0.003) {
        r = 244;
        gg = 238;
        b = 226;
      }
      d[j] = r;
      d[j + 1] = gg;
      d[j + 2] = b;
      d[j + 3] = 255;
      H[i] = 0.5 + rip * 0.25 + (fine[i] - 0.5) * 0.05 + (g - 0.5) * 0.03;
      R[i] = 0.9 + (g - 0.5) * 0.08;
    }
    if (S2.due()) yield;
  }
  // shells / pebbles
  rng.next();
  return yield* surfaceOut({ size: S, img, H, normal: 2.6, rough: R, aoK: 1.2, ormSize: S / 2, meta: { tile: 4, kind: 'ground' } });
}

function* rock(key, seed) {
  const cliff = key === 'cliff';
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const wx = yield* fbm(S, { period: 3, octaves: 4, seed: seed + 6 });
  const wy = yield* fbm(S, { period: 3, octaves: 4, seed: seed + 7 });
  const ridge0 = yield* fbm(S, { period: cliff ? 3 : 4, periodY: cliff ? 10 : 4, octaves: 6, gain: 0.55, mode: 'ridged', seed: seed + 1 });
  const ridge = yield* warp(ridge0, S, wx, wy, S * 0.12);
  const macro = yield* fbm(S, { period: 2, octaves: 5, seed: seed + 2 });
  const grain = yield* fbm(S, { period: 64, octaves: 2, seed: seed + 3 });
  const facet = yield* fbm(S, { period: 12, octaves: 4, gain: 0.6, mode: 'ridged', seed: seed + 8 });
  const lich = yield* fbm(S, { period: 10, octaves: 4, seed: seed + 4 });
  const warpF = cliff ? yield* fbm(S, { period: 3, octaves: 4, seed: seed + 5 }) : null;
  // fractures: meandering cracks (cliff: mostly vertical joints + bedding planes)
  const o = overlay(S);
  o.lineCap = 'round';
  o.lineJoin = 'round';
  o.globalCompositeOperation = 'lighter';
  const nc = cliff ? 8 : 4;
  for (let c = 0; c < nc; c++) {
    const vertical = cliff && c < 6;
    const ang = vertical ? Math.PI / 2 + rng.gauss(0, 0.12) : cliff ? rng.gauss(0, 0.1) : rng.next() * 6.28;
    const x0 = rng.next() * S;
    const y0 = rng.next() * S;
    const len = rng.range(120, cliff ? 360 : 260);
    const w = rng.range(1.6, 3.2);
    const st = rng.getState ? rng.getState() : null;
    o.strokeStyle = 'rgba(0,90,0,1)';
    crack(o, rng, x0, y0, len, ang, w * 4, S, 0.05, 0.16);
    if (st) rng.setState(st);
    o.strokeStyle = 'rgb(255,0,0)';
    crack(o, rng, x0, y0, len, ang, w, S, 0.05, 0.16);
  }
  flush(o);
  yield;
  const cr = readRGB(o);
  const crackF = new Float32Array(N);
  const haloF = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    crackF[i] = cr[i * 4] / 255;
    haloF[i] = Math.min(1, cr[i * 4 + 1] / 90);
  }
  const crackB = yield* blur(haloF, S, 3, 2);
  const bands = [];
  for (let k = 0; k < 24; k++) bands.push([0x6f665c, 0x857a6d, 0x9a8b78, 0x5d5751, 0xa08e76, 0x7b6a58, 0x8f877d][rng.int(7)]);
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const fracture = crackF[i];
      const near = Math.min(1, crackB[i] * 3);
      const h = ridge[i] * 0.42 + macro[i] * 0.3 + facet[i] * 0.28 + (grain[i] - 0.5) * 0.16;
      let r;
      let g;
      let b;
      if (cliff) {
        const sv = (y / S) * 24 + (warpF[i] - 0.5) * 4 + (macro[i] - 0.5) * 1.5;
        const bi = ((Math.floor(sv) % 24) + 24) % 24;
        const c0 = bands[bi];
        const c1 = bands[(bi + 1) % 24];
        const f = sstep(0.7, 1, sv - Math.floor(sv));
        r = ((c0 >> 16) & 255) * (1 - f) + ((c1 >> 16) & 255) * f;
        g = ((c0 >> 8) & 255) * (1 - f) + ((c1 >> 8) & 255) * f;
        b = (c0 & 255) * (1 - f) + (c1 & 255) * f;
        const k = 0.72 + h * 0.5;
        r *= k;
        g *= k;
        b *= k;
      } else {
        const k = 50 + h * 118 + (macro[i] - 0.5) * 26;
        r = k * 1.03;
        g = k;
        b = k * 0.95;
      }
      const n = (white(i, seed) - 0.5) * 14;
      r += n;
      g += n;
      b += n;
      const dk = 1 - fracture * 0.3 - near * 0.14;
      r *= dk;
      g *= dk;
      b *= dk;
      // lichen (yellow-green / orange) away from cracks, on crests
      const L = sstep(0.6, 0.7, lich[i]) * (1 - near) * sstep(0.3, 0.6, ridge[i]);
      if (L > 0) {
        const orange = lich[i] > 0.67 && macro[i] > 0.55;
        r += ((orange ? 176 : 146) - r) * L * 0.5;
        g += ((orange ? 120 : 148) - g) * L * 0.5;
        b += ((orange ? 60 : 96) - b) * L * 0.5;
      }
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = 255;
      H[i] = h - fracture * 0.3 - near * 0.12;
      R[i] = clamp01(0.82 + (white(i, seed + 1) - 0.5) * 0.1 + L * 0.1 - ridge[i] * 0.1);
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: cliff ? 5.5 : 5, rough: R, aoK: 2.5, aoRadius: 4, ormSize: S / 2, meta: { tile: cliff ? 8 : 4, kind: 'ground' } });
}

function* snow(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const dune = yield* fbm(S, { period: 3, octaves: 5, gain: 0.5, seed: seed + 1 });
  const crust = yield* fbm(S, { period: 32, octaves: 3, seed: seed + 2 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  for (let i = 0; i < N; i++) H[i] = dune[i] * 0.8 + crust[i] * 0.2;
  const B = yield* blur(H, S, 6, 1);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const hollow = clamp01((B[i] - H[i]) * 8);
    const w = white(i, seed);
    const sparkle = w > 0.995 ? 1 : 0;
    const t = 0.86 + (H[i] - 0.5) * 0.18 - hollow * 0.12;
    d[j] = Math.min(255, 234 * t + sparkle * 30 - hollow * 18);
    d[j + 1] = Math.min(255, 240 * t + sparkle * 30 - hollow * 8);
    d[j + 2] = Math.min(255, 250 * t + sparkle * 20 + hollow * 6);
    d[j + 3] = 255;
    R[i] = sparkle ? 0.15 : clamp01(0.62 + (crust[i] - 0.5) * 0.3);
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 1.8, rough: R, aoK: 0.8, ormSize: S / 2, meta: { tile: 4, kind: 'ground' } });
}

function* gravel(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const A = yield* worley(S, { period: Math.round(S / 11), seed: seed + 1, jitter: 1 });
  const B = yield* worley(S, { period: Math.round(S / 5), seed: seed + 2, jitter: 1 });
  const macro = yield* fbm(S, { period: 3, octaves: 4, seed: seed + 3 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const tones = [0x8c8a85, 0x9c958b, 0x6f6c68, 0xa9a59c, 0x857a6e, 0x77736c, 0xb4aea3, 0x60605e];
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    // dome per stone: 1 - f1/f2 gives rounded pebbles with crisp gaps
    const da = 1 - A.f1[i] / (A.f2[i] + 1e-4);
    const db = 1 - B.f1[i] / (B.f2[i] + 1e-4);
    const big = sstep(0.05, 0.35, da);
    const small = sstep(0.05, 0.3, db);
    const useBig = da > db * 0.8;
    const id = useBig ? A.id[i] : B.id[i];
    const c = tones[(id * tones.length) | 0];
    const shape = useBig ? big : small * 0.8;
    const k = (0.55 + shape * 0.55) * (0.92 + (macro[i] - 0.5) * 0.3) + (white(i, seed) - 0.5) * 0.1;
    d[j] = ((c >> 16) & 255) * k;
    d[j + 1] = ((c >> 8) & 255) * k;
    d[j + 2] = (c & 255) * k;
    d[j + 3] = 255;
    H[i] = useBig ? Math.sqrt(big) * 0.8 : Math.sqrt(small) * 0.55;
    R[i] = clamp01(0.78 - shape * 0.12 + (white(i, seed + 2) - 0.5) * 0.1);
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 4, rough: R, aoK: 2.6, aoRadius: 3, ormSize: S / 2, meta: { tile: 2, kind: 'ground' } });
}

function* farmland(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const macro = yield* fbm(S, { period: 3, octaves: 5, seed: seed + 1 });
  const clod = yield* fbm(S, { period: 28, octaves: 3, mode: 'billow', seed: seed + 2 });
  const wob = yield* fbm(S, { period: 2, periodY: 6, octaves: 3, seed: seed + 3 });
  const rows = 8;
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const ph = (x / S) * rows + (wob[i] - 0.5) * 0.25;
      const f = ph - Math.floor(ph);
      const ridgeP = Math.sin(f * Math.PI);
      const crest = Math.pow(ridgeP, 0.7);
      const sprout = crest > 0.88 && white(Math.floor(y / 3) * 131 + Math.floor(ph), seed) > 0.35 && white(i, seed + 4) > 0.55 ? 1 : 0;
      const t = 0.35 + crest * 0.35 + (clod[i] - 0.5) * 0.3 + (macro[i] - 0.5) * 0.2;
      let r = 70 + t * 70;
      let g = 52 + t * 52;
      let b = 34 + t * 36;
      if (sprout) {
        r = 74 + white(i, seed + 7) * 30;
        g = 120 + white(i, seed + 8) * 40;
        b = 42;
      }
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = 255;
      H[i] = crest * 0.6 + (clod[i] - 0.5) * 0.18 + sprout * 0.1;
      R[i] = clamp01(0.9 - (1 - crest) * 0.12);
    }
    if (S2.due()) yield;
  }
  rng.next();
  return yield* surfaceOut({ size: S, img, H, normal: 3.5, rough: R, aoK: 2, aoRadius: 4, ormSize: S / 2, meta: { tile: 6, kind: 'ground', rows } });
}

function* forestFloor(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const rng = new RNG(seed);
  const macro = yield* fbm(S, { period: 3, octaves: 5, seed: seed + 1 });
  const moss = yield* fbm(S, { period: 5, octaves: 4, seed: seed + 2 });
  const soil = lut([[0, 0x1f170f], [0.5, 0x33261a], [1, 0x4a3a28]]);
  const img = newImg(S);
  const dd = img.data;
  for (let i = 0; i < N; i++) {
    const k = (clamp01(macro[i] * 0.8 + white(i, seed) * 0.2) * 255) | 0;
    dd[i * 4] = soil[k * 3];
    dd[i * 4 + 1] = soil[k * 3 + 1];
    dd[i * 4 + 2] = soil[k * 3 + 2];
    dd[i * 4 + 3] = 255;
  }
  const c = imgCanvas(img);
  const cx = c.getContext('2d');
  const hc = makeCanvas(S);
  const hx = hc.getContext('2d');
  hx.fillStyle = 'rgb(60,60,60)';
  hx.fillRect(0, 0, S, S);
  const leafCols = [0x6b4423, 0x8a5a2b, 0x9c6b2f, 0x5a3a1e, 0xa8803e, 0x7a4a26, 0x4d3520, 0xb58b47, 0x6f5a2c];
  const k = S / 512;
  const count = Math.round(2600 * k * k);
  for (let n = 0; n < count; n++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const L = (3 + rng.next() * 6) * k;
    const W = L * (0.35 + rng.next() * 0.25);
    const a = rng.next() * 6.28;
    const col = leafCols[rng.int(leafCols.length)];
    const hv = 90 + Math.round((n / count) * 140);
    wrapDraw(S, x, y, L + 2, (px, py) => {
      cx.fillStyle = css(col);
      cx.beginPath();
      cx.ellipse(px, py, L, W, a, 0, 6.283);
      cx.fill();
      cx.strokeStyle = 'rgba(30,20,10,0.35)';
      cx.lineWidth = 0.6;
      cx.beginPath();
      cx.moveTo(px - Math.cos(a) * L, py - Math.sin(a) * L);
      cx.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L);
      cx.stroke();
      hx.fillStyle = 'rgb(' + hv + ',' + hv + ',' + hv + ')';
      hx.beginPath();
      hx.ellipse(px, py, L, W, a, 0, 6.283);
      hx.fill();
    });
    if ((n & 127) === 0) {
      flush(cx);
      flush(hx);
      yield;
    }
  }
  // twigs + pine needles
  cx.lineCap = 'round';
  for (let n = 0; n < 160 * k * k; n++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const L = (6 + rng.next() * 24) * k;
    const a = rng.next() * 6.28;
    const tw = rng.chance(0.3);
    cx.strokeStyle = tw ? 'rgb(58,42,28)' : 'rgb(120,86,46)';
    cx.lineWidth = tw ? 1.8 * k : 0.8 * k;
    hx.strokeStyle = 'rgb(240,240,240)';
    hx.lineWidth = cx.lineWidth;
    wrapDraw(S, x, y, L, (px, py) => {
      cx.beginPath();
      cx.moveTo(px, py);
      cx.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L);
      cx.stroke();
      hx.beginPath();
      hx.moveTo(px, py);
      hx.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L);
      hx.stroke();
    });
  }
  yield;
  const out = cx.getImageData(0, 0, S, S);
  const hd = readRGB(hx);
  const o = out.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const m = sstep(0.6, 0.72, moss[i]);
    o[j] += (58 - o[j]) * m * 0.8;
    o[j + 1] += (92 - o[j + 1]) * m * 0.8;
    o[j + 2] += (34 - o[j + 2]) * m * 0.8;
    H[i] = hd[j] / 255 + m * 0.1;
    R[i] = clamp01(0.88 - m * 0.05 + (white(i, seed) - 0.5) * 0.08);
  }
  return yield* surfaceOut({ size: S, img: out, H, normal: 3, rough: R, aoK: 2.2, aoRadius: 3, ormSize: S / 2, meta: { tile: 3, kind: 'ground' } });
}

// ------------------------------------------------------------------------------------------------
// Road markings atlas (frame table with metric sizes)
// ------------------------------------------------------------------------------------------------

/**
 * Frame list: [name, wPx, hPx (at 1024² atlas), metres across (w), metres along travel (l), colour].
 * In every frame +V (the top of the frame) points in the driving direction.
 */
const RM_FRAMES = [
  ['line_solid', 32, 256, 0.15, 3, 'w'],
  ['line_dashed', 32, 256, 0.15, 10, 'w'],
  ['line_double', 64, 256, 0.45, 3, 'w'],
  ['line_yellow', 32, 256, 0.15, 3, 'y'],
  ['line_yellow_double', 64, 256, 0.45, 3, 'y'],
  ['line_edge_dotted', 32, 256, 0.2, 3, 'w'],
  ['arrow_straight', 96, 352, 1.2, 5, 'w'],
  ['arrow_left', 128, 352, 1.6, 5, 'w'],
  ['arrow_right', 128, 352, 1.6, 5, 'w'],
  ['arrow_straight_left', 160, 352, 2, 5, 'w'],
  ['arrow_straight_right', 160, 352, 2, 5, 'w'],
  ['stop_line', 352, 48, 3.5, 0.45, 'w'],
  ['stop_text', 288, 352, 3, 5, 'w'],
  ['speed_30', 160, 320, 1.6, 4, 'w'],
  ['speed_40', 160, 320, 1.6, 4, 'w'],
  ['speed_50', 160, 320, 1.6, 4, 'w'],
  ['speed_60', 160, 320, 1.6, 4, 'w'],
  ['diamond', 96, 320, 1.5, 5, 'w'],
  ['zebra', 256, 256, 3.6, 4, 'w'],
  ['bike', 128, 224, 1, 2, 'w'],
  ['bike_lane', 96, 256, 1, 3, 'b'],
  ['bus_lane', 256, 352, 3, 5, 'y'],
  ['bus_stop', 256, 160, 3, 2, 'y'],
  ['parking_bay', 160, 320, 2.5, 5, 'w'],
  ['parking_p', 128, 192, 1.5, 2.5, 'w'],
  ['hatch', 256, 256, 3, 3, 'y'],
  ['triangle', 128, 192, 1.5, 3, 'w'],
  ['slow_text', 224, 352, 2.5, 5, 'w'],
  ['school_text', 256, 352, 3, 5, 'w'],
];

/** skyline bottom-left pack frames into a W×H atlas (base px), returns {name: {x, y, w, h}} */
function packFrames(list, W, H, pad) {
  const order = list.map((f, i) => i).sort((a, b) => list[b][2] - list[a][2] || list[b][1] - list[a][1]);
  let sky = [{ x: 0, y: 0, w: W }];
  const out = {};
  let maxY = 0;
  for (const i of order) {
    const f = list[i];
    const w = f[1] + pad;
    const h = f[2] + pad;
    let best = null;
    for (let s = 0; s < sky.length; s++) {
      const x = sky[s].x;
      if (x + w + pad > W) break;
      let y = 0;
      let rem = w;
      for (let t = s; t < sky.length && rem > 0; t++) {
        y = Math.max(y, sky[t].y);
        rem -= sky[t].w;
      }
      if (rem <= 0 && (!best || y + h < best.y + best.h || (y + h === best.y + best.h && x < best.x))) best = { x, y, h };
    }
    if (!best) best = { x: 0, y: maxY, h };
    out[f[0]] = { x: best.x + pad, y: best.y + pad, w: f[1], h: f[2] };
    maxY = Math.max(maxY, best.y + h + pad);
    const next = [];
    for (const seg of sky) {
      const a1 = seg.x + seg.w;
      if (a1 <= best.x || seg.x >= best.x + w) next.push(seg);
      else {
        if (seg.x < best.x) next.push({ x: seg.x, y: seg.y, w: best.x - seg.x });
        if (a1 > best.x + w) next.push({ x: best.x + w, y: seg.y, w: a1 - best.x - w });
      }
    }
    next.push({ x: best.x, y: best.y + h, w });
    next.sort((a, b) => a.x - b.x);
    sky = [];
    for (const seg of next) {
      const l = sky[sky.length - 1];
      if (l && l.y === seg.y && l.x + l.w === seg.x) l.w += seg.w;
      else sky.push(seg);
    }
  }
  if (maxY > H) console.warn('[MUGEN] textures: atlas overflow (' + maxY + ' > ' + H + ')');
  return out;
}

/**
 * frameTable(list, W, H, pad, extra) → frames {name: {name, index, x, y, w, h (px at base size),
 * u0, v0, u1, v1, aspect, ...extra(f)}} (v in three.js convention, v1 = top).
 */
export function frameTable(list, W, H, pad, extra) {
  const packed = packFrames(list, W, H, pad);
  const frames = {};
  list.forEach((f, index) => {
    const p = packed[f[0]];
    frames[f[0]] = Object.assign(
      { name: f[0], index, x: p.x, y: p.y, w: p.w, h: p.h, u0: p.x / W, u1: (p.x + p.w) / W, v1: 1 - p.y / H, v0: 1 - (p.y + p.h) / H, aspect: p.w / p.h },
      extra ? extra(f) : null
    );
  });
  return frames;
}

/** road-marking atlas is 1024 × 1536 (base px): 29 frames do not fit a square 1024² */
export const RM_H = 1536;
export const RM_TABLE = frameTable(RM_FRAMES, 1024, RM_H, 8, (f) => ({ metres: { w: f[3], l: f[4] }, color: f[5] === 'y' ? 'yellow' : f[5] === 'b' ? 'blue' : 'white' }));

function arrowShape(ctx, x, y, w, h, kind) {
  // y grows downwards; arrow head at top. Shaft width ~ 0.15 of 1.2 m frame
  const cx = x + w / 2;
  const shaft = Math.max(4, w * 0.16);
  const headH = h * 0.3;
  const headW = Math.min(w * 0.9, 96 * (w / 160) + 40);
  ctx.beginPath();
  if (kind === 'straight') {
    const hw = Math.min(w * 0.46, headW / 2);
    ctx.moveTo(cx, y + 4);
    ctx.lineTo(cx + hw, y + headH);
    ctx.lineTo(cx + shaft / 2, y + headH);
    ctx.lineTo(cx + shaft / 2, y + h - 4);
    ctx.lineTo(cx - shaft / 2, y + h - 4);
    ctx.lineTo(cx - shaft / 2, y + headH);
    ctx.lineTo(cx - hw, y + headH);
    ctx.closePath();
    ctx.fill();
    return;
  }
}

function stretchedText(ctx, text, x, y, w, h, family) {
  // road text: glyphs stretched along the travel direction (×2.6)
  const chars = Array.from(text);
  const cw = w / chars.length;
  const px = cw * 0.95;
  ctx.save();
  ctx.font = '900 ' + Math.floor(px) + 'px ' + (family || FONT_SANS);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const sy = (h * 0.92) / px;
  for (let i = 0; i < chars.length; i++) {
    ctx.save();
    ctx.translate(x + cw * (i + 0.5), y + h / 2);
    ctx.scale(1, sy);
    ctx.fillText(chars[i], 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

function* roadMarkings(key, seed) {
  const W = texSize(1024);
  const k = W / 1024;
  const c = makeCanvas(W, (RM_H * k) | 0);
  const ctx = c.getContext('2d');
  const WHITE = 'rgb(240,240,234)';
  const YELLOW = 'rgb(240,178,30)';
  const BLUE = 'rgb(40,110,200)';
  for (const name in RM_TABLE) {
    const f = RM_TABLE[name];
    const x = f.x * k;
    const y = f.y * k;
    const w = f.w * k;
    const h = f.h * k;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = f.color === 'yellow' ? YELLOW : f.color === 'blue' ? BLUE : WHITE;
    ctx.strokeStyle = ctx.fillStyle;
    switch (name) {
      case 'line_solid':
      case 'line_yellow':
        ctx.fillRect(x + w * 0.2, y, w * 0.6, h);
        break;
      case 'line_dashed':
        ctx.fillRect(x + w * 0.2, y + h * 0.25, w * 0.6, h * 0.5);
        break;
      case 'line_double':
      case 'line_yellow_double':
        ctx.fillRect(x + w * 0.1, y, w * 0.3, h);
        ctx.fillRect(x + w * 0.6, y, w * 0.3, h);
        break;
      case 'line_edge_dotted':
        for (let q = 0; q < 4; q++) ctx.fillRect(x + w * 0.2, y + (q + 0.25) * (h / 4), w * 0.6, h / 8);
        break;
      case 'arrow_straight':
        arrowShape(ctx, x, y, w, h, 'straight');
        break;
      case 'arrow_left':
      case 'arrow_right': {
        const dir = name === 'arrow_left' ? -1 : 1;
        drawTurnArrow(ctx, x, y, w, h, dir, false);
        break;
      }
      case 'arrow_straight_left':
      case 'arrow_straight_right':
        drawTurnArrow(ctx, x, y, w, h, name === 'arrow_straight_left' ? -1 : 1, true);
        break;
      case 'stop_line':
        ctx.fillRect(x, y + h * 0.1, w, h * 0.8);
        break;
      case 'stop_text':
        stretchedText(ctx, '止まれ', x + w * 0.04, y + h * 0.02, w * 0.92, h * 0.96);
        break;
      case 'speed_30':
      case 'speed_40':
      case 'speed_50':
      case 'speed_60':
        stretchedText(ctx, name.slice(6), x + w * 0.05, y + h * 0.04, w * 0.9, h * 0.92, '"Arial Narrow","Liberation Sans Narrow",' + FONT_SANS);
        break;
      case 'diamond':
        ctx.lineWidth = Math.max(4, w * 0.12);
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y + 6);
        ctx.lineTo(x + w - 8, y + h / 2);
        ctx.lineTo(x + w / 2, y + h - 6);
        ctx.lineTo(x + 8, y + h / 2);
        ctx.closePath();
        ctx.stroke();
        break;
      case 'zebra':
        for (let q = 0; q < 4; q++) ctx.fillRect(x + (q * w) / 4 + w * 0.0625, y, w / 8, h);
        break;
      case 'bike':
        drawBike(ctx, x + w / 2, y + h * 0.42, w * 0.42);
        arrowShape(ctx, x + w * 0.3, y + h * 0.62, w * 0.4, h * 0.36, 'straight');
        break;
      case 'bike_lane':
        // blue "navi line" arrow
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y + 6);
        ctx.lineTo(x + w - 6, y + h * 0.45);
        ctx.lineTo(x + w * 0.7, y + h * 0.45);
        ctx.lineTo(x + w * 0.7, y + h - 6);
        ctx.lineTo(x + w * 0.3, y + h - 6);
        ctx.lineTo(x + w * 0.3, y + h * 0.45);
        ctx.lineTo(x + 6, y + h * 0.45);
        ctx.closePath();
        ctx.fill();
        break;
      case 'bus_lane':
        stretchedText(ctx, 'バス専用', x + w * 0.02, y + h * 0.02, w * 0.96, h * 0.96);
        break;
      case 'bus_stop':
        ctx.lineWidth = Math.max(4, 10 * k);
        ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
        stretchedText(ctx, 'バス', x + w * 0.22, y + h * 0.16, w * 0.56, h * 0.68);
        break;
      case 'parking_bay':
        ctx.fillRect(x + 4, y + 4, w * 0.06, h - 8);
        ctx.fillRect(x + w - 4 - w * 0.06, y + 4, w * 0.06, h - 8);
        ctx.fillRect(x + 4, y + h - 4 - w * 0.06, w - 8, w * 0.06);
        break;
      case 'parking_p':
        stretchedText(ctx, 'P', x + w * 0.1, y + h * 0.05, w * 0.8, h * 0.9, FONT_SANS);
        break;
      case 'hatch': {
        ctx.lineWidth = Math.max(3, 9 * k);
        ctx.strokeRect(x + 5, y + 5, w - 10, h - 10);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 5, y + 5, w - 10, h - 10);
        ctx.clip();
        ctx.lineWidth = Math.max(4, 16 * k);
        for (let q = -h; q < w; q += 48 * k) {
          ctx.beginPath();
          ctx.moveTo(x + q, y + h);
          ctx.lineTo(x + q + h, y);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }
      case 'triangle':
        ctx.lineWidth = Math.max(4, 12 * k);
        ctx.beginPath();
        ctx.moveTo(x + 8, y + 8);
        ctx.lineTo(x + w - 8, y + 8);
        ctx.lineTo(x + w / 2, y + h - 8);
        ctx.closePath();
        ctx.stroke();
        break;
      case 'slow_text':
        stretchedText(ctx, '徐行', x + w * 0.05, y + h * 0.02, w * 0.9, h * 0.96);
        break;
      case 'school_text':
        stretchedText(ctx, '通学路', x + w * 0.03, y + h * 0.02, w * 0.94, h * 0.96);
        break;
      default:
        break;
    }
    ctx.restore();
    if (f.index % 6 === 5) yield;
  }
  yield;
  // wear: erode paint alpha with noise + dirt tint
  const S = W;
  const SS = S * S;
  const wear = yield* fbm(S, { period: 16, octaves: 4, seed: seed + 1 });
  yield;
  const img = ctx.getImageData(0, 0, S, c.height);
  const d = img.data;
  yield;
  const S2 = new Slicer();
  for (let i = 0; i < S * c.height; i++) {
    const j = i * 4;
    if (d[j + 3] === 0) continue;
    const wi = wear[i % SS];
    const w = wi + (white(i, seed) - 0.5) * 0.3;
    const a = sstep(0.22, 0.4, w);
    d[j + 3] = d[j + 3] * (0.45 + 0.55 * a);
    const g = 0.9 + (wi - 0.5) * 0.2;
    d[j] *= g;
    d[j + 1] *= g;
    d[j + 2] *= g;
    if ((i & 32767) === 0 && S2.due()) yield;
  }
  yield;
  return { map: yield* alphaData(img, 4), meta: { atlas: true, frames: RM_TABLE, kind: 'decal' } };
}

function drawTurnArrow(ctx, x, y, w, h, dir, straight) {
  const shaft = Math.max(4, w * (straight ? 0.1 : 0.12));
  const sx = x + w / 2 - dir * w * (straight ? 0.1 : 0.15);
  const bendY = y + h * 0.42;
  // vertical shaft
  ctx.fillRect(sx - shaft / 2, bendY, shaft, y + h - 4 - bendY);
  // curved branch to the side
  const ex = sx + dir * w * 0.22;
  const ey = y + h * 0.22;
  ctx.lineWidth = shaft;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(sx, bendY + 2);
  ctx.quadraticCurveTo(sx, ey, ex, ey);
  ctx.stroke();
  // side head
  ctx.beginPath();
  ctx.moveTo(ex + dir * w * 0.26, ey);
  ctx.lineTo(ex - dir * 2, ey - h * 0.09);
  ctx.lineTo(ex - dir * 2, ey + h * 0.09);
  ctx.closePath();
  ctx.fill();
  if (straight) {
    ctx.fillRect(sx - shaft / 2, y + h * 0.2, shaft, bendY - y - h * 0.2 + 2);
    ctx.beginPath();
    ctx.moveTo(sx, y + 4);
    ctx.lineTo(sx + w * 0.16, y + h * 0.22);
    ctx.lineTo(sx - w * 0.16, y + h * 0.22);
    ctx.closePath();
    ctx.fill();
  }
}

function drawBike(ctx, cx, cy, s) {
  ctx.save();
  ctx.lineWidth = Math.max(3, s * 0.1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const r = s * 0.42;
  ctx.beginPath();
  ctx.arc(cx, cy - s * 0.55, r, 0, 6.283);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy + s * 0.55, r, 0, 6.283);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.55);
  ctx.lineTo(cx - s * 0.12, cy);
  ctx.lineTo(cx, cy + s * 0.55);
  ctx.moveTo(cx - s * 0.12, cy);
  ctx.lineTo(cx + s * 0.3, cy - s * 0.1);
  ctx.moveTo(cx - s * 0.35, cy - s * 0.65);
  ctx.lineTo(cx + s * 0.35, cy - s * 0.65);
  ctx.stroke();
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------
// Manhole / drain decals (clamped, alpha)
// ------------------------------------------------------------------------------------------------

function* manhole(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const c = makeCanvas(S);
  const ctx = c.getContext('2d');
  const hc = makeCanvas(S);
  const hx = hc.getContext('2d');
  hx.fillStyle = 'rgb(0,0,0)';
  hx.fillRect(0, 0, S, S);
  const cx = S / 2;
  const R0 = S * 0.48;
  // rim
  const ring = (r, col, hv) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(cx, cx, r, 0, 6.283);
    ctx.fill();
    hx.fillStyle = 'rgb(' + hv + ',' + hv + ',' + hv + ')';
    hx.beginPath();
    hx.arc(cx, cx, r, 0, 6.283);
    hx.fill();
  };
  ring(R0, '#3d3c3a', 150);
  ring(R0 * 0.93, '#22211f', 60);
  ring(R0 * 0.9, '#4a4744', 150);
  // outer band of radial ribs
  hx.fillStyle = 'rgb(220,220,220)';
  ctx.fillStyle = '#56524d';
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2;
    hx.save();
    ctx.save();
    hx.translate(cx, cx);
    ctx.translate(cx, cx);
    hx.rotate(a);
    ctx.rotate(a);
    hx.fillRect(R0 * 0.72, -S * 0.008, R0 * 0.16, S * 0.016);
    ctx.fillRect(R0 * 0.72, -S * 0.008, R0 * 0.16, S * 0.016);
    hx.restore();
    ctx.restore();
  }
  ring(R0 * 0.7, '#24221f', 60);
  ring(R0 * 0.67, '#47443f', 140);
  // fictional city emblem: island silhouette + waves + 無限
  hx.fillStyle = 'rgb(225,225,225)';
  ctx.fillStyle = '#5a5650';
  const waves = (yy, amp) => {
    for (const t of [ctx, hx]) {
      t.beginPath();
      t.moveTo(cx - R0 * 0.62, yy);
      for (let q = 0; q <= 24; q++) {
        const px = cx - R0 * 0.62 + (q / 24) * R0 * 1.24;
        t.lineTo(px, yy + Math.sin(q * 1.3) * amp);
      }
      t.lineTo(cx + R0 * 0.62, yy + amp * 2.2);
      for (let q = 24; q >= 0; q--) {
        const px = cx - R0 * 0.62 + (q / 24) * R0 * 1.24;
        t.lineTo(px, yy + amp * 2.2 + Math.sin(q * 1.3 + 1) * amp);
      }
      t.closePath();
      t.fill();
    }
  };
  waves(cx + R0 * 0.18, S * 0.012);
  waves(cx + R0 * 0.34, S * 0.012);
  for (const t of [ctx, hx]) {
    t.beginPath();
    t.moveTo(cx - R0 * 0.5, cx + R0 * 0.12);
    t.lineTo(cx - R0 * 0.18, cx - R0 * 0.3);
    t.lineTo(cx - R0 * 0.05, cx - R0 * 0.18);
    t.lineTo(cx + R0 * 0.1, cx - R0 * 0.42);
    t.lineTo(cx + R0 * 0.5, cx + R0 * 0.12);
    t.closePath();
    t.fill();
  }
  ctx.fillStyle = '#5a5650';
  hx.fillStyle = 'rgb(230,230,230)';
  for (const t of [ctx, hx]) {
    t.font = '900 ' + Math.round(S * 0.09) + 'px ' + FONT_SANS;
    t.textAlign = 'center';
    t.textBaseline = 'middle';
    t.fillText('無限市', cx, cx + R0 * 0.53);
    t.fillText('下水', cx, cx - R0 * 0.53);
  }
  // grip texture: small diamonds over the inner disc (only where flat)
  hx.globalCompositeOperation = 'lighter';
  hx.fillStyle = 'rgba(40,40,40,1)';
  for (let yy = cx - R0 * 0.66; yy < cx + R0 * 0.66; yy += S * 0.03) {
    for (let xx = cx - R0 * 0.66; xx < cx + R0 * 0.66; xx += S * 0.03) {
      if ((xx - cx) ** 2 + (yy - cx) ** 2 > (R0 * 0.64) ** 2) continue;
      hx.beginPath();
      hx.moveTo(xx, yy - S * 0.008);
      hx.lineTo(xx + S * 0.008, yy);
      hx.lineTo(xx, yy + S * 0.008);
      hx.lineTo(xx - S * 0.008, yy);
      hx.fill();
    }
  }
  hx.globalCompositeOperation = 'source-over';
  yield;
  const img = ctx.getImageData(0, 0, S, S);
  const hd = readRGB(hx);
  const rust = yield* fbm(S, { period: 6, octaves: 4, seed: seed + 1 });
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const M = new Float32Array(N);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const rr = Math.hypot(x + 0.5 - cx, y + 0.5 - cx);
      const h = hd[j] / 255;
      H[i] = h;
      const worn = sstep(0.55, 0.85, h);
      const ru = sstep(0.5, 0.75, rust[i]) * (1 - worn);
      let r = d[j];
      let g = d[j + 1];
      let b = d[j + 2];
      r += (110 - r) * ru * 0.6;
      g += (62 - g) * ru * 0.6;
      b += (38 - b) * ru * 0.6;
      const k = 1 + worn * 0.35 + (white(i, seed) - 0.5) * 0.12;
      d[j] = r * k;
      d[j + 1] = g * k;
      d[j + 2] = b * k;
      d[j + 3] = rr < R0 ? 255 : rr < R0 + 1.5 ? 255 * (R0 + 1.5 - rr) / 1.5 : 0;
      R[i] = clamp01(0.75 - worn * 0.4 + ru * 0.2);
      M[i] = worn * 0.85;
    }
    if ((y & 31) === 0) yield;
  }
  const map = yield* alphaData(imgCanvas(img).getContext('2d'), 3);
  const normalMap = yield* normalCanvas(H, S, 5, { wrap: false, outSize: S / 2 });
  const ao = yield* cavity(H, S, 3, 2);
  const roughnessMap = yield* ormCanvas(S, { ao, rough: R, metal: M, outSize: S / 2 });
  return { map, normalMap, roughnessMap, meta: { kind: 'decal', metres: 0.65 } };
}

function* drain(key, seed) {
  const S = texSize(256);
  const W = S;
  const Hh = S * 2;
  const c = makeCanvas(W, Hh);
  const ctx = c.getContext('2d');
  const hc = makeCanvas(W, Hh);
  const hx = hc.getContext('2d');
  ctx.fillStyle = '#4a4845';
  ctx.fillRect(0, 0, W, Hh);
  hx.fillStyle = 'rgb(160,160,160)';
  hx.fillRect(0, 0, W, Hh);
  // frame + bars (slots are dark holes)
  const m = W * 0.08;
  ctx.fillStyle = '#0d0c0b';
  hx.fillStyle = 'rgb(0,0,0)';
  const bars = 9;
  const gap = (Hh - 2 * m) / bars;
  for (let k = 0; k < bars; k++) {
    const y = m + k * gap + gap * 0.22;
    ctx.fillRect(m, y, W - 2 * m, gap * 0.56);
    hx.fillRect(m, y, W - 2 * m, gap * 0.56);
  }
  ctx.fillStyle = '#4a4845';
  hx.fillStyle = 'rgb(160,160,160)';
  ctx.fillRect(W / 2 - W * 0.02, m, W * 0.04, Hh - 2 * m);
  hx.fillRect(W / 2 - W * 0.02, m, W * 0.04, Hh - 2 * m);
  yield;
  const img = ctx.getImageData(0, 0, W, Hh);
  const hd = readRGB(hx);
  const d = img.data;
  const N = W * Hh;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    H[i] = hd[j] / 255;
    const k = 0.9 + (white(i, seed) - 0.5) * 0.2;
    d[j] *= k;
    d[j + 1] *= k;
    d[j + 2] *= k;
    R[i] = H[i] > 0.1 ? 0.55 : 0.9;
  }
  yield;
  // non-square: build normal from a square resample is unnecessary — Sobel on W × Hh directly
  const map = imgCanvas(img);
  const normalMap = makeCanvas(W, Hh);
  {
    const nctx = normalMap.getContext('2d');
    const nimg = nctx.createImageData(W, Hh);
    const nd = nimg.data;
    for (let y = 0; y < Hh; y++) {
      const r0 = Math.max(0, y - 1) * W;
      const r1 = y * W;
      const r2 = Math.min(Hh - 1, y + 1) * W;
      for (let x = 0; x < W; x++) {
        const xl = x > 0 ? x - 1 : 0;
        const xr = x < W - 1 ? x + 1 : W - 1;
        const dx = (H[r1 + xr] - H[r1 + xl]) * 6;
        const dy = (H[r2 + x] - H[r0 + x]) * 6;
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const j = (y * W + x) * 4;
        nd[j] = (-dx * inv * 0.5 + 0.5) * 255;
        nd[j + 1] = (dy * inv * 0.5 + 0.5) * 255;
        nd[j + 2] = (inv * 0.5 + 0.5) * 255;
        nd[j + 3] = 255;
      }
    }
    nctx.putImageData(nimg, 0, 0);
  }
  yield;
  const orm = makeCanvas(W, Hh);
  {
    const octx = orm.getContext('2d');
    const oimg = octx.createImageData(W, Hh);
    for (let i = 0; i < N; i++) {
      oimg.data[i * 4] = H[i] > 0.1 ? 255 : 60;
      oimg.data[i * 4 + 1] = R[i] * 255;
      oimg.data[i * 4 + 2] = H[i] > 0.1 ? 140 : 0;
      oimg.data[i * 4 + 3] = 255;
    }
    octx.putImageData(oimg, 0, 0);
  }
  return { map, normalMap, roughnessMap: orm, meta: { kind: 'decal', metres: { w: 0.4, l: 0.8 } } };
}

// ------------------------------------------------------------------------------------------------
// Registry
// ------------------------------------------------------------------------------------------------

const G_DEF = (gen, base, extra) => Object.assign({ gen, base, maps: 'nr' }, extra || null);

export const GROUND = {
  asphalt: G_DEF(asphalt, 0x343537, { rough: 0.9, meta: { tile: 3 } }),
  asphalt_worn: G_DEF(asphalt, 0x55555a, { rough: 0.9, meta: { tile: 3 } }),
  concrete: G_DEF(concrete, 0x99968f, { rough: 0.86, meta: { tile: 4 } }),
  concrete_wall: G_DEF(concrete, 0x938f88, { rough: 0.86, meta: { tile: 3.6 } }),
  crosswalk: G_DEF(crosswalk, 0x6a6a6a, { rough: 0.85, meta: { tile: 0.9 } }),
  sidewalk: G_DEF(pavers, 0x968f85, { rough: 0.84, meta: { tile: 2 } }),
  sidewalk_tactile: G_DEF(pavers, 0x9a8f70, { rough: 0.84, meta: { tile: 2 } }),
  tactile: G_DEF(tactile, 0xc9a12e, { rough: 0.62, meta: { tile: 0.6 } }),
  tactile_dots: G_DEF(tactile, 0xc9a12e, { rough: 0.62, meta: { tile: 0.6 } }),
  curb: G_DEF(curb, 0xa09e98, { rough: 0.8, meta: { tile: 2 } }),
  grass: G_DEF(grass, 0x46662a, { rough: 0.85, meta: { tile: 3 } }),
  grass_dry: G_DEF(grass, 0x8d7c47, { rough: 0.9, meta: { tile: 3 } }),
  dirt: G_DEF(dirtLike, 0x684f37, { rough: 0.93, meta: { tile: 3 } }),
  mud: G_DEF(dirtLike, 0x35281b, { rough: 0.5, meta: { tile: 3 } }),
  sand: G_DEF(sand, 0xd8c49d, { rough: 0.9, meta: { tile: 4 } }),
  rock: G_DEF(rock, 0x7a7773, { rough: 0.85, meta: { tile: 4 } }),
  cliff: G_DEF(rock, 0x7b7065, { rough: 0.85, meta: { tile: 8 } }),
  snow: G_DEF(snow, 0xe6edf5, { rough: 0.62, meta: { tile: 4 } }),
  gravel: G_DEF(gravel, 0x8a867f, { rough: 0.8, meta: { tile: 2 } }),
  farmland: G_DEF(farmland, 0x5f4a33, { rough: 0.9, meta: { tile: 6 } }),
  forest_floor: G_DEF(forestFloor, 0x3d3020, { rough: 0.88, meta: { tile: 3 } }),
  road_markings: { gen: roadMarkings, base: 0xffffff, baseAlpha: 0, maps: '', alpha: true, dataMap: true, clamp: true, meta: { atlas: true, frames: RM_TABLE } },
  manhole: { gen: manhole, base: 0x45423e, baseAlpha: 0, maps: 'nr', alpha: true, dataMap: true, clamp: true, rough: 0.7 },
  drain: { gen: drain, base: 0x3a3836, maps: 'nr', clamp: true, rough: 0.7 },
};
