// MUGEN CITY — tanks / armoured vehicles (class controller 'tank').
//
// FOUNDATION PLACEHOLDER — owned by the `vspecial` module later. Skid steer: throttle / brake
// set the forward speed along the hull, steering turns on the spot. While the player drives,
// the turret follows the camera and the attack button fires the cannon (a ray from the muzzle
// → G.combat.explode at the hit point).

import * as THREE from 'three';
import { G, registerSystem } from '../../core/game.js';

const _lv = { x: 0, y: 0, z: 0 };
const _av = { x: 0, y: 0, z: 0 };
const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _imp = { x: 0, y: 0, z: 0 };

function createTank(vehicle) {
  const def = vehicle.def;
  const body = vehicle.body;
  const model = vehicle.model;
  const parts = model.parts;
  const reverseMax = def.maxSpeed * 0.45;
  const hasCannon = !!def.flags.cannon;
  // the hull slides on the ground (the controller owns forward / lateral speed), so it needs
  // almost no contact friction
  const MIN = G.physics.RAPIER.CoefficientCombineRule.Min;
  for (let i = 0; i < body.numColliders(); i++) {
    const col = body.collider(i);
    col.setFriction(0.02);
    col.setFrictionCombineRule(MIN);
  }
  let turretYaw = 0; // local
  let barrelPitch = 0;
  let cooldown = 0;

  function fire() {
    cooldown = hasCannon ? 2.2 : 0.5;
    const m = model.muzzle || [0, def.dims.height, def.dims.length / 2];
    const turretPos = parts.turret ? parts.turret.position : _origin.set(0, 0, 0);
    // muzzle = turret pivot + rotated (muzzle − pivot)
    _dir.set(0, 0, 1).applyAxisAngle(THREE.Object3D.DEFAULT_UP, turretYaw);
    _origin.set(m[0] - turretPos.x, m[1] - turretPos.y, m[2] - turretPos.z).applyAxisAngle(THREE.Object3D.DEFAULT_UP, turretYaw);
    _origin.x += turretPos.x;
    _origin.y += turretPos.y;
    _origin.z += turretPos.z;
    _origin.applyQuaternion(vehicle.quat).add(vehicle.pos);
    _dir.y = Math.sin(barrelPitch);
    _dir.normalize().applyQuaternion(vehicle.quat);
    const hit = G.physics.raycast(_origin, _dir, 400, { excludeBody: body });
    const dist = hit ? hit.distance : 400;
    _dir.multiplyScalar(dist).add(_origin); // impact point
    if (G.audio) G.audio.play(hasCannon ? 'tank_fire' : 'gun_minigun', { pos: vehicle.pos });
    if (G.particles) G.particles.emit('muzzle', _origin, { scale: hasCannon ? 3 : 1 });
    if (G.combat) {
      if (hasCannon) G.combat.explode(_dir, { radius: 8, damage: 320, force: 16000, instigator: vehicle.driver, source: vehicle, size: 1.4 });
      else if (hit && hit.entity) G.combat.dealDamage(hit.entity, 40, { type: 'bullet', source: vehicle, instigator: vehicle.driver, point: _dir });
    }
    if (hasCannon) {
      // recoil
      const yaw = vehicle.yaw + turretYaw;
      _imp.x = -Math.sin(yaw) * def.mass * 0.6;
      _imp.y = 0;
      _imp.z = -Math.cos(yaw) * def.mass * 0.6;
      body.applyImpulse(_imp, true);
      if (G.fx) G.fx.shake(0.5, vehicle.pos);
    }
  }

  return {
    get turretYaw() {
      return turretYaw;
    },
    fire,

    fixedUpdate(dt) {
      const c = vehicle.controls;
      if (cooldown > 0) cooldown -= dt;
      const on = !!vehicle.driver && !vehicle.wrecked;
      const drive = !on ? 0 : c.throttle > 0.02 ? c.throttle : c.brake > 0.02 ? -c.brake : c.throttle < 0 ? c.throttle : 0;
      const steer = on ? c.steer : 0;
      const active = drive !== 0 || Math.abs(steer) > 0.02;
      if (body.isSleeping()) {
        if (!active) return;
        body.wakeUp();
      }
      const grounded = vehicle.groundBelow(1.2) < 0.35;
      vehicle.grounded = grounded;
      if (!grounded) return; // airborne: plain rigid body
      const yaw = vehicle.yaw;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const v = body.linvel(_lv);
      let vf = v.x * fx + v.z * fz;
      let vr = v.x * -fz + v.z * fx;
      const target = drive >= 0 ? drive * def.maxSpeed : drive * reverseMax;
      const rate = (Math.abs(target) > Math.abs(vf) ? def.accel : def.braking * 0.6) * dt;
      vf += Math.max(-rate, Math.min(rate, target - vf));
      vr *= Math.max(0, 1 - 8 * dt);
      v.x = fx * vf - fz * vr;
      v.z = fz * vf + fx * vr;
      body.setLinvel(v, true);
      const av = body.angvel(_av);
      av.y += (-steer * 0.95 - av.y) * Math.min(1, 6 * dt);
      body.setAngvel(av, true);

      // turret follows the player's camera; cannon on the attack button
      if (on && vehicle.driver === G.player && G.cameraRig) {
        const want = G.cameraRig.yaw - yaw;
        let d = Math.atan2(Math.sin(want - turretYaw), Math.cos(want - turretYaw));
        const step = 1.3 * dt;
        d = Math.max(-step, Math.min(step, d));
        turretYaw += d;
        barrelPitch += (Math.max(-0.12, Math.min(0.35, -G.cameraRig.pitch + 0.2)) - barrelPitch) * Math.min(1, 4 * dt);
        if (cooldown <= 0 && G.input.btn('attack').pressed) fire();
      }
    },

    update(dt) {
      if (parts.turret) parts.turret.rotation.y = turretYaw;
      if (parts.barrel) parts.barrel.rotation.x = -barrelPitch;
      const wheels = model.wheels;
      for (let i = 0; i < wheels.length; i++) wheels[i].spin.rotation.x += (vehicle.speed / wheels[i].radius) * dt;
    },

    dispose() {},
  };
}

export const vehicleTank = registerSystem({
  name: 'vehicleTank',
  order: 62.6,
  create: createTank,
  init() {
    G.vehicles.registerController('tank', { create: createTank });
  },
});

export default vehicleTank;
