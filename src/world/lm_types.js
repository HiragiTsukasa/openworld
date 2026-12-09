// MUGEN CITY — landmarks stage 1: the service / shop / civic building generators.
//
// Every generator works in the lot frame (see lm_geom.js) through `ctx`:
//   ctx = {B (Builder), rec {poi, lot, type, w, d, y, yaw, seed, name, lotless}, rng (RNG),
//          detail (LOD0 true / LOD1 shells only), sign(text, style) → atlas uv rect,
//          facade(key) → bucket key, facadeTile(key, asObj) → tile metres,
//          out: {rooms, doors, shutters, panes, pumps, vehicles, lights, spots:{}}}
// Everything stays inside the lot rectangle (|x| ≤ w/2, |z| ≤ d/2); the street is at +z.

import { WHITE, col } from './lm_geom.js';
import * as K from './lm_kit.js';
import * as D from './lm_decor.js';

const C = K.C;
const PI = Math.PI;

// sign styles (fictional brands; colours as hex numbers)
const HI = { w: 512, h: 128 };
const ST = {
  konbini: { base: 'lightbox', bg: 0xfbfaf6, fg: 0x1f5fb8, accent: 0xf08a24, lit: true , w: 512, h: 128 },
  konbiniV: { base: 'vertical', bg: 0x1f5fb8, fg: 0xffffff, border: 0xf08a24, lit: true , w: 128, h: 512 },
  gun: { base: 'shop', bg: 0x2b2d31, fg: 0xf2c41d, border: 0x8d949a , w: 512, h: 128 },
  gunV: { base: 'vertical', bg: 0x2b2d31, fg: 0xf2c41d, border: 0x8d949a, lit: true , w: 128, h: 512 },
  cloth: { base: 'lightbox', bg: 0xffffff, fg: 0xff3d71, accent: 0xff3d71, lit: true , w: 512, h: 128 },
  bank: { base: 'shop', bg: 0xf4f1e8, fg: 0x1e6b4a, border: 0xc9a24a , w: 512, h: 128 },
  casino: { base: 'neon', w: 512, h: 160 },
  casino2: { base: 'lightbox', bg: 0x1a1418, fg: 0xd4af37, accent: 0xff3d71, lit: true , w: 512, h: 128 },
  hospital: { base: 'lightbox', bg: 0xffffff, fg: 0x1e8a4f, accent: 0x1e8a4f, lit: true , w: 512, h: 128 },
  er: { base: 'lightbox', bg: 0xc0392b, fg: 0xffffff, accent: 0xffffff, lit: true , w: 512, h: 128 },
  police: { base: 'lightbox', bg: 0x1d3b6e, fg: 0xffffff, accent: 0xffd23f, lit: true , w: 512, h: 128 },
  fire: { base: 'lightbox', bg: 0xc0392b, fg: 0xffffff, accent: 0xffffff, lit: true , w: 512, h: 128 },
  gas: { base: 'lightbox', bg: 0x1b55a8, fg: 0xffffff, accent: 0xffd23f, lit: true , w: 512, h: 128 },
  price: { base: 'lightbox', bg: 0x101418, fg: 0xffd23f, accent: 0x2de2e6, lit: true , w: 512, h: 128 },
  dealer: { base: 'lightbox', bg: 0xffffff, fg: 0x1d3b6e, accent: 0x2d9ad6, lit: true , w: 512, h: 128 },
  garage: { base: 'shop', bg: 0x2b2d31, fg: 0xff8a2d, border: 0xff8a2d , w: 512, h: 128 },
  paint: { base: 'lightbox', bg: 0xffffff, fg: 0x7a3e8e, accent: 0xff3d71, lit: true , w: 512, h: 128 },
  parking: { base: 'lightbox', bg: 0x1b55a8, fg: 0xffffff, accent: 0xffffff, lit: true , w: 512, h: 128 },
  info: { base: 'info', w: 512, h: 128 },
  taxi: { base: 'lightbox', bg: 0xffd23f, fg: 0x151517, accent: 0x151517, lit: true , w: 512, h: 128 },
  heli: { base: 'lightbox', bg: 0xf2c41d, fg: 0x111111, border: 0x111111 , w: 512, h: 128 },
};

/** building footprint helper: width / depth limits, front setback → {x0, x1, z0, z1} */
function footprint(rec, maxW, maxD, setFront, margin) {
  const m = margin !== undefined ? margin : 0.8;
  const bw = Math.max(4, Math.min(rec.w - 2 * m, maxW));
  const bd = Math.max(4, Math.min(rec.d - setFront - m, maxD));
  const z1 = rec.d * 0.5 - setFront;
  return { x0: -bw * 0.5, x1: bw * 0.5, z0: z1 - bd, z1, w: bw, d: bd };
}

/** apron(ctx, x0, z0, x1, z1, key, col) — ground slab 3 cm above the pad */
function apron(ctx, x0, z0, x1, z1, key, c, tile) {
  ctx.B.flat(key || 'asphalt', x0, z0, x1, z1, 0.03, { tile: tile || 4, col: c || WHITE });
}

const CIVIL_IDS = ['compact', 'sedan', 'kei_car', 'wagon', 'minivan', 'suv', 'kei_truck', 'van'];

/** a wheeled dumpster (1.7 × 1.1 × 1.2 m) with its collider */
function dumpster(ctx, x, z, c) {
  const B = ctx.B;
  B.boxC('metal_painted', x - 0.85, 0.12, z - 0.55, x + 0.85, 1.1, z + 0.55, { col: c || col(0x2f6b4a) });
  B.box('metal_painted', x - 0.9, 1.1, z - 0.6, x + 0.9, 1.2, z + 0.6, { col: C.charcoal });
  for (const sx of [-0.7, 0.7]) for (const sz of [-0.42, 0.42]) B.box('metal_painted', x + sx - 0.06, 0.03, z + sz - 0.06, x + sx + 0.06, 0.13, z + sz + 0.06, { col: C.black });
}

/** an outdoor AC condenser against a wall (fan grille towards `dir`) */
function condenser(ctx, x, z, dir) {
  const B = ctx.B;
  const dz = dir === 'n' ? -1 : 1;
  const z0 = Math.min(z, z + dz * 0.38);
  const z1 = Math.max(z, z + dz * 0.38);
  B.boxC('metal_painted', x - 0.45, 0.14, z0, x + 0.45, 0.84, z1, { col: C.offwhite });
  B.box('metal_painted', x - 0.4, 0.03, z0 + 0.04, x + 0.4, 0.14, z1 - 0.04, { col: C.darkgrey });
  B.cylZ('metal_painted', x - 0.1, 0.5, dz > 0 ? z1 : z0 - 0.02, dz > 0 ? z1 + 0.02 : z0, 0.27, { col: C.darkgrey, segs: 12 });
}

/**
 * site(ctx, f, o) — finishes the whole lot around the building footprint `f`: a paved slab over
 * the lot, a block wall along the back and the sides, staff parking behind / beside the
 * building where there is room (sometimes with a parked car), and a service corner (dumpster,
 * condensers, crates) at the back wall. o: {key, col, tile, wall: false, wallCol, yard: false}.
 */
function site(ctx, f, o) {
  const { B, rec, rng } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const q = o || {};
  B.flat(q.key || 'asphalt', -hw + 0.2, -hd + 0.2, hw - 0.2, hd - 0.2, 0.03, { tile: q.tile || 4, col: q.col || WHITE });
  if (!ctx.detail) return;
  const left = f.x0 + hw;
  const right = hw - f.x1;
  const rear = f.z0 + hd;
  const wc = q.wallCol || C.grey;
  const wh = 1.25;
  const zs = hd - 1.6;
  if (q.wall !== false) {
    if (rear > 1.0) B.boxC('concrete', -hw + 0.2, 0, -hd + 0.2, hw - 0.2, wh, -hd + 0.36, { col: wc, tile: 1.6 });
    if (left > 1.0) B.boxC('concrete', -hw + 0.2, 0, -hd + 0.36, -hw + 0.36, wh, zs, { col: wc, tile: 1.6 });
    if (right > 1.0) B.boxC('concrete', hw - 0.36, 0, -hd + 0.36, hw - 0.2, wh, zs, { col: wc, tile: 1.6 });
  }
  if (q.yard === false) return;
  let cars = 0;
  const park = (x, z, yaw) => {
    if (cars < 2 && rng.chance(0.3)) {
      cars++;
      ctx.out.vehicles.push({ ids: CIVIL_IDS, x, z, yaw, kind: 'parked' });
    }
  };
  // rear yard: bays nose-in to the back wall (when a side is wide enough to drive round)
  const drive = left >= 3.4 || right >= 3.4;
  if (rear >= 7 && drive) {
    const n = Math.min(14, Math.floor((rec.w - 2.6) / 2.6));
    const x0 = -n * 1.3;
    const za = -hd + 0.7;
    for (let i = 0; i <= n; i++) B.line('mark', x0 + i * 2.6, za, x0 + i * 2.6, za + 4.9, 0.045, 0.12, { col: C.white });
    for (let i = 0; i < n; i++) park(x0 + (i + 0.5) * 2.6, za + 2.7, PI);
    // more double rows across a deep yard
    for (let z = za + 4.9 + 6.5; z + 10.5 < f.z0 - 6.5; z += 16.5) {
      B.line('mark', x0, z + 5, x0 + n * 2.6, z + 5, 0.045, 0.12, { col: C.white });
      for (let i = 0; i <= n; i++) B.line('mark', x0 + i * 2.6, z, x0 + i * 2.6, z + 10, 0.045, 0.12, { col: C.white });
    }
    if (rear >= 14) {
      K.lampPost(ctx, -hw + 1.0, -hd + 1.0, 6.5, { dx: 1.1, dz: 1.1 });
      K.lampPost(ctx, hw - 1.0, -hd + 1.0, 6.5, { dx: -1.1, dz: 1.1 });
    }
  }
  // side yards beside the building: bays nose-in to the side walls
  const zb0 = Math.max(-hd + (rear >= 7 && drive ? 7.5 : 1.0), f.z0 - 2);
  const zb1 = f.z1 - 0.5;
  for (const side of [-1, 1]) {
    const free = side < 0 ? left : right;
    if (free < 8.6) continue;
    const xw = side * (hw - 0.7);
    const n = Math.min(10, Math.floor((zb1 - zb0) / 2.6));
    for (let i = 0; i <= n; i++) B.line('mark', xw, zb0 + i * 2.6, xw - side * 4.9, zb0 + i * 2.6, 0.045, 0.12, { col: C.white });
    for (let i = 0; i < n; i++) park(xw - side * 2.7, zb0 + (i + 0.5) * 2.6, side > 0 ? PI * 0.5 : -PI * 0.5);
  }
  // service corner at the back wall of the building
  if (rear >= 2.4) {
    const zw = f.z0 - 0.3;
    dumpster(ctx, f.x0 + 1.3, zw - 0.75, rng.chance(0.5) ? col(0x2f6b4a) : col(0x35506e));
    if (f.w > 9) dumpster(ctx, f.x0 + 3.2, zw - 0.75, C.darkgrey);
    condenser(ctx, f.x1 - 1.2, zw, 'n');
    if (f.w > 8) condenser(ctx, f.x1 - 2.3, zw, 'n');
    // crates
    const cx = f.x1 - 4.2;
    if (f.w > 11) {
      const cc = [col(0xd9a441), col(0x2f6fb0), col(0xc0392b)];
      for (let i = 0; i < 3; i++) B.box('metal_painted', cx - 0.3 - (i % 2) * 0.65, 0.03 + (i === 2 ? 0.32 : 0), zw - 0.5, cx + 0.3 - (i % 2) * 0.65, 0.35 + (i === 2 ? 0.32 : 0), zw - 0.05, { col: cc[i] });
      B.collide(cx - 0.95, 0.03, zw - 0.5, cx + 0.3, 0.67, zw - 0.05);
    }
  }
}

/** service bays painted on an apron facing the building (−z) */
function frontBays(ctx, x0, x1, z, n, len) {
  const pitch = (x1 - x0) / n;
  for (let i = 0; i <= n; i++) ctx.B.line('mark', x0 + i * pitch, z, x0 + i * pitch, z + len, 0.045, 0.12, { col: C.white });
  ctx.B.line('mark', x0, z, x1, z, 0.045, 0.12, { col: C.white });
}

/** a dark service door on a wall */
function backDoor(ctx, x, z, dir, c) {
  const B = ctx.B;
  if (dir === 'n') B.box('metal_painted', x - 0.5, 0.04, z - 0.04, x + 0.5, 2.1, z + 0.04, { col: c || C.charcoal, faces: 'n' });
  else if (dir === 'e') B.box('metal_painted', x - 0.04, 0.04, z - 0.5, x + 0.04, 2.1, z + 0.5, { col: c || C.charcoal, faces: 'e' });
  else B.box('metal_painted', x - 0.04, 0.04, z - 0.5, x + 0.04, 2.1, z + 0.5, { col: c || C.charcoal, faces: 'w' });
}

/** red emergency lamp over a door (police / fire) */
function redLamp(ctx, x, y, z) {
  ctx.B.box('metal_painted', x - 0.14, y, z - 0.14, x + 0.14, y + 0.08, z + 0.14, { col: C.charcoal });
  ctx.B.box('int_glow', x - 0.1, y + 0.08, z - 0.1, x + 0.1, y + 0.36, z + 0.1, { col: C.brightred, glow: 2.2 });
}

// ------------------------------------------------------------------------------------------------
// convenience store
// ------------------------------------------------------------------------------------------------

/** browse(ctx, x, z, yaw) — a spot where a customer stands looking at goods (lot frame, yaw 0 = +z) */
function browse(ctx, x, z, yaw) {
  const l = ctx.out.spots.browse || (ctx.out.spots.browse = []);
  l.push({ x, y: ctx.B.yOff, z, yaw, kind: 'browse' });
}

