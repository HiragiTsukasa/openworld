// MUGEN CITY — procedural vegetation models (helper of G.vegetation, module `veg`).
//
// Every model is one BufferGeometry (position, normal, uv, color) in the shared atlas
// (veg_tex.js): bark tubes use the strip wrap encoding, foliage uses leaf cards with spherical
// "crown" normals (soft volumetric lighting, no back-face darkening) and vertex AO. Local
// origin = tree base, +Y up, local y = height above the base (wind weighting).
//   geometry(speciesIndex, variant, lod) → BufferGeometry (cached; lod 0 near, 1 mid)
//   rockGeometry(variant, lod) → BufferGeometry for the rock material
// Triangle budgets: near trees ≈ 150–450, mid trees ≈ 20–60, plants ≈ 8–120.

import * as THREE from 'three';
import { RNG, simplex3 } from '../core/rng.js';
import { cell, strip, STRIP_TILE } from './veg_tex.js';
import { SPECIES } from './veg_species.js';

// ------------------------------------------------------------------------------------------------
// tiny vector helpers (arrays [x, y, z])
// ------------------------------------------------------------------------------------------------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len3(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const UP = [0, 1, 0];
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

function randDir(rng, yMin = -1, yMax = 1) {
  const y = yMin + (yMax - yMin) * rng.next();
  const a = rng.next() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  return [Math.cos(a) * r, y, Math.sin(a) * r];
}

/** quadratic bezier */
function bez(a, b, c, t) {
  const u = 1 - t;
  return [u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1], u * u * a[2] + 2 * u * t * b[2] + t * t * c[2]];
}

// ------------------------------------------------------------------------------------------------
// geometry builder
// ------------------------------------------------------------------------------------------------
class GB {
  constructor() {
    this.p = [];
    this.n = [];
    this.u = [];
    this.c = [];
    this.i = [];
  }
  get nv() {
    return this.p.length / 3;
  }
  v(p, n, u, v, c) {
    this.p.push(p[0], p[1], p[2]);
    this.n.push(n[0], n[1], n[2]);
    this.u.push(u, v);
    this.c.push(c[0], c[1], c[2]);
    return this.nv - 1;
  }
  tri(a, b, c) {
    this.i.push(a, b, c);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.nv > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * tube(g, pts [[x,y,z,r]], sides, stripName, col [r,g,b], {ao, cap})
 * Bark UVs: u = strip*16 + tiles around, v = 2 + metres / STRIP_TILE (wrapped in the shader).
 */
function tube(g, pts, sides, stripName, col, o = {}) {
  const si = strip(stripName);
  const tile = STRIP_TILE[stripName] || 2.4;
  const around = Math.max(1, Math.round((2 * Math.PI * pts[0][3]) / (tile * 0.5)));
  let nPrev = null;
  let acc = 0;
  const base = g.nv;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const t = norm(sub(b, a));
    if (k > 0) acc += len3(sub(p, pts[k - 1]));
    let n;
    if (!nPrev) n = norm(cross(t, Math.abs(t[1]) > 0.9 ? [1, 0, 0] : UP));
    else n = norm(sub(nPrev, mul(t, dot(nPrev, t))));
    nPrev = n;
    const bn = cross(t, n);
    const ao = o.ao === false ? 1 : 0.55 + 0.45 * clamp01(p[1] / 1.6);
    const cc = [col[0] * ao, col[1] * ao, col[2] * ao];
    for (let j = 0; j <= sides; j++) {
      const th = (j / sides) * Math.PI * 2;
      const d = add(mul(n, Math.cos(th)), mul(bn, Math.sin(th)));
      g.v(add(p, mul(d, p[3])), d, si * 16 + (j / sides) * around, 2 + acc / tile, cc);
    }
  }
  const row = sides + 1;
  for (let k = 0; k < pts.length - 1; k++) {
    for (let j = 0; j < sides; j++) {
      const a = base + k * row + j, b = a + 1, c = a + row, d = c + 1;
      g.tri(a, b, c);
      g.tri(b, d, c);
    }
  }
  if (o.cap) {
    const last = pts[pts.length - 1];
    const t = norm(sub(last, pts[pts.length - 2]));
    const tip = add(last, mul(t, last[3] * 0.6));
    const ci = g.v(tip, t, si * 16 + 0.5, 2 + (acc + last[3]) / tile, col);
    const r0 = base + (pts.length - 1) * row;
    for (let j = 0; j < sides; j++) g.tri(r0 + j, r0 + j + 1, ci);
  }
}

/**
 * card(g, base, L, W, len, wid, cellName, mode, ctr, tint, o)
 * mode 'b' bottom-attached (length along +v), 'l' left-attached (length along +u, palm fronds),
 * 't' top-attached (hanging, length along −v). o: {segs, droop, ao, nup, flat}
 */
function card(g, base, L, W, len, wid, cellName, mode, ctr, tint, o = {}) {
  const [u0, v0, u1, v1] = cell(cellName);
  const segs = o.segs || 1;
  const droop = o.droop || 0;
  const nup = o.nup === undefined ? 0.3 : o.nup;
  const R = o.R || 3;
  const first = g.nv;
  let p = base;
  const pts = [p];
  for (let k = 1; k <= segs; k++) {
    const d = norm(add(L, [0, -droop * (k / segs), 0]));
    p = add(p, mul(d, len / segs));
    pts.push(p);
  }
  for (let k = 0; k <= segs; k++) {
    const t = k / segs;
    for (let s = 0; s <= 1; s++) {
      const pos = add(pts[k], mul(W, (s - 0.5) * wid));
      let n;
      if (o.flat) n = o.flat;
      else {
        const rel = sub(pos, ctr);
        n = norm(add(norm(rel), [0, nup, 0]));
      }
      let ao = 1;
      if (o.ao !== false) {
        const rel = sub(pos, ctr);
        ao = 0.4 + 0.6 * clamp01((len3(rel) / R) * 0.72 + (rel[1] / R) * 0.28 + 0.12);
      }
      const c = [tint[0] * ao, tint[1] * ao, tint[2] * ao];
      let u, v;
      if (mode === 'l') {
        u = u0 + (u1 - u0) * t;
        v = v0 + (v1 - v0) * s;
      } else if (mode === 't') {
        u = u0 + (u1 - u0) * s;
        v = v1 - (v1 - v0) * t;
      } else {
        u = u0 + (u1 - u0) * s;
        v = v0 + (v1 - v0) * t;
      }
      g.v(pos, n, u, v, c);
    }
  }
  for (let k = 0; k < segs; k++) {
    const a = first + k * 2;
    g.tri(a, a + 1, a + 2);
    g.tri(a + 1, a + 3, a + 2);
  }
}

/** crossed vertical cards around the origin (ground plants) */
function crossed(g, n, h, w, cellName, tint, rng, o = {}) {
  const ctr = [0, h * 0.35, 0];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI + (rng ? rng.next() * 0.3 : 0);
    const W = [Math.cos(a), 0, Math.sin(a)];
    const tilt = o.tilt || 0;
    const L = norm([W[2] * tilt, 1, -W[0] * tilt]);
    const off = o.off ? mul([rng.next() - 0.5, 0, rng.next() - 0.5], o.off) : [0, 0, 0];
    card(g, off, L, W, h, w, cellName, 'b', ctr, tint, { R: h, nup: 0.8, ao: o.ao });
  }
}

