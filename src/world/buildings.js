// MUGEN CITY — procedural buildings (G.buildings, ARCHITECTURE §8 / buildings module).
//
// Builds every lot of G.world.lotsInChunk except landmark POI lots (bld_shared.js
// LANDMARK_POI_TYPES). Pipeline:
//   plan     bld_plan.js   typology + massing per lot (deterministic from lot.seed, cached)
//   LOD0     bld_detail.js full detail merged per chunk by material (≤ 4 facades, structure,
//                          tile roofs, metal, one atlas mesh for shop glass + signs + neon)
//                          = ≤ 8 draw calls per chunk, + cuboid / hull colliders
//   LOD1     bld_lod.js    simplified shells, 1 draw call per chunk (procedural windows)
//   far      bld_lod.js    whole-island skyline merged per 4x4-chunk region, always visible;
//                          a 64x64 mask hides the buildings of chunks that show LOD0 / LOD1
//   lights   aircraft warning lights (one Points draw call) on tall buildings and cranes
// Public API: see docs/api/buildings.md.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { RNG } from '../core/rng.js';
import { Bucket, Builder, glowGeometry, SHELL_POS_SCALE } from './bld_geom.js';
import { SignAtlas } from './bld_atlas.js';
import { planLot } from './bld_plan.js';
import { detailBuilding, detailOpen } from './bld_detail.js';
import { releaseOnUpload } from '../core/geomem.js';
import { shellBuilding, warningLights, createShellMaterial, createShellUniforms } from './bld_lod.js';
import { LANDMARK_POI_TYPES, isLandmarkLot, districtStyle, FACADE_KEYS, FACADE_DEFAULTS, facadeKind } from './bld_shared.js';

export { LANDMARK_POI_TYPES };

const CHUNK = CONFIG.CHUNK || 256;
const HALF = CONFIG.WORLD_HALF || 8192;
const NCH = Math.round((HALF * 2) / CHUNK);
const MAX_FACADES = 3;
const WIN_SHELL_K = 0.62; // night window level of LOD1 shells / far skyline
const SMALL_BUCKET = 1800; // indices (600 triangles)
const FAC_FAMILY = { office: 0, glass: 3, shop: 0, apartment: 1, house: 1, old: 1, industrial: 2 };

// ------------------------------------------------------------------------------------------------
// state
// ------------------------------------------------------------------------------------------------

const plans = new Map(); // lot.id → plan
const metricCache = [];
const colCache = new Map();
const greyCache = new Map();
const brokenPanes = new Set();
const chunkBuildings = new Map(); // chunk key → [building]
const pool = []; // free bucket sets
const _tmpColor = new THREE.Color();

let atlas = null;
let mats = null; // {struct, tile, metal, glass, sign (+neon via aGlow), shell}
const facMats = new Map(); // facade id → {mat (owned clone), src (shared G.materials instance)}
let shellU = null;
let farGroup = null;
let farMeshes = [];
/** far skyline BatchedMesh (one instance per chunk with buildings) and chunk key → instance id */
const farInst = new Map();
let lights = null;
let allBuildings = [];
let farReady = false;
let nightCur = -1;
let normTimer = 0;
let normDone = false;
let lightTime = 0;
const darkDistricts = new Set(); // power cut: district ids whose buildings are dark
let spill = null; // {mesh, geo, cap} global street light-spill mesh (night)
let spillDirty = true;
let spillT = 0;
let spillLUT = null; // atlas colour lookup (SPILL_LUT² RGBA)

const KEEP_POSITION = ['position'];

function chunkKeyOf(x, z) {
  const cx = Math.floor((x + HALF) / CHUNK);
  const cz = Math.floor((z + HALF) / CHUNK);
  if (cx < 0 || cz < 0 || cx >= NCH || cz >= NCH) return -1;
  return cx * 64 + cz;
}

function col(hex) {
  let c = colCache.get(hex);
  if (!c) {
    _tmpColor.setHex(hex);
    c = [_tmpColor.r, _tmpColor.g, _tmpColor.b];
    colCache.set(hex, c);
  }
  return c;
}

function grey(v) {
  const k = Math.round(v * 200);
  let c = greyCache.get(k);
  if (!c) {
    c = [k / 200, k / 200, k / 200];
    greyCache.set(k, c);
  }
  return c;
}

/** facade metrics {bay, floor, bays, floors, tileW, tileH} from the texture meta (fallback table) */
function metrics(fac) {
  let m = metricCache[fac];
  if (m) return m;
  const kind = facadeKind(fac);
  const d = FACADE_DEFAULTS[kind] || FACADE_DEFAULTS.office;
  let meta = null;
  try {
    meta = G.textures && G.textures.meta ? G.textures.meta(FACADE_KEYS[fac]) : null;
  } catch (_) {
    meta = null;
  }
  const bays = meta && meta.bays > 0 ? meta.bays : d.bays;
  const floors = meta && meta.floors > 0 ? meta.floors : d.floors;
  const tileW = meta && meta.tileW > 0 ? meta.tileW : d.bay * bays;
  const tileH = meta && meta.tileH > 0 ? meta.tileH : d.floor * floors;
  m = { bays, floors, tileW, tileH, bay: tileW / bays, floor: tileH / floors };
  metricCache[fac] = m;
  return m;
}

function districtOf(lot) {
  const W = G.world;
  let d = null;
  try {
    if (W.district && typeof W.district === 'function' && lot.district) d = W.district(lot.district);
    if (!d && W.districts && lot.district) {
      for (let i = 0; i < W.districts.length; i++) if (W.districts[i].id === lot.district) d = W.districts[i];
    }
    if (!d && W.districtAt) d = W.districtAt(lot.cx, lot.cz);
  } catch (_) {
    d = null;
  }
  return d;
}

const planCtx = { style: 'residential', wealth: 0.5, density: 0.5, metrics };

/** plan(lot) → cached LotPlan (buildings carry world-space x, z, roofY, yaw) */
function getPlan(lot) {
  let p = plans.get(lot.id);
  if (p) return p;
  const d = districtOf(lot);
  planCtx.style = districtStyle(d);
  planCtx.wealth = d && typeof d.wealth === 'number' ? d.wealth : 0.5;
  planCtx.density = d && typeof d.density === 'number' ? d.density : 0.5;
  planCtx.sides = streetSides(lot);
  try {
    p = planLot(lot, planCtx);
  } catch (err) {
    reportError(err, 'buildings', 'plan');
    p = { lot, open: null, buildings: [] };
  }
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  for (const b of p.buildings) {
    const m = b.parts[0];
    const lx = (m.x0 + m.x1) * 0.5;
    const lz = (m.z0 + m.z1) * 0.5;
    b.x = lot.cx + lx * c + lz * s;
    b.z = lot.cz - lx * s + lz * c;
    b.yaw = lot.yaw;
    b.roofY = lot.y + b.roofRel;
    b.baseY = lot.y;
    b.chunkKey = chunkKeyOf(lot.cx, lot.cz);
    b.radius = Math.hypot(m.x1 - m.x0, m.z1 - m.z0) * 0.5;
  }
  plans.set(lot.id, p);
  return p;
}

/** streetSides(lot) → bit mask of lot sides facing a street (1 front, 2 back, 4 right, 8 left) */
function streetSides(lot) {
  const W = G.world;
  const R = G.roads;
  let mask = 0;
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  const test = (lx, lz) => {
    const x = lot.cx + lx * c + lz * s;
    const z = lot.cz - lx * s + lz * c;
    try {
      if (W.surfaceAt) {
        const sf = W.surfaceAt(x, z);
        if (sf === 'road' || sf === 'sidewalk') return true;
      }
      if (R && R.isOnRoad && R.isOnRoad(x, z)) return true;
    } catch (_) {
      /* ignore */
    }
    return false;
  };
  const hw = lot.w / 2, hd = lot.d / 2;
  const sides = [[1, 0, 1], [2, 0, -1], [4, 1, 0], [8, -1, 0]];
  for (const [bit, sx, sz] of sides) {
    let hit = bit === 1;
    for (const t of [1.6, 3.6, 6]) {
      if (hit) break;
      for (const f of [-0.3, 0, 0.3]) {
        const lx = sx !== 0 ? sx * (hw + t) : f * lot.w;
        const lz = sz !== 0 ? sz * (hd + t) : f * lot.d;
        if (test(lx, lz)) {
          hit = true;
          break;
        }
      }
    }
    if (hit) mask |= bit;
  }
  return mask;
}