function* convenience_store(ctx) {
  const { B, rec, rng } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const setback = rec.d >= 20 ? 6.5 : rec.d >= 15 ? 4.2 : 1.2;
  const f = footprint(rec, 22, 13, setback);
  const H = 3.3;
  const roofY = 4.5;
  const wallCol = C.offwhite;
  yield;
  // apron + bays
  site(ctx, f, {});
  yield;
  if (setback >= 4) {
    if (ctx.detail) {
      const n = Math.max(2, Math.floor((f.w - 1) / 2.6));
      frontBays(ctx, -(n * 2.6) * 0.5, (n * 2.6) * 0.5, f.z1 + 0.6, n, Math.min(5, setback - 1.2));
      K.bollards(ctx, f.x0 + 1, f.x1 - 1, f.z1 + 0.5, Math.max(3, Math.floor(f.w / 4)), null, { soft: true });
      // a customer's car in one of the front bays
      if (rng.chance(0.55)) ctx.out.vehicles.push({ ids: CIVIL_IDS, x: -(n * 2.6) * 0.5 + (rng.int(n) + 0.5) * 2.6, z: f.z1 + 0.6 + Math.min(5, setback - 1.2) * 0.5, yaw: PI, kind: 'parked' });
    }
  }
  yield;
  // shell: tiled side / back walls + roof
  B.box('tiles', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, roofY, f.z1 - 0.2, { col: wallCol, tile: 2.5, faces: 'new' });
  B.flat('roof_flat', f.x0 - 0.3, f.z0 - 0.3, f.x1 + 0.3, f.z1 + 0.05, roofY, { tile: 3, col: C.grey });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, roofY + 0.02, f.z1 + 0.05);
  yield;
  // parapet lip
  B.box('metal_painted', f.x0 - 0.3, roofY, f.z0 - 0.3, f.x1 + 0.3, roofY + 0.3, f.z1 + 0.05, { col: C.steel, faces: 'nsew' });
  yield;
  // fascia band with brand stripes + sign
  K.fascia(ctx, f.x0 - 0.3, f.x1 + 0.3, H + 0.2, roofY, f.z1 + 0.15, { col: C.white, stripes: [C.blue, C.white, C.orange] });
  const name = rec.poi.name || 'コンビニ';
  const uv = ctx.sign(name.replace("コンビニ ", "").replace(/ [^ ]*店$/, ""), ST.konbini);
  K.signBoard(ctx, 0, (H + 0.2 + roofY) * 0.5, f.z1 + 0.25, Math.min(f.w * 0.6, 9), 's', uv, { h: Math.min(1.0, roofY - H - 0.4), depth: 0.1, backCol: C.white });
  if (ctx.detail) {
    const uv2 = ctx.sign('24時間営業', { base: 'lightbox', bg: 0xf08a24, fg: 0xffffff, lit: true });
    K.signBoard(ctx, f.x1 - 1.8, H + 0.7, f.z1 + 0.25, 2.6, 's', uv2, { h: 0.6, depth: 0.08, backCol: C.white });
    K.verticalSign(ctx, f.x1 + 0.45, 1.6, f.z1 - 1.2, 2.8, ctx.sign('コンビニ', ST.konbiniV));
    K.roofClutter(ctx, f.x0, f.x1, f.z0, f.z1, roofY, 2);
    backDoor(ctx, f.x0 + 2, f.z0 - 0.3, 'n');
    K.entranceLight(ctx, 0, H - 0.05, f.z1 + 0.5, 2.4);
  }
  if (!ctx.detail) {
    // LOD1: closed glass front as a dark band
    B.box('glass_far', f.x0, 0, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.charcoal, faces: 's' });
    return;
  }
  yield;
  // interior
  const r = { x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: H, door: { x: Math.min(f.x1 - 2.2, -f.w * 0.5 + f.w * 0.35), w: 1.9 }, glassFrom: 0, mullions: 2.0, lights: [Math.max(2, Math.round(f.w / 3)), 3], floorCol: C.floor, wallCol };
  K.room(ctx, r);
  yield;
  // counter near the door (left of it), clerk behind
  const cx = Math.max(f.x0 + 2.2, r.door.x - 3.2);
  K.counter(ctx, cx, f.z1 - 2.6, Math.min(3.4, r.door.x - 1.2 - f.x0), 's', { col: C.wood });
  yield;
  // hot snack case on the counter
  B.box('int_furn', cx - 1.2, 1.0, f.z1 - 2.9, cx - 0.3, 1.5, f.z1 - 2.3, { col: C.chrome });
  K.pane(ctx, cx - 0.75, 1.3, f.z1 - 2.3, 0.85, 0.45, 's', { col: C.white });
  yield;
  // fridge wall at the back
  K.fridgeWall(ctx, f.x0 + 0.4, f.x1 - 0.4, f.z0 + 0.3, 's', { bento: true });
  yield;
  // aisles
  const za = f.z0 + 1.9;
  const zb = f.z1 - 2.4;
  let x = f.x0 + 3.6;
  if (cx + 2.4 > x) x = cx + 2.6;
  while (x < f.x1 - 1.6) {
    K.shelfUnit(ctx, x, (za + zb) * 0.5, zb - za, 'z', { h: 1.55, levels: 4 });
    if (x + 2.3 < f.x1 - 1.6) browse(ctx, x + 1.15, za + 0.8 + ctx.rng.range(0, Math.max(0, zb - za - 1.6)), ctx.rng.chance(0.5) ? PI * 0.5 : -PI * 0.5);
    x += 2.3;
    yield;
  }
  browse(ctx, (f.x0 + f.x1) * 0.5 + ctx.rng.range(-1.5, 1.5), f.z0 + 1.75, PI);
  yield;
  // magazine rack along the front glass (right of the door)
  const mx0 = r.door.x + 1.5;
  if (f.x1 - 0.5 - mx0 > 2) K.shelfUnit(ctx, (mx0 + f.x1 - 0.5) * 0.5, f.z1 - 0.7, f.x1 - 0.5 - mx0, 'x', { h: 1.15, levels: 3, both: false, side: -1, depth: 0.5, goods: 'book' });
  yield;
  // poster by the door
  K.poster(ctx, r.door.x + 2.4, 2.4, f.z1 - 0.2, 1.4, 0.5, 'n', ctx.sign('おでん ¥120', { base: 'shop', bg: 0xffffff, fg: 0xc0392b }), 0);
  ctx.out.rooms[ctx.out.rooms.length - 1].name = rec.poi.name;
  ctx.out.rooms[ctx.out.rooms.length - 1].preset = 'clerk';
}

// ------------------------------------------------------------------------------------------------
// gun shop
// ------------------------------------------------------------------------------------------------

function gunRack(ctx, x0, x1, z, dir) {
  const B = ctx.B;
  const zb = dir === 's' ? z + 0.06 : z - 0.06;
  B.box('int_furn', x0, 0.9, Math.min(z, zb), x1, 2.4, Math.max(z, zb), { col: C.darkwood, faces: dir });
  // long guns: painted rack strips (one per ~2 m) a hand's width off the board
  const nseg = Math.max(1, Math.round((x1 - x0) / 2.0));
  const sl = (x1 - x0) / nseg;
  const zz = dir === 's' ? zb + 0.05 : zb - 0.05;
  for (let i = 0; i < nseg; i++) B.panel('int_print', x0 + (i + 0.5) * sl, 1.62, zz, sl - 0.02, 1.36, dir, { uvs: ctx.goods('rifles', ctx.rng.int(3)) });
  B.box('int_furn', x0, 1.0, Math.min(zz, zb), x1, 1.04, Math.max(zz, zb) + 0.04, { col: C.charcoal });
}

function* gun_shop(ctx) {
  const { B, rec } = ctx;
  const f = footprint(rec, 16, 12, rec.d >= 22 ? 2.5 : 1.2);
  const H = 3.1;
  const roofY = 4.2;
  const wallCol = C.charcoal;
  site(ctx, f, { key: 'concrete', col: C.concrete, tile: 2.5 });
  yield;
  B.box('brick', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, roofY, f.z1 - 0.2, { col: C.grey, tile: 2.2, faces: 'new' });
  B.flat('roof_flat', f.x0 - 0.3, f.z0 - 0.3, f.x1 + 0.3, f.z1 + 0.05, roofY, { tile: 3, col: C.darkgrey });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, roofY + 0.02, f.z1 + 0.05);
  B.box('metal_painted', f.x0 - 0.3, roofY, f.z0 - 0.3, f.x1 + 0.3, roofY + 0.25, f.z1 + 0.05, { col: C.charcoal, faces: 'nsew' });
  K.roofKit(ctx, f.x0 + 0.2, f.z0 + 0.2, f.x1 - 0.2, f.z1 - 1.0, roofY, { hut: false });
  K.fascia(ctx, f.x0 - 0.3, f.x1 + 0.3, H + 0.2, roofY, f.z1 + 0.15, { col: C.charcoal });
  const uv = ctx.sign(rec.poi.name || 'ガンショップ', ST.gun);
  K.signBoard(ctx, 0, (H + 0.2 + roofY) * 0.5, f.z1 + 0.25, Math.min(f.w * 0.7, 7), 's', uv, { h: Math.min(0.9, roofY - H - 0.4), depth: 0.1, backCol: C.black });
  if (!ctx.detail) {
    B.box('glass_far', f.x0, 0, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.black, faces: 's' });
    return;
  }
  K.verticalSign(ctx, f.x1 + 0.45, 1.4, f.z1 - 1.0, 2.6, ctx.sign('銃砲店', ST.gunV));
  K.roofClutter(ctx, f.x0, f.x1, f.z0, f.z1, roofY, 1);
  backDoor(ctx, f.x0 + 1.5, f.z0 - 0.3, 'n');
  yield;
  // front: wall with a barred window + door; decorative rolled shutter housing over the whole front
  const dx = Math.min(f.x1 - 1.6, f.x0 + f.w * 0.3);
  const win = { x0: dx + 1.5, x1: f.x1 - 0.8, y0: 0.9, y1: 2.5 };
  K.room(ctx, { x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: H, door: { x: dx, w: 1.6, h: 2.3 }, front: 'wall', windows: win.x1 - win.x0 > 1.2 ? [win] : null, wallCol, floorCol: col(0x8a7a66), lights: [2, 2], lightCol: C.warmwhite });
  yield;
  // bars over the window
  if (win.x1 - win.x0 > 1.2) for (let x = win.x0 + 0.2; x < win.x1; x += 0.3) B.box('metal_painted', x - 0.015, win.y0, f.z1 + 0.14, x + 0.015, win.y1, f.z1 + 0.17, { col: C.charcoal });
  K.shutter(ctx, (f.x0 + f.x1) * 0.5, f.z1 + 0.3, f.w - 0.4, H - 0.1, 's', { open: true, fixed: true, col: C.steel });
  K.entranceLight(ctx, dx, 2.5, f.z1 + 0.45, 1.8);
  yield;
  // interior: racks on the back wall, glass counter, ammo shelves
  gunRack(ctx, f.x0 + 0.5, f.x1 - 0.5, f.z0 + 0.02, 's');
  const cc = K.counter(ctx, 0, f.z0 + 2.6, Math.min(f.w - 2.5, 5), 's', { col: C.darkwood, topCol: C.charcoal, h: 1.0, depth: 0.8 });
  yield;
  // pistols under glass on the counter
  for (let i = 0; i < 5; i++) {
    const px = -1.6 + i * 0.75;
    if (Math.abs(px) > Math.min(f.w - 2.5, 5) * 0.5 - 0.3) continue;
    B.box('int_furn', px - 0.12, 1.05, f.z0 + 2.4, px + 0.12, 1.1, f.z0 + 2.75, { col: C.black });
  }
  K.pane(ctx, 0, 1.2, f.z0 + 2.95, Math.min(f.w - 2.5, 5), 0.3, 's', { col: C.white });
  yield;
  // side shelves with ammo boxes (olive / yellow palette)
  K.shelfUnit(ctx, f.x0 + 0.5, (f.z0 + 4.2 + f.z1 - 1.2) * 0.5, f.z1 - 1.2 - (f.z0 + 4.2), 'z', { h: 1.8, levels: 4, both: false, side: 1, depth: 0.5, goods: 'ammo' });
  K.shelfUnit(ctx, f.x1 - 0.5, (f.z0 + 4.2 + f.z1 - 1.2) * 0.5, f.z1 - 1.2 - (f.z0 + 4.2), 'z', { h: 1.8, levels: 4, both: false, side: -1, depth: 0.5, goods: 'ammo' });
  yield;
  // showcases on the shop floor either side of the centre aisle
  {
    const len = Math.min(3.2, f.w * 0.5 - 2.9);
    if (len >= 1.2) for (let z = f.z0 + 5.4; z < f.z1 - 2.4; z += 2.5) for (const sd of [-1, 1]) K.displayCase(ctx, sd * (1.2 + len * 0.5), z, len, 'x', { goods: 'arms', bed: col(0x7a8a5a) });
    if (len >= 1.2) for (let z = f.z0 + 5.4; z < f.z1 - 2.4; z += 2.5) browse(ctx, (ctx.rng.chance(0.5) ? -1 : 1) * (1.2 + len * 0.5), z + 0.95, PI);
  }
  yield;
  // target poster
  K.poster(ctx, f.x1 - 1.2, 1.9, f.z0 + 0.03, 0.9, 1.2, 's', ctx.sign('的', { base: 'shop', bg: 0xffffff, fg: 0xc0392b, border: 0x151517, w: 64, h: 64 }), 0);
  const room = ctx.out.rooms[ctx.out.rooms.length - 1];
  room.name = rec.poi.name;
  room.preset = 'clerk';
  void cc;
}

// ------------------------------------------------------------------------------------------------
// clothing shop
// ------------------------------------------------------------------------------------------------

function* clothing_shop(ctx) {
  const { B, rec, rng } = ctx;
  const f = footprint(rec, 22, 15, rec.d >= 22 ? 2.5 : 1.2);
  const H = 3.4;
  const roofY = 4.6;
  const accent = rng.chance(0.5) ? C.coral : rng.chance(0.5) ? C.navy : C.mint;
  site(ctx, f, { key: 'concrete', col: C.concrete, tile: 2.5 });
  yield;
  B.box('plaster', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, roofY, f.z1 - 0.2, { col: C.white, tile: 2.4, faces: 'new' });
  B.flat('roof_flat', f.x0 - 0.3, f.z0 - 0.3, f.x1 + 0.3, f.z1 + 0.05, roofY, { tile: 3, col: C.grey });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, roofY + 0.02, f.z1 + 0.05);
  B.box('metal_painted', f.x0 - 0.3, roofY, f.z0 - 0.3, f.x1 + 0.3, roofY + 0.25, f.z1 + 0.05, { col: C.white, faces: 'nsew' });
  K.roofKit(ctx, f.x0 + 0.2, f.z0 + 0.2, f.x1 - 0.2, f.z1 - 1.0, roofY, { hut: false });
  K.fascia(ctx, f.x0 - 0.3, f.x1 + 0.3, H + 0.2, roofY, f.z1 + 0.15, { col: C.white, stripes: [accent, C.white] });
  const uv = ctx.sign(rec.poi.name || 'ブティック', ST.cloth);
  K.signBoard(ctx, 0, (H + 0.2 + roofY) * 0.5, f.z1 + 0.25, Math.min(f.w * 0.65, 8), 's', uv, { h: Math.min(0.9, roofY - H - 0.4), depth: 0.1, backCol: C.white });
  if (!ctx.detail) {
    B.box('glass_far', f.x0, 0, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.charcoal, faces: 's' });
    return;
  }
  yield;
  // awning over the door
  const door = { x: 0, w: 1.8 };
  B.box('int_furn', -1.6, H - 0.4, f.z1, 1.6, H - 0.3, f.z1 + 1.1, { col: accent, faces: 'nsewtb' });
  B.collide(-1.6, H - 0.4, f.z1, 1.6, H - 0.3, f.z1 + 1.1);
  K.room(ctx, { x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: H, door, glassFrom: 0.25, mullions: 2.6, wallCol: C.white, floorCol: col(0xcfc3b4), lights: [3, 3] });
  K.entranceLight(ctx, 0, H - 0.45, f.z1 + 0.5, 1.6);
  yield;
  // window display: mannequins behind the glass on both sides of the door
  for (const side of [-1, 1]) {
    const n = Math.max(1, Math.floor((f.w * 0.5 - 1.6) / 1.3));
    for (let i = 0; i < n; i++) {
      const x = side * (1.6 + 0.7 + i * 1.3);
      if (Math.abs(x) > f.w * 0.5 - 0.6) continue;
      K.mannequin(ctx, x, f.z1 - 0.9, rng.range(-0.4, 0.4));
    }
  }
  yield;
  // racks along the side walls + a centre island
  const zr0 = f.z0 + 1.0;
  const zr1 = f.z1 - 2.6;
  K.clothesRack(ctx, f.x0 + 0.55, (zr0 + zr1) * 0.5, zr1 - zr0, 'z');
  K.clothesRack(ctx, f.x1 - 0.55, (zr0 + zr1) * 0.5, zr1 - zr0, 'z');
  if (f.w > 9) K.clothesRack(ctx, 0.9, (zr0 + 1 + zr1) * 0.5, zr1 - zr0 - 1, 'z');
  for (const zz of [zr0 + (zr1 - zr0) * 0.3, zr0 + (zr1 - zr0) * 0.7]) {
    browse(ctx, f.x0 + 1.35, zz, -PI * 0.5);
    browse(ctx, f.x1 - 1.35, zz, PI * 0.5);
  }
  yield;
  // folded clothes table
  const tx = f.w > 9 ? -1.8 : 0;
  B.boxC('int_furn', tx - 1.0, 0.04, (zr0 + zr1) * 0.5 - 0.6, tx + 1.0, 0.8, (zr0 + zr1) * 0.5 + 0.6, { col: C.darkwood });
  for (let i = 0; i < 6; i++) B.box('int_furn', tx - 0.9 + (i % 3) * 0.6, 0.8, (zr0 + zr1) * 0.5 - 0.5 + Math.floor(i / 3) * 0.55, tx - 0.4 + (i % 3) * 0.6, 0.98, (zr0 + zr1) * 0.5 - 0.05 + Math.floor(i / 3) * 0.55, { col: rng.pick(K.CLOTH_COLORS) });
  yield;
  // wide shops: more islands (racks / podiums with mannequins) either side
  for (let i = 0, x = 4.6; x < f.w * 0.5 - 2.2; x += 3.4, i++) {
    for (const sd of [-1, 1]) {
      const zc = (zr0 + 3.2 + zr1) * 0.5;
      if ((i + (sd > 0 ? 1 : 0)) % 2 === 0) K.clothesRack(ctx, sd * x, zc, zr1 - zr0 - 3.2, 'z');
      else {
        B.boxC('int_furn', sd * x - 0.9, 0.04, zc - 1.5, sd * x + 0.9, 0.42, zc + 1.5, { col: C.offwhite });
        const oy0 = B.oy;
        B.oy = oy0 + 0.38;
        K.mannequin(ctx, sd * x - 0.35, zc - 0.8, rng.range(-0.5, 0.5));
        K.mannequin(ctx, sd * x + 0.3, zc + 0.7, rng.range(2.6, 3.6));
        B.oy = oy0;
        K.shadeRing(ctx, sd * x - 0.9, zc - 1.5, sd * x + 0.9, zc + 1.5, 0.045, 0.35, 0.32);
      }
    }
    yield;
  }
  // fitting booths at the back + counter
  K.fittingBooth(ctx, f.x1 - 1.4, f.z0 + 0.9, { curtain: accent });
  if (f.w > 8) K.fittingBooth(ctx, f.x1 - 2.8, f.z0 + 0.9, { curtain: accent });
  K.counter(ctx, f.x0 + 2.0, f.z0 + 1.2, Math.min(3.0, f.w * 0.35), 's', { col: C.white, topCol: C.charcoal });
  K.poster(ctx, f.x0 + 2.0, 2.3, f.z0 + 0.03, 1.6, 0.55, 's', ctx.sign('新作入荷 SALE', { base: 'shop', bg: 0xffffff, fg: 0xff3d71 }), 0);
  const room = ctx.out.rooms[ctx.out.rooms.length - 1];
  room.name = rec.poi.name;
  room.preset = 'clerk';
}

