// MUGEN CITY — fire as a world system (G.fire, ARCHITECTURE §11). Owned by `combat`.
//
// Two kinds of fire share one API:
//   * GROUND fires: a "hearth" entity (type 'fire') owning burning 2 m ground cells. Cells take
//     their fuel from G.world.surfaceAt / biomeAt + G.vegetation.fuelAt (grass, forest floor, crops
//     and wooden decks burn and spread with the wind; asphalt / concrete / sand / rock / snow / water
//     never do), from fuel spills (trails burn at ~8 m/s) or from the igniter itself (molotov pools
//     burn on any ground for their own `fuel` seconds and do not spread on bare ground).
//   * ENTITY fires: a 'fire' entity following a burning entity (NPC / animal / prop / vehicle /
//     player). Vehicles draw their own flames and run their own fuse; everything else gets
//     G.fx.attachFire and burn damage from here.
//
//   G.fire.ignite(pos | entity, {size=1, instigator, fuel, duration, normal, quiet}) → fire | null
//   G.fire.extinguish(fire | entity | pos, radius=2, strength=1) → number of cells / fires put out
//   G.fire.at(pos, radius=0) → boolean          G.fire.heatAt(pos) → 0..1
//   G.fire.spill(pos, {radius=1.2, leak}) / trail(from, to) / leak(vehicle, {length, instigator})
//   G.fire.spark(pos, instigator, chance=1) → fire | null   (lights fuel spills, sometimes dry grass)
//   G.fire.risk(x, z) → 0..1 wildfire risk now;  list, cellCount, cap, stats(), clear()
// Events: `fire:start {fire, pos}`, `fire:out {fire, pos}`; stimulus 'fire' (periodic per fire).
// Budget: active cells are capped by quality (56 / 100 / 160 / 240): at the cap the most burnt
// cell is burnt out to make room, so a wildfire becomes a moving front; cells further than 150 m
// are simulated at a quarter rate, everything beyond 460 m of the player is dropped silently.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { createFlameField, createCharField } from './fire_fx.js';

const CELL = 2;
const KOFF = 8192;
const CELL_CAPS = { low: 56, medium: 100, high: 160, ultra: 240 };
const CHAR_CAPS = { low: 280, medium: 480, high: 800, ultra: 1200 }; // burnt-ground patches (ring)
const VEG_BLOCK = 4; // cells per side of a vegetation char block (8 m)
const PROXIES = { low: 1, medium: 2, high: 2, ultra: 3 };
const MAX_HEARTHS = 28;
const MAX_ENTITY_FIRES = 28;
const MAX_SPILLS = 160;
const FAR_SIM = 150; // m: beyond → quarter-rate simulation
const DROP_DIST = 460; // m: beyond → dropped
const MONITOR_REACH = 45; // m: a standing fire truck's roof monitor
const UP = new THREE.Vector3(0, 1, 0);

// fuel of the bare surface (vegetation adds to it); hard / wet surfaces never burn
const SURF_FUEL = { grass: 0.46, dirt: 0.1, wood: 0.8, mud: 0.03 };
// how dry a biome is (multiplies fuel and spread)
const BIOME_DRY = { desert: 1.25, farmland: 1.05, forest: 1.0, mountain: 0.85, park: 0.8, suburb: 0.8, urban: 0.75, industrial: 0.75, airport: 0.7, beach: 0.5, wetland: 0.4, snow: 0, ocean: 0 };
const NX = [1, -1, 0, 0, 1, 1, -1, -1];
const NZ = [0, 0, 1, -1, 1, -1, 1, -1];

const list = []; // every live fire entity (hearths + entity fires)
const hearths = [];
const entFires = [];
const cells = [];
const cellPool = [];
const cellMap = new Map(); // key → cell
const blocked = new Map(); // key → game time until which the cell cannot burn (Infinity = burnt)
const spills = new Map(); // key → {x, y, z, t, leak}
const fuelCache = new Map(); // key → ground fuel 0..1.2
const leaks = new Map(); // vehicle → {left, t, lx, lz, dripT, instigator}
const vegQueue = []; // x, y, z, r, flags (1: trees too, 2: may fell) of small G.vegetation.burnAt calls
const blockQueue = []; // block key, due time: 8 m blocks the fire has left (stragglers char there)
const vegBlocks = new Set(); // blocks queued / done
const blockLive = new Map(); // block key → burning vegetation cells inside
const crownTrees = new Set(); // G.vegetation tree keys with a crown fire (one cell owns a tree)
const _trees = [];
const _tp = { x: 0, y: 0, z: 0 };
const burnCell = { decal: false, trees: false };
const burnTree = { decal: false };
const burnBlock = { decal: false, keep: crownTrees };
const crownStat = { n: 0, top: 0, flames: 0 };
const heatOf = new WeakMap(); // entity → {h, t}
const proxies = [];
const _near = [];
const _trucks = [];
const monitorOpts = { dir: null, count: 10, speed: 1.5, scale: 1.6 };
const STEAM_OPTS = { count: 3, scale: 1.4 };
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _info = { type: 'fire', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: 'fire' };
const stimulus = { kind: 'fire', pos: null, radius: 25, intensity: 0.7, source: null };
const rayOpts = { groups: 0 };
const smokeOpts = { count: 1, scale: 1, color: undefined };
const GRASS_SMOKE = [2.3, 2.2, 2.05]; // grass burns with paler smoke than fuel / timber
const env = { rain: 0, wet: 0, wx: 0.7, wz: 0.3, wind: 2, dry: 1 };

let flames = null;
let chars = null;
let cap = CELL_CAPS.high;
let now = 0;
let tick = 0;
let fuelMisses = 0;
let vegT = 0;
let strikeT = 0;
let smokeAcc = 0;
let emberAcc = 0;
let puffAcc = 0;
let plumeAcc = 0;
const plumeOpts = { count: 2, scale: 3, life: 2, speed: 1.5 };
const CROWN_EMBERS = { count: 7, scale: 1.3 };
let proxyT = 0;
let simMs = 0;
let fxMs = 0;
let nearCells = 0;

