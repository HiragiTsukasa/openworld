// MUGEN CITY — procedural gadget models (module `sandbox`, helper of gadgets.js).
// Built once and reused (one player); shared materials. Every builder returns a THREE.Group whose
// `userData` exposes the animated parts (nozzles, rotors, flames, screen …).

import * as THREE from 'three';

const M = {};
function mat(key) {
  if (M[key]) return M[key];
  let m;
  switch (key) {
    case 'shell': m = new THREE.MeshStandardMaterial({ color: 0x23262f, roughness: 0.42, metalness: 0.55 }); break;
    case 'coral': m = new THREE.MeshStandardMaterial({ color: 0xff3d71, roughness: 0.38, metalness: 0.2 }); break;
    case 'cyan': m = new THREE.MeshStandardMaterial({ color: 0x2de2e6, roughness: 0.35, metalness: 0.25, emissive: 0x0b5d60, emissiveIntensity: 0.6 }); break;
    case 'steel': m = new THREE.MeshStandardMaterial({ color: 0xa9b0bb, roughness: 0.28, metalness: 0.9 }); break;
    case 'rubber': m = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.9, metalness: 0 }); break;
    case 'deck': m = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.55, metalness: 0.05 }); break;
    case 'glow': m = new THREE.MeshBasicMaterial({ color: 0x7ff6ff, toneMapped: false }); break;
    case 'flame': m = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }); break;
    case 'flameCore': m = new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }); break;
    case 'wing': m = new THREE.MeshStandardMaterial({ color: 0xff3d71, roughness: 0.6, metalness: 0, side: THREE.DoubleSide, transparent: true, opacity: 0.94 }); break;
    case 'wingEdge': m = new THREE.MeshStandardMaterial({ color: 0x1b1d24, roughness: 0.6, side: THREE.DoubleSide }); break;
    case 'speaker': m = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.75, metalness: 0.1 }); break;
    case 'rope': m = new THREE.MeshBasicMaterial({ color: 0x2de2e6, toneMapped: false }); break;
    case 'lens': m = new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.05, metalness: 0.6, emissive: 0x112244, emissiveIntensity: 0.6 }); break;
    case 'led': m = new THREE.MeshBasicMaterial({ color: 0xff3d71, toneMapped: false }); break;
    default: m = new THREE.MeshStandardMaterial({ color: 0x888888 });
  }
  M[key] = m;
  return m;
}

function mesh(geo, key, x, y, z) {
  const m = new THREE.Mesh(geo, mat(key));
  m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = true;
  return m;
}

/** jetpack backpack (attach to the chest bone; local +z = forward of the character) */
export function jetpackModel() {
  const g = new THREE.Group();
  g.name = 'gd_jetpack';
  const body = mesh(new THREE.BoxGeometry(0.38, 0.48, 0.16), 'shell', 0, 0.02, -0.17);
  g.add(body);
  g.add(mesh(new THREE.BoxGeometry(0.4, 0.06, 0.18), 'coral', 0, 0.22, -0.17));
  const nozzles = [];
  const flames = [];
  for (const sx of [-1, 1]) {
    const tank = mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.52, 14), 'steel', sx * 0.15, 0.0, -0.27);
    g.add(tank);
    const cap = mesh(new THREE.SphereGeometry(0.075, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), 'steel', sx * 0.15, 0.26, -0.27);
    g.add(cap);
    const noz = mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.12, 14, 1, true), 'shell', sx * 0.15, -0.31, -0.27);
    g.add(noz);
    const ring = mesh(new THREE.TorusGeometry(0.07, 0.012, 6, 16), 'glow', sx * 0.15, -0.36, -0.27);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    nozzles.push(noz);
    const fl = new THREE.Group();
    fl.position.set(sx * 0.15, -0.37, -0.27);
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.6, 12, 1, true).translate(0, -0.3, 0).rotateX(Math.PI), mat('flame'));
    outer.rotation.x = Math.PI;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.34, 10, 1, true).translate(0, -0.17, 0).rotateX(Math.PI), mat('flameCore'));
    inner.rotation.x = Math.PI;
    fl.add(outer, inner);
    fl.visible = false;
    g.add(fl);
    flames.push(fl);
  }
  // shoulder straps
  for (const sx of [-1, 1]) {
    const s = mesh(new THREE.TorusGeometry(0.12, 0.02, 6, 12, Math.PI), 'rubber', sx * 0.12, 0.12, -0.06);
    s.rotation.y = Math.PI / 2;
    g.add(s);
  }
  g.userData.nozzles = nozzles;
  g.userData.flames = flames;
  return g;
}