/** leaf-card crown inside an ellipsoid (broadleaf style) */
function crown(g, rng, o) {
  const ctr = o.ctr;
  const R = Math.max(o.rx, o.ry);
  for (let i = 0; i < o.n; i++) {
    const d = randDir(rng, o.yMin === undefined ? -0.6 : o.yMin, 1);
    const rad = o.shell ? 0.8 + 0.2 * rng.next() : 0.5 + 0.5 * Math.sqrt(rng.next());
    const p = [ctr[0] + d[0] * o.rx * rad, ctr[1] + d[1] * o.ry * rad, ctr[2] + d[2] * o.rx * rad];
    const L = norm(add(add(d, [0, o.up === undefined ? 0.7 : o.up, 0]), [(rng.next() - 0.5) * 0.7, (rng.next() - 0.5) * 0.4, (rng.next() - 0.5) * 0.7]));
    const W = norm(cross(L, randDir(rng)));
    const len = o.len * (0.8 + rng.next() * 0.4);
    const base = sub(p, mul(L, len * 0.42));
    const tint = o.tint2 && rng.next() < 0.35 ? o.tint2 : o.tint;
    card(g, base, L, W, len, len * (o.aspect || 1), o.cell, 'b', ctr, tint, { R });
  }
}

const BARK = [0.92, 0.88, 0.84];

// ------------------------------------------------------------------------------------------------
// tree recipes: (g, rng, variant, lod)
// ------------------------------------------------------------------------------------------------
function trunkPts(h, r0, r1, lean, n, wob, rng) {
  const pts = [];
  const top = [lean[0], h, lean[1]];
  const mid = [lean[0] * 0.3 + (rng.next() - 0.5) * wob, h * 0.5, lean[1] * 0.3 + (rng.next() - 0.5) * wob];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const p = bez([0, 0, 0], mid, top, t);
    // root flare
    const r = r0 + (r1 - r0) * t + (t < 0.12 ? (0.12 - t) * r0 * 3.2 : 0);
    pts.push([p[0], p[1], p[2], r]);
  }
  return pts;
}

function branches(g, rng, from, count, o) {
  const tips = [];
  for (let i = 0; i < count; i++) {
    const az = (i / count) * Math.PI * 2 + rng.next() * 0.8;
    const el = o.elMin + (o.elMax - o.elMin) * rng.next();
    const dir = [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)];
    const y0 = from[1] + (o.spread || 0) * rng.next();
    const p0 = [from[0], y0, from[2]];
    const l = o.len * (0.75 + rng.next() * 0.5);
    const p2 = add(p0, mul(dir, l));
    const p1 = add(add(p0, mul(dir, l * 0.5)), [0, (o.arch || 0.4) * l * 0.25, 0]);
    const pts = [];
    const segs = o.segs || 3;
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const p = bez(p0, p1, p2, t);
      pts.push([p[0], p[1], p[2], o.r0 + (o.r1 - o.r0) * t]);
    }
    if (o.sides) tube(g, pts, o.sides, o.strip || 'bark', o.col || BARK, { ao: false });
    tips.push(p2);
  }
  return tips;
}

