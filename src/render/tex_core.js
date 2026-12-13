// MUGEN CITY — procedural texture toolkit (tex module, used by render/textures.js + tex_*.js).
//
// Fast, allocation-light primitives for building seamless PBR texture sets on the CPU:
//   * tileable gradient-noise fBm / ridged / billow fields, worley (F1, F2, cell id), domain warp,
//     separable wrap blur — all Float32Array `size × size` fields in 0..1,
//   * colour passes on ImageData (LUT ramps, multiply, tint),
//   * height → tangent-space normal map (Sobel, OpenGL +Y convention for flipY canvas textures),
//   * ORM packing (R = ambient occlusion, G = roughness, B = metalness — three.js reads roughness
//     from .g and metalness from .b, so one texture serves roughnessMap / metalnessMap / aoMap),
//   * canvas helpers (wrapped drawing for seamless overlays, fitted Japanese text, fonts).
// Field builders are generators (`yield*`) that yield roughly every STEP_MS so the texture job
// driver can time-slice big textures through G.jobs.

import { G } from '../core/game.js';
import { hash2 } from '../core/rng.js';

export const FONT_SANS = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Noto Sans CJK JP","Yu Gothic","Meiryo","IPAGothic","IPAPGothic","WenQuanYi Zen Hei",system-ui,sans-serif';
export const FONT_SERIF = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP","Noto Serif CJK JP","IPAMincho","IPAPMincho",' + FONT_SANS;
export const FONT_ROUND = '"Hiragino Maru Gothic ProN","Rounded Mplus 1c","M PLUS Rounded 1c",' + FONT_SANS;
export const FONT_LATIN = '"Helvetica Neue","Arial","Liberation Sans","DejaVu Sans",' + FONT_SANS;

/** soft time slice for generator steps (ms) */
export const STEP_MS = 1.2;

// ------------------------------------------------------------------------------------------------
// Slicing
// ------------------------------------------------------------------------------------------------

/**
 * Slicer: `if (S.due()) yield;` — true once STEP_MS elapsed since the last reset (it resets
 * itself when it reports due, so the next slice starts after the yield).
 */
export class Slicer {
  constructor(ms = STEP_MS) {
    this.ms = ms;
    this.t = performance.now() + ms;
  }
  due() {
    const now = performance.now();
    if (now < this.t) return false;
    this.t = now + this.ms;
    return true;
  }
}

// ------------------------------------------------------------------------------------------------
// Sizes, canvases, colours
// ------------------------------------------------------------------------------------------------

/** generator scale that replaces the quality key while a driver steps one key (0 = none) */
let scaleOverride = 0;

/**
 * texScaleOverride(k | 0) → previous value. While k > 0, texSize() uses it instead of the quality
 * key `textureSize` (G.textures steps a few keys at their own scale: `nearTextureSize`).
 */
export function texScaleOverride(k) {
  const prev = scaleOverride;
  scaleOverride = k > 0 ? k : 0;
  return prev;
}

/** pow2 texture size from a base size and the quality `textureSize` factor (min 32). */
export function texSize(base) {
  const k = scaleOverride || (G.quality ? G.quality.get('textureSize') || 1 : 1);
  const s = Math.max(32, base * k);
  return 1 << Math.round(Math.log2(s));
}

/** canvases created by the generator that is currently being stepped (see canvasScope) */
let scope = null;

/**
 * canvasScope(list | null) — while a list is set, every canvas made by makeCanvas() is recorded in
 * it, so the driver can free the scratch canvases of a finished generator (freeCanvas) instead of
 * leaving their pixel memory to the garbage collector.
 */
export function canvasScope(list) {
  const prev = scope;
  scope = list || null;
  return prev;
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w | 0);
  c.height = Math.max(1, (h === undefined ? w : h) | 0);
  // CPU-backed 2D context: drawing cost is paid inside the generator slice that draws (a GPU
  // canvas would defer every op to the next getImageData and stall one slice for ~100 ms)
  c.getContext('2d', { willReadFrequently: true });
  if (scope) scope.push(c);
  return c;
}

/** newImageData(w, h?) → blank ImageData (no canvas needed) */
export function newImageData(w, h) {
  return new ImageData(w, h === undefined ? w : h);
}

/** freeCanvas(c) — drops a canvas' pixel memory now (the element stays valid but is 0 × 0). */
export function freeCanvas(c) {
  if (!c || typeof c.getContext !== 'function') return;
  try {
    c.width = 0;
    c.height = 0;
  } catch (_) {
    /* ignore */
  }
}

// ------------------------------------------------------------------------------------------------
// Managed textures: the CPU copy of a texture is only needed for the upload
// ------------------------------------------------------------------------------------------------
//
// manageTexture(tex, opts) makes a texture "one-shot": right after three.js uploaded its image the
// canvas / typed array is swapped for a tiny placeholder (a 4 × 4 canvas or 1 × 1 data image with
// the average colour) and its memory is freed. The GPU keeps the real pixels; nothing reads the
// placeholder again unless the GPU copy is lost (texture.dispose() + reuse, a clone with other
// sampler parameters, a restored WebGL context). In that case three.js uploads the placeholder
// (a flat colour instead of garbage) and the texture's `regen` callback — when the owner gave one —
// re-creates the pixels (restoreTexture). All clones share the state of their Source.

/** Source → state */
const META = new WeakMap();
/** every managed texture (WeakRefs; pruned lazily) */
let registry = [];
const HAS_WEAKREF = typeof WeakRef === 'function';
const weak = (o) => (HAS_WEAKREF ? new WeakRef(o) : { deref: () => o });
let lostCount = 0;

function isCanvas(img) {
  return !!img && typeof img.getContext === 'function';
}

/** CPU bytes held by a texture image (canvas, {data}, array) */
export function imageBytes(img) {
  if (!img) return 0;
  if (img.data && img.data.byteLength !== undefined) return img.data.byteLength;
  if (isCanvas(img)) return img.width * img.height * 4;
  return 0;
}

