// MUGEN CITY — activities: races (module `missions`, stage 2).
//
// Street races at every `race_start` POI (type from the road: circuit / sprint / expressway /
// touge / off-road), boat races from harbours, air races and flight school through rings.
// Every course offers two modes from one start marker: レース (3 AI racers in a fair skill tier —
// ルーキー / プロ / エース, no rubber band — with a bet and place prizes) and タイムアタック (solo
// against medal times and the ghost of the best run). Countdown, live positions, lap / split
// timing vs the best run, auto-reset after a flip, results screen.
//
// Courses are built lazily from the road graph (lanes followed from the start along the start
// yaw), sea depth or terrain, so nothing is hard-coded.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, d2, groundY, yen, round100, sfx, toast, pay, spend, reward, medalOf, MEDAL, CORAL, CYAN, GOLD, rnd, fmtMs, fmtDist, playerVehicle, colored, merge, mat } from './act_util.js';
import { raceHud, countdown, splash } from './act_hud.js';
import { makeRing } from './mis_props.js';
import { seaSpot, botMove } from './mis_util.js';

const TAU = Math.PI * 2;
const ROUTE_TYPE = {
  無限環状線: 'expressway', 中央道: 'expressway', 北道: 'expressway',
  無限岳スカイライン: 'touge', 焔島スカイライン: 'touge', 温泉街道: 'touge',
  砂漠街道: 'offroad', 峡谷線: 'offroad', 西浜トレイル: 'offroad',
  無限大通り: 'circuit', 港通り: 'circuit', 浜通り: 'circuit',
};
// vRef: average speed (m/s) of a gold run; laps; length; vehicles
const TYPES = {
  circuit: { label: 'サーキット', icon: 'checkered', laps: 2, len: 1500, vRef: 24, veh: 'sports', ai: ['sports', 'muscle', 'compact', 'sedan'], cls: ['car', 'bike'] },
  sprint: { label: 'スプリント', icon: 'flag', laps: 1, len: 2600, vRef: 29, veh: 'sports', ai: ['sports', 'muscle', 'sedan', 'compact'], cls: ['car', 'bike'] },
  expressway: { label: '高速バトル', icon: 'speed', laps: 1, len: 4200, vRef: 42, veh: 'supercar', ai: ['supercar', 'sports', 'muscle', 'sports'], cls: ['car', 'bike'] },
  touge: { label: '峠ダウンヒル', icon: 'mountain', laps: 1, len: 2400, vRef: 23, veh: 'sports', ai: ['sports', 'compact', 'sports', 'kei_car'], cls: ['car', 'bike'] },
  offroad: { label: 'オフロード', icon: 'mountain', laps: 2, len: 1400, vRef: 17, veh: 'offroad', ai: ['offroad', 'buggy', 'pickup', 'buggy'], cls: ['car', 'bike'] },
  boat: { label: 'ボートレース', icon: 'boat', laps: 2, len: 1500, vRef: 21, veh: 'speedboat', ai: ['speedboat', 'jetski', 'speedboat'], cls: ['boat'] },
  air: { label: 'エアレース', icon: 'plane', laps: 1, len: 4200, vRef: 48, veh: 'prop_plane', cls: ['plane', 'heli'], solo: true },
  school: { label: 'フライトスクール', icon: 'plane', laps: 1, len: 1600, vRef: 40, veh: 'prop_plane', cls: ['plane', 'heli'], solo: true },
};
const TIERS = [
  { id: 'rookie', label: 'ルーキー', skill: [0.32, 0.48], prize: 1, odds: 1.5, sub: '気軽に走れる相手' },
  { id: 'pro', label: 'プロ', skill: [0.55, 0.72], prize: 1.7, odds: 2.2, sub: '本気の走り屋' },
  { id: 'ace', label: 'エース', skill: [0.82, 0.96], prize: 2.8, odds: 3.5, sub: '島最速クラス' },
];
const RIVALS = ['ハヤテ', 'レイカ', 'ゴウ', 'ミナト', 'シズク', 'ダイチ', 'カエデ', 'ジョー', 'アオイ', 'ケンタ', 'ユズ', 'タイガ'];
const RIVAL_COL = ['#e8e8ec', '#1a1c22', '#c8202c', '#2050c8', '#f0c020', '#30a050', '#ff7a1a', '#8a2be2'];
const BETS = [0, 1000, 5000, 20000];

const courses = new Map(); // def id → course
const ghosts = {}; // def id → {dt, n, s: Float32Array-like array [x,y,z,yaw...], t}
const splitsBest = {}; // def id → [t per checkpoint]
const raceDefs = [];

// ---- course building ---------------------------------------------------------------------------------
function laneById(id) {
  const L = G.roads && G.roads.lanes;
  return L ? L[id] || null : null;
}

/** follow the road graph from (x, z) along `yaw` for `length` m, preferring `pref` turns → points */
function followRoad(x, z, yaw, length, spacing, pref, keepName) {
  const R = G.roads;
  if (!R || !R.nearestLane || !R.lanes) return null;
  const near = safe(() => R.nearestLane(x, z, 50), 'nearestLane');
  if (!near || !near.lane) return null;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  // the lane of that segment running along yaw (curb-most lane for overtaking room)
  let lane = null;
  let s = 0;
  const seg = near.lane.segment;
  let bestDot = -2;
  for (const l of R.lanes) {
    const p0 = l.points[0];
    if (l.segment !== seg && (Math.abs(p0.x - x) > l.length + 40 || Math.abs(p0.z - z) > l.length + 40)) continue;
    if (l.traffic === false) continue;
    const q = closestOnLane(l, x, z);
    if (!q || (l.segment !== seg && q.d > 14)) continue;
    const dot = q.dx * fx + q.dz * fz - (l.segment !== seg ? 0.05 : 0);
    if (dot > bestDot + 0.01 || (Math.abs(dot - bestDot) < 0.01 && l.index === 0)) {
      bestDot = dot;
      lane = l;
      s = q.s;
    }
  }
  if (!lane || bestDot < 0.3) return null;
  const name = keepName ? lane.segment && lane.segment.name : null;
  const pts = [];
  let acc = 0;
  let total = 0;
  let px = x;
  let pz = z;
  let guard = 0;
  while (total < length && guard++ < 400) {
    const P = lane.points;
    const cum = lane.cum;
    let k = 1;
    while (k < P.length - 1 && cum && cum[k] < s) k++;
    for (; k < P.length; k++) {
      const q = P[k];
      const d = Math.hypot(q.x - px, q.z - pz);
      acc += d;
      total += d;
      px = q.x;
      pz = q.z;
      if (acc >= spacing) {
        pts.push({ x: q.x, y: q.y, z: q.z });
        acc = 0;
      }
      if (total >= length) break;
    }
    if (total >= length) break;
    // next lane
    let nx = null;
    let bestScore = -1e9;
    const ex = P.length > 1 ? P[P.length - 1].x - P[P.length - 2].x : 0;
    const ez = P.length > 1 ? P[P.length - 1].z - P[P.length - 2].z : 0;
    const el = Math.hypot(ex, ez) || 1;
    for (let i = 0; i < lane.next.length; i++) {
      const n = laneById(lane.next[i]);
      if (!n || n.traffic === false || n.type === 'runway' || n.type === 'taxiway') continue;
      const t = lane.turns ? lane.turns[i] : 'straight';
      if (t === 'uturn') continue;
      const q0 = n.points[0];
      const q1 = n.points[Math.min(n.points.length - 1, 2)];
      const nl = Math.hypot(q1.x - q0.x, q1.z - q0.z) || 1;
      const dot = ((q1.x - q0.x) * ex + (q1.z - q0.z) * ez) / (nl * el);
      let score = dot;
      if (pref === 'left' && t === 'left') score += 1.2;
      if (pref === 'straight' && t === 'straight') score += 0.6;
      if (name && n.segment && n.segment.name === name) score += 1.5;
      if (n.type === lane.type) score += 0.3;
      if (n.type === 'alley' || n.type === 'dirt') score -= pref === 'dirt' ? -0.5 : 0.6;
      if (score > bestScore) {
        bestScore = score;
        nx = n;
      }
    }
    if (!nx) break;
    lane = nx;
    s = 0;
  }
  if (pts.length < 3) return null;
  return { pts, length: total };
}

