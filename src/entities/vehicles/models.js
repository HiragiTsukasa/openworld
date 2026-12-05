// MUGEN CITY — createVehicleModel dispatcher (ARCHITECTURE §10.1), also `G.vehicleModels`.
//
// FOUNDATION PLACEHOLDER — owned by the `vmodel` module later. Road classes are built by
// models_road.js, everything else by models_special.js. Other systems must not import this
// file: go through `G.vehicleModels.create(id, opts)` (what `G.vehicles.spawn` does).

import { G, registerSystem } from '../../core/game.js';
import { VEHICLE_DEFS, VEHICLE_IDS } from './defs.js';
import { buildRoadVehicle } from './models_road.js';
import { buildSpecialVehicle } from './models_special.js';

const ROAD = { car: true, truck: true, bus: true, bike: true, bicycle: true };
const warned = new Set();

/**
 * createVehicleModel(id, {color, seed, lod}) → model:
 *   {group, def, wheels:[{pivot, spin, radius, width, pos:{x,y,z}, front, left, steer}],
 *    doors:[{pivot, open (0..1 accessor), side}], setLights(state), setDamage(zone, amount),
 *    setColor(hex), setDirt(v), breakGlass(which), popTire(i), parts:{body, glass[], rotor,
 *    tailRotor, propeller, turret, barrel, hook, ...}, seats:[{pos, role}], exhausts:[Vector3],
 *    headlightPos:[Vector3], enginePos, colliders:[{shape, half, offset}], dispose()}
 * The group is not added to the scene. Unknown ids fall back to 'sedan' with one warning.
 * @param {string} id
 * @param {{color?: number, seed?: number, lod?: number}} [opts]
 * @returns {object}
 */
export function createVehicleModel(id, opts) {
  let def = VEHICLE_DEFS[id];
  if (!def) {
    if (!warned.has(id)) {
      warned.add(id);
      console.warn('[MUGEN] createVehicleModel: unknown vehicle id "' + id + '" (sedan used)');
    }
    def = VEHICLE_DEFS.sedan;
  }
  return ROAD[def.class] ? buildRoadVehicle(def, opts) : buildSpecialVehicle(def, opts);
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
  /** every vehicle id */
  ids: VEHICLE_IDS,

  init() {
    if (G.debug && G.debug.register) {
      // G.debug.showVehicle('sedan', {yaw}) → isolated model viewer for screenshots
      G.debug.register('showVehicle', (id, o) => {
        const model = createVehicleModel(id, o);
        model.setLights({ head: true, tail: true });
        return G.debug.showcase(model.group, o);
      });
    }
  },
});

export default vehicleModels;