const keyOf = (cx, cz) => (cx + KOFF) * 16384 + (cz + KOFF);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hash = (cx, cz) => {
  let h = (cx * 374761393 + cz * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function groundY(x, z) {
  const W = G.world;
  if (!W) return 0;
  const y = W.groundAt ? W.groundAt(x, z) : W.heightAt ? W.heightAt(x, z) : 0;
  return Number.isFinite(y) ? y : 0;
}

function isWater(x, z, y) {
  const W = G.world;
  if (!W || !W.isWater || !W.isWater(x, z)) return false;
  if (y === undefined) return true;
  const wl = W.waterLevelAt ? W.waterLevelAt(x, z) : 0;
  return !(y > (Number.isFinite(wl) ? wl : 0) + 1.2); // a bridge deck / pier high above the water still burns
}

function biomeDry(x, z) {
  const W = G.world;
  const b = W && W.biomeAt ? W.biomeAt(x, z) : '';
  const d = BIOME_DRY[b];
  return d === undefined ? 0.85 : d;
}

/** fuel of the ground at a point, 0..1.2 (not cached, no burnt bookkeeping) */
function groundFuel(x, z) {
  const W = G.world;
  if (!W || !W.surfaceAt) return 0;
  if (W.isWater && W.isWater(x, z)) return 0;
  const base = SURF_FUEL[W.surfaceAt(x, z)];
  if (base === undefined) return 0; // road / sidewalk / concrete / sand / rock / snow / water
  const dry = biomeDry(x, z);
  if (dry <= 0) return 0;
  const V = G.vegetation;
  const veg = V && V.fuelAt ? V.fuelAt(x, z) : 0;
  return clamp((base + (veg > 0 ? veg : 0) * 0.75) * dry, 0, 1.2);
}

function fuelAtCell(cx, cz) {
  const key = keyOf(cx, cz);
  let f = fuelCache.get(key);
  if (f !== undefined) return f;
  fuelMisses++;
  f = groundFuel((cx + 0.5) * CELL, (cz + 0.5) * CELL);
  if (fuelCache.size > 3000) fuelCache.clear();
  fuelCache.set(key, f);
  return f;
}

function isBlocked(key) {
  const t = blocked.get(key);
  if (t === undefined) return false;
  if (t > now) return true;
  blocked.delete(key);
  return false;
}

function emitStim(pos, radius, intensity, source) {
  stimulus.pos = pos;
  stimulus.radius = radius;
  stimulus.intensity = intensity;
  stimulus.source = source || null;
  G.events.emit('stimulus', stimulus);
}

function deal(e, amount, source, instigator, point) {
  _info.source = source;
  _info.instigator = instigator || null;
  _info.point = point;
  const C = G.combat;
  try {
    if (C && C.dealDamage) return C.dealDamage(e, amount, _info);
    if (typeof e.takeDamage === 'function') e.takeDamage(amount, _info);
  } catch (err) {
    reportError(err, 'fire', 'damage');
  }
  return amount;
}

function burnable(e) {
  return e.alive !== false && e.type !== 'fire' && e.type !== 'pickup' && e.type !== 'marker' && e.type !== 'structure' && typeof e.takeDamage === 'function';
}

// ---- hearths (ground fires) ------------------------------------------------------------------------

function makeHearth(x, y, z, size, instigator, quiet) {
  const f = {
    type: 'fire',
    name: '火',
    pos: new THREE.Vector3(x, y, z),
    radius: Math.max(0.8, 1.2 * size),
    size,
    alive: true,
    dynamic: false,
    ground: true,
    target: null,
    instigator: instigator || null,
    cells: 0,
    total: 0,
    age: 0,
    quiet: !!quiet,
    _stim: 0.2,
    _tick: Math.random() * 0.5,
    _sx: 0,
    _sy: 0,
    _sz: 0,
    _sn: 0,
    _ext: 0,
    _news: false,
    _crime: false,
    _dispT: 0,
    extinguish() {
      putOutHearth(f, false);
    },
  };
  hearths.push(f);
  list.push(f);
  G.entities.add(f);
  if (!quiet) {
    G.events.emit('fire:start', { fire: f, pos: f.pos });
    emitStim(f.pos, 25, 0.7, f.instigator);
  }
  return f;
}

function removeFire(f, arr) {
  f.alive = false;
  let i = arr.indexOf(f);
  if (i >= 0) arr.splice(i, 1);
  i = list.indexOf(f);
  if (i >= 0) list.splice(i, 1);
  G.entities.remove(f);
}

function putOutHearth(f, natural) {
  if (!f.alive) return 0;
  let n = 0;
  for (let i = cells.length - 1; i >= 0; i--) {
    if (cells[i].owner === f) {
      cellOut(cells[i], natural, true);
      n++;
    }
  }
  removeFire(f, hearths);
  if (!f.quiet) G.events.emit('fire:out', { fire: f, pos: f.pos });
  return n;
}

function hearthNear(cx, cz) {
  for (let i = 0; i < 8; i++) {
    const c = cellMap.get(keyOf(cx + NX[i], cz + NZ[i]));
    if (c && c.owner.alive) return c.owner;
  }
  return null;
}

// ---- cells -----------------------------------------------------------------------------------------

function evictCell() {
  // burn out the cell with the least fuel left (prefers vegetation over explicit pools)
  let best = null;
  let bestV = Infinity;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const v = c.fuel / c.burn0 + (c.kind === 0 ? 0.5 : 0);
    if (v < bestV) {
      bestV = v;
      best = c;
    }
  }
  if (best) cellOut(best, true, false);
}

/**
 * igniteCell(cx, cz, owner, burn, inten, kind, px, py, pz) → cell | null. kind: 0 pool (igniter's
 * own fuel), 1 vegetation, 2 fuel spill. px/py/pz: exact flame position (else a jittered centre).
 */
function igniteCell(cx, cz, owner, burn, inten, kind, px, py, pz) {
  const key = keyOf(cx, cz);
  let c = cellMap.get(key);
  if (c) {
    if (burn > c.fuel) {
      c.fuel = burn;
      if (burn > c.burn0) c.burn0 = burn;
    }
    if (inten > c.inten) c.inten = inten;
    c.wet = Math.max(0, c.wet - 0.3);
    return c;
  }
  if (cells.length >= cap) evictCell();
  if (cells.length >= cap) return null;
  c = cellPool.pop() || { key: 0, cx: 0, cz: 0, x: 0, y: 0, z: 0, fuel: 0, burn0: 1, inten: 1, heat: 0, kind: 0, owner: null, spreadT: 0, wet: 0, seed: 0, age: 0, tall: 0, elevated: false, wall: false, far: false, contained: false, alive: false, blk: false, crownH: 0, tx: 0, ty: 0, tz: 0, tkey: 0 };
  const h = hash(cx, cz);
  c.key = key;
  c.contained = false;
  c.cx = cx;
  c.cz = cz;
  if (px !== undefined) {
    c.x = px;
    c.z = pz;
  } else {
    c.x = (cx + 0.5) * CELL + (h - 0.5) * 0.9;
    c.z = (cz + 0.5) * CELL + (((h * 7.31) % 1) - 0.5) * 0.9;
  }
  const gy = groundY(c.x, c.z);
  c.elevated = py !== undefined && py > gy + 1.2;
  c.y = c.elevated ? py : gy;
  c.fuel = burn;
  c.burn0 = burn;
  c.inten = inten;
  c.heat = 0.05;
  c.kind = kind;
  c.owner = owner;
  c.spreadT = kind === 2 ? 0.12 + Math.random() * 0.1 : 0.7 + Math.random() * 0.8;
  c.wet = 0;
  c.seed = h;
  c.age = 0;
  c.tall = 0;
  c.wall = false;
  c.far = false;
  c.alive = true;
  c.blk = false;
  c.crownH = 0;
  if (kind === 1) {
    const f = fuelCache.get(key);
    c.tall = f > 0.75 ? clamp((f - 0.75) * 2.6, 0, 1) : 0;
    if (!c.elevated) {
      c.blk = true;
      const bk = keyOf(Math.floor(cx / VEG_BLOCK), Math.floor(cz / VEG_BLOCK));
      blockLive.set(bk, (blockLive.get(bk) || 0) + 1);
    }
  }
  if (!c.elevated) attachCrown(c);
  cells.push(c);
  cellMap.set(key, c);
  owner.cells++;
  owner.total++;
  if (kind === 2) spills.delete(key);
  if (!c.elevated && hash(cz, cx) < 0.5) scorchWall(c);
  return c;
}

/**
 * crown fire: a cell next to a standing tree owns it — flames climb into its crown while the
 * cell burns and the tree chars to a snag when the cell burns out (saved when it is put out)
 */
function attachCrown(c) {
  const V = G.vegetation;
  if (!V || typeof V.treesNear !== 'function') return;
  _tp.x = c.x;
  _tp.y = c.y;
  _tp.z = c.z;
  let list = null;
  try {
    list = V.treesNear(_tp, 3, _trees);
  } catch (_) {
    list = null;
  }
  if (!list || !list.length) return;
  let best = null;
  let bd = 1e9;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t || t.burnt || t.broken || !(t.height >= 3.5) || t.species === 'cactus' || crownTrees.has(t.key)) continue;
    const dx = t.x - c.x;
    const dz = t.z - c.z;
    const d = dx * dx + dz * dz;
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  if (!best) return;
  c.crownH = Math.min(26, best.height);
  c.tx = best.x;
  c.ty = Number.isFinite(best.y) ? best.y : c.y;
  c.tz = best.z;
  c.tkey = best.key;
  crownTrees.add(best.key);
  if (c.tall < 0.5) c.tall = 0.5;
}

function queueVeg(x, y, z, r, flags) {
  if (vegQueue.length >= 5 * 220) return;
  vegQueue.push(x, y, z, r, flags);
}

/** buildings do not burn: a flame next to a wall leaves soot on it */
function scorchWall(c) {
  const P = G.physics;
  const pl = G.player;
  if (!P || !P.raycast || !G.decals || !pl || !pl.pos) return;
  const dx = c.x - pl.pos.x;
  const dz = c.z - pl.pos.z;
  if (dx * dx + dz * dz > 70 * 70) return; // static colliders only exist near the player
  const a = Math.floor(c.seed * 4) * (Math.PI / 2);
  _v.set(c.x, c.y + 1.1, c.z);
  _n.set(Math.cos(a), 0, Math.sin(a));
  rayOpts.groups = P.GROUPS ? P.GROUPS.STATIC : undefined;
  let hit = null;
  try {
    hit = P.raycast(_v, _n, 2.6, rayOpts);
  } catch (_) {
    hit = null;
  }
  if (!hit || !hit.normal || Math.abs(hit.normal.y) > 0.4) return;
  if (hit.entity && hit.entity.type !== 'structure') return;
  c.wall = true;
  _v2.set(hit.point.x + hit.normal.x * 0.02, hit.point.y + 0.3, hit.point.z + hit.normal.z * 0.02);
  G.decals.add('scorch', _v2, hit.normal, 2.4 + c.seed * 1.4, { exact: true, life: 400, opacity: 0.85 });
}

/** a charcoal patch on the terrain where a vegetation cell burnt out */
function charGround(c) {
  if (!chars) return;
  const W = G.world;
  let nx = 0;
  let nz = 0;
  if (W && W.heightAt) {
    nx = (W.heightAt(c.x - 1, c.z) - W.heightAt(c.x + 1, c.z)) * 0.5;
    nz = (W.heightAt(c.x, c.z - 1) - W.heightAt(c.x, c.z + 1)) * 0.5;
    if (!(nx === nx) || !(nz === nz)) nx = nz = 0;
  }
  chars.add(c.x, c.y + 0.05, c.z, 3.5 + c.seed * 1.4, c.seed * 6.283, nx, 1, nz);
}

function cellOut(c, burnt, silent) {
  if (!c.alive) return;
  c.alive = false;
  const i = cells.indexOf(c);
  if (i >= 0) {
    const last = cells.pop();
    if (i < cells.length) cells[i] = last;
  }
  cellMap.delete(c.key);
  const o = c.owner;
  if (o) o.cells--;
  c.owner = null;
  const gone = burnt || c.fuel < c.burn0 * 0.55;
  let bk = -1;
  let left = 1;
  if (c.blk) {
    c.blk = false;
    bk = keyOf(Math.floor(c.cx / VEG_BLOCK), Math.floor(c.cz / VEG_BLOCK));
    left = (blockLive.get(bk) || 1) - 1;
    if (left > 0) blockLive.set(bk, left);
    else blockLive.delete(bk);
  }
  if (c.crownH > 0) {
    // the tree this cell was burning: a snag now (unless the fire was put out in time)
    crownTrees.delete(c.tkey);
    if (gone && !c.far) queueVeg(c.tx, c.ty, c.tz, 0.8, 1 | (Math.random() < 0.1 ? 2 : 0));
    c.crownH = 0;
  }
  if (gone) {
    blocked.set(c.key, c.contained ? now + 20 : Infinity);
    if (!c.elevated && !c.far) {
      if (c.kind === 1) {
        // the cell's own grass / plants go now; the whole 8 m block (trees no flame touched,
        // leftovers) chars once the fire has left it — bounded G.vegetation.burnAt calls
        queueVeg(c.x, c.y, c.z, 1.5, 0);
        if (left <= 0 && bk >= 0 && !vegBlocks.has(bk) && blockQueue.length < 2 * 400) {
          vegBlocks.add(bk);
          blockQueue.push(bk, now + 5);
        }
        charGround(c);
      } else if (G.decals && G.decals.add && !silent) {
        G.decals.add('scorch', _v.set(c.x, c.y + 0.04, c.z), UP, 2.3 + c.seed * 1.3, { life: 300, opacity: 0.8 });
      }
    }
  } else blocked.set(c.key, now + 20);
  if (!silent && !burnt && G.particles && !c.far) G.particles.emit('steam', _v.set(c.x, c.y + 0.3, c.z), { count: 3, scale: 1.1 });
  cellPool.push(c);
}

