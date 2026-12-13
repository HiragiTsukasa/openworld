// MUGEN CITY — road graph, lanes, sidewalks, signals and path finding (G.roads, ARCHITECTURE §8.3).
//
// Placeholder-world implementation with the complete API. The graph itself (nodes, segments,
// intersection polygons) comes from the pure generator in roadnet.js; this system adds
//   * left-hand-traffic lanes with next / prev connectivity at every intersection,
//   * spatial queries (nearest lane / segment / sidewalk, roadInfoAt),
//   * A* path finding for vehicles (findPath) and pedestrians (walkPath),
//   * time based traffic signal cycles,
//   * the sidewalk graph with crosswalk edges and roadside parking spots.
//
// Conventions
//   * A segment runs a → b. `dir = +1` lanes drive a → b on the LEFT side of the centre line,
//     `dir = -1` lanes drive b → a on the other side.
//   * `lane.index` 0 is the lane next to the centre line; higher indices are closer to the curb.
//     `lane.left` (towards the curb) / `lane.right` (towards the centre) are lane ids or null.
//   * `lane.next[i]` is entered with the manoeuvre `lane.turns[i]`
//     ('straight' | 'left' | 'right' | 'uturn'; U-turns only exist at dead ends).
//   * Lane polylines stop at the intersection edge (the stop line). Use `connectorPoint(a, b, t)`
//     for a smooth path through the intersection.
//   * Query results are plain objects; pass `out` to avoid allocations in hot loops.

import { G, registerSystem } from '../core/game.js';
import { registerTestSpots } from './testspots.js';
import { CONFIG } from '../core/config.js';
import { getRoadNet, corridorAt, CURB_H, ROAD_TYPES } from './roadnet.js';
import { closestOnSeg, MinHeap } from './geo2d.js';
import { due, nextTask, sliceStart } from './slice.js';

const SIGNAL_GREEN = 14;
const SIGNAL_YELLOW = 3;
const SIGNAL_ALL_RED = 2;
const SIGNAL_HALF = SIGNAL_GREEN + SIGNAL_YELLOW + SIGNAL_ALL_RED;
const SIGNAL_CYCLE = SIGNAL_HALF * 2;
const TAU = Math.PI * 2;

const _c = { t: 0, x: 0, z: 0, d2: 0 };
const _corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0 };
const _pa = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
const _pb = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

let net = null;
/** @type {any[]} */
let lanes = [];
/** point stores of the lanes / the sidewalk edges (PolySet) */
let LS = null;
let ES = null;
/**
 * height epoch: bumps whenever the terrain heights change (init, `world:heights`). Lane /
 * sidewalk / parking heights are snapped to the terrain lazily and carry the epoch they belong to.
 */
let epoch = 0;
/** sidewalk nodes / net nodes / crossing edges next to bridges: snapped eagerly (see snapEager) */
let eagerNet = [];
let eagerSw = [];
let eagerSwS = null;
let eagerEdges = [];
/** @type {Map<number, any[]>} */
const parkingByChunk = new Map();
/** chunk key → epoch of the roadside spot heights of that chunk */
const parkingEpoch = new Map();
const NO_SPOTS = [];

function rand(rng) {
  if (!rng) return Math.random();
  if (typeof rng === 'function') return rng();
  if (typeof rng.next === 'function') return rng.next();
  return Math.random();
}

function chunkKey(x, z) {
  const cx = Math.floor((x + CONFIG.WORLD_HALF) / CONFIG.CHUNK);
  const cz = Math.floor((z + CONFIG.WORLD_HALF) / CONFIG.CHUNK);
  return cx * 64 + cz;
}

function polyCum(points) {
  const cum = new Float32Array(points.length);
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    cum[i] = len;
  }
  return cum;
}

/** point on a polyline object {points, cum, length} at arc length s → out {x, y, z, dx, dz} */
function polyPoint(poly, s, out) {
  const pts = poly.points;
  const cum = poly.cum;
  const n = pts.length;
  if (!(s > 0)) s = 0;
  else if (s > poly.length) s = poly.length;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= s) lo = m;
    else hi = m;
  }
  const a = pts[lo];
  const b = pts[hi];
  const el = cum[hi] - cum[lo];
  const t = el > 1e-9 ? (s - cum[lo]) / el : 0;
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  out.dx = (b.x - a.x) / l;
  out.dz = (b.z - a.z) / l;
  return out;
}

// ------------------------------------------------------------------------------------------------
// Polyline stores (lanes, sidewalk edges)
// ------------------------------------------------------------------------------------------------
//
// The 12 000 lanes and 19 000 sidewalk edges have ~330 000 points. They live in typed arrays
// (x / z / y: Float64, arc length: Float32) instead of one {x, y, z} object per point:
//   * `lane.points` / `lane.cum` (and the same on sidewalk edges) are getters that build the
//     classic [{x, y, z}] array / a Float32Array view on demand; the last VIEW_CAP of them are
//     kept, so code that walks the lanes around the player gets the same array back every time.
//     The arrays are snapshots: read them, do not write to them and do not keep them for long.
//   * heights are snapped to the terrain per polyline on first use (lanePoint, nearestLane,
//     findPath, `points` ...), not for the whole island at boot.

const HV_FIXED = -2; // never snapped (bridge decks keep the strip heights)
const HV_EAGER = -3; // snapped by snapEager()
const VIEW_CAP = 1536;
const HASH_CELL = 32;

class PolyBuilder {
  constructor() {
    this.x = [];
    this.y = [];
    this.z = [];
    this.off = [0];
  }

  add(x, y, z) {
    this.x.push(x);
    this.y.push(y);
    this.z.push(z);
  }

  /** closes the current polyline, returns its length (the last Float32 arc length) */
  end() {
    this.off.push(this.x.length);
  }
}

class PolySet {
  /**
   * @param {PolyBuilder} b
   * @param {(S: PolySet, id: number) => void} snap writes the terrain heights of polyline `id` into Y
   */
  constructor(b, snap) {
    const total = b.x.length;
    const count = b.off.length - 1;
    this.count = count;
    this.X = new Float64Array(b.x);
    this.Y = new Float64Array(b.y);
    this.Z = new Float64Array(b.z);
    this.off = new Uint32Array(b.off);
    /** arc length of every point from the start of its polyline (as the classic `cum` arrays) */
    this.C = new Float32Array(total);
    /** polyline id of every point */
    this.owner = count < 65536 ? new Uint16Array(total) : new Uint32Array(total);
    for (let id = 0; id < count; id++) {
      const o = this.off[id];
      const e = this.off[id + 1];
      let len = 0;
      this.owner[o] = id;
      for (let q = o + 1; q < e; q++) {
        len += Math.hypot(this.X[q] - this.X[q - 1], this.Z[q] - this.Z[q - 1]);
        this.C[q] = len;
        this.owner[q] = id;
      }
    }
    /** epoch of the heights of each polyline (HV_FIXED / HV_EAGER: not snapped lazily) */
    this.hv = new Int32Array(count).fill(-1);
    this.snap = snap;
    /** owner objects (lanes / edges), index = id */
    this.list = null;
    this.hash = null;
    /** materialised {points, cum} of the most recently used polylines */
    this.views = new Array(count).fill(null);
    this.ring = new Int32Array(VIEW_CAP).fill(-1);
    this.ringAt = 0;
    this.stats = { snapped: 0, views: 0 };
  }

  /** length of polyline `id` */
  len(id) {
    return this.C[this.off[id + 1] - 1];
  }
}

/** makes sure the heights of polyline `id` belong to the current terrain */
function ensure(S, id) {
  const v = S.hv[id];
  if (v === epoch || v < -1) return;
  S.hv[id] = epoch;
  S.stats.snapped++;
  S.snap(S, id);
}

function viewOf(S, id) {
  const cached = S.views[id];
  if (cached !== null) return cached;
  ensure(S, id);
  const o = S.off[id];
  const e = S.off[id + 1];
  const pts = new Array(e - o);
  for (let q = o; q < e; q++) pts[q - o] = { x: S.X[q], y: S.Y[q], z: S.Z[q] };
  const view = { points: pts, cum: S.C.subarray(o, e) };
  const old = S.ring[S.ringAt];
  if (old >= 0) S.views[old] = null;
  S.ring[S.ringAt] = id;
  S.ringAt = (S.ringAt + 1) % VIEW_CAP;
  S.views[id] = view;
  S.stats.views++;
  return view;
}

