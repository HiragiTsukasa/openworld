// MUGEN CITY — boat models (vmodel stage 2): speedboat, jetski, fishing_boat, yacht.
// Hulls are lofted from stations (keel / chine / spray rail / boot stripe / topsides / rub rail /
// gunwale / cockpit wells) by boatHull(); decks, consoles, windscreens, rails, engines and
// propellers are Kit primitives on bones. Paint tones: P1 topsides (instance colour), P2 bottom
// (antifouling), P3 boot stripe / superstructure. Model origin = keel bottom at the footprint
// centre; `model.waterline` is the resting draft, `model.buoyancyPoints` sample the waterline.

import { TONE, LID } from './modelkit.js';
import {
  PI, HALF, lerp, COL, CH, airfoil, lbox, lens, bulb, rail, fuselage, boatHull, hullPoints, hullHalfWidth, spline, stations, rowsHalf, newSx,
} from './models_special_kit.js';
import * as THREE from 'three';

// -------------------------------------------------------------------------------------------------
// shared boat parts
// -------------------------------------------------------------------------------------------------

/** curved glass strip through base points [[x, z]…] from y0 up to y1, top raked back by `rake` */
function screenGeo(pts, y0, y1, rake) {
  const pos = [];
  const uv = [];
  const idx = [];
  let len = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    pos.push(pts[i][0], y0, pts[i][1], pts[i][0], y1, pts[i][1] - rake);
    uv.push(len, 0, len, 1);
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  for (let i = 0; i < uv.length; i += 2) uv[i] /= Math.max(1e-3, len);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** windscreen: glass strip + chrome top frame; pts run from the side to the centre (mirror adds the other half) */
function windscreen(k, pts, y0, y1, rake, o) {
  const opt = o || {};
  const g = screenGeo(pts, y0, y1, rake);
  k.add('glass', g, { pane: opt.pane || 'windscreen', zone: 'front', glassSw: opt.glassSw || 'glassWind', mirror: opt.mirror, bone: opt.bone });
  const top = pts.map((p) => [p[0], y1, p[1] - rake]);
  k.tube('detail', top, opt.frame || 0.018, { sw: opt.frameSw || 'chrome', seg: 5, mirror: opt.mirror, minor: true, bone: opt.bone });
  const e = pts[0];
  k.tube('detail', [[e[0], y0, e[1]], [e[0], y1, e[1] - rake]], opt.frame || 0.02, { sw: opt.frameSw || 'chrome', seg: 5, mirror: opt.mirror, minor: true, bone: opt.bone });
}

/** ship's wheel on bone 'steer' (spins about its own axis, z) + 'helm' anchor at its hub */
function helmWheel(k, sx, x, y, z, r, tilt, o) {
  const opt = o || {};
  k.bone('steer', 'body', [x, y, z], [tilt, 0, 0]);
  k.torus('detail', r, r * 0.09, { at: [x, y, z], rot: [tilt, 0, 0], sw: opt.sw || 'black', bone: 'steer', rs: 5, ts: 16 });
  const sp = opt.spokes || 3;
  for (let i = 0; i < sp; i++) {
    const a = (i / sp) * PI * 2;
    k.box('detail', r * 2 * (opt.classic ? 1.25 : 1), r * 0.08, r * 0.06, { at: [x, y, z], rot: [tilt, 0, a, 'XYZ'], sw: opt.sw || 'black', bone: 'steer', minor: true, only0: !opt.classic });
    if (opt.classic) k.cyl('detail', 0.018, 0.022, 0.12, { at: [x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 1.2 * Math.cos(tilt), z - Math.sin(a) * r * 1.2 * Math.sin(tilt)], rot: [tilt, 0, a - HALF], sw: opt.sw || 'wood', bone: 'steer', minor: true, seg: 5 });
  }
  k.cyl('detail', r * 0.22, r * 0.22, r * 0.18, { at: [x, y, z], rot: [tilt + HALF, 0, 0], sw: 'chrome', bone: 'steer', seg: 10, minor: true });
  k.anchor('helm', 'steer', [x, y, z]);
  sx.steer.push({ bone: 'steer', axis: 'z', max: 2.2, input: 'steer' });
}

/** propeller on bone `name` spinning about z: n blades of radius r at (x, y, z) */
function propeller(k, name, x, y, z, r, n, o) {
  const opt = o || {};
  k.bone(name, opt.parent || 'body', [x, y, z], null, { rigid: true });
  k.sphere('detail', r * 0.28, r * 0.28, r * 0.42, { at: [x, y, z - r * 0.08], sw: opt.sw || 'gold', bone: name, ws: 8, hs: 6 });
  for (let i = 0; i < n; i++) {
    const a = (i / n) * PI * 2;
    k.sphere('detail', r * 0.5, r * 0.05, r * 0.3, { at: [x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, z], rot: [0.45, 0, a, 'ZXY'], sw: opt.sw || 'gold', bone: name, ws: 6, hs: 4, minor: n > 3 });
  }
}

/** red / green sidelights on the hull sides + white stern / masthead (NAV channel) */
function boatNav(k, side, stern, mast) {
  if (side) {
    bulb(k, side[0], side[1], side[2], 0.04, CH.NAV, COL.red, { halo: 0.5, alpha: 0.8 });
    bulb(k, -side[0], side[1], side[2], 0.04, CH.NAV, COL.green, { halo: 0.5, alpha: 0.8 });
  }
  if (stern) bulb(k, stern[0], stern[1], stern[2], 0.045, CH.NAV, COL.white, { halo: 0.55, alpha: 0.75 });
  if (mast) bulb(k, mast[0], mast[1], mast[2], 0.05, CH.NAV, COL.white, { halo: 0.7, alpha: 0.75 });
}

/** waterline sample points: rows of z × ±x at the waterline */
function buoyancy(H, zs, y, f) {
  const out = [];
  for (let i = 0; i < zs.length; i++) {
    const x = Math.max(0.05, hullHalfWidth(H, zs[i], y) * (f || 0.85));
    out.push([x, y, zs[i]], [-x, y, zs[i]]);
  }
  return out;
}

function hullCollider(k, H, zs) {
  const pts = hullPoints(H, zs);
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < pts.length; i += 3) {
    mx = Math.max(mx, Math.abs(pts[i]));
    my = Math.max(my, pts[i + 1]);
    mz = Math.max(mz, Math.abs(pts[i + 2]));
  }
  k.colliders.push({ shape: 'hull', half: [mx, my / 2, mz], offset: [0, 0, 0], points: pts });
}

