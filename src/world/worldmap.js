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
import * as HF from './heightfield.js';
import * as I from './island.js';
import * as S from './surface.js';
import { buildRoadNet, setRoadNet, corridorAt, roadFlatten, roadFlattenTile, flatTail, CURB_H, KERB_RAMP } from './roadnet.js';
import { buildLots, LotPads, padTail, LOT_SETBACK } from './lots.js';
import { buildPois } from './pois.js';
import { buildCsrGrid, csrCell } from './segstore.js';
import { sliceStart, nextTask } from './slice.js';
import { createMap } from './mapimage.js';
import { createPool } from './hf_pool.js';
import { loadBake, section, bakeInfo, dumpBake, capturing, record } from './bake.js';

const SIZE = CONFIG.WORLD_SIZE;
const HALF = CONFIG.WORLD_HALF;
const CHUNK = CONFIG.CHUNK;
const STEP = HF.STEP;
/** height of the spawn street before the world is built */
const START_Y = 10;
/** island bounding box (land of every island, metres) */
const ISLAND_BOX = { x0: -6300, z0: -7100, x1: 7700, z1: 7200 };
const MAIN_BOX = { x0: -6200, z0: -6700, x1: 5400, z1: 2950 };

let net = null;
/** terrain pads of the lots */
let pads = null;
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
const _corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0, bridge: false };
const _rf = { y: 0, w: 0, road: 0 };
const _lf = { y: 0, inside: null };
const _splat = new Float32Array(16);
const _wq = { level: -Infinity, dist: Infinity, kind: 0, width: 0 };
let districts = [];
let map = null;
let biomeCells = null;

// ------------------------------------------------------------------------------------------------
// terrain flattening: road corridors + lot pads
// ------------------------------------------------------------------------------------------------

/**
 * finalFlatten(x, z, h) — the installed flattener: exactly the road profile across roadway,
 * sidewalks and a small margin (bridges excluded); exactly lot.y inside a lot; outside both the
 * lot pads blend back over 3–10 m and the road corridors over 6–20 m (roads win).
 */
function finalFlatten(x, z, h) {
  roadFlatten(net, x, z, h, _rf);
  if (_rf.w >= 1) return _rf.y;
  pads.apply(x, z, h, _lf);
  if (_lf.inside || _rf.w <= 0) return _lf.y;
  return _lf.y + (_rf.road - _lf.y) * _rf.w;
}

// tile variant (heightfield.js calls it for whole 65² lattice tiles): the road and lot searches
// run once per piece / lot over the vertices in their reach instead of once per vertex over the
// pieces near it. Same candidates in the same order, same arithmetic → bit-identical heights.
const TV = HF.TILE_VERTS * HF.TILE_VERTS;
const _roadD = new Float64Array(TV);
const _roadY = new Float64Array(TV);
const _padD = new Float64Array(TV);
const _padY = new Float64Array(TV);
const _padIn = new Uint8Array(TV);

