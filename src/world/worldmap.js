// MUGEN CITY — 無限島 world system (G.world, ARCHITECTURE §8.2).
//
// The island layout lives in island.js (hand-authored shapes), heights in heightfield.js (global
// 8 m grid + carved water + 4 m lattice tiles), ground cover in surface.js and the map image in
// mapimage.js. This file is the system: it builds everything at load (time-sliced through
// G.jobs, with loading progress), owns the district table, water bodies, lots, POIs, and
// answers every query.
//
// Heights: `heightAt` interpolates the 4 m lattice of final heights (natural terrain through the
// registered flattener) with exactly the triangulation of the terrain meshes and the Rapier
// heightfields, so ray casts, wheels and queries always agree. `baseHeightAt` is the natural
// terrain; `setFlattener(fn)` installs the road / lot flattening (stage 1 ships a placeholder one
// for the small street grid around downtown).

import { Vector3 } from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { RNG, hash2 } from '../core/rng.js';
import * as HF from './heightfield.js';
import * as I from './island.js';
import * as S from './surface.js';
import { CITY_Y, PLATEAU_R, PLATEAU_BLEND } from './landform.js';
import { getRoadNet, corridorAt, flattenHeight, rectClearance, CURB_H, GRID_N, GRID_STEP } from './roadnet.js';
import { GridHash } from './geo2d.js';
import { createMap } from './mapimage.js';

const SIZE = CONFIG.WORLD_SIZE;
const HALF = CONFIG.WORLD_HALF;
const CHUNK = CONFIG.CHUNK;
const STEP = HF.STEP;
const PAD_MARGIN = 6;
const PAD_BLEND = 14;
const LOT_GAP = 1.5;
const LOT_SETBACK = 0.75;
/** island bounding box (land of every island, metres) */
const ISLAND_BOX = { x0: -6300, z0: -7100, x1: 7700, z1: 7200 };
const MAIN_BOX = { x0: -6200, z0: -6700, x1: 5400, z1: 2950 };

let net = null;
/** terrain pads of lots outside the flat plateau: {cx, cz, hw, hd, cos, sin, y, r} */
const pads = [];
let padHash = null;
/** @type {any[]} */
let lots = [];
/** @type {Map<number, any[]>} */
const lotsByChunk = new Map();
let lotHash = null;
/** @type {any[]} */
let pois = [];
/** @type {Map<string, any[]>} */
const poisByType = new Map();
const NO_LOTS = [];
const _corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0 };
const _splat = new Float32Array(16);
const _wq = { level: -Infinity, dist: Infinity, kind: 0, width: 0 };
let districts = [];
let map = null;
let biomeCells = null;

// ------------------------------------------------------------------------------------------------
// placeholder flattener (stage 1): flat city plateau + lot pads + roadnet corridors
// ------------------------------------------------------------------------------------------------

function padHeight(x, z, h) {
  const bucket = padHash ? padHash.at(x, z) : pads;
  if (!bucket) return h;
  for (let i = 0; i < bucket.length; i++) {
    const p = bucket[i];
    const dx = x - p.cx;
    const dz = z - p.cz;
    if (dx > p.r || dx < -p.r || dz > p.r || dz < -p.r) continue;
    const lx = Math.abs(dx * p.cos - dz * p.sin) - p.hw;
    const lz = Math.abs(dx * p.sin + dz * p.cos) - p.hd;
    const d = Math.hypot(lx > 0 ? lx : 0, lz > 0 ? lz : 0);
    if (d >= PAD_MARGIN + PAD_BLEND) continue;
    if (d <= PAD_MARGIN) {
      h = p.y;
    } else {
      const u = (d - PAD_MARGIN) / PAD_BLEND;
      h += (p.y - h) * (1 - u * u * (3 - 2 * u));
    }
  }
  return h;
}

function placeholderFlatten(x, z, h) {
  const r2 = x * x + z * z;
  const R = PLATEAU_R;
  if (r2 <= R * R) h = CITY_Y;
  else if (r2 < (R + PLATEAU_BLEND) * (R + PLATEAU_BLEND)) {
    const u = (Math.sqrt(r2) - R) / PLATEAU_BLEND;
    h = CITY_Y + (h - CITY_Y) * u * u * (3 - 2 * u);
  }
  if (pads.length) h = padHeight(x, z, h);
  return net ? flattenHeight(net, x, z, h) : h;
}

// ------------------------------------------------------------------------------------------------
// districts
// ------------------------------------------------------------------------------------------------

function buildDistricts() {
  const D = I.DISTRICT_DEFS;
  const stats = D.map(() => ({ n: 0, sx: 0, sz: 0, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }));
  const g = HF.state.district;
  const DN = HF.DN;
  const DS = HF.DS;
  for (let iz = 0; iz < DN; iz++) {
    for (let ix = 0; ix < DN; ix++) {
      const id = g[iz * DN + ix];
      if (id === 255) continue;
      const s = stats[id];
      const x = ix * DS - HALF;
      const z = iz * DS - HALF;
      s.n++;
      s.sx += x;
      s.sz += z;
      if (x < s.x0) s.x0 = x;
      if (z < s.z0) s.z0 = z;
      if (x > s.x1) s.x1 = x;
      if (z > s.z1) s.z1 = z;
    }
  }
  districts = D.map((d, i) => {
    const s = stats[i];
    const area = s.n * DS * DS;
    const center = s.n ? { x: s.sx / s.n, z: s.sz / s.n } : d.seed ? { x: d.seed[0], z: d.seed[1] } : d.circle ? { x: d.circle[0], z: d.circle[1] } : { x: 0, z: 0 };
    if (d.circle) {
      center.x = d.circle[0];
      center.z = d.circle[1];
    }
    const radius = d.circle ? d.circle[2] : Math.max(60, Math.sqrt(area / Math.PI) * 1.15);
    return {
      index: i,
      id: d.id,
      name: d.name,
      type: d.type,
      style: d.style,
      kind: d.kind,
      wealth: d.wealth,
      density: d.density,
      baseY: d.baseY,
      flatness: d.flatness,
      biome: d.biome,
      color: d.color,
      center,
      radius,
      area,
      bounds: s.n ? { x0: s.x0 - DS / 2, z0: s.z0 - DS / 2, x1: s.x1 + DS / 2, z1: s.z1 + DS / 2 } : null,
      /** shape: {circle:[x, z, r]} for towns, {seed:[x, z]} Voronoi cell otherwise */
      shape: d.circle ? { circle: d.circle.slice() } : d.seed ? { seed: d.seed.slice(), weight: d.weight } : { islet: d.islet },
      city: d.kind === 'city' ? 'ムゲンシティ' : null,
    };
  });
}

function districtObj(x, z) {
  const i = HF.districtIndex(x, z);
  return i < 255 ? districts[i] : null;
}

// ------------------------------------------------------------------------------------------------
// water bodies + index
// ------------------------------------------------------------------------------------------------

const WCELL = 128;
const WSIDE = SIZE / WCELL;
/** @type {Map<number, any[]>} */
const waterCells = new Map();
const waterBodies = [];

function wkey(ix, iz) {
  return iz * WSIDE + ix;
}
function waterInsert(x0, z0, x1, z1, entry) {
  const ix0 = Math.max(0, Math.floor((x0 + HALF) / WCELL));
  const ix1 = Math.min(WSIDE - 1, Math.floor((x1 + HALF) / WCELL));
  const iz0 = Math.max(0, Math.floor((z0 + HALF) / WCELL));
  const iz1 = Math.min(WSIDE - 1, Math.floor((z1 + HALF) / WCELL));
  for (let iz = iz0; iz <= iz1; iz++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      const k = wkey(ix, iz);
      let list = waterCells.get(k);
      if (!list) waterCells.set(k, (list = []));
      list.push(entry);
    }
  }
}