function windFactor(dx, dz) {
  const l = dx !== 0 && dz !== 0 ? 0.7071 : 1;
  const a = (dx * env.wx + dz * env.wz) * l;
  const k = Math.min(1, env.wind / 9);
  return 1 + k * (a > 0 ? 2.4 * a : 0.78 * a);
}

function trySpread(c) {
  const o = c.owner;
  if (c.kind === 2) c.spreadT = 0.16 + Math.random() * 0.1;
  else c.spreadT = 0.85 + Math.random() * 0.7;
  if (c.contained || c.elevated || c.heat < 0.3 || !o) return;
  // a very large fire starves itself (keeps vegetation rebuilds and burnt bookkeeping bounded)
  const decay = o.total > 500 ? Math.max(0, 1 - (o.total - 500) / 300) : 1;
  const hot = c.heat * (1 - c.wet);
  for (let i = 0; i < 8; i++) {
    const cx = c.cx + NX[i];
    const cz = c.cz + NZ[i];
    const key = keyOf(cx, cz);
    if (cellMap.has(key)) continue;
    const sp = spills.get(key);
    if (sp) {
      if (isBlocked(key)) blocked.delete(key);
      if (Math.random() < 0.97 * (1 - env.rain * 0.4)) igniteCell(cx, cz, o, 4.5 + Math.random() * 2, 1.05, 2, sp.x, undefined, sp.z);
      continue;
    }
    if (isBlocked(key)) continue;
    if (fuelMisses > 10 && !fuelCache.has(key)) continue; // lookup budget per tick; retried next time
    const f = fuelAtCell(cx, cz);
    if (f < 0.08) continue;
    let p = 0.09 * Math.pow(f, 0.6) * windFactor(NX[i], NZ[i]) * env.dry * decay * hot;
    if (i >= 4) p *= 0.7;
    if (c.kind === 2) p *= 0.5; // a burning trail lights the verge, but not every metre of it
    if (Math.random() < p) igniteCell(cx, cz, o, (6 + 11 * f) * (0.85 + Math.random() * 0.3), 0.85 + Math.min(0.5, f * 0.5), 1);
  }
  // spotting: embers carried downwind start new cells ahead of the front
  if (env.wind > 5.5 && c.kind === 1 && Math.random() < 0.05 * Math.min(1, env.wind / 14) * env.dry * decay) {
    const d = 2 + Math.floor(Math.random() * 3);
    const cx = c.cx + Math.round(env.wx * d + (Math.random() - 0.5));
    const cz = c.cz + Math.round(env.wz * d + (Math.random() - 0.5));
    const key = keyOf(cx, cz);
    if (!cellMap.has(key) && !isBlocked(key) && (fuelCache.has(key) || fuelMisses <= 10)) {
      const f = fuelAtCell(cx, cz);
      if (f > 0.25) igniteCell(cx, cz, o, 6 + 11 * f, 0.9, 1);
    }
  }
}

function tickCells(dt) {
  const pl = G.player && G.player.pos ? G.player.pos : G.camera ? G.camera.position : null;
  const quarter = tick & 3;
  nearCells = 0;
  for (let i = cells.length - 1; i >= 0; i--) {
    const c = cells[i];
    let d = dt;
    if (pl) {
      const dx = c.x - pl.x;
      const dz = c.z - pl.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > DROP_DIST * DROP_DIST) {
        c.far = true;
        cellOut(c, true, true);
        continue;
      }
      c.far = d2 > FAR_SIM * FAR_SIM;
      if (c.far) {
        if ((i & 3) !== quarter) continue;
        d = dt * 4;
      } else nearCells++;
    }
    c.age += d;
    c.fuel -= d;
    if (env.rain > 0.02 && !c.elevated) c.wet += env.rain * d * (c.kind === 0 ? 0.3 : 0.2);
    else if (c.wet > 0) c.wet = Math.max(0, c.wet - d * 0.06);
    if (c.fuel <= 0 || c.wet >= 1) {
      cellOut(c, c.fuel <= 0, false);
      continue;
    }
    const target = c.inten * (1 - c.wet * 0.85) * Math.min(1, c.fuel / 2.5);
    c.heat += (target - c.heat) * Math.min(1, d * (target > c.heat ? 1.6 : 2.5));
    c.spreadT -= d;
    if (c.spreadT <= 0) trySpread(c);
  }
}

function cellNear(x, z, y, r) {
  // hottest burning cell whose flames reach (x, z)
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  let best = null;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const c = cellMap.get(keyOf(cx + dx, cz + dz));
      if (!c || c.heat < 0.25) continue;
      const ex = c.x - x;
      const ez = c.z - z;
      const reach = 1.25 + r;
      if (ex * ex + ez * ez > reach * reach) continue;
      if (y !== undefined && (y > c.y + 3.2 + c.tall * 2 || y < c.y - 2.5)) continue;
      if (!best || c.heat > best.heat) best = c;
    }
  }
  return best;
}

// ---- heat on entities ----------------------------------------------------------------------------

function heatRec(e) {
  let r = heatOf.get(e);
  if (!r) {
    r = { h: 0, t: -1, boom: 0 };
    heatOf.set(e, r);
  }
  return r;
}

/** time out of the flames cools a thing down again (h ≈ seconds of recent exposure) */
function cool(r) {
  const gap = r.t >= 0 ? (tick - r.t) / 60 : 0;
  if (gap > 1) r.h = Math.max(0, r.h - (gap - 0.5) * 0.7);
}

function heatEntity(e, c, source) {
  const r = heatRec(e);
  if (r.t === tick) return; // overlapping fires hurt once per tick
  cool(r);
  r.t = tick;
  r.h = Math.min(8, r.h + 0.5);
  const inst = source.instigator;
  const k = clamp(c.heat, 0.3, 1.5);
  _v3.set(c.x, c.y + 0.4, c.z);
  const type = e.type;
  if (type === 'vehicle') {
    if (e.wrecked) return;
    // a fire engine works at the edge of the flames: radiant heat does not cook it (a leaking
    // tank, bullets and blasts still do)
    if (!leaks.has(e) && e.def && e.def.id === 'fire_truck') return;
    const lk = leaks.get(e);
    if (lk) {
      // fire has reached a leaking tank
      r.boom += 0.5;
      if (!e.onFire && typeof e.ignite === 'function') e.ignite({ instigator: inst, type: 'fire' });
      if (r.boom >= 1 && typeof e.explode === 'function') {
        leaks.delete(e);
        e.explode({ type: 'fire', instigator: inst });
      }
      return;
    }
    deal(e, (e.maxHealth > 0 ? e.maxHealth : 1000) * 0.04 * k, source, inst, _v3);
    return;
  }
  if (type === 'npc' || type === 'animal' || type === 'player') {
    deal(e, (type === 'player' ? 4 : 5) * k, source, inst, _v3);
    if (e.alive !== false && !e.onFire && e.flammable !== false && r.h >= 3 && Math.random() < 0.6) fire.ignite(e, { size: 0.7, instigator: inst });
    return;
  }
  // props and everything else with takeDamage
  if (e.flammable && !e.onFire && r.h >= 1) fire.ignite(e, { size: 0.6, instigator: inst });
  else deal(e, 3 * k, source, inst, _v3);
}

function hotCellOf(f) {
  let best = null;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (c.owner === f && (!best || c.heat > best.heat)) best = c;
  }
  return best;
}

function isFireTruck(e) {
  return e.type === 'vehicle' && e.alive !== false && !e.wrecked && e.def && e.def.id === 'fire_truck';
}

/** fire trucks standing at a fire hose the nearest flames (roof monitor: one spot per tick each) */
function truckMonitors(f) {
  G.entities.query(f.pos, f.radius + MONITOR_REACH, isFireTruck, _trucks);
  for (let k = 0; k < _trucks.length; k++) {
    const v = _trucks[k];
    if (v.velocity && v.velocity.x * v.velocity.x + v.velocity.z * v.velocity.z > 4) continue; // standing (≤ 2 m/s)
    let best = null;
    let bd = MONITOR_REACH * MONITOR_REACH;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const dx = c.x - v.pos.x;
      const dz = c.z - v.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) {
        bd = d2;
        best = c;
      }
    }
    if (!best) continue;
    _v2.set(best.x, best.y, best.z);
    const P = G.particles;
    if (P && P.emit) {
      _v.set(v.pos.x, v.pos.y + 3.2, v.pos.z);
      _v3.set(best.x - _v.x, 0, best.z - _v.z);
      const d = Math.max(1, _v3.length());
      _v3.multiplyScalar(1 / d);
      _v3.y = 0.3 + d * 0.011 + (best.crownH > 0 ? 0.12 : 0);
      _v3.normalize();
      monitorOpts.dir = _v3;
      monitorOpts.speed = clamp(0.8 + d * 0.052, 1, 3.2);
      P.emit('water_jet', _v, monitorOpts);
      P.emit('steam', _v2, STEAM_OPTS);
    }
    fire.extinguish(_v2, 3.2, 1);
  }
  _trucks.length = 0;
}

