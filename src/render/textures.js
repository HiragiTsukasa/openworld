// MUGEN CITY — procedural texture library (G.textures, ARCHITECTURE §7; tex module).
//
//   G.textures.getSet('asphalt') → {map, normalMap, roughnessMap, emissiveMap, alpha, meta, ready}
//   G.textures.get('grass', {repeat: 8})     cached repeat variant (shares the image)
//   G.textures.frames('road_markings')       frame table of an atlas (UVs + metric sizes)
//   G.textures.makeSign('ミナト食堂', 'shop') / makePlate(seed) / shopName(seed, kind)
//
// Every key is generated lazily on first use, cached forever and comes as a PBR set:
//   map          sRGB albedo (alpha for cut-outs / decals)
//   normalMap    tangent-space normal from a height field (Sobel), OpenGL convention
//   roughnessMap ORM-packed: R = ambient occlusion, G = roughness, B = metalness (three.js reads
//                roughness from .g and metalness from .b; use it as aoMap / metalnessMap too)
//   emissiveMap  night emission (facades: RGBA data texture, alpha = per-window switch-on rank;
//                see materials.applyNightWindows)
// Generators (tex_*.js) are time-sliced generators: a set is returned immediately with tiny
// placeholder images in the key's average colour and is filled in place by a G.jobs job (the
// same THREE.Texture objects get the final images, so materials never need rebuilding).
// `G.textures.ready(key)`, `whenReady(key)`, `complete(key)` give control when pixels matter.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { RNG, hashString } from '../core/rng.js';
import {
  makeCanvas, canvasScope, texScaleOverride, freeCanvas, manageTexture, releaseTexture, restoreTexture, redrawable, textureState, placeholderCanvas, placeholderData,
  managedTextures, lostTextures, flushReleases,
} from './tex_core.js';
import { GROUND } from './tex_ground.js';
import { BUILD } from './tex_build.js';
import { SIGNS, SIGN_STYLES, drawSignTo, drawPlate, shopName, slogan, brandNames } from './tex_sign.js';
import { NATURE } from './tex_nature.js';
import { FX } from './tex_fx.js';
import { TEX_AVG } from './tex_avg.js';

/** key → definition {gen, base, baseAlpha, maps ('n' normal, 'r' ORM, 'e' emissive canvas, 'E' emissive data, 'm' emissive = map), alpha, clamp, data, rough, metal, meta} */
const DEFS = Object.assign({}, GROUND, BUILD, SIGNS, NATURE, FX);

/** alternative names → canonical keys */
const ALIASES = {
  leaves_broadleaf: 'leaves_1',
  leaves_pine: 'leaves_2',
  leaves_palm: 'leaves_3',
  leaves_bamboo: 'leaves_4',
  leaves_sakura: 'leaves_5',
  container: 'container_1',
  vending: 'vending_1',
  rubber_tread: 'rubber',
  tyre_tread: 'rubber',
  water_normal_2: 'water_ripple',
  stop_sign: 'traffic_signs',
};

const sets = new Map();
/** Source → set (every map of a set and all their clones share the Source) */
const sourceSet = new WeakMap();
const signs = new Map();
const plates = new Map();
const warned = new Set();
/** total CPU ms spent generating each key */
const generationMs = {};
/** longest single slice (ms) of each key's generation — the per-frame cost */
const stepMaxMs = {};
let pendingCount = 0;
let syncDepth = 0;
/** number of generator runs (first generations + re-generations) */
let generations = 0;

/** synchronous budget (ms) spent on a new key before it is handed to G.jobs */
const SYNC_MS = 3;
const JOB_PRIORITY = 65;
let lazyMode = false;
/** generated pixels that nothing uploaded stay readable for at least this long (ms) */
const KEEP_MS = 3000;
/**
 * ... and pixels that still wait for their first upload also for this many renderer.render()
 * calls (a few frames with every post pass): a long synchronous stretch between the generation
 * and the next drawn frame (the end of the boot, a hidden tab, a stepped test) must not turn a
 * finished set back into its placeholder just before it would have been uploaded.
 */
const KEEP_RENDERS = 60;

function renderCalls() {
  const r = G.renderer && G.renderer.three;
  return r && r.info && r.info.render ? r.info.render.frame || 0 : 0;
}

/** true while a generated image of the set has not reached the GPU yet */
function awaitsUpload(set) {
  const maps = mapsOf(set);
  for (let i = 0; i < maps.length; i++) {
    const img = maps[i].source.data;
    if (!img || img.__ph) continue;
    const st = textureState(maps[i]);
    if (st && !st.gpu) return true;
  }
  return false;
}

function canonical(key) {
  key = String(key);
  return ALIASES[key] || key;
}

function texScale() {
  return G.quality ? G.quality.get('textureSize') || 1 : 1;
}

/**
 * keys the camera sees from a metre away over most of the screen (the road surface, the tiled
 * floor of shop interiors): generated at the quality key `nearTextureSize` (full size on every
 * preset but low), not at `textureSize` (half size on phones) — at half size the asphalt grain is
 * visibly twice as coarse and the tile joints twice as wide.
 */
const NEAR_KEYS = new Set(['asphalt', 'asphalt_worn', 'tiles']);

/** generation scale of one key */
function scaleOf(key) {
  const k = texScale();
  if (!NEAR_KEYS.has(key) || !G.quality) return k;
  return Math.max(k, G.quality.get('nearTextureSize') || k);
}

/** baked averages of a key at its texture scale: [albedo hex, ORM hex | -1, albedo alpha 0..1, emissive hex | -1] or null */
function averageOf(key) {
  const t = TEX_AVG[scaleOf(key) >= 0.99 ? 1 : 0.5];
  return (t && t[key]) || null;
}

/** canvas → {data, width, height} with rows bottom-up (for DataTextures fed a canvas) */
function canvasData(c) {
  const w = c.width;
  const h = c.height;
  const src = c.getContext('2d').getImageData(0, 0, w, h).data;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) data.set(src.subarray(y * w * 4, (y + 1) * w * 4), (h - 1 - y) * w * 4);
  return { data, width: w, height: h };
}

function setupTex(tex, srgb, clamp) {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = G.quality ? G.quality.get('anisotropy') || 1 : 1;
  tex.needsUpdate = true;
  return tex;
}

function canvasTex(canvas, srgb, clamp) {
  return setupTex(new THREE.CanvasTexture(canvas), srgb, clamp);
}

function gpuBytes(img) {
  if (!img || !img.width) return 0;
  return Math.round(img.width * img.height * 4 * 1.333);
}

/** GPU estimate of a managed texture whose image may have been released */
function gpuBytesOf(tex) {
  const img = tex.source.data;
  if (img && !img.__ph) return gpuBytes(img);
  const st = textureState(tex);
  return st ? Math.round(st.w * st.h * 4 * 1.333) : 0;
}

function mapsOf(set) {
  const out = [set.map];
  if (set.normalMap) out.push(set.normalMap);
  if (set.roughnessMap) out.push(set.roughnessMap);
  if (set.emissiveMap && set.emissiveMap !== set.map) out.push(set.emissiveMap);
  return out;
}

/** true while every map of the set holds its real pixels on the CPU */
function hasPixels(set) {
  if (!set.generated) return false;
  const maps = mapsOf(set);
  for (let i = 0; i < maps.length; i++) {
    const img = maps[i].source.data;
    if (!img || img.__ph) return false;
  }
  return true;
}

