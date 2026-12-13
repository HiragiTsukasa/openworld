// MUGEN CITY — building lots along the road network (pure, deterministic).
//
// Lots are swept along the frontage of every street / arterial (and sparsely along rural roads):
// rectangles set back behind the sidewalk, facing their street (`frontYaw`), sized and zoned by
// the district style (downtown 30–70 m office / commercial parcels, houses 12–22 m, oldtown
// machiya rows, port / industrial yards, farms ...). A lot never overlaps a road corridor
// (roadway + sidewalk + margin), an intersection, water or another lot. Big reserved sites
// (stadium, station, prison, ferris wheel, hospital, airport terminal, military base) get their
// own lots first.
//
// Lots are also the terrain pads: the terrain is exactly `lot.y` inside the rectangle and blends
// back to the surroundings outside (see LotPads).

import { CONFIG } from '../core/config.js';
import { RNG, hash2 } from '../core/rng.js';
import * as HF from './heightfield.js';
import * as I from './island.js';
import { GridHash, rectSegDistance } from './geo2d.js';
import { buildCsrGrid, csrCell } from './segstore.js';
import { due } from './slice.js';
import { RESERVED } from './roadplan.js';
import { CURB_H, pointAtStation } from './roadnet.js';
import { BakeWriter, BakeReader, packObjects, unpackColumns, firstDifference, capturing, record, bakeInfo } from './bake.js';

/** distance between the sidewalk (or road edge) and the lot front */
export const LOT_SETBACK = 0.75;
/** minimal clearance between a lot and any road corridor */
const ROAD_CLEAR = 0.65;
const LOT_GAP = 1.2;

/**
 * Zoning per district style: frontage w / depth d ranges (m), gap between lots along the
 * street, zone mix [[zone, kind, weight, wScale?]] (wScale enlarges e.g. apartment parcels).
 */
const SPECS = {
  downtown: { w: [30, 62], d: [30, 56], gap: 1.5, mix: [['office', 'office', 0.42], ['commercial', 'shop', 0.4, 0.8], ['parking', 'parking', 0.07], ['plaza', 'plaza', 0.05], ['park', 'park', 0.03], ['residential', 'apartment', 0.03]] },
  neon: { w: [13, 26], d: [18, 30], gap: 0.8, mix: [['commercial', 'shop', 0.82], ['office', 'office', 0.07, 1.6], ['parking', 'parking', 0.07, 1.6], ['plaza', 'plaza', 0.04, 1.4]] },
  oldtown: { w: [9, 16], d: [13, 22], gap: 0.6, mix: [['house', 'machiya', 0.55], ['commercial', 'machiya', 0.33], ['park', 'park', 0.05, 2.2], ['parking', 'parking', 0.04, 2], ['special', 'temple', 0.03, 2.6]] },
  hills: { w: [22, 34], d: [24, 34], gap: 2.5, mix: [['house', 'villa', 0.8], ['residential', 'apartment', 0.12, 1.3], ['park', 'park', 0.08, 1.5]] },
  residential: { w: [12, 20], d: [16, 24], gap: 1.2, mix: [['house', 'house', 0.62], ['residential', 'apartment', 0.2, 1.8], ['commercial', 'shop', 0.08], ['park', 'park', 0.05, 2], ['parking', 'parking', 0.03, 1.6], ['special', 'school', 0.02, 3.5]] },
  campus: { w: [40, 72], d: [36, 60], gap: 3, mix: [['special', 'school', 0.42], ['office', 'office', 0.2], ['residential', 'apartment', 0.15], ['park', 'park', 0.13], ['parking', 'parking', 0.1]] },
  industrial: { w: [36, 80], d: [36, 70], gap: 3, mix: [['industrial', 'factory', 0.45], ['industrial', 'warehouse', 0.38], ['parking', 'parking', 0.08], ['office', 'office', 0.09, 0.6]] },
  port: { w: [50, 100], d: [44, 80], gap: 4, mix: [['industrial', 'warehouse', 0.62], ['industrial', 'factory', 0.2], ['parking', 'parking', 0.12], ['office', 'office', 0.06, 0.5]] },
  beach: { w: [18, 36], d: [20, 36], gap: 2, mix: [['commercial', 'beachshop', 0.34], ['residential', 'apartment', 0.24, 1.4], ['house', 'beachhouse', 0.24], ['parking', 'parking', 0.1, 1.3], ['park', 'park', 0.08, 1.4]] },
  airport: { w: [50, 90], d: [40, 70], gap: 4, mix: [['industrial', 'warehouse', 0.55], ['parking', 'parking', 0.25], ['office', 'office', 0.2]] },
  fishing: { w: [11, 19], d: [13, 21], gap: 1, mix: [['house', 'house', 0.6], ['commercial', 'shophouse', 0.2], ['industrial', 'warehouse', 0.15, 1.8], ['park', 'park', 0.05, 1.6]] },
  onsen: { w: [15, 26], d: [16, 26], gap: 1.2, mix: [['commercial', 'ryokan', 0.42], ['house', 'house', 0.4], ['park', 'park', 0.1, 1.4], ['parking', 'parking', 0.08, 1.3]] },
  desert: { w: [15, 26], d: [16, 26], gap: 2, mix: [['house', 'adobe', 0.55], ['commercial', 'adobe', 0.3], ['industrial', 'warehouse', 0.1, 1.6], ['parking', 'parking', 0.05, 1.4]] },
  village: { w: [24, 40], d: [24, 40], gap: 4, mix: [['farm', 'farm', 0.45], ['house', 'house', 0.45], ['industrial', 'barn', 0.1]] },
  military: { w: [44, 80], d: [36, 64], gap: 4, mix: [['industrial', 'warehouse', 0.55], ['office', 'office', 0.25], ['parking', 'parking', 0.2]] },
  // sparse lots along rural roads (by the style of the natural region)
  rural_village: { w: [40, 70], d: [36, 60], gap: 30, rural: 0.5, mix: [['farm', 'farm', 0.6], ['house', 'house', 0.32], ['industrial', 'barn', 0.08, 0.6]] },
  rural: { w: [16, 24], d: [16, 24], gap: 60, rural: 0.09, mix: [['house', 'house', 0.85], ['industrial', 'barn', 0.15, 1.4]] },
  rural_desert: { w: [18, 30], d: [18, 30], gap: 80, rural: 0.05, mix: [['house', 'adobe', 0.6], ['industrial', 'warehouse', 0.4]] },
};

