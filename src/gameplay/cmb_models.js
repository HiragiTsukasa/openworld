// MUGEN CITY — procedural weapon / projectile / pickup models (module `combat`, helper of
// weapons.js). Everything is built from bevelled boxes, cylinders and thin extrusions, merged per
// material (≤ 4 draw calls per weapon), with shared PBR materials and a geometry cache per id so
// the player, NPCs and pickups can hold instances cheaply.
//
// Weapon frame: barrel / blade along +Z, up +Y, the ORIGIN is the right-hand grip point (the
// `handR` anchor of the character sits there). Markers on the returned group:
//   muzzle (Object3D at the barrel end), gripL (left-hand grip point), eject (casing port, +X side),
//   tip (melee tip), spin (rotating barrel cluster), rocket (loaded warhead), flame (molotov rag).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const MAT_DEFS = {
  gunmetal: { color: 0x3b4049, metalness: 0.9, roughness: 0.34 },
  dark: { color: 0x1b1d21, metalness: 0.55, roughness: 0.5 },
  polymer: { color: 0x25272c, metalness: 0.08, roughness: 0.74 },
  rubber: { color: 0x141518, metalness: 0.0, roughness: 0.95 },
  wood: { color: 0x7d4c27, metalness: 0.0, roughness: 0.58 },
  woodDark: { color: 0x4b2d16, metalness: 0.0, roughness: 0.62 },
  steel: { color: 0xc0c5cc, metalness: 1.0, roughness: 0.22 },
  silver: { color: 0x9aa0a8, metalness: 0.9, roughness: 0.3 },
  brass: { color: 0xc9a24a, metalness: 1.0, roughness: 0.32 },
  olive: { color: 0x58643c, metalness: 0.15, roughness: 0.6 },
  orange: { color: 0xff7a1a, metalness: 0.0, roughness: 0.45 },
  toyCyan: { color: 0x2de2e6, metalness: 0.0, roughness: 0.4 },
  toyYellow: { color: 0xffd23f, metalness: 0.0, roughness: 0.42 },
  toyPink: { color: 0xff3d71, metalness: 0.0, roughness: 0.42 },
  red: { color: 0xc81f2a, metalness: 0.35, roughness: 0.4 },
  white: { color: 0xe9eaec, metalness: 0.05, roughness: 0.5 },
  navy: { color: 0x1f2b4a, metalness: 0.0, roughness: 0.8 },
  bills: { color: 0xd8c892, metalness: 0.0, roughness: 0.75 },
  glass: { color: 0x9fd8d0, metalness: 0.0, roughness: 0.08, transparent: true, opacity: 0.45 },
  liquid: { color: 0xc96a1c, metalness: 0.0, roughness: 0.2, transparent: true, opacity: 0.85 },
  lens: { color: 0x14223a, metalness: 0.8, roughness: 0.05, emissive: 0x2f5c9a, emissiveIntensity: 0.7 },
  glowCyan: { color: 0x0a2a2c, emissive: 0x2de2e6, emissiveIntensity: 2.4, roughness: 0.3 },
  glowPink: { color: 0x2a0a12, emissive: 0xff3d71, emissiveIntensity: 2.2, roughness: 0.3 },
  glowOrange: { color: 0x2a1204, emissive: 0xff8a1a, emissiveIntensity: 2.8, roughness: 0.3 },
  glowRed: { color: 0x2a0606, emissive: 0xff2020, emissiveIntensity: 2.2, roughness: 0.3 },
  glowYellow: { color: 0x2a2206, emissive: 0xffd23f, emissiveIntensity: 1.6, roughness: 0.3 },
  fuseRed: { color: 0x2a0606, emissive: 0xff2a18, emissiveIntensity: 9, roughness: 0.3 }, // grenade fuse light: blooms
};
const MATS = {};

/** mat(key, own=false) → shared (or fresh when `own`) MeshStandardMaterial */
export function mat(key, own) {
  const def = MAT_DEFS[key] || MAT_DEFS.gunmetal;
  if (own) return new THREE.MeshStandardMaterial(def);
  return MATS[key] || (MATS[key] = new THREE.MeshStandardMaterial(def));
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

/* --------------------------------------- geometry kit ------------------------------------------ */

function rbox(w, h, d, r) {
  const rr = Math.min(r === undefined ? Math.min(w, h, d) * 0.18 : r, Math.min(w, h, d) * 0.49);
  return rr > 0.0005 ? new RoundedBoxGeometry(w, h, d, 2, rr) : new THREE.BoxGeometry(w, h, d);
}
function box(w, h, d) {
  return new THREE.BoxGeometry(w, h, d);
}
/** cylinder along +Z: radius rBack at −z, rFront at +z */
function cylZ(rBack, rFront, len, seg = 14) {
  return new THREE.CylinderGeometry(rFront, rBack, len, seg).rotateX(Math.PI / 2);
}
function cylY(rBottom, rTop, len, seg = 14) {
  return new THREE.CylinderGeometry(rTop, rBottom, len, seg);
}
/** cylinder along +X: rLeft at −x, rRight at +x */
function cylX(rLeft, rRight, len, seg = 12) {
  return new THREE.CylinderGeometry(rRight, rLeft, len, seg).rotateZ(-Math.PI / 2);
}
function sphere(r, seg = 14) {
  return new THREE.SphereGeometry(r, seg, Math.max(6, seg >> 1));
}
function torusZ(r, tube, seg = 18) {
  return new THREE.TorusGeometry(r, tube, 8, seg);
}
/** thin plate from a polygon in the (z, y) plane, `t` thick along x */
function plateZY(points, t) {
  const sh = new THREE.Shape();
  sh.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) sh.lineTo(points[i][0], points[i][1]);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(t / 2, 0, 0);
  return g;
}

