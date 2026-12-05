// MUGEN CITY — procedural character geometry: one skinned BufferGeometry per (shape key, LOD)
// built from lofted elliptical cross-sections (torso, limbs), a sculpted head with nose / ears /
// expression decals, mitten hands with thumbs, shoes, hair styles, hats, garments and accessories.
// All parts share one texture atlas (char_tex.js) → one draw call per character.
//
// Attributes: position, normal, uv (atlas), skinIndex (4 × uint16), skinWeight (4 × float),
// aMat (vec2: roughness multiplier, metalness) read by the character material.
// Geometry is cached by shapeKey(appearance, lod) with reference counting.

import * as THREE from 'three';
import { B, profile, bindPositions, armDir, ARM_BIND } from './char_rig.js';
import { TOPS, BOTTOMS, SHOES, HAIR_STYLES, shapeKey } from './char_data.js';

// ------------------------------------------------------------------------------------------------
// Atlas layout (normalized canvas coordinates [x, y, w, h], y down) shared with char_tex.js
// ------------------------------------------------------------------------------------------------

export const REGION = {
  head: [0, 0, 1, 0.375],
  torso: [0, 0.375, 0.5, 0.4375],
  legs: [0.5, 0.375, 0.25, 0.5],
  arms: [0.75, 0.375, 0.1875, 0.375],
  sw: [0.9375, 0.375, 0.0625, 0.375],
  hair: [0, 0.8125, 0.25, 0.1875],
  hat: [0.25, 0.8125, 0.1875, 0.1875],
  decal: [0.4375, 0.8125, 0.0625, 0.1875],
  lids: [0.5, 0.875, 0.125, 0.0625],
  misc: [0.625, 0.875, 0.125, 0.125],
  shoes: [0.75, 0.75, 0.25, 0.1875],
  skirt: [0.75, 0.9375, 0.25, 0.0625],
};
const WRAPPED = new Set([REGION.torso, REGION.arms, REGION.legs, REGION.skirt, REGION.hair, REGION.hat]);
/**
 * wrapU(region, u) — region u → sampled u. Wrapped lofts put u = 0 / 1 on their back seam; those
 * regions keep ~3 texels (at 512²) clear of their left / right edges so mip levels never bleed the
 * neighbouring region in as a bright seam line. The painter maps through the same function.
 */
export function wrapU(r, u) {
  if (!WRAPPED.has(r)) return u;
  const ins = 0.006 / r[2];
  return ins + u * (1 - 2 * ins);
}
/** swatch cells (2 columns × 12 rows inside REGION.sw) */
export const SW = {
  hat: 0, hat2: 1, frame: 2, lens: 3, bag: 4, bag2: 5, phones: 6, metal: 7, skin: 8, hair: 9, top: 10, top2: 11,
  bottom: 12, shoe: 13, sole: 14, black: 15, white: 16, gloves: 17, belt: 18, mask: 19, collar: 20, hood: 21, wood: 22, hand: 23,
};

// material classes (roughness multiplier, metalness)
const M_SKIN = [0.62, 0];
const M_CLOTH = [0.9, 0];
const M_SOFT = [1, 0];
const M_LEATHER = [0.42, 0];
const M_HAIR = [0.5, 0];
const M_LENS = [0.08, 0.5];
const M_METAL = [0.35, 0.85];
const M_PLASTIC = [0.38, 0];
const M_DECAL = [0.6, 0];

// UV mapping helpers (the painter uses the same functions)
export const TORSO_Y0 = 0.8;
export const TORSO_Y1 = 1.61;
/** torso region v (0 = top of region = neck) for a body height y (m, reference skeleton) */
export function torsoV(y) {
  return (TORSO_Y1 - y) / (TORSO_Y1 - TORSO_Y0);
}
export const LIMB_S0 = -0.22;
export const LIMB_S1 = 2.12;
/** limb region v for limb parameter s (0 = shoulder / hip joint, 1 = elbow / knee, 2 = wrist / ankle) */
export function limbV(s) {
  return (s - LIMB_S0) / (LIMB_S1 - LIMB_S0);
}
/** head region u for azimuth theta (0 = face front, + = character's left) */
export function headU(theta) {
  return 0.5 + 0.5 * Math.sin(theta / 2);
}
/** head region v for polar angle phi (0 = crown) — the face band gets most of the texels */
export function headV(phi) {
  if (phi < 0.85) return (phi / 0.85) * 0.12;
  if (phi < 2.45) return 0.12 + ((phi - 0.85) / 1.6) * 0.8;
  return Math.min(1, 0.92 + ((phi - 2.45) / 0.35) * 0.08);
}
/** arm length in metres from the shoulder → limb s */
export function armS(P, m) {
  return m <= P.upperArm ? m / P.upperArm : 1 + (m - P.upperArm) / P.foreArm;
}
/** leg length in metres from the hip joint → limb s */
export function legS(P, m) {
  const th = P.hipY - P.kneeY;
  const sh = P.kneeY - P.ankleY;
  return m <= th ? m / th : 1 + (m - th) / sh;
}

/** face feature layout (angles on the head grid) */
export const FACE = {
  eyeTheta: 0.4, eyePhi: 1.6, browPhi: 1.4, noseTipPhi: 2.0, mouthPhi: 2.2, chinPhi: 2.62, earPhi0: 1.38, earPhi1: 1.98,
};

// ------------------------------------------------------------------------------------------------
// Builder
// ------------------------------------------------------------------------------------------------

class Weights {
  constructor() {
    this.b = new Int16Array(8);
    this.w = new Float32Array(8);
    this.n = 0;
  }
  clear() {
    this.n = 0;
    return this;
  }
  add(bone, w) {
    if (!(w > 1e-4)) return this;
    for (let i = 0; i < this.n; i++) {
      if (this.b[i] === bone) {
        this.w[i] += w;
        return this;
      }
    }
    if (this.n < 8) {
      this.b[this.n] = bone;
      this.w[this.n] = w;
      this.n++;
    }
    return this;
  }
  one(bone) {
    this.n = 0;
    return this.add(bone, 1);
  }
}

class Builder {
  constructor() {
    this.pos = [];
    this.uv = [];
    this.si = [];
    this.sw = [];
    this.mat = [];
    this.idx = [];
    this.parts = [];
    this.vStart = 0;
    this.iStart = 0;
    this.region = REGION.torso;
  }
  begin() {
    this.vStart = this.pos.length / 3;
    this.iStart = this.idx.length;
  }
  end() {
    this.parts.push([this.vStart, this.pos.length / 3, this.iStart, this.idx.length]);
  }
  /** region-normalized uv → atlas uv */
  ruv(r, u, v) {
    this.uv.push(r[0] + wrapU(r, Math.min(1, Math.max(0, u))) * r[2], 1 - (r[1] + Math.min(1, Math.max(0, v)) * r[3]));
  }
  vert(x, y, z, r, u, v, W, m) {
    const i = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.ruv(r, u, v);
    // top 4 weights, normalized
    let n = W.n;
    const bi = [0, 0, 0, 0];
    const bw = [0, 0, 0, 0];
    if (n <= 4) {
      for (let k = 0; k < n; k++) {
        bi[k] = W.b[k];
        bw[k] = W.w[k];
      }
    } else {
      const order = [];
      for (let k = 0; k < n; k++) order.push(k);
      order.sort((a, b) => W.w[b] - W.w[a]);
      for (let k = 0; k < 4; k++) {
        bi[k] = W.b[order[k]];
        bw[k] = W.w[order[k]];
      }
      n = 4;
    }
    let s = bw[0] + bw[1] + bw[2] + bw[3];
    if (!(s > 0)) {
      bi[0] = B.root;
      bw[0] = s = 1;
    }
    this.si.push(bi[0], bi[1], bi[2], bi[3]);
    this.sw.push(bw[0] / s, bw[1] / s, bw[2] / s, bw[3] / s);
    this.mat.push(m[0], m[1]);
    return i;
  }
  tri(a, b, c) {
    this.idx.push(a, b, c);
  }
  /** swatch uv vertex helper */
  swv(x, y, z, sw, W, m) {
    const col = sw % 2;
    const row = (sw / 2) | 0;
    return this.vert(x, y, z, REGION.sw, (col + 0.5) / 2, (row + 0.5) / 12, W, m);
  }
  build() {
    const nv = this.pos.length / 3;
    const pos = new Float32Array(this.pos);
    const nrm = new Float32Array(nv * 3);
    const idx = this.idx;
    // area-weighted face normals, welded by position inside each part
    for (const [v0, v1, i0, i1] of this.parts) {
      for (let i = i0; i < i1; i += 3) {
        const a = idx[i] * 3;
        const b = idx[i + 1] * 3;
        const c = idx[i + 2] * 3;
        const ux = pos[b] - pos[a];
        const uy = pos[b + 1] - pos[a + 1];
        const uz = pos[b + 2] - pos[a + 2];
        const vx = pos[c] - pos[a];
        const vy = pos[c + 1] - pos[a + 1];
        const vz = pos[c + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        for (const k of [a, b, c]) {
          nrm[k] += nx;
          nrm[k + 1] += ny;
          nrm[k + 2] += nz;
        }
      }
      const map = new Map();
      for (let v = v0; v < v1; v++) {
        const key = Math.round(pos[v * 3] * 4000) + ',' + Math.round(pos[v * 3 + 1] * 4000) + ',' + Math.round(pos[v * 3 + 2] * 4000);
        const g = map.get(key);
        if (g) g.push(v);
        else map.set(key, [v]);
      }
      for (const g of map.values()) {
        if (g.length < 2) continue;
        let x = 0;
        let y = 0;
        let z = 0;
        for (const v of g) {
          x += nrm[v * 3];
          y += nrm[v * 3 + 1];
          z += nrm[v * 3 + 2];
        }
        for (const v of g) {
          nrm[v * 3] = x;
          nrm[v * 3 + 1] = y;
          nrm[v * 3 + 2] = z;
        }
      }
    }
    for (let v = 0; v < nv; v++) {
      const x = nrm[v * 3];
      const y = nrm[v * 3 + 1];
      const z = nrm[v * 3 + 2];
      const l = Math.hypot(x, y, z) || 1;
      nrm[v * 3] = x / l;
      nrm[v * 3 + 1] = y / l;
      nrm[v * 3 + 2] = z / l;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(this.si), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(this.sw), 4));
    g.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(this.mat), 2));
    g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.25);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.9, -0.05, -0.9), new THREE.Vector3(0.9, 2.05, 0.9));
    return g;
  }
}

const W = new Weights();
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * loft(b, rings, o) — tube through cross-section rings.
 * ring: {c:[x,y,z], a, bF, bB, n, v, bumps:[[angle, sigma, amp]], dz}
 * o: {sides, side:[x,y,z] (θ=0 axis), front:[x,y,z] (θ=π/2 axis), region, mat, wfn(W, ringIndex, x, y, z),
 *     capStart, capEnd, uScale, partial:[u0, u1] (open strip)}
 */
