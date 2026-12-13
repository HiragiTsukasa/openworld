// MUGEN CITY — the world bake: road network + lots generated at build time (world module, no system).
//
// Planning the roads, profiling them and placing the lots is the most expensive deterministic
// part of the island build (≈ 9 s on a phone). Their result for the shipped seed is recorded
// once from a real Chromium run (tools/worldbake.mjs → src/world/worldbake_data.js) and embedded
// in the page as a deflated blob; at boot it is restored instead of being generated again.
//
//   • What is stored is the state of the generators at fixed points (roadnet.js: after the
//     vertical profiles / bridge splits, lots.js: the finished lot list, heightfield.js: the
//     district grid) — bit-exact doubles.
//     Everything after those points (strips, junction polygons, indices, lanes, POIs, the map…)
//     is derived at run time FROM the restored values, on every engine, so the world is
//     self-consistent everywhere and identical to the generated one where it was recorded.
//   • The generators stay in the page: without a bake (missing, stale, other seed, `?bake=0`, no
//     DecompressionStream, any error while restoring) the world is generated exactly as before.
//   • build.mjs drops a bake whose source hash no longer matches the generator sources.
//
// Formats (all little-endian; a big-endian machine does not use the bake):
//   container   [u32 n][JSON, n bytes][blobs]         JSON = {j: user JSON, b: {name: [off, len]}}
//   f64 column  XOR of every value's bits with the bits of a prediction made from the values
//               before it, as 8 byte planes (plane p = byte p of every residual): the high
//               planes are almost all zero and deflate to nothing; the values are restored
//               bit for bit. Predictions use only exact IEEE operations (×2, −).
//   i32 column  zigzag deltas to the previous value as 4 byte planes
//   objects     packObjects(): one column per own primitive property (dictionary, i32, f64 or
//               plain JSON, chosen per column)

import { WORLD_BAKE } from './worldbake_data.js';
import { nextTask } from './slice.js';

export const BAKE_FORMAT = 1;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const _f = new Float64Array(1);
const _u = new Uint32Array(_f.buffer);

// ------------------------------------------------------------------------------------------------
// container
// ------------------------------------------------------------------------------------------------

export class BakeWriter {
  constructor() {
    /** free-form JSON part */
    this.json = {};
    this._dir = {};
    this._blobs = [];
    this._len = 0;
  }

  /** add a named byte blob */
  bytes(name, u8) {
    if (this._dir[name]) throw new Error('bake: duplicate blob ' + name);
    this._dir[name] = [this._len, u8.length];
    this._blobs.push(u8);
    this._len += u8.length;
  }

  /** → Uint8Array of the whole container */
  finish() {
    const head = new TextEncoder().encode(JSON.stringify({ j: this.json, b: this._dir }));
    const out = new Uint8Array(4 + head.length + this._len);
    new DataView(out.buffer).setUint32(0, head.length, true);
    out.set(head, 4);
    let o = 4 + head.length;
    for (const b of this._blobs) {
      out.set(b, o);
      o += b.length;
    }
    return out;
  }
}

export class BakeReader {
  /** @param {Uint8Array} u8 a container written by BakeWriter */
  constructor(u8) {
    const n = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(0, true);
    if (!(n > 0) || 4 + n > u8.length) throw new Error('bake: bad container');
    const h = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + n)));
    this.json = h.j;
    this._dir = h.b;
    this._u8 = u8;
    this._base = 4 + n;
  }

  has(name) {
    return !!this._dir[name];
  }

  /** the named blob (a view into the container) */
  bytes(name) {
    const d = this._dir[name];
    if (!d) throw new Error('bake: no blob ' + name);
    if (this._base + d[0] + d[1] > this._u8.length) throw new Error('bake: truncated blob ' + name);
    return this._u8.subarray(this._base + d[0], this._base + d[0] + d[1]);
  }
}

// ------------------------------------------------------------------------------------------------
// number columns
// ------------------------------------------------------------------------------------------------

function put8(out, n, i, lo, hi) {
  out[i] = lo & 255;
  out[n + i] = (lo >>> 8) & 255;
  out[2 * n + i] = (lo >>> 16) & 255;
  out[3 * n + i] = lo >>> 24;
  out[4 * n + i] = hi & 255;
  out[5 * n + i] = (hi >>> 8) & 255;
  out[6 * n + i] = (hi >>> 16) & 255;
  out[7 * n + i] = hi >>> 24;
}

