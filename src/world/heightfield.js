// MUGEN CITY — 無限島 height pipeline (pure module with state, no system; owned by world).
//
//   macro grids   COAST / LAKE signed distances (32 m), region channels (64 m), districts (16 m)
//   height grid   Float32 2049² at 8 m: macro design + noise (ridged / eroded mountains, warped
//                 hills, mesas, dunes, cones, cliffs, shelves) + carved rivers / lake / ponds
//   base height   bicubic (Catmull-Rom) grid sample + analytic fine detail (10–23 m octaves)
//   final height  base height through the registered flattener (roads / lots), cached in 4 m
//                 lattice tiles (65² per chunk). heightAt interpolates the lattice with the exact
//                 triangulation of the terrain meshes and the Rapier heightfields.
//
// build() is a generator (time-sliced through G.jobs by worldmap.js) — ~2.5 M noise samples.

import { CONFIG } from '../core/config.js';
import { createNoise } from './wnoise.js';
import * as I from './island.js';
import { due } from './slice.js';

const HALF = CONFIG.WORLD_HALF;
const SIZE = CONFIG.WORLD_SIZE;
const CHUNK = CONFIG.CHUNK;

/** height grid */
export const GS = 8;
export const GN = SIZE / GS + 1; // 2049
/** coast / lake distance grid */
const MS = 32;
const MN = SIZE / MS + 1; // 513
/** region channel grid */
const RS = 64;
const RN = SIZE / RS + 1; // 257
/** district grid */
export const DS = 16;
export const DN = SIZE / DS + 1; // 1025
/** terrain lattice (LOD 0 mesh / heightfield collider) */
export const STEP = 4;
export const TILE_VERTS = CHUNK / STEP + 1; // 65
const LATTICE_MAX = SIZE / STEP - 1;
const MAX_TILES = 520;
/** soft height cap of every summit except 無限岳, and the radius of the summit cone override */
const SOFT_CAP = 590;
const SUMMIT_R = 780;

/** region channels (64 m) */
export const CH = {
  BASE: 0, HILL: 1, MTN: 2, FLATW: 3, FLATH: 4, CLIFF: 5, CLIFFH: 6, BEACH: 7, BEACHW: 8,
  DESERT: 9, DUNE: 10, FOREST: 11, FARM: 12, WET: 13, CITY: 14,
};
const NCH = 15;

export const state = {
  ready: false,
  seed: 0,
  /** Float32Array GN² natural height grid (rivers / lake carved) */
  H: null,
  /** Float32Array MN² signed coast distance (m, + inland) */
  coast: null,
  /** Float32Array MN² signed lake distance (m, + inside) */
  lake: null,
  /** Float32Array[NCH] RN² region channels */
  ch: null,
  /** Uint8Array DN² district index (255 = none) */
  district: null,
  /** rivers with level profiles: [{id, name, pts:[{x, z, s, y (level), w}], length, ...}] */
  rivers: [],
  /** ponds [{x, z, r, level}] */
  ponds: [],
  /** canyon polyline [{x, z, s, floor}] */
  canyon: null,
  /** lake outline flat [x, z, ...] (smoothed) */
  lakeOutline: null,
  /** main coast outline flat (smoothed) + islet outlines */
  outlines: [],
  stats: { ms: 0, land: 0, maxH: 0, peak: 0 },
  /** how the synthesis ran: workers started / ready, bands in total / delivered by workers */
  gen: { workers: 0, ready: 0, bands: 0, workerBands: 0 },
  /** bumps on every change of the final height function (flattener) */
  version: 0,
};

let N = null; // noise set
let flattener = null;
let flattenerErrors = 0;

// ------------------------------------------------------------------------------------------------
// small helpers
// ------------------------------------------------------------------------------------------------

function smooth(e0, e1, x) {
  let t = (x - e0) / (e1 - e0);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}
function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** bilinear sample of an n² grid with spacing `step` (origin -HALF) */
function bilin(g, n, step, x, z) {
  let fx = (x + HALF) / step;
  let fz = (z + HALF) / step;
  if (fx < 0) fx = 0;
  else if (fx > n - 1.0001) fx = n - 1.0001;
  if (fz < 0) fz = 0;
  else if (fz > n - 1.0001) fz = n - 1.0001;
  const ix = fx | 0;
  const iz = fz | 0;
  const tx = fx - ix;
  const tz = fz - iz;
  const o = iz * n + ix;
  const a = g[o] + (g[o + 1] - g[o]) * tx;
  const b = g[o + n] + (g[o + n + 1] - g[o + n]) * tx;
  return a + (b - a) * tz;
}

// region channel sampling with shared weights
const _rw = { o: 0, tx: 0, tz: 0 };
function regionWeights(x, z) {
  let fx = (x + HALF) / RS;
  let fz = (z + HALF) / RS;
  if (fx < 0) fx = 0;
  else if (fx > RN - 1.0001) fx = RN - 1.0001;
  if (fz < 0) fz = 0;
  else if (fz > RN - 1.0001) fz = RN - 1.0001;
  const ix = fx | 0;
  const iz = fz | 0;
  _rw.tx = fx - ix;
  _rw.tz = fz - iz;
  _rw.o = iz * RN + ix;
}
function rch(c) {
  const g = state.ch[c];
  const o = _rw.o;
  const a = g[o] + (g[o + 1] - g[o]) * _rw.tx;
  const b = g[o + RN] + (g[o + RN + 1] - g[o + RN]) * _rw.tx;
  return a + (b - a) * _rw.tz;
}

/**
 * region(x, z, out) → out filled with every region channel (bilinear). `out` is an array of
 * length ≥ NCH indexed by CH.*.
 */
export function region(x, z, out) {
  regionWeights(x, z);
  for (let c = 0; c < NCH; c++) out[c] = rch(c);
  return out;
}

// ------------------------------------------------------------------------------------------------
// macro construction
// ------------------------------------------------------------------------------------------------

function shepard(x, z, anchors, bgH, bgW) {
  let sw = bgW;
  let sh = bgH * bgW;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const dx = x - a[0];
    const dz = z - a[1];
    const r2 = a[3] * a[3];
    const d2 = dx * dx + dz * dz;
    if (d2 >= r2) continue;
    let w = 1 - d2 / r2;
    w *= w;
    sw += w;
    sh += w * a[2];
  }
  return sh / sw;
}

function blobMax(x, z, list) {
  let m = 0;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const dx = x - b[0];
    const dz = z - b[1];
    const d2 = dx * dx + dz * dz;
    const r2 = b[2] * b[2];
    if (d2 >= r2) continue;
    let w = 1 - d2 / r2;
    w = w * w * (b[3] === undefined ? 1 : b[3]);
    if (w > m) m = w;
  }
  return m;
}

function rectSd(x, z, f) {
  const c = Math.cos(f.rot);
  const s = Math.sin(f.rot);
  const dx = x - f.x;
  const dz = z - f.z;
  const lx = Math.abs(dx * c + dz * s) - f.hw;
  const lz = Math.abs(-dx * s + dz * c) - f.hd;
  const ox = lx > 0 ? lx : 0;
  const oz = lz > 0 ? lz : 0;
  return Math.hypot(ox, oz) + Math.min(Math.max(lx, lz), 0);
}

const ridgeLines = I.RIDGES.map((r) => {
  const pts = r.map((p) => ({ x: p[0], z: p[1], h: p[2], w: p[3] }));
  return pts;
});

function ridgeEnvelope(x, z) {
  let best = 0;
  for (let r = 0; r < ridgeLines.length; r++) {
    const pts = ridgeLines[r];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const l2 = ex * ex + ez * ez;
      let t = ((x - a.x) * ex + (z - a.z) * ez) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = x - a.x - ex * t;
      const dz = z - a.z - ez * t;
      const d = Math.sqrt(dx * dx + dz * dz);
      const hw = a.w + (b.w - a.w) * t;
      if (d >= hw) continue;
      const u = d / hw;
      const h = (a.h + (b.h - a.h) * t) * Math.pow(1 - u, 1.45) * (1 + 1.45 * u);
      if (h > best) best = h;
    }
  }
  return best;
}

/** the coast outlines (main island + islets) → state.outlines; returns the polygons */
function coastOutlines() {
  const main = I.smoothClosed(I.MAIN_COAST, 60);
  const polys = [main];
  state.outlines = [{ id: 'main', pts: main }];
  for (const islet of I.ISLETS) {
    const pts = I.isletOutline(islet, N.a);
    polys.push(pts);
    state.outlines.push({ id: islet.id, pts });
  }
  return polys;
}

