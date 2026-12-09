// MUGEN CITY — landmarks stage 2: the great landmarks and set pieces of 無限島 (registry + kit).
//
// Generators follow the stage 1 contract (see lm_types.js): `function*(ctx)` in the lot frame
// (+z = the street / the POI's yaw direction, y = 0 at rec.y). Stage 2 adds to `ctx`:
//   ctx.lod            0 full detail, 1 far shell (merged), 2 silhouette (LOD2 ring, GREAT_FAR only)
//   ctx.terrainY(x, z, water?) real ground under a point (lot-frame y; lotless POIs are not flattened)
//   ctx.spot(kind, x, y, z, yaw)   mission / gameplay spot
//   ctx.vehicle(ids, x, y, z, yaw, kind)   vehicle slot spawned through G.vehicles when near
//   ctx.use(spec)      interaction point (ride, pray, bell, binoculars, scope, climb, down, jump)
//   ctx.anim(spec)     rotating part (ferris wheel, beam, rotor, radar, dome, carousel)
//   ctx.fx(spec)       particle emitter while the camera is near (steam, spray, embers)
//   ctx.soak(x0, z0, x1, z1, y)   onsen pool volume (heals); `hazard` lava volume (burns)
// This file: registry, shared kit, virtual POIs (sites that are not in G.world.pois) and the
// smaller set pieces. Big sites: lm_great_civic.js (ferris wheel, stadium, station, shrine,
// temple, onsen, farm, lumber mill, dam) and lm_great_big.js (airport, hangars, port, base,
// prison).

import { G } from '../core/game.js';
import { WHITE, col } from './lm_geom.js';
import * as K from './lm_kit.js';
import * as S from './lm_shapes.js';
import { P, ST, C, gy, plinth, pile, beacon, lampBox, postLamp, bollard, deck, rail, sign, bench, binoculars, chevrons, chochin, yatai, distId } from './lm_gkit.js';
import { CIVIC_BUILDERS } from './lm_great_civic.js';
import { BIG_BUILDERS } from './lm_great_big.js';

const PI = Math.PI;

// ------------------------------------------------------------------------------------------------
// lighthouse 灯台
// ------------------------------------------------------------------------------------------------

function* lighthouse(ctx) {
  const { B } = ctx;
  const H = 24;
  plinth(ctx, 'concrete', -7, -7, 7, 7, 0.4, { col: P.stone });
  const tower = [[3.3, 0], [3.0, 8], [2.7, 16], [2.45, H]];
  const bands = ctx.lod === 2 ? [[0, H, P.white]] : [[0.4, 7, P.white], [7, 9.5, P.red], [9.5, 15, P.white], [15, 17.5, P.red], [17.5, H, P.white]];
  for (const [y0, y1, c] of bands) {
    const r0 = 3.3 - (0.85 * y0) / H;
    const r1 = 3.3 - (0.85 * y1) / H;
    S.lathe(B, 'plaster', 0, y0, 0, [[r0, 0], [r1, y1 - y0]], { segs: ctx.lod === 2 ? 8 : 18, col: c });
  }
  B.collide(-2.6, 0.4, -2.6, 2.6, H, 2.6);
  // gallery + lantern room
  B.cyl('metal_painted', 0, H, 0, 3.4, 0.35, { col: P.white, segs: 18 });
  S.lathe(B, 'glass', 0, H + 0.35, 0, [[1.8, 0], [1.8, 2.7]], { segs: 12, col: WHITE });
  S.dome(B, 'metal_painted', 0, H + 3.05, 0, 2.0, { segs: 14, rings: 4, col: col(0x8a1f1a) });
  lampBox(ctx, 0, H + 1.6, 0, 0.7, 0.7, 0.7, [3.5, 3.2, 2.4], 3);
  yield;
  if (ctx.detail) {
    B.cyl('metal_painted', 0, H + 3.05, 0, 0.32, 0.4, { col: P.white, segs: 8 });
    B.cyl('metal_painted', 0, H + 5.0, 0, 0.05, 1.4, { col: P.darksteel, segs: 4 });
    const ring = [];
    for (let i = 0; i <= 24; i++) ring.push([Math.sin((i / 24) * PI * 2) * 3.3, Math.cos((i / 24) * PI * 2) * 3.3]);
    rail(ctx, ring, H + 0.35, 1.0, { col: P.white, collide: false });
    B.collide(-3.4, H, -3.4, 3.4, H + 0.35, 3.4);
    B.collide(-3.4, H + 0.35, -3.45, 3.4, H + 1.4, -3.3);
    B.collide(-3.4, H + 0.35, 3.3, 3.4, H + 1.4, 3.45);
    B.collide(-3.45, H + 0.35, -3.4, -3.3, H + 1.4, 3.4);
    B.collide(3.3, H + 0.35, -3.4, 3.45, H + 1.4, 3.4);
    B.collide(-1.8, H + 0.35, -1.8, 1.8, H + 3, 1.8);
    // door + windows
    B.box('metal_painted', -0.6, 0.4, 2.98, 0.6, 2.6, 3.12, { col: col(0x2a5a7a), faces: 's' });
    for (const y of [6, 12, 18]) B.box('glass', -0.35, y, 2.75 - (y / H) * 0.6, 0.35, y + 1.1, 2.95 - (y / H) * 0.6, { col: WHITE, faces: 's' });
    // keeper's house
    B.push(-8.5, 0, -2, 0);
    plinth(ctx, 'concrete', -3.5, -3, 3.5, 3, 0.4, { col: P.stone });
    B.boxC('plaster', -3, 0.4, -2.6, 3, 3.4, 2.6, { col: P.white });
    S.gable(B, 'roof_tile', -3, -2.6, 3, 2.6, 3.4, 1.5, { col: col(0x8a2a22), over: 0.4, ends: 'plaster', endCol: P.white });
    B.box('metal_painted', -0.5, 0.4, 2.6, 0.5, 2.5, 2.68, { col: col(0x2a5a7a), faces: 's' });
    for (const x of [-2, 2]) B.box('glass', x - 0.5, 1.5, 2.6, x + 0.5, 2.5, 2.66, { col: WHITE, faces: 's' });
    B.pop();
    ctx.use({ kind: 'climb', x: 0, y: 0.4, z: 3.9, yaw: PI, label: '灯台に登る', to: { x: 0, y: H + 0.4, z: 2.9, yaw: 0 } });
    ctx.use({ kind: 'down', x: 0, y: H + 0.4, z: 2.75, yaw: 0, label: '灯台を下りる', to: { x: 0, y: 0.45, z: 4.4, yaw: 0 } });
    ctx.use({ kind: 'jump', x: 0, y: H + 0.4, z: -2.75, yaw: PI, label: '飛び降りる' });
    postLamp(ctx, 5, 5, 3.2, { y: 0.4, pool: false });
  }
  // the rotating beam (live at LOD0; LOD1 / LOD2 keep the lamp)
  ctx.anim({
    kind: 'beam', x: 0, y: H + 1.6, z: 0, axis: 'y', speed: 0.9, len: 320, r0: 0.5, r1: 16, rgb: [0.07, 0.065, 0.05], tilt: -0.035, farLive: true,
    build(Bb, lod) {
      if (lod > 0) return;
      Bb.box('metal_painted', -0.9, -0.5, -0.5, 0.9, 0.5, 0.5, { col: P.darksteel });
      Bb.box('int_glow', 0.9, -0.42, -0.42, 1.0, 0.42, 0.42, { col: [4, 3.6, 2.8], glow: 3, faces: 'e' });
      Bb.box('int_glow', -1.0, -0.42, -0.42, -0.9, 0.42, 0.42, { col: [4, 3.6, 2.8], glow: 3, faces: 'w' });
    },
  });
  ctx.spot('top', 0, H + 0.4, 2.9, 0);
  ctx.spot('door', 0, 0.4, 4.4, PI);
}

// ------------------------------------------------------------------------------------------------
// observatory 天文台
// ------------------------------------------------------------------------------------------------

