// MUGEN CITY — debug / test API (G.debug, window.__game, ARCHITECTURE §19).
//
// Tests never depend on wall-clock frame rate: drive the simulation with
// `G.debug.advance(seconds)` and `G.debug.settle()`. In test mode (`?test=1`) the realtime loop
// is not started at all (add `&live=1` to keep it running for manual debugging).

import * as THREE from 'three';
import { G, registerSystem, reportError, clearErrors } from './game.js';

// ---- global error capture (installed at import time so boot errors are recorded too) ---------

if (typeof window !== 'undefined') {
  window.__game = G;
  window.addEventListener('error', (e) => {
    // resource errors (no message) are ignored: the game loads nothing at runtime
    if (!e || (!e.error && !e.message)) return;
    reportError(e.error || new Error(String(e.message) + ' @' + e.filename + ':' + e.lineno), 'window', 'error');
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e ? e.reason : null;
    reportError(r instanceof Error ? r : new Error('unhandled rejection: ' + String(r)), 'window', 'promise');
  });
}

const CORE_NAMES = new Set();
let nativeRandom = null;
const camOverride = { active: false, pos: new THREE.Vector3(), target: new THREE.Vector3() };
const _v = new THREE.Vector3();
const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _down = { x: 0, y: -1, z: 0 };
let overlay = null;
let overlayTimer = 0;
let logEnabled = false;

const showcaseState = {
  scene: null,
  camera: null,
  ground: null,
  object: null,
  prevParent: null,
  hemi: null,
  key: null,
  rim: null,
  /** 0 = studio day light, 1 = night (dim moonlit studio, night-lit emissives, night grade) */
  night: 0,
  /** world grade saved while the night grade is on */
  grade: null,
};
// studio light presets: [hemi sky, hemi ground, hemi intensity, key colour, key, rim colour, rim, env]
const STUDIO_DAY = [0xffffff, 0x7c8088, 1.15, 0xfff4e6, 2.8, 0xbfd8ff, 0.9, 1];
const STUDIO_NIGHT = [0x5b6f9e, 0x1a1c24, 0.28, 0x9fb4e8, 0.6, 0x6f8cff, 0.6, 0.18];
const _ca = new THREE.Color();
const _cb = new THREE.Color();

/** night factor for showcase({time}): 'night' → 1, 'day' / undefined → 0, an hour → dusk ramp */
function showcaseNight(t) {
  if (t === 'night') return 1;
  if (t === 'dusk' || t === 'dawn') return 0.6;
  const h = Number(t);
  if (t === undefined || t === null || t === 'day' || !Number.isFinite(h)) return 0;
  const x = ((h % 24) + 24) % 24;
  // full night 20:00..04:30, ramps 17:30 → 20:00 and 04:30 → 07:00
  if (x >= 20 || x <= 4.5) return 1;
  if (x > 17.5) return (x - 17.5) / 2.5;
  if (x < 7) return 1 - (x - 4.5) / 2.5;
  return 0;
}

function applyStudioLight(s) {
  const k = s.night;
  const mix = (i) => STUDIO_DAY[i] + (STUDIO_NIGHT[i] - STUDIO_DAY[i]) * k;
  const col = (i, target) => target.copy(_ca.set(STUDIO_DAY[i])).lerp(_cb.set(STUDIO_NIGHT[i]), k);
  col(0, s.hemi.color);
  col(1, s.hemi.groundColor);
  s.hemi.intensity = mix(2);
  col(3, s.key.color);
  s.key.intensity = mix(4);
  col(5, s.rim.color);
  s.rim.intensity = mix(6);
  if ('environmentIntensity' in s.scene) s.scene.environmentIntensity = mix(7);
}

/** night-lit emissives (facade windows, lamps, signs) follow the showcase's night factor */
function applyShowcaseNight() {
  const s = showcaseState;
  if (!s.object || !(s.night > 0)) return;
  const M = G.materials;
  if (M && typeof M.setNight === 'function') M.setNight(s.night);
  const u = M && M.uniforms;
  if (u && u.uNight && typeof u.uNight.value === 'number') u.uNight.value = Math.max(u.uNight.value, s.night);
  // night grade (cool gain / lift, less saturation, no shafts); the world grade is restored by
  // showcase(null) and the sky sets it again on its next refresh
  const gr = G.renderer && G.renderer.grade;
  if (gr && gr.gain && gr.lift) {
    const n = s.night;
    if (!s.grade) s.grade = { exposure: gr.exposure, saturation: gr.saturation, contrast: gr.contrast, rays: gr.rays, gain: gr.gain.clone(), lift: gr.lift.clone(), gamma: gr.gamma.clone(), tint: gr.tint.clone() };
    gr.exposure = 1 + 0.3 * n;
    gr.saturation = 1 - 0.12 * n;
    gr.contrast = 1.04;
    gr.rays = 0;
    gr.gain.setRGB(1 - 0.05 * n, 1 - 0.01 * n, 1 + 0.08 * n);
    gr.lift.setRGB(0, 0.002 * n, 0.012 * n);
    gr.gamma.setRGB(1, 1, 1);
    gr.tint.setRGB(1, 1, 1);
  }
}

