// MUGEN CITY — procedural animal models + rigs (used by animals.js only).
//
// Every land animal is ONE SkinnedMesh (one draw call) with a 14-bone rig built from lofted
// elliptical tubes (torso, neck, head, legs, tail) plus small parts (ears, eyes, nose, horns,
// antlers, mane, udder, comb ...). Colours are baked as vertex colours; a per-vertex roughness
// attribute (`aRough`, patched into a shared MeshStandardMaterial) makes eyes / noses glossy and
// fur matte. Geometry is cached per species variant and shared by all instances; each instance
// only owns its bones. `animateRig(rig, dt)` drives procedural gaits (walk / trot / gallop /
// hop / biped) and poses (sit, lie, graze, sleep, beg, dead ...) with no allocations.

import * as THREE from 'three';
import { simplex3, mulberry32 } from '../core/rng.js';

// bone indices (quadruped; bipeds use the hind legs as legs and the front uppers as wings)
export const B = { ROOT: 0, BODY: 1, NECK: 2, HEAD: 3, TAIL: 4, TAIL2: 5, FLU: 6, FLL: 7, FRU: 8, FRL: 9, HLU: 10, HLL: 11, HRU: 12, HRL: 13 };
const NB = 14;
const PARENT = [-1, 0, 1, 2, 1, 4, 1, 6, 1, 8, 1, 10, 1, 12];

// ---------------------------------------------------------------------------------------------
// geometry builder
// ---------------------------------------------------------------------------------------------

const _c = new THREE.Color();
const _t = new THREE.Vector3();
const _n1 = new THREE.Vector3();
const _n2 = new THREE.Vector3();
const _ref = new THREE.Vector3();
const _p = new THREE.Vector3();
const UPV = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);