const phCanvases = new Map();
/** placeholderCanvas(hex, alpha = 1) → shared 4 × 4 canvas in a flat colour (tagged `__ph`) */
export function placeholderCanvas(hex, a) {
  const al = a === undefined ? 1 : a;
  const key = (hex >>> 0) + '/' + al;
  let c = phCanvases.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 4;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(' + ((hex >> 16) & 255) + ',' + ((hex >> 8) & 255) + ',' + (hex & 255) + ',' + al + ')';
    ctx.fillRect(0, 0, 4, 4);
    c.__ph = true;
    phCanvases.set(key, c);
  }
  return c;
}

/** placeholderData(hex, alpha = 1) → 1 × 1 RGBA data image in a flat colour (tagged `__ph`) */
export function placeholderData(hex, a) {
  return { data: new Uint8Array([(hex >> 16) & 255, (hex >> 8) & 255, hex & 255, Math.round((a === undefined ? 1 : a) * 255)]), width: 1, height: 1, __ph: true };
}

/** tiny stand-in for an image that is about to be released (keeps its average colours) */
function shrink(img) {
  if (isCanvas(img)) {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    try {
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, 4, 4);
    } catch (_) {
      /* stays transparent */
    }
    c.__ph = true;
    return c;
  }
  const d = img.data;
  const out = new Uint8Array(4);
  if (d && d.length >= 4 && img.width > 0 && img.height > 0) {
    const n = img.width * img.height * (img.depth || 1);
    const ch = Math.max(1, Math.round(d.length / n));
    const step = Math.max(1, Math.floor(n / 1024));
    const acc = [0, 0, 0, 0];
    let k = 0;
    for (let i = 0; i < n; i += step, k++) for (let c = 0; c < ch && c < 4; c++) acc[c] += d[i * ch + c];
    const sc = d instanceof Float32Array ? 255 : 1;
    for (let c = 0; c < 4; c++) out[c] = c < ch ? Math.round((acc[c] / Math.max(1, k)) * sc) : c === 3 ? 255 : 0;
  }
  return { data: out, width: 1, height: 1, __ph: true };
}

function later(fn) {
  Promise.resolve().then(fn).catch(() => {});
}

function onUploaded(tex) {
  const st = META.get(tex.source);
  if (!st) return;
  if (st.chain) {
    try {
      st.chain(tex);
    } catch (_) {
      /* owner callback */
    }
  }
  const img = tex.source.data;
  if (img && img.__ph) {
    // a placeholder went to the GPU
    if (st.released) {
      // ... although the real pixels had been uploaded before: the GPU copy is gone
      st.released = false;
      st.gpu = false;
      if (st.regen && !st.regenBusy) {
        st.regenBusy = true;
        // not inside three.js' upload: the owner may dispose / re-upload the texture
        later(() => {
          try {
            st.regen(tex);
          } catch (_) {
            st.regenBusy = false;
          }
        });
      } else if (!st.regen && !st.lost) {
        st.lost = true;
        lostCount++;
      }
    } else if (st.onBind) {
      const fn = st.onBind;
      later(() => fn(tex));
    }
    return;
  }
  st.gpu = true;
  st.regenBusy = false;
  if (st.lost) {
    st.lost = false;
    lostCount--;
  }
  if (!st.keep) {
    // released after the current task: promise callbacks that still read the pixels run first
    releaseQueue.push(tex);
    if (!releaseTimer) releaseTimer = setTimeout(flushReleases, 0);
  }
}

const releaseQueue = [];
let releaseTimer = 0;

/** flushReleases() — drops the CPU image of every texture uploaded since the last call (runs by itself after each frame) */
export function flushReleases() {
  releaseTimer = 0;
  const q = releaseQueue.splice(0);
  for (let i = 0; i < q.length; i++) {
    const st = META.get(q[i].source);
    if (st && st.gpu && !st.keep) releaseTexture(q[i]);
  }
}

/**
 * redrawable(tex, redraw, opts?) → tex. A managed texture whose pixels can be re-created
 * synchronously (`redraw(tex)` → canvas / {data, width, height}): reading `tex.image` while only
 * the placeholder is left redraws it first, so pixel readers and a forced re-upload always get the
 * real image.
 */
export function redrawable(tex, redraw, opts) {
  let busy = false;
  const fresh = () => {
    if (busy) return null;
    busy = true;
    try {
      return redraw(tex) || null;
    } catch (_) {
      return null;
    } finally {
      busy = false;
    }
  };
  manageTexture(
    tex,
    Object.assign(
      {
        regen: () => {
          const img = fresh();
          if (img) restoreTexture(tex, img, true);
        },
      },
      opts || null
    )
  );
  Object.defineProperty(tex, 'image', {
    configurable: true,
    enumerable: true,
    get() {
      const img = this.source.data;
      if (!img || !img.__ph) return img;
      const st = META.get(this.source);
      const next = fresh();
      if (!next) return img;
      this.source.data = next;
      if (st) {
        // the GPU copy (if any) stays valid: no upload is scheduled here
        st.w = next.width || 0;
        st.h = next.height || 0;
        st.bytes = imageBytes(next);
        st.fresh = performance.now();
      }
      return next;
    },
    set(v) {
      this.source.data = v === undefined ? null : v;
    },
  });
  return tex;
}

/**
 * manageTexture(tex, opts?) → tex. Call it once on a texture whose pixels never change after the
 * upload. opts:
 *   regen(tex)   re-create the pixels after the GPU copy was lost and hand them back with
 *                restoreTexture(tex, image) (optional; without it the texture shows its average
 *                colour and counts in lostTextures())
 *   onBind(tex)  the placeholder (not yet generated image) was uploaded = the texture is in use
 *   onRelease(tex, image)  called right before the image is dropped (last chance to read pixels)
 *   keep         true: track only (inventory), never release
 *   free         false: do not shrink the canvas to 0 × 0 on release (it is shared / reused)
 *   placeholder  the stand-in image used on release (default: a 4 × 4 / 1 × 1 average)
 * An existing `tex.onUpdate` keeps being called.
 */
