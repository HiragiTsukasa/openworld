// MUGEN CITY — set dressing for ambient scenes (npc_scenes.js): food stall (yatai), guitar and
// open case, placards, skateboard, broom, volleyball net, balls, beach towels and parasol, cones
// and barrier boards, a red wedding parasol. Merged vertex-coloured geometry cached per kind, a
// handful of shared materials; every instance is one Mesh (one draw call). Placard slogans come
// from one canvas atlas made at first use (no network, no images).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const geos = {};
let matPlain = null;
let matGlow = null;
let matSign = null;
let signTex = null;

function col(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
function box(w, h, d, hex, x, y, z, ry) {
  const g = col(new THREE.BoxGeometry(w, h, d), hex);
  if (ry) g.rotateY(ry);
  g.translate(x || 0, y || 0, z || 0);
  return g;
}
function cyl(r0, r1, h, hex, x, y, z, seg, rx, rz) {
  const g = col(new THREE.CylinderGeometry(r0, r1, h, seg || 10), hex);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  g.translate(x || 0, y || 0, z || 0);
  return g;
}
function sph(r, hex, x, y, z, sx, sy, sz) {
  const g = col(new THREE.SphereGeometry(r, 14, 10), hex);
  g.scale(sx || 1, sy || 1, sz || 1);
  g.translate(x || 0, y || 0, z || 0);
  return g;
}
function merge(list) {
  const norm = list.map((g) => {
    const q = g.index ? g.toNonIndexed() : g;
    if (q.attributes.uv) q.deleteAttribute('uv');
    return q;
  });
  const m = mergeGeometries(norm, false);
  for (const g of list) g.dispose();
  m.computeBoundingSphere();
  return m;
}

function build(kind) {
  switch (kind) {
    case 'stall': {
      // yatai: wooden cart, counter, red roof with white noren, grill, wheels; front = +Z
      const W = 0x8a5a32;
      const D = 0x5e3a1e;
      const parts = [
        box(1.9, 0.08, 0.95, W, 0, 0.92, 0),
        box(1.9, 0.82, 0.08, D, 0, 0.5, 0.44),
        box(0.08, 0.82, 0.9, D, -0.91, 0.5, 0),
        box(0.08, 0.82, 0.9, D, 0.91, 0.5, 0),
        box(1.9, 0.06, 0.9, D, 0, 0.12, 0),
        cyl(0.36, 0.36, 0.06, 0x2a2420, -1.0, 0.36, -0.1, 16, 0, Math.PI / 2),
        cyl(0.36, 0.36, 0.06, 0x2a2420, 1.0, 0.36, -0.1, 16, 0, Math.PI / 2),
        // posts + roof
        box(0.06, 1.3, 0.06, D, -0.9, 1.6, 0.42),
        box(0.06, 1.3, 0.06, D, 0.9, 1.6, 0.42),
        box(0.06, 1.3, 0.06, D, -0.9, 1.6, -0.42),
        box(0.06, 1.3, 0.06, D, 0.9, 1.6, -0.42),
        box(2.2, 0.06, 1.25, 0xb8202c, 0, 2.28, 0.05),
        box(2.2, 0.18, 0.04, 0xb8202c, 0, 2.18, 0.66),
        // noren strips
        box(0.4, 0.34, 0.02, 0xf4efe4, -0.66, 1.92, 0.5),
        box(0.4, 0.34, 0.02, 0xf4efe4, -0.22, 1.92, 0.5),
        box(0.4, 0.34, 0.02, 0xf4efe4, 0.22, 1.92, 0.5),
        box(0.4, 0.34, 0.02, 0xf4efe4, 0.66, 1.92, 0.5),
        // grill plate + food
        box(0.8, 0.05, 0.4, 0x222222, -0.3, 0.98, 0.1),
        sph(0.035, 0xc07a3a, -0.5, 1.02, 0.05),
        sph(0.035, 0xc07a3a, -0.42, 1.02, 0.15),
        sph(0.035, 0xc07a3a, -0.3, 1.02, 0.05),
        sph(0.035, 0xc07a3a, -0.2, 1.02, 0.15),
        sph(0.035, 0xc07a3a, -0.12, 1.02, 0.05),
        box(0.3, 0.12, 0.25, 0xe8e2d4, 0.5, 1.02, 0.1),
      ];
      return merge(parts);
    }
    case 'lanterns': {
      // two red paper lanterns (glow material)
      return merge([sph(0.15, 0xff4a30, -0.75, 2.02, 0.68, 1, 1.25, 1), sph(0.15, 0xff4a30, 0.75, 2.02, 0.68, 1, 1.25, 1)]);
    }
    case 'guitar': {
      // acoustic guitar, body centre at origin, neck along +X (attached to the chest)
      return merge([
        sph(0.19, 0xb87838, 0, 0, 0, 1, 1, 0.32),
        sph(0.15, 0xb87838, 0.2, 0, 0, 1, 1, 0.32),
        cyl(0.05, 0.05, 0.02, 0x2a1a10, 0.08, 0, 0.065, 12, Math.PI / 2),
        box(0.48, 0.05, 0.03, 0x3a2414, 0.55, 0, 0.0),
        box(0.12, 0.06, 0.03, 0x2a1a10, 0.84, 0, 0),
      ]);
    }
    case 'case': {
      // open guitar case on the ground with a few coins; front = +Z
      return merge([box(0.95, 0.08, 0.36, 0x1c1c22, 0, 0.04, 0), box(0.85, 0.02, 0.28, 0x8a1830, 0, 0.085, 0), box(0.95, 0.34, 0.03, 0x1c1c22, 0, 0.17, -0.2, 0), cyl(0.014, 0.014, 0.004, 0xd8b850, 0.1, 0.1, 0.03, 8), cyl(0.014, 0.014, 0.004, 0xc0c0c0, -0.12, 0.1, -0.04, 8), cyl(0.014, 0.014, 0.004, 0xd8b850, 0.2, 0.1, -0.06, 8)]);
    }
    case 'placard': {
      // stick + board (sign material drawn separately as 'placardFace')
      return merge([box(0.03, 1.1, 0.03, 0x9a7048, 0, 0.35, 0), box(0.62, 0.42, 0.025, 0xf6f2e8, 0, 1.02, -0.016)]);
    }
    case 'skateboard': {
      return merge([box(0.21, 0.025, 0.8, 0x1a1a1a, 0, 0.075, 0), box(0.2, 0.004, 0.78, 0xe84a3a, 0, 0.09, 0), cyl(0.028, 0.028, 0.2, 0xf0e8d0, 0, 0.032, 0.26, 10, 0, Math.PI / 2), cyl(0.028, 0.028, 0.2, 0xf0e8d0, 0, 0.032, -0.26, 10, 0, Math.PI / 2)]);
    }
    case 'broom': {
      // bamboo broom held in the right hand (+Z along the fingers)
      return merge([cyl(0.014, 0.014, 1.35, 0xc8b070, 0, 0, 0.2, 6, Math.PI / 2 - 0.5), cyl(0.12, 0.03, 0.4, 0xa08850, 0, -0.5, 0.95, 8, Math.PI / 2 - 0.5)]);
    }
    case 'net': {
      // beach volleyball net (poles + net band), across X
      return merge([cyl(0.04, 0.04, 2.5, 0xe8e8e8, -4.2, 1.25, 0, 8), cyl(0.04, 0.04, 2.5, 0xe8e8e8, 4.2, 1.25, 0, 8), box(8.4, 0.9, 0.02, 0x30343c, 0, 1.95, 0), box(8.4, 0.06, 0.03, 0xf4f4f4, 0, 2.42, 0)]);
    }
    case 'ball': {
      const g = new THREE.IcosahedronGeometry(0.11, 2);
      const p = g.attributes.position;
      const c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const dark = Math.abs(p.getY(i)) > 0.08 || Math.abs(p.getX(i)) > 0.095;
        const v = dark ? 0.12 : 0.95;
        c[i * 3] = v;
        c[i * 3 + 1] = v;
        c[i * 3 + 2] = v;
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.deleteAttribute('uv');
      return g;
    }
    case 'vball': {
      const g = new THREE.IcosahedronGeometry(0.11, 2);
      const p = g.attributes.position;
      const c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const k = Math.floor((Math.atan2(p.getZ(i), p.getX(i)) + Math.PI) / (Math.PI / 3)) % 3;
        const cc = k === 0 ? [1, 0.85, 0.2] : k === 1 ? [0.2, 0.4, 0.9] : [0.97, 0.97, 0.97];
        c[i * 3] = cc[0];
        c[i * 3 + 1] = cc[1];
        c[i * 3 + 2] = cc[2];
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.deleteAttribute('uv');
      return g;
    }
    case 'towel': {
      return merge([box(0.8, 0.012, 1.8, 0xe84a6a, 0, 0.006, 0), box(0.8, 0.013, 0.2, 0xf8f0e0, 0, 0.007, 0.5), box(0.8, 0.013, 0.2, 0xf8f0e0, 0, 0.007, -0.5)]);
    }
    case 'towel2': {
      return merge([box(0.8, 0.012, 1.8, 0x3a9ad8, 0, 0.006, 0), box(0.8, 0.013, 0.15, 0xfff0a0, 0, 0.007, 0.3), box(0.8, 0.013, 0.15, 0xfff0a0, 0, 0.007, -0.3)]);
    }
    case 'parasol': {
      const can = new THREE.ConeGeometry(1.3, 0.45, 12, 1, true);
      const p = can.attributes.position;
      const c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const k = Math.floor(((Math.atan2(p.getZ(i), p.getX(i)) + Math.PI) / (Math.PI * 2)) * 12) % 2;
        c[i * 3] = k ? 0.98 : 0.95;
        c[i * 3 + 1] = k ? 0.98 : 0.3;
        c[i * 3 + 2] = k ? 0.95 : 0.25;
      }
      can.setAttribute('color', new THREE.BufferAttribute(c, 3));
      can.translate(0, 2.1, 0);
      return merge([can, cyl(0.025, 0.025, 2.2, 0xe8e8e8, 0, 1.05, 0, 6)]);
    }
    case 'cone': {
      return merge([box(0.38, 0.03, 0.38, 0x1a1a1a, 0, 0.015, 0), cyl(0.03, 0.15, 0.62, 0xff6a10, 0, 0.34, 0, 12), cyl(0.088, 0.11, 0.1, 0xf4f4f4, 0, 0.42, 0, 12)]);
    }
    case 'barrier': {
      // striped A-board barrier (yellow / black), 1.6 m wide
      const parts = [box(0.05, 0.9, 0.05, 0x888888, -0.75, 0.45, 0), box(0.05, 0.9, 0.05, 0x888888, 0.75, 0.45, 0)];
      for (let i = 0; i < 8; i++) parts.push(box(0.2, 0.22, 0.03, i % 2 ? 0x1a1a1a : 0xf2c812, -0.7 + i * 0.2, 0.72, 0));
      parts.push(box(1.6, 0.06, 0.06, 0xf4f4f4, 0, 0.3, 0));
      return merge(parts);
    }
    case 'dirt': {
      // dug patch: low dark mound + plank
      return merge([sph(0.9, 0x5a4632, 0, 0, 0, 1.2, 0.25, 0.8), box(1.8, 0.04, 0.25, 0x9a7a50, 0.4, 0.2, 0.6, 0.3)]);
    }
    case 'megaphone': {
      return merge([cyl(0.05, 0.12, 0.26, 0xf4f4f4, 0, 0, 0.18, 12, Math.PI / 2), cyl(0.02, 0.02, 0.1, 0x222222, 0, -0.04, 0.02, 6)]);
    }
    default:
      return null;
  }
}