function loft(b, rings, o) {
  const sides = o.sides;
  const sx = o.side;
  const fz = o.front;
  const r = o.region;
  const n = rings.length;
  const u0 = o.partial ? o.partial[0] : 0;
  const u1 = o.partial ? o.partial[1] : 1;
  const base = b.pos.length / 3;
  const cols = sides + 1;
  for (let k = 0; k < n; k++) {
    const R = rings[k];
    const e = 2 / (R.n || 2);
    for (let j = 0; j <= sides; j++) {
      const u = u0 + (u1 - u0) * (j / sides);
      const th = Math.PI / 2 - (u - 0.5) * Math.PI * 2;
      const c = Math.cos(th);
      const s = Math.sin(th);
      let ex = Math.sign(c) * Math.pow(Math.abs(c), e);
      let ez = Math.sign(s) * Math.pow(Math.abs(s), e);
      let ra = R.a;
      let rb = s > 0 ? R.bF : R.bB;
      if (R.bumps) {
        for (const bm of R.bumps) {
          let d = th - bm[0];
          d = Math.atan2(Math.sin(d), Math.cos(d));
          const g = bm[2] * Math.exp(-(d * d) / (bm[1] * bm[1]));
          ra += g * Math.abs(c);
          rb += g * Math.abs(s);
        }
      }
      const px = ex * ra;
      const pz = ez * rb + (R.dz || 0);
      const x = R.c[0] + sx[0] * px + fz[0] * pz;
      const y = R.c[1] + sx[1] * px + fz[1] * pz;
      const z = R.c[2] + sx[2] * px + fz[2] * pz;
      o.wfn(W.clear(), k, x, y, z, th);
      b.vert(x, y, z, r, o.uMap ? o.uMap(u) : u, R.v, W, R.m || o.mat);
    }
  }
  // winding: test the middle ring against the outward direction
  const km = Math.max(0, Math.min(n - 2, ((n - 1) / 2) | 0));
  const P = b.pos;
  const ia = base + km * cols;
  const ib = ia + 1;
  const id = ia + cols;
  const ux = P[ib * 3] - P[ia * 3];
  const uy = P[ib * 3 + 1] - P[ia * 3 + 1];
  const uz = P[ib * 3 + 2] - P[ia * 3 + 2];
  const vx = P[id * 3] - P[ia * 3];
  const vy = P[id * 3 + 1] - P[ia * 3 + 1];
  const vz = P[id * 3 + 2] - P[ia * 3 + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const R = rings[km];
  const ox = P[ia * 3] - R.c[0];
  const oy = P[ia * 3 + 1] - R.c[1];
  const oz = P[ia * 3 + 2] - R.c[2];
  const flip = nx * ox + ny * oy + nz * oz < 0;
  for (let k = 0; k < n - 1; k++) {
    for (let j = 0; j < sides; j++) {
      const a = base + k * cols + j;
      const bb = a + 1;
      const c = a + cols + 1;
      const d = a + cols;
      if (flip) {
        b.tri(a, d, c);
        b.tri(a, c, bb);
      } else {
        b.tri(a, bb, c);
        b.tri(a, c, d);
      }
    }
  }
  const cap = (k, atStart) => {
    const R2 = rings[k];
    const ax = R2.capC || R2.c;
    o.wfn(W.clear(), k, ax[0], ax[1], ax[2], 0);
    const ci = b.vert(ax[0], ax[1], ax[2], r, (u0 + u1) / 2, R2.v, W, R2.m || o.mat);
    for (let j = 0; j < sides; j++) {
      const a = base + k * cols + j;
      // the cap faces away from the loft interior
      if (atStart !== flip) b.tri(ci, a + 1, a);
      else b.tri(ci, a, a + 1);
    }
  };
  if (o.capStart) cap(0, true);
  if (o.capEnd) cap(n - 1, false);
}

/** pick a subset of control rows for a LOD (always keeps rows flagged `keep`) */
function lodRows(rows, lod, every) {
  if (lod === 0) return rows;
  const step = every || (lod === 1 ? 2 : 3);
  const out = [];
  for (let i = 0; i < rows.length; i++) if (i === 0 || i === rows.length - 1 || rows[i].keep || i % step === 0) out.push(rows[i]);
  return out;
}

// ------------------------------------------------------------------------------------------------
// Body profiles (1.75 m reference)
// ------------------------------------------------------------------------------------------------

//            y      a      bF     bB     dz      n
const TORSO_M = [
  [0.818, 0.044, 0.034, 0.044, -0.012, 2.0],
  [0.845, 0.126, 0.08, 0.098, -0.01, 2.2],
  [0.885, 0.156, 0.088, 0.11, -0.008, 2.4],
  [0.935, 0.16, 0.09, 0.104, -0.006, 2.5],
  [1.035, 0.147, 0.09, 0.087, -0.004, 2.4],
  [1.085, 0.142, 0.092, 0.084, -0.004, 2.3],
  [1.145, 0.149, 0.097, 0.086, -0.006, 2.3],
  [1.205, 0.159, 0.105, 0.09, -0.01, 2.4],
  [1.265, 0.168, 0.112, 0.096, -0.012, 2.5],
  [1.32, 0.174, 0.108, 0.1, -0.014, 2.6],
  [1.37, 0.182, 0.098, 0.1, -0.016, 2.7],
  [1.405, 0.196, 0.086, 0.09, -0.018, 2.9],
  [1.43, 0.178, 0.07, 0.078, -0.02, 2.6],
  [1.448, 0.13, 0.062, 0.07, -0.021, 2.3],
  [1.466, 0.072, 0.056, 0.064, -0.022, 2.1],
  [1.5, 0.054, 0.05, 0.055, -0.016, 2.0],
  [1.59, 0.046, 0.043, 0.047, -0.006, 2.0],
];
const TORSO_F = [
  [0.815, 0.046, 0.034, 0.046, -0.012, 2.0],
  [0.84, 0.136, 0.08, 0.104, -0.012, 2.2],
  [0.88, 0.168, 0.088, 0.12, -0.01, 2.4],
  [0.93, 0.168, 0.088, 0.11, -0.006, 2.5],
  [1.03, 0.138, 0.082, 0.082, -0.004, 2.4],
  [1.075, 0.125, 0.08, 0.077, -0.004, 2.3],
  [1.13, 0.129, 0.084, 0.079, -0.006, 2.3],
  [1.18, 0.138, 0.09, 0.083, -0.01, 2.4],
  [1.235, 0.147, 0.096, 0.087, -0.012, 2.5],
  [1.29, 0.152, 0.098, 0.089, -0.014, 2.5],
  [1.34, 0.154, 0.09, 0.089, -0.016, 2.6],
  [1.385, 0.176, 0.078, 0.084, -0.018, 2.9],
  [1.412, 0.16, 0.064, 0.072, -0.02, 2.6],
  [1.432, 0.115, 0.056, 0.064, -0.021, 2.3],
  [1.455, 0.063, 0.05, 0.057, -0.022, 2.1],
  [1.49, 0.047, 0.044, 0.048, -0.016, 2.0],
  [1.58, 0.042, 0.039, 0.043, -0.006, 2.0],
];
//          s      a      bF     bB     dz
const ARM_M = [
  [-0.2, 0.02, 0.028, 0.028, 0],
  [-0.1, 0.038, 0.044, 0.044, 0],
  [0.0, 0.047, 0.051, 0.049, 0],
  [0.16, 0.052, 0.051, 0.048, 0.001],
  [0.32, 0.049, 0.05, 0.045, 0.002],
  [0.55, 0.045, 0.048, 0.041, 0.003],
  [0.78, 0.041, 0.043, 0.039, 0.001],
  [1.0, 0.037, 0.038, 0.038, 0, 1],
  [1.14, 0.04, 0.041, 0.04, 0],
  [1.62, 0.032, 0.033, 0.031, 0],
  [1.86, 0.024, 0.03, 0.028, 0],
  [2.0, 0.021, 0.028, 0.026, 0, 1],
  [2.1, 0.019, 0.024, 0.022, 0],
];
const LEG_M = [
  [-0.2, 0.064, 0.064, 0.064, 0],
  [-0.08, 0.085, 0.088, 0.09, 0],
  [0.04, 0.091, 0.094, 0.093, 0.004],
  [0.4, 0.076, 0.08, 0.072, 0.008],
  [0.62, 0.066, 0.07, 0.062, 0.006],
  [0.84, 0.056, 0.059, 0.053, 0.004],
  [1.0, 0.05, 0.056, 0.05, 0.006, 1],
  [1.12, 0.05, 0.052, 0.055, -0.002],
  [1.3, 0.052, 0.049, 0.064, -0.006],
  [1.48, 0.047, 0.046, 0.058, -0.005],
  [1.88, 0.03, 0.034, 0.034, 0],
  [2.06, 0.028, 0.032, 0.034, 0, 1],
];

function torsoRows(P) {
  const T = P.female ? TORSO_F : TORSO_M;
  const m = P.mul;
  const rows = [];
  for (const t of T) {
    const y = t[0];
    let wm = m.w;
    if (y > 1.18 && y < 1.42) wm *= m.chest;
    if (y >= 1.38 && y < 1.45) wm *= m.sh;
    if (y > 1.45) wm = m.neck;
    if (P.female && y < 1.0) wm = m.w * m.hip;
    const dm = y > 1.45 ? m.neck : m.d * (y > 1.18 && y < 1.42 ? m.chest : 1);
    const row = { y, a: t[1] * wm, bF: t[2] * dm, bB: t[3] * dm, dz: t[4], n: t[5], bumps: [] };
    // anatomy bumps
    if (P.female) {
      const bust = y > 1.17 && y < 1.36 ? Math.exp(-((y - 1.258) * (y - 1.258)) / 0.0013) * 0.032 * (m.chest > 1 ? 1.1 : m.w < 1 ? 0.85 : 1) : 0;
      if (bust > 0.001) row.bumps.push([Math.PI / 2 + 0.42, 0.36, bust], [Math.PI / 2 - 0.42, 0.36, bust]);
    } else {
      const pec = y > 1.22 && y < 1.36 ? Math.exp(-((y - 1.29) * (y - 1.29)) / 0.0012) * (P.build === 'muscular' ? 0.014 : P.build === 'slim' ? 0.003 : 0.007) : 0;
      if (pec > 0.001) row.bumps.push([Math.PI / 2 + 0.5, 0.4, pec], [Math.PI / 2 - 0.5, 0.4, pec]);
    }
    const glute = y < 0.97 && y > 0.83 ? Math.exp(-((y - 0.895) * (y - 0.895)) / 0.0011) * (P.female ? 0.02 : 0.012) : 0;
    if (glute > 0.001) row.bumps.push([-Math.PI / 2 + 0.42, 0.42, glute], [-Math.PI / 2 - 0.42, 0.42, glute]);
    const belly = y > 0.98 && y < 1.22 ? Math.exp(-((y - 1.09) * (y - 1.09)) / 0.004) * (m.belly + (P.old ? 0.012 : 0)) : 0;
    if (belly > 0.001) row.bumps.push([Math.PI / 2, 0.75, belly]);
    if (y > 1.3 && y < 1.4) row.bumps.push([-Math.PI / 2 + 0.6, 0.35, 0.004], [-Math.PI / 2 - 0.6, 0.35, 0.004]);
    if (y > 1.0 && y < 1.38) row.bumps.push([-Math.PI / 2, 0.16, -0.004]);
    if (y === T[T.length - 1][0] || y === T[0][0] || (y > 1.08 && y < 1.09) || (y > 1.38 && y < 1.41) || (y > 1.45 && y < 1.47)) row.keep = true;
    rows.push(row);
  }
  return rows;
}

function interpRow(rows, key, x) {
  // linear interpolation of a control-row table by `key`
  if (x <= rows[0][key]) return Object.assign({}, rows[0]);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i];
    const b = rows[i + 1];
    if (x <= b[key]) {
      const t = (x - a[key]) / (b[key] - a[key]);
      const o = {};
      for (const k of Object.keys(a)) o[k] = typeof a[k] === 'number' && typeof b[k] === 'number' ? lerp(a[k], b[k], t) : a[k];
      o.bumps = (t < 0.5 ? a.bumps : b.bumps) || [];
      o.keep = false;
      return o;
    }
  }
  return Object.assign({}, rows[rows.length - 1]);
}

/** insert step rings (hems) into a row list: steps [{at, inner, outer}] where inner/outer are callbacks */
function withSteps(rows, key, steps, lod) {
  if (!steps.length || lod >= 2) return rows;
  let out = rows.slice();
  for (const st of steps) {
    if (st.at <= out[0][key] || st.at >= out[out.length - 1][key]) continue;
    const r0 = interpRow(out, key, st.at);
    const below = Object.assign({}, r0, { step: -1, keep: true });
    const above = Object.assign({}, r0, { step: 1, keep: true });
    // remove control rows too close to the step
    out = out.filter((r) => Math.abs(r[key] - st.at) > 0.006 || r.keep);
    const idx = out.findIndex((r) => r[key] > st.at);
    if (st.dir > 0) out.splice(idx, 0, below, above);
    else out.splice(idx, 0, above, below);
    below[key] = st.at;
    above[key] = st.at;
    below.stepId = st;
    above.stepId = st;
  }
  return out;
}

/** torso radius (ellipse) at height y and azimuth theta (for hair / accessory clearance) */
function torsoRadiusAt(rows, y, th) {
  const r = interpRow(rows, 'y', y);
  const c = Math.cos(th);
  const s = Math.sin(th);
  const ra = r.a;
  const rb = s > 0 ? r.bF : r.bB;
  return { r: 1 / Math.sqrt((c * c) / (ra * ra) + (s * s) / (rb * rb)), dz: r.dz };
}

// ------------------------------------------------------------------------------------------------
// Head shape
// ------------------------------------------------------------------------------------------------

function gauss2(dx, sx, dy, sy) {
  return Math.exp(-(dx * dx) / (sx * sx) - (dy * dy) / (sy * sy));
}

/**
 * headPoint(P, theta, phi, out) → out [x,y,z] head-local offset from P.headC (analytic surface).
 */
function headPoint(P, th, ph, out) {
  const sp = Math.sin(ph);
  const dx = sp * Math.sin(th);
  const dy = Math.cos(ph);
  const dz = sp * Math.cos(th);
  const R = P.headR;
  let x = dx * R[0];
  let y = dy * R[1];
  let z = dz * R[2];
  // cranium bulge at the back / top
  if (dz < 0) z *= 1 + 0.07 * smooth(0, -0.8, dz) * smooth(-0.55, 0.15, dy);
  // jaw: narrower and recessed below the cheekbones
  const jt = smooth(0.0, -0.92, dy);
  x *= 1 - (P.female ? 0.09 : 0.04) * jt * jt + 0.05 * jt * (1 - jt) * 4;
  if (dz < 0.2) z *= 1 - 0.42 * jt * smooth(0.2, -0.6, dz);
  // chin / mouth / cheek
  const front = smooth(0.2, 0.9, dz);
  const atx = Math.abs(th);
  z += front * 0.008 * gauss2(atx, 0.5, dy + 0.58, 0.22);
  z += front * (P.female ? 0.003 : 0.006) * gauss2(atx, 0.3, dy + 0.86, 0.12);
  x += Math.sign(dx) * 0.004 * gauss2(atx - 0.85, 0.35, dy + 0.08, 0.2);
  // eye sockets + brow ridge + nasal bridge
  const eyeY = Math.cos(FACE.eyePhi);
  const sock = gauss2(atx - FACE.eyeTheta, 0.17, dy - eyeY, 0.12);
  z -= sock * 0.006;
  z += front * (P.female ? 0.002 : 0.0035) * gauss2(atx - 0.36, 0.3, dy - eyeY - 0.17, 0.06);
  z += front * 0.003 * gauss2(atx, 0.12, dy - eyeY, 0.16);
  // forehead flattening and temples
  if (dz > 0 && dy > 0.25) z *= 1 - 0.04 * smooth(0.25, 0.8, dy);
  x -= Math.sign(dx) * 0.003 * gauss2(atx - 1.2, 0.3, dy - 0.3, 0.25);
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}

const HEAD_TH = [
  [-Math.PI, -2.25, -1.57, -1.31, -1.05, -0.78, -0.52, -0.26, 0, 0.26, 0.52, 0.78, 1.05, 1.31, 1.57, 2.25, Math.PI],
  [-Math.PI, -1.9, -1.05, -0.45, 0, 0.45, 1.05, 1.9, Math.PI],
  [-Math.PI, -1.6, -0.6, 0.6, 1.6, Math.PI],
];
const HEAD_PH = [
  [0.001, 0.5, 0.92, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6, 2.8],
  [0.001, 0.75, 1.3, 1.75, 2.15, 2.5, 2.8],
  [0.001, 0.9, 1.7, 2.4, 2.8],
];

