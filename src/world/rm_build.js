// MUGEN CITY — per-chunk road mesh build context: draping onto the terrain lattice of a LOD (or
// onto a bridge deck), ground-following walls and simple solids, written into one MeshBuf per
// material part plus the chunk's collision soup.

import { G } from '../core/game.js';
import { MeshBuf, ColBuf, STEP, latticeHeight, clipConvex, splitLine, triangulate, vnoise } from './rm_geo.js';

/** material parts (one VarBatch each) */
export const PART = { ASPHALT: 0, WORN: 1, CONCRETE: 2, GRAVEL: 3, SIDEWALK: 4, CURB: 5, MARK: 6, STRUCT: 7, METAL: 8, FAR: 9 };
export const PART_COUNT = 10;
/** metres per texture repeat per part (filled from G.textures meta at init) */
export const TILE = [4, 4, 4, 4, 2, 1, 1, 4, 2, 1];

const heightNode = (x, z) => G.world.heightAt(x, z);
const farNode = (x, z) => (G.terrain && G.terrain.lodHeight ? G.terrain.lodHeight(x, z, 2) : G.world.heightAt(x, z));

export class Builder {
  constructor(chunk, lod) {
    this.chunk = chunk;
    this.lod = lod;
    this.step = STEP[Math.min(2, Math.max(0, lod))];
    this.node = lod >= 2 ? farNode : heightNode;
    // geomorph partner: the next coarser lattice (LOD 0 → 16 m, LOD 1 → far mesh)
    this.cNode = lod === 0 ? heightNode : lod === 1 ? farNode : null;
    this.cStep = lod === 0 ? STEP[1] : STEP[2];
    // buffers come from a pool (released after their geometries were copied into the batches)
    const set = POOL.pop() || { parts: [null, null, null, null, null, null, null, null, null, null], col: null };
    for (let i = 0; i < set.parts.length; i++) if (set.parts[i]) set.parts[i].reset();
    this._set = set;
    this.parts = set.parts;
    if (lod === 0) {
      if (!set.col) set.col = new ColBuf(chunk.x0, chunk.z0);
      this.col = set.col.reset(chunk.x0, chunk.z0);
    } else this.col = null;
    /** deck mode: null = terrain; else {ax, az, ex, ez, len, y0, y1} (linear along a strip edge) or {flat: y} */
    this.deck = null;
    this.ua = new Float64Array(3);
    this.ub = new Float64Array(3);
    this.poly = new Float64Array(64);
    this._part = null;
    this._lift = 0;
    this._col = false;
    /** per-vertex colour noise amplitude (0 = flat colour) */
    this.cn = 0;
    this._emit = (buf, n, x0, z0, upper) => this.emitPiece(buf, n, x0, z0, upper);
    this.deadline = 0;
  }

  part(id) {
    let p = this.parts[id];
    if (!p) p = this.parts[id] = new MeshBuf(id === 0 || id === 4 ? 4096 : 1024);
    return p;
  }

  /** fine (own LOD) terrain height */
  H(x, z) {
    return this.lod === 0 ? G.world.heightAt(x, z) : latticeHeight(this.node, this.step, x, z);
  }

  /** geomorph delta at a ground point of height h (own LOD) */
  morph(x, z, h) {
    return this.cNode ? latticeHeight(this.cNode, this.cStep, x, z) - h : 0;
  }

  /** surface height at (x, z): deck (bridge) or terrain */
  surfY(x, z) {
    const d = this.deck;
    if (!d) return this.H(x, z);
    if (d.flat !== undefined) return d.flat;
    let t = ((x - d.ax) * d.ex + (z - d.az) * d.ez) / d.len;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    return d.y0 + (d.y1 - d.y0) * t;
  }

  /** world-planar UV: u = x / tile, v = z / tile */
  uvWorld(tile) {
    const ua = this.ua;
    const ub = this.ub;
    ua[0] = 0;
    ua[1] = 1 / tile;
    ua[2] = 0;
    ub[0] = 0;
    ub[1] = 0;
    ub[2] = 1 / tile;
  }

