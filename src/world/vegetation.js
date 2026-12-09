// MUGEN CITY — trees, plants, crops, rocks, grass (G.vegetation, module `veg`).
//
// Data: chunk provider (order 54). Chunks at LOD ≤ 1 get their tree records (veg_place
// genTrees: natural forests / clearings / tree lines + composed plantings: parks, gardens,
// shrines, street trees, orchards, beach palms), LOD 0 chunks also plants (shrubs, ferns,
// flowers, reeds, crops, beach drift, seaweed, lotus, rocks). Records are plain Float32Arrays
// sorted into 8 × 8 cells of 32 m; per-record flags (broken / burnt / picked / gone) persist for
// the session by position key. LOD 1 / 2 chunks keep a coarse canopy (far forest mass).
//
// Rendering (veg_render): global InstancedMesh pools (species × variant × LOD, not per chunk),
// refilled when the camera has moved a few metres: near 3D trees (trunk + leaf cards), mid
// simplified trees, baked impostor cards to ~1 km, canopy domes beyond; plants per species with
// their own fade distance, rocks near / mid, a camera-centred grass field. Every LOD change is a
// dithered complementary crossfade by real camera distance (also in the shadow pass) — no pops.
//
// Interaction: trunk colliders around the player, breakable small trees (vehicles, explosions,
// damage) fall as dynamic bodies ('prop:break'), passable bushes rustle, burnAt / fuelAt for
// fire, palms drop coconuts when shaken, fruit trees and crops can be harvested (収穫).
import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { hash2 } from '../core/rng.js';
import { SPECIES, SP } from './veg_species.js';
import { STRIDE, genTrees, genPlants, coarseGrid, cover, densityAt as natDensity } from './veg_place.js';
import { build as buildAtlas, atlasReady, disposeAtlas } from './veg_tex.js';
import { geometry, disposeModels } from './veg_models.js';
import { U_CAM, vegMaterial, syncCoverage, fadeMaterial, setFade, Pool, bakeImpostors, FarCards, canopyGeometry, canopyColor } from './veg_render.js';
import { GrassField, BurnGrid } from './veg_grass.js';

const CHUNK = 256, HALF = 8192, SIDE = 64;
const F_BROKEN = 1, F_BURNT = 2, F_PICKED = 4, F_GONE = 8;
const QSCALE = { low: 0.55, medium: 0.75, high: 1, ultra: 1.25 };
const TREE_WIND = { strength: 0.22, speed: 1, height: 7, flutter: 0.035 };
const MARGIN = 8; // rebuild slack (m): pools include this much beyond the fade ends
const S_STUMP = SP.stump.index, S_DEAD = SP.dead.index, S_FRUIT = SP.fruit.index, S_PALM = SP.palm.index;
const ROCKS = { rock: true, boulder: true };
/** momentum (kN·s) that fells a tree: species `brk` × scale; small young trees of sturdy species break too */
const brkOf = (sp, s) => (sp.brk > 0 ? sp.brk * s : sp.col && s < 0.65 ? 40 * s : 1e9);
const rnd = (a, b, s) => (hash2(a | 0, b | 0, s) >>> 0) / 4294967296;
const posKey = (x, z, plant) => ((Math.round(x * 2) + 16384) * 32768 + (Math.round(z * 2) + 16384)) * 2 + (plant ? 1 : 0);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _rgb = [0, 0, 0];

/** collider entity of one tree (static) — bullets / blasts find it through G.physics.entityOf */
class TreeEnt {
  constructor(d, i, sp) {
    this.type = 'tree';
    this.veg = true;
    this.material = 'wood';
    this.kind = sp.id;
    this.name = sp.jp;
    this.flammable = sp.fuel > 0.3;
    this.alive = true;
    this.dynamic = false;
    this.radius = 0.5;
    this.d = d;
    this.i = i;
    this.dmg = 0;
    const o = i * STRIDE;
    this.pos = new THREE.Vector3(d.trees.data[o], d.trees.data[o + 1] + 1, d.trees.data[o + 2]);
  }
  takeDamage(amount, info) {
    vegetation._damageTree(this, amount, info);
  }
  ignite() {
    vegetation.burnAt(this.pos, 3);
  }
}

