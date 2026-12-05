// MUGEN CITY — bridges: deck bodies (box girders with fascia and soffit), parapets (concrete
// walls, steel railings, noise panels on urban expressways), piers (T-piers, portal bents,
// tapered valley columns) down to the ground / sea bed, abutments, and the two great bridges:
// 焔島大橋 (suspension: vermilion towers, main cables, hangers, anchorages) and ムゲンベイブリッジ
// (cable-stayed: white H-pylons with stay fans). The roadway surface itself is drawn by
// roadmesh.stripEdge0 (deck mode) together with its collider.

import { G } from '../core/game.js';
import { PART, TILE } from './rm_build.js';
import { extrude, noiseWall } from './rm_edge.js';
import { pointAtStation } from './roadnet.js';

const DEPTH = { beam: 1.5, viaduct: 2.1, cable: 3.0, suspension: 3.2 };
const SPACING = { beam: 32, viaduct: 38, cable: 110, suspension: 140 };
const CONC = [0.92, 0.91, 0.88];
const CONC_DARK = [0.74, 0.73, 0.71];
const STEEL = [0.36, 0.38, 0.4];
const RAILING = [0.8, 0.82, 0.84];
const VERMILION = [0.78, 0.2, 0.1];
const PYLON_WHITE = [0.95, 0.95, 0.93];
const CABLE_COL = [0.86, 0.86, 0.84];
const _p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };

export function bridgeInit() {}

function isUrbanExpressway(seg, x, z) {
  if (seg.type !== 'expressway' || seg.ramp) return false;
  const d = G.world.districtAt(x, z);
  return !!(d && d.kind === 'city' && d.type !== 'port' && d.type !== 'industrial');
}

/** deck geometry parameters of a bridge segment */
function deckParams(seg) {
  if (seg._deck) return seg._deck;
  const kind = seg.bridgeKind || 'beam';
  const W0 = seg.half + (seg.sidewalk ? seg.sidewalkWidth : 0);
  const pt = 0.3;
  const great = kind === 'suspension' || kind === 'cable';
  // railing: town / beam bridges with sidewalks get steel railings, the rest concrete walls
  const railing = great || (kind === 'beam' && (seg.sidewalk || seg.type === 'rural' || seg.type === 'dirt'));
  const ph = railing ? 0.32 : 0.95;
  const W1 = W0 + pt + (great ? 2.2 : 0);
  const d = { kind, W0, pt, W1, ph, railing, great, depth: DEPTH[kind] || 1.6, spacing: SPACING[kind] || 36 };
  seg._deck = d;
  return d;
}