class Kit {
  constructor() {
    this.buckets = new Map();
  }
  /** add(matKey, geom, x, y, z, rx, ry, rz, sx, sy, sz) — geometry is consumed */
  add(key, geom, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _p.set(x, y, z);
    _s.set(sx, sy, sz);
    _m.compose(_p, _q, _s);
    geom.applyMatrix4(_m);
    // merge-compatible: every part non-indexed with position / normal / uv only (extrusions are
    // non-indexed, boxes / cylinders indexed — mergeGeometries refuses a mix)
    if (geom.index) {
      const ni = geom.toNonIndexed();
      geom.dispose();
      geom = ni;
    }
    for (const name of Object.keys(geom.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') geom.deleteAttribute(name);
    if (!geom.attributes.normal) geom.computeVertexNormals();
    if (!geom.attributes.uv) geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geom.attributes.position.count * 2), 2));
    let list = this.buckets.get(key);
    if (!list) this.buckets.set(key, (list = []));
    list.push(geom);
    return this;
  }
  /** build() → [{key, geom}] merged per material */
  build() {
    const out = [];
    for (const [key, list] of this.buckets) {
      let merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (!merged) merged = list[0]; // never lose a part silently
      if (list.length > 1) for (const g of list) if (g !== merged) g.dispose();
      if (merged) {
        merged.computeBoundingSphere();
        out.push({ key, geom: merged });
      }
    }
    this.buckets.clear();
    return out;
  }
}

/* --------------------------------------- weapon builders -------------------------------------- */

function pistolGrip(K, key = 'polymer', h = 0.1, back = 0.26) {
  K.add(key, rbox(0.03, h, 0.046, 0.007), 0, -0.004, -0.008, back);
  K.add('dark', rbox(0.031, 0.012, 0.047, 0.003), 0, -0.004 - h * 0.5 - 0.004, -0.008 - Math.sin(back) * h * 0.5, back);
}
function trigger(K, y, z) {
  K.add('gunmetal', box(0.005, 0.02, 0.004), 0, y + 0.012, z);
  K.add('dark', box(0.007, 0.004, 0.05), 0, y - 0.002, z + 0.012);
  K.add('dark', box(0.007, 0.03, 0.004), 0, y + 0.013, z + 0.036);
}