/** a prediction that is not finite would be a NaN with engine-dependent bits: predict 0 instead */
function fin(p) {
  return p - p === 0 ? p : 0;
}

/**
 * encF64(vals: Float64Array, mode) → Uint8Array(8 n). mode 1: predicted by the previous value,
 * mode 2: by the line through the two previous values.
 */
export function encF64(vals, mode) {
  const n = vals.length;
  const src = new Float64Array(vals);
  const u = new Uint32Array(src.buffer);
  const out = new Uint8Array(8 * n);
  for (let i = 0; i < n; i++) {
    _f[0] = fin(mode === 2 && i >= 2 ? 2 * src[i - 1] - src[i - 2] : i >= 1 ? src[i - 1] : 0);
    put8(out, n, i, u[2 * i] ^ _u[0], u[2 * i + 1] ^ _u[1]);
  }
  return out;
}

/** decF64(bytes, n, mode) → Float64Array (inverse of encF64) */
export function decF64(b, n, mode) {
  if (b.length !== 8 * n) throw new Error('bake: f64 column length');
  const out = new Float64Array(n);
  const u = new Uint32Array(out.buffer);
  for (let i = 0; i < n; i++) {
    _f[0] = fin(mode === 2 && i >= 2 ? 2 * out[i - 1] - out[i - 2] : i >= 1 ? out[i - 1] : 0);
    u[2 * i] = (_u[0] ^ (b[i] | (b[n + i] << 8) | (b[2 * n + i] << 16) | (b[3 * n + i] << 24))) >>> 0;
    u[2 * i + 1] = (_u[1] ^ (b[4 * n + i] | (b[5 * n + i] << 8) | (b[6 * n + i] << 16) | (b[7 * n + i] << 24))) >>> 0;
  }
  return out;
}

/**
 * encLines(vals, off, first, last) → Uint8Array(8 n): polylines stored back to back in `vals`
 * (line s = vals[off[s] .. off[s + 1])). The first / last point of a line is predicted by
 * first[s] / last[s] (e.g. the coordinate of its end nodes), the second by the first, the rest
 * by the line through the two points before.
 */
export function encLines(vals, off, first, last) {
  const n = vals.length;
  const src = new Float64Array(vals);
  const u = new Uint32Array(src.buffer);
  const out = new Uint8Array(8 * n);
  for (let s = 0; s + 1 < off.length; s++) {
    const o = off[s];
    const e = off[s + 1];
    for (let q = o; q < e; q++) {
      _f[0] = fin(q === o ? first[s] : q === e - 1 ? last[s] : q === o + 1 ? src[q - 1] : 2 * src[q - 1] - src[q - 2]);
      put8(out, n, q, u[2 * q] ^ _u[0], u[2 * q + 1] ^ _u[1]);
    }
  }
  return out;
}

/** decLines(bytes, off, first, last) → Float64Array (inverse of encLines) */
export function decLines(b, off, first, last) {
  const n = off[off.length - 1];
  if (b.length !== 8 * n) throw new Error('bake: line column length');
  const out = new Float64Array(n);
  const u = new Uint32Array(out.buffer);
  for (let s = 0; s + 1 < off.length; s++) {
    const o = off[s];
    const e = off[s + 1];
    for (let q = o; q < e; q++) {
      _f[0] = fin(q === o ? first[s] : q === e - 1 ? last[s] : q === o + 1 ? out[q - 1] : 2 * out[q - 1] - out[q - 2]);
      u[2 * q] = (_u[0] ^ (b[q] | (b[n + q] << 8) | (b[2 * n + q] << 16) | (b[3 * n + q] << 24))) >>> 0;
      u[2 * q + 1] = (_u[1] ^ (b[4 * n + q] | (b[5 * n + q] << 8) | (b[6 * n + q] << 16) | (b[7 * n + q] << 24))) >>> 0;
    }
  }
  return out;
}

/** encI32(vals) → Uint8Array(4 n): zigzag deltas to the previous value, 4 byte planes */
export function encI32(vals) {
  const n = vals.length;
  const out = new Uint8Array(4 * n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const v = vals[i] | 0;
    const d = (v - prev) | 0;
    const z = ((d << 1) ^ (d >> 31)) >>> 0;
    prev = v;
    out[i] = z & 255;
    out[n + i] = (z >>> 8) & 255;
    out[2 * n + i] = (z >>> 16) & 255;
    out[3 * n + i] = z >>> 24;
  }
  return out;
}

