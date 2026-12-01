// MUGEN CITY — island layout and world queries (G.world, ARCHITECTURE §8.2).
//
// PLACEHOLDER WORLD: a ~3 km island (flat city plateau, gentle hills, beach, ocean) with five
// districts, lots, POIs and a map image. The API surface is the complete contract; the real
// `world` module replaces the internals (landform.js / roadnet.js / this file).
//
// Ground truth for heights is a 4 m lattice: `heightAt` interpolates the lattice with exactly
// the triangulation of the terrain mesh and of the Rapier heightfields (terrain.js), so
// ray casts, wheels and `heightAt` always agree.

import { Vector3 } from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { RNG, hash2 } from '../core/rng.js';
import {
  baseHeight, coastDistance, districtIndexAt, biomeOf, groundCover, coverName,
  DISTRICTS, CITY_Y, PLATEAU_R, ISLAND_R, OCEAN_R, SEA_FLOOR,
} from './landform.js';
import { getRoadNet, corridorAt, flattenHeight, rectClearance, CURB_H, GRID_N, GRID_STEP } from './roadnet.js';
import { GridHash } from './geo2d.js';

const SIZE = CONFIG.WORLD_SIZE;
const HALF = CONFIG.WORLD_HALF;
const CHUNK = CONFIG.CHUNK;
/** lattice spacing in meters */
const STEP = 4;
/** lattice cells per chunk side */
const CELLS = CHUNK / STEP;
const VERTS = CELLS + 1;
const LATTICE_MAX = SIZE / STEP - 1;
const MAX_TILES = 640;
const MAP_SIZE = 2048;
const PAD_MARGIN = 6;
const PAD_BLEND = 14;
const LOT_GAP = 1.5;
const LOT_SETBACK = 0.75;

let net = null;
/** @type {Map<number, Float32Array>} */
const tiles = new Map();
let lastKey = -1;
let lastTile = null;
/** terrain pads of lots outside the flat plateau: {cx, cz, hw, hd, cos, sin, y, r} */
const pads = [];
/** @type {any[]} */
let lots = [];
/** @type {Map<number, any[]>} */
const lotsByChunk = new Map();
let lotHash = null;
/** @type {any[]} */
let pois = [];
/** @type {Map<string, any[]>} */
const poisByType = new Map();
let mapCanvas = null;
const NO_LOTS = [];
const _corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0 };
const _cover = new Float32Array(5);

function padHeight(x, z, h) {
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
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

/** analytic final terrain height (natural terrain + lot pads + road corridors) */
function rawHeight(x, z) {
  let h = baseHeight(x, z);
  if (pads.length) h = padHeight(x, z, h);
  return flattenHeight(net, x, z, h);
}

function fillTileRows(tile, cx, cz, row0, row1) {
  const x0 = cx * CHUNK - HALF;
  const z0 = cz * CHUNK - HALF;
  for (let iz = row0; iz < row1; iz++) {
    const z = z0 + iz * STEP;
    const o = iz * VERTS;
    for (let ix = 0; ix < VERTS; ix++) tile[o + ix] = rawHeight(x0 + ix * STEP, z);
  }
}

function tileIsDeepOcean(cx, cz) {
  // nearest point of the chunk to the origin
  const x0 = cx * CHUNK - HALF;
  const z0 = cz * CHUNK - HALF;
  const nx = x0 > 0 ? x0 : x0 + CHUNK < 0 ? x0 + CHUNK : 0;
  const nz = z0 > 0 ? z0 : z0 + CHUNK < 0 ? z0 + CHUNK : 0;
  return nx * nx + nz * nz >= OCEAN_R * OCEAN_R;
}

function storeTile(key, tile) {
  if (tiles.size >= MAX_TILES) {
    // drop the oldest quarter (Map keeps insertion order)
    let n = MAX_TILES >> 2;
    for (const k of tiles.keys()) {
      tiles.delete(k);
      if (--n <= 0) break;
    }
    lastKey = -1;
    lastTile = null;
  }
  tiles.set(key, tile);
}

function getTile(cx, cz) {
  const key = cx * 64 + cz;
  if (key === lastKey) return lastTile;
  let tile = tiles.get(key);
  if (!tile) {
    tile = new Float32Array(VERTS * VERTS);
    if (tileIsDeepOcean(cx, cz)) tile.fill(SEA_FLOOR);
    else fillTileRows(tile, cx, cz, 0, VERTS);
    storeTile(key, tile);
  }
  lastKey = key;
  lastTile = tile;
  return tile;
}

// ------------------------------------------------------------------------------------------------
// Lots
// ------------------------------------------------------------------------------------------------

const YAW = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };
const OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' };
const PARK_BLOCK = { i: 1, j: 5 };
const PLAZA_BLOCK = { i: 4, j: 3 };

