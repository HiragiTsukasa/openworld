// MUGEN CITY — roadside furniture along ground strips: raised kerbed medians (arterials),
// concrete median barriers and guard rails / noise walls (expressways), guard rails where
// rural / mountain roads run on embankments or above drops, gravel verges. All follow the
// terrain lattice of the chunk's LOD and get colliders.

import { G } from '../core/game.js';
import { PART, TILE } from './rm_build.js';
import { KERB_RAMP } from './roadnet.js';

const RAIL_COL = [0.93, 0.93, 0.9];
const RAIL_EXP = [0.74, 0.76, 0.78];
const POST_COL = [0.86, 0.86, 0.84];
const BARRIER_COL = [0.9, 0.9, 0.87];
const WALL_PANEL = [0.62, 0.7, 0.74];
const WALL_POST = [0.38, 0.4, 0.42];

/** expressway section inside a city district (noise walls instead of guard rails) */
function urbanAt(x, z) {
  const d = G.world.districtAt(x, z);
  return !!(d && d.kind === 'city' && d.type !== 'port' && d.type !== 'industrial');
}

/** drop below the road beyond an edge (positive = terrain lower than the road) */
function dropAt(p0, p1, half, side) {
  let worst = 0;
  for (let q = 0; q < 3; q++) {
    const t = q * 0.5;
    const x = p0.x + (p1.x - p0.x) * t;
    const z = p0.z + (p1.z - p0.z) * t;
    const nx = p0.nx + (p1.nx - p0.nx) * t;
    const nz = p0.nz + (p1.nz - p0.nz) * t;
    const y = p0.y + (p1.y - p0.y) * t;
    const g = G.world.heightAt(x + nx * (half + 3.5) * side, z + nz * (half + 3.5) * side);
    const d = y - g;
    if (d > worst) worst = d;
  }
  return worst;
}

/** a lot right behind the road edge (driveways stay open) */
function lotBeside(p0, p1, half, side) {
  const x = (p0.x + p1.x) * 0.5 + ((p0.nx + p1.nx) * 0.5) * (half + 5) * side;
  const z = (p0.z + p1.z) * 0.5 + ((p0.nz + p1.nz) * 0.5) * (half + 5) * side;
  return !!(G.world.lotAt && G.world.lotAt(x, z));
}

