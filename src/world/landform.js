// MUGEN CITY — landform compatibility layer (pure helper, no system).
//
// The real island lives in island.js (layout) + heightfield.js (height pipeline). This file keeps
// the small surface the placeholder road generator (roadnet.js) imports: natural heights, the
// coast distance and the flat placeholder city plateau around the origin (world stage 1; the road
// network of stage 2 replaces it).

import { baseHeight as hfBase, coastAt } from './heightfield.js';

/** elevation of the flat placeholder city plateau (roads, lots) */
export const CITY_Y = 3;
/** radius of the flat placeholder plateau around the origin (downtown セントラル) */
export const PLATEAU_R = 900;
/** the plateau blends back into the natural terrain over this distance */
export const PLATEAU_BLEND = 260;

/** baseHeight(x, z) → natural terrain height (metres) before road / lot flattening */
export function baseHeight(x, z) {
  return hfBase(x, z);
}

/** coastDistance(x, z) → metres inland from the shoreline (negative at sea) */
export function coastDistance(x, z) {
  return coastAt(x, z);
}