const STYLE_OF = { military_base: 'military', airport: 'airport' };

function specFor(def) {
  if (!def) return null;
  if (STYLE_OF[def.id]) return SPECS[STYLE_OF[def.id]];
  if (def.kind === 'city' || def.kind === 'town') return SPECS[def.style] || SPECS.residential;
  if (def.kind === 'nature') return def.style === 'village' ? SPECS.rural_village : def.style === 'desert' ? SPECS.rural_desert : SPECS.rural;
  return null;
}

function pickMix(mix, rng) {
  let tot = 0;
  for (const m of mix) tot += m[2];
  let r = rng.next() * tot;
  for (const m of mix) {
    r -= m[2];
    if (r <= 0) return m;
  }
  return mix[0];
}

// ------------------------------------------------------------------------------------------------
// geometry helpers
// ------------------------------------------------------------------------------------------------

/** oriented rectangles (lot-like {cx, cz, w, d, yaw}) overlap, with a gap */
function rectsOverlap(a, b, gap) {
  const ca = Math.cos(a.yaw);
  const sa = Math.sin(a.yaw);
  const cb = Math.cos(b.yaw);
  const sb = Math.sin(b.yaw);
  // local axes (lot frame: +x → (cos, −sin), +z → (sin, cos))
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  const ha0 = a.w / 2 + gap / 2;
  const ha1 = a.d / 2 + gap / 2;
  const hb0 = b.w / 2 + gap / 2;
  const hb1 = b.d / 2 + gap / 2;
  for (let k = 0; k < 4; k++) {
    // separating axis: the two axes of a, then the two axes of b
    const ux = k === 0 ? ca : k === 1 ? sa : k === 2 ? cb : sb;
    const uz = k === 0 ? -sa : k === 1 ? ca : k === 2 ? -sb : cb;
    const dist = Math.abs(dx * ux + dz * uz);
    const ra = ha0 * Math.abs(ca * ux + -sa * uz) + ha1 * Math.abs(sa * ux + ca * uz);
    const rb = hb0 * Math.abs(cb * ux + -sb * uz) + hb1 * Math.abs(sb * ux + cb * uz);
    if (dist > ra + rb) return false;
  }
  return true;
}