const BUILDERS = {
  fist() {
    return null;
  },

  bat() {
    const K = new Kit();
    K.add('wood', cylZ(0.021, 0.021, 0.014), 0, 0, -0.07);
    K.add('wood', cylZ(0.016, 0.017, 0.26), 0, 0, 0.07);
    K.add('rubber', cylZ(0.0178, 0.0178, 0.14), 0, 0, 0.0);
    K.add('wood', cylZ(0.017, 0.034, 0.3), 0, 0, 0.35);
    K.add('wood', cylZ(0.034, 0.034, 0.26), 0, 0, 0.63);
    K.add('wood', sphere(0.034), 0, 0, 0.76);
    K.add('woodDark', cylZ(0.0345, 0.0345, 0.02), 0, 0, 0.5);
    return { kit: K, tip: [0, 0, 0.79], length: 0.86, two: false };
  },

  knife() {
    const K = new Kit();
    K.add('rubber', rbox(0.024, 0.034, 0.11, 0.007), 0, 0, 0.0);
    K.add('steel', rbox(0.012, 0.05, 0.008, 0.002), 0, 0, 0.06);
    K.add('steel', plateZY([[0.064, -0.013], [0.2, -0.013], [0.265, 0.0], [0.21, 0.015], [0.064, 0.015]], 0.004), 0, 0.004, 0);
    K.add('gunmetal', rbox(0.026, 0.036, 0.012, 0.004), 0, 0, -0.058);
    return { kit: K, tip: [0, 0.004, 0.265], length: 0.33, two: false };
  },

  katana() {
    const K = new Kit();
    const pts = [];
    const L = 0.72;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      pts.push([0.045 + t * L, 0.06 * t * t - 0.013]);
    }
    pts.push([0.045 + L + 0.04, 0.06 + 0.012]);
    for (let i = 8; i >= 0; i--) {
      const t = i / 8;
      pts.push([0.045 + t * L, 0.06 * t * t + 0.016]);
    }
    K.add('steel', plateZY(pts, 0.005), 0, 0, 0);
    K.add('brass', rbox(0.014, 0.036, 0.02, 0.003), 0, 0, 0.034);
    K.add('dark', cylZ(0.038, 0.038, 0.005, 20), 0, 0, 0.022);
    K.add('navy', rbox(0.025, 0.034, 0.26, 0.008), 0, 0, -0.11);
    for (let i = 0; i < 6; i++) K.add('white', rbox(0.027, 0.012, 0.012, 0.003), 0, 0.012 * (i % 2 ? 1 : -1), -0.02 - i * 0.04);
    K.add('gunmetal', rbox(0.026, 0.035, 0.012, 0.004), 0, 0, -0.245);
    return { kit: K, tip: [0, 0.062, 0.805], gripL: [0, 0, -0.17], length: 1.05, two: true };
  },

  pistol() {
    const K = new Kit();
    pistolGrip(K, 'polymer', 0.1);
    K.add('polymer', rbox(0.028, 0.03, 0.17, 0.004), 0, 0.065, 0.05);
    K.add('gunmetal', rbox(0.03, 0.028, 0.19, 0.004), 0, 0.095, 0.05);
    K.add('dark', rbox(0.029, 0.027, 0.03, 0.003), 0, 0.095, 0.145);
    K.add('steel', cylZ(0.0062, 0.0062, 0.03), 0, 0.097, 0.158);
    K.add('dark', box(0.004, 0.008, 0.006), 0, 0.113, 0.14);
    K.add('dark', box(0.014, 0.008, 0.006), 0, 0.113, -0.04);
    trigger(K, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.097, 0.173], eject: [0.018, 0.1, 0.04], length: 0.22, two: false };
  },

  smg() {
    const K = new Kit();
    pistolGrip(K, 'polymer', 0.1);
    K.add('polymer', rbox(0.042, 0.06, 0.32, 0.007), 0, 0.075, 0.08);
    K.add('gunmetal', rbox(0.02, 0.012, 0.24, 0.003), 0, 0.112, 0.09);
    K.add('gunmetal', cylZ(0.009, 0.009, 0.08), 0, 0.086, 0.27);
    K.add('dark', cylZ(0.015, 0.015, 0.09), 0, 0.086, 0.24);
    K.add('gunmetal', rbox(0.028, 0.16, 0.034, 0.005), 0, -0.02, 0.15, 0.08);
    K.add('polymer', rbox(0.026, 0.05, 0.03, 0.006), 0, 0.03, 0.22);
    K.add('gunmetal', cylZ(0.006, 0.006, 0.2), 0.013, 0.085, -0.17);
    K.add('gunmetal', cylZ(0.006, 0.006, 0.2), -0.013, 0.085, -0.17);
    K.add('rubber', rbox(0.04, 0.05, 0.016, 0.004), 0, 0.075, -0.275);
    K.add('dark', box(0.004, 0.01, 0.006), 0, 0.123, 0.2);
    K.add('dark', rbox(0.014, 0.014, 0.02, 0.003), 0, 0.125, -0.02);
    trigger(K, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.086, 0.312], gripL: [0, 0.012, 0.22], eject: [0.022, 0.085, 0.1], length: 0.6, two: true };
  },

  shotgun() {
    const K = new Kit();
    K.add('gunmetal', rbox(0.042, 0.066, 0.22, 0.006), 0, 0.08, 0.1);
    K.add('gunmetal', cylZ(0.011, 0.011, 0.56), 0, 0.106, 0.48);
    K.add('gunmetal', cylZ(0.01, 0.01, 0.46), 0, 0.066, 0.44);
    K.add('wood', rbox(0.042, 0.048, 0.15, 0.009), 0, 0.066, 0.37);
    for (let i = 0; i < 4; i++) K.add('woodDark', box(0.044, 0.004, 0.004), 0, 0.066, 0.31 + i * 0.035);
    K.add('wood', rbox(0.038, 0.052, 0.09, 0.008), 0, 0.055, -0.03, 0.3);
    K.add('wood', rbox(0.044, 0.11, 0.2, 0.012), 0, 0.03, -0.17);
    K.add('rubber', rbox(0.046, 0.114, 0.022, 0.006), 0, 0.03, -0.278);
    K.add('brass', sphere(0.004, 8), 0, 0.12, 0.75);
    K.add('dark', box(0.006, 0.006, 0.04), 0, 0.116, 0.02);
    trigger(K, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.106, 0.76], gripL: [0, 0.042, 0.27], eject: [0.022, 0.085, 0.12], length: 1.05, two: true };
  },

  rifle() {
    const K = new Kit();
    pistolGrip(K, 'polymer', 0.1);
    K.add('gunmetal', rbox(0.044, 0.07, 0.26, 0.006), 0, 0.082, 0.1);
    K.add('polymer', rbox(0.05, 0.058, 0.24, 0.009), 0, 0.088, 0.35);
    for (let i = 0; i < 5; i++) K.add('dark', box(0.052, 0.006, 0.014), 0, 0.1, 0.26 + i * 0.04);
    K.add('gunmetal', cylZ(0.009, 0.009, 0.18), 0, 0.096, 0.55);
    K.add('dark', cylZ(0.014, 0.014, 0.05), 0, 0.096, 0.63);
    K.add('gunmetal', rbox(0.02, 0.03, 0.08, 0.004), 0, 0.132, 0.07);
    K.add('dark', box(0.004, 0.012, 0.006), 0, 0.122, 0.46);
    K.add('gunmetal', rbox(0.03, 0.12, 0.07, 0.005), 0, -0.02, 0.13, 0.12);
    K.add('gunmetal', rbox(0.03, 0.09, 0.07, 0.005), 0, -0.115, 0.1, 0.42);
    K.add('polymer', rbox(0.04, 0.06, 0.24, 0.008), 0, 0.07, -0.19);
    K.add('rubber', rbox(0.042, 0.075, 0.02, 0.005), 0, 0.06, -0.312);
    trigger(K, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.096, 0.657], gripL: [0, 0.058, 0.25], eject: [0.024, 0.09, 0.12], length: 0.98, two: true };
  },

  sniper() {
    const K = new Kit();
    pistolGrip(K, 'polymer', 0.1);
    K.add('gunmetal', rbox(0.044, 0.07, 0.3, 0.006), 0, 0.085, 0.12);
    K.add('gunmetal', cylZ(0.012, 0.0105, 0.78), 0, 0.1, 0.56);
    K.add('dark', cylZ(0.015, 0.015, 0.06), 0, 0.1, 0.94);
    K.add('polymer', rbox(0.046, 0.064, 0.5, 0.009), 0, 0.058, 0.3);
    K.add('polymer', rbox(0.04, 0.11, 0.26, 0.012), 0, 0.03, -0.17);
    K.add('polymer', rbox(0.034, 0.03, 0.14, 0.008), 0, 0.1, -0.16);
    K.add('rubber', rbox(0.042, 0.115, 0.022, 0.006), 0, 0.03, -0.308);
    K.add('gunmetal', cylX(0.006, 0.006, 0.05), 0.045, 0.11, 0.0);
    K.add('gunmetal', sphere(0.011, 10), 0.072, 0.11, 0.0);
    K.add('gunmetal', cylZ(0.016, 0.016, 0.26), 0, 0.165, 0.09);
    K.add('gunmetal', cylZ(0.016, 0.025, 0.07), 0, 0.165, 0.255);
    K.add('gunmetal', cylZ(0.021, 0.016, 0.05), 0, 0.165, -0.065);
    K.add('lens', cylZ(0.023, 0.023, 0.004), 0, 0.165, 0.291);
    K.add('lens', cylZ(0.019, 0.019, 0.004), 0, 0.165, -0.091);
    K.add('dark', rbox(0.02, 0.03, 0.02, 0.003), 0, 0.135, 0.04);
    K.add('dark', rbox(0.02, 0.03, 0.02, 0.003), 0, 0.135, 0.16);
    K.add('gunmetal', cylZ(0.004, 0.004, 0.2), 0.03, 0.03, 0.56);
    K.add('gunmetal', cylZ(0.004, 0.004, 0.2), -0.03, 0.03, 0.56);
    K.add('gunmetal', rbox(0.03, 0.06, 0.08, 0.005), 0, 0.0, 0.16);
    trigger(K, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.1, 0.972], gripL: [0, 0.028, 0.27], eject: [0.024, 0.1, 0.1], length: 1.3, two: true };
  },

  minigun() {
    const K = new Kit();
    K.add('rubber', rbox(0.03, 0.11, 0.046, 0.008), 0, -0.01, -0.01, 0.22);
    K.add('gunmetal', cylZ(0.07, 0.07, 0.24), 0, 0.12, -0.06);
    K.add('dark', cylZ(0.05, 0.05, 0.06), 0, 0.12, -0.21);
    K.add('polymer', rbox(0.12, 0.1, 0.22, 0.014), 0, 0.17, -0.04);
    K.add('gunmetal', rbox(0.03, 0.08, 0.03, 0.006), 0, 0.045, 0.1);
    K.add('rubber', cylY(0.015, 0.015, 0.12), 0, 0.0, 0.3);
    K.add('gunmetal', rbox(0.04, 0.03, 0.05, 0.006), 0, 0.06, 0.3);
    K.add('olive', rbox(0.15, 0.14, 0.22, 0.014), 0.12, -0.07, -0.08);
    K.add('dark', rbox(0.05, 0.06, 0.12, 0.008), 0.09, 0.03, -0.02, 0, 0, -0.5);
    K.add('dark', rbox(0.06, 0.03, 0.08, 0.006), 0.08, 0.1, -0.02);
    K.add('glowRed', rbox(0.01, 0.01, 0.02, 0.002), 0.05, 0.17, -0.14);
    // rotating barrel cluster (separate meshes)
    const S = new Kit();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      S.add('gunmetal', cylZ(0.011, 0.011, 0.62, 10), Math.cos(a) * 0.036, Math.sin(a) * 0.036, 0.37);
    }
    S.add('dark', cylZ(0.052, 0.052, 0.025), 0, 0, 0.3);
    S.add('dark', cylZ(0.05, 0.05, 0.025), 0, 0, 0.64);
    S.add('gunmetal', cylZ(0.02, 0.02, 0.6), 0, 0, 0.36);
    return { kit: K, spin: { kit: S, pos: [0, 0.12, 0] }, muzzle: [0, 0.12, 0.69], gripL: [0, -0.02, 0.26], eject: [0.1, 0.0, 0.0], length: 0.95, two: true, heavy: true };
  },

  rpg() {
    const K = new Kit();
    pistolGrip(K, 'polymer', 0.09);
    K.add('gunmetal', cylZ(0.045, 0.045, 0.98), 0, 0.11, 0.2);
    K.add('woodDark', cylZ(0.053, 0.053, 0.26), 0, 0.11, 0.06);
    K.add('gunmetal', cylZ(0.045, 0.072, 0.1), 0, 0.11, -0.33);
    K.add('wood', rbox(0.03, 0.08, 0.036, 0.008), 0, 0.035, 0.26);
    K.add('gunmetal', rbox(0.03, 0.05, 0.085, 0.006), 0.05, 0.165, 0.0);
    K.add('lens', cylZ(0.014, 0.014, 0.004), 0.05, 0.165, 0.044);
    K.add('dark', box(0.02, 0.03, 0.03), 0, 0.14, 0.26);
    K.add('dark', box(0.02, 0.03, 0.03), 0, 0.14, -0.1);
    trigger(K, 0.04, 0.02);
    const R = new Kit();
    R.add('olive', cylZ(0.036, 0.05, 0.14), 0, 0, 0.74);
    R.add('olive', cylZ(0.05, 0.005, 0.13), 0, 0, 0.875);
    R.add('glowYellow', cylZ(0.051, 0.051, 0.012), 0, 0, 0.8);
    return { kit: K, rocket: { kit: R, pos: [0, 0.11, 0] }, muzzle: [0, 0.11, 0.7], gripL: [0, 0.012, 0.26], length: 1.15, two: true, heavy: true };
  },

  grenade() {
    const K = new Kit();
    K.add('olive', sphere(0.034, 16), 0, 0.0, 0.0, 0, 0, 0, 1, 1.22, 1);
    for (let i = -1; i <= 1; i++) K.add('dark', torusZ(0.0345, 0.002, 20), 0, i * 0.014, 0, Math.PI / 2);
    K.add('gunmetal', cylY(0.014, 0.014, 0.03), 0, 0.052, 0);
    K.add('gunmetal', rbox(0.012, 0.06, 0.005, 0.002), 0.013, 0.034, 0.012, 0, 0, -0.1);
    K.add('silver', torusZ(0.011, 0.0018, 14), 0.0, 0.066, 0.016, 0, 0.3, 0);
    return { kit: K, length: 0.1, two: false, small: true };
  },

  molotov() {
    const K = new Kit();
    K.add('glass', cylY(0.034, 0.031, 0.17), 0, 0.04, 0.02);
    K.add('glass', cylY(0.031, 0.013, 0.06), 0, 0.155, 0.02);
    K.add('glass', cylY(0.014, 0.014, 0.03), 0, 0.2, 0.02);
    K.add('liquid', cylY(0.03, 0.028, 0.12), 0, 0.02, 0.02);
    K.add('white', cylY(0.018, 0.022, 0.05), 0, 0.225, 0.02);
    K.add('white', rbox(0.02, 0.05, 0.015, 0.005), 0.02, 0.19, 0.02, 0.4, 0, 0.5);
    const F = new Kit();
    F.add('glowOrange', cylY(0.016, 0.002, 0.06), 0, 0.275, 0.02);
    return { kit: K, flame: { kit: F }, length: 0.3, two: false, small: true };
  },

  flamethrower() {
    const K = new Kit();
    pistolGrip(K, 'polymer', 0.1);
    K.add('gunmetal', cylZ(0.034, 0.034, 0.5), 0, 0.1, 0.2);
    K.add('dark', cylZ(0.02, 0.03, 0.08), 0, 0.1, 0.49);
    K.add('red', cylZ(0.045, 0.045, 0.3), 0, 0.015, 0.16);
    K.add('dark', cylZ(0.047, 0.047, 0.02), 0, 0.015, 0.08);
    K.add('dark', cylZ(0.047, 0.047, 0.02), 0, 0.015, 0.24);
    K.add('polymer', rbox(0.028, 0.07, 0.035, 0.007), 0, 0.035, 0.4);
    K.add('rubber', cylY(0.012, 0.012, 0.14), 0, 0.03, -0.08);
    K.add('gunmetal', sphere(0.018, 10), 0, 0.1, -0.06);
    K.add('silver', cylY(0.014, 0.014, 0.012), 0, 0.142, 0.05);
    K.add('lens', cylY(0.011, 0.011, 0.004), 0, 0.149, 0.05);
    trigger(K, 0.04, 0.02);
    const F = new Kit();
    F.add('glowOrange', sphere(0.012, 10), 0, 0.1, 0.545);
    return { kit: K, flame: { kit: F }, muzzle: [0, 0.1, 0.55], gripL: [0, 0.005, 0.26], length: 0.7, two: true };
  },

  taser() {
    const K = new Kit();
    pistolGrip(K, 'dark', 0.09);
    K.add('toyYellow', rbox(0.032, 0.036, 0.16, 0.007), 0, 0.07, 0.04);
    K.add('dark', rbox(0.034, 0.014, 0.1, 0.004), 0, 0.09, 0.02);
    K.add('dark', rbox(0.03, 0.03, 0.02, 0.004), 0, 0.072, 0.125);
    K.add('brass', cylZ(0.0035, 0.0035, 0.018), 0.011, 0.076, 0.14);
    K.add('brass', cylZ(0.0035, 0.0035, 0.018), -0.011, 0.076, 0.14);
    K.add('glowCyan', rbox(0.02, 0.008, 0.03, 0.002), 0, 0.1, 0.0);
    trigger(K, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.076, 0.15], length: 0.25, two: false };
  },

  gravity_gun() {
    const K = new Kit();
    pistolGrip(K, 'dark', 0.1);
    K.add('dark', rbox(0.08, 0.1, 0.3, 0.016), 0, 0.1, 0.1);
    K.add('gunmetal', rbox(0.06, 0.06, 0.08, 0.01), 0, 0.1, -0.08);
    K.add('polymer', rbox(0.028, 0.07, 0.035, 0.007), 0, 0.03, 0.2);
    K.add('gunmetal', cylZ(0.05, 0.03, 0.06), 0, 0.1, 0.28);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
      K.add('gunmetal', rbox(0.012, 0.012, 0.17, 0.003), Math.cos(a) * 0.055, 0.1 + Math.sin(a) * 0.055, 0.38, -Math.sin(a) * 0.22, Math.cos(a) * 0.22, 0);
    }
    for (let i = 0; i < 4; i++) K.add('dark', box(0.082, 0.004, 0.012), 0, 0.142, 0.0 + i * 0.04);
    const Gl = new Kit();
    Gl.add('glowCyan', torusZ(0.052, 0.009, 24), 0, 0.1, 0.3);
    Gl.add('glowCyan', sphere(0.028, 16), 0, 0.1, 0.31);
    Gl.add('glowCyan', cylZ(0.006, 0.006, 0.26), 0.044, 0.125, 0.1);
    Gl.add('glowCyan', cylZ(0.006, 0.006, 0.26), -0.044, 0.125, 0.1);
    Gl.add('glowCyan', rbox(0.03, 0.006, 0.04, 0.002), 0, 0.152, -0.06);
    trigger(K, 0.04, 0.02);
    return { kit: K, glow: { kit: Gl, own: true }, muzzle: [0, 0.1, 0.46], gripL: [0, 0.0, 0.2], length: 0.6, two: true };
  },

  paint_gun() {
    const K = new Kit();
    pistolGrip(K, 'dark', 0.1);
    K.add('white', rbox(0.036, 0.05, 0.22, 0.009), 0, 0.07, 0.07);
    K.add('gunmetal', cylZ(0.01, 0.01, 0.2), 0, 0.075, 0.27);
    K.add('dark', cylZ(0.014, 0.014, 0.03), 0, 0.075, 0.36);
    K.add('dark', cylY(0.016, 0.016, 0.05), 0, 0.11, 0.1);
    K.add('toyPink', sphere(0.046, 16), 0, 0.15, 0.1);
    K.add('dark', cylY(0.02, 0.02, 0.012), 0, 0.195, 0.1);
    K.add('silver', cylZ(0.026, 0.026, 0.17), 0, 0.03, -0.12, -0.2);
    K.add('dark', cylZ(0.014, 0.014, 0.03), 0, 0.012, -0.22, -0.2);
    K.add('toyPink', rbox(0.038, 0.006, 0.12, 0.002), 0, 0.097, 0.0);
    trigger(K, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.075, 0.375], gripL: [0, 0.048, 0.2], length: 0.5, two: true };
  },

  water_gun() {
    const K = new Kit();
    pistolGrip(K, 'orange', 0.1);
    K.add('toyCyan', rbox(0.046, 0.07, 0.3, 0.013), 0, 0.08, 0.08);
    K.add('toyYellow', rbox(0.048, 0.012, 0.3, 0.004), 0, 0.08, 0.08);
    K.add('glass', cylZ(0.05, 0.05, 0.16), 0, 0.16, 0.0);
    K.add('toyYellow', cylZ(0.02, 0.02, 0.02), 0, 0.16, -0.09);
    K.add('orange', cylZ(0.019, 0.012, 0.08), 0, 0.086, 0.27);
    K.add('toyYellow', rbox(0.03, 0.03, 0.08, 0.008), 0, 0.02, 0.22);
    K.add('orange', box(0.006, 0.02, 0.004), 0, 0.04, 0.02);
    return { kit: K, muzzle: [0, 0.086, 0.315], gripL: [0, 0.004, 0.22], length: 0.45, two: true };
  },

  fire_extinguisher() {
    const K = new Kit();
    K.add('red', cylY(0.07, 0.07, 0.4), 0, -0.27, 0.0);
    K.add('red', sphere(0.07), 0, -0.07, 0.0, 0, 0, 0, 1, 0.5, 1);
    K.add('red', sphere(0.07), 0, -0.47, 0.0, 0, 0, 0, 1, 0.3, 1);
    K.add('white', cylY(0.0705, 0.0705, 0.1), 0, -0.21, 0.0);
    K.add('gunmetal', cylY(0.02, 0.02, 0.07), 0, -0.01, 0.0);
    K.add('dark', rbox(0.016, 0.012, 0.12, 0.004), 0, 0.0, 0.04);
    K.add('dark', rbox(0.016, 0.012, 0.11, 0.004), 0, 0.03, 0.035, -0.12);
    K.add('silver', cylZ(0.012, 0.012, 0.012), 0.0, 0.02, -0.03);
    K.add('lens', cylZ(0.009, 0.009, 0.004), 0.0, 0.02, -0.038);
    K.add('rubber', cylZ(0.009, 0.009, 0.3), 0.03, -0.08, 0.16, 0.25);
    K.add('dark', cylZ(0.012, 0.035, 0.1), 0.0, -0.05, 0.32);
    return { kit: K, muzzle: [0, -0.05, 0.37], gripL: [0, -0.06, 0.27], length: 0.5, two: true };
  },
};