function addLot(cx, cz, w, d, yaw, zone, kind, y) {
  const di = districtIndexAt(cx, cz);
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
    district: di >= 0 ? DISTRICTS[di].id : 'countryside',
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

function buildGridLots() {
  const rng = new RNG(((CONFIG.WORLD_SEED >>> 0) ^ 0x10751075) >>> 0);
  const mid = (GRID_N - 1) / 2;
  const PATTERNS = [
    [[2, 2], [2, 2], [3, 2], [2, 3]], // central
    [[4, 2], [3, 2], [2, 4], [2, 3], [5, 2]], // residential
    [[2, 1], [1, 2], [2, 2], [1, 1]], // industrial
  ];
  // the park / plaza take the block nearest to the planned one that has a road on all four sides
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
      const di = Math.max(0, Math.min(2, districtIndexAt((x0 + x1) * 0.5, (z0 + z1) * 0.5)));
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
      const pick = rng.pick(PATTERNS[di]);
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
          else side = frontSide(c === 0 ? 'W' : 'E');
          const roll = rng.next();
          let zone;
          let kind;
          if (di === 0) {
            zone = roll < 0.42 ? 'commercial' : 'office';
            kind = zone === 'commercial' ? 'shop' : lw * ld > 1500 && roll > 0.7 ? 'tower' : 'office';
          } else if (di === 1) {
            const big = lw * ld > 1100;
            zone = big || roll < 0.2 ? 'residential' : 'house';
            kind = zone === 'residential' ? 'apartment' : 'house';
          } else {
            zone = 'industrial';
            kind = roll < 0.5 ? 'warehouse' : 'factory';
          }
          place(cx, cz, lw, ld, side, zone, kind);
        }
      }
    }
  }
}

