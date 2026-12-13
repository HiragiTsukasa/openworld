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
// Scheduling: at most MAX_INFLIGHT chunk jobs are queued at once; whenever one finishes the
// best pending chunk is picked by a live score (target LOD, physics, distance to the focus,
// in front of the camera, memory pressure), so the order follows the player instead of the
// order chunks were discovered in. Hysteresis keeps a chunk at its finer LOD / physics until
// it is HYSTERESIS metres beyond the ring, so nothing thrashes at ring borders.
//
// High-speed travel: the rings are measured from the *travel capsule* (focus → focus +
// velocity * LOOKAHEAD_S, clamped), so chunks ahead of a car / jet are generated before it
// arrives; the terrain far mesh covers every unloaded chunk, so the ground never has holes.
// Memory is bounded: when more chunks are alive than the rings need (fast flights leave a
// trail), unloads are promoted above far-LOD loads.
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
/** chunk jobs queued at once (one may park while waiting; the others keep streaming) */
const MAX_INFLIGHT = 3;
/** seconds of travel the rings look ahead / their caps in metres (rings, physics) */
const LOOKAHEAD_S = 2.2;
const LOOKAHEAD_MAX = 700;
const LOOKAHEAD_PHYS_MAX = 260;

/**
 * textures on arrival (lazy texture sets, see G.textures.completeNear / rush): the sets drawn
 * within `radius` metres of the arrival point are generated before ensureLoadedAround returns,
 * for at most `nearMs` of wall-clock time; farther ones only while less than `ms` has passed. The
 * rest follows through the frame loop on a raised job budget for `rush` seconds; near sets of
 * objects that appear in the first frames are finished before those frames are drawn (at most
 * `frameMs` in total). (G.chunks.arrival)
 */
const arrival = { radius: 80, ms: 700, nearMs: 1300, frameMs: 350, rush: 5 };

/** @type {Map<number, any>} */
const chunks = new Map();
/** @type {any[]} sorted by order */
const providers = [];
const radii = { lod0: CONFIG.LOD0_RADIUS, lod1: CONFIG.LOD1_RADIUS, lod2: CONFIG.LOD2_RADIUS, physics: CONFIG.PHYSICS_RADIUS };
const focus = { x: 0, z: 0 };
const natural = { x: 0, z: 0 };
/** travel lookahead vector (metres) applied to the rings (x, z) and the physics ring (px, pz) */
const ahead = { x: 0, z: 0, px: 0, pz: 0 };
/** camera forward on the ground plane (view-direction priority) */
const view = { x: 0, z: 1, valid: false };
/** chunks waiting for a job (not settled, no job) */
const pending = new Set();
const _v = new THREE.Vector3();
const _probe = { x0: 0, z0: 0, x1: 0, z1: 0 };
/** the capsule the rings were last measured from: (x, z) → (x + ax, z + az) */
const ring = { x: 0, z: 0, ax: 0, az: 0, version: 0 };
let inflight = 0;
/** streaming source override ({pos, velocity?}) — see follow() */
let follow = null;
let alive = 0;
const counters = { jobs: 0, loads: 0, unloads: 0, promotedUnloads: 0 };
let root = null;
let pin = null;
let lastX = Infinity;
let lastZ = Infinity;
let lastAX = 0;
let lastAZ = 0;
let dirty = true;
let started = false;
let loaded = 0;
let busy = 0;
/**
 * loading-screen mode (see setDeferFar): fresh far (LOD 2) loads farther than this many metres
 * wait until the mode ends; 0 = off
 */
let deferFar = 0;

/** true for a chunk a provider flags as visible from far away (`provider.farLandmark(chunk)`) */
function farLandmark(chunk) {
  if (chunk.farMark === undefined) {
    let mark = false;
    for (let i = 0; i < providers.length && !mark; i++) {
      const p = providers[i];
      if (typeof p.farLandmark !== 'function') continue;
      try {
        mark = !!p.farLandmark(chunk);
      } catch (err) {
        reportError(err, p.name, 'farLandmark');
      }
    }
    chunk.farMark = mark;
  }
  return chunk.farMark;
}

/** a fresh far load the loading screen does not wait for */
function deferred(chunk) {
  return deferFar > 0 && chunk.wantLod === 2 && chunk.lod < 0 && !chunk.job && chunk.dist > deferFar && !farLandmark(chunk);
}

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

