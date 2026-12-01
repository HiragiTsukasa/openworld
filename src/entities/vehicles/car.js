// MUGEN CITY — wheeled vehicle physics (class controller 'car', ARCHITECTURE §10.2).
//
// FOUNDATION SLICE — owned by the `vphys` module later. Rapier DynamicRayCastVehicleController:
// spring / damper suspension per wheel, engine force with a simple power curve, brakes with
// auto-reverse, speed-sensitive steering, handbrake (rear grip loss), surface grip, synced wheel
// visuals, flip recovery. Two-wheelers reuse it through `opts.virtualTrack` (see bike.js).
//
// Rapier conventions verified for this setup (up = +Y, forward = +Z, axle = −X):
//   positive engine force → +Z, positive wheel steering → turns LEFT (towards +X),
//   wheelRotation() grows while rolling forward, brake = max impulse per step and only acts on a
//   wheel whose engine force is 0, suspension force = stiffness × compression × chassis mass.

import { G, registerSystem } from '../../core/game.js';
import { CONFIG } from '../../core/config.js';

const AXLE = { x: -1, y: 0, z: 0 };
const SUSP_DIR = { x: 0, y: -1, z: 0 };
const _conn = { x: 0, y: 0, z: 0 };
const _zero = { x: 0, y: 0, z: 0 };
const _rot = { x: 0, y: 0, z: 0, w: 1 };
const _pos = { x: 0, y: 0, z: 0 };

const SURFACE_GRIP = { road: 1, sidewalk: 1, concrete: 1, wood: 0.9, grass: 0.78, dirt: 0.74, rock: 0.85, sand: 0.6, mud: 0.55, snow: 0.45, water: 0.5 };

/**
 * createCar(vehicle, opts) → class controller for a wheeled vehicle.
 * opts.virtualTrack (m): build left / right raycast wheel pairs around each model wheel that
 * sits on the centre line (two-wheelers) so the chassis stays upright.
 * @param {object} vehicle Vehicle
 * @param {{virtualTrack?: number}} [opts]
 */
