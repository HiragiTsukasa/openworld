// MUGEN CITY — monorail car model (ムゲン環状線, straddle-beam monorail). Built once per kind
// (cab / middle) and shared by every car. Car space: origin on the beam top centre, +Z forward,
// +X left, floor at y = FLOOR. Three draw calls per car (body + interior with vertex colours,
// glass, lamps / light panels) plus one instanced mesh per train for the sliding door leaves.

import * as THREE from 'three';
import { GeoBuilder, ownedStd } from './trf_geo.js';

export const CAR = {
  LEN: 13.6,
  GAP: 0.8,
  HALF_W: 1.45,
  FLOOR: 0.72,
  ROOF: 3.22,
  SKIRT: -1.0,
  DOOR_Z: [-3.3, 3.3],
  DOOR_W: 1.3,
  WIN_Y0: 1.32,
  WIN_Y1: 2.42,
};

const WHITE = 0xf2f4f6;
const CORAL = 0xff3d71;
const CYAN = 0x2de2e6;
const GREY = 0x3a3f47;
const DARK = 0x1c1f24;

let cache = null;

/** body cross-section (CCW, x = left) — lower part (below the windows) and upper part */
function lowerProfile() {
  return [
    { x: -0.6, y: 0.45, c: DARK },
    { x: -0.6, y: CAR.SKIRT, c: DARK },
    { x: -1.28, y: CAR.SKIRT, c: GREY },
    { x: -1.42, y: -0.62, c: GREY },
    { x: -1.46, y: 0.42, c: CYAN },
    { x: -1.46, y: 0.62, c: WHITE },
    { x: -1.46, y: 1.06, c: CORAL },
    { x: -1.46, y: 1.14, c: WHITE },
    { x: -1.455, y: CAR.WIN_Y0, c: WHITE },
  ];
}

function mirror(prof) {
  // right side (given) + left side mirrored, CCW
  const out = [];
  for (let i = prof.length - 1; i >= 0; i--) out.push({ x: -prof[i].x, y: prof[i].y, c: prof[i].c });
  return out;
}

function upperProfile() {
  return [
    { x: -1.43, y: CAR.WIN_Y1, c: WHITE },
    { x: -1.36, y: 2.75, c: WHITE },
    { x: -1.2, y: 3.02, c: WHITE },
    { x: -0.8, y: 3.17, c: WHITE },
    { x: 0, y: CAR.ROOF, c: WHITE },
  ];
}

function frame(z, xs, ys, yo) {
  return { x: 0, y: 0, z, rx: 1, rz: 0, xs: xs === undefined ? 1 : xs, ys: ys === undefined ? 1 : ys, yo: yo || 0 };
}

