// MUGEN CITY — traffic stage 2: ムゲン環状線, an elevated straddle-beam monorail loop (helper of
// the `transit` system).
//
// * Line: the ring arterial around the city centre is followed on its median (found by walking
//   median arterials around the `central` district). The beam rides 11 m above the road and
//   climbs over any deck crossing above (overpasses), with a 5 % grade limit.
// * Stations every ~1.2 km on straight stretches away from junctions: elevated side platform
//   (left of travel) on a portal frame over the road, canopy, name boards, railings, an
//   elevator tower on the sidewalk (「ホームへ上がる」 / 「地上へ降りる」).
// * Static meshes / colliders come from a chunk provider ('rail'), so they stream with the world.
// * Trains: 4 kinematic cars on the spline (one Rapier kinematic body each within 300 m of the
//   player), speed profile from curvature, exact stops at the platforms, door leaves slide open
//   and their colliders switch off, announcements as speech bubbles / subtitles. The player can
//   walk in, ride inside or on the roof (the player's moving-platform logic carries them).
//
// API (G.transit.rail): line, stations, trains, enabled, setEnabled(on), build(), trainNear(pos),
// carAt(pos), board(train, roof), stats().

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { Path3, fillet, resample, speedProfile, profileAt, NavLights } from './trf_tutil.js';
import { GeoBuilder, libMat } from './trf_geo.js';
import { CAR, createCar, createDoorLeaves } from './trf_rail_model.js';

const H_DECK = 11; // beam top above the road
const BEAM_W = 0.9;
const BEAM_H = 1.6;
const PLAT_LEN = 66;
const PLAT_IN = CAR.HALF_W + 0.1; // platform edge, lateral from the beam centre
const PLAT_OUT = 5.4;
const N_CARS = 4;
const PITCH = CAR.LEN + CAR.GAP;
const TRAIN_LEN = N_CARS * PITCH - CAR.GAP;
const V_MAX = 21;
const A_ACC = 0.9;
const A_DEC = 1.05;
const DWELL = 22;
const BODY_R = 300;
const VIS_R = 2600;
const PROF_STEP = 4;
const FARE = 180;

const _s = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0 };
const _a = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0 };
const _b = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0 };
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _m4 = new THREE.Matrix4();
const _m4b = new THREE.Matrix4();
const _v3 = new THREE.Vector3();
const _t = { x: 0, y: 0, z: 0 };
const _r = { x: 0, y: 0, z: 0, w: 1 };
const _cabin = { x: 0, y: 0, z: 0, yaw: 0, c: 1, s: 0, x0: 0, x1: 0, z0: 0, z1: 0, floorY: 0, ceilY: 0 };
const _near = { s: 0, d: 0 };

function chunkKey(x, z) {
  return Math.floor((x + 8192) / 256) * 64 + Math.floor((z + 8192) / 256);
}

function bubble(e, text, sec) {
  if (e && G.ui && G.ui.speechBubble) G.ui.speechBubble(e, text, sec || 3.5);
}

// ---------------------------------------------------------------------------------------------
// line finding
// ---------------------------------------------------------------------------------------------

function segHeading(seg, fromA, atStart) {
  const p = seg.points;
  const n = p.length;
  if (fromA) {
    const i = atStart ? 0 : n - 2;
    return Math.atan2(p[i + 1].x - p[i].x, p[i + 1].z - p[i].z);
  }
  const i = atStart ? n - 1 : 1;
  return Math.atan2(p[i - 1].x - p[i].x, p[i - 1].z - p[i].z);
}

function isRingSeg(s) {
  return s && s.type === 'arterial' && (s.median || 0) > 0.5 && !s.ramp && s.points && s.points.length >= 2;
}

/** walks median arterials from seg (a→b) keeping straight on; → ordered points or null */
function walkRing(start, C) {
  const pts = [];
  const used = new Set();
  let seg = start;
  let fromA = true;
  let wind = 0;
  let lastAng = Math.atan2(start.points[0].z - C.z, start.points[0].x - C.x);
  let len = 0;
  for (let step = 0; step < 260; step++) {
    used.add(seg);
    const p = seg.points;
    const n = p.length;
    for (let k = 0; k < n; k++) {
      const q = fromA ? p[k] : p[n - 1 - k];
      const last = pts[pts.length - 1];
      if (last && Math.hypot(q.x - last.x, q.z - last.z) < 0.5) continue;
      if (last) len += Math.hypot(q.x - last.x, q.z - last.z);
      pts.push({ x: q.x, y: q.y, z: q.z });
      const ang = Math.atan2(q.z - C.z, q.x - C.x);
      let d = ang - lastAng;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      wind += d;
      lastAng = ang;
    }
    if (len > 16000) return null;
    const node = fromA ? seg.b : seg.a;
    if (!node || !node.segments) return null;
    const hIn = segHeading(seg, fromA, false);
    if (node === (start.a) && step > 3) {
      if (Math.abs(wind) > Math.PI * 1.6) return { pts, wind, len };
      return null;
    }
    let best = null;
    let bestFromA = true;
    let bd = 0.9;
    for (const s2 of node.segments) {
      if (s2 === seg || !isRingSeg(s2)) continue;
      const fa = s2.a === node;
      const h = segHeading(s2, fa, true);
      let d = h - hIn;
      d = Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
      if (d < bd) {
        bd = d;
        best = s2;
        bestFromA = fa;
      }
    }
    if (!best) {
      // dead end (the ring is sometimes split at bridges / district seams): jump to the nearest
      // ring segment end ahead within 220 m that continues roughly straight on
      let bj = null;
      let bjA = true;
      let bjd = 220;
      for (const s2 of G.roads.segments) {
        if (s2 === seg || !isRingSeg(s2) || (used.has(s2) && s2 !== start)) continue;
        for (let e = 0; e < 2; e++) {
          const nd = e ? s2.b : s2.a;
          if (!nd || nd === node) continue;
          const dx = nd.x - node.x;
          const dz = nd.z - node.z;
          const dd = Math.hypot(dx, dz);
          if (dd >= bjd || dd < 0.1) continue;
          let a1 = Math.atan2(dx, dz) - hIn;
          a1 = Math.abs(Math.atan2(Math.sin(a1), Math.cos(a1)));
          let a2 = segHeading(s2, !e, true) - hIn;
          a2 = Math.abs(Math.atan2(Math.sin(a2), Math.cos(a2)));
          if (a1 > 0.6 || a2 > 0.8) continue;
          bjd = dd;
          bj = s2;
          bjA = !e;
        }
      }
      if (!bj) return null;
      best = bj;
      bestFromA = bjA;
    }
    if (used.has(best) && best !== start) return null;
    if (best === start) {
      if (Math.abs(wind) > Math.PI * 1.6) return { pts, wind, len };
      return null;
    }
    seg = best;
    fromA = bestFromA;
  }
  return null;
}

