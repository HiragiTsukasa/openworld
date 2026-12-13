// MUGEN CITY — compact storage of the road network geometry (world module, no system).
//
// The 5 600 road segments carry ~85 000 centre-line points and ~75 000 strip points. As one
// object per point (plus one {seg, k} object per spatial-hash entry) that was ~45 MB of small
// heap objects; here they live in a handful of typed arrays:
//
//   SegStore   centre lines (x, y, z: Float64; arc length: Float32) and strips (x, y, z, s, tx,
//              tz, nx, nz: Float64) of every segment, `pOff[id] .. pOff[id + 1]` /
//              `sOff[id] .. sOff[id + 1]` being the ranges of segment `id`.
//              `seg.points` / `seg.cum` / `seg.strip` stay available: they are getters (see Seg
//              in roadnet.js) that build the classic arrays of objects on demand and keep the
//              most recently used ones. Treat those arrays as read-only snapshots.
//   CsrGrid    a uniform grid of integer items in CSR form (cell → run in one Int32Array) with
//              exactly the cells and the per-cell order of the former GridHash, so searches
//              visit the same candidates in the same order.

import { due } from './slice.js';

const VIEW_CAP = 256;

/**
 * buildCsrGrid(cellSize, feed) → grid. `feed(emit)` must call emit(minX, minZ, maxX, maxZ, item)
 * for every item, in insertion order; it is run three times (bounds, count, fill) and must be deterministic.
 * grid: {inv, cx0, cx1, cz0, cz1, nz, start: Uint32Array, items: Int32Array}; the items of the
 * cell (ix, iz) are items[start[c] .. start[c + 1]) with c = (ix − cx0) · nz + (iz − cz0).
 */