/** finalFlatten.tile(cx, cz, base, out): out[v] = finalFlatten(x, z, base[v]) for the chunk lattice */
finalFlatten.tile = function flattenTile(cx, cz, base, out) {
  const n = HF.TILE_VERTS;
  const roadsNear = roadFlattenTile(net, cx, cz, n, STEP, _roadD, _roadY);
  const lotsNear = pads.applyTile(cx, cz, n, STEP, _padD, _padY, _padIn);
  if (!roadsNear && !lotsNear) {
    for (let v = 0; v < TV; v++) out[v] = base[v];
    return;
  }
  for (let v = 0; v < TV; v++) {
    const h = base[v];
    let w = 0;
    let road = h;
    if (roadsNear && _roadD[v] !== Infinity) {
      flatTail(_roadD[v], _roadY[v], h, _rf);
      if (_rf.w >= 1) {
        out[v] = Number.isFinite(_rf.y) ? _rf.y : h;
        continue;
      }
      w = _rf.w;
      road = _rf.road;
    }
    let ly = h;
    let inside = false;
    if (lotsNear) {
      if (_padIn[v] !== 0) {
        ly = _padY[v];
        inside = true;
      } else if (_padD[v] !== Infinity) ly = padTail(_padD[v], _padY[v], h);
    }
    const y = inside || w <= 0 ? ly : ly + (road - ly) * w;
    out[v] = Number.isFinite(y) ? y : h;
  }
};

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
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i];
    const key = Math.floor((lot.cx + HALF) / CHUNK) * 64 + Math.floor((lot.cz + HALF) / CHUNK);
    let list = lotsByChunk.get(key);
    if (!list) {
      list = [];
      lotsByChunk.set(key, list);
    }
    list.push(lot);
  }
  // 64 m grid of lot indices (lot order inside a cell)
  lotHash = buildCsrGrid(64, (emit) => {
    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      const r = Math.hypot(lot.w, lot.d) * 0.5;
      emit(lot.cx - r, lot.cz - r, lot.cx + r, lot.cz + r, i);
    }
  });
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
  const cell = csrCell(lotHash, x, z);
  if (cell < 0) return null;
  for (let i = lotHash.start[cell], e = lotHash.start[cell + 1]; i < e; i++) {
    const lot = lots[lotHash.items[i]];
    lotLocal(lot, x, z, _local);
    if (Math.abs(_local.x) <= lot.w * 0.5 && Math.abs(_local.z) <= lot.d * 0.5) return lot;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------
// POIs
// ------------------------------------------------------------------------------------------------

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

/** how long the build keeps the main thread per task (ms; the steps themselves take ≤ ~8 ms) */
const SLICE_MS = 34;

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
  spawnPoint: { x: 0, y: START_Y, z: 0, yaw: 0 },
  /** map pixels per meter (mapImage) */
  mapScale: 2048 / SIZE,
  /** generation statistics {ms, land (m²), maxH, peak} */
  stats: HF.state.stats,
  /** how the island was generated on this device: {workers (started), ready (answered), bands, workerBands} */
  genInfo: HF.state.gen,
  /** main island bounding box {x0, z0, x1, z1} */
  islandBox: MAIN_BOX,

  async init() {
    // ---- 1. the island height pipeline, time-sliced through the job scheduler
    let progress = 0;
    const seed = CONFIG.WORLD_SEED >>> 0;
    // wall time of every phase (ms) → G.world.genInfo.ms
    const ms = (HF.state.gen.ms = {});
    let tMark = performance.now();
    const mark = (name) => {
      const t = performance.now();
      ms[name] = Math.round(t - tMark);
      tMark = t;
    };
    // the longest uninterrupted steps (ms) → G.world.genInfo.slow: [{step, at (progress), ms}]
    const slow = (HF.state.gen.slow = []);
    let stage = '';
    const note = (label, t0) => {
      const d = performance.now() - t0;
      if (d < 12) return;
      slow.push({ step: stage ? label + ':' + stage : label, at: Math.round(progress * 1000) / 1000, ms: Math.round(d) });
      slow.sort((a, b) => b.ms - a.ms);
      if (slow.length > 24) slow.length = 24;
    };
    // time spent inside the steps of every phase (ms) → G.world.genInfo.busy (with the world
    // bake the roads are restored while the workers synthesise the heights: phases overlap)
    const busy = (HF.state.gen.busy = {});
    const next = (it, label) => {
      const t0 = performance.now();
      sliceStart();
      const r = it.next();
      busy[label] = (busy[label] || 0) + (performance.now() - t0);
      note(label, t0);
      if (typeof r.value === 'string') stage = r.value;
      else if (typeof r.value === 'number') stage = '';
      return r;
    };
    // (bands of grid rows are also computed by a few workers where blob workers are available;
    // the main thread takes part and covers for them, so the result never depends on them)
    // ---- 1b. the world bake (bake.js): roads + lots recorded at build time are restored on
    // this thread while the workers compute the heights (nothing of it reads the terrain)
    let early = null;
    let earlyJob = null;
    let bakePending = true;
    const makePool = (...args) => {
      const pool = createPool(...args);
      // (while the restore has work for this thread, the workers do the bands and the macro grids)
      if (pool) pool.hold = () => bakePending || (!!earlyJob && !earlyJob.done);
      return pool;
    };
    const gen = (function* run() {
      const it = HF.build(seed, makePool);
      for (;;) {
        const r = next(it, 'heights');
        if (r.done) break;
        const p = r.value;
        if (typeof p === 'number') progress = p;
        yield p === HF.WAIT ? G.jobs.NEXT_FRAME : undefined;
      }
    })();
    const job = G.jobs.add(gen, { priority: 1000, key: 'world:build' });
    // (first slice: the grid is allocated and the workers start before the bake is unpacked)
    G.jobs.flush(SLICE_MS);
    showLoading(progress);
    try {
      const bake = await loadBake(seed);
      HF.state.gen.bake = bakeInfo;
      const netBytes = section(bake, 'net');
      const lotBytes = section(bake, 'lots');
      // (the district grid — coast + noise only — is taken as recorded as well)
      const dist = section(bake, 'district');
      if (dist && !HF.state.ready) {
        HF.useDistrictGrid(new Uint8Array(dist), seed);
        bakeInfo.district = true;
      }
      if (netBytes && lotBytes) {
        earlyJob = G.jobs.add((function* restore() {
          const it = buildRoadNet({ seed, bake: netBytes, bakeOnly: true });
          let n = null;
          for (;;) {
            const r = next(it, 'roadnet');
            if (r.done) {
              n = r.value;
              break;
            }
            yield;
          }
          if (!n) return;
          const lt = buildLots(n, { seed, bake: lotBytes, bakeOnly: true });
          for (;;) {
            const r = next(lt, 'lots');
            if (r.done) {
              if (r.value) early = { net: n, lots: r.value.lots };
              break;
            }
            yield;
          }
        })(), { priority: 999, key: 'world:bake' });
      }
    } finally {
      bakePending = false;
    }
    let guard = 0;
    while (!HF.state.ready && guard++ < 100000) {
      G.jobs.flush(SLICE_MS);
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
    mark('heights');
    if (capturing() && HF.state.district) record('district', new Uint8Array(HF.state.district));
    buildDistricts();
    this.districts = districts;
    buildWater();
    S.setHooks({ lotAt: lotAtPoint, water: waterQuery });

    // ---- 2. the road network, lots and terrain flattening (time-sliced)
    const water = waterQuery;
    if (earlyJob) {
      // the restore may still be running: finish it
      guard = 0;
      while (!earlyJob.done && guard++ < 100000) {
        G.jobs.flush(SLICE_MS);
        showLoading(progress);
        if (earlyJob.done) break;
        await nextTask();
      }
      if (early && early.net && early.lots.length) {
        net = early.net;
        setRoadNet(net);
        lots = early.lots;
        mark('roadnet');
      }
      // (drop the job: its generator still holds the unpacked bake)
      early = null;
      earlyJob = null;
    }
    // (without a usable bake: generate — the same network and lots, see bake.js)
    const steps = (function* run() {
      if (lots.length) return;
      const it = buildRoadNet({ seed, water });
      for (;;) {
        const r = next(it, 'roadnet');
        if (r.done) {
          net = r.value;
          break;
        }
        if (typeof r.value === 'number') progress = 0.7 + r.value * 0.2;
        yield;
      }
      setRoadNet(net);
      mark('roadnet');
      const lt = buildLots(net, { seed, water });
      for (;;) {
        const r = next(lt, 'lots');
        if (r.done) {
          lots = r.value.lots;
          break;
        }
        if (typeof r.value === 'number') progress = 0.9 + r.value * 0.07;
        yield;
      }
    })();
    progress = 0.7;
    const job2 = G.jobs.add(steps, { priority: 1000, key: 'world:roads' });
    guard = 0;
    while (!lots.length && guard++ < 100000) {
      G.jobs.flush(SLICE_MS);
      showLoading(progress);
      if (lots.length || job2.done) break;
      await nextTask();
    }
    if (!net || !lots.length) {
      // cancelled or failed: finish synchronously
      for (const _ of steps) {
        /* drain */
      }
    }
    mark('lots');
    // (the rest runs in slices of its own: no job, nothing else may interleave with it)
    const drain = async (it, label) => {
      let t0 = performance.now();
      while (!next(it, label).done) {
        if (performance.now() - t0 > SLICE_MS) {
          showLoading(progress);
          await nextTask();
          t0 = performance.now();
        }
      }
    };
    const self = this;
    await drain((function* tail() {
      indexLots();
      yield;
      pads = new LotPads(lots);
      yield;
      HF.setFlattener(finalFlatten);
      yield;
      pois = [];
      poisByType.clear();
      yield* buildPois({
        net, lots, districts, seed, water,
        addPoi, lotWorld,
        groundAt: (x, z) => self.groundAt(x, z),
        lotAt: lotAtPoint,
        parkingBays: buildParkingBays,
        poisOf: (type) => poisByType.get(type) || null,
      });
    })(), 'pois');
    progress = 0.98;
    this.lots = lots;
    this.pois = pois;

    // spawn on the sidewalk in front of the first safehouse (a quiet residential street), looking
    // down the street in the driving direction of the near lane (left-hand traffic: the lot on
    // its left = the lot's +x axis), turned a little towards the far side of the street
    const home = poisByType.get('safehouse')[0];
    const p = lotFront(home.lot, -(LOT_SETBACK + 1.25), 0, { x: 0, z: 0 });
    this.spawnPoint = { x: p.x, y: 0, z: p.z, yaw: home.lot.frontYaw + Math.PI / 2 - 0.35 };
    this.spawnPoint.y = this.groundAt(p.x, p.z);

    mark('pois');
    // ---- 3. the map image (base layer rendered during loading, overlays recomposed on demand)
    map = createMap({ lots: () => lots, net: () => net, water: waterQuery });
    await drain(map.build(), 'map');
    mark('map');
  },

  /** bakeDump() → the world bake recorded in a capture run (tools/worldbake.mjs), else null */
  bakeDump() {
    return dumpBake(CONFIG.WORLD_SEED >>> 0);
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

  /** finalFlatten(x, z, h) → the installed flattener (road corridors + lot pads) */
  finalFlatten,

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

  /**
   * approxHeightAt(x, z) → final height for bulk sampling (water depth grids, far planning):
   * exactly heightAt where the chunk's 4 m tile is cached, else the 8 m grid through the
   * flattener (no fine detail, |error| ≲ 1–2 m). ≈ 1–3 µs, never fills / evicts the tile cache
   * (heightAt on a cold chunk fills a 65² tile: 10–20 ms).
   */
  approxHeightAt(x, z) {
    return HF.approxHeight(x, z);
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

  /**
   * groundAt(x, z, refY?) → walkable surface height: terrain, road surface, raised sidewalks (no
   * buildings / props). Without refY the ground level is returned (under bridges: the terrain);
   * with refY the highest road deck / sidewalk at most 1.5 m above refY wins (on a bridge).
   */
  groundAt(x, z, refY) {
    x = cl(x);
    z = cl(z);
    if (net) {
      corridorAt(net, x, z, _corr, refY);
      if (_corr.kind && _corr.bridge) {
        if (refY !== undefined && refY === refY) return _corr.kind === 2 ? _corr.y + CURB_H : _corr.y;
        return this.heightAt(x, z);
      }
      // raised pieces stand on the (flattened) terrain exactly as roadmesh drapes them
      if (_corr.kind === 2) return this.heightAt(x, z) + CURB_H;
      const sg = _corr.segment;
      if (_corr.kind === 1 && !_corr.node && sg) {
        const al = Math.abs(_corr.lateral);
        const hm = sg.type === 'arterial' && sg.median > 0.8 ? sg.median * 0.5 : -1;
        if (hm > 0 && al < hm) return this.heightAt(x, z) + CURB_H;
        // kerb bevels (collision ramps in front of kerb faces, see roadmesh)
        let e = Infinity;
        if (sg.sidewalk && sg.sidewalkWidth > 0) e = sg.half - al;
        if (hm > 0 && al - hm < e) e = al - hm;
        if (e >= 0 && e < KERB_RAMP) return this.heightAt(x, z) + CURB_H * (1 - e / KERB_RAMP);
      }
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
      if (_corr.kind && !_corr.bridge) {
        if (_corr.kind === 2) return 'sidewalk';
        const t = _corr.segment && _corr.segment.type;
        return t === 'dirt' ? 'dirt' : t === 'runway' || t === 'taxiway' ? 'concrete' : 'road';
      }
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