/** true if the rectangle keeps `need` metres from every road corridor and intersection */
function roadClear(net, cx, cz, hw, hd, yaw, need) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const R = Math.hypot(hw, hd) + 34;
  let ok = true;
  // centre-line pieces near the rectangle (each tested once: they are listed in every cell they touch)
  const st = net.store;
  const g = net.edges;
  const stamp = st.nextStamp();
  const marks = st.pStamp;
  const PX = st.PX;
  const PZ = st.PZ;
  const x0 = Math.max(g.cx0, Math.floor((cx - R) * g.inv));
  const x1 = Math.min(g.cx1, Math.floor((cx + R) * g.inv));
  const z0 = Math.max(g.cz0, Math.floor((cz - R) * g.inv));
  const z1 = Math.min(g.cz1, Math.floor((cz + R) * g.inv));
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      const cell = (ix - g.cx0) * g.nz + (iz - g.cz0);
      for (let i = g.start[cell], e = g.start[cell + 1]; i < e; i++) {
        const q = g.items[i];
        if (marks[q] === stamp) continue;
        marks[q] = stamp;
        const seg = net.segments[st.pSeg[q]];
        const reach = seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0) + need;
        const ax = PX[q] - cx;
        const az = PZ[q] - cz;
        const bx = PX[q + 1] - cx;
        const bz = PZ[q + 1] - cz;
        const lax = ax * c - az * s;
        const laz = ax * s + az * c;
        const lbx = bx * c - bz * s;
        const lbz = bx * s + bz * c;
        // (a piece wholly beyond one side of the rectangle by more than `reach` is farther than
        // that: no need for the exact distance)
        const far = reach + 1e-6;
        if ((lax > hw + far && lbx > hw + far) || (lax < -hw - far && lbx < -hw - far) || (laz > hd + far && lbz > hd + far) || (laz < -hd - far && lbz < -hd - far)) continue;
        const d = rectSegDistance(0, 0, hw, hd, lax, laz, lbx, lbz);
        if (d < reach) return false;
      }
    }
  }
  net.nodeHash.forBox(cx - R - 20, cz - R - 20, cx + R + 20, cz + R + 20, (bucket) => {
    if (!ok) return;
    for (let i = 0; i < bucket.length; i++) {
      const n = bucket[i];
      if (n.arms.length < 2) continue;
      const dx = n.x - cx;
      const dz = n.z - cz;
      const lx = Math.abs(dx * c - dz * s) - hw;
      const lz = Math.abs(dx * s + dz * c) - hd;
      const d = Math.hypot(lx > 0 ? lx : 0, lz > 0 ? lz : 0) - n.clearR;
      if (d < need) {
        ok = false;
        return;
      }
    }
  });
  return ok;
}

const _wq = { level: 0, dist: 0, kind: 0, width: 0 };

/**
 * Runway approach clear zones: ±`half` m from the centre line for `length` m past each threshold.
 * Nothing in them may rise above the 1:20 approach surface (`slope`) from the threshold: lots too
 * low for a building (< `minH`) are not laid out; the others carry `lot.maxH` (m above `lot.y`),
 * which the building planner (bld_plan.js) respects.
 */
export const RUNWAY_CLEAR = { half: 60, length: 1500, slope: 1 / 20, minH: 9 };

/**
 * runwayClearZones(net?) → the two approach zones `{cx, cz, w, d, yaw, dir, tx, tz, ty, fx, fz}`
 * (lot-like rectangles beyond the thresholds; `tx, tz, ty` threshold point / elevation, `fx, fz`
 * the outward unit direction).
 */
export function runwayClearZones(net) {
  const rw = I.SITES && I.SITES.runway;
  if (!rw) return [];
  const fx = Math.sin(rw.yaw);
  const fz = Math.cos(rw.yaw);
  const off = rw.length / 2 + RUNWAY_CLEAR.length / 2;
  const out = [];
  for (const sgn of [1, -1]) {
    const tx = rw.x + fx * (rw.length / 2) * sgn;
    const tz = rw.z + fz * (rw.length / 2) * sgn;
    // threshold elevation: the runway profile there (else the airport plateau)
    let ty = HF.gridHeight(tx, tz);
    if (net && net.segments) {
      let bd = 120;
      for (const s of net.segments) {
        if (s.type !== 'runway') continue;
        for (const p of s.points) {
          const d = Math.hypot(p.x - tx, p.z - tz);
          if (d < bd) {
            bd = d;
            ty = p.y;
          }
        }
      }
    }
    out.push({ cx: rw.x + fx * off * sgn, cz: rw.z + fz * off * sgn, w: RUNWAY_CLEAR.half * 2, d: RUNWAY_CLEAR.length, yaw: rw.yaw, dir: sgn, tx, tz, ty, fx: fx * sgn, fz: fz * sgn });
  }
  return out;
}

/**
 * approachCap(zones, cx, cz, w, d, yaw, y) → the most a structure on that rectangle (base `y`)
 * may rise before it pierces a 1:20 approach surface (m), Infinity outside the zones.
 */
