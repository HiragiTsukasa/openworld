// MUGEN CITY — sandbox stunt pieces (module `sandbox`): procedural ramps, kicker, quarter pipe,
// loop, pipe, walls, blocks, bridge decks, pillars, boost / bounce pads, trampoline, the giant
// ball, skate park pieces (half pipe, fun box, grind rail) and the bouncy castle (ふわふわ城). Geometry is built once per kind (unit scale, shared materials) and instanced as meshes
// scaled by the piece's scale; colliders are generated per placed piece from the same vertex data
// (cuboid / convex hull / trimesh) multiplied by the scale.
//
//   PIECES[kind] = {id, name, icon, size:[w,h,d] (m), pad?, padTop? (pad surface height), dynamic?, mass?, group?}
//   pieceObject(kind) → THREE.Group (shared geometry; dispose with disposePieceObject)
//   pieceColliders(kind, s) → [{desc (RAPIER.ColliderDesc), x, y, z}] local offsets (scaled)
//   ghostMaterial, applyGhost(object3d), tickPieces(dt) (animated pad textures)

import * as THREE from 'three';
import { G } from '../core/game.js';

export const PIECES = {
  ramp: { id: 'ramp', name: 'ジャンプ台', icon: 'ramp', size: [5, 2.4, 9] },
  ramp_big: { id: 'ramp_big', name: '大ジャンプ台', icon: 'ramp', size: [8, 6, 18] },
  kicker: { id: 'kicker', name: 'キッカー', icon: 'ramp', size: [4, 1.6, 4] },
  quarter: { id: 'quarter', name: 'クォーターパイプ', icon: 'skate', size: [8, 5.2, 6.5] },
  loop: { id: 'loop', name: 'ループ', icon: 'loop', size: [13, 19, 26] },
  pipe: { id: 'pipe', name: 'パイプ', icon: 'pipe', size: [9, 9, 16] },
  wall: { id: 'wall', name: '壁', icon: 'wall', size: [8, 3, 0.6] },
  block: { id: 'block', name: 'ブロック', icon: 'block', size: [4, 4, 4] },
  bridge: { id: 'bridge', name: '橋げた', icon: 'bridge', size: [6, 0.6, 14] },
  pillar: { id: 'pillar', name: '柱', icon: 'block', size: [1.4, 6, 1.4] },
  boost_pad: { id: 'boost_pad', name: 'ブーストパッド', icon: 'boost_pad', size: [4, 0.14, 6], pad: 'boost' },
  bounce_pad: { id: 'bounce_pad', name: 'バウンドパッド', icon: 'bounce_pad', size: [3.4, 0.16, 3.4], pad: 'bounce' },
  trampoline: { id: 'trampoline', name: 'トランポリン', icon: 'trampoline', size: [4.4, 1, 4.4], pad: 'tramp' },
  ball: { id: 'ball', name: '巨大ボール', icon: 'ball', size: [4, 4, 4], dynamic: true, mass: 260 },
  halfpipe: { id: 'halfpipe', name: 'ハーフパイプ', icon: 'skate', size: [8, 3.6, 13.4], group: 'skate' },
  funbox: { id: 'funbox', name: 'ファンボックス', icon: 'ramp', size: [6, 1.2, 10], group: 'skate' },
  rail: { id: 'rail', name: 'グラインドレール', icon: 'pipe', size: [0.5, 0.9, 8], group: 'skate' },
  castle: { id: 'castle', name: 'ふわふわ城', icon: 'trampoline', size: [6, 4.4, 6], pad: 'tramp', padTop: 0.9, group: 'toy' },
};
export const PIECE_IDS = Object.keys(PIECES);

// ---- materials ----------------------------------------------------------------------------------

let M = null;

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  return t;
}

function texOf(key) {
  try {
    const t = G.textures && G.textures.get ? G.textures.get(key) : null;
    return t || null;
  } catch (_) {
    return null;
  }
}