function findRing() {
  const R = G.roads;
  const W = G.world;
  if (!R || !R.segments || !W) return null;
  const cd = W.districts ? W.districts.find((d) => d.id === 'central') : null;
  const C = cd && cd.center ? { x: cd.center.x, z: cd.center.z } : { x: 0, z: 0 };
  const cands = [];
  for (const s of R.segments) {
    if (!isRingSeg(s)) continue;
    const m = s.points[s.points.length >> 1];
    const r = Math.hypot(m.x - C.x, m.z - C.z);
    if (r < 650 || r > 2200) continue;
    cands.push({ s, r, m });
  }
  // try segments around the compass, closest to a ~1.2 km ring first
  cands.sort((a, b) => Math.abs(a.r - 1250) - Math.abs(b.r - 1250));
  let best = null;
  for (let i = 0; i < Math.min(40, cands.length); i++) {
    const res = walkRing(cands[i].s, C);
    if (res && res.len > 3500 && res.len < 14000) {
      if (!best || Math.abs(res.len - 7500) < Math.abs(best.len - 7500)) best = res;
      if (best.len > 5000) break;
    }
  }
  if (!best) return null;
  best.C = C;
  return best;
}

// ---------------------------------------------------------------------------------------------
// the line
// ---------------------------------------------------------------------------------------------

function junctionNear(x, z, extra) {
  const R = G.roads;
  const list = R && R.intersections ? R.intersections : [];
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const dx = n.x - x;
    const dz = n.z - z;
    const r = (n.radius || 12) + extra;
    if (dx * dx + dz * dz < r * r) return n;
  }
  return null;
}

function buildLine() {
  const ring = findRing();
  if (!ring) return null;
  let pts = resample(ring.pts, 8, true);
  pts = fillet(pts, 120, { loop: true, step: 6 });
  pts = resample(pts, 6, true);
  // travel direction: counter-clockwise seen from above (platform side = left = outside)
  // (wind < 0 in x/z atan2 space means clockwise on screen; normalise to one direction)
  if (ring.wind > 0) pts.reverse();
  const n = pts.length;
  const W = G.world;
  // deck height: road + H_DECK, over any deck crossing above (+8.5), smoothed, grade ≤ 5 %
  const want = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const road = Number.isFinite(p.y) ? p.y : W.heightAt(p.x, p.z);
    let h = road + H_DECK;
    const top = W.groundAt ? W.groundAt(p.x, p.z, road + 26) : road;
    if (Number.isFinite(top) && top > road + 2.5) h = Math.max(h, top + 8.5);
    want[i] = h;
  }
  const out = new Float32Array(n);
  const win = 10;
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let k = -win; k <= win; k++) m = Math.max(m, want[(i + k + n) % n]);
    out[i] = m;
  }
  for (let pass = 0; pass < 3; pass++) {
    const tmp = Float32Array.from(out);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = -5; k <= 5; k++) s += tmp[(i + k + n) % n];
      out[i] = Math.max(want[i], s / 11);
    }
  }
  const g = 0.05 * 6;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < n * 2; i++) out[i % n] = Math.max(out[i % n], out[(i - 1) % n] - g);
    for (let i = n * 2; i > 0; i--) out[(i - 1) % n] = Math.max(out[(i - 1) % n], out[i % n] - g);
  }
  for (let i = 0; i < n; i++) pts[i].y = out[i];
  const path = new Path3(pts, true);
  const line = { path, pts, stations: [], prof: null, C: ring.C, name: 'ムゲン環状線', color: '#2DE2E6' };
  // stations: evenly spaced, nudged to straight stretches clear of junctions
  const L = path.length;
  const ns = Math.max(4, Math.min(8, Math.round(L / 1200)));
  const names = new Set();
  for (let k = 0; k < ns; k++) {
    const s0 = (L * k) / ns;
    let bs = -1;
    let bScore = -Infinity;
    for (let ds = -260; ds <= 260; ds += 8) {
      const sc = path.norm(s0 + ds);
      let score = -Math.abs(ds) * 0.02;
      // junctions under the platform are fine (it is elevated) but frames / the tower avoid
      // them, so prefer clear stretches; reject only stretches that are mostly junction
      let nj = 0;
      let nu = 0;
      for (let u = -PLAT_LEN / 2 - 6; u <= PLAT_LEN / 2 + 6; u += 6) {
        path.sample(sc + u, _s);
        nu++;
        if (junctionNear(_s.x, _s.z, 4)) nj++;
        score -= Math.abs(path.curvature(sc + u, 8)) * 4000;
      }
      score -= nj * 40;
      if (nj > nu * 0.45) continue;
      if (score > bScore) {
        bScore = score;
        bs = sc;
      }
    }
    if (bs < 0) continue;
    path.sample(bs, _s);
    const dist = W.districtAt ? W.districtAt(_s.x, _s.z) : null;
    let name = (dist ? dist.name : '環状') + '駅';
    if (names.has(name)) {
      const ang = Math.atan2(_s.z - line.C.z, _s.x - line.C.x);
      const dir = ['東', '南', '西', '北'][Math.round(((ang + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 2)) % 4];
      name = (dist ? dist.name : '環状') + dir + '口駅';
    }
    names.add(name);
    const ri = G.roads.roadInfoAt ? G.roads.roadInfoAt(_s.x, _s.z) : null;
    const seg = ri && ri.segment;
    const half = seg ? seg.half || 9 : 9;
    const groundY = Number.isFinite(W.groundAt(_s.x, _s.z)) ? W.groundAt(_s.x, _s.z) : W.heightAt(_s.x, _s.z);
    line.stations.push({
      name, s: bs, x: _s.x, y: _s.y, z: _s.z, yaw: _s.yaw, half, walk: (seg && seg.sidewalkWidth) || 3, groundY, index: line.stations.length,
      stopS: path.norm(bs + TRAIN_LEN / 2 - 1), // where the train front stops
    });
  }
  line.stations.sort((a, b) => a.s - b.s);
  line.stations.forEach((st, i) => (st.index = i));
  line.prof = speedProfile(path, PROF_STEP, V_MAX, 1.0, A_ACC, A_DEC);
  return line;
}

// ---------------------------------------------------------------------------------------------
// static structures (chunk provider)
// ---------------------------------------------------------------------------------------------

/** frames along the path with the LEFT vector (model +X) */
function frameAt(path, s, out) {
  path.sample(s, _s);
  out.x = _s.x;
  out.y = _s.y;
  out.z = _s.z;
  out.rx = Math.cos(_s.yaw);
  out.rz = -Math.sin(_s.yaw);
  out.yaw = _s.yaw;
  return out;
}

const BEAM_PROFILE = [
  { x: 0.45, y: -BEAM_H },
  { x: 0.45, y: -0.08 },
  { x: 0.4, y: 0 },
  { x: -0.4, y: 0 },
  { x: -0.45, y: -0.08 },
  { x: -0.45, y: -BEAM_H },
].reverse();