/** puts back the world grade saved by applyShowcaseNight */
function restoreShowcaseGrade() {
  const s = showcaseState;
  const gr = G.renderer && G.renderer.grade;
  if (!s.grade || !gr) return;
  gr.exposure = s.grade.exposure;
  gr.saturation = s.grade.saturation;
  gr.contrast = s.grade.contrast;
  gr.rays = s.grade.rays;
  gr.gain.copy(s.grade.gain);
  gr.lift.copy(s.grade.lift);
  gr.gamma.copy(s.grade.gamma);
  gr.tint.copy(s.grade.tint);
  s.grade = null;
}

function focusPoint(out) {
  if (camOverride.active) return out.copy(camOverride.target);
  if (G.player && G.player.pos) return out.copy(G.player.pos);
  if (G.camera) return out.setFromMatrixPosition(G.camera.matrixWorld);
  return out.set(0, 0, 0);
}

function applyCamOverride() {
  const cam = G.camera;
  if (!cam || !camOverride.active) return;
  cam.position.copy(camOverride.pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(camOverride.target);
  cam.updateMatrixWorld();
}

function ensureShowcase() {
  const s = showcaseState;
  if (s.scene) return s;
  s.scene = new THREE.Scene();
  s.scene.name = 'showcase';
  s.scene.background = new THREE.Color(0x59626e);
  s.hemi = new THREE.HemisphereLight(0xffffff, 0x7c8088, 1.15);
  s.scene.add(s.hemi);
  const key = new THREE.DirectionalLight(0xfff4e6, 2.8);
  key.position.set(3.5, 6, 4.5);
  s.scene.add(key);
  s.key = key;
  const rim = new THREE.DirectionalLight(0xbfd8ff, 0.9);
  rim.position.set(-4, 3, -5);
  s.scene.add(rim);
  s.rim = rim;
  s.ground = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x4d5560, roughness: 0.95, metalness: 0 })
  );
  s.scene.add(s.ground);
  s.camera = new THREE.PerspectiveCamera(38, 390 / 844, 0.05, 2000);
  return s;
}

