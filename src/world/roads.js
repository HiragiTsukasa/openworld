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
import { closestOnSeg, GridHash, MinHeap } from './geo2d.js';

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
let laneHash = null;
let swHash = null;
/** @type {Map<number, any[]>} */
const parkingByChunk = new Map();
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

/** point on a polyline {points, cum, length} at arc length s → out {x, y, z, dx, dz} */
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

function hashPolyline(hash, owner) {
  const pts = owner.points;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    hash.insert(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), { owner, k });
  }
}

/**
 * nearest point on any polyline of `list` within maxDist (hash search; without maxDist the
 * search widens 48 → 192 → 768 m and finally scans everything). `filter(owner)` may exclude.
 */
function nearestOnPolylines(hash, list, x, z, maxDist, res, filter) {
  if (maxDist === undefined || maxDist === null || maxDist === Infinity) {
    for (let r = 48; r <= 768; r *= 4) if (nearestOnPolylines(hash, list, x, z, r, res, filter)) return res;
    return nearestScan(list, x, z, Infinity, res, filter);
  }
  if (maxDist > 800) return nearestScan(list, x, z, maxDist, res, filter);
  let best = maxDist * maxDist;
  let owner = null;
  let bk = 0;
  let bt = 0;
  const test = (o, k) => {
    if (filter && !filter(o)) return;
    const a = o.points[k];
    const b = o.points[k + 1];
    closestOnSeg(x, z, a.x, a.z, b.x, b.z, _c);
    if (_c.d2 < best) {
      best = _c.d2;
      owner = o;
      bk = k;
      bt = _c.t;
    }
  };
  hash.forBox(x - maxDist, z - maxDist, x + maxDist, z + maxDist, (bucket) => {
    for (let i = 0; i < bucket.length; i++) test(bucket[i].owner, bucket[i].k);
  });
  if (!owner) return null;
  return fillNear(owner, bk, bt, best, res);
}

function nearestScan(list, x, z, maxDist, res, filter) {
  let best = maxDist === Infinity ? Infinity : maxDist * maxDist;
  let owner = null;
  let bk = 0;
  let bt = 0;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (filter && !filter(o)) continue;
    for (let k = 0; k < o.points.length - 1; k++) {
      const a = o.points[k];
      const b = o.points[k + 1];
      closestOnSeg(x, z, a.x, a.z, b.x, b.z, _c);
      if (_c.d2 < best) {
        best = _c.d2;
        owner = o;
        bk = k;
        bt = _c.t;
      }
    }
  }
  if (!owner) return null;
  return fillNear(owner, bk, bt, best, res);
}

function fillNear(owner, bk, bt, best, res) {
  const a = owner.points[bk];
  const b = owner.points[bk + 1];
  res.owner = owner;
  res.k = bk;
  res.s = owner.cum[bk] + (owner.cum[bk + 1] - owner.cum[bk]) * bt;
  res.dist = Math.sqrt(best);
  res.x = a.x + (b.x - a.x) * bt;
  res.y = a.y + (b.y - a.y) * bt;
  res.z = a.z + (b.z - a.z) * bt;
  return res;
}

const _near = { owner: null, k: 0, s: 0, dist: 0, x: 0, y: 0, z: 0 };
const isTrafficLane = (lane) => lane.traffic;

// ------------------------------------------------------------------------------------------------
// Lanes
// ------------------------------------------------------------------------------------------------

