// MUGEN CITY — transit: twin-engine airliner model (ムゲン航空, fictional livery). Built once and
// shared by every airliner (one vertex-coloured mesh + one gear mesh). Model space: +Z nose,
// +X left wing, y = 0 on the ground under the main gear (gear down).
//
// createAirliner(G) → {group, gear (Object3D scaled by the gear position), setGear(0..1),
//   setBurnt(on), lightSpots (model-space nav light anchors), dispose()}

import * as THREE from 'three';
import { GeoBuilder, ownedStd } from './trf_geo.js';

export const LINER = {
  LEN: 38,
  R: 1.95,
  CY: 3.75, // fuselage centre height (gear down)
  SPAN: 34,
  WING_Z: 1.5, // wing root mid chord
  WING_Y: 2.55,
  FIN_TOP: 12.2,
};

const WHITE = 0xf3f5f7;
const BELLY = 0xc9ced6;
const CORAL = 0xff3d71;
const CYAN = 0x18b4bf;
const DARK = 0x22262c;
const WIN = 0x2b3440;
const GREYW = 0xb8bec7;
const ENG = 0xdfe3e8;

let kit = null;

/** fuselage ring profile (clockwise, x = left) with a window band and cheat line */
function ringProfile(n) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = -Math.PI / 2 - (k / n) * Math.PI * 2;
    const x = Math.cos(a);
    const y = Math.sin(a);
    let c = WHITE;
    if (y < -0.35) c = BELLY;
    else if (y > 0.18 && y < 0.36) c = WIN;
    else if (y > -0.12 && y < 0.02) c = CORAL;
    else if (y >= 0.02 && y < 0.1) c = CYAN;
    out.push({ x, y, c });
  }
  return out;
}

/** flat slab from 4 corners (x, z) at heights y (per corner) and thickness t */
function slab(b, cs, ys, t, color) {
  b.setColor(color);
  // orientation: corners must give an upward normal for the top face
  const cr = (cs[1].z - cs[0].z) * (cs[3].x - cs[0].x) - (cs[1].x - cs[0].x) * (cs[3].z - cs[0].z);
  const c = cr >= 0 ? cs : [cs[0], cs[3], cs[2], cs[1]];
  const y = cr >= 0 ? ys : [ys[0], ys[3], ys[2], ys[1]];
  const h = t / 2;
  const T = (i) => [c[i].x, y[i] + h * (c[i].th || 1), c[i].z];
  const B = (i) => [c[i].x, y[i] - h * (c[i].th || 1), c[i].z];
  const q = (p0, p1, p2, p3) => b.quad(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], 0.2);
  q(T(0), T(1), T(2), T(3));
  q(B(3), B(2), B(1), B(0));
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    q(B(j), T(j), T(i), B(i));
  }
}

