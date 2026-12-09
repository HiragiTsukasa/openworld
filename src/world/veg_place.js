// MUGEN CITY — deterministic vegetation placement (helper of G.vegetation, module `veg`).
//
// Per 256 m chunk, from world queries only (no other provider's chunk data):
//   * a 17² coarse grid of ground cover (terrain splat weights: forest floor, grass, dry grass,
//     farmland, sand, mud, rock, snow …), approximate heights / slopes, districts,
//   * trees on a jittered 6 m grid: forest density (splat forest weight × clearing noise ×
//     altitude × slope) + meadow scatter, riparian willows, coastal pines, desert cactus,
//     wetland snags, species stands from low-frequency noise; composed plantings (parks: sakura
//     avenues + clusters; house gardens; shrine cedar groves; arterial median street trees;
//     orchards; beach-resort palms; rural tree lines),
//   * plants (LOD 0 only) on a 3.2 m grid: ferns / bushes / meadow grass / flowers / reeds / dry
//     shrubs / desert barrels / beach shells + driftwood / seaweed / lotus / rocks + boulders,
//     park hedges / azaleas / flower beds, garden shrubs, crop rows (rice / vegetables / corn)
//     oriented with the fields.
// Exclusions: road + sidewalk corridors (with clearance, bridge decks included), building lots
// (except parks / house gardens / farms), building footprints, water (except water plants),
// runways / the airport, landmark sites, steep cliffs, snow.
// Instance records: STRIDE floats [x, y, z, yaw, scale, code (species*8+variant), tint 0..1, rank 0..1].

import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { hash2, simplex2 } from '../core/rng.js';
import { SP, SPECIES, pack } from './veg_species.js';
import * as SURF from './surface.js';
import { isLandmarkLot } from './bld_shared.js';
import { placeChunk, buildRoadIndex } from './prop_place.js';
import { DEFS, KIND_LIST } from './prop_defs.js';

export const STRIDE = 8;
const CHUNK = 256;
const HALF = 8192;
const CG = 17; // coarse grid samples per side (16 m)
const CS = CHUNK / (CG - 1);
// cover channels (G.world.groundLayers order) + extras
const FOREST = 2, GRASS = 0, DRY = 1, FARM = 3, DIRT = 4, MUD = 5, SAND = 6, GRAVEL = 7, ROCK = 8, CLIFF = 9, SNOW = 10, CONC = 11;
const NCH = 20; // 16 splat + h, ny, coast, district index
const H_ = 16, NY = 17, COAST = 18, DIST = 19;

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rnd = (x, z, s) => (hash2(x | 0, z | 0, s) >>> 0) / 4294967296;

// ------------------------------------------------------------------------------------------------
// ground cover sampling (no 4 m height tile fills: approximate heights)
// ------------------------------------------------------------------------------------------------
const _cv = new Float32Array(16);
let splatOk = typeof SURF.splatAt === 'function';

/** cover(x, z, out16) → terrain splat weights (16 floats) using approximate heights; returns h */
export function cover(x, z, out = _cv) {
  const W = G.world;
  const ah = W.approxHeightAt ? (a, b) => W.approxHeightAt(a, b) : (a, b) => W.heightAt(a, b);
  const h = ah(x, z);
  if (splatOk) {
    try {
      const e = 4;
      const nx = ah(x - e, z) - ah(x + e, z);
      const nz = ah(x, z - e) - ah(x, z + e);
      const ny = (2 * e) / Math.sqrt(nx * nx + 4 * e * e + nz * nz);
      SURF.splatAt(x, z, h, ny, out);
      out.ny = ny;
      return h;
    } catch (_) {
      splatOk = false;
    }
  }
  W.groundCover(x, z, h, out);
  out.ny = 0.95;
  return h;
}

const districtList = () => (G.world && G.world.districts) || [];

/** coarse grid of a chunk: Float32Array(CG*CG*NCH) */
export function* coarseGrid(x0, z0) {
  const W = G.world;
  const g = new Float32Array(CG * CG * NCH);
  const ds = districtList();
  for (let j = 0; j < CG; j++) {
    for (let i = 0; i < CG; i++) {
      // stay 2.5 m inside the chunk edges (no neighbour tile work)
      const x = x0 + Math.min(CHUNK - 2.5, Math.max(2.5, i * CS));
      const z = z0 + Math.min(CHUNK - 2.5, Math.max(2.5, j * CS));
      const o = (j * CG + i) * NCH;
      const h = cover(x, z, _cv);
      for (let k = 0; k < 16; k++) g[o + k] = _cv[k];
      g[o + H_] = h;
      g[o + NY] = _cv.ny;
      g[o + COAST] = W.coastDistance ? W.coastDistance(x, z) : 999;
      const d = W.districtAt(x, z);
      g[o + DIST] = d ? ds.indexOf(d) : -1;
    }
    yield;
  }
  return g;
}

/** bilinear sample of a coarse channel */
function cgAt(g, x0, z0, x, z, ch) {
  const fx = Math.max(0, Math.min(CG - 1.001, (x - x0) / CS));
  const fz = Math.max(0, Math.min(CG - 1.001, (z - z0) / CS));
  const i = fx | 0, j = fz | 0;
  const tx = fx - i, tz = fz - j;
  const a = g[(j * CG + i) * NCH + ch], b = g[(j * CG + i + 1) * NCH + ch];
  const c = g[((j + 1) * CG + i) * NCH + ch], d = g[((j + 1) * CG + i + 1) * NCH + ch];
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
}

function cgDistrict(g, x0, z0, x, z) {
  const i = Math.round(Math.max(0, Math.min(CG - 1, (x - x0) / CS)));
  const j = Math.round(Math.max(0, Math.min(CG - 1, (z - z0) / CS)));
  const k = g[(j * CG + i) * NCH + DIST];
  return k >= 0 ? districtList()[k] || null : null;
}

// ------------------------------------------------------------------------------------------------
// density model (shared by placement, the canopy and G.vegetation.densityAt)
// ------------------------------------------------------------------------------------------------
/** clearing / grove noise 0..1 */
export function clump(x, z) {
  return smooth(-0.55, 0.12, simplex2(x / 95, z / 95, 11) + 0.35 * simplex2(x / 31, z / 31, 12));
}

/**
 * treeDensity(c, x, z, h, ny, coast, district) → expected tree cover 0..1 from cover weights
 * `c` (16 floats). Also writes ctx flags used by the species choice into `ctxOut`.
 */
