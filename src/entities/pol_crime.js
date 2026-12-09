// MUGEN CITY — police helper: crime detection, incidents and witnesses.
//
// Every crime becomes an *incident* {type, pos, severity, victim, instigator, t, known, by}.
// Sources: G.police.reportCrime(...) calls from other modules AND our own event listeners
// (damage, death, weapon:fire, explosion, vehicle:stolen, prop:break, vehicle:collision, fire,
// restricted zones, reckless driving) — both paths are merged (same victim / type / place within
// a short window = one incident), so a crime is never counted twice and never missed when a
// caller forgets to report.
//
// A crime of the player only raises the wanted level once the police KNOW about it:
//   * a cop (officer on foot, a unit's crew, an ambient patrol car or a police pedestrian) sees
//     the player (line of sight, sight range, facing) — or hears gunfire / an explosion nearby —
//     → known at once ('cop');
//   * the `crime` event lets lawful NPC witnesses phone it in after a delay (npc module); their
//     G.police.reportCrime(…, {witness}) marks the incident known ('witness'); interrupting the
//     call means no report;
//   * shop-window alarms report themselves after a few seconds ('alarm'); guards of restricted
//     zones ('guard'); a report without an instigator is a direct report ('direct');
//   * nobody saw it → the incident expires unnoticed.
// Crimes between NPCs (fights, muggings) bring the police too (pol_units npcResponse).

import { G, reportError } from '../core/game.js';
import { S, CRIME_HEAT, CRIME_GROUP, CRIME_RANK, d2, isNight, lineOfSight, wrapPi, isPoliceVehicle, playerSpeed, radio } from './pol_shared.js';

const MAX_INCIDENTS = 24;
const PENDING_LIFE = 22; // s an unknown incident waits for a witness call
const KNOWN_LIFE = 30;
const warned = new Set();
const crimeEvent = { type: '', pos: null, severity: 1, victim: null, instigator: null, incident: null };
const reportEvent = { type: '', pos: null, severity: 1, by: '', witness: null, incident: null };
const pool = [];
let emitting = false;
const alarms = []; // {x, y, z, t}
const throttle = { prop: -99, collide: -99, gunfire: -99, reckless: -99 };
const R = { lane: null, laneId: -1, remain: 0, red: false, wrongT: 0, walkT: 0, checkT: 0, zoneT: 0, zone: null, zoneDone: false, airDone: false, airT: 0 };
const npcSeen = new Map(); // npc offender → last incident time

// ---------------------------------------------------------------------------------------------
// incidents
// ---------------------------------------------------------------------------------------------

function newIncident() {
  const inc = pool.pop() || { type: '', group: '', x: 0, y: 0, z: 0, severity: 1, victim: null, instigator: null, t: 0, known: false, by: '', npc: false, life: 0 };
  inc.known = false;
  inc.by = '';
  inc.npc = false;
  return inc;
}

function dropIncident(i) {
  const inc = S.incidents[i];
  S.incidents.splice(i, 1);
  inc.victim = null;
  inc.instigator = null;
  pool.push(inc);
}

/** an incident of the same crime: same group + victim, or same type near the same place recently */
function findIncident(type, x, z, victim, window, radius) {
  const now = G.time.game;
  const grp = CRIME_GROUP[type] || type;
  for (let i = S.incidents.length - 1; i >= 0; i--) {
    const inc = S.incidents[i];
    if (now - inc.t > window) continue;
    if (inc.group !== grp) continue;
    if (victim && inc.victim) {
      if (inc.victim === victim) return inc;
      continue;
    }
    if (d2(inc.x, inc.z, x, z) < radius * radius) return inc;
  }
  return null;
}

function addIncident(type, x, y, z, severity, victim, instigator, npc) {
  if (S.incidents.length >= MAX_INCIDENTS) dropIncident(0);
  const inc = newIncident();
  inc.type = type;
  inc.group = CRIME_GROUP[type] || type;
  inc.x = x;
  inc.y = y;
  inc.z = z;
  inc.severity = severity;
  inc.victim = victim || null;
  inc.instigator = instigator || null;
  inc.t = G.time.game;
  inc.npc = !!npc;
  inc.life = 0;
  S.incidents.push(inc);
  return inc;
}