export class Builder {
  constructor() {
    this.pos = [];
    this.col = [];
    this.rough = [];
    this.si = [];
    this.sw = [];
    this.idx = [];
  }
  get count() {
    return this.pos.length / 3;
  }
  vert(p, color, rough, b1, b2, w2) {
    this.pos.push(p.x, p.y, p.z);
    _c.set(color);
    this.col.push(_c.r, _c.g, _c.b);
    this.rough.push(rough);
    this.si.push(b1, b2, 0, 0);
    this.sw.push(1 - w2, w2, 0, 0);
  }
  /**
   * tube(pts, rad, o): lofted tube along points with elliptical sections rad[i] = [w, h]
   * (w along the side axis, h along the "up" axis of the frame built from o.ref).
   * o: {seg, ref, bone(t) → [b1, b2, w2], color(t, ang, p) → hex, rough (number | fn), cap0, cap1}
   */
  tube(pts, rad, o) {
    const n = pts.length;
    const seg = o.seg || 10;
    const base = this.count;
    _ref.copy(o.ref || UPV);
    const ring0 = base;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n - 1, i + 1)];
      _t.subVectors(b, a);
      if (_t.lengthSq() < 1e-12) _t.set(0, 0, 1);
      _t.normalize();
      _n1.crossVectors(_ref, _t);
      if (_n1.lengthSq() < 1e-6) _n1.crossVectors(Math.abs(_t.y) > 0.9 ? FWD : UPV, _t);
      _n1.normalize();
      _n2.crossVectors(_t, _n1);
      const t = n > 1 ? i / (n - 1) : 0;
      const bw = o.bone(t);
      const w = rad[i][0];
      const h = rad[i][1];
      for (let j = 0; j < seg; j++) {
        const ang = (j / seg) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        _p.copy(pts[i]).addScaledVector(_n1, ca * w).addScaledVector(_n2, sa * h);
        const r = typeof o.rough === 'function' ? o.rough(t, ang, _p) : o.rough === undefined ? 0.85 : o.rough;
        this.vert(_p, o.color(t, ang, _p), r, bw[0], bw[1], bw[2]);
      }
      if (i === 0) this._t0 = _t.clone();
      if (i === n - 1) this._t1 = _t.clone();
    }
    for (let i = 0; i < n - 1; i++) {
      const a = ring0 + i * seg;
      const b = a + seg;
      for (let j = 0; j < seg; j++) {
        const j1 = (j + 1) % seg;
        this.idx.push(a + j, a + j1, b + j, a + j1, b + j1, b + j);
      }
    }
    // caps (small rounded poles)
    const cap = (i, sign, len) => {
      const ctr = pts[i].clone().addScaledVector(sign < 0 ? this._t0 : this._t1, sign * len);
      const bw = o.bone(i === 0 ? 0 : 1);
      const r = typeof o.rough === 'function' ? o.rough(i === 0 ? 0 : 1, 0, ctr) : o.rough === undefined ? 0.85 : o.rough;
      const pole = this.count;
      this.vert(ctr, o.color(i === 0 ? 0 : 1, NaN, ctr), r, bw[0], bw[1], bw[2]);
      const a = ring0 + i * seg;
      for (let j = 0; j < seg; j++) {
        const j1 = (j + 1) % seg;
        if (sign < 0) this.idx.push(pole, a + j1, a + j);
        else this.idx.push(pole, a + j, a + j1);
      }
    };
    const r0 = Math.min(rad[0][0], rad[0][1]);
    const r1 = Math.min(rad[n - 1][0], rad[n - 1][1]);
    if (o.cap0 !== false) cap(0, -1, o.cap0 > 0 ? o.cap0 : r0 * 0.6);
    if (o.cap1 !== false) cap(n - 1, 1, o.cap1 > 0 ? o.cap1 : r1 * 0.6);
  }

  /** ellipsoid centred at c, radii (rx side, ry up, rz along dir) */
  blob(c, rx, ry, rz, o) {
    const dir = (o.dir || FWD).clone().normalize();
    const k = o.rings || 6;
    const pts = [];
    const rad = [];
    for (let i = 1; i < k; i++) {
      const th = (i / k) * Math.PI;
      pts.push(c.clone().addScaledVector(dir, -Math.cos(th) * rz));
      const s = Math.sin(th);
      rad.push([rx * s, ry * s]);
    }
    const capLen = rz * (1 - Math.cos(Math.PI / k));
    this.tube(pts, rad, Object.assign({}, o, { cap0: capLen, cap1: capLen }));
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aRough', new THREE.Float32BufferAttribute(this.rough, 1));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

export const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Catmull-Rom resample of control points (+ matching radii) to n samples */
export function spline(ctrl, radii, n) {
  const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
  const pts = curve.getSpacedPoints(n - 1);
  const rad = [];
  const m = radii.length - 1;
  for (let i = 0; i < n; i++) {
    const f = (i / (n - 1)) * m;
    const a = Math.min(m - 1, Math.floor(f));
    const u = f - a;
    const s = u * u * (3 - 2 * u);
    rad.push([radii[a][0] + (radii[a + 1][0] - radii[a][0]) * s, radii[a][1] + (radii[a + 1][1] - radii[a][1]) * s]);
  }
  return { pts, rad };
}

function lerpHex(a, b, t) {
  const ca = new THREE.Color(a);
  ca.lerp(new THREE.Color(b), Math.max(0, Math.min(1, t)));
  return ca.getHex();
}

// ---------------------------------------------------------------------------------------------
// species
// ---------------------------------------------------------------------------------------------

/**
 * Quadruped parameter sets (metres). Coats: arrays of variants
 * {base, belly, dark, pattern, accent}. `gait`: speeds (m/s) where trot / gallop begin.
 */
export const SPECIES = {
  dog: {
    name: 'イヌ', L: 0.42, sh: 0.4, hp: 0.4, bw: 0.105, bh: 0.14, neck: [0.17, 0.85, 0.075, 0.06], head: [0.15, 0.075, 0.085, 0.11, 0.04, 0.035, 0.15],
    leg: 0.033, paw: 'paw', ears: 'point', earS: 0.075, tail: 'curl', tailL: 0.26, tailR: 0.03, spread: 0.07,
    torsoW: [0.45, 0.85, 0.75, 1, 0.95, 0.55], torsoH: [0.4, 0.82, 0.7, 1, 0.95, 0.6], torsoY: [0.02, 0.01, 0.03, -0.01, 0.01, 0.03],
    coats: [
      { base: 0xc27a3a, belly: 0xf2e6d2, dark: 0x3a2a20, pattern: 'urajiro' },
      { base: 0xe9dcc4, belly: 0xfaf4ea, dark: 0x3a2a20, pattern: 'none' },
      { base: 0x2a2420, belly: 0xc98d52, dark: 0x16120f, pattern: 'urajiro' },
      { base: 0x8a6a4a, belly: 0xd8c4a4, dark: 0x2a2018, pattern: 'none' },
    ],
    gait: [1.6, 4.2], stride: [0.62, 0.9, 1.5], walk: 1.25, run: 7.5, health: 45, mass: 14, sound: 'dog', radius: 0.38,
  },
  cat: {
    name: 'ネコ', L: 0.27, sh: 0.22, hp: 0.24, bw: 0.07, bh: 0.085, neck: [0.08, 0.7, 0.045, 0.04], head: [0.085, 0.052, 0.05, 0.035, 0.032, 0.026, 0.09],
    leg: 0.019, paw: 'paw', ears: 'cat', earS: 0.045, tail: 'up', tailL: 0.3, tailR: 0.014, spread: 0.045,
    torsoW: [0.5, 0.9, 0.8, 1, 0.92, 0.55], torsoH: [0.45, 0.9, 0.78, 1, 0.92, 0.6], torsoY: [0.02, 0.01, 0.02, 0, 0.01, 0.02],
    coats: [
      { base: 0x9c938a, belly: 0xe8e2da, dark: 0x3c3632, pattern: 'tabby' },
      { base: 0xd9873e, belly: 0xf5dcc0, dark: 0x9a5524, pattern: 'tabby' },
      { base: 0x1e1c1e, belly: 0x2a2729, dark: 0x0f0e0f, pattern: 'none' },
      { base: 0xf2efe9, belly: 0xffffff, dark: 0xd88e48, pattern: 'calico' },
    ],
    gait: [1.3, 3.6], stride: [0.42, 0.6, 1.1], walk: 0.9, run: 6.5, health: 22, mass: 4, sound: 'cat', radius: 0.26,
  },
  fox: {
    name: 'キツネ', L: 0.36, sh: 0.32, hp: 0.33, bw: 0.075, bh: 0.1, neck: [0.14, 0.75, 0.055, 0.045], head: [0.12, 0.06, 0.068, 0.105, 0.028, 0.024, 0.11],
    leg: 0.022, paw: 'paw', ears: 'fox', earS: 0.075, tail: 'bushy', tailL: 0.38, tailR: 0.06, spread: 0.05,
    torsoW: [0.5, 0.85, 0.75, 1, 0.92, 0.55], torsoH: [0.45, 0.85, 0.72, 1, 0.95, 0.6], torsoY: [0.02, 0.01, 0.03, 0, 0.01, 0.03],
    coats: [{ base: 0xd06a22, belly: 0xf6efe6, dark: 0x241a16, pattern: 'fox' }],
    gait: [1.5, 4], stride: [0.55, 0.8, 1.6], walk: 1.1, run: 9, health: 30, mass: 6, sound: 'dog', pitch: 1.5, radius: 0.32, wild: true,
  },
  tanuki: {
    name: 'タヌキ', L: 0.3, sh: 0.26, hp: 0.27, bw: 0.1, bh: 0.11, neck: [0.08, 0.6, 0.07, 0.06], head: [0.1, 0.065, 0.07, 0.07, 0.03, 0.026, 0.1],
    leg: 0.026, paw: 'paw', ears: 'round', earS: 0.04, tail: 'bushy', tailL: 0.2, tailR: 0.055, spread: 0.06,
    torsoW: [0.6, 0.95, 0.95, 1, 0.95, 0.6], torsoH: [0.55, 0.95, 0.92, 1, 0.95, 0.65], torsoY: [0.02, 0, 0, 0, 0.01, 0.02],
    coats: [{ base: 0x8a7458, belly: 0x6a5a48, dark: 0x1e1a16, pattern: 'mask' }],
    gait: [1.2, 3.2], stride: [0.4, 0.6, 1.1], walk: 0.9, run: 5.5, health: 30, mass: 6, sound: 'dog', pitch: 1.3, radius: 0.32, wild: true,
  },
  deer: {
    name: 'シカ', L: 0.78, sh: 0.78, hp: 0.8, bw: 0.15, bh: 0.2, neck: [0.42, 1.0, 0.08, 0.06], head: [0.24, 0.075, 0.085, 0.14, 0.04, 0.032, 0.19],
    leg: 0.032, paw: 'hoof', ears: 'deer', earS: 0.11, tail: 'stub', tailL: 0.12, tailR: 0.035, spread: 0.09,
    torsoW: [0.55, 0.9, 0.82, 1, 0.9, 0.55], torsoH: [0.5, 0.92, 0.85, 1, 0.95, 0.6], torsoY: [0.03, 0.01, 0.03, 0, 0.02, 0.04],
    coats: [
      { base: 0x8d5a34, belly: 0xeadbc6, dark: 0x2a1c14, pattern: 'sika', antler: true },
      { base: 0x96643c, belly: 0xeadbc6, dark: 0x2a1c14, pattern: 'sika' },
    ],
    gait: [1.8, 5], stride: [1.1, 1.5, 3], walk: 1.1, run: 12, health: 80, mass: 60, sound: 'cow', pitch: 2.2, radius: 0.6, wild: true,
  },
  boar: {
    name: 'イノシシ', L: 0.62, sh: 0.55, hp: 0.5, bw: 0.17, bh: 0.22, neck: [0.1, 0.25, 0.14, 0.12], head: [0.26, 0.1, 0.13, 0.16, 0.06, 0.055, 0.2],
    leg: 0.036, paw: 'hoof', ears: 'boar', earS: 0.06, tail: 'thin', tailL: 0.18, tailR: 0.012, spread: 0.09, tusks: true,
    torsoW: [0.55, 0.85, 0.85, 1, 1, 0.75], torsoH: [0.5, 0.82, 0.85, 1, 1.02, 0.8], torsoY: [0.02, 0, 0, 0, 0.02, 0.02],
    coats: [{ base: 0x4a3a2c, belly: 0x3a2e24, dark: 0x1c1612, pattern: 'bristle' }],
    gait: [1.6, 4.4], stride: [0.7, 1, 1.9], walk: 1.0, run: 9.5, health: 140, mass: 90, sound: 'cow', pitch: 1.6, radius: 0.55, wild: true,
  },
  rabbit: {
    name: 'ウサギ', L: 0.16, sh: 0.11, hp: 0.13, bw: 0.065, bh: 0.075, neck: [0.04, 0.9, 0.04, 0.036], head: [0.075, 0.045, 0.05, 0.035, 0.03, 0.026, 0.07],
    leg: 0.016, paw: 'paw', ears: 'rabbit', earS: 0.11, tail: 'puff', tailL: 0.04, tailR: 0.03, spread: 0.035, hop: true,
    torsoW: [0.8, 1, 0.9, 0.85, 0.75, 0.5], torsoH: [0.75, 1, 0.92, 0.85, 0.75, 0.55], torsoY: [0.03, 0.03, 0.02, 0, 0.01, 0.02],
    coats: [
      { base: 0x9a8268, belly: 0xefe6da, dark: 0x4a3c30, pattern: 'none' },
      { base: 0xf4f1ec, belly: 0xffffff, dark: 0xd6b0b0, pattern: 'none' },
    ],
    gait: [0.1, 2.5], stride: [0.3, 0.45, 0.9], walk: 0.8, run: 7, health: 12, mass: 2, sound: '', radius: 0.18, wild: true,
  },
  monkey: {
    name: 'サル', L: 0.3, sh: 0.36, hp: 0.32, bw: 0.09, bh: 0.11, neck: [0.06, 0.9, 0.05, 0.05], head: [0.1, 0.07, 0.072, 0.03, 0.045, 0.038, 0.11],
    leg: 0.026, paw: 'hand', ears: 'monkey', earS: 0.028, tail: 'stub', tailL: 0.1, tailR: 0.02, spread: 0.07, monkey: true,
    torsoW: [0.75, 0.95, 0.85, 1, 1, 0.7], torsoH: [0.7, 0.95, 0.85, 1, 1, 0.75], torsoY: [0.02, 0.01, 0.01, 0, 0.01, 0.02],
    coats: [{ base: 0x8c7c66, belly: 0xb4a48c, dark: 0xd8786c, pattern: 'monkey' }],
    gait: [1.2, 3.4], stride: [0.45, 0.65, 1.2], walk: 0.9, run: 6, health: 40, mass: 10, sound: 'cat', pitch: 0.7, radius: 0.32, wild: true,
  },
  cow: {
    name: 'ウシ', L: 1.15, sh: 1.0, hp: 1.04, bw: 0.31, bh: 0.37, neck: [0.34, 0.3, 0.22, 0.16], head: [0.4, 0.16, 0.17, 0.2, 0.125, 0.11, 0.3],
    leg: 0.068, paw: 'hoof', ears: 'cow', earS: 0.11, tail: 'tuft', tailL: 0.8, tailR: 0.025, spread: 0.17, horns: 'cow', udder: true,
    torsoW: [0.65, 0.95, 0.95, 1, 0.92, 0.65], torsoH: [0.6, 0.95, 1.0, 1, 0.97, 0.7], torsoY: [0.0, -0.01, -0.03, -0.01, 0.02, 0.03],
    coats: [
      { base: 0xf4f2ee, belly: 0xf4f2ee, dark: 0x151415, pattern: 'holstein' },
      { base: 0x1c1816, belly: 0x2a2420, dark: 0x0c0a09, pattern: 'none' },
      { base: 0x9a5a32, belly: 0xb87a4e, dark: 0x3a2214, pattern: 'none' },
    ],
    gait: [1.5, 3.6], stride: [1.3, 1.7, 2.8], walk: 0.8, run: 6.5, health: 260, mass: 600, sound: 'cow', radius: 0.9,
  },
  horse: {
    name: 'ウマ', L: 1.0, sh: 1.25, hp: 1.27, bw: 0.27, bh: 0.34, neck: [0.62, 0.9, 0.21, 0.12], head: [0.55, 0.11, 0.14, 0.32, 0.088, 0.078, 0.3],
    leg: 0.05, paw: 'hoof', ears: 'horse', earS: 0.1, tail: 'horse', tailL: 0.7, tailR: 0.06, spread: 0.13, mane: true,
    torsoW: [0.62, 0.95, 0.85, 1, 0.92, 0.6], torsoH: [0.58, 0.95, 0.9, 1, 0.98, 0.65], torsoY: [0.03, 0.01, 0.0, -0.01, 0.03, 0.06],
    coats: [
      { base: 0x6e3a1e, belly: 0x7a4426, dark: 0x16100c, pattern: 'bay' },
      { base: 0xa45a2a, belly: 0xb66a36, dark: 0x8a4a22, pattern: 'blaze' },
      { base: 0xe6e2dc, belly: 0xf2efea, dark: 0x8a8682, pattern: 'none' },
    ],
    gait: [2, 5.5], stride: [1.6, 2.4, 4.2], walk: 1.4, run: 13, health: 220, mass: 450, sound: 'cow', pitch: 1.8, radius: 0.8, rideable: true,
  },
  sheep: {
    name: 'ヒツジ', L: 0.6, sh: 0.55, hp: 0.57, bw: 0.2, bh: 0.24, neck: [0.14, 0.5, 0.08, 0.07], head: [0.2, 0.065, 0.075, 0.1, 0.045, 0.04, 0.16],
    leg: 0.024, paw: 'hoof', ears: 'sheep', earS: 0.07, tail: 'stub', tailL: 0.1, tailR: 0.04, spread: 0.1, wool: true,
    torsoW: [0.75, 1, 1, 1, 0.95, 0.75], torsoH: [0.72, 1, 1.02, 1, 0.97, 0.78], torsoY: [0.02, 0.0, -0.01, 0, 0.02, 0.03],
    coats: [
      { base: 0xeee8dc, belly: 0xe2dccf, dark: 0x2a2624, pattern: 'wool' },
      { base: 0xf2ede2, belly: 0xe6e0d4, dark: 0xd8cfc4, pattern: 'wool' },
    ],
    gait: [1.4, 3.4], stride: [0.7, 1, 1.8], walk: 0.8, run: 6, health: 70, mass: 70, sound: 'cow', pitch: 2.6, radius: 0.5,
  },
  chicken: {
    name: 'ニワトリ', biped: true, L: 0.12, sh: 0.3, hp: 0.2, bw: 0.09, bh: 0.11, neck: [0.1, 1.2, 0.035, 0.03], head: [0.05, 0.035, 0.03, 0.035, 0.012, 0.008, 0.06],
    leg: 0.01, paw: 'claw', tail: 'feather', tailL: 0.15, tailR: 0.06, spread: 0.045,
    coats: [
      { base: 0xf6f2ea, belly: 0xece6dc, dark: 0xe0a92a, pattern: 'chicken' },
      { base: 0xa8582a, belly: 0x8a4420, dark: 0xe0a92a, pattern: 'chicken' },
    ],
    gait: [0.8, 2.4], stride: [0.22, 0.3, 0.5], walk: 0.6, run: 4, health: 10, mass: 2.5, sound: 'bird', pitch: 0.55, radius: 0.18,
  },
};

const SHADER_PATCHED = new WeakSet();
let sharedMat = null;
/** one shared material for every rigged animal (vertex colours + per-vertex roughness) */
export function animalMaterial() {
  if (sharedMat) return sharedMat;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.7 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRough;\nvarying float vRough;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRough = aRough;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRough;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRough;\n// soft fur sheen: brighten grazing angles a little on matte areas\n');
  };
  m.customProgramCacheKey = () => 'mugen-animal-v1';
  SHADER_PATCHED.add(m);
  sharedMat = m;
  return m;
}

