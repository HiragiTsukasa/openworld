// MUGEN CITY — landmarks stage 2: civic / sacred great landmarks (generators, lot frame).
// ferris wheel park (+ carousel, giant lucky cat), stadium, central station, shrine, temple,
// onsen, farm, lumber mill, dam. Kit and conventions: lm_great.js.

import { WHITE, col } from './lm_geom.js';
import * as K from './lm_kit.js';
import * as S from './lm_shapes.js';
import { P, ST, C, gy, plinth, lampBox, postLamp, bench, rail, chochin, yatai, tree, binoculars } from './lm_gkit.js';

const PI = Math.PI;

// ------------------------------------------------------------------------------------------------
// ferris wheel park 大観覧車
// ------------------------------------------------------------------------------------------------

const HUE = [[3, 0.4, 0.8], [3, 1.6, 0.3], [2.6, 2.6, 0.4], [0.4, 2.8, 1], [0.3, 1.8, 3], [1.6, 0.5, 3]];

function luckyCat(ctx, x, z, yaw) {
  const { B } = ctx;
  B.push(x, 0, z, yaw);
  B.boxC('concrete', -3.6, 0, -3.6, 3.6, 1.6, 3.6, { col: col(0xb22a22), tile: 2 });
  B.box('metal_painted', -3.8, 1.6, -3.8, 3.8, 1.8, 3.8, { col: P.gold });
  const w = col(0xf7f4ee);
  const lod2 = ctx.lod === 2;
  const sg = lod2 ? 8 : 18;
  // body + head
  S.lathe(B, 'plaster', 0, 1.8, 0, [[2.6, 0], [3.0, 1.2], [2.9, 3.4], [2.2, 5.2], [1.6, 5.8]], { segs: sg, col: w, capBottom: false });
  S.dome(B, 'plaster', 0, 8.4, 0, 3.3, { segs: sg, rings: lod2 ? 4 : 8, col: w });
  // lower half of the head
  S.lathe(B, 'plaster', 0, 5.6, 0, [[1.6, 0], [2.6, 0.9], [3.3, 2.8]], { segs: sg, col: w });
  B.collide(-3, 1.8, -3, 3, 11.7, 3);
  if (!lod2) {
    // ears
    for (const sx of [-1, 1]) {
      S.poly(B, 'plaster', [[sx * 1.2, 10.9, 0.3], [sx * 2.8, 10.3, 0.3], [sx * 2.3, 12.6, 0.1]], { col: w, double: true });
      S.poly(B, 'plaster', [[sx * 1.5, 10.95, 0.42], [sx * 2.5, 10.6, 0.42], [sx * 2.2, 12.0, 0.3]], { col: col(0xf3a0a8), double: true });
    }
    // face (+z)
    for (const sx of [-1, 1]) {
      S.quad4(B, 'metal_painted', [sx * 1.4 - 0.45, 8.9, 3.05], [sx * 1.4 + 0.45, 8.9, 3.05], [sx * 1.4 + 0.45, 9.25, 2.95], [sx * 1.4 - 0.45, 9.25, 2.95], { col: P.black });
      for (let k = 0; k < 3; k++) S.beam(B, 'metal_painted', [sx * 1.7, 8.0 - k * 0.25, 3.1], [sx * 3.0, 8.2 - k * 0.4, 2.6], 0.05, 0.05, { col: P.black });
    }
    B.box('metal_painted', -0.25, 8.3, 3.15, 0.25, 8.6, 3.35, { col: col(0xf06a80) });
    // collar + bell
    S.lathe(B, 'metal_painted', 0, 6.9, 0, [[2.45, 0], [2.6, 0.35], [2.5, 0.6]], { segs: sg, col: P.red });
    S.dome(B, 'metal_painted', 0, 6.2, 2.55, 0.6, { segs: 10, rings: 4, col: P.gold });
    S.dome(B, 'metal_painted', 0, 6.2, 2.55, 0.6, { segs: 10, rings: 4, col: P.gold, phi: PI });
    // raised beckoning paw (left) + koban coin (right)
    S.tube(B, 'plaster', [[2.3, 6.8, 0.8], [3.0, 8.6, 1.0], [2.9, 10.4, 1.2]], 0.75, { segs: 8, col: w });
    S.dome(B, 'plaster', 2.9, 10.3, 1.2, 0.95, { segs: 10, rings: 4, col: w });
    S.tube(B, 'plaster', [[-2.2, 6.4, 1.2], [-2.1, 4.6, 2.4]], 0.7, { segs: 8, col: w });
    B.push(-2.1, 4.3, 2.9, 0);
    S.lathe(B, 'metal_painted', 0, -1.4, 0, [[0.01, 0], [0.9, 0.4], [1.0, 1.4], [0.9, 2.4], [0.01, 2.8]], { segs: 12, col: P.gold });
    B.pop();
    lampBox(ctx, 0, 1.9, 3.7, 3.2, 0.06, 0.06, P.lamp, -2);
    K.signBoard(ctx, 0, 0.9, 3.62, 5.2, 's', ctx.sign('招福 ムゲン招き猫', ST.red), { h: 0.9 });
  }
  B.pop();
  ctx.spot('cat', x + Math.sin(yaw) * 6, 0, z + Math.cos(yaw) * 6, yaw + PI);
}

function carousel(ctx, x, z) {
  const { B } = ctx;
  B.cyl('concrete', x, 0, z, 7.6, 0.5, { col: C.concrete, segs: 20 });
  B.collide(x - 7.2, 0, z - 7.2, x + 7.2, 0.5, z + 7.2);
  ctx.anim({
    kind: 'spin', x, y: 0.5, z, axis: 'y', speed: 0.45,
    build(Bb, lod) {
      Bb.cyl('wood', 0, 0, 0, 7.2, 0.25, { col: col(0xc8a37a), segs: 20 });
      Bb.cyl('metal_painted', 0, 0.25, 0, 0.6, 6.2, { col: P.gold, segs: 10 });
      // striped conical roof
      for (let i = 0; i < 16; i++) {
        const a0 = (i / 16) * PI * 2;
        const a1 = ((i + 1) / 16) * PI * 2;
        S.poly(Bb, 'metal_painted', [[Math.sin(a0) * 7.8, 5.3, Math.cos(a0) * 7.8], [Math.sin(a1) * 7.8, 5.3, Math.cos(a1) * 7.8], [0, 7.6, 0]], { col: i % 2 ? WHITE : P.red, double: true });
        if (lod === 0) Bb.box('int_glow', Math.sin(a0) * 7.7 - 0.12, 5.05, Math.cos(a0) * 7.7 - 0.12, Math.sin(a0) * 7.7 + 0.12, 5.3, Math.cos(a0) * 7.7 + 0.12, { col: P.lampHot, glow: 1.2 });
      }
      Bb.cyl('metal_painted', 0, 7.6, 0, 0.12, 1, { col: P.gold, segs: 6 });
      if (lod) return;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * PI * 2;
        const hx = Math.sin(a) * 5.3;
        const hz = Math.cos(a) * 5.3;
        Bb.cyl('metal_painted', hx, 0.25, hz, 0.04, 5.1, { col: P.gold, segs: 4 });
        Bb.push(hx, 1.2 + (i % 2) * 0.4, hz, a + PI / 2);
        Bb.box('plaster', -0.25, 0, -0.75, 0.25, 0.55, 0.75, { col: i % 3 ? WHITE : col(0xf3b7c6) });
        Bb.box('plaster', -0.15, 0.4, 0.55, 0.15, 1.05, 0.85, { col: i % 3 ? WHITE : col(0xf3b7c6) });
        Bb.box('metal_painted', -0.27, 0.5, -0.3, 0.27, 0.62, 0.2, { col: P.red });
        Bb.pop();
      }
    },
  });
  B.collide(x - 0.7, 0.5, z - 0.7, x + 0.7, 6.5, z + 0.7);
}

/** ferris park lamp posts (both LODs: postLamp keeps only the lantern in a far shell) */
function parkLamps(ctx, rec, hw, hd) {
  for (let i = 0; i < 6; i++) postLamp(ctx, -hw + 14 + i * ((rec.w - 16) / 5), -hd + 8, 4.2);
  for (let i = 0; i < 5; i++) postLamp(ctx, -hw + 10 + i * 30, hd - 10, 4.2);
}

