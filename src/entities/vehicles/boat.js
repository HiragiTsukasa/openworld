// MUGEN CITY — boats (class controller 'boat').
//
// FOUNDATION PLACEHOLDER — owned by the `vspecial` module later. Arcade movement: while the
// hull is in water (G.world.waterLevelAt) a spring holds it at its waterline, throttle / brake
// change the forward speed, steering sets the yaw rate and the hull is kept upright. On land it
// is an ordinary rigid body that can only be nudged slowly.

import { G, registerSystem } from '../../core/game.js';
import { CONFIG } from '../../core/config.js';

const _lv = { x: 0, y: 0, z: 0 };
const _av = { x: 0, y: 0, z: 0 };

function createBoat(vehicle) {
  const def = vehicle.def;
  const body = vehicle.body;
  const draft = vehicle.model.waterline !== undefined ? vehicle.model.waterline : def.dims.height * 0.2;
  const gravity = Math.abs(CONFIG.GRAVITY);
  const reverseMax = def.maxSpeed * 0.3;
  let afloat = false;

  return {
    /** true while the hull floats */
    get afloat() {
      return afloat;
    },

    fixedUpdate(dt) {
      const c = vehicle.controls;
      const world = G.world;
      const wl = world && world.waterLevelAt ? world.waterLevelAt(vehicle.pos.x, vehicle.pos.z) : -Infinity;
      const depth = wl - vehicle.pos.y; // how deep the keel is
      afloat = depth > 0.02;
      const drive = vehicle.wrecked ? 0 : c.throttle > 0.02 ? c.throttle : c.brake > 0.02 ? -c.brake : c.throttle < 0 ? c.throttle : 0;
      const active = drive !== 0 || Math.abs(c.steer) > 0.02;
      if (body.isSleeping()) {
        if (!active) return;
        body.wakeUp();
      }
      const yaw = vehicle.yaw;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const v = body.linvel(_lv);
      let vf = v.x * fx + v.z * fz;
      let vr = v.x * -fz + v.z * fx;
      let vy = v.y;
      const av = body.angvel(_av);
      if (afloat) {
        if (drive > 0 && vf < def.maxSpeed) vf += drive * def.accel * dt;
        else if (drive < 0 && vf > -reverseMax) vf += drive * def.accel * 0.7 * dt;
        vf -= vf * 0.35 * dt;
        vr -= vr * Math.min(1, 3.5 * dt);
        // buoyancy spring towards the waterline (also cancels gravity)
        const spring = Math.max(-30, Math.min(40, (depth - draft) * 28)) - vy * 5;
        vy += (spring + gravity) * dt;
        const steerAuthority = Math.max(0.25, Math.min(1, Math.abs(vf) / 6)) * (vf < -0.5 ? -1 : 1);
        const yawRate = -c.steer * 1.15 * steerAuthority;
        // keep the hull level: rotate the up axis back towards world up
        const q = vehicle.quat;
        const ux = 2 * (q.x * q.y - q.w * q.z);
        const uz = 2 * (q.y * q.z + q.w * q.x);
        av.x = -uz * 5 + av.x * 0.5;
        av.z = ux * 5 + av.z * 0.5;
        av.y += (yawRate - av.y) * Math.min(1, 4 * dt);
        body.setAngvel(av, true);
      } else if (drive !== 0 && Math.abs(vf) < 2.5 && vehicle.groundBelow(0.6) < 0.4) {
        vf += (drive * 1.8 - vf) * Math.min(1, 8 * dt); // beached: crawl (so a stranded boat can be freed)
        av.y += (-c.steer * 0.5 - av.y) * Math.min(1, 4 * dt);
        body.setAngvel(av, true);
      } else {
        return;
      }
      v.x = fx * vf - fz * vr;
      v.z = fz * vf + fx * vr;
      v.y = vy;
      body.setLinvel(v, true);
    },

    postPhysics() {
      vehicle.grounded = !afloat && vehicle.groundBelow(0.6) < 0.3;
    },

    dispose() {},
  };
}

export const vehicleBoat = registerSystem({
  name: 'vehicleBoat',
  order: 62.3,
  create: createBoat,
  init() {
    G.vehicles.registerController('boat', { create: createBoat });
  },
});

export default vehicleBoat;