/** wingsuit membranes: arms (attach to chest) + legs (attach to hips) */
export function wingModel() {
  const arms = new THREE.Group();
  arms.name = 'gd_wing_arms';
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.1);
  shape.lineTo(0.95, 0.08);
  shape.quadraticCurveTo(0.7, -0.18, 0.15, -0.62);
  shape.lineTo(0, -0.62);
  const geo = new THREE.ShapeGeometry(shape, 6); // frontal plane: x out to the hand, y down to the hips
  const R = new THREE.Mesh(geo, mat('wing'));
  R.position.set(0.12, 0.1, -0.05);
  const L = new THREE.Mesh(geo, mat('wing'));
  L.scale.x = -1;
  L.position.set(-0.12, 0.1, -0.05);
  arms.add(R, L);
  const legs = new THREE.Group();
  legs.name = 'gd_wing_legs';
  const ls = new THREE.Shape();
  ls.moveTo(-0.18, 0);
  ls.lineTo(0.18, 0);
  ls.lineTo(0.12, -0.8);
  ls.lineTo(-0.12, -0.8);
  const lg = new THREE.ShapeGeometry(ls, 1);
  legs.add(new THREE.Mesh(lg, mat('wing')));
  legs.children[0].position.z = -0.03;
  arms.userData.legs = legs;
  return arms;
}

/** one rocket boot (attach to a foot bone) */
export function bootModel() {
  const g = new THREE.Group();
  g.name = 'gd_boot';
  g.add(mesh(new THREE.BoxGeometry(0.13, 0.08, 0.3), 'coral', 0, -0.03, 0.04));
  g.add(mesh(new THREE.BoxGeometry(0.14, 0.03, 0.32), 'rubber', 0, -0.08, 0.04));
  const noz = mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.1, 10), 'steel', 0, 0.0, -0.14);
  noz.rotation.x = Math.PI / 2;
  g.add(noz);
  const fl = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.4, 10, 1, true).translate(0, 0.2, 0), mat('flame'));
  fl.rotation.x = -Math.PI / 2;
  fl.position.set(0, 0, -0.19);
  fl.visible = false;
  g.add(fl);
  g.userData.flame = fl;
  return g;
}

/** hoverboard (centre at the deck surface, +z forward) */
export function hoverboardModel() {
  const g = new THREE.Group();
  g.name = 'gd_hoverboard';
  const shape = new THREE.Shape();
  const W = 0.32;
  const Lh = 0.62;
  shape.moveTo(-W, -Lh + W);
  shape.absarc(0, -Lh + W, W, Math.PI, 0, false);
  shape.lineTo(W, Lh - W);
  shape.absarc(0, Lh - W, W, 0, Math.PI, false);
  shape.lineTo(-W, -Lh + W);
  const deck = new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, curveSegments: 10 });
  deck.rotateX(Math.PI / 2);
  deck.translate(0, 0, 0);
  const d = new THREE.Mesh(deck, mat('deck'));
  d.castShadow = true;
  g.add(d);
  const stripe = mesh(new THREE.BoxGeometry(0.08, 0.012, 1.0), 'coral', 0, 0.008, 0);
  g.add(stripe);
  const pads = [];
  for (const z of [-0.38, 0.38]) {
    const pod = mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.07, 18), 'shell', 0, -0.09, z);
    g.add(pod);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.14, 20), mat('glow'));
    glow.rotation.x = Math.PI / 2;
    glow.position.set(0, -0.13, z);
    g.add(glow);
    pads.push(glow);
  }
  g.userData.pads = pads;
  return g;
}

/** quadcopter drone (+z forward), userData.rotors spin, userData.cargo = attach point */
export function droneModel() {
  const g = new THREE.Group();
  g.name = 'gd_drone';
  g.add(mesh(new THREE.BoxGeometry(0.34, 0.12, 0.44), 'shell', 0, 0, 0));
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.04, 0.3), 'coral', 0, 0.08, -0.02));
  const lens = mesh(new THREE.SphereGeometry(0.06, 12, 10), 'lens', 0, -0.06, 0.2);
  g.add(lens);
  const rotors = [];
  for (const [x, z] of [[0.32, 0.32], [-0.32, 0.32], [0.32, -0.32], [-0.32, -0.32]]) {
    const arm = mesh(new THREE.BoxGeometry(0.04, 0.03, 0.5), 'shell', x / 2, 0.01, z / 2);
    arm.rotation.y = Math.atan2(x, z);
    g.add(arm);
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.07, 10), 'steel', x, 0.04, z));
    const r = new THREE.Group();
    r.position.set(x, 0.09, z);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.006, 0.04), mat('rubber'));
    const blade2 = blade.clone();
    blade2.rotation.y = Math.PI / 2;
    r.add(blade, blade2);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.19, 20), new THREE.MeshBasicMaterial({ color: 0x9aa3b5, transparent: true, opacity: 0.18, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2;
    r.add(disc);
    g.add(r);
    rotors.push(r);
    const led = mesh(new THREE.SphereGeometry(0.018, 6, 4), z > 0 ? 'glow' : 'led', x, -0.0, z + (z > 0 ? 0.03 : -0.03));
    g.add(led);
  }
  for (const sx of [-1, 1]) {
    const leg = mesh(new THREE.BoxGeometry(0.02, 0.14, 0.3), 'rubber', sx * 0.13, -0.12, 0);
    g.add(leg);
  }
  const cargo = new THREE.Group();
  cargo.position.set(0, -0.2, 0);
  g.add(cargo);
  g.userData.rotors = rotors;
  g.userData.cargo = cargo;
  return g;
}

