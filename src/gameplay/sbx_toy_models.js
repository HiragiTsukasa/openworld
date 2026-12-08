// MUGEN CITY — procedural toy models (module `sandbox`): human cannon, fireworks battery, dance
// floor (instanced HDR tiles), soccer goal + ball, basketball hoop + ball, giant bowling pins +
// ball, wrecking-ball crane, rope segments. Geometry is merged per part and cached for the session;
// materials are shared. Every builder returns {group, ...named parts}; dimensions in metres.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

function canvasTex(w, h, draw, rep) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (rep) t.repeat.set(rep[0], rep[1]);
  t.anisotropy = 4;
  return t;
}

/** place(geo, x, y, z, rx, ry, rz, sx, sy, sz) → transformed clone (non-indexed geometries are indexed later) */
function place(geo, x, y, z, rx, ry, rz, sx, sy, sz) {
  const g = geo.clone();
  _e.set(rx || 0, ry || 0, rz || 0);
  _q.setFromEuler(_e);
  _p.set(x || 0, y || 0, z || 0);
  _s.set(sx || 1, sy || sx || 1, sz || sx || 1);
  _m.compose(_p, _q, _s);
  g.applyMatrix4(_m);
  return g;
}
function merge(list) {
  const g = mergeGeometries(list, false);
  for (const x of list) x.dispose();
  g.computeBoundingSphere();
  return g;
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 14, 1);
const CYL8 = new THREE.CylinderGeometry(1, 1, 1, 8, 1);

let MT = null;
/** shared toy materials */
export function toyMats() {
  if (MT) return MT;
  const stars = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#e8304f';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffd23f';
    for (let i = 0; i < 3; i++) g.fillRect(0, h * (0.12 + i * 0.32), w, h * 0.07);
    g.fillStyle = '#fff6df';
    for (let i = 0; i < 8; i++) {
      const cx = (i + 0.5) * (w / 8);
      const cy = i % 2 ? h * 0.33 : h * 0.66;
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        const r = k % 2 ? 5 : 12;
        g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g.fill();
    }
  });
  const net = canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#f4f4f4';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(w, h);
    g.moveTo(w, 0);
    g.lineTo(0, h);
    g.stroke();
  }, [10, 4]);
  const board = canvasTex(256, 160, (g, w, h) => {
    g.fillStyle = '#f7f7f4';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ff3d71';
    g.lineWidth = 8;
    g.strokeRect(6, 6, w - 12, h - 12);
    g.strokeRect(w * 0.36, h * 0.42, w * 0.28, h * 0.4);
    g.fillStyle = '#2de2e6';
    g.font = 'bold 22px sans-serif';
    g.fillText('MUGEN', 14, 34);
  });
  const soccer = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#f8f8f6';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#16171c';
    const pent = (cx, cy, r) => {
      g.beginPath();
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
        g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g.fill();
    };
    for (let i = 0; i < 6; i++) {
      pent((i + 0.25) * (w / 6), h * 0.28, 11);
      pent((i + 0.75) * (w / 6), h * 0.72, 11);
    }
    pent(w / 2, 4, 30);
    pent(w / 2, h - 4, 30);
  });
  const basket = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#f07a24';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2a1206';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, h / 2);
    g.lineTo(w, h / 2);
    for (const x of [w * 0.25, w * 0.75]) {
      g.moveTo(x, 0);
      g.lineTo(x, h);
    }
    g.stroke();
    g.beginPath();
    g.ellipse(w * 0.5, h / 2, w * 0.14, h * 0.5, 0, 0, Math.PI * 2);
    g.stroke();
  });
  const pin = canvasTex(32, 256, (g, w, h) => {
    g.fillStyle = '#fbfaf6';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#e8304f';
    g.fillRect(0, h * 0.62, w, h * 0.035);
    g.fillRect(0, h * 0.68, w, h * 0.035);
  });
  const crate = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#8a5a32';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 ? '#7a4d29' : '#946238';
      g.fillRect(0, (i * h) / 4 + 2, w, h / 4 - 4);
    }
    g.fillStyle = '#ffd23f';
    g.font = 'bold 34px sans-serif';
    g.fillText('花火', 30, 78);
  });
  const lane = canvasTex(128, 512, (g, w, h) => {
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? '#d9a868' : '#e3b577';
      g.fillRect((i * w) / 8, 0, w / 8 + 1, h);
      g.fillStyle = 'rgba(90,50,20,0.25)';
      g.fillRect((i * w) / 8, 0, 1, h);
    }
    g.fillStyle = '#e8304f';
    for (let k = 0; k < 5; k++) {
      const x = w * (0.18 + k * 0.16);
      const y = h * 0.18 + Math.abs(k - 2) * 14;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 5, y + 18);
      g.lineTo(x + 5, y + 18);
      g.fill();
    }
    for (let k = 0; k < 7; k++) {
      g.beginPath();
      g.arc(w * (0.12 + k * 0.127), h * 0.86, 3, 0, Math.PI * 2);
      g.fill();
    }
  });
  const S = (o) => new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.5, metalness: 0.1 }, o));
  MT = {
    barrel: S({ map: stars, roughness: 0.35, metalness: 0.3 }),
    gold: S({ color: 0xf2c44a, roughness: 0.3, metalness: 0.85 }),
    wood: S({ color: 0x8a5a32, roughness: 0.8 }),
    lane: S({ map: lane, roughness: 0.18, metalness: 0.05 }),
    dark: S({ color: 0x1b1d24, roughness: 0.6, metalness: 0.4 }),
    red: S({ color: 0xe8304f, roughness: 0.45 }),
    white: S({ color: 0xf6f6f2, roughness: 0.45 }),
    steel: S({ color: 0xb9c0c9, roughness: 0.35, metalness: 0.8 }),
    yellow: S({ color: 0xffc21f, roughness: 0.5, metalness: 0.3 }),
    net: new THREE.MeshStandardMaterial({ map: net, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.8, depthWrite: false }),
    board: S({ map: board, roughness: 0.35 }),
    soccer: S({ map: soccer, roughness: 0.45 }),
    basket: S({ map: basket, roughness: 0.65 }),
    pin: S({ map: pin, roughness: 0.25 }),
    bowl: S({ color: 0x5a2bd6, roughness: 0.12, metalness: 0.2, emissive: 0x1a0640, emissiveIntensity: 0.4 }),
    crate: S({ map: crate, roughness: 0.8 }),
    tubes: [0xff3d71, 0x2de2e6, 0xffd23f, 0xb48cff].map((c) => S({ color: c, roughness: 0.6 })),
    tile: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    speaker: S({ color: 0x101116, roughness: 0.55, metalness: 0.3 }),
    cone: S({ color: 0x2a2c33, roughness: 0.9 }),
    rope: S({ color: 0xd9b46a, roughness: 0.85 }),
    cable: S({ color: 0x2a2b30, roughness: 0.5, metalness: 0.6 }),
    iron: S({ color: 0x3a3d44, roughness: 0.35, metalness: 0.9 }),
    lattice: S({ color: 0xffb21f, roughness: 0.5, metalness: 0.4 }),
  };
  return MT;
}

