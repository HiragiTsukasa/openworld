// MUGEN CITY — road mesh geometry helpers (pure, no G state): growable mesh / collision buffers,
// the terrain-lattice clipper that drapes road polygons exactly onto the terrain surface of a
// LOD, polyline splitting at lattice lines and a few primitive builders.
//
// Lattice: LOD l has a regular grid of step STEP[l] (4 / 16 / 64 m) anchored at −WORLD_HALF;
// every cell is split along its (x1, z0)–(x0, z1) diagonal into triangle A (u + w ≤ 1) and
// triangle B (u + w ≥ 1) — exactly like the terrain meshes and the Rapier heightfield. A road
// polygon clipped into lattice triangles and lifted with the triangle's plane therefore lies
// exactly on the rendered terrain and on the terrain collider (no float, no sink, no z-fight
// besides the depth bias of the road materials).

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';

const HALF = CONFIG.WORLD_HALF;
export const STEP = [4, 16, 64];

// ------------------------------------------------------------------------------------------------
// growable buffers
// ------------------------------------------------------------------------------------------------

function grow(arr, need) {
  if (need <= arr.length) return arr;
  let n = arr.length * 2;
  while (n < need) n *= 2;
  const out = new arr.constructor(n);
  out.set(arr);
  return out;
}

/**
 * Indexed triangle buffer in world space with position, normal, uv, color and morph attributes
 * (every road batch uses the same attribute set so BatchedMesh can mix them).
 */
export class MeshBuf {
  constructor(cap = 1024) {
    this.p = new Float32Array(cap * 3);
    this.n = new Float32Array(cap * 3);
    this.uv = new Float32Array(cap * 2);
    this.c = new Float32Array(cap * 3);
    this.m = new Float32Array(cap * 2);
    this.i = new Uint32Array(cap * 2);
    this.count = 0;
    this.icount = 0;
    /** current colour / morph applied by v() */
    this.r = 1;
    this.g = 1;
    this.b = 1;
    this.md = 0;
    this.ml = 0;
    /** vertex count the buffer was last welded at (weld() is idempotent) */
    this.welded = -1;
    /** scratch of build(): packed normals / colours / morph */
    this.qn = null;
    this.qc = null;
    this.qm = null;
  }

  color(r, g, b) {
    this.r = r;
    this.g = g;
    this.b = b;
    return this;
  }

  /** add a vertex (current colour) with an explicit morph (delta, lod) → index */
  v(x, y, z, nx, ny, nz, u, w, md = 0, ml = 0) {
    const k = this.count;
    if ((k + 1) * 3 > this.p.length) {
      const need = (k + 1) * 3;
      this.p = grow(this.p, need);
      this.n = grow(this.n, need);
      this.c = grow(this.c, need);
      this.uv = grow(this.uv, (k + 1) * 2);
      this.m = grow(this.m, (k + 1) * 2);
    }
    const o = k * 3;
    this.p[o] = x;
    this.p[o + 1] = y;
    this.p[o + 2] = z;
    this.n[o] = nx;
    this.n[o + 1] = ny;
    this.n[o + 2] = nz;
    this.c[o] = this.r;
    this.c[o + 1] = this.g;
    this.c[o + 2] = this.b;
    this.uv[k * 2] = u;
    this.uv[k * 2 + 1] = w;
    this.m[k * 2] = md;
    this.m[k * 2 + 1] = ml;
    this.count = k + 1;
    return k;
  }