function* observatory(ctx) {
  const { B } = ctx;
  plinth(ctx, 'concrete', -14, -12, 14, 13, 0.5, { col: P.stone });
  S.lathe(B, 'plaster', 0, 0.5, -2, [[9, 0], [9, 8]], { segs: ctx.lod === 2 ? 10 : 24, col: P.white, capTop: true });
  B.collide(-8.3, 0.5, -10.3, 8.3, 8.5, 6.3);
  B.cyl('metal_painted', 0, 8.5, -2, 9.3, 0.4, { col: P.steel, segs: 24 });
  // the dome turns slowly (LOD0); slit faces +z at the start
  ctx.anim({
    kind: 'dome', x: 0, y: 8.9, z: -2, axis: 'y', speed: 0.025, phase: 0.6,
    build(Bb, lod) {
      S.dome(Bb, 'metal_painted', 0, 0, 0, 9.2, { segs: lod === 2 ? 10 : 24, rings: lod ? 4 : 8, col: col(0xe9ecef) });
      if (lod === 2) return;
      // shutter slit (dark) up the +z side
      for (let i = 0; i < 6; i++) {
        const a0 = (i / 6) * (PI / 2);
        const a1 = ((i + 1) / 6) * (PI / 2);
        const p = (a, s) => [s * 1.1, Math.sin(a) * 9.25, Math.cos(a) * 9.25];
        S.quad4(Bb, 'metal_painted', p(a0, -1), p(a0, 1), p(a1, 1), p(a1, -1), { col: col(0x16181b) });
        // raised shutter rails along both slit edges
        const q = (a, x) => [x, Math.sin(a) * 9.42, Math.cos(a) * 9.42];
        for (const [lo, hi] of [[-1.42, -1.12], [1.12, 1.42]]) S.quad4(Bb, 'metal_painted', q(a0, lo), q(a0, hi), q(a1, hi), q(a1, lo), { col: P.steel });
      }
    },
  });
  B.collide(-6.5, 8.9, -8.5, 6.5, 15.5, 4.5);
  yield;
  if (!ctx.detail) {
    B.box('plaster', -12, 0.5, 6, 2, 4.5, 12, { col: P.white });
    return;
  }
  // annex with entrance, sign and terrace
  B.boxC('plaster', -12, 0.5, 6, 2, 4.5, 12, { col: P.white });
  B.box('roof_flat', -12.3, 4.5, 5.7, 2.3, 4.8, 12.3, { col: C.grey });
  B.box('glass', -9, 0.6, 12, -4, 3.6, 12.08, { col: WHITE, faces: 's' });
  B.box('metal_painted', -6.9, 0.55, 12.0, -6.1, 3.6, 12.1, { col: P.darksteel, faces: 's' });
  sign(ctx, '無限岳天文台', ST.board, -5.0, 4.1, 12.32, 6.4, 's');
  K.entranceLight(ctx, -6.5, 3.75, 12.4, 2.2);
  // terrace telescope (scope use)
  B.push(8, 0.5, 9, 0);
  B.cyl('metal_painted', 0, 0, 0, 0.18, 1.1, { col: P.white, segs: 8 });
  S.boxYP(B, 'metal_painted', 0, 1.35, 0.2, 0.16, 0.16, 0.9, PI * 0.75, 0.6, { col: P.white, faces: 'ewtbsn' });
  B.collide(-0.25, 0, -0.25, 0.25, 1.4, 0.25);
  B.pop();
  ctx.use({ kind: 'scope', x: 8.6, y: 0.5, z: 9.8, yaw: PI * 0.75, pitch: -0.55, fov: 14, eye: 1.5, label: '望遠鏡を覗く' });
  rail(ctx, [[3, 13], [14, 13], [14, 2]], 0.5, 1.0, { col: P.white });
  postLamp(ctx, 3.5, 12, 3.2, { y: 0.5, pool: false });
  for (let i = 0; i < 6; i++) lampBox(ctx, Math.sin((i / 6) * PI * 2) * 9.05, 0.9, -2 + Math.cos((i / 6) * PI * 2) * 9.05, 0.12, 0.12, 0.12, [1.2, 0.25, 0.25], -1.5);
  ctx.spot('door', -6.5, 0.5, 13.4, PI);
  ctx.spot('telescope', 8.6, 0.5, 9.8, PI * 0.75);
}

// ------------------------------------------------------------------------------------------------
// radio tower 電波塔 (lattice, red / white, climbable platforms, base jump)
// ------------------------------------------------------------------------------------------------

const TOWER_LEVELS = [0, 12, 24, 36, 48, 60, 72, 84, 96, 108, 120];
const towerHalf = (y) => 6.2 - (y / 120) * 4.6;

function* radio_tower(ctx) {
  const { B } = ctx;
  plinth(ctx, 'concrete', -9, -9, 9, 9, 0.3, { col: C.concrete });
  const red = P.red;
  const white = P.white;
  const lod2 = ctx.lod === 2;
  for (let li = 0; li < TOWER_LEVELS.length - 1; li++) {
    const y0 = TOWER_LEVELS[li] + 0.3;
    const y1 = TOWER_LEVELS[li + 1] + 0.3;
    const h0 = towerHalf(y0);
    const h1 = towerHalf(y1);
    const c = li % 2 ? white : red;
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (let k = 0; k < 4; k++) {
      const [sx, sz] = corners[k];
      const [tx, tz] = corners[(k + 1) % 4];
      S.beam(B, 'metal_painted', [sx * h0, y0, sz * h0], [sx * h1, y1, sz * h1], lod2 ? 1.6 : 0.5, lod2 ? 1.6 : 0.5, { col: c });
      if (lod2) continue;
      S.beam(B, 'metal_painted', [sx * h1, y1, sz * h1], [tx * h1, y1, tz * h1], 0.26, 0.26, { col: c });
      S.beam(B, 'metal_painted', [sx * h0, y0, sz * h0], [tx * h1, y1, tz * h1], 0.18, 0.18, { col: c });
      if (ctx.detail) S.beam(B, 'metal_painted', [tx * h0, y0, tz * h0], [sx * h1, y1, sz * h1], 0.18, 0.18, { col: c });
    }
    if (li % 3 === 2) yield;
  }
  // mast + antennas
  B.cyl('metal_painted', 0, 120.3, 0, 0.6, 22, { col: white, segs: lod2 ? 4 : 8, r2: 0.25 });
  if (!lod2) for (const y of [126, 134]) B.box('metal_painted', -0.25, y, -1.6, 0.25, y + 2.2, 1.6, { col: P.steel });
  beacon(ctx, 0, 142.3, 0, 0.35);
  for (const y of [40.3, 80.3, 120.3]) for (const [sx, sz] of [[1, 1], [-1, -1]]) beacon(ctx, sx * (towerHalf(y) + 0.2), y + 0.4, sz * (towerHalf(y) + 0.2), 0.25);
  // leg colliders (low part only, the rest is out of reach) + platforms
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) S.collideO(B, sx * 5.6, 6, sz * 5.6, 0.35, 6, 0.35, 0, 0);
  yield;
  const PLAT = [40.3, 80.3, 120.3];
  for (let i = 0; i < PLAT.length; i++) {
    const y = PLAT[i];
    const h = towerHalf(y) + 1.3;
    B.box('metal_painted', -h, y - 0.25, -h, h, y, h, { col: P.darksteel, faces: 'nsewtb' });
    B.collide(-h, y - 0.3, -h, h, y, h);
    if (ctx.detail) {
      rail(ctx, [[-h, -h], [h, -h], [h, h], [-h, h], [-h, -h]], y, 1.1, { col: P.white });
      lampBox(ctx, 0, y + 2.4, 0, 0.18, 0.1, 0.18, P.cool, -1.2);
      // equipment cabinet
      B.box('metal_painted', -0.7, y, -h + 0.2, 0.7, y + 1.5, -h + 0.8, { col: P.steel });
    }
    const below = i === 0 ? 0.3 : PLAT[i - 1];
    ctx.use({ kind: 'climb', x: h - 0.8, y: below, z: h + (i === 0 ? 0.6 : -1.0), yaw: PI, label: 'はしごを登る', to: { x: h - 1.2, y: y + 0.05, z: h - 1.4, yaw: PI } });
    ctx.use({ kind: 'down', x: h - 1.2, y, z: h - 0.7, yaw: 0, label: 'はしごを下りる', to: { x: h - 0.8, y: below + 0.05, z: i === 0 ? h + 1.4 : h - 1.6, yaw: 0 } });
    ctx.spot('platform', 0, y, 0, 0);
  }
  ctx.use({ kind: 'jump', x: 0, y: 120.3, z: -(towerHalf(120) + 0.4), yaw: PI, label: 'ベースジャンプ' });
  ctx.spot('basejump', 0, 120.3, -(towerHalf(120) + 0.4), PI);
  if (ctx.detail) {
    // ladder up the +x/+z leg
    const lx = towerHalf(0) + 0.5;
    for (let i = 0; i < PLAT.length; i++) {
      const y0 = i === 0 ? 0.3 : PLAT[i - 1];
      const y1 = PLAT[i];
      const x0 = towerHalf(y0) + 0.5;
      const x1 = towerHalf(y1) + 0.5;
      for (const off of [-0.25, 0.25]) S.beam(B, 'metal_painted', [x0 - 0.8 + off, y0, x0], [x1 - 0.8 + off, y1, x1], 0.06, 0.06, { col: P.steel });
    }
    void lx;
    // fenced equipment house at the base
    B.boxC('plaster', -8.5, 0.3, 2, -4, 3.3, 8.5, { col: col(0xd8d4cc) });
    B.box('roof_flat', -8.7, 3.3, 1.8, -3.8, 3.5, 8.7, { col: C.grey });
    sign(ctx, '無限岳電波塔', ST.board, -6.25, 2.6, 8.62, 3.6, 's');
    lampBox(ctx, -6.25, 3.0, 8.7, 0.3, 0.06, 0.1, P.lamp, 1.2);
  }
  ctx.spot('door', 5.2, 0.3, 7.4, PI);
}

