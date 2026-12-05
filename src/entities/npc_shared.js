// MUGEN CITY — pedestrians: shared constants, state and helpers (used by npc*.js only).

import * as THREE from 'three';
import { G } from '../core/game.js';

export const C = {
  RADIUS: 0.3,
  HEIGHT: 1.72,
  HALF: 0.86,
  /** entity radius for queries / player bumps */
  ENT_RADIUS: 0.35,
  WALK: 1.35,
  RUN: 4.4,
  SPRINT: 5.6,
  /** fixed-tick update divider beyond FAR_DIST (m from the camera) */
  FAR_DIST: 70,
  FAR_DIV: 4,
  /** spawn ring (m from the population centre; points in view are always rejected) */
  SPAWN_MIN: 16,
  SPAWN_NEAR: 45,
  SPAWN_MAX: 92,
  DESPAWN: 125,
  DESPAWN_HIDDEN: 66,
  /** concurrent dynamic ragdoll bodies */
  MAX_RAGDOLLS: 10,
  MAX_CORPSES: 12,
  CORPSE_TIME: 70,
  MAX_FOLLOWERS: 3,
  MAX_CALLERS: 2,
};

/** stimulus kinds of ARCHITECTURE §13 → index (per-NPC cooldown slots) */
export const KINDS = [
  'gunfire', 'explosion', 'aim', 'melee', 'crash', 'honk', 'siren', 'engineRev', 'speeding', 'scream', 'fire', 'corpse',
  'theft', 'vandalism', 'alarm', 'dance', 'emote', 'bump', 'jumpOnCar', 'nudge', 'throw', 'flash', 'music', 'money',
  'stunt', 'weatherShelter',
];
export const KIND_INDEX = {};
for (let i = 0; i < KINDS.length; i++) KIND_INDEX[KINDS[i]] = i;

/** shared mutable state of the npc module */
export const S = {
  /** every live Npc (also G.npcs.list) */
  list: [],
  followers: [],
  rioting: false,
  density: 1,
  /** ambient population on / off (tests, cut-scenes) */
  ambient: true,
  nextSeed: 101,
  /** speech-bubble token bucket */
  sayTokens: 4,
  screamCd: 0,
  callers: 0,
  ragdolls: 0,
  corpses: 0,
  /** player's recent violence 0..1 (decays) → fewer / jumpier pedestrians */
  heat: 0,
  heatX: 0,
  heatZ: 0,
  /** reentrancy guard: crimes reported by witnesses are not witnessed again */
  reporting: false,
  /** bench / seat entities in use → npc */
  seats: new Map(),
  /** internal stimulus queue (panic screams relayed next tick) */
  queue: [],
  stats: { spawned: 0, despawned: 0, ms: 0, msAvg: 0, reactions: 0, calls: 0, dives: 0 },
};

export const T = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  v4: new THREE.Vector3(),
  q1: new THREE.Quaternion(),
  p: { x: 0, y: 0, z: 0, dx: 0, dz: 1 },
  p2: { x: 0, y: 0, z: 0, dx: 0, dz: 1 },
  near: [],
  up: { x: 0, y: 1, z: 0 },
  down: { x: 0, y: -1, z: 0 },
};

export function wrap(a) {
  a %= Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

export function turnTo(cur, target, maxStep) {
  const d = wrap(target - cur);
  return cur + (d > maxStep ? maxStep : d < -maxStep ? -maxStep : d);
}

export function rnd(a, b) {
  return a + Math.random() * (b - a);
}

export function chance(p) {
  return Math.random() < p;
}

export function clamp(x, a, b) {
  return x < a ? a : x > b ? b : x;
}

/** pick(array) → random element */
export function pick(arr) {
  return arr[(Math.random() * arr.length) | 0];
}

/** weighted(obj) → key picked by weight (non-negative numbers) */
export function weighted(obj) {
  let total = 0;
  for (const k in obj) total += obj[k] > 0 ? obj[k] : 0;
  let r = Math.random() * total;
  let last = null;
  for (const k in obj) {
    const w = obj[k] > 0 ? obj[k] : 0;
    if (w <= 0) continue;
    last = k;
    if ((r -= w) <= 0) return k;
  }
  return last;
}

/**
 * ground height (walkable surface) under (x, z) near refY; falls back to a physics ray.
 * `support`: when refY is clearly above the world's walkable surface (a static deck, roof,
 * platform, test slab — anything `groundAt` does not know), a short TERRAIN | STATIC ray down from
 * refY finds what the NPC actually stands on. Only for callers whose refY is the NPC's own height
 * (locomotion, explicit spawn heights) — never for "top surface" lookups with a high refY.
 */
let groundOpts = null;
export function groundY(x, z, refY, support) {
  const W = G.world;
  if (W && W.groundAt) {
    const y = W.groundAt(x, z, refY);
    if (Number.isFinite(y)) {
      if (support && refY - y > 0.9 && G.physics && G.physics.raycast) {
        if (!groundOpts && G.physics.GROUPS) groundOpts = { groups: G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC };
        T.v4.set(x, refY + 0.3, z);
        const hit = G.physics.raycast(T.v4, T.down, Math.min(refY + 0.3 - y, 60), groundOpts);
        if (hit && hit.point && hit.point.y > y + 0.05) return hit.point.y;
      }
      return y;
    }
  }
  if (!groundOpts && G.physics && G.physics.GROUPS) groundOpts = { groups: G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC };
  T.v4.set(x, (refY || 0) + 1.5, z);
  const hit = G.physics && G.physics.raycast ? G.physics.raycast(T.v4, T.down, 40, groundOpts) : null;
  return hit ? hit.point.y : refY || 0;
}

/** true when (x, z) is deep enough water to swim */
export function deepWater(x, z, y) {
  const W = G.world;
  if (!W || !W.waterLevelAt) return false;
  const wl = W.waterLevelAt(x, z);
  if (!Number.isFinite(wl)) return false;
  const h = W.heightAt ? W.heightAt(x, z) : y;
  return wl - h > 0.9;
}

/** the player entity when it can be seen / attacked */
export function playerEntity() {
  const p = G.player;
  return p && p.pos && p.alive !== false ? p : null;
}

/** dist2 on the ground plane */
export function d2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/** entity responsible for something (vehicle → driver) */
export function culprit(e) {
  if (!e) return null;
  if (e.type === 'vehicle') return e.driver || null;
  if (e.type === 'fire') return e.instigator || null;
  if (e.type === 'projectile') return e.instigator || e.owner || null;
  return e.pos ? e : null;
}

/** weapon type of the player's current weapon: 'gun' | 'melee' | 'thrown' | ... | null */
export function playerWeaponType() {
  const inv = G.inventory;
  const id = inv && typeof inv.current === 'string' ? inv.current : inv && inv.current && inv.current.id;
  if (!id || id === 'fist') return null;
  const defs = G.weapons && G.weapons.defs;
  const d = defs && defs[id];
  return d ? d.type || null : null;
}