function cleat(k, x, y, z) {
  k.box('detail', 0.05, 0.04, 0.16, { at: [x, y + 0.03, z], sw: 'chrome', mirror: true, minor: true });
}

/** tyre fenders hanging over the side (fishing harbour look) */
function tyreFender(k, x, y, z, yaw) {
  k.torus('detail', 0.2, 0.08, { at: [x, y, z], rot: [0, yaw, 0], sw: 'rubber', rs: 5, ts: 10, mirror: true, minor: true });
}

function seatBox(k, x, y, z, w, d, back, sw, o) {
  const opt = o || {};
  lbox(k, 'detail', w, 0.14, d, 0.05, { at: [x, y - 0.07, z], sw, mirror: opt.mirror });
  if (opt.base !== false) k.box('detail', w * 0.9, Math.max(0.05, y - 0.14 - (opt.floor || 0)), d * 0.85, { at: [x, (y - 0.14 + (opt.floor || 0)) / 2, z], sw: opt.baseSw || 'white', mirror: opt.mirror, minor: true });
  if (back) lbox(k, 'detail', w, back, 0.12, 0.05, { at: [x, y + back / 2 - 0.02, z - d / 2 + 0.04], rot: [-0.18, 0, 0], sw, mirror: opt.mirror, minor: opt.minorBack });
}

// =================================================================================================
// Speedboat (bowrider with an outboard)
// =================================================================================================