function dropViews(S) {
  if (!S) return;
  for (let i = 0; i < VIEW_CAP; i++) {
    if (S.ring[i] >= 0) S.views[S.ring[i]] = null;
    S.ring[i] = -1;
  }
  S.ringAt = 0;
}

/** point of polyline `id` (length `length`) at arc length s → out {x, y, z, dx, dz} */
function setPoint(S, id, length, s, out) {
  ensure(S, id);
  const o = S.off[id];
  const cum = S.C;
  if (!(s > 0)) s = 0;
  else if (s > length) s = length;
  let lo = o;
  let hi = S.off[id + 1] - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= s) lo = m;
    else hi = m;
  }
  const X = S.X;
  const Y = S.Y;
  const Z = S.Z;
  const ax = X[lo];
  const az = Z[lo];
  const bx = X[hi];
  const bz = Z[hi];
  const el = cum[hi] - cum[lo];
  const t = el > 1e-9 ? (s - cum[lo]) / el : 0;
  out.x = ax + (bx - ax) * t;
  out.y = Y[lo] + (Y[hi] - Y[lo]) * t;
  out.z = az + (bz - az) * t;
  const l = Math.hypot(bx - ax, bz - az) || 1;
  out.dx = (bx - ax) / l;
  out.dz = (bz - az) / l;
  return out;
}

/**
 * Spatial index of the polyline pieces: a grid of HASH_CELL m cells in CSR form; every piece is
 * listed (by the index of its first point) in each cell its bounding box touches, in polyline
 * order — the same cells and the same order as the former GridHash of {owner, k} objects.
 */
function* buildHash(S) {
  const inv = 1 / HASH_CELL;
  const X = S.X;
  const Z = S.Z;
  const off = S.off;
  let cx0 = Infinity;
  let cx1 = -Infinity;
  let cz0 = Infinity;
  let cz1 = -Infinity;
  for (let q = 0; q < X.length; q++) {
    const ix = Math.floor(X[q] * inv);
    const iz = Math.floor(Z[q] * inv);
    if (ix < cx0) cx0 = ix;
    if (ix > cx1) cx1 = ix;
    if (iz < cz0) cz0 = iz;
    if (iz > cz1) cz1 = iz;
  }
  if (!(cx1 >= cx0)) cx0 = cx1 = cz0 = cz1 = 0;
  const nx = cx1 - cx0 + 1;
  const nz = cz1 - cz0 + 1;
  const start = new Uint32Array(nx * nz + 1);
  let items = null;
  yield;
  for (let pass = 0; pass < 2; pass++) {
    for (let id = 0; id < S.count; id++) {
      const e = off[id + 1] - 1;
      for (let q = off[id]; q < e; q++) {
        const ax = X[q];
        const az = Z[q];
        const bx = X[q + 1];
        const bz = Z[q + 1];
        const x0 = Math.floor(Math.min(ax, bx) * inv) - cx0;
        const x1 = Math.floor(Math.max(ax, bx) * inv) - cx0;
        const z0 = Math.floor(Math.min(az, bz) * inv) - cz0;
        const z1 = Math.floor(Math.max(az, bz) * inv) - cz0;
        for (let ix = x0; ix <= x1; ix++) {
          for (let iz = z0; iz <= z1; iz++) {
            if (pass === 0) start[ix * nz + iz + 1]++;
            else items[start[ix * nz + iz]++] = q;
          }
        }
      }
      if ((id & 63) === 63 && due()) yield;
    }
    if (pass === 0) {
      for (let i = 0; i < nx * nz; i++) start[i + 1] += start[i];
      items = new Uint32Array(start[nx * nz]);
    } else {
      // the fill pass advanced every start to the end of its cell: shift back
      for (let i = nx * nz; i > 0; i--) start[i] = start[i - 1];
      start[0] = 0;
    }
  }
  S.hash = { inv, cx0, cx1, cz0, cz1, nz, start, items };
}

const _near = { owner: null, k: 0, s: 0, dist: 0, x: 0, y: 0, z: 0 };
const isTrafficLane = (lane) => lane.traffic;

/**
 * nearest point on any polyline of the set within maxDist (grid search; without maxDist the
 * search widens 48 → 192 → 768 m and finally scans everything). `filter(owner)` may exclude.
 */
function nearestOn(S, x, z, maxDist, res, filter) {
  if (maxDist === undefined || maxDist === null || maxDist === Infinity) {
    for (let r = 48; r <= 768; r *= 4) if (nearestOn(S, x, z, r, res, filter)) return res;
    return nearestScan(S, x, z, Infinity, res, filter);
  }
  if (maxDist > 800) return nearestScan(S, x, z, maxDist, res, filter);
  let best = maxDist * maxDist;
  let bq = -1;
  let bt = 0;
  const H = S.hash;
  const X = S.X;
  const Z = S.Z;
  const owner = S.owner;
  const list = S.list;
  const start = H.start;
  const items = H.items;
  const x0 = Math.max(H.cx0, Math.floor((x - maxDist) * H.inv));
  const x1 = Math.min(H.cx1, Math.floor((x + maxDist) * H.inv));
  const z0 = Math.max(H.cz0, Math.floor((z - maxDist) * H.inv));
  const z1 = Math.min(H.cz1, Math.floor((z + maxDist) * H.inv));
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      const cell = (ix - H.cx0) * H.nz + (iz - H.cz0);
      for (let i = start[cell], e = start[cell + 1]; i < e; i++) {
        const q = items[i];
        if (filter && !filter(list[owner[q]])) continue;
        closestOnSeg(x, z, X[q], Z[q], X[q + 1], Z[q + 1], _c);
        if (_c.d2 < best) {
          best = _c.d2;
          bq = q;
          bt = _c.t;
        }
      }
    }
  }
  if (bq < 0) return null;
  return fillNear(S, bq, bt, best, res);
}

function nearestScan(S, x, z, maxDist, res, filter) {
  let best = maxDist === Infinity ? Infinity : maxDist * maxDist;
  let bq = -1;
  let bt = 0;
  const X = S.X;
  const Z = S.Z;
  const off = S.off;
  for (let id = 0; id < S.count; id++) {
    if (filter && !filter(S.list[id])) continue;
    const e = off[id + 1] - 1;
    for (let q = off[id]; q < e; q++) {
      closestOnSeg(x, z, X[q], Z[q], X[q + 1], Z[q + 1], _c);
      if (_c.d2 < best) {
        best = _c.d2;
        bq = q;
        bt = _c.t;
      }
    }
  }
  if (bq < 0) return null;
  return fillNear(S, bq, bt, best, res);
}

function fillNear(S, q, bt, best, res) {
  const id = S.owner[q];
  ensure(S, id);
  const X = S.X;
  const Y = S.Y;
  const Z = S.Z;
  const C = S.C;
  res.owner = S.list[id];
  res.k = q - S.off[id];
  res.s = C[q] + (C[q + 1] - C[q]) * bt;
  res.dist = Math.sqrt(best);
  res.x = X[q] + (X[q + 1] - X[q]) * bt;
  res.y = Y[q] + (Y[q + 1] - Y[q]) * bt;
  res.z = Z[q] + (Z[q + 1] - Z[q]) * bt;
  return res;
}

// ------------------------------------------------------------------------------------------------
// Lanes
// ------------------------------------------------------------------------------------------------

class Lane {
  constructor(id, seg, dir, index) {
    this.id = id;
    this.segment = seg;
    this.dir = dir;
    this.index = index;
    this.width = seg.laneWidth;
    this.speedLimit = seg.speedLimit;
    this.length = 0;
    /** lane ids reachable from the end of this lane */
    this.next = [];
    /** manoeuvre for each entry of `next` */
    this.turns = [];
    this.prev = [];
    /** neighbour towards the curb (left-hand traffic) / towards the centre line */
    this.left = null;
    this.right = null;
    this.type = seg.type;
    /** ambient traffic may use it (false on runways / taxiways) */
    this.traffic = seg.traffic !== false;
    /** node ids at the start / end of the lane */
    this.from = dir > 0 ? seg.a.id : seg.b.id;
    this.to = dir > 0 ? seg.b.id : seg.a.id;
  }