function emitCrime(inc, pos) {
  if (emitting) return;
  emitting = true;
  crimeEvent.type = inc.type;
  crimeEvent.pos = pos;
  crimeEvent.severity = inc.severity;
  crimeEvent.victim = inc.victim;
  crimeEvent.instigator = inc.instigator;
  crimeEvent.incident = inc;
  try {
    G.events.emit('crime', crimeEvent);
  } finally {
    emitting = false;
  }
}

function know(inc, by, witness, floor) {
  if (inc.known) return;
  inc.known = true;
  inc.by = by;
  inc.life = 0;
  if (by === 'cop') S.stats.copSeen++;
  if (by === 'witness') S.stats.witnessReports++;
  S.stats.reports++;
  T_POS.x = inc.x;
  T_POS.y = inc.y;
  T_POS.z = inc.z;
  reportEvent.type = inc.type;
  reportEvent.pos = T_POS;
  reportEvent.severity = inc.severity;
  reportEvent.by = by;
  reportEvent.witness = witness || null;
  reportEvent.incident = inc;
  if (G.police && G.police._know) G.police._know(inc.type, inc.severity, by, T_POS, floor || 0);
  G.events.emit('police:report', reportEvent);
}
const T_POS = { x: 0, y: 0, z: 0 };

// ---------------------------------------------------------------------------------------------
// cop eyes
// ---------------------------------------------------------------------------------------------

const sightOut = { eye: null, kind: '' };

function eyeSees(ex, ey, ez, yaw, range, cone, tx, ty, tz, body) {
  const dd = d2(ex, ez, tx, tz);
  if (dd > range * range) return false;
  if (cone > 0 && dd > 10 * 10) {
    const a = Math.abs(wrapPi(Math.atan2(tx - ex, tz - ez) - yaw));
    if (a > cone) return false;
  }
  return lineOfSight(ex, ey, ez, tx, ty + 1.2, tz, body || null);
}

/**
 * copSees(x, y, z, loud) → the first cop that sees (or, loud, hears) the point, else null.
 * Checks our officers (on foot and seated), ambient patrol cars and police pedestrians.
 */
export function copSees(x, y, z, loud) {
  if (S.blind) return null;
  const night = isNight();
  const vis = S.vis * S.recog;
  const P = G.player;
  const sameAsPlayer = P && P.pos && d2(P.pos.x, P.pos.z, x, z) < 4;
  const v0 = sameAsPlayer ? vis : 1;
  if (v0 <= 0 && !loud) return null;
  const footR = (night ? 42 : 60) * Math.max(0.15, v0);
  const carR = 72 * Math.max(0.15, v0);
  const hear2 = loud ? 75 * 75 : 0;
  // our officers
  for (let i = 0; i < S.officers.length; i++) {
    const o = S.officers[i];
    if (!o.alive) continue;
    const n = o.npc;
    const v = n.vehicle;
    const px = v ? v.pos.x : n.pos.x;
    const pz = v ? v.pos.z : n.pos.z;
    if (hear2 && d2(px, pz, x, z) < hear2) return mark(o, 'officer');
    const air = v && v.def && v.def.class === 'heli';
    const ok = v
      ? eyeSees(px, v.pos.y + (air ? -1 : 1.5), pz, 0, air ? 190 : carR, 0, x, y, z, v.body)
      : eyeSees(px, n.pos.y + 1.6, pz, n.yaw, footR, 1.4, x, y, z, null);
    if (ok) return mark(o, 'officer');
  }
  // ambient patrol cars (traffic) and police pedestrians (npcs)
  const tl = G.traffic && G.traffic.list;
  if (tl) {
    for (let i = 0; i < tl.length; i++) {
      const v = tl[i];
      if (!v || !v.patrol || v.alive === false || v.wrecked || v._polUnit || !v.pos) continue;
      if (hear2 && d2(v.pos.x, v.pos.z, x, z) < hear2) return mark(v, 'patrol');
      if (eyeSees(v.pos.x, v.pos.y + 1.5, v.pos.z, 0, carR, 0, x, y, z, v.body)) return mark(v, 'patrol');
    }
  }
  const nl = G.npcs && G.npcs.list;
  if (nl) {
    for (let i = 0; i < nl.length; i++) {
      const n = nl[i];
      if (!n || !n.alive || n._pol || (n.faction !== 'police' && n.faction !== 'army') || n.vehicle) continue;
      if (hear2 && d2(n.pos.x, n.pos.z, x, z) < hear2) return mark(n, 'pedestrian');
      if (eyeSees(n.pos.x, n.pos.y + 1.6, n.pos.z, n.yaw, footR, 1.5, x, y, z, null)) return mark(n, 'pedestrian');
    }
  }
  return null;
}

