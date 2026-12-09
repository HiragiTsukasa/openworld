// MUGEN CITY — landmarks stage 2: shared kit for the great landmark generators (pure helpers).
// Palette, sign styles, terrain-following foundations, piles, decks, lamps, beacons, railings,
// benches, coin binoculars, stalls, lanterns, simple trees. See lm_great.js for the ctx contract.

import { G } from '../core/game.js';
import { WHITE, col } from './lm_geom.js';
import * as K from './lm_kit.js';
import * as S from './lm_shapes.js';

const PI = Math.PI;
export const C = K.C;

/** stage 2 palette (linear) */
export const P = {
  vermilion: col(0xd2452b), toriiBlack: col(0x1d1b1a), stone: col(0x9c968c), stoneDark: col(0x6f6a62), cedar: col(0x5a3a26),
  timber: col(0x8a6141), plank: col(0xa47a52), kawara: col(0x4a4f57), copper: col(0x4f9a86), gold: col(0xd8a93a), white: col(0xf4f3ef),
  red: col(0xd83a2b), steel: col(0x8f979e), darksteel: col(0x3e4449), navy: col(0x24364f), olive: col(0x5d6a45), sand: col(0xcdbb94),
  yellow: col(0xf2c41d), black: col(0x161616), lamp: col(0xffe2b0), warm: col(0xffc985), cool: col(0xdff2ff),
  lampHot: [3.2, 2.5, 1.5], redHot: [3.5, 0.25, 0.12], greenHot: [0.3, 3, 0.8], blueHot: [0.4, 0.9, 3.4], whiteHot: [3, 3, 3],
};

/** sign styles */
export const ST = {
  board: { base: 'lightbox', bg: 0x18324f, fg: 0xffffff, accent: 0x2de2e6, lit: true, w: 512, h: 128 },
  boardW: { base: 'lightbox', bg: 0xffffff, fg: 0x18324f, accent: 0xff3d71, lit: true, w: 512, h: 128 },
  coral: { base: 'lightbox', bg: 0xff3d71, fg: 0xffffff, accent: 0xffd23f, lit: true, w: 512, h: 128 },
  warn: { base: 'lightbox', bg: 0xf2c41d, fg: 0x151517, accent: 0x151517, lit: true, w: 512, h: 128 },
  red: { base: 'lightbox', bg: 0xc0392b, fg: 0xffffff, accent: 0xffffff, lit: true, w: 512, h: 128 },
  wood: { base: 'shop', bg: 0x5a3a26, fg: 0xf5e6c8, border: 0x2b1b10, w: 512, h: 128 },
  woodV: { base: 'wood', bg: 0x6b4a30, fg: 0x151517, w: 128, h: 512 },
  neon: { base: 'neon', w: 512, h: 160 },
  green: { base: 'lightbox', bg: 0x1e6b4a, fg: 0xffffff, accent: 0xffd23f, lit: true, w: 512, h: 128 },
  info: { base: 'info', w: 512, h: 128 },
};

// ------------------------------------------------------------------------------------------------
// shared kit
// ------------------------------------------------------------------------------------------------

/** gy(ctx, lx, lz) — ground height (lot-frame y) under a point of the current frame */
/** district id of a record's POI ('beach', 'fishing_town' …) */
export function distId(rec) {
  const d = rec.poi && rec.poi.district;
  return typeof d === 'string' ? d : d && d.id ? d.id : '';
}

export function gy(ctx, lx, lz) {
  if (ctx.dry) return 0;
  const y = ctx.terrainY(lx, lz);
  return Number.isFinite(y) ? y : 0;
}

/** lowest ground under a rectangle (5 samples) */
export function lowest(ctx, x0, z0, x1, z1) {
  return Math.min(gy(ctx, x0, z0), gy(ctx, x1, z0), gy(ctx, x0, z1), gy(ctx, x1, z1), gy(ctx, (x0 + x1) * 0.5, (z0 + z1) * 0.5));
}

/**
 * plinth(ctx, key, x0, z0, x1, z1, top, opts) — solid block from below the lowest ground under
 * it up to `top` (foundations of lotless landmarks on slopes), with a collider. → bottom y
 */