export function manageTexture(tex, opts) {
  if (!tex || !tex.isTexture) return tex;
  let st = META.get(tex.source);
  if (!st) {
    st = { w: 0, h: 0, bytes: 0, released: false, gpu: false, lost: false, regen: null, regenBusy: false, onBind: null, onRelease: null, keep: false, free: true, placeholder: null, chain: null, users: [] };
    META.set(tex.source, st);
  }
  if (opts) {
    if (opts.regen !== undefined) st.regen = opts.regen;
    if (opts.onBind !== undefined) st.onBind = opts.onBind;
    if (opts.onRelease !== undefined) st.onRelease = opts.onRelease;
    if (opts.keep !== undefined) st.keep = !!opts.keep;
    if (opts.free !== undefined) st.free = !!opts.free;
    if (opts.placeholder !== undefined) st.placeholder = opts.placeholder;
  }
  if (tex.onUpdate !== onUploaded) {
    if (typeof tex.onUpdate === 'function') st.chain = tex.onUpdate;
    tex.onUpdate = onUploaded;
    st.users.push(weak(tex));
    registry.push(weak(tex));
    if (registry.length > 4096) pruneRegistry();
    // clones share the Source (and its GPU texture): keep them managed too
    const base = tex.clone;
    tex.clone = function clone() {
      const c = base.call(this);
      c.onUpdate = null;
      return manageTexture(c);
    };
  }
  return tex;
}

function pruneRegistry() {
  registry = registry.filter((r) => r.deref());
}

/** isManaged(tex) → true when manageTexture() tracks the texture */
export function isManaged(tex) {
  return !!(tex && tex.source && META.get(tex.source));
}

/** textureState(tex) → the shared state of a managed texture ({released, gpu, lost, w, h, ...}) or null */
export function textureState(tex) {
  return (tex && tex.source && META.get(tex.source)) || null;
}

/**
 * releaseTexture(tex, placeholder?) → true when the CPU image was dropped: the texture's image
 * becomes `placeholder` (default: a 4 × 4 / 1 × 1 average of the image). Called automatically
 * after the upload; call it yourself for an image that was only a pixel source and is never drawn.
 */
export function releaseTexture(tex, placeholder) {
  const st = tex && tex.source && META.get(tex.source);
  if (!st) return false;
  const src = tex.source;
  const img = src.data;
  if (!img || img.__ph) return false;
  if (st.onRelease) {
    try {
      st.onRelease(tex, img);
    } catch (_) {
      /* owner callback */
    }
  }
  st.w = img.width || 0;
  st.h = img.height || 0;
  st.bytes = imageBytes(img);
  src.data = placeholder || st.placeholder || shrink(img);
  st.released = st.gpu;
  if (st.free && isCanvas(img)) freeCanvas(img);
  return true;
}

/**
 * restoreTexture(tex, image, upload = true) — gives a managed texture real pixels again (after a
 * regen, or for another pixel read). `upload: true` re-creates the GPU texture of every clone and
 * uploads; `false` only makes the pixels readable (the GPU copy is still valid).
 */
export function restoreTexture(tex, image, upload) {
  if (!tex || !image) return;
  const st = tex.source && META.get(tex.source);
  tex.source.data = image;
  if (!st) {
    if (upload !== false) tex.needsUpdate = true;
    return;
  }
  st.w = image.width || 0;
  st.h = image.height || 0;
  st.bytes = imageBytes(image);
  if (upload === false) {
    st.released = false;
    return;
  }
  st.released = false;
  st.gpu = false;
  // the placeholder's GPU storage (if any) has another size: every user re-allocates
  let any = false;
  for (let i = st.users.length - 1; i >= 0; i--) {
    const t = st.users[i].deref();
    if (!t) {
      st.users.splice(i, 1);
      continue;
    }
    t.dispose();
    t.version++;
    any = true;
  }
  if (!any) tex.version++;
  tex.source.needsUpdate = true;
}

/**
 * managedTextures() → [{name, w, h, cpuBytes, released, gpu, lost, regen}] of every live managed
 * texture (one row per Source), for diagnostics.
 */
export function managedTextures() {
  pruneRegistry();
  const seen = new Set();
  const out = [];
  for (const r of registry) {
    const t = r.deref();
    if (!t || seen.has(t.source)) continue;
    seen.add(t.source);
    const st = META.get(t.source);
    if (!st) continue;
    const img = t.source.data;
    const ph = !!(img && img.__ph);
    out.push({ name: t.name || '', w: ph ? st.w : (img && img.width) || 0, h: ph ? st.h : (img && img.height) || 0, cpuBytes: ph ? 0 : imageBytes(img), released: st.released, gpu: st.gpu, lost: st.lost, regen: !!st.regen, texture: t });
  }
  return out;
}

/** lostTextures() → number of managed textures whose GPU copy was lost and that cannot regenerate */
export function lostTextures() {
  return lostCount;
}

export function ctx2d(c) {
  return c.getContext('2d');
}

export function rgbOf(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

export function css(hex, a) {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return a === undefined ? 'rgb(' + r + ',' + g + ',' + b + ')' : 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
}

/** mix two hex colours (sRGB), t 0..1 → hex */
export function mixHex(a, b, t) {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
  return ((r & 255) << 16) | ((g & 255) << 8) | (bl & 255);
}

/** scale a hex colour's brightness */
export function shade(hex, k) {
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f((hex >> 16) & 255) << 16) | (f((hex >> 8) & 255) << 8) | f(hex & 255);
}

/**
 * lut(stops) → Uint8Array(256 × 3) colour ramp from [[t, hex], ...] (t ascending 0..1).
 * @param {Array<[number, number]>} stops
 */
export function lut(stops) {
  const out = new Uint8Array(768);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    while (j < stops.length - 2 && t > stops[j + 1][0]) j++;
    const a = stops[j];
    const b = stops[Math.min(j + 1, stops.length - 1)];
    const span = b[0] - a[0];
    let k = span > 0 ? (t - a[0]) / span : 0;
    k = k < 0 ? 0 : k > 1 ? 1 : k;
    out[i * 3] = ((a[1] >> 16) & 255) + ((((b[1] >> 16) & 255) - ((a[1] >> 16) & 255)) * k);
    out[i * 3 + 1] = ((a[1] >> 8) & 255) + ((((b[1] >> 8) & 255) - ((a[1] >> 8) & 255)) * k);
    out[i * 3 + 2] = (a[1] & 255) + (((b[1] & 255) - (a[1] & 255)) * k);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Fields (Float32Array size², values ~0..1)
// ------------------------------------------------------------------------------------------------

const _colCache = new Map();
function columns(size, p) {
  const key = size * 4096 + p;
  let c = _colCache.get(key);
  if (c) return c;
  const i0 = new Int32Array(size);
  const i1 = new Int32Array(size);
  const f = new Float32Array(size);
  const u = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const fx = (x + 0.5) * p / size;
    const ix = Math.floor(fx);
    const t = fx - ix;
    i0[x] = ix % p;
    i1[x] = (ix + 1) % p;
    f[x] = t;
    u[x] = t * t * t * (t * (t * 6 - 15) + 10);
  }
  c = { i0, i1, f, u };
  if (_colCache.size > 64) _colCache.clear();
  _colCache.set(key, c);
  return c;
}