function mark(eye, kind) {
  sightOut.eye = eye;
  sightOut.kind = kind;
  return sightOut;
}

// ---------------------------------------------------------------------------------------------
// the entry point (G.police.reportCrime)
// ---------------------------------------------------------------------------------------------

function isPlayerSide(e) {
  const P = G.player;
  return !!P && (e === P || (P.vehicle && e === P.vehicle));
}

/**
 * registerCrime(type, pos, opts) — see G.police.reportCrime.
 * @returns {object|null} the incident (null when ignored)
 */
export function registerCrime(type, pos, opts) {
  const o = opts || {};
  let base = CRIME_HEAT[type];
  if (base === undefined) {
    if (!warned.has(type)) {
      warned.add(type);
      console.warn('[MUGEN] police.reportCrime: unknown crime type "' + type + '"');
    }
    base = 0.5;
  }
  const P = G.player;
  const p = pos && Number.isFinite(pos.x) ? pos : (P && P.pos) || null;
  if (!p) return null;
  const x = p.x;
  const y = Number.isFinite(p.y) ? p.y : 0;
  const z = p.z;
  const severity = o.severity > 0 ? o.severity : 1;
  const inst = o.instigator || null;
  const byPlayer = !inst || isPlayerSide(inst);
  S.stats.crimes++;
  // ---- a witness report (phone call) -------------------------------------------------------
  if (o.witness) {
    if (!byPlayer) {
      const inc = findIncident(type, x, z, o.victim, 30, 40) || addIncident(type, x, y, z, severity, o.victim, inst, true);
      if (G.police && G.police._npcCrime) G.police._npcCrime(inc, 'witness');
      return inc;
    }
    const inc = findIncident(type, x, z, o.victim || null, 40, 45);
    if (!inc) {
      // no such incident on record (it was never registered here, e.g. a bare `crime` event
      // emitted by a test or scene, or the state was reset since): nothing to report
      S.stats.stale = (S.stats.stale || 0) + 1;
      return null;
    }
    if (inc.known) {
      // a second caller: the police take it a little more seriously
      if (G.police && G.police._know && severity > 0) G.police._know(type, severity * 0.2, 'witness', p, 0);
      return inc;
    }
    if (ignored()) return inc;
    know(inc, 'witness', o.witness, 0);
    return inc;
  }
  // ---- an NPC's crime ------------------------------------------------------------------------
  if (!byPlayer) {
    let inc = findIncident(type, x, z, o.victim, 3, 6);
    if (inc) return inc;
    inc = addIncident(type, x, y, z, severity, o.victim, inst, true);
    emitCrime(inc, p);
    if (G.police && G.police._npcCrime) G.police._npcCrime(inc, 'event');
    return inc;
  }
  // ---- the player's crime ----------------------------------------------------------------------
  if (ignored()) {
    // missions / cheats: the police look away (no incident, so nobody phones it in either)
    S.stats.ignored++;
    return null;
  }
  // grab-and-run thefts in one shop within half a minute are one incident (looting a shelf item by
  // item must not stack up like separate crimes)
  const theft = CRIME_GROUP[type] === 'theft';
  let inc = findIncident(type, x, z, o.victim || null, theft ? 30 : type === 'gunfire' || type === 'propertyDamage' ? 2.5 : 1.6, theft ? 15 : 10);
  if (inc) {
    // the same crime again: keep the worse type / severity
    if ((CRIME_RANK[type] || 0) > (CRIME_RANK[inc.type] || 0)) inc.type = type;
    if (severity > inc.severity) {
      const extra = severity - inc.severity;
      inc.severity = severity;
      if (inc.known && G.police && G.police._know) G.police._know(inc.type, extra, inc.by, p, 0);
    }
    return inc;
  }
  inc = addIncident(type, x, y, z, severity, o.victim, inst || P, false);
  emitCrime(inc, p);
  if (!inst || o.direct) {
    know(inc, 'direct', null, o.floor || 0);
    return inc;
  }
  // a cop sees the player (or the deed) right now → known at once
  const loud = type === 'gunfire' || type === 'explosion';
  const pp = P && P.pos;
  let eye = pp ? copSees(pp.x, pp.y, pp.z, loud) : null;
  if (!eye && (loud || type === 'arson' || type === 'propertyDamage')) eye = copSees(x, y, z, loud);
  if (eye || (S.level > 0 && S.seen)) {
    if (eye && eye.kind === 'patrol' && G.police && G.police._adoptPatrol) G.police._adoptPatrol(eye.eye);
    know(inc, 'cop', eye ? eye.eye : null, o.floor || 0);
  } else if (type === 'explosion' && builtUp(x, z)) {
    // in a built-up area a blast is heard blocks away and called in at once — the police search
    // the scene (they do not know who did it or where they went); out in the open it needs a
    // witness like anything else
    know(inc, 'alarm', null, 0);
  }
  return inc;
}

