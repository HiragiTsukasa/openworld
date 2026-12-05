// MUGEN CITY — armoured vehicles (vmodel stage 2): tank 「鉄牛」 (tracked MBT) and apc 「岩亀」 (8×8
// amphibious carrier). Hulls are faceted prisms / lofts, turrets are plan extrusions on a
// parts.turret pivot with the gun on parts.barrel; tracks are one scrolling tread band (per-instance
// UV offset, see models_special_kit.js) around bone-driven road wheels / sprockets / idlers.

import { TONE, LID } from './modelkit.js';
import { PI, HALF, COL, CH, lbox, lens, bulb, trackPath, newSx } from './models_special_kit.js';

// -------------------------------------------------------------------------------------------------
// shared bits
// -------------------------------------------------------------------------------------------------

function headlamp(k, x, y, z, o) {
  const opt = o || {};
  k.cyl('detail', 0.11, 0.11, 0.12, { at: [x, y, z - 0.04], axis: 'z', sw: 'darkAlloy', seg: 10, mirror: opt.mirror });
  k.disc('light', 0.09, { at: [x, y, z + 0.022], lid: LID.HEAD, col: COL.head, seg: 10, mirror: opt.mirror });
  // brush guard
  k.tube('detail', [[x - 0.16, y - 0.12, z - 0.06], [x - 0.16, y + 0.1, z + 0.08], [x + 0.16, y + 0.1, z + 0.08], [x + 0.16, y - 0.12, z - 0.06]], 0.014, { sw: 'darkAlloy', seg: 4, mirror: opt.mirror, minor: true });
  k.halo([x, y, z + 0.06], 0.7, COL.head, 0.7, LID.HEAD, 0, { mirror: opt.mirror });
  k.glowCone([x, y, z + 0.06], 14, 0.09, 2.6, COL.head, 0.035, LID.HEAD, 0.07);
  if (opt.mirror) k.glowCone([-x, y, z + 0.06], 14, 0.09, 2.6, COL.head, 0.035, LID.HEAD, 0.07);
  k.headlightPos.push([x, y, z]);
  if (opt.mirror) k.headlightPos.push([-x, y, z]);
}

function smokeLaunchers(k, x, y, z, yaw, bone) {
  for (let i = 0; i < 4; i++) {
    const a = 0.35 + i * 0.12;
    k.cyl('detail', 0.045, 0.05, 0.28, { at: [x + Math.sin(yaw) * i * 0.02, y + (i % 2) * 0.1, z - i * 0.1], rot: [-a, yaw, 0, 'YXZ'], sw: 'darkAlloy', seg: 7, bone, mirror: true, minor: i > 1 });
  }
}

function antenna(k, x, y, z, h, bone) {
  k.cyl('detail', 0.035, 0.045, 0.1, { at: [x, y + 0.05, z], sw: 'black', seg: 6, bone, minor: true });
  k.tube('detail', [[x, y + 0.08, z], [x, y + h * 0.6, z - 0.03], [x, y + h, z - 0.1]], 0.008, { sw: 'black', seg: 3, bone });
}

/** jerry can / stowage box */
function bin(k, x, y, z, w, h, d, bone, tone) {
  lbox(k, 'paint', w, h, d, 0.025, { at: [x, y, z], tone: tone !== undefined ? tone : TONE.P1, bone, minor: true });
}

// =================================================================================================
// Tank 「鉄牛」
// =================================================================================================