function gradients(px, py, seed) {
  const n = px * py;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  for (let y = 0; y < py; y++) {
    for (let x = 0; x < px; x++) {
      const a = (hash2(x, y, seed) / 4294967296) * Math.PI * 2;
      gx[y * px + x] = Math.cos(a);
      gy[y * px + x] = Math.sin(a);
    }
  }
  return { gx, gy };
}

/**
 * fbm(size, {period, periodY, octaves, gain, lacunarity, seed, mode, out, add}) → Float32Array.
 * Tileable gradient noise. `period` = lattice cells across the tile at octave 0 (integer).
 * mode: 'fbm' (default, ~0..1 centred on 0.5), 'ridged' (sharp crests 0..1), 'billow' (0..1).
 * `periodY` gives anisotropic noise (streaks: period 48, periodY 3).
 */
export function* fbm(size, o) {
  const out = o.out || new Float32Array(size * size);
  const oct = o.octaves || 4;
  const gain = o.gain === undefined ? 0.5 : o.gain;
  const lac = o.lacunarity || 2;
  const mode = o.mode === 'ridged' ? 1 : o.mode === 'billow' ? 2 : 0;
  const seed = (o.seed || 0) | 0;
  if (!o.add) out.fill(0);
  let amp = 1;
  let norm = 0;
  let px = Math.max(1, Math.round(o.period || 4));
  let py = Math.max(1, Math.round(o.periodY || px));
  const S = new Slicer();
  const scale = o.scale === undefined ? 1 : o.scale;
  for (let k = 0; k < oct; k++) {
    if (px > size * 0.75 && k > 0) break;
    norm += amp;
    const cx = columns(size, px);
    const cy = columns(size, py);
    const { gx, gy } = gradients(px, py, seed + k * 1013);
    const a = amp * scale;
    const xi0 = cx.i0;
    const xi1 = cx.i1;
    const xf = cx.f;
    const xu = cx.u;
    for (let y = 0; y < size; y++) {
      const r0 = cy.i0[y] * px;
      const r1 = cy.i1[y] * px;
      const fy = cy.f[y];
      const v = cy.u[y];
      const fy1 = fy - 1;
      let row = y * size;
      if (mode === 0) {
        for (let x = 0; x < size; x++, row++) {
          const fx = xf[x];
          const fx1 = fx - 1;
          const i0 = xi0[x];
          const i1 = xi1[x];
          const n00 = gx[r0 + i0] * fx + gy[r0 + i0] * fy;
          const n10 = gx[r0 + i1] * fx1 + gy[r0 + i1] * fy;
          const n01 = gx[r1 + i0] * fx + gy[r1 + i0] * fy1;
          const n11 = gx[r1 + i1] * fx1 + gy[r1 + i1] * fy1;
          const u = xu[x];
          const nx0 = n00 + (n10 - n00) * u;
          const nx1 = n01 + (n11 - n01) * u;
          out[row] += ((nx0 + (nx1 - nx0) * v) * 1.41 * 0.5 + 0.5) * a;
        }
      } else {
        for (let x = 0; x < size; x++, row++) {
          const fx = xf[x];
          const fx1 = fx - 1;
          const i0 = xi0[x];
          const i1 = xi1[x];
          const n00 = gx[r0 + i0] * fx + gy[r0 + i0] * fy;
          const n10 = gx[r0 + i1] * fx1 + gy[r0 + i1] * fy;
          const n01 = gx[r1 + i0] * fx + gy[r1 + i0] * fy1;
          const n11 = gx[r1 + i1] * fx1 + gy[r1 + i1] * fy1;
          const u = xu[x];
          const nx0 = n00 + (n10 - n00) * u;
          const nx1 = n01 + (n11 - n01) * u;
          let n = (nx0 + (nx1 - nx0) * v) * 1.41;
          if (mode === 1) {
            n = 1 - (n < 0 ? -n : n);
            n = n * n;
          } else n = n < 0 ? -n : n;
          out[row] += n * a;
        }
      }
      if ((y & 7) === 7 && S.due()) yield;
    }
    amp *= gain;
    px = Math.round(px * lac);
    py = Math.round(py * lac);
  }
  if (!o.add) {
    const inv = 1 / norm;
    for (let i = 0; i < out.length; i++) out[i] *= inv;
  }
  return out;
}

/**
 * worley(size, {period, seed, jitter, out1, out2, outId}) → {f1, f2, id} tileable cellular noise.
 * f1/f2 distances in cell units (≈0..1.2), id = per-cell random 0..1. Feature points stay inside
 * their cell (jitter 0..1).
 */
export function* worley(size, o) {
  const p = Math.max(1, Math.round(o.period || 8));
  const jit = o.jitter === undefined ? 0.9 : o.jitter;
  const seed = (o.seed || 0) | 0;
  const n = size * size;
  const f1 = o.out1 || new Float32Array(n);
  const f2 = o.out2 || new Float32Array(n);
  const id = o.outId || new Float32Array(n);
  const ptx = new Float32Array(p * p);
  const pty = new Float32Array(p * p);
  const pid = new Float32Array(p * p);
  for (let y = 0; y < p; y++) {
    for (let x = 0; x < p; x++) {
      const h = hash2(x, y, seed);
      ptx[y * p + x] = 0.5 + (((h & 0xffff) / 65535) - 0.5) * jit;
      pty[y * p + x] = 0.5 + ((((h >>> 16) & 0xffff) / 65535) - 0.5) * jit;
      pid[y * p + x] = hash2(x, y, seed + 7) / 4294967296;
    }
  }
  const k = p / size;
  const S = new Slicer();
  for (let y = 0; y < size; y++) {
    const fy = (y + 0.5) * k;
    const cy = Math.floor(fy);
    for (let x = 0; x < size; x++) {
      const fx = (x + 0.5) * k;
      const cx = Math.floor(fx);
      let d1 = 9;
      let d2 = 9;
      let best = 0;
      for (let oy = -1; oy <= 1; oy++) {
        let yy = cy + oy;
        const wy = yy < 0 ? yy + p : yy >= p ? yy - p : yy;
        for (let ox = -1; ox <= 1; ox++) {
          let xx = cx + ox;
          const wx = xx < 0 ? xx + p : xx >= p ? xx - p : xx;
          const c = wy * p + wx;
          const dx = xx + ptx[c] - fx;
          const dy = yy + pty[c] - fy;
          const d = dx * dx + dy * dy;
          if (d < d1) {
            d2 = d1;
            d1 = d;
            best = c;
          } else if (d < d2) d2 = d;
        }
      }
      const i = y * size + x;
      f1[i] = Math.sqrt(d1);
      f2[i] = Math.sqrt(d2);
      id[i] = pid[best];
    }
    if (S.due()) yield;
  }
  return { f1, f2, id };
}