const _cl = { s: 0, dx: 0, dz: 1, d: 0 };
function closestOnLane(l, x, z) {
  const P = l.points;
  let best = 1e18;
  let acc = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1];
    const b = P[i];
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const L2 = vx * vx + vz * vz || 1;
    let t = ((x - a.x) * vx + (z - a.z) * vz) / L2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = a.x + vx * t - x;
    const qz = a.z + vz * t - z;
    const d = qx * qx + qz * qz;
    const len = Math.sqrt(L2);
    if (d < best) {
      best = d;
      _cl.s = acc + len * t;
      _cl.dx = vx / len;
      _cl.dz = vz / len;
      _cl.d = Math.sqrt(d);
    }
    acc += len;
  }
  return best < 60 * 60 ? _cl : null;
}

function landOk(x, z) {
  const W = G.world;
  if (!W) return false;
  if (W.isWater && W.isWater(x, z)) return false;
  if (W.inBounds && !W.inBounds(x, z)) return false;
  return true;
}

function waterDepth(x, z) {
  const W = G.world;
  if (!W || !W.isWater || !W.isWater(x, z)) return 0;
  const lvl = W.waterLevelAt ? W.waterLevelAt(x, z) : 0;
  return (Number.isFinite(lvl) ? lvl : 0) - W.heightAt(x, z);
}

function loopAround(cx, cz, rx, rz, rot, n, ok, jitter, seed) {
  const pts = [];
  let s = seed || 1;
  const rr = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const j = 1 + (rr() - 0.5) * (jitter || 0);
    const lx = Math.cos(a) * rx * j;
    const lz = Math.sin(a) * rz * j;
    const x = cx + lx * Math.cos(rot) - lz * Math.sin(rot);
    const z = cz + lx * Math.sin(rot) + lz * Math.cos(rot);
    if (!ok(x, z)) return null;
    pts.push({ x, y: 0, z });
  }
  return pts;
}

function segmentOk(a, b, ok) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 25);
  for (let i = 1; i < n; i++) if (!ok(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)) return false;
  return true;
}

function buildCourse(def) {
  const T = TYPES[def.rtype];
  const sp = def.spot;
  let pts = null;
  let length = 0;
  let laps = T.laps;
  let start = { x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw };
  if (def.rtype === 'boat') {
    const deep = (x, z) => waterDepth(x, z) > 2.5;
    const c = seaSpot(sp.x, sp.z, 8, 1400) || { x: sp.x, z: sp.z };
    for (let tries = 0; tries < 10 && !pts; tries++) {
      const k = 1 - tries * 0.08;
      const rot = (def.seed % 628) / 100 + tries * 0.7;
      const cand = loopAround(c.x, c.z, 300 * k, 170 * k, rot, 8, deep, 0.25, def.seed + tries);
      if (cand && cand.every((p, i) => segmentOk(p, cand[(i + 1) % cand.length], deep))) pts = cand;
    }
    if (!pts) return null;
    for (const p of pts) p.y = Math.max(0, G.world.waterLevelAt(p.x, p.z) || 0);
    const a = pts[pts.length - 1];
    const b = pts[0];
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    start = { x: a.x + (b.x - a.x) * 0.55, y: b.y, z: a.z + (b.z - a.z) * 0.55, yaw };
  } else if (def.rtype === 'offroad') {
    const ok = (x, z) => landOk(x, z) && !(G.world.surfaceAt && G.world.surfaceAt(x, z) === 'water');
    const fx = Math.sin(sp.yaw);
    const fz = Math.cos(sp.yaw);
    for (let tries = 0; tries < 8 && !pts; tries++) {
      const r = 260 - tries * 20;
      const cx = sp.x + fx * r * 0.9 + fz * r * 0.2;
      const cz = sp.z + fz * r * 0.9 - fx * r * 0.2;
      const cand = loopAround(cx, cz, r, r * 0.62, sp.yaw + tries * 0.4, 8, ok, 0.3, def.seed + tries);
      if (!cand) continue;
      let maxSlope = 0;
      for (let i = 0; i < cand.length; i++) {
        const p = cand[i];
        const q = cand[(i + 1) % cand.length];
        const dh = Math.abs(groundY(q.x, q.z) - groundY(p.x, p.z));
        maxSlope = Math.max(maxSlope, dh / (Math.hypot(q.x - p.x, q.z - p.z) || 1));
      }
      if (maxSlope < 0.35 && cand.every((p, i) => segmentOk(p, cand[(i + 1) % cand.length], ok))) pts = cand;
    }
    if (!pts) {
      const r = followRoad(sp.x, sp.z, sp.yaw, T.len, 170, 'straight', true);
      if (!r) return null;
      pts = r.pts;
      laps = 1;
    } else {
      // rotate so the course starts at the point nearest the start marker
      let bi = 0;
      for (let i = 1; i < pts.length; i++) if (d2(pts[i], sp) < d2(pts[bi], sp)) bi = i;
      pts = pts.slice(bi + 1).concat(pts.slice(0, bi + 1));
      const last = pts[pts.length - 1];
      start = { x: last.x, y: groundY(last.x, last.z), z: last.z, yaw: Math.atan2(pts[0].x - last.x, pts[0].z - last.z) };
    }
    for (const p of pts) p.y = groundY(p.x, p.z);
  } else if (def.rtype === 'air' || def.rtype === 'school') {
    pts = airRings(def);
    if (!pts) return null;
    const a = pts[0];
    const b = pts[1];
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    start = { x: a.x - Math.sin(yaw) * 260, y: a.y, z: a.z - Math.cos(yaw) * 260, yaw, air: true };
  } else {
    const circuit = def.rtype === 'circuit';
    const r = followRoad(sp.x, sp.z, sp.yaw, circuit ? T.len * 0.5 : T.len, circuit ? 150 : 190, circuit ? 'left' : 'straight', !circuit);
    if (!r) return null;
    pts = r.pts;
    if (circuit) {
      // close the loop back to the start over the road graph
      const e = pts[pts.length - 1];
      const back = G.roads.findPath ? safe(() => G.roads.findPath(e.x, e.z, sp.x, sp.z), 'findPath') : null;
      if (back && back.points && back.points.length > 2 && back.length < T.len * 1.4) {
        let acc = 0;
        for (let i = 1; i < back.points.length; i++) {
          const q0 = back.points[i - 1];
          const q1 = back.points[i];
          acc += Math.hypot(q1.x - q0.x, q1.z - q0.z);
          if (acc >= 150 && i < back.points.length - 2) {
            pts.push({ x: q1.x, y: q1.y, z: q1.z });
            acc = 0;
          }
        }
        pts.push({ x: sp.x + Math.sin(sp.yaw) * 6, y: sp.y, z: sp.z + Math.cos(sp.yaw) * 6 });
      } else {
        const r2 = followRoad(sp.x, sp.z, sp.yaw, TYPES.sprint.len, 190, 'straight', true);
        if (r2) pts = r2.pts;
        laps = 1;
      }
    }
    for (const p of pts) p.y = G.world.groundAt ? G.world.groundAt(p.x, p.z) : groundY(p.x, p.z);
  }
  // segment lengths (from the start for the first one)
  const seg = [];
  let prev = start;
  length = 0;
  for (const p of pts) {
    const l = Math.hypot(p.x - prev.x, p.z - prev.z);
    seg.push(Math.max(1, l));
    length += l;
    prev = p;
  }
  const loopSeg = laps > 1 ? Math.max(1, Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z)) : seg[0];
  length = length + (laps - 1) * (length - seg[0] + loopSeg);
  return { pts, seg, loopSeg, laps, length, start };
}

