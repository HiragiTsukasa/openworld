// MUGEN CITY — player internals shared by player.js and its helper files (module `player`).
//
// Not a system. `S` holds the controller's private runtime state (commanded velocity, timers,
// capsule, platform, climb path ...) so the helper files (player_move.js, player_vehicle.js,
// player_ragdoll.js, player_combat.js, player_parachute.js) can share it without exposing it on
// G.player. Everything here is allocation-free at run time (temps are module-level).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';

/** tuning constants (metres, seconds, m/s at scale 1) */
export const C = {
  RADIUS: 0.3,
  HEIGHT: 1.75,
  CROUCH_HEIGHT: 1.15,
  SKIN: 0.02,
  STEP: 0.45,
  SNAP: 0.4,
  WALK: 2.0,
  RUN: 5.4,
  SPRINT: 8.4,
  CROUCH: 1.8,
  AIM: 2.9,
  SWIM: 2.3,
  SWIM_FAST: 3.8,
  DIVE: 2.6,
  JUMP: 1.3, // full jump height (button held)
  COYOTE: 0.15,
  JUMP_BUFFER: 0.14,
  SWIM_DEPTH: 1.38, // feet below the surface while swimming
  SWIM_ENTER: 1.3, // water depth over the feet that starts swimming
  SWIM_LEAVE: 1.0,
  GRAVITY: CONFIG.GRAVITY,
  LIMIT: CONFIG.WORLD_LIMIT,
  RESPAWN_SEC: 4.6,
  VAULT_MIN: 0.48,
  VAULT_MAX: 1.3,
  MANTLE_MAX: 2.4,
};

/** private runtime state of the controller */
export const S = {
  controller: null,
  collider: null,
  moveGroups: 0,
  ghostGroups: 0,
  queryGroups: 0,
  // commanded velocity (m/s): horizontal kept separately from the measured `velocity`
  vx: 0,
  vy: 0,
  vz: 0,
  speed: 0, // scalar ground speed along the facing
  airTime: 0,
  coyote: 0,
  jumpBuffer: 0,
  jumpHeld: false,
  jumping: false,
  superJumping: false,
  fallSpeed: 0,
  fallStartY: 0,
  downBlocked: 0, // consecutive ticks a downward move achieved (almost) nothing without KCC ground
  edgeGround: false, // grounded by the edge / support fallback, not by the KCC
  swimLift: 0, // visual lift of the swimming body (m), player.update
  fallGrace: 0,
  stateTime: 0,
  // stamina
  exhausted: false,
  staminaDelay: 0,
  sprintLock: false,
  // health regeneration
  sinceDamage: 99,
  flash: 0,
  // ground / platform
  groundNormal: new THREE.Vector3(0, 1, 0),
  groundEntity: null,
  groundBody: null,
  platform: null, // rigid body carrying the player
  platformVel: new THREE.Vector3(),
  platformYawRate: 0,
  lastPlatform: null,
  // capsule shape currently applied
  shapeScale: 1,
  shapeCrouch: false,
  centerY: C.HEIGHT / 2, // body translation = feet + centerY + SKIN
  // vehicle bookkeeping
  exitGrace: 0,
  lastVehicle: null,
  enterAnim: null,
  exitBlend: 0,
  exitFrom: new THREE.Vector3(),
  driveBy: 0,
  // animation
  animState: 'idle',
  emoteTimer: 0,
  landTimer: 0,
  footPhase: 0,
  footTimer: 0,
  // flows
  flowTimer: 0,
  flowStep: 0,
  // misc
  districtTimer: 0,
  district: null,
  districtPending: null,
  districtPendingT: 0,
  saved: null,
  deferLoad: false,
  bumpCooldown: 0,
  aimStimTimer: 0,
  hitCooldown: 0,
  rippleTimer: 0,
  bubbleTimer: 0,
  diveHint: false,
  // input / locomotion scratch
  inputBlock: 0,
  wishX: 0,
  wishZ: 1,
  wishMag: 0,
  stickX: 0,
  stickY: 0,
  pushX: 0,
  pushZ: 0,
  blocked: false,
  pushing: null,
  pushAnim: false,
  sliding: false,
  diving: false,
  drownTimer: 0,
  swimSound: 0,
  lockManual: false,
  chuteSpeed: 0,
  chuteT: 0,
  chuteTurn: 0,
  sitting: false,
  sitEntity: null,
  sitT: 0,
  emoteName: '',
  hitDir: new THREE.Vector3(),
  slowRelease: null,
  carryBody: null,
  punchGuard: 0,
};

/** last position where the player stood (on foot, grounded) or swam: what saves keep */
export const lastSafe = { x: 0, y: 0, z: 0, yaw: 0, valid: false, t: 0 };

