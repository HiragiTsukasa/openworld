// MUGEN CITY — placeholder road network generator (pure, deterministic from CONFIG.WORLD_SEED).
//
// Builds the road graph and its exact 2D ground plan:
//   nodes     intersections / joints / dead ends, with the asphalt polygon and the sidewalk
//             corner polygons of each intersection
//   segments  centre polylines with heights; `strip` is the part between the two intersections
//             (resampled, with mitred side normals) that carries lanes, sidewalks and markings
//
// Layout: a 9 × 9 street grid (110 m spacing, two crossing arterials, a few removed blocks),
// a rounded-square ring road, one rural road leaving town to the coast and a dirt track.
//
// Pure helper module shared by worldmap.js (terrain flattening, lots, map) and roads.js (lanes,
// sidewalks, path finding). The real `world` module replaces this file.

import { CONFIG } from '../core/config.js';
import { RNG } from '../core/rng.js';
import { baseHeight, coastDistance, CITY_Y, PLATEAU_R } from './landform.js';
import { closestOnSeg, pointInPoly, polyArea, polyBounds, rectSegDistance, catmullRom, GridHash } from './geo2d.js';

/** sidewalk / curb height above the road surface */
export const CURB_H = 0.15;
/** the terrain is exactly flat (= road profile) this far beyond the road edge */
export const FLAT_MARGIN = 9;
/** ... and blends back to the natural terrain over this distance */
export const FLAT_BLEND = 16;
export const GRID_N = 9;
export const GRID_STEP = 110;
export const RING_HALF = 580;
const RING_CORNER = 180;
const MAX_STRIP_EDGE = 56;
/** extra roadway width of streets with roadside parking bays (both sides) */
export const PARKING_EXTRA = 4.5;

/**
 * Road type table (ARCHITECTURE §8.3): lanes per direction, lane width, roadway width (curb to
 * curb), speed limit in m/s, sidewalk width (0 = none).
 */
export const ROAD_TYPES = {
  expressway: { lanes: 2, laneWidth: 3.6, width: 16, speedLimit: 27.8, sidewalk: 0 },
  arterial: { lanes: 2, laneWidth: 3.5, width: 14, speedLimit: 16.7, sidewalk: 3 },
  street: { lanes: 1, laneWidth: 3.5, width: 7, speedLimit: 11.1, sidewalk: 2.5 },
  alley: { lanes: 1, laneWidth: 2.6, width: 5.2, speedLimit: 5.6, sidewalk: 0 },
  rural: { lanes: 1, laneWidth: 3.5, width: 7, speedLimit: 16.7, sidewalk: 0 },
  dirt: { lanes: 1, laneWidth: 2.5, width: 5, speedLimit: 8.3, sidewalk: 0 },
  bridge: { lanes: 2, laneWidth: 3.5, width: 14, speedLimit: 22.2, sidewalk: 0 },
  runway: { lanes: 1, laneWidth: 20, width: 45, speedLimit: 80, sidewalk: 0 },
  taxiway: { lanes: 1, laneWidth: 9, width: 18, speedLimit: 12, sidewalk: 0 },
};

const _c = { t: 0, x: 0, z: 0, d2: 0 };
const _b = { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };

function arcPoints(cx, cz, r, deg0, deg1, stepDeg) {
  const out = [];
  const n = Math.round(Math.abs(deg1 - deg0) / stepDeg);
  for (let i = 0; i <= n; i++) {
    const a = ((deg0 + ((deg1 - deg0) * i) / n) * Math.PI) / 180;
    out.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r });
  }
  return out;
}

