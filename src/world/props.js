// MUGEN CITY — street furniture / props (G.props).
//
// Chunk provider + system tying the prop helpers together:
//   prop_defs.js    catalogue (mode, mass, hp, colliders, break behaviour, interactions)
//   prop_models.js  procedural models (Kit primitives) · prop_atlas.js one canvas sign atlas
//   prop_place.js   deterministic per-chunk placement · prop_render.js merged buckets, dyn pool, far lamps
//
// Life of a prop record (`rec`):
//   * LOD0 chunk  → merged into ≤ 6 bucket meshes (state 0); LOD1 → only its lamp as a far point;
//     LOD2 / unload → nothing.
//   * physics chunk → anchored / static kinds get fixed colliders tagged with a (lazily made)
//     entity; within PROMOTE_R of the player the entity is registered with G.entities and light
//     kinds get a sleeping dynamic body.
//   * a body that moves, or an anchored prop that breaks away (vehicle Δv, run-over, explosion,
//     damage) is hidden from the merged mesh and drawn by the global dynamic pool (state 1);
//     shattered / exploded / ridden-away props are gone (state 2).
//   * moved / broken props are remembered per session by position key and rebaked into the
//     chunk mesh where they came to rest; everything is repaired after REPAIR_HOURS game hours.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { DEFS, KIND_LIST, KIND_ID } from './prop_defs.js';
import { PropAtlas } from './prop_atlas.js';
import { PropRender, B_GLOW, B_GLASS, BUCKETS } from './prop_render.js';
import { templateGeometry } from './prop_kit.js';
import { placeChunk, buildRoadIndex } from './prop_place.js';

const CHUNK = CONFIG.CHUNK || 256;
const HALF = CONFIG.WORLD_HALF || 8192;
const PROMOTE_R = 42; // prop entities registered with G.entities
const DEMOTE_R = 54;
const BODY_R = 14; // light props get a sleeping dynamic body
const BODY_OUT = 20;
const COLL_R = 46; // anchored / static props get fixed colliders (+ look-ahead for fast vehicles)
const COLL_OUT = 16; // hysteresis
const MAX_AWAKE = 60;
const MAX_BODIES = 90;
const MAX_FREE = 60;
const REPAIR_HOURS = 10;
const SIG_ON = 2.6;
const POOL_SCALE = 2.2; // ground light pool radius × the lamp anchor radius
const POOL_MAX = 10;

