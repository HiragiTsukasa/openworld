// MUGEN CITY — decals (G.decals, ARCHITECTURE §17).
//
// FOUNDATION STUB — to be replaced by the `fx` module (keep the API). Decals are only RECORDED
// (ring buffer, capped by the `decalCap` quality key); nothing is drawn yet.
//
//   G.decals.add(kind, pos, normal, size, opts) → handle {kind, pos, normal, size, alive, remove()}
//       kind: 'bullet' | 'scorch' | 'blood' | 'oil' | 'crack' | 'paint' | 'water'
//   G.decals.skid(key, pos, width, intensity)   continuous strip keyed per wheel
//   G.decals.skidEnd(key)

import { G, registerSystem } from '../core/game.js';

const KINDS = ['bullet', 'scorch', 'blood', 'oil', 'crack', 'paint', 'water'];
const list = [];
const skids = new Map();
const warned = new Set();
const NULL_HANDLE = Object.freeze({ kind: '', pos: null, normal: null, size: 0, alive: false, remove() {} });

export const decals = registerSystem({
  name: 'decals',
  order: 37,
  stub: true,

  kinds: KINDS,
  /** recorded decals, oldest first */
  list,
  /** active skid strips: key → {points, width} */
  skids,

  /**
   * add(kind, pos, normal, size=0.3, {color, rotation, life}) → handle. Unknown kinds are ignored
   * with one warning (a dead handle is returned).
   */
  add(kind, pos, normal, size, opts) {
    if (KINDS.indexOf(kind) < 0) {
      if (!warned.has(kind)) {
        warned.add(kind);
        console.warn('[MUGEN] decals: unknown kind "' + kind + '" (ignored)');
      }
      return NULL_HANDLE;
    }
    if (!pos) return NULL_HANDLE;
    const d = {
      kind,
      pos: { x: pos.x, y: pos.y, z: pos.z },
      normal: normal ? { x: normal.x, y: normal.y, z: normal.z } : { x: 0, y: 1, z: 0 },
      size: size > 0 ? size : 0.3,
      opts: opts || null,
      alive: true,
      remove() {
        if (!d.alive) return;
        d.alive = false;
        const i = list.indexOf(d);
        if (i >= 0) list.splice(i, 1);
      },
    };
    list.push(d);
    const cap = (G.quality && G.quality.get('decalCap')) || 64;
    while (list.length > cap) list.shift().alive = false;
    return d;
  },

  /** skid(key, pos, width=0.2, intensity=1) — extends (or starts) the strip `key`. */
  skid(key, pos, width, intensity) {
    if (key === undefined || key === null || !pos) return;
    let s = skids.get(key);
    if (!s) {
      s = { points: 0, width: width > 0 ? width : 0.2, intensity: 0, last: { x: 0, y: 0, z: 0 } };
      skids.set(key, s);
    }
    s.points++;
    s.intensity = intensity === undefined ? 1 : intensity;
    s.last.x = pos.x;
    s.last.y = pos.y;
    s.last.z = pos.z;
  },

  /** skidEnd(key) — finishes the strip `key`. */
  skidEnd(key) {
    skids.delete(key);
  },

  /** clear() — removes every decal and skid strip. */
  clear() {
    for (let i = 0; i < list.length; i++) list[i].alive = false;
    list.length = 0;
    skids.clear();
  },
});

export default decals;
