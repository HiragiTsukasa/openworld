// MUGEN CITY — decals (G.decals, ARCHITECTURE §17). Owner: fx module.
//
// 1) Surface decals: ONE instanced mesh of lit (MeshStandardMaterial) quads aligned to the
//    surface normal with polygon offset, using a procedural 4 × 4 decal atlas (albedo + normal
//    map). Per instance: atlas cell, tint, opacity, roughness / metalness / normal strength,
//    birth + life (fade-out in the shader — no per-frame CPU work). Ring buffer capped by
//    G.quality 'decalCap' (the oldest decal is recycled). Ground decals (scorch, blood, oil,
//    water, mud) snap to the surface below with a physics ray (fallback G.world.groundAt) and
//    tilt to the terrain slope; explosions in mid-air leave no scorch.
// 2) Skid marks: ribbon strips per key (one per wheel) in ONE multiply-blended mesh with a global
//    quad budget (ring buffer: the oldest marks are overwritten), fading out over ~90 s.
//
//   G.decals.add(kind, pos, normal, size, {color, rotation, life, opacity, variant, exact})
//        → handle {kind, pos, normal, size, alive, remove()}
//        kinds: bullet scorch blood oil crack paint water (+ mud glass)
//   G.decals.skid(key, pos, width=0.22, intensity=1)   continuous strip keyed per wheel
//   G.decals.skidEnd(key)

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { FOG_FUNC_GLSL, FOG_UNIFORMS } from './atmosphere.js';
import { buildDecalAtlas, DECAL_CELLS, DECAL_GRID, runSync } from './fx_atlas.js';
import { addRange } from './fx_util.js';

const KIND = {
  bullet: { cells: [0, 1, 2], size: 0.12, life: 150, rough: 0.85, metal: 0, normal: 1.4, snap: false },
  scorch: { cells: [3, 4], size: 3, life: 200, rough: 0.95, metal: 0, normal: 0.6, snap: true },
  blood: { cells: [5, 6, 7], size: 0.8, life: 120, rough: 0.22, metal: 0, normal: 0.6, snap: true },
  oil: { cells: [8], size: 1.4, life: 300, rough: 0.08, metal: 0.2, normal: 0, snap: true },
  crack: { cells: [9, 10], size: 1.2, life: 200, rough: 0.9, metal: 0, normal: 1.6, snap: false },
  paint: { cells: [11, 12], size: 0.8, life: 300, rough: 0.4, metal: 0, normal: 0.8, snap: false, color: 0xff3d71 },
  water: { cells: [13], size: 1.2, life: 45, rough: 0.06, metal: 0, normal: 0, snap: true },
  mud: { cells: [14], size: 1.0, life: 150, rough: 0.7, metal: 0, normal: 1.0, snap: true },
  glass: { cells: [15], size: 1.0, life: 150, rough: 0.05, metal: 0.4, normal: 0.8, snap: true },
};
const KINDS = ['bullet', 'scorch', 'blood', 'oil', 'crack', 'paint', 'water', 'mud', 'glass'];
const NULL_HANDLE = Object.freeze({ kind: '', pos: null, normal: null, size: 0, alive: false, remove() {} });

// ------------------------------------------------------------------------------------------------
// surface decals
// ------------------------------------------------------------------------------------------------

let cap = 0;
let mesh = null;
let geo = null;
let mat = null;
let atlasMap = null;
let atlasNormal = null;
let aUv = null;
let aCol = null;
let aPbr = null;
let aTime = null;
let cursor = 0;
let used = 0;
let maxDeath = -1;
let dirtyLo = Infinity;
let dirtyHi = -1;
let clock = 0;
let built = false;
let slots = [];
const warned = new Set();
const decalUniforms = { uDecalTime: { value: 0 } };

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _s = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Color();
const Z = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);

function groundAt(x, z) {
  const w = G.world;
  try {
    if (w && typeof w.groundAt === 'function') return w.groundAt(x, z);
    if (w && typeof w.heightAt === 'function') return w.heightAt(x, z);
  } catch (_) {
    /* ignore */
  }
  return NaN;
}

function decalCap() {
  let c = 128;
  try {
    c = (G.quality && G.quality.get && G.quality.get('decalCap')) || 128;
  } catch (_) {
    c = 128;
  }
  return Math.max(32, Math.min(1024, c | 0));
}