// ------------------------------------------------------------------------------------------------
// bank
// ------------------------------------------------------------------------------------------------

function* bank(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const set = rec.d >= 16 ? 4.5 : 1.5;
  const f = footprint(rec, 28, 18, set);
  const H = 4.4;
  const top = H + 0.6 + 3.6 * 2 + 0.4;
  const stone = C.beige;
  yield;
  // forecourt + steps
  site(ctx, f, { key: 'concrete', col: C.concrete, tile: 2.5 });
  yield;
  if (set > 3) K.steps(ctx, f.x0 - 0.5, f.x1 + 0.5, f.z1 + 1.2, 2, 0.16, 0.4);
  yield;
  // ground floor shell (walls of the lobby are drawn by room()); upper storeys in office facade
  B.box('plaster', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, H + 0.6, f.z1 - 0.2, { col: stone, tile: 2.4, faces: 'new' });
  K.massing(ctx, { x0: f.x0 - 0.3, x1: f.x1 + 0.3, z0: f.z0 - 0.3, z1: f.z1 + 0.05, y0: H + 0.6, y1: top, fac: 'facade_office_2', col: WHITE, parapet: 0.7, parapetCol: stone, roofCol: C.grey });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, H + 0.62, f.z1 + 0.05);
  yield;
  // band between floors + sign
  B.box('plaster', f.x0 - 0.35, H + 0.1, f.z0 - 0.35, f.x1 + 0.35, H + 0.6, f.z1 + 0.1, { col: C.green, tile: 2.4, faces: 'nsew' });
  const uv = ctx.sign(rec.poi.name || 'ムゲン銀行', ST.bank);
  K.signBoard(ctx, 0, top - 1.0, f.z1 + 0.12, Math.min(f.w * 0.5, 10), 's', uv, { h: 1.3, depth: 0.15, backCol: C.green });
  yield;
  // portico columns in front of the glass
  if (ctx.detail || true) {
    const n = Math.max(2, Math.floor(f.w / 4.5));
    for (let i = 0; i < n; i++) {
      const x = f.x0 + 1.2 + ((i + 0.5) / n) * (f.w - 2.4);
      B.cyl('plaster', x, 0.32, f.z1 + 0.9, 0.3, H - 0.25, { col: stone, segs: 12, tile: 2 });
      B.collide(x - 0.32, 0, f.z1 + 0.58, x + 0.32, H + 0.1, f.z1 + 1.22);
    }
    B.box('plaster', f.x0 - 0.3, H - 0.1, f.z0 + f.d - 0.2, f.x1 + 0.3, H + 0.1, f.z1 + 1.3, { col: stone, tile: 2.4 });
    B.collide(f.x0 - 0.3, H - 0.1, f.z1 - 0.2, f.x1 + 0.3, H + 0.1, f.z1 + 1.3);
  }
  if (!ctx.detail) {
    B.box('glass_far', f.x0, 0.32, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.charcoal, faces: 's' });
    return;
  }
  yield;
  // plinth so the lobby floor is level with the steps
  B.box('concrete', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, 0.32, f.z1 + 1.3, { col: C.concrete, tile: 2 });
  B.collide(f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, 0.32, f.z1 + 1.3);
  yield;
  // lobby — raised by the plinth: build in a sub-frame by offsetting y through the builder
  const oy = ctx.B.oy;
  ctx.B.oy = oy + 0.32;
  K.room(ctx, { x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: H - 0.32, door: { x: 0, w: 2.2, h: 2.6 }, glassFrom: 0.5, mullions: 2.4, wallCol: C.cream, floorCol: C.marble, lights: [3, 3], frameCol: C.gold, dado: C.gold, dadoY: 1.1, dadoH: 0.08 });
  K.entranceLight(ctx, 0, H - 0.7, f.z1 + 0.5, 2.6);
  yield;
  // teller counters along the back with glass screens
  const nT = Math.max(2, Math.min(4, Math.floor((f.w - 4) / 3.2)));
  for (let i = 0; i < nT; i++) {
    const x = f.x0 + 2 + ((i + 0.5) / nT) * (f.w - 4);
    K.counter(ctx, x, f.z0 + 2.4, 2.4, 's', { col: C.darkwood, topCol: C.marble, h: 1.05, depth: 0.9 });
    K.pane(ctx, x, 1.65, f.z0 + 2.9, 2.3, 1.0, 's', { col: C.white });
    K.poster(ctx, x, 2.0, f.z0 + 0.03, 0.9, 0.3, 's', ctx.sign(String(i + 1) + '番窓口', { base: 'shop', bg: 0x1e6b4a, fg: 0xffffff }), 0.4);
  }
  yield;
  // vault door in the back wall (centre) — a thick steel disc on a frame
  const vx = f.x0 + 1.4;
  B.box('metal_painted', vx - 1.45, 0.04, f.z0 - 0.02, vx + 1.45, 2.9, f.z0 + 0.25, { col: C.steel });
  B.cylZ("metal_painted", vx, 1.45, f.z0 + 0.25, f.z0 + 0.6, 1.1, { col: C.chrome, segs: 24 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2;
    B.box('metal_painted', vx + Math.cos(a) * 0.55 - 0.06, 1.45 + Math.sin(a) * 0.55 - 0.06, f.z0 + 0.25, vx + Math.cos(a) * 0.55 + 0.06, 1.45 + Math.sin(a) * 0.55 + 0.06, f.z0 + 0.6, { col: C.chrome });
  }
  B.collide(vx - 1.45, 0.04, f.z0 - 0.02, vx + 1.45, 2.9, f.z0 + 0.6);
  yield;
  // ATM corner on the right side wall
  for (let i = 0; i < 3; i++) {
    const z = f.z1 - 1.6 - i * 1.1;
    if (z < f.z0 + 4) break;
    B.boxC('int_furn', f.x1 - 0.75, 0.04, z - 0.4, f.x1 - 0.02, 1.5, z + 0.4, { col: C.offwhite });
    B.panel('int_glow', f.x1 - 0.76, 1.2, z, 0.5, 0.35, 'w', { col: C.cyan, glow: 1 });
    browse(ctx, f.x1 - 1.35, z, PI * 0.5);
  }
  yield;
  // queue ropes towards the tellers, consultation desks on the left, planters
  if (f.d > 10) {
    const qz0 = f.z0 + 4.6;
    const qz1 = Math.min(f.z1 - 4.4, qz0 + 4.5);
    for (let z = qz0; z < qz1; z += 1.1) browse(ctx, 0, z, PI);
    for (const qx of [-1.3, 1.3]) {
      const pts = [];
      for (let z = qz0; z <= qz1 + 0.01; z += 1.5) pts.push([qx, z]);
      K.ropeLine(ctx, pts);
    }
  }
  if (f.w > 14) for (let z = f.z0 + 5.2; z < f.z1 - 5.5; z += 2.8) K.desk(ctx, f.x0 + 2.0, z, 'w', { top: C.darkwood, col: C.cream });
  K.planter(ctx, f.x0 + 0.75, f.z1 - 0.9);
  if (f.w > 12) K.planter(ctx, 3.4, f.z1 - 0.9);
  yield;
  // carpet runner door -> tellers, number display over the windows, ticket machine
  B.flat('int_furn', -1.0, f.z0 + 3.2, 1.0, f.z1 - 0.4, 0.045, { col: col(0x4a1420) });
  B.flat('int_furn', -1.08, f.z0 + 3.12, 1.08, f.z1 - 0.32, 0.043, { col: C.gold });
  D.wallScreen(ctx, 0, 2.75, f.z0, Math.min(2.4, f.w * 0.2), 's', { col: C.navy, glow: 0.9 });
  B.boxC('int_furn', 2.2, 0.04, f.z1 - 1.6, 2.7, 1.35, f.z1 - 1.2, { col: C.offwhite });
  B.panel('int_glow', 2.45, 1.1, f.z1 - 1.19, 0.34, 0.24, 's', { col: C.skyblue, glow: 1 });
  B.box('int_furn', 2.33, 0.9, f.z1 - 1.21, 2.57, 0.94, f.z1 - 1.17, { col: C.charcoal });
  // waiting chairs
  K.chairRow(ctx, f.x0 + 3.4, f.z1 - 3.0, 4, 'x', { col: C.green, facing: 'n' });
  if (f.w > 14) K.chairRow(ctx, f.x1 - 5.5, f.z1 - 3.0, 4, 'x', { col: C.green, facing: 'n' });
  ctx.B.oy = oy;
  const room = ctx.out.rooms[ctx.out.rooms.length - 1];
  room.y0 = 0.32;
  room.name = rec.poi.name;
  room.preset = 'business_f';
}

// ------------------------------------------------------------------------------------------------
// casino
// ------------------------------------------------------------------------------------------------

function slotMachine(ctx, x, z, dir) {
  const B = ctx.B;
  const c = ctx.rng.pick(K.PRODUCT_COLORS);
  const dz = dir === 's' ? 1 : -1;
  B.box('int_furn', x - 0.3, 0.04, z - 0.3, x + 0.3, 1.1, z + 0.3, { col: C.black });
  B.box('int_furn', x - 0.3, 1.1, z - 0.3, x + 0.3, 1.9, z + 0.3 - (dz > 0 ? 0.12 : 0), { col: c });
  const uv = ctx.goods('slots', ctx.rng.int(3));
  const q = ctx.rng.int(4);
  const du = (uv[2] - uv[0]) / 4;
  B.panel('int_screen', x, 1.5, z + dz * 0.31, 0.5, 0.5, dir, { uvs: [uv[0] + q * du, uv[1], uv[0] + (q + 1) * du, uv[3]], glow: 1.4 });
  B.box('int_glow', x - 0.3, 1.9, z - 0.3, x + 0.3, 2.05, z + 0.3, { col: c, glow: 1.6 });
  B.collide(x - 0.3, 0.04, z - 0.3, x + 0.3, 2.05, z + 0.3);
}

function* casino(ctx) {
  const { B, rec, rng } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const set = rec.d >= 14 ? 3.0 : 1.2;
  const f = footprint(rec, 26, 18, set);
  const H = 4.0;
  const top = H + 0.6 + 4.0;
  site(ctx, f, { key: 'concrete', col: C.darkgrey, tile: 2.5, wallCol: C.charcoal });
  yield;
  // red carpet to the door
  B.flat('metal_painted', -1.6, f.z1, 1.6, hd - 0.3, 0.05, { col: C.carpet });
  yield;
  // black box + gold trims
  B.box('plaster', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z1 - 0.2, { col: C.charcoal, tile: 2.4, faces: 'new' });
  B.box('plaster', f.x0 - 0.3, H + 0.3, f.z0 - 0.3, f.x1 + 0.3, top, f.z1 + 0.05, { col: C.charcoal, tile: 2.4, faces: 's' });
  B.flat('roof_flat', f.x0 - 0.3, f.z0 - 0.3, f.x1 + 0.3, f.z1 + 0.05, top, { tile: 3, col: C.darkgrey });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, top, f.z1 + 0.05);
  B.box('metal_painted', f.x0 - 0.35, top, f.z0 - 0.35, f.x1 + 0.35, top + 0.5, f.z1 + 0.1, { col: C.gold, faces: 'nsew' });
  K.roofKit(ctx, f.x0 + 0.3, f.z0 + 0.3, f.x1 - 0.3, f.z1 - 1.5, top, { tank: false });
  B.box('metal_painted', f.x0 - 0.35, H + 0.3, f.z0 - 0.35, f.x1 + 0.35, H + 0.6, f.z1 + 0.12, { col: C.gold, faces: 'nsew' });
  yield;
  // neon sign + marquee bulbs
  const uv = ctx.sign(rec.poi.name || 'カジノ', ST.casino);
  K.signBoard(ctx, 0, H + 2.6, f.z1 + 0.15, Math.min(f.w * 0.7, 12), 's', uv, { h: Math.min(2.4, (f.w * 0.7) / 3.2), depth: 0.12, backCol: C.black, glow: 2.4 });
  const nb = Math.floor((f.w + 0.6) / 0.6);
  for (let i = 0; i < nb; i++) {
    const x = f.x0 - 0.3 + 0.3 + i * 0.6;
    const bc = i % 2 ? C.coral : C.yellow;
    B.box('int_glow', x - 0.08, H + 0.38, f.z1 + 0.12, x + 0.08, H + 0.52, f.z1 + 0.26, { col: bc, glow: 2.0 });
    B.box('int_glow', x - 0.08, top + 0.18, f.z1 + 0.1, x + 0.08, top + 0.32, f.z1 + 0.24, { col: bc, glow: 2.0 });
  }
  if (!ctx.detail) {
    B.box('glass_far', f.x0, 0, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.black, faces: 's' });
    return;
  }
  yield;
  // entrance canopy
  K.canopy(ctx, { x0: -3.2, x1: 3.2, z0: f.z1 + 0.1, z1: Math.min(f.z1 + 3.6, hd - 0.6), y: 3.4, thick: 0.5, col: C.charcoal, bandCol: C.gold, underCol: C.coral, lit: true, cols: [[-2.9, Math.min(f.z1 + 3.2, hd - 1.0)], [2.9, Math.min(f.z1 + 3.2, hd - 1.0)]], colR: 0.14, colCol: C.gold });
  yield;
  // gaming floor
  K.room(ctx, { x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: H, door: { x: 0, w: 2.4, h: 2.6 }, glassFrom: 1.0, mullions: 3.0, wallCol: col(0x3a1f2a), floorCol: C.carpet, ceilCol: col(0x2a1a22), lights: [4, 3], lightCol: col(0xffb3c6), frameCol: C.gold });
  yield;
  // slots in rows
  const rows = Math.max(1, Math.floor((f.d - 6) / 3.2));
  for (let r = 0; r < rows; r++) {
    const z = f.z0 + 2.6 + r * 3.2;
    const n = Math.max(2, Math.floor((f.w - 6) / 0.9));
    for (let i = 0; i < n; i++) {
      const x = f.x0 + 3.2 + i * 0.9;
      if (x > f.x1 - 3.2) break;
      if (r < rows - 1) {
        // back-to-back pair, screens facing the aisles
        slotMachine(ctx, x, z, 'n');
        slotMachine(ctx, x, z + 0.75, 's');
        if (i % 3 === 1) browse(ctx, x, z - 0.8, PI);
        if (i % 3 === 2) browse(ctx, x, z + 1.55, 0);
      } else {
        slotMachine(ctx, x, z, 's');
        if (i % 3 === 0) browse(ctx, x, z + 0.8, PI);
      }
    }
  }
  yield;
  // card tables along the sides
  for (const side of [-1, 1]) {
    const x = side > 0 ? f.x1 - 1.9 : f.x0 + 1.9;
    for (let z = f.z0 + 2.4; z < f.z1 - 3.4; z += 3.2) {
      B.cyl('int_furn', x, 0.04, z, 0.3, 0.75, { col: C.darkwood, segs: 8 });
      B.cyl('int_furn', x, 0.79, z, 1.0, 0.08, { col: C.felt, segs: 16 });
      B.collide(x - 1.0, 0.04, z - 1.0, x + 1.0, 0.9, z + 1.0);
      for (let k = 0; k < 3; k++) {
        const a = -PI * 0.5 + (k - 1) * 0.9 + (side > 0 ? PI : 0);
        B.cyl('int_furn', x + Math.cos(a) * 1.4, 0.04, z + Math.sin(a) * 1.4, 0.22, 0.5, { col: C.carpet, segs: 8 });
      }
    }
  }
  yield;
  // neon strips along the walls under the ceiling
  for (const [y, c] of [[H - 0.35, C.neonpink], [H - 0.55, C.neoncyan]]) {
    B.box('int_glow', f.x0 + 0.02, y, f.z0 + 0.3, f.x0 + 0.08, y + 0.06, f.z1 - 0.6, { col: c, glow: 2.2, faces: 'e' });
    B.box('int_glow', f.x1 - 0.08, y, f.z0 + 0.3, f.x1 - 0.02, y + 0.06, f.z1 - 0.6, { col: c, glow: 2.2, faces: 'w' });
    B.box('int_glow', f.x0 + 0.3, y, f.z0 + 0.02, f.x1 - 0.3, y + 0.06, f.z0 + 0.08, { col: c, glow: 2.2, faces: 's' });
  }
  yield;
  // cashier counter near the entrance (right)
  K.counter(ctx, f.x1 - 3.0, f.z1 - 2.4, 2.6, 'w', { col: C.darkwood, topCol: C.gold });
  K.poster(ctx, f.x1 - 0.03, 2.6, f.z1 - 2.4, 1.6, 0.5, 'w', ctx.sign('両替所', ST.casino2), 1);
  const room = ctx.out.rooms[ctx.out.rooms.length - 1];
  room.name = rec.poi.name;
  room.preset = 'clerk';
}

