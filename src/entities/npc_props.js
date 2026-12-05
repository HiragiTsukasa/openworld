// MUGEN CITY — small hand props for pedestrians (phone, cigarette, umbrella, pistol, bat, rod,
// can, shopping bag). Geometry and materials are shared (built lazily, never disposed while the
// game runs); every prop instance is a plain Mesh referencing them (one draw call each), so
// pedestrians only carry props within ~60 m of the camera.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const geos = {};
const mats = {};

function colored(geo, r, g, b) {
  const n = geo.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = r;
    c[i * 3 + 1] = g;
    c[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

function merge(list) {
  const norm = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const m = mergeGeometries(norm, false);
  for (const g of list) g.dispose();
  for (const g of norm) if (list.indexOf(g) < 0) g.dispose();
  m.computeBoundingSphere();
  return m;
}

function build(kind) {
  switch (kind) {
    case 'phone': {
      // body (dark) + lit screen face (vertex colour → emissive via material)
      const body = colored(new THREE.BoxGeometry(0.072, 0.008, 0.145), 0.12, 0.12, 0.14);
      const screen = colored(new THREE.PlaneGeometry(0.062, 0.13), 0.55, 0.75, 1.0);
      screen.rotateX(-Math.PI / 2);
      screen.translate(0, 0.0046, 0);
      return merge([body, screen]);
    }
    case 'cigarette': {
      const c = colored(new THREE.CylinderGeometry(0.0045, 0.0045, 0.075, 5), 0.95, 0.95, 0.92);
      c.rotateX(Math.PI / 2);
      const tip = colored(new THREE.CylinderGeometry(0.0047, 0.0047, 0.012, 5), 1.0, 0.45, 0.15);
      tip.rotateX(Math.PI / 2);
      tip.translate(0, 0, 0.042);
      return merge([c, tip]);
    }
    case 'umbrella': {
      // canopy (8 ribs, slightly domed) + shaft + J handle; origin at the grip
      const canopy = new THREE.ConeGeometry(0.52, 0.24, 8, 2, true);
      const pos = canopy.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        const r = Math.hypot(pos.getX(i), pos.getZ(i));
        pos.setY(i, y + 0.05 * Math.sin((r / 0.52) * Math.PI)); // dome
      }
      canopy.computeVertexNormals();
      colored(canopy, 1, 1, 1);
      canopy.translate(0, 0.86, 0);
      const shaft = colored(new THREE.CylinderGeometry(0.008, 0.008, 0.98, 5), 0.18, 0.18, 0.2);
      shaft.translate(0, 0.49, 0);
      const handle = colored(new THREE.TorusGeometry(0.035, 0.009, 4, 8, Math.PI), 0.12, 0.1, 0.1);
      handle.rotateZ(Math.PI);
      handle.translate(0.035, 0, 0);
      return merge([canopy, shaft, handle]);
    }
    case 'pistol': {
      const slide = colored(new THREE.BoxGeometry(0.028, 0.034, 0.19), 0.16, 0.16, 0.17);
      slide.translate(0, 0.035, 0.05);
      const grip = colored(new THREE.BoxGeometry(0.026, 0.1, 0.04), 0.1, 0.09, 0.09);
      grip.rotateX(-0.25);
      grip.translate(0, -0.015, -0.01);
      return merge([slide, grip]);
    }
    case 'bat': {
      const b = colored(new THREE.CylinderGeometry(0.034, 0.016, 0.82, 8), 0.62, 0.44, 0.26);
      b.rotateX(Math.PI / 2);
      b.translate(0, 0, 0.33);
      return b;
    }
    case 'rod': {
      const r = colored(new THREE.CylinderGeometry(0.004, 0.012, 2.6, 5), 0.15, 0.15, 0.16);
      r.rotateX(Math.PI / 2 - 0.9);
      r.translate(0, 1.0, 0.8);
      return r;
    }
    case 'can': {
      return colored(new THREE.CylinderGeometry(0.033, 0.033, 0.12, 8), 0.9, 0.2, 0.25);
    }
    case 'bag': {
      // paper shopping bag hanging from the hand
      const b = colored(new THREE.BoxGeometry(0.26, 0.3, 0.1), 0.86, 0.74, 0.55);
      b.translate(0, -0.2, 0);
      return b;
    }
    default:
      return null;
  }
}

export const UMBRELLA_COLORS = [0xeaf2f6, 0xeaf2f6, 0x1d2333, 0xff3d71, 0x2de2e6, 0x3a6fd8, 0xffd23f, 0x6c3a8a, 0x2f7a4d];

function material(kind, color) {
  const key = kind + ':' + (color === undefined ? '' : color);
  let m = mats[key];
  if (m) return m;
  if (kind === 'umbrella') {
    const clear = color === 0xeaf2f6;
    m = new THREE.MeshStandardMaterial({
      color: color === undefined ? 0x1d2333 : color,
      vertexColors: true,
      roughness: clear ? 0.15 : 0.55,
      metalness: 0,
      transparent: clear,
      opacity: clear ? 0.55 : 1,
      side: THREE.DoubleSide,
      depthWrite: !clear,
    });
  } else if (kind === 'phone') {
    m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.3, emissive: 0x6688aa, emissiveIntensity: 0.35 });
  } else if (kind === 'cigarette') {
    m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, emissive: 0x220800, emissiveIntensity: 1 });
  } else if (kind === 'pistol') {
    m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.8 });
  } else if (kind === 'can') {
    m = new THREE.MeshStandardMaterial({ color: color === undefined ? 0xffffff : color, vertexColors: true, roughness: 0.3, metalness: 0.7 });
  } else {
    m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0 });
  }
  mats[key] = m;
  return m;
}

/**
 * makeProp(kind, color?) → THREE.Mesh | null. kind: phone cigarette umbrella pistol bat rod can bag.
 * Shared geometry / material — call releaseProp(mesh) (detach) when done; nothing to dispose.
 */
export function makeProp(kind, color) {
  let g = geos[kind];
  if (g === undefined) {
    g = build(kind);
    geos[kind] = g;
  }
  if (!g) return null;
  const mesh = new THREE.Mesh(g, material(kind, color));
  mesh.castShadow = kind === 'umbrella';
  mesh.receiveShadow = false;
  mesh.name = 'npcProp_' + kind;
  mesh.userData.npcProp = kind;
  return mesh;
}

/** releaseProp(mesh) — removes a prop from its parent (shared resources stay cached). */
export function releaseProp(mesh) {
  if (mesh && mesh.parent) mesh.parent.remove(mesh);
}