function mats() {
  if (M) return M;
  const asphalt = texOf('asphalt');
  const concrete = texOf('concrete');
  const metal = texOf('metal_painted');
  const hazard = canvasTex(128, 32, (g, w, h) => {
    g.fillStyle = '#f5c400';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#161616';
    for (let x = -h; x < w + h; x += 32) {
      g.beginPath();
      g.moveTo(x, h);
      g.lineTo(x + 16, h);
      g.lineTo(x + 16 + h, 0);
      g.lineTo(x + h, 0);
      g.fill();
    }
  });
  // painted stunt panels: coral with a white stripe + grime
  const panel = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#e8365f';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f6f2ee';
    g.fillRect(0, h * 0.72, w, h * 0.08);
    g.fillStyle = '#20232c';
    g.fillRect(0, h * 0.84, w, h * 0.16);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = 'rgba(30,20,20,' + (Math.random() * 0.06).toFixed(3) + ')';
      g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 10, 1 + Math.random() * 3);
    }
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.font = 'bold 34px sans-serif';
    g.fillText('MUGEN', 18, h * 0.42);
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = 'bold 18px sans-serif';
    g.fillText('STUNT  PARK  無限', 20, h * 0.58);
  });
  const chevron = canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#06222a';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2de2e6';
    g.lineWidth = 16;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let y = 40; y < h; y += 86) {
      g.beginPath();
      g.moveTo(18, y + 34);
      g.lineTo(w / 2, y);
      g.lineTo(w - 18, y + 34);
      g.stroke();
    }
  });
  const rings = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#2a0610';
    g.fillRect(0, 0, w, h);
    for (let r = 118; r > 10; r -= 26) {
      g.strokeStyle = r % 52 === 14 ? '#ffd23f' : '#ff3d71';
      g.lineWidth = 9;
      g.beginPath();
      g.arc(w / 2, h / 2, r, 0, Math.PI * 2);
      g.stroke();
    }
  });
  const ballTex = canvasTex(256, 128, (g, w, h) => {
    const cols = ['#ff3d71', '#f6f2ee', '#2de2e6', '#ffd23f', '#f6f2ee', '#7b5cff'];
    for (let i = 0; i < 6; i++) {
      g.fillStyle = cols[i];
      g.fillRect((i * w) / 6, 0, w / 6 + 1, h);
    }
    g.fillStyle = '#f6f2ee';
    g.fillRect(0, 0, w, 10);
    g.fillRect(0, h - 10, w, 10);
  });
  const mat = new THREE.MeshBasicMaterial({ color: 0x111111 });
  M = {
    deck: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: asphalt ? 0x9a9aa0 : 0x3a3b40, map: asphalt, roughness: 0.88, metalness: 0.02 }),
    paint: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xffffff, map: panel, roughness: 0.42, metalness: 0.25 }),
    steel: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xc9ced6, map: metal, roughness: 0.35, metalness: 0.75 }),
    white: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xf1f0ec, roughness: 0.5, metalness: 0.1 }),
    hazard: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xffffff, map: hazard, roughness: 0.55, metalness: 0.05 }),
    concrete: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: concrete ? 0xd2d0cb : 0x9d9b96, map: concrete, roughness: 0.92 }),
    boost: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0x0d1418, map: chevron, emissive: 0xffffff, emissiveMap: chevron, emissiveIntensity: 2.4, roughness: 0.3, metalness: 0.3 }),
    bounce: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0x170408, map: rings, emissive: 0xffffff, emissiveMap: rings, emissiveIntensity: 2.0, roughness: 0.35 }),
    mat: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0x15161a, roughness: 0.75, metalness: 0.05 }),
    ball: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xffffff, map: ballTex, roughness: 0.3, metalness: 0.0 }),
    dark: mat,
    inflA: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xff4f7b, roughness: 0.32, metalness: 0.0 }),
    inflB: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xffd23f, roughness: 0.32, metalness: 0.0 }),
    inflC: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0x3ad6ff, roughness: 0.32, metalness: 0.0 }),
    inflD: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xa47bff, roughness: 0.32, metalness: 0.0 }),
    chevron,
  };
  return M;
}

/** translucent cyan ghost used by placement previews */
export const ghostMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, color: 0x2de2e6, transparent: true, opacity: 0.34, depthWrite: false });
export const ghostBadMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, color: 0xff3d71, transparent: true, opacity: 0.34, depthWrite: false });

/** applyGhost(obj, bad) — swaps every mesh material for the ghost material (originals kept for restoreGhost) */
export function applyGhost(obj, bad) {
  const m = bad ? ghostBadMaterial : ghostMaterial;
  obj.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh || o.isInstancedMesh) {
      if (o.userData._sbxMat === undefined) o.userData._sbxMat = o.material || null;
      o.material = m;
      o.castShadow = false;
      o.receiveShadow = false;
      o.renderOrder = 5;
    }
  });
  return obj;
}

/** restoreGhost(obj) — puts the original materials back (before the owner disposes the model) */
export function restoreGhost(obj) {
  obj.traverse((o) => {
    if (o.userData && o.userData._sbxMat !== undefined) {
      if (o.userData._sbxMat) o.material = o.userData._sbxMat;
      delete o.userData._sbxMat;
    }
  });
  return obj;
}

// ---- geometry helpers ---------------------------------------------------------------------------

