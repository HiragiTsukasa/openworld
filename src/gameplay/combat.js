// MUGEN CITY — damage & combat (G.combat, ARCHITECTURE §11).
//
// FOUNDATION STUB — to be replaced by the `combat` module (keep the API). Minimal but working:
// dealDamage (target owns its health; `damage` event), explode (physics impulse + damage falloff
// + events + fx), melee (arc in front of the attacker), fire (hitscan; launchers / thrown
// weapons explode at the impact point), lockOnTarget.
//
// Damage info: {type:'bullet'|'melee'|'explosion'|'fire'|'collision'|'fall'|'drown'|'crush'|
// 'electric', source, instigator, point, dir, impulse, weapon}.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _imp = { x: 0, y: 0, z: 0 };
const _near = [];
const damageEvent = { target: null, amount: 0, info: null };
const stimulus = { kind: '', pos: null, radius: 0, intensity: 0, source: null };
const fireEvent = { weapon: '', shooter: null, origin: null, dir: null };
const pendingExplosions = [];
let exploding = false;

function emitStimulus(kind, pos, radius, intensity, source) {
  stimulus.kind = kind;
  stimulus.pos = pos;
  stimulus.radius = radius;
  stimulus.intensity = intensity;
  stimulus.source = source || null;
  G.events.emit('stimulus', stimulus);
}

function isLiving(e) {
  return e.type === 'npc' || e.type === 'animal' || e.type === 'player';
}

function damageable(e) {
  return e.alive !== false && (typeof e.takeDamage === 'function' || typeof e.health === 'number');
}

function reportCrime(type, pos, victim, instigator, severity) {
  if (instigator && instigator === G.player && G.police && G.police.reportCrime) {
    G.police.reportCrime(type, pos, { victim, instigator, severity });
  }
}

