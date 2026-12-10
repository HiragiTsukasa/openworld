// MUGEN CITY — props: deterministic placement per chunk (pure helper used by props.js).
//
// placeChunk(cd, env) is a generator filling `cd.items` ({k, v, x, y, z, yaw, key, ex}),
// `cd.wires` ({pts: [x,y,z…], w, col: [r,g,b]}) for one 256 m chunk from:
//   * road strips owned by the chunk (piece midpoint inside): curb-line furniture (lights,
//     utility poles + sagging wires, signs, hydrants, bollards, meters, rails) and building-line
//     furniture (vending machines, bins, bicycles, A-boards, nobori, crates, bags …) by district
//     style, never on the roadway, inside buildings, on doors or crosswalk ramps;
//   * intersections owned by the chunk: traffic lights per approach (car + pedestrian heads),
//     stop signs, street-name plates, curve mirrors, signal cabinets;
//   * lots: park / plaza furniture, industrial yards, construction sites, farms;
//   * biomes: beach umbrellas / sunbeds / balls on sand, buoys offshore, hay bales on farmland;
//   * lot-less POIs: ATMs.
// Everything is a pure function of world data + chunk seed (same chunk → same items).

import { G } from '../core/game.js';
import { RNG, hash2 } from '../core/rng.js';
import { DEFS, KIND_ID } from './prop_defs.js';
import { districtStyle, isLandmarkLot } from './bld_shared.js';

const CHUNK = 256;
const HALF_WORLD = 8192;
let SPAWN = null; // the player spawn point stays clear

// district style → street furniture profile (rates are chances per slot / per 100 m)
const BASE = { light: 'led', lightSp: 30, poles: 0, vend: 0.2, bench: 0.1, bin: 0.15, planter: 0.1, bollard: 0.2, bikes: 0.1, aboard: 0.1, nobori: 0.1, crates: 0, chairs: 0, bags: 0.1, phone: 0.02, news: 0.02, post: 0.04, guard: 0.15, mirror: 0.3, hydrant: 90, cones: 0.04, ac: 0.1, lanterns: 0, rural: false, clutter: 3.4 };
const STYLES = {
  downtown: { lightSp: 26, poles: 0, vend: 0.25, bench: 0.3, bin: 0.35, planter: 0.4, bollard: 0.45, bikes: 0.15, aboard: 0.2, nobori: 0.12, bags: 0.04, phone: 0.06, news: 0.08, post: 0.06, guard: 0.35, mirror: 0, ac: 0.05 },
  neon: { lightSp: 28, poles: 0.6, vend: 0.5, bench: 0.05, bin: 0.25, planter: 0.08, bollard: 0.25, bikes: 0.35, aboard: 0.55, nobori: 0.55, crates: 0.35, chairs: 0.25, bags: 0.3, phone: 0.04, news: 0.03, post: 0.04, guard: 0.1, mirror: 0.1, ac: 0.4 },
  residential: { light: 'pole', poles: 1, vend: 0.35, bench: 0.02, bin: 0.05, planter: 0.12, bollard: 0.1, bikes: 0.2, aboard: 0.03, nobori: 0.03, bags: 0.3, post: 0.05, guard: 0.15, mirror: 0.7, ac: 0.25 },
  hills: { lightSp: 34, poles: 0.3, vend: 0.12, bench: 0.05, bin: 0.05, planter: 0.3, bollard: 0.1, bikes: 0.05, aboard: 0, nobori: 0, bags: 0.12, guard: 0.2, mirror: 0.5 },
  oldtown: { light: 'lantern', lightSp: 22, poles: 1, vend: 0.35, bench: 0.12, bin: 0.1, planter: 0.25, bollard: 0.05, bikes: 0.25, aboard: 0.3, nobori: 0.4, crates: 0.1, bags: 0.15, phone: 0.06, post: 0.06, guard: 0.05, mirror: 0.5, lanterns: 0.6, ac: 0.2 },
  industrial: { lightSp: 40, poles: 1, vend: 0.18, bench: 0, bin: 0.05, planter: 0, bollard: 0.15, bikes: 0.05, aboard: 0, nobori: 0.03, crates: 0.2, bags: 0.1, guard: 0.3, mirror: 0.3, cones: 0.12, ac: 0.2 },
  port: { lightSp: 40, poles: 0.5, vend: 0.15, bench: 0, bin: 0.05, planter: 0, bollard: 0.3, bikes: 0.02, aboard: 0, nobori: 0, crates: 0.25, bags: 0.05, guard: 0.3, mirror: 0.1, cones: 0.15 },
  beach: { lightSp: 36, poles: 0.3, vend: 0.25, bench: 0.25, bin: 0.2, planter: 0.15, bollard: 0.1, bikes: 0.1, aboard: 0.1, nobori: 0.15, bags: 0.05, guard: 0.1, mirror: 0.2 },
  campus: { lightSp: 30, poles: 0.2, vend: 0.3, bench: 0.3, bin: 0.25, planter: 0.3, bollard: 0.3, bikes: 0.45, aboard: 0.05, nobori: 0.05, bags: 0.05, post: 0.05, guard: 0.2, mirror: 0.2 },
  airport: { lightSp: 40, poles: 0, vend: 0.1, bench: 0.05, bin: 0.1, planter: 0.1, bollard: 0.3, bikes: 0, aboard: 0, nobori: 0, bags: 0, guard: 0.4, mirror: 0 },
  fishing: { light: 'pole', poles: 1, rural: true, clutter: 2.2, vend: 0.3, bench: 0.05, bin: 0.05, crates: 0.25, bags: 0.1, nobori: 0.1, mirror: 0.5, guard: 0.2 },
  onsen: { light: 'lantern', lightSp: 24, poles: 1, rural: true, vend: 0.3, bench: 0.15, nobori: 0.35, lanterns: 0.5, planter: 0.2, mirror: 0.4 },
  desert: { light: 'pole', poles: 1, rural: true, clutter: 2.2, vend: 0.15, bench: 0.02, bags: 0.02, mirror: 0.2, guard: 0.1 },
  village: { light: 'pole', poles: 1, rural: true, clutter: 2.2, vend: 0.25, bench: 0.05, bags: 0.1, mirror: 0.6, guard: 0.2, nobori: 0.05 },
  rural: { clutter: 1.5, light: 'pole', poles: 1, rural: true, vend: 0.08, bench: 0, bin: 0, planter: 0, bollard: 0, bikes: 0, aboard: 0, nobori: 0, bags: 0.02, guard: 0.5, mirror: 0.4, hydrant: 0 },
};
const PROFILE = {};
for (const k in STYLES) PROFILE[k] = Object.assign({}, BASE, STYLES[k]);

function profileAt(x, z) {
  const d = G.world && G.world.districtAt ? G.world.districtAt(x, z) : null;
  const st = districtStyle(d);
  return { st, P: PROFILE[st] || PROFILE.rural, d };
}

const _corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0 };
function corridor(x, z) {
  if (!G.roads || !G.roads.corridorAt) return 0;
  return G.roads.corridorAt(x, z, _corr).kind;
}