function signTexture() {
  if (signTex) return signTex;
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 512;
  const g = cv.getContext('2d');
  const slogans = [
    ['公園を', '守れ!', '#c8102e'],
    ['静かな夜を', '返せ!', '#1a3a8a'],
    ['税金', '下げろ', '#c8102e'],
    ['ムゲン島に', '未来を', '#1a7a3a'],
  ];
  for (let i = 0; i < 4; i++) {
    const x = (i % 2) * 256;
    const y = Math.floor(i / 2) * 256;
    g.fillStyle = '#f6f2e8';
    g.fillRect(x, y, 256, 256);
    g.strokeStyle = slogans[i][2];
    g.lineWidth = 10;
    g.strokeRect(x + 10, y + 10, 236, 236);
    g.fillStyle = slogans[i][2];
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = 'bold 54px sans-serif';
    g.fillText(slogans[i][0], x + 128, y + 92);
    g.font = 'bold 66px sans-serif';
    g.fillText(slogans[i][1], x + 128, y + 170);
  }
  signTex = new THREE.CanvasTexture(cv);
  signTex.colorSpace = THREE.SRGBColorSpace;
  signTex.anisotropy = 4;
  return signTex;
}

const faceGeos = [];
function placardFace(i) {
  if (faceGeos[i]) return faceGeos[i];
  const g = new THREE.PlaneGeometry(0.6, 0.4);
  const u0 = (i % 2) * 0.5;
  const v0 = Math.floor(i / 2) === 0 ? 0.5 : 0;
  const uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * 0.5, v0 + uv.getY(k) * 0.5);
  g.translate(0, 1.02, 0.0);
  faceGeos[i] = g;
  return g;
}