export function buildCsrGrid(cellSize, feed) {
  const it = buildCsrGridSliced(cellSize, feed);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** buildCsrGridSliced(cellSize, feed) — the same as a generator that yields between its passes */
export function* buildCsrGridSliced(cellSize, feed) {
  const inv = 1 / cellSize;
  // one pass over the items records their cell ranges (x0, x1, z0, z1, item); bounds, counts
  // and the fill then run over that list in tight loops — the same cells in the same order as
  // three passes through `feed` would give
  let cap = 1 << 15;
  let n = 0;
  let R = new Int32Array(cap * 5);
  let safe = true;
  feed((minX, minZ, maxX, maxZ, item) => {
    const x0 = Math.floor(minX * inv);
    const x1 = Math.floor(maxX * inv);
    const z0 = Math.floor(minZ * inv);
    const z1 = Math.floor(maxZ * inv);
    // (cells far outside any world, NaN boxes: leave those to the plain three-pass build)
    if (!(x0 > -1e6 && x0 < 1e6 && x1 > -1e6 && x1 < 1e6 && z0 > -1e6 && z0 < 1e6 && z1 > -1e6 && z1 < 1e6)) safe = false;
    if (n === cap) {
      cap *= 2;
      const R2 = new Int32Array(cap * 5);
      R2.set(R);
      R = R2;
    }
    const o = n * 5;
    R[o] = x0;
    R[o + 1] = x1;
    R[o + 2] = z0;
    R[o + 3] = z1;
    R[o + 4] = item;
    n++;
  });
  if (!safe) {
    R = null;
    return yield* buildCsrGridPasses(cellSize, feed);
  }
  yield;
  let cx0 = Infinity;
  let cx1 = -Infinity;
  let cz0 = Infinity;
  let cz1 = -Infinity;
  let total = 0;
  for (let o = 0, e = n * 5; o < e; o += 5) {
    const x0 = R[o];
    const x1 = R[o + 1];
    const z0 = R[o + 2];
    const z1 = R[o + 3];
    if (x0 < cx0) cx0 = x0;
    if (x1 > cx1) cx1 = x1;
    if (z0 < cz0) cz0 = z0;
    if (z1 > cz1) cz1 = z1;
    if (x1 >= x0 && z1 >= z0) total += (x1 - x0 + 1) * (z1 - z0 + 1);
  }
  if (!(cx1 >= cx0) || !(cz1 >= cz0)) cx0 = cx1 = cz0 = cz1 = 0;
  const nx = cx1 - cx0 + 1;
  const nz = cz1 - cz0 + 1;
  const start = new Uint32Array(nx * nz + 1);
  const items = new Int32Array(total);
  for (let o = 0, e = n * 5; o < e; o += 5) {
    if ((o & 0xffff) === 0 && due()) yield;
    const x1 = R[o + 1] - cx0;
    const z0 = R[o + 2] - cz0;
    const z1 = R[o + 3] - cz0;
    for (let ix = R[o] - cx0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) start[ix * nz + iz + 1]++;
  }
  for (let i = 0; i < nx * nz; i++) start[i + 1] += start[i];
  yield;
  for (let o = 0, e = n * 5; o < e; o += 5) {
    if ((o & 0xffff) === 0 && due()) yield;
    const x1 = R[o + 1] - cx0;
    const z0 = R[o + 2] - cz0;
    const z1 = R[o + 3] - cz0;
    const item = R[o + 4];
    for (let ix = R[o] - cx0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) items[start[ix * nz + iz]++] = item;
  }
  // the fill advanced every start to the end of its cell: shift back
  for (let i = nx * nz; i > 0; i--) start[i] = start[i - 1];
  start[0] = 0;
  return { inv, cx0, cx1, cz0, cz1, nz, start, items };
}

/** the plain build: three passes through `feed` (bounds, count, fill) */
function* buildCsrGridPasses(cellSize, feed) {
  const inv = 1 / cellSize;
  let cx0 = Infinity;
  let cx1 = -Infinity;
  let cz0 = Infinity;
  let cz1 = -Infinity;
  let total = 0;
  feed((minX, minZ, maxX, maxZ) => {
    const x0 = Math.floor(minX * inv);
    const x1 = Math.floor(maxX * inv);
    const z0 = Math.floor(minZ * inv);
    const z1 = Math.floor(maxZ * inv);
    if (x0 < cx0) cx0 = x0;
    if (x1 > cx1) cx1 = x1;
    if (z0 < cz0) cz0 = z0;
    if (z1 > cz1) cz1 = z1;
    if (x1 >= x0 && z1 >= z0) total += (x1 - x0 + 1) * (z1 - z0 + 1);
  });
  if (!(cx1 >= cx0) || !(cz1 >= cz0)) cx0 = cx1 = cz0 = cz1 = 0;
  yield;
  const nx = cx1 - cx0 + 1;
  const nz = cz1 - cz0 + 1;
  const start = new Uint32Array(nx * nz + 1);
  const items = new Int32Array(total);
  feed((minX, minZ, maxX, maxZ) => {
    const x0 = Math.floor(minX * inv) - cx0;
    const x1 = Math.floor(maxX * inv) - cx0;
    const z0 = Math.floor(minZ * inv) - cz0;
    const z1 = Math.floor(maxZ * inv) - cz0;
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) start[ix * nz + iz + 1]++;
  });
  for (let i = 0; i < nx * nz; i++) start[i + 1] += start[i];
  yield;
  feed((minX, minZ, maxX, maxZ, item) => {
    const x0 = Math.floor(minX * inv) - cx0;
    const x1 = Math.floor(maxX * inv) - cx0;
    const z0 = Math.floor(minZ * inv) - cz0;
    const z1 = Math.floor(maxZ * inv) - cz0;
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) items[start[ix * nz + iz]++] = item;
  });
  // the fill advanced every start to the end of its cell: shift back
  for (let i = nx * nz; i > 0; i--) start[i] = start[i - 1];
  start[0] = 0;
  return { inv, cx0, cx1, cz0, cz1, nz, start, items };
}

/** cell index of the cell containing (x, z), or -1 outside the grid */
export function csrCell(g, x, z) {
  const ix = Math.floor(x * g.inv);
  const iz = Math.floor(z * g.inv);
  if (!(ix >= g.cx0 && ix <= g.cx1 && iz >= g.cz0 && iz <= g.cz1)) return -1;
  return (ix - g.cx0) * g.nz + (iz - g.cz0);
}