function pillarSpots(line) {
  // every ~30 m, never inside a junction; lateral offset to the kerb where there is no median
  const out = [];
  const path = line.path;
  const R = G.roads;
  const W = G.world;
  for (let s = 0; s < path.length; s += 30) {
    let ok = -1;
    for (const ds of [0, 6, -6, 12, -12]) {
      path.sample(s + ds, _s);
      if (junctionNear(_s.x, _s.z, 3)) continue;
      if (line.stations.some((st) => Math.abs(path.norm(s + ds - st.s + path.length / 2) - path.length / 2) < PLAT_LEN / 2 + 4)) continue;
      ok = s + ds;
      break;
    }
    if (ok < 0) continue;
    path.sample(ok, _s);
    const ri = R.roadInfoAt ? R.roadInfoAt(_s.x, _s.z) : null;
    const seg = ri && ri.segment;
    let lat = 0;
    if (seg && (seg.median || 0) < 1.1) lat = (seg.half || 6) + 1.1;
    const lx = Math.cos(_s.yaw);
    const lz = -Math.sin(_s.yaw);
    const x = _s.x + lx * lat;
    const z = _s.z + lz * lat;
    const g = W.groundAt ? W.groundAt(x, z) : W.heightAt(x, z);
    out.push({ s: ok, x, z, bx: _s.x, bz: _s.z, top: _s.y - BEAM_H, ground: Number.isFinite(g) ? g : _s.y - H_DECK, yaw: _s.yaw, lat });
  }
  return out;
}

function stationParts(st, path) {
  // platform + canopy + railings + frames + elevator tower, in world space
  const parts = { slabs: [], canopy: [], rails: [], cols: [], tower: null, signs: [] };
  const fy = st.y + CAR.FLOOR; // platform top = car floor
  const s0 = st.s - PLAT_LEN / 2;
  const n = 11;
  const F = { x: 0, y: 0, z: 0, rx: 0, rz: 0, yaw: 0 };
  for (let k = 0; k < n; k++) {
    const a = s0 + (k / n) * PLAT_LEN;
    const b = s0 + ((k + 1) / n) * PLAT_LEN;
    frameAt(path, (a + b) / 2, F);
    const mid = (PLAT_IN + PLAT_OUT) / 2;
    const cx = F.x + F.rx * mid;
    const cz = F.z + F.rz * mid;
    parts.slabs.push({ x: cx, y: fy - 0.25, z: cz, sx: PLAT_OUT - PLAT_IN, sy: 0.5, sz: b - a + 0.05, yaw: F.yaw });
    // railing on the outer edge
    parts.rails.push({ x: F.x + F.rx * (PLAT_OUT - 0.05), y: fy + 0.55, z: F.z + F.rz * (PLAT_OUT - 0.05), sx: 0.08, sy: 1.1, sz: b - a + 0.05, yaw: F.yaw });
    // canopy (over the platform and the car roof edge)
    parts.canopy.push({ x: F.x + F.rx * (mid - 0.6), y: fy + 4.6, z: F.z + F.rz * (mid - 0.6), sx: PLAT_OUT - PLAT_IN + 2.4, sy: 0.18, sz: b - a + 0.05, yaw: F.yaw });
    if (k % 2 === 0) {
      // canopy columns on the outer edge
      parts.cols.push({ x: F.x + F.rx * (PLAT_OUT - 0.4), y: fy + 2.3, z: F.z + F.rz * (PLAT_OUT - 0.4), sx: 0.22, sy: 4.6, sz: 0.22, yaw: F.yaw, col: true });
    }
  }
  // portal frames under the platform: columns on both sidewalks, crossbeam
  for (let k = 0, made = 0; k < 7 && made < 4; k++) {
    frameAt(path, s0 + 6 + k * ((PLAT_LEN - 12) / 6), F);
    if (k % 2 && made >= (k >> 1) + 1) continue; // odd slots only replace skipped even ones
    if (junctionNear(F.x, F.z, 1)) continue;
    made++;
    const lat = st.half + Math.min(1.4, st.walk * 0.45);
    for (const side of [-1, 1]) {
      const x = F.x + F.rx * lat * side;
      const z = F.z + F.rz * lat * side;
      const g = G.world.groundAt ? G.world.groundAt(x, z) : st.groundY;
      const gy = Number.isFinite(g) ? g : st.groundY;
      const top = fy - 0.5;
      parts.cols.push({ x, y: (gy + top) / 2, z, sx: 0.9, sy: top - gy, sz: 0.9, yaw: F.yaw, frame: true });
    }
    parts.slabs.push({ x: F.x + F.rx * 0, y: fy - 0.95, z: F.z, sx: lat * 2 + 0.9, sy: 0.8, sz: 1.0, yaw: F.yaw, beam: true });
  }
  // elevator tower on the platform-side sidewalk, near the platform end
  for (const u of [PLAT_LEN / 2 - 7, -PLAT_LEN / 2 + 7, PLAT_LEN / 2 - 20, -PLAT_LEN / 2 + 20, 0]) {
    frameAt(path, st.s + u, F);
    if (!junctionNear(F.x, F.z, 3)) break;
  }
  const lat = st.half + Math.min(1.6, st.walk * 0.5);
  const tx = F.x + F.rx * lat;
  const tz = F.z + F.rz * lat;
  const g = G.world.groundAt ? G.world.groundAt(tx, tz) : st.groundY;
  const gy = Number.isFinite(g) ? g : st.groundY;
  parts.tower = { x: tx, z: tz, gy, top: fy + 3.2, yaw: F.yaw, px: F.x + F.rx * (PLAT_OUT - 1.4), pz: F.z + F.rz * (PLAT_OUT - 1.4), py: fy };
  // name boards hanging under the canopy (both ends + middle)
  for (const u of [-PLAT_LEN * 0.3, 0, PLAT_LEN * 0.3]) {
    frameAt(path, st.s + u, F);
    const mid = (PLAT_IN + PLAT_OUT) / 2;
    parts.signs.push({ x: F.x + F.rx * mid, y: fy + 3.6, z: F.z + F.rz * mid, yaw: F.yaw + Math.PI / 2 });
  }
  st.parts = parts;
  return parts;
}

function boxCollider(RAPIER, b) {
  const d = RAPIER.ColliderDesc.cuboid(b.sx / 2, b.sy / 2, b.sz / 2);
  return d;
}

// ---------------------------------------------------------------------------------------------
// manager
// ---------------------------------------------------------------------------------------------

