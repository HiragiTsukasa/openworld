// MUGEN CITY — aeroplanes (class controller 'plane').
//
// FOUNDATION PLACEHOLDER — owned by the `vspecial` module later. Arcade model: throttle / brake
// change the airspeed; on the ground the aircraft rolls and steers with roll / yaw; above the
// take-off speed (`flags.takeoff`, m/s) pulling up lifts off and the orientation follows the
// stick (pitch + bank-to-turn). Below ~70 % of the take-off speed in the air it stalls and drops.

import * as THREE from 'three';
import { G, registerSystem } from '../../core/game.js';

const _lv = { x: 0, y: 0, z: 0 };
const _zero = { x: 0, y: 0, z: 0 };
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _f = new THREE.Vector3();

function createPlane(vehicle) {
  const def = vehicle.def;
  const body = vehicle.body;
  const parts = vehicle.model.parts;
  const takeoff = def.flags.takeoff || 30;
  let airspeed = 0;
  let pitch = 0; // + = nose up
  let roll = 0; // + = right wing down
  let heading = vehicle.yaw;
  let airborne = false;
  let propAngle = 0;

  function setAirborne(on) {
    if (on === airborne) return;
    airborne = on;
    body.setGravityScale(on ? 0 : 1, true);
    if (on) heading = vehicle.yaw;
    else {
      pitch = 0;
      roll = 0;
    }
  }

  return {
    get airspeed() {
      return airspeed;
    },
    get airborne() {
      return airborne;
    },

    fixedUpdate(dt) {
      const c = vehicle.controls;
      const on = !!vehicle.driver && !vehicle.wrecked;
      const ground = vehicle.groundBelow(2.5);
      const landed = ground < 0.3;
      vehicle.grounded = landed;
      if (!on) {
        if (airborne) setAirborne(false);
        airspeed = vehicle.speed;
        return;
      }
      if (body.isSleeping()) {
        if (c.throttle < 0.02) return;
        body.wakeUp();
      }
      // airspeed
      airspeed += (c.throttle * def.accel - airspeed * 0.012 - (landed ? c.brake * 9 : c.brake * 3) * Math.sign(airspeed)) * dt;
      if (airspeed > def.maxSpeed) airspeed = def.maxSpeed;
      if (airspeed < 0 && c.throttle >= 0) airspeed = Math.max(airspeed, -3);
      const canFly = airspeed >= takeoff * 0.7;

      if (landed && !(canFly && airspeed >= takeoff && c.pitch > 0.15)) {
        // ---- ground roll ---------------------------------------------------------------------
        if (airborne) setAirborne(false);
        const yaw = vehicle.yaw;
        const steer = Math.abs(c.roll) > Math.abs(c.yaw) ? c.roll : c.yaw;
        const v = body.linvel(_lv);
        v.x = Math.sin(yaw) * airspeed;
        v.z = Math.cos(yaw) * airspeed;
        body.setLinvel(v, true);
        _zero.y = -steer * 0.9 * Math.max(0.15, Math.min(1, Math.abs(airspeed) / 6));
        body.setAngvel(_zero, true);
        _zero.y = 0;
        return;
      }

      // ---- flight ----------------------------------------------------------------------------
      if (!airborne) setAirborne(true);
      const stalled = !canFly;
      const targetPitch = stalled ? -0.55 : c.pitch * 0.55;
      const targetRoll = stalled ? 0 : c.roll * 1.0;
      pitch += (targetPitch - pitch) * Math.min(1, 2.2 * dt);
      roll += (targetRoll - roll) * Math.min(1, 2.6 * dt);
      heading -= (roll * 0.75 + c.yaw * 0.4) * dt;
      _e.set(-pitch, heading, roll);
      _q.setFromEuler(_e);
      body.setRotation(_q, true);
      body.setAngvel(_zero, true);
      _f.set(0, 0, 1).applyQuaternion(_q);
      const v = body.linvel(_lv);
      v.x = _f.x * airspeed;
      v.z = _f.z * airspeed;
      let vy = _f.y * airspeed;
      if (stalled) {
        vy = Math.min(vy, v.y) - 14 * dt;
        airspeed += 6 * dt; // a dive regains speed
      }
      v.y = vy;
      body.setLinvel(v, true);
      // touching down fast and steep is a crash, gently is a landing
      if (ground < 0.6 && vy < -1 && !stalled) pitch = Math.max(pitch, -0.05);
    },

    update(dt) {
      if (!parts.propeller) return;
      const spin = vehicle.driver ? 22 + Math.abs(airspeed) * 0.5 : 0;
      if (spin <= 0) return;
      propAngle = (propAngle + spin * dt) % (Math.PI * 2);
      parts.propeller.rotation.z = propAngle;
    },

    onMode(mode) {
      if (mode !== 'physics' && airborne) {
        airborne = false;
        body.setGravityScale(1, false);
      }
      airspeed = 0;
    },

    dispose() {},
  };
}

export const vehiclePlane = registerSystem({
  name: 'vehiclePlane',
  order: 62.5,
  create: createPlane,
  init() {
    G.vehicles.registerController('plane', { create: createPlane });
  },
});

export default vehiclePlane;