/** decI32(bytes, n) → Int32Array (inverse of encI32) */
export function decI32(b, n) {
  if (b.length !== 4 * n) throw new Error('bake: i32 column length');
  const out = new Int32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const z = (b[i] | (b[n + i] << 8) | (b[2 * n + i] << 16) | (b[3 * n + i] << 24)) >>> 0;
    prev = (prev + ((z >>> 1) ^ -(z & 1))) | 0;
    out[i] = prev;
  }
  return out;
}

function nonZero(u8) {
  let c = 0;
  for (let i = 0; i < u8.length; i++) if (u8[i] !== 0) c++;
  return c;
}

// ------------------------------------------------------------------------------------------------
// arrays of flat objects
// ------------------------------------------------------------------------------------------------

function jsonSafeNumber(v) {
  return Number.isFinite(v) && !Object.is(v, -0);
}

/**
 * assertJson(value, what) — throws unless `value` survives JSON.stringify → JSON.parse unchanged
 * (plain objects / arrays of strings, booleans, null and finite numbers other than −0).
 */
export function assertJson(value, what) {
  const stack = [[value, what]];
  while (stack.length) {
    const [v, path] = stack.pop();
    if (v === null || typeof v === 'string' || typeof v === 'boolean') continue;
    if (typeof v === 'number') {
      if (!jsonSafeNumber(v)) throw new Error('bake: ' + path + ' is not a JSON number (' + v + ')');
      continue;
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) stack.push([v[i], path + '[' + i + ']']);
      continue;
    }
    if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
      for (const k of Object.keys(v)) stack.push([v[k], path + '.' + k]);
      continue;
    }
    throw new Error('bake: ' + path + ' is not JSON data (' + typeof v + ')');
  }
}

/**
 * packObjects(writer, prefix, objs, skip) — stores every own property of the objects that is not
 * listed in `skip` (all of them must be primitives) as columns: spec in writer.json[prefix],
 * blobs `<prefix>.<key>`.
 */