// ------------------------------------------------------------------------------------------------
// viewpoint 展望台
// ------------------------------------------------------------------------------------------------

function* viewpoint(ctx) {
  const { B } = ctx;
  const top = Math.max(0.3, gy(ctx, 0, 0) + 0.3);
  plinth(ctx, 'concrete', -7, -5, 7, 5, top - 0.25, { col: P.stone });
  B.box('wood', -7.2, top - 0.25, -5.2, 7.2, top, 5.2, { col: P.plank, tile: 2, faces: 'nsewt' });
  B.collide(-7.2, top - 0.3, -5.2, 7.2, top, 5.2);
  if (!ctx.detail) return;
  rail(ctx, [[-7.1, -1], [-7.1, 5.1], [7.1, 5.1], [7.1, -1]], top, 1.1, { col: col(0x6b4a30), r: 0.05 });
  binoculars(ctx, -2.2, top, 4.3, 0);
  binoculars(ctx, 2.2, top, 4.3, 0);
  bench(ctx, 0, top, -3.2, 'x');
  bench(ctx, -5, top, 0.5, 'z');
  // roofed rest with an info board
  for (const [x, z] of [[4, -4.5], [6.6, -4.5], [4, -1.8], [6.6, -1.8]]) B.box('wood', x - 0.1, top, z - 0.1, x + 0.1, top + 2.6, z + 0.1, { col: P.cedar });
  S.jroof(B, 'roof_tile', 3.8, -4.7, 6.8, -1.6, top + 2.6, 0.9, { over: 0.5, lift: 0.15, col: P.kawara, under: P.timber, thick: 0.12, steps: 3 });
  B.collide(3.8, top, -4.7, 6.8, top + 2.6, -4.5);
  sign(ctx, ctx.rec.name, ST.wood, -4.2, top + 1.2, -4.8, 3.6, 's');
  B.box('wood', -5.9, top, -4.95, -5.8, top + 1.0, -4.85, { col: P.cedar });
  B.box('wood', -2.6, top, -4.95, -2.5, top + 1.0, -4.85, { col: P.cedar });
  postLamp(ctx, -6.4, -4.4, 3.2, { y: top, pool: false });
  ctx.spot('view', 0, top, 3.6, 0);
}

// ------------------------------------------------------------------------------------------------
// stunt jump ramp ジャンプ台 (drivable, aimed along the POI yaw = +z)
// ------------------------------------------------------------------------------------------------

function* stunt_jump(ctx) {
  const { B, rec } = ctx;
  const d = rec.poi.data || {};
  const len = d.length || 9;
  const hgt = d.height || 2.6;
  const z0 = -4.5;
  const z1 = z0 + len;
  const y0 = gy(ctx, 0, z0) + 0.02;
  const y1 = y0 + hgt;
  const hw = 2.6;
  // the ramp slab (collider = the drivable surface)
  S.ramp(B, 'metal_painted', -hw, hw, z0, z1, y0, y1, 0.35, { col: col(0x7b8086), tile: 1.5 });
  // lead-in apron from the road end
  if (ctx.detail) {
    const ya = gy(ctx, 0, z0 - 4);
    S.ramp(B, 'asphalt', -hw, hw, z0 - 4, z0 + 0.01, Math.min(ya, y0) + 0.03, y0 + 0.005, 0.3, { col: WHITE, tile: 4 });
  }
  // supports down to the ground under the high end
  const pitch = Math.atan2(hgt, len);
  for (const t of [0.45, 0.75, 1]) {
    const z = z0 + len * t - 0.3;
    const yt = y0 + hgt * t - 0.35 / Math.cos(pitch);
    for (const x of [-hw + 0.3, hw - 0.3]) {
      const yb = gy(ctx, x, z) - 0.5;
      if (yt - yb > 0.2) B.box('metal_painted', x - 0.14, yb, z - 0.14, x + 0.14, yt, z + 0.14, { col: P.darksteel });
    }
    if (ctx.detail) S.beam(B, 'metal_painted', [-hw + 0.3, yt - 0.3, z], [hw - 0.3, yt - 0.3, z], 0.12, 0.12, { col: P.darksteel });
  }
  // lip edge + side kerbs with chevrons
  B.box('metal_painted', -hw, y1 - 0.08, z1 - 0.25, hw, y1 + 0.02, z1, { col: P.yellow, faces: 'nsewt' });
  if (ctx.detail) {
    for (const sx of [-1, 1]) {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const za = z0 + (len * i) / n;
        const zb = z0 + (len * (i + 1)) / n;
        const ya = y0 + (hgt * i) / n;
        const yb = y0 + (hgt * (i + 1)) / n;
        const c = i % 2 ? P.black : P.yellow;
        S.quad4(B, 'metal_painted', [sx * hw, ya - 0.3, sx > 0 ? za : zb], [sx * hw, ya - 0.3, sx > 0 ? zb : za], [sx * hw, yb + 0.12, sx > 0 ? zb : za], [sx * hw, ya + 0.12, sx > 0 ? za : zb], { col: c });
      }
    }
    for (const x of [-hw + 0.4, hw - 0.4]) lampBox(ctx, x, y1 + 0.06, z1 - 0.12, 0.18, 0.05, 0.08, [3, 2.2, 0.4], -2);
    // signs at the approach
    const ys = gy(ctx, -hw - 1.6, z0 - 3);
    B.cyl('metal_painted', -hw - 1.6, ys, z0 - 3, 0.06, 2.4, { col: P.steel, segs: 6 });
    sign(ctx, 'ジャンプ台', ST.warn, -hw - 1.6, ys + 2.0, z0 - 2.94, 2.4, 's');
    chevrons(ctx, hw + 1.4, gy(ctx, hw + 1.4, z0) + 0.4, z0, 1.6, 0.6, 's');
    B.cyl('metal_painted', hw + 1.4, gy(ctx, hw + 1.4, z0), z0 - 0.05, 0.05, 0.4, { col: P.steel, segs: 4 });
  }
  ctx.spot('approach', 0, gy(ctx, 0, z0 - 40), z0 - 40, 0);
  ctx.spot('lip', 0, y1, z1, 0);
}

// ------------------------------------------------------------------------------------------------
// race start arch + grid (on the road)
// ------------------------------------------------------------------------------------------------

function roadWidth(ctx) {
  const R = G.roads;
  const p = ctx.rec.poi;
  try {
    const ns = R && R.nearestSegment ? R.nearestSegment(p.x, p.z, 30) : null;
    const s = ns && ns.segment;
    if (s && s.width > 4) return s.width;
  } catch (_e) {
    /* fall back */
  }
  return 12;
}

