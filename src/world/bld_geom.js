// MUGEN CITY — buildings: geometry builder (pure helper, no system).
//
// A Builder accumulates triangles into per-material Buckets (growable typed arrays) in a local
// "frame" (lot frame: x along the frontage, +z towards the street, y up from the lot base),
// transformed into chunk-local coordinates. Buckets turn into indexed BufferGeometry.
//
// Attributes: position, normal, uv, color (linear RGB floats) and, for shell buckets, aWin
// (vec4: u in bays, v in floors, material code, chunk key) used by the procedural far shader.

import * as THREE from 'three';

/**
 * Shell buckets (LOD1 shells, far skyline) are stored compactly, 27 instead of 60 bytes per vertex:
 *   position  Int16 normalized, chunk-local metres / SHELL_POS_SCALE (3 cm steps; the mesh / batch
 *             instance matrix carries the scale)
 *   normal    Int8 normalized
 *   color     Uint16 normalized, linear RGB / SHELL_COL_SCALE (lit bands exceed 1)
 *   aWin      Float32 (u in bays, v in floors)
 *   aWinC     Int16 (material code, chunk key | -1)
 * (no uv: the shell material is not textured)
 */
export const SHELL_POS_SCALE = 1024;
export const SHELL_COL_SCALE = 2;

export class Bucket {
  /**
   * @param {string} key material slot name
   * @param {boolean} [win] carries the aWin attribute
   */
  constructor(key, win) {
    this.key = key;
    this.hasWin = !!win;
    this.cap = 0;
    this.icap = 0;
    this.vn = 0;
    this.inum = 0;
    this.pos = null;
    this.nrm = null;
    this.uv = null;
    this.col = null;
    this.win = null;
    this.idx = null;
    this.grow(512, 768);
  }

  grow(vcap, icap) {
    if (vcap > this.cap) {
      const n = Math.max(vcap, this.cap * 2);
      const cp = (a, k) => {
        const b = new Float32Array(n * k);
        if (a) b.set(a.subarray(0, this.vn * k));
        return b;
      };
      this.pos = cp(this.pos, 3);
      this.nrm = cp(this.nrm, 3);
      this.uv = cp(this.uv, 2);
      this.col = cp(this.col, 3);
      if (this.hasWin) this.win = cp(this.win, 4);
      this.cap = n;
    }
    if (icap > this.icap) {
      const n = Math.max(icap, this.icap * 2);
      const b = new Uint32Array(n);
      if (this.idx) b.set(this.idx.subarray(0, this.inum));
      this.idx = b;
      this.icap = n;
    }
  }

  reset() {
    this.vn = 0;
    this.inum = 0;
  }

  get empty() {
    return this.inum === 0;
  }

  /** append(other) — copy another bucket's vertices / indices (aWin is not carried) */
  append(o) {
    if (!o.inum) return;
    this.grow(this.vn + o.vn, this.inum + o.inum);
    const vn = this.vn;
    this.pos.set(o.pos.subarray(0, o.vn * 3), vn * 3);
    this.nrm.set(o.nrm.subarray(0, o.vn * 3), vn * 3);
    this.uv.set(o.uv.subarray(0, o.vn * 2), vn * 2);
    this.col.set(o.col.subarray(0, o.vn * 3), vn * 3);
    if (this.hasWin) this.win.fill(0, vn * 4, (vn + o.vn) * 4);
    for (let i = 0; i < o.inum; i++) this.idx[this.inum + i] = o.idx[i] + vn;
    this.vn += o.vn;
    this.inum += o.inum;
  }