function makeMaterial() {
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: atlasMap,
    normalMap: atlasNormal,
    roughness: 1,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uDecalTime = decalUniforms.uDecalTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 iUv;\nattribute vec4 iCol;\nattribute vec3 iPbr;\nattribute vec2 iTime;\nuniform float uDecalTime;\nvarying vec4 vDCol;\nvarying vec3 vDPbr;')
      .replace(
        '#include <uv_vertex>',
        '#include <uv_vertex>\n vMapUv = iUv.xy + uv * iUv.zw;\n vNormalMapUv = vMapUv;\n float dLeft = iTime.x + iTime.y - uDecalTime;\n vDCol = iCol;\n vDCol.a *= clamp(dLeft / max(min(iTime.y * 0.25, 6.0), 0.05), 0.0, 1.0);\n vDPbr = iPbr;'
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vDCol;\nvarying vec3 vDPbr;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor *= vDCol;\n if (diffuseColor.a < 0.004) discard;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vDPbr.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vDPbr.y;')
      .replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * vDPbr.z;');
  };
  m.customProgramCacheKey = () => 'fx_decal_v1';
  return m;
}

function inst(name, size) {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute(name, a);
  return a;
}

function buildDecals() {
  cap = decalCap();
  geo = new THREE.PlaneGeometry(1, 1);
  aUv = inst('iUv', 4);
  aCol = inst('iCol', 4);
  aPbr = inst('iPbr', 3);
  aTime = inst('iTime', 2);
  if (!mat) mat = makeMaterial();
  mesh = new THREE.InstancedMesh(geo, mat, cap);
  mesh.name = 'fx.decals';
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.renderOrder = -1;
  mesh.visible = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  slots = new Array(cap).fill(null);
  cursor = 0;
  used = 0;
  maxDeath = -1;
  if (G.scene) G.scene.add(mesh);
}

function disposeDecals() {
  if (!mesh) return;
  for (let i = 0; i < slots.length; i++) if (slots[i]) slots[i].alive = false;
  if (mesh.parent) mesh.parent.remove(mesh);
  geo.dispose();
  mesh.dispose();
  mesh = null;
}

function markDirty(i) {
  if (i < dirtyLo) dirtyLo = i;
  if (i > dirtyHi) dirtyHi = i;
}

function flushDecals() {
  if (dirtyHi < 0 || !mesh) return;
  const lo = dirtyLo;
  const n = dirtyHi - lo + 1;
  addRange(mesh.instanceMatrix, lo * 16, n * 16);
  addRange(aUv, lo * 4, n * 4);
  addRange(aCol, lo * 4, n * 4);
  addRange(aPbr, lo * 3, n * 3);
  addRange(aTime, lo * 2, n * 2);
  mesh.count = used;
  dirtyLo = Infinity;
  dirtyHi = -1;
}

function removeSlot(h) {
  if (!h.alive) return;
  h.alive = false;
  const i = h._slot;
  if (i >= 0 && slots[i] === h) {
    slots[i] = null;
    aTime.setXY(i, 0, 0);
    markDirty(i);
  }
}

function handleRemove() {
  removeSlot(this);
}

/** surface snap for ground decals: physics ray down, fallback terrain height. → false = skip */
function snapToGround(pos, size, outP, outN) {
  const ph = G.physics;
  const reach = Math.max(1.5, size * 0.6 + 1);
  if (ph && typeof ph.raycast === 'function') {
    try {
      _a.set(pos.x, pos.y + 0.6, pos.z);
      const groups = ph.GROUPS ? (ph.GROUPS.TERRAIN | ph.GROUPS.STATIC) : undefined;
      const hit = ph.raycast(_a, _b.set(0, -1, 0), reach + 0.6, groups !== undefined ? { groups } : undefined);
      if (hit && hit.point) {
        outP.set(hit.point.x, hit.point.y, hit.point.z);
        if (hit.normal && hit.normal.y > 0.3) outN.set(hit.normal.x, hit.normal.y, hit.normal.z).normalize();
        else outN.copy(UP);
        return true;
      }
    } catch (_) {
      /* fall back */
    }
  }
  const gy = groundAt(pos.x, pos.z);
  if (!Number.isFinite(gy) || pos.y - gy > reach || gy - pos.y > reach) return false;
  outP.set(pos.x, gy, pos.z);
  outN.copy(UP);
  return true;
}

