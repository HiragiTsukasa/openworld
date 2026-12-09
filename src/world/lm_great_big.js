// MUGEN CITY — landmarks stage 2: the big sites (generators, lot frame).
// airport terminal (+ control tower, jet bridges, radar, fuel farm), hangars, container port
// (virtual: reclaimed quay, gantry cranes, stacks, moored ship), military base, prison.
// Kit and conventions: lm_gkit.js / lm_great.js.

import { WHITE, col } from './lm_geom.js';
import * as K from './lm_kit.js';
import * as S from './lm_shapes.js';
import { P, ST, C, gy, beacon, lampBox, postLamp, bollard } from './lm_gkit.js';

const PI = Math.PI;

/** archEnd(B, key, x0, x1, z, y, rise, col, dir, cutBelow) — gable fill of a barrel vault end (above `cutBelow`) */
function archEnd(B, key, x0, x1, z, y, rise, c, dir, cutBelow) {
  const hw = (x1 - x0) * 0.5;
  const xm = (x0 + x1) * 0.5;
  const R = (hw * hw + rise * rise) / (2 * rise);
  const yc = y + rise - R;
  const th = Math.asin(Math.min(1, hw / R));
  const segs = 10;
  const cut = cutBelow !== undefined ? cutBelow : y;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const a = -th + (2 * th * i) / segs;
    const py = yc + Math.cos(a) * R;
    if (py >= cut) pts.push([xm + Math.sin(a) * R, py, z]);
  }
  if (cutBelow !== undefined && pts.length >= 2) {
    // close the band along the cut line
    const first = pts[0];
    const last = pts[pts.length - 1];
    pts.unshift([first[0], cut, z]);
    pts.push([last[0], cut, z]);
  } else {
    pts.unshift([x0, y, z]);
    pts.push([x1, y, z]);
  }
  if (pts.length < 3) return;
  S.poly(B, key, dir > 0 ? pts : pts.slice().reverse(), { col: c, tile: 3 });
}

/** floodlight mast with a light bank facing `yaw` */
function mast(ctx, x, z, h, yaw, y0) {
  const { B } = ctx;
  const y = y0 || 0;
  B.cyl('metal_painted', x, y, z, 0.35, h, { col: P.steel, segs: 8, r2: 0.22 });
  B.collide(x - 0.35, y, z - 0.35, x + 0.35, y + h, z + 0.35);
  B.push(x, y + h, z, yaw);
  B.box('metal_painted', -1.8, -0.2, -0.3, 1.8, 1.4, 0.3, { col: P.darksteel, faces: 'nsewtb' });
  lampBox(ctx, 0, 0.6, 0.32, 1.6, 0.6, 0.03, [3.2, 3.1, 2.8], -2.6);
  B.pop();
  if (ctx.detail) beacon(ctx, x, y + h + 1.4, z, 0.18);
}

/** chain-link fence with barbed wire along a lot-frame polyline (open at `gaps` [[a, b] along x]) */
function fence(ctx, pts, h, opts) {
  const { B } = ctx;
  const o = opts || {};
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const L = Math.hypot(bx - ax, bz - az);
    const yaw = Math.atan2(bx - ax, bz - az);
    const n = Math.max(1, Math.round(L / 4));
    if (ctx.detail) {
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n;
        const z = az + ((bz - az) * k) / n;
        B.box('metal_painted', x - 0.05, 0, z - 0.05, x + 0.05, h + 0.5, z + 0.05, { col: P.steel });
      }
      // mesh panel (see-through look: thin dark wires) + barbed coil on top
      for (const y of [0.15, h * 0.5, h]) S.beam(B, 'metal_painted', [ax, y, az], [bx, y, bz], 0.04, 0.04, { col: P.steel });
      const m = Math.max(2, Math.round(L / 0.5));
      for (let k = 0; k < m; k++) {
        const t0 = k / m;
        const t1 = (k + 1) / m;
        S.beam(B, 'metal_painted', [ax + (bx - ax) * t0, 0.15, az + (bz - az) * t0], [ax + (bx - ax) * t1, h, az + (bz - az) * t1], 0.015, 0.015, { col: col(0x9aa2a8) });
      }
      const coil = [];
      const nc = Math.max(4, Math.round(L / 0.6));
      for (let k = 0; k <= nc; k++) {
        const t = k / nc;
        const a = k * 1.9;
        coil.push([ax + (bx - ax) * t + Math.cos(yaw) * Math.cos(a) * 0.3, h + 0.5 + Math.sin(a) * 0.3, az + (bz - az) * t - Math.sin(yaw) * Math.cos(a) * 0.3]);
      }
      S.tube(B, 'metal_painted', coil, 0.02, { segs: 3, col: col(0xb0b8be) });
    } else if (o.far) S.beam(B, 'metal_painted', [ax, h * 0.5, az], [bx, h * 0.5, bz], 0.1, h, { col: col(0x8a9298) });
    S.collideO(B, (ax + bx) * 0.5, (h + 0.5) * 0.5, (az + bz) * 0.5, 0.1, (h + 0.5) * 0.5, L * 0.5, yaw, 0);
  }
}

/** watch tower: four legs, cabin, searchlight sweeping at night */
function watchTower(ctx, x, z, h, yaw, concrete) {
  const { B } = ctx;
  if (concrete) {
    B.boxC('concrete', x - 1.8, 0, z - 1.8, x + 1.8, h, z + 1.8, { col: col(0xb8b2a6), tile: 2 });
  } else {
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      S.beam(B, 'metal_painted', [x + sx * 2.2, 0, z + sz * 2.2], [x + sx * 1.5, h, z + sz * 1.5], 0.22, 0.22, { col: P.olive });
      B.collide(x + sx * 2.2 - 0.2, 0, z + sz * 2.2 - 0.2, x + sx * 2.2 + 0.2, 3, z + sz * 2.2 + 0.2);
    }
  }
  B.box(concrete ? 'concrete' : 'wood', x - 2, h, z - 2, x + 2, h + 0.3, z + 2, { col: concrete ? col(0xb8b2a6) : col(0x6a6a50), faces: 'nsewtb' });
  B.box('metal_painted', x - 2, h + 0.3, z - 2, x + 2, h + 1.2, z + 2, { col: concrete ? col(0xd2cdc2) : P.olive });
  B.box('glass', x - 1.9, h + 1.2, z - 1.9, x + 1.9, h + 2.4, z + 1.9, { col: col(0x506070), faces: 'nsew' });
  B.box('metal_painted', x - 2.4, h + 2.4, z - 2.4, x + 2.4, h + 2.7, z + 2.4, { col: concrete ? col(0x6a6e72) : col(0x4e5a40), faces: 'nsewtb' });
  B.collide(x - 2, h, z - 2, x + 2, h + 2.7, z + 2);
  lampBox(ctx, x, h + 1.8, z, 1.2, 0.4, 1.2, [1.5, 1.4, 1.1], -1.2);
  if (ctx.detail) {
    ctx.anim({ kind: 'beam', single: true, tilt: 0.12, x, y: h + 2.9, z, axis: 'y', speed: 0.35 + (Math.abs(x * 7 + z) % 10) * 0.02, phase: x * 0.1, len: 110, r0: 0.3, r1: 6, rgb: [0.08, 0.078, 0.065], yaw: yaw || 0,
      build(Bb) {
        Bb.box('metal_painted', -0.5, -0.3, -0.3, 0.4, 0.3, 0.3, { col: P.darksteel });
        Bb.box('int_glow', 0.4, -0.25, -0.25, 0.46, 0.25, 0.25, { col: [4, 3.8, 3.2], glow: -3, faces: 'e' });
      } });
  }
}

// ------------------------------------------------------------------------------------------------
// airport terminal ムゲン空港
// ------------------------------------------------------------------------------------------------

