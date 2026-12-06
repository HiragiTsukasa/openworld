// MUGEN CITY — transit: double-ended car ferry model (フェリーむげん, fictional). Built once.
// Model space: origin on the waterline at the centre, +Z = bow A (both ends are bows), +X left.
// The car deck is open at both ends under a passenger deck carried on side casings; hinged
// ramps at both ends (separate meshes, rotated by the simulation).
//
// createFerry() → {group, rampA (+z), rampB (-z), setRamp(end, angle), dispose()}

import * as THREE from 'three';
import { GeoBuilder, ownedStd } from './trf_geo.js';

export const FERRY = {
  LEN: 56,
  HALF: 28,
  BEAM: 6.4, // half beam
  DECK: 2.6, // car deck height above the waterline
  UPPER: 7.4, // passenger deck floor
  RAMP_L: 7.5,
  RAMP_W: 4.4, // half width
  CASING_Z: 12, // passenger deck half length
};

const HULL_W = 0xf4f5f7;
const HULL_D = 0x1d3a5c;
const CORAL = 0xff3d71;
const CYAN = 0x18b4bf;
const DECK = 0x80868c;
const WIN = 0x24303c;
const YEL = 0xf2c230;

let kit = null;

function hullGeo() {
  const b = new GeoBuilder();
  const F = FERRY;
  // cross-section (clockwise, x = left): keel → side → deck edge
  const half = [
    { x: 0, y: -2.4, c: HULL_D },
    { x: -4.2, y: -2.3, c: HULL_D },
    { x: -6.0, y: -1.4, c: HULL_D },
    { x: -6.4, y: -0.1, c: HULL_D },
    { x: -6.4, y: 0.25, c: HULL_W },
    { x: -6.4, y: 1.0, c: CORAL },
    { x: -6.4, y: 1.35, c: HULL_W },
    { x: -6.4, y: F.DECK + 1.2, c: HULL_W },
    { x: -6.0, y: F.DECK + 1.2, c: HULL_W },
    { x: -6.0, y: F.DECK, c: DECK },
  ];
  const mirror = (p) => p.map((q) => ({ x: -q.x, y: q.y, c: q.c })).reverse();
  const frames = [];
  const st = [
    [-F.HALF, 0.78, 0.6],
    [-F.HALF + 4, 0.94, 0.9],
    [-F.HALF + 10, 1, 1],
    [F.HALF - 10, 1, 1],
    [F.HALF - 4, 0.94, 0.9],
    [F.HALF, 0.78, 0.6],
  ];
  for (const s of st) frames.push({ x: 0, y: 0, z: s[0], rx: 1, rz: 0, xs: s[1], ys: 1, yo: 0 });
  b.sweep(half, frames, { closed: false });
  b.sweep(mirror(half), frames, { closed: false });
  // end transoms
  b.setColor(HULL_W);
  for (const end of [-1, 1]) {
    const z = end * F.HALF;
    const xs = 0.78 * 6.4;
    if (end > 0) b.quad(-xs, -1.5, z, xs, -1.5, z, xs, F.DECK, z, -xs, F.DECK, z, 0.3);
    else b.quad(xs, -1.5, z, -xs, -1.5, z, -xs, F.DECK, z, xs, F.DECK, z, 0.3);
  }
  // car deck with lane lines
  b.setColor(DECK);
  b.quad(-5.9, F.DECK + 0.01, -F.HALF + 0.4, -5.9, F.DECK + 0.01, F.HALF - 0.4, 5.9, F.DECK + 0.01, F.HALF - 0.4, 5.9, F.DECK + 0.01, -F.HALF + 0.4, 0.3);
  b.setColor(YEL);
  for (const x of [-2.9, 0, 2.9]) b.quad(x - 0.08, F.DECK + 0.03, -F.HALF + 2, x - 0.08, F.DECK + 0.03, F.HALF - 2, x + 0.08, F.DECK + 0.03, F.HALF - 2, x + 0.08, F.DECK + 0.03, -F.HALF + 2, 1);
  // side casings carrying the passenger deck
  const cz = F.CASING_Z;
  for (const side of [1, -1]) {
    b.setColor(HULL_W);
    b.box(side * 5.75, (F.DECK + F.UPPER) / 2, 0, 0.9, F.UPPER - F.DECK, cz * 2);
    b.setColor(WIN);
    b.box(side * 6.22, F.UPPER - 1.5, 0, 0.05, 0.9, cz * 2 - 3, { faces: side > 0 ? 'X' : 'x' });
  }
  // passenger deck + saloon
  b.setColor(HULL_W);
  b.box(0, F.UPPER + 0.15, 0, 12.8, 0.3, cz * 2 + 2);
  b.box(0, F.UPPER + 1.5, 0, 10.6, 2.4, cz * 2 - 4);
  b.setColor(WIN);
  b.box(0, F.UPPER + 1.7, 0, 10.7, 1.0, cz * 2 - 5, { faces: 'xXzZ' });
  b.setColor(CYAN);
  b.box(0, F.UPPER + 0.5, 0, 10.65, 0.25, cz * 2 - 3.9, { faces: 'xXzZ' });
  // wheelhouse (both ends look the same), mast, funnels
  b.setColor(HULL_W);
  b.box(0, F.UPPER + 3.8, 0, 8.4, 2.2, 6.0);
  b.setColor(WIN);
  b.box(0, F.UPPER + 4.1, 0, 8.5, 0.9, 6.1, { faces: 'xXzZ' });
  b.setColor(CORAL);
  for (const side of [1, -1]) b.cylinder(side * 3.4, F.UPPER + 2.7, -7.5, 0.9, 4.2, 10, true);
  b.setColor(CYAN);
  for (const side of [1, -1]) b.cylinder(side * 3.4, F.UPPER + 5.9, -7.5, 0.93, 0.5, 10, false);
  b.setColor(0xd8dce2);
  b.box(0, F.UPPER + 6.4, 0, 0.25, 3.4, 0.25);
  b.box(0, F.UPPER + 7.3, 0, 2.4, 0.15, 0.15);
  // railings on the passenger deck ends
  b.setColor(0xd8dce2);
  for (const end of [-1, 1]) b.box(0, F.UPPER + 0.85, end * (cz + 0.9), 12.6, 0.08, 0.08);
  return b.build(true);
}