export function treeDensity(c, x, z, h, ny, coast, d, ctxOut) {
  const f = smooth(0.06, 0.5, c[FOREST]);
  const grass = c[GRASS] + c[DRY];
  const alt = 1 - smooth(470, 560, h);
  const slopeF = smooth(0.62, 0.8, ny);
  const cl = clump(x, z);
  let dens = f * (0.38 + 0.62 * cl) * alt * slopeF;
  let ctx = 0; // 0 forest, 1 meadow, 2 riparian, 3 coast, 4 desert, 5 wetland, 6 alpine
  const meadow = grass * (1 - c[DRY] * 0.5) * 0.045 * smooth(-0.2, 0.6, simplex2(x / 150, z / 150, 13)) * slopeF * alt;
  if (meadow > dens) {
    dens = meadow;
    ctx = 1;
  }
  const type = d ? d.type : '';
  const kind = d ? d.kind : '';
  // coastal pine belts (not in the city)
  if (coast > 22 && coast < 150 && kind !== 'city' && c[SAND] < 0.4) {
    const cp = 0.3 * smooth(-0.2, 0.5, simplex2(x / 120, z / 120, 14)) * smooth(22, 40, coast) * slopeF;
    if (cp > dens) {
      dens = cp;
      ctx = 3;
    }
  }
  if (type === 'desert' || type === 'canyon') {
    const dd = 0.012 + 0.03 * smooth(0, 0.6, simplex2(x / 90, z / 90, 15));
    dens = dens * 0.2 + dd * slopeF;
    ctx = 4;
  } else if (c[MUD] > 0.35 && h < 12) {
    dens = Math.max(dens * 0.5, 0.05 * smooth(-0.3, 0.6, simplex2(x / 60, z / 60, 16)));
    ctx = 5;
  } else if (h > 430 && ctx === 0) {
    dens = Math.max(dens, 0.07 * alt * slopeF * (1 - c[SNOW]));
    ctx = 6;
  }
  dens *= 1 - Math.min(1, c[SNOW] * 2) * 0.9;
  dens *= 1 - Math.min(1, (c[ROCK] + c[CLIFF]) * 1.2) * 0.85;
  dens *= 1 - Math.min(1, c[CONC] * 2);
  if (d && d.style === 'airport') dens = 0;
  if (ctxOut) ctxOut.ctx = ctx;
  return Math.max(0, Math.min(1, dens));
}

const _ctx = { ctx: 0 };
const _wq = { level: -Infinity, dist: Infinity, kind: 0, width: 0 };

/** species choice for a natural tree */
function pickSpecies(x, z, h, ctx, d, coast, r) {
  const s1 = simplex2(x / 190, z / 190, 21);
  const s2 = simplex2(x / 70, z / 70, 22);
  const type = d ? d.type : '';
  if (ctx === 4) return r < 0.72 ? SP.cactus : SP.dead;
  if (ctx === 5) return r < 0.5 ? SP.willow : r < 0.7 ? SP.dead : SP.broad;
  if (ctx === 3) return r < 0.82 ? SP.pine : SP.broad;
  if (type === 'onsen') return s2 > 0.05 ? (r < 0.15 ? SP.sakura : SP.maple) : r < 0.55 ? SP.cedar : SP.broad;
  if (type === 'volcano' || type === 'island') return r < 0.6 ? SP.pine : r < 0.75 ? SP.dead : SP.broad;
  if (h < 150) {
    if (s1 > 0.42 && h < 130) return r < 0.85 ? SP.bamboo : SP.broad;
    if (s2 > 0.72 && r < 0.45) return SP.sakura;
    if (s1 < -0.48) return r < 0.8 ? SP.cedar : SP.broad;
    if (ctx === 1 && r < 0.12) return SP.sakura;
    return r < 0.08 ? SP.pine : r < 0.13 ? SP.maple : SP.broad;
  }
  if (h < 380) {
    if (s1 < 0.05) return r < 0.84 ? SP.cedar : r < 0.92 ? SP.pine : SP.broad;
    if (s2 > 0.38) return r < 0.6 ? SP.maple : SP.broad;
    if (s2 < -0.45) return r < 0.7 ? SP.birch : SP.broad;
    return r < 0.12 ? SP.pine : r < 0.2 ? SP.maple : SP.broad;
  }
  if (r < 0.42) return SP.pine;
  if (r < 0.62) return SP.cedar;
  if (r < 0.8) return SP.birch;
  if (r < 0.92) return SP.maple;
  return SP.dead;
}

/**
 * densityAt(x, z, out?) → 0..1 tree cover of the natural model (no lots / roads). With `out`,
 * also writes out.d, out.h (approx ground) and out.sp (dominant species index or -1).
 */
const _dc = new Float32Array(16);
const _dctx = { ctx: 0 };
export function densityAt(x, z, out) {
  const W = G.world;
  if (!W || (W.isWater && W.isWater(x, z))) {
    if (out) { out.d = 0; out.sp = -1; out.h = 0; }
    return 0;
  }
  const h = cover(x, z, _dc);
  const coast = W.coastDistance ? W.coastDistance(x, z) : 999;
  const dist = W.districtAt ? W.districtAt(x, z) : null;
  const d = treeDensity(_dc, x, z, h, _dc.ny || 0.95, coast, dist, _dctx);
  if (out) {
    out.d = d;
    out.h = h;
    out.sp = d > 0 ? pickSpecies(x, z, h, _dctx.ctx, dist, coast, rnd(x * 0.37, z * 0.37, 104)).index : -1;
  }
  return d;
}

// ------------------------------------------------------------------------------------------------
// exclusion helpers
// ------------------------------------------------------------------------------------------------
const _corr = { kind: 0, segment: null, node: null, lateral: 0, y: 0, bridge: false };

/** true when (x, z) or any point at `r` around it is on a road / sidewalk corridor */
export function nearRoad(x, z, r) {
  const R = G.roads;
  if (!R || !R.corridorAt) return false;
  if (R.corridorAt(x, z, _corr).kind) return true;
  if (r <= 0) return false;
  const d = r * 0.7071;
  return !!(R.corridorAt(x + r, z, _corr).kind || R.corridorAt(x - r, z, _corr).kind || R.corridorAt(x, z + r, _corr).kind || R.corridorAt(x, z - r, _corr).kind ||
    R.corridorAt(x + d, z + d, _corr).kind || R.corridorAt(x - d, z - d, _corr).kind || R.corridorAt(x + d, z - d, _corr).kind || R.corridorAt(x - d, z + d, _corr).kind);
}

function inBuilding(x, z, r) {
  const B = G.buildings;
  if (!B || !B.at) return false;
  if (B.at(x, z)) return true;
  if (r <= 0) return false;
  return !!(B.at(x + r, z) || B.at(x - r, z) || B.at(x, z + r) || B.at(x, z - r));
}

const SITE_R = { dam: 160, observatory: 70, radio_tower: 45, lighthouse: 40, military_base: 240, airport_terminal: 200, hangar: 90, helipad: 22, stadium: 130, ferris_wheel: 55, prison: 110, lumber_mill: 50, train_station: 60, marina: 50, pier: 35, viewpoint: 12, onsen: 26, shrine: 15, temple: 17, boat_dock: 30 };