function buildBody(cab) {
  const L = CAR.LEN / 2;
  const b = new GeoBuilder();
  const zf = cab ? L - 1.7 : L;
  const zr = -L;
  const fr = [frame(zr), frame(zf)];
  // lower body: both sides as separate open strips (the beam slot stays open); the wall part
  // between the skirt and the windows leaves the doorways open
  const low = lowerProfile();
  const skirt = low.slice(0, 6);
  const wall = low.slice(5);
  b.sweep(skirt, fr, { closed: false });
  b.sweep(mirror(skirt), fr, { closed: false });
  let za = zr;
  const ranges = [];
  for (const dz of CAR.DOOR_Z) {
    ranges.push([za, dz - CAR.DOOR_W / 2]);
    za = dz + CAR.DOOR_W / 2;
  }
  ranges.push([za, zf]);
  for (const [a, c] of ranges) {
    const f2 = [frame(a), frame(c)];
    b.sweep(wall, f2, { closed: false });
    b.sweep(mirror(wall), f2, { closed: false });
  }
  // door sills
  b.setColor(0x9aa0a6);
  for (const dz of CAR.DOOR_Z) for (const side of [-1, 1]) b.box(side * 1.38, CAR.FLOOR - 0.02, dz, 0.18, 0.04, CAR.DOOR_W, { faces: 'Y' });
  b.setColor(WHITE);
  // floor slab (underside dark) between the skirts
  b.setColor(DARK);
  b.box(0, 0.45, (zf + zr) / 2, 1.2, 0.06, zf - zr, { faces: 'y' });
  // upper body (roof)
  const up = upperProfile();
  const upFull = up.concat(mirror(up).slice(1));
  b.sweep(upFull, fr, { closed: false });
  // window pillars + door frames between the window band
  b.setColor(WHITE);
  for (let side = -1; side <= 1; side += 2) {
    const x = side * 1.445;
    const pillars = [-L + 0.25, -4.6, -2.0, 2.0, 4.6, L - 0.25];
    for (const pz of pillars) {
      if (cab && pz > zf) continue;
      b.box(x, (CAR.WIN_Y0 + CAR.WIN_Y1) / 2, pz, 0.06, CAR.WIN_Y1 - CAR.WIN_Y0, 0.32);
    }
    // door frames (darker grey surround)
    b.setColor(GREY);
    for (const dz of CAR.DOOR_Z) {
      b.box(x, (0.5 + CAR.WIN_Y1) / 2 + 0.05, dz - CAR.DOOR_W / 2 - 0.05, 0.07, CAR.WIN_Y1 - 0.4, 0.1);
      b.box(x, (0.5 + CAR.WIN_Y1) / 2 + 0.05, dz + CAR.DOOR_W / 2 + 0.05, 0.07, CAR.WIN_Y1 - 0.4, 0.1);
    }
    b.setColor(WHITE);
  }
  // roof equipment
  b.setColor(0xc9ced4);
  b.box(0, CAR.ROOF + 0.12, 2.6, 1.4, 0.24, 2.4);
  b.box(0, CAR.ROOF + 0.08, -3.2, 1.1, 0.16, 1.6);
  // end walls
  b.setColor(WHITE);
  const endWall = (z, facing) => {
    // gangway opening |x| < 0.5, y < 2.3
    const t = 0.08;
    b.box(0.97, (CAR.FLOOR + CAR.ROOF) / 2, z, 0.95, CAR.ROOF - CAR.FLOOR, t);
    b.box(-0.97, (CAR.FLOOR + CAR.ROOF) / 2, z, 0.95, CAR.ROOF - CAR.FLOOR, t);
    b.box(0, (2.3 + CAR.ROOF) / 2, z, 1.0, CAR.ROOF - 2.3, t);
    b.setColor(DARK);
    // gangway bellows
    b.box(0, 1.5, z + facing * 0.22, 1.25, 1.75, 0.36, { faces: 'xXyY' });
    b.setColor(WHITE);
    b.box(0, -0.2, z, 2.6, 1.6, t);
  };
  endWall(zr, -1);
  if (!cab) endWall(L, 1);
  if (cab) {
    // nose: tapered lower body + raked windscreen frame
    const nose = [];
    const n = 6;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const z = zf + t * 1.7;
      const xs = 1 - t * t * 0.22;
      nose.push(frame(z, xs, 1 - t * t * 0.08, 0));
    }
    const lowN = lowerProfile().slice(2);
    b.sweep(lowN, nose, { closed: false });
    b.sweep(mirror(lowN), nose, { closed: false });
    // nose front panel (under the windscreen)
    const F = nose[n];
    b.setColor(WHITE);
    b.box(0, 0.35, F.z - 0.02, 2.2, 1.9, 0.08);
    b.setColor(CORAL);
    b.box(0, 1.06, F.z + 0.03, 2.0, 0.09, 0.04);
    b.setColor(CYAN);
    b.box(0, 0.5, F.z + 0.03, 2.1, 0.14, 0.04);
    // windscreen surround (top)
    b.setColor(WHITE);
    b.box(0, 2.98, zf + 0.55, 2.4, 0.42, 1.2, { pitch: -0.25 });
    b.box(1.2, 2.0, zf + 0.85, 0.12, 1.9, 1.7, { pitch: 0.0 });
    b.box(-1.2, 2.0, zf + 0.85, 0.12, 1.9, 1.7, { pitch: 0.0 });
    // cab back wall
    b.box(0, (CAR.FLOOR + CAR.ROOF) / 2, zf - 0.9, 2.8, CAR.ROOF - CAR.FLOOR, 0.06);
  }
  // ---- interior ----
  const zi0 = zr + 0.15;
  const zi1 = cab ? zf - 0.95 : L - 0.15;
  b.setColor(0x8a8f96); // floor
  b.box(0, CAR.FLOOR - 0.03, (zi0 + zi1) / 2, 2.8, 0.06, zi1 - zi0, { faces: 'Y' });
  b.setColor(0xe8eaec); // ceiling
  b.box(0, CAR.ROOF - 0.1, (zi0 + zi1) / 2, 2.6, 0.04, zi1 - zi0, { faces: 'y' });
  // inner wall below the windows (not across the doorways)
  b.setColor(0xd8dade);
  for (const [a0, c0] of ranges) {
    const a = Math.max(a0, zi0);
    const c = Math.min(c0, zi1);
    if (c - a < 0.1) continue;
    b.box(1.36, (CAR.FLOOR + CAR.WIN_Y0) / 2, (a + c) / 2, 0.04, CAR.WIN_Y0 - CAR.FLOOR, c - a, { faces: 'x' });
    b.box(-1.36, (CAR.FLOOR + CAR.WIN_Y0) / 2, (a + c) / 2, 0.04, CAR.WIN_Y0 - CAR.FLOOR, c - a, { faces: 'X' });
  }
  // long bench seats (coral / teal moquette) between the doors
  const benches = [
    [zi0 + 0.2, CAR.DOOR_Z[0] - 0.8],
    [CAR.DOOR_Z[0] + 0.8, CAR.DOOR_Z[1] - 0.8],
    [CAR.DOOR_Z[1] + 0.8, zi1 - 0.2],
  ];
  for (const [a, c] of benches) {
    if (c - a < 0.8) continue;
    for (let side = -1; side <= 1; side += 2) {
      b.setColor(0x2b6f78);
      b.box(side * 1.12, CAR.FLOOR + 0.42, (a + c) / 2, 0.5, 0.1, c - a);
      b.box(side * 1.33, CAR.FLOOR + 0.75, (a + c) / 2, 0.1, 0.55, c - a);
      b.setColor(0x9aa0a6);
      b.box(side * 1.12, CAR.FLOOR + 0.2, (a + c) / 2, 0.4, 0.36, c - a - 0.1);
    }
  }
  // grab poles + hand-rail bars
  b.setColor(0xc8ccd0);
  for (const dz of CAR.DOOR_Z) {
    for (let side = -1; side <= 1; side += 2) b.cylinder(side * 0.8, CAR.FLOOR, dz + 0.8, 0.025, CAR.ROOF - CAR.FLOOR - 0.1, 6, false);
  }
  for (let side = -1; side <= 1; side += 2) b.box(side * 0.78, 2.45, (zi0 + zi1) / 2, 0.04, 0.04, zi1 - zi0);
  // hanging ad cards
  for (let k = -2; k <= 2; k++) {
    b.setColor([0xffd23f, 0x2de2e6, 0xff3d71, 0xf4f4f2, 0x7cff6b][(k + 2) % 5]);
    b.box(0, 2.82, k * 2.4, 0.5, 0.36, 0.02);
  }
  const body = b.build(true);

  // ---- glass: window band both sides (doors carry their own) + windscreen ----
  const g = new GeoBuilder();
  for (let side = -1; side <= 1; side += 2) {
    const x = side * 1.448;
    let z0 = zr + 0.1;
    const segs = [];
    for (const dz of CAR.DOOR_Z) {
      segs.push([z0, dz - CAR.DOOR_W / 2 - 0.1]);
      z0 = dz + CAR.DOOR_W / 2 + 0.1;
    }
    segs.push([z0, cab ? zf - 0.05 : L - 0.1]);
    for (const [a, c] of segs) {
      if (side > 0) g.quad(x, CAR.WIN_Y0, a, x, CAR.WIN_Y0, c, x, CAR.WIN_Y1, c, x, CAR.WIN_Y1, a);
      else g.quad(x, CAR.WIN_Y0, c, x, CAR.WIN_Y0, a, x, CAR.WIN_Y1, a, x, CAR.WIN_Y1, c);
    }
  }
  if (cab) {
    // raked windscreen
    const zA = zf + 1.62;
    const zB = zf + 0.55;
    g.quad(-1.12, 1.18, zA, 1.12, 1.18, zA, 1.05, 2.82, zB, -1.05, 2.82, zB);
    // cab side windows
    g.quad(1.38, 1.3, zf + 0.15, 1.38, 1.3, zf + 1.4, 1.3, 2.6, zf + 0.75, 1.36, 2.6, zf + 0.15);
    g.quad(-1.38, 1.3, zf + 1.4, -1.38, 1.3, zf + 0.15, -1.36, 2.6, zf + 0.15, -1.3, 2.6, zf + 0.75);
  }
  const glass = g.build(false);

  // ---- lamps / light panels (emissive): ceiling light strips + head / tail lamps + destination ----
  const l = new GeoBuilder();
  l.setColor(0xfff6e8);
  l.box(0.45, CAR.ROOF - 0.13, (zi0 + zi1) / 2, 0.16, 0.03, zi1 - zi0 - 0.6, { faces: 'y' });
  l.box(-0.45, CAR.ROOF - 0.13, (zi0 + zi1) / 2, 0.16, 0.03, zi1 - zi0 - 0.6, { faces: 'y' });
  const lights = l.build(true);

  let head = null;
  if (cab) {
    const h = new GeoBuilder();
    const zF = zf + 1.72;
    h.box(0.82, 0.78, zF, 0.38, 0.13, 0.04);
    h.box(-0.82, 0.78, zF, 0.38, 0.13, 0.04);
    head = h.build(false);
    // destination board above the windscreen
    const d = new GeoBuilder();
    d.box(0, 2.98, zf + 0.92, 1.3, 0.2, 0.03, { pitch: -0.25 });
    const dest = d.build(false);
    return { body, glass, lights, head, dest };
  }
  return { body, glass, lights, head, dest: null };
}