/** sample a field with bilinear filtering and wrap (x, y in pixels) */
export function sample(F, size, x, y) {
  const fx = x - 0.5;
  const fy = y - 0.5;
  let x0 = Math.floor(fx);
  let y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  x0 = ((x0 % size) + size) % size;
  y0 = ((y0 % size) + size) % size;
  const x1 = x0 + 1 === size ? 0 : x0 + 1;
  const y1 = y0 + 1 === size ? 0 : y0 + 1;
  const a = F[y0 * size + x0];
  const b = F[y0 * size + x1];
  const c = F[y1 * size + x0];
  const d = F[y1 * size + x1];
  return a + (b - a) * tx + (c + (d - c) * tx - a - (b - a) * tx) * ty;
}

/** resample a field of size `fs` to `size` (bilinear, wrap) */
export function* resample(F, fs, size) {
  const out = new Float32Array(size * size);
  const k = fs / size;
  const S = new Slicer();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) out[y * size + x] = sample(F, fs, (x + 0.5) * k, (y + 0.5) * k);
    if (S.due()) yield;
  }
  return out;
}

/** domain warp: out(x,y) = F(x + (WX-0.5)·amt, y + (WY-0.5)·amt), amt in pixels */
export function* warp(F, size, WX, WY, amt) {
  const out = new Float32Array(size * size);
  const S = new Slicer();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      out[i] = sample(F, size, x + 0.5 + (WX[i] - 0.5) * amt, y + 0.5 + (WY[i] - 0.5) * amt);
    }
    if (S.due()) yield;
  }
  return out;
}

/** separable box blur with wrap, radius r px (in place on a copy), `passes` ≈ gaussian */
export function* blur(F, size, r, passes = 2) {
  let src = new Float32Array(F);
  let dst = new Float32Array(F.length);
  const S = new Slicer();
  const w = 2 * r + 1;
  const inv = 1 / w;
  // wrapped tap indices: the sample entering (x + r + 1) and leaving (x - r) the window
  const tin = new Int32Array(size);
  const tout = new Int32Array(size);
  for (let x = 0; x < size; x++) {
    tin[x] = (x + r + 1) % size;
    tout[x] = (((x - r) % size) + size) % size;
  }
  // Float64: the running sums stay bit-identical to scalar double arithmetic
  const acc = new Float64Array(size);
  for (let p = 0; p < passes; p++) {
    // horizontal
    for (let y = 0; y < size; y++) {
      const row = y * size;
      let a = 0;
      for (let k = -r; k <= r; k++) a += src[row + ((k % size) + size) % size];
      for (let x = 0; x < size; x++) {
        dst[row + x] = a * inv;
        a += src[row + tin[x]] - src[row + tout[x]];
      }
      if ((y & 31) === 31 && S.due()) yield;
    }
    if (S.due()) yield;
    // vertical: one running sum per column, walked row by row (sequential memory access)
    acc.fill(0);
    for (let k = -r; k <= r; k++) {
      const row = ((((k % size) + size) % size)) * size;
      for (let x = 0; x < size; x++) acc[x] += dst[row + x];
    }
    for (let y = 0; y < size; y++) {
      const row = y * size;
      const ra = tin[y] * size;
      const rb = tout[y] * size;
      for (let x = 0; x < size; x++) {
        const a = acc[x];
        src[row + x] = a * inv;
        acc[x] = a + (dst[ra + x] - dst[rb + x]);
      }
      if ((y & 31) === 31 && S.due()) yield;
    }
    if (S.due()) yield;
  }
  dst = null;
  return src;
}

