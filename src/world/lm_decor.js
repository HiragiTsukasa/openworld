// MUGEN CITY — landmark interior decor: small wall / floor pieces that make lobbies read as
// lived-in rooms (staff doors, notice boards, wall screens, benches, bins, hanging signs).
// Same conventions as lm_kit.js: lot-frame coordinates, `dir` = the side a piece faces
// ('s' +z, 'n' −z, 'e' +x, 'w' −x), everything goes into the shared interior buckets.

import { col } from './lm_geom.js';
import { C, shadeRing } from './lm_kit.js';

const PAPER = [0xffffff, 0xfff3b0, 0xcfe8ff, 0xffd6dc, 0xd8f5d0, 0xffe0b8].map(col);
const CORK = col(0xb08a5a);
const SCREEN = [col(0x2de2e6), col(0x7fb4ff), col(0xffd23f), col(0xff8fb0)];

/** (u along the wall, depth out of the wall) rect → lot-frame [x0, z0, x1, z1] */
function wallRect(x, z, dir, u0, u1, d0, d1) {
  if (dir === 's') return [x + u0, z + d0, x + u1, z + d1];
  if (dir === 'n') return [x - u1, z - d1, x - u0, z - d0];
  if (dir === 'e') return [x + d0, z - u1, x + d1, z - u0];
  return [x - d1, z + u0, x - d0, z + u1];
}

/** box on a wall: (u along the wall, y, depth out of the wall) → lot-frame box */
function wallBox(B, key, x, z, dir, u0, y0, u1, y1, d0, d1, opts) {
  const r = wallRect(x, z, dir, u0, u1, d0, d1);
  B.box(key, r[0], y0, r[1], r[2], y1, r[3], opts);
}

/** collider + contact shadow for a wall-standing piece */
function wallSolid(ctx, x, z, dir, u0, u1, d0, d1, h) {
  const r = wallRect(x, z, dir, u0, u1, d0, d1);
  ctx.B.collide(r[0], 0.04, r[1], r[2], h, r[3]);
  shadeRing(ctx, r[0], r[1], r[2], r[3], 0.047, 0.22, 0.3);
}

/**
 * wallDoor(ctx, x, z, dir, opts) — a closed staff door on an interior wall at (x, z) facing
 * `dir` (visual only): frame, leaf, kick plate, handle, optional lit sign cell above
 * (opts: {w, h, col, frame, uv}).
 */
export function wallDoor(ctx, x, z, dir, opts) {
  const B = ctx.B;
  const o = opts || {};
  const w = o.w || 0.95;
  const h = o.h || 2.1;
  const fc = o.frame || C.darkgrey;
  wallBox(B, 'int_furn', x, z, dir, -w * 0.5 - 0.07, 0.04, w * 0.5 + 0.07, h + 0.07, 0, 0.035, { col: fc });
  wallBox(B, 'int_furn', x, z, dir, -w * 0.5, 0.04, w * 0.5, h, 0.03, 0.055, { col: o.col || C.offwhite });
  wallBox(B, 'int_furn', x, z, dir, -w * 0.5, 0.04, w * 0.5, 0.3, 0.05, 0.062, { col: C.steel });
  wallBox(B, 'int_furn', x, z, dir, w * 0.5 - 0.16, 0.98, w * 0.5 - 0.06, 1.04, 0.05, 0.11, { col: C.chrome });
  // narrow vision panel
  wallBox(B, 'int_glow', x, z, dir, -0.09, 1.25, 0.09, 1.85, 0.054, 0.062, { col: C.skyblue, glow: 0.25 });
  if (o.uv) {
    const px = dir === 'e' ? x + 0.04 : dir === 'w' ? x - 0.04 : x;
    const pz = dir === 's' ? z + 0.04 : dir === 'n' ? z - 0.04 : z;
    B.panel('sign', px, h + 0.3, pz, Math.min(1.3, w + 0.3), 0.3, dir, { uvs: o.uv, glow: 0.5 });
  }
}