function tickHearth(f) {
  // centroid / extent from the per-tick sums
  if (f._sn > 0) {
    const cx = f._sx / f._sn;
    const cy = f._sy / f._sn;
    const cz = f._sz / f._sn;
    f.pos.set(cx, cy, cz);
    f.radius = clamp(Math.sqrt(f._ext) + 1.6, 1.2, 14);
    G.entities.update(f);
  }
  if (f.cells <= 0) {
    putOutHearth(f, true);
    return;
  }
  G.entities.query(f.pos, f.radius + 0.6, burnable, _near);
  for (let k = 0; k < _near.length; k++) {
    const e = _near[k];
    if (!e.pos) continue;
    const c = cellNear(e.pos.x, e.pos.z, e.pos.y, Math.min(1.5, (e.radius || 0.5) * 0.6));
    if (c) heatEntity(e, c, f);
  }
  _near.length = 0;
  f._stim -= 0.5;
  if (f._stim <= 0 && !f.quiet) {
    f._stim = 2.5;
    emitStim(f.pos, clamp(20 + f.radius * 2.5, 25, 60), Math.min(1, 0.5 + f.cells * 0.02), f.instigator);
  }
  if (f.total >= 6 && !f._crime) {
    f._crime = true;
    if (f.instigator && f.instigator === G.player && G.police && G.police.reportCrime) G.police.reportCrime('arson', f.pos, { instigator: f.instigator, severity: 1 });
  }
  // the fire brigade: called once the fire is big and again while it keeps burning (the front
  // moves on from where they were first sent); a truck on the scene works it with its monitor
  if (f.cells >= 10) {
    f._dispT -= 0.5;
    if (f._dispT <= 0) {
      f._dispT = 35;
      const T = G.traffic;
      if (T && typeof T.dispatch === 'function' && T.ambient !== false) {
        try {
          const c = hotCellOf(f);
          T.dispatch('fire', c ? _v.set(c.x, c.y, c.z) : f.pos, { target: f });
        } catch (err) {
          reportError(err, 'fire', 'dispatch');
        }
      }
    }
  }
  truckMonitors(f);
  if (f.total >= 28 && !f._news) {
    f._news = true;
    if (G.news && G.news.post) {
      const d = G.world && G.world.districtAt ? G.world.districtAt(f.pos.x, f.pos.z) : null;
      G.news.post((d && d.name ? d.name + 'で' : '') + '火災が拡大中。消防が出動しています', 'general');
    }
  }
}

function tickHearths(dt) {
  // per-owner sums (one pass over the cells every 0.5 s)
  let due = false;
  for (let i = 0; i < hearths.length; i++) {
    const f = hearths[i];
    f.age += dt;
    f._tick -= dt;
    if (f._tick <= 0) due = true;
  }
  if (!due) return;
  for (let i = 0; i < hearths.length; i++) {
    const f = hearths[i];
    f._sx = f._sy = f._sz = f._sn = f._ext = 0;
  }
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const f = c.owner;
    f._sx += c.x;
    f._sy += c.y;
    f._sz += c.z;
    f._sn++;
  }
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const f = c.owner;
    const dx = c.x - f._sx / f._sn;
    const dz = c.z - f._sz / f._sn;
    const d2 = dx * dx + dz * dz;
    if (d2 > f._ext) f._ext = d2;
  }
  for (let i = hearths.length - 1; i >= 0; i--) {
    const f = hearths[i];
    if (f._tick > 0) continue;
    f._tick += 0.5;
    try {
      tickHearth(f);
    } catch (err) {
      reportError(err, 'fire', 'hearth');
    }
  }
}

// ---- entity fires ----------------------------------------------------------------------------------

function entityFireOf(e) {
  for (let i = 0; i < entFires.length; i++) if (entFires[i].target === e) return entFires[i];
  return null;
}

function stopFx(f) {
  const h = f.fx;
  f.fx = null;
  if (h) {
    try {
      if (typeof h.stop === 'function') h.stop();
      else if (typeof h.dispose === 'function') h.dispose();
    } catch (_) {
      /* already gone */
    }
  }
}

function putOutEntityFire(f, notifyTarget) {
  if (!f.alive) return 0;
  stopFx(f);
  const t = f.target;
  f.target = null;
  removeFire(f, entFires);
  if (t && notifyTarget && t.onFire) {
    try {
      if (typeof t.extinguish === 'function') t.extinguish();
      else t.onFire = false;
    } catch (err) {
      reportError(err, 'fire', 'extinguish');
    }
  }
  G.events.emit('fire:out', { fire: f, pos: f.pos });
  return 1;
}

function igniteEntity(e, o) {
  if (e.type === 'fire') return e;
  if (e.alive === false || e.flammable === false) return null;
  if (e.type === 'structure' || e.type === 'pickup' || e.type === 'marker') return null;
  let f = entityFireOf(e);
  if (f) return f;
  if (e.type === 'tree' || e.veg) {
    // trees char through the vegetation module; the ground under them carries the fire on
    try {
      if (typeof e.ignite === 'function') e.ignite({ instigator: o.instigator || null, fromFire: true });
    } catch (err) {
      reportError(err, 'fire', 'tree');
    }
    return igniteGround(e.pos, { size: 1, instigator: o.instigator });
  }
  if (isWater(e.pos.x, e.pos.z) && e.pos.y < (G.world.waterLevelAt ? G.world.waterLevelAt(e.pos.x, e.pos.z) : 0) + 0.2 && e.type !== 'vehicle') return null;
  if (!e.onFire) {
    if (typeof e.ignite === 'function') {
      let ok;
      try {
        ok = e.ignite({ instigator: o.instigator || null, fromFire: true, type: 'fire' });
      } catch (err) {
        reportError(err, 'fire', 'ignite');
        return null;
      }
      // an entity's own ignite() usually registers the flame through G.fire.ignite(this)
      f = entityFireOf(e);
      if (f) return f;
      if (ok === false || !e.onFire) return null;
    } else e.onFire = true;
  }
  if (entFires.length >= MAX_ENTITY_FIRES) {
    // make room: the oldest fire that is not a vehicle goes out
    let old = null;
    for (let i = 0; i < entFires.length; i++) {
      if (entFires[i].target && entFires[i].target.type !== 'vehicle') {
        old = entFires[i];
        break;
      }
    }
    if (old) putOutEntityFire(old, true);
    else return null;
  }
  const type = e.type;
  const living = type === 'npc' || type === 'animal' || type === 'player';
  const size = o.size > 0 ? o.size : living ? 0.7 : 1;
  const hgt = e.height > 0 ? e.height : living ? 1.7 : (e.radius || 0.6) * 1.2;
  f = {
    type: 'fire',
    name: '火',
    pos: new THREE.Vector3(e.pos.x, e.pos.y + hgt * 0.5, e.pos.z),
    radius: Math.max(0.9, 1.2 * size),
    size,
    alive: true,
    dynamic: true,
    ground: false,
    target: e,
    instigator: o.instigator || null,
    cells: 0,
    age: 0,
    wet: 0,
    life: type === 'vehicle' ? 240 : type === 'player' ? 3.5 : type === 'npc' ? 22 : type === 'animal' ? 10 : o.duration > 0 ? o.duration : 16,
    hgt,
    fx: null,
    _tick: 0.25 + Math.random() * 0.25,
    _stim: 0,
    extinguish() {
      putOutEntityFire(f, true);
    },
  };
  // vehicles draw their own engine fire (vphys); everything else burns through G.fx
  if (type !== 'vehicle' && G.fx && typeof G.fx.attachFire === 'function') {
    try {
      f.fx = G.fx.attachFire(e, { size: living ? 0.75 * size + 0.2 : size, offset: new THREE.Vector3(0, living ? hgt * 0.45 : hgt * 0.3, 0) }) || null;
    } catch (_) {
      f.fx = null;
    }
  }
  entFires.push(f);
  list.push(f);
  G.entities.add(f);
  G.events.emit('fire:start', { fire: f, pos: f.pos });
  emitStim(f.pos, 25, 0.6, f.instigator);
  return f;
}