export function buildSpeedboat(k, def) {
  const sx = newSx();
  k.livery = { c2: 0xeceae4, c3: 0x16181c };
  const zT = -3.3;
  const zB = 3.45;
  const H = {
    zs: stations(zT, zB, 18, [-3.13, -3.1, 1.0, 1.03, 1.57, 1.6, 2.55, 2.58, 3.2]),
    beam: spline([[zT, 1.08], [-1.5, 1.18], [0, 1.2], [1.2, 1.12], [2.3, 0.84], [3.0, 0.46], [zB, 0]]),
    chine: spline([[zT, 0.95], [0, 1.0], [1.5, 0.84], [2.6, 0.44], [3.2, 0.1], [zB, 0]]),
    keel: spline([[zT, 0], [0.5, 0], [1.8, 0.08], [2.7, 0.3], [3.2, 0.62], [zB, 0.95]]),
    chineY: spline([[zT, 0.3], [0, 0.32], [1.6, 0.42], [2.6, 0.62], [3.2, 0.85], [zB, 0.98]]),
    sheer: spline([[zT, 1.0], [0, 1.04], [2, 1.12], [zB, 1.24]]),
    deck: (z) => 1.12 + 0.05 * Math.min(1, Math.max(0, (z - 2.4) * 2)),
    gw: 0.12,
    gwH: 0.05,
    boot: 0.47,
    wells: [{ z0: -3.1, z1: 1.0, floor: 0.5 }, { z0: 1.6, z1: 2.55, floor: 0.74, inset: 0.02 }],
    sw: { rub: 'satin', gunwale: 'white', wall: 'intBeige', floor: 'grey', deck: 'white' },
  };
  H.rows1 = rowsHalf(H.zs, [-3.13, -3.1, 1.0, 1.03, 1.57, 1.6, 2.55, 2.58]);
  boatHull(k, H);
  const fl = 0.5;
  // windscreen (split, walk-through to the bow well)
  windscreen(k, [[1.02, 0.86], [0.86, 1.0], [0.55, 1.1], [0.24, 1.14]], 1.08, 1.56, 0.26, { mirror: true });
  // consoles: helm (right, RHD) + passenger
  for (const s of [-1, 1]) {
    const x = s * 0.56;
    lbox(k, 'detail', 0.62, 0.6, 0.42, 0.06, { at: [x, fl + 0.3, 0.84], sw: 'white' });
    k.box('detail', 0.58, 0.12, 0.34, { at: [x, fl + 0.66, 0.8], rot: [-0.55, 0, 0], sw: 'dash' });
  }
  k.quad('detail', 0.34, 0.17, { at: [-0.56, fl + 0.7, 0.75], rot: [-0.55 - HALF + 0.12, 0, 0], rect: 'gauges', minor: true });
  k.quad('light', 0.34, 0.17, { at: [-0.56, fl + 0.705, 0.748], rot: [-0.55 - HALF + 0.12, 0, 0], rect: 'gauges', lid: LID.DASH, col: COL.dash, minor: true });
  helmWheel(k, sx, -0.45, fl + 1.0, 0.52, 0.2, -0.75, {});
  // throttle lever
  k.box('detail', 0.04, 0.16, 0.04, { at: [-0.18, fl + 0.74, 0.7], rot: [0.4, 0, 0], sw: 'chrome', minor: true });
  // seats: helm bolster, passenger bucket, rear bench, bow lounges
  seatBox(k, -0.45, fl + 0.62, -0.3, 0.5, 0.42, 0.34, 'white', { floor: fl });
  seatBox(k, 0.45, fl + 0.42, 0.05, 0.5, 0.48, 0.55, 'white', { floor: fl });
  lbox(k, 'detail', 1.9, 0.16, 0.6, 0.06, { at: [0, fl + 0.4, -2.55], sw: 'white' });
  k.box('detail', 1.8, 0.32, 0.5, { at: [0, fl + 0.16, -2.55], sw: 'intBeige', minor: true });
  lbox(k, 'detail', 1.9, 0.5, 0.14, 0.05, { at: [0, fl + 0.7, -2.88], rot: [-0.2, 0, 0], sw: 'white' });
  for (const s of [1, -1]) lbox(k, 'detail', 0.42, 0.14, 0.8, 0.05, { at: [s * 0.4, 0.98, 2.05], sw: 'white', minor: true });
  k.box('detail', 0.9, 0.36, 0.5, { at: [0, 0.92, 2.35], sw: 'intBeige', minor: true });
  // engine well + swim steps
  k.box('detail', 1.6, 0.06, 0.4, { at: [0, 0.8, zT - 0.2], sw: 'grey', minor: true });
  k.tube('detail', [[0.55, 0.85, zT - 0.38], [0.55, 0.35, zT - 0.4]], 0.014, { sw: 'chrome', seg: 4, minor: true });
  k.tube('detail', [[0.7, 0.85, zT - 0.38], [0.7, 0.35, zT - 0.4]], 0.014, { sw: 'chrome', seg: 4, minor: true });
  // bow rail
  const br = [];
  for (let i = 0; i <= 5; i++) {
    const z = lerp(1.7, 3.15, i / 5);
    br.push([Math.max(0.06, H.beam(z) - 0.1), H.sheer(z) + 0.34, z]);
  }
  br.push([0, H.sheer(3.3) + 0.34, 3.3]);
  rail(k, br, 0.016, { every: 2, post: 0.32, mirror: true });
  // cleats, grab handles
  cleat(k, 1.0, 1.05, -2.9);
  cleat(k, 0.6, 1.2, 2.9);
  // outboard: steer bone, cowling, leg, prop
  k.bone('outboard', 'body', [0, 0.95, zT - 0.42], null, { rigid: true });
  const ob = 'outboard';
  k.box('detail', 0.18, 0.4, 0.3, { at: [0, 0.98, zT - 0.3], sw: 'satin' });
  lbox(k, 'detail', 0.5, 0.62, 0.78, 0.14, { at: [0, 1.38, zT - 0.62], sw: 'gloss', bone: ob });
  k.rbox('detail', 0.52, 0.08, 0.8, 0.04, { at: [0, 1.1, zT - 0.62], sw: 'alu', bone: ob, minor: true });
  k.quad('detail', 0.4, 0.09, { at: [0.257, 1.42, zT - 0.62], rot: [0, HALF, 0], rect: 't_jet', bone: ob, minor: true });
  k.quad('detail', 0.4, 0.09, { at: [-0.257, 1.42, zT - 0.62], rot: [0, -HALF, 0], rect: 't_jet', bone: ob, minor: true });
  k.box('detail', 0.14, 0.9, 0.24, { at: [0, 0.6, zT - 0.52], sw: 'satin', bone: ob });
  k.box('detail', 0.36, 0.025, 0.42, { at: [0, 0.24, zT - 0.58], sw: 'satin', bone: ob, minor: true });
  k.cyl('detail', 0.075, 0.075, 0.42, { at: [0, 0.04, zT - 0.55], axis: 'z', sw: 'satin', bone: ob, seg: 10 });
  k.box('detail', 0.03, 0.18, 0.18, { at: [0, -0.08, zT - 0.62], sw: 'satin', bone: ob, minor: true });
  propeller(k, 'propeller', 0, 0.04, zT - 0.8, 0.17, 3, { parent: ob, sw: 'steel' });
  sx.steer.push({ bone: ob, axis: 'y', max: -0.45, input: 'steer' });
  // lamps: bow nav light, stern pole light, docking lights
  k.box('detail', 0.1, 0.05, 0.14, { at: [0, 1.32, 3.2], sw: 'chrome', minor: true });
  bulb(k, 0.035, 1.36, 3.22, 0.03, CH.NAV, COL.red, { halo: 0.45 });
  bulb(k, -0.035, 1.36, 3.22, 0.03, CH.NAV, COL.green, { halo: 0.45 });
  k.cyl('detail', 0.014, 0.014, 0.85, { at: [-0.95, 1.5, -2.95], sw: 'chrome', seg: 5, minor: true });
  bulb(k, -0.95, 1.95, -2.95, 0.035, CH.NAV, COL.white, { halo: 0.55 });
  for (const s of [1, -1]) lens(k, s * 0.62, 0.92, 2.25, 0.12, 0.05, s * 0.35, LID.HEAD, COL.head, { bezel: 'chrome' });
  k.halo([0.62, 0.92, 2.32], 0.45, COL.head, 0.6, LID.HEAD, 0.35, { mirror: true });
  k.glowCone([0, 0.95, 2.6], 12, 0.15, 2.2, COL.head, 0.03, LID.HEAD, 0.05);
  k.headlightPos.push([0.62, 0.92, 2.3], [-0.62, 0.92, 2.3]);
  k.taillightPos.push([-0.95, 1.95, -2.95]);
  k.exhausts.push([0, 0.55, zT - 0.75]);
  k.enginePos = [0, 1.3, zT - 0.6];
  k.plate = -1;
  hullCollider(k, H, [zT, -1.5, 0.5, 2.2, 3.0, zB]);
  sx.waterline = 0.33;
  sx.buoyancy = buoyancy(H, [-2.8, -0.8, 1.2, 2.7], 0.33, 0.85);
  sx.nav = true;
  sx.noBrake = true;
  sx.props = ['propeller'];
  return sx;
}

// =================================================================================================
// Jet ski
// =================================================================================================

