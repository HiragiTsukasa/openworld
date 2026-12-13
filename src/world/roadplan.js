// MUGEN CITY — the road plan of 無限島 (pure generator used by roadnet.js).
//
// Builds the planar RoadGraph of the whole island, in priority order:
//   1. expressways (grade separated): the ring around the island with the bay bridge, the
//      central W–E expressway through the north of the city, the N–S expressway through the east
//      plains, and the spur over the big suspension bridge to 焔島
//   2. city arterials (hand-designed, spline smoothed)
//   3. airport (runway + taxiways: exclusive, never joined by roads)
//   4. rural roads to every town / site (terrain-aware A* on a 32 m cost grid: grade, water,
//      altitude), mountain switchbacks up to the observatory and the crater rim
//   5. diamond interchanges where chosen roads pass under an expressway
//   6. district street networks (per-district orientation, block sizes, warped / jittered
//      grids, missing links, T-junctions, diagonals, cul-de-sacs, alleys) and town grids
//   7. dirt tracks (forest, desert, farms, beach, canyon floor)
//   8. clean-up: dead-end extension, stub pruning, component connection, chain merging
// Everything is deterministic from the world seed.

import { RNG } from '../core/rng.js';
import * as HF from './heightfield.js';
import * as I from './island.js';
import { createNoise } from './wnoise.js';
import { RoadGraph, chaikin, simplify, resample, densify, polyLength } from './roadgraph.js';
import { catmullRom } from './geo2d.js';
import { due } from './slice.js';

const HALF = 8192;

// ------------------------------------------------------------------------------------------------
// road classes (attrs shared by every edge of one road / district class so chains can merge)
// ------------------------------------------------------------------------------------------------

/** base attributes per class; `half` = half the roadway + sidewalk reach (for separation tests) */
export const CLASS = {
  expressway: { type: 'expressway', lanes: 2, laneWidth: 3.6, median: 3, shoulder: 2.5, sidewalk: 0, speed: 27.8, gradeSep: true, maxGrade: 0.055 },
  expressway3: { type: 'expressway', lanes: 3, laneWidth: 3.6, median: 3, shoulder: 2.5, sidewalk: 0, speed: 27.8, gradeSep: true, maxGrade: 0.055 },
  ramp: { type: 'expressway', lanes: 1, laneWidth: 4, median: 0, shoulder: 1.5, sidewalk: 0, speed: 16.7, gradeSep: true, ramp: true, oneWay: true, maxGrade: 0.09 },
  arterial: { type: 'arterial', lanes: 2, laneWidth: 3.4, median: 1.6, shoulder: 0, sidewalk: 3.5, speed: 16.7, maxGrade: 0.08 },
  street: { type: 'street', lanes: 1, laneWidth: 3.25, median: 0, shoulder: 0, sidewalk: 2.5, speed: 11.1, maxGrade: 0.12 },
  narrow: { type: 'street', lanes: 1, laneWidth: 2.9, median: 0, shoulder: 0, sidewalk: 1.6, speed: 8.3, maxGrade: 0.12 },
  alley: { type: 'alley', lanes: 1, laneWidth: 2.6, median: 0, shoulder: 0, sidewalk: 0, speed: 5.6, maxGrade: 0.12 },
  alley1: { type: 'alley', lanes: 1, laneWidth: 3.2, median: 0, shoulder: 0, sidewalk: 0, speed: 5.6, oneWay: true, maxGrade: 0.12 },
  rural: { type: 'rural', lanes: 1, laneWidth: 3.25, median: 0, shoulder: 0.75, sidewalk: 0, speed: 16.7, maxGrade: 0.1 },
  mountain: { type: 'rural', lanes: 1, laneWidth: 3.1, median: 0, shoulder: 0.5, sidewalk: 0, speed: 11.1, maxGrade: 0.115 },
  dirt: { type: 'dirt', lanes: 1, laneWidth: 2.4, median: 0, shoulder: 0.4, sidewalk: 0, speed: 8.3, maxGrade: 0.115 },
  runway: { type: 'runway', lanes: 1, laneWidth: 20, median: 0, shoulder: 2.5, sidewalk: 0, speed: 80, exclusive: true, maxGrade: 0.01 },
  taxiway: { type: 'taxiway', lanes: 1, laneWidth: 9, median: 0, shoulder: 1.5, sidewalk: 0, speed: 12, exclusive: true, maxGrade: 0.02 },
};

/** attrs(cls, extra) → new attrs object (copy of the class + extra fields + derived widths) */
export function attrs(cls, extra) {
  const a = Object.assign({}, CLASS[cls], extra || {});
  a.cls = cls;
  const lanesTotal = a.oneWay ? a.lanes : a.lanes * 2;
  a.width = lanesTotal * a.laneWidth + a.median + a.shoulder * 2 + (a.parking ? 4.6 : 0);
  a.half = a.width / 2 + (a.sidewalk || 0);
  return a;
}

// ------------------------------------------------------------------------------------------------
// terrain cost grid + A* router
// ------------------------------------------------------------------------------------------------

const CELL = 32;
const GX0 = -6656;
const GZ0 = -7424;
const GNX = 460;
const GNZ = 464;
const NCELL = GNX * GNZ;
let gridH = null;
let gridW = null;
const DIRS = [];
for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]]) {
  DIRS.push({ dx, dz, len: Math.hypot(dx, dz) * CELL });
}

function* buildCostGrid(water) {
  gridH = new Float32Array(NCELL);
  gridW = new Uint8Array(NCELL);
  const H = HF.state.H;
  const GN = HF.GN;
  const wq = { level: 0, dist: 0, kind: 0, width: 0 };
  for (let iz = 0; iz < GNZ; iz++) {
    if (due()) yield;
    for (let ix = 0; ix < GNX; ix++) {
      const x = GX0 + ix * CELL + 16;
      const z = GZ0 + iz * CELL + 16;
      const gx = Math.min(GN - 1, (x + HALF) / 8);
      const gz = Math.min(GN - 1, (z + HALF) / 8);
      const h = H[gz * GN + gx];
      const c = iz * GNX + ix;
      gridH[c] = h;
      if (h < 0.6 || HF.coastRaw(x, z) < 8) gridW[c] = 1;
      else if (water) {
        water(x, z, wq);
        if (wq.kind && wq.dist < 6) gridW[c] = 2;
      }
    }
  }
}

function cellOf(x, z) {
  let ix = Math.floor((x - GX0) / CELL);
  let iz = Math.floor((z - GZ0) / CELL);
  ix = ix < 0 ? 0 : ix >= GNX ? GNX - 1 : ix;
  iz = iz < 0 ? 0 : iz >= GNZ ? GNZ - 1 : iz;
  return iz * GNX + ix;
}

let AG = null;
let AF = null;
let AS = null;
const touched = [];

/** heap keyed by f over cell indices (typed arrays, grows as needed) */
class CellHeap {
  constructor() {
    this.k = new Float64Array(1 << 16);
    this.v = new Int32Array(1 << 16);
    this.n = 0;
  }
  push(key, val) {
    if (this.n >= this.k.length) {
      const k = new Float64Array(this.k.length * 2);
      k.set(this.k);
      const v = new Int32Array(this.v.length * 2);
      v.set(this.v);
      this.k = k;
      this.v = v;
    }
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= key) break;
      this.k[i] = this.k[p];
      this.v[i] = this.v[p];
      i = p;
    }
    this.k[i] = key;
    this.v[i] = val;
  }
  pop() {
    const top = this.v[0];
    const key = this.k[--this.n];
    const val = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] < this.k[c]) c++;
      if (this.k[c] >= key) break;
      this.k[i] = this.k[c];
      this.v[i] = this.v[c];
      i = c;
    }
    this.k[i] = key;
    this.v[i] = val;
    return top;
  }
}
const heap = new CellHeap();

/**
 * route(ax, az, bx, bz, P) → [{x, z}] cell path a → b (terrain cost: length, grade, water,
 * altitude) or null. P: {gmax, slopeK, overK, water, sea, alt, margin, avoid(x, z) → extra / m}
 */
function route(ax, az, bx, bz, P) {
  if (!AG) {
    AG = new Float32Array(NCELL);
    AF = new Int32Array(NCELL);
    AS = new Uint8Array(NCELL);
  }
  for (let i = 0; i < touched.length; i++) AS[touched[i]] = 0;
  touched.length = 0;
  heap.n = 0;
  const s = cellOf(ax, az);
  const t = cellOf(bx, bz);
  const tx = t % GNX;
  const tz = (t / GNX) | 0;
  const m = Math.ceil((P.margin || 1600) / CELL);
  const x0 = Math.max(0, Math.min(s % GNX, tx) - m);
  const x1 = Math.min(GNX - 1, Math.max(s % GNX, tx) + m);
  const z0 = Math.max(0, Math.min((s / GNX) | 0, tz) - m);
  const z1 = Math.min(GNZ - 1, Math.max((s / GNX) | 0, tz) + m);
  const gmax = P.gmax;
  const slopeK = P.slopeK || 40;
  const overK = P.overK || 400;
  const wCost = P.water === undefined ? 10 : P.water;
  const sCost = P.sea === undefined ? 200 : P.sea;
  const alt = P.alt || 0;
  AG[s] = 0;
  AF[s] = -1;
  AS[s] = 1;
  touched.push(s);
  heap.push(Math.hypot(bx - ax, bz - az), s);
  let found = false;
  let guard = 0;
  while (heap.n > 0 && guard++ < 600000) {
    const cur = heap.pop();
    if (AS[cur] === 2) continue;
    AS[cur] = 2;
    if (cur === t) {
      found = true;
      break;
    }
    const cx = cur % GNX;
    const cz = (cur / GNX) | 0;
    const hc = gridH[cur];
    const gc = AG[cur];
    for (let d = 0; d < 16; d++) {
      const D = DIRS[d];
      const nx = cx + D.dx;
      const nz = cz + D.dz;
      if (nx < x0 || nx > x1 || nz < z0 || nz > z1) continue;
      const n = nz * GNX + nx;
      if (AS[n] === 2) continue;
      const len = D.len;
      const hn = gridH[n];
      const g = Math.abs(hn - hc) / len;
      let c = len * (1 + slopeK * g * g);
      if (g > gmax) c += len * overK * (g - gmax);
      const w = gridW[n];
      if (w === 1) c += len * sCost;
      else if (w === 2) c += len * wCost;
      // knight / diagonal moves must not skip over water
      if (D.dx * D.dx + D.dz * D.dz > 1) {
        const mid = ((cz + nz) >> 1) * GNX + ((cx + nx) >> 1);
        const wm = gridW[mid];
        if (wm === 1) c += len * sCost;
        else if (wm === 2) c += len * wCost;
      }
      if (alt) c += len * alt * (hn > 0 ? hn : 0);
      if (P.avoid) {
        const ex = P.avoid(GX0 + nx * CELL + 16, GZ0 + nz * CELL + 16);
        if (ex) c += len * ex;
      }
      const ng = gc + c;
      if (AS[n] === 1 && ng >= AG[n]) continue;
      if (AS[n] === 0) touched.push(n);
      AS[n] = 1;
      AG[n] = ng;
      AF[n] = cur;
      const hx = GX0 + nx * CELL + 16 - bx;
      const hz = GZ0 + nz * CELL + 16 - bz;
      heap.push(ng + Math.sqrt(hx * hx + hz * hz), n);
    }
  }
  if (!found) return null;
  const cells = [];
  for (let c = t; c >= 0; c = AF[c]) cells.push(c);
  cells.reverse();
  const pts = cells.map((c) => ({ x: GX0 + (c % GNX) * CELL + 16, z: GZ0 + ((c / GNX) | 0) * CELL + 16 }));
  pts[0] = { x: ax, z: az };
  pts[pts.length - 1] = { x: bx, z: bz };
  return pts;
}