function* airport_terminal(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const tx = Math.min(150, hw - 40);
  // airside façade 1 m behind the airliner noses. The stand geometry is owned by transit: see
  // airportStandOffsets in src/entities/trf_air.js (stands at the terminal POI x and x ± 84, offset
  // clamp(|terminal POI − runway| − 58, taxiway + 62, taxiway + 84) from the runway centreline with
  // the taxiway 170 m out, liner nose 19 m ahead of the stand, east-west runway). The numbers
  // below mirror it; change both together.
  let za = -hd + 2;
  const rw = rec.poi.data && rec.poi.data.runway;
  if (rw && Number.isFinite(rw.z)) {
    const side = Math.sign(rec.poi.z - rw.z) || 1;
    const sv = Math.min(170 + 84, Math.max(170 + 62, Math.abs(rec.poi.z - rw.z) - 58));
    const nose = rw.z + side * (sv + 19);
    za = Math.max(-hd + 2, Math.min(-hd + 50, (nose + side * 1.5 - rec.cz) * Math.cos(rec.yaw)));
  }
  const zl = za + 34;
  const H = 15;
  // forecourt / apron slab
  B.flat('concrete', -hw + 0.3, -hd + 0.3, hw - 0.3, za, 0.03, { col: col(0xb9bcbc), tile: 8 });
  B.flat('asphalt', -hw + 0.3, za, hw - 0.3, hd - 0.3, 0.02, { col: WHITE, tile: 5 });
  // airside apron: terrain-following concrete from the lot edge to the parallel taxiway
  if (!ctx.dry) {
    const ax = tx + 26;
    const cell = ctx.lod === 2 ? 48 : ctx.lod ? 24 : 12;
    const ay = (x, z) => gy(ctx, x, z) + 0.07;
    for (let x = -ax; x < ax - 0.01; x += cell) {
      for (let z = -hd - 56; z < -hd + 0.2 - 0.01; z += cell) {
        const x1 = Math.min(ax, x + cell);
        const z1 = Math.min(-hd + 0.2, z + cell);
        S.quad4(B, 'concrete', [x, ay(x, z1), z1], [x1, ay(x1, z1), z1], [x1, ay(x1, z), z], [x, ay(x, z), z], { col: col(0xb9bcbc), tile: 8 });
      }
    }
  }
  // hall: glass curtain walls both sides, wave roof
  B.box('concrete', -tx, 0, za, tx, 0.6, zl, { col: C.concrete, faces: 'nsewt' });
  B.box('glass', -tx, 0.6, za, tx, H, zl, { col: WHITE, faces: 'nsew' });
  B.collide(-tx, 0, za, tx, H, zl);
  B.push(0, H, (za + zl) * 0.5, PI / 2);
  S.vault(B, 'metal_painted', -(zl - za) * 0.5 - 5, (zl - za) * 0.5 + 5, -tx - 4, tx + 4, 0, 6.5, { segs: ctx.lod === 2 ? 4 : 10, col: col(0xe9edf0), inner: col(0x9aa3ab), ends: 'metal_painted', endCol: col(0xd5dbe0) });
  B.pop();
  B.box('metal_painted', -tx - 4, H - 0.6, za - 5, tx + 4, H, zl + 5, { col: col(0x3a4048), faces: 'nsewb' });
  // night glow inside the hall (behind the glass)
  lampBox(ctx, 0, H - 1.4, (za + zl) * 0.5, tx - 1, 0.1, (zl - za) * 0.5 - 1, [1.6, 1.5, 1.3], ctx.lod ? -1.4 : 1.0);
  if (ctx.lod === 2) {
    B.cyl('concrete', hw - 22, 0, za + 28, 3.5, 52, { col: C.concrete, segs: 8 });
    S.lathe(B, 'glass', hw - 22, 52, za + 28, [[4.2, 0], [5.6, 3], [5.6, 5.5]], { segs: 8, col: WHITE });
    return;
  }
  yield;
  if (ctx.detail) {
    for (let x = -tx; x <= tx + 0.01; x += 6) {
      B.box('metal_painted', x - 0.15, 0.6, za - 0.12, x + 0.15, H, za + 0.05, { col: P.darksteel });
      B.box('metal_painted', x - 0.15, 0.6, zl - 0.05, x + 0.15, H, zl + 0.12, { col: P.darksteel });
    }
    for (const y of [5.4, 10.2]) {
      B.box('metal_painted', -tx, y - 0.2, za - 0.15, tx, y + 0.2, za, { col: P.darksteel });
      B.box('metal_painted', -tx, y - 0.2, zl, tx, y + 0.2, zl + 0.15, { col: P.darksteel });
      lampBox(ctx, 0, y - 0.25, (za + zl) * 0.5, tx - 2, 0.04, (zl - za) * 0.5 - 2, [1.4, 1.3, 1.1], -1.2);
    }
    // departure gates inside (signs seen through the glass) + mezzanine floor
    B.box('concrete', -tx + 1, 5.2, za + 8, tx - 1, 5.6, zl - 1, { col: C.grey, faces: 'tb' });
    // landside: drop-off canopy, kerb, name on the roof
    B.box('metal_painted', -tx + 10, 6.8, zl, tx - 10, 7.3, zl + 14, { col: col(0xf0f2f4), faces: 'nsewtb' });
    for (let x = -tx + 14; x < tx - 10; x += 24) B.boxC('metal_painted', x - 0.3, 0, zl + 12.5, x + 0.3, 6.8, zl + 13.1, { col: P.darksteel });
    lampBox(ctx, 0, 6.75, zl + 7, tx - 12, 0.04, 5, P.lamp, 1.2);
    B.box('concrete', -tx + 10, 0, zl + 1, tx - 10, 0.18, zl + 5, { col: C.concrete, faces: 'nsewt' });
    for (let x = -tx + 12; x < tx - 10; x += 8) B.line('mark', x, zl + 9, x + 4, zl + 9, 0.05, 0.15, { col: C.white });
    K.signBoard(ctx, 0, H + 3.2, zl + 3.2, 46, 's', ctx.sign('ムゲン空港 MUGEN AIRPORT', ST.boardW), { h: 5.2, depth: 0.3 });
    for (let x = -60; x <= 60; x += 40) K.signBoard(ctx, x, 9, zl + 0.2, 10, 's', ctx.sign(x < 0 ? '国内線 出発' : x > 0 ? '国際線 出発' : '到着ロビー', ST.board), { h: 1.4 });
    for (const x of [-48, -24, 0, 24, 48]) K.slidingDoor(ctx, x, zl, 3.2, 2.7, 's', {});
    // parking with bays + lamps
    const pz0 = zl + 18;
    for (let x = -tx + 6; x < tx - 6; x += 2.6) {
      B.line('mark', x, pz0, x, pz0 + 5, 0.05, 0.12, { col: C.white });
      B.line('mark', x, hd - 7, x, hd - 2, 0.05, 0.12, { col: C.white });
    }
    for (let x = -tx + 10; x < tx; x += 36) postLamp(ctx, x, pz0 + 10, 9);
    yield;
    // airside: jet bridges to the forward left door of the liner at each stand (x 5 m off the
    // stand centre line, cab 6–9 m out from the façade, beside the nose)
    for (const x of [-84, 0, 84]) {
      if (Math.abs(x) > tx - 6) continue;
      B.push(x + 5, 0, za, 0);
      const zEnd = -9;
      B.box('metal_painted', -1.6, 4.2, zEnd + 3, 1.6, 7.2, 0, { col: col(0xc9ced3), faces: 'nsewtb' });
      B.box('glass', -1.62, 5.0, zEnd + 3.5, 1.62, 6.6, -0.5, { col: WHITE, faces: 'ew' });
      B.box('metal_painted', -2.4, 3.8, zEnd, 2.4, 7.6, zEnd + 3, { col: col(0xb4bbc2), faces: 'nsewtb' });
      B.box('metal_painted', -1.8, 4.6, zEnd - 0.6, 1.8, 7.2, zEnd, { col: P.darksteel, faces: 'nsewtb' });
      const wy = gy(ctx, x + 5, za + zEnd + 1.5);
      B.cyl('metal_painted', 0, wy, zEnd + 1.5, 0.45, 3.8 - wy, { col: P.darksteel, segs: 8 });
      B.box('metal_painted', -1.6, wy, zEnd + 0.6, 1.6, wy + 0.9, zEnd + 2.4, { col: P.darksteel });
      for (const s of [-1, 1]) B.cylZ('metal_painted', s * 1.1, wy + 0.4, zEnd + 0.8, zEnd + 1.2, 0.4, { col: P.black, segs: 8 });
      B.collide(-2.4, 3.8, zEnd - 0.6, 2.4, 7.6, 0);
      B.collide(-0.5, wy, zEnd + 1, 0.5, 3.8, zEnd + 2);
      lampBox(ctx, 0, 7.15, (zEnd + 3) * 0.5, 0.1, 0.03, 2.5, [1.4, 1.6, 1.8], -1.2);
      B.pop();
      // stand markings: lead-in line from the taxiway (terrain-following pieces) + nose stop bar
      for (let z = za - 6; z > -hd - 56; z -= 9) B.line('mark', x, z, x, Math.max(-hd - 56, z - 9), Math.max(0, gy(ctx, x, z - 4.5)) + 0.12, 0.25, { col: C.yellow });
      B.line('mark', x - 3, za - 5.5, x + 3, za - 5.5, 0.12, 0.3, { col: C.yellow });
      K.signBoard(ctx, x - 7, 6.2, za - 0.25, 3.2, 'n', ctx.sign(String(x < 0 ? 1 : x > 0 ? 3 : 2), ST.boardW), { h: 1.6 });
      ctx.spot('gate', x, 0, za - 24, PI);
    }
    // apron floodlights
    for (const x of [-120, -42, 42, 120]) mast(ctx, x, za - 6, 22, PI, gy(ctx, x, za - 6));
    // ground equipment: baggage carts, tugs, cones
    for (let i = 0; i < 6; i++) {
      const x = -110 + i * 44;
      const z = za - 12;
      const y = gy(ctx, x, z) + 0.07;
      for (let k = 0; k < 3; k++) B.boxC('metal_painted', x + k * 3.1, y, z - 0.8, x + k * 3.1 + 2.6, y + 1.3, z + 0.8, { col: k ? col(0x9aa4aa) : P.yellow });
      S.lathe(B, 'metal_painted', x - 3, y, z, [[0.25, 0], [0.04, 0.7]], { segs: 6, col: col(0xff7a1a) });
    }
  }
  yield;
  // control tower
  {
    const x = hw - 22;
    const z = za + 28;
    B.cyl('concrete', x, 0, z, 3.6, 52, { col: col(0xdcdad4), segs: 16, r2: 3.1 });
    B.collide(x - 3.4, 0, z - 3.4, x + 3.4, 52, z + 3.4);
    S.lathe(B, 'concrete', x, 50, z, [[3.1, 0], [4.6, 2]], { segs: 16, col: col(0xdcdad4) });
    S.lathe(B, 'glass', x, 52, z, [[4.4, 0], [5.6, 3.2]], { segs: 16, col: WHITE });
    S.lathe(B, 'metal_painted', x, 55.2, z, [[5.8, 0], [5.6, 0.6], [2, 1.2], [0, 1.4]], { segs: 16, col: col(0x6c747c) });
    lampBox(ctx, x, 53.5, z, 3.8, 1.1, 3.8, [0.4, 1.6, 1.2], -1.1);
    B.collide(x - 5.6, 50, z - 5.6, x + 5.6, 56.8, z + 5.6);
    B.cyl('metal_painted', x, 56.6, z, 0.12, 6, { col: P.white, segs: 4 });
    beacon(ctx, x, 62.6, z, 0.3);
    if (ctx.detail) {
      for (let k = 0; k < 4; k++) B.box('glass', x - 0.5, 6 + k * 11, z + 3.3, x + 0.5, 9 + k * 11, z + 3.6, { col: col(0x3a4a5a), faces: 's' });
      B.boxC('plaster', x - 7, 0, z - 6, x + 7, 4.5, z + 6, { col: col(0xdcdad4) });
      K.signBoard(ctx, x, 3.6, z + 6.1, 6, 's', ctx.sign('航空管制塔', ST.board), { h: 0.9 });
    }
  }
  // radar dish on a lattice mast (rotating)
  {
    const x = -hw + 18;
    const z = za + 20;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) S.beam(B, 'metal_painted', [x + sx * 2.5, 0, z + sz * 2.5], [x + sx * 0.9, 16, z + sz * 0.9], 0.25, 0.25, { col: P.white });
    B.box('metal_painted', x - 1.4, 16, z - 1.4, x + 1.4, 17.4, z + 1.4, { col: P.white, faces: 'nsewtb' });
    B.collide(x - 2.6, 0, z - 2.6, x + 2.6, 17.4, z + 2.6);
    ctx.anim({
      kind: 'radar', x, y: 17.6, z, axis: 'y', speed: 1.4,
      build(Bb) {
        Bb.cyl('metal_painted', 0, 0, 0, 0.3, 1.2, { col: P.steel, segs: 6 });
        const g = [];
        for (let j = 0; j <= 3; j++) {
          const row = [];
          for (let i = 0; i <= 8; i++) {
            const u = -1 + (2 * i) / 8;
            const v = j / 3;
            row.push([u * 6, 1.2 + v * 2.6, -1.2 + u * u * 1.4 + v * 0.6]);
          }
          g.push(row);
        }
        S.surface(Bb, 'metal_painted', g, { col: col(0xf2f2f2), double: true });
      },
    });
    if (ctx.detail) {
      // windsock + fuel farm with tank trucks
      K.windsock(ctx, -hw + 40, za + 4);
      for (const [fx, fz] of [[-hw + 14, hd - 22], [-hw + 30, hd - 22]]) {
        S.lathe(B, 'metal_painted', fx, 0, fz, [[6.5, 0], [6.5, 9], [5.5, 10.2], [0, 10.6]], { segs: 16, col: col(0xeceeea) });
        B.collide(fx - 6.5, 0, fz - 6.5, fx + 6.5, 10.6, fz + 6.5);
        B.cyl('metal_painted', fx, 4.5, fz, 6.55, 0.6, { col: P.red, segs: 16, cap: false });
      }
      for (let i = 0; i < 3; i++) {
        const fx = -hw + 46 + i * 7;
        const fz = hd - 12;
        B.boxC('metal_painted', fx - 1.2, 0.5, fz + 3.2, fx + 1.2, 2.8, fz + 5.4, { col: P.white });
        B.push(fx, 1.0, fz - 1.4, 0);
        B.cylZ('metal_painted', 0, 0.9, -4.2, 4.2, 1.15, { col: col(0xd9dcde), segs: 12 });
        B.box('metal_painted', -1.1, -0.5, -4.4, 1.1, 0.0, 4.4, { col: P.darksteel });
        B.pop();
        B.collide(fx - 1.2, 0, fz - 5.8, fx + 1.2, 3.2, fz + 5.4);
        for (const zz of [fz - 4, fz - 1, fz + 4.6]) for (const s of [-1, 1]) B.cylZ('metal_painted', fx + s * 1.05, 0.5, zz - 0.3, zz + 0.3, 0.5, { col: P.black, segs: 8 });
      }
      K.signBoard(ctx, -hw + 22, 3.5, hd - 30.5, 10, 's', ctx.sign('給油施設 火気厳禁', ST.red), { h: 1.2 });
    }
  }
  ctx.spot('curb', 0, 0, zl + 3, PI);
  ctx.spot('tower', hw - 22, 0, za + 34, PI);
}

