// MUGEN CITY — nature & prop texture generators (tex module): barks, bamboo, leaf cards (alpha,
// painted normals), hedge, flowerbed, fabric, tyre tread / sidewall, plastic, chrome, car paint.
//
// Leaf cards are alpha-cut DataTextures (colour dilated into transparent texels so mipmaps keep
// their colour) with hand-painted tangent normals (each leaf folded along its midrib and tilted,
// plus a rounded cluster bias) so crowns built from crossed cards shade volumetrically.

import { RNG } from '../core/rng.js';
import {
  texSize, makeCanvas, css, mixHex, shade, lut, fbm, worley, warp, white, Slicer, flush, surfaceOut, ormCanvas, imgCanvas,
  readRGB, cavity, rectNormal, alphaData, fillTextFit, wrapDraw, FONT_LATIN, sstep,
} from './tex_core.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const TAU = Math.PI * 2;

function newImg(S, h) {
  return makeCanvas(1, 1).getContext('2d').createImageData(S, h === undefined ? S : h);
}

/** tangent-space normal → css colour (canvas y down → +v up) */
function ncol(nx, ny, a) {
  const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
  return 'rgba(' + Math.round((nx * inv * 0.5 + 0.5) * 255) + ',' + Math.round((ny * inv * 0.5 + 0.5) * 255) + ',' + Math.round((inv * 0.5 + 0.5) * 255) + ',' + (a === undefined ? 1 : a) + ')';
}

// ---------------------------------------------------------------------------------------------
// barks (u around the trunk, v along it; meta.tile = metres per repeat)
// ---------------------------------------------------------------------------------------------

function* barkBroad(key, seed) {
  // long vertical ridges separated by narrow deep furrows, broken by horizontal checks
  const S = texSize(512);
  const N = S * S;
  const ridge = yield* fbm(S, { period: 10, periodY: 2, octaves: 4, gain: 0.45, mode: 'ridged', seed });
  const wx = yield* fbm(S, { period: 3, octaves: 3, seed: seed + 2 });
  const wy = yield* fbm(S, { period: 2, octaves: 2, seed: seed + 3 });
  const R0 = yield* warp(ridge, S, wx, wy, S * 0.035);
  const checks = yield* fbm(S, { period: 4, periodY: 20, octaves: 3, mode: 'ridged', seed: seed + 6 });
  const fine = yield* fbm(S, { period: 40, periodY: 8, octaves: 3, seed: seed + 4 });
  const lich = yield* fbm(S, { period: 5, octaves: 5, seed: seed + 5 });
  const tone = yield* fbm(S, { period: 3, octaves: 3, seed: seed + 7 });
  const ramp = lut([[0, 0x1a140f], [0.25, 0x33291f], [0.5, 0x54473a], [0.75, 0x6f6252], [1, 0x8c8070]]);
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const furrow = Math.pow(clamp01(R0[i]), 2.2);
    const chk = clamp01((checks[i] - 0.8) * 4) * (1 - furrow);
    const h = clamp01(1 - furrow * 1.1 - chk * 0.45) * 0.85 + fine[i] * 0.15;
    H[i] = h;
    const t = (clamp01(h * 0.95 + (tone[i] - 0.5) * 0.25) * 255) | 0;
    const j = i * 4;
    let r = ramp[t * 3];
    let g = ramp[t * 3 + 1];
    let b = ramp[t * 3 + 2];
    const l = clamp01((lich[i] - 0.6) * 6) * clamp01(h * 2 - 0.6);
    r += (146 - r) * l * 0.5;
    g += (154 - g) * l * 0.5;
    b += (124 - b) * l * 0.5;
    const k = 0.92 + white(i, seed) * 0.16;
    d[j] = r * k;
    d[j + 1] = g * k;
    d[j + 2] = b * k;
    d[j + 3] = 255;
    R[i] = 0.84 + (1 - h) * 0.12 - l * 0.06;
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 7, rough: R, aoK: 2.6, aoRadius: 4, ormSize: S / 2, meta: { tile: 1.2, kind: 'bark' } });
}

function* barkPine(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const W = yield* worley(S, { period: 7, seed, jitter: 0.85 });
  const wx = yield* fbm(S, { period: 5, octaves: 3, seed: seed + 1 });
  const wy = yield* fbm(S, { period: 5, octaves: 3, seed: seed + 2 });
  const E0 = new Float32Array(N);
  for (let i = 0; i < N; i++) E0[i] = W.f2[i] - W.f1[i];
  const E = yield* warp(E0, S, wx, wy, S * 0.05);
  const ID = yield* warp(W.id, S, wx, wy, S * 0.05);
  const flake = yield* fbm(S, { period: 16, periodY: 8, octaves: 4, seed: seed + 3 });
  const crk = yield* fbm(S, { period: 12, periodY: 3, octaves: 3, mode: 'ridged', seed: seed + 4 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const wv = 0.03 + clamp01(wx[i] - 0.3) * 0.12;
    const plate = sstep(wv, wv + 0.12, E[i]);
    const layer = Math.floor(flake[i] * 4) / 4;
    const crack = clamp01((crk[i] - 0.82) * 5) * plate;
    const h = plate * (0.55 + layer * 0.35 + (ID[i] - 0.5) * 0.2) - crack * 0.3;
    H[i] = h;
    const j = i * 4;
    // reddish fresh plates, weathered grey outer layers, near-black fissures
    const fresh = clamp01((flake[i] - 0.45) * 3);
    let r = 118 + (ID[i] - 0.5) * 30;
    let g = 72 + (ID[i] - 0.5) * 18;
    let b = 46;
    r += (104 - r) * (1 - fresh) * 0.75;
    g += (94 - g) * (1 - fresh) * 0.75;
    b += (86 - b) * (1 - fresh) * 0.75;
    const k = (0.9 + white(i, seed) * 0.2) * (1 - crack * 0.5);
    d[j] = (34 + (r - 34) * plate) * k;
    d[j + 1] = (24 + (g - 24) * plate) * k;
    d[j + 2] = (18 + (b - 18) * plate) * k;
    d[j + 3] = 255;
    R[i] = 0.82 + (1 - plate) * 0.14;
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 8, rough: R, aoK: 3, aoRadius: 4, ormSize: S / 2, meta: { tile: 1.4, kind: 'bark' } });
}