function tickEntityFire(f, dt) {
  const t = f.target;
  if (!t || t.alive === false || !t.pos) {
    // the body keeps burning where it fell
    const p = t && t.pos ? t.pos : f.pos;
    const living = t && (t.type === 'npc' || t.type === 'animal');
    f.target = null;
    putOutEntityFire(f, false);
    if (living) igniteGround(p, { size: 0.7, fuel: 5, instigator: f.instigator, quiet: true });
    return;
  }
  if (t.onFire === false) {
    putOutEntityFire(f, false);
    return;
  }
  f.pos.set(t.pos.x, t.pos.y + f.hgt * 0.5, t.pos.z);
  f.age += dt;
  f._tick -= dt;
  if (f._tick > 0) return;
  f._tick += 0.5;
  const type = t.type;
  // water, rain
  const W = G.world;
  if (W && W.isWater && W.isWater(t.pos.x, t.pos.z)) {
    const wl = W.waterLevelAt ? W.waterLevelAt(t.pos.x, t.pos.z) : 0;
    if (t.inWater || t.pos.y < wl - 0.2) {
      if (G.particles) G.particles.emit('steam', f.pos, { count: 5, scale: 1.2 });
      putOutEntityFire(f, true);
      return;
    }
  }
  if (env.rain > 0.02) {
    f.wet += env.rain * (type === 'vehicle' ? 0.03 : 0.16);
    if (f.wet >= 1) {
      putOutEntityFire(f, true);
      return;
    }
  }
  if (f.age > f.life) {
    if (type === 'prop' || type === 'npc' || type === 'animal') deal(t, type === 'prop' ? (t.maxHealth || 50) * 2 : 6, f, f.instigator, f.pos);
    if (f.alive) putOutEntityFire(f, true);
    return;
  }
  // burn the target (vehicles run their own fuse / health drain)
  if (type === 'npc' || type === 'animal') deal(t, 4.5 * f.size + 1.5, f, f.instigator, f.pos);
  else if (type === 'player') deal(t, 3, f, f.instigator, f.pos);
  else if (type !== 'vehicle') deal(t, (t.maxHealth > 0 ? t.maxHealth : 40) * 0.11 + 2, f, f.instigator, f.pos);
  if (!f.alive) return;
  // heat on what touches it
  G.entities.query(f.pos, f.radius + 0.4, burnable, _near);
  for (let k = 0; k < _near.length; k++) {
    const e = _near[k];
    if (e === t || !e.pos) continue;
    const r = heatRec(e);
    if (r.t === tick) continue;
    cool(r);
    r.t = tick;
    r.h = Math.min(8, r.h + 0.4);
    if (e.type === 'vehicle') {
      if (!e.wrecked && type === 'vehicle' && t.wrecked) deal(e, (e.maxHealth || 1000) * 0.02, f, f.instigator, f.pos);
      continue;
    }
    deal(e, 3 * f.size, f, f.instigator, f.pos);
    if (e.alive !== false && !e.onFire && e.flammable !== false && r.h >= 1.2 && Math.random() < 0.35) fire.ignite(e, { instigator: f.instigator });
  }
  _near.length = 0;
  // set the ground alight underneath
  if (Math.random() < 0.45) {
    const cx = Math.floor(t.pos.x / CELL);
    const cz = Math.floor(t.pos.z / CELL);
    const key = keyOf(cx, cz);
    if (!cellMap.has(key) && !isBlocked(key)) {
      const gy = groundY(t.pos.x, t.pos.z);
      if (Math.abs(gy - t.pos.y) < 2.5 && (spills.has(key) || fuelAtCell(cx, cz) * env.dry > 0.2)) igniteGround(_v.set(t.pos.x, gy, t.pos.z), { size: 0.9, instigator: f.instigator });
    }
  }
  f._stim -= 0.5;
  if (f._stim <= 0) {
    f._stim = 3;
    emitStim(f.pos, 22, 0.6, f.instigator);
  }
}

// ---- ground ignition -----------------------------------------------------------------------------

function igniteGround(p, o) {
  const x = p.x;
  const z = p.z;
  if (!Number.isFinite(x + z)) return null;
  const size = clamp(o.size > 0 ? o.size : 1, 0.3, 4);
  const gy = groundY(x, z);
  let y = Number.isFinite(p.y) ? p.y : gy;
  if (y < gy - 0.3) y = gy;
  if (isWater(x, z, y)) {
    if (G.particles) G.particles.emit('steam', _v.set(x, y + 0.2, z), { count: 4 });
    return null;
  }
  const elevated = y > gy + 1.2;
  const wall = o.normal && Math.abs(o.normal.y) < 0.5;
  if (wall && G.decals && G.decals.add) G.decals.add('scorch', _v.set(x + o.normal.x * 0.02, y, z + o.normal.z * 0.02), o.normal, 1.6 + Math.random() * 1.2, { exact: true, life: 400, opacity: 0.8 });
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  const key = keyOf(cx, cz);
  const existing = cellMap.get(key);
  let owner = existing ? existing.owner : hearthNear(cx, cz);
  if (!owner) {
    if (hearths.length >= MAX_HEARTHS) {
      // the smallest quiet / old fire makes room
      let old = hearths[0];
      for (let i = 1; i < hearths.length; i++) if (hearths[i].cells < old.cells) old = hearths[i];
      putOutHearth(old, true);
    }
    owner = makeHearth(x, y, z, size, o.instigator, o.quiet);
  } else if (o.instigator && !owner.instigator) owner.instigator = o.instigator;
  const sp = spills.has(key);
  const f = elevated || wall ? 0 : fuelAtCell(cx, cz) * (isBlocked(key) ? 0 : 1);
  // `duration`: a contained fire — burns exactly that long where it was lit and lights nothing
  // around it (scripted fires, camp fires). `fuel`: seconds the igniter's own fuel burns where the
  // ground has none (molotov pools); on vegetation / a spill the ground takes over and it spreads.
  const contained = o.duration > 0 && !existing && !sp;
  const own = o.duration > 0 ? o.duration : o.fuel > 0 ? o.fuel : wall ? 3 + Math.random() * 2 : 5 + 3 * size;
  let kind = 0;
  let burn = own;
  if (contained) {
    kind = 0;
  } else if (sp) {
    kind = 2;
    burn = Math.max(own, 5);
  } else if (f >= 0.08) {
    kind = 1;
    burn = Math.max(own, 6 + 11 * f);
  }
  if (env.rain > 0.3 && kind === 0) burn *= 1 - env.rain * 0.4;
  if (isBlocked(key) && blocked.get(key) !== Infinity) blocked.delete(key);
  const c = igniteCell(cx, cz, owner, burn, clamp(0.6 + size * 0.4, 0.6, 1.6), kind, x, y, z);
  if (c) {
    c.heat = Math.max(c.heat, 0.5);
    if (contained) c.contained = true;
  }
  // a big splash of burning fuel covers the neighbouring cells too
  if (size >= 1.4 && !elevated && !wall) {
    const n = size >= 2.2 ? 8 : 4;
    for (let i = 0; i < n; i++) {
      const nx = cx + NX[i];
      const nz = cz + NZ[i];
      const nk = keyOf(nx, nz);
      if (cellMap.has(nk)) continue;
      const px = (nx + 0.5) * CELL;
      const pz = (nz + 0.5) * CELL;
      if (isWater(px, pz, groundY(px, pz))) continue;
      const nf = contained || isBlocked(nk) ? 0 : fuelAtCell(nx, nz);
      const nc = igniteCell(nx, nz, owner, nf >= 0.08 ? Math.max(own * 0.7, 6 + 11 * nf) : own * (0.55 + Math.random() * 0.25), 0.8, nf >= 0.08 ? 1 : 0);
      if (nc && contained) nc.contained = true;
    }
  }
  if (owner.cells <= 0) {
    // nothing could burn (cell cap): do not leave an empty fire behind
    putOutHearth(owner, true);
    return null;
  }
  return owner;
}

// ---- fuel spills / leaks -------------------------------------------------------------------------

function addSpill(x, z, leak) {
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  const key = keyOf(cx, cz);
  const y = groundY(x, z);
  if (isWater(x, z, y)) return false;
  if (G.decals && G.decals.add) G.decals.add('oil', _v.set(x + (Math.random() - 0.5) * 0.5, y + 0.03, z + (Math.random() - 0.5) * 0.5), UP, 2.1 + Math.random() * 0.9, { life: 150, opacity: 0.85 });
  const s = spills.get(key);
  if (s) {
    s.x = x;
    s.z = z;
    s.t = now;
    return true;
  }
  if (spills.size >= MAX_SPILLS) spills.delete(spills.keys().next().value);
  spills.set(key, { x, y, z, t: now, leak: leak || null });
  if (blocked.get(key) !== undefined) blocked.delete(key);
  return true;
}

function tickLeaks(dt) {
  for (const [v, lk] of leaks) {
    if (!v || v.alive === false || v.wrecked || !v.pos) {
      leaks.delete(v);
      continue;
    }
    lk.t -= dt;
    const len = v.def && v.def.dims ? v.def.dims.length : 4;
    const yaw = v.yaw || 0;
    const x = v.pos.x - Math.sin(yaw) * len * 0.36;
    const z = v.pos.z - Math.cos(yaw) * len * 0.36;
    const dx = x - lk.lx;
    const dz = z - lk.lz;
    const d = Math.sqrt(dx * dx + dz * dz);
    lk.dripT -= dt;
    if (lk.dripT <= 0 && G.particles) {
      lk.dripT = 0.22;
      G.particles.emit('splash', _v.set(x, v.pos.y + 0.25, z), { count: 1, scale: 0.22, color: 0x4a3a1c, speed: 0.4 });
    }
    if (d > 1.25 || lk.first) {
      lk.first = false;
      if (d < 30) lk.left -= d;
      lk.lx = x;
      lk.lz = z;
      addSpill(x, z, v);
    }
    if (lk.left <= 0 || lk.t <= 0) leaks.delete(v);
  }
}

/** burnt-out cells / trees / blocks → G.vegetation.burnAt (the char patches are drawn here) */
function flushVeg() {
  const V = G.vegetation;
  const ok = V && typeof V.burnAt === 'function';
  try {
    let n = Math.min(16, vegQueue.length / 5);
    while (n-- > 0) {
      const flags = vegQueue.pop();
      const r = vegQueue.pop();
      const z = vegQueue.pop();
      const y = vegQueue.pop();
      const x = vegQueue.pop();
      if (!ok) continue;
      _v.set(x, y, z);
      V.burnAt(_v, r, flags & 1 ? burnTree : burnCell);
      if (flags & 2 && V.breakAt) V.breakAt(_v, 0.8, { type: 'fire', pos: _v });
    }
    // one block the fire has left (re-armed when it caught again meanwhile)
    for (let i = 0; i < blockQueue.length; i += 2) {
      if (blockQueue[i + 1] > now) continue;
      const bk = blockQueue[i];
      blockQueue.splice(i, 2);
      if (blockLive.get(bk) > 0) {
        vegBlocks.delete(bk);
        break;
      }
      const bx = Math.floor(bk / 16384) - KOFF;
      const bz = (bk % 16384) - KOFF;
      const x = (bx + 0.5) * VEG_BLOCK * CELL;
      const z = (bz + 0.5) * VEG_BLOCK * CELL;
      if (ok) V.burnAt(_v.set(x, groundY(x, z), z), 6, burnBlock);
      break;
    }
  } catch (err) {
    reportError(err, 'fire', 'vegetation');
  }
}