/** remove out-and-back spikes (vertices where the polyline turns back on itself) */
function despike(pts) {
  let p = pts.slice();
  for (let pass = 0; pass < 8; pass++) {
    const out = [p[0]];
    let changed = false;
    for (let i = 1; i < p.length - 1; i++) {
      const a = out[out.length - 1];
      const b = p[i];
      const c = p[i + 1];
      const ux = b.x - a.x;
      const uz = b.z - a.z;
      const vx = c.x - b.x;
      const vz = c.z - b.z;
      const lu = Math.hypot(ux, uz);
      const lv = Math.hypot(vx, vz);
      // retraces its own line (an out-and-back spike, not a hairpin with a lateral offset)
      const back = lu > 0 && lv > 0 && (ux * vx + uz * vz) / (lu * lv) < -0.8 && Math.abs(ux * vz - uz * vx) / lu < 10;
      if (lu < 0.5 || back) {
        changed = true;
        continue;
      }
      out.push(b);
    }
    out.push(p[p.length - 1]);
    p = out;
    if (!changed) break;
  }
  return p;
}

/** give sharp switchback corners (turning more than ~115°) a drivable loop of radius ~R */
function hairpins(pts, R) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const v = pts[i];
    const a = out[out.length - 1];
    const b = pts[i + 1];
    let ax = a.x - v.x;
    let az = a.z - v.z;
    let bx = b.x - v.x;
    let bz = b.z - v.z;
    const la = Math.hypot(ax, az);
    const lb = Math.hypot(bx, bz);
    if (la < 1 || lb < 1) {
      out.push(v);
      continue;
    }
    ax /= la;
    az /= la;
    bx /= lb;
    bz /= lb;
    if (ax * bx + az * bz < Math.cos((65 * Math.PI) / 180)) {
      out.push(v);
      continue;
    }
    // outward bisector (away from the inside of the bend)
    let ox = -(ax + bx);
    let oz = -(az + bz);
    const lo = Math.hypot(ox, oz) || 1;
    ox /= lo;
    oz /= lo;
    // the side of the incoming leg: rotate the outward direction towards it
    const side = ax * -oz + az * ox > 0 ? 1 : -1;
    const rot = (deg) => {
      const t = (deg * Math.PI) / 180;
      const c = Math.cos(t);
      const s = Math.sin(t);
      return { x: ox * c - oz * s, z: ox * s + oz * c };
    };
    const p1 = rot(75 * side);
    const p2 = rot(-75 * side);
    out.push({ x: v.x + p1.x * R * 0.9 + ox * R * 0.2, z: v.z + p1.z * R * 0.9 + oz * R * 0.2 });
    out.push({ x: v.x + ox * R * 1.25, z: v.z + oz * R * 1.25 });
    out.push({ x: v.x + p2.x * R * 0.9 + ox * R * 0.2, z: v.z + p2.z * R * 0.9 + oz * R * 0.2 });
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** smooth an A* cell path into a drivable centreline */
function smoothPath(pts, tol, iters, step) {
  let p = hairpins(despike(simplify(despike(pts), tol)), 11);
  p = chaikin(p, iters);
  return untangle(resample(p, step));
}

const segCross = (a, b, c, d) => {
  const d1 = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  const d2 = (b.x - a.x) * (d.z - a.z) - (b.z - a.z) * (d.x - a.x);
  const d3 = (d.x - c.x) * (a.z - c.z) - (d.z - c.z) * (a.x - c.x);
  const d4 = (d.x - c.x) * (b.z - c.z) - (d.z - c.z) * (b.x - c.x);
  return d1 * d2 < 0 && d3 * d4 < 0;
};

/**
 * remove self-crossings of a centreline (a simplified switchback can fold over itself): the
 * part between two crossing pieces is traversed the other way round (2-opt), which turns the
 * figure-of-eight into a plain hairpin loop without changing any point
 */
function untangle(p) {
  const C = 24;
  for (let pass = 0; pass < 12; pass++) {
    const grid = new Map();
    for (let i = 0; i + 1 < p.length; i++) {
      const x0 = Math.min(p[i].x, p[i + 1].x);
      const x1 = Math.max(p[i].x, p[i + 1].x);
      const z0 = Math.min(p[i].z, p[i + 1].z);
      const z1 = Math.max(p[i].z, p[i + 1].z);
      for (let gx = Math.floor(x0 / C); gx <= Math.floor(x1 / C); gx++) {
        for (let gz = Math.floor(z0 / C); gz <= Math.floor(z1 / C); gz++) {
          const k = gx * 100003 + gz;
          let l = grid.get(k);
          if (!l) grid.set(k, (l = []));
          l.push(i);
        }
      }
    }
    let hit = null;
    for (const l of grid.values()) {
      for (let u = 0; u < l.length && !hit; u++) {
        for (let v = 0; v < l.length; v++) {
          const i = l[u];
          const j = l[v];
          if (j <= i + 1) continue;
          if (segCross(p[i], p[i + 1], p[j], p[j + 1])) {
            hit = [i, j];
            break;
          }
        }
      }
      if (hit) break;
    }
    if (!hit) return p;
    const [i, j] = hit;
    const mid = p.slice(i + 1, j + 1).reverse();
    p = p.slice(0, i + 1).concat(mid, p.slice(j + 1));
  }
  return p;
}