function buildWater() {
  waterBodies.length = 0;
  waterCells.clear();
  const st = HF.state;
  // lake
  const lo = st.lakeOutline;
  const points = [];
  let lx0 = Infinity;
  let lz0 = Infinity;
  let lx1 = -Infinity;
  let lz1 = -Infinity;
  for (let i = 0; i < lo.length; i += 2) {
    points.push({ x: lo[i], z: lo[i + 1] });
    lx0 = Math.min(lx0, lo[i]);
    lx1 = Math.max(lx1, lo[i]);
    lz0 = Math.min(lz0, lo[i + 1]);
    lz1 = Math.max(lz1, lo[i + 1]);
  }
  const lake = {
    type: 'lake', id: I.LAKE.id, name: I.LAKE.name, level: I.LAKE.level,
    x: (lx0 + lx1) / 2, z: (lz0 + lz1) / 2, radius: Math.max(lx1 - lx0, lz1 - lz0) / 2 + 60,
    points, bounds: { x0: lx0 - 60, z0: lz0 - 60, x1: lx1 + 60, z1: lz1 + 60 },
    dam: { x: I.DAM.x, z: I.DAM.z, yaw: I.DAM.yaw, width: I.DAM.width, crest: I.DAM.crest },
  };
  waterBodies.push(lake);
  waterInsert(lx0 - 60, lz0 - 60, lx1 + 60, lz1 + 60, { kind: 2, body: lake, i: 0 });
  // rivers
  for (const r of st.rivers) {
    const pts = r.pts.map((p) => ({ x: p.x, y: p.y, z: p.z, w: p.w, s: p.s }));
    let w = 0;
    for (const p of pts) w += p.w;
    const mid = pts[pts.length >> 1];
    const body = {
      type: 'river', id: r.id, name: r.name, level: pts[0].y, levelEnd: pts[pts.length - 1].y,
      x: mid.x, z: mid.z, points: pts, width: w / pts.length, length: r.length,
    };
    waterBodies.push(body);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const m = Math.max(a.w, b.w) * 0.5 + 30;
      waterInsert(Math.min(a.x, b.x) - m, Math.min(a.z, b.z) - m, Math.max(a.x, b.x) + m, Math.max(a.z, b.z) + m, { kind: 1, body, i });
    }
  }
  // ponds
  for (const p of st.ponds) {
    const body = { type: 'pond', id: 'pond_' + Math.round(p.x) + '_' + Math.round(p.z), level: p.level, x: p.x, z: p.z, radius: p.r };
    waterBodies.push(body);
    waterInsert(p.x - p.r - 30, p.z - p.r - 30, p.x + p.r + 30, p.z + p.r + 30, { kind: 3, body, i: 0 });
  }
}

/**
 * waterQuery(x, z, out) → out {level, dist, kind, width}: the nearest inland water around
 * (x, z): dist = metres to its edge (0 inside), kind 1 river / 2 lake / 3 pond (0 none).
 */
function waterQuery(x, z, out) {
  out.level = -Infinity;
  out.dist = Infinity;
  out.kind = 0;
  out.width = 0;
  const ix = Math.floor((x + HALF) / WCELL);
  const iz = Math.floor((z + HALF) / WCELL);
  if (ix < 0 || iz < 0 || ix >= WSIDE || iz >= WSIDE) return out;
  const list = waterCells.get(wkey(ix, iz));
  if (!list) return out;
  const nz = HF.noise();
  for (let k = 0; k < list.length; k++) {
    const e = list[k];
    let d;
    let level;
    let width = 0;
    if (e.kind === 1) {
      const pts = e.body.points;
      const a = pts[e.i];
      const b = pts[e.i + 1];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const l2 = ex * ex + ez * ez || 1;
      let t = ((x - a.x) * ex + (z - a.z) * ez) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cd = Math.hypot(x - a.x - ex * t, z - a.z - ez * t);
      width = a.w + (b.w - a.w) * t;
      d = cd - width * 0.5;
      level = a.y + (b.y - a.y) * t;
    } else if (e.kind === 2) {
      const sd = HF.lakeDistance(x, z) + 9 * nz.a.s(x / 90, z / 90);
      d = -sd;
      level = e.body.level;
    } else {
      const p = e.body;
      d = Math.hypot(x - p.x, z - p.z) * (1 + 0.15 * nz.a.s(x / 25, z / 25)) - p.radius;
      level = p.level;
    }
    if (d < 0) d = 0;
    if (d < out.dist) {
      out.dist = d;
      out.level = level;
      out.kind = e.kind;
      out.width = width;
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// lots
// ------------------------------------------------------------------------------------------------

const YAW = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };
const OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' };
const PARK_BLOCK = { i: 1, j: 5 };
const PLAZA_BLOCK = { i: 4, j: 3 };

function addLot(cx, cz, w, d, yaw, zone, kind, y) {
  const dd = districtObj(cx, cz);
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
    district: dd ? dd.id : 'satoyama',
    zone,
    kind,
    /** POI occupying this lot, or null */
    poi: null,
    seed: hash2(Math.round(cx * 4), Math.round(cz * 4), CONFIG.WORLD_SEED | 0),
    /** parking bays (zone 'parking' only): [{x, y, z, yaw, kind: 'lot', lot}] */
    spots: null,
  };
  lots.push(lot);
  return lot;
}

function addPad(cx, cz, w, d, yaw, y) {
  const r = Math.hypot(w, d) * 0.5 + PAD_MARGIN + PAD_BLEND + 2;
  pads.push({ cx, cz, hw: w * 0.5, hd: d * 0.5, cos: Math.cos(yaw), sin: Math.sin(yaw), y, r });
}

function indexPads() {
  padHash = new GridHash(64);
  for (const p of pads) padHash.insert(p.cx - p.r, p.cz - p.r, p.cx + p.r, p.cz + p.r, p);
}

/** zoning of a placeholder grid lot by district style */
function gridZone(style, rng, lw, ld) {
  const roll = rng.next();
  if (style === 'downtown') {
    const zone = roll < 0.42 ? 'commercial' : 'office';
    return [zone, zone === 'commercial' ? 'shop' : lw * ld > 1500 && roll > 0.7 ? 'tower' : 'office'];
  }
  if (style === 'neon') return roll < 0.8 ? ['commercial', 'shop'] : ['office', 'office'];
  if (style === 'oldtown' || style === 'residential' || style === 'hills') {
    const big = lw * ld > 1100;
    const zone = (big && style !== 'oldtown') || roll < 0.2 ? 'residential' : roll < 0.35 && style === 'oldtown' ? 'commercial' : 'house';
    return [zone, zone === 'residential' ? 'apartment' : zone === 'commercial' ? 'shop' : 'house'];
  }
  return ['industrial', roll < 0.5 ? 'warehouse' : 'factory'];
}

function buildGridLots() {
  const rng = new RNG(((CONFIG.WORLD_SEED >>> 0) ^ 0x10751075) >>> 0);
  const mid = (GRID_N - 1) / 2;
  const PATTERNS = {
    downtown: [[2, 2], [2, 2], [3, 2], [2, 3]],
    neon: [[3, 2], [2, 3], [3, 3], [4, 2]],
    residential: [[4, 2], [3, 2], [2, 4], [2, 3], [5, 2]],
    oldtown: [[4, 2], [5, 2], [4, 3], [3, 2]],
    industrial: [[2, 1], [1, 2], [2, 2], [1, 1]],
  };
  const enclosed = (i, j) =>
    i >= 0 && j >= 0 && i < GRID_N - 1 && j < GRID_N - 1 &&
    net.gridSeg.has('v:' + i + ':' + j) && net.gridSeg.has('v:' + (i + 1) + ':' + j) &&
    net.gridSeg.has('h:' + i + ':' + j) && net.gridSeg.has('h:' + i + ':' + (j + 1));
  const nearestEnclosed = (want, avoid) => {
    let best = want;
    let bestD = Infinity;
    for (let i = 0; i < GRID_N - 1; i++) {
      for (let j = 0; j < GRID_N - 1; j++) {
        if (!enclosed(i, j) || (avoid && avoid.i === i && avoid.j === j)) continue;
        const d = Math.abs(i - want.i) + Math.abs(j - want.j) + (i === want.i || j === want.j ? 0 : 0.5);
        if (d < bestD) {
          bestD = d;
          best = { i, j };
        }
      }
    }
    return best;
  };
  const plazaBlock = nearestEnclosed(PLAZA_BLOCK, null);
  const parkBlock = nearestEnclosed(PARK_BLOCK, plazaBlock);
  for (let i = 0; i < GRID_N - 1; i++) {
    for (let j = 0; j < GRID_N - 1; j++) {
      const xL = (i - mid) * GRID_STEP;
      const zT = (j - mid) * GRID_STEP;
      const road = {
        W: net.gridSeg.get('v:' + i + ':' + j),
        E: net.gridSeg.get('v:' + (i + 1) + ':' + j),
        N: net.gridSeg.get('h:' + i + ':' + j),
        S: net.gridSeg.get('h:' + i + ':' + (j + 1)),
      };
      const inset = (s) => (s ? s.half + s.sidewalkWidth + LOT_SETBACK : LOT_GAP * 0.5);
      const x0 = xL + inset(road.W);
      const x1 = xL + GRID_STEP - inset(road.E);
      const z0 = zT + inset(road.N);
      const z1 = zT + GRID_STEP - inset(road.S);
      const bw = x1 - x0;
      const bd = z1 - z0;
      const dd = districtObj((x0 + x1) * 0.5, (z0 + z1) * 0.5);
      let style = dd ? dd.style : 'downtown';
      if (!PATTERNS[style]) style = style === 'hills' ? 'residential' : style === 'port' ? 'industrial' : 'downtown';
      const frontSide = (want) => {
        if (road[want]) return want;
        if (road[OPPOSITE[want]]) return OPPOSITE[want];
        return road.N ? 'N' : road.S ? 'S' : road.E ? 'E' : 'W';
      };
      const widest = () => {
        let best = 'S';
        let bw2 = -1;
        for (const k of ['S', 'N', 'E', 'W']) {
          if (road[k] && road[k].width > bw2) {
            bw2 = road[k].width;
            best = k;
          }
        }
        return best;
      };
      const place = (cx, cz, lw, ld, side, zone, kind) => {
        if (rectClearance(net, cx, cz, lw * 0.5, ld * 0.5) < 0.2) return null;
        const ns = side === 'N' || side === 'S';
        return addLot(cx, cz, ns ? lw : ld, ns ? ld : lw, YAW[side], zone, kind, CITY_Y);
      };
      const special = i === parkBlock.i && j === parkBlock.j ? 'park' : i === plazaBlock.i && j === plazaBlock.j ? 'plaza' : null;
      const pick = rng.pick(PATTERNS[style]);
      if (special) {
        place((x0 + x1) * 0.5, (z0 + z1) * 0.5, bw, bd, widest(), special, special);
        continue;
      }
      const cols = pick[0];
      const rows = pick[1];
      const lw = (bw - (cols - 1) * LOT_GAP) / cols;
      const ld = (bd - (rows - 1) * LOT_GAP) / rows;
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const cx = x0 + lw * 0.5 + c * (lw + LOT_GAP);
          const cz = z0 + ld * 0.5 + r * (ld + LOT_GAP);
          let side;
          if (rows === 2) side = frontSide(r === 0 ? 'N' : 'S');
          else if (cols === 2) side = frontSide(c === 0 ? 'W' : 'E');
          else if (rows === 1 && cols === 1) side = widest();
          else if (rows === 1) side = frontSide(rng.chance(0.5) ? 'N' : 'S');
          else if (r === 0) side = frontSide('N');
          else if (r === rows - 1) side = frontSide('S');
          else side = frontSide(c === 0 ? 'W' : 'E');
          const lotStyle = districtObj(cx, cz);
          const [zone, kind] = gridZone(lotStyle ? lotStyle.style : style, rng, lw, ld);
          place(cx, cz, lw, ld, side, zone, kind);
        }
      }
    }
  }
}