function buildLayout(seed) {
  const rng = new RNG((seed ^ 0x51ed270b) >>> 0);
  const nodes = [];
  const segments = [];

  const mkNode = (x, z) => {
    const n = {
      id: nodes.length, x, y: CITY_Y, z,
      /** segments meeting here */
      segments: [],
      /** arms sorted by angle: {segment, atA, dx, dz, angle, half, sw, cut, sx, sy, sz, rx, rz} */
      arms: [],
      /** corner between arm i and arm i+1: {i, j, px, pz, qx, qz, straight, poly, cx, cz} */
      corners: [],
      /** pedestrian crossings: {segment, arm, x0, z0, x1, z1, cx, cz, dx, dz, width, length} */
      crosswalks: [],
      /** flat asphalt polygon [x, z, ...] of the intersection (null for dead ends / plain joints) */
      poly: null,
      signal: false,
      signalOffset: 0,
      deadEnd: false,
      kind: 'end',
      radius: 0,
      mainSegment: null,
    };
    nodes.push(n);
    return n;
  };

  const mkSeg = (a, b, type, inner, opts) => {
    const T = ROAD_TYPES[type];
    const parking = !!(opts && opts.parking);
    const width = T.width + (parking ? PARKING_EXTRA : 0);
    const points = [{ x: a.x, y: CITY_Y, z: a.z }];
    if (inner) for (let i = 0; i < inner.length; i++) points.push({ x: inner[i].x, y: CITY_Y, z: inner[i].z });
    points.push({ x: b.x, y: CITY_Y, z: b.z });
    const s = {
      id: segments.length, a, b, type,
      lanes: T.lanes, laneWidth: T.laneWidth, width, half: width / 2,
      speedLimit: T.speedLimit,
      sidewalk: T.sidewalk > 0, sidewalkWidth: T.sidewalk,
      oneWay: false, parking,
      name: (opts && opts.name) || '',
      /** centre polyline a → b (node to node) with heights */
      points,
      /** arc length of each point */
      cum: null,
      length: 0,
      /** distance from node a / node b at which the intersection ends and the strip starts */
      cutA: 0, cutB: 0,
      /** [{x, y, z, s, tx, tz, nx, nz}] between the intersections; (nx, nz) = mitred right normal */
      strip: null,
      /** terrain is flattened along this segment (it leaves the flat city plateau) */
      flatten: false,
      lanesFwd: [], lanesBack: [],
    };
    segments.push(s);
    a.segments.push(s);
    b.segments.push(s);
    return s;
  };

  // ---- street grid ----------------------------------------------------------------------------
  const mid = (GRID_N - 1) / 2;
  const grid = [];
  for (let i = 0; i < GRID_N; i++) {
    grid.push([]);
    for (let j = 0; j < GRID_N; j++) grid[i].push(mkNode((i - mid) * GRID_STEP, (j - mid) * GRID_STEP));
  }
  // remove a few interior street segments (bigger blocks, T-junctions)
  const candidates = [];
  for (let i = 1; i <= GRID_N - 3; i++) {
    for (let j = 1; j <= GRID_N - 2; j++) {
      if (j !== mid) candidates.push({ key: 'h:' + i + ':' + j, n0: i + ':' + j, n1: i + 1 + ':' + j });
      if (j !== mid) candidates.push({ key: 'v:' + j + ':' + i, n0: j + ':' + i, n1: j + ':' + (i + 1) });
    }
  }
  rng.shuffle(candidates);
  const removed = new Set();
  const touched = new Set();
  for (let i = 0; i < candidates.length && removed.size < 7; i++) {
    const c = candidates[i];
    if (touched.has(c.n0) || touched.has(c.n1)) continue;
    touched.add(c.n0);
    touched.add(c.n1);
    removed.add(c.key);
  }
  /** grid segments by key: 'h:i:j' = (i, j) → (i+1, j), 'v:i:j' = (i, j) → (i, j+1) */
  const gridSeg = new Map();
  for (let i = 0; i < GRID_N; i++) {
    for (let j = 0; j < GRID_N; j++) {
      if (i < GRID_N - 1 && !removed.has('h:' + i + ':' + j)) {
        const art = j === mid;
        gridSeg.set('h:' + i + ':' + j, mkSeg(grid[i][j], grid[i + 1][j], art ? 'arterial' : 'street', null, { parking: !art && rng.chance(0.45), name: art ? '中央通り' : '' }));
      }
      if (j < GRID_N - 1 && !removed.has('v:' + i + ':' + j)) {
        const art = i === mid;
        gridSeg.set('v:' + i + ':' + j, mkSeg(grid[i][j], grid[i][j + 1], art ? 'arterial' : 'street', null, { parking: !art && rng.chance(0.45), name: art ? '無限大通り' : '' }));
      }
    }
  }

  // ---- ring road (rounded square) + connectors ---------------------------------------------------
  const RH = RING_HALF;
  const K = [-2 * GRID_STEP, 0, 2 * GRID_STEP];
  const ring = [];
  for (let k = 0; k < 3; k++) ring.push(mkNode(K[k], -RH)); // north side, west → east
  for (let k = 0; k < 3; k++) ring.push(mkNode(RH, K[k])); // east side, north → south
  for (let k = 2; k >= 0; k--) ring.push(mkNode(K[k], RH)); // south side, east → west
  for (let k = 2; k >= 0; k--) ring.push(mkNode(-RH, K[k])); // west side, south → north
  const cc = RH - RING_CORNER;
  const corners = [
    { cx: cc, cz: -cc, a0: -90 },
    { cx: cc, cz: cc, a0: 0 },
    { cx: -cc, cz: cc, a0: 90 },
    { cx: -cc, cz: -cc, a0: 180 },
  ];
  for (let i = 0; i < 12; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 12];
    let inner = null;
    if (i % 3 === 2) {
      const c = corners[(i - 2) / 3];
      inner = arcPoints(c.cx, c.cz, RING_CORNER, c.a0, c.a0 + 90, 5);
    }
    mkSeg(a, b, 'arterial', inner, { name: '環状線' });
  }
  for (let k = 0; k < 3; k++) {
    const gi = Math.round(K[k] / GRID_STEP + mid);
    const type = K[k] === 0 ? 'arterial' : 'street';
    mkSeg(grid[gi][0], ring[k], type, null, null); // north
    mkSeg(grid[GRID_N - 1][gi], ring[3 + k], type, null, null); // east
    mkSeg(grid[gi][GRID_N - 1], ring[8 - k], type, null, null); // south
    mkSeg(grid[0][gi], ring[11 - k], type, null, null); // west
  }

  // ---- rural road to the coast + dirt track -------------------------------------------------------
  const ruralStart = ring[3]; // (RH, -220): the eastern connector continues as the rural road
  const y0 = ruralStart.z;
  const ctrl = [
    { x: RH, z: y0 }, { x: RH + 40, z: y0 }, { x: RH + 120, z: y0 - 1 }, { x: RH + 260, z: y0 - 12 },
    // (world stage 1: the placeholder rural road now runs east to the ムゲン湾 port bay)
    { x: 1040, z: -300 }, { x: 1300, z: -420 }, { x: 1600, z: -560 }, { x: 1900, z: -700 },
    { x: 2200, z: -830 }, { x: 2500, z: -950 },
  ];
  const junctionIndex = 6;
  {
    // continue towards the coast until the upper beach is reached
    let px = ctrl[ctrl.length - 1].x;
    let pz = ctrl[ctrl.length - 1].z;
    let hx = px - ctrl[ctrl.length - 2].x;
    let hz = pz - ctrl[ctrl.length - 2].z;
    const hl = Math.hypot(hx, hz);
    hx /= hl;
    hz /= hl;
    let walked = 0;
    for (let i = 0; i < 200 && coastDistance(px + hx * 20, pz + hz * 20) > 105; i++) {
      px += hx * 20;
      pz += hz * 20;
      walked += 20;
      if (walked >= 240) {
        ctrl.push({ x: px, z: pz });
        walked = 0;
      }
    }
    if (walked > 60) ctrl.push({ x: px, z: pz });
  }
  const jc = ctrl[junctionIndex];
  const samples = catmullRom(ctrl, 5);
  let split = 1;
  let bestD = Infinity;
  for (let i = 1; i < samples.length - 1; i++) {
    const d = Math.hypot(samples[i].x - jc.x, samples[i].z - jc.z);
    if (d < bestD) {
      bestD = d;
      split = i;
    }
  }
  const junction = mkNode(samples[split].x, samples[split].z);
  const ruralEnd = mkNode(samples[samples.length - 1].x, samples[samples.length - 1].z);
  mkSeg(ruralStart, junction, 'rural', samples.slice(1, split), { name: '里山街道' });
  mkSeg(junction, ruralEnd, 'rural', samples.slice(split + 1, samples.length - 1), { name: '里山街道' });
  let farmEnd = null;
  {
    // dirt track leaving the junction at a right angle (towards the farm)
    let tx = samples[split + 1].x - samples[split - 1].x;
    let tz = samples[split + 1].z - samples[split - 1].z;
    const tl = Math.hypot(tx, tz);
    tx /= tl;
    tz /= tl;
    const rx = -tz;
    const rz = tx;
    const at = (side, along) => ({ x: junction.x + rx * side + tx * along, z: junction.z + rz * side + tz * along });
    const dctrl = [at(0, 0), at(30, 0), at(110, -14), at(200, -48), at(300, -60)];
    const ds = catmullRom(dctrl, 5);
    farmEnd = mkNode(ds[ds.length - 1].x, ds[ds.length - 1].z);
    mkSeg(junction, farmEnd, 'dirt', ds.slice(1, ds.length - 1), { name: '農道' });
  }

  return { nodes, segments, grid, gridSeg, removed, ring, rng, ruralStart, junction, ruralEnd, farmEnd };
}