/** shared geometries + materials (built on first use) */
export function railKit(G) {
  if (cache) return cache;
  const bodyMat = ownedStd({ vertexColors: true, roughness: 0.38, metalness: 0.15, side: THREE.DoubleSide });
  let glassMat;
  try {
    glassMat = G.materials && G.materials.glass ? G.materials.glass(0x203038, { opacity: 0.42 }) : null;
  } catch (_) {
    glassMat = null;
  }
  if (!glassMat) {
    glassMat = ownedStd({ color: 0x1a2630, transparent: true, opacity: 0.45, roughness: 0.05, metalness: 0.4, depthWrite: false });
  }
  const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3dc, emissiveIntensity: 1.6, roughness: 0.6, vertexColors: true });
  lightMat.userData.trfOwned = true;
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 4 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a1a, emissiveIntensity: 3 });
  const destMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffa53a, emissiveIntensity: 2.2 });
  const doorMat = ownedStd({ vertexColors: true, roughness: 0.4, metalness: 0.15 });
  cache = {
    cab: buildBody(true),
    mid: buildBody(false),
    mats: { body: bodyMat, glass: glassMat, light: lightMat, head: headMat, tail: tailMat, dest: destMat, door: doorMat },
    door: buildDoorLeaf(),
  };
  return cache;
}