/** deck body, parapets, railings, piers, towers, cables of strip edge k */
export function bridgeEdge(B, seg, k) {
  const strip = seg.strip;
  const p0 = strip[k];
  const p1 = strip[k + 1];
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  if (len < 0.05) return;
  const ex = (p1.x - p0.x) / len;
  const ez = (p1.z - p0.z) / len;
  const D = deckParams(seg);
  const lod = B.lod;
  B.deck = { ax: p0.x, az: p0.z, ex, ez, len, y0: p0.y, y1: p1.y };
  const W0 = D.W0;
  const W1 = D.W1;
  const fe = D.great ? 1.0 : 0.7;
  const inset = Math.min(2.2, W1 * 0.28);
  const ph = D.ph;
  // deck body + parapets, clockwise: right parapet inner face … left parapet inner face
  const prof = [];
  prof.push([W0, 0], [W0, ph], [W0 + D.pt, ph]);
  if (D.great) prof.push([W0 + D.pt, -0.25], [W1, -0.25]);
  prof.push([W1, -fe], [W1 - inset, -D.depth], [-(W1 - inset), -D.depth], [-W1, -fe]);
  if (D.great) prof.push([-W1, -0.25], [-(W0 + D.pt), -0.25]);
  prof.push([-(W0 + D.pt), ph], [-W0, ph], [-W0, 0]);
  if (D.great) B.part(PART.STRUCT).color(STEEL[0] * 2, STEEL[1] * 2, STEEL[2] * 2);
  else B.part(PART.STRUCT).color(CONC[0], CONC[1], CONC[2]);
  extrude(B, PART.STRUCT, p0, p1, ex, ez, 0, prof, 24, false);
  if (lod === 0) {
    // parapet collision: inner faces + tops
    for (let side = -1; side <= 1; side += 2) extrude(B, -1, p0, p1, ex, ez, 0, side > 0 ? [[W0, -0.2], [W0, Math.max(1.05, ph)]] : [[-W0, Math.max(1.05, ph)], [-W0, -0.2]], 24, true);
    // railings on low parapets, a top rail on walls
    B.part(PART.METAL).color(RAILING[0], RAILING[1], RAILING[2]);
    for (let side = -1; side <= 1; side += 2) {
      const lat = (W0 + D.pt * 0.5) * side;
      if (D.railing) {
        for (const y of [0.62, 0.9, 1.12]) extrude(B, PART.METAL, p0, p1, ex, ez, lat, [[-0.03, y - 0.03], [-0.03, y + 0.03], [0.03, y + 0.03], [0.03, y - 0.03]], 24, false);
        balusters(B, p0, p1, ex, ez, lat, ph, 1.15, 2);
      } else {
        extrude(B, PART.METAL, p0, p1, ex, ez, lat, [[-0.05, ph + 0.18], [-0.05, ph + 0.26], [0.05, ph + 0.26], [0.05, ph + 0.18]], 24, false);
        balusters(B, p0, p1, ex, ez, lat, ph, ph + 0.2, 2.5);
      }
    }
  }
  // noise panels on urban expressway viaducts
  if (lod <= 1 && isUrbanExpressway(seg, (p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5)) {
    for (let side = -1; side <= 1; side += 2) noiseWall(B, p0, p1, ex, ez, W0 + D.pt * 0.5, side, { base: ph, height: 3.2 });
  }
  // piers
  const spacing = D.spacing;
  const sA = p0.s;
  const sB = p1.s;
  const L = seg.length;
  const s0 = seg.strip[0].s;
  const s1 = seg.strip[seg.strip.length - 1].s;
  for (let j = Math.ceil((sA - spacing * 0.5) / spacing); j * spacing + spacing * 0.5 < sB; j++) {
    const s = j * spacing + spacing * 0.5;
    if (s < sA || s < s0 + 10 || s > s1 - 10) continue;
    if (D.great && suspendedAt(seg, s)) continue;
    const t = (s - sA) / (sB - sA || 1);
    const x = p0.x + (p1.x - p0.x) * t;
    const z = p0.z + (p1.z - p0.z) * t;
    const y = p0.y + (p1.y - p0.y) * t - D.depth;
    pier(B, seg, D, x, z, ex, ez, y);
  }
  // abutments where the bridge meets the ground
  if (k === 0 && hasGround(seg.a)) abutment(B, D, p0.x, p0.z, ex, ez, p0.y, -1);
  if (k === strip.length - 2 && hasGround(seg.b)) abutment(B, D, p1.x, p1.z, ex, ez, p1.y, 1);
  if (D.kind === 'suspension') suspension(B, seg, D, p0, p1, ex, ez, sA, sB, L);
  else if (D.kind === 'cable') cableStayed(B, seg, D, p0, p1, ex, ez, sA, sB, L);
  B.deck = null;
}

function hasGround(n) {
  for (let i = 0; i < n.segments.length; i++) if (!n.segments[i].bridge) return true;
  return n.segments.length <= 1;
}

/** vertical posts every `step` m along a railing line */
function balusters(B, p0, p1, ex, ez, lat, y0, y1, step) {
  if (B.lod !== 0) return;
  const P = B.part(PART.METAL);
  const sA = p0.s;
  const sB = p1.s;
  for (let s = Math.ceil(sA / step) * step; s < sB; s += step) {
    const t = (s - sA) / (sB - sA || 1);
    const nx = p0.nx + (p1.nx - p0.nx) * t;
    const nz = p0.nz + (p1.nz - p0.nz) * t;
    const x = p0.x + (p1.x - p0.x) * t + nx * lat;
    const z = p0.z + (p1.z - p0.z) * t + nz * lat;
    const y = p0.y + (p1.y - p0.y) * t;
    box(P, x, y + y0, z, ex, ez, 0.04, 0.04, y1 - y0);
  }
}

/**
 * box(P, x, yBottom, z, ex, ez, hx, hz, height, topScale?) — prism around a vertical axis:
 * half sizes hx along (ex, ez), hz across; optional linear taper of the top (topScale).
 */
function box(P, x, y0, z, ex, ez, hx, hz, h, top = 1) {
  const rx = -ez;
  const rz = ex;
  const cs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const y1 = y0 + h;
  for (let q = 0; q < 4; q++) {
    const a = cs[q];
    const b = cs[(q + 1) & 3];
    const ax0 = x + ex * hx * a[0] + rx * hz * a[1];
    const az0 = z + ez * hx * a[0] + rz * hz * a[1];
    const bx0 = x + ex * hx * b[0] + rx * hz * b[1];
    const bz0 = z + ez * hx * b[0] + rz * hz * b[1];
    const ax1 = x + (ex * hx * a[0] + rx * hz * a[1]) * top;
    const az1 = z + (ez * hx * a[0] + rz * hz * a[1]) * top;
    const bx1 = x + (ex * hx * b[0] + rx * hz * b[1]) * top;
    const bz1 = z + (ez * hx * b[0] + rz * hz * b[1]) * top;
    let nx = (a[0] + b[0]) * ex + (a[1] + b[1]) * rx;
    let nz = (a[0] + b[0]) * ez + (a[1] + b[1]) * rz;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const w = (q & 1 ? hz : hx) * 2;
    const i0 = P.v(ax0, y0, az0, nx, 0, nz, 0, y0 * 0.25);
    const i1 = P.v(bx0, y0, bz0, nx, 0, nz, w * 0.25, y0 * 0.25);
    const i2 = P.v(bx1, y1, bz1, nx, 0, nz, w * 0.25, y1 * 0.25);
    const i3 = P.v(ax1, y1, az1, nx, 0, nz, 0, y1 * 0.25);
    P.quad(i0, i1, i2, i3, nx, 0, nz);
  }
  const t = [];
  for (let q = 0; q < 4; q++) {
    const a = cs[q];
    t.push(P.v(x + (ex * hx * a[0] + rx * hz * a[1]) * top, y1, z + (ez * hx * a[0] + rz * hz * a[1]) * top, 0, 1, 0, a[0] * 0.5, a[1] * 0.5));
  }
  P.quad(t[0], t[1], t[2], t[3], 0, 1, 0);
}

/** octagonal column with optional taper (radius r0 at the bottom, r1 at the top) */
function column(P, x, y0, z, r0, r1, y1, ex, ez) {
  const n = 8;
  const base = P.count;
  const a0 = Math.atan2(ez, ex) + Math.PI / 8;
  for (let q = 0; q <= n; q++) {
    const a = a0 + (q / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    P.v(x + c * r0, y0, z + s * r0, c, 0, s, q / n * 2, y0 * 0.25);
    P.v(x + c * r1, y1, z + s * r1, c, 0, s, q / n * 2, y1 * 0.25);
  }
  for (let q = 0; q < n; q++) {
    const i = base + q * 2;
    const c = Math.cos(a0 + ((q + 0.5) / n) * Math.PI * 2);
    const s = Math.sin(a0 + ((q + 0.5) / n) * Math.PI * 2);
    P.quad(i, i + 2, i + 3, i + 1, c, 0, s);
  }
}

/** beam with square section (half size r) between two points */
function beam(P, x0, y0, z0, x1, y1, z1, r) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const l = Math.hypot(dx, dy, dz);
  if (l < 0.01) return;
  const ax = dx / l;
  const ay = dy / l;
  const az = dz / l;
  let ux = -az;
  let uz = ax;
  let ul = Math.hypot(ux, uz);
  if (ul < 1e-3) {
    ux = 1;
    uz = 0;
    ul = 1;
  }
  ux /= ul;
  uz /= ul;
  const uy = 0;
  const vx = ay * uz - az * uy;
  const vy = az * ux - ax * uz;
  const vz = ax * uy - ay * ux;
  for (let k = 0; k < 4; k++) {
    const s0 = k === 0 || k === 3 ? -r : r;
    const t0 = k < 2 ? -r : r;
    const k1 = (k + 1) & 3;
    const s1 = k1 === 0 || k1 === 3 ? -r : r;
    const t1 = k1 < 2 ? -r : r;
    const c0x = ux * s0 + vx * t0;
    const c0y = uy * s0 + vy * t0;
    const c0z = uz * s0 + vz * t0;
    const c1x = ux * s1 + vx * t1;
    const c1y = uy * s1 + vy * t1;
    const c1z = uz * s1 + vz * t1;
    let nx = c0x + c1x;
    let ny = c0y + c1y;
    let nz = c0z + c1z;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const a = P.v(x0 + c0x, y0 + c0y, z0 + c0z, nx, ny, nz, 0, 0);
    const b = P.v(x0 + c1x, y0 + c1y, z0 + c1z, nx, ny, nz, 0.25, 0);
    const c = P.v(x1 + c1x, y1 + c1y, z1 + c1z, nx, ny, nz, 0.25, l * 0.25);
    const d = P.v(x1 + c0x, y1 + c0y, z1 + c0z, nx, ny, nz, 0, l * 0.25);
    P.quad(a, b, c, d, nx, ny, nz);
  }
}

/** pier at (x, z) under a deck soffit at height `top` */
function pier(B, seg, D, x, z, ex, ez, top) {
  const g = G.world.heightAt(x, z);
  const h = top - g;
  if (h < 0.8) return;
  const P = B.part(PART.STRUCT);
  P.color(CONC_DARK[0], CONC_DARK[1], CONC_DARK[2]);
  const W1 = D.W1;
  const rx = -ez;
  const rz = ex;
  const capH = Math.min(1.8, Math.max(1.0, h * 0.2));
  const bottom = g - 3;
  if (D.great) {
    // twin rectangular columns + strut
    for (let side = -1; side <= 1; side += 2) box(P, x + rx * (W1 - 3) * side, bottom, z + rz * (W1 - 3) * side, ex, ez, 1.8, 1.4, top - bottom, 0.92);
    box(P, x, top - capH, z, ex, ez, 1.6, W1 - 1.5, capH);
    return;
  }
  const water = G.world.waterLevelAt(x, z) > g;
  if (D.kind === 'beam' && W1 > 5.5 && (water || h < 9)) {
    // portal bent: two round columns + cap beam
    const r = Math.min(1.1, 0.55 + h * 0.03);
    for (let side = -1; side <= 1; side += 2) {
      const cx = x + rx * (W1 - 1.8) * side;
      const cz = z + rz * (W1 - 1.8) * side;
      column(P, cx, bottom, cz, r, r, top - capH + 0.1, ex, ez);
    }
    box(P, x, top - capH, z, ex, ez, 0.9, W1 - 0.6, capH);
    return;
  }
  // T-pier: one column (tapered on tall valley piers) with a hammerhead cap
  const rTop = Math.min(2.0, Math.max(1.0, W1 * 0.14));
  const rBot = h > 22 ? rTop * (1 + Math.min(0.6, (h - 22) / 60)) : rTop;
  if (B.lod === 0) column(P, x, bottom, z, rBot, rTop, top - capH + 0.1, ex, ez);
  else box(P, x, bottom, z, ex, ez, rTop, rTop, top - capH + 0.1 - bottom, rTop / rBot);
  const capW = Math.max(rTop + 0.5, W1 - 0.9);
  // cap: deeper over the column, tapering to the ends (two boxes)
  box(P, x, top - capH, z, ex, ez, 1.0, capW, capH);
  if (B.lod === 0 && capW > rTop + 1.5) box(P, x, top - capH * 1.6, z, ex, ez, 0.95, rTop + 0.8, capH * 0.6 + 0.05);
}

function abutment(B, D, x, z, ex, ez, y, dir) {
  const g = G.world.heightAt(x, z);
  const bot = Math.min(g, y - D.depth) - 2;
  const P = B.part(PART.STRUCT);
  P.color(CONC_DARK[0], CONC_DARK[1], CONC_DARK[2]);
  // a wall block behind the deck end (towards the ground side)
  box(P, x + ex * dir * 0.9, bot, z + ez * dir * 0.9, ex, ez, 1.2, D.W1 + 0.4, y - 0.12 - bot);
}

// ------------------------------------------------------------------------------------------------
// great bridges
// ------------------------------------------------------------------------------------------------

function towers(seg) {
  const L = seg.length;
  return seg.bridgeKind === 'suspension' ? [L * 0.28, L * 0.72] : [L * 0.32, L * 0.68];
}

/** true where the deck of a great bridge hangs from cables (no piers) */
function suspendedAt(seg, s) {
  const T = towers(seg);
  if (seg.bridgeKind === 'suspension') return s > ANCHOR - 5 && s < seg.length - ANCHOR + 5;
  const reach = seg.length * 0.2;
  return s > T[0] - reach && s < T[1] + reach;
}

function greatTowerNear(seg, s, r) {
  const t = towers(seg);
  return Math.abs(s - t[0]) < r || Math.abs(s - t[1]) < r;
}

/** deck height on the centre line at station s */
function deckY(seg, s) {
  pointAtStation(seg, s, _p);
  return _p.y;
}

const SUSP_H = 150;
const ANCHOR = 30;
const STAY_H = 112;

function suspension(B, seg, D, p0, p1, ex, ez, sA, sB, L) {
  const T = towers(seg);
  const lod = B.lod;
  const W1 = D.W1;
  const cl = W1 - 0.35; // cable plane
  const legL = W1 + 1.6; // tower leg centre
  const P = B.part(PART.STRUCT);
  const M = B.part(PART.METAL);
  // towers
  for (let ti = 0; ti < 2; ti++) {
    const st = T[ti];
    if (st < sA || st >= sB) continue;
    pointAtStation(seg, st, _p);
    const tx = _p.dx;
    const tz = _p.dz;
    const rx = -tz;
    const rz = tx;
    const y = _p.y;
    const g = Math.min(G.world.heightAt(_p.x, _p.z), y - 20) - 4;
    const top = y + SUSP_H;
    // massive concrete caissons in the water, then the tapering painted-steel legs
    P.color(CONC[0], CONC[1], CONC[2]);
    M.color(VERMILION[0], VERMILION[1], VERMILION[2]);
    for (let side = -1; side <= 1; side += 2) {
      const lx = _p.x + rx * legL * side;
      const lz = _p.z + rz * legL * side;
      box(P, lx, g - 6, lz, tx, tz, 9, 7, Math.max(4, y - 18 - g + 6));
      box(M, lx, y - 18, lz, tx, tz, 5.2, 3.8, top - (y - 18), 0.62);
    }
    // portal struts + crown
    for (const [hy, hh] of [[y - 6, 4], [y + SUSP_H * 0.42, 4.5], [y + SUSP_H * 0.78, 4.5], [top - 4.5, 4.5]]) {
      box(M, _p.x, hy, _p.z, tx, tz, 2.8, legL, hh);
    }
    if (lod === 0) {
      // saddles on top
      for (let side = -1; side <= 1; side += 2) box(M, _p.x + rx * cl * side, top, _p.z + rz * cl * side, tx, tz, 3, 1.2, 2.2);
    }
  }
  // main cables (sampled every 12 m inside this edge)
  const yMidDeck = deckY(seg, (T[0] + T[1]) * 0.5);
  const yTop0 = deckY(seg, T[0]) + SUSP_H + 1.5;
  const yTop1 = deckY(seg, T[1]) + SUSP_H + 1.5;
  const anchor = ANCHOR;
  const cableAt = (s) => {
    if (s <= T[0]) {
      const ya = deckY(seg, anchor) + 3;
      const u = Math.max(0, (s - anchor) / (T[0] - anchor));
      return ya + (yTop0 - ya) * u - 18 * u * (1 - u);
    }
    if (s >= T[1]) {
      const ya = deckY(seg, L - anchor) + 3;
      const u = Math.max(0, (L - anchor - s) / (L - anchor - T[1]));
      return ya + (yTop1 - ya) * u - 18 * u * (1 - u);
    }
    const u = (s - T[0]) / (T[1] - T[0]);
    const lin = yTop0 + (yTop1 - yTop0) * u;
    const sag = lin - (yMidDeck + 5);
    return lin - sag * 4 * u * (1 - u);
  };
  const a = Math.max(sA, anchor);
  const b = Math.min(sB, L - anchor);
  if (b > a) {
    M.color(CABLE_COL[0], CABLE_COL[1], CABLE_COL[2]);
    const n = Math.max(1, Math.ceil((b - a) / 12));
    const r = lod === 0 ? 0.5 : lod === 1 ? 0.8 : 1.4;
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < n; i++) {
        const sa = a + ((b - a) * i) / n;
        const sb = a + ((b - a) * (i + 1)) / n;
        const xa = lerpEdge(p0, p1, sA, sB, sa, cl * side, 'x');
        const za = lerpEdge(p0, p1, sA, sB, sa, cl * side, 'z');
        const xb = lerpEdge(p0, p1, sA, sB, sb, cl * side, 'x');
        const zb = lerpEdge(p0, p1, sA, sB, sb, cl * side, 'z');
        beam(M, xa, cableAt(sa), za, xb, cableAt(sb), zb, r);
      }
    }
    // hangers every 12 m
    if (lod === 0) {
      for (let s = Math.ceil(a / 12) * 12; s < b; s += 12) {
        if (greatTowerNear(seg, s, 6)) continue;
        const yd = p0.y + ((p1.y - p0.y) * (s - sA)) / (sB - sA || 1);
        const yc = cableAt(s);
        if (yc - yd < 2.5) continue;
        for (let side = -1; side <= 1; side += 2) {
          const x = lerpEdge(p0, p1, sA, sB, s, cl * side, 'x');
          const z = lerpEdge(p0, p1, sA, sB, s, cl * side, 'z');
          beam(M, x, yd - 0.3, z, x, yc, z, 0.07);
        }
      }
    }
  }
  // anchorages at both ends
  for (const st of [anchor, L - anchor]) {
    if (st < sA || st >= sB) continue;
    pointAtStation(seg, st, _p);
    const g = Math.min(G.world.heightAt(_p.x, _p.z), _p.y - 4) - 3;
    P.color(CONC_DARK[0], CONC_DARK[1], CONC_DARK[2]);
    const rx = -_p.dz;
    const rz = _p.dx;
    for (let side = -1; side <= 1; side += 2) box(P, _p.x + rx * cl * side, g, _p.z + rz * cl * side, _p.dx, _p.dz, 9, 4.5, _p.y + 5 - g, 0.85);
  }
}

