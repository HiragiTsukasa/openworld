// MUGEN CITY — traffic helper: emergency services (ambulance, fire truck, tow truck, police check).
//
//   dispatch(kind, pos, {target, delay}) → job | null
//     kind 'ambulance' (alias 'medic'), 'fire' (alias 'fire_truck'), 'tow', 'police'
//   The vehicle starts at the nearest station POI (hospital / fire_station / mod_garage /
//   police_station) when it is close enough, else on a lane out of sight on the station's side,
//   drives there with its siren (other AI pulls over), the crew gets out and does its job
//   (medics revive or load the body, firefighters hose the fire through G.fire.extinguish with
//   water jets, the tow truck hooks the wreck and drags it away), then everyone drives back and
//   the vehicle despawns once out of sight.
// Automatic dispatches (when traffic ambient population is on): 'death' / 'corpse' → ambulance,
// 'fire:start' → fire truck, burnt-out wrecks left near the player → tow truck.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { exitDriver, returnDriver, seatOccupant, presetFor, despawnOccupant } from './trf_occupants.js';

const KINDS = {
  ambulance: { def: 'ambulance', poi: ['hospital'], max: 2, crew: 2 },
  fire: { def: 'fire_truck', poi: ['fire_station'], max: 2, crew: 2 },
  tow: { def: 'tow_truck', poi: ['mod_garage', 'gas_station', 'car_dealer'], max: 1, crew: 1 },
  police: { def: 'police', poi: ['police_station'], max: 2, crew: 2 },
};
const ALIAS = { medic: 'ambulance', fire_truck: 'fire', firetruck: 'fire', tow_truck: 'tow', wreck: 'tow', cop: 'police' };

const jobs = [];
const pending = [];
const wreckSeen = new WeakMap();
const _v3 = new THREE.Vector3();
const _front = { x: 0, y: 0, z: 0, dist: 0 };
const FIRE_RETARGET = 3; // s between looks at where the fire is now
const FIRE_FOLLOW = 30; // m from the truck to the nearest flames before it drives on
const FIRE_REACH = 46; // m: the roof monitor's throw (G.fire's own monitor reaches 45)
let wreckScanT = 0;
let nextJob = 1;

function canonical(kind) {
  const k = ALIAS[kind] || kind;
  return KINDS[k] ? k : null;
}