// ------------------------------------------------------------------------------------------------
// hangar 格納庫 (open barrel hangar, aircraft spawned inside through G.vehicles)
// ------------------------------------------------------------------------------------------------

function* hangar(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const x0 = -hw + 5;
  const x1 = hw - 5;
  const z0 = -hd + 3;
  const z1 = hd - 8;
  const wallH = 7;
  const rise = Math.min(12, (x1 - x0) * 0.22);
  B.flat('concrete', -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 0.02, { col: col(0xd8d6d0), tile: 4 });
  // side walls + back wall
  B.boxC('corrugated', x0 - 0.5, 0, z0, x0, wallH, z1, { col: col(0xc9cfd4), tile: 3 });
  B.boxC('corrugated', x1, 0, z0, x1 + 0.5, wallH, z1, { col: col(0xc9cfd4), tile: 3 });
  B.boxC('corrugated', x0, 0, z0 - 0.5, x1, wallH, z0, { col: col(0xc9cfd4), tile: 3 });
  S.vault(B, 'corrugated', x0 - 0.6, x1 + 0.6, z0 - 0.6, z1 + 0.6, wallH, rise, { segs: ctx.lod === 2 ? 4 : 10, col: col(0x9fa9b0), inner: col(0x5c646b) });
  archEnd(B, 'corrugated', x0 - 0.6, x1 + 0.6, z0 - 0.6, wallH, rise, col(0xb9c1c7), -1);
  // the front gable is open above the door head: a deep fascia beam spans it
  B.box('corrugated', x0 - 0.6, wallH + rise * 0.55, z1 + 0.2, x1 + 0.6, wallH + rise * 0.55 + 1.6, z1 + 0.6, { col: col(0xdfe4e8), faces: 'nsewtb' });
  archEnd(B, 'corrugated', x0 - 0.6, x1 + 0.6, z1 + 0.6, wallH, rise, col(0xdfe4e8), 1, wallH + rise * 0.55 + 1.6);
  // roof colliders (approximate arch) + walls
  for (let i = 0; i < 6; i++) {
    const a0 = -1 + i / 3;
    const xa = x0 + (x1 - x0) * (i / 6);
    const xb = x0 + (x1 - x0) * ((i + 1) / 6);
    void a0;
    const t0 = (2 * (xa - x0)) / (x1 - x0) - 1;
    const t1 = (2 * (xb - x0)) / (x1 - x0) - 1;
    const ya = wallH + rise * (1 - t0 * t0);
    const yb = wallH + rise * (1 - t1 * t1);
    const L = Math.hypot(xb - xa, yb - ya);
    S.collideO(B, (xa + xb) * 0.5, (ya + yb) * 0.5 + 0.2, (z0 + z1) * 0.5, (z1 - z0) * 0.5, 0.3, L * 0.5, PI / 2, Math.atan2(yb - ya, xb - xa));
  }
  yield;
  if (ctx.detail) {
    // the front opening: clear the dark panel inside by drawing the interior instead
    // (the panel only shows from far as the shaded doorway; inside the hangar is lit)
    // strip lights hang under the barrel (arc height at x, minus a drop)
    for (let x = x0 + 6; x < x1 - 4; x += 10) {
      const u = (x - (x0 + x1) * 0.5) / ((x1 - x0) * 0.5 + 0.6);
      lampBox(ctx, x, wallH + rise * (1 - u * u) - 1.4, (z0 + z1) * 0.5, 0.4, 0.06, (z1 - z0) * 0.4, P.cool, 1.3);
    }
    // door panels slid aside
    for (const s of [-1, 1]) {
      const xe = s > 0 ? x1 : x0;
      B.boxC('corrugated', s > 0 ? xe - 0.2 : xe - 7, 0, z1 + 0.1, s > 0 ? xe + 7 : xe + 0.2, wallH + rise * 0.5, z1 + 0.6, { col: col(0xdfe4e8), tile: 3 });
    }
    K.signBoard(ctx, 0, wallH + rise * 0.62, z1 + 0.65, Math.min(24, (x1 - x0) * 0.4), 's', ctx.sign(rec.name, ST.board), { h: 2.4 });
    // floor guide lines, tool carts, workbenches, a tug
    B.line('mark', 0, z0 + 4, 0, hd - 0.5, 0.05, 0.22, { col: C.yellow });
    B.rectOutline('mark', x0 + 2, z0 + 2, x1 - 2, z1 - 1, 0.05, 0.15, { col: C.yellow });
    for (let i = 0; i < 4; i++) {
      const x = x0 + 3 + i * 3.2;
      B.boxC('metal_painted', x - 1.2, 0, z0 + 0.6, x + 1.2, 0.95, z0 + 1.6, { col: i % 2 ? P.red : col(0x2a5f9e) });
    }
    B.boxC('metal_painted', x1 - 6, 0, z1 - 8, x1 - 3, 1.4, z1 - 4.5, { col: P.yellow });
    K.lightSpill(ctx, x0 + 2, x1 - 2, z1, 10, C.cool || C.white, 0.35);
  }
  // aircraft parked inside, nose out (+z)
  const ids = /東/.test(rec.name) ? [['prop_plane', 'seaplane'], ['helicopter']] : [['jet'], ['prop_plane']];
  const span = x1 - x0;
  if (span > 60) {
    ctx.vehicle(ids[0], -span * 0.2, NaN, (z0 + z1) * 0.5 + 2, 0, 'parked');
    ctx.vehicle(ids[1], span * 0.24, NaN, (z0 + z1) * 0.5 + 4, 0, 'parked');
  } else ctx.vehicle(ids[0], 0, NaN, (z0 + z1) * 0.5 + 2, 0, 'parked');
  ctx.spot('inside', 0, 0, (z0 + z1) * 0.5, 0);
  ctx.spot('door', 0, 0, z1 + 6, PI);
}