/** placement context for one chunk */
class Placer {
  constructor(cd, rng, density) {
    this.cd = cd;
    this.rng = rng;
    this.density = density;
    this.items = [];
    this.wires = [];
    this.occ = new Map();
    this.doors = [];
    this.ramps = [];
    this.lampY = new Map();
  }
  _ok(x, z, r) {
    const k0x = Math.floor((x - r) / 4), k1x = Math.floor((x + r) / 4);
    const k0z = Math.floor((z - r) / 4), k1z = Math.floor((z + r) / 4);
    for (let i = k0x; i <= k1x; i++) {
      for (let j = k0z; j <= k1z; j++) {
        const list = this.occ.get(i * 100003 + j);
        if (!list) continue;
        for (let n = 0; n < list.length; n += 3) {
          const dx = list[n] - x, dz = list[n + 1] - z, rr = list[n + 2] + r;
          if (dx * dx + dz * dz < rr * rr) return false;
        }
      }
    }
    return true;
  }
  occupy(x, z, r) {
    const k0x = Math.floor((x - r) / 4), k1x = Math.floor((x + r) / 4);
    const k0z = Math.floor((z - r) / 4), k1z = Math.floor((z + r) / 4);
    for (let i = k0x; i <= k1x; i++) {
      for (let j = k0z; j <= k1z; j++) {
        const key = i * 100003 + j;
        let list = this.occ.get(key);
        if (!list) this.occ.set(key, (list = []));
        list.push(x, z, r);
      }
    }
  }
  /**
   * valid(x, z, r, where) — `where`: 'walk' (sidewalk / off road, never roadway), 'any' (off
   * the roadway), 'water' (in water). Checks buildings, doors, crosswalk ramps, water, overlap.
   */
  valid(x, z, r, where = 'walk', doorGap = 1.4, skipOcc = false) {
    if (!(Math.abs(x) < HALF_WORLD - 40 && Math.abs(z) < HALF_WORLD - 40)) return false;
    if (SPAWN) {
      const sx = SPAWN.x - x, sz = SPAWN.z - z;
      if (sx * sx + sz * sz < (3 + r) * (3 + r)) return false;
    }
    const W = G.world;
    if (where === 'water') {
      if (!W.isWater(x, z)) return false;
    } else {
      if (W.isWater(x, z)) return false;
      const rr = Math.max(0.05, r * 0.8);
      if (corridor(x, z) === 1 || corridor(x + rr, z) === 1 || corridor(x - rr, z) === 1 || corridor(x, z + rr) === 1 || corridor(x, z - rr) === 1) return false;
      const B = G.buildings;
      if (B && B.at && (B.at(x, z) || B.at(x + rr, z) || B.at(x - rr, z) || B.at(x, z + rr) || B.at(x, z - rr))) return false;
    }
    for (let i = 0; i < this.doors.length; i += 2) {
      const dx = this.doors[i] - x, dz = this.doors[i + 1] - z;
      if (dx * dx + dz * dz < (doorGap + r) * (doorGap + r)) return false;
    }
    for (let i = 0; i < this.ramps.length; i += 3) {
      const dx = this.ramps[i] - x, dz = this.ramps[i + 1] - z, rr = this.ramps[i + 2] + r;
      if (dx * dx + dz * dz < rr * rr) return false;
    }
    if (!skipOcc && !this._ok(x, z, r)) return false;
    return true;
  }
  /** add(kind, v, x, z, yaw, {r, y, ex, where, doorGap, force}) → item | null */
  add(kind, v, x, z, yaw, o) {
    const def = DEFS[kind];
    if (!def) return null;
    const opt = o || {};
    const r = opt.r !== undefined ? opt.r : 0.4;
    if (!opt.force && !this.valid(x, z, r, opt.where || 'walk', opt.doorGap !== undefined ? opt.doorGap : 1.2, !!opt.skipOcc)) return null;
    const y = opt.y !== undefined ? opt.y : G.world.groundAt(x, z);
    if (!Number.isFinite(y)) return null;
    this.occupy(x, z, r);
    const it = { k: def.id, v: v | 0, x, y, z, yaw, key: def.id + ':' + Math.round(x * 10) + ':' + Math.round(z * 10), ex: opt.ex || null };
    this.items.push(it);
    return it;
  }
  wire(pts, w, col) {
    this.wires.push({ pts, w, col });
  }
}

const WIRE_DARK = [26, 26, 28];
const WIRE_TEL = [14, 14, 15];

/** catenary between two 3D points */
function sagPts(a, b, sag, n = 8) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t);
  }
  return out;
}

/** point + tangent along a strip at arc length s (clamped) */
function stripAt(strip, s, out) {
  let k = 0;
  while (k < strip.length - 2 && strip[k + 1].s < s) k++;
  const a = strip[k];
  const b = strip[k + 1] || a;
  const L = b.s - a.s || 1;
  const t = Math.max(0, Math.min(1, (s - a.s) / L));
  out.x = a.x + (b.x - a.x) * t;
  out.z = a.z + (b.z - a.z) * t;
  let tx = b.x - a.x;
  let tz = b.z - a.z;
  const tl = Math.hypot(tx, tz) || 1;
  out.tx = tx / tl;
  out.tz = tz / tl;
  out.nx = -out.tz;
  out.nz = out.tx;
  return out;
}

const UP_POLE = { H: 11, top: [[-0.72, 10.6], [0, 10.6], [0.72, 10.6]], mid: [[-0.63, 9.4], [0.63, 9.4]], tel: 7.4 };
const UP_RURAL = { H: 9.5, top: [[-0.72, 9.1], [0, 9.1], [0.72, 9.1]], mid: [], tel: 6.2 };

function poleAttach(px, py, pz, yaw, lx, ly, out) {
  // pole model: cross-arms along local X; yaw makes local +Z follow the street
  const c = Math.cos(yaw), s = Math.sin(yaw);
  out[0] = px + lx * c;
  out[1] = py + ly;
  out[2] = pz - lx * s;
  return out;
}

/**
 * placeChunk(cd, env) — generator. env: {pieces: [{seg, k}], nodes: [node], cx, cz, seed}.
 */