/** create the set object with placeholder textures for a definition */
function createSet(key, def, fallback) {
  const maps = def.maps || '';
  const clamp = !!def.clamp;
  const avg = fallback ? null : averageOf(key);
  const set = {
    key,
    map: null,
    normalMap: null,
    roughnessMap: null,
    emissiveMap: null,
    alpha: !!def.alpha,
    meta: Object.assign({}, def.meta || null),
    fallback: !!fallback,
    /** colours are final: the images were generated, or the placeholders already show the exact average */
    ready: !!avg,
    /** the images were generated at least once */
    generated: false,
    /** a placeholder of this set was uploaded: something draws it */
    bound: false,
    error: null,
    bytes: 0,
    variants: [],
    liveAt: 0,
    liveRender: 0,
    _resolve: null,
    _promise: null,
    _gen: null,
    _scope: null,
  };
  const make = (name, hex, alpha, isData, srgb) => {
    let t;
    let ph;
    if (isData) {
      ph = placeholderData(hex, alpha);
      t = new THREE.DataTexture(ph.data, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.image = ph;
      t.flipY = false;
      setupTex(t, srgb, clamp);
    } else {
      ph = placeholderCanvas(hex, alpha);
      t = canvasTex(ph, srgb, clamp);
    }
    t.name = name;
    if (!fallback) {
      manageTexture(t, { placeholder: ph, onBind: () => onBind(set), regen: () => onBind(set) });
      sourceSet.set(t.source, set);
    }
    return t;
  };
  const base = avg && avg[0] !== undefined ? avg[0] : def.base === undefined ? 0x808080 : def.base;
  const baseAlpha = avg && avg[2] !== undefined && def.baseAlpha === undefined ? avg[2] : def.baseAlpha;
  set.map = make(key, base, baseAlpha, !!def.dataMap, !def.data);
  set.map.userData.meta = set.meta;
  if (maps.indexOf('n') >= 0) set.normalMap = make(key + ':normal', 0x8080ff, 1, false, false);
  if (maps.indexOf('r') >= 0) {
    const r = Math.round((def.rough === undefined ? 0.8 : def.rough) * 255);
    const m = Math.round((def.metal || 0) * 255);
    set.roughnessMap = make(key + ':orm', avg && avg[1] >= 0 ? avg[1] : (255 << 16) | (r << 8) | m, 1, false, false);
  }
  const glow = avg && avg[3] >= 0 ? avg[3] : 0x000000;
  if (maps.indexOf('E') >= 0) set.emissiveMap = make(key + ':emissive', glow, 1, true, true);
  else if (maps.indexOf('e') >= 0) set.emissiveMap = make(key + ':emissive', glow, 1, false, true);
  else if (maps.indexOf('m') >= 0) set.emissiveMap = set.map;
  return set;
}

/** final image of the right kind for a texture (canvas / data image), from what the generator returned */
function imageFor(tex, img) {
  const isCanvas = typeof img.getContext === 'function';
  if (tex.isDataTexture) return isCanvas ? canvasData(img) : { data: img.data, width: img.width, height: img.height };
  if (!isCanvas && img.data) {
    // data image for a canvas texture: paint it into a canvas (rows bottom-up → top-down)
    const c = makeCanvas(img.width, img.height);
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(img.width, img.height);
    for (let y = 0; y < img.height; y++) id.data.set(img.data.subarray((img.height - 1 - y) * img.width * 4, (img.height - y) * img.width * 4), y * img.width * 4);
    ctx.putImageData(id, 0, 0);
    return c;
  }
  return img;
}

/** installs a generated image; uploads it unless the GPU still holds the same pixels */
function swapImage(tex, img, used) {
  if (!tex || !img) return 0;
  const image = imageFor(tex, img);
  used.push(image);
  const st = textureState(tex);
  if (st) restoreTexture(tex, image, !st.gpu);
  else {
    tex.image = image;
    tex.dispose();
    tex.needsUpdate = true;
  }
  return gpuBytes(image);
}

function finish(set, raw) {
  const first = !set.generated;
  const used = [];
  if (raw) {
    const prev = canvasScope(set._scope);
    let bytes = 0;
    try {
      bytes += swapImage(set.map, raw.map, used);
      bytes += swapImage(set.normalMap, raw.normalMap, used);
      bytes += swapImage(set.roughnessMap, raw.roughnessMap, used);
      if (set.emissiveMap !== set.map) bytes += swapImage(set.emissiveMap, raw.emissiveMap, used);
    } finally {
      canvasScope(prev);
    }
    if (raw.meta) Object.assign(set.meta, raw.meta);
    if (!averageOf(set.key)) {
      // no baked average (a key added without re-running tools/tex_avg.mjs): the stand-in left
      // after the release is a 4 × 4 reduction of the real image instead of the definition colour
      for (const t of mapsOf(set)) {
        const st = textureState(t);
        if (st) st.placeholder = null;
      }
    }
    set.bytes = bytes;
    set.generated = true;
    set.liveAt = performance.now();
    set.liveRender = renderCalls();
  }
  // scratch canvases of the generator: free their pixels now instead of waiting for the GC
  if (set._scope) {
    for (let i = 0; i < set._scope.length; i++) if (used.indexOf(set._scope[i]) < 0) freeCanvas(set._scope[i]);
    set._scope = null;
  }
  set.ready = true;
  set._gen = null;
  pendingCount = Math.max(0, pendingCount - 1);
  const res = set._resolve;
  set._resolve = null;
  set._promise = null;
  if (res) res(set);
  if (first && G.events) G.events.emit('texture:ready', { key: set.key, set });
}

/** advance a set's generator by one slice; true when finished */
function stepSet(set) {
  if (!set._gen) return true;
  const prev = canvasScope(set._scope);
  const prevScale = texScaleOverride(scaleOf(set.key));
  const t0 = performance.now();
  let r;
  try {
    r = set._gen.next();
  } catch (err) {
    texScaleOverride(prevScale);
    canvasScope(prev);
    reportError(err, 'textures', set.key);
    set.error = err;
    finish(set, null);
    return true;
  }
  texScaleOverride(prevScale);
  canvasScope(prev);
  const dt = performance.now() - t0;
  generationMs[set.key] = Math.round(((generationMs[set.key] || 0) + dt) * 100) / 100;
  if (dt > (stepMaxMs[set.key] || 0)) stepMaxMs[set.key] = Math.round(dt * 100) / 100;
  if (r.done) {
    finish(set, r.value);
    return true;
  }
  return false;
}

function runFor(set, ms) {
  const t0 = performance.now();
  while (set._gen && performance.now() - t0 < ms) stepSet(set);
  return !set._gen;
}

/** starts (or re-starts) the generator of a set unless it is running */
function startGeneration(set, sync) {
  if (set._gen || set.fallback) return;
  const def = DEFS[set.key];
  if (!def) return;
  const seed = hashString(set.key) ^ 0x5bd1e995;
  set._scope = [];
  try {
    set._gen = def.gen(set.key, seed >>> 0, def);
  } catch (err) {
    reportError(err, 'textures', set.key);
    set._scope = null;
    set.ready = true;
    return;
  }
  generations++;
  pendingCount++;
  if (!G.jobs || syncDepth > 0 || sync) {
    runFor(set, Infinity);
    return;
  }
  if (runFor(set, SYNC_MS)) return;
  G.jobs.add(
    function* textureJob() {
      while (!stepSet(set)) yield;
    },
    { priority: JOB_PRIORITY, key: 'tex:' + set.key }
  );
}

/** a placeholder of the set went to the GPU: it is drawn (or its GPU copy was lost) → make the pixels */
function onBind(set) {
  set.bound = true;
  if (set._gen || hasPixels(set)) return;
  startGeneration(set, false);
  // a placeholder is on screen (an object that appeared without a cold jump: a walk-in interior,
  // a spawned vehicle): the other sets of the scene are queued before they are drawn and the job
  // budget goes up until all of them are in
  if (lazyMode && G.ready && set._gen && !rushState.on) textures.rush(RUSH_BIND_S);
}

/**
 * true when drawing texture `t` of set `s` now would show the placeholder: the set was never
 * generated, or (lazy mode) its pixels were dropped again before this map reached the GPU
 * (trim(): generated for a scene that was never drawn — behind the loading screen, behind the
 * camera). Eager sets (test mode) keep their pixels until the first upload: nothing to look for.
 * (stats().dropped; the scene walk — wantedNear — classifies by itself)
 */
function showsPlaceholder(t, s) {
  if (s.fallback) return false;
  if (!s.generated) return true;
  if (!lazyMode) return false;
  const img = t.source.data;
  if (img && !img.__ph) return false;
  const st = textureState(t);
  return !!st && !st.gpu;
}

/** the material slots (and every texture uniform) the scene walk looks at */
const MAP_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'lightMap'];
/**
 * Within this distance (m) of the player a generated set is made ready ahead of its first draw:
 * its pixels are uploaded although the object is behind the camera, and a set that lost its
 * pixels before any upload counts as missing again. Farther away a texture goes to the GPU with
 * its first draw, as ever: half of the sets a scene references sit hundreds of metres behind the
 * camera, and uploading all of them costs 5–10 MB of texture memory per place.
 */
