// MUGEN CITY — future / unidentified craft (vmodel stage 2): hover_car 「未来」 and ufo.
// Hover car: low wedge body loft + bubble canopy split into two gull-wing halves, four glowing hover
// pads and twin rear thrusters (CH.GLOW, pulsing via the special animator). UFO: lathed saucer,
// glass dome that rises to board, a rotating rim light ring (parts.ring), telescoping landing legs
// (parts.gear) and a tractor-beam cone (CH.SEARCH, model.setBeam).

import * as THREE from 'three';
import { TONE, LID } from './modelkit.js';
import { PI, HALF, TAU, COL, CH, airfoil, lbox, fuselage, fuseHull, spline, stations, rowsHalf, latheY, newSx } from './models_special_kit.js';

// =================================================================================================
// Hover car 「未来」
// =================================================================================================

export function buildHover(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x15171c, c3: 0x2de2e6 };
  const L = def.dims.length;
  const zF = L / 2;
  const zR = -L / 2;
  const B = {
    zs: stations(zR, zF, 20, [-1.55, 1.7, 0.95, -0.9]),
    C: 13,
    top: spline([[zR, 0.6], [zR + 0.3, 0.7], [-1.4, 0.76], [-0.5, 0.78], [0.8, 0.76], [1.5, 0.68], [2.0, 0.56], [zF, 0.42]]),
    bot: spline([[zR, 0.44], [zR + 0.35, 0.27], [1.7, 0.26], [2.1, 0.3], [zF, 0.36]]),
    hw: spline([[zR, 0.74], [zR + 0.35, 0.92], [-0.6, 0.97], [0.6, 0.97], [1.6, 0.92], [2.05, 0.74], [zF, 0.4]]),
    yc: spline([[zR, 0.52], [0, 0.5], [zF, 0.38]]),
    ex: () => 3.4,
    rules: [
      { z0: -9, z1: 9, c0: 0, c1: 4.2, slot: 'paint', tone: TONE.P2 },
    ],
    creaseCols: [4],
    cols1: [0, 2, 4, 6, 8, 10, 12],
    capFront: true,
    capRear: true,
  };
  B.rows1 = rowsHalf(B.zs, [-1.55, 1.7]);
  // canopy halves (gull-wing doors) hinge on the roof spine
  k.bone('canopyL', 'body', [0.02, 1.28, 0], null);
  k.bone('canopyR', 'body', [-0.02, 1.28, 0], null);
  k.joint('canopyL', 'canopyL', 'roll', { side: 'left', dir: 1, max: 1.15, door: true, seat: 1 });
  k.joint('canopyR', 'canopyR', 'roll', { side: 'right', dir: -1, max: 1.15, door: true, seat: 0 });
  fuselage(k, B);
  const Cn = {
    zs: stations(-1.35, 1.25, 12),
    C: 11,
    top: spline([[-1.35, 0.8], [-0.9, 1.12], [-0.2, 1.3], [0.4, 1.24], [1.25, 0.8]]),
    bot: () => 0.62,
    hw: spline([[-1.35, 0.42], [-0.6, 0.74], [0.3, 0.76], [1.25, 0.5]]),
    yc: () => 0.74,
    ex: () => 2.4,
    rules: [
      { z0: -9, z1: 9, c0: 0, c1: 2, slot: 'paint', tone: TONE.P2, bone: 'canopyL' },
      { z0: -9, z1: 9, c0: 2, c1: 10, slot: 'glass', pane: 'canopy', sided: true, zone: 'side', bone: 'canopyL', glassSw: 'glassTint' },
    ],
    cols1: [0, 2, 4, 6, 8, 10],
    capFront: false,
    capRear: false,
  };
  fuselage(k, Cn);
  // spine bar between the canopy halves, rear deck fin / spoiler
  k.box('paint', 0.06, 0.04, 2.0, { at: [0, 1.27, -0.1], rot: [0.04, 0, 0], tone: TONE.P2, minor: true });
  k.add('paint', airfoil({ x0: 0, x1: 0.85, le0: -1.72, le1: -1.82, c0: 0.42, c1: 0.36, t0: 0.12, t1: 0.1, y0: 0.86, y1: 0.9, n: 5, capTip: true }), { tone: TONE.P2, mirror: true });
  for (const s of [1, -1]) k.box('paint', 0.04, 0.12, 0.34, { at: [s * 0.62, 0.81, -1.92], tone: TONE.P2, minor: true });
  // light bars (front head / rear tail) + accent sill lines (CH.GLOW)
  k.box('light', 1.3, 0.035, 0.02, { at: [0, 0.5, zF - 0.02], lid: LID.HEAD, col: COL.head });
  for (const s of [1, -1]) k.box('light', 0.2, 0.05, 0.03, { at: [s * 0.3, 0.46, zF - 0.03], lid: LID.HEAD, col: COL.head });
  k.halo([0, 0.5, zF + 0.04], 1.2, COL.head, 0.6, LID.HEAD, 0, { aspect: 0.25 });
  k.glowCone([0.5, 0.5, zF], 16, 0.1, 3.0, COL.head, 0.03, LID.HEAD, 0.06);
  k.glowCone([-0.5, 0.5, zF], 16, 0.1, 3.0, COL.head, 0.03, LID.HEAD, 0.06);
  k.headlightPos.push([0.5, 0.5, zF], [-0.5, 0.5, zF]);
  k.box('light', 1.5, 0.04, 0.02, { at: [0, 0.66, zR + 0.03], lid: LID.TAIL, col: COL.tail });
  k.halo([0, 0.66, zR - 0.04], 1.5, COL.tail, 0.6, LID.TAIL, PI, { aspect: 0.2 });
  k.taillightPos.push([0.6, 0.66, zR], [-0.6, 0.66, zR]);
  for (const s of [1, -1]) {
    k.box('light', 0.015, 0.025, 3.1, { at: [s * 0.975, 0.36, 0.05], lid: CH.GLOW, col: COL.cyan, minor: true });
    k.quad('detail', 0.55, 0.16, { at: [s * 0.982, 0.52, 1.25], rot: [0, s * HALF, 0], rect: 'vent', minor: true });
    k.quad('detail', 0.75, 0.15, { at: [s * 0.983, 0.56, -1.1], rot: [0, s * HALF, 0], rect: 't_mirai', minor: true });
  }
  // hover pads (4) + glow pools
  for (const x of [0.66, -0.66]) {
    for (const z of [1.45, -1.4]) {
      k.cyl('detail', 0.36, 0.3, 0.1, { at: [x, 0.25, z], sw: 'darkAlloy', seg: 16 });
      k.disc('light', 0.26, { at: [x, 0.196, z], rot: [HALF, 0, 0], lid: CH.GLOW, col: COL.cyan, seg: 16 });
      k.torus('detail', 0.31, 0.025, { at: [x, 0.2, z], rot: [HALF, 0, 0], sw: 'chrome', rs: 4, ts: 18, minor: true });
      const g = new THREE.CircleGeometry(0.55, 16);
      k.add('glow', g, { at: [x, 0.18, z], rot: [HALF, 0, 0], col: COL.cyan, lid: CH.GLOW, alpha: 0.5 });
    }
  }
  k.glowPool([0, 0.03, 0], 2.4, 4.2, COL.cyan, 0.32, CH.GLOW);
  // rear thrusters
  for (const s of [1, -1]) {
    k.cyl('detail', 0.15, 0.17, 0.3, { at: [s * 0.48, 0.5, zR + 0.12], axis: 'z', sw: 'chromeDark', seg: 14, open: true });
    k.disc('light', 0.13, { at: [s * 0.48, 0.5, zR + 0.06], rot: [0, PI, 0], lid: CH.GLOW, col: COL.cyan, seg: 14 });
    k.glowCone([s * 0.48, 0.5, zR - 0.02], 1.6, 0.13, 0.03, COL.cyan, 0.5, CH.GLOW, PI);
  }
  sx.thrusters = [[0.48, 0.5, zR - 0.05], [-0.48, 0.5, zR - 0.05]];
  k.exhausts.push([0.48, 0.5, zR - 0.05], [-0.48, 0.5, zR - 0.05]);
  // cockpit: tub, seats, dash with a holo strip, yoke
  k.box('detail', 1.5, 0.04, 2.0, { at: [0, 0.33, -0.1], sw: 'carpet', minor: true });
  for (const st of def.seats) {
    lbox(k, 'detail', 0.5, 0.12, 0.5, 0.04, { at: [st.x, st.h - 0.06, st.z], sw: 'leather' });
    lbox(k, 'detail', 0.5, 0.62, 0.12, 0.04, { at: [st.x, st.h + 0.24, st.z - 0.27], rot: [-0.32, 0, 0], sw: 'leather' });
  }
  const s0 = def.seats[0];
  k.box('detail', 1.5, 0.16, 0.42, { at: [0, s0.h + 0.3, s0.z + 0.78], rot: [-0.25, 0, 0], sw: 'dash' });
  k.quad('light', 1.2, 0.08, { at: [0, s0.h + 0.39, s0.z + 0.62], rot: [-HALF + 0.5, 0, 0], lid: LID.DASH, col: COL.cyan, minor: true });
  k.bone('steer', 'body', [s0.x, s0.h + 0.3, s0.z + 0.5], null);
  k.box('detail', 0.34, 0.05, 0.04, { at: [s0.x, s0.h + 0.3, s0.z + 0.5], sw: 'black', bone: 'steer', minor: true });
  for (const sg of [1, -1]) k.box('detail', 0.04, 0.12, 0.04, { at: [s0.x + sg * 0.16, s0.h + 0.34, s0.z + 0.5], sw: 'black', bone: 'steer', minor: true });
  sx.steer.push({ bone: 'steer', axis: 'z', max: 0.5, input: 'steer' });
  sx.hover = true;
  k.enginePos = [0, 0.5, -1.6];
  k.plate = -1;
  k.colliders.push({ shape: 'hull', half: [0.98, 0.5, zF], offset: [0, 0, 0], points: fuseHull(B, [zR + 0.2, -1.0, 0.6, 1.7, zF - 0.05]) });
  k.collider('box', [0.7, 0.28, 1.0], [0, 1.0, 0]);
  k.collider('box', [0.9, 0.1, 1.8], [0, 0.12, 0]);
  return sx;
}