export function* placeChunk(cd, env) {
  const W = G.world;
  const R = G.roads;
  const x0 = env.cx * CHUNK - HALF_WORLD;
  const z0 = env.cz * CHUNK - HALF_WORLD;
  const x1 = x0 + CHUNK;
  const z1 = z0 + CHUNK;
  const rng = new RNG((env.seed ^ 0x51a7b3) >>> 0);
  let density = 1;
  try {
    density = G.quality && G.quality.get ? Number(G.quality.get('propDensity')) || 1 : 1;
  } catch (_) {
    density = 1;
  }
  const P = new Placer(cd, rng, density);
  const lampsOnly = !!env.lampsOnly;
  const sp = W.spawnPoint;
  SPAWN = sp && Number.isFinite(sp.x) ? sp : null;
  let t0 = performance.now();
  const tick = () => performance.now() - t0 > 0.5;

  // ---- doors (from building plans of this + neighbour chunks) -------------------------------------
  const B = G.buildings;
  if (B && B.inChunk) {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        let list = null;
        try {
          list = B.inChunk(env.cx + i, env.cz + j);
        } catch (_) {
          list = null;
        }
        if (!list) continue;
        for (const b of list) {
          if (!b || !b.door || !b.lot) continue;
          const lot = b.lot;
          const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
          const dx = lot.cx + b.door.x * c + b.door.z * s;
          const dz = lot.cz - b.door.x * s + b.door.z * c;
          if (dx > x0 - 20 && dx < x1 + 20 && dz > z0 - 20 && dz < z1 + 20) P.doors.push(dx, dz);
        }
      }
    }
  }
  // crosswalk ramps of nearby nodes
  for (const n of env.nodes) {
    if (!n.crosswalks) continue;
    for (const cw of n.crosswalks) {
      if (!Number.isFinite(cw.x0)) continue;
      const rr = (cw.width || 3) * 0.5 + 0.7;
      P.ramps.push(cw.x0, cw.z0, rr, cw.x1, cw.z1, rr);
    }
  }
  if (tick()) {
    yield;
    t0 = performance.now();
  }

  // ---- intersections -------------------------------------------------------------------------------
  const tmp = {};
  for (const n of lampsOnly ? [] : env.nodes) {
    const arms = armsOf(n);
    if (arms.length < 3) continue;
    const { P: prof, st } = profileAt(n.x, n.z);
    if (n.signal) {
      for (let j = 0; j < arms.length; j++) {
        const A = arms[j];
        // the approach seen from this far-side pole: the arm opposite to j
        let opp = null;
        let best = -0.7;
        for (const C of arms) {
          if (C === A) continue;
          const dot = C.ux * A.ux + C.uz * A.uz;
          if (dot < best) {
            best = dot;
            opp = C;
          }
        }
        // far-left pole on arm j (−r side), arm reaching +X (towards the road centre)
        const e = A.end;
        const lat = A.half + 0.45;
        const px = e.x + A.ux * 1.4 - A.rx * lat;
        const pz = e.z + A.uz * 1.4 - A.rz * lat;
        const approach = opp || A;
        const yaw = Math.atan2(opp ? approach.ux : A.ux, opp ? approach.uz : A.uz);
        // local +X must point along +r_j for the arm: check orientation, else mirror
        const lxX = Math.cos(yaw), lxZ = -Math.sin(yaw);
        const v = lxX * A.rx + lxZ * A.rz > 0 ? 0 : 1;
        P.add('traffic_light', v, px, pz, yaw, { r: 0.3, doorGap: 0.6, ex: { sig: 1, node: n.id, seg: approach.seg.id, xseg: A.seg.id } });
        if (j === 0) P.add('signal_box', 0, e.x + A.ux * 3.2 - A.rx * (A.half + A.sw - 0.5), e.z + A.uz * 3.2 - A.rz * (A.half + A.sw - 0.5), Math.atan2(-A.rx, -A.rz), { r: 0.45 });
      }
    } else {
      // stop signs on the minor arms, mirrors at T-junctions
      let mainHalf = 0;
      for (const A of arms) mainHalf = Math.max(mainHalf, A.half);
      for (const A of arms) {
        const e = A.end;
        if (A.half < mainHalf - 0.1 || (arms.length === 3 && A.half <= mainHalf && rng.chance(0.5))) {
          const lat = A.half + 0.4;
          P.add('road_sign', 0, e.x + A.ux * 2.2 + A.rx * lat, e.z + A.uz * 2.2 + A.rz * lat, Math.atan2(A.ux, A.uz), { r: 0.25, doorGap: 0.8 });
        }
      }
      if (prof.mirror > 0 && rng.chance(prof.mirror)) {
        const A = arms[rng.int(arms.length)];
        const e = A.end;
        const lat = A.half + 0.4;
        P.add('curve_mirror', 0, e.x + A.ux * 1.6 - A.rx * lat, e.z + A.uz * 1.6 - A.rz * lat, Math.atan2(-A.ux, -A.uz), { r: 0.3, doorGap: 0.8 });
      }
    }
    // street-name plate on one corner per named arm
    for (let j = 0; j < arms.length; j++) {
      const A = arms[j];
      if (!A.seg.name || !A.sw || (j & 1)) continue;
      const lat = A.half + 0.4;
      const plate = env.atlas ? env.atlas.plateFor(A.seg.name) : 'plate_0';
      const idx = parseInt(plate.slice(6), 10) || 0;
      P.add('road_sign', 100 + idx, n.x + A.ux * (A.cut + 3.4) + A.rx * lat, n.z + A.uz * (A.cut + 3.4) + A.rz * lat, Math.atan2(-A.rx, -A.rz), { r: 0.3, doorGap: 0.8 });
    }
    void st;
    if (tick()) {
      yield;
      t0 = performance.now();
    }
  }

  // ---- street pieces ----------------------------------------------------------------------------------
  const segDone = new Set();
  for (const pc of env.pieces) {
    const seg = pc.seg;
    const strip = seg.strip;
    if (!strip || strip.length < 2) continue;
    const a = strip[pc.k];
    const b = strip[pc.k + 1];
    const sA = a.s;
    const sB = b.s;
    if (!(sB > sA)) continue;
    const half = seg.half || (seg.width || 7) / 2;
    const sw = seg.sidewalk ? seg.sidewalkWidth || 2.5 : 0;
    const type = seg.type;
    if (type === 'runway' || type === 'taxiway') continue;
    const midx = (a.x + b.x) / 2;
    const midz = (a.z + b.z) / 2;
    const { P: prof, st } = profileAt(midx, midz);
    const segLen = strip[strip.length - 1].s - strip[0].s;
    const sMin = strip[0].s + 2.2;
    const sMax = strip[strip.length - 1].s - 2.2;
    const segSeed = hash2(seg.id | 0, 77, env.worldSeed | 0);
    const sideSeed = (side) => hash2(seg.id | 0, side > 0 ? 11 : 23, env.worldSeed | 0);
    const big = type === 'arterial' || type === 'expressway' || type === 'bridge';
    const hasWalk = sw > 0.5;
    const ruralRoad = type === 'rural' || type === 'dirt' || type === 'expressway' || type === 'bridge' || (!hasWalk && prof.rural);

    // stations: s = s0 + k * spacing (global along the segment → chunk independent)
    const stations = (spacing, phase, fn) => {
      const s0 = strip[0].s + phase;
      let kA = Math.ceil((sA - s0) / spacing);
      for (let k = kA; ; k++) {
        const s = s0 + k * spacing;
        if (s >= sB) break;
        if (s < sMin || s > sMax) continue;
        fn(s, k);
      }
    };

    // -- utility poles (one side) + wires
    const poleSide = (segSeed & 1) ? 1 : -1;
    const wantPoles = prof.poles > 0 && type !== 'expressway' && type !== 'bridge' && ((segSeed >>> 3) % 100) / 100 < prof.poles && segLen > 24;
    if (wantPoles) {
      const rural = ruralRoad || prof.rural;
      const spacing = rural ? 38 : 31;
      const lat = half + (hasWalk ? 0.42 : 0.9);
      const U = rural ? UP_RURAL : UP_POLE;
      const poleAt = (s, k, out) => {
        stripAt(strip, s, tmp);
        out.x = tmp.x + tmp.nx * lat * poleSide;
        out.z = tmp.z + tmp.nz * lat * poleSide;
        out.yaw = Math.atan2(tmp.tx, tmp.tz);
        out.ok = P.valid(out.x, out.z, 0.3, 'walk', 1.0, true);
        out.v = rural ? 3 : hash2(seg.id | 0, k, 5) % 4 === 1 ? 1 : (prof.light === 'pole' && k % 2 === 0) ? 2 : 0;
        return out;
      };
      const pA = {};
      const pB = {};
      stations(spacing, ((segSeed >>> 5) % 9) + 3, (s, k) => {
        poleAt(s, k, pA);
        if (!pA.ok) return;
        const it = P.add('utility_pole', pA.v, pA.x, pA.z, pA.yaw, { r: 0.3, force: true });
        if (!it) return;
        const s2 = s + spacing;
        if (s2 > sMax) return;
        poleAt(s2, k + 1, pB);
        if (!pB.ok) return;
        const yA = it.y;
        const yB = W.groundAt(pB.x, pB.z);
        const span = Math.hypot(pB.x - pA.x, pB.z - pA.z);
        const sag = 0.25 + span * 0.012;
        const qa = [0, 0, 0];
        const qb = [0, 0, 0];
        for (const [lx, ly] of U.top.concat(U.mid)) {
          poleAttach(pA.x, yA, pA.z, pA.yaw, lx, ly, qa);
          poleAttach(pB.x, yB, pB.z, pB.yaw, lx, ly, qb);
          P.wire(sagPts(qa, qb, sag), 0.028, WIRE_DARK);
        }
        poleAttach(pA.x, yA, pA.z, pA.yaw, 0, U.tel, qa);
        poleAttach(pB.x, yB, pB.z, pB.yaw, 0, U.tel, qb);
        P.wire(sagPts(qa, qb, sag * 1.6), 0.06, WIRE_TEL);
        // service drop to a building facade behind the sidewalk (every other pole)
        if (!rural && (k & 1) === 0) {
          stripAt(strip, s, tmp);
          const nx = tmp.nx * poleSide, nz = tmp.nz * poleSide;
          for (let d = 1.5; d < 9; d += 0.75) {
            const bx = pA.x + nx * d + tmp.tx * 2.5, bz = pA.z + nz * d + tmp.tz * 2.5;
            const bb = B && B.at ? B.at(bx, bz) : null;
            if (bb) {
              const hy = Math.min((bb.roofY || yA + 6) - 0.5, yA + 5.2 + (k % 3) * 0.4);
              P.wire(sagPts([pA.x, yA + U.tel - 0.3, pA.z], [bx - nx * 0.05, hy, bz - nz * 0.05], 0.3, 6), 0.022, WIRE_TEL);
              break;
            }
          }
        }
        // crossing line to the far side of the street (every third pole)
        if (!rural && k % 3 === 1 && hasWalk) {
          stripAt(strip, s, tmp);
          const nx = -tmp.nx * poleSide, nz = -tmp.nz * poleSide;
          for (let d = half * 2 + sw; d < half * 2 + sw + 8; d += 0.75) {
            const bx = pA.x + nx * d - tmp.tx * 3, bz = pA.z + nz * d - tmp.tz * 3;
            const bb = B && B.at ? B.at(bx, bz) : null;
            if (bb) {
              const hy = Math.min((bb.roofY || yA + 7) - 0.4, yA + 6.4);
              poleAttach(pA.x, yA, pA.z, pA.yaw, 0, U.tel + 0.6, qa);
              P.wire(sagPts(qa, [bx - nx * 0.05, hy, bz - nz * 0.05], 0.5, 8), 0.024, WIRE_TEL);
              break;
            }
          }
        }
      });
    }

    // -- street lights (both sides on arterials, else the side without poles)
    if (prof.light !== 'pole' || !wantPoles) {
      const sp = prof.lightSp * (big ? 1 : 1.15);
      const lat = half + (hasWalk ? 0.42 : 0.9);
      for (const side of big ? [1, -1] : [wantPoles ? -poleSide : poleSide]) {
        const lantern = prof.light === 'lantern';
        const phase = side > 0 ? 6 : 6 + sp / 2;
        stations(sp, phase, (s) => {
          stripAt(strip, s, tmp);
          const ll = lantern && hasWalk ? half + sw - 0.45 : lat;
          const x = tmp.x + tmp.nx * ll * side;
          const z = tmp.z + tmp.nz * ll * side;
          // light faces the road: model arm reaches +Z
          const yaw = Math.atan2(-tmp.nx * side, -tmp.nz * side);
          if (lantern) P.add(prof.lanterns > 0 && hash2(Math.round(s), seg.id | 0) % 3 === 0 ? 'lantern_post' : 'street_light', 1, x, z, yaw, { r: 0.3, doorGap: 1.0 });
          else P.add('street_light', 0, x, z, yaw, { r: 0.3, doorGap: 1.0 });
        });
      }
    }

    // -- per side: curb and building line clutter
    for (const side of lampsOnly ? [] : [1, -1]) {
      const sr = new RNG(sideSeed(side) ^ (pc.k * 7919));
      const curbLat = half + (hasWalk ? 0.42 : 0.95);
      const bldLat = hasWalk ? half + sw - 0.42 : half + 1.3;
      const rot = (sgn) => Math.atan2(sgn * tmp.nx * side, sgn * tmp.nz * side); // +1: facing away from road, −1: facing the road
      const curb = (s, out) => {
        stripAt(strip, s, tmp);
        out.x = tmp.x + tmp.nx * curbLat * side;
        out.z = tmp.z + tmp.nz * curbLat * side;
        return out;
      };
      const bld = (s, extra, out) => {
        stripAt(strip, s, tmp);
        out.x = tmp.x + tmp.nx * (bldLat - extra) * side;
        out.z = tmp.z + tmp.nz * (bldLat - extra) * side;
        return out;
      };
      const q = {};
      const lotBehind = (s) => {
        stripAt(strip, s, tmp);
        const lx = tmp.x + tmp.nx * (half + sw + 2.0) * side;
        const lz = tmp.z + tmp.nz * (half + sw + 2.0) * side;
        return W.lotAt ? W.lotAt(lx, lz) : null;
      };
      const blocked = (lot) => !!lot && (lot.zone === 'parking' || lot.zone === 'industrial' || lot.zone === 'special' || isLandmarkLot(lot));

      // hydrants
      if (prof.hydrant > 0 && hasWalk) {
        // alternate sides: one hydrant every `hydrant` m along the street
        stations(prof.hydrant * 2, side > 0 ? 17 : 17 + prof.hydrant, (s, k) => {
          curb(s, q);
          const it = P.add('hydrant', st === 'downtown' ? 1 : 0, q.x, q.z, rot(-1), { r: 0.3 });
          if (it && (k & 1) === 0) {
            stripAt(strip, s + 1.2, tmp);
            P.add('hydrant_sign', 0, tmp.x + tmp.nx * curbLat * side, tmp.z + tmp.nz * curbLat * side, rot(-1), { r: 0.15 });
          }
        });
      }
      // guard rails (pedestrian fence on sidewalks; W-beam on rural roads), not across driveways
      // runs of ~40 m on some stretches (arterials more often), with gaps for crossings / entrances
      if (hasWalk && prof.guard > 0 && (hash2(seg.id | 0, side, 3) % 100) / 100 < prof.guard * (big ? 1.6 : 0.6)) {
        stations(3.2, 4.5, (s) => {
          const run = Math.floor((s - strip[0].s) / 44);
          if (hash2(seg.id | 0, run, side + 7) % 100 > 55) return;
          if (((s / 3.2) | 0) % 7 === 3) return; // gaps
          stripAt(strip, s, tmp);
          const gx = tmp.x + tmp.nx * (half + 0.22) * side;
          const gz = tmp.z + tmp.nz * (half + 0.22) * side;
          P.add('guard_rail', 0, gx, gz, Math.atan2(tmp.nx * side, tmp.nz * side), { r: 0.25, doorGap: 2.2 });
        });
      } else if (!hasWalk && ruralRoad && prof.guard > 0 && type !== 'dirt' && (hash2(seg.id | 0, side, 5) % 100) / 100 < prof.guard) {
        stations(4.0, 2, (s) => {
          stripAt(strip, s, tmp);
          const gx = tmp.x + tmp.nx * (half + 0.55) * side;
          const gz = tmp.z + tmp.nz * (half + 0.55) * side;
          P.add('guard_rail', 1, gx, gz, Math.atan2(tmp.nx * side, tmp.nz * side) + Math.PI, { r: 0.2, where: 'any' });
        });
      }
      // parking meters along parking bays
      if (seg.parking && hasWalk && prof.vend >= 0) {
        stations(6, side > 0 ? 3 : 6, (s) => {
          curb(s, q);
          P.add('parking_meter', 0, q.x, q.z, rot(-1), { r: 0.2 });
        });
      }
      // bollards at the strip ends (not on ramps — those are inside the corner)
      if (hasWalk && prof.bollard > 0 && sr.chance(prof.bollard * 0.35)) {
        for (const [s0, dir] of [[strip[0].s + 1.0, 1], [strip[strip.length - 1].s - 1.0, -1]]) {
          if (s0 < sA || s0 >= sB) continue;
          for (let i = 0; i < 2; i++) {
            curb(s0 + dir * i * 1.1, q);
            P.add('bollard', st === 'downtown' ? 0 : st === 'residential' ? 2 : 1, q.x, q.z, rot(-1), { r: 0.2 });
          }
        }
      }

      // boulevard furniture on wide sidewalks (downtown / campus / beach): a curb-line rhythm of
      // planter boxes with a bench or a bike rack between them
      if (hasWalk && sw >= 3.4 && prof.planter >= 0.25 && !blocked(lotBehind(sB - 1))) {
        stations(17, side > 0 ? 8.5 : 12.5, (s, k) => {
          const hk = hash2(seg.id | 0, k, side + 11) % 6;
          if (hk === 5) return;
          stripAt(strip, s, tmp);
          const along = Math.atan2(tmp.tx, tmp.tz);
          const lat = half + 0.78;
          const at = (ds, out) => {
            stripAt(strip, s + ds, tmp);
            out.x = tmp.x + tmp.nx * lat * side;
            out.z = tmp.z + tmp.nz * lat * side;
            return out;
          };
          at(-1.9, q);
          P.add('planter', 0, q.x, q.z, along, { r: 0.75 });
          at(1.9, q);
          P.add('planter', 0, q.x, q.z, along, { r: 0.75 });
          at(0, q);
          if (hk < 3) P.add('bench', hk & 1, q.x, q.z, rot(1), { r: 0.85 });
          // (the 3 m rack runs ALONG the kerb between the two planters — its long axis is local X, so
          // it takes the bench's yaw: laid across the sidewalk it reached 0.7 m into the kerb lane,
          // where a bus stopping over the low rail sat on it and could not pull away)
          else if (hk === 3) P.add('bicycle_rack', 0, q.x, q.z, rot(1), { r: 0.8 });
          else P.add('trash_bin', 0, q.x, q.z, rot(-1), { r: 0.3 });
        });
      }

      // building line: walk the piece in 2.2 m slots
      const slotLen = 2.2;
      const sideSeedN = sideSeed(side);
      const sStart = Math.ceil((sA - strip[0].s) / slotLen);
      for (let k = sStart; ; k++) {
        const s = strip[0].s + k * slotLen + 1.1;
        if (s >= sB) break;
        if (s < sMin + 1.5 || s > sMax - 1.5) continue;
        const h = hash2(k, sideSeedN, 911);
        const roll = (h % 10000) / 10000;
        const roll2 = ((h >>> 13) % 1000) / 1000;
        const pick = (h >>> 7) % 97;
        const per = slotLen / 100;
        const lot = lotBehind(s);
        if (blocked(lot)) continue;
        const shopLot = lot && (lot.zone === 'commercial' || lot.zone === 'office');
        // building-line clutter: one choice per slot
        let acc = 0;
        const choose = (rate) => {
          acc += rate * per * density * prof.clutter * (hasWalk ? 1 : 0.6);
          return roll < acc;
        };
        if (choose(prof.vend * 1.6)) {
          const n = 1 + (pick % 3 === 0 ? 1 : 0) + (pick % 7 === 0 ? 1 : 0);
          const v0 = pick % 4;
          for (let i = 0; i < n; i++) {
            bld(s + (i - (n - 1) / 2) * 1.04, 0.0, q);
            P.add('vending_machine', (v0 + i) % 4, q.x, q.z, rot(-1), { r: 0.5, doorGap: 1.6 });
          }
          bld(s + (n / 2) * 1.04 + 0.35, 0.1, q);
          P.add('trash_bin', 1, q.x, q.z, rot(-1), { r: 0.28 });
        } else if (choose(prof.bikes * 2)) {
          const n = 2 + (pick % 3);
          for (let i = 0; i < n; i++) {
            bld(s + (i - (n - 1) / 2) * 0.62, 0.35, q);
            P.add('bicycle', (pick + i * 5) % 6, q.x, q.z, rot(1) + Math.PI / 2 + (roll2 - 0.5) * 0.2, { r: 0.28, doorGap: 1.3 });
          }
        } else if (choose(prof.aboard * (shopLot ? 3 : 1.2))) {
          bld(s, 0.7, q);
          P.add('a_board', pick % 4, q.x, q.z, rot(-1) + (roll2 - 0.5) * 0.5, { r: 0.35, doorGap: 0.9 });
        } else if (choose(prof.nobori * (shopLot ? 3.5 : 1))) {
          for (let i = 0; i < 2 + (pick % 2); i++) {
            bld(s + i * 0.75, 0.1, q);
            P.add('nobori', (pick + i) % 6, q.x, q.z, Math.atan2(tmp.tx, tmp.tz) + (side > 0 ? 0 : Math.PI), { r: 0.2, doorGap: 0.9 });
          }
        } else if (choose(prof.bags * 1.4)) {
          bld(s, 0.25, q);
          P.add('garbage_bags', pick % 3, q.x, q.z, roll2 * 6.28, { r: 0.6 });
        } else if (choose(prof.crates * 1.5)) {
          bld(s, 0.3, q);
          if (pick % 3 === 0) {
            P.add('beer_crate', pick % 6, q.x, q.z, rot(-1), { r: 0.3 });
            bld(s + 0.55, 0.3, q);
            P.add('beer_crate', (pick + 1) % 6, q.x, q.z, rot(-1) + 0.2, { r: 0.3 });
          } else if (pick % 3 === 1) P.add('cardboard', pick % 3, q.x, q.z, roll2 * 6.28, { r: 0.35 });
          else P.add('crate', pick % 2, q.x, q.z, roll2 * 6.28, { r: 0.5 });
        } else if (choose(prof.chairs * 1.2)) {
          for (let i = 0; i < 2; i++) {
            bld(s + i * 0.6, 0.45, q);
            P.add('plastic_chair', pick % 2, q.x, q.z, rot(-1) + (roll2 - 0.5), { r: 0.3 });
          }
        } else if (choose(prof.planter * 1.2)) {
          bld(s, 0.15, q);
          P.add('planter', pick % 2, q.x, q.z, rot(-1), { r: 0.6 });
        } else if (choose(prof.bench * 0.8)) {
          bld(s, 0.1, q);
          P.add('bench', 0, q.x, q.z, rot(-1), { r: 0.85, doorGap: 1.6 });
        } else if (choose(prof.bin)) {
          curb(s, q);
          P.add('trash_bin', pick % 2 === 0 ? 0 : 2, q.x, q.z, rot(-1), { r: 0.3 });
        } else if (choose(prof.post * 0.5)) {
          curb(s, q);
          P.add('post_box', 0, q.x, q.z, rot(-1), { r: 0.32 });
        } else if (choose(prof.phone * 0.5)) {
          bld(s, 0.1, q);
          P.add('phone_booth', 0, q.x, q.z, rot(-1), { r: 0.62, doorGap: 1.6 });
        } else if (choose(prof.news * 0.6)) {
          bld(s, 0.1, q);
          P.add('newspaper_stand', 0, q.x, q.z, rot(-1), { r: 0.5 });
        } else if (choose(prof.ac * 1.2)) {
          bld(s, 0.0, q);
          P.add('ac_unit', 0, q.x, q.z, rot(-1), { r: 0.45 });
        } else if (choose(prof.cones * 1.5)) {
          for (let i = 0; i < 3; i++) {
            curb(s + i * 1.4, q);
            P.add('traffic_cone', 0, q.x, q.z, roll2 * 6.28, { r: 0.22 });
          }
        }
      }
      if (tick()) {
        yield;
        t0 = performance.now();
      }
    }

    // -- traffic signs along the segment (once per segment, in the piece holding its middle)
    if (!lampsOnly && !segDone.has(seg) && sA <= (strip[0].s + strip[strip.length - 1].s) / 2 && sB > (strip[0].s + strip[strip.length - 1].s) / 2) {
      segDone.add(seg);
      const midS = (strip[0].s + strip[strip.length - 1].s) / 2;
      const side = seg.id & 1 ? 1 : -1;
      const lat = half + (hasWalk ? 0.42 : 0.9);
      stripAt(strip, midS + 3, tmp);
      if (seg.oneWay) P.add('road_sign', 8, tmp.x + tmp.nx * lat * side, tmp.z + tmp.nz * lat * side, Math.atan2(-tmp.nx * side, -tmp.nz * side), { r: 0.3 });
      else if (segLen > 60 && type !== 'alley') {
        const spd = Number(seg.speedLimit) || 11;
        const kmh = spd * 3.6;
        const v = kmh >= 55 ? 4 : kmh >= 45 ? 3 : kmh >= 35 ? 2 : 1;
        P.add('road_sign', v, tmp.x + tmp.nx * lat * side, tmp.z + tmp.nz * lat * side, Math.atan2(side > 0 ? -tmp.tx : tmp.tx, side > 0 ? -tmp.tz : tmp.tz), { r: 0.3 });
      }
      if (hasWalk && segLen > 50 && (seg.id % 5 === 0)) {
        stripAt(strip, midS - 6, tmp);
        P.add('road_sign', 7, tmp.x - tmp.nx * lat * side, tmp.z - tmp.nz * lat * side, Math.atan2(tmp.nx * side, tmp.nz * side), { r: 0.3 });
      }
      // a construction site on some streets
      if (hasWalk && (seg.id * 2654435761) % 100 < 4 && segLen > 40) {
        stripAt(strip, midS, tmp);
        const cs = -side;
        for (let i = -2; i <= 2; i++) {
          const s = midS + i * 1.9;
          stripAt(strip, s, tmp);
          const ll = half + sw * 0.5;
          P.add('construction_fence', i === 0 ? 1 : 0, tmp.x + tmp.nx * ll * cs, tmp.z + tmp.nz * ll * cs, Math.atan2(tmp.nx * cs, tmp.nz * cs) + Math.PI, { r: 0.3, doorGap: 0.5 });
        }
        for (let i = -3; i <= 3; i += 2) {
          stripAt(strip, midS + i * 1.6, tmp);
          P.add('traffic_cone', 0, tmp.x + tmp.nx * (half + 0.3) * cs, tmp.z + tmp.nz * (half + 0.3) * cs, i, { r: 0.2 });
        }
        stripAt(strip, midS + 6.5, tmp);
        P.add('barrier', 0, tmp.x + tmp.nx * (half + sw * 0.5) * cs, tmp.z + tmp.nz * (half + sw * 0.5) * cs, Math.atan2(tmp.tx, tmp.tz), { r: 0.6 });
      }
    }
    if (tick()) {
      yield;
      t0 = performance.now();
    }
  }

  // ---- lots ------------------------------------------------------------------------------------------
  const lots = W.lotsInChunk ? W.lotsInChunk(env.cx, env.cz) : [];
  for (const lot of lots) {
    if (!lot || isLandmarkLot(lot)) continue;
    let plan = null;
    try {
      plan = B && B.plan ? B.plan(lot) : null;
    } catch (_) {
      plan = null;
    }
    const lr = new RNG((lot.seed ^ 0x9e3779b9) >>> 0);
    const L = (lx, lz) => W.lotToWorld(lot, lx, lz, {});
    const lyaw = (a) => lot.yaw + a;
    const { st } = profileAt(lot.cx, lot.cz);
    const w = lot.w;
    const d = lot.d;
    const open = plan ? plan.open : null;
    if (lampsOnly && !(open === 'park' || lot.zone === 'park' || open === 'plaza' || lot.zone === 'plaza')) continue;
    if (open === 'park' || lot.zone === 'park') {
      const fr = Math.max(3, Math.min(w, d) * 0.1) + 1.8;
      const pondX = w * 0.22, pondZ = -d * 0.22, pondR = Math.min(w, d) * 0.12 + 1.5;
      const inPond = (lx, lz) => w > 40 && d > 40 && Math.hypot(lx - pondX, lz - pondZ) < pondR;
      // benches + lamps + bins along the two cross paths
      for (let lz = -d / 2 + 5; lz < d / 2 - 4; lz += 9) {
        if (Math.abs(lz) < fr + 1) continue;
        for (const sx of [-1, 1]) {
          if (inPond(sx * 2.4, lz)) continue;
          const p = L(sx * 2.5, lz);
          P.add('bench', 0, p.x, p.z, lyaw(sx > 0 ? -Math.PI / 2 : Math.PI / 2), { r: 0.85, where: 'any' });
        }
        const pl = L(-2.6, lz + 4.5);
        if (!inPond(-2.6, lz + 4.5)) P.add('street_light', 1, pl.x, pl.z, lyaw(0), { r: 0.3, where: 'any' });
      }
      for (let lx = -w / 2 + 5; lx < w / 2 - 4; lx += 11) {
        if (Math.abs(lx) < fr + 1 || inPond(lx, 2.6)) continue;
        const p = L(lx, 2.6);
        P.add(lr.chance(0.7) ? 'bench' : 'trash_bin', 0, p.x, p.z, lyaw(Math.PI), { r: 0.85, where: 'any' });
        const pl = L(lx + 5, -2.6);
        P.add('street_light', 1, pl.x, pl.z, lyaw(0), { r: 0.3, where: 'any' });
      }
      // a fountain where the paths cross (big parks without a pond there)
      if (w >= 40 && d >= 40 && !inPond(0, 0) && !lampsOnly) {
        const c = L(0, 0);
        P.add('fountain', 1, c.x, c.z, lyaw(0), { r: 2.4, where: 'any' });
      }
      // playground / shrine corner, picnic tables, drinking fountain
      if (w >= 30 && d >= 30) {
        const cx = -w * 0.25, cz = d * 0.24;
        if (st === 'oldtown' || st === 'onsen') {
          const p = L(cx, cz);
          P.add('small_torii', 0, p.x, p.z, lyaw(0), { r: 1.4, where: 'any' });
          for (const sx of [-1.8, 1.8]) {
            const q = L(cx + sx, cz - 3);
            P.add('stone_lantern', 0, q.x, q.z, lyaw(0), { r: 0.5, where: 'any' });
          }
        } else {
          const p = L(cx - 2, cz);
          P.add('swing', 0, p.x, p.z, lyaw(0), { r: 1.7, where: 'any' });
          const q = L(cx + 3.5, cz + 0.5);
          P.add('slide', 0, q.x, q.z, lyaw(Math.PI / 2), { r: 2.0, where: 'any' });
        }
        if (!inPond(w * 0.24, d * 0.24)) {
          const t = L(w * 0.24, d * 0.24);
          P.add('picnic_table', 0, t.x, t.z, lyaw(lr.range(-0.3, 0.3)), { r: 1.2, where: 'any' });
        }
        const f = L(fr + 1.2, fr + 1.2);
        P.add('drinking_fountain', 0, f.x, f.z, lyaw(0), { r: 0.4, where: 'any' });
        const vm = L(w / 2 - 2.5, d / 2 - 1.6);
        P.add('vending_machine', lr.int(4), vm.x, vm.z, lyaw(0), { r: 0.55, where: 'any' });
      }
    } else if (open === 'plaza' || lot.zone === 'plaza') {
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const p = L(sx * (w / 2 - 2.2), sz * (d / 2 - 2.2));
        P.add('street_light', st === 'oldtown' ? 1 : 0, p.x, p.z, lyaw(sz > 0 ? 0 : Math.PI), { r: 0.3, where: 'any' });
      }
      // centre fountain + a row of flags at the back
      if (w >= 16 && d >= 16) {
        const c = L(0, 0);
        P.add('fountain', w >= 26 && d >= 26 ? 0 : 1, c.x, c.z, lyaw(0), { r: w >= 26 && d >= 26 ? 3.3 : 2.4, where: 'any' });
        for (let i = -1; i <= 1; i++) {
          const fp = L(i * 2.6, -d / 2 + 2.2);
          P.add('flag', (i + 1) % 3, fp.x, fp.z, lyaw(Math.PI / 2), { r: 0.3, where: 'any' });
        }
      }
      const b = L(-w / 2 + 4, d / 2 - 1.5);
      P.add('bicycle_rack', 0, b.x, b.z, lyaw(0), { r: 1.5, where: 'any' });
      for (let i = 0; i < 4; i++) {
        const q = L(-w / 2 + 2.8 + i * 0.62, d / 2 - 1.5);
        P.add('bicycle', lr.int(6), q.x, q.z, lyaw(Math.PI / 2), { r: 0.25, where: 'any', skipOcc: true });
      }
      const vm = L(w / 2 - 2.5, d / 2 - 1.4);
      P.add('vending_machine', lr.int(4), vm.x, vm.z, lyaw(0), { r: 0.55, where: 'any' });
      const tb = L(w / 2 - 4.0, d / 2 - 1.3);
      P.add('trash_bin', 1, tb.x, tb.z, lyaw(0), { r: 0.3, where: 'any' });
    } else if (plan && plan.buildings && plan.buildings.length) {
      const b0 = plan.buildings[0];
      let front = -d / 2;
      for (const b of plan.buildings) for (const p of b.parts || []) front = Math.max(front, p.z1);
      const apron = d / 2 - front;
      if (b0.type === 'construction') {
        // (the site fence is drawn by buildings) cones + a barrier + materials inside the gate
        for (const sx of [-1.4, 1.4]) {
          const p = L(sx, d / 2 - 0.6);
          P.add('traffic_cone', 0, p.x, p.z, 0, { r: 0.2, where: 'any', doorGap: 0 });
        }
        const bp = L(0, d / 2 - 3);
        P.add('barrier', 2, bp.x, bp.z, lyaw(0), { r: 1.0, where: 'any', doorGap: 0 });
        industrialCluster(P, lr, lr.chance(0.5) ? 'pallets' : 'barrels', L, lyaw, -w / 2 + 3, d / 2 - 4);
      } else if ((lot.zone === 'industrial' || b0.type === 'warehouse' || b0.type === 'factory') && apron > 4) {
        for (const sx of [-1, 1]) {
          if (lr.chance(0.25)) continue;
          const cx = sx * (w / 2 - 2.6);
          const cz = front + apron * 0.45;
          const kind = lr.pick(['barrels', 'barrels', 'pallets', 'crates', 'gas', 'tires', 'dumpster']);
          industrialCluster(P, lr, kind, L, lyaw, cx, cz);
        }
      } else if ((lot.zone === 'office' || b0.type === 'hotel' || b0.type === 'tower') && apron > 4 && w > 14 && lr.chance(0.35)) {
        // corporate flags on the forecourt
        for (let i = 0; i < 3; i++) {
          const fp = L(-w / 2 + 2.5 + i * 2.2, d / 2 - 1.6);
          P.add('flag', 2 - (i % 2) * 2, fp.x, fp.z, lyaw(Math.PI / 2), { r: 0.3, where: 'any' });
        }
      } else if ((lot.zone === 'house' || lot.zone === 'residential') && b0.door && lr.chance(0.5)) {
        // a bicycle or a planter next to the front door
        const lx = b0.door.x + (lr.chance(0.5) ? 1.4 : -1.4);
        const lz = b0.door.z + 0.9;
        const p = L(lx, lz);
        if (lr.chance(0.6)) P.add('bicycle', lr.int(6), p.x, p.z, lyaw(Math.PI / 2), { r: 0.3, where: 'any', doorGap: 0.9 });
        else P.add('planter', 1, p.x, p.z, lyaw(0), { r: 0.45, where: 'any', doorGap: 0.9 });
      }
    } else if (lot.zone === 'industrial' && !open) {
      // empty yard: container stacks + clutter
      const rows = Math.max(1, Math.min(3, Math.floor((w - 4) / 3)));
      for (let r = 0; r < rows; r++) {
        const lx = -w / 2 + 3 + r * 2.9;
        const long = d > 18 && lr.chance(0.5);
        const lz = -d / 2 + (long ? 7.5 : 4.5);
        const p = L(lx, lz);
        const stack = lr.irange(1, 3);
        for (let sI = 0; sI < stack; sI++) P.add('container', (long ? 4 : 0) + lr.int(4), p.x, p.z, lyaw(0), { r: long ? 6 : 3.1, where: 'any', y: W.groundAt(p.x, p.z) + sI * 2.6, skipOcc: sI > 0 });
      }
      industrialCluster(P, lr, 'barrels', L, lyaw, w / 2 - 3, d / 2 - 4);
    } else if (lot.zone === 'farm') {
      for (let i = 0; i < 6; i++) {
        const p = L(lr.range(-w / 2 + 3, w / 2 - 3), lr.range(-d / 2 + 3, d / 2 - 3));
        P.add('hay_bale', lr.int(2), p.x, p.z, lr.range(0, 6.28), { r: 1.0, where: 'any' });
      }
      const s = L(lr.range(-w / 4, w / 4), lr.range(-d / 4, d / 4));
      P.add('scarecrow', 0, s.x, s.z, lr.range(0, 6.28), { r: 0.6, where: 'any' });
    }
    if (tick()) {
      yield;
      t0 = performance.now();
    }
  }

  if (lampsOnly) {
    cd.items = P.items;
    cd.wires = null;
    return;
  }

  // ---- POIs: lot-less ATMs ---------------------------------------------------------------------------
  if (W.poisOfType) {
    for (const poi of W.poisOfType('atm')) {
      if (!(poi.x >= x0 && poi.x < x1 && poi.z >= z0 && poi.z < z1)) continue;
      const yaw = Number.isFinite(poi.yaw) ? poi.yaw : 0;
      let it = P.add('atm', 0, poi.x, poi.z, yaw, { r: 0.6, where: 'any', doorGap: 0.6 });
      if (!it) it = P.add('atm', 0, poi.x - Math.sin(yaw) * 1.2, poi.z - Math.cos(yaw) * 1.2, yaw, { r: 0.6, where: 'any', doorGap: 0.6 });
      if (it) it.ex = { poi: poi.id };
    }
  }

  // ---- POIs: bus stops get a shelter (+ bench-less timetable pole is part of the model) ---------------
  if (W.poisOfType) {
    for (const poi of W.poisOfType('bus_stop')) {
      if (!(poi.x >= x0 && poi.x < x1 && poi.z >= z0 && poi.z < z1)) continue;
      const yaw = Number.isFinite(poi.yaw) ? poi.yaw : 0;
      // POI yaw faces the street: shelter back to the buildings, open side to the road
      const bx = poi.x - Math.sin(yaw) * 0.6;
      const bz = poi.z - Math.cos(yaw) * 0.6;
      const it = P.add('bus_shelter', 0, bx, bz, yaw, { r: 1.2, where: 'any', doorGap: 0.8 }) || P.add('bus_shelter', 0, poi.x, poi.z, yaw, { r: 1.0, where: 'any', doorGap: 0.5 });
      if (it) it.ex = { poi: poi.id };
    }
  }

  // ---- billboards along big roads / yards ; fences around farms + empty industrial yards ------------
  for (const pc of env.pieces) {
    const seg = pc.seg;
    const strip = seg.strip;
    if (!strip || strip.length < 2 || pc.k !== ((strip.length - 1) >> 1)) continue; // once per segment
    const t = seg.type;
    if (!(t === 'arterial' || t === 'expressway' || t === 'rural' || t === 'collector')) continue;
    const h = hash2(seg.id | 0, 313, env.worldSeed | 0);
    if (h % 4 !== 0) continue;
    const { st } = profileAt(strip[pc.k].x, strip[pc.k].z);
    if (st === 'downtown' || st === 'oldtown' || st === 'hills') continue;
    const side = h & 16 ? 1 : -1;
    const half = seg.half || 4;
    const sw = seg.sidewalk ? seg.sidewalkWidth || 2.5 : 0;
    const a = strip[pc.k];
    stripAt(strip, a.s + 1, tmp);
    for (const off of [4.5, 7, 10]) {
      const bx = tmp.x + tmp.nx * (half + sw + off) * side;
      const bz = tmp.z + tmp.nz * (half + sw + off) * side;
      // face the oncoming traffic diagonally
      const yaw = Math.atan2(-tmp.nx * side, -tmp.nz * side) + (side > 0 ? 0.35 : -0.35);
      if (P.add('billboard', (h >>> 5) % 4, bx, bz, yaw, { r: 3.3, where: 'any', doorGap: 3 })) break;
    }
  }
  for (const lot of lots) {
    if (!lot || isLandmarkLot(lot)) continue;
    const isFarm = lot.zone === 'farm';
    const isYard = lot.zone === 'industrial' && !(B && B.plan && (B.plan(lot) || {}).buildings?.length);
    if (!isFarm && !isYard) continue;
    const L = (lx, lz) => W.lotToWorld(lot, lx, lz, {});
    const v = isFarm ? 3 : 0;
    const w = lot.w, d = lot.d;
    const run = (ax, az, bx, bz, gate) => {
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.floor(len / 2.5);
      const yaw = lot.yaw + Math.atan2(bz - az, bx - ax) * -1;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const lx = ax + (bx - ax) * t, lz = az + (bz - az) * t;
        if (gate && Math.abs(lx) < 3) continue;
        const p = L(lx, lz);
        P.add('fence', v, p.x, p.z, yaw, { r: 0.3, where: 'any', doorGap: 0.5, skipOcc: true });
      }
    };
    const e = 0.6;
    run(-w / 2 + e, d / 2 - e, w / 2 - e, d / 2 - e, true);
    run(-w / 2 + e, -d / 2 + e, w / 2 - e, -d / 2 + e, false);
    run(-w / 2 + e, -d / 2 + e, -w / 2 + e, d / 2 - e, false);
    run(w / 2 - e, -d / 2 + e, w / 2 - e, d / 2 - e, false);
  }

  // ---- biomes: beach / sea / farmland ------------------------------------------------------------------
  const biomeC = W.biomeAt ? W.biomeAt((x0 + x1) / 2, (z0 + z1) / 2) : 'urban';
  const step = 9;
  let sampled = 0;
  for (let gx = x0 + step / 2; gx < x1; gx += step) {
    for (let gz = z0 + step / 2; gz < z1; gz += step) {
      const h = hash2(Math.floor(gx), Math.floor(gz), 4242);
      const roll = (h % 10000) / 10000;
      const jx = gx + (((h >>> 8) % 100) / 100 - 0.5) * step * 0.8;
      const jz = gz + (((h >>> 16) % 100) / 100 - 0.5) * step * 0.8;
      if (roll > 0.12 * density) continue;
      sampled++;
      if ((sampled & 15) === 0 && tick()) {
        yield;
        t0 = performance.now();
      }
      const surf = W.surfaceAt ? W.surfaceAt(jx, jz) : 'grass';
      if (surf === 'sand') {
        const y = W.heightAt(jx, jz);
        if (y < 0.35 || y > 4) continue;
        if (roll < 0.06) {
          const it = P.add('beach_umbrella', h % 4, jx, jz, 0, { r: 1.3, where: 'any' });
          if (it) {
            const yaw = ((h >>> 4) % 628) / 100;
            P.add('sunbed', 0, jx + Math.cos(yaw) * 1.1, jz + Math.sin(yaw) * 1.1, yaw, { r: 0.5, where: 'any', skipOcc: true });
            if (h % 3 === 0) P.add('sunbed', 0, jx - Math.cos(yaw) * 1.1, jz - Math.sin(yaw) * 1.1, yaw, { r: 0.5, where: 'any', skipOcc: true });
          }
        } else if (roll < 0.075) P.add('beach_ball', 0, jx, jz, 0, { r: 0.3, where: 'any' });
      } else if (surf === 'water' || W.isWater(jx, jz)) {
        if (roll > 0.02) continue;
        const depth = -W.heightAt(jx, jz);
        if (depth > 1.8 && depth < 8 && W.waterLevelAt(jx, jz) === 0) P.add('buoy', h % 2, jx, jz, 0, { r: 0.6, where: 'water', y: -0.25 });
      } else if ((biomeC === 'farmland' || (W.biomeAt && W.biomeAt(jx, jz) === 'farmland')) && roll < 0.01 && (surf === 'grass' || surf === 'dirt')) {
        P.add('hay_bale', h % 2, jx, jz, ((h >>> 5) % 628) / 100, { r: 1.0, where: 'any' });
      }
    }
  }

  cd.items = P.items;
  cd.wires = P.wires;
}

