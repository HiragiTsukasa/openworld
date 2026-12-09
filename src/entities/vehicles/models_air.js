// MUGEN CITY — aircraft models (vmodel stage 2): helicopter / police_heli / news_heli, prop_plane,
// seaplane, jet. Fuselages are superellipse lofts (glass, doors and livery bands are loft rules),
// wings / fins / blades are tapered aerofoil panels; rotors, propellers, control surfaces,
// landing gear, doors, searchlight and camera gimbal are bones (no extra draw calls). Rotor and
// propeller blur discs are one extra skinned mesh driven by the special animator.

import { TONE, LID } from './modelkit.js';
import {
  PI, HALF, lerp, COL, CH, airfoil, lbox, lens, bulb, fuselage, fuseHull, fusePoint, spline, stations, rowsHalf, newSx,
} from './models_special_kit.js';
import * as THREE from 'three';

// -------------------------------------------------------------------------------------------------
// shared parts
// -------------------------------------------------------------------------------------------------

/** vertical aerofoil (fin): root at y0, span up by h (down when h < 0), chord along −z from le */
function fin(k, slot, o) {
  const g = airfoil({ x0: 0, x1: Math.abs(o.h), le0: o.le0, le1: o.le1, c0: o.c0, c1: o.c1, t0: o.t || 0.12, t1: o.t || 0.12, y0: 0, n: k.lod ? 3 : o.n || 6, capTip: true, capRoot: !!o.capRoot });
  g.rotateZ(o.h > 0 ? HALF : -HALF);
  k.add(slot, g, { at: [o.x || 0, o.y0, 0], tone: o.tone, sw: o.sw, bone: o.bone, mirror: o.mirror, minor: o.minor });
}

/** linear wing description: le / chord / y / at span position x */
function wingAt(W, x) {
  const t = (x - W.x0) / (W.x1 - W.x0);
  return { le: lerp(W.le0, W.le1, t), c: lerp(W.c0, W.c1, t), y: lerp(W.y0, W.y1, t), t: lerp(W.t0, W.t1, t) };
}

/**
 * wing(k, W, sx) — mirrored tapered wing with a fixed box (front 1 − fc of the chord) and trailing
 * control pieces: W.surfaces [{name ('aileron' | 'flaps'), x0, x1}] on bones <name>L / <name>R,
 * fixed trailing-edge fillers elsewhere. W: {x0, x1, le0, le1, c0, c1, y0, y1, t0, t1, fc, tone}
 */
function wing(k, W, sx) {
  const fc = W.fc || 0.25;
  const n = k.lod === 1 ? 4 : 7;
  k.add('paint', airfoil({ x0: W.x0, x1: W.x1, le0: W.le0, le1: W.le1, c0: W.c0 * (1 - fc), c1: W.c1 * (1 - fc), t0: W.t0 / (1 - fc) * 0.82, t1: W.t1 / (1 - fc) * 0.82, y0: W.y0, y1: W.y1, n, capTip: true, camber: 0.012 }), { tone: W.tone || TONE.P1, mirror: true });
  const pieces = (W.surfaces || []).slice().sort((a, b) => a.x0 - b.x0);
  const fill = [];
  let cur = W.x0;
  for (const p of pieces) {
    if (p.x0 > cur + 0.01) fill.push({ x0: cur, x1: p.x0 });
    cur = p.x1;
  }
  if (cur < W.x1 - 0.01) fill.push({ x0: cur, x1: W.x1 });
  const piece = (x0, x1, bone) => {
    const a = wingAt(W, x0);
    const b = wingAt(W, x1);
    const g = airfoil({ x0, x1, le0: a.le - a.c * (1 - fc), le1: b.le - b.c * (1 - fc), c0: a.c * fc, c1: b.c * fc, t0: 0.32, t1: 0.32, y0: a.y, y1: b.y, n: k.lod ? 3 : 5, capTip: true, capRoot: true });
    k.add('paint', g, { tone: W.surfTone !== undefined ? W.surfTone : W.tone || TONE.P1, mirror: true, bone, minor: false });
  };
  for (const f of fill) piece(f.x0, f.x1, undefined);
  for (const p of pieces) {
    const a = wingAt(W, (p.x0 + p.x1) / 2);
    const bone = p.name + 'L';
    k.bone(bone, 'body', [(p.x0 + p.x1) / 2, a.y, a.le - a.c * (1 - fc)], null, { rigid: true });
    k.bone(p.name + 'R', 'body', [-(p.x0 + p.x1) / 2, a.y, a.le - a.c * (1 - fc)], null, { rigid: true });
    piece(p.x0, p.x1, bone);
    if (p.name === 'aileron') {
      sx.surfaces.aileron.push({ bone: 'aileronL', sign: -1, max: 0.35 }, { bone: 'aileronR', sign: 1, max: 0.35 });
    } else if (p.name === 'flaps') {
      sx.surfaces.flaps.push({ bone: 'flapsL', sign: -1, max: 0.6 }, { bone: 'flapsR', sign: -1, max: 0.6 });
    }
  }
}

/** n-blade propeller on bone 'propeller' (spins about z) + spinner + blur disc */
function propeller(k, sx, x, y, z, R, n, o) {
  const opt = o || {};
  k.bone('propeller', 'body', [x, y, z], null, { rigid: true });
  k.bone('propBlades', 'propeller', [x, y, z], null, { rigid: true });
  k.cyl('paint', 0.03, opt.spinR || 0.17, opt.spinL || 0.36, { at: [x, y, z + (opt.spinL || 0.36) / 2], axis: 'z', tone: opt.spinTone !== undefined ? opt.spinTone : TONE.CHROME, bone: 'propeller', seg: 12 });
  for (let i = 0; i < n; i++) {
    const a = (i / n) * PI * 2 + 0.3;
    const g = airfoil({ x0: 0.1, x1: R, le0: 0.09, le1: 0.06, c0: 0.18, c1: 0.11, t0: 0.12, t1: 0.08, y0: 0, n: k.lod ? 3 : 5, capTip: true });
    k.add('detail', g, { at: [x, y, z + 0.05], rot: [1.15, 0, a, 'ZXY'], sw: 'satin', bone: 'propBlades' });
    k.add('detail', new THREE.BoxGeometry(0.05, 0.02, 0.02), { at: [x + Math.cos(a) * (R - 0.03), y + Math.sin(a) * (R - 0.03), z + 0.05], rot: [0, 0, a], sw: 'yellow', bone: 'propBlades', minor: true });
  }
  const di = sx.discs.length;
  sx.discs.push({ bone: 'propeller', axis: 'z', at: [x, y, z + 0.05], r0: 0.16, r1: R, reps: n, seg: 36 });
  sx.spinners.push({ name: 'propeller', bone: 'propeller', axis: 'z', blades: 'propBlades', disc: di });
}