// =================================================================================================
// UFO
// =================================================================================================

export function buildUfo(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x4f5866, c3: 0xdfe6ee };
  const R = def.dims.width / 2;
  const seg = k.lod ? 14 : 48;
  const RIM = 1.1;
  // saucer: lower hull (P2 panels), upper hull (P1), chrome rim lip
  k.add('paint', latheY([[0.9, 0.5], [1.6, 0.58], [2.3, 0.76], [2.9, 0.95], [R - 0.05, RIM - 0.05], [R, RIM - 0.02]], seg), { tone: TONE.P2 });
  k.add('paint', latheY([[R, RIM + 0.06], [R - 0.12, RIM + 0.14], [2.4, 1.42], [1.6, 1.62], [1.28, 1.7], [1.2, 1.72]], seg), { tone: TONE.P1 });
  k.add('detail', latheY([[R - 0.04, RIM - 0.03], [R + 0.04, RIM + 0.02], [R + 0.02, RIM + 0.06], [R - 0.06, RIM + 0.08]], seg), { sw: 'darkAlloy' });
  // panel seams (rings) on the upper hull
  if (k.lod === 0) {
    for (const r of [2.0, 2.7]) {
      const y = r === 2.0 ? 1.52 : 1.3;
      k.torus('detail', r, 0.012, { at: [0, y, 0], rot: [HALF, 0, 0], sw: 'darkAlloy', rs: 3, ts: 48 });
    }
  }
  // engine pod + emitter + glow rings underneath. Everything sits just BELOW the hull skin
  // (hullY) so it is seen from the ground: two emissive rings, a ring of lens studs, a lit core
  // around the emitter and a wide additive glow pool that washes the whole underside at night.
  const LOW = [[0.9, 0.5], [1.6, 0.58], [2.3, 0.76], [2.9, 0.95], [R - 0.05, RIM - 0.05]];
  const hullY = (r) => {
    for (let i = 1; i < LOW.length; i++) {
      if (r <= LOW[i][0]) return LOW[i - 1][1] + ((r - LOW[i - 1][0]) / (LOW[i][0] - LOW[i - 1][0])) * (LOW[i][1] - LOW[i - 1][1]);
    }
    return RIM - 0.05;
  };
  k.add('detail', latheY([[0, 0.25], [0.45, 0.28], [0.8, 0.4], [0.95, 0.52]], seg), { sw: 'darkAlloy' });
  k.disc('light', 0.4, { at: [0, 0.248, 0], rot: [HALF, 0, 0], lid: CH.SEARCH, col: COL.ufo, seg: 20 });
  k.add('light', new THREE.RingGeometry(0.42, 0.56, k.lod ? 12 : 28), { at: [0, 0.262, 0], rot: [HALF, 0, 0], lid: CH.GLOW, col: COL.ufo });
  const r1 = 1.3;
  const r2 = Math.min(2.62, R - 0.5);
  k.torus('light', r1, 0.075, { at: [0, hullY(r1) - 0.035, 0], rot: [HALF, 0, 0], lid: CH.GLOW, col: COL.ufo, rs: 5, ts: k.lod ? 16 : 40 });
  k.torus('light', r2, 0.05, { at: [0, hullY(r2) - 0.02, 0], rot: [HALF, 0, 0], lid: CH.GLOW, col: COL.cyan, rs: 4, ts: k.lod ? 16 : 48 });
  if (k.lod === 0) {
    const rs = (r1 + r2) / 2;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.39;
      k.sphere('light', 0.11, 0.045, 0.11, { at: [Math.cos(a) * rs, hullY(rs) - 0.01, Math.sin(a) * rs], lid: CH.GLOW, col: i % 2 ? COL.ufo : COL.cyan, ws: 8, hs: 4 });
    }
  }
  // glow pool under the hull (faces down; radial falloff from the uv centre) + a tighter hot core
  k.add('glow', new THREE.CircleGeometry(Math.min(R - 0.15, 3.3), 40), { at: [0, 0.2, 0], rot: [HALF, 0, 0], col: COL.ufo, lid: CH.GLOW, alpha: 0.9 });
  k.add('glow', new THREE.CircleGeometry(1.5, 28), { at: [0, 0.19, 0], rot: [HALF, 0, 0], col: 0xd8fff0, lid: CH.GLOW, alpha: 0.8 });
  // rotating rim light ring (parts.ring) + static glow band
  k.bone('ring', 'body', [0, RIM, 0], null, { rigid: true });
  const N = 16;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU;
    const col = i % 4 === 0 ? COL.pink : i % 2 === 0 ? COL.cyan : COL.ufo;
    k.sphere('light', 0.08, 0.06, 0.08, { at: [Math.cos(a) * (R + 0.03), RIM + 0.02, Math.sin(a) * (R + 0.03)], lid: CH.GLOW, col, ws: k.lod ? 4 : 8, hs: k.lod ? 2 : 4, bone: 'ring' });
  }
  const band = new THREE.CylinderGeometry(R + 0.08, R + 0.08, 0.34, 48, 1, true);
  k.add('glow', band, { at: [0, RIM + 0.02, 0], col: COL.ufo, lid: CH.GLOW, alpha: 0.18 });
  sx.ring = { bone: 'ring', speed: 1.6 };
  // glass dome (rises to board: joint 'dome' raise)
  k.bone('dome', 'body', [0, 1.72, 0], null);
  k.joint('dome', 'dome', 'raise', { len: 0.55, door: true, seat: 0 });
  const dome = [];
  const DN = k.lod ? 5 : 10;
  for (let i = 0; i <= DN; i++) {
    const t = (i / DN) * HALF;
    dome.push([1.18 * Math.cos(t), 1.74 + 1.1 * Math.sin(t)]);
  }
  k.add('glass', latheY(dome, k.lod ? 12 : 32), { pane: 'dome', zone: 'front', glassSw: 'glassTint', bone: 'dome' });
  k.torus('detail', 1.2, 0.05, { at: [0, 1.74, 0], rot: [HALF, 0, 0], sw: 'chrome', rs: 5, ts: 36, bone: 'dome' });
  k.sphere('light', 0.06, 0.06, 0.06, { at: [0, 2.85, 0], lid: CH.GLOW, col: COL.pink, ws: 8, hs: 4, bone: 'dome' });
  // cockpit: floor, pilot seat, console ring
  k.disc('detail', 1.15, { at: [0, 1.73, 0], rot: [-HALF, 0, 0], sw: 'intDark', seg: 24, minor: true });
  const st = def.seats[0];
  lbox(k, 'detail', 0.5, 0.12, 0.5, 0.04, { at: [st.x, st.h - 0.06, st.z], sw: 'intGrey' });
  lbox(k, 'detail', 0.5, 0.6, 0.12, 0.04, { at: [st.x, st.h + 0.25, st.z - 0.27], rot: [-0.2, 0, 0], sw: 'intGrey' });
  k.cyl('detail', 0.08, 0.12, st.h - 0.12 - 1.73, { at: [st.x, (st.h - 0.12 + 1.73) / 2, st.z], sw: 'chrome', seg: 8, minor: true });
  k.torus('detail', 0.75, 0.05, { at: [0, st.h + 0.18, st.z + 0.05], rot: [HALF, 0, 0], arc: PI * 0.9, sw: 'intGrey', rs: 4, ts: 16, minor: true });
  for (let i = 0; i < 5; i++) {
    const a = 0.3 + i * 0.5;
    k.quad('light', 0.14, 0.08, { at: [Math.cos(a) * 0.72, st.h + 0.24, st.z + 0.05 + Math.sin(a) * 0.72], rot: [-0.7, HALF - a + PI, 0, 'YXZ'], lid: LID.DASH, col: COL.ufo, minor: true });
  }
  // telescoping landing legs (parts.gear, slide)
  for (let i = 0; i < 3; i++) {
    const a = HALF + (i / 3) * TAU;
    const x = Math.cos(a) * 1.75;
    const z = Math.sin(a) * 1.75;
    const name = 'leg' + i;
    k.bone(name, 'body', [x, 0.62, z], null, { rigid: true });
    k.cyl('detail', 0.06, 0.07, 0.62, { at: [x, 0.33, z], sw: 'chrome', seg: 8, bone: name });
    k.cyl('detail', 0.22, 0.26, 0.06, { at: [x, 0.03, z], sw: 'darkAlloy', seg: 12, bone: name });
    k.cyl('detail', 0.12, 0.12, 0.12, { at: [x, 0.62, z], sw: 'darkAlloy', seg: 10, minor: true });
    sx.gear.push({ bone: name, axis: 'slide', angle: 0, slide: 0.52 });
  }
  // tractor beam (CH.SEARCH, model.setBeam) — open cone below the emitter
  if (k.lod === 0) {
    const len = 7.5;
    const g = new THREE.CylinderGeometry(0.4, 2.6, len, 20, 4, true);
    g.translate(0, -len / 2, 0);
    k.add('glow', g, { at: [0, 0.24, 0], col: COL.ufo, lid: CH.SEARCH, cone: true, alphaFn: (x, y) => 0.3 * Math.pow(1 - Math.max(0, Math.min(1, -y / len)), 1.3) });
    k.glowPool([0, 0.04, 0], 5.0, 5.0, COL.ufo, 0.25, CH.SEARCH);
  }
  k.anchor('beam', 'body', [0, 0.24, 0]);
  sx.hover = true;
  k.headlightPos.push([0, 0.25, 0]);
  k.taillightPos.push([0, RIM, -R]);
  k.enginePos = [0, 0.6, 0];
  k.plate = -1;
  // hull collider from the saucer profile
  const pts = [];
  const prof = [[0.4, 0.25], [1.6, 0.58], [2.9, 0.95], [R, RIM], [R - 0.12, RIM + 0.14], [2.4, 1.42], [1.2, 1.72], [0.6, 2.7], [0, 2.84]];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    for (const p of prof) pts.push(Math.cos(a) * p[0], p[1], Math.sin(a) * p[0]);
  }
  k.colliders.push({ shape: 'hull', half: [R, 1.4, R], offset: [0, 0, 0], points: pts });
  k.collider('cylinder', [1.9, 0.3, 1.9], [0, 0.3, 0]);
  return sx;
}