// ---- colour helpers ------------------------------------------------------------------------------

function sstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const _ca = new THREE.Color();
const _cb = new THREE.Color();
function mixHex(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  _ca.set(a);
  _cb.set(b);
  return _ca.lerp(_cb, t).getHex();
}

/** coat colour function for a body region: (t along the part, ring angle, model-space point) → hex */
function coatFn(sp, coat, region, seed) {
  const base = coat.base;
  const belly = coat.belly;
  const dark = coat.dark;
  const pat = coat.pattern;
  return (t, ang, p) => {
    const s = Number.isFinite(ang) ? Math.sin(ang) : 0;
    const cs = Number.isFinite(ang) ? Math.cos(ang) : 0;
    const under = sstep(-0.1, -0.65, s); // 1 on the underside
    const top = sstep(0.55, 0.95, s);
    const n = (f) => simplex3(p.x * f + seed, p.y * f + seed * 0.3, p.z * f);
    let c = mixHex(base, belly, under);
    switch (region) {
      case 'torso':
        if (pat === 'holstein') {
          c = mixHex(base, dark, sstep(0.05, 0.2, n(2.4)));
          if (t > 0.15 && t < 0.42) c = mixHex(c, 0xf0c8c0, under * 0.5);
        } else if (pat === 'calico') c = mixHex(mixHex(base, dark, sstep(0.25, 0.4, n(8))), 0x2a2624, sstep(0.35, 0.5, -n(7)));
        else if (pat === 'tabby') c = mixHex(mixHex(base, dark, sstep(0.2, 0.8, Math.sin(p.z * 60 + n(6) * 2)) * 0.55 * (1 - under)), belly, under);
        else if (pat === 'sika') {
          c = mixHex(base, belly, under);
          c = mixHex(c, 0xf2e8d8, sstep(0.5, 0.62, n(20)) * sstep(0.05, 0.4, s) * sstep(0.1, 0.2, t) * sstep(0.9, 0.8, t));
          c = mixHex(c, mixHex(base, dark, 0.6), top * sstep(0.2, 0.05, Math.abs(cs)));
          c = mixHex(c, 0xf6f0e6, sstep(0.14, 0.04, t));
        } else if (pat === 'fox') c = mixHex(mixHex(base, belly, under), belly, sstep(0.78, 0.9, t) * sstep(0.3, -0.1, s));
        else if (pat === 'bristle') c = mixHex(base, n(28) > 0 ? dark : 0x6c5842, Math.abs(n(28)) * 0.7);
        else if (pat === 'bay' || pat === 'blaze') c = mixHex(base, belly, under * 0.6);
        else if (pat === 'wool') c = mixHex(base, 0xcfc6b6, n(36) * 0.35 + 0.15);
        else if (pat === 'mask') c = mixHex(base, dark, under * 0.8);
        else if (pat === 'urajiro') c = mixHex(c, belly, sstep(0.8, 0.92, t) * sstep(0.35, 0.0, s));
        else if (pat === 'chicken') c = base;
        break;
      case 'neck':
        if (pat === 'urajiro' || pat === 'fox') c = mixHex(base, belly, sstep(0.25, -0.1, s));
        else if (pat === 'holstein') c = mixHex(base, dark, sstep(0.1, 0.25, n(2.8)));
        else if (pat === 'wool') c = mixHex(base, dark, sstep(0.35, 0.6, t));
        else if (pat === 'chicken' || pat === 'mask') c = base;
        else if (pat === 'tabby') c = mixHex(c, dark, sstep(0.3, 0.9, Math.sin(t * 18)) * 0.4 * top);
        break;
      case 'head':
        if (pat === 'urajiro' || pat === 'fox') c = mixHex(base, belly, Math.max(sstep(0.3, 0.0, s) * sstep(0.3, 0.5, t), sstep(0.8, 0.92, t)));
        else if (pat === 'mask') c = mixHex(mixHex(belly, dark, sstep(0.25, 0.4, t) * sstep(0.35, 0.6, Math.abs(cs))), 0x2a2420, sstep(0.75, 0.85, t));
        else if (pat === 'monkey') c = mixHex(base, dark, sstep(0.3, 0.42, t) * sstep(0.6, 0.2, s));
        else if (pat === 'wool') c = mixHex(0xeee8dc, dark, sstep(0.2, 0.32, t));
        else if (pat === 'holstein') c = mixHex(base, dark, sstep(0.45, 0.6, Math.abs(cs)) * sstep(0.75, 0.6, t));
        else if (pat === 'blaze') c = mixHex(base, 0xf4f0ea, sstep(0.55, 0.75, s) * sstep(0.25, 0.35, t));
        else if (pat === 'tabby') c = mixHex(mixHex(base, belly, sstep(0.7, 0.85, t) * sstep(0.3, 0, s)), dark, top * sstep(0.3, 0.9, Math.sin(t * 40)) * 0.45);
        else if (pat === 'sika') c = mixHex(mixHex(base, belly, under), dark, sstep(0.82, 0.9, t));
        else if (pat === 'chicken') c = base;
        else c = mixHex(base, belly, sstep(0.75, 0.9, t) * under);
        break;
      case 'legF':
      case 'legH':
        if (pat === 'fox') c = mixHex(base, dark, sstep(0.38, 0.52, t));
        else if (pat === 'bay') c = mixHex(base, dark, sstep(0.45, 0.55, t));
        else if (pat === 'mask') c = mixHex(base, dark, sstep(0.2, 0.4, t));
        else if (pat === 'wool') c = mixHex(base, dark, sstep(0.25, 0.4, t));
        else if (pat === 'holstein') c = mixHex(mixHex(base, dark, sstep(0.1, 0.25, n(2.6))), 0xf2efe9, sstep(0.5, 0.6, t));
        else if (pat === 'urajiro') c = mixHex(base, belly, sstep(0.5, 0.65, t));
        else if (pat === 'monkey') c = base;
        else if (pat === 'chicken') c = dark;
        else if (pat === 'sika') c = mixHex(base, belly, sstep(0.55, 0.7, t) * 0.5);
        else c = mixHex(base, belly, sstep(0.65, 0.85, t) * 0.3);
        break;
      case 'tail':
        if (pat === 'fox') c = mixHex(base, 0xffffff, sstep(0.75, 0.85, t));
        else if (pat === 'bay' || pat === 'mask') c = dark;
        else if (pat === 'holstein') c = mixHex(base, dark, sstep(0.75, 0.85, t));
        else if (pat === 'tabby') c = mixHex(base, dark, sstep(0.2, 0.8, Math.sin(t * 22)) * 0.55);
        else if (pat === 'urajiro') c = mixHex(base, belly, sstep(0.1, -0.4, s));
        else if (pat === 'sika') c = mixHex(0xffffff, dark, sstep(0.2, 0.5, s));
        else if (pat === 'chicken') c = coat.base === 0xf6f2ea ? 0xf2efe8 : 0x1c2a24;
        else c = base;
        break;
      default:
        c = base;
    }
    return c;
  };
}

// ---------------------------------------------------------------------------------------------
// quadruped builder
// ---------------------------------------------------------------------------------------------