  /** toGeometry() → BufferGeometry (exact-size copies) or null when empty */
  toGeometry() {
    if (this.inum === 0) return null;
    if (this.hasWin) return this.toShellGeometry();
    const g = new THREE.BufferGeometry();
    const vn = this.vn;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, vn * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, vn * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, vn * 2), 2));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, vn * 3), 3));
    const idx = vn < 65536 ? new Uint16Array(this.inum) : new Uint32Array(this.inum);
    idx.set(this.idx.subarray(0, this.inum));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  /** compact shell layout (see SHELL_POS_SCALE); positions are in units of SHELL_POS_SCALE metres */
  toShellGeometry() {
    const g = new THREE.BufferGeometry();
    const vn = this.vn;
    const n3 = vn * 3;
    const pos = new Int16Array(n3);
    const nrm = new Int8Array(n3);
    const col = new Uint16Array(n3);
    const P = this.pos;
    const N = this.nrm;
    const C = this.col;
    const ps = 32767 / SHELL_POS_SCALE;
    const cs = 65535 / SHELL_COL_SCALE;
    for (let k = 0; k < n3; k++) {
      let v = Math.round(P[k] * ps);
      pos[k] = v > 32767 ? 32767 : v < -32767 ? -32767 : v;
      v = N[k];
      nrm[k] = v >= 1 ? 127 : v <= -1 ? -127 : Math.round(v * 127);
      v = C[k] * cs;
      col[k] = v >= 65535 ? 65535 : v > 0 ? Math.round(v) : 0;
    }
    const uv = new Float32Array(vn * 2);
    const code = new Int16Array(vn * 2);
    const W = this.win;
    for (let i = 0; i < vn; i++) {
      uv[i * 2] = W[i * 4];
      uv[i * 2 + 1] = W[i * 4 + 1];
      code[i * 2] = W[i * 4 + 2];
      code[i * 2 + 1] = W[i * 4 + 3];
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3, true));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    g.setAttribute('aWin', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aWinC', new THREE.BufferAttribute(code, 2));
    const idx = vn < 65536 ? new Uint16Array(this.inum) : new Uint32Array(this.inum);
    idx.set(this.idx.subarray(0, this.inum));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    // (normalized attributes: the bounds come out in units of SHELL_POS_SCALE, like the vertices)
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/**
 * glowGeometry(buckets, glows) → one BufferGeometry holding the buckets in order, with a float
 * aGlow attribute (glows[i] for bucket i's vertices). Shop glass, signs and neon share one draw
 * call this way; the first bucket keeps its vertex indices (breakable panes rely on that).
 */
export function glowGeometry(list, glows) {
  let n = 0;
  let ni = 0;
  for (const q of list) {
    n += q.vn;
    ni += q.inum;
  }
  if (!ni) return null;
  const join = (k, src) => {
    const out = new Float32Array(n * k);
    let o = 0;
    for (const q of list) {
      out.set(src(q).subarray(0, q.vn * k), o);
      o += q.vn * k;
    }
    return out;
  };
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(join(3, (q) => q.pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(join(3, (q) => q.nrm), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(join(2, (q) => q.uv), 2));
  g.setAttribute('color', new THREE.BufferAttribute(join(3, (q) => q.col), 3));
  const glow = new Float32Array(n);
  const idx = n < 65536 ? new Uint16Array(ni) : new Uint32Array(ni);
  let vo = 0;
  let io = 0;
  for (let k = 0; k < list.length; k++) {
    const q = list[k];
    glow.fill(glows[k], vo, vo + q.vn);
    for (let i = 0; i < q.inum; i++) idx[io + i] = q.idx[i] + vo;
    vo += q.vn;
    io += q.inum;
  }
  g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** temp colour (linear floats) */
export const tmpCol = [1, 1, 1];

export class Builder {
  constructor() {
    // frame: world = (ox + x*c + z*s, oy + y, oz - x*s + z*c)
    this.ox = 0;
    this.oy = 0;
    this.oz = 0;
    this.c = 1;
    this.s = 0;
    this.yaw = 0;
    this.baseYaw = 0;
    // shell attribute state (aWin.z code, aWin.w chunk key, u offset)
    this.wCode = 31;
    this.wChunk = -1;
    this.wU0 = 0;
    this.wBay = 3;
    this.wFloor = 3.4;
    this.wV0 = 0;
    /** metres per texture repeat for metric UVs */
    this.uvScale = 0.25;
  }

  /** setFrame(ox, oy, oz, yaw): local origin (chunk-local coordinates) + rotation */
  setFrame(ox, oy, oz, yaw) {
    this.ox = ox;
    this.oy = oy;
    this.oz = oz;
    this.yaw = yaw;
    this.baseYaw = yaw;
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
  }

  /** rotate the frame by k quarter turns about its origin (k = 0 restores the base yaw) */
  quarter(k) {
    this.yaw = this.baseYaw + (k * Math.PI) / 2;
    this.c = Math.cos(this.yaw);
    this.s = Math.sin(this.yaw);
  }

  /** local → frame-parent x / z */
  wx(x, z) {
    return this.ox + x * this.c + z * this.s;
  }

  wz(x, z) {
    return this.oz - x * this.s + z * this.c;
  }

  _v(b, x, y, z, nx, ny, nz, u, v, col) {
    const i = b.vn++;
    const c = this.c;
    const s = this.s;
    let k = i * 3;
    b.pos[k] = this.ox + x * c + z * s;
    b.pos[k + 1] = this.oy + y;
    b.pos[k + 2] = this.oz - x * s + z * c;
    b.nrm[k] = nx * c + nz * s;
    b.nrm[k + 1] = ny;
    b.nrm[k + 2] = -nx * s + nz * c;
    b.col[k] = col[0];
    b.col[k + 1] = col[1];
    b.col[k + 2] = col[2];
    k = i * 2;
    b.uv[k] = u;
    b.uv[k + 1] = v;
    if (b.hasWin) {
      k = i * 4;
      b.win[k] = u;
      b.win[k + 1] = v;
      b.win[k + 2] = this.wCode;
      b.win[k + 3] = this.wChunk;
    }
    return i;
  }

  /**
   * quad(b, 4 corners (CCW seen from the front), uvs u0 v0 .. u3 v3, col) — flat normal.
   */
  quad(b, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, u0, v0, u1, v1, u2, v2, u3, v3, col) {
    b.grow(b.vn + 4, b.inum + 6);
    // normal = (b - a) × (c - a)
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    let l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) {
      // degenerate first triangle: use the other diagonal
      const f2x = dx - ax, f2y = dy - ay, f2z = dz - az;
      nx = e2y * f2z - e2z * f2y;
      ny = e2z * f2x - e2x * f2z;
      nz = e2x * f2y - e2y * f2x;
      l = Math.hypot(nx, ny, nz) || 1;
    }
    nx /= l;
    ny /= l;
    nz /= l;
    const i = this._v(b, ax, ay, az, nx, ny, nz, u0, v0, col);
    this._v(b, bx, by, bz, nx, ny, nz, u1, v1, col);
    this._v(b, cx, cy, cz, nx, ny, nz, u2, v2, col);
    this._v(b, dx, dy, dz, nx, ny, nz, u3, v3, col);
    const I = b.idx;
    let k = b.inum;
    I[k++] = i;
    I[k++] = i + 1;
    I[k++] = i + 2;
    I[k++] = i;
    I[k++] = i + 2;
    I[k++] = i + 3;
    b.inum = k;
    return i;
  }

  /** tri(b, a, b, c (CCW), uvs, col) */
  tri(b, ax, ay, az, bx, by, bz, cx, cy, cz, u0, v0, u1, v1, u2, v2, col) {
    b.grow(b.vn + 3, b.inum + 3);
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const i = this._v(b, ax, ay, az, nx, ny, nz, u0, v0, col);
    this._v(b, bx, by, bz, nx, ny, nz, u1, v1, col);
    this._v(b, cx, cy, cz, nx, ny, nz, u2, v2, col);
    const I = b.idx;
    I[b.inum++] = i;
    I[b.inum++] = i + 1;
    I[b.inum++] = i + 2;
    return i;
  }

  /**
   * box(b, x0, y0, z0, x1, y1, z1, col, faces=63, sc?) — metric UVs (sc = repeats per metre).
   * faces bit mask: 1 front(+z) 2 back(-z) 4 right(+x) 8 left(-x) 16 top 32 bottom.
   */
  box(b, x0, y0, z0, x1, y1, z1, col, faces, sc) {
    const f = faces === undefined ? 63 : faces;
    const k = sc === undefined ? this.uvScale : sc;
    const w = (x1 - x0) * k, h0 = y0 * k, h1 = y1 * k, d = (z1 - z0) * k;
    const ux0 = x0 * k, uz0 = z0 * k;
    if (f & 1) this.quad(b, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, ux0, h0, ux0 + w, h0, ux0 + w, h1, ux0, h1, col);
    if (f & 2) this.quad(b, x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, -ux0 - w, h0, -ux0, h0, -ux0, h1, -ux0 - w, h1, col);
    if (f & 4) this.quad(b, x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, -uz0 - d, h0, -uz0, h0, -uz0, h1, -uz0 - d, h1, col);
    if (f & 8) this.quad(b, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, uz0, h0, uz0 + d, h0, uz0 + d, h1, uz0, h1, col);
    if (f & 16) this.quad(b, x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, ux0, -uz0 - d, ux0 + w, -uz0 - d, ux0 + w, -uz0, ux0, -uz0, col);
    if (f & 32) this.quad(b, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, ux0, uz0, ux0 + w, uz0, ux0 + w, uz0 + d, ux0, uz0 + d, col);
  }

  /**
   * walls(b, x0, z0, x1, z1, y0, y1, tileW, tileH, vBase, uOff, col, faces=15) — facade walls
   * with UVs aligned to a facade tile (u = metres / tileW running around the building,
   * v = (y - vBase) / tileH). faces: 1 front 2 back 4 right 8 left.
   */
  walls(b, x0, z0, x1, z1, y0, y1, tileW, tileH, vBase, uOff, col, faces) {
    const f = faces === undefined ? 15 : faces;
    const iw = 1 / tileW, ih = 1 / tileH;
    const v0 = (y0 - vBase) * ih, v1 = (y1 - vBase) * ih;
    const w = x1 - x0, d = z1 - z0;
    let u = uOff * iw;
    // order around the building: front, right, back, left (continuous u wraps the corners)
    if (f & 1) this.quad(b, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, u, v0, u + w * iw, v0, u + w * iw, v1, u, v1, col);
    u += w * iw;
    if (f & 4) this.quad(b, x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, u, v0, u + d * iw, v0, u + d * iw, v1, u, v1, col);
    u += d * iw;
    if (f & 2) this.quad(b, x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, u, v0, u + w * iw, v0, u + w * iw, v1, u, v1, col);
    u += w * iw;
    if (f & 8) this.quad(b, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, u, v0, u + d * iw, v0, u + d * iw, v1, u, v1, col);
  }

  /** wall quad on the plane facing +z at z, from x0..x1, y0..y1, explicit uv rect */
  panelZ(b, x0, x1, y0, y1, z, u0, v0, u1, v1, col, back) {
    if (back) return this.quad(b, x1, y0, z, x0, y0, z, x0, y1, z, x1, y1, z, u0, v0, u1, v0, u1, v1, u0, v1, col);
    return this.quad(b, x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, u0, v0, u1, v0, u1, v1, u0, v1, col);
  }

  /** wall quad facing +x (or -x when back) at x, spanning z0..z1 */
  panelX(b, z0, z1, y0, y1, x, u0, v0, u1, v1, col, back) {
    if (back) return this.quad(b, x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0, u0, v0, u1, v0, u1, v1, u0, v1, col);
    return this.quad(b, x, y0, z1, x, y0, z0, x, y1, z0, x, y1, z1, u0, v0, u1, v0, u1, v1, u0, v1, col);
  }

  /** horizontal quad facing up at y */
  floorQuad(b, x0, z0, x1, z1, y, col, sc) {
    const k = sc === undefined ? this.uvScale : sc;
    this.quad(b, x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0, x0 * k, -z1 * k, x1 * k, -z1 * k, x1 * k, -z0 * k, x0 * k, -z0 * k, col);
  }

  /**
   * gable(b, x0, z0, x1, z1, y, h, ridgeX, over, col, endB?, endCol?) — pitched roof with the
   * ridge along x (ridgeX) or z. Roof planes into `b` (metric uv), gable triangles into `endB`.
   */
  gable(b, x0, z0, x1, z1, y, h, ridgeX, over, col, endB, endCol) {
    const k = this.uvScale;
    if (ridgeX) {
      const zm = (z0 + z1) * 0.5, half = (z1 - z0) * 0.5;
      const drop = over * (h / Math.max(0.1, half));
      const ye = y - drop, xa = x0 - over, xb = x1 + over, yr = y + h;
      const sl = Math.hypot(half + over, h + drop) * k;
      // front slope (+z)
      this.quad(b, xa, ye, z1 + over, xb, ye, z1 + over, xb, yr, zm, xa, yr, zm, xa * k, 0, xb * k, 0, xb * k, sl, xa * k, sl, col);
      // back slope (-z)
      this.quad(b, xb, ye, z0 - over, xa, ye, z0 - over, xa, yr, zm, xb, yr, zm, xb * k, 0, xa * k, 0, xa * k, sl, xb * k, sl, col);
      if (endB) {
        this.tri(endB, x1, y, z1, x1, y, z0, x1, yr, zm, z1 * k, y * k, z0 * k, y * k, zm * k, yr * k, endCol || col);
        this.tri(endB, x0, y, z0, x0, y, z1, x0, yr, zm, z0 * k, y * k, z1 * k, y * k, zm * k, yr * k, endCol || col);
      }
      // underside of the eaves (soffit) — keeps the roof from looking paper-thin
      this.quad(b, xa, ye - 0.08, z1 + over, xa, ye - 0.08, zm, xb, ye - 0.08, zm, xb, ye - 0.08, z1 + over, 0, 0, 0, 1, 1, 1, 1, 0, col);
      this.quad(b, xb, ye - 0.08, z0 - over, xb, ye - 0.08, zm, xa, ye - 0.08, zm, xa, ye - 0.08, z0 - over, 0, 0, 0, 1, 1, 1, 1, 0, col);
    } else {
      const xm = (x0 + x1) * 0.5, half = (x1 - x0) * 0.5;
      const drop = over * (h / Math.max(0.1, half));
      const ye = y - drop, za = z0 - over, zb = z1 + over, yr = y + h;
      const sl = Math.hypot(half + over, h + drop) * k;
      this.quad(b, x1 + over, ye, zb, x1 + over, ye, za, xm, yr, za, xm, yr, zb, zb * k, 0, za * k, 0, za * k, sl, zb * k, sl, col);
      this.quad(b, x0 - over, ye, za, x0 - over, ye, zb, xm, yr, zb, xm, yr, za, za * k, 0, zb * k, 0, zb * k, sl, za * k, sl, col);
      if (endB) {
        this.tri(endB, x0, y, z1, x1, y, z1, xm, yr, z1, x0 * k, y * k, x1 * k, y * k, xm * k, yr * k, endCol || col);
        this.tri(endB, x1, y, z0, x0, y, z0, xm, yr, z0, x1 * k, y * k, x0 * k, y * k, xm * k, yr * k, endCol || col);
      }
      this.quad(b, x1 + over, ye - 0.08, za, x1 + over, ye - 0.08, zb, xm, ye - 0.08, zb, xm, ye - 0.08, za, 0, 0, 0, 1, 1, 1, 1, 0, col);
      this.quad(b, x0 - over, ye - 0.08, zb, x0 - over, ye - 0.08, za, xm, ye - 0.08, za, xm, ye - 0.08, zb, 0, 0, 0, 1, 1, 1, 1, 0, col);
    }
  }

  /** hip(b, x0, z0, x1, z1, y, h, over, col) — hipped roof (pyramid when square) */
  hip(b, x0, z0, x1, z1, y, h, over, col) {
    const k = this.uvScale;
    const W = x1 - x0, D = z1 - z0;
    const half = Math.min(W, D) * 0.5;
    const drop = over * (h / Math.max(0.1, half));
    const ye = y - drop, yr = y + h;
    const xa = x0 - over, xb = x1 + over, za = z0 - over, zb = z1 + over;
    const xm = (x0 + x1) * 0.5, zm = (z0 + z1) * 0.5;
    let rx0, rx1, rz0, rz1;
    if (W >= D) {
      rx0 = x0 + half;
      rx1 = x1 - half;
      rz0 = rz1 = zm;
    } else {
      rz0 = z0 + half;
      rz1 = z1 - half;
      rx0 = rx1 = xm;
    }
    const sl = Math.hypot(half + over, h + drop) * k;
    // front (+z) and back (-z) planes
    this.quad(b, xa, ye, zb, xb, ye, zb, rx1, yr, rz1, rx0, yr, rz1, xa * k, 0, xb * k, 0, rx1 * k, sl, rx0 * k, sl, col);
    this.quad(b, xb, ye, za, xa, ye, za, rx0, yr, rz0, rx1, yr, rz0, xb * k, 0, xa * k, 0, rx0 * k, sl, rx1 * k, sl, col);
    // right (+x) and left (-x)
    this.quad(b, xb, ye, zb, xb, ye, za, rx1, yr, rz0, rx1, yr, rz1, zb * k, 0, za * k, 0, rz0 * k, sl, rz1 * k, sl, col);
    this.quad(b, xa, ye, za, xa, ye, zb, rx0, yr, rz1, rx0, yr, rz0, za * k, 0, zb * k, 0, rz1 * k, sl, rz0 * k, sl, col);
    // soffit
    this.quad(b, xa, ye - 0.08, za, xb, ye - 0.08, za, xb, ye - 0.08, zb, xa, ye - 0.08, zb, 0, 0, 1, 0, 1, 1, 0, 1, col);
  }

  /**
   * cyl(b, x, z, r, y0, y1, seg, col, caps=1|2, sc?) — vertical cylinder, smooth sides.
   * caps bit: 1 top, 2 bottom.
   */
  cyl(b, x, z, r, y0, y1, seg, col, caps, sc) {
    const n = Math.max(3, seg | 0);
    const k = sc === undefined ? this.uvScale : sc;
    b.grow(b.vn + (n + 1) * 2 + (n + 2) * 2, b.inum + n * 12);
    const base = b.vn;
    const circ = 2 * Math.PI * r * k;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      this._v(b, x + ca * r, y0, z + sa * r, ca, 0, sa, (i / n) * circ, y0 * k, col);
      this._v(b, x + ca * r, y1, z + sa * r, ca, 0, sa, (i / n) * circ, y1 * k, col);
    }
    const I = b.idx;
    for (let i = 0; i < n; i++) {
      const a = base + i * 2;
      // outward-facing: (a, a+1, a+2) must be CCW from outside
      I[b.inum++] = a;
      I[b.inum++] = a + 1;
      I[b.inum++] = a + 2;
      I[b.inum++] = a + 2;
      I[b.inum++] = a + 1;
      I[b.inum++] = a + 3;
    }
    const cp = caps === undefined ? 1 : caps;
    if (cp & 1) {
      const c0 = this._v(b, x, y1, z, 0, 1, 0, 0.5, 0.5, col);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        this._v(b, x + Math.cos(a) * r, y1, z + Math.sin(a) * r, 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5, col);
      }
      for (let i = 0; i < n; i++) {
        I[b.inum++] = c0;
        I[b.inum++] = c0 + 2 + i;
        I[b.inum++] = c0 + 1 + i;
      }
    }
    if (cp & 2) {
      const c0 = this._v(b, x, y0, z, 0, -1, 0, 0.5, 0.5, col);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        this._v(b, x + Math.cos(a) * r, y0, z + Math.sin(a) * r, 0, -1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5, col);
      }
      for (let i = 0; i < n; i++) {
        I[b.inum++] = c0;
        I[b.inum++] = c0 + 1 + i;
        I[b.inum++] = c0 + 2 + i;
      }
    }
  }

  /**
   * hcyl(b, x0, x1, y, z, r, seg, col, half?) — horizontal cylinder along x (pipes, tanks,
   * greenhouse vaults when half = true: upper half only, open ends).
   */
  hcyl(b, x0, x1, y, z, r, seg, col, half) {
    const n = Math.max(3, seg | 0);
    const a0 = half ? 0 : 0;
    const a1 = half ? Math.PI : Math.PI * 2;
    b.grow(b.vn + (n + 1) * 2, b.inum + n * 6);
    const base = b.vn;
    const k = this.uvScale;
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      const ny = Math.sin(a), nz = Math.cos(a);
      this._v(b, x0, y + ny * r, z + nz * r, 0, ny, nz, x0 * k, (i / n) * r * k * 3, col);
      this._v(b, x1, y + ny * r, z + nz * r, 0, ny, nz, x1 * k, (i / n) * r * k * 3, col);
    }
    const I = b.idx;
    for (let i = 0; i < n; i++) {
      const a = base + i * 2;
      I[b.inum++] = a;
      I[b.inum++] = a + 1;
      I[b.inum++] = a + 3;
      I[b.inum++] = a;
      I[b.inum++] = a + 3;
      I[b.inum++] = a + 2;
    }
  }

  /**
   * sign(b, x0, x1, y0, y1, z, uv {u0,v0,u1,v1}, col, axis='z', back=false) — atlas quad on a
   * plane facing +z (axis 'z') or +x (axis 'x'); back flips it to face -z / -x.
   */
  sign(b, x0, x1, y0, y1, z, uv, col, axis, back) {
    if (axis === 'x') {
      // x0..x1 are z coordinates here; plane at x = z
      if (back) return this.quad(b, z, y0, x0, z, y0, x1, z, y1, x1, z, y1, x0, uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1, col);
      return this.quad(b, z, y0, x1, z, y0, x0, z, y1, x0, z, y1, x1, uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1, col);
    }
    if (back) return this.quad(b, x1, y0, z, x0, y0, z, x0, y1, z, x1, y1, z, uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1, col);
    return this.quad(b, x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1, col);
  }
}