function* race_start(ctx) {
  const { B, rec } = ctx;
  const width = roadWidth(ctx);
  const hx = width * 0.5 + 1.4;
  const yl = gy(ctx, -hx, 0);
  const yr = gy(ctx, hx, 0);
  const yc = Math.max(yl, yr, gy(ctx, 0, 0));
  const top = yc + 6.6;
  // legs + truss beam
  for (const [x, yb] of [[-hx, yl], [hx, yr]]) {
    B.box('metal_painted', x - 0.4, yb - 0.5, -0.4, x + 0.4, top + 0.6, 0.4, { col: P.white });
    B.collide(x - 0.4, yb - 0.5, -0.4, x + 0.4, top, 0.4);
    if (ctx.detail) B.box('concrete', x - 0.7, yb - 0.3, -0.7, x + 0.7, yb + 0.3, 0.7, { col: C.concrete });
  }
  // banner beam with a checkered band
  B.box('metal_painted', -hx - 0.5, top - 0.6, -0.5, hx + 0.5, top + 0.9, 0.5, { col: P.black, faces: 'nsewtb' });
  if (ctx.detail) {
    const n = Math.round(hx * 2 / 0.6);
    for (let i = 0; i < n; i++) {
      for (const row of [0, 1]) {
        const c = (i + row) % 2 ? P.black : WHITE;
        const x0 = -hx + (i * 2 * hx) / n;
        B.box('metal_painted', x0, top + 0.3 - row * 0.3, 0.5, x0 + (2 * hx) / n, top + 0.6 - row * 0.3, 0.53, { col: c, faces: 's' });
        B.box('metal_painted', x0, top + 0.3 - row * 0.3, -0.53, x0 + (2 * hx) / n, top + 0.6 - row * 0.3, -0.5, { col: c, faces: 'n' });
      }
    }
    const name = (rec.poi.data && rec.poi.data.route ? rec.poi.data.route : 'ムゲン') + ' START';
    K.signBoard(ctx, 0, top - 0.1, -0.56, Math.min(10, hx * 1.4), 'n', ctx.sign(name, ST.coral), { h: 0.9 });
    K.signBoard(ctx, 0, top - 0.1, 0.56, Math.min(10, hx * 1.4), 's', ctx.sign('FINISH ' + rec.name.replace(' レース スタート', ''), ST.board), { h: 0.9 });
    // start lights (5 red lamps facing the grid behind the line, −z)
    for (let i = 0; i < 5; i++) {
      const x = -2 + i;
      B.box('metal_painted', x - 0.4, top - 1.7, -0.75, x + 0.4, top - 0.6, -0.45, { col: P.black });
      lampBox(ctx, x, top - 1.15, -0.78, 0.26, 0.26, 0.04, P.redHot, 1.0);
    }
    // grid boxes behind the line (−z), two columns, painted on the road
    const mk = (x0, z0, x1, z1) => {
      B.line('mark', x0, z0, x1, z1, gy(ctx, (x0 + x1) * 0.5, (z0 + z1) * 0.5) + 0.045, 0.18, { col: C.white });
    };
    mk(-width * 0.5 + 0.6, -0.3, width * 0.5 - 0.6, -0.3);
    const cols = width > 9 ? [-width * 0.25, width * 0.25] : [0];
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < cols.length; k++) {
        const x = cols[k];
        const z = -6 - r * 9 - k * 4.5;
        mk(x - 1.4, z, x + 1.4, z);
        mk(x - 1.4, z, x - 1.4, z + 1.2);
        mk(x + 1.4, z, x + 1.4, z + 1.2);
        ctx.spot('grid', x, gy(ctx, x, z - 2.4), z - 2.4, 0);
      }
    }
    // checkered start line
    for (let i = 0; i < Math.floor(width / 0.6); i++) {
      for (const row of [0, 1]) {
        if ((i + row) % 2) continue;
        const x0 = -width * 0.5 + i * 0.6;
        B.flat('mark', x0, -0.9 + row * 0.6, x0 + 0.6, -0.3 + row * 0.6, gy(ctx, x0, -0.6) + 0.05, { col: C.white });
      }
    }
    for (const x of [-hx - 1.6, hx + 1.6]) {
      const yb = gy(ctx, x, -2);
      B.box('metal_painted', x - 0.6, yb, -2.8, x + 0.6, yb + 1.0, -1.2, { col: P.red });
      B.collide(x - 0.6, yb, -2.8, x + 0.6, yb + 1.0, -1.2, { soft: true });
    }
    ctx.spot('line', 0, gy(ctx, 0, -0.6), -0.6, 0);
  }
}

// ------------------------------------------------------------------------------------------------
// harbour pieces: pier (桟橋), marina (pontoons + yachts), boat dock (jetty), fishing harbour
// ------------------------------------------------------------------------------------------------

/** deck height (lot frame) for a pier: ≥ 1.8 m above the sea, never below the shore ground */
function deckTop(ctx, z) {
  const sea = -ctx.rec.y;
  return Math.max(sea + 1.9, Math.min(gy(ctx, 0, z) + 0.15, sea + 4));
}

function* pier(ctx) {
  const { B, rec } = ctx;
  const beach = distId(rec) === 'beach' || /浜/.test(rec.name);
  const fishing = /突堤|北港/.test(rec.name);
  const top = deckTop(ctx, -8);
  if (fishing) {
    // breakwater pier: concrete mole with tetrapods and a red harbour light at the head
    const L = 110;
    B.box('concrete', -4, top - 6, -10, 4, top, L, { col: C.concrete, tile: 3, faces: 'nsewt' });
    B.collide(-4, top - 6, -10, 4, top, L);
    B.box('concrete', -4, top, -10, -3.2, top + 1.4, L, { col: C.concrete, tile: 2 });
    B.collide(-4, top, -10, -3.2, top + 1.4, L);
    yield;
    if (ctx.detail) {
      for (let z = -6; z < L - 2; z += 3.2) for (const x of [-5.6, 5.6]) S.lathe(B, 'concrete', x + (z % 2), top - 3.5, z, [[1.4, 0], [1.0, 1.4], [0.3, 2.6]], { segs: 3, col: P.stoneDark, flat: true });
      for (let z = 0; z < L; z += 14) bollard(ctx, 3.3, top, z);
      ctx.vehicle(['fishing_boat'], 7.5, -rec.y, 30, 0, 'parked');
      ctx.vehicle(['fishing_boat'], 7.5, -rec.y, 60, PI, 'parked');
    }
    // harbour light
    S.lathe(B, 'plaster', 0, top, L - 4, [[1.6, 0], [1.3, 7], [1.1, 9]], { segs: 12, col: P.red });
    B.collide(-1.3, top, L - 5.3, 1.3, top + 9, L - 2.7);
    lampBox(ctx, 0, top + 9.6, L - 4, 0.45, 0.6, 0.45, P.redHot, 2.5);
    ctx.spot('end', 0, top, L - 8, 0);
    return;
  }
  const L = beach ? 130 : 60;
  const W = beach ? 4.5 : 6;
  // deck (wood on the beach pier, concrete at the port)
  deck(ctx, -W, -12, W, L, top, { key: beach ? 'wood' : 'concrete', col: beach ? P.plank : C.concrete, pitch: 6, pilesX: [-W + 0.4, 0, W - 0.4], pileKey: 'concrete', pileCol: P.stoneDark, pileR: 0.3 });
  // landing steps up from the ground at the shore end
  const g0 = gy(ctx, 0, -14);
  if (top - g0 > 0.4) S.stairs(B, 'concrete', -W, W, -18, -12, g0, top, { col: C.concrete });
  yield;
  let head = null;
  if (beach) {
    // wider head with a café kiosk and a lookout
    head = { z0: L, z1: L + 20, x: 11 };
    deck(ctx, -11, L, 11, L + 20, top, { key: 'wood', col: P.plank, pitch: 6, pilesX: [-10.6, -5, 0, 5, 10.6], pileKey: 'concrete', pileCol: P.stoneDark, pileR: 0.3 });
    B.boxC('plaster', -4, top, L + 9, 4, top + 3.2, L + 16, { col: col(0xf2efe6) });
    B.box('roof_flat', -4.6, top + 3.2, L + 8.2, 4.6, top + 3.45, L + 16.6, { col: col(0x2a8fa0) });
    if (ctx.detail) {
      B.box('glass', -3, top + 0.9, L + 8.94, 3, top + 2.7, L + 9.0, { col: WHITE, faces: 'n' });
      sign(ctx, 'カフェ しおさい', ST.boardW, 0, top + 3.0, L + 8.1, 4.5, 'n');
      lampBox(ctx, 0, top + 2.95, L + 8.6, 2.6, 0.05, 0.35, P.lamp, -1.6);
      for (const x of [-7, 7]) for (const z of [L + 4, L + 12]) {
        B.cyl('metal_painted', x, top, z, 0.05, 0.75, { col: P.white, segs: 6 });
        B.disc('metal_painted', x, top + 0.75, z, 0.55, { col: P.white, segs: 10 });
        S.lathe(B, 'metal_painted', x, top + 0.8, z, [[0.04, 0], [0.04, 1.6], [1.4, 1.9], [0, 2.3]], { segs: 8, col: x < 0 ? P.red : col(0x2de2e6) });
      }
      binoculars(ctx, -9, top, L + 19, 0);
      binoculars(ctx, 9, top, L + 19, 0);
    }
  }
  if (ctx.detail) {
    // railings, lamps, benches, stalls at the shore end
    const zEnd = head ? head.z1 : L;
    rail(ctx, [[-W, -12], [-W, head ? L : zEnd]], top, 1.05, { col: P.white });
    rail(ctx, [[W, -12], [W, head ? L : zEnd]], top, 1.05, { col: P.white });
    if (head) {
      rail(ctx, [[-W, L], [-11, L], [-11, head.z1], [11, head.z1], [11, L], [W, L]], top, 1.05, { col: P.white });
    } else rail(ctx, [[-W, L], [W, L]], top, 1.05, { col: P.white });
    for (let z = -6; z < L; z += 14) {
      postLamp(ctx, -W + 0.4, z, 3.6, { y: top, pool: false });
      postLamp(ctx, W - 0.4, z + 7, 3.6, { y: top, pool: false });
      lampBox(ctx, -W + 0.4, top + 0.05, z, 1.6, 0.02, 1.6, [0.35, 0.28, 0.18], -1);
    }
    for (let z = 10; z < L - 4; z += 22) bench(ctx, W - 1.0, top, z, 'z');
    if (beach) {
      yatai(ctx, -1.6, top, 4, PI * 0.5, P.red, 'たこ焼き');
      yatai(ctx, 1.6, top, 16, -PI * 0.5, col(0x2d7fd0), 'かき氷');
      yatai(ctx, -1.6, top, 28, PI * 0.5, col(0xf08a24), 'やきそば');
      sign(ctx, rec.name, ST.board, 0, top + 4.2, -11.6, 5.5, 's');
      for (const x of [-W, W]) B.box('metal_painted', x - 0.15, top, -11.9, x + 0.15, top + 4.6, -11.6, { col: P.white });
      B.box('metal_painted', -W, top + 3.6, -11.9, W, top + 3.75, -11.6, { col: P.white });
      for (let i = 0; i < 8; i++) chochin(ctx, -W + 0.6 + i * ((2 * W - 1.2) / 7), top + 3.55, -11.75, 0.55);
    } else {
      for (let z = 0; z < L; z += 10) {
        bollard(ctx, -W + 0.45, top, z);
        bollard(ctx, W - 0.45, top, z + 5);
      }
      ctx.vehicle(['speedboat', 'fishing_boat'], W + 4, -rec.y, 25, 0, 'parked');
      ctx.vehicle(['yacht'], -W - 6, -rec.y, 40, PI, 'parked');
    }
  }
  ctx.spot('end', 0, top, L - 3, 0);
  ctx.spot('mid', 0, top, L * 0.5, 0);
}