/** noticeBoard(ctx, x, y, z, w, h, dir) — cork board with pinned papers, centred at (x, y, z). */
export function noticeBoard(ctx, x, y, z, w, h, dir) {
  const B = ctx.B;
  const rng = ctx.rng;
  wallBox(B, 'int_furn', x, z, dir, -w * 0.5 - 0.04, y - h * 0.5 - 0.04, w * 0.5 + 0.04, y + h * 0.5 + 0.04, 0, 0.03, { col: C.wood });
  wallBox(B, 'int_furn', x, z, dir, -w * 0.5, y - h * 0.5, w * 0.5, y + h * 0.5, 0.02, 0.04, { col: CORK });
  const n = Math.max(3, Math.round(w / 0.32));
  for (let i = 0; i < n; i++) {
    const pw = 0.2 + rng.range(0, 0.1);
    const ph = Math.min(h - 0.14, 0.28 + rng.range(0, 0.12));
    const u = -w * 0.5 + 0.07 + (i / n) * (w - 0.14) + rng.range(0, 0.04);
    const v = y - h * 0.5 + 0.06 + rng.range(0, Math.max(0.01, h - ph - 0.12));
    if (u + pw > w * 0.5 - 0.03) continue;
    wallBox(B, 'int_furn', x, z, dir, u, v, u + pw, v + ph, 0.038, 0.046, { col: rng.pick(PAPER) });
  }
}

/** wallScreen(ctx, x, y, z, w, dir, opts) — wall-mounted display (16:9), softly glowing. */
export function wallScreen(ctx, x, y, z, w, dir, opts) {
  const B = ctx.B;
  const o = opts || {};
  const h = w * 0.56;
  wallBox(B, 'int_furn', x, z, dir, -w * 0.5 - 0.03, y - h * 0.5 - 0.03, w * 0.5 + 0.03, y + h * 0.5 + 0.03, 0, 0.06, { col: C.black });
  const c = o.col || ctx.rng.pick(SCREEN);
  wallBox(B, 'int_glow', x, z, dir, -w * 0.5, y - h * 0.5, w * 0.5, y + h * 0.5, 0.055, 0.066, { col: c, glow: o.glow || 0.7 });
  // a few "content" bars so it does not read as a flat lamp
  wallBox(B, 'int_glow', x, z, dir, -w * 0.42, y + h * 0.18, w * 0.1, y + h * 0.32, 0.064, 0.07, { col: C.white, glow: 0.9 });
  wallBox(B, 'int_glow', x, z, dir, -w * 0.42, y - h * 0.3, w * 0.42, y - h * 0.22, 0.064, 0.07, { col: C.white, glow: 0.5 });
}

/** bench(ctx, x, z, len, axis, opts) — backless bench (0.45 m deep) with a collider. */
export function bench(ctx, x, z, len, axis, opts) {
  const B = ctx.B;
  const o = opts || {};
  const ax = axis === 'x';
  const x0 = ax ? x - len * 0.5 : x - 0.225;
  const x1 = ax ? x + len * 0.5 : x + 0.225;
  const z0 = ax ? z - 0.225 : z - len * 0.5;
  const z1 = ax ? z + 0.225 : z + len * 0.5;
  B.box('int_furn', x0, 0.38, z0, x1, 0.46, z1, { col: o.col || C.wood, faces: 'nsewtb' });
  for (const t of [0.12, 0.88]) {
    const lx = x0 + (x1 - x0) * (ax ? t : 0.5);
    const lz = z0 + (z1 - z0) * (ax ? 0.5 : t);
    B.box('int_furn', lx - (ax ? 0.04 : 0.18), 0.04, lz - (ax ? 0.18 : 0.04), lx + (ax ? 0.04 : 0.18), 0.38, lz + (ax ? 0.18 : 0.04), { col: C.steel });
  }
  B.collide(x0, 0.04, z0, x1, 0.46, z1);
  shadeRing(ctx, x0, z0, x1, z1, 0.047, 0.25, 0.28);
}

/** bin(ctx, x, z, colr) — waste bin (0.7 m) with a collider. */
export function bin(ctx, x, z, colr) {
  const B = ctx.B;
  B.cyl('int_furn', x, 0.04, z, 0.19, 0.66, { col: colr || C.steel, segs: 10 });
  B.cyl('int_furn', x, 0.7, z, 0.2, 0.05, { col: C.charcoal, segs: 10 });
  B.collide(x - 0.2, 0.04, z - 0.2, x + 0.2, 0.75, z + 0.2);
  shadeRing(ctx, x - 0.17, z - 0.17, x + 0.17, z + 0.17, 0.046, 0.2, 0.26);
}