/**
 * Small lot clusters for the towns and the city districts the placeholder street grid does not
 * reach (stage 2 regenerates all lots on the real road network). Two rows of lots face a shared
 * lane; every lot sits on a flat pad.
 */
const CLUSTERS = [
  { at: 'fishing_town', x: -1480, z: -5760, rot: 0.1, n: 4, w: 22, d: 20, mix: [['house', 'house'], ['commercial', 'shop'], ['house', 'house'], ['industrial', 'warehouse'], ['house', 'house'], ['commercial', 'shop'], ['house', 'house'], ['residential', 'apartment']] },
  { at: 'onsen_town', x: 1500, z: -2640, rot: -0.3, n: 3, w: 30, d: 26, mix: [['commercial', 'ryokan'], ['house', 'house'], ['commercial', 'ryokan'], ['commercial', 'shop'], ['house', 'house'], ['commercial', 'ryokan']] },
  { at: 'desert_town', x: -4000, z: 900, rot: 0.15, n: 4, w: 24, d: 22, mix: [['house', 'house'], ['commercial', 'shop'], ['house', 'house'], ['commercial', 'shop'], ['house', 'house'], ['industrial', 'warehouse'], ['house', 'house'], ['commercial', 'shop']] },
  { at: 'farm_village', x: 3400, z: -2400, rot: -0.2, n: 3, w: 40, d: 34, mix: [['farm', 'farm'], ['house', 'house'], ['farm', 'farm'], ['house', 'house'], ['house', 'house'], ['farm', 'farm']] },
  { at: 'beach', x: -500, z: 2230, rot: 0.02, n: 4, w: 34, d: 30, mix: [['commercial', 'hotel'], ['commercial', 'shop'], ['residential', 'apartment'], ['commercial', 'shop'], ['commercial', 'hotel'], ['residential', 'apartment'], ['commercial', 'shop'], ['house', 'house']] },
  { at: 'port', x: 2650, z: -150, rot: 0.2, n: 3, w: 46, d: 40, mix: [['industrial', 'warehouse'], ['industrial', 'warehouse'], ['industrial', 'factory'], ['industrial', 'warehouse'], ['industrial', 'warehouse'], ['industrial', 'factory']] },
  { at: 'industrial', x: 1950, z: -330, rot: 0, n: 3, w: 44, d: 38, mix: [['industrial', 'factory'], ['industrial', 'warehouse'], ['industrial', 'factory'], ['industrial', 'warehouse'], ['industrial', 'factory'], ['industrial', 'warehouse']] },
  { at: 'hills', x: -150, z: -1450, rot: 0.25, n: 3, w: 30, d: 28, mix: [['house', 'villa'], ['house', 'villa'], ['residential', 'apartment'], ['house', 'villa'], ['house', 'villa'], ['house', 'villa']] },
  { at: 'university', x: -1450, z: -850, rot: 0.1, n: 2, w: 56, d: 44, mix: [['special', 'school'], ['office', 'office'], ['special', 'school'], ['residential', 'apartment']] },
  { at: 'res_south', x: 520, z: 1350, rot: 0, n: 4, w: 24, d: 22, mix: [['house', 'house'], ['residential', 'apartment'], ['house', 'house'], ['commercial', 'shop'], ['house', 'house'], ['house', 'house'], ['residential', 'apartment'], ['house', 'house']] },
  { at: 'res_west', x: -1450, z: 600, rot: -0.1, n: 3, w: 22, d: 20, mix: [['house', 'house'], ['house', 'house'], ['commercial', 'shop'], ['house', 'house'], ['residential', 'apartment'], ['house', 'house']] },
  { at: 'res_north', x: 900, z: -1050, rot: 0.15, n: 3, w: 22, d: 20, mix: [['house', 'house'], ['residential', 'apartment'], ['house', 'house'], ['house', 'house'], ['commercial', 'shop'], ['house', 'house']] },
  { at: 'res_east', x: 2300, z: 1550, rot: 0, n: 3, w: 24, d: 22, mix: [['residential', 'apartment'], ['house', 'house'], ['commercial', 'shop'], ['house', 'house'], ['residential', 'apartment'], ['house', 'house']] },
  { at: 'stadium', x: 1500, z: 450, rot: 0, n: 2, w: 40, d: 34, mix: [['commercial', 'shop'], ['office', 'office'], ['commercial', 'shop'], ['parking', 'parking']] },
];

function buildClusterLots() {
  const out = {};
  for (const C of CLUSTERS) {
    const list = [];
    out[C.at] = list;
    const c = Math.cos(C.rot);
    const s = Math.sin(C.rot);
    const gap = 12; // the lane between the two rows
    const span = C.n * C.w + (C.n - 1) * 3;
    // one flat pad for the whole cluster (lots + lane) at its mean natural height
    let ysum = 0;
    for (let k = 0; k < 5; k++) ysum += HF.baseHeight(C.x + (k - 2) * span * 0.2 * c, C.z + (k - 2) * span * 0.2 * s);
    const y = Math.round(Math.max(1.5, ysum / 5) * 10) / 10;
    addPad(C.x, C.z, span + 4, 2 * C.d + gap + 4, -C.rot, y);
    for (let row = 0; row < 2; row++) {
      for (let k = 0; k < C.n; k++) {
        // local frame: u along the lane, v across (row 0 north of the lane, row 1 south)
        const u = -span / 2 + C.w / 2 + k * (C.w + 3);
        const v = (row === 0 ? -1 : 1) * (gap / 2 + C.d / 2);
        const cx = C.x + u * c - v * s;
        const cz = C.z + u * s + v * c;
        // the lot faces the lane: row 0 faces +v, row 1 faces −v (rotated by the cluster)
        const fx = row === 0 ? -s : s;
        const fz = row === 0 ? c : -c;
        const yaw = Math.atan2(fx, fz);
        if (net && rectClearance(net, cx, cz, Math.hypot(C.w, C.d) * 0.5, Math.hypot(C.w, C.d) * 0.5) < 2) continue;
        if (HF.coastAt(cx, cz) < 30) continue;
        const [zone, kind] = C.mix[(row * C.n + k) % C.mix.length];
        list.push(addLot(cx, cz, C.w, C.d, yaw, zone, kind, y));
      }
    }
  }
  return out;
}