function nearestStation(kind, x, z) {
  const W = G.world;
  if (!W || !W.nearestPoi) return null;
  let best = null;
  let bd = Infinity;
  for (const t of KINDS[kind].poi) {
    let p = null;
    try {
      p = W.nearestPoi(x, z, t);
    } catch (_) {
      p = null;
    }
    if (!p) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

function visible(pos, r) {
  return G.aiDrivers && G.aiDrivers._visible ? G.aiDrivers._visible(pos, r || 4) : false;
}

/** lane spawn point for a responder: at the station when close, else out of sight towards it */
function spawnPoint(kind, pos, station, from) {
  const roads = G.roads;
  if (!roads || !roads.nearestLane) return null;
  const tryLane = (x, z) => {
    const r = roads.nearestLane(x, z, 120);
    if (!r || !r.lane || r.lane.traffic === false) return null;
    const s = Math.max(4, Math.min(r.lane.length - 4, r.s));
    const p = roads.lanePoint(r.lane, s, {});
    return { lane: r.lane, s, x: p.x, y: p.y, z: p.z, yaw: Math.atan2(p.dx, p.dz) };
  };
  if (from && Number.isFinite(from.x) && Number.isFinite(from.z)) {
    const sp = tryLane(from.x, from.z);
    if (sp) return sp;
  }
  if (station) {
    const d = Math.hypot(station.x - pos.x, station.z - pos.z);
    if (d < 750 && d > 60) {
      const sp = tryLane(station.x, station.z);
      if (sp && !(visible(sp, 5) && Math.hypot(sp.x - G.camera.position.x, sp.z - G.camera.position.z) < 120)) return sp;
    }
  }
  // out of sight, preferring the station's side
  const cand = _cand;
  cand.length = 0;
  for (let i = 0; i < 10; i++) {
    const c = roads.randomLaneNear ? roads.randomLaneNear(pos.x, pos.z, 170, 300) : null;
    if (!c || !c.lane || c.lane.traffic === false) continue;
    let score = station ? Math.hypot(c.x - station.x, c.z - station.z) : 0;
    if (visible(c, 5)) score += 5000;
    if (c.lane.type === 'expressway') score += 800;
    // no U-turns on a lane: one that leads away from the scene means a long way round
    const dd = Math.hypot(pos.x - c.x, pos.z - c.z) || 1;
    const toward = Number.isFinite(c.dx) ? (c.dx * (pos.x - c.x) + c.dz * (pos.z - c.z)) / dd : 0;
    score += (1 - toward) * 450;
    cand.push({ score, lane: c.lane, s: c.s, x: c.x, y: c.y, z: c.z, yaw: c.yaw });
  }
  if (!cand.length) return tryLane(pos.x + 150, pos.z);
  cand.sort((a, b) => a.score - b.score);
  // the drive that counts is the route, not the crow's flight: a lane whose one-way loop or
  // missing turn means a 1.3 km detour kept the ambulance 'enroute' for minutes. Route the best
  // few candidates (A*, a handful per dispatch) and take the shortest drive (the station's side
  // still breaks near-ties).
  let best = cand[0];
  let bScore = Infinity;
  const n = roads.findPath ? Math.min(4, cand.length) : 0;
  for (let i = 0; i < n; i++) {
    const c = cand[i];
    if (c.score >= 5000 && i > 0) break; // only visible ones left
    let r = null;
    try {
      r = roads.findPath(c.x, c.z, pos.x, pos.z);
    } catch (err) {
      reportError(err, 'traffic', 'dispatch route');
    }
    const len = r && Number.isFinite(r.length) ? r.length : 4000;
    const sc = len + c.score * 0.15;
    if (sc < bScore) {
      bScore = sc;
      best = c;
    }
  }
  return best;
}
const _cand = [];

/**
 * dispatch(kind, pos, opts) → job {id, kind, phase, vehicle, driver, pos, target, done} | null
 * opts {target, delay, force, onDone, from: {x, z} — start on the lane nearest this point}
 */
export function dispatch(kind, pos, opts) {
  const k = canonical(kind);
  if (!k || !pos || !Number.isFinite(pos.x) || !G.vehicles || !G.aiDrivers) return null;
  const o = opts || {};
  if (o.delay > 0) {
    pending.push({ kind: k, pos: { x: pos.x, y: pos.y || 0, z: pos.z }, opts: Object.assign({}, o, { delay: 0 }), t: o.delay });
    return null;
  }
  let active = 0;
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i];
    if (j.kind !== k || j.phase === 'leave') continue;
    active++;
    if (Math.hypot(j.pos.x - pos.x, j.pos.z - pos.z) < 30) {
      if (o.target && !j.targets.includes(o.target)) j.targets.push(o.target);
      return j;
    }
  }
  if (active >= KINDS[k].max && !o.force) return null;
  const station = nearestStation(k, pos.x, pos.z);
  const sp = spawnPoint(k, pos, station, o.from);
  if (!sp) return null;
  const pp = G.player && G.player.pos;
  const far = !pp || Math.hypot(sp.x - pp.x, sp.z - pp.z) > 70;
  let v = null;
  try {
    v = G.vehicles.spawn(KINDS[k].def, { pos: { x: sp.x, y: sp.y, z: sp.z }, yaw: sp.yaw, mode: far ? 'rail' : undefined, engineOn: true, lod: 0 });
  } catch (err) {
    reportError(err, 'traffic', 'dispatch spawn');
  }
  if (!v) return null;
  const job = {
    id: nextJob++,
    kind: k,
    phase: 'enroute',
    t: 0,
    pos: { x: pos.x, y: Number.isFinite(pos.y) ? pos.y : G.world ? G.world.groundAt(pos.x, pos.z) : 0, z: pos.z },
    station: station ? { x: station.x, z: station.z, name: station.name } : null,
    target: o.target || null,
    targets: o.target ? [o.target] : [],
    aim: null, // fire: {x, y, z} the crew hoses now (the burning cell nearest to the truck)
    aimT: 0,
    burning: true,
    stand: null, // fire: the road point the truck works from when the flames are off the tarmac
    moves: 0, // fire: times the truck followed the front
    work: 0, // seconds on the scene, all stops together
    still: 0,
    vehicle: v,
    driver: null,
    crew: [],
    jets: [],
    towed: null,
    done: false,
    onDone: typeof o.onDone === 'function' ? o.onDone : null,
  };
  v.service = job;
  if (k === 'fire') job.stand = fireStand(job.pos);
  job.driver = G.aiDrivers.attach(v, {
    mode: 'goto',
    dest: job.stand || job.pos,
    siren: true,
    persona: 'pro',
    lane: sp.lane,
    s: sp.s,
    ambient: false,
    onArrive: () => {
      if (job.phase === 'enroute') arrive(job);
    },
  });
  jobs.push(job);
  G.events.emit('traffic:dispatch', { job });
  return job;
}