/** large ground decals: tilt to the terrain best-fit plane (4 samples) and lift over bumps */
function conformToTerrain(p, n, size) {
  const h = size * 0.45;
  const gc = groundAt(p.x, p.z);
  if (!Number.isFinite(gc) || Math.abs(gc - p.y) > 0.4) return; // not on terrain (roof, deck)
  const hx0 = groundAt(p.x - h, p.z);
  const hx1 = groundAt(p.x + h, p.z);
  const hz0 = groundAt(p.x, p.z - h);
  const hz1 = groundAt(p.x, p.z + h);
  if (![hx0, hx1, hz0, hz1].every(Number.isFinite)) return;
  n.set(hx0 - hx1, 2 * h, hz0 - hz1).normalize();
  const dev = Math.max(Math.abs(hx0 + hx1 - 2 * gc), Math.abs(hz0 + hz1 - 2 * gc)) * 0.5;
  p.y = gc + Math.min(0.35, dev);
}

// ------------------------------------------------------------------------------------------------
// skid marks
// ------------------------------------------------------------------------------------------------

const SKID_VERT = /* glsl */ `
attribute vec4 aSkid; // u, v (m), intensity, birth
uniform float uTime;
uniform float uLife;
varying vec3 vS;
varying vec2 vFog;
${FOG_FUNC_GLSL}
void main() {
  float age = uTime - aSkid.w;
  float fade = 1.0 - smoothstep(uLife * 0.55, uLife, age);
  vS = vec3(aSkid.x, aSkid.y, aSkid.z * fade);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vFog = vec2(0.0);
  if (mgFogR.y > 0.0) {
    vec3 wv = position - cameraPosition;
    vFog.x = mgFogFactor(wv, cameraPosition.y);
  }
}`;
const SKID_FRAG = /* glsl */ `
varying vec3 vS;
varying vec2 vFog;
float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  float u = vS.x;
  float edge = smoothstep(0.0, 0.2, u) * smoothstep(1.0, 0.8, u);
  float tread = 0.78 + 0.22 * sin(u * 37.0);
  float cell = floor(vS.y * 6.0);
  float along = mix(h1(cell), h1(cell + 1.0), fract(vS.y * 6.0));
  float a = clamp(vS.z, 0.0, 1.0) * edge * tread * (0.7 + 0.3 * along) * 0.62;
  a *= 1.0 - vFog.x;
  vec3 mark = vec3(0.07, 0.068, 0.066);
  gl_FragColor = vec4(mix(vec3(1.0), mark, a), 1.0);
}`;

let skidQuads = 0;
let skidMesh = null;
let skidGeo = null;
let skidPos = null;
let skidData = null;
let skidCursor = 0;
let skidUsed = 0;
let skidLo = Infinity;
let skidHi = -1;
let skidLast = -1;
const skidUniforms = Object.assign({ uTime: { value: 0 }, uLife: { value: 90 } }, FOG_UNIFORMS);
const skids = new Map();
const skidFree = [];
const SKID_MIN = 0.28;

function skidBudget() {
  const lvl = G.quality && G.quality.level;
  return lvl === 'low' ? 600 : lvl === 'medium' ? 1200 : lvl === 'ultra' ? 3200 : 2000;
}

function buildSkids() {
  skidQuads = skidBudget();
  skidGeo = new THREE.BufferGeometry();
  skidPos = new Float32Array(skidQuads * 12);
  skidData = new Float32Array(skidQuads * 16);
  const pa = new THREE.BufferAttribute(skidPos, 3).setUsage(THREE.DynamicDrawUsage);
  const da = new THREE.BufferAttribute(skidData, 4).setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute('position', pa);
  skidGeo.setAttribute('aSkid', da);
  const idx = new Uint32Array(skidQuads * 6);
  for (let q = 0; q < skidQuads; q++) {
    const v = q * 4;
    idx.set([v, v + 1, v + 2, v, v + 2, v + 3], q * 6);
  }
  skidGeo.setIndex(new THREE.BufferAttribute(idx, 1));
  skidGeo.setDrawRange(0, 0);
  skidGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
  const m = new THREE.ShaderMaterial({
    name: 'fx.skids',
    vertexShader: SKID_VERT,
    fragmentShader: SKID_FRAG,
    uniforms: skidUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcColorFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
  });
  skidMesh = new THREE.Mesh(skidGeo, m);
  skidMesh.name = 'fx.skids';
  skidMesh.frustumCulled = false;
  skidMesh.renderOrder = -2;
  skidMesh.visible = false;
  if (G.scene) G.scene.add(skidMesh);
}

function newSkidState() {
  return skidFree.pop() || { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, has: false, edge: false, v: 0, t: 0, inten: 1, width: 0.22 };
}