// ------------------------------------------------------------------------------------------------
// hospital
// ------------------------------------------------------------------------------------------------

function* hospital(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const set = Math.max(6, Math.min(14, rec.d * 0.32));
  const f = footprint(rec, 56, 34, set, 2.0);
  const H = 4.2;
  const floors = rec.w * rec.d > 2500 ? 5 : 4;
  const top = H + 0.4 + floors * 3.6;
  site(ctx, f, {});
  yield;
  // main block: white tiled ground floor, office facade above, helipad on the roof
  B.box('tiles', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, H + 0.4, f.z1 - 0.2, { col: C.offwhite, tile: 2.5, faces: 'new' });
  const padR = Math.min(7, Math.min(f.w, f.d) * 0.3);
  const padX = f.x1 - padR - 2.5;
  const padZ = f.z0 + padR + 2.5;
  const padClear = { x0: padX - padR - 3, z0: padZ - padR - 3, x1: padX + padR + 3, z1: padZ + padR + 3 };
  K.massing(ctx, { x0: f.x0 - 0.3, x1: f.x1 + 0.3, z0: f.z0 - 0.3, z1: f.z1 + 0.05, y0: H + 0.4, y1: top, fac: 'facade_office_1', col: WHITE, parapet: 1.0, parapetCol: C.offwhite, roofCol: C.grey, roofKit: { avoid: padClear } });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, H + 0.42, f.z1 + 0.05);
  B.box('plaster', f.x0 - 0.35, H + 0.05, f.z0 - 0.35, f.x1 + 0.35, H + 0.4, f.z1 + 0.1, { col: C.mint, tile: 2.4, faces: 'nsew' });
  yield;
  // name sign on the top floor + green cross
  const uv = ctx.sign(rec.poi.name || '病院', ST.hospital);
  K.signBoard(ctx, 2.0, top - 1.6, f.z1 + 0.12, Math.min(f.w * 0.45, 12), 's', uv, { h: 1.6, depth: 0.15, backCol: C.offwhite });
  const cross = (x, y, z, s, dir) => {
    B.box('int_glow', x - s * 0.5, y - s * 0.16, z, x + s * 0.5, y + s * 0.16, z + 0.12, { col: C.green, glow: 1.5, faces: dir === 's' ? 'sewtb' : 'newtb' });
    B.box('int_glow', x - s * 0.16, y - s * 0.5, z, x + s * 0.16, y + s * 0.5, z + 0.12, { col: C.green, glow: 1.5, faces: dir === 's' ? 'sewtb' : 'newtb' });
  };
  cross(-Math.min(f.w * 0.3, 8) - 1.2, top - 1.6, f.z1 + 0.05, 1.8, 's');
  yield;
  // roof helipad
  B.box('concrete', padX - padR - 1, top, padZ - padR - 1, padX + padR + 1, top + 0.25, padZ + padR + 1, { col: C.darkgrey, tile: 3 });
  B.collide(padX - padR - 1, top, padZ - padR - 1, padX + padR + 1, top + 0.25, padZ + padR + 1);
  K.helipadMarking(ctx, padX, top + 0.26, padZ, padR, { lights: ctx.detail });
  ctx.out.spots.helipad = [{ x: padX, y: top + 0.25, z: padZ, yaw: 0, kind: 'helipad' }];
  yield;
  // ER canopy with red sign
  const cz1 = Math.min(f.z1 + 7, hd - 1.5);
  K.canopy(ctx, { x0: -6, x1: 6, z0: f.z1 + 0.1, z1: cz1, y: H + 0.4, thick: 0.8, col: C.offwhite, bandCol: C.mint, underCol: C.white, lit: true, cols: [[-5.5, cz1 - 0.6], [5.5, cz1 - 0.6]], colR: 0.3 });
  K.signBoard(ctx, 0, H + 0.8, cz1 + 0.02, 5, 's', ctx.sign('救急外来 24h', ST.er), { h: 0.75, depth: 0.1, backCol: C.red });
  if (!ctx.detail) {
    B.box('glass_far', f.x0, 0, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.charcoal, faces: 's' });
    return;
  }
  yield;
  // ambulance bay to the right of the canopy + parking bays left
  const bayX = Math.min(hw - 4, 9.5);
  K.bayLine(ctx, bayX, f.z1 + 4.5, 0, 7, 3.2, C.red);
  B.flat('mark', bayX - 1.5, f.z1 + 0.3, bayX + 1.5, f.z1 + 0.5, 0.045, { col: C.red });
  ctx.out.vehicles.push({ ids: ['ambulance'], x: bayX, z: f.z1 + 4.5, yaw: 0, kind: 'service' });
  if (hw > 14) {
    K.bayLine(ctx, bayX + 3.3, f.z1 + 4.5, 0, 7, 3.2, C.red);
    ctx.out.vehicles.push({ ids: ['ambulance'], x: bayX + 3.3, z: f.z1 + 4.5, yaw: 0, kind: 'service' });
  }
  const nb = Math.max(2, Math.floor((hw - 8) / 2.7));
  frontBays(ctx, -hw + 1.5, -hw + 1.5 + nb * 2.7, f.z1 + 0.6, nb, 5);
  K.lampPost(ctx, -hw + 2, f.z1 + 7.5, 7, { dx: 1.2 });
  K.lampPost(ctx, hw - 2, f.z1 + 7.5, 7, { dx: -1.2 });
  yield;
  // lobby: at most 28 × 14 m in the middle of the ground floor (the rest is wards behind tiles)
  const L = { x0: Math.max(f.x0, -14), x1: Math.min(f.x1, 14), z0: Math.max(f.z0, f.z1 - 14), z1: f.z1 };
  if (L.x0 > f.x0 + 0.5) {
    B.box('tiles', f.x0 - 0.3, 0, f.z1 - 0.5, L.x0 - 0.2, H + 0.4, f.z1 - 0.2, { col: C.offwhite, tile: 2.5, faces: 'sewn' });
    B.collide(f.x0 - 0.3, 0, f.z1 - 0.5, L.x0 - 0.2, H + 0.4, f.z1 - 0.2);
    B.box('tiles', L.x0 - 0.25, 0, f.z0 - 0.3, L.x0, H + 0.4, f.z1 - 0.2, { col: C.offwhite, tile: 2.5, faces: 'e' });
  }
  if (L.x1 < f.x1 - 0.5) {
    B.box('tiles', L.x1 + 0.2, 0, f.z1 - 0.5, f.x1 + 0.3, H + 0.4, f.z1 - 0.2, { col: C.offwhite, tile: 2.5, faces: 'sewn' });
    B.collide(L.x1 + 0.2, 0, f.z1 - 0.5, f.x1 + 0.3, H + 0.4, f.z1 - 0.2);
    B.box('tiles', L.x1, 0, f.z0 - 0.3, L.x1 + 0.25, H + 0.4, f.z1 - 0.2, { col: C.offwhite, tile: 2.5, faces: 'w' });
  }
  const pillars = [];
  if (L.x1 - L.x0 > 18) for (const px of [-6.5, 6.5]) pillars.push([px, (L.z0 + L.z1) * 0.5 - 1.0]);
  K.room(ctx, { x0: L.x0, x1: L.x1, z0: L.z0, z1: L.z1, h: H, door: { x: 0, w: 2.6, h: 2.8 }, glassFrom: 0.4, mullions: 2.6, wallCol: C.offwhite, floorCol: col(0xdfe6e2), lights: [4, 3], frameCol: C.steel, dado: C.mint, pillars });
  yield;
  // reception desk + chairs + signage
  const cw = Math.min(7, L.x1 - L.x0 - 6);
  K.counter(ctx, -1.5, L.z0 + 3.0, cw, 's', { col: C.wood, topCol: C.mint, h: 1.0, depth: 0.9 });
  K.poster(ctx, -1.5, 2.7, L.z0 + 0.03, Math.min(4.0, cw), 0.8, 's', ctx.sign('受付 / 会計', ST.hospital), 0.6);
  K.poster(ctx, L.x1 - 3, 2.7, L.z0 + 0.03, 3.0, 0.6, 's', ctx.sign('救急 →', ST.er), 0.6);
  K.poster(ctx, L.x0 + 3, 2.7, L.z0 + 0.03, 3.0, 0.6, 's', ctx.sign('← 病棟 / 薬局', ST.hospital), 0.4);
  yield;
  // waiting area: chair rows on both sides of the entrance aisle
  for (let i = 0; i < 3; i++) {
    const z = L.z1 - 3.4 - i * 2.0;
    if (z < L.z0 + 5.5) break;
    if (L.x1 > 8) K.chairRow(ctx, L.x1 - 6.5, z, 6, 'x', { col: C.mint, facing: i % 2 ? 's' : 'n' });
    if (L.x1 > 8 && i === 0) browse(ctx, L.x1 - 3.5, z + 1.0, PI);
    if (L.x0 < -8) K.chairRow(ctx, L.x0 + 2.0, z, 5, 'x', { col: C.mint, facing: i % 2 ? 's' : 'n' });
  }
  yield;
  // vending machines + planters by the side walls
  for (let i = 0; i < 2; i++) {
    const vz = L.z1 - 2.2 - i * 1.3;
    B.boxC('int_furn', L.x0 + 0.1, 0.04, vz - 0.55, L.x0 + 1.0, 1.85, vz + 0.55, { col: i ? C.red : C.blue });
    B.panel('int_glow', L.x0 + 1.01, 1.1, vz, 0.9, 1.2, 'e', { col: C.white, glow: 0.8 });
  }
  for (const px of [-3.2, 3.2]) {
    B.boxC('int_furn', px - 0.45, 0.04, L.z1 - 1.6, px + 0.45, 0.5, L.z1 - 0.7, { col: C.darkgrey });
    B.box('int_furn', px - 0.4, 0.5, L.z1 - 1.55, px + 0.4, 1.6, L.z1 - 0.75, { col: C.green });
  }
  // lobby columns, a gurney by the ER corridor, more plants
  if (L.x1 - L.x0 > 16) for (const px of [L.x0 * 0.5, L.x1 * 0.5]) {
    B.boxC('int_wall', px - 0.3, 0.04, (L.z0 + L.z1) * 0.5 + 0.7, px + 0.3, H, (L.z0 + L.z1) * 0.5 + 1.3, { col: C.offwhite, tile: 2.4 });
    K.shadeRing(ctx, px - 0.3, (L.z0 + L.z1) * 0.5 + 0.7, px + 0.3, (L.z0 + L.z1) * 0.5 + 1.3, 0.045, 0.4, 0.34);
  }
  {
    const gx = L.x1 - 2.6;
    const gz = L.z0 + 1.4;
    B.box('int_furn', gx - 1.0, 0.62, gz - 0.38, gx + 1.0, 0.8, gz + 0.38, { col: C.white, faces: 'nsewtb' });
    B.box('int_furn', gx + 0.55, 0.8, gz - 0.3, gx + 0.95, 0.9, gz + 0.3, { col: C.skyblue });
    for (const sx of [-0.9, 0.9]) for (const sz of [-0.32, 0.32]) B.box('int_furn', gx + sx - 0.025, 0.04, gz + sz - 0.025, gx + sx + 0.025, 0.62, gz + sz + 0.025, { col: C.chrome });
    B.collide(gx - 1.0, 0.04, gz - 0.38, gx + 1.0, 0.9, gz + 0.38);
    K.shadeRing(ctx, gx - 1.0, gz - 0.38, gx + 1.0, gz + 0.38, 0.045, 0.3, 0.26);
    K.planter(ctx, L.x0 + 0.7, L.z0 + 0.8);
    K.planter(ctx, L.x1 - 0.7, L.z1 - 0.8);
  }
  yield;
  // consulting-room doors, notice board, wall screen, hanging guide sign, bins, water cooler
  if (L.x1 - L.x0 > 13) {
    D.wallDoor(ctx, L.x0 + 1.9, L.z0, 's', { uv: ctx.sign('診察室 1', ST.hospital), col: C.mint });
    D.wallDoor(ctx, L.x1 - 5.4, L.z0, 's', { w: 1.5, uv: ctx.sign('処置室', ST.er), col: C.offwhite });
  }
  if (L.z1 - L.z0 > 9) {
    D.noticeBoard(ctx, L.x0, 1.55, L.z0 + 3.6, 2.2, 1.0, 'e');
    D.wallDoor(ctx, L.x1, L.z0 + 4.6, 'w', { uv: ctx.sign('薬局', ST.hospital), col: C.mint });
    D.wallScreen(ctx, L.x1, 2.2, L.z1 - 4.6, 1.5, 'w');
    D.wallDoor(ctx, L.x0, L.z0 + 6.4, 'e', { uv: ctx.sign('診察室 2', ST.hospital), col: C.mint });
  }
  D.hangingSign(ctx, 0, H - 0.6, L.z1 - 3.0, 2.6, 0.45, 's', ctx.sign('総合案内 ↑', ST.hospital), H);
  browse(ctx, -1.5 + 1.6, L.z0 + 4.6, PI);
  D.bin(ctx, L.x0 + 0.45, L.z1 - 4.5);
  D.waterCooler(ctx, L.x1 - 0.4, L.z1 - 2.6);
  if (L.x1 > 8) D.bench(ctx, L.x1 - 0.5, L.z0 + 7.4, 2.2, 'z', { col: C.mint });
  const room = ctx.out.rooms[ctx.out.rooms.length - 1];
  room.name = rec.poi.name;
  room.preset = 'medic';
}

// ------------------------------------------------------------------------------------------------
// police station
// ------------------------------------------------------------------------------------------------