// ---- fx --------------------------------------------------------------------------------------------

function pickCell(camX, camZ, maxD) {
  // random burning cell, biased towards the camera (a few tries)
  let best = null;
  let bd = Infinity;
  for (let k = 0; k < 3; k++) {
    const c = cells[(Math.random() * cells.length) | 0];
    if (!c || c.heat < 0.3) continue;
    const dx = c.x - camX;
    const dz = c.z - camZ;
    const d = dx * dx + dz * dz;
    if (d < bd && d < maxD * maxD) {
      bd = d;
      best = c;
    }
  }
  return best;
}

function updateProxies(cam) {
  const want = PROXIES[G.quality ? G.quality.level : 'high'] || 2;
  while (proxies.length < want) proxies.push({ ent: { pos: new THREE.Vector3(), alive: true, radius: 1 }, handle: null, cell: null });
  for (let i = 0; i < proxies.length; i++) {
    const p = proxies[i];
    if (!p.handle) continue;
    const c = p.cell;
    const gone = !c || !c.alive || c.heat < 0.25 || i >= want;
    const far = c && (c.x - cam.x) * (c.x - cam.x) + (c.z - cam.z) * (c.z - cam.z) > 95 * 95;
    if (gone || far) {
      try {
        p.handle.stop();
      } catch (_) {
        /* dead */
      }
      p.handle = null;
      p.cell = null;
    }
  }
  if (!cells.length || !G.fx || typeof G.fx.attachFire !== 'function') return;
  for (let i = 0; i < want; i++) {
    const p = proxies[i];
    if (p.handle) continue;
    // nearest hot cell not already covered by another proxy
    let best = null;
    let bd = 75 * 75;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      if (c.heat < 0.5) continue;
      const dx = c.x - cam.x;
      const dz = c.z - cam.z;
      let d = dx * dx + dz * dz;
      if (d >= 75 * 75) continue;
      if (c.crownH > 0 && c.age > 2) d *= 0.35; // torching trees first
      if (d >= bd) continue;
      let clash = false;
      for (let j = 0; j < proxies.length; j++) {
        const q = proxies[j].cell;
        if (q && q !== c && (q.x - c.x) * (q.x - c.x) + (q.z - c.z) * (q.z - c.z) < 81) clash = true;
        if (q === c) clash = true;
      }
      if (clash) continue;
      bd = d;
      best = c;
    }
    if (!best) break;
    p.cell = best;
    // a burning tree: the emitter (flames, light, crackle) sits in its crown
    if (best.crownH > 0) p.ent.pos.set(best.tx, best.ty + best.crownH * 0.55, best.tz);
    else p.ent.pos.set(best.x, best.y + 0.15, best.z);
    p.ent.alive = true;
    try {
      p.handle = G.fx.attachFire(p.ent, { size: best.crownH > 0 ? clamp(1.6 + best.crownH * 0.07, 1.8, 3) : best.kind === 1 ? 1.2 + best.tall * 0.6 : 1, smoke: false }) || null;
    } catch (_) {
      p.handle = null;
    }
    if (!p.handle) p.cell = null;
  }
}

function stopProxies() {
  for (let i = 0; i < proxies.length; i++) {
    const p = proxies[i];
    if (p.handle) {
      try {
        p.handle.stop();
      } catch (_) {
        /* dead */
      }
    }
    p.handle = null;
    p.cell = null;
  }
}

function updateFx(dt) {
  if (!flames) return;
  const cam = G.camera ? G.camera.position : null;
  if (!cam) return;
  const low = G.quality && G.quality.level === 'low';
  flames.begin();
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const dx = c.x - cam.x;
    const dz = c.z - cam.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > 520 * 520) continue;
    const s = c.seed;
    const heat = Math.min(1.25, c.heat);
    const grow = 0.45 + 0.55 * Math.min(1, c.heat);
    const base = c.kind === 1 ? 1.5 + 2.6 * c.tall : c.kind === 2 ? 1.25 : 1.1 + 0.55 * c.inten;
    const h = base * grow * (0.85 + 0.3 * s);
    const w = (c.kind === 1 ? 2.5 : 2.0) * (0.85 + 0.3 * ((s * 3.7) % 1));
    if (d2 < 120 * 120) {
      flames.glow(c.x, c.y, c.z, 7 + c.tall * 2, s, heat * 0.85);
      flames.flame(c.x, c.y, c.z, w, h, s, heat);
      const a = s * 6.283;
      flames.flame(c.x + Math.cos(a) * 0.75, c.y, c.z + Math.sin(a) * 0.75, w * 0.8, h * (0.62 + 0.3 * ((s * 5.3) % 1)), s + 0.37, heat);
      if (!low) flames.flame(c.x - Math.cos(a + 1.3) * 0.8, c.y, c.z - Math.sin(a + 1.3) * 0.8, w * 0.7, h * (0.5 + 0.4 * ((s * 9.1) % 1)), s + 0.71, heat * 0.95);
    } else {
      // far: one wider flame per cell (and a glow so it still reads from the air)
      flames.flame(c.x, c.y, c.z, w * 1.5, h * 1.25, s, heat);
      if (d2 < 300 * 300) flames.glow(c.x, c.y, c.z, 7.5, s, heat * 0.8);
    }
  }
  // crown fire: the flames climb the tree a cell owns and torch its crown
  crownStat.n = 0;
  crownStat.top = 0;
  crownStat.flames = 0;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const H = c.crownH;
    if (!(H > 0)) continue;
    crownStat.n++;
    const dx = c.tx - cam.x;
    const dz = c.tz - cam.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > 520 * 520) continue;
    // climbs for the first seconds, dies back with the cell's fuel
    const k = clamp((c.age - 0.8) / 3.5, 0, 1) * Math.min(1, c.heat * 1.15);
    if (k < 0.08) continue;
    const s = c.seed;
    const heat = Math.min(1.25, c.heat);
    const y0 = c.ty + H * (0.62 - 0.4 * k); // flame foot: from the lower crown down the trunk
    const fh = H * (0.5 + 0.42 * k) * (0.9 + 0.2 * s);
    const fw = clamp(H * 0.42, 2.2, 7) * (0.85 + 0.3 * ((s * 4.1) % 1));
    flames.flame(c.tx, y0, c.tz, fw, fh, s + 0.19, heat);
    crownStat.flames++;
    if (y0 + fh - c.ty > crownStat.top) crownStat.top = y0 + fh - c.ty;
    if (d2 < 160 * 160) {
      const a = s * 6.283 + 2.1;
      flames.flame(c.tx + Math.cos(a) * fw * 0.3, c.ty + H * 0.34, c.tz + Math.sin(a) * fw * 0.3, fw * 0.7, H * 0.5 * k * (0.8 + 0.4 * ((s * 7.7) % 1)), s + 0.53, heat * 0.95);
      crownStat.flames++;
      if (!low && d2 < 90 * 90) {
        // trunk fire linking the ground flames to the crown
        flames.flame(c.tx - Math.cos(a) * 0.4, c.ty + 0.3, c.tz - Math.sin(a) * 0.4, 1.5, H * 0.45 * k, s + 0.83, heat * 0.9);
        crownStat.flames++;
      }
    }
  }
  flames.end(G.time.now !== undefined ? G.time.now : now);
  if (!cells.length) {
    if (proxies.length) stopProxies();
    return;
  }
  const P = G.particles;
  if (P && P.emit) {
    const n = cells.length;
    // smoke: thick columns over the whole burning area (visible from far away)
    smokeAcc += dt * Math.min(low ? 6 : 11, 1.4 + n * 0.14);
    let guard = 4;
    while (smokeAcc >= 1 && guard-- > 0) {
      smokeAcc -= 1;
      const c = pickCell(cam.x, cam.z, 600);
      if (!c) continue;
      const big = Math.min(2.6, 0.9 + Math.sqrt(c.owner ? c.owner.cells : 1) * 0.2 + c.tall * 0.5);
      smokeOpts.scale = big * (c.kind === 0 ? 0.75 : 1);
      smokeOpts.color = c.kind === 1 && c.tall < 0.4 ? GRASS_SMOKE : undefined;
      if (c.crownH > 0 && c.age > 2) _v.set(c.tx, c.ty + c.crownH * 0.8, c.tz);
      else _v.set(c.x, c.y + 0.9 + c.tall, c.z);
      P.emit(c.wet > 0.3 ? 'steam' : 'smoke_column', _v, smokeOpts);
    }
    if (smokeAcc > 3) smokeAcc = 3;
    // one tall plume over the biggest fire: the landmark you see from the other side of town
    plumeAcc += dt * (low ? 0.5 : 1.1);
    if (plumeAcc >= 1) {
      plumeAcc = 0;
      let big = null;
      for (let i = 0; i < hearths.length; i++) if (hearths[i].cells >= 14 && (!big || hearths[i].cells > big.cells)) big = hearths[i];
      if (big) {
        const k = Math.sqrt(big.cells);
        plumeOpts.scale = clamp(1.6 + k * 0.28, 2.4, 5);
        plumeOpts.life = clamp(1.3 + k * 0.12, 1.6, 2.6);
        plumeOpts.speed = 1.5;
        plumeOpts.count = low ? 1 : 2;
        P.emit('smoke_column', _v.set(big.pos.x + (Math.random() - 0.5) * big.radius, big.pos.y + 2.5, big.pos.z + (Math.random() - 0.5) * big.radius), plumeOpts);
      }
    }
    // embers and warm near smoke
    emberAcc += dt * Math.min(5, 0.8 + nearCells * 0.07) * (1 + Math.min(1, env.wind / 10));
    if (emberAcc >= 1) {
      emberAcc -= 1;
      const c = pickCell(cam.x, cam.z, 90);
      if (c && c.crownH > 0 && c.age > 2) P.emit('ember', _v.set(c.tx, c.ty + c.crownH * 0.75, c.tz), CROWN_EMBERS);
      else if (c) P.emit('ember', _v.set(c.x, c.y + 0.6 + c.tall, c.z), { count: 3 + ((c.tall * 3) | 0), scale: 1 });
      if (emberAcc > 2) emberAcc = 2;
    }
    puffAcc += dt * Math.min(5, 1 + nearCells * 0.06);
    if (puffAcc >= 1) {
      puffAcc -= 1;
      const c = pickCell(cam.x, cam.z, 60);
      if (c) P.emit('smoke_fire', _v.set(c.x, c.y + 1.1 + c.tall * 1.5, c.z), { count: 1, scale: 1 + c.tall * 0.5 });
      if (puffAcc > 2) puffAcc = 2;
    }
  }
  proxyT -= dt;
  if (proxyT <= 0) {
    proxyT = 0.4;
    updateProxies(cam);
  }
}

