// MUGEN CITY — police helper: the response director and its units.
//
// A unit is {id, kind ('car'|'heli'|'attack'|'foot'|'adopted'|'npc'), def, v, driver, crew[], role,
// state, standing, ...}. The director keeps the field matching RESPONSE[level] within the quality
// caps: cruisers / SWAT vans / APCs / tanks through G.traffic.spawnAI (pursue, siren, out of
// sight on lanes, police stations first), helicopters (police heli with searchlight + marksman,
// armed attack helicopters) through G.vehicles.spawn + autopilot, foot pairs on sidewalks. Units
// pursue while the player is seen, sweep the search area otherwise, dismount near a stopped /
// on-foot player and mount again when the player drives off, and stand down (drive / fly away,
// despawn out of sight) when the level drops. Wrecks and abandoned cars are cleaned up unseen.
// Also: NPC-crime responses, adopted ambient patrol cars, vigilante suspects.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { S, RESPONSE, CREW, UNIT_MIN_LEVEL, MEGA, MEGA_FOOT, MEGA_CAR, caps, rnd, pick, d2, wrapPi, clamp, cameraSees, lineOfSight, playerBody, playerSpeed, megaphone, radio, removeVehicle, isNight } from './pol_shared.js';
import { spawnOfficer, removeOfficer, countOnFoot } from './pol_officer.js';
import { maybeRoadblock } from './pol_roadblock.js';

let seq = 0;
const D = { spawnT: 0, airT: 0, footT: 0, swapT: 0, npcT: -99, think: 0, heliLine: false, want: {}, heavyAt: 0, heavyTry: 0 };
// vehicles of the law carry a faction like their crews: same-faction fire does no damage
// (G.combat), so officers shooting past their own cruiser no longer wreck it
const VEHICLE_FACTION = { apc: 'army', tank: 'army', helicopter: 'army' };
function lawFaction(def) {
  return VEHICLE_FACTION[def] || 'police';
}
const counts = { veh: 0, air: 0, block: 0, foot: 0, byDef: {} };
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _o = new THREE.Vector3();
const _camF = new THREE.Vector3();
const fireOpts = {};
const suspects = [];
const suspectOut = [];

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

function newUnit(kind, def, role) {
  const u = {
    id: ++seq, kind, def, role: role || 'pursuit', v: null, driver: null, crew: [], state: 'enroute', standing: false, gone: false, recall: false,
    born: G.time.game, t: 0, thinkT: Math.random() * 0.25, fireT: rnd(2, 4), gunT: 0, burstT: 0, rocketT: rnd(4, 7), megaT: rnd(4, 9),
    sees: false, seeT: -99, recallT: 0, leaveT: 0, wreckT: 0, stopT: 0, searchT: 0, orbitT: 0, alt: 0, altT: 0, slot: 0, path: null, pathI: 0, pathT: 0, gx: 0, gz: 0, approachT: 0, stuckT: 0, dest: { x: 0, z: 0 }, cx: 0, cz: 0, closeIn: false, roadEnd: false, rollV: 0, fast: false, minLevel: UNIT_MIN_LEVEL[def] || 1,
    sx: 0, sz: 0, sweep: new THREE.Vector3(), offender: null, scene: null, level: 0,
  };
  S.units.push(u);
  return u;
}

function isAir(u) {
  return u.kind === 'heli' || u.kind === 'attack';
}

/** a lane point near the player that the camera does not see (prefers a police station start) */
function findLaneSpawn(minR, maxR, preferStation) {
  const P = G.player;
  const roads = G.roads;
  if (!P || !P.pos || !roads || !roads.randomLaneNear) return null;
  const px = P.pos.x;
  const pz = P.pos.z;
  if (preferStation && G.world && G.world.nearestPoi && roads.nearestLane) {
    try {
      const st = G.world.nearestPoi(px, pz, 'police_station');
      if (st) {
        const dd = Math.sqrt(d2(st.x, st.z, px, pz));
        if (dd > 110 && dd < 380) {
          const nl = roads.nearestLane(st.x, st.z, 70);
          if (nl && nl.lane && !cameraSees(nl.x, nl.y, nl.z, 4)) return { lane: nl.lane, s: nl.s, x: nl.x, y: nl.y, z: nl.z };
        }
      }
    } catch (_) {
      /* fall through */
    }
  }
  for (let i = 0; i < 9; i++) {
    let c = null;
    try {
      c = roads.randomLaneNear(px, pz, minR, maxR);
    } catch (_) {
      c = null;
    }
    if (!c || !c.lane) continue;
    if (c.lane.type === 'runway' || c.lane.type === 'taxiway') continue;
    if (cameraSees(c.x, c.y, c.z, 4)) continue;
    // at least 16 m from other units
    let near = false;
    for (let k = 0; k < S.units.length && !near; k++) {
      const u = S.units[k];
      if (u.v && d2(u.v.pos.x, u.v.pos.z, c.x, c.z) < 16 * 16) near = true;
    }
    if (near) continue;
    // prefer lanes that lead towards the player
    let dx = 0;
    let dz = 0;
    try {
      const lp = roads.lanePoint(c.lane, c.s, _lp);
      dx = lp.dx;
      dz = lp.dz;
    } catch (_) {
      /* no direction */
    }
    const tx = px - c.x;
    const tz = pz - c.z;
    if (i < 6 && dx * tx + dz * tz < 0) continue;
    return c;
  }
  return null;
}
const _lp = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
const _roll = { x: 0, y: 0, z: 0 };

/**
 * the first heavy responder of a 4+ star level: a lane point close by that the camera does not
 * see, heading towards the player, with the shortest drive to them — it turns up in seconds
 * instead of half a minute. Every spot returned has a road route (A* on the lane graph, the
 * likeliest candidates first): a spot picked by straight-line guess can be a dead end or the far
 * side of a block, from where the driver has no way round and stops at the first wall.
 * → {lane, s, x, y, z, len (m of road to the player)} | null
 */
const ROUTE_N = 8;
const routeCand = [];
for (let i = 0; i < ROUTE_N; i++) routeCand.push({ lane: null, s: 0, x: 0, y: 0, z: 0, dist: 0, est: 0, len: 0 });
const routeBest = { lane: null, s: 0, x: 0, y: 0, z: 0, len: 0 };

function findRouteSpawn(minR, maxR) {
  const P = G.player;
  const roads = G.roads;
  if (!P || !P.pos || !roads || !roads.randomLaneNear) return null;
  const px = P.pos.x;
  const pz = P.pos.z;
  let n = 0;
  for (let i = 0; i < 16 && n < ROUTE_N; i++) {
    let c = null;
    try {
      c = roads.randomLaneNear(px, pz, minR, maxR);
    } catch (_) {
      c = null;
    }
    if (!c || !c.lane) continue;
    if (c.lane.type === 'runway' || c.lane.type === 'taxiway') continue;
    if (cameraSees(c.x, c.y, c.z, 4)) continue;
    let near = false;
    for (let k = 0; k < S.units.length && !near; k++) {
      const u = S.units[k];
      if (u.v && d2(u.v.pos.x, u.v.pos.z, c.x, c.z) < 16 * 16) near = true;
    }
    if (near) continue;
    const tx = px - c.x;
    const tz = pz - c.z;
    const dist = Math.hypot(tx, tz);
    let dot = 1;
    try {
      const lp = roads.lanePoint(c.lane, c.s, _lp);
      dot = dist > 1 ? (lp.dx * tx + lp.dz * tz) / dist : 1;
    } catch (_) {
      dot = 0.5;
    }
    if (dot < 0.25) continue; // driving away: a U-turn or a lap round the block
    // insertion sort by the straight-line guess
    const est = dist * (1.9 - dot * 0.6);
    let j = n++;
    const slot = routeCand[j];
    for (; j > 0 && routeCand[j - 1].est > est; j--) routeCand[j] = routeCand[j - 1];
    routeCand[j] = slot;
    slot.lane = c.lane;
    slot.s = c.s;
    slot.x = c.x;
    slot.y = c.y;
    slot.z = c.z;
    slot.dist = dist;
    slot.est = est;
  }
  let best = null;
  const canPath = typeof roads.findPath === 'function';
  for (let i = 0, paths = 0; i < n && paths < 6; i++) {
    const c = routeCand[i];
    c.len = c.est;
    if (canPath) {
      paths++;
      let path = null;
      try {
        path = roads.findPath(c.x, c.z, px, pz);
      } catch (_) {
        path = null;
      }
      if (!path || !(path.length > 0)) continue;
      c.len = Math.max(c.dist, path.length);
      // the driver itself gives up on a short hop that the network turns into a long detour
      if (c.dist < 90 && c.len > Math.max(160, c.dist * 3.2) - 5) continue;
    }
    if (!best || c.len < best.len) best = c;
    if (c.len < c.dist * 1.3) break;
  }
  for (let i = 0; i < n; i++) if (routeCand[i] !== best) routeCand[i].lane = null;
  if (!best || best.len >= maxR * 2.4) {
    if (best) best.lane = null;
    return null;
  }
  routeBest.lane = best.lane;
  routeBest.s = best.s;
  routeBest.x = best.x;
  routeBest.y = best.y;
  routeBest.z = best.z;
  routeBest.len = best.len;
  best.lane = null;
  return routeBest;
}