function* buildCoast() {
  const mask = new Uint8Array(MN * MN);
  const polys = coastOutlines();
  I.rasterPolys(mask, MN, MS, polys, 1);
  yield;
  const sd = yield* I.signedDistanceSliced(mask, MN, MS);
  yield;
  // light blur to remove raster steps
  const tmp = new Float32Array(sd.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let iz = 1; iz < MN - 1; iz++) {
      for (let ix = 1; ix < MN - 1; ix++) {
        const o = iz * MN + ix;
        tmp[o] = (sd[o] * 4 + sd[o - 1] + sd[o + 1] + sd[o - MN] + sd[o + MN]) / 8;
      }
    }
    for (let iz = 1; iz < MN - 1; iz++) for (let ix = 1; ix < MN - 1; ix++) sd[iz * MN + ix] = tmp[iz * MN + ix];
    yield;
  }
  state.coast = sd;

  const lmask = new Uint8Array(MN * MN);
  const lake = I.smoothClosed(I.LAKE.outline, 30);
  state.lakeOutline = lake;
  I.rasterPolys(lmask, MN, MS, [lake], 1);
  yield;
  state.lake = yield* I.signedDistanceSliced(lmask, MN, MS);
  yield;
}

function* buildRegions() {
  const ch = [];
  for (let c = 0; c < NCH; c++) ch.push(new Float32Array(RN * RN));
  state.ch = ch;
  for (let iz = 0; iz < RN; iz++) {
    const z = iz * RS - HALF;
    for (let ix = 0; ix < RN; ix++) {
      const x = ix * RS - HALF;
      const o = iz * RN + ix;
      const coast = bilin(state.coast, MN, MS, x, z);
      if (coast < -900) {
        ch[CH.BASE][o] = 18;
        continue;
      }
      const base = shepard(x, z, I.BASE_ANCHORS, 18, 0.02);
      ch[CH.BASE][o] = base;
      ch[CH.HILL][o] = shepard(x, z, I.HILL_ANCHORS, 26, 0.02);
      ch[CH.MTN][o] = ridgeEnvelope(x, z);
      // flats
      let fw = 0;
      let fsum = 0;
      let fh = 0;
      for (let k = 0; k < I.FLATS.length; k++) {
        const f = I.FLATS[k];
        const d = rectSd(x, z, f);
        if (d >= f.blend) continue;
        const w = f.w * (1 - smooth(-f.blend * 0.15, f.blend, d));
        if (w <= 0) continue;
        if (w > fw) fw = w;
        fsum += w;
        fh += w * (f.h === null ? base : f.h);
      }
      ch[CH.FLATW][o] = fw;
      ch[CH.FLATH][o] = fsum > 0 ? fh / fsum : base;
      // cliffs + beaches
      let cw = 0;
      let ch2 = 0;
      let csum = 0;
      for (let k = 0; k < I.CLIFFS.length; k++) {
        const c = I.CLIFFS[k];
        const d2 = (x - c[0]) * (x - c[0]) + (z - c[1]) * (z - c[1]);
        if (d2 >= c[2] * c[2]) continue;
        let w = 1 - d2 / (c[2] * c[2]);
        w = Math.sqrt(w);
        if (w > cw) cw = w;
        csum += w;
        ch2 += w * c[3];
      }
      ch[CH.CLIFF][o] = cw;
      ch[CH.CLIFFH][o] = csum > 0 ? ch2 / csum : 0;
      let bw = 0;
      let bwid = 0;
      let bsum = 0;
      for (let k = 0; k < I.BEACHES.length; k++) {
        const b = I.BEACHES[k];
        const d2 = (x - b[0]) * (x - b[0]) + (z - b[1]) * (z - b[1]);
        if (d2 >= b[2] * b[2]) continue;
        let w = 1 - d2 / (b[2] * b[2]);
        w = Math.sqrt(w);
        if (w > bw) bw = w;
        bsum += w;
        bwid += w * b[3];
      }
      ch[CH.BEACH][o] = smooth(0.05, 0.45, bw);
      ch[CH.BEACHW][o] = bsum > 0 ? bwid / bsum : 0;
      // desert ellipse
      {
        const D = I.DESERT;
        const c = Math.cos(D.rot);
        const s = Math.sin(D.rot);
        const lx = ((x - D.x) * c + (z - D.z) * s) / D.rx;
        const lz = (-(x - D.x) * s + (z - D.z) * c) / D.rz;
        const r = Math.sqrt(lx * lx + lz * lz);
        const edge = (r - 1) * Math.min(D.rx, D.rz);
        ch[CH.DESERT][o] = 1 - smooth(-D.blend * 0.5, D.blend * 0.5, edge);
      }
      {
        const U = I.DUNES;
        const d = Math.hypot(x - U.x, z - U.z);
        ch[CH.DUNE][o] = 1 - smooth(U.r - U.blend, U.r, d);
      }
      ch[CH.FOREST][o] = blobMax(x, z, I.FORESTS);
      ch[CH.FARM][o] = blobMax(x, z, I.FARMS);
      ch[CH.WET][o] = blobMax(x, z, I.WETLANDS);
      ch[CH.CITY][o] = 0;
    }
    if (due()) yield;
  }
  // city weight: distance-blurred inside of CITY_BOUNDS
  const cityMask = new Uint8Array(RN * RN);
  const cityPoly = [];
  for (const p of I.CITY_BOUNDS) cityPoly.push(p[0], p[1]);
  rasterRN(cityMask, cityPoly);
  for (let i = 0; i < RN * RN; i++) ch[CH.CITY][i] = cityMask[i];
  blurChannel(ch[CH.CITY], 3);
  yield;
}

function rasterRN(mask, poly) {
  I.rasterPolys(mask, RN, RS, [poly], 1);
}

function blurChannel(g, passes) {
  const tmp = new Float32Array(g.length);
  for (let p = 0; p < passes; p++) {
    for (let iz = 1; iz < RN - 1; iz++) {
      for (let ix = 1; ix < RN - 1; ix++) {
        const o = iz * RN + ix;
        tmp[o] = (g[o] * 4 + g[o - 1] + g[o + 1] + g[o - RN] + g[o + RN]) / 8;
      }
    }
    for (let iz = 1; iz < RN - 1; iz++) for (let ix = 1; ix < RN - 1; ix++) g[iz * RN + ix] = tmp[iz * RN + ix];
  }
}

// ------------------------------------------------------------------------------------------------
// natural height synthesis (before water carving)
// ------------------------------------------------------------------------------------------------

/**
 * coastAt(x, z) → signed distance to the shoreline in metres (+ inland) including the coastline
 * noise of the height synthesis (so `coastAt < 0` ⇔ sea floor, before rivers / lakes).
 */
export function coastAt(x, z) {
  const c = bilin(state.coast, MN, MS, x, z);
  if (c < -1600 || c > 1600) return c;
  regionWeights(x, z);
  return c + coastNoise(x, z, rch(CH.BEACH), rch(CH.CLIFF));
}

function coastNoise(x, z, beach, cliff) {
  const a = N.a;
  const wild = (1 - beach) * (1 - rch(CH.CITY));
  const amp = 55 * (1 - beach * 0.75) + 40 * cliff + 70 * wild;
  // headlands and coves on the wild (non-beach, non-city) coasts, smooth arcs on beaches
  return amp * a.fbm(x / 650, z / 650, 3) + 120 * wild * a.s(x / 1700 + 5.3, z / 1700 - 2.2) +
    18 * (1 - beach) * a.s(x / 110, z / 110) + 6 * (1 - beach) * a.s(x / 37, z / 37);
}

function cone(x, z, c) {
  const dx = x - c[0];
  const dz = z - c[1];
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d >= c[3]) return 0;
  const u = d / c[3];
  let h = c[2] * Math.pow(1 - u, c[4]);
  if (c[5] > 0) {
    // crater: rim at craterR, bowl inside
    const cr = c[5];
    const rimH = c[2] * Math.pow(1 - cr / c[3], c[4]);
    if (d < cr) {
      const k = d / cr;
      h = rimH - c[6] * (1 - k * k * k * k) + 6 * k * k;
    } else {
      const k = smooth(cr, cr * 1.6, d);
      h = h * k + (rimH + 6) * (1 - k);
    }
  }
  return h;
}

const _sd = [0, 0, 0];

