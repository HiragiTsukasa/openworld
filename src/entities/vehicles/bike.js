// MUGEN CITY — two-wheelers (class controller 'bike', module vphys): motorcycle, scooter, dirt
// bike, bicycle.
//
// Physics: the car controller (car.js) with a hidden left / right pair of raycast wheels around
// each real wheel (virtual track) plus an upright stabiliser, so the chassis never falls over in
// normal riding. Everything a rider sees is visual on top of that (vehicle.visual, applied by
// vehicle.js to model.group): lean into turns from the actual lateral acceleration, wheelies
// (pitch input or a hard launch on wheelie-capable bikes) and stoppies, a kickstand lean when
// parked, lying on its side after the rider was thrown off (veh_damage.js ejects riders on hard
// hits; the bike is "fallen" until someone rides it again). Bicycles turn their crank with speed.

import { G, registerSystem } from '../../core/game.js';
import { CarController } from './car.js';
import { clamp, clamp01, damp } from './veh_common.js';

const _av = { x: 0, y: 0, z: 0 };

export class BikeController extends CarController {
  virtualTrack() {
    return Math.max(0.55, Math.min(0.9, this.vehicle.def.dims.width * 0.9));
  }

  init(vehicle, opts) {
    super.init(vehicle, opts);
    const L = this.layout;
    let rz = 0;
    let fz = 0;
    for (let i = 0; i < L.length; i++) {
      if (L[i].front) fz = L[i].z;
      else rz = L[i].z;
    }
    this.rearZ = rz;
    this.frontZ = fz;
    this.lean = 0;
    this.pitch = 0;
    this.wheelieT = 0;
    this.launchT = 0;
    this.fallen = false;
    this.crankAngle = 0;
    this.bicycle = vehicle.def.class === 'bicycle';
  }

  onEnter(entity, seat) {
    if (seat === 0) this.fallen = false;
  }

  onExit(entity, seat) {
    // a rider thrown off at speed leaves the bike lying on its side
    if (seat === 0 && Math.abs(this.vehicle.speed) > 4) this.fallen = true;
  }

  onWreck() {
    super.onWreck();
    this.fallen = true;
  }

  fixedUpdate(dt) {
    const v = this.vehicle;
    if (this.fallen && !v.driver) {
      // lying on its side: no drive, sliding friction
      v.controls.throttle = 0;
      v.controls.steer = 0;
    }
    super.fixedUpdate(dt);
    const body = this.body;
    if (body.isSleeping() || v._flipping > 0) return;
    // upright stabiliser (roll about the forward axis back to level)
    const q = v.quat;
    const ly = 2 * (q.x * q.y + q.w * q.z); // sin(roll): > 0 = left side up
    if (ly > 0.9 || ly < -0.9) return; // lying flat after a crash: leave it to flip recovery
    const fx = 2 * (q.x * q.z + q.w * q.y);
    const fy = 2 * (q.y * q.z - q.w * q.x);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const av = body.angvel(_av);
    const rate = av.x * fx + av.y * fy + av.z * fz;
    const d = (-Math.asin(ly) * 12 - rate * 1.5) * dt * 8;
    av.x += fx * d;
    av.y += fy * d;
    av.z += fz * d;
    body.setAngvel(av, false);
  }

  update(dt) {
    super.update(dt);
    const v = this.vehicle;
    const c = v.controls;
    const speed = v.speed;
    const abs = Math.abs(speed);
    const vis = v.visual;
    // ---- lean ----
    let target;
    if (v.wrecked || (this.fallen && !v.driver)) target = -1.32;
    else if (!v.driver && abs < 0.5) target = -0.13; // kickstand
    else if (abs < 1.2) target = v.driver ? -0.05 : -0.13;
    else {
      const yr = v.mode === 'physics' ? this.yawRate : v._railYawRate;
      target = clamp(-Math.atan((abs * yr) / 14.7), -0.85, 0.85);
      if (this.airborne) target *= 0.3;
    }
    this.lean = damp(this.lean, target, this.fallen ? 5 : 7, dt);
    // ---- wheelie / stoppie ----
    let pitch = 0;
    let pivot = this.rearZ;
    if (v.driver && !v.wrecked && !this.fallen) {
      const T = this.tune;
      if (c.throttle > 0.9 && abs < 2) this.launchT = 0;
      else this.launchT += dt;
      const launch = T.wheelie && c.throttle > 0.9 && this.gear <= 1 && abs > 1.5 && abs < 13 && this.launchT < 1.4;
      const manual = (T.wheelie || this.bicycle) && (c.pitch || 0) > 0.35 && c.throttle > 0.3 && abs > 2 && abs < 30;
      if (manual) pitch = 0.3 + 0.22 * clamp01(((c.pitch || 0) - 0.35) / 0.6);
      else if (launch) pitch = 0.22 * clamp01(1 - this.launchT / 1.4) + 0.05;
      if (c.brake > 0.6 && speed > 5) {
        const stoppie = (c.pitch || 0) < -0.35 ? 0.22 : 0.035 * c.brake;
        pitch = -stoppie;
        pivot = this.frontZ;
      }
    }
    if (pitch < 0 && this.pitch > 0.02) pitch = 0; // come down before nosing over
    this.pitch = damp(this.pitch, pitch, pitch > this.pitch ? 4 : 6, dt);
    if (Math.abs(this.pitch) < 0.002) this.pitch = 0;
    vis.roll = this.lean;
    vis.pitch = this.pitch;
    vis.pivotZ = this.pitch >= 0 ? this.rearZ : pivot;
    // ---- rider & crank ----
    const rider = v.driver && v.driver.character;
    if (rider && rider.setParams) {
      riderParams.lean = this.lean * 0.35;
      riderParams.turn = c.steer;
      riderParams.speed = abs;
      rider.setParams(riderParams);
    }
    const crank = v.model.parts && v.model.parts.crank;
    if (crank && v.driver && speed > 0.2) {
      this.crankAngle += dt * Math.min(14, abs * 1.7);
      crank.rotation.x = this.crankAngle % 6.283185307179586;
    }
  }
}

const riderParams = { lean: 0, turn: 0, speed: 0 };

export const vehicleBike = registerSystem({
  name: 'vehicleBike',
  order: 62.2,

  BikeController,

  /** create(vehicle, opts) → initialised BikeController (legacy factory form). */
  create(vehicle, opts) {
    const c = new BikeController(vehicle, opts);
    c.init(vehicle, opts);
    return c;
  },

  init() {
    G.vehicles.registerClass('bike', BikeController);
  },
});

export default vehicleBike;