/** retractable gear leg: bone `name` at the pivot; wheel(s) hang from it */
function gearLeg(k, sx, name, pivot, foot, axis, angle, o) {
  const opt = o || {};
  k.bone(name, 'body', pivot, null, { rigid: true });
  k.tube('detail', [pivot, foot], opt.r || 0.05, { sw: 'alu', seg: 6, bone: name });
  k.cyl('detail', (opt.r || 0.05) * 1.35, (opt.r || 0.05) * 1.35, 0.3, { at: [lerp(pivot[0], foot[0], 0.35), lerp(pivot[1], foot[1], 0.35), lerp(pivot[2], foot[2], 0.35)], sw: 'chrome', bone: name, seg: 6, minor: true });
  sx.gear.push({ bone: name, axis, angle });
}

function aircraftNav(k, sx, tipL, tail, beaconPts, strobe) {
  bulb(k, tipL[0], tipL[1], tipL[2], 0.04, CH.NAV, COL.red, { halo: 0.55 });
  bulb(k, -tipL[0], tipL[1], tipL[2], 0.04, CH.NAV, COL.green, { halo: 0.55 });
  if (tail) bulb(k, tail[0], tail[1], tail[2], 0.035, CH.NAV, COL.white, { halo: 0.45 });
  for (const b of beaconPts || []) bulb(k, b[0], b[1], b[2], 0.05, CH.BEACON, COL.red, { halo: 0.9, alpha: 0.9, halo2: 0.9 });
  if (strobe !== false) {
    bulb(k, tipL[0], tipL[1] + 0.02, tipL[2] - 0.12, 0.03, CH.STROBE, COL.white, { halo: 1.4, alpha: 1, mirror: true, halo2: 1.4 });
  }
  sx.nav = true;
  sx.beacon = (beaconPts || []).length > 0;
  sx.strobe = strobe !== false;
  sx.noBrake = true;
}

function seat(k, x, y, z, h, sw, o) {
  const w = (o && o.w) || 0.48;
  const minor = (o && o.minor) || k.lod === 1;
  lbox(k, 'detail', w, 0.12, 0.46, 0.04, { at: [x, h - 0.06, z + 0.02], sw, minor });
  lbox(k, 'detail', w, 0.62, 0.12, 0.04, { at: [x, h + 0.27, z - 0.22], rot: [-0.18, 0, 0], sw, minor });
  if (h - 0.12 - y > 0.04) k.box('detail', w * 0.7, h - 0.12 - y, 0.36, { at: [x, (h - 0.12 + y) / 2, z], sw: 'carpet', minor: true });
}

// =================================================================================================
// Helicopters
// =================================================================================================