function buildLanes() {
  lanes = [];
  const segments = net.segments;
  for (let si = 0; si < segments.length; si++) {
    const seg = segments[si];
    const strip = seg.strip;
    const m = strip.length;
    for (let d = 0; d < 2; d++) {
      const dir = d === 0 ? 1 : -1;
      if (dir < 0 && seg.oneWay) continue;
      const list = dir > 0 ? seg.lanesFwd : seg.lanesBack;
      for (let index = 0; index < seg.lanes; index++) {
        // two-way: lanes left of the centre line (+ half the median); one-way: centred
        const off = seg.oneWay ? (index + 0.5 - seg.lanes / 2) * seg.laneWidth : (seg.median || 0) * 0.5 + (index + 0.5) * seg.laneWidth;
        const points = [];
        for (let q = 0; q < m; q++) {
          const p = strip[dir > 0 ? q : m - 1 - q];
          // left of the driving direction: −n for a → b, +n for b → a
          points.push({ x: p.x - p.nx * off * dir, y: p.y, z: p.z - p.nz * off * dir });
        }
        const cum = polyCum(points);
        const lane = {
          id: lanes.length,
          segment: seg,
          dir,
          index,
          width: seg.laneWidth,
          speedLimit: seg.speedLimit,
          length: cum[cum.length - 1],
          points,
          cum,
          /** lane ids reachable from the end of this lane */
          next: [],
          /** manoeuvre for each entry of `next` */
          turns: [],
          prev: [],
          /** neighbour towards the curb (left-hand traffic) / towards the centre line */
          left: null,
          right: null,
          type: seg.type,
          /** ambient traffic may use it (false on runways / taxiways) */
          traffic: seg.traffic !== false,
          /** node ids at the start / end of the lane */
          from: dir > 0 ? seg.a.id : seg.b.id,
          to: dir > 0 ? seg.b.id : seg.a.id,
        };
        lanes.push(lane);
        list.push(lane);
      }
      for (let index = 0; index < list.length; index++) {
        list[index].right = index > 0 ? list[index - 1].id : null;
        list[index].left = index < list.length - 1 ? list[index + 1].id : null;
      }
    }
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

function buildSidewalks() {
  const swNodes = [];
  const swEdges = [];
  const mkNode = (x, y, z) => {
    const n = { id: swNodes.length, x, y, z, edges: [] };
    swNodes.push(n);
    return n;
  };
  const mkEdge = (a, b, points, type, segment, node) => {
    const cum = polyCum(points);
    const e = {
      id: swEdges.length, a: a.id, b: b.id, points, cum, length: cum[cum.length - 1], type,
      /** road segment this sidewalk follows / this crosswalk crosses */
      segment,
      /** intersection node id (crosswalks only, for signalState / crossingState) */
      node: node ? node.id : null,
    };
    swEdges.push(e);
    a.edges.push(e.id);
    b.edges.push(e.id);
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
    const seg = segments[si];
    if (!seg.sidewalk) continue;
    const strip = seg.strip;
    const off = seg.half + seg.sidewalkWidth * 0.5;
    for (let side = -1; side <= 1; side += 2) {
      // side +1 = right of a → b: the "+" corner at node a, the "−" corner at node b
      let na = cornerNode(seg.a, seg, side > 0);
      let nb = cornerNode(seg.b, seg, side < 0);
      const pts = [];
      for (let q = 0; q < strip.length; q++) {
        const p = strip[q];
        // mitred normals: unit length at the strip ends, at most 1.12 inside (the walking line
        // stays in the middle of the sidewalk)
        const l = Math.hypot(p.nx, p.nz) || 1;
        const k = (q === 0 || q === strip.length - 1 ? 1 / l : Math.min(1, 1.12 / l)) * off * side;
        pts.push({ x: p.x + p.nx * k, y: p.y + CURB_H, z: p.z + p.nz * k });
      }
      if (!na) na = mkNode(pts[0].x, pts[0].y, pts[0].z);
      else pts.unshift({ x: na.x, y: na.y, z: na.z });
      if (!nb) nb = mkNode(pts[pts.length - 1].x, pts[pts.length - 1].y, pts[pts.length - 1].z);
      else pts.push({ x: nb.x, y: nb.y, z: nb.z });
      mkEdge(na, nb, pts, 'sidewalk', seg, null);
    }
  }
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    const m = n.arms.length;
    for (let k = 0; k < n.crosswalks.length; k++) {
      const cw = n.crosswalks[k];
      const c0 = n.corners[(cw.arm + m - 1) % m].swNode;
      const c1 = n.corners[cw.arm].swNode;
      if (!c0 || !c1) continue;
      const pts = [
        { x: c0.x, y: c0.y, z: c0.z },
        { x: cw.x0, y: cw.y, z: cw.z0 },
        { x: cw.x1, y: cw.y, z: cw.z1 },
        { x: c1.x, y: c1.y, z: c1.z },
      ];
      cw.edge = mkEdge(c0, c1, pts, 'crosswalk', cw.segment, n).id;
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
        mkEdge(c0, c1, [{ x: c0.x, y: c0.y, z: c0.z }, { x: c1.x, y: c1.y, z: c1.z }], 'crossing', A.segment, n);
      }
    }
  }
  swHash = new GridHash(32);
  for (let i = 0; i < swEdges.length; i++) hashPolyline(swHash, swEdges[i]);
  return { nodes: swNodes, edges: swEdges };
}

