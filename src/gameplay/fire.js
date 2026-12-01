// MUGEN CITY — fire (G.fire, ARCHITECTURE §11).
//
// FOUNDATION STUB — to be replaced by the `combat` module (keep the API). Fires are entities
// (type 'fire') that burn for a while, hurt what stands in them, show a particle emitter and go
// out on their own or through `extinguish`. No spreading, no rain / water interaction yet.
//
//   G.fire.ignite(pos | entity, {size=1, instigator, duration}) → fire entity | null
//   G.fire.extinguish(fire | entity | pos, radius?) → number of fires put out
//   G.fire.list, G.fire.at(pos, radius) → bool
// Fire entity: {type:'fire', pos, radius, size, alive, target (burning entity or null), extinguish()}
// Events: `fire:start {fire, pos}`, `fire:out {fire, pos}`; stimulus 'fire'.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

const MAX_FIRES = 24;
const list = [];
const _near = [];
const stimulus = { kind: 'fire', pos: null, radius: 25, intensity: 0.7, source: null };

function burnable(e) {
  return e.alive !== false && e.type !== 'fire' && typeof e.takeDamage === 'function';
}

function putOut(f) {
  if (!f.alive) return;
  f.alive = false;
  const i = list.indexOf(f);
  if (i >= 0) list.splice(i, 1);
  if (f.emitter) f.emitter.stop();
  if (f.sound) f.sound.stop(0.3);
  G.entities.remove(f);
  const t = f.target;
  if (t && t.onFire) {
    f.target = null;
    if (typeof t.extinguish === 'function') t.extinguish();
    else t.onFire = false;
  }
  G.events.emit('fire:out', { fire: f, pos: f.pos });
}

export const fire = registerSystem({
  name: 'fire',
  order: 78,
  stub: true,

  /** burning fires */
  list,

  /**
   * ignite(pos | entity, {size=1, instigator, duration}) → fire entity (null when the cap is
   * reached or the target cannot burn). Igniting an entity sets `entity.onFire` (through its own
   * `ignite()` when it has one) and the fire follows it.
   */
  ignite(target, opts) {
    if (!target) return null;
    const o = opts || {};
    const entity = target.pos && target.type ? target : null;
    const at = entity ? entity.pos : target;
    if (!Number.isFinite(at.x + at.y + at.z)) return null;
    if (entity) {
      if (entity.flammable === false || entity.alive === false) return null;
      for (let i = 0; i < list.length; i++) if (list[i].target === entity) return list[i];
      if (!entity.onFire) {
        if (typeof entity.ignite === 'function') {
          entity.ignite({ instigator: o.instigator || null });
          // an entity's own ignite() usually registers the fire through G.fire.ignite(this)
          for (let i = 0; i < list.length; i++) if (list[i].target === entity) return list[i];
        } else entity.onFire = true;
      }
    }
    if (list.length >= MAX_FIRES) return null;
    const size = o.size > 0 ? o.size : 1;
    const f = {
      type: 'fire',
      name: '火',
      pos: new THREE.Vector3(at.x, at.y, at.z),
      radius: 1.2 * size,
      size,
      alive: true,
      dynamic: !!entity,
      target: entity,
      instigator: o.instigator || null,
      life: o.duration > 0 ? o.duration : 12 + size * 6,
      emitter: G.particles ? G.particles.emitter('fire', { pos: at, rate: 14 * size, scale: size }) : null,
      sound: G.audio ? G.audio.play('fire', { pos: at, loop: true }) : null,
      _tick: 0,
      extinguish() {
        putOut(f);
      },
    };
    list.push(f);
    G.entities.add(f);
    G.events.emit('fire:start', { fire: f, pos: f.pos });
    stimulus.pos = f.pos;
    stimulus.source = f.instigator;
    G.events.emit('stimulus', stimulus);
    return f;
  },

  /**
   * extinguish(fire | entity | pos, radius=2) → number of fires put out. An entity argument puts
   * out the fire burning on it; a position puts out every fire within `radius`.
   */
  extinguish(target, radius) {
    if (!target) return 0;
    if (target.type === 'fire') {
      const was = target.alive;
      putOut(target);
      return was ? 1 : 0;
    }
    let n = 0;
    const r = radius > 0 ? radius : 2;
    for (let i = list.length - 1; i >= 0; i--) {
      const f = list[i];
      const hit = target.type ? f.target === target : f.pos.distanceToSquared(target) <= (r + f.radius) * (r + f.radius);
      if (hit) {
        putOut(f);
        n++;
      }
    }
    if (target.type && target.onFire && typeof target.extinguish === 'function') target.extinguish();
    return n;
  },

  /** at(pos, radius=0) → true when something burns within `radius` of `pos`. */
  at(pos, radius) {
    const r = radius > 0 ? radius : 0;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f.pos.distanceToSquared(pos) <= (r + f.radius) * (r + f.radius)) return true;
    }
    return false;
  },

  /** clear() — puts out everything. */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) putOut(list[i]);
  },

  fixedUpdate(dt) {
    for (let i = list.length - 1; i >= 0; i--) {
      const f = list[i];
      const t = f.target;
      if (t) {
        if (t.alive === false || t.onFire === false) {
          f.target = null; // burnt out / extinguished by its owner
          putOut(f);
          continue;
        }
        f.pos.copy(t.pos);
        f.pos.y += (t.height || 1) * 0.5;
        if (f.emitter) f.emitter.pos.copy(f.pos);
      }
      f.life -= dt;
      if (f.life <= 0) {
        putOut(f);
        continue;
      }
      f._tick -= dt;
      if (f._tick > 0) continue;
      f._tick = 0.5;
      G.entities.query(f.pos, f.radius, burnable, _near);
      for (let k = 0; k < _near.length; k++) {
        const e = _near[k];
        if (e.type === 'vehicle' && e === t) continue; // a burning vehicle runs its own countdown
        const info = { type: 'fire', source: f, instigator: f.instigator, point: f.pos };
        if (G.combat) G.combat.dealDamage(e, 5 * f.size, info);
        else e.takeDamage(5 * f.size, info);
      }
      _near.length = 0;
    }
  },
});

export default fire;