export const vegetation = registerSystem({
  name: 'vegetation',
  order: 54,

  density: 1,
  ready: false,
  /** session state: position key → flags (broken / burnt / picked / gone) */
  session: new Map(),
  picked: new Map(),
  datas: new Set(),
  /** burnt ground, 2 m cells per chunk (BurnGrid, veg_grass.js) — never capped by fire size */
  burnGrid: new BurnGrid(),

  provider: {
    name: 'vegetation',
    order: 54,
    *setLOD(chunk, lod, prevLod) {
      yield* vegetation._setLOD(chunk, lod, prevLod);
    },
    setPhysics(chunk, active) {
      if (!active && chunk && chunk.data && chunk.data.vegetation) vegetation._dropColliders(chunk.data.vegetation);
    },
  },

  setDensity(d) {
    this.density = Math.max(0, Math.min(1, +d || 0));
    this._dirty(true, true, true);
    return this.density;
  },

  init() {
    this._cfg();
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
    if (G.jobs && G.jobs.add) {
      try {
        G.jobs.add(buildAtlas(), { priority: 3, key: 'veg:atlas' });
      } catch (e) {
        /* no atlas → nothing renders */
      }
    }
    const on = (n, f) => G.events && G.events.on && G.events.on(n, f);
    on('quality:change', () => {
      syncCoverage();
      this._cfg();
      this._applyShadows();
      this._dirty(true, true, true);
      if (this.grass) this.grass.cx = 1e9;
    });
    on('vehicle:collision', (e) => this._onVehicleHit(e));
    on('explosion', (e) => this._onExplosion(e));
    on('fire:start', (e) => {
      // ground fires char what they burn cell by cell (G.fire → burnAt); anything else that
      // catches fire (a car, a barrel) scorches the plants around it straight away
      if (e && e.pos && !(e.fire && e.fire.ground)) this.burnAt(e.pos, (e.fire && e.fire.radius) || 3);
    });
    on('world:heights', () => {
      for (const d of this.datas) {
        d.refined = false;
        if (d.want === 0 && !d.job) this._schedule(d);
      }
      if (this.grass) this.grass.clearCache();
    });
    if (G.debug && G.debug.register) {
      G.debug.register('vegStats', () => this.stats());
      G.debug.register('findVegetation', (kind) => this.find(kind));
    }
    this._camPos = new THREE.Vector3(1e9, 0, 1e9);
    this._near = { x: 1e9, z: 1e9, t: 0 };
    this._far = { x: 1e9, z: 1e9, t: 0 };
    this._col = { x: 1e9, z: 1e9, t: 0 };
    this._t = 0;
    this._acc = { ix: 0, rustle: 0, slow: 0, canopy: 0 };
    this.colliders = new Map();
    this._want = new Set();
    this.falling = [];
    this.nuts = [];
    this.pools = new Map();
    this.stat = { near: 0, mid: 0, far: 0, plants: 0, canopy: 0, ms: 0, farMs: 0 };
  },

  /** quality-dependent distances */
  _cfg() {
    const Q = G.quality;
    const get = (k, d) => {
      try {
        const v = Q && Q.get ? Q.get(k) : undefined;
        return v === undefined || v === null ? d : v;
      } catch (e) {
        return d;
      }
    };
    const k = QSCALE[(Q && Q.level) || 'high'] || 1;
    const lod1 = (G.chunks && G.chunks.radii && G.chunks.radii.lod1) || get('lod1Radius', 1100);
    this.qDensity = get('vegetationDensity', 1);
    this.shadowDist = get('shadowDistance', 120);
    const near = Math.round(60 * k);
    const mid = Math.round(200 * k);
    const far = Math.max(mid + 150, Math.min(980 * Math.max(0.8, k), lod1 - 110));
    const gd = get('grassDensity', 0.8);
    this.D = { k, near, nearBand: 12, mid, midBand: 30, far, farBand: 130, grass: gd > 0 ? 18 + 13 * gd : 0, grassDensity: gd, rock: 26 * k, col: Math.min(95, get('physicsRadius', 200) * 0.45) };
    this._fades();
  },

  _fades() {
    if (!this.mNear) return;
    const D = this.D;
    setFade(this.mNear.mat, 0, 0, D.near - D.nearBand, D.near);
    setFade(this.mMid.mat, D.near - D.nearBand, D.near, D.mid - D.midBand, D.mid);
    if (this.farCards) {
      setFade(this.farCards.mat, D.mid - D.midBand, D.mid, D.far - D.farBand, D.far);
      this.farCards.thin.value.set(D.mid + 80, D.far, 0.55);
    }
    if (this.canopy) setFade(this.canopy.mat, D.far - D.farBand - 160, D.far - D.farBand * 0.4, 0, 0);
    for (const [si, m] of this.mPlant) {
      const f = (SPECIES[si].fade || 80) * D.k;
      setFade(m.mat, 0, 0, f * 0.8, f);
    }
    for (const [key, m] of this.mRock) {
      const sp = SPECIES[key >> 1];
      const f = (sp.fade || 120) * D.k;
      if (key & 1) setFade(m, D.rock - 6, D.rock, f * 0.82, f);
      else setFade(m, 0, 0, D.rock - 6, D.rock);
    }
  },

  // ----------------------------------------------------------------------------------------------
  // render setup
  // ----------------------------------------------------------------------------------------------
  _ensureRender() {
    if (this.root) return true;
    const R = G.renderer;
    if (!R || !R.scene || !G.materials) return false;
    this.root = new THREE.Group();
    this.root.name = 'vegetation';
    R.scene.add(this.root);
    this.mNear = vegMaterial({ name: 'near', wind: TREE_WIND, graze: true });
    this.mMid = vegMaterial({ name: 'mid', wind: Object.assign({}, TREE_WIND, { flutter: 0.02 }) });
    this.mFall = vegMaterial({ name: 'fall', wind: TREE_WIND, graze: true });
    this.mPlant = new Map();
    this.mRock = new Map();
    for (const sp of SPECIES) {
      if (sp.kind === 'plant') {
        const h = Math.max(0.45, sp.h);
        const wind = sp.id === 'seaweed' ? { strength: 0.35, speed: 0.45, height: 2, flutter: 0.01 } : sp.id === 'lotus' || sp.id === 'shells' || sp.id === 'drift' || sp.id === 'barrel' ? null : { strength: sp.id === 'hedge' ? 0.04 : 0.12, speed: 1.3, height: h, flutter: 0.03 };
        this.mPlant.set(sp.index, vegMaterial({ name: sp.id, wind, flat: sp.id !== 'drift' && sp.id !== 'barrel', vshift: !!sp.vshift }));
      } else if (sp.kind === 'rock') {
        for (let l = 0; l < 2; l++) this.mRock.set(sp.index * 2 + l, this._rockMat());
      }
    }
    this.grass = new GrassField(this.root);
    this.grass.burns = this.burnGrid;
    this.canopy = new Pool(this.root, canopyGeometry(), fadeMaterial(new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, color: 0xffffff })), null, { cap: 2048, name: 'veg:canopy' });
    this._fades();
    return true;
  },

  _rockMat() {
    let m = null;
    try {
      const base = G.materials.get('rock');
      m = base ? G.materials.clone(base) : null;
    } catch (e) {
      m = null;
    }
    if (!m) m = new THREE.MeshStandardMaterial({ color: 0x8a857c, roughness: 0.9 });
    m.vertexColors = true;
    m.side = THREE.FrontSide;
    return fadeMaterial(m);
  },

  _pool(kind, si, v) {
    // kind 0 near tree, 1 mid tree, 2 plant, 3 rock near, 4 rock mid
    const key = kind * 4096 + si * 8 + v;
    let p = this.pools.get(key);
    if (p) return p;
    const sp = SPECIES[si];
    let geo, mat, depth = null, cast = false;
    const shadows = this.shadowDist > 0;
    if (kind === 0) {
      geo = geometry(si, v, 0);
      mat = this.mNear.mat;
      depth = this.mNear.depth;
      cast = shadows && sp.shadow;
    } else if (kind === 1) {
      geo = geometry(si, 0, 1);
      mat = this.mMid.mat;
      depth = this.mMid.depth;
      cast = shadows && this.D.k > 1.1 && this.shadowDist > this.D.near + 20;
    } else if (kind === 2) {
      geo = geometry(si, v, 0);
      const m = this.mPlant.get(si);
      mat = m.mat;
      depth = m.depth;
      cast = shadows && !!sp.shadow;
    } else {
      geo = geometry(si, 0, kind === 3 ? 0 : 1);
      mat = this.mRock.get(si * 2 + (kind === 3 ? 0 : 1));
      cast = shadows && kind === 3;
    }
    p = new Pool(this.root, geo, mat, depth, { cast, name: 'veg:' + sp.id + ':' + kind, cap: kind === 2 ? 256 : 64 });
    p.kind = kind;
    p.sp = sp;
    this.pools.set(key, p);
    return p;
  },

  _applyShadows() {
    if (!this.pools) return;
    for (const p of this.pools.values()) {
      const s = this.shadowDist > 0;
      if (p.kind === 0) p.setCast(s && p.sp.shadow);
      else if (p.kind === 1) p.setCast(s && this.D.k > 1.1 && this.shadowDist > this.D.near + 20);
      else if (p.kind === 2) p.setCast(s && !!p.sp.shadow);
      else p.setCast(s && p.kind === 3);
    }
  },

  // ----------------------------------------------------------------------------------------------
  // chunk data
  // ----------------------------------------------------------------------------------------------
  /**
   * provider entry: bookkeeping only (cheap drops happen now); generation runs in this module's
   * own low-priority job so chunk streaming never waits for vegetation.
   */
  *_setLOD(chunk, lod) {
    if (!chunk || !chunk.data) return;
    let d = chunk.data.vegetation;
    if (lod < 0) {
      if (d) this._drop(chunk, d);
      return;
    }
    if (!d) {
      d = chunk.data.vegetation = { cx: chunk.cx, cz: chunk.cz, key: chunk.key !== undefined ? chunk.key : chunk.cx * SIDE + chunk.cz, x0: chunk.cx * CHUNK - HALF, z0: chunk.cz * CHUNK - HALF, lod: -1, want: -1, job: null, trees: null, tflags: null, plants: null, pflags: null, grid: null, refined: false, canopy: null, canopyRes: 0 };
      this.datas.add(d);
    }
    d.want = lod;
    if (lod >= 1 && d.plants) {
      d.plants = null;
      d.pflags = null;
      this._dirty(true, false, false);
    }
    if (lod === 2 && d.trees) {
      this._dropColliders(d);
      d.trees = null;
      d.tflags = null;
      d.refined = false;
      this._dirty(true, true, false);
    }
    if (lod >= 1) d.grid = null;
    if (!d.job) this._schedule(d);
  },

  _schedule(d) {
    const pr = d.want === 0 ? 33 : d.want === 1 ? 15 : 6;
    try {
      if (G.jobs && G.jobs.add) {
        d.job = G.jobs.add(this._work(d), { priority: pr, key: 'veg:' + d.key });
        return;
      }
    } catch (e) {
      /* fall through: synchronous */
    }
    const g = this._work(d);
    while (!g.next().done);
  },

  *_work(d) {
    const alive = () => this.datas.has(d);
    const dens = () => Math.max(0.05, this.qDensity || 1);
    for (let guard = 0; guard < 8 && alive(); guard++) {
      const lod = d.want;
      if (lod <= 1) {
        if (!d.trees) {
          const t = yield* genTrees(d.cx, d.cz, dens());
          if (!alive()) break;
          if (d.want <= 1) {
            d.grid = t.grid;
            t.grid = null;
            d.trees = t;
            d.tflags = new Uint8Array(t.n);
            d.refined = false;
            this._applySession(d, false);
            this._canopyFromTrees(d);
          }
          continue;
        }
        if (lod === 0) {
          if (!d.plants) {
            if (!d.grid) {
              const gr = yield* coarseGrid(d.x0, d.z0);
              if (!alive()) break;
              d.grid = gr;
            }
            const p = yield* genPlants(d.cx, d.cz, d.grid, d.trees.angle, dens());
            if (!alive()) break;
            if (d.want === 0) {
              d.plants = p;
              d.pflags = new Uint8Array(p.n);
              this._applySession(d, true);
            }
            continue;
          }
          d.grid = null;
          if (!d.refined) {
            yield* this._refine(d);
            continue;
          }
        }
      } else if (d.canopyRes !== 64) {
        yield* this._canopyCoarse(d);
        continue;
      }
      if (d.want === lod) break;
    }
    d.job = null;
    if (alive()) {
      d.lod = d.want;
      this._dirty(true, true, true);
      if (!this._satisfied(d)) this._schedule(d);
    }
  },

  _satisfied(d) {
    if (d.want <= 1 && !d.trees) return false;
    if (d.want === 0 && (!d.plants || !d.refined)) return false;
    if (d.want === 2 && d.canopyRes !== 64) return false;
    return true;
  },

  _drop(chunk, d) {
    this._dropColliders(d);
    this.datas.delete(d);
    if (d.job && d.job.cancel) {
      try {
        d.job.cancel();
      } catch (e) {
        /* finished */
      }
    }
    d.job = null;
    d.trees = d.plants = d.canopy = d.grid = null;
    d.tflags = d.pflags = null;
    if (chunk.data.vegetation === d) delete chunk.data.vegetation;
    this._dirty(true, true, true);
  },

  /** exact ground under LOD 0 trees (records were placed on approximate heights) */
  *_refine(d) {
    const W = G.world;
    const t = d.trees;
    const ga = W.groundAt ? (x, z) => W.groundAt(x, z) : (x, z) => W.heightAt(x, z);
    for (let i = 0; i < t.n; i++) {
      const o = i * STRIDE;
      const y = ga(t.data[o], t.data[o + 2]);
      if (Number.isFinite(y) && Math.abs(y - t.data[o + 1]) < 6) t.data[o + 1] = y;
      if ((i & 127) === 127) yield;
    }
    d.refined = true;
  },

  _applySession(d, plant) {
    if (!this.session.size) return;
    const r = plant ? d.plants : d.trees;
    const f = plant ? d.pflags : d.tflags;
    for (let i = 0; i < r.n; i++) {
      const o = i * STRIDE;
      const s = this.session.get(posKey(r.data[o], r.data[o + 2], plant));
      if (s) f[i] = s;
    }
  },

  _setFlag(d, i, plant, flag, on = true) {
    const r = plant ? d.plants : d.trees;
    const f = plant ? d.pflags : d.tflags;
    if (!r || !f) return;
    f[i] = on ? f[i] | flag : f[i] & ~flag;
    const o = i * STRIDE;
    const k = posKey(r.data[o], r.data[o + 2], plant);
    if (f[i]) this.session.set(k, f[i]);
    else this.session.delete(k);
    this._dirty(true, true, false);
  },

  /** canopy cells (32 m) from the actual tree records */
  _canopyFromTrees(d) {
    const t = d.trees;
    const out = [];
    for (let c = 0; c < 64; c++) {
      const a = t.cell[c], b = t.cell[c + 1];
      const n = b - a;
      if (n < 7) continue;
      let sx = 0, sy = 0, sz = 0, sh = 0;
      let si = -1;
      for (let i = a; i < b; i++) {
        const o = i * STRIDE;
        sx += t.data[o];
        sy += t.data[o + 1];
        sz += t.data[o + 2];
        const s = SPECIES[t.data[o + 5] >> 3];
        sh += s.h * t.data[o + 4];
        if (si < 0 || (i - a) % 5 === 0) si = s.index;
      }
      const dens = Math.min(1, n / 22);
      out.push(sx / n, sy / n, sz / n, 30 + dens * 12, (sh / n) * 0.9, si);
    }
    d.canopy = new Float32Array(out);
    d.canopyRes = 32;
  },

  /** canopy cells (64 m) of a far chunk from the natural density model */
  *_canopyCoarse(d) {
    const out = [];
    const tmp = { d: 0, h: 0, sp: -1 };
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const x = d.x0 + i * 64 + 32 + (rnd(d.cx * 4 + i, d.cz * 4 + j, 31) - 0.5) * 20;
        const z = d.z0 + j * 64 + 32 + (rnd(d.cx * 4 + i, d.cz * 4 + j, 32) - 0.5) * 20;
        let v = 0;
        try {
          v = natDensity(x, z, tmp) * Math.max(0.3, this.qDensity || 1);
        } catch (e) {
          v = 0;
        }
        if (v > 0.22 && tmp.sp >= 0) {
          const sp = SPECIES[tmp.sp];
          if (sp.id !== 'cactus' && sp.id !== 'dead') out.push(x, tmp.h, z, 52 + v * 26, sp.h * 0.85, tmp.sp);
        }
        yield;
      }
    }
    d.canopy = new Float32Array(out);
    d.canopyRes = 64;
  },

  _dirty(near, far, canopy) {
    if (near) this._near.t = -1;
    if (far) this._far.t = -1;
    if (canopy) this._acc.canopyDirty = true;
  },

  // ----------------------------------------------------------------------------------------------
  // per frame
  // ----------------------------------------------------------------------------------------------
  update(dt) {
    if (!this._camPos) return;
    this._t += dt || 0;
    if (!this.root && !this._ensureRender()) return;
    if (!this.ready) {
      if (!atlasReady()) return;
      this.ready = true;
      try {
        this.imp = bakeImpostors();
      } catch (e) {
        this.imp = null;
      }
      if (this.imp) this.farCards = new FarCards(this.root, this.imp.texture);
      this._fades();
      this._dirty(true, true, true);
    }
    const t0 = performance.now();
    const lp = this._lastCam || (this._lastCam = new THREE.Vector3(1e9, 0, 1e9));
    this._readCam();
    const cx = this._camPos.x, cz = this._camPos.z;
    // camera cut / teleport: settle every layer this frame (no half-built far set on screen)
    const jump = lp.distanceToSquared(this._camPos) > 60 * 60;
    lp.copy(this._camPos);
    if (jump && this._farGen) this._farGen = null;
    const n = this._near;
    if (n.t < 0 || Math.hypot(cx - n.x, cz - n.z, this._camPos.y - (n.y || 0)) > MARGIN * 0.7 || this._t - n.t > 4) {
      n.y = this._camPos.y;
      n.x = cx;
      n.z = cz;
      n.t = this._t;
      this._rebuildNear(cx, cz);
    }
    const f = this._far;
    if (this._farGen) {
      const ts = performance.now();
      try {
        while (performance.now() - ts < 1.2) {
          if (this._farGen.next().done) {
            this._farGen = null;
            break;
          }
        }
      } catch (e) {
        this._farGen = null;
      }
    } else if (this.farCards && (f.t < 0 || (Math.hypot(cx - f.x, cz - f.z) > 40 && this._t - f.t > 0.4) || this._t - f.t > 20)) {
      f.x = cx;
      f.z = cz;
      f.t = this._t;
      this._farGen = this._rebuildFar(cx, cz);
      if (jump) {
        try {
          while (!this._farGen.next().done);
        } catch (e) {
          /* keep the previous set */
        }
        this._farGen = null;
      }
    }
    const a = this._acc;
    a.canopy += dt || 0;
    const cm = this._canPos || (this._canPos = { x: 1e9, y: 0, z: 1e9 });
    if (Math.hypot(cx - cm.x, cz - cm.z, this._camPos.y - cm.y) > 120) a.canopyDirty = true;
    if (a.canopyDirty && (a.canopy > 0.8 || jump)) {
      cm.x = cx;
      cm.y = this._camPos.y;
      cm.z = cz;
      a.canopy = 0;
      a.canopyDirty = false;
      this._rebuildCanopy();
    }
    const g = this.grass;
    if (g) {
      let R = this.D.grass;
      const above = this._camPos.y - (G.world && G.world.approxHeightAt ? G.world.approxHeightAt(cx, cz) : 0);
      if (above > R * 0.7) R = 0;
      // burns arrive in bursts while a fire moves: at most ~5 grass rebuilds a second for them
      if (Math.hypot(cx - g.cx, cz - g.cz) > 3 || g.R !== R || (g.dirty && this._t - (g.builtT || 0) > 0.2)) {
        g.dirty = false;
        g.builtT = this._t;
        g.rebuild(cx, cz, R, this.D.grassDensity * this.density);
      }
    }
    a.ix += dt || 0;
    if (a.ix > 0.25) {
      a.ix = 0;
      this._updateInteractions();
    }
    a.rustle += dt || 0;
    if (a.rustle > 0.12) {
      this._rustle(a.rustle);
      a.rustle = 0;
    }
    a.slow += dt || 0;
    if (a.slow > 2) {
      a.slow = 0;
      this._slow();
    }
    this.stat.ms = this.stat.ms * 0.95 + (performance.now() - t0) * 0.05;
  },

  lateUpdate() {
    if (this.root) this._readCam();
  },

  fixedUpdate(dt) {
    if (!this._camPos) return;
    try {
      this._sweepVehicles(dt || 1 / 60);
    } catch (e) {
      /* never break the tick */
    }
    const c = this._col;
    c.t += dt || 0;
    if (c.t > 0.2) {
      c.t = 0;
      this._updateColliders();
    }
  },

  _readCam() {
    const cam = G.renderer && G.renderer.camera;
    if (!cam) return;
    if (cam.parent && cam.parent.type !== 'Scene') cam.getWorldPosition(this._camPos);
    else this._camPos.copy(cam.position);
    U_CAM.value.copy(this._camPos);
  },

  // ----------------------------------------------------------------------------------------------
  // instance rebuilds
  // ----------------------------------------------------------------------------------------------
  _rebuildNear(cx, cz) {
    if (!this.root) return;
    for (const p of this.pools.values()) p.begin();
    const D = this.D;
    const nearMax = D.near + MARGIN, midMin = D.near - D.nearBand - MARGIN, midMax = D.mid + MARGIN;
    const dens = this.density;
    let maxPlant = D.rock + MARGIN;
    for (const sp of SPECIES) if (sp.kind !== 'tree') maxPlant = Math.max(maxPlant, (sp.fade || 0) * D.k + MARGIN);
    this.stat.near = this.stat.mid = this.stat.plants = 0;
    for (const d of this.datas) {
      const bx = Math.max(d.x0 - cx, 0, cx - d.x0 - CHUNK), bz = Math.max(d.z0 - cz, 0, cz - d.z0 - CHUNK);
      const bd = Math.hypot(bx, bz);
      if (d.trees && bd < midMax) this._emitTrees(d, cx, cz, nearMax, midMin, midMax, dens);
      if (d.plants && bd < maxPlant) this._emitPlants(d, cx, cz, maxPlant, dens);
    }
    for (const p of this.pools.values()) p.end();
  },

  _emitTrees(d, cx, cz, nearMax, midMin, midMax, dens) {
    const cy = this._camPos.y;
    const t = d.trees, A = t.data, F = d.tflags;
    const nearMax2 = nearMax * nearMax, midMin2 = Math.max(0, midMin) * Math.max(0, midMin), midMax2 = midMax * midMax;
    for (let c = 0; c < 64; c++) {
      const a = t.cell[c], b = t.cell[c + 1];
      if (a === b) continue;
      const x0 = d.x0 + (c & 7) * 32, z0 = d.z0 + (c >> 3) * 32;
      const bx = Math.max(x0 - cx, 0, cx - x0 - 32), bz = Math.max(z0 - cz, 0, cz - z0 - 32);
      if (bx * bx + bz * bz > midMax2) continue;
      for (let i = a; i < b; i++) {
        const o = i * STRIDE;
        const x = A[o], z = A[o + 2];
        const dx = x - cx, dz = z - cz, dy = A[o + 1] - cy, d2 = dx * dx + dz * dz + dy * dy;
        if (d2 > midMax2) continue;
        if (A[o + 7] >= dens) continue;
        const fl = F[i];
        if (fl & F_GONE) continue;
        let si = A[o + 5] >> 3, v = A[o + 5] & 7;
        const tint = A[o + 6];
        let r = 0.92 + tint * 0.16, g = 0.94 + tint * 0.12, bl = 0.95 + tint * 0.1;
        if (fl & F_BROKEN) {
          si = S_STUMP;
          v = 0;
        } else if (fl & F_BURNT) {
          si = S_DEAD;
          v = i & 1;
          r = 0.2;
          g = 0.18;
          bl = 0.17;
        } else if (si === S_FRUIT && fl & F_PICKED) v = 1;
        const y = A[o + 1], yaw = A[o + 3], s = A[o + 4];
        if (d2 < nearMax2) {
          this._pool(0, si, v).add(x, y, z, yaw, s, s, s, r, g, bl);
          this.stat.near++;
        }
        if (d2 > midMin2) {
          this._pool(1, si, 0).add(x, y, z, yaw, s, s, s, r, g, bl);
          this.stat.mid++;
        }
      }
    }
  },

  _emitPlants(d, cx, cz, maxR, dens) {
    const cy = this._camPos.y;
    const t = d.plants, A = t.data, F = d.pflags, D = this.D;
    const max2 = maxR * maxR;
    const rockN = D.rock + MARGIN, rockN2 = rockN * rockN, rockM = Math.max(0, D.rock - 6 - MARGIN), rockM2 = rockM * rockM;
    for (let c = 0; c < 64; c++) {
      const a = t.cell[c], b = t.cell[c + 1];
      if (a === b) continue;
      const x0 = d.x0 + (c & 7) * 32, z0 = d.z0 + (c >> 3) * 32;
      const bx = Math.max(x0 - cx, 0, cx - x0 - 32), bz = Math.max(z0 - cz, 0, cz - z0 - 32);
      if (bx * bx + bz * bz > max2) continue;
      for (let i = a; i < b; i++) {
        const o = i * STRIDE;
        const x = A[o], z = A[o + 2];
        const dx = x - cx, dz = z - cz, dy = A[o + 1] - cy, d2 = dx * dx + dz * dz + dy * dy;
        if (d2 > max2) continue;
        if (F[i] & F_GONE) continue;
        if (A[o + 7] >= dens) continue;
        const code = A[o + 5];
        const si = code >> 3;
        const sp = SPECIES[si];
        const f = (sp.fade || 80) * D.k + MARGIN;
        if (d2 > f * f) continue;
        const s = A[o + 4], tint = A[o + 6];
        const k = 0.9 + tint * 0.2;
        if (sp.kind === 'rock') {
          const h1 = rnd(i, d.key, 61), h2 = rnd(i, d.key, 62);
          const sx = s * (0.8 + h1 * 0.45), sy = s * (0.55 + h2 * 0.5), sz = s * (0.8 + (1 - h1) * 0.4);
          if (d2 < rockN2) this._pool(3, si, 0).add(x, A[o + 1], z, A[o + 3], sx, sy, sz, k, k, k);
          if (d2 > rockM2) this._pool(4, si, 0).add(x, A[o + 1], z, A[o + 3], sx, sy, sz, k, k, k);
        } else if (sp.vshift) this._pool(2, si, 0).add(x, A[o + 1], z, A[o + 3], s, s, s, k + (code & 7 ? 8 : 0), k * (0.97 + tint * 0.06), k);
        else this._pool(2, si, code & 7).add(x, A[o + 1], z, A[o + 3], s, s, s, k, k * (0.97 + tint * 0.06), k);
        this.stat.plants++;
      }
    }
  },

  /** far impostor cards — a generator driven from update() with a ~1 ms budget per frame */
  *_rebuildFar(cx, cz) {
    const FC = this.farCards;
    const cy = this._camPos.y;
    if (!FC || !this.imp) return;
    let t0 = performance.now();
    this.stat.farMs = 0;
    const D = this.D;
    const inner = D.mid - D.midBand - MARGIN * 2, outer = D.far + MARGIN * 3;
    const in2 = Math.max(0, inner) * Math.max(0, inner), out2 = outer * outer;
    const t0r = D.mid + 80, t1r = D.far, thin = 0.55;
    const cells = this.imp.cells;
    const dens = this.density;
    FC.begin();
    let work = 0;
    for (const d of Array.from(this.datas)) {
      const t = d.trees;
      if (!t || !d.tflags) continue;
      if (work > 0) {
        this.stat.farMs += performance.now() - t0;
        yield;
        t0 = performance.now();
        work = 0;
      }
      const bx = Math.max(d.x0 - cx, 0, cx - d.x0 - CHUNK), bz = Math.max(d.z0 - cz, 0, cz - d.z0 - CHUNK);
      if (bx * bx + bz * bz > out2) continue;
      const A = t.data, F = d.tflags;
      work++;
      for (let c = 0; c < 64; c++) {
        const a = t.cell[c], b = t.cell[c + 1];
        if (a === b) continue;
        const x0 = d.x0 + (c & 7) * 32, z0 = d.z0 + (c >> 3) * 32;
        const ex = Math.max(x0 - cx, 0, cx - x0 - 32), ez = Math.max(z0 - cz, 0, cz - z0 - 32);
        const cd2 = ex * ex + ez * ez;
        if (cd2 > out2) continue;
        // thinning upper bound for this cell (closest distance)
        const keepMax = 1 - clamp01((Math.sqrt(cd2) - MARGIN * 3 - t0r) / (t1r - t0r)) * thin + 0.08;
        for (let i = a; i < b; i++) {
          const o = i * STRIDE;
          const rank = A[o + 7];
          if (rank >= dens || rank > keepMax) continue;
          const x = A[o], z = A[o + 2];
          const dx = x - cx, dz = z - cz, dy = A[o + 1] - cy, d2 = dx * dx + dz * dz + dy * dy;
          if (d2 < in2 || d2 > out2) continue;
          const fl = F[i];
          if (fl & (F_GONE | F_BROKEN)) continue;
          let code = A[o + 5];
          let br = 0.9 + A[o + 6] * 0.22;
          if (fl & F_BURNT) {
            code = S_DEAD * 8;
            br = 0.25;
          } else if (fl & F_PICKED && code >> 3 === S_FRUIT) code = S_FRUIT * 8 + 1;
          const im = cells.get(code) || cells.get(code & ~7);
          if (!im) continue;
          FC.add(x, A[o + 1] - 0.15, z, im.S * A[o + 4], im.cell, rank, br);
        }
      }
    }
    FC.end();
    this.stat.far = FC.n;
    this.stat.farMs += performance.now() - t0;
  },

  _rebuildCanopy() {
    const P = this.canopy;
    if (!P) return;
    P.begin();
    const cam = this._camPos;
    const minD = Math.max(0, this.D.far - this.D.farBand - 200);
    for (const d of this.density > 0.05 ? this.datas : []) {
      const C = d.canopy;
      if (!C || !C.length) continue;
      if (Math.hypot(Math.hypot(d.x0 + 128 - cam.x, d.z0 + 128 - cam.z) + 182, cam.y - C[1]) < minD) continue;
      for (let i = 0; i < C.length; i += 6) {
        canopyColor(C[i + 5], _rgb);
        const k = 0.85 + rnd(C[i] | 0, C[i + 2] | 0, 41) * 0.3;
        const w = C[i + 3] * 0.5;
        const h = Math.max(5, C[i + 4]);
        P.add(C[i], C[i + 1] - 1.5, C[i + 2], rnd(C[i] | 0, C[i + 2] | 0, 42) * 6.28, w, h, w * (0.85 + rnd(C[i] | 0, C[i + 2] | 0, 43) * 0.3), _rgb[0] * k, _rgb[1] * k, _rgb[2] * k);
      }
    }
    P.end();
    this.stat.canopy = P.n;
  },

  // ----------------------------------------------------------------------------------------------
  // record queries
  // ----------------------------------------------------------------------------------------------
  /** visit tree (plant=false) or plant records within r of (x, z): fn(d, i, dist2) → true stops */
  _visit(x, z, r, plant, fn) {
    const r2 = r * r;
    for (const d of this.datas) {
      const t = plant ? d.plants : d.trees;
      if (!t) continue;
      if (x + r < d.x0 || x - r > d.x0 + CHUNK || z + r < d.z0 || z - r > d.z0 + CHUNK) continue;
      const i0 = Math.max(0, Math.floor((x - r - d.x0) / 32)), i1 = Math.min(7, Math.floor((x + r - d.x0) / 32));
      const j0 = Math.max(0, Math.floor((z - r - d.z0) / 32)), j1 = Math.min(7, Math.floor((z + r - d.z0) / 32));
      const A = t.data;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const c = j * 8 + i;
          for (let k = t.cell[c]; k < t.cell[c + 1]; k++) {
            const o = k * STRIDE;
            const dx = A[o] - x, dz = A[o + 2] - z, d2 = dx * dx + dz * dz;
            if (d2 <= r2 && fn(d, k, d2)) return true;
          }
        }
      }
    }
    return false;
  },

  _species(d, i, plant) {
    const t = plant ? d.plants : d.trees;
    const fl = plant ? d.pflags[i] : d.tflags[i];
    if (!plant && fl & F_BROKEN) return SP.stump;
    if (!plant && fl & F_BURNT) return SP.dead;
    return SPECIES[t.data[i * STRIDE + 5] >> 3];
  },

  /**
   * treesNear(pos, r, out?) → out: [{x, y, z, species, jp, radius, height, scale, burnt, broken,
   * key}] for every tree (incl. stumps) within r (chunks at LOD ≤ 1). Entries are pooled.
   */
  treesNear(pos, r, out) {
    out = out || [];
    let n = 0;
    if (!pos) {
      out.length = 0;
      return out;
    }
    const pool = this._tnPool || (this._tnPool = []);
    const dens = this.density;
    this._visit(pos.x, pos.z, r || 10, false, (d, i) => {
      const o = i * STRIDE, A = d.trees.data;
      if (A[o + 7] >= dens || d.tflags[i] & F_GONE) return false;
      const sp = this._species(d, i, false);
      const s = A[o + 4];
      let e = out[n];
      if (!e || !e.__veg) {
        e = pool[n] || (pool[n] = { __veg: true });
        out[n] = e;
      }
      e.x = A[o];
      e.y = A[o + 1];
      e.z = A[o + 2];
      e.species = sp.id;
      e.jp = sp.jp;
      e.radius = sp.col ? sp.col.r * s : 0;
      e.height = sp.h * s;
      e.scale = s;
      e.burnt = !!(d.tflags[i] & F_BURNT);
      e.broken = !!(d.tflags[i] & F_BROKEN);
      e.key = d.key * 65536 + i;
      n++;
      return n >= 4096;
    });
    out.length = n;
    return out;
  },

  /** densityAt(x, z) → 0..1 natural tree cover (deterministic, works for unloaded areas) */
  densityAt(x, z) {
    try {
      return natDensity(x, z);
    } catch (e) {
      return 0;
    }
  },

  /** fuelAt(x, z) → 0..1 flammable material at a point (trees, plants, grass; burnt = 0) */
  fuelAt(x, z) {
    let f = 0;
    let loaded = false;
    this._visit(x, z, 7, false, (d, i, d2) => {
      loaded = true;
      if (d.tflags[i] & (F_BURNT | F_GONE | F_BROKEN)) return false;
      const sp = SPECIES[d.trees.data[i * STRIDE + 5] >> 3];
      f += sp.fuel * 0.3 * (1 - Math.sqrt(d2) / 7);
      return false;
    });
    this._visit(x, z, 2.5, true, (d, i) => {
      loaded = true;
      if (d.pflags[i] & F_GONE) return false;
      f += SPECIES[d.plants.data[i * STRIDE + 5] >> 3].fuel * 0.15;
      return false;
    });
    if (this.burnGrid.at(x, z)) return clamp01(f * 0.1);
    let g = 0;
    if (this.grass) {
      const v = this.grass.cellValue(Math.floor(x / 2), Math.floor(z / 2));
      g = ((v & 255) / 255) * (0.35 + ((v >> 8) / 255) * 0.3);
    }
    if (!loaded) f += this.densityAt(x, z) * 0.6;
    return clamp01(f + g);
  },

  /** burntAt(x, z) → true when the ground there has burnt this session (2 m cells) */
  burntAt(x, z) {
    return this.burnGrid.at(x, z);
  },

  /**
   * burnAt(pos, r, opts?) → number of trees / plants affected: trees turn into blackened snags,
   * plants and grass inside r are removed, the ground is recorded as burnt (burntAt) and a scorch
   * decal marks it. Persists for the session. opts: {decal: false} no scorch decal (callers that
   * draw their own char, e.g. G.fire), {trees: false} leave the trees standing, {keep: Set of
   * treesNear() keys} trees to spare (still burning).
   */
  burnAt(pos, r = 4, opts) {
    if (!pos) return 0;
    r = Math.max(0.5, Math.min(60, +r || 4));
    let n = 0;
    const keep = opts && opts.keep && typeof opts.keep.has === 'function' && opts.keep.size ? opts.keep : null;
    if (!opts || opts.trees !== false) this._visit(pos.x, pos.z, r, false, (d, i) => {
      const fl = d.tflags[i];
      if (fl & (F_BURNT | F_GONE)) return false;
      const sp = SPECIES[d.trees.data[i * STRIDE + 5] >> 3];
      if (sp.fuel < 0.2 || sp.id === 'stump') return false;
      if (keep && keep.has(d.key * 65536 + i)) return false;
      this._setFlag(d, i, false, F_BURNT);
      this._dropCollider(d, i);
      n++;
      return false;
    });
    this._visit(pos.x, pos.z, r, true, (d, i) => {
      if (d.pflags[i] & F_GONE) return false;
      const sp = SPECIES[d.plants.data[i * STRIDE + 5] >> 3];
      if (sp.fuel <= 0.05) return false;
      this._setFlag(d, i, true, F_GONE);
      n++;
      return false;
    });
    const marked = this.burnGrid.mark(pos.x, pos.z, r * 0.9);
    if (this.grass && marked) this.grass.dirty = true;
    if (n) this._dirty(true, true, false);
    if (!opts || opts.decal !== false) try {
      if (G.decals && G.decals.add) G.decals.add('scorch', new THREE.Vector3(pos.x, G.world.heightAt(pos.x, pos.z) + 0.05, pos.z), new THREE.Vector3(0, 1, 0), Math.min(12, r * 1.6));
    } catch (e) {
      /* optional */
    }
    if (n && G.events && G.events.emit) G.events.emit('vegetation:burn', { pos, radius: r, count: n });
    return n;
  },

  /** breakAt(pos, r, info?) → number of breakable trees felled within r (explosions, scripts) */
  breakAt(pos, r = 3, info) {
    if (!pos) return 0;
    const list = [];
    this._visit(pos.x, pos.z, r, false, (d, i) => {
      const sp = this._species(d, i, false);
      if (brkOf(sp, d.trees.data[i * STRIDE + 4]) < 1e9 && !(d.tflags[i] & (F_BROKEN | F_GONE))) list.push(d, i);
      return list.length >= 24;
    });
    for (let k = 0; k < list.length; k += 2) {
      const d = list[k], i = list[k + 1];
      const o = i * STRIDE;
      _v.set(d.trees.data[o] - pos.x, 0, d.trees.data[o + 2] - pos.z);
      if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
      this._fell(d, i, _v.normalize(), info || { type: 'explosion', pos });
    }
    return list.length / 2;
  },

  // ----------------------------------------------------------------------------------------------
  // physics: colliders, breaking, falling trees
  // ----------------------------------------------------------------------------------------------
  _anchor(out) {
    const p = G.player && G.player.pos;
    if (p && Number.isFinite(p.x)) return out.set(p.x, p.y, p.z);
    return out.copy(this._camPos);
  },

  _updateColliders() {
    const P = G.physics;
    if (!P || !P.RAPIER || !P.addStatic) return;
    const a = this._anchor(_v);
    const R = this.D.col;
    const want = this._want;
    want.clear();
    let budget = 96;
    const dens = this.density;
    this._visit(a.x, a.z, R, false, (d, i) => {
      if (d.trees.data[i * STRIDE + 7] >= dens || d.tflags[i] & F_GONE) return false;
      const sp = this._species(d, i, false);
      if (!sp.col) return false;
      const key = d.key * 65536 + i;
      want.add(key);
      if (!this.colliders.has(key) && budget > 0) {
        budget--;
        this._addCollider(d, i, sp, key);
      }
      return false;
    });
    this._visit(a.x, a.z, Math.min(R, 50), true, (d, i) => {
      const sp = SPECIES[d.plants.data[i * STRIDE + 5] >> 3];
      if (!sp.col || d.pflags[i] & F_GONE) return false;
      const key = -(d.key * 65536 + i) - 1;
      want.add(key);
      if (!this.colliders.has(key) && budget > 0) {
        budget--;
        this._addRockCollider(d, i, sp, key);
      }
      return false;
    });
    for (const [key, c] of this.colliders) {
      if (!want.has(key)) {
        this._removeCollider(c);
        this.colliders.delete(key);
      }
    }
  },

  _addCollider(d, i, sp, key) {
    const P = G.physics;
    const o = i * STRIDE, A = d.trees.data;
    const s = A[o + 4];
    const hh = Math.max(0.25, sp.col.h * s * 0.5), r = Math.max(0.08, sp.col.r * s);
    try {
      const ent = new TreeEnt(d, i, sp);
      const col = P.addStatic(P.RAPIER.ColliderDesc.cylinder(hh, r), { pos: { x: A[o], y: A[o + 1] + hh - 0.05, z: A[o + 2] }, entity: ent });
      this.colliders.set(key, { col, ent, d, i, r, hh });
    } catch (e) {
      /* physics not ready */
    }
  },

  _addRockCollider(d, i, sp, key) {
    const P = G.physics;
    const o = i * STRIDE, A = d.plants.data;
    const s = A[o + 4];
    const r = Math.max(0.2, sp.col.r * s);
    try {
      const col = P.addStatic(P.RAPIER.ColliderDesc.ball(r), { pos: { x: A[o], y: A[o + 1] + r * 0.35, z: A[o + 2] } });
      this.colliders.set(key, { col, ent: null, d, i, r, hh: r });
    } catch (e) {
      /* physics not ready */
    }
  },

  _removeCollider(c) {
    try {
      if (c.col && G.physics && G.physics.remove) G.physics.remove(c.col);
    } catch (e) {
      /* already gone */
    }
    if (c.ent) c.ent.alive = false;
  },

  _dropCollider(d, i) {
    const key = d.key * 65536 + i;
    const c = this.colliders.get(key);
    if (c) {
      this._removeCollider(c);
      this.colliders.delete(key);
    }
  },

  _dropColliders(d) {
    if (!this.colliders) return;
    for (const [key, c] of this.colliders) {
      if (c.d === d) {
        this._removeCollider(c);
        this.colliders.delete(key);
      }
    }
  },

  /**
   * Predictive breakaway (fixed tick, before the physics step): breakable trees in the swept box
   * of a fast vehicle with enough momentum are felled before the chassis would stop dead against
   * their static collider, so the vehicle ploughs through.
   */
  _sweepVehicles(dt) {
    const V = G.vehicles;
    if (!V || !V.list || !V.list.length || !this.colliders || !this.colliders.size) return;
    const S = this._sw || (this._sw = { v: null, c: 1, s: 0, w: 1, reach: 1, J: 0, hit: [], fn: null });
    if (!S.fn) {
      S.fn = (d, i) => {
        if (d.tflags[i] & (F_BROKEN | F_GONE)) return false;
        const sp = this._species(d, i, false);
        if (!sp.col) return false;
        const o = i * STRIDE, A = d.trees.data;
        const dx = A[o] - S.v.pos.x, dz = A[o + 2] - S.v.pos.z;
        const lx = dx * S.c - dz * S.s, lz = (dx * S.s + dz * S.c) * S.dir;
        const r = sp.col.r * A[o + 4];
        if (lz < 0 || lz > S.reach || Math.abs(lx) > S.w + r) return false;
        if (S.J > brkOf(sp, A[o + 4])) S.hit.push(d, i);
        return false;
      };
    }
    for (let k = 0; k < V.list.length; k++) {
      const v = V.list[k];
      if (!v || !v.body || !v.pos || (v.mode && v.mode !== 'physics') || v.wrecked) continue;
      const spd = Math.abs(v.speed || 0);
      if (!(spd > 4) || spd > 160) continue;
      const dims = v.def && v.def.dims;
      const len = (dims && dims.length) || 4.5, wid = (dims && dims.width) || 1.9;
      const yaw = Number.isFinite(v.yaw) ? v.yaw : 0;
      S.v = v;
      S.c = Math.cos(yaw);
      S.s = Math.sin(yaw);
      S.dir = (v.speed || 0) >= 0 ? 1 : -1;
      S.w = wid * 0.5 + 0.15;
      S.reach = len * 0.5 + Math.min(spd * dt * 3 + 0.6, 10);
      S.J = (((v.def && v.def.mass) || 1400) * spd) / 1000;
      S.hit.length = 0;
      const fx = S.s * S.dir, fz = S.c * S.dir;
      this._visit(v.pos.x + fx * S.reach * 0.5, v.pos.z + fz * S.reach * 0.5, S.reach * 0.5 + S.w + 1, false, S.fn);
      for (let h = 0; h < S.hit.length; h += 2) {
        _v.set(fx, 0, fz);
        this._fell(S.hit[h], S.hit[h + 1], _v, { type: 'collision', vehicle: v, instigator: v.driver, impulse: S.J }, spd * 0.85);
      }
    }
  },

  _treeAt(x, z, r, breakableOnly) {
    let best = null, bi = -1, bd = Infinity;
    this._visit(x, z, r, false, (d, i, d2) => {
      if (d.tflags[i] & (F_GONE | F_BROKEN)) return false;
      const sp = this._species(d, i, false);
      if (!sp.col || (breakableOnly && !(brkOf(sp, d.trees.data[i * STRIDE + 4]) < 1e9))) return false;
      if (d2 < bd) {
        bd = d2;
        best = d;
        bi = i;
      }
      return false;
    });
    return best ? { d: best, i: bi, dist: Math.sqrt(bd) } : null;
  },

  _onVehicleHit(e) {
    if (!e || !this.colliders) return;
    const v = e.vehicle;
    const pt = e.point || (v && v.pos);
    if (!pt) return;
    let hit = null;
    if (e.other && e.other.veg && e.other.d) hit = { d: e.other.d, i: e.other.i };
    else hit = this._treeAt(pt.x, pt.z, 2.2, false);
    if (!hit || !hit.d.trees) return;
    const mass = (v && (v.mass || (v.def && v.def.mass))) || 1400;
    const J = (mass * (e.dv || 0)) / 1000;
    const sp = this._species(hit.d, hit.i, false);
    const o = hit.i * STRIDE;
    if (J > brkOf(sp, hit.d.trees.data[o + 4])) {
      const vel = v && (v.velocity || (v.body && v.body.linvel && v.body.linvel()));
      if (vel && Math.hypot(vel.x, vel.z) > 0.5) _v.set(vel.x, 0, vel.z).normalize();
      else _v.set(hit.d.trees.data[o] - pt.x, 0, hit.d.trees.data[o + 2] - pt.z).normalize();
      this._fell(hit.d, hit.i, _v, { type: 'collision', instigator: v && v.driver, vehicle: v, impulse: J });
    } else if (J > 4) this._shake(hit.d, hit.i, Math.min(1, J / 20));
  },

  _onExplosion(e) {
    if (!e || !e.pos) return;
    const r = Math.max(1, e.radius || 4);
    this.breakAt(e.pos, r * 0.6, { type: 'explosion', pos: e.pos, instigator: e.instigator });
    this._visit(e.pos.x, e.pos.z, r, false, (d, i) => {
      this._shake(d, i, 0.8);
      return false;
    });
  },

  _damageTree(ent, amount, info) {
    if (!ent || !ent.d || !ent.d.trees) return;
    const sp = this._species(ent.d, ent.i, false);
    ent.dmg += +amount || 0;
    if (info && info.type === 'fire') {
      this.burnAt(ent.pos, 2);
      return;
    }
    if (ent.dmg > brkOf(sp, ent.d.trees.data[ent.i * STRIDE + 4]) * 6) {
      const o = ent.i * STRIDE;
      const src = (info && (info.pos || info.point)) || this._camPos;
      _v.set(ent.d.trees.data[o] - src.x, 0, ent.d.trees.data[o + 2] - src.z);
      if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
      this._fell(ent.d, ent.i, _v.normalize(), info || { type: 'bullet' });
    } else if (amount > 5) this._shake(ent.d, ent.i, 0.3);
  },

  /** leaves burst + sound (+ coconuts from palms) */
  _shake(d, i, k) {
    const o = i * STRIDE, A = d.trees.data;
    const sp = this._species(d, i, false);
    const h = sp.h * A[o + 4];
    _v.set(A[o], A[o + 1] + h * 0.7, A[o + 2]);
    try {
      if (G.particles && G.particles.emit && sp.id !== 'dead' && sp.id !== 'cactus' && sp.id !== 'stump') G.particles.emit('leaf', _v, { count: Math.round(4 + k * 10), color: sp.id === 'sakura' ? 0xf2b8c6 : sp.id === 'maple' ? 0xc8452a : 0x5a8a3a });
      if (G.audio && G.audio.play) G.audio.play('footstep_grass', { pos: _v, volume: 0.4 + k * 0.4, pitch: 0.7 });
    } catch (e) {
      /* optional */
    }
    if (sp.index === S_PALM && k > 0.3) this._dropCoconuts(d, i, k > 0.7 ? 2 : 1);
  },

  _fell(d, i, dir, info, push = 0) {
    if (!d.trees || d.tflags[i] & (F_BROKEN | F_GONE)) return;
    const A = d.trees.data, o = i * STRIDE;
    const code = A[o + 5];
    const si = d.tflags[i] & F_BURNT ? S_DEAD : code >> 3;
    const v = d.tflags[i] & F_BURNT ? 0 : code & 7;
    const sp = SPECIES[si];
    const x = A[o], y = A[o + 1], z = A[o + 2], s = A[o + 4], yaw = A[o + 3];
    this._setFlag(d, i, false, F_BROKEN);
    this._dropCollider(d, i);
    const pos = new THREE.Vector3(x, y + 0.6, z);
    const ent = { type: 'prop', kind: sp.id, material: 'wood', name: sp.jp, pos, radius: sp.h * s * 0.5, alive: true, veg: true };
    try {
      if (G.destruction && G.destruction.break) G.destruction.break(ent, info);
      else if (G.events && G.events.emit) G.events.emit('prop:break', { prop: ent, kind: 'wood', pos, info });
    } catch (e) {
      /* listeners */
    }
    try {
      if (G.particles && G.particles.emit) G.particles.emit('debris', pos, { count: 8, scale: 0.6 });
      if (G.audio && G.audio.play) G.audio.play('crash_small', { pos, volume: 0.8, pitch: 0.8 });
    } catch (e) {
      /* optional */
    }
    this._spawnLog(sp, si, v, x, y, z, yaw, s, dir, ent, push);
  },

  _spawnLog(sp, si, v, x, y, z, yaw, s, dir, ent, push = 0) {
    const P = G.physics;
    if (!P || !P.addBody || !P.RAPIER || !this.root) return;
    while (this.falling.length >= 12) this._removeLog(this.falling[0]);
    try {
      const mesh = new THREE.Mesh(geometry(si, v, 0), this.mFall.mat);
      mesh.customDepthMaterial = this.mFall.depth;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.scale.setScalar(s);
      mesh.position.set(x, y + 0.6, z);
      mesh.quaternion.setFromAxisAngle(_v.set(0, 1, 0), yaw);
      mesh.frustumCulled = false;
      this.root.add(mesh);
      const hh = Math.max(0.4, sp.h * s * 0.42), r = Math.max(0.1, (sp.col ? sp.col.r : 0.2) * s);
      const desc = P.RAPIER.ColliderDesc.cylinder(hh, r).setTranslation(0, hh, 0);
      const mass = Math.max(30, 140 * s * sp.h * r);
      _q.setFromAxisAngle(_v.set(0, 1, 0), yaw);
      const body = P.addBody({ type: 'dynamic', pos: { x, y: y + 0.6, z }, rot: { x: _q.x, y: _q.y, z: _q.z, w: _q.w }, colliders: [desc], mass, linearDamping: 0.2, angularDamping: 0.6, canSleep: true, entity: ent });
      if (body) {
        const lv = Math.max(1.5, push), av = 1.1 + push * 0.15;
        if (body.setAngvel) body.setAngvel({ x: dir.z * av, y: 0, z: -dir.x * av }, true);
        if (body.setLinvel) body.setLinvel({ x: dir.x * lv, y: 0.4, z: dir.z * lv }, true);
        if (P.bind) P.bind(body, mesh, { interpolate: true });
        ent.body = body;
      }
      this.falling.push({ mesh, body, t: this._t, ent });
    } catch (e) {
      /* physics not ready: the tree just disappears (stump stays) */
    }
  },

  _removeLog(L) {
    const k = this.falling.indexOf(L);
    if (k >= 0) this.falling.splice(k, 1);
    try {
      if (L.body && G.physics) {
        if (G.physics.unbind) G.physics.unbind(L.body);
        G.physics.remove(L.body);
      }
    } catch (e) {
      /* gone */
    }
    if (L.mesh && L.mesh.parent) L.mesh.parent.remove(L.mesh);
    if (L.ent) L.ent.alive = false;
  },

  // ----------------------------------------------------------------------------------------------
  // coconuts, harvest, rustle
  // ----------------------------------------------------------------------------------------------
  _dropCoconuts(d, i, n) {
    const A = d.trees.data, o = i * STRIDE;
    const k = posKey(A[o], A[o + 2], false);
    const last = this.picked.get(k);
    if (last !== undefined && this._t - last < 90) return;
    this.picked.set(k, this._t);
    const P = G.physics;
    if (!P || !P.addBody || !P.RAPIER || !this.root) return;
    const h = SPECIES[S_PALM].h * A[o + 4] * 0.88;
    for (let j = 0; j < n; j++) {
      while (this.nuts.length >= 12) this._removeNut(this.nuts[0]);
      try {
        if (!this._nutGeo) {
          this._nutGeo = new THREE.SphereGeometry(0.13, 10, 8);
          this._nutGeo.scale(1, 1.12, 1);
          this._nutMat = new THREE.MeshStandardMaterial({ color: 0x5b3a1e, roughness: 0.8 });
        }
        const mesh = new THREE.Mesh(this._nutGeo, this._nutMat);
        mesh.castShadow = true;
        const a = rnd(i, j + (this._t * 10) | 0, 71) * 6.28;
        const pos = new THREE.Vector3(A[o] + Math.cos(a) * 0.6, A[o + 1] + h, A[o + 2] + Math.sin(a) * 0.6);
        mesh.position.copy(pos);
        this.root.add(mesh);
        const nut = { mesh, body: null, t: this._t, ent: null };
        const ent = {
          type: 'prop',
          kind: 'coconut',
          name: 'ココナッツ',
          pos,
          radius: 0.2,
          alive: true,
          carryable: true,
          mass: 1.2,
          getInteractions: () => [{ id: 'veg:coconut', label: 'ココナッツを拾う', icon: 'hand', priority: 6, hold: 0, enabled: true, range: 2.2, action: () => this._pickNut(nut) }],
        };
        nut.ent = ent;
        const body = P.addBody({ type: 'dynamic', pos: { x: pos.x, y: pos.y, z: pos.z }, colliders: [P.RAPIER.ColliderDesc.ball(0.13)], mass: 1.2, linearDamping: 0.2, angularDamping: 0.4, canSleep: true, entity: ent });
        nut.body = body;
        ent.body = body;
        if (body && body.setLinvel) body.setLinvel({ x: Math.cos(a) * 0.8, y: 0, z: Math.sin(a) * 0.8 }, true);
        if (body && P.bind) P.bind(body, mesh, { interpolate: true });
        if (G.entities && G.entities.add) G.entities.add(ent);
        this.nuts.push(nut);
      } catch (e) {
        /* optional */
      }
    }
  },

  _pickNut(nut) {
    try {
      if (G.inventory && G.inventory.give) G.inventory.give('coconut', 1);
      if (G.audio && G.audio.play) G.audio.play('pickup', { volume: 0.6 });
    } catch (e) {
      /* optional */
    }
    this._removeNut(nut);
  },

  _removeNut(nut) {
    const k = this.nuts.indexOf(nut);
    if (k >= 0) this.nuts.splice(k, 1);
    try {
      if (nut.body && G.physics) {
        if (G.physics.unbind) G.physics.unbind(nut.body);
        G.physics.remove(nut.body);
      }
      if (nut.ent) {
        nut.ent.alive = false;
        if (G.entities && G.entities.remove) G.entities.remove(nut.ent);
      }
    } catch (e) {
      /* gone */
    }
    if (nut.mesh && nut.mesh.parent) nut.mesh.parent.remove(nut.mesh);
  },

  _ixEnts() {
    if (this._ix) return this._ix;
    this._ix = [];
    for (let k = 0; k < 3; k++) {
      const ent = { type: 'vegetation', name: '', pos: new THREE.Vector3(0, -1e4, 0), radius: 1, alive: true, target: null };
      ent.getInteractions = () => this._interactionsOf(ent);
      this._ix.push(ent);
      try {
        if (G.entities && G.entities.add) G.entities.add(ent);
      } catch (e) {
        /* optional */
      }
    }
    return this._ix;
  },

  _interactionsOf(ent) {
    const t = ent.target;
    if (!t || !t.d.trees) return [];
    if (t.kind === 'palm') return [{ id: 'veg:shake', label: 'ヤシの木を揺らす', icon: 'push', priority: 3, hold: 0.5, enabled: true, range: 3.2, action: () => this._shake(t.d, t.i, 1) }];
    if (t.kind === 'fruit') return [{ id: 'veg:harvest', label: '柿を収穫', icon: 'tree', priority: 4, hold: 0.6, enabled: true, range: 3.2, action: () => this._harvestTree(t.d, t.i) }];
    if (t.kind === 'crop') {
      const sp = SPECIES[t.d.plants ? t.d.plants.data[t.i * STRIDE + 5] >> 3 : 0];
      return [{ id: 'veg:crop', label: (sp.jp || '作物') + 'を収穫', icon: 'bag', priority: 3, hold: 0.8, enabled: true, range: 2.6, action: () => this._harvestCrop(t.d, t.i) }];
    }
    return [];
  },

  _updateInteractions() {
    const pl = G.player;
    if (!pl || !pl.pos || (pl.vehicle && pl.inVehicle !== false)) {
      if (this._ix) for (const e of this._ix) e.target = null, e.pos.y = -1e4;
      return;
    }
    const ents = this._ixEnts();
    const px = pl.pos.x, pz = pl.pos.z;
    let k = 0;
    let bestFruit = null, bestPalm = null, bestCrop = null;
    let df = 16, dp = 12, dc = 6;
    this._visit(px, pz, 4, false, (d, i, d2) => {
      const fl = d.tflags[i];
      if (fl & (F_BROKEN | F_BURNT | F_GONE)) return false;
      const si = d.trees.data[i * STRIDE + 5] >> 3, v = d.trees.data[i * STRIDE + 5] & 7;
      if (si === S_FRUIT && v === 0 && !(fl & F_PICKED) && d2 < df) (df = d2), (bestFruit = { d, i, kind: 'fruit' });
      if (si === S_PALM && d2 < dp) (dp = d2), (bestPalm = { d, i, kind: 'palm' });
      return false;
    });
    this._visit(px, pz, 2.4, true, (d, i, d2) => {
      if (d.pflags[i] & F_GONE) return false;
      const sp = SPECIES[d.plants.data[i * STRIDE + 5] >> 3];
      if (sp.fruit && d2 < dc) (dc = d2), (bestCrop = { d, i, kind: 'crop' });
      return false;
    });
    for (const t of [bestFruit, bestPalm, bestCrop]) {
      if (!t) continue;
      const e = ents[k++];
      const A = t.kind === 'crop' ? t.d.plants.data : t.d.trees.data, o = t.i * STRIDE;
      e.target = t;
      e.pos.set(A[o], A[o + 1] + 1, A[o + 2]);
      e.name = SPECIES[A[o + 5] >> 3].jp;
    }
    for (; k < ents.length; k++) {
      ents[k].target = null;
      ents[k].pos.set(0, -1e4, 0);
    }
  },

  _harvestTree(d, i) {
    if (!d.trees || d.tflags[i] & (F_PICKED | F_BROKEN | F_BURNT)) return;
    this._setFlag(d, i, false, F_PICKED);
    const A = d.trees.data, o = i * STRIDE;
    this.picked.set(posKey(A[o], A[o + 2], false), this._t);
    try {
      if (G.inventory && G.inventory.give) G.inventory.give('kaki', 3);
      _v.set(A[o], A[o + 1] + 3, A[o + 2]);
      if (G.particles && G.particles.emit) G.particles.emit('leaf', _v, { count: 8, color: 0xe08a2a });
      if (G.audio && G.audio.play) G.audio.play('pickup', { volume: 0.6 });
    } catch (e) {
      /* optional */
    }
  },

  _harvestCrop(d, i) {
    if (!d.plants || d.pflags[i] & F_GONE) return;
    const sp = SPECIES[d.plants.data[i * STRIDE + 5] >> 3];
    this._setFlag(d, i, true, F_GONE);
    try {
      if (G.inventory && G.inventory.give && sp.fruit) G.inventory.give(sp.fruit, sp.id === 'rice' ? 2 : 1);
      const o = i * STRIDE;
      _v.set(d.plants.data[o], d.plants.data[o + 1] + 0.5, d.plants.data[o + 2]);
      if (G.particles && G.particles.emit) G.particles.emit('leaf', _v, { count: 6, color: sp.id === 'rice' ? 0xc8b25a : 0x6a9a3a });
      if (G.audio && G.audio.play) G.audio.play('footstep_grass', { pos: _v, volume: 0.6 });
    } catch (e) {
      /* optional */
    }
  },

  /** bushes / tall grass / reeds / hedges are passable: rustle + leaves when moved through */
  _rustle(dt) {
    const pl = G.player;
    if (!pl || !pl.pos) return;
    const p = pl.pos;
    const last = this._rl || (this._rl = { x: p.x, z: p.z, cd: 0 });
    const sp2 = Math.hypot(p.x - last.x, p.z - last.z) / Math.max(dt, 1e-3);
    last.x = p.x;
    last.z = p.z;
    last.cd -= dt;
    if (sp2 < 1.2 || sp2 > 40 || last.cd > 0) return;
    let hit = null;
    this._visit(p.x, p.z, 1.3, true, (d, i, d2) => {
      if (d.pflags[i] & F_GONE) return false;
      const sp = SPECIES[d.plants.data[i * STRIDE + 5] >> 3];
      if (!sp.rustle) return false;
      const rr = 0.5 + 0.55 * d.plants.data[i * STRIDE + 4] * sp.h;
      if (d2 < rr * rr) {
        hit = sp;
        return true;
      }
      return false;
    });
    if (!hit) return;
    last.cd = 0.3;
    try {
      _v.set(p.x, p.y + 0.6, p.z);
      if (G.particles && G.particles.emit) G.particles.emit('leaf', _v, { count: 3, color: hit.id === 'tallgrass' || hit.id === 'reeds' ? 0x8a9a4a : 0x4a7a32 });
      if (G.audio && G.audio.play) G.audio.play('footstep_grass', { pos: _v, volume: 0.35 * hit.rustle + Math.min(0.3, sp2 * 0.03), pitch: 0.9 + Math.random() * 0.2 });
    } catch (e) {
      /* optional */
    }
  },

  /** slow housekeeping: fruit regrowth, old logs / coconuts */
  _slow() {
    for (const [k, t] of this.picked) {
      if (this._t - t < 600) continue;
      this.picked.delete(k);
      const f = this.session.get(k);
      if (f & F_PICKED) {
        const nf = f & ~F_PICKED;
        if (nf) this.session.set(k, nf);
        else this.session.delete(k);
        for (const d of this.datas) {
          if (!d.trees) continue;
          for (let i = 0; i < d.trees.n; i++) {
            const o = i * STRIDE;
            if (posKey(d.trees.data[o], d.trees.data[o + 2], false) === k) d.tflags[i] &= ~F_PICKED;
          }
        }
        this._dirty(true, true, false);
      }
    }
    for (let k = this.falling.length - 1; k >= 0; k--) if (this._t - this.falling[k].t > 90) this._removeLog(this.falling[k]);
    for (let k = this.nuts.length - 1; k >= 0; k--) if (this._t - this.nuts[k].t > 240) this._removeNut(this.nuts[k]);
  },

  // ----------------------------------------------------------------------------------------------
  // debug / tests
  // ----------------------------------------------------------------------------------------------
  stats() {
    let trees = 0, plants = 0, chunks = 0, tris = 0, draws = 0;
    for (const d of this.datas) {
      chunks++;
      if (d.trees) trees += d.trees.n;
      if (d.plants) plants += d.plants.n;
    }
    if (this.pools) {
      for (const p of this.pools.values()) {
        if (!p.n) continue;
        draws += p.cast ? 2 : 1;
        tris += p.n * p.tris;
      }
    }
    const g = this.grass ? this.grass.pool : null;
    if (g && g.n) (draws += 1), (tris += g.n * g.tris);
    if (this.canopy && this.canopy.n) (draws += 1), (tris += this.canopy.n * this.canopy.tris);
    if (this.farCards && this.farCards.n) (draws += 1), (tris += this.farCards.n * 2);
    return {
      ready: this.ready,
      chunks,
      trees,
      plants,
      near: this.stat.near,
      mid: this.stat.mid,
      far: this.stat.far,
      plantsDrawn: this.stat.plants,
      canopy: this.stat.canopy,
      grass: g ? g.n : 0,
      colliders: this.colliders ? this.colliders.size : 0,
      falling: this.falling ? this.falling.length : 0,
      coconuts: this.nuts ? this.nuts.length : 0,
      session: this.session.size,
      drawCalls: draws,
      tris,
      ms: +this.stat.ms.toFixed(3),
      farMs: +this.stat.farMs.toFixed(2),
      dist: this.D,
    };
  },

  /** colliders as plain data (tests): [{x, y, z, r, hh, key}] */
  colliderList() {
    const out = [];
    if (!this.colliders) return out;
    for (const [key, c] of this.colliders) {
      let p = null;
      try {
        p = c.col && c.col.translation ? c.col.translation() : null;
      } catch (e) {
        p = null;
      }
      out.push({ key, x: p ? p.x : 0, y: p ? p.y : 0, z: p ? p.z : 0, r: c.r, hh: c.hh, rock: key < 0 });
    }
    return out;
  },

  /**
   * find(kind) → {x, z} | null: a deterministic spot for screenshots / tests. kinds: 'forest',
   * 'cedar', 'sakura', 'maple', 'bamboo', 'palm', 'cactus', 'desert', 'wetland', 'farm', 'park',
   * 'street', 'orchard'.
   */
  find(kind) {
    const W = G.world;
    if (!W) return null;
    const box = W.islandBox || { x0: -6000, z0: -6000, x1: 5000, z1: 3000 };
    if (kind === 'orchard') kind = 'farm';
    if (kind === 'park' || kind === 'street') {
      const lots = W.lots || [];
      if (kind === 'park') {
        let best = null;
        for (const l of lots) if (l.zone === 'park' && (!best || l.w * l.d > best.w * best.d)) best = l;
        return best ? { x: best.cx, z: best.cz, lot: best } : null;
      }
      const segs = (G.roads && G.roads.segments) || [];
      let best = null, bl = 0;
      for (const s of segs) {
        if (!(s.median > 0.5) || !s.points || s.points.length < 2 || s.bridge || s.ramp || (s.type && s.type !== 'arterial')) continue;
        const m = s.points[(s.points.length / 2) | 0];
        const d = W.districtAt ? W.districtAt(m.x, m.z) : null;
        const len = (s.length || 0) * (d && d.kind === 'city' ? 2 : 1);
        if (len > bl) {
          bl = len;
          const a = s.points[Math.max(0, ((s.points.length / 2) | 0) - 1)], b = s.points[Math.min(s.points.length - 1, ((s.points.length / 2) | 0) + 1)];
          best = { x: m.x, z: m.z, yaw: Math.atan2(b.x - a.x, b.z - a.z), segment: s.id };
        }
      }
      return best;
    }
    if (kind === 'palm' || kind === 'beach') {
      let best = null, bv = -1;
      for (let z = box.z0 + 48; z < box.z1; z += 48) {
        for (let x = box.x0 + 48; x < box.x1; x += 48) {
          const c = W.coastDistance ? W.coastDistance(x, z) : -1;
          if (c < 18 || c > 70) continue;
          const d = W.districtAt ? W.districtAt(x, z) : null;
          const v = (d && d.style === 'beach' ? 2 : 0) + (cover(x, z, this._fc || (this._fc = new Float32Array(16))), this._fc[6]);
          if (v > bv) (bv = v), (best = { x, z });
        }
      }
      return best;
    }
    const want = { forest: null, cedar: 'cedar', sakura: 'sakura', maple: 'maple', bamboo: 'bamboo', palm: 'palm', cactus: 'cactus', desert: 'cactus', wetland: 'willow', orchard: 'fruit' }[kind];
    const tmp = { d: 0, h: 0, sp: -1 };
    let best = null, bv = 0;
    const step = 96;
    for (let z = box.z0 + step; z < box.z1; z += step) {
      for (let x = box.x0 + step; x < box.x1; x += step) {
        if (kind === 'farm') {
          const d = W.districtAt ? W.districtAt(x, z) : null;
          if (d && (d.type === 'farmland' || d.type === 'farm' || d.type === 'rural')) {
            cover(x, z, this._fc || (this._fc = new Float32Array(16)));
            const v = this._fc[3];
            if (v > bv) (bv = v), (best = { x, z });
          }
          continue;
        }
        let v = 0;
        try {
          v = natDensity(x, z, tmp);
        } catch (e) {
          v = 0;
        }
        if (want && (tmp.sp < 0 || SPECIES[tmp.sp].id !== want)) continue;
        if (kind === 'forest' && W.districtAt) {
          const d = W.districtAt(x, z);
          if (d && d.kind !== 'nature') continue;
        }
        if (v > bv) (bv = v), (best = { x, z });
      }
    }
    return best;
  },

  dispose() {
    for (const d of Array.from(this.datas)) this._dropColliders(d);
    this.datas.clear();
    if (this.falling) for (const L of this.falling.slice()) this._removeLog(L);
    if (this.nuts) for (const n of this.nuts.slice()) this._removeNut(n);
    if (this.pools) for (const p of this.pools.values()) p.dispose();
    this.pools && this.pools.clear();
    if (this.grass) this.grass.dispose();
    if (this.canopy) this.canopy.dispose();
    if (this.farCards) this.farCards.dispose();
    if (this.imp && this.imp.rt) this.imp.rt.dispose();
    if (this.root && this.root.parent) this.root.parent.remove(this.root);
    this.root = null;
    disposeModels();
    disposeAtlas();
  },
});

export default vegetation;
