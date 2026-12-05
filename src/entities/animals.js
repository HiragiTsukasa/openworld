// MUGEN CITY — animals (G.animals).
//
// FOUNDATION STUB — to be replaced by the `npc` module. `G.animals.spawn(kind, opts)` creates a
// placeholder animal (a few boxes) that wanders, runs from loud stimuli and can be hurt / killed.
// No ambient population yet (`setDensity` only stores the value).
//
//   G.animals.spawn(kind, {pos, yaw}) → Animal (entity type 'animal')
//   G.animals.despawn(a), G.animals.list, G.animals.kinds, G.animals.setDensity(0..1), G.animals.clear()

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { rigSheet } from './animal_rig.js';

// kind → [name, body length, body height, leg length, colour, walk speed, run speed, health, sound]
const KINDS = {
  dog: ['イヌ', 0.75, 0.3, 0.32, 0xb98a55, 1.4, 6.5, 40, 'dog'],
  cat: ['ネコ', 0.45, 0.2, 0.18, 0x3a3a3a, 1.1, 6, 20, 'cat'],
  deer: ['シカ', 1.3, 0.5, 0.75, 0x9a6b3d, 1.5, 9, 70, ''],
  cow: ['ウシ', 2.0, 0.85, 0.7, 0xf2f2f0, 0.9, 4, 160, 'cow'],
  boar: ['イノシシ', 1.1, 0.5, 0.35, 0x4a3a2c, 1.2, 7, 90, ''],
  pigeon: ['ハト', 0.25, 0.14, 0.08, 0x8d9299, 0.6, 3, 5, 'bird'],
  crow: ['カラス', 0.3, 0.16, 0.09, 0x16161a, 0.6, 3.5, 6, 'crow'],
  seagull: ['カモメ', 0.34, 0.16, 0.09, 0xf2f2f0, 0.6, 3.5, 6, 'seagull'],
};

const list = [];
const geo = new THREE.BoxGeometry(1, 1, 1);
const _v = new THREE.Vector3();
const DOWN = { x: 0, y: -1, z: 0 };
const warned = new Set();
let groundOpts = null;