/** lot beyond a dead end: `ahead` meters past the end node, `side` meters to the right */
function addEndLot(node, ahead, side, w, d, zone, kind) {
  const arm = node.arms[0];
  // heading past the end = −arm direction; right of the heading = (−fz, fx)
  const fx = -arm.dx;
  const fz = -arm.dz;
  const cx = node.x + fx * (ahead + d * 0.5) + -fz * side;
  const cz = node.z + fz * (ahead + d * 0.5) + fx * side;
  const yaw = Math.atan2(-fx, -fz); // the lot faces back towards the road end
  const lot = addLot(cx, cz, w, d, yaw, zone, kind, node.y);
  const r = Math.hypot(w, d) * 0.5 + PAD_MARGIN + PAD_BLEND + 2;
  pads.push({ cx, cz, hw: w * 0.5, hd: d * 0.5, cos: Math.cos(yaw), sin: Math.sin(yaw), y: node.y, r });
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

// ------------------------------------------------------------------------------------------------
// POIs
// ------------------------------------------------------------------------------------------------

// [type, name, anchor x, anchor z, zone override]
const POI_PLAN = [
  ['safehouse', 'セーフハウス 本町', -275, 55, 'residential'],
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
  ['convenience_store', 'コンビニ ミナト24 工業地帯店', 275, 55, 'commercial'],
  ['parking', '工業地帯パーキング', 275, 165, 'parking'],
  ['safehouse', 'セーフハウス 工場裏', 385, 275, 'residential'],
];

function addPoi(type, name, x, y, z, yaw, lot, data) {
  let list = poisByType.get(type);
  if (!list) {
    list = [];
    poisByType.set(type, list);
  }
  const di = districtIndexAt(x, z);
  const poi = {
    id: type + '_' + (list.length + 1),
    type, name, x, y, z, yaw,
    lot: lot || null,
    district: lot ? lot.district : di >= 0 ? DISTRICTS[di].id : null,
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

/** entrance point of a lot: on the lot, 1.5 m behind the middle of its front edge */
function lotFront(lot, inside, along, out) {
  return lotWorld(lot, along, lot.d * 0.5 - inside, out);
}

function buildPois() {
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

  // lots outside the grid --------------------------------------------------------------------
  const tmp = { kind: 0, segment: null, node: null, lateral: 0, y: 0 };
  {
    // gas station beside the rural road, still on the flat plateau
    const cx = 735;
    const cz = net.ruralStart.z + 3.5 + 6 + 12;
    if (rectClearance(net, cx, cz, 16, 12) > 1) {
      const lot = addLot(cx, cz, 32, 24, YAW.N, 'special', 'gas_station', CITY_Y);
      lotFront(lot, 1.5, 0, p);
      addPoi('gas_station', 'ムゲン石油 里山口', p.x, lot.y, p.z, lot.frontYaw, lot, null);
    }
  }
  if (net.ruralEnd && net.ruralEnd.arms.length === 1) {
    const end = net.ruralEnd;
    const parking = addEndLot(end, 10, 0, 40, 26, 'parking', 'parking');
    lotFront(parking, 1.5, 0, p);
    addPoi('parking', 'ムゲン浜 駐車場', p.x, parking.y, p.z, parking.frontYaw, parking, null);
    buildParkingBays(parking);
    const house = addEndLot(end, 10, 36, 20, 20, 'house', 'house');
    lotFront(house, 1.5, 0, p);
    addPoi('safehouse', 'セーフハウス 浜の家', p.x, house.y, p.z, house.frontYaw, house, null);
    // shoreline POIs straight ahead of the road end
    const fx = -end.arms[0].dx;
    const fz = -end.arms[0].dz;
    let sx = end.x + fx * 40;
    let sz = end.z + fz * 40;
    for (let i = 0; i < 60 && coastDistance(sx, sz) > 4; i++) {
      sx += fx * 4;
      sz += fz * 4;
    }
    const yaw = Math.atan2(fx, fz);
    addPoi('pier', 'ムゲン浜 桟橋', sx, Math.max(0.4, baseHeight(sx, sz)), sz, yaw, null, null);
    addPoi('boat_dock', 'ムゲン浜 ボート乗り場', sx + -fz * 30, Math.max(0.4, baseHeight(sx + -fz * 30, sz + fx * 30)), sz + fx * 30, yaw, null, null);
    addPoi('marina', 'ムゲン浜マリーナ', sx - -fz * 40, Math.max(0.4, baseHeight(sx - -fz * 40, sz - fx * 40)), sz - fx * 40, yaw, null, null);
  }
  if (net.farmEnd && net.farmEnd.arms.length === 1) {
    const end = net.farmEnd;
    const farm = addEndLot(end, 10, 0, 60, 50, 'farm', 'farm');
    lotFront(farm, 1.5, 0, p);
    addPoi('farm', '里山ファーム', p.x, farm.y, p.z, farm.frontYaw, farm, null);
    const house = addEndLot(end, 10, -44, 20, 20, 'house', 'house');
    lotFront(house, 1.5, 0, p);
    addPoi('safehouse', 'セーフハウス 里山の小屋', p.x, house.y, p.z, house.frontYaw, house, null);
  }

  indexLots();

  // lot-less POIs -------------------------------------------------------------------------------
  const lotless = (type, name, x, z, yaw, data) => {
    corridorAt(net, x, z, tmp);
    const y = tmp.kind === 2 ? tmp.y + CURB_H : rawHeight(x, z);
    return addPoi(type, name, x, y, z, yaw, null, data);
  };
  // bus stops on the arterial sidewalks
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
  if (hotel) {
    lotFront(hotel.lot, -2.2, hotel.lot.w * 0.3, p);
    lotless('taxi_stand', 'タクシー乗り場 ホテル前', p.x, p.z, hotel.yaw, null);
  }
  lotFront(first.lot, 2.5, -first.lot.w * 0.3, p);
  lotless('mission_giver', '情報屋のケン', p.x, p.z, first.yaw, { npc: 'contact' });
  {
    const ring = net.ring[1];
    // heading east on the north side of the ring: left-hand traffic drives on the northern half
    lotless('race_start', '環状線レース スタート', ring.x + 60, ring.z - 3.5, Math.PI / 2, { route: 'ring' });
  }
  {
    // viewpoint + stunt jump beside the highest stretch of the rural road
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
      lotless('viewpoint', '里山展望台', top.x + top.nx * off, top.z + top.nz * off, Math.atan2(top.nx, top.nz), null);
      lotless('stunt_jump', '里山ジャンプ台', top.x - top.nx * off + top.tx * 60, top.z - top.nz * off + top.tz * 60, Math.atan2(top.tx, top.tz), null);
    }
  }
  // collectibles scattered over the island
  const rng = new RNG(((CONFIG.WORLD_SEED >>> 0) ^ 0xc011ec7) >>> 0);
  for (let i = 0, made = 0; i < 400 && made < 12; i++) {
    const a = rng.range(Math.PI * 2);
    const r = Math.sqrt(rng.next()) * (ISLAND_R - 120);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (coastDistance(x, z) < 30) continue;
    corridorAt(net, x, z, tmp);
    if (tmp.kind !== 0 || lotAtPoint(x, z)) continue;
    made++;
    addPoi('collectible', 'ムゲンコイン', x, rawHeight(x, z), z, 0, null, { index: made });
  }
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
// Map image
// ------------------------------------------------------------------------------------------------

function hexRGB(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function drawMap() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MAP_SIZE;
  const ctx = canvas.getContext('2d');
  // terrain colours sampled at half resolution, then scaled up
  const N = MAP_SIZE >> 1;
  const base = document.createElement('canvas');
  base.width = base.height = N;
  const bctx = base.getContext('2d');
  const img = bctx.createImageData(N, N);
  const data = img.data;
  const tints = DISTRICTS.map((d) => hexRGB(d.color));
  const mPerPx = SIZE / N;
  const oceanR2 = OCEAN_R * OCEAN_R;
  for (let py = 0, o = 0; py < N; py++) {
    const z = (py + 0.5) * mPerPx - HALF;
    for (let px = 0; px < N; px++, o += 4) {
      const x = (px + 0.5) * mPerPx - HALF;
      let r = 27;
      let g = 78;
      let b = 122;
      if (x * x + z * z < oceanR2) {
        const h = baseHeight(x, z);
        if (h < 0) {
          const k = Math.min(1, -h / 45);
          r = 70 - 43 * k;
          g = 150 - 72 * k;
          b = 186 - 64 * k;
        } else {
          const di = districtIndexAt(x, z);
          const t = tints[di < 0 ? 4 : di];
          // light elevation shading
          const k = di === 4 ? 1.06 - Math.min(0.34, h / 150) : 1;
          r = t[0] * k;
          g = t[1] * k;
          b = t[2] * k;
        }
      }
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  bctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(base, 0, 0, MAP_SIZE, MAP_SIZE);

  const scale = MAP_SIZE / SIZE;
  const mx = (x) => (x + HALF) * scale;
  // lots
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i];
    ctx.save();
    ctx.translate(mx(lot.cx), mx(lot.cz));
    ctx.rotate(-lot.yaw);
    ctx.fillStyle =
      lot.zone === 'park' ? '#6fb565' : lot.zone === 'plaza' ? '#d9d2c2' : lot.zone === 'parking' ? '#8f949c'
        : lot.zone === 'farm' ? '#b7a56a' : lot.zone === 'industrial' ? '#8b8580' : lot.zone === 'house' ? '#cdbf9c' : '#8d91a6';
    ctx.fillRect(-lot.w * 0.5 * scale, -lot.d * 0.5 * scale, lot.w * scale, lot.d * scale);
    ctx.restore();
  }
  // roads: casing first, then fill
  const stroke = (seg, width, color, dash) => {
    ctx.beginPath();
    const pts = seg.points;
    ctx.moveTo(mx(pts[0].x), mx(pts[0].z));
    for (let k = 1; k < pts.length; k++) ctx.lineTo(mx(pts[k].x), mx(pts[k].z));
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.setLineDash(dash || []);
    ctx.stroke();
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const widthOf = (seg) => (seg.type === 'arterial' ? 3.4 : seg.type === 'dirt' ? 1.5 : 2.2);
  for (let i = 0; i < net.segments.length; i++) {
    const seg = net.segments[i];
    if (seg.type !== 'dirt') stroke(seg, widthOf(seg) + 1.6, 'rgba(40,44,56,0.85)');
  }
  for (let i = 0; i < net.segments.length; i++) {
    const seg = net.segments[i];
    if (seg.type === 'dirt') stroke(seg, widthOf(seg), '#9a7b52', [4, 3]);
    else stroke(seg, widthOf(seg), seg.type === 'arterial' ? '#ffe39a' : seg.type === 'rural' ? '#efe6cf' : '#ffffff');
  }
  ctx.setLineDash([]);
  return canvas;
}

// ------------------------------------------------------------------------------------------------
// System
// ------------------------------------------------------------------------------------------------

function rand(rng) {
  if (!rng) return Math.random();
  if (typeof rng === 'function') return rng();
  if (typeof rng.next === 'function') return rng.next();
  return Math.random();
}

export const world = registerSystem({
  name: 'world',
  order: 40,

  /** true: this is the small placeholder island (the real world module sets false) */
  placeholder: true,
  size: SIZE,
  /** lattice spacing of the height grid in meters */
  heightStep: STEP,
  /** districts: [{id, name, type, wealth, density, biome, color, center, radius}] */
  districts: DISTRICTS,
  /** every POI: [{id, type, name, x, y, z, yaw, lot, district, data}] */
  pois: [],
  /** every building lot */
  lots: [],
  /** {x, y, z, yaw} new-game start */
  spawnPoint: { x: 0, y: CITY_Y, z: 0, yaw: 0 },
  /** map pixels per meter (mapImage) */
  mapScale: MAP_SIZE / SIZE,

  init() {
    net = getRoadNet();
    tiles.clear();
    lastKey = -1;
    lastTile = null;
    pads.length = 0;
    lots = [];
    buildGridLots();
    buildPois(); // also adds the lots outside the grid and indexes all lots
    this.lots = lots;
    this.pois = pois;

    // spawn on the sidewalk in front of the first safehouse, facing the street
    const home = poisByType.get('safehouse')[0];
    const p = lotFront(home.lot, -(LOT_SETBACK + 1.25), 0, { x: 0, z: 0 });
    this.spawnPoint = { x: p.x, y: 0, z: p.z, yaw: home.lot.frontYaw };
    this.spawnPoint.y = this.groundAt(p.x, p.z);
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
      // look along the street, towards the city centre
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
   * heightAt(x, z) → final terrain height (road-flattened). Exactly the surface of the terrain
   * mesh / heightfield collider (4 m lattice, same triangulation).
   */
  heightAt(x, z) {
    let gx = (x + HALF) / STEP;
    let gz = (z + HALF) / STEP;
    let ix = Math.floor(gx);
    let iz = Math.floor(gz);
    if (ix < 0) {
      ix = 0;
      gx = 0;
    } else if (ix > LATTICE_MAX) {
      ix = LATTICE_MAX;
      gx = LATTICE_MAX + 1;
    }
    if (iz < 0) {
      iz = 0;
      gz = 0;
    } else if (iz > LATTICE_MAX) {
      iz = LATTICE_MAX;
      gz = LATTICE_MAX + 1;
    }
    const fx = gx - ix;
    const fz = gz - iz;
    const tile = getTile(ix >> 6, iz >> 6);
    const o = (iz & 63) * VERTS + (ix & 63);
    const h00 = tile[o];
    const hx1 = tile[o + 1];
    const hz1 = tile[o + VERTS];
    const h11 = tile[o + VERTS + 1];
    // cells are split along the (x1, z0) – (x0, z1) diagonal, like Rapier's heightfield
    if (fx + fz <= 1) return h00 + (hx1 - h00) * fx + (hz1 - h00) * fz;
    return h11 + (hz1 - h11) * (1 - fx) + (hx1 - h11) * (1 - fz);
  },

  /**
   * heightTile(cx, cz) → Float32Array(65 × 65) lattice heights of a chunk, row-major by z
   * (`tile[iz * 65 + ix]`, vertex (ix, iz) at world (x0 + 4·ix, z0 + 4·iz)). Cached; do not modify.
   */
  heightTile(cx, cz) {
    return getTile(cx, cz);
  },

  /**
   * heightTileJob(cx, cz) → generator (for G.jobs / `yield*`) that builds the tile in slices
   * and returns it.
   */
  *heightTileJob(cx, cz) {
    const key = cx * 64 + cz;
    let tile = tiles.get(key);
    if (tile) return tile;
    tile = new Float32Array(VERTS * VERTS);
    if (tileIsDeepOcean(cx, cz)) {
      tile.fill(SEA_FLOOR);
    } else {
      for (let row = 0; row < VERTS; row += 13) {
        fillTileRows(tile, cx, cz, row, Math.min(VERTS, row + 13));
        yield;
      }
    }
    // somebody may have built it synchronously in the meantime: keep a single instance
    const again = tiles.get(key);
    if (again) return again;
    storeTile(key, tile);
    return tile;
  },

  /**
   * sampleHeight(x, z) → analytic terrain height without touching the tile cache. Equal to
   * `heightAt` at lattice points (multiples of 4 m); for coarse far-LOD sampling.
   */
  sampleHeight(x, z) {
    return rawHeight(x, z);
  },

  /** normalAt(x, z, out?) → unit ground normal (THREE.Vector3). */
  normalAt(x, z, out) {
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
   * groundAt(x, z) → walkable surface height: terrain, road surface, raised sidewalks
   * (no buildings / props).
   */
  groundAt(x, z) {
    corridorAt(net, x, z, _corr);
    if (_corr.kind === 2) return _corr.y + CURB_H;
    return this.heightAt(x, z);
  },

  /** isWater(x, z) → true where the ground is below the water surface. */
  isWater(x, z) {
    return this.heightAt(x, z) < CONFIG.SEA_LEVEL;
  },

  /** waterLevelAt(x, z) → water surface height (sea = 0), or -Infinity on dry land. */
  waterLevelAt(x, z) {
    return this.heightAt(x, z) < CONFIG.SEA_LEVEL ? CONFIG.SEA_LEVEL : -Infinity;
  },

  /** biomeAt(x, z) → 'ocean'|'beach'|'urban'|'suburb'|'industrial'|'farmland'|'forest'|'mountain'|'park'. */
  biomeAt(x, z) {
    const h = this.heightAt(x, z);
    if (h >= CONFIG.SEA_LEVEL) {
      const lot = lotAtPoint(x, z);
      if (lot && lot.zone === 'park') return 'park';
      if (lot && lot.zone === 'farm') return 'farmland';
    }
    return biomeOf(x, z, h);
  },

  /** districtAt(x, z) → district object ({id, name, type, wealth, density, ...}) or null at sea. */
  districtAt(x, z) {
    const di = districtIndexAt(x, z);
    return di >= 0 ? DISTRICTS[di] : null;
  },

  /** district(id) → district object or null. */
  district(id) {
    for (let i = 0; i < DISTRICTS.length; i++) if (DISTRICTS[i].id === id) return DISTRICTS[i];
    return null;
  },

  /** surfaceAt(x, z) → 'road'|'sidewalk'|'grass'|'dirt'|'sand'|'rock'|'water'|'concrete'. */
  surfaceAt(x, z) {
    corridorAt(net, x, z, _corr);
    if (_corr.kind === 1) return _corr.segment.type === 'dirt' ? 'dirt' : 'road';
    if (_corr.kind === 2) return 'sidewalk';
    const h = this.heightAt(x, z);
    if (h < CONFIG.SEA_LEVEL) return 'water';
    const lot = lotAtPoint(x, z);
    if (lot) {
      if (lot.zone === 'park') return 'grass';
      if (lot.zone === 'plaza' || lot.zone === 'parking') return 'concrete';
      if (lot.zone === 'farm') return 'dirt';
    }
    return coverName(groundCover(x, z, h, _cover));
  },

  /**
   * groundCover(x, z, h, out) → out [sand, rock, dirt, concrete, tint]: texture weights of the
   * natural ground (grass = remainder), as used by the terrain mesh.
   */
  groundCover(x, z, h, out) {
    return groundCover(x, z, h, out);
  },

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

  /**
   * lotToWorld(lot, lx, lz, out?) → {x, z}. Lot-local coordinates (x along the frontage, +z
   * towards the street; origin at the lot centre) to world coordinates.
   */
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
    const roads = G.roads;
    for (let i = 0; i < 80; i++) {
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
      } else {
        const a = rand(rng) * Math.PI * 2;
        const r = Math.sqrt(rand(rng)) * (dist ? dist.radius : ISLAND_R + 300);
        x = (dist ? dist.center.x : 0) + Math.cos(a) * r;
        z = (dist ? dist.center.z : 0) + Math.sin(a) * r;
      }
      const h = this.heightAt(x, z);
      if (h < CONFIG.SEA_LEVEL + 0.3) continue;
      if (districtId) {
        const d = this.districtAt(x, z);
        if (!d || d.id !== districtId) continue;
      }
      if (o.biome && this.biomeAt(x, z) !== o.biome) continue;
      if (corridorAt(net, x, z, _corr).kind !== 0) continue;
      return { x, y: h, z };
    }
    return null;
  },

  // ---- map -----------------------------------------------------------------------------------

  /** mapImage → HTMLCanvasElement (2048²) top-down map: sea, land, districts, lots, roads. */
  get mapImage() {
    if (!mapCanvas) mapCanvas = drawMap();
    return mapCanvas;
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

  /** radius (meters) of the flat city plateau / mean coast radius of the placeholder island */
  plateauRadius: PLATEAU_R,
  islandRadius: ISLAND_R,
});

export default world;