function cableStayed(B, seg, D, p0, p1, ex, ez, sA, sB, L) {
  const T = towers(seg);
  const lod = B.lod;
  const W1 = D.W1;
  const cl = W1 - 0.35;
  const legL = W1 + 1.4;
  const P = B.part(PART.STRUCT);
  const M = B.part(PART.METAL);
  for (let ti = 0; ti < 2; ti++) {
    const st = T[ti];
    if (st < sA || st >= sB) continue;
    pointAtStation(seg, st, _p);
    const tx = _p.dx;
    const tz = _p.dz;
    const rx = -tz;
    const rz = tx;
    const y = _p.y;
    const g = Math.min(G.world.heightAt(_p.x, _p.z), y - 20) - 4;
    const top = y + STAY_H;
    P.color(PYLON_WHITE[0], PYLON_WHITE[1], PYLON_WHITE[2]);
    for (let side = -1; side <= 1; side += 2) {
      const lx = _p.x + rx * legL * side;
      const lz = _p.z + rz * legL * side;
      box(P, lx, g - 6, lz, tx, tz, 8, 6, Math.max(4, y - 14 - g + 6));
      // legs lean in slightly above the deck: two stacked tapered boxes
      box(P, lx, y - 14, lz, tx, tz, 4.4, 3.2, 14 + STAY_H * 0.55, 0.85);
      const lx2 = _p.x + rx * (legL - 0.9) * side;
      const lz2 = _p.z + rz * (legL - 0.9) * side;
      box(P, lx2, y + STAY_H * 0.55, lz2, tx, tz, 3.7, 2.7, STAY_H * 0.45, 0.8);
    }
    for (const [hy, hh] of [[y - 7, 4], [y + STAY_H * 0.52, 3.5], [top - 3, 3]]) box(P, _p.x, hy, _p.z, tx, tz, 2, legL - 0.4, hh);
  }
  // stay cables from deck anchors in this edge to the nearer pylon
  M.color(CABLE_COL[0], CABLE_COL[1], CABLE_COL[2]);
  const step = lod === 0 ? 16 : lod === 1 ? 32 : 64;
  for (let s = Math.ceil(sA / step) * step; s < sB; s += step) {
    let tower = -1;
    for (const t of T) if (Math.abs(s - t) < L * 0.2 && Math.abs(s - t) > 14) tower = t;
    if (tower < 0) continue;
    const d = Math.abs(s - tower);
    pointAtStation(seg, tower, _p);
    const rx = -_p.dz;
    const rz = _p.dx;
    // outer cables anchor higher on the pylon
    const ay = _p.y + STAY_H * 0.62 + (STAY_H * 0.34 * Math.min(1, d / (L * 0.2)));
    const yd = p0.y + ((p1.y - p0.y) * (s - sA)) / (sB - sA || 1);
    for (let side = -1; side <= 1; side += 2) {
      const x = lerpEdge(p0, p1, sA, sB, s, cl * side, 'x');
      const z = lerpEdge(p0, p1, sA, sB, s, cl * side, 'z');
      beam(M, x, yd - 0.2, z, _p.x + rx * (legL - 0.9) * side, ay, _p.z + rz * (legL - 0.9) * side, lod === 0 ? 0.1 : lod === 1 ? 0.3 : 0.8);
    }
  }
}