function* police_station(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const big = rec.w * rec.d >= 600;
  const set = big ? Math.min(9, rec.d * 0.35) : 1.5;
  const f = footprint(rec, big ? 34 : 14, big ? 18 : 11, set);
  const H = 3.6;
  const floors = big ? 2 : 1;
  const top = H + 0.4 + floors * 3.4;
  site(ctx, f, {});
  yield;
  B.box('concrete', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, H + 0.4, f.z1 - 0.2, { col: C.grey, tile: 2.5, faces: 'new' });
  K.massing(ctx, { x0: f.x0 - 0.3, x1: f.x1 + 0.3, z0: f.z0 - 0.3, z1: f.z1 + 0.05, y0: H + 0.4, y1: top, fac: 'facade_office_3', col: WHITE, parapet: 0.7, parapetCol: C.grey, roofCol: C.grey });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, H + 0.42, f.z1 + 0.05);
  B.box('plaster', f.x0 - 0.35, H + 0.05, f.z0 - 0.35, f.x1 + 0.35, H + 0.4, f.z1 + 0.1, { col: C.navy, tile: 2.4, faces: 'nsew' });
  const uv = ctx.sign(rec.poi.name || '警察署', ST.police);
  K.signBoard(ctx, 0, big ? top - 1.2 : H + 0.22, f.z1 + 0.12, Math.min(f.w * 0.6, 10), 's', uv, { h: big ? 1.2 : 0.34, depth: 0.14, backCol: C.navy });
  if (!ctx.detail) {
    B.box('glass_far', f.x0, 0, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.charcoal, faces: 's' });
    return;
  }
  K.verticalSign(ctx, f.x1 + 0.45, 1.2, f.z1 - 1.0, 2.4, ctx.sign('警察', { base: 'vertical', bg: 0x1d3b6e, fg: 0xffffff, border: 0xffd23f, lit: true }));
  redLamp(ctx, 0, H - 0.2, f.z1 + 0.35);
  K.entranceLight(ctx, 0, H - 0.35, f.z1 + 0.5, 2.2);
  K.flagPole(ctx, f.x1 - 1.5, f.z1 + 1.2, 7, C.white);
  yield;
  // lobby: front desk, chairs, notice board
  K.room(ctx, { x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: H, door: { x: 0, w: 2.0, h: 2.4 }, glassFrom: 0.9, mullions: 2.4, wallCol: col(0xe4e7ea), floorCol: col(0xbfc3c6), lights: [3, 2], frameCol: C.navy, dado: C.navy });
  K.counter(ctx, -1.0, f.z0 + 2.2, Math.min(5, f.w - 3), 's', { col: C.navy, topCol: C.offwhite, h: 1.05, depth: 0.9 });
  K.pane(ctx, -1.0, 1.75, f.z0 + 2.7, Math.min(5, f.w - 3) - 0.1, 1.2, 's', { col: C.white });
  K.poster(ctx, f.x0 + 2.2, 2.3, f.z0 + 0.03, 2.4, 0.9, 's', ctx.sign('指名手配', { base: 'shop', bg: 0xf4f1e8, fg: 0x151517, border: 0xc0392b }), 0);
  K.chairRow(ctx, f.x1 - 2.4, f.z1 - 2.2, 3, 'x', { col: C.navy, facing: 'n' });
  yield;
  // holding cell on the left wall, duty desks on the right, plants
  if (f.d > 10.5 && f.w > 11) {
    const cz0 = f.z0 + 4.2;
    const cz1 = Math.min(f.z1 - 3.2, cz0 + 3.6);
    const cx1 = f.x0 + 2.7;
    K.bars(ctx, cx1, cz0, cx1, cz1, 2.3);
    K.bars(ctx, f.x0 + 0.05, cz0, cx1, cz0, 2.3);
    K.bars(ctx, f.x0 + 0.05, cz1, cx1, cz1, 2.3);
    B.box('int_furn', f.x0 + 0.1, 0.4, cz0 + 0.3, f.x0 + 0.65, 0.48, cz1 - 0.3, { col: C.steel, faces: 'nsewtb' });
    K.poster(ctx, f.x0 + 0.03, 2.55, (cz0 + cz1) * 0.5, 1.6, 0.4, 'e', ctx.sign('留置場', { base: 'shop', bg: 0x1d3b6e, fg: 0xffffff }), 0);
  }
  if (f.w > 16) for (let x = 5.2; x < f.x1 - 1.6; x += 2.4) for (let z = f.z0 + 5.6; z < f.z1 - 4.6; z += 2.6) K.desk(ctx, x, z, 'n', { top: C.offwhite, col: C.steel, chair: C.navy });
  K.planter(ctx, f.x1 - 0.7, f.z1 - 0.9);
  // notice board, interview-room door, screen, bench and bin
  if (f.d > 9) {
    D.noticeBoard(ctx, f.x1, 1.6, f.z1 - 4.6, 2.4, 1.0, 'w');
    D.wallScreen(ctx, f.x1, 2.3, f.z0 + 2.6, 1.3, 'w', { col: C.skyblue });
  }
  if (f.w > 11) D.wallDoor(ctx, f.x0 + 4.6, f.z0, 's', { uv: ctx.sign('取調室', ST.police), col: C.grey });
  D.bench(ctx, f.x0 + 2.2, f.z1 - 1.1, 2.4, 'x', { col: C.navy });
  D.bin(ctx, 1.9, f.z1 - 0.55, C.navy);
  yield;
  // holding corridor door at the back right
  backDoor(ctx, f.x1 - 1.2, f.z0 + 0.04, 's', C.steel);
  yield;
  // cruiser parking in front (left) + bays
  if (big) {
    const n = Math.min(3, Math.floor((hw - 3) / 3.0));
    for (let i = 0; i < n; i++) {
      const x = -hw + 2.2 + i * 3.0;
      K.bayLine(ctx, x, f.z1 + 3.6, 0, 5.6, 2.9, C.white);
      ctx.out.vehicles.push({ ids: i === 1 ? ['police_suv'] : ['police'], x, z: f.z1 + 3.6, yaw: 0, kind: 'service' });
    }
    K.bollards(ctx, -3.5, 3.5, f.z1 + 1.2, 4, C.navy);
    K.lampPost(ctx, hw - 2, f.z1 + 5, 6, { dx: -1 });
  }
  const room = ctx.out.rooms[ctx.out.rooms.length - 1];
  room.name = rec.poi.name;
  room.preset = 'police';
}

// ------------------------------------------------------------------------------------------------
// fire station
// ------------------------------------------------------------------------------------------------

function* fire_station(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const set = Math.min(10, Math.max(5, rec.d * 0.35));
  const f = footprint(rec, 30, 16, set);
  const bayH = 4.6;
  const top = bayH + 0.4 + 3.4;
  site(ctx, f, { key: 'concrete', col: C.concrete, tile: 3 });
  yield;
  // shell: cream walls, red trims
  B.box('tiles', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z1 - 0.2, { col: C.cream, tile: 2.5, faces: 'new' });
  B.collide(f.x0 - 0.3, 0, f.z0 - 0.3, f.x0, top, f.z1);
  B.collide(f.x1, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z1);
  B.collide(f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z0);
  B.flat('roof_flat', f.x0 - 0.3, f.z0 - 0.3, f.x1 + 0.3, f.z1 + 0.05, top, { tile: 3, col: C.darkgrey });
  B.collide(f.x0 - 0.3, bayH + 0.3, f.z0 - 0.3, f.x1 + 0.3, top + 0.02, f.z1 + 0.05);
  B.box('metal_painted', f.x0 - 0.3, top, f.z0 - 0.3, f.x1 + 0.3, top + 0.4, f.z1 + 0.05, { col: C.red, faces: 'nsew' });
  K.roofKit(ctx, f.x0 + 0.3, f.z0 + 0.3, f.x1 - 0.3, f.z1 - 1.0, top, { hut: false });
  yield;
  // upper floor front: office facade band
  K.facadeBox(ctx, ctx.facade('facade_office_4'), f.x0 - 0.3, bayH + 0.4, f.z1 - 0.25, f.x1 + 0.3, top, f.z1 + 0.05, ctx.facadeTile('facade_office_4', true), 's', WHITE);
  B.box('plaster', f.x0 - 0.35, bayH + 0.05, f.z0 - 0.35, f.x1 + 0.35, bayH + 0.4, f.z1 + 0.1, { col: C.red, tile: 2.4, faces: 'nsew' });
  yield;
  // hose tower at the left back corner
  B.box('tiles', f.x0 - 0.3, top, f.z0 - 0.3, f.x0 + 3.2, top + 5, f.z0 + 3.2, { col: C.cream, tile: 2.5 });
  B.collide(f.x0 - 0.3, top, f.z0 - 0.3, f.x0 + 3.2, top + 5, f.z0 + 3.2);
  B.box('metal_painted', f.x0 - 0.4, top + 5, f.z0 - 0.4, f.x0 + 3.3, top + 5.3, f.z0 + 3.3, { col: C.red });
  const uv = ctx.sign(rec.poi.name || '消防署', ST.fire);
  K.signBoard(ctx, 0, top - 1.0, f.z1 + 0.12, Math.min(f.w * 0.6, 9), 's', uv, { h: 1.1, depth: 0.14, backCol: C.red });
  yield;
  // bays: n openings in the front wall; red shutter housings (rolled open), trucks inside
  const n = Math.max(1, Math.min(3, Math.floor((f.w - 1.5) / 5.2)));
  const bw = 4.4;
  const pitch = (f.w - 1.0) / n;
  const ops = [];
  for (let i = 0; i < n; i++) {
    const x = f.x0 + 0.5 + (i + 0.5) * pitch;
    ops.push({ x0: x - bw * 0.5, x1: x + bw * 0.5, y0: 0, y1: bayH - 0.2 });
  }
  B.wall('tiles', f.x0 - 0.3, f.x1 + 0.3, 0, bayH + 0.05, f.z1 - 0.1, 0.3, { col: C.cream, tile: 2.5, openings: ops });
  K.frontColliders(B, f.x0 - 0.3, f.x1 + 0.3, 0, bayH + 0.05, f.z1 - 0.1, 0.3, ops);
  for (let i = 0; i < n; i++) {
    const x = (ops[i].x0 + ops[i].x1) * 0.5;
    K.shutter(ctx, x, f.z1 + 0.05, bw, bayH - 0.2, 's', { open: true, fixed: true, col: C.red, frameCol: C.red });
    B.box('metal_painted', ops[i].x0 - 0.1, bayH - 0.2, f.z1 - 0.3, ops[i].x1 + 0.1, bayH + 0.05, f.z1 + 0.05, { col: C.red });
    if (ctx.detail) {
      ctx.out.vehicles.push({ ids: ['fire_truck'], x, z: (f.z0 + f.z1) * 0.5 + 0.5, yaw: 0, kind: 'service' });
      B.line('mark', x - bw * 0.5 + 0.3, f.z1, x - bw * 0.5 + 0.3, f.z1 + 4, 0.045, 0.12, { col: C.yellow });
      B.line('mark', x + bw * 0.5 - 0.3, f.z1, x + bw * 0.5 - 0.3, f.z1 + 4, 0.045, 0.12, { col: C.yellow });
      // the lit bay throws light onto the apron; a flood light above each door
      K.lightSpill(ctx, ops[i].x0 + 0.2, ops[i].x1 - 0.2, f.z1 + 0.15, 6, C.warmwhite, 0.5);
      K.entranceLight(ctx, x, bayH + 0.12, f.z1 + 0.4, 2.2);
    }
  }
  ctx.out.spots.bay = ops.map((o) => ({ x: (o.x0 + o.x1) * 0.5, z: (f.z0 + f.z1) * 0.5, yaw: PI, kind: 'bay' }));
  if (!ctx.detail) return;
  yield;
  // bay interior: concrete floor, lights, gear lockers along the back, ceiling
  B.flat('int_floor', f.x0, f.z0, f.x1, f.z1, 0.04, { tile: 1.6, col: col(0xa8a49c) });
  B.ceiling('int_wall', f.x0, f.z0, f.x1, f.z1, bayH + 0.05, { tile: 2.4, col: C.offwhite });
  B.box('int_wall', f.x0, 0, f.z0, f.x1, bayH + 0.05, f.z0 + 0.05, { col: C.cream, tile: 2.4, faces: 's' });
  B.box('int_wall', f.x0, 0, f.z0, f.x0 + 0.05, bayH + 0.05, f.z1, { col: C.cream, tile: 2.4, faces: 'e' });
  B.box('int_wall', f.x1 - 0.05, 0, f.z0, f.x1, bayH + 0.05, f.z1, { col: C.cream, tile: 2.4, faces: 'w' });
  for (let i = 0; i < n; i++) {
    const x = (ops[i].x0 + ops[i].x1) * 0.5;
    B.ceiling('int_glow', x - 1.2, f.z0 + 2, x + 1.2, f.z0 + 2.4, bayH, { col: C.lamp });
    B.ceiling('int_glow', x - 1.2, f.z1 - 3, x + 1.2, f.z1 - 2.6, bayH, { col: C.lamp });
  }
  for (let x = f.x0 + 0.6; x < f.x1 - 0.6; x += 0.7) {
    B.box('int_furn', x, 0.04, f.z0 + 0.05, x + 0.6, 2.0, f.z0 + 0.6, { col: C.red });
    B.box('int_furn', x + 0.05, 0.1, f.z0 + 0.61, x + 0.55, 1.95, f.z0 + 0.64, { col: C.charcoal, faces: 's' });
  }
  B.collide(f.x0 + 0.6, 0.04, f.z0 + 0.05, f.x1 - 0.6, 2.0, f.z0 + 0.64);
  redLamp(ctx, f.x1 - 1.0, bayH - 0.1, f.z1 + 0.3);
  ctx.out.rooms.push({ x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: bayH, door: null, name: rec.poi.name, preset: 'firefighter', open: true });
  K.lampPost(ctx, hw - 1.5, f.z1 + 3, 6, { dx: -1 });
}

// ------------------------------------------------------------------------------------------------
// gas station
// ------------------------------------------------------------------------------------------------

function pump(ctx, x, z) {
  const B = ctx.B;
  const bucket = B.bucket('metal_painted');
  const first = bucket.nv;
  // island kerb
  B.box('concrete', x - 0.6, 0.03, z - 2.0, x + 0.6, 0.18, z + 2.0, { col: C.concrete, tile: 2 });
  B.collide(x - 0.6, 0, z - 2.0, x + 0.6, 0.18, z + 2.0);
  // pump body (white) with blue top and two displays
  B.box('metal_painted', x - 0.45, 0.18, z - 0.5, x + 0.45, 1.75, z + 0.5, { col: C.offwhite });
  B.box('metal_painted', x - 0.47, 1.75, z - 0.52, x + 0.47, 2.0, z + 0.52, { col: C.blue });
  B.box('metal_painted', x - 0.3, 1.1, z - 0.52, x + 0.3, 1.6, z - 0.5, { col: C.charcoal, faces: 'n' });
  B.box('metal_painted', x - 0.3, 1.1, z + 0.5, x + 0.3, 1.6, z + 0.52, { col: C.charcoal, faces: 's' });
  // nozzles + hoses
  for (const sx of [-1, 1]) {
    B.box('metal_painted', x + sx * 0.46, 0.9, z - 0.25, x + sx * 0.56, 1.05, z + 0.25, { col: C.charcoal });
    B.box('metal_painted', x + sx * 0.5, 0.5, z - 0.05, x + sx * 0.55, 1.75, z + 0.05, { col: C.black });
  }
  const count = bucket.nv - first;
  const glow = B.bucket('int_glow');
  const g0 = glow.nv;
  B.panel('int_glow', x, 1.35, z - 0.53, 0.5, 0.3, 'n', { col: C.cyan, glow: 0.9 });
  B.panel('int_glow', x, 1.35, z + 0.53, 0.5, 0.3, 's', { col: C.cyan, glow: 0.9 });
  const spec = B.collide(x - 0.47, 0.18, z - 0.52, x + 0.47, 2.0, z + 0.52, { pump: ctx.out.pumps.length });
  ctx.out.pumps.push({ x, y: 1.0, z, first, count, glowFirst: g0, glowCount: glow.nv - g0, spec, broken: false, id: ctx.out.pumps.length });
}

