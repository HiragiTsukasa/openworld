// MUGEN CITY — special vehicle models: boats, aircraft, armour and future craft (vmodel stage 2).
//
// Every special id is built on the shared Kit (modelkit.js): one skinned paint / detail / glass /
// light / glow mesh set per instance plus the per-instance extras of models_special_kit.js
// (rotor / propeller blur discs, scrolling track treads, gear / control-surface / turret API).
// Builders live in models_boats.js, models_air.js, models_armor.js and models_future.js and are
// picked by def.flags.body. Blueprints are cached per vehicle id and LOD.

import { Kit } from './modelkit.js';
import { finishSpecial, instantiateSpecial, newSx } from './models_special_kit.js';
import { buildSpeedboat, buildJetski, buildFishing, buildYacht } from './models_boats.js';
import { buildHeli, buildPropPlane, buildJet } from './models_air.js';
import { buildTank, buildApc } from './models_armor.js';
import { buildHover, buildUfo } from './models_future.js';

const BUILDERS = {
  speedboat: buildSpeedboat,
  jetski: buildJetski,
  fishing: buildFishing,
  yacht: buildYacht,
  heli: buildHeli,
  prop: buildPropPlane,
  jet: buildJet,
  tank: buildTank,
  apc: buildApc,
  hover: buildHover,
  ufo: buildUfo,
};

/** bodies without a builder of their own fall back by class */
const CLASS_FALLBACK = { boat: buildSpeedboat, heli: buildHeli, plane: buildPropPlane, tank: buildTank, special: buildHover };

const kitCache = new Map();

/**
 * specialBlueprint(def, lod) → cached Kit blueprint (+ extras) for a special vehicle id / lod.
 * @param {object} def
 * @param {number} lod 0 | 1
 */
export function specialBlueprint(def, lod) {
  const l = lod === 1 ? 1 : 0;
  const key = def.id + '|' + l;
  let bp = kitCache.get(key);
  if (bp) return bp;
  const build = BUILDERS[def.flags.body] || CLASS_FALLBACK[def.class] || buildHover;
  const k = new Kit(def, l);
  const sx = build(k, def) || newSx();
  // def.livery overrides the builder's default accent colours
  if (def.livery) {
    if (def.livery.c2 !== undefined) k.livery.c2 = def.livery.c2;
    if (def.livery.c3 !== undefined) k.livery.c3 = def.livery.c3;
  }
  bp = finishSpecial(k, sx);
  kitCache.set(key, bp);
  return bp;
}

/**
 * buildSpecialVehicle(def, opts) → model for classes boat | heli | plane | tank | special.
 * @param {object} def vehicle definition
 * @param {{color?: number, seed?: number, lod?: number}} [opts]
 */
export function buildSpecialVehicle(def, opts) {
  const o = opts || {};
  return instantiateSpecial(specialBlueprint(def, o.lod), o);
}

export default buildSpecialVehicle;