function airRings(def) {
  const W = G.world;
  const sp = def.spot;
  const n = def.rtype === 'school' ? def.rings || 8 : 12;
  const R = def.rtype === 'school' ? def.radiusM || 420 : 1150;
  const yaw = sp.yaw;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const cx = sp.x + fx * R * 1.1;
  const cz = sp.z + fz * R * 1.1;
  let s = def.seed || 7;
  const rr = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = yaw + Math.PI + (i / n) * TAU * (def.rtype === 'school' ? 0.85 : 1);
    const k = 1 + (rr() - 0.5) * 0.35;
    const x = cx + Math.sin(a) * R * k;
    const z = cz + Math.cos(a) * R * 0.75 * k;
    let top = -1e9;
    for (let j = -1; j <= 1; j++) for (let q = -1; q <= 1; q++) top = Math.max(top, W.heightAt(x + j * 40, z + q * 40));
    const agl = def.alt || 70;
    const y = Math.max(0, top) + agl + rr() * (def.rtype === 'school' ? 10 : 45);
    pts.push({ x, y, z });
  }
  return pts;
}

// ---- visuals: gates, buoys, ghost ---------------------------------------------------------------------
let gateMat = null;
function gates(session, course, kind) {
  if (!gateMat) gateMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.2, emissive: 0xffffff, emissiveIntensity: 0.0 });
  const list = [];
  const pts = course.pts;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[i + 1] || (course.laps > 1 ? pts[0] : null);
    const o = pts[i - 1] || course.start;
    const yaw = q ? Math.atan2(q.x - o.x, q.z - o.z) : Math.atan2(p.x - o.x, p.z - o.z);
    const lx = Math.cos(yaw);
    const lz = -Math.sin(yaw);
    const half = kind === 'boat' ? 11 : 7.5;
    const fin = i === pts.length - 1;
    for (const sgn of [-1, 1]) {
      const x = p.x + lx * half * sgn;
      const z = p.z + lz * half * sgn;
      if (kind === 'boat') {
        const y = p.y;
        list.push(colored(new THREE.SphereGeometry(0.8, 12, 8), sgn > 0 ? 0xff5a1f : 0xf2f2f2, mat(x, y + 0.25, z, 0, 0, 0, 1, 0.9, 1)));
        list.push(colored(new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6), 0x222222, mat(x, y + 1.6, z)));
        list.push(colored(new THREE.BoxGeometry(0.05, 0.6, 0.9), fin ? 0xffffff : sgn > 0 ? 0xff3d71 : 0x2de2e6, mat(x, y + 2.4, z + 0.45, 0, yaw)));
      } else {
        const y = G.world.groundAt ? G.world.groundAt(x, z) : groundY(x, z);
        list.push(colored(new THREE.CylinderGeometry(0.14, 0.18, 4.2, 8), 0x2a2d35, mat(x, y + 2.1, z)));
        const c = fin ? 0xffffff : sgn > 0 ? 0xff3d71 : 0x2de2e6;
        list.push(colored(new THREE.BoxGeometry(0.06, 1.6, 1.1), c, mat(x, y + 3.2, z, 0, yaw)));
        list.push(colored(new THREE.BoxGeometry(0.62, 0.22, 0.62), 0x15171c, mat(x, y + 0.11, z)));
      }
    }
  }
  if (!list.length) return null;
  const geo = merge(list);
  const m = new THREE.Mesh(geo, gateMat);
  m.castShadow = false;
  m.userData.dispose = () => geo.dispose();
  return session.add(m);
}