function arrive(job) {
  job.phase = 'onscene';
  job.t = 0;
  job.crewDone = false;
  job.aim = null;
  job.aimT = 0;
  const v = job.vehicle;
  if (job.kind !== 'police') v.siren(false);
  if (v.setIndicator) v.setIndicator(2);
  job.driver.setMode('stop');
}

/** crew out of the vehicle (NPCs, spawned on the spot when needed) */
function crewOut(job) {
  const v = job.vehicle;
  const d = job.driver;
  const crew = job.crew;
  crew.length = 0;
  const npc = exitDriver(d);
  if (npc) crew.push(npc);
  // passengers
  for (let i = 1; i < v.seats.length && crew.length < KINDS[job.kind].crew; i++) {
    const e = v.seats[i].occupant;
    if (!e || e.type === 'player' || e.fallback) continue;
    try {
      if (e.exitVehicle) e.exitVehicle({});
      else v.exit(e, {});
    } catch (_) {
      /* ignore */
    }
    if (v.seatOf(e) < 0) crew.push(e);
  }
  // nobody seated (far away when it arrived, NPC cap…): spawn a crew next to the vehicle
  for (let k = crew.length; k < KINDS[job.kind].crew; k++) {
    const p = seatOccupant(v, k === 0 ? 0 : v.freeSeat ? v.freeSeat(true) : 1, presetFor(v), (v.seed + k * 13) >>> 0);
    if (!p || p.fallback) {
      if (p) despawnOccupant(p);
      break;
    }
    try {
      if (p.exitVehicle) p.exitVehicle({});
      else v.exit(p, {});
    } catch (_) {
      /* ignore */
    }
    if (v.seatOf(p) < 0) crew.push(p);
  }
  for (let i = 0; i < crew.length; i++) crew[i]._service = job;
}

function crewGo(npc, x, y, z, stop) {
  if (!npc || !npc.setBehavior) return;
  try {
    npc.setBehavior('goto', { target: { x, y, z }, stopDistance: stop || 1.5, speed: 2.2, run: true });
  } catch (_) {
    /* npc api */
  }
}

function crewBack(job) {
  const v = job.vehicle;
  let all = true;
  for (let i = 0; i < job.crew.length; i++) {
    const n = job.crew[i];
    if (!n || n.alive === false) continue;
    if (v.seatOf(n) >= 0) continue;
    const d = Math.hypot(n.pos.x - v.pos.x, n.pos.z - v.pos.z);
    if (d < v.halfLength + 2.5 || job.t > 18) {
      // board (driver first)
      if (!v.driver) returnDriver(job.driver, n);
      else {
        try {
          if (n.enterVehicle) n.enterVehicle(v, v.freeSeat ? v.freeSeat(true) : 1);
          if (v.seatOf(n) < 0) v.enter(n, v.freeSeat ? v.freeSeat(true) : 1, {});
        } catch (_) {
          /* ignore */
        }
      }
      if (v.seatOf(n) < 0 && G.npcs && G.npcs.despawn) G.npcs.despawn(n);
    } else {
      all = false;
      if (!n._goingBack) {
        n._goingBack = true;
        crewGo(n, v.pos.x, v.pos.y, v.pos.z, 1.2);
      }
    }
  }
  return all;
}

function stopJets(job) {
  for (let i = 0; i < job.jets.length; i++) if (job.jets[i]) job.jets[i].stop();
  job.jets.length = 0;
}