function writeSkidQuad(st, x, y, z, nx, nz, inten) {
  const q = skidCursor;
  skidCursor = q + 1 >= skidQuads ? 0 : q + 1;
  if (q + 1 > skidUsed) skidUsed = q + 1;
  if (q < skidLo) skidLo = q;
  if (q > skidHi) skidHi = q;
  skidLast = clock;
  const P = skidPos;
  const D = skidData;
  const p = q * 12;
  const d = q * 16;
  const y0 = st.ly + 0.03;
  const y1 = y + 0.03;
  // v0 = prev L, v1 = prev R, v2 = new R, v3 = new L
  P[p] = st.lx;
  P[p + 1] = y0;
  P[p + 2] = st.lz;
  P[p + 3] = st.rx;
  P[p + 4] = st.ry + 0.03;
  P[p + 5] = st.rz;
  P[p + 6] = x - nx;
  P[p + 7] = y1;
  P[p + 8] = z - nz;
  P[p + 9] = x + nx;
  P[p + 10] = y1;
  P[p + 11] = z + nz;
  const v1 = st.v + Math.sqrt((x - st.x) * (x - st.x) + (z - st.z) * (z - st.z));
  D[d] = 0;
  D[d + 1] = st.v;
  D[d + 2] = st.inten;
  D[d + 3] = clock;
  D[d + 4] = 1;
  D[d + 5] = st.v;
  D[d + 6] = st.inten;
  D[d + 7] = clock;
  D[d + 8] = 1;
  D[d + 9] = v1;
  D[d + 10] = inten;
  D[d + 11] = clock;
  D[d + 12] = 0;
  D[d + 13] = v1;
  D[d + 14] = inten;
  D[d + 15] = clock;
  st.v = v1;
}

function flushSkids() {
  if (skidHi < 0) return;
  const pa = skidGeo.attributes.position;
  const da = skidGeo.attributes.aSkid;
  addRange(pa, skidLo * 12, (skidHi - skidLo + 1) * 12);
  addRange(da, skidLo * 16, (skidHi - skidLo + 1) * 16);
  skidGeo.setDrawRange(0, skidUsed * 6);
  skidLo = Infinity;
  skidHi = -1;
}

function endStale(st, key) {
  if (clock - st.t > 1.5) {
    skids.delete(key);
    st.has = false;
    skidFree.push(st);
  }
}

// ------------------------------------------------------------------------------------------------
// atlas
// ------------------------------------------------------------------------------------------------