export function approachCap(zones, cx, cz, w, d, yaw, y) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  let cap = Infinity;
  for (const Z of zones) {
    // nearest corner of the rectangle to the threshold (outward distance), within the zone width
    let u = Infinity;
    let inside = false;
    for (let k = 0; k < 5; k++) {
      const lx = k === 4 ? 0 : (k & 1 ? 0.5 : -0.5) * w;
      const lz = k === 4 ? 0 : (k & 2 ? 0.5 : -0.5) * d;
      const x = cx + lx * c + lz * s;
      const z = cz - lx * s + lz * c;
      const du = (x - Z.tx) * Z.fx + (z - Z.tz) * Z.fz;
      const dv = Math.abs((x - Z.tx) * -Z.fz + (z - Z.tz) * Z.fx);
      if (du > -10 && du < RUNWAY_CLEAR.length && dv < RUNWAY_CLEAR.half + 2) inside = true;
      if (du < u) u = du;
    }
    if (!inside) continue;
    const h = Math.max(0, u) * RUNWAY_CLEAR.slope + (Z.ty - y);
    if (h < cap) cap = h;
  }
  return cap;
}

// ------------------------------------------------------------------------------------------------
// builder
// ------------------------------------------------------------------------------------------------

/**
 * buildLots(net, env) → generator (yields progress 0..1) returning {lots, byDistrict}.
 * env: {water(x, z, out), seed}
 */
export function* buildLots(net, env) {
  const seed = ((env && env.seed) || CONFIG.WORLD_SEED) >>> 0;
  if (env && env.bake) {
    // the recorded lot list (see bake.js); any problem with it → generate
    try {
      const lots = yield* restoreLots(env.bake, seed, net);
      bakeInfo.lots = true;
      yield 1;
      return { lots, byDistrict: countByDistrict(lots), hash: null };
    } catch (e) {
      bakeInfo.reason = 'lots: ' + (e && e.message ? e.message : e);
    }
  }
  if (env && env.bakeOnly) return null;
  const res = yield* generateLots(net, env, seed);
  if (capturing()) record('lots', captureLots(res.lots, seed, net));
  return res;
}

function countByDistrict(lots) {
  const byDistrict = {};
  for (const l of lots) byDistrict[l.district] = (byDistrict[l.district] || 0) + 1;
  return byDistrict;
}

/** lot fields that are a function of the others (set again on restore) */
const BAKE_LOT_SKIP = ['id', 'frontYaw', 'seed'];

/** captureLots(lots, seed, net) → Uint8Array (verified by restoring it) */
function captureLots(lots, seed, net) {
  const w = new BakeWriter();
  w.json.seed = seed;
  w.json.segments = net.segments.length;
  packObjects(w, 'lot', lots, BAKE_LOT_SKIP);
  const u8 = w.finish();
  const it = restoreLots(u8, seed, net);
  let res = it.next();
  while (!res.done) res = it.next();
  const diff = firstDifference(lots, res.value, new Set());
  if (diff) throw new Error('bake: restored lots differ at ' + diff);
  return u8;
}

/** restoreLots(bytes, seed, net) → generator returning the lots (throws on any inconsistency) */
function* restoreLots(u8, seed, net) {
  const r = new BakeReader(u8);
  if (r.json.seed !== seed || r.json.segments !== net.segments.length) throw new Error('seed / network');
  const C = unpackColumns(r, 'lot');
  const n = C.n;
  if (!(n > 0)) throw new Error('empty');
  const cx = C.get('cx');
  const cz = C.get('cz');
  const y = C.get('y');
  const w = C.get('w');
  const d = C.get('d');
  const yaw = C.get('yaw');
  const district = C.get('district');
  const zone = C.get('zone');
  const kind = C.get('kind');
  const poi = C.get('poi');
  const spots = C.get('spots');
  const street = C.get('street');
  const side = C.get('side');
  const site = C.get('site');
  yield;
  const lots = new Array(n);
  const nseg = net.segments.length;
  for (let i = 0; i < n; i++) {
    if ((i & 1023) === 0 && due()) yield;
    if (!(street[i] >= -1 && street[i] < nseg)) throw new Error('lot ' + i);
    // (the fields in the order the generator creates them)
    lots[i] = {
      id: i, cx: cx[i], cz: cz[i], y: y[i], w: w[i], d: d[i], yaw: yaw[i], frontYaw: yaw[i],
      district: district[i], zone: zone[i], kind: kind[i], poi: poi[i],
      seed: hash2(Math.round(cx[i] * 4), Math.round(cz[i] * 4), seed | 0),
      spots: spots[i], street: street[i], side: side[i], site: site[i],
    };
  }
  C.rest(lots);
  return lots;
}

