// MUGEN CITY — transit helper: a tiny geometry builder (boxes, sweeps, lathes, quads with vertex
// colours) used for the monorail, the ferry and the airliner. Everything is built once and
// merged into a few BufferGeometries per object (one draw call per material).

import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();

export class GeoBuilder {
  constructor() {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.c = [];
    this.i = [];
    this.color = [1, 1, 1];
  }

  get count() {
    return this.p.length / 3;
  }

  setColor(hex) {
    const c = new THREE.Color(hex);
    this.color = [c.r, c.g, c.b];
    return this;
  }

  vert(x, y, z, nx, ny, nz, u, v) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.uv.push(u || 0, v || 0);
    this.c.push(this.color[0], this.color[1], this.color[2]);
    return this.p.length / 3 - 1;
  }

  tri(a, b, c) {
    this.i.push(a, b, c);
  }

  /** quad a b c d (counter-clockwise seen from the front) with a flat normal */
  quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, uvScale) {
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = dx - ax;
    const vy = dy - ay;
    const vz = dz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const fit = uvScale === 'fit';
    const s = fit ? 1 : uvScale || 1;
    const lu = fit ? 1 : Math.hypot(ux, uy, uz) * s;
    const lv = fit ? 1 : Math.hypot(vx, vy, vz) * s;
    const i0 = this.vert(ax, ay, az, nx, ny, nz, 0, 0);
    this.vert(bx, by, bz, nx, ny, nz, lu, 0);
    this.vert(cx, cy, cz, nx, ny, nz, lu, lv);
    this.vert(dx, dy, dz, nx, ny, nz, 0, lv);
    this.i.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }

  /**
   * box(cx, cy, cz, sx, sy, sz, {yaw, pitch, roll, bevel, faces}) — an oriented box (sizes are full
   * extents). `faces` skips sides: a string of the faces to keep from 'xXyYzZ' (default all).
   */
  box(cx, cy, cz, sx, sy, sz, o) {
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const yaw = (o && o.yaw) || 0;
    const pitch = (o && o.pitch) || 0;
    const roll = (o && o.roll) || 0;
    const faces = (o && o.faces) || 'xXyYzZ';
    const uvs = (o && o.uv) || 0.5;
    _m.makeRotationFromEuler(new THREE.Euler(-pitch, yaw, roll, 'YXZ')).setPosition(cx, cy, cz);
    const P = (x, y, z) => _v.set(x, y, z).applyMatrix4(_m).clone();
    const add = (a, b, c, d) => this.quad(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z, uvs);
    const c000 = P(-hx, -hy, -hz);
    const c100 = P(hx, -hy, -hz);
    const c010 = P(-hx, hy, -hz);
    const c110 = P(hx, hy, -hz);
    const c001 = P(-hx, -hy, hz);
    const c101 = P(hx, -hy, hz);
    const c011 = P(-hx, hy, hz);
    const c111 = P(hx, hy, hz);
    if (faces.includes('X')) add(c101, c100, c110, c111); // +x
    if (faces.includes('x')) add(c000, c001, c011, c010); // -x
    if (faces.includes('Y')) add(c011, c111, c110, c010); // +y
    if (faces.includes('y')) add(c000, c100, c101, c001); // -y
    if (faces.includes('Z')) add(c001, c101, c111, c011); // +z
    if (faces.includes('z')) add(c100, c000, c010, c110); // -z
    return this;
  }

  /** vertical cylinder (radius r, from y0 to y1) at (x, z) */
  cylinder(x, y0, z, r, h, seg, caps) {
    const n = seg || 10;
    const base = this.count;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      this.vert(x + cx * r, y0, z + cz * r, cx, 0, cz, k / n, 0);
      this.vert(x + cx * r, y0 + h, z + cz * r, cx, 0, cz, k / n, h * 0.5);
    }
    for (let k = 0; k < n; k++) {
      const a = base + k * 2;
      this.i.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    if (caps !== false) {
      const top = this.vert(x, y0 + h, z, 0, 1, 0, 0.5, 0.5);
      const t0 = this.count;
      for (let k = 0; k <= n; k++) {
        const a = (k / n) * Math.PI * 2;
        this.vert(x + Math.cos(a) * r, y0 + h, z + Math.sin(a) * r, 0, 1, 0, 0, 0);
      }
      for (let k = 0; k < n; k++) this.i.push(top, t0 + k + 1, t0 + k);
    }
    return this;
  }

  /**
   * sweep(profile [{x, y, c?}], frames [{x, y, z, rx, rz (unit right vector), s?, ys?, xs?}],
   * {closed, uv}) — extrudes a 2D profile (x = right, y = up) along frames; smooth normals across
   * the profile ring when `smooth`.
   */
  sweep(profile, frames, opts) {
    const o = opts || {};
    const closed = o.closed !== false;
    const np = profile.length;
    const nf = frames.length;
    const base = this.count;
    // per profile vertex: normal in profile space (average of adjacent edges)
    const pn = [];
    for (let k = 0; k < np; k++) {
      const a = profile[(k - 1 + np) % np];
      const b = profile[(k + 1) % np];
      let ex = b.x - a.x;
      let ey = b.y - a.y;
      if (!closed && k === 0) {
        ex = profile[1].x - profile[0].x;
        ey = profile[1].y - profile[0].y;
      } else if (!closed && k === np - 1) {
        ex = profile[np - 1].x - profile[np - 2].x;
        ey = profile[np - 1].y - profile[np - 2].y;
      }
      const l = Math.hypot(ex, ey) || 1;
      pn.push([ey / l, -ex / l]);
    }
    let vAcc = 0;
    for (let f = 0; f < nf; f++) {
      const F = frames[f];
      if (f) vAcc += Math.hypot(F.x - frames[f - 1].x, F.y - frames[f - 1].y, F.z - frames[f - 1].z);
      const xs = F.xs !== undefined ? F.xs : 1;
      const ys = F.ys !== undefined ? F.ys : 1;
      const yo = F.yo || 0;
      let uAcc = 0;
      for (let k = 0; k < np; k++) {
        const P = profile[k];
        if (k) uAcc += Math.hypot(P.x - profile[k - 1].x, P.y - profile[k - 1].y);
        const px = P.x * xs;
        const py = P.y * ys + yo;
        if (P.c !== undefined) this.setColor(P.c);
        this.vert(F.x + F.rx * px, F.y + py, F.z + F.rz * px, F.rx * pn[k][0], pn[k][1], F.rz * pn[k][0], uAcc * (o.uv || 0.5), vAcc * (o.uv || 0.5));
      }
    }
    const ring = closed ? np : np - 1;
    for (let f = 0; f < nf - 1; f++) {
      for (let k = 0; k < ring; k++) {
        const a = base + f * np + k;
        const b = base + f * np + ((k + 1) % np);
        const c = base + (f + 1) * np + ((k + 1) % np);
        const d = base + (f + 1) * np + k;
        if (o.flip) this.i.push(a, c, b, a, d, c);
        else this.i.push(a, b, c, a, c, d);
      }
    }
    return this;
  }

  /** fan cap of a profile at a frame (end walls) */
  cap(profile, F, facing) {
    const np = profile.length;
    let cx = 0;
    let cy = 0;
    for (const p of profile) {
      cx += p.x;
      cy += p.y;
    }
    cx /= np;
    cy /= np;
    const nx = -F.rz * facing;
    const nz = F.rx * facing;
    const xs = F.xs !== undefined ? F.xs : 1;
    const ys = F.ys !== undefined ? F.ys : 1;
    const yo = F.yo || 0;
    const c0 = this.vert(F.x + F.rx * cx * xs, F.y + cy * ys + yo, F.z + F.rz * cx * xs, nx, 0, nz, 0.5, 0.5);
    const b0 = this.count;
    for (const p of profile) this.vert(F.x + F.rx * p.x * xs, F.y + p.y * ys + yo, F.z + F.rz * p.x * xs, nx, 0, nz, p.x * 0.3, p.y * 0.3);
    for (let k = 0; k < np; k++) {
      if (facing > 0) this.i.push(c0, b0 + k, b0 + ((k + 1) % np));
      else this.i.push(c0, b0 + ((k + 1) % np), b0 + k);
    }
  }

  /** appends another builder transformed by a Matrix4 */
  append(b, matrix) {
    const base = this.count;
    _nm.getNormalMatrix(matrix);
    for (let k = 0; k < b.p.length; k += 3) {
      _v.set(b.p[k], b.p[k + 1], b.p[k + 2]).applyMatrix4(matrix);
      _n.set(b.n[k], b.n[k + 1], b.n[k + 2]).applyMatrix3(_nm).normalize();
      this.p.push(_v.x, _v.y, _v.z);
      this.n.push(_n.x, _n.y, _n.z);
    }
    for (let k = 0; k < b.uv.length; k++) this.uv.push(b.uv[k]);
    for (let k = 0; k < b.c.length; k++) this.c.push(b.c[k]);
    for (let k = 0; k < b.i.length; k++) this.i.push(b.i[k] + base);
  }

  build(withColors) {
    // defensive: a non-finite input (e.g. a height query off the map) must not poison bounds
    for (let k = 0; k < this.p.length; k++) if (!Number.isFinite(this.p[k])) this.p[k] = 0;
    for (let k = 0; k < this.n.length; k++) if (!Number.isFinite(this.n[k])) this.n[k] = k % 3 === 1 ? 1 : 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (withColors) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** an owned material (disposed with the object) */
export function ownedStd(opts) {
  const m = new THREE.MeshStandardMaterial(opts);
  m.userData.trfOwned = true;
  return m;
}

/** material from the shared library, else an owned fallback */
export function libMat(G, key, opts, fallback) {
  try {
    if (G.materials && G.materials.get) return G.materials.get(key, opts);
  } catch (_) {
    /* library missing */
  }
  return ownedStd(fallback || { color: 0x888888, roughness: 0.8 });
}