function* ferris_wheel(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const R = 38.5;
  const HC = R + 3.6 + 0.95;
  const ZC = -hd + 30;
  // plaza
  B.flat('tiles', -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 0.03, { col: col(0xd9cbb5), tile: 3 });
  // supports: two A-frames carrying the axle
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      S.beam(B, 'metal_painted', [sx * 21, 0, ZC + sz * 8], [0, HC, ZC + sz * 2.6], ctx.lod === 2 ? 2.4 : 1.3, ctx.lod === 2 ? 2.4 : 1.3, { col: P.white });
      S.collideO(B, sx * 18.5, 2.5, ZC + sz * 7.5, 0.8, 2.5, 0.8, 0, 0);
    }
    if (ctx.lod !== 2) {
      S.beam(B, 'metal_painted', [-13.7, HC * 0.35, ZC + sz * 6.4], [13.7, HC * 0.35, ZC + sz * 6.4], 0.6, 0.6, { col: P.white });
      S.beam(B, 'metal_painted', [-7, HC * 0.67, ZC + sz * 4.5], [7, HC * 0.67, ZC + sz * 4.5], 0.5, 0.5, { col: P.white });
    }
  }
  B.cylZ('metal_painted', 0, HC, ZC - 3.2, ZC + 3.2, 1.1, { col: P.steel, segs: 12 });
  if (ctx.detail) for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box('concrete', sx * 21 - 1.6, 0, ZC + sz * 8 - 1.6, sx * 21 + 1.6, 0.8, ZC + sz * 8 + 1.6, { col: C.concrete });
  yield;
  // the wheel (live at LOD0, baked into the far shell)
  const NG = 32;
  ctx.anim({
    kind: 'ferris', x: 0, y: HC, z: ZC, axis: 'z', speed: -0.03, phase: 0.05,
    build(Bb, lod) {
      const segs = lod === 2 ? 24 : 64;
      for (const z of [-1.5, 1.5]) {
        const ring = [];
        const inner = [];
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * PI * 2;
          ring.push([Math.cos(a) * (R + 1), Math.sin(a) * (R + 1), z]);
          inner.push([Math.cos(a) * (R - 3), Math.sin(a) * (R - 3), z]);
        }
        S.tube(Bb, 'metal_painted', ring, lod === 2 ? 0.9 : 0.42, { closed: true, segs: lod ? 4 : 6, col: P.white });
        if (lod === 2) continue;
        S.tube(Bb, 'metal_painted', inner, 0.22, { closed: true, segs: 4, col: P.white });
        // spokes
        for (let i = 0; i < NG; i++) {
          const a = (i / NG) * PI * 2;
          S.beam(Bb, 'metal_painted', [Math.cos(a) * 1.4, Math.sin(a) * 1.4, z * 1.6], [Math.cos(a) * (R + 1), Math.sin(a) * (R + 1), z], 0.14, 0.14, { col: P.white });
        }
      }
      if (lod === 2) return;
      Bb.cylZ('metal_painted', 0, 0, -2.6, 2.6, 2.4, { col: P.white, segs: 14 });
      for (let i = 0; i < NG; i++) {
        const a = (i / NG) * PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        S.beam(Bb, 'metal_painted', [ca * (R + 1), sa * (R + 1), -1.5], [ca * (R + 1), sa * (R + 1), 1.5], 0.3, 0.3, { col: P.white });
        S.beam(Bb, 'metal_painted', [ca * (R - 3), sa * (R - 3), -1.5], [ca * (R + 1), sa * (R + 1), 1.5], 0.12, 0.12, { col: P.white });
        if (lod === 0) {
          // LED chase: coloured lamps along both rims
          const h = HUE[i % HUE.length];
          for (const z of [-1.95, 1.95]) for (let k = 0; k < 3; k++) {
            const b = a + (k / 3) * ((PI * 2) / NG);
            Bb.box('int_glow', Math.cos(b) * (R + 1) - 0.16, Math.sin(b) * (R + 1) - 0.16, z - 0.08, Math.cos(b) * (R + 1) + 0.16, Math.sin(b) * (R + 1) + 0.16, z + 0.08, { col: h, glow: -2.2, faces: z > 0 ? 's' : 'n' });
          }
          Bb.box('int_glow', ca * (R - 3) * 0.5 - 0.1, sa * (R - 3) * 0.5 - 0.1, 2.0, ca * (R - 3) * 0.5 + 0.1, sa * (R - 3) * 0.5 + 0.1, 2.15, { col: P.lampHot, glow: -1.5, faces: 's' });
        }
      }
      // hub emblem
      if (lod === 0) Bb.cylZ('int_glow', 0, 0, 2.6, 2.75, 1.8, { col: [3, 0.5, 1.2], glow: -2, segs: 12 });
    },
    gondola: {
      n: NG, R, seat: [0, -3.45, 0], colors: [0xff3d71, 0x2de2e6, 0xffd23f, 0x7ad35a, 0xff8a3d, 0x9a7dff, 0xffffff, 0x3d8bff], colorKeys: ['metal_painted', 'int_glow'],
      build(Bg, lod) {
        Bg.box('metal_painted', -0.12, -0.9, -0.12, 0.12, 0, 0.12, { col: P.steel });
        S.lathe(Bg, 'metal_painted', 0, -3.65, 0, [[0.2, 0], [1.05, 0.25], [1.25, 0.9], [1.25, 1.25]], { segs: lod ? 6 : 10, col: WHITE });
        if (lod === 0) S.lathe(Bg, 'glass', 0, -2.4, 0, [[1.25, 0], [1.2, 1.1]], { segs: 10, col: WHITE });
        S.lathe(Bg, 'metal_painted', 0, -1.3, 0, [[1.25, 0], [1.0, 0.35], [0.3, 0.45]], { segs: lod ? 6 : 10, col: WHITE });
        if (lod === 0) Bg.box('int_glow', -0.35, -1.42, -0.35, 0.35, -1.32, 0.35, { col: [1.4, 1.4, 1.4], glow: -1.6, faces: 'b' });
      },
    },
  });
  yield;
  // boarding platform + stairs at the bottom of the wheel (+z side)
  const PY = 0.85;
  B.boxC('concrete', -7, 0, ZC + 1.35, 7, PY, ZC + 10, { col: col(0xc9c4ba), tile: 2 });
  B.boxC('concrete', -7, 0, ZC - 10, 7, PY, ZC - 1.35, { col: col(0xc9c4ba), tile: 2 });
  S.stairs(B, 'concrete', -3, 3, ZC + 10, ZC + 13, 0, PY, { col: col(0xc9c4ba), n: 5 });
  ctx.use({ kind: 'ride', x: 0, y: PY, z: ZC + 3.2, yaw: PI, label: '観覧車に乗る（¥500）', range: 3.2 });
  ctx.spot('board', 0, PY, ZC + 3.2, PI);
  ctx.spot('wheel', 0, HC, ZC, 0);
  if (!ctx.detail) {
    luckyCat(ctx, -hw + 16, hd - 18, 0.5);
    // the shell keeps the park's night lights (gate strips, lamp posts): at q=low LOD0 ends at
    // 160 m and the park would otherwise go dark around the lit wheel
    for (const x of [-9, 9]) for (let y = 1; y < 7; y += 1.2) lampBox(ctx, x, y, hd - 4 + 0.52, 0.12, 0.12, 0.03, HUE[(y | 0) % 6], -2);
    parkLamps(ctx, rec, hw, hd);
    return;
  }
  rail(ctx, [[-7, ZC + 1.4], [-7, ZC + 10], [-3, ZC + 10]], PY, 1.05, { col: P.white });
  rail(ctx, [[7, ZC + 1.4], [7, ZC + 10], [3, ZC + 10]], PY, 1.05, { col: P.white });
  // ticket booth + queue rails
  B.push(10, 0, ZC + 14, 0);
  B.boxC('plaster', -2, 0, -1.6, 2, 2.6, 1.6, { col: P.white });
  B.box('roof_flat', -2.5, 2.6, -2.1, 2.5, 2.85, 2.1, { col: col(0xff3d71) });
  B.box('glass', -1.4, 1.0, 1.6, 1.4, 2.2, 1.66, { col: WHITE, faces: 's' });
  K.signBoard(ctx, 0, 3.2, 2.1, 3.4, 's', ctx.sign('チケット', ST.coral), { h: 0.6 });
  B.pop();
  K.ropeLine(ctx, [[-3, ZC + 22], [-3, ZC + 14], [3, ZC + 14], [3, ZC + 20]], {});
  yield;
  // entrance gate arch with the neon name
  const gz = hd - 4;
  for (const x of [-9, 9]) {
    B.boxC('metal_painted', x - 0.5, 0, gz - 0.5, x + 0.5, 7.5, gz + 0.5, { col: P.white });
    for (let y = 1; y < 7; y += 1.2) lampBox(ctx, x, y, gz + 0.52, 0.12, 0.12, 0.03, HUE[(y | 0) % 6], -2);
  }
  B.box('metal_painted', -10, 6.6, gz - 0.6, 10, 8.4, gz + 0.6, { col: col(0x1a1d22), faces: 'nsewtb' });
  K.signBoard(ctx, 0, 7.5, gz + 0.62, 15, 's', ctx.sign('大観覧車 ムゲンアイ', ST.neon), { h: 1.7, glow: 1.5 });
  K.signBoard(ctx, 0, 7.5, gz - 0.62, 15, 'n', ctx.sign('またきてね', ST.coral), { h: 1.4 });
  // carousel, lucky cat, stalls, trees, lamps, benches
  carousel(ctx, hw - 22, hd - 26);
  yield;
  luckyCat(ctx, -hw + 16, hd - 18, 0.5);
  yield;
  const stalls = [['たこ焼き', P.red], ['りんご飴', col(0xff3d71)], ['クレープ', col(0xf2c41d)], ['射的', col(0x2d7fd0)]];
  for (let i = 0; i < stalls.length; i++) yatai(ctx, -30 + i * 9, 0, hd - 36, 0, stalls[i][1], stalls[i][0]);
  for (let i = 0; i < 6; i++) tree(ctx, -hw + 8 + i * ((rec.w - 16) / 5), 0, -hd + 6, 1.1, 'round');
  parkLamps(ctx, rec, hw, hd);
  for (let i = 0; i < 4; i++) bench(ctx, -36 + i * 24, 0, hd - 46, 'x');
  for (const x of [-hw + 6, hw - 6]) for (let z = -hd + 16; z < hd - 10; z += 16) tree(ctx, x, 0, z, 1.0, 'round');
  ctx.spot('plaza', 0, 0, hd - 12, PI);
  ctx.spot('carousel', hw - 22, 0, hd - 16, PI);
}

// ------------------------------------------------------------------------------------------------
// stadium ムゲンスタジアム
// ------------------------------------------------------------------------------------------------