// ------------------------------------------------------------------------------------------------
// Parking
// ------------------------------------------------------------------------------------------------

/**
 * snapHeights(graph) — lane / sidewalk / parking heights follow the final drawn surface: ground
 * roads are draped on the terrain (roadmesh), so lane points take G.world.heightAt and
 * sidewalk points heightAt + CURB_H; bridge decks keep the strip heights.
 */
function snapHeights(graph) {
  const W = G.world;
  if (!W || !W.heightAt) return;
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    if (lane.segment.bridge) continue;
    const P = lane.points;
    for (let q = 0; q < P.length; q++) P[q].y = W.heightAt(P[q].x, P[q].z);
  }
  if (graph) {
    const onDeck = (n) => {
      for (let k = 0; k < n.segments.length; k++) if (n.segments[k].bridge) return Math.abs(n.y - W.heightAt(n.x, n.z)) > 0.5;
      return false;
    };
    for (let ni = 0; ni < net.nodes.length; ni++) {
      const n = net.nodes[ni];
      if (onDeck(n)) continue;
      for (let k = 0; k < n.corners.length; k++) {
        const v = n.corners[k].swNode;
        if (v) v.y = W.heightAt(v.x, v.z) + CURB_H;
      }
    }
    const nodes = graph.nodes;
    for (let i = 0; i < graph.edges.length; i++) {
      const e = graph.edges[i];
      if (e.segment && e.segment.bridge) continue;
      const P = e.points;
      const last = P.length - 1;
      for (let q = 0; q < P.length; q++) {
        const p = P[q];
        if (e.type === 'sidewalk') p.y = W.heightAt(p.x, p.z) + CURB_H;
        else if (q === 0) p.y = nodes[e.a].y;
        else if (q === last) p.y = nodes[e.b].y;
        else p.y = W.heightAt(p.x, p.z);
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      const v = nodes[i];
      // end nodes of sidewalks without a corner (dead ends) follow their first edge
      if (v.edges.length) {
        const e = graph.edges[v.edges[0]];
        if (e.type === 'sidewalk' && !(e.segment && e.segment.bridge)) v.y = W.heightAt(v.x, v.z) + CURB_H;
      }
    }
  }
  for (const list of parkingByChunk.values()) {
    for (let i = 0; i < list.length; i++) {
      const sp = list[i];
      if (sp.kind === 'roadside') sp.y = W.heightAt(sp.x, sp.z);
    }
  }
}