/** a built-up place: a town biome, or at least three building hits on a 9 × 9 grid (±88 m) */
function builtUp(x, z) {
  const W = G.world;
  try {
    const bio = W && W.biomeAt ? W.biomeAt(x, z) : '';
    if (bio === 'urban' || bio === 'suburb' || bio === 'town' || bio === 'village') return true;
  } catch (_) {
    /* world */
  }
  const B = G.buildings;
  if (!B || !B.at) return false;
  let n = 0;
  for (let i = -4; i <= 4; i++) {
    for (let j = -4; j <= 4; j++) {
      try {
        if (B.at(x + i * 22, z + j * 22)) n++;
      } catch (_) {
        return false;
      }
      if (n >= 3) return true;
    }
  }
  return false;
}

function ignored() {
  return S.ignore || !!(G.sandbox && G.sandbox.cheats && G.sandbox.cheats.noWanted);
}

// ---------------------------------------------------------------------------------------------
// event listeners
// ---------------------------------------------------------------------------------------------

function culprit(info) {
  if (!info) return null;
  const i = info.instigator || null;
  if (i) return i;
  const s = info.source;
  if (s && s.type === 'vehicle' && s.driver) return s.driver;
  return null;
}

function onDamage(e) {
  if (!e || !e.target || !e.info) return;
  const t = e.target;
  const inst = culprit(e.info);
  if (!inst || t === inst) return;
  const P = G.player;
  if (isPlayerSide(inst)) {
    if (t === P) return;
    const cop = G.police && G.police.isCop && G.police.isCop(t);
    if (cop && t.type === 'npc') S.copHitT = G.time.game;
    if (t.type === 'npc') {
      if (t.alive === false) return; // death handles it
      const veh = e.info.type === 'collision' || (e.info.source && e.info.source.type === 'vehicle');
      registerCrime(cop ? 'copAssault' : veh ? 'hitAndRun' : 'assault', t.pos, { instigator: inst, victim: t, severity: 1 });
    } else if (t.type === 'vehicle' && t._polUnit) {
      S.copHitT = G.time.game;
      if (e.info.type === 'bullet' || e.info.type === 'explosion' || e.info.type === 'melee') registerCrime('copAssault', t.pos, { instigator: inst, victim: t, severity: 0.6 });
    }
    return;
  }
  // NPC on NPC (fights, muggings, gang violence) — throttled per offender
  if (inst.type === 'npc' && !inst._pol && inst.faction !== 'police' && inst.faction !== 'army' && (t.type === 'npc' || t === P)) {
    const last = npcSeen.get(inst) || -99;
    if (G.time.game - last < 8) return;
    npcSeen.set(inst, G.time.game);
    if (npcSeen.size > 40) npcSeen.clear();
    registerCrime('assault', t.pos, { instigator: inst, victim: t, severity: 1 });
  }
}

function onDeath(e) {
  if (!e || !e.entity) return;
  const t = e.entity;
  const inst = culprit(e.info || (t._lastHit && G.time.now - t._lastHit.time < 2 ? t._lastHit : null));
  if (!inst || !isPlayerSide(inst) || t.type !== 'npc') return;
  const cop = G.police && G.police.isCop && G.police.isCop(t);
  registerCrime(cop ? 'copKill' : 'murder', t.pos, { instigator: inst, victim: t, severity: 1 });
}

