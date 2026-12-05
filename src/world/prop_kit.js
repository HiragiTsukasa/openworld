// MUGEN CITY — props: procedural geometry kit (pure helper, no system).
//
// A `Kit` collects primitives into per-slot vertex lists and `finish()`es them into a Template:
//   { slots: [ {p: Float32Array xyz, n: Float32Array xyz, u: Float32Array uv, c: Uint8Array rgb,
//               m: Uint8Array (roughness, metalness, glow code), i: Uint16Array|Uint32Array} | null ],
//     verts, tris, r (bounding radius), h (height), glow: [{x,y,z}] lamp anchors }
// Slots: PAINT (vertex coloured PBR, per-vertex roughness / metalness / emissive code), SIGN
// (atlas textured), GLASS (transparent), CLOTH (atlas textured, wind), GLOW (additive halos).
// Model frame: origin at the ground centre, +Z forward (ARCHITECTURE §1), metres.
//
// Glow code (vertex `m.z` = round(code * 50)): 0 none · (0,1] lamp, lit at night only ·
// [2,3] constant (signals) · [4,5] screen (≈30 % by day) — see prop_render.js.

import * as THREE from 'three';

export const SLOT = { PAINT: 0, SIGN: 1, GLASS: 2, CLOTH: 3, GLOW: 4 };
export const SLOT_COUNT = 5;

const _c = new THREE.Color();
const TAU = Math.PI * 2;

class Part {
  constructor() {
    this.p = [];
    this.n = [];
    this.u = [];
    this.c = [];
    this.m = [];
    this.i = [];
  }
  get count() {
    return this.p.length / 3;
  }
}

export class Kit {
  constructor() {
    this.parts = [];
    for (let s = 0; s < SLOT_COUNT; s++) this.parts.push(new Part());
    this.slot = SLOT.PAINT;
    this.col = [255, 255, 255];
    this.mat = [128, 40, 0];
    // current frame: origin + yaw (applied to every primitive)
    this.ox = 0;
    this.oy = 0;
    this.oz = 0;
    this.cy = 1;
    this.sy = 0;
    this.glow = [];
    this.uvScale = 1;
  }

  /** colour (sRGB hex) for the next primitives */
  c(hex) {
    _c.setHex(hex);
    this.col[0] = Math.round(Math.min(1, _c.r) * 255);
    this.col[1] = Math.round(Math.min(1, _c.g) * 255);
    this.col[2] = Math.round(Math.min(1, _c.b) * 255);
    return this;
  }
  /** material: roughness 0..1, metalness 0..1, glow code (see header) */
  m(rough, metal = 0, glow = 0) {
    this.mat[0] = Math.round(rough * 255);
    this.mat[1] = Math.round(metal * 255);
    this.mat[2] = Math.round(Math.min(5.1, glow) * 50);
    return this;
  }
  s(slot) {
    this.slot = slot;
    return this;
  }
  /** set the local frame (translation + yaw) for the following primitives */
  at(x = 0, y = 0, z = 0, yaw = 0) {
    this.ox = x;
    this.oy = y;
    this.oz = z;
    this.cy = Math.cos(yaw);
    this.sy = Math.sin(yaw);
    return this;
  }
  /** begin / end a named vertex range (current slot) — e.g. signal lenses switched at runtime */
  begin(name) {
    if (!this.marks) this.marks = {};
    this.marks[name] = { slot: this.slot, start: this._part().count, count: 0 };
    return this;
  }
  end(name) {
    const m = this.marks && this.marks[name];
    if (m) m.count = this.parts[m.slot].count - m.start;
    return this;
  }
  /** lamp anchor: far-lamp point + ground light pool of radius r, colour col (sRGB hex) */
  lamp(x, y, z, r = 3, col = 0xffe2b0) {
    const X = this.ox + x * this.cy + z * this.sy;
    const Z = this.oz - x * this.sy + z * this.cy;
    _c.setHex(col);
    this.glow.push({ x: X, y: this.oy + y, z: Z, r, c: [Math.round(Math.min(1, _c.r) * 255), Math.round(Math.min(1, _c.g) * 255), Math.round(Math.min(1, _c.b) * 255)] });
    return this;
  }

