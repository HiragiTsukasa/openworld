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

/**
 * baseHeight(x, z) → ground height the placeholder roads follow: the natural terrain with the flat
 * city plateau (CITY_Y inside PLATEAU_R, blending back over PLATEAU_BLEND)
 */
export function baseHeight(x, z) {
  const r2 = x * x + z * z;
  if (r2 <= PLATEAU_R * PLATEAU_R) return CITY_Y;
  const h = hfBase(x, z);
  const R = PLATEAU_R + PLATEAU_BLEND;
  if (r2 >= R * R) return h;
  const u = (Math.sqrt(r2) - PLATEAU_R) / PLATEAU_BLEND;
  return CITY_Y + (h - CITY_Y) * u * u * (3 - 2 * u);
}

/** coastDistance(x, z) → metres inland from the shoreline (negative at sea) */
export function coastDistance(x, z) {
  return coastAt(x, z);
}
