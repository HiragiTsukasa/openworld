// MUGEN CITY — landmarks: geometry buckets + lot-frame builder (pure helpers, no system).
//
// A `Bucket` is a growable soup of triangles for ONE material (positions, normals, uvs, vertex
// colours, optional per-vertex glow). The `Builder` writes primitives given in the **lot frame**
// (x along the frontage, +z towards the street, y above the lot pad) into the buckets of a chunk,
// transforming every vertex into world space (`wx = cx + lx·cosψ + lz·sinψ`,
// `wz = cz − lx·sinψ + lz·cosψ`, see docs/api/world.md). It also records colliders (lot frame,
// created later by `setPhysics`) and small dynamic items.

import * as THREE from 'three';

const UP = [0, 1, 0];

/** srgbToLinear(hex) → [r, g, b] linear floats (vertex colours are linear). */
export function srgbToLinear(hex) {
  const c = ((hex >> 16) & 255) / 255;
  const m = ((hex >> 8) & 255) / 255;
  const y = (hex & 255) / 255;
  const f = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return [f(c), f(m), f(y)];
}
const colorCache = new Map();
/** col(hex) → cached linear rgb triple */
export function col(hex) {
  let c = colorCache.get(hex);
  if (!c) colorCache.set(hex, (c = srgbToLinear(hex)));
  return c;
}
export const WHITE = col(0xffffff);

/** Growable triangle soup for one material. */
export class Bucket {
  constructor(glow) {
    this.pos = new Float32Array(3 * 1024);
    this.nrm = new Float32Array(3 * 1024);
    this.uv = new Float32Array(2 * 1024);
    this.col = new Float32Array(3 * 1024);
    this.glow = glow ? new Float32Array(1024) : null;
    this.idx = new Uint32Array(3 * 1024);
    this.nv = 0;
    this.ni = 0;
  }
  get empty() {
    return this.ni === 0;
  }
  _grow(nv, ni) {
    if (this.nv + nv > this.pos.length / 3) {
      const cap = Math.max(this.pos.length / 3 * 2, this.nv + nv + 256);
      const g = (a, n) => {
        const b = new Float32Array(cap * n);
        b.set(a);
        return b;
      };
      this.pos = g(this.pos, 3);
      this.nrm = g(this.nrm, 3);
      this.uv = g(this.uv, 2);
      this.col = g(this.col, 3);
      if (this.glow) this.glow = g(this.glow, 1);
    }
    if (this.ni + ni > this.idx.length) {
      const b = new Uint32Array(Math.max(this.idx.length * 2, this.ni + ni + 768));
      b.set(this.idx);
      this.idx = b;
    }
  }
  /** vertex(x,y,z, nx,ny,nz, u,v, rgb, glow) → index */
  vertex(x, y, z, nx, ny, nz, u, v, c, g) {
    const i = this.nv++;
    const p = this.pos;
    p[i * 3] = x;
    p[i * 3 + 1] = y;
    p[i * 3 + 2] = z;
    const n = this.nrm;
    n[i * 3] = nx;
    n[i * 3 + 1] = ny;
    n[i * 3 + 2] = nz;
    this.uv[i * 2] = u;
    this.uv[i * 2 + 1] = v;
    const cc = this.col;
    cc[i * 3] = c[0];
    cc[i * 3 + 1] = c[1];
    cc[i * 3 + 2] = c[2];
    if (this.glow) this.glow[i] = g || 0;
    return i;
  }
  tri(a, b, c) {
    const k = this.ni;
    this.idx[k] = a;
    this.idx[k + 1] = b;
    this.idx[k + 2] = c;
    this.ni += 3;
  }
  /** toGeometry() → BufferGeometry (copies the used ranges; the bucket can be reused) */
  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, this.nv * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, this.nv * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, this.nv * 2), 2));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, this.nv * 3), 3));
    if (this.glow) g.setAttribute('aGlow', new THREE.BufferAttribute(this.glow.slice(0, this.nv), 1));
    const idx = this.nv > 65535 ? this.idx.slice(0, this.ni) : Uint16Array.from(this.idx.subarray(0, this.ni));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** A bucket that swallows everything (dry runs: spots / colliders only, no geometry). */
const NULL_BUCKET = {
  nv: 0, ni: 0, empty: true,
  _grow() {},
  vertex() {
    return 0;
  },
  tri() {},
};