export const Rail = {
  line: null,
  stations: [],
  trains: [],
  enabled: false,
  built: false,
  fare: FARE,
  _chunks: new Map(), // chunkKey → {beam:[{s0,s1}], pillars:[], stations:[]}
  _live: new Map(), // chunk.key → {meshes:[], colliders:[]}
  _ents: [],
  _provider: null,

  /** build() — finds the line, prepares chunk data, registers the provider (idempotent) */
  build() {
    if (this.built) return !!this.line;
    this.built = true;
    let line = null;
    try {
      line = buildLine();
    } catch (err) {
      reportError(err, 'transit', 'rail line');
    }
    if (!line) {
      if (G.debug && G.debug.log) G.debug.log('transit', 'rail: no ring line found');
      return false;
    }
    this.line = line;
    this.stations = line.stations;
    // bucket beam pieces / pillars / stations by chunk
    const path = line.path;
    const add = (x, z) => {
      const k = chunkKey(x, z);
      let c = this._chunks.get(k);
      if (!c) this._chunks.set(k, (c = { beam: [], pillars: [], stations: [] }));
      return c;
    };
    const step = 12;
    for (let s = 0; s < path.length; s += step) {
      path.sample(s + step / 2, _s);
      add(_s.x, _s.z).beam.push(s);
    }
    for (const p of pillarSpots(line)) add(p.bx, p.bz).pillars.push(p);
    for (const st of line.stations) {
      stationParts(st, path);
      add(st.x, st.z).stations.push(st);
    }
    // trains: two, evenly spread, starting just after stations
    const nt = line.stations.length >= 6 ? 2 : 1;
    for (let i = 0; i < nt; i++) {
      const st = line.stations[Math.floor((i * line.stations.length) / nt)];
      this.trains.push(this._makeTrain(i, st));
    }
    // streaming provider
    if (G.chunks && G.chunks.registerProvider) {
      this._provider = G.chunks.registerProvider({
        name: 'rail',
        order: 49,
        setLOD: (chunk, lod) => this._chunkLOD(chunk, lod),
        setPhysics: (chunk, active) => this._chunkPhysics(chunk, active),
      });
    }
    return true;
  },

  setEnabled(on) {
    this.enabled = !!on;
    if (on) this.build();
    if (!on) for (const t of this.trains) this._hideTrain(t);
  },

  // ---- static content ------------------------------------------------------------------------

  _chunkLOD(chunk, lod) {
    const key = chunk.cx * 64 + chunk.cz;
    const live = this._live.get(chunk.key);
    if (live) {
      for (const m of live.meshes) {
        if (m.parent) m.parent.remove(m);
        m.geometry.dispose();
      }
      live.meshes.length = 0;
    }
    if (lod < 0 || !this.line) {
      if (live && !live.colliders.length) this._live.delete(chunk.key);
      return;
    }
    const data = this._chunks.get(key);
    if (!data) return;
    const L = live || { meshes: [], colliders: [] };
    this._live.set(chunk.key, L);
    try {
      this._buildChunk(chunk, data, lod, L);
    } catch (err) {
      reportError(err, 'transit', 'rail chunk');
    }
  },

  _buildChunk(chunk, data, lod, L) {
    const path = this.line.path;
    const conc = new GeoBuilder();
    const metal = new GeoBuilder();
    // beam (swept profile) — continuous across chunk borders
    const F = { x: 0, y: 0, z: 0, rx: 0, rz: 0, yaw: 0 };
    for (const s0 of data.beam) {
      const frames = [];
      const k = lod >= 2 ? 1 : 3;
      for (let i = 0; i <= k; i++) {
        const f = frameAt(path, s0 + (12 * i) / k, { x: 0, y: 0, z: 0, rx: 0, rz: 0 });
        frames.push(f);
      }
      conc.sweep(BEAM_PROFILE, frames, { closed: true, uv: 0.25 });
    }
    // pillars (+ cantilever arm when off-centre)
    for (const p of data.pillars) {
      const h = p.top - p.ground;
      if (h < 1) continue;
      if (lod >= 2) {
        conc.box(p.x, p.ground + h / 2, p.z, 1.2, h, 1.2, { yaw: p.yaw, faces: 'xXzZ' });
        continue;
      }
      conc.box(p.x, p.ground + (h - 1.2) / 2, p.z, 1.25, h - 1.2, 1.25, { yaw: p.yaw, faces: 'xXzZY' });
      // flared head
      conc.box(p.x, p.top - 0.6, p.z, 1.9, 1.2, 1.7, { yaw: p.yaw });
      if (p.lat > 0.5) {
        const mx = (p.x + p.bx) / 2;
        const mz = (p.z + p.bz) / 2;
        conc.box(mx, p.top - 0.5, mz, p.lat + 1.6, 1.0, 1.2, { yaw: p.yaw });
      }
    }
    // stations
    for (const st of data.stations) {
      const P = st.parts;
      for (const b of P.slabs) conc.box(b.x, b.y, b.z, b.sx, b.sy, b.sz, { yaw: b.yaw });
      for (const c of P.cols) (c.frame ? conc : metal).box(c.x, c.y, c.z, c.sx, c.sy, c.sz, { yaw: c.yaw });
      if (lod < 2) {
        metal.setColor(0xf2f4f6);
        for (const c of P.canopy) metal.box(c.x, c.y, c.z, c.sx, c.sy, c.sz, { yaw: c.yaw });
        metal.setColor(0x9aa3ad);
        for (const r of P.rails) metal.box(r.x, r.y, r.z, r.sx, r.sy, r.sz, { yaw: r.yaw });
        // platform edge strip (yellow tactile)
        metal.setColor(0xffd23f);
        const fy = st.y + CAR.FLOOR;
        for (let k = 0; k < 6; k++) {
          frameAt(path, st.s - PLAT_LEN / 2 + (k + 0.5) * (PLAT_LEN / 6), F);
          metal.box(F.x + F.rx * (PLAT_IN + 0.45), fy + 0.01, F.z + F.rz * (PLAT_IN + 0.45), 0.3, 0.02, PLAT_LEN / 6, { yaw: F.yaw });
        }
        // elevator tower + bridge to the platform
        const T = P.tower;
        metal.setColor(0xdfe3e8);
        metal.box(T.x, (T.gy + T.top) / 2, T.z, 2.6, T.top - T.gy, 2.6, { yaw: T.yaw });
        metal.setColor(0x2de2e6);
        metal.box(T.x, T.top + 0.2, T.z, 2.7, 0.4, 2.7, { yaw: T.yaw });
        metal.setColor(0x7d8790);
        metal.box((T.x + T.px) / 2, T.py - 0.15, (T.z + T.pz) / 2, Math.hypot(T.x - T.px, T.z - T.pz) + 1, 0.3, 2.2, { yaw: Math.atan2(T.px - T.x, T.pz - T.z) + Math.PI / 2 });
        metal.setColor(0xffffff);
      }
    }
    const concMat = libMat(G, 'concrete', { color: 0xd4d6d8, repeat: 0.25 }, { color: 0xcfd2d5, roughness: 0.85 });
    const metalMat = libMat(G, 'metal_painted', { vertexColors: true }, { color: 0xdddddd, roughness: 0.5, metalness: 0.3, vertexColors: true });
    if (conc.count) {
      const m = new THREE.Mesh(conc.build(false), concMat);
      m.castShadow = lod === 0;
      m.receiveShadow = true;
      m.name = 'trf_rail_struct';
      chunk.group.add(m);
      L.meshes.push(m);
    }
    if (metal.count) {
      const m = new THREE.Mesh(metal.build(true), metalMat);
      m.castShadow = lod === 0;
      m.receiveShadow = true;
      chunk.group.add(m);
      L.meshes.push(m);
    }
    // station name boards (lit)
    if (lod < 2) {
      for (const st of data.stations) {
        let tex = null;
        const n = this.stations.length;
        const prev = this.stations[(st.index - 1 + n) % n];
        const next = this.stations[(st.index + 1) % n];
        try {
          tex = G.textures && G.textures.makeSign ? G.textures.makeSign(st.name + '\n' + prev.name + '|' + next.name, { type: 'station', w: 256, h: 80, bg: 0xfafafa, fg: 0x1a1a1a, accent: 0x18a8b0, lit: true }) : null;
        } catch (_) {
          tex = null;
        }
        const sb = new GeoBuilder();
        for (const sg of st.parts.signs) {
          sb.box(sg.x, sg.y, sg.z, 2.8, 0.875, 0.08, { yaw: sg.yaw, uv: 'fit' });
        }
        const mat = tex ? this._signMat(tex) : libMat(G, 'metal_painted', { color: 0x123a4a });
        const m = new THREE.Mesh(sb.build(false), mat);
        chunk.group.add(m);
        L.meshes.push(m);
      }
    }
  },

  _signMat(tex) {
    if (!this._signMats) this._signMats = new Map();
    let m = this._signMats.get(tex);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.7, roughness: 0.5 });
      this._signMats.set(tex, m);
    }
    return m;
  },

  _chunkPhysics(chunk, active) {
    const key = chunk.cx * 64 + chunk.cz;
    let L = this._live.get(chunk.key);
    if (!active) {
      if (L) {
        for (const c of L.colliders) G.physics.remove(c);
        L.colliders.length = 0;
      }
      return;
    }
    const data = this._chunks.get(key);
    if (!data || !this.line || !G.physics || !G.physics.RAPIER) return;
    if (!L) this._live.set(chunk.key, (L = { meshes: [], colliders: [] }));
    if (L.colliders.length) return;
    const RAPIER = G.physics.RAPIER;
    const path = this.line.path;
    const add = (b) => {
      const c = G.physics.addStatic(boxCollider(RAPIER, b), { pos: { x: b.x, y: b.y, z: b.z }, rot: b.yaw, groups: 'STATIC' });
      if (c) L.colliders.push(c);
    };
    for (const s0 of data.beam) {
      path.sample(s0 + 6, _s);
      add({ x: _s.x, y: _s.y - BEAM_H / 2, z: _s.z, sx: BEAM_W, sy: BEAM_H, sz: 12.4, yaw: _s.yaw });
    }
    for (const p of data.pillars) {
      const h = p.top - p.ground;
      if (h > 1) add({ x: p.x, y: p.ground + h / 2, z: p.z, sx: 1.25, sy: h, sz: 1.25, yaw: p.yaw });
    }
    for (const st of data.stations) {
      const P = st.parts;
      for (const b of P.slabs) add(b);
      for (const c of P.cols) add(c);
      for (const r of P.rails) add(r);
      for (const c of P.canopy) add(c);
      const T = P.tower;
      add({ x: T.x, y: (T.gy + T.top) / 2, z: T.z, sx: 2.6, sy: T.top - T.gy, sz: 2.6, yaw: T.yaw });
      add({ x: (T.x + T.px) / 2, y: T.py - 0.15, z: (T.z + T.pz) / 2, sx: Math.hypot(T.x - T.px, T.z - T.pz) + 1, sy: 0.3, sz: 2.2, yaw: Math.atan2(T.px - T.x, T.pz - T.z) + Math.PI / 2 });
    }
  },

  // ---- trains ----------------------------------------------------------------------------------

  _makeTrain(i, st) {
    const t = {
      id: i,
      s: st ? st.stopS : 0, // front of the train (arc length)
      v: 0,
      state: 'dwell',
      t: st ? DWELL * 0.5 + i * 3 : 0,
      next: st ? (st.index + 1) % this.stations.length : 0,
      at: st || null,
      doors: st ? 1 : 0,
      cars: [],
      group: null,
      leaves: null,
      bodies: false,
      visible: false,
      announced: -1,
      ent: [],
      audio: null,
      lights: [],
      no: 'ムゲン環状線 ' + (i % 2 ? '内回り' : '外回り'),
      speaker: { pos: new THREE.Vector3(), type: 'structure', alive: true, radius: 2 },
    };
    for (let k = 0; k < N_CARS; k++) {
      t.cars.push({ k, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, body: null, doorCols: [], group: null, ent: null, pos: new THREE.Vector3() });
    }
    return t;
  },

  _showTrain(t) {
    if (t.visible || !G.scene) return;
    t.visible = true;
    const root = new THREE.Group();
    root.name = 'trf_monorail';
    for (let k = 0; k < N_CARS; k++) {
      const cab = k === 0 || k === N_CARS - 1;
      const car = createCar(G, cab, k === N_CARS - 1);
      t.cars[k].group = car.group;
      root.add(car.group);
    }
    t.leaves = createDoorLeaves(G, N_CARS);
    root.add(t.leaves);
    G.scene.add(root);
    t.group = root;
    // nav lights: head (white) + tail (red) markers for far viewing
    t.lights.push(NavLights.add(0xfff2d8, 0.9, { day: 0.25 }), NavLights.add(0xff2020, 0.7, { day: 0.2 }));
    t._doorsDirty = true;
  },

  _hideTrain(t) {
    this._bodies(t, false);
    if (!t.visible) return;
    t.visible = false;
    if (t.group) {
      if (t.group.parent) t.group.parent.remove(t.group);
      if (t.leaves) t.leaves.dispose();
    }
    t.group = null;
    t.leaves = null;
    for (const c of t.cars) c.group = null;
    for (const id of t.lights) NavLights.remove(id);
    t.lights.length = 0;
    if (t.audio) {
      t.audio.stop();
      t.audio = null;
    }
  },

  _bodies(t, on) {
    if (on === t.bodies) return;
    t.bodies = on;
    const P = G.physics;
    for (const c of t.cars) {
      if (!on) {
        if (c.body) P.remove(c.body);
        c.body = null;
        c.doorCols.length = 0;
        if (c.ent) {
          G.entities.remove(c.ent);
          c.ent = null;
        }
        continue;
      }
      if (!P || !P.RAPIER) continue;
      const R = P.RAPIER;
      const hl = CAR.LEN / 2;
      const descs = [];
      const box = (x, y, z, sx, sy, sz) => R.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2).setTranslation(x, y, z);
      descs.push(box(0, CAR.FLOOR - 0.12, 0, 2.86, 0.24, CAR.LEN)); // floor
      descs.push(box(0, CAR.ROOF + 0.05, 0, 2.7, 0.2, CAR.LEN)); // roof
      descs.push(box(0, -0.25, 0, 2.9, 1.3, CAR.LEN - 0.4)); // lower body around the beam
      const h = CAR.ROOF - CAR.FLOOR;
      const wy = CAR.FLOOR + h / 2;
      for (const side of [-1, 1]) {
        const x = side * (CAR.HALF_W - 0.04);
        const zs = [-hl, CAR.DOOR_Z[0] - CAR.DOOR_W / 2, CAR.DOOR_Z[0] + CAR.DOOR_W / 2, CAR.DOOR_Z[1] - CAR.DOOR_W / 2, CAR.DOOR_Z[1] + CAR.DOOR_W / 2, hl];
        for (let w = 0; w < zs.length; w += 2) descs.push(box(x, wy, (zs[w] + zs[w + 1]) / 2, 0.1, h, zs[w + 1] - zs[w]));
      }
      // ends: cab fronts closed, gangways open (|x| < 0.5)
      for (const end of [-1, 1]) {
        const z = end * (hl - 0.05);
        const cab = (c.k === 0 && end === 1) || (c.k === N_CARS - 1 && end === -1);
        if (cab) descs.push(box(0, wy, z, 2.8, h, 0.1));
        else {
          descs.push(box(0.97, wy, z, 0.95, h, 0.1));
          descs.push(box(-0.97, wy, z, 0.95, h, 0.1));
          descs.push(box(0, CAR.FLOOR - 0.12, z + end * 0.45, 1.0, 0.24, 1.0)); // gangway plate
        }
      }
      const ent = { type: 'structure', name: 'ムゲン環状線', pos: c.pos, radius: 7.4, alive: true, dynamic: true, train: t, car: c, getInteractions: carInteractions };
      c.ent = ent;
      G.entities.add(ent);
      const rot = this._carRot(c, _r);
      c.body = P.addBody({ type: 'kinematic', pos: { x: c.x, y: c.y, z: c.z }, rot, colliders: descs, groups: 'STATIC', entity: ent });
      ent.body = c.body;
      // door colliders (enabled while the doors are shut)
      c.doorCols.length = 0;
      for (const side of [-1, 1]) {
        for (const dz of CAR.DOOR_Z) {
          const dc = P.addCollider(c.body, box(side * (CAR.HALF_W - 0.04), wy, dz, 0.1, h, CAR.DOOR_W), { groups: 'STATIC', entity: ent });
          c.doorCols.push(dc);
        }
      }
      for (const dc of c.doorCols) dc.setEnabled(t.doors < 0.6);
    }
  },

  _carRot(c, out) {
    _e.set(-c.pitch, c.yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    out.x = _q.x;
    out.y = _q.y;
    out.z = _q.z;
    out.w = _q.w;
    return out;
  },

  /** car poses from the train front position (bogies 4.6 m from the car centre, on the beam) */
  _pose(t) {
    const path = this.line.path;
    for (let k = 0; k < N_CARS; k++) {
      const c = t.cars[k];
      const sc = t.s - CAR.LEN / 2 - k * PITCH;
      path.sample(sc + 4.6, _a);
      path.sample(sc - 4.6, _b);
      c.x = (_a.x + _b.x) / 2;
      c.y = (_a.y + _b.y) / 2;
      c.z = (_a.z + _b.z) / 2;
      c.yaw = Math.atan2(_a.x - _b.x, _a.z - _b.z);
      c.pitch = Math.atan2(_a.y - _b.y, Math.hypot(_a.x - _b.x, _a.z - _b.z));
      c.pos.set(c.x, c.y + 1.6, c.z);
    }
  },

  fixedUpdate(dt) {
    if (!this.enabled || !this.line) return;
    const pp = G.player ? G.player.pos : null;
    for (const t of this.trains) {
      this._sim(t, dt);
      this._pose(t);
      const c0 = t.cars[0];
      const near = pp ? Math.hypot(c0.x - pp.x, c0.z - pp.z) < BODY_R : false;
      this._bodies(t, near);
      if (t.bodies) {
        for (const c of t.cars) {
          if (!c.body) continue;
          _t.x = c.x;
          _t.y = c.y;
          _t.z = c.z;
          c.body.setNextKinematicTranslation(_t);
          c.body.setNextKinematicRotation(this._carRot(c, _r));
        }
      }
    }
  },

  _sim(t, dt) {
    const path = this.line.path;
    const L = path.length;
    const sts = this.stations;
    if (!sts.length) return;
    const next = sts[t.next];
    // distance from the train front to the next stop point
    let ds = next.stopS - t.s;
    ds = ((ds % L) + L) % L;
    if (t.state === 'dwell') {
      t.v = 0;
      t.t += dt;
      const open = t.t > 1.5 && t.t < DWELL - 3;
      t.doors = Math.max(0, Math.min(1, t.doors + (open ? dt : -dt) * 1.3));
      if (t.t > DWELL - 3.6 && !t.closing) {
        t.closing = true;
        this._announce(t, 'ドアが閉まります。ご注意ください。', 2.6);
      }
      if (t.t >= DWELL && t.doors <= 0) {
        t.state = 'run';
        t.t = 0;
        t.closing = false;
        t.at = null;
        this._announce(t, '次は ' + next.name + '、' + next.name + 'です。', 4);
      }
    } else {
      t.doors = Math.max(0, t.doors - dt);
      const vProf = profileAt(this.line.prof, PROF_STEP, t.s);
      // braking curve to the stop
      const vStop = Math.sqrt(Math.max(0, 2 * A_DEC * Math.max(0, ds - 0.3)));
      const vT = Math.min(vProf, vStop + (ds > 0.6 ? 0.6 : 0));
      if (t.v < vT) t.v = Math.min(vT, t.v + A_ACC * dt);
      else t.v = Math.max(vT, t.v - A_DEC * 1.6 * dt);
      const step = Math.min(t.v * dt, ds);
      t.s = path.norm(t.s + step);
      if (ds < 260 && t.announced !== t.next) {
        t.announced = t.next;
        this._announce(t, 'まもなく ' + next.name + '。お出口は左側です。', 4);
      }
      if (ds - step <= 0.02 && t.v < 1.2) {
        t.s = next.stopS;
        t.v = 0;
        t.state = 'dwell';
        t.t = 0;
        t.at = next;
        t.next = (t.next + 1) % sts.length;
        if (G.audio && t.visible) G.audio.play('bell', { pos: t.cars[0].pos, volume: 0.5 });
        G.events.emit('rail:arrive', { train: t, station: next });
      }
    }
  },

  _announce(t, text, sec) {
    const p = G.player;
    const aboard = p && this.riding(t);
    if (aboard && G.ui && G.ui.subtitle) G.ui.subtitle(text, { speaker: t.no, duration: sec });
    else if (t.visible) {
      // speak from the car nearest to the camera
      const cam = G.camera ? G.camera.position : null;
      let best = t.cars[0];
      if (cam) {
        let bd = Infinity;
        for (const c of t.cars) {
          const d = Math.hypot(c.x - cam.x, c.z - cam.z);
          if (d < bd) {
            bd = d;
            best = c;
          }
        }
        if (bd > 120) return;
      }
      t.speaker.pos.set(best.x, best.y + CAR.ROOF + 0.6, best.z);
      bubble(t.speaker, text, sec);
    }
  },

  /** riding(train) → 'inside' | 'roof' | null for the player */
  riding(t) {
    const p = G.player;
    if (!p || p.state !== 'foot') return null;
    for (const c of t.cars) {
      const dx = p.pos.x - c.x;
      const dz = p.pos.z - c.z;
      const lz = dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw);
      const lx = dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw);
      if (Math.abs(lz) > CAR.LEN / 2 + 0.4 || Math.abs(lx) > CAR.HALF_W + 0.2) continue;
      const ly = p.pos.y - c.y;
      if (ly > CAR.ROOF - 0.2 && ly < CAR.ROOF + 1.2) return 'roof';
      if (ly > CAR.FLOOR - 0.3 && ly < CAR.ROOF - 0.3) return 'inside';
    }
    return null;
  },

  /**
   * cabinAt(pos) → the interior box of the car whose cabin holds `pos` (feet height), or null:
   * `{x, y, z, yaw, c, s, x0, x1, z0, z1, floorY, ceilY}` — car frame (origin, yaw, cos / sin as
   * in the interiors' lot frame: lx = dx·c − dz·s, lz = dx·s + dz·c), inner wall faces in car
   * metres and the floor / ceiling heights in world metres. One reused object (read it now).
   * The camera rig keeps a short boom inside it (no lens in the gangway / through the roof).
   */
  cabinAt(pos) {
    if (!pos || !this.trains) return null;
    for (const t of this.trains) {
      if (!t.visible) continue;
      for (const c of t.cars) {
        const dx = pos.x - c.x;
        const dz = pos.z - c.z;
        const sy = Math.sin(c.yaw);
        const cy = Math.cos(c.yaw);
        const lz = dx * sy + dz * cy;
        const lx = dx * cy - dz * sy;
        if (Math.abs(lz) > CAR.LEN / 2 - 0.05 || Math.abs(lx) > CAR.HALF_W) continue;
        const ly = pos.y - c.y;
        if (ly < CAR.FLOOR - 0.3 || ly > CAR.ROOF - 0.3) continue;
        const o = _cabin;
        o.x = c.x;
        o.y = c.y;
        o.z = c.z;
        o.yaw = c.yaw;
        // lot-frame convention of the interiors (lx = dx·c − dz·s): c = cos(yaw), s = sin(yaw)
        o.c = cy;
        o.s = sy;
        o.x0 = -(CAR.HALF_W - 0.09);
        o.x1 = CAR.HALF_W - 0.09;
        o.z0 = -(CAR.LEN / 2 - 0.1);
        o.z1 = CAR.LEN / 2 - 0.1;
        o.floorY = c.y + CAR.FLOOR;
        o.ceilY = c.y + CAR.ROOF - 0.05;
        return o;
      }
    }
    return null;
  },

  update(dt) {
    if (!this.enabled || !this.line) return;
    const cam = G.camera ? G.camera.position : G.player ? G.player.pos : null;
    if (!cam) return;
    for (const t of this.trains) {
      const c0 = t.cars[0];
      const d = Math.hypot(c0.x - cam.x, c0.z - cam.z);
      if (d < VIS_R) this._showTrain(t);
      else if (t.visible) this._hideTrain(t);
      if (!t.visible) continue;
      for (const c of t.cars) {
        if (!c.group) continue;
        c.group.position.set(c.x, c.y, c.z);
        _e.set(-c.pitch, c.yaw, 0, 'YXZ');
        c.group.quaternion.setFromEuler(_e);
      }
      this._doorLeaves(t);
      const cl = t.cars[N_CARS - 1];
      NavLights.set(t.lights[0], c0.x + Math.sin(c0.yaw) * (CAR.LEN / 2 + 0.2), c0.y + 0.8, c0.z + Math.cos(c0.yaw) * (CAR.LEN / 2 + 0.2));
      NavLights.set(t.lights[1], cl.x - Math.sin(cl.yaw) * (CAR.LEN / 2 + 0.2), cl.y + 0.8, cl.z - Math.cos(cl.yaw) * (CAR.LEN / 2 + 0.2));
      // door colliders follow the leaves
      if (t.bodies) {
        const shut = t.doors < 0.5;
        for (const c of t.cars) for (const dc of c.doorCols) if (dc.isEnabled() !== shut) dc.setEnabled(shut);
      }
      // motor hum
      if (d < 220 && G.audio && G.audio.engine) {
        if (!t.audio) t.audio = G.audio.engine('electric');
        if (t.audio) {
          t.audio.setPos && t.audio.setPos(t.cars[1].pos);
          t.audio.update && t.audio.update({ rpm: Math.min(1, t.v / V_MAX) * 0.8 + 0.1, rpmAbs: t.v * 120, load: t.state === 'run' ? 0.5 : 0, speed: t.v, gear: 1, throttle: 0.4 });
        }
      } else if (t.audio) {
        t.audio.stop();
        t.audio = null;
      }
    }
    this._stationEnts();
  },

  _doorLeaves(t) {
    const m = t.leaves;
    if (!m) return;
    let i = 0;
    const open = t.doors;
    for (const c of t.cars) {
      _e.set(-c.pitch, c.yaw, 0, 'YXZ');
      _q.setFromEuler(_e);
      _m4.compose(_v3.set(c.x, c.y, c.z), _q, _sc1);
      const rev = c.k === N_CARS - 1;
      for (const side of [-1, 1]) {
        for (const dz of CAR.DOOR_Z) {
          for (const leaf of [-1, 1]) {
            // only the platform (left, +X) side opens
            const o = side > 0 ? open : 0;
            const z = (rev ? -dz : dz) + leaf * (0.33 + o * 0.62);
            const x = side * (CAR.HALF_W + 0.012 + o * 0.03);
            _m4b.makeTranslation(x, 0, z);
            if (side < 0) _m4b.multiply(_flipX);
            _m4b.premultiply(_m4);
            m.setMatrixAt(i++, _m4b);
          }
        }
      }
    }
    m.instanceMatrix.needsUpdate = true;
  },

  // ---- station access (elevators) ----------------------------------------------------------------

  _stationEnts() {
    const p = G.player;
    if (!p || !G.entities) return;
    for (let i = this._ents.length - 1; i >= 0; i--) {
      const e = this._ents[i];
      if (Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) > 160) {
        G.entities.remove(e);
        this._ents.splice(i, 1);
      }
    }
    for (const st of this.stations) {
      if (Math.hypot(st.x - p.pos.x, st.z - p.pos.z) > 140) continue;
      if (this._ents.some((e) => e.station === st)) continue;
      const T = st.parts.tower;
      const down = { type: 'structure', name: st.name, pos: new THREE.Vector3(T.x, T.gy + 1, T.z), radius: 1.8, alive: true, dynamic: false, station: st, level: 'street', getInteractions: towerInteractions };
      const up = { type: 'structure', name: st.name, pos: new THREE.Vector3(T.px, T.py + 1, T.pz), radius: 1.6, alive: true, dynamic: false, station: st, level: 'platform', getInteractions: towerInteractions };
      G.entities.add(down);
      G.entities.add(up);
      this._ents.push(down, up);
    }
  },

  /** goes up / down a station elevator */
  useTower(st, toPlatform) {
    const p = G.player;
    if (!p || !st) return;
    const T = st.parts.tower;
    const go = () => {
      if (toPlatform) p.teleport(T.px, T.py + 0.1, T.pz, st.yaw + Math.PI);
      else {
        const ox = T.x + Math.sin(T.yaw) * 2.2;
        const oz = T.z + Math.cos(T.yaw) * 2.2;
        p.teleport(ox, NaN, oz, T.yaw);
      }
      if (G.audio) G.audio.play('bell', { volume: 0.4 });
    };
    const f = G.ui && G.ui.fade ? G.ui.fade(true, 0.35) : null;
    if (f && f.then) {
      f.then(() => {
        go();
        G.ui.fade(false, 0.35);
      });
    } else go();
    if (toPlatform && G.ui && G.ui.notify) G.ui.notify(st.name + ' ・ ムゲン環状線', { icon: 'train', sub: '乗車 ¥' + FARE });
  },

  /** board(train, roof) — puts the player inside a car (at the door) or on the roof */
  board(t, roof, car) {
    const p = G.player;
    if (!p || !t) return false;
    const c = car || this.carNear(t, p.pos);
    if (!c) return false;
    if (!roof) {
      const E = G.economy;
      if (E && E.spend && !E.spend(FARE, 'train')) {
        if (G.ui) G.ui.notify('お金が足りません', { type: 'bad', icon: 'yen' });
        return false;
      }
    }
    if (!t.bodies) this._bodies(t, true); // colliders before the teleport (no frame since)
    const fx = Math.sin(c.yaw);
    const fz = Math.cos(c.yaw);
    const y = roof ? c.y + CAR.ROOF + 0.18 : c.y + CAR.FLOOR + 0.05;
    const along = roof ? 0 : CAR.DOOR_Z[0] * (c.k === N_CARS - 1 ? -1 : 1);
    const x = c.x + fx * along;
    const z = c.z + fz * along;
    p.teleport(x, y, z, c.yaw);
    if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
    if (G.stats && G.stats.inc) G.stats.inc(roof ? 'trainSurf' : 'trainRides', 1);
    G.events.emit('rail:board', { train: t, car: c, roof: !!roof });
    return true;
  },

  carNear(t, pos) {
    let best = null;
    let bd = Infinity;
    for (const c of t.cars) {
      const d = Math.hypot(c.x - pos.x, c.z - pos.z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  },

  /** trainNear(pos, r) → nearest train within r (m) of pos */
  trainNear(pos, r) {
    let best = null;
    let bd = r || Infinity;
    for (const t of this.trains) {
      for (const c of t.cars) {
        const d = Math.hypot(c.x - pos.x, c.z - pos.z);
        if (d < bd) {
          bd = d;
          best = t;
        }
      }
    }
    return best;
  },

  /** nearest station to (x, z) */
  stationNear(x, z) {
    let best = null;
    let bd = Infinity;
    for (const st of this.stations) {
      const d = Math.hypot(st.x - x, st.z - z);
      if (d < bd) {
        bd = d;
        best = st;
      }
    }
    return best;
  },

  /** dist along the line from s to the track (for tests) */
  trackDistance(x, z) {
    if (!this.line) return Infinity;
    return this.line.path.nearest(x, z, _near).d;
  },

  clear() {
    for (const t of this.trains) this._hideTrain(t);
    for (const e of this._ents) G.entities && G.entities.remove(e);
    this._ents.length = 0;
  },

  stats() {
    return {
      line: !!this.line, length: this.line ? Math.round(this.line.path.length) : 0, stations: this.stations.length, trains: this.trains.length,
      states: this.trains.map((t) => t.state + ':' + t.v.toFixed(1)), bodies: this.trains.filter((t) => t.bodies).length, visible: this.trains.filter((t) => t.visible).length,
    };
  },
};

const _sc1 = new THREE.Vector3(1, 1, 1);
const _flipX = new THREE.Matrix4().makeScale(-1, 1, 1);

function towerInteractions(player) {
  if (!this._it) {
    const e = this;
    this._it = [{ id: 'rail_tower', label: e.level === 'street' ? 'ホームへ上がる' : '地上へ降りる', icon: 'train', priority: 4, action: () => Rail.useTower(e.station, e.level === 'street') }];
  }
  void player;
  return this._it;
}

function carInteractions(player) {
  const t = this.train;
  const out = this._it || (this._it = []);
  out.length = 0;
  if (!t || !player || player.vehicle || player.state !== 'foot') return out;
  if (!this._items) {
    const e = this;
    this._items = {
      board: { id: 'rail_board', label: '乗車する ¥' + FARE, icon: 'train', priority: 5, action: () => Rail.board(e.train, false, e.car) },
      roof: { id: 'rail_roof', label: '屋根に登る', icon: 'climb', priority: 3, action: () => Rail.board(e.train, true, e.car) },
      off: { id: 'rail_off', label: 'ホームに降りる', icon: 'exit', priority: 5, action: () => Rail.alight(e.train) },
    };
  }
  const where = Rail.riding(t);
  if (t.state === 'dwell') {
    if (!where) {
      out.push(this._items.board);
      out.push(this._items.roof);
    } else out.push(this._items.off);
  }
  return out;
}

Rail.alight = function alight(t) {
  const p = G.player;
  const st = t && t.at;
  if (!p || !st) return false;
  const c = this.carNear(t, p.pos);
  const lx = Math.cos(c.yaw);
  const lz = -Math.sin(c.yaw);
  const x = c.x + lx * (PLAT_IN + 1.4);
  const z = c.z + lz * (PLAT_IN + 1.4);
  p.teleport(x, c.y + CAR.FLOOR + 0.05, z, c.yaw + Math.PI / 2);
  return true;
};