/** builder that collects triangles per material group */
class GeoBuilder {
  constructor(groups) {
    this.pos = [];
    this.uv = [];
    this.idx = [];
    this.groups = [];
    for (let i = 0; i < groups; i++) this.groups.push([]);
    this.col = []; // collider triangles (positions, flat)
  }
  vert(x, y, z, u, v) {
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }
  /** quad a b c d (counter-clockwise seen from the front) into material group g */
  quad(g, a, b, c, d, collide) {
    this.groups[g].push(a, b, c, a, c, d);
    if (collide) this.colTri(a, b, c, a, c, d);
  }
  tri(g, a, b, c, collide) {
    this.groups[g].push(a, b, c);
    if (collide) this.colTri(a, b, c);
  }
  colTri(...ids) {
    for (const i of ids) this.col.push(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
  }
  /** axis-aligned box with per-face UVs in metres / 4 */
  box(g, cx, cy, cz, hx, hy, hz, collide, uvs = 0.25) {
    const P = [
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
      [1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1],
    ];
    const F = [[0, 1, 2, 3, hx, hy], [4, 5, 6, 7, hx, hy], [1, 4, 7, 2, hz, hy], [5, 0, 3, 6, hz, hy], [3, 2, 7, 6, hx, hz], [5, 4, 1, 0, hx, hz]];
    for (const f of F) {
      const ids = [];
      for (let k = 0; k < 4; k++) {
        const p = P[f[k]];
        const u = k === 1 || k === 2 ? f[4] * 2 * uvs : 0;
        const v = k >= 2 ? f[5] * 2 * uvs : 0;
        ids.push(this.vert(cx + p[0] * hx, cy + p[1] * hy, cz + p[2] * hz, u, v));
      }
      this.quad(g, ids[0], ids[1], ids[2], ids[3], collide);
    }
  }
  /** smooth-shaded tube from radius r (at cy) to r2 (at cy + h); r2 = 0 → cone; cap = top disc */
  cyl(g, cx, cy, cz, r, h, seg, r2, cap) {
    const n = seg || 14;
    const rt = r2 === undefined ? r : r2;
    const lo = [];
    const hi = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      lo.push(this.vert(cx + Math.sin(a) * r, cy, cz + Math.cos(a) * r, i / n, 0));
      hi.push(this.vert(cx + Math.sin(a) * rt, cy + h, cz + Math.cos(a) * rt, i / n, 1));
    }
    for (let i = 0; i < n; i++) this.quad(g, lo[i], lo[i + 1], hi[i + 1], hi[i], false);
    if (cap && rt > 0) {
      const c = this.vert(cx, cy + h, cz, 0.5, 0.5);
      const ring = [];
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        ring.push(this.vert(cx + Math.sin(a) * rt, cy + h, cz + Math.cos(a) * rt, 0.5 + Math.sin(a) * 0.5, 0.5 + Math.cos(a) * 0.5));
      }
      for (let i = 0; i < n; i++) this.tri(g, c, ring[i], ring[i + 1], false);
    }
  }
  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    const all = [];
    let start = 0;
    for (let g = 0; g < this.groups.length; g++) {
      const arr = this.groups[g];
      for (let i = 0; i < arr.length; i++) all.push(arr[i]);
      if (arr.length) geo.addGroup(start, arr.length, g);
      start += arr.length;
    }
    geo.setIndex(all);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

/** extrudes a 2D profile [(z, y)...] across the width (x ∈ ±w/2): top surface (deck), sides (paint), back/bottom (paint) */
function profileSolid(b, prof, w, deckCollide) {
  const hw = w / 2;
  let s = 0;
  const top = [];
  for (let i = 0; i < prof.length; i++) {
    if (i > 0) s += Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]);
    top.push([b.vert(-hw, prof[i][1], prof[i][0], 0, s / 4), b.vert(hw, prof[i][1], prof[i][0], w / 4, s / 4)]);
  }
  for (let i = 0; i < prof.length - 1; i++) b.quad(0, top[i][0], top[i][1], top[i + 1][1], top[i + 1][0], deckCollide);
  // sides: fan down to the ground
  for (const side of [-1, 1]) {
    const x = side * hw;
    for (let i = 0; i < prof.length - 1; i++) {
      const [z0, y0] = prof[i];
      const [z1, y1] = prof[i + 1];
      const a = b.vert(x, 0, z0, z0 / 8 + 0.5, 0);
      const c = b.vert(x, y0, z0, z0 / 8 + 0.5, y0 / 6);
      const d = b.vert(x, y1, z1, z1 / 8 + 0.5, y1 / 6);
      const e = b.vert(x, 0, z1, z1 / 8 + 0.5, 0);
      if (side > 0) b.quad(1, a, e, d, c, true);
      else b.quad(1, a, c, d, e, true);
    }
  }
  // back face (at the last profile point) down to the ground
  const [zb, yb] = prof[prof.length - 1];
  if (yb > 0.05) {
    const a = b.vert(-hw, 0, zb, 0, 0);
    const c = b.vert(hw, 0, zb, w / 4, 0);
    const d = b.vert(hw, yb, zb, w / 4, yb / 4);
    const e = b.vert(-hw, yb, zb, 0, yb / 4);
    b.quad(1, a, c, d, e, true);
  }
}