/** a lightning strike near the player can start a wildfire where the land is dry enough */
function onLightning(e) {
  const pl = G.player && G.player.pos;
  if (!pl || !e || !e.dir || !(e.distance > 0) || e.distance > DROP_DIST - 40 || now < strikeT) return;
  const dz = e.dir.z !== undefined ? e.dir.z : e.dir.y || 0;
  const l = Math.hypot(e.dir.x, dz);
  if (!(l > 1e-3)) return;
  const x = pl.x + (e.dir.x / l) * e.distance;
  const z = pl.z + (dz / l) * e.distance;
  const y = groundY(x, z);
  if (!Number.isFinite(y) || isWater(x, z, y)) return;
  const f = fire.fuelAt(x, z);
  if (f < 0.15 || Math.random() > 0.1 + fire.risk(x, z) * 1.3) return;
  strikeT = now + 25;
  _v2.set(x, y, z);
  if (G.particles) G.particles.emit('spark', _v2, { count: 14, scale: 1.4 });
  igniteGround(_v2, { size: 1.5, instigator: null });
}

// ---- system ----------------------------------------------------------------------------------------

function sampleEnv() {
  const w = G.weather;
  if (w) {
    env.rain = clamp((w.rainIntensity > 0 ? w.rainIntensity : 0) + (w.snowIntensity > 0 ? w.snowIntensity * 0.5 : 0), 0, 1);
    env.wet = clamp(w.wetness > 0 ? w.wetness : 0, 0, 1);
    if (w.windDir) {
      env.wx = w.windDir.x;
      env.wz = w.windDir.y !== undefined ? w.windDir.y : w.windDir.z || 0;
    }
    env.wind = w.windSpeed > 0 ? w.windSpeed : 0;
  } else {
    env.rain = 0;
    env.wet = 0;
  }
  env.dry = (1 - 0.8 * env.wet) * (1 - 0.9 * env.rain);
}

function setCaps() {
  cap = CELL_CAPS[G.quality ? G.quality.level : 'high'] || CELL_CAPS.high;
}

function buildFlames() {
  if (flames) flames.dispose();
  flames = createFlameField(cap * 6 + 16);
  if (G.scene) G.scene.add(flames.mesh);
  // the burnt ground survives a quality change (only its ring size follows the first level seen)
  if (!chars) {
    chars = createCharField(CHAR_CAPS[G.quality ? G.quality.level : 'high'] || CHAR_CAPS.high);
    if (G.scene) G.scene.add(chars.mesh);
  }
}

function onDamage(e) {
  // a bullet through the fuel tank (rear, low) starts a leak
  const v = e && e.target;
  const info = e && e.info;
  if (!v || v.type !== 'vehicle' || !info || info.type !== 'bullet' || !info.point || v.wrecked || leaks.has(v)) return;
  const d = v.def && v.def.dims;
  if (!d || (v.def.flags && v.def.flags.armored) || !v.pos) return;
  const cls = v.def.class;
  if (cls === 'bicycle' || cls === 'boat') return;
  const yaw = v.yaw || 0;
  const dx = info.point.x - v.pos.x;
  const dz = info.point.z - v.pos.z;
  const lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const ly = info.point.y - v.pos.y;
  if (lz < -d.length * 0.22 && ly < d.height * 0.5 && Math.random() < 0.45) fire.leak(v, { instigator: info.instigator });
}

function onExplosion(e) {
  if (!e || !e.pos) return;
  const rad = e.radius > 0 ? e.radius : 6;
  if (spills.size) {
    const r = rad * 0.8;
    for (const s of spills.values()) {
      const dx = s.x - e.pos.x;
      const dz = s.z - e.pos.z;
      if (dx * dx + dz * dz < r * r) {
        igniteGround(_v2.set(s.x, s.y, s.z), { size: 0.9, instigator: e.instigator || null });
        break; // the rest of the puddle / trail catches from this cell
      }
    }
  }
}