function onWeaponFire(e) {
  if (!e || !e.shooter || !isPlayerSide(e.shooter)) return;
  S.playerShotT = G.time.game;
  const w = e.weapon;
  const id = w && (w.id || w);
  if (id === 'water_gun' || id === 'fire_extinguisher' || id === 'paint_gun' || id === 'gravity_gun' || id === 'fist') return;
  if (G.time.game - throttle.gunfire < 0.8) return;
  throttle.gunfire = G.time.game;
  if (G.police && G.police.playerIsCop && S.level === 0) return; // an officer on duty may fire
  const P = G.player;
  registerCrime('gunfire', e.origin || P.pos, { instigator: P, severity: 1 });
}

function onExplosion(e) {
  if (!e || !e.instigator || !isPlayerSide(e.instigator) || !e.pos) return;
  registerCrime('explosion', e.pos, { instigator: G.player, severity: e.radius > 9 ? 1.5 : 1 });
}

function onStolen(e) {
  if (!e || !e.vehicle) return;
  const P = G.player;
  const v = e.vehicle;
  if (!P || v.driver !== P) return;
  if (v._polUnit || isPoliceVehicle(v)) {
    // stealing a police car: the crew saw it
    registerCrime('vehicleTheft', v.pos, { instigator: P, victim: v, severity: 2 });
    if (G.police && G.police.units) {
      const inc = findIncident('vehicleTheft', v.pos.x, v.pos.z, v, 2, 10);
      if (inc && !inc.known && v._polUnit) know(inc, 'cop', null, 2);
    }
    return;
  }
  const from = e.from;
  registerCrime(from && from.type === 'npc' ? 'carjack' : 'vehicleTheft', v.pos, { instigator: P, victim: v, severity: 1 });
}

function onPropBreak(e) {
  if (!e || !e.info) return;
  const inst = culprit(e.info);
  if (!inst || !isPlayerSide(inst)) return;
  const now = G.time.game;
  const kind = e.kind || '';
  const pos = e.pos || (e.prop && e.prop.pos) || G.player.pos;
  if (kind === 'atm') return; // props reports the robbery
  const glass = kind === 'glass';
  if (glass && alarms.length < 4 && pos) alarms.push({ x: pos.x, y: pos.y || 0, z: pos.z, t: now + 4.5 + Math.random() * 2 });
  if (now - throttle.prop < 1.5) return;
  throttle.prop = now;
  const sev = kind === 'vending_machine' || kind === 'phone_booth' || glass ? 0.9 : kind === 'traffic_light' || kind === 'street_light' ? 0.6 : 0.35;
  registerCrime('propertyDamage', pos, { instigator: G.player, severity: sev });
}

function onCollision(e) {
  if (!e || !e.vehicle || !e.other) return;
  const P = G.player;
  const pv = P && P.vehicle;
  if (!pv) return;
  const other = e.vehicle === pv ? e.other : e.other === pv ? e.vehicle : null;
  if (!other || !other._polUnit || (e.impulse || 0) < 2500) return;
  const now = G.time.game;
  if (now - throttle.collide < 3) return;
  throttle.collide = now;
  S.copHitT = now;
  if (S.level === 0) registerCrime('recklessDriving', pv.pos, { instigator: P, victim: other, severity: 1, direct: true, floor: 1 });
  else registerCrime('copAssault', pv.pos, { instigator: P, victim: other, severity: 0.3, direct: true });
}

/** a paint shop / respray: the police no longer recognise the car */
function onRespray(e) {
  const v = e && e.vehicle;
  if (v && G.police && G.police._respray) G.police._respray(v);
}

// ---------------------------------------------------------------------------------------------
// periodic checks: alarms, incident expiry, reckless driving, restricted zones
// ---------------------------------------------------------------------------------------------

function laneDir(lane, s) {
  if (!G.roads || !G.roads.lanePoint) return null;
  try {
    return G.roads.lanePoint(lane, s, T_LP);
  } catch (_) {
    return null;
  }
}
const T_LP = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