function headWeights(Wt, y, z, P) {
  Wt.clear();
  const k = smooth(P.headC[1] - 0.085, P.headC[1] - 0.125, y) * smooth(0.02, -0.04, z);
  Wt.add(B.head, 1 - k * 0.5);
  Wt.add(B.neck, k * 0.5);
}

function buildHead(b, P, lod, opts) {
  const ths = HEAD_TH[lod];
  const phs = HEAD_PH[lod];
  const C = P.headC;
  const p = [0, 0, 0];
  const grid = [];
  b.begin();
  const base = b.pos.length / 3;
  const cols = ths.length;
  for (let i = 0; i < phs.length; i++) {
    const row = [];
    for (let j = 0; j < cols; j++) {
      headPoint(P, ths[j], phs[i], p);
      const x = C[0] + p[0];
      const y = C[1] + p[1];
      const z = C[2] + p[2];
      row.push([x, y, z]);
      headWeights(W, y, z, P);
      b.vert(x, y, z, REGION.head, headU(ths[j]), headV(phs[i]), W, M_SKIN);
    }
    grid.push(row);
  }
  for (let i = 0; i < phs.length - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = base + i * cols + j;
      const c = a + cols;
      b.tri(a, c, c + 1);
      b.tri(a, c + 1, a + 1);
    }
  }
  b.end();
  // nose
  const eyeY = C[1] + Math.cos(FACE.eyePhi) * P.headR[1];
  const surfZ = (x, y) => {
    // z of the head surface at (x, y) near the front (numeric: march theta/phi)
    const ph = Math.acos(Math.max(-1, Math.min(1, (y - C[1]) / P.headR[1])));
    const th = Math.asin(Math.max(-1, Math.min(1, x / (P.headR[0] * Math.max(0.2, Math.sin(ph))))));
    headPoint(P, th, ph, p);
    return C[2] + p[2];
  };
  const nf = P.female ? 0.85 : 1;
  const ns = [1, 0.85, 1.12][opts.nose | 0] || 1;
  if (lod < 2) {
    b.begin();
    const rows = lod === 0
      ? [[0.012, 0.007, 0.001], [-0.004, 0.0075, 0.006], [-0.022, 0.009, 0.012], [-0.037, 0.0125, 0.019], [-0.046, 0.0155, 0.017], [-0.052, 0.011, 0.007]]
      : [[0.01, 0.007, 0.001], [-0.03, 0.011, 0.016], [-0.051, 0.012, 0.007]];
    const nr = [];
    for (const r of rows) {
      const y = eyeY + r[0] * nf;
      const w = r[1] * nf * ns;
      const h = r[2] * nf * ns;
      const z0 = surfZ(0, y) - 0.004;
      nr.push({ c: [0, y, z0], a: w, bF: h + 0.004, bB: 0.001, n: 2.2, v: 0 });
    }
    const rr = [];
    for (let k = 0; k < nr.length; k++) {
      const R = nr[k];
      const ring = [];
      const N = 5;
      for (let j = 0; j < N; j++) {
        const t = (j / (N - 1)) * Math.PI; // 0..π: right side → ridge → left side
        const x = -Math.cos(t) * R.a;
        const zz = R.c[2] + Math.sin(t) * R.bF;
        const y = R.c[1] - (k === nr.length - 1 ? Math.sin(t) * 0.004 : 0);
        const u = headU(Math.atan2(x, 0.09));
        const v = headV(Math.acos(Math.max(-1, Math.min(1, (y - C[1]) / P.headR[1]))));
        W.one(B.head);
        ring.push(b.vert(x, y, zz, REGION.head, u, v, W, M_SKIN));
      }
      rr.push(ring);
    }
    for (let k = 0; k < rr.length - 1; k++) {
      for (let j = 0; j < 4; j++) {
        b.tri(rr[k][j], rr[k][j + 1], rr[k + 1][j + 1]);
        b.tri(rr[k][j], rr[k + 1][j + 1], rr[k + 1][j]);
      }
    }
    const last = rr[rr.length - 1];
    const tip = rr[rr.length - 2];
    // underside (nostril base)
    b.tri(last[0], last[2], last[1]);
    b.tri(last[2], last[4], last[3]);
    b.tri(last[0], last[4], last[2]);
    void tip;
    b.end();
  }
  // ears
  if (lod === 0) {
    for (const s of [1, -1]) {
      b.begin();
      const ph0 = FACE.earPhi0;
      const ph1 = FACE.earPhi1;
      const th = s * 1.6;
      const ring = [];
      const N = 7;
      const pts = [];
      for (let j = 0; j < N; j++) {
        const t = j / (N - 1);
        const ph = lerp(ph0, ph1, t);
        headPoint(P, th, ph, p);
        pts.push([C[0] + p[0], C[1] + p[1], C[2] + p[2]]);
      }
      // outer rim points: pushed out and back
      const outer = [];
      for (let j = 0; j < N; j++) {
        const t = j / (N - 1);
        const bulge = Math.sin(t * Math.PI);
        const q = pts[j];
        outer.push([q[0] + s * (0.006 + 0.012 * bulge), q[1] + 0.003 * bulge, q[2] - 0.012 - 0.016 * bulge * (1 - t * 0.4)]);
      }
      for (let j = 0; j < N; j++) {
        W.one(B.head);
        const q = pts[j];
        const o = outer[j];
        const u = headU(th - s * 0.06);
        const v = headV(lerp(ph0, ph1, j / (N - 1)));
        ring.push([b.vert(q[0] - s * 0.003, q[1], q[2] + 0.004, REGION.head, u, v, W, M_SKIN), b.vert(o[0], o[1], o[2], REGION.head, headU(th + s * 0.1), v, W, M_SKIN)]);
      }
      // back face (towards the skull) and a front face
      for (let j = 0; j < N - 1; j++) {
        const a = ring[j][0];
        const c = ring[j][1];
        const d = ring[j + 1][1];
        const e = ring[j + 1][0];
        if (s > 0) {
          b.tri(a, c, d);
          b.tri(a, d, e);
        } else {
          b.tri(a, d, c);
          b.tri(a, e, d);
        }
      }
      // thickness: inner surface slightly behind
      const inner = [];
      for (let j = 0; j < N; j++) {
        const o = outer[j];
        W.one(B.head);
        inner.push(b.vert(o[0] - s * 0.004, o[1], o[2] + 0.006, REGION.head, headU(th + s * 0.1), headV(lerp(ph0, ph1, j / (N - 1))), W, M_SKIN));
      }
      for (let j = 0; j < N - 1; j++) {
        const a = ring[j][1];
        const c = inner[j];
        const d = inner[j + 1];
        const e = ring[j + 1][1];
        if (s > 0) {
          b.tri(a, d, c);
          b.tri(a, e, d);
        } else {
          b.tri(a, c, d);
          b.tri(a, d, e);
        }
      }
      b.end();
    }
  }
  return grid;
}

