// MUGEN CITY — damage & combat core (G.combat, ARCHITECTURE §11).
//
// dealDamage (friendly-fire rules, invincibility, multipliers, armor absorption, kill attribution,
// `damage` event, crime reports, damage numbers), explode (physics impulse, line-of-sight
// falloff, chain reactions queued per tick, FX / audio / shake through G.fx.explosion, stimulus,
// optional fire), melee (arc sweep with impulses, knockdowns, finishers), fire (hitscan with
// pellets, bloom, falloff, headshots / limb multipliers, penetration, ricochets, surface FX and
// decals, tracers, casings, taser stun, paint; projectiles / jets / melee ids are routed to the
// weapon helpers), lockOnTarget + touch aim assist (sticky, tap to cycle, never friendlies or
// through walls), the NPC shooter model (cmb_ai.js), thrown-object damage and the shot
// announcements (`weapon:fire`, `gunfire` stimulus, police report).
//
// Damage info: {type:'bullet'|'melee'|'explosion'|'fire'|'collision'|'fall'|'drown'|'crush'|
// 'electric', source, instigator, point, dir, impulse, weapon, zone ('head'|'torso'|'legs'), mul}.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { aimFor, canSee, hitChance, lastAim } from './cmb_ai.js';
import * as feel from './cmb_feel.js';

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _o = new THREE.Vector3();
const _r = new THREE.Vector3();
const _e = new THREE.Vector3();
const _imp = { x: 0, y: 0, z: 0 };
const _near = [];
const UP = new THREE.Vector3(0, 1, 0);

const damageEvent = { target: null, amount: 0, info: null };
const stimulus = { kind: '', pos: null, radius: 0, intensity: 0, source: null };
const fireEvent = { weapon: '', shooter: null, origin: null, dir: null };
const explosionEvent = { pos: null, radius: 0, damage: 0, instigator: null, source: null };
/** shared hit result of fire(): copy what you keep */
const HIT = { point: new THREE.Vector3(), normal: new THREE.Vector3(), distance: 0, entity: null, zone: '', body: null, hits: 0 };
const glassInfo = { type: 'bullet', source: null, instigator: null, point: null, dir: null, impulse: 40, weapon: '' };
const hitInfo = { type: 'bullet', source: null, instigator: null, point: HIT.point, dir: null, impulse: 0, weapon: '', zone: '', mul: 1 };
const meleeInfo = { type: 'melee', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: 'fist', zone: 'torso', mul: 1 };
const expInfo = { type: 'explosion', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: '', zone: '', mul: 1 };
const thrownInfo = { type: 'collision', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: 'thrown', zone: '', mul: 1 };
const breakInfo = { type: 'explosion', source: null, instigator: null, point: null, dir: null, impulse: 0 };
const pendingExplosions = [];
let exploding = false;
const stunFx = [];
const thrown = [];
const crimeAt = Object.create(null);
let floatAt = 0;
const shotCount = Object.create(null);
const paintT = new Map();
const PAINT = [0xff3d71, 0x2de2e6, 0xffd23f, 0x7dff5a, 0xb46bff, 0xffffff, 0xff8a1a];
let paintIndex = 0;
const SURF_KIND = { road: 'concrete', sidewalk: 'concrete', concrete: 'concrete', grass: 'grass', dirt: 'dirt', mud: 'dirt', sand: 'sand', rock: 'concrete', snow: 'snow', water: 'water', wood: 'wood' };
const FLASH_SIZE = { pistol: 0.8, smg: 0.9, shotgun: 1.4, rifle: 1.1, sniper: 1.5, heavy: 1.2 };

const rayOpts = { excludeBody: null, filter: null };
let rayShooter = null;
let raySkip = null;
rayOpts.filter = (c, e) => {
  if (!e) return true;
  if (e === rayShooter || e === raySkip) return false;
  if (e.type === 'projectile' || e.type === 'pickup' || e.type === 'fire') return false;
  const s = rayShooter;
  if (s) {
    if (s.vehicle && (e === s.vehicle || e.vehicle === s.vehicle)) return false;
    if (s.type === 'vehicle' && e.vehicle === s) return false;
  }
  return true;
};
const losOpts = { groups: 0, excludeBody: null, filter: null };
let losTarget = null;
losOpts.filter = (c, e) => !e || (e !== losTarget && e !== G.player && e.type !== 'npc' && e.type !== 'animal' && e.type !== 'projectile' && e.type !== 'pickup' && e.type !== 'fire' && !(losTarget && e === losTarget.vehicle));

/* ------------------------------------------- helpers ----------------------------------------- */