function makeTex(data, size, srgb) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function buildAtlas() {
  // 512² on low and wherever the big atlases are half size (quality key `atlasSize`: phones)
  const size = G.quality && (G.quality.level === 'low' || G.quality.get('atlasSize') < 0.99) ? 512 : 1024;
  // placeholders (fully transparent) until the generated atlas is ready
  atlasMap = makeTex(new Uint8Array([255, 255, 255, 0]), 1, true);
  atlasNormal = makeTex(new Uint8Array([128, 128, 255, 255]), 1, false);
  const finish = (res) => {
    if (!res || !mat) return;
    const m = makeTex(res.map, res.size, true);
    const n = makeTex(res.normal, res.size >> 1, false);
    m.name = 'fx:decals';
    n.name = 'fx:decals:normal';
    // generated once: the pixel arrays are only needed for the upload
    if (G.textures && G.textures.manage) {
      G.textures.manage(m, { upload: true });
      G.textures.manage(n, { upload: true });
    }
    atlasMap.dispose();
    atlasNormal.dispose();
    atlasMap = m;
    atlasNormal = n;
    mat.map = m;
    mat.normalMap = n;
    mat.needsUpdate = true;
    decals.atlasReady = true;
  };
  const jobs = G.jobs;
  if (jobs && typeof jobs.add === 'function') {
    try {
      jobs.add(
        (function* () {
          finish(yield* buildDecalAtlas(size));
        })(),
        { priority: 8, key: 'fx.decalAtlas' }
      );
      return;
    } catch (_) {
      /* synchronous fallback */
    }
  }
  finish(runSync(buildDecalAtlas(size)));
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

export const decals = registerSystem({
  name: 'decals',
  order: 37,

  kinds: KINDS,
  cells: DECAL_CELLS,
  atlasReady: false,
  /** active skid strips: key → state */
  skids,

  /** live decal handles (diagnostics; allocates) */
  get list() {
    const out = [];
    for (let i = 0; i < slots.length; i++) {
      const h = slots[i];
      if (h && h.alive && h._death > clock) out.push(h);
    }
    return out;
  },
  /** number of live decals */
  get count() {
    let n = 0;
    for (let i = 0; i < used; i++) {
      const h = slots[i];
      if (h && h.alive && h._death > clock) n++;
    }
    return n;
  },
  get capacity() {
    return cap;
  },
  /** skid quads written so far that are still in the budget window */
  get skidQuads() {
    return skidUsed;
  },
  get skidBudget() {
    return skidQuads;
  },

  /**
   * add(kind, pos, normal, size, opts) → handle {kind, pos, normal, size, alive, remove()}.
   * kind: bullet | scorch | blood | oil | crack | paint | water | mud | glass. size in metres
   * (default per kind). opts: {color (tint; paint default coral), rotation (rad, default
   * random), life (s), opacity (0..1), variant (atlas cell index within the kind), exact (true:
   * no ground snapping)}. Unknown kinds are ignored with one warning (dead handle).
   */
  add(kind, pos, normal, size, opts) {
    const k = KIND[kind];
    if (!k) {
      if (!warned.has(kind)) {
        warned.add(kind);
        console.warn('[MUGEN] decals: unknown kind "' + kind + '" (ignored)');
      }
      return NULL_HANDLE;
    }
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return NULL_HANDLE;
    const o = opts || {};
    const sz = size > 0 ? size : k.size;
    _p.set(pos.x, pos.y, pos.z);
    if (normal && Number.isFinite(normal.x)) _n.set(normal.x, normal.y, normal.z);
    else _n.copy(UP);
    if (_n.lengthSq() < 1e-6) _n.copy(UP);
    _n.normalize();
    if (k.snap && !o.exact && _n.y > 0.6) {
      if (!snapToGround(pos, sz, _p, _n)) return NULL_HANDLE;
      if (sz > 1.4) conformToTerrain(_p, _n, sz);
    }
    const h = {
      kind,
      pos: { x: _p.x, y: _p.y, z: _p.z },
      normal: { x: _n.x, y: _n.y, z: _n.z },
      size: sz,
      alive: true,
      remove: handleRemove,
      _slot: -1,
      _death: 0,
    };
    if (!built || !mesh) {
      h.alive = false;
      return h;
    }
    // slot (ring buffer)
    const i = cursor;
    cursor = i + 1 >= cap ? 0 : i + 1;
    if (i + 1 > used) used = i + 1;
    const old = slots[i];
    if (old) old.alive = false;
    slots[i] = h;
    h._slot = i;
    // transform: +Z of the quad → normal, random spin about it, lifted off the surface
    _q.setFromUnitVectors(Z, _n);
    const rot = Number.isFinite(o.rotation) ? o.rotation : Math.random() * Math.PI * 2;
    _q2.setFromAxisAngle(Z, rot);
    _q.multiply(_q2);
    _p.addScaledVector(_n, 0.012 + Math.min(0.03, sz * 0.004));
    const aspect = kind === 'crack' && o.variant === 1 ? 0.5 : 1;
    _s.set(sz, sz * aspect, 1);
    _m.compose(_p, _q, _s);
    mesh.setMatrixAt(i, _m);
    // atlas cell
    let cell = k.cells[0];
    if (Number.isInteger(o.variant) && o.variant >= 0) cell = k.cells[o.variant % k.cells.length];
    else if (kind === 'bullet' && o.surface === 'metal') cell = 1;
    else if (kind === 'bullet' && o.surface === 'glass') cell = 2;
    else cell = k.cells[(Math.random() * k.cells.length) | 0];
    const col = cell % DECAL_GRID;
    const row = (cell / DECAL_GRID) | 0;
    aUv.setXYZW(i, col / DECAL_GRID, row / DECAL_GRID, 1 / DECAL_GRID, 1 / DECAL_GRID);
    // tint
    if (o.color !== undefined && o.color !== null) {
      if (o.color.isColor) _c.copy(o.color);
      else _c.set(o.color);
    } else if (k.color !== undefined) _c.set(k.color);
    else _c.setRGB(1, 1, 1);
    const op = o.opacity >= 0 ? Math.min(1, o.opacity) : 1;
    aCol.setXYZW(i, _c.r, _c.g, _c.b, op);
    aPbr.setXYZ(i, k.rough, k.metal, k.normal);
    const life = o.life > 0 ? o.life : k.life;
    aTime.setXY(i, clock, life);
    h._death = clock + life;
    if (h._death > maxDeath) maxDeath = h._death;
    markDirty(i);
    mesh.visible = true;
    return h;
  },

  /** skid(key, pos, width=0.22, intensity=1) — extends (or starts) the strip `key`. */
  skid(key, pos, width, intensity) {
    if (key === undefined || key === null || !pos || !skidMesh) return;
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return;
    let st = skids.get(key);
    if (!st) {
      st = newSkidState();
      st.has = false;
      skids.set(key, st);
    }
    const w = (width > 0 ? width : 0.22) * 0.5;
    let inten = intensity === undefined ? 1 : Number(intensity) || 0;
    inten = inten < 0 ? 0 : inten > 1 ? 1 : inten;
    st.t = clock;
    if (!st.has) {
      st.has = true;
      st.edge = false;
      st.x = pos.x;
      st.y = pos.y;
      st.z = pos.z;
      st.v = 0;
      st.inten = inten;
      return;
    }
    const dx = pos.x - st.x;
    const dz = pos.z - st.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > 16 || Math.abs(pos.y - st.y) > 2) {
      // teleport / gap: restart the strip here
      st.edge = false;
      st.x = pos.x;
      st.y = pos.y;
      st.z = pos.z;
      st.inten = inten;
      return;
    }
    if (d2 < SKID_MIN * SKID_MIN) return;
    const d = Math.sqrt(d2);
    const nx = (-dz / d) * w;
    const nz = (dx / d) * w;
    if (!st.edge) {
      st.lx = st.x + nx;
      st.lz = st.z + nz;
      st.rx = st.x - nx;
      st.rz = st.z - nz;
      st.ly = st.ry = st.y;
    }
    writeSkidQuad(st, pos.x, pos.y, pos.z, nx, nz, inten);
    st.edge = true;
    st.lx = pos.x + nx;
    st.lz = pos.z + nz;
    st.rx = pos.x - nx;
    st.rz = pos.z - nz;
    st.ly = st.ry = pos.y;
    st.x = pos.x;
    st.y = pos.y;
    st.z = pos.z;
    st.inten = inten;
    skidMesh.visible = true;
  },

  /** skidEnd(key) — finishes the strip `key` (the next skid with this key starts a new strip). */
  skidEnd(key) {
    const st = skids.get(key);
    if (!st) return;
    skids.delete(key);
    st.has = false;
    skidFree.push(st);
  },

  /** clear() — removes every decal and skid strip. */
  clear() {
    for (let i = 0; i < slots.length; i++) {
      const h = slots[i];
      if (h) {
        h.alive = false;
        slots[i] = null;
        aTime.setXY(i, 0, 0);
      }
    }
    if (used > 0) {
      dirtyLo = 0;
      dirtyHi = used - 1;
      flushDecals();
    }
    cursor = 0;
    used = 0;
    maxDeath = -1;
    if (mesh) {
      mesh.count = 0;
      mesh.visible = false;
    }
    skids.forEach((st) => skidFree.push(st));
    skids.clear();
    skidCursor = 0;
    skidUsed = 0;
    if (skidGeo) skidGeo.setDrawRange(0, 0);
    if (skidMesh) skidMesh.visible = false;
  },

  /** stats() → {decals, capacity, skidQuads, skidBudget, strips, atlasReady} */
  stats() {
    return { decals: this.count, capacity: cap, skidQuads: skidUsed, skidBudget: skidQuads, strips: skids.size, atlasReady: this.atlasReady };
  },

  init() {
    if (!G.scene) return;
    buildAtlas();
    mat = makeMaterial();
    buildDecals();
    buildSkids();
    built = true;
    if (G.events) {
      G.events.on('quality:change', () => {
        if (!built) return;
        if (decalCap() !== cap) {
          disposeDecals();
          buildDecals();
        }
      });
    }
    if (G.debug && G.debug.register) G.debug.register('decals', () => this.stats());
  },

  update(dt) {
    if (!built) return;
    clock += dt;
    decalUniforms.uDecalTime.value = clock;
    skidUniforms.uTime.value = clock;
    flushDecals();
    if (mesh && mesh.visible && maxDeath < clock) mesh.visible = false;
    if (skids.size > 0) skids.forEach(endStale);
    flushSkids();
    if (skidMesh && skidMesh.visible && clock - skidLast > skidUniforms.uLife.value) skidMesh.visible = false;
  },
});

export default decals;