export function packObjects(w, prefix, objs, skip) {
  const n = objs.length;
  const seen = new Set(skip || []);
  const keys = [];
  for (const o of objs) {
    for (const k of Object.keys(o)) {
      if (!seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  const spec = { n, cols: [] };
  for (const k of keys) {
    const absent = [];
    const distinct = new Map();
    let allNum = true;
    let allInt = true;
    let special = false;
    let undef = false;
    for (let i = 0; i < n; i++) {
      const o = objs[i];
      if (!Object.prototype.hasOwnProperty.call(o, k)) {
        absent.push(i);
        continue;
      }
      const v = o[k];
      const t = typeof v;
      if (v !== null && t !== 'number' && t !== 'string' && t !== 'boolean' && t !== 'undefined') throw new Error('bake: ' + prefix + '[' + i + '].' + k + ' is not a primitive (' + t + ')');
      if (t === 'undefined') undef = true;
      if (t !== 'number') {
        allNum = false;
        allInt = false;
      } else {
        if (!jsonSafeNumber(v)) special = true;
        if ((v | 0) !== v || Object.is(v, -0)) allInt = false;
      }
      if (distinct.size <= 256 && !distinct.has(v)) distinct.set(v, distinct.size);
    }
    if (special && !allNum) throw new Error('bake: ' + prefix + '.' + k + ' mixes non-finite numbers with other types');
    const col = { k };
    if (absent.length) col.a = absent;
    const has = (i) => Object.prototype.hasOwnProperty.call(objs[i], k);
    if (undef && (special || distinct.size > 256)) throw new Error('bake: ' + prefix + '.' + k + ' holds undefined in a column that is not a dictionary');
    if (!special && distinct.size <= 256) {
      col.t = 'd';
      col.v = [...distinct.keys()];
      // (JSON has no undefined: its place in the table is recorded)
      if (undef) {
        col.u = distinct.get(undefined);
        col.v[col.u] = null;
      }
      const idx = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (has(i)) idx[i] = distinct.get(objs[i][k]);
      w.bytes(prefix + '.' + k, idx);
    } else if (allNum && allInt) {
      col.t = 'i';
      const a = new Int32Array(n);
      let prev = 0;
      for (let i = 0; i < n; i++) a[i] = prev = has(i) ? objs[i][k] : prev;
      w.bytes(prefix + '.' + k, encI32(a));
    } else if (allNum) {
      col.t = 'f';
      const a = new Float64Array(n);
      let prev = 0;
      for (let i = 0; i < n; i++) a[i] = prev = has(i) ? objs[i][k] : prev;
      const e1 = encF64(a, 1);
      const e2 = encF64(a, 2);
      col.m = nonZero(e2) < nonZero(e1) ? 2 : 1;
      w.bytes(prefix + '.' + k, col.m === 2 ? e2 : e1);
    } else {
      col.t = 'j';
      col.v = objs.map((o, i) => (has(i) ? o[k] : null));
    }
    spec.cols.push(col);
  }
  w.json[prefix] = spec;
}

/**
 * unpackColumns(reader, prefix) → {n, get(key), rest(objs)}: the decoded columns of packObjects.
 *   get(key)    values of a column every object has (throws when it is missing or has gaps) —
 *               for restorers that build their objects with plain property assignments (fast)
 *   rest(objs)  assigns every column not fetched through get() to the objects, in the stored
 *               order, leaving out the objects that did not have the property (generic, slower)
 */
export function unpackColumns(r, prefix) {
  const spec = r.json[prefix];
  if (!spec) throw new Error('bake: no objects ' + prefix);
  const n = spec.n;
  const cols = new Map();
  for (const col of spec.cols) {
    const k = col.k;
    let vals;
    if (col.t === 'd') {
      const idx = r.bytes(prefix + '.' + k);
      const tab = col.v.slice();
      if (col.u !== undefined) tab[col.u] = undefined;
      if (idx.length !== n) throw new Error('bake: column length ' + prefix + '.' + k);
      vals = new Array(n);
      for (let i = 0; i < n; i++) vals[i] = tab[idx[i]];
    } else if (col.t === 'i') vals = decI32(r.bytes(prefix + '.' + k), n);
    else if (col.t === 'f') vals = decF64(r.bytes(prefix + '.' + k), n, col.m);
    else vals = col.v;
    if (vals.length !== n) throw new Error('bake: column length ' + prefix + '.' + k);
    cols.set(k, { vals, absent: col.a || null, used: false });
  }
  return {
    n,
    get(k) {
      const c = cols.get(k);
      if (!c || c.absent) throw new Error('bake: column ' + prefix + '.' + k);
      c.used = true;
      return c.vals;
    },
    rest(objs) {
      for (const [k, c] of cols) {
        if (c.used) continue;
        const vals = c.vals;
        if (c.absent) {
          const absent = new Uint8Array(n);
          for (const i of c.absent) absent[i] = 1;
          for (let i = 0; i < n; i++) if (!absent[i]) objs[i][k] = vals[i];
        } else for (let i = 0; i < n; i++) objs[i][k] = vals[i];
      }
    },
  };
}

// ------------------------------------------------------------------------------------------------
// verification (bake time only)
// ------------------------------------------------------------------------------------------------

/**
 * firstDifference(a, b, skip) → null when the two object graphs are identical (same shapes,
 * same own keys, numbers bit for bit, same sharing of objects), else a description of the
 * first difference found. Keys in the Set `skip` are ignored on every object.
 */
export function firstDifference(a, b, skip) {
  const pair = new Map();
  const stack = [[a, b, '$']];
  while (stack.length) {
    const [x, y, path] = stack.pop();
    if (typeof x !== 'object' || x === null || typeof y !== 'object' || y === null) {
      if (!Object.is(x, y)) return path + ': ' + String(x) + ' ≠ ' + String(y);
      continue;
    }
    if (pair.has(x)) {
      if (pair.get(x) !== y) return path + ': shared object is not shared';
      continue;
    }
    pair.set(x, y);
    if (Object.getPrototypeOf(x) !== Object.getPrototypeOf(y)) return path + ': different class';
    if (ArrayBuffer.isView(x)) {
      if (x.length !== y.length) return path + ': length ' + x.length + ' ≠ ' + y.length;
      for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return path + '[' + i + ']: ' + x[i] + ' ≠ ' + y[i];
      continue;
    }
    if (Array.isArray(x)) {
      if (x.length !== y.length) return path + ': length ' + x.length + ' ≠ ' + y.length;
      for (let i = x.length - 1; i >= 0; i--) stack.push([x[i], y[i], path + '[' + i + ']']);
      continue;
    }
    const kx = Object.keys(x).filter((k) => !skip.has(k));
    const ky = Object.keys(y).filter((k) => !skip.has(k));
    if (kx.length !== ky.length) return path + ': keys ' + kx.join(',') + ' ≠ ' + ky.join(',');
    for (let i = 0; i < kx.length; i++) {
      if (kx[i] !== ky[i]) return path + ': key order ' + kx.join(',') + ' ≠ ' + ky.join(',');
      stack.push([x[kx[i]], y[kx[i]], path + '.' + kx[i]]);
    }
  }
  return null;
}

// ------------------------------------------------------------------------------------------------
// loading / recording
// ------------------------------------------------------------------------------------------------

/** what happened to the bake on this boot (→ G.world.genInfo.bake) */
export const bakeInfo = { used: false, reason: '', ms: 0, net: false, lots: false, district: false };

/** sections recorded during a capture run: {net: Uint8Array, lots: Uint8Array} */
const recorded = {};

function globalFlag(name) {
  try {
    return typeof globalThis !== 'undefined' && !!globalThis[name];
  } catch (_) {
    return false;
  }
}

/** capturing() → true in a capture run (tools/worldbake.mjs sets globalThis.__WORLD_BAKE_CAPTURE) */
export function capturing() {
  return globalFlag('__WORLD_BAKE_CAPTURE');
}

/** record(name, bytes) — a generator hands over its section in a capture run */
export function record(name, u8) {
  recorded[name] = u8;
}

function toBase64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x6000) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 0x6000)));
  return btoa(s);
}

