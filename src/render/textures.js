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
import { makeCanvas } from './tex_core.js';
import { GROUND } from './tex_ground.js';
import { BUILD } from './tex_build.js';
import { SIGNS, SIGN_STYLES, drawSignTo, drawPlate, shopName, slogan, brandNames } from './tex_sign.js';
import { NATURE } from './tex_nature.js';
import { FX } from './tex_fx.js';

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
const signs = new Map();
const plates = new Map();
const warned = new Set();
/** total CPU ms spent generating each key */
const generationMs = {};
/** longest single slice (ms) of each key's generation — the per-frame cost */
const stepMaxMs = {};
let pendingCount = 0;
let syncDepth = 0;

/** synchronous budget (ms) spent on a new key before it is handed to G.jobs */
const SYNC_MS = 3;
const JOB_PRIORITY = 65;

function canonical(key) {
  key = String(key);
  return ALIASES[key] || key;
}

function tinyCanvas(hex, a) {
  const c = makeCanvas(4, 4);
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(' + ((hex >> 16) & 255) + ',' + ((hex >> 8) & 255) + ',' + (hex & 255) + ',' + (a === undefined ? 1 : a) + ')';
  ctx.fillRect(0, 0, 4, 4);
  return c;
}

function tinyData(hex, a) {
  return new Uint8Array([(hex >> 16) & 255, (hex >> 8) & 255, hex & 255, Math.round((a === undefined ? 1 : a) * 255)]);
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

function dataTex(w, h, data, srgb, clamp) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.flipY = false;
  return setupTex(t, srgb, clamp);
}

function gpuBytes(img) {
  if (!img || !img.width) return 0;
  return Math.round(img.width * img.height * 4 * 1.333);
}

function trackClones(set, tex) {
  const base = tex.clone;
  tex.clone = function clone() {
    const c = base.call(this);
    if (!set.ready) {
      c.clone = clone;
      set.clones.push(c);
    }
    return c;
  };
}

/** create the set object with placeholder textures for a definition */
function createSet(key, def, fallback) {
  const maps = def.maps || '';
  const clamp = !!def.clamp;
  const set = {
    key,
    map: def.dataMap ? dataTex(1, 1, tinyData(def.base === undefined ? 0x808080 : def.base, def.baseAlpha), !def.data, clamp) : canvasTex(tinyCanvas(def.base === undefined ? 0x808080 : def.base, def.baseAlpha), !def.data, clamp),
    normalMap: null,
    roughnessMap: null,
    emissiveMap: null,
    alpha: !!def.alpha,
    meta: Object.assign({}, def.meta || null),
    fallback: !!fallback,
    ready: false,
    error: null,
    bytes: 0,
    variants: [],
    clones: [],
    _resolve: null,
    _promise: null,
    _gen: null,
  };
  if (maps.indexOf('n') >= 0) set.normalMap = canvasTex(tinyCanvas(0x8080ff), false, clamp);
  if (maps.indexOf('r') >= 0) {
    const r = Math.round((def.rough === undefined ? 0.8 : def.rough) * 255);
    const m = Math.round((def.metal || 0) * 255);
    set.roughnessMap = canvasTex(tinyCanvas((255 << 16) | (r << 8) | m), false, clamp);
  }
  if (maps.indexOf('E') >= 0) set.emissiveMap = dataTex(1, 1, new Uint8Array([0, 0, 0, 255]), true, clamp);
  else if (maps.indexOf('e') >= 0) set.emissiveMap = canvasTex(tinyCanvas(0x000000), true, clamp);
  else if (maps.indexOf('m') >= 0) set.emissiveMap = set.map;
  // clones made elsewhere (e.g. `get(key).clone()` for an own repeat) share the placeholder's
  // immutable GPU storage: track them until the real image lands so finish() can re-allocate
  for (const t of [set.map, set.normalMap, set.roughnessMap, set.emissiveMap]) if (t) trackClones(set, t);
  set.map.name = key;
  set.map.userData.meta = set.meta;
  if (set.normalMap) set.normalMap.name = key + ':normal';
  if (set.roughnessMap) set.roughnessMap.name = key + ':orm';
  if (set.emissiveMap && set.emissiveMap !== set.map) set.emissiveMap.name = key + ':emissive';
  return set;
}

function swapImage(tex, img) {
  if (!tex || !img) return;
  const isCanvas = typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement;
  if (tex.isDataTexture) tex.image = isCanvas ? canvasData(img) : { data: img.data, width: img.width, height: img.height };
  else if (!isCanvas && img.data) {
    // data image for a canvas texture: paint it into a canvas (rows bottom-up → top-down)
    const c = makeCanvas(img.width, img.height);
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(img.width, img.height);
    for (let y = 0; y < img.height; y++) id.data.set(img.data.subarray((img.height - 1 - y) * img.width * 4, (img.height - y) * img.width * 4), y * img.width * 4);
    ctx.putImageData(id, 0, 0);
    tex.image = c;
  } else tex.image = img;
  tex.dispose();
  tex.needsUpdate = true;
}

