// MUGEN CITY — Vehicle base class + G.vehicles manager (ARCHITECTURE §10.2, module vphys).
//
// * `G.vehicles.spawn(id, opts)` builds the model (`G.vehicleModels.create`), a dynamic Rapier
//   body from `model.colliders` (origin = model origin = ground centre, explicit mass / low centre
//   of mass), registers the entity and instantiates the CLASS CONTROLLER that simulates it.
// * Class controllers plug in by name with `registerVehicleClass(name, Controller)` (also
//   `G.vehicles.registerClass`). Lookup per definition: `def.id` → `def.flags.controller` →
//   `def.class` → `vehicleControllerName(def)` → 'car' (wheeled) / none (rigid body).
//   Controller interface (every method optional):
//     init(vehicle, opts)       once, after the body + model exist
//     setControls(controls)     after `vehicle.setControls()` merged new inputs
//     fixedUpdate(dt)           mode 'physics' and not suspended, BEFORE the physics step
//     postPhysics(dt)           after the step (not while sleeping / suspended)
//     update(dt)                every rendered frame near the camera (wheel visuals, fx)
//     onMode(mode, prev), onEnter(entity, seat), onExit(entity, seat), onWreck(),
//     popTire(i), repairTires(), dispose()
//     telemetry: rpm (0..1), rpmAbs, gear (number, -1 = R, 0 = N), braking, reversing,
//     boost (0..1 charge), boosting, slip (rad), airborne, handlesWater
//   `Controller` may be a class (`new C(vehicle, opts)` then `init`), a factory object
//   `{create(vehicle, opts) → instance}` or a plain prototype object (`Object.create(proto)`).
//   The legacy `registerController(name, {create})` maps onto the same registry.
// * Drivers (player, AI) only call `vehicle.setControls({...})`. Controls persist.
// * Occupants: `vehicle.enter(entity, seat)` / `vehicle.exit(entity)` do the seat bookkeeping,
//   door animation and parent `entity.character.group` at `seat.pos`; the entity handles its own
//   collider, state and events (player.js / npc.js).
// * Damage / fire / explosion / water / flip / run-over: veh_damage.js.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../../core/game.js';
import { VEHICLE_DEFS, VEHICLE_IDS, vehicleControllerName, vehicleInputContext } from './defs.js';
import {
  GB, DOWN, KMH, emitStimulus, playSound, stopSound, clamp, clamp01, damp, qUp, yawQuat, groundHeight, isTwoWheeler, viewPos,
} from './veh_common.js';
import {
  recordContact, processContacts, applyDamage, tickCondition, tickRunOver, updateConditionFx, disposeConditionFx, startFire, putOutFire,
  explodeVehicle, lastVehicleHit, addZoneDamage,
} from './veh_damage.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _t = { x: 0, y: 0, z: 0 };
const _r = { x: 0, y: 0, z: 0, w: 1 };
const _bt = { x: 0, y: 0, z: 0 };
const _br = { x: 0, y: 0, z: 0, w: 1 };
const _bv = { x: 0, y: 0, z: 0 };
const _up = { x: 0, y: 0, z: 0 };
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** registry: name → normalised factory (vehicle, opts) → instance */
const classes = new Map();
const list = [];
const warned = new Set();
let nextSeed = 1;
const NO_INTERACTIONS = Object.freeze([]);
const probeOpts = { excludeBody: null, groups: GB.TERRAIN | GB.STATIC | GB.VEHICLE | GB.PROP };
const lightState = { head: false, tail: false, brake: false, reverse: false, indL: false, indR: false, siren: false, interior: false };
const spawnEvent = { vehicle: null };
const despawnEvent = { vehicle: null };

/** shared per-frame environment (night / bad weather) */
const env = { dark: false, rainy: false, t: 0 };

const NULL_CONTROLLER = Object.freeze({});

// ---------------------------------------------------------------------------------------------
// controller registry

function normaliseController(name, C) {
  if (!C) return null;
  if (typeof C === 'function') {
    return (vehicle, opts) => {
      const inst = new C(vehicle, opts);
      if (typeof inst.init === 'function') inst.init(vehicle, opts);
      return inst;
    };
  }
  if (typeof C.create === 'function') {
    return (vehicle, opts) => {
      const inst = C.create(vehicle, opts);
      if (inst && typeof inst.init === 'function' && !inst.__inited) inst.init(vehicle, opts);
      return inst;
    };
  }
  if (typeof C === 'object') {
    return (vehicle, opts) => {
      const inst = Object.create(C);
      if (typeof inst.init === 'function') inst.init(vehicle, opts);
      return inst;
    };
  }
  reportError(new Error('registerVehicleClass(' + name + '): Controller must be a class, {create()} or a prototype object'), 'vehicles', 'registerClass');
  return null;
}

/**
 * registerVehicleClass(className, Controller) — plugs a class controller in (see file header).
 * `className` is matched against `def.id`, `def.flags.controller`, `def.class` and
 * `vehicleControllerName(def)` (in that order). Re-registering replaces the previous one for
 * vehicles spawned afterwards.
 * @param {string} className
 * @param {Function|object} Controller
 */
export function registerVehicleClass(className, Controller) {
  const f = normaliseController(className, Controller);
  if (f) classes.set(String(className), f);
}

function factoryFor(def, model) {
  const names = [def.id, def.flags && def.flags.controller, def.class, vehicleControllerName(def)];
  const wheeled = !!(model && model.wheels && model.wheels.length);
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    // the wheeled controllers make no sense without wheels: such a vehicle stays a rigid body
    if (!wheeled && (n === 'car' || n === 'bike')) continue;
    if (n && classes.has(n)) return { name: n, factory: classes.get(n) };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// colliders

function colliderDescs(def, model) {
  const R = G.physics.RAPIER;
  const d = def.dims;
  const cols = model.colliders && model.colliders.length ? model.colliders : [{ shape: 'box', half: [d.width / 2, d.height / 2, d.length / 2], offset: [0, d.height / 2, 0] }];
  const wheeled = model.wheels && model.wheels.length > 0;
  // body boxes start a little above the ground so kerbs / bumps meet the wheels, not the box
  const minBottom = wheeled ? Math.max(d.groundClearance, Math.min(0.26, d.wheelRadius * 0.8)) : -1;
  const descs = [];
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    const h = c.half || [0.5, 0.5, 0.5];
    const o = c.offset || [0, 0, 0];
    let desc = null;
    try {
      if (c.shape === 'cylinder') desc = R.ColliderDesc.cylinder(h[1], h[0]);
      else if (c.shape === 'capsule') desc = R.ColliderDesc.capsule(Math.max(0.01, h[1] - h[0]), h[0]);
      else if (c.shape === 'hull' && c.points) desc = R.ColliderDesc.convexHull(c.points instanceof Float32Array ? c.points : new Float32Array(c.points));
    } catch (_) {
      desc = null;
    }
    let ox = o[0];
    let oy = o[1];
    let oz = o[2];
    if (!desc) {
      let hx = h[0];
      let hy = h[1];
      let hz = h[2];
      const bottom = oy - hy;
      const top = oy + hy;
      if (minBottom > 0 && bottom < minBottom && top > minBottom + 0.12) {
        hy = (top - minBottom) / 2;
        oy = (top + minBottom) / 2;
      }
      const br = Math.min(0.07, hx * 0.3, hy * 0.3, hz * 0.3);
      desc = br > 0.01 ? R.ColliderDesc.roundCuboid(hx - br, hy - br, hz - br, br) : R.ColliderDesc.cuboid(hx, hy, hz);
    }
    desc.setTranslation(ox, oy, oz).setFriction(0.5).setRestitution(0.05).setDensity(0);
    descs.push(desc);
  }
  // explicit mass properties: low centre of mass keeps raycast vehicles from rolling over
  const mass = def.mass;
  const two = isTwoWheeler(def);
  let comY;
  if (def.flags.comY !== undefined) comY = def.flags.comY;
  else if (two) comY = 0.12;
  else if (def.flags.monster) comY = d.groundClearance * 0.9;
  else if (!wheeled) comY = d.height * 0.38;
  else comY = d.groundClearance + (d.height - d.groundClearance) * 0.15;
  const w = two ? Math.max(1.1, d.width) : d.width;
  const hh = d.height * 0.7;
  const l = d.length;
  // (mass properties are given in the first collider's local frame)
  const t0 = descs[0].translation;
  descs[0].setMassProperties(
    mass,
    { x: -(t0 ? t0.x : 0), y: comY - (t0 ? t0.y : 0), z: -(t0 ? t0.z : 0) },
    { x: (mass * (hh * hh + l * l)) / 12, y: (mass * (w * w + l * l)) / 12, z: (mass * (w * w + hh * hh)) / 12 },
    { x: 0, y: 0, z: 0, w: 1 }
  );
  return descs;
}

// ---------------------------------------------------------------------------------------------
// Vehicle

/**
 * Vehicle — entity of type 'vehicle' (ARCHITECTURE §10.2). Created by `G.vehicles.spawn`.
 */