/** bilinear point on the rendered head grid (so decals sit on the real facets) */
function headGridPoint(P, lod, grid, th, ph, out) {
  const ths = HEAD_TH[lod];
  const phs = HEAD_PH[lod];
  let j = 0;
  while (j < ths.length - 2 && ths[j + 1] < th) j++;
  let i = 0;
  while (i < phs.length - 2 && phs[i + 1] < ph) i++;
  const tu = (th - ths[j]) / (ths[j + 1] - ths[j]);
  const tv = (ph - phs[i]) / (phs[i + 1] - phs[i]);
  const a = grid[i][j];
  const bb = grid[i][j + 1];
  const c = grid[i + 1][j];
  const d = grid[i + 1][j + 1];
  // match the triangle split (a, c, d) / (a, d, b)
  let x;
  let y;
  let z;
  if (tv >= tu) {
    x = a[0] + (c[0] - a[0]) * tv + (d[0] - c[0]) * tu;
    y = a[1] + (c[1] - a[1]) * tv + (d[1] - c[1]) * tu;
    z = a[2] + (c[2] - a[2]) * tv + (d[2] - c[2]) * tu;
  } else {
    x = a[0] + (bb[0] - a[0]) * tu + (d[0] - bb[0]) * tv;
    y = a[1] + (bb[1] - a[1]) * tu + (d[1] - bb[1]) * tv;
    z = a[2] + (bb[2] - a[2]) * tu + (d[2] - bb[2]) * tv;
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}

/**
 * face decals: eyelids (bone 'lids', collapsed by scale.y = 0) and mouth expressions (bones
 * mouthSmile / mouthOpen / mouthGrim, hidden by scale 0). They sample the rendered head grid and
 * float 1.5 mm above it. Region cells: lids → REGION.lids (2 cells), mouths → REGION.decal (3 cells).
 */
function buildFaceDecals(b, P, grid, anchors) {
  const C = P.headC;
  const q = [0, 0, 0];
  const off = 0.0016;
  const patch = (bone, th0, th1, ph0, ph1, nu, nv, region, cu0, cv0, cu1, cv1) => {
    b.begin();
    const idx = [];
    for (let i = 0; i <= nv; i++) {
      const row = [];
      const ph = lerp(ph0, ph1, i / nv);
      for (let j = 0; j <= nu; j++) {
        const th = lerp(th0, th1, j / nu);
        headGridPoint(P, 0, grid, th, ph, q);
        const dx = q[0] - C[0];
        const dy = q[1] - C[1];
        const dz = q[2] - C[2];
        const l = Math.hypot(dx, dy, dz) || 1;
        W.one(bone);
        row.push(b.vert(q[0] + (dx / l) * off, q[1] + (dy / l) * off, q[2] + (dz / l) * off, region, lerp(cu0, cu1, j / nu), lerp(cv0, cv1, i / nv), W, M_DECAL));
      }
      idx.push(row);
    }
    for (let i = 0; i < nv; i++) {
      for (let j = 0; j < nu; j++) {
        b.tri(idx[i][j], idx[i + 1][j], idx[i + 1][j + 1]);
        b.tri(idx[i][j], idx[i + 1][j + 1], idx[i][j + 1]);
      }
    }
    b.end();
  };
  const et = FACE.eyeTheta;
  const ep = FACE.eyePhi;
  // lids: cover the eye area from just above the crease down past the lower lash line
  const lp0 = ep - 0.15;
  const lp1 = ep + 0.075;
  patch(B.lids, et - 0.21, et + 0.21, lp0, lp1, 3, 2, REGION.lids, 0.52, 0.06, 0.98, 0.94);
  patch(B.lids, -et - 0.21, -et + 0.21, lp0, lp1, 3, 2, REGION.lids, 0.02, 0.06, 0.48, 0.94);
  headGridPoint(P, 0, grid, 0, lp0, q);
  anchors.lids = [0, q[1], q[2]];
  // mouths: 3 stacked cells of REGION.decal
  const mp = FACE.mouthPhi;
  const cells = [B.mouthSmile, B.mouthOpen, B.mouthGrim];
  for (let k = 0; k < 3; k++) patch(cells[k], -0.55, 0.55, mp - 0.17, mp + 0.15, 4, 2, REGION.decal, 0.04, k / 3 + 0.03, 0.96, (k + 1) / 3 - 0.03);
  headGridPoint(P, 0, grid, 0, mp, q);
  anchors.mouth = [0, q[1], q[2]];
}

// ------------------------------------------------------------------------------------------------
// Body parts
// ------------------------------------------------------------------------------------------------

function torsoWeights(Wt, y, x, z, P) {
  const ax = Math.abs(x);
  const s = x >= 0 ? 0 : 1;
  const hipsW = 1 - smooth(1.0, 1.13, y);
  const chestW = smooth(1.2, 1.31, y) * (1 - smooth(1.445, 1.5, y));
  const neckW = smooth(1.445, 1.5, y) * (1 - smooth(1.55, 1.6, y));
  const headW = smooth(1.55, 1.6, y);
  const spineW = Math.max(0, 1 - hipsW - chestW - neckW - headW);
  // legs pull the lowest rings
  const legK = smooth(0.93, 0.83, y) * smooth(0.015, 0.09, ax) * 0.55;
  Wt.add(B.hips, hipsW * (1 - legK));
  Wt.add(s === 0 ? B.hipTwL : B.hipTwR, hipsW * legK);
  // shoulders pull the upper outer rings
  const sh = smooth(0.1, 0.165, ax) * smooth(1.32, 1.4, y) * chestW;
  Wt.add(B.chest, chestW - sh);
  Wt.add(s === 0 ? B.clavicleL : B.clavicleR, sh * 0.55);
  Wt.add(s === 0 ? B.shoulderTwL : B.shoulderTwR, sh * 0.45);
  Wt.add(B.spine, spineW);
  Wt.add(B.neck, neckW);
  Wt.add(B.head, headW);
}

function limbWeights(Wt, s, side, arm) {
  const L = side > 0;
  const root = arm ? (L ? B.clavicleL : B.clavicleR) : B.hips;
  const tw = arm ? (L ? B.shoulderTwL : B.shoulderTwR) : L ? B.hipTwL : B.hipTwR;
  const up = arm ? (L ? B.upperArmL : B.upperArmR) : L ? B.upperLegL : B.upperLegR;
  const mid = arm ? (L ? B.elbowL : B.elbowR) : L ? B.kneeL : B.kneeR;
  const lo = arm ? (L ? B.lowerArmL : B.lowerArmR) : L ? B.lowerLegL : B.lowerLegR;
  const end = arm ? (L ? B.wristL : B.wristR) : L ? B.footL : B.footR;
  const endB = arm ? (L ? B.handL : B.handR) : L ? B.footL : B.footR;
  if (s < -0.06) {
    const k = smooth(-0.2, -0.06, s);
    Wt.add(root, 0.65 * (1 - k));
    Wt.add(tw, 0.35 + 0.65 * k);
  } else if (s < 0.3) {
    const k = smooth(-0.06, 0.3, s);
    Wt.add(tw, 1 - k);
    Wt.add(up, k);
  } else if (s < 0.84) Wt.add(up, 1);
  else if (s < 1.0) {
    const k = (s - 0.84) / 0.16;
    Wt.add(up, 1 - k);
    Wt.add(mid, k);
  } else if (s < 1.16) {
    const k = (s - 1.0) / 0.16;
    Wt.add(mid, 1 - k);
    Wt.add(lo, k);
  } else if (s < 1.86) Wt.add(lo, 1);
  else if (s < 2.0) {
    const k = (s - 1.86) / 0.14;
    Wt.add(lo, 1 - k);
    Wt.add(end, k);
  } else {
    const k = Math.min(1, (s - 2.0) / 0.1);
    Wt.add(end, 1 - k * 0.6);
    Wt.add(endB, k * 0.6);
  }
}

function buildTorso(b, P, lod, top, bottom, gear) {
  let rows = lodRows(torsoRows(P), lod, lod === 1 ? 3 : 4);
  const steps = [];
  const hem = top.dress ? 0 : top.hem;
  const waist = bottom.waist;
  if (hem > TORSO_Y0 + 0.02 && hem < 1.4) steps.push({ at: hem, dir: 1 });
  rows = withSteps(rows, 'y', steps, lod);
  const sides = [12, 6, 5][lod];
  const infl = (y, stepSide) => {
    let f = 0;
    const underTop = top.collar === 'none' ? false : y >= hem - 1e-4 && (stepSide === undefined || stepSide > 0 || y > hem + 1e-4);
    if (y <= waist + 0.01 || top.dress) f += bottom.inf * 0.7;
    if (underTop && y < (top.collar === 'tank' ? 1.38 : top.collar === 'none' ? 0 : 1.47)) {
      let ti = top.inf;
      if (top.vest && y > 1.0 && y < 1.43) ti += top.vest * smooth(1.0, 1.08, y) * (1 - smooth(1.36, 1.43, y));
      if (y > 1.43) ti *= 0.5;
      f += ti;
    }
    if (top.dress && y < 1.47 && y >= 0.9) f = Math.max(f, top.inf);
    return f;
  };
  const ring = rows.map((r) => {
    const f = infl(r.y, r.step);
    return { c: [0, r.y, 0], a: r.a + f, bF: r.bF + f * 1.05 + (r.step > 0 ? 0.002 : 0), bB: r.bB + f, n: r.n, dz: r.dz, bumps: r.bumps, v: torsoV(r.y) };
  });
  b.begin();
  loft(b, ring, {
    sides, side: [1, 0, 0], front: [0, 0, 1], region: REGION.torso, mat: M_CLOTH, capStart: true,
    wfn: (Wt, k, x, y, z) => torsoWeights(Wt, y, x, z, P),
  });
  b.end();
  return rows;
}

function limbRows(table, P, arm) {
  const m = P.mul;
  const fem = P.female;
  return table.map((t) => {
    let k = arm ? m.limb : Math.sqrt(m.limb);
    if (arm && fem) k *= 0.86;
    if (!arm && fem) k *= t[0] < 0.7 ? 1.03 : 0.9;
    if (arm && P.build === 'muscular' && t[0] > 0.0 && t[0] < 0.9) k *= 1.06;
    if (!arm && P.build === 'heavy' && t[0] < 0.6) k *= 1.06;
    return { s: t[0], a: t[1] * k, bF: t[2] * k, bB: t[3] * k, dz: t[4], keep: !!t[5] };
  });
}

function buildArm(b, P, side, lod, top, gear) {
  let rows = lodRows(limbRows(ARM_M, P, true), lod, lod === 1 ? 3 : 5);
  const sl = top.sleeve > 0 ? armS(P, top.sleeve) : -1;
  const steps = [];
  if (sl > 0.05 && sl < 1.95) steps.push({ at: sl, dir: 1 });
  rows = withSteps(rows, 's', steps, lod);
  const d = [0, 0, 0];
  armDir(side, d);
  const sideAx = [side * Math.cos(ARM_BIND), Math.sin(ARM_BIND), 0];
  const sh = [side * P.shX, P.shY, -0.018];
  const sides = [8, 5, 4][lod];
  const wide = top.wide || 0;
  const ring = rows.map((r) => {
    const s = r.s;
    const len = s <= 1 ? s * P.upperArm : P.upperArm + (s - 1) * P.foreArm;
    let f = 0;
    const covered = sl > 0 && (s < sl - 1e-4 || (Math.abs(s - sl) < 1e-4 && r.step !== undefined && r.step < 0 === false && r.step > 0 === false) || (Math.abs(s - sl) < 1e-4 && r.step === -1));
    // the sleeve stays under the torso's shoulder cap near the joint (no puffed shoulders)
    if (covered || (sl > 0 && Math.abs(s - sl) < 1e-4 && r.step < 0)) f = top.sInf * lerp(0.15, 1, smooth(-0.1, 0.3, s)) + (s > sl - 0.25 && top.sleeve < 0.3 ? 0.004 : 0);
    if (wide && covered && s > 0.4) f += wide * 0.03 * smooth(0.4, 1.2, s);
    // above the joint the tube dives into the torso (horizontal inward) instead of rising
    // and the deltoid top sits under the torso's shoulder cap
    const dive = (len < 0 ? 0.85 * len : 0) - 0.026 * (1 - smooth(0, 0.32, s));
    return { c: [sh[0] + d[0] * len, sh[1] + d[1] * len + dive, sh[2]], a: r.a + f, bF: r.bF + f, bB: r.bB + f, dz: r.dz, n: 2, v: limbV(s), s };
  });
  b.begin();
  loft(b, ring, {
    sides, side: sideAx, front: [0, 0, 1], region: REGION.arms, mat: M_CLOTH, capEnd: lod === 2,
    wfn: (Wt, k) => limbWeights(Wt, ring[k].s, side, true),
  });
  b.end();
}

function buildLeg(b, P, side, lod, bottom, shoe) {
  let rows = lodRows(limbRows(LEG_M, P, false), lod, lod === 1 ? 3 : 5);
  const len = bottom.len > 0.05 ? legS(P, bottom.len) : -1;
  const shaft = shoe.shaft > 0 ? legS(P, P.hipY - P.ankleY - shoe.shaft) : -1;
  const steps = [];
  if (len > 0.1 && len < 1.92) steps.push({ at: len, dir: 1 });
  if (shaft > 0.5 && shaft < 1.95) steps.push({ at: shaft, dir: -1 });
  rows = withSteps(rows, 's', steps, lod);
  const hx = side * P.hipX;
  const kneeX = hx + side * 0.004;
  const ankX = hx + side * 0.008;
  const sides = [8, 5, 4][lod];
  const ring = rows.map((r) => {
    const s = r.s;
    let x;
    let y;
    let z;
    if (s <= 1) {
      x = lerp(hx, kneeX, Math.max(0, s));
      y = P.hipY - s * (P.hipY - P.kneeY);
      z = lerp(0.004, 0.008, Math.max(0, s));
    } else {
      x = lerp(kneeX, ankX, s - 1);
      y = P.kneeY - (s - 1) * (P.kneeY - P.ankleY);
      z = lerp(0.008, -0.004, Math.min(1, s - 1));
    }
    let f = 0;
    const inPants = len > 0 && (s < len - 1e-4 || (Math.abs(s - len) < 1e-4 && r.step === -1));
    if (inPants) f += bottom.inf * (s < 0 ? 0.6 : 1) + bottom.flare * smooth(1.2, 1.9, s) * (len > 1.5 ? 1 : 0) + (len < 1 ? bottom.flare * smooth(len - 0.4, len, s) : 0);
    const inBoot = shaft > 0 && (s > shaft + 1e-4 || (Math.abs(s - shaft) < 1e-4 && r.step === 1));
    if (inBoot) f = Math.max(f, 0.012 * shoe.bulk + (shoe.shaft > 0.25 ? 0.01 : 0));
    // under a skirt / dress the hip-joint end of the thigh is never seen: slim it so the rotating
    // thigh top cannot push through the skirt's waist
    const g = bottom.hidden ? lerp(0.7, 1, smooth(-0.12, 0.3, s)) : 1;
    return { c: [x, y, z], a: r.a * g + f, bF: r.bF * g + f, bB: r.bB * g + f, dz: r.dz, n: 2, v: limbV(s), s };
  });
  b.begin();
  loft(b, ring, {
    sides, side: [side, 0, 0], front: [0, 0, 1], region: REGION.legs, mat: M_CLOTH,
    wfn: (Wt, k) => limbWeights(Wt, ring[k].s, side, false),
  });
  b.end();
}

/** hands: palm + mitten fingers (knuckle + mid joint) + thumb */
function buildHand(b, P, side, lod, gloves) {
  const d = [0, 0, 0];
  armDir(side, d);
  const sideAx = [side * Math.cos(ARM_BIND), Math.sin(ARM_BIND), 0];
  const wrist = [side * P.shX + d[0] * (P.upperArm + P.foreArm), P.shY + d[1] * (P.upperArm + P.foreArm), -0.018];
  const hl = P.hand;
  const L = side > 0;
  const hand = L ? B.handL : B.handR;
  const f1 = L ? B.fingersL : B.fingersR;
  const f2 = L ? B.fingertipsL : B.fingertipsR;
  const wr = L ? B.wristL : B.wristR;
  const hw = P.female ? 0.88 : 1;
  const mat = gloves ? M_LEATHER : M_SKIN;
  const R = swRegion(SW.hand);
  const ptAt = (t, out) => {
    out[0] = wrist[0] + d[0] * t;
    out[1] = wrist[1] + d[1] * t;
    out[2] = wrist[2] + d[2] * t;
    return out;
  };
  // cross-section: width along Z (thumb side +Z), thickness along the side axis (back of hand outward)
  //        t (along), width, thick, dz
  const rows = lod === 0
    ? [[-0.01, 0.026, 0.02, 0], [0.03, 0.036, 0.024, 0.002], [hl * 0.46, 0.043, 0.019, 0.003], [hl * 0.62, 0.04, 0.014, 0.001], [hl * 0.8, 0.037, 0.011, 0.001], [hl * 0.98, 0.022, 0.007, 0]]
    : [[-0.01, 0.026, 0.02, 0], [0.06, 0.042, 0.022, 0.003], [hl * 0.92, 0.03, 0.009, 0]];
  const wfn = (Wt, t) => {
    if (t < 0.02) Wt.add(wr, 0.5).add(hand, 0.5);
    else if (t < hl * 0.45) Wt.add(hand, 1);
    else if (t < hl * 0.56) {
      const k = (t - hl * 0.45) / (hl * 0.11);
      Wt.add(hand, 1 - k).add(f1, k);
    } else if (t < hl * 0.7) Wt.add(f1, 1);
    else if (t < hl * 0.78) {
      const k = (t - hl * 0.7) / (hl * 0.08);
      Wt.add(f1, 1 - k).add(f2, k);
    } else Wt.add(f2, 1);
  };
  const q = [0, 0, 0];
  const ring = rows.map((r, i) => {
    ptAt(r[0], q);
    return { c: q.slice(), a: r[2] * hw, bF: r[1] * hw, bB: r[1] * hw, n: i >= 3 ? 3.2 : 2.6, v: 0.15 + 0.7 * (r[0] / hl), t: r[0], dz: r[3] };
  });
  b.begin();
  loft(b, ring, {
    sides: lod === 0 ? 8 : 4, side: sideAx, front: [0, 0, 1], region: R, mat, capEnd: true,
    uMap: (u) => (L ? u : u),
    wfn: (Wt, k) => wfn(Wt, ring[k].t),
  });
  b.end();
  if (lod === 0) {
    // thumb: from the palm base on the +Z side, angled forward / down
    b.begin();
    const base = ptAt(0.022, [0, 0, 0]);
    const dirT = [d[0] * 0.75 - sideAx[0] * 0.25, d[1] * 0.75 - sideAx[1] * 0.25, 0.6];
    const l = Math.hypot(dirT[0], dirT[1], dirT[2]);
    dirT[0] /= l;
    dirT[1] /= l;
    dirT[2] /= l;
    const tl = 0.062 * hw;
    const tr = [[0.0, 0.014], [0.022, 0.0125], [0.042, 0.011], [tl, 0.006]];
    const tRing = tr.map((r) => ({ c: [base[0] + dirT[0] * r[0] - sideAx[0] * 0.004, base[1] + dirT[1] * r[0] - sideAx[1] * 0.004, base[2] + 0.024 * hw + dirT[2] * r[0]], a: r[1] * 0.85, bF: r[1], bB: r[1], n: 2, v: 0.3 + r[0] * 3, t: r[0] }));
    // ring frame: perpendicular to dirT
    const fx = [sideAx[0], sideAx[1], sideAx[2]];
    const fzz = [dirT[1] * fx[2] - dirT[2] * fx[1], dirT[2] * fx[0] - dirT[0] * fx[2], dirT[0] * fx[1] - dirT[1] * fx[0]];
    loft(b, tRing, {
      sides: 5, side: fx, front: fzz, region: R, mat, capEnd: true,
      wfn: (Wt, k) => (k < 2 ? Wt.add(hand, 1) : Wt.add(hand, 0.6).add(f1, 0.4)),
    });
    b.end();
  }
}

/** shoe / foot loft along +Z from the heel to the toe */
function buildShoe(b, P, side, lod, shoe, type) {
  const x0 = side * (P.hipX + 0.008);
  const L = side > 0;
  const foot = L ? B.footL : B.footR;
  const toes = L ? B.toesL : B.toesR;
  const ank = L ? B.lowerLegL : B.lowerLegR;
  const k = shoe.bulk * (P.female ? 0.9 : 1);
  const open = shoe.open | 0;
  const lift = shoe.geta ? 0.035 : 0;
  //           z      halfW  top     bottom
  let rows = [
    [-0.072, 0.024, 0.055, 0.004],
    [-0.06, 0.036, 0.075, 0],
    [-0.025, 0.042, 0.095, 0],
    [0.03, 0.046, 0.084, 0],
    [0.09, 0.05, 0.062, 0],
    [0.14, 0.049, 0.048, 0],
    [0.18, 0.04, 0.036, 0.001],
    [0.205, 0.022, 0.024, 0.004],
  ];
  if (open) rows = rows.map((r) => [r[0], r[1] * 0.94, r[2] * (r[0] > 0.0 ? 0.82 : 0.95), r[3]]);
  if (shoe.pointy) rows = rows.map((r) => [r[0] * (r[0] > 0 ? 1.04 : 1), r[1] * (r[0] > 0.12 ? 0.85 : 0.97), r[2] * (r[0] > 0.1 ? 0.88 : 1), r[3]]);
  rows = lod === 0 ? [rows[0], rows[1], rows[2], rows[3], rows[4], rows[6], rows[7]] : lod === 1 ? [rows[0], rows[2], rows[4], rows[7]] : [rows[2], rows[6]];
  const sides = [8, 4, 4][lod];
  const ring = rows.map((r) => {
    const h = (r[2] - r[3]) * 0.5;
    return { c: [x0 + side * (r[0] > 0.1 ? -0.004 : 0), r[3] + h + lift, r[0] * k], a: h * (r[0] < -0.05 ? 0.9 : 1), bF: r[1] * k, bB: r[1] * k, n: 3.0, v: (r[0] + 0.08) / 0.3, z: r[0] };
  });
  b.begin();
  // the shoe loft runs along +Z: ring "side" axis = +Y (height), "front" axis = X (width)
  loft(b, ring, {
    sides, side: [0, 1, 0], front: [side, 0, 0], region: REGION.shoes, mat: type === 'leather' || type === 'loafers' || type === 'pumps' || type === 'boots' ? M_LEATHER : open ? M_SKIN : M_CLOTH,
    capStart: true, capEnd: true,
    wfn: (Wt, kk) => {
      const z = ring[kk].z;
      if (z < -0.03) Wt.add(foot, 0.85).add(ank, 0.15);
      else if (z < 0.09) Wt.add(foot, 1);
      else if (z < 0.14) {
        const t = (z - 0.09) / 0.05;
        Wt.add(foot, 1 - t).add(toes, t);
      } else Wt.add(toes, 1);
    },
  });
  b.end();
  if (shoe.geta && lod < 2) {
    // wooden plank + two teeth
    b.begin();
    W.one(foot);
    box(b, [x0, 0.03, 0.065], [0.05, 0.008, 0.13], SW.wood, W, M_SOFT);
    W.one(foot);
    box(b, [x0, 0.013, 0.0], [0.045, 0.013, 0.012], SW.wood, W, M_SOFT);
    W.one(toes);
    box(b, [x0, 0.013, 0.15], [0.045, 0.013, 0.012], SW.wood, W, M_SOFT);
    b.end();
  } else if (shoe.open === 1 && lod < 2) {
    b.begin();
    W.one(foot);
    box(b, [x0, 0.006, 0.065], [0.05, 0.006, 0.14], SW.sole, W, M_SOFT);
    b.end();
  } else if (type === 'pumps' && lod < 2) {
    b.begin();
    W.one(foot);
    box(b, [x0, 0.018, -0.055], [0.014, 0.018, 0.014], SW.sole, W, M_LEATHER);
    b.end();
  }
}

/** axis-aligned box (half extents) with swatch uv, single weight set (W) */
function box(b, c, h, sw, Wt, m) {
  const v = [];
  for (let i = 0; i < 8; i++) {
    const x = c[0] + (i & 1 ? h[0] : -h[0]);
    const y = c[1] + (i & 2 ? h[1] : -h[1]);
    const z = c[2] + (i & 4 ? h[2] : -h[2]);
    v.push(b.swv(x, y, z, sw, Wt, m));
  }
  const f = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  for (const q of f) {
    b.tri(v[q[0]], v[q[1]], v[q[2]]);
    b.tri(v[q[0]], v[q[2]], v[q[3]]);
  }
}

/** oriented rounded box via a loft of superellipse rings along a local axis */
function roundBox(b, c, ax, h, sw, wfn, m, sides, regionUV) {
  // ax: {u:[x,y,z] (length axis), s:[...] (width axis), f:[...] (depth axis)}, h: [halfLen, halfW, halfD]
  const rows = [-1, -0.92, 0.92, 1];
  const ring = rows.map((t, i) => {
    const e = i === 0 || i === 3 ? 0.8 : 1;
    return { c: [c[0] + ax.u[0] * h[0] * t, c[1] + ax.u[1] * h[0] * t, c[2] + ax.u[2] * h[0] * t], a: h[1] * e, bF: h[2] * e, bB: h[2] * e, n: 5, v: (t + 1) / 2 };
  });
  const r = regionUV || swRegion(sw);
  loft(b, ring, { sides: sides || 8, side: ax.s, front: ax.f, region: r, mat: m, capStart: true, capEnd: true, wfn });
}

function swRegion(sw) {
  const col = sw % 2;
  const row = (sw / 2) | 0;
  const R = REGION.sw;
  const cw = R[2] / 2;
  const ch = R[3] / 12;
  return [R[0] + col * cw + cw * 0.3, R[1] + row * ch + ch * 0.3, cw * 0.4, ch * 0.4];
}

// ------------------------------------------------------------------------------------------------
// Garment extras: collars, hoods, skirts / coats / robes, wide sleeves, pouches, belts
// ------------------------------------------------------------------------------------------------

function buildSkirt(b, P, lod, yTop, yBot, flare, split, torsoRowsList, kind, yWaist) {
  const yRef = yWaist || yTop;
  const n = lod === 0 ? 5 : lod === 1 ? 3 : 2;
  const sides = [16, 10, 6][lod];
  const ring = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = lerp(yTop, yBot, t);
    const tr = interpRow(torsoRowsList, 'y', Math.max(0.82, y));
    const below = Math.max(0, 0.86 - y);
    // around the legs: hip width + leg spread allowance + flare
    // follows the waist, then just clears the hip joints / thighs (the hanging arms pass close by)
    const legR = P.hipX + 0.108 - below * 0.06;
    const k = smooth(1.0, 0.93, y);
    let a = lerp(tr.a, Math.max(tr.a, legR), k) + 0.012 + flare * t;
    // clear the thighs (front / back of the legs reach ~0.11 m); boxier section lower down
    let bF = Math.max(tr.bF, 0.128) + 0.014 + flare * t * 0.9;
    let bB = Math.max(tr.bB, 0.128) + 0.012 + flare * t * 0.9;
    if (kind === 'robe') {
      a = lerp(tr.a + 0.014, P.hipX + 0.07, smooth(0.85, 0.3, y));
      bF = lerp(tr.bF + 0.016, 0.09, smooth(0.85, 0.3, y));
      bB = lerp(tr.bB + 0.014, 0.095, smooth(0.85, 0.3, y));
    }
    ring.push({ c: [0, y, 0], a, bF, bB, n: kind === 'robe' ? 2.3 : 2.4 + 0.5 * k, dz: tr.dz, v: 0.04 + 0.92 * t, y, m: M_CLOTH, bumps: tr.bumps && y > 0.83 ? tr.bumps : undefined });
  }
  // lip at the hem so the skirt has thickness
  const last = ring[ring.length - 1];
  ring.push(Object.assign({}, last, { a: last.a - 0.008, bF: last.bF - 0.008, bB: last.bB - 0.008, c: [0, last.c[1] + 0.012, 0], v: 0.99 }));
  const wfn = (Wt, k, x, y, z) => {
    const depth = smooth(yRef, yRef - 0.35, y);
    const kneeD = smooth(P.kneeY + 0.05, P.kneeY - 0.15, y);
    const side = Math.max(-1, Math.min(1, x / 0.09));
    const wl = 0.5 + 0.5 * side;
    // the front follows the swinging thighs closely (no knees through the cloth)
    const front = z > 0 ? 1 : 0.7;
    Wt.add(B.hips, 1 - depth * 0.92 * front);
    const legW = depth * 0.92 * front;
    Wt.add(B.hipTwL, legW * wl * (1 - kneeD) * 0.5);
    Wt.add(B.upperLegL, legW * wl * (1 - kneeD * 0.4) * 0.5);
    Wt.add(B.kneeL, legW * wl * kneeD * 0.6);
    Wt.add(B.hipTwR, legW * (1 - wl) * (1 - kneeD) * 0.5);
    Wt.add(B.upperLegR, legW * (1 - wl) * (1 - kneeD * 0.4) * 0.5);
    Wt.add(B.kneeR, legW * (1 - wl) * kneeD * 0.6);
  };
  b.begin();
  loft(b, ring, { sides, side: [1, 0, 0], front: [0, 0, 1], region: REGION.skirt, mat: M_CLOTH, wfn, partial: split ? [0.53, 1.47] : undefined, uMap: split ? (u) => (u > 1 ? u - 1 : u) : undefined });
  b.end();
}