export function plinth(ctx, key, x0, z0, x1, z1, top, opts) {
  const o = opts || {};
  const bot = Math.min(top - 0.3, lowest(ctx, x0, z0, x1, z1) - 1.2);
  ctx.B.box(key, x0, bot, z0, x1, top, z1, { col: o.col || P.stone, tile: o.tile || 2, faces: 'nsewt' });
  if (o.collide !== false) ctx.B.collide(x0, bot, z0, x1, top, z1);
  return bot;
}

/** pile(ctx, x, z, top, r, key, col) — round pile from the ground / sea bed to `top` */
export function pile(ctx, x, z, top, r, key, c) {
  const bot = gy(ctx, x, z) - 1;
  if (top - bot < 0.1) return;
  ctx.B.cyl(key || 'concrete', x, bot, z, r || 0.3, top - bot, { col: c || P.stoneDark, segs: 6, cap: false });
}

/** beacon(ctx, x, y, z, s) — red aviation obstruction light (blinks; brighter at night) */
export function beacon(ctx, x, y, z, s) {
  const r = (s || 0.3) * (ctx.lod === 2 ? 4 : ctx.lod === 1 ? 2 : 1);
  ctx.B.box('int_glow', x - r, y, z - r, x + r, y + r * 1.6, z + r, { col: [1, 0.06, 0.03], glow: 13, faces: 'nsewtb' });
}

/** lampBox(ctx, x, y, z, hx, hy, hz, colour, glow) — light source box (glow < 0: night only) */
export function lampBox(ctx, x, y, z, hx, hy, hz, c, glow) {
  ctx.B.box('int_glow', x - hx, y - hy, z - hz, x + hx, y + hy, z + hz, { col: c || P.lamp, glow: glow === undefined ? 1.6 : glow, faces: 'nsewtb' });
  ctx.lit++;
}

/** post lamp: slim pole + lantern head (night lit) + light pool */
export function postLamp(ctx, x, z, h, opts) {
  const B = ctx.B;
  const o = opts || {};
  const y0 = o.y !== undefined ? o.y : 0;
  B.cyl('metal_painted', x, y0, z, 0.07, h, { col: o.col || P.darksteel, segs: 6 });
  if (!ctx.detail) {
    // LOD1 / LOD2 shells keep the lantern (one glow box, a bit larger so it reads from afar):
    // at q=low the LOD0 ring is only 160 m, and a park whose lamps vanish there goes dark at night
    lampBox(ctx, x, y0 + h - 0.22, z, 0.22, 0.26, 0.22, o.light || P.lamp, 1.8);
    return;
  }
  B.box('metal_painted', x - 0.2, y0 + h, z - 0.2, x + 0.2, y0 + h + 0.08, z + 0.2, { col: o.col || P.darksteel });
  lampBox(ctx, x, y0 + h - 0.22, z, 0.14, 0.2, 0.14, o.light || P.lamp, 1.8);
  if (o.collide !== false) B.collide(x - 0.1, y0, z - 0.1, x + 0.1, y0 + h, z + 0.1);
  if (o.pool !== false && !o.y) K.lightPool(ctx, x, z, Math.min(7, h * 1.3), C.warmwhite, 0.35);
}

/** bollard(ctx, x, y, z) — mooring bollard */
export function bollard(ctx, x, y, z) {
  if (!ctx.detail) return;
  const B = ctx.B;
  B.cyl('metal_painted', x, y, z, 0.22, 0.45, { col: P.black, segs: 8 });
  B.cyl('metal_painted', x, y + 0.45, z, 0.3, 0.1, { col: P.black, segs: 8 });
  B.collide(x - 0.22, y, z - 0.22, x + 0.22, y + 0.5, z + 0.22, { soft: true });
}

/** deck(ctx, x0, z0, x1, z1, top, opts) — boardwalk / quay slab on piles with its collider */
export function deck(ctx, x0, z0, x1, z1, top, opts) {
  const B = ctx.B;
  const o = opts || {};
  const th = o.th || 0.35;
  const key = o.key || 'wood';
  B.box(key, x0, top - th, z0, x1, top, z1, { col: o.col || P.plank, tile: o.tile || 2.4, faces: 'nsewtb' });
  B.collide(x0, top - th - (o.colDepth || 0.6), z0, x1, top, z1);
  if (!ctx.detail && ctx.lod === 2) return;
  const pitch = o.pitch || 4;
  const px = o.pilesX || [x0 + 0.4, x1 - 0.4];
  const n = Math.max(1, Math.round((z1 - z0) / pitch));
  for (let i = 0; i <= n; i++) {
    const z = z0 + 0.4 + ((z1 - z0 - 0.8) * i) / n;
    for (const x of px) pile(ctx, x, z, top - th, o.pileR || 0.22, o.pileKey || 'wood', o.pileCol || P.cedar);
  }
}