/** hangingSign(ctx, x, y, z, w, h, dir, uv) — double-sided sign cell hung from the ceiling at height y. */
export function hangingSign(ctx, x, y, z, w, h, dir, uv, ceil) {
  const B = ctx.B;
  const ax = dir === 's' || dir === 'n';
  const top = ceil || y + h * 0.5 + 0.5;
  for (const t of [-0.35, 0.35]) {
    const rx = ax ? x + t * w : x;
    const rz = ax ? z : z + t * w;
    B.box('int_furn', rx - 0.012, y + h * 0.5, rz - 0.012, rx + 0.012, top, rz + 0.012, { col: C.steel });
  }
  if (ax) B.box('int_furn', x - w * 0.5 - 0.03, y - h * 0.5 - 0.03, z - 0.025, x + w * 0.5 + 0.03, y + h * 0.5 + 0.03, z + 0.025, { col: C.charcoal, faces: 'nsewtb' });
  else B.box('int_furn', x - 0.025, y - h * 0.5 - 0.03, z - w * 0.5 - 0.03, x + 0.025, y + h * 0.5 + 0.03, z + w * 0.5 + 0.03, { col: C.charcoal, faces: 'nsewtb' });
  const back = dir === 's' ? 'n' : dir === 'n' ? 's' : dir === 'e' ? 'w' : 'e';
  for (const d of [dir, back]) {
    const off = d === 's' ? [0, 0.03] : d === 'n' ? [0, -0.03] : d === 'e' ? [0.03, 0] : [-0.03, 0];
    B.panel('sign', x + off[0], y, z + off[1], w, h, d, { uvs: uv, glow: 0.7 });
  }
}

/** waterCooler(ctx, x, z) — floor-standing water dispenser with a blue bottle. */
export function waterCooler(ctx, x, z) {
  const B = ctx.B;
  B.boxC('int_furn', x - 0.17, 0.04, z - 0.17, x + 0.17, 1.0, z + 0.17, { col: C.white });
  B.cyl('int_glow', x, 1.0, z, 0.13, 0.36, { col: C.skyblue, glow: 0.3, segs: 10 });
  shadeRing(ctx, x - 0.17, z - 0.17, x + 0.17, z + 0.17, 0.046, 0.2, 0.26);
}

/**
 * workbench(ctx, x, z, len, dir, opts) — garage workbench standing against the wall line through
 * (x, z), front facing `dir`: steel frame, wooden top with a vice and clutter, lower shelf,
 * painted tool pegboards above (goods kind `tools`), optional roll-cab tool chest at the +u end
 * (`opts.chest`, colour `opts.chestCol`). `opts.depth` (0.38–0.72 m, default 0.72) makes the
 * narrow wall-bench variant for tight spots.
 */
