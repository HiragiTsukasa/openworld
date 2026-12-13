// MUGEN CITY — geometry memory helpers (pure helper, no system; also on G.geomem).
//
// Static geometry lives twice by default: once in the typed arrays of its BufferAttributes and
// once in the GL buffers. On phones the CPU copies were ≈ 110 MB after boot. Geometry that
// nothing reads again after the upload (no CPU raycasts in this game: every ray is a physics
// query; colliders are built from their own data) hands its arrays back as soon as three.js has
// uploaded them:
//
//   releaseOnUpload(geometry)            every attribute + the index
//   releaseOnUpload(geometry, ['position'])   keeps the listed attributes (edited later)
//   releaseOnUpload(batch.geometry, null, false)   BatchedMesh: no geometry bounds needed
//
// A released attribute keeps `count`, `itemSize`, `normalized` and a zero-length array of the
// same type (so `array.BYTES_PER_ELEMENT` / `array.length` stay valid); its bounding volumes are
// computed before. It must never be written (`needsUpdate`) again. A lost WebGL context cannot
// be restored from such geometry: the renderer asks for a reload when `released > 0`.
//
// `hold(true)` suspends the mechanism for geometry created from then on (tests that hash vertex
// data); `?geokeep=1` (flag `geokeep`) switches it off for a whole session.

import { G } from './game.js';

/** @type {Map<Function, any>} zero-length arrays per typed-array constructor */
const EMPTY = new Map();
const state = {
  /** attributes released so far / their bytes */
  released: 0,
  bytes: 0,
  /** geometries registered */
  geometries: 0,
  held: false,
};

function emptyLike(a) {
  const C = a.constructor;
  let e = EMPTY.get(C);
  if (!e) {
    e = new C(0);
    EMPTY.set(C, e);
  }
  return e;
}

/** three.js calls this with `this` = the attribute right after gl.bufferData */
function drop() {
  const a = this.array;
  if (!a || a.length === 0) return;
  state.released++;
  state.bytes += a.byteLength;
  this.array = emptyLike(a);
}

function off() {
  return state.held || (G.flags && G.flags.geokeep === true);
}

/**
 * releaseOnUpload(geometry, keep?) → geometry. Frees the CPU arrays of the attributes (and the
 * index) once they are on the GPU. `keep`: attribute names that stay (also 'index'). `bounds`
 * false: do not compute a missing bounding sphere (objects that are never culled by it).
 * @param {import('three').BufferGeometry | null} geo
 * @param {string[] | null} [keep]
 * @param {boolean} [bounds]
 */
export function releaseOnUpload(geo, keep, bounds = true) {
  if (!geo || !geo.attributes || off()) return geo;
  // culling / sorting need the bounds, which can no longer be computed afterwards
  if (bounds && geo.boundingSphere === null && geo.attributes.position) geo.computeBoundingSphere();
  for (const name in geo.attributes) {
    if (keep && keep.indexOf(name) >= 0) continue;
    const a = geo.attributes[name];
    if (!a || a.isInterleavedBufferAttribute || a.isGLBufferAttribute || typeof a.onUpload !== 'function') continue;
    a.onUpload(drop);
  }
  if (geo.index && !(keep && keep.indexOf('index') >= 0) && typeof geo.index.onUpload === 'function') geo.index.onUpload(drop);
  state.geometries++;
  return geo;
}

/**
 * releaseObject(root, keep?) — releaseOnUpload for every mesh geometry below `root` (static
 * merged content of a chunk).
 */
export function releaseObject(root, keep) {
  if (!root || off()) return;
  root.traverse((o) => {
    if (o.geometry && (o.isMesh || o.isPoints || o.isLine) && !o.isSkinnedMesh) releaseOnUpload(o.geometry, keep);
  });
}

export const geomem = {
  releaseOnUpload,
  releaseObject,
  /** hold(on) — while on, new geometry keeps its CPU arrays (tests) */
  hold(on) {
    state.held = !!on;
  },
  get held() {
    return state.held;
  },
  /**
   * releaseTexture(texture) — a DataTexture nobody reads again drops its pixel array once it
   * is uploaded (counts like a released attribute: a lost context needs a reload).
   * @param {{image: any, onUpdate: any}} tex
   */
  releaseTexture(tex) {
    if (!tex || off()) return tex;
    tex.onUpdate = () => {
      tex.onUpdate = null;
      const img = tex.image;
      if (!img || !img.data) return;
      state.released++;
      state.bytes += img.data.byteLength;
      tex.image = { data: null, width: img.width, height: img.height };
    };
    return tex;
  },
  /** number of attribute arrays released so far (> 0: a lost WebGL context needs a reload) */
  get released() {
    return state.released;
  },
  /** stats() → {released, mb, geometries} */
  stats() {
    return { released: state.released, mb: +(state.bytes / 1048576).toFixed(1), geometries: state.geometries };
  },
};

G.geomem = geomem;

export default geomem;