function* marina(ctx) {
  const { B, rec } = ctx;
  const fishing = distId(rec) === 'fishing_town' || /漁港/.test(rec.name);
  const sea = -rec.y;
  const top = sea + 0.9;
  const quay = deckTop(ctx, -6);
  // shore quay along x (built out over the water so it never clashes with the town behind)
  B.box('concrete', -55, quay - 6, -6, 55, quay, 4, { col: C.concrete, tile: 3, faces: 'nsewt' });
  B.collide(-55, quay - 6, -6, 55, quay, 4);
  if (ctx.detail) for (let x = -50; x <= 50; x += 10) bollard(ctx, x, quay, 3.4);
  yield;
  if (fishing) {
    // fishing harbour: two concrete finger quays, fish market shed, boats moored bow-in
    for (const x of [-38, 38]) {
      B.box('concrete', x - 5, quay - 6, 4, x + 5, quay, 64, { col: C.concrete, tile: 3, faces: 'nsewt' });
      B.collide(x - 5, quay - 6, 4, x + 5, quay, 64);
      if (ctx.detail) for (let z = 4; z < 60; z += 10) bollard(ctx, x + (x < 0 ? 4.5 : -4.5), quay, z);
    }
    for (let i = 0; i < 4; i++) ctx.vehicle(['fishing_boat'], i < 2 ? -27 + i * 0 : 27, sea, 44 + (i % 2) * 14, 0, 'parked');
    // fish market shed on a wide pier platform (open sides, corrugated roof)
    B.push(0, quay, 18, 0);
    B.box('concrete', -22, -6, -14, 22, 0, 12, { col: C.concrete, tile: 4, faces: 'nsewt' });
    B.collide(-22, -6, -14, 22, 0, 12);
    for (let x = -20; x <= 20; x += 8) for (const z of [-11, 9]) {
      B.box('metal_painted', x - 0.2, 0, z - 0.2, x + 0.2, 6, z + 0.2, { col: P.steel });
      B.collide(x - 0.2, 0, z - 0.2, x + 0.2, 6, z + 0.2);
    }
    S.gable(B, 'corrugated', -21, -12, 21, 10, 6, 2.2, { col: col(0x5f8fa0), over: 0.8 });
    B.collide(-21, 6, -12, 21, 6.6, 10);
    if (ctx.detail) {
      for (let i = 0; i < 6; i++) B.box('metal_painted', -15 + i * 6, 0, -2, -12 + i * 6, 0.9, 2, { col: col(0x3d8fd0) });
      sign(ctx, '北港 魚市場', ST.board, 0, 5.2, 10.3, 8, 's');
      for (let x = -16; x <= 16; x += 8) lampBox(ctx, x, 5.7, -1, 0.5, 0.06, 0.2, P.cool, 1.2);
    }
    B.pop();
    ctx.spot('market', 0, quay, 32, 0);
    ctx.spot('quay', -38, quay, 40, 0);
    return;
  }
  // marina: pontoon spine with fingers, yachts / speedboats moored
  const spineL = 80;
  B.box('wood', -1.6, top - 0.5, 10, 1.6, top, spineL, { col: col(0xb8b2a6), tile: 2, faces: 'nsewtb' });
  B.collide(-1.6, top - 0.8, 10, 1.6, top, spineL);
  // gangway down from the quay
  S.ramp(B, 'metal_painted', -1.2, 1.2, 4, 10, quay, top, 0.2, { col: P.steel });
  const fingers = [];
  for (let z = 18; z < spineL - 4; z += 12) {
    for (const sx of [-1, 1]) {
      B.box('wood', sx > 0 ? 1.6 : -11.6, top - 0.5, z - 0.8, sx > 0 ? 11.6 : -1.6, top, z + 0.8, { col: col(0xb8b2a6), tile: 2, faces: 'nsewtb' });
      B.collide(sx > 0 ? 1.6 : -11.6, top - 0.8, z - 0.8, sx > 0 ? 11.6 : -1.6, top, z + 0.8);
      fingers.push([sx, z]);
    }
  }
  yield;
  let vi = 0;
  for (const [sx, z] of fingers) {
    if (ctx.detail) {
      for (const x of [sx * 4, sx * 10]) pile(ctx, x, z + sx * 0.0, top + 1.2, 0.18, 'metal_painted', P.white);
      lampBox(ctx, sx * 11.2, top + 0.4, z, 0.08, 0.3, 0.08, P.cool, -1.5);
    }
    vi++;
    if (vi % 3 !== 0) ctx.vehicle(vi % 2 ? ['yacht'] : ['speedboat', 'jetski'], sx * 6.5, sea, z + 5.6, sx > 0 ? PI * 0.5 : -PI * 0.5, 'parked');
  }
  if (ctx.detail) {
    // marina office + sign on the quay
    B.push(-40, quay, 11, 0);
    B.box('concrete', -8, -6, -7, 8, 0, 7, { col: C.concrete, tile: 3, faces: 'nsewt' });
    B.collide(-8, -6, -7, 8, 0, 7);
    B.boxC('plaster', -6, 0, -5, 6, 3.6, 5, { col: P.white });
    B.box('roof_flat', -6.4, 3.6, -5.4, 6.4, 3.9, 5.4, { col: col(0x2a6f9e) });
    B.box('glass', -4.5, 0.8, 5, 4.5, 3, 5.06, { col: WHITE, faces: 's' });
    sign(ctx, rec.name, ST.boardW, 0, 4.4, 5.45, 7, 's');
    B.pop();
    for (let x = -50; x <= 50; x += 20) postLamp(ctx, x, -5, 4.5, { y: quay, pool: false });
  }
  ctx.spot('pontoon', 0, top, spineL - 4, 0);
  ctx.spot('office', -40, quay, 18, PI);
}

function* boat_dock(ctx) {
  const { B, rec } = ctx;
  const sea = -rec.y;
  const top = deckTop(ctx, -6);
  const L = 34;
  deck(ctx, -3, -8, 3, L, top, { key: 'wood', col: P.plank, pitch: 5, pilesX: [-2.6, 2.6], pileKey: 'wood', pileCol: P.cedar });
  // floating landing stage at the end
  B.box('metal_painted', -6, sea + 0.2, L, 6, sea + 0.7, L + 8, { col: P.steel, faces: 'nsewtb' });
  B.collide(-6, sea, L, 6, sea + 0.7, L + 8);
  S.ramp(B, 'metal_painted', -1.2, 1.2, L - 6, L + 0.5, top, sea + 0.7, 0.15, { col: P.steel });
  yield;
  if (ctx.detail) {
    rail(ctx, [[-3, -8], [-3, L - 6]], top, 1.05, { col: P.white });
    rail(ctx, [[3, -8], [3, L - 6]], top, 1.05, { col: P.white });
    for (const x of [-5.4, 5.4]) for (const z of [L + 1, L + 7]) bollard(ctx, x, sea + 0.7, z);
    // ticket booth on a side platform of the jetty
    deck(ctx, -9, -2, -3, 6, top, { key: 'wood', col: P.plank, pitch: 4, pilesX: [-8.6, -3.4], pileKey: 'wood', pileCol: P.cedar });
    B.push(-6, top, 2, PI * 0.5);
    B.boxC('plaster', -2, 0, -1.6, 2, 2.6, 1.6, { col: P.white });
    B.box('roof_flat', -2.4, 2.6, -2, 2.4, 2.85, 2, { col: col(0x2de2e6) });
    B.box('glass', -1.4, 1.0, 1.6, 1.4, 2.2, 1.66, { col: WHITE, faces: 's' });
    sign(ctx, rec.name.includes('マリン') ? 'マリンスポーツ受付' : 'ボート乗り場', ST.coral, 0, 3.2, 2.06, 3.6, 's');
    B.pop();
    for (let z = -4; z < L; z += 10) postLamp(ctx, 2.6, z, 3.4, { y: top, pool: false });
  }
  const jet = /マリン/.test(rec.name);
  ctx.vehicle(jet ? ['jetski'] : ['speedboat'], 9, sea, L + 4, PI * 0.5, 'parked');
  ctx.vehicle(jet ? ['jetski', 'speedboat'] : ['speedboat', 'fishing_boat'], -9.5, sea, L + 4, -PI * 0.5, 'parked');
  ctx.spot('jetty', 0, sea + 0.7, L + 4, 0);
  ctx.spot('booth', -4, top, 2, -PI * 0.5);
}