/** the volcano crater bowl (焔島): no trees on the crater floor / lava lake */
const CRATER_R = 235;
/** clearance around landmark footprints (m) */
const LM_MARGIN = 2.5;

/**
 * siteCircles(x0, z0) → [[x, z, r², type]] keep-clear circles of POI sites (SITE_R) and the
 * crater near a chunk; `.rects` = landmark footprints [cx, cz, cos, sin, hw, hd, …] (every
 * G.landmarks record: lots, lotless POIs, virtual lmv_* sites) grown by LM_MARGIN.
 */
function siteCircles(x0, z0) {
  const W = G.world;
  const out = [];
  out.rects = [];
  if (!W.poisNear) return out;
  const list = W.poisNear(x0 + CHUNK / 2, z0 + CHUNK / 2, CHUNK * 0.71 + 260) || [];
  for (const p of list) {
    const r = SITE_R[p.type];
    if (!r) continue;
    if (p.x + r < x0 || p.x - r > x0 + CHUNK || p.z + r < z0 || p.z - r > z0 + CHUNK) continue;
    out.push([p.x, p.z, r * r, p.type]);
  }
  const cr = W.sites && W.sites.crater;
  if (cr && !(cr.x + CRATER_R < x0 || cr.x - CRATER_R > x0 + CHUNK || cr.z + CRATER_R < z0 || cr.z - CRATER_R > z0 + CHUNK)) out.push([cr.x, cr.z, CRATER_R * CRATER_R, 'crater']);
  let recs = null;
  try {
    recs = G.landmarks && G.landmarks.list;
  } catch (_) {
    recs = null;
  }
  if (Array.isArray(recs)) {
    for (const r of recs) {
      if (!r || !(r.w > 0) || !(r.d > 0) || !Number.isFinite(r.cx) || !Number.isFinite(r.cz)) continue;
      const hw = r.w / 2 + LM_MARGIN, hd = r.d / 2 + LM_MARGIN;
      const R = hw + hd;
      if (r.cx + R < x0 || r.cx - R > x0 + CHUNK || r.cz + R < z0 || r.cz - R > z0 + CHUNK) continue;
      const yaw = r.yaw || 0;
      out.rects.push(r.cx, r.cz, Math.cos(yaw), Math.sin(yaw), hw, hd);
    }
  }
  return out;
}

const inSites = (sites, x, z) => {
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    const dx = x - s[0], dz = z - s[1];
    if (dx * dx + dz * dz < s[2]) return true;
  }
  const R = sites.rects;
  if (R) {
    for (let i = 0; i < R.length; i += 6) {
      const dx = x - R[i], dz = z - R[i + 1];
      // lot frame: local x along (cos, −sin), local z along (sin, cos)
      if (Math.abs(dx * R[i + 2] - dz * R[i + 3]) < R[i + 4] && Math.abs(dx * R[i + 3] + dz * R[i + 2]) < R[i + 5]) return true;
    }
  }
  return false;
};

// ---- street furniture (read-only replay of the deterministic prop placement) --------------------
let _roadIndex = null;
let _roadIndexN = -1;
const PROP_R = { small: 0.6, medium: 1.0, big: 1.8 };
/**
 * *chunkProps(cx, cz) → Float32Array [x, z, r, …] of the street furniture props.js places in the
 * chunk (prop_place.placeChunk replayed with the chunk's seed): street trees keep clear of them.
 */
function* chunkProps(cx, cz) {
  const R = G.roads;
  const C = G.chunks && G.chunks.get ? G.chunks.get(cx, cz) : null;
  if (!R || !R.segments || !C) return null;
  if (!_roadIndex || _roadIndexN !== R.segments.length) {
    _roadIndex = buildRoadIndex();
    _roadIndexN = R.segments.length;
  }
  const key = cx * 64 + cz;
  const env = { cx, cz, seed: C.seed, worldSeed: CONFIG.WORLD_SEED | 0, atlas: null, lampsOnly: false, pieces: _roadIndex.pieces.get(key) || [], nodes: _roadIndex.nodes.get(key) || [] };
  const out = {};
  try {
    yield* placeChunk(out, env);
  } catch (_) {
    return null;
  }
  const items = out.items || [];
  const arr = new Float32Array(items.length * 3);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const def = DEFS[KIND_LIST[it.k]];
    arr[i * 3] = it.x;
    arr[i * 3 + 1] = it.z;
    arr[i * 3 + 2] = (def && PROP_R[def.size]) || 0.8;
  }
  return arr;
}

/** true when a tree trunk at (x, z) (clearance r) would stand in a prop's footprint */
function nearProp(props, x, z, r) {
  if (!props) return false;
  for (let i = 0; i < props.length; i += 3) {
    const dx = props[i] - x, dz = props[i + 1] - z, rr = props[i + 2] + r;
    if (dx * dx + dz * dz < rr * rr) return true;
  }
  return false;
}

function wetAt(x, z, h, margin) {
  const lvl = G.world.waterLevelAt(x, z);
  return lvl > h - margin;
}

// ------------------------------------------------------------------------------------------------
// record lists
// ------------------------------------------------------------------------------------------------
class Recs {
  constructor() {
    this.a = [];
  }
  get n() {
    return this.a.length / STRIDE;
  }
  add(x, y, z, yaw, scale, sp, v, tint, rank) {
    this.a.push(x, y, z, yaw, scale, pack(sp.index, v), tint, rank);
  }
  /** → {data Float32Array, n, cell Int32Array(65)} sorted into 8×8 cells of 32 m */
  finish(x0, z0) {
    const n = this.n;
    const cellOf = (i) => Math.min(7, Math.max(0, ((this.a[i * STRIDE + 2] - z0) / 32) | 0)) * 8 + Math.min(7, Math.max(0, ((this.a[i * STRIDE] - x0) / 32) | 0));
    const counts = new Int32Array(65);
    for (let i = 0; i < n; i++) counts[cellOf(i) + 1]++;
    for (let k = 1; k < 65; k++) counts[k] += counts[k - 1];
    const start = counts.slice();
    const data = new Float32Array(n * STRIDE);
    for (let i = 0; i < n; i++) {
      const c = cellOf(i);
      const o = start[c]++ * STRIDE;
      for (let k = 0; k < STRIDE; k++) data[o + k] = this.a[i * STRIDE + k];
    }
    return { data, n, cell: counts };
  }
}

/** estimated field row angle (mod π/2) from farm-weight gradients of the coarse grid */
function fieldAngle(g) {
  let sx = 0, sy = 0;
  for (let j = 1; j < CG - 1; j++) {
    for (let i = 1; i < CG - 1; i++) {
      const o = (j * CG + i) * NCH;
      const val = (k) => g[k + FARM] - g[k + GRASS] * 0.5 - g[k + DRY] * 0.8;
      const gx = val(o + NCH) - val(o - NCH);
      const gz = val(o + CG * NCH) - val(o - CG * NCH);
      const m = gx * gx + gz * gz;
      if (m < 0.02) continue;
      const a = Math.atan2(gz, gx) * 4;
      sx += Math.cos(a) * m;
      sy += Math.sin(a) * m;
    }
  }
  if (sx * sx + sy * sy < 1e-4) return 0.45;
  return Math.atan2(sy, sx) / 4;
}

