// MUGEN CITY — slow projectiles (module `combat`, helper of weapons.js / combat.js): rockets
// (swept, accelerating, optional homing), grenades (bouncing dynamic bodies with a fuse),
// molotovs (break on contact → fire pools), sticky bombs (stick to whatever they touch, follow
// vehicles, detonate on fuse or `detonate(owner)`). Pooled meshes from cmb_models.js, trails from
// G.fx. Every projectile is an entity of type 'projectile' (NPCs can see grenades coming).

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { createProjectileModel } from './cmb_models.js';

const MAX = 24;
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _t = { x: 0, y: 0, z: 0 };
const BLINK_LIGHT = { distance: 6 };
const _dmg = { type: 'explosion', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: '' };
const _ex = { radius: 1, damage: 0, force: 0, instigator: null, source: null, fire: false, size: 1 };
const _rayOpts = { excludeBody: null, filter: null };
let rayOwner = null;
_rayOpts.filter = (c, e) => !e || (e !== rayOwner && e.type !== 'projectile' && e.type !== 'pickup' && !(rayOwner && (e === rayOwner.vehicle || e.vehicle === rayOwner.vehicle || (rayOwner.type === 'vehicle' && e.vehicle === rayOwner))));

const list = [];
let scene = null;
const pool = { rocket: [], grenade: [], molotov: [], sticky: [] };

function acquireMesh(kind) {
  const k = pool[kind] ? kind : 'grenade';
  const m = pool[k].pop() || createProjectileModel(k);
  m.visible = true;
  return m;
}
function releaseMesh(kind, mesh) {
  if (!mesh) return;
  mesh.visible = false;
  if (mesh.parent) mesh.parent.remove(mesh);
  const k = pool[kind] ? kind : 'grenade';
  if (pool[k].length < 8) pool[k].push(mesh);
}

function ensureScene() {
  if (scene) return scene;
  scene = G.scene || (G.renderer && G.renderer.scene) || null;
  return scene;
}

class Projectile {
  constructor() {
    this.type = 'projectile';
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.prev = new THREE.Vector3();
    this.radius = 0.15;
    this.alive = false;
    this.dynamic = true;
    this.kind = 'rocket';
    this.owner = null;
    this.instigator = null;
    this.def = null;
    this.weapon = '';
    this.t = 0;
    this.fuse = 0;
    this.body = null;
    this.mesh = null;
    this.trail = null;
    this.light = null; // grenade: the blinking fuse light mesh
    this.blink = false;
    this.off = null;
    this.target = null;
    this.stuck = null;
    this.stuckLocal = new THREE.Vector3();
    this.bounces = 0;
    this.id = 0;
    this.name = '';
  }
}

function worldOf(e) {
  return e && e.model && e.model.group ? e.model.group : null;
}