// ---- per-kind builders ---------------------------------------------------------------------------
// each returns {geo, mats:[...], col: {type:'box'|'hull'|'mesh'|'ball', ...}}

function buildRamp(L, W, H, curve, lip) {
  const b = new GeoBuilder(3);
  const prof = [];
  const n = curve ? 10 : 1;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = curve ? H * Math.pow(t, 1.6) : H * t;
    prof.push([-L / 2 + L * t, y]);
  }
  if (lip) prof.push([L / 2 + lip, H]);
  profileSolid(b, prof, W, true);
  // hazard edge along the lip
  const zl = prof[prof.length - 1][0];
  const yl = prof[prof.length - 1][1];
  b.box(2, 0, yl - 0.12, zl - 0.04, W / 2 + 0.02, 0.13, 0.06, false);
  return { geo: b.build(), mats: ['deck', 'paint', 'hazard'], col: { type: curve ? 'mesh' : 'hull', pts: b.col } };
}

function buildQuarter() {
  const R = 5;
  const W = 8;
  const b = new GeoBuilder(3);
  const prof = [[-3.25, 0]];
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * (Math.PI / 2);
    prof.push([-3.25 + R * Math.sin(a), R - R * Math.cos(a)]);
  }
  prof.push([-3.25 + R + 1.5, R]);
  for (const p of prof) p[0] = Math.min(p[0], 3.25);
  profileSolid(b, prof, W, true);
  b.box(2, 0, R + 0.08, 3.25 - 1.5, W / 2, 0.08, 0.06, false);
  return { geo: b.build(), mats: ['deck', 'paint', 'hazard'], col: { type: 'mesh', pts: b.col } };
}

function buildLoop() {
  const R = 8.5;
  const W = 5.6;
  const gap = W + 0.9;
  const b = new GeoBuilder(3);
  const SEG = 72;
  const lead = R * 0.9;
  // path samples: entry straight, loop, exit straight
  const P = [];
  const lateral = (a) => -gap / 2 + gap * (a / (Math.PI * 2));
  for (let i = 0; i <= 6; i++) P.push({ x: -gap / 2, y: 0, z: -lead + (lead * i) / 6, nx: 0, ny: 1, nz: 0 });
  for (let i = 1; i < SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    P.push({ x: lateral(a), y: R - R * Math.cos(a), z: R * Math.sin(a), nx: 0, ny: Math.cos(a), nz: -Math.sin(a) });
  }
  for (let i = 0; i <= 6; i++) P.push({ x: gap / 2, y: 0, z: (lead * i) / 6, nx: 0, ny: 1, nz: 0 });
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const rows = [];
  let s = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)];
    const c = P[Math.min(P.length - 1, i + 1)];
    T.set(c.x - a.x, c.y - a.y, c.z - a.z).normalize();
    N.set(P[i].nx, P[i].ny, P[i].nz);
    B.crossVectors(T, N).normalize();
    N.crossVectors(B, T).normalize();
    if (i > 0) s += Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y, P[i].z - P[i - 1].z);
    const p = P[i];
    const hw = W / 2;
    const th = 0.35;
    const rh = 0.75;
    const v = (x, y, z, u) => b.vert(x, y, z, u, s / 4);
    rows.push({
      tl: v(p.x - B.x * hw, p.y - B.y * hw, p.z - B.z * hw, 0),
      tr: v(p.x + B.x * hw, p.y + B.y * hw, p.z + B.z * hw, W / 4),
      bl: v(p.x - B.x * hw - N.x * th, p.y - B.y * hw - N.y * th, p.z - B.z * hw - N.z * th, 0),
      br: v(p.x + B.x * hw - N.x * th, p.y + B.y * hw - N.y * th, p.z + B.z * hw - N.z * th, 1),
      rl: v(p.x - B.x * hw + N.x * rh, p.y - B.y * hw + N.y * rh, p.z - B.z * hw + N.z * rh, 0.2),
      rr: v(p.x + B.x * hw + N.x * rh, p.y + B.y * hw + N.y * rh, p.z + B.z * hw + N.z * rh, 0.2),
      rl0: v(p.x - B.x * hw, p.y - B.y * hw, p.z - B.z * hw, 0),
      rr0: v(p.x + B.x * hw, p.y + B.y * hw, p.z + B.z * hw, 0),
    });
  }
  for (let i = 0; i < rows.length - 1; i++) {
    const r0 = rows[i];
    const r1 = rows[i + 1];
    b.quad(0, r0.tl, r0.tr, r1.tr, r1.tl, true); // deck
    b.quad(1, r0.br, r0.bl, r1.bl, r1.br, false); // underside
    b.quad(1, r0.bl, r0.tl, r1.tl, r1.bl, false); // outer edges
    b.quad(1, r0.tr, r0.br, r1.br, r1.tr, false);
    b.quad(2, r0.rl0, r0.rl, r1.rl, r1.rl0, true); // rails (both faces)
    b.quad(2, r0.rl0, r1.rl0, r1.rl, r0.rl, false);
    b.quad(2, r0.rr, r0.rr0, r1.rr0, r1.rr, true);
    b.quad(2, r0.rr, r1.rr, r1.rr0, r0.rr0, false);
  }
  // support frame: two steel legs under the top of the loop
  b.box(2, -gap / 2 - W / 2 - 0.4, R, 0, 0.25, R, 0.25, true);
  b.box(2, gap / 2 + W / 2 + 0.4, R, 0, 0.25, R, 0.25, true);
  b.box(2, 0, 2 * R + 0.9, 0, gap / 2 + W / 2 + 0.65, 0.25, 0.25, false);
  return { geo: b.build(), mats: ['deck', 'paint', 'white'], col: { type: 'mesh', pts: b.col } };
}