function buildQuad(sp, coat, seed) {
  const bl = new Builder();
  const L = sp.L;
  const sh = sp.sh;
  const hp = sp.hp;
  const bw = sp.bw;
  const bh = sp.bh;
  const zF = L / 2;
  const zH = -L / 2;
  const jp = {}; // bone joint positions
  // ---- torso --------------------------------------------------------------------------------------
  const tw = sp.torsoW;
  const th = sp.torsoH;
  const ty = sp.torsoY;
  const yF = sh + bh * 0.25;
  const yH = hp + bh * 0.22;
  const zs = [zH - bh * 0.55, zH, (zH + zF) * 0.5 - L * 0.08, zF - L * 0.18, zF, zF + bh * 0.62];
  const ctrl = [];
  const rad = [];
  for (let i = 0; i < 6; i++) {
    const f = (zs[i] - zH) / (zF - zH);
    const y = yH + (yF - yH) * Math.max(0, Math.min(1, f)) + ty[i] * (bh / 0.14) * 0.5;
    ctrl.push(V(0, y, zs[i]));
    rad.push([bw * tw[i], bh * th[i]]);
  }
  const body = spline(ctrl, rad, 26);
  const torsoCol = coatFn(sp, coat, 'torso', seed);
  bl.tube(body.pts, body.rad, { seg: 20, ref: UPV, bone: () => [B.BODY, B.BODY, 0], color: torsoCol, rough: sp.wool ? 1 : 0.82 });
  jp.body = V(0, (yF + yH) * 0.5, 0);
  // wool: extra fluffy lumps
  if (sp.wool) {
    const rnd = mulberry32(seed + 7);
    for (let i = 0; i < 18; i++) {
      const t = 0.08 + rnd() * 0.84;
      const ang = rnd() * Math.PI * 1.4 - 0.2;
      const k = Math.floor(t * 15);
      const c = body.pts[k];
      const r = body.rad[k];
      const p = V(Math.cos(ang) * r[0] * 0.92, c.y + Math.sin(ang) * r[1] * 0.92, c.z);
      const s = 0.06 + rnd() * 0.05;
      bl.blob(p, s, s * 0.9, s, { rings: 4, seg: 6, bone: () => [B.BODY, B.BODY, 0], color: () => lerpHex(coat.base, 0xd8cfbf, rnd() * 0.5), rough: 1 });
    }
  }
  // udder
  if (sp.udder && coat.pattern === 'holstein') {
    bl.blob(V(0, yH - bh * 0.62, zH + L * 0.18), bw * 0.32, bh * 0.22, bw * 0.38, { rings: 5, seg: 8, bone: () => [B.BODY, B.BODY, 0], color: () => 0xf0b8b0, rough: 0.6 });
  }
  // ---- neck + head --------------------------------------------------------------------------------
  const [nl, npitch, nr0, nr1] = sp.neck;
  const n0 = V(0, yF + bh * 0.35, zF + bh * 0.2);
  const ndir = V(0, Math.sin(npitch), Math.cos(npitch));
  const n1 = n0.clone().addScaledVector(ndir, nl);
  jp.neck = n0.clone();
  jp.head = n1.clone();
  const nCtrl = [n0.clone().addScaledVector(ndir, -nl * 0.35), n0.clone().addScaledVector(ndir, nl * 0.3), n0.clone().addScaledVector(ndir, nl * 0.72), n1.clone()];
  const nRad = [[nr0 * 1.25, nr0 * 1.35], [nr0, nr0 * 1.12], [(nr0 + nr1) * 0.5, (nr0 + nr1) * 0.55], [nr1, nr1 * 1.05]];
  const neck = spline(nCtrl, nRad, 10);
  bl.tube(neck.pts, neck.rad, {
    seg: 16, ref: UPV, cap0: false, cap1: false,
    bone: (t) => (t < 0.35 ? [B.BODY, B.NECK, t / 0.35] : t > 0.85 ? [B.NECK, B.HEAD, (t - 0.85) / 0.15 * 0.6] : [B.NECK, B.NECK, 0]),
    color: coatFn(sp, coat, 'neck', seed), rough: 0.82,
  });
  // mane
  if (sp.mane) {
    const mCol = coat.pattern === 'none' ? 0xbab4ac : coat.dark;
    const mc = [];
    const mr = [];
    for (let i = 0; i <= 6; i++) {
      const u = i / 6;
      const p = n0.clone().addScaledVector(ndir, nl * (-0.1 + u * 1.05));
      p.addScaledVector(V(0, Math.cos(npitch), -Math.sin(npitch)), nr0 * (1.25 - u * 0.55));
      p.z += 0.0;
      mc.push(p);
      mr.push([0.018, nr0 * 0.42 * (1 - u * 0.35)]);
    }
    const mane = spline(mc, mr, 9);
    bl.tube(mane.pts, mane.rad, { seg: 6, ref: V(0, 0, -1), bone: (t) => (t < 0.2 ? [B.BODY, B.NECK, t * 5] : [B.NECK, B.HEAD, t > 0.9 ? 0.5 : 0]), color: () => mCol, rough: 0.7 });
  }
  const [hl, hw, hh, snl, snw, snh, hdrop] = sp.head;
  // head axis: forward and pitched down
  const hp0 = sp.biped ? 0.15 : sp.monkey ? 0.05 : 0.5 + (npitch > 0.8 ? 0.6 : 0.2);
  const hdir = V(0, -Math.sin(hp0), Math.cos(hp0));
  const hc = n1.clone().addScaledVector(hdir, hl * 0.12);
  hc.y += hh * 0.25;
  const skullBack = hc.clone().addScaledVector(hdir, -hl * 0.32);
  const skullMid = hc.clone().addScaledVector(hdir, hl * 0.08);
  const eyeP = hc.clone().addScaledVector(hdir, hl * 0.3);
  const snBase = hc.clone().addScaledVector(hdir, hl * 0.5);
  const snTip = hc.clone().addScaledVector(hdir, hl * 0.5 + snl);
  snBase.y -= hh * 0.18;
  snTip.y -= hh * 0.28;
  const hCtrl = [skullBack, skullMid, eyeP, snBase, snTip];
  const hRad = [[hw * 0.55, hh * 0.6], [hw, hh], [hw * 0.82, hh * 0.86], [snw * 1.15, snh * 1.2], [snw * 0.85, snh * 0.85]];
  const head = spline(hCtrl, hRad, 15);
  const headCol = coatFn(sp, coat, 'head', seed);
  bl.tube(head.pts, head.rad, { seg: 16, ref: UPV, bone: () => [B.HEAD, B.HEAD, 0], color: headCol, rough: 0.8, cap1: snl > 0.02 ? undefined : snw * 0.5 });
  const hb = () => [B.HEAD, B.HEAD, 0];
  // nose
  const noseCol = sp.monkey ? 0x7a4a44 : coat.pattern === 'holstein' || sp.ears === 'horse' ? 0x3a2c2a : sp.ears === 'cat' ? 0xd89088 : sp.ears === 'boar' ? 0x5a4038 : 0x161212;
  if (!sp.biped) bl.blob(snTip.clone().addScaledVector(hdir, snl > 0.05 ? -0.004 : 0.002).add(V(0, snh * 0.35, 0)), snw * 0.62, snh * 0.45, snh * 0.35, { rings: 4, seg: 8, dir: hdir, bone: hb, color: () => noseCol, rough: 0.25 });
  // eyes
  const eyeSide = hw * 0.78;
  const eyeR = Math.max(0.006, hw * (sp.ears === 'horse' || sp.ears === 'cow' ? 0.16 : sp.ears === 'cat' ? 0.3 : 0.22));
  for (const sx of [-1, 1]) {
    const e = eyeP.clone().add(V(sx * eyeSide, hh * 0.32, 0)).addScaledVector(hdir, -hl * 0.04);
    bl.blob(e, eyeR * 0.75, eyeR, eyeR, { rings: 4, seg: 8, dir: V(sx * 0.7, 0, 0.7), bone: hb, color: () => (sp.ears === 'cat' ? 0x9a8a2a : 0x120d0b), rough: 0.08 });
  }
  // ears
  const es = sp.earS;
  const earBase = (sx) => hc.clone().add(V(sx * hw * 0.55, hh * 0.72, -hl * 0.12));
  const earCol = (sx) => (t) => (sp.ears === 'fox' ? (t > 0.55 ? coat.dark : coat.base) : sp.ears === 'rabbit' && t > 0.85 ? coat.dark : coat.pattern === 'mask' ? coat.dark : sp.ears === 'sheep' ? coat.dark : coat.pattern === 'holstein' ? coat.dark : coat.base);
  const ear = (sx, dir, len, w, thick, curl) => {
    const b = earBase(sx);
    const d = dir.clone().normalize();
    const pts = [b, b.clone().addScaledVector(d, len * 0.45), b.clone().addScaledVector(d, len * 0.85).add(V(0, curl, 0)), b.clone().addScaledVector(d, len).add(V(0, curl * 1.6, 0))];
    const rr = [[w, thick], [w * 0.95, thick * 0.9], [w * 0.5, thick * 0.6], [w * 0.08, thick * 0.3]];
    const e = spline(pts, rr, 5);
    bl.tube(e.pts, e.rad, { seg: 6, ref: V(0, 0, 1), bone: hb, color: earCol(sx), rough: 0.75, cap1: w * 0.06 });
  };
  for (const sx of [-1, 1]) {
    switch (sp.ears) {
      case 'point':
        ear(sx, V(sx * 0.28, 1, -0.05), es, es * 0.42, es * 0.13, 0);
        break;
      case 'cat':
        ear(sx, V(sx * 0.35, 1, 0.05), es, es * 0.55, es * 0.12, 0);
        break;
      case 'fox':
        ear(sx, V(sx * 0.25, 1, 0.02), es, es * 0.42, es * 0.1, 0);
        break;
      case 'round':
        ear(sx, V(sx * 0.6, 1, 0), es, es * 0.6, es * 0.2, 0);
        break;
      case 'deer':
        ear(sx, V(sx * 1, 0.55, -0.1), es, es * 0.32, es * 0.1, 0.005);
        break;
      case 'boar':
        ear(sx, V(sx * 0.6, 0.85, -0.25), es, es * 0.45, es * 0.12, 0);
        break;
      case 'rabbit':
        ear(sx, V(sx * 0.18, 1, -0.32), es, es * 0.17, es * 0.05, -0.004);
        break;
      case 'monkey':
        bl.blob(earBase(sx).add(V(sx * hw * 0.42, -hh * 0.62, hl * 0.12)), es * 0.3, es, es * 0.8, { rings: 4, seg: 6, dir: V(sx, 0, 0), bone: hb, color: () => 0xc4907e, rough: 0.7 });
        break;
      case 'cow':
        ear(sx, V(sx * 1, -0.05, -0.15), es, es * 0.38, es * 0.12, -0.004);
        break;
      case 'horse':
        ear(sx, V(sx * 0.25, 1, 0.15), es, es * 0.3, es * 0.13, 0);
        break;
      case 'sheep':
        ear(sx, V(sx * 1, -0.25, -0.05), es, es * 0.32, es * 0.1, -0.006);
        break;
      default:
        break;
    }
  }
  // horns / antlers / tusks
  if (sp.horns === 'cow' && coat.pattern !== 'none') {
    for (const sx of [-1, 1]) {
      const b = hc.clone().add(V(sx * hw * 0.62, hh * 0.85, -hl * 0.2));
      const pts = [b, b.clone().add(V(sx * 0.07, 0.02, 0.01)), b.clone().add(V(sx * 0.11, 0.06, 0.03))];
      const h = spline(pts, [[0.022, 0.022], [0.016, 0.016], [0.004, 0.004]], 5);
      bl.tube(h.pts, h.rad, { seg: 6, ref: V(0, 0, 1), bone: hb, color: (t) => (t > 0.7 ? 0x2a2420 : 0xe6dcc4), rough: 0.45 });
    }
  }
  if (coat.antler) {
    for (const sx of [-1, 1]) {
      const b = hc.clone().add(V(sx * hw * 0.42, hh * 0.85, -hl * 0.15));
      const main = [b, b.clone().add(V(sx * 0.05, 0.12, -0.04)), b.clone().add(V(sx * 0.1, 0.26, -0.02)), b.clone().add(V(sx * 0.12, 0.38, 0.04))];
      const m = spline(main, [[0.014, 0.014], [0.012, 0.012], [0.009, 0.009], [0.003, 0.003]], 6);
      bl.tube(m.pts, m.rad, { seg: 5, ref: V(0, 0, 1), bone: hb, color: () => 0xd8c8a6, rough: 0.55 });
      for (const k of [0.35, 0.65]) {
        const s = m.pts[Math.round(k * 5)];
        const tine = [s, s.clone().add(V(sx * 0.02, 0.06, 0.07)), s.clone().add(V(sx * 0.03, 0.12, 0.1))];
        const tt = spline(tine, [[0.008, 0.008], [0.006, 0.006], [0.002, 0.002]], 4);
        bl.tube(tt.pts, tt.rad, { seg: 5, ref: V(0, 0, 1), bone: hb, color: () => 0xd8c8a6, rough: 0.55 });
      }
    }
  }
  if (sp.tusks) {
    for (const sx of [-1, 1]) {
      const b = snBase.clone().addScaledVector(hdir, snl * 0.55).add(V(sx * snw * 0.85, -snh * 0.2, 0));
      const pts = [b, b.clone().add(V(sx * 0.02, 0.03, 0.02)), b.clone().add(V(sx * 0.015, 0.06, -0.005))];
      const t = spline(pts, [[0.01, 0.01], [0.007, 0.007], [0.002, 0.002]], 4);
      bl.tube(t.pts, t.rad, { seg: 5, ref: V(0, 0, 1), bone: hb, color: () => 0xf2ead8, rough: 0.35 });
    }
  }
  // ---- legs ----------------------------------------------------------------------------------------
  const legCol = { F: coatFn(sp, coat, 'legF', seed), H: coatFn(sp, coat, 'legH', seed) };
  const lt = sp.leg;
  const spread = sp.spread;
  const footCol = sp.paw === 'hoof' ? (coat.pattern === 'none' && coat.base > 0xd00000 ? 0x4a4440 : 0x22201e) : null;
  const legs = [
    ['F', -1, B.FLU, B.FLL],
    ['F', 1, B.FRU, B.FRL],
    ['H', -1, B.HLU, B.HLL],
    ['H', 1, B.HRU, B.HRL],
  ];
  for (const [fh, sx, bu, blo] of legs) {
    const front = fh === 'F';
    const H = front ? sh : hp;
    const z0 = front ? zF : zH;
    const x = sx * spread;
    let ctrlL;
    let radL;
    let kneeY;
    if (front) {
      const jointY = sp.monkey ? H * 0.5 : H * 0.3;
      kneeY = jointY;
      ctrlL = [V(x * 0.55, H + bh * 0.12, z0 + 0.01), V(x * 0.95, H * 0.66, z0 - lt * 0.5), V(x, jointY, z0 + lt * 0.15), V(x, H * 0.08, z0 + lt * 0.2), V(x, lt * 0.55, z0 + lt * 0.4)];
      radL = [[lt * 1.35, lt * 2.1], [lt * 1.2, lt * 1.55], [lt * 0.95, lt * 1.05], [lt * 0.8, lt * 0.85], [lt * 0.85, lt * 0.95]];
    } else {
      const hockY = sp.hop ? H * 0.22 : H * 0.32;
      kneeY = hockY;
      ctrlL = [V(x * 0.55, H + bh * 0.1, z0 + 0.02), V(x, H * 0.62, z0 + lt * 2.0), V(x, hockY, z0 - lt * 1.6), V(x, H * 0.1, z0 - lt * 0.9), V(x, lt * 0.55, z0 - lt * 0.6)];
      radL = [[lt * 1.6, lt * 2.9], [lt * 1.4, lt * 2.1], [lt * 0.9, lt * 1.2], [lt * 0.8, lt * 0.85], [lt * 0.85, lt * 0.95]];
    }
    if (sp.hop && !front) {
      // rabbit: long hind feet resting on the ground
      ctrlL[3] = V(x, lt * 0.8, z0 - lt * 1.2);
      ctrlL[4] = V(x, lt * 0.5, z0 + lt * 1.8);
    }
    const leg = spline(ctrlL, radL, 16);
    let ki = 0;
    let best = 1e9;
    for (let i = 0; i < leg.pts.length; i++) {
      const d = Math.abs(leg.pts[i].y - kneeY);
      if (d < best) {
        best = d;
        ki = i;
      }
    }
    const kt = ki / (leg.pts.length - 1);
    jp[bu] = V(x, H, z0);
    jp[blo] = leg.pts[ki].clone();
    const col = legCol[fh];
    const hoofT = footCol ? 0.88 : 2;
    bl.tube(leg.pts, leg.rad, {
      seg: 11, ref: V(0, 0, 1),
      bone: (t) => (t < 0.12 ? [B.BODY, bu, t / 0.12] : t < kt - 0.06 ? [bu, bu, 0] : t < kt + 0.06 ? [bu, blo, (t - (kt - 0.06)) / 0.12] : [blo, blo, 0]),
      color: (t, ang, p) => (t > hoofT ? footCol : col(t, ang, p)),
      rough: (t) => (t > hoofT ? 0.5 : 0.82),
    });
    // paws: a rounded pad in front
    if (sp.paw === 'paw' || sp.paw === 'hand') {
      const end = leg.pts[leg.pts.length - 1];
      bl.blob(V(end.x, lt * 0.55, end.z + lt * 0.6), lt * 1.05, lt * 0.62, lt * 1.15, { rings: 4, seg: 8, bone: () => [blo, blo, 0], color: (t, a, p) => col(1, a, p), rough: 0.8 });
    }
  }
  // ---- tail ----------------------------------------------------------------------------------------
  const tl = sp.tailL;
  const tr = sp.tailR;
  const t0 = V(0, yH + bh * 0.45, zH - bh * 0.38);
  jp.tail = t0.clone();
  let tCtrl;
  let tRad;
  switch (sp.tail) {
    case 'curl': // shiba: curls up over the back
      tCtrl = [t0, t0.clone().add(V(0, tl * 0.45, -tl * 0.2)), t0.clone().add(V(0.01, tl * 0.75, tl * 0.08)), t0.clone().add(V(0.03, tl * 0.55, tl * 0.38))];
      tRad = [[tr * 1.1, tr * 1.2], [tr * 1.3, tr * 1.4], [tr * 1.1, tr * 1.1], [tr * 0.4, tr * 0.4]];
      break;
    case 'up':
      tCtrl = [t0, t0.clone().add(V(0, tl * 0.15, -tl * 0.35)), t0.clone().add(V(0, tl * 0.55, -tl * 0.55)), t0.clone().add(V(0, tl * 0.9, -tl * 0.4))];
      tRad = [[tr * 1.4, tr * 1.4], [tr * 1.1, tr * 1.1], [tr, tr], [tr * 0.7, tr * 0.7]];
      break;
    case 'bushy':
      tCtrl = [t0, t0.clone().add(V(0, -tl * 0.15, -tl * 0.35)), t0.clone().add(V(0, -tl * 0.32, -tl * 0.7)), t0.clone().add(V(0, -tl * 0.3, -tl))];
      tRad = [[tr * 0.45, tr * 0.5], [tr * 0.95, tr], [tr, tr * 1.05], [tr * 0.25, tr * 0.25]];
      break;
    case 'tuft':
      tCtrl = [t0, t0.clone().add(V(0, -tl * 0.3, -tl * 0.12)), t0.clone().add(V(0, -tl * 0.7, -tl * 0.14)), t0.clone().add(V(0, -tl, -tl * 0.1))];
      tRad = [[tr * 1.5, tr * 1.5], [tr, tr], [tr * 0.9, tr * 0.9], [tr * 2.6, tr * 2.6]];
      break;
    case 'horse':
      tCtrl = [t0, t0.clone().add(V(0, -tl * 0.1, -tl * 0.25)), t0.clone().add(V(0, -tl * 0.55, -tl * 0.35)), t0.clone().add(V(0, -tl, -tl * 0.28))];
      tRad = [[tr * 0.7, tr * 0.8], [tr * 0.95, tr], [tr, tr * 1.1], [tr * 0.6, tr * 0.7]];
      break;
    case 'thin':
      tCtrl = [t0, t0.clone().add(V(0, -tl * 0.4, -tl * 0.3)), t0.clone().add(V(0, -tl * 0.8, -tl * 0.35)), t0.clone().add(V(0, -tl, -tl * 0.3))];
      tRad = [[tr * 1.5, tr * 1.5], [tr, tr], [tr, tr], [tr * 1.6, tr * 2.2]];
      break;
    case 'puff':
      bl.blob(t0.clone().add(V(0, 0, -tr * 0.3)), tr, tr, tr, { rings: 5, seg: 8, bone: () => [B.TAIL, B.TAIL, 0], color: () => 0xffffff, rough: 1 });
      break;
    case 'feather': {
      // chicken tail: a fan of flattened plumes
      for (let k = -2; k <= 2; k++) {
        const a = k * 0.18;
        const p0 = t0.clone();
        const pts = [p0, p0.clone().add(V(Math.sin(a) * tl * 0.4, tl * 0.4, -tl * 0.3)), p0.clone().add(V(Math.sin(a) * tl * 0.8, tl * 0.75, -tl * 0.45)), p0.clone().add(V(Math.sin(a) * tl, tl * 0.75, -tl * 0.7))];
        const f = spline(pts, [[tr * 0.18, tr * 0.5], [tr * 0.12, tr * 0.6], [tr * 0.1, tr * 0.5], [tr * 0.04, tr * 0.15]], 5);
        bl.tube(f.pts, f.rad, { seg: 6, ref: V(1, 0, 0), bone: (t) => (t < 0.4 ? [B.TAIL, B.TAIL, 0] : [B.TAIL, B.TAIL2, (t - 0.4) / 0.6]), color: coatFn(sp, coat, 'tail', seed), rough: 0.55 });
      }
      break;
    }
    default: // stub
      tCtrl = [t0, t0.clone().add(V(0, tl * 0.1, -tl * 0.5)), t0.clone().add(V(0, -tl * 0.1, -tl))];
      tRad = [[tr, tr * 1.1], [tr * 0.9, tr], [tr * 0.4, tr * 0.5]];
  }
  if (tCtrl) {
    const tail = spline(tCtrl, tRad, 9);
    jp.tail2 = tail.pts[4].clone();
    bl.tube(tail.pts, tail.rad, { seg: 8, ref: UPV, bone: (t) => (t < 0.45 ? [B.TAIL, B.TAIL, 0] : [B.TAIL, B.TAIL2, Math.min(1, (t - 0.45) / 0.2)]), color: coatFn(sp, coat, 'tail', seed), rough: sp.tail === 'horse' ? 0.6 : 0.85 });
  } else jp.tail2 = t0.clone().add(V(0, tl * 0.4, -tl * 0.5));
  const geo = bl.geometry();
  geo.userData.joints = jp;
  return geo;
}