/** natural land / sea floor height at (x, z) without rivers, lake and ponds */
function natural(x, z) {
  const cRaw = bilin(state.coast, MN, MS, x, z);
  if (cRaw < -1600) return -95 + 4 * N.a.s(x / 900, z / 900);
  regionWeights(x, z);
  const beach = rch(CH.BEACH);
  const cliff = rch(CH.CLIFF);
  const c = cRaw + coastNoise(x, z, beach, cliff);
  const a = N.a;
  const b = N.b;
  if (c < 0) {
    // ---- sea floor: beach shelves (turquoise shallows), steep drops under cliffs, deep port bay
    const o = -c;
    const flat = rch(CH.FLATW);
    let depth = (0.011 + 0.026 * (1 - beach)) * o + 0.000028 * o * o;
    depth += cliff * (12 * smooth(0, 70, o));
    depth += flat * 13 * smooth(0, 45, o) * (1 - beach);
    depth *= 1 + 0.22 * a.fbm(x / 420, z / 420, 3);
    if (beach > 0.2) depth += beach * 0.35 * Math.max(0, a.s(x / 60, z / 60)) * smooth(10, 120, o);
    if (cliff > 0.3) depth -= cliff * 4 * Math.max(0, b.ridged(x / 140, z / 140, 2) - 0.45) * (1 - smooth(20, 200, o));
    if (depth > 95) depth = 95;
    return -depth;
  }

  // ---- land
  const base = rch(CH.BASE);
  const hillA = rch(CH.HILL);
  const mtnE = rch(CH.MTN);
  const desert = rch(CH.DESERT);
  // domain-warped hills
  const wx = x + 240 * a.s(x / 1300, z / 1300);
  const wz = z + 240 * a.s(x / 1300 + 31.7, z / 1300 - 12.1);
  let hills = 0;
  if (hillA > 0.3) hills = hillA * (0.5 + 0.5 * a.fbm(wx / 850, wz / 850, 5));
  let h = base + hills;
  // mountains: ridged crests + derivative-damped "eroded" relief inside the ridge envelope
  if (mtnE > 1) {
    const r = b.ridged(wx / 1700, wz / 1700, 6);
    const e = b.eroded(x / 1250 + 5.3, z / 1250 - 2.1, 5);
    const shape = 0.28 + 0.72 * r;
    h += mtnE * shape + mtnE * 0.28 * e;
  }
  // cones (summit, volcano, knolls)
  for (let k = 0; k < I.CONES.length; k++) {
    const cn = I.CONES[k];
    const dx = x - cn[0];
    const dz = z - cn[1];
    if (dx * dx + dz * dz >= cn[3] * cn[3]) continue;
    let ch = cone(x, z, cn);
    if (cn[5] > 0) {
      // volcano: radial gullies
      const d = Math.sqrt(dx * dx + dz * dz);
      ch *= 1 + 0.07 * b.ridged(x / 160, z / 160, 3) * smooth(cn[5] * 1.3, cn[5] * 2.5, d);
    }
    h += ch;
  }
  // 無限岳: other summits stay below it (soft cap), the peak gets a steep upper cone and a flat
  // observatory summit at exactly PEAK.y
  {
    const P = I.PEAK;
    const dx = x - P.x;
    const dz = z - P.z;
    const d2 = dx * dx + dz * dz;
    if (h > SOFT_CAP && d2 > SUMMIT_R * SUMMIT_R) h = SOFT_CAP + (h - SOFT_CAP) * 0.3;
    if (d2 < SUMMIT_R * SUMMIT_R) {
      const d = Math.sqrt(d2);
      const fr = I.CONES[0][7];
      const prof = d <= fr ? P.y : P.y - (d - fr) * 0.56 * (1 + 0.22 * b.s(x / 210, z / 210));
      const w = 1 - smooth(fr, SUMMIT_R, d);
      h += (prof - h) * w;
    }
  }
  // desert: mesas (terraced plateaus) + dune field
  if (desert > 0.01) {
    const rel = h - base;
    const step = 17;
    const q = rel / step;
    const fq = q - Math.floor(q);
    const terr = (Math.floor(q) + smooth(0.5, 0.94, fq)) * step;
    const m = desert * 0.8 * smooth(5, 28, rel);
    h = base + rel * (1 - m) + terr * m;
    const mesa = b.fbm(x / 520, z / 520, 3);
    h += desert * 26 * smooth(0.12, 0.3, mesa);
    const dune = rch(CH.DUNE);
    if (dune > 0.01) {
      const U = I.DUNES;
      const dirx = 0.83;
      const dirz = 0.56;
      const sx = (x * dirx + z * dirz) / U.wavelength + 0.9 * a.s(x / 300, z / 300);
      const f = sx - Math.floor(sx);
      const prof = f < 0.72 ? f / 0.72 : (1 - f) / 0.28;
      const amp = U.height * (0.6 + 0.4 * a.s(x / 230 + 4.1, z / 230));
      h += dune * amp * prof * prof * (0.7 + 0.3 * prof);
    }
  }
  // flat buildable zones
  const fw = rch(CH.FLATW);
  if (fw > 0) {
    let target = rch(CH.FLATH);
    // gentle undulation keeps big flats from looking like a table
    target += 1.2 * a.s(x / 700, z / 700) * (1 - fw * 0.7);
    h += (target - h) * fw;
  }
  // coastal ramp: beaches stay low and wide, cliffs rise within a few metres
  const lowSlope = 0.012 + 0.02 * (1 - beach);
  let low = c * lowSlope;
  if (low > 4) low = 4;
  const rampW = (260 - 150 * beach) * (1 - cliff) + 24 * cliff;
  const k = smooth(0, rampW, c);
  h = low + (h > low ? h - low : 0) * k;
  if (cliff > 0.05) {
    const top = rch(CH.CLIFFH) * (0.75 + 0.25 * a.s(x / 240, z / 240));
    const face = smooth(2, 26, c) * (1 - smooth(260, 900, c));
    const ch = top * cliff * face;
    if (ch > h) h = ch;
  }
  if (h < 0.15) h = 0.15 + c * 0.002;
  return h;
}

// ------------------------------------------------------------------------------------------------
// water carving
// ------------------------------------------------------------------------------------------------

/** grid height at node (no interpolation) */
function node(ix, iz) {
  if (ix < 0) ix = 0;
  else if (ix >= GN) ix = GN - 1;
  if (iz < 0) iz = 0;
  else if (iz >= GN) iz = GN - 1;
  return state.H[iz * GN + ix];
}

function gridBilinear(x, z) {
  return bilin(state.H, GN, GS, x, z);
}

function buildRiverProfiles() {
  state.rivers = [];
  for (const R of I.RIVERS) {
    const pts = I.smoothOpen(R.points, 16);
    const len = pts[pts.length - 1].s;
    const lv = new Float64Array(pts.length);
    let start = R.from === 'lake' ? I.LAKE.level - 40 : Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      // valley floor estimate: minimum of the natural ground across the channel
      let g = gridBilinear(p.x, p.z);
      const tx = i < pts.length - 1 ? pts[i + 1].x - p.x : p.x - pts[i - 1].x;
      const tz = i < pts.length - 1 ? pts[i + 1].z - p.z : p.z - pts[i - 1].z;
      const tl = Math.hypot(tx, tz) || 1;
      for (const off of [-24, 24]) {
        const v = gridBilinear(p.x - (tz / tl) * off, p.z + (tx / tl) * off);
        if (v < g) g = v;
      }
      let y = g - 1.2;
      if (i === 0 && start < Infinity) y = Math.min(y, start);
      if (i > 0) y = Math.min(y, lv[i - 1] - 0.0015 * (p.s - pts[i - 1].s));
      lv[i] = y;
    }
    // smooth while keeping it monotone; ease the last 400 m into the sea
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 1; i < pts.length - 1; i++) lv[i] = Math.min(lv[i - 1] - 0.001, (lv[i - 1] + lv[i] * 2 + lv[i + 1]) / 4);
    }
    for (let i = 0; i < pts.length; i++) {
      const toMouth = len - pts[i].s;
      const k = smooth(0, 450, toMouth);
      lv[i] = lv[i] * k + -0.3 * (1 - k);
      if (lv[i] < -0.3) lv[i] = -0.3;
    }
    const fromLake = R.from === 'lake';
    const river = {
      id: R.id, name: R.name, length: len, valley: R.valley, fromLake,
      // valley width per point: a narrow gorge below the dam widening downstream
      pts: pts.map((p, i) => ({
        x: p.x, z: p.z, s: p.s, y: lv[i], w: R.w0 + (R.w1 - R.w0) * (p.s / len),
        v: fromLake ? 45 + (R.valley - 45) * smooth(0, 700, p.s) : R.valley,
      })),
    };
    state.rivers.push(river);
  }
}