export class Vehicle {
  constructor(def, model) {
    this.type = 'vehicle';
    this.def = def;
    this.model = model;
    this.name = def.name;
    /** live position: model origin (ground centre) */
    this.pos = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.yaw = 0;
    /** signed forward speed, m/s */
    this.speed = 0;
    /** bounding radius (m) for queries / avoidance */
    this.radius = Math.hypot(def.dims.length, def.dims.width) * 0.5;
    this.height = def.dims.height;
    this.alive = true;
    this.faction = def.flags.emergency === 'police' ? 'police' : def.flags.emergency === 'medic' ? 'medic' : def.flags.emergency === 'fire' ? 'fire' : 'civilian';
    this.maxHealth = def.flags.armored ? 6000 : Math.round(Math.max(250, Math.min(2600, 500 + def.mass * 0.35)));
    this.health = this.maxHealth;
    /** 0..100: performance, smoke (< 55 white, < 22 black), 0 = dead engine */
    this.engineHealth = 100;
    this.flammable = true;
    this.material = 'metal';
    this.driver = null;
    this.passengers = [];
    this.seats = model.seats.map((s, i) => ({ pos: s.pos, role: s.role || (i === 0 ? 'driver' : 'passenger'), occupant: null, door: -1 }));
    this.locked = false;
    /** alarm armed (sounds when broken into / hit while parked) */
    this.alarm = false;
    /** alarm currently sounding */
    this.alarmActive = false;
    this.onFire = false;
    this.wrecked = false;
    this.inWater = false;
    /** 0..1 how deep the body is under water (non-floating vehicles) */
    this.submerged = 0;
    this.flooded = false;
    this.upsideDown = false;
    /** set by the class controller: true while wheels / hull touch the ground */
    this.grounded = false;
    /** true while held because the chunk under it has no colliders (outside the physics ring) */
    this.suspended = false;
    this.parked = false;
    /** never evicted by the vehicle cap (missions, player garage) */
    this.persistent = false;
    /** auto-reverse: brake input reverses when (almost) stopped. AI drivers may disable it. */
    this.autoReverse = true;
    /** rail → physics promotion near the player (G.vehicles.railPromoteRadius) */
    this.autoPromote = true;
    /** seconds a fire burns before the explosion */
    this.fireFuse = 0;
    /** seconds a wreck stays (then despawns once the player is far) */
    this.wreckLifetime = G.vehicles && G.vehicles.wreckLifetime > 0 ? G.vehicles.wreckLifetime : 180;
    this.invincible = false;
    /** current driver inputs (persist until changed) */
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, pitch: 0, roll: 0, yaw: 0, lift: 0 };
    this.mode = 'physics';
    this.body = null;
    this.controller = NULL_CONTROLLER;
    this.controllerName = '';
    /** G.input context for a driver of this vehicle */
    this.inputContext = vehicleInputContext(def);
    this.lightsMode = 'auto';
    this.hornOn = false;
    this.sirenOn = false;
    /** -1 left, 1 right, 2 hazard, 0 off */
    this.indicator = 0;
    this.engineOn = false;
    this.engineSound = null;
    /** radio station index the vehicle remembers (-1 = off); see G.vehicles docs */
    this.radioStation = -1;
    /** floats on water by itself (boats, amphibious) — generic sinking is skipped */
    this.floats = def.class === 'boat' || !!def.flags.amphibious || !!def.flags.floats;
    /** per-zone absolute deformation 0..1 (model.setDamage) */
    this.zoneDamage = { front: 0, rear: 0, left: 0, right: 0, roof: 0 };
    /**
     * visual offset applied to model.group on top of the body transform (two-wheeler lean /
     * wheelies): roll (rad about the forward axis at the ground), pitch (rad, + = nose up, about
     * the lateral axis at z = pivotZ), lift (m).
     */
    this.visual = { roll: 0, pitch: 0, pivotZ: 0, lift: 0 };
    /** HUD / AI readouts (updated per frame for the player's vehicle, on demand otherwise) */
    this.telemetry = { kmh: 0, speed: 0, gear: 'N', gearIndex: 0, rpm: 0, rpmAbs: 0, throttle: 0, boost: 0, boosting: false, health: 1, engine: 1, altitude: 0, agl: 0, heading: 0, drift: 0, airborne: false };
    this.seed = 0;
    /** AI driver handle (set by G.aiDrivers.attach) */
    this.ai = null;