let ghostGeo = null;
let ghostMat = null;
let ghostEdge = null;
function makeGhost(kind) {
  if (!ghostGeo) {
    const parts = [];
    parts.push(colored(new THREE.BoxGeometry(1.86, 0.62, 4.4, 1, 1, 1), 0xffffff, mat(0, 0.62, 0)));
    parts.push(colored(new THREE.BoxGeometry(1.58, 0.52, 2.1), 0xffffff, mat(0, 1.18, -0.25)));
    for (const [x, z] of [[-0.86, 1.35], [0.86, 1.35], [-0.86, -1.35], [0.86, -1.35]]) parts.push(colored(new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12), 0xffffff, mat(x, 0.34, z, 0, 0, Math.PI / 2)));
    ghostGeo = merge(parts);
    ghostMat = new THREE.MeshBasicMaterial({ color: 0x2de2e6, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    ghostEdge = new THREE.LineBasicMaterial({ color: 0x7ff6ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  }
  const g = new THREE.Group();
  const body = new THREE.Mesh(ghostGeo, ghostMat);
  g.add(body);
  const eg = new THREE.EdgesGeometry(ghostGeo, 30);
  const edges = new THREE.LineSegments(eg, ghostEdge);
  g.add(edges);
  if (kind === 'air') g.scale.set(2.2, 0.6, 1.6);
  if (kind === 'boat') g.scale.set(1.2, 0.8, 1.3);
  g.renderOrder = 6;
  g.userData.dispose = () => eg.dispose();
  return g;
}

// ---- boat AI -------------------------------------------------------------------------------------------------
function advanceCp(r, course, time) {
  r.cp++;
  if (r.cp >= course.pts.length) {
    r.lap++;
    if (r.lap >= course.laps) {
      r.finished = true;
      r.finishT = time;
      r.cp = course.pts.length - 1;
      return;
    }
    r.cp = 0;
  }
}

function boatAi(r) {
  const v = r.vehicle;
  if (!v || v.wrecked || !v.pos || !v.setControls) return;
  if (r.finished) {
    v.setControls({ throttle: 0.12, steer: 0, brake: 0, boost: 0 });
    return;
  }
  const c = r.course.pts[r.cp];
  const dx = c.x - v.pos.x;
  const dz = c.z - v.pos.z;
  let err = Math.atan2(dx, dz) - (Number(v.yaw) || 0);
  while (err > Math.PI) err -= TAU;
  while (err < -Math.PI) err += TAU;
  const steer = Math.max(-1, Math.min(1, -err * 2.2));
  const thr = r.skill * (1 - 0.45 * Math.min(1, Math.abs(err)));
  v.setControls({ throttle: 0.5 + thr * 0.5, steer, brake: 0, boost: r.skill > 0.7 && Math.abs(err) < 0.15 ? 1 : 0 });
}

// Rivals far from the player (beyond the physics radius, where vehicles are held) run on the
// course at a constant pace from their skill only — no rubber band — and are handed back to the
// AI driver when the player is near again.
const FAR = 175;
const NEAR = 140;
function rivalTick(r, dt, d) {
  const v = r.vehicle;
  const course = d.course;
  if (!v || !v.pos || v.wrecked || v.alive === false) return;
  const P = G.player;
  const pp = P.vehicle ? P.vehicle.pos : P.pos;
  const dist = Math.hypot(v.pos.x - pp.x, v.pos.z - pp.z);
  const boat = d.def.rtype === 'boat';
  if (!r.virtual && dist > FAR && !r.finished) {
    r.virtual = true;
    r.vx = v.pos.x;
    r.vz = v.pos.z;
    r.vyaw = Number(v.yaw) || 0;
    if (r.driver && r.driver.detach) safe(() => r.driver.detach(), 'detach');
    r.driver = null;
    if (v.setControls) v.setControls({ throttle: 0, brake: 0, steer: 0, boost: 0 });
    if (v.setMode) safe(() => v.setMode('rail'), 'rail');
  } else if (r.virtual && (dist < NEAR || r.finished)) {
    r.virtual = false;
    if (v.setMode) safe(() => v.setMode('physics'), 'phys');
    if (!boat && !r.finished && G.aiDrivers && G.aiDrivers.attach) {
      const rest = [];
      for (let l = r.lap; l < course.laps; l++) for (let i = l === r.lap ? r.cp : 0; i < course.pts.length; i++) rest.push({ x: course.pts[i].x, z: course.pts[i].z, radius: 16 });
      r.driver = safe(() => G.aiDrivers.attach(v, { mode: 'race', checkpoints: rest, loops: 1, persona: 'racer', speedFactor: 0.86 + r.skill * 0.26, aggression: 0.35 + r.skill * 0.6 }), 'attach');
    }
  }
  if (r.virtual) {
    let move = r.pace * dt;
    let guard = 0;
    while (move > 0 && !r.finished && guard++ < 8) {
      const c = course.pts[r.cp];
      const dx = c.x - r.vx;
      const dz = c.z - r.vz;
      const dd = Math.hypot(dx, dz);
      if (dd <= move) {
        r.vx = c.x;
        r.vz = c.z;
        move -= dd;
        advanceCp(r, course, d.time);
      } else {
        r.vx += (dx / dd) * move;
        r.vz += (dz / dd) * move;
        r.vyaw = Math.atan2(dx, dz);
        move = 0;
      }
    }
    if (v.setRailTransform) safe(() => v.setRailTransform(r.vx, boat ? Math.max(0, G.world.waterLevelAt(r.vx, r.vz) || 0) : NaN, r.vz, r.vyaw, r.pace), 'railT');
    return;
  }
  // physics: own checkpoint tracking (same radius as the AI)
  const c = course.pts[r.cp];
  if (!r.finished && Math.hypot(c.x - v.pos.x, c.z - v.pos.z) < (boat ? 22 : 17)) advanceCp(r, course, d.time);
  if (boat) boatAi(r);
}

// ---- the activity definition shared by every course -----------------------------------------------------
function progressOf(course, lap, idx, x, z) {
  const N = course.pts.length;
  const c = course.pts[Math.min(N - 1, idx)];
  const len = idx === 0 ? (lap > 0 ? course.loopSeg : course.seg[0]) : course.seg[idx];
  const f = 1 - Math.min(1, Math.hypot(c.x - x, c.z - z) / len);
  return lap * N + idx + Math.max(0, f);
}

function placePlayerVehicle(s, def, course, slot) {
  const T = TYPES[def.rtype];
  const P = G.player;
  const st = course.start;
  const back = slot.back;
  const left = slot.left;
  const x = st.x - Math.sin(st.yaw) * back + Math.cos(st.yaw) * left;
  const z = st.z - Math.cos(st.yaw) * back - Math.sin(st.yaw) * left;
  let y = st.air ? st.y : def.rtype === 'boat' ? st.y + 0.3 : (G.world.groundAt ? G.world.groundAt(x, z) : groundY(x, z)) + 0.5;
  let v = playerVehicle();
  const want = s.opts.vehicle || T.veh;
  if (v && T.cls.indexOf(v.def && v.def.class) >= 0 && !v.wrecked && !s.opts.loaner) {
    if (G.chunks && G.chunks.ensureLoadedAround) safe(() => G.chunks.ensureLoadedAround(x, z), 'ensure');
    if (v.setTransform) v.setTransform(x, y, z, st.yaw);
  } else {
    if (P.vehicle && P.exitVehicle) safe(() => P.exitVehicle({ instant: true }), 'exit');
    if (G.chunks && G.chunks.ensureLoadedAround) safe(() => G.chunks.ensureLoadedAround(x, z), 'ensure');
    v = s.vehicle(want, { pos: { x, y, z }, yaw: st.yaw, color: s.opts.color || 0xff3d71 });
    if (!v) return null;
    if (P.enterVehicle) safe(() => P.enterVehicle(v, 0, { instant: true }), 'enter');
  }
  if (v.body && v.body.setLinvel) {
    const sp = st.air ? (v.def && v.def.class === 'heli' ? 8 : v.def && v.def.id === 'jet' ? 90 : 52) : 0;
    safe(() => {
      v.body.setLinvel({ x: Math.sin(st.yaw) * sp, y: 0, z: Math.cos(st.yaw) * sp }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }, 'stopVeh');
  }
  if (v.setEngine) safe(() => v.setEngine(true), 'engine');
  return v;
}

function slotOf(k, wide) {
  return wide ? { back: k * 7.5, left: k % 2 ? -5 : 5 } : { back: k * 8.5, left: 0 };
}

const raceActivity = {
  start(s, opts) {
    const def = s.def;
    const course = courses.get(def.id) || buildCourse(def);
    if (!course) {
      toast('コースを準備できない…', 'bad', 'warning');
      return false;
    }
    courses.set(def.id, course);
    const T = TYPES[def.rtype];
    const mode = T.solo ? 'ta' : opts.mode || 'race';
    const tier = TIERS[Math.max(0, Math.min(2, opts.tier | 0))];
    const d = (s.data = {
      def, course, T, mode, tier, bet: mode === 'race' ? Math.max(0, opts.bet | 0) : 0,
      phase: 'count', t: 0, cd: 3.4, lap: 0, i: 0, time: 0, place: 1, rivals: [], splits: [], finished: false,
      samples: [], sampleT: 0, sampleDt: course.length / T.vRef > 150 ? 0.4 : 0.25, ghost: null, offT: 0, offShown: 0, flipT: 0, lastBeep: 4,
      lastCp: { x: course.start.x, y: course.start.y, z: course.start.z, yaw: course.start.yaw }, vehicle: null, policeIgnored: false,
      state: () => ({ phase: d.phase, mode: d.mode, lap: d.lap, cp: d.i, cps: course.pts.length, laps: course.laps, place: d.place, total: d.rivals.length + 1, time: d.time, rivals: d.rivals.length, finished: d.finished, length: course.length }),
    });
    if (d.bet > 0 && !spend(d.bet, 'race_bet')) {
      toast('賭け金が足りない', 'bad', 'yen');
      d.bet = 0;
    }
    if (G.traffic && G.traffic.clearNear) safe(() => G.traffic.clearNear(course.start, 70), 'clearNear');
    const P = G.player;
    const slots = mode === 'race' ? 3 : 0;
    d.vehicle = placePlayerVehicle(s, def, course, slotOf(slots, def.rtype === 'boat'));
    if (!d.vehicle) {
      toast('マシンを用意できない…', 'bad', 'warning');
      return false;
    }
    if (G.police && G.police.setIgnorePlayer && !(G.police.level > 0)) {
      safe(() => G.police.setIgnorePlayer(true), 'ignore');
      d.policeIgnored = true;
    }
    // rivals
    if (mode === 'race') {
      const names = RIVALS.slice().sort(() => Math.random() - 0.5);
      for (let k = 0; k < 3; k++) {
        const sl = slotOf(k, def.rtype === 'boat');
        const st = course.start;
        const x = st.x - Math.sin(st.yaw) * sl.back + Math.cos(st.yaw) * sl.left;
        const z = st.z - Math.cos(st.yaw) * sl.back - Math.sin(st.yaw) * sl.left;
        const skill = rnd(tier.skill[0], tier.skill[1]);
        const id = T.ai[k % T.ai.length];
        const color = RIVAL_COL[(k * 3 + def.seed) % RIVAL_COL.length];
        const r = { name: names[k], skill, cp: 0, lap: 0, finished: false, finishT: 0, vehicle: null, racer: null, driver: null, course, virtual: false, vx: 0, vz: 0, vyaw: 0, pace: T.vRef * (0.72 + 0.34 * skill), prog: 0 };
        if (def.rtype === 'boat') {
          const v = s.vehicle(id, { pos: { x, y: st.y + 0.3, z }, yaw: st.yaw, color });
          if (v) {
            r.vehicle = v;
            if (v.setEngine) safe(() => v.setEngine(true), 'engine');
            if (G.npcs && G.npcs.spawn) s.npc({ inVehicle: v, seat: 0, behavior: 'drive' });
          }
        } else if (G.traffic && G.traffic.spawnRacer) {
          const route = course.pts.map((p) => ({ x: p.x, z: p.z, radius: 16 }));
          const racer = safe(() => G.traffic.spawnRacer(id, route, skill, { loops: course.laps, pos: { x, y: (G.world.groundAt ? G.world.groundAt(x, z) : groundY(x, z)) + 0.4, z }, yaw: st.yaw, color, occupants: true }), 'spawnRacer');
          if (racer && racer.vehicle) {
            r.racer = racer;
            r.driver = racer.driver || racer.vehicle.ai || null;
            r.vehicle = s.adoptVehicle(racer.vehicle);
            s.defer(() => safe(() => racer.remove && racer.remove(), 'racerRemove'));
          }
        }
        if (r.vehicle) {
          if (r.vehicle.setMode) safe(() => r.vehicle.setMode('frozen'), 'freeze');
          s.blip({ id: 'actrival' + k, entity: r.vehicle, icon: 'car', color: '#FF3D71', label: r.name, scale: 0.8 });
          d.rivals.push(r);
        }
      }
    }
    // ghost of the best run
    const gh = ghosts[def.id];
    if (gh && mode === 'ta' && s.opts.ghost !== false) {
      d.ghost = { data: gh, obj: s.add(makeGhost(def.rtype === 'air' || def.rtype === 'school' ? 'air' : def.rtype === 'boat' ? 'boat' : 'car')) };
    }
    // course dressing
    if (def.rtype === 'air' || def.rtype === 'school') {
      d.rings = course.pts.map((p, i) => {
        const q = course.pts[i + 1] || p;
        const o = course.pts[i - 1] || course.start;
        const ring = makeRing(p, Math.atan2(q.x - o.x, q.z - o.z), def.ringR || 14, { next: i === 0 });
        s.defer(() => ring.dispose());
        return ring;
      });
    } else gates(s, course, def.rtype === 'boat' ? 'boat' : 'road');
    // freeze the player's machine for the countdown
    if (P.setControlEnabled) safe(() => P.setControlEnabled(false), 'ctl');
    s.defer(() => {
      if (P.setControlEnabled) safe(() => P.setControlEnabled(true), 'ctl');
      if (d.policeIgnored && G.police && G.police.setIgnorePlayer) safe(() => G.police.setIgnorePlayer(false), 'unignore');
    });
    raceHud.show(def.name);
    raceHud.set({ place: mode === 'race' ? d.rivals.length + 1 : 1, total: d.rivals.length + 1, lap: 1, laps: course.laps, time: 0, best: activitiesRec(def.id), gap: null, progress: 0, cps: course.pts.length });
    if (G.ui && G.ui.banner) G.ui.banner(def.name, fmtDist(course.length) + (course.laps > 1 ? ' ・ ' + course.laps + '周' : '') + (d.bet ? ' ・ 賭け ' + yen(d.bet) : ''), { style: 'activity', kicker: mode === 'race' ? 'レース ・ ' + tier.label : 'タイムアタック', duration: 2.6 });
    showCp(s);
    return true;
  },

  update(s, dt) {
    const d = s.data;
    const course = d.course;
    const P = G.player;
    d.t += dt;
    if (d.phase === 'count') {
      d.cd -= dt;
      const pv = d.vehicle;
      if (pv && !course.start.air && pv.setControls) pv.setControls({ throttle: 0, brake: 1, handbrake: 1, steer: 0 });
      const n = Math.ceil(d.cd - 0.4);
      if (n !== d.lastBeep && n >= 0 && d.cd < 3.4) {
        d.lastBeep = n;
        if (n > 0) {
          countdown(String(n), d.mode === 'race' ? d.tier.label + 'クラス' : 'タイムアタック');
          sfx('ui_tap', { volume: 0.9, pitch: 0.8 });
        }
      }
      if (d.cd <= 0.4) {
        d.phase = 'race';
        countdown('GO!', null, true);
        sfx('bell', { volume: 0.9, pitch: 1.5 });
        if (P.setControlEnabled) safe(() => P.setControlEnabled(true), 'ctl');
        if (d.vehicle && d.vehicle.setControls) d.vehicle.setControls({ brake: 0, handbrake: 0 });
        for (const r of d.rivals) if (r.vehicle && r.vehicle.setMode) safe(() => r.vehicle.setMode('physics'), 'unfreezeR');
        d.goT = d.t;
      }
      return undefined;
    }
    if (d.t - (d.goT || 0) > 1.1 && d.t - (d.goT || 0) < 1.3) countdown(null);
    d.time += dt;
    // vehicle checks
    const v = P.vehicle;
    if (!v || v !== d.vehicle) {
      d.offT += dt;
      if (d.offT > 10) return { failed: true, reason: 'マシンを降りた' };
      // out of the race machine: a 'マシンに戻れ' banner + a centre countdown of the 10 s grace
      const left = Math.ceil(10 - d.offT);
      if (left !== d.offShown && left > 0) {
        if (!d.offShown && G.ui && G.ui.banner) safe(() => G.ui.banner('マシンに戻れ', null, { style: 'fail', kicker: 'レース', duration: Math.max(1, 10 - d.offT) }), 'offBanner');
        d.offShown = left;
        countdown(String(left), 'あと ' + left + ' 秒で失格');
        sfx('ui_tap', { volume: 0.7, pitch: 0.7 });
      }
    } else {
      d.offT = 0;
      if (d.offShown) {
        d.offShown = 0;
        countdown(null);
        if (G.ui && G.ui.banner) safe(() => G.ui.banner(null), 'offBanner');
      }
    }
    if (d.vehicle && (d.vehicle.wrecked || d.vehicle.alive === false)) return { failed: true, reason: 'マシンが大破した' };
    if (v && v === d.vehicle && (v.upsideDown || (v.inWater && d.def.rtype !== 'boat' && v.def.class !== 'boat')) && Math.abs(v.speed || 0) < 3) {
      d.flipT += dt;
      if (d.flipT > 2.5) {
        d.flipT = 0;
        resetToCp(d);
      }
    } else d.flipT = 0;
    // checkpoints
    const pos = v ? v.pos : P.pos;
    const c = course.pts[d.i];
    const air = d.def.rtype === 'air' || d.def.rtype === 'school';
    const R = air ? (d.def.ringR || 14) * 1.2 : d.def.rtype === 'boat' ? 24 : 16;
    const dist = air ? Math.hypot(pos.x - c.x, pos.y - c.y, pos.z - c.z) : Math.hypot(pos.x - c.x, pos.z - c.z);
    if (dist < R) {
      if (d.rings && d.rings[d.i]) d.rings[d.i].group.visible = course.laps > 1;
      d.lastCp = { x: c.x, y: c.y, z: c.z, yaw: v ? v.yaw : P.yaw };
      const k = d.lap * course.pts.length + d.i;
      d.splits[k] = d.time;
      const best = splitsBest[d.def.id];
      if (best && Number.isFinite(best[k])) {
        const gap = d.time - best[k];
        raceHud.set({ gap });
      }
      d.i++;
      sfx('ui_tap', { volume: 0.8, pitch: 1.5 });
      if (d.i >= course.pts.length) {
        d.lap++;
        if (d.lap >= course.laps) return finishRace(s);
        d.i = 0;
        splash('LAP ' + (d.lap + 1) + '/' + course.laps, fmtMs(d.time), CYAN);
        if (d.lap === course.laps - 1) splash('ファイナルラップ', fmtMs(d.time), CORAL);
        if (d.rings) for (const r of d.rings) r.group.visible = true;
      }
      showCp(s);
    }
    // rivals
    if (d.rivals.length) {
      const mine = progressOf(course, d.lap, d.i, pos.x, pos.z);
      let place = 1;
      for (const r of d.rivals) {
        rivalTick(r, dt, d);
        const rv = r.vehicle;
        const rx = r.virtual ? r.vx : rv && rv.pos ? rv.pos.x : 0;
        const rz = r.virtual ? r.vz : rv && rv.pos ? rv.pos.z : 0;
        r.prog = r.finished ? 1e6 - r.finishT : rv && rv.pos && !rv.wrecked ? progressOf(course, r.lap, r.cp, rx, rz) : -1;
        if (r.prog > mine) place++;
      }
      d.place = place;
    }
    // ghost replay + recording
    d.sampleT -= dt;
    if (d.sampleT <= 0 && d.samples.length < 4000) {
      d.sampleT += d.sampleDt;
      d.samples.push(Math.round(pos.x * 10) / 10, Math.round(pos.y * 10) / 10, Math.round(pos.z * 10) / 10, Math.round((v ? v.yaw : P.yaw) * 100) / 100);
    }
    if (d.ghost) ghostAt(d.ghost, d.time);
    // HUD
    const total = course.pts.length * course.laps;
    raceHud.set({ place: d.mode === 'race' ? d.place : d.i + 1, total: d.mode === 'race' ? d.rivals.length + 1 : 0, cps: course.pts.length, lap: Math.min(course.laps, d.lap + 1), laps: course.laps, time: d.time, progress: (d.lap * course.pts.length + d.i) / total });
    if (d.time > Math.max(240, (course.length / d.T.vRef) * 3.2)) return { failed: true, reason: '時間切れ' };
    return undefined;
  },

  end(s, res) {
    const d = s.data;
    if (!d || !d.def) return;
    raceHud.hide();
    countdown(null);
    if (!res || res.quiet) return;
    const sys = G.activities;
    if (res.failed) {
      if (d.bet) toast('賭け金 ' + yen(d.bet) + ' を失った', 'bad', 'yen');
      if (sys && sys.results && G.ui && G.ui.result) {
        const pr = safe(() => G.ui.result({ kicker: d.T.label, title: d.def.name, sub: res.reason || 'リタイア', style: 'fail', stats: [{ label: 'タイム', value: fmtMs(d.time) }], buttons: [{ label: 'もう一度', icon: 'retry', style: 'primary' }, { label: '閉じる', style: 'glass' }] }), 'result');
        if (pr && pr.then) pr.then((i) => i === 0 && retry(d));
      }
      return;
    }
    if (sys && sys.results && G.ui && G.ui.result) {
      const stats = [{ label: d.mode === 'race' ? '順位' : 'メダル', value: d.mode === 'race' ? d.place + '位 / ' + (d.rivals.length + 1) : res.medal ? MEDAL[res.medal] : 'なし' }, { label: 'タイム', value: fmtMs(d.time) }, { label: 'ベスト', value: fmtMs(res.best) }];
      if (d.bet) stats.push({ label: '賭け', value: res.betWon ? '+' + yen(res.betWon) : '-' + yen(d.bet) });
      const rewards = res.money ? [{ money: res.money }] : [];
      const sub = d.mode === 'race' ? res.standings : res.improved ? '自己ベスト更新!' : 'ゴースト ' + (ghosts[d.def.id] ? '保存済み' : '—');
      const pr = safe(() => G.ui.result({ kicker: d.T.label + (d.mode === 'race' ? ' ・ ' + d.tier.label : ' ・ タイムアタック'), title: d.mode === 'race' ? (d.place === 1 ? '優勝!' : d.place + '位') : d.def.name, sub, style: d.place === 1 || d.mode === 'ta' ? 'pass' : 'fail', rank: res.medal ? ['', 'C', 'B', 'A'][res.medal] : undefined, stats, rewards, buttons: [{ label: 'もう一度', icon: 'retry', style: 'primary' }, { label: '閉じる', style: 'glass' }] }), 'result');
      if (pr && pr.then) pr.then((i) => i === 0 && retry(d));
    }
  },

  bot(s) {
    const d = s.data;
    if (!d || d.phase !== 'race') return;
    const c = d.course.pts[d.i];
    const n = d.course.pts[d.i + 1] || d.course.pts[0];
    const air = d.def.rtype === 'air' || d.def.rtype === 'school';
    botMove(c.x, c.z, { y: air ? c.y : d.def.rtype === 'boat' ? 0.4 : undefined, yaw: Math.atan2(n.x - c.x, n.z - c.z) });
  },
};

function activitiesRec(id) {
  const r = G.activities && G.activities.record(id);
  return r && Number.isFinite(r.best) ? r.best : null;
}

function showCp(s) {
  const d = s.data;
  const course = d.course;
  const c = course.pts[d.i];
  const lastLap = d.lap >= course.laps - 1;
  const fin = lastLap && d.i === course.pts.length - 1;
  const air = d.def.rtype === 'air' || d.def.rtype === 'school';
  if (d.rings) d.rings.forEach((r, k) => r.setNext(k === d.i));
  s.dest(air ? null : c, { label: fin ? 'ゴール' : 'CP ' + (d.i + 1), radius: d.def.rtype === 'boat' ? 14 : 9, icon: fin ? 'flag' : 'checkered', color: fin ? GOLD : CORAL });
  if (air) s.marker({ id: 'actcp', pos: { x: c.x, y: c.y, z: c.z }, icon: fin ? 'flag' : 'checkered', color: CORAL, label: fin ? 'ゴール' : '', beam: false, distance: true });
  const n = course.pts[d.i + 1] || (lastLap ? null : course.pts[0]);
  if (n) s.marker({ id: 'actcpn', pos: { x: n.x, y: n.y + (air ? 0 : 1.5), z: n.z }, icon: 'checkered', color: CYAN, label: '', beam: false, distance: false });
  else s.unmark('actcpn');
}

function resetToCp(d) {
  const c = d.lastCp;
  const v = d.vehicle;
  if (!v || !v.setTransform) return;
  const air = d.def.rtype === 'air' || d.def.rtype === 'school';
  const y = air ? c.y : d.def.rtype === 'boat' ? 0.4 : (G.world.groundAt ? G.world.groundAt(c.x, c.z) : groundY(c.x, c.z)) + 0.7;
  safe(() => {
    v.setTransform(c.x, y, c.z, c.yaw);
    if (v.body) {
      const sp = air ? 45 : 0;
      v.body.setLinvel({ x: Math.sin(c.yaw) * sp, y: 0, z: Math.cos(c.yaw) * sp }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }, 'reset');
  splash('リセット', 'チェックポイントへ戻った', CYAN);
}

const _gq = new THREE.Vector3();
function ghostAt(g, t) {
  const D = g.data;
  const s = D.s;
  const n = s.length / 4;
  if (!n) return;
  const f = t / D.dt;
  const i = Math.min(n - 1, Math.floor(f));
  const j = Math.min(n - 1, i + 1);
  const a = f - i;
  const o = g.obj;
  if (i >= n - 1 && t > D.t + 2) {
    o.visible = false;
    return;
  }
  o.visible = true;
  _gq.set(s[i * 4] + (s[j * 4] - s[i * 4]) * a, s[i * 4 + 1] + (s[j * 4 + 1] - s[i * 4 + 1]) * a, s[i * 4 + 2] + (s[j * 4 + 2] - s[i * 4 + 2]) * a);
  o.position.copy(_gq);
  let dy = s[j * 4 + 3] - s[i * 4 + 3];
  while (dy > Math.PI) dy -= TAU;
  while (dy < -Math.PI) dy += TAU;
  o.rotation.y = s[i * 4 + 3] + dy * a;
}

function finishRace(s) {
  const d = s.data;
  const def = d.def;
  const sys = G.activities;
  d.finished = true;
  d.phase = 'done';
  const T = d.T;
  const time = d.time;
  // place: finished rivals ahead + estimate for the rest
  let place = 1;
  for (const r of d.rivals) if (r.finished && r.finishT && r.finishT < time) place++;
  d.place = place;
  // standings
  const rows = [{ name: 'あなた', t: time, me: true }];
  for (const r of d.rivals) rows.push({ name: r.name, t: r.finished ? r.finishT : null, prog: r.prog });
  rows.sort((a, b) => (a.t !== null && b.t !== null ? a.t - b.t : a.t !== null ? -1 : b.t !== null ? 1 : (b.prog || 0) - (a.prog || 0)));
  // segments (G.ui.result renders each unbroken): never a lone dash on its own line
  const standings = rows.map((r, k) => k + 1 + '. ' + r.name + (r.t !== null ? ' ' + fmtMs(r.t) : ' 走行中'));
  // medal: by time (gold = vRef pace) or by place
  const goldT = d.course.length / T.vRef;
  const th = [goldT, goldT / 0.82, goldT / 0.66];
  let medal = medalOf(time, th, true);
  if (d.mode === 'race') medal = Math.max(medal >= 1 && place === 1 ? medal : 0, place <= 3 ? 4 - place : 0);
  const prev = sys ? sys.record(def.id) : null;
  const prevMedal = prev ? prev.medal : 0;
  const rec = sys ? sys.setRecord(def.id, time, medal, { win: d.mode === 'race' && place === 1 }) : { improved: true };
  // money
  const minutes = Math.max(1, d.course.length / T.vRef / 60 + 0.5);
  const base = reward(minutes, def.rtype === 'expressway' || def.rtype === 'touge' ? 0.4 : 0.25);
  let money = 0;
  let betWon = 0;
  if (d.mode === 'race') {
    money = round100(base * d.tier.prize * [0, 1, 0.45, 0.2, 0][place]);
    if (d.bet && place === 1) betWon = round100(d.bet * d.tier.odds);
  } else {
    money = medal > prevMedal ? round100(base * [0, 0.35, 0.65, 1][medal]) : medal ? round100(base * 0.08) : 0;
  }
  pay(money + betWon, 'race');
  // ghost / splits of a new best run
  if (rec.improved) {
    ghosts[def.id] = { dt: d.sampleDt, t: time, s: d.samples.slice() };
    splitsBest[def.id] = d.splits.slice();
    trimGhosts(def.id);
  }
  splash(d.mode === 'race' ? (place === 1 ? '優勝!' : place + '位') : 'ゴール!', fmtMs(time), place === 1 ? GOLD : CYAN);
  sfx(place === 1 ? 'mission_pass' : 'bell', { volume: 0.8 });
  if (place === 1 && d.mode === 'race' && G.news && G.news.auto) safe(() => G.news.auto('race', { name: def.name, area: def.area }), 'news');
  G.events.emit('activity:race', { id: def.id, place, time, mode: d.mode, tier: d.tier.id });
  return { place, time, medal, money, betWon, best: (sys && sys.record(def.id) || {}).best, improved: rec.improved, standings };
}

const ghostOrder = [];
function trimGhosts(id) {
  const i = ghostOrder.indexOf(id);
  if (i >= 0) ghostOrder.splice(i, 1);
  ghostOrder.push(id);
  while (ghostOrder.length > 10) delete ghosts[ghostOrder.shift()];
}

function retry(d) {
  const sys = G.activities;
  if (!sys) return;
  const o = { mode: d.mode, tier: TIERS.indexOf(d.tier), bet: d.bet, ghost: true };
  sys.travelTo(d.def);
  setTimeout(() => sys.start(d.def.id, o), 900);
}

// ---- offer dialog (mode, tier, bet) ----------------------------------------------------------------------
async function offer(def) {
  const UI = G.ui;
  if (!UI || !UI.dialog) return { mode: 'race' };
  const T = TYPES[def.rtype];
  const course = courses.get(def.id) || buildCourse(def);
  if (course) courses.set(def.id, course);
  const rec = G.activities.record(def.id);
  const info = T.label + (course ? ' ・ ' + fmtDist(course.length) + (course.laps > 1 ? ' × ' + course.laps + '周' : '') : '') + (rec && Number.isFinite(rec.best) ? ' ・ ベスト ' + fmtMs(rec.best) : '');
  if (T.solo) {
    const i = await UI.dialog({ title: def.name, speaker: T.label, icon: T.icon, color: CYAN, text: (def.desc || 'リングを順番にくぐれ。') + '\n' + info, choices: [{ label: '挑戦する', icon: 'flag', style: 'primary' }, { label: 'やめる', style: 'glass' }] });
    return i === 0 ? { mode: 'ta', ghost: true } : false;
  }
  const m = await UI.dialog({ title: def.name, speaker: '走り屋', icon: T.icon, color: CORAL, text: '今夜の相手を探してるのか? ' + info, choices: [{ label: 'レース', sub: 'AI 3台と勝負・賭けもできる', icon: 'flag', style: 'primary' }, { label: 'タイムアタック', sub: ghosts[def.id] ? 'ベストのゴーストと走る' : 'メダルタイムに挑む', icon: 'clock' }, { label: 'やめる', style: 'glass' }] });
  if (m === 1) return { mode: 'ta', ghost: true };
  if (m !== 0) return false;
  const t = await UI.dialog({ title: 'クラスを選ぶ', speaker: '走り屋', icon: 'flag', color: CORAL, text: '相手のレベルは? 強い相手ほど賞金も上がる。', choices: TIERS.map((x) => ({ label: x.label, sub: x.sub + ' ・ 優勝 ' + yen(round100(reward(Math.max(1, (course ? course.length : T.len) / T.vRef / 60 + 0.5), 0.3) * x.prize)) })).concat([{ label: 'やめる', style: 'glass' }]) });
  if (t < 0 || t > 2) return false;
  const money = (G.economy && G.economy.money) || 0;
  const b = await UI.dialog({ title: '賭け', speaker: '走り屋', icon: 'yen', color: GOLD, text: '賭けるか? 勝てば ×' + TIERS[t].odds + '。', choices: BETS.map((x) => ({ label: x ? yen(x) : '賭けない', disabled: x > money, sub: x ? '勝てば ' + yen(round100(x * TIERS[t].odds)) : '' })) });
  return { mode: 'race', tier: t, bet: BETS[Math.max(0, b)] || 0 };
}

// ---- registration -------------------------------------------------------------------------------------------
function poiList(type) {
  const W = G.world;
  return W && W.pois ? W.pois.filter((p) => p.type === type) : [];
}

function districtName(x, z) {
  const d = G.world && G.world.districtAt ? safe(() => G.world.districtAt(x, z), 'district') : null;
  return d && d.name ? d.name : '無限島';
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000 + 1;
}

function addDef(sys, o) {
  const T = TYPES[o.rtype];
  const def = Object.assign({
    cat: 'race', type: 'race', icon: T.icon, color: o.rtype === 'air' || o.rtype === 'school' ? CYAN : CORAL, typeLabel: T.label, lower: true,
    offer: () => offer(def), start: raceActivity.start, update: raceActivity.update, end: raceActivity.end, bot: raceActivity.bot,
    canStart() {
      const p = G.player;
      if (p && p.state === 'dead') return 'いまは無理だ';
      return null;
    },
  }, o);
  if (!def.desc) def.desc = T.label + 'のコース。' + (T.solo ? 'リングを順番にくぐってタイムを競う。' : 'AI 3台とのレース(クラスと賭け金を選べる)か、ゴーストとのタイムアタック。');
  sys.register(def);
  raceDefs.push(def);
  return def;
}

export const race = {
  name: 'race',
  types: TYPES,
  tiers: TIERS,
  courses,
  ghosts,
  defs: raceDefs,
  buildCourse,
  followRoad,

  start(sys) {
    raceDefs.length = 0;
    if (G.news && G.news.addKind) {
      G.news.addKind('race', 'sports', ['{name}で非公式レース、謎のドライバーが優勝をさらう', '{area}の走り屋たち「今夜の主役は新顔だった」', '{name}に爆音、優勝者は名乗らず去る', '{area}でストリートレース。警察「見ていない、見ていないぞ」']);
    }
    // street races on the great roads
    for (const p of poiList('race_start')) {
      const route = (p.data && p.data.route) || '';
      const rtype = ROUTE_TYPE[route] || 'sprint';
      addDef(sys, { id: 'race_' + p.id, name: route ? route + ' ' + TYPES[rtype].label : p.name, rtype, poi: p.id, seed: hashStr(String(p.id)), area: districtName(p.x, p.z), spot: { x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, radius: 7, label: 'レースに参加', show: 170 } });
    }
    // boat races from harbours with open water nearby
    let nb = 0;
    for (const type of ['marina', 'boat_dock', 'pier']) {
      for (const p of poiList(type)) {
        if (nb >= 3) break;
        const sea = seaSpot(p.x, p.z, 8, 700);
        if (!sea) continue;
        nb++;
        const yaw = Math.atan2(sea.x - p.x, sea.z - p.z);
        addDef(sys, { id: 'boat_' + p.id, name: districtName(p.x, p.z) + ' ボートレース', rtype: 'boat', poi: p.id, seed: hashStr('b' + p.id), area: districtName(p.x, p.z), spot: { x: p.x, y: p.y, z: p.z, yaw, radius: 6, label: 'ボートレースに参加', show: 150, vehicleOk: false } });
      }
    }
    // air races + flight school from the airport / hangars
    const hang = poiList('hangar').concat(poiList('airport_terminal'), poiList('helipad'));
    const a = hang[0];
    if (a) {
      const yaw = Math.atan2(-a.x, -a.z); // toward the island centre
      addDef(sys, { id: 'air_city', name: 'スカイリング・グランプリ', rtype: 'air', poi: a.id, seed: 4242, alt: 90, ringR: 16, spot: { x: a.x, y: a.y, z: a.z, yaw, radius: 7, label: 'エアレースに挑戦', show: 170, vehicleOk: false }, desc: '島の空に浮かぶ 12 のリングを全速でくぐり抜ける。' });
      const lessons = [
        { id: 'fs_1', name: 'フライトスクール1 基本旋回', vehicle: 'prop_plane', rings: 7, radiusM: 520, alt: 70, ringR: 18, seed: 11, desc: '低速で大きく旋回しながらリングを通過する基本課程。' },
        { id: 'fs_2', name: 'フライトスクール2 ヘリ スラローム', vehicle: 'helicopter', rings: 9, radiusM: 260, alt: 30, ringR: 11, seed: 23, desc: 'ヘリコプターで低空のリングを素早く縫うように飛ぶ。' },
        { id: 'fs_3', name: 'フライトスクール3 ジェット高速', vehicle: 'jet', rings: 8, radiusM: 900, alt: 120, ringR: 20, seed: 37, desc: 'ジェット機の高速域でリングを正確に通過する最終課程。' },
      ];
      const b = hang[1] || a;
      for (const l of lessons) {
        addDef(sys, Object.assign({ rtype: 'school', poi: b.id, cat: 'race', spot: { x: b.x + (l.seed % 3) * 6, y: b.y, z: b.z, yaw: Math.atan2(-b.x, -b.z) + l.seed * 0.1, radius: 6, label: '受講する', show: 140, vehicleOk: false } }, l));
      }
    }
    // the opts.vehicle for flight school
    for (const d of raceDefs) if (d.vehicle) {
      const st = d.start;
      d.start = (s, opts) => st(s, Object.assign({ vehicle: d.vehicle, loaner: true }, opts || {}));
    }
  },

  recordItems() {
    let wins = 0;
    let n = 0;
    for (const d of raceDefs) {
      const r = G.activities.record(d.id);
      if (r) {
        wins += r.wins || 0;
        if (r.medal) n++;
      }
    }
    return [
      { id: 'r_race', icon: 'checkered', iconColor: CORAL, label: 'レース優勝', value: wins + ' 回' },
      { id: 'r_racemed', icon: 'flag', iconColor: CYAN, label: 'コース制覇', value: n + ' / ' + raceDefs.length },
    ];
  },

  save() {
    const g = {};
    for (const id of ghostOrder.slice(-6)) if (ghosts[id]) g[id] = { dt: ghosts[id].dt, t: ghosts[id].t, s: ghosts[id].s.slice(0, 2400) };
    return { g, sp: JSON.parse(JSON.stringify(splitsBest)) };
  },
  load(d) {
    if (!d || typeof d !== 'object') return;
    if (d.g && typeof d.g === 'object') for (const k in d.g) {
      const x = d.g[k];
      if (x && Array.isArray(x.s) && x.dt > 0) {
        ghosts[k] = { dt: x.dt, t: x.t, s: x.s.map(Number) };
        ghostOrder.push(k);
      }
    }
    if (d.sp && typeof d.sp === 'object') for (const k in d.sp) if (Array.isArray(d.sp[k])) splitsBest[k] = d.sp[k].map((x) => (x === null ? null : Number(x)));
  },
  reset() {
    for (const k in ghosts) delete ghosts[k];
    for (const k in splitsBest) delete splitsBest[k];
    ghostOrder.length = 0;
  },
};
