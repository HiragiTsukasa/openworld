// MUGEN CITY — destruction helper: materials + the pooled piece renderer / debris bodies.
// Owned by `combat`, used by destruction.js (not a system: no manifest entry).
//
// Every destructible piece and every debris chunk is a box instance in ONE InstancedMesh (plus
// one transparent InstancedMesh for glass panes): intact structure pieces are static instances,
// broken pieces become dynamic Rapier bodies (group DEBRIS, bounded by quality), come to rest,
// lose their body (the instance stays as rubble for a while) and finally shrink away.
//
//   MATERIALS[name] → {colors, rough, metal, density, fx, sound, breakSound, shape, bulletMul, …}
//   createPieces() → pool {add(…) → piece, toDebris(piece, vel, ang), spawnChunk(…), free(piece),
//                          update(dt), clear(), stats(), dispose()}

import * as THREE from 'three';
import { G } from '../core/game.js';

export const MATERIALS = {
  wood: { colors: [0x8a6a44, 0x7a5a36, 0x9b7b52, 0x6e5030], rough: 0.86, metal: 0, density: 520, fx: 'wood', sound: 'hit_wood', breakSound: 'crash_small', shape: 'plank', bulletMul: 0.7, flammable: true, impact: 'wood' },
  metal: { colors: [0x8b9198, 0x70767d, 0x9aa0a6, 0x5f656c], rough: 0.5, metal: 0.75, density: 2400, fx: 'spark', sound: 'hit_metal', breakSound: 'crash_big', shape: 'sheet', bulletMul: 0.22, impact: 'metal' },
  concrete: { colors: [0x9a9a96, 0x86867f, 0xaaa9a2, 0x77776f], rough: 0.95, metal: 0, density: 2100, fx: 'concrete', sound: 'crash_small', breakSound: 'crash_big', shape: 'chunk', bulletMul: 0.25, impact: 'concrete' },
  glass: { colors: [0xbfe6ee, 0xa8d8e4, 0xd4f0f4], rough: 0.12, metal: 0.1, density: 900, fx: 'glass', sound: 'hit_glass', breakSound: 'glass_break', shape: 'shard', bulletMul: 4, impact: 'glass' },
  plastic: { colors: [0xd8d8d2, 0x3d6fb4, 0xc8442e, 0xe2b93c], rough: 0.6, metal: 0, density: 350, fx: 'debris', sound: 'hit_wood', breakSound: 'crash_small', shape: 'bit', bulletMul: 0.9, impact: 'concrete' },
  cardboard: { colors: [0xb08d5e, 0xa07c4e, 0xbf9c6c], rough: 0.95, metal: 0, density: 120, fx: 'dust', sound: 'punch', breakSound: 'punch', shape: 'flap', bulletMul: 1.2, flammable: true, impact: 'wood' },
};

const BODY_CAPS = { low: 14, medium: 24, high: 40, ultra: 60 };
const REST_CAPS = { low: 30, medium: 60, high: 110, ultra: 160 };
const CAPACITY = 640;
const GLASS_CAPACITY = 48;
const BURNT = new THREE.Color(0x1b1714);

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _e = new THREE.Euler();
const _lv = { x: 0, y: 0, z: 0 };
const _av = { x: 0, y: 0, z: 0 };

function validBody(b) {
  try {
    return !!b && (typeof b.isValid !== 'function' || b.isValid());
  } catch (_) {
    return false;
  }
}

export function materialOf(name) {
  return MATERIALS[name] || MATERIALS.concrete;
}