// ---------------------------------------------------------------------------------------------
// biped bird (chicken)
// ---------------------------------------------------------------------------------------------

function buildBiped(sp, coat, seed) {
  const bl = new Builder();
  const jp = {};
  const y0 = sp.hp + sp.bh * 0.5;
  const c0 = V(0, y0, 0);
  jp.body = c0.clone();
  const bodyCol = coatFn(sp, coat, 'torso', seed);
  // egg-shaped body pitched up at the front
  const bd = V(0, 0.35, 1).normalize();
  const bctrl = [c0.clone().addScaledVector(bd, -sp.bh * 1.0), c0.clone().addScaledVector(bd, -sp.bh * 0.4), c0.clone().addScaledVector(bd, sp.bh * 0.3), c0.clone().addScaledVector(bd, sp.bh * 0.95)];
  const brad = [[sp.bw * 0.4, sp.bh * 0.45], [sp.bw, sp.bh * 0.95], [sp.bw * 0.95, sp.bh], [sp.bw * 0.45, sp.bh * 0.55]];
  const body = spline(bctrl, brad, 10);
  bl.tube(body.pts, body.rad, { seg: 12, ref: UPV, bone: () => [B.BODY, B.BODY, 0], color: bodyCol, rough: 0.7 });
  // wings
  for (const [sx, bone] of [[-1, B.FLU], [1, B.FRU]]) {
    const w0 = c0.clone().add(V(sx * sp.bw * 0.82, sp.bh * 0.15, sp.bh * 0.35));
    jp[bone] = w0.clone();
    const wc = [w0, w0.clone().add(V(sx * 0.012, -0.01, -sp.bh * 0.6)), w0.clone().add(V(sx * 0.004, -0.02, -sp.bh * 1.25))];
    const w = spline(wc, [[0.015, sp.bh * 0.5], [0.018, sp.bh * 0.55], [0.006, sp.bh * 0.2]], 6);
    bl.tube(w.pts, w.rad, { seg: 8, ref: V(sx, 0, 0), bone: () => [bone, bone, 0], color: () => (coat.base === 0xf6f2ea ? 0xece6da : 0x7a3a1c), rough: 0.65 });
  }
  jp[B.FLL] = jp[B.FLU].clone();
  jp[B.FRL] = jp[B.FRU].clone();
  // neck + head
  const n0 = c0.clone().addScaledVector(bd, sp.bh * 0.7).add(V(0, sp.bh * 0.25, 0));
  const n1 = n0.clone().add(V(0, sp.neck[0], sp.neck[0] * 0.25));
  jp.neck = n0.clone();
  jp.head = n1.clone();
  const nk = spline([n0, n0.clone().lerp(n1, 0.5).add(V(0, 0, -0.01)), n1], [[0.04, 0.045], [sp.neck[2], sp.neck[2]], [sp.neck[3], sp.neck[3]]], 5);
  bl.tube(nk.pts, nk.rad, { seg: 10, ref: V(0, 0, 1), cap0: false, cap1: false, bone: (t) => (t < 0.4 ? [B.BODY, B.NECK, t / 0.4] : t > 0.8 ? [B.NECK, B.HEAD, 0.5] : [B.NECK, B.NECK, 0]), color: () => (coat.base === 0xf6f2ea ? coat.base : 0xc8762e), rough: 0.7 });
  const hc = n1.clone().add(V(0, 0.015, 0.0));
  const hb = () => [B.HEAD, B.HEAD, 0];
  bl.blob(hc, sp.head[1], sp.head[2] * 1.15, sp.head[0] * 0.6, { rings: 5, seg: 10, bone: hb, color: () => (coat.base === 0xf6f2ea ? coat.base : 0xc8762e), rough: 0.7 });
  // beak
  const bk = spline([hc.clone().add(V(0, -0.002, 0.022)), hc.clone().add(V(0, -0.008, 0.045)), hc.clone().add(V(0, -0.014, 0.058))], [[0.011, 0.009], [0.007, 0.006], [0.001, 0.001]], 4);
  bl.tube(bk.pts, bk.rad, { seg: 6, ref: UPV, bone: hb, color: () => 0xe8b030, rough: 0.4 });
  // comb + wattles
  for (let k = 0; k < 3; k++) bl.blob(hc.clone().add(V(0, 0.035 + (k === 1 ? 0.008 : 0), 0.012 - k * 0.014)), 0.006, 0.016, 0.009, { rings: 4, seg: 6, bone: hb, color: () => 0xd8261e, rough: 0.45 });
  bl.blob(hc.clone().add(V(0, -0.03, 0.03)), 0.007, 0.014, 0.008, { rings: 4, seg: 6, bone: hb, color: () => 0xd8261e, rough: 0.45 });
  for (const sx of [-1, 1]) bl.blob(hc.clone().add(V(sx * 0.024, 0.008, 0.012)), 0.004, 0.006, 0.006, { rings: 4, seg: 6, dir: V(sx, 0, 0), bone: hb, color: () => 0x140e0a, rough: 0.08 });
  // legs
  for (const [sx, bu, blo] of [[-1, B.HLU, B.HLL], [1, B.HRU, B.HRL]]) {
    const x = sx * sp.spread;
    const top = V(x, sp.hp + 0.02, -0.01);
    const knee = V(x, sp.hp * 0.55, 0.02);
    const foot = V(x, 0.008, 0.0);
    jp[bu] = top.clone();
    jp[blo] = knee.clone();
    const th = spline([top.clone().add(V(0, sp.bh * 0.3, 0)), top, knee], [[0.035, 0.04], [0.03, 0.032], [0.012, 0.012]], 5);
    bl.tube(th.pts, th.rad, { seg: 8, ref: V(0, 0, 1), bone: (t) => (t > 0.8 ? [bu, blo, (t - 0.8) * 2.5] : [bu, bu, 0]), color: bodyCol, rough: 0.7 });
    const sh = spline([knee, knee.clone().lerp(foot, 0.5), foot], [[0.007, 0.007], [0.006, 0.006], [0.006, 0.006]], 4);
    bl.tube(sh.pts, sh.rad, { seg: 6, ref: V(0, 0, 1), bone: () => [blo, blo, 0], color: () => 0xe0a92a, rough: 0.5 });
    for (const a of [-0.5, 0, 0.5, Math.PI]) {
      const tl = a === Math.PI ? 0.02 : 0.035;
      const toe = spline([foot.clone(), foot.clone().add(V(Math.sin(a) * tl, -0.004, Math.cos(a) * tl))], [[0.004, 0.003], [0.002, 0.002]], 3);
      bl.tube(toe.pts, toe.rad, { seg: 5, ref: UPV, bone: () => [blo, blo, 0], color: () => 0xe0a92a, rough: 0.5 });
    }
  }
  jp.tail = c0.clone().addScaledVector(bd, -sp.bh * 0.85).add(V(0, sp.bh * 0.3, 0));
  jp.tail2 = jp.tail.clone().add(V(0, sp.tailL * 0.4, -sp.tailL * 0.3));
  // tail fan (built like the quadruped 'feather' tail)
  const t0 = jp.tail;
  const tl = sp.tailL;
  const tr = sp.tailR;
  for (let k = -2; k <= 2; k++) {
    const a = k * 0.2;
    const pts = [t0, t0.clone().add(V(Math.sin(a) * tl * 0.3, tl * 0.45, -tl * 0.25)), t0.clone().add(V(Math.sin(a) * tl * 0.6, tl * 0.8, -tl * 0.45)), t0.clone().add(V(Math.sin(a) * tl * 0.7, tl * 0.75, -tl * 0.75))];
    const f = spline(pts, [[tr * 0.15, tr * 0.45], [tr * 0.12, tr * 0.6], [tr * 0.1, tr * 0.5], [tr * 0.04, tr * 0.12]], 5);
    bl.tube(f.pts, f.rad, { seg: 6, ref: V(1, 0, 0), bone: (t) => (t < 0.4 ? [B.TAIL, B.TAIL, 0] : [B.TAIL, B.TAIL2, (t - 0.4) / 0.6]), color: coatFn(sp, coat, 'tail', seed), rough: 0.5 });
  }
  const geo = bl.geometry();
  geo.userData.joints = jp;
  return geo;
}