function emitStimulus(kind, pos, radius, intensity, source) {
  stimulus.kind = kind;
  stimulus.pos = pos;
  stimulus.radius = radius;
  stimulus.intensity = intensity;
  stimulus.source = source || null;
  G.events.emit('stimulus', stimulus);
}
// police and army answer the same wanted level: they never hurt each other (or each other's vehicles)
const LAW = { police: true, army: true };
function isLiving(e) {
  return !!e && (e.type === 'npc' || e.type === 'animal' || e.type === 'player');
}
function damageable(e) {
  return !!e && e.alive !== false && e.type !== 'projectile' && e.type !== 'pickup' && e.type !== 'fire' && (typeof e.takeDamage === 'function' || typeof e.health === 'number');
}
function isFriendly(target, instigator) {
  if (!target || !instigator) return false;
  if (instigator === G.player) return target.friendly === true || target.follower === true || target.faction === 'friend';
  if (target === G.player) return instigator.friendly === true || instigator.follower === true;
  const f = target.faction;
  if (!f || f === 'civilian' || f === 'animal') return false;
  // a faction vehicle (police cruiser, APC …) the player sits in is the player's problem
  if (target.type === 'vehicle' && G.player && (target.driver === G.player || G.player.vehicle === target)) return false;
  const g = instigator.faction;
  return f === g || (LAW[f] === true && LAW[g] === true);
}
function reportCrime(type, pos, victim, instigator, severity) {
  if (!instigator || instigator !== G.player || !G.police || typeof G.police.reportCrime !== 'function') return;
  const now = G.time.now;
  if (now - (crimeAt[type] || -10) < 0.5 && type !== 'murder' && type !== 'copKill') return;
  crimeAt[type] = now;
  try {
    G.police.reportCrime(type, pos, { victim: victim || null, instigator, severity: severity || 1 });
  } catch (err) {
    reportError(err, 'combat', 'reportCrime');
  }
}
function zoneOf(e, point) {
  if (!isLiving(e) || !point) return 'torso';
  const h = e.height || 1.75;
  const rel = (point.y - e.pos.y) / h;
  if (rel > 0.8) return 'head';
  if (rel < 0.45) return 'legs';
  return 'torso';
}
function nightFactor() {
  const m = G.materials;
  if (m && typeof m.night === 'number') return m.night;
  const s = G.sky;
  if (s && typeof s.night === 'number') return s.night;
  return 0;
}
function impactKindFor(entity, point, body) {
  if (entity) {
    if (isLiving(entity)) return 'flesh';
    if (entity.type === 'vehicle') return 'metal';
    if (entity.type === 'tree' || entity.veg) return 'wood';
    if (entity.material) return entity.material;
    if (entity.type === 'structure') return 'concrete';
  }
  const W = G.world;
  if (W && typeof W.groundAt === 'function') {
    const g = W.groundAt(point.x, point.z);
    if (Number.isFinite(g) && point.y < g + 0.6) {
      const s = typeof W.surfaceAt === 'function' ? W.surfaceAt(point.x, point.z) : 'concrete';
      if (W.isWater && W.isWater(point.x, point.z) && point.y < 0.3) return 'water';
      return SURF_KIND[s] || 'concrete';
    }
  }
  void body;
  return 'concrete';
}
function applyBodyImpulse(e, body, dir, impulse, point) {
  if (!body || !(impulse > 0) || typeof body.isValid !== 'function' || !body.isValid() || !body.isDynamic || !body.isDynamic()) return;
  const k = e && e.type === 'vehicle' ? 0.4 : 1;
  _imp.x = dir.x * impulse * k;
  _imp.y = dir.y * impulse * k + impulse * 0.1 * k;
  _imp.z = dir.z * impulse * k;
  try {
    if (point) body.applyImpulseAtPoint(_imp, point, true);
    else body.applyImpulse(_imp, true);
  } catch (_) {
    /* body removed mid-tick */
  }
}
function knockdown(e, dir, strength, duration) {
  if (!e || e.alive === false) return;
  if (e === G.player) {
    if (typeof e.ragdoll === 'function') e.ragdoll({ impulse: { x: dir.x * strength, y: 2 + strength * 0.2, z: dir.z * strength }, duration: duration || 1.6 });
    return;
  }
  if (typeof e.ragdoll === 'function') e.ragdoll({ impulse: { x: dir.x * strength, y: 2 + strength * 0.25, z: dir.z * strength }, duration: duration || 2.2 });
}
function floatDamage(point, amount, crit, kind) {
  const ui = G.ui;
  if (!ui || typeof ui.floatText !== 'function') return;
  if (G.settings && typeof G.settings.get === 'function' && G.settings.get('damageNumbers', true) === false) return;
  const now = G.time.now;
  if (now - floatAt < 0.05) return;
  floatAt = now;
  _p.set(point.x, point.y + 0.25, point.z);
  ui.floatText(_p, String(Math.round(amount)), { kind: crit ? 'crit' : kind || 'damage' });
}
function playAt(name, pos, volume, pitch) {
  if (G.audio && G.audio.play) G.audio.play(name, { pos, volume: volume === undefined ? 1 : volume, pitch: pitch === undefined ? 1 : pitch });
}
function weaponDef(id) {
  const W = G.weapons;
  return W && W.defs ? W.defs[id] || null : null;
}
function isMounted(shooter, def, opts) {
  if (!shooter) return false;
  if (shooter.type === 'vehicle') return true;
  const v = shooter.vehicle;
  if (!v || !v.weapons || !v.weapons.length) return false;
  for (let i = 0; i < v.weapons.length; i++) if (v.weapons[i] && v.weapons[i].gun === def.id) return true;
  return !!(opts && opts.range > 0 && opts.spread === 0);
}
function recordHit(target, info, amount) {
  let h = target._lastHit;
  if (!h) h = target._lastHit = { instigator: null, source: null, type: '', weapon: '', amount: 0, time: 0, zone: '' };
  h.instigator = info.instigator || null;
  h.source = info.source || null;
  h.type = info.type || '';
  h.weapon = info.weapon || '';
  h.amount = amount;
  h.time = G.time.now;
  h.zone = info.zone || '';
}

/* -------------------------------------------- system ----------------------------------------- */