function* generateLots(net, env, seed) {
  const water = env && env.water;
  const rng = new RNG((seed ^ 0x10751075) >>> 0);
  const lots = [];
  const hash = new GridHash(48);
  const defs = I.DISTRICT_DEFS;
  const tmpLot = { cx: 0, cz: 0, w: 0, d: 0, yaw: 0 };
  const P = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

  const overlapsLots = (cx, cz, w, d, yaw, gap) => {
    tmpLot.cx = cx;
    tmpLot.cz = cz;
    tmpLot.w = w;
    tmpLot.d = d;
    tmpLot.yaw = yaw;
    const r = Math.hypot(w, d) / 2 + gap + 1;
    let hit = false;
    hash.forBox(cx - r, cz - r, cx + r, cz + r, (bucket) => {
      if (hit) return;
      for (let i = 0; i < bucket.length; i++) {
        if (rectsOverlap(tmpLot, bucket[i], gap)) {
          hit = true;
          return;
        }
      }
    });
    return hit;
  };

  /** water / coast / slope / district test of a candidate rectangle; → mean natural height or NaN */
  const groundOk = (cx, cz, w, d, yaw, di, maxRelief) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    for (let k = 0; k < 9; k++) {
      const lx = ((k % 3) - 1) * (w / 2);
      const lz = (Math.floor(k / 3) - 1) * (d / 2);
      const x = cx + lx * c + lz * s;
      const z = cz - lx * s + lz * c;
      if (HF.coastAt(x, z) < 4) return NaN;
      if (water) {
        water(x, z, _wq);
        if (_wq.kind && _wq.dist < 3) return NaN;
      }
      if (k === 4 && di >= 0 && HF.districtIndex(x, z) !== di) return NaN;
      const h = HF.gridHeight(x, z);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
      sum += h;
    }
    if (hi - lo > maxRelief) return NaN;
    return sum / 9;
  };

  const clearZones = runwayClearZones(net);

  const add = (cx, cz, w, d, yaw, zone, kind, y, di, extra) => {
    const def = defs[di];
    const lot = {
      id: lots.length,
      /** centre */
      cx, cz,
      /** flattened lot elevation */
      y,
      /** frontage width / depth (local x / z); the front edge is at local z = +d / 2 */
      w, d,
      /** rotation of the lot rectangle (yaw convention of ARCHITECTURE §1); equals frontYaw */
      yaw,
      /** direction the lot faces (towards its street) */
      frontYaw: yaw,
      /** district id */
      district: def ? def.id : 'satoyama',
      zone,
      kind,
      /** POI occupying this lot, or null */
      poi: null,
      seed: hash2(Math.round(cx * 4), Math.round(cz * 4), seed | 0),
      /** parking bays (zone 'parking' only): [{x, y, z, yaw, kind: 'lot', lot}] */
      spots: null,
      /** the street the lot faces (segment id) and the side of it (+1 right, −1 left of a → b) */
      street: extra ? extra.street : -1,
      side: extra ? extra.side : 0,
      /** reserved big site id (stadium, station, ...) or null */
      site: extra && extra.site ? extra.site : null,
    };
    lots.push(lot);
    const r = Math.hypot(w, d) / 2;
    hash.insert(cx - r, cz - r, cx + r, cz + r, lot);
    return lot;
  };

  // ---- 1. reserved big sites ----------------------------------------------------------------
  const SITE_ZONE = { stadium: ['special', 'stadium'], station: ['special', 'train_station'], prison: ['special', 'prison'], ferris: ['park', 'ferris_wheel'], hospital: ['special', 'hospital'], terminal: ['special', 'airport_terminal'], base: ['special', 'military_base'] };
  for (const r of RESERVED) {
    if (due()) yield 0;
    // face the nearest road: try the four sides of the reserved rectangle
    let best = null;
    for (let q = 0; q < 4; q++) {
      const yaw = -r.rot + (q * Math.PI) / 2;
      const w = q % 2 ? r.hd * 2 : r.hw * 2;
      const d = q % 2 ? r.hw * 2 : r.hd * 2;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const hit = nearestRoadPoint(net, r.x + fx * (d / 2 + 4), r.z + fz * (d / 2 + 4), 80);
      const score = hit ? hit.d : 1e9;
      if (!best || score < best.score) best = { yaw, w, d, score, hit };
    }
    const di = HF.districtIndex(r.x, r.z);
    const y = best.hit ? best.hit.y + CURB_H : Math.max(1.5, HF.gridHeight(r.x, r.z));
    const [zone, kind] = SITE_ZONE[r.id] || ['special', r.id];
    add(r.x, r.z, best.w, best.d, best.yaw, zone, kind, y, di, { site: r.id, street: best.hit ? best.hit.seg.id : -1, side: 0 });
  }

  // ---- 2. frontage sweep ------------------------------------------------------------------
  const segs = net.segments;
  let done = 0;
  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si];
    done++;
    if (due()) yield done / segs.length;
    if (seg.bridge || seg.ramp || seg.gradeSep || seg.exclusive) continue;
    const t = seg.type;
    const rural = t === 'rural' || t === 'dirt';
    if (t === 'alley' && seg.district !== 'oldtown' && seg.district !== 'neon') continue;
    const sw = seg.sidewalk ? seg.sidewalkWidth : rural ? 2.5 : 0.6;
    const s0 = seg.cutA + 1.5;
    const s1 = seg.length - seg.cutB - 1.5;
    if (s1 - s0 < 9) continue;
    for (const side of [1, -1]) {
      // seeded by the street's position (end nodes + side), not its index: road plan changes
      // elsewhere (e.g. an untangled switchback splitting differently) leave these lots alone
      const ka = seg.points[0];
      const kb = seg.points[seg.points.length - 1];
      const srng = new RNG(hash2(Math.round(ka.x * 2) * 31 + Math.round(kb.x * 2) + (side > 0 ? 7919 : 0), Math.round(ka.z * 2) * 31 + Math.round(kb.z * 2), (seed ^ 77) | 0) >>> 0);
      let s = s0 + srng.range(0, 2);
      let guard = 0;
      while (s < s1 - 8 && guard++ < 400) {
        pointAtStation(seg, Math.min(s + 6, s1), P);
        const nx = -P.dz * side;
        const nz = P.dx * side;
        const di = HF.districtIndex(P.x + nx * 20, P.z + nz * 20);
        const def = di === 255 ? null : defs[di];
        let spec = specFor(def);
        if (spec && rural !== !!spec.rural) {
          // towns / city along a rural road: urban spec, sparse; rural regions along streets: skip
          if (spec.rural) spec = null;
        }
        if (!spec) {
          s += 24;
          continue;
        }
        if (spec.rural && !srng.chance(spec.rural)) {
          s += spec.gap + srng.range(20, 80);
          continue;
        }
        const m = pickMix(spec.mix, srng);
        const ws = m[3] || 1;
        let w = Math.min(srng.range(spec.w[0], spec.w[1]) * ws, 140);
        if (s + w > s1) w = s1 - s;
        if (w < spec.w[0] * 0.8) break;
        let d0 = srng.range(spec.d[0], spec.d[1]) * Math.min(1.5, Math.sqrt(ws));
        let placed = false;
        const sc = s + w / 2;
        pointAtStation(seg, sc, P);
        const tnx = -P.dz * side;
        const tnz = P.dx * side;
        const yaw = Math.atan2(-tnx, -tnz);
        const setback = sw + LOT_SETBACK + (rural ? 2 : 0);
        for (let attempt = 0; attempt < 3 && !placed; attempt++) {
          const d = attempt === 0 ? d0 : attempt === 1 ? d0 * 0.7 : Math.max(spec.d[0] * 0.55, 9);
          const off = seg.half + setback + d / 2;
          const cx = P.x + tnx * off;
          const cz = P.z + tnz * off;
          if (overlapsLots(cx, cz, w, d, yaw, LOT_GAP)) continue;
          const relief = rural ? 9 : spec === SPECS.hills ? 7 : 5;
          const hm = groundOk(cx, cz, w, d, yaw, def.kind === 'nature' ? -1 : di, relief);
          if (!(hm === hm)) continue;
          const yRoad = P.y + (seg.sidewalk ? CURB_H : 0.1);
          if (Math.abs(hm - yRoad) > (rural ? 8 : 6)) continue;
          if (!roadClear(net, cx, cz, w / 2, d / 2, yaw, ROAD_CLEAR)) continue;
          // runway approach: only lots with room for a building under the 1:20 surface
          const cap = approachCap(clearZones, cx, cz, w, d, yaw, yRoad);
          if (cap < RUNWAY_CLEAR.minH) continue;
          const lot = add(cx, cz, w, d, yaw, m[0], m[1], yRoad, di, { street: seg.id, side });
          if (cap < 1000) lot.maxH = cap;
          placed = true;
        }
        s += placed ? w + spec.gap * srng.range(0.6, 1.4) : 5;
      }
    }
  }
  return { lots, byDistrict: countByDistrict(lots), hash };
}

