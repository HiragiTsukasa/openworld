// MUGEN CITY — chunk streaming manager + provider registry (G.chunks, ARCHITECTURE §8.4).
//
//   G.chunks.registerProvider({
//     name: 'buildings', order: 50,
//     *setLOD(chunk, lod, prevLod) { ... yield ... },   // build / replace / dispose content
//     setPhysics(chunk, active) { ... },                // static colliders on / off
//   });
//
// Chunks are 256 m squares (64 × 64). Each chunk has a target LOD from its distance to the
// streaming focus (0 near, 1 mid, 2 far, -1 unloaded; radii from the quality preset) and a
// physics flag (inside the physics radius, LOD 0 only). All transitions run as time-sliced
// jobs (G.jobs), one job per chunk at a time, providers in `order` (reverse order on unload).
//
// Streaming focus: `G.player.pos` when a player exists, else the camera position.
// `ensureLoadedAround(x, z)` pins the focus to (x, z) until the player / camera moves again.
//
// `chunk.group` is a THREE.Group with identity transform: place children in world coordinates
// (set `mesh.position`, keep geometry local to the mesh for precision).

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { hash2 } from '../core/rng.js';

const CHUNK = CONFIG.CHUNK;
const HALF = CONFIG.WORLD_HALF;
const SIDE = CONFIG.CHUNKS_PER_SIDE;
/** a chunk keeps its finer LOD / physics until it is this far beyond the ring radius */
const HYSTERESIS = 24;
const RETARGET_DISTANCE = 16;

/** @type {Map<number, any>} */
const chunks = new Map();
/** @type {any[]} sorted by order */
const providers = [];
const radii = { lod0: CONFIG.LOD0_RADIUS, lod1: CONFIG.LOD1_RADIUS, lod2: CONFIG.LOD2_RADIUS, physics: CONFIG.PHYSICS_RADIUS };
const focus = { x: 0, z: 0 };
const natural = { x: 0, z: 0 };
const _v = new THREE.Vector3();
let root = null;
let pin = null;
let lastX = Infinity;
let lastZ = Infinity;
let dirty = true;
let started = false;
let loaded = 0;
let busy = 0;

function clampIndex(i) {
  return i < 0 ? 0 : i >= SIDE ? SIDE - 1 : i;
}

function chunkIndex(v) {
  return Math.floor((v + HALF) / CHUNK);
}

function distanceTo(chunk, x, z) {
  const dx = x < chunk.x0 ? chunk.x0 - x : x > chunk.x1 ? x - chunk.x1 : 0;
  const dz = z < chunk.z0 ? chunk.z0 - z : z > chunk.z1 ? z - chunk.z1 : 0;
  return Math.sqrt(dx * dx + dz * dz);
}

function createChunk(cx, cz) {
  const group = new THREE.Group();
  group.name = 'chunk:' + cx + ':' + cz;
  group.matrixAutoUpdate = false;
  const x0 = cx * CHUNK - HALF;
  const z0 = cz * CHUNK - HALF;
  const chunk = {
    cx, cz,
    x0, z0, x1: x0 + CHUNK, z1: z0 + CHUNK,
    centerX: x0 + CHUNK * 0.5, centerZ: z0 + CHUNK * 0.5,
    seed: hash2(cx, cz, CONFIG.WORLD_SEED | 0),
    /** current level of detail: 0 near, 1 mid, 2 far, -1 not generated yet / unloading */
    lod: -1,
    /** true while the static colliders of this chunk exist */
    physics: false,
    /** THREE.Group (identity transform) holding everything the providers created */
    group,
    /** free per-provider storage: chunk.data.<providerName> */
    data: {},
    /** target state (set by the streaming manager) */
    wantLod: -1,
    wantPhysics: false,
    key: cx * SIDE + cz,
    job: null,
    late: null,
  };
  chunks.set(chunk.key, chunk);
  if (root) root.add(group);
  return chunk;
}

