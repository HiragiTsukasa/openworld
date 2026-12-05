// MUGEN CITY — ground cover of 無限島 (pure helper, no system): terrain splat weights, macro
// tint, surface names and biomes. One function (`splatAt`) drives the terrain shader attributes,
// `G.world.surfaceAt`, `G.world.biomeAt` and the map colours, so all of them agree.

import * as HF from './heightfield.js';
import { DISTRICT_DEFS } from './island.js';

/** terrain layers (order = texture array layer = splat attribute slot) */
export const LAYERS = ['grass', 'grass_dry', 'forest_floor', 'farmland', 'dirt', 'mud', 'sand', 'gravel', 'rock', 'cliff', 'snow', 'concrete'];
export const L = {
  GRASS: 0, DRY: 1, FOREST: 2, FARM: 3, DIRT: 4, MUD: 5, SAND: 6, GRAVEL: 7, ROCK: 8, CLIFF: 9, SNOW: 10, CONCRETE: 11,
};
/** surface name per layer (G.world.surfaceAt vocabulary) */
export const LAYER_SURFACE = ['grass', 'grass', 'grass', 'dirt', 'dirt', 'mud', 'sand', 'dirt', 'rock', 'rock', 'snow', 'concrete'];
/** fallback linear-ish sRGB colours per layer (map / far colours before textures exist) */
export const LAYER_COLOR = [
  [0.33, 0.45, 0.2], [0.58, 0.52, 0.31], [0.27, 0.24, 0.16], [0.42, 0.33, 0.23], [0.45, 0.36, 0.26], [0.25, 0.2, 0.14],
  [0.85, 0.77, 0.6], [0.55, 0.53, 0.5], [0.48, 0.47, 0.45], [0.5, 0.45, 0.4], [0.93, 0.95, 0.98], [0.62, 0.61, 0.58],
];
export const SNOWLINE = 545;

const CH = HF.CH;
const reg = new Float32Array(16);
let hooks = { lotAt: null, water: null };

/** hooks: {lotAt(x, z) → lot | null, water(x, z, out) → out {level, dist, kind} (nearest inland water)} */
export function setHooks(h) {
  hooks = Object.assign({ lotAt: null, water: null }, h || {});
}