/** nearest road centre point within r → {seg, x, y, z, d} or null */
export function nearestRoadPoint(net, x, z, r, filter) {
  let best = null;
  let bd = r * r;
  const st = net.store;
  const g = net.edges;
  const x0 = Math.max(g.cx0, Math.floor((x - r) * g.inv));
  const x1 = Math.min(g.cx1, Math.floor((x + r) * g.inv));
  const z0 = Math.max(g.cz0, Math.floor((z - r) * g.inv));
  const z1 = Math.min(g.cz1, Math.floor((z + r) * g.inv));
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      const cell = (ix - g.cx0) * g.nz + (iz - g.cz0);
      for (let i = g.start[cell], e = g.start[cell + 1]; i < e; i++) {
        const q = g.items[i];
        const seg = net.segments[st.pSeg[q]];
        if (filter && !filter(seg)) continue;
        if (!filter && (seg.gradeSep || seg.exclusive || seg.bridge)) continue;
        const ax = st.PX[q];
        const az = st.PZ[q];
        const ex = st.PX[q + 1] - ax;
        const ez = st.PZ[q + 1] - az;
        const l2 = ex * ex + ez * ez;
        let t = l2 > 0 ? ((x - ax) * ex + (z - az) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = ax + ex * t;
        const pz = az + ez * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < bd) {
          bd = d2;
          best = { seg, k: q - st.pOff[seg.id], t, x: px, y: st.PY[q] + (st.PY[q + 1] - st.PY[q]) * t, z: pz, d: 0 };
        }
      }
    }
  }
  if (best) best.d = Math.sqrt(bd);
  return best;
}