export function workbench(ctx, x, z, len, dir, opts) {
  const B = ctx.B;
  const rng = ctx.rng;
  const o = opts || {};
  const h = len * 0.5;
  // depth: 0.72 m full bench, down to ~0.4 m for the narrow wall-bench variant (tight gaps)
  const D = Math.max(0.38, Math.min(0.72, o.depth || 0.72));
  wallBox(B, 'int_furn', x, z, dir, -h, 0.86, h, 0.92, 0.02, D, { col: C.wood, faces: 'nsewtb' });
  wallBox(B, 'int_furn', x, z, dir, -h + 0.04, 0.3, h - 0.04, 0.34, 0.06, D - 0.06, { col: C.darkgrey });
  for (const u of [-h + 0.06, h - 0.1]) {
    for (const d of [0.06, D - 0.1]) wallBox(B, 'int_furn', x, z, dir, u, 0.04, u + 0.05, 0.86, d, d + 0.05, { col: C.charcoal });
  }
  // vice + clutter on top
  wallBox(B, 'int_furn', x, z, dir, h - 0.45, 0.92, h - 0.2, 1.06, D - 0.22, D + 0.02, { col: C.navy });
  for (let i = 0; i < 3; i++) {
    const u = -h + 0.25 + rng.range(0, Math.max(0.1, len - 1.1));
    const w = 0.12 + rng.range(0, 0.25);
    wallBox(B, 'int_furn', x, z, dir, u, 0.92, u + w, 0.92 + 0.05 + rng.range(0, 0.14), 0.15, Math.min(D - 0.05, 0.15 + 0.1 + rng.range(0, 0.2)), { col: rng.pick([C.red, C.steel, C.charcoal, C.orange, C.yellow]) });
  }
  // under-bench boxes
  wallBox(B, 'int_furn', x, z, dir, -h + 0.2, 0.34, -h + 0.75, 0.62, 0.12, D - 0.12, { col: C.red });
  if (len > 1.9) wallBox(B, 'int_furn', x, z, dir, -h + 0.85, 0.34, -h + 1.3, 0.55, 0.12, D - 0.12, { col: C.steel });
  wallSolid(ctx, x, z, dir, -h, h, 0, D + 0.02, 0.95);
  // pegboards (4:1 cells) a finger off the wall
  const nseg = Math.max(1, Math.round(len / 2.2));
  const sl = len / nseg;
  for (let i = 0; i < nseg; i++) {
    const u = -h + (i + 0.5) * sl;
    const off = 0.03;
    const px = dir === 's' ? x + u : dir === 'n' ? x - u : dir === 'e' ? x + off : x - off;
    const pz = dir === 's' ? z + off : dir === 'n' ? z - off : dir === 'e' ? z - u : z + u;
    B.panel('int_print', px, 1.55, pz, sl - 0.04, (sl - 0.04) * 0.25 * 1.6, dir, { uvs: ctx.goods('tools', rng.int(3)) });
  }
  // strip light over the board
  wallBox(B, 'int_glow', x, z, dir, -h + 0.1, 2.12, h - 0.1, 2.16, 0.02, 0.12, { col: C.lamp, glow: 0.8 });
  if (o.chest) {
    const c0 = h + 0.12;
    const c1 = c0 + 0.72;
    const cc = o.chestCol || C.brightred;
    wallBox(B, 'int_furn', x, z, dir, c0, 0.12, c1, 1.0, 0.04, 0.5, { col: cc, faces: 'nsewtb' });
    for (let i = 0; i < 6; i++) {
      const y = 0.22 + i * 0.13;
      wallBox(B, 'int_furn', x, z, dir, c0 + 0.04, y, c1 - 0.04, y + 0.015, 0.5, 0.51, { col: C.charcoal });
      wallBox(B, 'int_furn', x, z, dir, c0 + 0.22, y + 0.05, c1 - 0.22, y + 0.07, 0.5, 0.53, { col: C.chrome });
    }
    for (const u of [c0 + 0.08, c1 - 0.12]) wallBox(B, 'int_furn', x, z, dir, u, 0.04, u + 0.04, 0.12, 0.1, 0.44, { col: C.black });
    wallSolid(ctx, x, z, dir, c0, c1, 0.04, 0.52, 1.0);
  }
}

/** oilDrums(ctx, x, z, n, colr) — a cluster of 200 l drums (a few lying on their side). */
export function oilDrums(ctx, x, z, n, colr) {
  const B = ctx.B;
  const rng = ctx.rng;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng.range(0, 0.6);
    const r = n > 1 ? 0.36 : 0;
    const dx = x + Math.cos(a) * r;
    const dz = z + Math.sin(a) * r;
    const c = colr || rng.pick([C.blue, C.red, C.darkgrey, C.yellow]);
    B.cyl('int_furn', dx, 0.04, dz, 0.29, 0.88, { col: c, segs: 12 });
    B.cyl('int_furn', dx, 0.3, dz, 0.3, 0.03, { col: C.charcoal, segs: 12 });
    B.cyl('int_furn', dx, 0.62, dz, 0.3, 0.03, { col: C.charcoal, segs: 12 });
    B.collide(dx - 0.3, 0.04, dz - 0.3, dx + 0.3, 0.92, dz + 0.3);
    shadeRing(ctx, dx - 0.27, dz - 0.27, dx + 0.27, dz + 0.27, 0.046, 0.22, 0.3);
  }
}