/* --------------------------------------- cache + instances ------------------------------------ */

const cache = new Map();

function compileBuilder(id) {
  const b = BUILDERS[id];
  if (!b) return null;
  const spec = b();
  if (!spec) return null;
  const rec = { parts: spec.kit.build(), sub: [], spec };
  const subs = ['spin', 'rocket', 'flame', 'glow'];
  for (const name of subs) {
    const s = spec[name];
    if (s && s.kit) rec.sub.push({ name, parts: s.kit.build(), pos: s.pos || null, own: !!s.own });
  }
  return rec;
}

function meshesOf(parts, own) {
  const out = [];
  for (const p of parts) {
    const m = new THREE.Mesh(p.geom, mat(p.key, own));
    m.name = p.key;
    m.castShadow = true;
    m.receiveShadow = false;
    m.matrixAutoUpdate = true;
    out.push(m);
  }
  return out;
}

/**
 * createWeaponModel(id) → {group, muzzle, gripL, eject, tip, spin, rocket, flame, glow, length,
 * two, heavy, small, dispose()} | null (fists). Geometries are shared per id (cached); `dispose`
 * detaches the group and releases materials created for this instance only.
 * @param {string} id weapon id
 */
export function createWeaponModel(id) {
  let rec = cache.get(id);
  if (rec === undefined) {
    rec = compileBuilder(id);
    cache.set(id, rec || null);
  }
  if (!rec) return null;
  const spec = rec.spec;
  const group = new THREE.Group();
  group.name = 'weapon:' + id;
  for (const m of meshesOf(rec.parts, false)) group.add(m);
  const out = { id, group, muzzle: null, gripL: null, eject: null, tip: null, spin: null, rocket: null, flame: null, glow: null, glowMats: null, length: spec.length || 0.3, two: !!spec.two, heavy: !!spec.heavy, small: !!spec.small };
  for (const s of rec.sub) {
    const g = new THREE.Group();
    g.name = s.name;
    if (s.pos) g.position.set(s.pos[0], s.pos[1], s.pos[2]);
    const ms = meshesOf(s.parts, s.own);
    for (const m of ms) g.add(m);
    if (s.own) out.glowMats = ms.map((m) => m.material);
    group.add(g);
    out[s.name] = g;
  }
  const marker = (name, p) => {
    if (!p) return null;
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(p[0], p[1], p[2]);
    group.add(o);
    return o;
  };
  out.muzzle = marker('muzzle', spec.muzzle);
  out.gripL = marker('gripL', spec.gripL);
  out.eject = marker('eject', spec.eject);
  out.tip = marker('tip', spec.tip);
  out.dispose = () => {
    if (group.parent) group.parent.remove(group);
    if (out.glowMats) for (const m of out.glowMats) m.dispose();
  };
  return out;
}