function* stadium(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const AI = 60;
  const BI = 42;
  const AO = Math.min(hw - 14, 88);
  const BO = Math.min(hd - 6, 62);
  const Y0 = 1.3;
  const Y1 = 22;
  const N = ctx.lod === 2 ? 20 : 48;
  const TIERS = 9;
  const tunnel = (a) => Math.abs(a - PI / 2) < 0.13;
  const el = (a, ra, rb) => [Math.cos(a) * ra, Math.sin(a) * rb];
  // plaza + pitch
  B.flat('tiles', -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 0.02, { col: col(0xcfc8bb), tile: 3 });
  if (ctx.lod !== 2) {
    const ps = 10;
    for (let i = 0; i < ps; i++) {
      const x0 = -AI + 2 + (i * (2 * AI - 4)) / ps;
      B.flat('grass', x0, -BI + 2, x0 + (2 * AI - 4) / ps, BI - 2, 0.06, { col: i % 2 ? col(0xd7f0c0) : col(0xf0ffe6), tile: 3 });
    }
  } else B.flat('grass', -AI + 2, -BI + 2, AI - 2, BI - 2, 0.06, { col: WHITE });
  // stands: stepped tiers between the inner and the outer ellipse
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * PI * 2;
    const a1 = ((i + 1) / N) * PI * 2;
    const am = (a0 + a1) * 0.5;
    const gap = tunnel(am);
    const seatC = Math.floor(i / (N / 8)) % 2 ? col(0x2a9fb0) : col(0xe0466e);
    const t0 = gap ? 3 : 0;
    for (let t = t0; t < (ctx.lod ? 1 : TIERS); t++) {
      const k0 = ctx.lod ? 0 : t / TIERS;
      const k1 = ctx.lod ? 1 : (t + 1) / TIERS;
      const ra0 = AI + (AO - AI) * k0;
      const rb0 = BI + (BO - BI) * k0;
      const ra1 = AI + (AO - AI) * k1;
      const rb1 = BI + (BO - BI) * k1;
      const y0 = Y0 + (Y1 - Y0) * k0;
      const y1 = Y0 + (Y1 - Y0) * k1;
      const [p0x, p0z] = el(a0, ra0, rb0);
      const [p1x, p1z] = el(a1, ra0, rb0);
      const [q0x, q0z] = el(a0, ra1, rb1);
      const [q1x, q1z] = el(a1, ra1, rb1);
      const c = ctx.lod ? C.concrete : t === 4 ? C.concrete : (i % 6 === 0 ? C.grey : seatC);
      if (ctx.lod) {
        S.quad4(B, 'concrete', [p0x, y0, p0z], [q0x, y1, q0z], [q1x, y1, q1z], [p1x, y0, p1z], { col: col(0xc0bcb4) });
      } else {
        // riser then tread
        S.quad4(B, 'concrete', [p1x, y0, p1z], [p0x, y0, p0z], [p0x, y1, p0z], [p1x, y1, p1z], { col: C.concrete, tile: 2 });
        S.quad4(B, 'metal_painted', [p0x, y1, p0z], [q0x, y1, q0z], [q1x, y1, q1z], [p1x, y1, p1z], { col: c });
      }
    }
    // front wall to the pitch, outer facade, roof canopy
    const [i0x, i0z] = el(a0, AI, BI);
    const [i1x, i1z] = el(a1, AI, BI);
    if (!gap) S.quad4(B, 'concrete', [i1x, 0, i1z], [i0x, 0, i0z], [i0x, Y0, i0z], [i1x, Y0, i1z], { col: col(0x2a3a4a) });
    const [o0x, o0z] = el(a0, AO + 2, BO + 2);
    const [o1x, o1z] = el(a1, AO + 2, BO + 2);
    const fy0 = gap ? 6 : 0;
    S.quad4(B, 'metal_painted', [o0x, fy0, o0z], [o1x, fy0, o1z], [o1x, Y1 + 5, o1z], [o0x, Y1 + 5, o0z], { col: col(0xeef1f4), tile: 3 });
    if (!ctx.lod) {
      S.quad4(B, 'metal_painted', [o1x, fy0, o1z], [o0x, fy0, o0z], [o0x, Y1 + 5, o0z], [o1x, Y1 + 5, o1z], { col: col(0x8a9098) });
      // vertical fin + night band
      S.beam(B, 'metal_painted', [o0x * 1.012, 0, o0z * 1.012], [o0x * 1.012, Y1 + 6, o0z * 1.012], 0.5, 0.5, { col: P.white });
      S.quad4(B, 'int_glow', [o0x * 1.004, Y1 - 1, o0z * 1.004], [o1x * 1.004, Y1 - 1, o1z * 1.004], [o1x * 1.004, Y1 - 0.4, o1z * 1.004], [o0x * 1.004, Y1 - 0.4, o0z * 1.004], { col: i % 2 ? [0.3, 1.9, 2.1] : [2.4, 0.4, 0.9], glow: -1.6 });
    }
    // roof: annulus from the facade inwards, slightly rising outwards
    const [r0x, r0z] = el(a0, AO - 18, BO - 16);
    const [r1x, r1z] = el(a1, AO - 18, BO - 16);
    S.quad4(B, 'metal_painted', [r0x, Y1 + 5.5, r0z], [o0x, Y1 + 7, o0z], [o1x, Y1 + 7, o1z], [r1x, Y1 + 5.5, r1z], { col: col(0xf2f4f6) });
    if (!ctx.lod) S.quad4(B, 'metal_painted', [r1x, Y1 + 5.3, r1z], [o1x, Y1 + 6.8, o1z], [o0x, Y1 + 6.8, o0z], [r0x, Y1 + 5.3, r0z], { col: col(0x3a4048) });
    // colliders: the rake (one oriented slab per segment) + the facade
    if (!ctx.lod) {
      const ka = gap ? 3 / TIERS : 0;
      const [s0x, s0z] = el(am, AI + (AO - AI) * ka, BI + (BO - BI) * ka);
      const [s1x, s1z] = el(am, AO, BO);
      const ys = Y0 + (Y1 - Y0) * ka;
      const run = Math.hypot(s1x - s0x, s1z - s0z);
      const yaw = Math.atan2(s1x - s0x, s1z - s0z);
      const pitch = Math.atan2(Y1 - ys, run);
      const len = Math.hypot(run, Y1 - ys);
      const wseg = Math.hypot(...el(a1, (AI + AO) * 0.5, (BI + BO) * 0.5).map((v, k) => v - el(a0, (AI + AO) * 0.5, (BI + BO) * 0.5)[k])) * 0.5 + 0.4;
      const ax = S.basis(yaw, pitch);
      const c = S.vsub([(s0x + s1x) * 0.5, (ys + Y1) * 0.5, (s0z + s1z) * 0.5], S.vmul(ax[1], 0.6));
      S.collideO(B, c[0], c[1], c[2], wseg, 0.6, len * 0.5, yaw, pitch);
      if (!gap) {
        const [m0x, m0z] = el(am, AI, BI);
        S.collideO(B, m0x, Y0 * 0.5, m0z, wseg, Y0 * 0.5, 0.25, yaw, 0);
      }
      const [f0x, f0z] = el(am, AO + 2, BO + 2);
      S.collideO(B, f0x, (fy0 + Y1 + 5) * 0.5, f0z, wseg, (Y1 + 5 - fy0) * 0.5, 0.4, yaw, 0);
    }
    if (i % 8 === 7) yield;
  }
  // floodlight banks on the roof edge (8), lit at night
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * PI * 2 + PI / 8;
    const [x, z] = el(a, AO - 17, BO - 15);
    B.box('metal_painted', x - 3, Y1 + 5.5, z - 0.6, x + 3, Y1 + 8.5, z + 0.6, { col: P.darksteel, faces: 'nsewtb' });
    B.push(x, Y1 + 7, z, Math.atan2(-x, -z));
    lampBox(ctx, 0, 0, 0.65, 2.8, 1.3, 0.06, [3.2, 3.2, 3], ctx.lod ? -2 : -3);
    B.pop();
  }
  // far shell: the forecourt lamp row stays lit at night (lantern only)
  if (!ctx.detail) for (let i = 0; i < 8; i++) postLamp(ctx, -hw + 12 + i * ((rec.w - 24) / 7), hd - 2, 5);
  // pitch markings, goals
  if (ctx.detail) {
    const L = 52;
    const W = 34;
    const y = 0.09;
    B.rectOutline('mark', -L, -W, L, W, y, 0.14, { col: C.white });
    B.line('mark', 0, -W, 0, W, y, 0.14, { col: C.white });
    const circ = [];
    for (let i = 0; i <= 32; i++) circ.push([Math.cos((i / 32) * PI * 2) * 9.15, Math.sin((i / 32) * PI * 2) * 9.15]);
    for (let i = 0; i < 32; i++) B.line('mark', circ[i][0], circ[i][1], circ[i + 1][0], circ[i + 1][1], y, 0.14, { col: C.white });
    for (const s of [-1, 1]) {
      B.rectOutline('mark', s > 0 ? L - 16.5 : -L, -20.15, s > 0 ? L : -L + 16.5, 20.15, y, 0.14, { col: C.white });
      B.rectOutline('mark', s > 0 ? L - 5.5 : -L, -9.15, s > 0 ? L : -L + 5.5, 9.15, y, 0.14, { col: C.white });
      const gx = s * L;
      S.tube(B, 'metal_painted', [[gx, 0, -3.66], [gx, 2.44, -3.66], [gx, 2.44, 3.66], [gx, 0, 3.66]], 0.07, { segs: 6, col: P.white });
      S.tube(B, 'metal_painted', [[gx, 2.44, -3.66], [gx + s * 2, 1.2, -3.66], [gx + s * 2, 0, -3.66]], 0.03, { segs: 4, col: P.white });
      S.tube(B, 'metal_painted', [[gx, 2.44, 3.66], [gx + s * 2, 1.2, 3.66], [gx + s * 2, 0, 3.66]], 0.03, { segs: 4, col: P.white });
      S.quad4(B, 'glass', [gx + s * 2, 0, -3.66], [gx + s * 2, 0, 3.66], [gx + s * 2, 1.2, 3.66], [gx + s * 2, 1.2, -3.66], { col: WHITE, double: true });
      B.collide(gx - 0.1, 0, -3.8, gx + 0.1 + s * 0, 2.5, -3.5, { soft: true });
      B.collide(gx - 0.1, 0, 3.5, gx + 0.1, 2.5, 3.8, { soft: true });
    }
    for (let k = 0; k < 4; k++) K.lightPool(ctx, (k % 2 ? 1 : -1) * 28, (k < 2 ? 1 : -1) * 18, 30, C.white, 0.22);
    yield;
    // scoreboard at the back (−z) above the stands
    const [sx, sz] = el(-PI / 2, AO - 4, BO - 4);
    B.box('metal_painted', sx - 11, Y1 + 0.5, sz - 1.2, sx + 11, Y1 + 8.5, sz - 0.2, { col: P.black, faces: 'nsewtb' });
    B.collide(sx - 11, Y1, sz - 1.2, sx + 11, Y1 + 8.5, sz - 0.2);
    K.signBoard(ctx, sx, Y1 + 4.5, sz - 0.18, 20, 's', ctx.sign('ムゲンFC 2 - 1 ナミハマ', ST.board), { h: 5, depth: 0.05 });
    // front: the name over the tunnel, ticket booths, lamps
    const [tx, tz] = el(PI / 2, AO + 2.4, BO + 2.4);
    K.signBoard(ctx, tx, 13, tz, 30, 's', ctx.sign('ムゲンスタジアム', ST.boardW), { h: 4, depth: 0.2 });
    lampBox(ctx, tx, 6.2, tz + 0.1, 5, 0.08, 0.15, P.lamp, 1.4);
    for (const s of [-1, 1]) {
      B.push(s * 24, 0, hd - 4, 0);
      B.boxC('plaster', -2.5, 0, -1.5, 2.5, 2.8, 1.5, { col: P.white });
      B.box('roof_flat', -3, 2.8, -2, 3, 3.05, 2, { col: col(0x2de2e6) });
      K.signBoard(ctx, 0, 2.2, 1.55, 3.6, 's', ctx.sign('チケット売場', ST.coral), { h: 0.7 });
      B.pop();
    }
    for (let i = 0; i < 8; i++) postLamp(ctx, -hw + 12 + i * ((rec.w - 24) / 7), hd - 2, 5);
    // vehicle tunnel lining
    const [g0x, g0z] = el(PI / 2, AI, BI);
    B.box('concrete', g0x - 4.6, 0, g0z, g0x - 4.2, 6, tz, { col: C.concrete });
    B.box('concrete', g0x + 4.2, 0, g0z, g0x + 4.6, 6, tz, { col: C.concrete });
    B.collide(g0x - 4.8, 0, g0z, g0x - 4.2, 6, tz);
    B.collide(g0x + 4.2, 0, g0z, g0x + 4.8, 6, tz);
    lampBox(ctx, g0x, 5.8, (g0z + tz) * 0.5, 0.15, 0.05, (tz - g0z) * 0.4, P.cool, 1.2);
    ctx.spot('tunnel', g0x, 0, tz + 6, PI);
    ctx.spot('pitch', 0, 0.1, 0, 0);
    ctx.spot('kickoff', 0, 0.1, 0, PI / 2);
  }
  const [ux, uz] = el(-PI / 2, (AI + AO) * 0.5, (BI + BO) * 0.5);
  ctx.spot('stands', ux, Y0 + (Y1 - Y0) * 0.5, uz, 0);
}