export function edgeFurniture(B, seg, k) {
  const strip = seg.strip;
  const p0 = strip[k];
  const p1 = strip[k + 1];
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  if (len < 0.2) return;
  const ex = (p1.x - p0.x) / len;
  const ez = (p1.z - p0.z) / len;
  const half = seg.half;
  const lod = B.lod;
  const last = k === strip.length - 2;
  if (seg.type === 'arterial' && seg.median > 0.8 && lod === 0) raisedMedian(B, seg, p0, p1, ex, ez, k === 0, last);
  if (seg.type === 'expressway' && seg.median > 1.5 && !seg.oneWay) medianBarrier(B, p0, p1, ex, ez);
  if (seg.type === 'expressway') {
    const urban = !seg.ramp && urbanAt((p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5);
    for (let side = -1; side <= 1; side += 2) {
      if (urban) noiseWall(B, p0, p1, ex, ez, half + 0.45, side);
      else guardRail(B, p0, p1, ex, ez, half + 0.35, side, RAIL_EXP);
    }
    if (seg.ramp) verge(B, p0, p1, half, 0.9);
    return;
  }
  if (seg.type === 'rural') {
    verge(B, p0, p1, half, 0.8);
    for (let side = -1; side <= 1; side += 2) {
      const drop = dropAt(p0, p1, half, side);
      const need = seg.cls === 'mountain' ? 0.9 : 1.6;
      if (drop > need && !lotBeside(p0, p1, half, side)) guardRail(B, p0, p1, ex, ez, half + 0.5, side, RAIL_COL);
    }
  }
}

/** gravel shoulder strip outside the asphalt */
function verge(B, p0, p1, half, w) {
  if (B.lod !== 0) return;
  B.uvWorld(TILE[PART.GRAVEL]);
  B.part(PART.GRAVEL).color(0.92, 0.9, 0.86);
  B.cn = 0.15;
  for (let side = -1; side <= 1; side += 2) {
    const a = half * side;
    const b = (half + w) * side;
    B.drapeQuad(PART.GRAVEL, p0.x + p0.nx * a, p0.z + p0.nz * a, p0.x + p0.nx * b, p0.z + p0.nz * b, p1.x + p1.nx * b, p1.z + p1.nz * b, p1.x + p1.nx * a, p1.z + p1.nz * a, 0, false);
  }
  B.cn = 0;
}

/** kerbed median island between the carriageways (curb stone top + faces), end noses */
function raisedMedian(B, seg, p0, p1, ex, ez, first, last) {
  const curb = G.roads.curbHeight;
  const hm = seg.median * 0.5;
  B.uvWorld(TILE[PART.CURB]);
  B.part(PART.CURB).color(0.95, 0.95, 0.93);
  B.drapeQuad(PART.CURB, p0.x - p0.nx * hm, p0.z - p0.nz * hm, p0.x + p0.nx * hm, p0.z + p0.nz * hm, p1.x + p1.nx * hm, p1.z + p1.nz * hm, p1.x - p1.nx * hm, p1.z - p1.nz * hm, curb, true);
  const rx = -ez;
  const rz = ex;
  for (let side = -1; side <= 1; side += 2) {
    B.wall(PART.CURB, p0.x + p0.nx * hm * side, p0.z + p0.nz * hm * side, p1.x + p1.nx * hm * side, p1.z + p1.nz * hm * side, curb, -0.03, rx * side, rz * side, p0.s, TILE[PART.CURB], true, 0, KERB_RAMP);
  }
  if (first) B.wall(PART.CURB, p0.x - p0.nx * hm, p0.z - p0.nz * hm, p0.x + p0.nx * hm, p0.z + p0.nz * hm, curb, -0.03, -ex, -ez, 0, TILE[PART.CURB], true, 0, KERB_RAMP);
  if (last) B.wall(PART.CURB, p1.x - p1.nx * hm, p1.z - p1.nz * hm, p1.x + p1.nx * hm, p1.z + p1.nz * hm, curb, -0.03, ex, ez, 0, TILE[PART.CURB], true, 0, KERB_RAMP);
}

/** concrete safety barrier on the median (≈ 0.85 m) */
function medianBarrier(B, p0, p1, ex, ez) {
  const part = PART.STRUCT;
  const P = B.part(part);
  P.color(BARRIER_COL[0], BARRIER_COL[1], BARRIER_COL[2]);
  const prof = B.lod === 0 ? [[-0.32, 0], [-0.24, 0.1], [-0.1, 0.85], [0.1, 0.85], [0.24, 0.1], [0.32, 0]] : [[-0.3, 0], [-0.1, 0.85], [0.1, 0.85], [0.3, 0]];
  extrude(B, part, p0, p1, ex, ez, 0, prof, 4, true);
}

/**
 * extrude(B, part, p0, p1, ex, ez, lat, profile [[across, up]…], maxStep, collide) — a profile
 * (listed left → right over the top, `across` along the right normal) swept along the strip
 * edge at lateral offset `lat` (mitred), sampling the surface every ≤ maxStep metres. part < 0:
 * collision only.
 */
function extrude(B, part, p0, p1, ex, ez, lat, prof, maxStep, collide, uScale = 1) {
  const P = part >= 0 ? B.part(part) : null;
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const n = Math.max(1, Math.ceil(len / maxStep));
  const np = prof.length;
  const rx = -ez;
  const rz = ex;
  const col = collide && B.col ? B.col : null;
  if (!P && !col) return;
  // outward face normals per profile segment, vertex normals = their average
  const fa = [];
  const fu = [];
  for (let q = 0; q + 1 < np; q++) {
    const da = prof[q + 1][0] - prof[q][0];
    const du = prof[q + 1][1] - prof[q][1];
    const l = Math.hypot(da, du) || 1;
    fa.push(-du / l);
    fu.push(da / l);
  }
  const va = [];
  const vu = [];
  for (let q = 0; q < np; q++) {
    let a = 0;
    let u = 0;
    if (q > 0) {
      a += fa[q - 1];
      u += fu[q - 1];
    }
    if (q < np - 1) {
      a += fa[q];
      u += fu[q];
    }
    const l = Math.hypot(a, u) || 1;
    va.push(a / l);
    vu.push(u / l);
  }
  let prev = -1;
  let cprev = -1;
  const tile = (TILE[part] || 2) * uScale;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const nx = p0.nx + (p1.nx - p0.nx) * t;
    const nz = p0.nz + (p1.nz - p0.nz) * t;
    const cx = p0.x + (p1.x - p0.x) * t + nx * lat;
    const cz = p0.z + (p1.z - p0.z) * t + nz * lat;
    const h = B.surfY(cx, cz);
    const md = B.deck ? 0 : B.morph(cx, cz, h);
    const ml = B.lod === 1 ? 1 : 0;
    const s = (p0.s + len * t) / tile;
    const base = P ? P.count : 0;
    const cbase = col ? col.count : 0;
    for (let q = 0; q < np; q++) {
      const a = prof[q][0];
      const u = prof[q][1];
      if (P) P.v(cx + nx * a, h + u, cz + nz * a, rx * va[q], vu[q], rz * va[q], s, (u + Math.abs(a)) / tile, md, ml);
      if (col) col.v(cx + nx * a, h + u, cz + nz * a);
    }
    if (prev >= 0) {
      for (let q = 0; q + 1 < np; q++) {
        if (P) P.quad(prev + q, base + q, base + q + 1, prev + q + 1, rx * fa[q], fu[q], rz * fa[q]);
        if (col) col.quad(cprev + q, cbase + q, cbase + q + 1, cprev + q + 1);
      }
    }
    prev = base;
    cprev = cbase;
  }
}