export const combat = registerSystem({
  name: 'combat',
  order: 76,
  stub: true,

  /**
   * dealDamage(target, amount, info?) → damage actually dealt. Calls `target.takeDamage(amount,
   * info)` (the target owns its health and emits `death`), or reduces `target.health` for plain
   * entities, then emits `damage {target, amount, info}`.
   * @param {object} target entity
   * @param {number} amount
   * @param {object} [info]
   * @returns {number}
   */
  dealDamage(target, amount, info) {
    if (!target || !(amount > 0) || target.alive === false) return 0;
    const inf = info || {};
    const wasAlive = target.alive !== false && !(target.health <= 0);
    let dealt = 0;
    try {
      if (typeof target.takeDamage === 'function') {
        const before = target.health;
        const r = target.takeDamage(amount, inf);
        dealt = typeof r === 'number' ? r : Number.isFinite(before) && Number.isFinite(target.health) ? Math.max(0, before - target.health) : amount;
      } else if (typeof target.health === 'number') {
        dealt = Math.min(amount, Math.max(0, target.health));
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
    damageEvent.target = target;
    damageEvent.amount = dealt;
    damageEvent.info = inf;
    G.events.emit('damage', damageEvent);
    // crimes of the player against people
    if (inf.instigator && inf.instigator === G.player && target.type === 'npc') {
      const died = wasAlive && (target.alive === false || target.health <= 0);
      const cop = !!(G.police && G.police.isCop && G.police.isCop(target));
      reportCrime(died ? (cop ? 'copKill' : 'murder') : cop ? 'copAssault' : 'assault', target.pos, target, inf.instigator);
    }
    return dealt;
  },

  /**
   * explode(pos, {radius=6, damage=100, force=6000, instigator, source, fire, size=1}) → number
   * of entities damaged. Physics impulse on dynamic bodies, damage with linear falloff, fx, audio,
   * `explosion` event, `stimulus`, optional fire. Explosions triggered while another one is being
   * resolved (chain reactions) are queued for the next tick.
   * @param {{x:number,y:number,z:number}} pos
   * @param {object} [opts]
   * @returns {number}
   */
  explode(pos, opts) {
    if (!pos) return 0;
    const o = opts || {};
    if (exploding) {
      if (pendingExplosions.length < 32) pendingExplosions.push({ pos: new THREE.Vector3(pos.x, pos.y, pos.z), opts: Object.assign({}, o), delay: 0.12 + pendingExplosions.length * 0.05 });
      return 0;
    }
    exploding = true;
    let hits = 0;
    try {
      const radius = o.radius > 0 ? o.radius : 6;
      const damage = o.damage >= 0 ? o.damage : 100;
      const force = o.force >= 0 ? o.force : 6000;
      const size = o.size > 0 ? o.size : Math.max(0.5, radius / 6);
      const center = new THREE.Vector3(pos.x, pos.y, pos.z);
      if (force > 0) G.physics.applyExplosion(center, radius, force);
      G.entities.query(center, radius, damageable, _near);
      const list = _near.slice();
      _near.length = 0;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e === o.source) continue;
        const dist = Math.max(0, center.distanceTo(e.pos) - (e.radius || 0) * 0.5);
        const k = 1 - Math.min(1, dist / radius);
        if (k <= 0) continue;
        _d.copy(e.pos).sub(center);
        _d.y += 0.6;
        if (_d.lengthSq() < 1e-6) _d.set(0, 1, 0);
        _d.normalize();
        const dealt = this.dealDamage(e, damage * k, { type: 'explosion', source: o.source || null, instigator: o.instigator || null, point: center, dir: _d.clone(), impulse: force * k });
        if (dealt > 0) hits++;
        if (isLiving(e) && e.alive !== false && typeof e.ragdoll === 'function' && k > 0.25) {
          e.ragdoll({ impulse: _d.clone().multiplyScalar(4 + 8 * k), duration: 2 });
        }
      }
      if (G.fx) G.fx.explosion(center, size);
      if (G.decals) G.decals.add('scorch', center, { x: 0, y: 1, z: 0 }, radius * 0.6);
      G.events.emit('explosion', { pos: center, radius, damage, instigator: o.instigator || null });
      emitStimulus('explosion', center, radius * 10, 1, o.instigator || o.source || null);
      reportCrime('explosion', center, null, o.instigator || null);
      if (o.fire && G.fire) G.fire.ignite(center, { size, instigator: o.instigator || null });
    } catch (err) {
      reportError(err, 'combat', 'explode');
    }
    exploding = false;
    return hits;
  },

  /**
   * melee(attacker, {range=1.8, arc=1.7 (rad, full angle), damage=12, impulse=260, weapon}) →
   * array of entities hit (new array). Hits everything damageable in the arc in front of the
   * attacker and shoves dynamic bodies.
   * @param {object} attacker entity with pos + yaw
   * @param {object} [opts]
   * @returns {object[]}
   */
  melee(attacker, opts) {
    const out = [];
    if (!attacker || !attacker.pos) return out;
    const o = opts || {};
    const range = o.range > 0 ? o.range : 1.8;
    const arc = o.arc > 0 ? o.arc : 1.7;
    const damage = o.damage >= 0 ? o.damage : 12;
    const impulse = o.impulse >= 0 ? o.impulse : 260;
    const yaw = attacker.yaw || 0;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const boosted = attacker === G.player && attacker.abilities && attacker.abilities.explosivePunch;
    G.entities.query(attacker.pos, range + 1.5, damageable, _near);
    const list = _near.slice();
    _near.length = 0;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e === attacker || e === attacker.vehicle) continue;
      const dx = e.pos.x - attacker.pos.x;
      const dz = e.pos.z - attacker.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist - (e.radius || 0) > range) continue;
      if (Math.abs(e.pos.y - attacker.pos.y) > 2.5) continue;
      if (dist > 0.3 && Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / dist))) > arc / 2) continue;
      _p.set(e.pos.x, attacker.pos.y + 1.2, e.pos.z);
      _d.set(fx, 0.15, fz).normalize();
      this.dealDamage(e, damage, { type: 'melee', source: attacker, instigator: attacker, point: _p.clone(), dir: _d.clone(), impulse, weapon: o.weapon || 'fist' });
      const body = e.body;
      if (impulse > 0 && body && body.isValid && body.isValid() && body.isDynamic()) {
        _imp.x = fx * impulse;
        _imp.y = impulse * 0.25;
        _imp.z = fz * impulse;
        body.applyImpulse(_imp, true);
      }
      if (G.fx) G.fx.impact(isLiving(e) ? 'body' : 'metal', _p, _d);
      out.push(e);
    }
    if (G.audio) G.audio.play(out.length ? 'hit_body' : 'whoosh', { pos: attacker.pos });
    if (out.length) emitStimulus('melee', attacker.pos, 14, 0.5, attacker);
    if (boosted && out.length) {
      _p.set(attacker.pos.x + fx * 1.4, attacker.pos.y + 1, attacker.pos.z + fz * 1.4);
      this.explode(_p, { radius: 4, damage: 80, force: 5000, instigator: attacker, source: attacker });
    }
    return out;
  },

  /**
   * fire(shooter, weaponId, origin, dir, {spread, range}) → hit {point, normal, distance, entity}
   * of the last pellet, or null. Hitscan for guns; launchers / thrown weapons explode (or burn)
   * where they land. Emits `weapon:fire` and a `gunfire` stimulus.
   * @param {object} shooter entity
   * @param {string} weaponId
   * @param {{x:number,y:number,z:number}} origin
   * @param {{x:number,y:number,z:number}} dir unit vector
   * @param {object} [opts]
   * @returns {object|null}
   */
  fire(shooter, weaponId, origin, dir, opts) {
    if (!origin || !dir) return null;
    const o = opts || {};
    const defs = G.weapons && G.weapons.defs;
    const def = (defs && defs[weaponId]) || { id: weaponId, type: 'gun', damage: 20, range: 80, spread: 0, pellets: 1, sound: 'gun_pistol' };
    const range = o.range > 0 ? o.range : def.range || 80;
    const spread = o.spread !== undefined ? o.spread : def.spread || 0;
    const pellets = def.pellets > 1 ? def.pellets : 1;
    const exclude = shooter ? (shooter.vehicle && shooter.vehicle.body) || shooter.body || null : null;
    const rayOpts = { excludeBody: exclude };
    let last = null;
    const loud = def.type === 'gun' || def.type === 'launcher';
    if (G.audio) G.audio.play(def.sound || 'gun_pistol', { pos: origin });
    _v.set(origin.x, origin.y, origin.z);
    for (let i = 0; i < pellets; i++) {
      _d.set(dir.x, dir.y, dir.z);
      if (spread > 0) {
        _d.x += (Math.random() - 0.5) * 2 * spread;
        _d.y += (Math.random() - 0.5) * 2 * spread;
        _d.z += (Math.random() - 0.5) * 2 * spread;
      }
      if (_d.lengthSq() < 1e-8) _d.set(0, 0, 1);
      _d.normalize();
      const hit = G.physics.raycast(_v, _d, range, rayOpts);
      if (def.explosive || def.fire) {
        // rockets / thrown weapons: detonate at the impact point (or at max range on the ground)
        if (hit) _p.copy(hit.point);
        else _p.copy(_v).addScaledVector(_d, range);
        if (def.explosive) this.explode(_p, { radius: def.explosive.radius, damage: def.explosive.damage, instigator: shooter, fire: !!def.fire });
        else if (G.fire) G.fire.ignite(_p.clone(), { size: 1, instigator: shooter });
        if (hit) last = { point: hit.point.clone(), normal: hit.normal.clone(), distance: hit.distance, entity: hit.entity || null };
        continue;
      }
      if (!hit) continue;
      const entity = hit.entity || null;
      const point = hit.point.clone();
      const normal = hit.normal.clone();
      last = { point, normal, distance: hit.distance, entity };
      if (entity && entity !== shooter) {
        if (def.damage > 0) this.dealDamage(entity, def.damage, { type: def.stun ? 'electric' : 'bullet', source: shooter, instigator: shooter, point, dir: _d.clone(), impulse: def.damage * 8, weapon: def.id });
        if (def.extinguish && typeof entity.extinguish === 'function') entity.extinguish();
      }
      const body = hit.body;
      if (body && body.isDynamic && body.isDynamic() && def.damage > 0) {
        _imp.x = _d.x * def.damage * 6;
        _imp.y = _d.y * def.damage * 6;
        _imp.z = _d.z * def.damage * 6;
        body.applyImpulseAtPoint(_imp, point, true);
      }
      if (G.fx) G.fx.impact(entity && isLiving(entity) ? 'body' : entity && entity.type === 'vehicle' ? 'metal' : 'concrete', point, normal);
      if (G.decals && !entity && def.type === 'gun') G.decals.add(def.paint ? 'paint' : 'bullet', point, normal, def.paint ? 0.5 : 0.12);
    }
    if (G.particles && def.type === 'gun') G.particles.emit('muzzle', _v, { dir: _d });
    fireEvent.weapon = def.id;
    fireEvent.shooter = shooter || null;
    fireEvent.origin = origin;
    fireEvent.dir = dir;
    G.events.emit('weapon:fire', fireEvent);
    if (loud) {
      emitStimulus('gunfire', origin, 60, 0.9, shooter);
      reportCrime('gunfire', origin, null, shooter, 1);
    }
    return last;
  },

  /**
   * lockOnTarget(fromEntity, {range=40, angle=0.6 (rad, half cone), types}) → the best living
   * target (npc / animal / vehicle by default) in front of the entity, or null.
   * @param {object} from
   * @param {{range?: number, angle?: number, types?: string[]}} [opts]
   * @returns {object|null}
   */
  lockOnTarget(from, opts) {
    if (!from || !from.pos) return null;
    const o = opts || {};
    const range = o.range > 0 ? o.range : 40;
    const half = o.angle > 0 ? o.angle : 0.6;
    const types = o.types || null;
    let yaw = from.yaw || 0;
    if (from === G.player && G.cameraRig && from.aiming) yaw = G.cameraRig.yaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    G.entities.query(from.pos, range, damageable, _near);
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < _near.length; i++) {
      const e = _near[i];
      if (e === from || e === from.vehicle) continue;
      if (types ? types.indexOf(e.type) < 0 : e.type !== 'npc' && e.type !== 'animal') continue;
      const dx = e.pos.x - from.pos.x;
      const dz = e.pos.z - from.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.2) continue;
      const ang = Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / dist)));
      if (ang > half) continue;
      const score = dist * (1 + ang * 2);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    _near.length = 0;
    return best;
  },

  fixedUpdate(dt) {
    // queued chain-reaction explosions
    for (let i = pendingExplosions.length - 1; i >= 0; i--) {
      const p = pendingExplosions[i];
      p.delay -= dt;
      if (p.delay > 0) continue;
      pendingExplosions.splice(i, 1);
      this.explode(p.pos, p.opts);
    }
  },
});

export default combat;