// ------------------------------------------------------------------------------------------------
// container port (virtual): reclaimed quay over the bay, gantry cranes, stacks, moored ship
// ------------------------------------------------------------------------------------------------

const BOX_COLS = [0xc0392b, 0x1f5fb8, 0x2a8f5a, 0xe08a1e, 0x6b6f75, 0x8a2a5a, 0x2da0b0, 0xd9c23a, 0x7a4a2a, 0xe8e6e0].map(col);

function containerRow(ctx, x, z, n, tiers, rng, along) {
  const { B } = ctx;
  for (let i = 0; i < n; i++) {
    const t = tiers[i];
    const cx = along ? x + i * 12.6 : x;
    const cz = along ? z : z + i * 2.6;
    for (let k = 0; k < t; k++) {
      const c = BOX_COLS[rng.int(BOX_COLS.length)];
      B.box('corrugated', cx - 6.05, k * 2.6, cz - 1.2, cx + 6.05, k * 2.6 + 2.55, cz + 1.2, { col: c, tile: 2.6, faces: 'nsewt' });
    }
    if (t) B.collide(cx - 6.05, 0, cz - 1.2, cx + 6.05, t * 2.6, cz + 1.2);
  }
}

function gantryCrane(ctx, x, zr, zl, boomOut, h) {
  const { B } = ctx;
  const blue = col(0x2a86b8);
  const lod2 = ctx.lod === 2;
  const w = lod2 ? 2.4 : 1.4;
  for (const sx of [-8, 8]) {
    for (const z of [zl, zr]) {
      B.box('metal_painted', x + sx - w * 0.5, 0, z - w * 0.5, x + sx + w * 0.5, h, z + w * 0.5, { col: blue });
      B.collide(x + sx - w * 0.5, 0, z - w * 0.5, x + sx + w * 0.5, h, z + w * 0.5);
      if (ctx.detail) B.box('metal_painted', x + sx - 1.4, 0, z - 1.4, x + sx + 1.4, 1.6, z + 1.4, { col: P.yellow });
    }
    S.beam(B, 'metal_painted', [x + sx, h * 0.45, zl], [x + sx, h * 0.45, zr], w * 0.8, w * 0.8, { col: blue });
  }
  // portal beams + boom (out over the water to +z) + back-reach
  for (const z of [zl, zr]) S.beam(B, 'metal_painted', [x - 8, h, z], [x + 8, h, z], w, w * 1.4, { col: blue });
  B.box('metal_painted', x - 2.2, h + 0.8, zl - 22, x + 2.2, h + 3.4, zr + boomOut, { col: col(0x3a9ad0), faces: 'nsewtb' });
  // A-frame + stays
  S.beam(B, 'metal_painted', [x - 6, h, zl + 2], [x, h + 24, (zl + zr) * 0.5], w * 0.8, w * 0.8, { col: blue });
  S.beam(B, 'metal_painted', [x + 6, h, zl + 2], [x, h + 24, (zl + zr) * 0.5], w * 0.8, w * 0.8, { col: blue });
  S.beam(B, 'metal_painted', [x - 6, h, zr - 2], [x, h + 24, (zl + zr) * 0.5], w * 0.8, w * 0.8, { col: blue });
  S.beam(B, 'metal_painted', [x + 6, h, zr - 2], [x, h + 24, (zl + zr) * 0.5], w * 0.8, w * 0.8, { col: blue });
  if (!lod2) {
    S.beam(B, 'metal_painted', [x, h + 24, (zl + zr) * 0.5], [x, h + 3.4, zr + boomOut * 0.75], 0.25, 0.25, { col: P.white });
    S.beam(B, 'metal_painted', [x, h + 24, (zl + zr) * 0.5], [x, h + 3.4, zl - 20], 0.25, 0.25, { col: P.white });
    // machinery house + trolley + spreader hanging
    B.box('metal_painted', x - 4, h + 3.4, zl - 20, x + 4, h + 8, zl - 10, { col: P.white });
    B.box('metal_painted', x - 2.6, h - 1.4, zr + 12, x + 2.6, h + 0.8, zr + 18, { col: col(0x1b4f72) });
    B.box('glass', x - 1.6, h - 1.3, zr + 17.9, x + 1.6, h - 0.1, zr + 18.05, { col: WHITE, faces: 's' });
    B.box('metal_painted', x - 1.4, h * 0.55, zr + 13.8, x + 1.4, h * 0.55 + 1.2, zr + 16.4, { col: P.yellow });
    for (const s of [-1, 1]) B.box('metal_painted', x + s * 1 - 0.03, h * 0.55 + 1.2, zr + 15 - 0.03, x + s * 1 + 0.03, h - 1.4, zr + 15 + 0.03, { col: P.darksteel });
  }
  beacon(ctx, x, h + 24.4, (zl + zr) * 0.5, 0.3);
  beacon(ctx, x, h + 3.5, zr + boomOut - 1, 0.25);
  lampBox(ctx, x, h + 0.6, zr + 6, 1.5, 0.08, 6, [3, 2.9, 2.6], -2.4);
}