const PREPARE_M = 120;

const refOut = { x: 0, z: 0 };
/** where the player is (the camera, before there is one) → {x, z} (shared object) */
function refPos() {
  const pl = G.player;
  let p = pl && pl.pos ? pl.pos : null;
  if (!p) {
    const c = G.camera;
    p = c ? c.position || (c.three && c.three.position) || null : null;
  }
  refOut.x = p && p.x === p.x ? p.x : 0;
  refOut.z = p && p.z === p.z ? p.z : 0;
  return refOut;
}

const nearBox = new THREE.Box3();
/** statistics of the last completeNear() (textures.lastArrival) */
const lastArrival = { ms: 0, walkMs: 0, uploadMs: 0, uploads: 0, wanted: 0, near: 0, made: 0, cut: 0 };

/**
 * horizontal distance (m) from (x, z) to the world bounds of a scene object: 0 inside, Infinity
 * for an object that draws nothing, 0 when the bounds are unknown
 */
function boundsDistance(o, x, z) {
  try {
    let box = null;
    let temp = false;
    if (o.boundingBox !== undefined && typeof o.computeBoundingBox === 'function') {
      // instanced / batched / skinned meshes: the bounds of what they draw (not cached here: their
      // owners fill the instances at their own pace)
      if (o.boundingBox === null) {
        o.computeBoundingBox();
        temp = true;
      }
      box = o.boundingBox;
      if (temp) o.boundingBox = null;
    } else if (o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box = o.geometry.boundingBox;
    }
    if (!box) return 0;
    if (box.isEmpty()) return Infinity;
    // (a mesh built since the last frame has no world matrix yet)
    o.updateWorldMatrix(true, false);
    nearBox.copy(box).applyMatrix4(o.matrixWorld);
    const dx = x < nearBox.min.x ? nearBox.min.x - x : x > nearBox.max.x ? x - nearBox.max.x : 0;
    const dz = z < nearBox.min.z ? nearBox.min.z - z : z > nearBox.max.z ? z - nearBox.max.z : 0;
    const d = Math.sqrt(dx * dx + dz * dz);
    return d === d ? d : 0;
  } catch (_) {
    return 0;
  }
}

/**
 * the sets that visible scene objects use and that would show their placeholder →
 * [{set, dist, uses: Texture[]}]; dist = metres from (x, z) to the nearest object that uses the
 * set (`ranked`: nearest first). A set that was never generated counts wherever its object is; a
 * set that lost its pixels before any upload (trim) counts within PREPARE_M of (x, z) — farther
 * away it is made again when it is drawn. `uploads` (optional array) receives the textures of
 * generated sets within PREPARE_M whose pixels still wait on the CPU for their first draw.
 */
function wantedNear(x, z, ranked, uploads) {
  const scene = G.scene;
  /** @type {Map<any, {set: any, dist: number, uses: any[]}>} */
  const found = new Map();
  // per material: flat triples [texture, set, kind]; kind 0 = never generated, 1 = generated but
  // the pixels were dropped before the upload, 2 = generated, pixels wait on the CPU (1, 2: lazy
  // mode only; eager sets keep their pixels until the first upload)
  const perMaterial = new Map();
  const usesOf = (m) => {
    let list = perMaterial.get(m);
    if (list !== undefined) return list;
    list = null;
    const add = (t) => {
      if (!t || !t.isTexture || !t.source) return;
      const s = sourceSet.get(t.source);
      if (!s || s.fallback) return;
      let kind = 0;
      if (s.generated) {
        if (!lazyMode) return;
        const st = textureState(t);
        if (!st || st.gpu) return;
        const img = t.source.data;
        kind = img && !img.__ph ? 2 : 1;
        if (kind === 2 && (!uploads || s._gen)) return;
      }
      if (!list) list = [];
      list.push(t, s, kind);
    };
    for (let i = 0; i < MAP_SLOTS.length; i++) add(m[MAP_SLOTS[i]]);
    const u = m.uniforms;
    if (u) {
      for (const k in u) {
        const v = u[k] && u[k].value;
        if (v && v.isTexture) add(v);
      }
    }
    perMaterial.set(m, list);
    return list;
  };
  if (scene && scene.traverseVisible) {
    scene.traverseVisible((o) => {
      const m = o.material;
      if (!m) return;
      let d = -1;
      const multi = Array.isArray(m);
      const n = multi ? m.length : 1;
      for (let i = 0; i < n; i++) {
        const mat = multi ? m[i] : m;
        const list = mat ? usesOf(mat) : null;
        if (!list) continue;
        if (d < 0) d = boundsDistance(o, x, z);
        for (let k = 0; k < list.length; k += 3) {
          const t = list[k];
          const kind = list[k + 2];
          if (kind !== 0 && d > PREPARE_M) continue;
          if (kind === 2) {
            if (uploads.indexOf(t) < 0) uploads.push(t);
            continue;
          }
          const set = list[k + 1];
          let e = found.get(set);
          if (!e) found.set(set, (e = { set, dist: Infinity, uses: [] }));
          if (e.uses.indexOf(t) < 0) e.uses.push(t);
          if (d < e.dist) e.dist = d;
        }
      }
    });
  }
  sets.forEach((s) => {
    if (s.fallback || s.generated || found.has(s)) return;
    // shader inputs (noise, water normals) sit in uniforms that no scene walk finds: first.
    // A placeholder that was drawn by something the walk does not see: last.
    if (DEFS[s.key] && DEFS[s.key].data) found.set(s, { set: s, dist: 0, uses: [] });
    else if (s.bound) found.set(s, { set: s, dist: Infinity, uses: [] });
  });
  const list = Array.from(found.values());
  if (ranked) list.sort((a, b) => a.dist - b.dist);
  return list;
}

