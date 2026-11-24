// MUGEN CITY — two-wheelers (class controller 'bike').
//
// FOUNDATION PLACEHOLDER — owned by the `vphys` module later. Motorcycles, scooters and bicycles
// reuse the wheeled controller of car.js with a virtual left / right pair of raycast wheels
// around each real wheel, so the chassis never falls over (no lean physics yet).

import { G, registerSystem } from '../../core/game.js';

export const vehicleBike = registerSystem({
  name: 'vehicleBike',
  order: 62.2,

  /** create(vehicle, opts) → controller: the 'car' controller with a virtual wheel track. */
  create(vehicle, opts) {
    const car = G.vehicles.getController('car');
    if (!car) return null;
    const track = Math.max(0.5, vehicle.def.dims.width * 0.85);
    const ctl = car.create(vehicle, Object.assign({}, opts, { virtualTrack: track }));
    // visual lean into corners: tilt the wheels' parent is not possible (the group is bound to
    // the body), so only the rider leans for now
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