/** W-beam guard rail on posts every 4 m at lateral `lat` (side ±1) */
export function guardRail(B, p0, p1, ex, ez, lat, side, colr) {
  if (B.lod > 1) return;
  const L = lat * side;
  const P = B.part(PART.METAL);
  P.color(colr[0], colr[1], colr[2]);
  // profile across (towards the road = −side) and up; W shape facing the road
  const f = -side;
  const prof = B.lod === 0
    ? [[0.05 * side, 0.55], [0.02 * f, 0.6], [0.06 * f, 0.66], [0.02 * f, 0.72], [0.06 * f, 0.78], [0.02 * f, 0.84], [0.05 * side, 0.88]]
    : [[0.05 * side, 0.55], [0.04 * f, 0.6], [0.04 * f, 0.84], [0.05 * side, 0.88]];
  extrude(B, PART.METAL, p0, p1, ex, ez, L, prof, 4, false);
  // collision: a plain fence 0..1 m
  if (B.col) extrude(B, -1, p0, p1, ex, ez, L, [[0, 0], [0, 1.0]], 4, true);
  if (B.lod !== 0) return;
  // posts at stations multiple of 4 m
  P.color(POST_COL[0], POST_COL[1], POST_COL[2]);
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const sA = p0.s;
  const sB = p1.s;
  for (let s = Math.ceil(sA / 4) * 4; s < sB; s += 4) {
    const t = (s - sA) / (sB - sA || 1);
    const nx = p0.nx + (p1.nx - p0.nx) * t;
    const nz = p0.nz + (p1.nz - p0.nz) * t;
    const x = p0.x + (p1.x - p0.x) * t + nx * (L + 0.1 * side);
    const z = p0.z + (p1.z - p0.z) * t + nz * (L + 0.1 * side);
    post(B, PART.METAL, x, z, ex, ez, 0.06, -0.2, 0.92);
  }
  void len;
}