  /** affine UV: u = u0 + du·dot(p − o, R) (R = right), v = v0 + dv·dot(p − o, T) (T = forward) */
  uvAffine(ox, oz, tx, tz, u0, du, v0, dv) {
    // right of forward (tx, tz) is (−tz, tx)
    const rx = -tz;
    const rz = tx;
    const ua = this.ua;
    const ub = this.ub;
    ua[1] = du * rx;
    ua[2] = du * rz;
    ua[0] = u0 - ua[1] * ox - ua[2] * oz;
    ub[1] = dv * tx;
    ub[2] = dv * tz;
    ub[0] = v0 - ub[1] * ox - ub[2] * oz;
  }

  /**
   * drape(partId, poly, n, lift, collide) — polygon (flat x, z pairs) laid on the current surface
   * (terrain lattice of this LOD, or the deck), lifted by `lift`, UVs from the current affine
   * mapping (uvWorld / uvAffine), colour from the part's current colour.
   */
  drape(partId, poly, n, lift, collide = false) {
    this._part = this.part(partId);
    this._lift = lift;
    this._col = collide && this.col !== null;
    if (this.deck) {
      this.flatPoly(poly, n);
      return;
    }
    if (n === 3 || (n === 4 && convex4(poly))) {
      clipConvex(poly, n, this.step, this._emit);
      return;
    }
    const tri = this.poly;
    if (n === 4) {
      // concave / twisted quad: two triangles (0 1 2) (0 2 3)
      for (let t = 0; t < 2; t++) {
        tri[0] = poly[0];
        tri[1] = poly[1];
        tri[2] = poly[(t + 1) * 2];
        tri[3] = poly[(t + 1) * 2 + 1];
        tri[4] = poly[(t + 2) * 2];
        tri[5] = poly[(t + 2) * 2 + 1];
        clipConvex(tri, 3, this.step, this._emit);
      }
      return;
    }
    const idx = triangulate(n * 2 === poly.length ? poly : Array.prototype.slice.call(poly, 0, n * 2));
    for (let k = 0; k + 2 < idx.length; k += 3) {
      for (let q = 0; q < 3; q++) {
        tri[q * 2] = poly[idx[k + q] * 2];
        tri[q * 2 + 1] = poly[idx[k + q] * 2 + 1];
      }
      clipConvex(tri, 3, this.step, this._emit);
    }
  }

  /** one clipped piece inside a lattice triangle → fan */
  emitPiece(buf, n, x0, z0, upper) {
    const s = this.step;
    const node = this.node;
    let ha;
    let hb;
    let hc;
    let dhx;
    let dhz;
    if (!upper) {
      ha = node(x0, z0);
      hb = node(x0 + s, z0);
      hc = node(x0, z0 + s);
      dhx = (hb - ha) / s;
      dhz = (hc - ha) / s;
    } else {
      ha = node(x0 + s, z0 + s);
      hb = node(x0, z0 + s);
      hc = node(x0 + s, z0);
      dhx = (ha - hb) / s;
      dhz = (ha - hc) / s;
    }
    const nl = 1 / Math.sqrt(dhx * dhx + 1 + dhz * dhz);
    const nx = -dhx * nl;
    const ny = nl;
    const nz = -dhz * nl;
    const p = this._part;
    const col = this._col ? this.col : null;
    const ua = this.ua;
    const ub = this.ub;
    const base = p.count;
    const cbase = col ? col.count : 0;
    for (let i = 0; i < n; i++) {
      const x = buf[i * 2];
      const z = buf[i * 2 + 1];
      const u = (x - x0) / s;
      const w = (z - z0) / s;
      const h = upper ? ha + (hb - ha) * (1 - u) + (hc - ha) * (1 - w) : ha + (hb - ha) * u + (hc - ha) * w;
      const y = h + this._lift;
      if (this.cn > 0) {
        const f = 1 - this.cn + 2 * this.cn * vnoise(x, z, 31);
        p.v(x, y, z, nx, ny, nz, ua[0] + ua[1] * x + ua[2] * z, ub[0] + ub[1] * x + ub[2] * z, this.cNode ? latticeHeight(this.cNode, this.cStep, x, z) - h : 0, this.lod === 1 ? 1 : 0);
        const o = (p.count - 1) * 3;
        p.c[o] *= f;
        p.c[o + 1] *= f;
        p.c[o + 2] *= f;
        if (col) col.v(x, y, z);
        continue;
      }
      p.v(x, y, z, nx, ny, nz, ua[0] + ua[1] * x + ua[2] * z, ub[0] + ub[1] * x + ub[2] * z, this.cNode ? latticeHeight(this.cNode, this.cStep, x, z) - h : 0, this.lod === 1 ? 1 : 0);
      if (col) col.v(x, y, z);
    }
    for (let i = 1; i + 1 < n; i++) {
      p.tri(base, base + i, base + i + 1, 0, 1, 0);
      if (col) upTri(col, cbase, cbase + i, cbase + i + 1);
    }
  }