function jet(job, from, to) {
  const P = G.particles;
  if (!P || !P.emitter) return null;
  const dir = new THREE.Vector3(to.x - from.x, to.y - from.y + 1.2, to.z - from.z);
  const l = dir.length() || 1;
  dir.multiplyScalar(1 / l);
  const h = P.emitter('water_jet', { pos: new THREE.Vector3(from.x, from.y, from.z), dir, rate: 60, scale: Math.min(1.6, 0.6 + l * 0.05), cull: 160 });
  if (h) job.jets.push(h);
  return h;
}

function leave(job) {
  job.phase = 'leave';
  job.t = 0;
  stopJets(job);
  const d = job.driver;
  const v = job.vehicle;
  if (v.setIndicator) v.setIndicator(0);
  if (!d || !d.active) return;
  if (job.station) d.setMode('goto', { x: job.station.x, z: job.station.z });
  else d.setMode('cruise');
  d.speedFactor = 0.95;
}

function finish(job) {
  if (job.done) return;
  job.done = true;
  stopJets(job);
  for (let i = 0; i < job.crew.length; i++) {
    const n = job.crew[i];
    if (n && job.vehicle && job.vehicle.seatOf && job.vehicle.seatOf(n) < 0 && n.alive !== false && G.npcs && G.npcs.despawn) G.npcs.despawn(n);
  }
  job.crew.length = 0;
  if (job.towed && G.vehicles) G.vehicles.despawn(job.towed);
  job.towed = null;
  const v = job.vehicle;
  if (v && v.alive !== false && G.vehicles) {
    if (v.ai) v.ai.detach();
    G.vehicles.despawn(v);
  }
  const i = jobs.indexOf(job);
  if (i >= 0) jobs.splice(i, 1);
  if (job.onDone) {
    try {
      job.onDone(job);
    } catch (err) {
      reportError(err, 'traffic', 'job.onDone');
    }
  }
}

function jobTick(job, dt) {
  const v = job.vehicle;
  job.t += dt;
  if (!v || v.alive === false || !v.body || v.wrecked || (G.player && v.driver === G.player)) {
    // destroyed or stolen: the job is over (a stolen vehicle is the player's now)
    if (v && G.player && v.driver === G.player) {
      v.service = null;
      job.vehicle = null;
    }
    finish(job);
    return;
  }
  const pp = G.player && G.player.pos;
  const distP = pp ? Math.hypot(v.pos.x - pp.x, v.pos.z - pp.z) : 0;
  switch (job.phase) {
    case 'enroute': {
      const to = job.stand || job.pos;
      const d = Math.hypot(v.pos.x - to.x, v.pos.z - to.z);
      // following a fire: the road may not lead any closer — where it stops is where it works
      job.still = job.moves > 0 && Math.abs(v.speed) < 0.6 ? job.still + dt : 0;
      if (d < 16 + v.halfLength && Math.abs(v.speed) < 1.2 && job.t > 2) arrive(job);
      else if (job.still > 5 && job.t > 7) arrive(job);
      else if (job.t > 200 || (job.driver && job.driver.hopeless)) {
        // could not get there: give up quietly
        leave(job);
      }
      break;
    }
    case 'onscene':
      sceneTick(job, dt, distP);
      break;
    case 'regroup':
      // fire: everybody back on the truck, then on to where it burns now
      if (crewBack(job) || job.t > 20) redeploy(job);
      break;
    case 'return':
      if (crewBack(job) || job.t > 25) leave(job);
      break;
    case 'leave':
      if ((distP > 140 && !visible(v.pos, 5)) || distP > 420 || job.t > 240 || (job.driver && job.driver.arrived && !visible(v.pos, 5))) finish(job);
      break;
    default:
      break;
  }
  // a towed wreck follows the hook
  if (job.towed) tow(job);
}

/** fire crew: stand on the truck's side of the flames, a hose length back, fanned out */
function crewToFire(job) {
  const v = job.vehicle;
  const aim = job.aim || job.pos;
  let dx = v.pos.x - aim.x;
  let dz = v.pos.z - aim.z;
  const l = Math.hypot(dx, dz);
  if (l > 0.5) {
    dx /= l;
    dz /= l;
  } else {
    dx = 1;
    dz = 0;
  }
  const back = Math.min(7, Math.max(3, l - 3));
  for (let i = 0; i < job.crew.length; i++) {
    const n = job.crew[i];
    const side = (i - (job.crew.length - 1) * 0.5) * 3.2;
    crewGo(n, aim.x + dx * back - dz * side, aim.y, aim.z + dz * back + dx * side, 1.6);
  }
}