  /** [{x, y, z}] centre line, start → end (built on demand, see "Polyline stores") */
  get points() {
    return viewOf(LS, this.id).points;
  }

  /** Float32Array: arc length of every point */
  get cum() {
    return viewOf(LS, this.id).cum;
  }
}

/** lane heights follow the drawn road surface (ground roads are draped on the terrain) */
function snapLane(S, id) {
  const W = G.world;
  if (!W || !W.heightAt) return;
  const X = S.X;
  const Z = S.Z;
  const Y = S.Y;
  for (let q = S.off[id], e = S.off[id + 1]; q < e; q++) Y[q] = W.heightAt(X[q], Z[q]);
}

function* buildLanes() {
  lanes = [];
  const segments = net.segments;
  const st = net.store;
  const b = new PolyBuilder();
  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si];
    const so = st.sOff[si];
    const m = st.sOff[si + 1] - so;
    for (let d = 0; d < 2; d++) {
      const dir = d === 0 ? 1 : -1;
      if (dir < 0 && seg.oneWay) continue;
      const list = dir > 0 ? seg.lanesFwd : seg.lanesBack;
      for (let index = 0; index < seg.lanes; index++) {
        // two-way: lanes left of the centre line (+ half the median); one-way: centred
        const off = seg.oneWay ? (index + 0.5 - seg.lanes / 2) * seg.laneWidth : (seg.median || 0) * 0.5 + (index + 0.5) * seg.laneWidth;
        for (let q = 0; q < m; q++) {
          const p = so + (dir > 0 ? q : m - 1 - q);
          // left of the driving direction: −n for a → b, +n for b → a
          b.add(st.SX[p] - st.SNX[p] * off * dir, st.SY[p], st.SZ[p] - st.SNZ[p] * off * dir);
        }
        b.end();
        const lane = new Lane(lanes.length, seg, dir, index);
        lanes.push(lane);
        list.push(lane);
      }
      for (let index = 0; index < list.length; index++) {
        list[index].right = index > 0 ? list[index - 1].id : null;
        list[index].left = index < list.length - 1 ? list[index + 1].id : null;
      }
    }
    if (due()) yield;
  }
  LS = new PolySet(b, snapLane);
  LS.list = lanes;
  for (let i = 0; i < lanes.length; i++) {
    lanes[i].length = LS.len(i);
    if (lanes[i].segment.bridge) LS.hv[i] = HV_FIXED;
  }
}

function link(from, to, turn) {
  if (from.next.indexOf(to.id) >= 0) return;
  from.next.push(to.id);
  from.turns.push(turn);
  to.prev.push(from.id);
}

function connectLanes() {
  const nodes = net.nodes;
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    const arms = n.arms;
    if (arms.length === 0) continue;
    for (let i = 0; i < arms.length; i++) {
      const A = arms[i];
      const incoming = A.atA ? A.segment.lanesBack : A.segment.lanesFwd;
      if (incoming.length === 0) continue;
      const nIn = incoming.length;
      if (arms.length === 1) {
        // dead end: turn around onto the opposite carriageway
        const out = A.atA ? A.segment.lanesFwd : A.segment.lanesBack;
        for (let k = 0; k < nIn; k++) if (out.length) link(incoming[k], out[Math.min(k, out.length - 1)], 'uturn');
        continue;
      }
      const vx = -A.dx;
      const vz = -A.dz;
      const exits = [];
      // the straight continuation: the most aligned exit (same road class preferred); other
      // exits are turns even at shallow angles (ramps diverging from a mainline)
      let straight = -1;
      let bestDot = -2;
      for (let j = 0; j < arms.length; j++) {
        if (j === i) continue;
        const B = arms[j];
        const out = B.atA ? B.segment.lanesFwd : B.segment.lanesBack;
        if (out.length === 0) continue;
        const dot = vx * B.dx + vz * B.dz + (B.segment.ramp === A.segment.ramp ? 0.25 : 0);
        if (dot > bestDot) {
          bestDot = dot;
          straight = j;
        }
      }
      for (let j = 0; j < arms.length; j++) {
        if (j === i) continue;
        const B = arms[j];
        const out = B.atA ? B.segment.lanesFwd : B.segment.lanesBack;
        if (out.length === 0) continue;
        const dot = vx * B.dx + vz * B.dz;
        const cross = vx * B.dz - vz * B.dx;
        // left of v is (vz, −vx): an exit with cross < 0 lies to the left
        const turn = arms.length === 2 || (j === straight && dot > 0.5) ? 'straight' : cross < 0 ? 'left' : 'right';
        exits.push({ out, turn, dot });
      }
      for (let e = 0; e < exits.length; e++) {
        const { out, turn } = exits[e];
        const nOut = out.length;
        if (turn === 'straight') {
          for (let k = 0; k < nIn; k++) {
            link(incoming[k], out[Math.min(k, nOut - 1)], turn);
            if (k === nIn - 1) for (let q = k + 1; q < nOut; q++) link(incoming[k], out[q], turn);
          }
        } else if (turn === 'left') {
          link(incoming[nIn - 1], out[nOut - 1], turn);
        } else {
          link(incoming[0], out[0], turn);
        }
      }
      // every lane must lead somewhere
      for (let k = 0; k < nIn; k++) {
        const lane = incoming[k];
        if (lane.next.length > 0 || exits.length === 0) continue;
        let pick = exits[0];
        for (let e = 1; e < exits.length; e++) if (exits[e].dot > pick.dot) pick = exits[e];
        link(lane, pick.out[Math.min(k, pick.out.length - 1)], pick.turn);
      }
    }
    // every lane must be entered from somewhere: a lane of an exit nobody turns into shares the
    // feeders of its nearest fed neighbour (e.g. the second lane after a merge)
    for (let i = 0; i < arms.length; i++) {
      const B = arms[i];
      const out = B.atA ? B.segment.lanesFwd : B.segment.lanesBack;
      for (let q = 0; q < out.length; q++) {
        if (out[q].prev.length) continue;
        let src = -1;
        for (let d = 1; d < out.length && src < 0; d++) {
          if (q - d >= 0 && out[q - d].prev.length) src = q - d;
          else if (q + d < out.length && out[q + d].prev.length) src = q + d;
        }
        if (src < 0) continue;
        const feeders = out[src].prev.slice();
        for (let f = 0; f < feeders.length; f++) {
          const from = lanes[feeders[f]];
          link(from, out[q], from.turns[from.next.indexOf(out[src].id)] || 'straight');
        }
      }
    }
  }
}

function carriageway(lane) {
  return lane.segment.id * 2 + (lane.dir > 0 ? 0 : 1);
}

function carriagewayLanes(cw) {
  const seg = net.segments[cw >> 1];
  return cw & 1 ? seg.lanesBack : seg.lanesFwd;
}

// ------------------------------------------------------------------------------------------------
// Sidewalk graph
// ------------------------------------------------------------------------------------------------

const SW_CONST = 0; // keeps its height (bridge decks)
const SW_TERRAIN = 1; // terrain height + curb, evaluated on first use
const SW_EAGER = 2; // corner of a junction next to a bridge: set by snapEager()

class SwNode {
  constructor(id, x, y, z) {
    this.id = id;
    this.x = x;
    this.z = z;
    /** ids of the edges that end here */
    this.edges = [];
    this._y = y;
    this._m = SW_CONST;
    this._hv = -1;
  }

  get y() {
    if (this._m === SW_TERRAIN && this._hv !== epoch) {
      this._hv = epoch;
      const W = G.world;
      if (W && W.heightAt) this._y = W.heightAt(this.x, this.z) + CURB_H;
    }
    return this._y;
  }

  set y(v) {
    this._y = v;
  }
}

class SwEdge {
  constructor(id, a, b, type, segment, node) {
    this.id = id;
    this.a = a;
    this.b = b;
    this.length = 0;
    this.type = type;
    /** road segment this sidewalk follows / this crosswalk crosses */
    this.segment = segment;
    /** intersection node id (crosswalks only, for signalState / crossingState) */
    this.node = node;
  }

  /** [{x, y, z}] walking line a → b (built on demand, see "Polyline stores") */
  get points() {
    return viewOf(ES, this.id).points;
  }

  /** Float32Array: arc length of every point */
  get cum() {
    return viewOf(ES, this.id).cum;
  }
}