export function createCar(vehicle, opts) {
  const physics = G.physics;
  const world = physics.world;
  const def = vehicle.def;
  const model = vehicle.model;
  const body = vehicle.body;
  const mass = def.mass;
  const gravity = Math.abs(CONFIG.GRAVITY);
  const virtualTrack = opts && opts.virtualTrack > 0 ? opts.virtualTrack : 0;
  const heavy = def.class === 'truck' || def.class === 'bus';

  // ---- wheel layout ------------------------------------------------------------------------
  /** raycast wheels: {x, y, z, radius, front, steer, driven, visual (index into model.wheels)} */
  const layout = [];
  const mw = model.wheels;
  for (let i = 0; i < mw.length; i++) {
    const w = mw[i];
    const driven = def.driveType === 'awd' || (def.driveType === 'fwd' ? w.front : !w.front);
    if (virtualTrack > 0 && Math.abs(w.pos.x) < 0.05) {
      layout.push({ x: virtualTrack / 2, y: w.pos.y, z: w.pos.z, radius: w.radius, front: w.front, steer: w.steer, driven, visual: i });
      layout.push({ x: -virtualTrack / 2, y: w.pos.y, z: w.pos.z, radius: w.radius, front: w.front, steer: w.steer, driven, visual: -1 });
    } else {
      layout.push({ x: w.pos.x, y: w.pos.y, z: w.pos.z, radius: w.radius, front: w.front, steer: w.steer, driven, visual: i });
    }
  }
  const n = layout.length;
  let drivenCount = 0;
  let rearCount = 0;
  for (let i = 0; i < n; i++) {
    if (layout[i].driven) drivenCount++;
    if (!layout[i].front) rearCount++;
  }
  if (drivenCount === 0) {
    for (let i = 0; i < n; i++) layout[i].driven = true;
    drivenCount = n;
  }

  // ---- suspension tuning ---------------------------------------------------------------------
  const stiffness = heavy ? 30 : virtualTrack ? 46 : 38;
  const sag = gravity / (Math.max(1, n) * stiffness);
  const baseGrip = (heavy ? 1.2 : 1.55) * def.grip;

  const vc = world.createVehicleController(body);
  vc.indexUpAxis = 1;
  vc.setIndexForwardAxis = 2;
  for (let i = 0; i < n; i++) {
    const w = layout[i];
    const rest = Math.max(0.16, Math.min(0.55, w.radius * 0.95));
    w.rest = rest;
    w.connY = w.y + rest - sag;
    _conn.x = w.x;
    _conn.y = w.connY;
    _conn.z = w.z;
    vc.addWheel(_conn, SUSP_DIR, AXLE, rest, w.radius);
    vc.setWheelSuspensionStiffness(i, stiffness);
    vc.setWheelSuspensionCompression(i, 0.32 * 2 * Math.sqrt(stiffness));
    vc.setWheelSuspensionRelaxation(i, 0.5 * 2 * Math.sqrt(stiffness));
    vc.setWheelMaxSuspensionTravel(i, rest * 0.9);
    vc.setWheelMaxSuspensionForce(i, mass * 70);
    vc.setWheelFrictionSlip(i, baseGrip);
    vc.setWheelSideFrictionStiffness(i, 1);
    w.popped = false;
    w.len = rest - sag;
  }

  const rayGroups = (((0xffff << 16) >>> 0) | physics.GROUPS.TERRAIN | physics.GROUPS.STATIC | physics.GROUPS.PROP | physics.GROUPS.VEHICLE) >>> 0;
  const rayFlags = physics.RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
  const reverseMax = Math.min(11, def.maxSpeed * 0.35);

  let steer = 0;
  let surfaceGrip = 1;
  let surfaceTimer = 0;
  let flipTimer = 0;
  let idleTimer = 0;
  let disposed = false;

  const ctl = {
    /** the Rapier DynamicRayCastVehicleController */
    raw: vc,
    /** current steering angle of the steered wheels (rad, + = left) */
    get steerAngle() {
      return steer;
    },
    /** number of raycast wheels touching the ground (updated every tick) */
    contacts: 0,

    fixedUpdate(dt) {
      if (disposed) return;
      const c = vehicle.controls;
      const speed = vehicle.speed;
      const abs = speed < 0 ? -speed : speed;
      const hasDriver = !!vehicle.driver;

      // ---- pedals → drive / brake -----------------------------------------------------------
      let drive = 0;
      let brake = 0;
      if (vehicle.wrecked || vehicle.engineHealth <= 0) {
        brake = 0.25;
      } else if (c.throttle < 0) {
        drive = c.throttle;
      } else {
        drive = c.throttle;
        if (c.brake > 0.02) {
          if (vehicle.autoReverse && speed < 1.2 && c.throttle < 0.05) drive = -c.brake;
          else {
            brake = c.brake;
            drive = 0;
          }
        }
        if (drive > 0.05 && speed < -1.5) {
          brake = drive;
          drive = 0;
        }
      }
      if (!hasDriver && drive === 0 && abs < 4) brake = Math.max(brake, 0.5); // parked
      const handbrake = c.handbrake;

      const active = drive !== 0 || handbrake || Math.abs(c.steer) > 0.01 || (brake > 0 && abs > 0.05);
      if (body.isSleeping()) {
        // inputs wake the car (AI drivers have no occupant, so do not ask for a driver here)
        if (!active) return;
        body.wakeUp();
      }

      // ---- engine -----------------------------------------------------------------------------
      let force = 0;
      if (drive > 0) {
        const s = speed / def.maxSpeed;
        const power = s >= 1 ? 0 : 1 - s * s * 0.85;
        force = drive * def.accel * mass * power * (c.boost ? 1.5 : 1) * (0.35 + 0.65 * (vehicle.engineHealth / 100));
      } else if (drive < 0) {
        force = -speed > reverseMax ? 0 : drive * def.accel * mass * 0.6;
      }
      const perWheel = force / drivenCount;
      const brakeImpulse = (brake * def.braking * mass * dt) / n;
      const rolling = (0.5 * mass * dt) / n; // engine braking / rolling resistance
      const handImpulse = (def.braking * 1.6 * mass * dt) / Math.max(1, rearCount);

      // ---- steering (speed sensitive, + input = right = negative Rapier angle) --------------------
      const maxAngle = Math.max(0.07, 0.6 / (1 + Math.pow(abs / 13, 1.35)));
      const target = -c.steer * maxAngle;
      const rate = (Math.abs(target) < Math.abs(steer) ? 4.5 : 2.8) * dt;
      steer += Math.max(-rate, Math.min(rate, target - steer));

      // ---- surface grip (sampled a few times per second) ---------------------------------------
      surfaceTimer -= dt;
      if (surfaceTimer <= 0) {
        surfaceTimer = 0.2;
        const world3 = G.world;
        let g = 1;
        if (world3 && world3.surfaceAt) {
          const sg = SURFACE_GRIP[world3.surfaceAt(vehicle.pos.x, vehicle.pos.z)];
          if (sg !== undefined) g = def.flags.offroad ? 0.5 + sg * 0.5 : sg;
        }
        surfaceGrip = g;
      }

      for (let i = 0; i < n; i++) {
        const w = layout[i];
        const rearLocked = handbrake && !w.front;
        vc.setWheelSteering(i, w.steer ? (w.front ? steer : -steer) : 0);
        vc.setWheelEngineForce(i, w.driven && !rearLocked ? perWheel : 0);
        vc.setWheelBrake(i, rearLocked ? handImpulse : brake > 0 ? brakeImpulse : force === 0 ? rolling : 0);
        vc.setWheelFrictionSlip(i, baseGrip * surfaceGrip * (rearLocked ? 0.42 : 1) * (w.popped ? 0.6 : 1));
      }
      vc.updateVehicle(dt, rayFlags, rayGroups);
    },

    postPhysics(dt) {
      if (disposed) return;
      let contacts = 0;
      for (let i = 0; i < n; i++) if (vc.wheelIsInContact(i)) contacts++;
      ctl.contacts = contacts;
      vehicle.grounded = contacts > 0;

      // flip recovery: a driven vehicle lying on its roof / side for a while is put back upright
      const stuck = vehicle.upsideDown && Math.abs(vehicle.speed) < 2 && !!vehicle.driver && !vehicle.wrecked;
      flipTimer = stuck ? flipTimer + dt : 0;
      if (flipTimer > 2.2) {
        flipTimer = 0;
        const h = vehicle.yaw * 0.5;
        _rot.x = 0;
        _rot.y = Math.sin(h);
        _rot.z = 0;
        _rot.w = Math.cos(h);
        _pos.x = vehicle.pos.x;
        _pos.y = vehicle.pos.y + def.dims.height * 0.5 + 0.4;
        _pos.z = vehicle.pos.z;
        body.setTranslation(_pos, true);
        body.setRotation(_rot, true);
        body.setLinvel(_zero, true);
        body.setAngvel(_zero, true);
      }

      // let an abandoned, resting vehicle fall asleep
      if (!vehicle.driver && Math.abs(vehicle.speed) < 0.05 && contacts > 0) {
        idleTimer += dt;
        if (idleTimer > 3 && !body.isSleeping()) body.sleep();
      } else idleTimer = 0;
    },

    update(dt) {
      if (disposed) return;
      const sleeping = body.isSleeping();
      const k = 1 - Math.exp(-18 * dt);
      for (let i = 0; i < n; i++) {
        const w = layout[i];
        if (w.visual < 0) continue;
        const mwheel = mw[w.visual];
        if (!sleeping) {
          const len = vc.wheelIsInContact(i) ? vc.wheelSuspensionLength(i) : w.rest;
          if (len !== null && len === len) w.len += (len - w.len) * k;
        }
        mwheel.pivot.position.y = w.connY - w.len;
        mwheel.pivot.rotation.y = w.steer ? (w.front ? steer : -steer) : 0;
        const rotation = vc.wheelRotation(i);
        if (rotation !== null && rotation === rotation) mwheel.spin.rotation.x = rotation % (Math.PI * 2);
      }
    },

    popTire(i) {
      for (let k = 0; k < n; k++) if (layout[k].visual === i) layout[k].popped = true;
    },

    onMode() {
      steer = 0;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        world.removeVehicleController(vc);
      } catch (_) {
        /* world already gone */
      }
    },
  };
  return ctl;
}

export const vehicleCar = registerSystem({
  name: 'vehicleCar',
  order: 62.1,

  /** create(vehicle, opts) → controller (also registered as the 'car' class controller). */
  create: createCar,

  init() {
    G.vehicles.registerController('car', { create: createCar });
  },
});

export default vehicleCar;