/** distance from a chunk to the segment (x, z) → (x + ax, z + az) */
function capsuleDistance(chunk, x, z, ax, az) {
  let d = distanceTo(chunk, x, z);
  if (ax === 0 && az === 0) return d;
  for (let k = 1; k <= 4; k++) {
    const t = k / 4;
    const e = distanceTo(chunk, x + ax * t, z + az * t);
    if (e < d) d = e;
  }
  return d;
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
  alive++;
  if (root) root.add(group);
  return chunk;
}

function destroyChunk(chunk) {
  if (chunks.get(chunk.key) === chunk) {
    chunks.delete(chunk.key);
    alive--;
  }
  pending.delete(chunk);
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
    inflight--;
    chunk.job = null;
    if (chunk.lod < 0 && chunk.wantLod < 0 && !chunk.physics) destroyChunk(chunk);
    else if (!settled(chunk)) pending.add(chunk);
    pump();
  }
}

function settled(chunk) {
  return chunk.lod === chunk.wantLod && chunk.physics === (chunk.wantPhysics && chunk.wantLod === 0) && !(chunk.late && chunk.late.length);
}

/** ring capacity estimate: chunks the current rings (plus the lookahead) need */
function capacity() {
  const r = radii.lod2 + CHUNK + Math.hypot(ahead.x, ahead.z) * 0.5;
  return Math.ceil((Math.PI * r * r) / (CHUNK * CHUNK) * 1.15) + 24;
}

/** live priority of a pending chunk (higher first) */
function score(chunk) {
  const want = chunk.wantLod;
  const d = chunk.dist;
  if (want < 0) {
    // unloads: cheap, low priority unless too many chunks are alive (fast travel trail): then
    // they go first, farthest first, so memory stays bounded at any speed
    return alive > capacity() ? 75 + Math.min(9, d / 2000) : 5 - Math.min(4, d / 4000);
  }
  // near content far outside the rings (teleport, fast travel): release it before anything new is
  // generated, so the old and the new neighbourhood never coexist (geometry pools, colliders and
  // the JS heap peaked at twice a ring after every teleport and the pools kept that size)
  if (chunk.lod === 0 && d > radii.lod0 + 2 * CHUNK) return 72;
  let s = want === 0 ? (chunk.wantPhysics ? 70 : 60) : want === 1 ? 40 : 20;
  // refining an already visible chunk matters less than a missing one
  if (chunk.lod >= 0 && chunk.lod > want) s -= 2;
  s -= Math.min(9.9, d / 500);
  if (view.valid && want > 0 && d > 64) {
    const dx = chunk.centerX - focus.x;
    const dz = chunk.centerZ - focus.z;
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    const dot = (dx * view.x + dz * view.z) / l;
    s += dot > 0.55 ? 3 : dot > 0 ? 1 : -1;
  }
  return s;
}

/** a cold jump ended at (x, z): no placeholder textures around the arrival point (real game only) */
function arriveTextures(x, z) {
  const T = G.textures;
  if (!G.ready || !T || !T.lazy || typeof T.completeNear !== 'function') return;
  try {
    if (arrival.ms > 0 || arrival.nearMs > 0) T.completeNear(x, z, arrival.radius, arrival.ms, arrival.nearMs);
    if (arrival.rush > 0 && T.rush) T.rush(arrival.rush, { x, z, radius: arrival.radius, ms: arrival.frameMs });
  } catch (err) {
    reportError(err, 'chunks', 'arriveTextures');
  }
}

/** fills the in-flight job slots with the best pending chunks */
function pump() {
  if (!started) return;
  while (inflight < MAX_INFLIGHT && pending.size > 0) {
    let best = null;
    let bestScore = -Infinity;
    for (const chunk of pending) {
      if (abandoned(chunk)) {
        destroyChunk(chunk);
        continue;
      }
      if (chunk.job || settled(chunk)) {
        pending.delete(chunk);
        continue;
      }
      if (deferFar > 0 && deferred(chunk)) continue;
      const sc = score(chunk);
      if (sc > bestScore) {
        bestScore = sc;
        best = chunk;
      }
    }
    if (!best) return;
    pending.delete(best);
    if (best.wantLod < 0) {
      counters.unloads++;
      if (bestScore >= 70) counters.promotedUnloads++;
    } else counters.loads++;
    counters.jobs++;
    inflight++;
    best.job = G.jobs.add(transition(best), { priority: bestScore });
  }
}