function groundY(x, z, fromY) {
  const world = G.world;
  if (world && world.groundAt) {
    const y = world.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  _v.set(x, fromY + 2, z);
  const hit = G.physics.raycast(_v, DOWN, 60, groundOpts);
  return hit ? hit.point.y : fromY;
}

function buildModel(def) {
  const len = def[1];
  const h = def[2];
  const leg = def[3];
  const group = new THREE.Group();
  const mat = G.materials.solid(def[4], { roughness: 0.9 });
  const add = (w, hh, d, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(w, hh, d);
    m.position.set(x, y, z);
    m.castShadow = true;
    group.add(m);
    return m;
  };
  add(h * 0.9, h, len, 0, leg + h / 2, 0); // body
  add(h * 0.7, h * 0.7, h * 0.8, 0, leg + h * 1.05, len / 2 + h * 0.2); // head
  const lw = Math.max(0.03, h * 0.22);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(lw, leg, lw, sx * h * 0.3, leg / 2, sz * len * 0.36);
  return group;
}

export const animals = registerSystem({
  name: 'animals',
  order: 70,
  stub: true,

  list,
  kinds: Object.keys(KINDS),
  density: 1,

  /** spawn(kind, {pos, yaw}) → Animal entity (unknown kinds → dog, one warning). */
  spawn(kind, opts) {
    const o = opts || {};
    let def = KINDS[kind];
    if (!def) {
      if (!warned.has(kind)) {
        warned.add(kind);
        console.warn('[MUGEN] animals.spawn: unknown kind "' + kind + '" (dog used)');
      }
      kind = 'dog';
      def = KINDS.dog;
    }
    const ref = G.player && G.player.pos ? G.player.pos : { x: 0, y: 0, z: 0 };
    const p = o.pos || ref;
    const a = {
      type: 'animal',
      kind,
      name: def[0],
      faction: 'animal',
      pos: new THREE.Vector3(p.x || 0, 0, p.z || 0),
      velocity: new THREE.Vector3(),
      yaw: o.yaw || 0,
      radius: Math.max(0.3, def[1] * 0.6),
      alive: true,
      health: def[7],
      maxHealth: def[7],
      flammable: true,
      /** 'idle' | 'walk' | 'flee' | 'dead' */
      state: 'idle',
      group: buildModel(def),
      _def: def,
      _timer: 0,
      _from: null,
      _gone: 0,
      takeDamage(n, info) {
        if (!a.alive || !(n > 0)) return 0;
        const d = Math.min(n, a.health);
        a.health -= d;
        if (a.health <= 0) {
          a.alive = false;
          a.state = 'dead';
          a._gone = 20;
          a.velocity.set(0, 0, 0);
          a.group.rotation.z = Math.PI / 2;
          G.events.emit('death', { entity: a, info: info || null });
        } else a.flee((info && (info.instigator || info.source)) || a);
        return d;
      },
      flee(from) {
        if (!a.alive) return;
        a.state = 'flee';
        a._from = from && from.pos ? from.pos : from || null;
        a._timer = 6;
        if (def[8] && G.audio) G.audio.play(def[8], { pos: a.pos });
      },
    };
    a.pos.y = Number.isFinite(p.y) && o.pos ? p.y : groundY(a.pos.x, a.pos.z, ref.y || 0);
    a.group.position.copy(a.pos);
    a.group.rotation.y = a.yaw;
    G.scene.add(a.group);
    G.entities.add(a);
    list.push(a);
    return a;
  },

  /** despawn(animal) — idempotent. */
  despawn(a) {
    const i = list.indexOf(a);
    if (i < 0) return;
    list.splice(i, 1);
    a.alive = false;
    G.entities.remove(a);
    if (a.group.parent) a.group.parent.remove(a.group);
  },

  /** clear() — despawns every animal. */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) this.despawn(list[i]);
  },

  /** setDensity(0..1) — ambient wildlife density (stub: stored only). */
  setDensity(d) {
    this.density = Math.max(0, Math.min(1, Number(d) || 0));
  },

  init() {
    if (G.debug && G.debug.register) G.debug.register('animalSheet', (o) => rigSheet(o));
    const g = G.physics.GROUPS;
    groundOpts = { groups: g.TERRAIN | g.STATIC };
    G.events.on('stimulus', (s) => {
      if (!s || !s.pos || list.length === 0) return;
      if (s.kind !== 'gunfire' && s.kind !== 'explosion' && s.kind !== 'honk' && s.kind !== 'crash') return;
      const r = Math.min(s.radius || 30, 80);
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (a.alive && a.pos.distanceToSquared(s.pos) < r * r) a.flee({ x: s.pos.x, y: s.pos.y, z: s.pos.z });
      }
    });
  },

  fixedUpdate(dt) {
    for (let i = list.length - 1; i >= 0; i--) {
      const a = list[i];
      if (!a.alive) {
        a._gone -= dt;
        if (a._gone <= 0) this.despawn(a);
        continue;
      }
      a._timer -= dt;
      let speed = 0;
      if (a.state === 'flee') {
        if (a._timer <= 0) a.state = 'idle';
        else {
          const f = a._from;
          if (f) {
            const want = Math.atan2(a.pos.x - f.x, a.pos.z - f.z);
            const d = Math.atan2(Math.sin(want - a.yaw), Math.cos(want - a.yaw));
            a.yaw += Math.max(-5 * dt, Math.min(5 * dt, d));
          }
          speed = a._def[6];
        }
      } else if (a._timer <= 0) {
        a.state = a.state === 'walk' ? 'idle' : 'walk';
        a._timer = a.state === 'walk' ? 2 + Math.random() * 4 : 1 + Math.random() * 4;
        if (a.state === 'walk') a.yaw += (Math.random() - 0.5) * 2.5;
      }
      if (a.state === 'walk') speed = a._def[5];
      if (speed > 0) {
        const nx = a.pos.x + Math.sin(a.yaw) * speed * dt;
        const nz = a.pos.z + Math.cos(a.yaw) * speed * dt;
        const world = G.world;
        if (world && world.isWater && world.isWater(nx, nz)) {
          a.yaw += Math.PI * 0.7;
          speed = 0;
        } else {
          a.pos.set(nx, groundY(nx, nz, a.pos.y), nz);
        }
      }
      a.velocity.set(Math.sin(a.yaw) * speed, 0, Math.cos(a.yaw) * speed);
    }
  },

  update() {
    const t = G.time.game;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      a.group.position.copy(a.pos);
      if (!a.alive) continue;
      a.group.rotation.y = a.yaw;
      // a little hop while moving
      const sp = Math.abs(a.velocity.x) + Math.abs(a.velocity.z);
      if (sp > 0.1) a.group.position.y += Math.abs(Math.sin(t * (6 + sp))) * 0.04 * a._def[2] * 4;
    }
  },
});

export default animals;