// ---------------------------------------------------------------------------------------------
// rig instances
// ---------------------------------------------------------------------------------------------

const geoCache = new Map();

function jointOf(jp, i) {
  switch (i) {
    case B.ROOT:
      return V(0, 0, 0);
    case B.BODY:
      return jp.body;
    case B.NECK:
      return jp.neck;
    case B.HEAD:
      return jp.head;
    case B.TAIL:
      return jp.tail;
    case B.TAIL2:
      return jp.tail2;
    default:
      return jp[i] || jp.body;
  }
}

/** speciesGeometry(kind, variant) → cached BufferGeometry (+ userData.joints / inverses) */
export function speciesGeometry(kind, variant) {
  const sp = SPECIES[kind];
  const v = Math.abs(variant | 0) % sp.coats.length;
  const key = kind + ':' + v;
  let g = geoCache.get(key);
  if (g) return g;
  const seed = (kind.length * 131 + v * 977) % 1000;
  g = sp.biped ? buildBiped(sp, sp.coats[v], seed) : buildQuad(sp, sp.coats[v], seed);
  const jp = g.userData.joints;
  const inv = [];
  const world = [];
  for (let i = 0; i < NB; i++) {
    world.push(jointOf(jp, i).clone());
    inv.push(new THREE.Matrix4().makeTranslation(-world[i].x, -world[i].y, -world[i].z));
  }
  g.userData.world = world;
  g.userData.inverses = inv;
  // generous static bounds (bones move parts around)
  g.boundingSphere.radius *= 1.6;
  geoCache.set(key, g);
  return g;
}