/**
 * View on a shared bucket for LOD1 shells: every vertex goes to the target bucket with a fixed
 * uv (a plain white atlas cell), its colour multiplied by the average albedo of the material it
 * stands in for, and a fixed glow rule. One draw call for a whole far chunk.
 */
class FarView {
  constructor(target, tint, uv, glowBase, glowK) {
    this.t = target;
    this.tint = tint;
    this.u = uv[0];
    this.v = uv[1];
    this.glowBase = glowBase;
    this.glowK = glowK;
  }
  get nv() {
    return this.t.nv;
  }
  get ni() {
    return this.t.ni;
  }
  _grow(nv, ni) {
    this.t._grow(nv, ni);
  }
  vertex(x, y, z, nx, ny, nz, u, v, c, g) {
    const t = this.t;
    // glow encodings (see landmarks glowMaterial): < 0 night-only, ≥ 10 blinking beacon
    const gg = g || 0;
    const ge = gg < 0 ? -gg * Math.max(1, this.glowK * 2) : gg >= 10 ? 10 + this.glowBase + (gg - 10) * Math.max(1, this.glowK) : this.glowBase + gg * this.glowK;
    const i = t.vertex(x, y, z, nx, ny, nz, this.u, this.v, c, ge);
    const cc = t.col;
    const k = this.tint;
    cc[i * 3] *= k[0];
    cc[i * 3 + 1] *= k[1];
    cc[i * 3 + 2] *= k[2];
    return i;
  }
  tri(a, b, c) {
    this.t.tri(a, b, c);
  }
}

/** average linear albedo of the textured materials (LOD1 shells are flat-coloured) */
const FAR_TINT = {
  asphalt: [0.13, 0.13, 0.14], concrete: [0.5, 0.49, 0.47], tiles: [0.72, 0.72, 0.7], plaster: [0.8, 0.79, 0.76], brick: [0.36, 0.2, 0.15],
  metal: [0.45, 0.46, 0.48], metal_painted: [0.85, 0.85, 0.85], roof_flat: [0.26, 0.26, 0.27], corrugated: [0.6, 0.61, 0.62],
  glass_far: [0.09, 0.11, 0.13], mark: [0.9, 0.9, 0.9],
  wood: [0.42, 0.3, 0.2], roof_tile: [0.2, 0.21, 0.23], grass: [0.16, 0.3, 0.08], lm_water: [0.25, 0.45, 0.45], glass: [0.12, 0.15, 0.18],
};
const FAR_ONE = [1, 1, 1];
/** bucket aliases: materials that are identical end up in one draw call */
const ALIAS = { metal: 'metal_painted' };

/**
 * Builder: lot-frame primitives → world-space buckets (keyed by material name) + colliders.
 *
 *   const B = new Builder(buckets, {cx, cz, y, yaw});
 *   B.box('plaster', x0, y0, z0, x1, y1, z1, {col, tile, faces, glow})
 *   B.collide(x0, y0, z0, x1, y1, z1, extra)      // lot-frame cuboid → colliders list
 *
 * `tile` = metres per texture repeat (UVs in metres / tile; 0 → unit UVs per face).
 */
