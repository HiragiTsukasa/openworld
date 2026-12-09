// MUGEN CITY — ambient traffic, parked cars, emergency services (G.traffic, ARCHITECTURE §15).
// Module `traffic` (with aidriver.js and the trf_*.js helpers). See docs/api/traffic.md.
//
//   G.traffic.setDensity(0..1), setAmbient(on), list, parked, services, stats()
//   G.traffic.spawnAI(defId, {lane, s, pos, yaw, mode, preset|persona, target, keep, …}) → Vehicle
//   G.traffic.spawn(id, {pos, yaw, mode, …}) → Vehicle (legacy alias of spawnAI)
//   G.traffic.clearNear(pos, r), clear(), remove(v), dispatch(kind, pos, opts) → job
//   G.traffic.spawnStarter(), starter, stageAccident(pos?)
//
// Population: vehicles appear on lanes around the player out of sight and beyond ~75 m, drive in
// rail mode when far (cheap kinematic, same longitudinal model), are promoted to physics near
// the player by the AI driver budget, swap model LOD by distance and despawn when far / unseen.
// Parked cars fill G.roads.parkingSpots per chunk (deterministic per chunk), some locked with
// alarms, rare exotic ones; a spot whose car was taken stays empty for the session. The last 3
// vehicles the player drove are kept (persistent).

import { G, registerSystem, reportError } from '../core/game.js';
import { pickVehicleId, VEHICLE_DEFS } from './vehicles/defs.js';
import { pickPersona } from './trf_persona.js';
import { laneOf, polyPoint } from './trf_path.js';
import { dispatch as svcDispatch, servicesInit, servicesTick, servicesClear, serviceJobs } from './trf_services.js';
import { occupantStats, clearOrphans } from './trf_occupants.js';
import { startArgue } from './trf_react.js';
import { transit } from './trf_transit.js';
import { Bus } from './trf_bus.js';
import { Taxi } from './trf_taxi.js';
import { spawnRacer, convoy } from './trf_race.js';

const list = [];
const parked = [];
const playerUsed = [];
const parkChunks = new Map();
const takenSpots = new Set();
const _pt = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
const _ahead = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
const ROAD_CLASSES = ['car', 'truck', 'bus', 'bike', 'bicycle'];
const EXOTIC = ['supercar', 'sports', 'limo', 'muscle'];
const CHUNK = 256;
const HALF = 8192;

let popT = 0;
let parkT = 0;
let lodT = 0;
let accidentT = 240 + Math.random() * 240;
let lastPx = NaN;
let lastPz = NaN;

function hash3(a, b, c) {
  let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function visible(pos, r) {
  return G.aiDrivers ? G.aiDrivers._visible(pos, r || 4) : false;
}

const _losDir = { x: 0, y: 0, z: 0 };
const _vl = {};
const _vp = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
const _vc = { lane: null, s: 0, x: 0, y: 0, z: 0 };
let _losOpts = null;
/** a clear line from the camera to ~1.2 m above a ground point (buildings and terrain block it) */
function seenFromCam(p) {
  const cam = G.camera;
  const P = G.physics;
  if (!cam || !P || !P.raycast || !P.GROUPS) return true;
  const o = cam.position;
  const dx = p.x - o.x;
  const dy = (p.y || 0) + 1.2 - o.y;
  const dz = p.z - o.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(d > 4)) return true;
  if (!_losOpts) _losOpts = { groups: P.GROUPS.STATIC | P.GROUPS.TERRAIN };
  _losDir.x = dx / d;
  _losDir.y = dy / d;
  _losDir.z = dz / d;
  return !P.raycast(o, _losDir, d - 3, _losOpts);
}

function playerPos() {
  return G.player && G.player.pos ? G.player.pos : null;
}

function camDist(v) {
  const c = G.camera;
  if (!c) return 0;
  const dx = v.pos.x - c.position.x;
  const dz = v.pos.z - c.position.z;
  return Math.sqrt(dx * dx + dz * dz);
}

function nearVehicle(x, z, r) {
  const L = G.vehicles ? G.vehicles.list : null;
  for (let i = 0; L && i < L.length; i++) {
    const v = L[i];
    const dx = v.pos.x - x;
    const dz = v.pos.z - z;
    if (dx * dx + dz * dz < r * r) return v;
  }
  return null;
}

function hourNow() {
  return G.time ? G.time.hour : 12;
}

/** time-of-day traffic factor: rush hours busy, small hours empty */
function timeFactor(h) {
  if (h < 4.5) return 0.35;
  if (h < 6) return 0.5;
  if (h < 7) return 0.8;
  if (h < 9.5) return 1.15;
  if (h < 16.5) return 0.9;
  if (h < 19.5) return 1.15;
  if (h < 22) return 0.8;
  return 0.55;
}

/** busy centre: downtown by day, the neon (entertainment) district day and night */
function busyCentre(dist, h) {
  if (!dist) return false;
  const t = dist.type;
  const day = h >= 7.5 && h < 20.5;
  return (t === 'downtown' && day) || (t === 'entertainment' && (day || h >= 20.5 || h < 3));
}