function* container_port(ctx) {
  const { B, rec, rng } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const top = 2.6 - rec.y;
  // the quay slab (concrete fill down to the sea bed) out in the bay
  B.box('concrete', -hw, top - 22, -hd, hw, top, hd, { col: col(0xa8a49c), tile: 6, faces: 'nsewt' });
  B.collide(-hw, top - 22, -hd, hw, top, hd);
  B.flat('asphalt', -hw + 1, -hd + 1, hw - 1, hd - 1, top + 0.02, { col: col(0xb8b8b8), tile: 6 });
  // causeway back to the shore (lot -z, west of the warehouse): fill + road, then a ramp down
  // onto the beach where the ground stays low
  {
    const cx0 = 86;
    const cx1 = 112;
    const xm = (cx0 + cx1) * 0.5;
    let zr = -hd - 140;
    for (let z = -hd - 16; z > -hd - 240; z -= 4) {
      if (ctx.terrainY(xm, z) > -rec.y + 0.3) {
        zr = z;
        break;
      }
    }
    const zf = zr + 4;
    const yEnd = Math.max(ctx.terrainY(cx0 + 2, zr - 26), ctx.terrainY(cx1 - 2, zr - 26), ctx.terrainY(xm, zr - 26));
    const ramp = yEnd < top - 0.6;
    const zc = ramp ? zf : zr - 10;
    B.box('concrete', cx0, top - 22, zc, cx1, top, -hd, { col: col(0xa8a49c), tile: 6, faces: 'nsewt' });
    B.collide(cx0, top - 22, zc, cx1, top, -hd);
    B.flat('asphalt', cx0 + 0.6, zc, cx1 - 0.6, -hd + 1.5, top + 0.02, { col: col(0x6a6c70), tile: 6 });
    if (ramp) S.ramp(B, 'concrete', cx0, cx1, zr - 26, zf, yEnd + 0.04, top + 0.02, 1.4, { col: col(0x8f8c86), tile: 4 });
    // solid parapets along both edges
    for (const [a, b2] of [[cx0, cx0 + 0.6], [cx1 - 0.6, cx1]]) {
      B.box('concrete', a, top, zc, b2, top + 0.9, -hd, { col: col(0xbab6ae), tile: 2, faces: 'nsewt' });
      B.collide(a, top, zc, b2, top + 0.9, -hd);
    }
    if (ctx.detail) {
      B.line('mark', xm, zc + 2, xm, -hd - 2, top + 0.05, 0.2, { col: C.yellow });
      for (let z = -hd - 12; z > zc + 4; z -= 30) {
        postLamp(ctx, cx0 + 0.3, z, 8, { y: top + 0.9 });
        postLamp(ctx, cx1 - 0.3, z - 15, 8, { y: top + 0.9 });
      }
      K.signBoard(ctx, xm, top + 5.2, zc + 1, 12, 's', ctx.sign('コンテナターミナル 関係車両以外進入禁止', ST.board), { h: 1.4 });
      B.box('metal_painted', cx0 + 0.6, top, zc + 0.8, cx0 + 0.9, top + 5.9, zc + 1.2, { col: P.steel });
      B.box('metal_painted', cx1 - 0.9, top, zc + 0.8, cx1 - 0.6, top + 5.9, zc + 1.2, { col: P.steel });
    }
    ctx.spot('causeway', xm, ramp ? yEnd : top, zr - 20, PI);
  }
  // a fender + rails along the quay edge
  if (ctx.detail) {
    for (let x = -hw + 6; x < hw; x += 12) {
      bollard(ctx, x, top, hd - 1.2);
      B.box('metal_painted', x - 1, top - 3, hd, x + 1, top - 0.5, hd + 0.6, { col: P.black });
    }
    for (const z of [hd - 6, hd - 34]) B.box('metal_painted', -hw + 2, top + 0.02, z - 0.15, hw - 2, top + 0.1, z + 0.15, { col: P.steel });
    for (let x = -hw + 10; x < hw - 10; x += 30) B.line('mark', x, -hd + 4, x, hd - 40, top + 0.05, 0.2, { col: C.yellow });
  }
  yield;
  // cranes on the rails
  B.push(0, top, 0, 0);
  for (const x of [-95, -5, 85]) gantryCrane(ctx, x, hd - 6, hd - 34, 52, 42);
  yield;
  // container stacks in blocks (climbable)
  if (ctx.lod !== 2) {
    const blocks = [[-120, -40], [-60, -40], [0, -40], [60, -40], [-120, -10], [-60, -10], [0, -10], [60, -10]];
    let bi = 0;
    for (const [bx, bz] of blocks) {
      for (let r = 0; r < 6; r++) {
        const tiers = [];
        for (let i = 0; i < 4; i++) tiers.push(ctx.detail ? rng.irange(0, 4) : 2);
        containerRow(ctx, bx, bz + r * 2.7, 4, tiers, rng, true);
      }
      bi++;
      if (bi % 2 === 0) yield;
    }
    if (ctx.detail) {
      // stair towers to climb up onto the stacks
      S.stairs(B, 'metal_painted', -128, -126.4, -48, -42.2, 0, 5.2, { col: P.yellow });
      S.stairs(B, 'metal_painted', 52, 53.6, -48, -42.2, 0, 5.2, { col: P.yellow });
    }
  } else {
    B.box('corrugated', -126, 0, -41.2, 104, 6, -11.2 + 15, { col: col(0x8a6a5a) });
  }
  // warehouse at the east end
  B.boxC('corrugated', hw - 34, 0, -hd + 4, hw - 4, 11, -hd + 44, { col: col(0xcfd6db), tile: 3 });
  S.gable(B, 'corrugated', hw - 34, -hd + 4, hw - 4, -hd + 44, 11, 3, { col: col(0x6c7a86), over: 0.4, alongZ: true });
  if (ctx.detail) {
    for (const z of [-hd + 12, -hd + 26]) B.box('metal_painted', hw - 34.05, 0.02, z - 3, hw - 33.95, 5, z + 3, { col: col(0x3a4a5a), faces: 'w' });
    K.signBoard(ctx, hw - 34.1, 8.5, -hd + 24, 14, 'w', ctx.sign('ムゲン港 第三倉庫', ST.board), { h: 1.8 });
    for (const x of [-hw + 20, -40, 40, 76]) mast(ctx, x, -hd + 8, 30, 0);
    ctx.vehicle(['semi', 'box_truck'], -hw + 14, 0, 20, PI * 0.5, 'parked');
    ctx.vehicle(['semi'], 30, 0, 22, -PI * 0.5, 'parked');
    ctx.vehicle(['forklift'], hw - 40, 0, -hd + 50, 0, 'parked');
  }
  B.pop();
  yield;
  // the moored container ship along the quay (static)
  {
    const sz = hd + 18;
    const L = Math.min(170, rec.w * 0.6);
    const hull = col(0x2b3a4c);
    const red = col(0x8a2a22);
    const sea = -rec.y;
    B.box('metal_painted', -L * 0.5, sea - 4, sz - 14, L * 0.5, sea + 1, sz + 14, { col: red, faces: 'nsew' });
    B.box('metal_painted', -L * 0.5, sea + 1, sz - 14, L * 0.5, sea + 13, sz + 14, { col: hull, faces: 'nsewt' });
    S.poly(B, 'metal_painted', [[L * 0.5, sea - 4, sz - 14], [L * 0.5 + 18, sea + 13, sz], [L * 0.5, sea + 13, sz - 14]], { col: hull, double: true });
    S.poly(B, 'metal_painted', [[L * 0.5, sea - 4, sz + 14], [L * 0.5, sea + 13, sz + 14], [L * 0.5 + 18, sea + 13, sz]], { col: hull, double: true });
    S.poly(B, 'metal_painted', [[L * 0.5, sea + 13, sz - 14], [L * 0.5 + 18, sea + 13, sz], [L * 0.5, sea + 13, sz + 14]], { col: hull, double: true });
    B.collide(-L * 0.5, sea - 4, sz - 14, L * 0.5, sea + 13, sz + 14);
    // deckhouse at the stern
    B.box('metal_painted', -L * 0.5 + 4, sea + 13, sz - 11, -L * 0.5 + 18, sea + 32, sz + 11, { col: P.white });
    B.box('glass', -L * 0.5 + 18, sea + 29, sz - 10, -L * 0.5 + 18.05, sea + 31, sz + 10, { col: col(0x3a4a5a), faces: 'e' });
    B.box('metal_painted', -L * 0.5 + 8, sea + 32, sz - 2, -L * 0.5 + 12, sea + 38, sz + 2, { col: col(0x2de2e6) });
    B.collide(-L * 0.5 + 4, sea + 13, sz - 11, -L * 0.5 + 18, sea + 32, sz + 11);
    lampBox(ctx, -L * 0.5 + 18.1, sea + 25, sz, 0.05, 2.5, 9, [1.6, 1.5, 1.2], -1.2);
    beacon(ctx, -L * 0.5 + 10, sea + 38.2, sz, 0.3);
    // deck cargo
    if (ctx.lod !== 2) {
      for (let x = -L * 0.5 + 22; x < L * 0.5 - 8; x += 12.6) {
        for (let r = -4; r <= 4; r++) {
          const t = ctx.detail ? 1 + ((x * 3 + r * 7) & 3) : 2;
          for (let k = 0; k < t; k++) B.box('corrugated', x - 6.05, sea + 13 + k * 2.6, sz + r * 2.6 - 1.2, x + 6.05, sea + 13 + k * 2.6 + 2.55, sz + r * 2.6 + 1.2, { col: BOX_COLS[(Math.abs(Math.round(x)) + r * 3 + k) % BOX_COLS.length], tile: 2.6, faces: 'nsewt' });
        }
      }
    } else B.box('corrugated', -L * 0.5 + 16, sea + 13, sz - 12, L * 0.5 - 2, sea + 20, sz + 12, { col: col(0x8a6a5a) });
    if (ctx.detail) K.signBoard(ctx, 0, sea + 8, sz + 14.05, 30, 's', ctx.sign('MUGEN STAR むげん丸', ST.board), { h: 3, depth: 0.05 });
  }
  ctx.spot('quay', 0, top, hd - 10, 0);
  ctx.spot('stacks', -60, top, -20, 0);
  ctx.spot('ship', 0, -rec.y + 13, hd + 18, 0);
}