// ------------------------------------------------------------------------------------------------
// virtual sites: not in G.world.pois (secrets / scenery) — wind turbines, radio telescope,
// crater, shipwreck, sunken ruins, lighthouse island jetty, airfield lights, container port
// ------------------------------------------------------------------------------------------------

function* wind_turbine(ctx) {
  const { B } = ctx;
  const H = 62;
  plinth(ctx, 'concrete', -3, -3, 3, 3, 0.4, { col: C.concrete });
  S.lathe(B, 'metal_painted', 0, 0.4, 0, [[2.0, 0], [1.6, H * 0.5], [1.15, H]], { segs: ctx.lod === 2 ? 6 : 12, col: P.white });
  B.collide(-1.8, 0.4, -1.8, 1.8, 20, 1.8);
  S.boxYP(B, 'metal_painted', 0, H + 1.6, -0.8, 1.3, 1.4, 3.6, 0, 0, { col: P.white, faces: 'nsewtb' });
  beacon(ctx, 0, H + 3.1, -2.5, 0.25);
  ctx.anim({
    kind: 'rotor', x: 0, y: H + 1.6, z: 3.1, axis: 'z', speed: 1.3, phase: (ctx.rec.seed % 100) * 0.06,
    build(Bb, lod) {
      S.lathe(Bb, 'metal_painted', 0, 0, 0, [[0.9, -0.6], [0.95, 0.4], [0.1, 1.6]], { segs: 8, col: P.white });
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * PI * 2;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        const w0 = lod === 2 ? 2 : 1.1;
        const pts = [[dx * 1, dy * 1, 0.3], [dx * 26, dy * 26, 0.6]];
        S.quad4(Bb, 'metal_painted', [pts[0][0] - dy * w0, pts[0][1] + dx * w0, 0.4], [pts[0][0] + dy * w0 * 0.3, pts[0][1] - dx * w0 * 0.3, 0.4], [pts[1][0] + dy * 0.15, pts[1][1] - dx * 0.15, 0.7], [pts[1][0] - dy * 0.5, pts[1][1] + dx * 0.5, 0.7], { col: P.white, double: true });
        if (lod === 0) Bb.box('metal_painted', dx * 24 - 0.4, dy * 24 - 0.4, 0.55, dx * 24 + 0.4, dy * 24 + 0.4, 0.75, { col: P.red });
      }
    },
  });
  yield;
  if (ctx.detail) {
    B.box('metal_painted', -0.5, 0.4, 1.9, 0.5, 2.6, 2.0, { col: P.darksteel, faces: 's' });
    lampBox(ctx, 0, 2.9, 2.1, 0.12, 0.06, 0.06, P.lamp, -1.2);
  }
  ctx.spot('door', 0, 0.4, 3.2, PI);
}

function* radio_telescope(ctx) {
  const { B } = ctx;
  plinth(ctx, 'concrete', -11, -11, 11, 11, 0.4, { col: C.concrete });
  // alidade (two A-frames) + azimuth track
  B.ring('metal_painted', 0, 0.42, 0, 8.5, 9.2, { col: P.darksteel, segs: 24 });
  for (const sx of [-1, 1]) {
    S.beam(B, 'metal_painted', [sx * 6, 0.4, -5], [sx * 4.2, 14, 0], 0.9, 0.9, { col: P.white });
    S.beam(B, 'metal_painted', [sx * 6, 0.4, 5], [sx * 4.2, 14, 0], 0.9, 0.9, { col: P.white });
    B.collide(sx * 6 - 0.6, 0.4, -5.5, sx * 6 + 0.6, 4, 5.5);
  }
  B.box('metal_painted', -6.5, 0.4, -3, 6.5, 2.6, 3, { col: P.white });
  B.collide(-6.5, 0.4, -3, 6.5, 2.6, 3);
  // the dish (tilted towards the sky, slewing slowly in azimuth through the anim frame)
  ctx.anim({
    kind: 'dish', x: 0, y: 14, z: 0, axis: 'y', speed: 0.04,
    build(Bb, lod) {
      Bb.push(0, 0, 0, 0);
      const tilt = 0.75;
      const prof = [];
      for (let i = 0; i <= 6; i++) {
        const r = (i / 6) * 13;
        prof.push([r, (r * r) / 40]);
      }
      // dish built facing +y then tilted with a rotation basis (approximate with per-ring points)
      const ax = S.basis(0, tilt - PI / 2);
      const P2 = (x, y, z) => S.vadd(S.vadd(S.vmul(ax[0], x), S.vmul(ax[1], y)), S.vmul(ax[2], z));
      const segs = lod === 2 ? 8 : 20;
      const grid = [];
      for (let j = 0; j < prof.length; j++) {
        const row = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * PI * 2;
          row.push(S.vadd(P2(Math.cos(a) * prof[j][0], prof[j][1], Math.sin(a) * prof[j][0]), [0, 1.5, 0]));
        }
        grid.push(row);
      }
      S.surface(Bb, 'metal_painted', grid, { col: col(0xeef0f2), double: true });
      if (lod !== 2) {
        // feed legs + receiver
        const f = S.vadd(P2(0, 9, 0), [0, 1.5, 0]);
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * PI * 2 + 0.4;
          S.beam(Bb, 'metal_painted', S.vadd(P2(Math.cos(a) * 10, 2.5, Math.sin(a) * 10), [0, 1.5, 0]), f, 0.2, 0.2, { col: P.white });
        }
        Bb.box('metal_painted', f[0] - 0.6, f[1] - 0.6, f[2] - 0.6, f[0] + 0.6, f[1] + 0.6, f[2] + 0.6, { col: P.steel, faces: 'nsewtb' });
        Bb.box('metal_painted', -1.2, -1.2, -1.2, 1.2, 1.6, 1.2, { col: P.white, faces: 'nsewtb' });
      }
      Bb.pop();
    },
  });
  B.collide(-3, 12, -3, 3, 15.5, 3);
  yield;
  if (ctx.detail) {
    B.push(12, 0.4, 6, 0);
    B.boxC('plaster', -3, 0, -2.5, 3, 3, 2.5, { col: col(0xd8d4cc) });
    B.box('roof_flat', -3.2, 3, -2.7, 3.2, 3.2, 2.7, { col: C.grey });
    sign(ctx, '電波望遠鏡 観測所', ST.board, 0, 2.5, 2.65, 3.4, 's');
    B.pop();
  }
  ctx.spot('door', 12, 0.4, 9.5, PI);
  ctx.spot('dish', 0, 0.4, 0, 0);
}

function* crater(ctx) {
  const { B } = ctx;
  // lava lake + crust plates on the crater floor, steam vents, warning signs on the rim path
  const R = 34;
  const ly = gy(ctx, 0, 0) + 0.6;
  // (lathe profiles run inward so the faces point up)
  S.lathe(B, 'int_glow', 0, ly, 0, [[R, 0.05], [0, 0]], { segs: 28, col: [3.2, 0.9, 0.12], glow: 2.6 });
  // crust plates (dark rock islands)
  for (let i = 0; i < (ctx.detail ? 14 : 5); i++) {
    const a = i * 2.39996;
    const r = 6 + ((i * 7) % 24);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const s = 2 + (i % 4);
    S.lathe(B, 'concrete', x, ly - 0.2, z, [[s, 0], [s * 0.7, 0.45], [0, 0.6]], { segs: 6, col: col(0x1c1a19), flat: true });
  }
  // rim of the lake: glowing cracks then dark rock
  S.lathe(B, 'concrete', 0, ly - 0.4, 0, [[R + 14, -1.5], [R + 9, 0.2], [R + 2, 0.9], [R - 0.5, 0.5]], { segs: 28, col: col(0x2a2624), flat: true });
  ctx.hazard(-R, -R, R, R, ly + 1.5);
  if (ctx.detail) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * PI * 2 + 0.3;
      ctx.fx({ preset: 'steam', x: Math.cos(a) * (R + 6), y: ly + 0.6, z: Math.sin(a) * (R + 6), rate: 3, scale: 3, range: 500 });
    }
    ctx.fx({ preset: 'ember', x: 0, y: ly + 1, z: 0, rate: 6, scale: 2, range: 400 });
    ctx.fx({ preset: 'smoke', x: 8, y: ly + 1, z: -6, rate: 2, scale: 5, range: 900 });
  }
  ctx.spot('lava', 0, ly, 0, 0);
}