function* barkBirch(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const streak = yield* fbm(S, { period: 3, periodY: 48, octaves: 3, seed });
  const blot = yield* fbm(S, { period: 3, periodY: 6, octaves: 5, seed: seed + 1 });
  const peel = yield* fbm(S, { period: 4, periodY: 10, octaves: 4, seed: seed + 2 });
  const ov = makeCanvas(S);
  const ox = ov.getContext('2d');
  ox.fillStyle = '#000';
  ox.fillRect(0, 0, S, S);
  const rng = new RNG(seed);
  // lenticels: short horizontal dark dashes (R), raised rims (G)
  for (let n = 0; n < S * 0.5; n++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const len = S * (0.015 + rng.next() * rng.next() * 0.09);
    const th = S * (0.003 + rng.next() * 0.005);
    wrapDraw(S, x, y, len, (xx, yy) => {
      ox.fillStyle = 'rgb(255,0,0)';
      ox.beginPath();
      ox.ellipse(xx, yy, len / 2, th, 0, 0, TAU);
      ox.fill();
    });
    if ((n & 31) === 0) {
      flush(ox);
      yield;
    }
  }
  const L = readRGB(ox);
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const len = L[j] / 255;
    const dark = clamp01((0.36 - blot[i]) * 7);
    const pk = clamp01((peel[i] - 0.62) * 5);
    let r = 230 - (streak[i] - 0.5) * 26;
    let g = 225 - (streak[i] - 0.5) * 26;
    let b = 214 - (streak[i] - 0.5) * 30;
    r += (214 - r) * pk * 0.6;
    g += (170 - g) * pk * 0.6;
    b += (140 - b) * pk * 0.6;
    const k = 1 - dark * 0.8 - len * 0.72;
    d[j] = r * k + dark * 18;
    d[j + 1] = g * k + dark * 15;
    d[j + 2] = b * k + dark * 12;
    d[j + 3] = 255;
    H[i] = 0.6 + (streak[i] - 0.5) * 0.15 - len * 0.35 - dark * 0.15 + pk * 0.08;
    R[i] = 0.62 + dark * 0.3 + len * 0.2 - pk * 0.05;
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 4, rough: R, aoK: 1.4, ormSize: S / 2, meta: { tile: 1, kind: 'bark' } });
}

function* barkPalm(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const n = 5;
  const fib = yield* fbm(S, { period: 96, periodY: 6, octaves: 3, seed });
  const tone = yield* fbm(S, { period: 4, octaves: 4, seed: seed + 1 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      // diamond lattice of overlapping leaf-base scars (each sloping down, lip at the bottom)
      const u = ((x + y) / S) * n;
      const v = ((x - y) / S) * n;
      const fu = u - Math.floor(u);
      const fv = v - Math.floor(v);
      const lip = Math.min(fu, 1 - fv);
      const slope = 1 - Math.max(fu, 1 - fv);
      const groove = sstep(0.02, 0.16, lip);
      const cid = white((Math.floor(u) * 131 + Math.floor(v) * 977) & 0xffff, seed);
      const h = groove * (0.35 + Math.pow(slope, 0.7) * 0.6) + (fib[i] - 0.5) * 0.18;
      H[i] = h;
      const j = i * 4;
      const lit = sstep(0.12, 0.3, lip) * (1 - sstep(0.3, 0.6, lip));
      const k = (0.28 + 0.72 * groove) * (0.8 + (fib[i] - 0.5) * 0.6 + white(i, seed) * 0.1) * (0.85 + cid * 0.3) * (1 + lit * 0.18);
      const t = tone[i];
      d[j] = (112 + t * 40) * k;
      d[j + 1] = (94 + t * 30) * k;
      d[j + 2] = (74 + t * 20) * k;
      d[j + 3] = 255;
      R[i] = 0.9 - groove * 0.05;
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 6, rough: R, aoK: 2.2, ormSize: S / 2, meta: { tile: 1, kind: 'bark' } });
}

function* barkSakura(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const base = yield* fbm(S, { period: 4, periodY: 8, octaves: 5, seed });
  const fine = yield* fbm(S, { period: 6, periodY: 64, octaves: 3, seed: seed + 1 });
  const lich = yield* fbm(S, { period: 6, octaves: 4, seed: seed + 2 });
  const ov = makeCanvas(S);
  const ox = ov.getContext('2d');
  ox.fillStyle = '#000';
  ox.fillRect(0, 0, S, S);
  const rng = new RNG(seed);
  // horizontal lenticel bands, characteristic of cherry bark
  for (let n = 0; n < 70; n++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const len = S * (0.06 + rng.next() * 0.25);
    const th = S * (0.004 + rng.next() * 0.008);
    wrapDraw(S, x, y, len, (xx, yy) => {
      ox.fillStyle = 'rgb(255,0,0)';
      ox.beginPath();
      ox.ellipse(xx, yy, len / 2, th, 0, 0, TAU);
      ox.fill();
    });
  }
  flush(ox);
  yield;
  const L = readRGB(ox);
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let i = 0; i < N; i++) {
    const j = i * 4;
    const band = L[j] / 255;
    const lc = clamp01((lich[i] - 0.64) * 5);
    let r = 78 + (base[i] - 0.5) * 40 + (fine[i] - 0.5) * 18;
    let g = 50 + (base[i] - 0.5) * 26 + (fine[i] - 0.5) * 12;
    let b = 46 + (base[i] - 0.5) * 22 + (fine[i] - 0.5) * 12;
    r += (140 - r) * band * 0.75;
    g += (122 - g) * band * 0.75;
    b += (110 - b) * band * 0.75;
    r += (150 - r) * lc * 0.5;
    g += (156 - g) * lc * 0.5;
    b += (136 - b) * lc * 0.5;
    const k = 0.94 + white(i, seed) * 0.12;
    d[j] = r * k;
    d[j + 1] = g * k;
    d[j + 2] = b * k;
    d[j + 3] = 255;
    H[i] = 0.5 + (base[i] - 0.5) * 0.25 + (fine[i] - 0.5) * 0.12 + band * 0.18;
    R[i] = 0.52 + band * 0.3 + lc * 0.25 + (fine[i] - 0.5) * 0.1;
    if ((i & 16383) === 0 && S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 4, rough: R, aoK: 1.5, ormSize: S / 2, meta: { tile: 1, kind: 'bark' } });
}

function* bamboo(key, seed) {
  // one internode per tile: node ring at the top / bottom edge (v wraps), waxy band below it
  const S = texSize(256);
  const N = S * S;
  const streak = yield* fbm(S, { period: 24, periodY: 2, octaves: 3, seed });
  const mottle = yield* fbm(S, { period: 3, octaves: 4, seed: seed + 1 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    const v = y / S;
    const dn = Math.min(v, 1 - v);
    const ring = Math.exp(-Math.pow(dn / 0.014, 2));
    const wax = v > 0.02 && v < 0.13 ? sstep(0.02, 0.04, v) * (1 - sstep(0.08, 0.13, v)) : 0;
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const ye = clamp01((mottle[i] - 0.58) * 4);
      let r = 92 + (streak[i] - 0.5) * 30;
      let g = 128 + (streak[i] - 0.5) * 34;
      let b = 52 + (streak[i] - 0.5) * 16;
      r += (160 - r) * ye * 0.5;
      g += (150 - g) * ye * 0.5;
      b += (70 - b) * ye * 0.5;
      r += (196 - r) * wax * 0.55;
      g += (204 - g) * wax * 0.55;
      b += (176 - b) * wax * 0.55;
      r += (110 - r) * ring * 0.6;
      g += (112 - g) * ring * 0.6;
      b += (60 - b) * ring * 0.6;
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = 255;
      H[i] = 0.5 + ring * 0.5 + (streak[i] - 0.5) * 0.06;
      R[i] = 0.36 + wax * 0.4 + ring * 0.15 + ye * 0.1;
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 3, rough: R, aoK: 1, ormSize: S / 2, meta: { tile: 0.35, kind: 'bark', node: 'v=0' } });
}