    // ---- internal ----
    this._proxy = new THREE.Object3D();
    this._hit = { impulse: 0, other: null, point: new THREE.Vector3(), normal: new THREE.Vector3(), otherBody: null, static: false, count: 0 };
    this._preVel = new THREE.Vector3();
    this._spawnT = -10; // game time of the last spawn / teleport (collision damage grace)
    this._upY = 1;
    this._nearCam = false;
    this._camD2 = 0;
    this._lastHit = -10;
    this._scrapeT = -10;
    this._sparkT = -10;
    this._scrapeSound = null;
    this._fireTimer = 0;
    this._fireFx = null;
    this._fireEmitter = null;
    this._fireEntity = null;
    this._fireInstigator = null;
    this._smoke = null;
    this._smokeKind = null;
    this._wreckTimer = 0;
    this._wreckBurn = 0;
    this._waterT = 0;
    this._sunkT = 0;
    this._flipT = 0;
    this._flipping = 0;
    this._alarmT = 0;
    this._alarmPulse = 0;
    this._alarmBy = null;
    this._alarmSound = null;
    this._hornSound = null;
    this._hornT = 0;
    this._sirenSound = null;
    this._sirenPhase = 0;
    this._sirenPulse = 0;
    this._indPhase = 0;
    this._lightBits = -1;
    this._engineIdle = 0;
    this._autoFrozen = false;
    this._hold = false;
    this._railT = -10;
    this._railStart = -10;
    this._railYaw = 0;
    this._railYawRate = 0;
    this._railSpeed = 0;
    this._railY = 0;
    this._baseLinDamp = model && model.wheels && model.wheels.length ? 0 : 0.02; // wheeled: drag is modelled by the controller
    this._baseAngDamp = 0.3;
    this._offContact = null;
    this._interactions = null;
    this._ia = [];
    this._doors = (model.doors || []).map((door) => ({ door, t: 0, target: 0, hold: 0 }));
    // seat → door mapping (door.seat when the model gives one, else nearest door on that side)
    for (let s = 0; s < this.seats.length; s++) {
      const sp = this.seats[s].pos;
      let best = -1;
      let bestD = 1e9;
      for (let i = 0; i < this._doors.length; i++) {
        const dr = this._doors[i].door;
        if (dr.seat === s) {
          best = i;
          break;
        }
        const side = dr.side === 'left' ? 1 : dr.side === 'right' ? -1 : 0;
        if (side !== 0 && side !== Math.sign(sp.x || 1)) continue;
        const pz = dr.pivot ? dr.pivot.position.z : 0;
        const dd = Math.abs(pz - sp.z);
        if (dd < bestD) {
          bestD = dd;
          best = i;
        }
      }
      this.seats[s].door = best;
    }
  }

  // ---- readouts / AI helpers ------------------------------------------------------------------

  /** forward(out) → unit forward vector (model +Z) in world space. */
  forward(out) {
    return out.set(0, 0, 1).applyQuaternion(this.quat);
  }

  /** left(out) → unit vector to the vehicle's left (model +X) in world space. */
  left(out) {
    return out.set(1, 0, 0).applyQuaternion(this.quat);
  }

  /** up(out) → the vehicle's up axis in world space. */
  up(out) {
    return out.set(0, 1, 0).applyQuaternion(this.quat);
  }

  /** speed in km/h (signed) */
  get kmh() {
    return this.speed * KMH;
  }

  /** lateral speed (m/s, + = sliding towards the vehicle's left) */
  get lateralSpeed() {
    const q = this.quat;
    const lx = 1 - 2 * (q.y * q.y + q.z * q.z);
    const ly = 2 * (q.x * q.y + q.w * q.z);
    const lz = 2 * (q.x * q.z - q.w * q.y);
    return this.velocity.x * lx + this.velocity.y * ly + this.velocity.z * lz;
  }

  /** slip angle (rad) between heading and velocity; 0 when slow */
  get slipAngle() {
    const sp = this.speed;
    if (Math.abs(sp) < 1.5 && Math.abs(this.lateralSpeed) < 1.5) return 0;
    return Math.atan2(this.lateralSpeed, Math.abs(sp));
  }

  /** half extents for avoidance: {halfLength, halfWidth} */
  get halfLength() {
    return this.def.dims.length * 0.5;
  }
  get halfWidth() {
    return this.def.dims.width * 0.5;
  }

  /**
   * stoppingDistance(speed = |this.speed|, reaction = 0.25) → metres to a full stop under full
   * braking on the current surface (AI helper).
   */
  stoppingDistance(speed, reaction) {
    const v = speed === undefined ? Math.abs(this.speed) : Math.abs(speed);
    const grip = this.controller && this.controller.surfaceGrip > 0 ? this.controller.surfaceGrip : 1;
    const decel = Math.max(1.5, this.def.braking * Math.min(1, grip * 1.05));
    return (v * v) / (2 * decel) + v * (reaction === undefined ? 0.25 : reaction);
  }

  /** turnRadius(speed) → smallest turning radius (m) the vehicle can hold at that speed. */
  turnRadius(speed) {
    const v = Math.abs(speed === undefined ? this.speed : speed);
    const lock = this.controller && this.controller.tune ? this.controller.tune.steerLock : 0.6;
    const wb = this.def.dims.wheelbase || this.def.dims.length * 0.6;
    const minR = wb / Math.tan(lock);
    const mu = this.controller && this.controller.tune ? this.controller.tune.mu : 0.85;
    return Math.max(minR, (v * v) / (mu * 14.7));
  }

  /** predict(t, out) → where the vehicle will be in t seconds at its current velocity. */
  predict(t, out) {
    return out.copy(this.velocity).multiplyScalar(t).add(this.pos);
  }

  /** isDrivable() → can be driven away right now */
  isDrivable() {
    return this.alive && !this.wrecked && this.engineHealth > 0 && !this.flooded && this._upY > 0.5;
  }

  /**
   * groundBelow(maxDist=2) → distance from the model origin down to the ground or an obstacle
   * (own body excluded); Infinity when nothing is within maxDist. Negative = origin is below it.
   */
  groundBelow(maxDist = 2) {
    const physics = G.physics;
    _v.set(this.pos.x, this.pos.y + 0.8, this.pos.z);
    probeOpts.excludeBody = this.body;
    const hit = physics.raycast(_v, DOWN, maxDist + 0.8, probeOpts);
    probeOpts.excludeBody = null;
    return hit ? hit.distance - 0.8 : Infinity;
  }

  /** seatsFree() → number of unoccupied seats. */
  seatsFree() {
    let n = 0;
    for (let i = 0; i < this.seats.length; i++) if (!this.seats[i].occupant) n++;
    return n;
  }

  /** seatOf(entity) → seat index of an occupant, or -1. */
  seatOf(entity) {
    for (let i = 0; i < this.seats.length; i++) if (this.seats[i].occupant === entity) return i;
    return -1;
  }

  /** freeSeat(passengerOnly) → index of a free seat (driver seat first unless passengerOnly), or -1 */
  freeSeat(passengerOnly) {
    for (let i = passengerOnly ? 1 : 0; i < this.seats.length; i++) if (!this.seats[i].occupant) return i;
    return -1;
  }

  /** occupants(out?) → array of every entity on board. */
  occupants(out) {
    const res = out || [];
    res.length = 0;
    for (let i = 0; i < this.seats.length; i++) if (this.seats[i].occupant) res.push(this.seats[i].occupant);
    return res;
  }

  // ---- controls ---------------------------------------------------------------------------------

  /**
   * setControls({throttle, brake, steer, handbrake, boost, pitch, roll, yaw, lift}) — merges
   * into `controls`. throttle 0..1 (negative = explicit reverse), brake 0..1, steer −1..1
   * (+1 = right), aircraft axes −1..1 (pitch +1 = nose up, lift +1 = up). The only control
   * entry for drivers (player, AI).
   */
  setControls(c) {
    if (!c) return;
    const k = this.controls;
    if (c.throttle !== undefined) k.throttle = c.throttle === c.throttle ? clamp(c.throttle, -1, 1) : 0;
    if (c.brake !== undefined) k.brake = c.brake === c.brake ? clamp01(c.brake) : 0;
    if (c.steer !== undefined) k.steer = c.steer === c.steer ? clamp(c.steer, -1, 1) : 0;
    if (c.handbrake !== undefined) k.handbrake = !!c.handbrake;
    if (c.boost !== undefined) k.boost = !!c.boost;
    if (c.pitch !== undefined) k.pitch = c.pitch === c.pitch ? clamp(c.pitch, -1, 1) : 0;
    if (c.roll !== undefined) k.roll = c.roll === c.roll ? clamp(c.roll, -1, 1) : 0;
    if (c.yaw !== undefined) k.yaw = c.yaw === c.yaw ? clamp(c.yaw, -1, 1) : 0;
    if (c.lift !== undefined) k.lift = c.lift === c.lift ? clamp(c.lift, -1, 1) : 0;
    if (k.throttle !== 0 || k.brake > 0 || k.steer !== 0 || k.lift !== 0) {
      this._engineIdle = 0;
      if (!this.engineOn && this.canRunEngine()) this.engineOn = true;
      this.parked = false;
    }
    const ctl = this.controller;
    if (ctl.setControls) ctl.setControls(k);
  }

  /** clearControls() — releases every input (called when the driver leaves). */
  clearControls() {
    const k = this.controls;
    k.throttle = k.brake = k.steer = k.pitch = k.roll = k.yaw = k.lift = 0;
    k.handbrake = k.boost = false;
    const ctl = this.controller;
    if (ctl.setControls) ctl.setControls(k);
  }

  /** canRunEngine() → engine can be started (not wrecked / flooded / dead) */
  canRunEngine() {
    return !this.wrecked && !this.flooded && this.engineHealth > 0;
  }

  /** setEngine(on) — starts / stops the engine (audio, lights auto mode). */
  setEngine(on) {
    const want = !!on && this.canRunEngine();
    if (want === this.engineOn) return;
    this.engineOn = want;
    this._engineIdle = 0;
  }

  // ---- modes -------------------------------------------------------------------------------------

  /**
   * setMode('physics' | 'rail' | 'frozen') — 'physics': dynamic body driven by the class
   * controller; 'rail': kinematic body moved with setRailTransform (cheap far traffic; switches
   * back to physics with its velocity near the player or on impact); 'frozen': fixed body.
   */
  setMode(mode) {
    if (mode !== 'physics' && mode !== 'rail' && mode !== 'frozen') return;
    if (mode === this.mode || !this.body) return;
    if (this.suspended) this._setSuspended(false);
    const prev = this.mode;
    const T = G.physics.RAPIER.RigidBodyType;
    this.mode = mode;
    this._autoFrozen = false;
    if (mode === 'rail') {
      this._railT = G.time.game;
      this._railStart = G.time.game;
      this._railYaw = this.yaw;
      this._railYawRate = 0;
      this._railSpeed = prev === 'physics' ? this.speed : 0;
      this._hold = false;
    }
    this.body.setBodyType(mode === 'physics' ? T.Dynamic : mode === 'rail' ? T.KinematicPositionBased : T.Fixed, true);
    if (mode === 'physics') {
      // keep moving seamlessly (rail → physics)
      if (prev === 'rail') {
        _t.x = this.velocity.x;
        _t.y = 0;
        _t.z = this.velocity.z;
        this.body.setLinvel(_t, true);
        _t.x = 0;
        _t.y = this._railYawRate;
        _t.z = 0;
        this.body.setAngvel(_t, true);
      }
      this.body.wakeUp();
    } else {
      if (mode === 'frozen') {
        this.velocity.set(0, 0, 0);
        this.speed = 0;
      }
    }
    const ctl = this.controller;
    if (ctl.onMode) ctl.onMode(mode, prev);
  }

  /** internal: rail / auto-frozen → physics, keeping the motion */
  _promote(hold) {
    if (this.mode === 'physics' || !this.body) return;
    if (this.mode === 'frozen' && !this._autoFrozen) return;
    this.setMode('physics');
    if (hold) this._hold = true;
  }

  /** internal: takes the body out of / back into the simulation (see `suspended`) */
  _setSuspended(on) {
    if (on === this.suspended || !this.body) return;
    this.suspended = on;
    this.body.setEnabled(!on);
    if (on) {
      this.speed = 0;
      this.velocity.set(0, 0, 0);
    } else this.body.wakeUp();
  }

  /**
   * setRailTransform(x, y, z, yaw, speed) → true when applied. Moves a 'rail' vehicle (a
   * physics vehicle is switched to rail unless it was promoted to physics near the player /
   * by an impact — then this returns false and the caller should drive it with setControls).
   * `y` NaN → ground height. `speed` (m/s) spins the wheels and is kept for the hand-over.
   */
  setRailTransform(x, y, z, yaw, speed) {
    if (!this.body || this.wrecked) return false;
    if (this.mode === 'physics' && this._hold) return false;
    if (this.mode !== 'rail') this.setMode('rail');
    const now = G.time.game;
    if (!Number.isFinite(y)) y = groundHeight(x, z, this.pos.y);
    const dt = now - this._railT;
    if (dt > 1e-4 && dt < 1) {
      let dy = yaw - this._railYaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this._railYawRate = damp(this._railYawRate, dy / dt, 10, dt);
    }
    this._railT = now;
    this._railYaw = yaw;
    _t.x = x;
    _t.y = y;
    _t.z = z;
    this.body.setNextKinematicTranslation(_t);
    this.body.setNextKinematicRotation(yawQuat(yaw, _r));
    this._railSpeed = speed || 0;
    this.speed = this._railSpeed;
    this.velocity.set(Math.sin(yaw) * this.speed, 0, Math.cos(yaw) * this.speed);
    if (this.speed !== 0) {
      this.parked = false;
      if (!this.engineOn && this.canRunEngine()) this.engineOn = true;
      this._engineIdle = 0;
    }
    return true;
  }

  /** setTransform(x, y, z, yaw) — teleports the vehicle (keeps the mode, clears velocities). */
  setTransform(x, y, z, yaw) {
    if (!this.body) return;
    this._spawnT = G.time.game;
    if (!Number.isFinite(y)) y = groundHeight(x, z, this.pos.y) + 0.05;
    _t.x = x;
    _t.y = y;
    _t.z = z;
    this.body.setTranslation(_t, true);
    if (yaw !== undefined && yaw === yaw) this.body.setRotation(yawQuat(yaw, _r), true);
    if (this.mode === 'physics') {
      _t.x = _t.y = _t.z = 0;
      this.body.setLinvel(_t, true);
      this.body.setAngvel(_t, true);
    }
    G.physics.syncBinding(this.body);
    this._readBack();
    this._syncVisual();
    const ctl = this.controller;
    if (ctl.onMode) ctl.onMode(this.mode, this.mode);
  }

  // ---- occupants ---------------------------------------------------------------------------------

  /**
   * enter(entity, seatIndex?, {instant}) → true when the entity was seated (`seatOf(entity)`
   * gives the seat actually used — the next free one when the requested seat is taken).
   * Parents `entity.character.group` at the seat, sets its drive / sit / ride pose and animates
   * the door. Seat 0 = driver (starts the engine).
   */
  enter(entity, seatIndex, opts) {
    if (!entity || this.wrecked || !this.alive) return false;
    if (this.seatOf(entity) >= 0) return true;
    let idx = seatIndex === undefined || seatIndex === null ? 0 : seatIndex | 0;
    if (!this.seats[idx] || this.seats[idx].occupant) {
      idx = -1;
      for (let i = 0; i < this.seats.length; i++) {
        if (!this.seats[i].occupant) {
          idx = i;
          break;
        }
      }
    }
    if (idx < 0) return false;
    const instant = !!(opts && opts.instant);
    const seat = this.seats[idx];
    seat.occupant = entity;
    if (idx === 0) this.driver = entity;
    else this.passengers.push(entity);
    const ch = entity.character;
    if (ch && ch.group) {
      this.model.group.add(ch.group);
      ch.group.position.copy(seat.pos);
      ch.group.rotation.set(0, 0, 0);
      ch.group.visible = true;
      const ride = isTwoWheeler(this.def) || !!this.def.flags.ride;
      try {
        ch.setState(ride ? 'ride' : idx === 0 ? 'drive' : 'sit', { fade: instant ? 0 : 0.2 });
      } catch (_) {
        /* character problem */
      }
    }
    if (!instant) this.openDoor(seat.door, 0.45);
    if (idx === 0) {
      this.parked = false;
      if (this.body && this.mode === 'physics') this.body.wakeUp();
      if (this.mode === 'frozen' && this._autoFrozen) this._promote(false);
      if (this.canRunEngine() && !this.engineOn) {
        this.engineOn = true;
        if (!instant && !this.def.flags.silent) playSound('engine_start', this.pos, 0.8);
      }
      this._engineIdle = 0;
      if (entity === G.player) this._onPlayerDriver(true);
    }
    const ctl = this.controller;
    if (ctl.onEnter) ctl.onEnter(entity, idx);
    return true;
  }

  /**
   * exit(entity, {eject, instant}) → Vector3 (new) where the entity should stand, or null when
   * it was not on board. Frees the seat, animates the door and re-parents the character group.
   */
  exit(entity, opts) {
    const idx = this.seatOf(entity);
    if (idx < 0) return null;
    const seat = this.seats[idx];
    const instant = !!(opts && (opts.instant || opts.eject));
    seat.occupant = null;
    if (idx === 0) {
      this.driver = null;
      this.clearControls();
      if (this.hornOn) this.horn(false);
      if (entity === G.player) this._onPlayerDriver(false);
    } else {
      const i = this.passengers.indexOf(entity);
      if (i >= 0) this.passengers.splice(i, 1);
    }
    const out = this.exitPoint(idx, new THREE.Vector3());
    const ch = entity.character;
    if (ch && ch.group) {
      (G.scene || this.model.group.parent).add(ch.group);
      ch.group.position.copy(out);
      ch.group.rotation.set(0, this.yaw, 0);
      if (ch.setParams) ch.setParams({ turn: 0, lean: 0 });
    }
    if (!instant) this.openDoor(seat.door, 0.35);
    if (opts && opts.eject) out.y += 0.3;
    const ctl = this.controller;
    if (ctl.onExit) ctl.onExit(entity, idx);
    return out;
  }

  /** exitPoint(seatIndex, out) → a free standing spot next to the seat's door (world space). */
  exitPoint(seatIndex, out) {
    const d = this.def.dims;
    const seat = this.seats[seatIndex] || this.seats[0];
    // RHD: the driver sits at x < 0 (the vehicle's right) and gets out on that side
    const side = seat.pos.x > 0.05 ? 1 : seat.pos.x < -0.05 ? -1 : -1;
    const sx = d.width / 2 + (isTwoWheeler(this.def) ? 0.55 : 0.7);
    const sz = Math.max(-d.length / 2, Math.min(d.length / 2, seat.pos.z));
    const c = EXIT_CANDIDATES;
    c[0] = side * sx; c[1] = sz;
    c[2] = side * sx; c[3] = sz - 1.3;
    c[4] = -side * sx; c[5] = sz;
    c[6] = side * sx; c[7] = sz + 1.2;
    c[8] = -side * sx; c[9] = sz - 1.3;
    c[10] = 0; c[11] = -d.length / 2 - 0.9;
    c[12] = 0; c[13] = d.length / 2 + 0.9;
    const physics = G.physics;
    const opts = EXIT_OPTS;
    opts.excludeBody = this.body;
    for (let i = 0; i < c.length; i += 2) {
      _v.set(c[i], 0, c[i + 1]).applyQuaternion(this.quat);
      _v.x += this.pos.x;
      _v.z += this.pos.z;
      _v.y = this.pos.y + Math.max(1.6, d.height * 0.6);
      const hit = physics.raycast(_v, DOWN, 6 + d.height, opts);
      const gy = hit ? hit.point.y : this.pos.y;
      if (hit && gy > this.pos.y + 1.0) continue; // something tall is in the way
      if (G.world && G.world.isWater && G.world.isWater(_v.x, _v.z) && !this.inWater) continue;
      _v2.set(_v.x, gy + 1.0, _v.z);
      let blocked = false;
      physics.overlapSphere(_v2, 0.32, () => {
        blocked = true;
        return false;
      }, opts);
      if (blocked) continue;
      opts.excludeBody = null;
      return out.set(_v.x, gy, _v.z);
    }
    opts.excludeBody = null;
    // nowhere free: on the roof
    return out.set(this.pos.x, this.pos.y + d.height + 0.1, this.pos.z);
  }

  /** openDoor(doorIndex, holdSeconds) — swings a door open, holds, closes it again. */
  openDoor(i, hold) {
    const d = this._doors[i];
    if (!d) return;
    d.target = 1;
    d.hold = hold === undefined ? 0.5 : hold;
    if (d.t < 0.05) playSound('door_open', this.pos, 0.5);
  }

  /** internal: player became / stopped being the driver */
  _onPlayerDriver(on) {
    const body = this.body;
    if (body && body.enableCcd) body.enableCcd(on || this.def.maxSpeed > 40);
    const radio = G.radio;
    if (radio && typeof radio.setStation === 'function' && !radio.handlesVehicles && !this.def.flags.silent) {
      try {
        if (on) {
          if (this.radioStation >= 0) radio.setStation(this.radioStation);
        } else {
          this.radioStation = typeof radio.index === 'number' ? radio.index : -1;
          radio.setStation(null);
        }
      } catch (_) {
        /* radio problem */
      }
    }
    if (!on && G.renderer && G.renderer.post) G.renderer.post.set('speedLines', 0);
    if (on) this.persistent = this.persistent || false;
  }

  // ---- damage -------------------------------------------------------------------------------------

  /**
   * takeDamage(amount, info) → damage actually applied (§11). Bullets pop tyres / break glass
   * near `info.point`, collisions deform the hit zone (`info.zone` or from the point), armoured
   * vehicles take a fraction. Low health → engine fire → explosion after a few seconds.
   */
  takeDamage(amount, info) {
    return applyDamage(this, amount, info);
  }

  /** damageZone(zone, amount) — adds visual + structural damage to one zone (0..1 of max). */
  damageZone(zone, amount) {
    addZoneDamage(this, zone, amount);
  }

  /** repair() — full health, fire out, tyres + body + glass repaired (also revives a wreck). */
  repair() {
    putOutFire(this);
    disposeConditionFx(this);
    this.health = this.maxHealth;
    this.engineHealth = 100;
    this.wrecked = false;
    this.flooded = false;
    this._wreckTimer = 0;
    this._wreckBurn = 0;
    this._lightBits = -1;
    for (const k in this.zoneDamage) this.zoneDamage[k] = 0;
    try {
      this.model.setDamage('all', 0);
      if (this.model.breakGlass) this.model.breakGlass('all', 0);
      if (this.model.repairTires) this.model.repairTires();
    } catch (_) {
      /* model problem */
    }
    const ctl = this.controller;
    if (ctl.repairTires) ctl.repairTires();
  }

  /** ignite(info?) — sets the engine on fire; it explodes a few seconds later. */
  ignite(info) {
    startFire(this, info || null);
  }

  /** extinguish() — puts the fire out (the vehicle keeps its damage; a wreck stops burning). */
  extinguish() {
    putOutFire(this);
    if (this.wrecked) {
      this._wreckBurn = Math.min(this._wreckBurn, 0);
      this.onFire = false;
    } else if (this.health < this.maxHealth * 0.16) this.health = this.maxHealth * 0.16;
  }

  /** explode(info) — destroys the vehicle: occupants are thrown out and hurt, a burnt wreck stays. */
  explode(info) {
    explodeVehicle(this, info || null);
  }

  /** popTire(i) — flat tyre (model + physics). */
  popTire(i) {
    const w = this.model.wheels[i];
    if (!w) return;
    try {
      this.model.popTire(i);
    } catch (_) {
      /* model problem */
    }
    w.popped = true;
    const ctl = this.controller;
    if (ctl.popTire) ctl.popTire(i);
    if (this._nearCam) playSound('glass_break', this.pos, 0.25, 0.5);
  }

  /** flip() — rights an overturned vehicle (ひっくり返す). */
  flip() {
    if (!this.body || this.wrecked) return false;
    if (this.mode !== 'physics') this.setMode('physics');
    this._flipping = 1.6;
    this._flipT = 0;
    this.body.wakeUp();
    return true;
  }

  /** push(dirVector3, strength=1) — shoves the vehicle along `dir` (押す, ~1.2 m/s for a car). */
  push(dir, strength) {
    if (!this.body || this.mode !== 'physics') return;
    const s = (strength === undefined ? 1 : strength) * Math.min(1.6, 1500 / Math.max(300, this.def.mass)) * 1.2;
    const len = Math.hypot(dir.x, dir.z) || 1;
    let dx = dir.x / len;
    let dz = dir.z / len;
    if (this.model.wheels.length > 0) {
      // a car rolls along its wheels: a push mostly along the body becomes a roll, a push from
      // the side shoves it sideways (the controller lowers the tyre grip for that moment)
      const f = this.forward(_v2);
      const fx = f.x;
      const fz = f.z;
      const d = dx * fx + dz * fz;
      if (Math.abs(d) > 0.35) {
        const sg = d > 0 ? 1 : -1;
        dx = fx * sg;
        dz = fz * sg;
      }
    }
    _t.x = dx * s * this.def.mass;
    _t.y = 0.05 * this.def.mass;
    _t.z = dz * s * this.def.mass;
    this.body.wakeUp();
    this.body.applyImpulse(_t, true);
    const ctl = this.controller;
    if (ctl.onPush) ctl.onPush();
  }

  // ---- lights / horn / siren / alarm ---------------------------------------------------------------

  /** horn(on) — sound + 'honk' stimulus. */
  horn(on) {
    on = !!on && !this.wrecked;
    if (on === this.hornOn) return;
    this.hornOn = on;
    if (on) {
      const c = this.def.class;
      const name = c === 'truck' || c === 'bus' ? 'horn_truck' : c === 'bike' || c === 'bicycle' ? 'horn_bike' : 'horn';
      this._hornSound = playSound(name, this.pos, 0.9, c === 'car' && this.def.flags.kei ? 1.25 : 1, true);
      emitStimulus('honk', this.pos, 35, 0.45, this.driver || this);
    } else {
      this._hornSound = stopSound(this._hornSound, 0.08);
      this._hornT = 0;
    }
  }

  /** honk(seconds=0.4) — short horn blast (AI helper; released automatically). */
  honk(seconds) {
    this.horn(true);
    this._hornT = seconds > 0 ? seconds : 0.4;
  }

  /** siren(on) — emergency vehicles only (lights + loop sound + 'siren' stimulus). */
  siren(on) {
    on = !!on && !!this.def.flags.siren && !this.wrecked;
    if (on === this.sirenOn) return;
    this.sirenOn = on;
    if (on) {
      this._sirenSound = playSound('siren', this.pos, 0.85, 1, true);
      this._sirenPulse = 0;
    } else {
      this._sirenSound = stopSound(this._sirenSound, 0.3);
      try {
        this.model.setLights({ siren: false });
      } catch (_) {
        /* ignore */
      }
    }
  }

  /** setLights('auto' | 'on' | 'off' | bool) — headlights; 'auto' = on at night / bad weather while the engine runs. */
  setLights(mode) {
    this.lightsMode = mode === true ? 'on' : mode === false ? 'off' : mode === 'on' || mode === 'off' ? mode : 'auto';
  }

  /** setIndicator(dir) — -1 / 'left', 1 / 'right', 2 / 'hazard', 0 / null off. */
  setIndicator(dir) {
    this.indicator = dir === 'left' || dir === -1 ? -1 : dir === 'right' || dir === 1 ? 1 : dir === 'hazard' || dir === 2 ? 2 : 0;
  }

  /** triggerAlarm(by) — alarm sound + hazard lights + 'alarm' stimuli for ~20 s. */
  triggerAlarm(by) {
    if (this.wrecked) return;
    this._alarmBy = by || null;
    this._alarmT = 20;
    if (this.alarmActive) return;
    this.alarmActive = true;
    this._alarmPulse = 0;
    this._alarmSound = playSound('alarm', this.pos, 0.8, 1, true);
  }

  /** stopAlarm() */
  stopAlarm() {
    this.alarmActive = false;
    this._alarmT = 0;
    this._alarmSound = stopSound(this._alarmSound, 0.2);
  }

  /**
   * breakIn(by) — forces a locked vehicle open (side window smashed, alarm when armed,
   * 'theft' stimulus, crime report for the player).
   */
  breakIn(by) {
    if (!this.locked) return true;
    this.locked = false;
    try {
      if (this.model.breakGlass) this.model.breakGlass(this.seats[0] && this.seats[0].pos.x > 0 ? 'left' : 'right', 2);
    } catch (_) {
      /* ignore */
    }
    playSound('glass_break', this.pos, 0.9);
    burst2('glass', this.pos, 10);
    emitStimulus('theft', this.pos, 25, 0.6, by || null);
    if (this.alarm) this.triggerAlarm(by);
    if (by && by === G.player && G.police && G.police.reportCrime) {
      try {
        G.police.reportCrime('vehicleTheft', this.pos, { severity: 1, instigator: by });
      } catch (_) {
        /* ignore */
      }
    }
    return true;
  }

  // ---- interactions (§12) ------------------------------------------------------------------------

  /**
   * getInteractions(player) → [{id, label, icon, priority, hold, enabled, action(player)}]:
   * 乗る / 助手席に乗る / 奪う / こじ開ける / 押す / ひっくり返す / 修理 (reused array).
   */
  getInteractions(player) {
    if (!player || player.vehicle || (player.state && player.state !== 'foot')) return NO_INTERACTIONS;
    const out = this._ia;
    out.length = 0;
    const I = this._interactions || (this._interactions = makeInteractions(this));
    const upright = this._upY > 0.5;
    if (!this.wrecked && upright) {
      const driver = this.driver;
      if (!driver) {
        if (this.locked) out.push(I.breakIn);
        else out.push(I.enter);
      } else if (driver !== player && driver.type !== 'player') {
        out.push(I.jack);
      }
      // ride along: only when someone else drives (an empty car is simply entered)
      if (driver && !this.locked && this.seats.length > 1 && this.freeSeat(true) > 0 && !isTwoWheeler(this.def)) out.push(I.passenger);
      const damaged = this.health < this.maxHealth * 0.9 || this.engineHealth < 80 || hasPopped(this);
      if (damaged && !this.driver && !this.onFire) out.push(I.repair);
    }
    if (!upright && !this.wrecked && this.def.mass <= 8000 && !this.driver) out.push(I.flip);
    // push: wrecks and dead vehicles (a tap on a healthy one enters it)
    const stuck = this.wrecked || this.flooded || this.engineHealth <= 0;
    if (stuck && !this.driver && this.def.mass <= 4000 && this.mode !== 'frozen' && upright) out.push(I.push);
    I.enter.icon = this.inputContext === 'bike' ? 'bike' : this.inputContext === 'boat' ? 'boat' : this.inputContext === 'heli' ? 'heli' : this.inputContext === 'plane' ? 'plane' : 'car';
    return out;
  }

  /** onTap(hit) → true when consumed: tapping the vehicle you drive honks. */
  onTap() {
    if (G.player && G.player.vehicle === this && this.driver === G.player) {
      this.honk(0.3);
      return true;
    }
    return false;
  }

  // ---- internal (manager) ------------------------------------------------------------------------

  _readBack() {
    const body = this.body;
    if (!body) return;
    const t = body.translation(_bt);
    const r = body.rotation(_br);
    this.pos.set(t.x, t.y, t.z);
    this.quat.set(r.x, r.y, r.z, r.w);
    const fx = 2 * (r.x * r.z + r.w * r.y);
    const fy = 2 * (r.y * r.z - r.w * r.x);
    const fz = 1 - 2 * (r.x * r.x + r.y * r.y);
    this.yaw = Math.atan2(fx, fz);
    if (this.mode === 'physics' && !this.suspended) {
      const v = body.linvel(_bv);
      this.velocity.set(v.x, v.y, v.z);
      this.speed = v.x * fx + v.y * fy + v.z * fz;
    }
    qUp(r, _up);
    this._upY = _up.y;
    this.upsideDown = _up.y < 0.1;
    const world = G.world;
    if (world && world.waterLevelAt) {
      const wl = world.waterLevelAt(t.x, t.z);
      this.inWater = wl > t.y + 0.25;
    } else this.inWater = false;
  }

  /** model.group = interpolated body transform (proxy) ∘ visual offset (lean / wheelie) */
  _syncVisual() {
    const g = this.model.group;
    const p = this._proxy;
    const vis = this.visual;
    if (vis.roll === 0 && vis.pitch === 0 && vis.lift === 0) {
      g.position.copy(p.position);
      g.quaternion.copy(p.quaternion);
      return;
    }
    // pitch about the lateral axis through (0, 0, pivotZ), roll about the forward axis at y = 0
    _q.setFromAxisAngle(AXIS_X, -vis.pitch);
    _q2.setFromAxisAngle(AXIS_Z, vis.roll);
    _v.set(0, 0, vis.pivotZ);
    _v2.copy(_v).applyQuaternion(_q);
    _v.sub(_v2); // pivot offset in body space
    _v.y += vis.lift;
    _v.applyQuaternion(p.quaternion);
    g.position.copy(p.position).add(_v);
    g.quaternion.copy(p.quaternion).multiply(_q).multiply(_q2);
  }

  _updateDoors(dt) {
    const ds = this._doors;
    for (let i = 0; i < ds.length; i++) {
      const d = ds[i];
      if (d.target === 0 && d.t === 0) continue;
      if (d.target === 1) {
        d.t = Math.min(1, d.t + dt * 3.2);
        if (d.t >= 1) {
          d.hold -= dt;
          if (d.hold <= 0) d.target = 0;
        }
      } else {
        d.t = Math.max(0, d.t - dt * 2.8);
        if (d.t === 0) playSound('door_close', this.pos, 0.5);
      }
      try {
        d.door.open = d.t * d.t * (3 - 2 * d.t);
      } catch (_) {
        /* ignore */
      }
    }
  }

  _updateLights(dt) {
    const model = this.model;
    const L = lightState;
    const ctl = this.controller;
    const alive = !this.wrecked;
    const running = alive && this.engineOn;
    L.head = alive && (this.lightsMode === 'on' || (this.lightsMode === 'auto' && running && (env.dark || env.rainy)));
    L.tail = L.head;
    const braking = ctl.braking !== undefined ? !!ctl.braking : this.controls.brake > 0.05 && this.speed > 0.4;
    L.brake = running && braking;
    L.reverse = running && (ctl.reversing !== undefined ? !!ctl.reversing : this.speed < -0.4 && !!this.driver);
    let ind = this.indicator;
    if (this.alarmActive || (alive && !running && !!this.driver) || (this.flooded && !this.wrecked)) ind = 2;
    L.interior = alive && env.dark && this._doorsOpen();
    let bits = (L.head ? 1 : 0) | (L.brake ? 2 : 0) | (L.reverse ? 4 : 0) | (L.interior ? 8 : 0) | (ind === -1 ? 16 : ind === 1 ? 32 : ind === 2 ? 48 : 0) | (this.sirenOn ? 64 : 0);
    const blinking = ind !== 0 || this.sirenOn;
    if (bits === this._lightBits && !blinking) return;
    this._lightBits = bits;
    if (ind !== 0) this._indPhase += dt * 1.5;
    if (this.sirenOn) this._sirenPhase += dt * 2.6;
    L.indL = ind === -1 || ind === 2 ? this._indPhase + 0.001 : false;
    L.indR = ind === 1 || ind === 2 ? this._indPhase + 0.001 : false;
    L.siren = this.sirenOn ? this._sirenPhase + 0.001 : false;
    try {
      model.setLights(L);
    } catch (_) {
      /* model without lights */
    }
  }

  _doorsOpen() {
    const ds = this._doors;
    for (let i = 0; i < ds.length; i++) if (ds[i].t > 0.05) return true;
    return false;
  }

  _updateAudio(dt) {
    if (this._hornT > 0) {
      this._hornT -= dt;
      if (this._hornT <= 0) this.horn(false);
    }
    if (this._hornSound && this._hornSound.setPos) this._hornSound.setPos(this.pos);
    if (this.sirenOn) {
      if (this._sirenSound && this._sirenSound.setPos) this._sirenSound.setPos(this.pos);
      this._sirenPulse -= dt;
      if (this._sirenPulse <= 0) {
        this._sirenPulse = 1.5;
        emitStimulus('siren', this.pos, 70, 0.7, this.driver || this);
      }
    }
    if (this._alarmSound && this._alarmSound.setPos) this._alarmSound.setPos(this.pos);
    const es = this.engineSound;
    if (es) {
      const ctl = this.controller;
      const rpm = ctl.rpm !== undefined ? ctl.rpm : clamp01(0.15 + (Math.abs(this.speed) / Math.max(1, this.def.maxSpeed)) * 0.85);
      engineState.rpm = rpm;
      engineState.rpmAbs = ctl.rpmAbs !== undefined ? ctl.rpmAbs : rpm * 6000;
      engineState.load = ctl.load !== undefined ? ctl.load : clamp01(Math.abs(this.controls.throttle));
      engineState.speed = this.speed;
      engineState.gear = ctl.gear !== undefined ? ctl.gear : 1;
      engineState.throttle = this.controls.throttle;
      engineState.boost = !!ctl.boosting;
      engineState.damage = 1 - this.engineHealth / 100;
      try {
        es.update(engineState);
        if (es.setPos) es.setPos(this.pos);
      } catch (_) {
        /* audio problem */
      }
    }
  }

  _updateTelemetry() {
    const t = this.telemetry;
    const ctl = this.controller;
    t.speed = this.speed;
    t.kmh = Math.abs(this.speed) * KMH;
    const gi = ctl.gear !== undefined ? ctl.gear : this.speed < -0.3 ? -1 : Math.abs(this.speed) < 0.3 ? 0 : 1;
    t.gearIndex = gi;
    t.gear = gi < 0 ? 'R' : gi === 0 ? 'N' : GEAR_NAMES[Math.min(gi, 12)];
    t.rpm = ctl.rpm !== undefined ? ctl.rpm : 0;
    t.rpmAbs = ctl.rpmAbs !== undefined ? ctl.rpmAbs : 0;
    t.throttle = this.controls.throttle;
    t.boost = ctl.boost !== undefined ? ctl.boost : 0;
    t.boosting = !!ctl.boosting;
    t.health = this.health / this.maxHealth;
    t.engine = this.engineHealth / 100;
    t.altitude = this.pos.y;
    const gy = G.world && G.world.heightAt ? G.world.heightAt(this.pos.x, this.pos.z) : 0;
    t.agl = this.pos.y - Math.max(Number.isFinite(gy) ? gy : 0, 0);
    let h = (-this.yaw * 180) / Math.PI + 180; // yaw 0 faces +Z (south) → heading 180
    h %= 360;
    t.heading = h < 0 ? h + 360 : h;
    t.drift = ctl.slip !== undefined ? ctl.slip : this.slipAngle;
    t.airborne = ctl.airborne !== undefined ? !!ctl.airborne : !this.grounded;
  }
}