function* gas_station(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  apron(ctx, -hw + 0.2, -hd + 0.2, hw - 0.2, hd - 0.2);
  yield;
  // canopy near the front
  const cw = Math.min(rec.w - 3, 24);
  const cd = Math.min(Math.max(8, rec.d * 0.42), 13);
  const cz1 = hd - 2.6;
  const cz0 = cz1 - cd;
  const cy = 5.0;
  const nIsl = Math.max(1, Math.min(4, Math.floor(cw / 6.5)));
  const cols = [];
  const islands = [];
  for (let i = 0; i < nIsl; i++) {
    const x = -cw * 0.5 + ((i + 0.5) / nIsl) * cw;
    islands.push(x);
    cols.push([x, cz0 + 1.2], [x, cz1 - 1.2]);
  }
  K.canopy(ctx, { x0: -cw * 0.5, x1: cw * 0.5, z0: cz0, z1: cz1, y: cy, thick: 1.1, col: C.offwhite, bandCol: C.blue, underCol: C.white, lit: true, cols, colR: 0.3, colCol: C.offwhite });
  yield;
  // yellow stripe on the band + brand sign on the canopy face
  B.box('metal_painted', -cw * 0.5 - 0.03, cy + 0.33 + 1.1 * 0.45, cz0 - 0.03, cw * 0.5 + 0.03, cy + 0.33 + 1.1 * 0.45 + 0.16, cz1 + 0.03, { col: C.yellow, faces: 'nsew' });
  const brand = (rec.poi.name || 'ムゲン石油').split(' ')[0];
  K.signBoard(ctx, 0, cy + 0.55, cz1 + 0.04, Math.min(cw * 0.4, 6), 's', ctx.sign(brand, ST.gas), { h: 0.9, depth: 0.08, backCol: C.blue });
  yield;
  // kiosk at the back
  const kw = Math.min(rec.w - 3, 14);
  const kd = Math.min(Math.max(5, cz0 - 2.5 - (-hd + 1.0)), 9);
  const k = { x0: -kw * 0.5, x1: kw * 0.5, z1: cz0 - 2.5, z0: cz0 - 2.5 - kd };
  const H = 3.2;
  const roofY = 4.1;
  if (kd >= 4) {
    B.box('tiles', k.x0 - 0.3, 0, k.z0 - 0.3, k.x1 + 0.3, roofY, k.z1 - 0.2, { col: C.offwhite, tile: 2.5, faces: 'new' });
    B.flat('roof_flat', k.x0 - 0.3, k.z0 - 0.3, k.x1 + 0.3, k.z1 + 0.05, roofY, { tile: 3, col: C.grey });
    B.collide(k.x0 - 0.3, H + 0.25, k.z0 - 0.3, k.x1 + 0.3, roofY + 0.02, k.z1 + 0.05);
    K.fascia(ctx, k.x0 - 0.3, k.x1 + 0.3, H + 0.2, roofY, k.z1 + 0.15, { col: C.white, stripes: [C.blue, C.yellow] });
    K.signBoard(ctx, 0, (H + 0.2 + roofY) * 0.5, k.z1 + 0.25, Math.min(kw * 0.6, 6), 's', ctx.sign('ショップ・洗車', ST.gas), { h: Math.min(0.75, roofY - H - 0.4), depth: 0.1, backCol: C.white });
  }
  yield;
  // price pylon at the front corner
  const px = Math.min(hw - 1.5, cw * 0.5 + 1.0);
  K.pylon(ctx, -px, hd - 1.6, 7.5, ctx.sign(brand, ST.gas), { w: 2.6, sub: ctx.sign('レギュラー ¥168\nハイオク ¥179', ST.price) });
  if (!ctx.detail) {
    for (const x of islands) B.box('metal_painted', x - 0.45, 0.18, cz0 + cd * 0.5 - 0.5, x + 0.45, 2.0, cz0 + cd * 0.5 + 0.5, { col: C.offwhite });
    if (kd >= 4) B.box('glass_far', k.x0, 0, k.z1 - 0.1, k.x1, H, k.z1 + 0.02, { col: C.charcoal, faces: 's' });
    return;
  }
  yield;
  // pumps (two per island when the canopy is deep)
  const pumpSpots = [];
  for (const x of islands) {
    if (cd >= 11) {
      pump(ctx, x, cz0 + cd * 0.5 - 2.4);
      pump(ctx, x, cz0 + cd * 0.5 + 2.4);
    } else pump(ctx, x, cz0 + cd * 0.5);
    for (const sx of [-1, 1]) pumpSpots.push({ x: x + sx * 2.2, z: cz0 + cd * 0.5, yaw: sx > 0 ? 0 : PI, kind: 'pump' });
    // lane lines beside the islands
    B.line('mark', x - 3.1, cz0 - 1, x - 3.1, cz1 + 1, 0.045, 0.12, { col: C.white });
    B.line('mark', x + 3.1, cz0 - 1, x + 3.1, cz1 + 1, 0.045, 0.12, { col: C.white });
  }
  ctx.out.spots.pump = pumpSpots;
  yield;
  // entry / exit arrows
  B.line('mark', -cw * 0.5 + 1.5, hd - 0.6, -cw * 0.5 + 1.5, hd - 2.4, 0.045, 0.25, { col: C.white });
  B.line('mark', cw * 0.5 - 1.5, hd - 2.4, cw * 0.5 - 1.5, hd - 0.6, 0.045, 0.25, { col: C.white });
  yield;
  // air / water post + vending alcove
  B.boxC('metal_painted', cw * 0.5 - 0.8, 0.03, cz0 - 1.4, cw * 0.5 - 0.3, 1.3, cz0 - 0.9, { col: C.blue });
  if (kd >= 4) {
    K.room(ctx, { x0: k.x0, x1: k.x1, z0: k.z0, z1: k.z1, h: H, door: { x: -1.5, w: 1.8 }, glassFrom: 0.6, mullions: 2.0, wallCol: C.offwhite, floorCol: C.floor, lights: [3, 2] });
    K.counter(ctx, Math.max(k.x0 + 2.0, -1.5 - 2.9), k.z1 - 2.4, Math.min(3.0, kw * 0.35), 's', { col: C.wood });
    if (kd >= 6) {
      K.fridgeWall(ctx, k.x0 + 0.4, Math.min(k.x1 - 0.4, k.x0 + 6), k.z0 + 0.3, 's');
      K.shelfUnit(ctx, 1.4, (k.z0 + 1.8 + k.z1 - 2.2) * 0.5, k.z1 - 2.2 - (k.z0 + 1.8), 'z', { h: 1.5, levels: 3 });
    } else {
      // shallow kiosk: drinks fridge on the back wall right of the door line, snacks shelf by it
      const fx0 = Math.max(k.x0 + 0.4, -0.4);
      const fx1 = Math.min(k.x1 - 1.1, fx0 + 4.2);
      if (fx1 - fx0 > 1.4) {
        K.fridgeWall(ctx, fx0, fx1, k.z0 + 0.3, 's');
        browse(ctx, (fx0 + fx1) * 0.5, k.z0 + 1.75, PI);
      }
      const sx1 = Math.min(-0.6, k.x1 - 1.0);
      if (sx1 - (k.x0 + 0.5) > 1.2) K.shelfUnit(ctx, (k.x0 + 0.5 + sx1) * 0.5, k.z0 + 0.35, sx1 - (k.x0 + 0.5), 'x', { h: 1.5, levels: 4, both: false, side: 1, depth: 0.45, goods: ['cup', 'snack', 'box', 'snack'] });
    }
    K.poster(ctx, Math.max(k.x0 + 1.6, -4.4), 2.45, k.z0 + 0.04, 2.2, 0.55, 's', ctx.sign('洗車 ¥800〜', ST.price), 0.5);
    K.shelfUnit(ctx, k.x1 - 0.5, (k.z0 + 1.5 + k.z1 - 1.2) * 0.5, k.z1 - 1.2 - (k.z0 + 1.5), 'z', { h: 1.6, levels: 4, both: false, side: -1, depth: 0.5, goods: 'oil' });
    K.entranceLight(ctx, -1.5, H - 0.05, k.z1 + 0.5, 2.2);
    const room = ctx.out.rooms[ctx.out.rooms.length - 1];
    room.name = rec.poi.name;
    room.preset = 'clerk';
  }
}

// ------------------------------------------------------------------------------------------------
// car dealer
// ------------------------------------------------------------------------------------------------

const DEALER_IDS = ['sports', 'sedan', 'suv', 'supercar', 'compact', 'wagon', 'muscle', 'minivan', 'kei_car', 'pickup'];

function* car_dealer(ctx) {
  const { B, rec, rng } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const set = Math.min(8, Math.max(2, rec.d * 0.3));
  const f = footprint(rec, 28, 18, set);
  const H = 4.6;
  const top = H + 0.3 + 3.6;
  site(ctx, f, { key: 'concrete', col: C.concrete, tile: 3 });
  yield;
  // white steel frame box: glass showroom below, glass facade above
  B.box('metal_painted', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z1 - 0.2, { col: C.offwhite, faces: 'new' });
  B.collide(f.x0 - 0.3, 0, f.z0 - 0.3, f.x0, top, f.z1);
  B.collide(f.x1, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z1);
  B.collide(f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z0);
  K.massing(ctx, { x0: f.x0 - 0.3, x1: f.x1 + 0.3, z0: f.z0 - 0.3, z1: f.z1 + 0.05, y0: H + 0.3, y1: top, fac: 'facade_glass_1', col: WHITE, parapet: 0.5, parapetCol: C.offwhite, roofCol: C.grey });
  B.collide(f.x0 - 0.3, H + 0.25, f.z0 - 0.3, f.x1 + 0.3, H + 0.32, f.z1 + 0.05);
  B.box('metal_painted', f.x0 - 0.35, H, f.z0 - 0.35, f.x1 + 0.35, H + 0.3, f.z1 + 0.1, { col: C.skyblue, faces: 'nsew' });
  const uv = ctx.sign(rec.poi.name || 'モータース', ST.dealer);
  K.signBoard(ctx, 0, top - 1.1, f.z1 + 0.12, Math.min(f.w * 0.5, 10), 's', uv, { h: 1.2, depth: 0.14, backCol: C.offwhite });
  K.pylon(ctx, Math.min(hw - 1.6, f.x1 + 0.5), hd - 1.8, 8, uv, { w: 3.2, poleR: 0.22, poleCol: C.offwhite, backCol: C.navy });
  if (!ctx.detail) {
    B.box('glass_far', f.x0, 0, f.z1 - 0.1, f.x1, H, f.z1 + 0.02, { col: C.skyblue, faces: 's' });
    return;
  }
  yield;
  // showroom (door offset right; wide glass bays so the cars show)
  K.room(ctx, { x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: H, door: { x: f.x1 - 3.0, w: 2.2, h: 2.6 }, glassFrom: 0.15, mullions: 3.2, wallCol: C.white, floorCol: col(0xe6e8ea), lights: [4, 3], frameCol: C.offwhite, floorKey: 'int_floor', dado: C.skyblue, dadoY: 2.2, dadoH: 0.3 });
  yield;
  // display cars on turn plates
  const n = Math.max(1, Math.min(3, Math.floor((f.w - 5) / 5)));
  const ids = DEALER_IDS.slice();
  for (let i = 0; i < n; i++) {
    const x = f.x0 + 2.5 + ((i + 0.5) / n) * (f.w - 8);
    const z = (f.z0 + f.z1) * 0.5 + 0.5;
    B.cyl('int_furn', x, 0.04, z, 2.6, 0.08, { col: C.chrome, segs: 24 });
    const pick = ids.splice(rng.int(ids.length), 1)[0];
    ctx.out.vehicles.push({ ids: [pick], x, z, yaw: rng.range(-0.5, 0.5), kind: 'display', y: 0.12 });
    if (i === 0) browse(ctx, x + 1.2, z + 3.0, PI + 0.4);
  }
  yield;
  // sales desk + chairs + poster
  K.counter(ctx, f.x1 - 3.0, f.z0 + 2.2, 3.4, 's', { col: C.white, topCol: C.skyblue, h: 0.8, depth: 0.9 });
  K.chairRow(ctx, f.x1 - 3.0, f.z0 + 4.0, 3, 'x', { col: C.navy, facing: 'n' });
  if (f.d > 11) for (let x = f.x0 + 2.2; x < f.x1 - 7.5; x += 3.6) K.desk(ctx, x, f.z0 + 1.7, 'n', { top: C.white, col: C.skyblue, chair: C.navy });
  K.planter(ctx, f.x0 + 0.8, f.z1 - 0.9, { pot: C.white });
  K.planter(ctx, f.x1 - 0.8, f.z0 + 0.8, { pot: C.white });
  K.poster(ctx, f.x0 + 4, 2.8, f.z0 + 0.03, 4, 1.2, 's', ctx.sign('新型 ' + (rec.poi.name || '').split(' ')[0], ST.dealer), 0.4);
  if (f.d > 9) D.wallScreen(ctx, f.x0, 2.3, (f.z0 + f.z1) * 0.5, 2.4, 'e');
  if (f.w > 15) D.wallDoor(ctx, f.x1 - 6.4, f.z0, 's', { uv: ctx.sign('商談室', ST.dealer), col: C.white });
  D.bin(ctx, f.x1 - 0.5, f.z1 - 2.2, C.white);
  yield;
  // outdoor display spots on the apron
  const m = Math.min(3, Math.floor((hw * 2 - 4) / 3.2));
  for (let i = 0; i < m; i++) {
    const x = -hw + 2.5 + i * 3.2;
    if (x > hw - 2.5) break;
    K.bayLine(ctx, x, f.z1 + Math.min(3.5, set * 0.5), 0, 5.4, 2.9, C.skyblue);
    if (i < 2 && set >= 6) ctx.out.vehicles.push({ ids: [rng.pick(DEALER_IDS)], x, z: f.z1 + Math.min(3.5, set * 0.5), yaw: 0, kind: 'display' });
  }
  K.flagPole(ctx, -hw + 1.2, hd - 1.5, 6, C.skyblue);
  K.flagPole(ctx, -hw + 2.4, hd - 1.5, 6, C.white);
  K.entranceLight(ctx, f.x1 - 3.0, H - 0.4, f.z1 + 0.5, 2.4);
  const room = ctx.out.rooms[ctx.out.rooms.length - 1];
  room.name = rec.poi.name;
  room.preset = 'clerk';
}

// ------------------------------------------------------------------------------------------------
// mod garage / paint shop
// ------------------------------------------------------------------------------------------------