// ---------------------------------------------------------------------------------------------
// leaf cards
// ---------------------------------------------------------------------------------------------

function leafShape(ctx, len, wid, kind) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  if (kind === 'lance') {
    ctx.bezierCurveTo(wid * 1.1, -len * 0.18, wid * 0.8, -len * 0.7, 0, -len);
    ctx.bezierCurveTo(-wid * 0.8, -len * 0.7, -wid * 1.1, -len * 0.18, 0, 0);
  } else if (kind === 'young') {
    ctx.bezierCurveTo(wid * 1.2, -len * 0.25, wid * 0.7, -len * 0.8, 0, -len);
    ctx.bezierCurveTo(-wid * 0.7, -len * 0.8, -wid * 1.2, -len * 0.25, 0, 0);
  } else {
    // ovate with a slightly serrated-looking asymmetric outline
    ctx.bezierCurveTo(wid * 1.25, -len * 0.12, wid * 1.05, -len * 0.72, 0, -len);
    ctx.bezierCurveTo(-wid * 1.0, -len * 0.7, -wid * 1.3, -len * 0.14, 0, 0);
  }
  ctx.closePath();
}

/**
 * paint one leaf into colour + normal contexts. The normal canvas is in the card's tangent space;
 * the leaf is folded along its midrib (fold) and tilted (tx, ty).
 */
function paintLeaf(cx, nx, x, y, ang, len, wid, col, kind, tx, ty, fold, box) {
  if (box) {
    box.grow(x, y, wid);
    box.grow(x + Math.sin(ang) * len, y - Math.cos(ang) * len, wid);
  }
  cx.save();
  cx.translate(x, y);
  cx.rotate(ang);
  leafShape(cx, len, wid, kind);
  const g = cx.createLinearGradient(-wid, 0, wid, 0);
  g.addColorStop(0, css(shade(col, 0.86)));
  g.addColorStop(0.48, css(col));
  g.addColorStop(0.52, css(shade(col, 1.08)));
  g.addColorStop(1, css(shade(col, 0.94)));
  cx.fillStyle = g;
  cx.fill();
  cx.strokeStyle = css(shade(col, 0.7), 0.5);
  cx.lineWidth = 0.8;
  cx.stroke();
  cx.strokeStyle = css(mixHex(col, 0xe8f0b0, 0.35), 0.7);
  cx.lineWidth = Math.max(0.6, wid * 0.08);
  cx.beginPath();
  cx.moveTo(0, 0);
  cx.lineTo(0, -len * 0.92);
  cx.stroke();
  cx.restore();
  // local leaf x axis in tangent space (canvas y flipped)
  const axx = Math.cos(ang);
  const axy = -Math.sin(ang);
  nx.save();
  nx.translate(x, y);
  nx.rotate(ang);
  leafShape(nx, len, wid, kind);
  const ng = nx.createLinearGradient(-wid, 0, wid, 0);
  ng.addColorStop(0, ncol(tx + axx * fold, ty + axy * fold));
  ng.addColorStop(0.5, ncol(tx, ty));
  ng.addColorStop(1, ncol(tx - axx * fold, ty - axy * fold));
  nx.fillStyle = ng;
  nx.fill();
  nx.restore();
}

/** recursive twig skeleton; returns attachment points [{x, y, ang, w, depth}] */
function twigs(cx, nx, rng, x, y, ang, len, width, depth, col, pts, o) {
  const bend = (rng.next() - 0.5) * (o.bend || 0.5);
  const mx = x + Math.cos(ang + bend * 0.5) * len * 0.5;
  const my = y + Math.sin(ang + bend * 0.5) * len * 0.5;
  const ex = x + Math.cos(ang + bend) * len;
  const ey = y + Math.sin(ang + bend) * len;
  if (o.box) {
    o.box.grow(x, y, width);
    o.box.grow(ex, ey, width);
  }
  for (const ctx of [cx, nx]) {
    ctx.strokeStyle = ctx === cx ? css(col) : ncol(0, 0);
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
  }
  const steps = o.points || 6;
  for (let k = 1; k <= steps; k++) {
    const t = 0.25 + (0.75 * k) / steps;
    const px = (1 - t) * (1 - t) * x + 2 * (1 - t) * t * mx + t * t * ex;
    const py = (1 - t) * (1 - t) * y + 2 * (1 - t) * t * my + t * t * ey;
    pts.push({ x: px, y: py, ang: ang + bend * t, w: width, depth, end: k === steps });
  }
  if (depth <= 0) return;
  const kids = 2 + (rng.chance(o.third || 0.5) ? 1 : 0);
  for (let k = 0; k < kids; k++) {
    const t = 0.35 + rng.next() * 0.55;
    const px = (1 - t) * (1 - t) * x + 2 * (1 - t) * t * mx + t * t * ex;
    const py = (1 - t) * (1 - t) * y + 2 * (1 - t) * t * my + t * t * ey;
    const side = k % 2 ? 1 : -1;
    twigs(cx, nx, rng, px, py, ang + bend * t + side * (o.spread || 0.6) * (0.6 + rng.next() * 0.6), len * (0.55 + rng.next() * 0.2), Math.max(0.8, width * 0.62), depth - 1, col, pts, o);
  }
}

/**
 * Leaf-card painting surface: colour + normal canvases 1.5× the card size, drawn in card units
 * (branch base near (S/2, S)) with room around; `box.grow(x, y, r)` tracks the painted extent.
 * finishCard() then fits that extent into the S × S card (bottom-centred, small margin) so every
 * cluster fills its card without leaves cut off at the edges.
 */
function cardCanvases(S) {
  const B = Math.round(S * 1.5);
  const c = makeCanvas(B);
  const n = makeCanvas(B);
  const cx = c.getContext('2d');
  const nx = n.getContext('2d');
  cx.clearRect(0, 0, B, B);
  nx.fillStyle = ncol(0, 0);
  nx.fillRect(0, 0, B, B);
  for (const ctx of [cx, nx]) ctx.setTransform(1, 0, 0, 1, S * 0.25, S * 0.5);
  const box = {
    x0: Infinity,
    y0: Infinity,
    x1: -Infinity,
    y1: -Infinity,
    grow(x, y, r) {
      if (x - r < this.x0) this.x0 = x - r;
      if (y - r < this.y0) this.y0 = y - r;
      if (x + r > this.x1) this.x1 = x + r;
      if (y + r > this.y1) this.y1 = y + r;
    },
  };
  return { c, n, cx, nx, box, S };
}