function buildCollar(b, P, lod, type, torsoRowsList) {
  if (lod > 0) return;
  const y0 = P.female ? 1.448 : 1.458;
  const tr = interpRow(torsoRowsList, 'y', y0 + 0.01);
  const tall = type === 'stand' ? 0.034 : type === 'high' ? 0.03 : 0.026;
  const open = type === 'collar' || type === 'lapel' ? [0.56, 1.44] : type === 'high' ? [0.52, 1.48] : [0.5, 1.5];
  const rows = [
    { c: [0, y0 - 0.006, 0], a: tr.a + 0.004, bF: tr.bF + 0.004, bB: tr.bB + 0.004, n: 2, dz: tr.dz, v: 0.9 },
    { c: [0, y0 + tall * 0.6, 0], a: tr.a * 0.96 + 0.009, bF: tr.bF * 0.96 + 0.009, bB: tr.bB + 0.009, n: 2, dz: tr.dz, v: 0.45 },
    { c: [0, y0 + tall, 0], a: tr.a * 0.94 + (type === 'collar' ? 0.016 : 0.008), bF: tr.bF * 0.94 + (type === 'collar' ? 0.018 : 0.008), bB: tr.bB + (type === 'collar' ? 0.014 : 0.008), n: 2, dz: tr.dz - 0.003, v: 0.1 },
  ];
  if (type === 'collar' || type === 'lapel') {
    // folded collar: the top ring flares out and down
    rows.push({ c: [0, y0 + tall * 0.25, 0], a: tr.a + 0.022, bF: tr.bF + 0.024, bB: tr.bB + 0.02, n: 2, dz: tr.dz - 0.004, v: 0.05 });
  }
  b.begin();
  const sw = swRegion(SW.collar);
  loft(b, rows, {
    sides: 14, side: [1, 0, 0], front: [0, 0, 1], region: sw, mat: M_CLOTH, partial: open, uMap: (u) => 0.5,
    wfn: (Wt, k, x, y) => Wt.add(B.chest, 0.6 - k * 0.1).add(B.neck, 0.4 + k * 0.1),
  });
  b.end();
}

function buildHood(b, P, lod) {
  if (lod > 1) return;
  const y = P.female ? 1.44 : 1.452;
  const rows = [];
  const n = lod === 0 ? 6 : 4;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const ang = lerp(-1.25, 1.25, t);
    const r = 0.1 + 0.012 * Math.cos(ang * 1.2);
    rows.push({ c: [Math.sin(ang) * r * 0.95, y + 0.01 + 0.012 * Math.cos(ang), -0.03 - Math.cos(ang) * r * 0.72], a: 0.028 * (0.6 + 0.4 * Math.cos(ang)), bF: 0.03, bB: 0.03, n: 2, v: t });
  }
  // the hood lies around the back of the neck: ring frame side = up, front = outward (approx)
  b.begin();
  loft(b, rows, {
    sides: lod === 0 ? 6 : 4, side: [0, 1, 0], front: [0, 0, -1], region: swRegion(SW.hood), mat: M_CLOTH, capStart: true, capEnd: true,
    wfn: (Wt) => Wt.add(B.chest, 0.85).add(B.neck, 0.15),
  });
  b.end();
}

function buildVestGear(b, P, lod, type) {
  if (lod > 1) return;
  b.begin();
  const zf = P.female ? 0.115 : 0.12;
  if (type === 'swat' || type === 'soldier') {
    for (const x of [-0.07, 0, 0.07]) {
      W.clear().add(B.spine, 0.6).add(B.chest, 0.4);
      box(b, [x, 1.13, zf + 0.02], [0.028, 0.034, 0.018], SW.top2, W, M_CLOTH);
    }
    if (type === 'swat' && lod === 0) {
      W.clear().add(B.chest, 1);
      box(b, [0.08, 1.33, zf + 0.025], [0.022, 0.036, 0.012], SW.black, W, M_PLASTIC);
    }
  }
  // utility belt pouches / holster
  if (type === 'police' || type === 'swat' || type === 'soldier') {
    W.clear().add(B.hips, 1);
    box(b, [-0.165, 0.95, 0.0], [0.018, 0.055, 0.035], SW.black, W, M_LEATHER);
    if (lod === 0) {
      W.clear().add(B.hips, 1);
      box(b, [0.16, 0.97, 0.02], [0.016, 0.03, 0.025], SW.black, W, M_LEATHER);
    }
  }
  if (type === 'firefighter' && lod === 0) {
    W.clear().add(B.chest, 1);
    box(b, [0.075, 1.34, zf + 0.03], [0.022, 0.03, 0.012], SW.black, W, M_PLASTIC);
  }
  b.end();
}