function* carveRivers() {
  const H = state.H;
  for (const river of state.rivers) {
    const pts = river.pts;
    const reach = river.valley + 30;
    // per node best (distance, level, width) over the river's segments
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.z > maxZ) maxZ = p.z;
    }
    const ix0 = Math.max(0, Math.floor((minX - reach + HALF) / GS));
    const ix1 = Math.min(GN - 1, Math.ceil((maxX + reach + HALF) / GS));
    const iz0 = Math.max(0, Math.floor((minZ - reach + HALF) / GS));
    const iz1 = Math.min(GN - 1, Math.ceil((maxZ + reach + HALF) / GS));
    const W = ix1 - ix0 + 1;
    const Hh = iz1 - iz0 + 1;
    const bestD = new Float32Array(W * Hh).fill(1e9);
    const bestY = new Float32Array(W * Hh);
    const bestW = new Float32Array(W * Hh);
    const bestV = new Float32Array(W * Hh);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const sx0 = Math.max(ix0, Math.floor((Math.min(a.x, b.x) - reach + HALF) / GS));
      const sx1 = Math.min(ix1, Math.ceil((Math.max(a.x, b.x) + reach + HALF) / GS));
      const sz0 = Math.max(iz0, Math.floor((Math.min(a.z, b.z) - reach + HALF) / GS));
      const sz1 = Math.min(iz1, Math.ceil((Math.max(a.z, b.z) + reach + HALF) / GS));
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const l2 = ex * ex + ez * ez || 1;
      for (let iz = sz0; iz <= sz1; iz++) {
        const z = iz * GS - HALF;
        for (let ix = sx0; ix <= sx1; ix++) {
          const x = ix * GS - HALF;
          let t = ((x - a.x) * ex + (z - a.z) * ez) / l2;
          // nothing upstream of a dam outlet is carved
          if (i === 0 && river.fromLake && t < 0) continue;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = x - a.x - ex * t;
          const dz = z - a.z - ez * t;
          const d = Math.sqrt(dx * dx + dz * dz);
          const o = (iz - iz0) * W + (ix - ix0);
          if (d < bestD[o]) {
            bestD[o] = d;
            bestY[o] = a.y + (b.y - a.y) * t;
            bestW[o] = a.w + (b.w - a.w) * t;
            bestV[o] = a.v + (b.v - a.v) * t;
          }
        }
      }
      if (due()) yield;
    }
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const o = (iz - iz0) * W + (ix - ix0);
        const d = bestD[o];
        const valley = bestV[o];
        if (d > valley + 20) continue;
        const L = bestY[o];
        const hw = bestW[o] * 0.5;
        const g = iz * GN + ix;
        const h0 = H[g];
        let h;
        if (d < hw) {
          const u = d / hw;
          h = L - (1.4 + hw * 0.09) * Math.sqrt(1 - u * u) - 0.25;
        } else if (d < hw + 7) {
          h = L - 0.25 + ((d - hw) / 7) * 1.0;
        } else {
          const e = d - hw - 7;
          const wall = L + 0.75 + Math.pow(e, 1.25) * 0.075;
          h = h0 < wall ? h0 : wall;
          // blend back to the natural ground at the valley edge
          const k = smooth(valley * 0.6, valley + 20, d);
          h = h + (h0 - h) * k;
          if (h > h0) h = h0;
        }
        H[g] = h;
      }
      if (due()) yield;
    }
  }
}

function* carveLake() {
  const H = state.H;
  const L = I.LAKE;
  const lv = L.level;
  // lake channel to the dam: the outline ends at the dam line
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const o2 = state.lakeOutline;
  for (let i = 0; i < o2.length; i += 2) {
    minX = Math.min(minX, o2[i]);
    maxX = Math.max(maxX, o2[i]);
    minZ = Math.min(minZ, o2[i + 1]);
    maxZ = Math.max(maxZ, o2[i + 1]);
  }
  const pad = 420;
  const ix0 = Math.max(0, Math.floor((minX - pad + HALF) / GS));
  const ix1 = Math.min(GN - 1, Math.ceil((maxX + pad + HALF) / GS));
  const iz0 = Math.max(0, Math.floor((minZ - pad + HALF) / GS));
  const iz1 = Math.min(GN - 1, Math.ceil((maxZ + pad + HALF) / GS));
  const D = I.DAM;
  for (let iz = iz0; iz <= iz1; iz++) {
    const z = iz * GS - HALF;
    for (let ix = ix0; ix <= ix1; ix++) {
      const x = ix * GS - HALF;
      const sd = bilin(state.lake, MN, MS, x, z) + 9 * N.a.s(x / 90, z / 90);
      const g = iz * GN + ix;
      const h0 = H[g];
      const dDam = Math.hypot(x - D.x, z - D.z);
      if (sd > 0) {
        const depth = L.depth * smooth(0, 260, sd) + 1.2 * smooth(0, 30, sd);
        H[g] = Math.min(h0, lv - 0.4 - depth);
      } else {
        const e = -sd;
        let h = h0;
        if (e < 140 && dDam > 170) {
          // rim: the basin always holds the water
          const rim = lv + 0.5 + e * 0.06;
          const k = 1 - smooth(40, 140, e);
          h = h0 < rim ? h0 + (rim - h0) * k : h0;
          if (e < 6 && h < lv + 0.5) h = lv + 0.5;
        }
        // banks: the basin walls rise gradually (no cliff where the outline cuts a slope)
        const cap = lv + 0.8 + e * 0.32 + Math.max(0, e - 70) * 0.42 + 6 * N.a.s(x / 140 + 3.1, z / 140);
        if (h > cap) h = cap + (h - cap) * smooth(pad - 90, pad, e);
        H[g] = h;
      }
    }
    if (due()) yield;
  }
  // channel from the lake edge to the dam axis
  const dx = Math.sin(D.yaw);
  const dz = Math.cos(D.yaw);
  for (let s = -140; s <= 10; s += 4) {
    const px = D.x + dx * 0;
    const pz = D.z + s;
    for (let w = -55; w <= 55; w += 4) {
      const x = px + w + dz * 0;
      const ixx = Math.round((x + HALF) / GS);
      const izz = Math.round((pz + HALF) / GS);
      if (ixx < 0 || izz < 0 || ixx >= GN || izz >= GN) continue;
      const g = izz * GN + ixx;
      const u = Math.abs(w) / 55;
      const bed = lv - 6 - 8 * (1 - u * u);
      if (H[g] > bed) H[g] = bed + (H[g] - bed) * smooth(0.75, 1, u);
    }
  }
  yield;
}

function buildPonds() {
  state.ponds = [];
  for (const p of I.PONDS) {
    const g = gridBilinear(p[0], p[1]);
    state.ponds.push({ x: p[0], z: p[1], r: p[2], level: g - 0.35 });
  }
}

function carvePonds() {
  const H = state.H;
  for (const p of state.ponds) {
    const reach = p.r + 30;
    const ix0 = Math.max(0, Math.floor((p.x - reach + HALF) / GS));
    const ix1 = Math.min(GN - 1, Math.ceil((p.x + reach + HALF) / GS));
    const iz0 = Math.max(0, Math.floor((p.z - reach + HALF) / GS));
    const iz1 = Math.min(GN - 1, Math.ceil((p.z + reach + HALF) / GS));
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const x = ix * GS - HALF;
        const z = iz * GS - HALF;
        const d = Math.hypot(x - p.x, z - p.z) * (1 + 0.15 * N.a.s(x / 25, z / 25));
        const g = iz * GN + ix;
        if (d < p.r) {
          const u = d / p.r;
          H[g] = Math.min(H[g], p.level - 0.3 - 1.6 * (1 - u * u));
        } else if (d < p.r + 30) {
          const rim = p.level + 0.25 + (d - p.r) * 0.05;
          const k = 1 - smooth(p.r + 6, p.r + 30, d);
          H[g] = H[g] + (rim - H[g]) * k;
        }
      }
    }
  }
}

function buildCanyon() {
  const C = I.CANYON;
  const pts = I.smoothOpen(C.points, 20);
  const len = pts[pts.length - 1].s;
  state.canyon = pts.map((p) => ({ x: p.x, z: p.z, s: p.s, floor: 0 }));
  state.canyonLen = len;
}