function* finishCard(card, meta) {
  const { c, n, cx, nx, box, S } = card;
  flush(cx);
  flush(nx);
  yield;
  const x0 = Math.max(-S * 0.25, box.x0);
  const y0 = Math.max(-S * 0.5, box.y0);
  const x1 = Math.min(S * 1.25, box.x1);
  const y1 = Math.min(S, box.y1);
  const bw = Math.max(1, x1 - x0);
  const bh = Math.max(1, y1 - y0);
  const m = S * 0.015;
  const k = Math.min((S - 2 * m) / bw, (S - m) / bh, 1.25);
  const dw = bw * k;
  const dh = bh * k;
  const out = makeCanvas(S);
  const outN = makeCanvas(S);
  const oc = out.getContext('2d');
  const on = outN.getContext('2d');
  oc.clearRect(0, 0, S, S);
  on.fillStyle = ncol(0, 0);
  on.fillRect(0, 0, S, S);
  oc.drawImage(c, x0 + S * 0.25, y0 + S * 0.5, bw, bh, (S - dw) / 2, S - dh, dw, dh);
  on.drawImage(n, x0 + S * 0.25, y0 + S * 0.5, bw, bh, (S - dw) / 2, S - dh, dw, dh);
  flush(oc);
  yield;
  return { map: yield* alphaData(oc), normalMap: outN, meta: Object.assign({ fill: Math.round(((dw * dh) / (S * S)) * 100) / 100 }, meta) };
}

const LEAF_GREENS = [0x3f6a2a, 0x4a7a30, 0x56853a, 0x35602a, 0x5f8a34, 0x6b8f3a, 0x416e36];

function* broadleaf(key, seed) {
  const S = texSize(512);
  const card = cardCanvases(S);
  const { cx, nx, box } = card;
  const rng = new RNG(seed);
  const pts = [];
  twigs(cx, nx, rng, S * 0.5, S * 0.99, -Math.PI / 2, S * 0.36, S * 0.022, 3, 0x4a3626, pts, { box, points: 6, spread: 0.95, third: 0.7 });
  yield;
  rng.shuffle(pts);
  const leaves = [];
  for (const p of pts) {
    const count = p.end ? 3 : 1 + (rng.chance(0.5) ? 1 : 0);
    for (let k = 0; k < count; k++) {
      const side = rng.chance(0.5) ? 1 : -1;
      leaves.push([p.x, p.y, p.ang + Math.PI / 2 + side * (0.5 + rng.next() * 0.7) + (p.end ? (k - 1) * 0.5 : 0)]);
    }
  }
  const total = leaves.length;
  for (let i = 0; i < total; i++) {
    const [x, y, a] = leaves[i];
    const len = S * (0.085 + rng.next() * 0.04);
    const depthK = 0.72 + (0.28 * i) / total;
    const under = rng.chance(0.18);
    let col = LEAF_GREENS[rng.int(LEAF_GREENS.length)];
    if (under) col = mixHex(col, 0xa8b890, 0.45);
    if (rng.chance(0.06)) col = mixHex(col, 0xb8a040, 0.5);
    col = shade(col, depthK);
    const bx = (x - S / 2) / (S * 0.5);
    const by = -(y - S * 0.5) / (S * 0.5);
    paintLeaf(cx, nx, x, y, a, len, len * 0.3, col, 'ovate', bx * 0.45 + (rng.next() - 0.5) * 0.7, by * 0.45 + (rng.next() - 0.5) * 0.7, 0.45, box);
    if ((i & 15) === 15) {
      flush(cx);
      flush(nx);
      yield;
    }
  }
  return yield* finishCard(card);
}

function* pine(key, seed) {
  const S = texSize(512);
  const card = cardCanvases(S);
  const { cx, nx, box } = card;
  const rng = new RNG(seed);
  const pts = [];
  twigs(cx, nx, rng, S * 0.5, S * 0.99, -Math.PI / 2, S * 0.4, S * 0.02, 3, 0x4a3426, pts, { box, points: 12, spread: 0.9, bend: 0.3, third: 0.8 });
  yield;
  const greens = [0x24402a, 0x2d4a2e, 0x355634, 0x3d5f36, 0x2a4632, 0x46683a];
  const buckets = greens.map(() => []);
  for (const p of pts) {
    const nn = 10;
    for (let k = 0; k < nn; k++) {
      const side = k % 2 ? 1 : -1;
      const a = p.ang + side * (0.45 + rng.next() * 0.55) - 0.15 * side;
      const len = S * (0.06 + rng.next() * 0.035) * (p.end ? 0.8 : 1) * (p.depth > 1 ? 0.6 : 1);
      const ox = p.x + (rng.next() - 0.5) * 3;
      const oy = p.y + (rng.next() - 0.5) * 3;
      box.grow(ox + Math.cos(a) * len, oy + Math.sin(a) * len, 2);
      buckets[rng.int(greens.length)].push([ox, oy, ox + Math.cos(a) * len, oy + Math.sin(a) * len]);
    }
  }
  for (let b = 0; b < greens.length; b++) {
    const tx = (rng.next() - 0.5) * 0.9;
    const ty = (rng.next() - 0.5) * 0.9 + 0.2;
    const list = buckets[b];
    for (let c0 = 0; c0 < list.length; c0 += 300) {
      for (const [ctx, style] of [[cx, css(greens[b])], [nx, ncol(tx, ty)]]) {
        ctx.strokeStyle = style;
        ctx.lineWidth = Math.max(1, S * 0.0032);
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let q = c0; q < Math.min(list.length, c0 + 300); q++) {
          ctx.moveTo(list[q][0], list[q][1]);
          ctx.lineTo(list[q][2], list[q][3]);
        }
        ctx.stroke();
      }
      flush(cx);
      flush(nx);
      yield;
    }
  }
  // fresh growth at the tips
  cx.strokeStyle = css(0x7c9a48);
  cx.lineWidth = Math.max(1, S * 0.003);
  cx.beginPath();
  for (const p of pts) {
    if (!p.end) continue;
    for (let k = 0; k < 9; k++) {
      const a = p.ang + (rng.next() - 0.5) * 1.2;
      const len = S * 0.03;
      cx.moveTo(p.x, p.y);
      cx.lineTo(p.x + Math.cos(a) * len, p.y + Math.sin(a) * len);
    }
  }
  cx.stroke();
  return yield* finishCard(card);
}