export const combat = registerSystem({
  name: 'combat',
  order: 76,

  /** last hitscan result (shared object) */
  lastHit: HIT,
  /** NPC aim model (cmb_ai.js) */
  aimFor,
  canSee,
  hitChance,
  lastAim,

  /**
   * dealDamage(target, amount, info?) → damage actually dealt. Applies the friendly-fire rules
   * (recruited followers `friendly`/`follower` are never hurt by the player; same non-civilian
   * faction never hurts each other), `invincible`, `info.mul`, armor absorption for non-player
   * targets with `armor`, then `target.takeDamage(amount, info)` (the target owns its health and
   * emits `death`), records `target._lastHit` (kill attribution), emits `damage` and reports the
   * player's crimes (assault / murder / copAssault / copKill / propertyDamage).
   */
  dealDamage(target, amount, info) {
    if (!target || !(amount > 0) || target.alive === false) return 0;
    const inf = info || expInfo;
    if (target.invincible && target !== G.player) return 0;
    if (inf.instigator && isFriendly(target, inf.instigator) && inf.type !== 'fire' && inf.type !== 'collision') return 0;
    let amt = amount * (inf.mul > 0 ? inf.mul : 1);
    if (target !== G.player && target.armor > 0 && inf.type !== 'fall' && inf.type !== 'drown' && inf.type !== 'fire') {
      const absorbed = Math.min(target.armor, amt * 0.6);
      target.armor -= absorbed;
      amt -= absorbed;
    }
    if (G.sandbox && G.sandbox.cheats && G.sandbox.cheats.oneHitKill && inf.instigator === G.player && target !== G.player) amt = Math.max(amt, 1e5);
    const wasAlive = !(target.health <= 0);
    let dealt = 0;
    try {
      if (typeof target.takeDamage === 'function') {
        const before = target.health;
        const r = target.takeDamage(amt, inf);
        dealt = typeof r === 'number' ? r : Number.isFinite(before) && Number.isFinite(target.health) ? Math.max(0, before - target.health) : amt;
      } else if (typeof target.health === 'number') {
        dealt = Math.min(amt, Math.max(0, target.health));
        target.health -= dealt;
        if (target.health <= 0 && target.alive !== false) {
          target.alive = false;
          G.events.emit('death', { entity: target, info: inf });
        }
      }
    } catch (err) {
      reportError(err, 'combat', 'takeDamage');
    }
    if (!(dealt > 0)) return 0;
    recordHit(target, inf, dealt);
    damageEvent.target = target;
    damageEvent.amount = dealt;
    damageEvent.info = inf;
    G.events.emit('damage', damageEvent);
    const inst = inf.instigator;
    if (inst && inst === G.player && target !== G.player) {
      const died = wasAlive && (target.alive === false || target.health <= 0);
      if (target.type === 'npc') {
        const cop = !!(G.police && G.police.isCop && G.police.isCop(target));
        reportCrime(died ? (cop ? 'copKill' : 'murder') : cop ? 'copAssault' : 'assault', target.pos, target, inst, died ? 3 : 1);
      } else if (target.type === 'vehicle' && target !== inst.vehicle && (inf.type === 'bullet' || inf.type === 'explosion' || inf.type === 'melee')) {
        reportCrime('propertyDamage', target.pos, target, inst, 1);
      }
      if ((isLiving(target) || target.type === 'vehicle') && inf.point) floatDamage(inf.point, dealt, inf.zone === 'head', target.type === 'vehicle' ? 'damage' : 'damage');
    }
    return dealt;
  },

  /**
   * explode(pos, {radius=6, damage=100, force=6000, instigator, source, fire, size, los=true}) →
   * number of entities damaged. Impulse on dynamic bodies (G.physics.applyExplosion), damage with
   * distance falloff (×0.35 behind cover when `los`), ragdolls, props far from the player via
   * G.props.breakAll, G.fx.explosion (fireball, debris, scorch, light, shake, sound), `explosion`
   * event, `explosion` stimulus, crime report, optional fire. Explosions requested while another
   * one resolves (chain reactions) are queued with a short delay.
   */
  explode(pos, opts) {
    if (!pos) return 0;
    const o = opts || {};
    if (exploding) {
      if (pendingExplosions.length < 40) pendingExplosions.push({ pos: new THREE.Vector3(pos.x, pos.y, pos.z), opts: Object.assign({}, o), delay: 0.1 + Math.random() * 0.25 });
      return 0;
    }
    exploding = true;
    let hits = 0;
    try {
      const radius = o.radius > 0 ? o.radius : 6;
      const damage = o.damage >= 0 ? o.damage : 100;
      const force = o.force >= 0 ? o.force : 6000;
      const size = o.size > 0 ? o.size : Math.max(0.4, radius / 6.5);
      const center = _e.set(pos.x, pos.y, pos.z);
      const ph = G.physics;
      if (force > 0 && ph && ph.applyExplosion) ph.applyExplosion(center, radius, force);
      G.entities.query(center, radius + 2, damageable, _near);
      const list = _near.slice();
      _near.length = 0;
      const useLos = o.los !== false && ph && ph.raycast;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e === o.source || e.alive === false) continue;
        const dist = Math.max(0, center.distanceTo(e.pos) - (e.radius || 0) * 0.5);
        let k = 1 - Math.min(1, dist / radius);
        if (k <= 0) continue;
        k = Math.pow(k, 0.85);
        _d.set(e.pos.x - center.x, e.pos.y + (e.height || e.radius || 0.6) * 0.5 - center.y, e.pos.z - center.z);
        if (_d.lengthSq() < 1e-6) _d.set(0, 1, 0);
        const d = _d.length();
        _d.multiplyScalar(1 / d);
        if (useLos && dist > 1.2) {
          losTarget = e;
          losOpts.groups = ph.GROUPS ? ph.GROUPS.TERRAIN | ph.GROUPS.STATIC : undefined;
          losOpts.excludeBody = e.body || null;
          const hit = ph.raycast(center, _d, Math.max(0.1, d - (e.radius || 0.4)), losOpts);
          losTarget = null;
          if (hit) k *= 0.35;
        }
        expInfo.source = o.source || null;
        expInfo.instigator = o.instigator || null;
        expInfo.point = center;
        expInfo.dir = _d;
        expInfo.impulse = force * k;
        expInfo.weapon = o.weapon || 'explosion';
        expInfo.zone = '';
        const dealt = this.dealDamage(e, damage * k, expInfo);
        if (dealt > 0) hits++;
        if (isLiving(e) && e.alive !== false && e !== G.player && k > 0.2) knockdown(e, _d, 4 + 10 * k, 2 + k * 2);
        if (o.fire && e.flammable && e.alive !== false && k > 0.3 && Math.random() < 0.5 && G.fire && G.fire.ignite) G.fire.ignite(e, { size: 0.8, instigator: o.instigator || null });
      }
      // street furniture beyond the entity registration radius
      const p = G.player;
      if (G.props && typeof G.props.breakAll === 'function' && (!p || !p.pos || p.pos.distanceToSquared(center) > 45 * 45)) {
        breakInfo.source = o.source || null;
        breakInfo.instigator = o.instigator || null;
        breakInfo.point = center;
        breakInfo.dir = UP;
        breakInfo.impulse = force;
        G.props.breakAll(center, radius * 0.6, breakInfo);
      }
      if (G.fx && G.fx.explosion) G.fx.explosion(center, size, { fire: o.fire ? 4 : 0 });
      feel.explosionFeel(center, size, radius, force);
      explosionEvent.pos = center;
      explosionEvent.radius = radius;
      explosionEvent.damage = damage;
      explosionEvent.instigator = o.instigator || null;
      explosionEvent.source = o.source || null;
      G.events.emit('explosion', explosionEvent);
      emitStimulus('explosion', center, Math.max(60, radius * 12), 1, o.instigator || o.source || null);
      reportCrime('explosion', center, null, o.instigator || null, 2);
      if (o.fire && G.fire && G.fire.ignite) G.fire.ignite(new THREE.Vector3(center.x, center.y, center.z), { size: Math.max(0.8, size), instigator: o.instigator || null });
    } catch (err) {
      reportError(err, 'combat', 'explode');
    }
    exploding = false;
    return hits;
  },

  /**
   * melee(attacker, {range=1.8, arc=1.7 (rad, full angle), damage=12, impulse=260, weapon,
   * knockdown (0..1), charged (0..1), finisher}) → array of entities hit. Sweeps characters, props
   * and vehicles in the arc in front of the attacker (shop glass through a short ray), shoves
   * dynamic bodies, knocks people down, finishes downed targets (×1.5), surface FX, sounds and a
   * `melee` stimulus. The `explosivePunch` ability adds a blast.
   */
  melee(attacker, opts) {
    const out = [];
    if (!attacker || !attacker.pos) return out;
    const o = opts || {};
    const range = o.range > 0 ? o.range : 1.8;
    const arc = o.arc > 0 ? o.arc : 1.7;
    const damage = o.damage >= 0 ? o.damage : 12;
    const impulse = o.impulse >= 0 ? o.impulse : 260;
    const weapon = o.weapon || 'fist';
    const blade = weapon === 'knife' || weapon === 'katana';
    let yaw = attacker.yaw || 0;
    if (attacker === G.player && attacker.aimTarget && attacker.aimTarget.pos) yaw = Math.atan2(attacker.aimTarget.pos.x - attacker.pos.x, attacker.aimTarget.pos.z - attacker.pos.z);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const boosted = attacker === G.player && attacker.abilities && attacker.abilities.explosivePunch;
    G.entities.query(attacker.pos, range + 1.6, damageable, _near);
    const list = _near.slice();
    _near.length = 0;
    const cosHalf = Math.cos(arc / 2);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e === attacker || e === attacker.vehicle || (attacker.vehicle && e.vehicle === attacker.vehicle)) continue;
      if (isFriendly(e, attacker)) continue;
      const dx = e.pos.x - attacker.pos.x;
      const dz = e.pos.z - attacker.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist - (e.radius || 0) > range) continue;
      if (Math.abs(e.pos.y - attacker.pos.y) > 2.5) continue;
      if (dist > 0.3 && (dx * fx + dz * fz) / dist < cosHalf) continue;
      _p.set(e.pos.x - fx * (e.radius || 0.3) * 0.5, attacker.pos.y + 1.2, e.pos.z - fz * (e.radius || 0.3) * 0.5);
      _d.set(fx, 0.12, fz).normalize();
      const downed = e.state === 'ragdoll' || e.state === 'lie';
      meleeInfo.source = attacker;
      meleeInfo.instigator = attacker;
      meleeInfo.point = _p;
      meleeInfo.dir = _d;
      meleeInfo.impulse = impulse;
      meleeInfo.weapon = weapon;
      meleeInfo.zone = 'torso';
      meleeInfo.mul = o.finisher !== false && downed && isLiving(e) ? 1.5 : 1;
      const dealt = this.dealDamage(e, damage, meleeInfo);
      applyBodyImpulse(e, e.body, _d, impulse, e.type === 'vehicle' ? _p : null);
      if (isLiving(e) && e.alive !== false && e !== attacker) {
        const kd = (o.knockdown || 0) + (o.charged || 0) * 0.6 + (dealt >= (e.health || 0) + dealt && e.alive === false ? 1 : 0);
        if (kd > 0 && Math.random() < kd) knockdown(e, _d, 3 + impulse / 90, 1.8 + (o.charged || 0));
      }
      if (G.fx && G.fx.impact) {
        const kind = isLiving(e) ? 'flesh' : e.type === 'vehicle' ? 'metal' : e.material || 'wood';
        G.fx.impact(kind, _p, _n.copy(_d).negate(), { dir: _d, decal: blade, sound: true, scale: blade ? 1.2 : 0.8 });
        if (blade && isLiving(e) && G.fx.bloodHit) G.fx.bloodHit(_p, _d, 0.8, { decal: true });
      }
      out.push(e);
    }
    // shop glass / walls directly in front (structures live on colliders, not in the registry)
    if (G.physics && G.physics.raycast) {
      _o.set(attacker.pos.x, attacker.pos.y + 1.3, attacker.pos.z);
      _d.set(fx, -0.05, fz).normalize();
      rayShooter = attacker;
      raySkip = null;
      rayOpts.excludeBody = attacker.body || null;
      const hit = G.physics.raycast(_o, _d, range + 0.3, rayOpts);
      rayShooter = null;
      if (hit && hit.entity && hit.entity.type === 'structure' && typeof hit.entity.takeDamage === 'function' && out.indexOf(hit.entity) < 0) {
        meleeInfo.source = attacker;
        meleeInfo.instigator = attacker;
        meleeInfo.point = hit.point;
        meleeInfo.dir = _d;
        meleeInfo.impulse = impulse;
        meleeInfo.weapon = weapon;
        meleeInfo.mul = 1;
        try {
          hit.entity.takeDamage(damage, meleeInfo);
        } catch (err) {
          reportError(err, 'combat', 'melee.structure');
        }
        if (G.fx && G.fx.impact) G.fx.impact('concrete', hit.point, hit.normal, { dir: _d, scale: 0.6, sound: true });
        out.push(hit.entity);
      }
    }
    if (out.length) {
      playAt(weapon === 'fist' ? 'punch' : weapon === 'bat' ? 'hit_wood' : 'hit_body', attacker.pos, 0.9, weapon === 'fist' ? 1 : 0.9);
      emitStimulus('melee', attacker.pos, 16, 0.6, attacker);
      if (attacker === G.player) {
        if (G.input && G.input.vibrate) G.input.vibrate(12);
        let killed = false;
        let live = false;
        for (let i = 0; i < out.length; i++) {
          if (isLiving(out[i])) {
            live = true;
            if (out[i].alive === false) killed = true;
          }
        }
        if (live) feel.meleeFeel(weapon, o.charged || 0, killed, blade);
        else if (G.fx && G.fx.shake) G.fx.shake(0.05);
      }
    } else emitStimulus('melee', attacker.pos, 8, 0.25, attacker);
    if (boosted && out.length) {
      _p.set(attacker.pos.x + fx * 1.4, attacker.pos.y + 1, attacker.pos.z + fz * 1.4);
      this.explode(_p, { radius: 4, damage: 80, force: 5000, instigator: attacker, source: attacker });
    }
    return out;
  },

  /**
   * fire(shooter, weaponId, origin, dir, {spread, range, fxOrigin, bloom, silent}) → the shared
   * hit {point, normal, distance, entity, zone, body, hits} of the last pellet, or null. Guns are
   * hitscan (pellets, falloff, head / leg multipliers, penetration for the sniper, ricochets on
   * hard surfaces, taser stun, paint). Launchers / thrown ids spawn a projectile, sprays a jet
   * tick, melee ids a swing. Vehicle-mounted shots (shooter is a vehicle / its armed occupant)
   * only resolve damage and impacts — the vehicle weapon draws flash, tracer, sound and events.
   * Emits `weapon:fire`, a `gunfire` stimulus and reports the player's gunfire.
   */
  fire(shooter, weaponId, origin, dir, opts) {
    if (!origin || !dir) return null;
    const o = opts || null;
    const def = weaponDef(weaponId) || { id: weaponId || 'pistol', type: 'gun', cls: 'pistol', damage: 20, range: 80, spread: 0, pellets: 1, sound: 'gun_pistol', headshot: 2, impulse: 50, noise: 70, falloff: null, tracer: 0, casing: false, penetrate: 0, knockdown: 0, stun: 0, paint: false };
    try {
      if (def.type === 'melee') {
        this.melee(shooter, { range: def.range, arc: def.arc, damage: def.damage, impulse: def.impulse, weapon: def.id, knockdown: def.knockdown });
        return null;
      }
      const W = G.weapons;
      if ((def.type === 'launcher' || def.type === 'thrown') && W && W.projectiles) {
        _d.set(dir.x, dir.y, dir.z).normalize();
        if (def.type === 'thrown') {
          _d.y += 0.2;
          _d.normalize();
        }
        W.projectiles.launch(def.projectile || (def.type === 'launcher' ? 'rocket' : 'grenade'), { owner: shooter, instigator: shooter && shooter.type === 'vehicle' ? shooter.driver || shooter : shooter, origin: (o && o.fxOrigin) || origin, dir: _d, speed: def.speed || 50, def, weapon: def.id, fuse: def.fuse, target: shooter && shooter.aimTarget ? shooter.aimTarget : null });
        if (def.type === 'launcher') {
          playAt(def.sound, origin, 1);
          if (G.fx && G.fx.muzzleFlash) G.fx.muzzleFlash((o && o.fxOrigin) || origin, _d, 1.4, { light: true });
        }
        this.announceShot(shooter, def.id, origin, _d, def.noise, 2);
        return null;
      }
      if (def.type === 'spray' && W && W.jets) {
        _d.set(dir.x, dir.y, dir.z).normalize();
        W.jets.tick(shooter, def, (o && o.fxOrigin) || origin, _d, origin);
        return null;
      }
      if (def.type === 'special') return null;
      return hitscan(this, shooter, def, origin, dir, o);
    } catch (err) {
      reportError(err, 'combat', 'fire');
      return null;
    }
  },

  /**
   * announceShot(shooter, weaponId, origin, dir, noise, severity) — `weapon:fire` event, `gunfire`
   * stimulus (radius `noise` m) and the player's `gunfire` crime report (throttled).
   */
  announceShot(shooter, weaponId, origin, dir, noise, severity) {
    fireEvent.weapon = weaponId;
    fireEvent.shooter = shooter || null;
    fireEvent.origin = origin;
    fireEvent.dir = dir;
    G.events.emit('weapon:fire', fireEvent);
    const r = noise > 0 ? noise : 60;
    if (r > 20) {
      emitStimulus('gunfire', origin, r, Math.min(1, 0.4 + r / 200), shooter || null);
      reportCrime('gunfire', origin, null, shooter || null, severity || 1);
    }
  },

  /**
   * lockOnTarget(from, {range=45, angle=0.42 (half cone), types, vehicles, force}) → the best
   * living target in front of `from` (the camera direction while the player aims), or null.
   * Never friendlies, never through walls; the player's current `aimTarget` is sticky and the
   * `autoAim` setting scales the cone (0 → no automatic lock for the player unless `force`).
   */
  lockOnTarget(from, opts) {
    if (!from || !from.pos) return null;
    const o = opts || null;
    const isPlayer = from === G.player;
    let strength = 1;
    if (isPlayer) {
      strength = G.settings && typeof G.settings.get === 'function' ? Number(G.settings.get('autoAim', 0.5)) : 0.5;
      if (!(strength > 0) && !(o && o.force)) return null;
      strength = Math.max(0.15, Math.min(1, strength));
    }
    const range = o && o.range > 0 ? o.range : 45;
    const half = (o && o.angle > 0 ? o.angle : 0.42) * (isPlayer ? 0.55 + 0.9 * strength : 1);
    const types = o && o.types ? o.types : null;
    const vehicles = !!(o && o.vehicles);
    let yaw = from.yaw || 0;
    let pitch = 0;
    if (isPlayer && G.cameraRig && (from.aiming || from.state === 'vehicle')) {
      G.cameraRig.getForward(_d);
      yaw = Math.atan2(_d.x, _d.z);
      pitch = Math.asin(Math.max(-1, Math.min(1, _d.y)));
    } else if (from.aimDir) {
      yaw = Math.atan2(from.aimDir.x, from.aimDir.z);
    }
    const fx = Math.sin(yaw) * Math.cos(pitch);
    const fy = Math.sin(pitch);
    const fz = Math.cos(yaw) * Math.cos(pitch);
    _o.set(from.pos.x, from.pos.y + (from.height || 1.75) * 0.86, from.pos.z);
    const current = isPlayer ? from.aimTarget : from.aimTarget || null;
    G.entities.query(from.pos, range, damageable, _near);
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < _near.length; i++) {
      const e = _near[i];
      if (e === from || e === from.vehicle || (from.vehicle && e.vehicle === from.vehicle)) continue;
      if (types ? types.indexOf(e.type) < 0 : !(e.type === 'npc' || e.type === 'animal' || (vehicles && e.type === 'vehicle' && (e.driver || (e.passengers && e.passengers.length))) || (!isPlayer && e.type === 'player'))) continue;
      if (e.alive === false || isFriendly(e, from)) continue;
      if (e.type === 'npc' && e.state === 'vehicle' && !vehicles) continue;
      const dx = e.pos.x - _o.x;
      const dy = e.pos.y + (e.height || 1.6) * 0.6 - _o.y;
      const dz = e.pos.z - _o.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < 0.2) continue;
      const cos = (dx * fx + dy * fy + dz * fz) / dist;
      const ang = Math.acos(Math.max(-1, Math.min(1, cos)));
      if (ang > half) continue;
      let score = dist * (1 + ang * 2.5);
      if (e === current) score *= 0.55;
      if (score >= bestScore) continue;
      // line of sight (walls, terrain, vehicles — not people)
      if (G.physics && G.physics.raycast && dist > 1.5) {
        _v.set(dx, dy, dz).multiplyScalar(1 / dist);
        losTarget = e;
        losOpts.groups = G.physics.GROUPS ? G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC | G.physics.GROUPS.VEHICLE | G.physics.GROUPS.PROP : undefined;
        losOpts.excludeBody = from.body || null;
        const hit = G.physics.raycast(_o, _v, dist - (e.radius || 0.4), losOpts);
        losTarget = null;
        if (hit) continue;
      }
      bestScore = score;
      best = e;
    }
    _near.length = 0;
    return best;
  },

  /**
   * cycleTarget(from = G.player, opts) → next valid target clockwise from the current lock (tap on
   * empty space while aiming cycles). Sets `from.setLockTarget` / `from.aimTarget`.
   */
  cycleTarget(from, opts) {
    const p = from || G.player;
    if (!p || !p.pos) return null;
    const o = Object.assign({ range: 45, angle: 0.7, force: true }, opts || null);
    G.entities.query(p.pos, o.range, damageable, _near);
    const cands = [];
    let yaw = p.yaw || 0;
    if (p === G.player && G.cameraRig) {
      G.cameraRig.getForward(_d);
      yaw = Math.atan2(_d.x, _d.z);
    }
    for (let i = 0; i < _near.length; i++) {
      const e = _near[i];
      if (e === p || !(e.type === 'npc' || e.type === 'animal') || e.alive === false || isFriendly(e, p)) continue;
      const a = Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z) - yaw;
      const rel = Math.atan2(Math.sin(a), Math.cos(a));
      if (Math.abs(rel) > o.angle) continue;
      cands.push({ e, rel });
    }
    _near.length = 0;
    if (!cands.length) return null;
    cands.sort((a, b) => a.rel - b.rel);
    let idx = 0;
    const cur = p.aimTarget;
    if (cur) {
      const ci = cands.findIndex((c) => c.e === cur);
      idx = ci >= 0 ? (ci + 1) % cands.length : 0;
    }
    const next = cands[idx].e;
    if (typeof p.setLockTarget === 'function') p.setLockTarget(next);
    else p.aimTarget = next;
    return next;
  },

  /**
   * npcFire(npc, target, weaponId, {skill, lead, spreadMul}) → true when a shot left. Convenience
   * for the NPC module: aims with the shooter model (cover, distance, speed) and fires through
   * G.weapons.use (ammo-less).
   */
  npcFire(npc, target, weaponId, opts) {
    if (!npc || !npc.pos || !G.weapons) return false;
    npc.aimTarget = target || null;
    npc.aimOpts = opts || null;
    if (weaponId) npc.weapon = weaponId;
    return G.weapons.use(npc);
  },

  /**
   * trackThrown(entity, body, instigator, {mass, speed}) — thrown / launched bodies damage what
   * they hit for 4 s (impulse based: ≈ 0.06 × N·s, capped 140; people are knocked down above
   * 120 N·s). Called by the gravity gun; `interaction {id:'throw'}` registers carried objects.
   */
  trackThrown(entity, body, instigator, opts) {
    const ph = G.physics;
    if (!ph || !ph.onContact || !body || typeof body.isValid !== 'function' || !body.isValid()) return null;
    for (let i = 0; i < thrown.length; i++) if (thrown[i].body === body) {
      thrown[i].t = 4;
      return thrown[i];
    }
    const rec = { entity: entity || null, body, instigator: instigator || null, t: 4, off: null, last: new Map(), mass: (opts && opts.mass) || 10 };
    rec.off = ph.onContact(body, (other, info) => onThrownContact(rec, other, info), { minImpulse: 6 });
    thrown.push(rec);
    return rec;
  },

  /**
   * expectedTTK(weaponId, distance, {health=100, skill=1}) → {shots, time, hitChance, perShot}
   * analytic time-to-kill (telemetry / balancing): spread vs a 0.35 m target, falloff, pellets,
   * rate and reloads.
   */
  expectedTTK(weaponId, distance, opts) {
    const def = weaponDef(weaponId);
    const o = opts || {};
    const health = o.health > 0 ? o.health : 100;
    if (!def) return null;
    const dist = Math.max(0.5, distance || 10);
    if (def.type === 'melee') return { shots: Math.ceil(health / def.damage), time: (Math.ceil(health / def.damage) - 1) / def.rate, hitChance: dist <= def.range ? 1 : 0, perShot: def.damage };
    if (def.type === 'thrown' || def.type === 'launcher') {
      const ex = def.explosive;
      const per = ex ? ex.damage : def.damage;
      return { shots: Math.ceil(health / per), time: (Math.ceil(health / per) - 1) / def.rate, hitChance: 1, perShot: per };
    }
    // single rounds sample a triangular distribution of half-width `spread` (σ ≈ 0.41 × spread);
    // pellets fill a uniform disc of radius `spread`
    const spread = Math.max(0.0005, def.spread || 0.0005);
    const sigma = spread * 0.41;
    const ang = Math.atan2(0.35, dist);
    const pHit = def.pellets > 1 ? Math.min(1, (ang * ang) / (spread * spread)) : 1 - Math.exp(-(ang * ang) / (2 * sigma * sigma));
    const fo = falloff(def, dist);
    const perShot = def.damage * (def.pellets || 1) * pHit * fo;
    if (!(perShot > 0)) return { shots: Infinity, time: Infinity, hitChance: pHit, perShot: 0 };
    const shots = Math.ceil(health / perShot);
    let time = (shots - 1) / Math.max(0.1, def.rate);
    if (def.mag > 0 && shots > def.mag) time += Math.floor((shots - 1) / def.mag) * (def.reloadTime || 1.5);
    if (def.spinUp > 0) time += def.spinUp;
    return { shots, time, hitChance: pHit, perShot };
  },

  /** stats() */
  stats() {
    return { pending: pendingExplosions.length, stunFx: stunFx.length, thrown: thrown.length, paintTargets: paintT.size };
  },

  init() {
    G.events.on('interaction', (e) => {
      if (!e || e.id !== 'throw' || !e.entity) return;
      const ent = e.entity;
      const body = ent.body;
      if (body) this.trackThrown(ent, body, ent.thrownBy || G.player, { mass: ent.mass || 10 });
    });
    G.events.on('tap:world', (e) => {
      const p = G.player;
      if (!p || !p.aiming || !e) return;
      const ent = e.entity;
      if (ent && isLiving(ent) && ent !== p && ent.alive !== false && !isFriendly(ent, p)) {
        if (typeof p.setLockTarget === 'function') p.setLockTarget(ent);
        else p.aimTarget = ent;
      } else if (!ent) this.cycleTarget(p);
    });
    G.events.on('game:new', () => {
      pendingExplosions.length = 0;
      feel.reset();
      stunFx.length = 0;
      for (const r of thrown) if (r.off) r.off();
      thrown.length = 0;
    });
    if (G.debug && G.debug.register) G.debug.register('combatStats', () => this.stats());
  },

  update() {
    feel.tick(G.time.realDt);
  },

  fixedUpdate(dt) {
    for (let i = pendingExplosions.length - 1; i >= 0; i--) {
      const p = pendingExplosions[i];
      p.delay -= dt;
      if (p.delay > 0) continue;
      pendingExplosions.splice(i, 1);
      this.explode(p.pos, p.opts);
    }
    for (let i = stunFx.length - 1; i >= 0; i--) {
      const s = stunFx[i];
      s.t -= dt;
      s.next -= dt;
      if (s.next <= 0 && G.particles && s.e && s.e.pos) {
        s.next = 0.14;
        _p.set(s.e.pos.x, s.e.pos.y + (s.e.height || 1.6) * 0.5, s.e.pos.z);
        G.particles.emit('electric', _p, { count: 4, scale: 0.9 });
      }
      if (s.t <= 0) stunFx.splice(i, 1);
    }
    for (let i = thrown.length - 1; i >= 0; i--) {
      const r = thrown[i];
      r.t -= dt;
      const dead = r.t <= 0 || !r.body || typeof r.body.isValid !== 'function' || !r.body.isValid();
      if (dead) {
        if (r.off) {
          try {
            r.off();
          } catch (_) {
            /* gone */
          }
        }
        thrown.splice(i, 1);
      }
    }
  },
});