function buildPipe() {
  const R = 4;
  const L = 16;
  const b = new GeoBuilder(3);
  const SEG = 28;
  const ring = [];
  for (let i = 0; i <= SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    const x = Math.sin(a);
    const y = -Math.cos(a);
    ring.push([x, y, a]);
  }
  for (let i = 0; i < SEG; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const u0 = (i / SEG) * 6;
    const u1 = ((i + 1) / SEG) * 6;
    // inner (deck): seen from inside
    const a = b.vert(x0 * R, R + y0 * R, -L / 2, u0, 0);
    const c = b.vert(x1 * R, R + y1 * R, -L / 2, u1, 0);
    const d = b.vert(x1 * R, R + y1 * R, L / 2, u1, L / 4);
    const e = b.vert(x0 * R, R + y0 * R, L / 2, u0, L / 4);
    b.quad(0, a, e, d, c, true);
    // outer (paint)
    const Ro = R + 0.35;
    const a2 = b.vert(x0 * Ro, R + y0 * Ro, -L / 2, u0 / 6, 0);
    const c2 = b.vert(x1 * Ro, R + y1 * Ro, -L / 2, u1 / 6, 0);
    const d2 = b.vert(x1 * Ro, R + y1 * Ro, L / 2, u1 / 6, 1);
    const e2 = b.vert(x0 * Ro, R + y0 * Ro, L / 2, u0 / 6, 1);
    b.quad(1, a2, c2, d2, e2, false);
    // rims
    for (const z of [-L / 2, L / 2]) {
      const p0 = b.vert(x0 * R, R + y0 * R, z, 0, 0);
      const p1 = b.vert(x1 * R, R + y1 * R, z, 1, 0);
      const p2 = b.vert(x1 * Ro, R + y1 * Ro, z, 1, 1);
      const p3 = b.vert(x0 * Ro, R + y0 * Ro, z, 0, 1);
      if (z > 0) b.quad(2, p0, p1, p2, p3, false);
      else b.quad(2, p0, p3, p2, p1, false);
    }
  }
  // cradle feet
  b.box(2, 0, 0.35, -L / 2 + 2, R + 0.6, 0.35, 0.5, true);
  b.box(2, 0, 0.35, L / 2 - 2, R + 0.6, 0.35, 0.5, true);
  return { geo: b.build(), mats: ['deck', 'paint', 'hazard'], col: { type: 'mesh', pts: b.col } };
}

function buildBox(hx, hy, hz, matTop, matSide, trim) {
  const b = new GeoBuilder(3);
  b.box(1, 0, hy, 0, hx, hy, hz, false);
  if (trim) {
    b.box(2, 0, hy * 2 - 0.08, hz, hx + 0.01, 0.08, 0.02, false);
    b.box(2, 0, hy * 2 - 0.08, -hz, hx + 0.01, 0.08, 0.02, false);
  }
  return { geo: b.build(), mats: [matTop, matSide, 'hazard'], col: { type: 'box', hx, hy, hz, cy: hy } };
}