function* palmFrond(key, seed) {
  const S = texSize(512);
  const card = cardCanvases(S);
  const { cx, nx, box } = card;
  const rng = new RNG(seed);
  const p0 = [S * 0.03, S * 0.52];
  const p1 = [S * 0.5, S * 0.36];
  const p2 = [S * 0.98, S * 0.6];
  const at = (t) => [(1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0], (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]];
  const tan = (t) => Math.atan2(2 * (1 - t) * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]), 2 * (1 - t) * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]));
  const greens = [0x5a8a2c, 0x648f30, 0x6f9a36, 0x4f7d2a, 0x7aa03e];
  let count = 0;
  for (let t = 0.06; t < 0.985; t += 0.016) {
    const [x, y] = at(t);
    const a = tan(t);
    const L = S * 0.36 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.55) + S * 0.03;
    for (const side of [-1, 1]) {
      const ang = a + side * (0.75 + rng.next() * 0.2) + Math.PI / 2 + (side > 0 ? 0.25 : -0.05);
      let col = greens[rng.int(greens.length)];
      if (rng.chance(0.08)) col = mixHex(col, 0xa08a4a, 0.6);
      const len = L * (0.85 + rng.next() * 0.2);
      paintLeaf(cx, nx, x, y, ang - Math.PI, len, len * 0.045, col, 'lance', (rng.next() - 0.5) * 0.3, side * 0.25 + (rng.next() - 0.5) * 0.2, 0.7, box);
      count++;
    }
    if ((count & 15) === 0) {
      flush(cx);
      flush(nx);
      yield;
    }
  }
  // rachis on top
  for (const ctx of [cx, nx]) {
    ctx.strokeStyle = ctx === cx ? css(0x8a8a48) : ncol(0, 0.3);
    ctx.lineCap = 'round';
    ctx.lineWidth = S * 0.012;
    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.quadraticCurveTo(p1[0], p1[1], p2[0], p2[1]);
    ctx.stroke();
  }
  return yield* finishCard(card);
}

function* bambooLeaves(key, seed) {
  const S = texSize(512);
  const card = cardCanvases(S);
  const { cx, nx, box } = card;
  const rng = new RNG(seed);
  const pts = [];
  twigs(cx, nx, rng, S * 0.5, S * 0.99, -Math.PI / 2, S * 0.38, S * 0.012, 3, 0x7a8a3a, pts, { box, points: 4, spread: 1.0, bend: 0.35, third: 0.8 });
  yield;
  const greens = [0x6f9a3a, 0x7ea644, 0x5f8a32, 0x8db04a, 0x6a9440];
  let i = 0;
  for (const p of pts) {
    if (!p.end && rng.chance(0.35)) continue;
    const fan = 3 + rng.int(3);
    for (let k = 0; k < fan; k++) {
      // drooping fans: leaves hang downwards-outwards from the twig tip
      const a = Math.PI / 2 + (k - (fan - 1) / 2) * 0.35 + (rng.next() - 0.5) * 0.3 + (p.ang + Math.PI / 2) * 0.3;
      const len = S * (0.12 + rng.next() * 0.06);
      let col = greens[rng.int(greens.length)];
      if (rng.chance(0.1)) col = mixHex(col, 0xc8b05a, 0.5);
      paintLeaf(cx, nx, p.x, p.y, a + Math.PI, len, len * 0.1, shade(col, 0.8 + rng.next() * 0.25), 'lance', (rng.next() - 0.5) * 0.6, (rng.next() - 0.5) * 0.6 + 0.15, 0.4, box);
      i++;
    }
    if ((i & 15) === 0) {
      flush(cx);
      flush(nx);
      yield;
    }
  }
  return yield* finishCard(card);
}

function* sakura(key, seed) {
  const S = texSize(512);
  const card = cardCanvases(S);
  const { cx, nx, box } = card;
  const rng = new RNG(seed);
  const pts = [];
  twigs(cx, nx, rng, S * 0.5, S * 0.99, -Math.PI / 2, S * 0.38, S * 0.024, 3, 0x3a2620, pts, { box, points: 5, spread: 0.95, third: 0.7 });
  yield;
  rng.shuffle(pts);
  const r0 = S * 0.03;
  let count = 0;
  for (const p of pts) {
    const cl = 2 + rng.int(3);
    for (let k = 0; k < cl; k++) {
      const a = rng.next() * TAU;
      const d = r0 * (0.6 + rng.next() * 1.4);
      const fx = p.x + Math.cos(a) * d;
      const fy = p.y + Math.sin(a) * d;
      // pedicel
      cx.strokeStyle = css(0x7a4a3a);
      cx.lineWidth = 1;
      cx.beginPath();
      cx.moveTo(p.x, p.y);
      cx.lineTo(fx, fy);
      cx.stroke();
      const r = r0 * (0.8 + rng.next() * 0.35);
      box.grow(fx, fy, r);
      const rot = rng.next() * TAU;
      const tint = rng.next();
      const tx = (rng.next() - 0.5) * 0.8;
      const ty = (rng.next() - 0.5) * 0.8;
      for (let q = 0; q < 5; q++) {
        const pa = rot + (q / 5) * TAU;
        cx.save();
        cx.translate(fx, fy);
        cx.rotate(pa);
        const g = cx.createLinearGradient(0, 0, 0, -r);
        g.addColorStop(0, css(mixHex(0xe88aa6, 0xf6c2d0, tint)));
        g.addColorStop(0.55, css(mixHex(0xf6cfd9, 0xfbe6ec, tint)));
        g.addColorStop(1, css(mixHex(0xfdeef2, 0xffffff, tint)));
        cx.fillStyle = g;
        cx.beginPath();
        cx.moveTo(0, 0);
        cx.bezierCurveTo(r * 0.55, -r * 0.2, r * 0.6, -r * 0.9, r * 0.12, -r);
        cx.lineTo(0, -r * 0.86);
        cx.lineTo(-r * 0.12, -r);
        cx.bezierCurveTo(-r * 0.6, -r * 0.9, -r * 0.55, -r * 0.2, 0, 0);
        cx.fill();
        cx.restore();
        nx.save();
        nx.translate(fx, fy);
        nx.rotate(pa);
        nx.fillStyle = ncol(tx + Math.cos(pa - Math.PI / 2) * 0.25, ty - Math.sin(pa - Math.PI / 2) * 0.25);
        nx.beginPath();
        nx.ellipse(0, -r * 0.5, r * 0.45, r * 0.55, 0, 0, TAU);
        nx.fill();
        nx.restore();
      }
      cx.fillStyle = css(0xc8486a);
      cx.beginPath();
      cx.arc(fx, fy, r * 0.22, 0, TAU);
      cx.fill();
      cx.fillStyle = css(0xf2d060);
      for (let q = 0; q < 6; q++) {
        const sa = rng.next() * TAU;
        cx.fillRect(fx + Math.cos(sa) * r * 0.32 - 0.7, fy + Math.sin(sa) * r * 0.32 - 0.7, 1.4, 1.4);
      }
      count++;
    }
    if (rng.chance(0.18)) {
      const a = p.ang + (rng.chance(0.5) ? 1 : -1) * (0.6 + rng.next() * 0.5) + Math.PI / 2;
      const len = S * 0.05;
      paintLeaf(cx, nx, p.x, p.y, a, len, len * 0.32, mixHex(0x6b7a34, 0x9a5a3a, rng.next() * 0.6), 'young', (rng.next() - 0.5) * 0.6, (rng.next() - 0.5) * 0.6, 0.35, box);
    }
    if ((count & 7) === 0) {
      flush(cx);
      flush(nx);
      yield;
    }
  }
  return yield* finishCard(card);
}