/**
 * true for a chunk that holds nothing and is not wanted: created by a ring that moved on before
 * its first load ran (fast travel, a starved job budget). It must be destroyed here — no job
 * will ever run for it, so it would stay alive (and in the scene graph) forever.
 */
function abandoned(chunk) {
  return !chunk.job && chunk.lod < 0 && chunk.wantLod < 0 && !chunk.physics;
}

function schedule(chunk, distance) {
  chunk.dist = distance;
  if (abandoned(chunk)) {
    destroyChunk(chunk);
    return;
  }
  if (chunk.job || settled(chunk)) {
    pending.delete(chunk);
    return;
  }
  pending.add(chunk);
}

function setWant(chunk, d, dp) {
  let lod = d <= radii.lod0 ? 0 : d <= radii.lod1 ? 1 : d <= radii.lod2 ? 2 : -1;
  const cur = chunk.wantLod;
  if (cur >= 0 && (lod < 0 || lod > cur)) {
    const limit = cur === 0 ? radii.lod0 : cur === 1 ? radii.lod1 : radii.lod2;
    if (d <= limit + HYSTERESIS) lod = cur;
  }
  chunk.wantLod = lod;
  chunk.wantPhysics = lod === 0 && (dp <= radii.physics || (chunk.wantPhysics && dp <= radii.physics + HYSTERESIS));
  schedule(chunk, d);
}

function retarget(x, z) {
  lastX = x;
  lastZ = z;
  ring.x = x;
  ring.z = z;
  ring.ax = ahead.x;
  ring.az = ahead.z;
  ring.version++;
  lastAX = ahead.x;
  lastAZ = ahead.z;
  dirty = false;
  const ax = ahead.x;
  const az = ahead.z;
  const px = ahead.px;
  const pz = ahead.pz;
  chunks.forEach((chunk) => setWant(chunk, capsuleDistance(chunk, x, z, ax, az), capsuleDistance(chunk, x, z, px, pz)));
  const reach = radii.lod2;
  const xa = Math.min(x, x + ax);
  const xb = Math.max(x, x + ax);
  const za = Math.min(z, z + az);
  const zb = Math.max(z, z + az);
  const cx0 = clampIndex(chunkIndex(xa - reach));
  const cx1 = clampIndex(chunkIndex(xb + reach));
  const cz0 = clampIndex(chunkIndex(za - reach));
  const cz1 = clampIndex(chunkIndex(zb + reach));
  for (let cx = cx0; cx <= cx1; cx++) {
    const x0 = cx * CHUNK - HALF;
    for (let cz = cz0; cz <= cz1; cz++) {
      if (chunks.has(cx * SIDE + cz)) continue;
      const z0 = cz * CHUNK - HALF;
      _probe.x0 = x0;
      _probe.z0 = z0;
      _probe.x1 = x0 + CHUNK;
      _probe.z1 = z0 + CHUNK;
      const d = capsuleDistance(_probe, x, z, ax, az);
      if (d > reach) continue;
      setWant(createChunk(cx, cz), d, capsuleDistance(_probe, x, z, px, pz));
    }
  }
  pump();
}

/** user view-distance multiplier (settings 描画距離, 0.5..1.5), applied on top of the preset */
let viewScale = 1;

function readRadii() {
  const q = G.quality;
  const k = viewScale;
  radii.lod0 = (q && q.get('lod0Radius')) || CONFIG.LOD0_RADIUS;
  // the near ring keeps its preset (detail + colliders); mid / far scale with the setting
  radii.lod1 = Math.max(radii.lod0, Math.round(((q && q.get('lod1Radius')) || CONFIG.LOD1_RADIUS) * Math.min(1.25, k)));
  radii.lod2 = Math.max(radii.lod1, Math.round(((q && q.get('lod2Radius')) || CONFIG.LOD2_RADIUS) * k));
  radii.physics = Math.min(radii.lod0, (q && q.get('physicsRadius')) || CONFIG.PHYSICS_RADIUS);
  dirty = true;
}