export function buildHeli(k, def) {
  const sx = newSx();
  const police = def.flags.emergency === 'police';
  const news = !!def.flags.news;
  k.livery = police ? { c2: 0xf4f4f2, c3: 0xf2c40c } : news ? { c2: 0xd43c2c, c3: 0x1b2a44 } : { c2: 0x23262c, c3: 0xf4f4f2 };
  if (def.livery) {
    if (def.livery.c2 !== undefined) k.livery.c2 = def.livery.c2;
  }
  const F = {
    zs: stations(-5.0, 2.55, 22, [1.35, 1.7, 0.2, 1.25, -0.95, 0.05, 2.45]),
    C: 13,
    top: spline([[-5.0, 1.98], [-3.0, 1.95], [-2.1, 2.0], [-1.4, 2.12], [-0.8, 2.22], [0.8, 2.22], [1.6, 1.98], [2.2, 1.62], [2.55, 1.2]]),
    bot: spline([[-5.0, 1.72], [-3.0, 1.62], [-2.1, 1.5], [-1.5, 1.0], [-1.0, 0.68], [1.6, 0.64], [2.2, 0.76], [2.55, 0.98]]),
    hw: spline([[-5.0, 0.12], [-3.0, 0.19], [-2.1, 0.28], [-1.5, 0.52], [-1.0, 0.7], [0.8, 0.75], [1.7, 0.67], [2.25, 0.46], [2.55, 0.12]]),
    yc: spline([[-5, 1.85], [-2.1, 1.78], [-1.2, 1.42], [0.8, 1.34], [2.55, 1.1]]),
    ex: (z) => (z < -1.6 ? 2 : 2.5),
    rules: [
      { z0: 1.35, z1: 2.7, c0: 6.2, c1: 12, slot: 'glass', pane: 'windscreen', zone: 'front', glassSw: 'glassWind' },
      { z0: 1.7, z1: 2.45, c0: 2.6, c1: 5.4, slot: 'glass', pane: 'chin', zone: 'front', glassSw: 'glassWind' },
      { z0: 0.2, z1: 1.25, c0: 6.3, c1: 9.6, slot: 'glass', pane: 'door', sided: true, zone: 'side', bone: 'doorFL', glassSw: 'glassWind' },
      { z0: 0.2, z1: 1.25, c0: 5.0, c1: 9.6, slot: 'paint', tone: TONE.P1, bone: 'doorFL', lines: 'zlo zhi clo chi' },
      { z0: 0.2, z1: 1.25, c0: 3.0, c1: 5.0, slot: 'paint', tone: TONE.P2, bone: 'doorFL', lines: 'zlo zhi clo' },
      { z0: -0.95, z1: 0.05, c0: 6.3, c1: 9.3, slot: 'glass', pane: 'rear', sided: true, zone: 'side', glassSw: 'glassWind' },
      { z0: -9, z1: 9, c0: 0, c1: 4.6, slot: 'paint', tone: TONE.P2 },
      { z0: -4.2, z1: 2.3, c0: 4.6, c1: 5.2, slot: 'paint', tone: TONE.P3 },
    ],
    creaseZ: [],
    cols1: [0, 2, 4, 6, 8, 10, 12],
    capFront: true,
    capRear: true,
  };
  F.rows1 = rowsHalf(F.zs, [1.35, 0.2, 1.25]);
  k.bone('doorFL', 'body', [0.74, 1.2, 1.25], null);
  k.joint('doorFL', 'doorFL', 'hinge', { side: 'left', door: true, seat: 1, max: 1.2 });
  k.joint('doorFR', 'doorFR', 'hinge', { side: 'right', door: true, seat: 0, max: 1.2 });
  k.bone('doorFR', 'body', [-0.74, 1.2, 1.25], null);
  fuselage(k, F);
  // engine cowling + intakes + exhaust
  fuselage(k, {
    zs: stations(-1.75, 0.7, 8),
    C: 9,
    top: spline([[-1.75, 2.28], [-1.2, 2.62], [0.2, 2.72], [0.7, 2.4]]),
    bot: () => 2.0,
    hw: spline([[-1.75, 0.22], [-1.2, 0.46], [0.2, 0.5], [0.7, 0.32]]),
    yc: () => 2.2,
    ex: () => 3,
    rules: [{ z0: -9, z1: 9, c0: 0, c1: 8, slot: 'paint', tone: TONE.P1 }],
    cols1: [0, 2, 4, 6, 8],
    capFront: true,
    capRear: true,
  });
  for (const s of [1, -1]) k.quad('detail', 0.55, 0.2, { at: [s * 0.503, 2.4, -0.3], rot: [0, s * HALF, 0], rect: 'vent', minor: true });
  k.cyl('detail', 0.11, 0.13, 0.35, { at: [0.18, 2.45, -1.85], rot: [-1.25, 0, 0], sw: 'exhaust', seg: 10, mirror: true });
  k.exhausts.push([0.18, 2.5, -2.02], [-0.18, 2.5, -2.02]);
  // mast + main rotor (3 blades on 'rotorBlades' under 'rotor')
  const hubY = 3.06;
  const hubZ = 0.0;
  const R = def.dims.length / 2 - 0.1;
  k.cyl('detail', 0.09, 0.11, 0.38, { at: [0, 2.86, hubZ], sw: 'steel', seg: 10 });
  k.bone('rotor', 'body', [0, hubY, hubZ], null, { rigid: true });
  k.bone('rotorBlades', 'rotor', [0, hubY, hubZ], null, { rigid: true });
  k.cyl('detail', 0.2, 0.24, 0.16, { at: [0, hubY, hubZ], sw: 'darkAlloy', bone: 'rotor', seg: 12 });
  k.cyl('detail', 0.07, 0.12, 0.16, { at: [0, hubY + 0.14, hubZ], sw: 'darkAlloy', bone: 'rotor', seg: 10 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * PI * 2;
    const g = airfoil({ x0: 0.18, x1: R, le0: 0.15, le1: 0.15, c0: 0.3, c1: 0.28, t0: 0.12, t1: 0.1, y0: 0, n: k.lod ? 3 : 5, capTip: true });
    k.add('detail', g, { at: [0, hubY, hubZ], rot: [0.05, a, 0, 'YXZ'], sw: 'satin', bone: 'rotorBlades' });
    k.add('detail', new THREE.BoxGeometry(0.3, 0.035, 0.29), { at: [Math.cos(a) * (R - 0.15), hubY + 0.003, -Math.sin(a) * (R - 0.15) + hubZ], rot: [0, a, 0], sw: 'yellow', bone: 'rotorBlades', minor: true });
  }
  sx.discs.push({ bone: 'rotor', axis: 'y', at: [0, hubY + 0.01, hubZ], r0: 0.28, r1: R, reps: 3, seg: 48 });
  sx.spinners.push({ name: 'rotor', bone: 'rotor', axis: 'y', blades: 'rotorBlades', disc: 0 });
  // tail: fins, stabiliser with end plates, tail rotor (left side, spins about x)
  fin(k, 'paint', { y0: 1.92, h: 0.95, le0: -4.42, le1: -4.88, c0: 0.78, c1: 0.46, t: 0.13, tone: TONE.P1 });
  fin(k, 'paint', { y0: 1.78, h: -0.55, le0: -4.55, le1: -4.75, c0: 0.6, c1: 0.38, t: 0.12, tone: TONE.P2 });
  k.add('paint', airfoil({ x0: 0.1, x1: 0.95, le0: -3.66, le1: -3.74, c0: 0.46, c1: 0.38, t0: 0.12, t1: 0.1, y0: 1.86, n: 5 }), { tone: TONE.P1, mirror: true });
  fin(k, 'paint', { x: 0.96, y0: 1.7, h: 0.36, le0: -3.68, le1: -3.78, c0: 0.4, c1: 0.3, t: 0.1, tone: TONE.P2, mirror: true, minor: true });
  const trX = 0.27;
  const trY = 2.22;
  const trZ = -4.78;
  const tR = 0.72;
  k.box('detail', 0.16, 0.18, 0.22, { at: [0.12, trY, trZ], sw: 'darkAlloy' });
  k.bone('tailRotor', 'body', [trX, trY, trZ], null, { rigid: true });
  k.bone('tailBlades', 'tailRotor', [trX, trY, trZ], null, { rigid: true });
  k.cyl('detail', 0.06, 0.06, 0.1, { at: [trX, trY, trZ], axis: 'x', sw: 'darkAlloy', bone: 'tailRotor', seg: 8 });
  for (let i = 0; i < 2; i++) {
    const g = airfoil({ x0: 0.05, x1: tR, le0: 0.06, le1: 0.05, c0: 0.13, c1: 0.11, t0: 0.12, t1: 0.1, y0: 0, n: k.lod ? 3 : 4, capTip: true });
    k.add('detail', g, { at: [trX + 0.04, trY, trZ], rot: [i * PI, 0, HALF, 'XYZ'], sw: 'satin', bone: 'tailBlades' });
  }
  sx.discs.push({ bone: 'tailRotor', axis: 'x', at: [trX + 0.05, trY, trZ], r0: 0.07, r1: tR, reps: 2, seg: 28 });
  sx.spinners.push({ name: 'tailRotor', bone: 'tailRotor', axis: 'x', blades: 'tailBlades', disc: 1 });
  // skids + cross tubes + steps
  for (const s of [1, -1]) {
    k.tube('detail', [[s * 1.08, 0.06, -1.45], [s * 1.08, 0.06, 1.4], [s * 1.08, 0.1, 1.72], [s * 1.08, 0.26, 1.92]], 0.045, { sw: 'alu', seg: 6 });
    for (const z of [1.05, -0.75]) k.tube('detail', [[s * 0.45, 0.68, z], [s * 0.86, 0.62, z], [s * 1.05, 0.32, z], [s * 1.08, 0.08, z]], 0.04, { sw: 'alu', seg: 6 });
    k.box('detail', 0.3, 0.025, 0.24, { at: [s * 0.9, 0.36, 0.95], sw: 'steel', minor: true });
  }
  // cabin interior: floor, seats, panel, cyclic / collective
  k.box('detail', 0.9, 0.06, 2.6, { at: [0, 0.71, 0.6], sw: 'carpet', minor: true });
  const s0 = def.seats[0];
  for (const st of def.seats) seat(k, st.x, st.y, st.z, st.h, police ? 'navy' : 'seat', { minor: st.z < 1 });
  k.box('detail', 0.86, 0.26, 0.22, { at: [0, s0.y + 0.58, s0.z + 0.5], rot: [-0.35, 0, 0], sw: 'dash' });
  k.quad('light', 0.7, 0.18, { at: [0, s0.y + 0.64, s0.z + 0.382], rot: [-0.35 - 0.6, PI, 0], rect: 'gauges', lid: LID.DASH, col: COL.dash, minor: true });
  k.cyl('detail', 0.04, 0.05, 0.5, { at: [0, s0.y + 0.3, s0.z + 0.45], sw: 'dash', seg: 6, minor: true });
  for (const st of [def.seats[0], def.seats[1]]) {
    const b = st === def.seats[0] ? 'cyclic' : 'cyclic2';
    k.bone(b, 'body', [st.x, st.y + 0.08, st.z + 0.32], null);
    k.cyl('detail', 0.016, 0.02, 0.42, { at: [st.x, st.y + 0.29, st.z + 0.34], rot: [0.12, 0, 0], sw: 'black', bone: b, seg: 5, minor: true });
    k.box('detail', 0.05, 0.08, 0.05, { at: [st.x, st.y + 0.52, st.z + 0.36], sw: 'black', bone: b, minor: true });
    sx.steer.push({ bone: b, axis: 'x', max: 0.2, input: 'pitch' });
    k.tube('detail', [[st.x + 0.27, st.y + 0.12, st.z - 0.15], [st.x + 0.29, st.y + 0.32, st.z + 0.12]], 0.018, { sw: 'black', seg: 4, minor: true });
  }
  // lamps: landing light, nav, beacons, strobes
  lens(k, 0, 0.74, 2.12, 0.16, 0.16, 0, LID.HEAD, COL.head, { tilt: 0.5, bezel: 'chrome' });
  k.halo([0, 0.72, 2.22], 0.8, COL.head, 0.7, LID.HEAD, 0);
  k.glowCone([0, 0.72, 2.2], 16, 0.12, 3.2, COL.head, 0.03, LID.HEAD, 0.45);
  k.headlightPos.push([0, 0.72, 2.2]);
  aircraftNav(k, sx, [0.98, 1.92, -3.92], [0, 1.86, -5.02], [[0, 2.76, -0.9], [0, 0.6, -0.2]], true);
  k.taillightPos.push([0, 1.86, -5.02]);
  // variants
  if (police) {
    k.bone('searchlight', 'body', [-0.58, 0.68, 1.7], null, { rigid: true });
    k.cyl('detail', 0.13, 0.15, 0.36, { at: [-0.58, 0.6, 1.72], axis: 'z', sw: 'darkAlloy', bone: 'searchlight', seg: 12 });
    k.disc('light', 0.12, { at: [-0.58, 0.6, 1.905], lid: CH.SEARCH, col: COL.white, bone: 'searchlight', seg: 12 });
    k.box('detail', 0.06, 0.12, 0.06, { at: [-0.58, 0.68, 1.72], sw: 'darkAlloy', bone: 'searchlight', minor: true });
    k.halo([-0.58, 0.6, 1.95], 1.2, COL.white, 0.9, CH.SEARCH, 0);
    // (no fixed model cone here: the aimed beam + ground pool are drawn by vs_air.js Searchlight)
    k.anchor('searchlightLens', 'searchlight', [-0.58, 0.6, 1.92]);
    sx.searchHead = true;
    k.box('detail', 0.22, 0.16, 0.3, { at: [0.6, 0.66, 1.4], sw: 'grey', minor: true });
    for (const s of [1, -1]) {
      k.quad('detail', 1.5, 0.38, { at: [s * 0.2, 1.84, -2.6], rot: [0, s * HALF, 0], rect: 't_police', minor: true });
      k.quad('detail', 1.0, 0.19, { at: [s * 0.69, 1.05, -0.35], rot: [0, s * HALF - s * 0.05, 0], rect: 't_police_en', minor: true });
    }
    k.sphere('light', 0.06, 0.04, 0.06, { at: [0.3, 0.63, 0.0], lid: LID.SIREN_A, col: COL.red, ws: 8, hs: 4 });
    k.sphere('light', 0.06, 0.04, 0.06, { at: [-0.3, 0.63, 0.0], lid: LID.SIREN_B, col: COL.blue, ws: 8, hs: 4 });
    k.halo([0.3, 0.55, 0.0], 1.2, COL.red, 0.8, LID.SIREN_A, HALF);
    k.halo([-0.3, 0.55, 0.0], 1.2, COL.blue, 0.8, LID.SIREN_B, HALF);
    k.sirenPos.push([0.3, 0.6, 0], [-0.3, 0.6, 0]);
  } else if (news) {
    k.bone('camera', 'body', [0, 0.66, 2.02], null, { rigid: true });
    k.cyl('detail', 0.05, 0.05, 0.12, { at: [0, 0.6, 2.02], sw: 'darkAlloy', seg: 6 });
    k.sphere('detail', 0.21, 0.21, 0.21, { at: [0, 0.4, 2.02], sw: 'white', bone: 'camera', ws: 12, hs: 8 });
    k.disc('detail', 0.09, { at: [0, 0.4, 2.23], sw: 'gloss', bone: 'camera', seg: 10 });
    for (const s of [1, -1]) {
      k.quad('detail', 1.6, 0.4, { at: [s * 0.2, 1.84, -2.6], rot: [0, s * HALF, 0], rect: 't_news', minor: true });
      k.quad('detail', 1.0, 0.19, { at: [s * 0.69, 1.05, -0.35], rot: [0, s * HALF - s * 0.05, 0], rect: 't_news_sub', minor: true });
    }
  } else {
    for (const s of [1, -1]) k.quad('detail', 1.1, 0.2, { at: [s * 0.2, 1.84, -2.6], rot: [0, s * HALF, 0], rect: 't_reg', minor: true });
  }
  k.enginePos = [0, 2.4, -0.6];
  k.plate = -1;
  const hull = fuseHull(F, [-1.2, -0.5, 0.8, 1.8, 2.4]);
  k.colliders.push({ shape: 'hull', half: [0.75, 0.8, 1.8], offset: [0, 0, 0], points: hull });
  k.collider('box', [0.22, 0.25, 1.9], [0, 1.85, -3.1]);
  k.collider('box', [1.12, 0.06, 1.55], [0, 0.06, 0.15]);
  // wreck: blades droop, tail rotor gone
  sx.wreck.push({ bone: 'rotorBlades', rot: [0.12, 0.4, 0] }, { bone: 'tailBlades', hide: true });
  return sx;
}

// =================================================================================================
// Propeller aircraft: low-wing tourer (prop_plane) / high-wing amphibian on floats (seaplane)
// =================================================================================================

export function buildPropPlane(k, def) {
  const sx = newSx();
  const sea = !!def.flags.floats;
  k.livery = sea ? { c2: 0x1f4f8a, c3: 0xf2b90c } : { c2: 0x1b2a44, c3: 0xd43c2c };
  const L = def.dims.length;
  const zN = L / 2;
  const zP = zN - 0.42; // propeller plane (cowl face)
  const zTail = -L / 2;
  const base = sea ? 1.08 : 0.72; // belly height
  const H = sea ? 1.45 : 1.3; // cabin height above the belly
  const F = {
    zs: stations(zTail, zP, 22, [1.2, 2.25, -0.6, 0.25, 1.25, 2.9]),
    C: 13,
    top: spline([[zTail, base + 0.82], [zTail + 1.2, base + 0.84], [-1.2, base + 1.02], [-0.3, base + H], [0.9, base + H + 0.02], [1.6, base + H - 0.15], [2.3, base + 0.8], [zP - 0.6, base + 0.66], [zP, base + 0.58]]),
    bot: spline([[zTail, base + 0.58], [zTail + 1.2, base + 0.4], [-1.0, base + 0.1], [0.5, base], [2.5, base + 0.03], [zP - 0.3, base + 0.12], [zP, base + 0.2]]),
    hw: spline([[zTail, 0.07], [zTail + 1.2, 0.2], [-1.0, 0.5], [0.4, sea ? 0.68 : 0.62], [1.5, sea ? 0.68 : 0.62], [2.6, 0.52], [zP - 0.3, 0.46], [zP, 0.42]]),
    yc: spline([[zTail, base + 0.7], [0.5, base + 0.48], [zP, base + 0.4]]),
    ex: (z) => (z > 2.2 ? 2.2 : 2.6),
    rules: [
      { z0: 1.2, z1: 2.25, c0: 6.6, c1: 12, slot: 'glass', pane: 'windscreen', zone: 'front', glassSw: 'glassWind' },
      { z0: 0.25, z1: 1.2, c0: 6.4, c1: 9.8, slot: 'glass', pane: 'door', sided: true, zone: 'side', bone: 'doorL', glassSw: 'glassWind' },
      { z0: 0.25, z1: 1.2, c0: 4.2, c1: 9.8, slot: 'paint', tone: TONE.P1, bone: 'doorL', lines: 'zlo zhi clo chi' },
      { z0: -0.6, z1: 0.2, c0: 6.6, c1: 9.4, slot: 'glass', pane: 'rear', sided: true, zone: 'side', glassSw: 'glassWind' },
      { z0: -9, z1: 9, c0: 4.6, c1: 5.3, slot: 'paint', tone: TONE.P2 },
      { z0: -9, z1: 9, c0: 3.9, c1: 4.6, slot: 'paint', tone: TONE.P3 },
    ],
    cols1: [0, 2, 4, 6, 8, 10, 12],
    capFront: true,
    capRear: true,
  };
  F.rows1 = rowsHalf(F.zs, [1.2, 2.25, 0.25, 1.25]);
  k.bone('doorL', 'body', [0.6, base + 1.2, 1.2], null);
  k.bone('doorR', 'body', [-0.6, base + 1.2, 1.2], null);
  k.joint('doorL', 'doorL', 'hinge', { side: 'left', door: true, seat: 1, max: 1.1 });
  k.joint('doorR', 'doorR', 'hinge', { side: 'right', door: true, seat: 0, max: 1.1 });
  fuselage(k, F);
  // cowling details: air intakes, exhaust stubs
  for (const s of [1, -1]) k.disc('detail', 0.08, { at: [s * 0.2, base + 0.25, zP + 0.002], sw: 'gloss', minor: true });
  k.cyl('detail', 0.035, 0.035, 0.2, { at: [0.4, base + 0.12, zP - 0.5], rot: [-0.4, 0, 0], sw: 'exhaust', seg: 6, mirror: true, minor: true });
  k.exhausts.push([0.42, base + 0.05, zP - 0.62], [-0.42, base + 0.05, zP - 0.62]);
  propeller(k, sx, 0, base + 0.4, zP, sea ? 1.05 : 0.95, sea ? 3 : 2, { spinR: 0.18, spinL: 0.4 });
  // wing
  const span = def.dims.width / 2;
  const W = sea
    ? { x0: 0.5, x1: span, le0: 1.55, le1: 1.45, c0: 1.65, c1: 1.3, y0: base + H + 0.05, y1: base + H + 0.12, t0: 0.15, t1: 0.12, fc: 0.24, surfaces: [{ name: 'flaps', x0: 0.75, x1: 3.0 }, { name: 'aileron', x0: 3.0, x1: span - 0.35 }] }
    : { x0: 0.45, x1: span, le0: 1.55, le1: 1.2, c0: 1.65, c1: 1.0, y0: base + 0.22, y1: base + 0.22 + span * 0.08, t0: 0.15, t1: 0.11, fc: 0.24, surfaces: [{ name: 'flaps', x0: 0.65, x1: 2.9 }, { name: 'aileron', x0: 2.9, x1: span - 0.3 }] };
  wing(k, W, sx);
  if (!sea) {
    // wing root fairing
    k.sphere('paint', 0.5, 0.18, 1.0, { at: [0.45, base + 0.2, 0.95], tone: TONE.P1, ws: 10, hs: 6, mirror: true, minor: true });
  } else {
    // lift struts
    for (const s of [1, -1]) k.tube('detail', [[s * 0.55, base + 0.35, 0.9], [s * 2.6, base + H, 1.0]], 0.035, { sw: 'alu', seg: 5 });
  }
  // tail: stabiliser + elevator (one bone), fin + rudder
  const tz = zTail + 0.95;
  const ty = sea ? base + 0.82 : base + 0.8;
  k.add('paint', airfoil({ x0: 0.05, x1: 1.75, le0: tz + 0.42, le1: tz + 0.2, c0: 0.6, c1: 0.42, t0: 0.12, t1: 0.1, y0: ty, n: 5 }), { tone: TONE.P1, mirror: true });
  k.bone('elevator', 'body', [0, ty, tz - 0.18], null, { rigid: true });
  k.add('paint', airfoil({ x0: 0.05, x1: 1.68, le0: tz - 0.18, le1: tz - 0.22, c0: 0.32, c1: 0.24, t0: 0.18, t1: 0.16, y0: ty, n: 4, capRoot: true }), { tone: TONE.P1, mirror: true, bone: 'elevator' });
  sx.surfaces.elevator.push({ bone: 'elevator', sign: 1, max: 0.35 });
  fin(k, 'paint', { y0: ty + 0.05, h: 1.0, le0: tz + 0.55, le1: tz - 0.05, c0: 0.95, c1: 0.5, t: 0.12, tone: TONE.P2 });
  k.bone('rudder', 'body', [0, ty + 0.5, tz - 0.42], null, { rigid: true });
  fin(k, 'paint', { y0: ty - 0.05, h: 1.08, le0: tz - 0.42, le1: tz - 0.42, c0: 0.4, c1: 0.32, t: 0.2, tone: TONE.P2, bone: 'rudder', capRoot: true });
  sx.surfaces.rudder.push({ bone: 'rudder', axis: 'y', sign: 1, max: 0.4 });
  // registration
  for (const s of [1, -1]) {
    const p = fusePoint(F, -2.0, 0.58, [0, 0, 0]);
    k.quad('detail', 1.1, 0.2, { at: [s * (p[0] + 0.012), p[1], -2.0], rot: [0, s * HALF, 0], rect: 't_reg', minor: true });
  }
  // cabin interior
  k.box('detail', 1.1, 0.05, 2.4, { at: [0, base + 0.08, 0.3], sw: 'carpet', minor: true });
  for (const st of def.seats) seat(k, st.x, st.y, st.z, st.h, 'seat', { minor: st.z < 0.5, w: 0.44 });
  const s0 = def.seats[0];
  k.box('detail', 0.9, 0.28, 0.12, { at: [0, s0.y + 0.58, s0.z + 0.6], sw: 'dash' });
  k.quad('light', 0.76, 0.18, { at: [0, s0.y + 0.6, s0.z + 0.536], rot: [0, PI, 0], rect: 'gauges', lid: LID.DASH, col: COL.dash, minor: true });
  for (const st of [def.seats[0], def.seats[1]]) {
    const b = st === def.seats[0] ? 'yoke' : 'yoke2';
    k.bone(b, 'body', [st.x, st.y + 0.66, st.z + 0.4], null);
    k.box('detail', 0.26, 0.03, 0.03, { at: [st.x, st.y + 0.66, st.z + 0.38], sw: 'black', bone: b, minor: true });
    for (const sgn of [1, -1]) k.box('detail', 0.03, 0.1, 0.03, { at: [st.x + sgn * 0.12, st.y + 0.7, st.z + 0.38], sw: 'black', bone: b, minor: true });
    k.cyl('detail', 0.015, 0.015, 0.2, { at: [st.x, st.y + 0.66, st.z + 0.5], axis: 'z', sw: 'chrome', bone: b, seg: 5, minor: true });
    sx.steer.push({ bone: b, axis: 'z', max: 0.5, input: 'roll' });
  }
  // landing gear / floats
  const wr = def.axles.length ? def.axles[0].r : 0.22;
  if (!sea) {
    const nz = def.axles[0].z;
    gearLeg(k, sx, 'gearN', [0, base + 0.15, nz + 0.12], [0, wr, nz], 'x', 1.45, { r: 0.04 });
    k.wheel({ x: 0, z: nz, r: wr, w: 0.12, rim: 'kart', tread: 'road', front: true, steer: true, parent: 'gearN', caliper: null });
    const m = def.axles[1];
    for (const s of [1, -1]) {
      const name = s > 0 ? 'gearL' : 'gearR';
      gearLeg(k, sx, name, [(s * m.track) / 2 - s * 0.05, base + 0.2, m.z], [(s * m.track) / 2, m.r, m.z], 'z', -s * 1.55, { r: 0.045 });
      k.wheel({ x: (s * m.track) / 2, z: m.z, r: m.r, w: 0.14, rim: 'kart', tread: 'road', front: false, steer: false, parent: name, caliper: null });
    }
  } else {
    // floats with retractable wheels (amphibian)
    const fx = 1.3;
    for (const s of [1, -1]) {
      k.add('paint', floatGeo(k.lod), { at: [s * fx, 0, 0.1], tone: TONE.P3 });
      k.tube('detail', [[s * fx, 0.5, 1.4], [s * 0.42, base + 0.12, 1.2]], 0.04, { sw: 'alu', seg: 5 });
      k.tube('detail', [[s * fx, 0.5, -0.4], [s * 0.42, base + 0.12, -0.2]], 0.04, { sw: 'alu', seg: 5 });
      k.tube('detail', [[s * fx, 0.5, 1.4], [s * 0.42, base + 0.12, -0.2]], 0.03, { sw: 'alu', seg: 5, minor: true });
    }
    for (let i = 0; i < def.axles.length; i++) {
      const a = def.axles[i];
      for (const s of [1, -1]) {
        const name = (i === 0 ? 'gearN' : 'gearM') + (s > 0 ? 'L' : 'R');
        k.bone(name, 'body', [(s * a.track) / 2, a.r + 0.2, a.z], null, { rigid: true });
        k.box('detail', 0.06, 0.3, 0.06, { at: [(s * a.track) / 2, a.r + 0.15, a.z], sw: 'alu', bone: name, minor: true });
        k.wheel({ x: (s * a.track) / 2, z: a.z, r: a.r, w: 0.1, rim: 'kart', tread: 'road', front: i === 0, steer: i === 0, parent: name, caliper: null });
        sx.gear.push({ bone: name, axis: 'slide', angle: 0, slide: 0.32 });
      }
    }
    sx.waterline = 0.3;
    sx.buoyancy = [[fx, 0.3, 2.2], [-fx, 0.3, 2.2], [fx, 0.3, 0.2], [-fx, 0.3, 0.2], [fx, 0.3, -1.8], [-fx, 0.3, -1.8]];
    k.anchor('waterRudder', 'body', [fx, 0.2, -2.4]);
  }
  // lamps
  lens(k, span * 0.45, W.y0 + span * 0.45 * (W.y1 - W.y0) / (span - W.x0), wingAt(W, span * 0.45).le + 0.01, 0.1, 0.05, 0, LID.HEAD, COL.head, { bezel: 'chrome' });
  const lx = span * 0.45;
  const la = wingAt(W, lx);
  k.halo([lx, la.y, la.le + 0.05], 0.7, COL.head, 0.7, LID.HEAD, 0);
  k.glowCone([lx, la.y, la.le + 0.05], 18, 0.1, 3.0, COL.head, 0.03, LID.HEAD, 0.1);
  k.headlightPos.push([lx, la.y, la.le + 0.05]);
  const tip = wingAt(W, span);
  aircraftNav(k, sx, [span + 0.02, tip.y, tip.le - tip.c * 0.3], [0, ty + 0.1, zTail - 0.02], [[0, ty + 1.08, tz - 0.25]], true);
  k.taillightPos.push([0, ty + 0.1, zTail - 0.02]);
  k.enginePos = [0, base + 0.4, zP - 0.5];
  k.plate = -1;
  const hullPts = fuseHull(F, [zTail + 0.5, -1.0, 0.5, 2.0, zP]);
  k.colliders.push({ shape: 'hull', half: [0.7, 0.9, L / 2], offset: [0, 0, 0], points: hullPts });
  k.collider('box', [span, 0.1, 0.75], [0, (W.y0 + W.y1) / 2, W.le0 - 0.8]);
  if (sea) k.collider('box', [1.55, 0.28, 2.6], [0, 0.28, 0.1]);
  else k.collider('box', [1.4, 0.2, 1.6], [0, 0.2, (def.axles[0].z + def.axles[1].z) / 2]);
  sx.wreck.push({ bone: 'propBlades', rot: [0, 0, 0.6] });
  return sx;
}

/** seaplane float: lofted hull with a step, along z (centred at its own origin, keel at y = 0) */
function floatGeo(lod) {
  const pts = [];
  const L0 = -2.7;
  const L1 = 2.9;
  const N = lod ? 7 : 14;
  const ring = lod ? 4 : 8;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= N; i++) {
    const z = lerp(L0, L1, i / N);
    const t = (z - L0) / (L1 - L0);
    const w = 0.3 * Math.sin(Math.min(1, t * 1.4 + 0.12) * HALF) * (t > 0.92 ? 1 - (t - 0.92) * 9 : 1);
    const top = 0.5 + (t > 0.75 ? (t - 0.75) * 0.3 : 0) - (t < 0.12 ? (0.12 - t) * 1.2 : 0);
    const keel = t < 0.45 ? 0.04 + (0.45 - t) * 0.5 : t > 0.86 ? Math.pow((t - 0.86) / 0.14, 1.6) * 0.3 : 0;
    for (let r = 0; r <= ring; r++) {
      const a = -HALF + (r / ring) * PI;
      const x = Math.max(0.01, w) * Math.cos(a);
      const y = a < 0 ? keel + (0.25 - keel) * (1 + Math.sin(a)) : 0.25 + (top - 0.25) * Math.sin(a);
      pos.push(x, y, z);
    }
  }
  const R = ring + 1;
  for (let i = 0; i < N; i++) {
    for (let r = 0; r < ring; r++) {
      const a = i * R + r;
      idx.push(a, a + R, a + 1, a + 1, a + R, a + R + 1);
    }
  }
  // mirror half → full by duplicating with −x
  const n = pos.length / 3;
  for (let i = 0; i < n; i++) pos.push(-pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  const m = idx.length;
  for (let i = 0; i < m; i += 3) idx.push(idx[i] + n, idx[i + 2] + n, idx[i + 1] + n);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  void pts;
  return g;
}

// =================================================================================================
// Business jet (T-tail, rear-mounted engines)
// =================================================================================================

export function buildJet(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x1b2a44, c3: 0xb9bec6 };
  const L = def.dims.length;
  const zN = L / 2;
  const zT = -L / 2;
  const F = {
    zs: stations(zT, zN, 30, [4.55, 5.55, 3.55, 4.3]),
    C: 15,
    top: spline([[zT, 2.78], [-6.5, 2.86], [-4, 2.86], [4.0, 2.86], [4.7, 2.76], [5.4, 2.45], [6.4, 2.12], [7.2, 1.88], [zN, 1.72]]),
    bot: spline([[zT, 2.48], [-6.5, 2.12], [-5, 1.32], [-3.5, 0.96], [3.5, 0.93], [5.5, 1.06], [6.8, 1.36], [zN, 1.64]]),
    hw: spline([[zT, 0.06], [-6.5, 0.42], [-5, 0.82], [-3.5, 0.96], [3.5, 0.96], [5.0, 0.87], [6.3, 0.6], [7.2, 0.3], [zN, 0.04]]),
    yc: spline([[zT, 2.62], [-5, 1.92], [4, 1.9], [zN, 1.68]]),
    rules: [
      { z0: 4.55, z1: 5.55, c0: 9.2, c1: 12.6, slot: 'glass', pane: 'windscreen', zone: 'front', glassSw: 'glassTint' },
      { z0: 3.55, z1: 4.3, c0: 4.6, c1: 10.2, side: 1, slot: 'paint', tone: TONE.P1, bone: 'doorL', lines: 'zlo zhi clo chi' },
      { z0: -9, z1: 9, c0: 0, c1: 3.2, slot: 'paint', tone: TONE.P3 },
      { z0: -6.6, z1: 6.6, c0: 5.2, c1: 6.0, slot: 'paint', tone: TONE.P2 },
    ],
    cols1: [0, 2, 4, 6, 8, 10, 12, 14],
    capFront: true,
    capRear: true,
  };
  F.rows1 = rowsHalf(F.zs, [4.55, 5.55, 3.55, 4.3]);
  k.bone('doorL', 'body', [0.92, 1.25, 3.92], null);
  k.joint('doorL', 'doorL', 'roll', { side: 'left', door: true, seat: 0, max: 1.65, dir: -1 });
  fuselage(k, F);
  // cockpit side windows + cabin windows (dark glossy ovals)
  const tmp = [0, 0, 0];
  for (const s of [1, -1]) {
    fusePoint(F, 5.05, 0.7, tmp);
    k.quad('glass', 0.5, 0.26, { at: [s * (tmp[0] + 0.01), tmp[1], 5.05], rot: [0, s * (HALF - 0.32), 0], pane: 'cockpitSide', zone: s > 0 ? 'left' : 'right', glassSw: 'glassTint' });
    if (k.lod === 1) {
      fusePoint(F, -0.1, 0.585, tmp);
      k.quad('detail', 5.6, 0.22, { at: [s * (tmp[0] + 0.01), tmp[1], 0.0], rot: [0, s * HALF, 0], sw: 'gloss' });
    }
    for (let i = 0; i < (k.lod ? 0 : 8); i++) {
      const z = 3.0 - i * 0.78;
      if (s > 0 && z > 3.4) continue;
      fusePoint(F, z, 0.585, tmp);
      k.disc('detail', 0.17, { at: [s * (tmp[0] + 0.006), tmp[1], z], rot: [0, s * HALF, 0], scale: [0.8, 1, 1], sw: 'gloss', seg: 12 });
      k.disc('detail', 0.2, { at: [s * (tmp[0] + 0.003), tmp[1], z], rot: [0, s * HALF, 0], scale: [0.8, 1, 1], sw: 'chromeDark', seg: 12, minor: true });
    }
  }
  // wings (swept, dihedral) with winglets
  const W = { x0: 0.7, x1: 7.05, le0: 1.55, le1: -1.3, c0: 3.3, c1: 1.1, y0: 1.05, y1: 1.55, t0: 0.13, t1: 0.1, fc: 0.22, surfaces: [{ name: 'flaps', x0: 1.0, x1: 4.3 }, { name: 'aileron', x0: 4.4, x1: 6.7 }] };
  wing(k, W, sx);
  const tip = wingAt(W, W.x1);
  fin(k, 'paint', { x: W.x1 - 0.02, y0: tip.y, h: 1.1, le0: tip.le - 0.05, le1: tip.le - 0.75, c0: tip.c * 0.95, c1: 0.5, t: 0.09, tone: TONE.P2, mirror: true });
  k.sphere('paint', 0.85, 0.32, 2.2, { at: [0.75, 1.08, 0.35], tone: TONE.P3, ws: 12, hs: 6, mirror: true, minor: true });
  // T-tail: fin + rudder, stabiliser + elevator on top
  fin(k, 'paint', { y0: 2.7, h: 1.75, le0: -4.4, le1: -6.55, c0: 2.4, c1: 1.45, t: 0.1, tone: TONE.P2 });
  const rTilt = Math.atan2((-6.55 - 1.45 * 0.7) - (-4.4 - 2.4 * 0.7), 1.75);
  k.bone('rudder', 'body', [0, 3.5, -4.4 - 2.4 * 0.72 - 0.9 * Math.tan(-rTilt)], [rTilt, 0, 0], { rigid: true });
  fin(k, 'paint', { y0: 2.75, h: 1.65, le0: -4.4 - 2.4 * 0.72, le1: -6.55 - 1.45 * 0.72, c0: 2.4 * 0.3, c1: 1.45 * 0.3, t: 0.28, tone: TONE.P2, bone: 'rudder', capRoot: true });
  sx.surfaces.rudder.push({ bone: 'rudder', axis: 'y', sign: 1, max: 0.35 });
  const sy = 4.45;
  k.add('paint', airfoil({ x0: 0.0, x1: 2.6, le0: -6.0, le1: -7.1, c0: 1.2, c1: 0.62, t0: 0.11, t1: 0.1, y0: sy, y1: sy + 0.05, n: 6 }), { tone: TONE.P1, mirror: true });
  k.bone('elevator', 'body', [0, sy, -7.2], null, { rigid: true });
  k.add('paint', airfoil({ x0: 0.0, x1: 2.5, le0: -7.2, le1: -7.72, c0: 0.5, c1: 0.28, t0: 0.18, t1: 0.16, y0: sy, y1: sy + 0.05, n: 4, capRoot: true }), { tone: TONE.P1, mirror: true, bone: 'elevator' });
  sx.surfaces.elevator.push({ bone: 'elevator', sign: 1, max: 0.3 });
  k.sphere('paint', 0.22, 0.2, 0.9, { at: [0, sy, -6.6], tone: TONE.P2, ws: 10, hs: 6, minor: true });
  k.quad('detail', 1.6, 0.3, { at: [0.12, 3.55, -5.6], rot: [0, HALF, 0], rect: 't_jet', minor: true });
  k.quad('detail', 1.6, 0.3, { at: [-0.12, 3.55, -5.6], rot: [0, -HALF, 0], rect: 't_jet', minor: true });
  // rear engines on pylons
  const ex = 1.5;
  const ey = 2.42;
  const ez0 = -2.95;
  const ez1 = -5.75;
  for (const s of [1, -1]) {
    k.add('paint', airfoil({ x0: 0.55, x1: ex - 0.3, le0: -3.5, le1: -3.6, c0: 1.6, c1: 1.4, t0: 0.12, t1: 0.12, y0: 2.3, y1: ey, n: 5 }), { tone: TONE.P1, scale: [s, 1, 1] });
  }
  for (const s of [1, -1]) {
    const x = s * ex;
    k.lathe('paint', [[0.36, 0], [0.47, 0.25], [0.5, 1.0], [0.47, 2.0], [0.36, 2.8]], { at: [x, ey, ez0], rot: [0, HALF, 0], tone: TONE.P1, seg: 16 });
    k.torus('detail', 0.4, 0.06, { at: [x, ey, ez0 + 0.02], sw: 'alu', rs: 5, ts: 18 });
    k.disc('detail', 0.39, { at: [x, ey, ez0 - 0.15], sw: 'darkAlloy', seg: 16 });
    k.cyl('detail', 0.3, 0.22, 0.3, { at: [x, ey, ez1 - 0.1], axis: 'z', sw: 'exhaust', seg: 14, open: true });
    k.cyl('detail', 0.03, 0.16, 0.35, { at: [x, ey, ez1 - 0.05], axis: 'z', sw: 'darkAlloy', seg: 10, minor: true });
    const fan = s > 0 ? 'fanL' : 'fanR';
    k.bone(fan, 'body', [x, ey, ez0 - 0.12], null, { rigid: true });
    k.cyl('detail', 0.03, 0.12, 0.2, { at: [x, ey, ez0 - 0.05], axis: 'z', sw: 'chrome', bone: fan, seg: 10 });
    for (let i = 0; i < (k.lod ? 0 : 10); i++) {
      const a = (i / 10) * PI * 2;
      k.box('detail', 0.3, 0.012, 0.08, { at: [x + Math.cos(a) * 0.24, ey + Math.sin(a) * 0.24, ez0 - 0.13], rot: [0.5, 0, a, 'ZXY'], sw: 'steel', bone: fan });
    }
    sx.spinners.push({ name: fan, bone: fan, axis: 'z', disc: -1 });
    k.exhausts.push([x, ey, ez1 - 0.3]);
  }
  sx.thrusters = [[ex, ey, ez1 - 0.3], [-ex, ey, ez1 - 0.3]];
  sx.fans = ['fanL', 'fanR'];
  // landing gear: nose (forward-folding, twin wheels) + mains (inward-folding)
  const na = def.axles[0];
  const ma = def.axles[1];
  gearLeg(k, sx, 'gearN', [0, 1.05, na.z - 0.1], [0, na.r, na.z], 'x', -1.45, { r: 0.06 });
  for (const s of [1, -1]) k.wheel({ x: s * 0.13, z: na.z, r: na.r, w: 0.12, rim: 'kart', tread: 'road', front: true, steer: true, parent: 'gearN', caliper: null, disc: false });
  for (const s of [1, -1]) {
    const name = s > 0 ? 'gearL' : 'gearR';
    gearLeg(k, sx, name, [(s * ma.track) / 2, 1.12, ma.z], [(s * ma.track) / 2, ma.r, ma.z], 'z', -s * 1.55, { r: 0.07 });
    k.wheel({ x: (s * ma.track) / 2, z: ma.z, r: ma.r, w: 0.2, rim: 'kart', tread: 'road', front: false, steer: false, parent: name, caliper: null });
  }
  // airstair door detail (inside face) + cabin interior
  k.box('detail', 1.7, 0.05, 9.0, { at: [0, 1.25, -0.2], sw: 'carpet', minor: true });
  for (const st of def.seats) seat(k, st.x, st.y, st.z, st.h, st.z > 4 ? 'seat' : 'leather', { minor: st.z < 4, w: 0.52 });
  const s0 = def.seats[0];
  k.box('detail', 1.5, 0.35, 0.3, { at: [0, s0.y + 0.62, s0.z + 0.75], sw: 'dash' });
  k.quad('light', 1.2, 0.22, { at: [0, s0.y + 0.7, s0.z + 0.596], rot: [0, PI, 0], rect: 'gauges', lid: LID.DASH, col: COL.dash, minor: true });
  for (let i = 0; i < 4; i++) k.quad('light', 0.6, 0.05, { at: [0, 2.72, 2.5 - i * 1.6], rot: [HALF, 0, 0], lid: LID.INTERIOR, col: COL.int, minor: true });
  for (const st of [def.seats[0], def.seats[1]]) {
    const b = st === def.seats[0] ? 'yoke' : 'yoke2';
    k.bone(b, 'body', [st.x, st.y + 0.66, st.z + 0.4], null);
    k.box('detail', 0.26, 0.03, 0.03, { at: [st.x, st.y + 0.66, st.z + 0.38], sw: 'black', bone: b, minor: true });
    k.cyl('detail', 0.015, 0.015, 0.2, { at: [st.x, st.y + 0.66, st.z + 0.5], axis: 'z', sw: 'chrome', bone: b, seg: 5, minor: true });
    sx.steer.push({ bone: b, axis: 'z', max: 0.5, input: 'roll' });
  }
  // lamps: landing / taxi lights at the wing roots, nav + strobes at the wingtips, beacons, logo
  for (const s of [1, -1]) {
    lens(k, s * 1.15, 1.02, 1.55, 0.18, 0.08, 0, LID.HEAD, COL.head, { bezel: 'chrome' });
    k.halo([s * 1.15, 1.02, 1.6], 0.8, COL.head, 0.7, LID.HEAD, 0);
    k.glowCone([s * 1.15, 1.02, 1.6], 22, 0.1, 3.5, COL.head, 0.03, LID.HEAD, 0.08);
    k.headlightPos.push([s * 1.15, 1.02, 1.6]);
  }
  lens(k, 0, 0.98, na.z + 0.15, 0.1, 0.06, 0, LID.HEAD, COL.head, { bone: 'gearN', minor: true });
  aircraftNav(k, sx, [W.x1 + 0.04, tip.y + 0.02, tip.le - tip.c * 0.4], [0, 2.75, zT + 0.02], [[0, 2.88, -1.0], [0, 0.92, 0.5]], true);
  k.taillightPos.push([0, 2.75, zT + 0.02]);
  k.enginePos = [0, ey, -4.2];
  k.plate = -1;
  const hullPts = fuseHull(F, [-6.5, -3.5, 0, 3.5, 5.5, 7.2]);
  k.colliders.push({ shape: 'hull', half: [0.96, 1.0, L / 2], offset: [0, 0, 0], points: hullPts });
  k.collider('box', [7.1, 0.16, 1.2], [0, 1.25, 0.0]);
  k.collider('box', [1.95, 0.5, 1.4], [0, 2.4, -4.4]);
  k.collider('box', [1.5, 0.45, 3.4], [0, 0.45, (na.z + ma.z) / 2]);
  return sx;
}
