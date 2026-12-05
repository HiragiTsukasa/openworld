// MUGEN CITY — Vehicle base + G.vehicles manager (ARCHITECTURE §10.2).
//
// FOUNDATION SLICE — owned by the `vphys` module later (keep the API).
//
// How the pieces fit:
// * `G.vehicles.spawn(id, opts)` builds the model (`G.vehicleModels.create`), a dynamic Rapier
//   body from `model.colliders` (origin = model origin = ground centre, explicit mass / low centre
//   of mass), registers the entity and asks the CLASS CONTROLLER for this vehicle to simulate it.
// * Class controllers (car.js, bike.js, boat.js, heli.js, plane.js, tank.js) plug in with
//       G.vehicles.registerController('car', { create(vehicle, opts) → ctl })
//   from their own system's init(). `ctl` = { fixedUpdate(dt) (mode 'physics' only, before the
//   physics step), postPhysics(dt)?, update(dt)? (per frame visuals), onMode(mode, prev)?,
//   popTire(i)?, dispose() }. The controller reads `vehicle.controls` and drives `vehicle.body`.
//   Which controller a definition uses: `vehicleControllerName(def)` (defs.js).
// * Drivers (player, AI) call `vehicle.setControls({...})` every fixed tick. Controls persist.
// * Occupants: `vehicle.enter(entity, seat)` / `vehicle.exit(entity)` do the seat bookkeeping and
//   parent `entity.character.group` to the seat; the entity itself handles its own collider,
//   state and events (see player.js).

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../../core/game.js';
import { VEHICLE_DEFS, VEHICLE_IDS, vehicleControllerName, vehicleInputContext } from './defs.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _t = { x: 0, y: 0, z: 0 };
const _r = { x: 0, y: 0, z: 0, w: 1 };
const _bt = { x: 0, y: 0, z: 0 };
const _br = { x: 0, y: 0, z: 0, w: 1 };
const _bv = { x: 0, y: 0, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
const collisionEvent = { vehicle: null, other: null, impulse: 0, point: null };
const stimulus = { kind: '', pos: null, radius: 0, intensity: 0, source: null };

const controllers = new Map();
const list = [];
const warned = new Set();
let nextSeed = 1;

const NULL_CONTROLLER = { fixedUpdate() {}, dispose() {} };

function emitStimulus(kind, pos, radius, intensity, source) {
  stimulus.kind = kind;
  stimulus.pos = pos;
  stimulus.radius = radius;
  stimulus.intensity = intensity;
  stimulus.source = source;
  G.events.emit('stimulus', stimulus);
}

function colliderDescs(vehicle) {
  const R = G.physics.RAPIER;
  const def = vehicle.def;
  const d = def.dims;
  const cols = vehicle.model.colliders && vehicle.model.colliders.length ? vehicle.model.colliders : [{ shape: 'box', half: [d.width / 2, d.height / 2, d.length / 2], offset: [0, d.height / 2, 0] }];
  const descs = [];
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    const h = c.half || [0.5, 0.5, 0.5];
    let desc = null;
    if (c.shape === 'cylinder') desc = R.ColliderDesc.cylinder(h[1], h[0]);
    else if (c.shape === 'capsule') desc = R.ColliderDesc.capsule(Math.max(0.01, h[1] - h[0]), h[0]);
    else if (c.shape === 'hull' && c.points) desc = R.ColliderDesc.convexHull(c.points instanceof Float32Array ? c.points : new Float32Array(c.points));
    if (!desc) desc = R.ColliderDesc.cuboid(h[0], h[1], h[2]);
    const o = c.offset || [0, 0, 0];
    desc.setTranslation(o[0], o[1], o[2]).setFriction(0.45).setRestitution(0.08).setDensity(0);
    descs.push(desc);
  }
  // explicit mass properties: low centre of mass keeps raycast vehicles from rolling over
  const mass = def.mass;
  const twoWheels = def.class === 'bike' || def.class === 'bicycle';
  const comY = def.flags.comY !== undefined ? def.flags.comY : twoWheels ? 0.08 : d.groundClearance + (d.height - d.groundClearance) * 0.16;
  const w = d.width;
  const h = d.height * 0.7;
  const l = d.length;
  descs[0].setMassProperties(
    mass,
    { x: 0, y: comY, z: 0 },
    { x: (mass * (h * h + l * l)) / 12, y: (mass * (w * w + l * l)) / 12, z: (mass * (w * w + h * h)) / 12 },
    { x: 0, y: 0, z: 0, w: 1 }
  );
  return descs;
}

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
    this.radius = Math.max(def.dims.length, def.dims.width) * 0.55;
    this.height = def.dims.height;
    this.alive = true;
    this.faction = def.flags.emergency === 'police' ? 'police' : def.flags.emergency === 'medic' ? 'medic' : def.flags.emergency === 'fire' ? 'fire' : 'civilian';
    this.maxHealth = def.flags.armored ? 6000 : Math.round(Math.max(250, Math.min(2500, 500 + def.mass * 0.35)));
    this.health = this.maxHealth;
    this.engineHealth = 100;
    this.flammable = true;
    this.driver = null;
    this.passengers = [];
    this.seats = model.seats.map((s) => ({ pos: s.pos, role: s.role, occupant: null }));
    this.locked = false;
    this.alarm = false;
    this.onFire = false;
    this.wrecked = false;
    this.inWater = false;
    this.upsideDown = false;
    /** set by the class controller: true while wheels / hull touch the ground */
    this.grounded = false;
    /**
     * true while the body is held in place because the chunk under the vehicle has no colliders
     * (outside the physics ring) — it resumes with its velocity when the ground is back
     */
    this.suspended = false;
    this.parked = false;
    /** auto-reverse: brake input reverses when (almost) stopped. AI drivers may disable it. */
    this.autoReverse = true;
    /** current driver inputs (persist until changed) */
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, pitch: 0, roll: 0, yaw: 0, lift: 0 };
    this.mode = 'physics';
    this.body = null;
    this.controller = NULL_CONTROLLER;
    /** G.input context for a driver of this vehicle */
    this.inputContext = vehicleInputContext(def);
    this.lightsMode = 'auto';
    this.hornOn = false;
    this.sirenOn = false;
    this.engineSound = null;
    this._fireTimer = 0;
    this._wreckTimer = 0;
    this._lightsOn = false;
    this._brakeLit = false;
    this._sirenPhase = 0;
    this._offContact = null;
    this._lastHit = -10;
    this._interactions = null;
  }

  /** forward(out) → unit forward vector in world space. */
  forward(out) {
    return out.set(0, 0, 1).applyQuaternion(this.quat);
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

  /** occupants(out?) → array of every entity on board. */
  occupants(out) {
    const res = out || [];
    res.length = 0;
    for (let i = 0; i < this.seats.length; i++) if (this.seats[i].occupant) res.push(this.seats[i].occupant);
    return res;
  }

  /**
   * setControls({throttle, brake, steer, handbrake, boost, pitch, roll, yaw, lift}) — merges
   * into `controls`. throttle 0..1 (negative = explicit reverse), brake 0..1, steer −1..1
   * (+1 = right), aircraft axes −1..1 (pitch +1 = nose up, lift +1 = up).
   */
  setControls(c) {
    if (!c) return;
    const k = this.controls;
    if (c.throttle !== undefined) k.throttle = c.throttle;
    if (c.brake !== undefined) k.brake = c.brake;
    if (c.steer !== undefined) k.steer = c.steer;
    if (c.handbrake !== undefined) k.handbrake = !!c.handbrake;
    if (c.boost !== undefined) k.boost = !!c.boost;
    if (c.pitch !== undefined) k.pitch = c.pitch;
    if (c.roll !== undefined) k.roll = c.roll;
    if (c.yaw !== undefined) k.yaw = c.yaw;
    if (c.lift !== undefined) k.lift = c.lift;
  }

  /** clearControls() — releases every input (called when the driver leaves). */
  clearControls() {
    const k = this.controls;
    k.throttle = k.brake = k.steer = k.pitch = k.roll = k.yaw = k.lift = 0;
    k.handbrake = k.boost = false;
  }

  /**
   * setMode('physics' | 'rail' | 'frozen') — 'physics': dynamic body driven by the class
   * controller; 'rail': kinematic body moved with setRailTransform (cheap far traffic);
   * 'frozen': fixed body (parked / cutscene).
   */
  setMode(mode) {
    if (mode !== 'physics' && mode !== 'rail' && mode !== 'frozen') return;
    if (mode === this.mode || !this.body) return;
    if (this.suspended) this._setSuspended(false);
    const prev = this.mode;
    const T = G.physics.RAPIER.RigidBodyType;
    this.mode = mode;
    this.body.setBodyType(mode === 'physics' ? T.Dynamic : mode === 'rail' ? T.KinematicPositionBased : T.Fixed, true);
    if (mode !== 'physics') {
      this.velocity.set(0, 0, 0);
      if (mode === 'frozen') this.speed = 0;
    }
    if (this.controller.onMode) this.controller.onMode(mode, prev);
  }

  /** internal: takes the body out of / back into the simulation (see `suspended`) */
  _setSuspended(on) {
    if (on === this.suspended || !this.body) return;
    this.suspended = on;
    this.body.setEnabled(!on);
    if (on) {
      // no stale motion readouts (HUD speedometer, audio) while the body is out of the simulation
      this.speed = 0;
      this.velocity.set(0, 0, 0);
    }
    if (!on) this.body.wakeUp();
  }

  /** setRailTransform(x, y, z, yaw, speed) — 'rail' mode: next transform + speed (wheel spin). */
  setRailTransform(x, y, z, yaw, speed) {
    if (!this.body) return;
    if (this.mode !== 'rail') this.setMode('rail');
    _t.x = x;
    _t.y = y;
    _t.z = z;
    const h = yaw * 0.5;
    _r.x = 0;
    _r.y = Math.sin(h);
    _r.z = 0;
    _r.w = Math.cos(h);
    this.body.setNextKinematicTranslation(_t);
    this.body.setNextKinematicRotation(_r);
    this.speed = speed || 0;
    this.velocity.set(Math.sin(yaw) * this.speed, 0, Math.cos(yaw) * this.speed);
  }

  /**
   * setTransform(x, y, z, yaw) — teleports the vehicle (keeps the mode, clears velocities).
   */
  setTransform(x, y, z, yaw) {
    if (!this.body) return;
    _t.x = x;
    _t.y = y;
    _t.z = z;
    this.body.setTranslation(_t, true);
    if (yaw !== undefined) {
      const h = yaw * 0.5;
      _r.x = 0;
      _r.y = Math.sin(h);
      _r.z = 0;
      _r.w = Math.cos(h);
      this.body.setRotation(_r, true);
    }
    if (this.mode === 'physics') {
      _t.x = _t.y = _t.z = 0;
      this.body.setLinvel(_t, true);
      this.body.setAngvel(_t, true);
    }
    G.physics.syncBinding(this.body);
    this._readBack();
  }

  /**
   * enter(entity, seatIndex?, {instant}) → true when the entity was seated (`seatOf(entity)`
   * gives the seat actually used — the next free one when the requested seat is taken).
   * Parents `entity.character.group` to the seat and sets its drive / sit / ride pose.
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
      const ride = this.def.class === 'bike' || this.def.class === 'bicycle' || this.def.flags.ride;
      ch.setState(ride ? 'ride' : idx === 0 ? 'drive' : 'sit', { fade: opts && opts.instant ? 0 : 0.2 });
    }
    if (idx === 0) {
      this.parked = false;
      if (this.body && this.mode === 'physics') this.body.wakeUp();
      if (!this.engineSound) this.engineSound = G.audio && G.audio.engine ? G.audio.engine(this.def.class) : null;
      if (!(opts && opts.instant) && G.audio) G.audio.play('engine_start', { pos: this.pos });
    }
    return true;
  }

  /**
   * exit(entity, {eject}) → Vector3 (new) where the entity should stand, or null when it was
   * not on board. Frees the seat and re-parents `entity.character.group` to the scene.
   */
  exit(entity, opts) {
    const idx = this.seatOf(entity);
    if (idx < 0) return null;
    const seat = this.seats[idx];
    seat.occupant = null;
    if (idx === 0) {
      this.driver = null;
      this.clearControls();
      if (this.engineSound) {
        this.engineSound.stop();
        this.engineSound = null;
      }
      if (this.hornOn) this.horn(false);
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
    }
    if (opts && opts.eject) out.y += 0.3;
    return out;
  }

  /** exitPoint(seatIndex, out) → a free standing spot next to the seat (world space). */
  exitPoint(seatIndex, out) {
    const d = this.def.dims;
    const seat = this.seats[seatIndex] || this.seats[0];
    const side = seat.pos.x > 0.05 ? 1 : seat.pos.x < -0.05 ? -1 : 1;
    const sx = d.width / 2 + 0.75;
    const sz = Math.max(-d.length / 2, Math.min(d.length / 2, seat.pos.z));
    const candidates = [side * sx, sz, -side * sx, sz, side * sx, sz - 1.4, -side * sx, sz - 1.4, 0, -d.length / 2 - 0.9, 0, d.length / 2 + 0.9];
    const physics = G.physics;
    const opts = { excludeBody: this.body, groups: physics.GROUPS.TERRAIN | physics.GROUPS.STATIC | physics.GROUPS.VEHICLE | physics.GROUPS.PROP };
    for (let i = 0; i < candidates.length; i += 2) {
      _v.set(candidates[i], 1.6, candidates[i + 1]).applyQuaternion(this.quat);
      // keep the probe above the vehicle floor even when the vehicle is tilted
      _v.x += this.pos.x;
      _v.z += this.pos.z;
      _v.y = this.pos.y + 1.6;
      const hit = physics.raycast(_v, DOWN, 6, opts);
      const gy = hit ? hit.point.y : this.pos.y;
      if (hit && gy > this.pos.y + 1.0) continue; // something tall is in the way
      _v2.set(_v.x, gy + 1.0, _v.z);
      let blocked = false;
      physics.overlapSphere(_v2, 0.32, () => {
        blocked = true;
        return false;
      }, opts);
      if (blocked) continue;
      return out.set(_v.x, gy, _v.z);
    }
    // nowhere free: on the roof
    return out.set(this.pos.x, this.pos.y + d.height + 0.1, this.pos.z);
  }

  /**
   * takeDamage(amount, info) → damage actually applied. Armoured vehicles take 25 %. At 0
   * health the vehicle explodes.
   */
  takeDamage(amount, info) {
    if (this.wrecked || !(amount > 0)) return 0;
    let a = amount;
    if (this.def.flags.armored && !(info && (info.type === 'explosion' || info.type === 'crush'))) a *= 0.25;
    a = Math.min(a, this.health);
    this.health -= a;
    this.engineHealth = Math.max(0, Math.min(100, (this.health / this.maxHealth) * 130 - 30));
    const f = 1 - this.health / this.maxHealth;
    this.model.setDamage('front', f * 0.8);
    if (this.health <= 0) this.explode(info);
    else if (this.health < this.maxHealth * 0.18 && !this.onFire) this.ignite();
    return a;
  }

  /** repair() — full health, fire out, visual damage reset (also revives a wreck). */
  repair() {
    this.health = this.maxHealth;
    this.engineHealth = 100;
    this.onFire = false;
    this.wrecked = false;
    this._fireTimer = 0;
    this._wreckTimer = 0;
    this.model.setDamage('all', 0);
  }

  /** ignite() — sets the vehicle on fire; it explodes a few seconds later. */
  ignite() {
    if (this.onFire || this.wrecked) return;
    this.onFire = true;
    this._fireTimer = 7;
    if (G.fire && G.fire.ignite) G.fire.ignite(this, { size: 1 });
  }

  /** extinguish() — puts the fire out (the vehicle keeps its damage). */
  extinguish() {
    this.onFire = false;
    this._fireTimer = 0;
  }

  /** explode(info) — destroys the vehicle: occupants are thrown out and hurt, wreck remains. */
  explode(info) {
    if (this.wrecked) return;
    this.wrecked = true;
    this.health = 0;
    this.engineHealth = 0;
    this.onFire = false;
    this._wreckTimer = 150;
    const instigator = info && info.instigator ? info.instigator : null;
    for (let i = 0; i < this.seats.length; i++) {
      const occ = this.seats[i].occupant;
      if (!occ) continue;
      if (typeof occ.exitVehicle === 'function') occ.exitVehicle({ eject: true });
      if (this.seats[i].occupant === occ) this.exit(occ, { eject: true });
      if (G.combat) G.combat.dealDamage(occ, 140, { type: 'explosion', source: this, instigator });
    }
    this.clearControls();
    this.hornOn = this.sirenOn = false;
    this.model.setLights({ head: false, tail: false, brake: false, reverse: false, siren: false, indL: false, indR: false });
    this.model.setDamage('all', 1);
    this.model.breakGlass('all');
    if (this.body && this.mode === 'physics') {
      this.body.wakeUp();
      _t.x = 0;
      _t.y = this.def.mass * 5;
      _t.z = 0;
      this.body.applyImpulse(_t, true);
    }
    G.events.emit('vehicle:destroyed', { vehicle: this, info: info || null });
    if (G.combat) G.combat.explode(this.pos, { radius: 6 + this.def.dims.length * 0.5, damage: 110, force: 9000, instigator, source: this, size: 1 });
  }

  /** horn(on) */
  horn(on) {
    on = !!on;
    if (on === this.hornOn || this.wrecked) return;
    this.hornOn = on;
    if (on) {
      if (G.audio) G.audio.play(this.def.class === 'truck' || this.def.class === 'bus' ? 'horn_truck' : this.def.class === 'bike' ? 'horn_bike' : 'horn', { pos: this.pos });
      emitStimulus('honk', this.pos, 30, 0.4, this.driver || this);
    }
  }

  /** siren(on) — emergency vehicles only (ignored otherwise). */
  siren(on) {
    on = !!on && !!this.def.flags.siren && !this.wrecked;
    if (on === this.sirenOn) return;
    this.sirenOn = on;
    if (!on) this.model.setLights({ siren: false });
  }

  /** setLights('auto' | 'on' | 'off') — headlights; 'auto' = on at night while driven. */
  setLights(mode) {
    this.lightsMode = mode === true ? 'on' : mode === false ? 'off' : mode === 'on' || mode === 'off' ? mode : 'auto';
  }

  /** popTire(i) */
  popTire(i) {
    this.model.popTire(i);
    if (this.controller.popTire) this.controller.popTire(i);
  }

  /** getInteractions(player) → [{id, label, icon, priority, action(player)}] (§12). */
  getInteractions(player) {
    if (this.wrecked || !player || player.vehicle || player.state !== 'foot') return NO_INTERACTIONS;
    if (this.seatsFree() === 0) return NO_INTERACTIONS;
    let list = this._interactions;
    if (!list) {
      const c = this.inputContext;
      const vehicle = this;
      list = this._interactions = [
        {
          id: 'enter',
          label: '乗る',
          icon: c === 'bike' ? 'bike' : c === 'boat' ? 'boat' : c === 'heli' ? 'heli' : c === 'plane' ? 'plane' : 'car',
          priority: 5,
          hold: 0,
          enabled: true,
          action(p) {
            if (p && typeof p.enterVehicle === 'function') p.enterVehicle(vehicle);
          },
        },
      ];
    }
    list[0].enabled = !this.locked;
    list[0].label = this.locked ? 'ロックされている' : '乗る';
    return list;
  }

  /** onTap(hit) → true when the tap was consumed (default: let the interaction system decide). */
  onTap() {
    return false;
  }

  // ---- internal (manager) ----------------------------------------------------------------------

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
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    this.upsideDown = _up.y < 0.1;
    const world = G.world;
    if (world && world.waterLevelAt) {
      const wl = world.waterLevelAt(t.x, t.z);
      this.inWater = wl > t.y + 0.25;
    } else this.inWater = false;
  }

  _onContact(other, info) {
    const now = G.time.game;
    const impulse = info.impulse;
    const dv = impulse / this.def.mass;
    if (dv < 1.2) return;
    collisionEvent.vehicle = this;
    collisionEvent.other = other || null;
    collisionEvent.impulse = impulse;
    collisionEvent.point = info.point;
    G.events.emit('vehicle:collision', collisionEvent);
    if (now - this._lastHit < 0.25) return;
    this._lastHit = now;
    if (dv > 3) {
      const dmg = (dv - 3) * 16;
      const instigator = other && other.driver ? other.driver : this.driver;
      if (G.combat) G.combat.dealDamage(this, dmg, { type: 'collision', source: other || null, instigator, point: info.point, impulse });
      else this.takeDamage(dmg, { type: 'collision' });
      if (G.audio) G.audio.play(dv > 8 ? 'crash_big' : 'crash_small', { pos: this.pos });
      emitStimulus('crash', this.pos, 25 + dv * 3, Math.min(1, dv / 12), this.driver || this);
    }
  }

  _update(dt) {
    const model = this.model;
    // lights
    if (!this.wrecked) {
      const hour = G.time.hour;
      const night = hour >= 18 || hour < 6;
      const wantHead = this.lightsMode === 'on' || (this.lightsMode === 'auto' && night && !!this.driver);
      const braking = this.controls.brake > 0.05 && this.speed > 0.5;
      const reversing = this.speed < -0.4 && !!this.driver;
      if (wantHead !== this._lightsOn || braking !== this._brakeLit || reversing !== model.lights.reverse) {
        this._lightsOn = wantHead;
        this._brakeLit = braking;
        model.setLights({ head: wantHead, tail: wantHead, brake: braking, reverse: reversing });
      }
      if (this.sirenOn) {
        this._sirenPhase += dt * 2.6;
        model.setLights({ siren: this._sirenPhase + 0.001 });
      }
    }
    if (this.controller.update) this.controller.update(dt);
    else if (this.mode !== 'frozen') {
      // generic wheel spin (rail mode / controllers without visuals)
      const wheels = model.wheels;
      for (let i = 0; i < wheels.length; i++) wheels[i].spin.rotation.x += (this.speed / wheels[i].radius) * dt;
    }
    if (this.engineSound) {
      const s = Math.abs(this.speed) / Math.max(1, this.def.maxSpeed);
      this.engineSound.update({ rpm: 0.15 + s * 0.85, load: this.controls.throttle, speed: this.speed });
      this.engineSound.setPos(this.pos);
    }
  }

  _tick(dt) {
    if (this.onFire) {
      this._fireTimer -= dt;
      if (this._fireTimer <= 0) this.explode({ type: 'fire' });
    }
    if (this.wrecked && this._wreckTimer > 0) this._wreckTimer -= dt;
  }
}