const TREES = {
  broad(g, rng, v, lod) {
    const P = v === 0 ? { fork: 3.3, R: 4.3, ry: 3.1, cy: 7.3, n: 40, r: 0.34 } : { fork: 2.7, R: 3.7, ry: 3.4, cy: 7.0, n: 46, r: 0.3 };
    const lean = [(rng.next() - 0.5) * 0.6, (rng.next() - 0.5) * 0.6];
    tube(g, trunkPts(P.fork + 1.6, P.r, P.r * 0.55, lean, lod ? 2 : 5, 0.25, rng), lod ? 5 : 8, 'bark', BARK);
    if (!lod) branches(g, rng, [lean[0] * 0.8, P.fork, lean[1] * 0.8], 5, { elMin: 0.45, elMax: 1.0, len: P.R * 0.95, r0: P.r * 0.5, r1: 0.05, sides: 5, spread: 1.4 });
    const ctr = [lean[0], P.cy, lean[1]];
    crown(g, rng, { ctr, rx: P.R, ry: P.ry, n: lod ? 12 : P.n, len: lod ? 3.9 : 2.5, cell: 'broad', tint: [1, 1, 1], tint2: [0.86, 0.95, 0.8], shell: !!lod, yMin: -0.45 });
  },
  birch(g, rng, v, lod) {
    const lean = [(rng.next() - 0.5) * 0.5, (rng.next() - 0.5) * 0.5];
    tube(g, trunkPts(11.5, 0.2, 0.07, lean, lod ? 2 : 6, 0.3, rng), lod ? 4 : 7, 'bark_birch', [1, 1, 1]);
    if (!lod) branches(g, rng, [lean[0] * 0.4, 5.5, lean[1] * 0.4], 5, { elMin: 0.5, elMax: 1.0, len: 2.4, r0: 0.07, r1: 0.02, sides: 4, spread: 4, strip: 'bark_birch', col: [1, 1, 1] });
    crown(g, rng, { ctr: [lean[0] * 0.8, 8.4, lean[1] * 0.8], rx: 2.6, ry: 3.6, n: lod ? 10 : 32, len: lod ? 3.2 : 2.1, cell: 'broad', tint: [1.08, 1.14, 0.82], tint2: [1.15, 1.12, 0.7], shell: !!lod, yMin: -0.7 });
  },
  sakura(g, rng, v, lod) {
    const P = v === 0 ? { fork: 1.9, R: 4.8, ry: 2.1, cy: 4.9, n: 46 } : { fork: 2.2, R: 3.7, ry: 2.6, cy: 5.2, n: 42 };
    const lean = [(rng.next() - 0.5) * 0.8, (rng.next() - 0.5) * 0.8];
    tube(g, trunkPts(P.fork + 0.6, 0.32, 0.22, lean, lod ? 2 : 4, 0.3, rng), lod ? 5 : 8, 'bark_sakura', BARK);
    branches(g, rng, [lean[0], P.fork, lean[1]], lod ? 3 : 6, { elMin: 0.25, elMax: 0.75, len: P.R * 0.9, r0: 0.16, r1: 0.04, sides: lod ? 3 : 5, spread: 0.6, strip: 'bark_sakura', arch: 0.9 });
    crown(g, rng, { ctr: [lean[0], P.cy, lean[1]], rx: P.R, ry: P.ry, n: lod ? 12 : P.n, len: lod ? 3.6 : 2.3, cell: 'sakura', tint: [1.12, 0.9, 0.86], tint2: [1.16, 0.86, 0.84], shell: !!lod, yMin: -0.5, up: 0.5 });
  },
  maple(g, rng, v, lod) {
    const lean = [(rng.next() - 0.5) * 0.7, (rng.next() - 0.5) * 0.7];
    tube(g, trunkPts(3.2, 0.22, 0.12, lean, lod ? 2 : 4, 0.3, rng), lod ? 4 : 7, 'bark', [0.8, 0.78, 0.76]);
    if (!lod) branches(g, rng, [lean[0], 2.0, lean[1]], 4, { elMin: 0.6, elMax: 1.1, len: 3.0, r0: 0.11, r1: 0.03, sides: 4, spread: 1.2, col: [0.8, 0.78, 0.76] });
    const R = v === 0 ? 3.5 : 2.9;
    crown(g, rng, { ctr: [lean[0], 5.4, lean[1]], rx: R, ry: v === 0 ? 2.6 : 2.2, n: lod ? 11 : 38, len: lod ? 3.2 : 2.0, cell: 'maple', tint: [1, 1, 1], tint2: [1.0, 1.15, 0.6], shell: !!lod, yMin: -0.5, up: v ? 0.35 : 0.6 });
  },
  cedar(g, rng, v, lod) {
    const H = v === 0 ? 21 : 16.5;
    const y0 = v === 0 ? 5 : 3.6;
    const Rb = v === 0 ? 3.1 : 2.6;
    const lean = [(rng.next() - 0.5) * 0.4, (rng.next() - 0.5) * 0.4];
    tube(g, trunkPts(H, 0.38, 0.05, lean, lod ? 2 : 6, 0.1, rng), lod ? 4 : 7, 'bark', [1.0, 0.8, 0.68]);
    const tint = [0.62, 0.8, 0.62];
    const tint2 = [0.55, 0.72, 0.6];
    const levels = lod ? 4 : 13;
    const per = lod ? 4 : 5;
    for (let l = 0; l < levels; l++) {
      const t = (l + rng.next() * 0.3) / levels;
      const y = y0 + (H - 1.2 - y0) * t;
      const r = Rb * Math.pow(1 - t, 0.85) + 0.35;
      const tp = [lean[0] * (y / H), y, lean[1] * (y / H)];
      for (let k = 0; k < per; k++) {
        const az = ((k + (l % 2) * 0.5) / per) * Math.PI * 2 + rng.next() * 0.4;
        const out = [Math.cos(az), 0, Math.sin(az)];
        const L = norm(add(out, [0, -0.1 + 0.55 * t + (lod ? 0.25 : 0), 0]));
        const W = norm(cross(L, UP));
        const ln = (lod ? 1.35 : 1.05) * (r * 1.05 + 0.5);
        card(g, add(tp, mul(out, 0.15)), L, W, ln, ln * (lod ? 1.1 : 0.95), 'pine', 'b', [tp[0], y + 0.6, tp[2]], rng.next() < 0.4 ? tint2 : tint, { R: r + 0.8, nup: 0.5 });
      }
    }
    // tip
    const tip = [lean[0], H - 1.6, lean[1]];
    card(g, tip, [0, 1, 0], [1, 0, 0], 2.2, 1.4, 'pine', 'b', [tip[0], H - 2.5, tip[2]], tint, { R: 1.5 });
    card(g, tip, [0, 1, 0], [0, 0, 1], 2.2, 1.4, 'pine', 'b', [tip[0], H - 2.5, tip[2]], tint, { R: 1.5 });
  },
  pine(g, rng, v, lod) {
    const tint = [0.82, 0.95, 0.8];
    let top, pts;
    if (v === 0) {
      // coastal black pine: leaning, crooked
      const az = rng.next() * Math.PI * 2;
      top = [Math.cos(az) * 2.6, 8.6, Math.sin(az) * 2.6];
      const mid = [Math.cos(az + 0.9) * 0.9, 4.4, Math.sin(az + 0.9) * 0.9];
      pts = [];
      const n = lod ? 2 : 6;
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const p = bez([0, 0, 0], mid, top, t);
        pts.push([p[0], p[1], p[2], 0.3 - 0.21 * t + (t < 0.1 ? (0.1 - t) * 1.2 : 0)]);
      }
    } else {
      top = [(rng.next() - 0.5) * 0.8, 9.2, (rng.next() - 0.5) * 0.8];
      pts = trunkPts(9.2, 0.28, 0.1, [top[0], top[2]], lod ? 2 : 6, 0.5, rng);
    }
    tube(g, pts, lod ? 4 : 7, 'bark_pine', BARK);
    // pads: flat clouds of needles at the ends of side branches
    const pads = [];
    const nb = v === 0 ? 4 : 5;
    for (let i = 0; i < nb; i++) {
      const t = (v === 0 ? 0.45 : 0.55) + (0.45 * i) / nb;
      const k = Math.min(pts.length - 2, Math.floor(t * (pts.length - 1)));
      const tp = lerp3(pts[k], pts[k + 1], t * (pts.length - 1) - k);
      const az = (i / nb) * Math.PI * 2 * 1.37 + rng.next();
      const l = (v === 0 ? 2.4 : 3.2) * (1 - t * 0.45) + rng.next() * 0.6;
      const end = add(tp, [Math.cos(az) * l, 0.4 + rng.next() * 0.6, Math.sin(az) * l]);
      if (!lod) tube(g, [[tp[0], tp[1], tp[2], 0.09], [(tp[0] + end[0]) / 2, (tp[1] + end[1]) / 2 + 0.3, (tp[2] + end[2]) / 2, 0.06], [end[0], end[1], end[2], 0.03]], 4, 'bark_pine', BARK, { ao: false });
      pads.push([end, 1.6 + (1 - t) * 0.6]);
    }
    pads.push([add(top, [0, 0.3, 0]), v === 0 ? 2.1 : 2.6]);
    for (const [c, r] of pads) {
      const per = lod ? 3 : 7;
      for (let k = 0; k < per; k++) {
        const az = (k / per) * Math.PI * 2 + rng.next() * 0.5;
        const out = [Math.cos(az), 0, Math.sin(az)];
        const L = norm(add(out, [0, lod ? 0.55 : 0.32 + rng.next() * 0.3, 0]));
        const W = norm(cross(L, UP));
        const ln = r * (lod ? 1.35 : 1.0);
        card(g, sub(c, mul(out, r * 0.35)), L, W, ln, ln * 1.05, 'pine', 'b', [c[0], c[1] - 0.9, c[2]], tint, { R: r + 0.5, nup: 0.6 });
      }
      if (!lod) card(g, sub(c, [0, 0.2, 0]), [0, 1, 0], [1, 0, 0], r * 0.9, r * 1.2, 'pine', 'b', [c[0], c[1] - 0.9, c[2]], tint, { R: r + 0.5 });
    }
  },
  palm(g, rng, v, lod) {
    const az = rng.next() * Math.PI * 2;
    const lean = v === 0 ? 2.4 : 0.6;
    const H = v === 0 ? 9.6 : 12;
    const top = [Math.cos(az) * lean, H, Math.sin(az) * lean];
    const mid = [Math.cos(az) * lean * 0.15, H * 0.5, Math.sin(az) * lean * 0.15];
    const pts = [];
    const n = lod ? 3 : 9;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const p = bez([0, 0, 0], mid, top, t);
      pts.push([p[0], p[1], p[2], 0.24 - 0.08 * t + (t < 0.08 ? (0.08 - t) * 1.6 : 0)]);
    }
    tube(g, pts, lod ? 4 : 8, 'bark_palm', BARK);
    const ctr = [top[0], top[1] - 0.6, top[2]];
    const nf = lod ? 8 : 14;
    for (let i = 0; i < nf; i++) {
      const a = (i / nf) * Math.PI * 2 + rng.next() * 0.35;
      const el = 0.2 + rng.next() * 0.5;
      const out = [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];
      const W = norm(cross(out, UP));
      const ln = (v === 0 ? 4.2 : 3.6) * (0.85 + rng.next() * 0.3);
      card(g, top, out, W, ln, ln * 0.42, 'palm', 'l', ctr, [1, 1, 1], { segs: lod ? 1 : 3, droop: lod ? 0.6 : 1.25, R: 3, nup: 0.4 });
    }
    if (!lod) {
      for (let i = 0; i < 3; i++) {
        const a = rng.next() * Math.PI * 2;
        const out = norm([Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35]);
        card(g, top, out, norm(cross(out, [1, 0, 0])), 2.8, 1.1, 'palm', 'l', ctr, [0.95, 1.05, 0.9], { segs: 2, droop: 0.25, R: 3 });
      }
      if (v === 0) {
        // coconuts under the crown
        const [cu0, cv0, cu1, cv1] = cell('fruitcard');
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          const c = add(top, [Math.cos(a) * 0.32, -0.45 - rng.next() * 0.3, Math.sin(a) * 0.32]);
          for (let q = 0; q < 2; q++) {
            const W = q ? [1, 0, 0] : [0, 0, 1];
            card(g, sub(c, [0, 0.16, 0]), UP, W, 0.32, 0.32, 'fruitcard', 'b', ctr, [0.42, 0.36, 0.14], { R: 3 });
          }
        }
        void cu0, cv0, cu1, cv1;
      }
    }
  },
  bamboo(g, rng, v, lod) {
    const n = lod ? 5 : 9;
    for (let i = 0; i < n; i++) {
      const a = rng.next() * Math.PI * 2;
      const r = Math.sqrt(rng.next()) * 0.7;
      const base = [Math.cos(a) * r, 0, Math.sin(a) * r];
      const H = 8 + rng.next() * 4.5;
      const out = norm([base[0] + (rng.next() - 0.5) * 0.4, 0, base[2] + (rng.next() - 0.5) * 0.4]);
      const top = add(base, [out[0] * (0.6 + rng.next() * 1.2), H, out[2] * (0.6 + rng.next() * 1.2)]);
      const mid = add(base, [out[0] * 0.15, H * 0.5, out[2] * 0.15]);
      const pts = [];
      const segs = lod ? 2 : 5;
      for (let k = 0; k <= segs; k++) {
        const t = k / segs;
        const p = bez(base, mid, top, t);
        pts.push([p[0], p[1], p[2], 0.07 - 0.045 * t]);
      }
      tube(g, pts, lod ? 3 : 4, 'bamboo', [0.95, 1, 0.9], { ao: false });
      const nl = lod ? 3 : 8;
      for (let k = 0; k < nl; k++) {
        const t = 0.45 + (0.55 * (k + rng.next() * 0.5)) / nl;
        const p = bez(base, mid, top, t);
        const az = rng.next() * Math.PI * 2;
        const L = norm([Math.cos(az), 0.1 + rng.next() * 0.3, Math.sin(az)]);
        const ln = lod ? 2.3 : 1.5;
        const Wd = norm(add(mul(norm(cross(L, UP)), 0.6), [0, 0.8, 0]));
        card(g, p, L, Wd, ln, ln * 0.9, 'bamboo', 'b', add(base, [0, H * 0.75, 0]), [0.95, 1.02, 0.9], { R: 3, droop: 0.45 });
      }
    }
  },
  cactus(g, rng, v, lod) {
    const H = v === 0 ? 4.6 : 3.6;
    const sides = lod ? 5 : 9;
    const pts = [];
    const n = lod ? 3 : 7;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const r = 0.3 * (t > 0.85 ? Math.sqrt(Math.max(0.05, 1 - ((t - 0.85) / 0.15) ** 2)) : 1);
      pts.push([0, H * t, 0, r]);
    }
    tube(g, pts, sides, 'cactus', [1, 1, 1], { ao: false, cap: true });
    const arms = v === 0 ? 2 : 3;
    for (let i = 0; i < arms; i++) {
      const az = (i / arms) * Math.PI * 2 + rng.next() * 0.8;
      const d = [Math.cos(az), 0, Math.sin(az)];
      const y = H * (0.35 + rng.next() * 0.2);
      const up = 1.1 + rng.next() * 1.0;
      const ap = [
        [d[0] * 0.15, y, d[2] * 0.15, 0.19],
        [d[0] * 0.55, y + 0.05, d[2] * 0.55, 0.19],
        [d[0] * 0.75, y + 0.35, d[2] * 0.75, 0.18],
        [d[0] * 0.8, y + up * 0.7, d[2] * 0.8, 0.17],
        [d[0] * 0.8, y + up, d[2] * 0.8, 0.12],
      ];
      tube(g, ap, lod ? 4 : 7, 'cactus', [1, 1, 1], { ao: false, cap: true });
    }
  },
  dead(g, rng, v, lod) {
    const H = v === 0 ? 8 : 5.5;
    const lean = [(rng.next() - 0.5) * 1.2, (rng.next() - 0.5) * 1.2];
    const col = [0.78, 0.76, 0.72];
    tube(g, trunkPts(H, 0.26, 0.05, lean, lod ? 2 : 5, 0.5, rng), lod ? 4 : 7, 'drift', col);
    const tips = branches(g, rng, [lean[0] * 0.5, H * 0.45, lean[1] * 0.5], lod ? 3 : 6, { elMin: 0.3, elMax: 0.9, len: 2.8, r0: 0.1, r1: 0.02, sides: lod ? 3 : 4, spread: H * 0.4, strip: 'drift', col });
    if (!lod) {
      for (const t of tips) {
        branches(g, rng, t, 2, { elMin: 0.2, elMax: 1.0, len: 1.2, r0: 0.03, r1: 0.008, sides: 3, strip: 'drift', col, segs: 1 });
      }
    }
  },
  willow(g, rng, v, lod) {
    tube(g, trunkPts(3, 0.38, 0.26, [0.3, 0.2], lod ? 2 : 4, 0.4, rng), lod ? 5 : 8, 'bark', [0.78, 0.76, 0.7]);
    const tips = branches(g, rng, [0.3, 2.6, 0.2], lod ? 3 : 6, { elMin: 0.6, elMax: 1.1, len: 3.6, r0: 0.17, r1: 0.04, sides: lod ? 3 : 5, spread: 0.8, arch: 1.4, col: [0.78, 0.76, 0.7] });
    const ctr = [0.3, 5.2, 0.2];
    const n = lod ? 12 : 34;
    for (let i = 0; i < n; i++) {
      const d = randDir(rng, 0.1, 1);
      const p = [ctr[0] + d[0] * 3.8, ctr[1] + d[1] * 2.6, ctr[2] + d[2] * 3.8];
      const out = norm([d[0], 0, d[2]]);
      const L = norm([out[0] * 0.18, -1, out[2] * 0.18]);
      const W = norm(cross(L, out));
      const ln = (lod ? 4.4 : 3.4) * (0.8 + rng.next() * 0.4);
      card(g, p, L, W, ln, ln * 0.55, 'willow', 't', [ctr[0], ctr[1] - 1, ctr[2]], [1, 1, 1], { R: 4 });
    }
    void tips;
  },
  fruit(g, rng, v, lod) {
    tube(g, trunkPts(2.2, 0.17, 0.1, [0.15, -0.1], lod ? 2 : 4, 0.25, rng), lod ? 4 : 7, 'bark', [0.78, 0.72, 0.66]);
    if (!lod) branches(g, rng, [0.15, 1.5, -0.1], 4, { elMin: 0.5, elMax: 0.9, len: 2, r0: 0.08, r1: 0.02, sides: 4, spread: 0.8 });
    const ctr = [0.15, 3.4, -0.1];
    crown(g, rng, { ctr, rx: 2.4, ry: 1.9, n: lod ? 10 : 28, len: lod ? 2.6 : 1.7, cell: 'broad', tint: [0.8, 0.92, 0.72], tint2: [0.72, 0.85, 0.66], shell: !!lod, yMin: -0.4 });
    if (v === 0) {
      const nf = lod ? 6 : 18;
      for (let i = 0; i < nf; i++) {
        const d = randDir(rng, -0.6, 0.7);
        const c = [ctr[0] + d[0] * 2.35, ctr[1] + d[1] * 1.85, ctr[2] + d[2] * 2.35];
        const s = lod ? 0.36 : 0.19;
        for (let q = 0; q < (lod ? 1 : 2); q++) {
          const W = q ? norm([d[2], 0, -d[0]]) : norm([d[0], 0, d[2]]);
          card(g, sub(c, [0, s / 2, 0]), UP, norm(cross(W, UP)), s, s, 'fruitcard', 'b', ctr, [1.0, 0.42, 0.06], { R: 3, ao: false, flat: norm(add(d, [0, 0.4, 0])) });
        }
      }
    }
  },
  street(g, rng, v, lod) {
    tube(g, trunkPts(5.2, 0.24, 0.1, [0, 0], lod ? 2 : 5, 0.15, rng), lod ? 4 : 7, 'bark', [0.85, 0.8, 0.74]);
    if (!lod) branches(g, rng, [0, 3, 0], 5, { elMin: 0.9, elMax: 1.25, len: 3.2, r0: 0.1, r1: 0.03, sides: 4, spread: 2.2 });
    crown(g, rng, { ctr: [0, 6.0, 0], rx: 2.2, ry: 3.3, n: lod ? 10 : 34, len: lod ? 3.0 : 1.9, cell: 'broad', tint: [1.12, 1.2, 0.66], tint2: [1.2, 1.15, 0.55], shell: !!lod, yMin: -0.6, up: 0.9 });
  },
  stump(g, rng, v, lod) {
    const pts = [
      [0, 0, 0, 0.42],
      [0, 0.2, 0, 0.33],
      [0, 0.62, 0, 0.31],
    ];
    tube(g, pts, lod ? 5 : 8, 'bark', BARK);
    const [u0, v0, u1, v1] = cell('white');
    const c = g.v([0, 0.66, 0], UP, (u0 + u1) / 2, (v0 + v1) / 2, [0.78, 0.62, 0.42]);
    const s = lod ? 5 : 8;
    const first = g.nv;
    for (let j = 0; j <= s; j++) {
      const a = (j / s) * Math.PI * 2;
      g.v([Math.cos(a) * 0.31, 0.62, Math.sin(a) * 0.31], UP, (u0 + u1) / 2, (v0 + v1) / 2, [0.62, 0.48, 0.32]);
    }
    for (let j = 0; j < s; j++) g.tri(c, first + j + 1, first + j);
  },
};