/** remap a field to 0..1 by its own min/max (in place) */
export function normalize(F) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < F.length; i++) {
    const v = F[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const k = hi > lo ? 1 / (hi - lo) : 0;
  for (let i = 0; i < F.length; i++) F[i] = (F[i] - lo) * k;
  return F;
}

/** white noise 0..1 for an integer index (per-pixel grain) */
export function white(i, seed) {
  let h = Math.imul((i ^ seed) | 0, 0x27d4eb2d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** an overlay canvas cleared to black; read it back with readRGB() */
export function overlay(size, h) {
  const c = makeCanvas(size, h === undefined ? size : h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  return ctx;
}

/**
 * flush(ctx) — forces the browser to rasterise the 2D ops recorded so far (Chrome records canvas
 * ops and plays them back at the next read), so their cost lands in the current slice.
 */
export function flush(ctx) {
  ctx.getImageData(0, 0, 1, 1);
}

/** Uint8ClampedArray RGBA of a whole canvas (context) */
export function readRGB(ctx) {
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
}

/**
 * crack(ctx, rng, x, y, len, angle, width, size, branch) — meandering crack polyline drawn with
 * wrap copies (stroke style must be set by the caller).
 */
export function crack(ctx, rng, x, y, len, angle, width, size, branch = 0.08, wiggle = 0.45) {
  const pts = [x, y];
  let a = angle;
  let px = x;
  let py = y;
  let l = 0;
  const kids = [];
  while (l < len) {
    const step = 3 + rng.next() * 6;
    a += rng.gauss(0, wiggle) + (angle - a) * 0.15;
    px += Math.cos(a) * step;
    py += Math.sin(a) * step;
    l += step;
    pts.push(px, py);
    if (rng.chance(branch) && kids.length < 3) kids.push([px, py, (len - l) * 0.5, a + rng.sign() * rng.range(0.5, 1.2)]);
  }
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(pts[0] + ox * size, pts[1] + oy * size);
      for (let i = 2; i < pts.length; i += 2) {
        ctx.lineWidth = width;
        ctx.lineTo(pts[i] + ox * size, pts[i + 1] + oy * size);
      }
      ctx.stroke();
    }
  }
  for (const k of kids) crack(ctx, rng, k[0], k[1], k[2], k[3], width * 0.7, size, branch * 0.5, wiggle);
}

/**
 * surfaceOut(o) → raw texture set {map, normalMap, roughnessMap, meta} from an albedo ImageData
 * and fields. o: {size, img, H, normal (strength), normalSize, rough (field|number), metal, aoK,
 * aoRadius, ormSize, meta, wrap}.
 */
export function* surfaceOut(o) {
  const map = imgCanvas(o.img);
  yield;
  const normalMap = o.H && o.normal ? yield* normalCanvas(o.H, o.size, o.normal, { outSize: o.normalSize || o.size, wrap: o.wrap !== false }) : null;
  let ao = 1;
  if (o.aoK && o.H) ao = yield* cavity(o.H, o.size, o.aoRadius || 3, o.aoK);
  const roughnessMap = yield* ormCanvas(o.size, { ao, rough: o.rough, metal: o.metal, outSize: o.ormSize || o.size });
  return { map, normalMap, roughnessMap, meta: o.meta || {} };
}

/** smoothstep helper */
export function sstep(a, b, x) {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

/** read one channel of a canvas (0..255 → 0..1) into a Float32Array */
export function readChannel(canvas, ch = 0) {
  const w = canvas.width;
  const h = canvas.height;
  const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0, j = ch; i < out.length; i++, j += 4) out[i] = d[j] / 255;
  return out;
}

// ------------------------------------------------------------------------------------------------
// Image passes (ImageData RGBA, `img.data`)
// ------------------------------------------------------------------------------------------------

/** colour from a field through a LUT (sets RGB, alpha 255) */
export function lutPass(img, F, ramp) {
  const d = img.data;
  for (let i = 0, j = 0; i < F.length; i++, j += 4) {
    let t = (F[i] * 255) | 0;
    t = t < 0 ? 0 : t > 255 ? 255 : t;
    d[j] = ramp[t * 3];
    d[j + 1] = ramp[t * 3 + 1];
    d[j + 2] = ramp[t * 3 + 2];
    d[j + 3] = 255;
  }
}

/** multiply RGB by lo + (hi - lo)·F */
export function mulPass(img, F, lo, hi) {
  const d = img.data;
  const k = hi - lo;
  for (let i = 0, j = 0; i < F.length; i++, j += 4) {
    const m = lo + k * F[i];
    d[j] *= m;
    d[j + 1] *= m;
    d[j + 2] *= m;
  }
}

/** lerp RGB towards `hex` by amount·F (F clamped 0..1) */
export function tintPass(img, F, hex, amount) {
  const d = img.data;
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  for (let i = 0, j = 0; i < F.length; i++, j += 4) {
    let t = F[i] * amount;
    if (t <= 0) continue;
    if (t > 1) t = 1;
    d[j] += (r - d[j]) * t;
    d[j + 1] += (g - d[j + 1]) * t;
    d[j + 2] += (b - d[j + 2]) * t;
  }
}

/** fill an ImageData with a solid colour */
export function fillImg(img, hex, a = 255) {
  const d = img.data;
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  for (let j = 0; j < d.length; j += 4) {
    d[j] = r;
    d[j + 1] = g;
    d[j + 2] = b;
    d[j + 3] = a;
  }
}

/** ImageData → new canvas */
export function imgCanvas(img) {
  const c = makeCanvas(img.width, img.height);
  c.getContext('2d').putImageData(img, 0, 0);
  return c;
}

// ------------------------------------------------------------------------------------------------
// Normal / ORM maps
// ------------------------------------------------------------------------------------------------

/** downsample a field by an integer factor (box) */
export function downsample(F, size, f) {
  if (f <= 1) return F;
  const s = size / f;
  const out = new Float32Array(s * s);
  const inv = 1 / (f * f);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      let acc = 0;
      for (let j = 0; j < f; j++) {
        const row = (y * f + j) * size + x * f;
        for (let i = 0; i < f; i++) acc += F[row + i];
      }
      out[y * s + x] = acc * inv;
    }
  }
  return out;
}

/**
 * normalCanvas(H, size, strength, {wrap=true, outSize}) → canvas: tangent-space normal map from
 * a height field (Sobel). `strength` ≈ height-units → slope gain (heights 0..1; 2..8 typical).
 * OpenGL convention for flipY canvas textures (green = +v = up in the canvas).
 */