function profileHeights(net) {
  const { nodes, segments } = net;
  const limit2 = (PLATEAU_R - 30) * (PLATEAU_R - 30);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.x * n.x + n.z * n.z <= limit2) {
      n.y = CITY_Y;
    } else {
      let sum = baseHeight(n.x, n.z) * 2;
      for (let k = 0; k < 4; k++) sum += baseHeight(n.x + (k < 2 ? (k === 0 ? 22 : -22) : 0), n.z + (k >= 2 ? (k === 2 ? 22 : -22) : 0));
      n.y = Math.max(1.6, sum / 6);
    }
  }
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const pts = seg.points;
    let outside = false;
    for (let k = 0; k < pts.length; k++) {
      if (pts[k].x * pts[k].x + pts[k].z * pts[k].z > limit2) {
        outside = true;
        break;
      }
    }
    seg.flatten = outside;
    if (outside) {
      const n = pts.length;
      const y = new Float64Array(n);
      for (let k = 0; k < n; k++) y[k] = Math.max(1.6, baseHeight(pts[k].x, pts[k].z));
      y[0] = seg.a.y;
      y[n - 1] = seg.b.y;
      const tmp = new Float64Array(n);
      for (let pass = 0; pass < 70; pass++) {
        tmp[0] = y[0];
        tmp[n - 1] = y[n - 1];
        for (let k = 1; k < n - 1; k++) tmp[k] = (y[k - 1] + 2 * y[k] + y[k + 1]) * 0.25;
        y.set(tmp);
      }
      for (let k = 0; k < n; k++) pts[k].y = y[k];
    } else {
      for (let k = 0; k < pts.length; k++) pts[k].y = CITY_Y;
    }
    // stations
    const cum = new Float32Array(pts.length);
    let len = 0;
    for (let k = 1; k < pts.length; k++) {
      len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
      cum[k] = len;
    }
    seg.cum = cum;
    seg.length = len;
  }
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
  if (t > 40) t = 40;
  else if (t < -40) t = -40;
  out.x = n.x + rax * ha + A.dx * t;
  out.z = n.z + raz * ha + A.dz * t;
  out.straight = false;
  return out;
}