let segBoxes = null;
function segmentsNear(x0, z0, pad) {
  const R = G.roads;
  if (!R || !R.segments) return [];
  if (!segBoxes || segBoxes.length !== R.segments.length * 4) {
    segBoxes = new Float32Array(R.segments.length * 4);
    R.segments.forEach((s, i) => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const p of s.points || []) {
        a = Math.min(a, p.x);
        b = Math.min(b, p.z);
        c = Math.max(c, p.x);
        d = Math.max(d, p.z);
      }
      segBoxes.set([a, b, c, d], i * 4);
    });
  }
  const out = [];
  for (let i = 0; i < R.segments.length; i++) {
    const o = i * 4;
    if (segBoxes[o] > x0 + CHUNK + pad || segBoxes[o + 2] < x0 - pad || segBoxes[o + 1] > z0 + CHUNK + pad || segBoxes[o + 3] < z0 - pad) continue;
    out.push(R.segments[i]);
  }
  return out;
}

const inChunk = (x, z, x0, z0) => x >= x0 && x < x0 + CHUNK && z >= z0 && z < z0 + CHUNK;

// ------------------------------------------------------------------------------------------------
// trees
// ------------------------------------------------------------------------------------------------
/**
 * *genTrees(cx, cz, density) → {data, n, cell, grid, angle} — generator (yields often).
 * `density` scales natural forests (quality vegetationDensity); compositions are unaffected.
 */
export function* genTrees(cx, cz, density = 1) {
  const W = G.world;
  const x0 = cx * CHUNK - HALF, z0 = cz * CHUNK - HALF;
  const g = yield* coarseGrid(x0, z0);
  const recs = new Recs();
  const sites = siteCircles(x0, z0);
  const angle = fieldAngle(g);
  const ah = (x, z) => (W.approxHeightAt ? W.approxHeightAt(x, z) : W.heightAt(x, z));
  const c16 = new Float32Array(16);
  const STEP = 6;
  const N = CHUNK / STEP;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const gx = Math.floor(x0 / STEP) + i, gz = Math.floor(z0 / STEP) + j;
      const x = gx * STEP + rnd(gx, gz, 101) * STEP;
      const z = gz * STEP + rnd(gx, gz, 102) * STEP;
      if (!inChunk(x, z, x0, z0)) continue;
      for (let k = 0; k < 16; k++) c16[k] = cgAt(g, x0, z0, x, z, k);
      const h = cgAt(g, x0, z0, x, z, H_);
      const ny = cgAt(g, x0, z0, x, z, NY);
      const coast = cgAt(g, x0, z0, x, z, COAST);
      const d = cgDistrict(g, x0, z0, x, z);
      // urban districts: natural trees only on real forest ground (hillsides), never in the grid
      let dens = treeDensity(c16, x, z, h, ny, coast, d, _ctx);
      const ctx = _ctx.ctx;
      if (d && d.kind === 'city') dens *= c16[FOREST] > 0.4 ? 0.8 : 0.15;
      if (ctx === 0) dens *= density;
      const r = rnd(gx, gz, 103);
      if (r >= dens) continue;
      // exact checks
      const y = ah(x, z);
      if (y < 0.4 || wetAt(x, z, y, 0.35)) continue;
      if (inSites(sites, x, z)) continue;
      if (nearRoad(x, z, 2.8)) continue;
      if (W.lotAt(x, z)) continue;
      const sp = pickSpecies(x, z, y, ctx, d, coast, rnd(gx, gz, 104));
      const v = (rnd(gx, gz, 105) * sp.variants) | 0;
      const sc = (0.78 + 0.42 * rnd(gx, gz, 106)) * (sp === SP.cedar ? 0.85 + 0.25 * clump(x + 300, z) : 1) * (ctx === 0 ? 1 + 0.3 * dens : 1);
      recs.add(x, y, z, rnd(gx, gz, 107) * Math.PI * 2, sc, sp, v, rnd(gx, gz, 108), rnd(gx, gz, 109));
    }
    if ((j & 3) === 3) yield;
  }
  yield* plantings(recs, cx, cz, x0, z0, g, sites, angle);
  const out = recs.finish(x0, z0);
  out.grid = g;
  out.angle = angle;
  return out;
}