function buildParking() {
  parkingByChunk.clear();
  const segments = net.segments;
  const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  for (let si = 0; si < segments.length; si++) {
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

  init() {
    net = getRoadNet();
    this.net = net;
    this.nodes = net.nodes;
    this.segments = net.segments;
    this.bridges = net.bridges;
    this.interchanges = net.interchanges;
    this.stats = net.stats;
    buildLanes();
    connectLanes();
    this.lanes = lanes;
    laneHash = new GridHash(32);
    for (let i = 0; i < lanes.length; i++) hashPolyline(laneHash, lanes[i]);
    this.intersections = net.intersections;
    this.sidewalkGraph = buildSidewalks();
    buildParking();
    snapHeights(this.sidewalkGraph);
    // the terrain is re-flattened (lots, late flatteners): keep the lanes on the drawn surface
    G.events.on('world:heights', () => snapHeights(this.sidewalkGraph));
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
    return polyPoint(laneOf(lane), s, out || { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
  },

  /**
   * connectorPoint(laneA, laneB, t, out?) → {x, y, z, dx, dz}. Smooth path through the
   * intersection from the end of laneA to the start of laneB (t = 0..1, quadratic Bézier).
   */
  connectorPoint(laneA, laneB, t, out) {
    const a = laneOf(laneA);
    const b = laneOf(laneB);
    const o = out || { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
    polyPoint(a, a.length, _pa);
    polyPoint(b, 0, _pb);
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
    if (!nearestOnPolylines(laneHash, lanes, x, z, maxDist, _near, all ? null : isTrafficLane)) return null;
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
      if (!nearestOnPolylines(laneHash, lanes, x + Math.cos(a) * r, z + Math.sin(a) * r, 48, _near, isTrafficLane)) continue;
      const d = Math.hypot(_near.x - x, _near.z - z);
      if (d < lo || d > hi) continue;
      const lane = _near.owner;
      const s = _near.s;
      const p = polyPoint(lane, s, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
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
    let seg = null;
    let bk = 0;
    let bt = 0;
    const test = (sg, k) => {
      const a = sg.points[k];
      const b = sg.points[k + 1];
      closestOnSeg(x, z, a.x, a.z, b.x, b.z, _c);
      if (_c.d2 < best) {
        best = _c.d2;
        seg = sg;
        bk = k;
        bt = _c.t;
      }
    };
    if (best === Infinity || maxDist > 320) {
      for (let i = 0; i < net.segments.length; i++) {
        const sg = net.segments[i];
        for (let k = 0; k < sg.points.length - 1; k++) test(sg, k);
      }
    } else {
      net.edgeHash.forBox(x - maxDist, z - maxDist, x + maxDist, z + maxDist, (bucket) => {
        for (let i = 0; i < bucket.length; i++) test(bucket[i].seg, bucket[i].k);
      });
    }
    if (!seg) return null;
    const a = seg.points[bk];
    const b = seg.points[bk + 1];
    const s = seg.cum[bk] + (seg.cum[bk + 1] - seg.cum[bk]) * bt;
    return {
      segment: seg, t: seg.length > 0 ? s / seg.length : 0, s, dist: Math.sqrt(best),
      x: a.x + (b.x - a.x) * bt, y: a.y + (b.y - a.y) * bt, z: a.z + (b.z - a.z) * bt,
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
    if (!nearestOnPolylines(swHash, this.sidewalkGraph.edges, x, z, maxDist, _near)) return null;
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
      if (!nearestOnPolylines(swHash, this.sidewalkGraph.edges, x + Math.cos(a) * r, z + Math.sin(a) * r, 40, _near)) continue;
      const edge = _near.owner;
      if (edge.type !== 'sidewalk') continue;
      const d = Math.hypot(_near.x - x, _near.z - z);
      if (d < lo || d > hi) continue;
      const p = polyPoint(edge, _near.s, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
      return { edge, t: edge.length > 0 ? _near.s / edge.length : 0, s: _near.s, x: p.x, y: p.y, z: p.z, dx: p.dx, dz: p.dz };
    }
    return null;
  },

  /** sidewalkPoint(edge, s, out?) → {x, y, z, dx, dz} at arc length s of a sidewalk edge (object or id). */
  sidewalkPoint(edge, s, out) {
    const e = typeof edge === 'number' ? this.sidewalkGraph.edges[edge] : edge;
    return polyPoint(e, s, out || { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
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
    const pushPoint = (p) => {
      const last = points[points.length - 1];
      if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.z - p.z) < 0.01) return;
      points.push({ x: p.x, y: p.y, z: p.z });
    };
    const walkEdge = (e, s0, s1) => {
      edges.push(e);
      pushPoint(polyPoint(e, s0, _pa));
      if (s1 >= s0) {
        for (let k = 0; k < e.points.length; k++) if (e.cum[k] > s0 + 0.01 && e.cum[k] < s1 - 0.01) pushPoint(e.points[k]);
      } else {
        for (let k = e.points.length - 1; k >= 0; k--) if (e.cum[k] < s0 - 0.01 && e.cum[k] > s1 + 0.01) pushPoint(e.points[k]);
      }
      pushPoint(polyPoint(e, s1, _pa));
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
    return parkingByChunk.get(cx * 64 + cz) || NO_SPOTS;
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
      polyPoint(E, u * E.length, _pa);
      if (X === E) {
        push(_pa.x, _pa.y, _pa.z);
        return;
      }
      polyPoint(X, u * X.length, _pb);
      const w = smooth01(((u - u0) / span - 0.15) / 0.7);
      push(_pa.x + (_pb.x - _pa.x) * w, _pa.y + (_pb.y - _pa.y) * w, _pa.z + (_pb.z - _pa.z) * w);
    };
    emit(u0);
    for (let i = 1; i < E.points.length - 1; i++) {
      const u = E.cum[i] / E.length;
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