function readNatural() {
  const player = G.player;
  if (follow && follow.pos && Number.isFinite(follow.pos.x) && Number.isFinite(follow.pos.z)) {
    natural.x = follow.pos.x;
    natural.z = follow.pos.z;
  } else if (player && player.pos) {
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

/** travel lookahead from the player's (or its vehicle's) velocity, and the camera heading */
function readMotion() {
  let vx = 0;
  let vz = 0;
  const player = G.player;
  if (follow && !pin) {
    const v = follow.velocity;
    if (v && Number.isFinite(v.x) && Number.isFinite(v.z)) {
      vx = v.x;
      vz = v.z;
    }
  } else if (player && !pin) {
    const veh = player.vehicle;
    const v = veh && veh.velocity ? veh.velocity : player.velocity;
    if (v && Number.isFinite(v.x) && Number.isFinite(v.z)) {
      vx = v.x;
      vz = v.z;
    }
  }
  const sp = Math.sqrt(vx * vx + vz * vz);
  if (sp < 12) {
    ahead.x = ahead.z = ahead.px = ahead.pz = 0;
  } else {
    const l = Math.min(sp * LOOKAHEAD_S, LOOKAHEAD_MAX) / sp;
    const lp = Math.min(sp * 1.4, LOOKAHEAD_PHYS_MAX) / sp;
    ahead.x = vx * l;
    ahead.z = vz * l;
    ahead.px = vx * lp;
    ahead.pz = vz * lp;
  }
  const cam = G.camera;
  if (cam && cam.matrixWorld) {
    const e = cam.matrixWorld.elements;
    // the camera looks down its local -Z
    const fx = -e[8];
    const fz = -e[10];
    const fl = Math.sqrt(fx * fx + fz * fz);
    view.valid = fl > 0.2;
    if (view.valid) {
      view.x = fx / fl;
      view.z = fz / fl;
    }
  }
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
  /** current ring radii in meters: {lod0, lod1, lod2, physics} (quality preset × view scale) */
  radii,

  /**
   * setViewScale(k) — user view distance (0.5..1.5, default 1): lod1 × min(1.25, k), lod2 × k on
   * top of the quality preset; lod0 / physics stay. Persists across quality changes (readRadii
   * re-applies it). The settings UI calls it for 描画距離.
   * @param {number} k
   * @returns {number} the applied scale
   */
  setViewScale(k) {
    const v = Number(k);
    viewScale = Number.isFinite(v) ? Math.max(0.5, Math.min(1.5, v)) : 1;
    readRadii();
    return viewScale;
  },

  /** current view-distance multiplier (see setViewScale) */
  get viewScale() {
    return viewScale;
  },
  /** registered providers, sorted by order */
  providers,
  /** current streaming focus {x, z} */
  focus,
  /**
   * {x, z, ax, az, version}: the travel capsule the LOD rings were last measured from (chunk
   * LODs follow it, so LOD geomorphing uses it rather than the live focus)
   */
  ring,

  /**
   * registerProvider({name, order, *setLOD(chunk, lod, prevLod), setPhysics(chunk, active),
   * farLandmark?(chunk)}) →
   * the provider. `setLOD` may be a generator function (time-sliced; `yield` often) or a plain
   * function; `lod` is 0 | 1 | 2 or -1 (unload: dispose everything). `setPhysics` creates /
   * removes static colliders and is only called for chunks at LOD 0. Registering a name twice
   * replaces the earlier provider. Already loaded chunks are brought up to date. The optional
   * `farLandmark(chunk)` → true marks chunks whose far LOD shows from the start view (great
   * landmarks): a loading screen waits for them (see setDeferFar).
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
      pump();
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

  /**
   * blockingCount → like pendingCount, without the far loads a loading screen does not wait for
   * (see setDeferFar). Equal to pendingCount while the mode is off.
   */
  get blockingCount() {
    let n = 0;
    chunks.forEach((chunk) => {
      if ((chunk.job || !settled(chunk)) && !(deferFar > 0 && deferred(chunk))) n++;
    });
    return n;
  },

  /**
   * setDeferFar(distance) — loading-screen mode: while `distance` > 0, chunks that would be
   * loaded fresh at LOD 2 farther than `distance` metres from the focus are not started (the far
   * terrain and the far skyline cover that range at once; a far chunk only adds road ribbons, rail
   * and far vegetation) — except chunks a provider flags through `farLandmark(chunk)` (the great
   * landmarks of the skyline). `setDeferFar(0)` ends the mode: the waiting chunks stream in
   * through the frame loop like any other far load. `ensureLoadedAround` ignores the mode.
   * @param {number} distance metres, 0 = off
   */
  setDeferFar(distance) {
    const d = Number(distance);
    deferFar = Number.isFinite(d) && d > 0 ? d : 0;
    if (deferFar === 0 && started) pump();
  },

  /** deferFar → the distance set by setDeferFar (0 = off) */
  get deferFar() {
    return deferFar;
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
   * arrival → {radius (m), ms, nearMs, frameMs, rush (s)}: the texture budget of
   * ensureLoadedAround in the real game (lazy texture sets): sets drawn within `radius` of the
   * arrival point are generated before it returns (at most `nearMs` of wall-clock time), farther
   * ones while less than `ms` has passed; the rest follows in the frame loop (G.textures.rush for
   * `rush` s; near sets of objects that appear in the first three frames: at most `frameMs`
   * before those frames are drawn). Writable (tuning, tests); ms = nearMs = 0 turns the
   * synchronous part off.
   */
  arrival,

  /**
   * ensureLoadedAround(x, z) — synchronously streams the world around (x, z): every chunk in
   * range reaches its target LOD and the physics ring is active when this returns (uses
   * G.jobs.flush). The streaming focus stays pinned to (x, z) until the player / camera moves.
   * In the real game (G.textures.lazy) the texture sets drawn around (x, z) are generated too,
   * nearest first, within the `arrival` budget — the first frame after a cold jump shows no flat
   * placeholder surfaces near the player.
   */
  ensureLoadedAround(x, z) {
    // (a position object is accepted: ensureLoadedAround(player.pos))
    if (x && typeof x === 'object') {
      z = x.z;
      x = x.x;
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    readNatural();
    pin = { x, z, nx: natural.x, nz: natural.z };
    focus.x = x;
    focus.z = z;
    ahead.x = ahead.z = ahead.px = ahead.pz = 0;
    const defer = deferFar;
    deferFar = 0;
    for (let pass = 0; pass < 4; pass++) {
      retarget(x, z);
      G.jobs.flush();
      if (busy === 0 && this.pendingCount === 0) break;
    }
    deferFar = defer;
    arriveTextures(x, z);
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
    ahead.x = ahead.z = ahead.px = ahead.pz = 0;
    if (started && (dirty || x !== lastX || z !== lastZ)) retarget(x, z);
    else pump();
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
    readMotion();
    const dax = ahead.x - lastAX;
    const daz = ahead.z - lastAZ;
    if (dirty || Math.abs(f.x - lastX) > RETARGET_DISTANCE || Math.abs(f.z - lastZ) > RETARGET_DISTANCE || dax * dax + daz * daz > 2500) retarget(f.x, f.z);
    else if (pending.size > 0 && inflight < MAX_INFLIGHT) pump();
  },

  /**
   * stats() → {alive, loaded, pending, inflight, physics, lod:[n0, n1, n2], capacity, ahead,
   * jobs, loads, unloads, promotedUnloads} (debug / tests; allocates)
   */
  stats() {
    const lod = [0, 0, 0];
    let phys = 0;
    chunks.forEach((c) => {
      if (c.lod >= 0) lod[c.lod]++;
      if (c.physics) phys++;
    });
    return Object.assign({ alive, loaded, pending: this.pendingCount, inflight, physics: phys, lod, capacity: capacity(), ahead: Math.round(Math.hypot(ahead.x, ahead.z)) }, counters);
  },

  /**
   * follow(source | null) — streams around `source.pos` (and looks ahead along
   * `source.velocity`, both {x, z} in metres / m·s⁻¹, read every frame) instead of the player:
   * free / photo cameras, cutscenes, tests. null returns to the player.
   */
  follow(source) {
    follow = source && source.pos ? source : null;
    pin = null;
    dirty = true;
  },

  /** travel lookahead {x, z, px, pz} in metres the rings currently use (0 when slow / pinned) */
  ahead,
});

export default chunksSystem;