function computeNodeArms(net) {
  const { nodes } = net;
  const tmp = { x: 0, z: 0, straight: false };
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    const arms = [];
    for (let k = 0; k < n.segments.length; k++) {
      const seg = n.segments[k];
      const atA = seg.a === n;
      const pts = seg.points;
      const p0 = atA ? pts[0] : pts[pts.length - 1];
      const p1 = atA ? pts[1] : pts[pts.length - 2];
      let dx = p1.x - p0.x;
      let dz = p1.z - p0.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      arms.push({
        segment: seg, node: n, atA, dx, dz, angle: Math.atan2(dz, dx),
        half: seg.half, sw: seg.sidewalk ? seg.sidewalkWidth : 0, cut: 0,
        sx: n.x, sy: n.y, sz: n.z, rx: -dz, rz: dx, pmax: 0,
      });
    }
    arms.sort((p, q) => p.angle - q.angle);
    n.arms = arms;
    n.kind = arms.length >= 3 ? 'intersection' : arms.length === 2 ? 'joint' : 'end';
    n.deadEnd = arms.length <= 1;
    let main = null;
    for (let k = 0; k < arms.length; k++) if (!main || arms[k].half > main.half) main = arms[k].segment;
    n.mainSegment = main;
    const m = arms.length;
    n.corners = [];
    if (m < 2) continue;
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      const B = arms[(i + 1) % m];
      const corner = { i, j: (i + 1) % m, px: 0, pz: 0, qx: 0, qz: 0, straight: false, poly: null, cx: 0, cz: 0, node: n };
      cornerPoint(n, A, B, A.half, B.half, tmp);
      corner.px = tmp.x;
      corner.pz = tmp.z;
      corner.straight = tmp.straight;
      cornerPoint(n, A, B, A.half + A.sw, B.half + B.sw, tmp);
      corner.qx = tmp.x;
      corner.qz = tmp.z;
      n.corners.push(corner);
    }
    for (let i = 0; i < m; i++) {
      const A = arms[i];
      const c1 = n.corners[i];
      const c0 = n.corners[(i + m - 1) % m];
      const proj = (x, z) => (x - n.x) * A.dx + (z - n.z) * A.dz;
      const pmax = Math.max(proj(c1.px, c1.pz), proj(c0.px, c0.pz), 0);
      let cut = Math.max(pmax, proj(c1.qx, c1.qz), proj(c0.qx, c0.qz), 0);
      if (cut > 30) cut = 30;
      if (cut > A.segment.length * 0.45) cut = A.segment.length * 0.45;
      A.cut = cut;
      A.pmax = Math.min(pmax, cut);
      if (A.atA) A.segment.cutA = cut;
      else A.segment.cutB = cut;
    }
  }
}

