// MUGEN CITY — interiors (G.interiors, system order 58).
//
// Registry of the seamless walk-in interiors built by `landmarks` (and any other module that
// calls `register`). Knows whether a position is indoors, which interior the player is in
// (`current`, events `interior:enter` / `interior:exit`), and hands the economy / NPC modules the
// door, clerk and counter spots of a POI. One real PointLight follows the interior the player is
// in (within the ≤ 6 real lights budget); everything else is emissive.
//
// Interior definition (registered by landmarks.js):
//   {id, poi, type, name, open (no doors: garage bays), frame {cx, cz, y, yaw, c, s},
//    bounds {x0, x1, z0, z1, y0, y1} (lot frame), light {x, y, z} (world),
//    door / clerk / counter: {x, y, z, yaw, kind} (world) | null, preset (clerk NPC preset)}
//
// Public API: see docs/api/landmarks.md (section G.interiors).

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

const defs = new Map();
const list = [];
const enterEv = { poi: null, interior: null };
const exitEv = { poi: null, interior: null };
let light = null;
let lightTarget = null;
const _l = { x: 0, z: 0 };

function localOf(f, x, z, out) {
  const dx = x - f.cx;
  const dz = z - f.cz;
  out.x = dx * f.c - dz * f.s;
  out.z = dx * f.s + dz * f.c;
  return out;
}

function contains(def, x, y, z) {
  const b = def.bounds;
  const f = def.frame;
  const dx = x - f.cx;
  const dz = z - f.cz;
  // cheap reject on the enclosing circle
  if (dx * dx + dz * dz > def.r2) return false;
  localOf(f, x, z, _l);
  if (_l.x < b.x0 || _l.x > b.x1 || _l.z < b.z0 || _l.z > b.z1) return false;
  if (y !== undefined && Number.isFinite(y)) {
    const ly = y - f.y;
    if (ly < b.y0 || ly > b.y1) return false;
  }
  return true;
}

function poiIdOf(poiOrId) {
  if (!poiOrId) return null;
  return typeof poiOrId === 'string' ? poiOrId : poiOrId.id || null;
}