// ------------------------------------------------------------------------------------------------
// central station ムゲン中央駅
// ------------------------------------------------------------------------------------------------

function trainCar(ctx, x, z0, z1, livery) {
  const { B } = ctx;
  B.box('metal_painted', x - 1.45, 1.05, z0, x + 1.45, 4.0, z1, { col: col(0xe9ecef), faces: 'nsewt' });
  B.collide(x - 1.45, 0.4, z0, x + 1.45, 4.0, z1);
  if (!ctx.detail) return;
  for (const s of [-1, 1]) {
    B.box('metal_painted', x + s * 1.46 - 0.01, 1.5, z0 + 0.4, x + s * 1.46 + 0.01, 1.8, z1 - 0.4, { col: livery, faces: s > 0 ? 'e' : 'w' });
    B.box('glass', x + s * 1.47 - 0.01, 2.3, z0 + 1.2, x + s * 1.47 + 0.01, 3.3, z1 - 1.2, { col: col(0x6a7a88), faces: s > 0 ? 'e' : 'w' });
    for (let k = 0; k < 3; k++) {
      const zc = z0 + (z1 - z0) * (0.18 + k * 0.32);
      B.box('metal_painted', x + s * 1.48 - 0.01, 1.2, zc - 0.65, x + s * 1.48 + 0.01, 3.5, zc + 0.65, { col: col(0xb9c0c6), faces: s > 0 ? 'e' : 'w' });
    }
    lampBox(ctx, x + s * 1.48, 3.55, (z0 + z1) * 0.5, 0.01, 0.05, (z1 - z0) * 0.42, P.cool, -0.8);
  }
  B.box('metal_painted', x - 1.2, 0.45, z0 + 1, x + 1.2, 1.05, z1 - 1, { col: P.darksteel });
  B.box('roof_flat', x - 1.3, 4.0, z0 + 0.2, x + 1.3, 4.2, z1 - 0.2, { col: C.grey });
}

function* train_station(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const zf = hd - 6;
  const zb = zf - 34;
  const fac = ctx.facade('facade_office_2');
  // concourse building (front), two storeys, glass front with a curved canopy
  B.flat('asphalt', -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 0.02, { col: WHITE, tile: 4 });
  B.boxC('plaster', -hw + 2, 0, zb, hw - 2, 16, zf - 2, { col: col(0xe6e2da), tile: 3 });
  B.box('roof_flat', -hw + 1.6, 16, zb - 0.4, hw - 1.6, 16.6, zf - 1.6, { col: C.grey });
  B.box('glass', -hw + 6, 0.2, zf - 2, hw - 6, 13.5, zf - 1.9, { col: WHITE, faces: 's' });
  if (ctx.detail) {
    for (let x = -hw + 6; x <= hw - 6 + 0.01; x += 4.5) B.box('metal_painted', x - 0.12, 0, zf - 1.95, x + 0.12, 13.5, zf - 1.8, { col: P.darksteel });
    for (const y of [4.5, 9]) B.box('metal_painted', -hw + 6, y - 0.15, zf - 1.95, hw - 6, y + 0.15, zf - 1.8, { col: P.darksteel });
    K.facadeBox(ctx, fac, -hw + 2, 0, zb, -hw + 6, 16, zf - 2, 0, 's');
    // canopy
    B.box('metal_painted', -hw + 4, 5.2, zf - 2, hw - 4, 5.6, zf + 3, { col: col(0xf2f2f2), faces: 'nsewtb' });
    for (const x of [-hw + 5, -8, 8, hw - 5]) B.boxC('metal_painted', x - 0.15, 0, zf + 2.6, x + 0.15, 5.2, zf + 2.9, { col: P.darksteel });
    lampBox(ctx, 0, 5.15, zf + 0.5, hw - 6, 0.04, 1.6, P.lamp, 1.2);
    K.lightSpill(ctx, -hw + 6, hw - 6, zf - 1.9, 8, C.warmwhite, 0.5);
    K.signBoard(ctx, 0, 14.7, zf - 1.75, 22, 's', ctx.sign('ムゲン中央駅', ST.boardW), { h: 2.6 });
    // clock
    B.cylZ('metal_painted', 18, 14.5, zf - 1.8, zf - 1.6, 1.3, { col: P.white, segs: 16 });
    B.cylZ('int_glow', 18, 14.5, zf - 1.6, zf - 1.5, 1.15, { col: [1.4, 1.4, 1.3], glow: 0.6, segs: 16 });
    S.beam(B, 'metal_painted', [18, 14.5, zf - 1.42], [18.5, 15.3, zf - 1.42], 0.07, 0.04, { col: P.black });
    S.beam(B, 'metal_painted', [18, 14.5, zf - 1.4], [17.3, 14.2, zf - 1.4], 0.09, 0.04, { col: P.black });
    // entrance doors
    for (const x of [-12, 0, 12]) K.slidingDoor(ctx, x, zf - 1.95, 3.2, 2.6, 's', {});
  }
  yield;
  // platforms + tracks behind (−z), under a barrel shed + platform canopies
  const z0 = -hd + 4;
  const z1 = zb;
  const tracks = [-24, -6, 6, 24];
  const plats = [[-19.5, -10.5], [10.5, 19.5]];
  for (const tx of tracks) {
    B.box('concrete', tx - 1.8, 0, z0, tx + 1.8, 0.25, z1, { col: col(0x7a7570), tile: 2 });
    if (ctx.detail) {
      for (const s of [-0.72, 0.72]) B.box('metal_painted', tx + s - 0.05, 0.25, z0, tx + s + 0.05, 0.42, z1, { col: P.steel });
      for (let z = z0 + 0.5; z < z1; z += 1.2) B.box('concrete', tx - 1.2, 0.25, z, tx + 1.2, 0.32, z + 0.25, { col: col(0x9a948c) });
      B.boxC('metal_painted', tx - 1.2, 0, z0, tx + 1.2, 1.1, z0 + 0.6, { col: P.red });
    }
  }
  for (const [x0, x1] of plats) {
    B.boxC('concrete', x0, 0, z0 + 2, x1, 1.1, z1, { col: col(0xc4bfb6), tile: 2 });
    if (ctx.detail) {
      for (const xe of [x0 + 0.3, x1 - 0.3]) B.box('metal_painted', xe - 0.25, 1.1, z0 + 2, xe + 0.25, 1.12, z1, { col: P.yellow, faces: 't' });
      S.ramp(B, 'concrete', x0 + 2, x1 - 2, z1, z1 + 6, 1.1, 0.02, 0.4, { col: col(0xc4bfb6) });
      // platform canopy on a centre row of columns
      const xm = (x0 + x1) * 0.5;
      for (let z = z0 + 6; z < z1 - 2; z += 12) B.boxC('metal_painted', xm - 0.2, 1.1, z - 0.2, xm + 0.2, 5.4, z + 0.2, { col: P.darksteel });
      B.box('metal_painted', x0 - 0.6, 5.4, z0 + 3, x1 + 0.6, 5.7, z1, { col: col(0xe8e8e8), faces: 'nsewtb' });
      for (let z = z0 + 8; z < z1 - 4; z += 16) {
        lampBox(ctx, xm, 5.35, z, 0.25, 0.04, 3, P.cool, 1.3);
        K.signBoard(ctx, xm, 4.2, z + 4, 3.2, 's', ctx.sign(xm < 0 ? '1・2番線 環状方面' : '3・4番線 港方面', ST.board), { h: 0.55 });
        bench(ctx, xm, 1.1, z - 4, 'z');
      }
    }
  }
  yield;
  // big station shed (barrel vault) over the tracks
  B.push(0, 0, (z0 + z1) * 0.5 + 6, 0);
  const L = (z1 - z0) * 0.62;
  S.vault(B, 'metal_painted', -hw + 1, hw - 1, -L * 0.5, L * 0.5, 13, ctx.lod === 2 ? 6 : 7, { segs: ctx.lod === 2 ? 5 : 12, col: col(0xdfe4e8), inner: col(0x6c747c) });
  if (ctx.detail) {
    for (let z = -L * 0.5; z <= L * 0.5 + 0.1; z += L / 6) {
      const arc = [];
      for (let i = 0; i <= 12; i++) {
        const x = -hw + 1 + ((2 * hw - 2) * i) / 12;
        const t = (x / (hw - 1));
        arc.push([x, 13 + 7 * (1 - t * t) - 0.3, z]);
      }
      S.tube(B, 'metal_painted', arc, 0.25, { segs: 4, col: P.darksteel });
    }
    for (const x of [-hw + 1.4, hw - 1.4]) for (let z = -L * 0.5; z <= L * 0.5 + 0.1; z += L / 6) B.boxC('metal_painted', x - 0.4, 0, z - 0.4, x + 0.4, 13, z + 0.4, { col: P.darksteel });
  }
  B.pop();
  // parked trains (static)
  trainCar(ctx, -6, z0 + 6, z0 + 25.5, col(0x2a9d5a));
  trainCar(ctx, -6, z0 + 26.5, z0 + 46, col(0x2a9d5a));
  trainCar(ctx, -6, z0 + 47, z0 + 66.5, col(0x2a9d5a));
  trainCar(ctx, 24, z0 + 30, z0 + 49.5, col(0xff3d71));
  trainCar(ctx, 24, z0 + 50.5, z0 + 70, col(0xff3d71));
  if (ctx.detail) {
    for (const x of [-6, 24]) lampBox(ctx, x, 2.2, z0 + (x < 0 ? 66.55 : 70.05), 0.9, 0.12, 0.02, P.whiteHot, 0.6);
    ctx.spot('platform', -15, 1.1, (z0 + z1) * 0.5, 0);
    ctx.spot('platform', 15, 1.1, (z0 + z1) * 0.5, 0);
    ctx.spot('concourse', 0, 0, zf + 4, PI);
  }
}

// ------------------------------------------------------------------------------------------------
// shrine 神社 / temple 寺
// ------------------------------------------------------------------------------------------------