const cache = {};
function once(key, fn) {
  if (!cache[key]) cache[key] = fn();
  return cache[key];
}
function mesh(geo, mat, shadow) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow !== false;
  m.receiveShadow = true;
  return m;
}

// ---- human cannon -----------------------------------------------------------------------------------

/** cannonModel() → {group, pivot (barrel elevation, rotation.x), muzzle (Object3D at the barrel tip)} */
export function cannonModel() {
  const M = toyMats();
  const G1 = once('cannonCarriage', () => {
    const parts = [];
    parts.push(place(BOX, 0, 0.75, -0.2, 0, 0, 0, 1.1, 0.35, 2.2));
    parts.push(place(BOX, 0, 0.32, -1.3, 0.5, 0, 0, 0.5, 0.18, 0.9));
    return merge(parts);
  });
  const W = once('cannonWheel', () => {
    const parts = [];
    const torus = new THREE.TorusGeometry(0.62, 0.07, 8, 24);
    parts.push(place(torus, 0, 0, 0, 0, Math.PI / 2, 0));
    torus.dispose();
    for (let k = 0; k < 6; k++) parts.push(place(CYL8, 0, 0, 0, (k / 6) * Math.PI, 0, 0, 0.035, 1.22, 0.035));
    parts.push(place(CYL, 0, 0, 0, 0, 0, Math.PI / 2, 0.14, 0.2, 0.14));
    return merge(parts);
  });
  const B = once('cannonBarrel', () => {
    const g = new THREE.CylinderGeometry(0.42, 0.55, 3.4, 20, 1, true);
    g.translate(0, 1.5, 0);
    return g;
  });
  const R = once('cannonRings', () => {
    const parts = [];
    const torus = new THREE.TorusGeometry(0.47, 0.07, 8, 20);
    for (const y of [0.0, 1.4, 3.15]) parts.push(place(torus, 0, y, 0, Math.PI / 2, 0, 0, 1 + (3.2 - y) * 0.04));
    torus.dispose();
    parts.push(place(new THREE.SphereGeometry(0.58, 16, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0, -0.2, 0));
    return merge(parts);
  });
  const group = new THREE.Group();
  group.add(mesh(G1, M.wood));
  for (const sx of [-1, 1]) {
    const w = mesh(W, M.gold);
    w.position.set(sx * 0.72, 0.68, 0.1);
    group.add(w);
  }
  const pivot = new THREE.Group();
  pivot.position.set(0, 1.05, 0.2);
  pivot.rotation.x = 0.85;
  const barrel = mesh(B, M.barrel);
  barrel.material.side = THREE.DoubleSide;
  pivot.add(barrel);
  pivot.add(mesh(R, M.gold));
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 3.3, 0);
  pivot.add(muzzle);
  group.add(pivot);
  return { group, pivot, muzzle };
}

