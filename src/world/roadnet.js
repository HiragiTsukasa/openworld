// MUGEN CITY — road network of 無限島: geometry finalisation (pure, deterministic).
//
// roadplan.js lays out the planar graph (which roads exist and where); this module turns it
// into the exact ground plan every other system uses:
//   nodes     intersections / joints / dead ends with radius, the flat asphalt polygon, sidewalk
//             corner polygons, crosswalks, traffic control ('signal'|'stop'|'priority'|'none')
//             and per-approach priority
//   segments  centre polylines a → b with heights (points ≤ 8 m apart on curves); `strip` is the
//             part between the two intersections (with mitred side normals) that carries lanes,
//             sidewalks and markings
// Heights: node heights from the smoothed terrain relaxed to the grade limits, then every
// segment gets a profile that follows the terrain within its class' maximum grade (cut / fill),
// is smoothed vertically, flat inside intersections, clears water and the roads it passes over.
// Wherever the profile leaves the ground (water, valleys, overpasses, the two big bridges) the
// segment is split and the piece becomes a bridge (`bridge: true`, terrain untouched below).
//
// Shared by worldmap.js (terrain flattening, lots, map), roads.js (lanes, sidewalks, paths) and
// roadmesh.js (meshes, colliders).

import { CONFIG } from '../core/config.js';
import { RNG } from '../core/rng.js';
import * as HF from './heightfield.js';
import { planRoads } from './roadplan.js';
import { closestOnSeg, pointInPoly, polyArea, polyBounds, rectSegDistance, GridHash } from './geo2d.js';
import { SegStore, buildCsrGridSliced, csrCell } from './segstore.js';
import { due } from './slice.js';
import { BakeWriter, BakeReader, packObjects, unpackColumns, encI32, decI32, encLines, decLines, assertJson, firstDifference, capturing, record, bakeInfo } from './bake.js';
import { resample, densify, polyLength } from './roadgraph.js';

/** sidewalk / curb height above the road surface */
export const CURB_H = 0.15;
/** width (m) of the collision bevel in front of kerb faces towards a carriageway (vehicles mount kerbs) */
export const KERB_RAMP = 0.3;
/** the terrain is exactly the road profile this far beyond the sidewalk / road edge */
export const FLAT_MARGIN = 0.6;
/** ... and blends back to the natural terrain over 6..FLAT_BLEND metres (more for bigger cuts) */
export const FLAT_BLEND = 20;
const BLEND_MIN = 6;
const MAX_STRIP_EDGE = 24;
/** extra roadway width of streets with roadside parking bays (both sides) */
export const PARKING_EXTRA = 4.6;
/** vertical clearance of a road passing over another (deck surface above the lower surface) */
const CLEARANCE = 7.4;

/**
 * Road type table (ARCHITECTURE §8.3): defaults per type (lanes per direction, lane width,
 * roadway width, speed limit in m/s, sidewalk width). Individual segments may differ (see
 * segment fields).
 */
export const ROAD_TYPES = {
  expressway: { lanes: 2, laneWidth: 3.6, width: 22.4, speedLimit: 27.8, sidewalk: 0 },
  arterial: { lanes: 2, laneWidth: 3.4, width: 15.2, speedLimit: 16.7, sidewalk: 3.5 },
  street: { lanes: 1, laneWidth: 3.25, width: 6.5, speedLimit: 11.1, sidewalk: 2.5 },
  alley: { lanes: 1, laneWidth: 2.6, width: 5.2, speedLimit: 5.6, sidewalk: 0 },
  rural: { lanes: 1, laneWidth: 3.25, width: 8, speedLimit: 16.7, sidewalk: 0 },
  dirt: { lanes: 1, laneWidth: 2.4, width: 5.6, speedLimit: 8.3, sidewalk: 0 },
  bridge: { lanes: 2, laneWidth: 3.5, width: 14, speedLimit: 22.2, sidewalk: 0 },
  runway: { lanes: 1, laneWidth: 20, width: 45, speedLimit: 80, sidewalk: 0 },
  taxiway: { lanes: 1, laneWidth: 9, width: 21, speedLimit: 12, sidewalk: 0 },
};

/** importance rank per road type (traffic control, map drawing) */
export const RANK = { expressway: 6, runway: 0, taxiway: 0, arterial: 5, rural: 4, street: 3, alley: 1, dirt: 0, bridge: 4 };

const _c = { t: 0, x: 0, z: 0, d2: 0 };
const _b = { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };
const _wq = { level: 0, dist: 0, kind: 0, width: 0 };

function nat(x, z) {
  return HF.gridHeight(x, z);
}

function smooth01(u) {
  return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
}

// ------------------------------------------------------------------------------------------------
// graph → nodes / segments
// ------------------------------------------------------------------------------------------------

function mkNode(net, x, z) {
  const n = {
    id: net.nodes.length, x, y: 0, z,
    /** segments meeting here */
    segments: [],
    /** arms sorted by angle: {segment, atA, dx, dz, angle, half, sw, cut, sx, sy, sz, rx, rz, tx, tz, group, priority, rule} */
    arms: [],
    /** corner between arm i and arm i+1: {i, j, px, pz, qx, qz, straight, poly, cx, cz} */
    corners: [],
    /** pedestrian crossings: {segment, arm, x0, z0, x1, z1, cx, cz, dx, dz, width, length, y, edge} */
    crosswalks: [],
    /** flat asphalt polygon [x, z, ...] of the intersection (null for dead ends / plain joints) */
    poly: null,
    /** 'end' | 'joint' | 'intersection' */
    kind: 'end',
    /** traffic control: 'signal' | 'stop' | 'priority' | 'none' */
    control: 'none',
    signal: false,
    signalOffset: 0,
    deadEnd: false,
    radius: 0,
    /** radius of the circle containing the asphalt + sidewalk corners (lot clearance) */
    clearR: 0,
    mainSegment: null,
    /** part of an interchange / special junction */
    ramp: false,
    fixedY: null,
    minY: 1.4,
    y0: 0,
  };
  net.nodes.push(n);
  return n;
}

function isStraight(pts) {
  const a = pts[0];
  const b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    closestOnSeg(pts[i].x, pts[i].z, a.x, a.z, b.x, b.z, _c);
    if (_c.d2 > 0.64) return false;
  }
  return true;
}

/** smallest turning radius per class (the outer lane must not fold over on the inside of a bend) */
const R_MIN = { expressway: 60, expressway3: 60, ramp: 16, arterial: 14, rural: 10, mountain: 9, street: 7, narrow: 6, alley: 5, alley1: 5, dirt: 6, runway: 15, taxiway: 15 };

/**
 * relaxCurves(pts, rmin) → pts with kinks tighter than rmin eased out (end points fixed): each
 * vertex whose circumradius with its neighbours is below rmin moves halfway to their midpoint,
 * repeated until the bend has spread over enough vertices.
 */
