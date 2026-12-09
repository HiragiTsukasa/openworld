// MUGEN CITY — vehicle class-controller registry + chassis colliders (module vphys). Helper of
// vehicle.js (see its header for the controller interface).
//
//   registerVehicleClass(name, Controller)   plug a controller in (class / {create} / prototype)
//   classes                                  Map name → factory (vehicle, opts) → instance
//   factoryFor(def, model) → {name, factory} | null
//   colliderDescs(def, model) → RAPIER.ColliderDesc[] (rounded boxes, raised floor for kerbs,
//                                explicit mass + low centre of mass on the first one; road
//                                vehicles: ground hull with approach / departure cut-backs)
//   applyColliderGroups(body, descs)         sets the per-collider groups after addBody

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
  if (f) {
    f.Controller = Controller; // statics of the controller class (e.g. UfoController.secretSite)
    classes.set(String(className), f);
  }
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

// ground-only / dynamic-only interaction groups of the split body shell (bits: physics.js GROUPS)
const GB_TERRAIN = 0x0001;
const GB_STATIC = 0x0002;
const GB_VEHICLE = 0x0004;
const GROUND_ONLY = ((GB_VEHICLE << 16) | GB_TERRAIN | GB_STATIC) >>> 0;
const NOT_GROUND = ((GB_VEHICLE << 16) | (0xffff & ~(GB_TERRAIN | GB_STATIC))) >>> 0;
/** approach / departure angle the ground hull of a road vehicle is cut to (≈ 29°: a 45 % ramp + margin) */
const APPROACH_TAN = 0.55;

/**
 * groundHull(R, box, wheels) → ColliderDesc | null. The body box with its lower front / rear
 * edges cut back to the approach / departure angle measured from the outermost tyres, so long
 * overhangs (bus, van, limo) do not jam into the foot of a ramp or drag over its crest.
 * `ax` = {zF, rF, zR, rR} (outermost axles).
 */
function groundHull(R, hx, top, bottom, zBack, zFront, ax) {
  // where a plane of the approach angle that touches the tyre meets the ground (r·tan(θ/2))
  const sF = ax.zF + ax.rF * 0.27;
  const sR = ax.zR - ax.rR * 0.27;
  const cap = top - 0.25;
  const yAt = (z) => Math.min(cap, Math.max(bottom, APPROACH_TAN * (z - sF), APPROACH_TAN * (sR - z)));
  const yF = yAt(zFront);
  const yB = yAt(zBack);
  if (yF < bottom + 0.04 && yB < bottom + 0.04) return null; // nothing to cut
  const br = 0.05;
  const zs = [zBack + br, zFront - br];
  const zcF = sF + bottom / APPROACH_TAN;
  const zcR = sR - bottom / APPROACH_TAN;
  if (zcF > zBack + 0.1 && zcF < zFront - 0.1) zs.push(zcF);
  if (zcR > zBack + 0.1 && zcR < zFront - 0.1) zs.push(zcR);
  const pts = [];
  const x = Math.max(0.05, hx - br);
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    const y = yAt(i === 0 ? zBack : i === 1 ? zFront : z) + br;
    pts.push(x, y, z, -x, y, z);
    if (i < 2) pts.push(x, top - br, z, -x, top - br, z);
  }
  try {
    return R.ColliderDesc.roundConvexHull(new Float32Array(pts), br) || null;
  } catch (_) {
    return null;
  }
}

/**
 * colliderDescs(def, model) → ColliderDesc[] with `descs.groups[i]` = interaction groups to set
 * on collider i after the body exists (0 = the body's default). Road vehicles (car / truck /
 * bus) whose shell overhangs the axles get two shells: the plain rounded box for everything
 * dynamic (vehicles, characters, props …) and a hull with cut-back lower front / rear edges for
 * terrain + static geometry.
 */
export function colliderDescs(def, model) {
  const R = G.physics.RAPIER;
  const d = def.dims;
  const cols = model.colliders && model.colliders.length ? model.colliders : [{ shape: 'box', half: [d.width / 2, d.height / 2, d.length / 2], offset: [0, d.height / 2, 0] }];
  const wheeled = model.wheels && model.wheels.length > 0;
  // body boxes start a little above the ground so kerbs / bumps meet the wheels, not the box
  const minBottom = wheeled ? Math.max(d.groundClearance, Math.min(0.26, d.wheelRadius * 0.8)) : -1;
  const descs = [];
  const groups = [];
  const hulls = [];
  // outermost axles (ground hull of road vehicles)
  let ax = null;
  if (wheeled && (def.class === 'car' || def.class === 'truck' || def.class === 'bus') && !isTwoWheeler(def)) {
    let zF = -Infinity;
    let zR = Infinity;
    let rF = 0.3;
    let rR = 0.3;
    for (let i = 0; i < model.wheels.length; i++) {
      const w = model.wheels[i];
      const z = w.pos ? w.pos.z : 0;
      if (z > zF) {
        zF = z;
        rF = w.radius || 0.3;
      }
      if (z < zR) {
        zR = z;
        rR = w.radius || 0.3;
      }
    }
    if (zF - zR > 0.6) ax = { zF, rF, zR, rR };
  }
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
      if (ax && hy > 0.2 && hx > 0.3) {
        // hull points in body space (its translation stays 0)
        const hull = groundHull(R, hx, oy + hy, oy - hy, oz - hz, oz + hz, ax);
        if (hull) {
          hull.setTranslation(ox, 0, 0).setFriction(0.5).setRestitution(0.05).setDensity(0);
          hulls.push(hull);
          groups.push(NOT_GROUND);
          desc.setTranslation(ox, oy, oz).setFriction(0.5).setRestitution(0.05).setDensity(0);
          descs.push(desc);
          continue;
        }
      }
    }
    desc.setTranslation(ox, oy, oz).setFriction(0.5).setRestitution(0.05).setDensity(0);
    descs.push(desc);
    groups.push(0);
  }
  for (let i = 0; i < hulls.length; i++) {
    descs.push(hulls[i]);
    groups.push(GROUND_ONLY);
  }
  descs.groups = groups;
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

/**
 * applyColliderGroups(body, descs) — sets `descs.groups` (see colliderDescs) on the body's
 * colliders (G.physics.addBody gives all of them the same groups).
 */
export function applyColliderGroups(body, descs) {
  const gr = descs && descs.groups;
  if (!gr || !body) return;
  try {
    const n = Math.min(body.numColliders(), gr.length);
    for (let i = 0; i < n; i++) if (gr[i]) body.collider(i).setCollisionGroups(gr[i]);
  } catch (err) {
    reportError(err, 'vehicles', 'colliderGroups');
  }
}