// ---- fireworks battery --------------------------------------------------------------------------------

/** fireworksModel() → {group, tubes: [Vector3 local mouths]} */
export function fireworksModel() {
  const M = toyMats();
  const group = new THREE.Group();
  const crate = mesh(once('fwCrate', () => place(BOX, 0, 0.35, 0, 0, 0, 0, 1.5, 0.7, 1.5)), M.crate);
  group.add(crate);
  const tubeGeo = once('fwTube', () => new THREE.CylinderGeometry(0.15, 0.15, 0.7, 12, 1));
  const tubes = [];
  for (let i = 0; i < 3; i++) {
    for (let k = 0; k < 3; k++) {
      const t = mesh(tubeGeo, M.tubes[(i * 3 + k) % 4]);
      const x = (i - 1) * 0.42;
      const z = (k - 1) * 0.42;
      t.position.set(x, 1.0, z);
      group.add(t);
      tubes.push(new THREE.Vector3(x, 1.38, z));
    }
  }
  return { group, tubes };
}

// ---- dance floor ------------------------------------------------------------------------------------

/** danceFloorModel(n) → {group, tiles (InstancedMesh n×n, HDR instance colours), size} */
export function danceFloorModel(n) {
  const M = toyMats();
  const N = n || 6;
  const T = 1.1;
  const size = N * T;
  const group = new THREE.Group();
  const base = mesh(once('dfBase' + N, () => place(BOX, 0, 0.06, 0, 0, 0, 0, size + 0.3, 0.12, size + 0.3)), M.dark);
  group.add(base);
  const tiles = new THREE.InstancedMesh(once('dfTile', () => place(BOX, 0, 0, 0, 0, 0, 0, T - 0.06, 0.05, T - 0.06)), M.tile, N * N);
  const c = new THREE.Color(0.3, 0.3, 0.3);
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < N; k++) {
      _m.makeTranslation((i - (N - 1) / 2) * T, 0.14, (k - (N - 1) / 2) * T);
      tiles.setMatrixAt(i * N + k, _m);
      tiles.setColorAt(i * N + k, c);
    }
  }
  tiles.receiveShadow = true;
  group.add(tiles);
  // speaker stacks
  const spk = once('dfSpeaker', () => {
    const parts = [place(BOX, 0, 0.8, 0, 0, 0, 0, 0.9, 1.6, 0.8)];
    return merge(parts);
  });
  const cone = once('dfCone', () => {
    const parts = [];
    for (const y of [0.45, 1.15]) parts.push(place(CYL, 0, y, 0.41, Math.PI / 2, 0, 0, 0.3, 0.04, 0.3));
    return merge(parts);
  });
  for (const sx of [-1, 1]) {
    const s = mesh(spk, M.speaker);
    s.position.set(sx * (size / 2 + 0.7), 0, -size / 2 + 0.4);
    group.add(s);
    const cn = mesh(cone, M.cone, false);
    cn.position.copy(s.position);
    group.add(cn);
  }
  // mirror ball on a truss
  const truss = mesh(once('dfTruss', () => merge([place(CYL8, -size / 2 - 0.7, 1.6 + 1.6, -size / 2 + 0.4, 0, 0, 0, 0.05, 3.2, 0.05), place(CYL8, 0, 4.8, -size / 2 + 0.4, 0, 0, Math.PI / 2, 0.05, size + 1.4, 0.05), place(CYL8, size / 2 + 0.7, 1.6 + 1.6, -size / 2 + 0.4, 0, 0, 0, 0.05, 3.2, 0.05)])), M.steel);
  group.add(truss);
  const ball = mesh(once('dfBall', () => new THREE.IcosahedronGeometry(0.42, 1)), new THREE.MeshStandardMaterial({ color: 0xdfe6ff, roughness: 0.08, metalness: 1, flatShading: true }));
  ball.position.set(0, 4.3, -size / 2 + 0.4);
  group.add(ball);
  return { group, tiles, size, ball, n: N };
}