// ------------------------------------------------------------------------------------------------
// terrain pads
// ------------------------------------------------------------------------------------------------

/**
 * LotPads(lots): terrain flattening of lots. apply(x, z, h, out) → out {y, inside}: exactly
 * lot.y inside a lot rectangle; outside, the nearest lot blends back to h over 3–10 m.
 */
/** level margin around every lot pad (m) */
export const PAD_APRON = 4.5;

export class LotPads {
  constructor(lots) {
    this.lots = lots;
    const n = lots.length;
    // struct-of-arrays copy for applyTile (lot order = tie-break order of apply)
    const A = (this.soa = {
      cx: new Float64Array(n), cz: new Float64Array(n), c: new Float64Array(n), s: new Float64Array(n),
      hw: new Float64Array(n), hd: new Float64Array(n), y: new Float64Array(n), r: new Float64Array(n),
    });
    const NC = Math.round(CONFIG.WORLD_SIZE / CONFIG.CHUNK);
    const start = new Uint32Array(NC * NC + 1);
    const range = (i, out) => {
      // closed boxes: a chunk's lattice includes its far edge
      out[0] = Math.max(0, Math.ceil((A.cx[i] - A.r[i] + CONFIG.WORLD_HALF) / CONFIG.CHUNK) - 1);
      out[1] = Math.min(NC - 1, Math.floor((A.cx[i] + A.r[i] + CONFIG.WORLD_HALF) / CONFIG.CHUNK));
      out[2] = Math.max(0, Math.ceil((A.cz[i] - A.r[i] + CONFIG.WORLD_HALF) / CONFIG.CHUNK) - 1);
      out[3] = Math.min(NC - 1, Math.floor((A.cz[i] + A.r[i] + CONFIG.WORLD_HALF) / CONFIG.CHUNK));
    };
    const q = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const l = lots[i];
      const r = Math.hypot(l.w, l.d) / 2 + PAD_APRON + 11;
      l._c = Math.cos(l.yaw);
      l._s = Math.sin(l.yaw);
      A.cx[i] = l.cx;
      A.cz[i] = l.cz;
      A.c[i] = l._c;
      A.s[i] = l._s;
      A.hw[i] = l.w * 0.5;
      A.hd[i] = l.d * 0.5;
      A.y[i] = l.y;
      A.r[i] = r;
      range(i, q);
      for (let cx = q[0]; cx <= q[1]; cx++) for (let cz = q[2]; cz <= q[3]; cz++) start[cx * NC + cz + 1]++;
    }
    for (let i = 0; i < NC * NC; i++) start[i + 1] += start[i];
    const items = new Uint32Array(start[NC * NC]);
    const fill = new Uint32Array(NC * NC);
    for (let i = 0; i < n; i++) {
      range(i, q);
      for (let cx = q[0]; cx <= q[1]; cx++) {
        for (let cz = q[2]; cz <= q[3]; cz++) {
          const c = cx * NC + cz;
          items[start[c] + fill[c]++] = i;
        }
      }
    }
    this.NC = NC;
    this.cStart = start;
    this.cItems = items;
    // point queries: 32 m grid of lot indices (lot order inside a cell = tie-break order of apply)
    this.grid = buildCsrGrid(32, (emit) => {
      for (let i = 0; i < n; i++) emit(A.cx[i] - A.r[i], A.cz[i] - A.r[i], A.cx[i] + A.r[i], A.cz[i] + A.r[i], i);
    });
  }

  /**
   * applyTile(cx, cz, n, step, padD, padY, padIn) → number of candidate lots. The search of
   * apply() for every vertex of a chunk lattice at once (n × n vertices `step` m apart,
   * row-major by z): padIn[v] = 1 inside a lot (padY[v] = lot.y), else padD[v] = distance to the
   * nearest lot (Infinity = none within reach) and padY[v] its y; feed them to padTail.
   * Bit-identical to apply() per vertex (lots are visited in the same order).
   */
  applyTile(cx, cz, n, step, padD, padY, padIn) {
    const c = cx * this.NC + cz;
    const a = this.cStart[c];
    const b = this.cStart[c + 1];
    if (a === b) return 0;
    padD.fill(Infinity);
    padIn.fill(0);
    const A = this.soa;
    const x0 = cx * CONFIG.CHUNK - CONFIG.WORLD_HALF;
    const z0 = cz * CONFIG.CHUNK - CONFIG.WORLD_HALF;
    const inv = 1 / step;
    // beyond the apron + the widest blend a lot changes nothing (see padTail)
    const far = PAD_APRON + 10;
    for (let i = a; i < b; i++) {
      const li = this.cItems[i];
      const lcx = A.cx[li];
      const lcz = A.cz[li];
      const r = A.r[li];
      let i0 = Math.ceil((lcx - r - x0) * inv);
      let i1 = Math.floor((lcx + r - x0) * inv);
      let j0 = Math.ceil((lcz - r - z0) * inv);
      let j1 = Math.floor((lcz + r - z0) * inv);
      if (i0 < 0) i0 = 0;
      if (j0 < 0) j0 = 0;
      if (i1 > n - 1) i1 = n - 1;
      if (j1 > n - 1) j1 = n - 1;
      if (i0 > i1 || j0 > j1) continue;
      const lc = A.c[li];
      const ls = A.s[li];
      const hw = A.hw[li];
      const hd = A.hd[li];
      const ly = A.y[li];
      for (let jz = j0; jz <= j1; jz++) {
        const dz = z0 + jz * step - lcz;
        const row = jz * n;
        for (let jx = i0; jx <= i1; jx++) {
          const v = row + jx;
          if (padIn[v] !== 0) continue;
          const dx = x0 + jx * step - lcx;
          const lx = Math.abs(dx * lc - dz * ls) - hw;
          const lz = Math.abs(dx * ls + dz * lc) - hd;
          if (lx <= 0 && lz <= 0) {
            padIn[v] = 1;
            padY[v] = ly;
            continue;
          }
          // hypot(a, b) ≥ max(a, b): a lot that cannot beat the current nearest (or lies beyond
          // the blend reach) is skipped without the square root
          const m = lx > lz ? lx : lz;
          if (m >= far || m >= padD[v]) continue;
          const d = Math.hypot(lx > 0 ? lx : 0, lz > 0 ? lz : 0);
          if (d < padD[v]) {
            padD[v] = d;
            padY[v] = ly;
          }
        }
      }
    }
    return b - a;
  }

  apply(x, z, h, out) {
    out.y = h;
    out.inside = null;
    const g = this.grid;
    const cell = csrCell(g, x, z);
    if (cell < 0) return out;
    const A = this.soa;
    let bd = Infinity;
    let by = h;
    for (let i = g.start[cell], e = g.start[cell + 1]; i < e; i++) {
      const l = g.items[i];
      const dx = x - A.cx[l];
      const dz = z - A.cz[l];
      const lx = Math.abs(dx * A.c[l] - dz * A.s[l]) - A.hw[l];
      const lz = Math.abs(dx * A.s[l] + dz * A.c[l]) - A.hd[l];
      if (lx <= 0 && lz <= 0) {
        out.y = A.y[l];
        out.inside = this.lots[l];
        return out;
      }
      const d = Math.hypot(lx > 0 ? lx : 0, lz > 0 ? lz : 0);
      if (d < bd) {
        bd = d;
        by = A.y[l];
      }
    }
    if (bd === Infinity) return out;
    out.y = padTail(bd, by, h);
    return out;
  }
}

/**
 * padTail(bd, by, h) → terrain height near (not inside) a lot pad: bd = distance to the nearest
 * lot, by = its y, h = natural height. A level apron around the pad (the terrain lattice is 4 m:
 * lot edges stay level), then the blend back to the natural ground over 3–10 m.
 */
export function padTail(bd, by, h) {
  if (bd <= PAD_APRON) return by;
  let bw = 3 + Math.abs(by - h) * 0.9;
  if (bw > 10) bw = 10;
  const e = bd - PAD_APRON;
  if (e >= bw) return h;
  const u = e / bw;
  return h + (by - h) * (1 - u * u * (3 - 2 * u));
}