function seatCount(v) {
  return v && v.seats ? v.seats.length : 0;
}

/** seat a crew into a unit vehicle */
function seatCrew(u, kind, n) {
  const v = u.v;
  const seats = seatCount(v);
  const count = Math.min(n, seats);
  for (let i = 0; i < count; i++) {
    if (v.seats[i] && v.seats[i].occupant) continue;
    const k = i === 1 && kind === 'pilot' ? 'marksman' : kind === 'pilot' && i > 1 ? 'marksman' : kind;
    const o = spawnOfficer(k, { vehicle: v, seat: i, unit: u });
    if (o) u.crew.push(o);
  }
}

function crewKindFor(def, level) {
  const c = CREW[def] || CREW.police;
  if (def === 'police_suv' && level >= 4) return 'swat';
  if (def === 'police' && level >= 5) return 'swat';
  return c.kind;
}

function aliveCrew(u) {
  let n = 0;
  for (let i = 0; i < u.crew.length; i++) if (u.crew[i].alive) n++;
  return n;
}

function seatedCrew(u) {
  let n = 0;
  for (let i = 0; i < u.crew.length; i++) {
    const o = u.crew[i];
    if (o.alive && o.npc.vehicle === u.v) n++;
  }
  return n;
}

function tacticFor(def, level) {
  if (def === 'tank') return 'tail';
  if (def === 'apc' || def === 'swat_van') return 'ram';
  const r = RESPONSE[level];
  return r ? r.tactic : 'tail';
}

function aggressionFor(level) {
  const r = RESPONSE[level];
  return r ? r.aggression : 0.3;
}

// ---------------------------------------------------------------------------------------------
// spawning
// ---------------------------------------------------------------------------------------------

/**
 * "already rolling": G.traffic.spawnAI's `speed` only seeds the cheap rail mode — a unit spawned
 * straight into physics would start from rest and lose two or three seconds getting under way
 */
function rollStart(u) {
  const v = u.v;
  const b = v && v.body;
  if (G.time.game - u.born > 1.5) u.rollV = 0; // only right at the spawn (never a push later on)
  if (!u.rollV || !b || typeof b.setLinvel !== 'function' || v.mode !== 'physics' || !Number.isFinite(v.yaw)) return;
  try {
    if (Math.abs(v.speed || 0) < u.rollV * 0.5) {
      _roll.x = Math.sin(v.yaw) * u.rollV;
      _roll.z = Math.cos(v.yaw) * u.rollV;
      b.setLinvel(_roll, true);
    }
  } catch (_) {
    /* body gone */
  }
  u.rollV = 0;
}

/** a road unit (car / van / apc / tank) on a lane out of sight, or at opts.pos */
function spawnCar(def, opts) {
  const o = opts || {};
  if (!G.traffic || !G.traffic.spawnAI) return null;
  const level = Math.max(1, o.level || S.level || 1);
  const heavy = def === 'tank' || def === 'apc';
  let spot = null;
  if (!o.pos) {
    // tracked vehicles have no cheap far mode: they start inside the physics ring
    const physR = physicsRadius();
    if (o.fast) spot = heavy ? findRouteSpawn(42, Math.min(84, Math.max(60, physR - 30))) : findRouteSpawn(52, 104);
    // o.fastLen: only a spot with a way round this short will do (no far fallback)
    if (spot && o.fastLen > 0 && spot.len > o.fastLen * (heavy ? 0.8 : 1)) spot = null;
    if (spot) o.fastSpot = true;
    else if (o.fastLen > 0) return null;
    else spot = heavy ? findLaneSpawn(o.minR || 70, o.maxR || Math.max(95, physR - 35), false) : findLaneSpawn(o.minR || 120, o.maxR || 230, S.units.length < 2);
    if (!spot) spot = heavy ? findLaneSpawn(60, Math.max(110, physR - 20), false) : findLaneSpawn(90, 300, false);
    if (!spot) return null;
  }
  const target = o.target || playerBody();
  const spec = {
    mode: o.mode || 'pursue',
    target,
    aggression: aggressionFor(level),
    tactic: tacticFor(def, level),
    siren: o.siren !== false,
    occupants: false,
    keep: true,
    persona: 'pro',
    speed: heavy ? (o.fastSpot ? 6 : 4) : o.fastSpot ? 15 : 11,
    rail: heavy || o.fastSpot ? false : undefined,
    seed: (Math.random() * 1e9) | 0,
  };
  if (spot) {
    spec.lane = spot.lane;
    spec.s = spot.s;
  } else {
    spec.pos = o.pos;
    spec.yaw = o.yaw || 0;
  }
  if (o.mode === 'goto' && o.dest) spec.dest = o.dest;
  let v = null;
  try {
    v = G.traffic.spawnAI(def, spec);
  } catch (err) {
    reportError(err, 'police', 'spawnAI');
  }
  if (!v) return null;
  const u = newUnit(o.kind || 'car', def, o.role);
  u.level = level;
  u.v = v;
  u.driver = v.ai || (G.aiDrivers && G.aiDrivers.of ? G.aiDrivers.of(v) : null);
  if (heavy && u.driver && u.driver.detach) {
    // tracked vehicles get the police module's own driver (see armourDrive)
    try {
      u.driver.detach();
    } catch (_) {
      /* driver */
    }
    u.driver = null;
  }
  v._polUnit = u;
  v.faction = lawFaction(def);
  u.fast = !!o.fastSpot;
  u.rollV = o.fastSpot ? spec.speed : 0;
  if (u.rollV) rollStart(u);
  if (v.locked) v.locked = false;
  const crew = CREW[def] || CREW.police;
  seatCrew(u, o.crewKind || crewKindFor(def, level), o.crew || crew.n);
  S.stats.spawned[def] = (S.stats.spawned[def] || 0) + 1;
  S.stats.spawned.car++;
  G.events.emit('police:spawn', { unit: u });
  return u;
}

/** a helicopter: on a helipad near the player (out of sight), else in the air behind the camera */
function spawnHeli(kind, opts) {
  const o = opts || {};
  const P = G.player;
  if (!P || !P.pos || !G.vehicles || !G.vehicles.spawn) return null;
  const def = kind === 'attack' ? 'helicopter' : 'police_heli';
  let x = NaN;
  let z = NaN;
  let y = NaN;
  if (o.pos) {
    x = o.pos.x;
    z = o.pos.z;
    y = Number.isFinite(o.pos.y) ? o.pos.y : NaN;
  } else {
    const cam = G.camera;
    if (cam) cam.getWorldDirection(_camF);
    else _camF.set(0, 0, 1);
    _camF.y = 0;
    if (_camF.lengthSq() < 1e-4) _camF.set(0, 0, 1);
    _camF.normalize();
    for (let i = 0; i < 8; i++) {
      const a = Math.atan2(-_camF.x, -_camF.z) + rnd(-1.1, 1.1);
      // inside the physics ring: aircraft outside it are held in place by vphys
      const r = Math.max(110, physicsRadius() * rnd(0.72, 0.92));
      const cx = P.pos.x + Math.sin(a) * r;
      const cz = P.pos.z + Math.cos(a) * r;
      const gy = G.world ? Math.max(G.world.groundAt(cx, cz), 0) : 0;
      const cy = gy + Math.max(85, safeAlt(cx, cz, 25, 0) + 12);
      if (cameraSees(cx, cy, cz, 8)) continue;
      x = cx;
      z = cz;
      y = cy;
      break;
    }
    if (!Number.isFinite(x)) return null;
  }
  if (!Number.isFinite(y)) y = (G.world ? Math.max(G.world.groundAt(x, z), 0) : 0) + 85;
  let v = null;
  try {
    // in flight from the first frame: G.vehicles.spawn(id, {airborne: true}) (vphys / vspecial:
    // rotor at speed, collective trimmed, altitude hold until the autopilot takes over)
    v = G.vehicles.spawn(def, { pos: { x, y, z }, yaw: Math.atan2(P.pos.x - x, P.pos.z - z), armed: kind === 'attack', airborne: true, seed: (Math.random() * 1e9) | 0 });
  } catch (err) {
    reportError(err, 'police', 'spawn heli');
  }
  if (!v) return null;
  const flying = !!(v.controller && typeof v.controller.spawnAirborne === 'function');
  if (flying) S.stats.airborneSpawns = (S.stats.airborneSpawns || 0) + 1;
  else {
    // older vehicle modules have no airborne spawn: spin the rotor up by hand
    try {
      if (v.setEngine) v.setEngine(true);
      if (v.controller && typeof v.controller.rpm === 'number') v.controller.rpm = 1;
    } catch (_) {
      /* controller */
    }
  }
  const u = newUnit(kind, def, o.role);
  u.level = Math.max(1, o.level || S.level || 1);
  u.minLevel = kind === 'attack' ? UNIT_MIN_LEVEL.attack : UNIT_MIN_LEVEL.police_heli;
  u.v = v;
  u.airborneSpawn = flying;
  v._polUnit = u;
  v.faction = lawFaction(def);
  if (v.locked) v.locked = false;
  seatCrew(u, 'pilot', kind === 'attack' ? 1 : u.level >= 3 ? 2 : 1);
  const ap = v.autopilot;
  try {
    // each aircraft gets its own orbit lane (radius / height) so two never share a circle
    let slot = 0;
    for (let i = 0; i < S.units.length; i++) if (S.units[i] !== u && isAir(S.units[i]) && !S.units[i].standing && S.units[i].slot === slot) slot++;
    u.slot = slot;
    u.alt = safeAlt(P.pos.x, P.pos.z, orbitR(u), orbitAlt(u));
    u.altT = 2;
    if (ap && ap.orbit) ap.orbit(playerBody(), orbitR(u), u.alt);
  } catch (err) {
    reportError(err, 'police', 'autopilot');
  }
  const c = v.controller;
  if (c && 'searchTarget' in c) c.searchTarget = P;
  S.stats.spawned[kind === 'attack' ? 'attack' : 'heli']++;
  if (kind !== 'attack' && !D.heliLine) {
    D.heliLine = true;
    radio('heli', P.pos.x, P.pos.z, null, true);
  }
  G.events.emit('police:spawn', { unit: u });
  return u;
}