function finish(set, raw) {
  if (raw) {
    swapImage(set.map, raw.map);
    if (set.normalMap) swapImage(set.normalMap, raw.normalMap);
    if (set.roughnessMap) swapImage(set.roughnessMap, raw.roughnessMap);
    if (set.emissiveMap && set.emissiveMap !== set.map) swapImage(set.emissiveMap, raw.emissiveMap);
    if (raw.meta) Object.assign(set.meta, raw.meta);
    for (const v of set.variants.concat(set.clones)) {
      v.dispose();
      v.needsUpdate = true;
    }
    set.clones.length = 0;
    let bytes = gpuBytes(raw.map);
    if (set.normalMap) bytes += gpuBytes(raw.normalMap);
    if (set.roughnessMap) bytes += gpuBytes(raw.roughnessMap);
    if (set.emissiveMap && set.emissiveMap !== set.map) bytes += gpuBytes(raw.emissiveMap);
    set.bytes = bytes;
  }
  set.ready = true;
  set._gen = null;
  pendingCount = Math.max(0, pendingCount - 1);
  if (set._resolve) set._resolve(set);
  if (G.events) G.events.emit('texture:ready', { key: set.key, set });
}

/** advance a set's generator by one slice; true when finished */
function stepSet(set) {
  if (set.ready || !set._gen) return true;
  const t0 = performance.now();
  let r;
  try {
    r = set._gen.next();
  } catch (err) {
    reportError(err, 'textures', set.key);
    set.error = err;
    finish(set, null);
    return true;
  }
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
  while (!set.ready && performance.now() - t0 < ms) stepSet(set);
  return set.ready;
}

function startGeneration(set, def) {
  const seed = hashString(set.key) ^ 0x5bd1e995;
  try {
    set._gen = def.gen(set.key, seed >>> 0, def);
  } catch (err) {
    reportError(err, 'textures', set.key);
    set.ready = true;
    return;
  }
  pendingCount++;
  if (!G.jobs || syncDepth > 0) {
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
      v.needsUpdate = true;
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
    startGeneration(set, def);
    return set;
  },

  /** has(key) → true when `key` (or an alias) is a known texture key. */
  has(key) {
    return !!DEFS[canonical(key)];
  },

  /** ready(key) → true once the key's final images exist (false for never-requested keys). */
  ready(key) {
    const s = sets.get(canonical(key));
    return !!(s && s.ready);
  },

  /**
   * whenReady(key) → Promise<set> resolved when the key's images are final (starts generation).
   * @param {string} key
   */
  whenReady(key) {
    const s = this.getSet(key);
    if (s.ready) return Promise.resolve(s);
    if (!s._promise) s._promise = new Promise((res) => (s._resolve = res));
    return s._promise;
  },

  /**
   * complete(keyOrKeys?) → finishes generation synchronously (all pending keys when omitted).
   * Use only where pixels are needed now (tests, reading image data); it can take 10–100 ms.
   * @param {string|string[]} [keys]
   */
  complete(keys) {
    syncDepth++;
    try {
      const list = keys === undefined ? Array.from(sets.keys()) : Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        const s = this.getSet(k);
        runFor(s, Infinity);
      }
    } finally {
      syncDepth--;
    }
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
    const k = G.quality ? G.quality.get('textureSize') || 1 : 1;
    const w = Math.max(32, Math.round((st.w || 256) * k));
    const h = Math.max(16, Math.round((st.h || 64) * k));
    const c = makeCanvas(w, h);
    try {
      drawSignTo(c.getContext('2d'), 0, 0, w, h, String(text), st);
    } catch (err) {
      reportError(err, 'textures', 'makeSign');
    }
    tex = canvasTex(c, true, true);
    tex.name = 'sign:' + text;
    tex.userData.aspect = w / h;
    tex.userData.emissive = !!(st.neon || st.lit);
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
    const k = G.quality ? G.quality.get('textureSize') || 1 : 1;
    const w = Math.round(256 * k);
    const c = makeCanvas(w, w / 2);
    let text = '';
    try {
      text = drawPlate(c.getContext('2d'), w, w / 2, new RNG(typeof seed === 'number' ? seed : hashString(String(seed))), kind);
    } catch (err) {
      reportError(err, 'textures', 'makePlate');
    }
    tex = canvasTex(c, true, true);
    tex.name = 'plate:' + text;
    tex.userData.text = text;
    tex.userData.aspect = 2;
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
   * stats() → {keys, ready, pending, gpuMB, slowest:[[key, ms]], worstStep:[[key, ms]]}
   * (GPU estimate = RGBA8 + mipmaps of every generated map).
   */
  stats() {
    let bytes = 0;
    let ready = 0;
    sets.forEach((s) => {
      bytes += s.bytes;
      if (s.ready) ready++;
    });
    signs.forEach((t) => (bytes += gpuBytes(t.image)));
    plates.forEach((t) => (bytes += gpuBytes(t.image)));
    const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { keys: sets.size, ready, pending: pendingCount, gpuMB: Math.round(bytes / 1048576 * 10) / 10, slowest: top(generationMs), worstStep: top(stepMaxMs) };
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
      if (dt > 4) slow.push([steps, Math.round(dt * 10) / 10]);
      steps++;
      if (r.done) break;
    }
    return { total: Math.round(performance.now() - t0), steps, slow };
  },

  init() {
    G.events.on('quality:change', (e) => {
      if (e.reason !== 'level' && e.reason !== 'detect') return;
      const aniso = G.quality.get('anisotropy') || 1;
      const apply = (t) => {
        if (t && t.anisotropy !== aniso) {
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
});

export default textures;