export const fire = registerSystem({
  name: 'fire',
  order: 78,

  /** every live fire entity (ground hearths and entity fires) */
  list,
  /** burning ground cells (read-only diagnostics): {x, y, z, heat, fuel, kind, owner} */
  cells,

  get cellCount() {
    return cells.length;
  },
  get cap() {
    return cap;
  },

  init() {
    setCaps();
    buildFlames();
    const on = (n, fn) => G.events.on(n, fn);
    on('quality:change', () => {
      setCaps();
      buildFlames();
      while (cells.length > cap) evictCell();
    });
    on('damage', (e) => {
      try {
        onDamage(e);
      } catch (err) {
        reportError(err, 'fire', 'damage-event');
      }
    });
    on('explosion', (e) => {
      try {
        onExplosion(e);
      } catch (err) {
        reportError(err, 'fire', 'explosion-event');
      }
    });
    on('vehicle:destroyed', (e) => {
      if (e && e.vehicle) leaks.delete(e.vehicle);
    });
    on('weather:lightning', (e) => {
      try {
        onLightning(e);
      } catch (err) {
        reportError(err, 'fire', 'lightning-event');
      }
    });
    on('game:new', () => this.clear(true));
    if (G.debug && G.debug.register) G.debug.register('fireStats', () => this.stats());
  },

  /**
   * ignite(pos | entity, {size=1, instigator, fuel, duration, normal, quiet}) → fire | null.
   * A position lights the ground there: vegetation / spilled fuel burn and spread, bare ground
   * burns for `fuel` seconds (default 5 + 3 × size) as a pool; `size` ≥ 1.4 splashes over the
   * neighbouring cells; an explicit `duration` makes it a contained fire that burns exactly that
   * long on any ground and spreads nowhere; `normal` of a wall leaves soot and a short clinging
   * flame. Fires lit next to a burning one join it (the same entity is returned). An entity is
   * set alight through its own `ignite()` (returns the fire following it); structures only
   * scorch (null). Water → null.
   */
  ignite(target, opts) {
    if (!target) return null;
    const o = opts || {};
    try {
      if (target.pos && target.type) return igniteEntity(target, o);
      return igniteGround(target, o);
    } catch (err) {
      reportError(err, 'fire', 'ignite');
      return null;
    }
  },

  /**
   * extinguish(fire | entity | pos, radius=2, strength=1) → number of cells + fires put out.
   * A fire entity / burning entity is put out whole. A position soaks everything within
   * `radius`: strength ≥ 1 kills it at once (fire-truck cannon, water drop), less accumulates
   * (0.45 ≈ three water-gun ticks per spot); soaked ground cannot re-ignite for 20 s.
   */
  extinguish(target, radius, strength) {
    if (!target) return 0;
    try {
      if (target.type === 'fire') return target.ground ? putOutHearth(target, false) : putOutEntityFire(target, true);
      if (target.type) {
        const f = entityFireOf(target);
        let n = f ? putOutEntityFire(f, true) : 0;
        if (target.onFire) {
          if (typeof target.extinguish === 'function') target.extinguish();
          else target.onFire = false;
          n = n || 1;
        }
        return n;
      }
      if (!Number.isFinite(target.x + target.z)) return 0;
      const r = radius > 0 ? radius : 2;
      const s = strength > 0 ? strength : 1;
      let n = 0;
      for (let i = cells.length - 1; i >= 0; i--) {
        const c = cells[i];
        const dx = c.x - target.x;
        const dz = c.z - target.z;
        const rr = r + 1;
        if (dx * dx + dz * dz > rr * rr) continue;
        if (Number.isFinite(target.y) && Math.abs(c.y - target.y) > r + 3) continue;
        c.wet += s;
        if (c.wet >= 1) {
          cellOut(c, false, false);
          n++;
        }
      }
      for (let i = entFires.length - 1; i >= 0; i--) {
        const f = entFires[i];
        const rr = r + f.radius * 0.5;
        if (f.pos.distanceToSquared(target) > rr * rr) continue;
        f.wet += s;
        if (f.wet >= 1) n += putOutEntityFire(f, true);
      }
      // wet ground does not catch again for a while
      if (s >= 0.4) {
        const until = now + 20;
        const c0 = Math.floor((target.x - r) / CELL);
        const c1 = Math.floor((target.x + r) / CELL);
        const z0 = Math.floor((target.z - r) / CELL);
        const z1 = Math.floor((target.z + r) / CELL);
        if ((c1 - c0 + 1) * (z1 - z0 + 1) <= 400) {
          for (let cx = c0; cx <= c1; cx++) {
            for (let cz = z0; cz <= z1; cz++) {
              const key = keyOf(cx, cz);
              if (!cellMap.has(key) && blocked.get(key) === undefined && !spills.has(key)) blocked.set(key, until);
            }
          }
        }
      }
      return n;
    } catch (err) {
      reportError(err, 'fire', 'extinguish');
      return 0;
    }
  },

  /** at(pos, radius=0) → true when something burns within `radius` of `pos`. */
  at(pos, radius) {
    if (!pos) return false;
    const r = radius > 0 ? radius : 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const dx = c.x - pos.x;
      const dz = c.z - pos.z;
      const rr = r + 1.2;
      if (dx * dx + dz * dz <= rr * rr) return true;
    }
    for (let i = 0; i < entFires.length; i++) {
      const f = entFires[i];
      const rr = r + f.radius;
      if (f.pos.distanceToSquared(pos) <= rr * rr) return true;
    }
    return false;
  },

  /**
   * nearest(pos, maxDist=60, out?) → out {x, y, z, dist} of the burning ground cell closest to
   * `pos` (the fire's front as seen from there), or null. Fire crews re-aim with it.
   */
  nearest(pos, maxDist, out) {
    if (!pos || !cells.length) return null;
    const m = maxDist > 0 ? maxDist : 60;
    let best = null;
    let bd = m * m;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const dx = c.x - pos.x;
      const dz = c.z - pos.z;
      const d = dx * dx + dz * dz;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (!best) return null;
    const o = out || {};
    o.x = best.x;
    o.y = best.y;
    o.z = best.z;
    o.dist = Math.sqrt(bd);
    return o;
  },

  /** heatAt(pos) → 0..1.5 flame intensity at a point (0 = not in flames). */
  heatAt(pos) {
    if (!pos) return 0;
    const c = cellNear(pos.x, pos.z, pos.y, 0);
    return c ? c.heat : 0;
  },

  /** fuelAt(x, z) → 0..1.2 how well the ground would burn right now (0 = never / already burnt). */
  fuelAt(x, z) {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const key = keyOf(cx, cz);
    if (spills.has(key)) return 1;
    if (isBlocked(key)) return 0;
    return fuelAtCell(cx, cz) * env.dry;
  },

  /** risk(x, z) → 0..1 wildfire risk: dry biome × dry weather (0 in rain / snow / on water). */
  risk(x, z) {
    sampleEnv();
    return clamp(biomeDry(x, z) * 0.75 * env.dry * (0.75 + Math.min(0.25, env.wind / 40)), 0, 1);
  },

  /**
   * spill(pos, {radius=1.2, leak}) → true. Pours fuel on the ground (oil decals): it lights from
   * any flame, spark (`spark`), explosion or burning neighbour and burns fast on any surface.
   */
  spill(pos, opts) {
    if (!pos || !Number.isFinite(pos.x + pos.z)) return false;
    const r = opts && opts.radius > 0 ? Math.min(6, opts.radius) : 1.2;
    let ok = addSpill(pos.x, pos.z, opts && opts.leak);
    for (let a = 0, n = r > 1.6 ? Math.ceil(r * 3) : 0; a < n; a++) {
      const t = (a / n) * Math.PI * 2;
      const d = r * (0.5 + 0.5 * ((a * 0.618) % 1));
      ok = addSpill(pos.x + Math.cos(t) * d, pos.z + Math.sin(t) * d, null) || ok;
    }
    return ok;
  },

  /** trail(from, to) → number of spill points poured along the segment (every 1.3 m, ≤ 60). */
  trail(from, to) {
    if (!from || !to) return 0;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const n = Math.min(60, Math.max(1, Math.ceil(Math.sqrt(dx * dx + dz * dz) / 1.3)));
    let k = 0;
    for (let i = 0; i <= n; i++) if (addSpill(from.x + (dx * i) / n, from.z + (dz * i) / n, null)) k++;
    return k;
  },

  /**
   * leak(vehicle, {length=45, duration=30, instigator}) → true. The vehicle drips fuel: a puddle
   * where it stands, a trail where it drives; fire reaching it blows the tank.
   */
  leak(vehicle, opts) {
    if (!vehicle || !vehicle.pos || vehicle.wrecked || leaks.has(vehicle) || leaks.size >= 6) return false;
    const o = opts || {};
    leaks.set(vehicle, { left: o.length > 0 ? o.length : 45, t: o.duration > 0 ? o.duration : 30, lx: vehicle.pos.x, lz: vehicle.pos.z, dripT: 0, first: true, instigator: o.instigator || null });
    return true;
  },

  /** leaking(vehicle) → boolean */
  leaking(vehicle) {
    return leaks.has(vehicle);
  },

  /**
   * spark(pos, instigator, chance=1) → fire | null. A spark / muzzle flash / bullet strike: always
   * lights spilled fuel within ~1.5 m, and dry vegetation with probability chance × fuel × risk.
   */
  spark(pos, instigator, chance) {
    if (!pos || !Number.isFinite(pos.x + pos.z)) return null;
    const cx = Math.floor(pos.x / CELL);
    const cz = Math.floor(pos.z / CELL);
    let s = spills.get(keyOf(cx, cz));
    if (!s) {
      for (let i = 0; i < 8 && !s; i++) {
        const q = spills.get(keyOf(cx + NX[i], cz + NZ[i]));
        if (q && (q.x - pos.x) * (q.x - pos.x) + (q.z - pos.z) * (q.z - pos.z) < 2.6) s = q;
      }
    }
    if (s) return this.ignite(_v2.set(s.x, s.y, s.z), { size: 0.9, instigator });
    const c = chance === undefined ? 1 : chance;
    if (c > 0 && !cellMap.has(keyOf(cx, cz)) && Math.random() < c * this.fuelAt(pos.x, pos.z) * biomeDry(pos.x, pos.z)) return this.ignite(pos, { size: 0.8, instigator });
    return null;
  },

  /** stats() → budgets and timings */
  stats() {
    return {
      cells: cells.length,
      cap,
      near: nearCells,
      hearths: hearths.length,
      entityFires: entFires.length,
      fires: list.length,
      spills: spills.size,
      leaks: leaks.size,
      blocked: blocked.size,
      flames: flames ? flames.count : 0,
      flameCap: flames ? flames.cap : 0,
      chars: chars ? chars.count : 0,
      proxies: proxies.reduce((n, p) => n + (p.handle ? 1 : 0), 0),
      proxyTop: proxies.reduce((m, p) => (p.handle && p.cell ? Math.max(m, p.ent.pos.y - p.cell.y) : m), 0),
      crowns: crownStat.n,
      crownFlames: crownStat.flames,
      crownTop: crownStat.top,
      vegQueue: vegQueue.length / 5 + blockQueue.length / 2,
      wind: env.wind,
      rain: env.rain,
      dry: env.dry,
      simMs,
      fxMs,
    };
  },

  /** clear(resetBurnt = false) — puts out everything; `true` also forgets burnt ground and spills. */
  clear(resetBurnt) {
    for (let i = hearths.length - 1; i >= 0; i--) putOutHearth(hearths[i], true);
    for (let i = entFires.length - 1; i >= 0; i--) putOutEntityFire(entFires[i], true);
    for (let i = cells.length - 1; i >= 0; i--) cellOut(cells[i], true, true);
    leaks.clear();
    vegQueue.length = 0;
    blockQueue.length = 0;
    blockLive.clear();
    crownTrees.clear();
    stopProxies();
    if (resetBurnt) {
      blocked.clear();
      spills.clear();
      fuelCache.clear();
      vegBlocks.clear();
      if (chars) chars.clear();
      strikeT = 0;
    }
    if (flames) {
      flames.begin();
      flames.end(0);
    }
  },

  fixedUpdate(dt) {
    const t0 = performance.now();
    now = G.time.game;
    tick++;
    fuelMisses = 0;
    if (!cells.length && !hearths.length && !entFires.length && !leaks.size && !vegQueue.length && !blockQueue.length) {
      if ((tick & 255) === 0) this._gc();
      simMs *= 0.95;
      return;
    }
    sampleEnv();
    if (leaks.size) tickLeaks(dt);
    if (cells.length) tickCells(dt);
    if (hearths.length) tickHearths(dt);
    for (let i = entFires.length - 1; i >= 0; i--) {
      try {
        tickEntityFire(entFires[i], dt);
      } catch (err) {
        reportError(err, 'fire', 'entity');
      }
    }
    // charred vegetation: a batch every 0.3 s (one vegetation rebuild for all of them)
    if (vegQueue.length || blockQueue.length) {
      vegT -= dt;
      if (vegT <= 0) {
        vegT = 0.3;
        flushVeg();
      }
    }
    if ((tick & 255) === 0) this._gc();
    simMs += (performance.now() - t0 - simMs) * 0.1;
  },

  update(dt) {
    const t0 = performance.now();
    if (!cells.length && (!flames || !flames.count) && !proxies.some((p) => p.handle)) return;
    try {
      updateFx(dt);
    } catch (err) {
      reportError(err, 'fire', 'fx');
    }
    fxMs += (performance.now() - t0 - fxMs) * 0.1;
  },

  /** bounded bookkeeping: soaked cells expire, burnt memory / spills are capped */
  _gc() {
    if (blocked.size > 400) {
      for (const [k, t] of blocked) if (t !== Infinity && t < now) blocked.delete(k);
      if (blocked.size > 6000) {
        let n = blocked.size - 5000;
        for (const k of blocked.keys()) {
          if (n-- <= 0) break;
          blocked.delete(k);
        }
      }
    }
    for (const [k, s] of spills) if (now - s.t > 200) spills.delete(k);
    if (vegBlocks.size > 3000) vegBlocks.clear();
  },
});

export default fire;
