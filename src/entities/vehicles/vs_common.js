// MUGEN CITY — shared helpers for the special vehicle controllers (module vspecial):
// boat.js, heli.js, plane.js. Pure helpers, no system.
//
//   GRAV, GB                         gravity magnitude (m/s²), collision group bits
//   waterLevelAt(x, z)               water surface with waves (sea / lake), -Infinity on land
//   groundAt(x, z)                   walkable ground height (terrain, roads, decks)
//   BodyFrame                        reads a Rapier body into a world basis + body-frame rates
//   rateImpulse(body, frame, I, ...) angular velocity change in body axes → torque impulse
//   makeHud(vehicle) / fillHud(...)  vehicle.hud readout shared by the HUD and AI
//   ButtonLabel                      special1 label on the touch pad while the player drives
//   isPlayerDriver(v), cameraForward(out), playerControlsVehicle(v)
//
// Body axes follow the model convention: +X = vehicle LEFT, +Y up, +Z forward. Rates in body
// axes: wx > 0 pitches the nose DOWN, wy > 0 turns LEFT, wz > 0 rolls RIGHT (right wing down).

import * as THREE from 'three';
import { G } from '../../core/game.js';
import { CONFIG } from '../../core/config.js';

export const GRAV = Math.abs(CONFIG.GRAVITY || -14.7);
export const KMH = 3.6;

/** physics collision group bits (mirrors G.physics.GROUPS) */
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
export const SOLID = GB.TERRAIN | GB.STATIC;
export const SOLID_ALL = GB.TERRAIN | GB.STATIC | GB.VEHICLE | GB.PROP;

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth01 = (x) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** approach(cur, target, maxDelta) */
export const approach = (c, t, d) => (c < t ? Math.min(t, c + d) : Math.max(t, c - d));
/** wrap an angle to (-π, π] */
export function wrapPi(a) {
  a %= Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}
/** finite number or the fallback */
export const fin = (x, f) => (Number.isFinite(x) ? x : f);

/** water surface (sea with waves / lake level) at x, z; -Infinity on dry land */
export function waterLevelAt(x, z) {
  const w = G.water;
  if (w && typeof w.levelAt === 'function') {
    const l = w.levelAt(x, z);
    if (l === l) return l;
  }
  const world = G.world;
  if (world && typeof world.waterLevelAt === 'function') {
    const l = world.waterLevelAt(x, z);
    return l === l ? l : -Infinity;
  }
  return -Infinity;
}

/** walkable ground height (terrain + roads + bridge decks), 0 when the world is missing */
export function groundAt(x, z) {
  const w = G.world;
  if (!w) return 0;
  const g = typeof w.groundAt === 'function' ? w.groundAt(x, z) : typeof w.heightAt === 'function' ? w.heightAt(x, z) : 0;
  return Number.isFinite(g) ? g : 0;
}

// ---------------------------------------------------------------------------------------------
// body frame

const _bt = { x: 0, y: 0, z: 0 };
const _br = { x: 0, y: 0, z: 0, w: 1 };

/**
 * BodyFrame — per-controller scratch with the body state of the current tick:
 * pos (origin), com, quat, ax (left), ay (up), az (forward), vel, ang (world), body-frame
 * linear u (forward), vl (left), vu (up) and angular wx, wy, wz, plus bank (+ = right wing
 * down), pitch (+ = nose up), heading (yaw, model convention) and speed.
 */
export class BodyFrame {
  constructor() {
    this.pos = new THREE.Vector3();
    this.com = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.ax = new THREE.Vector3(1, 0, 0);
    this.ay = new THREE.Vector3(0, 1, 0);
    this.az = new THREE.Vector3(0, 0, 1);
    this.vel = new THREE.Vector3();
    this.ang = new THREE.Vector3();
    this.u = 0;
    this.vl = 0;
    this.vu = 0;
    this.wx = 0;
    this.wy = 0;
    this.wz = 0;
    this.bank = 0;
    this.pitch = 0;
    this.heading = 0;
    this.speed = 0;
  }