/** uploads the generated images of a set now (the textures the scene uses, else its own maps) */
function uploadSet(set, uses) {
  uploadList(uses && uses.length > 0 ? uses : mapsOf(set));
}

/**
 * uploads generated images now instead of with their first draw: pixels that wait on the CPU for
 * an object behind the camera are dropped after a few seconds (trim) and the set would be
 * generated a second time, behind its placeholder, when the camera turns to it
 */
function uploadList(list) {
  const r = G.renderer && G.renderer.three;
  if (!r || typeof r.initTexture !== 'function') return;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const img = t && t.source ? t.source.data : null;
    if (!img || img.__ph) continue;
    const st = textureState(t);
    if (st && st.gpu) continue;
    try {
      r.initTexture(t);
    } catch (err) {
      reportError(err, 'textures', 'upload');
      return;
    }
  }
}

/** per-frame job budget (ms) while a rush has sets to make: touch / desktop */
const RUSH_BUDGET_TOUCH_MS = 10;
const RUSH_BUDGET_MS = 12;
/** a rush looks at the scene in each of its first frames, then this often (ms): the walk is not free */
const RUSH_EAGER_FRAMES = 3;
const RUSH_LOOK_MS = 200;
/**
 * ... and stays on the lookout at least this long (ms and frames) with nothing to do: the systems
 * build their objects (props, landmarks, vehicles) in the frames after a jump
 */
const RUSH_MIN_MS = 1500;
const RUSH_MIN_FRAMES = 30;
/** length (s) of the rush that a drawn placeholder starts by itself */
const RUSH_BIND_S = 3;
/**
 * the rush (see textures.rush): t0 / until / next = performance.now() of its start, its end and
 * its next look at the scene; frames = looks so far; (x, z, radius, syncMs) = sets drawn within
 * `radius` of (x, z) are finished inside the look of the first frames while syncMs lasts
 */
const rushState = { on: false, t0: 0, until: 0, maxFrames: 0, next: 0, frames: 0, x: 0, z: 0, radius: 0, syncMs: 0, left: 0 };
/** the last settled() result: a second call right after it (a fade-in behind its caller's wait) answers at once */
const lastSettled = { at: -1e9, frame: -10, left: 0 };
/** sets the rush queued → the textures to upload when they are done */
const rushSets = new Map();
const rushUploads = [];

function rushBudget() {
  return G.quality && G.quality.touch ? RUSH_BUDGET_TOUCH_MS : RUSH_BUDGET_MS;
}

function endRush() {
  rushState.on = false;
  rushState.left = 0;
  rushSets.clear();
  if (G.jobs && G.jobs.boost) G.jobs.boost('tex', 0);
}

/** one look at the scene during a rush (after the frame's updates, before its draw) */
function rushStep(t) {
  const R = rushState;
  R.frames++;
  R.next = R.frames < RUSH_EAGER_FRAMES ? 0 : t + RUSH_LOOK_MS;
  let left = 0;
  try {
    const eager = R.syncMs > 0 && R.frames <= RUSH_EAGER_FRAMES;
    rushUploads.length = 0;
    // (distances from the arrival point while its sets are finished, then from where the player is)
    const p = eager ? R : refPos();
    const list = wantedNear(p.x, p.z, eager, rushUploads);
    uploadList(rushUploads);
    rushUploads.length = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const s = e.set;
      if (!s._gen) startGeneration(s, false);
      if (eager && s._gen && e.dist <= R.radius && R.syncMs > 0) {
        // built since the jump, next to the player: no frame with its placeholder
        const a = performance.now();
        syncDepth++;
        try {
          runFor(s, R.syncMs);
        } finally {
          syncDepth--;
        }
        R.syncMs -= performance.now() - a;
      }
      const near = e.dist <= PREPARE_M;
      if (s._gen || !s.generated) {
        rushSets.set(s, near ? e.uses : null);
        left++;
      } else {
        if (G.jobs) G.jobs.cancel('tex:' + s.key);
        rushSets.delete(s);
        if (near) uploadSet(s, e.uses);
      }
    }
    // what the rush made near the player goes to the GPU at once: a set that is not in view yet
    // must not lose its pixels (see trim) and be generated a second time when the camera turns
    rushSets.forEach((uses, s) => {
      if (s._gen) return;
      rushSets.delete(s);
      if (s.generated && uses) uploadSet(s, uses);
    });
  } catch (err) {
    reportError(err, 'textures', 'rush');
  }
  // (keys that pixel readers asked for — the terrain's ground layers — count as well)
  left = Math.max(left, pendingCount);
  R.left = left;
  if (left === 0 ? t - R.t0 >= RUSH_MIN_MS && R.frames >= RUSH_MIN_FRAMES : t >= R.until && R.frames >= R.maxFrames) {
    endRush();
    return;
  }
  // (the boost expires by itself when the looks stop: a paused game)
  if (G.jobs && G.jobs.boost) G.jobs.boost('tex', left > 0 ? rushBudget() : 0, 1.5);
}

/** the sets the next frames will draw and that would show their placeholder (see wantedNear) */
function wantedSets() {
  const p = refPos();
  const list = wantedNear(p.x, p.z, false, null);
  const out = [];
  for (let i = 0; i < list.length; i++) out.push(list[i].set);
  return out;
}

function redrawSign(text, st, w, h) {
  const c = makeCanvas(w, h);
  try {
    drawSignTo(c.getContext('2d'), 0, 0, w, h, String(text), st);
  } catch (err) {
    reportError(err, 'textures', 'makeSign');
  }
  return c;
}

const uvOut = { u0: 0, v0: 0, u1: 1, v1: 1 };