function buildDoorLeaf() {
  // one leaf: 0.66 wide, floor to window top, with a window; x = 0 at its outer face
  const b = new GeoBuilder();
  b.setColor(0xe9ebee);
  const w = 0.64;
  const y0 = 0.55;
  const y1 = CAR.WIN_Y1 + 0.1;
  b.box(0, (y0 + 1.25) / 2, 0, 0.05, 1.25 - y0, w);
  b.box(0, (2.25 + y1) / 2, 0, 0.05, y1 - 2.25, w);
  b.box(0, 1.75, w / 2 - 0.06, 0.05, 1.0, 0.12);
  b.box(0, 1.75, -w / 2 + 0.06, 0.05, 1.0, 0.12);
  b.setColor(0x253038);
  b.box(0, 1.75, 0, 0.03, 1.0, w - 0.2);
  b.setColor(0xff3d71);
  b.box(0.028, 1.0, 0, 0.01, 0.06, w);
  return b.build(true);
}

/**
 * createCar(G, cab, reverse) → {group, meshes}. `reverse` turns a cab car to face backwards
 * (tail lamps lit instead of head lamps).
 */
export function createCar(G, cab, reverse) {
  const K = railKit(G);
  const set = cab ? K.cab : K.mid;
  const group = new THREE.Group();
  group.name = 'trf_monorail_car';
  const inner = new THREE.Group();
  if (reverse) inner.rotation.y = Math.PI;
  group.add(inner);
  const body = new THREE.Mesh(set.body, K.mats.body);
  body.castShadow = true;
  body.receiveShadow = true;
  inner.add(body);
  const glass = new THREE.Mesh(set.glass, K.mats.glass);
  glass.renderOrder = 2;
  inner.add(glass);
  const lights = new THREE.Mesh(set.lights, K.mats.light);
  inner.add(lights);
  if (set.head) inner.add(new THREE.Mesh(set.head, reverse ? K.mats.tail : K.mats.head));
  if (set.dest) inner.add(new THREE.Mesh(set.dest, K.mats.dest));
  return { group, lights };
}

/** instanced door leaves for a whole train (cars × 2 sides × 2 doors × 2 leaves) */
export function createDoorLeaves(G, nCars) {
  const K = railKit(G);
  const n = nCars * 8;
  const mesh = new THREE.InstancedMesh(K.door, K.mats.door, n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.name = 'trf_monorail_doors';
  return mesh;
}

export function disposeRailKit() {
  if (!cache) return;
  for (const k of ['cab', 'mid']) {
    const s = cache[k];
    for (const g of [s.body, s.glass, s.lights, s.head, s.dest]) if (g) g.dispose();
  }
  cache.door.dispose();
  for (const m of Object.values(cache.mats)) if (m && m.userData && m.userData.trfOwned) m.dispose();
  cache = null;
}