/** two officers on a sidewalk near the player, out of sight */
function spawnFoot(opts) {
  const o = opts || {};
  const P = G.player;
  if (!P || !P.pos) return null;
  let pos = o.pos || null;
  if (!pos && G.roads && G.roads.randomSidewalkNear) {
    for (let i = 0; i < 8 && !pos; i++) {
      let c = null;
      try {
        c = G.roads.randomSidewalkNear(P.pos.x, P.pos.z, o.minR || 45, o.maxR || 85);
      } catch (_) {
        c = null;
      }
      if (c && !cameraSees(c.x, c.y, c.z, 1.5)) pos = c;
    }
  }
  if (!pos) return null;
  const u = newUnit('foot', 'foot', o.role);
  u.level = Math.max(1, o.level || S.level || 1);
  const kind = o.kind || (RESPONSE[u.level] ? RESPONSE[u.level].footKind : 'officer');
  const n = o.count || 2;
  for (let i = 0; i < n; i++) {
    const off = spawnOfficer(kind, { pos: { x: pos.x + i * 1.2, y: NaN, z: pos.z + i * 0.8 }, yaw: Math.atan2(P.pos.x - pos.x, P.pos.z - pos.z), unit: u });
    if (off) u.crew.push(off);
  }
  if (!u.crew.length) {
    u.gone = true;
    S.units.splice(S.units.indexOf(u), 1);
    return null;
  }
  u.state = 'foot';
  G.events.emit('police:spawn', { unit: u });
  return u;
}