/**
 * createRig(kind, variant) → rig {mesh (SkinnedMesh, feet at origin, facing +Z), bones,
 * sp, kind, state fields used by animateRig}. Dispose with disposeRig (geometry is shared).
 */
export function createRig(kind, variant) {
  const sp = SPECIES[kind];
  const geo = speciesGeometry(kind, variant);
  const world = geo.userData.world;
  const bones = [];
  for (let i = 0; i < NB; i++) {
    const b = new THREE.Bone();
    const par = PARENT[i];
    if (par >= 0) {
      b.position.subVectors(world[i], world[par]);
      bones[par].add(b);
    }
    bones.push(b);
  }
  const skel = new THREE.Skeleton(bones, geo.userData.inverses.map((m) => m.clone()));
  const mesh = new THREE.SkinnedMesh(geo, animalMaterial());
  mesh.add(bones[0]);
  mesh.bind(skel, new THREE.Matrix4());
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.frustumCulled = true;
  const rest = new Float32Array(NB * 3);
  for (let i = 0; i < NB; i++) {
    rest[i * 3] = bones[i].position.x;
    rest[i * 3 + 1] = bones[i].position.y;
    rest[i * 3 + 2] = bones[i].position.z;
  }
  return {
    kind,
    sp,
    mesh,
    bones,
    rest,
    rot: new Float32Array(NB * 3),
    // animation inputs
    speed: 0,
    phase: Math.random(),
    pose: 'stand',
    poseW: 0,
    moveW: 0,
    lookYaw: 0,
    lookPitch: 0,
    wag: 0,
    happy: 0,
    graze: 0,
    peck: 0,
    bark: 0,
    turn: 0,
    t: Math.random() * 10,
    flap: 0,
    dead: 0,
    deadSide: 1,
  };
}

export function disposeRig(rig) {
  if (!rig) return;
  if (rig.mesh.parent) rig.mesh.parent.remove(rig.mesh);
  rig.mesh.skeleton.dispose();
}

// ---------------------------------------------------------------------------------------------
// animation
// ---------------------------------------------------------------------------------------------

const LEGS = [B.FLU, B.FRU, B.HLU, B.HRU];
// phase offsets [FL, FR, HL, HR] per gait
const GAITS = {
  walk: [0.25, 0.75, 0.0, 0.5],
  trot: [0.0, 0.5, 0.5, 0.0],
  gallop: [0.42, 0.52, 0.0, 0.1],
  hop: [0.45, 0.5, 0.0, 0.02],
};
const tgt = new Float32Array(NB * 3);

function setT(i, x, y, z) {
  tgt[i * 3] = x;
  tgt[i * 3 + 1] = y;
  tgt[i * 3 + 2] = z;
}
function addT(i, x, y, z) {
  tgt[i * 3] += x;
  tgt[i * 3 + 1] += y;
  tgt[i * 3 + 2] += z;
}

/**
 * animateRig(rig, dt) — procedural gait + pose. Inputs on the rig: speed (m/s), pose
 * ('stand'|'sit'|'lie'|'sleep'|'graze'|'beg'|'swim'|'dead'|'tipped'), lookYaw / lookPitch (rad),
 * wag 0..1, happy 0..1, bark 0..1 (pulse), peck 0..1, turn (rad/s), flap 0..1 (bipeds).
 */