function rampGeo() {
  const b = new GeoBuilder();
  const F = FERRY;
  // ramp in hinge space: hinge on the x axis at the origin, extending to +z
  b.setColor(0x6b7178);
  b.box(0, -0.12, F.RAMP_L / 2, F.RAMP_W * 2, 0.24, F.RAMP_L);
  b.setColor(YEL);
  for (const side of [1, -1]) b.box(side * (F.RAMP_W - 0.15), 0.05, F.RAMP_L / 2, 0.3, 0.1, F.RAMP_L - 0.2, { faces: 'yYxX' });
  return b.build(true);
}

export function createFerry() {
  if (!kit) {
    kit = { hull: hullGeo(), ramp: rampGeo() };
    kit.hull.userData.shared = true;
    kit.ramp.userData.shared = true;
  }
  const mat = ownedStd({ vertexColors: true, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
  const group = new THREE.Group();
  group.name = 'ferry';
  const hull = new THREE.Mesh(kit.hull, mat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(hull);
  const ramps = [];
  for (const end of [1, -1]) {
    const pivot = new THREE.Object3D();
    pivot.position.set(0, FERRY.DECK, end * FERRY.HALF);
    pivot.rotation.y = end > 0 ? 0 : Math.PI;
    const m = new THREE.Mesh(kit.ramp, mat);
    m.castShadow = true;
    pivot.add(m);
    group.add(pivot);
    ramps.push(pivot);
  }
  const f = {
    group,
    rampA: ramps[0],
    rampB: ramps[1],
    /** end +1 / -1, angle: 0 = level, + = raised (radians) */
    setRamp(end, angle) {
      const p = end > 0 ? ramps[0] : ramps[1];
      p.children[0].rotation.x = -angle;
    },
    dispose() {
      if (group.parent) group.parent.remove(group);
      mat.dispose();
    },
  };
  return f;
}

export function disposeFerryKit() {
  if (!kit) return;
  kit.hull.dispose();
  kit.ramp.dispose();
  kit = null;
}