/** what reckless thing is the player doing right now ('' = nothing) */
function recklessNow(dt) {
  const P = G.player;
  const v = P && P.vehicle;
  if (!v || v.driver !== P || !v.def) return '';
  const cls = v.def.class;
  if (cls !== 'car' && cls !== 'truck' && cls !== 'bus' && cls !== 'bike' && cls !== 'special' && cls !== 'tank') return '';
  if (G.police && G.police.playerIsCop) return '';
  const sp = Math.abs(v.speed || 0);
  const x = v.pos.x;
  const z = v.pos.z;
  const roads = G.roads;
  if (!roads || !roads.nearestLane) return '';
  let res = '';
  // sidewalk
  let surf = '';
  try {
    surf = G.world && G.world.surfaceAt ? G.world.surfaceAt(x, z) : '';
  } catch (_) {
    surf = '';
  }
  if (surf === 'sidewalk' && sp > 5) {
    R.walkT += dt;
    if (R.walkT > 0.8) res = 'sidewalk';
  } else R.walkT = 0;
  let nl = null;
  try {
    nl = roads.nearestLane(x, z, 5);
  } catch (_) {
    nl = null;
  }
  const lane = nl && nl.lane;
  if (lane) {
    const s = nl.s;
    const lp = laneDir(lane, s);
    const fx = Math.sin(v.yaw || 0);
    const fz = Math.cos(v.yaw || 0);
    // speeding
    const lim = lane.speedLimit || 14;
    if (sp > Math.max(lim * 1.6, lim + 13)) res = res || 'speeding';
    // wrong side (left-hand traffic): the nearest lane runs against us
    if (lp && sp > 8 && lane.type !== 'alley' && lane.type !== 'dirt') {
      const dot = lp.dx * fx + lp.dz * fz;
      if (dot < -0.6) {
        R.wrongT += dt;
        if (R.wrongT > 1.5) res = res || 'wrongSide';
      } else R.wrongT = 0;
    }
    // red light: we were close to the stop line of a red lane and are now past it
    if (R.lane && R.lane !== lane && R.red && R.remain < 9 && sp > 6) res = res || 'redLight';
    if (R.lane !== lane) R.red = false;
    R.lane = lane;
    R.remain = lane.length - s;
    if (R.remain < 14 && roads.laneSignal) {
      let st = '';
      try {
        st = roads.laneSignal(lane);
      } catch (_) {
        st = '';
      }
      R.red = st === 'red';
    }
  } else {
    R.lane = null;
    R.red = false;
  }
  return res;
}

const RECKLESS_LINE = { sidewalk: '歩道を走行する車両を確認!', speeding: 'スピード違反の車両を確認、追跡する!', wrongSide: '逆走車両を確認!', redLight: '信号無視の車両を確認!' };

function zoneAt(x, z, y) {
  const L = G.landmarks;
  try {
    if (L && typeof L.inRestricted === 'function') return L.inRestricted(x, z, y);
  } catch (_) {
    return null;
  }
  // fallback before the landmarks module lands: military base / prison POIs
  const W = G.world;
  if (!W || !W.pois) return null;
  for (let i = 0; i < W.pois.length; i++) {
    const p = W.pois[i];
    if (p.type !== 'military_base' && p.type !== 'prison') continue;
    const r = p.type === 'military_base' ? 170 : 70;
    if (d2(p.x, p.z, x, z) < r * r) return fallbackZone(p);
  }
  return null;
}
const fbZones = new Map();
function fallbackZone(p) {
  let z = fbZones.get(p);
  if (!z) {
    z = { id: p.id, poi: p, type: p.type, kind: p.type === 'military_base' ? 'military' : 'prison', name: p.name, level: p.type === 'military_base' ? 4 : 2 };
    fbZones.set(p, z);
  }
  return z;
}

function checkZones(dt) {
  const P = G.player;
  if (!P || !P.pos || P.state === 'dead' || P.state === 'busted') return;
  const zone = zoneAt(P.pos.x, P.pos.z, P.pos.y);
  if (!zone) {
    R.zone = null;
    R.zoneT = 0;
    R.zoneDone = false;
    R.airDone = false;
    return;
  }
  const v = P.vehicle;
  const air = v && v.def && (v.def.class === 'heli' || v.def.class === 'plane');
  const military = zone.kind === 'military';
  if (R.zone !== zone) {
    R.zone = zone;
    R.zoneT = 0;
    R.zoneDone = false;
    R.airDone = false;
    if (G.ui && G.ui.subtitle) {
      G.ui.subtitle(military ? '「警告。ここは立入制限区域だ。直ちに退去せよ!」' : '「止まれ! ここは関係者以外立入禁止だ!」', { speaker: military ? '基地警備' : '刑務所警備', duration: 3.2 });
    }
    if (G.audio) G.audio.play('alarm', { pos: P.pos, volume: 0.5 });
  }
  R.zoneT += dt;
  const lvl = Math.max(1, Math.min(6, zone.level || (military ? 4 : 2)));
  if (air) {
    if (!R.airDone && R.zoneT > 1.5) {
      R.airDone = true;
      registerCrime('aircraftViolation', P.pos, { instigator: P, severity: 1, direct: true, floor: Math.max(lvl, military ? 4 : 3) });
      radio('trespass', P.pos.x, P.pos.z, 'aircraftViolation', true);
    }
    return;
  }
  if (!R.zoneDone && R.zoneT > (military ? 3 : 2)) {
    R.zoneDone = true;
    registerCrime('trespass', P.pos, { instigator: P, severity: military ? 2 : 1, direct: true, floor: lvl });
    radio('trespass', P.pos.x, P.pos.z, 'trespass', true);
  }
}