function torii(ctx, x, y, z, w, h, c) {
  const { B } = ctx;
  const cc = c || P.vermilion;
  const r = Math.max(0.25, w * 0.045);
  for (const sx of [-1, 1]) {
    B.cyl('wood', x + sx * w * 0.5, y, z, r, h, { col: cc, segs: 10, r2: r * 0.88 });
    B.cyl('wood', x + sx * w * 0.5, y, z, r * 1.2, 0.5, { col: P.toriiBlack, segs: 10 });
    B.collide(x + sx * w * 0.5 - r, y, z - r, x + sx * w * 0.5 + r, y + h, z + r);
  }
  // nuki + kasagi (black top beam with upswept ends)
  B.box('wood', x - w * 0.5 - r * 2, y + h * 0.74, z - r * 0.6, x + w * 0.5 + r * 2, y + h * 0.74 + r * 1.3, z + r * 0.6, { col: cc });
  const top = y + h;
  const ext = w * 0.5 + r * 4.5;
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const xx = -ext + 2 * ext * t;
    const lift = Math.pow(Math.abs(2 * t - 1), 3) * r * 2.4;
    pts.push([x + xx, top + lift, z]);
  }
  S.tube(ctx.B, 'wood', pts.map((p) => [p[0], p[1] - r * 0.4, p[2]]), r * 0.85, { segs: 6, col: cc });
  S.tube(ctx.B, 'wood', pts.map((p) => [p[0], p[1] + r * 0.45, p[2]]), r * 0.75, { segs: 6, col: P.toriiBlack });
  B.box('wood', x - r * 0.6, y + h * 0.74 + r * 1.3, z - r * 0.4, x + r * 0.6, top - r, z + r * 0.4, { col: cc });
}

function toroPair(ctx, x, z, y) {
  S.toro(ctx.B, -x, y || 0, z, 1.25, { col: P.stone });
  S.toro(ctx.B, x, y || 0, z, 1.25, { col: P.stone });
  ctx.B.collide(-x - 0.4, y || 0, z - 0.4, -x + 0.4, (y || 0) + 1.7, z + 0.4);
  ctx.B.collide(x - 0.4, y || 0, z - 0.4, x + 0.4, (y || 0) + 1.7, z + 0.4);
}

/** hall(ctx, x0, z0, x1, z1, y, h, opts) — raised timber hall with vermilion posts and a big roof */
function hall(ctx, x0, z0, x1, z1, y, h, o) {
  const { B } = ctx;
  const post = o.post || P.vermilion;
  B.boxC('concrete', x0 - 0.6, y - 0.05, z0 - 0.6, x1 + 0.6, y + 0.9, z1 + 0.6, { col: P.stone, tile: 1.5 });
  B.box('wood', x0 - 0.4, y + 0.9, z0 - 0.4, x1 + 0.4, y + 1.05, z1 + 0.4, { col: P.timber, tile: 1.5 });
  B.collide(x0 - 0.4, y + 0.9, z0 - 0.4, x1 + 0.4, y + 1.05, z1 + 0.4);
  B.box('plaster', x0 + 0.3, y + 1.05, z0 + 0.3, x1 - 0.3, y + h, z1 - 1.6, { col: o.wall || col(0xf1ead8), faces: 'nsewt' });
  B.collide(x0 + 0.3, y + 1.05, z0 + 0.3, x1 - 0.3, y + h, z1 - 1.6);
  if (ctx.detail) {
    // posts
    const nx = Math.max(2, Math.round((x1 - x0) / 2.2));
    for (let i = 0; i <= nx; i++) {
      const x = x0 + ((x1 - x0) * i) / nx;
      for (const z of [z0 + 0.1, z1 - 0.1]) B.cyl('wood', x, y + 1.05, z, 0.17, h - 1.05, { col: post, segs: 8 });
    }
    // lattice doors on the front wall (dark wood) + golden fittings
    for (let i = 0; i < nx; i++) {
      const xa = x0 + ((x1 - x0) * i) / nx + 0.25;
      const xb = x0 + ((x1 - x0) * (i + 1)) / nx - 0.25;
      B.box('wood', xa, y + 1.1, z1 - 1.62, xb, y + h - 0.6, z1 - 1.58, { col: P.cedar, faces: 's' });
      for (let k = 1; k < 4; k++) B.box('wood', xa, y + 1.1 + k * ((h - 1.7) / 4), z1 - 1.58, xb, y + 1.16 + k * ((h - 1.7) / 4), z1 - 1.55, { col: P.timber, faces: 's' });
    }
    B.box('wood', x0, y + h - 0.45, z0, x1, y + h - 0.2, z1, { col: post });
    rail(ctx, [[x0 - 0.35, z1 + 0.35], [x1 + 0.35, z1 + 0.35]], y + 1.05, 0.6, { col: post, r: 0.045 });
  }
  S.jroof(B, 'roof_tile', x0, z0, x1, z1, y + h, o.roofH || (z1 - z0) * 0.42, { over: o.over || 1.6, lift: o.lift || 0.6, sag: 0.3, col: P.kawara, under: P.timber, edge: col(0x2c2f33), ridgeCol: col(0x2c2f33), steps: ctx.lod ? 3 : 6 });
}

function* shrine(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  // yard: gravel on a plinth (lotless shrines sit on a stone terrace with steps at the front)
  const top = rec.lotless ? Math.max(0.4, gy(ctx, 0, 0) + 0.6) : 0.02;
  if (rec.lotless) {
    plinth(ctx, 'concrete', -hw + 1, -hd + 1, hw - 1, hd - 7, top, { col: P.stone });
    const gf = gy(ctx, 0, hd - 3);
    if (top - gf > 0.3) S.stairs(B, 'concrete', -3, 3, hd - 7, hd - 1, gf, top, { col: P.stone });
  }
  B.flat('concrete', -hw + 1.2, -hd + 1.2, hw - 1.2, rec.lotless ? hd - 7.2 : hd - 0.5, top + 0.02, { col: col(0xd6d0c2), tile: 1.5 });
  // sandō (stone path)
  const zFront = rec.lotless ? hd - 8 : hd - 2;
  B.flat('concrete', -1.4, -hd + 8, 1.4, zFront, top + 0.05, { col: col(0xa8a196), tile: 1.2 });
  // grand torii
  torii(ctx, 0, top, zFront - 1, Math.min(9, rec.w - 6), Math.min(8.5, rec.w * 0.55));
  yield;
  // haiden at the back
  const hx = Math.min(5.2, hw - 2.2);
  hall(ctx, -hx, -hd + 2, hx, -hd + 2 + Math.min(9, rec.d * 0.32), top, 5.4, { roofH: 3.4 });
  const zh = -hd + 2 + Math.min(9, rec.d * 0.32);
  if (ctx.detail) {
    // offering box, bell rope (suzu), shimenawa
    B.boxC('wood', -1.2, top, zh + 0.7, 1.2, top + 0.9, zh + 1.5, { col: P.cedar });
    for (let i = 0; i < 6; i++) B.box('wood', -1.15 + i * 0.4, top + 0.9, zh + 0.7, -0.95 + i * 0.4, top + 0.95, zh + 1.5, { col: P.timber });
    S.tube(B, 'wood', [[-0.1, top + 5.0, zh + 0.4], [0.05, top + 3.0, zh + 0.5], [0, top + 1.3, zh + 0.6]], 0.06, { segs: 5, col: col(0xd9b45a) });
    S.dome(B, 'metal_painted', 0, top + 4.7, zh + 0.4, 0.3, { segs: 8, rings: 3, col: P.gold });
    const rope = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      rope.push([-hx + 0.6 + (2 * hx - 1.2) * t, top + 4.6 - Math.sin(t * PI) * 0.45, zh + 0.25]);
    }
    S.tube(B, 'wood', rope, 0.16, { segs: 6, col: col(0xd9c48a) });
    for (let i = 1; i < 5; i++) B.box('plaster', -hx + 0.6 + (2 * hx - 1.2) * (i / 5) - 0.12, top + 3.6, zh + 0.22, -hx + 0.6 + (2 * hx - 1.2) * (i / 5) + 0.12, top + 4.3, zh + 0.28, { col: WHITE, faces: 's' });
    ctx.use({ kind: 'pray', x: 0, y: top, z: zh + 2.4, yaw: PI, label: 'お参りする（鈴を鳴らす）' });
    ctx.spot('worship', 0, top, zh + 2.4, PI);
    // lantern pairs along the path, komainu
    for (let z = zh + 5; z < zFront - 3; z += 4.5) toroPair(ctx, 2.6, z, top);
    for (const sx of [-1, 1]) {
      B.push(sx * 2.4, top, zFront - 3.2, sx * -0.4);
      B.box('concrete', -0.5, 0, -0.5, 0.5, 0.7, 0.5, { col: P.stone });
      S.lathe(B, 'concrete', 0, 0.7, 0, [[0.4, 0], [0.42, 0.5], [0.3, 0.9], [0.32, 1.25], [0, 1.5]], { segs: 7, col: col(0x8f8a80), flat: true });
      B.pop();
      B.collide(sx * 2.4 - 0.5, top, zFront - 3.7, sx * 2.4 + 0.5, top + 2.2, zFront - 2.7);
    }
    // chōzuya (purification pavilion)
    B.push(hw - 3.2, top, zh + 5, 0);
    B.boxC('concrete', -0.9, 0, -0.5, 0.9, 0.8, 0.5, { col: P.stone });
    B.box('lm_water', -0.75, 0.81, -0.35, 0.75, 0.82, 0.35, { col: col(0x7fb7c0), faces: 't' });
    for (const [x, z] of [[-1.1, -0.8], [1.1, -0.8], [-1.1, 0.8], [1.1, 0.8]]) B.box('wood', x - 0.08, 0, z - 0.08, x + 0.08, 2.4, z + 0.08, { col: P.cedar });
    S.gable(B, 'roof_tile', -1.3, -1.0, 1.3, 1.0, 2.4, 0.8, { col: P.kawara, over: 0.35 });
    B.pop();
    // sacred tree with shimenawa + ema rack
    const tx = -hw + 3.2;
    const tz = zh + 3.5;
    B.cyl('wood', tx, top, tz, 0.9, 7, { col: col(0x4a3324), segs: 10, r2: 0.6 });
    S.lathe(B, 'grass', tx, top + 5, tz, [[3.4, 0], [3.8, 2.4], [3, 5], [1.4, 7], [0, 8]], { segs: 9, col: col(0x2f5a2a), flat: true, capBottom: true });
    S.lathe(B, 'wood', tx, top + 2.0, tz, [[0.98, 0], [1.0, 0.25]], { segs: 12, col: col(0xd9c48a) });
    B.collide(tx - 0.9, top, tz - 0.9, tx + 0.9, top + 6, tz + 0.9);
    B.push(-hw + 3.2, top, zh + 8, PI * 0.5);
    B.box('wood', -1.2, 0.9, -0.1, 1.2, 1.5, 0.1, { col: P.timber });
    for (let i = 0; i < 8; i++) B.box('wood', -1.1 + i * 0.29, 1.0, 0.1, -0.88 + i * 0.29, 1.3, 0.13, { col: col(0xe8d7b0), faces: 's' });
    for (const x of [-1.2, 1.2]) B.box('wood', x - 0.05, 0, -0.05, x + 0.05, 1.7, 0.05, { col: P.cedar });
    B.pop();
    // name board on a post
    B.box('wood', hw - 1.6, top, zFront - 0.3, hw - 1.4, top + 2.6, zFront - 0.1, { col: P.cedar });
    K.signBoard(ctx, hw - 1.5, top + 1.6, zFront + 0.0, 0.45, 's', ctx.sign(rec.name, ST.woodV), { h: 1.8, depth: 0.05 });
    K.lightPool(ctx, 0, zh + 2, 4, C.warmwhite, 0.35);
  }
  // lanterns strung along the hall front (also in the far shell: the night silhouette)
  for (let i = 0; i < 6; i++) chochin(ctx, -hx + 0.8 + i * ((2 * hx - 1.6) / 5), top + 5.0, zh + 1.1, 0.7);
  ctx.spot('torii', 0, top, zFront + 1, PI);
}