// ---------------------------------------------------------------------------------------------
// hedge / flowerbed (tileable, painted leaves in depth layers)
// ---------------------------------------------------------------------------------------------

function* foliageSurface(seed, o) {
  const S = texSize(512);
  const c = makeCanvas(S);
  const n = makeCanvas(S);
  const dc = makeCanvas(S);
  const cx = c.getContext('2d');
  const nx = n.getContext('2d');
  const dx = dc.getContext('2d');
  cx.fillStyle = css(o.gap);
  cx.fillRect(0, 0, S, S);
  nx.fillStyle = ncol(0, 0);
  nx.fillRect(0, 0, S, S);
  dx.fillStyle = '#000';
  dx.fillRect(0, 0, S, S);
  const rng = new RNG(seed);
  const layers = o.layers;
  for (let l = 0; l < layers.length; l++) {
    const [count, colours, k] = layers[l];
    const dv = Math.round(60 + (195 * (l + 1)) / layers.length);
    const num = Math.round(count * (S / 512) * (S / 512));
    for (let i = 0; i < num; i++) {
      const x = rng.next() * S;
      const y = rng.next() * S;
      const len = S * o.len * (0.75 + rng.next() * 0.5);
      const a = rng.next() * TAU;
      const col = shade(colours[rng.int(colours.length)], k * (0.85 + rng.next() * 0.3));
      const nn = ncol((rng.next() - 0.5) * 1.2, (rng.next() - 0.5) * 1.2 + 0.15);
      wrapDraw(S, x, y, len, (xx, yy) => {
        for (const [ctx, style] of [[cx, css(col)], [nx, nn], [dx, 'rgb(' + dv + ',' + dv + ',' + dv + ')']]) {
          ctx.save();
          ctx.translate(xx, yy);
          ctx.rotate(a);
          leafShape(ctx, len, len * 0.34, 'ovate');
          ctx.fillStyle = style;
          ctx.fill();
          ctx.restore();
        }
      });
      if ((i & 63) === 63) {
        flush(cx);
        flush(nx);
        flush(dx);
        yield;
      }
    }
  }
  if (o.after) {
    const it = o.after(cx, nx, dx, S, rng);
    while (!it.next().done) {
      flush(cx);
      yield;
    }
  }
  flush(cx);
  flush(nx);
  flush(dx);
  yield;
  const D = readRGB(dx);
  const N = S * S;
  const H = new Float32Array(N);
  for (let i = 0; i < N; i++) H[i] = D[i * 4] / 255;
  const ao = yield* cavity(H, S, 4, 1.6);
  for (let i = 0; i < N; i++) ao[i] *= 0.55 + 0.45 * H[i];
  const roughnessMap = yield* ormCanvas(S, { ao, rough: o.rough, metal: 0, outSize: S / 2 });
  return { map: c, normalMap: n, roughnessMap, meta: { tile: o.tile, kind: 'foliage' } };
}

function* hedge(key, seed) {
  return yield* foliageSurface(seed, {
    gap: 0x0d170b,
    len: 0.045,
    rough: 0.78,
    tile: 1.2,
    layers: [
      [700, [0x1f3a1a, 0x23411c, 0x1a3317], 0.7],
      [600, [0x2d5222, 0x355c26, 0x2a4a20], 0.85],
      [480, [0x3f6a2a, 0x4a7530, 0x3a6228], 1],
      [320, [0x55843a, 0x5f8f3e, 0x6a9a44], 1.05],
    ],
  });
}

const FLOWER_COLS = [0xd8303a, 0xf2c41d, 0xf4f0e8, 0x7a4ab0, 0xf08ab0, 0xf08a2a];

function* flowers(key, seed) {
  return yield* foliageSurface(seed, {
    gap: 0x2a2416,
    len: 0.035,
    rough: 0.75,
    tile: 1.5,
    layers: [
      [500, [0x2d5222, 0x355c26], 0.8],
      [450, [0x4a7530, 0x55843a, 0x3f6a2a], 1],
    ],
    *after(cx, nx, dx, S, rng) {
      const patch = yield* fbm(S, { period: 3, octaves: 2, seed: rng.int(1e6) });
      for (let i = 0; i < Math.round(420 * (S / 512) * (S / 512)); i++) {
        const x = rng.next() * S;
        const y = rng.next() * S;
        const pi = Math.floor(clamp01(patch[(y | 0) * S + (x | 0)]) * FLOWER_COLS.length * 0.999);
        const col = FLOWER_COLS[rng.chance(0.85) ? pi : rng.int(FLOWER_COLS.length)];
        const r = S * (0.009 + rng.next() * 0.007);
        const rot = rng.next() * TAU;
        wrapDraw(S, x, y, r * 2, (xx, yy) => {
          for (let q = 0; q < 5; q++) {
            const a = rot + (q / 5) * TAU;
            const px = xx + Math.cos(a) * r * 0.6;
            const py = yy + Math.sin(a) * r * 0.6;
            cx.fillStyle = css(shade(col, 0.9 + (q % 2) * 0.12));
            cx.beginPath();
            cx.arc(px, py, r * 0.55, 0, TAU);
            cx.fill();
            dx.fillStyle = '#fff';
            dx.beginPath();
            dx.arc(px, py, r * 0.55, 0, TAU);
            dx.fill();
            nx.fillStyle = ncol(Math.cos(a) * 0.35, -Math.sin(a) * 0.35);
            nx.beginPath();
            nx.arc(px, py, r * 0.55, 0, TAU);
            nx.fill();
          }
          cx.fillStyle = col === 0xf2c41d ? '#8a4a12' : '#f2d040';
          cx.beginPath();
          cx.arc(xx, yy, r * 0.3, 0, TAU);
          cx.fill();
        });
        if ((i & 63) === 63) yield;
      }
    },
  });
}

// ---------------------------------------------------------------------------------------------
// fabric, rubber, plastic, chrome, car paint
// ---------------------------------------------------------------------------------------------

function* fabric(key, seed) {
  const S = texSize(512);
  const N = S * S;
  const tw = Math.max(2, Math.round(S / 128));
  const slub = yield* fbm(S, { period: 64, periodY: 2, octaves: 2, seed });
  const slub2 = yield* fbm(S, { period: 2, periodY: 64, octaves: 2, seed: seed + 1 });
  const fuzz = yield* fbm(S, { period: 64, octaves: 2, seed: seed + 2 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    const iy = Math.floor(y / tw);
    const fy = (y % tw + 0.5) / tw;
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const ix = Math.floor(x / tw);
      const fx = (x % tw + 0.5) / tw;
      const warpTop = (ix + iy) % 4 < 2; // 2/2 twill
      const h = warpTop ? 0.55 + 0.45 * Math.sin(Math.PI * fx) : 0.55 + 0.45 * Math.sin(Math.PI * fy);
      const thread = warpTop ? slub[i] : slub2[i];
      H[i] = h * 0.8 + fuzz[i] * 0.2;
      const v = 222 + (h - 0.75) * 40 + (thread - 0.5) * 22 + (white(i, seed) - 0.5) * 8;
      const j = i * 4;
      d[j] = v;
      d[j + 1] = v;
      d[j + 2] = v - 2;
      d[j + 3] = 255;
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 2.2, rough: 0.92, aoK: 1, ormSize: S / 4, meta: { tile: 0.25, kind: 'fabric', tintable: true } });
}

