// MUGEN CITY — destruction (G.destruction, ARCHITECTURE §11).
//
// FOUNDATION STUB — to be replaced by the `combat` module (keep the API).
//
//   G.destruction.break(target, info) → true when the target broke
//
// `target` is an entity (usually type 'prop' / 'structure'). An entity may implement
// `onBreak(info)` (return false to refuse); otherwise a prop simply dies: `alive = false`, it is
// removed from the entity registry, and its bound mesh is hidden. Always emits
// `prop:break {prop, kind, pos, info}` + a 'vandalism' stimulus, plus debris particles / sound.

import { G, registerSystem, reportError } from '../core/game.js';

const KIND_FX = { glass: ['glass', 'glass_break'], wood: ['wood', 'hit_wood'], metal: ['spark', 'hit_metal'], concrete: ['concrete', 'crash_small'] };
const stimulus = { kind: 'vandalism', pos: null, radius: 20, intensity: 0.5, source: null };

export const destruction = registerSystem({
  name: 'destruction',
  order: 79,
  stub: true,

  /** number of things broken so far */
  broken: 0,

  /**
   * break(target, info) → boolean. info: damage info (§11) — {type, source, instigator, point,
   * dir, impulse}. Vehicles are sent to `explode()`, living things are not breakable.
   */
  break(target, info) {
    if (!target || target.alive === false || target.broken === true) return false;
    const type = target.type;
    if (type === 'player' || type === 'npc' || type === 'animal') return false;
    if (type === 'vehicle') {
      if (typeof target.explode !== 'function' || target.wrecked) return false;
      target.explode(info || null);
      return true;
    }
    if (typeof target.onBreak === 'function') {
      try {
        if (target.onBreak(info || null) === false) return false;
      } catch (err) {
        reportError(err, 'destruction', 'onBreak');
      }
    } else {
      target.alive = false;
      if (target.mesh) target.mesh.visible = false;
      if (target.body && G.physics) {
        G.physics.unbind(target.body);
        G.physics.remove(target.body);
        target.body = null;
      }
      G.entities.remove(target);
    }
    target.broken = true;
    this.broken++;
    const kind = target.material || target.kind || 'concrete';
    const fx = KIND_FX[kind] || KIND_FX.concrete;
    if (target.pos) {
      if (G.particles) G.particles.emit(fx[0], target.pos, { scale: Math.max(0.6, target.radius || 1) });
      if (G.audio) G.audio.play(fx[1], { pos: target.pos });
      stimulus.pos = target.pos;
      stimulus.source = (info && (info.instigator || info.source)) || null;
      G.events.emit('stimulus', stimulus);
    }
    G.events.emit('prop:break', { prop: target, kind, pos: target.pos || null, info: info || null });
    return true;
  },
});

export default destruction;