function industrialCluster(P, lr, kind, L, lyaw, cx, cz) {
  const put = (k, v, lx, lz, yaw, r, extra) => {
    const p = L(lx, lz);
    return P.add(k, v, p.x, p.z, lyaw(yaw), Object.assign({ r, where: 'any', doorGap: 0.8 }, extra));
  };
  if (kind === 'barrels') {
    const n = lr.irange(3, 7);
    const hot = lr.chance(0.45) ? lr.int(n) : -1;
    for (let i = 0; i < n; i++) {
      const lx = cx + (i % 3) * 0.64 - 0.64;
      const lz = cz + Math.floor(i / 3) * 0.64;
      if (i === hot) put('explosive_barrel', 0, lx, lz, lr.range(0, 6), 0.3);
      else put('barrel', lr.int(4), lx, lz, lr.range(0, 6), 0.3);
    }
  } else if (kind === 'pallets') {
    for (let i = 0; i < 3; i++) put('pallet', lr.int(3), cx, cz + i * 1.15, 0, 0.75);
    put('crate', 0, cx + 1.3, cz, lr.range(-0.3, 0.3), 0.5);
  } else if (kind === 'crates') {
    for (let i = 0; i < 4; i++) put('crate', lr.int(2), cx + (i % 2) * 0.9, cz + Math.floor(i / 2) * 0.9, lr.range(-0.2, 0.2), 0.48);
  } else if (kind === 'gas') {
    for (let i = 0; i < 4; i++) put('gas_canister', lr.int(2), cx + i * 0.38, cz, 0, 0.18);
    if (lr.chance(0.5)) put('explosive_barrel', 0, cx + 1.8, cz, 0, 0.3);
  } else if (kind === 'tires') {
    for (let i = 0; i < 3; i++) put('tire_stack', lr.int(3), cx + i * 0.7, cz, 0, 0.33);
  } else {
    put('dumpster', lr.int(2), cx, cz, 0, 1.1);
  }
}