function eachLotInChunk(cx, cz, fn) {
  const W = G.world;
  if (!W || typeof W.lotsInChunk !== 'function') return;
  const lots = W.lotsInChunk(cx, cz) || [];
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i];
    if (!lot || isLandmarkLot(lot) || !(lot.w > 0) || !(lot.d > 0)) continue;
    fn(lot);
  }
}

// ------------------------------------------------------------------------------------------------
// materials
// ------------------------------------------------------------------------------------------------

function texOr(key, type, repeat) {
  try {
    if (!G.textures || !G.textures.has || !G.textures.has(key)) return null;
    const o = { type };
    if (repeat) o.repeat = repeat;
    return G.textures.get(key, o) || null;
  } catch (_) {
    return null;
  }
}

function makeMaterials() {
  const tile = (G.textures && G.textures.meta && safeMeta('roof_tile').tile) || 2;
  const m = {};
  m.struct = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.9, metalness: 0,
    map: texOr('concrete', 'map', 1), normalMap: texOr('concrete', 'normal', 1),
  });
  m.struct.name = 'buildings:struct';
  m.tile = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.75, metalness: 0.05,
    map: texOr('roof_tile', 'map', 4 / tile), normalMap: texOr('roof_tile', 'normal', 4 / tile),
  });
  m.tile.name = 'buildings:tile';
  m.metal = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.55, metalness: 0.35,
    map: texOr('corrugated', 'map', 2), normalMap: texOr('corrugated', 'normal', 2),
  });
  m.metal.name = 'buildings:metal';
  const tex = atlas.texture;
  // shop glass, signs and neon share one atlas material / draw call. aGlow per vertex:
  // 0 sign (dim emissive), 1 neon (HDR emissive), 2 glass (tinted, glossy, lit interior)
  m.signU = { uSignK: { value: 0.12 }, uNeonK: { value: 0.55 }, uGlassK: { value: 0.3 }, uGlassTint: { value: new THREE.Color(0x6a7076) } };
  m.sign = signMaterial(tex, m.signU);
  m.sign.name = 'buildings:sign';
  // power cut: same program, everything unlit (dark glass, dead neon)
  m.signDark = signMaterial(tex, { uSignK: { value: 0 }, uNeonK: { value: 0.03 }, uGlassK: { value: 0 }, uGlassTint: { value: new THREE.Color(0x4a5056) } });
  m.signDark.name = 'buildings:sign-dark';
  m.glass = m.sign;
  shellU = createShellUniforms();
  // shells / skyline: lit windows below the night clip point (LOD0 facades divide by WIN_TINT)
  shellU.uWinWarm.value.multiplyScalar(WIN_SHELL_K);
  shellU.uWinCool.value.multiplyScalar(WIN_SHELL_K);
  m.shell = createShellMaterial(shellU);
  // power cut shells: shared mask / colours, no lit windows or shop bands
  m.shellDark = createShellMaterial(Object.assign({}, shellU, { uNight: { value: 0 }, uWinWarm: { value: new THREE.Color(0, 0, 0) }, uWinCool: { value: new THREE.Color(0, 0, 0) } }));
  m.shellDark.name = 'buildings:shell-dark';
  return m;
}

/** atlas material for shop glass / signs / neon with its own uniform set */
function signMaterial(tex, U) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.48, metalness: 0, envMapIntensity: 1.3,
  });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSignK;\nuniform float uNeonK;\nuniform float uGlassK;\nuniform vec3 uGlassTint;\nvarying float vGlow;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat bGlass = step(1.5, vGlow);\ndiffuseColor.rgb *= mix(vec3(1.0), uGlassTint, bGlass);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.1, bGlass);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.15, bGlass);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(mix(uSignK, uNeonK, clamp(vGlow, 0.0, 1.0)), uGlassK, bGlass);');
  };
  mat.customProgramCacheKey = () => 'buildings-sign-v2';
  return mat;
}

function safeMeta(key) {
  try {
    return (G.textures.meta(key) || {});
  } catch (_) {
    return {};
  }
}

const _avg = new THREE.Color();
/** average linear colour of a texture image → out (false when not readable yet) */
function averageColor(tex, out) {
  if (!tex || !tex.image) return false;
  const img = tex.image;
  try {
    if (img.data && img.width && img.height) {
      const d = img.data;
      const n = img.width * img.height;
      const step = Math.max(1, Math.floor(n / 256));
      const ch = d.length / n;
      let r = 0, g = 0, b = 0, k = 0;
      for (let i = 0; i < n; i += step) {
        r += d[i * ch];
        g += d[i * ch + 1];
        b += d[i * ch + 2];
        k++;
      }
      const sc = d instanceof Float32Array ? 1 : 255;
      out.setRGB(r / k / sc, g / k / sc, b / k / sc, THREE.SRGBColorSpace);
      return true;
    }
    if (!(img.width > 0)) return false;
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
    }
    const n = (d.length / 4) * 255;
    out.setRGB(r / n, g / n, b / n, THREE.SRGBColorSpace);
    return true;
  } catch (_) {
    return false;
  }
}

function texReady(key) {
  try {
    const s = G.textures.getSet(key);
    return !s || s.ready !== false;
  } catch (_) {
    return true;
  }
}

/** normalise the tinted materials so vertex colours define the albedo; facade colour table */
function normaliseMaterials() {
  let all = true;
  for (const [mk, key] of [['struct', 'concrete'], ['tile', 'roof_tile'], ['metal', 'corrugated']]) {
    const m = mats[mk];
    if (!m.map) continue;
    if (!averageColor(m.map, _avg)) {
      all = false;
      continue;
    }
    if (!texReady(key)) all = false;
    m.color.setRGB(1 / Math.max(0.05, _avg.r), 1 / Math.max(0.05, _avg.g), 1 / Math.max(0.05, _avg.b));
  }
  const fc = shellU.uFacCol.value;
  for (let i = 0; i < FACADE_KEYS.length && i < 24; i++) {
    const key = FACADE_KEYS[i];
    if (!facadeUsed[i]) continue;
    const t = texOr(key, 'map');
    if (!t || !averageColor(t, _avg)) {
      all = false;
      continue;
    }
    if (!texReady(key)) all = false;
    // the texture average includes its windows: lift it towards the wall colour
    fc[i].set(Math.min(1, _avg.r * 1.12), Math.min(1, _avg.g * 1.12), Math.min(1, _avg.b * 1.12));
  }
  return all;
}
const facadeUsed = new Uint8Array(24);

// ------------------------------------------------------------------------------------------------
// build context (LOD0)
// ------------------------------------------------------------------------------------------------

function acquireSet() {
  const s = pool.pop();
  if (s) return s;
  return {
    B: new Builder(),
    struct: new Bucket('struct'),
    tile: new Bucket('tile'),
    metal: new Bucket('metal'),
    glass: new Bucket('glass'),
    sign: new Bucket('sign'),
    neon: new Bucket('neon'),
    shell: new Bucket('shell', true),
    facs: [], // [{fac, bucket}]
    spare: [],
  };
}

function releaseSet(s) {
  s.struct.reset();
  s.tile.reset();
  s.metal.reset();
  s.glass.reset();
  s.sign.reset();
  s.neon.reset();
  s.shell.reset();
  for (const f of s.facs) {
    f.bucket.reset();
    s.spare.push(f.bucket);
  }
  s.facs.length = 0;
  if (pool.length < 4) pool.push(s);
}