  // ---- low level -----------------------------------------------------------------------------
  _v(P, x, y, z, nx, ny, nz, u, v) {
    const c = this.cy;
    const s = this.sy;
    P.p.push(this.ox + x * c + z * s, this.oy + y, this.oz - x * s + z * c);
    P.n.push(nx * c + nz * s, ny, -nx * s + nz * c);
    P.u.push(u, v);
    P.c.push(this.col[0], this.col[1], this.col[2]);
    P.m.push(this.mat[0], this.mat[1], this.mat[2]);
    return P.p.length / 3 - 1;
  }
  _part() {
    return this.parts[this.slot];
  }

  /** quad from 4 corners (counter-clockwise seen from the front), flat normal, uv rect */
  quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
    const P = this._part();
    // normal = (b - a) x (d - a)
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = dx - ax, e2y = dy - ay, e2z = dz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const i0 = this._v(P, ax, ay, az, nx, ny, nz, u0, v0);
    this._v(P, bx, by, bz, nx, ny, nz, u1, v0);
    this._v(P, cx, cy, cz, nx, ny, nz, u1, v1);
    this._v(P, dx, dy, dz, nx, ny, nz, u0, v1);
    P.i.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    return this;
  }

  /** textured / plain panel in the XY plane facing +Z (or -Z with back=true), centre (x, y, z) */
  panel(x, y, z, w, h, uv, back = false) {
    const hw = w / 2;
    const hh = h / 2;
    const u0 = uv ? uv[0] : 0, v0 = uv ? uv[1] : 0, u1 = uv ? uv[2] : w, v1 = uv ? uv[3] : h;
    if (!back) this.quad(x - hw, y - hh, z, x + hw, y - hh, z, x + hw, y + hh, z, x - hw, y + hh, z, u0, v0, u1, v1);
    else this.quad(x + hw, y - hh, z, x - hw, y - hh, z, x - hw, y + hh, z, x + hw, y + hh, z, u0, v0, u1, v1);
    return this;
  }
  /** panel facing +X (side), centre (x, y, z), width along Z */
  panelX(x, y, z, w, h, uv, back = false) {
    const hw = w / 2;
    const hh = h / 2;
    const u0 = uv ? uv[0] : 0, v0 = uv ? uv[1] : 0, u1 = uv ? uv[2] : w, v1 = uv ? uv[3] : h;
    if (!back) this.quad(x, y - hh, z + hw, x, y - hh, z - hw, x, y + hh, z - hw, x, y + hh, z + hw, u0, v0, u1, v1);
    else this.quad(x, y - hh, z - hw, x, y - hh, z + hw, x, y + hh, z + hw, x, y + hh, z - hw, u0, v0, u1, v1);
    return this;
  }
  /** horizontal quad (facing up, or down with down=true) */
  flat(x, y, z, w, d, uv, down = false) {
    const hw = w / 2;
    const hd = d / 2;
    const u0 = uv ? uv[0] : 0, v0 = uv ? uv[1] : 0, u1 = uv ? uv[2] : w, v1 = uv ? uv[3] : d;
    if (!down) this.quad(x - hw, y, z + hd, x + hw, y, z + hd, x + hw, y, z - hd, x - hw, y, z - hd, u0, v0, u1, v1);
    else this.quad(x - hw, y, z - hd, x + hw, y, z - hd, x + hw, y, z + hd, x - hw, y, z + hd, u0, v0, u1, v1);
    return this;
  }

  /**
   * box centred at (x, y, z) with size (w, h, d); `faces` bit mask: 1 +x, 2 -x, 4 +y, 8 -y,
   * 16 +z, 32 -z (default all but bottom).
   */
  box(x, y, z, w, h, d, faces = 55) {
    const x0 = x - w / 2, x1 = x + w / 2, y0 = y - h / 2, y1 = y + h / 2, z0 = z - d / 2, z1 = z + d / 2;
    const k = this.uvScale;
    if (faces & 16) this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, x0 * k, y0 * k, x1 * k, y1 * k);
    if (faces & 32) this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, -x1 * k, y0 * k, -x0 * k, y1 * k);
    if (faces & 1) this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, -z1 * k, y0 * k, -z0 * k, y1 * k);
    if (faces & 2) this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, z0 * k, y0 * k, z1 * k, y1 * k);
    if (faces & 4) this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, x0 * k, -z1 * k, x1 * k, -z0 * k);
    if (faces & 8) this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, x0 * k, z0 * k, x1 * k, z1 * k);
    return this;
  }
  /** box from min / max corners */
  boxMM(x0, y0, z0, x1, y1, z1, faces = 55) {
    return this.box((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, faces);
  }

  /**
   * rounded box: vertical edges rounded with radius r (seg segments per corner), flat top and
   * bottom caps; centre x, z, from y0 to y1.
   */
  rbox(x, y0, z, w, h, d, r, seg = 2, top = true, bottom = false) {
    const P = this._part();
    const hw = w / 2 - r;
    const hd = d / 2 - r;
    const ring = [];
    const corners = [
      [hw, hd, 0],
      [-hw, hd, Math.PI / 2],
      [-hw, -hd, Math.PI],
      [hw, -hd, Math.PI * 1.5],
    ];
    for (const [cx, cz, a0] of corners) {
      for (let k = 0; k <= seg; k++) {
        const a = a0 + (k / seg) * (Math.PI / 2);
        ring.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r, Math.cos(a), Math.sin(a)]);
      }
    }
    const n = ring.length;
    const y1 = y0 + h;
    let per = 0;
    const base = P.count;
    for (let k = 0; k <= n; k++) {
      const q = ring[k % n];
      if (k > 0) {
        const pq = ring[k - 1];
        per += Math.hypot(q[0] - pq[0], q[1] - pq[1]);
      }
      this._v(P, x + q[0], y0, z + q[1], q[2], 0, q[3], per * this.uvScale, y0 * this.uvScale);
      this._v(P, x + q[0], y1, z + q[1], q[2], 0, q[3], per * this.uvScale, y1 * this.uvScale);
    }
    for (let k = 0; k < n; k++) {
      const a = base + k * 2;
      // ring runs counter-clockwise seen from above (+y): outward faces need (a, a+2, a+3)
      P.i.push(a, a + 3, a + 2, a, a + 1, a + 3);
    }
    if (top) this._cap(P, ring, x, y1, z, 1);
    if (bottom) this._cap(P, ring, x, y0, z, -1);
    return this;
  }
  _cap(P, ring, x, y, z, dir) {
    const c = this._v(P, x, y, z, 0, dir, 0, 0, 0);
    const n = ring.length;
    for (let k = 0; k < n; k++) this._v(P, x + ring[k][0], y, z + ring[k][1], 0, dir, 0, ring[k][0] * this.uvScale, ring[k][1] * this.uvScale);
    for (let k = 0; k < n; k++) {
      const a = c + 1 + k;
      const b = c + 1 + ((k + 1) % n);
      if (dir > 0) P.i.push(c, b, a);
      else P.i.push(c, a, b);
    }
  }

  /** vertical cylinder / cone from y0 (radius r0) to y0 + h (radius r1), smooth sides */
  cyl(x, y0, z, r0, r1, h, seg = 10, top = true, bottom = false) {
    const P = this._part();
    const base = P.count;
    const slope = (r0 - r1) / (h || 1);
    const nl = Math.hypot(1, slope);
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = ca / nl;
      const ny = slope / nl;
      const nz = sa / nl;
      const u = (k / seg) * TAU * Math.max(r0, r1) * this.uvScale;
      this._v(P, x + ca * r0, y0, z + sa * r0, nx, ny, nz, u, y0 * this.uvScale);
      this._v(P, x + ca * r1, y0 + h, z + sa * r1, nx, ny, nz, u, (y0 + h) * this.uvScale);
    }
    for (let k = 0; k < seg; k++) {
      const a = base + k * 2;
      P.i.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    if (top && r1 > 0.001) this._disc(P, x, y0 + h, z, r1, seg, 1);
    if (bottom && r0 > 0.001) this._disc(P, x, y0, z, r0, seg, -1);
    return this;
  }
  _disc(P, x, y, z, r, seg, dir) {
    const c = this._v(P, x, y, z, 0, dir, 0, 0, 0);
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * TAU;
      this._v(P, x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0, dir, 0, Math.cos(a) * r, Math.sin(a) * r);
    }
    for (let k = 0; k < seg; k++) {
      const a = c + 1 + k;
      const b = c + 1 + ((k + 1) % seg);
      if (dir > 0) P.i.push(c, b, a);
      else P.i.push(c, a, b);
    }
  }

  /** cylinder between two points (local frame) with radius r */
  tube(x0, y0, z0, x1, y1, z1, r, seg = 6, caps = false) {
    const P = this._part();
    let dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;
    // perpendicular basis
    let ax = 0, ay = 1, az = 0;
    if (Math.abs(dy) > 0.9) {
      ax = 1;
      ay = 0;
    }
    let bx = dy * az - dz * ay, by = dz * ax - dx * az, bz = dx * ay - dy * ax;
    const bl = Math.hypot(bx, by, bz) || 1;
    bx /= bl;
    by /= bl;
    bz /= bl;
    const cx = dy * bz - dz * by, cy = dz * bx - dx * bz, cz = dx * by - dy * bx;
    const base = P.count;
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = bx * ca + cx * sa, ny = by * ca + cy * sa, nz = bz * ca + cz * sa;
      const u = (k / seg) * TAU * r;
      this._v(P, x0 + nx * r, y0 + ny * r, z0 + nz * r, nx, ny, nz, u, 0);
      this._v(P, x1 + nx * r, y1 + ny * r, z1 + nz * r, nx, ny, nz, u, len);
    }
    for (let k = 0; k < seg; k++) {
      const a = base + k * 2;
      P.i.push(a, a + 2, a + 3, a, a + 3, a + 1);
    }
    if (caps) {
      const c0 = this._v(P, x1, y1, z1, dx, dy, dz, 0, 0);
      for (let k = 0; k < seg; k++) {
        const a = (k / seg) * TAU;
        const ca = Math.cos(a), sa = Math.sin(a);
        this._v(P, x1 + (bx * ca + cx * sa) * r, y1 + (by * ca + cy * sa) * r, z1 + (bz * ca + cz * sa) * r, dx, dy, dz, 0, 0);
      }
      for (let k = 0; k < seg; k++) P.i.push(c0, c0 + 1 + k, c0 + 1 + ((k + 1) % seg));
    }
    return this;
  }
  /** polyline tube through points [[x,y,z],...] */
  path(pts, r, seg = 6) {
    for (let i = 0; i < pts.length - 1; i++) this.tube(pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2], r, seg);
    return this;
  }

  /** sphere (optionally squashed with sy) */
  sphere(x, y, z, r, wseg = 10, hseg = 6, sy = 1, phiMax = Math.PI) {
    const P = this._part();
    const base = P.count;
    for (let j = 0; j <= hseg; j++) {
      const t = (j / hseg) * phiMax;
      const st = Math.sin(t), ct = Math.cos(t);
      for (let k = 0; k <= wseg; k++) {
        const a = (k / wseg) * TAU;
        const nx = st * Math.cos(a), ny = ct, nz = st * Math.sin(a);
        this._v(P, x + nx * r, y + ny * r * sy, z + nz * r, nx, ny / Math.max(0.2, sy), nz, (k / wseg) * TAU * r, t * r);
      }
    }
    const row = wseg + 1;
    for (let j = 0; j < hseg; j++) {
      for (let k = 0; k < wseg; k++) {
        const a = base + j * row + k;
        P.i.push(a, a + 1, a + row + 1, a, a + row + 1, a + row);
      }
    }
    return this;
  }

  /** lathe around the vertical axis at (x, z): profile [[r, y], ...] bottom → top */
  lathe(x, z, prof, seg = 12, y0 = 0) {
    const P = this._part();
    const base = P.count;
    const m = prof.length;
    for (let j = 0; j < m; j++) {
      // profile normal from neighbours
      const a = prof[Math.max(0, j - 1)];
      const b = prof[Math.min(m - 1, j + 1)];
      let tr = b[0] - a[0];
      let ty = b[1] - a[1];
      const tl = Math.hypot(tr, ty) || 1;
      tr /= tl;
      ty /= tl;
      const nr = ty;
      const ny = -tr;
      for (let k = 0; k <= seg; k++) {
        const ang = (k / seg) * TAU;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        this._v(P, x + ca * prof[j][0], y0 + prof[j][1], z + sa * prof[j][0], ca * nr, ny, sa * nr, (k / seg) * TAU * 0.3, prof[j][1]);
      }
    }
    const row = seg + 1;
    for (let j = 0; j < m - 1; j++) {
      for (let k = 0; k < seg; k++) {
        const a = base + j * row + k;
        P.i.push(a, a + row + 1, a + 1, a, a + row, a + row + 1);
      }
    }
    return this;
  }

  /** flat polygon (convex, xz points) at height y facing up */
  poly(pts, y, down = false) {
    const P = this._part();
    const base = P.count;
    const ny = down ? -1 : 1;
    for (const q of pts) this._v(P, q[0], y, q[1], 0, ny, 0, q[0], q[1]);
    for (let k = 1; k < pts.length - 1; k++) {
      if (down) P.i.push(base, base + k, base + k + 1);
      else P.i.push(base, base + k + 1, base + k);
    }
    return this;
  }
  /** flat polygon in the XY plane facing +Z (pts: [x, y]) with UV mapping into rect uv */
  polyZ(pts, z, uv, bounds, back = false) {
    const P = this._part();
    const base = P.count;
    const [bx0, by0, bx1, by1] = bounds;
    for (const q of pts) {
      const u = uv ? uv[0] + ((q[0] - bx0) / (bx1 - bx0)) * (uv[2] - uv[0]) : q[0];
      const v = uv ? uv[1] + ((q[1] - by0) / (by1 - by0)) * (uv[3] - uv[1]) : q[1];
      this._v(P, back ? -q[0] : q[0], q[1], z, 0, 0, back ? -1 : 1, u, v);
    }
    for (let k = 1; k < pts.length - 1; k++) P.i.push(base, base + k, base + k + 1);
    return this;
  }

  /** two crossed ribbons along a polyline (wires, ropes) */
  wire(pts, w) {
    const P = this._part();
    for (let pass = 0; pass < 2; pass++) {
      const base = P.count;
      for (let i = 0; i < pts.length; i++) {
        const q = pts[i];
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;
        // side vector: horizontal perpendicular (pass 0) or vertical-ish (pass 1)
        let sx, sy, sz;
        if (pass === 0) {
          sx = -tz;
          sy = 0;
          sz = tx;
        } else {
          sx = -ty * tx;
          sy = tx * tx + tz * tz;
          sz = -ty * tz;
        }
        const sl = Math.hypot(sx, sy, sz) || 1;
        sx = (sx / sl) * w * 0.5;
        sy = (sy / sl) * w * 0.5;
        sz = (sz / sl) * w * 0.5;
        const nx = pass === 0 ? 0 : -sx, ny = pass === 0 ? 1 : 0.2, nz = pass === 0 ? 0 : -sz;
        this._v(P, q[0] - sx, q[1] - sy, q[2] - sz, nx, ny, nz, 0, i);
        this._v(P, q[0] + sx, q[1] + sy, q[2] + sz, nx, ny, nz, 1, i);
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = base + i * 2;
        P.i.push(a, a + 1, a + 3, a, a + 3, a + 2, a, a + 3, a + 1, a, a + 2, a + 3);
      }
    }
    return this;
  }

  /** append another finished template (or kit) slot data at the current frame */
  merge(tpl, x = 0, y = 0, z = 0, yaw = 0) {
    const ox = this.ox, oy = this.oy, oz = this.oz, cy = this.cy, sy = this.sy;
    for (let s = 0; s < SLOT_COUNT; s++) {
      const src = tpl.slots[s];
      if (!src) continue;
      const P = this.parts[s];
      const base = P.count;
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      const nv = src.p.length / 3;
      for (let v = 0; v < nv; v++) {
        const px = src.p[v * 3] * c + src.p[v * 3 + 2] * sn + x;
        const py = src.p[v * 3 + 1] + y;
        const pz = -src.p[v * 3] * sn + src.p[v * 3 + 2] * c + z;
        const nx = src.n[v * 3] * c + src.n[v * 3 + 2] * sn;
        const nz = -src.n[v * 3] * sn + src.n[v * 3 + 2] * c;
        P.p.push(ox + px * cy + pz * sy, oy + py, oz - px * sy + pz * cy);
        P.n.push(nx * cy + nz * sy, src.n[v * 3 + 1], -nx * sy + nz * cy);
        P.u.push(src.u[v * 2], src.u[v * 2 + 1]);
        P.c.push(src.c[v * 3], src.c[v * 3 + 1], src.c[v * 3 + 2]);
        P.m.push(src.m[v * 3], src.m[v * 3 + 1], src.m[v * 3 + 2]);
      }
      for (let k = 0; k < src.i.length; k++) P.i.push(src.i[k] + base);
    }
    return this;
  }

  /** finish → Template */
  finish() {
    const slots = [];
    let verts = 0;
    let tris = 0;
    let r = 0.2;
    let h = 0.1;
    for (let s = 0; s < SLOT_COUNT; s++) {
      const P = this.parts[s];
      if (P.p.length === 0) {
        slots.push(null);
        continue;
      }
      const nv = P.p.length / 3;
      for (let v = 0; v < nv && s !== SLOT.GLOW; v++) {
        const x = P.p[v * 3], y = P.p[v * 3 + 1], z = P.p[v * 3 + 2];
        const d = Math.hypot(x, z);
        if (d > r) r = d;
        if (y > h) h = y;
      }
      slots.push({
        p: new Float32Array(P.p),
        n: new Float32Array(P.n),
        u: new Float32Array(P.u),
        c: new Uint8Array(P.c),
        m: new Uint8Array(P.m),
        i: nv > 65535 ? new Uint32Array(P.i) : new Uint16Array(P.i),
      });
      verts += nv;
      tris += P.i.length / 3;
    }
    return { slots, verts, tris, r, h, glow: this.glow, marks: this.marks || null };
  }
}

/** templateGeometry(slotData) → THREE.BufferGeometry (position, normal, uv, color, aMat, index) */
export function templateGeometry(sd) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(sd.p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(sd.n, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(sd.u, 2));
  g.setAttribute('color', new THREE.BufferAttribute(sd.c, 3, true));
  g.setAttribute('aMat', new THREE.BufferAttribute(sd.m, 3, true));
  g.setIndex(new THREE.BufferAttribute(sd.i, 1));
  return g;
}