export class Builder {
  constructor(buckets, frame, glowKeys, mode) {
    this.buckets = buckets;
    this.glowKeys = glowKeys || null;
    /** dry: no geometry at all (spots / colliders only) */
    this.dry = !!(mode && mode.dry);
    /** far: {uv: [u, v]} → everything but facades is merged into the 'sign' bucket */
    this.far = (mode && mode.far) || null;
    this.views = null;
    this.cx = frame.cx;
    this.cz = frame.cz;
    this.oy = frame.y;
    this.baseOy = frame.y;
    this.yaw = frame.yaw;
    this.c = Math.cos(frame.yaw);
    this.s = Math.sin(frame.yaw);
    this.colliders = [];
    this.tris = 0;
    this.tmp = [0, 0, 0];
    // sub-frames (push / pop): `rel` = the current frame relative to the root lot frame
    this.rel = { x: 0, z: 0, yaw: 0, c: 1, s: 0 };
    this.stack = [];
  }
  /**
   * push(x, y, z, yaw) — enter a sub-frame at a point of the current frame, rotated by yaw:
   * every primitive, collider and `rootPoint` afterwards is given in that sub-frame until pop().
   */
  push(x, y, z, yaw) {
    const r = this.rel;
    this.stack.push([this.cx, this.cz, this.oy, this.yaw, this.c, this.s, r.x, r.z, r.yaw, r.c, r.s]);
    const t = this.toWorld(x, y || 0, z, this.tmp);
    this.cx = t[0];
    this.oy = t[1];
    this.cz = t[2];
    this.yaw += yaw || 0;
    this.c = Math.cos(this.yaw);
    this.s = Math.sin(this.yaw);
    const rx = r.x + x * r.c + z * r.s;
    const rz = r.z - x * r.s + z * r.c;
    r.x = rx;
    r.z = rz;
    r.yaw += yaw || 0;
    r.c = Math.cos(r.yaw);
    r.s = Math.sin(r.yaw);
    return this;
  }
  pop() {
    const f = this.stack.pop();
    if (!f) return this;
    [this.cx, this.cz, this.oy, this.yaw, this.c, this.s] = f;
    const r = this.rel;
    r.x = f[6];
    r.z = f[7];
    r.yaw = f[8];
    r.c = f[9];
    r.s = f[10];
    return this;
  }
  /** rootPoint(lx, ly, lz) → {x, y, z} of a current-frame point in the root lot frame (spots, uses) */
  rootPoint(lx, ly, lz) {
    const r = this.rel;
    return { x: r.x + lx * r.c + lz * r.s, y: (ly || 0) + this.yOff, z: r.z - lx * r.s + lz * r.c };
  }
  /** extra height added by a raised floor (set `oy` temporarily; records add it) */
  get yOff() {
    return this.oy - this.baseOy;
  }
  bucket(key) {
    if (this.dry) return NULL_BUCKET;
    if (ALIAS[key]) key = ALIAS[key];
    if (this.far && key !== 'sign' && key.charCodeAt(3) !== 58 /* 'fac:' */) {
      if (key === 'int_shade' || key === 'ext_pool') return NULL_BUCKET;
      let v = this.views && this.views.get(key);
      if (!v) {
        const glowy = key === 'int_glow';
        v = new FarView(this.bucket('sign'), FAR_TINT[key] || FAR_ONE, this.far.uv, glowy ? 0.5 : 0, glowy ? 0.5 : 0);
        if (!this.views) this.views = new Map();
        this.views.set(key, v);
      }
      return v;
    }
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = new Bucket(this.glowKeys ? this.glowKeys.has(key) : false)));
    return b;
  }
  /** lot → world position (out = [x,y,z]) */
  toWorld(lx, ly, lz, out) {
    out[0] = this.cx + lx * this.c + lz * this.s;
    out[1] = this.oy + ly;
    out[2] = this.cz - lx * this.s + lz * this.c;
    return out;
  }
  /** lot → world direction */
  toWorldDir(dx, dz, out) {
    out[0] = dx * this.c + dz * this.s;
    out[2] = -dx * this.s + dz * this.c;
    return out;
  }
  worldPoint(lx, ly, lz) {
    const o = this.toWorld(lx, ly, lz, [0, 0, 0]);
    return { x: o[0], y: o[1], z: o[2] };
  }
  /** world yaw of a lot-frame yaw */
  worldYaw(lyaw) {
    return this.yaw + lyaw;
  }

  /**
   * quad(key, p0, p1, p2, p3, n, uvs, col, glow) — counter-clockwise lot-frame quad (4 points
   * [x,y,z]), lot-frame normal, uvs [[u,v]×4]. Returns the first vertex index + the bucket.
   */
  quad(key, p0, p1, p2, p3, n, uvs, c, glow) {
    if (this.dry) return 0;
    const b = this.bucket(key);
    b._grow(4, 6);
    const t = this.tmp;
    const nx = n[0] * this.c + n[2] * this.s;
    const ny = n[1];
    const nz = -n[0] * this.s + n[2] * this.c;
    const cc = c || WHITE;
    const P = [p0, p1, p2, p3];
    let first = 0;
    for (let i = 0; i < 4; i++) {
      this.toWorld(P[i][0], P[i][1], P[i][2], t);
      const vi = b.vertex(t[0], t[1], t[2], nx, ny, nz, uvs[i][0], uvs[i][1], cc, glow);
      if (i === 0) first = vi;
    }
    b.tri(first, first + 1, first + 2);
    b.tri(first, first + 2, first + 3);
    this.tris += 2;
    return first;
  }

  /**
   * quadA(key, p0, p1, p2, p3, n, a0, a1, a2, a3) — quad with one glow / alpha value per vertex
   * (soft contact shadows in the `int_shade` bucket; no uvs, no colour).
   */
  quadA(key, p0, p1, p2, p3, n, a0, a1, a2, a3, c) {
    if (this.dry || this.far) return 0;
    const b = this.bucket(key);
    b._grow(4, 6);
    const t = this.tmp;
    const cc = c || WHITE;
    const nx = n[0] * this.c + n[2] * this.s;
    const nz = -n[0] * this.s + n[2] * this.c;
    this.toWorld(p0[0], p0[1], p0[2], t);
    const first = b.vertex(t[0], t[1], t[2], nx, n[1], nz, 0, 0, cc, a0);
    this.toWorld(p1[0], p1[1], p1[2], t);
    b.vertex(t[0], t[1], t[2], nx, n[1], nz, 1, 0, cc, a1);
    this.toWorld(p2[0], p2[1], p2[2], t);
    b.vertex(t[0], t[1], t[2], nx, n[1], nz, 1, 1, cc, a2);
    this.toWorld(p3[0], p3[1], p3[2], t);
    b.vertex(t[0], t[1], t[2], nx, n[1], nz, 0, 1, cc, a3);
    b.tri(first, first + 1, first + 2);
    b.tri(first, first + 2, first + 3);
    this.tris += 2;
    return first;
  }

  /**
   * box(key, x0, y0, z0, x1, y1, z1, opts) — axis-aligned lot-frame cuboid.
   * opts: {col, tile (m per repeat; 0 → 0..1 per face), faces: string of 'nsewtb' to emit
   * (default 'nsewt' — no bottom), glow, uvOff}. +z face is 's' (street side / "south").
   */
  box(key, x0, y0, z0, x1, y1, z1, opts) {
    if (this.dry) return;
    const o = opts || {};
    const faces = o.faces || 'nsewt';
    const tile = o.tile || 0;
    const c = o.col || WHITE;
    const g = o.glow || 0;
    const uo = o.uvOff || 0;
    const uv = (a0, b0, a1, b1) => {
      if (!tile) return [[0, 0], [1, 0], [1, 1], [0, 1]];
      const k = 1 / tile;
      return [[(a0 + uo) * k, b0 * k], [(a1 + uo) * k, b0 * k], [(a1 + uo) * k, b1 * k], [(a0 + uo) * k, b1 * k]];
    };
    if (faces.indexOf('s') >= 0) this.quad(key, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], uv(x0, y0, x1, y1), c, g);
    if (faces.indexOf('n') >= 0) this.quad(key, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], uv(-x1, y0, -x0, y1), c, g);
    if (faces.indexOf('e') >= 0) this.quad(key, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], uv(-z1, y0, -z0, y1), c, g);
    if (faces.indexOf('w') >= 0) this.quad(key, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], uv(z0, y0, z1, y1), c, g);
    if (faces.indexOf('t') >= 0) this.quad(key, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], UP, uv(x0, -z1, x1, -z0), c, g);
    if (faces.indexOf('b') >= 0) this.quad(key, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], uv(x0, z0, x1, z1), c, g);
  }

  /** flat(key, x0, z0, x1, z1, y, opts) — horizontal quad facing up (ground slabs, markings). */
  flat(key, x0, z0, x1, z1, y, opts) {
    const o = opts || {};
    const tile = o.tile || 0;
    const k = tile ? 1 / tile : 0;
    const uvs = tile ? [[x0 * k, -z1 * k], [x1 * k, -z1 * k], [x1 * k, -z0 * k], [x0 * k, -z0 * k]] : o.uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    return this.quad(key, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], UP, uvs, o.col, o.glow);
  }

  /** ceiling(key, x0, z0, x1, z1, y, opts) — horizontal quad facing down. */
  ceiling(key, x0, z0, x1, z1, y, opts) {
    const o = opts || {};
    const tile = o.tile || 0;
    const k = tile ? 1 / tile : 0;
    const uvs = tile ? [[x0 * k, z0 * k], [x1 * k, z0 * k], [x1 * k, z1 * k], [x0 * k, z1 * k]] : [[0, 0], [1, 0], [1, 1], [0, 1]];
    return this.quad(key, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, -1, 0], uvs, o.col, o.glow);
  }

  /**
   * wall(key, x0, x1, y0, y1, z, t, opts) — a wall segment along x at depth z (thickness t,
   * centred), both faces + top + ends. opts like box plus `openings: [{x0, x1, y0, y1}]`
   * (door / window holes: the wall is split into piers, lintels and sills).
   */
  wall(key, x0, x1, y0, y1, z, t, opts) {
    const o = opts || {};
    const ops = o.openings;
    const half = t * 0.5;
    if (!ops || !ops.length) {
      this.box(key, x0, y0, z - half, x1, y1, z + half, o);
      return;
    }
    const sorted = ops.slice().sort((a, b) => a.x0 - b.x0);
    let x = x0;
    for (const op of sorted) {
      const ax = Math.max(x, Math.min(op.x0, x1));
      const bx = Math.max(ax, Math.min(op.x1, x1));
      if (ax > x + 1e-3) this.box(key, x, y0, z - half, ax, y1, z + half, o);
      if (bx > ax + 1e-3) {
        if (op.y1 < y1 - 1e-3) this.box(key, ax, op.y1, z - half, bx, y1, z + half, o);
        if (op.y0 > y0 + 1e-3) this.box(key, ax, y0, z - half, bx, op.y0, z + half, o);
      }
      x = bx;
    }
    if (x < x1 - 1e-3) this.box(key, x, y0, z - half, x1, y1, z + half, o);
  }

  /** wallZ — same as wall, along z at position x (openings use z0/z1). */
  wallZ(key, z0, z1, y0, y1, x, t, opts) {
    const o = opts || {};
    const ops = o.openings;
    const half = t * 0.5;
    if (!ops || !ops.length) {
      this.box(key, x - half, y0, z0, x + half, y1, z1, o);
      return;
    }
    const sorted = ops.slice().sort((a, b) => a.z0 - b.z0);
    let z = z0;
    for (const op of sorted) {
      const az = Math.max(z, Math.min(op.z0, z1));
      const bz = Math.max(az, Math.min(op.z1, z1));
      if (az > z + 1e-3) this.box(key, x - half, y0, z, x + half, y1, az, o);
      if (bz > az + 1e-3) {
        if (op.y1 < y1 - 1e-3) this.box(key, x - half, op.y1, az, x + half, y1, bz, o);
        if (op.y0 > y0 + 1e-3) this.box(key, x - half, y0, az, x + half, op.y0, bz, o);
      }
      z = bz;
    }
    if (z < z1 - 1e-3) this.box(key, x - half, y0, z, x + half, y1, z1, o);
  }

  /**
   * cyl(key, x, y, z, r, h, opts) — vertical cylinder (columns, poles). opts: {col, segs (8),
   * r2 (top radius), cap (true), tile, glow}.
   */
  cyl(key, x, y, z, r, h, opts) {
    if (this.dry) return;
    const o = opts || {};
    const segs = o.segs || 8;
    const r2 = o.r2 !== undefined ? o.r2 : r;
    const b = this.bucket(key);
    b._grow(segs * 2 + 2 + (o.cap === false ? 0 : segs + 1), segs * 6 + (o.cap === false ? 0 : segs * 3));
    const t = this.tmp;
    const c = o.col || WHITE;
    const g = o.glow || 0;
    const tile = o.tile || 0;
    const ring0 = b.nv;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const nx = dx * this.c + dz * this.s;
      const nz = -dx * this.s + dz * this.c;
      const u = tile ? (i / segs) * ((Math.PI * 2 * r) / tile) : i / segs;
      this.toWorld(x + dx * r, y, z + dz * r, t);
      b.vertex(t[0], t[1], t[2], nx, 0, nz, u, 0, c, g);
      this.toWorld(x + dx * r2, y + h, z + dz * r2, t);
      b.vertex(t[0], t[1], t[2], nx, 0, nz, u, tile ? h / tile : 1, c, g);
    }
    for (let i = 0; i < segs; i++) {
      const a0 = ring0 + i * 2;
      b.tri(a0, a0 + 2, a0 + 3);
      b.tri(a0, a0 + 3, a0 + 1);
    }
    this.tris += segs * 2;
    if (o.cap !== false && r2 > 0) {
      this.toWorld(x, y + h, z, t);
      const centre = b.vertex(t[0], t[1], t[2], 0, 1, 0, 0.5, 0.5, c, g);
      const ring1 = b.nv;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        this.toWorld(x + Math.cos(a) * r2, y + h, z + Math.sin(a) * r2, t);
        b.vertex(t[0], t[1], t[2], 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5, c, g);
      }
      for (let i = 0; i < segs; i++) b.tri(centre, ring1 + i + 1, ring1 + i);
      this.tris += segs;
    }
  }

  /** cylZ(key, x, y, z0, z1, r, opts) — cylinder along the z axis (a round door / drum facing ±z). */
  cylZ(key, x, y, z0, z1, r, opts) {
    if (this.dry) return;
    const o = opts || {};
    const segs = o.segs || 16;
    const b = this.bucket(key);
    b._grow((segs + 1) * 2 + (segs + 2) * 2, segs * 6 + segs * 6);
    const t = this.tmp;
    const c = o.col || WHITE;
    const base = b.nv;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const nx = dx * this.c;
      const nz = -dx * this.s;
      this.toWorld(x + dx * r, y + dy * r, z0, t);
      b.vertex(t[0], t[1], t[2], nx, dy, nz, i / segs, 0, c, 0);
      this.toWorld(x + dx * r, y + dy * r, z1, t);
      b.vertex(t[0], t[1], t[2], nx, dy, nz, i / segs, 1, c, 0);
    }
    for (let i = 0; i < segs; i++) {
      const a0 = base + i * 2;
      b.tri(a0, a0 + 3, a0 + 2);
      b.tri(a0, a0 + 1, a0 + 3);
    }
    for (const [zz, sgn] of [[z0, -1], [z1, 1]]) {
      const nx = sgn * this.s;
      const nz = sgn * this.c;
      this.toWorld(x, y, zz, t);
      const centre = b.vertex(t[0], t[1], t[2], nx, 0, nz, 0.5, 0.5, c, 0);
      const ring = b.nv;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        this.toWorld(x + Math.cos(a) * r, y + Math.sin(a) * r, zz, t);
        b.vertex(t[0], t[1], t[2], nx, 0, nz, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5, c, 0);
      }
      for (let i = 0; i < segs; i++) {
        if (sgn > 0) b.tri(centre, ring + i, ring + i + 1);
        else b.tri(centre, ring + i + 1, ring + i);
      }
    }
    this.tris += segs * 4;
  }

  /** disc(key, x, y, z, r, opts) — horizontal disc facing up (helipad, table tops). */
  disc(key, x, y, z, r, opts) {
    if (this.dry) return;
    const o = opts || {};
    const segs = o.segs || 24;
    const b = this.bucket(key);
    b._grow(segs + 2, segs * 3);
    const t = this.tmp;
    const c = o.col || WHITE;
    this.toWorld(x, y, z, t);
    const centre = b.vertex(t[0], t[1], t[2], 0, 1, 0, 0.5, 0.5, c, o.glow || 0);
    const ring = b.nv;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      this.toWorld(x + Math.cos(a) * r, y, z + Math.sin(a) * r, t);
      b.vertex(t[0], t[1], t[2], 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5, c, o.glow || 0);
    }
    for (let i = 0; i < segs; i++) b.tri(centre, ring + i + 1, ring + i);
    this.tris += segs;
  }

  /** ring(key, x, y, z, r0, r1, opts) — flat annulus facing up (helipad circle marking). */
  ring(key, x, y, z, r0, r1, opts) {
    if (this.dry) return;
    const o = opts || {};
    const segs = o.segs || 32;
    const b = this.bucket(key);
    b._grow((segs + 1) * 2, segs * 6);
    const t = this.tmp;
    const c = o.col || WHITE;
    const base = b.nv;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      this.toWorld(x + Math.cos(a) * r0, y, z + Math.sin(a) * r0, t);
      b.vertex(t[0], t[1], t[2], 0, 1, 0, 0, 0, c, 0);
      this.toWorld(x + Math.cos(a) * r1, y, z + Math.sin(a) * r1, t);
      b.vertex(t[0], t[1], t[2], 0, 1, 0, 1, 0, c, 0);
    }
    for (let i = 0; i < segs; i++) {
      const a0 = base + i * 2;
      b.tri(a0, a0 + 3, a0 + 1);
      b.tri(a0, a0 + 2, a0 + 3);
    }
    this.tris += segs * 2;
  }

  /** line(key, x0, z0, x1, z1, y, w, opts) — flat painted stripe between two ground points. */
  line(key, x0, z0, x1, z1, y, w, opts) {
    if (this.dry) return;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const l = Math.hypot(dx, dz) || 1;
    // n = (dz, −dx): p0+n → p0−n → p1−n → p1+n has its face normal on +y for every direction
    // ((P1−P0)×(P2−P0)).y = 2k(dx² + dz²) > 0), so the stripe is never back-face culled
    const nx = (dz / l) * w * 0.5;
    const nz = (-dx / l) * w * 0.5;
    const o = opts || {};
    return this.quad(key, [x0 + nx, y, z0 + nz], [x0 - nx, y, z0 - nz], [x1 - nx, y, z1 - nz], [x1 + nx, y, z1 + nz], UP, [[0, 0], [1, 0], [1, 1], [0, 1]], o.col, o.glow);
  }

  /** rectOutline(key, x0, z0, x1, z1, y, w, opts) — four stripes. */
  rectOutline(key, x0, z0, x1, z1, y, w, opts) {
    this.line(key, x0, z0, x1, z0, y, w, opts);
    this.line(key, x1, z0, x1, z1, y, w, opts);
    this.line(key, x1, z1, x0, z1, y, w, opts);
    this.line(key, x0, z1, x0, z0, y, w, opts);
  }

  /**
   * panel(key, x, y, z, w, h, dir, opts) — a vertical quad of width w / height h centred at
   * (x, y, z) facing lot-frame direction dir ('s' +z, 'n' −z, 'e' +x, 'w' −x) with uvs from
   * opts.uvs ([u0, v0, u1, v1], default 0..1). Returns the first vertex index and bucket key
   * (for later vertex edits, e.g. breaking glass).
   */
  panel(key, x, y, z, w, h, dir, opts) {
    const o = opts || {};
    const r = o.uvs || [0, 0, 1, 1];
    const uvs = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
    const hw = w * 0.5;
    const hh = h * 0.5;
    const d = o.inset || 0;
    let first;
    if (dir === 's') first = this.quad(key, [x - hw, y - hh, z - d], [x + hw, y - hh, z - d], [x + hw, y + hh, z - d], [x - hw, y + hh, z - d], [0, 0, 1], uvs, o.col, o.glow);
    else if (dir === 'n') first = this.quad(key, [x + hw, y - hh, z + d], [x - hw, y - hh, z + d], [x - hw, y + hh, z + d], [x + hw, y + hh, z + d], [0, 0, -1], uvs, o.col, o.glow);
    else if (dir === 'e') first = this.quad(key, [x - d, y - hh, z + hw], [x - d, y - hh, z - hw], [x - d, y + hh, z - hw], [x - d, y + hh, z + hw], [1, 0, 0], uvs, o.col, o.glow);
    else first = this.quad(key, [x + d, y - hh, z - hw], [x + d, y - hh, z + hw], [x + d, y + hh, z + hw], [x + d, y + hh, z - hw], [-1, 0, 0], uvs, o.col, o.glow);
    return { key, first };
  }

  /** collide(x0, y0, z0, x1, y1, z1, extra) — lot-frame cuboid collider spec (created at setPhysics). */
  collide(x0, y0, z0, x1, y1, z1, extra) {
    const spec = {
      x: (x0 + x1) * 0.5, y: (y0 + y1) * 0.5 + this.yOff, z: (z0 + z1) * 0.5,
      hx: Math.abs(x1 - x0) * 0.5, hy: Math.abs(y1 - y0) * 0.5, hz: Math.abs(z1 - z0) * 0.5,
      yaw: 0,
    };
    if (extra) Object.assign(spec, extra);
    const r = this.rel;
    if (r.yaw !== 0 || r.x !== 0 || r.z !== 0) {
      const lx = spec.x;
      const lz = spec.z;
      spec.x = r.x + lx * r.c + lz * r.s;
      spec.z = r.z - lx * r.s + lz * r.c;
      spec.yaw = (spec.yaw || 0) + r.yaw;
    }
    this.colliders.push(spec);
    return spec;
  }

  /** boxC — box + matching collider in one call. */
  boxC(key, x0, y0, z0, x1, y1, z1, opts, extra) {
    this.box(key, x0, y0, z0, x1, y1, z1, opts);
    return this.collide(x0, y0, z0, x1, y1, z1, extra);
  }
}

/** dirYaw(dir) → lot-frame yaw facing a side ('s' +z → 0, 'e' → π/2, 'n' → π, 'w' → −π/2) */
export function dirYaw(dir) {
  return dir === 's' ? 0 : dir === 'e' ? Math.PI / 2 : dir === 'n' ? Math.PI : -Math.PI / 2;
}