/** route through waypoints (legs may be {direct: true}) → smoothed polyline */
function routeVia(wps, P, smooth) {
  const it = routeViaSliced(wps, P, smooth);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** routeVia as a generator: may yield after every leg (time-sliced loading) */
function* routeViaSliced(wps, P, smooth) {
  let all = [];
  for (let i = 0; i < wps.length - 1; i++) {
    if (i > 0 && due()) yield;
    const a = wps[i];
    const b = wps[i + 1];
    let leg = null;
    if (b.direct) leg = densify([{ x: a.x, z: a.z }, { x: b.x, z: b.z }], CELL);
    else leg = route(a.x, a.z, b.x, b.z, P);
    if (!leg) leg = densify([{ x: a.x, z: a.z }, { x: b.x, z: b.z }], CELL);
    if (all.length) {
      leg = leg.slice(1);
      // undo out-and-back detours at the waypoint (the route reaches it and turns back)
      while (all.length >= 3 && leg.length >= 2 && Math.hypot(all[all.length - 2].x - leg[0].x, all[all.length - 2].z - leg[0].z) < CELL * 1.1) {
        all.pop();
        leg.shift();
      }
    }
    all = all.concat(leg);
  }
  if (due()) yield;
  // keep direct legs straight: simplify keeps their ends, chaikin rounds only the joints
  return smoothPath(all, smooth.tol, smooth.iters, smooth.step);
}

const P_EXPRESS = { gmax: 0.05, slopeK: 60, overK: 250, water: 10, sea: 90, alt: 0.0008, margin: 1000 };
const P_RURAL = { gmax: 0.085, slopeK: 50, overK: 500, water: 25, sea: 400, alt: 0.0006, margin: 1400 };
const P_MOUNTAIN = { gmax: 0.095, slopeK: 25, overK: 900, water: 40, sea: 400, alt: 0, margin: 900 };
const P_CITY = { gmax: 0.07, slopeK: 40, overK: 900, water: 30, sea: 400, alt: 0, margin: 500 };
const P_DIRT = { gmax: 0.13, slopeK: 15, overK: 300, water: 30, sea: 400, alt: 0, margin: 900 };

/** too steep to build as drawn? (local grade over ~16 m pieces, overall grade end to end) */
function steep(pts, local, overall) {
  const d = densify(pts, 16);
  let h0 = HF.gridHeight(d[0].x, d[0].z);
  const hs = h0;
  for (let i = 1; i < d.length; i++) {
    const h = HF.gridHeight(d[i].x, d[i].z);
    const l = Math.hypot(d[i].x - d[i - 1].x, d[i].z - d[i - 1].z);
    if (l > 1 && Math.abs(h - h0) / l > local) return true;
    h0 = h;
  }
  return Math.abs(h0 - hs) / Math.max(1, polyLength(d)) > overall;
}

/** does the straight link a → b cross a grade separated or exclusive road? */
function crossesSep(G, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l = Math.hypot(dx, dz);
  if (l < 1) return false;
  const hit = G.rayHit(a.x + (dx / l) * 0.5, a.z + (dz / l) * 0.5, dx / l, dz / l, l - 1, (e) => !!e.attrs.gradeSep || !!e.attrs.exclusive);
  return !!hit;
}

/** a city road along control points; legs over steep ground are routed (winding hill roads) */
function cityRoad(ctrl, loop) {
  const pts = spline(ctrl, 8, loop);
  if (loop || !steep(pts, 0.11, 0.075)) return pts;
  return routeVia(ctrl.map(([x, z]) => wp(x, z)), P_CITY, { tol: 10, iters: 3, step: 7 });
}

const wp = (x, z, direct) => ({ x, z, direct: !!direct });

/** closed loops are inserted as two halves (an edge can not start and end at one node) */
function insertLoop(G, pts, A, opts) {
  const m = pts.length >> 1;
  G.insert(pts.slice(0, m + 1), A, opts);
  G.insert(pts.slice(m), A, opts);
}

/** move the first / last waypoint of a route onto the nearest existing expressway */
function anchorEnds(G, wps) {
  const out = wps.slice();
  for (const k of [0, out.length - 1]) {
    const h = G.nearestEdge(out[k].x, out[k].z, 700, (e) => !!e.attrs.gradeSep && !e.attrs.ramp);
    if (h) out[k] = wp(h.x, h.z);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// layout data
// ------------------------------------------------------------------------------------------------

/** bay bridge (ring, cable-stayed) and the 焔島 suspension bridge end points (land on both sides) */
export const BAY_BRIDGE = { ax: 4470, az: -1640, bx: 4370, bz: 720, name: 'ムゲンベイブリッジ', kind: 'cable' };
export const HOMURA_BRIDGE = { ax: 1430, az: 2560, bx: 1330, bz: 5080, name: '焔島大橋', kind: 'suspension' };

const RING = [
  wp(-1200, 1960), wp(-2350, 2000), wp(-3300, 2080), wp(-4300, 1880), wp(-4520, 1300), wp(-5020, 0),
  wp(-5300, -2300), wp(-5450, -3500), wp(-5100, -4700), wp(-4000, -5450), wp(-2700, -5420),
  wp(-1500, -5180), wp(-300, -5450), wp(900, -5600), wp(2200, -5250), wp(3300, -4650), wp(4250, -3750),
  wp(4650, -2600), wp(BAY_BRIDGE.ax, BAY_BRIDGE.az), wp(BAY_BRIDGE.bx, BAY_BRIDGE.bz, true), wp(3700, 800),
  wp(2900, 900), wp(2300, 1350), wp(1500, 1960), wp(200, 2010), wp(-1200, 1960),
];
const CENTRAL_EXPRESS = [
  wp(-5020, -350), wp(-4000, -700), wp(-3000, -900), wp(-2100, -1180), wp(-1000, -1290), wp(0, -1270),
  wp(1000, -1260), wp(2000, -1230), wp(2900, -1330), wp(3700, -1560), wp(4300, -1900),
];
const NORTH_EXPRESS = [wp(2350, -1240), wp(3150, -2300), wp(3550, -3400), wp(3750, -4300)];

/** city arterials (control points, Catmull-Rom); `ic` lists interchange hints */
const ARTERIALS = [
  { name: '無限大通り', pts: [[-2300, -60], [-1500, -20], [-700, 0], [0, 0], [700, 40], [1400, 120], [2100, 260], [2800, 420]] },
  { name: '中央通り', pts: [[-20, -1560], [-30, -900], [0, 0], [30, 700], [0, 1400], [-60, 2250], [-80, 2700]] },
  { name: '環状通り', loop: true, pts: [[-1250, -350], [-900, -980], [-150, -955], [700, -950], [1250, -450], [1350, 300], [1000, 950], [250, 1150], [-600, 1050], [-1200, 600]] },
  { name: '港通り', pts: [[1250, -450], [1800, -620], [2350, -680], [2950, -620], [3150, -300]] },
  { name: '空港通り', pts: [[1350, 300], [2000, 620], [2700, 1080], [2920, 1450], [3020, 1790], [3500, 1835], [4000, 1840], [4500, 1820]] },
  { name: '学園通り', pts: [[-900, -980], [-1500, -820], [-2050, -600], [-2350, -350]] },
  { name: '南通り', pts: [[-1200, 600], [-1650, 1200], [-1950, 1900], [-2150, 2620]] },
  { name: '東通り', pts: [[1000, 950], [1700, 1300], [2300, 1700], [2800, 2350]] },
  { name: 'ヒルズ通り', pts: [[-105, -1330], [-250, -1390], [-330, -1520]] },
  { name: '北通り', pts: [[700, -950], [790, -1300], [840, -1560]] },
  { name: '浜通り', pts: [[-2150, 2620], [-1100, 2660], [-200, 2690], [700, 2660], [1600, 2600], [2500, 2520], [3100, 2440]] },
];

/** diamond interchanges: crossing of an expressway with the named road near (x, z) */
const INTERCHANGES = [
  { x: 0, z: -1270, road: '中央通り' },
  { x: -1610, z: -1000, road: '学園IC', link: [[-1500, -820], [-1650, -1180]] },
  { x: 1800, z: -1240, road: '工業IC', link: [[1800, -620], [1900, -1700]] },
  { x: -60, z: 2010, road: '中央通り' },
  { x: 2050, z: 1540, road: '東通り' },
  { x: -1950, z: 1980, road: '南通り' },
];

/** district street parameters by district id */
const STREETS = {
  central: { theta: 0.0, bu: [85, 125], bv: [70, 105], keep: 0.95, warp: 0, alleys: 0.2, diag: 1, cls: 'street', parking: 0.15 },
  neon: { theta: 0.3, bu: [58, 82], bv: [52, 76], keep: 0.92, warp: 3, jitter: 2, alleys: 0.75, oneWayAlleys: 0.6, cls: 'street' },
  oldtown: { theta: -0.22, bu: [55, 82], bv: [50, 78], keep: 0.86, warp: 16, wl: 260, jitter: 6, alleys: 0.6, cls: 'narrow' },
  hills: { theta: 0.42, holes: 0.4, bu: [95, 140], bv: [90, 135], keep: 0.8, warp: 70, wl: 460, cul: 0.4, cls: 'narrow' },
  res_west: { theta: -0.48, holes: 0.55, bu: [62, 92], bv: [105, 145], keep: 0.88, warp: 14, wl: 420, cul: 0.25, cls: 'narrow', diag: 1 },
  res_north: { theta: -0.35, holes: 0.5, bu: [62, 92], bv: [105, 145], keep: 0.85, warp: 30, wl: 380, cul: 0.3, cls: 'narrow' },
  res_south: { theta: 0.27, holes: 0.5, bu: [65, 98], bv: [100, 140], keep: 0.9, warp: 9, wl: 500, cul: 0.2, cls: 'narrow', parking: 0.1 },
  res_east: { theta: 0.55, holes: 0.5, bu: [62, 95], bv: [100, 140], keep: 0.86, warp: 18, wl: 420, cul: 0.3, cls: 'narrow' },
  university: { theta: -0.15, holes: 0.5, bu: [130, 190], bv: [120, 170], keep: 0.8, warp: 28, wl: 500, cls: 'street' },
  stadium: { theta: 0.12, holes: 0.25, bu: [120, 170], bv: [110, 150], keep: 0.88, warp: 0, cls: 'street' },
  industrial: { theta: -0.1, holes: 0.35, bu: [115, 165], bv: [100, 145], keep: 0.9, warp: 0, cls: 'street' },
  port: { theta: 0.2, bu: [140, 200], bv: [115, 170], keep: 0.92, warp: 0, cls: 'street' },
  beach: { theta: 0.08, holes: 0.35, bu: [80, 118], bv: [62, 92], keep: 0.86, warp: 8, wl: 400, cls: 'street', coast: 140 },
  fishing_town: { theta: 0.1, bu: [52, 82], bv: [48, 76], keep: 0.86, warp: 12, wl: 260, jitter: 5, alleys: 0.35, cls: 'narrow', coast: 70 },
  onsen_town: { theta: -0.3, bu: [58, 90], bv: [52, 82], keep: 0.84, warp: 30, wl: 260, jitter: 4, alleys: 0.3, cls: 'narrow' },
  desert_town: { theta: 0.15, bu: [70, 105], bv: [60, 95], keep: 0.86, warp: 0, cls: 'street' },
  farm_village: { theta: -0.2, holes: 0.4, bu: [95, 150], bv: [90, 140], keep: 0.72, warp: 25, wl: 300, cls: 'narrow', cul: 0.2 },
  military_base: { theta: 0.35, bu: [130, 190], bv: [100, 150], keep: 0.9, warp: 0, cls: 'street', coast: 80 },
};

/** big structures that need whole blocks: streets are not generated inside [x, z, hw, hd, rot] */
export const RESERVED = [
  { id: 'stadium', x: 1570, z: 290, hw: 105, hd: 70, rot: 0.29 },
  { id: 'station', x: -92, z: -522, hw: 90, hd: 34, rot: 0 },
  { id: 'prison', x: 2700, z: 1950, hw: 120, hd: 110, rot: 0.55 },
  { id: 'ferris', x: 450, z: 2470, hw: 70, hd: 60, rot: 0.02 },
  { id: 'hospital', x: 360, z: -320, hw: 55, hd: 45, rot: 0 },
  { id: 'terminal', x: 4000, z: 1715, hw: 190, hd: 60, rot: 0 },
  { id: 'base', x: 6700, z: -2700, hw: 160, hd: 110, rot: 0.35 },
];

/** rural / mountain / dirt connections: {cls, via: [[x, z], ...], P?} */
const RURAL = [
  // west: city → desert town → west beach (passes under the ring: interchange)
  { cls: 'rural', name: '砂漠街道', via: [[-2300, -60], [-3200, 380], [-4000, 900]] },
  { cls: 'rural', name: '西浜線', via: [[-4000, 900], [-4700, 1150], [-5280, 1150]], ic: true },
  // the bridge to 鉄島 (military base): straight over the strait
  { cls: 'rural', name: '鉄島線', via: [[4950, -2350], [5120, -2650], [5720, -2650, true], [6000, -2700]] },
  { cls: 'rural', name: '峡谷線', via: [[-4000, 900], [-4150, 0], [-4250, -1450]] },
  // north of the city: hills → dam → lake shore
  { cls: 'rural', name: '湖畔線', via: [[-330, -1520], [-500, -1880], [-1300, -1850], [-1960, -1760]], P: P_MOUNTAIN },
  { cls: 'rural', name: '湖畔線', via: [[-1960, -1760], [-1560, -2120], [-1700, -2560], [-2250, -2810], [-2950, -2700], [-3150, -2350]] },
  { cls: 'rural', name: '西湖線', via: [[-3150, -2350], [-3500, -1700], [-4000, -1000], [-4150, 0]] },
  // observatory: switchbacks from the lake shore to the summit
  { cls: 'mountain', name: '無限岳スカイライン', via: [[-1560, -2120], [-1150, -2550], [-720, -2860]], P: P_MOUNTAIN },
  // onsen town: from the north residential area, on to the village
  { cls: 'mountain', name: '温泉街道', via: [[950, -1850], [1200, -2250], [1500, -2640]], P: P_MOUNTAIN },
  { cls: 'rural', name: '高原線', via: [[1500, -2640], [2300, -2600], [3400, -2400]] },
  { cls: 'rural', name: '農道東線', via: [[3400, -2400], [4200, -2500], [4950, -2350]], ic: true },
  { cls: 'rural', name: '農道南線', via: [[3400, -2400], [2950, -1850], [2350, -1550], [1900, -1700]] },
  // north: fishing town ↔ ring ↔ north forest ↔ lake
  { cls: 'rural', name: '北港線', via: [[-1480, -5780], [-1500, -5180], [-1700, -4500]], ic: true },
  { cls: 'rural', name: '北の森線', via: [[-1700, -4500], [-2300, -3700], [-2700, -3050], [-2900, -2700]] },
  { cls: 'mountain', name: '山寺線', via: [[-2300, -3700], [-1800, -3050]], P: P_MOUNTAIN },
  { cls: 'rural', name: '北海岸線', via: [[-1480, -5780], [-700, -6000], [100, -6050], [900, -5600]] },
  { cls: 'rural', name: '西高原線', via: [[-5100, -4700], [-4500, -4300], [-3700, -4300], [-3000, -3950]] },
  // 焔島: from the bridge landing up to the crater rim
  { cls: 'mountain', name: '焔島スカイライン', joinable: true, via: [[1250, 5200], [1000, 5500], [1150, 5800], [1500, 5650]], P: P_MOUNTAIN },
  // east cape / airport side
  { cls: 'rural', name: '岬線', via: [[5010, -2460], [5000, -3150]] },
];

const DIRT = [
  { name: '砂丘トレイル', via: [[-4000, 900], [-4600, 1500], [-5100, 1700], [-4800, 2150], [-4300, 1950]] },
  { name: '峡谷底道', via: [[-3450, -2300], [-4000, -1650], [-4250, -1450]] },
  { name: '東の平野 農道', via: [[2700, -3300], [3300, -3150], [3900, -3000], [4100, -2300]] },
  { name: '東の平野 農道', via: [[2800, -2200], [2700, -2900], [2700, -3300]] },
  { name: '川沿い農道', via: [[-2300, 1500], [-2600, 1100], [-3300, 1300], [-3500, 1900]] },
  { name: '北の森 林道', via: [[-1700, -4500], [-900, -4700], [-300, -5000]] },
  { name: '北の森 林道', via: [[-2300, -3700], [-3200, -3900], [-3700, -4300]] },
  { name: '西浜トレイル', via: [[-5280, 1150], [-5300, 600], [-5250, 0]] },
  { name: '焔島 外周道', via: [[1000, 5500], [600, 6100], [900, 6700], [1700, 6750]] },
];

// ------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------

const _wq = { level: 0, dist: 0, kind: 0, width: 0 };

function inReserved(x, z, margin) {
  for (const r of RESERVED) {
    const dx = x - r.x;
    const dz = z - r.z;
    const c = Math.cos(r.rot);
    const s = Math.sin(r.rot);
    const lx = dx * c + dz * s;
    const lz = -dx * s + dz * c;
    if (Math.abs(lx) < r.hw + margin && Math.abs(lz) < r.hd + margin) return true;
  }
  return false;
}

function spline(ctrl, step, loop) {
  let c = ctrl.map((p) => ({ x: p[0], z: p[1] }));
  if (loop) c = [c[c.length - 1]].concat(c, [c[0], c[1]]);
  let pts = catmullRom(c, step);
  if (loop) {
    // drop the lead-in / lead-out pieces of the wrapped control polygon
    const L0 = Math.hypot(c[1].x - c[0].x, c[1].z - c[0].z);
    const Lend = Math.hypot(c[c.length - 1].x - c[c.length - 2].x, c[c.length - 1].z - c[c.length - 2].z);
    let s = 0;
    const out = [];
    const total = polyLength(pts);
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      if (s >= L0 - 0.5 && s <= total - Lend + 0.5) out.push(pts[i]);
    }
    pts = out;
  }
  return pts;
}

// ------------------------------------------------------------------------------------------------
// district streets
// ------------------------------------------------------------------------------------------------

function districtBounds() {
  const out = I.DISTRICT_DEFS.map(() => ({ x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, n: 0 }));
  for (let z = -7200; z <= 7200; z += 32) {
    for (let x = -6600; x <= 7800; x += 32) {
      const i = HF.districtIndex(x, z);
      if (i === 255) continue;
      const b = out[i];
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (z < b.z0) b.z0 = z;
      if (z > b.z1) b.z1 = z;
      b.n++;
    }
  }
  return out;
}

function* districtStreets(G, di, def, P, rng, noise, water) {
  const B = P.bounds[di];
  if (!B || B.n === 0) return;
  const cls = def.cls || 'street';
  const kindOf = (i) => I.DISTRICT_DEFS[i] && I.DISTRICT_DEFS[i].kind;
  const myKind = I.DISTRICT_DEFS[di].kind;
  const cx = (B.x0 + B.x1) / 2;
  const cz = (B.z0 + B.z1) / 2;
  const th = def.theta;
  const U = { x: Math.cos(th), z: Math.sin(th) };
  const V = { x: -Math.sin(th), z: Math.cos(th) };
  // extent in the rotated frame
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const [x, z] of [[B.x0, B.z0], [B.x1, B.z0], [B.x0, B.z1], [B.x1, B.z1]]) {
    const u = (x - cx) * U.x + (z - cz) * U.z;
    const v = (x - cx) * V.x + (z - cz) * V.z;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const lines = (lo, hi, range) => {
    const out = [lo - rng.range(0, range[0])];
    while (out[out.length - 1] < hi + range[1]) out.push(out[out.length - 1] + rng.range(range[0], range[1]));
    return out;
  };
  const us = lines(u0 - 60, u1 + 60, def.bu);
  const vs = lines(v0 - 60, v1 + 60, def.bv);
  const nu = us.length;
  const nv = vs.length;
  const amp = def.warp || 0;
  const wl = def.wl || 400;
  const jit = def.jitter || 0;
  const jx = new Float32Array(nu * nv);
  const jz = new Float32Array(nu * nv);
  for (let k = 0; k < jx.length; k++) {
    jx[k] = jit ? rng.range(-jit, jit) : 0;
    jz[k] = jit ? rng.range(-jit, jit) : 0;
  }
  const pos = (u, v, out) => {
    let x = cx + U.x * u + V.x * v;
    let z = cz + U.z * u + V.z * v;
    if (amp) {
      x += amp * noise.s(x / wl + 11.3, z / wl - 4.1);
      z += amp * noise.s(x / wl - 7.7, z / wl + 9.2);
    }
    out.x = x;
    out.z = z;
    return out;
  };
  const tmp = { x: 0, z: 0 };
  const okPoint = (x, z, own) => {
    const d = HF.districtIndex(x, z);
    if (d === 255) return false;
    if (own && d !== di) return false;
    if (myKind === 'city' ? kindOf(d) !== 'city' : d !== di) return false;
    if (I.DISTRICT_DEFS[d].id === 'airport' && def !== STREETS.airport) return false;
    if (HF.coastAt(x, z) < (def.coast || 45)) return false;
    if (water) {
      water(x, z, _wq);
      if (_wq.kind && _wq.dist < 14) return false;
    }
    if (inReserved(x, z, 8)) return false;
    return true;
  };
  /** link polyline from grid node (i, j) to (i2, j2) → points or null */
  const link = (i, j, i2, j2, f0, f1) => {
    const ua = us[i];
    const va = vs[j];
    const ub = us[i2];
    const vb = vs[j2];
    const ka = j * nu + i;
    const kb = j2 * nu + i2;
    const len = Math.hypot(ub - ua, vb - va) * (f1 - f0);
    const n = amp || jit ? Math.max(1, Math.ceil(len / 8)) : Math.max(1, Math.ceil(len / 16));
    const pts = [];
    let hPrev = null;
    for (let q = 0; q <= n; q++) {
      const t = f0 + ((f1 - f0) * q) / n;
      pos(ua + (ub - ua) * t, va + (vb - va) * t, tmp);
      const x = tmp.x + jx[ka] * (1 - t) + jx[kb] * t;
      const z = tmp.z + jz[ka] * (1 - t) + jz[kb] * t;
      if (!okPoint(x, z, q === n >> 1)) return null;
      const h = HF.gridHeight(x, z);
      if (hPrev !== null) {
        const d = Math.hypot(x - pts[pts.length - 1].x, z - pts[pts.length - 1].z);
        if (d > 0 && Math.abs(h - hPrev) / d > 0.2) return null;
      }
      hPrev = h;
      pts.push({ x, z });
    }
    const h0 = HF.gridHeight(pts[0].x, pts[0].z);
    const h1 = HF.gridHeight(pts[pts.length - 1].x, pts[pts.length - 1].z);
    if (Math.abs(h1 - h0) / Math.max(1, polyLength(pts)) > 0.13) return null;
    return pts;
  };
  const A = attrs(cls, { district: I.DISTRICT_DEFS[di].id, parking: false });
  const AP = def.parking ? attrs(cls, { district: I.DISTRICT_DEFS[di].id, parking: true }) : null;
  const AC = attrs(cls, { district: I.DISTRICT_DEFS[di].id, cul: true });
  const AL = attrs('alley', { district: I.DISTRICT_DEFS[di].id });
  const AL1 = attrs('alley1', { district: I.DISTRICT_DEFS[di].id });
  const opts = { snap: 10, sep: 18, minAngle: 0.5, minRun: 20 };
  // kept links per grid line → chains
  const chainsU = [];
  const chainsV = [];
  const culs = [];
  const keep = def.keep;
  const holes = def.holes || 0;
  // low-frequency superblocks (parks, fields, big parcels): fewer through streets there
  const keepAt = (i, j, i2, j2) => {
    if (!holes) return keep;
    pos((us[i] + us[i2]) / 2, (vs[j] + vs[j2]) / 2, tmp);
    const n = noise.s(tmp.x / 380 + di * 7.31, tmp.z / 380 - di * 3.17);
    return n > 0.18 ? keep * (1 - holes * Math.min(1, (n - 0.18) / 0.35)) : keep;
  };
  const flushChain = (list, chain) => {
    if (chain && chain.length > 1) list.push(chain);
  };
  for (let j = 0; j < nv; j++) {
    if (due()) yield;
    let chain = null;
    for (let i = 0; i < nu - 1; i++) {
      const ok = rng.chance(keepAt(i, j, i + 1, j));
      const pts = ok ? link(i, j, i + 1, j, 0, 1) : null;
      if (pts) {
        if (!chain) chain = pts;
        else chain = chain.concat(pts.slice(1));
      } else {
        flushChain(chainsU, chain);
        chain = null;
        if (!ok && def.cul && rng.chance(def.cul)) {
          const f = rng.range(0.42, 0.62);
          const stub = rng.chance(0.5) ? link(i, j, i + 1, j, 0, f) : link(i, j, i + 1, j, 1 - f, 1);
          if (stub) culs.push(stub);
        }
      }
    }
    flushChain(chainsU, chain);
  }
  for (let i = 0; i < nu; i++) {
    if (due()) yield;
    let chain = null;
    for (let j = 0; j < nv - 1; j++) {
      const ok = rng.chance(keepAt(i, j, i, j + 1));
      const pts = ok ? link(i, j, i, j + 1, 0, 1) : null;
      if (pts) {
        if (!chain) chain = pts;
        else chain = chain.concat(pts.slice(1));
      } else {
        flushChain(chainsV, chain);
        chain = null;
        if (!ok && def.cul && rng.chance(def.cul)) {
          const f = rng.range(0.42, 0.62);
          const stub = rng.chance(0.5) ? link(i, j, i, j + 1, 0, f) : link(i, j, i, j + 1, 1 - f, 1);
          if (stub) culs.push(stub);
        }
      }
    }
    flushChain(chainsV, chain);
  }
  yield;
  // longer lines first (they define the structure), alternating directions
  chainsU.sort((a, b) => b.length - a.length);
  chainsV.sort((a, b) => b.length - a.length);
  const n = Math.max(chainsU.length, chainsV.length);
  for (let k = 0; k < n; k++) {
    if (k < chainsV.length) G.insert(chainsV[k], AP && rng.chance(def.parking) ? AP : A, opts);
    if (k < chainsU.length) G.insert(chainsU[k], AP && rng.chance(def.parking) ? AP : A, opts);
    if (due()) yield;
  }
  // a diagonal avenue through the district
  if (def.diag) {
    const ang = th + (rng.chance(0.5) ? 0.75 : -0.75);
    const L = Math.max(u1 - u0, v1 - v0) * 0.75;
    const pts = [];
    for (let s = -L; s <= L; s += 8) pts.push({ x: cx + Math.cos(ang) * s, z: cz + Math.sin(ang) * s });
    let run = [];
    const runs = [];
    for (const p of pts) {
      if (okPoint(p.x, p.z, false)) run.push(p);
      else {
        if (run.length > 6) runs.push(run);
        run = [];
      }
    }
    if (run.length > 6) runs.push(run);
    for (const r of runs) G.insert(r, A, { snap: 14, sep: 16, minAngle: 0.45, minRun: 40 });
  }
  for (const c of culs) {
    if (due()) yield;
    G.insert(c, AC, { snap: 10, sep: 18, minAngle: 0.5, minRun: 25 });
  }
  // mid-block alleys parallel to the longer block side
  if (def.alleys) {
    for (let j = 0; j < nv - 1; j++) {
      for (let i = 0; i < nu - 1; i++) {
        if (due()) yield;
        if (!rng.chance(def.alleys)) continue;
        const du = us[i + 1] - us[i];
        const dv = vs[j + 1] - vs[j];
        if (Math.max(du, dv) < 62) continue;
        const pts = [];
        const alongU = du >= dv;
        const mid = alongU ? (vs[j] + vs[j + 1]) / 2 : (us[i] + us[i + 1]) / 2;
        const a0 = alongU ? us[i] : vs[j];
        const a1 = alongU ? us[i + 1] : vs[j + 1];
        let bad = false;
        for (let q = 0; q <= 8; q++) {
          const t = a0 + ((a1 - a0) * q) / 8;
          pos(alongU ? t : mid, alongU ? mid : t, tmp);
          if (!okPoint(tmp.x, tmp.z, true)) {
            bad = true;
            break;
          }
          pts.push({ x: tmp.x, z: tmp.z });
        }
        if (bad || steep(pts, 0.18, 0.12)) continue;
        const one = def.oneWayAlleys && rng.chance(def.oneWayAlleys);
        if (one && rng.chance(0.5)) pts.reverse();
        G.insert(pts, one ? AL1 : AL, { snap: 9, sep: 10, minAngle: 0.6, minRun: 30 });
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------
// interchanges
// ------------------------------------------------------------------------------------------------

/** point at arc distance `ds` from the closest point to (x, z) along the expressway polyline */
function alongExpress(G, x, z, ds) {
  const h = G.nearestEdge(x, z, 40, (e) => !!e.attrs.gradeSep && !e.attrs.ramp);
  if (!h) return null;
  const e = h.edge;
  const pts = e.pts;
  // arc position of the hit
  let s = 0;
  for (let k = 0; k < h.k; k++) s += Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z);
  s += Math.hypot(h.x - pts[h.k].x, h.z - pts[h.k].z);
  const target = s + ds;
  if (target < 15 || target > e.len - 15) return null;
  let acc = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const l = Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z);
    if (acc + l >= target) {
      const t = (target - acc) / l;
      return { x: pts[k].x + (pts[k + 1].x - pts[k].x) * t, z: pts[k].z + (pts[k + 1].z - pts[k].z) * t, tx: (pts[k + 1].x - pts[k].x) / l, tz: (pts[k + 1].z - pts[k].z) / l };
    }
    acc += l;
  }
  return null;
}

function makeDiamond(G, X, meta) {
  const c = alongExpress(G, X.x, X.z, 0);
  if (!c) return false;
  const E = G.nearestEdge(c.x, c.z, 2, (e) => !!e.attrs.gradeSep && !e.attrs.ramp);
  if (!E) return false;
  const halfE = E.edge.attrs.width / 2;
  const L = 240;
  const d1 = alongExpress(G, c.x, c.z, -L);
  const d2 = alongExpress(G, c.x, c.z, L);
  if (!d1 || !d2) return false;
  // the crossing road
  const Ah = G.nearestEdge(c.x, c.z, 30, (e) => !e.attrs.gradeSep && !e.attrs.exclusive);
  if (!Ah) return false;
  const ae = Ah.edge;
  const ap = ae.pts[Ah.k];
  const aq = ae.pts[Ah.k + 1];
  let ax = aq.x - ap.x;
  let az = aq.z - ap.z;
  const al = Math.hypot(ax, az) || 1;
  ax /= al;
  az /= al;
  const tx = c.tx;
  const tz = c.tz;
  // left of the driving direction t (left-hand traffic exits to the left): (tz, −tx)
  const lx = tz;
  const lz = -tx;
  const dot = ax * lx + az * lz;
  if (Math.abs(dot) < 0.55) return false; // too skewed for a diamond
  const o = halfE + 18;
  const k = o / dot;
  const jl = { x: Ah.x + ax * k, z: Ah.z + az * k };
  const jr = { x: Ah.x - ax * k, z: Ah.z - az * k };
  const JL = G.attachPoint(jl.x, jl.z, 14, (e) => !e.attrs.gradeSep && !e.attrs.exclusive);
  const JR = G.attachPoint(jr.x, jr.z, 14, (e) => !e.attrs.gradeSep && !e.attrs.exclusive);
  if (!JL || !JR) return false;
  const D1 = G.attachPoint(d1.x, d1.z, 3, (e) => !!e.attrs.gradeSep && !e.attrs.ramp);
  const D2 = G.attachPoint(d2.x, d2.z, 3, (e) => !!e.attrs.gradeSep && !e.attrs.ramp);
  if (!D1 || !D2) return false;
  D1.keep = D2.keep = true;
  const R = attrs('ramp', { name: meta.name || '' });
  const sl = (J) => (J.x - c.x) * tx + (J.z - c.z) * tz;
  // offsets follow the (possibly curved) main line at each station: ramps laid off the tangent
  // at the crossing would cut across a curving carriageway
  const off = (sx, side, lat) => {
    let q = alongExpress(G, c.x, c.z, sx);
    // the edge may run against the crossing's tangent after the splits at D1 / D2
    if (q && ((q.x - c.x) * tx + (q.z - c.z) * tz) * sx < 0) q = alongExpress(G, c.x, c.z, -sx);
    if (!q) return { x: c.x + tx * sx + lx * lat * side, z: c.z + tz * sx + lz * lat * side };
    let nx = q.tz;
    let nz = -q.tx;
    if (nx * lx + nz * lz < 0) {
      nx = -nx;
      nz = -nz;
    }
    return { x: q.x + nx * lat * side, z: q.z + nz * lat * side };
  };
  const ramp = (pts) => {
    const p = resample(chaikin(pts, 3), 8);
    G.insert(p, R, { force: true, snap: 4, endJoin: (e) => !e.attrs.exclusive });
  };
  const sL = sl(JL);
  const sR = sl(JR);
  ramp([{ x: D1.x, z: D1.z }, off(-L + 70, 1, halfE + 6), off(sL - 70, 1, o), { x: JL.x, z: JL.z }]);
  ramp([{ x: JL.x, z: JL.z }, off(sL + 70, 1, o), off(L - 70, 1, halfE + 6), { x: D2.x, z: D2.z }]);
  ramp([{ x: D2.x, z: D2.z }, off(L - 70, -1, halfE + 6), off(sR + 70, -1, o), { x: JR.x, z: JR.z }]);
  ramp([{ x: JR.x, z: JR.z }, off(sR - 70, -1, o), off(-L + 70, -1, halfE + 6), { x: D1.x, z: D1.z }]);
  meta.interchanges.push({ x: c.x, z: c.z, name: meta.name || '', nodes: [D1.id, D2.id, JL.id, JR.id] });
  return true;
}

// ------------------------------------------------------------------------------------------------
// the plan
// ------------------------------------------------------------------------------------------------

/**
 * planRoads({seed, water}) → generator returning {graph, meta}. meta: {interchanges, bridges
 * (forced bridge spans), names}
 */
export function* planRoads(opts) {
  const seed = opts.seed >>> 0;
  const water = opts.water || null;
  const rng = new RNG((seed ^ 0x7a1d5eed) >>> 0);
  const noise = createNoise((seed ^ 0x51a7e5) >>> 0);
  const G = new RoadGraph();
  const meta = { interchanges: [], forcedBridges: [], name: '', airport: null };
  yield* buildCostGrid(water);
  yield 0.05;

  // ---- 1. expressways ----------------------------------------------------------------------
  const EX = attrs('expressway', { name: '無限環状線' });
  const EX3 = attrs('expressway3', { name: '中央道' });
  const EXN = attrs('expressway', { name: '北道' });
  const EXH = attrs('expressway', { name: '焔島線' });
  const smoothE = { tol: 45, iters: 5, step: 12 };
  const ring = yield* routeViaSliced(RING, P_EXPRESS, smoothE);
  yield 'ring';
  insertLoop(G, ring, EX, { force: true, snap: 30 });
  if (opts.onPhase) opts.onPhase('ring', G, ring);
  yield 0.15;
  const central = yield* routeViaSliced(anchorEnds(G, CENTRAL_EXPRESS), P_EXPRESS, smoothE);
  yield 'central';
  G.insert(central, EX3, { force: true, snap: 60 });
  yield;
  const north = yield* routeViaSliced(anchorEnds(G, NORTH_EXPRESS), P_EXPRESS, smoothE);
  yield 'north';
  G.insert(north, EXN, { force: true, snap: 60 });
  yield;
  {
    // 焔島線: from the ring south of the city over the beach and the suspension bridge
    const hb = HOMURA_BRIDGE;
    // start exactly on the ring (a junction with it), not merely near it
    const on = G.nearestEdge(1480, 1970, 400, (e) => e.attrs === EX);
    const start = on ? { x: on.x, z: on.z } : { x: 1480, z: 1970 };
    const pts = densify([start, { x: 1480, z: Math.max(start.z + 60, 2030) }, { x: hb.ax, z: hb.az }, { x: hb.bx, z: hb.bz }, { x: 1250, z: 5200 }], 12);
    G.insert(resample(chaikin(pts, 4), 12), EXH, { force: true, snap: 60 });
    meta.forcedBridges.push({ ax: hb.ax, az: hb.az, bx: hb.bx, bz: hb.bz, kind: 'suspension', name: hb.name, deck: 52 });
  }
  meta.forcedBridges.push({ ax: BAY_BRIDGE.ax, az: BAY_BRIDGE.az, bx: BAY_BRIDGE.bx, bz: BAY_BRIDGE.bz, kind: 'cable', name: BAY_BRIDGE.name, deck: 34 });
  if (opts.onPhase) opts.onPhase('expressways', G);
  yield 0.25;

  // ---- 2. arterials ------------------------------------------------------------------------
  for (const a of ARTERIALS) {
    if (due()) yield;
    const A = attrs('arterial', { name: a.name });
    const pts = cityRoad(a.pts, a.loop);
    if (a.loop) insertLoop(G, pts, A, { snap: 24, sep: 14, minAngle: 0.45, minRun: 40 });
    else G.insert(pts, A, { snap: 24, sep: 14, minAngle: 0.45, minRun: 40 });
  }
  yield 0.3;

  // ---- 3. airport --------------------------------------------------------------------------
  {
    const rw = I.SITES.runway;
    const RW = attrs('runway', { name: rw.name });
    const TW = attrs('taxiway', { name: 'タキシーウェイ' });
    const half = rw.length / 2;
    const z = rw.z;
    G.insert(densify([{ x: rw.x - half, z }, { x: rw.x + half, z }], 50), RW, { force: true, snap: 2 });
    const tz = z + 170;
    G.insert(densify([{ x: rw.x - half + 60, z: tz }, { x: rw.x + half - 60, z: tz }], 50), TW, { force: true, snap: 2 });
    for (const fx of [-half + 60, -300, 300, half - 60]) {
      G.insert(densify([{ x: rw.x + fx, z: tz }, { x: rw.x + fx + (fx < 0 ? -40 : 40), z: z + 60 }, { x: rw.x + fx + (fx < 0 ? -40 : 40), z }], 20), TW, { force: true, snap: 4 });
    }
    // apron taxiways to the terminal / hangars
    G.insert(densify([{ x: rw.x - 650, z: tz }, { x: rw.x - 650, z: tz + 90 }], 20), TW, { force: true, snap: 4 });
    G.insert(densify([{ x: rw.x + 650, z: tz }, { x: rw.x + 650, z: tz + 90 }], 20), TW, { force: true, snap: 4 });
    meta.airport = { runway: rw, taxiZ: tz };
  }

  // ---- 4. rural roads / mountain roads -----------------------------------------------------
  let ri = 0;
  for (const r of RURAL) {
    const P = r.P || P_RURAL;
    const smooth = r.cls === 'mountain' || r.P === P_MOUNTAIN ? { tol: 16, iters: 3, step: 7 } : { tol: 38, iters: 4, step: 8 };
    const pts = yield* routeViaSliced(r.via.map(([x, z, direct]) => wp(x, z, direct)), P, smooth);
    if (due()) yield;
    G.insert(pts, attrs(r.cls, { name: r.name, joinable: !!r.joinable }), { snap: 30, sep: 10, minAngle: 0.35, minRun: 30, endFree: 40 });
    if (r.ic) meta.icRoads = (meta.icRoads || []).concat([r.name]);
    ri++;
    if (due()) yield 0.3 + (0.15 * ri) / RURAL.length;
  }

  // ---- 5. interchanges ---------------------------------------------------------------------
  {
    // extra link roads that only exist to reach an interchange
    yield 'interchanges';
    for (const ic of INTERCHANGES) {
      if (!ic.link) continue;
      G.insert(cityRoad(ic.link, false), attrs('arterial', { name: ic.road }), { snap: 30, sep: 14, minAngle: 0.45, minRun: 40 });
    }
    const spots = INTERCHANGES.map((ic) => ({ x: ic.x, z: ic.z, name: ic.road }));
    // rural roads flagged `ic` get one where they pass under an expressway
    for (const c of G.crossings) {
      const low = c.a.gradeSep ? c.b : c.a;
      if (low && low.name && (meta.icRoads || []).includes(low.name)) spots.push({ x: c.x, z: c.z, name: low.name });
    }
    const made = [];
    for (const s of spots) {
      if (due()) yield;
      if (made.some((m) => Math.hypot(m.x - s.x, m.z - s.z) < 900)) continue;
      // the actual crossing near the hint
      let best = null;
      let bd = 220;
      for (const c of G.crossings) {
        const up = c.a.gradeSep ? c.a : c.b;
        const low = c.a.gradeSep ? c.b : c.a;
        if (!up || up.ramp || !low || low.gradeSep || low.exclusive) continue;
        const d = Math.hypot(c.x - s.x, c.z - s.z);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (best && makeDiamond(G, best, { interchanges: meta.interchanges, name: s.name + ' IC' })) made.push(best);
    }
  }
  if (opts.onPhase) opts.onPhase('interchanges', G);
  yield 0.5;

  // ---- 6. district streets -----------------------------------------------------------------
  const bounds = districtBounds();
  const P = { bounds };
  const order = ['central', 'neon', 'oldtown', 'stadium', 'industrial', 'port', 'res_south', 'res_west', 'res_north', 'res_east', 'beach', 'university', 'hills',
    'fishing_town', 'onsen_town', 'desert_town', 'farm_village', 'military_base'];
  let oi = 0;
  for (const id of order) {
    const di = I.DISTRICT_DEFS.findIndex((d) => d.id === id);
    if (di < 0 || !STREETS[id]) continue;
    const drng = new RNG((seed ^ (0x9e3779b1 * (di + 1))) >>> 0);
    yield* districtStreets(G, di, STREETS[id], P, drng, noise, water);
    yield 0.5 + (0.3 * ++oi) / order.length;
  }

  // ---- 7. dirt tracks ----------------------------------------------------------------------
  for (const d of DIRT) {
    if (due()) yield 'dirt';
    const pts = yield* routeViaSliced(d.via.map(([x, z]) => wp(x, z)), P_DIRT, { tol: 26, iters: 3, step: 8 });
    G.insert(pts, attrs('dirt', { name: d.name }), { snap: 30, sep: 12, minAngle: 0.35, minRun: 30, endFree: 40 });
  }
  if (opts.onPhase) opts.onPhase('streets', G);
  yield 0.85;

  // ---- 8. clean-up -------------------------------------------------------------------------
  // extend dead ends of streets / alleys to the road ahead (T-junctions instead of gaps)
  for (let pass = 0; pass < 2; pass++) {
    yield 'deadEnds';
    for (const n of G.deadEnds()) {
      if (due()) yield;
      const d = G.endDir(n);
      const at = d.edge.attrs;
      if (at.cul || at.gradeSep || at.exclusive || at.type === 'rural' || at.type === 'dirt') continue;
      const hit = G.rayHit(n.x + d.x * 0.5, n.z + d.z * 0.5, d.x, d.z, 75, (e) => e !== d.edge);
      if (!hit || hit.edge.attrs.gradeSep || hit.edge.attrs.exclusive) continue;
      const hp = hit.edge.pts[hit.k];
      const hq = hit.edge.pts[hit.k + 1];
      const hl = Math.hypot(hq.x - hp.x, hq.z - hp.z) || 1;
      const cross = Math.abs(((hq.x - hp.x) / hl) * d.z - ((hq.z - hp.z) / hl) * d.x);
      if (cross < 0.5) continue;
      if (steep([{ x: n.x, z: n.z }, { x: hit.x, z: hit.z }], 0.18, 0.12)) continue;
      G.insert([{ x: n.x, z: n.z }, { x: hit.x, z: hit.z }], at, { force: true, snap: 6 });
    }
  }
  yield 'dropAcute';
  meta.acute = dropAcute(G, 0.94);
  yield 'dropOverlaps';
  meta.overlaps = yield* dropOverlaps(G);
  yield 'pruneStubs';
  G.pruneStubs(26, (e) => !!e.attrs.cul || e.attrs.type === 'rural' || e.attrs.type === 'dirt' || !!e.attrs.exclusive);
  // connected components: keep the main network; join or drop small islands of streets
  yield 'components';
  {
    const comp = G.components();
    let main = 0;
    for (let i = 1; i < comp.sizes.length; i++) if (comp.sizes[i] > comp.sizes[main]) main = i;
    for (let ci = 0; ci < comp.sizes.length; ci++) {
      if (ci === main) continue;
      if (due()) yield;
      const members = G.nodes.filter((n) => n.alive && n.edges.length && comp.label[n.id] === ci);
      const special = members.some((n) => n.edges.some((id) => G.edges[id].attrs.exclusive));
      if (special) continue;
      // links to the main network from member nodes, nearest first: the first one that is not
      // too steep and crosses no grade-separated road joins the island; else it is dropped
      const cands = [];
      for (const n of members) {
        const h = G.nearestEdge(n.x, n.z, 220, (e) => comp.label[e.a.id] === main && !e.attrs.gradeSep && !e.attrs.exclusive);
        if (h && h.d > 2) cands.push({ n, x: h.x, z: h.z, d: h.d });
      }
      cands.sort((a, b) => a.d - b.d);
      let joined = false;
      for (let k = 0; k < cands.length && k < 24 && !joined; k++) {
        const best = cands[k];
        if (steep([{ x: best.n.x, z: best.n.z }, { x: best.x, z: best.z }], 0.18, 0.12) || crossesSep(G, best.n, best)) continue;
        const at = G.edges[best.n.edges[0]].attrs;
        G.insert([{ x: best.n.x, z: best.n.z }, { x: best.x, z: best.z }], at.gradeSep || at.oneWay ? attrs('street') : at, { force: true, snap: 4 });
        joined = true;
      }
      if (!joined) {
        // only small islands of town streets go; rural / mountain / dirt roads stay (reachable on foot)
        const streetsOnly = members.every((n) => n.edges.every((id) => { const c = G.edges[id].attrs.cls; return c === 'street' || c === 'narrow' || c === 'alley' || c === 'alley1'; }));
        meta.dropped = (meta.dropped || []).concat([[members[0].edges.length ? G.edges[members[0].edges[0]].attrs.district : null, comp.sizes[ci], streetsOnly, Math.round(members[0].x), Math.round(members[0].z), cands.length]]);
        // (as do scraps shorter than 150 m of any class: leftovers of overlap removal)
        let total = 0;
        for (const n of members) for (const id of n.edges) total += G.edges[id].len * 0.5;
        if (streetsOnly || total < 150) for (const n of members) for (const id of n.edges.slice()) G.removeEdge(G.edges[id]);
      }
    }
  }
  const atGrade = (e) => !e.attrs.gradeSep && !e.attrs.exclusive && !e.attrs.ramp && e.attrs.traffic !== false;
  yield 'collapseShort';
  meta.collapsed = G.collapseShort(14, atGrade);
  yield 'repairOneWays';
  meta.twoWayed = repairOneWays(G);
  yield 'mergeChains';
  G.mergeChains();
  // (merged chains are simplified: a cut corner may now cross a neighbour)
  yield 'splitCrossings';
  meta.crossings = yield* splitCrossings(G, (e) => !e.attrs.gradeSep && !e.attrs.exclusive && !e.attrs.ramp);
  yield 'trimUnderSep';
  meta.trimmed = trimUnderSep(G);
  meta.mergeSkipped = [];
  yield 'mergeJunctions';
  meta.merged = mergeJunctions(G, JUNCTION_MERGE, meta.mergeSkipped);
  yield 0.95;
  return { graph: G, meta };
}

/** two junctions closer than this (m) become one (mergeJunctions) */
export const JUNCTION_MERGE = 16.5;

/**
 * mergeJunctions(G, R) → count: junction clusters — two junction nodes (≥ 3 edges each) less
 * than R apart joined by an at-grade edge (a T a few metres off a crossing, a corner cut by
 * mergeChains, a crossing split next to a junction) — become one junction. The pair merges into
 * the lower node id; the node with more arms (or a ramp terminal) keeps its position. The
 * connector and any loop / duplicate edge the merge leaves are dropped. Edges are re-pointed
 * in place, so the edge order (hence segment / lane ids elsewhere) stays as it was. Merges that
 * would lay two arms on top of each other, or touch grade-separated / airfield roads, are left.
 */
function mergeJunctions(G, R, skipped) {
  // (ramps are grade-separated but end at grade on the crossing road: their terminals may merge)
  const flat = (e) => (!e.attrs.gradeSep || !!e.attrs.ramp) && !e.attrs.exclusive;
  const other = (f, n) => (f.a === n ? f.b : f.a);
  const da = { x: 0, z: 0 };
  const db = { x: 0, z: 0 };
  // direction of edge f leaving node n, as if n stood at (px, pz)
  const dirFrom = (f, n, px, pz, out) => {
    const P = f.pts;
    const L = P.length;
    const fwd = f.a === n;
    let q = null;
    for (let k = 1; k < L; k++) {
      q = fwd ? P[k] : P[L - 1 - k];
      if (Math.hypot(q.x - px, q.z - pz) >= 12) break;
    }
    const l = Math.hypot(q.x - px, q.z - pz) || 1;
    out.x = (q.x - px) / l;
    out.z = (q.z - pz) / l;
    return out;
  };
  // move the n-end of edge f to (px, pz) (drop inner vertices the move leaves behind)
  const repoint = (f, n, S, px, pz) => {
    const P = f.pts;
    if (f.a === n) {
      f.a = S;
      P[0] = { x: px, z: pz };
      while (P.length > 2 && (Math.hypot(P[1].x - px, P[1].z - pz) < 4 || (P[2].x - P[1].x) * (P[1].x - px) + (P[2].z - P[1].z) * (P[1].z - pz) < 0)) P.splice(1, 1);
    } else {
      f.b = S;
      const L = P.length;
      P[L - 1] = { x: px, z: pz };
      while (P.length > 2 && (Math.hypot(P[P.length - 2].x - px, P[P.length - 2].z - pz) < 4 || (P[P.length - 3].x - P[P.length - 2].x) * (P[P.length - 2].x - px) + (P[P.length - 3].z - P[P.length - 2].z) * (P[P.length - 2].z - pz) < 0)) P.splice(P.length - 2, 1);
    }
    f.len = polyLength(P);
    const k = f.a === S ? 0 : P.length - 2;
    G.hash.insert(Math.min(P[k].x, P[k + 1].x), Math.min(P[k].z, P[k + 1].z), Math.max(P[k].x, P[k + 1].x), Math.max(P[k].z, P[k + 1].z), { e: f, k });
  };
  let count = 0;
  for (let pass = 0; pass < 4; pass++) {
    let changed = 0;
    for (let i = 0; i < G.edges.length; i++) {
      const e = G.edges[i];
      if (!e.alive || !flat(e) || e.attrs.ramp || e.attrs.traffic === false) continue;
      const A = e.a;
      const B = e.b;
      if (A === B || A.edges.length < 3 || B.edges.length < 3 || (A.keep && B.keep)) continue;
      if (Math.hypot(A.x - B.x, A.z - B.z) >= R) continue;
      let fine = true;
      for (const N of [A, B]) for (const id of N.edges) if (!flat(G.edges[id])) fine = false;
      if (!fine) {
        if (skipped) skipped.push([Math.round(A.x), Math.round(A.z), 'sep']);
        continue;
      }
      // survivor: the lower id (a ramp terminal always survives); position: the node with more arms
      let S = A.id < B.id ? A : B;
      if (A.keep) S = A;
      if (B.keep) S = B;
      const K = S === A ? B : A;
      const at = S.keep || S.edges.length >= K.edges.length ? S : K;
      const px = at.x;
      const pz = at.z;
      // the arms after the merge: one per far node (a duplicate keeps the higher-ranked / longer one)
      const arms = new Map();
      const drop = [];
      for (const N of [S, K]) {
        for (const id of N.edges) {
          const f = G.edges[id];
          const o = other(f, N);
          if (o === S || o === K) {
            drop.push(f);
            continue;
          }
          const prev = arms.get(o);
          if (!prev) {
            arms.set(o, { f, N });
            continue;
          }
          const rp = DROP_RANK[prev.f.attrs.cls] || 0;
          const rf = DROP_RANK[f.attrs.cls] || 0;
          if (rf > rp || (rf === rp && f.len > prev.f.len)) {
            drop.push(prev.f);
            arms.set(o, { f, N });
          } else drop.push(f);
        }
      }
      if (arms.size < 2) {
        if (skipped) skipped.push([Math.round(A.x), Math.round(A.z), 'arms']);
        continue;
      }
      // two arms almost on top of each other (cos > 0.85, ≈ 32°): the lower-ranked / shorter street
      // goes (its far node keeps its other roads, a bend becomes a short dead end); arterials / rural
      // roads / ramps are never dropped (under 22° the pair is left alone, 22°–32° the fork stays)
      const list = [...arms.values()];
      for (let guard = 0; guard < 8 && fine; guard++) {
        let hit = null;
        let hitCos = 0;
        for (let u = 0; u < list.length && !hit; u++) {
          dirFrom(list[u].f, list[u].N, px, pz, da);
          for (let v = u + 1; v < list.length; v++) {
            dirFrom(list[v].f, list[v].N, px, pz, db);
            hitCos = da.x * db.x + da.z * db.z;
            if (hitCos > 0.85) {
              hit = [u, v];
              break;
            }
          }
        }
        if (!hit) break;
        const fu = list[hit[0]].f;
        const fv = list[hit[1]].f;
        const ru = fu.attrs.ramp ? 99 : DROP_RANK[fu.attrs.cls] || 0;
        const rv = fv.attrs.ramp ? 99 : DROP_RANK[fv.attrs.cls] || 0;
        const vi = ru < rv || (ru === rv && fu.len < fv.len) ? hit[0] : hit[1];
        const victim = list[vi];
        const o = other(victim.f, victim.N);
        const rank = victim.f.attrs.ramp ? 99 : DROP_RANK[victim.f.attrs.cls];
        if (rank === undefined || rank >= 5 || o.edges.length < 2 || o.keep) {
          // 32°–22°: a sharp but drivable fork stays; closer than that the pair is left alone
          if (hitCos <= 0.93) break;
          fine = false;
          if (skipped) skipped.push([Math.round(A.x), Math.round(A.z), 'acute', fu.attrs.cls, fv.attrs.cls, o.edges.length, list.length]);
          break;
        }
        drop.push(victim.f);
        list.splice(vi, 1);
      }
      if (fine && list.length < 2) fine = false;
      if (!fine) continue;
      for (const f of drop) G.removeEdge(f);
      const moved = px !== S.x || pz !== S.z;
      for (const { f, N } of list) {
        if (N === K) {
          const ix = K.edges.indexOf(f.id);
          if (ix >= 0) K.edges.splice(ix, 1);
          repoint(f, K, S, px, pz);
          S.edges.push(f.id);
        } else if (moved) repoint(f, S, S, px, pz);
      }
      if (moved) {
        S.x = px;
        S.z = pz;
        G.nodeHash.insert(px, pz, px, pz, S);
      }
      K.alive = false;
      K.edges.length = 0;
      count++;
      changed++;
    }
    if (!changed) break;
  }
  return count;
}

/**
 * trimUnderSep(G) → count: dead ends of at-grade roads that stop inside the corridor of a
 * grade-separated road (a street cut off by an expressway) are pulled back until they clear it
 * by 4 m; ends left shorter than 15 m go.
 */
function trimUnderSep(G) {
  let count = 0;
  const sep = (e) => !!e.attrs.gradeSep;
  for (const n of G.nodes) {
    if (!n.alive || n.edges.length !== 1) continue;
    const e = G.edges[n.edges[0]];
    if (!e.alive || e.attrs.gradeSep || e.attrs.exclusive) continue;
    const clear = (x, z) => {
      const h = G.nearestEdge(x, z, 60, sep);
      return !h || h.d >= (h.edge.attrs.width || 20) * 0.5 + (e.attrs.width || 8) * 0.5 + 4;
    };
    if (clear(n.x, n.z)) continue;
    // walk from the dead end along the polyline to the first clear point
    const pts = e.a === n ? e.pts.slice() : e.pts.slice().reverse();
    const far = e.a === n ? e.b : e.a;
    let cut = null;
    for (let k = 0; k + 1 < pts.length && !cut; k++) {
      const p = pts[k];
      const q = pts[k + 1];
      const L = Math.hypot(q.x - p.x, q.z - p.z);
      for (let s = 2; s <= L; s += 2) {
        const x = p.x + ((q.x - p.x) * s) / L;
        const z = p.z + ((q.z - p.z) * s) / L;
        if (clear(x, z)) {
          cut = { k, x, z };
          break;
        }
      }
    }
    G.removeEdge(e);
    count++;
    if (!cut) continue;
    const rest = [{ x: cut.x, z: cut.z }, ...pts.slice(cut.k + 1).map((p) => ({ x: p.x, z: p.z }))];
    if (polyLength(rest) < 15) continue;
    const m = G.node(cut.x, cut.z);
    n.alive = false;
    G.addEdge(far, m, rest.reverse(), e.attrs);
  }
  return count;
}

/**
 * splitCrossings(G, ok) → count: two at-grade edges whose polylines cross away from a shared node
 * (moved ends after collapseShort, corners cut by mergeChains) get a junction node at the
 * crossing point. Edges failing ok() (grade-separated, exclusive, ramps) are left alone.
 */
function* splitCrossings(G, ok) {
  const C = 40;
  const cells = new Map();
  const live = G.edges.filter((e) => e.alive && ok(e));
  for (const e of live) {
    if (due()) yield;
    const P = e.pts;
    for (let k = 0; k + 1 < P.length; k++) {
      const i0 = Math.floor(Math.min(P[k].x, P[k + 1].x) / C);
      const i1 = Math.floor(Math.max(P[k].x, P[k + 1].x) / C);
      const j0 = Math.floor(Math.min(P[k].z, P[k + 1].z) / C);
      const j1 = Math.floor(Math.max(P[k].z, P[k + 1].z) / C);
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const key = (i + 4096) * 8192 + (j + 4096);
          let b = cells.get(key);
          if (!b) cells.set(key, (b = []));
          b.push(e);
        }
      }
    }
  }
  const hits = [];
  const seen = new Set();
  // bounding box [x0, z0, x1, z1] of an edge's polyline (an edge's points never change once it
  // exists: splits replace it by new edges)
  const boxes = new Map();
  const boxOf = (e) => {
    let b = boxes.get(e);
    if (!b) {
      let x0 = Infinity;
      let z0 = Infinity;
      let x1 = -Infinity;
      let z1 = -Infinity;
      for (const q of e.pts) {
        if (q.x < x0) x0 = q.x;
        if (q.x > x1) x1 = q.x;
        if (q.z < z0) z0 = q.z;
        if (q.z > z1) z1 = q.z;
      }
      boxes.set(e, (b = [x0, z0, x1, z1]));
    }
    return b;
  };
  // two pieces can only cross where their boxes overlap: pieces (and whole edges) whose boxes are
  // more than PAD apart are skipped before the intersection arithmetic (PAD is far beyond its
  // rounding errors, so the hits found are the same)
  const PAD = 2;
  yield;
  for (const b of cells.values()) {
    if (due()) yield;
    for (let u = 0; u < b.length; u++) {
      for (let v = u + 1; v < b.length; v++) {
        const E = b[u];
        const F = b[v];
        if (E === F) continue;
        const pk = E.id < F.id ? E.id * 1e6 + F.id : F.id * 1e6 + E.id;
        if (seen.has(pk)) continue;
        seen.add(pk);
        const eb = boxOf(E);
        const fb = boxOf(F);
        if (eb[0] > fb[2] + PAD || fb[0] > eb[2] + PAD || eb[1] > fb[3] + PAD || fb[1] > eb[3] + PAD) continue;
        for (let k = 0; k + 1 < E.pts.length; k++) {
          const a = E.pts[k];
          const a2 = E.pts[k + 1];
          const kx0 = (a.x < a2.x ? a.x : a2.x) - PAD;
          const kx1 = (a.x > a2.x ? a.x : a2.x) + PAD;
          const kz0 = (a.z < a2.z ? a.z : a2.z) - PAD;
          const kz1 = (a.z > a2.z ? a.z : a2.z) + PAD;
          if (kx0 > fb[2] || kx1 < fb[0] || kz0 > fb[3] || kz1 < fb[1]) continue;
          for (let m = 0; m + 1 < F.pts.length; m++) {
            const c = F.pts[m];
            const c2 = F.pts[m + 1];
            if ((c.x < kx0 && c2.x < kx0) || (c.x > kx1 && c2.x > kx1) || (c.z < kz0 && c2.z < kz0) || (c.z > kz1 && c2.z > kz1)) continue;
            const rx = a2.x - a.x;
            const rz = a2.z - a.z;
            const sx = c2.x - c.x;
            const sz = c2.z - c.z;
            const den = rx * sz - rz * sx;
            if (Math.abs(den) < 1e-6) continue;
            const t = ((c.x - a.x) * sz - (c.z - a.z) * sx) / den;
            const w = ((c.x - a.x) * rz - (c.z - a.z) * rx) / den;
            if (t <= 0 || t >= 1 || w <= 0 || w >= 1) continue;
            const x = a.x + rx * t;
            const z = a.z + rz * t;
            // at (or next to) a node the two already share: that junction is the crossing
            let near = false;
            for (const n of [E.a, E.b, F.a, F.b]) if (Math.hypot(n.x - x, n.z - z) < 12) near = true;
            if (!near) hits.push({ x, z });
          }
        }
      }
    }
  }
  let count = 0;
  for (const h of hits) {
    if (due()) yield;
    // the edges may have been split by an earlier hit: find them again at the point
    const at = [];
    for (const e of G.edges) {
      if (!e.alive || !ok(e) || at.length > 2) continue;
      // (the point lies within 0.05 m of the edge it is on: far inside the box grown by 0.1)
      const bb = boxOf(e);
      if (h.x < bb[0] - 0.1 || h.x > bb[2] + 0.1 || h.z < bb[1] - 0.1 || h.z > bb[3] + 0.1) continue;
      const P = e.pts;
      for (let k = 0; k + 1 < P.length; k++) {
        const ex = P[k + 1].x - P[k].x;
        const ez = P[k + 1].z - P[k].z;
        const l2 = ex * ex + ez * ez;
        if (l2 < 1e-9) continue;
        const t = ((h.x - P[k].x) * ex + (h.z - P[k].z) * ez) / l2;
        if (t <= 0 || t >= 1) continue;
        if (Math.hypot(P[k].x + ex * t - h.x, P[k].z + ez * t - h.z) < 0.05) {
          at.push({ e, k, t });
          break;
        }
      }
    }
    if (at.length !== 2) continue;
    const n1 = G.splitEdge(at[0].e, at[0].k, at[0].t);
    const n2 = G.splitEdge(at[1].e, at[1].k, at[1].t);
    if (n1 === n2) continue;
    // merge the second split node into the first
    for (const id of n2.edges.slice()) {
      const f = G.edges[id];
      G.removeEdge(f);
      const pts = f.pts.map((p) => ({ x: p.x, z: p.z }));
      if (f.a === n2) {
        pts[0] = { x: n1.x, z: n1.z };
        G.addEdge(n1, f.b, pts, f.attrs);
      } else {
        pts[pts.length - 1] = { x: n1.x, z: n1.z };
        G.addEdge(f.a, n1, pts, f.attrs);
      }
    }
    n2.alive = false;
    count++;
  }
  return count;
}

const DROP_RANK = { arterial: 6, rural: 5, mountain: 5, street: 4, narrow: 3, alley: 2, alley1: 2, dirt: 1 };

/**
 * dropAcute(G, cosMax) → count: two at-grade roads leaving a node within acos(cosMax) of each
 * other run on top of each other for a while (and make huge junctions): the lower-ranked one
 * (then the shorter) is removed. Grade-separated / exclusive roads are never touched.
 */
function dropAcute(G, cosMax) {
  const dirOf = (e, n, out) => {
    const pts = e.pts;
    const fwd = e.a === n;
    const L = pts.length;
    let s = 0;
    let k = 1;
    let p = fwd ? pts[0] : pts[L - 1];
    let q = p;
    for (; k < L; k++) {
      const nq = fwd ? pts[k] : pts[L - 1 - k];
      s += Math.hypot(nq.x - q.x, nq.z - q.z);
      q = nq;
      if (s >= 12) break;
    }
    const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    out.x = (q.x - p.x) / l;
    out.z = (q.z - p.z) / l;
    return out;
  };
  const da = { x: 0, z: 0 };
  const db = { x: 0, z: 0 };
  let count = 0;
  for (const n of G.nodes) {
    if (!n.alive || n.edges.length < 2) continue;
    let again = true;
    while (again && n.edges.length >= 2) {
      again = false;
      for (let i = 0; i < n.edges.length && !again; i++) {
        const e = G.edges[n.edges[i]];
        if (e.attrs.gradeSep || e.attrs.exclusive || e.attrs.ramp) continue;
        dirOf(e, n, da);
        for (let j = i + 1; j < n.edges.length; j++) {
          const f = G.edges[n.edges[j]];
          if (f.attrs.gradeSep || f.attrs.exclusive || f.attrs.ramp || f === e) continue;
          dirOf(f, n, db);
          if (da.x * db.x + da.z * db.z < cosMax) continue;
          const re = DROP_RANK[e.attrs.cls] || 0;
          const rf = DROP_RANK[f.attrs.cls] || 0;
          const victim = re < rf || (re === rf && e.len < f.len) ? e : f;
          if (DROP_RANK[victim.attrs.cls] === undefined || victim.attrs.cls === 'arterial' || victim.attrs.cls === 'rural') break;
          G.removeEdge(victim);
          count++;
          again = true;
          break;
        }
      }
    }
  }
  return count;
}

/**
 * dropOverlaps(G) → count: an at-grade road that runs on top of another at-grade road for more
 * than ~12 m (forced links laid along an existing street) is removed — the lower-ranked one,
 * else the shorter one.
 */
function* dropOverlaps(G) {
  const flat = (e) => e.alive && !e.attrs.gradeSep && !e.attrs.exclusive && !e.attrs.ramp;
  let count = 0;
  // parallel edges between the same two junctions that share a corridor (or form a tiny loop):
  // the other edge keeps the junctions connected, so even rural / mountain roads may go
  for (let i = 0; i < G.edges.length; i++) {
    if (due()) yield;
    const e = G.edges[i];
    if (!flat(e) || e.a === e.b) continue;
    for (const id of e.a.edges) {
      const f = G.edges[id];
      if (f === e || !flat(f) || !((f.a === e.a && f.b === e.b) || (f.a === e.b && f.b === e.a))) continue;
      const re = DROP_RANK[e.attrs.cls] || 0;
      const rf = DROP_RANK[f.attrs.cls] || 0;
      const victim = re < rf || (re === rf && e.len >= f.len) ? e : f;
      const keep = victim === e ? f : e;
      if (Math.min(e.len, f.len) >= 150) {
        const pts = resample(victim.pts, 20);
        let close = 0;
        for (const q of pts) {
          const h = G.nearestEdge(q.x, q.z, 12, (x) => x === keep);
          if (h) close++;
        }
        if (close < pts.length * 0.7) continue;
      }
      G.removeEdge(victim);
      count++;
      break;
    }
  }
  for (let i = 0; i < G.edges.length; i++) {
    if (due()) yield;
    const e = G.edges[i];
    if (!flat(e) || e.len < 30) continue;
    const pts = resample(e.pts, 6);
    let hits = 0;
    let other = null;
    for (let k = 2; k < pts.length - 2; k++) {
      const hw = e.attrs.width * 0.5;
      const h = G.nearestEdge(pts[k].x, pts[k].z, hw + 12, (f) => f !== e && flat(f));
      if (!h || h.d > (hw + h.edge.attrs.width * 0.5) * 0.6) continue;
      // touching at a shared node is a junction, not an overlap
      const f = h.edge;
      const near = (n) => Math.hypot(n.x - pts[k].x, n.z - pts[k].z) < 14;
      if ((f.a === e.a || f.b === e.a) && near(e.a)) continue;
      if ((f.a === e.b || f.b === e.b) && near(e.b)) continue;
      hits++;
      other = f;
    }
    if (hits < 2 || !other) continue;
    const re = DROP_RANK[e.attrs.cls] || 0;
    const ro = DROP_RANK[other.attrs.cls] || 0;
    if (e.attrs === other.attrs && (e.attrs.cls === 'mountain' || e.attrs.cls === 'rural' || e.attrs.cls === 'dirt')) continue; // switchback legs of one road
    const victim = re < ro || (re === ro && e.len <= other.len) ? e : other;
    if (victim.attrs.cls === 'arterial' || victim.attrs.cls === 'rural' || victim.attrs.cls === 'mountain') continue;
    G.removeEdge(victim);
    count++;
  }
  return count;
}

/**
 * repairOneWays(G) → count: one-way alleys must not create sources / sinks — at every node each
 * carriageway leaving must be fed by another arriving one and vice versa (no U-turns), and a
 * one-way alley must not dead-end. Offending one-way alleys become two-way alleys (repeat until
 * stable; ramps are left to the interchange design).
 */
function repairOneWays(G) {
  const twoWay = new Map();
  let count = 0;
  for (let pass = 0; pass < 12; pass++) {
    let changed = 0;
    for (const n of G.nodes) {
      if (!n.alive || n.edges.length === 0) continue;
      let ones = 0;
      let ins = 0;
      let outs = 0;
      for (const id of n.edges) {
        const e = G.edges[id];
        if (e.attrs.oneWay && !e.attrs.ramp) ones++;
        if (!e.attrs.oneWay || e.b === n) ins++;
        if (!e.attrs.oneWay || e.a === n) outs++;
      }
      if (ones === 0) continue;
      let bad = n.edges.length === 1;
      for (const id of n.edges) {
        const e = G.edges[id];
        const myIn = !e.attrs.oneWay || e.b === n ? 1 : 0;
        const myOut = !e.attrs.oneWay || e.a === n ? 1 : 0;
        if ((myOut && ins - myIn < 1) || (myIn && outs - myOut < 1)) bad = true;
      }
      if (!bad) continue;
      for (const id of n.edges.slice()) {
        const e = G.edges[id];
        if (!e.attrs.oneWay || e.attrs.ramp) continue;
        const key = e.attrs.district || '';
        if (!twoWay.has(key)) twoWay.set(key, attrs('alley', { district: e.attrs.district, name: e.attrs.name }));
        e.attrs = twoWay.get(key);
        changed++;
      }
    }
    count += changed;
    if (!changed) break;
  }
  return count;
}

export const PLAN = { RING, CENTRAL_EXPRESS, NORTH_EXPRESS, ARTERIALS, RURAL, DIRT, STREETS };