// ------------------------------------------------------------------------------------------------
// military base 鉄島基地 (restricted)
// ------------------------------------------------------------------------------------------------

function quonset(ctx, x, z, w, d, h, c) {
  const { B } = ctx;
  B.push(x, 0, z, 0);
  B.boxC('concrete', -w * 0.5 - 0.3, 0, -d * 0.5, -w * 0.5, 2, d * 0.5, { col: col(0x8a8f80) });
  B.boxC('concrete', w * 0.5, 0, -d * 0.5, w * 0.5 + 0.3, 2, d * 0.5, { col: col(0x8a8f80) });
  S.vault(B, 'corrugated', -w * 0.5 - 0.3, w * 0.5 + 0.3, -d * 0.5, d * 0.5, 2, h, { segs: ctx.lod === 2 ? 4 : 8, col: c || col(0x6f7a58), inner: col(0x3a4030), ends: 'corrugated', endCol: col(0x5a6448) });
  if (ctx.detail) B.box('metal_painted', -w * 0.38, 0.02, d * 0.5 - 0.05, w * 0.38, 2 + h * 0.6, d * 0.5 + 0.03, { col: col(0x1a1c18), faces: 's' });
  B.collide(-w * 0.5, 2, -d * 0.5, w * 0.5, 2 + h, d * 0.5);
  B.collide(-w * 0.5, 0, -d * 0.5, w * 0.5, 2, -d * 0.5 + 0.3);
  B.pop();
}

function barracks(ctx, x, z, w, d) {
  const { B } = ctx;
  B.boxC('plaster', x - w * 0.5, 0, z - d * 0.5, x + w * 0.5, 6.4, z + d * 0.5, { col: col(0xb8b39a) });
  S.gable(B, 'corrugated', x - w * 0.5, z - d * 0.5, x + w * 0.5, z + d * 0.5, 6.4, 2, { col: col(0x55604a), over: 0.5 });
  if (!ctx.detail) return;
  for (let i = 0; i < Math.floor(w / 3.2); i++) {
    const xx = x - w * 0.5 + 1.6 + i * 3.2;
    for (const y of [1.2, 4.2]) {
      B.box('glass', xx - 0.6, y, z + d * 0.5, xx + 0.6, y + 1.2, z + d * 0.5 + 0.05, { col: col(0x445060), faces: 's' });
      if ((i + y) % 3 < 1) B.box('int_glow', xx - 0.55, y + 0.05, z + d * 0.5 + 0.06, xx + 0.55, y + 1.15, z + d * 0.5 + 0.07, { col: [1.6, 1.4, 1], glow: -1.4, faces: 's' });
    }
  }
}