/**
 * fire: every few seconds the crew re-aims at the burning cell nearest to the truck — the
 * fire's current front, not where it was when they were called. → true when the front has left
 * the truck behind (> 30 m) and the crew packs up to follow it.
 */
function retargetFire(job) {
  const F = G.fire;
  const v = job.vehicle;
  if (!job.aim) job.aim = { x: job.pos.x, y: job.pos.y, z: job.pos.z };
  let c = null;
  try {
    c = F && typeof F.nearest === 'function' ? F.nearest(v.pos, 140, _front) : null;
  } catch (_) {
    c = null;
  }
  if (!c) {
    job.burning = !!(F && F.at && !F.nearest && F.at(job.aim, 14));
    return false;
  }
  job.burning = true;
  const moved = Math.hypot(c.x - job.aim.x, c.z - job.aim.z);
  job.aim.x = c.x;
  job.aim.y = c.y;
  job.aim.z = c.z;
  if (c.dist > FIRE_FOLLOW && job.moves < 6 && job.t > 4 && Math.hypot(c.x - job.pos.x, c.z - job.pos.z) > 20) {
    job.moves++;
    stopJets(job);
    job.pos.x = c.x;
    job.pos.y = c.y;
    job.pos.z = c.z;
    job.phase = 'regroup';
    job.t = 0;
    for (const n of job.crew) if (n) n._goingBack = false;
    return true;
  }
  if (moved > 2.5 && job.crewDone) crewToFire(job);
  return false;
}

/**
 * fire: where the truck stands to fight a fire at `pos` — the road next to it when the flames are
 * off the tarmac (the monitor throws 45 m), so the truck never ploughs through a verge or a
 * guard rail to park in the grass; null = drive right up to it (on the road, or no road near).
 */
function fireStand(pos) {
  const R = G.roads;
  if (!R || !R.nearestLane) return null;
  try {
    const r = R.nearestLane(pos.x, pos.z, 60);
    if (r && r.lane && r.lane.traffic !== false && r.dist > 3 && r.dist < FIRE_REACH - 6) return { x: r.x, y: r.y, z: r.z };
  } catch (_) {
    /* no road data */
  }
  return null;
}

/** fire: drive on to the new front (job.pos) */
function redeploy(job) {
  const v = job.vehicle;
  const d = job.driver;
  job.phase = 'enroute';
  job.t = 0;
  job.still = 0;
  job.crewDone = false;
  if (v.setIndicator) v.setIndicator(0);
  try {
    v.siren(true);
  } catch (_) {
    /* no siren */
  }
  job.stand = fireStand(job.pos);
  const to = job.stand || job.pos;
  if (d && d.active) {
    d.setMode('goto', { x: to.x, y: to.y, z: to.z });
  }
}

function aimJet(h, x, y, z, aim) {
  if (!h || !h.pos || !h.dir) return;
  h.pos.set(x, y, z);
  const dx = aim.x - x;
  const dz = aim.z - z;
  const l = Math.hypot(dx, dz) || 1;
  // a flat arc that lands on the flames, near or 45 m out
  h.dir.set(dx, (aim.y - y) + 1.2 + l * 0.3, dz).normalize();
  h.scale = Math.min(1.6, 0.6 + l * 0.05);
  if (h.velocity) {
    const extra = Math.max(0, l * 1.05 - 17);
    h.velocity.set((dx / l) * extra, extra * 0.12, (dz / l) * extra);
  }
}