export function buildTank(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x3c4130, c3: 0x23261c };
  const P1 = TONE.P1;
  const P2 = TONE.P2;
  // ---- hull: lower tub between the tracks + upper hull / sponsons with a long glacis ----
  k.prism('paint', [[-3.3, 0.52], [-3.0, 0.42], [2.55, 0.42], [3.2, 0.8], [3.28, 1.0], [-3.3, 1.0]], 2.02, { tone: P2, bevel: 0.03 });
  k.prism('paint', [[-3.38, 0.98], [3.3, 0.98], [3.36, 1.1], [1.95, 1.47], [-3.28, 1.5], [-3.4, 1.42]], 3.34, { tone: P1, bevel: 0.04 });
  // engine deck grilles + exhausts, rear plate
  for (const s of [1, -1]) {
    k.quad('detail', 1.0, 0.9, { at: [s * 0.65, 1.502, -2.55], rot: [-HALF, 0, 0], rect: 'vent', minor: false });
    k.box('detail', 0.6, 0.22, 0.05, { at: [s * 0.95, 1.2, -3.415], sw: 'darkAlloy' });
    k.quad('detail', 0.56, 0.18, { at: [s * 0.95, 1.2, -3.442], rot: [0, PI, 0], rect: 'vent', minor: true });
    k.exhausts.push([s * 0.95, 1.2, -3.46]);
  }
  k.box('detail', 0.22, 0.06, 0.16, { at: [0, 0.7, -3.36], sw: 'darkAlloy', minor: true });
  k.tube('detail', [[-0.25, 0.56, 3.12], [-0.25, 0.48, 3.3], [0.25, 0.48, 3.3], [0.25, 0.56, 3.12]], 0.035, { sw: 'darkAlloy', seg: 5, minor: true });
  // driver hatch + periscopes (front deck)
  k.bone('hatchD', 'body', [0, 1.5, 1.42], null);
  k.cyl('paint', 0.27, 0.29, 0.07, { at: [0, 1.52, 1.7], tone: P1, seg: 14, bone: 'hatchD' });
  k.joint('hatchD', 'hatchD', 'lift', { max: 1.6 });
  for (let i = -1; i <= 1; i++) k.box('detail', 0.12, 0.07, 0.08, { at: [i * 0.16, 1.5, 2.04], rot: [0, i * 0.3, 0], sw: 'gloss', minor: true });
  // headlights, tail / convoy lights
  headlamp(k, 1.28, 1.26, 3.08, { mirror: true });
  for (const s of [1, -1]) {
    k.box('light', 0.12, 0.08, 0.02, { at: [s * 1.45, 1.36, -3.42], lid: LID.TAIL, col: COL.tail });
    k.halo([s * 1.45, 1.36, -3.45], 0.6, COL.tail, 0.6, LID.TAIL, PI);
    k.taillightPos.push([s * 1.45, 1.36, -3.42]);
  }
  // ---- tracks: sprocket (rear), 6 road wheels, idler (front) per side ----
  const TX = 1.35;
  const TW = 0.62;
  const RW = 0.33;
  const RY = 0.36;
  const roadZ = [-2.45, -1.5, -0.55, 0.4, 1.35, 2.3];
  const spr = { z: -3.02, y: 0.66, r: 0.3 };
  const idl = { z: 2.98, y: 0.62, r: 0.28 };
  const pathW = [{ z: spr.z, y: spr.y, r: spr.r + 0.035 }];
  for (const z of roadZ) pathW.push({ z, y: RY, r: RW + 0.03 });
  pathW.push({ z: idl.z, y: idl.y, r: idl.r + 0.035 });
  const path = trackPath(pathW, 0.97, k.lod ? 3 : 7);
  sx.tracks = { track: TX * 2, sides: [{ x: TX, path, width: TW }, { x: -TX, path, width: TW }], wheels: [], pitch: 0.16 };
  for (const s of [1, -1]) {
    const tag = s > 0 ? 'L' : 'R';
    const x = s * TX;
    roadZ.forEach((z, i) => {
      const b = 'rw' + tag + i;
      k.bone(b, 'body', [x, RY, z], null, { rigid: true });
      for (const o of [-0.15, 0.15]) {
        k.cyl('detail', RW, RW, 0.2, { at: [x + o, RY, z], axis: 'x', sw: 'rubber', seg: k.lod ? 8 : 14, bone: b, minor: true });
        k.disc('paint', RW * 0.8, { at: [x + o + Math.sign(o) * 0.101, RY, z], rot: [0, Math.sign(o) * HALF, 0], tone: P2, seg: 12, bone: b, minor: true });
      }
      k.cyl('detail', 0.08, 0.08, 0.1, { at: [x + s * 0.27, RY, z], axis: 'x', sw: 'darkAlloy', seg: 8, bone: b, minor: true });
      sx.tracks.wheels.push({ bone: b, r: RW, side: s });
    });
    const bs = 'spr' + tag;
    k.bone(bs, 'body', [x, spr.y, spr.z], null, { rigid: true });
    k.cyl('detail', spr.r, spr.r, 0.5, { at: [x, spr.y, spr.z], axis: 'x', sw: 'darkAlloy', seg: 12, bone: bs });
    for (let i = 0; i < (k.lod ? 0 : 11); i++) {
      const a = (i / 11) * PI * 2;
      k.box('detail', 0.46, 0.09, 0.07, { at: [x, spr.y + Math.sin(a) * (spr.r + 0.03), spr.z + Math.cos(a) * (spr.r + 0.03)], rot: [-a, 0, 0], sw: 'steel', bone: bs });
    }
    k.cyl('paint', 0.12, 0.14, 0.12, { at: [x + s * 0.3, spr.y, spr.z], axis: 'x', tone: P2, seg: 10, bone: bs, minor: true });
    sx.tracks.wheels.push({ bone: bs, r: spr.r, side: s });
    const bi = 'idl' + tag;
    k.bone(bi, 'body', [x, idl.y, idl.z], null, { rigid: true });
    k.cyl('detail', idl.r, idl.r, 0.5, { at: [x, idl.y, idl.z], axis: 'x', sw: 'darkAlloy', seg: 12, bone: bi });
    k.cyl('paint', 0.1, 0.12, 0.08, { at: [x + s * 0.27, idl.y, idl.z], axis: 'x', tone: P2, seg: 8, bone: bi, minor: true });
    sx.tracks.wheels.push({ bone: bi, r: idl.r, side: s });
    // return rollers
    for (const z of [-1.6, 0, 1.6]) k.cyl('detail', 0.08, 0.08, 0.3, { at: [x, 0.88, z], axis: 'x', sw: 'darkAlloy', seg: 8, minor: true });
    // LOD1: solid track block
    k.box('detail', TW, 0.94, 6.3, { at: [x, 0.5, -0.02], sw: 'rubber', only1: true });
    // side skirts (6 plates + raked nose plate) and mud flaps
    for (let i = 0; i < 6; i++) {
      const z = -2.62 + i * 0.98;
      k.box('paint', 0.05, 0.5, 0.95, { at: [s * 1.7, 0.78, z], tone: P1, minor: i % 2 === 1 });
    }
    k.prism('paint', [[3.27, 1.03], [3.27, 0.82], [2.97, 0.53], [2.95, 1.03]], 0.05, { at: [s * 1.7, 0, 0], tone: P1 });
    k.box('detail', 0.05, 0.3, 0.06, { at: [s * 1.7, 0.75, -3.35], sw: 'rubber', minor: true });
    k.quad('detail', 0.75, 0.18, { at: [s * 1.726, 0.9, 1.4], rot: [0, s * HALF, 0], rect: 't_army', minor: true });
  }
  if (k.lod === 0) {
    // stowage on the sponsons
    for (const s of [1, -1]) {
      bin(k, s * 1.45, 1.6, 0.6, 0.36, 0.2, 0.9, undefined, P1);
      bin(k, s * 1.5, 1.62, -2.0, 0.3, 0.24, 0.5, undefined, P2);
      k.tube('detail', [[s * 1.55, 1.52, -1.4], [s * 1.55, 1.56, 0.0]], 0.035, { sw: 'darkAlloy', seg: 5 });
    }
  }
  // ---- turret (faceted plan extrusion) on parts.turret ----
  const TZ = -0.3;
  const TY = 1.5;
  k.bone('turret', 'body', [0, TY, TZ], null, { rigid: true });
  const T = (pts) => pts.map((p) => [p[0], p[1] + TZ]);
  const outline = T([[0.55, 1.72], [1.42, 0.95], [1.6, -0.55], [1.5, -1.7], [1.2, -2.3], [-1.2, -2.3], [-1.5, -1.7], [-1.6, -0.55], [-1.42, 0.95], [-0.55, 1.72]]);
  k.cyl('paint', 1.25, 1.3, 0.12, { at: [0, TY + 0.03, TZ], tone: P2, seg: 20, bone: 'turret' });
  k.plan('paint', outline, TY + 0.08, 0.52, { tone: P1, bevel: 0.07, bone: 'turret' });
  k.plan('paint', T([[0.45, 1.45], [1.25, 0.8], [1.4, -0.55], [1.32, -1.6], [1.05, -2.1], [-1.05, -2.1], [-1.32, -1.6], [-1.4, -0.55], [-1.25, 0.8], [-0.45, 1.45]]), TY + 0.58, 0.12, { tone: P1, bevel: 0.04, bone: 'turret' });
  // commander cupola + hatch on the turret axis, loader hatch, sight, roof MG
  const CY = TY + 0.7;
  k.cyl('paint', 0.34, 0.37, 0.2, { at: [0, CY + 0.08, TZ], tone: P1, seg: 16, bone: 'turret' });
  for (let i = 0; i < (k.lod ? 0 : 6); i++) {
    const a = (i / 6) * PI * 2 + 0.26;
    k.box('detail', 0.1, 0.06, 0.03, { at: [Math.sin(a) * 0.355, CY + 0.1, TZ + Math.cos(a) * 0.355], rot: [0, a, 0], sw: 'gloss', bone: 'turret' });
  }
  k.bone('hatch', 'turret', [0, CY + 0.2, TZ - 0.32], null);
  k.cyl('paint', 0.3, 0.31, 0.06, { at: [0, CY + 0.21, TZ], tone: P1, seg: 14, bone: 'hatch' });
  k.box('detail', 0.2, 0.03, 0.03, { at: [0, CY + 0.26, TZ + 0.1], sw: 'darkAlloy', bone: 'hatch', minor: true });
  k.joint('hatch', 'hatch', 'lift', { max: 1.9 });
  k.anchor('cupola', 'turret', [0, CY + 0.2, TZ]);
  k.cyl('paint', 0.25, 0.26, 0.05, { at: [-0.75, CY + 0.02, TZ - 0.85], tone: P1, seg: 12, bone: 'turret', minor: true });
  lbox(k, 'paint', 0.36, 0.3, 0.4, 0.03, { at: [0.78, CY + 0.12, TZ + 1.0], tone: P1, bone: 'turret' });
  k.quad('detail', 0.3, 0.18, { at: [0.78, CY + 0.14, TZ + 1.205], rect: undefined, sw: 'gloss', bone: 'turret', minor: true });
  k.cyl('detail', 0.03, 0.03, 0.12, { at: [0.6, CY + 0.12, TZ - 0.6], sw: 'darkAlloy', seg: 6, bone: 'turret', minor: true });
  lbox(k, 'detail', 0.12, 0.14, 0.5, 0.02, { at: [0.6, CY + 0.25, TZ - 0.55], sw: 'darkAlloy', bone: 'turret', minor: true });
  k.cyl('detail', 0.018, 0.022, 0.8, { at: [0.6, CY + 0.28, TZ - 0.0], axis: 'z', sw: 'black', seg: 5, bone: 'turret', minor: true });
  // smoke dischargers, stowage boxes, bustle rack, antennas, number / stencil
  smokeLaunchers(k, 1.38, TY + 0.48, TZ + 0.75, 0.55, 'turret');
  for (const s of [1, -1]) {
    bin(k, s * 1.62, TY + 0.32, TZ - 1.15, 0.22, 0.36, 0.95, 'turret', P2);
    k.quad('detail', 0.5, 0.27, { at: [s * 1.596, TY + 0.36, TZ - 0.12], rot: [0, s * HALF + s * 0.06, 0], rect: 't_tanknum', bone: 'turret', minor: true });
  }
  if (k.lod === 0) {
    k.tube('detail', [[1.2, TY + 0.1, TZ - 2.25], [1.15, TY + 0.1, TZ - 2.75], [-1.15, TY + 0.1, TZ - 2.75], [-1.2, TY + 0.1, TZ - 2.25]], 0.025, { sw: 'darkAlloy', seg: 4, bone: 'turret' });
    k.tube('detail', [[1.2, TY + 0.5, TZ - 2.25], [1.15, TY + 0.5, TZ - 2.75], [-1.15, TY + 0.5, TZ - 2.75], [-1.2, TY + 0.5, TZ - 2.25]], 0.025, { sw: 'darkAlloy', seg: 4, bone: 'turret' });
    for (const x of [-1.1, -0.4, 0.4, 1.1]) k.tube('detail', [[x, TY + 0.1, TZ - 2.74], [x, TY + 0.5, TZ - 2.74]], 0.02, { sw: 'darkAlloy', seg: 4, bone: 'turret' });
    k.box('paint', 2.1, 0.32, 0.4, { at: [0, TY + 0.28, TZ - 2.55], tone: P2, bone: 'turret' });
  }
  antenna(k, 1.05, TY + 0.6, TZ - 1.9, 1.6, 'turret');
  antenna(k, -1.05, TY + 0.6, TZ - 1.9, 1.2, 'turret');
  // ---- gun: mantlet + barrel on parts.barrel (elevation pivot at the trunnions) ----
  const GY = TY + 0.33;
  const GZ = TZ + 1.62;
  k.bone('barrel', 'turret', [0, GY, GZ], null, { rigid: true });
  lbox(k, 'paint', 0.74, 0.44, 0.42, 0.06, { at: [0, GY, GZ + 0.12], tone: P1, bone: 'barrel' });
  const B0 = GZ + 0.32;
  const B1 = B0 + 4.4;
  k.cyl('paint', 0.11, 0.12, 1.5, { at: [0, GY, B0 + 0.75], axis: 'z', tone: P1, seg: 12, bone: 'barrel' });
  k.cyl('paint', 0.145, 0.15, 0.6, { at: [0, GY, B0 + 1.8], axis: 'z', tone: P1, seg: 12, bone: 'barrel' });
  k.cyl('paint', 0.1, 0.11, 1.4, { at: [0, GY, B0 + 2.8], axis: 'z', tone: P1, seg: 12, bone: 'barrel' });
  k.cyl('detail', 0.09, 0.095, B1 - (B0 + 3.5), { at: [0, GY, (B0 + 3.5 + B1) / 2], axis: 'z', sw: 'darkAlloy', seg: 12, bone: 'barrel' });
  k.disc('detail', 0.05, { at: [0, GY, B1 + 0.002], sw: 'black', seg: 10, bone: 'barrel', minor: true });
  k.box('detail', 0.05, 0.06, 0.1, { at: [0, GY + 0.12, B1 - 0.1], sw: 'darkAlloy', bone: 'barrel', minor: true });
  k.cyl('detail', 0.035, 0.035, 0.4, { at: [0.28, GY - 0.02, GZ + 0.45], axis: 'z', sw: 'black', seg: 6, bone: 'barrel', minor: true });
  k.anchor('muzzle', 'barrel', [0, GY, B1 + 0.05]);
  sx.muzzle = [0, GY, B1 + 0.05];
  sx.muzzleBone = 'muzzle';
  k.enginePos = [0, 1.0, -2.4];
  k.plate = -1;
  // ---- colliders ----
  k.collider('box', [1.72, 0.75, 3.4], [0, 0.75, 0]);
  k.collider('box', [1.55, 0.34, 1.95], [0, TY + 0.4, TZ - 0.35]);
  // ---- wreck: turret knocked askew, barrel drooping, commander hatch blown open ----
  sx.wreck.push({ bone: 'turret', rot: [0, 0.45, 0.03] }, { bone: 'barrel', rot: [0.1, 0, 0] }, { bone: 'hatch', rot: [-1.7, 0, 0] });
  return sx;
}