function* military_base(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  // ground: mown grass with concrete roads and hard standings (the layout below)
  const bz = hd * 0.35;
  const mz = -hd * 0.25;
  const hx = hw - 36;
  const hz = -hd * 0.1;
  const jz = -hd + 46;
  const pad = (x0, z0, x1, z1, c) => B.flat('concrete', x0, z0, x1, z1, 0.05, { col: c || col(0xb4b2aa), tile: 6 });
  B.flat('grass', -hw + 0.5, -hd + 0.5, hw - 0.5, hd - 0.5, 0.02, { col: col(0x9aa884), tile: 8 });
  pad(-8, -hd + 64, 8, hd - 0.5);
  pad(-hw + 6, mz + 36, hw - 6, mz + 46);
  pad(-hw + 6, bz - 50, -8, bz - 42);
  pad(-hw + 8, mz - 22, -hw + 96, mz + 36, col(0xa9a79e));
  pad(-hw + 6, bz - 46, -hw + 50, bz + 76, col(0xbab8b0));
  pad(hw - 50, bz - 14, hw - 6, bz + 24);
  pad(hx - 20, hz - 20, hx + 20, hz + 20, col(0xa9a79e));
  pad(hw - 58, -hd + 22, hw - 22, jz + 46, col(0xa9a79e));
  pad(-30, -hd + 8, 30, -hd + 64, col(0xb0aea6));
  B.flat('asphalt', -30, -20, 30, 20, 0.06, { col: col(0xd8d4cc), tile: 5 });
  // perimeter fence with the main gate at the front
  const fx = hw - 1;
  const fz = hd - 1;
  fence(ctx, [[-7, fz], [-fx, fz], [-fx, -fz], [fx, -fz], [fx, fz], [7, fz]], 3.2, { far: true });
  yield;
  // gate: booths, barrier arms (break through), warning signs, lights
  if (ctx.detail) {
    for (const s of [-1, 1]) {
      B.boxC('concrete', s * 9 - 1.6, 0, fz - 4, s * 9 + 1.6, 2.8, fz - 0.5, { col: col(0xd8d4c8) });
      B.box('roof_flat', s * 9 - 2, 2.8, fz - 4.4, s * 9 + 2, 3.1, fz - 0.1, { col: P.olive });
      B.box('glass', s * 9 - 1.2, 1.1, fz - 0.5, s * 9 + 1.2, 2.2, fz - 0.45, { col: WHITE, faces: 's' });
      B.box('metal_painted', s * 1.2 - 0.2, 0, fz + 1.2, s * 1.2 + 0.2, 1.1, fz + 1.6, { col: P.yellow });
      B.box('metal_painted', s > 0 ? 1.2 : -7, 0.95, fz + 1.3, s > 0 ? 7 : -1.2, 1.1, fz + 1.5, { col: s > 0 ? P.red : WHITE });
      B.collide(s > 0 ? 1.2 : -7, 0.3, fz + 1.2, s > 0 ? 7 : -1.2, 1.1, fz + 1.6, { soft: true });
      lampBox(ctx, s * 9, 3.3, fz - 0.3, 0.2, 0.15, 0.2, P.redHot, 12);
    }
    K.signBoard(ctx, -16, 2.2, fz + 0.4, 9, 's', ctx.sign('関係者以外立入禁止', ST.red), { h: 1.3 });
    K.signBoard(ctx, 16, 2.2, fz + 0.4, 9, 's', ctx.sign(rec.name, ST.green), { h: 1.3 });
    for (const x of [-16, 16]) for (const s of [-1, 1]) B.box('metal_painted', x + s * 4 - 0.06, 0, fz + 0.3, x + s * 4 + 0.06, 2.9, fz + 0.4, { col: P.steel });
  }
  // watch towers at the corners
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) watchTower(ctx, sx * (hw - 6), sz * (hd - 6), 10, 0, false);
  yield;
  // barracks rows, HQ with flags
  for (let i = 0; i < 5; i++) barracks(ctx, -hw + 28, bz - 36 + i * 22, 40, 12);
  B.boxC('plaster', hw - 44, 0, bz - 10, hw - 12, 9, bz + 8, { col: col(0xd0cab4) });
  B.box('roof_flat', hw - 44.3, 9, bz - 10.3, hw - 11.7, 9.4, bz + 8.3, { col: col(0x5a6050) });
  if (ctx.detail) {
    for (let x = hw - 42; x < hw - 13; x += 3.2) for (const y of [1.4, 5.2]) B.box('glass', x - 0.6, y, bz + 8, x + 0.6, y + 1.4, bz + 8.05, { col: col(0x445060), faces: 's' });
    K.signBoard(ctx, hw - 28, 7.8, bz + 8.1, 12, 's', ctx.sign('司令部', ST.green), { h: 1.4 });
    for (const x of [hw - 34, hw - 28, hw - 22]) K.flagPole(ctx, x, bz + 16, 10, x === hw - 28 ? col(0xffffff) : col(0x2a5f3a));
  }
  yield;
  // motor pool: two vehicle sheds with tanks / APCs in front, helipad, jet shelter, radar dome
  quonset(ctx, -hw + 30, mz, 26, 30, 9, col(0x6f7a58));
  quonset(ctx, -hw + 62, mz, 26, 30, 9, col(0x6f7a58));
  for (let i = 0; i < 4; i++) {
    B.rectOutline('mark', -hw + 18 + i * 12, mz + 18, -hw + 26 + i * 12, mz + 30, 0.05, 0.15, { col: C.yellow });
    ctx.vehicle(i < 2 ? ['tank'] : ['apc'], -hw + 22 + i * 12, NaN, mz + 24, 0, 'parked');
  }
  // helipad with a helicopter
  B.cyl('concrete', hx, 0, hz, 13, 0.15, { col: col(0x6a6e66), segs: 20 });
  K.helipadMarking(ctx, hx, 0.17, hz, 11, {});
  ctx.vehicle(['helicopter'], hx, NaN, hz, PI * 0.5, 'parked');
  ctx.spot('helipad', hx, 0.2, hz, 0);
  // hardened aircraft shelter with a jet + taxi line
  B.push(hw - 40, 0, jz, 0);
  S.vault(B, 'concrete', -14, 14, -16, 16, 0, 9, { segs: ctx.lod === 2 ? 4 : 10, col: col(0x8a8c80), inner: col(0x4a4c44), ends: 'concrete', endCol: col(0x7a7c70) });
  B.box('metal_painted', -10, 0.02, 15.95, 10, 7, 16.05, { col: col(0x151714), faces: 's' });
  for (let i = 0; i < 5; i++) {
    const x0 = -14 + i * 5.6;
    const t0 = x0 / 14;
    const t1 = (x0 + 5.6) / 14;
    S.collideO(B, x0 + 2.8, 9 * (1 - ((t0 + t1) * 0.5) ** 2) - 0.2, 0, 16, 0.4, 3, PI / 2, Math.atan2(9 * (1 - t1 * t1) - 9 * (1 - t0 * t0), 5.6));
  }
  B.pop();
  B.line('mark', hw - 40, jz + 16, hw - 40, jz + 44, 0.07, 0.25, { col: C.yellow });
  ctx.vehicle(['jet'], hw - 40, NaN, jz + 26, 0, 'parked');
  yield;
  // radar dome on a tower + antenna mast
  {
    const rx = -hw + 26;
    const rz = -hd + 30;
    B.boxC('concrete', rx - 5, 0, rz - 5, rx + 5, 14, rz + 5, { col: col(0xc8c4b8) });
    S.dome(B, 'plaster', rx, 14, rz, 7.5, { segs: ctx.lod === 2 ? 10 : 20, rings: ctx.lod ? 4 : 8, col: col(0xf2f2ee), phi: PI * 0.62 });
    B.collide(rx - 6, 14, rz - 6, rx + 6, 22, rz + 6);
    B.cyl('metal_painted', rx + 22, 0, rz, 0.4, 46, { col: P.white, segs: 6, r2: 0.15 });
    beacon(ctx, rx + 22, 46, rz, 0.3);
    beacon(ctx, rx, 22.4, rz, 0.3);
  }
  if (ctx.detail) {
    // sandbag walls, fuel tanks, lamps, a parade ground marking
    for (let i = 0; i < 6; i++) {
      const x = -20 + i * 8;
      B.boxC('concrete', x - 2.4, 0, hd - 22, x + 2.4, 1.1, hd - 21.2, { col: col(0x9a8a62), tile: 0.8 });
    }
    B.rectOutline('mark', -30, -20, 30, 20, 0.05, 0.3, { col: C.white });
    for (let x = -hw + 20; x < hw - 10; x += 40) postLamp(ctx, x, hd - 12, 8);
    for (let z = -hd + 30; z < hd - 30; z += 50) {
      postLamp(ctx, -12, z, 8);
      postLamp(ctx, 12, z + 25, 8);
    }
    for (const [x, z] of [[hw - 16, -hd + 100], [hw - 30, -hd + 100]]) {
      S.lathe(B, 'metal_painted', x, 0, z, [[5, 0], [5, 7], [0, 8]], { segs: 14, col: col(0x6f7a58) });
      B.collide(x - 5, 0, z - 5, x + 5, 8, z + 5);
    }
    // supply depot: olive containers + crate stacks at the back
    const rng = ctx.rng;
    for (let r = 0; r < 3; r++) {
      const tiers = [];
      for (let i = 0; i < 4; i++) tiers.push(rng.irange(1, 2));
      for (let i = 0; i < 4; i++) {
        const cx = -19 + i * 12.6;
        const cz = -hd + 20 + r * 9;
        for (let k = 0; k < tiers[i]; k++) B.box('corrugated', cx - 6.05, 0.05 + k * 2.6, cz - 1.2, cx + 6.05, 0.05 + k * 2.6 + 2.55, cz + 1.2, { col: [col(0x5f6b4a), col(0x6d6a50), col(0x4f5a44)][(i + r + k) % 3], tile: 2.6, faces: 'nsewt' });
        B.collide(cx - 6.05, 0, cz - 1.2, cx + 6.05, tiers[i] * 2.6, cz + 1.2);
      }
    }
    for (let i = 0; i < 8; i++) {
      const x = -26 + i * 7.4;
      const z = -hd + 52;
      B.boxC('wood', x - 1.1, 0.05, z - 1.1, x + 1.1, 1.6, z + 1.1, { col: col(0x8a7a52) });
      if (i % 3 === 0) B.boxC('wood', x - 0.9, 1.6, z - 0.9, x + 0.9, 2.9, z + 0.9, { col: col(0x7d6e48) });
    }
    // storage shed + firing range berm on the right
    B.boxC('plaster', hw - 92, 0, bz - 52, hw - 56, 7, bz - 30, { col: col(0xc4bfa8) });
    S.gable(B, 'corrugated', hw - 92, bz - 52, hw - 56, bz - 30, 7, 2.2, { col: col(0x55604a), over: 0.5 });
    B.box('metal_painted', hw - 80, 0.05, bz - 30, hw - 68, 5.2, bz - 29.95, { col: col(0x3a4030), faces: 's' });
    K.signBoard(ctx, hw - 74, 5.8, bz - 29.9, 6, 's', ctx.sign('第2倉庫', ST.green), { h: 0.9 });
  }
  ctx.spot('gate', 0, 0, fz + 6, PI);
  ctx.spot('motorpool', -hw + 40, 0, mz + 24, 0);
  ctx.spot('hq', hw - 28, 0, bz + 12, PI);
}

// ------------------------------------------------------------------------------------------------
// prison ムゲン刑務所
// ------------------------------------------------------------------------------------------------

function cellBlock(ctx, x, z, w, d, floors) {
  const { B } = ctx;
  const h = floors * 3.4;
  B.boxC('plaster', x - w * 0.5, 0, z - d * 0.5, x + w * 0.5, h, z + d * 0.5, { col: col(0xcfc9bc), tile: 3 });
  B.box('roof_flat', x - w * 0.5 - 0.3, h, z - d * 0.5 - 0.3, x + w * 0.5 + 0.3, h + 0.5, z + d * 0.5 + 0.3, { col: C.grey });
  if (!ctx.detail) return;
  for (let f = 0; f < floors; f++) {
    for (let i = 0; i < Math.floor(w / 2.2); i++) {
      const xx = x - w * 0.5 + 1.1 + i * 2.2;
      for (const s of [-1, 1]) {
        const zz = z + s * d * 0.5;
        B.box('metal_painted', xx - 0.22, f * 3.4 + 1.4, zz - 0.03, xx + 0.22, f * 3.4 + 2.5, zz + 0.03, { col: col(0x2a2c30), faces: s > 0 ? 's' : 'n' });
        if ((i * 7 + f * 3) % 5 === 0) B.box('int_glow', xx - 0.18, f * 3.4 + 1.45, zz + s * 0.04, xx + 0.18, f * 3.4 + 2.45, zz + s * 0.05, { col: [1.5, 1.4, 1.0], glow: -1.2, faces: s > 0 ? 's' : 'n' });
      }
    }
  }
}