function pagoda(ctx, x, z, y, base, n, storey) {
  const { B } = ctx;
  B.boxC('concrete', x - base * 0.5 - 0.8, y, z - base * 0.5 - 0.8, x + base * 0.5 + 0.8, y + 0.9, z + base * 0.5 + 0.8, { col: P.stone });
  let yy = y + 0.9;
  for (let i = 0; i < n; i++) {
    const w = base * (1 - i * 0.09);
    const h = i === 0 ? storey * 1.1 : storey * 0.78;
    B.box('wood', x - w * 0.42, yy, z - w * 0.42, x + w * 0.42, yy + h, z + w * 0.42, { col: i === 0 ? col(0xb5432e) : col(0xa63c2a), tile: 1.5 });
    if (ctx.detail) {
      for (const s of [-1, 1]) {
        B.box('plaster', x - w * 0.16, yy + 0.3, z + s * w * 0.42 - 0.02, x + w * 0.16, yy + h * 0.8, z + s * w * 0.42 + 0.02, { col: col(0xf0e8d0), faces: s > 0 ? 's' : 'n' });
        B.box('plaster', x + s * w * 0.42 - 0.02, yy + 0.3, z - w * 0.16, x + s * w * 0.42 + 0.02, yy + h * 0.8, z + w * 0.16, { col: col(0xf0e8d0), faces: s > 0 ? 'e' : 'w' });
      }
    }
    // lit doorway on the ground storey (kept in the far shell)
    if (i === 0) lampBox(ctx, x, yy + 1.2, z + w * 0.43, 0.6, 0.6, 0.02, P.warm, -1.2);
    yy += h;
    S.jroof(B, 'roof_tile', x - w * 0.42, z - w * 0.42, x + w * 0.42, z + w * 0.42, yy, w * 0.16, { over: w * 0.3, lift: 0.45, sag: 0.35, col: P.kawara, under: col(0xa63c2a), steps: ctx.lod ? 2 : 4, ridge: 0.01 });
    yy += w * 0.12;
  }
  // sōrin spire
  B.cyl('metal_painted', x, yy, z, 0.18, 7.5, { col: col(0x7a6a3a), segs: 6 });
  if (ctx.lod !== 2) for (let k = 0; k < 9; k++) B.cyl('metal_painted', x, yy + 1.2 + k * 0.55, z, 0.42, 0.12, { col: col(0x9a8540), segs: 8 });
  B.collide(x - base * 0.42, y, z - base * 0.42, x + base * 0.42, yy, z + base * 0.42);
  return yy + 7.5;
}

function* temple(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  const top = rec.lotless ? Math.max(0.4, gy(ctx, 0, 0) + 0.6) : 0.02;
  if (rec.lotless) {
    plinth(ctx, 'concrete', -hw + 1, -hd + 1, hw - 1, hd - 6, top, { col: P.stone });
    const gf = gy(ctx, 0, hd - 2.5);
    if (top - gf > 0.3) S.stairs(B, 'concrete', -3, 3, hd - 6, hd - 1, gf, top, { col: P.stone });
  }
  B.flat('concrete', -hw + 1.2, -hd + 1.2, hw - 1.2, rec.lotless ? hd - 6.2 : hd - 0.5, top + 0.02, { col: col(0xd8d2c4), tile: 1.5 });
  const base = Math.min(7, rec.w * 0.42);
  const px = rec.lotless ? -hw + base * 0.5 + 3 : -hw + base * 0.5 + 1.2;
  pagoda(ctx, px, -hd + base * 0.5 + 2, top, base, 5, 4.2);
  yield;
  if (rec.lotless && rec.w >= 30) hall(ctx, 1, -hd + 2, hw - 2.5, -hd + 12, top, 5.8, { roofH: 3.8, post: col(0x6b4a30), wall: col(0xeee6d2) });
  // bell house (shōrō) with the great bell
  const bx = rec.lotless ? hw - 5.5 : hw - 3.4;
  const bz = rec.lotless ? hd - 12 : 2;
  B.boxC('concrete', bx - 2.6, top, bz - 2.6, bx + 2.6, top + 0.8, bz + 2.6, { col: P.stone });
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) B.boxC('wood', bx + sx * 1.9 - 0.16, top + 0.8, bz + sz * 1.9 - 0.16, bx + sx * 1.9 + 0.16, top + 4.6, bz + sz * 1.9 + 0.16, { col: P.cedar });
  S.jroof(B, 'roof_tile', bx - 2.1, bz - 2.1, bx + 2.1, bz + 2.1, top + 4.6, 1.4, { over: 1.1, lift: 0.45, col: P.kawara, under: P.timber, steps: ctx.lod ? 2 : 4 });
  S.lathe(B, 'metal_painted', bx, top + 1.6, bz, [[1.05, 0], [1.0, 0.2], [0.9, 1.4], [0.75, 2.1], [0.35, 2.35], [0.1, 2.5]], { segs: 14, col: col(0x4f6e5c), capBottom: true });
  if (ctx.detail) {
    B.box('wood', bx - 1.9, top + 4.2, bz - 0.12, bx + 1.9, top + 4.45, bz + 0.12, { col: P.cedar });
    B.cyl('wood', bx, top + 2.3, bz + 1.8, 0.14, 0.01, { col: P.cedar });
    S.beam(B, 'wood', [bx - 1.6, top + 2.4, bz + 1.3], [bx + 1.6, top + 2.4, bz + 1.3], 0.22, 0.22, { col: col(0xc8a37a) });
    ctx.use({ kind: 'bell', x: bx, y: top + 0.8, z: bz + 3.4, yaw: PI, label: '鐘をつく' });
    ctx.spot('bell', bx, top + 0.8, bz + 3.4, PI);
    // gate + incense burner + lanterns
    const gz = rec.lotless ? hd - 7 : hd - 2;
    for (const sx of [-1, 1]) B.boxC('wood', sx * 2 - 0.2, top, gz - 0.2, sx * 2 + 0.2, top + 3.8, gz + 0.2, { col: P.cedar });
    S.jroof(B, 'roof_tile', -2.4, gz - 0.9, 2.4, gz + 0.9, top + 3.8, 1.0, { over: 0.8, lift: 0.3, col: P.kawara, under: P.timber, steps: 3 });
    K.signBoard(ctx, 0, top + 3.3, gz + 0.25, 2.6, 's', ctx.sign(rec.name, ST.wood), { h: 0.65 });
    S.lathe(B, 'metal_painted', 0, top, gz - 5, [[0.6, 0], [0.4, 0.3], [0.7, 0.9], [0.75, 1.1]], { segs: 10, col: col(0x3c4a40) });
    ctx.fx({ preset: 'smoke', x: 0, y: top + 1.2, z: gz - 5, rate: 1.2, scale: 0.35, range: 60 });
    toroPair(ctx, 2.2, gz - 2.5, top);
    for (let i = 0; i < 4; i++) chochin(ctx, -1.5 + i, top + 3.6, gz + 0.95, 0.55);
    K.lightPool(ctx, px, -hd + base + 4, 5, C.warmwhite, 0.3);
    ctx.spot('pagoda', px, top, -hd + base + 3.5, PI);
  } else {
    // far shell: the gate lanterns and the bell-tower lamp keep the temple readable at night
    const gz = rec.lotless ? hd - 7 : hd - 2;
    for (let i = 0; i < 4; i++) lampBox(ctx, -1.5 + i, top + 3.3, gz + 0.95, 0.22, 0.28, 0.22, [1, 0.3, 0.14], -1.4);
    lampBox(ctx, bx, top + 3.6, bz, 0.35, 0.35, 0.35, P.warm, -1.2);
  }
}

// ------------------------------------------------------------------------------------------------
// onsen 温泉 (ryokan + rotenburo)
// ------------------------------------------------------------------------------------------------

function pool(ctx, x0, z0, x1, z1) {
  const { B } = ctx;
  const rim = 0.55;
  const rock = col(0x6d6a64);
  // rock rim (irregular stones) + water surface + stone floor
  B.flat('concrete', x0, z0, x1, z1, 0.05, { col: col(0x5e6b6a), tile: 1 });
  B.box('lm_water', x0 + 0.1, rim - 0.12, z0 + 0.1, x1 - 0.1, rim - 0.1, z1 - 0.1, { col: col(0x9fd1c9), faces: 't' });
  const per = [];
  const n = Math.round(((x1 - x0) + (z1 - z0)) * 2 / 0.9);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const L = 2 * (x1 - x0) + 2 * (z1 - z0);
    let s = t * L;
    let x;
    let z;
    if (s < x1 - x0) { x = x0 + s; z = z0; }
    else if ((s -= x1 - x0) < z1 - z0) { x = x1; z = z0 + s; }
    else if ((s -= z1 - z0) < x1 - x0) { x = x1 - s; z = z1; }
    else { s -= x1 - x0; x = x0; z = z1 - s; }
    per.push([x, z]);
  }
  for (let i = 0; i < per.length; i++) {
    const [x, z] = per[i];
    const r = 0.4 + ((i * 37) % 5) * 0.06;
    S.lathe(B, 'concrete', x, 0, z, [[r, 0], [r * 0.95, rim * 0.7], [r * 0.5, rim + 0.08 * (i % 3)], [0, rim + 0.12]], { segs: 5, col: i % 2 ? rock : col(0x7a766e), flat: true });
  }
  B.collide(x0 - 0.4, 0, z0 - 0.4, x1 + 0.4, rim, z0 + 0.2);
  B.collide(x0 - 0.4, 0, z1 - 0.2, x1 + 0.4, rim, z1 + 0.4);
  B.collide(x0 - 0.4, 0, z0 - 0.4, x0 + 0.2, rim, z1 + 0.4);
  B.collide(x1 - 0.2, 0, z0 - 0.4, x1 + 0.4, rim, z1 + 0.4);
  ctx.soak(x0 + 0.2, z0 + 0.2, x1 - 0.2, z1 - 0.2, rim);
  ctx.fx({ preset: 'steam', x: (x0 + x1) * 0.5, y: rim, z: (z0 + z1) * 0.5, rate: 2.5, scale: 1.6, range: 120 });
  ctx.spot('pool', (x0 + x1) * 0.5, 0.05, (z0 + z1) * 0.5, 0);
}