/** weaponModelIds → every id with a model */
export const WEAPON_MODEL_IDS = Object.keys(BUILDERS).filter((k) => k !== 'fist');

/* --------------------------------------- projectiles ------------------------------------------ */

const projCache = new Map();

/**
 * createProjectileModel(kind) → Group. kinds: rocket, grenade, molotov, sticky, bottle (thrown
 * can), bolt (taser dart). Geometry shared per kind.
 */
export function createProjectileModel(kind) {
  let parts = projCache.get(kind);
  if (!parts) {
    const K = new Kit();
    if (kind === 'rocket') {
      K.add('olive', cylZ(0.03, 0.036, 0.3), 0, 0, 0.0);
      K.add('olive', cylZ(0.036, 0.05, 0.12), 0, 0, 0.21);
      K.add('olive', cylZ(0.05, 0.004, 0.13), 0, 0, 0.335);
      K.add('glowYellow', cylZ(0.051, 0.051, 0.012), 0, 0, 0.26);
      K.add('dark', cylZ(0.03, 0.02, 0.06), 0, 0, -0.18);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        K.add('gunmetal', box(0.004, 0.06, 0.1), Math.cos(a) * 0.05, Math.sin(a) * 0.05, -0.1, 0, 0, a);
      }
      K.add('glowOrange', sphere(0.022, 10), 0, 0, -0.22);
    } else if (kind === 'grenade') {
      // about twice life size, with a fuse light: it has to read in flight on a phone screen
      K.add('olive', sphere(0.064, 18), 0, 0, 0, 0, 0, 0, 1, 1.2, 1);
      for (let i = -1; i <= 1; i++) K.add('dark', torusZ(0.0648, 0.0038, 22), 0, i * 0.027, 0, Math.PI / 2);
      for (let i = 0; i < 6; i++) K.add('dark', torusZ(0.0648, 0.003, 18), 0, 0, 0, 0, (i / 6) * Math.PI);
      K.add('gunmetal', cylY(0.027, 0.03, 0.05), 0, 0.094, 0);
      K.add('gunmetal', box(0.012, 0.12, 0.034), 0.055, 0.052, 0, 0, 0, -0.3);
      K.add('silver', torusZ(0.022, 0.004, 14), -0.045, 0.1, 0);
      K.add('fuseRed', sphere(0.03, 10), 0, 0.135, 0);
    } else if (kind === 'molotov') {
      K.add('glass', cylY(0.034, 0.031, 0.17), 0, 0.0, 0);
      K.add('glass', cylY(0.031, 0.013, 0.06), 0, 0.115, 0);
      K.add('liquid', cylY(0.03, 0.028, 0.12), 0, -0.02, 0);
      K.add('white', cylY(0.018, 0.022, 0.05), 0, 0.185, 0);
      K.add('glowOrange', cylY(0.016, 0.002, 0.07), 0, 0.24, 0);
    } else if (kind === 'sticky') {
      K.add('dark', cylY(0.05, 0.045, 0.035), 0, 0.017, 0);
      K.add('glowRed', cylY(0.012, 0.012, 0.01), 0, 0.04, 0);
      K.add('gunmetal', torusZ(0.04, 0.004, 20), 0, 0.03, 0, Math.PI / 2);
    } else if (kind === 'bolt') {
      K.add('brass', cylZ(0.004, 0.002, 0.06), 0, 0, 0);
      K.add('glowCyan', sphere(0.006, 8), 0, 0, -0.03);
    } else {
      K.add('silver', cylY(0.03, 0.03, 0.12), 0, 0, 0);
    }
    parts = K.build();
    projCache.set(kind, parts);
  }
  const g = new THREE.Group();
  g.name = 'proj:' + kind;
  for (const m of meshesOf(parts, false)) g.add(m);
  return g;
}