function relaxCurves(pts, rmin) {
  const n = pts.length;
  if (n < 3) return pts;
  const p = pts.map((q) => ({ x: q.x, z: q.z }));
  // spikes (the polyline turning back by > 100° at one vertex) are cut off first
  for (let k = 1; k < p.length - 1 && p.length > 2; ) {
    const a = p[k - 1];
    const b = p[k];
    const c = p[k + 1];
    const ux = b.x - a.x;
    const uz = b.z - a.z;
    const vx = c.x - b.x;
    const vz = c.z - b.z;
    const cos = (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
    if (cos < -0.17) {
      p.splice(k, 1);
      if (k > 1) k--;
    } else k++;
  }
  const n2 = p.length;
  if (n2 < 3) return p;
  // Gauss–Seidel sweeps (each vertex sees its already-moved predecessor). A vertex is only
  // re-tested when one of its three inputs changed since its last test — vertex k − 1 in this
  // sweep, k or k + 1 in the previous one; otherwise the verdict ("stays") is the same, so the
  // sweeps give exactly the result of testing every vertex every time.
  const X = new Float64Array(n2);
  const Z = new Float64Array(n2);
  for (let k = 0; k < n2; k++) {
    X[k] = p[k].x;
    Z[k] = p[k].z;
  }
  let prev = new Uint8Array(n2 + 1).fill(1);
  let cur = new Uint8Array(n2 + 1);
  for (let it = 0; it < 400; it++) {
    let moved = false;
    for (let k = 1; k < n2 - 1; k++) {
      if (!(cur[k - 1] | prev[k] | prev[k + 1])) continue;
      const ax = X[k - 1];
      const az = Z[k - 1];
      const bx = X[k];
      const bz = Z[k];
      const cx = X[k + 1];
      const cz = Z[k + 1];
      const area2 = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
      if (area2 < 1e-6) continue;
      const R = (Math.hypot(bx - ax, bz - az) * Math.hypot(cx - bx, cz - bz) * Math.hypot(ax - cx, az - cz)) / (2 * area2);
      if (R >= rmin) continue;
      X[k] = bx + ((ax + cx) * 0.5 - bx) * 0.5;
      Z[k] = bz + ((az + cz) * 0.5 - bz) * 0.5;
      cur[k] = 1;
      moved = true;
    }
    if (!moved) break;
    const t = prev;
    prev = cur;
    cur = t;
    cur.fill(0);
  }
  for (let k = 1; k < n2 - 1; k++) {
    p[k].x = X[k];
    p[k].z = Z[k];
  }
  return p;
}

/**
 * A road segment. `points` / `cum` / `strip` are plain arrays while the network is being built;
 * once it is finished they move into the typed arrays of the SegStore (`net.store`) and these
 * accessors hand out read-only snapshots built on demand (see segstore.js).
 */
class Seg {
  constructor() {
    this._pts = null;
    this._cum = null;
    this._strip = null;
    this._store = null;
    // every field of mkSeg, in its order: the objects keep one compact shape (properties added
    // one by one through Object.assign would turn each segment into a hash table)
    this.id = 0;
    this.a = null;
    this.b = null;
    this.type = '';
    this.cls = '';
    this.lanes = 0;
    this.laneWidth = 0;
    this.median = 0;
    this.shoulder = 0;
    this.width = 0;
    this.half = 0;
    this.speedLimit = 0;
    this.sidewalk = false;
    this.sidewalkWidth = 0;
    this.oneWay = false;
    this.parking = false;
    this.divided = false;
    this.name = '';
    this.district = null;
    this.ramp = false;
    this.cul = false;
    this.gradeSep = false;
    this.exclusive = false;
    this.traffic = true;
    this.maxGrade = 0;
    this.bridge = false;
    this.bridgeKind = null;
    this.bridgeName = '';
    this.length = 0;
    this.cutA = 0;
    this.cutB = 0;
    this.flatten = true;
    this.lanesFwd = null;
    this.lanesBack = null;
    this.attrs = null;
  }

  /** [{x, y, z}] centre polyline a → b (node to node) with heights */
  get points() {
    const v = this._pts;
    return v !== null ? v : this._store !== null ? this._store.points(this.id) : null;
  }

  set points(v) {
    this._pts = v;
  }

  /** Float32Array: station (arc length) of every centre-line point */
  get cum() {
    const v = this._cum;
    return v !== null ? v : this._store !== null ? this._store.cum(this.id) : null;
  }

  set cum(v) {
    this._cum = v;
  }

  /** [{x, y, z, s, tx, tz, nx, nz}] between the intersections; (nx, nz) = mitred right normal */
  get strip() {
    const v = this._strip;
    return v !== null ? v : this._store !== null ? this._store.strip(this.id) : null;
  }

  set strip(v) {
    this._strip = v;
  }
}

function mkSeg(net, a, b, at, pts2d) {
  let src = pts2d;
  if (!isStraight(pts2d)) {
    const rmin = Math.max(R_MIN[at.ramp ? 'ramp' : at.cls] || 8, (at.width || 8) * 0.65);
    src = relaxCurves(resample(pts2d, 7.5), rmin);
  }
  const pts = (isStraight(src) ? densify([src[0], src[src.length - 1]], 7.5) : resample(src, 7.5)).map((p) => ({ x: p.x, y: 0, z: p.z }));
  pts[0].x = a.x;
  pts[0].z = a.z;
  pts[pts.length - 1].x = b.x;
  pts[pts.length - 1].z = b.z;
  // the snapped ends (and relaxed curves) may stretch a step: keep points ≤ 8 m apart
  for (let k = 1; k < pts.length; k++) {
    const l = Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    if (l > 7.9) pts.splice(k, 0, { x: (pts[k].x + pts[k - 1].x) * 0.5, y: 0, z: (pts[k].z + pts[k - 1].z) * 0.5 });
    if (l > 7.9) k--;
  }
  const width = at.width;
  const s = Object.assign(new Seg(), {
    id: net.segments.length, a, b,
    type: at.type,
    /** finer class: expressway / ramp / arterial / street / narrow / alley / rural / mountain / dirt / runway / taxiway */
    cls: at.ramp ? 'ramp' : at.cls,
    lanes: at.lanes, laneWidth: at.laneWidth,
    /** median width between the two carriageways (divided roads) */
    median: at.median || 0,
    /** paved shoulder on each side outside the outer lanes */
    shoulder: at.shoulder || 0,
    /** roadway width (curb to curb / edge to edge) and half of it */
    width, half: width / 2,
    speedLimit: at.speed,
    sidewalk: (at.sidewalk || 0) > 0, sidewalkWidth: at.sidewalk || 0,
    oneWay: !!at.oneWay, parking: !!at.parking,
    divided: (at.median || 0) > 0,
    name: at.name || '',
    district: at.district || null,
    ramp: !!at.ramp, cul: !!at.cul,
    gradeSep: !!at.gradeSep, exclusive: !!at.exclusive,
    /** ambient traffic may use it (false for runways / taxiways) */
    traffic: !at.exclusive,
    maxGrade: at.maxGrade || 0.1,
    /** bridge span: deck carried by the road mesh, terrain untouched below */
    bridge: false,
    /** 'beam' (water) | 'viaduct' (valley / overpass) | 'cable' | 'suspension' (null when not a bridge) */
    bridgeKind: null,
    bridgeName: '',
    /** centre polyline a → b (node to node) with heights */
    points: pts,
    cum: null,
    length: 0,
    /** distance from node a / node b at which the intersection ends and the strip starts */
    cutA: 0, cutB: 0,
    /** [{x, y, z, s, tx, tz, nx, nz}] between the intersections; (nx, nz) = mitred right normal */
    strip: null,
    /** terrain is flattened along this segment (false on bridges) */
    flatten: true,
    lanesFwd: [], lanesBack: [],
    attrs: at,
  });
  net.segments.push(s);
  a.segments.push(s);
  b.segments.push(s);
  stations(s);
  return s;
}

function stations(seg) {
  const pts = seg.points;
  const cum = new Float32Array(pts.length);
  let len = 0;
  for (let k = 1; k < pts.length; k++) {
    len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    cum[k] = len;
  }
  seg.cum = cum;
  seg.length = len;
}

/** pointAtStation(seg, s, out) → out {x, y, z, dx, dz} on the centre polyline at arc length s. */
export function pointAtStation(seg, s, out) {
  const pts = seg.points;
  const cum = seg.cum;
  const n = pts.length;
  if (s <= 0) s = 0;
  else if (s >= seg.length) s = seg.length;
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
// intersections (2D)
// ------------------------------------------------------------------------------------------------

function cornerPoint(n, A, B, ha, hb, out) {
  // A's edge facing B: n + R(dA)·ha + t·dA,  B's edge facing A: n − R(dB)·hb + u·dB,  R(d) = (−dz, dx)
  const rax = -A.dz;
  const raz = A.dx;
  const rbx = -B.dz;
  const rbz = B.dx;
  const c = A.dx * B.dz - A.dz * B.dx;
  const dot = A.dx * B.dx + A.dz * B.dz;
  if (Math.abs(c) < 0.2) {
    out.straight = dot < 0;
    const h = Math.max(ha, hb);
    const push = dot < 0 ? 0 : 24;
    out.x = n.x + rax * h + A.dx * push;
    out.z = n.z + raz * h + A.dz * push;
    return out;
  }
  const wx = -rbx * hb - rax * ha;
  const wz = -rbz * hb - raz * ha;
  let t = (wx * B.dz - wz * B.dx) / c;
  // nearly straight continuations between roads of different widths: the offset edges meet far
  // away; keep the junction compact (the width change happens within the junction polygon)
  const lim = dot < -0.5 ? Math.max(ha, hb) * 1.2 : 40;
  if (t > lim) t = lim;
  else if (t < -lim) t = -lim;
  out.x = n.x + rax * ha + A.dx * t;
  out.z = n.z + raz * ha + A.dz * t;
  out.straight = false;
  return out;
}

function* computeNodeArms(net, list) {
  const tmp = { x: 0, z: 0, straight: false };
  const nodes = list || net.nodes;
  for (let ni = 0; ni < nodes.length; ni++) {
    if (due()) yield;
    const n = nodes[ni];
    const arms = [];
    for (let k = 0; k < n.segments.length; k++) {
      const seg = n.segments[k];
      const atA = seg.a === n;
      const pts = seg.points;
      const p0 = atA ? pts[0] : pts[pts.length - 1];
      // direction from a point a few metres out (stable on short first pieces)
      let i = atA ? 1 : pts.length - 2;
      let p1 = pts[i];
      while (Math.hypot(p1.x - p0.x, p1.z - p0.z) < 6 && i > 0 && i < pts.length - 1) {
        i += atA ? 1 : -1;
        p1 = pts[i];
      }
      let dx = p1.x - p0.x;
      let dz = p1.z - p0.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      arms.push({
        segment: seg, node: n, atA, dx, dz, angle: Math.atan2(dz, dx),
        half: seg.half, sw: seg.sidewalk ? seg.sidewalkWidth : 0, cut: 0,
        sx: n.x, sy: n.y, sz: n.z, rx: -dz, rz: dx, tx: dx, tz: dz, pmax: 0,
        /** signal phase group (0 / 1) */
        group: 0,
        /** approach has right of way */
        priority: true,
        /** 'signal' | 'priority' | 'stop' | 'yield' | 'none' */
        rule: 'none',
      });
    }
    arms.sort((p, q) => p.angle - q.angle);
    n.arms = arms;
    n.kind = arms.length >= 3 ? 'intersection' : arms.length === 2 ? 'joint' : 'end';
    n.deadEnd = arms.length <= 1;
    let main = null;
    for (let k = 0; k < arms.length; k++) if (!main || (RANK[arms[k].segment.type] || 0) * 100 + arms[k].half > (RANK[main.type] || 0) * 100 + main.half) main = arms[k].segment;
    n.mainSegment = main;
    const m = arms.length;
    n.corners = [];
    if (m < 2) {
      for (const A of arms) {
        A.cut = 0;
        if (A.atA) A.segment.cutA = 0;
        else A.segment.cutB = 0;
      }
      continue;
    }
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      const B = arms[(i + 1) % m];
      const corner = { i, j: (i + 1) % m, px: 0, pz: 0, qx: 0, qz: 0, straight: false, poly: null, cx: 0, cz: 0, node: n, swNode: null, lt: 0, fr: 0, theta: 0, arc: null, ox: 0, oz: 0 };
      cornerPoint(n, A, B, A.half, B.half, tmp);
      corner.px = tmp.x;
      corner.pz = tmp.z;
      corner.straight = tmp.straight;
      cornerPoint(n, A, B, A.half + A.sw, B.half + B.sw, tmp);
      corner.qx = tmp.x;
      corner.qz = tmp.z;
      n.corners.push(corner);
    }
    // rounded kerb / edge corners at junctions: desired fillet per corner (tangent length lt)
    for (let i = 0; i < m; i++) planFillet(n, arms[i], arms[(i + 1) % m], n.corners[i], m);
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      const c1 = n.corners[i];
      const c0 = n.corners[(i + m - 1) % m];
      const proj = (x, z) => (x - n.x) * A.dx + (z - n.z) * A.dz;
      const pmax = Math.max(proj(c1.px, c1.pz), proj(c0.px, c0.pz), 0);
      let cut = Math.max(pmax, proj(c1.qx, c1.qz), proj(c0.qx, c0.qz), 0);
      // the kerb returns (fillets) and, on urban arms, a crosswalk beyond them
      const fil = Math.max(c1.lt > 0 ? proj(c1.px, c1.pz) + c1.lt : 0, c0.lt > 0 ? proj(c0.px, c0.pz) + c0.lt : 0, 0);
      if (m >= 3) {
        let need = fil;
        if (A.sw > 0 && !(A.segment.gradeSep && !A.segment.ramp)) need = Math.max(fil, pmax) + crosswalkWidth(A.segment) + 0.75;
        if (need > cut) cut = need;
      }
      if (m === 2 && c1.straight && c0.straight) cut = 0;
      if (cut > 30) cut = 30;
      // leave at least 6 m of lane between the two junctions of a short segment
      const capCut = Math.min(A.segment.length * 0.45, Math.max(0, (A.segment.length - 6) * 0.5));
      if (cut > capCut) cut = capCut;
      A.cut = cut;
      A.pmax = Math.min(pmax, cut);
      A.fil = Math.min(Math.max(fil, A.pmax), cut);
      if (A.atA) A.segment.cutA = cut;
      else A.segment.cutB = cut;
    }
    // fillets shrink to what the final cuts leave room for
    for (let i = 0; i < m; i++) fitFillet(n, arms[i], arms[(i + 1) % m], n.corners[i]);
  }
}

/** preferred kerb / edge return radius per road class (m) */
const FILLET_R = { expressway: 10, ramp: 9, arterial: 6, street: 4, narrow: 3, alley: 2.5, alley1: 2.5, rural: 8, mountain: 6, dirt: 4, runway: 20, taxiway: 15 };

/** painted crosswalk width across an arm */
export function crosswalkWidth(seg) {
  return seg.type === 'arterial' ? 4 : seg.cls === 'narrow' ? 2.5 : 3;
}

/** desired fillet of a junction corner between arms A and B (A → B counter-clockwise) */
function planFillet(n, A, B, c, m) {
  c.lt = 0;
  c.fr = 0;
  c.arc = null;
  if (m < 3 || c.straight) return;
  const cross = A.dx * B.dz - A.dz * B.dx;
  const dot = A.dx * B.dx + A.dz * B.dz;
  if (cross < 0.2) return;
  const theta = Math.atan2(cross, dot);
  const half = Math.tan(theta * 0.5);
  if (!(half > 0.05)) return;
  let R = Math.min(FILLET_R[A.segment.cls] || 4, FILLET_R[B.segment.cls] || 4);
  const sw = A.sw > 0 && B.sw > 0 ? Math.min(A.sw, B.sw) : Math.max(A.sw, B.sw);
  if (sw > 0) {
    // keep ≥ 60 % of the sidewalk width at the apex of the kerb return
    const s = Math.sin(theta * 0.5);
    if (s < 0.999) R = Math.min(R, (0.4 * sw) / (1 - s));
  }
  c.fr = R;
  c.lt = Math.min(14, R / half);
  c.theta = theta;
}

/** final fillet: tangent points on both edges inside the junction (≤ the arm cuts), arc points */
function fitFillet(n, A, B, c) {
  if (!(c.lt > 0)) return;
  const projA = (c.px - n.x) * A.dx + (c.pz - n.z) * A.dz;
  const projB = (c.px - n.x) * B.dx + (c.pz - n.z) * B.dz;
  let lt = Math.min(c.lt, A.cut - projA, B.cut - projB);
  const half = Math.tan(c.theta * 0.5);
  const R = lt * half;
  if (!(R >= 0.6)) {
    c.lt = 0;
    c.fr = 0;
    return;
  }
  c.lt = lt;
  c.fr = R;
  // tangent points, arc centre on the bisector
  const ax = c.px + A.dx * lt;
  const az = c.pz + A.dz * lt;
  const bx = c.px + B.dx * lt;
  const bz = c.pz + B.dz * lt;
  let mx = A.dx + B.dx;
  let mz = A.dz + B.dz;
  const ml = Math.hypot(mx, mz) || 1;
  mx /= ml;
  mz /= ml;
  const dist = R / Math.sin(c.theta * 0.5);
  const ox = c.px + mx * dist;
  const oz = c.pz + mz * dist;
  const a0 = Math.atan2(az - oz, ax - ox);
  let a1 = Math.atan2(bz - oz, bx - ox);
  let da = a1 - a0;
  while (da > Math.PI) da -= Math.PI * 2;
  while (da < -Math.PI) da += Math.PI * 2;
  const steps = Math.max(2, Math.ceil(Math.abs(da) / (Math.PI / 14)));
  const arc = [];
  for (let k = 0; k <= steps; k++) {
    const a = a0 + (da * k) / steps;
    arc.push(ox + Math.cos(a) * R, oz + Math.sin(a) * R);
  }
  arc[0] = ax;
  arc[1] = az;
  arc[arc.length - 2] = bx;
  arc[arc.length - 1] = bz;
  c.arc = arc;
  c.ox = ox;
  c.oz = oz;
}

// ------------------------------------------------------------------------------------------------
// heights
// ------------------------------------------------------------------------------------------------

function initNodeHeights(net, water) {
  for (const n of net.nodes) {
    let sum = nat(n.x, n.z) * 2;
    for (let k = 0; k < 4; k++) sum += nat(n.x + (k === 0 ? 12 : k === 1 ? -12 : 0), n.z + (k === 2 ? 12 : k === 3 ? -12 : 0));
    let y = sum / 6;
    n.minY = 1.4;
    if (water) {
      water(n.x, n.z, _wq);
      if (_wq.kind && _wq.dist < 12) n.minY = Math.max(n.minY, _wq.level + 2);
    }
    n.y = Math.max(n.minY, y);
    n.y0 = n.y;
  }
}