/** lot beyond a dead end: `ahead` meters past the end node, `side` meters to the right */
function addEndLot(node, ahead, side, w, d, zone, kind) {
  const arm = node.arms[0];
  const fx = -arm.dx;
  const fz = -arm.dz;
  const cx = node.x + fx * (ahead + d * 0.5) + -fz * side;
  const cz = node.z + fz * (ahead + d * 0.5) + fx * side;
  const yaw = Math.atan2(-fx, -fz);
  const lot = addLot(cx, cz, w, d, yaw, zone, kind, node.y);
  addPad(cx, cz, w, d, yaw, node.y);
  return lot;
}

function lotLocal(lot, x, z, out) {
  const dx = x - lot.cx;
  const dz = z - lot.cz;
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  out.x = dx * c - dz * s;
  out.z = dx * s + dz * c;
  return out;
}

/** lot-local (lx, lz) → world; local +z points along the lot's front direction */
function lotWorld(lot, lx, lz, out) {
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  out.x = lot.cx + lx * c + lz * s;
  out.z = lot.cz - lx * s + lz * c;
  return out;
}

function indexLots() {
  lotsByChunk.clear();
  lotHash = new GridHash(64);
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i];
    const key = Math.floor((lot.cx + HALF) / CHUNK) * 64 + Math.floor((lot.cz + HALF) / CHUNK);
    let list = lotsByChunk.get(key);
    if (!list) {
      list = [];
      lotsByChunk.set(key, list);
    }
    list.push(lot);
    const r = Math.hypot(lot.w, lot.d) * 0.5;
    lotHash.insert(lot.cx - r, lot.cz - r, lot.cx + r, lot.cz + r, lot);
  }
}

function buildParkingBays(lot) {
  const spots = [];
  const p = { x: 0, z: 0 };
  const rows = Math.max(1, Math.floor((lot.d - 5) / 8));
  const cols = Math.max(1, Math.floor((lot.w - 4) / 2.8));
  for (let r = 0; r < rows; r++) {
    const lz = -lot.d * 0.5 + 4 + r * 8;
    for (let c = 0; c < cols; c++) {
      const lx = -(cols - 1) * 1.4 + c * 2.8;
      lotWorld(lot, lx, lz, p);
      spots.push({ x: p.x, y: lot.y, z: p.z, yaw: lot.yaw + (r % 2 ? Math.PI : 0), kind: 'lot', segment: null, lot: lot.id });
    }
  }
  lot.spots = spots;
}

const _local = { x: 0, z: 0 };