export const projectiles = {
  list,
  get count() {
    return list.length;
  },

  init() {
    /* lazy scene lookup */
  },

  /**
   * launch(kind, {owner, instigator, origin, dir, speed, def, weapon, fuse, target, velocity})
   * → Projectile. kinds: rocket | grenade | molotov | sticky.
   */
  launch(kind, o) {
    if (!o || !o.origin || !o.dir) return null;
    const sc = ensureScene();
    while (list.length >= MAX) kill(list[0], false);
    const p = new Projectile();
    p.kind = pool[kind] ? kind : 'grenade';
    p.owner = o.owner || null;
    p.instigator = o.instigator || o.owner || null;
    p.def = o.def || null;
    p.weapon = o.weapon || (p.def && p.def.id) || p.kind;
    p.name = p.kind === 'rocket' ? 'ロケット' : p.kind === 'molotov' ? '火炎瓶' : p.kind === 'sticky' ? '粘着爆弾' : '手榴弾';
    p.pos.set(o.origin.x, o.origin.y, o.origin.z);
    p.prev.copy(p.pos);
    _d.set(o.dir.x, o.dir.y, o.dir.z).normalize();
    const speed = o.speed > 0 ? o.speed : 15;
    p.vel.copy(_d).multiplyScalar(speed);
    if (o.velocity) {
      p.vel.x += o.velocity.x * 0.6;
      p.vel.z += o.velocity.z * 0.6;
    }
    p.fuse = o.fuse !== undefined ? o.fuse : p.def && p.def.fuse > 0 ? p.def.fuse : p.kind === 'sticky' ? 4.5 : p.kind === 'grenade' ? 3.6 : 0;
    p.target = o.target || null;
    p.alive = true;
    p.mesh = acquireMesh(p.kind);
    p.mesh.position.copy(p.pos);
    if (sc) sc.add(p.mesh);
    if (p.kind === 'rocket') {
      p.radius = 0.2;
      if (G.fx && G.fx.trail) {
        try {
          p.trail = G.fx.trail({ entity: p, pos: p.pos, style: 'rocket', width: 0.35 });
        } catch (_) {
          p.trail = null;
        }
      }
    } else {
      makeBody(p);
      if (p.kind === 'molotov' && G.fx && G.fx.trail) {
        try {
          p.trail = G.fx.trail({ entity: p, pos: p.pos, style: 'spark', color: 0xffa040, width: 0.08, life: 0.3, preset: 'fire', rate: 18, scale: 0.35 });
        } catch (_) {
          p.trail = null;
        }
      } else if (p.kind === 'grenade' && G.fx && G.fx.trail) {
        // a thin smoke ribbon draws the arc; the fuse light (update) says where it is now
        try {
          p.trail = G.fx.trail({ entity: p, pos: p.pos, style: 'smoke', color: 0xe4e2dc, width: 0.11, grow: 0.5, life: 1.1, alpha: 0.5 });
        } catch (_) {
          p.trail = null;
        }
      }
      p.light = null;
      p.blink = false;
      if (p.kind === 'grenade' && p.mesh) {
        for (let i = 0; i < p.mesh.children.length; i++) if (p.mesh.children[i].name === 'glowRed') p.light = p.mesh.children[i];
      }
    }
    try {
      G.entities.add(p);
    } catch (err) {
      reportError(err, 'projectiles', 'entities.add');
    }
    list.push(p);
    return p;
  },

  /** detonate(owner?) → number of planted sticky bombs set off (all when owner omitted) */
  detonate(owner) {
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (p.kind !== 'sticky' || (owner && p.owner !== owner)) continue;
      if (p.stuck === null && p.t < 0.3) continue;
      explodeAt(p, p.pos, null);
      n++;
    }
    return n;
  },

  /** clear() — removes every projectile without exploding */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) kill(list[i], false);
  },

  fixedUpdate(dt) {
    const ph = G.physics;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (!p.alive) {
        list.splice(i, 1);
        continue;
      }
      p.t += dt;
      try {
        if (p.kind === 'rocket') tickRocket(p, dt, ph);
        else tickBody(p, dt, ph);
      } catch (err) {
        reportError(err, 'projectiles', 'tick');
        kill(p, false);
      }
    }
  },

  update(dt) {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.alive || !p.mesh) continue;
      if (p.kind === 'rocket') {
        p.mesh.position.copy(p.pos);
        if (p.vel.lengthSq() > 0.01) {
          _v.copy(p.pos).add(p.vel);
          p.mesh.lookAt(_v);
        }
      } else if (p.stuck) {
        const g = worldOf(p.stuck);
        if (g) {
          g.updateMatrixWorld();
          _v.copy(p.stuckLocal).applyMatrix4(g.matrixWorld);
          p.pos.copy(_v);
          p.mesh.position.copy(_v);
          p.mesh.quaternion.copy(g.quaternion);
        }
        const blink = p.fuse > 0 && Math.sin(p.t * (p.fuse - p.t < 1.2 ? 40 : 12)) > 0;
        p.mesh.children.forEach((c) => {
          if (c.material && c.material.emissive) c.material.emissiveIntensity = blink ? 3 : 0.4;
        });
      } else if (p.body && G.physics && !G.physics.bind) {
        p.mesh.position.copy(p.pos);
      }
      if (p.light) {
        // fuse light: blinks faster and faster towards the bang, each blink throws a red glint
        const left = p.fuse > 0 ? p.fuse - p.t : 9;
        const on = Math.sin(p.t * (left < 0.9 ? 46 : left < 2 ? 24 : 13)) > -0.15;
        p.light.visible = on;
        if (on && !p.blink && G.fx && G.fx.lightFlash) {
          const cam = G.camera ? G.camera.position : null;
          if (!cam || cam.distanceToSquared(p.pos) < 45 * 45) G.fx.lightFlash(p.pos, 0xff3018, 7, 0.07, BLINK_LIGHT);
        }
        p.blink = on;
      }
    }
  },
};