function buildBridge() {
  const b = new GeoBuilder(3);
  const hw = 3;
  const hl = 7;
  b.box(0, 0, 0.3, 0, hw, 0.3, hl, false);
  // railings: posts + top bar each side
  for (const sx of [-1, 1]) {
    b.box(2, sx * (hw - 0.12), 1.15, 0, 0.06, 0.05, hl, false);
    b.box(2, sx * (hw - 0.12), 0.85, 0, 0.04, 0.03, hl, false);
    for (let z = -hl; z <= hl + 0.01; z += 2) b.box(2, sx * (hw - 0.12), 0.9, z, 0.05, 0.3, 0.05, false);
  }
  b.box(1, 0, 0.02, 0, hw + 0.02, 0.02, hl + 0.02, false);
  return { geo: b.build(), mats: ['deck', 'paint', 'steel'], col: { type: 'boxes', boxes: [[0, 0.3, 0, hw, 0.3, hl], [-hw + 0.12, 0.9, 0, 0.08, 0.6, hl], [hw - 0.12, 0.9, 0, 0.08, 0.6, hl]] } };
}

function buildPad(kind) {
  const b = new GeoBuilder(3);
  const def = PIECES[kind];
  const hx = def.size[0] / 2;
  const hz = def.size[2] / 2;
  const h = def.size[1];
  // glowing face
  const a = b.vert(-hx + 0.12, h, -hz + 0.12, 0, 0);
  const c = b.vert(hx - 0.12, h, -hz + 0.12, 1, 0);
  const d = b.vert(hx - 0.12, h, hz - 0.12, 1, kind === 'boost_pad' ? 2 : 1);
  const e = b.vert(-hx + 0.12, h, hz - 0.12, 0, kind === 'boost_pad' ? 2 : 1);
  b.quad(0, a, e, d, c, false);
  // frame
  b.box(1, 0, h / 2, -hz + 0.06, hx, h / 2, 0.06, false);
  b.box(1, 0, h / 2, hz - 0.06, hx, h / 2, 0.06, false);
  b.box(1, -hx + 0.06, h / 2, 0, 0.06, h / 2, hz, false);
  b.box(1, hx - 0.06, h / 2, 0, 0.06, h / 2, hz, false);
  return { geo: b.build(), mats: [kind === 'boost_pad' ? 'boost' : 'bounce', 'steel', 'steel'], col: { type: 'box', hx, hy: h / 2, hz, cy: h / 2 } };
}

function buildTrampoline() {
  const b = new GeoBuilder(3);
  const R = 2.2;
  const SEG = 24;
  const H = 0.95;
  const c0 = b.vert(0, H - 0.05, 0, 0.5, 0.5);
  const rim = [];
  for (let i = 0; i <= SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    rim.push(b.vert(Math.sin(a) * (R - 0.25), H, Math.cos(a) * (R - 0.25), 0.5 + Math.sin(a) * 0.5, 0.5 + Math.cos(a) * 0.5));
  }
  for (let i = 0; i < SEG; i++) b.tri(0, c0, rim[i], rim[i + 1], false);
  // padded ring (coral) + legs
  for (let i = 0; i < SEG; i++) {
    const a0 = (i / SEG) * Math.PI * 2;
    const a1 = ((i + 1) / SEG) * Math.PI * 2;
    const p = (a, r, y) => b.vert(Math.sin(a) * r, y, Math.cos(a) * r, a, y);
    const i0 = p(a0, R - 0.25, H);
    const i1 = p(a1, R - 0.25, H);
    const o0 = p(a0, R, H + 0.06);
    const o1 = p(a1, R, H + 0.06);
    const d0 = p(a0, R, H - 0.18);
    const d1 = p(a1, R, H - 0.18);
    b.quad(1, i0, i1, o1, o0, false);
    b.quad(1, o0, o1, d1, d0, false);
  }
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    b.box(2, Math.sin(a) * (R - 0.1), (H - 0.18) / 2, Math.cos(a) * (R - 0.1), 0.05, (H - 0.18) / 2, 0.05, false);
  }
  return { geo: b.build(), mats: ['mat', 'paint', 'steel'], col: { type: 'cyl', r: R, hy: H / 2, cy: H / 2 } };
}

function buildBall() {
  const geo = new THREE.SphereGeometry(2, 32, 20);
  geo.translate(0, 0, 0);
  return { geo, mats: ['ball'], col: { type: 'ball', r: 2 }, center: true };
}