function* shipwreck(ctx) {
  const { B } = ctx;
  // a rusted coastal freighter lying on the sea bed, broken in two, listing
  const bed = gy(ctx, 0, 0);
  const rust = col(0x6b3a22);
  const dark = col(0x2a2522);
  B.push(0, bed + 0.5, 0, 0.12);
  for (const [z0, z1, roll, dy] of [[-24, 2, 0.28, 0], [3, 22, -0.18, -0.6]]) {
    const ax = S.basis(0, 0);
    void ax;
    const zc = (z0 + z1) * 0.5;
    // hull: tapered lathe-ish box (two obox + bow wedge)
    S.obox(B, 'metal_painted', [0, 2.6 + dy, zc], [[Math.cos(roll), Math.sin(roll), 0], [-Math.sin(roll), Math.cos(roll), 0], [0, 0, 1]], 4.8, 2.6, (z1 - z0) * 0.5, { col: rust, faces: 'ewtsn' });
    B.collide(-4.8, dy, z0, 4.8, 5.2 + dy, z1);
  }
  S.poly(B, 'metal_painted', [[-4.6, 0, 22], [4.6, 0, 22], [0, 2, 30]], { col: rust, double: true });
  S.poly(B, 'metal_painted', [[-4.6, 5.0, 22], [0, 5.6, 30], [4.6, 5.0, 22]], { col: dark, double: true });
  B.box('metal_painted', -3.5, 5.2, -20, 3.5, 10, -12, { col: col(0x8a7a6a) });
  B.collide(-3.5, 5.2, -20, 3.5, 10, -12);
  B.cyl('metal_painted', 0, 10, -16, 1.1, 4.5, { col: dark, segs: 8 });
  if (ctx.detail) {
    for (let i = 0; i < 4; i++) B.box('glass', -3.3 + i * 1.7, 8, -12.02, -2.3 + i * 1.7, 9, -11.96, { col: col(0x445566), faces: 's' });
    S.beam(B, 'metal_painted', [0, 5.2, 8], [1.5, 16, 12], 0.35, 0.35, { col: rust });
    S.beam(B, 'metal_painted', [1.5, 16, 12], [-1, 9, 18], 0.12, 0.12, { col: dark });
    ctx.fx({ preset: 'bubbles', x: 1, y: 6, z: -4, rate: 1.5, scale: 1, range: 60 });
  }
  B.pop();
  ctx.spot('wreck', 0, bed + 6, -16, 0);
}

function* ruins(ctx) {
  const { B } = ctx;
  // sunken shrine ruins: a toppled stone torii, column stumps, a stair, scattered blocks
  const bed = gy(ctx, 0, 0);
  const st = col(0x7d8a86);
  const moss = col(0x4f6b55);
  B.box('concrete', -10, bed - 1, -10, 10, bed + 0.6, 10, { col: moss, tile: 2 });
  B.collide(-10, bed - 1, -10, 10, bed + 0.6, 10);
  for (let i = 0; i < 4; i++) S.stairs(B, 'concrete', -3, 3, 10 + i * 0.01, 14, bed - 0.6, bed + 0.6, { col: st, n: 4 });
  const cols = [[-7, -7, 6], [7, -7, 3], [-7, 7, 2.2], [7, 7, 4.5], [-7, 0, 1.2], [7, 0, 5.2]];
  for (const [x, z, h] of cols) {
    B.cyl('concrete', x, bed + 0.6, z, 0.75, h, { col: st, segs: 10 });
    B.collide(x - 0.7, bed + 0.6, z - 0.7, x + 0.7, bed + 0.6 + h, z + 0.7);
  }
  // fallen torii lying across the plaza
  B.push(0, bed + 1.2, -2, 0.5);
  B.cylZ('concrete', -2.8, 0, -4, 4, 0.5, { col: st, segs: 8 });
  B.cylZ('concrete', 2.8, 0, -4, 4, 0.5, { col: st, segs: 8 });
  B.box('concrete', -4.6, 0.7, 3.8, 4.6, 1.3, 4.8, { col: st });
  B.pop();
  if (ctx.detail) {
    for (let i = 0; i < 9; i++) {
      const a = i * 1.7;
      const r = 4 + (i % 5) * 1.6;
      B.box('concrete', Math.cos(a) * r - 0.5, bed + 0.6, Math.sin(a) * r - 0.4, Math.cos(a) * r + 0.6, bed + 1.2, Math.sin(a) * r + 0.5, { col: i % 2 ? st : moss });
    }
    ctx.fx({ preset: 'bubbles', x: 0, y: bed + 1, z: 0, rate: 1, scale: 1, range: 50 });
  }
  ctx.spot('altar', 0, bed + 0.6, -6, PI);
}

function* isle_pier(ctx) {
  const { B } = ctx;
  const top = deckTop(ctx, -4);
  // runs out past the surf line into ~5 m of water (shallow water reads as sand)
  const L = 50;
  deck(ctx, -2, -6, 2, L, top, { key: 'wood', col: P.plank, pitch: 5, pilesX: [-1.7, 1.7], pileKey: 'wood', pileCol: P.cedar });
  deck(ctx, -2, L - 8, 6, L, top, { key: 'wood', col: P.plank, pitch: 5, pilesX: [-1.7, 5.7], pileKey: 'wood', pileCol: P.cedar });
  const g0 = gy(ctx, 0, -8);
  if (top - g0 > 0.3) S.stairs(B, 'concrete', -2, 2, -10, -6, g0, top, { col: C.concrete });
  if (ctx.detail) {
    rail(ctx, [[-2, -6], [-2, L], [6, L]], top, 1.0, { col: P.white });
    for (const z of [10, 24, 38]) bollard(ctx, 1.6, top, z);
    for (const z of [L - 7, L - 1]) bollard(ctx, 5.6, top, z);
    lampBox(ctx, -1.7, top + 2.6, L - 1, 0.15, 0.2, 0.15, P.greenHot, 1.5);
    B.cyl('metal_painted', -1.7, top, L - 1, 0.06, 2.4, { col: P.white, segs: 6 });
    for (const z of [8, 28]) postLamp(ctx, -1.7, z, 3.2, { y: top, pool: false });
  }
  ctx.vehicle(['speedboat'], 9.5, -ctx.rec.y, L - 6, PI, 'parked');
  ctx.spot('jetty', 2, top, L - 4, 0);
}

function* airfield(ctx) {
  const { B, rec } = ctx;
  const d = rec.poi.data || {};
  const half = (d.width || 45) * 0.5 + 1.5;
  const L = rec.d;
  const end = d.end || 0; // -1: first piece (threshold at −z), 1: last piece
  // lamps grow with distance so the rows still read at night from afar (bloom does the rest).
  // Airfield lighting burns day and night (always-on glow, base level by day): the edge rows read
  // as bright points on a dark post against the pale concrete, not as grey boxes
  const big = ctx.lod === 2 ? 7 : ctx.lod === 1 ? 3.5 : 2.4;
  const step = ctx.lod === 2 ? 60 : 30;
  for (let z = -L / 2 + 10; z <= L / 2 - 5; z += step) {
    for (const x of [-half, half]) {
      const y = gy(ctx, x, z);
      if (ctx.detail) B.cyl('metal_painted', x, y, z, 0.09, 0.35, { col: P.darksteel, segs: 4 });
      // caution zone: the end pieces burn amber (the classic last-600 m yellow), white elsewhere
      lampBox(ctx, x, y + 0.3 + 0.08 * big, z, 0.14 * big, 0.08 * big, 0.14 * big, end ? [3.2, 2.1, 0.5] : [2.8, 2.6, 1.7], 2.6);
    }
  }
  yield;
  if (end) {
    const zt = end < 0 ? -L / 2 + 4 : L / 2 - 4;
    // threshold bar (green) + approach lights beyond (red / white crossbars)
    for (let x = -half + 2; x <= half - 2; x += 3) lampBox(ctx, x, gy(ctx, x, zt) + 0.3, zt, 0.25 * big, 0.12 * big, 0.25 * big, P.greenHot, 1.9);
    // (end −1: the threshold is at the piece's −z edge, so "beyond" is further −z, and back)
    for (let k = 1; k <= 6; k++) {
      const z = zt + end * (k * 30);
      for (let x = -6; x <= 6; x += 3) {
        const y = gy(ctx, x, z);
        if (ctx.detail) B.cyl('metal_painted', x, y, z, 0.07, 1.2, { col: col(0xd85a1a), segs: 4 });
        lampBox(ctx, x, y + 1.3, z, 0.2 * big, 0.12 * big, 0.2 * big, k > 4 ? P.redHot : [3, 2.8, 2], 1.9);
      }
    }
    // PAPI (4 boxes, left side, 60 m in from the threshold, lamps facing the approach)
    for (let i = 0; i < 4; i++) {
      const x = -half - 12 - i * 9;
      const z = zt - end * 60;
      const y = gy(ctx, x, z);
      B.box('metal_painted', x - 1, y, z - 0.6, x + 1, y + 0.9, z + 0.6, { col: P.white });
      lampBox(ctx, x, y + 0.6, z + end * 0.62, 0.5 * big, 0.2 * big, 0.04, i < 2 ? P.redHot : P.whiteHot, 2.2);
    }
  }
  // spots: runway centre line at the piece centre (+ the threshold on the end pieces)
  ctx.spot('runway', 0, gy(ctx, 0, 0), 0, 0);
  if (end) ctx.spot('threshold', 0, gy(ctx, 0, end < 0 ? -L / 2 + 6 : L / 2 - 6), end < 0 ? -L / 2 + 6 : L / 2 - 6, end < 0 ? 0 : PI);
  yield;
}