/** public spawn (sandbox / missions / tests) */
export function spawnUnit(kind, opts) {
  const o = opts || {};
  switch (kind) {
    case 'heli':
    case 'police_heli':
      return spawnHeli('heli', o);
    case 'attack':
      return spawnHeli('attack', o);
    case 'foot':
      return spawnFoot(o);
    case 'car':
      return spawnCar('police', o);
    case 'police':
    case 'police_suv':
    case 'swat_van':
    case 'apc':
    case 'tank':
      return spawnCar(kind, o);
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// removal / stand-down
// ---------------------------------------------------------------------------------------------

/** remove a unit now (hard: its officers on foot too) */
export function removeUnit(u, hard) {
  if (u.gone) return;
  u.gone = true;
  for (let i = 0; i < u.crew.length; i++) {
    const o = u.crew[i];
    if (o.gone) continue;
    if (hard || (u.v && o.npc.vehicle === u.v) || !o.alive) removeOfficer(o);
    else o.unit = null;
  }
  u.crew.length = 0;
  if (u.v) {
    if (u.v._polUnit === u) u.v._polUnit = null;
    if (u.kind === 'adopted') {
      // an ambient patrol car goes back to the traffic module
      try {
        if (u.v.siren) u.v.siren(false);
        if (u.driver && u.driver.setMode) u.driver.setMode('cruise');
      } catch (_) {
        /* gone */
      }
    } else removeVehicle(u.v);
  }
  u.v = null;
  u.driver = null;
  const i = S.units.indexOf(u);
  if (i >= 0) S.units.splice(i, 1);
}

function standDown(u) {
  if (u.standing || u.gone) return;
  u.standing = true;
  u.recall = false;
  u.leaveT = 0;
  u.state = 'leave';
  const v = u.v;
  if (!v) return;
  try {
    if (v.siren) v.siren(false);
  } catch (_) {
    /* gone */
  }
  if (isAir(u)) {
    const P = G.player;
    const ap = v.autopilot;
    if (ap && ap.flyTo && P) {
      const ax = v.pos.x - P.pos.x;
      const az = v.pos.z - P.pos.z;
      const al = Math.hypot(ax, az) || 1;
      try {
        ap.flyTo({ x: v.pos.x + (ax / al) * 900, z: v.pos.z + (az / al) * 900 }, 140, 45);
      } catch (_) {
        /* autopilot */
      }
    }
    if (v.controller && 'searchTarget' in v.controller) v.controller.searchTarget = null;
    if (v.weaponSet && v.weaponSet.stopAll) v.weaponSet.stopAll();
  }
}

/** every unit stands down (level 0) */
export function standDownAll() {
  for (let i = 0; i < S.units.length; i++) {
    const u = S.units[i];
    if (u.role === 'scripted' || u.role === 'npc') continue;
    standDown(u);
  }
  D.heliLine = false;
}

/** remove everything at once */
export function unitsReset() {
  for (let i = S.units.length - 1; i >= 0; i--) removeUnit(S.units[i], true);
  for (let i = suspects.length - 1; i >= 0; i--) dropSuspect(suspects[i], true);
  D.spawnT = 0;
  D.airT = 0;
  D.footT = 0;
  D.swapT = 0;
  D.heliLine = false;
  D.heavyAt = 0;
  D.heavyTry = 0;
}

/** after a teleport: units far behind vanish, the police lose track of the player */
export function relocateUnits() {
  const P = G.player;
  if (!P || !P.pos) return;
  for (let i = S.units.length - 1; i >= 0; i--) {
    const u = S.units[i];
    const p = u.v ? u.v.pos : u.crew.length && u.crew[0].npc ? u.crew[0].npc.pos : null;
    if (!p || d2(p.x, p.z, P.pos.x, P.pos.z) > 220 * 220) removeUnit(u, true);
  }
  for (let i = S.officers.length - 1; i >= 0; i--) {
    const o = S.officers[i];
    if (o.npc && d2(o.npc.pos.x, o.npc.pos.z, P.pos.x, P.pos.z) > 220 * 220) removeOfficer(o);
  }
  for (let i = suspects.length - 1; i >= 0; i--) {
    const s = suspects[i];
    if (s.vehicle && d2(s.vehicle.pos.x, s.vehicle.pos.z, P.pos.x, P.pos.z) > 400 * 400) dropSuspect(s, true);
  }
  if (S.level > 0) {
    // they lost us: search around the new spot (a sandbox teleport is not an escape by itself)
    S.seen = false;
    S.seenT = G.time.game - 10;
    S.lastKnown.copy(P.pos);
  }
  G.events.emit('police:relocate', {});
}

// ---------------------------------------------------------------------------------------------
// adopted ambient patrols, NPC-crime responses
// ---------------------------------------------------------------------------------------------

/** an ambient patrol car (traffic) that saw the player joins the pursuit */
export function adoptPatrol(v) {
  if (!v || v._polUnit || v.alive === false || v.wrecked) return null;
  const P = G.player;
  if (P && P.vehicle === v) return null;
  const c = unitCounts();
  if (c.veh >= caps().veh + 1) return null;
  const u = newUnit('adopted', v.def ? v.def.id : 'police', 'pursuit');
  u.level = Math.max(1, S.level);
  u.v = v;
  u.driver = v.ai || null;
  v._polUnit = u;
  v.faction = lawFaction(u.def);
  try {
    if (u.driver && u.driver.setMode) u.driver.setMode('pursue', playerBody(), { aggression: aggressionFor(u.level), tactic: tacticFor(u.def, u.level) });
    if (v.siren) v.siren(true);
  } catch (err) {
    reportError(err, 'police', 'adopt');
  }
  G.events.emit('police:spawn', { unit: u });
  return u;
}

/** police respond to a crime between NPCs: officers nearby deal with it, else a patrol drives there */
export function npcResponse(inc, how) {
  const off = inc && inc.instigator;
  if (!off || off.alive === false || !off.pos) return;
  // officers already near
  let near = 0;
  for (let i = 0; i < S.officers.length; i++) {
    const o = S.officers[i];
    if (!o.active || o.npcTarget) continue;
    if (d2(o.npc.pos.x, o.npc.pos.z, off.pos.x, off.pos.z) < 70 * 70) {
      o.npcTarget = off;
      near++;
    }
  }
  if (near || S.level > 0) return;
  // a cruiser is only dispatched for serious NPC crimes (scuffles are left to officers nearby)
  const ty = inc.type;
  if (ty !== 'murder' && ty !== 'gunfire' && ty !== 'explosion' && ty !== 'robbery' && ty !== 'arson' && ty !== 'copAssault' && ty !== 'copKill') return;
  const now = G.time.game;
  if (now - D.npcT < (how === 'witness' ? 25 : 45)) return;
  const P = G.player;
  if (!P || !P.pos || d2(off.pos.x, off.pos.z, P.pos.x, P.pos.z) > 220 * 220) return;
  for (let i = 0; i < S.units.length; i++) if (S.units[i].role === 'npc' && !S.units[i].standing) return;
  if (how !== 'witness' && Math.random() < 0.5) return;
  D.npcT = now;
  const u = spawnCar('police', { mode: 'goto', target: { x: off.pos.x, z: off.pos.z }, role: 'npc', level: 1, minR: 110, maxR: 200 });
  if (!u) return;
  u.offender = off;
  u.sx = off.pos.x;
  u.sz = off.pos.z;
  S.stats.npcResponses++;
  radio('npc', off.pos.x, off.pos.z, null, false);
}

// ---------------------------------------------------------------------------------------------
// counts / sight
// ---------------------------------------------------------------------------------------------

export function unitCounts() {
  counts.veh = 0;
  counts.air = 0;
  counts.block = S.roadblocks.length;
  for (const k in counts.byDef) counts.byDef[k] = 0;
  for (let i = 0; i < S.units.length; i++) {
    const u = S.units[i];
    if (u.standing || u.gone || u.role === 'npc' || u.state === 'wreck' || u.state === 'abandoned') continue;
    if (isAir(u)) counts.air++;
    else if (u.v) counts.veh++;
    if (u.v) counts.byDef[u.def] = (counts.byDef[u.def] || 0) + 1;
    else if (u.kind === 'foot') counts.byDef.foot = (counts.byDef.foot || 0) + 1;
  }
  counts.foot = countOnFoot();
  return counts;
}

/** a unit sees the player right now */
export function unitsSee() {
  const now = G.time.game;
  for (let i = 0; i < S.units.length; i++) {
    const u = S.units[i];
    if (!u.standing && u.sees && now - u.seeT < 0.6) {
      S.spotter = u;
      return true;
    }
  }
  return false;
}

/** unit sight: seated crew sight, else (adopted patrols) an own ray */
function unitSight(u) {
  u.sees = false;
  for (let i = 0; i < u.crew.length; i++) {
    const o = u.crew[i];
    if (o.alive && o.npc.vehicle === u.v && o.sees && G.time.game - o.seeT < 0.6) {
      u.sees = true;
      break;
    }
  }
  if (!u.sees && !u.crew.length && u.v && !S.blind && S.vis > 0) {
    const P = G.player;
    const v = u.v;
    const r = 72 * S.vis * S.recog;
    if (d2(v.pos.x, v.pos.z, P.pos.x, P.pos.z) < r * r && lineOfSight(v.pos.x, v.pos.y + 1.5, v.pos.z, P.pos.x, P.pos.y + 1.2, P.pos.z, v.body)) u.sees = true;
  }
  if (u.sees) u.seeT = G.time.game;
}

// ---------------------------------------------------------------------------------------------
// gunners: crew firing from vehicles (marksman in the heli, passengers at high levels)
// ---------------------------------------------------------------------------------------------

function gunnerFire(o, v, target, weapon, skill, below) {
  const n = o.npc;
  if (!G.combat || !G.combat.fire || !target || !target.pos) return;
  const tp = target.pos;
  const ty = tp.y + (target.type === 'vehicle' ? 0.9 : 1.2);
  _d.set(tp.x - v.pos.x, 0, tp.z - v.pos.z);
  const hl = _d.length() || 1;
  _d.multiplyScalar(1 / hl);
  const side = (v.halfWidth || 1) + 0.9;
  _o.set(v.pos.x + _d.x * side, v.pos.y + (below ? -0.6 : 1.3), v.pos.z + _d.z * side);
  _v.set(tp.x - _o.x, ty - _o.y, tp.z - _o.z);
  const dist = _v.length() || 1;
  _v.multiplyScalar(1 / dist);
  const err = 0.006 + (1 - skill) * 0.03 + (dist / 60) * 0.01 + (target.velocity ? Math.min(0.03, Math.hypot(target.velocity.x, target.velocity.z) / 8 * 0.012) : 0);
  _v.x += (Math.random() + Math.random() - 1) * err;
  _v.y += (Math.random() + Math.random() - 1) * err;
  _v.z += (Math.random() + Math.random() - 1) * err;
  _v.normalize();
  try {
    G.combat.fire(n, weapon, _o, _v, fireOpts);
  } catch (err2) {
    reportError(err2, 'police', 'gunner');
  }
}

// ---------------------------------------------------------------------------------------------
// unit ticks
// ---------------------------------------------------------------------------------------------

function vehicleDead(v) {
  return !v || v.alive === false || v.wrecked || (v.controller && v.controller.rotorBroken);
}

/** officers told to get out who are still in the door (not yet counted by countOnFoot) */
const exiting = new Set();

/**
 * How many more officers may step out of their vehicles under the quality cap (CAPS.foot, with
 * two of slack so a crew is not split for one seat). Three vehicles unloading at once used to
 * put 11 officers on foot at 5 stars on the low tier (cap 6).
 */
function footRoom() {
  let n = countOnFoot();
  for (const o of exiting) {
    if (!o.alive || !o.npc.vehicle || !o.unit || o.unit.state !== 'dismount') exiting.delete(o);
    else n++;
  }
  return caps().foot + 2 - n;
}

/** crew out of the vehicle; `room` limits how many (the rest stay aboard) → number told to get out */
function exitCrew(u, keepDriver, room = Infinity) {
  const v = u.v;
  let out = 0;
  for (let i = 0; i < u.crew.length; i++) {
    const o = u.crew[i];
    if (!o.alive || o.npc.vehicle !== v) continue;
    if (keepDriver && o.seat === 0) continue;
    if (out >= room) break;
    out++;
    o.ordered = true;
    try {
      o.npc.exitVehicle({ instant: false });
    } catch (err) {
      reportError(err, 'police', 'exit');
    }
    if (room !== Infinity && o.npc.vehicle === v) exiting.add(o);
    o.mode = 'approach';
    o.coverDone = false;
    o.stopShout = false;
    o.thinkT = 0.15 + i * 0.1;
  }
  return out;
}

/**
 * A player on foot. The driver's `pursue` steers straight at a target on foot from any distance
 * and stops for the first wall or fence on that line — a unit coming up a side street would halt
 * 40–50 m short and only dismount. So the unit comes round by road (`goto` the player's position)
 * and closes in directly for the last metres only: with a clear run, or where the road ends.
 * → true while the road approach is on.
 */
function footByRoad(u, dr, dist) {
  const P = G.player;
  const v = u.v;
  if (u.closeIn) {
    // closing in: back to the road when the player has got away from there
    const moved = d2(u.cx, u.cz, P.pos.x, P.pos.z);
    if (moved > 30 * 30 || (!u.roadEnd && dist > 50)) u.closeIn = false;
    else return false;
  }
  const roadEnd = dr.mode === 'goto' && dr.arrived;
  if (roadEnd || dist < 14 || (dist < 36 && lineOfSight(v.pos.x, v.pos.y + 0.8, v.pos.z, P.pos.x, P.pos.y + 0.8, P.pos.z, v.body))) {
    u.closeIn = true;
    u.roadEnd = roadEnd && dist >= 36;
    u.cx = P.pos.x;
    u.cz = P.pos.z;
    return false;
  }
  return true;
}

function carThink(u, dt) {
  const v = u.v;
  const P = G.player;
  const dr = u.driver || v.ai || null;
  u.driver = dr;
  // the player took the car: it is no longer ours
  if (v.driver === P) {
    v._polUnit = null;
    u.v = null;
    for (let i = 0; i < u.crew.length; i++) u.crew[i].unit = null;
    u.crew.length = 0;
    u.gone = true;
    S.units.splice(S.units.indexOf(u), 1);
    return;
  }
  if (vehicleDead(v)) {
    if (u.state !== 'wreck') {
      u.state = 'wreck';
      u.wreckT = 0;
      exitCrew(u, false);
    }
    u.wreckT += dt;
    const far = d2(v.pos.x, v.pos.z, P.pos.x, P.pos.z) > 45 * 45;
    if ((u.wreckT > 30 && far && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 3)) || u.wreckT > 200) removeUnit(u, false);
    return;
  }
  const dist = Math.sqrt(d2(v.pos.x, v.pos.z, P.pos.x, P.pos.z));
  unitSight(u);
  if (u.standing) {
    u.leaveT += dt;
    const seated = seatedCrew(u);
    const alive = aliveCrew(u);
    if (!dr) armourDrive(u, dt, 0, 0, true);
    else if (dr.mode !== 'cruise' && (seated >= alive || u.leaveT > 14)) {
      try {
        dr.setMode('cruise');
      } catch (_) {
        /* driver */
      }
    }
    if ((dist > 90 && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 3)) || dist > 320 || (u.leaveT > 70 && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 3))) removeUnit(u, false);
    return;
  }
  if (u.kind !== 'adopted' && !aliveCrew(u) && u.crew.length) {
    // everybody inside is dead: the car stays where it is
    u.state = 'abandoned';
    if (dr && dr.mode !== 'stop') dr.setMode('stop');
    else if (!dr) armourDrive(u, dt, 0, 0, true);
    if (dist > 70 && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 3)) removeUnit(u, false);
    return;
  }
  // NPC-crime response
  if (u.role === 'npc') {
    npcUnitThink(u, dt, dist, dr);
    return;
  }
  const target = playerBody();
  const level = S.level;
  const pOnFoot = !P.vehicle;
  const pSpeed = playerSpeed();
  // dismount near a player on foot / stopped
  // (or a car held up in traffic within 70 m of a player on foot)
  const held = u.stuckT > 2.5 && dist < 70 && pOnFoot;
  const heavy = u.def === 'tank' || u.def === 'apc';
  if (u.def !== 'tank' && u.state !== 'dismount' && u.crew.length && (dist < 30 || held) && Math.abs(v.speed || 0) < 3 && (pOnFoot || pSpeed < 1.5) && (S.seen || dist < 15 || held)) {
    u.state = 'dismount';
    u.recall = false;
    if (dr) dr.setMode('stop');
    u.keepDriver = (level >= 3 && !pOnFoot && u.def !== 'swat_van') || heavy;
    u.outT = 1;
    exitCrew(u, u.keepDriver, footRoom());
    if (level <= 2 && !pOnFoot) megaphone('パトカー', MEGA_CAR);
    return;
  }
  if (u.state === 'dismount') {
    // crew held back by the on-foot cap follow as room frees up
    if (!u.recall && (u.outT -= dt) <= 0) {
      u.outT = 1;
      exitCrew(u, u.keepDriver, footRoom());
    }
    if (heavy) {
      armedVehicleFire(u, dt, dist, target);
      if (!dr) armourDrive(u, dt, 0, 0, true);
    }
    // the player drives off: back into the car
    const away = !pOnFoot && pSpeed > 5 && dist > 32;
    if (away && !u.recall) {
      u.recall = true;
      u.recallT = 0;
    }
    if (u.recall) {
      u.recallT += dt;
      const seated = seatedCrew(u);
      const alive = aliveCrew(u);
      if (seated >= alive || u.recallT > 12) {
        u.recall = false;
        u.state = 'pursue';
        // stragglers stay on foot as independent officers
        for (let i = u.crew.length - 1; i >= 0; i--) {
          const o = u.crew[i];
          if (o.alive && o.npc.vehicle !== v) {
            o.unit = null;
            u.crew.splice(i, 1);
          }
        }
        if (dr) dr.setMode('pursue', target, { aggression: aggressionFor(level), tactic: tacticFor(u.def, level) });
      }
    } else if (dist > 70) u.state = 'pursue';
    return;
  }
  // pursue / search
  if (heavy && !dr) {
    // armour: own tracked-vehicle driver (pivot turns, holds at firing distance)
    if (S.state === 'search' && !u.sees) {
      u.searchT -= dt;
      if (u.state !== 'search' || u.searchT <= 0 || d2(u.gx, u.gz, v.pos.x, v.pos.z) < 15 * 15) {
        const sa = S.search;
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * Math.max(20, sa.r * 0.7);
        u.gx = sa.x + Math.cos(a) * r;
        u.gz = sa.z + Math.sin(a) * r;
        u.searchT = rnd(16, 26);
        u.pathT = 0;
        u.state = 'search';
      }
      armourDrive(u, dt, u.gx, u.gz, false);
    } else {
      const hold = (pOnFoot || pSpeed < 2) && ((dist < 42 && u.sees) || dist < 16);
      if (u.state !== 'pursue') u.pathT = 0;
      armourDrive(u, dt, P.pos.x, P.pos.z, hold);
      u.state = 'pursue';
    }
  } else if (!dr) {
    return;
  } else if (S.state === 'search' && !u.sees) {
    u.searchT -= dt;
    if (dr.mode !== 'goto' || dr.arrived || u.searchT <= 0) {
      const sa = S.search;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * Math.max(20, sa.r * 0.85);
      u.searchT = rnd(14, 24);
      u.state = 'search';
      try {
        dr.setMode('goto', { x: sa.x + Math.cos(a) * r, z: sa.z + Math.sin(a) * r }, { speedFactor: 0.85 });
      } catch (err) {
        reportError(err, 'police', 'search goto');
      }
    }
  } else {
    if (u.rollV) rollStart(u);
    if (!pOnFoot) u.closeIn = false;
    if (dist > 130 && !u.sees) {
      // far away: drive towards the player on the road network (cheap far mode allowed)
      u.closeIn = false;
      u.approachT -= dt;
      if (dr.mode !== 'goto' || dr.arrived || u.approachT <= 0) {
        u.approachT = 3;
        try {
          dr.setMode('goto', { x: P.pos.x, z: P.pos.z }, { speedFactor: 1 });
        } catch (err) {
          reportError(err, 'police', 'approach');
        }
      }
    } else if (pOnFoot && footByRoad(u, dr, dist)) {
      // a player on foot: round by road (see footByRoad), a new route when the player has moved on
      u.approachT -= dt;
      if (dr.mode !== 'goto' || u.approachT <= 0 || d2(u.dest.x, u.dest.z, P.pos.x, P.pos.z) > 12 * 12) {
        u.approachT = 6;
        u.dest.x = P.pos.x;
        u.dest.z = P.pos.z;
        try {
          dr.setMode('goto', u.dest, { speedFactor: u.fast ? 1.4 : 1.1 });
        } catch (err) {
          reportError(err, 'police', 'approach');
        }
      }
    } else if (dr.mode !== 'pursue' || dr.target !== target) {
      try {
        dr.setMode('pursue', target, { aggression: aggressionFor(level), tactic: tacticFor(u.def, level), speedFactor: 1 });
      } catch (err) {
        reportError(err, 'police', 'pursue');
      }
    }
    u.state = 'pursue';
  }
  // stuck (blocked, or parked outside the physics ring): make room for a fresh unit
  if (Math.abs(v.speed || 0) < 1.2) u.stuckT += dt;
  else u.stuckT = 0;
  if (u.stuckT > 18 && dist > 55 && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 3)) {
    removeUnit(u, false);
    return;
  }
  if (v.siren && !v.sirenOn && v.def && v.def.flags && v.def.flags.siren) v.siren(true);
  // flavour + weapons
  u.megaT -= dt;
  if (u.megaT <= 0 && level <= 2 && !pOnFoot && dist < 45 && u.sees) {
    u.megaT = rnd(10, 16);
    megaphone('パトカー', MEGA_CAR);
  }
  if (u.def === 'tank' || u.def === 'apc') armedVehicleFire(u, dt, dist, target);
  else if (level >= 3 && u.sees && dist < 38) crewWindowFire(u, dt, target);
}