/** composed plantings: parks, gardens, shrines, medians, orchards, resort palms, rural tree lines */
function* plantings(recs, cx, cz, x0, z0, g, sites, angle) {
  const W = G.world;
  const lots = (W.lotsInChunk && W.lotsInChunk(cx, cz)) || [];
  for (const lot of lots) {
    if (!inChunk(lot.cx, lot.cz, x0, z0)) continue;
    // landmark lots (ferris wheel park, shrine, station …) are the landmark builder's
    if (isLandmarkLot(lot)) continue;
    const zone = lot.zone;
    const d = W.districtAt(lot.cx, lot.cz);
    const st = d ? d.style : '';
    const seed = (lot.seed | 0) ^ 0x51ed;
    const L = (lx, lz) => W.lotToWorld(lot, lx, lz, {});
    if (zone === 'park') {
      const w = lot.w, dd = lot.d;
      const fr = Math.max(3, Math.min(w, dd) * 0.1) + 3;
      const pondX = w * 0.22, pondZ = -dd * 0.22, pondR = Math.min(w, dd) * 0.12 + 3;
      const free = (lx, lz, r) => {
        if (Math.abs(lx) < 4.6 + r * 0.4 || Math.abs(lz) < 4.6 + r * 0.4) return false;
        if (Math.hypot(lx, lz) < fr + r) return false;
        if (w > 40 && dd > 40 && Math.hypot(lx - pondX, lz - pondZ) < pondR + r) return false;
        if (w >= 30 && dd >= 30 && Math.hypot(lx + w * 0.25, lz - dd * 0.24) < 7.5) return false;
        if (Math.hypot(lx - w * 0.24, lz - dd * 0.24) < 3.5) return false;
        if (Math.abs(lx) > w / 2 - 2.2 || Math.abs(lz) > dd / 2 - 2.2) return false;
        return true;
      };
      const ok = (p, r) => !nearRoad(p.x, p.z, r) && !inBuilding(p.x, p.z, r) && !wetAt(p.x, p.z, lot.y, 0.3) && !inSites(sites, p.x, p.z);
      // sakura avenue along the long path, broadleaf / pine clusters in the quadrants
      const avenue = st === 'oldtown' || st === 'onsen' || st === 'hills' || (seed & 3) !== 0 ? SP.sakura : SP.broad;
      for (let lz = -dd / 2 + 4; lz < dd / 2 - 3; lz += 7.5) {
        for (const sx of [-1, 1]) {
          const lx = sx * 6.2;
          if (!free(lx, lz, 1.5)) continue;
          const p = L(lx, lz);
          if (!ok(p, 1.6)) continue;
          recs.add(p.x, lot.y, p.z, rnd(lz * 10, sx, seed) * 6.28, 0.85 + rnd(lz, sx, seed + 1) * 0.25, avenue, (rnd(lz, sx, seed + 2) * avenue.variants) | 0, rnd(lz, sx, seed + 3), rnd(lz, sx, seed + 4));
        }
      }
      const area = w * dd;
      const n = Math.min(26, Math.round(area / 170));
      const placed = [];
      for (let k = 0; k < n * 3 && placed.length < n; k++) {
        const lx = (rnd(k, 1, seed) - 0.5) * (w - 6), lz = (rnd(k, 2, seed) - 0.5) * (dd - 6);
        if (!free(lx, lz, 3)) continue;
        if (placed.some((q) => (q[0] - lx) ** 2 + (q[1] - lz) ** 2 < 36)) continue;
        const p = L(lx, lz);
        if (!ok(p, 2)) continue;
        placed.push([lx, lz]);
        const r = rnd(k, 3, seed);
        const sp = r < 0.45 ? SP.broad : r < 0.65 ? SP.sakura : r < 0.8 ? SP.maple : r < 0.92 ? SP.pine : SP.street;
        recs.add(p.x, lot.y, p.z, rnd(k, 4, seed) * 6.28, 0.8 + rnd(k, 5, seed) * 0.35, sp, (rnd(k, 6, seed) * sp.variants) | 0, rnd(k, 7, seed), rnd(k, 8, seed));
      }
    } else if (zone === 'house' || (zone === 'residential' && st === 'hills')) {
      // a garden tree or two behind / beside the house
      let n = 0;
      for (let k = 0; k < 14 && n < 2; k++) {
        const lx = (rnd(k, 11, seed) - 0.5) * (lot.w - 2.6), lz = (rnd(k, 12, seed) - 0.5) * (lot.d - 2.6);
        if (lz > lot.d / 2 - 3.2) continue; // keep the front (gate, carport) clear
        const p = L(lx, lz);
        if (inBuilding(p.x, p.z, 1.6) || nearRoad(p.x, p.z, 1.8) || inSites(sites, p.x, p.z)) continue;
        const r = rnd(k, 13, seed);
        const sp = st === 'beach' ? SP.palm : r < 0.4 ? SP.pine : r < 0.65 ? SP.maple : r < 0.85 ? SP.fruit : SP.sakura;
        const sc = sp === SP.pine ? 0.42 + rnd(k, 14, seed) * 0.12 : sp === SP.palm ? 0.6 : 0.55 + rnd(k, 14, seed) * 0.15;
        recs.add(p.x, lot.y, p.z, rnd(k, 15, seed) * 6.28, sc, sp, sp === SP.pine ? 1 : (rnd(k, 16, seed) * sp.variants) | 0, rnd(k, 17, seed), rnd(k, 18, seed));
        n++;
      }
    }
    yield;
  }
  // shrine / temple groves: sacred cedars in a ring + sakura
  for (const s of sites) {
    if (s[3] !== 'shrine' && s[3] !== 'temple') continue;
    for (let k = 0; k < 40; k++) {
      const a = rnd(k, 21, s[0] | 0) * Math.PI * 2;
      const rr = 18 + rnd(k, 22, s[1] | 0) * 26;
      const x = s[0] + Math.cos(a) * rr, z = s[1] + Math.sin(a) * rr;
      if (!inChunk(x, z, x0, z0)) continue;
      const y = W.approxHeightAt ? W.approxHeightAt(x, z) : W.heightAt(x, z);
      if (wetAt(x, z, y, 0.3) || nearRoad(x, z, 2.5) || W.lotAt(x, z) || inSites(sites, x, z)) continue;
      const sp = rr < 26 && k % 3 === 0 ? SP.sakura : SP.cedar;
      recs.add(x, y, z, rnd(k, 23, 7) * 6.28, sp === SP.cedar ? 1.1 + rnd(k, 24, 7) * 0.25 : 0.9, sp, k & 1, rnd(k, 25, 7), rnd(k, 26, 7));
    }
  }
  // street trees on raised arterial medians; tree lines along rural roads in farmland
  const segs = segmentsNear(x0, z0, 8);
  // street furniture of the chunk (only computed when a boulevard needs it)
  let props = null;
  let propsDone = false;
  for (const seg of segs) {
    if (seg.bridge || !seg.points || seg.points.length < 2) continue;
    const isMedian = seg.type === 'arterial' && seg.divided && seg.median >= 1.4;
    const rural = seg.type === 'rural' && !seg.ramp;
    if (!isMedian && !rural) continue;
    const spacing = isMedian ? 11 : 9;
    const total = seg.length || 0;
    const phase = rnd(seg.id | 0, 3, 31) * spacing;
    for (let s = 14 + phase; s < total - 14; s += spacing) {
      // point at arc length s
      let k = 0;
      while (k < seg.cum.length - 2 && seg.cum[k + 1] < s) k++;
      const a = seg.points[k], b = seg.points[k + 1];
      const t = (s - seg.cum[k]) / Math.max(1e-3, seg.cum[k + 1] - seg.cum[k]);
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const dx = b.x - a.x, dz = b.z - a.z;
      const dl = Math.hypot(dx, dz) || 1;
      if (isMedian) {
        const ds = cgDistrict(g, x0, z0, x, z);
        if (!ds || ds.kind !== 'city') continue;
        const sp = ds.style === 'beach' ? SP.palm : SP.street;
        // raised median (fellable by vehicles) + a planting strip just outside each sidewalk
        for (const sd of [0, -1, 1]) {
          let px = x, pz = z;
          if (sd) {
            let o = (seg.half || 6) + 0.5, found = false;
            for (; o < (seg.half || 6) + 11; o += 0.5) {
              const qx = x + (-dz / dl) * o * sd, qz = z + (dx / dl) * o * sd;
              if (!G.roads.corridorAt(qx, qz, _corr).kind) {
                found = true;
                break;
              }
            }
            if (!found) continue;
            o += 1.1;
            px = x + (-dz / dl) * o * sd;
            pz = z + (dx / dl) * o * sd;
            if (!inChunk(px, pz, x0, z0)) continue;
            if (nearRoad(px, pz, 0.9) || G.world.lotAt(px, pz) || inSites(sites, px, pz)) continue;
            if (G.buildings && G.buildings.at && G.buildings.at(px, pz)) continue;
            if (!propsDone) {
              propsDone = true;
              props = yield* chunkProps(cx, cz);
            }
            if (nearProp(props, px, pz, 0.9)) continue;
          } else {
            if (!inChunk(x, z, x0, z0)) continue;
            if (G.world.groundAt(x, z) - G.world.heightAt(x, z) < 0.1) continue;
            if (!G.roads.corridorAt(x, z, _corr).kind) continue;
            if (inSites(sites, x, z)) continue;
          }
          const y = G.world.groundAt(px, pz);
          if (wetAt(px, pz, y, 0.3)) continue;
          recs.add(px, y, pz, rnd(s, 1 + sd, seg.id | 0) * 6.28, sp === SP.palm ? 0.75 : 0.8 + rnd(s, 2, seg.id | 0) * 0.2, sp, sp === SP.palm ? 1 : 0, rnd(s, 3 + sd, seg.id | 0), rnd(s, 4 + sd, seg.id | 0));
        }
      } else {
        const off = (seg.half || 4) + 7;
        for (const sd of [-1, 1]) {
          const px = x + (-dz / dl) * off * sd, pz = z + (dx / dl) * off * sd;
          if (!inChunk(px, pz, x0, z0)) continue;
          if (cgAt(g, x0, z0, px, pz, FARM) + cgAt(g, x0, z0, px, pz, GRASS) * 0.5 < 0.45) continue;
          if (simplex2(px / 80, pz / 80, 41) < 0.05) continue;
          const y = G.world.approxHeightAt ? G.world.approxHeightAt(px, pz) : G.world.heightAt(px, pz);
          if (wetAt(px, pz, y, 0.3) || nearRoad(px, pz, 2.6) || G.world.lotAt(px, pz) || inSites(sites, px, pz)) continue;
          const r = rnd(s, sd + 5, seg.id | 0);
          const sp = r < 0.55 ? SP.broad : r < 0.75 ? SP.cedar : r < 0.9 ? SP.sakura : SP.pine;
          recs.add(px, y, pz, r * 40, 0.75 + r * 0.3, sp, (r * 7) % sp.variants | 0, rnd(s, sd + 6, 9), rnd(s, sd + 7, 9));
        }
      }
    }
  }
  yield;
  // orchards (persimmon rows) on some farmland, oriented with the fields
  {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const STEPU = 6.5, STEPV = 6;
    const ext = CHUNK * 0.75;
    const cxm = x0 + CHUNK / 2, czm = z0 + CHUNK / 2;
    for (let v = -ext; v < ext; v += STEPV) {
      for (let u = -ext; u < ext; u += STEPU) {
        const x = cxm + u * ca - v * sa, z = czm + u * sa + v * ca;
        if (!inChunk(x, z, x0, z0)) continue;
        if (cgAt(g, x0, z0, x, z, GRASS) < 0.55 || cgAt(g, x0, z0, x, z, FARM) > 0.3) continue;
        const farmRegion = cgAt(g, x0, z0, x, z, FARM) + cgAt(g, x0, z0, x, z, DIRT);
        if (simplex2(x / 140, z / 140, 51) < 0.55 || farmRegion < 0.05) continue;
        const y = G.world.approxHeightAt ? G.world.approxHeightAt(x, z) : G.world.heightAt(x, z);
        if (wetAt(x, z, y, 0.3) || nearRoad(x, z, 2.5) || G.world.lotAt(x, z) || inSites(sites, x, z)) continue;
        const r = rnd(u | 0, v | 0, 61);
        recs.add(x, y, z, r * 6.28, 0.8 + r * 0.3, SP.fruit, 0, rnd(u | 0, v | 0, 62), rnd(u | 0, v | 0, 63));
      }
    }
  }
  // beach resort palms on the sand behind the shore
  const resort = districtList().filter((d) => d.style === 'beach');
  if (resort.length) {
    for (let k = 0; k < 220; k++) {
      const x = x0 + rnd(k, cx, 71) * CHUNK, z = z0 + rnd(k, cz, 72) * CHUNK;
      const d = cgDistrict(g, x0, z0, x, z);
      if (!d || d.style !== 'beach') continue;
      const sand = cgAt(g, x0, z0, x, z, SAND);
      const coast = cgAt(g, x0, z0, x, z, COAST);
      if (sand < 0.35 || coast < 14 || coast > 90) continue;
      if (simplex2(x / 40, z / 40, 73) < -0.1) continue;
      const y = G.world.approxHeightAt ? G.world.approxHeightAt(x, z) : G.world.heightAt(x, z);
      if (y < 1.2 || wetAt(x, z, y, 0.4) || nearRoad(x, z, 2.2) || G.world.lotAt(x, z) || inSites(sites, x, z)) continue;
      recs.add(x, y, z, rnd(k, 1, 74) * 6.28, 0.8 + rnd(k, 2, 74) * 0.35, SP.palm, rnd(k, 3, 74) < 0.7 ? 0 : 1, rnd(k, 4, 74), rnd(k, 5, 74));
    }
  }
}

