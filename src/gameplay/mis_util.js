// MUGEN CITY — missions helpers (module `missions`): places on the real island, formatting, safe
// calls, player reference position and debug movement used by the mission bots.
//
// Pure helpers — no system registration. Everything reads other systems through `G` at call
// time and never throws (null when a place cannot be found).

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';

export const TAU = Math.PI * 2;
export const _v1 = new THREE.Vector3();
export const _v2 = new THREE.Vector3();
export const _v3 = new THREE.Vector3();

/** safe(fn, tag, ...args) → fn's result or undefined (errors go to G.debug.errors) */
export function safe(fn, tag, a, b, c) {
  if (typeof fn !== 'function') return undefined;
  try {
    return fn(a, b, c);
  } catch (err) {
    reportError(err, 'missions', tag || 'call');
    return undefined;
  }
}

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** horizontal distance between two {x, z} */
export function d2(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** fmtTime(seconds) → 'm:ss' */
export function fmtTime(s) {
  const t = Math.max(0, Math.ceil(Number(s) || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}

/** yen(n) → '¥12,345' */
export function yen(n) {
  return '¥' + Math.round(Number(n) || 0).toLocaleString('ja-JP');
}

/** round100(n) */
export function round100(n) {
  return Math.max(0, Math.round((Number(n) || 0) / 100) * 100);
}

/** the player's reference position: the vehicle when driving */
export function playerRef() {
  const p = G.player;
  if (!p) return null;
  return p.vehicle && p.vehicle.pos ? p.vehicle.pos : p.pos;
}

/** speed of the player (vehicle speed when driving), m/s, unsigned */
export function playerSpeed() {
  const p = G.player;
  if (!p) return 0;
  if (p.vehicle) return Math.abs(Number(p.vehicle.speed) || 0);
  const v = p.velocity;
  return v ? Math.hypot(v.x, v.z) : 0;
}

/** ground height (walkable surface) */
export function groundY(x, z) {
  const W = G.world;
  let y = W && W.groundAt ? W.groundAt(x, z) : 0;
  if (!Number.isFinite(y)) y = W && W.heightAt ? W.heightAt(x, z) : 0;
  return Number.isFinite(y) ? y : 0;
}

/** surface height: ground or water level, whichever is higher */
export function surfaceY(x, z) {
  const g = groundY(x, z);
  const W = G.world;
  const w = W && W.waterLevelAt ? W.waterLevelAt(x, z) : -Infinity;
  return Number.isFinite(w) && w > g ? w : g;
}

export function isWater(x, z) {
  return !!(G.world && G.world.isWater && G.world.isWater(x, z));
}

/** spot(x, z, yaw) → plain place object */
export function spot(x, z, yaw, y) {
  return { x, y: Number.isFinite(y) ? y : groundY(x, z), z, yaw: Number.isFinite(yaw) ? yaw : 0 };
}

/**
 * roadSpot(x, z, maxDist=250, {kerb}) → {x, y, z, yaw, lane, s} on the nearest traffic lane facing
 * its driving direction; `kerb` shifts it to the kerb side (left-hand traffic) for parking.
 */
export function roadSpot(x, z, maxDist, opts) {
  const R = G.roads;
  if (!R || !R.nearestLane) return null;
  const n = R.nearestLane(x, z, maxDist || 250, {});
  if (!n || !n.lane) return null;
  const p = R.lanePoint(n.lane, n.s, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
  const yaw = Math.atan2(p.dx, p.dz);
  let px = p.x;
  let pz = p.z;
  if (opts && opts.kerb) {
    // left of the driving direction = (fz, -fx)
    const off = (n.lane.width || 3.2) * 0.5 - 1.1;
    px += Math.cos(yaw) * off;
    pz += -Math.sin(yaw) * off;
  }
  return { x: px, y: groundY(px, pz), z: pz, yaw, lane: n.lane, s: n.s };
}

/** randomRoad(x, z, minR, maxR) → road spot at a random lane between the radii | null */
export function randomRoad(x, z, minR, maxR) {
  const R = G.roads;
  if (!R || !R.randomLaneNear) return null;
  const r = R.randomLaneNear(x, z, minR, maxR, Math.random);
  if (!r) return null;
  return { x: r.x, y: groundY(r.x, r.z), z: r.z, yaw: Number.isFinite(r.yaw) ? r.yaw : Math.atan2(r.dx, r.dz), lane: r.lane, s: r.s };
}

/** randomWalk(x, z, minR, maxR) → sidewalk point between the radii | null */
export function randomWalk(x, z, minR, maxR) {
  const R = G.roads;
  if (!R || !R.randomSidewalkNear) return null;
  const r = R.randomSidewalkNear(x, z, minR, maxR, Math.random);
  if (!r) return null;
  return { x: r.x, y: groundY(r.x, r.z), z: r.z, yaw: Math.atan2(r.dx || 0, r.dz || 1) };
}

/** pois(type) → array (never null) */
export function pois(type) {
  const W = G.world;
  if (!W) return [];
  if (W.poisOfType) {
    const a = W.poisOfType(type);
    if (Array.isArray(a)) return a;
  }
  return Array.isArray(W.pois) ? W.pois.filter((p) => p.type === type) : [];
}

/**
 * poiNear(type, x, z, {min, max, filter, random}) → poi | null. Nearest (or a random one with
 * `random`) POI of `type` whose distance lies within min..max.
 */
export function poiNear(type, x, z, opts) {
  const o = opts || {};
  const min = o.min || 0;
  const max = o.max > 0 ? o.max : Infinity;
  const list = pois(type);
  const ok = [];
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < min || d > max) continue;
    if (o.filter && !o.filter(p)) continue;
    ok.push(p);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  if (o.random && ok.length) return ok[Math.floor(Math.random() * ok.length) % ok.length];
  if (!best && o.fallback !== false && (min > 0 || max < Infinity)) return poiNear(type, x, z, { filter: o.filter, fallback: false });
  return best;
}

/** giverPoi(role) → the mission_giver POI of that role | null */
export function giverPoi(role) {
  const list = pois('mission_giver');
  for (let i = 0; i < list.length; i++) if (list[i].data && list[i].data.npc === role) return list[i];
  return null;
}

/** site(name) → G.world.sites[name] | null */
export function site(name) {
  const s = G.world && G.world.sites ? G.world.sites[name] : null;
  return s && Number.isFinite(s.x) ? s : null;
}

/** home() → {x, y, z, yaw} new-game home (spawn point) */
export function home() {
  const sp = G.world && G.world.spawnPoint;
  return sp ? { x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw || 0 } : { x: 0, y: 0, z: 0, yaw: 0 };
}

/** door spot in front of a POI (on the street side) */
export function poiFront(poi, dist) {
  if (!poi) return null;
  const yaw = Number(poi.yaw) || 0;
  const d = Number.isFinite(dist) ? dist : 3;
  const x = poi.x + Math.sin(yaw) * d;
  const z = poi.z + Math.cos(yaw) * d;
  return { x, y: groundY(x, z), z, yaw };
}

/** kerb spot on the road nearest a POI (where a vehicle stops for it) */
export function poiKerb(poi) {
  if (!poi) return null;
  const f = poiFront(poi, 6);
  return roadSpot(f.x, f.z, 120, { kerb: true }) || f;
}

/** seaSpot(x, z, minDepth) → {x, y: 0, z} open sea | null */
export function seaSpot(x, z, minDepth, maxR) {
  const D = G.debug;
  if (D && D.findSeaSpot) {
    const s = safe(() => D.findSeaSpot(x, z, { minDepth: minDepth || 6, radius: 40, maxR: maxR || 3000, step: 40 }), 'seaSpot');
    if (s) return { x: s.x, y: 0, z: s.z };
  }
  // fallback: walk outwards on a spiral until water
  for (let r = 40; r < (maxR || 3000); r += 40) {
    for (let a = 0; a < TAU; a += 0.5) {
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (isWater(px, pz) && G.world.waterLevelAt(px, pz) === 0 && groundY(px, pz) < -(minDepth || 6)) return { x: px, y: 0, z: pz };
    }
  }
  return null;
}

/** clearSpot(x, z, radius) → nearest free spot (debug finder when present) */
export function clearSpot(x, z, radius) {
  const D = G.debug;
  if (D && D.findClearSpot) {
    const s = safe(() => D.findClearSpot(x, z, { radius: radius || 2.5, maxR: 60 }), 'clearSpot');
    if (s) return { x: s.x, y: s.y, z: s.z, yaw: 0 };
  }
  return { x, y: groundY(x, z), z, yaw: 0 };
}

/** openGround(x, z, radius, maxR) → flat free ground (no road / lot / water) | a clear spot */
export function openGround(x, z, radius, maxR) {
  const D = G.debug;
  if (D && D.findOpenGround) {
    const s = safe(() => D.findOpenGround(x, z, { radius: radius || 10, maxR: maxR || 600 }), 'openGround');
    if (s) return { x: s.x, y: s.y, z: s.z, yaw: 0 };
  }
  return clearSpot(x, z, Math.min(6, radius || 4));
}

/** shore(x, z) → dry beach point with open sea ahead (yaw) | null */
export function shore(x, z, maxR) {
  const D = G.debug;
  if (D && D.findShore) {
    const s = safe(() => D.findShore(x, z, { maxR: maxR || 3000 }), 'shore');
    if (s) return { x: s.x, y: s.y, z: s.z, yaw: s.yaw || 0, seaX: s.seaX, seaZ: s.seaZ };
  }
  return null;
}

/** offset(spot, forward, left) → new spot relative to a spot's yaw */
export function offset(s, fwd, left) {
  const yaw = Number(s.yaw) || 0;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const x = s.x + fx * (fwd || 0) + fz * (left || 0);
  const z = s.z + fz * (fwd || 0) - fx * (left || 0);
  return { x, y: groundY(x, z), z, yaw };
}

/** ring(center, n, radius, startAngle) → n spots on a circle around center (facing the centre) */
export function ring(c, n, radius, a0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (a0 || 0) + (i / n) * TAU;
    const x = c.x + Math.cos(a) * radius;
    const z = c.z + Math.sin(a) * radius;
    out.push({ x, y: groundY(x, z), z, yaw: Math.atan2(c.x - x, c.z - z) });
  }
  return out;
}

/** routeLength(a, b) → driving distance estimate (A* when cheap, else straight × 1.35) */
export function routeLength(a, b) {
  const straight = d2(a, b);
  if (straight > 4000 || !G.roads || !G.roads.findPath) return straight * 1.35;
  const p = safe(() => G.roads.findPath(a.x, a.z, b.x, b.z), 'findPath');
  return p && p.length > 0 ? p.length : straight * 1.35;
}

/**
 * roadRoute(a, b, spacing) → checkpoints [{x, y, z}] along the A* road route (every `spacing` m),
 * or the straight line when no route exists.
 */
export function roadRoute(a, b, spacing) {
  const sp = spacing || 220;
  const out = [];
  const p = G.roads && G.roads.findPath ? safe(() => G.roads.findPath(a.x, a.z, b.x, b.z), 'findPath') : null;
  if (p && p.points && p.points.length > 1) {
    let acc = 0;
    for (let i = 1; i < p.points.length; i++) {
      const q0 = p.points[i - 1];
      const q1 = p.points[i];
      acc += Math.hypot(q1.x - q0.x, q1.z - q0.z);
      if (acc >= sp && i < p.points.length - 3) {
        out.push({ x: q1.x, y: groundY(q1.x, q1.z), z: q1.z });
        acc = 0;
      }
    }
    const e = p.points[p.points.length - 1];
    out.push({ x: e.x, y: groundY(e.x, e.z), z: e.z });
    return out;
  }
  const n = Math.max(1, Math.round(d2(a, b) / sp));
  for (let i = 1; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n;
    const z = a.z + ((b.z - a.z) * i) / n;
    out.push({ x, y: groundY(x, z), z });
  }
  return out;
}

/** vehicle health 0..1 (1 when unknown) */
export function vehHealth(v) {
  if (!v) return 0;
  if (v.wrecked || v.alive === false) return 0;
  const m = v.maxHealth > 0 ? v.maxHealth : 1000;
  return Number.isFinite(v.health) ? clamp(v.health / m, 0, 1) : 1;
}

/** dead(entity) → true when an npc / vehicle / structure is down for good */
export function isDown(e) {
  if (!e) return true;
  if (e.type === 'vehicle') return !!(e.wrecked || e.alive === false || e.destroyed);
  if (e.broken) return true;
  if (e.alive === false) return true;
  if (Number.isFinite(e.health) && e.health <= 0) return true;
  return false;
}

/** the player's own vehicle class: 'car' | 'heli' | ... | null */
export function vehClass(v) {
  return v && v.def ? v.def.class : null;
}

/**
 * botMove(x, z, {y, yaw, air}) — debug / bot helper: moves the player, or the vehicle the player
 * drives, to a point (chunks loaded synchronously). Aircraft keep `air` metres above the surface.
 */
export function botMove(x, z, opts) {
  const o = opts || {};
  const p = G.player;
  if (!p) return;
  if (G.chunks && G.chunks.ensureLoadedAround) safe(() => G.chunks.ensureLoadedAround(x, z), 'ensureLoaded');
  const v = p.vehicle;
  if (v && typeof v.setTransform === 'function') {
    const cls = vehClass(v);
    let y = Number.isFinite(o.y) ? o.y : surfaceY(x, z) + 0.6;
    if (o.air > 0) y = surfaceY(x, z) + o.air;
    else if (cls === 'boat' && isWater(x, z)) y = Math.max(0, G.world.waterLevelAt(x, z)) + 0.3;
    const yaw = Number.isFinite(o.yaw) ? o.yaw : Number(v.yaw) || 0;
    v.setTransform(x, y, z, yaw);
    if (v.body && v.body.setLinvel) {
      safe(() => {
        v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }, 'botStop');
    }
    return;
  }
  if (G.debug && G.debug.teleport) G.debug.teleport(x, z, o.y);
  else p.teleport(x, NaN, z, o.yaw);
}

/** log(...args) — dev log through G.debug.log (silent in release) */
export function log(...args) {
  if (G.debug && G.debug.log) G.debug.log('mis', ...args);
}