function buildStrips(net) {
  const { segments } = net;
  const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si];
    const s0 = seg.cutA;
    const s1 = seg.length - seg.cutB;
    const raw = [];
    pointAtStation(seg, s0, p);
    raw.push({ x: p.x, y: p.y, z: p.z, s: s0 });
    for (let k = 1; k < seg.points.length - 1; k++) {
      const s = seg.cum[k];
      if (s > s0 + 0.75 && s < s1 - 0.75) raw.push({ x: seg.points[k].x, y: seg.points[k].y, z: seg.points[k].z, s });
    }
    pointAtStation(seg, s1, p);
    raw.push({ x: p.x, y: p.y, z: p.z, s: s1 });
    // split long edges so every piece stays close to the chunk that owns it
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
      // miter: 1 / cos(half the turning angle)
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

function buildNodePolys(net) {
  const { nodes, rng } = net;
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    const arms = n.arms;
    const m = arms.length;
    let radius = 0;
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
      radius = Math.max(radius, Math.hypot(A.sx - n.x, A.sz - n.z) + A.half + A.sw);
    }
    n.radius = radius;
    if (m < 2) continue;
    // asphalt polygon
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
      push(c.px, c.pz);
    }
    if (poly.length >= 4 && Math.abs(poly[0] - poly[poly.length - 2]) < 0.02 && Math.abs(poly[1] - poly[poly.length - 1]) < 0.02) poly.length -= 2;
    if (poly.length >= 6 && Math.abs(polyArea(poly)) > 0.5) n.poly = poly;
    // sidewalk corners
    for (let i = 0; i < m; i++) {
      const c = n.corners[i];
      const A = arms[c.i];
      const B = arms[c.j];
      c.cx = (c.px + c.qx) * 0.5;
      c.cz = (c.pz + c.qz) * 0.5;
      if (A.sw <= 0 && B.sw <= 0) continue;
      const cp = [
        A.sx + A.rx * A.half, A.sz + A.rz * A.half,
        c.px, c.pz,
        B.sx - B.rx * B.half, B.sz - B.rz * B.half,
        B.sx - B.rx * (B.half + B.sw), B.sz - B.rz * (B.half + B.sw),
        c.qx, c.qz,
        A.sx + A.rx * (A.half + A.sw), A.sz + A.rz * (A.half + A.sw),
      ];
      if (Math.abs(polyArea(cp)) > 0.2) c.poly = cp;
    }
    // crosswalks + signals (real intersections only)
    if (m >= 3) {
      let arterial = false;
      let urban = true;
      for (let i = 0; i < m; i++) {
        const A = arms[i];
        if (A.segment.type === 'arterial') arterial = true;
        if (!A.segment.sidewalk) urban = false;
        const c1 = n.corners[i];
        const c0 = n.corners[(i + m - 1) % m];
        if (!c1.poly || !c0.poly) continue;
        const room = A.cut - A.pmax - 0.5;
        if (room < 1.6) continue;
        const width = Math.min(3, room);
        const back = 0.25 + width * 0.5;
        const cx = A.sx - A.tx * back;
        const cz = A.sz - A.tz * back;
        n.crosswalks.push({
          segment: A.segment, arm: i, node: n,
          x0: cx - A.rx * A.half, z0: cz - A.rz * A.half,
          x1: cx + A.rx * A.half, z1: cz + A.rz * A.half,
          cx, cz, dx: A.tx, dz: A.tz, width, length: A.half * 2, y: n.y,
        });
      }
      const pick = rng.next();
      n.signal = urban && (arterial || (m === 4 && pick < 0.45));
      n.signalOffset = Math.floor(rng.range(0, 38));
    }
  }
}