export function* normalCanvas(H, size, strength, o) {
  const outSize = (o && o.outSize) || size;
  const wrap = !(o && o.wrap === false);
  let F = H;
  let s = size;
  if (outSize < size) {
    F = downsample(H, size, size / outSize);
    s = outSize;
    strength *= outSize / size;
  }
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  const d = img.data;
  const S = new Slicer();
  const k = strength * (s / 256);
  for (let y = 0; y < s; y++) {
    // neighbour rows / columns: wrapped (seamless tiles) or clamped
    const ym = (y > 0 ? y - 1 : wrap ? s - 1 : 0) * s;
    const y0 = y * s;
    const yp = (y < s - 1 ? y + 1 : wrap ? 0 : s - 1) * s;
    let j = y0 * 4;
    for (let x = 0; x < s; x++, j += 4) {
      const xm = x > 0 ? x - 1 : wrap ? s - 1 : 0;
      const xp = x < s - 1 ? x + 1 : wrap ? 0 : s - 1;
      const tl = F[ym + xm];
      const t = F[ym + x];
      const tr = F[ym + xp];
      const l = F[y0 + xm];
      const r = F[y0 + xp];
      const bl = F[yp + xm];
      const b = F[yp + x];
      const br = F[yp + xp];
      const dx = (tr + 2 * r + br - tl - 2 * l - bl) * k;
      const dy = (bl + 2 * b + br - tl - 2 * t - tr) * k;
      const nx = -dx;
      const ny = dy;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      d[j] = (nx * inv * 0.5 + 0.5) * 255;
      d[j + 1] = (ny * inv * 0.5 + 0.5) * 255;
      d[j + 2] = (inv * 0.5 + 0.5) * 255;
      d[j + 3] = 255;
    }
    if ((y & 7) === 7 && S.due()) yield;
  }
  yield;
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * rectNormal(heightCanvas, strength) → canvas: Sobel normal map from the R channel of a height
 * canvas of any aspect (clamped edges), time-sliced. Same convention as normalCanvas.
 */
export function* rectNormal(hc, strength) {
  const w = hc.width;
  const h = hc.height;
  const src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d');
  const img = octx.createImageData(w, h);
  const d = img.data;
  const S = new Slicer();
  const k = (strength * (w / 256)) / 255;
  for (let y = 0; y < h; y++) {
    const ym = (y > 0 ? y - 1 : 0) * w * 4;
    const y0 = y * w * 4;
    const yp = (y < h - 1 ? y + 1 : h - 1) * w * 4;
    let j = y0;
    for (let x = 0; x < w; x++, j += 4) {
      const xm = (x > 0 ? x - 1 : 0) * 4;
      const xc = x * 4;
      const xp = (x < w - 1 ? x + 1 : w - 1) * 4;
      const dx = (src[ym + xp] + 2 * src[y0 + xp] + src[yp + xp] - src[ym + xm] - 2 * src[y0 + xm] - src[yp + xm]) * k;
      const dy = (src[yp + xm] + 2 * src[yp + xc] + src[yp + xp] - src[ym + xm] - 2 * src[ym + xc] - src[ym + xp]) * k;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      d[j] = (-dx * inv * 0.5 + 0.5) * 255;
      d[j + 1] = (dy * inv * 0.5 + 0.5) * 255;
      d[j + 2] = (inv * 0.5 + 0.5) * 255;
      d[j + 3] = 255;
    }
    if ((y & 7) === 7 && S.due()) yield;
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/**
 * alphaData(ctx, passes = 6) → {data, width, height} for a DataTexture (rows bottom-up): the
 * canvas RGBA with the colour of transparent texels dilated from their opaque neighbours (and the
 * mean colour beyond), so mipmaps of alpha-cut textures keep their colour instead of fading to
 * black at the edges. Pair with `dataMap: true` in the texture definition.
 */
export function* alphaData(ctx, passes = 6) {
  // ctx: a 2D context, or an ImageData already read back (saves a put / get round trip)
  const isImg = !!ctx.data;
  const w = isImg ? ctx.width : ctx.canvas.width;
  const h = isImg ? ctx.height : ctx.canvas.height;
  const S = new Slicer();
  const src = isImg ? ctx.data : ctx.getImageData(0, 0, w, h).data;
  if (!isImg) yield;
  const n = w * h;
  const rgb = new Float32Array(n * 3);
  let filled = new Uint8Array(n);
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 65535) === 0 && S.due()) yield;
    if (src[i * 4 + 3] >= 24) {
      filled[i] = 1;
      rgb[i * 3] = src[i * 4];
      rgb[i * 3 + 1] = src[i * 4 + 1];
      rgb[i * 3 + 2] = src[i * 4 + 2];
      sr += src[i * 4];
      sg += src[i * 4 + 1];
      sb += src[i * 4 + 2];
      cnt++;
    }
  }
  yield;
  for (let p = 0; p < passes; p++) {
    const next = filled.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (filled[i]) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let c = 0;
        if (x > 0 && filled[i - 1]) (r += rgb[(i - 1) * 3]), (g += rgb[(i - 1) * 3 + 1]), (b += rgb[(i - 1) * 3 + 2]), c++;
        if (x < w - 1 && filled[i + 1]) (r += rgb[(i + 1) * 3]), (g += rgb[(i + 1) * 3 + 1]), (b += rgb[(i + 1) * 3 + 2]), c++;
        if (y > 0 && filled[i - w]) (r += rgb[(i - w) * 3]), (g += rgb[(i - w) * 3 + 1]), (b += rgb[(i - w) * 3 + 2]), c++;
        if (y < h - 1 && filled[i + w]) (r += rgb[(i + w) * 3]), (g += rgb[(i + w) * 3 + 1]), (b += rgb[(i + w) * 3 + 2]), c++;
        if (c) {
          rgb[i * 3] = r / c;
          rgb[i * 3 + 1] = g / c;
          rgb[i * 3 + 2] = b / c;
          next[i] = 1;
        }
      }
      if (S.due()) yield;
    }
    filled = next;
  }
  const mr = cnt ? sr / cnt : 128;
  const mg = cnt ? sg / cnt : 128;
  const mb = cnt ? sb / cnt : 128;
  const data = new Uint8Array(n * 4);
  for (let y = 0; y < h; y++) {
    if (S.due()) yield;
    const row = (h - 1 - y) * w;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const j = (row + x) * 4;
      if (filled[i]) {
        data[j] = rgb[i * 3];
        data[j + 1] = rgb[i * 3 + 1];
        data[j + 2] = rgb[i * 3 + 2];
      } else {
        data[j] = mr;
        data[j + 1] = mg;
        data[j + 2] = mb;
      }
      data[j + 3] = src[i * 4 + 3];
    }
    if (S.due()) yield;
  }
  return { data, width: w, height: h };
}

/**
 * ormCanvas(size, {ao, rough, metal, outSize}) → canvas with R = AO, G = roughness, B = metalness.
 * Each input is a Float32Array field (size²) or a constant number.
 */
export function* ormCanvas(size, o) {
  const outSize = o.outSize || size;
  const f = size / outSize;
  const pick = (v) => (typeof v === 'number' || !v ? v || 0 : downsample(v, size, f));
  const ao = o.ao === undefined ? 1 : pick(o.ao);
  if (f > 1) yield;
  const ro = pick(o.rough === undefined ? 0.8 : o.rough);
  if (f > 1) yield;
  const me = pick(o.metal || 0);
  const s = outSize;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  const d = img.data;
  const S = new Slicer();
  for (let i = 0, j = 0; i < s * s; i++, j += 4) {
    d[j] = (typeof ao === 'number' ? ao : ao[i]) * 255;
    d[j + 1] = (typeof ro === 'number' ? ro : ro[i]) * 255;
    d[j + 2] = (typeof me === 'number' ? me : me[i]) * 255;
    d[j + 3] = 255;
    if ((i & 16383) === 0 && S.due()) yield;
  }
  yield;
  ctx.putImageData(img, 0, 0);
  return c;
}

