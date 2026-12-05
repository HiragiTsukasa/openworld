// MUGEN CITY — vehicle runtime shared helpers (module vphys). Pure helpers, no system.
//
// Shared scratch objects, stimulus / event helpers, collision-group bits, surface traction table
// and small math used by vehicle.js, veh_damage.js, car.js, bike.js and veh_fx.js.

import * as THREE from 'three';
import { G } from '../../core/game.js';

/** physics collision group bits (mirrors G.physics.GROUPS; constant so hot code needs no lookup) */
export const GB = {
  TERRAIN: 0x0001,
  STATIC: 0x0002,
  VEHICLE: 0x0004,
  CHARACTER: 0x0008,
  PROP: 0x0010,
  DEBRIS: 0x0020,
  PROJECTILE: 0x0040,
  SENSOR: 0x0080,
  RAGDOLL: 0x0100,
  PLAYER: 0x0200,
};

export const DOWN = Object.freeze({ x: 0, y: -1, z: 0 });
export const KMH = 3.6;

/**
 * Traction multiplier per `G.world.surfaceAt` kind (dry). Wet roads are blended towards
 * `WET_ROAD`, snow weather towards `SNOW`. Order: asphalt > wet > dirt > grass > sand > snow.
 */
export const SURFACE_GRIP = {
  road: 1,
  asphalt: 1,
  concrete: 0.97,
  sidewalk: 0.96,
  wood: 0.86,
  rock: 0.82,
  gravel: 0.74,
  dirt: 0.72,
  farmland: 0.66,
  grass: 0.64,
  mud: 0.52,
  sand: 0.56,
  snow: 0.44,
  ice: 0.25,
  water: 0.4,
};
export const WET_ROAD = 0.8;
export const SNOW_COVER = 0.5;

/** particle preset per surface kind for wheel dust (null = tyre smoke only when sliding) */
export const SURFACE_DUST = {
  dirt: 'dirt',
  farmland: 'dirt',
  gravel: 'dust',
  grass: 'leaf',
  mud: 'dirt',
  sand: 'sand',
  snow: 'snow_puff',
  water: 'splash',
};

/** true for surfaces that leave dust clouds even without sliding */
export const LOOSE_SURFACE = { dirt: 1, farmland: 1, gravel: 1, mud: 1, sand: 1, snow: 1 };

const stimulusPayload = { kind: '', pos: null, radius: 0, intensity: 0, source: null };

/** emitStimulus(kind, pos, radius, intensity, source) — reuses one payload object (§13). */
export function emitStimulus(kind, pos, radius, intensity, source) {
  stimulusPayload.kind = kind;
  stimulusPayload.pos = pos;
  stimulusPayload.radius = radius;
  stimulusPayload.intensity = intensity;
  stimulusPayload.source = source || null;
  G.events.emit('stimulus', stimulusPayload);
}

/** play(name, opts) → audio handle or null (never throws). */
export function playSound(name, pos, volume, pitch, loop) {
  const a = G.audio;
  if (!a || typeof a.play !== 'function') return null;
  soundOpts.pos = pos || null;
  soundOpts.volume = volume === undefined ? 1 : volume;
  soundOpts.pitch = pitch === undefined ? 1 : pitch;
  soundOpts.loop = !!loop;
  try {
    return a.play(name, soundOpts) || null;
  } catch (_) {
    return null;
  }
}
const soundOpts = { pos: null, volume: 1, pitch: 1, loop: false };

/** stopSound(handle, fade) — null-safe. */
export function stopSound(h, fade) {
  if (h && typeof h.stop === 'function') {
    try {
      h.stop(fade === undefined ? 0.15 : fade);
    } catch (_) {
      /* ignore */
    }
  }
  return null;
}

const emitOpts = { dir: null, velocity: null, count: 0, scale: 1, color: undefined, normal: null };