/** canyon carve applied inside natural() pass (after the desert terraces): returns new h */
function canyonCarve(x, z, h, coast) {
  const C = I.CANYON;
  const pts = state.canyon;
  // quick reject by bounding box
  if (x < -6000 || x > -3300 || z < -2500 || z > -950) return h;
  let best = Infinity;
  let bs = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const l2 = ex * ex + ez * ez || 1;
    let t = ((x - a.x) * ex + (z - a.z) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - a.x - ex * t;
    const dz = z - a.z - ez * t;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) {
      best = d2;
      bs = a.s + (b.s - a.s) * t;
    }
  }
  let d = Math.sqrt(best);
  d += 14 * N.b.s(x / 70, z / 70);
  const reach = C.floorHalf + C.wallHalf;
  if (d > reach + 60) return h;
  const u = bs / state.canyonLen;
  // canyon floor descends to the sea
  const floor = Math.max(1.2, (1 - u) * 46 + 2) - 0.3;
  const top = Math.max(h, floor + C.depth * (1 - u * 0.6));
  let target;
  if (d <= C.floorHalf) target = floor + 0.6 * N.a.s(x / 30, z / 30);
  else {
    const t = (d - C.floorHalf) / C.wallHalf;
    // stepped walls
    const steps = 4;
    const q = Math.min(1, t) * steps;
    const fq = q - Math.floor(q);
    const st = (Math.floor(q) + smooth(0.55, 0.95, fq)) / steps;
    target = floor + (top - floor) * Math.min(1, st);
  }
  const k = 1 - smooth(reach, reach + 60, d);
  // the canyon cuts down, never builds up (except its rim plateau)
  const v = target * k + h * (1 - k);
  return d > reach ? Math.min(h, v) : v;
}

// ------------------------------------------------------------------------------------------------
// districts
// ------------------------------------------------------------------------------------------------

function* buildDistricts() {
  const D = I.DISTRICT_DEFS;
  const grid = new Uint8Array(DN * DN).fill(255);
  const cityMask = new Uint8Array(DN * DN);
  const cityPoly = [];
  for (const p of I.CITY_BOUNDS) cityPoly.push(p[0], p[1]);
  I.rasterPolys(cityMask, DN, DS, [cityPoly], 1);
  const city = [];
  const towns = [];
  const nature = [];
  const islands = [];
  D.forEach((d, i) => {
    if (d.kind === 'city') city.push(i);
    else if (d.kind === 'town') towns.push(i);
    else if (d.kind === 'island') islands.push(i);
    else nature.push(i);
  });
  const isletOf = (x, z) => {
    let best = null;
    let bd = Infinity;
    for (const isl of I.ISLETS) {
      const dd = Math.hypot(x - isl.x, z - isl.z) / Math.max(isl.rx, isl.rz);
      if (dd < bd) {
        bd = dd;
        best = isl;
      }
    }
    return bd < 1.6 ? best : null;
  };
  const voronoi = (list, x, z) => {
    let best = 255;
    let bd = Infinity;
    for (let k = 0; k < list.length; k++) {
      const d = D[list[k]];
      const dx = x - d.seed[0];
      const dz = z - d.seed[1];
      const v = dx * dx + dz * dz - d.weight * d.weight * Math.sign(d.weight) * 9;
      if (v < bd) {
        bd = v;
        best = list[k];
      }
    }
    return best;
  };
  for (let iz = 0; iz < DN; iz++) {
    const z = iz * DS - HALF;
    for (let ix = 0; ix < DN; ix++) {
      const x = ix * DS - HALF;
      const c = bilin(state.coast, MN, MS, x, z);
      if (c < -60) continue;
      const o = iz * DN + ix;
      // warp the query point for organic borders
      const wx = x + 70 * N.a.s(x / 400, z / 400);
      const wz = z + 70 * N.a.s(x / 400 + 9.1, z / 400 - 3.3);
      let id = 255;
      for (let k = 0; k < towns.length; k++) {
        const t = D[towns[k]];
        if (Math.hypot(wx - t.circle[0], wz - t.circle[1]) < t.circle[2]) {
          id = towns[k];
          break;
        }
      }
      if (id === 255 && cityMask[o]) id = voronoi(city, wx, wz);
      if (id === 255) {
        const isl = isletOf(x, z);
        if (isl) {
          for (const k of islands) {
            if (D[k].islet === isl.id) id = k;
          }
          if (id === 255) for (const k of islands) if (D[k].islet === '*') id = k;
        }
      }
      if (id === 255) id = voronoi(nature, wx, wz);
      grid[o] = id;
    }
    if (due()) yield;
  }
  state.district = grid;
}

let districtBake = null;
let districtSeed = -1;

/**
 * useDistrictGrid(grid: Uint8Array DN² | null, seed) — a recorded district grid for `seed`
 * (world bake, see bake.js): the running / next build() of that seed takes it instead of
 * computing it. Call before the build reaches its last step; ignored when it does not fit.
 */
export function useDistrictGrid(grid, seed) {
  districtBake = grid && grid.length === DN * DN ? grid : null;
  districtSeed = seed >>> 0;
}

// ------------------------------------------------------------------------------------------------
// build
// ------------------------------------------------------------------------------------------------

/** token yielded by build() while it waits for worker results (the driver must not spin on it) */
export const WAIT = { wait: true };
/** rows per work band of the synthesis pass */
export const BAND_ROWS = 64;

/**
 * prepare(seed) → generator: the noise set and the macro grids (coast / lake distances, region
 * channels, canyon) — everything the synthesis of a grid row needs. Used by build() and by the
 * synthesis workers (hf_worker.js).
 */
export function* prepare(seed) {
  state.ready = false;
  state.seed = seed >>> 0;
  N = { a: createNoise(seed ^ 0x51a7), b: createNoise(seed ^ 0x7e11) };
  clearTiles();
  yield 0;
  yield* buildCoast();
  yield 0.04;
  yield* buildRegions();
  yield 0.1;
  buildCanyon();
  yield;
}

/**
 * macroTables() → copies of the macro grids prepare() built: {coast, lake, ch} (a synthesis
 * worker hands them to the main thread, which then does not have to compute them again)
 */
export function macroTables() {
  return { coast: state.coast.slice(), lake: state.lake.slice(), ch: state.ch.map((c) => c.slice()) };
}

/**
 * adoptMacro(seed, tables) → true when the macro grids of macroTables() (same seed, same code,
 * same engine: the same bits) were installed instead of running prepare(); the cheap parts
 * (noise set, outlines, canyon) are built here.
 */
function adoptMacro(seed, t) {
  const grid = (a, n) => a instanceof Float32Array && a.length === n;
  if (!t || !grid(t.coast, MN * MN) || !grid(t.lake, MN * MN) || !Array.isArray(t.ch) || t.ch.length !== NCH) return false;
  for (let c = 0; c < NCH; c++) if (!grid(t.ch[c], RN * RN)) return false;
  state.ready = false;
  state.seed = seed >>> 0;
  N = { a: createNoise(seed ^ 0x51a7), b: createNoise(seed ^ 0x7e11) };
  clearTiles();
  coastOutlines();
  state.coast = t.coast;
  state.lakeOutline = I.smoothClosed(I.LAKE.outline, 30);
  state.lake = t.lake;
  state.ch = t.ch;
  buildCanyon();
  return true;
}

/**
 * synthRows(out, o0, iz0, iz1, acc) — natural heights (canyon carved) of the grid rows
 * [iz0, iz1) into out, row iz0 at offset o0; acc.land / acc.maxH accumulate the statistics.
 */
export function synthRows(out, o0, iz0, iz1, acc) {
  let land = 0;
  let maxH = acc.maxH;
  for (let iz = iz0; iz < iz1; iz++) {
    const z = iz * GS - HALF;
    const row = o0 + (iz - iz0) * GN;
    for (let ix = 0; ix < GN; ix++) {
      const x = ix * GS - HALF;
      let h = natural(x, z);
      if (h > 0) {
        if (x > -6000 && x < -3300 && z > -2500 && z < -950) h = canyonCarve(x, z, h, 0);
        land++;
        if (h > maxH) maxH = h;
      }
      out[row + ix] = h;
    }
  }
  acc.land += land;
  acc.maxH = maxH;
}

/**
 * build(seed, makePool?) → generator; yields progress fractions (0..1) or WAIT (parked until
 * worker results arrive). After completion `state.ready`. `makePool(seed, rows, bandRows, H,
 * rowLen)` may return a worker pool (hf_pool.js) that computes bands of rows in parallel; the
 * result is the same with or without it.
 */
/** grid rows per step of the main-thread synthesis (a row = 2049 points; canyon rows cost most) */
const STEP_ROWS = 1;