export function animateRig(r, dt) {
  const sp = r.sp;
  r.t += dt;
  const sp0 = Math.abs(r.speed);
  const moving = sp0 > 0.05 ? 1 : 0;
  r.moveW += (moving - r.moveW) * Math.min(1, dt * 6);
  const g0 = sp.gait[0];
  const g1 = sp.gait[1];
  const gait = sp.hop ? 'hop' : sp0 >= g1 ? 'gallop' : sp0 >= g0 ? 'trot' : 'walk';
  const stride = sp.hop ? sp.stride[1] : gait === 'gallop' ? sp.stride[2] : gait === 'trot' ? sp.stride[1] : sp.stride[0];
  r.phase = (r.phase + (dt * Math.max(sp0, 0.15 * moving)) / stride) % 1;
  tgt.fill(0);
  const mw = r.moveW;
  const t = r.t;
  const TAU = Math.PI * 2;
  // breathing / idle life
  const breathe = Math.sin(t * (sp.mass > 100 ? 1.4 : 3)) * 0.012;
  let bodyY = 0;
  let bodyPitch = 0;
  const legScale = sp.hp;
  if (sp.biped) {
    // ---- chicken ----------------------------------------------------------------------------------
    const ph = r.phase * TAU;
    const sw = 0.55 * mw;
    setT(B.HLU, -Math.sin(ph) * sw, 0, 0);
    setT(B.HRU, Math.sin(ph) * sw, 0, 0);
    setT(B.HLL, Math.max(0, Math.cos(ph)) * 0.9 * mw, 0, 0);
    setT(B.HRL, Math.max(0, -Math.cos(ph)) * 0.9 * mw, 0, 0);
    bodyY = Math.abs(Math.sin(ph)) * 0.012 * mw;
    // head bob: stays then jerks forward
    const bob = (r.phase * 2) % 1;
    setT(B.NECK, (bob < 0.6 ? 0.2 : -0.25) * mw + r.peck * 1.4, r.lookYaw * 0.5, 0);
    setT(B.HEAD, r.peck * 0.6 - r.lookPitch, r.lookYaw * 0.5, 0);
    bodyPitch = r.peck * 0.45;
    const fl = r.flap;
    const fa = fl > 0 ? Math.sin(t * 28) * 0.9 * fl : 0;
    setT(B.FLU, 0, 0, -(fa + fl * 0.6));
    setT(B.FRU, 0, 0, fa + fl * 0.6);
    setT(B.TAIL, -0.1 + Math.sin(t * 2) * 0.03, 0, 0);
  } else {
    // ---- quadrupeds ---------------------------------------------------------------------------------
    const offs = GAITS[gait];
    const amp = gait === 'gallop' ? 0.75 : gait === 'trot' ? 0.5 : sp.hop ? 0.9 : 0.38;
    const lift = gait === 'gallop' ? 1.2 : gait === 'trot' ? 1.0 : 0.75;
    for (let k = 0; k < 4; k++) {
      const up = LEGS[k];
      const ph = (r.phase + offs[k]) * TAU;
      const front = k < 2;
      const s = Math.sin(ph);
      const c = Math.cos(ph);
      // upper swing: forward = negative x rotation
      let ux = -s * amp * mw;
      // lower flex during swing (foot lifted, moving forward)
      let lx = Math.max(0, c) * lift * mw * (front ? 1 : 0.85);
      if (!front) lx = -lx * 0.6 + Math.max(0, c) * 0.25 * mw;
      if (sp.hop && !front) {
        ux = -s * 0.8 * mw;
        lx = Math.max(0, c) * 0.5 * mw;
      }
      setT(up, ux, 0, 0);
      setT(up + 1, lx, 0, 0);
    }
    const ph2 = r.phase * TAU * 2;
    if (gait === 'gallop') {
      bodyPitch = Math.sin(r.phase * TAU + 0.6) * 0.12 * mw;
      bodyY = (Math.sin(r.phase * TAU) * 0.5 + 0.5) * 0.06 * legScale * mw;
    } else if (sp.hop) {
      const hp = Math.max(0, Math.sin(r.phase * TAU));
      bodyY = hp * 0.12 * legScale * mw * 1.6;
      bodyPitch = -Math.cos(r.phase * TAU) * 0.15 * mw;
    } else bodyY = Math.abs(Math.sin(ph2 * 0.5)) * 0.02 * legScale * mw;
    // head / neck: nod while walking, look
    const nod = (gait === 'walk' ? Math.sin(ph2) * 0.05 : gait === 'gallop' ? Math.sin(r.phase * TAU) * 0.12 : 0) * mw;
    setT(B.NECK, nod + r.graze * 1.15 + r.bark * 0.15, r.lookYaw * 0.45, 0);
    setT(B.HEAD, -r.lookPitch + r.graze * 0.35 - r.bark * 0.25 + Math.sin(t * 0.7) * 0.03, r.lookYaw * 0.55, -r.lookYaw * 0.15);
    // tail: hangs, wags when happy, streams when running
    const wag = Math.max(r.wag, r.happy);
    const wf = 6 + wag * 8;
    setT(B.TAIL, -0.1 * mw * (sp0 > 3 ? 2 : 1) + Math.sin(t * 1.3) * 0.04, Math.sin(t * wf) * (0.05 + wag * 0.55), 0);
    setT(B.TAIL2, 0, Math.sin(t * wf - 0.8) * (0.04 + wag * 0.45), 0);
    // turning lean
    addT(B.BODY, 0, 0, -r.turn * 0.04 * Math.min(1, sp0 / 3));
  }
  // ---- poses (blend over the gait) --------------------------------------------------------------------
  const pose = r.pose;
  const want = pose === 'stand' || pose === 'graze' ? 0 : 1;
  r.poseW += (want - r.poseW) * Math.min(1, dt * (pose === 'dead' || pose === 'tipped' ? 7 : 3));
  const pw = r.poseW * (1 - mw * 0.85);
  if (pw > 0.001 && !sp.biped) {
    const lie = pose === 'lie' || pose === 'sleep' || pose === 'dead' || pose === 'tipped';
    if (pose === 'sit' || pose === 'beg') {
      const beg = pose === 'beg' ? 1 : 0;
      const a = sp.monkey ? 0.95 : 0.55 + beg * 0.5;
      blendPose(r, pw, (i) => {
        switch (i) {
          case B.BODY:
            return [-a, 0, 0];
          case B.HLU:
          case B.HRU:
            return [-1.55 + a, 0, 0];
          case B.HLL:
          case B.HRL:
            return [-0.3, 0, 0];
          case B.FLU:
          case B.FRU:
            return beg ? [a - 1.4, 0, 0] : [a + (sp.monkey ? -0.35 : 0), 0, 0];
          case B.FLL:
          case B.FRL:
            return beg ? [1.4, 0, 0] : [0, 0, 0];
          case B.NECK:
            return [a * 0.7 + (r.bark * 0.15), 0, 0];
          case B.TAIL:
            return [0.5, 0, 0];
          default:
            return null;
        }
      });
      bodyY += (-sp.hp * (0.32 + (sp.monkey ? 0.12 : 0)) + Math.sin(a) * sp.L * 0.5 * 0.15) * pw;
    } else if (lie) {
      const dead = pose === 'dead' || pose === 'tipped';
      const sleep = pose === 'sleep';
      blendPose(r, pw, (i) => {
        if (dead) {
          switch (i) {
            case B.BODY:
              return [0, 0, r.deadSide * 1.5];
            case B.FLU:
            case B.FRU:
              return [-0.5, 0, 0];
            case B.HLU:
            case B.HRU:
              return [0.45, 0, 0];
            case B.FLL:
            case B.FRL:
            case B.HLL:
            case B.HRL:
              return [0.15, 0, 0];
            case B.NECK:
              return [pose === 'tipped' ? -0.3 : 0.3, 0, 0];
            case B.HEAD:
              return [pose === 'tipped' ? 0.2 : 0.4, 0, 0];
            default:
              return null;
          }
        }
        switch (i) {
          case B.FLU:
          case B.FRU:
            return [-1.25, 0, 0];
          case B.FLL:
          case B.FRL:
            return [1.9, 0, 0];
          case B.HLU:
          case B.HRU:
            return [-1.5, 0, 0];
          case B.HLL:
          case B.HRL:
            return [-0.6, 0, 0];
          case B.NECK:
            return [sleep ? 0.75 : 0.05, sleep ? 0.6 : 0, 0];
          case B.HEAD:
            return [sleep ? 0.35 : 0, sleep ? 0.4 : 0, sleep ? 0.3 : 0];
          case B.TAIL:
            return [0.3, sleep ? 0.9 : 0, 0];
          default:
            return null;
        }
      });
      if (dead) bodyY += (-sp.hp - sp.bh * 0.15 + sp.bw * 1.0) * pw;
      else bodyY += -sp.hp * 0.78 * pw;
    }
  } else if (pw > 0.001 && sp.biped) {
    if (pose === 'dead' || pose === 'tipped') {
      blendPose(r, pw, (i) => (i === B.BODY ? [0, 0, r.deadSide * 1.4] : i === B.NECK ? [0.8, 0, 0] : null));
      bodyY -= sp.hp * 0.7 * pw;
    } else if (pose === 'sit' || pose === 'lie' || pose === 'sleep') {
      blendPose(r, pw, (i) => (i === B.HLU || i === B.HRU ? [-1.2, 0, 0] : i === B.HLL || i === B.HRL ? [2, 0, 0] : i === B.NECK && pose === 'sleep' ? [0.6, 0.8, 0] : null));
      bodyY -= sp.hp * 0.85 * pw;
    }
  }
  addT(B.BODY, bodyPitch, 0, 0);
  // ---- apply ---------------------------------------------------------------------------------------
  const bones = r.bones;
  const k = Math.min(1, dt * 14);
  const rot = r.rot;
  for (let i = 1; i < NB; i++) {
    const j = i * 3;
    rot[j] += (tgt[j] - rot[j]) * k;
    rot[j + 1] += (tgt[j + 1] - rot[j + 1]) * k;
    rot[j + 2] += (tgt[j + 2] - rot[j + 2]) * k;
    bones[i].rotation.set(rot[j], rot[j + 1], rot[j + 2]);
  }
  const body = bones[B.BODY];
  body.position.set(r.rest[3], r.rest[4] + bodyY + breathe * 0.2 * sp.bh, r.rest[5]);
  body.scale.set(1 + breathe * 0.4, 1 + breathe * 0.5, 1);
}

function blendPose(r, w, fn) {
  for (let i = 1; i < NB; i++) {
    const p = fn(i);
    const j = i * 3;
    if (p) {
      tgt[j] += (p[0] - tgt[j]) * w;
      tgt[j + 1] += (p[1] - tgt[j + 1]) * w;
      tgt[j + 2] += (p[2] - tgt[j + 2]) * w;
    } else if (i !== B.HEAD && i !== B.NECK && i !== B.TAIL && i !== B.TAIL2) {
      tgt[j] *= 1 - w;
    }
  }
}

/** world position of a bone (e.g. the head for leashes / bubbles) */
export function bonePos(rig, index, out) {
  return rig.bones[index].getWorldPosition(out);
}

export const SPECIES_KINDS = Object.keys(SPECIES);

/** rigSheet({kinds, variants, spacing, perRow, pose, speed, yaw}) → Group lining up species (screenshots) */
export function rigSheet(o) {
  const opt = o || {};
  const kinds = opt.kinds || SPECIES_KINDS;
  const g = new THREE.Group();
  const rigs = [];
  const perRow = opt.perRow || 4;
  kinds.forEach((k, i) => {
    const sp = SPECIES[k];
    const nv = opt.variants ? sp.coats.length : 1;
    for (let v = 0; v < nv; v++) {
      const r = createRig(k, v);
      r.pose = opt.pose || 'stand';
      r.speed = opt.speed || 0;
      const col = i % perRow;
      const row = Math.floor(i / perRow);
      r.mesh.position.set((col - (perRow - 1) / 2) * (opt.spacing || 1.6) + v * 0.6, 0, -row * (opt.rowSpacing || 1.8));
      r.mesh.rotation.y = opt.yaw === undefined ? Math.PI / 2 : opt.yaw;
      g.add(r.mesh);
      rigs.push(r);
    }
  });
  for (const r of rigs) for (let s = 0; s < 30; s++) animateRig(r, 1 / 30);
  g.userData.rigs = rigs;
  g.userData.animate = (dt) => {
    for (const r of rigs) animateRig(r, dt);
  };
  return g;
}