function sceneTick(job, dt, distP) {
  const v = job.vehicle;
  const t = job.t;
  const seen = distP < 120;
  job.work += dt;
  if (t < 0.8) return;
  if (!job.crewDone) {
    job.crewDone = true;
    if (seen) crewOut(job);
    // crew to the incident
    if (job.kind === 'fire') {
      retargetFire(job);
      if (job.phase === 'onscene') crewToFire(job);
    } else {
      for (let i = 0; i < job.crew.length; i++) {
        const n = job.crew[i];
        const a = (i / Math.max(1, job.crew.length)) * Math.PI * 2;
        crewGo(n, job.pos.x + Math.cos(a) * 1.4, job.pos.y, job.pos.z + Math.sin(a) * 1.4, 0.9);
      }
    }
    if (job.kind === 'ambulance' && G.audio) G.audio.play('door_open', { pos: v.pos, volume: 0.6 });
    return;
  }
  if (job.kind === 'ambulance') {
    if (t > 3 && t < 10 && G.particles && ((t * 2) | 0) !== ((t * 2 - dt * 2) | 0)) G.particles.emit('heal', job.pos, { count: 6 });
    if (t > 10 && !job.treated) {
      job.treated = true;
      for (const body of job.targets) {
        if (!body || body.alive !== false) continue;
        let revived = false;
        if (typeof body.revive === 'function' && Math.random() < 0.5) {
          try {
            revived = body.revive({ by: 'medic' }) !== false;
          } catch (_) {
            revived = false;
          }
        }
        if (revived) {
          if (G.ui && G.ui.floatText) G.ui.floatText(body.pos, '蘇生', { color: '#2DE2E6' });
        } else if (G.npcs && G.npcs.despawn && body.type === 'npc') {
          G.npcs.despawn(body); // loaded into the ambulance
        }
      }
      job.phase = 'return';
      job.t = 0;
      for (const n of job.crew) if (n) n._goingBack = false;
      if (G.news && G.news.post && Math.random() < 0.3) G.news.post('救急隊が負傷者を搬送しました', 'general');
    }
    return;
  }
  if (job.kind === 'fire') {
    const F = G.fire;
    job.aimT -= dt;
    if (job.aimT <= 0 || !job.aim) {
      job.aimT = FIRE_RETARGET;
      if (retargetFire(job)) return;
    }
    const aim = job.aim;
    const burning = job.burning;
    if (seen && !job.jets.length && t > 2.5 && burning) {
      // roof monitor on the truck + the crew's hose
      _v3.set(v.pos.x, v.pos.y + 3.3, v.pos.z);
      jet(job, _v3, aim);
      for (let i = 0; i < job.crew.length && i < 1; i++) {
        const n = job.crew[i];
        if (n && n.pos) {
          _v3.set(n.pos.x, n.pos.y + 1.1, n.pos.z);
          jet(job, _v3, aim);
        }
      }
    }
    // keep the monitor and the hose nozzles on the fire as it (and the crew) moves
    if (job.jets.length) aimJet(job.jets[0], v.pos.x, v.pos.y + 3.3, v.pos.z, aim);
    for (let i = 1; i < job.jets.length; i++) {
      const n = job.crew[i - 1];
      if (n && n.pos) aimJet(job.jets[i], n.pos.x, n.pos.y + 1.1, n.pos.z, aim);
    }
    if (t > 4 && F && F.extinguish && ((t | 0) !== ((t - dt) | 0))) {
      try {
        // water only lands where the monitor reaches: a front further out is followed instead
        if ((t > 7 || !seen) && Math.hypot(aim.x - v.pos.x, aim.z - v.pos.z) <= FIRE_REACH) F.extinguish(aim, 12);
      } catch (err) {
        reportError(err, 'traffic', 'extinguish');
      }
    }
    if ((t > 9 && !burning) || job.work > 150) {
      stopJets(job);
      job.phase = 'return';
      job.t = 0;
      for (const n of job.crew) if (n) n._goingBack = false;
    }
    return;
  }
  if (job.kind === 'tow') {
    const w = job.target && job.target.type === 'vehicle' ? job.target : null;
    if (!w || w.alive === false || !w.body) {
      job.phase = 'return';
      job.t = 0;
      return;
    }
    if (t > 5 && !job.towed) {
      if (w.onFire && t < 40) return; // wait for the flames to die down
      job.towed = w;
      w.persistent = false;
      if (w.setMode) w.setMode('frozen');
      if (v.model && v.model.setJoint) {
        try {
          v.model.setJoint('boom', 0.6);
        } catch (_) {
          /* model without a boom */
        }
      }
      job.phase = 'return';
      job.t = 0;
    }
    return;
  }
  // police check: look around, then leave
  if (t > 12) {
    job.phase = 'return';
    job.t = 0;
  }
}