  /** deck mode polygon: explicit heights, no clipping, no morph */
  flatPoly(poly, n) {
    const p = this._part;
    const col = this._col ? this.col : null;
    const ua = this.ua;
    const ub = this.ub;
    const base = p.count;
    const cbase = col ? col.count : 0;
    for (let i = 0; i < n; i++) {
      const x = poly[i * 2];
      const z = poly[i * 2 + 1];
      const y = this.surfY(x, z) + this._lift;
      p.v(x, y, z, 0, 1, 0, ua[0] + ua[1] * x + ua[2] * z, ub[0] + ub[1] * x + ub[2] * z, 0, 0);
      if (col) col.v(x, y, z);
    }
    if (n === 3 || (n === 4 && convex4(poly))) {
      for (let i = 1; i + 1 < n; i++) {
        p.tri(base, base + i, base + i + 1, 0, 1, 0);
        if (col) upTri(col, cbase, cbase + i, cbase + i + 1);
      }
      return;
    }
    const idx = n === 4 ? [0, 1, 2, 0, 2, 3] : triangulate(n * 2 === poly.length ? poly : Array.prototype.slice.call(poly, 0, n * 2));
    for (let k = 0; k + 2 < idx.length; k += 3) {
      p.tri(base + idx[k], base + idx[k + 1], base + idx[k + 2], 0, 1, 0);
      if (col) upTri(col, cbase + idx[k], cbase + idx[k + 1], cbase + idx[k + 2]);
    }
  }