export const debug = registerSystem({
  name: 'debug',
  order: 99,
  runWhenPaused: true,

  /** [{msg, stack, system, t, count}] — any entry fails the smoke test */
  errors: G.errors,

  /**
   * log(tag, ...args) — console.log that is silent in release builds (enabled in dev builds
   * and with `?debug=1`).
   * @param {string} tag
   * @param {...any} args
   */
  log(tag, ...args) {
    if (logEnabled) console.log('[' + tag + ']', ...args);
  },

  /**
   * advance(seconds, {render=true, renderEach=false}) → number of simulated frames. Runs the full
   * game loop synchronously at 60 Hz without touching the wall clock (fixed ticks, physics,
   * updates, jobs); renders one frame at the end unless `render: false`. `renderEach: true`
   * renders every simulated frame (slow in headless tests: recordings, render-dependent
   * systems). While frames run without rendering, `simNoRender` is true: systems that skip work
   * for objects nobody saw (character animation) keep updating what is near the camera.
   * @param {number} seconds
   * @param {{render?: boolean, renderEach?: boolean}} [opts]
   * @returns {number}
   */
  advance(seconds, opts) {
    const n = Math.max(0, Math.round((Number(seconds) || 0) * 60));
    const each = !!(opts && opts.renderEach);
    const prev = this.simNoRender;
    this.simNoRender = !each;
    try {
      for (let i = 0; i < n; i++) {
        G.frame(1 / 60, each);
        if (each) this.renderedFrames++;
      }
    } finally {
      this.simNoRender = prev;
    }
    if (!each && (!opts || opts.render !== false)) this.render();
    return n;
  },

  /** true while advance() runs frames that are not rendered (see advance) */
  simNoRender: false,

  /** frames rendered through the debug API (render(), advance with renderEach) — tests */
  renderedFrames: 0,

  /**
   * seedRandom(seed | null) — tests: replaces Math.random with a seeded generator (mulberry32)
   * so gameplay randomness (ragdoll spin, AI choices, particles) is reproducible from here on;
   * null restores the native Math.random. Returns the active seed or null.
   * @param {number|null} seed
   */
  seedRandom(seed) {
    if (!nativeRandom) nativeRandom = Math.random;
    if (seed === null || seed === undefined || !Number.isFinite(Number(seed))) {
      Math.random = nativeRandom;
      return null;
    }
    let a = Number(seed) >>> 0;
    Math.random = function seededRandom() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return Number(seed) >>> 0;
  },

  /**
   * render() — renders one frame without advancing the simulation (applies the debug camera).
   */
  render() {
    applyCamOverride();
    applyShowcaseNight();
    this.renderedFrames++;
    if (G.renderer && G.renderer.render) {
      try {
        G.renderer.render(0);
      } catch (err) {
        reportError(err, 'renderer', 'render');
      }
    }
  },

  /**
   * settle(maxMs=15000) → number of jobs still pending (0 = settled). Makes sure the chunks
   * around the camera target are requested, then flushes the job queue synchronously.
   * @param {number} [maxMs]
   * @returns {number}
   */
  settle(maxMs = 15000) {
    const t0 = performance.now();
    focusPoint(_v);
    try {
      if (G.chunks && G.chunks.ensureLoadedAround) G.chunks.ensureLoadedAround(_v.x, _v.z);
    } catch (err) {
      reportError(err, 'chunks', 'ensureLoadedAround');
    }
    const left = Math.max(0, maxMs - (performance.now() - t0));
    return G.jobs ? G.jobs.flush(left) : 0;
  },

  /**
   * teleport(x, z, y?) → {x, y, z}. Moves the player (or the camera when there is no player
   * yet) and synchronously loads the surroundings. `y` defaults to the ground height (with a
   * player: the swimming height over deep water; x / z clamped to `CONFIG.WORLD_LIMIT`).
   * @param {number} x
   * @param {number} z
   * @param {number} [y]
   * @returns {{x:number, y:number, z:number}}
   */
  teleport(x, z, y) {
    try {
      if (G.chunks && G.chunks.ensureLoadedAround) G.chunks.ensureLoadedAround(x, z);
    } catch (err) {
      reportError(err, 'chunks', 'ensureLoadedAround');
    }
    let gy = y;
    if (!Number.isFinite(gy)) {
      gy = G.world && G.world.groundAt ? G.world.groundAt(x, z) : NaN;
      if (!Number.isFinite(gy) && G.physics && G.physics.world) {
        _v.set(x, 3000, z);
        const hit = G.physics.raycast(_v, _down, 6000, { groups: G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC });
        gy = hit ? hit.point.y : 0;
      }
      if (!Number.isFinite(gy)) gy = 0;
    }
    if (G.player && typeof G.player.teleport === 'function') {
      // without an explicit y the player picks the height itself (ground, or the water surface
      // over deep water) and clamps to the world limit
      G.player.teleport(x, Number.isFinite(y) ? y : NaN, z);
      const p = G.player.pos;
      if (p && Number.isFinite(p.y)) return { x: p.x, y: p.y, z: p.z };
    } else if (G.camera) {
      const cam = G.camera;
      cam.position.set(x, gy + 3.2, z - 9);
      cam.lookAt(x, gy + 1.2, z);
      cam.updateMatrixWorld();
    }
    return { x, y: gy, z };
  },

  /**
   * setTime(hour) — sets the game clock (0..24).
   * @param {number} hour
   */
  setTime(hour) {
    G.time.setHour(hour);
  },

  /**
   * setWeather(name) — forwards to the weather system when present.
   * @param {string} name
   */
  setWeather(name) {
    const w = G.weather;
    if (!w) return;
    if (typeof w.set === 'function') w.set(name, { instant: true });
    else if (typeof w.setWeather === 'function') w.setWeather(name, { instant: true });
  },

  /**
   * setQuality(level) — 'low' | 'medium' | 'high' | 'ultra'.
   * @param {string} level
   */
  setQuality(level) {
    G.quality.set(level);
  },

  /**
   * cam(px, py, pz, tx, ty, tz) — free camera override for screenshots: places the camera at
   * p looking at t until `camRelease()` (applied after every system's lateUpdate).
   * @param {number} px @param {number} py @param {number} pz
   * @param {number} tx @param {number} ty @param {number} tz
   */
  cam(px, py, pz, tx, ty, tz) {
    camOverride.active = true;
    camOverride.pos.set(px, py, pz);
    camOverride.target.set(tx, ty, tz);
    applyCamOverride();
  },

  /**
   * camRelease() — removes the camera override.
   */
  camRelease() {
    camOverride.active = false;
  },

  /** camActive → true while the debug camera override is on. */
  get camActive() {
    return camOverride.active;
  },

  /**
   * spawnVehicle(id, opts?) → Vehicle | null. Spawns in front of the focus point by default.
   * @param {string} id
   * @param {object} [opts]
   * @returns {any}
   */
  spawnVehicle(id, opts) {
    if (!G.vehicles || typeof G.vehicles.spawn !== 'function') return null;
    const o = Object.assign({}, opts);
    if (!o.pos) {
      focusPoint(_v);
      o.pos = { x: _v.x + 4, y: _v.y + 0.5, z: _v.z + 4 };
    }
    return G.vehicles.spawn(id, o);
  },

  /**
   * enterVehicle(vehicle) — puts the player into the driver seat instantly.
   * @param {any} vehicle
   */
  enterVehicle(vehicle) {
    if (G.player && typeof G.player.enterVehicle === 'function' && vehicle) G.player.enterVehicle(vehicle, 0, { instant: true });
  },

  /**
   * spawnNpc(opts?) → Npc | null.
   * @param {object} [opts]
   * @returns {any}
   */
  spawnNpc(opts) {
    if (!G.npcs || typeof G.npcs.spawn !== 'function') return null;
    const o = Object.assign({}, opts);
    if (!o.pos) {
      focusPoint(_v);
      o.pos = { x: _v.x + 2, y: _v.y, z: _v.z + 3 };
    }
    return G.npcs.spawn(o);
  },

  /**
   * give(item, n=1) — gives an inventory item ('money' adds yen).
   * @param {string} item
   * @param {number} [n]
   */
  give(item, n = 1) {
    if (item === 'money') {
      if (G.economy && typeof G.economy.add === 'function') G.economy.add(n, 'debug');
      return;
    }
    if (G.inventory && typeof G.inventory.give === 'function') G.inventory.give(item, n);
  },

  /**
   * showcase(object3d | null, {distance, yaw=0.7, pitch=0.28, bg, ground=true, ui=false, time}) →
   * {scene, camera}. Isolated model viewer: renders only `object3d` in a neutral studio through
   * the normal pipeline (models face +Z, so yaw 0 looks at the front); the HUD is hidden unless
   * `ui: true`. `time: 'night' | 'dusk' | 'day' | hour` gives a night look — dimmed, moonlit
   * studio lights, darker backdrop, environment turned down and the night-lit emissives
   * (G.materials night factor: windows, lamps, signs) switched on — to check lamps and
   * emissives. `showcase(null)` restores the world view and puts the object back where it was.
   * @param {THREE.Object3D|null} object3d
   * @param {{distance?: number, yaw?: number, pitch?: number, bg?: number|string, ground?: boolean, ui?: boolean, time?: string|number}} [opts]
   * @returns {{scene: THREE.Scene, camera: THREE.PerspectiveCamera}|null}
   */
  showcase(object3d, opts) {
    const s = showcaseState;
    if (s.object) {
      if (s.scene) s.scene.remove(s.object);
      if (s.prevParent) s.prevParent.add(s.object);
      s.object = null;
      s.prevParent = null;
    }
    const uiRoot = typeof document !== 'undefined' ? document.getElementById('ui') : null;
    restoreShowcaseGrade();
    if (!object3d) {
      // the sky sets the world's night factor again on the next update
      s.night = 0;
      if (G.renderer) G.renderer.setOverride(null, null);
      if (uiRoot) uiRoot.style.visibility = '';
      return null;
    }
    ensureShowcase();
    const o = opts || {};
    // the HUD / touch controls would cover the model
    if (uiRoot) uiRoot.style.visibility = o.ui === true ? '' : 'hidden';
    s.prevParent = object3d.parent || null;
    s.object = object3d;
    s.scene.add(object3d);
    s.night = showcaseNight(o.time);
    s.scene.background.set(o.bg !== undefined ? o.bg : s.night > 0 ? _ca.set(0x59626e).lerp(_cb.set(0x0b1020), s.night).getHex() : 0x59626e);
    if (G.renderer) {
      try {
        s.scene.environment = G.renderer.getDefaultEnvironment();
      } catch (err) {
        reportError(err, 'debug', 'showcase.env');
      }
    }
    object3d.updateMatrixWorld(true);
    _box.setFromObject(object3d);
    if (_box.isEmpty()) _box.set(_v.set(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    _box.getBoundingSphere(_sphere);
    const radius = Math.max(0.05, _sphere.radius);
    const cam = s.camera;
    const aspect = G.renderer ? G.renderer.width / G.renderer.height : 390 / 844;
    cam.aspect = aspect;
    const vHalf = (cam.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * aspect);
    const fit = radius / Math.sin(Math.min(vHalf, hHalf));
    const dist = o.distance > 0 ? o.distance : fit * 1.08;
    const yaw = o.yaw !== undefined ? o.yaw : 0.7;
    const pitch = o.pitch !== undefined ? o.pitch : 0.28;
    cam.position.set(
      _sphere.center.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      _sphere.center.y + Math.sin(pitch) * dist,
      _sphere.center.z + Math.cos(yaw) * Math.cos(pitch) * dist
    );
    cam.near = Math.max(0.02, dist * 0.01);
    cam.far = dist * 20 + radius * 10;
    cam.lookAt(_sphere.center);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    s.ground.visible = o.ground !== false;
    s.ground.position.set(_sphere.center.x, _box.min.y - 0.002, _sphere.center.z);
    s.ground.scale.setScalar(radius * 6);
    s.ground.material.color.copy(s.scene.background).multiplyScalar(s.night > 0 ? 1.6 : 0.82);
    applyStudioLight(s);
    applyShowcaseNight();
    if (G.renderer) G.renderer.setOverride(s.scene, cam);
    return { scene: s.scene, camera: cam };
  },

  /**
   * stats() → {fps, frameMs, cpuMs, drawCalls, tris, programs, textures, geometries, bodies,
   * activeBodies, colliders, entities, npcs, vehicles, chunks, jobs, heapMB, errors, quality,
   * pixelRatio, frame, tick, hour}. Plain numbers — safe to JSON.stringify.
   * @returns {object}
   */
  stats() {
    const info = G.renderer && G.renderer.info ? G.renderer.info() : null;
    const phys = G.physics && G.physics.stats ? G.physics.stats() : null;
    let heapMB = 0;
    try {
      if (performance.memory) heapMB = Math.round((performance.memory.usedJSHeapSize / 1048576) * 10) / 10;
    } catch (_) {
      /* ignore */
    }
    const count = (sys, type) => {
      if (sys && sys.list && typeof sys.list.length === 'number') return sys.list.length;
      return G.entities ? G.entities.byType(type).size : 0;
    };
    return {
      fps: Math.round(G.perf.fps * 10) / 10,
      frameMs: Math.round(G.perf.frameMs * 100) / 100,
      cpuMs: Math.round(G.perf.cpuMs * 100) / 100,
      drawCalls: info ? info.drawCalls : 0,
      tris: info ? info.tris : 0,
      programs: info ? info.programs : 0,
      textures: info ? info.textures : 0,
      geometries: info ? info.geometries : 0,
      bodies: phys ? phys.bodies : 0,
      activeBodies: phys ? phys.active : 0,
      colliders: phys ? phys.colliders : 0,
      entities: G.entities ? G.entities.count : 0,
      npcs: count(G.npcs, 'npc'),
      vehicles: count(G.vehicles, 'vehicle'),
      chunks: G.chunks && typeof G.chunks.loadedCount === 'number' ? G.chunks.loadedCount : 0,
      jobs: G.jobs ? G.jobs.pending : 0,
      heapMB,
      errors: G.errors.length,
      quality: G.quality ? G.quality.level : '',
      pixelRatio: G.renderer ? Math.round(G.renderer.pixelRatio * 100) / 100 : 1,
      frame: G.time.frame,
      tick: G.time.tick,
      hour: Math.round(G.time.hour * 100) / 100,
    };
  },

  /**
   * screenStats() → {width, height, mean, std, distinct}. Renders a frame and measures the
   * canvas content (luma mean / standard deviation 0..255, number of distinct sampled colours).
   * Used by the smoke test to prove that something was drawn.
   * @returns {{width:number, height:number, mean:number, std:number, distinct:number}}
   */
  screenStats() {
    const out = { width: 0, height: 0, mean: 0, std: 0, distinct: 0 };
    const canvas = G.renderer && G.renderer.canvas;
    if (!canvas) return out;
    this.render();
    const w = 48;
    const h = Math.max(8, Math.round((w * canvas.height) / Math.max(1, canvas.width)));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let sum2 = 0;
    const seen = new Set();
    const n = w * h;
    for (let i = 0; i < d.length; i += 4) {
      const l = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
      sum += l;
      sum2 += l * l;
      seen.add(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
    }
    out.width = canvas.width;
    out.height = canvas.height;
    out.mean = Math.round((sum / n) * 100) / 100;
    out.std = Math.round(Math.sqrt(Math.max(0, sum2 / n - (sum / n) * (sum / n))) * 100) / 100;
    out.distinct = seen.size;
    return out;
  },

  /**
   * register(name, fn) — adds a module specific helper as `G.debug[name]` (core helpers cannot
   * be overwritten).
   * @param {string} name
   * @param {Function} fn
   */
  register(name, fn) {
    if (CORE_NAMES.has(name)) {
      console.warn('[MUGEN] debug.register: "' + name + '" is a core helper and cannot be replaced');
      return;
    }
    this[name] = fn;
  },

  /**
   * resetState() — tests: emits `debug:resetState` so modules drop persistent gameplay state
   * that would leak from one smoke scenario into the next (e.g. npc district reputation). The
   * smoke harness calls it after every scenario (h.reset()). Listeners must only reset
   * bookkeeping, never despawn or rebuild the world.
   */
  resetState() {
    if (G.events && G.events.emit) G.events.emit('debug:resetState', {});
  },

  /**
   * clearErrors(match?) → number removed. Forgets recorded errors: all of them, or only those
   * matching a RegExp / substring / predicate (tests that provoke errors on purpose).
   * @param {RegExp|string|((e: object) => boolean)} [match]
   * @returns {number}
   */
  clearErrors(match) {
    return clearErrors(match);
  },

  init() {
    logEnabled = G.flags.dev || G.flags.debug;
    if (G.flags.debug) this.setOverlay(true);
    if (G.flags.dev && !G.flags.test) {
      window.addEventListener('keydown', (e) => {
        if (e.code === 'Backquote') this.setOverlay(!overlay);
      });
    }
  },

  start() {
    const f = G.flags;
    if (f.time !== null) this.setTime(f.time);
    if (f.weather !== null) this.setWeather(f.weather);
    if (f.pos !== null) this.teleport(f.pos[0], f.pos[1], f.pos.length > 2 ? f.pos[2] : undefined);
  },

  /**
   * setOverlay(on) — shows / hides the on-screen statistics overlay.
   * @param {boolean} on
   */
  setOverlay(on) {
    if (on && !overlay) {
      overlay = document.createElement('div');
      overlay.style.cssText =
        'position:absolute;left:50%;top:calc(var(--sat,0px) + 4px);transform:translateX(-50%);z-index:90;pointer-events:none;' +
        'font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;color:#9effc0;background:rgba(0,0,0,.55);padding:4px 8px;' +
        'border-radius:6px;white-space:pre;text-align:left';
      (document.getElementById('game') || document.body).appendChild(overlay);
    } else if (!on && overlay) {
      overlay.remove();
      overlay = null;
    }
  },

  lateUpdate(dt) {
    if (camOverride.active) applyCamOverride();
    applyShowcaseNight();
    if (!overlay) return;
    overlayTimer -= G.time.realDt || dt;
    if (overlayTimer > 0) return;
    overlayTimer = 0.5;
    const s = this.stats();
    overlay.textContent =
      s.fps.toFixed(0) + ' fps  ' + s.frameMs.toFixed(1) + ' ms  cpu ' + s.cpuMs.toFixed(1) + '\n' +
      'draw ' + s.drawCalls + '  tris ' + (s.tris / 1000).toFixed(0) + 'k  q ' + s.quality + ' @' + s.pixelRatio + '\n' +
      'bodies ' + s.activeBodies + '/' + s.bodies + '  ent ' + s.entities + '  jobs ' + s.jobs + '  err ' + s.errors;
  },
});

for (const k of Object.keys(debug)) CORE_NAMES.add(k);
['errors', 'camActive'].forEach((k) => CORE_NAMES.add(k));

export default debug;