/* --------------------------------------- pickups ---------------------------------------------- */

const pickupCache = new Map();
const PICKUP_COLORS = { money: 0xffd23f, ammo: 0xffb04a, weapon: 0xff3d71, health: 0x5cff8a, armor: 0x2de2e6, item: 0xc9b6ff };

/**
 * createPickupModel(kind, {weapon, color}) → {group, body, ring, dispose()} — a floating icon
 * (bills, ammo box, medkit, vest, the weapon itself or a crate) over an additive glow ring.
 */
export function createPickupModel(kind, opts) {
  const o = opts || {};
  const color = o.color !== undefined ? o.color : PICKUP_COLORS[kind] || 0xffffff;
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = 0.55;
  let weaponModel = null;
  if (kind === 'weapon' && o.weapon) {
    weaponModel = createWeaponModel(o.weapon);
    if (weaponModel) {
      weaponModel.group.rotation.set(0, Math.PI / 2, -0.35);
      weaponModel.group.position.set(-weaponModel.length * 0.4, 0, 0);
      body.add(weaponModel.group);
    }
  }
  if (!weaponModel) {
    let parts = pickupCache.get(kind);
    if (!parts) {
      const K = new Kit();
      if (kind === 'money') {
        K.add('bills', rbox(0.15, 0.05, 0.075, 0.008), 0, 0, 0);
        K.add('bills', rbox(0.15, 0.05, 0.075, 0.008), 0.01, 0.052, 0.004, 0, 0.18, 0);
        K.add('glowYellow', rbox(0.032, 0.108, 0.078, 0.003), 0, 0.026, 0.002);
      } else if (kind === 'ammo') {
        K.add('olive', rbox(0.15, 0.09, 0.1, 0.012), 0, 0, 0);
        K.add('toyYellow', rbox(0.152, 0.02, 0.102, 0.003), 0, 0.01, 0);
        K.add('dark', rbox(0.06, 0.016, 0.03, 0.004), 0, 0.052, 0);
        for (let i = 0; i < 3; i++) K.add('brass', cylY(0.007, 0.004, 0.05), -0.03 + i * 0.03, 0.07, 0.03);
      } else if (kind === 'health') {
        K.add('white', rbox(0.2, 0.11, 0.13, 0.014), 0, 0, 0);
        K.add('glowRed', rbox(0.022, 0.004, 0.08, 0.002), 0, 0.057, 0);
        K.add('glowRed', rbox(0.08, 0.004, 0.022, 0.002), 0, 0.057, 0);
        K.add('dark', rbox(0.06, 0.016, 0.025, 0.004), 0, 0.064, -0.05);
      } else if (kind === 'armor') {
        K.add('navy', rbox(0.26, 0.3, 0.09, 0.03), 0, 0, 0);
        K.add('navy', rbox(0.06, 0.1, 0.07, 0.015), -0.1, 0.19, 0);
        K.add('navy', rbox(0.06, 0.1, 0.07, 0.015), 0.1, 0.19, 0);
        K.add('glowCyan', rbox(0.18, 0.012, 0.094, 0.002), 0, -0.06, 0);
        K.add('dark', rbox(0.1, 0.07, 0.03, 0.006), 0, 0.03, 0.055);
      } else {
        K.add('woodDark', rbox(0.18, 0.18, 0.18, 0.016), 0, 0, 0);
        K.add('glowPink', rbox(0.185, 0.02, 0.185, 0.002), 0, 0.03, 0);
      }
      parts = K.build();
      pickupCache.set(kind, parts);
    }
    for (const m of meshesOf(parts, false)) body.add(m);
  }
  group.add(body);
  const ring = new THREE.Mesh(ringGeometry(), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  ring.renderOrder = 3;
  group.add(ring);
  const glow = new THREE.Mesh(discGeometry(), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.02;
  glow.renderOrder = 2;
  group.add(glow);
  return {
    group,
    body,
    ring,
    glow,
    dispose() {
      if (group.parent) group.parent.remove(group);
      ring.material.dispose();
      glow.material.dispose();
      if (weaponModel) weaponModel.dispose();
    },
  };
}

let _ring = null;
let _disc = null;
function ringGeometry() {
  return _ring || (_ring = new THREE.RingGeometry(0.36, 0.42, 36));
}
function discGeometry() {
  return _disc || (_disc = new THREE.CircleGeometry(0.42, 24));
}

/** modelStats() → {weapons, projectiles, pickups} cached geometry sets (diagnostics) */
export function modelStats() {
  return { weapons: cache.size, projectiles: projCache.size, pickups: pickupCache.size };
}
