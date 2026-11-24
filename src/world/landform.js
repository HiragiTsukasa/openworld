// MUGEN CITY — placeholder island landform (pure functions, deterministic from CONFIG.WORLD_SEED).
//
// The placeholder island: a flat city plateau (y = CITY_Y) out to PLATEAU_R, gentle fbm hills
// between the plateau and the coast, a beach ring, then the sea floor. The real `world` module
// replaces this file; everything else only talks to G.world / G.roads / G.chunks.
//
// Pure helper module (no system): safe to import from the world system modules.

import { CONFIG } from '../core/config.js';
import { simplex2, fbm2 } from '../core/rng.js';

/** elevation of the flat city plateau (roads, lots) */
export const CITY_Y = 3;
/** radius of the flat plateau around the origin */
export const PLATEAU_R = 900;
/** hills reach their full height beyond this radius */
export const HILL_R = 1500;
/** mean coast radius */
export const ISLAND_R = 3000;
/** width of the beach band */
export const BEACH_W = 125;
/** deepest sea floor */
export const SEA_FLOOR = -60;
/** beyond this radius the sea floor is always SEA_FLOOR (no noise evaluated) */
export const OCEAN_R = 3840;

function smooth(e0, e1, x) {
  let t = (x - e0) / (e1 - e0);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

/**
 * coastDistance(x, z) → meters inland from the shoreline (negative = out at sea).
 */
export function coastDistance(x, z) {
  const S = CONFIG.WORLD_SEED | 0;
  return ISLAND_R + 220 * simplex2(x / 1200, z / 1200, S + 11) + 50 * simplex2(x / 320, z / 320, S + 12) - Math.sqrt(x * x + z * z);
}

/**
 * baseHeight(x, z) → natural terrain height in meters (before roads / lots flatten it).
 */
export function baseHeight(x, z) {
  const r2 = x * x + z * z;
  if (r2 <= PLATEAU_R * PLATEAU_R) return CITY_Y;
  if (r2 >= OCEAN_R * OCEAN_R) return SEA_FLOOR;
  const S = CONFIG.WORLD_SEED | 0;
  const r = Math.sqrt(r2);
  const d = ISLAND_R + 220 * simplex2(x / 1200, z / 1200, S + 11) + 50 * simplex2(x / 320, z / 320, S + 12) - r;
  if (d <= 0) {
    const o = -d;
    const h = -(o * 0.045 + (o * o) / 9000);
    return h < SEA_FLOOR ? SEA_FLOOR : h;
  }
  let h = CITY_Y;
  if (d < BEACH_W) {
    const u = 1 - d / BEACH_W;
    h = CITY_Y * (1 - u * u);
  }
  const amp = smooth(BEACH_W * 0.8, 700, d) * smooth(PLATEAU_R, HILL_R, r);
  if (amp > 0) {
    const b = 0.5 + 0.5 * fbm2(x / 820, z / 820, 4, 2, 0.5, S + 21);
    h += amp * (5 + 46 * b * b + 2.4 * simplex2(x / 95, z / 95, S + 31) + 0.6 * simplex2(x / 24, z / 24, S + 32));
  }
  return h;
}

/**
 * Districts of the placeholder island. `districtIndexAt` returns an index into this array.
 * Fields: id, name (JP), type, wealth 0..1, density 0..1, biome, color (map tint),
 * center {x, z}, radius (rough extent, meters).
 */
export const DISTRICTS = [
  { id: 'central', name: 'セントラル', type: 'downtown', wealth: 0.8, density: 1, biome: 'urban', color: '#9aa0b8', center: { x: 0, z: 0 }, radius: 310 },
  { id: 'residential', name: '住宅街', type: 'residential', wealth: 0.55, density: 0.6, biome: 'suburb', color: '#b9b08f', center: { x: -330, z: 0 }, radius: 620 },
  { id: 'industrial', name: '工業地帯', type: 'industrial', wealth: 0.3, density: 0.45, biome: 'industrial', color: '#a39a92', center: { x: 480, z: 0 }, radius: 520 },
  { id: 'beach', name: 'ムゲン浜', type: 'beach', wealth: 0.6, density: 0.12, biome: 'beach', color: '#e6d6a4', center: { x: 0, z: 0 }, radius: 3300 },
  { id: 'countryside', name: '里山', type: 'rural', wealth: 0.35, density: 0.05, biome: 'forest', color: '#7fae62', center: { x: 0, z: 0 }, radius: 3000 },
];

/** half size of the downtown square */
export const CENTRAL_HALF = 220;
/** land closer than this to the shoreline belongs to the beach district */
export const BEACH_DISTRICT_W = 260;

/**
 * districtIndexAt(x, z) → index into DISTRICTS, or -1 over the ocean.
 */
export function districtIndexAt(x, z) {
  const r2 = x * x + z * z;
  if (r2 <= PLATEAU_R * PLATEAU_R) {
    if (x <= CENTRAL_HALF && x >= -CENTRAL_HALF && z <= CENTRAL_HALF && z >= -CENTRAL_HALF) return 0;
    return x > CENTRAL_HALF ? 2 : 1;
  }
  if (r2 >= OCEAN_R * OCEAN_R) return -1;
  const d = coastDistance(x, z);
  if (d <= 0) return -1;
  return d < BEACH_DISTRICT_W ? 3 : 4;
}

/**
 * biomeOf(x, z, h) → biome id for a point with final ground height h (ARCHITECTURE §8.2).
 */
export function biomeOf(x, z, h) {
  if (h < CONFIG.SEA_LEVEL) return 'ocean';
  const di = districtIndexAt(x, z);
  if (di < 0) return 'ocean';
  if (di === 0) return 'urban';
  if (di === 1) return 'suburb';
  if (di === 2) return 'industrial';
  if (di === 3) return coastDistance(x, z) < BEACH_W * 1.05 ? 'beach' : 'farmland';
  if (h > 42) return 'mountain';
  const S = CONFIG.WORLD_SEED | 0;
  return simplex2(x / 260, z / 260, S + 44) > 0.05 ? 'forest' : 'farmland';
}

/**
 * groundCover(x, z, h, out) → out [sand, rock, dirt, concrete, tint]. Texture weights of the
 * natural ground at a point (grass = 1 - sum of the four weights) and a brightness tint
 * (≈ 0.45..1.05). Shared by the terrain mesh and `G.world.surfaceAt` so both agree.
 * @param {number} x @param {number} z @param {number} h final ground height
 * @param {Float32Array|number[]} out
 */
export function groundCover(x, z, h, out) {
  const S = CONFIG.WORLD_SEED | 0;
  let sand = 0;
  let rock = 0;
  let dirt = 0;
  let conc = 0;
  let tint = 0.95 + 0.09 * simplex2(x / 61, z / 61, S + 41);
  const r2 = x * x + z * z;
  if (r2 <= PLATEAU_R * PLATEAU_R) {
    const edge = 1 - smooth(PLATEAU_R - 230, PLATEAU_R - 40, Math.sqrt(r2));
    if (x <= CENTRAL_HALF + 6 && x >= -CENTRAL_HALF - 6 && z <= CENTRAL_HALF + 6 && z >= -CENTRAL_HALF - 6) {
      conc = 0.92;
    } else if (x > CENTRAL_HALF) {
      conc = 0.5 * edge;
      dirt = 0.32 * edge;
    } else {
      dirt = 0.14 * edge * (0.5 + 0.5 * simplex2(x / 40, z / 40, S + 42));
    }
  } else if (r2 >= OCEAN_R * OCEAN_R) {
    sand = 1;
  } else {
    const d = coastDistance(x, z);
    if (d < BEACH_W * 1.1) sand = 1 - smooth(BEACH_W * 0.72, BEACH_W * 1.1, d);
    rock = smooth(36, 50, h) * 0.85;
    dirt = smooth(0.3, 0.7, simplex2(x / 150, z / 150, S + 43)) * 0.65;
  }
  if (h < 0) {
    sand = 1;
    let k = -h / 24;
    if (k > 1) k = 1;
    tint *= 1 - 0.55 * k;
  }
  // priorities: sand > rock > concrete > dirt
  rock *= 1 - sand;
  conc *= 1 - sand - rock;
  dirt *= 1 - sand - rock - conc;
  out[0] = sand;
  out[1] = rock;
  out[2] = dirt;
  out[3] = conc;
  out[4] = tint;
  return out;
}

const COVER_NAMES = ['sand', 'rock', 'dirt', 'concrete'];

/**
 * coverName(cover) → 'grass' | 'sand' | 'rock' | 'dirt' | 'concrete' (dominant weight).
 * @param {ArrayLike<number>} cover result of groundCover()
 */
export function coverName(cover) {
  let best = 1 - cover[0] - cover[1] - cover[2] - cover[3];
  let name = 'grass';
  for (let i = 0; i < 4; i++) {
    if (cover[i] > best) {
      best = cover[i];
      name = COVER_NAMES[i];
    }
  }
  return name;
}