// ------------------------------------------------------------------------------------------------
// plants (LOD 0)
// ------------------------------------------------------------------------------------------------
/** *genPlants(cx, cz, grid, angle, density) → {data, n, cell} */
export function* genPlants(cx, cz, g, angle, density = 1) {
  const W = G.world;
  const x0 = cx * CHUNK - HALF, z0 = cz * CHUNK - HALF;
  const recs = new Recs();
  const sites = siteCircles(x0, z0);
  const c16 = new Float32Array(16);
  const STEP = 3.2;
  const N = Math.ceil(CHUNK / STEP);
  const wq = _wq;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const gx = Math.floor(x0 / STEP) + i, gz = Math.floor(z0 / STEP) + j;
      const x = (gx + rnd(gx, gz, 201)) * STEP, z = (gz + rnd(gx, gz, 202)) * STEP;
      if (!inChunk(x, z, x0, z0)) continue;
      for (let k = 0; k < 16; k++) c16[k] = cgAt(g, x0, z0, x, z, k);
      const h = cgAt(g, x0, z0, x, z, H_);
      const ny = cgAt(g, x0, z0, x, z, NY);
      const coast = cgAt(g, x0, z0, x, z, COAST);
      const r = rnd(gx, gz, 203);
      const pr = rnd(gx, gz, 204);
      const patch = simplex2(x / 23, z / 23, 205);
      const patch2 = simplex2(x / 57, z / 57, 206);
      let sp = null, v = 0, sc = 1;
      const f = c16[FOREST], gr = c16[GRASS], dry = c16[DRY], sand = c16[SAND], mud = c16[MUD], rock = c16[ROCK] + c16[CLIFF];
      const d = cgDistrict(g, x0, z0, x, z);
      const city = d && d.kind === 'city';
      if (h < -0.8) {
        // under water: seaweed meadows and rocks near the coast
        if (h > -9 && coast < 0 && coast > -260) {
          if (patch > 0.2 && r < 0.16) sp = SP.seaweed;
          else if (r < 0.012) {
            sp = SP.rock;
            sc = 0.6 + pr * 1.2;
          }
          sc = sp === SP.seaweed ? 0.7 + pr * 0.6 : sc;
        }
      } else if (sand > 0.5 && h < 3.2 && coast < 70) {
        if (h < 1.4 && r < 0.05 * (1 + patch)) sp = SP.shells;
        else if (h < 2.2 && r < 0.006) {
          sp = SP.drift;
          sc = 0.7 + pr * 0.8;
        } else if (rock > 0.2 && r < 0.05) {
          sp = SP.rock;
          sc = 0.5 + pr * 1.5;
        }
      } else if (sand > 0.5) {
        if (r < 0.05 * smooth(-0.3, 0.5, patch)) {
          sp = SP.tallgrass;
          v = dry > 0.3 || (d && d.type === 'desert') ? 1 : 0;
        }
      } else if (d && (d.type === 'desert' || d.type === 'canyon')) {
        if (r < 0.012) sp = SP.barrel;
        else if (r < 0.05 * smooth(-0.4, 0.4, patch)) sp = SP.dryshrub;
        else if (r < 0.065) {
          sp = SP.rock;
          sc = 0.4 + pr * 1.4;
        } else if (r < 0.068 + rock * 0.04) {
          sp = SP.boulder;
          sc = 0.6 + pr * 1.2;
        }
      } else if (mud > 0.3 && h < 12) {
        if (r < 0.42 * smooth(-0.35, 0.3, patch)) sp = SP.reeds;
        else if (r < 0.5) sp = SP.tallgrass;
        sc = 0.8 + pr * 0.4;
      } else if (rock > 0.35 || c16[SNOW] > 0.3) {
        if (r < 0.035 * (1 - c16[SNOW] * 0.6)) {
          sp = r < 0.012 ? SP.boulder : SP.rock;
          sc = sp === SP.boulder ? 0.6 + pr * 1.4 : 0.5 + pr * 1.5;
        }
      } else if (f > 0.35) {
        if (patch > 0.15 && r < 0.34 * f) {
          sp = SP.fern;
          sc = 0.8 + pr * 0.6;
        } else if (r < 0.045) {
          sp = SP.bush;
          sc = 0.8 + pr * 0.7;
        } else if (r < 0.052) {
          sp = SP.rock;
          sc = 0.5 + pr * 1.2;
        } else if (patch2 > 0.5 && r < 0.07) sp = SP.flowers;
      } else if (gr + dry > 0.5 && !city) {
        const dr = dry / (gr + dry);
        if (r < (0.11 + 0.15 * dr) * smooth(-0.5, 0.4, patch)) {
          sp = dr > 0.45 && r < 0.03 ? SP.dryshrub : SP.tallgrass;
          v = dr > 0.45 ? 1 : 0;
          sc = 0.7 + pr * 0.6;
        } else if (patch2 > 0.35 && r < 0.2 && dr < 0.4) {
          sp = SP.flowers;
          v = patch2 > 0.6 ? 1 : 0;
        } else if (r < 0.215) {
          sp = SP.bush;
          sc = 0.7 + pr * 0.6;
        } else if (r < 0.222) {
          sp = SP.rock;
          sc = 0.4 + pr;
        }
      }
      if (!sp) continue;
      if (density < 1 && sp.kind === 'plant' && pr > density) continue;
      // exact checks
      const y = W.heightAt(x, z);
      const lvl = W.waterLevelAt(x, z);
      if (sp === SP.seaweed || (sp === SP.rock && h < -0.8)) {
        if (!(lvl > y + 0.8)) continue;
      } else if (lvl > y - 0.05) continue;
      if (ny < 0.55 && sp.kind !== 'rock') continue;
      if (nearRoad(x, z, sp === SP.boulder ? 3 : sp.kind === 'rock' ? 1.2 : 0.9)) continue;
      if (W.lotAt(x, z) || inSites(sites, x, z)) continue;
      recs.add(x, y, z, rnd(gx, gz, 207) * Math.PI * 2, sc, sp, v || ((rnd(gx, gz, 208) * sp.variants) | 0), rnd(gx, gz, 209), rnd(gx, gz, 210));
    }
    if ((j & 7) === 7) yield;
  }
  yield* waterPlants(recs, x0, z0);
  yield* lotPlants(recs, cx, cz, x0, z0);
  yield* crops(recs, x0, z0, g, angle);
  yield* medianShrubs(recs, x0, z0, g);
  return recs.finish(x0, z0);
}