function* garageShed(ctx, paint) {
  const { B, rec, rng } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const set = Math.min(11, Math.max(4, rec.d * 0.4));
  const f = footprint(rec, 24, 16, set);
  const bayH = 3.8;
  const top = bayH + 1.6;
  const wallCol = paint ? C.offwhite : col(0x9aa3a8);
  const accent = paint ? C.purple : C.orange;
  site(ctx, f, {});
  yield;
  // shed: corrugated walls over a concrete plinth, flat metal roof
  B.box('concrete', f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, 1.0, f.z1 - 0.2, { col: C.concrete, tile: 2, faces: 'new' });
  B.box('corrugated', f.x0 - 0.3, 1.0, f.z0 - 0.3, f.x1 + 0.3, top, f.z1 - 0.2, { col: wallCol, tile: 2.0, faces: 'new' });
  B.collide(f.x0 - 0.3, 0, f.z0 - 0.3, f.x0, top, f.z1);
  B.collide(f.x1, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z1);
  B.collide(f.x0 - 0.3, 0, f.z0 - 0.3, f.x1 + 0.3, top, f.z0);
  B.flat('roof_flat', f.x0 - 0.3, f.z0 - 0.3, f.x1 + 0.3, f.z1 + 0.05, top, { tile: 3, col: C.darkgrey });
  B.collide(f.x0 - 0.3, bayH + 0.5, f.z0 - 0.3, f.x1 + 0.3, top + 0.02, f.z1 + 0.05);
  B.box('metal_painted', f.x0 - 0.35, top - 0.3, f.z0 - 0.35, f.x1 + 0.35, top + 0.25, f.z1 + 0.1, { col: accent, faces: 'nsew' });
  K.roofKit(ctx, f.x0 + 0.3, f.z0 + 0.3, f.x1 - 0.3, f.z1 - 1.0, top, { hut: false, tank: false });
  yield;
  // front wall with bays (+ an office window / door on the right when wide)
  const office = f.w >= 16;
  const bayZone = office ? f.w - 5.5 : f.w;
  const n = Math.max(1, Math.min(2, Math.floor((bayZone - 1) / 5.0)));
  const bw = 4.2;
  const ops = [];
  for (let i = 0; i < n; i++) {
    const x = f.x0 + 0.5 + ((i + 0.5) / n) * (bayZone - 1);
    ops.push({ x0: x - bw * 0.5, x1: x + bw * 0.5, y0: 0, y1: bayH - 0.2 });
  }
  const officeX0 = f.x1 - 5.0;
  if (office) ops.push({ x0: officeX0 + 1.0, x1: officeX0 + 2.0, y0: 0, y1: 2.2 }, { x0: officeX0 + 2.5, x1: f.x1 - 0.5, y0: 1.0, y1: 2.4 });
  B.wall('corrugated', f.x0 - 0.3, f.x1 + 0.3, 0, bayH + 0.3, f.z1 - 0.1, 0.3, { col: wallCol, tile: 2.0, openings: ops });
  K.frontColliders(B, f.x0 - 0.3, f.x1 + 0.3, 0, bayH + 0.3, f.z1 - 0.1, 0.3, ops);
  const uv = ctx.sign(rec.poi.name || (paint ? 'ペイント工房' : 'チューニング工房'), paint ? ST.paint : ST.garage);
  K.signBoard(ctx, (f.x0 + f.x1) * 0.5 - (office ? 2 : 0), bayH + 0.95, f.z1 + 0.12, Math.min(bayZone * 0.7, 9), 's', uv, { h: 1.0, depth: 0.12, backCol: paint ? C.white : C.charcoal });
  const bays = [];
  for (let i = 0; i < n; i++) {
    const x = (ops[i].x0 + ops[i].x1) * 0.5;
    K.shutter(ctx, x, f.z1 + 0.05, bw, bayH - 0.2, 's', { col: paint ? C.purple : C.steel, frameCol: C.darkgrey });
    bays.push({ x, z: (f.z0 + f.z1) * 0.5, yaw: PI, kind: paint ? 'paint' : 'mod' });
    if (ctx.detail) {
      B.line('mark', x - 1.3, f.z1, x - 1.3, f.z1 + 3.5, 0.045, 0.12, { col: C.yellow });
      B.line('mark', x + 1.3, f.z1, x + 1.3, f.z1 + 3.5, 0.045, 0.12, { col: C.yellow });
      K.entranceLight(ctx, x, bayH + 0.02, f.z1 + 0.45, 2.6);
    }
  }
  ctx.out.spots.bay = bays;
  if (!ctx.detail) return;
  yield;
  // bay interior
  B.flat('int_floor', f.x0, f.z0, f.x1, f.z1, 0.04, { tile: 1.6, col: col(0x8f9094) });
  B.ceiling('int_wall', f.x0, f.z0, f.x1, f.z1, bayH + 0.3, { tile: 2.4, col: C.grey });
  B.box('int_wall', f.x0, 0, f.z0, f.x1, bayH + 0.3, f.z0 + 0.05, { col: wallCol, tile: 2.4, faces: 's' });
  B.box('int_wall', f.x0, 0, f.z0, f.x0 + 0.05, bayH + 0.3, f.z1, { col: wallCol, tile: 2.4, faces: 'e' });
  B.box('int_wall', f.x1 - 0.05, 0, f.z0, f.x1, bayH + 0.3, f.z1, { col: wallCol, tile: 2.4, faces: 'w' });
  for (const b of bays) {
    B.ceiling('int_glow', b.x - 1.4, b.z - 0.2, b.x + 1.4, b.z + 0.2, bayH + 0.25, { col: C.white });
    // lift posts
    for (const sx of [-1, 1]) {
      B.boxC('int_furn', b.x + sx * 1.5 - 0.15, 0.04, b.z - 0.3, b.x + sx * 1.5 + 0.15, 2.6, b.z + 0.3, { col: accent });
      B.box('int_furn', b.x + sx * 1.5 - 0.1, 0.04, b.z - 2.2, b.x + sx * 1.5 + 0.1, 0.16, b.z + 2.2, { col: C.charcoal });
    }
    // lift arms folded flat toward the bay centre (two per post)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) B.box('int_furn', Math.min(b.x + sx * 1.35, b.x + sx * 0.55), 0.12, b.z + sz * 1.0 - 0.07, Math.max(b.x + sx * 1.35, b.x + sx * 0.55), 0.2, b.z + sz * 1.0 + 0.07, { col: C.darkgrey });
    }
    // floor markings
    B.rectOutline('mark', b.x - 1.6, b.z - 2.6, b.x + 1.6, b.z + 2.6, 0.045, 0.1, { col: C.yellow });
    if (paint) {
      // spray booth: filtered ceiling + floor exhaust grates along both sides
      B.ceiling('int_glow', b.x - 1.8, b.z - 2.8, b.x + 1.8, b.z + 2.8, bayH + 0.22, { col: C.white, glow: 0.55 });
      for (const sx of [-1, 1]) B.box('int_furn', b.x + sx * 2.0 - 0.25, 0.04, b.z - 2.8, b.x + sx * 2.0 + 0.25, 0.06, b.z + 2.8, { col: C.charcoal });
    }
  }
  yield;
  // tool wall + workbench + tyre stacks
  K.shelfUnit(ctx, (f.x0 + 0.5 + (office ? officeX0 - 0.5 : f.x1 - 0.5)) * 0.5, f.z0 + 0.6, (office ? officeX0 : f.x1) - f.x0 - 1.0, 'x', { h: 2.0, levels: 4, both: false, side: 1, depth: 0.6, goods: 'parts', col: C.darkgrey });
  for (let i = 0; i < 3; i++) {
    const x = f.x0 + 1.0;
    const z = f.z0 + 2.5 + i * 1.0;
    B.cyl('int_furn', x, 0.04, z, 0.38, 0.9 - i * 0.2, { col: C.tyre, segs: 10 });
    B.collide(x - 0.4, 0.04, z - 0.4, x + 0.4, 1.0, z + 0.4);
  }
  if (paint) {
    // colour swatches along the left wall + paint cans
    const sw = [0xff3d71, 0x2de2e6, 0xffd23f, 0x4dff8a, 0x9b6bff, 0xff8a2d, 0xffffff, 0x151517];
    for (let i = 0; i < sw.length; i++) {
      const z = f.z0 + 1.5 + i * 0.7;
      if (z > f.z1 - 1) break;
      B.box('int_glow', f.x0 + 0.06, 1.4, z - 0.25, f.x0 + 0.1, 2.4, z + 0.25, { col: col(sw[i]), glow: 0.4, faces: 'e' });
      B.cyl('int_furn', f.x0 + 0.3, 0.04, z, 0.16, 0.3, { col: col(sw[i]), segs: 8 });
    }
  }
  // workbench + tool chest against the side wall right of the last lift (when there is room)
  {
    const wallX = office ? officeX0 - 0.27 : f.x1 - 0.06;
    const gap = wallX - (bays[n - 1].x + 1.7);
    // full bench (2.4 m + roll cab) from a 1.2 m gap; a shorter, narrow wall bench (1.6 m, 0.42 m
    // deep, no cab) still fits a 0.75–1.2 m gap and leaves ~0.3 m walking room to the lift
    const wide = gap >= 1.2;
    const len = wide ? 2.4 : 1.6;
    const zc = office ? f.z0 + 1.15 + len * 0.5 : f.z0 + 3.3 + len * 0.5;
    const fits = gap >= 0.75 && zc + len * 0.5 + (wide ? 0.9 : 0) < f.z1 - 1.0;
    if (fits && wide) D.workbench(ctx, wallX, zc, len, 'w', { chest: true, chestCol: paint ? C.purple : C.brightred });
    else if (fits) D.workbench(ctx, wallX, zc, len, 'w', { depth: Math.min(0.45, gap - 0.33) });
    // side-wall dressing toward the front: safety banner + notice board
    if (gap >= 0.6) {
      const zb = fits ? Math.max(zc + len * 0.5 + 2.0, f.z1 - 2.6) : f.z1 - 2.6;
      if (zb - 0.8 > f.z0 + 0.5) {
        D.noticeBoard(ctx, wallX, 1.55, zb, 1.3, 0.85, 'w');
        K.poster(ctx, wallX - 0.03, 2.75, zb, 2.2, 0.55, 'w', ctx.sign(paint ? '火気厳禁' : '安全第一', paint ? ST.paint : ST.garage), 0);
      }
    }
    if (bays[0].x - 2.2 > f.x0 + 1.7) D.oilDrums(ctx, f.x0 + 1.0, f.z1 - 1.4, paint ? 2 : 3, null);
  }
  yield;
  // office room (clerk)
  if (office) {
    const oz0 = f.z0;
    K.room(ctx, { x0: officeX0, x1: f.x1, z0: oz0, z1: f.z1, h: 2.8, door: { x: officeX0 + 1.5, w: 1.0, h: 2.2 }, front: 'open', wallCol: C.offwhite, floorCol: col(0xcfc9bd), lights: [1, 2] });
    // the bay side of the office partition (room() only faces its walls inward), up to the shed ceiling
    B.box('int_wall', officeX0 - 0.25, 0, oz0, officeX0, bayH + 0.3, f.z1 - 0.1, { col: wallCol, tile: 2.4, faces: 'w' });
    K.shadeWall(ctx, oz0, f.z1 - 0.1, 0.04, 0.9, officeX0 - 0.25, 'w', 0.26);
    K.pane(ctx, officeX0 + 3.5, 1.7, f.z1, 1.9, 1.3, 's');
    K.counter(ctx, officeX0 + 2.5, oz0 + 1.6, 2.6, 's', { col: C.darkwood, topCol: C.offwhite });
    K.poster(ctx, officeX0 + 2.5, 2.2, oz0 + 0.03, 2.0, 0.55, 's', ctx.sign(paint ? 'カラー見本' : 'パーツ価格表', paint ? ST.paint : ST.garage), 0);
    const room = ctx.out.rooms[ctx.out.rooms.length - 1];
    room.name = rec.poi.name;
    room.preset = 'worker';
  } else {
    K.counter(ctx, f.x1 - 1.6, f.z0 + 2.0, 2.0, 'w', { col: C.darkwood, topCol: C.offwhite });
    ctx.out.rooms.push({ x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, h: bayH, door: null, name: rec.poi.name, preset: 'worker', open: true });
  }
  K.lampPost(ctx, -hw + 1.2, f.z1 + 2.5, 5.5, { dx: 1 });
}
function* mod_garage(ctx) {
  yield* garageShed(ctx, false);
}
function* paint_shop(ctx) {
  yield* garageShed(ctx, true);
}

// ------------------------------------------------------------------------------------------------
// parking
// ------------------------------------------------------------------------------------------------