function buildBody() {
  const b = new GeoBuilder();
  const L = LINER;
  const prof = ringProfile(20);
  // fuselage stations: z, scale x, scale y, y offset
  const st = [
    [19.0, 0.04, 0.04, -0.55],
    [18.6, 0.3, 0.26, -0.5],
    [17.9, 0.55, 0.5, -0.36],
    [16.8, 0.78, 0.74, -0.2],
    [15.2, 0.94, 0.92, -0.06],
    [13.5, 1, 1, 0],
    [-9.5, 1, 1, 0],
    [-12.5, 0.9, 0.86, 0.25],
    [-15.5, 0.66, 0.6, 0.62],
    [-17.8, 0.4, 0.36, 0.95],
    [-19.0, 0.18, 0.2, 1.15],
  ];
  const frames = st.map((s) => ({ x: 0, y: L.CY, z: s[0], rx: 1, rz: 0, xs: s[1] * L.R, ys: s[2] * L.R, yo: s[3] }));
  b.sweep(prof, frames, { closed: true });
  // cockpit windscreen (dark band on the nose)
  b.setColor(WIN);
  for (const side of [-1, 1]) {
    const P = [
      [side * 0.25, L.CY + 1.05, 17.0],
      [side * 1.25, L.CY + 0.72, 16.55],
      [side * 1.42, L.CY + 0.32, 16.2],
      [side * 0.25, L.CY + 0.62, 17.55],
    ];
    if (side > 0) P.reverse();
    b.quad(...P[0], ...P[1], ...P[2], ...P[3], 1);
  }
  b.cap(prof, frames[frames.length - 1], -1);
  // wings (swept, dihedral), two pieces each side
  const wy = L.WING_Y;
  for (const side of [1, -1]) {
    const root = { x: side * 1.4, z: L.WING_Z + 3.4 };
    const rootT = { x: side * 1.4, z: L.WING_Z - 4.6 };
    const mid = { x: side * 7.2, z: L.WING_Z - 0.2 };
    const midT = { x: side * 7.2, z: L.WING_Z - 4.9 };
    const tip = { x: side * 16.8, z: L.WING_Z - 6.4 };
    const tipT = { x: side * 16.8, z: L.WING_Z - 8.3 };
    const dih = (x) => wy + Math.abs(x) * 0.075;
    slab(b, [rootT, root, mid, midT], [dih(rootT.x), dih(root.x), dih(mid.x), dih(midT.x)], 0.5, WHITE);
    slab(b, [midT, mid, tip, tipT], [dih(midT.x), dih(mid.x), dih(tip.x), dih(tipT.x)], 0.3, WHITE);
    // winglet
    b.setColor(CORAL);
    b.box(side * 16.95, dih(16.8) + 0.95, L.WING_Z - 7.6, 0.12, 1.9, 1.5, { pitch: 0.15 });
    // engine nacelle under the wing
    const ex = side * 5.6;
    const ey = wy - 0.95;
    const ez = L.WING_Z + 2.2;
    const nac = [];
    for (let k = 0; k < 14; k++) {
      const a = -Math.PI / 2 - (k / 14) * Math.PI * 2;
      nac.push({ x: Math.cos(a), y: Math.sin(a), c: ENG });
    }
    const nf = [
      [ez + 2.4, 0.86],
      [ez + 2.0, 1.0],
      [ez - 0.8, 0.98],
      [ez - 2.0, 0.72],
      [ez - 2.6, 0.45],
    ].map((s) => ({ x: ex, y: ey, z: s[0], rx: 1, rz: 0, xs: s[1], ys: s[1], yo: 0 }));
    b.sweep(nac, nf, { closed: true });
    b.setColor(DARK);
    b.cap(nac, { x: ex, y: ey, z: ez + 2.35, rx: 1, rz: 0, xs: 0.8, ys: 0.8 }, 1);
    b.cap(nac, nf[nf.length - 1], -1);
    // pylon
    b.setColor(GREYW);
    b.box(ex, ey + 0.85, ez - 0.4, 0.22, 0.8, 3.4);
    // horizontal stabiliser
    const hr = { x: side * 0.8, z: -14.3 };
    const hrT = { x: side * 0.8, z: -17.6 };
    const ht = { x: side * 6.6, z: -17.4 };
    const htT = { x: side * 6.6, z: -18.9 };
    slab(b, [hrT, hr, ht, htT], [L.CY + 0.75, L.CY + 0.75, L.CY + 1.15, L.CY + 1.15], 0.22, WHITE);
  }
  // fin (coral with a cyan stripe)
  const finPts = (z0, z1, zt0, zt1, y0, y1) => ({ z0, z1, zt0, zt1, y0, y1 });
  const fin = finPts(-11.6, -18.2, -16.6, -19.4, L.CY + 1.2, L.FIN_TOP);
  b.setColor(CORAL);
  for (const side of [1, -1]) {
    const x = side * 0.16;
    const q = side > 0 ? [fin.z0, fin.z1, fin.zt1, fin.zt0] : [fin.z1, fin.z0, fin.zt0, fin.zt1];
    const ys = side > 0 ? [fin.y0, fin.y0, fin.y1, fin.y1] : [fin.y0, fin.y0, fin.y1, fin.y1];
    b.quad(x, ys[0], q[0], x, ys[1], q[1], x, ys[2], q[2], x, ys[3], q[3], 0.2);
  }
  b.quad(-0.16, fin.y1, fin.zt0, 0.16, fin.y1, fin.zt0, 0.16, fin.y1, fin.zt1, -0.16, fin.y1, fin.zt1, 0.2);
  b.quad(-0.16, fin.y0, fin.z0, 0.16, fin.y0, fin.z0, 0.16, fin.y1, fin.zt0, -0.16, fin.y1, fin.zt0, 0.2);
  b.setColor(CYAN);
  const sy = fin.y0 + (fin.y1 - fin.y0) * 0.55;
  const lerp = (a, c, t) => a + (c - a) * t;
  for (const side of [1, -1]) {
    const x = side * 0.17;
    const z0 = lerp(fin.z0, fin.zt0, 0.55);
    const z1 = lerp(fin.z1, fin.zt1, 0.55);
    const z2 = lerp(fin.z1, fin.zt1, 0.72);
    const z3 = lerp(fin.z0, fin.zt0, 0.72);
    const y2 = fin.y0 + (fin.y1 - fin.y0) * 0.72;
    if (side > 0) b.quad(x, sy, z0, x, sy, z1, x, y2, z2, x, y2, z3, 0.2);
    else b.quad(x, sy, z1, x, sy, z0, x, y2, z3, x, y2, z2, 0.2);
  }
  // doors (outlines as darker patches) and belly fairing
  b.setColor(GREYW);
  for (const side of [1, -1]) {
    for (const z of [14.2, -10.6]) {
      const x = side * (L.R + 0.012);
      if (side < 0) b.quad(x, L.CY - 0.9, z - 0.5, x, L.CY - 0.9, z + 0.5, x, L.CY + 0.9, z + 0.5, x, L.CY + 0.9, z - 0.5, 1);
      else b.quad(x, L.CY - 0.9, z + 0.5, x, L.CY - 0.9, z - 0.5, x, L.CY + 0.9, z - 0.5, x, L.CY + 0.9, z + 0.5, 1);
    }
  }
  b.setColor(BELLY);
  b.box(0, L.CY - L.R + 0.25, L.WING_Z - 0.6, 2.6, 0.6, 9.5);
  return b.build(true);
}