// ---- soccer -------------------------------------------------------------------------------------------

export const GOAL = { w: 5, h: 2.2, d: 1.6 };

/** goalModel() → {group} — opening faces +z (local), frame at z = 0, net behind (−z) */
export function goalModel() {
  const M = toyMats();
  const { w, h, d } = GOAL;
  const frame = once('goalFrame', () => {
    const r = 0.06;
    const parts = [];
    for (const sx of [-1, 1]) {
      parts.push(place(CYL, sx * w / 2, h / 2, 0, 0, 0, 0, r, h, r));
      parts.push(place(CYL, sx * w / 2, 0.03, -d / 2, Math.PI / 2, 0, 0, 0.03, d, 0.03));
      const len = Math.hypot(h, d);
      parts.push(place(CYL, sx * w / 2, h / 2, -d / 2, Math.atan2(d, h), 0, 0, 0.03, len, 0.03));
    }
    parts.push(place(CYL, 0, h, 0, 0, 0, Math.PI / 2, r, w + r * 2, r));
    parts.push(place(CYL, 0, 0.03, -d, 0, 0, Math.PI / 2, 0.03, w, 0.03));
    return merge(parts);
  });
  const net = once('goalNet', () => {
    const parts = [];
    const back = new THREE.PlaneGeometry(1, 1);
    const len = Math.hypot(h, d);
    parts.push(place(back, 0, h / 2, -d / 2, Math.atan2(d, h), 0, 0, w, len, 1));
    for (const sx of [-1, 1]) {
      const tri = new THREE.BufferGeometry();
      const x = sx * w / 2;
      tri.setAttribute('position', new THREE.Float32BufferAttribute([x, 0, 0, x, h, 0, x, 0, -d], 3));
      tri.setAttribute('normal', new THREE.Float32BufferAttribute([sx, 0, 0, sx, 0, 0, sx, 0, 0], 3));
      tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, h / 2, d / 2, 0], 2));
      tri.setIndex([0, 1, 2]);
      parts.push(tri);
    }
    back.dispose();
    return merge(parts);
  });
  const group = new THREE.Group();
  group.add(mesh(frame, M.white));
  group.add(mesh(net, M.net, false));
  return { group };
}

/** ballModel(kind) → Mesh ('soccer' r 0.3, 'basket' r 0.16, 'bowl' r 0.32) */
export function ballModel(kind) {
  const M = toyMats();
  const r = kind === 'basket' ? 0.16 : kind === 'bowl' ? 0.32 : 0.3;
  const geo = once('ball' + kind, () => new THREE.SphereGeometry(r, 22, 16));
  return mesh(geo, kind === 'basket' ? M.basket : kind === 'bowl' ? M.bowl : M.soccer);
}

// ---- basketball hoop ------------------------------------------------------------------------------------

export const HOOP = { rimY: 3.05, rimR: 0.26, rimZ: 0.62, boardZ: 0.28 };

/** hoopModel() → {group} — base at origin, the board faces +z, rim centre at (0, rimY, rimZ) */
export function hoopModel() {
  const M = toyMats();
  const { rimY, rimR, rimZ, boardZ } = HOOP;
  const pole = once('hoopPole', () => merge([
    place(CYL, 0, 1.75, -0.5, 0, 0, 0, 0.09, 3.5, 0.09),
    place(BOX, 0, 3.35, -0.12, 0, 0, 0, 0.12, 0.12, 0.8),
    place(BOX, 0, 0.12, -0.5, 0, 0, 0, 1.1, 0.24, 1.4),
  ]));
  const board = once('hoopBoard', () => place(BOX, 0, rimY + 0.38, boardZ, 0, 0, 0, 1.8, 1.05, 0.05));
  const rim = once('hoopRim', () => {
    const t = new THREE.TorusGeometry(rimR, 0.02, 6, 24);
    const g = merge([place(t, 0, rimY, rimZ, Math.PI / 2, 0, 0), place(BOX, 0, rimY, boardZ + 0.09, 0, 0, 0, 0.1, 0.04, 0.16)]);
    t.dispose();
    return g;
  });
  const net = once('hoopNet', () => {
    const g = new THREE.CylinderGeometry(rimR, rimR * 0.62, 0.42, 16, 1, true);
    g.translate(0, rimY - 0.21, rimZ);
    return g;
  });
  const group = new THREE.Group();
  group.add(mesh(pole, M.dark));
  group.add(mesh(board, M.board));
  group.add(mesh(rim, M.red));
  group.add(mesh(net, M.net, false));
  return { group };
}