/** railing along a lot-frame polyline at height y (array of [x, z]) */
export function rail(ctx, pts, y, h, opts) {
  if (!ctx.detail) return;
  S.railing(ctx.B, 'metal_painted', pts.map((p) => [p[0], p[2] !== undefined ? p[2] : y, p[1]]), h || 1.05, Object.assign({ col: P.white, pitch: 2 }, opts || {}));
}

/** sign(ctx, text, style, x, y, z, w, dir, opts) — atlas sign board */
export function sign(ctx, text, style, x, y, z, w, dir, opts) {
  if (!ctx.detail) return;
  K.signBoard(ctx, x, y, z, w, dir, ctx.sign(text, style), opts);
}

/** bench(ctx, x, y, z, yaw) */
export function bench(ctx, x, y, z, along) {
  if (!ctx.detail) return;
  const B = ctx.B;
  if (along === 'x') {
    B.box('wood', x - 0.9, y + 0.42, z - 0.22, x + 0.9, y + 0.48, z + 0.22, { col: P.timber, tile: 1 });
    for (const dx of [-0.75, 0.75]) B.box('metal_painted', x + dx - 0.04, y, z - 0.2, x + dx + 0.04, y + 0.42, z + 0.2, { col: P.darksteel });
    B.collide(x - 0.9, y, z - 0.22, x + 0.9, y + 0.48, z + 0.22, { soft: true });
  } else {
    B.box('wood', x - 0.22, y + 0.42, z - 0.9, x + 0.22, y + 0.48, z + 0.9, { col: P.timber, tile: 1 });
    for (const dz of [-0.75, 0.75]) B.box('metal_painted', x - 0.2, y, z + dz - 0.04, x + 0.2, y + 0.42, z + dz + 0.04, { col: P.darksteel });
    B.collide(x - 0.22, y, z - 0.9, x + 0.22, y + 0.48, z + 0.9, { soft: true });
  }
}

/** binoculars(ctx, x, y, z, yaw) — coin binoculars on a post (use: scenic camera) */
export function binoculars(ctx, x, y, z, yaw, opts) {
  const B = ctx.B;
  if (ctx.detail) {
    B.cyl('metal_painted', x, y, z, 0.09, 1.15, { col: P.darksteel, segs: 8 });
    B.push(x, y + 1.25, z, yaw);
    B.box('metal_painted', -0.24, -0.12, -0.2, 0.24, 0.14, 0.12, { col: col(0x2a7f9e), faces: 'nsewtb' });
    B.cylZ('metal_painted', -0.11, 0.02, 0.12, 0.34, 0.08, { col: P.black, segs: 8 });
    B.cylZ('metal_painted', 0.11, 0.02, 0.12, 0.34, 0.08, { col: P.black, segs: 8 });
    B.box('metal_painted', -0.1, -0.12, -0.32, 0.1, 0.02, -0.2, { col: P.gold });
    B.pop();
    B.collide(x - 0.15, y, z - 0.15, x + 0.15, y + 1.3, z + 0.15);
  }
  ctx.use(Object.assign({ kind: 'binoculars', x: x - Math.sin(yaw) * 0.6, y, z: z - Math.cos(yaw) * 0.6, yaw, eye: 1.55, fov: 22 }, opts || {}));
}

/** chevron board (black / yellow stripes) facing dir */
export function chevrons(ctx, x, y, z, w, h, dir) {
  if (!ctx.detail) return;
  const B = ctx.B;
  const n = Math.max(2, Math.round(w / 0.5));
  for (let i = 0; i < n; i++) {
    const c = i % 2 ? P.black : P.yellow;
    const a = -w / 2 + (i * w) / n;
    if (dir === 's' || dir === 'n') B.box('metal_painted', x + a, y, z - 0.03, x + a + w / n, y + h, z + 0.03, { col: c, faces: dir === 's' ? 's' : 'n' });
    else B.box('metal_painted', x - 0.03, y, z + a, x + 0.03, y + h, z + a + w / n, { col: c, faces: dir === 'e' ? 'e' : 'w' });
  }
}

