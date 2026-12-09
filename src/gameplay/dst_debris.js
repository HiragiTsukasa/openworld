// MUGEN CITY — destruction helper: materials + the pooled piece renderer / debris bodies.
// Owned by `combat`, used by destruction.js (not a system: no manifest entry).
//
// Every destructible piece and every debris chunk is a box instance in ONE InstancedMesh (plus
// one transparent InstancedMesh for glass panes): intact structure pieces are static instances,
// broken pieces become dynamic Rapier bodies (group DEBRIS, bounded by quality), come to rest,
// lose their body (the instance stays as rubble for a while) and finally shrink away.
// Rubble at rest is still solid: neighbouring chunks share one low static box per 1.6 m cell
// ("heap"), at most 8 / 12 / 18 / 24 of them (the oldest heap goes soft first). Charred pieces
// keep glowing: ember veins for the first minutes and a pale ash rim, so a burnt-down shack
// still reads at night; charred rubble also lies there for minutes instead of seconds.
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
const HEAP_CAPS = { low: 8, medium: 12, high: 18, ultra: 24 }; // static rubble colliders
const HEAP_CELL = 1.6; // m
const HEAP_MAX_H = 0.42; // m: a heap is something to climb over, never a wall
const CHAR_LIFE = 170; // s charred rubble stays (embers fade over the first ~2 minutes)
const CAPACITY = 640;
const GLASS_CAPACITY = 48;
const BURNT = new THREE.Color(0x1b1714);
const KIND_INDEX = { wood: 0, metal: 1, concrete: 2, glass: 3, plastic: 4, cardboard: 5 };