function destroyChunk(chunk) {
  if (chunks.get(chunk.key) === chunk) chunks.delete(chunk.key);
  const group = chunk.group;
  if (group.parent) group.parent.remove(group);
  if (group.children.length > 0) {
    // providers must remove (and dispose) what they added; anything left is only detached
    if (G.debug && G.debug.log) G.debug.log('chunks', 'chunk ' + chunk.cx + ',' + chunk.cz + ' unloaded with ' + group.children.length + ' leftover object(s)');
    group.clear();
  }
}

function* callSetLOD(p, chunk, lod, prev) {
  if (typeof p.setLOD !== 'function') return;
  try {
    const r = p.setLOD(chunk, lod, prev);
    if (r && typeof r.next === 'function') yield* r;
  } catch (err) {
    reportError(err, 'chunks', p.name + '.setLOD');
  }
}

function callSetPhysics(p, chunk, active) {
  if (typeof p.setPhysics !== 'function') return;
  try {
    p.setPhysics(chunk, active);
  } catch (err) {
    reportError(err, 'chunks', p.name + '.setPhysics');
  }
}

function setPhysics(chunk, active) {
  if (active) for (let i = 0; i < providers.length; i++) callSetPhysics(providers[i], chunk, true);
  else for (let i = providers.length - 1; i >= 0; i--) callSetPhysics(providers[i], chunk, false);
  chunk.physics = active;
  G.events.emit('chunk:physics', { chunk, active });
}

function* applyLod(chunk, lod) {
  const prev = chunk.lod;
  // snapshot: a provider registered while this runs is handled through chunk.late
  const list = providers.slice();
  if (lod < 0) list.reverse();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    // a provider registered after this chunk was loaded has nothing here yet
    const late = chunk.late ? chunk.late.indexOf(p) : -1;
    if (late >= 0) {
      chunk.late.splice(late, 1);
      if (lod < 0) continue;
      yield* callSetLOD(p, chunk, lod, -1);
      if (chunk.physics) callSetPhysics(p, chunk, true);
    } else {
      yield* callSetLOD(p, chunk, lod, prev);
    }
    yield;
  }
  chunk.lod = lod;
  if (lod >= 0 && prev < 0) loaded++;
  else if (lod < 0 && prev >= 0) loaded--;
  G.events.emit('chunk:lod', { chunk, lod, prevLod: prev });
}

function* transition(chunk) {
  busy++;
  try {
    for (let guard = 0; guard < 200; guard++) {
      const want = chunk.wantLod;
      const wantPhysics = chunk.wantPhysics && want === 0;
      if (chunk.physics && (!wantPhysics || chunk.lod !== 0)) {
        setPhysics(chunk, false);
        yield;
        continue;
      }
      if (want !== chunk.lod) {
        yield* applyLod(chunk, want);
        continue;
      }
      if (chunk.late && chunk.late.length > 0) {
        const p = chunk.late.shift();
        if (chunk.lod >= 0) {
          yield* callSetLOD(p, chunk, chunk.lod, -1);
          if (chunk.physics) callSetPhysics(p, chunk, true);
          yield;
        }
        continue;
      }
      if (wantPhysics && !chunk.physics) {
        setPhysics(chunk, true);
        yield;
        continue;
      }
      break;
    }
  } finally {
    busy--;
    chunk.job = null;
    if (chunk.lod < 0 && chunk.wantLod < 0 && !chunk.physics) destroyChunk(chunk);
  }
}

function settled(chunk) {
  return chunk.lod === chunk.wantLod && chunk.physics === (chunk.wantPhysics && chunk.wantLod === 0) && !(chunk.late && chunk.late.length);
}