/** lantern (chōchin): red paper lantern hanging at (x, y, z) */
export function chochin(ctx, x, y, z, s, c) {
  const k = s || 1;
  S.lathe(ctx.B, 'int_glow', x, y - 0.55 * k, z, [[0.05 * k, 0], [0.2 * k, 0.08 * k], [0.26 * k, 0.28 * k], [0.2 * k, 0.48 * k], [0.05 * k, 0.55 * k]], { segs: 8, col: c || [1, 0.25, 0.12], glow: 1.1 });
  ctx.lit++;
}

/** yatai(ctx, x, z, yaw, colour, name) — festival stall with a cloth awning and lanterns */
export function yatai(ctx, x, y, z, yaw, c, name) {
  const B = ctx.B;
  B.push(x, y, z, yaw);
  B.box('wood', -1.5, 0, -0.9, 1.5, 0.95, 0.9, { col: P.timber, tile: 1.2 });
  B.collide(-1.5, 0, -0.9, 1.5, 0.95, 0.9);
  if (ctx.detail) {
    for (const px of [-1.45, 1.45]) for (const pz of [-0.85, 0.85]) B.box('wood', px - 0.05, 0.95, pz - 0.05, px + 0.05, 2.35, pz + 0.05, { col: P.cedar });
    // striped awning
    for (let i = 0; i < 6; i++) {
      const a = -1.6 + i * 0.5333;
      S.quad4(B, 'metal_painted', [a, 2.25, 1.25], [a + 0.5333, 2.25, 1.25], [a + 0.5333, 2.55, -0.9], [a, 2.55, -0.9], { col: i % 2 ? WHITE : c || P.red, double: true });
    }
    B.box('int_furn', -1.3, 0.95, -0.6, 1.3, 1.05, 0.6, { col: C.offwhite });
    for (const px of [-1.1, 0, 1.1]) chochin(ctx, px, 2.2, 1.15, 0.7);
    if (name) K.signBoard(ctx, 0, 2.05, 1.27, 1.9, 's', ctx.sign(name, ST.wood), { h: 0.38 });
    ctx.spot('stall', 0, 0, 1.6, PI);
  }
  B.pop();
}

/** truss(ctx, key, p0, p1, w, h, n, colour) — a lattice girder between two points (top + bottom chords, diagonals) */
export function truss(ctx, key, a, b, depth, n, c, w) {
  const B = ctx.B;
  const ww = w || 0.3;
  const up = [0, depth, 0];
  const a2 = S.vadd(a, up);
  const b2 = S.vadd(b, up);
  S.beam(B, key, a, b, ww, ww, { col: c });
  S.beam(B, key, a2, b2, ww, ww, { col: c });
  if (!ctx.detail) return;
  for (let i = 0; i < n; i++) {
    const p = S.vlerp(a, b, i / n);
    const q = S.vlerp(a2, b2, (i + 1) / n);
    S.beam(B, key, p, q, ww * 0.6, ww * 0.6, { col: c });
    if (i % 2 === 0) S.beam(B, key, S.vlerp(a, b, (i + 1) / n), S.vlerp(a2, b2, (i + 1) / n), ww * 0.6, ww * 0.6, { col: c });
  }
}

/** tree(ctx, x, y, z, s, kind) — simple stylised tree (cedar / round) for landmark grounds */
export function tree(ctx, x, y, z, s, kind) {
  const B = ctx.B;
  const k = s || 1;
  B.cyl('wood', x, y, z, 0.22 * k, 3.2 * k, { col: P.cedar, segs: 6 });
  if (kind === 'cedar') S.lathe(B, 'grass', x, y + 2.2 * k, z, [[1.7 * k, 0], [1.3 * k, 2.5 * k], [0.8 * k, 4.6 * k], [0, 6.8 * k]], { segs: 7, col: col(0x2e4a2a), flat: true, capBottom: true });
  else S.dome(B, 'grass', x, y + 2.4 * k, z, 2.2 * k, { segs: 8, rings: 4, col: col(0x3e6a2c), flat: true, phi: PI * 0.8 });
  B.collide(x - 0.3 * k, y, z - 0.3 * k, x + 0.3 * k, y + 3 * k, z + 0.3 * k);
}