/** small bomb the drone carries */
export function bombModel() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.SphereGeometry(0.11, 14, 10), 'shell', 0, -0.06, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 8), 'coral', 0, 0.06, 0));
  g.add(mesh(new THREE.SphereGeometry(0.02, 6, 4), 'led', 0, 0.1, 0));
  return g;
}

/** boombox (base on the ground), userData.bars = equaliser meshes */
export function boomboxModel() {
  const g = new THREE.Group();
  g.name = 'gd_boombox';
  g.add(mesh(new THREE.BoxGeometry(0.78, 0.42, 0.22), 'shell', 0, 0.21, 0));
  g.add(mesh(new THREE.BoxGeometry(0.8, 0.05, 0.24), 'coral', 0, 0.44, 0));
  const handle = mesh(new THREE.TorusGeometry(0.22, 0.025, 6, 18, Math.PI), 'steel', 0, 0.46, 0);
  g.add(handle);
  for (const sx of [-1, 1]) {
    const sp = mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.03, 22), 'speaker', sx * 0.22, 0.2, 0.11);
    sp.rotation.x = Math.PI / 2;
    g.add(sp);
    const cone = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.035, 14), 'steel', sx * 0.22, 0.2, 0.12);
    cone.rotation.x = Math.PI / 2;
    g.add(cone);
    g.userData['cone' + (sx > 0 ? 'R' : 'L')] = cone;
  }
  const bars = [];
  for (let i = 0; i < 5; i++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.1, 0.01).translate(0, 0.05, 0), i % 2 ? mat('glow') : mat('led'));
    b.position.set(-0.055 + i * 0.028, 0.29, 0.115);
    g.add(b);
    bars.push(b);
  }
  g.userData.bars = bars;
  return g;
}

let portalTex = null;
function swirlTexture() {
  if (portalTex) return portalTex;
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      const a = Math.atan2(dy, dx);
      const sw = 0.5 + 0.5 * Math.sin(a * 3 + r * 14);
      const v = r > 1 ? 0 : Math.pow(1 - r, 0.6) * (0.45 + 0.55 * sw);
      const i = (y * S + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.min(255, v * 255) | 0;
      data[i + 3] = r > 1 ? 0 : Math.min(255, (0.35 + v) * 255) | 0;
    }
  }
  portalTex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  portalTex.needsUpdate = true;
  portalTex.colorSpace = THREE.SRGBColorSpace;
  return portalTex;
}

/** portal ring + swirling disc (faces local +z), color 0xff3d71 | 0x2de2e6 */
export function portalModel(color) {
  const g = new THREE.Group();
  g.name = 'gd_portal';
  const ringMat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.07, 10, 48), ringMat);
  ring.scale.y = 1.45;
  g.add(ring);
  const discMat = new THREE.MeshBasicMaterial({ color, map: swirlTexture(), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1.02, 40), discMat);
  disc.scale.y = 1.45;
  g.add(disc);
  g.userData.disc = disc;
  g.userData.own = [ringMat, discMat, ring.geometry, disc.geometry];
  return g;
}

/** grappling hook head */
export function hookModel() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.16, 8), 'steel', 0, 0, 0));
  for (let i = 0; i < 3; i++) {
    const p = mesh(new THREE.ConeGeometry(0.02, 0.14, 6), 'steel', 0, 0, 0);
    const a = (i / 3) * Math.PI * 2;
    p.position.set(Math.cos(a) * 0.05, 0.08, Math.sin(a) * 0.05);
    p.rotation.set(Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9);
    g.add(p);
  }
  return g;
}

/** rope: unit cylinder along +y (scale.y = length) */
export function ropeMesh() {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 6, 1, true).translate(0, 0.5, 0), mat('rope'));
  m.frustumCulled = false;
  return m;
}

/** scanner pulse ring (flat, unit radius) */
export function pulseRing() {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.94, 1, 72),
    new THREE.MeshBasicMaterial({ color: 0x2de2e6, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.frustumCulled = false;
  return m;
}

/** magnet glove ring at the hand */
export function magnetModel() {
  const g = new THREE.Group();
  const t = mesh(new THREE.TorusGeometry(0.07, 0.025, 8, 18, Math.PI * 1.3), 'coral', 0, 0, 0);
  t.rotation.z = Math.PI * 0.85;
  g.add(t);
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.04, 0.05), 'steel', 0.07, -0.04, 0));
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.04, 0.05), 'steel', -0.07, -0.04, 0));
  return g;
}

export function gadgetMaterial(key) {
  return mat(key);
}