/** lower bounds a profile imposes on its end nodes (water, decks, clearances) */
function nodeMinFromLow(seg, low) {
  const n = low.length;
  const g = seg.maxGrade * 0.95;
  const fa = seg.cutA + 1.5;
  const fb = seg.cutB + 1.5;
  const L = seg.length;
  for (let i = 0; i < n; i++) {
    if (low[i] === -Infinity) continue;
    const ra = low[i] - g * Math.max(0, seg.cum[i] - fa);
    const rb = low[i] - g * Math.max(0, L - seg.cum[i] - fb);
    if (ra > seg.a.minY) seg.a.minY = ra;
    if (rb > seg.b.minY) seg.b.minY = rb;
  }
}

/**
 * relax node heights towards the grade limits of the given segments (fixed nodes stay; nodes
 * with more arms move less; no node leaves its natural height by more than MAX_SHIFT unless a
 * lower bound lifts it — what is left over is absorbed by a steeper profile in between)
 */
const MAX_SHIFT = 9;
const MAX_SHIFT_RURAL = 24;
function* relaxNodes(segments, iterations) {
  for (let it = 0; it < iterations; it++) {
    if (due()) yield;
    let worst = 0;
    for (const s of segments) {
      const L = Math.max(s.length - s.cutA - s.cutB - 3, s.length * 0.4, 1);
      const lim = s.maxGrade * 0.9 * L;
      const A = s.a;
      const B = s.b;
      const d = B.y - A.y;
      const ex = Math.abs(d) - lim;
      if (ex <= 0.01) continue;
      const fa = A.fixedY !== null;
      const fb = B.fixedY !== null;
      if (fa && fb) continue;
      const sgn = d > 0 ? 1 : -1;
      const wa = fa ? 0 : 1 / A.segments.length;
      const wb = fb ? 0 : 1 / B.segments.length;
      const ka = wa / (wa + wb);
      const ya = clampShift(A, A.y + sgn * ex * ka, fa);
      const yb = clampShift(B, B.y - sgn * ex * (1 - ka), fb);
      worst = Math.max(worst, Math.abs(ya - A.y) + Math.abs(yb - B.y));
      A.y = ya;
      B.y = yb;
    }
    if (worst < 0.05) break;
  }
}

function clampShift(n, y, fixed) {
  if (fixed) return n.y;
  const m = n.segments.some((q) => q.sidewalk) ? MAX_SHIFT : MAX_SHIFT_RURAL;
  const lo = Math.max(n.minY, n.y0 - m);
  const hi = Math.max(n.minY, n.y0 + m);
  return y < lo ? lo : y > hi ? hi : y;
}

/**
 * lowBounds(seg, ctx, extraLow?) → {low, flags}: per point lower bound of the surface and
 * flags (1 water, 2 forced bridge deck, 4 overpass clearance) used to find bridge spans.
 */
function lowBounds(seg, ctx, extraLow) {
  const pts = seg.points;
  const n = pts.length;
  const low = new Float64Array(n).fill(-Infinity);
  const flags = new Uint8Array(n);
  const clr = seg.type === 'expressway' ? 9 : seg.type === 'dirt' ? 3 : 5;
  const forced = seg.type === 'expressway' && !seg.ramp ? ctx.forced : NONE;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const h = nat(p.x, p.z);
    if (h < 0.6) {
      flags[i] |= 1;
      low[i] = Math.max(low[i], clr + 2);
    } else if (ctx.water) {
      ctx.water(p.x, p.z, _wq);
      if (_wq.kind && _wq.dist < seg.half + 3) {
        flags[i] |= 1;
        low[i] = Math.max(low[i], _wq.level + clr);
      }
    }
    for (const fb of forced) {
      const ex = fb.bx - fb.ax;
      const ez = fb.bz - fb.az;
      const L2 = ex * ex + ez * ez;
      const t = ((p.x - fb.ax) * ex + (p.z - fb.az) * ez) / L2;
      if (t < 0 || t > 1) continue;
      const d = Math.abs((p.x - fb.ax) * ez - (p.z - fb.az) * ex) / Math.sqrt(L2);
      if (d > 40) continue;
      flags[i] |= 2;
      // deck with a gentle crest: highest in the middle of the span
      low[i] = Math.max(low[i], fb.deck * (0.45 + 0.55 * Math.sin(Math.PI * t)));
    }
    if (extraLow && extraLow[i] > low[i]) {
      low[i] = extraLow[i];
      flags[i] |= 4;
    }
  }
  return { low, flags };
}
const NONE = [];
const DEBUG_PROFILES = typeof process !== "undefined" && !!(process.env && process.env.RN_DEBUG);

/** profile(seg, lb) — fills seg.points[].y (grade limited, smoothed, flat at the nodes) */
function profile(seg, lb) {
  const pts = seg.points;
  const n = pts.length;
  const y = new Float64Array(n);
  const low = lb.low;
  const flags = lb.flags;
  const fixed = new Float64Array(n).fill(NaN);
  const cum0 = seg.cum;
  const free = Math.max(seg.length - Math.min(seg.cutA + 1.5, seg.length * 0.5) - Math.min(seg.cutB + 1.5, seg.length * 0.5), 1);
  // the grade limit, or the constant grade needed between the two node heights when steeper
  const g = Math.max(seg.maxGrade, (Math.abs(seg.b.y - seg.a.y) / free) * 1.02);
  void cum0;
  for (let i = 0; i < n; i++) {
    const h = nat(pts[i].x, pts[i].z);
    y[i] = flags[i] & 1 ? low[i] : h;
  }
  const cum = seg.cum;
  const L = seg.length;
  const fa = Math.min(seg.cutA + 1.5, L * 0.5);
  const fb = Math.min(seg.cutB + 1.5, L * 0.5);
  for (let i = 0; i < n; i++) {
    if (cum[i] <= fa) fixed[i] = seg.a.y;
    else if (L - cum[i] <= fb) fixed[i] = seg.b.y;
  }
  fixed[0] = seg.a.y;
  fixed[n - 1] = seg.b.y;
  const fix = () => {
    for (let i = 0; i < n; i++) if (fixed[i] === fixed[i]) y[i] = fixed[i];
  };
  fix();
  // cut: lower envelope with slope g (no climbs steeper than g away from any sample)
  for (let i = 1; i < n; i++) {
    const lim = y[i - 1] + g * (cum[i] - cum[i - 1]);
    if (y[i] > lim && !(fixed[i] === fixed[i])) y[i] = lim;
  }
  for (let i = n - 2; i >= 0; i--) {
    const lim = y[i + 1] + g * (cum[i + 1] - cum[i]);
    if (y[i] > lim && !(fixed[i] === fixed[i])) y[i] = lim;
  }
  // fill: upper envelope of the lower bounds (water / decks / clearances / fixed points)
  for (let i = 0; i < n; i++) {
    if (low[i] > y[i]) y[i] = low[i];
    if (fixed[i] === fixed[i]) y[i] = fixed[i];
  }
  for (let i = 1; i < n; i++) {
    const lim = y[i - 1] - g * (cum[i] - cum[i - 1]);
    if (y[i] < lim && !(fixed[i] === fixed[i])) y[i] = lim;
  }
  for (let i = n - 2; i >= 0; i--) {
    const lim = y[i + 1] - g * (cum[i + 1] - cum[i]);
    if (y[i] < lim && !(fixed[i] === fixed[i])) y[i] = lim;
  }
  // vertical curves
  const passes = seg.type === 'expressway' ? 14 : seg.type === 'arterial' ? 8 : seg.type === 'dirt' ? 3 : 5;
  const tmp = new Float64Array(n);
  for (let p = 0; p < passes; p++) {
    tmp.set(y);
    for (let i = 1; i < n - 1; i++) {
      if (fixed[i] === fixed[i]) continue;
      let v = (tmp[i - 1] + 2 * tmp[i] + tmp[i + 1]) * 0.25;
      if (v < low[i]) v = low[i];
      y[i] = v;
    }
  }
  fix();
  for (let i = 0; i < n; i++) pts[i].y = y[i];
  return flags;
}

/** elevation (m above the natural ground) from which a road becomes a bridge instead of a fill */
function bridgeThreshold(seg) {
  return seg.type === 'expressway' ? 4.5 : seg.type === 'arterial' ? 6 : 7.5;
}

/** bridge spans of a profiled segment → [[i0, i1, kind]] index ranges (inclusive) */
function bridgeSpans(seg, flags, ctx) {
  const pts = seg.points;
  const n = pts.length;
  const cum = seg.cum;
  const L = seg.length;
  const elev = new Uint8Array(n);
  const thr = bridgeThreshold(seg);
  for (let i = 0; i < n; i++) {
    const h = nat(pts[i].x, pts[i].z);
    // water, forced decks and overpasses (the lower road may run in a cutting below natural
    // ground: the upper road still spans it) are bridges, like anything high above the ground
    if (flags[i] & 7 || pts[i].y - h > thr) elev[i] = 1;
  }
  const spans = [];
  let i = 0;
  while (i < n) {
    if (!elev[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && elev[j + 1]) j++;
    spans.push([i, j]);
    i = j + 1;
  }
  // merge spans separated by short gaps, extend to the abutments, drop short dry dips
  const out = [];
  for (const sp of spans) {
    const prev = out[out.length - 1];
    if (prev && cum[sp[0]] - cum[prev[1]] < 26) prev[1] = sp[1];
    else out.push([sp[0], sp[1]]);
  }
  const res = [];
  const minS = Math.min(seg.cutA + 3, L * 0.5);
  const maxS = Math.max(L - seg.cutB - 3, L * 0.5);
  for (const sp of out) {
    let water = false;
    let forced = false;
    let over = false;
    for (let k = sp[0]; k <= sp[1]; k++) {
      if (flags[k] & 1) water = true;
      if (flags[k] & 2) forced = true;
      if (flags[k] & 4) over = true;
    }
    let i0 = Math.max(0, sp[0] - 1);
    let i1 = Math.min(n - 1, sp[1] + 1);
    while (i0 < n - 1 && cum[i0] < minS) i0++;
    while (i1 > 0 && cum[i1] > maxS) i1--;
    if (i1 - i0 < 1) continue;
    const len = cum[i1] - cum[i0];
    if (!water && !forced && !over && len < (seg.type === 'expressway' ? 24 : 40)) continue;
    let kind = forced ? ctx.forcedKind(pts[(i0 + i1) >> 1]) : water ? 'beam' : 'viaduct';
    res.push([i0, i1, kind]);
  }
  return res;
}

/** split seg at point indices → pieces [seg...] (new joint nodes inherit the profile height) */
function splitSegment(net, seg, cuts) {
  // cuts: sorted point indices (exclusive of 0 / n-1) where the segment is split
  const pts = seg.points;
  const pieces = [];
  let start = 0;
  let a = seg.a;
  const bounds = cuts.concat([pts.length - 1]);
  // detach the original
  const ra = seg.a.segments.indexOf(seg);
  if (ra >= 0) seg.a.segments.splice(ra, 1);
  const rb = seg.b.segments.indexOf(seg);
  if (rb >= 0) seg.b.segments.splice(rb, 1);
  seg.dead = true;
  for (const end of bounds) {
    if (end <= start) continue;
    const p = pts[end];
    const b = end === pts.length - 1 ? seg.b : mkNode(net, p.x, p.z);
    if (b !== seg.b) {
      b.y = p.y;
      b.fixedY = p.y;
    }
    const sub = pts.slice(start, end + 1).map((q) => ({ x: q.x, y: q.y, z: q.z }));
    const s = mkSegRaw(net, a, b, seg, sub);
    pieces.push(s);
    a = b;
    start = end;
  }
  return pieces;
}

function mkSegRaw(net, a, b, proto, pts) {
  const s = Object.assign(new Seg(), proto);
  s.id = net.segments.length;
  s.a = a;
  s.b = b;
  s.points = pts;
  s.lanesFwd = [];
  s.lanesBack = [];
  s.strip = null;
  s.dead = false;
  s.cutA = 0;
  s.cutB = 0;
  stations(s);
  net.segments.push(s);
  a.segments.push(s);
  b.segments.push(s);
  return s;
}

// ------------------------------------------------------------------------------------------------
// strips, polygons, crosswalks, control
// ------------------------------------------------------------------------------------------------

function* buildStrips(net) {
  const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  for (const seg of net.segments) {
    if (due()) yield;
    const s0 = seg.cutA;
    const s1 = Math.max(s0 + 0.5, seg.length - seg.cutB);
    const raw = [];
    pointAtStation(seg, s0, p);
    raw.push({ x: p.x, y: p.y, z: p.z, s: s0 });
    for (let k = 1; k < seg.points.length - 1; k++) {
      const s = seg.cum[k];
      if (s > s0 + 0.5 && s < s1 - 0.5) raw.push({ x: seg.points[k].x, y: seg.points[k].y, z: seg.points[k].z, s });
    }
    pointAtStation(seg, s1, p);
    raw.push({ x: p.x, y: p.y, z: p.z, s: s1 });
    const strip = [raw[0]];
    for (let k = 1; k < raw.length; k++) {
      const a = raw[k - 1];
      const b = raw[k];
      const len = b.s - a.s;
      const parts = Math.max(1, Math.ceil(len / MAX_STRIP_EDGE));
      for (let q = 1; q < parts; q++) {
        const t = q / parts;
        strip.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, s: a.s + len * t });
      }
      strip.push(b);
    }
    const m = strip.length;
    for (let k = 0; k < m; k++) {
      const cur = strip[k];
      let ax = 0;
      let az = 0;
      let bx = 0;
      let bz = 0;
      if (k > 0) {
        ax = cur.x - strip[k - 1].x;
        az = cur.z - strip[k - 1].z;
        const l = Math.hypot(ax, az) || 1;
        ax /= l;
        az /= l;
      }
      if (k < m - 1) {
        bx = strip[k + 1].x - cur.x;
        bz = strip[k + 1].z - cur.z;
        const l = Math.hypot(bx, bz) || 1;
        bx /= l;
        bz /= l;
      }
      if (k === 0) {
        ax = bx;
        az = bz;
      } else if (k === m - 1) {
        bx = ax;
        bz = az;
      }
      let tx = ax + bx;
      let tz = az + bz;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      let miter = 1 / Math.max(0.6, tx * ax + tz * az);
      if (miter > 1.6) miter = 1.6;
      cur.tx = tx;
      cur.tz = tz;
      cur.nx = -tz * miter;
      cur.nz = tx * miter;
    }
    seg.strip = strip;
  }
}