/** the towed wreck hangs behind the tow truck (teleported each tick, nose lifted on the hook) */
function tow(job) {
  const v = job.vehicle;
  const w = job.towed;
  if (!w || w.alive === false || !w.body) {
    job.towed = null;
    return;
  }
  const fx = Math.sin(v.yaw);
  const fz = Math.cos(v.yaw);
  const back = v.halfLength + w.halfLength + 0.4;
  const x = v.pos.x - fx * back;
  const z = v.pos.z - fz * back;
  if (w.setTransform) w.setTransform(x, v.pos.y + 0.25, z, v.yaw);
}

/** automatic dispatch hooks (registered by traffic.js) */
export function servicesInit(traffic) {
  const ev = G.events;
  ev.on('death', (e) => {
    if (!traffic.ambient || !traffic.services.auto) return;
    const ent = e && e.entity;
    if (!ent || ent.type !== 'npc' || !ent.pos || ent._service) return;
    queueNear('ambulance', ent.pos, ent, 7 + Math.random() * 7);
  });
  ev.on('stimulus', (s) => {
    if (!s || s.kind !== 'corpse' || !traffic.ambient || !traffic.services.auto || !s.pos) return;
    queueNear('ambulance', s.pos, s.source && s.source.type === 'npc' ? s.source : null, 8 + Math.random() * 6);
  });
  ev.on('fire:start', (e) => {
    if (!traffic.ambient || !traffic.services.auto) return;
    const p = e && (e.pos || (e.fire && e.fire.pos));
    if (p) queueNear('fire', p, e.fire || null, 4 + Math.random() * 5);
  });
}

function queueNear(kind, pos, target, delay) {
  const pp = G.player && G.player.pos;
  if (!pp || Math.hypot(pos.x - pp.x, pos.z - pp.z) > 260) return;
  for (let i = 0; i < pending.length; i++) {
    const q = pending[i];
    if (q.kind === kind && Math.hypot(q.pos.x - pos.x, q.pos.z - pos.z) < 30) {
      if (target && q.opts.target !== target) q.extra = target;
      return;
    }
  }
  pending.push({ kind, pos: { x: pos.x, y: pos.y || 0, z: pos.z }, opts: { target }, t: delay });
}

export function servicesTick(traffic, dt) {
  for (let i = pending.length - 1; i >= 0; i--) {
    const q = pending[i];
    q.t -= dt;
    if (q.t > 0) continue;
    pending.splice(i, 1);
    const job = dispatch(q.kind, q.pos, q.opts);
    if (job && q.extra && !job.targets.includes(q.extra)) job.targets.push(q.extra);
  }
  for (let i = jobs.length - 1; i >= 0; i--) {
    const j = jobs[i];
    try {
      jobTick(j, dt);
    } catch (err) {
      reportError(err, 'traffic', 'service ' + j.kind);
      finish(j);
    }
  }
  // tow trucks for wrecks left near the player
  wreckScanT -= dt;
  if (wreckScanT <= 0 && traffic.ambient && traffic.services.auto) {
    wreckScanT = 4;
    const list = G.vehicles ? G.vehicles.list : null;
    const pp = G.player && G.player.pos;
    const now = G.time ? G.time.game : 0;
    for (let i = 0; list && pp && i < list.length; i++) {
      const w = list[i];
      if (!w.wrecked || w.persistent || w.service || w.towedBy || (G.player && G.player.vehicle === w)) continue;
      const d = Math.hypot(w.pos.x - pp.x, w.pos.z - pp.z);
      if (d > 250) continue;
      const t0 = wreckSeen.get(w);
      if (t0 === undefined) {
        wreckSeen.set(w, now);
        continue;
      }
      if (now - t0 > traffic.services.towDelay && !w.onFire) {
        const job = dispatch('tow', w.pos, { target: w });
        if (job) w.towedBy = job;
        break;
      }
    }
  }
}

export function servicesClear() {
  pending.length = 0;
  for (let i = jobs.length - 1; i >= 0; i--) finish(jobs[i]);
}

export const serviceJobs = jobs;