// ------------------------------------------------------------------------------------------------
// Hair
// ------------------------------------------------------------------------------------------------

export const HL_KNOTS = [0, 0.5, 0.9, 1.3, 1.55, 1.85, 2.3, 2.8, Math.PI];
export const HAIRLINES = {
  short: [0.95, 0.98, 1.12, 1.62, 1.42, 1.52, 1.85, 2.05, 2.1],
  slick: [0.78, 0.85, 1.05, 1.58, 1.42, 1.52, 1.85, 2.05, 2.1],
  sidepart: [1.12, 1.1, 1.18, 1.62, 1.42, 1.52, 1.85, 2.05, 2.1],
  spiky: [1.0, 1.02, 1.12, 1.6, 1.42, 1.52, 1.85, 2.05, 2.1],
  curly: [0.98, 1.0, 1.15, 1.62, 1.44, 1.55, 1.9, 2.05, 2.1],
  bob: [1.36, 1.36, 1.5, 2.0, 2.06, 2.06, 2.06, 2.06, 2.06],
  long: [1.22, 1.3, 1.55, 1.95, 2.0, 2.0, 2.0, 2.0, 2.0],
  hime: [1.37, 1.37, 1.42, 2.1, 2.0, 2.0, 2.0, 2.0, 2.0],
  ponytail: [0.9, 0.95, 1.1, 1.5, 1.42, 1.55, 1.8, 1.95, 2.0],
  twintails: [1.33, 1.33, 1.25, 1.52, 1.42, 1.55, 1.8, 1.95, 2.0],
};

export function knotLerp(knots, vals, x) {
  if (x <= knots[0]) return vals[0];
  for (let i = 0; i < knots.length - 1; i++) {
    if (x <= knots[i + 1]) return lerp(vals[i], vals[i + 1], (x - knots[i]) / (knots[i + 1] - knots[i]));
  }
  return vals[vals.length - 1];
}

function hairWeights(Wt, y, P) {
  const h = P.headC[1];
  if (y > h - 0.1) return Wt.add(B.head, 1);
  const k = smooth(h - 0.1, h - 0.26, y);
  Wt.add(B.head, 1 - k);
  Wt.add(B.neck, k * 0.3);
  Wt.add(B.chest, k * 0.7);
  return Wt;
}

function buildHair(b, P, lod, style, hatType, torsoRowsList) {
  const S = HAIR_STYLES[style] || {};
  if (style === 'bald' || style === 'buzz') return;
  const C = P.headC;
  const p = [0, 0, 0];
  const helmetFull = hatType === 'helmet_moto';
  if (helmetFull) return;
  const hat = !!hatType && hatType !== 'hachimaki';
  let vol = S.vol || 0.012;
  if (hat) vol = Math.min(vol, 0.008);
  const lineVals = HAIRLINES[style] || HAIRLINES.short;
  const cols = [16, 9, 6][lod];
  const capRows = [6, 3, 2][lod];
  const dropRows = S.drop ? [3, 2, 1][lod] : 0;
  const part = S.part ? 1 : 0;
  const fringe = S.fringe || 0;
  // hat rim (hair above it is hidden)
  const rimPhi = (th) => {
    const a = Math.abs(th);
    return hatType === 'cap' || hatType === 'cap_back' || hatType === 'police_cap' || hatType === 'pilot_cap' ? lerp(1.18, 1.62, a / Math.PI) : hatType === 'beanie' ? lerp(1.2, 1.7, a / Math.PI) : hatType === 'chef' ? lerp(1.12, 1.55, a / Math.PI) : lerp(1.12, 1.6, a / Math.PI);
  };
  const grid = [];
  b.begin();
  const base = b.pos.length / 3;
  const ncol = cols + 1;
  for (let j = 0; j <= cols; j++) {
    const th = -Math.PI + (j / cols) * Math.PI * 2;
    const a = Math.abs(th);
    let line = knotLerp(HL_KNOTS, lineVals, a);
    if (part && th < 0 && a < 1.2) line += 0.18 * (1 - a / 1.2); // side-swept fringe on the right
    if (part && th > 0 && a < 0.9) line -= 0.08 * (1 - a / 0.9);
    const ph0 = hat ? Math.min(rimPhi(th), line - 0.06) : 0.001;
    const col = [];
    const total = capRows + dropRows + 1;
    for (let i = 0; i <= capRows; i++) {
      const s = i / capRows;
      const ph = lerp(ph0, line, s);
      headPoint(P, th, ph, p);
      const l = Math.hypot(p[0], p[1], p[2]) || 1;
      // thickness: full on top, thinner at the edge; fringe keeps a thick, lifted edge
      let tk = vol * (1 - 0.65 * smooth(0.45, 1, s));
      // volume on the crown / front top so the hair does not read as a swim cap
      if (!hat && !S.back) tk *= 1 + (S.curly ? 0.2 : 0.7) * smooth(1.25, 0.35, ph) * (a < 2.2 ? 1 : 0.6);
      if (a < 0.9 && fringe) tk = Math.max(tk, (0.004 + 0.004 * fringe) * smooth(0.5, 1, s));
      if (S.back && th > -1 && th < 1) tk *= 0.8;
      if (S.curly) tk *= 1 + 0.35 * Math.sin(th * 5 + s * 9) * Math.sin(s * 7 + th * 3);
      if (part) tk *= 1 + 0.25 * smooth(0, -1, th) * (1 - s);
      tk = Math.max(tk, 0.0028);
      // jagged fringe edge
      let jag = 0;
      if (fringe && a < 1.0 && i === capRows) jag = (j % 2 ? 0.012 : -0.006) * (lod === 0 ? 1 : 0);
      const ph2 = ph + jag;
      if (jag) headPoint(P, th, ph2, p);
      const l2 = Math.hypot(p[0], p[1], p[2]) || 1;
      const x = C[0] + p[0] + (p[0] / l2) * tk;
      const y = C[1] + p[1] + (p[1] / l2) * tk;
      const z = C[2] + p[2] + (p[2] / l2) * tk;
      void l;
      col.push([x, y, z, i / total]);
    }
    // drop rows (long styles)
    if (dropRows) {
      const last = col[col.length - 1];
      const isBack = smooth(1.7, 2.4, a);
      const isSide = smooth(0.7, 1.2, a) * (1 - isBack);
      let L = isBack * S.drop + isSide * Math.min(S.drop, (S.side || 0) * 0.09);
      if (style === 'hime' && a > 0.85 && a < 1.3) L = Math.max(L, 0.09);
      if (style === 'bob') L = (isBack + isSide) * S.drop;
      const ang = Math.atan2(last[0], last[2] - C[2]);
      for (let r = 1; r <= dropRows; r++) {
        const t = r / dropRows;
        const y = last[1] - L * t;
        let rad = Math.hypot(last[0], last[2] - C[2]);
        // keep clear of the neck / shoulders / back
        if (y < C[1] - 0.06) {
          const tr = torsoRadiusAt(torsoRowsList, Math.max(0.9, y), Math.atan2(Math.cos(ang), Math.sin(ang)));
          rad = Math.max(rad * (style === 'bob' ? 1 - 0.12 * t * t : 1 + 0.06 * t), tr.r + 0.014);
        } else if (style === 'bob') rad *= 1 - 0.1 * t * t;
        col.push([Math.sin(ang) * rad, y, C[2] + Math.cos(ang) * rad + (y < 1.45 ? -0.004 : 0), (capRows + r) / total]);
      }
    }
    // inner lip
    const e = col[col.length - 1];
    const toC = Math.hypot(e[0], e[2] - C[2]) || 1;
    col.push([e[0] - (e[0] / toC) * 0.006, e[1] + 0.006, e[2] - ((e[2] - C[2]) / toC) * 0.006, 1]);
    grid.push(col);
  }
  const nrows = grid[0].length;
  for (let i = 0; i < nrows; i++) {
    for (let j = 0; j <= cols; j++) {
      const q = grid[j][i];
      hairWeights(W.clear(), q[1], P);
      b.vert(q[0], q[1], q[2], REGION.hair, j / cols, q[3], W, M_HAIR);
    }
  }
  for (let i = 0; i < nrows - 1; i++) {
    for (let j = 0; j < cols; j++) {
      const a = base + i * ncol + j;
      const c = a + ncol;
      b.tri(a, c, c + 1);
      b.tri(a, c + 1, a + 1);
    }
  }
  b.end();
  // extras
  if (S.spikes && !hat) {
    b.begin();
    const n = lod === 0 ? 11 : 6;
    for (let k = 0; k < n; k++) {
      const th = -Math.PI + ((k + 0.5) / n) * Math.PI * 2 + (k % 2) * 0.2;
      const ph = 0.35 + 0.5 * ((k * 7) % 5) / 5;
      spike(b, P, th, ph, 0.05 + 0.02 * ((k * 3) % 3) / 2, 0.018, vol, lod);
    }
    b.end();
  }
  if (S.mohawk && !hat) {
    b.begin();
    const n = lod === 0 ? 7 : 4;
    for (let k = 0; k < n; k++) {
      const al = lerp(-0.95, 1.9, k / (n - 1));
      spike(b, P, al < 0 ? 0 : Math.PI, Math.max(0.05, Math.abs(al)), 0.075 - 0.02 * Math.abs(k / (n - 1) - 0.4), 0.022, 0.004, lod, k / (n - 1));
    }
    b.end();
  }
  if (S.tail) tube(b, P, lod, [[0, C[1] + 0.03, C[2] - P.headR[2] * 1.02, 0.024], [0, C[1] + 0.0, C[2] - P.headR[2] * 1.22, 0.026], [0, C[1] - 0.09, C[2] - P.headR[2] * 1.32, 0.024], [0, C[1] - 0.2, C[2] - P.headR[2] * 1.3, 0.017], [0, C[1] - 0.27, C[2] - P.headR[2] * 1.22, 0.006]]);
  if (S.twin) {
    for (const s of [1, -1]) {
      const x = s * P.headR[0] * 1.02;
      tube(b, P, lod, [[x * 0.9, C[1] + 0.055, C[2] - 0.035, 0.02], [x * 1.2, C[1] + 0.045, C[2] - 0.045, 0.024], [x * 1.42, C[1] - 0.06, C[2] - 0.04, 0.023], [x * 1.5, C[1] - 0.17, C[2] - 0.03, 0.017], [x * 1.45, C[1] - 0.25, C[2] - 0.02, 0.006]]);
    }
  }
  if (S.bun && !hat) {
    b.begin();
    hairWeights(W.clear(), C[1] + 0.1, P);
    ellipsoid(b, [0, C[1] + P.headR[1] * 0.78, C[2] - P.headR[2] * 0.62], [0.036, 0.032, 0.034], lod === 0 ? 8 : 6, lod === 0 ? 5 : 4, REGION.hair, M_HAIR);
    b.end();
  }
}

function spike(b, P, th, ph, len, r, vol, lod, ridge) {
  const C = P.headC;
  const p = [0, 0, 0];
  headPoint(P, th, ph, p);
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  const n = [p[0] / l, p[1] / l, p[2] / l];
  // lean backwards
  const dir = [n[0] * 0.8, n[1] * 0.8 + 0.25, n[2] * 0.8 - 0.35];
  const dl = Math.hypot(dir[0], dir[1], dir[2]);
  const base = [C[0] + p[0] + n[0] * (vol * 0.4), C[1] + p[1] + n[1] * (vol * 0.4), C[2] + p[2] + n[2] * (vol * 0.4)];
  const tip = [base[0] + (dir[0] / dl) * len, base[1] + (dir[1] / dl) * len, base[2] + (dir[2] / dl) * len];
  // base ring perpendicular to the spike
  const ax = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
  let s = [ax[1], -ax[0], 0];
  if (Math.hypot(s[0], s[1]) < 0.1) s = [1, 0, 0];
  const sl = Math.hypot(s[0], s[1], s[2]);
  s = [s[0] / sl, s[1] / sl, s[2] / sl];
  const f = [ax[1] * s[2] - ax[2] * s[1], ax[2] * s[0] - ax[0] * s[2], ax[0] * s[1] - ax[1] * s[0]];
  const N = lod === 0 ? 4 : 3;
  const flat = ridge !== undefined ? 0.35 : 1;
  W.one(B.head);
  const ti = b.vert(tip[0], tip[1], tip[2], REGION.hair, 0.5, 0.05, W, M_HAIR);
  const ring = [];
  for (let k = 0; k <= N; k++) {
    const a = (k / N) * Math.PI * 2;
    const x = base[0] + (s[0] * Math.cos(a) * flat + f[0] * Math.sin(a)) * r;
    const y = base[1] + (s[1] * Math.cos(a) * flat + f[1] * Math.sin(a)) * r;
    const z = base[2] + (s[2] * Math.cos(a) * flat + f[2] * Math.sin(a)) * r;
    ring.push(b.vert(x, y, z, REGION.hair, k / N, 0.6, W, M_HAIR));
  }
  for (let k = 0; k < N; k++) b.tri(ti, ring[k], ring[k + 1]);
}