function schedule(chunk, distance) {
  if (chunk.job || settled(chunk)) return;
  const want = chunk.wantLod;
  const base = want === 0 ? (chunk.wantPhysics ? 70 : 60) : want === 1 ? 40 : want === 2 ? 20 : 5;
  chunk.job = G.jobs.add(transition(chunk), { priority: base - Math.min(9.9, distance / 500) });
}

function setWant(chunk, d) {
  let lod = d <= radii.lod0 ? 0 : d <= radii.lod1 ? 1 : d <= radii.lod2 ? 2 : -1;
  const cur = chunk.wantLod;
  if (cur >= 0 && (lod < 0 || lod > cur)) {
    const limit = cur === 0 ? radii.lod0 : cur === 1 ? radii.lod1 : radii.lod2;
    if (d <= limit + HYSTERESIS) lod = cur;
  }
  chunk.wantLod = lod;
  chunk.wantPhysics = lod === 0 && (d <= radii.physics || (chunk.wantPhysics && d <= radii.physics + HYSTERESIS));
  schedule(chunk, d);
}

function retarget(x, z) {
  lastX = x;
  lastZ = z;
  dirty = false;
  chunks.forEach((chunk) => setWant(chunk, distanceTo(chunk, x, z)));
  const reach = radii.lod2;
  const cx0 = clampIndex(chunkIndex(x - reach));
  const cx1 = clampIndex(chunkIndex(x + reach));
  const cz0 = clampIndex(chunkIndex(z - reach));
  const cz1 = clampIndex(chunkIndex(z + reach));
  for (let cx = cx0; cx <= cx1; cx++) {
    const x0 = cx * CHUNK - HALF;
    const dx = x < x0 ? x0 - x : x > x0 + CHUNK ? x - x0 - CHUNK : 0;
    if (dx > reach) continue;
    for (let cz = cz0; cz <= cz1; cz++) {
      if (chunks.has(cx * SIDE + cz)) continue;
      const z0 = cz * CHUNK - HALF;
      const dz = z < z0 ? z0 - z : z > z0 + CHUNK ? z - z0 - CHUNK : 0;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > reach) continue;
      setWant(createChunk(cx, cz), d);
    }
  }
}

function readRadii() {
  const q = G.quality;
  radii.lod0 = (q && q.get('lod0Radius')) || CONFIG.LOD0_RADIUS;
  radii.lod1 = Math.max(radii.lod0, (q && q.get('lod1Radius')) || CONFIG.LOD1_RADIUS);
  radii.lod2 = Math.max(radii.lod1, (q && q.get('lod2Radius')) || CONFIG.LOD2_RADIUS);
  radii.physics = Math.min(radii.lod0, (q && q.get('physicsRadius')) || CONFIG.PHYSICS_RADIUS);
  dirty = true;
}

function readNatural() {
  const player = G.player;
  if (player && player.pos) {
    natural.x = player.pos.x;
    natural.z = player.pos.z;
  } else if (G.camera) {
    _v.setFromMatrixPosition(G.camera.matrixWorld);
    // the camera matrix may be stale right after a teleport: prefer the local position when
    // the camera sits directly in the scene
    if (G.camera.parent === G.scene || !G.camera.parent) _v.copy(G.camera.position);
    natural.x = _v.x;
    natural.z = _v.z;
  }
  return natural;
}

function readFocus() {
  readNatural();
  if (pin && Math.hypot(natural.x - pin.nx, natural.z - pin.nz) > 4) pin = null;
  focus.x = pin ? pin.x : natural.x;
  focus.z = pin ? pin.z : natural.z;
  return focus;
}