// ---- bowling ---------------------------------------------------------------------------------------------

export const PIN = { h: 1.15, r: 0.2 };

/** pinModel() → Mesh (lathe, base at y = −h/2 so the body centre is the mesh origin) */
export function pinModel() {
  const M = toyMats();
  const geo = once('pin', () => {
    const k = PIN.h / 0.38;
    const prof = [[0, 0], [0.026, 0], [0.04, 0.02], [0.06, 0.09], [0.06, 0.14], [0.045, 0.2], [0.022, 0.25], [0.02, 0.28], [0.03, 0.32], [0.026, 0.36], [0.012, 0.38], [0, 0.381]];
    const pts = prof.map(([r, y]) => new THREE.Vector2(r * k, y * k - PIN.h / 2));
    const g = new THREE.LatheGeometry(pts, 20);
    g.computeVertexNormals();
    return g;
  });
  return mesh(geo, M.pin);
}

// ---- wrecking ball crane -----------------------------------------------------------------------------------

export const CRANE = { h: 14, jib: 10, ballR: 1.1 };

/** craneModel() → {group, tip (local Vector3 of the jib tip)} — mast at origin, jib along +z */
export function craneModel() {
  const M = toyMats();
  const { h, jib } = CRANE;
  const lattice = once('craneLattice', () => {
    const parts = [];
    const a = 0.7;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(place(BOX, sx * a, h / 2, sz * a, 0, 0, 0, 0.12, h, 0.12));
    for (let y = 1; y < h; y += 1.4) {
      for (const sz of [-1, 1]) {
        parts.push(place(BOX, 0, y, sz * a, 0, 0, 0.78, 0.07, 2.0, 0.07));
        parts.push(place(BOX, sz * a, y, 0, 0.78, 0, 0, 0.07, 2.0, 0.07));
      }
    }
    // jib + counter jib
    parts.push(place(BOX, 0, h + 0.35, jib / 2 - 1.5, 0, 0, 0, 0.6, 0.6, jib + 3));
    parts.push(place(BOX, 0, h + 1.6, 0, 0, 0, 0, 0.3, 2.6, 0.3));
    parts.push(place(BOX, 0, h + 0.9, jib / 2 - 0.5, -Math.atan2(1.3, jib / 2) * 0.5, 0, 0, 0.06, 0.06, jib + 1));
    return merge(parts);
  });
  const weight = once('craneWeight', () => merge([place(BOX, 0, h - 0.2, -3.6, 0, 0, 0, 1.6, 1.4, 1.4), place(BOX, 0, 0.4, 0, 0, 0, 0, 3.2, 0.8, 3.2), place(BOX, 0, h + 0.4, jib - 0.2, 0, 0, 0, 0.9, 0.9, 0.9)]));
  const cab = once('craneCab', () => place(BOX, 0.9, h - 0.9, 0.4, 0, 0, 0, 1.2, 1.4, 1.4));
  const group = new THREE.Group();
  group.add(mesh(lattice, M.lattice));
  group.add(mesh(weight, M.dark));
  group.add(mesh(cab, M.white));
  return { group, tip: new THREE.Vector3(0, h - 0.2, jib - 0.2) };
}

/** wreckingBallModel() → Mesh (ball r 1.1 with a hook ring on top) */
export function wreckingBallModel() {
  const M = toyMats();
  const geo = once('wball', () => {
    const t = new THREE.TorusGeometry(0.25, 0.08, 6, 14);
    const g = merge([new THREE.SphereGeometry(CRANE.ballR, 24, 16), place(t, 0, CRANE.ballR + 0.2, 0, 0, 0, 0)]);
    t.dispose();
    return g;
  });
  return mesh(geo, M.iron);
}

// ---- rope segments ---------------------------------------------------------------------------------------------

/** ropeMesh(maxSeg, kind) → InstancedMesh of unit cylinders (y-up, length 1) — caller sets matrices */
export function ropeMesh(maxSeg, kind) {
  const M = toyMats();
  const geo = once('ropeSeg', () => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    return g;
  });
  const im = new THREE.InstancedMesh(geo, kind === 'cable' ? M.cable : M.rope, maxSeg);
  im.count = 0;
  im.frustumCulled = false;
  im.castShadow = true;
  return im;
}