function makeCtx(set, chunk, d) {
  const X = {
    B: set.B,
    struct: set.struct,
    tile: set.tile,
    metal: set.metal,
    glass: set.glass,
    sign: set.sign,
    neon: set.neon,
    atlas,
    metrics,
    col,
    grey,
    lot: null,
    dense: false,
    rng: null,
    b: null,
    paneIdx: 0,
    fac(id) {
      for (const f of set.facs) if (f.fac === id) return f.bucket;
      if (set.facs.length >= MAX_FACADES) {
        // draw-call cap: reuse a facade of the same kind, then of a similar family
        const kind = facadeKind(id);
        for (const f of set.facs) if (facadeKind(f.fac) === kind) return f.bucket;
        const fam = FAC_FAMILY[kind];
        for (const f of set.facs) if (FAC_FAMILY[facadeKind(f.fac)] === fam) return f.bucket;
        // hard cap (one extra slot for a new family): share the office-family facade, else the first
        if (set.facs.length > MAX_FACADES) {
          for (const f of set.facs) if (FAC_FAMILY[facadeKind(f.fac)] === 0) return f.bucket;
          return set.facs[0].bucket;
        }
      }
      const bucket = set.spare.pop() || new Bucket('fac');
      set.facs.push({ fac: id, bucket });
      return bucket;
    },
    box(x0, y0, z0, x1, y1, z1) {
      if (!(x1 - x0 > 0.01 && y1 - y0 > 0.01 && z1 - z0 > 0.01)) return;
      const B = set.B;
      const lx = (x0 + x1) * 0.5;
      const lz = (z0 + z1) * 0.5;
      d.colliders.push({
        hull: null, b: X.b, yaw: B.yaw,
        x: chunk.x0 + B.wx(lx, lz), y: X.lot.y + (y0 + y1) * 0.5, z: chunk.z0 + B.wz(lx, lz),
        hx: (x1 - x0) * 0.5, hy: (y1 - y0) * 0.5, hz: (z1 - z0) * 0.5,
      });
    },
    hull(pts) {
      const B = set.B;
      d.colliders.push({ hull: new Float32Array(pts), b: X.b, yaw: B.yaw, x: chunk.x0 + B.ox, y: X.lot.y, z: chunk.z0 + B.oz, hx: 0, hy: 0, hz: 0 });
    },
    pane(v0, n, lx, ly, lz, w, h) {
      const B = set.B;
      const key = X.b ? X.b.id * 64 + X.paneIdx++ : -1;
      const p = {
        key, v0, n, building: X.b, w, h, broken: false, chunkKey: d.key,
        x: chunk.x0 + B.wx(lx, lz), y: X.lot.y + ly, z: chunk.z0 + B.wz(lx, lz),
        nx: B.s, nz: B.c, mesh: null,
      };
      if (brokenPanes.has(key)) {
        p.broken = true;
        collapse(set.glass.pos, v0, n);
      }
      d.panes.push(p);
    },
    spot(lx, lz, yawOff) {
      const B = set.B;
      d.spots.push({ x: chunk.x0 + B.wx(lx, lz), y: X.lot.y, z: chunk.z0 + B.wz(lx, lz), yaw: B.yaw + (yawOff || 0), kind: 'lot', segment: null, lot: X.lot.id });
    },
    light() {},
  };
  return X;
}

function collapse(pos, v0, n) {
  const k = v0 * 3;
  for (let i = 1; i < n; i++) {
    pos[k + i * 3] = pos[k];
    pos[k + i * 3 + 1] = pos[k + 1];
    pos[k + i * 3 + 2] = pos[k + 2];
  }
}

// ------------------------------------------------------------------------------------------------
// chunk content
// ------------------------------------------------------------------------------------------------

function newChunkData(chunk) {
  return { key: chunk.key !== undefined ? chunk.key : chunk.cx * 64 + chunk.cz, lod: -1, meshes: [], colliders: [], panes: [], doors: [], spots: [], bodies: [], glassMesh: null, count: 0 };
}

function disposeMeshes(chunk, meshes) {
  for (const m of meshes) {
    if (m.parent) m.parent.remove(m);
    if (m.geometry) m.geometry.dispose();
  }
  meshes.length = 0;
}

function setMask(key, on) {
  if (!shellU || key < 0) return;
  const v = on ? 255 : 0;
  if (shellU.maskData[key] !== v) {
    shellU.maskData[key] = v;
    shellU.uMask.value.needsUpdate = true;
  }
  // the far skyline chunk is not drawn at all while its near buildings stand
  const inst = farInst.get(key);
  if (inst) inst.batch.setVisibleAt(inst.id, !on);
}

function addMesh(chunk, list, geo, mat, shadow, keep) {
  if (!geo) return null;
  // static merged geometry: the CPU copy goes once it is on the GPU (`keep`: attributes edited later)
  releaseOnUpload(geo, keep);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(chunk.x0, 0, chunk.z0);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.castShadow = !!shadow;
  mesh.receiveShadow = shadow !== 'none';
  mesh.name = (mat.name || '').startsWith('buildings:') ? mat.name : 'buildings:' + (mat.name || '');
  list.push(mesh);
  return mesh;
}

/**
 * facadeMaterial(fac) → this module's clone of the shared facade material (G.materials owns the
 * original and drives its night emissive; update() copies that intensity across). The clone adds
 * occupancy: each window cell of the facade texture is switched on/off by a clustered hash so the
 * night skyline is not a repeating checkerboard of the texture's own lit pattern.
 */
