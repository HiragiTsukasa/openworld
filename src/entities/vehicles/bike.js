// MUGEN CITY — two-wheelers (class controller 'bike').
//
// FOUNDATION PLACEHOLDER — owned by the `vphys` module later. Motorcycles, scooters and bicycles
// reuse the wheeled controller of car.js with a virtual left / right pair of raycast wheels
// around each real wheel, plus an upright stabiliser (roll is steered back to level every tick),
// so the chassis never falls over in normal riding. No lean physics yet — only the rider leans.

import { G, registerSystem } from '../../core/game.js';

const _av = { x: 0, y: 0, z: 0 };

export const vehicleBike = registerSystem({
  name: 'vehicleBike',
  order: 62.2,

  /** create(vehicle, opts) → controller: the 'car' controller with a virtual wheel track. */
  create(vehicle, opts) {
    const car = G.vehicles.getController('car');
    if (!car) return null;
    const body = vehicle.body;
    const track = Math.max(0.5, vehicle.def.dims.width * 0.85);
    const ctl = car.create(vehicle, Object.assign({}, opts, { virtualTrack: track }));

    const baseFixed = ctl.fixedUpdate;
    ctl.fixedUpdate = (dt) => {
      baseFixed(dt);
      if (body.isSleeping() || vehicle.wrecked) return;
      // upright stabiliser: world-space left axis (model +X) and forward axis (model +Z)
      const q = vehicle.quat;
      const ly = 2 * (q.x * q.y + q.w * q.z); // sin(roll): > 0 = left side up
      if (ly > 0.9 || ly < -0.9) return; // lying on its side after a crash: leave it to flip recovery
      const fx = 2 * (q.x * q.z + q.w * q.y);
      const fy = 2 * (q.y * q.z - q.w * q.x);
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      const av = body.angvel(_av);
      const rate = av.x * fx + av.y * fy + av.z * fz; // roll rate about the forward axis
      const d = -Math.asin(ly) * 9 - rate;
      av.x += fx * d;
      av.y += fy * d;
      av.z += fz * d;
      body.setAngvel(av, false);
    };

    // visual lean into corners: the group is bound to the body, so only the rider leans for now
    const baseUpdate = ctl.update;
    ctl.update = (dt) => {
      baseUpdate(dt);
      const rider = vehicle.driver && vehicle.driver.character;
      if (rider) rider.setParams({ lean: Math.max(-1, Math.min(1, -ctl.steerAngle * Math.abs(vehicle.speed) * 0.25)) });
    };
    return ctl;
  },

  init() {
    G.vehicles.registerController('bike', { create: (v, o) => this.create(v, o) });
  },
});

export default vehicleBike;