function lotAtPoint(x, z) {
  if (!lotHash) return null;
  const bucket = lotHash.at(x, z);
  if (!bucket) return null;
  for (let i = 0; i < bucket.length; i++) {
    const lot = bucket[i];
    lotLocal(lot, x, z, _local);
    if (Math.abs(_local.x) <= lot.w * 0.5 && Math.abs(_local.z) <= lot.d * 0.5) return lot;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------
// POIs
// ------------------------------------------------------------------------------------------------

// [type, name, anchor x, anchor z, zone override]
const POI_PLAN = [
  ['safehouse', 'セーフハウス 本町', -300, 150, 'residential'], // faces the park across the street
  ['hospital', 'ムゲン総合病院', 165, 165, 'special'],
  ['police_station', 'ムゲン中央警察署', -165, -165, 'special'],
  ['fire_station', 'ムゲン消防署', -275, -165, 'special'],
  ['gun_shop', 'ガンショップ 鉄心', 55, 165, 'commercial'],
  ['clothing_shop', 'ブティック ハナミ', -55, -55, 'commercial'],
  ['convenience_store', 'コンビニ ミナト24 セントラル店', -55, 55, 'commercial'],
  ['restaurant', 'ラーメン 無限軒', 55, 55, 'commercial'],
  ['bar', 'バー 月あかり', 165, -55, 'commercial'],
  ['bank', 'ムゲン銀行 本店', -55, -165, 'commercial'],
  ['hotel', 'ホテル グランムゲン', 165, -165, 'commercial'],
  ['arcade', 'ゲームセンター ピコピコ', -165, 55, 'commercial'],
  ['casino', 'カジノ 七福', 55, -165, 'commercial'],
  ['barber', 'ヘアサロン カミカゼ', -165, -55, 'commercial'],
  ['pawn_shop', '質屋 まるふく', -55, 165, 'commercial'],
  ['gym', 'ムゲンフィットネス', -165, 165, 'commercial'],
  ['parking', 'セントラルパーキング', 165, 55, 'parking'],
  ['safehouse', 'セーフハウス セントラル', 165, -165, 'residential'],
  ['convenience_store', 'コンビニ ミナト24 住宅街店', -275, -55, 'commercial'],
  ['gas_station', 'ムゲン石油 西口', -385, -55, 'special'],
  ['restaurant', '定食 さくら', -55, 275, 'commercial'],
  ['clothing_shop', '古着屋 ミドリ', -55, -275, 'commercial'],
  ['parking', '住宅街パーキング', -275, 275, 'parking'],
  ['safehouse', 'セーフハウス 北町', -55, -385, 'residential'],
  ['safehouse', 'セーフハウス 南町', 55, 385, 'residential'],
  ['safehouse', 'セーフハウス 西町', -385, 275, 'residential'],
  ['car_dealer', 'ムゲンモータース', 275, -55, 'special'],
  ['mod_garage', 'チューニング工房 ハヤテ', 385, -55, 'industrial'],
  ['paint_shop', 'ペイント工房 イロドリ', 385, 55, 'industrial'],
  ['convenience_store', 'コンビニ ミナト24 ネオン街店', 275, 55, 'commercial'],
  ['parking', 'ネオン街パーキング', 275, 165, 'parking'],
  ['safehouse', 'セーフハウス 裏通り', 385, 275, 'residential'],
  ['shrine', '無限神社', -385, -385, 'special'],
  ['temple', '旧市街 慈光寺', -275, -385, 'special'],
];

/** POIs placed on the cluster lots: [cluster, slot index, type, name, zone] */
const CLUSTER_POIS = [
  ['fishing_town', 0, 'safehouse', 'セーフハウス 港町', 'house'],
  ['fishing_town', 1, 'restaurant', '海鮮食堂 はまかぜ', 'commercial'],
  ['fishing_town', 5, 'convenience_store', 'コンビニ ミナト24 北港店', 'commercial'],
  ['fishing_town', 3, 'lumber_mill', '北港製材所', 'industrial'],
  ['onsen_town', 0, 'onsen', '湯けむり温泉 天の湯', 'special'],
  ['onsen_town', 2, 'hotel', '旅館 山ざくら', 'commercial'],
  ['onsen_town', 1, 'safehouse', 'セーフハウス 湯の里', 'house'],
  ['onsen_town', 3, 'restaurant', 'そば処 霧の庵', 'commercial'],
  ['desert_town', 0, 'safehouse', 'セーフハウス 砂の家', 'house'],
  ['desert_town', 1, 'bar', 'サルーン 砂嵐', 'commercial'],
  ['desert_town', 3, 'convenience_store', 'コンビニ ミナト24 砂漠店', 'commercial'],
  ['desert_town', 5, 'mod_garage', 'オフロード工房 サソリ', 'industrial'],
  ['farm_village', 0, 'farm', 'ムゲン農場', 'farm'],
  ['farm_village', 1, 'safehouse', 'セーフハウス 農村', 'house'],
  ['farm_village', 3, 'restaurant', '農家レストラン いなほ', 'commercial'],
  ['beach', 0, 'hotel', 'ビーチホテル マリンブルー', 'commercial'],
  ['beach', 1, 'restaurant', '海の家 なみのり', 'commercial'],
  ['beach', 3, 'clothing_shop', 'サーフショップ ウネリ', 'commercial'],
  ['beach', 2, 'safehouse', 'セーフハウス 浜辺', 'residential'],
  ['university', 0, 'hospital', 'ムゲン大学病院', 'special'],
  ['res_south', 3, 'convenience_store', 'コンビニ ミナト24 南町店', 'commercial'],
  ['res_west', 2, 'restaurant', 'カフェ こもれび', 'commercial'],
  ['res_north', 4, 'barber', '理容 すずらん', 'commercial'],
  ['res_east', 2, 'pawn_shop', 'リサイクル 宝島', 'commercial'],
  ['port', 2, 'fire_station', 'ムゲン港消防署', 'special'],
  ['industrial', 0, 'paint_shop', '塗装工房 アオイ', 'industrial'],
  ['stadium', 3, 'parking', 'スタジアム駐車場', 'parking'],
  ['hills', 0, 'safehouse', 'セーフハウス ヒルズ', 'house'],
];

/** POIs without lots at named sites / landmarks: [type, name, x, z, yaw, data] */
function sitePois() {
  const S = I.SITES;
  return [
    ['observatory', '無限岳天文台', S.observatory.x, S.observatory.z, 0, null],
    ['radio_tower', '無限岳電波塔', S.radio_tower.x, S.radio_tower.z, 0, null],
    ['viewpoint', '無限岳山頂展望台', S.peak.x - 20, S.peak.z + 60, 0, null],
    ['dam', 'ムゲンダム', S.dam.x, S.dam.z, S.dam.yaw, { lake: I.LAKE.id, crest: I.DAM.crest, width: I.DAM.width }],
    ['viewpoint', 'ムゲン湖展望台', -2900, -2650, 0.8, null],
    ['lighthouse', '白灯島灯台', S.lighthouse.x, S.lighthouse.z, 0, null],
    ['military_base', '鉄島基地', S.military_base.x, S.military_base.z, 0.35, null],
    ['helipad', '鉄島ヘリポート', S.military_base.x + 260, S.military_base.z + 90, 0.35, null],
    ['airport_terminal', 'ムゲン空港 ターミナル', 4000, 1690, Math.PI, { runway: S.runway }],
    ['hangar', 'ムゲン空港 格納庫', 3350, 1680, Math.PI, null],
    ['hangar', 'ムゲン空港 東格納庫', 4650, 1690, Math.PI, null],
    ['helipad', 'ムゲン空港 ヘリポート', 4550, 1180, 0, null],
    ['stadium', 'ムゲンスタジアム', 1500, 260, 0, null],
    ['ferris_wheel', '大観覧車 ムゲンアイ', 450, 2520, 0, null],
    ['pier', 'ムゲン浜 桟橋', 100, 2860, 0, null],
    ['marina', '北港 漁港', -1480, -5940, Math.PI, null],
    ['boat_dock', '北港 ボート乗り場', -1380, -5950, Math.PI, null],
    ['train_station', 'ムゲン中央駅', 0, -520, 0, null],
    ['prison', 'ムゲン刑務所', 2300, 2350, 0, null],
    ['shrine', '弁天島神社', S.shrine_benten.x, S.shrine_benten.z, 0, null],
    ['temple', '山寺 雲海院', -1800, -3000, 0.4, null],
    ['viewpoint', '赤岩峡谷展望台', S.canyon_view.x, S.canyon_view.z, 0, null],
    ['stunt_jump', '赤岩ジャンプ台', -4650, -1050, -1.2, null],
    ['stunt_jump', '砂丘ジャンプ', -4900, 1500, 0.9, null],
    ['viewpoint', '焔島火口展望', S.crater.x, S.crater.z + 330, Math.PI, null],
    ['race_start', '砂漠ラリー スタート', -3800, 1150, -1.4, { route: 'desert' }],
    ['gas_station', 'ムゲン石油 温泉町', 1720, -2500, 0, null],
    ['gas_station', 'ムゲン石油 砂漠', -3720, 760, 0, null],
    ['taxi_stand', 'タクシー乗り場 空港', 4050, 1760, 0, null],
    ['bus_stop', 'バス停 温泉町', 1560, -2560, 0, null],
    ['bus_stop', 'バス停 港町', -1450, -5680, 0, null],
    ['bus_stop', 'バス停 農村', 3450, -2330, 0, null],
  ];
}

function addPoi(type, name, x, y, z, yaw, lot, data) {
  let list = poisByType.get(type);
  if (!list) {
    list = [];
    poisByType.set(type, list);
  }
  const dd = districtObj(x, z);
  const poi = {
    id: type + '_' + (list.length + 1),
    type, name, x, y, z, yaw,
    lot: lot || null,
    district: lot ? lot.district : dd ? dd.id : null,
    data: data || {},
  };
  list.push(poi);
  pois.push(poi);
  if (lot) {
    lot.poi = poi;
    lot.kind = type;
  }
  return poi;
}

/** entrance point of a lot: on the lot, `inside` metres behind the middle of its front edge */
function lotFront(lot, inside, along, out) {
  return lotWorld(lot, along, lot.d * 0.5 - inside, out);
}

function buildPois(clusters) {
  pois = [];
  poisByType.clear();
  const p = { x: 0, z: 0 };
  for (let i = 0; i < POI_PLAN.length; i++) {
    const [type, name, ax, az, zone] = POI_PLAN[i];
    let best = null;
    let bestD = Infinity;
    for (let k = 0; k < lots.length; k++) {
      const lot = lots[k];
      if (lot.poi || lot.zone === 'park' || lot.zone === 'plaza' || lot.zone === 'farm') continue;
      if (lot.cx * lot.cx + lot.cz * lot.cz > 700 * 700) continue;
      const d = (lot.cx - ax) * (lot.cx - ax) + (lot.cz - az) * (lot.cz - az);
      if (d < bestD) {
        bestD = d;
        best = lot;
      }
    }
    if (!best) continue;
    if (zone) best.zone = zone;
    lotFront(best, 1.5, 0, p);
    addPoi(type, name, p.x, best.y, p.z, best.frontYaw, best, null);
    if (type === 'parking') buildParkingBays(best);
    if (type === 'convenience_store' || type === 'bank') {
      lotFront(best, 0.9, best.w * 0.5 - 2.5, p);
      addPoi('atm', 'ムゲン銀行 ATM', p.x, best.y, p.z, best.frontYaw, null, { host: best.poi.id });
    }
  }
  // cluster POIs (towns + outer districts)
  for (const [at, slot, type, name, zone] of CLUSTER_POIS) {
    const list = clusters[at];
    if (!list || !list.length) continue;
    let lot = list[slot % list.length];
    if (lot.poi) lot = list.find((l) => !l.poi) || null;
    if (!lot) continue;
    lot.zone = zone;
    lotFront(lot, 1.5, 0, p);
    addPoi(type, name, p.x, lot.y, p.z, lot.frontYaw, lot, null);
    if (type === 'parking') buildParkingBays(lot);
    if (type === 'convenience_store') {
      lotFront(lot, 0.9, lot.w * 0.5 - 2.5, p);
      addPoi('atm', 'ムゲン銀行 ATM', p.x, lot.y, p.z, lot.frontYaw, null, { host: lot.poi.id });
    }
  }

  // lots outside the grid along the placeholder rural road ------------------------------------
  const tmp = { kind: 0, segment: null, node: null, lateral: 0, y: 0 };
  {
    const cx = 735;
    const cz = net.ruralStart.z + 3.5 + 6 + 12;
    if (rectClearance(net, cx, cz, 16, 12) > 1) {
      const lot = addLot(cx, cz, 32, 24, YAW.N, 'special', 'gas_station', CITY_Y);
      lotFront(lot, 1.5, 0, p);
      addPoi('gas_station', 'ムゲン石油 東口', p.x, lot.y, p.z, lot.frontYaw, lot, null);
    }
  }
  if (net.ruralEnd && net.ruralEnd.arms.length === 1) {
    const end = net.ruralEnd;
    const parking = addEndLot(end, 10, 0, 40, 26, 'parking', 'parking');
    lotFront(parking, 1.5, 0, p);
    addPoi('parking', 'ムゲン港 駐車場', p.x, parking.y, p.z, parking.frontYaw, parking, null);
    buildParkingBays(parking);
    const house = addEndLot(end, 10, 36, 20, 20, 'house', 'house');
    lotFront(house, 1.5, 0, p);
    addPoi('safehouse', 'セーフハウス 港の倉庫', p.x, house.y, p.z, house.frontYaw, house, null);
    const fx = -end.arms[0].dx;
    const fz = -end.arms[0].dz;
    let sx = end.x + fx * 40;
    let sz = end.z + fz * 40;
    for (let i = 0; i < 60 && HF.coastAt(sx, sz) > 4; i++) {
      sx += fx * 4;
      sz += fz * 4;
    }
    const yaw = Math.atan2(fx, fz);
    addPoi('pier', 'ムゲン港 桟橋', sx, Math.max(0.4, HF.baseHeight(sx, sz)), sz, yaw, null, null);
    addPoi('boat_dock', 'ムゲン港 ボート乗り場', sx + -fz * 30, Math.max(0.4, HF.baseHeight(sx + -fz * 30, sz + fx * 30)), sz + fx * 30, yaw, null, null);
    addPoi('marina', 'ムゲン港マリーナ', sx - -fz * 40, Math.max(0.4, HF.baseHeight(sx - -fz * 40, sz - fx * 40)), sz - fx * 40, yaw, null, null);
  }
  if (net.farmEnd && net.farmEnd.arms.length === 1) {
    const end = net.farmEnd;
    const farm = addEndLot(end, 10, 0, 60, 50, 'farm', 'farm');
    lotFront(farm, 1.5, 0, p);
    addPoi('farm', '港の菜園', p.x, farm.y, p.z, farm.frontYaw, farm, null);
    const house = addEndLot(end, 10, -44, 20, 20, 'house', 'house');
    lotFront(house, 1.5, 0, p);
    addPoi('safehouse', 'セーフハウス 菜園の小屋', p.x, house.y, p.z, house.frontYaw, house, null);
  }

  indexLots();
  indexPads();

  // lot-less POIs -------------------------------------------------------------------------------
  const lotless = (type, name, x, z, yaw, data) => {
    corridorAt(net, x, z, tmp);
    const y = tmp.kind === 2 ? tmp.y + CURB_H : HF.finalHeight(x, z);
    return addPoi(type, name, x, Math.max(y, 0), z, yaw, null, data);
  };
  const stops = [['h:2:4', 1], ['h:5:4', -1], ['v:4:2', 1], ['v:4:5', -1]];
  for (let i = 0; i < stops.length; i++) {
    const seg = net.gridSeg.get(stops[i][0]);
    if (!seg) continue;
    const strip = seg.strip;
    const a = strip[0];
    const b = strip[strip.length - 1];
    const side = stops[i][1];
    const off = (seg.half + 1.1) * side;
    const mx = (a.x + b.x) * 0.5 + a.nx * off;
    const mz = (a.z + b.z) * 0.5 + a.nz * off;
    lotless('bus_stop', 'バス停 ' + ['中央通り西', '中央通り東', '大通り北', '大通り南'][i], mx, mz, Math.atan2(-a.nx * side, -a.nz * side), null);
  }
  const first = poisByType.get('safehouse')[0];
  const hotel = (poisByType.get('hotel') || [])[0];
  if (hotel && hotel.lot) {
    lotFront(hotel.lot, -2.2, hotel.lot.w * 0.3, p);
    lotless('taxi_stand', 'タクシー乗り場 ホテル前', p.x, p.z, hotel.yaw, null);
  }
  lotFront(first.lot, 2.5, -first.lot.w * 0.3, p);
  lotless('mission_giver', '情報屋のケン', p.x, p.z, first.yaw, { npc: 'contact' });
  {
    const ring = net.ring[1];
    lotless('race_start', '環状線レース スタート', ring.x + 60, ring.z - 3.5, Math.PI / 2, { route: 'ring' });
  }
  {
    let top = null;
    let seg = null;
    for (let i = 0; i < net.segments.length; i++) {
      const s = net.segments[i];
      if (s.type !== 'rural') continue;
      for (let k = 2; k < s.strip.length - 2; k++) if (!top || s.strip[k].y > top.y) {
        top = s.strip[k];
        seg = s;
      }
    }
    if (top) {
      const off = seg.half + 7;
      lotless('stunt_jump', '港通りジャンプ台', top.x - top.nx * off + top.tx * 60, top.z - top.nz * off + top.tz * 60, Math.atan2(top.tx, top.tz), null);
    }
  }
  for (const [type, name, x, z, yaw, data] of sitePois()) lotless(type, name, x, z, yaw, data);
  // collectibles scattered over the whole island (one per natural region, some in the city)
  const rng = new RNG(((CONFIG.WORLD_SEED >>> 0) ^ 0xc011ec7) >>> 0);
  for (let i = 0, made = 0; i < 3000 && made < 24; i++) {
    const x = MAIN_BOX.x0 + rng.next() * (MAIN_BOX.x1 - MAIN_BOX.x0);
    const z = MAIN_BOX.z0 + rng.next() * (MAIN_BOX.z1 - MAIN_BOX.z0);
    if (HF.coastAt(x, z) < 30) continue;
    corridorAt(net, x, z, tmp);
    if (tmp.kind !== 0 || lotAtPoint(x, z)) continue;
    waterQuery(x, z, _wq);
    if (_wq.dist < 15) continue;
    made++;
    addPoi('collectible', 'ムゲンコイン', x, HF.finalHeight(x, z), z, 0, null, { index: made });
  }
}

// ------------------------------------------------------------------------------------------------
// biomes
// ------------------------------------------------------------------------------------------------

const _reg = new Float32Array(16);

function biomeOf(x, z, h, lot) {
  if (lot && lot.zone === 'park') return 'park';
  if (lot && lot.zone === 'farm') return 'farmland';
  const di = HF.districtIndex(x, z);
  const d = di < 255 ? I.DISTRICT_DEFS[di] : null;
  HF.region(x, z, _reg);
  const coast = HF.coastAt(x, z);
  if (d && (d.kind === 'city' || d.kind === 'town')) {
    const st = d.style;
    if (st === 'airport') return 'airport';
    if (st === 'industrial' || st === 'port') return 'industrial';
    if (st === 'beach') return coast < Math.max(60, _reg[HF.CH.BEACHW] * 1.1) ? 'beach' : 'urban';
    if (st === 'downtown' || st === 'neon' || st === 'oldtown') return 'urban';
    if (st === 'desert') return 'desert';
    if (st === 'village') return 'farmland';
    return 'suburb';
  }
  const beachW = Math.max(10, _reg[HF.CH.BEACHW] * _reg[HF.CH.BEACH]);
  if (coast < beachW * 1.05 && h < 6) return 'beach';
  if (h > S.SNOWLINE) return 'snow';
  if (h > 380 || (_reg[HF.CH.MTN] > 220 && h > 260)) return 'mountain';
  if (_reg[HF.CH.DESERT] > 0.5) return 'desert';
  if (_reg[HF.CH.WET] > 0.45 && h < 9) return 'wetland';
  if (_reg[HF.CH.FARM] > 0.4) return 'farmland';
  if (_reg[HF.CH.FOREST] > 0.25) return 'forest';
  if (h > 230) return 'mountain';
  return HF.noise().a.s(x / 400, z / 400) > -0.1 ? 'forest' : 'farmland';
}

/** lazily built list of 64 m sample cells per biome (randomLandPoint with a biome filter) */
function biomeSamples() {
  if (biomeCells) return biomeCells;
  biomeCells = new Map();
  for (let z = MAIN_BOX.z0 - 600; z <= 7200; z += 64) {
    for (let x = -6400; x <= 7700; x += 64) {
      if (HF.coastRaw(x, z) < -20) continue;
      const h = HF.finalHeight(x, z);
      if (h < 0.3) continue;
      const b = biomeOf(x, z, h, null);
      let list = biomeCells.get(b);
      if (!list) biomeCells.set(b, (list = []));
      list.push(x, z);
    }
  }
  return biomeCells;
}

// ------------------------------------------------------------------------------------------------
// loading helpers
// ------------------------------------------------------------------------------------------------

function nextTask() {
  return new Promise((resolve) => {
    try {
      if (typeof document !== 'undefined' && document.hidden && typeof MessageChannel !== 'undefined') {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => resolve();
        ch.port2.postMessage(0);
        return;
      }
    } catch (_) {
      /* fall through */
    }
    setTimeout(resolve, 0);
  });
}

function showLoading(fraction) {
  try {
    const el = typeof document !== 'undefined' ? document.getElementById('boot-status') : null;
    if (el) el.textContent = '無限島を生成中 ' + Math.round(fraction * 100) + '%';
  } catch (_) {
    /* ignore */
  }
}

/** clamps a query coordinate into the world (NaN → 0, ±Infinity → the edge); allocation-free */
function cl(v) {
  return v >= -HALF ? (v <= HALF ? v : HALF) : v === v ? -HALF : 0;
}

function rand(rng) {
  if (!rng) return Math.random();
  if (typeof rng === 'function') return rng();
  if (typeof rng.next === 'function') return rng.next();
  return Math.random();
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

export const world = registerSystem({
  name: 'world',
  order: 40,

  /** false: this is the real 無限島 (the foundation placeholder set true) */
  placeholder: false,
  size: SIZE,
  /** lattice spacing of the final height lattice (terrain LOD 0 / colliders) in metres */
  heightStep: STEP,
  /** districts: see docs/api/world.md (id, name, type, style, kind, wealth, density, baseY, flatness, biome, center, radius, bounds, area, shape) */
  districts: [],
  /** every POI: [{id, type, name, x, y, z, yaw, lot, district, data}] */
  pois: [],
  /** every building lot */
  lots: [],
  /** inland water: [{type:'lake'|'river'|'pond', id, name, level, x, z, radius | points, width}] */
  waterBodies,
  /** named sites for landmarks / roads: {peak, dam, lighthouse, crater, runway, bridge, ...} */
  sites: I.SITES,
  /** {x, y, z, yaw} new-game start */
  spawnPoint: { x: 0, y: CITY_Y, z: 0, yaw: 0 },
  /** map pixels per meter (mapImage) */
  mapScale: 2048 / SIZE,
  /** radius of the flat placeholder city plateau (stage 1) */
  plateauRadius: PLATEAU_R,
  /** generation statistics {ms, land (m²), maxH, peak} */
  stats: HF.state.stats,
  /** main island bounding box {x0, z0, x1, z1} */
  islandBox: MAIN_BOX,

  async init() {
    // ---- 1. the island height pipeline, time-sliced through the job scheduler
    let progress = 0;
    const seed = CONFIG.WORLD_SEED >>> 0;
    const gen = (function* run() {
      for (const p of HF.build(seed)) {
        if (typeof p === 'number') progress = p;
        yield;
      }
    })();
    const job = G.jobs.add(gen, { priority: 1000, key: 'world:build' });
    let guard = 0;
    while (!HF.state.ready && guard++ < 100000) {
      G.jobs.flush(45);
      showLoading(progress);
      if (HF.state.ready || job.done) break;
      await nextTask();
    }
    if (!HF.state.ready) {
      // the job was cancelled or failed: finish synchronously rather than run without a world
      for (const _ of HF.build(seed)) {
        /* drain */
      }
    }
    buildDistricts();
    this.districts = districts;
    buildWater();
    S.setHooks({ lotAt: lotAtPoint, water: waterQuery });

    // ---- 2. placeholder roads + flattening (replaced by the stage 2 road network)
    net = getRoadNet();
    pads.length = 0;
    lots = [];
    buildGridLots();
    const clusters = buildClusterLots();
    indexPads();
    HF.setFlattener(placeholderFlatten);
    buildPois(clusters); // also adds lots beyond the grid and indexes all lots
    indexPads();
    HF.setFlattener(placeholderFlatten);
    this.lots = lots;
    this.pois = pois;

    // spawn on the sidewalk in front of the first safehouse, facing the street
    const home = poisByType.get('safehouse')[0];
    const p = lotFront(home.lot, -(LOT_SETBACK + 1.25), 0, { x: 0, z: 0 });
    this.spawnPoint = { x: p.x, y: 0, z: p.z, yaw: home.lot.frontYaw };
    this.spawnPoint.y = this.groundAt(p.x, p.z);

    // ---- 3. the map image (base layer rendered during loading, overlays recomposed on demand)
    map = createMap({ lots: () => lots, net: () => net, water: waterQuery });
    const it = map.build();
    let t0 = performance.now();
    for (let n = 0; n < 100000; n++) {
      if (it.next().done) break;
      if (performance.now() - t0 > 40) {
        await nextTask();
        t0 = performance.now();
      }
    }
  },

  start() {
    // until the player module exists the camera simply stands at the spawn point
    // (or at `?pos=x,z` in dev / test runs)
    if (!G.player && G.camera) {
      const sp = this.spawnPoint;
      const cam = G.camera;
      if (G.flags.pos && this.inBounds(G.flags.pos[0], G.flags.pos[1])) {
        const x = G.flags.pos[0];
        const z = G.flags.pos[1];
        const y = Math.max(this.groundAt(x, z), CONFIG.SEA_LEVEL);
        cam.position.set(x, y + 3.2, z - 9);
        cam.up.set(0, 1, 0);
        cam.lookAt(x, y + 1.2, z);
        cam.updateMatrixWorld();
        return;
      }
      let ax = Math.cos(sp.yaw);
      let az = -Math.sin(sp.yaw);
      if (ax * -sp.x + az * -sp.z < 0) {
        ax = -ax;
        az = -az;
      }
      const fx = Math.sin(sp.yaw);
      const fz = Math.cos(sp.yaw);
      cam.position.set(sp.x + fx * 1.2 - ax * 4, sp.y + 2.1, sp.z + fz * 1.2 - az * 4);
      cam.up.set(0, 1, 0);
      cam.lookAt(sp.x + fx * 3 + ax * 30, sp.y + 1.2, sp.z + fz * 3 + az * 30);
      cam.updateMatrixWorld();
    }
  },

  // ---- heights -------------------------------------------------------------------------------

  /**
   * heightAt(x, z) → final terrain height (road / lot flattened). Exactly the surface of the
   * terrain mesh at LOD 0 and of the heightfield collider (4 m lattice, cells split along the
   * (x1, z0) – (x0, z1) diagonal). Fast, allocation-free.
   */
  heightAt(x, z) {
    return HF.heightAt(x, z);
  },

  /** baseHeightAt(x, z) → natural terrain height before road / lot flattening (rivers / lake carved). */
  baseHeightAt(x, z) {
    x = cl(x);
    z = cl(z);
    return HF.baseHeight(x, z);
  },

  /**
   * setFlattener(fn | null) — fn(x, z, naturalHeight) → final height. Installed by the road /
   * lot generator; replaces the stage-1 placeholder flattener. Rebuilds the height cache and
   * emits `world:heights {version}` (terrain + other height-dependent providers refresh).
   */
  setFlattener(fn) {
    HF.setFlattener(fn || null);
    biomeCells = null;
    G.events.emit('world:heights', { version: HF.state.version });
  },

  /** getFlattener() → the installed flattener function or null */
  getFlattener() {
    return HF.getFlattener();
  },

  /** placeholderFlatten(x, z, h) → the stage-1 flattener (plateau + lot pads + roadnet corridors) */
  placeholderFlatten,

  /** heightVersion → bumps whenever the final height function changes */
  get heightVersion() {
    return HF.state.version;
  },

  /**
   * heightTile(cx, cz) → Float32Array(65 × 65) lattice heights of a chunk, row-major by z
   * (`tile[iz * 65 + ix]`, vertex (ix, iz) at world (x0 + 4·ix, z0 + 4·iz)). Cached; do not modify.
   */
  heightTile(cx, cz) {
    return HF.getTile(cx, cz);
  },

  /** heightTileJob(cx, cz) → generator (for G.jobs / `yield*`) that builds the tile in slices and returns it. */
  heightTileJob(cx, cz) {
    return HF.tileJob(cx, cz);
  },

  /**
   * sampleHeight(x, z) → final height evaluated directly (no tile cache). Equal to heightAt on
   * the 4 m lattice; used for coarse far-LOD sampling.
   */
  sampleHeight(x, z) {
    return HF.finalHeight(x, z);
  },

  /** coastDistance(x, z) → metres inland from the shoreline (negative at sea) */
  coastDistance(x, z) {
    return HF.coastAt(x, z);
  },

  /** normalAt(x, z, out?) → unit ground normal (THREE.Vector3). */
  normalAt(x, z, out) {
    x = cl(x);
    z = cl(z);
    const o = out || new Vector3();
    const e = 2;
    const nx = this.heightAt(x - e, z) - this.heightAt(x + e, z);
    const nz = this.heightAt(x, z - e) - this.heightAt(x, z + e);
    const ny = 2 * e;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    o.x = nx / l;
    o.y = ny / l;
    o.z = nz / l;
    return o;
  },

  /** groundAt(x, z) → walkable surface height: terrain, road surface, raised sidewalks (no buildings / props). */
  groundAt(x, z) {
    x = cl(x);
    z = cl(z);
    if (net) {
      corridorAt(net, x, z, _corr);
      if (_corr.kind === 2) return _corr.y + CURB_H;
    }
    return this.heightAt(x, z);
  },

  /** isWater(x, z) → true where the ground is below the water surface (sea, lake, river, pond). */
  isWater(x, z) {
    x = cl(x);
    z = cl(z);
    return this.waterLevelAt(x, z) > this.heightAt(x, z);
  },

  /** waterLevelAt(x, z) → water surface height (sea = 0, lake / river / pond level), or -Infinity on dry land. */
  waterLevelAt(x, z) {
    x = cl(x);
    z = cl(z);
    const h = this.heightAt(x, z);
    waterQuery(x, z, _wq);
    if (_wq.kind && _wq.dist < 8 && h < _wq.level) return _wq.level > CONFIG.SEA_LEVEL || h >= CONFIG.SEA_LEVEL ? _wq.level : CONFIG.SEA_LEVEL;
    return h < CONFIG.SEA_LEVEL ? CONFIG.SEA_LEVEL : -Infinity;
  },

  /**
   * waterAt(x, z, out?) → {level, dist, kind, width}: nearest inland water (kind 1 river,
   * 2 lake, 3 pond, 0 none) and the distance to its edge (0 inside).
   */
  waterAt(x, z, out) {
    x = cl(x);
    z = cl(z);
    return waterQuery(x, z, out || { level: -Infinity, dist: Infinity, kind: 0, width: 0 });
  },

  /** biomeAt(x, z) → 'ocean'|'beach'|'urban'|'suburb'|'industrial'|'farmland'|'forest'|'mountain'|'snow'|'desert'|'wetland'|'park'|'airport'. */
  biomeAt(x, z) {
    x = cl(x);
    z = cl(z);
    const h = this.heightAt(x, z);
    if (this.waterLevelAt(x, z) > h) return 'ocean';
    return biomeOf(x, z, h, lotAtPoint(x, z));
  },

  /** districtAt(x, z) → district object or null (sea). */
  districtAt(x, z) {
    x = cl(x);
    z = cl(z);
    return districtObj(x, z);
  },

  /** district(id) → district object or null. */
  district(id) {
    for (let i = 0; i < districts.length; i++) if (districts[i].id === id) return districts[i];
    return null;
  },

  /** surfaceAt(x, z) → 'road'|'sidewalk'|'grass'|'dirt'|'sand'|'rock'|'snow'|'mud'|'water'|'concrete'. */
  surfaceAt(x, z) {
    x = cl(x);
    z = cl(z);
    if (net) {
      corridorAt(net, x, z, _corr);
      if (_corr.kind === 1) return _corr.segment.type === 'dirt' ? 'dirt' : 'road';
      if (_corr.kind === 2) return 'sidewalk';
    }
    const h = this.heightAt(x, z);
    if (this.waterLevelAt(x, z) > h) return 'water';
    const lot = lotAtPoint(x, z);
    if (lot) {
      if (lot.zone === 'park') return 'grass';
      if (lot.zone === 'plaza' || lot.zone === 'parking') return 'concrete';
      if (lot.zone === 'farm') return 'dirt';
    }
    return S.LAYER_SURFACE[S.dominantLayer(this.groundCover(x, z, h, _splat))];
  },

  /**
   * groundCover(x, z, h?, out?) → Float32Array(16): terrain splat weights of the 12 layers
   * (G.world.groundLayers order), rgb macro tint (12..14) and ground wetness (15).
   */
  groundCover(x, z, h, out) {
    x = cl(x);
    z = cl(z);
    const o = out || new Float32Array(16);
    const y = h === undefined || h === null ? this.heightAt(x, z) : h;
    const e = 2;
    const nx = this.heightAt(x - e, z) - this.heightAt(x + e, z);
    const nz = this.heightAt(x, z - e) - this.heightAt(x, z + e);
    const ny = (2 * e) / Math.sqrt(nx * nx + 4 * e * e + nz * nz);
    return S.splatAt(x, z, y, ny, o);
  },

  /** terrain layer names (groundCover / texture array order) */
  groundLayers: S.LAYERS,

  // ---- POIs & lots ---------------------------------------------------------------------------

  /** poisNear(x, z, radius, type?) → POIs within radius (new array, nearest first). */
  poisNear(x, z, radius, type) {
    const list = type ? poisByType.get(type) || NO_LOTS : pois;
    const r2 = radius * radius;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const d2 = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
      if (d2 <= r2) out.push(p);
    }
    out.sort((a, b) => (a.x - x) * (a.x - x) + (a.z - z) * (a.z - z) - ((b.x - x) * (b.x - x) + (b.z - z) * (b.z - z)));
    return out;
  },

  /** nearestPoi(x, z, type) → nearest POI of a type (or of any type when omitted), or null. */
  nearestPoi(x, z, type) {
    const list = type ? poisByType.get(type) || NO_LOTS : pois;
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const d2 = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
      if (d2 < bestD) {
        bestD = d2;
        best = p;
      }
    }
    return best;
  },

  /** poisOfType(type) → every POI of a type (shared array — do not modify). */
  poisOfType(type) {
    return poisByType.get(type) || NO_LOTS;
  },

  /** lotsInChunk(cx, cz) → lots whose centre lies in the chunk (shared array — do not modify). */
  lotsInChunk(cx, cz) {
    return lotsByChunk.get(cx * 64 + cz) || NO_LOTS;
  },

  /** lotAt(x, z) → the lot containing a point, or null. */
  lotAt(x, z) {
    return lotAtPoint(x, z);
  },

  /** lotToWorld(lot, lx, lz, out?) → {x, z} (x along the frontage, +z towards the street). */
  lotToWorld(lot, lx, lz, out) {
    return lotWorld(lot, lx, lz, out || { x: 0, z: 0 });
  },

  /**
   * randomLandPoint(rng?, {biome, district, nearRoad}) → {x, y, z} | null. A random dry point
   * off the roads. `district` is a district id or object; `nearRoad` (true or a distance in
   * meters) keeps the point within that distance of a road edge. `rng` is an RNG instance, a
   * () => float function, or omitted (Math.random).
   */
  randomLandPoint(rng, opts) {
    const o = opts || {};
    const districtId = o.district ? (typeof o.district === 'string' ? o.district : o.district.id) : null;
    const dist = districtId ? this.district(districtId) : null;
    if (districtId && !dist) return null;
    const roads = G.roads;
    const cells = o.biome ? biomeSamples().get(o.biome) : null;
    if (o.biome && (!cells || !cells.length)) return null;
    for (let i = 0; i < 160; i++) {
      let x;
      let z;
      if (o.nearRoad && roads && roads.lanes && roads.lanes.length) {
        const lane = roads.lanes[Math.floor(rand(rng) * roads.lanes.length) % roads.lanes.length];
        const p = roads.lanePoint(lane, rand(rng) * lane.length);
        const reach = typeof o.nearRoad === 'number' ? o.nearRoad : 30;
        const seg = lane.segment;
        const off = (seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0) + 1 + rand(rng) * reach) * (rand(rng) < 0.5 ? -1 : 1);
        x = p.x - p.dz * off;
        z = p.z + p.dx * off;
      } else if (cells) {
        const k = Math.floor(rand(rng) * (cells.length / 2)) * 2;
        x = cells[k] + (rand(rng) - 0.5) * 64;
        z = cells[k + 1] + (rand(rng) - 0.5) * 64;
      } else if (dist && dist.bounds) {
        const b = dist.bounds;
        x = b.x0 + rand(rng) * (b.x1 - b.x0);
        z = b.z0 + rand(rng) * (b.z1 - b.z0);
      } else {
        x = MAIN_BOX.x0 + rand(rng) * (MAIN_BOX.x1 - MAIN_BOX.x0);
        z = MAIN_BOX.z0 + rand(rng) * (MAIN_BOX.z1 - MAIN_BOX.z0);
      }
      if (!this.inBounds(x, z)) continue;
      const h = this.heightAt(x, z);
      if (h < CONFIG.SEA_LEVEL + 0.3) continue;
      if (this.isWater(x, z)) continue;
      if (districtId) {
        const d = this.districtAt(x, z);
        if (!d || d.id !== districtId) continue;
      }
      if (o.biome && this.biomeAt(x, z) !== o.biome) continue;
      if (net && corridorAt(net, x, z, _corr).kind !== 0) continue;
      return { x, y: h, z };
    }
    return null;
  },

  // ---- map -----------------------------------------------------------------------------------

  /** mapImage → HTMLCanvasElement (2048²) top-down map: sea depth, hill-shaded land by biome, districts, lots, roads, labels. */
  get mapImage() {
    return map ? map.canvas() : null;
  },

  /**
   * redrawMap() — re-renders the map overlays (and the base layer when heights changed). Call
   * after late changes (road network, lots); layers registered with addMapLayer are drawn in order.
   */
  redrawMap() {
    if (map) map.redraw();
  },

  /**
   * addMapLayer(name, draw(ctx, m), order=50) — overlay painter for mapImage. `m` = {size, scale
   * (px per metre), px(x) / py(z) world → pixel}. Built-ins: 'districts' 10, 'lots' 20, 'roads' 30
   * (placeholder network; stage 2 replaces it under the same name), 'labels' 90.
   */
  addMapLayer(name, draw, order) {
    if (map) map.addLayer(name, draw, order);
  },

  removeMapLayer(name) {
    if (map) map.removeLayer(name);
  },

  /** worldToMap(x, z, out?) → {u, v} in 0..1 (u east, v south; north is at the top). */
  worldToMap(x, z, out) {
    const o = out || { u: 0, v: 0 };
    o.u = (x + HALF) / SIZE;
    o.v = (z + HALF) / SIZE;
    return o;
  },

  /** mapToWorld(u, v, out?) → {x, z}. */
  mapToWorld(u, v, out) {
    const o = out || { x: 0, z: 0 };
    o.x = u * SIZE - HALF;
    o.z = v * SIZE - HALF;
    return o;
  },

  /** inBounds(x, z) → true inside the 16384 m world square. */
  inBounds(x, z) {
    return x >= -HALF && x <= HALF && z >= -HALF && z <= HALF;
  },
});

export default world;