function* buildNodePolys(net, rng) {
  for (const n of net.nodes) {
    if (due()) yield;
    const arms = n.arms;
    const m = arms.length;
    let radius = 0;
    let clear = 0;
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      const strip = A.segment.strip;
      const sp = A.atA ? strip[0] : strip[strip.length - 1];
      const sign = A.atA ? 1 : -1;
      A.sx = sp.x;
      A.sy = sp.y;
      A.sz = sp.z;
      A.rx = sp.nx * sign;
      A.rz = sp.nz * sign;
      A.tx = sp.tx * sign;
      A.tz = sp.tz * sign;
      const d = Math.hypot(A.sx - n.x, A.sz - n.z);
      radius = Math.max(radius, d + A.half + A.sw);
      clear = Math.max(clear, Math.hypot(d, A.half + A.sw));
    }
    for (const c of n.corners) clear = Math.max(clear, Math.hypot(c.qx - n.x, c.qz - n.z), Math.hypot(c.px - n.x, c.pz - n.z));
    n.radius = radius;
    n.clearR = clear;
    if (m < 2) continue;
    const poly = [];
    const push = (x, z) => {
      const k = poly.length;
      if (k >= 2 && Math.abs(poly[k - 2] - x) < 0.02 && Math.abs(poly[k - 1] - z) < 0.02) return;
      poly.push(x, z);
    };
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      const c = n.corners[i];
      push(A.sx - A.rx * A.half, A.sz - A.rz * A.half);
      push(A.sx + A.rx * A.half, A.sz + A.rz * A.half);
      if (c.arc) for (let k = 0; k < c.arc.length; k += 2) push(c.arc[k], c.arc[k + 1]);
      else push(c.px, c.pz);
    }
    if (poly.length >= 4 && Math.abs(poly[0] - poly[poly.length - 2]) < 0.02 && Math.abs(poly[1] - poly[poly.length - 1]) < 0.02) poly.length -= 2;
    if (poly.length >= 6 && Math.abs(polyArea(poly)) > 0.5) n.poly = poly;
    for (let i = 0; i < m; i++) {
      const c = n.corners[i];
      const A = arms[c.i];
      const B = arms[c.j];
      // kerb line: A's edge end → (fillet arc | apex) → B's edge end
      const kerb = [A.sx + A.rx * A.half, A.sz + A.rz * A.half];
      if (c.arc) for (let k = 0; k < c.arc.length; k += 2) kerb.push(c.arc[k], c.arc[k + 1]);
      else kerb.push(c.px, c.pz);
      kerb.push(B.sx - B.rx * B.half, B.sz - B.rz * B.half);
      for (let k = kerb.length - 2; k >= 2; k -= 2) if (Math.abs(kerb[k] - kerb[k - 2]) < 0.02 && Math.abs(kerb[k + 1] - kerb[k - 1]) < 0.02) kerb.splice(k, 2);
      c.kerb = kerb;
      // sidewalk anchor: halfway between the kerb apex and the outer corner
      const ki = c.arc ? kerb.length >> 2 << 1 : 2;
      c.cx = (kerb[ki] + c.qx) * 0.5;
      c.cz = (kerb[ki + 1] + c.qz) * 0.5;
      if (A.sw <= 0 && B.sw <= 0) continue;
      const cp = kerb.slice();
      cp.push(B.sx - B.rx * (B.half + B.sw), B.sz - B.rz * (B.half + B.sw), c.qx, c.qz, A.sx + A.rx * (A.half + A.sw), A.sz + A.rz * (A.half + A.sw));
      if (Math.abs(polyArea(cp)) > 0.2) c.poly = cp;
    }
    if (m >= 3) {
      for (let i = 0; i < m; i++) {
        const A = arms[i];
        if (A.segment.gradeSep && !A.segment.ramp) continue;
        const c1 = n.corners[i];
        const c0 = n.corners[(i + m - 1) % m];
        if (!c1.poly || !c0.poly) continue;
        const room = A.cut - Math.max(A.pmax, A.fil || 0) - 0.5;
        if (room < 1.6) continue;
        const width = Math.min(crosswalkWidth(A.segment), room);
        const back = 0.25 + width * 0.5;
        const cx = A.sx - A.tx * back;
        const cz = A.sz - A.tz * back;
        n.crosswalks.push({
          segment: A.segment, arm: i, node: n,
          x0: cx - A.rx * A.half, z0: cz - A.rz * A.half,
          x1: cx + A.rx * A.half, z1: cz + A.rz * A.half,
          cx, cz, dx: A.tx, dz: A.tz, width, length: A.half * 2, y: n.y, edge: null,
        });
      }
    }
    void rng;
  }
}

function* assignControl(net, rng) {
  const intersections = [];
  for (const n of net.nodes) {
    if (due()) yield;
    const arms = n.arms;
    const m = arms.length;
    n.signalOffset = Math.floor(rng.range(0, 38));
    if (m < 3) {
      n.control = 'none';
      for (const A of arms) {
        A.priority = true;
        A.rule = 'none';
      }
      continue;
    }
    intersections.push(n);
    // main axis: the highest ranked pair of nearly opposite arms
    let best = -Infinity;
    let pi = -1;
    let pj = -1;
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        const A = arms[i];
        const B = arms[j];
        const opp = -(A.dx * B.dx + A.dz * B.dz);
        if (opp < 0.5) continue;
        const sc = (RANK[A.segment.type] || 0) + (RANK[B.segment.type] || 0) + opp + (A.half + B.half) * 0.02;
        if (sc > best) {
          best = sc;
          pi = i;
          pj = j;
        }
      }
    }
    if (pi < 0) {
      // no straight pair: the widest arm leads
      let w = 0;
      for (let i = 1; i < m; i++) if ((RANK[arms[i].segment.type] || 0) > (RANK[arms[w].segment.type] || 0)) w = i;
      pi = w;
      pj = -1;
    }
    const ref = arms[pi];
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      A.group = Math.abs(A.dx * ref.dx + A.dz * ref.dz) > 0.7 ? 0 : 1;
      A.priority = i === pi || i === pj;
    }
    const ranks = arms.map((A) => RANK[A.segment.type] || 0);
    const types = arms.map((A) => A.segment.type);
    const gs = arms.some((A) => A.segment.gradeSep);
    const urban = arms.every((A) => A.segment.sidewalk);
    const arterials = types.filter((t) => t === 'arterial').length;
    const rampEnd = arms.some((A) => A.segment.ramp) && arms.some((A) => !A.segment.gradeSep);
    let control;
    if (gs && !rampEnd) control = arms.every((A) => A.segment.gradeSep) ? 'priority' : 'priority';
    else if (rampEnd && arterials >= 1) control = 'signal';
    else if (arterials >= 2) control = 'signal';
    else if (arterials === 1 && urban && rng.chance(0.75)) control = 'signal';
    else if (urban && m === 4 && (n.segments[0].district === 'central' || n.segments[0].district === 'neon') && rng.chance(0.4)) control = 'signal';
    else {
      const top = Math.max(...ranks);
      const lead = ranks[pi];
      control = lead >= top && (pj < 0 || ranks[pj] >= top) ? 'priority' : 'stop';
      if (ranks.every((r) => r === ranks[0])) control = 'stop';
    }
    n.control = control;
    n.signal = control === 'signal';
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      if (control === 'signal') A.rule = 'signal';
      else if (A.priority) A.rule = 'priority';
      else A.rule = (RANK[A.segment.type] || 0) <= 3 || control === 'stop' ? 'stop' : 'yield';
    }
    if (control === 'signal') for (const A of arms) A.priority = false;
  }
  net.intersections = intersections;
}

// ------------------------------------------------------------------------------------------------
// spatial indices + queries
// ------------------------------------------------------------------------------------------------

function flatHalf(seg) {
  return seg.half + seg.sidewalkWidth + (seg.sidewalk ? FLAT_MARGIN : 1.2);
}

function* buildIndices(net) {
  // ---- the geometry is final: move it into typed arrays (seg.points / cum / strip become views)
  const segs = net.segments;
  yield;
  const st = new SegStore(segs);
  net.store = st;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    seg._store = st;
    seg._pts = null;
    seg._cum = null;
    seg._strip = null;
  }
  yield;
  // ---- corridor grid (32 m cells): strip pieces (item = index of the piece's first strip
  // point) and junction areas (item = −1 − node index), strips first
  net.corridor = yield* buildCsrGridSliced(32, (emit) => {
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const reach = seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0) + 0.5;
      for (let q = st.sOff[i], e = st.sOff[i + 1] - 1; q < e; q++) {
        const ax = st.SX[q];
        const az = st.SZ[q];
        const bx = st.SX[q + 1];
        const bz = st.SZ[q + 1];
        emit(Math.min(ax, bx) - reach, Math.min(az, bz) - reach, Math.max(ax, bx) + reach, Math.max(az, bz) + reach, q);
      }
    }
    for (let ni = 0; ni < net.nodes.length; ni++) {
      const n = net.nodes[ni];
      let minX = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxZ = -Infinity;
      const grow = (poly) => {
        polyBounds(poly, _b);
        if (_b.minX < minX) minX = _b.minX;
        if (_b.minZ < minZ) minZ = _b.minZ;
        if (_b.maxX > maxX) maxX = _b.maxX;
        if (_b.maxZ > maxZ) maxZ = _b.maxZ;
      };
      if (n.poly) grow(n.poly);
      for (let k = 0; k < n.corners.length; k++) if (n.corners[k].poly) grow(n.corners[k].poly);
      if (minX <= maxX) emit(minX, minZ, maxX, maxZ, -1 - ni);
    }
  });
  // ---- centre-line grid (64 m cells): item = index of the piece's first centre-line point
  net.edges = yield* buildCsrGridSliced(64, (emit) => {
    for (let i = 0; i < segs.length; i++) {
      for (let q = st.pOff[i], e = st.pOff[i + 1] - 1; q < e; q++) {
        const ax = st.PX[q];
        const az = st.PZ[q];
        const bx = st.PX[q + 1];
        const bz = st.PZ[q + 1];
        emit(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), q);
      }
    }
  });
  net.flat = yield* buildFlatIndex(net);
  yield* trimCorners(net);
  yield;
  compactArrays(net);
}

/**
 * The junction arrays were grown by push() and carry up to twice their length as spare
 * capacity: replace each by an exact-size copy (same values; arrays referenced from two places
 * stay shared).
 */
function compactArrays(net) {
  const done = new Map();
  const fit = (a) => {
    if (!Array.isArray(a)) return a;
    let c = done.get(a);
    if (!c) {
      c = a.slice();
      done.set(a, c);
      done.set(c, c);
    }
    return c;
  };
  for (const n of net.nodes) {
    n.segments = fit(n.segments);
    n.arms = fit(n.arms);
    n.corners = fit(n.corners);
    if (n.poly) n.poly = fit(n.poly);
    if (n.crosswalks) n.crosswalks = fit(n.crosswalks);
    for (const c of n.corners) {
      if (c.poly) c.poly = fit(c.poly);
      if (c.kerb) c.kerb = fit(c.kerb);
      if (c.arc) c.arc = fit(c.arc);
    }
  }
}

// ---- terrain flattening index ---------------------------------------------------------------
//
// roadFlatten is the hottest function of the world (every lattice vertex of every height tile
// goes through it), so the centre lines of the flattening roads live in flat typed arrays:
//
//   px / pz / py   every point of every `flatten` segment, in segment order
//   segOf          index into sHalf / sFh (half roadway width, flatHalf) per point
//   piece p        the centre line piece p → p + 1 (valid when both points belong to one segment)
//   cStart / cItems  per chunk (64 × 64): the pieces whose influence box touches the chunk, ascending
//
// "Piece order" (segment order, then along the segment) is the tie-break order of the search:
// the first piece with the smallest distance wins, exactly as the former per-cell object buckets
// did. A piece can only change the result within flatHalf + FLAT_BLEND of its centre line, so any
// candidate set that contains those pieces — visited in ascending order — gives the same answer.