/** passengers shoot from the windows at high levels */
function crewWindowFire(u, dt, target) {
  u.fireT -= dt;
  if (u.fireT > 0) return;
  for (let i = 0; i < u.crew.length; i++) {
    const o = u.crew[i];
    if (!o.alive || o.npc.vehicle !== u.v || o.seat === 0) continue;
    gunnerFire(o, u.v, target, o.def.weapon === 'rifle' ? 'rifle' : 'pistol', o.def.skill * 0.8, false);
    u.fireT = o.def.weapon === 'rifle' ? rnd(0.5, 1.1) : rnd(0.8, 1.6);
    return;
  }
  u.fireT = 2;
}

/** tank cannon / APC autocannon + coax MG through the vehicle weapon set */
function armedVehicleFire(u, dt, dist, target) {
  const v = u.v;
  const ws = v.weaponSet;
  const W = v.weapons;
  if (!ws || !W || !W.length) return;
  try {
    ws.setAimTarget(u.sees || dist < 60 ? target : null);
  } catch (_) {
    return;
  }
  if (!u.sees || S.level < 5) return;
  u.fireT -= dt;
  u.gunT -= dt;
  const main = W[0];
  const coax = W[1];
  if (u.def === 'tank') {
    if (main && u.fireT <= 0 && dist > 22 && dist < 230) {
      if (!clearShot(u, G.player.pos.x, G.player.pos.z, 11)) u.fireT = 1.2;
      else if (main.fire()) u.fireT = rnd(5.5, 8.5);
    }
    if (coax && dist < 80 && !G.player.vehicle) burst(u, coax, dt);
  } else {
    if (main && dist < 150 && u.fireT <= 0 && !clearShot(u, G.player.pos.x, G.player.pos.z, 6)) u.fireT = 1;
    else if (main && dist < 150 && u.fireT <= 0) {
      if (main.fire()) {
        u.burstT += 1;
        if (u.burstT >= 4) {
          u.burstT = 0;
          u.fireT = rnd(2.2, 3.4);
        }
      }
    }
    if (coax && dist < 70) burst(u, coax, dt);
  }
}