const GEAR_NAMES = ['N', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const EXIT_CANDIDATES = new Float32Array(14);
const EXIT_OPTS = { excludeBody: null, groups: GB.TERRAIN | GB.STATIC | GB.VEHICLE | GB.PROP };
const engineState = { rpm: 0, rpmAbs: 0, load: 0, speed: 0, gear: 1, throttle: 0, boost: false, damage: 0 };

function burst2(preset, pos, count) {
  const p = G.particles;
  if (p && p.emit) {
    try {
      p.emit(preset, pos, { count });
    } catch (_) {
      /* ignore */
    }
  }
}

function hasPopped(v) {
  const w = v.model.wheels;
  for (let i = 0; i < w.length; i++) if (w[i].popped) return true;
  return false;
}

function makeInteractions(v) {
  const enterAs = (p, seat, passenger) => {
    if (p && typeof p.enterVehicle === 'function') p.enterVehicle(v, seat, passenger ? { passenger: true } : undefined);
  };
  return {
    enter: { id: 'enter', label: '乗る', icon: 'car', priority: 6, hold: 0, enabled: true, action: (p) => enterAs(p, 0, false) },
    passenger: {
      id: 'passenger', label: '助手席に乗る', icon: 'enter', priority: 3, hold: 0, enabled: true,
      action: (p) => enterAs(p, Math.max(1, v.freeSeat(true)), true),
    },
    jack: {
      id: 'jack', label: '奪う', icon: 'person', priority: 6, hold: 0, enabled: true,
      action: (p) => {
        if (v.locked) v.breakIn(p);
        emitStimulus('theft', v.pos, 30, 0.8, p);
        enterAs(p, 0, false);
      },
    },
    breakIn: {
      id: 'breakIn', label: 'こじ開ける', icon: 'lock', priority: 5, hold: 0.9, enabled: true,
      action: (p) => {
        v.breakIn(p);
        enterAs(p, 0, false);
      },
    },
    push: {
      id: 'push', label: '押す', icon: 'arrow_up', priority: 1, hold: 0, enabled: true,
      action: (p) => {
        if (!p || !p.pos) return;
        _v.set(v.pos.x - p.pos.x, 0, v.pos.z - p.pos.z);
        v.push(_v, 1);
        emitStimulus('nudge', v.pos, 10, 0.2, p);
      },
    },
    flip: {
      id: 'flip', label: 'ひっくり返す', icon: 'rotate_left', priority: 7, hold: 0.6, enabled: true,
      action: () => v.flip(),
    },
    repair: {
      id: 'repair', label: '修理', icon: 'wrench', priority: 2, hold: 2, enabled: true,
      action: () => {
        // roadside fix: tyres, engine running again, body patched up (not a full restoration)
        if (v.wrecked) return;
        const keep = Object.assign({}, v.zoneDamage);
        const hp = Math.max(v.health, v.maxHealth * 0.75);
        v.repair();
        v.health = hp;
        for (const k in keep) if (keep[k] > 0.2) v.damageZone(k, keep[k] * 0.5);
        playSound('ui_buy', v.pos, 0.6);
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------
// manager

let promoteTimer = 0;
let soundTimer = 0;
let stepMs = 0;
let updMs = 0;
const ENGINE_SOUNDS = 6;
const _cands = [];

function capForQuality() {
  const lvl = G.quality && G.quality.level;
  return lvl === 'low' ? 36 : lvl === 'medium' ? 56 : lvl === 'ultra' ? 110 : 80;
}

function computeEnv() {
  const h = G.time.hour;
  env.dark = h >= 18.25 || h < 5.75;
  const w = G.weather;
  env.rainy = !!w && ((w.rainIntensity || 0) > 0.35 || (w.fogDensity || 0) > 0.45 || (w.snowIntensity || 0) > 0.4);
}

function manageEngineSounds() {
  const lp = viewPos();
  _cands.length = 0;
  const pv = G.player && G.player.vehicle;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    const run = v.engineOn && !v.wrecked && !v.def.flags.silent && v.def.engine !== 'none' && !v.suspended;
    const d2 = run ? v.pos.distanceToSquared(lp) : Infinity;
    v._sndD2 = v === pv && run ? -1 : d2;
    if (run && d2 < 75 * 75) _cands.push(v);
  }
  _cands.sort(bySndDist);
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    const want = _cands.indexOf(v);
    if (want >= 0 && want < ENGINE_SOUNDS) {
      if (!v.engineSound && G.audio && typeof G.audio.engine === 'function') {
        try {
          v.engineSound = G.audio.engine(v.def.engine || v.def.class) || null;
        } catch (_) {
          v.engineSound = null;
        }
      }
    } else if (v.engineSound) {
      try {
        v.engineSound.stop();
      } catch (_) {
        /* ignore */
      }
      v.engineSound = null;
    }
  }
  _cands.length = 0;
}

function bySndDist(a, b) {
  return a._sndD2 - b._sndD2;
}

function evictOne() {
  const pp = G.player ? G.player.pos : null;
  let best = null;
  let bestD = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v.persistent || v.driver || v.passengers.length || (G.player && G.player.vehicle === v)) continue;
    const d = pp ? v.pos.distanceToSquared(pp) : 0;
    if (d < 40 * 40) continue;
    if (d > bestD) {
      bestD = d;
      best = v;
    }
  }
  if (best) vehicles.despawn(best);
  return !!best;
}

export const vehicles = registerSystem({
  name: 'vehicles',
  order: 62,

  /** every spawned vehicle (do not mutate) */
  list,
  /** vehicle definitions by id / id list */
  defs: VEHICLE_DEFS,
  ids: VEHICLE_IDS,
  Vehicle,

  /** wrecks stay this long (s) before they despawn (once the player is > 90 m away) */
  wreckLifetime: 180,
  /** rail vehicles moving within this distance (m) of the player switch to physics (0 = off) */
  railPromoteRadius: 45,
  /** promoted vehicles may go back on the rail beyond this distance (m) */
  railDemoteRadius: 85,
  /** hold dynamic vehicles whose chunk has no colliders yet (outside the physics ring) */
  holdOutsidePhysics: true,
  /**
   * run-over checks also hit the player (off by default: player.js knocks itself down; npc.js
   * does the same for NPCs, the vehicle hit marks the victim so both never double-count)
   */
  runOverPlayer: false,
  /** explicit total cap (0 = from quality: low 36 / medium 56 / high 80 / ultra 110) */
  maxVehicles: 0,

  /** current cap on simultaneously spawned vehicles */
  get cap() {
    return this.maxVehicles > 0 ? this.maxVehicles : capForQuality();
  },

  /** the vehicle the player is in (or null) */
  get playerVehicle() {
    return (G.player && G.player.vehicle) || null;
  },

  /** registerVehicleClass(className, Controller) — see file header. */
  registerClass(className, Controller) {
    registerVehicleClass(className, Controller);
  },

  /**
   * registerController(name, {create(vehicle, opts) → ctl}) — legacy form of registerClass
   * (foundation slice); the controller instance follows the same interface.
   */
  registerController(name, factory) {
    if (!factory || typeof factory.create !== 'function') {
      reportError(new Error('vehicles.registerController(' + name + '): factory needs create(vehicle)'), 'vehicles', 'registerController');
      return;
    }
    registerVehicleClass(name, factory);
  },

  /** getController(name) → {create(vehicle, opts)} for a registered class, or null. */
  getController(name) {
    const f = classes.get(name);
    return f ? { create: f } : null;
  },

  /** hasClass(name) → boolean */
  hasClass(name) {
    return classes.has(name);
  },

  /**
   * spawn(id, {pos, yaw, color, seed, locked, alarm, damaged, parked, mode, lod, persistent,
   * engineOn}) → Vehicle. `pos.y` defaults to the ground height. Unknown ids spawn a sedan
   * (one warning). Beyond the cap the farthest unoccupied, non-persistent vehicle is despawned.
   */
  spawn(id, opts) {
    const o = opts || {};
    let def = VEHICLE_DEFS[id];
    if (!def) {
      if (!warned.has(id)) {
        warned.add(id);
        console.warn('[MUGEN] vehicles.spawn: unknown vehicle id "' + id + '" (sedan used)');
      }
      def = VEHICLE_DEFS.sedan;
    }
    if (list.length >= this.cap) evictOne();
    const seed = o.seed !== undefined ? o.seed >>> 0 : (nextSeed = (Math.imul(nextSeed, 1664525) + 1013904223) >>> 0);
    const model = G.vehicleModels.create(def.id, { color: o.color, seed, lod: o.lod });
    const v = new Vehicle(def, model);
    v.seed = seed;
    const p = o.pos || { x: 0, z: 0 };
    const x = Number.isFinite(p.x) ? p.x : 0;
    const z = Number.isFinite(p.z) ? p.z : 0;
    const y = Number.isFinite(p.y) ? p.y : groundHeight(x, z, 0) + 0.12;
    const yaw = Number.isFinite(o.yaw) ? o.yaw : 0;
    v.pos.set(x, y, z);
    v.yaw = yaw;
    v.body = G.physics.addBody({
      type: 'dynamic',
      pos: v.pos,
      rot: yaw,
      colliders: colliderDescs(def, model),
      groups: 'VEHICLE',
      entity: v,
      linearDamping: v._baseLinDamp,
      angularDamping: v._baseAngDamp,
      canSleep: true,
      ccd: def.maxSpeed > 40,
    });
    G.scene.add(model.group);
    G.physics.bind(v.body, v._proxy);
    v._readBack();
    v._proxy.position.copy(v.pos);
    v._proxy.quaternion.copy(v.quat);
    v._syncVisual();
    // class controller
    const found = factoryFor(def, model);
    let ctl = null;
    if (found) {
      try {
        ctl = found.factory(v, o) || null;
        v.controllerName = found.name;
      } catch (err) {
        reportError(err, 'vehicles', 'controller:' + found.name);
        ctl = null;
      }
    }
    v.controller = ctl || NULL_CONTROLLER;
    if (v.controller.handlesWater) v.floats = true;
    v._offContact = G.physics.onContact(v.body, (other, info) => recordContact(v, other, info), { minImpulse: def.mass * 0.6 });
    v.locked = !!o.locked;
    v.alarm = o.alarm !== undefined ? !!o.alarm : v.locked && (seed & 3) !== 0;
    v.parked = !!o.parked;
    v.persistent = !!o.persistent;
    v.radioStation = (seed >>> 5) % 9 === 0 ? -1 : ((seed >>> 3) % 7);
    if (o.engineOn) v.engineOn = v.canRunEngine();
    if (o.damaged) v.takeDamage(v.maxHealth * (typeof o.damaged === 'number' ? clamp(o.damaged, 0, 0.84) : 0.5), { type: 'collision', zone: (seed & 1) ? 'front' : 'left' });
    v._spawnT = G.time.game;
    G.entities.add(v);
    list.push(v);
    if (o.mode && o.mode !== 'physics') v.setMode(o.mode);
    spawnEvent.vehicle = v;
    G.events.emit('vehicle:spawn', spawnEvent);
    return v;
  },

  /** despawn(v) — removes a vehicle (occupants are put next to it first). Idempotent. */
  despawn(v) {
    if (!v) return;
    const i = list.indexOf(v);
    if (i < 0) return;
    for (let s = 0; s < v.seats.length; s++) {
      const occ = v.seats[s].occupant;
      if (!occ) continue;
      if (typeof occ.exitVehicle === 'function') occ.exitVehicle({ instant: true });
      if (v.seats[s].occupant === occ) v.exit(occ, { instant: true });
    }
    list.splice(i, 1);
    v.alive = false;
    v.horn(false);
    v.siren(false);
    v.stopAlarm();
    disposeConditionFx(v);
    try {
      if (v.controller.dispose) v.controller.dispose();
    } catch (err) {
      reportError(err, 'vehicles', 'controller.dispose');
    }
    v.controller = NULL_CONTROLLER;
    if (v._offContact) v._offContact();
    v._offContact = null;
    if (v.engineSound) {
      try {
        v.engineSound.stop();
      } catch (_) {
        /* ignore */
      }
    }
    v.engineSound = null;
    G.entities.remove(v);
    G.physics.remove(v.body);
    v.body = null;
    if (v.model.group.parent) v.model.group.parent.remove(v.model.group);
    v.model.dispose();
    despawnEvent.vehicle = v;
    G.events.emit('vehicle:despawn', despawnEvent);
  },

  /** nearest(pos, radius, filter?) → closest vehicle within radius (filter(v) optional). */
  nearest(pos, radius, filter) {
    let best = null;
    let bestD = radius * radius;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const dx = v.pos.x - pos.x;
      const dy = v.pos.y - pos.y;
      const dz = v.pos.z - pos.z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD && (!filter || filter(v) === true)) {
        bestD = d;
        best = v;
      }
    }
    return best;
  },

  /** inRadius(pos, radius, out?, filter?) → vehicles within radius (out reused) */
  inRadius(pos, radius, out, filter) {
    const res = out || [];
    res.length = 0;
    const r2 = radius * radius;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.pos.distanceToSquared(pos) <= r2 && (!filter || filter(v) === true)) res.push(v);
    }
    return res;
  },

  /** clear() — despawns every vehicle. */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) this.despawn(list[i]);
  },

  /**
   * stats() → {count, physics, rail, frozen, sleeping, suspended, wrecks, burning, engineSounds,
   * fixedMs (JS time of the vehicle fixed + post ticks, smoothed), updateMs, cap}
   */
  stats() {
    const s = { count: list.length, physics: 0, rail: 0, frozen: 0, sleeping: 0, suspended: 0, wrecks: 0, burning: 0, engineSounds: 0, fixedMs: stepMs, updateMs: updMs, cap: this.cap };
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.mode === 'physics') s.physics++;
      else if (v.mode === 'rail') s.rail++;
      else s.frozen++;
      if (v.body && v.body.isSleeping()) s.sleeping++;
      if (v.suspended) s.suspended++;
      if (v.wrecked) s.wrecks++;
      if (v.onFire) s.burning++;
      if (v.engineSound) s.engineSounds++;
    }
    return s;
  },

  init() {
    // vehicles mark whoever they hit through damage events too (victim-side run-over logic)
    G.events.on('damage', (e) => {
      const info = e && e.info;
      if (info && info.type === 'collision' && info.source && info.source.type === 'vehicle' && e.target) lastVehicleHit.set(e.target, G.time.game);
    });
    G.events.on('app:hidden', () => {
      for (let i = 0; i < list.length; i++) list[i].horn(false);
    });
    if (G.debug && G.debug.register) {
      G.debug.register('vehicleInfo', (v) => {
        const veh = v || (G.player && G.player.vehicle) || list[list.length - 1];
        if (!veh) return null;
        veh._updateTelemetry();
        return Object.assign({ id: veh.def.id, mode: veh.mode, health: veh.health, engineHealth: veh.engineHealth, wrecked: veh.wrecked, onFire: veh.onFire, controller: veh.controllerName }, veh.telemetry);
      });
      // flat static test pad (tools / smoke): returns {remove()}
      G.debug.register('vehiclePad', (o) => {
        const opt = o || {};
        const R = G.physics.RAPIER;
        const L = opt.length || 2000;
        const W = opt.width || 80;
        const desc = R.ColliderDesc.cuboid(W / 2, 0.5, L / 2).setFriction(0.9);
        const col = G.physics.addStatic(desc, { pos: { x: opt.x || 0, y: (opt.y || 0) - 0.5, z: opt.z || 0 }, rot: opt.yaw || 0, groups: 'STATIC' });
        return { collider: col, remove: () => G.physics.remove(col) };
      });
    }
  },

  fixedUpdate(dt) {
    const t0 = performance.now();
    const chunks = this.holdOutsidePhysics && G.chunks && G.chunks.at && G.world ? G.chunks : null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v.body) continue;
      try {
        tickCondition(v, dt);
        if (v.mode !== 'physics') continue;
        if (chunks) {
          // only hold vehicles whose chunk exists but has no colliders yet; outside the chunk
          // grid there is nothing to wait for (keepInWorld brings them back)
          const chunk = chunks.at(v.pos.x, v.pos.z);
          const hold = chunk ? !chunk.physics : G.world.inBounds ? G.world.inBounds(v.pos.x, v.pos.z) : false;
          if (hold !== v.suspended) v._setSuspended(hold);
          if (hold) continue;
        } else if (v.suspended) v._setSuspended(false);
        if (v.body.isSleeping()) {
          v._preVel.set(0, 0, 0);
          if (v.controller.fixedUpdate) v.controller.fixedUpdate(dt);
          continue;
        }
        v._preVel.copy(v.velocity);
        G.physics.keepInWorld(v.body);
        if (v.controller.fixedUpdate) v.controller.fixedUpdate(dt);
        tickRunOver(v, dt);
      } catch (err) {
        reportError(err, 'vehicles', 'fixedUpdate:' + v.def.id);
      }
    }
    // rail ↔ physics promotion near the player
    promoteTimer -= dt;
    if (promoteTimer <= 0) {
      promoteTimer = 0.2;
      const pp = G.player && G.player.pos;
      const r = this.railPromoteRadius;
      if (pp && r > 0) {
        const now = G.time.game;
        const r2 = r * r;
        const d2 = this.railDemoteRadius * this.railDemoteRadius;
        for (let i = 0; i < list.length; i++) {
          const v = list[i];
          const dd = v.pos.distanceToSquared(pp);
          if (v.mode === 'rail' && v.autoPromote && dd < r2 && Math.abs(v.speed) > 0.5 && now - v._railT < 0.5 && now - v._railStart > 0.5) v._promote(true);
          else if (v._hold && v.mode === 'physics' && dd > d2) v._hold = false;
        }
      }
    }
    stepMs += (performance.now() - t0 - stepMs) * 0.05;
  },

  postPhysics(dt) {
    const t0 = performance.now();
    const pp = G.player && G.player.pos;
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (!v.body) continue;
      try {
        const sleeping = v.mode === 'physics' && v.body.isSleeping();
        if (!sleeping && !v.suspended) {
          v._readBack();
          processContacts(v, dt);
          if (v.controller.postPhysics) v.controller.postPhysics(dt);
        } else if (v._hit.count) v._hit.count = 0;
      } catch (err) {
        reportError(err, 'vehicles', 'postPhysics:' + v.def.id);
      }
      // fell out of the world
      if (v.pos.y < -400 || !Number.isFinite(v.pos.x + v.pos.y + v.pos.z)) {
        this.despawn(v);
        continue;
      }
      const far = !pp || v.pos.distanceToSquared(pp) > 90 * 90;
      if (v.wrecked && v._wreckTimer <= 0 && v.seatsFree() === v.seats.length && far && !v.persistent) {
        this.despawn(v);
        continue;
      }
      // sunk without anyone on board
      if (v.submerged > 0.9 && !v.floats) {
        v._sunkT += dt;
        if (v._sunkT > 40 && v.seatsFree() === v.seats.length && far && !v.persistent) this.despawn(v);
      } else v._sunkT = 0;
    }
    stepMs += (performance.now() - t0) * 0.05;
  },

  update(dt) {
    const t0 = performance.now();
    computeEnv();
    soundTimer -= dt;
    if (soundTimer <= 0) {
      soundTimer = 0.25;
      manageEngineSounds();
    }
    const cam = viewPos();
    const pv = G.player && G.player.vehicle;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      try {
        v._camD2 = v.pos.distanceToSquared(cam);
        v._nearCam = v._camD2 < 110 * 110;
        // engine idles off a while after the last input without a driver
        if (v.engineOn) {
          const k = v.controls;
          if (!v.driver && !v.ai && k.throttle === 0 && k.steer === 0 && k.lift === 0) {
            v._engineIdle += dt;
            if (v._engineIdle > 25) v.engineOn = false;
          }
          if (!v.canRunEngine()) v.engineOn = false;
        }
        v._syncVisual();
        if (v._camD2 < 320 * 320 || v === pv) {
          v._updateLights(dt);
          v._updateDoors(dt);
          if (v.controller.update) v.controller.update(dt);
          else if (v.mode !== 'frozen') {
            const wheels = v.model.wheels;
            for (let w = 0; w < wheels.length; w++) wheels[w].spin.rotation.x += (v.speed / wheels[w].radius) * dt;
          }
        }
        v._updateAudio(dt);
        updateConditionFx(v, dt);
      } catch (err) {
        reportError(err, 'vehicles', 'update:' + v.def.id);
      }
    }
    if (pv && list.indexOf(pv) >= 0) {
      pv._updateTelemetry();
      const post = G.renderer && G.renderer.post;
      if (post && pv.driver === G.player) {
        const k = clamp01((Math.abs(pv.speed) - 38) / 40) * (pv.grounded || pv.inputContext !== 'car' ? 1 : 0.7);
        if (Math.abs(k - (pv._speedLines || 0)) > 0.01) {
          pv._speedLines = k;
          post.set('speedLines', k);
        }
      }
    }
    updMs += (performance.now() - t0 - updMs) * 0.05;
  },

  onPause(paused) {
    if (paused) for (let i = 0; i < list.length; i++) list[i].horn(false);
  },
});

export default vehicles;