function facadeMaterial(fac) {
  let e = facMats.get(fac);
  if (e) return e.mat;
  let src = null;
  try {
    src = G.materials.get(FACADE_KEYS[fac], { vertexColors: true });
  } catch (_) {
    src = null;
  }
  if (!src) return mats.struct;
  const mat = src.clone();
  mat.name = 'buildings:' + FACADE_KEYS[fac];
  const M = metrics(fac);
  const uCells = { value: new THREE.Vector2(M.bays || 4, M.floors || 4) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCells = uCells;
    sh.uniforms.uWinWarm = shellU.uWinWarm;
    sh.uniforms.uWinCool = shellU.uWinCool;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec2 uCells;
uniform vec3 uWinWarm;
uniform vec3 uWinCool;
float bOcc(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
#ifdef USE_EMISSIVEMAP
{
  vec2 cell = floor(vEmissiveMapUv * uCells);
  float sect = bOcc(vec2(floor(cell.x / 5.0), cell.y) + 17.3);
  float h = mix(bOcc(cell + 0.37), sect, 0.55);
  float tone = bOcc(vec2(floor(cell.x / 5.0), cell.y) + 3.1);
  vec3 tint = mix(uWinWarm, uWinCool, step(0.6, tone)) / ${(1.6 * WIN_SHELL_K).toFixed(3)};
  // interior hint instead of a flat quad: ceiling-light gradient, darker frame / reveal, some
  // blinds, curtains and furniture silhouettes (faded out where a cell is only a few pixels)
  vec2 cg = vEmissiveMapUv * uCells;
  vec2 cf = fract(cg);
  vec2 cw = fwidth(cg);
  float detail = 1.0 - smoothstep(0.07, 0.22, max(cw.x, cw.y));
  float r1 = bOcc(cell + 2.9);
  float r2 = bOcc(cell + 5.3);
  float vg = mix(0.5, 1.18, smoothstep(0.08, 0.92, cf.y));
  float fr = smoothstep(0.5, 0.33, max(abs(cf.x - 0.5), abs(cf.y - 0.5) * 0.92));
  float blinds = r1 > 0.72 ? 0.7 + 0.3 * smoothstep(0.3, 0.7, abs(fract(cf.y * 9.0) - 0.5) * 2.0) : 1.0;
  float side = r2 > 0.88 ? 0.0 : 1.0;
  float curtain = r2 > 0.76 ? mix(0.3, 1.0, smoothstep(0.26, 0.4, abs(cf.x - side))) : 1.0;
  float furn = 1.0 - 0.45 * step(0.5, r2) * step(r2, 0.76) * (1.0 - smoothstep(0.16, 0.3, cf.y)) * step(0.2, abs(cf.x - 0.35 - 0.3 * r1));
  float hint = vg * mix(0.4, 1.0, fr) * blinds * curtain * furn;
  totalEmissiveRadiance *= step(h, 0.52) * (0.55 + 0.6 * bOcc(cell + 9.7)) * tint * mix(0.82, hint, detail);
}
#endif`);
  };
  mat.customProgramCacheKey = () => 'buildings-facade-v2';
  e = { mat, src };
  facMats.set(fac, e);
  return mat;
}

function* buildLOD0(chunk, d) {
  const set = acquireSet();
  const out = { meshes: [], colliders: [], panes: [], doors: [], spots: [], glassMesh: null, count: 0, key: d.key };
  try {
    const X = makeCtx(set, chunk, out);
    X.lite = !!(G.quality && G.quality.level === 'low');
    const B = set.B;
    const lots = [];
    eachLotInChunk(chunk.cx, chunk.cz, (lot) => lots.push(lot));
    let t0 = performance.now();
    for (const lot of lots) {
      const plan = getPlan(lot);
      const dist = districtOf(lot);
      X.lot = lot;
      X.plan = plan;
      X.dense = !!dist && (dist.density || 0) > 0.55;
      B.setFrame(lot.cx - chunk.x0, lot.y, lot.cz - chunk.z0, lot.yaw);
      B.uvScale = 0.25;
      if (plan.open) {
        X.b = null;
        detailOpen(X, lot, plan.open, new RNG(lot.seed >>> 0));
      }
      for (const b of plan.buildings) {
        X.paneIdx = 0;
        try {
          detailBuilding(X, b);
        } catch (err) {
          reportError(err, 'buildings', 'detail:' + b.type);
        }
        // door just outside the entrance
        const c = Math.cos(lot.yaw);
        const s = Math.sin(lot.yaw);
        const lz = b.door.z + 0.6;
        out.doors.push({ x: lot.cx + b.door.x * c + lz * s, y: lot.y, z: lot.cz - b.door.x * s + lz * c, yaw: lot.frontYaw !== undefined ? lot.frontYaw : lot.yaw, poi: b.poi || null, building: b });
        out.count++;
        if (performance.now() - t0 > 0.6) {
          yield;
          t0 = performance.now();
        }
      }
    }
    // meshes
    for (const f of set.facs) {
      facadeUsed[f.fac] = 1;
      addMesh(chunk, out.meshes, f.bucket.toGeometry(), facadeMaterial(f.fac), true);
    }
    // a handful of tile / metal triangles is not worth its own draw call: fold them into struct
    // (all three use vertex colours as albedo, so only the fine texture pattern is lost)
    if (set.tile.inum && set.tile.inum < SMALL_BUCKET) {
      set.struct.append(set.tile);
      set.tile.reset();
    }
    if (set.metal.inum && set.metal.inum < SMALL_BUCKET) {
      set.struct.append(set.metal);
      set.metal.reset();
    }
    addMesh(chunk, out.meshes, set.struct.toGeometry(), mats.struct, true);
    addMesh(chunk, out.meshes, set.tile.toGeometry(), mats.tile, true);
    addMesh(chunk, out.meshes, set.metal.toGeometry(), mats.metal, true);
    // glass first: pane vertex indices (v0) stay valid inside the merged geometry
    // (breaking a pane collapses its vertices: the positions stay on the CPU)
    out.glassMesh = addMesh(chunk, out.meshes, glowGeometry([set.glass, set.sign, set.neon], [2, 0, 1]), mats.sign, false, KEEP_POSITION);
    for (const p of out.panes) p.mesh = out.glassMesh;
    try {
      out.spill = collectSpill(set, chunk);
    } catch (err) {
      out.spill = null;
      reportError(err, 'buildings', 'spill');
    }
  } finally {
    releaseSet(set);
  }
  return out;
}

function* buildLOD1(chunk, d) {
  const set = acquireSet();
  const out = { meshes: [], count: 0 };
  try {
    const B = set.B;
    B.wChunk = -1;
    const lots = [];
    eachLotInChunk(chunk.cx, chunk.cz, (lot) => lots.push(lot));
    let t0 = performance.now();
    for (const lot of lots) {
      const plan = getPlan(lot);
      B.setFrame(lot.cx - chunk.x0, lot.y, lot.cz - chunk.z0, lot.yaw);
      for (const b of plan.buildings) {
        for (const p of b.parts) if (p.fac >= 0) facadeUsed[p.fac] = 1;
        shellBuilding(B, set.shell, b, false, shellMetrics, col);
        out.count++;
      }
      if (performance.now() - t0 > 0.6) {
        yield;
        t0 = performance.now();
      }
    }
    const m = addMesh(chunk, out.meshes, set.shell.toGeometry(), mats.shell, false);
    if (m) {
      m.receiveShadow = false;
      // compact shell vertices are in units of SHELL_POS_SCALE metres
      m.scale.setScalar(SHELL_POS_SCALE);
      m.updateMatrix();
    }
  } finally {
    releaseSet(set);
  }
  void d;
  return out;
}

/** shell metrics: like metrics() but with a large per-facade u offset so hashes differ */
function shellMetrics(fac) {
  return metrics(fac);
}

function swapIn(chunk, d, out, lod) {
  // remove previous content, then add the new one in the same frame (no holes)
  disposeMeshes(chunk, d.meshes);
  for (const m of out.meshes) chunk.group.add(m);
  d.meshes = out.meshes;
  d.colliders = out.colliders || [];
  d.panes = out.panes || [];
  d.doors = out.doors || [];
  d.spots = out.spots || [];
  d.glassMesh = out.glassMesh || null;
  d.count = out.count || 0;
  d.lod = lod;
  d.spill = out.spill || null;
  if (d.dist === undefined) d.dist = chunkDistrict(chunk);
  d.dark = false; // fresh meshes carry the lit materials
  applyDark(d);
  spillDirty = true;
  setMask(d.key, true);
}

function clearChunk(chunk, d) {
  disposeMeshes(chunk, d.meshes);
  d.colliders = [];
  d.panes = [];
  d.doors = [];
  d.spots = [];
  d.glassMesh = null;
  d.count = 0;
  d.spill = null;
  d.dark = false;
  spillDirty = true;
  setMask(d.key, false);
}

// ------------------------------------------------------------------------------------------------
// power cut (per-district lights) — material swap per chunk
// ------------------------------------------------------------------------------------------------

/** district id at the chunk centre (string) or null */
function chunkDistrict(chunk) {
  try {
    const x = chunk.x0 !== undefined ? chunk.x0 + CHUNK / 2 : chunk.cx * CHUNK - HALF + CHUNK / 2;
    const z = chunk.z0 !== undefined ? chunk.z0 + CHUNK / 2 : chunk.cz * CHUNK - HALF + CHUNK / 2;
    const d = G.world && G.world.districtAt ? G.world.districtAt(x, z) : null;
    return d && d.id !== undefined ? String(d.id) : null;
  } catch (_) {
    return null;
  }
}

/** unlit twin of a chunk material (facade clones, atlas, shell) or null */
function darkOf(mat) {
  if (!mats) return null;
  if (mat === mats.sign) return mats.signDark;
  if (mat === mats.shell) return mats.shellDark;
  for (const e of facMats.values()) {
    if (e.mat !== mat) continue;
    if (!e.dark) {
      e.dark = e.src.clone();
      e.dark.name = e.mat.name + '-dark';
      if (e.dark.emissive) e.dark.emissive.setRGB(0, 0, 0);
      e.dark.emissiveIntensity = 0;
    }
    return e.dark;
  }
  return null;
}

function applyDark(d) {
  const dark = darkDistricts.size > 0 && d.dist !== null && d.dist !== undefined && darkDistricts.has(d.dist);
  if (d.dark === dark) return;
  d.dark = dark;
  for (const m of d.meshes) {
    if (dark) {
      const dm = darkOf(m.material);
      if (!dm) continue;
      m.userData.litMat = m.material;
      m.material = dm;
    } else if (m.userData.litMat) {
      m.material = m.userData.litMat;
      m.userData.litMat = null;
    }
  }
  spillDirty = true;
}

// ------------------------------------------------------------------------------------------------
// street light spill (night): lit shop glass / neon / signs throw coloured light on the pavement
// ------------------------------------------------------------------------------------------------

const SPILL_MAX = 1400; // quads in the global spill mesh
const SPILL_CHUNK = 110; // sources per chunk
const SPILL_LUT = 128;
const SPILL_STRIDE = 9; // x, z, y, nx, nz, w, r, g, b

function spillTexture() {
  if (typeof document === 'undefined') return null;
  const n = 64;
  const cv = document.createElement('canvas');
  cv.width = n;
  cv.height = n;
  const g = cv.getContext('2d');
  const img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    // v: 0 at the facade → 1 out on the street
    const v = (y + 0.5) / n;
    const fv = Math.pow(1 - v, 1.6) * (0.35 + 0.65 * Math.min(1, v * 6));
    for (let x = 0; x < n; x++) {
      const u = ((x + 0.5) / n) * 2 - 1;
      const fu = Math.max(0, 1 - u * u);
      const a = fu * fu * fv;
      const i = (y * n + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.name = 'buildings:spill';
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** downsampled atlas colours (lazily, once the atlas is drawn) */
function spillColour(u, v, out) {
  if (!spillLUT && atlas && atlas.ready && atlas.canvas && typeof document !== 'undefined') {
    try {
      const cv = document.createElement('canvas');
      cv.width = SPILL_LUT;
      cv.height = SPILL_LUT;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(atlas.canvas, 0, 0, SPILL_LUT, SPILL_LUT);
      spillLUT = g.getImageData(0, 0, SPILL_LUT, SPILL_LUT).data;
    } catch (_) {
      spillLUT = new Uint8ClampedArray(0);
    }
  }
  if (!spillLUT || !spillLUT.length) return false;
  const x = Math.max(0, Math.min(SPILL_LUT - 1, Math.floor(u * SPILL_LUT)));
  const y = Math.max(0, Math.min(SPILL_LUT - 1, Math.floor((1 - v) * SPILL_LUT)));
  const i = (y * SPILL_LUT + x) * 4;
  out[0] = spillLUT[i] / 255;
  out[1] = spillLUT[i + 1] / 255;
  out[2] = spillLUT[i + 2] / 255;
  return true;
}

const _sc = [0, 0, 0];
const NEON_FALLBACK = [[1, 0.24, 0.44], [0.18, 0.89, 0.9], [0.7, 0.35, 1], [1, 0.62, 0.2]];

/**
 * collectSpill(set, chunk) → Float32Array of light sources (SPILL_STRIDE floats each) in world
 * space: low (≤ 9 m above the street), street-facing quads of the glass / neon / sign buckets,
 * merged along the facade.
 */
function collectSpill(set, chunk) {
  const W = G.world;
  if (!W) return null;
  const gAt = W.groundAt ? (x, z) => W.groundAt(x, z) : W.heightAt ? (x, z) => W.heightAt(x, z) : null;
  if (!gAt) return null;
  const out = [];
  let n = 0;
  const lists = [[set.glass, 0], [set.neon, 1], [set.sign, 2]];
  for (const [b, kind] of lists) {
    if (!b || !b.vn) continue;
    const P = b.pos, N = b.nrm, UV = b.uv;
    let last = -1;
    for (let v = 0; v + 3 < b.vn && n < SPILL_CHUNK; v += 4) {
      const ny = N[v * 3 + 1];
      if (ny > 0.35 || ny < -0.35) continue;
      let nx = N[v * 3], nz = N[v * 3 + 2];
      const nl = Math.hypot(nx, nz);
      if (nl < 0.5) continue;
      nx /= nl;
      nz /= nl;
      let cx = 0, cy = 0, cz = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let k = 0; k < 4; k++) {
        const o = (v + k) * 3;
        const px = P[o], py = P[o + 1], pz = P[o + 2];
        cx += px;
        cy += py;
        cz += pz;
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (pz < z0) z0 = pz;
        if (pz > z1) z1 = pz;
        if (py < y0) y0 = py;
        if (py > y1) y1 = py;
      }
      cx = cx / 4 + chunk.x0;
      cy /= 4;
      cz = cz / 4 + chunk.z0;
      const w = Math.hypot(x1 - x0, z1 - z0);
      const h = y1 - y0;
      if (w < 0.6 || h < 0.25) continue;
      const gx = cx + nx * 1.5, gz = cz + nz * 1.5;
      const gy = gAt(gx, gz);
      if (!Number.isFinite(gy) || cy - gy > 9 || cy - gy < 0.2) continue;
      // colour: lit shop interiors are warm, neon / signs take the atlas colour
      let r, g, bl, k;
      if (kind === 0) {
        r = 1;
        g = 0.74;
        bl = 0.46;
        k = 0.62;
      } else {
        const uu = (UV[v * 2] + UV[v * 2 + 2] + UV[v * 2 + 4] + UV[v * 2 + 6]) / 4;
        const vv = (UV[v * 2 + 1] + UV[v * 2 + 3] + UV[v * 2 + 5] + UV[v * 2 + 7]) / 4;
        if (spillColour(uu, vv, _sc)) {
          const m = Math.max(_sc[0], _sc[1], _sc[2], 0.05);
          r = _sc[0] / m;
          g = _sc[1] / m;
          bl = _sc[2] / m;
        } else {
          const f = NEON_FALLBACK[(v >> 2) % NEON_FALLBACK.length];
          r = f[0];
          g = f[1];
          bl = f[2];
        }
        k = kind === 1 ? 1.15 : 0.4;
        // high signs light less of the street
        k *= 1 - Math.min(0.6, Math.max(0, cy - gy - 3) / 10);
      }
      // merge with the previous source when it continues the same facade
      if (last >= 0) {
        const o = last * SPILL_STRIDE;
        const dx = cx - out[o], dz = cz - out[o + 1];
        if (out[o + 3] * nx + out[o + 4] * nz > 0.95 && Math.hypot(dx, dz) < out[o + 5] * 0.5 + w * 0.5 + 1.2) {
          const tw = out[o + 5] + w;
          const a = out[o + 5] / tw;
          out[o] = out[o] * a + cx * (1 - a);
          out[o + 1] = out[o + 1] * a + cz * (1 - a);
          out[o + 5] = Math.min(16, Math.hypot(dx, dz) + (out[o + 5] + w) * 0.5);
          out[o + 6] = out[o + 6] * a + r * k * (1 - a);
          out[o + 7] = out[o + 7] * a + g * k * (1 - a);
          out[o + 8] = out[o + 8] * a + bl * k * (1 - a);
          continue;
        }
      }
      out.push(cx, cz, gy, nx, nz, w, r * k, g * k, bl * k);
      last = n;
      n++;
    }
  }
  return n ? new Float32Array(out) : null;
}

function ensureSpill() {
  if (spill || !G.scene) return spill;
  const cap = SPILL_MAX;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cap * 12), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cap * 8), 2));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cap * 12), 3).setUsage(THREE.DynamicDrawUsage));
  const idx = new Uint16Array(cap * 6);
  const uv = geo.attributes.uv.array;
  for (let q = 0; q < cap; q++) {
    const v = q * 4;
    idx.set([v, v + 1, v + 2, v, v + 2, v + 3], q * 6);
    uv.set([0, 0, 1, 0, 1, 1, 0, 1], q * 8);
  }
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  const mat = new THREE.MeshBasicMaterial({ map: spillTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mat.name = 'buildings:spill';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'buildings:spill';
  mesh.frustumCulled = false;
  mesh.renderOrder = 11;
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  G.scene.add(mesh);
  spill = { mesh, geo, cap, count: 0 };
  return spill;
}

/** rebuilds the spill mesh from the LOD0 chunks (lit, not in a power cut) */
function rebuildSpill() {
  const S = ensureSpill();
  if (!S || !G.chunks || !G.chunks.forEachLoaded) return;
  const P = S.geo.attributes.position.array;
  const C = S.geo.attributes.color.array;
  let q = 0;
  G.chunks.forEachLoaded((ch) => {
    const d = ch.data && ch.data.buildings;
    if (!d || d.lod !== 0 || d.dark || !d.spill) return;
    const a = d.spill;
    for (let o = 0; o + SPILL_STRIDE <= a.length && q < S.cap; o += SPILL_STRIDE) {
      const x = a[o], z = a[o + 1], y = a[o + 2] + 0.07, nx = a[o + 3], nz = a[o + 4];
      const w = Math.min(18, a[o + 5] + 2.2);
      const dep = Math.min(7.5, 3.6 + a[o + 5] * 0.3);
      // along the facade (tx, tz), out from it (nx, nz); near edge just in front of the wall
      const tx = -nz * w * 0.5, tz = nx * w * 0.5;
      const ax = x - nx * 0.2, az = z - nz * 0.2;
      const bx = ax + nx * dep, bz = az + nz * dep;
      const p = q * 12;
      P[p] = ax - tx;
      P[p + 1] = y;
      P[p + 2] = az - tz;
      P[p + 3] = ax + tx;
      P[p + 4] = y;
      P[p + 5] = az + tz;
      P[p + 6] = bx + tx;
      P[p + 7] = y;
      P[p + 8] = bz + tz;
      P[p + 9] = bx - tx;
      P[p + 10] = y;
      P[p + 11] = bz - tz;
      for (let k = 0; k < 4; k++) {
        C[p + k * 3] = a[o + 6];
        C[p + k * 3 + 1] = a[o + 7];
        C[p + k * 3 + 2] = a[o + 8];
      }
      q++;
    }
  });
  S.count = q;
  S.geo.attributes.position.needsUpdate = true;
  S.geo.attributes.color.needsUpdate = true;
  S.geo.setDrawRange(0, q * 6);
  S.geo.boundingSphere = null;
}


// ------------------------------------------------------------------------------------------------
// physics
// ------------------------------------------------------------------------------------------------

function structureEntity(b) {
  if (b.entity) return b.entity;
  const e = {
    type: 'structure',
    name: b.poi ? b.poi.name : '建物',
    building: b,
    pos: new THREE.Vector3(b.x, b.baseY + Math.min(b.height, 12) * 0.5, b.z),
    radius: b.radius,
    alive: true,
    dynamic: false,
    material: 'concrete',
    takeDamage(amount, info) {
      if (info && info.point) breakNear(info.point, b, 1.3, info);
      return 0;
    },
    onBreak(info) {
      if (info && info.point) breakNear(info.point, b, 1.6, info);
      return false;
    },
  };
  b.entity = e;
  return e;
}

function createColliders(chunk, d) {
  const P = G.physics;
  if (!P || !P.RAPIER || !P.addStatic) return;
  const R = P.RAPIER;
  for (let i = 0; i < d.colliders.length; i++) {
    const c = d.colliders[i];
    let desc = null;
    try {
      if (c.hull) desc = R.ColliderDesc.convexHull(c.hull);
      else desc = R.ColliderDesc.cuboid(Math.max(0.02, c.hx), Math.max(0.02, c.hy), Math.max(0.02, c.hz));
    } catch (_) {
      desc = null;
    }
    if (!desc) continue;
    desc.setFriction(0.8);
    const col = P.addStatic(desc, { pos: { x: c.x, y: c.y, z: c.z }, rot: c.yaw, groups: 'STATIC', entity: c.b ? structureEntity(c.b) : undefined });
    if (col) d.bodies.push(col);
  }
}

function removeColliders(d) {
  const P = G.physics;
  for (const c of d.bodies) {
    try {
      P.remove(c);
    } catch (_) {
      /* already gone */
    }
  }
  d.bodies.length = 0;
}

// ------------------------------------------------------------------------------------------------
// glass breaking
// ------------------------------------------------------------------------------------------------

const _bp = new THREE.Vector3();
const breakStim = { kind: 'vandalism', pos: null, radius: 18, intensity: 0.45, source: null };
const breakEvt = { prop: null, kind: 'glass', pos: null, info: null };

function breakPane(p, info) {
  if (!p || p.broken) return false;
  p.broken = true;
  brokenPanes.add(p.key);
  const mesh = p.mesh;
  if (mesh && mesh.geometry) {
    const attr = mesh.geometry.getAttribute('position');
    collapse(attr.array, p.v0, p.n);
    if (attr.clearUpdateRanges) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(p.v0 * 3, p.n * 3);
    }
    attr.needsUpdate = true;
  }
  _bp.set(p.x, p.y, p.z);
  try {
    G.particles && G.particles.emit('glass', _bp, { normal: { x: p.nx, y: 0, z: p.nz }, count: Math.min(60, Math.round(p.w * p.h * 6)), scale: 1 });
    G.audio && G.audio.play('glass_break', { pos: _bp });
  } catch (err) {
    reportError(err, 'buildings', 'glass fx');
  }
  breakStim.pos = _bp;
  breakStim.source = (info && (info.instigator || info.source)) || null;
  G.events.emit('stimulus', breakStim);
  breakEvt.prop = p;
  breakEvt.pos = _bp;
  breakEvt.info = info || null;
  G.events.emit('prop:break', breakEvt);
  buildings.brokenCount++;
  return true;
}