/** squared distance from (px, pz) to the segment a→b */
function segD2(ax, az, bx, bz, px, pz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1);
  return d2(px, pz, ax + dx * t, az + dz * t);
}

/** no friendly vehicle / officer near the impact point or in the line of fire (explosives) */
function clearShot(u, tx, tz, r) {
  const sx = u.v.pos.x;
  const sz = u.v.pos.z;
  const r2 = r * r;
  for (let i = 0; i < S.units.length; i++) {
    const o = S.units[i];
    if (o === u || !o.v || o.gone || isAir(o)) continue;
    const p = o.v.pos;
    if (d2(p.x, p.z, tx, tz) < r2) return false;
    if (d2(p.x, p.z, sx, sz) > 36 && segD2(sx, sz, tx, tz, p.x, p.z) < 12) return false;
  }
  for (let i = 0; i < S.officers.length; i++) {
    const o = S.officers[i];
    if (!o.alive || !o.npc || o.npc.vehicle) continue;
    const p = o.npc.pos;
    if (d2(p.x, p.z, tx, tz) < r2) return false;
    if (d2(p.x, p.z, sx, sz) > 36 && segD2(sx, sz, tx, tz, p.x, p.z) < 4) return false;
  }
  return true;
}

/** short bursts on a held-trigger weapon */
function burst(u, w, dt) {
  u.gunT -= dt;
  if (u.gunT < -1.4) u.gunT = rnd(1.2, 2.2);
  if (u.gunT < 0) {
    try {
      w.fire();
    } catch (_) {
      /* weapon */
    }
  }
}

function npcUnitThink(u, dt, dist, dr) {
  const v = u.v;
  u.t += dt;
  const off = u.offender;
  if (u.state === 'enroute') {
    const dd = d2(v.pos.x, v.pos.z, u.sx, u.sz);
    if (dd < 26 * 26 || (dr && dr.arrived) || u.t > 80) {
      u.state = 'onscene';
      if (dr) dr.setMode('stop');
      exitCrew(u, false);
      for (let i = 0; i < u.crew.length; i++) if (off && off.alive) u.crew[i].npcTarget = off;
      u.t = 0;
    }
    return;
  }
  // on scene: done when the offender is gone / down, or after a while
  const done = !off || off.alive === false || u.t > 40 || (off.pos && d2(off.pos.x, off.pos.z, v.pos.x, v.pos.z) > 90 * 90);
  if (done) {
    for (let i = 0; i < u.crew.length; i++) u.crew[i].npcTarget = null;
    standDown(u);
  }
  void dist;
}

function heliThink(u, dt) {
  const v = u.v;
  const P = G.player;
  if (vehicleDead(v)) {
    if (u.state !== 'wreck') {
      u.state = 'wreck';
      u.wreckT = 0;
    }
    u.wreckT += dt;
    if ((u.wreckT > 35 && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 6)) || u.wreckT > 200) removeUnit(u, false);
    return;
  }
  if (v.driver === P) {
    v._polUnit = null;
    u.v = null;
    removeUnit(u, false);
    return;
  }
  const dist = Math.sqrt(d2(v.pos.x, v.pos.z, P.pos.x, P.pos.z));
  unitSight(u);
  const c = v.controller;
  if (u.standing) {
    u.leaveT += dt;
    if ((dist > 380 && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 8)) || dist > 900 || (u.leaveT > 60 && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 8))) removeUnit(u, false);
    return;
  }
  const ap = v.autopilot;
  const target = playerBody();
  u.orbitT -= dt;
  u.altT -= dt;
  const search = S.state === 'search' && !u.sees;
  if (u.altT <= 0) {
    // stay clear of the rooftops under the orbit
    u.altT = 2;
    const sa = S.search;
    let alt = search ? safeAlt(sa.x, sa.z, Math.max(45, Math.min(150, sa.r * 0.55)) + u.slot * 40, 55 + u.slot * 18) : safeAlt(P.pos.x, P.pos.z, orbitR(u), orbitAlt(u)) + u.slot * 18;
    // and the roofs under / ahead of the aircraft on its way there
    const vel = v.velocity;
    const gT = G.world ? G.world.groundAt(search ? sa.x : P.pos.x, search ? sa.z : P.pos.z) : 0;
    const roof = Math.max(roofAt(v.pos.x, v.pos.z), vel ? roofAt(v.pos.x + vel.x * 3, v.pos.z + vel.z * 3) : 0);
    if (roof > 0) alt = Math.max(alt, Math.min(230, roof - gT + 20));
    if (Math.abs(alt - u.alt) > 4) {
      u.alt = alt;
      u.orbitT = 0;
    }
  }
  if (search) {
    // circle the search area, sweep the light across it
    const sa = S.search;
    const r = Math.max(45, Math.min(150, sa.r * 0.55)) + u.slot * 40;
    if (u.orbitT <= 0 || u.state !== 'search') {
      u.orbitT = 6;
      u.state = 'search';
      _v.set(sa.x, 0, sa.z);
      try {
        if (ap) ap.orbit({ x: sa.x, z: sa.z }, r, u.alt || 55);
      } catch (_) {
        /* autopilot */
      }
    }
    u.t += dt;
    const a = u.t * 0.45;
    u.sweep.set(sa.x + Math.cos(a) * sa.r * 0.6, 0, sa.z + Math.sin(a * 1.3) * sa.r * 0.6);
    u.sweep.y = G.world ? G.world.groundAt(u.sweep.x, u.sweep.z) : 0;
    if (c && 'searchTarget' in c) c.searchTarget = u.sweep;
  } else {
    if (u.orbitT <= 0 || u.state !== 'pursue' || (ap && ap.entity !== target)) {
      u.orbitT = 8;
      u.state = 'pursue';
      try {
        if (ap) ap.orbit(target, orbitR(u), u.alt || orbitAlt(u));
      } catch (_) {
        /* autopilot */
      }
    }
    if (c && 'searchTarget' in c) c.searchTarget = P;
  }
  if (c && 'searchOn' in c) c.searchOn = isNight() ? true : null;
  // megaphone / marksman / attack weapons
  u.megaT -= dt;
  if (u.kind === 'heli' && u.megaT <= 0 && dist < 150) {
    u.megaT = rnd(13, 20);
    megaphone('警察ヘリ', P.vehicle ? MEGA : MEGA_FOOT);
  }
  if (!u.sees) return;
  if (u.kind === 'heli' && S.level >= 3 && dist < 130) {
    u.fireT -= dt;
    if (u.fireT <= 0) {
      u.fireT = rnd(2.2, 3.4);
      for (let i = 0; i < u.crew.length; i++) {
        const o = u.crew[i];
        if (o.alive && o.kind === 'marksman' && o.npc.vehicle === v) {
          gunnerFire(o, v, target, 'rifle', o.def.skill, true);
          break;
        }
      }
    }
  }
  if (u.kind === 'attack' && S.level >= 5) {
    const ws = v.weaponSet;
    const W = v.weapons;
    if (ws && W && W.length) {
      try {
        ws.setAimTarget(target);
      } catch (_) {
        return;
      }
      const gun = W[1] || W[0];
      if (gun && dist < 160) burst(u, gun, dt);
      u.rocketT -= dt;
      if (W[0] && W[1] && u.rocketT <= 0 && dist > 35 && dist < 220) {
        if (!clearShot(u, P.pos.x, P.pos.z, 11)) u.rocketT = 1.5;
        else if (W[0].fire()) u.rocketT = rnd(7, 11);
      }
    }
  }
}