/** skate half pipe: two curved walls (R 4 m, 3.6 m high) around a 3 m flat, decks + steel coping */
function buildHalfpipe() {
  const R = 4;
  const H = 3.6;
  const FLAT = 1.5;
  const DECK = 1.2;
  const W = 8;
  const tmax = Math.acos(1 - H / R);
  const edge = FLAT + R * Math.sin(tmax);
  const b = new GeoBuilder(3);
  const prof = [[-edge - DECK, H], [-edge, H]];
  const N = 14;
  for (let i = N - 1; i >= 0; i--) {
    const t = (i / N) * tmax;
    prof.push([-FLAT - R * Math.sin(t), R - R * Math.cos(t)]);
  }
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * tmax;
    prof.push([FLAT + R * Math.sin(t), R - R * Math.cos(t)]);
  }
  prof.push([edge + DECK, H]);
  // the flat bottom sits 5 cm above the ground (no z-fighting with the road under it)
  for (const q of prof) q[1] = Math.max(q[1], 0.05);
  profileSolid(b, prof, W, true);
  // front face of the first deck
  const z0 = -edge - DECK;
  const a = b.vert(-W / 2, 0, z0, 0, 0);
  const c = b.vert(W / 2, 0, z0, W / 4, 0);
  const d = b.vert(W / 2, H, z0, W / 4, H / 4);
  const e = b.vert(-W / 2, H, z0, 0, H / 4);
  b.quad(1, c, a, e, d, true);
  // coping pipes
  for (const sz of [-1, 1]) b.box(2, 0, H + 0.04, sz * (edge + 0.04), W / 2, 0.06, 0.06, false);
  return { geo: b.build(), mats: ['concrete', 'paint', 'steel'], col: { type: 'mesh', pts: b.col } };
}

/** skate fun box: up-ramp, flat top with a grind rail, down-ramp */
function buildFunbox() {
  const b = new GeoBuilder(3);
  profileSolid(b, [[-5, 0], [-2.2, 1.2], [2.2, 1.2], [5, 0]], 6, true);
  b.box(2, 1.6, 1.55, 0, 0.05, 0.05, 2.4, false);
  for (const z of [-2, 0, 2]) b.box(2, 1.6, 1.36, z, 0.035, 0.17, 0.035, false);
  return { geo: b.build(), mats: ['concrete', 'paint', 'steel'], col: { type: 'hull', pts: b.col } };
}

/** grind rail: round-ish steel bar on posts with hazard feet */
function buildRail() {
  const b = new GeoBuilder(3);
  b.box(0, 0, 0.84, 0, 0.05, 0.05, 4, false);
  for (const z of [-3.4, 0, 3.4]) {
    b.box(1, 0, 0.42, z, 0.035, 0.42, 0.035, false);
    b.box(2, 0, 0.03, z, 0.22, 0.03, 0.22, false);
  }
  return { geo: b.build(), mats: ['steel', 'steel', 'hazard'], col: { type: 'box', hx: 0.08, hy: 0.45, hz: 4, cy: 0.45 } };
}

/** bouncy castle: inflatable floor (tramp pad at 0.9 m), padded walls on three sides, towers */
function buildCastle() {
  const b = new GeoBuilder(4);
  b.box(0, 0, 0.45, 0, 3, 0.45, 3, false);
  b.box(1, 0, 1.8, -2.75, 2.5, 0.9, 0.25, false);
  b.box(1, -2.75, 1.8, 0.1, 0.25, 0.9, 2.6, false);
  b.box(1, 2.75, 1.8, 0.1, 0.25, 0.9, 2.6, false);
  // puffy rolls along the wall tops
  for (let i = 0; i < 6; i++) {
    const t = -2.2 + i * 0.88;
    b.box(3, t, 2.85, -2.75, 0.3, 0.16, 0.3, false);
    b.box(3, -2.75, 2.85, t + 0.1, 0.3, 0.16, 0.3, false);
    b.box(3, 2.75, 2.85, t + 0.1, 0.3, 0.16, 0.3, false);
  }
  // entrance arch rolls
  b.box(1, 0, 0.98, 2.92, 2.6, 0.1, 0.12, false);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * 2.75;
      const z = sz * 2.75;
      b.cyl(2, x, 0, z, 0.62, 3.5, 16, 0.58, false);
      b.cyl(3, x, 3.5, z, 0.78, 0.2, 16, 0.78, false);
      b.cyl(3, x, 3.7, z, 0.78, 0.9, 16, 0, false);
    }
  }
  return {
    geo: b.build(),
    mats: ['inflB', 'inflA', 'inflC', 'inflD'],
    col: { type: 'boxes', boxes: [[0, 0.45, 0, 3, 0.45, 3], [0, 1.8, -2.75, 2.75, 0.9, 0.25], [-2.75, 1.8, 0, 0.25, 0.9, 2.75], [2.75, 1.8, 0, 0.25, 0.9, 2.75]] },
  };
}