/* ------------------------------------------- rockets ----------------------------------------- */

function tickRocket(p, dt, ph) {
  const def = p.def;
  const maxSpeed = (def && def.speed > 0 ? def.speed : 55) * 2.8;
  const range = def && def.range > 0 ? def.range : 220;
  // motor: accelerate, mild gravity before the motor bites
  const sp = p.vel.length();
  if (sp < maxSpeed) p.vel.multiplyScalar(Math.min(maxSpeed, sp + 110 * dt) / Math.max(0.01, sp));
  // the motor holds the line for ~3 s (rockets fly where you aim), then the round drops
  if (p.t > 3) p.vel.y -= 9.8 * dt;
  // homing (NPC launchers / locked aircraft)
  const tg = p.target;
  if (tg && tg.alive !== false && tg.pos && p.t > 0.25) {
    _v.set(tg.pos.x - p.pos.x, tg.pos.y + (tg.height || 1.2) * 0.5 - p.pos.y, tg.pos.z - p.pos.z);
    const dist = _v.length();
    if (dist > 0.5) {
      _v.multiplyScalar(1 / dist);
      const s = p.vel.length();
      _d.copy(p.vel).multiplyScalar(1 / s);
      _d.lerp(_v, Math.min(1, 1.8 * dt)).normalize();
      p.vel.copy(_d).multiplyScalar(s);
      if (dist < 2) {
        explodeAt(p, p.pos, tg);
        return;
      }
    }
  }
  p.prev.copy(p.pos);
  p.pos.addScaledVector(p.vel, dt);
  const len = p.prev.distanceTo(p.pos);
  if (len > 0.001 && ph && ph.raycast) {
    _d.copy(p.pos).sub(p.prev).multiplyScalar(1 / len);
    rayOwner = p.owner;
    _rayOpts.excludeBody = p.owner && p.owner.body ? p.owner.body : null;
    const hit = ph.raycast(p.prev, _d, len + 0.15, _rayOpts);
    rayOwner = null;
    if (hit) {
      _p.copy(hit.point).addScaledVector(_d, -0.12);
      explodeAt(p, _p, hit.entity || null);
      return;
    }
  }
  if (G.world && G.world.isWater && G.world.isWater(p.pos.x, p.pos.z) && p.pos.y < (G.world.waterLevelAt ? G.world.waterLevelAt(p.pos.x, p.pos.z) : 0)) {
    explodeAt(p, p.pos, null);
    return;
  }
  if (p.t > 7 || p.prev.distanceToSquared(p.pos) > 1e6 || p.t * maxSpeed > range * 1.6) explodeAt(p, p.pos, null);
}

/* ------------------------------------------ thrown bodies ------------------------------------ */

function makeBody(p) {
  const ph = G.physics;
  if (!ph || !ph.RAPIER) return;
  const R = ph.RAPIER;
  const desc = R.ColliderDesc.ball(p.kind === 'molotov' ? 0.06 : p.kind === 'grenade' ? 0.066 : 0.05)
    .setRestitution(p.kind === 'grenade' ? 0.38 : p.kind === 'sticky' ? 0.0 : 0.05)
    .setFriction(0.7)
    .setDensity(1);
  try {
    p.body = ph.addBody({ type: 'dynamic', pos: { x: p.pos.x, y: p.pos.y, z: p.pos.z }, colliders: [desc], mass: 0.45, ccd: true, linearDamping: 0.15, angularDamping: 0.6, entity: p, groups: 'PROP' });
    _t.x = p.vel.x;
    _t.y = p.vel.y;
    _t.z = p.vel.z;
    p.body.setLinvel(_t, true);
    _t.x = (Math.random() - 0.5) * 12;
    _t.y = (Math.random() - 0.5) * 12;
    _t.z = (Math.random() - 0.5) * 12;
    p.body.setAngvel(_t, true);
    if (ph.bind) ph.bind(p.body, p.mesh, { interpolate: true });
    if (ph.onContact) {
      p.off = ph.onContact(p.body, (other, info) => onContact(p, other, info), { minImpulse: 0.02 });
    }
  } catch (err) {
    reportError(err, 'projectiles', 'body');
    p.body = null;
  }
}

