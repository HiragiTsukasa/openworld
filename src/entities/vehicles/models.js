// MUGEN CITY — createVehicleModel dispatcher (ARCHITECTURE §10.1), also `G.vehicleModels`.
// Owner: vmodel.
//
// Road vehicles (cars, trucks, buses, two-wheelers, trailers) are built by models_road.js with
// the Kit of modelkit.js; boats, aircraft and military / special vehicles by models_special.js.
// Blueprints are cached per (id, lod): every instance shares geometry and owns only a skeleton,
// a few materials and (once damaged) deformed copies, so a cached create costs well under 2 ms.
// Other systems must not import this file: go through `G.vehicleModels.create(id, opts)` (what
// `G.vehicles.spawn` does).

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../../core/game.js';
import { VEHICLE_DEFS, VEHICLE_IDS, ROAD_IDS, EXTRA_IDS, pickVehicleId, spawnWeight } from './defs.js';
import { buildRoadVehicle, roadBlueprint, isRoadDef } from './models_road.js';
import { buildSpecialVehicle } from './models_special.js';

const warned = new Set();

function resolveDef(id) {
  // a record without a model id (an old save, a wreck / preview item with no `id`): the sedan,
  // quietly — G.debug.log names it in dev builds; only a real unknown id is worth a warning
  if (typeof id !== 'string' || !id) {
    if (!warned.has('(none)')) {
      warned.add('(none)');
      if (G.debug && G.debug.log) G.debug.log('vehicleModels', 'createVehicleModel: no vehicle id (' + String(id) + '), sedan used');
    }
    return VEHICLE_DEFS.sedan;
  }
  let def = Object.prototype.hasOwnProperty.call(VEHICLE_DEFS, id) ? VEHICLE_DEFS[id] : null;
  if (!def) {
    if (!warned.has(id)) {
      warned.add(id);
      console.warn('[MUGEN] createVehicleModel: unknown vehicle id "' + id + '" (sedan used)');
    }
    def = VEHICLE_DEFS.sedan;
  }
  return def;
}

/**
 * createVehicleModel(id, {color, color2, color3, seed, lod}) → model:
 *   {group, def, lod, wheels:[{pivot, spin, tyre, radius, width, pos:{x,y,z}, front, left, steer}],
 *    doors:[{pivot, open (0..1 accessor), side, seat}], joints:{name: {open}}, setLights(state),
 *    setDamage(zone, amount), setColor(hex, hex2?, hex3?), setDirt(v), breakGlass(which, stage?),
 *    popTire(i), repairTires(), setJoint(name, v), parts:{body, glass[], …bones, anchors},
 *    seats:[{pos, role}], exhausts:[Vector3], headlightPos:[Vector3], taillightPos, sirenPos,
 *    enginePos, colliders:[{shape, half, offset}], info:{tris, drawCalls}, dispose()}
 * The group is not added to the scene. Unknown ids fall back to 'sedan' with one warning.
 * @param {string} id
 * @param {{color?: number, color2?: number, color3?: number, seed?: number, lod?: number}} [opts]
 * @returns {object}
 */
export function createVehicleModel(id, opts) {
  const def = resolveDef(id);
  return isRoadDef(def) ? buildRoadVehicle(def, opts) : buildSpecialVehicle(def, opts);
}

/**
 * prewarm(ids?, lods?) — builds the cached blueprints in the background (G.jobs, one per step)
 * so the first spawn of each road vehicle does not hitch.
 * @param {string[]} [ids]
 * @param {number[]} [lods]
 */
function prewarm(ids, lods) {
  const list = ids || ROAD_IDS;
  const ls = lods || [1, 0];
  const work = function* () {
    for (let l = 0; l < ls.length; l++) {
      for (let i = 0; i < list.length; i++) {
        const def = VEHICLE_DEFS[list[i]];
        if (def && isRoadDef(def)) {
          try {
            roadBlueprint(def, ls[l]);
          } catch (err) {
            reportError(err, 'vmodel', 'prewarm ' + list[i]);
          }
        }
        yield;
      }
    }
  };
  if (G.jobs && typeof G.jobs.add === 'function') G.jobs.add(work, { priority: -1, key: 'vmodel:prewarm' });
  else for (const _ of work()) void _;
}