// =================================================================================================
// APC 「岩亀」 (8×8, amphibious)
// =================================================================================================

function smooth(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function buildApc(k, def) {
  const sx = newSx();
  k.livery = { c2: 0x3c4130, c3: 0x23261c };
  const P1 = TONE.P1;
  const P2 = TONE.P2;
  const L = def.dims.length;
  const zF = L / 2;
  const zR = -L / 2;
  // faceted hull: V belly between the wheels, fender ledge over the tyres, sloped upper sides,
  // boat-like nose with a long glacis (trim vane), flat rear with the ramp
  const zs = [zR, zR + 0.04, zR + 0.12, -2.6, -1.4, 0, 1.2, 1.9, 2.4, 2.8, zF - 0.2, zF - 0.06, zF];
  const C = 9;
  const sect = (z, out) => {
    const f = smooth(1.75, zF, z); // glacis
    const nb = smooth(2.3, zF, z); // nose bottom rise
    const r = smooth(zR + 0.12, zR, z); // rear edge chamfer
    const roof = 2.0 - f * 0.78 - r * 0.06;
    const bot = 0.52 + nb * 0.6 + r * 0.05;
    const ledge = 1.2 + nb * 0.02;
    const pts = [
      [0, bot],
      [0.62 - nb * 0.15, bot + 0.04],
      [0.9 - nb * 0.2, Math.min(ledge - 0.08, 0.92 + nb * 0.25)],
      [0.92 - nb * 0.2, ledge - 0.02],
      [1.38 - nb * 0.06 - r * 0.04, ledge],
      [1.37 - nb * 0.07 - r * 0.04, Math.min(roof - 0.05, ledge + 0.18)],
      [1.16 - nb * 0.16 - r * 0.04, Math.max(ledge + 0.2, roof - 0.02)],
      [0.92 - nb * 0.18, Math.max(ledge + 0.22, roof)],
      [0, Math.max(ledge + 0.24, roof + 0.02)],
    ];
    for (let c = 0; c < C; c++) {
      out[c][0] = pts[c][0];
      out[c][1] = pts[c][1];
    }
  };
  k.loft({
    zs,
    C,
    section: sect,
    rules: [
      { z0: -9, z1: 9, c0: 0, c1: 3, slot: 'paint', tone: P2 },
      { z0: 2.85, z1: 3.12, c0: 6, c1: 8, slot: 'glass', pane: 'vision', zone: 'front', glassSw: 'glassTint' },
    ],
    creaseCols: [1, 2, 3, 4, 5, 6, 7],
    creaseZ: [zR + 0.12, 1.9, zF - 0.2],
    rows1: [0, 2, 3, 5, 7, 9, 11, 12],
    cols1: [0, 2, 3, 4, 6, 8],
    capFront: true,
    capRear: true,
  });
  // ---- wheels (4 axles), fender liners, wheel hubs ----
  for (const a of def.axles) {
    for (const s of [1, -1]) {
      k.wheel({ x: (s * a.track) / 2, z: a.z, r: a.r, w: a.w, rim: 'offroad', tread: 'knobby', front: a.steer !== 0, steer: a.steer !== 0, caliper: null, disc: false });
    }
  }
  // ---- rear ramp (lift joint, hinged at the bottom), roof hatches, trim vane ----
  k.bone('ramp', 'body', [0, 0.66, zR - 0.02], null);
  lbox(k, 'paint', 1.5, 1.22, 0.08, 0.03, { at: [0, 1.28, zR - 0.05], tone: P1, bone: 'ramp' });
  k.box('detail', 0.36, 0.5, 0.02, { at: [0.4, 1.4, zR - 0.1], sw: 'intGrey', bone: 'ramp', minor: true });
  k.box('detail', 0.06, 0.06, 0.3, { at: [-0.45, 1.35, zR - 0.1], sw: 'darkAlloy', bone: 'ramp', minor: true });
  k.joint('ramp', 'ramp', 'lift', { max: 1.45 });
  for (const s of [1, -1]) {
    const name = s > 0 ? 'hatchL' : 'hatchR';
    k.bone(name, 'body', [s * 0.2, 2.02, -1.6], null);
    lbox(k, 'paint', 0.62, 0.06, 0.7, 0.02, { at: [s * 0.52, 2.04, -1.6], tone: P1, bone: name, minor: s < 0 });
    k.joint(name, name, 'roll', { side: s > 0 ? 'left' : 'right', dir: s > 0 ? 1 : -1, max: 1.7 });
  }
  k.bone('hatchD', 'body', [-0.5, 2.0, 1.25], null);
  k.cyl('paint', 0.26, 0.28, 0.07, { at: [-0.5, 2.03, 1.53], tone: P1, seg: 12, bone: 'hatchD' });
  k.joint('hatchD', 'hatchD', 'lift', { max: 1.6 });
  for (let i = -1; i <= 1; i++) k.box('detail', 0.11, 0.07, 0.07, { at: [-0.5 + i * 0.15, 1.98, 1.86], rot: [0, i * 0.3, 0], sw: 'gloss', minor: true });
  k.bone('trimVane', 'body', [0, 1.3, zF - 0.08], null);
  lbox(k, 'paint', 1.9, 0.06, 0.72, 0.02, { at: [0, 1.38, zF - 0.38], rot: [-0.55, 0, 0], tone: P1, bone: 'trimVane' });
  k.joint('trimVane', 'trimVane', 'lift', { max: 1.0, dir: -1 });
  // ---- lights, mirrors, grab rails, water jets ----
  headlamp(k, 1.08, 1.32, zF - 0.12, { mirror: true });
  for (const s of [1, -1]) {
    k.box('light', 0.12, 0.08, 0.02, { at: [s * 1.2, 1.65, zR - 0.01], lid: LID.TAIL, col: COL.tail });
    k.halo([s * 1.2, 1.65, zR - 0.04], 0.6, COL.tail, 0.6, LID.TAIL, PI);
    k.taillightPos.push([s * 1.2, 1.65, zR]);
    k.cyl('detail', 0.17, 0.2, 0.22, { at: [s * 0.95, 0.95, zR + 0.02], axis: 'z', sw: 'darkAlloy', seg: 12, open: true });
    k.disc('detail', 0.16, { at: [s * 0.95, 0.95, zR + 0.05], rot: [0, PI, 0], sw: 'black', seg: 12, minor: true });
    k.tube('detail', [[s * 1.18, 1.28, 2.55], [s * 1.36, 1.5, 2.48], [s * 1.36, 1.72, 2.48]], 0.02, { sw: 'darkAlloy', seg: 4, minor: true });
    k.box('detail', 0.05, 0.22, 0.16, { at: [s * 1.36, 1.84, 2.48], sw: 'gloss', minor: true });
    k.quad('detail', 0.9, 0.22, { at: [s * 1.385, 1.37, -0.4], rot: [0, s * HALF, 0], rect: 't_army', minor: true });
    k.tube('detail', [[s * 1.18, 1.95, -2.9], [s * 1.2, 2.05, -2.8], [s * 1.2, 2.05, 0.6], [s * 1.18, 1.95, 0.7]], 0.02, { sw: 'darkAlloy', seg: 4, minor: true });
    if (k.lod === 0) {
      bin(k, s * 1.28, 1.42, -2.5, 0.16, 0.3, 0.5, undefined, P2);
      k.quad('detail', 0.4, 0.2, { at: [s * 1.383, 1.62, 1.6], rot: [0, s * HALF, 0], rect: 't_tanknum', minor: true });
    }
  }
  sx.thrusters = [[0.95, 0.95, zR - 0.1], [-0.95, 0.95, zR - 0.1]];
  k.exhausts.push([1.25, 1.95, -1.0]);
  k.cyl('detail', 0.06, 0.06, 0.4, { at: [1.25, 1.9, -1.0], sw: 'exhaust', seg: 8, minor: true });
  antenna(k, -1.0, 2.0, -2.9, 1.8);
  antenna(k, 1.0, 2.0, -2.9, 1.4);
  // ---- turret with a 30 mm autocannon (parts.turret / parts.barrel) ----
  const TZ = def.seats[1] ? def.seats[1].z : 0.2;
  const TY = 2.02;
  k.bone('turret', 'body', [0, TY, TZ], null, { rigid: true });
  k.cyl('paint', 0.72, 0.75, 0.1, { at: [0, TY + 0.03, TZ], tone: P2, seg: 16, bone: 'turret' });
  const O = [[0.32, 0.95], [0.78, 0.5], [0.82, -0.45], [0.6, -0.85], [-0.6, -0.85], [-0.82, -0.45], [-0.78, 0.5], [-0.32, 0.95]].map((p) => [p[0], p[1] + TZ]);
  k.plan('paint', O, TY + 0.07, 0.4, { tone: P1, bevel: 0.05, bone: 'turret' });
  k.bone('hatchT', 'turret', [0, TY + 0.47, TZ - 0.3], null);
  k.cyl('paint', 0.25, 0.26, 0.05, { at: [0, TY + 0.49, TZ - 0.02], tone: P1, seg: 12, bone: 'hatchT' });
  k.joint('hatchT', 'hatchT', 'lift', { max: 1.8 });
  k.anchor('cupola', 'turret', [0, TY + 0.47, TZ]);
  lbox(k, 'paint', 0.28, 0.24, 0.3, 0.02, { at: [-0.5, TY + 0.55, TZ + 0.45], tone: P1, bone: 'turret' });
  k.quad('detail', 0.22, 0.14, { at: [-0.5, TY + 0.56, TZ + 0.602], sw: 'gloss', bone: 'turret', minor: true });
  smokeLaunchers(k, 0.72, TY + 0.3, TZ + 0.3, 0.6, 'turret');
  antenna(k, 0.5, TY + 0.47, TZ - 0.6, 1.1, 'turret');
  const GY = TY + 0.24;
  const GZ = TZ + 0.92;
  k.bone('barrel', 'turret', [0, GY, GZ], null, { rigid: true });
  lbox(k, 'paint', 0.34, 0.26, 0.3, 0.03, { at: [0, GY, GZ + 0.05], tone: P1, bone: 'barrel' });
  k.cyl('detail', 0.055, 0.06, 1.7, { at: [0, GY, GZ + 1.05], axis: 'z', sw: 'darkAlloy', seg: 10, bone: 'barrel' });
  k.cyl('detail', 0.075, 0.075, 0.2, { at: [0, GY, GZ + 1.95], axis: 'z', sw: 'darkAlloy', seg: 10, bone: 'barrel' });
  k.cyl('detail', 0.025, 0.025, 0.5, { at: [0.15, GY - 0.02, GZ + 0.35], axis: 'z', sw: 'black', seg: 6, bone: 'barrel', minor: true });
  k.anchor('muzzle', 'barrel', [0, GY, GZ + 2.08]);
  sx.muzzle = [0, GY, GZ + 2.08];
  sx.muzzleBone = 'muzzle';
  // ---- amphibious: waterline, buoyancy, water-jet thrusters ----
  sx.waterline = 1.12;
  sx.buoyancy = [];
  for (const z of [-2.6, 0, 2.4]) for (const x of [1.0, -1.0]) sx.buoyancy.push([x, 1.12, z]);
  k.enginePos = [0, 1.3, 1.6];
  k.plate = -1;
  k.collider('box', [1.4, 0.72, L / 2], [0, 1.3, 0]);
  k.collider('box', [1.38, 0.28, L / 2 - 0.4], [0, 0.6, 0]);
  sx.wreck.push({ bone: 'turret', rot: [0, -0.6, 0] }, { bone: 'barrel', rot: [0.2, 0, 0] }, { bone: 'ramp', rot: [-0.5, 0, 0] });
  return sx;
}