export const interiors = registerSystem({
  name: 'interiors',
  order: 58,
  stub: false,

  /** compatibility provider (interiors are built by the landmarks provider) */
  provider: {
    name: 'interiors',
    order: 58,
    *setLOD() {},
    setPhysics() {},
  },

  /** id → definition (shared map; read only) */
  defs,
  /** every registered interior (shared array; read only) */
  list,
  /** the interior the player is inside of, or null */
  current: null,
  /** true while the player is indoors */
  get isIndoors() {
    return !!this.current;
  },
  /** real-light intensity (day / night) for the current interior; 0 disables the light */
  lightDay: 26,
  lightNight: 60,

  /** register(def) — see the header; replaces an existing id. */
  register(def) {
    if (!def || !def.id || !def.frame || !def.bounds) return null;
    if (defs.has(def.id)) this.unregister(def.id);
    const b = def.bounds;
    const cx = (b.x0 + b.x1) * 0.5;
    const cz = (b.z0 + b.z1) * 0.5;
    const f = def.frame;
    def.center = { x: f.cx + cx * f.c + cz * f.s, z: f.cz - cx * f.s + cz * f.c };
    const hx = (b.x1 - b.x0) * 0.5;
    const hz = (b.z1 - b.z0) * 0.5;
    const r = Math.hypot(Math.abs(cx) + hx, Math.abs(cz) + hz) + 0.5;
    def.r2 = r * r;
    def.radius = Math.hypot(hx, hz);
    defs.set(def.id, def);
    list.push(def);
    return def;
  },

  /** unregister(id) */
  unregister(id) {
    const def = defs.get(id);
    if (!def) return false;
    defs.delete(id);
    const i = list.indexOf(def);
    if (i >= 0) list.splice(i, 1);
    if (this.current === def) this._setCurrent(null);
    return true;
  },

  /**
   * at(pos | x, z, y?) → the interior containing a point ({poi, type, name, bounds, ...} — the
   * registered definition) or null. Allocation-free.
   */
  at(pos, z, y) {
    let x;
    if (typeof pos === 'number') {
      x = pos;
    } else {
      if (!pos) return null;
      x = pos.x;
      y = pos.y;
      z = pos.z;
    }
    for (let i = 0; i < list.length; i++) {
      const def = list[i];
      if (contains(def, x, y, z)) return def;
    }
    return null;
  },

  /** inside(pos) — alias of at() (foundation stub name). */
  inside(pos) {
    return this.at(pos);
  },

  /** forPoi(poiOrId) → [definitions] of that POI (empty when its chunk is not built) */
  forPoi(poiOrId) {
    const id = poiIdOf(poiOrId);
    const out = [];
    if (!id) return out;
    for (let i = 0; i < list.length; i++) if (list[i].poi && list[i].poi.id === id) out.push(list[i]);
    return out;
  },

  /**
   * spots(poiOrId) → {door, clerk, counter, bay, pump, helipad, wait, deck} world spot lists
   * for a POI (from G.landmarks, computed even when the chunk is not loaded) or null.
   */
  spots(poiOrId) {
    const L = G.landmarks;
    if (!L || typeof L.spots !== 'function') return null;
    return L.spots(poiIdOf(poiOrId));
  },

  /** clerkSpot(poiOrId) → {x, y, z, yaw} | null (where the shopkeeper stands) */
  clerkSpot(poiOrId) {
    return this._spot(poiOrId, 'clerk');
  },
  /** counterSpot(poiOrId) → {x, y, z, yaw} | null (where the customer stands at the counter) */
  counterSpot(poiOrId) {
    return this._spot(poiOrId, 'counter');
  },
  /** doorSpot(poiOrId) → {x, y, z, yaw} | null (just outside the entrance, facing in) */
  doorSpot(poiOrId) {
    return this._spot(poiOrId, 'door');
  },
  _spot(poiOrId, kind) {
    const defsOf = this.forPoi(poiOrId);
    for (const d of defsOf) if (d[kind]) return d[kind];
    const s = this.spots(poiOrId);
    return s && s[kind] && s[kind].length ? s[kind][0] : null;
  },

  _setCurrent(def) {
    const prev = this.current;
    if (prev === def) return;
    this.current = def;
    if (prev) {
      exitEv.poi = prev.poi;
      exitEv.interior = prev;
      G.events.emit('interior:exit', exitEv);
    }
    if (def) {
      enterEv.poi = def.poi;
      enterEv.interior = def;
      G.events.emit('interior:enter', enterEv);
    }
  },

  _ensureLight() {
    if (light || !G.scene) return;
    light = new THREE.PointLight(0xfff1dc, 0, 17, 2);
    light.name = 'interiors.light';
    light.castShadow = false;
    G.scene.add(light);
  },

  init() {
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
    // the light exists from the first frame (intensity 0 when unused): a stable light count
    this._ensureLight();
  },

  update() {
    const pl = G.player;
    const pos = pl && pl.pos ? pl.pos : null;
    const cur = pos ? this.at(pos.x, pos.z, pos.y + 0.9) : null;
    if (cur !== this.current) this._setCurrent(cur);
    // the one real light: the interior the player is in, else the nearest closed interior within
    // 30 m of the player (people behind the glass are lit before the player walks in)
    let want = cur && !cur.open ? cur : null;
    if (!want && pos) {
      let bd = 1e9;
      for (let i = 0; i < list.length; i++) {
        const def = list[i];
        if (def.open) continue;
        const d = Math.hypot(def.center.x - pos.x, def.center.z - pos.z) - def.radius;
        if (d < 30 && d < bd) {
          bd = d;
          want = def;
        }
      }
    }
    lightTarget = want;
    if (lightTarget && (this.lightDay > 0 || this.lightNight > 0)) {
      this._ensureLight();
      if (light) {
        const night = G.sky && typeof G.sky.nightFactor === 'number' ? G.sky.nightFactor : 0;
        // a little below the ceiling so the lamp panels, not a hot spot, read as the source
        light.position.set(lightTarget.light.x, lightTarget.light.y - 0.55, lightTarget.light.z);
        light.intensity = this.lightDay + (this.lightNight - this.lightDay) * night;
        light.distance = Math.max(10, lightTarget.radius * 2.2);
      }
    } else if (light && light.intensity !== 0) {
      // never toggle `visible`: a changing light count recompiles every lit material
      light.intensity = 0;
    }
  },
});

export default interiors;