  read(body) {
    const t = body.translation(_bt);
    this.pos.set(t.x, t.y, t.z);
    const c = body.worldCom(_bt);
    this.com.set(c.x, c.y, c.z);
    const r = body.rotation(_br);
    this.quat.set(r.x, r.y, r.z, r.w);
    const x = r.x;
    const y = r.y;
    const z = r.z;
    const w = r.w;
    this.ax.set(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y));
    this.ay.set(2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x));
    this.az.set(2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y));
    const v = body.linvel(_bt);
    this.vel.set(v.x, v.y, v.z);
    const a = body.angvel(_bt);
    this.ang.set(a.x, a.y, a.z);
    this.u = this.vel.dot(this.az);
    this.vl = this.vel.dot(this.ax);
    this.vu = this.vel.dot(this.ay);
    this.wx = this.ang.dot(this.ax);
    this.wy = this.ang.dot(this.ay);
    this.wz = this.ang.dot(this.az);
    this.bank = Math.asin(clamp(this.ax.y, -1, 1));
    this.pitch = Math.asin(clamp(this.az.y, -1, 1));
    this.heading = Math.atan2(this.az.x, this.az.z);
    this.speed = this.vel.length();
    return this;
  }

  /** body-frame vector → world (out) */
  toWorld(lx, ly, lz, out) {
    return out.set(
      this.ax.x * lx + this.ay.x * ly + this.az.x * lz,
      this.ax.y * lx + this.ay.y * ly + this.az.y * lz,
      this.ax.z * lx + this.ay.z * ly + this.az.z * lz
    );
  }

  /** model-space point → world (out) */
  point(lx, ly, lz, out) {
    this.toWorld(lx, ly, lz, out);
    return out.add(this.pos);
  }

  /** velocity of the world point p (out) */
  pointVel(p, out) {
    const rx = p.x - this.com.x;
    const ry = p.y - this.com.y;
    const rz = p.z - this.com.z;
    const a = this.ang;
    return out.set(this.vel.x + a.y * rz - a.z * ry, this.vel.y + a.z * rx - a.x * rz, this.vel.z + a.x * ry - a.y * rx);
  }
}

const _ti = { x: 0, y: 0, z: 0 };
const _ii = { x: 0, y: 0, z: 0 };

/**
 * rateImpulse(body, frame, inertia {x,y,z}, dwx, dwy, dwz) — applies the torque impulse that
 * changes the body-frame angular velocity by (dwx, dwy, dwz).
 */
export function rateImpulse(body, f, I, dwx, dwy, dwz) {
  const jx = I.x * dwx;
  const jy = I.y * dwy;
  const jz = I.z * dwz;
  _ti.x = f.ax.x * jx + f.ay.x * jy + f.az.x * jz;
  _ti.y = f.ax.y * jx + f.ay.y * jy + f.az.y * jz;
  _ti.z = f.ax.z * jx + f.ay.z * jy + f.az.z * jz;
  if (_ti.x === _ti.x && _ti.y === _ti.y && _ti.z === _ti.z) body.applyTorqueImpulse(_ti, true);
}

/** impulse (world vector) at the centre of mass */
export function impulse(body, x, y, z) {
  if (!(x === x && y === y && z === z)) return;
  _ii.x = x;
  _ii.y = y;
  _ii.z = z;
  body.applyImpulse(_ii, true);
}

const _ip = { x: 0, y: 0, z: 0 };
/** impulse (world vector) at a world point */
export function impulseAt(body, x, y, z, p) {
  if (!(x === x && y === y && z === z)) return;
  _ii.x = x;
  _ii.y = y;
  _ii.z = z;
  _ip.x = p.x;
  _ip.y = p.y;
  _ip.z = p.z;
  body.applyImpulseAtPoint(_ii, _ip, true);
}

/** principal inertia {x,y,z} of the body (local frame), never 0 */
export function inertiaOf(body, mass) {
  let I = null;
  try {
    I = body.principalInertia();
  } catch (_) {
    I = null;
  }
  const m = mass || 1000;
  return {
    x: I && I.x > 1 ? I.x : m * 2,
    y: I && I.y > 1 ? I.y : m * 2,
    z: I && I.z > 1 ? I.z : m * 2,
  };
}

// ---------------------------------------------------------------------------------------------
// HUD / player helpers

/** vehicle.hud readout object */
export function makeHud() {
  return { altitude: 0, agl: 0, airspeed: 0, vspeed: 0, heading: 0, throttle: 0, gear: 1, rotorRpm: 0, stall: false, flaps: 0, boost: 0, depth: 0 };
}

/** heading in compass degrees (0 = north = −Z, 90 = east) from a model yaw */
export function compass(yaw) {
  let h = (-yaw * 180) / Math.PI + 180;
  h %= 360;
  return h < 0 ? h + 360 : h;
}

export function isPlayerDriver(v) {
  return !!G.player && v.driver === G.player;
}