  /** quad helper: corners a b c d (perimeter order) */
  /**
   * ribbon(part, a, b, c, d (x, z pairs: a–b across at the start, d–c at the end), lift, collide,
   * maxLen) — a raised band sampled on the surface every ≤ maxLen metres along its length (no
   * lattice clipping: for kerbs and overlays that stand above the ground anyway)
   */
  ribbon(partId, ax, az, bx, bz, cx, cz, dx, dz, lift, collide, maxLen = 6) {
    if (this.deck) {
      this.drapeQuad(partId, ax, az, bx, bz, cx, cz, dx, dz, lift, collide);
      return;
    }
    const p = this.part(partId);
    const col = collide && this.col ? this.col : null;
    const L = Math.max(Math.hypot(dx - ax, dz - az), Math.hypot(cx - bx, cz - bz));
    const n = Math.max(1, Math.ceil(L / maxLen));
    const ua = this.ua;
    const ub = this.ub;
    const ml = this.lod === 1 ? 1 : 0;
    let pi = -1;
    let po = -1;
    let ci = -1;
    let co = -1;
    let hi0 = 0;
    let ho0 = 0;
    let xi0 = 0;
    let zi0 = 0;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const xi = ax + (dx - ax) * t;
      const zi = az + (dz - az) * t;
      const xo = bx + (cx - bx) * t;
      const zo = bz + (cz - bz) * t;
      const hi = this.surfY(xi, zi);
      const ho = this.surfY(xo, zo);
      // normal from the across slope and the along slope (towards the previous rung)
      const wx = xo - xi;
      const wz = zo - zi;
      const wy = ho - hi;
      let gx = k > 0 ? xi - xi0 : dx - ax;
      let gz = k > 0 ? zi - zi0 : dz - az;
      let gy = k > 0 ? hi - hi0 : this.surfY(dx, dz) - hi;
      let nx = wy * gz - wz * gy;
      let ny = wz * gx - wx * gz;
      let nz = wx * gy - wy * gx;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const a = p.v(xi, hi + lift, zi, nx, ny, nz, ua[0] + ua[1] * xi + ua[2] * zi, ub[0] + ub[1] * xi + ub[2] * zi, this.morph(xi, zi, hi), ml);
      const b = p.v(xo, ho + lift, zo, nx, ny, nz, ua[0] + ua[1] * xo + ua[2] * zo, ub[0] + ub[1] * xo + ub[2] * zo, this.morph(xo, zo, ho), ml);
      let c1 = -1;
      let c2 = -1;
      if (col) {
        c1 = col.v(xi, hi + lift, zi);
        c2 = col.v(xo, ho + lift, zo);
      }
      if (pi >= 0) {
        p.quad(pi, po, b, a, 0, 1, 0);
        if (col) {
          upTri(col, ci, co, c2);
          upTri(col, ci, c2, c1);
        }
      }
      pi = a;
      po = b;
      ci = c1;
      co = c2;
      hi0 = hi;
      ho0 = ho;
      xi0 = xi;
      zi0 = zi;
      void gx;
      void gz;
      void gy;
      void ho0;
    }
  }

  drapeQuad(partId, ax, az, bx, bz, cx, cz, dx, dz, lift, collide) {
    const q = this.poly;
    q[0] = ax;
    q[1] = az;
    q[2] = bx;
    q[3] = bz;
    q[4] = cx;
    q[5] = cz;
    q[6] = dx;
    q[7] = dz;
    this.drape(partId, q, 4, lift, collide);
  }

  /** explicit quad with given heights (decks): corners a b c d perimeter order, facing up */
  quadY(partId, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, collide = false) {
    const p = this.part(partId);
    const ua = this.ua;
    const ub = this.ub;
    const a = p.v(ax, ay, az, 0, 1, 0, ua[0] + ua[1] * ax + ua[2] * az, ub[0] + ub[1] * ax + ub[2] * az);
    const b = p.v(bx, by, bz, 0, 1, 0, ua[0] + ua[1] * bx + ua[2] * bz, ub[0] + ub[1] * bx + ub[2] * bz);
    const c = p.v(cx, cy, cz, 0, 1, 0, ua[0] + ua[1] * cx + ua[2] * cz, ub[0] + ub[1] * cx + ub[2] * cz);
    const d = p.v(dx, dy, dz, 0, 1, 0, ua[0] + ua[1] * dx + ua[2] * dz, ub[0] + ub[1] * dx + ub[2] * dz);
    p.quad(a, b, c, d, 0, 1, 0);
    if (collide && this.col) {
      const col = this.col;
      const k = col.count;
      col.v(ax, ay, az);
      col.v(bx, by, bz);
      col.v(cx, cy, cz);
      col.v(dx, dy, dz);
      upTri(col, k, k + 1, k + 2);
      upTri(col, k, k + 2, k + 3);
    }
  }

  /**
   * wall(partId, ax, az, bx, bz, top, bot, fx, fz, u0, tile, collide) — vertical face along the
   * surface line a → b from surface + bot up to surface + top, facing (fx, fz); split at lattice
   * lines on the terrain so that it follows the ground exactly. UV: u = (u0 + distance) / tile,
   * v = offset / tile. `ramp` > 0 (kerb faces towards a carriageway): the collision face is a
   * bevel from the road surface `ramp` m in front of the face up to its top edge, so wheels and
   * car bodies mount the kerb instead of bouncing off a vertical step (the drawn face stays
   * vertical; `groundAt` follows the bevel on straight roads).
   */
  wall(partId, ax, az, bx, bz, top, bot, fx, fz, u0, tile, collide = false, maxLen = 0, ramp = 0) {
    const p = this.part(partId);
    const col = collide && this.col ? this.col : null;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) return;
    let n;
    let ts;
    if (this.deck) {
      n = 2;
      ts = T01;
    } else if (maxLen > 0) {
      // uniform samples (walls whose foot is buried deep enough not to need the lattice)
      n = Math.max(1, Math.ceil(len / maxLen)) + 1;
      ts = UNI;
      for (let i = 0; i < n; i++) ts[i] = i / (n - 1);
    } else {
      n = splitLine(ax, az, bx, bz, this.step);
      ts = splitLine.t;
    }
    let pa = -1;
    let pb = -1;
    let ca = -1;
    let cb = -1;
    const inv = 1 / tile;
    for (let i = 0; i < n; i++) {
      const t = ts[i];
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const h = this.surfY(x, z);
      const md = this.deck ? 0 : this.morph(x, z, h);
      const ml = this.lod === 1 ? 1 : 0;
      const u = (u0 + len * t) * inv;
      const lo = p.v(x, h + bot, z, fx, 0, fz, u, bot * inv, md, ml);
      const hi = p.v(x, h + top, z, fx, 0, fz, u, top * inv, md, ml);
      let clo = -1;
      let chi = -1;
      if (col) {
        if (ramp > 0) {
          const rx = x + fx * ramp;
          const rz = z + fz * ramp;
          const hf = this.deck ? h : this.surfY(rx, rz);
          clo = col.v(rx, Math.min(hf, h + top) - 0.01, rz);
        } else clo = col.v(x, h + bot, z);
        chi = col.v(x, h + top, z);
      }
      if (pa >= 0) {
        p.quad(pa, lo, hi, pb, fx, 0, fz);
        if (col) col.quad(ca, clo, chi, cb);
      }
      pa = lo;
      pb = hi;
      ca = clo;
      cb = chi;
    }
  }

  /** a vertex on the current surface (+dy) with the ground morph (or none on decks / when `free`) */
  sv(partId, x, dy, z, nx, ny, nz, u, v, free = false) {
    const p = this.part(partId);
    const h = this.surfY(x, z);
    const md = this.deck || free ? 0 : this.morph(x, z, h);
    return p.v(x, h + dy, z, nx, ny, nz, u, v, md, this.lod === 1 ? 1 : 0);
  }

  /** time slicing helper: true when the current slice is used up (caller yields) */
  late() {
    return performance.now() > this.deadline;
  }

  /** hands the buffers back to the pool (after the view geometries were consumed) */
  release() {
    if (!this._set) return;
    if (POOL.length < 4) POOL.push(this._set);
    this._set = null;
  }

  geometries() {
    const out = [];
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      if (p && !p.empty) out.push({ part: i, geo: p.build() });
    }
    return out;
  }
}

const POOL = [];
const T01 = new Float64Array([0, 1]);
const UNI = new Float64Array(512);

function upTri(col, a, b, c) {
  // collision triangles: wound counter-clockwise seen from above (normal +y)
  const p = col.p;
  const ux = p[b * 3] - p[a * 3];
  const uz = p[b * 3 + 2] - p[a * 3 + 2];
  const vx = p[c * 3] - p[a * 3];
  const vz = p[c * 3 + 2] - p[a * 3 + 2];
  if (uz * vx - ux * vz >= 0) col.tri(a, b, c);
  else col.tri(a, c, b);
}

function convex4(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const ax = q[i * 2];
    const az = q[i * 2 + 1];
    const bx = q[((i + 1) & 3) * 2];
    const bz = q[((i + 1) & 3) * 2 + 1];
    const cx = q[((i + 2) & 3) * 2];
    const cz = q[((i + 2) & 3) * 2 + 1];
    const cr = (bx - ax) * (cz - bz) - (bz - az) * (cx - bx);
    if (Math.abs(cr) < 1e-9) continue;
    const s = cr > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}