// ------------------------------------------------------------------------------------------------
// plants
// ------------------------------------------------------------------------------------------------
const PLANTS = {
  bush(g, rng) {
    crown(g, rng, { ctr: [0, 0.62, 0], rx: 0.85, ry: 0.6, n: 16, len: 1.0, cell: 'broad', tint: [0.86, 0.98, 0.8], tint2: [0.78, 0.9, 0.72], yMin: -0.2, up: 0.5 });
  },
  azalea(g, rng, v) {
    crown(g, rng, { ctr: [0, 0.5, 0], rx: 0.8, ry: 0.48, n: 14, len: 0.85, cell: 'broad', tint: [0.7, 0.88, 0.66], yMin: -0.1, up: 0.5 });
    // blossoms on top
    for (let i = 0; i < 9; i++) {
      const d = randDir(rng, 0.25, 1);
      const p = [d[0] * 0.7, 0.5 + d[1] * 0.42, d[2] * 0.7];
      const L = norm(add(d, [0, 0.6, 0]));
      card(g, sub(p, mul(L, 0.2)), L, norm(cross(L, randDir(rng))), 0.6, 0.6, v === 0 ? 'flowersA' : 'flowersB', 'b', [0, 0.4, 0], [1, 1, 1], { R: 1 });
    }
  },
  hedge(g, rng) {
    // a 2 m hedge segment: box faces tiled with the hedge cell + fluffy cards on top
    const [u0, v0, u1, v1] = cell('hedge');
    const Lx = 1.0, H = 1.05, Wz = 0.42;
    const face = (o, ax, ay, nx, nu, nv) => {
      for (let i = 0; i < nu; i++) {
        for (let j = 0; j < nv; j++) {
          const a = add(o, add(mul(ax, i / nu), mul(ay, j / nv)));
          const b = add(o, add(mul(ax, (i + 1) / nu), mul(ay, j / nv)));
          const c = add(o, add(mul(ax, i / nu), mul(ay, (j + 1) / nv)));
          const d = add(o, add(mul(ax, (i + 1) / nu), mul(ay, (j + 1) / nv)));
          const sh = (y) => 0.55 + 0.45 * clamp01(y / H);
          const n = norm(add(nx, [0, 0.25, 0]));
          const ia = g.v(a, n, u0, v0, [sh(a[1]) * 0.85, sh(a[1]), sh(a[1]) * 0.85]);
          const ib = g.v(b, n, u1, v0, [sh(b[1]) * 0.85, sh(b[1]), sh(b[1]) * 0.85]);
          const ic = g.v(c, n, u0, v1, [sh(c[1]) * 0.85, sh(c[1]), sh(c[1]) * 0.85]);
          const id = g.v(d, n, u1, v1, [sh(d[1]) * 0.85, sh(d[1]), sh(d[1]) * 0.85]);
          g.tri(ia, ib, ic);
          g.tri(ib, id, ic);
        }
      }
    };
    face([-Lx, 0, Wz], [2 * Lx, 0, 0], [0, H, 0], [0, 0, 1], 2, 1);
    face([Lx, 0, -Wz], [-2 * Lx, 0, 0], [0, H, 0], [0, 0, -1], 2, 1);
    face([-Lx, 0, -Wz], [0, 0, 2 * Wz], [0, H, 0], [-1, 0, 0], 1, 1);
    face([Lx, 0, Wz], [0, 0, -2 * Wz], [0, H, 0], [1, 0, 0], 1, 1);
    face([-Lx, H, Wz], [2 * Lx, 0, 0], [0, 0, -2 * Wz], [0, 1, 0], 2, 1);
    for (let i = 0; i < 8; i++) {
      const x = -Lx + 0.15 + (i / 7) * (2 * Lx - 0.3);
      const sd = i % 2 ? 1 : -1;
      const L = norm([0, 1, sd * 0.6]);
      card(g, [x, H - 0.25, sd * Wz * 0.8], L, [1, 0, 0], 0.55, 0.6, 'broad', 'b', [0, H * 0.4, 0], [0.72, 0.85, 0.66], { R: 1.2 });
    }
    void rng;
  },
  fern(g, rng) {
    const n = 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng.next() * 0.5;
      const el = 0.55 + rng.next() * 0.45;
      const L = [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];
      card(g, [0, 0.02, 0], L, norm(cross(L, UP)), 0.95 + rng.next() * 0.3, 0.55, 'fern', 'b', [0, -0.3, 0], [1, 1, 1], { segs: 2, droop: 0.55, R: 1, nup: 0.6 });
    }
  },
  flowers(g, rng, v) {
    crossed(g, 3, 0.55, 0.75, v === 0 ? 'flowersA' : 'flowersB', [1, 1, 1], rng, { off: 0.3 });
  },
  reeds(g, rng) {
    crossed(g, 3, 2.0, 1.3, 'reeds', [1, 1, 1], rng, { off: 0.4, tilt: 0.08 });
  },
  tallgrass(g, rng, v) {
    crossed(g, 3, 0.85, 1.05, v === 0 ? 'grass' : 'drygrass', [1, 1, 1], rng, { off: 0.25 });
  },
  dryshrub(g, rng) {
    crossed(g, 3, 0.9, 1.1, 'twig', [0.95, 0.9, 0.85], rng, { off: 0.2 });
    crossed(g, 2, 0.6, 0.9, 'drygrass', [1, 0.95, 0.85], rng, { off: 0.3 });
  },
  rice(g) {
    // a 4 m row segment along +z: a vertical strip + perpendicular clumps every metre
    for (let i = 0; i < 4; i++) {
      card(g, [0, 0, -2 + i + 0.5], [0, 1, 0], [0, 0, 1], 0.8, 1.05, 'rice', 'b', [0, 0.2, -2 + i + 0.5], [1, 1, 1], { R: 1, nup: 1.2 });
      card(g, [0, 0, -2 + i + 0.5], [0, 1, 0], [1, 0, 0], 0.75, 0.8, 'rice', 'b', [0, 0.2, -2 + i + 0.5], [0.95, 1, 0.95], { R: 1, nup: 1.2 });
    }
  },
  veg(g, rng) {
    for (let i = 0; i < 5; i++) {
      const z = -2 + 0.4 + i * 0.8;
      const s = 0.42 + rng.next() * 0.12;
      for (let q = 0; q < 2; q++) {
        const a = q * Math.PI * 0.5 + rng.next() * 0.4;
        card(g, [0, 0, z], [0, 1, 0], [Math.cos(a), 0, Math.sin(a)], s, s * 1.4, 'veg', 'b', [0, -0.1, z], [1, 1, 1], { R: 0.6, nup: 1.5 });
      }
    }
  },
  corn(g, rng) {
    for (let i = 0; i < 5; i++) {
      const z = -2 + 0.4 + i * 0.8;
      for (let q = 0; q < 2; q++) {
        const a = q * Math.PI * 0.5 + rng.next() * 0.6;
        card(g, [0, 0, z], [0, 1, 0], [Math.cos(a), 0, Math.sin(a)], 2.2, 1.0, 'corn', 'b', [0, 0.8, z], [1, 1, 1], { R: 2, nup: 0.8 });
      }
    }
  },
  lotus(g, rng, v) {
    const [u0, v0, u1, v1] = cell('lotus');
    for (let i = 0; i < 6; i++) {
      const a = rng.next() * Math.PI * 2;
      const r = i === 0 ? 0 : 0.5 + rng.next() * 0.9;
      const c = [Math.cos(a) * r, 0.02 + i * 0.002, Math.sin(a) * r];
      const s = 0.32 + rng.next() * 0.22;
      const rot = rng.next() * Math.PI * 2;
      const cs = Math.cos(rot) * s, sn = Math.sin(rot) * s;
      const col = [0.9 + rng.next() * 0.2, 1, 0.9];
      const ia = g.v([c[0] - cs + sn, c[1], c[2] - sn - cs], UP, u0, v0, col);
      const ib = g.v([c[0] + cs + sn, c[1], c[2] + sn - cs], UP, u1, v0, col);
      const ic = g.v([c[0] - cs - sn, c[1], c[2] - sn + cs], UP, u0, v1, col);
      const id = g.v([c[0] + cs - sn, c[1], c[2] + sn + cs], UP, u1, v1, col);
      g.tri(ia, ic, ib);
      g.tri(ib, ic, id);
    }
    if (v === 1) {
      // a pink blossom: tilted petals around a stalk tip
      const [w0, w1, w2, w3] = cell('white');
      const top = [0.3, 0.35, 0.2];
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        const out = [Math.cos(a), 0, Math.sin(a)];
        const L = norm([out[0] * 0.55, 1, out[2] * 0.55]);
        const W = norm(cross(L, out));
        const b = add(top, mul(out, 0.03));
        const p0 = add(b, mul(W, -0.06)), p1 = add(b, mul(W, 0.06));
        const p2 = add(add(b, mul(L, 0.2)), mul(W, -0.07)), p3 = add(add(b, mul(L, 0.2)), mul(W, 0.07));
        const cA = [1, 0.62, 0.75], cB = [1, 0.86, 0.9];
        const n = norm(add(out, [0, 0.6, 0]));
        const i0 = g.v(p0, n, w0, w1, cA), i1 = g.v(p1, n, w2, w1, cA), i2 = g.v(p2, n, w0, w3, cB), i3 = g.v(p3, n, w2, w3, cB);
        g.tri(i0, i1, i2);
        g.tri(i1, i3, i2);
      }
      const [s0, s1] = cell('white');
      tube(g, [[0.3, 0, 0.2, 0.012], [0.3, 0.34, 0.2, 0.012]], 3, 'bamboo', [0.4, 0.6, 0.3], { ao: false });
      void s0, s1;
    }
  },
  seaweed(g, rng) {
    crossed(g, 3, 2.4, 1.2, 'seaweed', [1, 1, 1], rng, { off: 0.5, tilt: 0.1 });
  },
  barrel(g, rng) {
    const pts = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      pts.push([0, 0.55 * t, 0, 0.32 * Math.sqrt(Math.max(0.04, Math.sin(Math.PI * (0.1 + t * 0.85))))]);
    }
    tube(g, pts, 10, 'cactus', [1, 1, 1], { ao: false, cap: true });
    const [w0, w1, w2, w3] = cell('fruitcard');
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const c = [Math.cos(a) * 0.12, 0.56, Math.sin(a) * 0.12];
      card(g, sub(c, [0, 0.05, 0]), UP, [Math.cos(a + 1.57), 0, Math.sin(a + 1.57)], 0.1, 0.1, 'fruitcard', 'b', [0, 0.3, 0], [1, 0.85, 0.2], { R: 1, ao: false });
    }
    void w0, w1, w2, w3, rng;
  },
  shells(g, rng) {
    const [u0, v0, u1, v1] = cell('white');
    const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
    for (let i = 0; i < 4; i++) {
      const c = [(rng.next() - 0.5) * 0.9, 0.01, (rng.next() - 0.5) * 0.9];
      const a = rng.next() * Math.PI * 2;
      const s = 0.035 + rng.next() * 0.03;
      const col = rng.next() < 0.5 ? [1, 0.93, 0.85] : [1, 0.78, 0.74];
      const apex = g.v(add(c, [0, s * 0.7, 0]), UP, uc, vc, col);
      const first = g.nv;
      for (let k = 0; k <= 6; k++) {
        const t = a + (k / 6) * Math.PI * 1.1;
        const p = add(c, [Math.cos(t) * s * 1.6, 0, Math.sin(t) * s * 1.6]);
        g.v(p, norm([Math.cos(t), 1.5, Math.sin(t)]), uc, vc, mul(col, 0.8));
      }
      for (let k = 0; k < 6; k++) g.tri(apex, first + k + 1, first + k);
    }
  },
  drift(g, rng) {
    const pts = [];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4;
      pts.push([-1.1 + 2.2 * t, 0.12 + Math.sin(t * 3) * 0.05, Math.sin(t * 2.2) * 0.25, 0.13 - 0.05 * t]);
    }
    tube(g, pts, 6, 'drift', [0.95, 0.92, 0.88], { ao: false, cap: true });
    tube(g, [[-0.3, 0.14, 0.15, 0.05], [-0.1, 0.18, 0.55, 0.03], [0.05, 0.2, 0.8, 0.01]], 4, 'drift', [0.9, 0.88, 0.84], { ao: false });
    void rng;
  },
};