/** line-up of models for screenshots: returns the group (models are disposed with lineup(null)) */
let lineupModels = [];
function lineup(ids, o) {
  for (let i = 0; i < lineupModels.length; i++) lineupModels[i].dispose();
  lineupModels = [];
  if (!ids) return null;
  const opts = o || {};
  const group = new THREE.Group();
  const cols = opts.cols || 4;
  let x = 0;
  let z = 0;
  let rowDepth = 0;
  for (let i = 0; i < ids.length; i++) {
    const m = createVehicleModel(ids[i], { seed: i * 7 + 3, lod: opts.lod || 0 });
    if (opts.lights) m.setLights({ head: true, tail: true });
    const w = m.def.dims.width + (opts.gap || 1.2);
    if (i % cols === 0 && i > 0) {
      x = 0;
      z -= rowDepth + (opts.gap || 1.2);
      rowDepth = 0;
    }
    m.group.position.set(x + w / 2, 0, z - m.def.dims.length / 2);
    x += w;
    rowDepth = Math.max(rowDepth, m.def.dims.length);
    group.add(m.group);
    lineupModels.push(m);
  }
  const box = new THREE.Box3().setFromObject(group);
  const c = box.getCenter(new THREE.Vector3());
  for (let i = 0; i < group.children.length; i++) {
    group.children[i].position.x -= c.x;
    group.children[i].position.z -= c.z;
  }
  return group;
}

/**
 * frame(object, length, width, height, opts) — G.debug.showcase framed on a footprint as seen
 * from opts.yaw / opts.pitch (tighter than the bounding sphere; the glow geometry reports the
 * body box, not its light cones). opts.distance overrides.
 */
function frame(obj, length, width, height, opts) {
  const r = G.debug.showcase(obj, opts);
  if (!r || opts.distance > 0) return r;
  const cam = r.camera;
  const yaw = opts.yaw !== undefined ? opts.yaw : 0.7;
  const pitch = opts.pitch !== undefined ? opts.pitch : 0.28;
  const sy = Math.abs(Math.sin(yaw));
  const cy = Math.abs(Math.cos(yaw));
  const ex = (sy * length + cy * width) / 2;
  const ey = (height * Math.cos(pitch) + (cy * length + sy * width) * Math.sin(pitch)) / 2;
  const vH = Math.tan((cam.fov * Math.PI) / 360);
  const hH = vH * cam.aspect;
  const depth = ((cy * length + sy * width) / 2) * Math.cos(pitch);
  const dist = Math.max(ex / hH, ey / vH) * 1.1 + depth * 0.3;
  return G.debug.showcase(obj, Object.assign({}, opts, { distance: dist }));
}

export const vehicleModels = registerSystem({
  name: 'vehicleModels',
  order: 61,

  /** create(id, opts) → model (same as the exported createVehicleModel). */
  create: createVehicleModel,
  /** the module export under its contract name (ARCHITECTURE §10.1) */
  createVehicleModel,
  /** vehicle definitions by id */
  defs: VEHICLE_DEFS,
  /** every drivable vehicle id */
  ids: VEHICLE_IDS,
  /** road vehicle ids (cars, trucks, buses, two-wheelers) */
  roadIds: ROAD_IDS,
  /** model-only ids (trailer) */
  extraIds: EXTRA_IDS,
  /** pickVehicleId(random, {district, hour, purpose, classes}) → weighted id for ambient spawning */
  pickId: pickVehicleId,
  /** spawnWeight(def, ctx) → relative ambient spawn weight */
  spawnWeight,
  prewarm,
  /** blueprint stats {tris, glowTris, drawCalls} of a road id / lod (builds it when needed) */
  stats(id, lod) {
    const def = resolveDef(id);
    if (!isRoadDef(def)) return null;
    const bp = roadBlueprint(def, lod === 1 ? 1 : 0);
    return { tris: bp.tris, glowTris: bp.glowTris, drawCalls: bp.drawCalls };
  },
  lineup,

  init() {
    if (G.debug && G.debug.register) {
      // G.debug.showVehicle('sedan', {yaw, lod, night, doors, damage}) → isolated model viewer
      G.debug.register('showVehicle', (id, o) => {
        const opts = o || {};
        if (this._shown) this._shown.dispose();
        const model = createVehicleModel(id, opts);
        this._shown = model;
        model.setLights({ head: opts.lights !== false, tail: opts.lights !== false, brake: !!opts.brake, siren: opts.siren ? 0.3 : false, interior: !!opts.interior });
        if (opts.doors) for (let i = 0; i < model.doors.length; i++) model.doors[i].open = opts.doors;
        if (opts.joints) for (const k in opts.joints) if (model.setJoint) model.setJoint(k, opts.joints[k]);
        if (opts.damage) model.setDamage(opts.damageZone || 'front', opts.damage);
        if (opts.dirt) model.setDirt(opts.dirt);
        const d = model.def.dims;
        return frame(model.group, d.length, d.width, d.height, opts);
      });
      // G.debug.vehicleLineup(ids?, {cols, lod, lights, yaw, pitch}) → every road model in a grid
      G.debug.register('vehicleLineup', (ids, o) => {
        const opts = Object.assign({ yaw: 0.12, pitch: 0.75, cols: 5 }, o || {});
        const g = lineup(ids || ROAD_IDS, opts);
        if (!g) return null;
        const box = new THREE.Box3().setFromObject(g);
        const size = box.getSize(new THREE.Vector3());
        return frame(g, size.z, size.x, size.y, opts);
      });
    }
    if (!(G.flags && G.flags.test)) prewarm();
  },
});

export default vehicleModels;