const FLAT_CELL = 16;
const FLAT_CELLS = 16; // per chunk side (CHUNK / FLAT_CELL)
const FLAT_EPS = 0.01;

function* buildFlatIndex(net) {
  const CHUNK = CONFIG.CHUNK;
  const HALF = CONFIG.WORLD_HALF;
  const NC = Math.round(CONFIG.WORLD_SIZE / CHUNK);
  const st = net.store;
  let np = 0;
  let ns = 0;
  for (const seg of net.segments) {
    if (!seg.flatten) continue;
    np += st.pOff[seg.id + 1] - st.pOff[seg.id];
    ns++;
  }
  const px = new Float64Array(np + 1);
  const pz = new Float64Array(np + 1);
  const py = new Float64Array(np + 1);
  const segOf = ns < 65535 ? new Uint16Array(np + 1) : new Uint32Array(np + 1);
  const sHalf = new Float64Array(ns + 1);
  const sFh = new Float64Array(ns + 1);
  let o = 0;
  let si = 0;
  for (const seg of net.segments) {
    if (!seg.flatten) continue;
    sHalf[si] = seg.half;
    sFh[si] = flatHalf(seg);
    for (let q = st.pOff[seg.id], e = st.pOff[seg.id + 1]; q < e; q++) {
      px[o] = st.PX[q];
      pz[o] = st.PZ[q];
      py[o] = st.PY[q];
      segOf[o] = si;
      o++;
    }
    si++;
  }
  segOf[np] = ns; // sentinel: the last point starts no piece
  yield;
  // chunk lists (two passes: count, fill)
  const cStart = new Uint32Array(NC * NC + 1);
  const range = (p, out) => {
    const R = sFh[segOf[p]] + FLAT_BLEND + FLAT_EPS;
    const minX = Math.min(px[p], px[p + 1]) - R + HALF;
    const maxX = Math.max(px[p], px[p + 1]) + R + HALF;
    const minZ = Math.min(pz[p], pz[p + 1]) - R + HALF;
    const maxZ = Math.max(pz[p], pz[p + 1]) + R + HALF;
    // a chunk's lattice includes its far edge (x0 + CHUNK): closed boxes on both sides
    out[0] = Math.max(0, Math.ceil(minX / CHUNK) - 1);
    out[1] = Math.min(NC - 1, Math.floor(maxX / CHUNK));
    out[2] = Math.max(0, Math.ceil(minZ / CHUNK) - 1);
    out[3] = Math.min(NC - 1, Math.floor(maxZ / CHUNK));
  };
  const r = [0, 0, 0, 0];
  for (let p = 0; p < np; p++) {
    if (segOf[p] !== segOf[p + 1]) continue;
    range(p, r);
    for (let cx = r[0]; cx <= r[1]; cx++) for (let cz = r[2]; cz <= r[3]; cz++) cStart[cx * NC + cz + 1]++;
  }
  for (let i = 0; i < NC * NC; i++) cStart[i + 1] += cStart[i];
  yield;
  const cItems = new Uint32Array(cStart[NC * NC]);
  const fill = new Uint32Array(NC * NC);
  for (let p = 0; p < np; p++) {
    if (segOf[p] !== segOf[p + 1]) continue;
    range(p, r);
    for (let cx = r[0]; cx <= r[1]; cx++) {
      for (let cz = r[2]; cz <= r[3]; cz++) {
        const c = cx * NC + cz;
        cItems[cStart[c] + fill[c]++] = p;
      }
    }
  }
  // point queries: per chunk a FLAT_CELLS² grid of cells, each a list of piece RUNS (consecutive
  // pieces of one centre line, packed as first << 8 | count) in ascending order
  const M = FLAT_CELLS;
  const MM = M * M;
  const inv = 1 / FLAT_CELL;
  const chunkSlot = new Int16Array(NC * NC).fill(-1);
  let used = 0;
  for (let c = 0; c < NC * NC; c++) if (cStart[c + 1] > cStart[c]) chunkSlot[c] = used++;
  const counts = new Uint32Array(used * (MM + 1));
  const base = new Uint32Array(used + 1);
  const last = new Int32Array(MM);
  const len = new Uint16Array(MM);
  let runs = null;
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1) runs = new Uint32Array(base[used]);
    for (let c = 0; c < NC * NC; c++) {
      const slot = chunkSlot[c];
      if (slot < 0) continue;
      if (due()) yield;
      const cx = (c / NC) | 0;
      const x0 = cx * CHUNK - HALF;
      const z0 = (c - cx * NC) * CHUNK - HALF;
      const so = slot * (MM + 1);
      last.fill(-2);
      len.fill(0);
      for (let i = cStart[c]; i < cStart[c + 1]; i++) {
        const p = cItems[i];
        const R = sFh[segOf[p]] + FLAT_BLEND + FLAT_EPS;
        let i0 = Math.floor((Math.min(px[p], px[p + 1]) - R - x0) * inv);
        let i1 = Math.floor((Math.max(px[p], px[p + 1]) + R - x0) * inv);
        let j0 = Math.floor((Math.min(pz[p], pz[p + 1]) - R - z0) * inv);
        let j1 = Math.floor((Math.max(pz[p], pz[p + 1]) + R - z0) * inv);
        if (i0 < 0) i0 = 0;
        if (j0 < 0) j0 = 0;
        if (i1 > M - 1) i1 = M - 1;
        if (j1 > M - 1) j1 = M - 1;
        for (let ix = i0; ix <= i1; ix++) {
          for (let iz = j0; iz <= j1; iz++) {
            const k = ix * M + iz;
            if (last[k] === p - 1 && len[k] > 0 && (pass === 0 ? len[k] < 255 : (runs[base[slot] + counts[so + k] + len[k] - 1] & 255) < 255)) {
              if (pass === 0) len[k]++;
              else runs[base[slot] + counts[so + k] + len[k] - 1]++;
            } else if (pass === 0) {
              counts[so + k + 1]++;
              len[k] = 1;
            } else {
              runs[base[slot] + counts[so + k] + len[k]] = (p << 8) | 1;
              len[k]++;
            }
            last[k] = p;
          }
        }
      }
      if (pass === 0) {
        // counts → cell starts (relative to the chunk's base)
        for (let k = 0; k < MM; k++) counts[so + k + 1] += counts[so + k];
        base[slot + 1] = base[slot] + counts[so + MM];
      }
    }
  }
  let maxRel = 0;
  for (let i = 0; i < counts.length; i++) if (counts[i] > maxRel) maxRel = counts[i];
  const cellStart = maxRel < 65536 ? Uint16Array.from(counts) : counts;
  return { px, pz, py, segOf, sHalf, sFh, cStart, cItems, NC, CHUNK, HALF, chunkSlot, base, cellStart, runs };
}

/**
 * liftOverlaps(net) — short grade-separated pieces (expressway approaches) whose carriageway
 * covers another road ≥ 4 m below without a registered crossing become viaduct decks, so the
 * ground keeps the lower road and both stay drivable.
 */
function* liftOverlaps(net) {
  const box = (s) => {
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const p of s.points) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.z < z0) z0 = p.z;
      if (p.z > z1) z1 = p.z;
    }
    return { x0, z0, x1, z1 };
  };
  const others = net.segments.filter((o) => !o.bridge && !o.gradeSep).map((o) => ({ o, b: box(o) }));
  for (const s of net.segments) {
    if (s.bridge || !s.gradeSep || s.length > 400) continue;
    if (due()) yield;
    const b = box(s);
    const r = s.half + 1;
    let lift = false;
    for (const { o, b: ob } of others) {
      if (ob.x0 > b.x1 + r || ob.x1 < b.x0 - r || ob.z0 > b.z1 + r || ob.z1 < b.z0 - r) continue;
      if (o.a === s.a || o.a === s.b || o.b === s.a || o.b === s.b) continue;
      for (const p of o.points) {
        for (let k = 0; k + 1 < s.points.length && !lift; k++) {
          const a = s.points[k];
          const c = s.points[k + 1];
          closestOnSeg(p.x, p.z, a.x, a.z, c.x, c.z, _c);
          if (_c.d2 > r * r) continue;
          if (a.y + (c.y - a.y) * _c.t - p.y > 4) lift = true;
        }
        if (lift) break;
      }
      if (lift) break;
    }
    if (lift) {
      s.bridge = true;
      s.flatten = false;
      s.bridgeKind = 'viaduct';
    }
  }
}

const _tc = { kind: 0, segment: null, node: null, lateral: 0, y: 0, bridge: false };

/** true when some carriageway (strip or junction polygon) covers (x, z) near height y */
function onCarriageway(net, x, z, y) {
  corridorAt(net, x, z, _tc, y + 0.5);
  return _tc.kind === 1 && Math.abs(_tc.y - y) < 2.5;
}

/** corner paving polygon clear of every carriageway (outer points, outer edge midpoints, centroid) */
function cornerClear(net, n, cp, nOuter) {
  const np = cp.length >> 1;
  let cx = 0;
  let cz = 0;
  for (let k = 0; k < np; k++) {
    cx += cp[k * 2];
    cz += cp[k * 2 + 1];
  }
  cx /= np;
  cz /= np;
  if (onCarriageway(net, cx, cz, n.y)) return false;
  for (let k = np - nOuter - 1; k < np; k++) {
    const i = (k + np) % np;
    const j = (k + 1) % np;
    for (const t of [0, 0.5]) {
      let x = cp[i * 2] + (cp[j * 2] - cp[i * 2]) * t;
      let z = cp[i * 2 + 1] + (cp[j * 2 + 1] - cp[i * 2 + 1]) * t;
      // a little inside: the outer ends touch the strips' own sidewalk bands
      const l = Math.hypot(cx - x, cz - z) || 1;
      x += ((cx - x) / l) * 0.3;
      z += ((cz - z) / l) * 0.3;
      if (onCarriageway(net, x, z, n.y)) return false;
    }
  }
  return true;
}

/**
 * trimCorners(net) — in tight junction clusters (acute corners, short links) the corner paving
 * polygon can reach over a neighbouring carriageway: it is narrowed (sidewalk width × 0.7 / 0.45
 * / 0.25) until clear, or dropped. Runs once the corridor hash exists (the hash buckets cover
 * the original, larger polygon).
 */
function* trimCorners(net) {
  for (const n of net.nodes) {
    if (due()) yield;
    for (const c of n.corners) {
      if (!c.poly || !c.kerb) continue;
      if (cornerClear(net, n, c.poly, 3)) continue;
      const A = n.arms[c.i];
      const B = n.arms[c.j];
      let best = null;
      for (const f of [0.7, 0.45, 0.25]) {
        const aw = A.half + A.sw * f;
        const bw = B.half + B.sw * f;
        const aox = A.sx + A.rx * aw;
        const aoz = A.sz + A.rz * aw;
        const box = B.sx - B.rx * bw;
        const boz = B.sz - B.rz * bw;
        const cand = c.kerb.slice();
        cand.push(box, boz);
        // outer apex: the two outer lines (along the arms) meet; dropped when far or parallel
        const den = B.tx * A.tz - B.tz * A.tx;
        let nOuter = 2;
        if (Math.abs(den) > 0.05) {
          const u = ((aox - box) * A.tz - (aoz - boz) * A.tx) / den;
          const qx = box + B.tx * u;
          const qz = boz + B.tz * u;
          if (Math.hypot(qx - n.x, qz - n.z) < Math.max(A.cut, B.cut) + 2) {
            cand.push(qx, qz);
            nOuter = 3;
          }
        }
        cand.push(aox, aoz);
        if (Math.abs(polyArea(cand)) > 0.2 && cornerClear(net, n, cand, nOuter)) {
          best = cand;
          break;
        }
      }
      c.trimmed = true;
      c.poly = best;
      if (best) {
        const L = best.length;
        c.qx = (best[L - 2] + best[L - 4]) * 0.5;
        c.qz = (best[L - 1] + best[L - 3]) * 0.5;
        const ki = c.arc ? (c.kerb.length >> 2) << 1 : 2;
        c.cx = (c.kerb[ki] + c.qx) * 0.5;
        c.cz = (c.kerb[ki + 1] + c.qz) * 0.5;
      }
    }
  }
}

/**
 * corridorAt(net, x, z, out, refY?) → out {kind, segment, node, lateral, y, bridge}.
 * kind 0 = not on a road, 1 = roadway, 2 = sidewalk. `lateral` is the signed offset from the
 * centre line (positive = right of the segment direction a → b); `y` is the road surface height
 * (sidewalk tops are CURB_H above it). Where roads overlap in plan (overpasses), the ground
 * level road wins unless `refY` is given: then the surface nearest to refY wins (surfaces more
 * than 1.5 m above refY only when nothing else is there).
 */