function* parking(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  apron(ctx, -hw + 0.2, -hd + 0.2, hw - 0.2, hd - 0.2);
  const lot = rec.lot;
  const deck = ctx.detail && rec.w * rec.d >= 1100 && Math.min(rec.w, rec.d) >= 22;
  yield;
  // bay lines from the lot's spots (world → lot frame)
  if (lot && lot.spots && ctx.detail) {
    const c = Math.cos(rec.yaw);
    const s = Math.sin(rec.yaw);
    for (const sp of lot.spots) {
      const dx = sp.x - rec.cx;
      const dz = sp.z - rec.cz;
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      K.bayLine(ctx, lx, lz, sp.yaw - rec.yaw, 5.0, 2.6, C.white);
    }
  }
  yield;
  // sign pylon at the front corner + ticket booth
  const name = (rec.poi.name || 'パーキング').replace(' パーキング', '');
  K.pylon(ctx, hw - 1.4, hd - 1.6, 6.5, ctx.sign('P', { base: 'lightbox', bg: 0x1b55a8, fg: 0xffffff, lit: true, w: 64, h: 64 }), { w: 1.6, boardH: 1.6, sub: ctx.sign(name, ST.parking) });
  if (!ctx.detail) return;
  B.boxC('metal_painted', -hw + 1.0, 0.03, hd - 3.6, -hw + 2.6, 2.4, hd - 1.6, { col: C.offwhite });
  K.pane(ctx, -hw + 2.6, 1.5, hd - 2.6, 1.6, 0.9, 'e');
  B.box('metal_painted', -hw + 0.9, 2.4, hd - 3.7, -hw + 2.7, 2.55, hd - 1.5, { col: C.blue });
  yield;
  // low fence on the sides and back (posts + rail), not the front
  const fence = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 3));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      B.box('metal_painted', x0 + (x1 - x0) * t - 0.05, 0.03, z0 + (z1 - z0) * t - 0.05, x0 + (x1 - x0) * t + 0.05, 1.0, z0 + (z1 - z0) * t + 0.05, { col: C.steel });
    }
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    if (Math.abs(x1 - x0) > Math.abs(z1 - z0)) {
      B.box('metal_painted', Math.min(x0, x1), 0.9, mz - 0.03, Math.max(x0, x1), 1.0, mz + 0.03, { col: C.steel });
      B.collide(Math.min(x0, x1), 0.03, mz - 0.06, Math.max(x0, x1), 1.0, mz + 0.06);
    } else {
      B.box('metal_painted', mx - 0.03, 0.9, Math.min(z0, z1), mx + 0.03, 1.0, Math.max(z0, z1), { col: C.steel });
      B.collide(mx - 0.06, 0.03, Math.min(z0, z1), mx + 0.06, 1.0, Math.max(z0, z1));
    }
  };
  fence(-hw + 0.3, -hd + 0.3, hw - 0.3, -hd + 0.3);
  fence(-hw + 0.3, -hd + 0.3, -hw + 0.3, hd - 4.5);
  fence(hw - 0.3, -hd + 0.3, hw - 0.3, hd - 4.5);
  yield;
  // lights (a deck carries its own lamps on top)
  if (!deck) {
    K.lampPost(ctx, -hw + 1.2, -hd + 1.2, 6, { dx: 1.2 });
    K.lampPost(ctx, hw - 1.2, -hd + 1.2, 6, { dx: -1.2 });
    if (rec.d > 30) {
      K.lampPost(ctx, -hw + 1.2, 0, 6, { dx: 1.2 });
      K.lampPost(ctx, hw - 1.2, 0, 6, { dx: -1.2 });
    }
    return;
  }
  yield;
  // ---- upper deck: columns, slab, parapets, a drive-up ramp along the front, bays, lamps ----
  const y = 3.4;
  const Y = y + 0.5; // deck surface
  const x0 = -hw + 0.8;
  const x1 = hw - 0.8;
  const z0 = -hd + 0.8;
  const z1 = hd - 6.5;
  const cc = C.concrete;
  const colAt = (x, z, r) => {
    B.box('concrete', x - r, 0.03, z - r, x + r, y, z + r, { col: cc, tile: 2 });
    B.collide(x - r, 0, z - r, x + r, y, z + r);
  };
  const nz = Math.max(1, Math.round((z1 - z0) / 7));
  for (let i = 0; i <= nz; i++) {
    colAt(x0 + 0.3, z0 + ((z1 - z0) * i) / nz, 0.3);
    colAt(x1 - 0.3, z0 + ((z1 - z0) * i) / nz, 0.3);
  }
  const nx = Math.max(1, Math.round((x1 - x0) / 7));
  for (let i = 1; i < nx; i++) {
    colAt(x0 + ((x1 - x0) * i) / nx, z0 + 0.3, 0.3);
    colAt(x0 + ((x1 - x0) * i) / nx, z1 - 0.3, 0.3);
  }
  // slim columns on the bay lines of every row (between the parked cars)
  const bayRows = Math.max(1, Math.floor((rec.d - 5) / 8));
  const bayCols = Math.max(1, Math.floor((rec.w - 4) / 2.8));
  for (let r = 0; r < bayRows; r++) {
    const rz = -hd + 4 + r * 8;
    if (rz > z1 - 2) break;
    for (let c = 3; c < bayCols; c += 3) colAt(-(bayCols - 1) * 1.4 + c * 2.8 - 1.4, rz, 0.2);
  }
  yield;
  B.box('concrete', x0, y, z0, x1, Y, z1, { col: cc, tile: 3, faces: 'nsewb' });
  B.flat('asphalt', x0, z0, x1, z1, Y, { tile: 4 });
  B.collide(x0, y, z0, x1, Y, z1);
  // ramp geometry: landing at the front right, ramp falling towards −x along the front edge
  const RW = 4.4;
  const lx0 = x1 - 6.0; // landing x0 = ramp top
  const L = Math.min(14, lx0 - (x0 + 4.5));
  const rampOK = L >= 9;
  const rb = lx0 - L; // ramp foot
  const za = z1;
  const zb = z1 + RW;
  // parapets (the front one leaves a gap at the landing)
  const par = (a, b, c2, d2) => {
    B.box('concrete', a, Y, b, c2, Y + 1.1, d2, { col: cc, tile: 2 });
    B.collide(a, Y, b, c2, Y + 1.1, d2);
  };
  par(x0, z0, x1, z0 + 0.25);
  par(x0, z0, x0 + 0.25, z1);
  par(x1 - 0.25, z0, x1, z1);
  if (rampOK) par(x0, z1 - 0.25, lx0 + 0.3, z1);
  else par(x0, z1 - 0.25, x1, z1);
  yield;
  if (rampOK) {
    // landing slab + its outer parapets + columns
    B.box('concrete', lx0, y, za, x1, Y, zb, { col: cc, tile: 3, faces: 'nsewb' });
    B.flat('asphalt', lx0, za, x1, zb, Y, { tile: 4 });
    B.collide(lx0, y, za, x1, Y, zb);
    par(lx0, zb - 0.25, x1, zb);
    par(x1 - 0.25, za, x1, zb);
    colAt(x1 - 0.3, zb - 0.3, 0.3);
    colAt(lx0 + 0.3, zb - 0.3, 0.3);
    // ramp: sloped slab (top, underside), a kerb wall on the street side, a solid web below
    const y0r = 0.03;
    const rise = Y - y0r;
    const ang = Math.atan2(rise, L);
    const sl = Math.hypot(L, rise);
    const nxr = -Math.sin(ang);
    const nyr = Math.cos(ang);
    const k = 1 / 3;
    B.quad('asphalt', [rb, y0r, zb], [lx0, Y, zb], [lx0, Y, za], [rb, y0r, za], [nxr, nyr, 0], [[0, zb * k], [sl * k, zb * k], [sl * k, za * k], [0, za * k]], WHITE, 0);
    B.quad('concrete', [rb, y0r - 0.02, za], [lx0, y, za], [lx0, y, zb], [rb, y0r - 0.02, zb], [-nxr, -nyr, 0], [[0, 0], [sl * k, 0], [sl * k, RW * k], [0, RW * k]], cc, 0);
    // street-side kerb wall (parallelogram, 0.9 m above the ramp) — both faces
    const kh = 0.9;
    for (const [zz, nzz] of [[zb, 1], [zb - 0.2, -1]]) {
      const pts = [[rb, 0, zz], [lx0, y, zz], [lx0, Y + kh, zz], [rb, y0r + kh, zz]];
      if (nzz < 0) pts.reverse();
      B.quad('concrete', pts[0], pts[1], pts[2], pts[3], [0, 0, nzz], nzz > 0 ? [[0, 0], [L * k, y * k], [L * k, (Y + kh) * k], [0, kh * k]] : [[0, kh * k], [L * k, (Y + kh) * k], [L * k, y * k], [0, 0]], cc, 0);
    }
    B.quad('concrete', [rb, y0r + kh, zb], [lx0, Y + kh, zb], [lx0, Y + kh, zb - 0.2], [rb, y0r + kh, zb - 0.2], [nxr, nyr, 0], [[0, 0], [sl * k, 0], [sl * k, 0.07], [0, 0.07]], cc, 0);
    B.quad('concrete', [rb, 0, zb - 0.2], [rb, 0, zb], [rb, y0r + kh, zb], [rb, y0r + kh, zb - 0.2], [-1, 0, 0], [[0, 0], [0.07, 0], [0.07, kh * k], [0, kh * k]], cc, 0);
    // deck-side web under the ramp (closes the view into the ground floor)
    B.quad('concrete', [lx0, 0, za], [rb, 0, za], [rb, y0r, za], [lx0, y, za], [0, 0, -1], [[0, 0], [L * k, 0], [L * k, 0], [0, y * k]], cc, 0);
    // yellow edge stripes + arrow chevrons painted on the ramp
    const onRamp = (x) => y0r + ((x - rb) / L) * rise + 0.02;
    for (const zz of [za + 0.35, zb - 0.55]) B.quad('mark', [rb, onRamp(rb), zz + 0.07], [lx0, onRamp(lx0), zz + 0.07], [lx0, onRamp(lx0), zz - 0.07], [rb, onRamp(rb), zz - 0.07], [nxr, nyr, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], C.yellow, 0);
    for (let i = 1; i <= 3; i++) {
      const ax = rb + (L * i) / 4;
      const zm = (za + zb) * 0.5;
      for (const sg of [-1, 1]) B.quad('mark', [ax - 0.9, onRamp(ax - 0.9), zm + sg * 0.9 + 0.09], [ax, onRamp(ax), zm + 0.09], [ax, onRamp(ax), zm - 0.09], [ax - 0.9, onRamp(ax - 0.9), zm + sg * 0.9 - 0.09], [nxr, nyr, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], C.white, 0);
    }
    // colliders: the sloped slab, the kerb wall and the web (all tilted about the lot-frame z axis)
    const mx = (rb + lx0) * 0.5;
    const my = (y0r + Y) * 0.5;
    const sx = mx - 0.15 * nxr; // slab centre: 0.15 m below the surface along its normal
    const sy = my - 0.15 * nyr;
    B.collide(sx - sl * 0.5, sy - 0.15, za, sx + sl * 0.5, sy + 0.15, zb, { tiltZ: ang });
    const kx = mx + kh * 0.5 * nxr;
    const ky = my + kh * 0.5 * nyr;
    B.collide(kx - sl * 0.5, ky - kh * 0.5, zb - 0.2, kx + sl * 0.5, ky + kh * 0.5, zb, { tiltZ: ang });
    for (let i = 0; i < 4; i++) {
      // stepped blocks under the ramp so nothing drives / walks through the web
      const xa = rb + (L * (i + 0.35)) / 4;
      const xb2 = rb + (L * (i + 1)) / 4;
      const top = onRamp(xa) - 0.25;
      if (top > 0.4) B.collide(xa, 0, za, Math.min(xb2 + 0.1, lx0), top, za + 0.3);
    }
    K.signBoard(ctx, rb - 0.2, 2.3, (za + zb) * 0.5, 2.6, 'w', ctx.sign('2F 入口 ↑', ST.parking), { h: 0.55, depth: 0.1, backCol: C.blue });
    B.box('metal_painted', rb - 0.26, 0.03, zb - 0.16, rb - 0.14, 2.6, zb - 0.04, { col: C.steel });
    B.box('metal_painted', rb - 0.26, 0.03, za + 0.04, rb - 0.14, 2.6, za + 0.16, { col: C.steel });
  }
  yield;
  // deck top: painted bays in rows, lamps, stair-tower head house
  const savedOy = B.oy;
  B.oy = B.baseOy + Y;
  const rows = Math.max(1, Math.floor((z1 - z0 - 3) / 8));
  const cols = Math.floor((x1 - x0 - 3) / 2.8);
  const deckSpots = [];
  for (let r = 0; r < rows; r++) {
    const rz = z0 + 3.6 + r * 8;
    if (rz + 2.6 > z1 - 0.4) break;
    for (let c = 0; c < cols; c++) {
      const bx = x0 + 1.5 + 1.4 + c * 2.8;
      // keep the lane in front of the ramp landing free
      if (rampOK && bx > lx0 - 1.5 && rz + 2.6 > z1 - 7) continue;
      K.bayLine(ctx, bx, rz, 0, 5.0, 2.6, C.white);
      deckSpots.push({ x: bx, y: 0, z: rz, yaw: r % 2 ? PI : 0, kind: 'deck' });
    }
  }
  K.lampPost(ctx, x0 + 0.9, z0 + 0.9, 5, { dx: 1.2 });
  K.lampPost(ctx, x1 - 0.9, z0 + 0.9, 5, { dx: -1.2 });
  K.lampPost(ctx, x0 + 0.9, z1 - 0.9, 5, { dx: 1.2 });
  if (rec.w > 44) K.lampPost(ctx, 0, z0 + 0.9, 5, { dz: 1.2 });
  // head house (lift / stairs) at the back right
  const tx = x1 - 3.6;
  const tz = z0 + 0.3;
  B.boxC('concrete', tx, 0, tz, tx + 3.0, 2.9, tz + 3.0, { col: cc, tile: 2 });
  B.box('metal_painted', tx + 1.0, 0, tz + 2.98, tx + 2.0, 2.1, tz + 3.03, { col: C.blue, faces: 's' });
  B.box('metal_painted', tx - 0.1, 2.9, tz - 0.1, tx + 3.1, 3.05, tz + 3.1, { col: C.blue });
  B.oy = savedOy;
  K.signBoard(ctx, (x0 + (rampOK ? rb : x1)) * 0.5, y + 1.05, z1 + 0.02, 3.0, 's', ctx.sign('2F 空車あり', ST.parking), { h: 0.6, depth: 0.1, backCol: C.blue });
  ctx.out.spots.deck = deckSpots.length ? deckSpots.map((d2) => ({ x: d2.x, y: Y, z: d2.z, yaw: d2.yaw, kind: 'deck' })) : [{ x: (x0 + x1) * 0.5, y: Y, z: (z0 + z1) * 0.5, yaw: 0, kind: 'deck' }];
}

// ------------------------------------------------------------------------------------------------
// helipad / taxi stand / bus stop
// ------------------------------------------------------------------------------------------------

function* helipad(ctx) {
  const { B, rec } = ctx;
  const r = Math.max(6, Math.min(rec.w, rec.d) * 0.5 - 2.5);
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  yield;
  // square concrete pad under the circle (slightly raised)
  B.box('concrete', -r - 1.5, 0, -r - 1.5, r + 1.5, 0.12, r + 1.5, { col: C.darkgrey, tile: 3, faces: 'nsewt' });
  B.collide(-r - 1.5, 0, -r - 1.5, r + 1.5, 0.12, r + 1.5);
  K.helipadMarking(ctx, 0, 0.13, 0, r, { col: C.yellow, lights: ctx.detail });
  ctx.out.spots.helipad = [{ x: 0, y: 0.12, z: 0, yaw: 0, kind: 'helipad' }];
  if (!ctx.detail) return;
  K.windsock(ctx, Math.min(hw - 1.5, r + 2.5), -Math.min(hd - 1.5, r + 1.0));
  yield;
  // small shelter + sign
  const sx = -Math.min(hw - 2.5, r + 2.8);
  const sz = Math.min(hd - 2.5, r + 1.0);
  B.boxC('metal_painted', sx - 1.6, 0.03, sz - 1.2, sx + 1.6, 2.4, sz + 1.2, { col: C.offwhite });
  K.pane(ctx, sx, 1.4, sz + 1.2, 2.8, 1.2, 's');
  B.box('metal_painted', sx - 1.8, 2.4, sz - 1.4, sx + 1.8, 2.6, sz + 1.4, { col: C.yellow });
  K.signBoard(ctx, sx, 1.6, sz - 1.2, 2.6, 'n', ctx.sign(rec.poi.name || 'ヘリポート', ST.heli), { h: 0.6, depth: 0.08, backCol: C.charcoal });
  K.lampPost(ctx, Math.min(hw - 1.2, r + 2.4), Math.min(hd - 1.2, r + 2.4), 5, { dx: -1 });
}

function* taxi_stand(ctx) {
  const { B, rec } = ctx;
  yield;
  // a two-sided pole sign with a lit roof beacon, a bench with a backrest and a small lamp;
  // footprint 4 × 3 m around the POI, the stand bay is painted on the carriageway beyond the kerb
  K.pylon(ctx, 1.55, -0.3, 3.3, ctx.sign('タクシー乗り場', ST.taxi), { w: 1.6, boardH: 0.5, poleR: 0.06, poleCol: C.charcoal, backCol: C.charcoal });
  if (!ctx.detail) return;
  B.box('int_glow', 1.3, 3.42, -0.42, 1.8, 3.66, -0.18, { col: C.yellow, glow: 1.6, faces: 'nsewt' });
  B.ceiling('int_glow', 0.9, -0.5, 2.2, -0.1, 2.68, { col: C.warmwhite, glow: 1.2 });
  K.lightPool(ctx, 0.6, 0.5, 3.0, C.warmwhite, 0.4);
  // bench
  for (const lx of [-1.25, 0.25]) B.box('metal_painted', lx - 0.04, 0.0, -0.95, lx + 0.04, 0.42, -0.5, { col: C.charcoal });
  B.box('metal_painted', -1.4, 0.42, -0.98, 0.4, 0.48, -0.5, { col: C.yellow, faces: 'nsewtb' });
  B.box('metal_painted', -1.4, 0.56, -1.0, 0.4, 0.95, -0.95, { col: C.yellow, faces: 'nsewtb' });
  for (const lx of [-1.25, 0.25]) B.box('metal_painted', lx - 0.03, 0.42, -1.0, lx + 0.03, 0.95, -0.96, { col: C.charcoal });
  B.collide(-1.4, 0, -1.0, 0.4, 0.5, -0.5);
  yield;
  // stand bay on the road: look for the kerb drop in front of the POI, paint beyond it
  if (!ctx.dry) {
    let kerb = 0;
    let prev = ctx.surface(0, 0.25);
    for (let z = 0.5; z <= 6; z += 0.25) {
      const sf = ctx.surface(0, z);
      if (sf === 'road' && prev !== 'road') {
        kerb = z;
        break;
      }
      prev = sf;
    }
    if (kerb > 0) {
      const z0 = kerb + 0.35;
      const z1 = z0 + 2.0;
      const y = Math.max(ctx.groundY(-3, z0 + 1), ctx.groundY(0, z0 + 1), ctx.groundY(3, z0 + 1)) + 0.012;
      const flat = Math.abs(ctx.groundY(-3.4, z0 + 1) - ctx.groundY(3.4, z0 + 1)) < 0.12 && ctx.surface(-3.4, z0 + 1) === 'road' && ctx.surface(3.4, z0 + 1) === 'road' && ctx.surface(0, z1) === 'road';
      if (flat) {
        B.rectOutline('mark', -3.6, z0, 3.6, z1, y, 0.12, { col: C.yellow });
        for (let x = -3.0; x <= 2.0; x += 1.0) B.line('mark', x, z0 + 0.1, x + 1.0, z1 - 0.1, y, 0.1, { col: C.yellow });
      }
    }
  }
  ctx.out.spots.wait = [{ x: 0, z: 0.9, yaw: 0, kind: 'wait' }];
}

function* bus_stop(ctx) {
  // the props module places the shelter and the road module paints the stop; only data here
  ctx.out.spots.wait = [{ x: 0, z: 0, yaw: 0, kind: 'wait' }];
}

export const TYPE_BUILDERS = {
  convenience_store, gun_shop, clothing_shop, bank, casino, hospital, police_station, fire_station,
  gas_station, car_dealer, mod_garage, paint_shop, parking, helipad, taxi_stand, bus_stop,
};

/** default footprints (w, d metres) for lotless POIs of stage-1 types */
export const LOTLESS_SIZE = { helipad: [26, 26], taxi_stand: [4, 3], bus_stop: [4, 3] };

/** types that get LOD1 shells (small stands do not) */
export const SHELL_TYPES = new Set(['convenience_store', 'gun_shop', 'clothing_shop', 'bank', 'casino', 'hospital', 'police_station', 'fire_station', 'gas_station', 'car_dealer', 'mod_garage', 'paint_shop']);