/** true while the player drives v and the controls are live (no menu, not cutscene) */
export function playerControls(v) {
  const p = G.player;
  return !!p && v.driver === p && p.controlEnabled !== false && G.input && G.input.context !== 'menu';
}

/** camera forward (world) → out */
export function cameraForward(out) {
  const rig = G.cameraRig;
  if (rig && typeof rig.getForward === 'function') {
    try {
      rig.getForward(out);
      if (out.lengthSq() > 0.01) return out.normalize();
    } catch (_) {
      /* fall through */
    }
  }
  if (G.camera) return G.camera.getWorldDirection(out);
  return out.set(0, 0, 1);
}

/**
 * ButtonLabel — shows / relabels a touch button (`special1`) while the player drives the
 * vehicle; hides it again when the player leaves. update(v, label, icon) per frame.
 */
export class ButtonLabel {
  constructor(button) {
    this.button = button;
    this.key = '';
    this.shown = false;
  }

  update(v, label, icon) {
    const want = isPlayerDriver(v) && !!label;
    const key = want ? label + '|' + icon : '';
    if (key === this.key) return;
    this.key = key;
    const input = G.input;
    if (!input || typeof input.setActionLabel !== 'function') return;
    try {
      if (want) input.setActionLabel(this.button, { label, icon, visible: true, enabled: true });
      else if (this.shown) input.setActionLabel(this.button, null);
    } catch (_) {
      /* ui problem */
    }
    this.shown = want;
  }

  clear() {
    if (!this.shown) return;
    this.shown = false;
    this.key = '';
    try {
      if (G.input && G.input.setActionLabel) G.input.setActionLabel(this.button, null);
    } catch (_) {
      /* ui problem */
    }
  }
}

/** button state of the player's input (edges are frame based: read in update()) */
export function btn(name) {
  const input = G.input;
  if (!input || typeof input.btn !== 'function') return null;
  try {
    return input.btn(name);
  } catch (_) {
    return null;
  }
}

/** distance² from the camera (or the player) */
export function camDist2(p) {
  const c = G.camera ? G.camera.position : G.player ? G.player.pos : null;
  if (!c) return 0;
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  const dz = p.z - c.z;
  return dx * dx + dy * dy + dz * dz;
}

/** stimulus helper (allocation-free payload) */
const stim = { kind: '', pos: null, radius: 0, intensity: 0, source: null };
export function stimulus(kind, pos, radius, intensity, source) {
  stim.kind = kind;
  stim.pos = pos;
  stim.radius = radius;
  stim.intensity = intensity;
  stim.source = source || null;
  G.events.emit('stimulus', stim);
}

export function play(name, pos, volume, pitch) {
  const a = G.audio;
  if (!a || typeof a.play !== 'function') return null;
  try {
    return a.play(name, { pos, volume: volume === undefined ? 1 : volume, pitch: pitch === undefined ? 1 : pitch });
  } catch (_) {
    return null;
  }
}

export function burst(preset, pos, opts) {
  const p = G.particles;
  if (!p || typeof p.emit !== 'function') return;
  try {
    p.emit(preset, pos, opts);
  } catch (_) {
    /* fx problem */
  }
}

/** continuous particle emitter or null */
export function emitter(preset, opts) {
  const p = G.particles;
  if (!p || typeof p.emitter !== 'function') return null;
  try {
    return p.emitter(preset, opts) || null;
  } catch (_) {
    return null;
  }
}

/** ribbon trail or null */
export function trail(opts) {
  const fx = G.fx;
  if (!fx || typeof fx.trail !== 'function') return null;
  try {
    return fx.trail(opts) || null;
  } catch (_) {
    return null;
  }
}

export function stopHandle(h) {
  if (h && typeof h.stop === 'function') {
    try {
      h.stop();
    } catch (_) {
      /* ignore */
    }
  }
  return null;
}

/** list of the vspecial controller instances alive (debug / tests) */
export const live = new Set();

/**
 * edgeHeading(x, z, vx, vz) → heading (model yaw) back toward the island when an aircraft is
 * within ~1 km of the soft world edge and flying outward, else NaN (the edge would brake it hard).
 */
export function edgeHeading(x, z, vx, vz) {
  const lim = (CONFIG.WORLD_LIMIT || 8160) - (CONFIG.WORLD_EDGE_ZONE || 200) - 900;
  const out = (Math.abs(x) > lim && x * vx > 0) || (Math.abs(z) > lim && z * vz > 0);
  return out ? Math.atan2(-x, -z) : NaN;
}
