// MUGEN CITY — missions props (module `missions`): collectible cargo (crates, parcels, cases,
// pizza boxes, money bags), fly-through rings and race gates. Shared geometries / materials
// (created once, never disposed); each item is one or two meshes. Items are entities of type
// 'pickup' so the interaction module auto-collects them (also from vehicles), and missions
// check proximity themselves as a fallback.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { groundY, isWater, safe } from './mis_util.js';

let shared = null;

function makeTape(color) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, 128, 128);
  // corrugated / wood-ish streaks
  for (let i = 0; i < 40; i++) {
    g.fillStyle = 'rgba(0,0,0,' + (0.04 + Math.random() * 0.06) + ')';
    g.fillRect(0, Math.random() * 128, 128, 1 + Math.random() * 2);
  }
  g.fillStyle = 'rgba(255,255,255,0.08)';
  g.fillRect(0, 0, 128, 6);
  // tape band
  g.fillStyle = '#d9c38a';
  g.fillRect(54, 0, 20, 128);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(54, 0, 2, 128);
  g.fillRect(72, 0, 2, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function init() {
  if (shared) return shared;
  const box = new THREE.BoxGeometry(1, 1, 1);
  // bevel feel: slightly rounded box via a chamfered geometry is overkill — a thin dark rim mesh
  const ringGeo = new THREE.TorusGeometry(1, 0.09, 10, 48);
  const glowRing = new THREE.TorusGeometry(1, 0.03, 6, 48);
  shared = {
    box,
    ringGeo,
    glowRing,
    mats: {
      crate: new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeTape('#8a6a3f'), roughness: 0.8, metalness: 0.0 }),
      parcel: new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeTape('#b8915a'), roughness: 0.85 }),
      pizza: new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.7 }),
      case: new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.35, metalness: 0.8 }),
      bag: new THREE.MeshStandardMaterial({ color: 0x3b4a2a, roughness: 0.9 }),
      evidence: new THREE.MeshStandardMaterial({ color: 0x8c1d2b, roughness: 0.5, metalness: 0.2 }),
      glow: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffd23f, emissiveIntensity: 2.4, roughness: 0.4 }),
      ring: new THREE.MeshStandardMaterial({ color: 0x0a2a2e, emissive: 0x2de2e6, emissiveIntensity: 2.2, roughness: 0.3, metalness: 0.4 }),
      ringNext: new THREE.MeshStandardMaterial({ color: 0x2a0a14, emissive: 0xff3d71, emissiveIntensity: 2.6, roughness: 0.3, metalness: 0.4 }),
    },
  };
  return shared;
}

const KINDS = {
  crate: { size: [1.1, 0.9, 1.1], mat: 'crate', label: '積み荷' },
  parcel: { size: [0.6, 0.45, 0.5], mat: 'parcel', label: '荷物' },
  pizza: { size: [0.45, 0.08, 0.45], mat: 'pizza', label: 'ピザ' },
  case: { size: [0.55, 0.4, 0.16], mat: 'case', label: 'ケース' },
  bag: { size: [0.6, 0.45, 0.4], mat: 'bag', label: 'バッグ' },
  evidence: { size: [0.42, 0.3, 0.12], mat: 'evidence', label: '証拠' },
};

/**
 * makeItem(kind, pos, {radius, onCollect(item), label, float}) → pickup entity (registered in
 * G.entities, mesh in the scene). Call item.dispose() to remove it.
 */
export function makeItem(kind, pos, opts) {
  const o = opts || {};
  const S = init();
  const K = KINDS[kind] || KINDS.crate;
  const group = new THREE.Group();
  const m = new THREE.Mesh(S.box, S.mats[K.mat]);
  m.scale.set(K.size[0], K.size[1], K.size[2]);
  m.position.y = K.size[1] * 0.5;
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  // glowing band so the item reads from afar and at night
  const band = new THREE.Mesh(S.box, S.mats.glow);
  band.scale.set(K.size[0] * 1.02, 0.05, K.size[2] * 1.02);
  band.position.y = K.size[1] * 0.5;
  group.add(band);
  const water = isWater(pos.x, pos.z) && G.world.waterLevelAt(pos.x, pos.z) > groundY(pos.x, pos.z);
  const y = Number.isFinite(pos.y) ? pos.y : water ? G.world.waterLevelAt(pos.x, pos.z) - K.size[1] * 0.35 : groundY(pos.x, pos.z);
  group.position.set(pos.x, y, pos.z);
  group.rotation.y = Number(pos.yaw) || Math.random() * 6.28;
  if (G.scene) G.scene.add(group);
  const item = {
    type: 'pickup',
    kind,
    name: o.label || K.label,
    pos: new THREE.Vector3(pos.x, y + 0.5, pos.z),
    radius: 0.8,
    alive: true,
    dynamic: false,
    pickupRadius: o.radius || 2.2,
    autoCollect: o.auto !== false,
    collected: false,
    group,
    water,
    baseY: y,
    collect() {
      if (item.collected) return;
      item.collected = true;
      item.alive = false;
      if (G.audio) G.audio.play('pickup', { pos: item.pos, volume: 0.9 });
      if (G.particles) safe(() => G.particles.emit('spark', item.pos, { count: 10 }), 'itemFx');
      safe(o.onCollect, 'item:collect', item);
      item.dispose();
    },
    dispose() {
      if (item._disposed) return;
      item._disposed = true;
      item.alive = false;
      if (group.parent) group.parent.remove(group);
      if (G.entities) G.entities.remove(item);
    },
    // gentle bob / spin, called by the mission runner
    animate(t) {
      group.rotation.y += 0.01;
      if (item.water) group.position.y = item.baseY + Math.sin(t * 1.7 + pos.x) * 0.12;
    },
  };
  if (G.entities) G.entities.add(item);
  return item;
}

/**
 * makeRing(pos, yaw, radius, {next}) → {group, pos, radius, setNext(b), dispose()}: a glowing gate
 * ring standing upright, facing `yaw` (flight rings / race gates).
 */
export function makeRing(pos, yaw, radius, opts) {
  const S = init();
  const g = new THREE.Group();
  const r = radius || 8;
  const ring = new THREE.Mesh(S.ringGeo, S.mats.ring);
  ring.scale.set(r, r, r * 1.6);
  g.add(ring);
  const inner = new THREE.Mesh(S.glowRing, S.mats.ring);
  inner.scale.set(r * 0.86, r * 0.86, r);
  g.add(inner);
  g.position.set(pos.x, pos.y, pos.z);
  g.rotation.y = Number(yaw) || 0;
  if (G.scene) G.scene.add(g);
  const out = {
    group: g,
    pos: new THREE.Vector3(pos.x, pos.y, pos.z),
    radius: r,
    setNext(b) {
      ring.material = b ? S.mats.ringNext : S.mats.ring;
    },
    dispose() {
      if (g.parent) g.parent.remove(g);
    },
  };
  if (opts && opts.next) out.setNext(true);
  return out;
}