export function* build(seed, makePool) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const H = new Float32Array(GN * GN);
  // (the workers start first: they build their own macro grids while this thread builds its)
  let pool = null;
  try {
    pool = makePool ? makePool(seed >>> 0, GN, BAND_ROWS, H, GN) : null;
  } catch (err) {
    pool = null;
  }
  const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  // (time spent in prepare() itself, without the pauses between its steps)
  let prepMs = 0;
  if (pool) {
    try {
      // While the caller has other work for this thread (pool.hold) the macro grids are not
      // built here: the first worker hands over its own (the same bits). Without such work, or
      // when they do not come, this thread builds them as before.
      while (pool.wantMacro && pool.hold && pool.hold() && !pool.macro) yield WAIT;
      const macro = pool.macro;
      pool.macro = null;
      if (macro && adoptMacro(seed, macro)) {
        // (speed of this thread unknown: assume a worker's — see pool.take)
        prepMs = pool.timing().prep;
        state.gen.macro = 'worker';
        yield 0.1;
      } else {
        state.gen.macro = 'main';
        const it = prepare(seed);
        for (;;) {
          const t = clock();
          const r = it.next();
          prepMs += clock() - t;
          if (r.done) break;
          yield r.value;
        }
      }
    } catch (err) {
      pool.dispose();
      throw err;
    }
  } else yield* prepare(seed);
  state.H = H;
  // main synthesis pass (rows; yields every STEP_ROWS rows)
  const acc = { land: 0, maxH: -Infinity };
  if (pool) {
    try {
      const nb = Math.ceil(GN / BAND_ROWS);
      const part = { land: 0, maxH: -Infinity };
      // how long a whole band takes on this thread (measured on the rows it computed)
      let bandMs = 0;
      let waited = 0;
      while (pool.pending > 0) {
        const i = pool.take(bandMs, prepMs);
        if (i < 0) {
          const t = clock();
          yield WAIT;
          waited += clock() - t;
          continue;
        }
        const r = pool.band(i);
        part.land = 0;
        part.maxH = -Infinity;
        let iz = r.a;
        let spent = 0;
        for (; iz < r.b && !pool.isDone(i); iz += STEP_ROWS) {
          const t = clock();
          synthRows(H, iz * GN, iz, Math.min(r.b, iz + STEP_ROWS), part);
          spent += clock() - t;
          yield 0.1 + 0.72 * (1 - pool.pending / nb);
        }
        if (iz > r.a) bandMs = (spent * BAND_ROWS) / (iz - r.a);
        // (a worker may have delivered the band meanwhile: identical rows, counted once)
        if (iz >= r.b) pool.commit(i, part.land, part.maxH);
      }
      acc.land = pool.land;
      acc.maxH = pool.maxH;
      state.gen.workers = pool.workers;
      state.gen.ready = pool.ready;
      state.gen.bands = nb;
      state.gen.workerBands = pool.workerBands;
      // prepare() / one band: this thread vs the workers (ms), time this thread spent waiting
      state.gen.main = { prep: Math.round(prepMs), band: Math.round(bandMs), waited: Math.round(waited) };
      state.gen.worker = pool.timing();
    } finally {
      pool.dispose();
    }
  } else {
    for (let iz = 0; iz < GN; iz += STEP_ROWS) {
      synthRows(H, iz * GN, iz, Math.min(GN, iz + STEP_ROWS), acc);
      yield 0.1 + 0.72 * (iz / GN);
    }
  }
  const land = acc.land;
  const maxH = acc.maxH;
  yield 0.83;
  buildRiverProfiles();
  yield 0.84;
  yield* carveLake();
  yield* carveRivers();
  yield;
  buildPonds();
  yield;
  carvePonds();
  yield 0.92;
  // (the district grid is a function of the coast and the noise only: the world bake carries it)
  if (districtBake && districtBake.length === DN * DN && districtSeed === state.seed) state.district = districtBake;
  else yield* buildDistricts();
  districtBake = null;
  state.stats.land = land * GS * GS;
  state.stats.maxH = maxH;
  state.stats.peak = node(Math.round((I.PEAK.x + HALF) / GS), Math.round((I.PEAK.z + HALF) / GS));
  state.stats.ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  state.ready = true;
  state.version++;
  yield 1;
}

// ------------------------------------------------------------------------------------------------
// sampling
// ------------------------------------------------------------------------------------------------

/** Catmull-Rom weights */
function cr(t, w) {
  const t2 = t * t;
  const t3 = t2 * t;
  w[0] = -0.5 * t3 + t2 - 0.5 * t;
  w[1] = 1.5 * t3 - 2.5 * t2 + 1;
  w[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
  w[3] = 0.5 * t3 - 0.5 * t2;
}
const _wx = [0, 0, 0, 0];
const _wz = [0, 0, 0, 0];

/** gridHeight(x, z) → bicubic sample of the 8 m height grid (exact at grid nodes) */
export function gridHeight(x, z) {
  const H = state.H;
  let fx = (x + HALF) / GS;
  let fz = (z + HALF) / GS;
  if (fx < 0) fx = 0;
  else if (fx > GN - 1) fx = GN - 1;
  if (fz < 0) fz = 0;
  else if (fz > GN - 1) fz = GN - 1;
  let ix = Math.floor(fx);
  let iz = Math.floor(fz);
  if (ix > GN - 2) ix = GN - 2;
  if (iz > GN - 2) iz = GN - 2;
  const tx = fx - ix;
  const tz = fz - iz;
  if (tx === 0 && tz === 0) return H[iz * GN + ix];
  cr(tx, _wx);
  cr(tz, _wz);
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    let zz = iz - 1 + j;
    if (zz < 0) zz = 0;
    else if (zz >= GN) zz = GN - 1;
    const row = zz * GN;
    let rs = 0;
    for (let i = 0; i < 4; i++) {
      let xx = ix - 1 + i;
      if (xx < 0) xx = 0;
      else if (xx >= GN) xx = GN - 1;
      rs += H[row + xx] * _wx[i];
    }
    sum += rs * _wz[j];
  }
  // no overshoot: Catmull-Rom rings at sharp steps (mesa rims, cliffs) → clamp to the cell
  const o = iz * GN + ix;
  const a = H[o];
  const b = H[o + 1];
  const c = H[o + GN];
  const d = H[o + GN + 1];
  const lo = Math.min(a, b, c, d);
  const hi = Math.max(a, b, c, d);
  return sum < lo ? lo : sum > hi ? hi : sum;
}

/** detail amplitude (m) of the analytic fine detail at a point (from region channels) */
function detailAmp(x, z, h) {
  regionWeights(x, z);
  const fw = rch(CH.FLATW);
  const mtn = rch(CH.MTN);
  const beach = rch(CH.BEACH);
  let amp = 0.35 + Math.min(1.6, mtn / 260) + rch(CH.DESERT) * 0.25;
  amp *= (1 - fw * 0.95) * (1 - beach * 0.7);
  if (h < 0.5) amp *= smooth(-6, 0.5, h);
  if (h > 640) {
    const dx = x - I.PEAK.x;
    const dz = z - I.PEAK.z;
    amp *= smooth(I.CONES[0][7] - 10, I.CONES[0][7] + 80, Math.sqrt(dx * dx + dz * dz));
  }
  return amp;
}

/**
 * baseHeight(x, z) → natural ground height (metres) before road / lot flattening: bicubic grid
 * plus analytic fine detail. Deterministic and allocation-free.
 */
export function baseHeight(x, z) {
  if (!state.ready) return 0;
  const g = gridHeight(x, z);
  if (g < -40) return g;
  const amp = detailAmp(x, z, g);
  if (amp < 0.01) return g;
  const a = N.a;
  return g + amp * (0.62 * a.s(x / 23, z / 23) + 0.3 * a.s(x / 10.3 + 7.7, z / 10.3 - 3.1));
}

/** finalHeight(x, z) → baseHeight through the flattener (= heightAt at 4 m lattice points) */
export function finalHeight(x, z) {
  const h = baseHeight(x, z);
  if (!flattener) return h;
  try {
    const v = flattener(x, z, h);
    return Number.isFinite(v) ? v : h;
  } catch (err) {
    if (flattenerErrors++ < 3 && typeof console !== 'undefined') console.warn('world flattener failed', err);
    return h;
  }
}

/**
 * setFlattener(fn | null) — fn(x, z, naturalHeight) → final height. Clears the tile cache and
 * bumps state.version (terrain rebuilds its meshes on the `world:heights` event).
 */
export function setFlattener(fn) {
  flattener = typeof fn === 'function' ? fn : null;
  flattenerErrors = 0;
  clearTiles();
  state.version++;
}
export function getFlattener() {
  return flattener;
}

// ---- 4 m lattice tiles --------------------------------------------------------------------------

/** @type {Map<number, Float32Array>} */
const tiles = new Map();
let lastKey = -1;
let lastTile = null;