function breakNear(pt, building, maxDist, info) {
  // panes live in the chunk of their lot's centre, which may be a neighbour of the hit point's
  let best = null;
  let bd = maxDist;
  const c0 = Math.floor((pt.x + HALF) / CHUNK);
  const d0 = Math.floor((pt.z + HALF) / CHUNK);
  for (let cx = c0 - 1; cx <= c0 + 1; cx++) {
    for (let cz = d0 - 1; cz <= d0 + 1; cz++) {
      const d = loadedData(cx, cz);
      if (!d || d.lod !== 0) continue;
      for (const p of d.panes) {
        if (p.broken || (building && p.building !== building)) continue;
        const dist = paneDist(p, pt);
        if (dist < bd) {
          bd = dist;
          best = p;
        }
      }
    }
  }
  return best ? breakPane(best, info) : false;
}

function paneDist(p, pt) {
  // distance from the pane rectangle (vertical plane, normal (nx, nz))
  const dx = pt.x - p.x, dy = pt.y - p.y, dz = pt.z - p.z;
  const along = dx * p.nz - dz * p.nx;
  const n = dx * p.nx + dz * p.nz;
  const ea = Math.max(0, Math.abs(along) - p.w * 0.5);
  const ey = Math.max(0, Math.abs(dy) - p.h * 0.5);
  return Math.hypot(ea, ey, n);
}

