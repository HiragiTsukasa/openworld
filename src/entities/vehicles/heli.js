// MUGEN CITY — helicopters and hover craft (class controller 'heli').
//
// FOUNDATION PLACEHOLDER — owned by the `vspecial` module later. Arcade flight while a driver
// is on board: `lift` climbs / descends, `pitch` (stick forward = −1) flies forward / back,
// `roll` strafes, `yaw` turns; the craft stays level (rotations locked) and hovers when the
// controls are released. Without a driver it is an ordinary rigid body. Also used by the
// 'special' class (hover car, UFO) through `flags.controller = 'heli'`.

import { G, registerSystem } from '../../core/game.js';

const _lv = { x: 0, y: 0, z: 0 };
const _av = { x: 0, y: 0, z: 0 };
const _rot = { x: 0, y: 0, z: 0, w: 1 };

function createHeli(vehicle) {
  const def = vehicle.def;
  const body = vehicle.body;
  const parts = vehicle.model.parts;
  const hSpeed = Math.min(def.maxSpeed, 70);
  const vSpeed = def.flags.hover ? 12 : 9;
  let power = 0; // rotor spool 0..1
  let flying = false;
  let rotorAngle = 0;

  function setFlying(on) {
    if (on === flying) return;
    flying = on;
    body.setGravityScale(on ? 0 : 1, true);
    body.setEnabledRotations(!on, true, !on, true);
    if (on) {
      // level out
      const h = vehicle.yaw * 0.5;
      _rot.x = 0;
      _rot.y = Math.sin(h);
      _rot.z = 0;
      _rot.w = Math.cos(h);
      body.setRotation(_rot, true);
    }
  }

  return {
    /** rotor power 0..1 */
    get power() {
      return power;
    },
    /** true while the craft is carried by its rotor */
    get flying() {
      return flying;
    },

    fixedUpdate(dt) {
      const c = vehicle.controls;
      const on = !!vehicle.driver && !vehicle.wrecked;
      power += ((on ? 1 : 0) - power) * Math.min(1, dt * (on ? 1.2 : 0.6));
      if (!on || power < 0.6) {
        if (flying) setFlying(false);
        return;
      }
      const ground = vehicle.groundBelow(1.5);
      const landed = ground < 0.25;
      vehicle.grounded = landed;
      const wantsMove = c.lift > 0.05 || Math.abs(c.pitch) > 0.05 || Math.abs(c.roll) > 0.05;
      if (landed && !wantsMove && Math.abs(c.yaw) < 0.05) {
        // sitting on the ground with the rotor turning
        if (flying) setFlying(false);
        return;
      }
      if (!flying) setFlying(true);
      body.wakeUp();
      const yaw = vehicle.yaw;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const forward = -c.pitch * hSpeed;
      const strafe = c.roll * hSpeed * 0.5;
      const tx = fx * forward - fz * strafe;
      const tz = fz * forward + fx * strafe;
      let ty = c.lift * vSpeed;
      if (landed && ty < 0) ty = 0;
      const v = body.linvel(_lv);
      const k = Math.min(1, 1.6 * dt);
      v.x += (tx - v.x) * k;
      v.z += (tz - v.z) * k;
      v.y += (ty - v.y) * Math.min(1, 3 * dt);
      body.setLinvel(v, true);
      const av = body.angvel(_av);
      av.x = 0;
      av.z = 0;
      av.y += (-c.yaw * 1.5 - av.y) * Math.min(1, 5 * dt);
      body.setAngvel(av, true);
    },

    update(dt) {
      if (power < 0.01) return;
      rotorAngle = (rotorAngle + dt * power * 38) % (Math.PI * 2);
      if (parts.rotor) parts.rotor.rotation.y = rotorAngle;
      if (parts.tailRotor) parts.tailRotor.rotation.x = rotorAngle * 1.7;
    },

    onMode(mode) {
      if (mode !== 'physics' && flying) {
        flying = false;
        body.setGravityScale(1, false);
        body.setEnabledRotations(true, true, true, false);
      }
    },

    dispose() {},
  };
}

export const vehicleHeli = registerSystem({
  name: 'vehicleHeli',
  order: 62.4,
  create: createHeli,
  init() {
    G.vehicles.registerController('heli', { create: createHeli });
  },
});

export default vehicleHeli;