function tube(b, P, lod, pts) {
  b.begin();
  const rows = pts.map((q, i) => ({ c: [q[0], q[1], q[2]], a: q[3], bF: q[3] * 1.05, bB: q[3] * 1.05, n: 2, v: i / (pts.length - 1) }));
  // per-ring frames are approximated with a fixed frame (tails hang mostly downwards)
  const P0 = pts[0];
  const P1 = pts[pts.length - 1];
  const ax = [P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]];
  const l = Math.hypot(ax[0], ax[1], ax[2]) || 1;
  const u = [ax[0] / l, ax[1] / l, ax[2] / l];
  let s = [1, 0, 0];
  const dp = s[0] * u[0];
  s = [s[0] - u[0] * dp, s[1] - u[1] * dp, s[2] - u[2] * dp];
  const sl = Math.hypot(s[0], s[1], s[2]) || 1;
  s = [s[0] / sl, s[1] / sl, s[2] / sl];
  const f = [u[1] * s[2] - u[2] * s[1], u[2] * s[0] - u[0] * s[2], u[0] * s[1] - u[1] * s[0]];
  loft(b, rows, {
    sides: lod === 0 ? 7 : 5, side: s, front: f, region: REGION.hair, mat: M_HAIR, capEnd: true,
    wfn: (Wt, k) => {
      const t = k / (rows.length - 1);
      Wt.add(B.head, 1 - smooth(0.1, 0.6, t));
      Wt.add(B.hairTail, smooth(0.1, 0.6, t));
    },
  });
  b.end();
}

function ellipsoid(b, c, r, cols, rows, region, m, wfnOverride, phMax) {
  const base = b.pos.length / 3;
  const pm = phMax || Math.PI;
  for (let i = 0; i <= rows; i++) {
    const ph = (i / rows) * pm;
    for (let j = 0; j <= cols; j++) {
      const th = (j / cols) * Math.PI * 2;
      const x = c[0] + Math.sin(ph) * Math.sin(th) * r[0];
      const y = c[1] + Math.cos(ph) * r[1];
      const z = c[2] + Math.sin(ph) * Math.cos(th) * r[2];
      if (wfnOverride) wfnOverride(W.clear(), x, y, z);
      b.vert(x, y, z, region, j / cols, i / rows, W, m);
    }
  }
  const nc = cols + 1;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = base + i * nc + j;
      b.tri(a, a + nc, a + nc + 1);
      b.tri(a, a + nc + 1, a + 1);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Hats & head gear
// ------------------------------------------------------------------------------------------------

/** dome shell over the skull: phi from 0 to rim(th), offset `off` from the head surface */
function dome(b, P, lod, rim, off, region, m, swOverride, scaleTop) {
  const C = P.headC;
  const p = [0, 0, 0];
  const cols = [14, 8, 6][lod];
  const rows = [4, 2, 2][lod];
  const base = b.pos.length / 3;
  const r = swOverride !== undefined ? swRegion(swOverride) : region;
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= cols; j++) {
      const th = -Math.PI + (j / cols) * Math.PI * 2;
      const ph = Math.max(0.001, (i / rows) * rim(th));
      headPoint(P, th, ph, p);
      const l = Math.hypot(p[0], p[1], p[2]) || 1;
      const o = typeof off === 'function' ? off(th, ph, i / rows) : off;
      const st = scaleTop ? scaleTop(i / rows) : 0;
      const x = C[0] + p[0] + (p[0] / l) * o;
      const y = C[1] + p[1] + (p[1] / l) * o + st;
      const z = C[2] + p[2] + (p[2] / l) * o;
      W.one(B.head);
      b.vert(x, y, z, r, j / cols, i / rows, W, m);
    }
  }
  const nc = cols + 1;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = base + i * nc + j;
      b.tri(a, a + nc, a + nc + 1);
      b.tri(a, a + nc + 1, a + 1);
    }
  }
  return base;
}

/** flat ring brim around the head at a rim line: inner radius follows the head, `w(th)` outward width */
function brim(b, P, lod, rimPhi, off, w, droop, sw, th0, th1) {
  const C = P.headC;
  const p = [0, 0, 0];
  const cols = [16, 8, 6][lod];
  const base = b.pos.length / 3;
  const R = swRegion(sw);
  const a0 = th0 === undefined ? -Math.PI : th0;
  const a1 = th1 === undefined ? Math.PI : th1;
  for (let j = 0; j <= cols; j++) {
    const th = lerp(a0, a1, j / cols);
    const ph = rimPhi(th);
    headPoint(P, th, ph, p);
    const l = Math.hypot(p[0], p[2]) || 1;
    const ix = C[0] + p[0] * (1 + off / l);
    const iy = C[1] + p[1];
    const iz = C[2] + p[2] * (1 + off / l);
    const ww = w(th);
    const ox = ix + (p[0] / l) * ww;
    const oz = iz + (p[2] / l) * ww;
    const oy = iy - droop * ww;
    W.one(B.head);
    b.vert(ix, iy + 0.004, iz, R, 0.5, 0.5, W, M_CLOTH);
    b.vert(ox, oy + 0.002, oz, R, 0.5, 0.5, W, M_CLOTH);
    b.vert(ix, iy - 0.002, iz, R, 0.5, 0.5, W, M_CLOTH);
    b.vert(ox, oy - 0.004, oz, R, 0.5, 0.5, W, M_CLOTH);
  }
  for (let j = 0; j < cols; j++) {
    const a = base + j * 4;
    const n = a + 4;
    // top face
    b.tri(a, n, n + 1);
    b.tri(a, n + 1, a + 1);
    // bottom face
    b.tri(a + 2, a + 3, n + 3);
    b.tri(a + 2, n + 3, n + 2);
    // outer edge
    b.tri(a + 1, n + 1, n + 3);
    b.tri(a + 1, n + 3, a + 3);
  }
}

function buildHat(b, P, lod, type) {
  const C = P.headC;
  b.begin();
  const HR = REGION.hat;
  const capRim = (th) => lerp(1.18, 1.62, Math.abs(th) / Math.PI);
  switch (type) {
    case 'cap':
    case 'cap_back': {
      dome(b, P, lod, capRim, (th, ph, t) => 0.012 + 0.006 * (1 - t), HR, M_CLOTH);
      const front = type === 'cap' ? 0 : Math.PI;
      brim(b, P, lod, (th) => capRim(th) - 0.02, 0.012, (th) => {
        const d = Math.abs(Math.atan2(Math.sin(th - front), Math.cos(th - front)));
        return d < 1.0 ? 0.075 * Math.cos((d / 1.0) * Math.PI * 0.5) : 0.0;
      }, 0.22, SW.hat2, front - 1.05, front + 1.05);
      break;
    }
    case 'beanie':
      dome(b, P, lod, (th) => lerp(1.22, 1.72, Math.abs(th) / Math.PI), (th, ph, t) => 0.014 + 0.004 * (1 - t), HR, M_SOFT, undefined, (t) => 0.012 * (1 - t));
      break;
    case 'bucket':
      dome(b, P, lod, (th) => lerp(1.25, 1.55, Math.abs(th) / Math.PI), 0.016, HR, M_SOFT);
      brim(b, P, lod, (th) => lerp(1.25, 1.55, Math.abs(th) / Math.PI), 0.016, () => 0.045, 0.6, SW.hat, -Math.PI, Math.PI);
      break;
    case 'straw':
      dome(b, P, lod, (th) => lerp(1.2, 1.42, Math.abs(th) / Math.PI), 0.016, HR, M_SOFT, undefined, (t) => 0.01 * (1 - t));
      brim(b, P, lod, (th) => lerp(1.2, 1.42, Math.abs(th) / Math.PI), 0.016, () => 0.11, 0.18, SW.hat, -Math.PI, Math.PI);
      break;
    case 'police_cap':
    case 'pilot_cap': {
      const rim = (th) => lerp(1.22, 1.55, Math.abs(th) / Math.PI);
      dome(b, P, lod, rim, (th, ph, t) => 0.012 + 0.03 * (1 - t) * (1 - t) * (Math.cos(th) > 0 ? 1.3 : 0.9), HR, M_CLOTH, undefined, (t) => 0.03 * (1 - t));
      brim(b, P, lod, (th) => rim(th) - 0.01, 0.012, (th) => (Math.abs(th) < 0.9 ? 0.055 * Math.cos((th / 0.9) * Math.PI * 0.5) : 0), 0.55, SW.black, -0.95, 0.95);
      break;
    }
    case 'hardhat':
      dome(b, P, lod, (th) => lerp(1.25, 1.5, Math.abs(th) / Math.PI), (th, ph, t) => 0.032 + 0.004 * (1 - t), HR, M_PLASTIC);
      brim(b, P, lod, (th) => lerp(1.25, 1.5, Math.abs(th) / Math.PI), 0.034, (th) => (Math.abs(th) < 0.8 ? 0.045 : 0.018), 0.3, SW.hat, -Math.PI, Math.PI);
      break;
    case 'helmet_mil':
      dome(b, P, lod, (th) => lerp(1.4, 1.75, Math.abs(th) / Math.PI), (th, ph, t) => 0.026 + 0.006 * t, HR, M_SOFT);
      break;
    case 'helmet_swat':
      dome(b, P, lod, (th) => lerp(1.3, 1.78, Math.abs(th) / Math.PI), (th, ph, t) => 0.024 + 0.004 * t, HR, M_PLASTIC);
      break;
    case 'helmet_fire':
      dome(b, P, lod, (th) => lerp(1.3, 1.6, Math.abs(th) / Math.PI), (th, ph, t) => 0.03 + 0.008 * (1 - t), HR, M_PLASTIC);
      brim(b, P, lod, (th) => lerp(1.3, 1.6, Math.abs(th) / Math.PI), 0.032, (th) => 0.02 + 0.06 * smooth(1.2, 2.8, Math.abs(th)), 0.5, SW.hat, -Math.PI, Math.PI);
      break;
    case 'helmet_moto': {
      ellipsoid(b, [0, C[1] + 0.012, C[2] + 0.004], [P.headR[0] + 0.04, P.headR[1] + 0.035, P.headR[2] + 0.038], [14, 9, 6][lod], [8, 6, 4][lod], HR, M_PLASTIC, (Wt) => Wt.add(B.head, 1), 2.55);
      break;
    }
    case 'chef':
      dome(b, P, lod, (th) => lerp(1.22, 1.5, Math.abs(th) / Math.PI), (th, ph, t) => 0.02 + 0.03 * (1 - t), HR, M_SOFT, undefined, (t) => 0.13 * (1 - t) * (1 - t * 0.3));
      break;
    case 'hachimaki': {
      dome(b, P, lod, (th) => lerp(1.25, 1.6, Math.abs(th) / Math.PI), 0.008, HR, M_SOFT, undefined, undefined);
      break;
    }
    default:
      break;
  }
  b.end();
}

/** hachimaki is a band, not a dome: build only the band rows */
function buildBand(b, P, lod) {
  b.begin();
  const C = P.headC;
  const p = [0, 0, 0];
  const cols = [14, 9, 6][lod];
  const base = b.pos.length / 3;
  const R = swRegion(SW.hat);
  const rim = (th) => lerp(1.3, 1.55, Math.abs(th) / Math.PI);
  // a cloth band around the forehead: two rings 3.5 cm apart, 1.2 cm off the skin
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j <= cols; j++) {
      const th = -Math.PI + (j / cols) * Math.PI * 2;
      const ph = rim(th) - 0.3 * (1 - i);
      headPoint(P, th, ph, p);
      const l = Math.hypot(p[0], p[1], p[2]) || 1;
      W.one(B.head);
      b.vert(C[0] + p[0] + (p[0] / l) * 0.012, C[1] + p[1] + (p[1] / l) * 0.012, C[2] + p[2] + (p[2] / l) * 0.012, R, j / cols, i, W, M_SOFT);
    }
  }
  const nc = cols + 1;
  for (let j = 0; j < cols; j++) {
    const a = base + j;
    b.tri(a, a + nc, a + nc + 1);
    b.tri(a, a + nc + 1, a + 1);
  }
  b.end();
}

// ------------------------------------------------------------------------------------------------
// Accessories
// ------------------------------------------------------------------------------------------------

function buildGlasses(b, P, lod, type) {
  // thin frames vanish at LOD1 distances; dark lenses still read
  if (lod > 1 || (lod === 1 && type !== 'sunglasses' && type !== 'goggles')) return;
  const C = P.headC;
  const p = [0, 0, 0];
  b.begin();
  const big = type === 'goggles';
  const eyeT = FACE.eyeTheta;
  const r = big ? 0.026 : type === 'round' ? 0.019 : 0.021;
  const lens = type === 'sunglasses' || type === 'goggles';
  const N = lod === 0 ? 10 : 4;
  for (const s of [1, -1]) {
    headPoint(P, s * eyeT, FACE.eyePhi + 0.02, p);
    const cx = C[0] + p[0];
    const cy = C[1] + p[1];
    const cz = C[2] + p[2] + 0.014 + (big ? 0.006 : 0);
    const ry = type === 'round' ? r : r * 0.78;
    const ringO = [];
    const ringI = [];
    for (let k = 0; k <= N; k++) {
      const a = (k / N) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * ry;
      const z = cz - Math.abs(Math.cos(a)) * 0.004 * s * Math.sign(Math.cos(a)) * s;
      W.one(B.head);
      ringO.push(b.swv(x, y, z, SW.frame, W, M_PLASTIC));
      ringI.push(b.swv(cx + Math.cos(a) * (r - 0.004), cy + Math.sin(a) * (ry - 0.004), z, lens ? SW.lens : SW.frame, W, lens ? M_LENS : M_PLASTIC));
    }
    for (let k = 0; k < N; k++) {
      b.tri(ringO[k], ringO[k + 1], ringI[k + 1]);
      b.tri(ringO[k], ringI[k + 1], ringI[k]);
      b.tri(ringO[k], ringI[k], ringI[k + 1]);
      b.tri(ringO[k], ringI[k + 1], ringO[k + 1]);
    }
    if (lens) {
      W.one(B.head);
      const c = b.swv(cx, cy, cz + 0.001, SW.lens, W, M_LENS);
      for (let k = 0; k < N; k++) b.tri(c, ringI[k], ringI[k + 1]);
    }
    // temple arm to the ear
    headPoint(P, s * 1.45, FACE.eyePhi + 0.02, p);
    const ex = C[0] + p[0] + s * 0.006;
    const ey = C[1] + p[1];
    const ez = C[2] + p[2];
    W.one(B.head);
    const t0 = b.swv(cx + s * r, cy + 0.003, cz - 0.002, SW.frame, W, M_PLASTIC);
    const t1 = b.swv(cx + s * r, cy - 0.003, cz - 0.002, SW.frame, W, M_PLASTIC);
    const t2 = b.swv(ex, ey + 0.003, ez, SW.frame, W, M_PLASTIC);
    const t3 = b.swv(ex, ey - 0.003, ez, SW.frame, W, M_PLASTIC);
    b.tri(t0, t2, t3);
    b.tri(t0, t3, t1);
    b.tri(t0, t3, t2);
    b.tri(t0, t1, t3);
  }
  // bridge
  headPoint(P, 0, FACE.eyePhi, p);
  W.one(B.head);
  const z = C[2] + p[2] + 0.014;
  const y = C[1] + p[1] + 0.006;
  const g = eyeT * P.headR[0] * 0.9 - r;
  const a = b.swv(-g, y + 0.002, z, SW.frame, W, M_PLASTIC);
  const c = b.swv(g, y + 0.002, z, SW.frame, W, M_PLASTIC);
  const d = b.swv(g, y - 0.003, z, SW.frame, W, M_PLASTIC);
  const e = b.swv(-g, y - 0.003, z, SW.frame, W, M_PLASTIC);
  b.tri(a, e, d);
  b.tri(a, d, c);
  if (big) {
    // goggle strap
    dome(b, P, lod, (th) => FACE.eyePhi + 0.05, (th, ph, t) => (t > 0.9 ? 0.006 : -0.2), REGION.hat, M_SOFT, SW.black);
  }
  b.end();
}