function buildGear() {
  const b = new GeoBuilder();
  b.setColor(0x9aa1aa);
  // nose gear
  b.box(0, 1.25, 15.0, 0.22, 2.3, 0.22);
  b.setColor(DARK);
  b.box(0, 0.45, 15.0, 0.7, 0.9, 0.9);
  // main gear (two legs, four wheels each)
  for (const side of [1, -1]) {
    b.setColor(0x9aa1aa);
    b.box(side * 2.9, 1.3, 0.2, 0.3, 2.3, 0.3);
    b.setColor(DARK);
    b.box(side * 2.9, 0.55, 0.2, 1.1, 1.1, 2.4);
  }
  return b.build(true);
}

function getKit() {
  if (kit) return kit;
  const body = buildBody();
  const gear = buildGear();
  body.userData.shared = true;
  gear.userData.shared = true;
  kit = { body, gear };
  return kit;
}

/** model-space anchors for the navigation lights */
export const LINER_LIGHTS = {
  wingL: [16.9, LINER.WING_Y + 16.8 * 0.075 + 0.1, LINER.WING_Z - 7.9],
  wingR: [-16.9, LINER.WING_Y + 16.8 * 0.075 + 0.1, LINER.WING_Z - 7.9],
  tail: [0, LINER.CY + 1.25, -19.2],
  beaconTop: [0, LINER.CY + LINER.R + 0.15, 0.5],
  beaconLow: [0, LINER.CY - LINER.R - 0.15, 4.0],
  landing: [0, LINER.CY - 1.1, 15.4],
};

export function createAirliner(G) {
  const k = getKit();
  const mat = ownedStd({ vertexColors: true, roughness: 0.42, metalness: 0.15, side: THREE.DoubleSide });
  const group = new THREE.Group();
  group.name = 'airliner';
  const body = new THREE.Mesh(k.body, mat);
  body.castShadow = true;
  body.receiveShadow = false;
  group.add(body);
  const gearMat = ownedStd({ vertexColors: true, roughness: 0.6 });
  const gear = new THREE.Mesh(k.gear, gearMat);
  gear.castShadow = true;
  group.add(gear);
  const m = {
    group,
    body,
    gear,
    gearPos: 1,
    setGear(v) {
      const g = Math.max(0, Math.min(1, v));
      m.gearPos = g;
      gear.visible = g > 0.02;
      gear.scale.set(1, Math.max(0.05, g), 1);
      gear.position.y = (1 - g) * 1.7;
    },
    setBurnt(on) {
      mat.color.setHex(on ? 0x2a2622 : 0xffffff);
      mat.roughness = on ? 0.95 : 0.42;
    },
    dispose() {
      if (group.parent) group.parent.remove(group);
      mat.dispose();
      gearMat.dispose();
    },
  };
  return m;
}

export function disposeAirlinerKit() {
  if (!kit) return;
  kit.body.dispose();
  kit.gear.dispose();
  kit = null;
}