/* ----------------------------------------- hitscan ------------------------------------------- */

function falloff(def, dist) {
  const f = def.falloff;
  if (!f) return 1;
  if (dist <= f.start) return 1;
  if (dist >= f.end) return f.min;
  return 1 - (1 - f.min) * ((dist - f.start) / (f.end - f.start));
}

function hitscan(self, shooter, def, origin, dir, o) {
  const range = o && o.range > 0 ? o.range : def.range || 80;
  const spread = o && o.spread !== undefined && o.spread !== null ? o.spread : def.spread || 0;
  const pellets = def.pellets > 1 ? def.pellets : 1;
  const mounted = isMounted(shooter, def, o);
  const fxOrigin = o && o.fxOrigin ? o.fxOrigin : null;
  const isPlayer = shooter === G.player;
  rayShooter = shooter || null;
  raySkip = null;
  rayOpts.excludeBody = shooter ? (shooter.type === 'vehicle' ? shooter.body : shooter.body) || null : null;
  _o.set(origin.x, origin.y, origin.z);
  _d.set(dir.x, dir.y, dir.z).normalize();
  // right / up vectors for spread + casings
  _r.crossVectors(_d, UP);
  if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
  _r.normalize();
  _n.crossVectors(_r, _d).normalize();
  const night = nightFactor();
  if (!mounted) {
    const fo = fxOrigin || _o;
    if (G.fx && G.fx.muzzleFlash) G.fx.muzzleFlash(fo, _d, FLASH_SIZE[def.cls] || 0.9, { light: night > 0.3 || def.cls === 'shotgun' || def.cls === 'sniper' });
    playAt(def.sound || 'gun_pistol', fo, def.cls === 'sniper' || def.cls === 'shotgun' ? 1 : 0.9);
    if (def.casing && G.particles && fxOrigin) {
      _p.copy(fxOrigin).addScaledVector(_d, -0.15).addScaledVector(_r, 0.05);
      _v.copy(_r).multiplyScalar(0.8).addScaledVector(_n, 1.1).addScaledVector(_d, -0.3);
      G.particles.emit('shell', _p, { dir: _v, count: 1, scale: 0.8 });
    }
  }
  HIT.hits = 0;
  HIT.entity = null;
  let found = false;
  const sc = (shotCount[def.id] = (shotCount[def.id] || 0) + 1);
  for (let i = 0; i < pellets; i++) {
    _v.copy(_d);
    if (spread > 0) {
      // uniform-ish disc: pellets spread evenly, single bullets gaussian-like
      const a = Math.random() * Math.PI * 2;
      const rr = pellets > 1 ? Math.sqrt(Math.random()) * spread : (Math.random() + Math.random() - 1) * spread;
      _v.addScaledVector(_r, Math.cos(a) * rr).addScaledVector(_n, Math.sin(a) * rr).normalize();
    }
    _p.copy(_o);
    let left = range;
    let dmgMul = 1;
    let segments = 1 + (def.penetrate || 0);
    let traceEnd = null;
    while (segments-- > 0 && left > 0.05) {
      const hit = G.physics.raycast(_p, _v, left, rayOpts);
      if (!def.paint && !def.stun && G.destruction && G.destruction.rayGlass) {
        glassInfo.source = shooter || null;
        glassInfo.instigator = shooter && shooter.type === 'vehicle' ? shooter.driver || shooter : shooter || null;
        glassInfo.dir = _v;
        glassInfo.weapon = def.id;
        G.destruction.rayGlass(_p, _v, hit ? hit.distance : Math.min(left, 150), glassInfo);
      }
      if (!hit) {
        if (!traceEnd) traceEnd = _e.copy(_p).addScaledVector(_v, Math.min(left, 300));
        break;
      }
      const e = hit.entity || null;
      const dist = range - left + hit.distance;
      HIT.point.copy(hit.point);
      HIT.normal.copy(hit.normal);
      HIT.distance = dist;
      HIT.entity = e;
      HIT.body = hit.body;
      HIT.hits++;
      traceEnd = _e.copy(hit.point);
      found = true;
      const zone = zoneOf(e, hit.point);
      HIT.zone = zone;
      if (e && e !== shooter && damageable(e)) {
        let mul = dmgMul * falloff(def, dist);
        if (zone === 'head') mul *= def.headshot || 2;
        else if (zone === 'legs') mul *= 0.75;
        const base = def.damage > 0 ? def.damage : 0;
        hitInfo.type = def.stun > 0 ? 'electric' : 'bullet';
        hitInfo.source = shooter || null;
        hitInfo.instigator = shooter && shooter.type === 'vehicle' ? shooter.driver || shooter : shooter || null;
        hitInfo.dir = _v;
        hitInfo.impulse = def.impulse || 50;
        hitInfo.weapon = def.id;
        hitInfo.zone = zone;
        hitInfo.mul = mul;
        if (base > 0) self.dealDamage(e, base, hitInfo);
        applyBodyImpulse(e, hit.body, _v, (def.impulse || 50) * (isLiving(e) ? 0 : 1), hit.point);
        if (isLiving(e) && e.alive !== false) {
          if (def.stun > 0) stun(e, def.stun, _v);
          else if (def.knockdown > 0 && (def.cls !== 'shotgun' || dist < 9) && Math.random() < def.knockdown) knockdown(e, _v, 4 + (def.impulse || 50) / 50, 1.5);
        }
        if (def.paint) paintHit(e, hit.point, hit.normal);
        if (def.extinguish && typeof e.extinguish === 'function') e.extinguish();
      } else if (def.paint) paintHit(null, hit.point, hit.normal);
      // surface FX
      const kind = def.paint ? 'paint' : impactKindFor(e, hit.point, hit.body);
      if (G.fx && G.fx.impact) G.fx.impact(kind, hit.point, hit.normal, { dir: _v, decal: !def.paint, sound: true, scale: def.cls === 'sniper' ? 1.3 : def.cls === 'shotgun' ? 0.7 : 1, color: def.paint ? PAINT[paintIndex % PAINT.length] : undefined });
      if (def.stun > 0 && G.fx && G.fx.tracer) G.fx.tracer(fxOrigin || _o, hit.point, { color: 0x9ff7ff, width: 0.03 });
      if (!def.paint && !def.stun && !isLiving(e)) {
        // heavy rounds chip masonry; any round lights spilled fuel
        const heavy = def.cls === 'sniper' ? 1 : def.cls === 'rifle' || def.cls === 'heavy' ? 0.3 : def.cls === 'shotgun' ? 0.12 : 0;
        if (heavy > 0 && kind === 'concrete' && (!e || e.type === 'structure') && Math.random() < heavy && G.destruction && G.destruction.chip) G.destruction.chip(hit.point, hit.normal, 'concrete', def.cls === 'sniper' ? 1.5 : 1);
        if (G.fire && G.fire.spark) G.fire.spark(hit.point, shooter && shooter.type === 'vehicle' ? shooter.driver || shooter : shooter || null, 0);
      }
      // ricochet on hard surfaces at grazing angles
      if (!def.paint && !def.stun && (kind === 'concrete' || kind === 'metal') && !isLiving(e)) {
        const cos = -_v.dot(hit.normal);
        if (cos < 0.4 && Math.random() < 0.45) {
          playAt('ricochet', hit.point, 0.7, 0.9 + Math.random() * 0.3);
          if (G.fx && G.fx.sparks) G.fx.sparks(hit.point, hit.normal, 0.6);
          _p.copy(hit.point).addScaledVector(hit.normal, 0.03);
          _v.addScaledVector(hit.normal, 2 * cos).normalize();
          left -= hit.distance;
          left = Math.min(left, 40);
          dmgMul *= 0.45;
          segments = 1;
          continue;
        }
      }
      // penetration through soft bodies
      if (segments > 0 && isLiving(e)) {
        _p.copy(hit.point).addScaledVector(_v, 0.45);
        left -= hit.distance + 0.45;
        dmgMul *= 0.6;
        raySkip = e;
        continue;
      }
      break;
    }
    raySkip = null;
    if (traceEnd && !mounted && def.tracer > 0 && sc % def.tracer === 0 && G.fx && G.fx.tracer) G.fx.tracer(fxOrigin || _o, traceEnd, { color: def.cls === 'heavy' ? 0xffc27a : 0xffe0a0, width: 0.05 });
  }
  rayShooter = null;
  rayOpts.excludeBody = null;
  if (!mounted) {
    if (isPlayer && G.input && G.input.vibrate) G.input.vibrate(def.cls === 'sniper' || def.cls === 'shotgun' ? 18 : 6);
    if (isPlayer) feel.shotFeel(def);
    self.announceShot(shooter, def.id, origin, dir, def.noise, def.cls === 'sniper' ? 2 : 1);
  }
  return found ? HIT : null;
}