/**
 * sidewalk points sit on the terrain + curb; crosswalks / crossings run on the road surface
 * between the heights of their two corner nodes
 */
function snapEdge(S, id) {
  const W = G.world;
  if (!W || !W.heightAt) return;
  const e = S.list[id];
  const X = S.X;
  const Z = S.Z;
  const Y = S.Y;
  const o = S.off[id];
  const last = S.off[id + 1] - 1;
  if (e.type === 'sidewalk') {
    for (let q = o; q <= last; q++) Y[q] = W.heightAt(X[q], Z[q]) + CURB_H;
    return;
  }
  const nodes = roads.sidewalkGraph.nodes;
  for (let q = o; q <= last; q++) {
    if (q === o) Y[q] = nodes[e.a].y;
    else if (q === last) Y[q] = nodes[e.b].y;
    else Y[q] = W.heightAt(X[q], Z[q]);
  }
}

function hasBridge(n) {
  for (let k = 0; k < n.segments.length; k++) if (n.segments[k].bridge) return true;
  return false;
}

function* buildSidewalks(graph) {
  const swNodes = graph.nodes;
  const swEdges = graph.edges;
  const st = net.store;
  const b = new PolyBuilder();
  const mkNode = (x, y, z) => {
    const n = new SwNode(swNodes.length, x, y, z);
    swNodes.push(n);
    return n;
  };
  const mkEdge = (na, nb, type, segment, node) => {
    b.end();
    const e = new SwEdge(swEdges.length, na.id, nb.id, type, segment, node ? node.id : null);
    swEdges.push(e);
    na.edges.push(e.id);
    nb.edges.push(e.id);
    return e;
  };
  const nodes = net.nodes;
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    for (let k = 0; k < n.corners.length; k++) {
      const c = n.corners[k];
      c.swNode = c.poly ? mkNode(c.cx, n.y + CURB_H, c.cz) : null;
    }
  }
  yield;
  const cornerNode = (node, seg, plusSide) => {
    const arms = node.arms;
    const m = arms.length;
    for (let i = 0; i < m; i++) {
      if (arms[i].segment !== seg) continue;
      if (m < 2) return null;
      const c = node.corners[plusSide ? i : (i + m - 1) % m];
      return c ? c.swNode : null;
    }
    return null;
  };
  const segments = net.segments;
  for (let si = 0; si < segments.length; si++) {
    if (due()) yield;
    const seg = segments[si];
    if (!seg.sidewalk) continue;
    const so = st.sOff[si];
    const m = st.sOff[si + 1] - so;
    const off = seg.half + seg.sidewalkWidth * 0.5;
    for (let side = -1; side <= 1; side += 2) {
      // side +1 = right of a → b: the "+" corner at node a, the "−" corner at node b
      let na = cornerNode(seg.a, seg, side > 0);
      let nb = cornerNode(seg.b, seg, side < 0);
      if (na) b.add(na.x, na.y, na.z);
      let x = 0;
      let y = 0;
      let z = 0;
      for (let q = 0; q < m; q++) {
        const p = so + q;
        // mitred normals: unit length at the strip ends, at most 1.12 inside (the walking line
        // stays in the middle of the sidewalk)
        const l = Math.hypot(st.SNX[p], st.SNZ[p]) || 1;
        const k = (q === 0 || q === m - 1 ? 1 / l : Math.min(1, 1.12 / l)) * off * side;
        x = st.SX[p] + st.SNX[p] * k;
        y = st.SY[p] + CURB_H;
        z = st.SZ[p] + st.SNZ[p] * k;
        b.add(x, y, z);
        if (q === 0 && !na) na = mkNode(x, y, z);
      }
      if (!nb) nb = mkNode(x, y, z);
      else b.add(nb.x, nb.y, nb.z);
      mkEdge(na, nb, 'sidewalk', seg, null);
    }
  }
  yield;
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    const m = n.arms.length;
    for (let k = 0; k < n.crosswalks.length; k++) {
      const cw = n.crosswalks[k];
      const c0 = n.corners[(cw.arm + m - 1) % m].swNode;
      const c1 = n.corners[cw.arm].swNode;
      if (!c0 || !c1) continue;
      b.add(c0.x, c0.y, c0.z);
      b.add(cw.x0, cw.y, cw.z0);
      b.add(cw.x1, cw.y, cw.z1);
      b.add(c1.x, c1.y, c1.z);
      cw.edge = mkEdge(c0, c1, 'crosswalk', cw.segment, n).id;
    }
    // arms without a painted crosswalk (alley mouths, tight corners) are still crossed on foot
    if (m >= 3) {
      for (let i = 0; i < m; i++) {
        const A = n.arms[i];
        if (A.segment.gradeSep || A.segment.exclusive) continue;
        let has = false;
        for (let k = 0; k < n.crosswalks.length; k++) if (n.crosswalks[k].arm === i) has = true;
        if (has) continue;
        const c0 = n.corners[(i + m - 1) % m].swNode;
        const c1 = n.corners[i].swNode;
        if (!c0 || !c1 || c0 === c1) continue;
        b.add(c0.x, c0.y, c0.z);
        b.add(c1.x, c1.y, c1.z);
        mkEdge(c0, c1, 'crossing', A.segment, n);
      }
    }
  }
  yield;
  ES = new PolySet(b, snapEdge);
  ES.list = swEdges;
  for (let i = 0; i < swEdges.length; i++) swEdges[i].length = ES.len(i);

  // ---- how every height follows the terrain (see snapEager for the junctions next to bridges)
  eagerNet = [];
  eagerSw = [];
  eagerEdges = [];
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    const eager = hasBridge(n);
    if (eager) eagerNet.push(n);
    for (let k = 0; k < n.corners.length; k++) {
      const v = n.corners[k].swNode;
      if (!v) continue;
      v._m = eager ? SW_EAGER : SW_TERRAIN;
      if (eager) eagerSw.push(v);
    }
  }
  // (a sidewalk end follows its first edge: on the terrain unless that edge is on a bridge)
  const followsTerrain = (v) => {
    if (!v.edges.length) return false;
    const e = swEdges[v.edges[0]];
    return e.type === 'sidewalk' && !(e.segment && e.segment.bridge);
  };
  for (let i = 0; i < swNodes.length; i++) {
    const v = swNodes[i];
    if (v._m === SW_CONST && followsTerrain(v)) v._m = SW_TERRAIN;
  }
  eagerSwS = new Uint8Array(eagerSw.length);
  for (let i = 0; i < eagerSw.length; i++) eagerSwS[i] = followsTerrain(eagerSw[i]) ? 1 : 0;
  for (let i = 0; i < swEdges.length; i++) {
    const e = swEdges[i];
    if (e.segment && e.segment.bridge) ES.hv[i] = HV_FIXED;
    else if (e.type !== 'sidewalk' && e.node !== null && hasBridge(nodes[e.node])) {
      ES.hv[i] = HV_EAGER;
      eagerEdges.push(i);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Heights
// ------------------------------------------------------------------------------------------------
//
// Lane / sidewalk / parking heights follow the final drawn surface: ground roads are draped on
// the terrain (roadmesh), so lane points take G.world.heightAt and sidewalk points heightAt +
// CURB_H; bridge decks keep the strip heights. All of that is a pure function of the terrain and
// is evaluated on first use per lane / edge / node / chunk (ensure(), SwNode.y, parkingSpots).
//
// The exception are the junctions at the ends of bridges, where a corner keeps the deck height
// while the junction is "on deck" (its node more than 0.5 m off the terrain) and the crossings
// take the corner heights as they are at that moment: those few nodes / edges are snapped right
// away, in the order of the former whole-island pass, whenever the terrain changes.

function snapEager() {
  const W = G.world;
  if (!W || !W.heightAt) return;
  for (let i = 0; i < eagerNet.length; i++) {
    const n = eagerNet[i];
    if (Math.abs(n.y - W.heightAt(n.x, n.z)) > 0.5) continue; // on deck
    for (let k = 0; k < n.corners.length; k++) {
      const v = n.corners[k].swNode;
      if (v) v._y = W.heightAt(v.x, v.z) + CURB_H;
    }
  }
  const nodes = roads.sidewalkGraph.nodes;
  const X = ES.X;
  const Z = ES.Z;
  const Y = ES.Y;
  for (let i = 0; i < eagerEdges.length; i++) {
    const e = ES.list[eagerEdges[i]];
    const o = ES.off[e.id];
    const last = ES.off[e.id + 1] - 1;
    for (let q = o; q <= last; q++) {
      if (q === o) Y[q] = nodes[e.a].y;
      else if (q === last) Y[q] = nodes[e.b].y;
      else Y[q] = W.heightAt(X[q], Z[q]);
    }
  }
  for (let i = 0; i < eagerSw.length; i++) {
    const v = eagerSw[i];
    if (eagerSwS[i]) v._y = W.heightAt(v.x, v.z) + CURB_H;
  }
}

/** the terrain changed (or was just built): every lazily snapped height is stale */
function heightsChanged() {
  epoch++;
  dropViews(LS);
  dropViews(ES);
  snapEager();
}

// ------------------------------------------------------------------------------------------------
// Parking
// ------------------------------------------------------------------------------------------------

function snapParking(key, list) {
  parkingEpoch.set(key, epoch);
  const W = G.world;
  if (!W || !W.heightAt) return;
  for (let i = 0; i < list.length; i++) {
    const sp = list[i];
    if (sp.kind === 'roadside') sp.y = W.heightAt(sp.x, sp.z);
  }
}

function* buildParking() {
  parkingByChunk.clear();
  parkingEpoch.clear();
  const segments = net.segments;
  const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  for (let si = 0; si < segments.length; si++) {
    if (due()) yield;
    const seg = segments[si];
    if (!seg.parking) continue;
    const strip = { points: seg.strip, cum: null, length: 0 };
    strip.cum = polyCum(seg.strip);
    strip.length = strip.cum[strip.cum.length - 1];
    const lateral = seg.half - 1.15;
    const count = Math.floor((strip.length - 16) / 6.2);
    for (let i = 0; i < count; i++) {
      const s = 8 + 3.1 + i * 6.2;
      polyPoint(strip, s, p);
      for (let side = -1; side <= 1; side += 2) {
        // side −1 (left of a → b) carries the a → b traffic, so parked cars face a → b there
        const fx = side < 0 ? p.dx : -p.dx;
        const fz = side < 0 ? p.dz : -p.dz;
        const spot = {
          x: p.x + -p.dz * lateral * side,
          y: p.y,
          z: p.z + p.dx * lateral * side,
          yaw: Math.atan2(fx, fz),
          kind: 'roadside',
          segment: seg.id,
          lot: null,
        };
        const key = chunkKey(spot.x, spot.z);
        let list = parkingByChunk.get(key);
        if (!list) {
          list = [];
          parkingByChunk.set(key, list);
        }
        list.push(spot);
      }
    }
  }
  // bays of parking lots (built by the world module), indexed by their own position
  const lots = G.world && G.world.lots ? G.world.lots : NO_SPOTS;
  for (let i = 0; i < lots.length; i++) {
    const spots = lots[i].spots;
    if (!spots) continue;
    for (let k = 0; k < spots.length; k++) {
      const key = chunkKey(spots[k].x, spots[k].z);
      let list = parkingByChunk.get(key);
      if (!list) {
        list = [];
        parkingByChunk.set(key, list);
      }
      list.push(spots[k]);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// System
// ------------------------------------------------------------------------------------------------

function nodeOf(v) {
  return typeof v === 'number' ? net.nodes[v] : v;
}

function segmentOf(v) {
  return typeof v === 'number' ? net.segments[v] : v;
}

function laneOf(v) {
  return typeof v === 'number' ? lanes[v] : v;
}

/** point on a lane / sidewalk edge of this graph (or on any {points, cum, length} polyline) */
function lanePt(l, s, out) {
  return l instanceof Lane ? setPoint(LS, l.id, l.length, s, out) : polyPoint(l, s, out);
}

function edgePt(e, s, out) {
  return e instanceof SwEdge ? setPoint(ES, e.id, e.length, s, out) : polyPoint(e, s, out);
}

/** the whole graph build in small steps (init runs it between frames of the loading screen) */
/** steps of the last init() that ran for 12 ms or longer (ms each; diagnostics) */
const slowSteps = [];

function* build(self) {
  yield* buildLanes();
  yield;
  connectLanes();
  yield;
  // (the little arrays were grown by push: exact-size copies take a third of the memory)
  for (let i = 0; i < lanes.length; i++) {
    if ((i & 255) === 0 && due()) yield;
    const l = lanes[i];
    l.next = l.next.slice();
    l.turns = l.turns.slice();
    l.prev = l.prev.slice();
  }
  for (let i = 0; i < net.segments.length; i++) {
    const seg = net.segments[i];
    seg.lanesFwd = seg.lanesFwd.slice();
    seg.lanesBack = seg.lanesBack.slice();
  }
  self.lanes = lanes;
  yield;
  yield* buildHash(LS);
  self.intersections = net.intersections;
  yield;
  yield* buildSidewalks(self.sidewalkGraph);
  yield;
  for (const v of self.sidewalkGraph.nodes) v.edges = v.edges.slice();
  yield;
  yield* buildHash(ES);
  yield;
  yield* buildParking();
}

export const roads = registerSystem({
  name: 'roads',
  order: 42,

  /** graph nodes: {id, x, y, z, segments, arms, kind, control, signal, crosswalks, poly, corners, deadEnd, radius} (arms: {segment, dx, dz, priority, rule, group}) */
  nodes: [],
  /** segments: {id, a, b, type, cls, lanes, laneWidth, width, half, median, speedLimit, sidewalk, sidewalkWidth, oneWay, parking, divided, ramp, gradeSep, exclusive, traffic, bridge, bridgeKind, points, cum, length, strip, lanesFwd, lanesBack, name} (see roadnet.js mkSeg) */
  segments: [],
  /** all lanes (index = lane id) */
  lanes: [],
  /** nodes with ≥ 3 segments (each has `signal` and `crosswalks`) */
  intersections: [],
  /** {nodes: [{id, x, y, z, edges: [edgeId]}], edges: [{id, a, b, points, cum, length, type: 'sidewalk'|'crosswalk' (painted, signal-timed)|'crossing' (unmarked: alley mouths, tight corners), segment, node}]} */
  sidewalkGraph: { nodes: [], edges: [] },
  /** road type table: lanes per direction, lane width, width, speed limit (m/s), sidewalk width */
  types: ROAD_TYPES,
  /** sidewalk / curb height above the road surface (meters) */
  curbHeight: CURB_H,
  /** signal timing in seconds */
  signalTiming: { green: SIGNAL_GREEN, yellow: SIGNAL_YELLOW, allRed: SIGNAL_ALL_RED, cycle: SIGNAL_CYCLE },
  /** bridge spans: [{segment, kind: 'beam'|'viaduct'|'cable'|'suspension', name, length, deck}] */
  bridges: [],
  /** expressway interchanges: [{x, z, name, nodes: [nodeId]}] */
  interchanges: [],
  /** the network object shared with the world / road meshes (see roadnet.js) */
  net: null,
  /** generation statistics {ms, nodes, segments, km, byType, bridges, interchanges, intersections, signals} */
  stats: null,

  async init() {
    net = getRoadNet();
    this.net = net;
    this.nodes = net.nodes;
    this.segments = net.segments;
    this.bridges = net.bridges;
    this.interchanges = net.interchanges;
    this.stats = net.stats;
    this.sidewalkGraph = { nodes: [], edges: [] };
    // time-sliced: never more than a few tens of milliseconds between two frames of the loader
    const it = build(this);
    let t0 = performance.now();
    slowSteps.length = 0;
    for (;;) {
      const ts = performance.now();
      sliceStart();
      const r = it.next();
      const te = performance.now();
      if (te - ts >= 12) slowSteps.push(Math.round(te - ts));
      if (r.done) break;
      if (te - t0 > 30) {
        await nextTask();
        t0 = performance.now();
      }
    }
    heightsChanged();
    // the terrain is re-flattened (lots, late flatteners): keep the lanes on the drawn surface
    G.events.on('world:heights', heightsChanged);
  },

  /** diagnostics: how many lanes / sidewalk edges were snapped to the terrain / materialised so far */
  lazyInfo() {
    return { epoch, lanes: LS ? { count: LS.count, points: LS.X.length, ...LS.stats } : null, sidewalks: ES ? { count: ES.count, points: ES.X.length, ...ES.stats } : null, slowSteps: slowSteps.slice() };
  },

  start() {
    // G.debug.findDriveSpot / findOpenGround / findSeaSpot / findShore (tests, tools)
    registerTestSpots();
  },

  /**
   * lanePoint(lane, s, out?) → {x, y, z, dx, dz}. Point and unit driving direction on a lane
   * (object or id) at arc length s (clamped to 0..lane.length).
   */
  lanePoint(lane, s, out) {
    return lanePt(laneOf(lane), s, out || { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
  },

  /**
   * connectorPoint(laneA, laneB, t, out?) → {x, y, z, dx, dz}. Smooth path through the
   * intersection from the end of laneA to the start of laneB (t = 0..1, quadratic Bézier).
   */
  connectorPoint(laneA, laneB, t, out) {
    const a = laneOf(laneA);
    const b = laneOf(laneB);
    const o = out || { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    lanePt(a, a.length, _pa);
    lanePt(b, 0, _pb);
    const wx = _pb.x - _pa.x;
    const wz = _pb.z - _pa.z;
    const chord = Math.hypot(wx, wz);
    let cx = (_pa.x + _pb.x) * 0.5;
    let cz = (_pa.z + _pb.z) * 0.5;
    const cross = _pa.dx * _pb.dz - _pa.dz * _pb.dx;
    const dot = _pa.dx * _pb.dx + _pa.dz * _pb.dz;
    if (Math.abs(cross) > 0.15) {
      const ta = (wx * _pb.dz - wz * _pb.dx) / cross;
      if (ta > 0 && ta < chord * 2.5) {
        cx = _pa.x + _pa.dx * ta;
        cz = _pa.z + _pa.dz * ta;
      }
    } else if (dot < 0) {
      // U-turn: bulge forward
      cx += _pa.dx * chord * 0.75;
      cz += _pa.dz * chord * 0.75;
    }
    const u = t < 0 ? 0 : t > 1 ? 1 : t;
    const k0 = (1 - u) * (1 - u);
    const k1 = 2 * (1 - u) * u;
    const k2 = u * u;
    o.x = k0 * _pa.x + k1 * cx + k2 * _pb.x;
    o.z = k0 * _pa.z + k1 * cz + k2 * _pb.z;
    o.y = _pa.y + (_pb.y - _pa.y) * u;
    let dx = 2 * (1 - u) * (cx - _pa.x) + 2 * u * (_pb.x - cx);
    let dz = 2 * (1 - u) * (cz - _pa.z) + 2 * u * (_pb.z - cz);
    const l = Math.hypot(dx, dz);
    if (l > 1e-6) {
      dx /= l;
      dz /= l;
    } else {
      dx = _pa.dx;
      dz = _pa.dz;
    }
    o.dx = dx;
    o.dz = dz;
    return o;
  },

  /**
   * nearestLane(x, z, maxDist?, out?) → {lane, s, dist, x, y, z} | null. Without maxDist the
   * whole network is searched.
   */
  nearestLane(x, z, maxDist, out, all) {
    if (!nearestOn(LS, x, z, maxDist, _near, all ? null : isTrafficLane)) return null;
    const o = out || {};
    o.lane = _near.owner;
    o.s = _near.s;
    o.dist = _near.dist;
    o.x = _near.x;
    o.y = _near.y;
    o.z = _near.z;
    return o;
  },

  /**
   * randomLaneNear(x, z, minR, maxR, rng?) → {lane, s, x, y, z, dx, dz, yaw} | null. A random
   * lane position whose distance from (x, z) is within minR..maxR (spawn helper).
   * `rng` is an RNG instance, a () => float function, or omitted (Math.random).
   */
  randomLaneNear(x, z, minR, maxR, rng) {
    const lo = Math.max(0, minR || 0);
    const hi = Math.max(lo + 1, maxR || lo + 1);
    for (let i = 0; i < 28; i++) {
      const a = rand(rng) * TAU;
      const r = Math.sqrt(lo * lo + (hi * hi - lo * lo) * rand(rng));
      if (!nearestOn(LS, x + Math.cos(a) * r, z + Math.sin(a) * r, 48, _near, isTrafficLane)) continue;
      const d = Math.hypot(_near.x - x, _near.z - z);
      if (d < lo || d > hi) continue;
      const lane = _near.owner;
      const s = _near.s;
      const p = lanePt(lane, s, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
      return { lane, s, x: p.x, y: p.y, z: p.z, dx: p.dx, dz: p.dz, yaw: Math.atan2(p.dx, p.dz) };
    }
    return null;
  },

  /**
   * nearestSegment(x, z, maxDist?) → {segment, t, s, dist, x, y, z} | null (t = 0..1 along the
   * segment, s in meters; measured to the centre line).
   */
  nearestSegment(x, z, maxDist) {
    let best = maxDist === undefined || maxDist === null || maxDist === Infinity ? Infinity : maxDist * maxDist;
    const st = net.store;
    const PX = st.PX;
    const PZ = st.PZ;
    let bq = -1;
    let bt = 0;
    if (best === Infinity || maxDist > 320) {
      for (let i = 0; i < net.segments.length; i++) {
        for (let q = st.pOff[i], e = st.pOff[i + 1] - 1; q < e; q++) {
          closestOnSeg(x, z, PX[q], PZ[q], PX[q + 1], PZ[q + 1], _c);
          if (_c.d2 < best) {
            best = _c.d2;
            bq = q;
            bt = _c.t;
          }
        }
      }
    } else {
      const g = net.edges;
      const x0 = Math.max(g.cx0, Math.floor((x - maxDist) * g.inv));
      const x1 = Math.min(g.cx1, Math.floor((x + maxDist) * g.inv));
      const z0 = Math.max(g.cz0, Math.floor((z - maxDist) * g.inv));
      const z1 = Math.min(g.cz1, Math.floor((z + maxDist) * g.inv));
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const cell = (ix - g.cx0) * g.nz + (iz - g.cz0);
          for (let i = g.start[cell], e = g.start[cell + 1]; i < e; i++) {
            const q = g.items[i];
            closestOnSeg(x, z, PX[q], PZ[q], PX[q + 1], PZ[q + 1], _c);
            if (_c.d2 < best) {
              best = _c.d2;
              bq = q;
              bt = _c.t;
            }
          }
        }
      }
    }
    if (bq < 0) return null;
    const seg = net.segments[st.pSeg[bq]];
    const s = st.PC[bq] + (st.PC[bq + 1] - st.PC[bq]) * bt;
    return {
      segment: seg, t: seg.length > 0 ? s / seg.length : 0, s, dist: Math.sqrt(best),
      x: PX[bq] + (PX[bq + 1] - PX[bq]) * bt, y: st.PY[bq] + (st.PY[bq + 1] - st.PY[bq]) * bt, z: PZ[bq] + (PZ[bq + 1] - PZ[bq]) * bt,
    };
  },

  /**
   * corridorAt(x, z, out?, y?) → {kind, segment, node, lateral, y, bridge}. kind: 0 = off road,
   * 1 = roadway, 2 = sidewalk. `y` is the road surface height (sidewalk tops are `curbHeight`
   * higher). Without `y` the ground-level road wins where a bridge passes over another road;
   * with `y` (e.g. a vehicle's height) the deck at most 1.5 m above it wins.
   */
  corridorAt(x, z, out, y) {
    return corridorAt(net, x, z, out || { kind: 0, segment: null, node: null, lateral: 0, y: 0, bridge: false }, y);
  },

  /** isOnRoad(x, z, y?) → true on a roadway (lanes / intersections; sidewalks do not count). */
  isOnRoad(x, z, y) {
    return corridorAt(net, x, z, _corr, y).kind === 1;
  },

  /**
   * roadInfoAt(x, z, y?) → {segment, type, lateral, node} | null. `lateral` is the signed
   * distance from the centre line (positive = right of the segment direction a → b); `node` is
   * set inside an intersection. `y` picks the deck on bridges (see corridorAt).
   */
  roadInfoAt(x, z, y) {
    corridorAt(net, x, z, _corr, y);
    if (_corr.kind !== 1) return null;
    return { segment: _corr.segment, type: _corr.segment.type, lateral: _corr.lateral, node: _corr.node };
  },

  /**
   * findPath(ax, az, bx, bz) → {points: [{x, y, z}], lanes: [lane], length} | null. Drivable
   * route (A* over the directed road graph, respecting the driving side and turn lanes) from
   * the lane position nearest to a to the lane position nearest to b.
   */
  findPath(ax, az, bx, bz) {
    const A = this.nearestLane(ax, az, undefined, {});
    const B = this.nearestLane(bx, bz, undefined, {});
    if (!A || !B) return null;
    const cwA = carriageway(A.lane);
    const cwB = carriageway(B.lane);
    let chain = null;
    if (cwA === cwB && B.s / B.lane.length >= A.s / A.lane.length - 1e-6) {
      chain = [cwA];
    } else {
      chain = searchCarriageways(cwA, A, cwB, B, bx, bz);
      if (!chain) return null;
    }
    return assemblePath(chain, A, B);
  },

  /**
   * signalState(node, segment) → 'green' | 'yellow' | 'red' | 'none' for traffic arriving at
   * `node` along `segment` (objects or ids). Unsignalled nodes return 'none'.
   */
  signalState(node, segment) {
    const n = nodeOf(node);
    const seg = segmentOf(segment);
    if (!n || !seg || !n.signal) return 'none';
    const arms = n.arms;
    for (let i = 0; i < arms.length; i++) {
      if (arms[i].segment !== seg) continue;
      let t = (G.time.game + n.signalOffset + (arms[i].group === 1 ? SIGNAL_HALF : 0)) % SIGNAL_CYCLE;
      if (t < 0) t += SIGNAL_CYCLE;
      return t < SIGNAL_GREEN ? 'green' : t < SIGNAL_GREEN + SIGNAL_YELLOW ? 'yellow' : 'red';
    }
    return 'none';
  },

  /**
   * approachRule(node, segment) → 'signal' | 'priority' | 'stop' | 'yield' | 'none': the rule for
   * traffic arriving at `node` along `segment` (node.control is the junction's control:
   * 'signal' | 'stop' (all-way) | 'priority' (main road through, side roads stop / yield) | 'none').
   */
  approachRule(node, segment) {
    const n = nodeOf(node);
    const seg = segmentOf(segment);
    if (!n || !seg) return 'none';
    const arms = n.arms;
    for (let i = 0; i < arms.length; i++) if (arms[i].segment === seg) return arms[i].rule || 'none';
    return 'none';
  },

  /** laneRule(lane) → approachRule at the end of a lane (object or id). */
  laneRule(lane) {
    const l = laneOf(lane);
    return l ? this.approachRule(l.to, l.segment) : 'none';
  },

  /** laneSignal(lane) → signal state at the end of a lane (object or id). */
  laneSignal(lane) {
    const l = laneOf(lane);
    return l ? this.signalState(l.to, l.segment) : 'none';
  },

  /**
   * crossingState(node, segment) → 'walk' | 'wait' | 'none' for pedestrians crossing `segment`
   * at `node` (crosswalk edges carry both ids). 'walk' while the crossed road has red and the
   * other phase has green.
   */
  crossingState(node, segment) {
    const n = nodeOf(node);
    const seg = segmentOf(segment);
    if (!n || !seg || !n.signal) return 'none';
    const arms = n.arms;
    for (let i = 0; i < arms.length; i++) {
      if (arms[i].segment !== seg) continue;
      // the other group is green ⇔ this group, shifted by half a cycle, is in its green window
      let t = (G.time.game + n.signalOffset + (arms[i].group === 1 ? 0 : SIGNAL_HALF)) % SIGNAL_CYCLE;
      if (t < 0) t += SIGNAL_CYCLE;
      return t < SIGNAL_GREEN - 2 ? 'walk' : 'wait';
    }
    return 'none';
  },

  /**
   * nearestSidewalk(x, z, maxDist?, out?) → {edge, t, s, dist, x, y, z} | null (t = 0..1 along
   * the edge, s in meters).
   */
  nearestSidewalk(x, z, maxDist, out) {
    if (!nearestOn(ES, x, z, maxDist, _near, null)) return null;
    const o = out || {};
    o.edge = _near.owner;
    o.s = _near.s;
    o.t = _near.owner.length > 0 ? _near.s / _near.owner.length : 0;
    o.dist = _near.dist;
    o.x = _near.x;
    o.y = _near.y;
    o.z = _near.z;
    return o;
  },

  /**
   * randomSidewalkNear(x, z, minR, maxR, rng?) → {edge, t, s, x, y, z, dx, dz} | null. Random
   * point on a sidewalk (never on a crosswalk) within minR..maxR of (x, z).
   */
  randomSidewalkNear(x, z, minR, maxR, rng) {
    const lo = Math.max(0, minR || 0);
    const hi = Math.max(lo + 1, maxR || lo + 1);
    for (let i = 0; i < 28; i++) {
      const a = rand(rng) * TAU;
      const r = Math.sqrt(lo * lo + (hi * hi - lo * lo) * rand(rng));
      if (!nearestOn(ES, x + Math.cos(a) * r, z + Math.sin(a) * r, 40, _near, null)) continue;
      const edge = _near.owner;
      if (edge.type !== 'sidewalk') continue;
      const d = Math.hypot(_near.x - x, _near.z - z);
      if (d < lo || d > hi) continue;
      const p = edgePt(edge, _near.s, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
      return { edge, t: edge.length > 0 ? _near.s / edge.length : 0, s: _near.s, x: p.x, y: p.y, z: p.z, dx: p.dx, dz: p.dz };
    }
    return null;
  },

  /** sidewalkPoint(edge, s, out?) → {x, y, z, dx, dz} at arc length s of a sidewalk edge (object or id). */
  sidewalkPoint(edge, s, out) {
    const e = typeof edge === 'number' ? this.sidewalkGraph.edges[edge] : edge;
    return edgePt(e, s, out || { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
  },

  /**
   * walkPath(ax, az, bx, bz) → {points: [{x, y, z}], edges: [edge], length} | null. Pedestrian
   * route along sidewalks and crosswalks between the sidewalk points nearest to a and b.
   */
  walkPath(ax, az, bx, bz) {
    const graph = this.sidewalkGraph;
    const A = this.nearestSidewalk(ax, az, undefined, {});
    const B = this.nearestSidewalk(bx, bz, undefined, {});
    if (!A || !B) return null;
    const points = [];
    const edges = [];
    const pushPoint = (x, y, z) => {
      const last = points[points.length - 1];
      if (last && Math.abs(last.x - x) < 0.01 && Math.abs(last.z - z) < 0.01) return;
      points.push({ x, y, z });
    };
    const C = ES.C;
    const walkEdge = (e, s0, s1) => {
      edges.push(e);
      setPoint(ES, e.id, e.length, s0, _pa);
      pushPoint(_pa.x, _pa.y, _pa.z);
      const o = ES.off[e.id];
      const n = ES.off[e.id + 1] - o;
      if (s1 >= s0) {
        for (let k = o; k < o + n; k++) if (C[k] > s0 + 0.01 && C[k] < s1 - 0.01) pushPoint(ES.X[k], ES.Y[k], ES.Z[k]);
      } else {
        for (let k = o + n - 1; k >= o; k--) if (C[k] < s0 - 0.01 && C[k] > s1 + 0.01) pushPoint(ES.X[k], ES.Y[k], ES.Z[k]);
      }
      setPoint(ES, e.id, e.length, s1, _pa);
      pushPoint(_pa.x, _pa.y, _pa.z);
    };
    if (A.edge === B.edge) {
      walkEdge(A.edge, A.s, B.s);
    } else {
      // A* over sidewalk nodes, seeded with both ends of the start edge
      const n = graph.nodes.length;
      const g = new Float64Array(n).fill(Infinity);
      const from = new Int32Array(n).fill(-1);
      const via = new Int32Array(n).fill(-1);
      const closed = new Uint8Array(n);
      const heap = new MinHeap();
      const h = (id) => Math.hypot(graph.nodes[id].x - B.x, graph.nodes[id].z - B.z);
      g[A.edge.a] = A.s;
      g[A.edge.b] = A.edge.length - A.s;
      heap.push(g[A.edge.a] + h(A.edge.a), A.edge.a);
      heap.push(g[A.edge.b] + h(A.edge.b), A.edge.b);
      let bestGoal = Infinity;
      let goalNode = -1;
      while (heap.size > 0) {
        const fTop = heap.keys[0];
        if (fTop >= bestGoal) break;
        const cur = heap.pop();
        if (closed[cur]) continue;
        closed[cur] = 1;
        if (cur === B.edge.a || cur === B.edge.b) {
          const total = g[cur] + (cur === B.edge.a ? B.s : B.edge.length - B.s);
          if (total < bestGoal) {
            bestGoal = total;
            goalNode = cur;
          }
        }
        const list = graph.nodes[cur].edges;
        for (let i = 0; i < list.length; i++) {
          const e = graph.edges[list[i]];
          const other = e.a === cur ? e.b : e.a;
          const cost = g[cur] + e.length;
          if (cost < g[other]) {
            g[other] = cost;
            from[other] = cur;
            via[other] = e.id;
            heap.push(cost + h(other), other);
          }
        }
      }
      if (goalNode < 0) return null;
      const nodeChain = [];
      for (let c = goalNode; c >= 0; c = from[c]) nodeChain.push(c);
      nodeChain.reverse();
      const first = nodeChain[0];
      walkEdge(A.edge, A.s, first === A.edge.a ? 0 : A.edge.length);
      for (let i = 1; i < nodeChain.length; i++) {
        const e = graph.edges[via[nodeChain[i]]];
        if (e.a === nodeChain[i - 1]) walkEdge(e, 0, e.length);
        else walkEdge(e, e.length, 0);
      }
      walkEdge(B.edge, goalNode === B.edge.a ? 0 : B.edge.length, B.s);
    }
    let length = 0;
    for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    return { points, edges, length };
  },

  /**
   * parkingSpots(cx, cz) → [{x, y, z, yaw, kind: 'roadside'|'lot', segment, lot}] parking
   * transforms inside a chunk (roadside bays of streets with `parking`, plus the bays of
   * parking lots). The returned array is shared — do not modify it.
   */
  parkingSpots(cx, cz) {
    const key = cx * 64 + cz;
    const list = parkingByChunk.get(key);
    if (!list) return NO_SPOTS;
    if (parkingEpoch.get(key) !== epoch) snapParking(key, list);
    return list;
  },
});

// ------------------------------------------------------------------------------------------------
// Vehicle path finding
// ------------------------------------------------------------------------------------------------

function endNodeOf(cw) {
  const seg = net.segments[cw >> 1];
  return cw & 1 ? seg.a : seg.b;
}

function successors(cw, out) {
  out.length = 0;
  const seg = net.segments[cw >> 1];
  const n = endNodeOf(cw);
  const arms = n.arms;
  if (arms.length === 1) {
    const back = cw ^ 1;
    if (carriagewayLanes(back).length) out.push(back);
    return out;
  }
  for (let i = 0; i < arms.length; i++) {
    const B = arms[i];
    if (B.segment === seg || B.segment.traffic === false) continue;
    const next = B.segment.id * 2 + (B.atA ? 0 : 1);
    if (carriagewayLanes(next).length) out.push(next);
  }
  return out;
}

function searchCarriageways(cwA, A, cwB, B, bx, bz) {
  const count = net.segments.length * 2;
  const g = new Float64Array(count).fill(Infinity);
  const from = new Int32Array(count).fill(-1);
  const closed = new Uint8Array(count);
  const heap = new MinHeap();
  // straight-line distance from the end node of a carriageway (minus the intersection size, so
  // the estimate never exceeds the real remaining distance)
  // costs are travel times (s) at the speed limits plus a small penalty per intersection; the
  // heuristic is the straight distance at the top speed (admissible)
  const h = (cw) => {
    const n = endNodeOf(cw);
    const d = Math.hypot(n.x - bx, n.z - bz) - 40;
    return d > 0 ? d / 28 : 0;
  };
  const time = (seg) => seg.length / Math.max(4, seg.speedLimit) + (seg.ramp ? 0 : 1.5);
  // g[cw] = time when the END of carriageway cw is reached
  g[cwA] = (A.lane.length - A.s) / Math.max(4, A.lane.speedLimit);
  heap.push(g[cwA] + h(cwA), cwA);
  let bestGoal = Infinity;
  let goalFrom = -1;
  const succ = [];
  while (heap.size > 0) {
    // every remaining candidate is at least as long as the best complete route
    if (heap.keys[0] >= bestGoal) break;
    const cur = heap.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    successors(cur, succ);
    for (let i = 0; i < succ.length; i++) {
      const next = succ[i];
      if (next === cwB) {
        const total = g[cur] + B.s / Math.max(4, B.lane.speedLimit);
        if (total < bestGoal) {
          bestGoal = total;
          goalFrom = cur;
        }
      }
      const cost = g[cur] + time(net.segments[next >> 1]);
      if (cost < g[next]) {
        g[next] = cost;
        from[next] = cur;
        heap.push(cost + h(next), next);
      }
    }
  }
  if (goalFrom < 0) return null;
  const chain = [cwB];
  // `from` describes the tree up to goalFrom; cwB itself may also be an interior tree node
  for (let c = goalFrom, guard = 0; c >= 0 && guard < count + 2; c = from[c], guard++) {
    chain.push(c);
    if (c === cwA) break;
  }
  chain.reverse();
  return chain[0] === cwA ? chain : null;
}

function smooth01(t) {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  return u * u * (3 - 2 * u);
}

function assemblePath(chain, A, B) {
  // lane pairs (entry, exit) per carriageway
  const pairs = [];
  let cur = A.lane;
  for (let k = 0; k < chain.length - 1; k++) {
    const nextCw = chain[k + 1];
    const last = k + 1 === chain.length - 1;
    let bestL = null;
    let bestN = null;
    let bestCost = Infinity;
    const list = carriagewayLanes(chain[k]);
    for (let i = 0; i < list.length; i++) {
      const L = list[i];
      for (let q = 0; q < L.next.length; q++) {
        const N = lanes[L.next[q]];
        if (carriageway(N) !== nextCw) continue;
        const cost = Math.abs(L.index - cur.index) * 2 + (last ? Math.abs(N.index - B.lane.index) : 0);
        if (cost < bestCost) {
          bestCost = cost;
          bestL = L;
          bestN = N;
        }
      }
    }
    if (!bestL) return null;
    pairs.push([cur, bestL]);
    cur = bestN;
  }
  pairs.push([cur, B.lane]);

  const points = [];
  const outLanes = [];
  const push = (x, y, z) => {
    const last = points[points.length - 1];
    if (last && Math.abs(last.x - x) < 0.01 && Math.abs(last.z - z) < 0.01) return;
    points.push({ x, y, z });
  };
  for (let k = 0; k < pairs.length; k++) {
    const E = pairs[k][0];
    const X = pairs[k][1];
    if (outLanes[outLanes.length - 1] !== E) outLanes.push(E);
    if (X !== E) outLanes.push(X);
    const u0 = k === 0 ? A.s / A.lane.length : 0;
    const u1 = k === pairs.length - 1 ? B.s / B.lane.length : 1;
    const span = Math.max(1e-6, u1 - u0);
    const emit = (u) => {
      lanePt(E, u * E.length, _pa);
      if (X === E) {
        push(_pa.x, _pa.y, _pa.z);
        return;
      }
      lanePt(X, u * X.length, _pb);
      const w = smooth01(((u - u0) / span - 0.15) / 0.7);
      push(_pa.x + (_pb.x - _pa.x) * w, _pa.y + (_pb.y - _pa.y) * w, _pa.z + (_pb.z - _pa.z) * w);
    };
    emit(u0);
    for (let i = LS.off[E.id] + 1, e = LS.off[E.id + 1] - 1; i < e; i++) {
      const u = LS.C[i] / E.length;
      if (u > u0 + 1e-4 && u < u1 - 1e-4) emit(u);
    }
    emit(u1);
    if (k < pairs.length - 1) {
      const N = pairs[k + 1][0];
      for (let q = 1; q <= 3; q++) {
        roads.connectorPoint(X, N, q / 4, _pa);
        push(_pa.x, _pa.y, _pa.z);
      }
    }
  }
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  return { points, lanes: outLanes, length };
}

export default roads;