function buildIndices(net) {
  const { nodes, segments } = net;
  const corridor = new GridHash(32);
  const edges = new GridHash(64);
  const flat = new GridHash(64);
  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si];
    const reach = seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0) + 0.5;
    const strip = seg.strip;
    for (let k = 0; k < strip.length - 1; k++) {
      const a = strip[k];
      const b = strip[k + 1];
      corridor.insert(Math.min(a.x, b.x) - reach, Math.min(a.z, b.z) - reach, Math.max(a.x, b.x) + reach, Math.max(a.z, b.z) + reach, { seg, k, node: null });
    }
    const pts = seg.points;
    const fr = seg.half + FLAT_MARGIN + FLAT_BLEND + 1;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k];
      const b = pts[k + 1];
      const item = { seg, k };
      edges.insert(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), item);
      if (seg.flatten) flat.insert(Math.min(a.x, b.x) - fr, Math.min(a.z, b.z) - fr, Math.max(a.x, b.x) + fr, Math.max(a.z, b.z) + fr, item);
    }
  }
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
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
    if (minX <= maxX) corridor.insert(minX, minZ, maxX, maxZ, { seg: null, k: 0, node: n });
  }
  net.corridorHash = corridor;
  net.edgeHash = edges;
  net.flatHash = flat;
}

/**
 * corridorAt(net, x, z, out) → out {kind, segment, node, lateral, y}.
 * kind 0 = not on a road, 1 = roadway, 2 = sidewalk. `lateral` is the signed offset from the
 * centre line (positive = right of the segment direction a → b); `y` is the road surface height
 * (sidewalk tops are CURB_H above it). Consistent with the road meshes by construction.
 */