function smooth(e0, e1, x) {
  let t = (x - e0) / (e1 - e0);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

function hash(ix, iz) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const _w = { level: -Infinity, dist: Infinity, kind: 0, width: 0 };

/**
 * splatAt(x, z, h, ny, out) → out (Float32Array ≥ 16):
 *   out[0..11]  layer weights (sum 1, order of LAYERS)
 *   out[12..14] macro tint (rgb multipliers ≈ 0.75..1.2)
 *   out[15]     wetness of the ground (shore / river bank / wetland, 0..1)
 * h = final ground height, ny = y of the ground normal (1 = flat).
 */
export function splatAt(x, z, h, ny, out) {
  for (let i = 0; i < 16; i++) out[i] = 0;
  out[12] = out[13] = out[14] = 1;
  if (!HF.state.ready) {
    out[0] = 1;
    return out;
  }
  const nz = HF.noise();
  const a = nz.a;
  HF.region(x, z, reg);
  const slope = 1 - ny;
  const coast = HF.coastAt(x, z);
  const n1 = a.s(x / 47, z / 47);
  const n2 = a.s(x / 173 + 3.1, z / 173 - 7.3);
  const n3 = a.s(x / 13 - 1.7, z / 13 + 4.2);
  let wet = 0;

  // ---- under water / shore
  if (h < 0.05 && coast < 40) {
    const d = -h;
    // shallow: clean sand with ripples; deeper: silt (mud) and gravel patches
    out[L.SAND] = 1 - smooth(6, 22, d + n2 * 4);
    out[L.MUD] = (1 - out[L.SAND]) * 0.7;
    out[L.GRAVEL] = (1 - out[L.SAND]) * 0.3 + reg[CH.CLIFF] * 0.6 * smooth(0, 0.4, n1);
    out[L.ROCK] = reg[CH.CLIFF] * smooth(0.1, 0.6, n2) * 0.8 + smooth(0.12, 0.25, slope);
    wet = 1;
    return finish(out, x, z, h, wet, a);
  }

  const di = HF.districtIndex(x, z);
  const dd = di < 255 ? DISTRICT_DEFS[di] : null;
  const desert = reg[CH.DESERT];
  const forest = reg[CH.FOREST];
  const farm = reg[CH.FARM];
  const wetland = reg[CH.WET];
  const city = reg[CH.CITY];
  const beach = reg[CH.BEACH];
  const flat = reg[CH.FLATW];

  // ---- base vegetation: grass ↔ dry grass by moisture
  const moist = 0.6 + 0.24 * n2 + 0.3 * forest + 0.5 * wetland - 0.9 * desert - 0.25 * smooth(30, 0, coast) - 0.25 * smooth(200, 420, h);
  const dry = smooth(0.7, 0.2, moist + 0.16 * n1);
  out[L.GRASS] = 1 - dry;
  out[L.DRY] = dry;

  // forest floor under the canopy regions
  if (forest > 0.05) {
    const f = smooth(0.15, 0.6, forest + 0.35 * n2 + 0.15 * n1) * (1 - smooth(470, 560, h)) * (1 - desert);
    mix(out, L.FOREST, f * 0.85);
  }

  // farmland: patchwork of fields (rotated grid, hashed crop per field)
  if (farm > 0.05 && slope < 0.12) {
    const ang = 0.45 + 0.4 * a.s(x / 2600, z / 2600);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const u = (x * c + z * s) / 74;
    const v = (-x * s + z * c) / 150;
    const iu = Math.floor(u);
    const iv = Math.floor(v);
    const fu = u - iu;
    const fv = v - iv;
    const edge = Math.min(fu, 1 - fu) * 74 < 2.2 || Math.min(fv, 1 - fv) * 150 < 2.2;
    const r = hash(iu, iv);
    const f = smooth(0.25, 0.55, farm + 0.2 * n2) * (1 - slope * 6) * (1 - city * 0.8);
    if (f > 0) {
      if (edge) mix(out, L.GRASS, f * 0.9);
      else if (r < 0.34) mix(out, L.FARM, f);
      else if (r < 0.55) {
        mix(out, L.GRASS, f);
        out[12] *= 1 - 0.12 * f;
        out[13] *= 1 + 0.1 * f;
        out[14] *= 1 - 0.2 * f;
      } else if (r < 0.75) {
        mix(out, L.DRY, f);
        out[12] *= 1 + 0.15 * f;
        out[13] *= 1 + 0.08 * f;
        out[14] *= 1 - 0.25 * f;
      } else if (r < 0.87) mix(out, L.DIRT, f * 0.8);
      else mix(out, L.GRASS, f * 0.6);
    }
  }

  // wetlands: mud flats and reeds
  if (wetland > 0.05) {
    const m = smooth(0.2, 0.7, wetland + 0.4 * n1) * smooth(9, 2, h);
    mix(out, L.MUD, m * 0.75);
    wet = Math.max(wet, m * 0.8);
  }

  // desert: sand dunes, gravel plains, dirt
  if (desert > 0.02) {
    const dune = reg[CH.DUNE];
    // soft transitions: sand sheets over a reddish gravel / hardpan plain (low contrast)
    const sand = smooth(-0.1, 0.7, dune + 0.3 * n2 + 0.25 + 0.15 * n1) * desert;
    // the hardpan replaces the base cover (no dry grass left in the core desert)
    mix(out, L.GRAVEL, desert * (0.78 + 0.22 * smooth(-0.3, 0.5, n1)));
    mix(out, L.DIRT, desert * (0.3 + 0.1 * n3));
    mix(out, L.SAND, sand);
    // warm desert tint (the plain reads ochre, not dark brown)
    const pale = desert * (1 - sand);
    out[12] *= 1 + 0.07 * desert + 0.1 * pale;
    out[13] *= 1 - 0.13 * desert + 0.03 * pale;
    out[14] *= 1 - 0.4 * desert;
  }

  // city ground: worn grass, dirt and concrete patches between the lots
  if (dd && (dd.kind === 'city' || dd.kind === 'town')) {
    const k = dd.density;
    mix(out, L.DIRT, smooth(0.2, 0.9, n1 + k * 0.3) * 0.35 * k);
    if (dd.style === 'industrial' || dd.style === 'port' || dd.type === 'military' || dd.style === 'airport') mix(out, L.GRAVEL, 0.45 + 0.3 * n2);
    else if (k > 0.7) mix(out, L.CONCRETE, smooth(0, 0.6, n2 + 0.2) * 0.55);
  }
  if (hooks.lotAt && flat > 0.3) {
    const lot = hooks.lotAt(x, z);
    if (lot) {
      const zn = lot.zone;
      if (zn === 'park') mix(out, L.GRASS, 0.95);
      else if (zn === 'plaza' || zn === 'parking') mix(out, L.CONCRETE, 1);
      else if (zn === 'farm') mix(out, L.FARM, 0.9);
      else if (zn === 'industrial' || zn === 'special') mix(out, L.GRAVEL, 0.7);
      else if (zn === 'commercial' || zn === 'office') mix(out, L.CONCRETE, 0.8);
      else mix(out, L.DIRT, 0.35);
    }
  }

  // inland water banks: sand / gravel / mud shores
  if (hooks.water) {
    const w = hooks.water(x, z, _w);
    if (w.dist < 26) {
      const k = 1 - smooth(2, 26, w.dist + n1 * 5);
      if (w.kind === 1) mix(out, L.GRAVEL, k * 0.55);
      if (w.kind === 2) mix(out, L.SAND, k * 0.45);
      mix(out, L.MUD, k * 0.35);
      wet = Math.max(wet, k);
      if (h < w.level) {
        mix(out, L.MUD, 0.6);
        mix(out, L.GRAVEL, 0.4);
        wet = 1;
      }
    }
  }

  // beaches: sand band along the shore (dunes behind); rocky coves elsewhere
  {
    const bw = Math.max(8, reg[CH.BEACHW]) * beach + 7 * (1 - beach);
    const sb = 1 - smooth(bw * 0.65, bw * 1.15, coast + n1 * 9);
    if (sb > 0) {
      const rocky = (1 - beach) * smooth(-0.1, 0.5, n2);
      mix(out, L.SAND, sb * (1 - rocky * 0.8));
      if (rocky > 0) mix(out, L.GRAVEL, sb * rocky * 0.5);
    }
    if (coast < 16) wet = Math.max(wet, 1 - smooth(0, 16, coast));
  }

  // 焔島: barren volcanic rock and dark ash above the green foot of the volcano
  {
    const vx = x - 1500;
    const vz = z - 6000;
    const dv = Math.sqrt(vx * vx + vz * vz);
    if (dv < 1500) {
      const k = smooth(1450, 950, dv + 160 * n2) * smooth(18, 110, h + 40 * n1);
      if (k > 0) {
        mix(out, L.GRAVEL, k * 0.55);
        mix(out, L.ROCK, k * smooth(-0.3, 0.6, n3 + n1) * 0.6);
        const g = 1 - 0.5 * k;
        out[12] *= g * (1 + 0.08 * k);
        out[13] *= g * 0.96;
        out[14] *= g * 0.92;
      }
    }
  }

  // mountains: rock outcrops at altitude, scree, snow above the snow line
  const mtn = reg[CH.MTN];
  if (mtn > 40 || h > 300) {
    const r = smooth(330, 600, h + 120 * n2) * smooth(-0.2, 0.5, n1 + 0.3);
    mix(out, L.ROCK, r * 0.75);
    if (h > 380) mix(out, L.GRAVEL, smooth(380, 520, h) * smooth(0.2, 0.7, n3) * 0.4);
  }

  // slopes: rock on steep ground, cliffs on very steep ground
  // (dune slip faces stay sand up to ~40°)
  const duneK = desert * smooth(0.15, 0.55, reg[CH.DUNE] + 0.2 * n2);
  const rock = smooth(0.11, 0.23, slope + 0.03 * n3) * (1 - duneK * smooth(0.36, 0.2, slope));
  if (rock > 0) mix(out, desert > 0.3 ? L.CLIFF : L.ROCK, rock);
  const cliffw = smooth(0.26, 0.4, slope + 0.04 * n1) * (1 - duneK * 0.85);
  if (cliffw > 0) mix(out, L.CLIFF, cliffw);
  // 赤岩: red sandstone walls in the desert / canyon
  if (desert > 0.3) {
    const red = desert * Math.max(rock, cliffw) * (0.75 + 0.25 * n2);
    out[12] *= 1 + 0.16 * red;
    out[13] *= 1 - 0.14 * red;
    out[14] *= 1 - 0.3 * red;
  }

  // snow cap (not on cliffs)
  const sl = SNOWLINE + 45 * n2 + 20 * n1;
  if (h > sl - 40) {
    const s = smooth(sl - 30, sl + 25, h) * (1 - smooth(0.2, 0.36, slope));
    mix(out, L.SNOW, s);
  }

  return finish(out, x, z, h, wet, a);
}

function mix(out, layer, k) {
  if (k <= 0) return;
  if (k > 1) k = 1;
  const keep = 1 - k;
  for (let i = 0; i < 12; i++) out[i] *= keep;
  out[layer] += k;
}

function finish(out, x, z, h, wet, a) {
  // normalise
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += out[i];
  if (sum <= 1e-6) {
    out[0] = 1;
    sum = 1;
  }
  for (let i = 0; i < 12; i++) out[i] /= sum;
  // macro brightness / hue variation (breaks up texture repetition at distance)
  const v = a.s(x / 260 + 11.3, z / 260 - 5.7) * 0.6 + a.s(x / 61, z / 61) * 0.4;
  // bare rock reads as weathered grey-brown stone, darker in the gullies of big faces
  const rk = out[L.ROCK] + out[L.CLIFF] * 0.8 + out[L.GRAVEL] * 0.35;
  if (rk > 0) {
    const g = 1 - rk * (0.34 + 0.08 * v);
    out[12] *= g * (1 + 0.05 * rk);
    out[13] *= g;
    out[14] *= g * (1 - 0.07 * rk);
  }
  const b = 1 + 0.1 * v;
  out[12] *= b * (1 + 0.04 * v);
  out[13] *= b;
  out[14] *= b * (1 - 0.04 * v);
  out[15] = wet;
  return out;
}

/** dominantLayer(out) → layer index with the largest weight */
export function dominantLayer(out) {
  let best = 0;
  let bw = -1;
  for (let i = 0; i < 12; i++) {
    if (out[i] > bw) {
      bw = out[i];
      best = i;
    }
  }
  return best;
}