/** interpolation start (previous fixed tick) */
export const prevPos = new THREE.Vector3();
/** knock-down velocity (ragdoll impulse) */
export const knock = new THREE.Vector3();

export const DOWN = { x: 0, y: -1, z: 0 };
export const UP = { x: 0, y: 1, z: 0 };

// scratch objects (never kept across calls)
export const T = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  v4: new THREE.Vector3(),
  q1: new THREE.Quaternion(),
  q2: new THREE.Quaternion(),
  m1: new THREE.Matrix4(),
  e1: new THREE.Euler(),
  r: { x: 0, y: 0, z: 0 },
  r2: { x: 0, y: 0, z: 0 },
  near: [],
};

const stimulusEvent = { kind: '', pos: null, radius: 0, intensity: 0, source: null, emote: null, landing: false };

/** emitStimulus(kind, pos, radius, intensity, extra?) — reuses one payload (§3.3). */
export function emitStimulus(kind, pos, radius, intensity, extra) {
  stimulusEvent.kind = kind;
  stimulusEvent.pos = pos;
  stimulusEvent.radius = radius;
  stimulusEvent.intensity = intensity;
  stimulusEvent.source = G.player;
  stimulusEvent.emote = extra && extra.emote ? extra.emote : null;
  stimulusEvent.landing = !!(extra && extra.landing);
  stimulusEvent.target = extra && extra.target ? extra.target : null;
  G.events.emit('stimulus', stimulusEvent);
}

/** wrapAngle(a) → (-π, π] */
export function wrap(a) {
  a = a % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/** angleTo(current, target, maxStep) → current turned towards target by at most maxStep */
export function angleTo(current, target, maxStep) {
  let d = wrap(target - current);
  if (d > maxStep) d = maxStep;
  else if (d < -maxStep) d = -maxStep;
  return current + d;
}

export function damp(cur, target, lambda, dt) {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

export function clamp(x, a, b) {
  return x < a ? a : x > b ? b : x;
}

export function smooth(t) {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

/** analytic walkable height (roads, bridges) or NaN */
export function groundAt(x, z) {
  const w = G.world;
  if (w && w.groundAt) {
    const y = w.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  return NaN;
}

/** natural terrain height (flattened) or NaN */
export function terrainAt(x, z) {
  const w = G.world;
  if (w && w.heightAt) {
    const y = w.heightAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  return NaN;
}

/** water surface at (x, z) incl. waves when the water module provides them; -Infinity on land */
export function waterAt(x, z) {
  const w = G.world;
  const base = w && w.waterLevelAt ? w.waterLevelAt(x, z) : -Infinity;
  if (!Number.isFinite(base)) return -Infinity;
  const water = G.water;
  if (water && typeof water.levelAt === 'function') {
    const l = water.levelAt(x, z);
    if (Number.isFinite(l) && Math.abs(l - base) < 3) return l;
  }
  return base;
}

/** height to stand at (x, z): ground (physics ray fallback) */
export function groundHeight(x, z, fromY) {
  const g = groundAt(x, z);
  if (Number.isFinite(g)) return g;
  T.v4.set(x, (Number.isFinite(fromY) ? fromY : 0) + 80, z);
  const P = G.physics;
  const hit = P.raycast(T.v4, DOWN, 2000, { groups: P.GROUPS.TERRAIN | P.GROUPS.STATIC });
  return hit ? hit.point.y : 0;
}

/** spawn / teleport height: ground, or swimming depth over deep water */
export function spawnHeight(x, z, fromY) {
  const g = groundHeight(x, z, fromY);
  const wl = waterAt(x, z);
  return Number.isFinite(wl) && wl - g > C.SWIM_ENTER ? wl - C.SWIM_DEPTH : g;
}

/** setAnim(name, opts) — changes the character's base state once (cached) */
export function setAnim(name, fade) {
  const p = G.player;
  if (!p.character || S.animState === name) return;
  S.animState = name;
  p.character.setState(name, fade === undefined ? undefined : { fade });
}

/** inventory weapon definition of the current weapon (or fist) */
export function currentWeaponDef() {
  const inv = G.inventory;
  const id = (inv && inv.current) || 'fist';
  const defs = G.weapons && G.weapons.defs;
  const def = defs && defs[id];
  return def || { id, type: id === 'fist' ? 'melee' : 'gun', aim: 'aim1h', rate: 2, damage: 10, range: 2, spread: 0 };
}

/** setting(key, default) — user settings with a safe fallback */
export function setting(key, def) {
  const s = G.settings;
  if (!s || typeof s.get !== 'function') return def;
  try {
    const v = s.get(key, def);
    return v === undefined || v === null ? def : v;
  } catch (_) {
    return def;
  }
}