export function buildJetski(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x16181c, c3: 0xf4f4f2 };
  const zT = -1.45;
  const zB = 1.55;
  const H = {
    zs: stations(zT, zB, 14, [1.3]),
    beam: spline([[zT, 0.5], [-0.6, 0.58], [0.3, 0.58], [1.0, 0.42], [1.4, 0.2], [zB, 0]]),
    chine: spline([[zT, 0.42], [0.2, 0.48], [1.0, 0.3], [1.4, 0.1], [zB, 0]]),
    keel: spline([[zT, 0], [0.3, 0], [1.0, 0.1], [1.4, 0.3], [zB, 0.5]]),
    chineY: spline([[zT, 0.18], [0.3, 0.2], [1.0, 0.3], [1.4, 0.45], [zB, 0.55]]),
    sheer: spline([[zT, 0.46], [0, 0.48], [1.0, 0.56], [zB, 0.66]]),
    deck: () => 0.5,
    gw: 0.06,
    gwH: 0.06,
    boot: 0.3,
    wells: [],
    flare: 0.6,
    sw: { rub: 'black', gunwale: 'black', wall: 'black', floor: 'black', deck: 'black' },
  };
  H.rows1 = rowsHalf(H.zs);
  boatHull(k, H);
  // upper body: seat pedestal + hood + steering console (superellipse loft)
  const top = spline([[-1.35, 0.72], [-1.1, 0.86], [-0.2, 0.9], [0.1, 0.94], [0.35, 1.08], [0.75, 0.98], [1.3, 0.72], [1.5, 0.62]]);
  const hw = spline([[-1.35, 0.2], [-1.1, 0.24], [-0.2, 0.22], [0.3, 0.3], [0.8, 0.34], [1.25, 0.24], [1.5, 0.05]]);
  const F = {
    zs: stations(-1.35, 1.5, 16),
    C: 9,
    top,
    bot: () => 0.5,
    hw,
    yc: (z) => 0.58,
    ex: () => 3.2,
    rules: [
      { z0: -1.2, z1: 0.15, c0: 5, c1: 8, slot: 'detail', sw: 'satin' },
      { z0: 0.2, z1: 1.6, c0: 6, c1: 8, slot: 'paint', tone: TONE.P3 },
      { z0: -2, z1: 2, c0: 0, c1: 8, slot: 'paint', tone: TONE.P1 },
    ],
    cols1: [0, 2, 4, 6, 8],
    rows1: rowsHalf(stations(-1.35, 1.5, 16)),
  };
  fuselage(k, F);
  // handlebars on bone 'steer' (+ anchors for hand IK), mirrors, pegs
  const s0 = def.seats[0];
  const hy = s0.y + 0.8;
  const hz = s0.z + 0.45;
  k.bone('steer', 'body', [0, hy - 0.12, hz + 0.05], null);
  k.cyl('detail', 0.05, 0.06, 0.24, { at: [0, hy - 0.1, hz + 0.08], rot: [-0.5, 0, 0], sw: 'satin', bone: 'steer', seg: 8 });
  k.tube('detail', [[0.3, hy + 0.01, hz - 0.02], [0.12, hy, hz + 0.02], [-0.12, hy, hz + 0.02], [-0.3, hy + 0.01, hz - 0.02]], 0.016, { sw: 'chrome', seg: 5, bone: 'steer' });
  for (const s of [1, -1]) k.cyl('detail', 0.026, 0.026, 0.12, { at: [s * 0.27, hy + 0.01, hz - 0.01], axis: 'x', sw: 'rubber', bone: 'steer', seg: 6 });
  k.anchor('handlebarL', 'steer', [0.26, hy, hz]);
  k.anchor('handlebarR', 'steer', [-0.26, hy, hz]);
  sx.steer.push({ bone: 'steer', axis: 'y', max: 0.45, input: 'steer' });
  for (const s of [1, -1]) {
    k.box('detail', 0.1, 0.06, 0.02, { at: [s * 0.32, 1.12, 0.62], rot: [0, s * 0.3, 0], sw: 'mirror', minor: true });
    k.tube('detail', [[s * 0.22, 1.02, 0.66], [s * 0.3, 1.1, 0.63]], 0.008, { sw: 'black', seg: 4, minor: true });
  }
  k.anchor('footPegL', 'body', [0.2, s0.y + 0.12, s0.z - 0.05]);
  k.anchor('footPegR', 'body', [-0.2, s0.y + 0.12, s0.z - 0.05]);
  // saddle
  k.add('detail', airfoil({ x0: -0.17, x1: 0.17, le0: 0.05, le1: 0.05, c0: 1.15, c1: 1.15, t0: 0.1, t1: 0.1, y0: 0.93, n: 6, capRoot: true }), { sw: 'satin' });
  // grab handle + tow eye
  k.tube('detail', [[0.12, 0.92, -1.15], [0.12, 0.98, -1.25], [-0.12, 0.98, -1.25], [-0.12, 0.92, -1.15]], 0.018, { sw: 'black', seg: 4, minor: true });
  // jet nozzle (steer) + intake grate
  k.bone('nozzle', 'body', [0, 0.18, zT], null, { rigid: true });
  k.cyl('detail', 0.06, 0.072, 0.18, { at: [0, 0.2, zT - 0.06], axis: 'z', sw: 'steel', bone: 'nozzle', seg: 10 });
  k.disc('detail', 0.05, { at: [0, 0.2, zT - 0.152], rot: [0, PI, 0], sw: 'gloss', bone: 'nozzle', minor: true });
  sx.steer.push({ bone: 'nozzle', axis: 'y', max: -0.35, input: 'steer' });
  k.box('detail', 0.24, 0.02, 0.5, { at: [0, 0.005, -0.9], sw: 'steel', minor: true });
  // decals
  k.quad('detail', 0.5, 0.1, { at: [0.505, 0.38, 0.45], rot: [0, HALF + 0.05, 0], rect: 't_jet', minor: true });
  k.quad('detail', 0.5, 0.1, { at: [-0.505, 0.38, 0.45], rot: [0, -HALF - 0.05, 0], rect: 't_jet', minor: true });
  // slim LED nose lamp
  k.box('light', 0.2, 0.035, 0.03, { at: [0, 0.7, 1.16], rot: [-0.5, 0, 0], lid: LID.HEAD, col: COL.head });
  k.halo([0, 0.7, 1.2], 0.6, COL.head, 0.6, LID.HEAD, 0, { aspect: 0.4 });
  k.headlightPos.push([0, 0.7, 1.18]);
  k.exhausts.push([0, 0.2, zT - 0.25]);
  sx.thrusters = [[0, 0.18, zT - 0.2]];
  k.enginePos = [0, 0.45, -0.5];
  k.plate = -1;
  hullCollider(k, H, [zT, -0.6, 0.4, 1.1, zB]);
  k.collider('box', [0.24, 0.22, 1.3], [0, 0.72, 0.05]);
  sx.waterline = 0.22;
  sx.buoyancy = buoyancy(H, [-1.1, 0, 1.0], 0.22, 0.85);
  sx.noBrake = true;
  return sx;
}