/** arms of a node from documented fields: segment ends + outward directions */
const _armCache = new WeakMap();
export function armsOf(n) {
  let arms = _armCache.get(n);
  if (arms) return arms;
  arms = [];
  const segs = n.segments || [];
  const R = G.roads;
  for (const sref of segs) {
    const seg = typeof sref === 'object' ? sref : R.segments[sref];
    if (!seg || !seg.strip || seg.strip.length < 2) continue;
    const atA = seg.a === n.id || seg.a === n;
    const st = seg.strip;
    const e = atA ? st[0] : st[st.length - 1];
    const f = atA ? st[1] : st[st.length - 2];
    let ux = f.x - e.x;
    let uz = f.z - e.z;
    const l = Math.hypot(ux, uz) || 1;
    ux /= l;
    uz /= l;
    arms.push({ seg, end: e, ux, uz, rx: -uz, rz: ux, half: seg.half || (seg.width || 7) / 2, sw: seg.sidewalk ? seg.sidewalkWidth || 2.5 : 0, cut: Math.hypot(e.x - n.x, e.z - n.z) });
  }
  _armCache.set(n, arms);
  return arms;
}

/** buildRoadIndex() → {pieces: Map(chunkKey → [{seg, k}]), nodes: Map(chunkKey → [node])} */
export function buildRoadIndex() {
  const pieces = new Map();
  const nodes = new Map();
  const R = G.roads;
  if (!R || !R.segments) return { pieces, nodes };
  const key = (x, z) => Math.floor((x + HALF_WORLD) / CHUNK) * 64 + Math.floor((z + HALF_WORLD) / CHUNK);
  for (const seg of R.segments) {
    const st = seg && seg.strip;
    if (!st || st.length < 2) continue;
    for (let k = 0; k < st.length - 1; k++) {
      const kk = key((st[k].x + st[k + 1].x) / 2, (st[k].z + st[k + 1].z) / 2);
      let list = pieces.get(kk);
      if (!list) pieces.set(kk, (list = []));
      list.push({ seg, k });
    }
  }
  for (const n of R.nodes || []) {
    if (!n) continue;
    const kk = key(n.x, n.z);
    let list = nodes.get(kk);
    if (!list) nodes.set(kk, (list = []));
    list.push(n);
  }
  return { pieces, nodes };
}

export { KIND_ID };