function* onsen(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  B.flat('concrete', -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 0.02, { col: col(0xcac2b2), tile: 1.5 });
  // ryokan: two storeys, timber frame + white plaster, big tiled roof, at the back
  const z1 = -hd + Math.min(10, rec.d * 0.48);
  hall(ctx, -hw + 1.5, -hd + 1.2, hw - 1.5, z1, 0.02, 4.2, { roofH: 2.2, post: P.cedar, wall: col(0xf3eee2), over: 1.2, lift: 0.4 });
  B.box('plaster', -hw + 2.5, 5.3, -hd + 2, hw - 2.5, 8.3, z1 - 2.2, { col: col(0xf3eee2) });
  S.jroof(B, 'roof_tile', -hw + 2.5, -hd + 2, hw - 2.5, z1 - 2.2, 8.3, 2.6, { over: 1.3, lift: 0.5, col: P.kawara, under: P.timber, steps: ctx.lod ? 3 : 6 });
  yield;
  if (!ctx.detail) return;
  for (let i = 0; i < 6; i++) {
    const x = -hw + 4 + i * ((rec.w - 8) / 5);
    B.box('int_glow', x - 0.8, 6.0, z1 - 2.24, x + 0.8, 7.6, z1 - 2.18, { col: [1.9, 1.5, 0.95], glow: -1.4, faces: 's' });
    B.box('wood', x - 0.85, 6.0, z1 - 2.17, x + 0.85, 7.6, z1 - 2.12, { col: P.cedar, faces: 's' });
  }
  // noren entrance + sign
  for (let i = 0; i < 4; i++) B.box('metal_painted', -1.6 + i * 0.8, 3.2, z1 - 1.5, -0.85 + i * 0.8, 4.2, z1 - 1.45, { col: i % 2 ? col(0x24364f) : col(0xb22a22), faces: 's' });
  K.signBoard(ctx, 0, 4.7, z1 - 1.4, 5, 's', ctx.sign(rec.name.replace('湯けむり温泉 ', ''), ST.wood), { h: 1.0 });
  K.entranceLight(ctx, 0, 4.15, z1 - 1.0, 3.2);
  // the pools (rotenburo)
  const pz0 = z1 + 2;
  const pz1 = Math.min(hd - 2.2, pz0 + 6);
  pool(ctx, -hw + 2.2, pz0, -1.6, pz1);
  pool(ctx, 1.6, pz0 + 0.6, hw - 3.4, pz1 - 0.4);
  yield;
  // bamboo fence along the front, lanterns, 'ゆ' banner
  for (let x = -hw + 0.6; x < hw - 0.5; x += 0.16) B.cyl('wood', x, 0, hd - 0.6, 0.07, 2.1 + ((x * 13) % 0.2), { col: col(0x8aa04a), segs: 4 });
  B.box('wood', -hw + 0.5, 1.6, hd - 0.72, hw - 0.5, 1.7, hd - 0.48, { col: P.cedar });
  B.collide(-hw + 0.4, 0, hd - 0.75, hw - 0.4, 2.1, hd - 0.45);
  for (const x of [-hw + 2, hw - 2]) S.toro(B, x, 0, hd - 2, 1.0, { col: P.stone });
  K.signBoard(ctx, hw - 1.4, 2.4, hd - 0.45, 0.5, 's', ctx.sign('ゆ', ST.woodV), { h: 1.4, depth: 0.05 });
  K.lightPool(ctx, 0, (pz0 + pz1) * 0.5, 7, C.warmwhite, 0.3);
  ctx.spot('door', 0, 0, z1 + 0.5, PI);
}

// ------------------------------------------------------------------------------------------------
// farm 農場 / lumber mill 製材所
// ------------------------------------------------------------------------------------------------

function barn(ctx, x0, z0, x1, z1, h, c) {
  const { B } = ctx;
  B.boxC('wood', x0, 0, z0, x1, h, z1, { col: c || col(0xa8362a), tile: 1.6 });
  S.gable(B, 'corrugated', x0, z0, x1, z1, h, (z1 - z0) * 0.35, { col: col(0x5b5f63), over: 0.5, ends: 'wood', endCol: c || col(0xa8362a) });
  if (ctx.detail) {
    const xm = (x0 + x1) * 0.5;
    B.box('wood', xm - 1.8, 0.02, z1, xm + 1.8, 3.4, z1 + 0.05, { col: col(0xf0e8da), faces: 's' });
    S.beam(B, 'wood', [xm - 1.7, 0.2, z1 + 0.07], [xm + 1.7, 3.3, z1 + 0.07], 0.14, 0.04, { col: col(0xf0e8da) });
    S.beam(B, 'wood', [xm + 1.7, 0.2, z1 + 0.07], [xm - 1.7, 3.3, z1 + 0.07], 0.14, 0.04, { col: col(0xf0e8da) });
    lampBox(ctx, xm, 3.9, z1 + 0.2, 0.25, 0.08, 0.15, P.lamp, -1.6);
  }
}

function fence(ctx, pts, h) {
  const { B } = ctx;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const L = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(L / 2.4));
    for (let k = 0; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n;
      const z = az + ((bz - az) * k) / n;
      B.box('wood', x - 0.07, 0, z - 0.07, x + 0.07, h, z + 0.07, { col: col(0xd8cfc0) });
    }
    if (ctx.detail) for (const y of [h * 0.45, h * 0.9]) S.beam(B, 'wood', [ax, y, az], [bx, y, bz], 0.05, 0.12, { col: col(0xd8cfc0) });
    S.collideO(B, (ax + bx) * 0.5, h * 0.5, (az + bz) * 0.5, 0.08, h * 0.5, L * 0.5, Math.atan2(bx - ax, bz - az), 0);
  }
}

function* farm(ctx) {
  const { B, rec, rng } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  B.flat('concrete', -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 0.02, { col: col(0xb7a88c), tile: 3 });
  // barn + silo at the back
  const bw = Math.min(16, rec.w * 0.45);
  const bd = Math.min(10, rec.d * 0.42);
  barn(ctx, -hw + 1.5, -hd + 1.5, -hw + 1.5 + bw, -hd + 1.5 + bd, 5.2);
  const sx = -hw + bw + 5;
  const sz = -hd + 4.2;
  if (sx + 3 < hw) {
    S.lathe(B, 'metal_painted', sx, 0, sz, [[2.6, 0], [2.6, 11]], { segs: 14, col: col(0xd8dcdf) });
    S.dome(B, 'metal_painted', sx, 11, sz, 2.7, { segs: 14, rings: 4, col: col(0x9aa4aa) });
    B.collide(sx - 2.6, 0, sz - 2.6, sx + 2.6, 13, sz + 2.6);
    if (ctx.detail) for (let k = 0; k < 6; k++) B.cyl('metal_painted', sx, 1.5 + k * 1.7, sz, 2.63, 0.08, { col: col(0x8a9298), segs: 14, cap: false });
  }
  yield;
  if (!ctx.detail) return;
  // animal pen with a shelter
  const px0 = hw - Math.min(16, rec.w * 0.42);
  const pz0 = -hd + 2;
  const pz1 = Math.min(hd - 4, pz0 + 12);
  fence(ctx, [[px0, pz0], [hw - 1, pz0], [hw - 1, pz1], [px0 + 3, pz1]], 1.2);
  fence(ctx, [[px0, pz1], [px0, pz0]], 1.2);
  B.flat('concrete', px0 + 0.2, pz0 + 0.2, hw - 1.2, pz1 - 0.2, 0.04, { col: col(0x7a6a50), tile: 2 });
  B.boxC('wood', hw - 5, 0, pz0 + 0.4, hw - 1.4, 2.4, pz0 + 3.4, { col: col(0x8a6141) });
  B.box('corrugated', hw - 5.3, 2.4, pz0 + 0.1, hw - 1.1, 2.6, pz0 + 3.8, { col: col(0x6f7478) });
  B.box('wood', px0 + 1, 0, pz1 - 2.2, px0 + 3.5, 0.5, pz1 - 1.4, { col: P.timber });
  // hay bales, crates, a tractor and a kei truck
  for (let i = 0; i < 5; i++) {
    const x = -hw + 3 + i * 1.6;
    const z = hd - 3;
    B.cylZ('wood', x, 0.62, z - 0.6, z + 0.6, 0.62, { col: col(0xd8b86a), segs: 10 });
  }
  B.collide(-hw + 2.3, 0, hd - 3.6, -hw + 3.7 + 4 * 1.6, 1.24, hd - 2.4);
  if (rec.w > 30 && rec.d > 30) {
    // farmhouse: small two storey house with a tiled roof
    const hx = 2;
    B.boxC('plaster', hx - 5, 0, hd - 11, hx + 3, 5.4, hd - 5, { col: col(0xe9e2d2) });
    S.jroof(B, 'roof_tile', hx - 5, hd - 11, hx + 3, hd - 5, 5.4, 1.8, { over: 0.7, lift: 0.25, col: col(0x3d4a5e), under: P.timber, steps: 4 });
    for (const x of [hx - 3.5, hx + 1.5]) B.box('glass', x - 0.6, 1.4, hd - 5, x + 0.6, 2.4, hd - 4.95, { col: WHITE, faces: 's' });
    lampBox(ctx, hx - 1, 2.6, hd - 4.8, 0.15, 0.1, 0.1, P.lamp, -1.6);
  }
  ctx.vehicle(['tractor'], -hw + 1.5 + bw * 0.5, NaN, -hd + 1.5 + bd + 4, rng.chance(0.5) ? 0 : PI, 'parked');
  if (rng.chance(0.6)) ctx.vehicle(['kei_truck', 'pickup'], hw - 4, NaN, hd - 4, PI * 0.5, 'parked');
  postLamp(ctx, 0, 0, 5, {});
  ctx.spot('pen', (px0 + hw) * 0.5, 0, (pz0 + pz1) * 0.5, 0);
  ctx.spot('barn', -hw + 1.5 + bw * 0.5, 0, -hd + 1.5 + bd + 1.5, PI);
}