/** cavity AO from a height field: 1 - k·max(0, blur(H) - H) */
export function* cavity(H, size, radius, k) {
  const B = yield* blur(H, size, radius, 2);
  yield;
  const out = new Float32Array(H.length);
  for (let i = 0; i < H.length; i++) {
    const v = 1 - Math.max(0, B[i] - H[i]) * k;
    out[i] = v < 0.25 ? 0.25 : v;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Canvas drawing helpers
// ------------------------------------------------------------------------------------------------

/**
 * wrapDraw(size, x, y, r, fn) — calls fn(x', y') for every periodic copy of a shape of radius r
 * at (x, y) that touches the tile, so overlays stay seamless.
 */
export function wrapDraw(size, x, y, r, fn) {
  for (let oy = -1; oy <= 1; oy++) {
    const yy = y + oy * size;
    if (yy + r < 0 || yy - r > size) continue;
    for (let ox = -1; ox <= 1; ox++) {
      const xx = x + ox * size;
      if (xx + r < 0 || xx - r > size) continue;
      fn(xx, yy);
    }
  }
}

/** set ctx.font so that `text` fits maxW at most px tall; returns the px size used */
export function fitFont(ctx, text, maxW, px, weight = '700', family = FONT_SANS) {
  let size = Math.max(6, Math.floor(px));
  ctx.font = weight + ' ' + size + 'px ' + family;
  const w = ctx.measureText(text).width;
  if (w > maxW && w > 0) {
    size = Math.max(6, Math.floor((size * maxW) / w));
    ctx.font = weight + ' ' + size + 'px ' + family;
  }
  return size;
}

/**
 * fillTextFit(ctx, text, cx, cy, maxW, maxH, {weight, family, squeeze}) — centred text that fits
 * the box; when the text is too wide it is horizontally condensed (signs) instead of shrunk
 * below `squeeze` (0..1, default 0.62) of the height.
 */
export function fillTextFit(ctx, text, cx, cy, maxW, maxH, o) {
  const weight = (o && o.weight) || '800';
  const family = (o && o.family) || FONT_SANS;
  const squeeze = (o && o.squeeze) || 0.62;
  let px = Math.floor(maxH);
  ctx.font = weight + ' ' + px + 'px ' + family;
  let w = ctx.measureText(text).width;
  let sx = 1;
  if (w > maxW) {
    const need = maxW / w;
    if (need >= squeeze) sx = need;
    else {
      sx = squeeze;
      px = Math.max(6, Math.floor((px * need) / squeeze));
      ctx.font = weight + ' ' + px + 'px ' + family;
    }
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(sx, 1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (o && o.stroke) ctx.strokeText(text, 0, 0);
  ctx.fillText(text, 0, 0);
  ctx.restore();
  return px;
}

/**
 * verticalText(ctx, text, cx, top, cell, {family, weight}) — Japanese vertical writing: one
 * glyph per cell, long-vowel marks rotated, small kana kept.
 */
export function verticalText(ctx, text, cx, top, cell, o) {
  const chars = Array.from(text);
  ctx.font = ((o && o.weight) || '800') + ' ' + Math.floor(cell * 0.9) + 'px ' + ((o && o.family) || FONT_SANS);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const y = top + cell * (i + 0.5);
    if (ch === '、' || ch === '。' || ch === '，' || ch === '．') {
      // vertical punctuation sits in the upper-right quadrant of its cell
      ctx.fillText(ch, cx + cell * 0.55, y - cell * 0.5);
    } else if (ch === 'ー' || ch === '-' || ch === '〜' || ch === '…') {
      ctx.save();
      ctx.translate(cx, y);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    } else ctx.fillText(ch, cx, y);
  }
}

/** rounded rect path */
export function rrect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** vertical linear gradient helper */
export function vgrad(ctx, y0, y1, stops) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (let i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], typeof stops[i][1] === 'number' ? css(stops[i][1]) : stops[i][1]);
  return g;
}

/** horizontal linear gradient helper */
export function hgrad(ctx, x0, x1, stops) {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  for (let i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], typeof stops[i][1] === 'number' ? css(stops[i][1]) : stops[i][1]);
  return g;
}

/**
 * A pair of canvases painted together: colour (`c`) and height (`h`, greyscale 0..255 where
 * 128 = base surface). Overlay painters draw shapes on both so relief matches the albedo.
 */
export class Painter {
  constructor(w, h) {
    this.w = w;
    this.h = h === undefined ? w : h;
    this.c = makeCanvas(w, this.h);
    this.hc = makeCanvas(w, this.h);
    this.x = this.c.getContext('2d');
    this.y = this.hc.getContext('2d');
    this.y.fillStyle = 'rgb(128,128,128)';
    this.y.fillRect(0, 0, w, this.h);
  }
  /** fill a rect on colour (hex|style|null) and height (0..255|null) */
  rect(x, y, w, h, color, height) {
    if (color !== null && color !== undefined) {
      this.x.fillStyle = typeof color === 'number' ? css(color) : color;
      this.x.fillRect(x, y, w, h);
    }
    if (height !== null && height !== undefined) {
      this.y.fillStyle = 'rgb(' + height + ',' + height + ',' + height + ')';
      this.y.fillRect(x, y, w, h);
    }
  }
  /** bevelled rect in the height canvas: edges ramp from `edge` to `top` over `bevel` px */
  bevel(x, y, w, h, top, edge, bevel) {
    const ctx = this.y;
    const steps = Math.max(1, Math.round(bevel));
    for (let i = 0; i < steps; i++) {
      const v = Math.round(edge + ((top - edge) * (i + 1)) / steps);
      ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
      ctx.fillRect(x + i, y + i, w - 2 * i, h - 2 * i);
    }
  }
  /** height field 0..1 of the height canvas (128 → 0.5) */
  heights() {
    return readChannel(this.hc, 0);
  }
}