function onExplosion(e) {
  if (!e || !e.pos) return;
  const r = Math.max(2, (e.radius || 6) * 1.6);
  let n = 0;
  const c0 = Math.floor((e.pos.x + HALF) / CHUNK);
  const d0 = Math.floor((e.pos.z + HALF) / CHUNK);
  for (let cx = c0 - 1; cx <= c0 + 1; cx++) {
    for (let cz = d0 - 1; cz <= d0 + 1; cz++) {
      const d = loadedData(cx, cz);
      if (!d || d.lod !== 0) continue;
      for (const p of d.panes) {
        if (p.broken || n > 24) continue;
        if (paneDist(p, e.pos) < r) {
          breakPane(p, e);
          n++;
        }
      }
    }
  }
}

function onCollision(e) {
  if (!e || !e.point || !e.vehicle) return;
  const sp = Math.abs(e.vehicle.speed || 0);
  if (sp < 5 && !(e.impulse > 4000)) return;
  breakNear(e.point, null, 1.4, { type: 'collision', source: e.vehicle, instigator: e.vehicle.driver || null, point: e.point });
}

// ------------------------------------------------------------------------------------------------
// far skyline + warning lights
// ------------------------------------------------------------------------------------------------

/** far loads of the skyline farther than the mid ring + this (m) are built after the loading screen */
const FAR_START_MARGIN = 700;
/** warning-light positions of every far part built so far */
let farLightPos = [];

/**
 * builds the far skyline of the chunks in `list` ([cx, cz] pairs): one geometry per chunk
 * (chunk-local vertices), all of them in one BatchedMesh — one draw call, culled per chunk
 * against the view; chunks whose near buildings stand are left out of the draw (setMask) instead
 * of being collapsed in the vertex shader.
 */
function* buildFarPart(list) {
  const W = G.world;
  const parts = [];
  const B = new Builder();
  const lightPos = farLightPos;
  let t0 = performance.now();
  let nv = 0;
  let ni = 0;
  for (let n = 0; n < list.length; n++) {
    const cx = list[n][0];
    const cz = list[n][1];
    const lots = W.lotsInChunk(cx, cz);
    if (!lots || !lots.length) continue;
    const ox = cx * CHUNK - HALF;
    const oz = cz * CHUNK - HALF;
    let bucket = null;
    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      if (!lot || isLandmarkLot(lot) || !(lot.w > 0)) continue;
      const plan = getPlan(lot);
      if (!plan.buildings.length) continue;
      if (!bucket) bucket = new Bucket('far', true);
      B.setFrame(lot.cx - ox, lot.y, lot.cz - oz, lot.yaw);
      B.wChunk = cx * 64 + cz;
      const c = Math.cos(lot.yaw);
      const s = Math.sin(lot.yaw);
      for (const b of plan.buildings) {
        allBuildings.push(b);
        for (const p of b.parts) if (p.fac >= 0) facadeUsed[p.fac] = 1;
        shellBuilding(B, bucket, b, true, metrics, col);
        warningLights(b, (x, y, z) => {
          lightPos.push(lot.cx + x * c + z * s, lot.y + y, lot.cz - x * s + z * c);
        });
      }
      if (performance.now() - t0 > 1.5) {
        yield;
        t0 = performance.now();
      }
    }
    const geo = bucket ? bucket.toGeometry() : null;
    if (geo) {
      parts.push({ key: cx * 64 + cz, ox, oz, geo });
      nv += geo.attributes.position.count;
      ni += geo.index.count;
    }
  }
  if (!parts.length) return;
  if (!farGroup) {
    farGroup = new THREE.Group();
    farGroup.name = 'buildings:far';
    farGroup.matrixAutoUpdate = false;
    G.scene.add(farGroup);
  }
  const batch = new THREE.BatchedMesh(parts.length, nv, ni, mats.shell);
  batch.name = 'buildings:far';
  batch.frustumCulled = false;
  batch.perObjectFrustumCulled = true;
  batch.sortObjects = false;
  batch.matrixAutoUpdate = false;
  batch.castShadow = false;
  batch.receiveShadow = false;
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < parts.length; i++) {
    const pt = parts[i];
    const id = batch.addInstance(batch.addGeometry(pt.geo));
    batch.setMatrixAt(id, m4.makeScale(SHELL_POS_SCALE, SHELL_POS_SCALE, SHELL_POS_SCALE).setPosition(pt.ox, 0, pt.oz));
    farInst.set(pt.key, { batch, id });
    if (shellU && shellU.maskData[pt.key] > 0) batch.setVisibleAt(id, false);
    pt.geo.dispose();
    parts[i] = null;
    if ((i & 63) === 63) yield;
  }
  // the batch is complete and never edited (chunks are shown / hidden per instance)
  releaseOnUpload(batch.geometry, null, false);
  farGroup.add(batch);
  farMeshes.push(batch);
}