/** lamp colour → warmer, slightly richer pool colour (sRGB 0..255 triple) */
function warmPool(c) {
  return [Math.min(255, c[0] * 0.55 + 255 * 0.45), Math.min(255, c[1] * 0.55 + 206 * 0.45), Math.min(255, c[2] * 0.55 + 150 * 0.45)];
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _near = [];

function gameHours() {
  const t = G.time;
  return t ? (t.day - 1) * 24 + t.hour : 0;
}
function focus() {
  const p = G.player;
  if (p && p.pos && Number.isFinite(p.pos.x)) return p.pos;
  return G.camera ? G.camera.position : _v.set(0, 0, 0);
}
function warn(where, err) {
  if (G.debug && typeof G.debug.reportError === 'function') G.debug.reportError(err, 'props', where);
  else console.warn('[MUGEN] props.' + where, err && err.message);
}
function emitFx(name, pos, opts) {
  if (G.particles && G.particles.emit) G.particles.emit(name, pos, opts);
}
function sound(name, pos, volume) {
  if (G.audio && G.audio.play) return G.audio.play(name, { pos, volume: volume || 1 });
  return null;
}
function notify(text, type, icon) {
  if (G.ui && typeof G.ui.notify === 'function') G.ui.notify(text, { type: type || 'info', icon });
}
function chunkKeyOf(x, z) {
  return Math.floor((x + HALF) / CHUNK) * 64 + Math.floor((z + HALF) / CHUNK);
}
function yawQuat(yaw, out) {
  return out.setFromAxisAngle(_up, yaw);
}

const HEADLINES = [
  '無限市、夜景ランキングで全国三位に', '港湾地区の新しい観覧車、来春オープン', '商店街の夏祭り、今年は花火を増量',
  '市営バス、深夜便を試験運行へ', '温泉街の源泉、水温が過去最高に', '迷子の柴犬、駅前で無事保護',
];

// ---- prop entity ---------------------------------------------------------------------------------

class PropEntity {
  constructor(rec) {
    const def = rec.def;
    this.type = 'prop';
    this.kind = def.kind;
    this.name = def.jp;
    this.rec = rec;
    this.pos = new THREE.Vector3(rec.pos.x, rec.pos.y, rec.pos.z);
    this.yaw = rec.yaw;
    const t = props.render ? props.render.template(def.id, rec.v) : null;
    this.radius = Math.max(0.25, Math.min(2.5, t ? t.r * 0.6 : 0.6));
    /** [hx, hz] half extents (own frame, `yaw`) of the parts a road vehicle can touch (< 3.2 m) */
    this.footprint = props._footprint(rec, 3.2);
    this.alive = true;
    this.health = rec.hp;
    this.maxHealth = def.hp;
    this.mass = def.mass;
    this.material = def.mat;
    this.flammable = !!def.flammable;
    this.onFire = false;
    this.carryable = !!def.carryable && rec.state !== 2;
    this.dynamic = def.mode === 'light' || !!rec.moved || !!rec.free;
    this.vehicleBreakable = def.mode !== 'static';
    this.body = undefined;
    this.broken = false;
    this.registered = false;
    this._prop = true;
    if (def.interact === 'bench' || def.interact === 'shelter') this.getSeat = seatOf;
  }
  takeDamage(amount, info) {
    return props._damage(this.rec, amount, info || {});
  }
  onBreak(info) {
    return props._break(this.rec, info || {});
  }
  ignite(info) {
    if (!this.flammable || this.onFire || this.rec.state === 2) return false;
    this.onFire = true;
    this.rec.burnT = 0;
    if (G.fire && G.fire.ignite && !(info && info.fromFire)) G.fire.ignite(this, { size: 0.6, instigator: info && info.instigator });
    return true;
  }
  extinguish() {
    this.onFire = false;
  }
  getInteractions(player) {
    return props._interactions(this.rec, player);
  }
  onCarry() {
    props._detach(this.rec);
    this.rec.carried = true;
  }
  onThrow() {
    this.rec.carried = false;
    this.rec.moved = true;
  }
  onDrop() {
    this.rec.carried = false;
    this.rec.moved = true;
  }
}

function seatOf() {
  const rec = this.rec;
  if (rec.state === 2 || (rec.ent && rec.ent.broken) || !props._upright(rec)) return null;
  let x = rec.pos.x, y = rec.pos.y, z = rec.pos.z, yaw = rec.yaw;
  const r = rec.body ? rec.body.rotation() : rec.moved ? rec.quat : null;
  if (rec.body) {
    const t = rec.body.translation();
    x = t.x;
    y = t.y;
    z = t.z;
  }
  if (r) {
    _v.set(0, 0, 1).applyQuaternion(_q.set(r.x, r.y, r.z, r.w));
    yaw = Math.atan2(_v.x, _v.z);
  }
  const s = Math.sin(yaw), c = Math.cos(yaw);
  const f = rec.def.interact === 'shelter' ? 0.05 : 0.32;
  return { pos: new THREE.Vector3(x + s * f, y, z + c * f), yaw };
}

// ---- system ----------------------------------------------------------------------------------------

export const props = registerSystem({
  name: 'props',
  order: 52,

  /** the chunk provider (registered with G.chunks) */
  provider: {
    name: 'props',
    order: 52,
    *setLOD(chunk, lod, prevLod) {
      yield* props._setLOD(chunk, lod, prevLod);
    },
    setPhysics(chunk, active) {
      props._setPhysics(chunk, active);
    },
  },

  /** every prop kind name */
  kinds: KIND_LIST.slice(),
  /** catalogue (read only) */
  defs: DEFS,
  /** records currently simulated by a dynamic body (read only) */
  active: [],

  atlas: null,
  render: null,
  roadIndex: null,
  chunks: new Map(), // key → chunk data (LOD0 + LOD1)
  saved: new Map(), // position key → {t, gone, pos, quat, dark}
  bodies: new Set(), // recs with a dynamic body
  colliding: new Set(), // recs with fixed colliders
  ents: new Set(), // recs with a registered entity
  signals: new Set(), // signal recs in LOD0 chunks
  free: [], // spawned recs (cans, cash, API spawns)
  jets: [],
  booms: [],
  farDirty: true,
  /** district ids whose lights are off (power cut) */
  darkDistricts: new Set(),
  /** prop keys whose glass (shelter / booth panes) is broken this session */
  brokenGlass: new Set(),
  _farT: 0,
  _nearT: 0,
  _sigT: 0,
  _repairT: 0,
  _placeCache: new Map(),
  _loaded: [],
  _fp: new Map(),
  _offs: [],

  init() {
    try {
      this.atlas = new PropAtlas(); // size from the quality key `atlasSize`
      this.render = new PropRender(this.atlas);
    } catch (err) {
      warn('init', err);
    }
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
    if (G.jobs && this.atlas) {
      const atlas = this.atlas;
      G.jobs.add(
        function* () {
          try {
            const R = G.roads;
            if (R && R.segments) atlas.setStreetNames(R.segments.map((s) => s && s.name).filter(Boolean));
          } catch (_) {
            /* fallback names */
          }
          yield* atlas.draw();
        },
        { priority: 3, key: 'props:atlas' },
      );
    }
    const E = G.events;
    if (E && E.on) {
      // tests: no power cut survives a state reset
      this._offs.push(E.on('debug:resetState', () => {
        for (const id of Array.from(this.darkDistricts)) this.setDistrictLights(id, true);
      }));
      this._offs.push(E.on('explosion', (e) => this._onExplosion(e)));
      this._offs.push(E.on('vehicle:collision', (e) => this._onVehicleHit(e)));
    }
    if (G.debug && G.debug.register) G.debug.register('props', () => this.stats());
  },

  // ---- public API ------------------------------------------------------------------------------------

  /**
   * spawn(kind, pos, yaw = 0, {dynamic, velocity, amount}) → prop entity | null. A free prop
   * (not bound to a chunk): dynamic body when `dynamic` or the kind is light, else a fixed
   * collider that breaks away like the placed ones. Drawn by the dynamic pool.
   */
  spawn(kind, pos, yaw, opts) {
    const def = DEFS[kind];
    if (!def || !pos || !this.render || !G.physics || !G.physics.world) return null;
    const o = opts || {};
    yaw = Number.isFinite(yaw) ? yaw : typeof yaw === 'object' && yaw && Number.isFinite(yaw.yaw) ? yaw.yaw : 0;
    if (this.free.length >= MAX_FREE) {
      let idx = this.free.findIndex((r) => r.def.spawnOnly);
      if (idx < 0) idx = 0;
      this._removeFree(this.free[idx]);
    }
    const y = Number.isFinite(pos.y) ? pos.y : G.world ? G.world.groundAt(pos.x, pos.z) : 0;
    const rec = this._newRec(null, -1, { k: def.id, v: (o.variant | 0) % Math.max(1, def.variants), x: pos.x, y, z: pos.z, yaw, key: 'free:' + (this._freeId = (this._freeId || 0) + 1), ex: null });
    rec.free = true;
    rec.t0 = G.time ? G.time.game : 0;
    rec.amount = o.amount || 0;
    rec.quat = yawQuat(yaw, new THREE.Quaternion());
    rec.state = 1;
    rec.dyn = this.render.addDyn(rec, false);
    this.render.setDynMatrix(rec.dyn, _v.set(rec.pos.x, rec.pos.y, rec.pos.z), rec.quat);
    this.free.push(rec);
    const ent = this._ent(rec);
    this._register(rec);
    if (o.dynamic || def.mode === 'light') {
      this._makeBody(rec, false, o.velocity || null);
    } else {
      rec.coll = this._staticColliders(rec, ent);
    }
    return ent;
  },

  /** nearest(pos, r = 10, kind?) → prop entity (made on demand, not necessarily registered) | null */
  nearest(pos, r, kind) {
    if (!pos) return null;
    const R = r > 0 ? r : 10;
    const kid = kind ? KIND_ID[kind] : -1;
    if (kind && kid === undefined) return null;
    let best = null;
    let bd = R * R;
    this._forRecs(pos, R, (rec) => {
      if (rec.state === 2 || (kid >= 0 && rec.def.id !== kid)) return;
      const p = rec.body ? rec.ent.pos : rec.pos;
      const dx = p.x - pos.x, dz = p.z - pos.z, dy = (p.y || 0) - (pos.y || p.y || 0);
      const d = dx * dx + dz * dz + dy * dy * 0.25;
      if (d < bd) {
        bd = d;
        best = rec;
      }
    });
    return best ? this._ent(best) : null;
  },

  /** query(pos, r, kind?) → [prop entity] within r (made on demand). */
  query(pos, r, kind) {
    const out = [];
    const kid = kind ? KIND_ID[kind] : -1;
    this._forRecs(pos, r, (rec) => {
      if (rec.state === 2 || (kid >= 0 && rec.def.id !== kid)) return;
      const p = rec.body ? rec.ent.pos : rec.pos;
      if ((p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 <= r * r) out.push(this._ent(rec));
    });
    return out;
  },

  /** breakAll(pos, r, info?) → number of props broken (anchored break away, light ones scatter). */
  breakAll(pos, r, info) {
    if (!pos || !(r > 0)) return 0;
    const list = [];
    this._forRecs(pos, r, (rec) => {
      if (rec.state === 2 || rec.def.mode === 'static' || rec.def.brk === 'none') return;
      const p = rec.body ? rec.ent.pos : rec.pos;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (d <= r) list.push(rec);
    });
    let n = 0;
    for (const rec of list) {
      const ent = this._ent(rec);
      if (ent.broken && rec.state === 1) {
        // already loose: just shove it
        if (rec.body) this._shove(rec, pos, 6);
        continue;
      }
      const i = Object.assign({ type: 'explosion', point: new THREE.Vector3(pos.x, pos.y || rec.pos.y, pos.z) }, info || {});
      if (G.destruction && G.destruction.break ? G.destruction.break(ent, i) : this._break(rec, i) !== false) n++;
    }
    return n;
  },

  /**
   * inspect(pos, r, kind?) → [{kind, key, state (0 placed | 1 loose | 2 gone), moved, dark, x, y, z,
   * yaw, sig, signal, entity}] — read-only snapshot of the records near `pos` (tests, debug).
   * `sig` = car state × 4 + pedestrian state currently shown by a traffic light (1 green, 2
   * yellow, 3 red; ped 1 walk, 2 wait), −1 when not evaluated yet.
   */
  inspect(pos, r, kind) {
    const out = [];
    if (!pos) return out;
    const kid = kind ? KIND_ID[kind] : -1;
    const R = r > 0 ? r : 30;
    this._forRecs(pos, R, (rec) => {
      if (kid >= 0 && rec.def.id !== kid) return;
      const p = rec.body ? rec.body.translation() : rec.pos;
      if ((p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 > R * R) return;
      out.push({
        kind: rec.def.kind, key: rec.key, state: rec.state, moved: !!rec.moved, dark: !!rec.dark, x: p.x, y: p.y, z: p.z, yaw: rec.yaw,
        sig: rec.sig, signal: rec.ex && rec.ex.sig ? { node: rec.ex.node, seg: rec.ex.seg, xseg: rec.ex.xseg } : null, entity: rec.ent || null, free: !!rec.free,
      });
    });
    return out;
  },

  /**
   * showcaseGroup(kinds?, {variants = 1, spacing = 3.2, perRow = 8}) → THREE.Group laying out the
   * models of the given kinds (default: all) on a grid, for `G.debug.showcase` sheets and shop
   * previews. The caller disposes the geometries (`group.userData.dispose()`).
   */
  showcaseGroup(kinds, opts) {
    const o = opts || {};
    const list = (kinds && kinds.length ? kinds : this.kinds).filter((k) => DEFS[k]);
    const group = new THREE.Group();
    const geos = [];
    if (!this.render) return group;
    const M = this.render.mats;
    const mats = [M.paintB, M.signB, M.glassB, M.cloth, M.glow];
    const per = o.perRow || 8;
    let n = 0;
    for (const kind of list) {
      const def = DEFS[kind];
      const nv = Math.min(def.variants, o.variants || 1);
      for (let v = 0; v < nv; v++) {
        const t = this.render.template(def.id, v);
        const sp = Math.max(o.spacing || 3.2, t.r * 2.1);
        const holder = new THREE.Group();
        holder.position.set((n % per) * (o.spacing || 3.2), 0, -Math.floor(n / per) * (o.spacing || 3.2) * 1.4);
        holder.userData.kind = kind;
        holder.userData.size = sp;
        for (let si = 0; si < t.slots.length; si++) {
          const sd = t.slots[si];
          if (!sd || si === 4) continue;
          const g = templateGeometry(sd);
          geos.push(g);
          holder.add(new THREE.Mesh(g, mats[si]));
        }
        group.add(holder);
        n++;
      }
    }
    group.userData.dispose = () => {
      for (const g of geos) g.dispose();
      geos.length = 0;
    };
    return group;
  },

  /** refreshSignals() — re-evaluate every visible traffic light now (normally 4 Hz) */
  refreshSignals() {
    this._updateSignals();
  },

  /** entity(pos, r, kind?) alias of nearest() kept for sandbox / missions */
  entity(pos, r, kind) {
    return this.nearest(pos, r, kind);
  },

  /** stats() → counters for debug / tests */
  stats() {
    let recs = 0, visible = 0, lod0 = 0, lod1 = 0, meshes = 0, tris = 0, colliders = 0, lamps = 0;
    for (const cd of this.chunks.values()) {
      if (cd.list) recs += cd.list.length;
      if (cd.meshes) {
        lod0++;
        for (const m of cd.meshes) {
          if (!m) continue;
          meshes++;
          if (m.geometry.index) tris += m.geometry.index.count / 3;
        }
        for (const r of cd.list) if (r.state === 0) visible++;
      } else lod1++;
      if (cd.lamps) lamps += cd.lamps.length / 6;
      if (cd.collCount) colliders += cd.collCount;
    }
    let awake = 0;
    for (const r of this.bodies) if (r.body && !r.body.isSleeping()) awake++;
    return {
      chunks0: lod0, chunks1: lod1, records: recs, visible, meshes, tris: Math.round(tris), colliders, lamps,
      entities: this.ents.size, bodies: this.bodies.size, awake, dyn: this.render && this.render.pool ? this.render.pool.live : 0,
      free: this.free.length, jets: this.jets.length, saved: this.saved.size, signals: this.signals.size,
      atlas: !!(this.atlas && this.atlas.ready), placeCache: this._placeCache.size,
    };
  },

  // ---- chunk provider --------------------------------------------------------------------------------

  *_setLOD(chunk, lod) {
    if (!this.render) return;
    let cd = chunk.data.props;
    if (lod < 0 || lod >= 2) {
      if (cd) this._dropChunk(cd);
      delete chunk.data.props;
      this.farDirty = true;
      return;
    }
    if (!cd) {
      cd = chunk.data.props = {
        key: chunk.key, cx: chunk.cx, cz: chunk.cz, x0: chunk.x0, z0: chunk.z0, x1: chunk.x1, z1: chunk.z1,
        seed: chunk.seed, chunk, items: null, wires: null, full: false, list: null, meshes: null, lamps: null,
        pools: null, coll: false, collCount: 0, alive: true,
      };
      this.chunks.set(cd.key, cd);
    }
    if (lod === 0) {
      if (!cd.full) yield* this._place(cd, false);
      if (!cd.list) this._makeRecords(cd);
      if (!cd.meshes) yield* this._build(cd);
    } else {
      this._dropMeshes(cd);
      if (!cd.items) yield* this._place(cd, true);
      if (!cd.lamps) this._lampsFromItems(cd);
      cd.lightsOff = undefined;
      this._applyDistrictLight(cd);
    }
    this.farDirty = true;
  },

  *_place(cd, lampsOnly) {
    const cached = this._placeCache.get(cd.key);
    if (cached && (cached.full || lampsOnly)) {
      cd.items = cached.items;
      cd.wires = cached.wires;
      cd.full = cached.full;
      return;
    }
    if (!this.roadIndex) this.roadIndex = buildRoadIndex();
    const RI = this.roadIndex;
    const env = {
      cx: cd.cx, cz: cd.cz, seed: cd.seed, worldSeed: CONFIG.WORLD_SEED | 0, atlas: this.atlas, lampsOnly,
      pieces: RI.pieces.get(cd.key) || [],
      nodes: RI.nodes.get(cd.key) || [],
    };
    const out = {};
    try {
      yield* placeChunk(out, env);
    } catch (err) {
      warn('place', err);
      out.items = out.items || [];
    }
    cd.items = out.items || [];
    cd.wires = out.wires || null;
    cd.full = !lampsOnly;
    this._placeCache.set(cd.key, { items: cd.items, wires: cd.wires, full: cd.full });
    if (this._placeCache.size > 48) this._placeCache.delete(this._placeCache.keys().next().value);
  },

  _newRec(cd, i, it) {
    const def = DEFS[KIND_LIST[it.k]];
    return {
      i, key: it.key, def, v: it.v, pos: { x: it.x, y: it.y, z: it.z }, yaw: it.yaw, quat: null, state: 0,
      ex: it.ex, cd, coll: null, ent: null, body: null, dyn: null, hp: def.hp, dark: false, moved: false,
      orig: it, rng: null, mk: null, sig: -1, carried: false, free: false, baking: false,
    };
  },

  _makeRecords(cd) {
    const list = [];
    const now = gameHours();
    for (let i = 0; i < cd.items.length; i++) {
      const rec = this._newRec(cd, i, cd.items[i]);
      const s = this.saved.get(rec.key);
      if (s) {
        if (now - s.t > REPAIR_HOURS) this.saved.delete(rec.key);
        else if (s.gone) rec.state = 2;
        else {
          rec.pos = { x: s.pos.x, y: s.pos.y, z: s.pos.z };
          rec.quat = new THREE.Quaternion(s.quat.x, s.quat.y, s.quat.z, s.quat.w);
          rec.moved = true;
          rec.dark = !!rec.def.lamp;
          rec.hp = Math.max(1, s.hp || rec.def.hp * 0.5);
        }
      }
      if (rec.ex && rec.ex.sig && rec.state === 0 && !rec.moved) this.signals.add(rec);
      list.push(rec);
    }
    cd.list = list;
    cd.grid = null;
  },

  /** lamp anchors of a record in world space → cb(x, y, z, r, c[3]) */
  _lampAnchors(rec, cb) {
    const t = this.render.template(rec.def.id, rec.v);
    if (!t.glow || !t.glow.length) return;
    const c = Math.cos(rec.yaw), s = Math.sin(rec.yaw);
    for (const g of t.glow) cb(rec.pos.x + g.x * c + g.z * s, rec.pos.y + g.y, rec.pos.z - g.x * s + g.z * c, g.r, g.c);
  },

  _lampsFromItems(cd) {
    const L = [];
    for (const it of cd.items) {
      const def = DEFS[KIND_LIST[it.k]];
      if (!def.lamp) continue;
      const s = this.saved.get(it.key);
      if (s) continue; // broken / moved lamps are dark
      this._lampAnchors({ def, v: it.v, yaw: it.yaw, pos: it }, (x, y, z, r, c) => L.push(x, y, z, c[0] / 255, c[1] / 255, c[2] / 255));
    }
    cd.lamps = L;
  },

  /** ground light pools + far lamp points from the lit records of a LOD0 chunk */
  _lighting(cd) {
    const W = G.world;
    const pools = [];
    const L = [];
    for (const rec of cd.list) {
      if (rec.state !== 0 || rec.dark || !rec.def.lamp) continue;
      this._lampAnchors(rec, (x, y, z, r, c) => {
        L.push(x, y, z, c[0] / 255, c[1] / 255, c[2] / 255);
        // night readability: wide, warm pools (a lamp at h metres lights ≈ 1.2 h around it)
        if (r > 0.5) pools.push({ x, y: W.groundAt(x, z) + 0.07, z, r: Math.min(POOL_MAX, r * POOL_SCALE), col: warmPool(c), rec });
      });
    }
    cd.pools = pools;
    cd.lamps = L;
    this.farDirty = true;
  },

  *_build(cd) {
    this._lighting(cd);
    let meshes = null;
    try {
      meshes = yield* this.render.buildChunk(cd, cd.x0, cd.z0);
    } catch (err) {
      warn('build', err);
      meshes = new Array(BUCKETS).fill(null);
    }
    if (!cd.alive) {
      this.render.disposeMeshes(meshes);
      return;
    }
    this._installMeshes(cd, meshes);
  },

  _installMeshes(cd, meshes) {
    const group = cd.chunk.group;
    for (const m of meshes) if (m) group.add(m);
    cd.meshes = meshes;
    // dark (moved) lamps: hide their glow ranges; signals re-evaluated
    for (const rec of cd.list) {
      if (rec.state === 0 && rec.dark) this._collapseBucket(rec, B_GLOW);
      if (rec.state === 0 && rec.def.glass && this.brokenGlass.has(rec.key)) this._collapseBucket(rec, B_GLASS);
      rec.sig = -1;
    }
    // fresh meshes carry the lit materials: re-apply a running power cut
    cd.lightsOff = undefined;
    this._applyDistrictLight(cd);
  },

  // ---- power cut ------------------------------------------------------------------------------------

  /** district id of a chunk (its centre), cached */
  _chunkDistrict(cd) {
    if (cd.dist === undefined) {
      let d = null;
      try {
        d = G.world && G.world.districtAt ? G.world.districtAt((cd.x0 + cd.x1) / 2, (cd.z0 + cd.z1) / 2) : null;
      } catch (_) {
        d = null;
      }
      cd.dist = d && d.id !== undefined ? String(d.id) : null;
    }
    return cd.dist;
  },

  _applyDistrictLight(cd) {
    const dark = this.darkDistricts.size > 0 && this.darkDistricts.has(this._chunkDistrict(cd));
    if (cd.lightsOff === dark) return;
    cd.lightsOff = dark;
    if (cd.meshes) this.render.setChunkDark(cd.meshes, dark);
    this.farDirty = true;
  },

  /**
   * setDistrictLights(id, on) — power cut: street lights (heads, cones, pools, far points), sign /
   * vending panels of the district's chunks go out (`on === false`) or come back. → boolean.
   */
  setDistrictLights(id, on) {
    if (id === null || id === undefined) return false;
    const k = String(id);
    const was = this.darkDistricts.has(k);
    if (on === false) this.darkDistricts.add(k);
    else this.darkDistricts.delete(k);
    if (was !== this.darkDistricts.has(k)) {
      for (const cd of this.chunks.values()) this._applyDistrictLight(cd);
      this._farT = 0;
    }
    return true;
  },

  /** districtLightsOn(id) → false while the district's lights are cut */
  districtLightsOn(id) {
    return !this.darkDistricts.has(String(id));
  },

  _collapseBucket(rec, bucket) {
    if (!rec.rng || !rec.cd || !rec.cd.meshes) return;
    const keep = [];
    const drop = [];
    for (let k = 0; k < rec.rng.length; k += 3) (rec.rng[k] === bucket ? drop : keep).push(rec.rng[k], rec.rng[k + 1], rec.rng[k + 2]);
    if (!drop.length) return;
    this.render.collapse({ rng: drop }, rec.cd.meshes);
    rec.rng = keep;
  },

  _dropMeshes(cd) {
    cd.rebakeAt = 0;
    if (cd.rebake) {
      cd.rebake.cancel();
      cd.rebake = null;
      cd.stage = false;
    }
    for (let i = this.jets.length - 1; i >= 0; i--) if (this.jets[i].cd === cd) this._endJet(i);
    if (cd.list) {
      for (const rec of cd.list) {
        this._releaseRec(rec, true);
        this.signals.delete(rec);
        rec.rng = null;
        rec.mk = null;
      }
    }
    if (cd.meshes) {
      this.render.disposeMeshes(cd.meshes);
      cd.meshes = null;
    }
    // LOD1 keeps records only as lamps
    cd.list = null;
    cd.grid = null;
    cd.pools = null;
    if (cd.items) this._lampsFromItems(cd);
  },

  _dropChunk(cd) {
    cd.alive = false;
    this._dropMeshes(cd);
    cd.items = null;
    cd.wires = null;
    cd.lamps = null;
    this.chunks.delete(cd.key);
  },

  /** remove body / dyn instance / entity / colliders of a record, persisting where it lies */
  _releaseRec(rec, persist) {
    if (rec.body) {
      if (persist && rec.state === 1) this._persistPose(rec);
      this._removeBody(rec);
    }
    if (rec.dyn) {
      this.render.removeDyn(rec.dyn);
      rec.dyn = null;
    }
    if (rec.coll) this._removeColliders(rec);
    this._unregister(rec);
    if (rec.ent) {
      rec.ent.alive = false;
      rec.ent = null;
    }
  },

  _persistPose(rec) {
    if (rec.free) return;
    const b = rec.body;
    let pos = rec.pos, quat = rec.quat;
    if (b) {
      const t = b.translation();
      const r = b.rotation();
      pos = { x: t.x, y: t.y, z: t.z };
      quat = { x: r.x, y: r.y, z: r.z, w: r.w };
    }
    if (!quat) {
      yawQuat(rec.yaw, _q);
      quat = { x: _q.x, y: _q.y, z: _q.z, w: _q.w };
    }
    if (!Number.isFinite(pos.x) || pos.y < -50) {
      this.saved.set(rec.key, { t: gameHours(), gone: true });
      return;
    }
    const old = this.saved.get(rec.key);
    this.saved.set(rec.key, { t: old ? old.t : gameHours(), gone: false, pos: { x: pos.x, y: pos.y, z: pos.z }, quat: { x: quat.x, y: quat.y, z: quat.z, w: quat.w }, hp: rec.hp });
  },

  _markGone(rec) {
    if (rec.free) return;
    this.saved.set(rec.key, { t: gameHours(), gone: true });
  },

  // ---- physics ----------------------------------------------------------------------------------------

  _setPhysics(chunk, active) {
    const cd = chunk.data.props;
    if (!cd || !cd.list) return;
    if (!active) {
      for (const rec of cd.list) {
        if (rec.body) this._settle(rec);
        if (rec.coll) this._removeColliders(rec);
        this._unregister(rec);
      }
      cd.coll = false;
      cd.collCount = 0;
      return;
    }
    // colliders are streamed around the player by _nearUpkeep (COLL_R), not for the whole ring
    cd.coll = true;
    this._nearT = 0;
  },

  _shapes(rec) {
    const R = G.physics.RAPIER;
    const out = [];
    for (const c of rec.def.col(rec.v)) {
      let desc = null;
      if (c.b) desc = R.ColliderDesc.cuboid(c.b[0], c.b[1], c.b[2]);
      else if (c.cone) desc = R.ColliderDesc.cone(c.c[0], c.cone);
      else if (c.c) desc = R.ColliderDesc.cylinder(c.c[0], c.c[1]);
      else if (c.s) desc = R.ColliderDesc.ball(c.s);
      if (!desc) continue;
      desc.setFriction(0.7);
      out.push({ desc, o: c.o || [0, 0, 0] });
    }
    return out;
  },

  _staticColliders(rec, ent) {
    const out = [];
    const P = G.physics;
    if (!P || !P.world) return out;
    const q = rec.quat || yawQuat(rec.yaw, _qy);
    for (const s of this._shapes(rec)) {
      _v.set(s.o[0], s.o[1], s.o[2]).applyQuaternion(q);
      try {
        out.push(P.addStatic(s.desc, { pos: { x: rec.pos.x + _v.x, y: rec.pos.y + _v.y, z: rec.pos.z + _v.z }, rot: { x: q.x, y: q.y, z: q.z, w: q.w }, entity: ent, groups: 'STATIC' }));
      } catch (err) {
        warn('collider', err);
      }
    }
    return out;
  },

  _removeColliders(rec) {
    if (!rec.coll) return;
    this.colliding.delete(rec);
    for (const c of rec.coll) G.physics.remove(c);
    if (rec.cd) rec.cd.collCount = Math.max(0, rec.cd.collCount - rec.coll.length);
    rec.coll = null;
  },

  _makeBody(rec, awake, vel, angvel) {
    if (rec.body) return rec.body;
    const P = G.physics;
    if (!P || !P.world || this.bodies.size >= MAX_BODIES + (awake ? 20 : 0)) return null;
    const shapes = this._shapes(rec);
    const descs = shapes.map((s) => s.desc.setTranslation(s.o[0], s.o[1], s.o[2]));
    const q = rec.quat || yawQuat(rec.yaw, _qy);
    const ent = this._ent(rec);
    let body = null;
    try {
      body = P.addBody({
        type: 'dynamic', pos: { x: rec.pos.x, y: rec.pos.y + 0.005, z: rec.pos.z }, rot: { x: q.x, y: q.y, z: q.z, w: q.w },
        colliders: descs, mass: rec.def.mass, entity: ent, sleeping: !awake, linearDamping: 0.15, angularDamping: 0.35,
        ccd: rec.def.mass < 30 && !!vel, linvel: vel || undefined, angvel: angvel || undefined,
      });
    } catch (err) {
      warn('body', err);
      return null;
    }
    if (rec.def.base && body.numColliders() > 1) {
      // heavy foot: most of the mass in the first collider, so tall light props stand upright
      const n = body.numColliders();
      const m = rec.def.mass;
      for (let i = 0; i < n; i++) body.collider(i).setMass(i === 0 ? m * rec.def.base : (m * (1 - rec.def.base)) / (n - 1));
      body.recomputeMassPropertiesFromColliders();
    }
    rec.body = body;
    ent.body = body;
    rec.lastQ = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    rec.lastP = new THREE.Vector3(rec.pos.x, rec.pos.y, rec.pos.z);
    rec.restT = 0;
    this.bodies.add(rec);
    this.active.push(rec);
    if (!ent.dynamic) {
      // re-add so the entity hash follows the body
      const was = ent.registered;
      if (was) this._unregister(rec);
      ent.dynamic = true;
      if (was) this._register(rec);
    }
    return body;
  },

  _removeBody(rec) {
    if (!rec.body) return;
    try {
      if (G.player && G.player.carrying === rec.ent && G.interaction && G.interaction.drop) G.interaction.drop();
    } catch (_) {
      /* ignore */
    }
    G.physics.remove(rec.body);
    rec.body = null;
    if (rec.ent) rec.ent.body = null;
    this.bodies.delete(rec);
    const i = this.active.indexOf(rec);
    if (i >= 0) this.active.splice(i, 1);
  },

  /** body sleeping / chunk leaving physics: keep the pose, drop the body (stays in the dyn pool) */
  _settle(rec) {
    const b = rec.body;
    if (!b) return;
    const t = b.translation();
    const r = b.rotation();
    if (rec.state === 1) {
      rec.pos = { x: t.x, y: t.y, z: t.z };
      rec.quat = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      this._persistPose(rec);
      if (rec.dyn) this.render.setDynMatrix(rec.dyn, _v.set(t.x, t.y, t.z), rec.quat);
      if (rec.cd) this._queueRebake(rec.cd);
    }
    this._removeBody(rec);
  },

  // ---- entities ---------------------------------------------------------------------------------------

  _ent(rec) {
    if (!rec.ent) {
      rec.ent = new PropEntity(rec);
      // street furniture that never moves still breaks: give it to the destruction registry
      // (material scaling, G.destruction.damage / break) — our own takeDamage stays in charge
      const def = rec.def;
      if ((def.breakAs || def.glass) && G.destruction && typeof G.destruction.registerBreakable === 'function') {
        try {
          G.destruction.registerBreakable(rec.ent, { material: def.mat, hp: Math.max(1, rec.hp) });
        } catch (err) {
          warn('breakable', err);
        }
      }
    }
    return rec.ent;
  },

  /** glass panes of a shelter / booth → G.destruction.registerGlass while the entity is near */
  _registerGlass(rec) {
    const def = rec.def;
    if (!def.glass || rec.panes || rec.state === 2 || rec.moved || this.brokenGlass.has(rec.key)) return;
    const D = G.destruction;
    if (!D || typeof D.registerGlass !== 'function') return;
    const c = Math.cos(rec.yaw), s = Math.sin(rec.yaw);
    const list = [];
    for (let i = 0; i < def.glass.length; i++) {
      const g = def.glass[i];
      const pane = {
        x: rec.pos.x + g[0] * c + g[2] * s, y: rec.pos.y + g[1], z: rec.pos.z - g[0] * s + g[2] * c,
        w: g[3], h: g[4], nx: g[5] * c + g[6] * s, nz: -g[5] * s + g[6] * c,
        entity: rec.ent, onBreak: () => this._glassBroken(rec),
      };
      try {
        const h = D.registerGlass(pane);
        if (h) list.push(h);
      } catch (err) {
        warn('glass', err);
      }
    }
    rec.panes = list;
  },

  _unregisterGlass(rec) {
    if (!rec.panes) return;
    for (const h of rec.panes) if (h && h.remove) h.remove();
    rec.panes = null;
  },

  /** one pane broke: the prop's glass bucket goes (tempered glass crumbles as a whole) */
  _glassBroken(rec) {
    if (this.brokenGlass.has(rec.key)) return;
    this.brokenGlass.add(rec.key);
    this._collapseBucket(rec, B_GLASS);
    // the other panes are gone with it
    const list = rec.panes;
    rec.panes = null;
    if (list) for (const h of list) if (h && h.remove) h.remove();
    if (rec.ent) rec.ent.glassBroken = true;
  },

  _register(rec) {
    const e = this._ent(rec);
    if (e.registered || !G.entities) return;
    if (rec.body) {
      const t = rec.body.translation();
      e.pos.set(t.x, t.y, t.z);
    } else e.pos.set(rec.pos.x, rec.pos.y, rec.pos.z);
    G.entities.add(e);
    e.registered = true;
    this.ents.add(rec);
    if (rec.def.glass) this._registerGlass(rec);
  },

  _unregister(rec) {
    const e = rec.ent;
    if (!e || !e.registered) return;
    G.entities.remove(e);
    e.registered = false;
    this.ents.delete(rec);
    if (rec.panes) this._unregisterGlass(rec);
  },

  /** iterate records of LOD0 chunks + free records near a point */
  _forRecs(pos, r, cb) {
    const c0x = Math.floor((pos.x - r + HALF) / CHUNK), c1x = Math.floor((pos.x + r + HALF) / CHUNK);
    const c0z = Math.floor((pos.z - r + HALF) / CHUNK), c1z = Math.floor((pos.z + r + HALF) / CHUNK);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const cd = this.chunks.get(cx * 64 + cz);
        if (!cd || !cd.list) continue;
        for (const rec of cd.list) {
          const p = rec.pos;
          if (Math.abs(p.x - pos.x) > r + 3 || Math.abs(p.z - pos.z) > r + 3) {
            if (!rec.body) continue;
          }
          cb(rec);
        }
      }
    }
    for (const rec of this.free) cb(rec);
  },

  /**
   * near-player upkeep (5 Hz): register entities within PROMOTE_R, stream fixed colliders of
   * anchored / static props within COLL_R (stretched ahead of a fast player vehicle), give light
   * (and fallen) props a sleeping dynamic body within BODY_R, and undo all that farther out.
   */
  _nearUpkeep() {
    const f = focus();
    const pl = G.player;
    const veh = pl && pl.vehicle;
    const vel = (veh && veh.velocity) || (pl && pl.velocity) || null;
    let ax = 0, az = 0, sp = 0;
    if (vel && Number.isFinite(vel.x)) {
      sp = Math.hypot(vel.x, vel.z);
      const k = Math.min(1.3, 70 / Math.max(sp, 1));
      ax = vel.x * k;
      az = vel.z * k;
    }
    const fx = f.x, fz = f.z;
    const cxp = fx + ax, czp = fz + az; // collision ring centre (ahead of a fast vehicle)
    const CR = COLL_R + Math.min(40, sp * 0.8);
    const CR2 = CR * CR;
    const CO2 = (CR + COLL_OUT) * (CR + COLL_OUT);
    const R2 = PROMOTE_R * PROMOTE_R;
    const D2 = DEMOTE_R * DEMOTE_R;
    const B2 = BODY_R * BODY_R;
    const BO2 = BODY_OUT * BODY_OUT;
    // demote entities / bodies
    for (const rec of Array.from(this.ents)) {
      if (rec.free || rec.carried) continue;
      const p = rec.body ? rec.body.translation() : rec.pos;
      const d2 = (p.x - fx) ** 2 + (p.z - fz) ** 2;
      if (rec.body && d2 > BO2 && rec.body.isSleeping()) {
        if (rec.state === 1) this._settle(rec);
        else this._removeBody(rec);
      }
      if (d2 > D2 && !rec.body) this._unregister(rec);
    }
    // drop far colliders
    for (const rec of Array.from(this.colliding)) {
      if ((rec.pos.x - cxp) ** 2 + (rec.pos.z - czp) ** 2 > CO2) this._removeColliders(rec);
    }
    // promote
    const reach = CR + 4;
    const c0x = Math.floor((Math.min(fx, cxp) - reach + HALF) / CHUNK), c1x = Math.floor((Math.max(fx, cxp) + reach + HALF) / CHUNK);
    const c0z = Math.floor((Math.min(fz, czp) - reach + HALF) / CHUNK), c1z = Math.floor((Math.max(fz, czp) + reach + HALF) / CHUNK);
    for (let gx = c0x; gx <= c1x; gx++) {
      for (let gz = c0z; gz <= c1z; gz++) {
        const cd = this.chunks.get(gx * 64 + gz);
        if (!cd || !cd.list || !cd.coll) continue;
        for (const rec of cd.list) {
          if (rec.state === 2 || rec.baking || rec.body) continue;
          const px = rec.pos.x, pz = rec.pos.z;
          const d2 = (px - fx) ** 2 + (pz - fz) ** 2;
          const loose = rec.def.mode === 'light' || rec.moved;
          if (loose) {
            if (d2 <= B2 && rec.def.mode !== 'static') {
              if (rec.coll) this._removeColliders(rec);
              this._makeBody(rec, false);
            } else if (rec.state === 0 && !rec.coll && rec.moved && rec.def.mode !== 'light' && (px - cxp) ** 2 + (pz - czp) ** 2 <= CR2) {
              // a fallen heavy prop is still solid
              this._addColliders(rec);
            }
          } else if (rec.state === 0 && !rec.coll && (px - cxp) ** 2 + (pz - czp) ** 2 <= CR2) {
            this._addColliders(rec);
          }
          if (d2 <= R2 && (!rec.ent || !rec.ent.registered)) this._register(rec);
        }
      }
    }
  },

  _addColliders(rec) {
    rec.coll = this._staticColliders(rec, this._ent(rec));
    if (rec.coll.length) this.colliding.add(rec);
    if (rec.cd) rec.cd.collCount += rec.coll.length;
  },

  /** hide a record from the merged mesh and draw it with the dynamic pool */
  _detach(rec) {
    if (rec.state !== 0) return;
    rec.state = 1;
    if (rec.cd && rec.cd.meshes) this.render.collapse(rec, rec.cd.meshes);
    this.signals.delete(rec);
    if (!rec.dyn) rec.dyn = this.render.addDyn(rec, !!rec.def.lamp);
    if (rec.def.lamp && !rec.dark) {
      rec.dark = true;
      this._dropLamp(rec);
    }
    const b = rec.body;
    if (b) {
      const t = b.translation();
      const r = b.rotation();
      this.render.setDynMatrix(rec.dyn, _v.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w));
    } else this.render.setDynMatrix(rec.dyn, _v.set(rec.pos.x, rec.pos.y, rec.pos.z), rec.quat || yawQuat(rec.yaw, _q));
    rec.moved = true;
  },

  _dropLamp(rec) {
    const cd = rec.cd;
    if (!cd || !cd.lamps) return;
    // remove lamp points near the record (rebuild from the remaining lit records)
    const L = [];
    for (const r of cd.list) {
      if (r.state !== 0 || r.dark || !r.def.lamp) continue;
      this._lampAnchors(r, (x, y, z, rr, c) => L.push(x, y, z, c[0] / 255, c[1] / 255, c[2] / 255));
    }
    cd.lamps = L;
    this.farDirty = true;
  },

  /** rebake the chunk mesh ~1.5 s later (resting loose props / repairs merged back in) */
  _queueRebake(cd) {
    if (cd.rebake || cd.rebakeAt || !G.jobs || !cd.meshes) return;
    cd.rebakeAt = (G.time ? G.time.now : 0) + 1.5;
  },

  _startRebake(cd) {
    cd.rebakeAt = 0;
    if (cd.rebake || !G.jobs || !cd.meshes) return;
    const self = this;
    cd.rebake = G.jobs.add(
      function* () {
        if (!cd.alive || !cd.meshes || !cd.list) {
          cd.rebake = null;
          return;
        }
        const bake = cd.list.filter((r) => r.state === 1 && !r.body && !r.carried);
        if (!bake.length) {
          cd.rebake = null;
          return;
        }
        for (const r of bake) {
          r.state = 0;
          r.baking = true;
        }
        self._lighting(cd);
        const old = cd.meshes;
        let meshes = null;
        cd.stage = true;
        try {
          meshes = yield* self.render.buildChunk(cd, cd.x0, cd.z0);
        } catch (err) {
          warn('rebake', err);
        }
        cd.stage = false;
        cd.rebake = null;
        if (!meshes || !cd.alive || cd.meshes !== old || !cd.list) {
          for (const r of bake) {
            r.baking = false;
            if (r.dyn) r.state = 1;
          }
          if (meshes) self.render.disposeMeshes(meshes);
          return;
        }
        self.render.disposeMeshes(old);
        for (const r of cd.list) {
          r.rng = r.rng2 || null;
          r.mk = r.mk2 || null;
          r.rng2 = null;
          r.mk2 = null;
        }
        self._installMeshes(cd, meshes);
        for (const r of bake) {
          r.baking = false;
          r.repairing = false;
          if (r.state === 0 && r.dyn) {
            self.render.removeDyn(r.dyn);
            r.dyn = null;
          }
        }
        // changed while the new meshes were being built
        for (const r of cd.list) if (r.state !== 0 && r.rng) self.render.collapse(r, meshes);
        if (cd.list.some((r) => r.state === 1 && !r.body && !r.carried && !r.free)) self._queueRebake(cd);
      },
      { priority: 1, key: 'props:bake:' + cd.key },
    );
  },

  // ---- damage / breaking --------------------------------------------------------------------------------

  _damage(rec, amount, info) {
    if (rec.state === 2 || !(amount > 0)) return 0;
    const def = rec.def;
    const type = info.type || 'bullet';
    const pt = info.point || rec.ent.pos;
    if (type === 'bullet') {
      emitFx(def.mat === 'metal' ? 'spark' : def.mat === 'wood' ? 'wood' : def.mat === 'glass' ? 'glass' : def.mat === 'concrete' ? 'concrete' : 'debris', pt, { normal: info.normal || undefined, scale: 0.6 });
      sound(def.mat === 'wood' ? 'hit_wood' : def.mat === 'glass' ? 'hit_glass' : 'hit_metal', pt, 0.6);
    }
    if (type === 'fire' && !def.flammable) return 0;
    if (type === 'melee' && def.interact === 'vending' && Math.random() < 0.45) this._dropCan(rec);
    // loose props hit from afar get their body on demand
    if (!rec.body && (def.mode === 'light' || rec.moved) && def.mode !== 'static' && (type === 'bullet' || type === 'melee' || type === 'explosion')) {
      if (this._makeBody(rec, true)) this._register(rec);
    }
    if (rec.body && type === 'explosion' && info.point) {
      const t = rec.body.translation();
      _v.set(t.x - info.point.x, 0, t.z - info.point.z);
      const dd = Math.max(0.5, _v.length());
      const k = Math.min(def.mass * 9, amount * 0.6 * def.mass ** 0.5) / dd;
      rec.body.applyImpulse({ x: (_v.x / dd) * k, y: k * 0.8, z: (_v.z / dd) * k }, true);
    }
    // push loose bodies
    if (rec.body && info.dir && (type === 'bullet' || type === 'melee')) {
      const k = Math.min(def.mass * 3, (info.impulse || (type === 'melee' ? 120 : 40)) * 0.5);
      rec.body.applyImpulseAtPoint({ x: info.dir.x * k, y: info.dir.y * k + k * 0.2, z: info.dir.z * k }, pt, true);
    }
    if (def.mode === 'static' && def.brk === 'none' && !def.breakAs) return 0;
    const mul = type === 'collision' ? 0.6 : type === 'explosion' ? 1.2 : 1;
    rec.hp -= amount * mul;
    if (rec.ent) rec.ent.health = Math.max(0, rec.hp);
    if (rec.hp <= 0 && !rec.ent.broken) {
      if (G.destruction && G.destruction.break) G.destruction.break(rec.ent, info);
      else this._break(rec, info);
    } else if (rec.hp <= 0 && rec.state === 1 && (def.brk === 'explode' || rec.hp < -def.hp)) {
      // loose and battered → finally destroyed
      this._break(rec, Object.assign({}, info, { final: true }));
    }
    return amount;
  },

  /** onBreak — returns false to refuse (static kinds) */
  _break(rec, info) {
    const def = rec.def;
    if (rec.state === 2) return false;
    const brk = def.brk === 'none' && def.breakAs ? def.breakAs : def.brk;
    if (brk === 'none' && !info.final) return false;
    const pos = rec.body ? rec.ent.pos : _v2.set(rec.pos.x, rec.pos.y, rec.pos.z);
    const at = new THREE.Vector3(pos.x, pos.y + 0.4, pos.z);
    const mode = info.final ? (brk === 'explode' ? 'explode' : 'shatter') : brk;
    if (rec.panes) this._unregisterGlass(rec);
    if (mode === 'explode') {
      this._gone(rec);
      this._boom(at, def.explode || {}, info, info.type === 'explosion' ? 0.15 + Math.random() * 0.25 : 0.02);
      return true;
    }
    if (mode === 'shatter') {
      emitFx(def.mat === 'plastic' ? 'debris' : def.mat === 'wood' ? 'wood' : def.mat === 'metal' ? 'debris' : 'debris', at, { scale: 0.8 });
      if (def.flammable && info.type === 'fire') emitFx('ember', at, { scale: 0.8 });
      this._gone(rec);
      return true;
    }
    // topple: break away from the anchor and become a dynamic body
    const wasLight = def.mode === 'light';
    if (rec.coll) this._removeColliders(rec);
    let vel = null;
    let ang = null;
    const src = info.source;
    if (src && src.velocity && src.type === 'vehicle') {
      const sv = src.velocity;
      vel = { x: sv.x * 0.75, y: 1.2 + Math.min(4, sv.length() * 0.12), z: sv.z * 0.75 };
      // tip over around the axis perpendicular to the hit direction
      const l = Math.hypot(sv.x, sv.z) || 1;
      const w = Math.min(4, l * 0.25);
      ang = { x: (sv.z / l) * w, y: (Math.random() - 0.5) * 2, z: (-sv.x / l) * w };
    } else if (info.point) {
      _v.set(pos.x - info.point.x, 0, pos.z - info.point.z);
      const d = _v.length() || 1;
      const k = info.type === 'explosion' ? Math.min(14, 9 / Math.max(0.6, d)) * Math.min(1, 300 / def.mass) + 2 : 2.5;
      vel = { x: (_v.x / d) * k, y: info.type === 'explosion' ? k * 0.7 : 1, z: (_v.z / d) * k };
      ang = { x: (_v.z / d) * 2, y: 0, z: (-_v.x / d) * 2 };
    }
    if (!rec.body) {
      // body first (so the pool matrix comes from it), then hide the static copy
      if (!this._makeBody(rec, true, vel, ang)) {
        // body budget exhausted: shatter instead of leaving a floating prop
        this._gone(rec);
        return true;
      }
    } else if (vel) {
      rec.body.setLinvel(vel, true);
      if (ang) rec.body.setAngvel(ang, true);
    }
    rec.body.wakeUp();
    this._detach(rec);
    this._register(rec);
    if (!wasLight) {
      this.saved.set(rec.key, { t: gameHours(), gone: false, pos: { ...rec.pos }, quat: { x: 0, y: 0, z: 0, w: 1 }, hp: rec.hp });
      emitFx(def.mat === 'concrete' ? 'concrete' : 'spark_shower', _v.set(rec.orig.x, rec.orig.y + 0.2, rec.orig.z), { scale: def.size === 'big' ? 1 : 0.6 });
      emitFx('debris', _v, { scale: 0.5 });
      sound(def.size === 'big' ? 'crash_big' : 'crash_small', at, 0.8);
    }
    if (def.interact === 'hydrant' && !rec.jet) this._startJet(rec);
    if (def.interact === 'atm' && !rec.looted) this._lootAtm(rec, info);
    if (def.interact === 'vending' && !rec.looted) {
      rec.looted = true;
      for (let i = 0; i < 4; i++) this._dropCan(rec, true);
    }
    rec.ent.carryable = !!def.carryable;
    return true;
  },

  _gone(rec) {
    rec.state === 0 && rec.cd && rec.cd.meshes && this.render.collapse(rec, rec.cd.meshes);
    if (rec.def.lamp && !rec.dark) {
      rec.dark = true;
      rec.state = 2;
      this._dropLamp(rec);
    }
    rec.state = 2;
    this.signals.delete(rec);
    if (rec.body) this._removeBody(rec);
    if (rec.dyn) {
      this.render.removeDyn(rec.dyn);
      rec.dyn = null;
    }
    if (rec.coll) this._removeColliders(rec);
    this._unregister(rec);
    if (rec.ent) {
      rec.ent.alive = false;
      rec.ent.carryable = false;
    }
    if (rec.free) {
      const i = this.free.indexOf(rec);
      if (i >= 0) this.free.splice(i, 1);
    } else this._markGone(rec);
  },

  _boom(at, ex, info, delay) {
    this.booms.push({ t: (G.time ? G.time.game : 0) + delay, pos: at.clone(), ex, instigator: (info && (info.instigator || null)) || null });
  },

  _onExplosion(e) {
    if (!e || !e.pos || !(e.radius > 0)) return;
    const pos = e.pos;
    const r = e.radius;
    const list = [];
    this._forRecs(pos, r, (rec) => {
      if (rec.state === 2) return;
      if (rec.ent && rec.ent.registered && rec.def.brk !== 'explode') return; // got combat damage already
      const p = rec.body ? rec.ent.pos : rec.pos;
      const d = Math.hypot(p.x - pos.x, (p.y || 0) + 0.5 - pos.y, p.z - pos.z);
      if (d <= r) list.push([rec, d]);
    });
    for (const [rec, d] of list) {
      const k = 1 - d / r;
      if (rec.def.brk === 'explode') {
        if (rec.chain) continue;
        rec.chain = true;
        // chain reaction: delayed so the blasts ripple through a stack
        const ent = this._ent(rec);
        ent.broken = true;
        const at = new THREE.Vector3(rec.pos.x, rec.pos.y + 0.4, rec.pos.z);
        if (rec.body) at.copy(rec.ent.pos).y += 0.3;
        this._gone(rec);
        this._boom(at, rec.def.explode || {}, { instigator: e.instigator }, 0.12 + (1 - k) * 0.3 + Math.random() * 0.12);
        G.events.emit('prop:break', { prop: ent, kind: rec.def.kind, pos: at, info: { type: 'explosion', instigator: e.instigator || null } });
        continue;
      }
      if (rec.ent && rec.ent.registered) continue;
      if (k < 0.25 || rec.def.mode === 'static' || rec.def.brk === 'none') continue;
      const ent = this._ent(rec);
      if (ent.broken) continue;
      const info = { type: 'explosion', point: pos, instigator: e.instigator || null };
      if (G.destruction && G.destruction.break) G.destruction.break(ent, info);
      else this._break(rec, info);
    }
  },

  _onVehicleHit(e) {
    const ent = e && e.other;
    if (!ent || !ent._prop || ent.broken) return;
    const rec = ent.rec;
    if (!rec || rec.state === 2 || rec.body || rec.moved || rec.def.mode !== 'anchor') return;
    if (!(e.dv >= rec.def.breakDv)) return;
    const v = e.vehicle;
    const info = { type: 'collision', source: v, instigator: (v && (v.driver || null)) || null, point: e.point ? e.point.clone() : null, dir: v && v.velocity ? v.velocity.clone().normalize() : null };
    if (G.destruction && G.destruction.break) G.destruction.break(ent, info);
    else this._break(rec, info);
  },

  _shove(rec, from, k) {
    const b = rec.body;
    if (!b) return;
    const t = b.translation();
    _v.set(t.x - from.x, 0.6, t.z - from.z).normalize().multiplyScalar(k * rec.def.mass);
    b.applyImpulse(_v, true);
  },

  // ---- hydrant jets -------------------------------------------------------------------------------------

  _startJet(rec) {
    const base = new THREE.Vector3(rec.orig.x, rec.orig.y + 0.35, rec.orig.z);
    const jet = { rec, cd: rec.cd, pos: base, t: 0, life: 150, tick: 0, wetT: 0, em: null, em2: null, em3: null, snd: null };
    rec.jet = jet;
    if (G.particles && G.particles.emitter) {
      // a dense column (~7 m) with a mist crown and spray at the base
      jet.em = G.particles.emitter('water_jet', { pos: base, dir: new THREE.Vector3(0, 1, 0), rate: 260, scale: 1.7, cull: 260 });
      jet.em2 = G.particles.emitter('spray', { pos: new THREE.Vector3(base.x, base.y + 6.2, base.z), dir: new THREE.Vector3(0, 1, 0), rate: 28, scale: 2.2, cull: 200 });
      jet.em3 = G.particles.emitter('spray', { pos: new THREE.Vector3(base.x, base.y + 0.2, base.z), dir: new THREE.Vector3(0, 1, 0), rate: 16, scale: 1.4, cull: 120 });
    }
    if (G.audio && G.audio.play) jet.snd = G.audio.play('rain', { pos: base, loop: true, volume: 0.7 });
    emitFx('splash', base, { scale: 1.4 });
    sound('splash', base, 0.9);
    if (G.decals && G.decals.add) G.decals.add('water', base, { x: 0, y: 1, z: 0 }, 5.5);
    this.jets.push(jet);
  },

  _updateJets(dt) {
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.t += dt;
      if (j.t > j.life) {
        this._endJet(i);
        continue;
      }
      j.tick -= dt;
      if (j.tick > 0) continue;
      j.tick = 0.1;
      const P = j.pos;
      // lift / push dynamic bodies standing in the column (props, vehicles, ragdolls)
      G.entities.query(_v.set(P.x, P.y + 2.5, P.z), 3.2, null, _near);
      for (const e of _near) {
        const b = e.body;
        if (!b || typeof b.isDynamic !== 'function' || !b.isDynamic()) continue;
        const t = b.translation();
        const dx = t.x - P.x, dz = t.z - P.z;
        const h = Math.hypot(dx, dz);
        if (h > 1.4 || t.y - P.y > 7) continue;
        const m = b.mass();
        const k = m * 0.1 * (18 + 10 * (1 - h / 1.4)) * Math.min(1, 1500 / Math.max(m, 1));
        b.applyImpulse({ x: dx * m * 0.05, y: k, z: dz * m * 0.05 }, true);
      }
      _near.length = 0;
      // people standing on it get knocked back
      const pl = G.player;
      if (pl && pl.pos && pl.state === 'foot' && Math.hypot(pl.pos.x - P.x, pl.pos.z - P.z) < 0.7 && typeof pl.ragdoll === 'function' && !j.hitPlayer) {
        j.hitPlayer = true;
        pl.ragdoll({ impulse: new THREE.Vector3(pl.pos.x - P.x, 7, pl.pos.z - P.z), duration: 1.5 });
      }
      j.wetT -= 0.1;
      if (j.wetT <= 0) {
        j.wetT = 1;
        if (G.fire && G.fire.extinguish) G.fire.extinguish(P, 6);
        if (G.decals && G.decals.add && Math.random() < 0.3) G.decals.add('water', _v2.set(P.x + (Math.random() - 0.5) * 4, P.y, P.z + (Math.random() - 0.5) * 4), { x: 0, y: 1, z: 0 }, 3 + Math.random() * 3);
      }
    }
  },

  _endJet(i) {
    const j = this.jets[i];
    if (j.em) j.em.stop();
    if (j.em2) j.em2.stop();
    if (j.em3) j.em3.stop();
    if (j.snd && j.snd.stop) j.snd.stop(1);
    if (j.rec) j.rec.jet = null;
    this.jets.splice(i, 1);
  },

  // ---- pickups / free props --------------------------------------------------------------------------

  _dropCan(rec, burst) {
    const s = Math.sin(rec.yaw), c = Math.cos(rec.yaw);
    const p = rec.body ? rec.ent.pos : rec.pos;
    const pos = { x: p.x + s * 0.5, y: p.y + (burst ? 0.9 : 0.35), z: p.z + c * 0.5 };
    const vel = new THREE.Vector3(s * 1.5 + (Math.random() - 0.5), burst ? 2.5 : 0.8, c * 1.5 + (Math.random() - 0.5));
    return this.spawn('can', pos, Math.random() * 6.28, { dynamic: true, velocity: vel, variant: (Math.random() * 4) | 0 });
  },

  _lootAtm(rec, info) {
    rec.looted = true;
    const p = rec.orig;
    const n = 4 + ((Math.random() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawn('cash', { x: p.x + Math.sin(rec.yaw) * 0.6, y: p.y + 1.0, z: p.z + Math.cos(rec.yaw) * 0.6 }, a, { dynamic: true, amount: 500 + ((Math.random() * 20) | 0) * 100, velocity: new THREE.Vector3(Math.cos(a) * 1.5, 2.5, Math.sin(a) * 1.5) });
    }
    emitFx('money', _v.set(p.x, p.y + 1, p.z), { scale: 1 });
    sound('alarm', _v, 0.8);
    const who = info && (info.instigator || info.source);
    const byPlayer = who && (who === G.player || who.type === 'player' || (who.driver && who.driver === G.player) || (G.player && G.player.vehicle === who));
    if (byPlayer && G.police && G.police.reportCrime) G.police.reportCrime('robbery', _v.set(p.x, p.y, p.z), { severity: 1, instigator: G.player });
  },

  _removeFree(rec) {
    const i = this.free.indexOf(rec);
    if (i >= 0) this.free.splice(i, 1);
    this._releaseRec(rec, false);
    rec.state = 2;
  },

  _updateFree() {
    const now = G.time ? G.time.game : 0;
    const f = focus();
    for (let i = this.free.length - 1; i >= 0; i--) {
      const rec = this.free[i];
      const p = rec.ent ? rec.ent.pos : rec.pos;
      const d = Math.hypot(p.x - f.x, p.z - f.z);
      if (rec.def.pickup && G.player && G.player.state === 'foot' && Math.abs(p.y - f.y) < 1.6 && d < 1.2 && now - rec.t0 > 0.6) {
        if (G.economy && G.economy.add) G.economy.add(rec.amount || 1000, 'pickup');
        sound('money', p, 0.8);
        if (G.ui && G.ui.notify) notify('¥' + (rec.amount || 1000).toLocaleString('ja-JP') + ' 拾った', 'money', 'yen');
        this._removeFree(rec);
        continue;
      }
      if (p.y < -60 || (rec.def.spawnOnly && now - rec.t0 > 150 && d > 30)) this._removeFree(rec);
    }
  },

  // ---- interactions --------------------------------------------------------------------------------

  _interactions(rec, player) {
    const def = rec.def;
    const out = [];
    if (rec.state === 2) return out;
    const intact = !(rec.ent && rec.ent.broken) && !rec.looted && this._upright(rec);
    const k = def.interact;
    if (k === 'vending' && intact) {
      out.push({
        id: 'buy', label: '買う ¥120', icon: 'vending', priority: 3, action: () => this._buy(rec, player),
      });
    } else if (k === 'bin' && intact) {
      out.push({ id: 'rummage', label: 'あさる', icon: 'trash', priority: 2, hold: 1.0, enabled: !(rec.rummaged > (G.time ? G.time.game : 0)), action: () => this._rummage(rec) });
    } else if (k === 'bicycle' && rec.state !== 2) {
      out.push({ id: 'ride', label: '乗る', icon: 'bike', priority: 3, action: () => this._ride(rec, player) });
    } else if (k === 'atm' && intact) {
      out.push({ id: 'atm', label: '引き出す', icon: 'bank', priority: 3, action: () => this._atm(rec) });
    } else if (k === 'phone' && intact) {
      out.push({ id: 'call', label: '電話する', icon: 'phone', priority: 2, action: () => this._phone(rec) });
    } else if (k === 'post' && intact) {
      out.push({ id: 'post', label: '投函する', icon: 'mail', priority: 2, action: () => {
        sound('ui_tap', rec.pos, 0.6);
        notify('手紙を投函した。届くといいな', 'info', 'mail');
      } });
    } else if (def.kind === 'newspaper_stand' && intact) {
      out.push({ id: 'read', label: '新聞を読む', icon: 'news', priority: 2, action: () => this._news() });
    } else if (k === 'drink' && intact) {
      out.push({ id: 'drink', label: '水を飲む', icon: 'heal', priority: 2, action: () => {
        if (G.player && G.player.heal) G.player.heal(5);
        sound('splash', rec.pos, 0.4);
        notify('冷たい水で一息ついた', 'good', 'heal');
      } });
    } else if (def.kind === 'can') {
      out.push({ id: 'drink', label: '飲む', icon: 'coffee', priority: 2, action: () => {
        if (G.player && G.player.heal) G.player.heal(8);
        sound('pickup', rec.ent.pos, 0.6);
        this._removeFree(rec);
      } });
    }
    // our own entries hide G.interaction's built-ins, so offer carrying / pushing explicitly
    const ent = rec.ent;
    const I = G.interaction;
    if (out.length && ent && ent.carryable && I && (player || G.player || {}).carrying !== ent && typeof I.carry === 'function') {
      const heavy = (def.mass || 10) > 40;
      out.push({
        id: heavy ? 'push' : 'carry', label: heavy ? '押す' : '持つ', icon: heavy ? 'push' : 'interact', priority: 1,
        action: () => (heavy ? I.shove && I.shove(ent) : I.carry(ent)),
      });
    }
    return out;
  },

  /** standing roughly upright (a knocked-over machine / bin offers nothing) */
  _upright(rec) {
    let r = null;
    if (rec.body) {
      try {
        r = rec.body.rotation();
      } catch (_) {
        r = null;
      }
    } else if (rec.moved && rec.quat) r = rec.quat;
    if (!r) return true;
    return 1 - 2 * (r.x * r.x + r.z * r.z) > 0.8;
  },

  _buy(rec, player) {
    const price = 120;
    const E = G.economy;
    if (E && E.spend && !E.spend(price, 'vending')) {
      sound('ui_error', null, 0.8);
      notify('お金が足りない', 'bad', 'yen');
      return false;
    }
    sound('vending', rec.pos, 0.9);
    const p = player || G.player;
    if (p && p.heal) p.heal(15);
    notify('ジュースを買った (体力 +15)', 'good', 'vending');
    this._dropCan(rec);
    if (G.events) G.events.emit('stimulus', { kind: 'purchase', pos: rec.ent ? rec.ent.pos : rec.pos, radius: 4, intensity: 0.1, source: p || null });
    return true;
  },

  _rummage(rec) {
    const now = G.time ? G.time.game : 0;
    rec.rummaged = now + 120;
    const r = Math.random();
    if (r < 0.45) notify('何もなかった…', 'info', 'trash');
    else if (r < 0.8) {
      const n = 10 + ((Math.random() * 20) | 0) * 10;
      if (G.economy && G.economy.add) G.economy.add(n, 'rummage');
      sound('money', rec.pos, 0.6);
      notify('¥' + n + ' 見つけた', 'money', 'yen');
    } else {
      this._dropCan(rec);
      notify('まだ冷たい缶ジュースを見つけた', 'good', 'coffee');
    }
    if (G.events) G.events.emit('stimulus', { kind: 'rummage', pos: rec.ent ? rec.ent.pos : rec.pos, radius: 6, intensity: 0.15, source: G.player || null });
  },

  _ride(rec, player) {
    const V = G.vehicles;
    const p = player || G.player;
    if (!V || !V.spawn) return false;
    const pos = rec.body ? rec.ent.pos : rec.pos;
    let yaw = rec.yaw;
    if (rec.body) {
      const r = rec.body.rotation();
      _q.set(r.x, r.y, r.z, r.w);
      _v.set(0, 0, 1).applyQuaternion(_q);
      yaw = Math.atan2(_v.x, _v.z);
    }
    let v = null;
    try {
      v = V.spawn('bicycle', { pos: { x: pos.x, y: G.world.groundAt(pos.x, pos.z) + 0.05, z: pos.z }, yaw, parked: true });
    } catch (err) {
      warn('ride', err);
    }
    if (!v) return false;
    this._gone(rec);
    if (p && p.enterVehicle) p.enterVehicle(v, 0, { instant: true });
    return true;
  },

  _atm(rec) {
    const E = G.economy;
    sound('atm', rec.pos, 0.8);
    if (E && typeof E.openAtm === 'function') return E.openAtm(rec.ent);
    const bal = E && Number.isFinite(E.money) ? E.money : 0;
    notify('ATM — 残高 ¥' + bal.toLocaleString('ja-JP') + '(手数料無料の時間帯です)', 'info', 'bank');
    return true;
  },

  _phone(rec) {
    sound('phone_open', rec.pos, 0.7);
    const lines = ['ツー、ツー… 誰も出ない', '「本日の天気は晴れ、ところにより爆発」', '時報: ピッ、ピッ、ポーン', '「間違い電話ですよ!」'];
    notify(lines[(Math.random() * lines.length) | 0], 'info', 'phone');
  },

  _news() {
    let h = null;
    try {
      const N = G.news;
      if (N && Array.isArray(N.items) && N.items.length) h = N.items[0].title || N.items[0].text || null;
    } catch (_) {
      h = null;
    }
    notify('新聞: ' + (h || HEADLINES[(Math.random() * HEADLINES.length) | 0]), 'info', 'news');
  },

  // ---- vehicles ploughing through props -------------------------------------------------------------

  /**
   * Predictive breakaway (fixed tick, before the physics step): anchored props in the swept box of
   * a fast vehicle break away BEFORE the chassis would stop dead against their fixed collider, so
   * the car ploughs through and the momentum exchange happens between dynamic bodies. Heavy props
   * need more momentum (utility poles stop a kei car, not a bus); light render-only props in the
   * path get a body so even far AI traffic scatters them.
   */
  fixedUpdate(dt) {
    const V = G.vehicles;
    if (!V || !V.list || !V.list.length || !this.chunks.size) return;
    for (let i = 0; i < V.list.length; i++) {
      const v = V.list[i];
      if (!v || !v.body || !v.pos || (v.mode && v.mode !== 'physics') || v.wrecked) continue;
      const sp = Math.abs(v.speed || 0);
      // (a teleported body can report absurd speeds for a tick: nothing to plough through then)
      if (!(sp > 4) || sp > 160) continue;
      const d = v.def && v.def.dims;
      if (!d) continue;
      try {
        this._sweep(v, sp, d, dt || 1 / 60);
      } catch (err) {
        warn('sweep', err);
      }
    }
  },

  _sweep(v, sp, d, dt) {
    const reach = Math.min(sp * dt * 3 + 0.6, 10);
    const R = d.length * 0.5 + reach + 2.6;
    const P = v.pos;
    const yaw = Number.isFinite(v.yaw) ? v.yaw : 0;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const fwd = (v.speed || 0) >= 0;
    const vm = (v.def && v.def.mass) || 1200;
    const c0x = Math.floor((P.x - R + HALF) / CHUNK), c1x = Math.floor((P.x + R + HALF) / CHUNK);
    const c0z = Math.floor((P.z - R + HALF) / CHUNK), c1z = Math.floor((P.z + R + HALF) / CHUNK);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const cd = this.chunks.get(cx * 64 + cz);
        if (!cd || !cd.list || !cd.coll) continue;
        const grid = cd.grid || this._grid(cd);
        // grid cells of this chunk only
        const bx = cx * CHUNK - HALF, bz = cz * CHUNK - HALF;
        const g0x = Math.floor(Math.max(P.x - R, bx - 8) / 8), g1x = Math.floor(Math.min(P.x + R, bx + CHUNK + 8) / 8);
        const g0z = Math.floor(Math.max(P.z - R, bz - 8) / 8), g1z = Math.floor(Math.min(P.z + R, bz + CHUNK + 8) / 8);
        for (let gx = g0x; gx <= g1x; gx++) {
          for (let gz = g0z; gz <= g1z; gz++) {
            const cell = grid.get(gx * 4099 + gz);
            if (!cell) continue;
            for (let k = 0; k < cell.length; k++) this._sweepRec(cell[k], v, sp, d, P, c, s, yaw, fwd, reach, vm);
          }
        }
      }
    }
    // API-spawned anchored props (sandbox / missions)
    for (let k = 0; k < this.free.length; k++) {
      const rec = this.free[k];
      if (Math.abs(rec.pos.x - P.x) < R && Math.abs(rec.pos.z - P.z) < R) this._sweepRec(rec, v, sp, d, P, c, s, yaw, fwd, reach, vm);
    }
    // heavy loose debris (a fallen vending machine, rails) is shoved aside instead of wedging the car
    if (sp > 6) for (const rec of this.bodies) this._shoveByVehicle(rec, v, sp, d, P, c, s, fwd, vm);
  },

  _shoveByVehicle(rec, v, sp, d, P, c, s, fwd, vm) {
    const b = rec.body;
    if (!b || rec.carried || rec.def.mass <= 0.2 * vm) return; // lighter ones: vphys run-over
    const t = b.translation();
    const dx = t.x - P.x, dz = t.z - P.z;
    if (Math.abs(dx) > 9 || Math.abs(dz) > 9) return;
    const dy = t.y - P.y;
    if (dy > d.height || dy < -1.6) return;
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const fp = this._footprint(rec);
    const r = Math.max(fp[0], fp[1]) + 0.2;
    if (Math.abs(lx) > d.width * 0.5 + r) return;
    const gap = (fwd ? lz : -lz) - r - d.length * 0.5; // bumper → prop
    if (gap > 0.6 || gap < -d.length * 0.5) return;
    const vv = v.body.linvel();
    const ux = vv.x / sp, uz = vv.z / sp;
    const lv = b.linvel();
    if (lv.x * ux + lv.z * uz >= sp * 0.85) return;
    // sideways away from the vehicle axis (right = (cos, −sin) in this frame)
    const side = (lx >= 0 ? 1 : -1) * Math.min(3, 1 + sp * 0.12);
    b.setLinvel({ x: vv.x * 1.05 + c * side, y: Math.max(lv.y, 1.0), z: vv.z * 1.05 - s * side }, true);
    b.setAngvel({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 3, z: (Math.random() - 0.5) * 2 }, true);
  },

  _sweepRec(rec, v, sp, d, P, c, s, yaw, fwd, reach, vm) {
    if (rec.state === 2 || rec.body || (rec.moved && !rec.free) || rec.baking) return;
    const m = rec.def.mode;
    if (m === 'static') return;
    const dx = rec.pos.x - P.x, dz = rec.pos.z - P.z;
    const dy = rec.pos.y - P.y;
    if (dy > d.height || dy < -1.6) return;
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    // the prop footprint projected on the vehicle axes (SAT along the vehicle frame); only the
    // collider parts the vehicle can reach count — a street light's or signal's overhead arm
    // spans the lane above the traffic and must not topple the pole when a car passes under it
    const fp = this._footprint(rec, d.height - dy);
    const a = rec.yaw - yaw;
    const ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
    const ex = fp[0] * ca + fp[1] * sa + 0.15;
    const ez = fp[0] * sa + fp[1] * ca + 0.15;
    if (Math.abs(lx) > d.width * 0.5 + ex) return;
    const front = d.length * 0.5;
    if (fwd ? lz + ez < front - 0.6 || lz - ez > front + reach : lz - ez > -front + 0.6 || lz + ez < -front - reach) return;
    if (m === 'light') {
      if (!this._makeBody(rec, true)) return;
      this._register(rec);
      return;
    }
    const need = rec.def.breakDv * Math.sqrt(Math.max(1, rec.def.mass / (0.2 * vm)));
    if (sp < need) return;
    const ent = this._ent(rec);
    if (ent.broken) return;
    const info = { type: 'collision', source: v, instigator: v.driver || null, point: new THREE.Vector3(rec.pos.x, rec.pos.y + 0.6, rec.pos.z), dir: v.velocity ? v.velocity.clone().normalize() : null, impulse: sp * 80 };
    if (G.destruction && G.destruction.break) G.destruction.break(ent, info);
    else if (this._break(rec, info) !== false) G.events.emit('prop:break', { prop: ent, kind: rec.def.kind, pos: ent.pos, info });
  },

  /**
   * [hx, hz] collider half extents of a record's kind / variant in its own frame (cached).
   * `maxY` (metres above the prop base, optional): only parts whose bottom is below it count.
   */
  _footprint(rec, maxY) {
    // quantised reach height (0.25 m steps, 0..63) → cache key; no maxY = every part
    const hq = maxY === undefined || !(maxY < 15.75) ? 63 : Math.max(0, Math.ceil(maxY * 4));
    const key = (rec.def.id * 1024 + rec.v) * 64 + hq;
    let fp = this._fp.get(key);
    if (fp) return fp;
    let hx = 0.1, hz = 0.1;
    const top = hq === 63 ? Infinity : hq * 0.25;
    for (const cc of rec.def.col(rec.v)) {
      const o = cc.o || [0, 0, 0];
      const ry = cc.b ? cc.b[1] : cc.c ? cc.c[0] : cc.s || 0.2;
      if (o[1] - ry >= top) continue;
      const rx = cc.b ? cc.b[0] : cc.c ? cc.c[1] : cc.s || 0.2;
      const rz = cc.b ? cc.b[2] : cc.c ? cc.c[1] : cc.s || 0.2;
      hx = Math.max(hx, Math.abs(o[0]) + rx);
      hz = Math.max(hz, Math.abs(o[2]) + rz);
    }
    fp = [hx, hz];
    this._fp.set(key, fp);
    return fp;
  },

  /** 8 m cell index of a LOD0 chunk's records (positions of resting records never change) */
  _grid(cd) {
    const grid = new Map();
    for (const rec of cd.list) {
      const key = Math.floor(rec.pos.x / 8) * 4099 + Math.floor(rec.pos.z / 8);
      let cell = grid.get(key);
      if (!cell) grid.set(key, (cell = []));
      cell.push(rec);
    }
    cd.grid = grid;
    return grid;
  },

  // ---- per frame ---------------------------------------------------------------------------------------

  update(dt) {
    if (!this.render) return;
    const now = G.time ? G.time.game : 0;
    // near upkeep 5 Hz
    this._nearT -= dt;
    if (this._nearT <= 0 && G.physics && G.physics.world) {
      this._nearT = 0.2;
      try {
        this._nearUpkeep();
      } catch (err) {
        warn('near', err);
      }
    }
    this._syncBodies(dt);
    // delayed explosions (chains)
    for (let i = this.booms.length - 1; i >= 0; i--) {
      const b = this.booms[i];
      if (now < b.t) continue;
      this.booms.splice(i, 1);
      const ex = b.ex || {};
      if (G.combat && G.combat.explode) G.combat.explode(b.pos, { radius: ex.radius || 6, damage: ex.damage || 100, force: ex.force || 6000, size: ex.size || 1, fire: ex.fire !== false, instigator: b.instigator });
    }
    if (this.jets.length) this._updateJets(dt);
    if (this.free.length) this._updateFree();
    this._burn(dt);
    // signals 4 Hz
    this._sigT -= dt;
    if (this._sigT <= 0) {
      this._sigT = 0.25;
      this._updateSignals();
    }
    // far lamps
    this._farT -= dt;
    if (this.farDirty && this._farT <= 0) {
      this._farT = 0.5;
      this.farDirty = false;
      const cds = [];
      for (const cd of this.chunks.values()) if (cd.lamps && cd.lamps.length && !cd.lightsOff) cds.push(cd);
      this.render.setFarLamps(cds);
    }
    // repairs
    this._repairT -= dt;
    if (this._repairT <= 0) {
      this._repairT = 5;
      this._repair();
    }
    const loaded = this._loaded;
    loaded.length = 0;
    const tnow = G.time ? G.time.now : 0;
    for (const cd of this.chunks.values()) {
      if (!cd.meshes) continue;
      loaded.push(cd);
      if (cd.rebakeAt && tnow >= cd.rebakeAt) this._startRebake(cd);
    }
    this.render.update(dt, loaded);
  },

  _syncBodies() {
    let awake = 0;
    let far = null;
    let farD = -1;
    const f = focus();
    for (const rec of this.bodies) {
      const b = rec.body;
      if (!b) continue;
      if (b.isSleeping()) {
        if (rec.state === 1 && !rec.carried) {
          rec.restT = (rec.restT || 0) + 1;
          // resting loose prop far from the player: give the body back, bake it later
          if (rec.restT > 90 && !rec.free) {
            const t = b.translation();
            if ((t.x - f.x) ** 2 + (t.z - f.z) ** 2 > PROMOTE_R * PROMOTE_R * 0.5) this._settle(rec);
          }
        }
        continue;
      }
      rec.restT = 0;
      awake++;
      const t = b.translation();
      const r = b.rotation();
      if (rec.ent) rec.ent.pos.set(t.x, t.y, t.z);
      if (rec.state === 0) {
        const dp = (t.x - rec.lastP.x) ** 2 + (t.y - rec.lastP.y) ** 2 + (t.z - rec.lastP.z) ** 2;
        _q.set(r.x, r.y, r.z, r.w);
        if (dp > 0.0004 || _q.angleTo(rec.lastQ) > 0.03) this._detach(rec);
      }
      if (rec.state === 1 && rec.dyn) this.render.setDynMatrix(rec.dyn, _v.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w));
      if (t.y < -80) {
        this._gone(rec);
        continue;
      }
      if (!rec.carried) {
        const d = (t.x - f.x) ** 2 + (t.z - f.z) ** 2;
        if (d > farD) {
          farD = d;
          far = rec;
        }
      }
    }
    // bounded simulation: put the farthest awake body to sleep
    if (awake > MAX_AWAKE && far && far.body) far.body.sleep();
    this.awake = awake;
  },

  _burn(dt) {
    if (G.fire) return; // the fire system hurts what burns
    for (const rec of this.ents) {
      const e = rec.ent;
      if (!e || !e.onFire) continue;
      rec.burnT = (rec.burnT || 0) + dt;
      if (rec.burnT > 1) {
        rec.burnT = 0;
        this._damage(rec, rec.def.hp * 0.12 + 2, { type: 'fire' });
      }
    }
  },

  _updateSignals() {
    const R = G.roads;
    if (!R || !R.signalState || !this.signals.size) return;
    const cam = G.camera ? G.camera.position : focus();
    for (const rec of this.signals) {
      const cd = rec.cd;
      if (!cd || !cd.meshes || rec.state !== 0 || !rec.mk) continue;
      if (Math.abs(rec.pos.x - cam.x) > 320 || Math.abs(rec.pos.z - cam.z) > 320) continue;
      const ex = rec.ex;
      const s = R.signalState(ex.node, ex.seg);
      const p = R.crossingState ? R.crossingState(ex.node, ex.xseg) : 'none';
      const code = (s === 'green' ? 1 : s === 'yellow' ? 2 : s === 'red' ? 3 : 0) * 4 + (p === 'walk' ? 1 : p === 'wait' ? 2 : 0);
      if (code === rec.sig) continue;
      rec.sig = code;
      const M = rec.mk;
      const m = cd.meshes;
      this.render.setGlow(m, M.green, s === 'green' ? SIG_ON : 0);
      this.render.setGlow(m, M.yellow, s === 'yellow' ? SIG_ON : 0);
      this.render.setGlow(m, M.red, s === 'red' ? SIG_ON : 0);
      this.render.setGlow(m, M.pedGreen, p === 'walk' ? SIG_ON : 0);
      this.render.setGlow(m, M.pedRed, p === 'wait' ? SIG_ON : 0);
    }
  },

  _repair() {
    if (!this.saved.size) return;
    const now = gameHours();
    const f = focus();
    // (snapshot: entries are deleted while iterating)
    for (const [key, s] of Array.from(this.saved)) {
      if (now - s.t <= REPAIR_HOURS) continue;
      // only out of sight: the prop pops back on the next chunk build / rebake
      const p = s.pos;
      if (p && Math.hypot(p.x - f.x, p.z - f.z) < 90) continue;
      const parts = key.split(':');
      const x = Number(parts[1]) / 10, z = Number(parts[2]) / 10;
      if (Math.hypot(x - f.x, z - f.z) < 90) continue; // its home spot is in sight too
      this.saved.delete(key);
      const cd = this.chunks.get(chunkKeyOf(x, z));
      if (!cd || !cd.list) continue;
      for (const rec of cd.list) {
        if (rec.key !== key || rec.body || rec.carried) continue;
        this._restoreRec(rec, cd);
      }
    }
  },

  /** puts a placed record back on its spot, intact (baked by the queued rebake) */
  _restoreRec(rec, cd) {
    if (rec.body) this._removeBody(rec);
    if (rec.dyn) {
      this.render.removeDyn(rec.dyn);
      rec.dyn = null;
    }
    if (rec.coll) this._removeColliders(rec);
    this._unregister(rec);
    if (rec.panes) this._unregisterGlass(rec);
    if (rec.ent) rec.ent.alive = false;
    rec.ent = null;
    rec.pos = { x: rec.orig.x, y: rec.orig.y, z: rec.orig.z };
    rec.quat = null;
    rec.moved = false;
    rec.dark = false;
    rec.hp = rec.def.hp;
    rec.looted = false;
    rec.chain = false;
    rec.state = 1; // rebake picks it up (state 1 without body → baked)
    rec.repairing = true;
    cd.needLamps = true;
    if (rec.ex && rec.ex.sig) this.signals.add(rec);
    this._queueRebake(cd);
  },

  /**
   * remove(entity | id) → boolean. Takes a prop away quietly (no debris / events): a spawned
   * (free) prop is released, a placed one is gone for the session (repaired like broken ones).
   * Accepts a prop entity, its `G.entities` id or its placement key.
   */
  remove(target) {
    let rec = null;
    if (target && typeof target === 'object') rec = target.rec || (target.def && target.key ? target : null);
    else if (target !== undefined && target !== null) {
      for (const r of this.free) if (r.key === target || (r.ent && r.ent.id === target)) rec = r;
      if (!rec) {
        for (const cd of this.chunks.values()) {
          if (!cd.list) continue;
          for (const r of cd.list) if (r.key === target || (r.ent && r.ent.id === target)) rec = r;
          if (rec) break;
        }
      }
    }
    if (!rec || rec.state === 2) return false;
    if (rec.carried) return false;
    if (rec.free) {
      this._removeFree(rec);
      return true;
    }
    const jet = this.jets.findIndex((j) => j.rec === rec);
    if (jet >= 0) this._endJet(jet);
    if (rec.panes) this._unregisterGlass(rec);
    this._unregister(rec);
    if (rec.ent) rec.ent.alive = false;
    this._gone(rec);
    this._markGone(rec);
    return true;
  },

  /**
   * clearArea(pos, r) → count. Test isolation / clean-up: spawned props within `r` are removed,
   * moved / broken / removed placed props within `r` go back on their spots intact (glass too).
   */
  clearArea(pos, r) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return 0;
    const R = r > 0 ? r : 30;
    const R2 = R * R;
    let n = 0;
    for (let i = this.free.length - 1; i >= 0; i--) {
      const rec = this.free[i];
      if (rec.carried) continue;
      const p = rec.ent ? rec.ent.pos : rec.pos;
      if ((p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 > R2) continue;
      this._removeFree(rec);
      n++;
    }
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      const p = j.rec ? j.rec.orig || j.rec.pos : null;
      if (p && (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 <= R2) this._endJet(i);
    }
    for (const cd of this.chunks.values()) {
      if (!cd.list || cd.x1 < pos.x - R || cd.x0 > pos.x + R || cd.z1 < pos.z - R || cd.z0 > pos.z + R) continue;
      for (const rec of cd.list) {
        const o = rec.orig || rec.pos;
        if ((o.x - pos.x) ** 2 + (o.z - pos.z) ** 2 > R2 || rec.carried) continue;
        const glass = rec.def.glass && this.brokenGlass.delete(rec.key);
        const touched = rec.state !== 0 || rec.moved || rec.body || rec.dark || this.saved.has(rec.key) || rec.hp < rec.def.hp;
        if (!touched && !glass) continue;
        this.saved.delete(rec.key);
        this._restoreRec(rec, cd);
        n++;
      }
    }
    // saved entries of chunks that are not loaded
    for (const key of Array.from(this.saved.keys())) {
      const parts = String(key).split(':');
      const x = Number(parts[1]) / 10, z = Number(parts[2]) / 10;
      if (Number.isFinite(x) && (x - pos.x) ** 2 + (z - pos.z) ** 2 <= R2) this.saved.delete(key);
    }
    return n;
  },

  /**
   * reset() — everything back to a fresh session: spawned props removed, every placed prop
   * repaired, broken glass restored, district lights on. → count of props touched.
   */
  reset() {
    let n = 0;
    for (let i = this.free.length - 1; i >= 0; i--) {
      if (this.free[i].carried) continue;
      this._removeFree(this.free[i]);
      n++;
    }
    for (let i = this.jets.length - 1; i >= 0; i--) this._endJet(i);
    for (const cd of this.chunks.values()) {
      if (!cd.list) continue;
      for (const rec of cd.list) {
        if (rec.carried) continue;
        const touched = rec.state !== 0 || rec.moved || rec.body || rec.dark || this.saved.has(rec.key) || this.brokenGlass.has(rec.key) || rec.hp < rec.def.hp;
        if (!touched) continue;
        this._restoreRec(rec, cd);
        n++;
      }
    }
    this.saved.clear();
    this.brokenGlass.clear();
    for (const id of Array.from(this.darkDistricts)) this.setDistrictLights(id, true);
    return n;
  },

  dispose() {
    for (const off of this._offs) if (typeof off === 'function') off();
    this._offs.length = 0;
    for (const cd of Array.from(this.chunks.values())) this._dropChunk(cd);
    for (const rec of this.free.slice()) this._removeFree(rec);
    if (this.render) this.render.dispose();
    if (this.atlas) this.atlas.dispose();
  },
});

export default props;