function onContact(p, other, info) {
  if (!p.alive || p.stuck) return;
  if (other && (other === p.owner || other.type === 'projectile')) return;
  if (p.kind === 'molotov') {
    _p.copy(info && info.point ? info.point : p.pos);
    shatter(p, _p, other);
    return;
  }
  if (p.kind === 'sticky') {
    stick(p, other, info);
    return;
  }
  // grenade bounce
  if (info && info.impulse > 0.4 && p.bounces < 6) {
    p.bounces++;
    if (G.audio) G.audio.play('hit_metal', { pos: p.pos, volume: Math.min(0.5, 0.1 + info.impulse * 0.05), pitch: 1.3 });
  }
  if (other && other.alive !== false && p.t > 0.08 && (other.type === 'npc' || other.type === 'animal' || other.type === 'player') && info && info.impulse > 0.5 && G.combat) {
    _dmg.type = 'collision';
    _dmg.source = p;
    _dmg.instigator = p.instigator;
    _dmg.point = p.pos;
    _dmg.dir = _d.copy(p.vel).normalize();
    _dmg.impulse = 20;
    _dmg.weapon = p.weapon;
    G.combat.dealDamage(other, 4, _dmg);
  }
}

function shatter(p, point, other) {
  if (!p.alive) return;
  const inst = p.instigator;
  if (G.audio) G.audio.play('glass_break', { pos: point, volume: 0.9 });
  if (G.fx && G.fx.glassShatter) G.fx.glassShatter(point, 0.5, _d.copy(p.vel).normalize());
  if (G.particles) G.particles.emit('fire', point, { count: 18, scale: 1.4, speed: 1.6 });
  if (G.fire && G.fire.ignite) {
    const size = p.def && p.def.explosive ? 1.2 : 1.6;
    G.fire.ignite(point.clone(), { size, instigator: inst, fuel: 22 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.random();
      _v.set(point.x + Math.cos(a) * 1.3, point.y + 0.1, point.z + Math.sin(a) * 1.3);
      G.fire.ignite(_v.clone(), { size: size * 0.7, instigator: inst, fuel: 16 });
    }
    if (other && other.flammable && other.alive !== false) G.fire.ignite(other, { size: 0.8, instigator: inst });
  }
  if (other && other.alive !== false && G.combat && other.type !== 'structure') {
    _dmg.type = 'fire';
    _dmg.source = p;
    _dmg.instigator = inst;
    _dmg.point = point;
    _dmg.dir = _d;
    _dmg.impulse = 10;
    _dmg.weapon = p.weapon;
    G.combat.dealDamage(other, p.def ? p.def.damage : 30, _dmg);
  }
  emitStim('fire', point, 40, 0.8, inst);
  if (inst === G.player && G.police && G.police.reportCrime) G.police.reportCrime('arson', point, { instigator: inst, severity: 2 });
  kill(p, false);
}

function stick(p, other, info) {
  const ph = G.physics;
  if (!ph || !p.body) return;
  if (G.audio) G.audio.play('hit_metal', { pos: p.pos, volume: 0.5, pitch: 0.7 });
  if (other && other.type === 'vehicle' && worldOf(other)) {
    const g = worldOf(other);
    g.updateMatrixWorld();
    _v.copy(info && info.point ? info.point : p.pos);
    _m.copy(g.matrixWorld).invert();
    p.stuckLocal.copy(_v).applyMatrix4(_m);
    p.stuck = other;
    if (ph.unbind) ph.unbind(p.body);
    if (p.off) p.off();
    p.off = null;
    ph.remove(p.body);
    p.body = null;
    p.pos.copy(_v);
    return;
  }
  // stick to the world: freeze the body where it is
  try {
    p.body.setBodyType(ph.RAPIER.RigidBodyType.Fixed, true);
  } catch (_) {
    /* body gone */
  }
  p.stuck = { pos: p.pos.clone() };
  const tr = p.body.translation();
  p.pos.set(tr.x, tr.y, tr.z);
}

function tickBody(p, dt, ph) {
  if (p.body) {
    const tr = p.body.translation();
    p.pos.set(tr.x, tr.y, tr.z);
    const lv = p.body.linvel();
    p.vel.set(lv.x, lv.y, lv.z);
    if (ph && ph.keepInWorld) ph.keepInWorld(p.body);
    if (p.pos.y < -300 || !Number.isFinite(p.pos.y)) {
      kill(p, false);
      return;
    }
    // water: molotovs fizzle, grenades still explode (dulled)
    if (p.kind === 'molotov' && G.world && G.world.isWater && G.world.isWater(p.pos.x, p.pos.z) && p.pos.y < 0.05) {
      if (G.fx && G.fx.splash) G.fx.splash(p.pos, 0.5, { sound: true });
      kill(p, false);
      return;
    }
  }
  if (p.fuse > 0 && p.t >= p.fuse) {
    explodeAt(p, p.pos, null);
    return;
  }
  if (p.t > 60) kill(p, false);
}

/* -------------------------------------------- common ----------------------------------------- */

const stim = { kind: '', pos: null, radius: 0, intensity: 0, source: null };
function emitStim(kind, pos, radius, intensity, source) {
  stim.kind = kind;
  stim.pos = pos;
  stim.radius = radius;
  stim.intensity = intensity;
  stim.source = source || null;
  G.events.emit('stimulus', stim);
}

function explodeAt(p, point, directEntity) {
  if (!p.alive) return;
  const def = p.def;
  const ex = def && def.explosive ? def.explosive : { radius: 6, damage: 150, force: 7000 };
  const C = G.combat;
  _p.copy(point);
  if (C) {
    try {
      if (directEntity && directEntity.alive !== false && directEntity !== p.owner && def && def.damage > ex.damage && C.dealDamage) {
        _dmg.type = 'explosion';
        _dmg.source = p.owner;
        _dmg.instigator = p.instigator;
        _dmg.point = _p;
        _dmg.dir = _d.copy(p.vel).normalize();
        _dmg.impulse = ex.force * 0.4;
        _dmg.weapon = p.weapon;
        C.dealDamage(directEntity, def.damage, _dmg);
      }
      _ex.radius = ex.radius;
      _ex.damage = ex.damage;
      _ex.force = ex.force;
      _ex.instigator = p.instigator;
      _ex.source = p;
      _ex.fire = !!(def && def.fire);
      _ex.size = Math.max(0.5, ex.radius / 7);
      if (p.stuck && p.stuck.type === 'vehicle') _ex.source = null;
      C.explode(_p, _ex);
    } catch (err) {
      reportError(err, 'projectiles', 'explode');
    }
  }
  kill(p, true);
}

function kill(p, exploded) {
  if (!p.alive) return;
  p.alive = false;
  const ph = G.physics;
  if (p.off) {
    try {
      p.off();
    } catch (_) {
      /* already removed */
    }
    p.off = null;
  }
  if (p.body && ph) {
    try {
      if (ph.unbind) ph.unbind(p.body);
      ph.remove(p.body);
    } catch (_) {
      /* already removed */
    }
    p.body = null;
  }
  if (p.trail) {
    try {
      p.trail.stop();
    } catch (_) {
      /* gone */
    }
    p.trail = null;
  }
  if (p.light) p.light.visible = true;
  p.light = null;
  if (p.mesh) {
    releaseMesh(p.kind, p.mesh);
    p.mesh = null;
  }
  try {
    G.entities.remove(p);
  } catch (_) {
    /* not registered */
  }
  const i = list.indexOf(p);
  if (i >= 0) list.splice(i, 1);
  void exploded;
}

export default projectiles;