export const textures = registerSystem({
  name: 'textures',
  order: 15,

  /** every supported (canonical) texture key */
  keys: Object.keys(DEFS),
  /** alternative key names → canonical key */
  aliases: ALIASES,
  /** CPU ms spent generating each key (diagnostics) */
  generationMs,
  /** longest single time slice per key in ms (must stay well below 30) */
  stepMaxMs,

  /**
   * get(key, opts?) → cached THREE.Texture (colour map by default).
   * opts: {type: 'map'|'normal'|'roughness'|'orm'|'emissive', repeat: number|[x, y]}.
   * A `repeat` returns a cached clone sharing the same image. Unknown keys return a neutral
   * fallback and warn once (never throws).
   * @param {string} key
   * @param {{type?: string, repeat?: number|number[]}} [opts]
   * @returns {THREE.Texture|null}
   */
  get(key, opts) {
    const set = this.getSet(key);
    const type = opts && opts.type ? opts.type : 'map';
    let tex = set.map;
    if (type === 'normal') tex = set.normalMap;
    else if (type === 'roughness' || type === 'orm') tex = set.roughnessMap;
    else if (type === 'emissive') tex = set.emissiveMap;
    if (!tex || !opts || opts.repeat === undefined) return tex || null;
    const rx = Array.isArray(opts.repeat) ? opts.repeat[0] : opts.repeat;
    const ry = Array.isArray(opts.repeat) ? opts.repeat[1] : opts.repeat;
    const vkey = type + '|' + rx + 'x' + ry;
    let v = set.variants.find((t) => t.userData.vkey === vkey);
    if (!v) {
      v = tex.clone();
      v.userData = { vkey, meta: set.meta };
      v.repeat.set(rx, ry);
      // shares the Source's GPU texture: bump only the clone (no re-upload of the image)
      v.version++;
      set.variants.push(v);
    }
    return v;
  },

  /**
   * getSet(key) → {map, normalMap, roughnessMap (ORM), emissiveMap, alpha, meta, ready} (cached;
   * maps are null when a key has none). Returned immediately; images fill in when `ready`.
   * meta: {tile (metres per repeat)}, facades {tileW, tileH, floors, bays, groundFloor?,
   * litRatio}, atlases {frames}.
   * @param {string} key
   */
  getSet(key) {
    const k = canonical(key);
    let set = sets.get(k);
    if (set) return set;
    const def = DEFS[k];
    if (!def) {
      if (!warned.has(k)) {
        warned.add(k);
        console.warn('[MUGEN] textures: unknown key "' + k + '" (neutral fallback used)');
      }
      set = createSet(k, { base: 0x8a8a8a, maps: 'nr', rough: 0.8 }, true);
      set.ready = true;
      sets.set(k, set);
      return set;
    }
    set = createSet(k, def, false);
    sets.set(k, set);
    // lazy: the pixels are made when something draws the set (its placeholder reaches the GPU),
    // when a pixel consumer asks (whenReady / complete) or by completeVisible()
    if (!lazyMode) startGeneration(set, false);
    return set;
  },

  /** has(key) → true when `key` (or an alias) is a known texture key. */
  has(key) {
    return !!DEFS[canonical(key)];
  },

  /** ready(key) → true once the key's final images were generated (false for never-requested keys). */
  ready(key) {
    const s = sets.get(canonical(key));
    return !!(s && (s.generated || s.fallback));
  },

  /**
   * whenReady(key) → Promise<set> resolved when the key's real pixels are readable from
   * `set.map.image` (…normalMap / roughnessMap / emissiveMap): starts generation, or generates
   * again when the CPU copy was released after the upload. Read the pixels in the callback (or
   * within ~3 s): they are dropped again once uploaded / unused.
   * @param {string} key
   */
  whenReady(key) {
    const s = this.getSet(key);
    if (s.fallback) return Promise.resolve(s);
    if (hasPixels(s)) {
      s.liveAt = performance.now();
      return Promise.resolve(s);
    }
    if (!s._gen) startGeneration(s, false);
    if (!s._gen) return Promise.resolve(s);
    if (!s._promise) s._promise = new Promise((res) => (s._resolve = res));
    return s._promise;
  },

  /**
   * average(key) → [albedo sRGB hex, ORM hex | -1, albedo alpha 0..1, emissive hex | -1] or null:
   * the baked average colours of a key at the current texture scale (src/render/tex_avg.js,
   * written by tools/tex_avg.mjs). Available at once, without generating the set — use it instead
   * of averaging `set.map.image` yourself.
   * @param {string} key
   */
  average(key) {
    return averageOf(canonical(key));
  },

  /**
   * manage(texture, opts?) → texture. For textures created outside this module whose pixels never
   * change after the upload (atlases, baked data textures): the CPU copy is dropped right after
   * three.js uploaded it (see tex_core.js manageTexture for opts: regen, onRelease, keep, ...).
   * Give the texture a `name` first — it is listed in inventory(). `opts.upload: true` uploads the
   * texture now (renderer.initTexture) instead of with the first draw that uses it, so the CPU
   * copy goes away at once and the first use does not hitch.
   * @param {THREE.Texture} texture
   * @param {object} [opts]
   */
  manage(texture, opts) {
    manageTexture(texture, opts);
    if (opts && opts.upload) {
      try {
        const three = G.renderer && G.renderer.three;
        if (three && three.initTexture && texture.image) three.initTexture(texture);
      } catch (_) {
        /* uploaded with the first draw instead */
      }
    }
    return texture;
  },

  /**
   * pixels(key) → the set when its real pixels are readable right now (see whenReady), else null
   * — and generation is started. For job generators that poll: `while (!(set = T.pixels(k))) yield;`
   * (the texture job has a higher priority, so it runs in between).
   * @param {string} key
   */
  pixels(key) {
    const s = this.getSet(key);
    if (s.fallback) return s;
    if (hasPixels(s)) {
      s.liveAt = performance.now();
      return s;
    }
    if (!s._gen) startGeneration(s, false);
    if (!s._gen && (hasPixels(s) || s.error)) return s;
    return null;
  },

  /**
   * complete(keyOrKeys?) → makes the real pixels of the keys (every requested key when omitted)
   * available synchronously, like whenReady(). Use only where pixels are needed now (tests,
   * reading image data); it can take 10–100 ms per key.
   * @param {string|string[]} [keys]
   */
  complete(keys) {
    syncDepth++;
    try {
      const list = keys === undefined ? Array.from(sets.keys()) : Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        const s = this.getSet(k);
        if (s.fallback) continue;
        if (!s._gen && !hasPixels(s)) startGeneration(s, true);
        runFor(s, Infinity);
        s.liveAt = performance.now();
      }
    } finally {
      syncDepth--;
    }
  },

  /**
   * completeVisible(maxMs = Infinity) → number of sets finished. Synchronously generates every
   * set that the scene draws and that still shows its placeholder: sets referenced by materials
   * of visible scene objects, sets whose placeholder already reached the GPU, and requested
   * shader inputs (noise, water normals). Called by itself on `game:ready` (before the first
   * frame); call it behind a loading screen after a teleport to avoid placeholders.
   * @param {number} [maxMs]
   */
  completeVisible(maxMs) {
    const list = wantedSets();
    const t0 = performance.now();
    const limit = maxMs === undefined ? Infinity : maxMs;
    let n = 0;
    syncDepth++;
    try {
      for (const s of list) {
        if (performance.now() - t0 > limit) break;
        if (!s._gen) startGeneration(s, true);
        runFor(s, Infinity);
        n++;
      }
    } finally {
      syncDepth--;
    }
    return n;
  },

  /**
   * completeNear(x, z, radius = 80, maxMs = Infinity, nearMs = maxMs) → number of sets finished.
   * The arrival variant of completeVisible(): synchronously generates the sets that the scene
   * draws and that still show their placeholder, nearest first — the distance of a set is the
   * horizontal distance from (x, z) to the bounds of the nearest visible scene object using it.
   * Sets within `radius` may take up to `nearMs` of wall-clock time in total, the others are
   * made only while less than `maxMs` has passed; a set that is cut off, and every set that did
   * not get its turn, continues as a 'tex:<key>' job. Finished sets are uploaded at once.
   * Follow it with rush() so the rest arrives quickly. No-op (0) outside lazy mode.
   * @param {number} x
   * @param {number} z
   * @param {number} [radius]
   * @param {number} [maxMs]
   * @param {number} [nearMs]
   */
  completeNear(x, z, radius, maxMs, nearMs) {
    if (!lazyMode) return 0;
    const t0 = performance.now();
    const r = radius === undefined ? 80 : radius;
    const soft = maxMs === undefined ? Infinity : maxMs;
    const hard = nearMs === undefined ? soft : Math.max(soft, nearMs);
    const waiting = [];
    const list = wantedNear(Number(x) || 0, Number(z) || 0, true, waiting);
    const A = lastArrival;
    A.walkMs = performance.now() - t0;
    uploadList(waiting);
    A.uploads = waiting.length;
    A.uploadMs = performance.now() - t0 - A.walkMs;
    A.wanted = list.length;
    A.near = 0;
    A.cut = 0;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i].set;
      if (list[i].dist <= r) A.near++;
      const left = (list[i].dist <= r ? hard : soft) - (performance.now() - t0);
      if (left > 0) {
        if (!s._gen) startGeneration(s, false);
        if (s._gen) {
          // (a generator that asks for another key's pixels gets them synchronously)
          syncDepth++;
          try {
            runFor(s, left);
          } finally {
            syncDepth--;
          }
        }
        if (!s._gen && s.generated) {
          n++;
          if (G.jobs) G.jobs.cancel('tex:' + s.key);
          if (list[i].dist <= PREPARE_M) uploadSet(s, list[i].uses);
          continue;
        }
      }
      // out of time: the frame loop carries on
      A.cut++;
      if (!s._gen) startGeneration(s, false);
    }
    A.made = n;
    A.ms = performance.now() - t0;
    return n;
  },

  /**
   * lastArrival → {ms, walkMs, uploadMs, uploads, wanted, near, made, cut}: what the last
   * completeNear() did (diagnostics): total / scene walk / upload time, textures uploaded
   * that only waited for their first draw, sets wanted (within the radius), finished, cut off
   */
  lastArrival,

  /**
   * wanted(x = 0, z = 0) → [{key, dist}] (diagnostics, tests): the sets completeNear(x, z) would
   * make, in its order — `dist` = metres from (x, z) to the nearest visible scene object using
   * the set (Infinity: a placeholder was drawn by something the scene walk does not see).
   * @param {number} [x]
   * @param {number} [z]
   */
  wanted(x, z) {
    return wantedNear(Number(x) || 0, Number(z) || 0, true).map((e) => ({ key: e.set.key, dist: Math.round(e.dist * 10) / 10 }));
  },

  /**
   * rush(seconds = 5, at?) — after a cold jump (teleport, respawn, fast travel): for up to
   * `seconds` every set the scene draws is queued whether its placeholder was drawn yet or not,
   * uploaded as soon as it is done, and the job budget is raised while sets are missing
   * (G.jobs.boost('tex', 10 ms on touch / 12 ms)). The scene is looked at after the updates of
   * each of the first three frames, then five times per second; the rush ends when nothing is
   * left (not before 1.5 s: objects keep appearing after a jump) or after `seconds` (and at
   * least 30 frames per second asked: a device that draws 3 fps gets its frames).
   * `at` = {x, z, radius = 80, ms = 0}: sets drawn within `radius` of (x, z) that turn up in the
   * first three frames are finished at once, before the frame is drawn, for at most `ms` of
   * wall-clock time in total. G.chunks.ensureLoadedAround starts a rush by itself.
   * @param {number} [seconds]
   * @param {{x: number, z: number, radius?: number, ms?: number}} [at]
   */
  rush(seconds, at) {
    if (!lazyMode || !G.jobs) return;
    const t = performance.now();
    const s = seconds > 0 ? seconds : 5;
    const R = rushState;
    lastSettled.at = -1e9;
    R.on = true;
    R.t0 = t;
    R.until = t + s * 1000;
    R.maxFrames = Math.ceil(s * 30);
    R.frames = 0;
    // (the first look happens after the updates of the next frame: the caller may still be
    // building the scene)
    R.next = 0;
    R.left = 0;
    if (at && Number.isFinite(at.x) && Number.isFinite(at.z)) {
      R.x = at.x;
      R.z = at.z;
      R.radius = at.radius === undefined ? 80 : at.radius;
      R.syncMs = at.ms > 0 ? at.ms : 0;
    } else R.syncMs = 0;
  },

  /** rushing → true while a rush() is on */
  get rushing() {
    return rushState.on;
  },

  /**
   * settled(maxSeconds = 2.5) → Promise<number> resolved when the scene shows no placeholder any
   * more (visiblePending() === 0 and no key is generating; checked after two frames at the
   * earliest: the systems build their objects in the frames after a jump) or after `maxSeconds`
   * of real time, with the number of sets still missing. Keeps a rush() going meanwhile. A fade
   * around a teleport waits for it before it opens:
   * `teleport(); await G.textures.settled(); G.ui.fade(false)` (G.ui.fade(false) does it by
   * itself). Resolves at once (0) outside lazy mode, and with the previous result when called
   * again within a frame and 250 ms of the last one with no rush() started in between.
   * @param {number} [maxSeconds]
   * @returns {Promise<number>}
   */
  settled(maxSeconds) {
    if (!lazyMode || !G.jobs) return Promise.resolve(0);
    const limit = (maxSeconds > 0 ? maxSeconds : 2.5) * 1000;
    const t0 = performance.now();
    const frame = () => (G.time ? G.time.frame : 0);
    const f0 = frame();
    if (f0 - lastSettled.frame <= 1 && t0 - lastSettled.at < 250) return Promise.resolve(lastSettled.left);
    if (!rushState.on) this.rush(limit / 1000 + 0.5);
    else rushState.until = Math.max(rushState.until, t0 + limit + 500);
    return new Promise((resolve) => {
      const check = () => {
        const el = performance.now() - t0;
        if (el < limit && frame() - f0 < 2 && el < 400) {
          setTimeout(check, 40);
          return;
        }
        let n = 0;
        try {
          n = Math.max(wantedSets().length, pendingCount);
        } catch (_) {
          n = 0;
        }
        if (n === 0 || el >= limit) {
          lastSettled.at = performance.now();
          lastSettled.frame = frame();
          lastSettled.left = n;
          resolve(n);
        } else setTimeout(check, 100);
      };
      check();
    });
  },

  /**
   * invalidate(keyOrKeys?) → number of sets put back (diagnostics, tests): the generated sets
   * (every one when omitted) return to their placeholder as if they had never been made — CPU
   * pixels and GPU copy are dropped; they are generated again when something draws them (or by
   * complete / completeNear / whenReady).
   * @param {string|string[]} [keys]
   */
  invalidate(keys) {
    const list = keys === undefined ? Array.from(sets.keys()) : Array.isArray(keys) ? keys : [keys];
    let n = 0;
    for (const k of list) {
      const s = sets.get(canonical(k));
      if (!s || s.fallback || s._gen || !s.generated) continue;
      for (const t of mapsOf(s)) {
        if (!textureState(t)) continue;
        releaseTexture(t);
        // (the stand-in image becomes the texture again; every user re-uploads it)
        restoreTexture(t, t.source.data, true);
      }
      s.generated = false;
      s.bound = false;
      s.bytes = 0;
      n++;
    }
    return n;
  },

  /**
   * visiblePending() → number of sets that the scene draws (see completeVisible) and that are not
   * generated yet. 0 = the next frame shows no placeholder.
   */
  visiblePending() {
    return wantedSets().length;
  },

  /**
   * queueVisible() → number of sets queued: like completeVisible() but through G.jobs (sliced,
   * key 'tex:<key>') — a loading loop that waits for `G.jobs.pending === 0` waits for them.
   */
  queueVisible() {
    const list = wantedSets();
    let n = 0;
    for (const s of list) {
      if (s._gen) continue;
      startGeneration(s, false);
      n++;
    }
    return n;
  },

  /**
   * regenerateAll() → {sets, lost}. For a restored WebGL context: re-generates every generated
   * set (they re-upload when done) and reports how many other managed textures lost their GPU
   * copy without a way to re-create it (`lost` > 0 → reload the page). Without this call the same
   * happens lazily, texture by texture, as three.js re-uploads the placeholders.
   */
  regenerateAll() {
    let n = 0;
    sets.forEach((s) => {
      if (s.fallback || !s.generated) return;
      for (const t of mapsOf(s)) {
        const st = textureState(t);
        if (st) {
          st.gpu = false;
          st.released = false;
        }
      }
      if (!s._gen && !hasPixels(s)) {
        startGeneration(s, false);
        n++;
      }
    });
    return { sets: n, lost: lostTextures() };
  },

  /** lost → managed textures whose GPU copy is gone and that cannot regenerate (see regenerateAll) */
  get lost() {
    return lostTextures();
  },

  /**
   * inventory() → [{name, w, h, cpuBytes, released, gpu, lost, regen}] of every managed texture
   * (sets, signs, plates and the atlases other modules registered with tex_core.manageTexture).
   * `cpuBytes` > 0 = the pixels are still held on the CPU.
   */
  inventory() {
    return managedTextures().map((r) => ({ name: r.name, w: r.w, h: r.h, cpuBytes: r.cpuBytes, released: r.released, gpu: r.gpu, lost: r.lost, regen: r.regen }));
  },

  /**
   * trim(force = false) → number of images released: drops the CPU pixels of generated sets,
   * signs and plates that were uploaded, or that nothing used for a few seconds (`force`: now).
   * Runs by itself about once per second.
   */
  trim(force) {
    flushReleases();
    const now = performance.now();
    let n = 0;
    sets.forEach((s) => {
      if (!s.generated || s._gen || s._resolve) return;
      if (!force) {
        if (now - s.liveAt < KEEP_MS) return;
        // not uploaded yet: kept until frames were drawn (lazy sets: something asked for them and
        // then left the view) — eager sets (tests) keep their pixels until the first upload
        if (awaitsUpload(s) && (!lazyMode || renderCalls() - s.liveRender < KEEP_RENDERS)) return;
      }
      for (const t of mapsOf(s)) if (releaseTexture(t)) n++;
    });
    const sweep = (t) => {
      const img = t.source.data;
      if (!img || img.__ph) return;
      const st = textureState(t);
      if (!st) return;
      if (!force && now - (st.fresh || 0) < KEEP_MS) return;
      if (releaseTexture(t)) n++;
    };
    signs.forEach(sweep);
    plates.forEach(sweep);
    return n;
  },

  /** pending → number of keys still generating */
  get pending() {
    return pendingCount;
  },

  /** meta(key) → metadata of a set (see getSet). */
  meta(key) {
    return this.getSet(key).meta;
  },

  /**
   * frames(key) → frame table {name: {name, index, x, y, w, h (px at the base atlas size),
   * u0, v0, u1, v1, aspect, ...}} of an atlas key, or null. Available before generation.
   * road_markings frames add {metres: {w, l}, color}; sign/neon atlases add {text, kind,
   * vertical}; traffic_signs add {shape, metres}.
   * @param {string} key
   */
  frames(key) {
    const def = DEFS[canonical(key)];
    return (def && def.meta && def.meta.frames) || null;
  },

  /**
   * atlas(key) → {cols, rows, cells, frames} for atlas keys, or null. Uniform 4 × 4 grids
   * (particle_atlas, sprite_atlas) have meaningful cols/rows; frame atlases report cols = rows = 0
   * — always use atlasUV() / frames() for UVs.
   * @param {string} key
   */
  atlas(key) {
    const def = DEFS[canonical(key)];
    if (!def || !def.meta) return null;
    if (def.meta.grid) return { cols: def.meta.grid.cols, rows: def.meta.grid.rows, cells: def.meta.grid.cells, frames: def.meta.frames || null };
    if (def.meta.frames) return { cols: 0, rows: 0, cells: Object.keys(def.meta.frames), frames: def.meta.frames };
    return null;
  },

  /**
   * atlasUV(key, cell, out?) → {u0, v0, u1, v1} UV rectangle of an atlas cell / frame (name or
   * index; v1 = top in three.js convention). The default `out` object is reused.
   */
  atlasUV(key, cell, out) {
    const o = out || uvOut;
    o.u0 = 0;
    o.v0 = 0;
    o.u1 = 1;
    o.v1 = 1;
    const def = DEFS[canonical(key)];
    const meta = def && def.meta;
    if (!meta) return o;
    if (meta.grid) {
      const a = meta.grid;
      let i = typeof cell === 'number' ? cell : a.cells.indexOf(cell);
      if (i < 0) i = 0;
      i %= a.cols * a.rows;
      const col = i % a.cols;
      const row = Math.floor(i / a.cols);
      o.u0 = col / a.cols;
      o.u1 = (col + 1) / a.cols;
      o.v1 = 1 - row / a.rows;
      o.v0 = 1 - (row + 1) / a.rows;
      return o;
    }
    if (meta.frames) {
      const names = Object.keys(meta.frames);
      let f = typeof cell === 'number' ? meta.frames[names[((cell % names.length) + names.length) % names.length]] : meta.frames[cell];
      if (!f) f = meta.frames[names[0]];
      o.u0 = f.u0;
      o.u1 = f.u1;
      o.v0 = f.v0;
      o.v1 = f.v1;
    }
    return o;
  },

  /**
   * makeSign(text, style?) → cached clamp THREE.Texture with a rendered sign.
   * style: 'shop'|'neon'|'vertical'|'road'|'station'|'plate'|'billboard'|'warning'|'danger'|
   * 'wood'|'info'|'lightbox'|'banner' or an object {w, h, bg, fg, border, accent, neon, vertical,
   * sub, font, serif} (colours as hex numbers; merged over the 'shop' preset or `style.base`).
   * `texture.userData.aspect` = width / height, `userData.emissive` = true for neon styles.
   * @param {string} text
   * @param {string|object} [style]
   * @returns {THREE.Texture}
   */
  makeSign(text, style) {
    const preset = typeof style === 'string' ? SIGN_STYLES[style] || SIGN_STYLES.shop : SIGN_STYLES[(style && style.base) || 'shop'] || SIGN_STYLES.shop;
    const st = style && typeof style === 'object' ? Object.assign({}, preset, style) : preset;
    const ckey = String(text) + '|' + JSON.stringify(st);
    let tex = signs.get(ckey);
    if (tex) return tex;
    const k = texScale();
    const w = Math.max(32, Math.round((st.w || 256) * k));
    const h = Math.max(16, Math.round((st.h || 64) * k));
    tex = canvasTex(redrawSign(text, st, w, h), true, true);
    tex.name = 'sign:' + text;
    tex.userData.aspect = w / h;
    tex.userData.emissive = !!(st.neon || st.lit);
    // the canvas is dropped after the upload (or when unused); reading tex.image redraws it
    redrawable(tex, () => redrawSign(text, st, w, h));
    textureState(tex).fresh = performance.now();
    signs.set(ckey, tex);
    return tex;
  },

  /**
   * makePlate(seed, kind?) → cached licence-plate texture (fictional Japanese-style format:
   * region + class number / kana + serial). kind: 'private'|'kei'|'commercial'|'kei_commercial'|
   * 'rental' (random from seed when omitted). `userData.text` holds the plate string,
   * aspect 2:1.
   * @param {number|string} seed
   * @param {string} [kind]
   * @returns {THREE.Texture}
   */
  makePlate(seed, kind) {
    const ck = String(seed) + '|' + (kind || '');
    let tex = plates.get(ck);
    if (tex) return tex;
    const k = texScale();
    const w = Math.round(256 * k);
    let text = '';
    const draw = () => {
      const c = makeCanvas(w, w / 2);
      try {
        text = drawPlate(c.getContext('2d'), w, w / 2, new RNG(typeof seed === 'number' ? seed : hashString(String(seed))), kind);
      } catch (err) {
        reportError(err, 'textures', 'makePlate');
      }
      return c;
    };
    tex = canvasTex(draw(), true, true);
    tex.name = 'plate:' + text;
    tex.userData.text = text;
    tex.userData.aspect = 2;
    redrawable(tex, draw);
    textureState(tex).fresh = performance.now();
    plates.set(ck, tex);
    return tex;
  },

  /**
   * shopName(rngOrSeed, kind?) → fictional Japanese shop name ("ミナト食堂").
   * kind: 'shop'|'food'|'bar'|'tech'|'service'|'fun'|'ramen'|'izakaya'|'cafe'|'pharmacy'|
   * 'karaoke'|'books'|'pawn'|'konbini' (random when omitted).
   */
  shopName(rngOrSeed, kind) {
    const rng = rngOrSeed instanceof RNG ? rngOrSeed : new RNG(rngOrSeed === undefined ? 1 : typeof rngOrSeed === 'string' ? hashString(rngOrSeed) : rngOrSeed);
    return shopName(rng, kind);
  },

  /** slogan(rngOrSeed) → short fictional advertising slogan. */
  slogan(rngOrSeed) {
    const rng = rngOrSeed instanceof RNG ? rngOrSeed : new RNG(rngOrSeed === undefined ? 1 : typeof rngOrSeed === 'string' ? hashString(rngOrSeed) : rngOrSeed);
    return slogan(rng);
  },

  /** brands → fictional brand names used on billboards / vending machines / containers. */
  brands: brandNames,

  /**
   * stats() → {keys, ready, generated, dropped (generated, but the pixels were released before
   * any upload), generations, pending, gpuMB, cpuMB, lost, slowest:[[key, ms]], worstStep:[[key, ms]]}
   * (GPU estimate = RGBA8 + mipmaps of every generated map).
   */
  stats() {
    let bytes = 0;
    let ready = 0;
    sets.forEach((s) => {
      bytes += s.bytes;
      if (s.ready) ready++;
    });
    let generated = 0;
    let dropped = 0;
    let cpu = 0;
    sets.forEach((s) => {
      if (!s.generated) return;
      generated++;
      // (pixels dropped before the upload: generated again when the set is drawn)
      if (!s._gen && showsPlaceholder(s.map, s)) dropped++;
    });
    signs.forEach((t) => (bytes += gpuBytesOf(t)));
    plates.forEach((t) => (bytes += gpuBytesOf(t)));
    for (const r of managedTextures()) cpu += r.cpuBytes;
    const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return {
      keys: sets.size, ready, generated, dropped, generations, pending: pendingCount, gpuMB: Math.round(bytes / 1048576 * 10) / 10, cpuMB: Math.round(cpu / 1048576 * 10) / 10,
      lost: lostTextures(), slowest: top(generationMs), worstStep: top(stepMaxMs),
    };
  },

  /**
   * profile(key) → {total, steps, slow: [[stepIndex, ms]]} — re-runs a key's generator
   * synchronously (result discarded) and reports slices slower than 4 ms (diagnostics).
   * @param {string} key
   */
  profile(key) {
    const def = DEFS[canonical(key)];
    if (!def) return null;
    const gen = def.gen(canonical(key), (hashString(canonical(key)) ^ 0x5bd1e995) >>> 0, def);
    const slow = [];
    let steps = 0;
    const t0 = performance.now();
    for (;;) {
      const t = performance.now();
      const r = gen.next();
      const dt = performance.now() - t;
      if (dt > 2) slow.push([steps, Math.round(dt * 10) / 10]);
      steps++;
      if (r.done) break;
    }
    return { total: Math.round(performance.now() - t0), steps, slow };
  },

  /**
   * lazy → true: a set's images are generated on first use (see getSet); false: as soon as the
   * key is requested. Default: lazy in the real game, eager in test mode (`?test=1`: scenarios
   * settle the job queue and expect final textures).
   */
  get lazy() {
    return lazyMode;
  },
  set lazy(v) {
    lazyMode = !!v;
  },

  init() {
    lazyMode = !(G.flags && G.flags.test);
    // the start scene shows final textures: whatever the scene around the start position draws is
    // generated behind the loading screen (sliced by the scan job in start(); the rest here)
    G.events.on('game:ready', () => {
      if (!lazyMode) return;
      try {
        this.completeVisible();
        // ... and what is near the player goes to the GPU now, also what the first frames do not
        // look at: pixels waiting on the CPU are dropped after a few seconds (trim) and the set
        // would be generated again, behind its placeholder, when the camera turns to it
        const waiting = [];
        const p = refPos();
        wantedNear(p.x, p.z, false, waiting);
        uploadList(waiting);
      } catch (err) {
        reportError(err, 'textures', 'completeVisible');
      }
    });
    G.events.on('quality:change', (e) => {
      if (e.reason !== 'level' && e.reason !== 'detect') return;
      const aniso = G.quality.get('anisotropy') || 1;
      const apply = (t) => {
        // a released image cannot be uploaded again: those keep their sampler state
        if (t && t.anisotropy !== aniso && t.source.data && !t.source.data.__ph) {
          t.anisotropy = aniso;
          t.needsUpdate = true;
        }
      };
      sets.forEach((s) => {
        apply(s.map);
        apply(s.normalMap);
        apply(s.roughnessMap);
        if (s.emissiveMap !== s.map) apply(s.emissiveMap);
        s.variants.forEach(apply);
      });
    });
  },

  start() {
    if (!lazyMode || !G.jobs) return;
    // loading: once the streaming jobs have built the start scene, queue the sets it draws (the
    // boot's job flush waits for them); `game:ready` completes whatever is still missing
    const self = this;
    G.jobs.add(
      function* textureScan() {
        let idle = 0;
        for (let i = 0; i < 4000 && !G.ready; i++) {
          const busy = G.jobs.pending > 1;
          // while the world still streams in, look every few flushes; then until nothing is left
          if (busy && i % 6 !== 5) {
            idle = 0;
            yield G.jobs.NEXT_FRAME;
            continue;
          }
          if (self.queueVisible() > 0 || busy) idle = 0;
          else if (++idle >= 2) return;
          yield G.jobs.NEXT_FRAME;
        }
      },
      { priority: -100, key: 'tex:scan' }
    );
  },

  update() {
    const now = performance.now();
    if (now - lastTrim < 1000) return;
    lastTrim = now;
    this.trim(false);
  },

  /** the rush looks at the scene after every system's update(): what they built is in it */
  lateUpdate() {
    if (!rushState.on) return;
    const now = performance.now();
    if (now >= rushState.next) rushStep(now);
  },
});

let lastTrim = 0;

export default textures;