export function corridorAt(net, x, z, out, refY) {
  out.kind = 0;
  out.segment = null;
  out.node = null;
  out.lateral = 0;
  out.y = 0;
  out.bridge = false;
  const grid = net.corridor;
  const cell = csrCell(grid, x, z);
  if (cell < 0) return out;
  const st = net.store;
  const items = grid.items;
  const useRef = refY !== undefined && refY === refY;
  let bestScore = -Infinity;
  for (let i = grid.start[cell], end = grid.start[cell + 1]; i < end; i++) {
    const item = items[i];
    let kind = 0;
    let y = 0;
    let seg = null;
    let node = null;
    let lat = 0;
    let bridge = false;
    let over = 0;
    if (item < 0) {
      const n = net.nodes[-1 - item];
      if (n.poly && pointInPoly(x, z, n.poly)) {
        kind = 1;
      } else {
        for (let k = 0; k < n.corners.length; k++) {
          const c = n.corners[k];
          if (c.poly && pointInPoly(x, z, c.poly)) {
            kind = 2;
            break;
          }
        }
      }
      if (!kind) continue;
      node = n;
      seg = n.mainSegment;
      y = n.y;
    } else {
      const sid = st.sSeg[item];
      const sg = net.segments[sid];
      const k = item - st.sOff[sid];
      const lastK = st.sOff[sid + 1] - st.sOff[sid] - 2;
      const ax = st.SX[item];
      const az = st.SZ[item];
      const ex = st.SX[item + 1] - ax;
      const ez = st.SZ[item + 1] - az;
      const len2 = ex * ex + ez * ez;
      if (len2 < 1e-9) continue;
      let t = ((x - ax) * ex + (z - az) * ez) / len2;
      const tu = t;
      // the strip ends meet the junction polygons: a 0.5 m tolerance closes seams; inside the
      // strip the pieces overlap at the joints (outside of bends) by up to 3 m, where the height
      // is extrapolated along the piece
      if (t < 0) {
        if (t * t * len2 > (k === 0 ? 0.25 : 9)) continue;
        t = 0;
      } else if (t > 1) {
        if ((t - 1) * (t - 1) * len2 > (k === lastK ? 0.25 : 9)) continue;
        t = 1;
      }
      const qx = ax + ex * t;
      const qz = az + ez * t;
      const d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz);
      const reach = sg.half + (sg.sidewalk ? sg.sidewalkWidth : 0);
      if (d2 > reach * reach) continue;
      const d = Math.sqrt(d2);
      const side = ex * (z - az) - ez * (x - ax) >= 0 ? 1 : -1;
      kind = d <= sg.half ? 1 : 2;
      seg = sg;
      lat = d * side;
      y = st.SY[item] + (st.SY[item + 1] - st.SY[item]) * (len2 > 4 ? tu : t);
      // (interior joints only; the 0.5 m end tolerance towards a junction is not penalised)
      if ((tu < 0 && k > 0) || (tu > 1 && k < lastK)) over = (tu - t) * (tu - t) * len2;
      bridge = sg.bridge;
    }
    const top = kind === 2 ? y + CURB_H : y;
    let score;
    // with refY: the surface nearest to refY among those not more than 1.5 m above it (a deck
    // overhead never wins; the roadway beats its own sidewalk / neighbouring pieces at equal height)
    // (a carriageway beats any sidewalk within 0.5 m of it: no paving is drawn over a roadway)
    if (useRef) score = (top <= refY + 1.5 ? 1000 : 0) - Math.abs(top - refY) + (kind === 1 ? 0.5 : 0);
    else score = (bridge ? 0 : 1000) + (kind === 1 ? 10 : 0);
    // neighbouring pieces of one strip overlap at the joints: the nearest projection wins (a
    // strip reaching into a junction polygon keeps the point)
    score -= node ? 0.002 : Math.abs(lat) * 1e-4;
    // a piece reached past its end (joint overlap) loses to a true projection at a similar height
    if (over > 0) score -= Math.sqrt(over) * 0.05;
    if (score > bestScore) {
      bestScore = score;
      out.kind = kind;
      out.segment = seg;
      out.node = node;
      out.lateral = lat;
      out.y = y;
      out.bridge = bridge;
    }
  }
  return out;
}

/**
 * roadFlatten(net, x, z, h, out) → out {y, w}: terrain height with the road corridors of all
 * non-bridge roads levelled into the natural height h (exactly the road profile across the
 * roadway, sidewalks and a small margin; blended back over 6–20 m depending on the cut / fill);
 * w = 1 inside the levelled corridor, 0 outside any influence; out.road = the road profile height.
 */
export function roadFlatten(net, x, z, h, out) {
  out.y = h;
  out.w = 0;
  out.road = h;
  const F = net.flat;
  let cx = Math.floor((x + F.HALF) / F.CHUNK);
  let cz = Math.floor((z + F.HALF) / F.CHUNK);
  if (!(cx >= 0)) cx = 0;
  else if (cx >= F.NC) cx = F.NC - 1;
  if (!(cz >= 0)) cz = 0;
  else if (cz >= F.NC) cz = F.NC - 1;
  const slot = F.chunkSlot[cx * F.NC + cz];
  if (slot < 0) return out;
  let ix = Math.floor((x - (cx * F.CHUNK - F.HALF)) * (1 / FLAT_CELL));
  let iz = Math.floor((z - (cz * F.CHUNK - F.HALF)) * (1 / FLAT_CELL));
  if (ix < 0) ix = 0;
  else if (ix > FLAT_CELLS - 1) ix = FLAT_CELLS - 1;
  if (iz < 0) iz = 0;
  else if (iz > FLAT_CELLS - 1) iz = FLAT_CELLS - 1;
  const k = slot * (FLAT_CELLS * FLAT_CELLS + 1) + ix * FLAT_CELLS + iz;
  const b0 = F.base[slot];
  const i1 = b0 + F.cellStart[k + 1];
  let i = b0 + F.cellStart[k];
  if (i === i1) return out;
  const runs = F.runs;
  const px = F.px;
  const pz = F.pz;
  const py = F.py;
  const segOf = F.segOf;
  let best = Infinity;
  let y = 0;
  for (; i < i1; i++) {
    const run = runs[i];
    let p = run >>> 8;
    const pe = p + (run & 255);
    const sg = segOf[p];
    const half = F.sHalf[sg];
    const fh = F.sFh[sg];
    for (; p < pe; p++) {
      // closestOnSeg, inlined (same operations in the same order)
      const ax = px[p];
      const az = pz[p];
      const ex = px[p + 1] - ax;
      const ez = pz[p + 1] - az;
      const len2 = ex * ex + ez * ez;
      let t = len2 > 1e-12 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const qx = ax + ex * t;
      const qz = az + ez * t;
      const dc = Math.sqrt((x - qx) * (x - qx) + (z - qz) * (z - qz));
      // on a carriageway the nearest centre line wins (as in corridorAt): a ramp running beside
      // the main line in its taper keeps its own profile instead of the wider road's flat margin
      const d = dc <= half ? dc - 1000 : dc - fh;
      if (d < best) {
        best = d;
        y = py[p] + (py[p + 1] - py[p]) * t;
      }
    }
  }
  return flatTail(best, y, h, out);
}

/** the blend of roadFlatten from the winning piece: (smallest distance, its profile height) → out */
export function flatTail(best, y, h, out) {
  out.y = h;
  out.w = 0;
  out.road = h;
  if (best === Infinity) return out;
  out.road = y;
  if (best <= 0) {
    out.y = y;
    out.w = 1;
    return out;
  }
  let bw = BLEND_MIN + Math.abs(y - h) * 1.5;
  if (bw > FLAT_BLEND) bw = FLAT_BLEND;
  if (best >= bw) return out;
  const w = 1 - smooth01(best / bw);
  out.y = h + (y - h) * w;
  out.w = w;
  return out;
}

/**
 * roadFlattenTile(net, cx, cz, n, step, bestD, bestY) → number of candidate pieces. The search of
 * roadFlatten for every vertex of a chunk lattice at once (n × n vertices, `step` m apart,
 * row-major by z): bestD[v] = smallest distance (Infinity = no road near), bestY[v] = its
 * profile height; feed both to flatTail. Bit-identical to roadFlatten per vertex.
 */
export function roadFlattenTile(net, cx, cz, n, step, bestD, bestY) {
  const F = net.flat;
  const c = cx * F.NC + cz;
  const a = F.cStart[c];
  const b = F.cStart[c + 1];
  if (a === b) return 0;
  bestD.fill(Infinity);
  const x0 = cx * F.CHUNK - F.HALF;
  const z0 = cz * F.CHUNK - F.HALF;
  const px = F.px;
  const pz = F.pz;
  const py = F.py;
  const segOf = F.segOf;
  const cItems = F.cItems;
  const inv = 1 / step;
  for (let i = a; i < b; i++) {
    const p = cItems[i];
    const sg = segOf[p];
    const half = F.sHalf[sg];
    const fh = F.sFh[sg];
    const R = fh + FLAT_BLEND + FLAT_EPS;
    const ax = px[p];
    const az = pz[p];
    const bx = px[p + 1];
    const bz = pz[p + 1];
    let i0 = Math.ceil(((ax < bx ? ax : bx) - R - x0) * inv);
    let i1 = Math.floor(((ax > bx ? ax : bx) + R - x0) * inv);
    let j0 = Math.ceil(((az < bz ? az : bz) - R - z0) * inv);
    let j1 = Math.floor(((az > bz ? az : bz) + R - z0) * inv);
    if (i0 < 0) i0 = 0;
    if (j0 < 0) j0 = 0;
    if (i1 > n - 1) i1 = n - 1;
    if (j1 > n - 1) j1 = n - 1;
    if (i0 > i1 || j0 > j1) continue;
    const ex = bx - ax;
    const ez = bz - az;
    const len2 = ex * ex + ez * ez;
    const ok = len2 > 1e-12;
    const ay = py[p];
    const ey = py[p + 1] - ay;
    for (let jz = j0; jz <= j1; jz++) {
      const z = z0 + jz * step;
      const row = jz * n;
      for (let jx = i0; jx <= i1; jx++) {
        const x = x0 + jx * step;
        let t = ok ? ((x - ax) * ex + (z - az) * ez) / len2 : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const qx = ax + ex * t;
        const qz = az + ez * t;
        const dc = Math.sqrt((x - qx) * (x - qx) + (z - qz) * (z - qz));
        const d = dc <= half ? dc - 1000 : dc - fh;
        if (d < bestD[row + jx]) {
          bestD[row + jx] = d;
          bestY[row + jx] = ay + ey * t;
        }
      }
    }
  }
  return b - a;
}

const _rf = { y: 0, w: 0 };
/** flattenHeight(net, x, z, h) → road-flattened terrain height (see roadFlatten) */
export function flattenHeight(net, x, z, h) {
  return roadFlatten(net, x, z, h, _rf).y;
}

/**
 * rectClearance(net, cx, cz, hw, hd, yaw?) → smallest distance (m) between a rectangle (half
 * sizes hw / hd, rotated by yaw) and the outer edge of any road corridor (roadway + sidewalk)
 * or intersection; negative when they overlap. Searches roads within ~64 m.
 */
export function rectClearance(net, cx, cz, hw, hd, yaw) {
  let best = 64;
  const c = Math.cos(yaw || 0);
  const s = Math.sin(yaw || 0);
  const R = Math.hypot(hw, hd) + 40;
  // world → rect frame (inverse of lotWorld: x = cx + lx·c + lz·s, z = cz − lx·s + lz·c)
  const lx = (x, z) => (x - cx) * c - (z - cz) * s;
  const lz = (x, z) => (x - cx) * s + (z - cz) * c;
  const st = net.store;
  const g = net.edges;
  const stamp = st.nextStamp();
  const x0 = Math.max(g.cx0, Math.floor((cx - R) * g.inv));
  const x1 = Math.min(g.cx1, Math.floor((cx + R) * g.inv));
  const z0 = Math.max(g.cz0, Math.floor((cz - R) * g.inv));
  const z1 = Math.min(g.cz1, Math.floor((cz + R) * g.inv));
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      const cell = (ix - g.cx0) * g.nz + (iz - g.cz0);
      for (let i = g.start[cell], e = g.start[cell + 1]; i < e; i++) {
        const q = g.items[i];
        if (st.pStamp[q] === stamp) continue;
        st.pStamp[q] = stamp;
        const seg = net.segments[st.pSeg[q]];
        const ax = st.PX[q];
        const az = st.PZ[q];
        const bx = st.PX[q + 1];
        const bz = st.PZ[q + 1];
        const d = rectSegDistance(0, 0, hw, hd, lx(ax, az), lz(ax, az), lx(bx, bz), lz(bx, bz)) - seg.half - (seg.sidewalk ? seg.sidewalkWidth : 0);
        if (d < best) best = d;
      }
    }
  }
  const nodes = net.nodeHash;
  if (nodes) {
    nodes.forBox(cx - R, cz - R, cx + R, cz + R, (bucket) => {
      for (let i = 0; i < bucket.length; i++) {
        const n = bucket[i];
        if (n.arms.length < 2) continue;
        const px = Math.abs(lx(n.x, n.z)) - hw;
        const pz = Math.abs(lz(n.x, n.z)) - hd;
        const d = Math.hypot(px > 0 ? px : 0, pz > 0 ? pz : 0) - n.clearR;
        if (d < best) best = d;
      }
    });
  }
  return best;
}