  /** triangle wound so that its face normal points to the side of (nx, ny, nz) */
  tri(a, b, c, nx, ny, nz) {
    const p = this.p;
    const ux = p[b * 3] - p[a * 3];
    const uy = p[b * 3 + 1] - p[a * 3 + 1];
    const uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3];
    const vy = p[c * 3 + 1] - p[a * 3 + 1];
    const vz = p[c * 3 + 2] - p[a * 3 + 2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-10) return;
    if (this.icount + 3 > this.i.length) this.i = grow(this.i, this.icount + 3);
    const i = this.i;
    const k = this.icount;
    i[k] = a;
    if (cx * nx + cy * ny + cz * nz >= 0) {
      i[k + 1] = b;
      i[k + 2] = c;
    } else {
      i[k + 1] = c;
      i[k + 2] = b;
    }
    this.icount = k + 3;
  }

  /** quad a-b-c-d (perimeter order) facing (nx, ny, nz) */
  quad(a, b, c, d, nx, ny, nz) {
    this.tri(a, b, c, nx, ny, nz);
    this.tri(a, c, d, nx, ny, nz);
  }

  get empty() {
    return this.icount === 0;
  }

  /** empties the buffer for reuse (keeps the allocations) */
  reset() {
    this.count = 0;
    this.icount = 0;
    this.r = this.g = this.b = 1;
    this.md = this.ml = 0;
    this.welded = -1;
  }

  /**
   * weld() — merges vertices whose attributes are all bit-identical (draped polygons are clipped
   * per lattice triangle, so neighbouring pieces repeat their shared corners: ≈ 3.6× on asphalt,
   * 2.2× on sidewalks) and remaps the indices. In place; the triangle order is untouched.
   */
  weld() {
    const n = this.count;
    if (n < 3 || this.welded === n) return;
    const P = new Uint32Array(this.p.buffer, 0, n * 3);
    const N = new Uint32Array(this.n.buffer, 0, n * 3);
    const C = new Uint32Array(this.c.buffer, 0, n * 3);
    const U = new Uint32Array(this.uv.buffer, 0, n * 2);
    const M = new Uint32Array(this.m.buffer, 0, n * 2);
    let size = 1024;
    while (size < n * 2) size <<= 1;
    if (!WELD.table || WELD.table.length < size) WELD.table = new Int32Array(size);
    if (!WELD.remap || WELD.remap.length < n) WELD.remap = new Uint32Array(Math.max(n, 4096) * 2);
    const table = WELD.table;
    const remap = WELD.remap;
    table.fill(-1, 0, size);
    const mask = size - 1;
    let m = 0;
    for (let i = 0; i < n; i++) {
      const a = i * 3;
      const b = i * 2;
      const p0 = P[a], p1 = P[a + 1], p2 = P[a + 2], u0 = U[b], u1 = U[b + 1];
      let h = Math.imul(p0, 0x9e3779b1) ^ Math.imul(p1, 0x85ebca6b) ^ Math.imul(p2, 0xc2b2ae35) ^ Math.imul(u0, 0x27d4eb2f) ^ Math.imul(u1, 0x165667b1);
      h ^= h >>> 15;
      let slot = h & mask;
      for (;;) {
        const j = table[slot];
        if (j < 0) {
          table[slot] = m;
          if (m !== i) {
            const c = m * 3;
            const d = m * 2;
            P[c] = p0; P[c + 1] = p1; P[c + 2] = p2;
            N[c] = N[a]; N[c + 1] = N[a + 1]; N[c + 2] = N[a + 2];
            C[c] = C[a]; C[c + 1] = C[a + 1]; C[c + 2] = C[a + 2];
            U[d] = u0; U[d + 1] = u1;
            M[d] = M[b]; M[d + 1] = M[b + 1];
          }
          remap[i] = m++;
          break;
        }
        const c = j * 3;
        const d = j * 2;
        if (P[c] === p0 && P[c + 1] === p1 && P[c + 2] === p2 && U[d] === u0 && U[d + 1] === u1 &&
          N[c] === N[a] && N[c + 1] === N[a + 1] && N[c + 2] === N[a + 2] &&
          C[c] === C[a] && C[c + 1] === C[a + 1] && C[c + 2] === C[a + 2] && M[d] === M[b] && M[d + 1] === M[b + 1]) {
          remap[i] = j;
          break;
        }
        slot = (slot + 1) & mask;
      }
    }
    if (m < n) {
      const I = this.i;
      for (let k = 0, e = this.icount; k < e; k++) I[k] = remap[I[k]];
      this.count = m;
    }
    this.welded = this.count;
  }

  /**
   * → BufferGeometry (null when empty), welded, in the compact batch layout (33 instead of 44
   * bytes per vertex): position Float32, normal Int8 normalized, uv Float32, color and morph
   * half floats (Float16BufferAttribute). `view`: the attributes are views into scratch arrays of
   * this buffer (no copies; valid until the next reset / build — for handing straight to a
   * BatchedMesh, which copies).
   */
  build(view = false) {
    if (this.icount === 0) return null;
    this.weld();
    const n = this.count;
    const n3 = n * 3;
    const n2 = n * 2;
    if (!this.qn || this.qn.length < n3) {
      const cap = Math.max(n, 256) * 2;
      this.qn = new Int8Array(cap * 3);
      this.qc = new Uint16Array(cap * 3);
      this.qm = new Uint16Array(cap * 2);
    }
    const qn = this.qn;
    const qc = this.qc;
    const qm = this.qm;
    const N = this.n;
    const C = this.c;
    const M = this.m;
    const half = THREE.DataUtils.toHalfFloat;
    for (let k = 0; k < n3; k++) {
      const v = N[k];
      qn[k] = v >= 1 ? 127 : v <= -1 ? -127 : Math.round(v * 127);
      qc[k] = half(C[k]);
    }
    for (let k = 0; k < n2; k++) qm[k] = half(M[k]);
    const geo = new THREE.BufferGeometry();
    const cut = view ? (a, k) => a.subarray(0, k) : (a, k) => a.slice(0, k);
    geo.setAttribute('position', new THREE.BufferAttribute(cut(this.p, n3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(cut(qn, n3), 3, true));
    geo.setAttribute('uv', new THREE.BufferAttribute(cut(this.uv, n2), 2));
    geo.setAttribute('color', halfAttribute(cut(qc, n3), 3));
    geo.setAttribute('morph', halfAttribute(cut(qm, n2), 2));
    const idx = view ? this.i.subarray(0, this.icount) : n > 65535 ? this.i.slice(0, this.icount) : Uint16Array.from(this.i.subarray(0, this.icount));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

/** shared scratch of MeshBuf.weld (hash table, index remap) */
const WELD = { table: null, remap: null };

/** half-float attribute over an existing Uint16Array of half bits (no copy, no conversion) */
function halfAttribute(bits, itemSize) {
  const a = new THREE.BufferAttribute(bits, itemSize);
  a.isFloat16BufferAttribute = true;
  return a;
}

/** collision triangle soup (positions relative to an origin, for one Rapier trimesh) */
export class ColBuf {
  /** empties the buffer for reuse with a new origin */
  reset(ox, oz) {
    this.ox = ox;
    this.oz = oz;
    this.count = 0;
    this.icount = 0;
    return this;
  }

  constructor(ox, oz) {
    this.ox = ox;
    this.oz = oz;
    this.p = new Float32Array(3072);
    this.i = new Uint32Array(3072);
    this.count = 0;
    this.icount = 0;
  }

  v(x, y, z) {
    const k = this.count;
    if ((k + 1) * 3 > this.p.length) this.p = grow(this.p, (k + 1) * 3);
    this.p[k * 3] = x - this.ox;
    this.p[k * 3 + 1] = y;
    this.p[k * 3 + 2] = z - this.oz;
    this.count = k + 1;
    return k;
  }

  tri(a, b, c) {
    const p = this.p;
    const ux = p[b * 3] - p[a * 3];
    const uy = p[b * 3 + 1] - p[a * 3 + 1];
    const uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3];
    const vy = p[c * 3 + 1] - p[a * 3 + 1];
    const vz = p[c * 3 + 2] - p[a * 3 + 2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    // degenerate triangles upset the trimesh BVH
    if (cx * cx + cy * cy + cz * cz < 1e-8) return;
    if (this.icount + 3 > this.i.length) this.i = grow(this.i, this.icount + 3);
    this.i[this.icount++] = a;
    this.i[this.icount++] = b;
    this.i[this.icount++] = c;
  }

  quad(a, b, c, d) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** {vertices, indices} trimmed copies, or null */
  take() {
    if (this.icount === 0) return null;
    return { vertices: this.p.slice(0, this.count * 3), indices: this.i.slice(0, this.icount) };
  }
}

// ------------------------------------------------------------------------------------------------
// lattice heights
// ------------------------------------------------------------------------------------------------

/**
 * Lattice sampler: node(x, z) → height of the LOD's mesh at a lattice node (world coordinates).
 * height(x, z) interpolates the LOD's triangles exactly.
 */
export function latticeHeight(node, step, x, z) {
  const gx = (x + HALF) / step;
  const gz = (z + HALF) / step;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const x0 = ix * step - HALF;
  const z0 = iz * step - HALF;
  const h10 = node(x0 + step, z0);
  const h01 = node(x0, z0 + step);
  if (fx + fz <= 1) {
    const h00 = node(x0, z0);
    return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
  }
  const h11 = node(x0 + step, z0 + step);
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
}

// ------------------------------------------------------------------------------------------------
// polygon clipping against the lattice
// ------------------------------------------------------------------------------------------------

const SCR = [new Float64Array(96), new Float64Array(96), new Float64Array(96), new Float64Array(96), new Float64Array(96)];

/** Sutherland–Hodgman: keep a·x + b·z + c ≥ 0 → vertex count written to dst */
function clipHalf(src, n, a, b, c, dst) {
  let m = 0;
  if (n < 3) return 0;
  let px = src[(n - 1) * 2];
  let pz = src[(n - 1) * 2 + 1];
  let pd = a * px + b * pz + c;
  for (let i = 0; i < n; i++) {
    const x = src[i * 2];
    const z = src[i * 2 + 1];
    const d = a * x + b * z + c;
    if (d >= 0) {
      if (pd < 0) {
        const t = pd / (pd - d);
        dst[m * 2] = px + (x - px) * t;
        dst[m * 2 + 1] = pz + (z - pz) * t;
        m++;
      }
      dst[m * 2] = x;
      dst[m * 2 + 1] = z;
      m++;
    } else if (pd >= 0) {
      const t = pd / (pd - d);
      dst[m * 2] = px + (x - px) * t;
      dst[m * 2 + 1] = pz + (z - pz) * t;
      m++;
    }
    px = x;
    pz = z;
    pd = d;
    if (m >= 44) break;
  }
  return m;
}

/**
 * clipConvex(poly, n, step, emit) — splits a convex polygon (Float64Array / array of x, z pairs)
 * into pieces that each lie inside one lattice triangle; emit(buf, count, x0, z0, upper) gets
 * the piece (convex, counter- or clockwise like the input), its cell origin and whether it is the
 * upper (u + w ≥ 1) triangle. `buf` is scratch: read it synchronously.
 */
export function clipConvex(poly, n, step, emit) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = poly[i * 2];
    const z = poly[i * 2 + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (!(maxX - minX < 4000) || !(maxZ - minZ < 4000)) return;
  const i0 = Math.floor((minX + HALF) / step);
  const i1 = Math.floor((maxX + HALF) / step - 1e-9);
  const j0 = Math.floor((minZ + HALF) / step);
  const j1 = Math.floor((maxZ + HALF) / step - 1e-9);
  const src = SCR[4];
  for (let i = 0; i < n * 2 && i < 88; i++) src[i] = poly[i];
  for (let ci = i0; ci <= i1; ci++) {
    const x0 = ci * step - HALF;
    const x1 = x0 + step;
    let m1 = i0 === i1 ? Math.min(n, 44) : clipHalf(src, Math.min(n, 44), 1, 0, -x0, SCR[0]);
    let col = i0 === i1 ? src : SCR[0];
    if (i0 !== i1) {
      m1 = clipHalf(SCR[0], m1, -1, 0, x1, SCR[1]);
      col = SCR[1];
    }
    if (m1 < 3) continue;
    for (let cj = j0; cj <= j1; cj++) {
      const z0 = cj * step - HALF;
      const z1 = z0 + step;
      let m2 = clipHalf(col, m1, 0, 1, -z0, SCR[2]);
      m2 = clipHalf(SCR[2], m2, 0, -1, z1, SCR[3]);
      if (m2 < 3) continue;
      // diagonal x + z = x0 + z0 + step: lower triangle keeps the negative side
      const dc = x0 + z0 + step;
      const ma = clipHalf(SCR[3], m2, -1, -1, dc, SCR[2]);
      if (ma >= 3) emit(SCR[2], ma, x0, z0, false);
      const mb = clipHalf(SCR[3], m2, 1, 1, -dc, SCR[2]);
      if (mb >= 3) emit(SCR[2], mb, x0, z0, true);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// splitting a straight line at lattice lines (kerb faces, walls that sit on the ground)
// ------------------------------------------------------------------------------------------------

const _ts = new Float64Array(256);

/**
 * splitLine(ax, az, bx, bz, step) → number of parameters t written to splitLine.t (sorted,
 * 0 and 1 included): every crossing with a lattice column / row / diagonal line, so that the
 * ground under each sub-piece is linear.
 */
export function splitLine(ax, az, bx, bz, step) {
  let n = 0;
  _ts[n++] = 0;
  const dx = bx - ax;
  const dz = bz - az;
  const add = (a0, a1) => {
    // lines value = k·step − off crossed while the coordinate goes a0 → a1
    if (Math.abs(a1 - a0) < 1e-9) return;
    const lo = Math.min(a0, a1);
    const hi = Math.max(a0, a1);
    for (let k = Math.ceil(lo / step); k * step < hi && n < 250; k++) {
      const t = (k * step - a0) / (a1 - a0);
      if (t > 1e-6 && t < 1 - 1e-6) _ts[n++] = t;
    }
  };
  add(ax + HALF, bx + HALF);
  add(az + HALF, bz + HALF);
  // diagonals: x + z = k·step − 2·HALF
  add(ax + az + 2 * HALF, bx + bz + 2 * HALF);
  void dx;
  void dz;
  _ts[n++] = 1;
  const arr = _ts.subarray(0, n);
  arr.sort();
  splitLine.t = arr;
  return n;
}
splitLine.t = _ts;

// ------------------------------------------------------------------------------------------------
// misc
// ------------------------------------------------------------------------------------------------

/** triangulate a simple polygon (flat x, z array) → flat index array (THREE earcut) */
export function triangulate(poly) {
  const contour = [];
  for (let i = 0; i + 1 < poly.length; i += 2) contour.push(new THREE.Vector2(poly[i], poly[i + 1]));
  try {
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const out = new Array(tris.length * 3);
    for (let k = 0; k < tris.length; k++) {
      out[k * 3] = tris[k][0];
      out[k * 3 + 1] = tris[k][1];
      out[k * 3 + 2] = tris[k][2];
    }
    return out;
  } catch (_) {
    return [];
  }
}

/** signed area of a flat x, z polygon (positive = counter-clockwise in x→z axes) */
export function polyArea(poly) {
  let a = 0;
  const n = poly.length >> 1;
  for (let i = 0, j = n - 1; i < n; j = i++) a += poly[j * 2] * poly[i * 2 + 1] - poly[i * 2] * poly[j * 2 + 1];
  return a * 0.5;
}

/** deterministic hash noise in 0..1 for integer-ish inputs */
export function hash2(x, z) {
  let h = Math.imul((x | 0) ^ 0x27d4eb2d, 0x165667b1) ^ Math.imul((z | 0) + 0x61c88647, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** smooth value noise 0..1 at scale `cell` metres */
export function vnoise(x, z, cell) {
  const gx = x / cell;
  const gz = z / cell;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  let fx = gx - ix;
  let fz = gz - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