function buildFoxMask(b, P, lod) {
  if (lod > 1) return;
  const C = P.headC;
  const p = [0, 0, 0];
  b.begin();
  // worn on the side of the head (festival style), facing outward-left
  const th = 1.05;
  const N = lod === 0 ? 4 : 2;
  const idx = [];
  for (let i = 0; i <= N; i++) {
    const row = [];
    for (let j = 0; j <= N; j++) {
      const u = j / N - 0.5;
      const v = i / N - 0.5;
      headPoint(P, th + u * 0.9, 1.1 + v * 0.75, p);
      const l = Math.hypot(p[0], p[1], p[2]) || 1;
      const bulge = 0.012 + 0.012 * (1 - 4 * u * u) * (1 - 2 * Math.abs(v));
      const snout = u > -0.15 && u < 0.15 && v > 0.05 ? 0.012 * (1 - Math.abs(u) / 0.15) : 0;
      W.one(B.head);
      row.push(b.vert(C[0] + p[0] + (p[0] / l) * (bulge + snout), C[1] + p[1] + (p[1] / l) * (bulge + snout), C[2] + p[2] + (p[2] / l) * (bulge + snout), REGION.misc, j / N, i / N, W, M_PLASTIC));
    }
    idx.push(row);
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      b.tri(idx[i][j], idx[i + 1][j + 1], idx[i + 1][j]);
      b.tri(idx[i][j], idx[i][j + 1], idx[i + 1][j + 1]);
    }
  }
  b.end();
}

function buildHeadphones(b, P, lod) {
  if (lod > 1) return;
  const C = P.headC;
  b.begin();
  // band: thin arc over the head in the frontal plane
  const n = lod === 0 ? 8 : 5;
  const p = [0, 0, 0];
  const top = [];
  for (let k = 0; k <= n; k++) {
    const a = lerp(-1.62, 1.62, k / n);
    headPoint(P, a > 0 ? Math.PI / 2 : -Math.PI / 2, Math.abs(a) + 0.001, p);
    const l = Math.hypot(p[0], p[1], p[2]) || 1;
    const o = 0.016;
    W.one(B.head);
    const x = C[0] + p[0] + (p[0] / l) * o;
    const y = C[1] + p[1] + (p[1] / l) * o;
    const z = C[2] + p[2] - 0.012;
    top.push([b.swv(x, y, z - 0.012, SW.phones, W, M_PLASTIC), b.swv(x, y, z + 0.012, SW.phones, W, M_PLASTIC)]);
  }
  for (let k = 0; k < n; k++) {
    b.tri(top[k][0], top[k + 1][1], top[k + 1][0]);
    b.tri(top[k][0], top[k][1], top[k + 1][1]);
    b.tri(top[k][0], top[k + 1][0], top[k + 1][1]);
    b.tri(top[k][0], top[k + 1][1], top[k][1]);
  }
  for (const s of [1, -1]) {
    headPoint(P, s * 1.62, 1.75, p);
    const c = [C[0] + p[0] + s * 0.014, C[1] + p[1], C[2] + p[2] - 0.01];
    roundBox(b, c, { u: [s, 0, 0], s: [0, 1, 0], f: [0, 0, 1] }, [0.014, 0.034, 0.03], SW.phones, (Wt) => Wt.add(B.head, 1), M_PLASTIC, lod === 0 ? 8 : 6);
  }
  b.end();
}

function buildBag(b, P, lod, type) {
  if (lod > 1 && type !== 'backpack') return;
  b.begin();
  const sides = lod === 0 ? 8 : 6;
  const back = P.female ? -0.1 : -0.11;
  switch (type) {
    case 'backpack':
      roundBox(b, [0, 1.2, back - 0.075], { u: [0, 1, 0], s: [1, 0, 0], f: [0, 0, -1] }, [0.18, 0.135, 0.065], SW.bag, (Wt, k) => Wt.add(B.chest, k < 2 ? 0.6 : 0.95).add(B.spine, k < 2 ? 0.4 : 0.05), M_CLOTH, sides);
      if (lod === 0) roundBox(b, [0, 1.12, back - 0.145], { u: [0, 1, 0], s: [1, 0, 0], f: [0, 0, -1] }, [0.07, 0.1, 0.022], SW.bag2, (Wt) => Wt.add(B.chest, 0.5).add(B.spine, 0.5), M_CLOTH, 6);
      break;
    case 'shoulder':
      roundBox(b, [0.175, 0.93, 0.03], { u: [0, 1, 0], s: [0, 0, 1], f: [1, 0, 0] }, [0.085, 0.12, 0.035], SW.bag, (Wt) => Wt.add(B.hips, 0.8).add(B.spine, 0.2), M_LEATHER, sides);
      break;
    case 'tote':
      roundBox(b, [0.2, 1.0, -0.02], { u: [0, 1, 0], s: [0, 0, 1], f: [1, 0, 0] }, [0.14, 0.15, 0.03], SW.bag, (Wt) => Wt.add(B.chest, 0.4).add(B.hips, 0.6), M_SOFT, sides);
      break;
    case 'briefcase': {
      // carried in the right hand: built in bind pose below the right hand, skinned to it
      const d = [0, 0, 0];
      armDir(-1, d);
      const reach = P.upperArm + P.foreArm + P.hand * 0.55;
      const hx = -P.shX + d[0] * reach;
      const hy = P.shY + d[1] * reach;
      roundBox(b, [hx - 0.02, hy - 0.16, 0.0], { u: [0, 1, 0], s: [0, 0, 1], f: [1, 0, 0] }, [0.14, 0.2, 0.045], SW.bag, (Wt) => Wt.add(B.handR, 1), M_LEATHER, sides);
      break;
    }
    case 'handbag': {
      const d = [0, 0, 0];
      armDir(1, d);
      const reach = P.upperArm + P.foreArm * 0.35;
      const ex = P.shX + d[0] * reach;
      const ey = P.shY + d[1] * reach;
      roundBox(b, [ex + 0.05, ey - 0.12, 0.01], { u: [0, 1, 0], s: [0, 0, 1], f: [1, 0, 0] }, [0.085, 0.13, 0.04], SW.bag, (Wt) => Wt.add(B.lowerArmL, 1), M_LEATHER, sides);
      break;
    }
    default:
      break;
  }
  b.end();
}

// ------------------------------------------------------------------------------------------------
// Assembly + cache
// ------------------------------------------------------------------------------------------------

const cache = new Map();
const LRU_KEEP = 24;
let lru = [];

/**
 * buildCharacterGeometry(app, lod) → {geometry, anchors, tris} (uncached). anchors: face bone
 * bind positions {lids, mouth, tail}.
 */
export function buildCharacterGeometry(app, lod) {
  const P = profile(app.gender, app.build, app.age);
  const o = app.outfit;
  const top = Object.assign({}, TOPS[o.top.type] || TOPS.tshirt);
  const bottom = Object.assign({}, BOTTOMS[o.bottom.type] || BOTTOMS.jeans);
  const shoe = SHOES[o.shoes.type] || SHOES.sneakers;
  if (top.dress) {
    bottom.len = 0.05;
    bottom.inf = 0.002;
    bottom.skirt = 0;
  }
  // a top over a skirt is tucked in at the skirt's waist (its inflation would poke through the skirt)
  if (bottom.skirt && !top.coat && !top.dress && top.hem < bottom.waist) top.hem = bottom.waist + 0.004;
  bottom.hidden = !!(bottom.skirt || top.dress);
  const b = new Builder();
  const anchors = {};
  const parts = {};
  let lastIdx = 0;
  const mark = (name) => {
    parts[name] = (parts[name] || 0) + (b.idx.length - lastIdx) / 3;
    lastIdx = b.idx.length;
  };
  const tRows = buildTorso(b, P, lod, top, bottom, o);
  mark('Torso');
  for (const s of [1, -1]) {
    buildArm(b, P, s, lod, top, o);
    mark('Arm');
    buildLeg(b, P, s, lod, bottom, shoe);
    mark('Leg');
    if (lod < 2) buildHand(b, P, s, lod, !!o.gloves);
    mark('Hand');
    buildShoe(b, P, s, lod, shoe, o.shoes.type);
    mark('Shoe');
  }
  const grid = buildHead(b, P, lod, app.face || {});
  mark('Head');
  if (lod === 0) buildFaceDecals(b, P, grid, anchors);
  mark('FaceDecals');
  // garments
  if (top.coat) buildSkirt(b, P, lod, top.dress ? 0.97 : top.hem + 0.02, top.coat, top.dress ? 0.05 : top.coat > 0.3 ? 0.03 : 0.0, !top.dress && !top.wide && top.collar !== 'kimono', tRows, top.wide || top.collar === 'kimono' ? 'robe' : 'coat');
  else if (bottom.skirt) buildSkirt(b, P, lod, bottom.waist, bottom.skirt, o.bottom.type === 'skirt_long' ? 0.05 : o.bottom.type === 'pleated' ? 0.05 : 0.035, false, tRows, 'skirt');
  mark('Skirt');
  if (top.collar === 'collar' || top.collar === 'lapel' || top.collar === 'stand' || top.collar === 'high') buildCollar(b, P, lod, top.collar, tRows);
  mark('Collar');
  if (top.collar === 'hood') buildHood(b, P, lod);
  mark('Hood');
  if (top.vest || o.top.type === 'police' || o.top.type === 'firefighter') buildVestGear(b, P, lod, o.top.type);
  mark('VestGear');
  const hatType = o.hat ? o.hat.type : null;
  buildHair(b, P, lod, app.hair.style, hatType, tRows);
  mark('Hair');
  if (hatType === 'hachimaki') buildBand(b, P, lod);
  else if (hatType) buildHat(b, P, lod, hatType);
  mark('Hat');
  if (o.glasses && hatType !== 'helmet_moto') buildGlasses(b, P, lod, o.glasses.type);
  mark('Glasses');
  if (o.mask && o.mask.type === 'fox') buildFoxMask(b, P, lod);
  mark('FoxMask');
  if (o.headphones && !hatType) buildHeadphones(b, P, lod);
  mark('Headphones');
  if (o.bag) buildBag(b, P, lod, o.bag.type);
  mark('Bag');
  anchors.tail = [0, P.headC[1] + 0.01, P.headC[2] - P.headR[2] * 1.1];
  const geometry = b.build();
  return { geometry, anchors, tris: b.idx.length / 3, P, parts };
}

/** acquireGeometry(app, lod) → cached entry {geometry, anchors, tris, key, refs}; pair with releaseGeometry. */
export function acquireGeometry(app, lod) {
  const key = shapeKey(app, lod);
  let e = cache.get(key);
  if (!e) {
    const r = buildCharacterGeometry(app, lod);
    e = { key, geometry: r.geometry, anchors: r.anchors, tris: r.tris, refs: 0 };
    cache.set(key, e);
  }
  e.refs++;
  lru = lru.filter((k) => k !== key);
  return e;
}

export function releaseGeometry(e) {
  if (!e || e.refs <= 0) return;
  e.refs--;
  if (e.refs === 0) {
    lru.push(e.key);
    while (lru.length > LRU_KEEP) {
      const k = lru.shift();
      const old = cache.get(k);
      if (old && old.refs === 0) {
        old.geometry.dispose();
        cache.delete(k);
      }
    }
  }
}

/** geometry cache statistics (debug) */
export function geometryCacheStats() {
  let refs = 0;
  for (const e of cache.values()) refs += e.refs;
  return { entries: cache.size, refs, idle: lru.length };
}

/** bind positions for an appearance (skeleton); face bone pivots come from the analytic head */
export function skeletonBind(app) {
  const P = profile(app.gender, app.build, app.age);
  const p = [0, 0, 0];
  const C = P.headC;
  headPoint(P, 0, FACE.eyePhi - 0.15, p);
  const lids = [0, C[1] + p[1], C[2] + p[2]];
  headPoint(P, 0, FACE.mouthPhi, p);
  const mouth = [0, C[1] + p[1], C[2] + p[2]];
  const tail = [0, C[1] + 0.01, C[2] - P.headR[2] * 1.1];
  return bindPositions(P, { lids, mouth, tail });
}

export { headPoint, profile };