// Sparse tiles: scattered heightAt queries (lane / sidewalk snapping over the whole island, POI
// placement, far gameplay look-ups) evaluate only the three lattice vertices of their triangle
// instead of filling the 65² tile of every chunk they touch. A sparse tile is a NaN-filled
// Float32Array(65²) + the number of vertices evaluated so far; a chunk that keeps being queried
// (SPOT_PROMOTE distinct vertices) is completed into a normal tile. Values are identical to the
// full tile (same world coordinates through finalHeight, same Float32 rounding).
/** @type {Map<number, Float32Array>} */
const spots = new Map();
/** @type {Map<number, number>} */
const spotCount = new Map();
let spotKey = -1;
let spotTile = null;
let spotN = 0;
const MAX_SPOTS = 256;
const SPOT_PROMOTE = 900;

function clearTiles() {
  tiles.clear();
  lastKey = -1;
  lastTile = null;
  spots.clear();
  spotCount.clear();
  spotKey = -1;
  spotTile = null;
  spotN = 0;
}

function dropSpot(key) {
  spots.delete(key);
  spotCount.delete(key);
  if (spotKey === key) {
    spotKey = -1;
    spotTile = null;
    spotN = 0;
  }
}

/** selects (creating if needed) the sparse tile of a chunk as the current one */
function useSpot(key) {
  if (spotKey >= 0) spotCount.set(spotKey, spotN);
  let t = spots.get(key);
  if (!t) {
    if (spots.size >= MAX_SPOTS) {
      let n = MAX_SPOTS >> 2;
      for (const k of spots.keys()) {
        spots.delete(k);
        spotCount.delete(k);
        if (--n <= 0) break;
      }
    }
    t = new Float32Array(TILE_VERTS * TILE_VERTS).fill(NaN);
    spots.set(key, t);
    spotCount.set(key, 0);
  }
  spotKey = key;
  spotTile = t;
  spotN = spotCount.get(key) || 0;
  return t;
}

/** final height of the lattice triangle around (ix + fx, iz + fz) from the sparse tile `key` */
function spotHeight(key, ix, iz, fx, fz) {
  const t = key === spotKey ? spotTile : useSpot(key);
  const lx = ix & 63;
  const lz = iz & 63;
  const o = lz * TILE_VERTS + lx;
  const x0 = (ix - lx) * STEP - HALF;
  const z0 = (iz - lz) * STEP - HALF;
  let hx1 = t[o + 1];
  if (hx1 !== hx1) {
    t[o + 1] = finalHeight(x0 + (lx + 1) * STEP, z0 + lz * STEP);
    hx1 = t[o + 1];
    spotN++;
  }
  let hz1 = t[o + TILE_VERTS];
  if (hz1 !== hz1) {
    t[o + TILE_VERTS] = finalHeight(x0 + lx * STEP, z0 + (lz + 1) * STEP);
    hz1 = t[o + TILE_VERTS];
    spotN++;
  }
  let r;
  if (fx + fz <= 1) {
    let h00 = t[o];
    if (h00 !== h00) {
      t[o] = finalHeight(x0 + lx * STEP, z0 + lz * STEP);
      h00 = t[o];
      spotN++;
    }
    r = h00 + (hx1 - h00) * fx + (hz1 - h00) * fz;
  } else {
    let h11 = t[o + TILE_VERTS + 1];
    if (h11 !== h11) {
      t[o + TILE_VERTS + 1] = finalHeight(x0 + (lx + 1) * STEP, z0 + (lz + 1) * STEP);
      h11 = t[o + TILE_VERTS + 1];
      spotN++;
    }
    r = h11 + (hz1 - h11) * (1 - fx) + (hx1 - h11) * (1 - fz);
  }
  // a chunk that keeps being queried gets its full tile (the sparse work is kept)
  if (spotN >= SPOT_PROMOTE) getTile(ix >> 6, iz >> 6);
  return r;
}

function fillTileRows(tile, cx, cz, row0, row1) {
  const x0 = cx * CHUNK - HALF;
  const z0 = cz * CHUNK - HALF;
  for (let iz = row0; iz < row1; iz++) {
    const z = z0 + iz * STEP;
    const o = iz * TILE_VERTS;
    for (let ix = 0; ix < TILE_VERTS; ix++) tile[o + ix] = finalHeight(x0 + ix * STEP, z);
  }
}

// ---- whole-tile evaluation ------------------------------------------------------------------
//
// fillTileRows asks finalHeight 4225 times; each call runs the 16-tap bicubic, the detail noise
// and the flattener's spatial searches from scratch. A tile is a regular lattice, so:
//   * the bicubic is separable and the 4 m lattice only ever hits the 8 m grid at t = 0 or 0.5
//     (Catmull-Rom weights 0,1,0,0 / -1/16, 9/16, 9/16, -1/16 — exact in binary): one horizontal
//     pass over 36 grid rows, one vertical pass. Terms with weight 0 add ±0 and are dropped, the
//     remaining products are summed in the original order → the same doubles as gridHeight;
//   * a flattener with a `.tile(cx, cz, base, out)` method (worldmap.js finalFlatten) flattens
//     the lattice in one sweep over the roads / lots of the chunk.
// Every vertex gets exactly the value finalHeight returns (tools/worldhash.mjs proves it).

const TV = TILE_VERTS * TILE_VERTS;
const GPC = CHUNK / GS; // grid cells per chunk side (32)
const NCH_SIDE = SIZE / CHUNK; // 64
const W0 = -0.0625;
const W1 = 0.5625;
const _rs = new Float64Array((GPC + 4) * TILE_VERTS);
/** scratch pool of Float64Array(TV) base-height buffers */
const basePool = [];

/** true when the tile's bicubic footprint stays inside the grid (no index clamping) */
function interiorChunk(cx, cz) {
  return cx > 0 && cz > 0 && cx < NCH_SIDE - 1 && cz < NCH_SIDE - 1 && CHUNK === 256 && STEP === 4 && GS === 8;
}

/** base[v] = baseHeight at every lattice vertex of an interior chunk */
function fillBase(base, cx, cz) {
  const H = state.H;
  const gx0 = cx * GPC;
  const gz0 = cz * GPC;
  const x0 = cx * CHUNK - HALF;
  const z0 = cz * CHUNK - HALF;
  const a = N.a;
  // horizontal pass: the row sums of gridHeight for grid rows gz0 - 1 … gz0 + 34
  for (let r = 0; r < GPC + 4; r++) {
    const row = (gz0 - 1 + r) * GN + gx0;
    const o = r * TILE_VERTS;
    for (let ix = 0; ix < TILE_VERTS; ix += 2) _rs[o + ix] = 0 + H[row + (ix >> 1)];
    for (let ix = 1; ix < TILE_VERTS; ix += 2) {
      const g = row + (ix >> 1);
      let rs = 0;
      rs += H[g - 1] * W0;
      rs += H[g] * W1;
      rs += H[g + 1] * W1;
      rs += H[g + 2] * W0;
      _rs[o + ix] = rs;
    }
  }
  for (let iz = 0; iz < TILE_VERTS; iz++) {
    const z = z0 + iz * STEP;
    const r1 = ((iz >> 1) + 1) * TILE_VERTS;
    const cell = (gz0 + (iz >> 1)) * GN + gx0;
    const odd = (iz & 1) === 1;
    const out = iz * TILE_VERTS;
    for (let ix = 0; ix < TILE_VERTS; ix++) {
      let g;
      const o = cell + (ix >> 1);
      if (!odd && (ix & 1) === 0) g = H[o];
      else {
        let sum = 0;
        if (odd) {
          sum += _rs[r1 - TILE_VERTS + ix] * W0;
          sum += _rs[r1 + ix] * W1;
          sum += _rs[r1 + TILE_VERTS + ix] * W1;
          sum += _rs[r1 + 2 * TILE_VERTS + ix] * W0;
        } else sum += _rs[r1 + ix];
        const p = H[o];
        const q = H[o + 1];
        const c = H[o + GN];
        const d = H[o + GN + 1];
        const lo = Math.min(p, q, c, d);
        const hi = Math.max(p, q, c, d);
        g = sum < lo ? lo : sum > hi ? hi : sum;
      }
      if (g >= -40) {
        const x = x0 + ix * STEP;
        const amp = detailAmp(x, z, g);
        if (amp >= 0.01) g = g + amp * (0.62 * a.s(x / 23, z / 23) + 0.3 * a.s(x / 10.3 + 7.7, z / 10.3 - 3.1));
      }
      base[out + ix] = g;
    }
  }
}