// =================================================================================================
// Fishing boat (Japanese coastal 漁船)
// =================================================================================================

export function buildFishing(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x8a1f1a, c3: 0x1f3f6e };
  const zT = -5.0;
  const zB = 5.25;
  const H = {
    zs: stations(zT, zB, 22, [-4.88, -4.85, 3.6, 3.63, 4.9]),
    beam: spline([[zT, 1.38], [-2.5, 1.56], [-0.5, 1.6], [2.0, 1.48], [3.6, 1.12], [4.6, 0.62], [zB, 0]]),
    chine: spline([[zT, 1.08], [-0.5, 1.28], [2.2, 1.1], [3.8, 0.62], [4.8, 0.2], [zB, 0]]),
    keel: spline([[zT, 0.32], [-4.2, 0.02], [-3.5, 0], [2.5, 0], [4.2, 0.35], [zB, 1.55]]),
    chineY: spline([[zT, 0.62], [-0.5, 0.55], [2.5, 0.68], [4.2, 1.05], [zB, 1.75]]),
    sheer: spline([[zT, 1.32], [-2, 1.28], [1, 1.45], [3.5, 1.9], [zB, 2.38]]),
    deck: (z) => 2.0 + (z - 3.6) * 0.18,
    gw: 0.12,
    gwH: 0.07,
    boot: 0.92,
    flare: 1.1,
    wells: [{ z0: -4.85, z1: 3.6, floor: 0.98 }],
    sw: { rub: 'satin', gunwale: 'white', wall: 'white', floor: 'grey', deck: 'grey' },
  };
  H.rows1 = rowsHalf(H.zs, [-4.88, -4.85, 3.6, 3.63]);
  boatHull(k, H);
  const deck = 0.98;
  // wheelhouse (白い操舵室)
  const wz0 = -0.7;
  const wz1 = 1.55;
  const wy0 = deck;
  const wy1 = 3.02;
  const wcz = (wz0 + wz1) / 2;
  lbox(k, 'detail', 2.0, 1.2, wz1 - wz0, 0.08, { at: [0, wy0 + 0.6, wcz], sw: 'white' });
  // window band: posts + glass panes
  const by0 = wy0 + 1.2;
  const by1 = wy1 - 0.18;
  k.box('glass', 1.96, by1 - by0, wz1 - wz0 - 0.08, { at: [0, (by0 + by1) / 2, wcz], pane: 'cabin', zone: 'front', glassSw: 'glassClear' });
  for (const s of [1, -1]) {
    for (const z of [wz0 + 0.05, wcz, wz1 - 0.05]) k.box('detail', 0.07, by1 - by0, 0.07, { at: [s * 0.97, (by0 + by1) / 2, z], sw: 'white', minor: z === wcz });
  }
  k.box('detail', 0.06, by1 - by0, 0.06, { at: [0, (by0 + by1) / 2, wz1 - 0.02], sw: 'white' });
  lbox(k, 'detail', 2.12, 0.18, wz1 - wz0 + 0.24, 0.06, { at: [0, wy1 - 0.09, wcz + 0.06], sw: 'white' });
  // visor over the front windows
  k.box('detail', 2.1, 0.03, 0.32, { at: [0, wy1 - 0.2, wz1 + 0.14], rot: [-0.18, 0, 0], sw: 'white', minor: true });
  // sliding door (right) + life ring + name board
  k.box('detail', 0.03, 1.05, 0.62, { at: [-1.005, wy0 + 0.6, wz0 + 0.55], sw: 'grey', minor: true });
  k.torus('detail', 0.24, 0.055, { at: [1.04, wy0 + 0.75, wcz + 0.5], rot: [0, HALF, 0], sw: 'orange', rs: 5, ts: 12, minor: true });
  // interior: console + wheel + radar screen
  k.box('detail', 1.6, 0.85, 0.4, { at: [0, wy0 + 0.43, wz1 - 0.32], sw: 'dash' });
  k.quad('light', 0.3, 0.22, { at: [0.45, wy0 + 0.9, wz1 - 0.53], rot: [-0.6, PI, 0], lid: LID.DASH, col: 0x6dff9e, minor: true });
  helmWheel(k, sx, 0, deck + 0.12 + 1.0, 0.7 + 0.42, 0.26, -0.35, { classic: true, sw: 'wood', spokes: 4 });
  k.box('detail', 1.8, 0.12, 2.0, { at: [0, deck + 0.06, wcz - 0.05], sw: 'wood', minor: true });
  // roof: mast, radar (spins), lamps, horn
  const ry = wy1;
  k.cyl('detail', 0.05, 0.06, 1.6, { at: [0, ry + 0.8, wz0 + 0.5], sw: 'white', seg: 8 });
  k.box('detail', 1.3, 0.05, 0.05, { at: [0, ry + 1.2, wz0 + 0.5], sw: 'white', minor: true });
  k.bone('radar', 'body', [0, ry + 0.55, wz1 - 0.55], null, { rigid: true });
  k.cyl('detail', 0.06, 0.08, 0.3, { at: [0, ry + 0.35, wz1 - 0.55], sw: 'white', seg: 8 });
  lbox(k, 'detail', 1.1, 0.12, 0.14, 0.05, { at: [0, ry + 0.56, wz1 - 0.55], sw: 'white', bone: 'radar' });
  sx.ring = { bone: 'radar', speed: 2.6 };
  boatNav(k, [1.06, wy0 + 1.0, wz1 - 0.3], [0, ry + 0.25, wz0 - 0.05], [0, ry + 1.62, wz0 + 0.5]);
  for (const s of [1, -1]) {
    lens(k, s * 0.5, ry + 1.15, wz0 + 0.42, 0.18, 0.12, PI, LID.HEAD, COL.head, { bezel: 'white' });
    lens(k, s * 0.5, ry + 1.15, wz0 + 0.58, 0.18, 0.12, 0, LID.HEAD, COL.head, { bezel: 'white' });
  }
  k.halo([0.5, ry + 1.15, wz0 + 0.65], 0.8, COL.head, 0.6, LID.HEAD, 0, { mirror: true });
  k.glowCone([0, ry + 1.1, wz0 + 0.7], 14, 0.2, 3.5, COL.head, 0.025, LID.HEAD, 0.35);
  k.headlightPos.push([0.5, ry + 1.15, wz0 + 0.6], [-0.5, ry + 1.15, wz0 + 0.6]);
  // funnel (diesel exhaust)
  k.cyl('detail', 0.11, 0.13, 0.9, { at: [0.72, ry + 0.25, wz0 + 0.2], sw: 'black', seg: 10 });
  k.exhausts.push([0.72, ry + 0.72, wz0 + 0.2]);
  // fore deck: bow mast, windlass, name boards, flag
  k.cyl('detail', 0.045, 0.055, 2.2, { at: [0, 3.1, 4.1], sw: 'white', seg: 8 });
  k.cyl('detail', 0.14, 0.14, 0.5, { at: [0, 2.2, 3.85], axis: 'x', sw: 'grey', minor: true });
  for (const s of [1, -1]) {
    const z = 3.2;
    const y = 1.72;
    const x = hullHalfWidth(H, z, y) + 0.03;
    const ang = Math.atan2(hullHalfWidth(H, z - 0.5, y) - hullHalfWidth(H, z + 0.5, y), 1.0);
    k.quad('detail', 1.15, 0.29, { at: [s * x, y, z], rot: [0, s * (HALF - ang), 0], rect: 't_fish', minor: true });
  }
  // 大漁旗-style flag on the bow mast
  k.quad('detail', 0.9, 0.6, { at: [0.46, 3.85, 4.1], rot: [0, -HALF, 0], rect: 't_tairyo', minor: true });
  k.quad('detail', 0.9, 0.6, { at: [0.46, 3.85, 4.1], rot: [0, HALF, 0], rect: 't_tairyo', minor: true });
  // aft deck: net hauler, fish crates, hatches, bitts, tyre fenders
  k.cyl('detail', 0.28, 0.28, 0.45, { at: [-0.9, deck + 0.55, 1.95], axis: 'x', sw: 'steel', minor: true });
  k.box('detail', 0.4, 0.5, 0.4, { at: [-0.9, deck + 0.25, 1.95], sw: 'blue', minor: true });
  for (let i = 0; i < 5; i++) {
    const x = -0.75 + (i % 3) * 0.55;
    const z = -3.0 - Math.floor(i / 3) * 0.6;
    const y = deck + 0.15 + (i === 4 ? 0.3 : 0);
    lbox(k, 'detail', 0.5, 0.3, 0.38, 0.03, { at: [x, y, z], sw: i % 2 ? 'blue' : 'orange', minor: true });
  }
  k.box('detail', 1.2, 0.08, 1.0, { at: [0, deck + 0.04, -1.6], sw: 'steel', minor: true });
  k.box('detail', 1.0, 0.08, 0.8, { at: [0, deck + 0.04, 2.6], sw: 'steel', minor: true });
  for (const z of [-4.4, 3.3]) k.cyl('detail', 0.08, 0.08, 0.3, { at: [0.9, deck + 0.15, z], sw: 'steel', seg: 8, mirror: true, minor: true });
  for (const z of [-3.2, -1.0, 1.4]) tyreFender(k, H.beam(z) + 0.1, 1.0, z, HALF);
  // stern: shaft, prop, rudder
  k.cyl('detail', 0.05, 0.05, 0.8, { at: [0, 0.32, -4.3], axis: 'z', sw: 'steel', seg: 6, minor: true });
  propeller(k, 'propeller', 0, 0.36, -4.62, 0.36, 4, { sw: 'gold' });
  k.bone('rudder', 'body', [0, 0.55, -4.85], null, { rigid: true });
  k.box('detail', 0.05, 0.75, 0.42, { at: [0, 0.5, -4.98], sw: 'satin', bone: 'rudder' });
  sx.steer.push({ bone: 'rudder', axis: 'y', max: -0.5, input: 'steer' });
  k.enginePos = [0, 1.2, -0.4];
  k.plate = -1;
  hullCollider(k, H, [zT, -2.5, 0, 2.5, 4.2, zB]);
  k.collider('box', [1.0, (wy1 - wy0) / 2, (wz1 - wz0) / 2], [0, (wy0 + wy1) / 2, wcz]);
  sx.waterline = 0.62;
  sx.buoyancy = buoyancy(H, [-4.0, -1.5, 1.2, 3.6], 0.62, 0.85);
  sx.nav = true;
  sx.noBrake = true;
  sx.props = ['propeller'];
  return sx;
}