const BUILDERS = {
  ramp: () => buildRamp(9, 5, 2.4, false, 0),
  ramp_big: () => buildRamp(18, 8, 6, true, 1.2),
  kicker: () => buildRamp(4, 4, 1.6, true, 0),
  quarter: buildQuarter,
  loop: buildLoop,
  pipe: buildPipe,
  wall: () => buildBox(4, 1.5, 0.3, 'paint', 'concrete', true),
  block: () => buildBox(2, 2, 2, 'concrete', 'concrete', true),
  bridge: buildBridge,
  pillar: () => buildBox(0.7, 3, 0.7, 'concrete', 'concrete', false),
  boost_pad: () => buildPad('boost_pad'),
  bounce_pad: () => buildPad('bounce_pad'),
  trampoline: buildTrampoline,
  ball: buildBall,
  halfpipe: buildHalfpipe,
  funbox: buildFunbox,
  rail: buildRail,
  castle: buildCastle,
};

const cache = new Map();

function blueprint(kind) {
  let bp = cache.get(kind);
  if (bp) return bp;
  const fn = BUILDERS[kind];
  if (!fn) return null;
  bp = fn();
  cache.set(kind, bp);
  return bp;
}

/** pieceObject(kind) → Group with one mesh (shared geometry / materials), origin at ground centre */
export function pieceObject(kind) {
  const bp = blueprint(kind);
  if (!bp) return null;
  const m = mats();
  const list = bp.mats.map((k) => m[k] || m.white);
  const mesh = new THREE.Mesh(bp.geo, list.length === 1 ? list[0] : list);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (bp.center) mesh.position.y = bp.col.r;
  const g = new THREE.Group();
  g.add(mesh);
  g.userData.sbxPiece = kind;
  return g;
}

/** ghostObject(kind) → Group sharing geometry with the ghost material */
export function ghostObject(kind) {
  const g = pieceObject(kind);
  return g ? applyGhost(g) : null;
}

/** nothing to free: geometries / materials are shared for the session */
export function disposePieceObject(obj) {
  if (obj && obj.parent) obj.parent.remove(obj);
}

/**
 * pieceColliders(kind, s) → [{desc, x, y, z}] (RAPIER collider descs with local offsets scaled
 * by s, relative to the piece origin and before its yaw).
 */
export function pieceColliders(kind, s) {
  const bp = blueprint(kind);
  const R = G.physics && G.physics.RAPIER;
  if (!bp || !R) return [];
  const c = bp.col;
  const out = [];
  const k = s > 0 ? s : 1;
  if (c.type === 'box') out.push({ desc: R.ColliderDesc.cuboid(c.hx * k, c.hy * k, c.hz * k), x: 0, y: c.cy * k, z: 0 });
  else if (c.type === 'boxes') for (const q of c.boxes) out.push({ desc: R.ColliderDesc.cuboid(q[3] * k, q[4] * k, q[5] * k), x: q[0] * k, y: q[1] * k, z: q[2] * k });
  else if (c.type === 'cyl') out.push({ desc: R.ColliderDesc.cylinder(c.hy * k, c.r * k), x: 0, y: c.cy * k, z: 0 });
  else if (c.type === 'ball') out.push({ desc: R.ColliderDesc.ball(c.r * k), x: 0, y: 0, z: 0 });
  else if (c.type === 'hull' || c.type === 'mesh') {
    const pts = new Float32Array(c.pts.length);
    for (let i = 0; i < pts.length; i++) pts[i] = c.pts[i] * k;
    if (c.type === 'hull') {
      const d = R.ColliderDesc.convexHull(pts);
      if (d) out.push({ desc: d, x: 0, y: 0, z: 0 });
    } else {
      const idx = new Uint32Array(pts.length / 3);
      for (let i = 0; i < idx.length; i++) idx[i] = i;
      out.push({ desc: R.ColliderDesc.trimesh(pts, idx), x: 0, y: 0, z: 0 });
    }
  }
  return out;
}

/** radius of the piece's footprint at scale s (m) */
export function pieceRadius(kind, s) {
  const d = PIECES[kind];
  if (!d) return 2;
  return 0.5 * Math.hypot(d.size[0], d.size[2]) * (s || 1);
}

let scroll = 0;
/** tickPieces(dt) — animates the boost pad chevrons */
export function tickPieces(dt) {
  if (!M) return;
  scroll = (scroll - dt * 1.6) % 1;
  M.chevron.offset.y = scroll;
}