export class SegStore {
  /** @param {any[]} segments with `points`, `cum`, `strip` as arrays (index = segment id) */
  constructor(segments) {
    const n = segments.length;
    this.count = n;
    let np = 0;
    let ns = 0;
    for (let i = 0; i < n; i++) {
      np += segments[i].points.length;
      ns += segments[i].strip.length;
    }
    this.pOff = new Uint32Array(n + 1);
    this.sOff = new Uint32Array(n + 1);
    this.PX = new Float64Array(np);
    this.PY = new Float64Array(np);
    this.PZ = new Float64Array(np);
    this.PC = new Float32Array(np);
    /** segment id of every centre-line point / strip point */
    this.pSeg = n < 65536 ? new Uint16Array(np) : new Uint32Array(np);
    this.sSeg = n < 65536 ? new Uint16Array(ns) : new Uint32Array(ns);
    this.SX = new Float64Array(ns);
    this.SY = new Float64Array(ns);
    this.SZ = new Float64Array(ns);
    this.SS = new Float64Array(ns);
    this.STX = new Float64Array(ns);
    this.STZ = new Float64Array(ns);
    this.SNX = new Float64Array(ns);
    this.SNZ = new Float64Array(ns);
    let p = 0;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const seg = segments[i];
      const pts = seg.points;
      const cum = seg.cum;
      this.pOff[i] = p;
      for (let k = 0; k < pts.length; k++, p++) {
        this.PX[p] = pts[k].x;
        this.PY[p] = pts[k].y;
        this.PZ[p] = pts[k].z;
        this.PC[p] = cum[k];
        this.pSeg[p] = i;
      }
      const st = seg.strip;
      this.sOff[i] = s;
      for (let k = 0; k < st.length; k++, s++) {
        const q = st[k];
        this.SX[s] = q.x;
        this.SY[s] = q.y;
        this.SZ[s] = q.z;
        this.SS[s] = q.s;
        this.STX[s] = q.tx;
        this.STZ[s] = q.tz;
        this.SNX[s] = q.nx;
        this.SNZ[s] = q.nz;
        this.sSeg[s] = i;
      }
    }
    this.pOff[n] = p;
    this.sOff[n] = s;
    /** per centre-line piece: query stamp (visit-once marks of the box searches) */
    this.pStamp = new Uint32Array(np);
    this.stamp = 0;
    this._pv = new Array(n).fill(null);
    this._sv = new Array(n).fill(null);
    this._pRing = new Int32Array(VIEW_CAP).fill(-1);
    this._sRing = new Int32Array(VIEW_CAP).fill(-1);
    this._pAt = 0;
    this._sAt = 0;
    /** how many views were built (diagnostics) */
    this.stats = { points: 0, strips: 0 };
  }

  /** a fresh stamp for a visit-once box search over centre-line pieces */
  nextStamp() {
    if (this.stamp >= 0xfffffff0) {
      this.pStamp.fill(0);
      this.stamp = 0;
    }
    return ++this.stamp;
  }

  _pointView(id) {
    let v = this._pv[id];
    if (v !== null) return v;
    const o = this.pOff[id];
    const e = this.pOff[id + 1];
    const pts = new Array(e - o);
    for (let q = o; q < e; q++) pts[q - o] = { x: this.PX[q], y: this.PY[q], z: this.PZ[q] };
    v = { points: pts, cum: this.PC.subarray(o, e) };
    const old = this._pRing[this._pAt];
    if (old >= 0) this._pv[old] = null;
    this._pRing[this._pAt] = id;
    this._pAt = (this._pAt + 1) % VIEW_CAP;
    this._pv[id] = v;
    this.stats.points++;
    return v;
  }

  /** [{x, y, z}] centre line of segment `id` (snapshot, cached) */
  points(id) {
    return this._pointView(id).points;
  }

  /** Float32Array view: arc length of every centre-line point of segment `id` */
  cum(id) {
    return this._pointView(id).cum;
  }

  /** [{x, y, z, s, tx, tz, nx, nz}] strip of segment `id` (snapshot, cached) */
  strip(id) {
    let v = this._sv[id];
    if (v !== null) return v;
    const o = this.sOff[id];
    const e = this.sOff[id + 1];
    v = new Array(e - o);
    for (let q = o; q < e; q++) {
      v[q - o] = { x: this.SX[q], y: this.SY[q], z: this.SZ[q], s: this.SS[q], tx: this.STX[q], tz: this.STZ[q], nx: this.SNX[q], nz: this.SNZ[q] };
    }
    const old = this._sRing[this._sAt];
    if (old >= 0) this._sv[old] = null;
    this._sRing[this._sAt] = id;
    this._sAt = (this._sAt + 1) % VIEW_CAP;
    this._sv[id] = v;
    this.stats.strips++;
    return v;
  }
}