/** clipped azalea rows on narrow raised arterial medians (city) — passable, no colliders */
function* medianShrubs(recs, x0, z0, g) {
  const W = G.world;
  for (const seg of segmentsNear(x0, z0, 4)) {
    if (seg.type !== 'arterial' || !seg.divided || !(seg.median >= 1.4) || seg.median >= 3 || seg.bridge || !seg.cum) continue;
    const total = seg.length || 0;
    for (let s = 10, k = 0; s < total - 10; s += 2.3, k++) {
      let i = 0;
      while (i < seg.cum.length - 2 && seg.cum[i + 1] < s) i++;
      const a = seg.points[i], b = seg.points[i + 1];
      const t = (s - seg.cum[i]) / Math.max(1e-3, seg.cum[i + 1] - seg.cum[i]);
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      if (!inChunk(x, z, x0, z0)) continue;
      const ds = cgDistrict(g, x0, z0, x, z);
      if (!ds || ds.kind !== 'city') continue;
      const y = W.groundAt(x, z);
      if (y - W.heightAt(x, z) < 0.1) continue;
      const v = rnd(seg.id | 0, (s / 60) | 0, 51) < 0.5 ? 0 : 1;
      recs.add(x, y, z, Math.atan2(b.x - a.x, b.z - a.z) + (k & 1) * 0.6, 0.62 + rnd(k, 2, seg.id | 0) * 0.12, SP.azalea, v, rnd(k, 3, seg.id | 0), rnd(k, 4, seg.id | 0));
    }
    yield;
  }
}