/** tile[v] = flattener(x, z, base[v]) (per vertex, or in one sweep when the flattener can) */
function flattenBase(tile, cx, cz, base) {
  if (!flattener) {
    tile.set(base);
    return;
  }
  if (typeof flattener.tile === 'function') {
    try {
      flattener.tile(cx, cz, base, tile);
      return;
    } catch (err) {
      if (flattenerErrors++ < 3 && typeof console !== 'undefined') console.warn('world tile flattener failed', err);
    }
  }
  const x0 = cx * CHUNK - HALF;
  const z0 = cz * CHUNK - HALF;
  for (let iz = 0; iz < TILE_VERTS; iz++) {
    const z = z0 + iz * STEP;
    const o = iz * TILE_VERTS;
    for (let ix = 0; ix < TILE_VERTS; ix++) {
      const h = base[o + ix];
      let v = h;
      try {
        v = flattener(x0 + ix * STEP, z, h);
      } catch (err) {
        if (flattenerErrors++ < 3 && typeof console !== 'undefined') console.warn('world flattener failed', err);
      }
      tile[o + ix] = Number.isFinite(v) ? v : h;
    }
  }
}

/** fills a whole tile (fast path for interior chunks) */
function fillTile(tile, cx, cz) {
  if (!interiorChunk(cx, cz)) {
    fillTileRows(tile, cx, cz, 0, TILE_VERTS);
    return;
  }
  const base = basePool.pop() || new Float64Array(TV);
  fillBase(base, cx, cz);
  flattenBase(tile, cx, cz, base);
  basePool.push(base);
}

function deepTile(cx, cz) {
  // all of the chunk is far offshore: the grid alone (no detail / flattening) is exact enough
  const x0 = cx * CHUNK - HALF;
  const z0 = cz * CHUNK - HALF;
  const c = Math.max(
    bilin(state.coast, MN, MS, x0, z0), bilin(state.coast, MN, MS, x0 + CHUNK, z0),
    bilin(state.coast, MN, MS, x0, z0 + CHUNK), bilin(state.coast, MN, MS, x0 + CHUNK, z0 + CHUNK),
    bilin(state.coast, MN, MS, x0 + CHUNK / 2, z0 + CHUNK / 2),
  );
  return c < -1900;
}

function storeTile(key, tile) {
  if (tiles.size >= MAX_TILES) {
    let n = MAX_TILES >> 2;
    for (const k of tiles.keys()) {
      tiles.delete(k);
      if (--n <= 0) break;
    }
    lastKey = -1;
    lastTile = null;
  }
  tiles.set(key, tile);
}

/** getTile(cx, cz) → Float32Array 65² final lattice heights (cached; do not modify) */
export function getTile(cx, cz) {
  const key = cx * 64 + cz;
  if (key === lastKey) return lastTile;
  let tile = tiles.get(key);
  if (!tile) {
    tile = new Float32Array(TILE_VERTS * TILE_VERTS);
    if (state.ready) fillTile(tile, cx, cz);
    if (spots.size) dropSpot(key);
    storeTile(key, tile);
  }
  lastKey = key;
  lastTile = tile;
  return tile;
}

/** generator variant of getTile for jobs (fills 9 rows per slice) */
export function* tileJob(cx, cz) {
  const key = cx * 64 + cz;
  let tile = tiles.get(key);
  if (tile) return tile;
  tile = new Float32Array(TILE_VERTS * TILE_VERTS);
  if (state.ready) {
    if (interiorChunk(cx, cz)) {
      // two slices: natural heights, then the road / lot flattening
      const base = basePool.pop() || new Float64Array(TV);
      try {
        fillBase(base, cx, cz);
        yield;
        flattenBase(tile, cx, cz, base);
      } finally {
        basePool.push(base);
      }
      yield;
    } else {
      for (let row = 0; row < TILE_VERTS; row += 9) {
        fillTileRows(tile, cx, cz, row, Math.min(TILE_VERTS, row + 9));
        yield;
      }
    }
  }
  const again = tiles.get(key);
  if (again) return again;
  if (spots.size) dropSpot(key);
  storeTile(key, tile);
  return tile;
}

export function isDeepChunk(cx, cz) {
  return state.ready && deepTile(cx, cz);
}

/** heightAt(x, z) → final height, exactly the LOD 0 mesh / heightfield surface */
export function heightAt(x, z) {
  let gx = (x + HALF) / STEP;
  let gz = (z + HALF) / STEP;
  if (!(gx === gx)) gx = 0;
  if (!(gz === gz)) gz = 0;
  let ix = Math.floor(gx);
  let iz = Math.floor(gz);
  if (ix < 0) {
    ix = 0;
    gx = 0;
  } else if (ix > LATTICE_MAX) {
    ix = LATTICE_MAX;
    gx = LATTICE_MAX + 1;
  }
  if (iz < 0) {
    iz = 0;
    gz = 0;
  } else if (iz > LATTICE_MAX) {
    iz = LATTICE_MAX;
    gz = LATTICE_MAX + 1;
  }
  const fx = gx - ix;
  const fz = gz - iz;
  const key = (ix >> 6) * 64 + (iz >> 6);
  let tile;
  if (key === lastKey) tile = lastTile;
  else {
    tile = tiles.get(key);
    if (!tile) {
      if (state.ready) return spotHeight(key, ix, iz, fx, fz);
      tile = getTile(ix >> 6, iz >> 6);
    }
    lastKey = key;
    lastTile = tile;
  }
  const o = (iz & 63) * TILE_VERTS + (ix & 63);
  const h00 = tile[o];
  const hx1 = tile[o + 1];
  const hz1 = tile[o + TILE_VERTS];
  const h11 = tile[o + TILE_VERTS + 1];
  if (fx + fz <= 1) return h00 + (hx1 - h00) * fx + (hz1 - h00) * fz;
  return h11 + (hz1 - h11) * (1 - fx) + (hx1 - h11) * (1 - fz);
}

/**
 * approxHeight(x, z) → final height for bulk sampling: exactly heightAt where the 4 m tile of the
 * chunk is cached, else the 8 m grid (no fine detail, |error| ≲ 1–2 m) through the flattener.
 * Never fills or evicts tiles (no cache thrash); ≈ 1–3 µs.
 */
export function approxHeight(x, z) {
  if (!state.ready) return 0;
  let gx = (x + HALF) / STEP;
  let gz = (z + HALF) / STEP;
  if (!(gx === gx)) gx = 0;
  if (!(gz === gz)) gz = 0;
  if (gx < 0) gx = 0;
  else if (gx > LATTICE_MAX + 1) gx = LATTICE_MAX + 1;
  if (gz < 0) gz = 0;
  else if (gz > LATTICE_MAX + 1) gz = LATTICE_MAX + 1;
  let ix = Math.floor(gx);
  let iz = Math.floor(gz);
  if (ix > LATTICE_MAX) ix = LATTICE_MAX;
  if (iz > LATTICE_MAX) iz = LATTICE_MAX;
  const key = (ix >> 6) * 64 + (iz >> 6);
  const tile = key === lastKey ? lastTile : tiles.get(key);
  if (tile) {
    const fx = gx - ix;
    const fz = gz - iz;
    const o = (iz & 63) * TILE_VERTS + (ix & 63);
    const h00 = tile[o];
    const hx1 = tile[o + 1];
    const hz1 = tile[o + TILE_VERTS];
    const h11 = tile[o + TILE_VERTS + 1];
    if (fx + fz <= 1) return h00 + (hx1 - h00) * fx + (hz1 - h00) * fz;
    return h11 + (hz1 - h11) * (1 - fx) + (hx1 - h11) * (1 - fz);
  }
  const wx = gx * STEP - HALF;
  const wz = gz * STEP - HALF;
  const g = gridHeight(wx, wz);
  if (!flattener || g < -40) return g;
  try {
    const v = flattener(wx, wz, g);
    return Number.isFinite(v) ? v : g;
  } catch (err) {
    return g;
  }
}

/** coastRaw(x, z) → macro coast distance without noise (cheap) */
export function coastRaw(x, z) {
  return state.coast ? bilin(state.coast, MN, MS, x, z) : -1e4;
}

/** lakeDistance(x, z) → signed distance to the lake shore (+ inside), macro resolution */
export function lakeDistance(x, z) {
  return state.lake ? bilin(state.lake, MN, MS, x, z) : -1e4;
}

/** districtIndex(x, z) → index into DISTRICT_DEFS or 255 */
export function districtIndex(x, z) {
  const g = state.district;
  if (!g) return 255;
  let ix = Math.round((x + HALF) / DS);
  let iz = Math.round((z + HALF) / DS);
  if (ix < 0 || iz < 0 || ix >= DN || iz >= DN) return 255;
  return g[iz * DN + ix];
}

/** noise set used by the synthesis (shared with surface / map shading) */
export function noise() {
  return N;
}

export function tileCount() {
  return tiles.size;
}