/** small square post on the ground (half size r) */
function post(B, part, x, z, ex, ez, r, y0, y1) {
  const P = B.part(part);
  const h = B.surfY(x, z);
  const md = B.deck ? 0 : B.morph(x, z, h);
  const ml = B.lod === 1 ? 1 : 0;
  const rx = -ez;
  const rz = ex;
  const cs = [
    [-ex * r - rx * r, -ez * r - rz * r],
    [ex * r - rx * r, ez * r - rz * r],
    [ex * r + rx * r, ez * r + rz * r],
    [-ex * r + rx * r, -ez * r + rz * r],
  ];
  for (let q = 0; q < 4; q++) {
    const a = cs[q];
    const b = cs[(q + 1) & 3];
    let nx = a[0] + b[0];
    let nz = a[1] + b[1];
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const i0 = P.v(x + a[0], h + y0, z + a[1], nx, 0, nz, q * 0.25, 0, md, ml);
    const i1 = P.v(x + b[0], h + y0, z + b[1], nx, 0, nz, q * 0.25 + 0.25, 0, md, ml);
    const i2 = P.v(x + b[0], h + y1, z + b[1], nx, 0, nz, q * 0.25 + 0.25, 1, md, ml);
    const i3 = P.v(x + a[0], h + y1, z + a[1], nx, 0, nz, q * 0.25, 1, md, ml);
    P.quad(i0, i1, i2, i3, nx, 0, nz);
  }
  const t0 = P.v(x + cs[0][0], h + y1, z + cs[0][1], 0, 1, 0, 0, 0, md, ml);
  const t1 = P.v(x + cs[1][0], h + y1, z + cs[1][1], 0, 1, 0, 1, 0, md, ml);
  const t2 = P.v(x + cs[2][0], h + y1, z + cs[2][1], 0, 1, 0, 1, 1, md, ml);
  const t3 = P.v(x + cs[3][0], h + y1, z + cs[3][1], 0, 1, 0, 0, 1, md, ml);
  P.quad(t0, t1, t2, t3, 0, 1, 0);
}

/** expressway noise wall: concrete footing, tinted panels, H posts every 4 m */
export function noiseWall(B, p0, p1, ex, ez, lat, side, opts) {
  const L = lat * side;
  const H = (opts && opts.height) || 3.2;
  const base = (opts && opts.base) || 0.9;
  const s = side;
  // footing (struct) — both faces + top
  B.part(PART.STRUCT).color(0.86, 0.86, 0.83);
  extrude(B, PART.STRUCT, p0, p1, ex, ez, L, [[-0.2, 0], [-0.2, base], [0.2, base], [0.2, 0]], 4, true);
  // panels
  B.part(PART.METAL).color(WALL_PANEL[0], WALL_PANEL[1], WALL_PANEL[2]);
  extrude(B, PART.METAL, p0, p1, ex, ez, L, [[-0.06, base], [-0.06, H], [0.06, H], [0.06, base]], 4, true, 2);
  if (B.lod !== 0) return;
  B.part(PART.METAL).color(WALL_POST[0], WALL_POST[1], WALL_POST[2]);
  const sA = p0.s;
  const sB = p1.s;
  for (let st = Math.ceil(sA / 4) * 4; st < sB; st += 4) {
    const t = (st - sA) / (sB - sA || 1);
    const nx = p0.nx + (p1.nx - p0.nx) * t;
    const nz = p0.nz + (p1.nz - p0.nz) * t;
    const x = p0.x + (p1.x - p0.x) * t + nx * (L - 0.1 * s);
    const z = p0.z + (p1.z - p0.z) * t + nz * (L - 0.1 * s);
    post(B, PART.METAL, x, z, ex, ez, 0.09, base - 0.05, H + 0.12);
  }
}

export { extrude, post };