function* prison(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const H = 7;
  const wx = hw - 2;
  const wz = hd - 12;
  // ground: grass inside the walls with concrete paths, asphalt car park in front
  B.flat('grass', -hw + 0.5, -hd + 0.5, hw - 0.5, wz, 0.02, { col: col(0x9aa884), tile: 8 });
  B.flat('asphalt', -hw + 0.5, wz, hw - 0.5, hd - 0.5, 0.02, { col: col(0xbdb8ad), tile: 5 });
  B.flat('concrete', -4, -hd + 4, 4, wz, 0.05, { col: col(0xb8b4aa), tile: 6 });
  B.flat('concrete', -wx + 2, -23, wx - 2, -19, 0.05, { col: col(0xb8b4aa), tile: 6 });
  B.flat('concrete', -wx + 2, 32, wx - 2, 38, 0.05, { col: col(0xb8b4aa), tile: 6 });
  // perimeter wall (gap for the gatehouse at the front)
  const wall = (x0, z0, x1, z1) => {
    B.boxC('concrete', Math.min(x0, x1) - 0.35, 0, Math.min(z0, z1) - 0.35, Math.max(x0, x1) + 0.35, H, Math.max(z0, z1) + 0.35, { col: col(0xc9c3b6), tile: 3 });
    if (ctx.detail) {
      const coil = [];
      const L = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.round(L / 0.7);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const a = k * 1.9;
        coil.push([x0 + (x1 - x0) * t + Math.cos(a) * 0.3 * (z1 !== z0 ? 1 : 0), H + 0.35 + Math.sin(a) * 0.3, z0 + (z1 - z0) * t + Math.cos(a) * 0.3 * (x1 !== x0 ? 1 : 0)]);
      }
      S.tube(B, 'metal_painted', coil, 0.02, { segs: 3, col: col(0xb0b8be) });
    }
  };
  wall(-wx, wz, -9, wz);
  wall(9, wz, wx, wz);
  wall(-wx, -hd + 2, wx, -hd + 2);
  wall(-wx, -hd + 2, -wx, wz);
  wall(wx, -hd + 2, wx, wz);
  // gatehouse with the vehicle gate (closed)
  B.boxC('concrete', -9, 0, wz - 5, 9, 9, wz + 3, { col: col(0xd6d0c4) });
  B.box('roof_flat', -9.4, 9, wz - 5.4, 9.4, 9.5, wz + 3.4, { col: C.grey });
  B.box('metal_painted', -3.5, 0, wz + 3, 3.5, 6, wz + 3.2, { col: col(0x4a5058), faces: 's' });
  if (ctx.detail) {
    for (let x = -3.2; x <= 3.2; x += 0.5) B.box('metal_painted', x - 0.04, 0, wz + 3.2, x + 0.04, 6, wz + 3.3, { col: P.darksteel });
    K.signBoard(ctx, 0, 7.6, wz + 3.45, 14, 's', ctx.sign(rec.name, ST.board), { h: 1.6 });
    lampBox(ctx, 0, 6.4, wz + 3.6, 3, 0.08, 0.3, P.lamp, 1.2);
    for (const s of [-1, 1]) lampBox(ctx, s * 6.5, 4.2, wz + 3.2, 0.3, 0.3, 0.1, P.lamp, -2);
    // visitors' car park in front
    for (let x = -hw + 8; x < hw - 8; x += 2.6) if (Math.abs(x) > 12) B.line('mark', x, wz + 6, x, wz + 11, 0.05, 0.12, { col: C.white });
  }
  yield;
  // towers on the wall corners + mid points
  const towers = [[-wx, -hd + 2], [wx, -hd + 2], [-wx, wz], [wx, wz], [-wx, (wz - hd + 2) * 0.5], [wx, (wz - hd + 2) * 0.5]];
  for (const [x, z] of towers) watchTower(ctx, x, z, 11, 0, true);
  yield;
  // cell blocks, admin, exercise yard
  const iz0 = -hd + 10;
  for (let i = 0; i < 3; i++) cellBlock(ctx, -hw * 0.28, iz0 + 18 + i * 42, 64, 16, 4);
  cellBlock(ctx, hw * 0.45, iz0 + 20, 40, 14, 3);
  B.boxC('plaster', hw * 0.4 - 18, 0, wz - 28, hw * 0.4 + 18, 8, wz - 12, { col: col(0xe2ddd2) });
  B.box('roof_flat', hw * 0.4 - 18.3, 8, wz - 28.3, hw * 0.4 + 18.3, 8.4, wz - 11.7, { col: C.grey });
  // workshops (刑務作業場) + canteen, sports field
  B.boxC('plaster', hw * 0.45 - 22, 0, 8, hw * 0.45 + 22, 7, 28, { col: col(0xd4cec2) });
  S.gable(B, 'corrugated', hw * 0.45 - 22, 8, hw * 0.45 + 22, 28, 7, 2.6, { col: col(0x7a8288), over: 0.4 });
  B.boxC('plaster', -hw * 0.28 - 26, 0, 44, -hw * 0.28 + 26, 6, 60, { col: col(0xd8d2c6) });
  B.box('roof_flat', -hw * 0.28 - 26.3, 6, 43.7, -hw * 0.28 + 26.3, 6.4, 60.3, { col: C.grey });
  if (ctx.detail) {
    // exercise yard: fenced court with basketball markings + hoops
    const yx = hw * 0.45;
    const yz = iz0 + 70;
    B.flat('asphalt', yx - 20, yz - 14, yx + 20, yz + 14, 0.04, { col: col(0x8a6a5a), tile: 4 });
    B.rectOutline('mark', yx - 14, yz - 7.5, yx + 14, yz + 7.5, 0.06, 0.1, { col: C.white });
    B.line('mark', yx, yz - 7.5, yx, yz + 7.5, 0.06, 0.1, { col: C.white });
    for (const s of [-1, 1]) {
      B.cyl('metal_painted', yx + s * 14.6, 0, yz, 0.08, 3.4, { col: P.steel, segs: 6 });
      B.box('metal_painted', yx + s * 14.3 - 0.05, 2.9, yz - 0.9, yx + s * 14.3 + 0.05, 3.9, yz + 0.9, { col: WHITE });
      B.ring('metal_painted', yx + s * 13.8, 3.05, yz, 0.2, 0.24, { col: col(0xff7a1a), segs: 10 });
    }
    fence(ctx, [[yx - 20, yz - 14], [yx + 20, yz - 14], [yx + 20, yz + 14], [yx - 20, yz + 14], [yx - 20, yz - 14]], 4);
    for (let i = 0; i < 6; i++) postLamp(ctx, -hw + 20 + i * 36, wz - 6, 9);
    // running track on the sports field
    {
      const fx0 = -hw * 0.28 - 4;
      const fz0 = 82;
      B.flat('asphalt', fx0 - 30, fz0 - 13, fx0 + 30, fz0 + 13, 0.04, { col: col(0xb0644a), tile: 4 });
      B.flat('grass', fx0 - 24, fz0 - 7, fx0 + 24, fz0 + 7, 0.06, { col: col(0x7f9a5a), tile: 6 });
      B.rectOutline('mark', fx0 - 27, fz0 - 10, fx0 + 27, fz0 + 10, 0.07, 0.1, { col: C.white });
    }
    for (let x = hw * 0.45 - 18; x <= hw * 0.45 + 18; x += 4) B.box('glass', x - 1, 2.6, 28, x + 1, 4.4, 28.05, { col: col(0x445060), faces: 's' });
    K.signBoard(ctx, hw * 0.45, 5.4, 28.1, 8, 's', ctx.sign('刑務作業場', ST.board), { h: 1 });
    for (const [x, z] of towers) K.lightPool(ctx, x * 0.92, z * 0.92, 12, C.white, 0.3);
  }
  ctx.spot('gate', 0, 0, wz + 8, PI);
  ctx.spot('yard', hw * 0.45, 0, iz0 + 70, 0);
  ctx.spot('cells', -hw * 0.28, 0, iz0 + 28, 0);
}

export const BIG_BUILDERS = { airport_terminal, hangar, container_port, military_base, prison };