// ------------------------------------------------------------------------------------------------
// build
// ------------------------------------------------------------------------------------------------

// ------------------------------------------------------------------------------------------------
// world bake: record / restore stage 1 (see bake.js)
// ------------------------------------------------------------------------------------------------

/** node fields that hold objects (rebuilt on restore or computed by the final geometry) */
const BAKE_NODE_SKIP = ['id', 'segments', 'arms', 'corners', 'crosswalks', 'poly', 'mainSegment'];
/** segment fields that hold objects, are recomputed from the points on restore (stations: length) or by the final geometry (cuts) */
const BAKE_SEG_SKIP = ['_pts', '_cum', '_strip', '_store', 'a', 'b', 'attrs', 'lanesFwd', 'lanesBack', 'length', 'cutA', 'cutB'];
/** computed again by the final geometry (computeNodeArms) before anything reads them */
const BAKE_RECOMPUTED = new Set(['arms', 'corners', 'mainSegment', 'cutA', 'cutB']);

/** captureProfiles(net) → Uint8Array: the network after stage 1 (verified by restoring it) */
function captureProfiles(net) {
  const w = new BakeWriter();
  const nodes = net.nodes;
  const live = net.segments.length;
  for (let i = 0; i < nodes.length; i++) if (nodes[i].id !== i) throw new Error('bake: node ids');
  // the segments + the split-up originals the crossing list still refers to ("ghosts")
  const segs = net.segments.slice();
  const index = new Map();
  for (let i = 0; i < live; i++) {
    if (segs[i].id !== i) throw new Error('bake: segment ids');
    index.set(segs[i], i);
  }
  for (const c of net.crossings) {
    if (Object.keys(c).join() !== 'x,z,upper,yLow') throw new Error('bake: crossing fields');
    if (!index.has(c.upper)) {
      index.set(c.upper, segs.length);
      segs.push(c.upper);
    }
  }
  const ns = segs.length;
  // attribute sets (shared between the segments of a road)
  const attrs = [];
  const attrIdx = new Map();
  const sa = new Int32Array(ns);
  const sb = new Int32Array(ns);
  const sat = new Int32Array(ns);
  const off = new Uint32Array(ns + 1);
  for (let i = 0; i < ns; i++) {
    const s = segs[i];
    let k = attrIdx.get(s.attrs);
    if (k === undefined) {
      k = attrs.length;
      attrIdx.set(s.attrs, k);
      attrs.push(s.attrs);
    }
    sat[i] = k;
    sa[i] = s.a.id;
    sb[i] = s.b.id;
    off[i + 1] = off[i] + s.points.length;
    if (s.lanesFwd.length || s.lanesBack.length || s.strip) throw new Error('bake: segment ' + i + ' is past stage 1');
  }
  if (net.intersections.length || net.bridges.length) throw new Error('bake: net is past stage 1');
  if (net.interchanges !== net.meta.interchanges) throw new Error('bake: interchanges');
  assertJson(net.meta, 'meta');
  w.json.seed = net.seed;
  w.json.live = live;
  // (every set keeps its own keys in its own order; [key] alone stands for an undefined value)
  w.json.attrs = attrs.map((a) => Object.keys(a).map((k) => (a[k] === undefined ? [k] : [k, a[k]])));
  assertJson(w.json.attrs, 'attrs');
  w.json.meta = net.meta;
  w.json.crossings = net.crossings.map((c) => ({ x: c.x, z: c.z, upper: index.get(c.upper), yLow: c.yLow }));
  assertJson(w.json.crossings, 'crossings');
  packObjects(w, 'node', nodes, BAKE_NODE_SKIP);
  packObjects(w, 'seg', segs, BAKE_SEG_SKIP);
  w.bytes('seg.a', encI32(sa));
  w.bytes('seg.b', encI32(sb));
  w.bytes('seg.attrs', encI32(sat));
  // segments around every node, in their order
  const cnt = new Int32Array(nodes.length);
  const flat = [];
  for (let i = 0; i < nodes.length; i++) {
    cnt[i] = nodes[i].segments.length;
    for (const s of nodes[i].segments) flat.push(s.id);
  }
  w.json.nodeSegs = flat.length;
  w.bytes('node.nseg', encI32(cnt));
  w.bytes('node.segs', encI32(Int32Array.from(flat)));
  // centre lines: the ends are predicted by the end nodes
  const np = off[ns];
  const X = new Float64Array(np);
  const Y = new Float64Array(np);
  const Z = new Float64Array(np);
  const cn = new Int32Array(ns);
  const f = { x: new Float64Array(ns), y: new Float64Array(ns), z: new Float64Array(ns) };
  const l = { x: new Float64Array(ns), y: new Float64Array(ns), z: new Float64Array(ns) };
  for (let i = 0; i < ns; i++) {
    const s = segs[i];
    const pts = s.points;
    cn[i] = pts.length;
    for (let k = 0, q = off[i]; k < pts.length; k++, q++) {
      if (Object.keys(pts[k]).join() !== 'x,y,z') throw new Error('bake: point fields');
      X[q] = pts[k].x;
      Y[q] = pts[k].y;
      Z[q] = pts[k].z;
    }
    f.x[i] = s.a.x;
    f.y[i] = s.a.y;
    f.z[i] = s.a.z;
    l.x[i] = s.b.x;
    l.y[i] = s.b.y;
    l.z[i] = s.b.z;
  }
  w.bytes('pt.n', encI32(cn));
  w.bytes('pt.x', encLines(X, off, f.x, l.x));
  w.bytes('pt.y', encLines(Y, off, f.y, l.y));
  w.bytes('pt.z', encLines(Z, off, f.z, l.z));
  const u8 = w.finish();
  // prove that restoring gives this very network back
  const it = restoreProfiles(u8, net.seed);
  let res = it.next();
  while (!res.done) res = it.next();
  const diff = firstDifference(net, res.value, BAKE_RECOMPUTED);
  if (diff) throw new Error('bake: restored network differs at ' + diff);
  return u8;
}

/** restoreProfiles(bytes, seed) → generator returning the network after stage 1 (throws on any inconsistency) */
function* restoreProfiles(u8, seed) {
  const r = new BakeReader(u8);
  const J = r.json;
  if (J.seed !== seed) throw new Error('seed');
  const meta = J.meta;
  const net = { nodes: [], segments: [], intersections: [], bridges: [], interchanges: meta.interchanges, crossings: [], seed, meta, stats: {} };
  const attrs = J.attrs.map((pairs) => {
    const a = {};
    for (const e of pairs) a[e[0]] = e.length > 1 ? e[1] : undefined;
    return a;
  });
  yield;
  // ---- nodes (plain assignments for the fields every node has; anything else generically)
  const NC = unpackColumns(r, 'node');
  const nn = NC.n;
  const nodes = net.nodes;
  {
    const x = NC.get('x');
    const y = NC.get('y');
    const z = NC.get('z');
    const kind = NC.get('kind');
    const control = NC.get('control');
    const signal = NC.get('signal');
    const signalOffset = NC.get('signalOffset');
    const deadEnd = NC.get('deadEnd');
    const radius = NC.get('radius');
    const clearR = NC.get('clearR');
    const ramp = NC.get('ramp');
    const fixedY = NC.get('fixedY');
    const minY = NC.get('minY');
    const y0 = NC.get('y0');
    for (let i = 0; i < nn; i++) {
      const n = mkNode(net, x[i], z[i]);
      n.y = y[i];
      n.kind = kind[i];
      n.control = control[i];
      n.signal = signal[i];
      n.signalOffset = signalOffset[i];
      n.deadEnd = deadEnd[i];
      n.radius = radius[i];
      n.clearR = clearR[i];
      n.ramp = ramp[i];
      n.fixedY = fixedY[i];
      n.minY = minY[i];
      n.y0 = y0[i];
    }
    NC.rest(nodes);
  }
  yield;
  // ---- segments (+ the ghosts of the crossing list)
  const SC = unpackColumns(r, 'seg');
  const ns = SC.n;
  const live = J.live;
  const segs = new Array(ns);
  {
    const id = SC.get('id');
    const type = SC.get('type');
    const cls = SC.get('cls');
    const lanes = SC.get('lanes');
    const laneWidth = SC.get('laneWidth');
    const median = SC.get('median');
    const shoulder = SC.get('shoulder');
    const width = SC.get('width');
    const half = SC.get('half');
    const speedLimit = SC.get('speedLimit');
    const sidewalk = SC.get('sidewalk');
    const sidewalkWidth = SC.get('sidewalkWidth');
    const oneWay = SC.get('oneWay');
    const parking = SC.get('parking');
    const divided = SC.get('divided');
    const name = SC.get('name');
    const district = SC.get('district');
    const ramp = SC.get('ramp');
    const cul = SC.get('cul');
    const gradeSep = SC.get('gradeSep');
    const exclusive = SC.get('exclusive');
    const traffic = SC.get('traffic');
    const maxGrade = SC.get('maxGrade');
    const bridge = SC.get('bridge');
    const bridgeKind = SC.get('bridgeKind');
    const bridgeName = SC.get('bridgeName');
    const flatten = SC.get('flatten');
    for (let i = 0; i < ns; i++) {
      const s = new Seg();
      s.id = id[i];
      s.type = type[i];
      s.cls = cls[i];
      s.lanes = lanes[i];
      s.laneWidth = laneWidth[i];
      s.median = median[i];
      s.shoulder = shoulder[i];
      s.width = width[i];
      s.half = half[i];
      s.speedLimit = speedLimit[i];
      s.sidewalk = sidewalk[i];
      s.sidewalkWidth = sidewalkWidth[i];
      s.oneWay = oneWay[i];
      s.parking = parking[i];
      s.divided = divided[i];
      s.name = name[i];
      s.district = district[i];
      s.ramp = ramp[i];
      s.cul = cul[i];
      s.gradeSep = gradeSep[i];
      s.exclusive = exclusive[i];
      s.traffic = traffic[i];
      s.maxGrade = maxGrade[i];
      s.bridge = bridge[i];
      s.bridgeKind = bridgeKind[i];
      s.bridgeName = bridgeName[i];
      s.flatten = flatten[i];
      segs[i] = s;
    }
    SC.rest(segs);
  }
  yield;
  const sa = decI32(r.bytes('seg.a'), ns);
  const sb = decI32(r.bytes('seg.b'), ns);
  const sat = decI32(r.bytes('seg.attrs'), ns);
  const cn = decI32(r.bytes('pt.n'), ns);
  const off = new Uint32Array(ns + 1);
  const f = { x: new Float64Array(ns), y: new Float64Array(ns), z: new Float64Array(ns) };
  const l = { x: new Float64Array(ns), y: new Float64Array(ns), z: new Float64Array(ns) };
  for (let i = 0; i < ns; i++) {
    const a = nodes[sa[i]];
    const b = nodes[sb[i]];
    if (!a || !b || !attrs[sat[i]] || !(cn[i] >= 2)) throw new Error('segment ' + i);
    off[i + 1] = off[i] + cn[i];
    f.x[i] = a.x;
    f.y[i] = a.y;
    f.z[i] = a.z;
    l.x[i] = b.x;
    l.y[i] = b.y;
    l.z[i] = b.z;
  }
  yield;
  const X = decLines(r.bytes('pt.x'), off, f.x, l.x);
  yield;
  const Y = decLines(r.bytes('pt.y'), off, f.y, l.y);
  yield;
  const Z = decLines(r.bytes('pt.z'), off, f.z, l.z);
  yield;
  for (let i = 0; i < ns; i++) {
    if (due()) yield;
    const s = segs[i];
    s.a = nodes[sa[i]];
    s.b = nodes[sb[i]];
    s.attrs = attrs[sat[i]];
    const pts = new Array(cn[i]);
    for (let k = 0, q = off[i]; k < pts.length; k++, q++) pts[k] = { x: X[q], y: Y[q], z: Z[q] };
    s.points = pts;
    s.lanesFwd = [];
    s.lanesBack = [];
    stations(s);
    if (i < live) {
      if (s.id !== i) throw new Error('segment id ' + i);
      net.segments.push(s);
    }
  }
  yield;
  const cnt = decI32(r.bytes('node.nseg'), nn);
  const flat = decI32(r.bytes('node.segs'), J.nodeSegs);
  let q = 0;
  for (let i = 0; i < nn; i++) {
    const list = nodes[i].segments;
    for (let k = 0; k < cnt[i]; k++) {
      const s = net.segments[flat[q++]];
      if (!s || (s.a !== nodes[i] && s.b !== nodes[i])) throw new Error('node ' + i);
      list.push(s);
    }
  }
  if (q !== flat.length) throw new Error('node segments');
  for (const c of J.crossings) {
    if (!segs[c.upper]) throw new Error('crossing');
    net.crossings.push({ x: c.x, z: c.z, upper: segs[c.upper], yLow: c.yLow });
  }
  return net;
}

/**
 * Stage 1 of the network: the planned graph as nodes / segments with their vertical profiles,
 * bridge spans split off and overlapping roads lifted. This is the state the world bake records
 * (captureProfiles) and restores (restoreProfiles); everything after it is derived from it.
 */