// ------------------------------------------------------------------------------------------------
// rocks (rock material: uv in metres / 2, vertex colour AO)
// ------------------------------------------------------------------------------------------------
function rockGeo(variant, lod) {
  const detail = lod ? 1 : 2;
  const base = new THREE.IcosahedronGeometry(1, detail);
  const pos = base.getAttribute('position');
  // merge duplicate vertices so displacement keeps the surface closed
  const map = new Map();
  const verts = [];
  const idx = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4);
    let k = map.get(key);
    if (k === undefined) {
      k = verts.length / 3;
      map.set(key, k);
      verts.push(x, y, z);
    }
    idx.push(k);
  }
  base.dispose();
  const seed = 31 + variant * 17;
  const sq = variant === 0 ? 0.62 : 0.42;
  const P = [];
  for (let i = 0; i < verts.length; i += 3) {
    let x = verts[i], y = verts[i + 1], z = verts[i + 2];
    const n = simplex3(x * 1.3, y * 1.3, z * 1.3, seed) * 0.22 + simplex3(x * 3.1, y * 3.1, z * 3.1, seed + 5) * 0.08;
    // faceted chips: quantise the radius a little
    let r = 1 + n;
    r = Math.round(r * 9) / 9 * 0.5 + r * 0.5;
    x *= r * (variant === 0 ? 1 : 1.25);
    z *= r * (variant === 0 ? 0.9 : 1.1);
    y = y * r * sq;
    if (y < -0.15) y = -0.15 + (y + 0.15) * 0.25;
    P.push([x, y + 0.15, z]);
  }
  // smooth normals
  const N = P.map(() => [0, 0, 0]);
  for (let i = 0; i < idx.length; i += 3) {
    const a = P[idx[i]], b = P[idx[i + 1]], c = P[idx[i + 2]];
    const fn = cross(sub(b, a), sub(c, a));
    for (let k = 0; k < 3; k++) {
      const nn = N[idx[i + k]];
      nn[0] += fn[0];
      nn[1] += fn[1];
      nn[2] += fn[2];
    }
  }
  const g = new GB();
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    const n = norm(N[i]);
    const ao = 0.5 + 0.5 * clamp01(p[1] / 0.5 + 0.3);
    // a touch of moss on top
    const moss = clamp01((n[1] - 0.6) * 2.5) * 0.35;
    g.v(p, n, (p[0] + p[2] * 0.6) * 0.5, (p[1] + p[2] * 0.4) * 0.5, [ao * (1 - moss * 0.45), ao * (1 - moss * 0.1), ao * (1 - moss * 0.55)]);
  }
  for (let i = 0; i < idx.length; i += 3) g.tri(idx[i], idx[i + 1], idx[i + 2]);
  return g.build();
}