/** base64 → bytes, in pieces with a pause in between (2.4 MB in one go blocks a phone for ~0.2 s) */
async function fromBase64(s) {
  const STEP = 1 << 18; // characters per piece (a multiple of 4)
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < s.length; i += STEP) {
    if (i > 0) await nextTask();
    const bin = atob(s.slice(i, i + STEP));
    for (let k = 0; k < bin.length; k++) out[o++] = bin.charCodeAt(k);
  }
  if (o !== out.length) throw new Error('base64 length');
  return out;
}

/**
 * dumpBake(seed) → {seed, v, n, sections: [names], b64} of the sections recorded in this run
 * (capture runs only; the tool deflates it and writes worldbake_data.js), or null.
 */
export function dumpBake(seed) {
  const names = Object.keys(recorded);
  if (!names.length) return null;
  const w = new BakeWriter();
  w.json.v = BAKE_FORMAT;
  w.json.seed = seed >>> 0;
  for (const k of names) w.bytes(k, recorded[k]);
  const u8 = w.finish();
  return { v: BAKE_FORMAT, seed: seed >>> 0, n: u8.length, sections: names, b64: toBase64(u8) };
}

function disabled() {
  if (capturing() || globalFlag('__WORLD_BAKE_OFF')) return true;
  try {
    // ?bake=0: generate the world at run time (A/B measurements, tests of the generator path)
    if (typeof location !== 'undefined' && /[?&]bake=0\b/.test(location.search || '')) return true;
  } catch (_) {
    /* no location */
  }
  return false;
}

function timeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * loadBake(seed) → Promise<BakeReader | null>: the embedded bake for this seed, inflated, or null
 * (then the world is generated). Never rejects.
 */
export async function loadBake(seed) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  bakeInfo.used = false;
  bakeInfo.net = false;
  bakeInfo.lots = false;
  bakeInfo.district = false;
  bakeInfo.ms = 0;
  const fail = (reason) => {
    bakeInfo.reason = reason;
    return null;
  };
  try {
    if (disabled()) return fail('off');
    const B = WORLD_BAKE;
    if (!B || typeof B.z !== 'string') return fail('none');
    if (B.v !== BAKE_FORMAT) return fail('format');
    if (B.seed !== seed >>> 0) return fail('seed');
    if (!LITTLE_ENDIAN) return fail('endian');
    if (typeof DecompressionStream !== 'function' || typeof Response !== 'function' || typeof Blob !== 'function' || typeof atob !== 'function') return fail('no-inflate');
    if (B.z.length % 4 !== 0) return fail('base64');
    const packed = await fromBase64(B.z);
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'));
    const buf = await timeout(new Response(stream).arrayBuffer(), 5000);
    if (buf.byteLength !== B.n) return fail('length');
    const r = new BakeReader(new Uint8Array(buf));
    if (r.json.v !== BAKE_FORMAT || r.json.seed !== seed >>> 0) return fail('header');
    bakeInfo.used = true;
    bakeInfo.reason = '';
    bakeInfo.ms = Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - t0);
    return r;
  } catch (e) {
    return fail('error: ' + (e && e.message ? e.message : e));
  }
}

/** section(reader, name) → Uint8Array | null */
export function section(reader, name) {
  try {
    return reader && reader.has(name) ? reader.bytes(name) : null;
  } catch (_) {
    return null;
  }
}