function* tread(key, seed) {
  // u across the tread (0..1 = full width, shoulders at the edges), v around the tyre (wraps)
  const S = texSize(512);
  const N = S * S;
  const scuff = yield* fbm(S, { period: 16, octaves: 3, seed });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  const S2 = new Slicer();
  const pitch = 16;
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const i = y * S + x;
      let h = 1;
      // circumferential grooves
      for (const gu of [0.22, 0.5, 0.78]) if (Math.abs(u - gu) < 0.028) h = 0;
      // shoulder lateral grooves (angled), centre-rib sipes (chevron)
      if (h > 0) {
        if (u < 0.22 || u > 0.78) {
          const sh = u < 0.22 ? 0.22 - u : u - 0.78;
          const ph = (v * pitch + sh * 1.6) % 1;
          if (ph < 0.16) h = 0;
        } else {
          const cu = Math.abs(u - 0.5);
          const ph = (v * pitch * 1.5 + cu * 2.2) % 1;
          if (ph < 0.05) h = 0.35;
        }
      }
      const edge = Math.min(u, 1 - u);
      if (edge < 0.03) h *= edge / 0.03;
      H[i] = h * 0.9 + scuff[i] * 0.1;
      const j = i * 4;
      const top = h > 0.5 ? 1 : 0;
      const val = (top ? 36 + (scuff[i] - 0.5) * 14 : 20) + (white(i, seed) - 0.5) * 5;
      d[j] = val;
      d[j + 1] = val;
      d[j + 2] = val + 1;
      d[j + 3] = 255;
      R[i] = top ? 0.78 + (scuff[i] - 0.5) * 0.1 : 0.92;
    }
    if (S2.due()) yield;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 6, rough: R, aoK: 2, ormSize: S / 2, meta: { kind: 'tread', across: 'u', around: 'v' } });
}

function* sidewall(key, seed) {
  // u around the circumference (wraps), v from rim (0) to tread edge (1); lettering raised
  const W = texSize(1024);
  const Hh = W / 4;
  const c = makeCanvas(W, Hh);
  const hc = makeCanvas(W, Hh);
  const oc = makeCanvas(W, Hh);
  const cx = c.getContext('2d');
  const hx = hc.getContext('2d');
  const ox = oc.getContext('2d');
  const rng = new RNG(seed);
  cx.fillStyle = '#1c1c1e';
  cx.fillRect(0, 0, W, Hh);
  hx.fillStyle = 'rgb(110,110,110)';
  hx.fillRect(0, 0, W, Hh);
  ox.fillStyle = 'rgb(255,' + Math.round(0.86 * 255) + ',0)';
  ox.fillRect(0, 0, W, Hh);
  // concentric rim ridges + tread shoulder band
  for (let k = 0; k < 4; k++) {
    const y = Hh * (0.05 + k * 0.035);
    cx.fillStyle = '#161618';
    cx.fillRect(0, y, W, Hh * 0.012);
    hx.fillStyle = 'rgb(150,150,150)';
    hx.fillRect(0, y, W, Hh * 0.012);
  }
  hx.fillStyle = 'rgb(170,170,170)';
  hx.fillRect(0, Hh * 0.9, W, Hh * 0.1);
  cx.fillStyle = '#222224';
  cx.fillRect(0, Hh * 0.9, W, Hh * 0.1);
  flush(cx);
  yield;
  const texts = [['MUGEN TYRE', 0.5, 0.36, 0.22], ['RADIAL  TUBELESS  205/55 R16 91V', 0.5, 0.7, 0.09]];
  for (let rep = 0; rep < 2; rep++) {
    const x0 = (rep * W) / 2;
    for (const [t, cxr, cy, hgt] of texts) {
      cx.fillStyle = '#2e2e31';
      fillTextFit(cx, t, x0 + (W / 2) * cxr, Hh * cy, W * 0.4, Hh * hgt, { family: FONT_LATIN, weight: '800' });
      hx.fillStyle = 'rgb(200,200,200)';
      fillTextFit(hx, t, x0 + (W / 2) * cxr, Hh * cy, W * 0.4, Hh * hgt, { family: FONT_LATIN, weight: '800' });
      ox.fillStyle = 'rgb(255,' + Math.round(0.7 * 255) + ',0)';
      fillTextFit(ox, t, x0 + (W / 2) * cxr, Hh * cy, W * 0.4, Hh * hgt, { family: FONT_LATIN, weight: '800' });
    }
    cx.fillStyle = '#2a2a2c';
    fillTextFit(cx, 'DOT MC7K ' + (1000 + rng.int(8999)), x0 + W * 0.42, Hh * 0.8, W * 0.12, Hh * 0.05, { family: FONT_LATIN, weight: '600' });
    flush(cx);
    flush(hx);
    yield;
  }
  // fine moulding texture
  for (let i = 0; i < W * 2; i++) {
    cx.fillStyle = 'rgba(255,255,255,' + rng.next() * 0.03 + ')';
    cx.fillRect(rng.next() * W, rng.next() * Hh, 1, 1);
  }
  flush(cx);
  yield;
  const normalMap = yield* rectNormal(hc, 2.5);
  return { map: c, normalMap, roughnessMap: oc, meta: { kind: 'sidewall', around: 'u', radial: 'v', aspect: 4 } };
}

function* plastic(key, seed) {
  const S = texSize(256);
  const N = S * S;
  const st = yield* fbm(S, { period: 48, octaves: 2, seed });
  const mo = yield* fbm(S, { period: 4, octaves: 3, seed: seed + 1 });
  const img = newImg(S);
  const d = img.data;
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const v = 228 + (mo[i] - 0.5) * 8 + (st[i] - 0.5) * 6;
    const j = i * 4;
    d[j] = v;
    d[j + 1] = v;
    d[j + 2] = v;
    d[j + 3] = 255;
    R[i] = 0.42 + (st[i] - 0.5) * 0.12 + (mo[i] - 0.5) * 0.1;
  }
  return yield* surfaceOut({ size: S, img, H: st, normal: 1.1, rough: R, aoK: 0, ormSize: S / 2, meta: { tile: 0.3, kind: 'material', tintable: true } });
}