// Surface detail for the one piece material: every instance carries its material kind, the
// shader works in the box's own metres (grain along the longer side of a face, board seams,
// worn metal edges, concrete speckle, sign-board rims, cardboard fluting + tape) and darkens
// the rim of every face so the boxes read as bevelled solids.
const DETAIL_PARS = /* glsl */ `
varying vec3 vDstP;
varying vec3 vDstH;
varying vec3 vDstN;
varying float vDstK;
varying float vDstC;
uniform float uDstTime;
float dstHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float dstNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dstHash(i), dstHash(i + vec2(1.0, 0.0)), f.x), mix(dstHash(i + vec2(0.0, 1.0)), dstHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;
const DETAIL_FRAG = /* glsl */ `
float dstRough = 0.0;
float dstMetal = 0.06;
vec3 dstEmber = vec3(0.0);
{
  vec3 an = abs(vDstN);
  vec2 fp;
  vec2 fh;
  if (an.x > 0.5) { fp = vDstP.zy; fh = vDstH.zy; }
  else if (an.y > 0.5) { fp = vDstP.xz; fh = vDstH.xz; }
  else { fp = vDstP.xy; fh = vDstH.xy; }
  float edge = min(fh.x - abs(fp.x), fh.y - abs(fp.y));
  float rim = 1.0 - smoothstep(0.0, 0.016, edge);
  vec2 g = fh.x >= fh.y ? fp : fp.yx;   // x along the longer side, y across
  vec2 gh = fh.x >= fh.y ? fh : fh.yx;
  float seed = dot(vDstH, vec3(37.1, 17.3, 53.7));
  float n1 = dstNoise(g * vec2(1.6, 30.0) + seed);
  float n2 = dstNoise(fp * 7.0 + seed);
  vec3 c = diffuseColor.rgb;
  if (vDstK < 0.5) {
    c *= 0.84 + 0.26 * n1;
    c *= 0.94 + 0.12 * dstNoise(g * vec2(0.6, 4.0) + seed * 1.7);
    if (gh.y > 0.17) {
      float seam = abs(fract(g.y / 0.14 + 0.5) - 0.5) * 0.14;
      c *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.007, seam));
      c *= 0.93 + 0.14 * dstHash(vec2(floor(g.y / 0.14 + 0.5), seed));
    }
    c *= 1.0 - 0.25 * rim;
    dstRough = 0.05 * n1;
  } else if (vDstK < 1.5) {
    c *= 0.9 + 0.12 * dstNoise(g * vec2(2.5, 70.0) + seed);
    c *= 1.0 - 0.2 * smoothstep(0.55, 0.85, n2);
    c = mix(c, c * 1.3 + 0.05, rim * 0.55);
    dstRough = -0.36 + 0.28 * n2;
    dstMetal = 0.8;
  } else if (vDstK < 2.5) {
    c *= 0.84 + 0.22 * n2 + 0.1 * dstNoise(fp * 46.0 + seed);
    c *= 1.0 - 0.2 * rim;
    dstRough = 0.1;
  } else if (vDstK < 4.5) {
    if (min(fh.x, fh.y) > 0.2) c = mix(c, vec3(0.92), 1.0 - smoothstep(0.035, 0.045, edge));
    c *= 0.96 + 0.06 * n2;
    dstRough = -0.34;
  } else {
    c *= 0.92 + 0.1 * dstNoise(g * vec2(1.5, 110.0) + seed);
    c *= 0.95 + 0.08 * n2;
    if (gh.y > 0.1) c = mix(c, c * 1.16 + vec3(0.05, 0.04, 0.02), (1.0 - smoothstep(0.028, 0.034, abs(g.y))) * 0.75);
    c *= 1.0 - 0.22 * rim;
    dstRough = 0.1;
  }
  if (vDstC > 0.5) {
    // charred: pale ash on the rims and in flecks, ember veins that cool over the first minutes
    float ash = rim * 0.55 + 0.3 * smoothstep(0.62, 0.9, dstNoise(fp * 23.0 + seed * 3.1));
    c = mix(c, vec3(0.47, 0.45, 0.43), clamp(ash, 0.0, 0.75));
    float age = max(0.0, uDstTime - vDstC);
    float heat = exp(-age / 55.0);
    // thin glowing cracks along the grain (iso-lines of a stretched noise), in patches that
    // breathe; most of the piece stays black so it reads as charcoal, not as a hot plate
    float vein = dstNoise(g * vec2(5.0, 16.0) + seed * 5.3);
    float line = 1.0 - smoothstep(0.0, 0.035 + 0.05 * heat, abs(vein - 0.5));
    float glowAt = smoothstep(0.42, 0.7, dstNoise(fp * 2.6 + seed * 1.9));
    float breathe = 0.6 + 0.4 * dstNoise(fp * 3.0 + vec2(uDstTime * 0.7, seed));
    dstEmber = vec3(1.0, 0.27, 0.04) * heat * (line * glowAt * breathe * 2.6 + rim * 0.3 * breathe);
    dstRough = 0.12;
  }
  diffuseColor.rgb = c;
}
`;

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
  // per-instance material kind (its own geometry: the glass mesh shares the plain box)
  const kindAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
  kindAttr.setUsage(THREE.DynamicDrawUsage);
  mesh.geometry = geo.clone();
  mesh.geometry.setAttribute('iKind', kindAttr);
  // per-instance char stamp: 0 = not charred, else the pool clock (s) when it last burnt
  const charAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
  charAttr.setUsage(THREE.DynamicDrawUsage);
  mesh.geometry.setAttribute('iChar', charAttr);
  const uTime = { value: 1 };
  let clock = 1;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float iKind;\nattribute float iChar;\nvarying vec3 vDstP;\nvarying vec3 vDstH;\nvarying vec3 vDstN;\nvarying float vDstK;\nvarying float vDstC;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n#ifdef USE_INSTANCING\n  vDstH = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));\n#else\n  vDstH = vec3(1.0);\n#endif\n  vDstP = position * vDstH;\n  vDstN = normal;\n  vDstK = iKind;\n  vDstC = iChar;'
      );
    sh.uniforms.uDstTime = uTime;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + DETAIL_PARS)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + DETAIL_FRAG)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = clamp(roughnessFactor + dstRough, 0.08, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = dstMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += dstEmber;');
  };
  mat.customProgramCacheKey = () => 'destruction.pieces.detail2';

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
  let heapCap = HEAP_CAPS.high;
  const heaps = new Map(); // cell key → heap {key, members, col, dirty, y}
  const heapOrder = []; // heaps holding a collider, oldest first
  let heapsDirty = false;

  function caps() {
    const q = G.quality ? G.quality.level : 'high';
    bodyCap = BODY_CAPS[q] || BODY_CAPS.high;
    restCap = REST_CAPS[q] || REST_CAPS.high;
    heapCap = HEAP_CAPS[q] || HEAP_CAPS.high;
    mesh.castShadow = q !== 'low';
  }

  // ---- rubble heaps: merged static colliders for chunks at rest ----------------------------------
  function heapDrop(h) {
    if (!h.col) return;
    try {
      if (G.physics) G.physics.remove(h.col);
    } catch (_) {
      /* already gone */
    }
    h.col = null;
    const i = heapOrder.indexOf(h);
    if (i >= 0) heapOrder.splice(i, 1);
  }

  function heapAdd(p) {
    // only chunks worth bumping into (planks, sheets, blocks — not splinters)
    if (p.heap || p.glass || Math.max(p.hx, p.hy, p.hz) < 0.2 || p.hx * p.hy * p.hz < 0.0004) return;
    const cx = Math.floor(p.pos.x / HEAP_CELL);
    const cz = Math.floor(p.pos.z / HEAP_CELL);
    const key = (cx + 32768) * 65536 + (cz + 32768);
    let h = heaps.get(key);
    if (!h) {
      h = { key, cx, cz, members: [], col: null, dirty: true };
      heaps.set(key, h);
    }
    h.members.push(p);
    h.dirty = true;
    p.heap = h;
    heapsDirty = true;
  }

  function heapRemove(p) {
    const h = p.heap;
    if (!h) return;
    p.heap = null;
    const i = h.members.indexOf(p);
    if (i >= 0) h.members.splice(i, 1);
    h.dirty = true;
    heapsDirty = true;
  }

  function heapBuild(h) {
    h.dirty = false;
    heapDrop(h);
    const P = G.physics;
    const n = h.members.length;
    if (!n) {
      heaps.delete(h.key);
      return;
    }
    if (!P || !P.addStatic || !P.RAPIER) return;
    // the heap's box: the members' footprint inside the cell, as high as they lie on average
    const x0 = h.cx * HEAP_CELL - 0.25;
    const z0 = h.cz * HEAP_CELL - 0.25;
    const x1 = x0 + HEAP_CELL + 0.5;
    const z1 = z0 + HEAP_CELL + 0.5;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9, top = 0;
    for (let i = 0; i < n; i++) {
      const m = h.members[i];
      const e = _m.makeRotationFromQuaternion(m.quat).elements;
      const ex = Math.abs(e[0]) * m.hx + Math.abs(e[4]) * m.hy + Math.abs(e[8]) * m.hz;
      const ey = Math.abs(e[1]) * m.hx + Math.abs(e[5]) * m.hy + Math.abs(e[9]) * m.hz;
      const ez = Math.abs(e[2]) * m.hx + Math.abs(e[6]) * m.hy + Math.abs(e[10]) * m.hz;
      minX = Math.min(minX, Math.max(x0, m.pos.x - ex));
      maxX = Math.max(maxX, Math.min(x1, m.pos.x + ex));
      minZ = Math.min(minZ, Math.max(z0, m.pos.z - ez));
      maxZ = Math.max(maxZ, Math.min(z1, m.pos.z + ez));
      minY = Math.min(minY, m.pos.y - ey);
      top += m.pos.y + ey;
    }
    const hgt = Math.min(HEAP_MAX_H, top / n - minY);
    if (!(hgt >= 0.09) || maxX - minX < 0.25 || maxZ - minZ < 0.25 || !Number.isFinite(minY)) return;
    // at the cap the oldest heap goes soft (its rubble is the next to fade anyway)
    while (heapOrder.length >= heapCap && heapOrder.length) heapDrop(heapOrder[0]);
    if (heapCap <= 0) return;
    try {
      _p.set((minX + maxX) * 0.5, minY + hgt * 0.5, (minZ + maxZ) * 0.5);
      h.col = P.addStatic(P.RAPIER.ColliderDesc.cuboid((maxX - minX) * 0.5, hgt * 0.5, (maxZ - minZ) * 0.5).setFriction(0.9), { pos: _p }) || null;
    } catch (_) {
      h.col = null;
    }
    if (h.col) heapOrder.push(h);
  }

  function heapsUpdate() {
    heapsDirty = false;
    for (const h of heaps.values()) if (h.dirty) heapBuild(h);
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
    kindAttr.array[p.slot] = KIND_INDEX[p.material] || 0;
    kindAttr.needsUpdate = true;
    charAttr.array[p.slot] = p.charT || 0;
    charAttr.needsUpdate = true;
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
    heapRemove(p);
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
        if (!p.glass) writeColor(last);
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
    const p = freeList.pop() || { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), hx: 0, hy: 0, hz: 0, color: 0, material: 'wood', glass: false, slot: -1, body: null, alive: false, k: 1, age: 0, life: 0, owner: null, rest: 0, charT: 0, heap: null };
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
    p.charT = 0;
    p.heap = null;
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
    heapRemove(p);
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
    // charred rubble is the scene of a fire: it lies (and glows) for minutes
    p.life = Math.max(p.life, p.age + (p.charT > 0 ? CHAR_LIFE * (0.85 + Math.random() * 0.3) : 6));
    resting.push(p);
    heapAdd(p);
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
      // long-lived (charred) rubble does not outlive the player's interest in the place
      if (left <= 0 || (pl && p.age > 8 && (p.pos.x - pl.x) * (p.pos.x - pl.x) + (p.pos.z - pl.z) * (p.pos.z - pl.z) > 240 * 240)) {
        free(p);
        continue;
      }
      if (left < 0.6) {
        p.k = Math.max(0.02, left / 0.6);
        write(p);
      }
    }
    clock += dt;
    uTime.value = clock;
    if (heapsDirty) heapsUpdate();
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
      p.charT = clock; // (re)heated: the ember glow starts over
      writeColor(p);
    },
    get bodies() {
      return dynamic.length;
    },
    get bodyCap() {
      return bodyCap;
    },
    stats() {
      let charred = 0;
      for (let i = 0; i < resting.length; i++) if (resting[i].charT > 0) charred++;
      return { instances: items.length, glass: glassItems.length, bodies: dynamic.length, bodyCap, resting: resting.length, restCap, capacity: CAPACITY, heaps: heaps.size, rubbleColliders: heapOrder.length, rubbleCap: heapCap, charred };
    },
    /** removes flying chunks and rubble (structure pieces stay) */
    clearDebris() {
      for (let i = dynamic.length - 1; i >= 0; i--) free(dynamic[i]);
      for (let i = resting.length - 1; i >= 0; i--) free(resting[i]);
      heapsUpdate();
    },
    dispose() {
      for (let i = items.length - 1; i >= 0; i--) free(items[i]);
      for (let i = glassItems.length - 1; i >= 0; i--) free(glassItems[i]);
      heapsUpdate();
      if (mesh.parent) mesh.parent.remove(mesh);
      if (glassMesh.parent) glassMesh.parent.remove(glassMesh);
      mesh.geometry.dispose();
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