/** lotus on ponds / quiet lake shallows, reeds along the shore */
function* waterPlants(recs, x0, z0) {
  const W = G.world;
  const bodies = W.waterBodies || [];
  for (const b of bodies) {
    if (b.type !== 'pond' && b.type !== 'lake') continue;
    const R = b.radius || 0;
    if (b.x + R + 40 < x0 || b.x - R - 40 > x0 + CHUNK || b.z + R + 40 < z0 || b.z - R - 40 > z0 + CHUNK) continue;
    const n = b.type === 'pond' ? 120 : 260;
    for (let k = 0; k < n; k++) {
      const x = x0 + rnd(k, b.x | 0, 301) * CHUNK, z = z0 + rnd(k, b.z | 0, 302) * CHUNK;
      W.waterAt(x, z, _wq);
      if (_wq.kind !== 3 && _wq.kind !== 2) continue;
      const y = W.heightAt(x, z);
      const depth = _wq.level - y;
      if (depth > 0.15 && depth < 1.6 && _wq.dist < (b.type === 'pond' ? 40 : 30) && simplex2(x / 18, z / 18, 303) > -0.1) {
        recs.add(x, _wq.level, z, rnd(k, 1, 304) * 6.28, 0.8 + rnd(k, 2, 304) * 0.5, SP.lotus, rnd(k, 3, 304) < 0.3 ? 1 : 0, rnd(k, 4, 304), rnd(k, 5, 304));
      } else if (depth > -0.3 && depth < 0.35 && rnd(k, 6, 304) < 0.6) {
        if (nearRoad(x, z, 1)) continue;
        recs.add(x, Math.max(y, _wq.level - 0.3), z, rnd(k, 7, 304) * 6.28, 0.8 + rnd(k, 8, 304) * 0.4, SP.reeds, 0, rnd(k, 9, 304), rnd(k, 10, 304));
      }
    }
    yield;
  }
}

/** park hedges / azaleas / flower beds, garden shrubs */
function* lotPlants(recs, cx, cz, x0, z0) {
  const W = G.world;
  const lots = (W.lotsInChunk && W.lotsInChunk(cx, cz)) || [];
  for (const lot of lots) {
    if (!inChunk(lot.cx, lot.cz, x0, z0)) continue;
    const seed = (lot.seed | 0) ^ 0x7a11;
    const L = (lx, lz) => W.lotToWorld(lot, lx, lz, {});
    const add = (sp, lx, lz, yaw, sc, v, r = 0.8) => {
      const p = L(lx, lz);
      if (nearRoad(p.x, p.z, r) || inBuilding(p.x, p.z, r)) return;
      if (W.waterLevelAt(p.x, p.z) > lot.y - 0.05) return;
      recs.add(p.x, lot.y, p.z, lot.yaw + yaw, sc, sp, v, rnd(lx * 7, lz * 7, seed), rnd(lx * 3, lz * 3, seed + 1));
    };
    if (lot.zone === 'park') {
      const w = lot.w, d = lot.d;
      // perimeter hedge (2 m segments) with openings for the paths
      for (const [ax, along, len] of [[0, 1, w], [1, 1, w], [2, 0, d], [3, 0, d]]) {
        for (let s = -len / 2 + 1.6; s < len / 2 - 1.4; s += 2.05) {
          if (Math.abs(s) < 3.2) continue;
          const lx = along ? s : (ax === 2 ? -1 : 1) * (w / 2 - 0.9);
          const lz = along ? (ax === 0 ? -1 : 1) * (d / 2 - 0.9) : s;
          add(SP.hedge, lx, lz, along ? 0 : Math.PI / 2, 1, 0, 0.6);
        }
      }
      // azaleas + flower beds around the fountain ring
      const fr = Math.max(3, Math.min(w, d) * 0.1) + 2.2;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + 0.26;
        const lx = Math.cos(a) * (fr + 1.2), lz = Math.sin(a) * (fr + 1.2);
        if (Math.abs(lx) < 2.4 || Math.abs(lz) < 2.4) continue;
        add(k % 3 === 0 ? SP.flowers : SP.azalea, lx, lz, a, 0.9 + rnd(k, 1, seed) * 0.3, k % 2, 0.5);
      }
      // shrub groups along the paths
      for (let k = 0; k < Math.min(40, (w * d) / 60); k++) {
        const lx = (rnd(k, 2, seed) - 0.5) * (w - 4), lz = (rnd(k, 3, seed) - 0.5) * (d - 4);
        if (Math.abs(lx) < 3.4 || Math.abs(lz) < 3.4 || Math.hypot(lx, lz) < fr + 2) continue;
        if (w > 40 && d > 40 && Math.hypot(lx - w * 0.22, lz + d * 0.22) < Math.min(w, d) * 0.12 + 2.5) continue;
        if (Math.hypot(lx + w * 0.25, lz - d * 0.24) < 7) continue;
        const r = rnd(k, 4, seed);
        add(r < 0.45 ? SP.azalea : r < 0.75 ? SP.bush : SP.flowers, lx, lz, r * 6, 0.8 + r * 0.5, (r * 10) & 1, 0.6);
      }
    } else if (lot.zone === 'house') {
      for (let k = 0; k < 6; k++) {
        const lx = (rnd(k, 5, seed) - 0.5) * (lot.w - 1.6), lz = (rnd(k, 6, seed) - 0.5) * (lot.d - 1.6);
        if (lz > lot.d / 2 - 2.6) continue;
        const r = rnd(k, 7, seed);
        add(r < 0.5 ? SP.azalea : r < 0.8 ? SP.bush : SP.flowers, lx, lz, r * 6, 0.55 + r * 0.35, (r * 10) & 1, 0.7);
      }
    }
    yield;
  }
}

/** crop rows (rice / vegetables / corn) on farmland, oriented with the fields */
function* crops(recs, x0, z0, g, angle) {
  let any = false;
  for (let k = 0; k < CG * CG; k++) if (g[k * NCH + FARM] > 0.3) any = true;
  if (!any) return;
  const W = G.world;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const cxm = x0 + CHUNK / 2, czm = z0 + CHUNK / 2;
  const ext = CHUNK * 0.72;
  const c16 = new Float32Array(16);
  let n = 0;
  for (let v = -ext; v < ext; v += 1.25) {
    for (let u = -ext; u < ext; u += 4) {
      const x = cxm + u * ca - v * sa, z = czm + u * sa + v * ca;
      if (!inChunk(x, z, x0, z0)) continue;
      let farm = cgAt(g, x0, z0, x, z, FARM);
      if (farm < 0.12) continue;
      if (farm < 0.88) {
        cover(x, z, c16);
        farm = c16[FARM];
        if (++n % 64 === 0) yield;
      }
      if (farm < 0.55) continue;
      const kind = simplex2(x / 115, z / 115, 401);
      const y = W.heightAt(x, z);
      const sp = kind < -0.05 && y < 70 ? SP.rice : kind < 0.4 ? SP.veg : SP.corn;
      // vegetables / corn rows are wider apart
      if (sp !== SP.rice && Math.round(v / 1.25) % 2 !== 0) continue;
      if (nearRoad(x, z, 2.2) || W.lotAt(x, z)) continue;
      if (W.waterLevelAt(x, z) > y - 0.05) continue;
      // yaw: local +z of the row model runs along u (dir = (ca, sa)) → yaw = atan2(dx, dz)
      recs.add(x, y, z, Math.atan2(ca, sa), 1, sp, 0, rnd(u * 3, v * 3, 402), rnd(u * 3, v * 3, 403));
    }
  }
}

export { SPECIES };
