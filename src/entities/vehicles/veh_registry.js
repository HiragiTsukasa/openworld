// MUGEN CITY — vehicle class-controller registry + chassis colliders (module vphys). Helper of
// vehicle.js (see its header for the controller interface).
//
//   registerVehicleClass(name, Controller)   plug a controller in (class / {create} / prototype)
//   classes                                  Map name → factory (vehicle, opts) → instance
//   factoryFor(def, model) → {name, factory} | null
//   colliderDescs(def, model) → RAPIER.ColliderDesc[] (rounded boxes, raised floor for kerbs,
//                                explicit mass + low centre of mass on the first one)

import { G, reportError } from '../../core/game.js';
import { vehicleControllerName } from './defs.js';
import { isTwoWheeler } from './veh_common.js';

/** registry: name → normalised factory (vehicle, opts) → instance */
export const classes = new Map();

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

export function factoryFor(def, model) {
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

export function colliderDescs(def, model) {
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