function finishFar() {
  buildLights(farLightPos);
  farLightPos = [];
  farReady = true;
}

/**
 * the far skyline of the whole city. In the real game it is built in two parts: the chunks
 * around the start position (what the first view can show above the near buildings) behind the
 * loading screen, the rest of the city by a second job ('buildings:far2') once the game is
 * ready — one more draw call, and the loading screen no longer waits for 12 k distant shells.
 * Tests (and rebuilds after boot) build one part.
 */
function* buildFar() {
  const W = G.world;
  if (!W || typeof W.lotsInChunk !== 'function') return;
  // (a rebuild replaces the old batches)
  for (const m of farMeshes) {
    if (m.parent) m.parent.remove(m);
    m.dispose();
  }
  farMeshes = [];
  farInst.clear();
  farLightPos = [];
  const near = [];
  const rest = [];
  const split = !G.flags.test && !G.ready && G.chunks && G.chunks.focus && G.chunks.radii;
  const fx = split ? G.chunks.focus.x : 0;
  const fz = split ? G.chunks.focus.z : 0;
  const r = split ? G.chunks.radii.lod1 + FAR_START_MARGIN : Infinity;
  for (let cx = 0; cx < NCH; cx++) {
    for (let cz = 0; cz < NCH; cz++) {
      const x0 = cx * CHUNK - HALF;
      const z0 = cz * CHUNK - HALF;
      const dx = fx < x0 ? x0 - fx : fx > x0 + CHUNK ? fx - x0 - CHUNK : 0;
      const dz = fz < z0 ? z0 - fz : fz > z0 + CHUNK ? fz - z0 - CHUNK : 0;
      (dx * dx + dz * dz <= r * r ? near : rest).push([cx, cz]);
    }
  }
  yield* buildFarPart(near);
  if (!rest.length) {
    finishFar();
    return;
  }
  buildLights(farLightPos);
  const second = function* () {
    yield* buildFarPart(rest);
    finishFar();
  };
  const queue = () => G.jobs.add(second(), { priority: 8, key: 'buildings:far2' });
  if (G.ready) queue();
  else G.events.once ? G.events.once('game:ready', queue) : G.events.on('game:ready', queue);
}

