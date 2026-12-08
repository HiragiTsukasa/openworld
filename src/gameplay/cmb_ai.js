// MUGEN CITY — NPC shooter model (module `combat`, helper of combat.js). Gives police, gangs and
// soldiers a fair, readable accuracy: the aim error grows with distance, target speed and the
// shooter's own movement, shrinks with skill, and shots are only "clean" when the chest (or the
// head) of the target is visible; targets behind cover are aimed at the visible part or missed.
//
//   aimFor(shooter, target, weaponId, out, {skill, lead}) → out (unit direction)
//   lastAim → {visible, dist, error, blocked}  (shared, read right after aimFor)
//   canSee(shooter, target, {head}) → boolean

import * as THREE from 'three';
import { G } from '../core/game.js';

const _o = new THREE.Vector3();
const _a = new THREE.Vector3();
const _d = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const losOpts = { groups: 0, excludeBody: null, filter: null };
let losShooter = null;
let losTarget = null;
losOpts.filter = (c, e) => !e || (e !== losShooter && e !== losTarget && !(losShooter && e === losShooter.vehicle) && !(losTarget && e === losTarget.vehicle) && e.type !== 'npc' && e.type !== 'animal' && e.type !== 'player' && e.type !== 'projectile' && e.type !== 'pickup');

export const lastAim = { visible: true, dist: 0, error: 0, blocked: false };

function eyeOf(e, out) {
  out.set(e.pos.x, e.pos.y + (e.height || 1.75) * 0.86, e.pos.z);
  if (e.type === 'vehicle') out.y = e.pos.y + (e.height || 1.5) * 0.7;
  return out;
}
function chestOf(e, out, head) {
  const h = e.height || (e.type === 'vehicle' ? e.height || 1.5 : 1.75);
  out.set(e.pos.x, e.pos.y + h * (head ? 0.9 : e.type === 'vehicle' ? 0.5 : 0.6), e.pos.z);
  return out;
}
function gauss() {
  // Box-Muller, clamped
  const u = Math.max(1e-6, Math.random());
  const v = Math.random();
  const g = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.max(-2.5, Math.min(2.5, g));
}

function blocked(shooter, target, from, to) {
  const ph = G.physics;
  if (!ph || !ph.raycast) return false;
  _d.copy(to).sub(from);
  const len = _d.length();
  if (len < 0.05) return false;
  _d.multiplyScalar(1 / len);
  losShooter = shooter;
  losTarget = target;
  losOpts.excludeBody = shooter && shooter.body ? shooter.body : null;
  losOpts.groups = ph.GROUPS ? ph.GROUPS.TERRAIN | ph.GROUPS.STATIC | ph.GROUPS.VEHICLE | ph.GROUPS.PROP : undefined;
  const hit = ph.raycast(from, _d, len - 0.3, losOpts);
  losShooter = null;
  losTarget = null;
  return !!hit;
}

/**
 * aimError(skill, dist, targetSpeed, shooterSpeed) → 1σ angular error (rad): a skill floor, a
 * gentle distance term, a close-range flinch (people miss point-blank under stress), target and
 * own movement. Skill 0.5 vs a standing man (0.4 m radius): ≈ 80 % at 10 m, 35 % at 30 m,
 * 12 % at 80 m before the weapon's own spread.
 */
export function aimError(skill, dist, targetSpeed, shooterSpeed) {
  return 0.0045 + (1 - skill) * 0.022 + (dist / 100) * 0.006 * (1 - skill * 0.5) + 0.012 * Math.max(0, 1 - dist / 14) + Math.min(1.5, (targetSpeed || 0) / 8) * 0.02 + Math.min(1, (shooterSpeed || 0) / 6) * 0.015;
}

/** canSee(shooter, target, {head}) → true when the target's chest (or head) is visible */
export function canSee(shooter, target, opts) {
  if (!shooter || !target || !shooter.pos || !target.pos) return false;
  eyeOf(shooter, _o);
  chestOf(target, _a, !!(opts && opts.head));
  return !blocked(shooter, target, _o, _a);
}

/**
 * aimFor(shooter, target, weaponId, out, opts) → out. opts: skill 0..1 (default shooter.skill or
 * 0.5), lead (bool, default true), spreadMul.
 */
export function aimFor(shooter, target, weaponId, out, opts) {
  const o = opts || null;
  const skill = Math.max(0, Math.min(1, o && o.skill !== undefined ? o.skill : shooter && shooter.skill !== undefined ? shooter.skill : 0.5));
  const defs = G.weapons && G.weapons.defs;
  const def = (defs && defs[weaponId]) || null;
  eyeOf(shooter, _o);
  chestOf(target, _a, false);
  // cover: chest hidden → try the head, else aim anyway (suppressive fire) and flag it
  let vis = !blocked(shooter, target, _o, _a);
  let head = false;
  if (!vis) {
    chestOf(target, _a, true);
    vis = !blocked(shooter, target, _o, _a);
    head = vis;
  }
  // lead a moving target (hitscan: tiny, projectiles: by speed)
  const tv = target.velocity;
  _d.copy(_a).sub(_o);
  const dist = _d.length();
  if (tv && (!o || o.lead !== false)) {
    const speed = def && def.speed > 0 && def.projectile ? def.speed : 600;
    const t = dist / speed;
    _a.x += tv.x * t * (0.4 + skill * 0.6);
    _a.y += tv.y * t * 0.5;
    _a.z += tv.z * t * (0.4 + skill * 0.6);
  }
  // error model (radians, 1σ)
  const tSpeed = tv ? Math.hypot(tv.x, tv.z) : 0;
  const sSpeed = shooter.velocity ? Math.hypot(shooter.velocity.x, shooter.velocity.z) : 0;
  let err = aimError(skill, dist, tSpeed, sSpeed);
  if (head) err *= 1.3;
  if (!vis) err *= 1.6;
  if (def && def.type === 'gun' && def.cls === 'sniper') err *= 0.4;
  if (o && o.spreadMul > 0) err *= o.spreadMul;
  out.copy(_a).sub(_o).normalize();
  // perturb around the direction
  _r.crossVectors(out, UP);
  if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
  _r.normalize();
  _u.crossVectors(_r, out).normalize();
  out.addScaledVector(_r, gauss() * err).addScaledVector(_u, gauss() * err).normalize();
  lastAim.visible = vis;
  lastAim.dist = dist;
  lastAim.error = err;
  lastAim.blocked = !vis;
  return out;
}

/**
 * hitChance(weaponId, dist, {skill, targetRadius=0.3, targetSpeed}) → 0..1 analytic hit
 * probability of one shot (for balancing / telemetry).
 */
export function hitChance(weaponId, dist, opts) {
  const o = opts || {};
  const defs = G.weapons && G.weapons.defs;
  const def = (defs && defs[weaponId]) || null;
  const skill = o.skill !== undefined ? o.skill : 0.5;
  let err = aimError(skill, dist, o.targetSpeed || 0, 0);
  if (def) err = Math.hypot(err, (def.spread || 0) * 0.41);
  const r = o.targetRadius || 0.4;
  const ang = Math.atan2(r, Math.max(0.1, dist));
  // probability that a 2D gaussian of σ=err lands within `ang`
  return 1 - Math.exp(-(ang * ang) / (2 * err * err));
}