function lerpEdge(p0, p1, sA, sB, s, lat, axis) {
  const t = (s - sA) / (sB - sA || 1);
  if (axis === 'x') return p0.x + p0.nx * lat + (p1.x + p1.nx * lat - p0.x - p0.nx * lat) * t;
  return p0.z + p0.nz * lat + (p1.z + p1.nz * lat - p0.z - p0.nz * lat) * t;
}

// ------------------------------------------------------------------------------------------------
// junction polygons on decks
// ------------------------------------------------------------------------------------------------

export function bridgeNode(B, n) {
  if (!n.poly) return;
  let seg = null;
  for (let k = 0; k < n.segments.length; k++) if (n.segments[k].bridge) seg = n.segments[k];
  if (!seg) return;
  const D = deckParams(seg);
  const poly = n.poly;
  const np = poly.length >> 1;
  const P = B.part(PART.STRUCT);
  P.color(CONC[0], CONC[1], CONC[2]);
  const yb = n.y - D.depth * 0.7;
  // perimeter walls + soffit
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < np; i++) {
    cx += poly[i * 2];
    cz += poly[i * 2 + 1];
  }
  cx /= np;
  cz /= np;
  for (let i = 0; i < np; i++) {
    const ax = poly[i * 2];
    const az = poly[i * 2 + 1];
    const bx = poly[((i + 1) % np) * 2];
    const bz = poly[((i + 1) % np) * 2 + 1];
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.05) continue;
    let fx = (bz - az) / l;
    let fz = -(bx - ax) / l;
    if (fx * ((ax + bx) * 0.5 - cx) + fz * ((az + bz) * 0.5 - cz) < 0) {
      fx = -fx;
      fz = -fz;
    }
    const a = P.v(ax, n.y - 0.02, az, fx, 0, fz, 0, 0);
    const b = P.v(bx, n.y - 0.02, bz, fx, 0, fz, l / 4, 0);
    const c = P.v(bx, yb, bz, fx, 0, fz, l / 4, 0.5);
    const d = P.v(ax, yb, az, fx, 0, fz, 0, 0.5);
    P.quad(a, b, c, d, fx, 0, fz);
    const e = P.v(ax, yb, az, 0, -1, 0, 0, 0);
    const f = P.v(bx, yb, bz, 0, -1, 0, 0, 0);
    const g = P.v(cx, yb, cz, 0, -1, 0, 0, 0);
    P.tri(e, f, g, 0, -1, 0);
  }
  void TILE;
}