function* chrome(key, seed) {
  const S = texSize(256);
  const N = S * S;
  const ov = makeCanvas(S);
  const ox = ov.getContext('2d');
  ox.fillStyle = '#000';
  ox.fillRect(0, 0, S, S);
  const rng = new RNG(seed);
  // micro scratches + faint polishing swirls
  ox.strokeStyle = 'rgba(255,255,255,0.55)';
  ox.lineWidth = 0.6;
  ox.beginPath();
  for (let i = 0; i < 160; i++) {
    const x = rng.next() * S;
    const y = rng.next() * S;
    const a = rng.next() * TAU;
    const l = S * (0.02 + rng.next() * 0.12);
    ox.moveTo(x, y);
    ox.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
  }
  ox.stroke();
  ox.strokeStyle = 'rgba(255,255,255,0.18)';
  for (let i = 0; i < 40; i++) {
    ox.beginPath();
    ox.arc(rng.next() * S, rng.next() * S, S * (0.05 + rng.next() * 0.2), rng.next() * TAU, rng.next() * TAU + 1);
    ox.stroke();
  }
  flush(ox);
  yield;
  const L = readRGB(ox);
  // smudges / dried water spots: soft patches of higher roughness and a slightly duller tone
  const smudge = yield* fbm(S, { period: 4, octaves: 4, seed: seed + 5 });
  const img = newImg(S);
  const d = img.data;
  const H = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = L[i * 4] / 255;
    const m = sstep(0.5, 0.72, smudge[i]);
    const j = i * 4;
    d[j] = 236 - s * 10 - m * 14;
    d[j + 1] = 240 - s * 10 - m * 13;
    d[j + 2] = 244 - s * 8 - m * 11;
    d[j + 3] = 255;
    H[i] = 0.5 - s * 0.12;
    R[i] = 0.05 + s * 0.16 + m * 0.16;
  }
  return yield* surfaceOut({ size: S, img, H, normal: 0.8, rough: R, metal: 1, aoK: 0, ormSize: S / 2, meta: { tile: 0.4, kind: 'material' } });
}

function* carPaint(key, seed) {
  // near-white (tinted by the material colour); the normal map carries metallic flakes
  const S = texSize(256);
  const N = S * S;
  const peel = yield* fbm(S, { period: 12, octaves: 2, seed });
  const img = newImg(S);
  const d = img.data;
  const R = new Float32Array(N);
  const nc = makeCanvas(S);
  const nctx = nc.getContext('2d');
  const nimg = nctx.createImageData(S, S);
  const nd = nimg.data;
  const S2 = new Slicer();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const fl = white((x >> 1) * 7919 + (y >> 1) * 104729, seed);
      const fl2 = white((x >> 1) * 15485863 + (y >> 1) * 32452843, seed + 9);
      const big = fl > 0.82 ? 2.2 : 1;
      // orange peel (very low slope) + per-flake tilt
      const px = (peel[(y * S + ((x + 1) % S))] - peel[i]) * 1.5;
      const py = (peel[((y + 1) % S) * S + x] - peel[i]) * 1.5;
      const tx = (fl - 0.5) * 0.22 * big - px;
      const ty = (fl2 - 0.5) * 0.22 * big + py;
      const inv = 1 / Math.sqrt(tx * tx + ty * ty + 1);
      const j = i * 4;
      nd[j] = (tx * inv * 0.5 + 0.5) * 255;
      nd[j + 1] = (ty * inv * 0.5 + 0.5) * 255;
      nd[j + 2] = (inv * 0.5 + 0.5) * 255;
      nd[j + 3] = 255;
      const v = 244 + (fl - 0.5) * 6;
      d[j] = v;
      d[j + 1] = v;
      d[j + 2] = v;
      d[j + 3] = 255;
      R[i] = 0.3 + (fl - 0.5) * 0.1;
    }
    if (S2.due()) yield;
  }
  nctx.putImageData(nimg, 0, 0);
  const roughnessMap = yield* ormCanvas(S, { ao: 1, rough: R, metal: 0.4, outSize: S });
  return { map: imgCanvas(img), normalMap: nc, roughnessMap, meta: { tile: 0.25, kind: 'material', tintable: true, flakes: true } };
}

// ---------------------------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------------------------

const D = (gen, base, extra) => Object.assign({ gen, base, maps: 'nr' }, extra || null);
const LEAF = (gen, base, type, extra) => Object.assign({ gen, base, baseAlpha: 0, maps: 'n', alpha: true, dataMap: true, clamp: true, meta: { kind: 'leaves', type, aspect: 1, alphaTest: 0.45 } }, extra || null);

export const NATURE = {
  bark: D(barkBroad, 0x56483a, { rough: 0.9, meta: { tile: 1.2, kind: 'bark' } }),
  bark_pine: D(barkPine, 0x5a3a28, { rough: 0.88, meta: { tile: 1.4, kind: 'bark' } }),
  bark_birch: D(barkBirch, 0xd8d2c6, { rough: 0.7, meta: { tile: 1, kind: 'bark' } }),
  bark_palm: D(barkPalm, 0x7a6650, { rough: 0.9, meta: { tile: 1, kind: 'bark' } }),
  bark_sakura: D(barkSakura, 0x4e3430, { rough: 0.6, meta: { tile: 1, kind: 'bark' } }),
  bamboo: D(bamboo, 0x6a8f3a, { rough: 0.4, meta: { tile: 0.35, kind: 'bark' } }),
  leaves_1: LEAF(broadleaf, 0x4a7530, 'broadleaf'),
  leaves_2: LEAF(pine, 0x2d4a2e, 'pine'),
  leaves_3: LEAF(palmFrond, 0x648f30, 'palm', { meta: { kind: 'leaves', type: 'palm', aspect: 1, alphaTest: 0.45, stem: 'left' } }),
  leaves_4: LEAF(bambooLeaves, 0x7ea644, 'bamboo'),
  leaves_5: LEAF(sakura, 0xf6cfd9, 'sakura'),
  hedge: D(hedge, 0x2f5222, { rough: 0.8, meta: { tile: 1.2, kind: 'foliage' } }),
  flowers: D(flowers, 0x4a6a30, { rough: 0.78, meta: { tile: 1.5, kind: 'foliage' } }),
  fabric: D(fabric, 0xdedede, { rough: 0.92, meta: { tile: 0.25, kind: 'fabric', tintable: true } }),
  rubber: D(tread, 0x1e1e20, { rough: 0.85, meta: { kind: 'tread' } }),
  tyre_sidewall: D(sidewall, 0x1c1c1e, { rough: 0.86, clamp: false, meta: { kind: 'sidewall', aspect: 4 } }),
  plastic: D(plastic, 0xe4e4e4, { rough: 0.42, meta: { tile: 0.3, kind: 'material', tintable: true } }),
  chrome: D(chrome, 0xeef1f4, { rough: 0.08, metal: 1, meta: { tile: 0.4, kind: 'material' } }),
  car_paint: D(carPaint, 0xf4f4f4, { rough: 0.3, metal: 0.4, meta: { tile: 0.25, kind: 'material', tintable: true, flakes: true } }),
};