const NO_INTERACTIONS = Object.freeze([]);
const probeOpts = { excludeBody: null, groups: 0x0001 | 0x0002 | 0x0004 | 0x0010 }; // TERRAIN | STATIC | VEHICLE | PROP

function groundHeight(x, z, fallback) {
  const world = G.world;
  if (world && world.groundAt) {
    const y = world.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  _v.set(x, (Number.isFinite(fallback) ? fallback : 0) + 60, z);
  const hit = G.physics.raycast(_v, DOWN, 400, { groups: G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC });
  return hit ? hit.point.y : Number.isFinite(fallback) ? fallback : 0;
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

  /**
   * registerController(name, {create(vehicle, opts) → ctl}) — registers a class controller
   * ('car' | 'bike' | 'boat' | 'heli' | 'plane' | 'tank'). Call it from your system's init().
   * Vehicles already spawned with the fallback controller are not converted.
   */
  registerController(name, factory) {
    if (!factory || typeof factory.create !== 'function') {
      reportError(new Error('vehicles.registerController(' + name + '): factory needs create(vehicle)'), 'vehicles', 'registerController');
      return;
    }
    controllers.set(name, factory);
  },

  /** getController(name) → registered factory or null. */
  getController(name) {
    return controllers.get(name) || null;
  },

  /**
   * spawn(id, {pos, yaw, color, seed, locked, damaged, parked, mode, lod}) → Vehicle.
   * `pos.y` defaults to the ground height (the vehicle is dropped 0.15 m above it). Unknown ids
   * spawn a sedan (one warning).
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
    const seed = o.seed !== undefined ? o.seed >>> 0 : (nextSeed = (Math.imul(nextSeed, 1664525) + 1013904223) >>> 0);
    const model = G.vehicleModels.create(def.id, { color: o.color, seed, lod: o.lod });
    const v = new Vehicle(def, model);
    v.seed = seed;
    const p = o.pos || { x: 0, z: 0 };
    const x = p.x || 0;
    const z = p.z || 0;
    const y = Number.isFinite(p.y) ? p.y : groundHeight(x, z, 0) + 0.15;
    const yaw = o.yaw || 0;
    v.pos.set(x, y, z);
    v.yaw = yaw;
    v.body = G.physics.addBody({
      type: 'dynamic',
      pos: v.pos,
      rot: yaw,
      colliders: colliderDescs(v),
      groups: 'VEHICLE',
      entity: v,
      linearDamping: 0.03,
      angularDamping: 0.35,
      canSleep: true,
      ccd: def.maxSpeed > 55,
    });
    G.scene.add(model.group);
    G.physics.bind(v.body, model.group);
    v._readBack();
    const name = vehicleControllerName(def);
    const factory = controllers.get(name) || controllers.get('car');
    try {
      v.controller = (factory ? factory.create(v, o) : null) || NULL_CONTROLLER;
    } catch (err) {
      reportError(err, 'vehicles', 'controller:' + name);
      v.controller = NULL_CONTROLLER;
    }
    v._offContact = G.physics.onContact(v.body, (other, info) => v._onContact(other, info), { minImpulse: def.mass * 1.2 });
    v.locked = !!o.locked;
    v.parked = !!o.parked;
    if (o.damaged) v.takeDamage(v.maxHealth * (typeof o.damaged === 'number' ? o.damaged : 0.5), { type: 'collision' });
    G.entities.add(v);
    list.push(v);
    if (o.mode && o.mode !== 'physics') v.setMode(o.mode);
    G.events.emit('vehicle:spawn', { vehicle: v });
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
      if (v.seats[s].occupant === occ) v.exit(occ);
    }
    list.splice(i, 1);
    v.alive = false;
    try {
      v.controller.dispose();
    } catch (err) {
      reportError(err, 'vehicles', 'controller.dispose');
    }
    v.controller = NULL_CONTROLLER;
    if (v._offContact) v._offContact();
    if (v.engineSound) v.engineSound.stop();
    v.engineSound = null;
    G.entities.remove(v);
    G.physics.remove(v.body);
    v.body = null;
    v.model.dispose();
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

  /** clear() — despawns every vehicle. */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) this.despawn(list[i]);
  },

  fixedUpdate(dt) {
    // static world colliders only exist inside the physics ring: a dynamic vehicle outside it
    // would fall through the ground, so it is held until its chunk has colliders again
    const chunks = G.chunks && G.chunks.at && G.world ? G.chunks : null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      v._tick(dt);
      if (v.mode !== 'physics' || !v.body) continue;
      if (chunks) {
        // only hold vehicles whose chunk exists but has no colliders yet; outside the chunk grid
        // there is nothing to wait for (keepInWorld below brings them back)
        const chunk = chunks.at(v.pos.x, v.pos.z);
        const hold = chunk ? !chunk.physics : G.world.inBounds ? G.world.inBounds(v.pos.x, v.pos.z) : false;
        if (hold !== v.suspended) v._setSuspended(hold);
        if (hold) continue;
      }
      G.physics.keepInWorld(v.body);
      try {
        v.controller.fixedUpdate(dt);
      } catch (err) {
        reportError(err, 'vehicles', 'controller.fixedUpdate:' + v.def.id);
      }
    }
  },

  postPhysics(dt) {
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (!v.body) continue;
      if (v.mode !== 'physics' || !v.body.isSleeping()) {
        v._readBack();
        if (v.controller.postPhysics) v.controller.postPhysics(dt);
      }
      // fell out of the world
      if (v.pos.y < -400) {
        this.despawn(v);
        continue;
      }
      if (v.wrecked && v._wreckTimer <= 0 && v.seatsFree() === v.seats.length) {
        const p = G.player;
        if (!p || p.pos.distanceToSquared(v.pos) > 60 * 60) this.despawn(v);
      }
    }
  },

  update(dt) {
    for (let i = 0; i < list.length; i++) {
      try {
        list[i]._update(dt);
      } catch (err) {
        reportError(err, 'vehicles', 'update:' + list[i].def.id);
      }
    }
  },
});

export default vehicles;