/** per fixed tick (police.js) */
export function crimeTick(dt) {
  const now = G.time.game;
  // incidents: forget old ones (unknown ones went unnoticed)
  for (let i = S.incidents.length - 1; i >= 0; i--) {
    const inc = S.incidents[i];
    const age = now - inc.t;
    if ((!inc.known && age > PENDING_LIFE) || (inc.known && age > KNOWN_LIFE)) {
      if (!inc.known && !inc.npc) S.stats.unnoticed++;
      dropIncident(i);
    }
  }
  // shop alarms call the police on their own
  for (let i = alarms.length - 1; i >= 0; i--) {
    const a = alarms[i];
    if (now < a.t) continue;
    alarms.splice(i, 1);
    const inc = findIncident('propertyDamage', a.x, a.z, null, 12, 30);
    if (inc && !inc.known && !ignored()) {
      know(inc, 'alarm', null, 1);
      radio('call', a.x, a.z, 'propertyDamage', false);
    }
  }
  R.checkT -= dt;
  if (R.checkT > 0) return;
  R.checkT = 0.3;
  try {
    checkZones(0.3);
  } catch (err) {
    reportError(err, 'police', 'zones');
  }
  // reckless driving counts only when a cop sees it
  let what = '';
  try {
    what = recklessNow(0.3);
  } catch (err) {
    reportError(err, 'police', 'reckless');
  }
  if (what && now - throttle.reckless > 10 && !ignored()) {
    const P = G.player;
    const eye = copSees(P.pos.x, P.pos.y, P.pos.z, false);
    if (eye) {
      throttle.reckless = now;
      if (eye.kind === 'patrol' && G.police && G.police._adoptPatrol) G.police._adoptPatrol(eye.eye);
      const sev = what === 'redLight' || what === 'speeding' ? 1 : 1.2;
      registerCrime('recklessDriving', P.pos, { instigator: P, severity: sev, direct: true, floor: 1 });
      if (G.ui && G.ui.subtitle && S.level <= 1) G.ui.subtitle(RECKLESS_LINE[what] || '危険運転を確認!', { speaker: '警察無線', duration: 3 });
    }
  }
  void playerSpeed;
}

export function crimeInit() {
  const ev = G.events;
  ev.on('damage', (e) => safe(onDamage, e));
  ev.on('death', (e) => safe(onDeath, e));
  ev.on('weapon:fire', (e) => safe(onWeaponFire, e));
  ev.on('explosion', (e) => safe(onExplosion, e));
  ev.on('vehicle:stolen', (e) => safe(onStolen, e));
  ev.on('prop:break', (e) => safe(onPropBreak, e));
  ev.on('vehicle:collision', (e) => safe(onCollision, e));
  ev.on('vehicle:respray', (e) => safe(onRespray, e));
}

function safe(fn, e) {
  try {
    fn(e);
  } catch (err) {
    reportError(err, 'police', 'crime ' + fn.name);
  }
}

/** forget everything (clear / reset) */
export function crimeReset() {
  while (S.incidents.length) dropIncident(S.incidents.length - 1);
  alarms.length = 0;
  npcSeen.clear();
  R.zone = null;
  R.zoneT = 0;
  R.zoneDone = false;
  R.airDone = false;
  R.lane = null;
  R.red = false;
}

/** recent NPC offenders the police know about (for suspects()) */
export function npcIncidents() {
  return S.incidents;
}