function* buildProfiles(seed, water, opts) {
  const plan = planRoads({ seed, water, onPhase: opts && opts.onPhase });
  let res;
  for (;;) {
    const r = plan.next();
    if (r.done) {
      res = r.value;
      break;
    }
    yield typeof r.value === 'number' ? r.value * 0.6 : r.value;
  }
  const G = res.graph;
  const meta = res.meta;
  const net = { nodes: [], segments: [], intersections: [], bridges: [], interchanges: meta.interchanges, crossings: [], seed, meta, stats: {} };
  // ---- compact the graph
  const map = new Map();
  const nodeOf = (gn) => {
    let n = map.get(gn);
    if (!n) {
      n = mkNode(net, gn.x, gn.z);
      n.ramp = !!gn.keep;
      map.set(gn, n);
    }
    return n;
  };
  for (const e of G.edges) {
    if (!e.alive || e.a === e.b) continue;
    if (due()) yield;
    mkSeg(net, nodeOf(e.a), nodeOf(e.b), e.attrs, e.pts);
  }
  for (const ic of net.interchanges) ic.nodes = ic.nodes.map((id) => map.get(G.nodes[id])).filter(Boolean).map((n) => n.id);
  yield 0.62;
  yield* computeNodeArms(net);
  // ---- heights
  yield;
  initNodeHeights(net, water);
  yield;
  const forced = meta.forcedBridges || [];
  const ctx = {
    water,
    forced,
    forcedKind(p) {
      let best = forced[0];
      let bd = Infinity;
      for (const f of forced) {
        const d = Math.hypot((f.ax + f.bx) / 2 - p.x, (f.az + f.bz) / 2 - p.z);
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      return best ? best.kind : 'beam';
    },
  };
  const lowerFirst = net.segments.filter((s) => !s.gradeSep);
  const upper = net.segments.filter((s) => s.gradeSep);
  const spansOf = new Map();
  const lbOf = new Map();
  let count = 0;
  // ground level roads first: water lower bounds → node minimums → grade relaxation → profiles
  for (const s of lowerFirst) {
    const lb = lowBounds(s, ctx, null);
    lbOf.set(s, lb);
    nodeMinFromLow(s, lb.low);
    count++;
    if (due()) yield 0.62 + (0.04 * count) / net.segments.length;
  }
  for (const n of net.nodes) if (n.y < n.minY) n.y = n.minY;
  yield* relaxNodes(lowerFirst, 80);
  yield 0.68;
  count = 0;
  for (const s of lowerFirst) {
    spansOf.set(s, profile(s, lbOf.get(s)));
    if (DEBUG_PROFILES) s._lb = lbOf.get(s);
    count++;
    if (due()) yield 0.68 + (0.06 * count) / net.segments.length;
  }
  yield;
  for (const s of lowerFirst) {
    s.a.fixedY = s.a.y;
    s.b.fixedY = s.b.y;
  }
  // crossings: the upper road clears the lower one by CLEARANCE
  const lowIdx = new GridHash(64);
  for (const s of lowerFirst) {
    if (due()) yield;
    const pts = s.points;
    for (let k = 0; k < pts.length - 1; k++) lowIdx.insert(Math.min(pts[k].x, pts[k + 1].x), Math.min(pts[k].z, pts[k + 1].z), Math.max(pts[k].x, pts[k + 1].x), Math.max(pts[k].z, pts[k + 1].z), { s, k });
  }
  const lowerAt = (x, z) => {
    let best = null;
    let bd = 9;
    lowIdx.forBox(x - 3, z - 3, x + 3, z + 3, (bk) => {
      for (const it of bk) {
        const a = it.s.points[it.k];
        const b = it.s.points[it.k + 1];
        closestOnSeg(x, z, a.x, a.z, b.x, b.z, _c);
        if (_c.d2 < bd) {
          bd = _c.d2;
          best = { y: a.y + (b.y - a.y) * _c.t, half: it.s.half + it.s.sidewalkWidth, seg: it.s };
        }
      }
    });
    return best;
  };
  yield;
  const upIdx = new GridHash(64);
  for (const s of upper) {
    const pts = s.points;
    for (let k = 0; k < pts.length - 1; k++) upIdx.insert(Math.min(pts[k].x, pts[k + 1].x), Math.min(pts[k].z, pts[k + 1].z), Math.max(pts[k].x, pts[k + 1].x), Math.max(pts[k].z, pts[k + 1].z), { s, k });
  }
  const extra = new Map();
  const landsOn = (n, c, low) => {
    const d = Math.hypot(n.x - c.x, n.z - c.z);
    if (d > 90) return false;
    for (const q of n.segments) {
      if (q.gradeSep) continue;
      if (d < low.half + 45 || q === low.seg || (q.name && q.name === low.seg.name)) return true;
    }
    return false;
  };
  for (const c of G.crossings) {
    if (due()) yield;
    const low = lowerAt(c.x, c.z);
    if (!low) continue;
    upIdx.forBox(c.x - 3, c.z - 3, c.x + 3, c.z + 3, (bk) => {
      for (const it of bk) {
        const a = it.s.points[it.k];
        const b = it.s.points[it.k + 1];
        closestOnSeg(c.x, c.z, a.x, a.z, b.x, b.z, _c);
        if (_c.d2 > 9) continue;
        // a ramp landing on the road it "crosses" is a junction, not an overpass
        if (landsOn(it.s.a, c, low) || landsOn(it.s.b, c, low)) continue;
        let arr = extra.get(it.s);
        if (!arr) {
          arr = new Float64Array(it.s.points.length).fill(-Infinity);
          extra.set(it.s, arr);
        }
        const reach = low.half + 9;
        const pts = it.s.points;
        for (let i = 0; i < pts.length; i++) {
          const d = Math.hypot(pts[i].x - c.x, pts[i].z - c.z);
          if (d < reach && low.y + CLEARANCE > arr[i]) arr[i] = low.y + CLEARANCE;
        }
        net.crossings.push({ x: c.x, z: c.z, upper: it.s, yLow: low.y });
      }
    });
  }
  for (const s of upper) {
    if (due()) yield;
    const lb = lowBounds(s, ctx, extra.get(s) || null);
    lbOf.set(s, lb);
    nodeMinFromLow(s, lb.low);
  }
  for (const n of net.nodes) if (n.fixedY === null && n.y < n.minY) n.y = n.minY;
  yield* relaxNodes(upper, 120);
  for (const s of upper) {
    spansOf.set(s, profile(s, lbOf.get(s)));
    if (DEBUG_PROFILES) s._lb = lbOf.get(s);
    count++;
    if (due()) yield 0.74 + (0.04 * count) / net.segments.length;
  }
  yield 0.78;
  // ---- bridges: split the spans off into their own segments
  const all = net.segments.slice();
  for (const s of all) {
    if (due()) yield;
    const flags = spansOf.get(s);
    if (!flags) continue;
    const spans = bridgeSpans(s, flags, ctx);
    if (!spans.length) continue;
    const cuts = [];
    for (const [i0, i1] of spans) {
      if (i0 > 0) cuts.push(i0);
      if (i1 < s.points.length - 1) cuts.push(i1);
    }
    const uniq = [...new Set(cuts)].sort((p, q) => p - q);
    const pieces = uniq.length ? splitSegment(net, s, uniq) : [s];
    // mark the bridge pieces
    for (const piece of pieces) {
      const mid = piece.points[piece.points.length >> 1];
      for (const [i0, i1, kind] of spans) {
        const m0 = s.points[i0];
        const m1 = s.points[i1];
        const pi0 = piece.points[0];
        const pi1 = piece.points[piece.points.length - 1];
        if ((Math.hypot(pi0.x - m0.x, pi0.z - m0.z) < 0.01 || i0 === 0 && piece.a === s.a) && (Math.hypot(pi1.x - m1.x, pi1.z - m1.z) < 0.01 || i1 === s.points.length - 1 && piece.b === s.b)) {
          piece.bridge = true;
          piece.flatten = false;
          piece.bridgeKind = kind;
          void mid;
        }
      }
    }
  }
  net.segments = net.segments.filter((s) => !s.dead);
  net.segments.forEach((s, i) => (s.id = i));
  yield;
  yield* liftOverlaps(net);
  yield;
  return net;
}

/**
 * buildRoadNet({seed, water}) → generator (yields progress 0..1) returning the network:
 * {nodes, segments, intersections, bridges, interchanges, crossings, store (SegStore: typed
 * centre lines / strips), corridor / edges (CSR grids over the strip pieces + junctions / the
 * centre-line pieces, see buildIndices), flat (terrain flattening index), nodeHash, seed, stats}
 */
export function* buildRoadNet(opts) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const seed = (opts && opts.seed !== undefined ? opts.seed : CONFIG.WORLD_SEED) >>> 0;
  const water = (opts && opts.water) || null;
  let net = null;
  if (opts && opts.bake) {
    // the recorded stage 1 (see bake.js); any problem with it → generate
    try {
      net = yield* restoreProfiles(opts.bake, seed);
      bakeInfo.net = true;
    } catch (e) {
      net = null;
      bakeInfo.reason = 'net: ' + (e && e.message ? e.message : e);
    }
    yield 0.79;
  }
  if (!net) {
    // (bakeOnly: the caller only wants the recorded network — it generates later, once the heights exist)
    if (opts && opts.bakeOnly) return null;
    net = yield* buildProfiles(seed, water, opts);
    if (capturing()) record('net', captureProfiles(net));
  }
  const rng = new RNG((seed ^ 0x51ed270b) >>> 0);
  const forced = net.meta.forcedBridges || [];
  // bridge names + list
  for (const s of net.segments) {
    if (!s.bridge) continue;
    let name = '';
    for (const f of forced) {
      if (s.bridgeKind === f.kind) name = f.name;
    }
    if (!name) name = s.type === 'expressway' ? s.name + ' 高架橋' : s.bridgeKind === 'beam' ? (s.name || '無名') + '橋' : (s.name || '') + ' 高架';
    s.bridgeName = name;
    let top = -Infinity;
    for (const p of s.points) top = Math.max(top, p.y);
    net.bridges.push({ segment: s, kind: s.bridgeKind, name, length: s.length, deck: top });
  }
  yield 0.8;
  // ---- final geometry
  yield* computeNodeArms(net);
  yield 0.82;
  yield* buildStrips(net);
  yield 0.84;
  yield* buildNodePolys(net, rng);
  yield 0.86;
  yield* assignControl(net, rng);
  net.nodeHash = new GridHash(64);
  for (const n of net.nodes) net.nodeHash.insert(n.x, n.z, n.x, n.z, n);
  yield 0.88;
  yield* buildIndices(net);
  yield 0.95;
  // roads not connected to the main network (isolated dirt tracks, islets) carry no ambient
  // traffic and are not routed through (still drivable)
  {
    const comp = new Int32Array(net.nodes.length).fill(-1);
    const size = [];
    for (const n0 of net.nodes) {
      if (comp[n0.id] >= 0 || !n0.segments.length) continue;
      const c = size.length;
      let len = 0;
      const stack = [n0];
      comp[n0.id] = c;
      while (stack.length) {
        const n = stack.pop();
        for (const s of n.segments) {
          if (s.exclusive) continue;
          const o = s.a === n ? s.b : s.a;
          if (comp[o.id] < 0) {
            comp[o.id] = c;
            len += s.length;
            stack.push(o);
          }
        }
      }
      size.push(len);
    }
    let main = 0;
    for (let c = 1; c < size.length; c++) if (size[c] > size[main]) main = c;
    let isolated = 0;
    for (const s of net.segments) {
      if (s.exclusive || comp[s.a.id] === main) continue;
      s.traffic = false;
      isolated++;
    }
    net.meta.isolated = isolated;
  }
  let km = 0;
  const byType = {};
  for (const s of net.segments) {
    km += s.length / 1000;
    byType[s.type] = (byType[s.type] || 0) + s.length / 1000;
  }
  net.stats = {
    ms: typeof performance !== 'undefined' ? Math.round(performance.now() - t0) : 0,
    nodes: net.nodes.length, segments: net.segments.length, km: Math.round(km * 10) / 10,
    byType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, Math.round(v * 10) / 10])),
    bridges: net.bridges.length, interchanges: net.interchanges.length, intersections: net.intersections.length,
    signals: net.intersections.filter((n) => n.control === 'signal').length,
  };
  return net;
}

let cached = null;
let cachedSeed = -1;

/**
 * getRoadNet(opts?) → the network (built once per world seed; synchronously if no
 * time-sliced build ran yet).
 */
export function getRoadNet(opts) {
  const seed = CONFIG.WORLD_SEED >>> 0;
  if (cached && cachedSeed === seed) return cached;
  const it = buildRoadNet(Object.assign({ seed }, opts || {}));
  let r;
  for (;;) {
    r = it.next();
    if (r.done) break;
  }
  cached = r.value;
  cachedSeed = seed;
  return cached;
}

/** setRoadNet(net) — install a network built through buildRoadNet (time-sliced loading) */
export function setRoadNet(net) {
  cached = net;
  cachedSeed = CONFIG.WORLD_SEED >>> 0;
}