/** the virtual sites, computed once from the world (deterministic) */
export function virtualPois(W) {
  const out = [];
  const groundOf = (x, z) => {
    const g = W.groundAt ? W.groundAt(x, z) : W.heightAt(x, z);
    return Number.isFinite(g) ? g : 0;
  };
  const R = G.roads;
  const onRoad = (x, z, r) => {
    if (!R || !R.isOnRoad) return false;
    for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (R.isOnRoad(x + dx, z + dz)) return true;
    return false;
  };
  const densityOf = (x, z) => {
    const V = G.vegetation;
    if (!V || !V.densityAt) return 0;
    const d = V.densityAt(x, z);
    return Number.isFinite(d) ? d : 0;
  };
  const add = (id, type, name, x, z, yaw, data, y) => out.push({ id: 'lmv_' + id, type, name, x, y: y !== undefined ? y : groundOf(x, z), z, yaw: yaw || 0, data: data || {}, virtual: true, district: null });
  const sites = W.sites || {};
  // wind turbines along the eastern ridge of the main range
  {
    const a = [2150, -4080];
    const b = [3050, -4430];
    const n = 6;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      let bx = a[0] + (b[0] - a[0]) * t;
      let bz = a[1] + (b[1] - a[1]) * t;
      let best = -Infinity;
      let px = bx;
      let pz = bz;
      for (let o = -120; o <= 120; o += 15) {
        const x = bx + o * 0.36;
        const z = bz + o * 0.93;
        // high ground in a clearing (natural tree cover would swallow the tower base)
        const h = W.heightAt(x, z);
        let dens = 0;
        for (const [ex, ez] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]]) dens = Math.max(dens, densityOf(x + ex, z + ez));
        const score = h - dens * 260;
        if (score > best && h > 30 && !W.isWater(x, z) && !onRoad(x, z, 14)) {
          best = score;
          px = x;
          pz = z;
        }
      }
      if (best > -Infinity) add('turbine_' + k++, 'wind_turbine', '無限風の丘 風車', px, pz, Math.PI * 0.85);
    }
  }
  // radio telescope on the summit plateau
  {
    const pk = sites.peak || { x: -700, z: -2970 };
    for (const [dx, dz] of [[90, -110], [110, -70], [60, -140], [-60, -120]]) {
      const x = pk.x + dx;
      const z = pk.z + dz;
      if (!onRoad(x, z, 20)) {
        add('telescope', 'radio_telescope', '無限岳 電波望遠鏡', x, z, 0.5);
        break;
      }
    }
  }
  // volcano crater floor
  if (sites.crater) {
    let bx = sites.crater.x;
    let bz = sites.crater.z;
    let low = Infinity;
    for (let dz = -60; dz <= 60; dz += 20) for (let dx = -60; dx <= 60; dx += 20) {
      const h = W.heightAt(sites.crater.x + dx, sites.crater.z + dz);
      if (h < low) {
        low = h;
        bx = sites.crater.x + dx;
        bz = sites.crater.z + dz;
      }
    }
    add('crater', 'crater', '焔島火口 溶岩湖', bx, bz, 0);
  }
  // shipwreck off the beach + sunken ruins off 弁天島 (sea bed 7–18 m deep)
  const seaSpot = (cx, cz, r0, r1, dMin, dMax) => {
    for (let r = r0; r <= r1; r += 20) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const x = cx + Math.sin(a) * r;
        const z = cz + Math.cos(a) * r;
        const h = W.heightAt(x, z);
        if (-h >= dMin && -h <= dMax) return [x, z];
      }
    }
    return null;
  };
  {
    const b = sites.beach || { x: -100, z: 2700 };
    const p = seaSpot(b.x - 300, b.z + 120, 150, 700, 8, 16);
    if (p) add('wreck', 'shipwreck', '沈没船 第三むげん丸', p[0], p[1], 0.9);
    const bt = sites.shrine_benten || { x: 2500, z: 3500 };
    const q = seaSpot(bt.x, bt.z, 120, 600, 9, 18);
    if (q) add('ruins', 'ruins', '海底遺跡', q[0], q[1], 0.3);
  }
  // lighthouse island jetty: nearest shore from the lighthouse, pointing out to sea
  if (sites.lighthouse) {
    const L = sites.lighthouse;
    let best = null;
    // shoreline per direction; prefer a short walk from the lighthouse with deep water at the
    // jetty head (30 m out), so the boat floats and the deck does not end on a sand flat
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      for (let r = 30; r < 420; r += 4) {
        const x = L.x + Math.sin(a) * r;
        const z = L.z + Math.cos(a) * r;
        if (W.heightAt(x, z) < 0.25) {
          const depth = -W.heightAt(L.x + Math.sin(a) * (r + 30), L.z + Math.cos(a) * (r + 30));
          const score = r + (depth < 2 ? 400 + (2 - depth) * 100 : 0);
          if (!best || score < best.score) best = { score, r, a, x: L.x + Math.sin(a) * (r - 4), z: L.z + Math.cos(a) * (r - 4) };
          break;
        }
      }
    }
    if (best) add('isle_pier', 'isle_pier', '白灯島 桟橋', best.x, best.z, best.a);
  }
  // airfield lights in pieces along the runway
  if (sites.runway) {
    const rw = sites.runway;
    const n = 6;
    const len = rw.length || 1800;
    const piece = len / n;
    const dx = Math.sin(rw.yaw);
    const dz = Math.cos(rw.yaw);
    for (let i = 0; i < n; i++) {
      const s = -len / 2 + (i + 0.5) * piece;
      add('airfield_' + i, 'airfield', 'ムゲン空港 灯火', rw.x + dx * s, rw.z + dz * s, rw.yaw, { width: rw.width || 45, end: i === 0 ? -1 : i === n - 1 ? 1 : 0, piece });
    }
  }
  // container terminal on a reclaimed quay out in the port bay (causeway back to the beach); the
  // beach and shallows west of the causeway stay open
  {
    const pt = sites.port || { x: 2900, z: -380 };
    add('container_port', 'container_port', 'ムゲン港 コンテナターミナル', pt.x + 322, pt.z - 245, 1.045, null, 0);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// registry
// ------------------------------------------------------------------------------------------------

const SMALL_BUILDERS = { lighthouse, observatory, radio_tower, viewpoint, stunt_jump, race_start, pier, marina, boat_dock, wind_turbine, radio_telescope, crater, shipwreck, ruins, isle_pier, airfield };

export const GREAT_BUILDERS = Object.assign({}, SMALL_BUILDERS, CIVIC_BUILDERS, BIG_BUILDERS);

/** footprints of lotless POIs [w, d] (lot frame, centred on the POI) */
export const GREAT_LOTLESS = {
  lighthouse: [36, 36], observatory: [46, 46], radio_tower: [28, 28], viewpoint: [16, 12], stunt_jump: [8, 22], race_start: [36, 16],
  pier: [24, 300], marina: [120, 150], boat_dock: [30, 90], wind_turbine: [10, 10], radio_telescope: [36, 36], crater: [100, 100],
  shipwreck: [16, 60], ruins: [32, 32], isle_pier: [16, 110], airfield: [110, 300], container_port: [300, 130],
  shrine: [26, 44], temple: [34, 40], dam: [250, 60],
};

/** types with an LOD1 shell (everything stage 2 builds) */
export const GREAT_SHELL = new Set(Object.keys(GREAT_BUILDERS));

/** types also visible in the LOD2 ring (silhouettes players navigate by) */
export const GREAT_FAR = new Set(['ferris_wheel', 'stadium', 'airport_terminal', 'hangar', 'radio_tower', 'lighthouse', 'observatory', 'military_base', 'prison', 'dam', 'train_station', 'temple', 'container_port', 'wind_turbine', 'radio_telescope', 'airfield', 'crater']);

/** restricted landmarks → police zones */
export const ZONE_TYPES = { military_base: { kind: 'military', level: 4, margin: 12 }, prison: { kind: 'prison', level: 2, margin: 6 } };