function stun(e, seconds, dir) {
  if (!e || e.alive === false) return;
  if (e === G.player) {
    if (typeof e.ragdoll === 'function') e.ragdoll({ impulse: { x: dir.x * 2, y: 1.5, z: dir.z * 2 }, duration: seconds });
  } else if (typeof e.ragdoll === 'function') e.ragdoll({ impulse: { x: dir.x * 2, y: 2, z: dir.z * 2 }, duration: seconds });
  e.stunnedUntil = G.time.now + seconds;
  playAt('taser', e.pos, 0.9);
  if (stunFx.length < 8) stunFx.push({ e, t: Math.min(2.5, seconds), next: 0 });
  if (e.type === 'vehicle' && typeof e.setEngine === 'function') e.setEngine(false);
}

function paintHit(e, point, normal) {
  const color = PAINT[paintIndex % PAINT.length];
  paintIndex++;
  // fx.impact('paint') stamps the splat decal itself; only fall back to a bare decal without fx
  if (!(G.fx && G.fx.impact) && G.decals && G.decals.add) G.decals.add('paint', point, normal, 0.4 + Math.random() * 0.3, { color, exact: !!e });
  if (!e) return;
  const now = G.time.now;
  if (e.type === 'vehicle' && e.model && typeof e.model.setColor === 'function') {
    e.paintHits = (e.paintHits || 0) + 1;
    if (e.paintHits % 3 === 0) {
      try {
        e.model.setColor(color);
      } catch (_) {
        /* model gone */
      }
    }
    return;
  }
  if (e.type === 'npc' && e.character && typeof e.character.setOutfit === 'function') {
    const last = paintT.get(e) || -10;
    if (now - last < 1.5) return;
    paintT.set(e, now);
    if (paintT.size > 24) {
      const first = paintT.keys().next().value;
      paintT.delete(first);
    }
    try {
      const app = typeof e.character.getAppearance === 'function' ? e.character.getAppearance() : null;
      const top = app && app.outfit && app.outfit.top ? Object.assign({}, app.outfit.top, { color: '#' + color.toString(16).padStart(6, '0') }) : { color: '#' + color.toString(16).padStart(6, '0') };
      e.character.setOutfit({ top });
    } catch (_) {
      /* outfit API differs */
    }
  }
}

function onThrownContact(rec, other, info) {
  if (!other || other === rec.instigator || other === rec.entity || other.type === 'projectile' || other.type === 'pickup') return;
  if (!damageable(other)) return;
  const now = G.time.now;
  const last = rec.last.get(other) || -10;
  if (now - last < 0.5) return;
  const imp = info && info.impulse > 0 ? info.impulse : 0;
  const dmg = Math.min(140, imp * 0.06);
  if (dmg < 2) return;
  rec.last.set(other, now);
  const lv = rec.body.linvel();
  _d.set(lv.x, lv.y, lv.z);
  if (_d.lengthSq() < 1e-4) _d.set(0, -1, 0);
  _d.normalize();
  thrownInfo.source = rec.entity;
  thrownInfo.instigator = rec.instigator;
  thrownInfo.point = info && info.point ? info.point : other.pos;
  thrownInfo.dir = _d;
  thrownInfo.impulse = imp;
  combat.dealDamage(other, dmg, thrownInfo);
  if (isLiving(other) && imp > 120) knockdown(other, _d, 3 + imp / 200, 2);
  if (other.type === 'vehicle' || isLiving(other)) emitStimulus('crash', other.pos, 20, Math.min(1, imp / 400), rec.instigator);
}

export default combat;