function buildLights(arr) {
  if (lights) {
    // (the second far part rebuilds the points with the lights of the whole city)
    if (lights.parent) lights.parent.remove(lights);
    lights.geometry.dispose();
    lights.material.dispose();
    lights = null;
  }
  if (!arr.length) return;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(arr);
  const phase = new Float32Array(arr.length / 3);
  for (let i = 0; i < phase.length; i++) phase[i] = (i * 0.618) % 1;
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uNight: { value: 0 }, uSize: { value: 5 } },
    vertexShader: `attribute float aPhase; uniform float uTime; uniform float uSize; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float t = fract(uTime * 0.75 + aPhase);
        vA = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.45, 0.6, t));
        float d = -mv.z;
        gl_PointSize = uSize * clamp(260.0 / max(d, 1.0), 0.5, 1.4);
      }`,
    fragmentShader: `uniform float uNight; varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c) * 2.0;
        float a = exp(-r * r * 3.5) * (0.35 + 0.65 * vA) * uNight;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(3.2, 0.25, 0.08) * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  mat.name = 'buildings:lights';
  lights = new THREE.Points(geo, mat);
  lights.name = 'buildings:lights';
  lights.frustumCulled = false;
  lights.matrixAutoUpdate = false;
  G.scene.add(lights);
}

// ------------------------------------------------------------------------------------------------
// queries helpers
// ------------------------------------------------------------------------------------------------

function findLot(x, z) {
  const W = G.world;
  if (W.lotAt) {
    try {
      return W.lotAt(x, z);
    } catch (_) {
      /* fall through */
    }
  }
  const cx = Math.floor((x + HALF) / CHUNK);
  const cz = Math.floor((z + HALF) / CHUNK);
  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) {
      const lots = W.lotsInChunk ? W.lotsInChunk(cx + ox, cz + oz) : null;
      if (!lots) continue;
      for (const lot of lots) {
        const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
        const dx = x - lot.cx, dz = z - lot.cz;
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        if (Math.abs(lx) <= lot.w / 2 && Math.abs(lz) <= lot.d / 2) return lot;
      }
    }
  }
  return null;
}

function buildingsOfChunk(cx, cz) {
  const key = cx * 64 + cz;
  let list = chunkBuildings.get(key);
  if (list) return list;
  list = [];
  eachLotInChunk(cx, cz, (lot) => {
    for (const b of getPlan(lot).buildings) list.push(b);
  });
  chunkBuildings.set(key, list);
  return list;
}

function chunkArgs(chunk, a2) {
  if (typeof chunk === 'number') return [chunk, a2];
  if (chunk && typeof chunk.cx === 'number') return [chunk.cx, chunk.cz];
  return [-1, -1];
}

function loadedData(chunk, a2) {
  const [cx, cz] = chunkArgs(chunk, a2);
  const ch = G.chunks && G.chunks.get ? G.chunks.get(cx, cz) : chunk && chunk.data ? chunk : null;
  return ch && ch.data ? ch.data.buildings || null : null;
}

const EMPTY = Object.freeze([]);

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

export const buildings = registerSystem({
  name: 'buildings',
  order: 50,

  /** POI types handled by landmarks.js (never built here) */
  LANDMARK_POI_TYPES,
  /** number of buildings with LOD0 / LOD1 content in loaded chunks */
  count: 0,
  /** glass panes broken this session */
  brokenCount: 0,
  /** far skyline + warning lights finished */
  get farReady() {
    return farReady;
  },
  /** the signage atlas (texture, slots) */
  get atlas() {
    return atlas;
  },

  provider: {
    name: 'buildings',
    order: 50,
    *setLOD(chunk, lod) {
      let d = chunk.data.buildings;
      if (!d) d = chunk.data.buildings = newChunkData(chunk);
      if (lod < 0 || lod >= 2) {
        if (d.bodies.length) removeColliders(d);
        buildings.count -= d.count;
        clearChunk(chunk, d);
        d.lod = lod;
        if (lod < 0) delete chunk.data.buildings;
        return;
      }
      if (!mats) return;
      const out = lod === 0 ? yield* buildLOD0(chunk, d) : yield* buildLOD1(chunk, d);
      buildings.count += out.count - d.count;
      swapIn(chunk, d, out, lod);
    },
    setPhysics(chunk, active) {
      const d = chunk.data.buildings;
      if (!d) return;
      if (d.bodies.length) removeColliders(d);
      if (active && d.lod === 0) createColliders(chunk, d);
    },
  },

  /**
   * at(x, z) → the building covering a ground point {id, lot, height, type, roofY, x, z, yaw,
   * flatRoof, poi, parts, ...} or null. Works for any lot (loaded or not); O(lot parts).
   */
  at(x, z) {
    if (!G.world || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    const lot = findLot(x, z);
    if (!lot || isLandmarkLot(lot)) return null;
    const plan = getPlan(lot);
    const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
    const dx = x - lot.cx, dz = z - lot.cz;
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    for (const b of plan.buildings) {
      for (const p of b.parts) {
        if (p.kind === 'crown') continue;
        if (lx >= p.x0 && lx <= p.x1 && lz >= p.z0 && lz <= p.z1) return b;
      }
    }
    return null;
  },

  /** inChunk(chunk | cx, cz?) → planned buildings of the chunk's lots (shared array) */
  inChunk(chunk, cz) {
    const [cx, z] = chunkArgs(chunk, cz);
    if (cx < 0) return EMPTY;
    return buildingsOfChunk(cx, z);
  },

  /** plan(lot) → {lot, open, buildings} (cached, deterministic) */
  plan(lot) {
    return lot ? getPlan(lot) : null;
  },

  /**
   * randomRoof(near?, radius = 500, rng?) → {x, y, z, building} on a flat walkable roof (top of
   * the main part, ≥ 40 m²) or null. `near` is {x, z} (default: the player).
   */
  randomRoof(near, radius, rng) {
    const n = near || (G.player && G.player.pos) || { x: 0, z: 0 };
    const r = radius || 500;
    const rand = rng && typeof rng.next === 'function' ? () => rng.next() : typeof rng === 'function' ? rng : Math.random;
    let list = allBuildings;
    if (!farReady) {
      list = [];
      const c0 = Math.floor((n.x - r + HALF) / CHUNK), c1 = Math.floor((n.x + r + HALF) / CHUNK);
      const d0 = Math.floor((n.z - r + HALF) / CHUNK), d1 = Math.floor((n.z + r + HALF) / CHUNK);
      for (let cx = Math.max(0, c0); cx <= Math.min(NCH - 1, c1); cx++) for (let cz = Math.max(0, d0); cz <= Math.min(NCH - 1, d1); cz++) for (const b of buildingsOfChunk(cx, cz)) list.push(b);
    }
    const cand = [];
    for (const b of list) {
      if (!b.flatRoof) continue;
      if ((b.x - n.x) * (b.x - n.x) + (b.z - n.z) * (b.z - n.z) > r * r) continue;
      cand.push(b);
    }
    for (let t = 0; t < 8 && cand.length; t++) {
      const b = cand[Math.floor(rand() * cand.length) % cand.length];
      // the highest walkable part (helipad crowns count); its centre is kept clear of roof clutter
      let top = null;
      for (const p of b.parts) {
        if (p.kind === 'spire' || p.kind === 'skeleton' || (p.kind === 'crown' && !(b.p && b.p.helipad))) continue;
        if (p.roof !== 'flat' && p.roof !== undefined) continue;
        if (!top || p.y1 > top.y1) top = p;
      }
      if (!top || (top.x1 - top.x0) * (top.z1 - top.z0) < 40) continue;
      const lot = b.lot;
      const lx = (top.x0 + top.x1) * 0.5, lz = (top.z0 + top.z1) * 0.5;
      const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
      return { x: lot.cx + lx * c + lz * s, y: lot.y + top.y1 + 0.05, z: lot.cz - lx * s + lz * c, building: b };
    }
    return null;
  },

  /** doors(chunk | cx, cz?) → [{x, y, z, yaw, poi, building}] of a LOD0 chunk (else []) */
  doors(chunk, cz) {
    const d = loadedData(chunk, cz);
    return d && d.lod === 0 ? d.doors : EMPTY;
  },

  /** glassPanes(chunk | cx, cz?) → breakable shop-window panes [{x, y, z, w, h, nx, nz, broken, building}] */
  glassPanes(chunk, cz) {
    const d = loadedData(chunk, cz);
    return d && d.lod === 0 ? d.panes : EMPTY;
  },

  /** parkingSpots(chunk | cx, cz?) → bays on open parking lots / carports [{x, y, z, yaw, kind, lot}] */
  parkingSpots(chunk, cz) {
    const d = loadedData(chunk, cz);
    return d && d.lod === 0 ? d.spots : EMPTY;
  },

  /** breakGlass(paneOrPoint, info?) → true when a pane broke (a point breaks the nearest within 1.5 m) */
  breakGlass(target, info) {
    if (!target) return false;
    if (target.key !== undefined && target.v0 !== undefined) return breakPane(target, info);
    return breakNear(target, null, 1.5, info);
  },

  /**
   * setDistrictLights(id, on) — power cut: windows, shop glass, signs, neon and street spill of
   * the district's loaded chunks go dark (`on === false`, per-chunk material swap to unlit
   * twins; chunk district = district at the chunk centre) or come back. → boolean.
   */
  setDistrictLights(id, on) {
    if (id === null || id === undefined) return false;
    const k = String(id);
    if (on === false) darkDistricts.add(k);
    else darkDistricts.delete(k);
    if (G.chunks && G.chunks.forEachLoaded) {
      G.chunks.forEachLoaded((ch) => {
        const d = ch.data && ch.data.buildings;
        if (d && d.meshes) applyDark(d);
      });
    }
    spillDirty = true;
    spillT = 0;
    return true;
  },

  /** districtLightsOn(id) → false while the district is in a power cut */
  districtLightsOn(id) {
    return !darkDistricts.has(String(id));
  },

  /** stats() → numbers for debugging / tests */
  stats() {
    let meshes = 0, colliders = 0, chunks0 = 0, chunks1 = 0;
    if (G.chunks && G.chunks.forEachLoaded) {
      G.chunks.forEachLoaded((ch) => {
        const d = ch.data && ch.data.buildings;
        if (!d) return;
        meshes += d.meshes.length;
        colliders += d.bodies.length;
        if (d.lod === 0) chunks0++;
        else if (d.lod === 1) chunks1++;
      });
    }
    let dark = 0;
    if (G.chunks && G.chunks.forEachLoaded) {
      G.chunks.forEachLoaded((ch) => {
        const d = ch.data && ch.data.buildings;
        if (d && d.dark) dark++;
      });
    }
    return { plans: plans.size, built: this.count, chunks0, chunks1, meshes, colliders, farMeshes: farMeshes.length, farReady, lights: lights ? lights.geometry.getAttribute('position').count : 0, atlasReady: !!(atlas && atlas.ready), broken: this.brokenCount, spill: spill ? spill.count : 0, darkChunks: dark, darkDistricts: darkDistricts.size };
  },

  init() {
    const scale = G.quality && G.quality.get ? G.quality.get('textureSize') || 1 : 1;
    atlas = new SignAtlas((CONFIG.WORLD_SEED >>> 0) ^ 0xb1d5, scale);
    atlas.createTexture();
    try {
      const pois = (G.world && G.world.pois) || [];
      atlas.assignPois(pois.filter((p) => p && p.lot && !LANDMARK_POI_TYPES.includes(p.type) && p.type !== 'safehouse'));
    } catch (err) {
      reportError(err, 'buildings', 'assignPois');
    }
    mats = makeMaterials();
    G.jobs.add(atlas.draw(), { priority: 90, key: 'buildings:atlas' });
    G.events.on('explosion', onExplosion);
    G.events.on('vehicle:collision', onCollision);
    // tests: no power cut survives a state reset
    G.events.on('debug:resetState', () => {
      for (const id of Array.from(darkDistricts)) buildings.setDistrictLights(id, true);
    });
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
    if (G.debug && G.debug.register) G.debug.register('buildings', () => this.stats());
  },

  start() {
    if (G.world && G.scene) G.jobs.add(buildFar(), { priority: 30, key: 'buildings:far' });
  },

  update(dt) {
    if (!mats) return;
    // night factor (shared uniform when the material library has one)
    const U = G.materials && G.materials.uniforms;
    let night = U && U.uNight && typeof U.uNight.value === 'number' ? U.uNight.value : G.materials && typeof G.materials.night === 'number' ? G.materials.night : 0;
    if (!Number.isFinite(night)) night = 0;
    if (Math.abs(night - nightCur) > 0.002) {
      nightCur = night;
      shellU.uNight.value = night;
      mats.signU.uSignK.value = 0.12 + night * 1.05;
      mats.signU.uNeonK.value = 0.55 + night * 2.9;
      mats.signU.uGlassK.value = 0.28 + night * 0.95;
      if (lights) lights.material.uniforms.uNight.value = Math.min(1, night * 1.2);
    }
    // facade clones follow the shared originals' night emissive (driven by G.materials)
    for (const e of facMats.values()) e.mat.emissiveIntensity = e.src.emissiveIntensity;
    // street light spill from shop fronts / neon (night only; rebuilt when LOD0 chunks change)
    const nk = nightCur > 0 ? nightCur : 0;
    spillT -= dt > 0 ? dt : 0.016;
    if (nk > 0.05 && spillDirty && spillT <= 0) {
      spillDirty = false;
      spillT = 0.4;
      try {
        rebuildSpill();
      } catch (err) {
        reportError(err, 'buildings', 'spill');
      }
    }
    if (spill) {
      spill.mesh.visible = nk > 0.05 && spill.count > 0;
      spill.mesh.material.opacity = Math.min(1, (nk - 0.05) * 1.3);
    }
    if (lights) {
      lightTime += dt > 0 ? dt : 0.016;
      lights.material.uniforms.uTime.value = lightTime;
      const pr = G.renderer && G.renderer.three ? G.renderer.three.getPixelRatio() : 1;
      lights.material.uniforms.uSize.value = 5 * pr;
    }
    if (!normDone) {
      normTimer -= dt > 0 ? dt : 0.016;
      if (normTimer <= 0) {
        normTimer = 2;
        try {
          normDone = normaliseMaterials() && atlas.ready && farReady;
        } catch (err) {
          normDone = true;
          reportError(err, 'buildings', 'normalise');
        }
      }
    }
  },
});

export default buildings;