export const chunksSystem = registerSystem({
  name: 'chunks',
  order: 44,
  runWhenPaused: true,

  /** chunk size in meters / chunks per world side */
  size: CHUNK,
  side: SIDE,
  /** current ring radii in meters: {lod0, lod1, lod2, physics} (from the quality preset) */
  radii,
  /** registered providers, sorted by order */
  providers,
  /** current streaming focus {x, z} */
  focus,

  /**
   * registerProvider({name, order, *setLOD(chunk, lod, prevLod), setPhysics(chunk, active)}) →
   * the provider. `setLOD` may be a generator function (time-sliced; `yield` often) or a plain
   * function; `lod` is 0 | 1 | 2 or -1 (unload: dispose everything). `setPhysics` creates /
   * removes static colliders and is only called for chunks at LOD 0. Registering a name twice
   * replaces the earlier provider. Already loaded chunks are brought up to date.
   */
  registerProvider(provider) {
    if (!provider || typeof provider.name !== 'string') {
      reportError(new Error('chunks.registerProvider: provider needs a name'), 'chunks', 'registerProvider');
      return provider;
    }
    for (let i = providers.length - 1; i >= 0; i--) if (providers[i].name === provider.name) providers.splice(i, 1);
    if (typeof provider.order !== 'number') provider.order = 50;
    let at = providers.length;
    for (let i = 0; i < providers.length; i++) {
      if (providers[i].order > provider.order) {
        at = i;
        break;
      }
    }
    providers.splice(at, 0, provider);
    if (started) {
      chunks.forEach((chunk) => {
        if (chunk.lod < 0 && !chunk.job) return;
        if (!chunk.late) chunk.late = [];
        chunk.late.push(provider);
        schedule(chunk, distanceTo(chunk, focus.x, focus.z));
      });
    }
    return provider;
  },

  /**
   * unregisterProvider(name) → true when a provider was removed. Its content is unloaded
   * synchronously (`setPhysics(chunk, false)` / `setLOD(chunk, -1)` for every loaded chunk).
   */
  unregisterProvider(name) {
    let provider = null;
    for (let i = providers.length - 1; i >= 0; i--) {
      if (providers[i].name === name) {
        provider = providers[i];
        providers.splice(i, 1);
      }
    }
    if (!provider) return false;
    chunks.forEach((chunk) => {
      if (chunk.late) {
        const at = chunk.late.indexOf(provider);
        if (at >= 0) {
          chunk.late.splice(at, 1);
          return;
        }
      }
      if (chunk.lod < 0) return;
      if (chunk.physics) callSetPhysics(provider, chunk, false);
      // run the (possibly time-sliced) unload to completion
      const it = callSetLOD(provider, chunk, -1, chunk.lod);
      for (let guard = 0; guard < 100000 && !it.next().done; guard++);
    });
    return true;
  },

  /** get(cx, cz) → chunk | null (a chunk with `lod === -1` is still being generated). */
  get(cx, cz) {
    if (cx < 0 || cz < 0 || cx >= SIDE || cz >= SIDE) return null;
    return chunks.get(cx * SIDE + cz) || null;
  },

  /** at(x, z) → chunk containing the world position, or null. */
  at(x, z) {
    return this.get(chunkIndex(x), chunkIndex(z));
  },

  /** index(v) → chunk index of a world x or z coordinate. */
  index(v) {
    return chunkIndex(v);
  },

  /** forEachLoaded(fn) — calls fn(chunk) for every chunk with generated content (lod ≥ 0). */
  forEachLoaded(fn) {
    chunks.forEach((chunk) => {
      if (chunk.lod >= 0) fn(chunk);
    });
  },

  /** loadedCount → number of chunks with generated content. */
  get loadedCount() {
    return loaded;
  },

  /** pendingCount → number of chunks that have not reached their target state yet. */
  get pendingCount() {
    let n = 0;
    chunks.forEach((chunk) => {
      if (chunk.job || !settled(chunk)) n++;
    });
    return n;
  },

  /** physicsCount → number of chunks with active colliders. */
  get physicsCount() {
    let n = 0;
    chunks.forEach((chunk) => {
      if (chunk.physics) n++;
    });
    return n;
  },

  /**
   * ensureLoadedAround(x, z) — synchronously streams the world around (x, z): every chunk in
   * range reaches its target LOD and the physics ring is active when this returns (uses
   * G.jobs.flush). The streaming focus stays pinned to (x, z) until the player / camera moves.
   */
  ensureLoadedAround(x, z) {
    readNatural();
    pin = { x, z, nx: natural.x, nz: natural.z };
    focus.x = x;
    focus.z = z;
    for (let pass = 0; pass < 4; pass++) {
      retarget(x, z);
      G.jobs.flush();
      if (busy === 0 && this.pendingCount === 0) break;
    }
  },

  /**
   * preload(x, z) → number of chunks still pending. The non-blocking sibling of
   * `ensureLoadedAround`: pins the streaming focus to (x, z) and queues the generation jobs, but
   * leaves running them to the frame loop / `G.jobs.flush(ms)` — loading screens call it in a
   * loop (`while (G.chunks.preload(x, z) > 0) { G.jobs.flush(30); await nextTask(); }`).
   */
  preload(x, z) {
    readNatural();
    if (!pin || pin.x !== x || pin.z !== z) pin = { x, z, nx: natural.x, nz: natural.z };
    else {
      // keep the pin while a loading screen holds it, even when the player is moved meanwhile
      pin.nx = natural.x;
      pin.nz = natural.z;
    }
    focus.x = x;
    focus.z = z;
    if (started && (dirty || x !== lastX || z !== lastZ)) retarget(x, z);
    return this.pendingCount;
  },

  /**
   * readyAround(x, z, radius=0) → true when every chunk within `radius` of (x, z) is fully
   * generated at its target LOD (and has its colliders when it is in the physics ring).
   */
  readyAround(x, z, radius = 0) {
    if (!this.isReady(x, z)) return false;
    if (radius <= 0) return true;
    const cx0 = clampIndex(chunkIndex(x - radius));
    const cx1 = clampIndex(chunkIndex(x + radius));
    const cz0 = clampIndex(chunkIndex(z - radius));
    const cz1 = clampIndex(chunkIndex(z + radius));
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const x0 = cx * CHUNK - HALF;
        const z0 = cz * CHUNK - HALF;
        const dx = x < x0 ? x0 - x : x > x0 + CHUNK ? x - x0 - CHUNK : 0;
        const dz = z < z0 ? z0 - z : z > z0 + CHUNK ? z - z0 - CHUNK : 0;
        if (dx * dx + dz * dz > radius * radius) continue;
        const chunk = chunks.get(cx * SIDE + cz);
        if (!chunk || chunk.job || !settled(chunk) || chunk.lod < 0) return false;
      }
    }
    return true;
  },

  /** isReady(x, z) → true when the chunk at (x, z) is fully generated at LOD 0 with physics. */
  isReady(x, z) {
    const chunk = this.at(x, z);
    return !!chunk && chunk.lod === 0 && chunk.physics && !chunk.job && settled(chunk);
  },

  /** refresh() — re-evaluates every chunk's target on the next update (after radius changes). */
  refresh() {
    dirty = true;
  },

  init() {
    root = new THREE.Group();
    root.name = 'chunks';
    root.matrixAutoUpdate = false;
    G.scene.add(root);
    this.root = root;
    readRadii();
    G.events.on('quality:change', (e) => {
      if (e.reason === 'level' || e.reason === 'detect') readRadii();
    });
  },

  start() {
    started = true;
    readRadii();
    const f = readFocus();
    // tests start from a fully streamed world; the real boot flushes the queue behind the
    // loading screen (main.js firstLoad)
    if (G.flags.test) this.ensureLoadedAround(f.x, f.z);
    else retarget(f.x, f.z);
  },

  update() {
    if (!started) return;
    const f = readFocus();
    if (dirty || Math.abs(f.x - lastX) > RETARGET_DISTANCE || Math.abs(f.z - lastZ) > RETARGET_DISTANCE) retarget(f.x, f.z);
  },
});

export default chunksSystem;