export function corridorAt(net, x, z, out) {
  out.kind = 0;
  out.segment = null;
  out.node = null;
  out.lateral = 0;
  out.y = 0;
  const bucket = net.corridorHash.at(x, z);
  if (!bucket) return out;
  let swSeg = null;
  let swNode = null;
  let swLat = 0;
  let swY = 0;
  for (let i = 0; i < bucket.length; i++) {
    const item = bucket[i];
    if (item.node) {
      const n = item.node;
      if (n.poly && pointInPoly(x, z, n.poly)) {
        out.kind = 1;
        out.node = n;
        out.segment = n.mainSegment;
        out.y = n.y;
        return out;
      }
      if (!swSeg && !swNode) {
        for (let k = 0; k < n.corners.length; k++) {
          const c = n.corners[k];
          if (c.poly && pointInPoly(x, z, c.poly)) {
            swNode = n;
            swY = n.y;
            break;
          }
        }
      }
      continue;
    }
    const seg = item.seg;
    const strip = seg.strip;
    const k = item.k;
    const a = strip[k];
    const b = strip[k + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len2 = ex * ex + ez * ez;
    if (len2 < 1e-9) continue;
    let t = ((x - a.x) * ex + (z - a.z) * ez) / len2;
    if (t < 0) {
      if (k === 0) continue;
      t = 0;
    } else if (t > 1) {
      if (k === strip.length - 2) continue;
      t = 1;
    }
    const qx = a.x + ex * t;
    const qz = a.z + ez * t;
    const d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz);
    const reach = seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0);
    if (d2 > reach * reach) continue;
    const d = Math.sqrt(d2);
    const side = ex * (z - a.z) - ez * (x - a.x) >= 0 ? 1 : -1;
    if (d <= seg.half) {
      out.kind = 1;
      out.segment = seg;
      out.lateral = d * side;
      out.y = a.y + (b.y - a.y) * t;
      return out;
    }
    if (!swSeg) {
      swSeg = seg;
      swLat = d * side;
      swY = a.y + (b.y - a.y) * t;
    }
  }
  if (swSeg || swNode) {
    out.kind = 2;
    out.segment = swSeg || swNode.mainSegment;
    out.node = swSeg ? null : swNode;
    out.lateral = swLat;
    out.y = swY;
  }
  return out;
}

/**
 * flattenHeight(net, x, z, h) → terrain height with the road corridors of the non-plateau roads
 * flattened into the natural height h (exactly the road profile within FLAT_MARGIN of the road
 * edge, blended over FLAT_BLEND).
 */
export function flattenHeight(net, x, z, h) {
  const bucket = net.flatHash.at(x, z);
  if (!bucket) return h;
  let best = Infinity;
  let y = 0;
  for (let i = 0; i < bucket.length; i++) {
    const seg = bucket[i].seg;
    const k = bucket[i].k;
    const a = seg.points[k];
    const b = seg.points[k + 1];
    closestOnSeg(x, z, a.x, a.z, b.x, b.z, _c);
    // compare by distance beyond the flat zone so a wide road wins over a narrow one nearby
    const d = Math.sqrt(_c.d2) - seg.half;
    if (d < best) {
      best = d;
      y = a.y + (b.y - a.y) * _c.t;
    }
  }
  if (best === Infinity) return h;
  if (best <= FLAT_MARGIN) return y;
  if (best >= FLAT_MARGIN + FLAT_BLEND) return h;
  const u = (best - FLAT_MARGIN) / FLAT_BLEND;
  const w = 1 - u * u * (3 - 2 * u);
  return h + (y - h) * w;
}

/**
 * rectClearance(net, cx, cz, hw, hd) → smallest distance (meters) between an axis-aligned
 * rectangle and the outer edge of any road corridor (roadway + sidewalk); negative when the
 * rectangle overlaps a corridor. Searches roads within ~64 m.
 */
export function rectClearance(net, cx, cz, hw, hd) {
  let best = 64;
  const seen = new Set();
  net.edgeHash.forBox(cx - hw - 40, cz - hd - 40, cx + hw + 40, cz + hd + 40, (bucket) => {
    for (let i = 0; i < bucket.length; i++) {
      const item = bucket[i];
      if (seen.has(item)) continue;
      seen.add(item);
      const seg = item.seg;
      const a = seg.points[item.k];
      const b = seg.points[item.k + 1];
      const d = rectSegDistance(cx, cz, hw, hd, a.x, a.z, b.x, b.z) - seg.half - (seg.sidewalk ? seg.sidewalkWidth : 0);
      if (d < best) best = d;
    }
  });
  return best;
}

let cached = null;
let cachedSeed = -1;

/**
 * getRoadNet() → {nodes, segments, grid, removed, ring, corridorHash, edgeHash, flatHash, seed}.
 * Built once per world seed (lazily on first use).
 */
export function getRoadNet() {
  const seed = CONFIG.WORLD_SEED >>> 0;
  if (cached && cachedSeed === seed) return cached;
  const net = buildLayout(seed);
  profileHeights(net);
  computeNodeArms(net);
  buildStrips(net);
  buildNodePolys(net);
  buildIndices(net);
  net.seed = seed;
  cached = net;
  cachedSeed = seed;
  return net;
}