/** chunk half extents (m) for a material shape, scaled by `size` */
function chunkDims(shape, size, out) {
  const r = Math.random;
  switch (shape) {
    case 'plank':
      return out.set(0.03 + r() * 0.03, 0.012 + r() * 0.012, 0.14 + r() * 0.22).multiplyScalar(size);
    case 'sheet':
      return out.set(0.1 + r() * 0.14, 0.008 + r() * 0.006, 0.12 + r() * 0.2).multiplyScalar(size);
    case 'shard':
      return out.set(0.04 + r() * 0.07, 0.005, 0.05 + r() * 0.09).multiplyScalar(size);
    case 'flap':
      return out.set(0.1 + r() * 0.1, 0.006, 0.12 + r() * 0.12).multiplyScalar(size);
    case 'bit':
      return out.set(0.03 + r() * 0.05, 0.02 + r() * 0.04, 0.04 + r() * 0.07).multiplyScalar(size);
    default:
      return out.set(0.06 + r() * 0.1, 0.05 + r() * 0.08, 0.06 + r() * 0.11).multiplyScalar(size);
  }
}

export function createPieces() {
  const geo = new THREE.BoxGeometry(2, 2, 2); // unit half extents → instance scale = half extents
  const mat = new THREE.MeshStandardMaterial({ name: 'destruction.pieces', color: 0xffffff, roughness: 0.82, metalness: 0.08 });
  const mesh = new THREE.InstancedMesh(geo, mat, CAPACITY);
  mesh.name = 'destruction.pieces';
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.visible = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, _c.set(0xffffff));
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);

  const glassMat = new THREE.MeshStandardMaterial({ name: 'destruction.glass', color: 0x9fd4e2, roughness: 0.05, metalness: 0.55, transparent: true, opacity: 0.46, depthWrite: false, envMapIntensity: 1.6 });
  const glassMesh = new THREE.InstancedMesh(geo, glassMat, GLASS_CAPACITY);
  glassMesh.name = 'destruction.glass';
  glassMesh.count = 0;
  glassMesh.frustumCulled = false;
  glassMesh.visible = false;
  glassMesh.renderOrder = 3;

  const items = []; // opaque pieces by instance slot
  const glassItems = [];
  const dynamic = []; // pieces with a body
  const resting = []; // rubble without a body (shrinks away at the end of its life)
  const freeList = [];
  let dirty = false;
  let glassDirty = false;
  let bodyCap = BODY_CAPS.high;
  let restCap = REST_CAPS.high;

  function caps() {
    const q = G.quality ? G.quality.level : 'high';
    bodyCap = BODY_CAPS[q] || BODY_CAPS.high;
    restCap = REST_CAPS[q] || REST_CAPS.high;
    mesh.castShadow = q !== 'low';
  }

  function write(p) {
    const list = p.glass ? glassItems : items;
    const target = p.glass ? glassMesh : mesh;
    if (p.slot < 0 || list[p.slot] !== p) return;
    _s.set(p.hx * p.k, p.hy * p.k, p.hz * p.k);
    _m.compose(p.pos, p.quat, _s);
    target.setMatrixAt(p.slot, _m);
    if (p.glass) glassDirty = true;
    else dirty = true;
  }

  function writeColor(p) {
    if (p.glass || p.slot < 0) return;
    mesh.setColorAt(p.slot, _c.setHex(p.color));
    mesh.instanceColor.needsUpdate = true;
  }

  function removeBody(p) {
    const b = p.body;
    p.body = null;
    if (b && G.physics && validBody(b)) {
      try {
        G.physics.remove(b);
      } catch (_) {
        /* already gone */
      }
    }
    const i = dynamic.indexOf(p);
    if (i >= 0) dynamic.splice(i, 1);
  }

  function free(p) {
    if (!p || !p.alive) return;
    p.alive = false;
    removeBody(p);
    let i = resting.indexOf(p);
    if (i >= 0) resting.splice(i, 1);
    const list = p.glass ? glassItems : items;
    const target = p.glass ? glassMesh : mesh;
    const slot = p.slot;
    if (slot >= 0 && list[slot] === p) {
      const last = list.pop();
      if (last !== p) {
        list[slot] = last;
        last.slot = slot;
        write(last);
        if (!p.glass) {
          mesh.setColorAt(slot, _c.setHex(last.color));
          mesh.instanceColor.needsUpdate = true;
        }
      }
      target.count = list.length;
      target.visible = list.length > 0;
      if (p.glass) glassDirty = true;
      else dirty = true;
    }
    p.slot = -1;
    p.owner = null;
    freeList.push(p);
  }

  /**
   * add(x, y, z, quat, hx, hy, hz, color, material, glass) → piece (static instance) | null when
   * the instance pool is full.
   */
  function add(x, y, z, quat, hx, hy, hz, color, material, glass) {
    const list = glass ? glassItems : items;
    if (list.length >= (glass ? GLASS_CAPACITY : CAPACITY)) {
      // recycle the oldest rubble before refusing
      if (!glass && resting.length) free(resting[0]);
      if (list.length >= (glass ? GLASS_CAPACITY : CAPACITY)) return null;
    }
    const p = freeList.pop() || { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), hx: 0, hy: 0, hz: 0, color: 0, material: 'wood', glass: false, slot: -1, body: null, alive: false, k: 1, age: 0, life: 0, owner: null, rest: 0 };
    p.pos.set(x, y, z);
    if (quat) p.quat.copy(quat);
    else p.quat.identity();
    p.hx = hx;
    p.hy = hy;
    p.hz = hz;
    p.color = color;
    p.material = material;
    p.glass = !!glass;
    p.body = null;
    p.alive = true;
    p.k = 1;
    p.age = 0;
    p.life = 0;
    p.rest = 0;
    p.owner = null;
    p.slot = list.length;
    list.push(p);
    const target = glass ? glassMesh : mesh;
    target.count = list.length;
    target.visible = true;
    write(p);
    writeColor(p);
    return p;
  }

  /**
   * toDebris(piece, vel, ang, life=9) → true. The piece gets a dynamic body (cuboid of its own
   * size) and flies. At the body cap the oldest chunk that has had its flight makes room (it stays
   * as rubble when it lies still, else it is gone); when every body is brand new (one blast
   * released more pieces than the budget) the call returns false and the caller drops the piece.
   */
  function toDebris(p, vel, ang, life) {
    if (!p || !p.alive || p.glass) return false;
    const P = G.physics;
    if (!P || !P.addBody || !P.RAPIER) return false;
    if (p.body) return true;
    while (dynamic.length >= bodyCap) {
      const old = dynamic[0];
      if (old.age < 0.6) return false;
      let slow = true;
      try {
        const lv = old.body && old.body.linvel ? old.body.linvel() : null;
        slow = !lv || lv.x * lv.x + lv.y * lv.y + lv.z * lv.z < 2;
      } catch (_) {
        slow = true;
      }
      settle(old, slow);
    }
    let i = resting.indexOf(p);
    if (i >= 0) resting.splice(i, 1);
    const R = P.RAPIER;
    const hx = Math.max(0.012, p.hx);
    const hy = Math.max(0.012, p.hy);
    const hz = Math.max(0.012, p.hz);
    const md = materialOf(p.material);
    const mass = Math.max(0.15, Math.min(400, hx * hy * hz * 8 * md.density));
    let body = null;
    try {
      body = P.addBody({
        type: 'dynamic',
        pos: p.pos,
        rot: p.quat,
        colliders: [R.ColliderDesc.cuboid(hx, hy, hz).setRestitution(p.material === 'metal' ? 0.3 : 0.18).setFriction(0.75)],
        mass,
        linearDamping: 0.12,
        angularDamping: 0.6,
        groups: 'DEBRIS',
        linvel: vel || undefined,
        angvel: ang || undefined,
      });
    } catch (_) {
      body = null;
    }
    if (!body) return false;
    p.body = body;
    p.age = 0;
    p.rest = 0;
    p.life = life > 0 ? life : 9;
    dynamic.push(p);
    return true;
  }

  /** the body goes, the chunk stays where it lies */
  function settle(p, keep) {
    removeBody(p);
    if (!keep) {
      free(p);
      return;
    }
    p.life = Math.max(p.life, p.age + 6);
    resting.push(p);
    while (resting.length > restCap) free(resting[0]);
  }

  /**
   * spawnChunk(pos, material, size, vel, ang, color, life) → piece | null: a new random chunk of
   * the material's shape, already flying.
   */
  function spawnChunk(pos, material, size, vel, ang, color, life) {
    const md = materialOf(material);
    chunkDims(md.shape, size > 0 ? size : 1, _s);
    _e.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    _q.setFromEuler(_e);
    const hx = _s.x;
    const hy = _s.y;
    const hz = _s.z;
    const col = color !== undefined && color !== null ? color : md.colors[(Math.random() * md.colors.length) | 0];
    const p = add(pos.x, pos.y, pos.z, _q, hx, hy, hz, col, material, false);
    if (!p) return null;
    if (!toDebris(p, vel, ang, life)) {
      free(p);
      return null;
    }
    return p;
  }

  function update(dt) {
    const pl = G.player && G.player.pos ? G.player.pos : null;
    for (let i = dynamic.length - 1; i >= 0; i--) {
      const p = dynamic[i];
      const b = p.body;
      if (!validBody(b)) {
        p.body = null;
        dynamic.splice(i, 1);
        free(p);
        continue;
      }
      p.age += dt;
      const t = b.translation();
      const r = b.rotation();
      p.pos.set(t.x, t.y, t.z);
      p.quat.set(r.x, r.y, r.z, r.w);
      write(p);
      const far = pl && (t.x - pl.x) * (t.x - pl.x) + (t.z - pl.z) * (t.z - pl.z) > 80 * 80;
      if (far || t.y < -60 || !Number.isFinite(t.y)) {
        settle(p, false);
        continue;
      }
      // at rest (or old): drop the body, keep the rubble
      if (b.isSleeping()) p.rest += dt * 4;
      else {
        const v = b.linvel();
        if (v.x * v.x + v.y * v.y + v.z * v.z < 0.05) p.rest += dt;
        else p.rest = 0;
      }
      if (p.rest > 0.8 || p.age > p.life) settle(p, true);
    }
    for (let i = resting.length - 1; i >= 0; i--) {
      const p = resting[i];
      p.age += dt;
      const left = p.life - p.age;
      if (left <= 0) {
        free(p);
        continue;
      }
      if (left < 0.6) {
        p.k = Math.max(0.02, left / 0.6);
        write(p);
      }
    }
    if (dirty) {
      mesh.instanceMatrix.needsUpdate = true;
      dirty = false;
    }
    if (glassDirty) {
      glassMesh.instanceMatrix.needsUpdate = true;
      glassDirty = false;
    }
  }

  caps();
  if (G.scene) {
    G.scene.add(mesh);
    G.scene.add(glassMesh);
  }

  return {
    mesh,
    glassMesh,
    add,
    free,
    toDebris,
    spawnChunk,
    update,
    caps,
    write,
    /** darken a piece (charred wood) */
    char(p, k) {
      if (!p || !p.alive || p.glass) return;
      p.color = _c.setHex(p.color).lerp(BURNT, k).getHex();
      writeColor(p);
    },
    get bodies() {
      return dynamic.length;
    },
    get bodyCap() {
      return bodyCap;
    },
    stats() {
      return { instances: items.length, glass: glassItems.length, bodies: dynamic.length, bodyCap, resting: resting.length, restCap, capacity: CAPACITY };
    },
    /** removes flying chunks and rubble (structure pieces stay) */
    clearDebris() {
      for (let i = dynamic.length - 1; i >= 0; i--) free(dynamic[i]);
      for (let i = resting.length - 1; i >= 0; i--) free(resting[i]);
    },
    dispose() {
      for (let i = items.length - 1; i >= 0; i--) free(items[i]);
      for (let i = glassItems.length - 1; i >= 0; i--) free(glassItems[i]);
      if (mesh.parent) mesh.parent.remove(mesh);
      if (glassMesh.parent) glassMesh.parent.remove(glassMesh);
      geo.dispose();
      mat.dispose();
      glassMat.dispose();
    },
    _lv,
    _av,
    _p,
  };
}

export default createPieces;