function districtFactor(dist, h) {
  if (!dist) return 0.25;
  const t = dist.type;
  if (busyCentre(dist, h === undefined ? 12 : h)) return 1.35;
  if (t === 'downtown' || t === 'entertainment') return 1.15;
  if (t === 'industrial' || t === 'port' || t === 'residential' || t === 'oldtown' || t === 'campus' || t === 'resort' || t === 'airport') return 0.85;
  if (t === 'hills') return 0.65;
  if (dist.kind === 'town') return 0.55;
  if (t === 'village' || t === 'fishing' || t === 'onsen' || t === 'desert') return 0.5;
  return 0.3 + 0.4 * (dist.density || 0);
}

export const traffic = registerSystem({
  name: 'traffic',
  order: 72,

  /** moving AI traffic vehicles owned by the traffic system */
  list,
  /** parked vehicles owned by the traffic system */
  parked,
  /** requested ambient density 0..1 (× quality cap × district × time of day) */
  density: 1,
  /** ambient population on (off by default in ?test=1 — tests call setAmbient(true)) */
  ambient: true,
  /** the last vehicles the player drove (kept persistent) */
  playerUsed,
  /** tunables (sandbox / debug) */
  spawnMin: 75,
  spawnMax: 240,
  despawnR: 300,
  despawnHiddenR: 175,
  parkedR: 150,
  maxParked: 26,
  keepPlayerVehicles: 3,
  lodNear: 80,
  lodFar: 135,
  accidentEvery: 420,
  services: { auto: true, towDelay: 45, jobs: serviceJobs },
  starter: null,

  setDensity(d) {
    this.density = Math.max(0, Math.min(1, Number(d) || 0));
  },

  /** setAmbient(on) — ambient traffic + parked cars + automatic emergency dispatch */
  setAmbient(on) {
    this.ambient = !!on;
    if (!on) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i]._trfAmbient) this.remove(list[i]);
      this.clearParked();
    }
  },

  /** current target count of moving vehicles around the player */
  get target() {
    const pp = playerPos();
    if (!pp || !this.ambient) return 0;
    const cap = this.cap;
    const W = G.world;
    const dist = W && W.districtAt ? W.districtAt(pp.x, pp.z) : null;
    const h = hourNow();
    // (a busy centre is never thinned by the off-peak factor: downtown at 13:00 stays full)
    const tf = busyCentre(dist, h) ? Math.max(1, timeFactor(h)) : timeFactor(h);
    return Math.min(cap, Math.round(cap * this.density * districtFactor(dist, h) * tf));
  },

  /** share of the target kept within `nearR` of the camera (the visible streets) */
  nearShare: 0.6,
  nearR: 150,
  /** share of the target wanted on screen (in the view, within nearR of the camera) */
  viewShare: 0.3,

  /** hard cap of moving traffic vehicles (quality `trafficCap`: low 10 … ultra 36) */
  get cap() {
    return (G.quality && G.quality.get ? G.quality.get('trafficCap') : 0) || 24;
  },

  /**
   * spawnAI(defId, opts) → Vehicle with an AI driver (`vehicle.ai`) or null.
   * opts: {lane, s} (start on a lane) | {pos, yaw}; mode ('cruise' default, any aiDrivers mode),
   * preset / persona, target, dest, speedFactor, aggression, siren, rail (default true),
   * keep (never auto-despawned), color, seed, lod, speed (initial m/s), armed (passed to
   * G.vehicles.spawn: weapons on helicopters / boats / jets that support them).
   */
  spawnAI(defId, opts) {
    if (!G.vehicles) return null;
    const o = opts || {};
    const id = VEHICLE_DEFS[defId] ? defId : defId ? defId : 'sedan';
    let lane = o.lane !== undefined && o.lane !== null ? laneOf(o.lane) : null;
    let s = o.s || 0;
    let x;
    let y;
    let z;
    let yaw = o.yaw;
    if (lane) {
      s = Math.max(0, Math.min(lane.length, s));
      polyPoint(lane, s, _pt);
      x = _pt.x;
      y = _pt.y;
      z = _pt.z;
      yaw = Math.atan2(_pt.dx, _pt.dz);
    } else if (o.pos && Number.isFinite(o.pos.x)) {
      x = o.pos.x;
      y = o.pos.y;
      z = o.pos.z;
      if (!Number.isFinite(yaw)) yaw = 0;
    } else {
      const pp = playerPos();
      const roads = G.roads;
      const c = pp && roads && roads.randomLaneNear ? roads.randomLaneNear(pp.x, pp.z, 40, 160) : null;
      if (!c) return null;
      lane = c.lane;
      s = c.s;
      x = c.x;
      y = c.y;
      z = c.z;
      yaw = c.yaw;
    }
    const pp = playerPos();
    const far = pp ? Math.hypot(x - pp.x, z - pp.z) : 0;
    const railStart = lane && o.rail !== false && far > (G.aiDrivers ? G.aiDrivers.physicsRadius : 60);
    let v = null;
    try {
      v = G.vehicles.spawn(id, {
        pos: { x, y: railStart || !Number.isFinite(y) ? y : y, z },
        yaw,
        color: o.color,
        seed: o.seed,
        locked: false,
        mode: railStart ? 'rail' : undefined,
        lod: o.lod !== undefined ? o.lod : far > this.lodFar ? 1 : 0,
        engineOn: true,
        persistent: !!o.persistent,
        armed: o.armed === undefined ? undefined : !!o.armed,
      });
    } catch (err) {
      reportError(err, 'traffic', 'spawn');
    }
    if (!v) return null;
    v._trf = true;
    v._trfKeep = !!o.keep;
    if (v.setLights) v.setLights('auto');
    if (G.aiDrivers) {
      const d = G.aiDrivers.attach(v, {
        mode: o.mode || 'cruise',
        target: o.target,
        dest: o.dest,
        speedFactor: o.speedFactor,
        aggression: o.aggression,
        persona: o.persona || o.preset,
        tactic: o.tactic,
        siren: o.siren,
        rail: o.rail,
        lane: lane || undefined,
        s,
        ambient: o.ambient !== false,
        occupants: o.occupants,
        checkpoints: o.checkpoints,
        onArrive: o.onArrive,
        onHopeless: (dr, why) => this._hopeless(dr, why),
      });
      const sp0 = Number.isFinite(o.speed) ? o.speed : railStart && lane ? Math.min(lane.speedLimit || 12, v.def.maxSpeed) * 0.75 : 0;
      d.railSpeed = sp0;
      if (o.preset && !d.persona) d.preset = o.preset;
    }
    list.push(v);
    return v;
  },

  /**
   * spawnRacer(defId, route [{x, z}], skill 0..1, opts) → {vehicle, driver, progress()} | null —
   * an AI street racer for missions (race mode over the checkpoints; see trf_race.js).
   * opts.rail (default false): allow cheap rail mode while far from the player; opts.pace
   * (default 1): multiplies the skill's speed factor (rubber-banding by the mission).
   */
  spawnRacer(defId, route, skill, opts) {
    return spawnRacer(this, defId, route, skill, opts);
  },

  /** convoy(defs [id], route [{x, z}], opts) → {vehicles, drivers, leader, alive(), clear()} | null */
  convoy(defs, route, opts) {
    return convoy(this, defs, route, opts);
  },

  /** legacy alias: spawn(id, {pos, yaw, mode, target, …}) */
  spawn(id, opts) {
    return this.spawnAI(id || 'sedan', Object.assign({ keep: true }, opts || {}));
  },

  /** remove(vehicle) — despawns a traffic vehicle (moving or parked). */
  remove(v) {
    if (!v) return;
    let i = list.indexOf(v);
    if (i >= 0) list.splice(i, 1);
    i = parked.indexOf(v);
    if (i >= 0) parked.splice(i, 1);
    if (v.ai && v.ai.detach) v.ai.detach();
    v.ai = null;
    if (G.vehicles && v.alive !== false) G.vehicles.despawn(v);
  },

  /** clear() — removes every traffic vehicle, parked car and service vehicle. */
  clear() {
    try {
      transit.clear();
    } catch (err) {
      reportError(err, 'traffic', 'transit clear');
    }
    for (let i = list.length - 1; i >= 0; i--) this.remove(list[i]);
    this.clearParked();
    servicesClear();
    clearOrphans();
    parkChunks.clear();
  },

  clearParked() {
    for (let i = parked.length - 1; i >= 0; i--) this.remove(parked[i]);
    parkChunks.clear();
  },

  /**
   * clearNear(pos, r) — despawns traffic / parked vehicles (not the player's, not persistent)
   * within r metres (missions, cut-scenes). Returns the number removed.
   */
  clearNear(pos, r) {
    if (!pos) return 0;
    const R = r > 0 ? r : 30;
    let n = 0;
    const pv = G.player ? G.player.vehicle : null;
    for (const arr of [list, parked]) {
      for (let i = arr.length - 1; i >= 0; i--) {
        const v = arr[i];
        if (v === pv || v.persistent || (G.player && v.driver === G.player)) continue;
        if (Math.hypot(v.pos.x - pos.x, v.pos.z - pos.z) <= R) {
          this.remove(v);
          n++;
        }
      }
    }
    return n;
  },

  /**
   * dispatch(kind, pos, opts) → job | null — emergency services: 'ambulance' | 'fire' | 'tow' |
   * 'police'. opts: {target (corpse npc / wreck vehicle / fire), delay (s), onDone(job), force}.
   */
  dispatch(kind, pos, opts) {
    return svcDispatch(kind, pos, opts);
  },

  /** stageAccident(pos?) → [vehicleA, vehicleB] | null — a fender-bender out of sight ahead */
  stageAccident(pos) {
    const roads = G.roads;
    const pp = pos || playerPos();
    if (!roads || !pp || !roads.randomLaneNear) return null;
    for (let tries = 0; tries < 8; tries++) {
      const c = roads.randomLaneNear(pp.x, pp.z, pos ? 0 : 110, pos ? 40 : 210);
      if (!c || !c.lane || c.lane.type === 'expressway' || c.lane.length < 40) continue;
      if (!pos && visible(c, 6)) continue;
      const s = Math.max(14, Math.min(c.lane.length - 14, c.s));
      if (nearVehicle(c.x, c.z, 16)) continue;
      const a = this.spawnAI(pickVehicleId(Math.random, { hour: hourNow(), classes: ['car'] }), { lane: c.lane, s: s + 6.2, mode: 'stop', rail: false, speed: 0 });
      const b = a ? this.spawnAI(pickVehicleId(Math.random, { hour: hourNow(), classes: ['car'] }), { lane: c.lane, s, mode: 'stop', rail: false, speed: 0 }) : null;
      if (!a || !b) {
        if (a) this.remove(a);
        return null;
      }
      try {
        a.damageZone && a.damageZone('rear', 0.45);
        b.damageZone && b.damageZone('front', 0.5);
        if (G.decals && G.decals.add) G.decals.add('glass', { x: b.pos.x, y: b.pos.y + 0.02, z: b.pos.z }, { x: 0, y: 1, z: 0 }, 1.6);
      } catch (_) {
        /* cosmetic */
      }
      // (the damage above can disable a car and detach its driver: nothing to stage then)
      if (!a.ai || !b.ai) {
        this.remove(a);
        this.remove(b);
        return null;
      }
      a.ai.accident = b.ai.accident = { t: 0, until: 32 + Math.random() * 12 };
      startArgue(a.ai, b);
      startArgue(b.ai, a);
      return [a, b];
    }
    return null;
  },

  /** spawnStarter(id='compact') → Vehicle | null — parked next to the world spawn point */
  spawnStarter(id) {
    const world = G.world;
    const roads = G.roads;
    if (!G.vehicles || !world || !world.spawnPoint || !Number.isFinite(world.spawnPoint.x)) return null;
    const old = this.starter;
    if (old && old.alive !== false) {
      if (old.driver || (old.passengers && old.passengers.length)) return old;
      G.vehicles.despawn(old);
    }
    this.starter = null;
    const sp = world.spawnPoint;
    let x = NaN;
    let z = NaN;
    let yaw = sp.yaw || 0;
    if (roads && roads.parkingSpots) {
      const cx = Math.floor((sp.x + HALF) / CHUNK);
      const cz = Math.floor((sp.z + HALF) / CHUNK);
      let best = 25;
      for (let ix = cx - 1; ix <= cx + 1; ix++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          const spots = roads.parkingSpots(ix, iz);
          for (let i = 0; spots && i < spots.length; i++) {
            const s = spots[i];
            const d = Math.hypot(s.x - sp.x, s.z - sp.z);
            if (d < 4 || d >= best) continue;
            best = d;
            x = s.x;
            z = s.z;
            yaw = s.yaw;
          }
        }
      }
    }
    if (!Number.isFinite(x) && roads && roads.nearestLane && roads.lanePoint) {
      const r = roads.nearestLane(sp.x, sp.z, 120);
      if (r && r.lane) {
        const lp = roads.lanePoint(r.lane, r.s, {});
        if (lp && Number.isFinite(lp.x)) {
          const def = VEHICLE_DEFS[id || 'compact'];
          const len = def && def.dims ? def.dims.length : 4;
          const ahead = Math.min(len * 0.5 + 1.3, Math.max(0, (r.lane.length || 0) - r.s - 3));
          const side = Math.max(0, ((r.lane.width || 3.5) - 2.1) * 0.5);
          x = lp.x + lp.dx * ahead + lp.dz * side;
          z = lp.z + lp.dz * ahead - lp.dx * side;
          yaw = Math.atan2(lp.dx, lp.dz);
        }
      }
    }
    if (!Number.isFinite(x)) return null;
    const v = G.vehicles.spawn(id || 'compact', { pos: { x, z }, yaw, color: 0x2f7fd8, parked: true });
    this.starter = v || null;
    if (v) takenSpots.add(spotKey(x, z));
    return this.starter;
  },

  stats() {
    let phys = 0;
    let rail = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].mode === 'rail') rail++;
      else if (list[i].mode === 'physics') phys++;
    }
    const occ = occupantStats();
    const T = G.aiDrivers ? G.aiDrivers.telemetry : null;
    return {
      traffic: list.length, physics: phys, rail, parked: parked.length, target: this.target, cap: this.cap, density: this.density, ambient: this.ambient,
      occupants: occ.live, orphans: occ.orphans, jobs: serviceJobs.length, playerUsed: playerUsed.length,
      aiMs: T ? +T.tickMs.toFixed(3) : 0, drivers: G.aiDrivers ? G.aiDrivers.list.length : 0,
    };
  },

  init() {
    this.ambient = !(G.flags && G.flags.test);
    G.events.on('game:new', () => this.spawnStarter());
    G.events.on('game:start', () => {
      if (!(G.flags && G.flags.test)) this.spawnStarter();
    });
    G.events.on('player:enterVehicle', (e) => {
      if (e && e.vehicle && e.seat === 0) this._playerDrives(e.vehicle);
    });
    G.events.on('vehicle:despawn', (e) => {
      const v = e && e.vehicle;
      if (!v) return;
      let i = list.indexOf(v);
      if (i >= 0) list.splice(i, 1);
      i = parked.indexOf(v);
      if (i >= 0) parked.splice(i, 1);
      i = playerUsed.indexOf(v);
      if (i >= 0) playerUsed.splice(i, 1);
      if (this.starter === v) this.starter = null;
    });
    servicesInit(this);
    G.debug &&
      G.debug.register &&
      G.debug.register('traffic', () => ({
        stats: this.stats(),
        drivers: G.aiDrivers ? G.aiDrivers.list.map((d) => d.vehicle.def.id + ' ' + d.describe()) : [],
      }));
  },

  /** the player drives v: keep it, forget it as traffic / parked, keep only the last N */
  _playerDrives(v) {
    let i = list.indexOf(v);
    if (i >= 0) list.splice(i, 1);
    i = parked.indexOf(v);
    if (i >= 0) {
      parked.splice(i, 1);
      if (v._spotKey !== undefined) takenSpots.add(v._spotKey);
    }
    if (v._spotKey !== undefined) takenSpots.add(v._spotKey);
    i = playerUsed.indexOf(v);
    if (i >= 0) playerUsed.splice(i, 1);
    playerUsed.push(v);
    if (!v.persistent) {
      v.persistent = true;
      v._trfPersist = true;
    }
    while (playerUsed.length > this.keepPlayerVehicles) {
      const old = playerUsed.shift();
      if (old && old._trfPersist && old !== (G.player && G.player.vehicle)) {
        old.persistent = false;
        old._trfPersist = false;
      }
    }
  },

  _hopeless(d, why) {
    const v = d.vehicle;
    if (!v || list.indexOf(v) < 0) return;
    v._trfHopeless = why || 'stuck';
  },

  update(dt) {
    if (this.starter && this.starter.alive === false) this.starter = null;
    try {
      servicesTick(this, dt);
    } catch (err) {
      reportError(err, 'traffic', 'services');
    }
    popT -= dt;
    if (popT <= 0) {
      popT = 0.35;
      this._population();
    }
    parkT -= dt;
    if (parkT <= 0) {
      parkT = 0.9;
      this._parking();
    }
    lodT -= dt;
    if (lodT <= 0) {
      lodT = 0.25;
      this._lodSwap();
    }
    if (this.ambient && this.accidentEvery > 0) {
      accidentT -= dt;
      if (accidentT <= 0) {
        accidentT = this.accidentEvery * (0.7 + Math.random() * 0.6);
        const pp = playerPos();
        const dist = pp && G.world && G.world.districtAt ? G.world.districtAt(pp.x, pp.z) : null;
        if (dist && dist.kind === 'city' && this.density > 0.2) this.stageAccident();
      }
    }
    // staged accidents: drivers argue, then drive on
    for (let i = 0; i < list.length; i++) {
      const d = list[i].ai;
      if (!d || !d.accident) continue;
      if (d.distCam < 90) d.accident.t += dt;
      if (d.accident.t > d.accident.until && !d.react) {
        d.accident = null;
        d.setMode('cruise');
      }
    }
  },

  _population() {
    const pp = playerPos();
    if (!pp) return;
    const jumped = Number.isFinite(lastPx) && Math.hypot(pp.x - lastPx, pp.z - lastPz) > 350;
    lastPx = pp.x;
    lastPz = pp.z;
    // despawn: far, far + unseen, hopeless + unseen, taken by the player, wrecked
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (!v || v.alive === false || !v.body) {
        list.splice(i, 1);
        continue;
      }
      if (G.player && v.driver === G.player) {
        this._playerDrives(v);
        continue;
      }
      // the player rides along (taxi / bus passenger): keep it
      if (v._trfKeep || v._trfRide || (G.player && G.player.vehicle === v)) continue;
      const d = Math.hypot(v.pos.x - pp.x, v.pos.z - pp.z);
      let kill = d > this.despawnR || jumped && d > 120;
      if (!kill && d > this.despawnHiddenR && !visible(v.pos, 5)) kill = true;
      if (!kill && v._trfHopeless && d > 35 && !visible(v.pos, 4)) kill = true;
      if (!kill && v.ai && v.ai.react === 'abandoned' && d > 90 && !visible(v.pos, 4)) kill = true;
      if (!kill && !v.ai && d > 60 && !visible(v.pos, 4)) kill = true;
      if (kill) this.remove(v);
    }
    if (!this.ambient || !G.roads || !G.roads.randomLaneNear || !G.vehicles) return;
    const target = this.target;
    // the budget goes to the streets around the camera first: count the ambient cars near it,
    // and when the target is reached with too few of them close, recycle one far, unseen car
    const cam = G.camera ? G.camera.position : pp;
    const cx = Number.isFinite(cam.x) ? cam.x : pp.x;
    const cz = Number.isFinite(cam.z) ? cam.z : pp.z;
    const nr2 = this.nearR * this.nearR;
    // camera forward (ground plane): cars behind the camera are the first to be recycled
    let kx = 0;
    let kz = 0;
    if (G.camera && G.camera.matrixWorld) {
      const e = G.camera.matrixWorld.elements;
      kx = -e[8];
      kz = -e[10];
    }
    let ambient = 0;
    let near = 0;
    let inView = 0;
    let farV = null;
    let farD = 0;
    let backV = null;
    let backD = 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v._trfAmbient) continue;
      ambient++;
      const dx = v.pos.x - cx;
      const dz = v.pos.z - cz;
      const d2 = dx * dx + dz * dz;
      const free = !v._trfRide && !(v.ai && v.ai.distP < 60);
      if (d2 < nr2) {
        near++;
        // on screen = in the view and not behind a building
        const inFr = visible(v.pos, 3);
        if (inFr && seenFromCam(v.pos)) inView++;
        else if (!inFr && free && d2 > 70 * 70 && dx * kx + dz * kz < 0 && d2 > backD) {
          backD = d2;
          backV = v;
        }
      } else if (d2 > farD && d2 > (this.nearR + 25) * (this.nearR + 25) && free) {
        farD = d2;
        farV = v;
      }
    }
    const wantNear = Math.round(target * this.nearShare);
    const wantView = Math.round(target * this.viewShare);
    this._nearCount = near;
    this._viewCount = inView;
    if (ambient >= target && (near < wantNear || inView < wantView)) {
      // a far car first, else (too few on screen) one out of sight behind the camera
      const r = farV && !visible(farV.pos, 5) ? farV : inView < wantView && backV ? backV : null;
      if (r && this._recycleT <= 0) {
        this.remove(r);
        ambient--;
        this._recycleT = 1.5;
      }
    }
    this._recycleT = (this._recycleT || 0) - 0.35;
    // spawn (two per pass at most; spawns are cheap with cached blueprints)
    for (let n = 0; n < 2 && ambient < target; n++) {
      if (this._spawnAmbient(pp, near < wantNear || inView < wantView, inView < wantView)) {
        ambient++;
        near++;
      }
    }
  },

  /**
   * A lane the camera looks at (a point sampled in the view, not behind a building), backed up
   * along the lane to where it is out of the view: a car spawned there drives into the picture.
   */
  _viewLane(pp) {
    const cam = G.camera;
    if (!cam || !cam.matrixWorld || !G.roads.nearestLane) return null;
    const e = cam.matrixWorld.elements;
    let fx = -e[8];
    let fz = -e[10];
    const fl = Math.hypot(fx, fz);
    if (fl < 0.25) return null;
    fx /= fl;
    fz /= fl;
    const r = 25 + Math.random() * 110;
    const off = (Math.random() - 0.5) * r * 0.5;
    const c = G.roads.nearestLane(cam.position.x + fx * r - fz * off, cam.position.z + fz * r + fx * off, 20, _vl);
    if (!c || !c.lane || !visible(c, 3) || !seenFromCam(c)) return null;
    for (let back = 30; back <= 150; back += 15) {
      const s = c.s - back;
      if (s < 6) break;
      const p = polyPoint(c.lane, s, _vp);
      if (visible(p, 5) || Math.hypot(p.x - pp.x, p.z - pp.z) < 30) continue;
      _vc.lane = c.lane;
      _vc.s = s;
      _vc.x = p.x;
      _vc.y = p.y;
      _vc.z = p.z;
      return _vc;
    }
    return null;
  },

  _spawnAmbient(pp, nearFirst, viewFirst) {
    const roads = G.roads;
    const W = G.world;
    const hour = hourNow();
    for (let tries = 0; tries < 6; tries++) {
      // near the camera first (just out of view), the outer ring otherwise
      const rMax = nearFirst && tries < 4 ? Math.min(this.spawnMax, this.nearR) : this.spawnMax;
      // (for the view: a street in the picture, entered from out of sight; else closer in,
      // out of sight behind / beside the camera, on a lane driving into the view)
      const vf = viewFirst && tries < 3;
      const vl = vf && tries < 2 ? this._viewLane(pp) : null;
      const c = vl || roads.randomLaneNear(pp.x, pp.z, vf ? 35 : this.spawnMin, rMax);
      if (!c || !c.lane || c.lane.traffic === false) continue;
      const lane = c.lane;
      if (lane.type === 'runway' || lane.type === 'taxiway') continue;
      if (lane.type === 'alley' && Math.random() < 0.7) continue;
      if (lane.type === 'dirt' && Math.random() < 0.6) continue;
      if (c.s < 6 || c.s > lane.length - 6) continue;
      // not into a dead-end street: the turn-around at its end is tighter than a car can turn
      if (lane.turns && lane.turns.length && lane.turns.every((t) => t === 'uturn')) continue;
      c.y = c.y || 0;
      if (visible(c, 5) && Math.hypot(c.x - pp.x, c.z - pp.z) < 190) continue;
      // too few cars on screen: a lane that drives into the view within ~30 m (never popping in)
      if (vf && !vl) {
        const a = polyPoint(lane, Math.min(lane.length, c.s + 45), _ahead);
        if (!visible(a, 3) || !seenFromCam(a)) continue;
      }
      if (nearVehicle(c.x, c.z, 16)) continue;
      const dist = W && W.districtAt ? W.districtAt(c.x, c.z) : null;
      // quiet side districts take fewer of the cars than the busy centre (a soft weight)
      if (tries < 5 && Math.random() > Math.min(1, districtFactor(dist, hour) / 1.15)) continue;
      let id = pickVehicleId(Math.random, { district: dist, hour, purpose: 'traffic', classes: ROAD_CLASSES });
      if (lane.type === 'expressway' && (VEHICLE_DEFS[id].maxSpeed < 24 || VEHICLE_DEFS[id].class === 'bicycle')) id = Math.random() < 0.3 ? 'semi' : 'sedan';
      // ambient police patrol: at most two
      if (id === 'police' || id === 'police_suv') {
        let cops = 0;
        for (let i = 0; i < list.length; i++) if (list[i].patrol) cops++;
        if (cops >= 2) id = 'sedan';
      }
      const persona = pickPersona(Math.random, { hour, district: dist });
      const mode = id === 'bus' ? 'bus' : id === 'taxi' && Math.random() < 0.6 ? 'taxi' : 'cruise';
      const v = this.spawnAI(id, { lane, s: c.s, mode, persona, ambient: true });
      if (!v) return false;
      v._trfAmbient = true;
      if (id === 'bus') Bus.adopt(v);
      else if (id === 'taxi') Taxi.adopt(v);
      if (id === 'police' || id === 'police_suv') v.patrol = true;
      return true;
    }
    return false;
  },

  /** parked cars per chunk around the player (deterministic per chunk) */
  _parking() {
    const pp = playerPos();
    const roads = G.roads;
    if (!pp || !roads || !roads.parkingSpots || !G.vehicles) return;
    const R = this.parkedR;
    // forget parked cars that were moved / destroyed / taken
    for (let i = parked.length - 1; i >= 0; i--) {
      const v = parked[i];
      if (!v || v.alive === false || !v.body) {
        parked.splice(i, 1);
        continue;
      }
      const moved = Math.hypot(v.pos.x - v._spotX, v.pos.z - v._spotZ) > 3;
      if (moved || v.driver || v.wrecked) {
        takenSpots.add(v._spotKey);
        parked.splice(i, 1);
        // keep it around as a loose vehicle until far away
        if (!v.persistent && !v.driver) list.push(v);
        continue;
      }
      const d = Math.hypot(v.pos.x - pp.x, v.pos.z - pp.z);
      if (d > R + 70 && !visible(v.pos, 4)) {
        this.remove(v);
        const ck = v._chunkKey;
        if (ck !== undefined) parkChunks.delete(ck);
      }
    }
    if (!this.ambient) return;
    const cap = this.maxParked;
    if (parked.length >= cap) return;
    const cx0 = Math.floor((pp.x - R + HALF) / CHUNK);
    const cx1 = Math.floor((pp.x + R + HALF) / CHUNK);
    const cz0 = Math.floor((pp.z - R + HALF) / CHUNK);
    const cz1 = Math.floor((pp.z + R + HALF) / CHUNK);
    let budget = 3;
    for (let cx = cx0; cx <= cx1 && budget > 0; cx++) {
      for (let cz = cz0; cz <= cz1 && budget > 0; cz++) {
        const spots = roads.parkingSpots(cx, cz);
        if (!spots || !spots.length) continue;
        const key = cx * 64 + cz;
        let st = parkChunks.get(key);
        if (!st) {
          st = { done: new Uint8Array(spots.length) };
          parkChunks.set(key, st);
        }
        const W = G.world;
        for (let i = 0; i < spots.length && budget > 0 && parked.length < cap; i++) {
          if (st.done[i]) continue;
          const sp = spots[i];
          const d = Math.hypot(sp.x - pp.x, sp.z - pp.z);
          if (d > R) continue;
          const h = hash3(cx, cz, i);
          const dist = W && W.districtAt ? W.districtAt(sp.x, sp.z) : null;
          const occ = sp.kind === 'roadside' ? 0.22 + 0.38 * (dist ? dist.density || 0.4 : 0.3) : 0.5;
          const sk = spotKey(sp.x, sp.z);
          if ((h % 1000) / 1000 >= occ || takenSpots.has(sk)) {
            st.done[i] = 1;
            continue;
          }
          // never pop in under the player's eyes
          if (d < 95 && visible(sp, 3)) continue;
          if (nearVehicle(sp.x, sp.z, 3.2)) {
            st.done[i] = 1;
            continue;
          }
          st.done[i] = 1;
          const r = rng(h);
          let id;
          const rich = dist && (dist.type === 'hills' || dist.type === 'downtown') && r() < 0.04;
          if (rich) id = EXOTIC[(r() * EXOTIC.length) | 0];
          else id = pickVehicleId(r, { district: dist, hour: 12, purpose: 'parked', classes: ROAD_CLASSES });
          if (VEHICLE_DEFS[id] && VEHICLE_DEFS[id].flags && VEHICLE_DEFS[id].flags.emergency && r() < 0.8) id = 'sedan';
          if (sp.kind !== 'roadside' && (id === 'bus' || id === 'semi')) id = 'van';
          const locked = r() < 0.45;
          let v = null;
          try {
            v = G.vehicles.spawn(id, { pos: { x: sp.x, y: Number.isFinite(sp.y) ? sp.y : undefined, z: sp.z }, yaw: sp.yaw, seed: h, parked: true, locked, lod: d > this.lodNear ? 1 : 0 });
          } catch (err) {
            reportError(err, 'traffic', 'parked spawn');
          }
          if (!v) continue;
          v._trfParked = true;
          v._spotKey = sk;
          v._spotX = sp.x;
          v._spotZ = sp.z;
          v._chunkKey = key;
          parked.push(v);
          budget--;
        }
      }
    }
  },

  /** model LOD by camera distance for vehicles we own that are not in physics */
  _lodSwap() {
    if (!G.vehicles) return;
    let swaps = 1;
    for (const arr of [list, parked]) {
      for (let i = 0; i < arr.length && swaps > 0; i++) {
        const v = arr[i];
        // only anonymous ambient / parked cars: a vehicle someone holds a reference to keeps its identity
        if (!v.model || v.driver || v.persistent || v.wrecked || v.onFire || v.service || v._trfKeep || !(v._trfAmbient || v._trfParked)) continue;
        const physicsBusy = v.mode === 'physics' && !(v.parked || (v.body && v.body.isSleeping && v.body.isSleeping()));
        if (physicsBusy) continue;
        const dc = camDist(v);
        const lod = v.model.lod || 0;
        let want = lod;
        if (lod === 1 && dc < this.lodNear) want = 0;
        else if (lod === 0 && dc > this.lodFar) want = 1;
        if (want === lod) continue;
        // pop-free: only swap what the camera cannot see in detail
        if (want === 1 && visible(v.pos, 3) && dc < 160) continue;
        // (the swap re-orders the lists: one per pass)
        if (this._respawnLod(v, want)) return;
        swaps--;
      }
    }
  },

  _respawnLod(v, lod) {
    const d = v.ai && v.ai.active ? v.ai : null;
    if (d && d.occ && d.occ.list.length) return null;
    if (v.passengers && v.passengers.length) return null;
    const opts = {
      pos: { x: v.pos.x, y: v.pos.y, z: v.pos.z },
      yaw: v.yaw,
      seed: v.seed,
      color: v.model.color,
      locked: v.locked,
      alarm: v.alarm,
      parked: v.parked,
      lod,
      mode: v.mode === 'rail' ? 'rail' : undefined,
      engineOn: v.engineOn,
    };
    let nv = null;
    // the old one goes first (vehicle cap), then the copy takes its place
    const keep = { trf: v._trf, amb: v._trfAmbient, park: v._trfParked, sk: v._spotKey, sx: v._spotX, sz: v._spotZ, ck: v._chunkKey, patrol: v.patrol };
    if (d) {
      v.ai = null; // keep the driver alive through the swap
      d.vehicle = null;
    }
    const li = list.indexOf(v);
    const pi = parked.indexOf(v);
    G.vehicles.despawn(v);
    try {
      nv = G.vehicles.spawn(v.def.id, opts);
    } catch (err) {
      reportError(err, 'traffic', 'lod swap');
    }
    if (!nv) {
      if (d) d.detach();
      if (li >= 0 && list[li] === v) list.splice(li, 1);
      if (pi >= 0 && parked[pi] === v) parked.splice(pi, 1);
      return null;
    }
    nv._trf = keep.trf;
    nv._trfAmbient = keep.amb;
    nv._trfParked = keep.park;
    nv._spotKey = keep.sk;
    nv._spotX = keep.sx;
    nv._spotZ = keep.sz;
    nv._chunkKey = keep.ck;
    nv.patrol = keep.patrol;
    if (d) {
      d.vehicle = nv;
      nv.ai = d;
      nv.autoReverse = false;
      nv.autoPromote = false;
      if (d.indicator) nv.setIndicator(d.indicator);
    }
    // the despawn event removed the old entry; put the copy back in its list
    if (keep.park && parked.indexOf(nv) < 0) parked.push(nv);
    else if (!keep.park && list.indexOf(nv) < 0) list.push(nv);
    G.events.emit('traffic:replaced', { old: v, vehicle: nv });
    return nv;
  },
});

function spotKey(x, z) {
  return Math.round(x * 2) * 65536 + Math.round(z * 2);
}

export default traffic;