function footThink(u, dt) {
  let alive = 0;
  for (let i = u.crew.length - 1; i >= 0; i--) {
    const o = u.crew[i];
    if (o.gone) {
      u.crew.splice(i, 1);
      continue;
    }
    if (o.alive) alive++;
  }
  if (!u.crew.length) {
    u.gone = true;
    S.units.splice(S.units.indexOf(u), 1);
    return;
  }
  if (!alive && !u.standing) u.standing = true;
  void dt;
}

// ---------------------------------------------------------------------------------------------
// the director
// ---------------------------------------------------------------------------------------------

/** absolute roof height at a point (0 = no building) */
function roofAt(x, z) {
  const B = G.buildings;
  if (!B || !B.at) return 0;
  try {
    const b = B.at(x, z);
    return b && b.roofY > 0 ? b.roofY : 0;
  } catch (_) {
    return 0;
  }
}

/** pursuit orbit radius / base height of an aircraft */
function orbitR(u) {
  return (u.kind === 'attack' ? 70 : 48) + u.slot * 40;
}
function orbitAlt(u) {
  return (u.kind === 'attack' ? 42 : 36) + u.slot * 18;
}

/** the chunk physics ring (vehicles outside it are held) */
function physicsRadius() {
  const r = G.chunks && G.chunks.radii && G.chunks.radii.physics;
  return r > 0 ? r : 160;
}

/** tracked-vehicle driver: follows a road path to (tx, tz), pivots on the spot for sharp turns */
const _ad = { throttle: 0, brake: 0, steer: 0 };
function armourDrive(u, dt, tx, tz, stop) {
  const v = u.v;
  if (!v || !v.setControls) return;
  const sp = v.speed || 0;
  if (stop) {
    _ad.throttle = 0;
    _ad.steer = 0;
    _ad.brake = sp > 0.6 ? 1 : 0; // (held brake when slow = reverse)
    v.setControls(_ad);
    return;
  }
  u.pathT -= dt;
  if (u.pathT <= 0) {
    u.pathT = 3;
    let res = null;
    try {
      res = G.roads && G.roads.findPath ? G.roads.findPath(v.pos.x, v.pos.z, tx, tz) : null;
    } catch (_) {
      res = null;
    }
    u.path = res && res.points && res.points.length > 1 ? res.points : null;
    u.pathI = 1;
  }
  let gx = tx;
  let gz = tz;
  const pts = u.path;
  if (pts) {
    while (u.pathI < pts.length - 1 && d2(pts[u.pathI].x, pts[u.pathI].z, v.pos.x, v.pos.z) < 100) u.pathI++;
    const q = pts[Math.min(u.pathI, pts.length - 1)];
    if (!(u.pathI >= pts.length - 1 && d2(q.x, q.z, v.pos.x, v.pos.z) < 100)) {
      gx = q.x;
      gz = q.z;
    }
  }
  const d = wrapPi(Math.atan2(gx - v.pos.x, gz - v.pos.z) - (v.yaw || 0));
  const ad = Math.abs(d);
  if (ad > 0.8) {
    // neutral turn
    _ad.throttle = 0;
    _ad.brake = sp > 2 ? 1 : 0;
    _ad.steer = d > 0 ? -1 : 1;
  } else {
    _ad.throttle = clamp(1.1 - ad * 1.2, 0.3, 1);
    _ad.brake = 0;
    _ad.steer = clamp(-d * 2.2, -1, 1);
  }
  v.setControls(_ad);
}

/** orbit altitude (m above the ground at x, z) that clears the roofs within r + 12 m */
function safeAlt(x, z, r, base) {
  const B = G.buildings;
  if (!B || !B.at) return base;
  const gy = G.world ? G.world.groundAt(x, z) : 0;
  let top = 0;
  for (let k = 0; k < 3; k++) {
    const rr = k === 0 ? 0 : k === 1 ? r * 0.55 : r + 12;
    const n = k === 0 ? 1 : 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + k * 0.3;
      let b = null;
      try {
        b = B.at(x + Math.cos(a) * rr, z + Math.sin(a) * rr);
      } catch (_) {
        b = null;
      }
      if (b && b.roofY - gy > top) top = b.roofY - gy;
    }
  }
  return Math.max(base, Math.min(230, top + 24));
}

/** the pursuit unit to swap out for a heavier one: over its wanted count, unseen and far first */
function surplus(air, want) {
  const P = G.player;
  let best = null;
  let bestScore = -1e9;
  for (let i = 0; i < S.units.length; i++) {
    const u = S.units[i];
    if (u.standing || u.gone || u.role !== 'pursuit' || !u.v || u.state === 'wreck') continue;
    if (isAir(u) !== air) continue;
    if (air) {
      if (u.kind !== 'heli') continue;
    } else if ((counts.byDef[u.def] || 0) <= (want[u.def] || 0)) continue;
    const dist = Math.sqrt(d2(u.v.pos.x, u.v.pos.z, P.pos.x, P.pos.z));
    const score = dist + (u.sees ? -200 : 0) + ((UNIT_MIN_LEVEL[u.def] || 1) <= 2 ? 100 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = u;
    }
  }
  return best;
}

function direct(dt) {
  const level = S.level;
  const P = G.player;
  if (!P || !P.pos || P.state === 'dead' || P.state === 'busted') return;
  const R = RESPONSE[level];
  const cap = caps();
  // units above the level stand down; extras beyond the wanted count too
  for (let i = 0; i < S.units.length; i++) {
    const u = S.units[i];
    if (u.standing || u.role !== 'pursuit') continue;
    if (level < u.minLevel) standDown(u);
  }
  if (level < D.heavyAt) D.heavyAt = level < 4 ? 0 : level;
  if (level <= 0 || !R) return;
  const c = unitCounts();
  const pk = S.stats.peak;
  if (c.veh > pk.veh) pk.veh = c.veh;
  if (c.air > pk.air) pk.air = c.air;
  if (c.foot > pk.foot) pk.foot = c.foot;
  if (c.block > pk.block) pk.block = c.block;
  D.spawnT -= dt;
  D.airT -= dt;
  D.footT -= dt;
  // road units: the first `wantVeh` entries of the response list are the target mix; when the cap
  // is full and a heavier def is missing, one surplus lower-tier unit is swapped out
  const wantVeh = Math.min(R.cars.length, cap.veh);
  const want = D.want;
  for (const k in want) want[k] = 0;
  for (let i = 0; i < wantVeh; i++) want[R.cars[i]] = (want[R.cars[i]] || 0) + 1;
  let def = null;
  for (let i = 0; i < wantVeh && !def; i++) {
    const d = R.cars[i];
    if ((c.byDef[d] || 0) < want[d]) def = d;
  }
  D.swapT -= dt;
  // 4+ stars: the level's lead unit (SWAT van / APC / tank) was already rolling nearby — the
  // first one spawns close, unseen, on the route to the player, without waiting for a gap
  const lead = R.cars[0];
  if (level >= 4 && D.heavyAt < level && wantVeh > 0 && (UNIT_MIN_LEVEL[lead] || 1) >= 4) {
    if ((c.byDef[lead] || 0) > 0) D.heavyAt = level;
    else {
      if (c.veh >= wantVeh) {
        const out = surplus(false, want);
        if (out) standDown(out);
      }
      // the first tries insist on a short way round (a van covers ~100 m of streets in 10 s), then
      // a longer one, then any route spot / the normal spawn
      const u = spawnCar(lead, { level, fast: true, fastLen: D.heavyTry < 4 ? 95 : D.heavyTry < 6 ? 135 : 0 });
      D.heavyTry = u ? 0 : D.heavyTry + 1;
      if (u || D.heavyTry >= 7) {
        D.heavyAt = level;
        D.heavyTry = 0;
      } else {
        // no spot this time: look again shortly, and keep the lead unit out of the normal (far) spawn
        D.think = Math.min(D.think, 0.15);
        if (def === lead) def = null;
      }
      if (u) {
        if (u.fast) S.stats.fastHeavy = (S.stats.fastHeavy || 0) + 1;
        D.spawnT = R.gap;
        if (lead === 'tank') radio('tank', P.pos.x, P.pos.z, null, false);
        def = null;
      }
    }
  }
  if (def && c.veh >= wantVeh && D.swapT <= 0) {
    const out = surplus(false, want);
    if (out) {
      standDown(out);
      D.swapT = 2.5;
      D.spawnT = Math.min(D.spawnT, 0.6);
    } else D.swapT = 1;
  } else if (def && c.veh < wantVeh && D.spawnT <= 0) {
    const u = spawnCar(def, { level });
    D.spawnT = u ? R.gap : 0.8;
    if (u && def === 'tank') radio('tank', P.pos.x, P.pos.z, null, false);
  }
  // aircraft (attack helicopters first)
  const wantAir = Math.min(R.air.length, cap.air);
  let have = 0;
  let haveAttack = 0;
  for (let i = 0; i < S.units.length; i++) {
    const u = S.units[i];
    if (u.standing || u.gone || !isAir(u) || u.state === 'wreck') continue;
    if (u.kind === 'attack') haveAttack++;
    else have++;
  }
  let wantAttack = 0;
  for (let i = 0; i < wantAir; i++) if (R.air[i] === 'attack') wantAttack++;
  const kind = haveAttack < wantAttack ? 'attack' : have < wantAir - wantAttack ? 'heli' : null;
  if (kind === 'attack' && c.air >= wantAir && have > wantAir - wantAttack && D.swapT <= 0) {
    const out = surplus(true, null);
    if (out) {
      standDown(out);
      D.swapT = 2.5;
      D.airT = Math.min(D.airT, 1);
    }
  } else if (kind && c.air < wantAir && D.airT <= 0) {
    const u = spawnHeli(kind, { level });
    D.airT = u ? 9 : 2;
  } else if (D.airT <= 0) D.airT = 3;
  // a pair on foot for a player on foot (low levels, nobody close yet)
  if (level <= 2 && !P.vehicle && D.footT <= 0 && c.foot < Math.min(R.foot, cap.foot)) {
    D.footT = 14;
    let close = false;
    for (let i = 0; i < S.units.length && !close; i++) {
      const u = S.units[i];
      const p = u.v ? u.v.pos : null;
      if (p && !u.standing && d2(p.x, p.z, P.pos.x, P.pos.z) < 90 * 90) close = true;
    }
    if (!close) spawnFoot({ level });
  }
  // roadblocks ahead of a fleeing car
  if (R.roadblock) {
    try {
      maybeRoadblock(dt, R, cap);
    } catch (err) {
      reportError(err, 'police', 'roadblock');
    }
  }
}