function* lumber_mill(ctx) {
  const { B, rec } = ctx;
  const hw = rec.w * 0.5;
  const hd = rec.d * 0.5;
  B.flat('concrete', -hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.3, 0.02, { col: col(0x8f8270), tile: 3 });
  // open mill shed
  const x0 = -hw + 1;
  const x1 = Math.min(hw - 1, x0 + 14);
  const z0 = -hd + 1;
  const z1 = z0 + 10;
  for (const x of [x0, (x0 + x1) * 0.5, x1]) for (const z of [z0, z1]) B.boxC('metal_painted', x - 0.15, 0, z - 0.15, x + 0.15, 5.5, z + 0.15, { col: P.steel });
  B.boxC('corrugated', x0, 0, z0, x1, 5.5, z0 + 0.15, { col: col(0x8a8f8f) });
  S.gable(B, 'corrugated', x0, z0, x1, z1, 5.5, 1.6, { col: col(0x6c7a6c), over: 0.6 });
  B.collide(x0, 5.5, z0, x1, 6.5, z1);
  // chimney
  B.cyl('metal_painted', x1 - 1.5, 0, z0 + 1.5, 0.45, 10, { col: col(0x5a5050), segs: 8 });
  ctx.fx({ preset: 'smoke', x: x1 - 1.5, y: 10.2, z: z0 + 1.5, rate: 1.2, scale: 1.2, range: 220 });
  yield;
  if (!ctx.detail) return;
  // saw bench + conveyor + a log on it
  B.boxC('metal_painted', x0 + 2, 0, z0 + 4, x1 - 2, 1.0, z0 + 5.6, { col: col(0x4a5a6a) });
  B.cylZ('wood', (x0 + x1) * 0.5, 1.3, z0 + 3.6, z0 + 6.0, 0.03, { col: col(0x9aa4aa) });
  B.cyl('metal_painted', (x0 + x1) * 0.5, 1.0, z0 + 4.8, 0.7, 0.04, { col: P.steel, segs: 16 });
  // log piles (along x) and plank stacks
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 5 - row; k++) {
      const z = z1 + 2.5 + k * 0.85 + row * 0.42;
      B.push(-hw + 1.2, 0.42 + row * 0.72, z, PI * 0.5);
      B.cylZ('wood', 0, 0, 0, 9, 0.42, { col: col(0x7a5a3a), segs: 8 });
      B.pop();
    }
  }
  B.collide(-hw + 1.2, 0, z1 + 2, -hw + 10.2, 2.2, z1 + 6.8);
  for (let i = 0; i < 3; i++) {
    const x = hw - 3.5;
    const z = z1 + 2 + i * 2.6;
    for (let k = 0; k < 6; k++) B.box('wood', x - 1.6, k * 0.16, z - 0.9, x + 1.6, k * 0.16 + 0.14, z + 0.9, { col: k % 2 ? col(0xd9b98a) : col(0xcfa978) });
    B.collide(x - 1.6, 0, z - 0.9, x + 1.6, 0.96, z + 0.9);
  }
  K.signBoard(ctx, (x0 + x1) * 0.5, 4.6, z1 + 0.1, 5, 's', ctx.sign(rec.name, ST.wood), { h: 1.0 });
  for (let x = x0 + 2; x < x1; x += 4) lampBox(ctx, x, 5.3, (z0 + z1) * 0.5, 0.4, 0.06, 0.15, P.lamp, 1.2);
  ctx.vehicle(['kei_truck', 'box_truck'], hw - 3, NaN, hd - 4, PI, 'parked');
  ctx.spot('saw', (x0 + x1) * 0.5, 0, z0 + 6.6, PI);
}

// ------------------------------------------------------------------------------------------------
// dam ムゲンダム (gravity wall across the valley, spillway, crest road)
// ------------------------------------------------------------------------------------------------

function* dam(ctx) {
  const { B, rec } = ctx;
  const d = rec.poi.data || {};
  const crest = (d.crest || rec.y + 30) - rec.y;
  const half = (d.width || 230) * 0.5;
  const zu = -4;
  const zd = 6;
  const slope = 0.72;
  const step = ctx.lod === 2 ? 24 : 8;
  const concrete = col(0xbdb8ae);
  for (let x = -half; x < half - 0.01; x += step) {
    const xa = x;
    const xb = Math.min(half, x + step);
    const g = Math.min(gy(ctx, xa, zd), gy(ctx, xb, zd), gy(ctx, (xa + xb) * 0.5, zd + 8), gy(ctx, xa, zu), gy(ctx, xb, zu));
    const bot = Math.min(crest - 2, g - 3);
    const toe = zd + (crest - bot) * slope;
    const spill = Math.abs((xa + xb) * 0.5) < 14;
    const top = spill ? crest - 1.6 : crest;
    // upstream wall + crest block
    B.box('concrete', xa, bot, zu, xb, top, zd, { col: concrete, tile: 4, faces: 'ntsb' });
    // downstream sloped face
    S.quad4(B, 'concrete', [xa, top, zd], [xa, bot, toe], [xb, bot, toe], [xb, top, zd], { col: spill ? col(0xd9e4e4) : col(0xb3ada2), tile: 4 });
    if (xa <= -half + 0.01) S.poly(B, 'concrete', [[xa, bot, zd], [xa, bot, toe], [xa, top, zd]], { col: concrete, double: true });
    if (xb >= half - 0.01) S.poly(B, 'concrete', [[xb, bot, zd], [xb, top, zd], [xb, bot, toe]], { col: concrete, double: true });
    B.collide(xa, bot, zu, xb, top, zd);
    const L = Math.hypot(toe - zd, top - bot);
    S.collideO(B, (xa + xb) * 0.5, (top + bot) * 0.5 - 0.6 * Math.cos(Math.atan2(top - bot, toe - zd)), (zd + toe) * 0.5, (xb - xa) * 0.5, 0.6, L * 0.5, PI, Math.atan2(top - bot, toe - zd));
    if (spill && ctx.detail) {
      // white water down the chute + spray at the toe
      S.quad4(B, 'lm_water', [xa + 0.3, top + 0.15, zd], [xa + 0.3, bot + 0.3, toe], [xb - 0.3, bot + 0.3, toe], [xb - 0.3, top + 0.15, zd], { col: col(0xf4fbff) });
      ctx.fx({ preset: 'spray', x: (xa + xb) * 0.5, y: bot + 2, z: toe + 2, rate: 6, scale: 3, range: 320 });
    }
  }
  yield;
  // crest road + parapets + lamps + gate piers over the spillway
  const yR = crest;
  B.box('asphalt', -half, yR, zu, half, yR + 0.12, zd, { col: WHITE, tile: 5, faces: 't' });
  B.collide(-half, yR - 0.5, zu, half, yR + 0.12, zd);
  for (const z of [zu, zd]) {
    B.box('concrete', -half, yR, z - (z < 0 ? 0 : 0.5), half, yR + 1.1, z + (z < 0 ? 0.5 : 0), { col: col(0xd6d1c8), tile: 2 });
    B.collide(-half, yR, z - (z < 0 ? 0 : 0.5), half, yR + 1.1, z + (z < 0 ? 0.5 : 0));
  }
  // the road bridges the spillway on a slab; gate piers + hoist beam stand on the reservoir side
  B.box('concrete', -14.5, yR - 1.1, zu, 14.5, yR, zd, { col: col(0xcfcac0), faces: 'nsewb' });
  const zg0 = zu - 6;
  const zg1 = zu - 0.6;
  if (ctx.lod !== 2) {
    for (let x = -14; x <= 14; x += 7) {
      B.box('concrete', x - 1, crest - 1.6 - 6, zg0, x + 1, yR + 6, zg1, { col: concrete });
      B.collide(x - 1, crest - 8, zg0, x + 1, yR + 6, zg1);
    }
    B.box('concrete', -15, yR + 6, zg0, 15, yR + 8.5, zg1, { col: col(0xd6d1c8) });
    // steel radial gates between the piers
    for (let x = -10.5; x <= 10.5; x += 7) B.box('metal_painted', x - 2.5, crest - 1.6 - 3, zg0 + 1.5, x + 2.5, crest - 0.3, zg0 + 2.1, { col: col(0x4d6b7a), faces: 'nsewt' });
  }
  if (ctx.detail) {
    for (let x = -half + 10; x < half; x += 24) {
      postLamp(ctx, x, zd - 0.3, 5, { y: yR + 0.12, pool: false });
      lampBox(ctx, x, yR + 0.15, zd - 1.6, 1.6, 0.01, 1.6, [0.4, 0.33, 0.22], -1);
    }
    for (const s of [-1, 1]) K.signBoard(ctx, s * (half - 6), yR + 2.6, zd + 0.02, 5, 's', ctx.sign(rec.name, ST.board), { h: 1.1 });
    K.signBoard(ctx, 0, yR + 7.25, zg1 + 0.02, 12, 's', ctx.sign('ムゲンダム 1978', ST.boardW), { h: 1.6 });
    // control house at the east end
    B.push(half - 6, yR + 0.12, zd + 6, 0);
    B.boxC('plaster', -4, 0, -3, 4, 3.6, 3, { col: col(0xe0dcd2) });
    B.box('roof_flat', -4.3, 3.6, -3.3, 4.3, 3.85, 3.3, { col: C.grey });
    B.box('glass', -3, 1.2, 3, 3, 2.8, 3.05, { col: WHITE, faces: 's' });
    B.pop();
    B.box('concrete', half - 11, gy(ctx, half - 6, zd + 6) - 2, zd + 2, half - 1, yR + 0.12, zd + 10, { col: concrete });
    B.collide(half - 11, yR - 1, zd + 2, half - 1, yR + 0.12, zd + 10);
    binoculars(ctx, -half + 20, yR + 0.12, zd - 0.7, 0);
  }
  ctx.spot('crest', 0, yR + 0.12, 1, PI * 0.5);
  ctx.spot('spillway', 0, yR + 0.12, zd - 1, 0);
}

export const CIVIC_BUILDERS = { ferris_wheel, stadium, train_station, shrine, temple, onsen, farm, lumber_mill, dam };