/** burst(preset, pos, count, scale, dir, velocity) — G.particles.emit with a reused options object. */
export function burst(preset, pos, count, scale, dir, velocity) {
  const p = G.particles;
  if (!p || typeof p.emit !== 'function') return;
  emitOpts.dir = dir || null;
  emitOpts.normal = dir || null;
  emitOpts.velocity = velocity || null;
  emitOpts.count = count || 0;
  emitOpts.scale = scale === undefined ? 1 : scale;
  try {
    p.emit(preset, pos, emitOpts);
  } catch (_) {
    /* fx module problem: never break the vehicle */
  }
}

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** approach(cur, target, rate*dt) — linear move towards target. */
export function approach(cur, target, step) {
  const d = target - cur;
  return d > step ? cur + step : d < -step ? cur - step : target;
}

/** damp(cur, target, lambda, dt) — exponential smoothing. */
export function damp(cur, target, lambda, dt) {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

/** quaternion helpers on plain {x,y,z,w} (Rapier) or THREE.Quaternion */
export function qForward(q, out) {
  out.x = 2 * (q.x * q.z + q.w * q.y);
  out.y = 2 * (q.y * q.z - q.w * q.x);
  out.z = 1 - 2 * (q.x * q.x + q.y * q.y);
  return out;
}
export function qUp(q, out) {
  out.x = 2 * (q.x * q.y - q.w * q.z);
  out.y = 1 - 2 * (q.x * q.x + q.z * q.z);
  out.z = 2 * (q.y * q.z + q.w * q.x);
  return out;
}
/** vehicle LEFT axis (model +X) */
export function qLeft(q, out) {
  out.x = 1 - 2 * (q.y * q.y + q.z * q.z);
  out.y = 2 * (q.x * q.y + q.w * q.z);
  out.z = 2 * (q.x * q.z - q.w * q.y);
  return out;
}

/** yawQuat(yaw, out) → {x,y,z,w} rotation about +Y */
export function yawQuat(yaw, out) {
  const h = yaw * 0.5;
  out.x = 0;
  out.y = Math.sin(h);
  out.z = 0;
  out.w = Math.cos(h);
  return out;
}

/** distance² on the ground plane */
export function dist2XZ(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

/** listener position for audio / fx culling: camera when available, else the player */
export function viewPos() {
  const c = G.camera;
  if (c && c.position) return c.position;
  const p = G.player;
  return p && p.pos ? p.pos : ZERO3;
}
export const ZERO3 = new THREE.Vector3();

/**
 * zoneOf(localX, localY, localZ, dims) → 'front' | 'rear' | 'left' | 'right' | 'roof'.
 * Model space: +Z forward, +X = vehicle LEFT.
 */
export function zoneOf(lx, ly, lz, dims) {
  if (ly > dims.height * 0.82) return 'roof';
  const fz = Math.abs(lz) / Math.max(0.5, dims.length * 0.5);
  const fx = Math.abs(lx) / Math.max(0.3, dims.width * 0.5);
  if (fz * 1.15 >= fx) return lz >= 0 ? 'front' : 'rear';
  return lx >= 0 ? 'left' : 'right';
}

/** true when the def describes a two-wheeler */
export function isTwoWheeler(def) {
  return def.class === 'bike' || def.class === 'bicycle';
}

/** ground height helper: world ground, else a physics ray, else the fallback */
const _gv = new THREE.Vector3();
export function groundHeight(x, z, fallback) {
  const world = G.world;
  if (world && typeof world.groundAt === 'function') {
    const y = world.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  const ph = G.physics;
  if (ph && ph.raycast) {
    _gv.set(x, (Number.isFinite(fallback) ? fallback : 0) + 80, z);
    const hit = ph.raycast(_gv, DOWN, 600, { groups: GB.TERRAIN | GB.STATIC });
    if (hit) return hit.point.y;
  }
  return Number.isFinite(fallback) ? fallback : 0;
}