/** per fixed tick */
export function unitsTick(dt) {
  D.think -= dt;
  if (D.think <= 0) {
    D.think = 0.5;
    try {
      direct(0.5);
    } catch (err) {
      reportError(err, 'police', 'director');
    }
    suspectsTick(0.5);
  }
  const P = G.player;
  if (!P || !P.pos) return;
  for (let i = S.units.length - 1; i >= 0; i--) {
    const u = S.units[i];
    if (!u || u.gone) continue;
    u.thinkT -= dt;
    if (u.thinkT > 0) continue;
    u.thinkT = 0.25;
    try {
      if (u.kind === 'foot') footThink(u, 0.25);
      else if (!u.v) removeUnit(u, false);
      else if (isAir(u)) heliThink(u, 0.25);
      else carThink(u, 0.25);
    } catch (err) {
      reportError(err, 'police', 'unit ' + u.kind);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// vigilante suspects (player-as-cop)
// ---------------------------------------------------------------------------------------------

const SUSPECT_DEFS = ['sports', 'sedan', 'muscle', 'compact', 'suv'];
const downEvent = { suspect: null, how: '' };

export function spawnSuspect(opts) {
  const P = G.player;
  if (!P || !P.pos || !G.traffic || !G.traffic.spawnAI) return null;
  const spot = findLaneSpawn(opts.minR || 60, opts.maxR || 140, false);
  if (!spot) return null;
  const def = opts.def || pick(SUSPECT_DEFS);
  let v = null;
  try {
    v = G.traffic.spawnAI(def, { lane: spot.lane, s: spot.s, mode: 'flee', target: P, aggression: 0.8, occupants: false, keep: true, persona: 'reckless', speed: 12 });
  } catch (err) {
    reportError(err, 'police', 'suspect');
  }
  if (!v) return null;
  let npc = null;
  try {
    npc = G.npcs && G.npcs.spawn ? G.npcs.spawn({ inVehicle: v, seat: 0, preset: opts.preset || 'gang_a', faction: 'gang_a', weapon: 'pistol', persistent: true, name: '被疑者' }) : null;
  } catch (err) {
    reportError(err, 'police', 'suspect driver');
  }
  const s = { entity: v, vehicle: v, driver: npc, crime: opts.crime || 'vehicleTheft', pos: v.pos, t: G.time.game, down: '', downT: 0, stillT: 0, blip: 'pol_suspect_' + ++seq };
  suspects.push(s);
  try {
    if (G.ui && G.ui.minimap && G.ui.minimap.addBlip) G.ui.minimap.addBlip({ id: s.blip, entity: v, icon: 'target', color: '#FF3D71', label: '被疑車両', edge: true, blink: true });
  } catch (_) {
    /* ui */
  }
  return s;
}

function dropSuspect(s, hard) {
  const i = suspects.indexOf(s);
  if (i >= 0) suspects.splice(i, 1);
  try {
    if (G.ui && G.ui.minimap && G.ui.minimap.removeBlip) G.ui.minimap.removeBlip(s.blip);
  } catch (_) {
    /* ui */
  }
  if (hard) {
    if (s.driver && G.npcs && G.npcs.despawn && G.npcs.list.indexOf(s.driver) >= 0) G.npcs.despawn(s.driver);
    if (s.vehicle) removeVehicle(s.vehicle);
  }
}

function suspectDown(s, how) {
  if (s.down) return;
  s.down = how;
  s.downT = 0;
  downEvent.suspect = s;
  downEvent.how = how;
  G.events.emit('police:suspectDown', downEvent);
  try {
    if (G.ui && G.ui.minimap && G.ui.minimap.removeBlip) G.ui.minimap.removeBlip(s.blip);
  } catch (_) {
    /* ui */
  }
  if (how === 'arrested' && G.ui && G.ui.notify) G.ui.notify('被疑者を確保した', { type: 'good', icon: 'star' });
}

function suspectsTick(dt) {
  const P = G.player;
  if (!P || !P.pos) return;
  for (let i = suspects.length - 1; i >= 0; i--) {
    const s = suspects[i];
    const v = s.vehicle;
    if (s.down) {
      s.downT += dt;
      if (s.downT > 25 || !v) dropSuspect(s, s.downT > 25 && v && !cameraSees(v.pos.x, v.pos.y, v.pos.z, 3));
      continue;
    }
    if (!v || v.alive === false || v.wrecked) {
      suspectDown(s, 'wrecked');
      continue;
    }
    if (s.driver && !s.driver.alive) {
      suspectDown(s, 'killed');
      continue;
    }
    const dist = Math.sqrt(d2(v.pos.x, v.pos.z, P.pos.x, P.pos.z));
    if (Math.abs(v.speed || 0) < 0.8) s.stillT += dt;
    else s.stillT = 0;
    if (s.stillT > 3 && dist < 9) {
      // boxed in: the suspect gives up
      if (s.driver && s.driver.vehicle) {
        try {
          s.driver.exitVehicle({ instant: false });
          s.driver.setBehavior('cower', { duration: 30 });
        } catch (_) {
          /* npc */
        }
      }
      if (v.ai && v.ai.setMode) v.ai.setMode('stop');
      suspectDown(s, 'arrested');
      continue;
    }
    if (dist > 650) dropSuspect(s, !cameraSees(v.pos.x, v.pos.y, v.pos.z, 3));
  }
}

/** suspects the police want: vigilante suspects + recent NPC offenders */
export function suspectsList() {
  suspectOut.length = 0;
  for (let i = 0; i < suspects.length; i++) if (!suspects[i].down) suspectOut.push(suspects[i]);
  const now = G.time.game;
  for (let i = 0; i < S.incidents.length; i++) {
    const inc = S.incidents[i];
    const e = inc.instigator;
    if (!inc.npc || !e || e.alive === false || now - inc.t > 60) continue;
    let dup = false;
    for (let k = 0; k < suspectOut.length; k++) if (suspectOut[k].entity === e) dup = true;
    if (dup) continue;
    suspectOut.push({ entity: e, vehicle: e.vehicle || null, driver: e, crime: inc.type, pos: e.pos, t: inc.t, down: '' });
  }
  return suspectOut;
}