// =================================================================================================
// Motor yacht with flybridge
// =================================================================================================

export function buildYacht(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x1b2a44, c3: 0xf6f6f3 };
  const zT = -8.2;
  const zB = 8.5;
  const H = {
    zs: stations(zT, zB, 26, [-8.03, -8.0, -5.2, -5.17, 8.0]),
    beam: spline([[zT, 2.1], [-3, 2.3], [1, 2.3], [5, 1.86], [7.3, 1.0], [zB, 0]]),
    chine: spline([[zT, 1.85], [0, 2.0], [4.5, 1.6], [7, 0.75], [8.2, 0.12], [zB, 0]]),
    keel: spline([[zT, 0.15], [-6, 0], [3, 0], [6.5, 0.42], [zB, 1.65]]),
    chineY: spline([[zT, 0.45], [0, 0.5], [5, 0.82], [7.5, 1.42], [zB, 1.75]]),
    sheer: spline([[zT, 1.68], [0, 1.85], [5, 2.12], [zB, 2.62]]),
    deck: (z) => 2.0 + Math.max(0, z - 4) * 0.12,
    gw: 0.1,
    gwH: 0.05,
    boot: 0.66,
    flare: 0.85,
    wells: [{ z0: -8.0, z1: -5.2, floor: 1.15 }],
    sw: { rub: 'chrome', gunwale: 'white', wall: 'white', floor: 'wood', deck: 'white' },
    rules: [
      { z0: -0.2, z1: 5.2, c0: 5, c1: 6, slot: 'glass', pane: 'hullwin', sided: true, zone: 'side', glassSw: 'glassTint', lines: 'zlo zhi' },
      { z0: -99, z1: 99, c0: 3, c1: 4, slot: 'detail', sw: 'chromeDark' },
    ],
  };
  H.rows1 = rowsHalf(H.zs, [-8.03, -8.0, -5.2, -5.17, -0.2, 5.2]);
  boatHull(k, H);
  const dk = 1.9;
  // superstructure (saloon): boxy superellipse loft with a raked windscreen
  const S = {
    zs: stations(-5.2, 3.3, 14, [1.2, 2.2]),
    C: 11,
    top: spline([[-5.2, 3.9], [1.0, 3.9], [2.2, 3.45], [3.3, 2.55]]),
    bot: () => dk,
    hw: spline([[-5.2, 1.85], [0, 1.85], [2.0, 1.72], [3.3, 1.25]]),
    yc: () => dk + 0.35,
    ex: () => 6,
    rules: [
      { z0: 1.25, z1: 3.3, c0: 6, c1: 10, slot: 'glass', pane: 'windscreen', zone: 'front', glassSw: 'glassTint' },
      { z0: -4.6, z1: 0.9, c0: 4, c1: 7, slot: 'glass', pane: 'saloon', sided: true, zone: 'side', glassSw: 'glassTint' },
      { z0: -99, z1: 99, c0: 0, c1: 10, slot: 'paint', tone: TONE.P3 },
    ],
    cols1: [0, 2, 4, 6, 8, 10],
    capRear: true,
    capFront: true,
  };
  S.rows1 = rowsHalf(S.zs, [1.2, 2.2]);
  fuselage(k, S);
  // aft saloon doors (glass) and cockpit
  k.quad('glass', 2.4, 1.6, { at: [0, dk + 0.85, -5.21], rot: [0, PI, 0], pane: 'saloonDoor', zone: 'rear', glassSw: 'glassTint' });
  // flybridge deck on the saloon roof: helm console, seats, hardtop arch, rails
  const fy = 3.92;
  lbox(k, 'detail', 3.5, 0.06, 5.6, 0.03, { at: [0, fy, -2.3], sw: 'white' });
  lbox(k, 'detail', 1.5, 0.95, 0.6, 0.08, { at: [-0.5, fy + 0.47, 0.64], sw: 'white' });
  k.box('detail', 1.4, 0.06, 0.45, { at: [-0.5, fy + 0.98, 0.6], rot: [-0.5, 0, 0], sw: 'dash' });
  k.quad('light', 0.62, 0.22, { at: [-0.5, fy + 1.0, 0.57], rot: [-0.5 - HALF, 0, 0], rect: 'gauges', lid: LID.DASH, col: COL.dash, minor: true });
  const drv = def.seats[0];
  helmWheel(k, sx, drv.x, drv.y + 1.0, drv.z + 0.42, 0.2, -0.75, {});
  windscreen(k, [[0.35, 0.94], [0.0, 1.0], [-0.35, 1.0], [-1.25, 0.94]], fy + 0.95, fy + 1.3, 0.12, { mirror: false, pane: 'flyscreen', glassSw: 'glassTint' });
  seatBox(k, 0.75, fy + 0.45, -0.2, 0.6, 0.6, 0.5, 'white', { floor: fy, base: true });
  lbox(k, 'detail', 2.6, 0.14, 0.62, 0.05, { at: [0, fy + 0.45, -2.5], sw: 'white' });
  k.box('detail', 2.5, 0.38, 0.55, { at: [0, fy + 0.2, -2.5], sw: 'intBeige', minor: true });
  lbox(k, 'detail', 2.6, 0.5, 0.14, 0.05, { at: [0, fy + 0.72, -2.85], rot: [-0.2, 0, 0], sw: 'white' });
  // hardtop on raked posts
  for (const s of [1, -1]) k.tube('detail', [[s * 1.45, fy + 0.05, -1.9], [s * 1.35, fy + 1.15, -1.3], [s * 1.25, fy + 1.82, -0.8]], 0.07, { sw: 'white', seg: 6 });
  k.add('paint', airfoil({ x0: -1.45, x1: 1.45, le0: 0.5, le1: 0.5, c0: 2.8, c1: 2.8, t0: 0.05, t1: 0.05, y0: fy + 1.9, n: 6, capRoot: true }), { tone: TONE.P3 });
  k.sphere('detail', 0.32, 0.18, 0.32, { at: [0, fy + 2.06, -0.95], sw: 'white', ws: 10, hs: 6 });
  k.bone('radar', 'body', [0, fy + 2.08, -1.6], null, { rigid: true });
  lbox(k, 'detail', 1.2, 0.09, 0.12, 0.04, { at: [0, fy + 2.1, -1.6], sw: 'white', bone: 'radar' });
  sx.ring = { bone: 'radar', speed: 2.2 };
  for (const s of [1, -1]) k.cyl('detail', 0.018, 0.018, 1.0, { at: [s * 0.9, fy + 2.4, -1.9], sw: 'white', seg: 5, minor: true });
  // flybridge rail
  rail(k, [[1.7, fy + 0.9, 0.2], [1.75, fy + 0.9, -2.0], [1.7, fy + 0.9, -4.8], [0.0, fy + 0.9, -4.95]], 0.022, { every: 1, post: 0.88, mirror: true });
  // fore deck: rail, anchor, hatch, sun pad
  const fr = [];
  for (let i = 0; i <= 6; i++) {
    const z = lerp(-4.9, 7.6, i / 6);
    fr.push([Math.max(0.1, H.beam(z) - 0.12), H.sheer(z) + 0.6, z]);
  }
  fr.push([0, H.sheer(8.1) + 0.6, 8.1]);
  rail(k, fr, 0.02, { every: 1, post: 0.58, mirror: true });
  lbox(k, 'detail', 2.2, 0.12, 1.6, 0.06, { at: [0, 2.3, 4.6], rot: [-0.08, 0, 0], sw: 'white' });
  k.box('detail', 0.25, 0.08, 0.45, { at: [0, H.deck(7.9) + 0.06, 7.9], sw: 'chrome', minor: true });
  // aft cockpit: table, bench, transom door, swim platform + ladder
  lbox(k, 'detail', 3.6, 0.14, 0.62, 0.05, { at: [0, 1.6, -7.55], sw: 'white' });
  k.box('detail', 3.5, 0.4, 0.55, { at: [0, 1.36, -7.55], sw: 'intBeige', minor: true });
  k.cyl('detail', 0.45, 0.45, 0.05, { at: [0, 1.85, -6.6], sw: 'wood', seg: 14, minor: true });
  k.cyl('detail', 0.05, 0.05, 0.7, { at: [0, 1.5, -6.6], sw: 'chrome', seg: 6, minor: true });
  k.box('detail', 4.0, 0.12, 0.9, { at: [0, 0.62, zT - 0.45], sw: 'wood' });
  k.box('detail', 4.0, 0.3, 0.86, { at: [0, 0.42, zT - 0.43], sw: 'white', minor: true });
  for (const s of [-0.2, 0.2]) k.tube('detail', [[s, 0.62, zT - 0.88], [s, 0.0, zT - 0.95]], 0.016, { sw: 'chrome', seg: 4, minor: true });
  k.quad('detail', 2.2, 0.55, { at: [0, 1.15, zT - 0.006], rot: [0, PI, 0], rect: 't_yacht', minor: true });
  // name on the bow
  for (const s of [1, -1]) {
    const z = 6.2;
    const y = 1.95;
    const x = hullHalfWidth(H, z, y) + 0.015;
    k.quad('detail', 1.6, 0.4, { at: [s * x, y, z], rot: [0, s * (HALF - 0.3), 0], rect: 't_yacht', minor: true });
  }
  // twin props + rudders
  for (const s of [1, -1]) {
    k.cyl('detail', 0.05, 0.05, 1.6, { at: [s * 0.85, 0.15, -6.2], rot: [-0.06, 0, 0], axis: 'z', sw: 'steel', seg: 6, minor: true });
    k.box('detail', 0.05, 0.3, 0.12, { at: [s * 0.85, 0.1, -6.9], sw: 'steel', minor: true });
  }
  propeller(k, 'propeller', 0.85, 0.12, -7.1, 0.42, 4, { sw: 'gold' });
  propeller(k, 'propeller2', -0.85, 0.12, -7.1, 0.42, 4, { sw: 'gold' });
  for (const [n, s] of [['rudderL', 1], ['rudderR', -1]]) {
    k.bone(n, 'body', [s * 0.85, 0.3, -7.55], null, { rigid: true });
    k.box('detail', 0.05, 0.55, 0.45, { at: [s * 0.85, 0.18, -7.7], sw: 'satin', bone: n });
    sx.steer.push({ bone: n, axis: 'y', max: -0.5, input: 'steer' });
  }
  // lamps: sidelights, masthead on the hardtop, stern, underwater glow, saloon lights
  boatNav(k, [1.86, 3.0, 2.3], [0, 1.3, zT - 0.05], [0, fy + 2.45, -1.0]);
  for (const s of [1, -1]) {
    k.halo([s * 0.9, 0.2, zT - 0.3], 1.6, 0x3fb6ff, 0.55, CH.NAV, PI);
    k.glowPool([s * 0.9, 0.05, zT - 1.2], 2.2, 2.6, 0x3fb6ff, 0.35, CH.NAV);
  }
  for (let i = 0; i < 4; i++) k.quad('light', 0.5, 0.06, { at: [0, 3.86, -4.0 + i * 1.4], rot: [HALF, 0, 0], lid: LID.INTERIOR, col: COL.int, minor: true });
  for (const s of [1, -1]) lens(k, s * 0.9, 2.2, 7.0, 0.16, 0.07, s * 0.4, LID.HEAD, COL.head, { bezel: 'chrome' });
  k.glowCone([0, 2.3, 8.4], 18, 0.2, 3.5, COL.head, 0.025, LID.HEAD, 0.08);
  k.headlightPos.push([0.9, 2.2, 7.0], [-0.9, 2.2, 7.0]);
  k.taillightPos.push([0, 1.3, zT - 0.05]);
  for (const s of [1, -1]) {
    const x = hullHalfWidth(H, -7.4, 0.9) + 0.01;
    k.cyl('detail', 0.07, 0.07, 0.08, { at: [s * x, 0.9, -7.4], axis: 'x', sw: 'chrome', seg: 10, minor: true });
    k.exhausts.push([s * (x + 0.05), 0.9, -7.4]);
  }
  k.enginePos = [0, 1.0, -5.5];
  k.plate = -1;
  hullCollider(k, H, [zT, -5, -1, 3, 6, zB]);
  k.collider('box', [1.85, 1.0, 4.2], [0, dk + 1.0, -1.0]);
  sx.waterline = 0.78;
  sx.buoyancy = buoyancy(H, [-7, -3.5, 0, 3.5, 6.5], 0.78, 0.85);
  sx.nav = true;
  sx.noBrake = true;
  sx.interiorNav = true;
  sx.props = ['propeller', 'propeller2'];
  return sx;
}