function mats() {
  if (matPlain) return;
  matPlain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 });
  matGlow = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, emissive: 0xff5030, emissiveIntensity: 0.6 });
  matSign = new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.8, side: THREE.DoubleSide });
}

/**
 * sceneProp(kind, variant?) → THREE.Object3D. Kinds: stall (with glowing lanterns), guitar, case,
 * placard (variant 0..3 slogan), skateboard, broom, net, ball, vball, towel, towel2, parasol,
 * cone, barrier, dirt, megaphone. Shared geometry / materials: remove it from its parent when done.
 */
export function sceneProp(kind, variant) {
  mats();
  let g = geos[kind];
  if (g === undefined) {
    g = build(kind);
    geos[kind] = g;
  }
  if (!g) return new THREE.Group();
  const m = new THREE.Mesh(g, matPlain);
  m.castShadow = kind !== 'towel' && kind !== 'towel2' && kind !== 'dirt';
  m.receiveShadow = kind === 'stall' || kind === 'towel' || kind === 'towel2';
  m.name = 'sceneProp_' + kind;
  if (kind === 'stall') {
    let lg = geos.lanterns;
    if (!lg) lg = geos.lanterns = build('lanterns');
    const l = new THREE.Mesh(lg, matGlow);
    l.name = 'lanterns';
    m.add(l);
  } else if (kind === 'placard') {
    const f = new THREE.Mesh(placardFace((variant | 0) % 4), matSign);
    f.name = 'placardFace';
    f.position.z = 0.002;
    const b = new THREE.Mesh(placardFace((variant | 0) % 4), matSign);
    b.position.z = -0.032;
    b.rotation.y = Math.PI;
    b.position.y = 0;
    m.add(f, b);
  }
  return m;
}

/** lanterns glow (0..1) — set from the scene update at night */
export function setLanternGlow(v) {
  mats();
  matGlow.emissiveIntensity = 0.3 + v * 2.2;
}