// ------------------------------------------------------------------------------------------------
// cache / public
// ------------------------------------------------------------------------------------------------
const cache = new Map();

/** geometry(speciesIndex, variant, lod) → BufferGeometry (cached, shared — do not dispose) */
export function geometry(si, variant, lod) {
  const sp = SPECIES[si];
  if (!sp) return null;
  const v = Math.min(variant | 0, sp.variants - 1);
  const l = sp.kind === 'tree' ? Math.min(lod | 0, 1) : sp.kind === 'rock' ? Math.min(lod | 0, 1) : 0;
  const key = si * 64 + v * 4 + l;
  let geo = cache.get(key);
  if (geo) return geo;
  if (sp.kind === 'rock') geo = rockGeo(v + (sp.id === 'boulder' ? 2 : 0), l);
  else {
    const g = new GB();
    const rng = new RNG(1000 + si * 97 + v * 13);
    const fn = sp.kind === 'tree' ? TREES[sp.id] : PLANTS[sp.id];
    if (fn) fn(g, rng, v, l);
    if (!g.nv) card(g, [0, 0, 0], UP, [1, 0, 0], 0.5, 0.5, 'grass', 'b', [0, 0, 0], [1, 1, 1]);
    geo = g.build();
  }
  geo.userData.tris = geo.index ? geo.index.count / 3 : 0;
  cache.set(key, geo);
  return geo;
}

/** grass tuft for the camera-centred grass field: `blades` tapered, slightly curved blades, 1 m unit height */
export function grassGeometry(blades = 9, seed = 5) {
  const key = 'grass' + blades + ':' + seed;
  let geo = cache.get(key);
  if (geo) return geo;
  const g = new GB();
  const rng = new RNG(seed);
  const [u0, v0, u1, v1] = cell('white');
  const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
  for (let i = 0; i < blades; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next()) * 0.26;
    const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
    const h = 0.55 + rng.next() * 0.45;
    const w = 0.012 + rng.next() * 0.01;
    const fa = rng.next() * Math.PI * 2;
    const lean = 0.12 + rng.next() * 0.25;
    const fx = Math.cos(fa), fz = Math.sin(fa);
    const sx = -fz, sz = fx;
    const n = norm([fx * 0.3, 1, fz * 0.3]);
    const shade = 0.85 + rng.next() * 0.3;
    const cb = [0.16 * shade, 0.24 * shade, 0.07 * shade];
    const cm = [0.4 * shade, 0.52 * shade, 0.14 * shade];
    const ct = [0.7 * shade, 0.74 * shade, 0.26 * shade];
    const p0 = [bx - sx * w, 0, bz - sz * w], p1 = [bx + sx * w, 0, bz + sz * w];
    const m = [bx + fx * lean * 0.3, h * 0.55, bz + fz * lean * 0.3];
    const p2 = [m[0] - sx * w * 0.7, m[1], m[2] - sz * w * 0.7], p3 = [m[0] + sx * w * 0.7, m[1], m[2] + sz * w * 0.7];
    const tip = [bx + fx * lean, h, bz + fz * lean];
    const i0 = g.v(p0, n, uc, vc, cb), i1 = g.v(p1, n, uc, vc, cb);
    const i2 = g.v(p2, n, uc, vc, cm), i3 = g.v(p3, n, uc, vc, cm);
    const i4 = g.v(tip, n, uc, vc, ct);
    g.tri(i0, i1, i2);
    g.tri(i1, i3, i2);
    g.tri(i2, i3, i4);
  }
  geo = g.build();
  geo.userData.tris = geo.index.count / 3;
  cache.set(key, geo);
  return geo;
}

/** crown / card tint helpers for impostors and canopy colours */
export function speciesCell(id) {
  return { broad: 'broad', birch: 'broad', sakura: 'sakura', maple: 'maple', cedar: 'pine', pine: 'pine', palm: 'palm', bamboo: 'bamboo', willow: 'willow', fruit: 'broad', street: 'broad' }[id] || 'broad';
}

export function disposeModels() {
  for (const g of cache.values()) g.dispose();
  cache.clear();
}
