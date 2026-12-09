// MUGEN CITY — special weapons (module `combat`, helper of weapons.js):
// * gravity gun: grabs any dynamic body (props, vehicles, debris, ragdolls / NPCs) within range and
//   a mass limit, holds it floating in front of the aim, charges while the trigger is held and
//   launches it (thrown-object damage through G.combat.trackThrown). Anchored breakable props are
//   ripped out first (G.props.breakAll) and grabbed on the next tick.
// * jets: flamethrower (flame jet + ignition), water gun (push + extinguish + wet decals) and fire
//   extinguisher (foam, extinguish) as continuous emitters with a damage / push cone per tick.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';

const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _t = { x: 0, y: 0, z: 0 };
const _near = [];
const _dmg = { type: 'fire', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: '' };
const stim = { kind: '', pos: null, radius: 0, intensity: 0, source: null };
function emitStim(kind, pos, radius, intensity, source) {
  stim.kind = kind;
  stim.pos = pos;
  stim.radius = radius;
  stim.intensity = intensity;
  stim.source = source || null;
  G.events.emit('stimulus', stim);
}
function aimOf(p, origin, dir) {
  if (p && typeof p.getAim === 'function') return p.getAim(origin, dir);
  const yaw = (p && p.yaw) || 0;
  origin.set(p.pos.x, p.pos.y + 1.45, p.pos.z);
  dir.set(Math.sin(yaw), 0, Math.cos(yaw));
  return dir;
}
function muzzle(out) {
  const W = G.weapons;
  const m = W && W.model;
  if (m && m.muzzle && m.group.parent) return m.muzzle.getWorldPosition(out);
  return null;
}
function validBody(b) {
  return !!(b && typeof b.isValid === 'function' && b.isValid());
}

/* ------------------------------------------ gravity gun -------------------------------------- */

const GRAV = {
  held: null, // entity (may be null for an anonymous body)
  body: null,
  owner: null,
  dist: 3,
  charge: 0,
  charging: false,
  virtual: false, // NPC without a dynamic body: position driven
  gravScale: 1,
  farT: 0,
  beam: null,
  sparkT: 0,
  rip: null, // {entity, t} pending re-grab after breaking an anchored prop
  hum: null,
  massLimit: 3500,
};

const _grabOpts = { excludeBody: null, filter: null };
let grabOwner = null;
_grabOpts.filter = (c, e) => !e || (e !== grabOwner && e.type !== 'projectile' && e.type !== 'pickup' && e.type !== 'fire');

function bodyOf(e) {
  const b = e && e.body;
  return validBody(b) && b.isDynamic && b.isDynamic() ? b : null;
}
function massOf(b) {
  try {
    return b.mass();
  } catch (_) {
    return 0;
  }
}

export const gravity = {
  get held() {
    return GRAV.held || GRAV.body || null;
  },
  get owner() {
    return GRAV.owner;
  },
  get charge() {
    return GRAV.charge;
  },
  set charge(v) {
    GRAV.charge = v;
  },
  get charging() {
    return GRAV.charging;
  },
  get massLimit() {
    return GRAV.massLimit;
  },
  set massLimit(v) {
    GRAV.massLimit = v;
  },

  init() {
    G.events.on('vehicle:despawn', (e) => {
      if (GRAV.held && e && e.vehicle === GRAV.held) this.drop(true);
    });
    G.events.on('npc:despawn', (e) => {
      if (GRAV.held && e && e.npc === GRAV.held) this.drop(true);
    });
  },

  /**
   * grab(owner, origin, dir, range) → true when something was grabbed (or an anchored prop was
   * ripped out — grabbed on the next tick).
   */
  grab(owner, origin, dir, range) {
    if (GRAV.held || GRAV.body) return false;
    const ph = G.physics;
    if (!ph || !ph.raycast) return false;
    grabOwner = owner;
    _grabOpts.excludeBody = owner && owner.body ? owner.body : null;
    const hit = ph.raycast(origin, dir, range || 24, _grabOpts);
    grabOwner = null;
    if (!hit) return false;
    const e = hit.entity || null;
    const cheat = !!(G.sandbox && G.sandbox.cheats && (G.sandbox.cheats.megaGravity || G.sandbox.cheats.superStrength));
    const limit = cheat ? Infinity : GRAV.massLimit;
    let body = e ? bodyOf(e) : validBody(hit.body) && hit.body.isDynamic() ? hit.body : null;
    if (!body && e && (e.type === 'npc' || e.type === 'animal') && e.alive !== false) {
      // ragdoll it; a physical ragdoll body may appear, otherwise drive its position
      if (typeof e.ragdoll === 'function') e.ragdoll({ impulse: { x: 0, y: 2, z: 0 }, duration: 30 });
      body = bodyOf(e);
      GRAV.virtual = !body;
    } else GRAV.virtual = false;
    if (!body && e && e._prop && e.alive !== false && !e.dynamic && e.vehicleBreakable !== false && G.props && G.props.breakAll) {
      // rip an anchored prop out of the ground
      _dmg.type = 'collision';
      _dmg.source = owner;
      _dmg.instigator = owner;
      _dmg.point = hit.point;
      _dmg.dir = dir;
      _dmg.impulse = 4000;
      _dmg.weapon = 'gravity_gun';
      G.props.breakAll(e.pos, 0.6, _dmg);
      GRAV.rip = { entity: e, t: 0.25, owner, dist: Math.max(2.4, Math.min(5, hit.distance)) };
      if (G.audio) G.audio.play('crash_small', { pos: e.pos, volume: 0.6 });
      return true;
    }
    if (!body && !GRAV.virtual) return false;
    if (body && massOf(body) > limit) {
      if (G.ui && G.ui.notify && owner === G.player) G.ui.notify('重すぎる', { icon: 'warning', type: 'bad', duration: 1.2 });
      return false;
    }
    return hold(owner, e, body, Math.max(2.4, Math.min(5.5, hit.distance)));
  },

  /** beginCharge() — trigger pressed while holding: charge until release → launch() */
  beginCharge() {
    if (!GRAV.held && !GRAV.body) return;
    GRAV.charging = true;
    GRAV.charge = 0;
  },

  /** launch() → true — throws the held object along the aim (strength from `charge`) */
  launch() {
    const owner = GRAV.owner;
    if (!owner || (!GRAV.held && !GRAV.body)) return false;
    aimOf(owner, _o, _d);
    const e = GRAV.held;
    const body = GRAV.body;
    const charge = GRAV.charge;
    const speed = 14 + charge * 30;
    if (body && validBody(body)) {
      body.setGravityScale(GRAV.gravScale, true);
      _t.x = _d.x * speed;
      _t.y = _d.y * speed + 1.5;
      _t.z = _d.z * speed;
      body.setLinvel(_t, true);
      _t.x = (Math.random() - 0.5) * 6;
      _t.y = (Math.random() - 0.5) * 6;
      _t.z = (Math.random() - 0.5) * 6;
      body.setAngvel(_t, true);
      body.wakeUp();
      if (e) {
        e.thrownBy = owner;
        e.thrownAt = G.time.now;
      }
      if (G.combat && G.combat.trackThrown) G.combat.trackThrown(e, body, owner, { mass: massOf(body), speed });
    } else if (e && GRAV.virtual) {
      if (typeof e.ragdoll === 'function') e.ragdoll({ impulse: { x: _d.x * speed * 0.8, y: 3 + charge * 4, z: _d.z * speed * 0.8 }, duration: 3 });
      if (G.combat) {
        _dmg.type = 'crush';
        _dmg.source = owner;
        _dmg.instigator = owner;
        _dmg.point = e.pos;
        _dmg.dir = _d;
        _dmg.impulse = speed * 20;
        _dmg.weapon = 'gravity_gun';
        G.combat.dealDamage(e, 8 + charge * 30, _dmg);
      }
      e.held = null;
    }
    const pos = e && e.pos ? e.pos : _v.set(_t.x, _t.y, _t.z);
    if (G.audio) G.audio.play('whoosh', { pos, volume: 0.9, pitch: 0.7 });
    if (G.particles) G.particles.emit('electric', pos, { count: 14, scale: 1.4, color: 0x2de2e6 });
    if (G.fx && G.fx.shake) G.fx.shake(0.08 + charge * 0.12);
    emitStim('throw', pos, 20, 0.4 + charge * 0.5, owner);
    release(false);
    return true;
  },

  /** drop(silent) — releases without launching */
  drop(silent) {
    if (!GRAV.held && !GRAV.body) {
      GRAV.rip = null;
      return;
    }
    release(!silent);
  },

  fixedUpdate(dt) {
    // pending rip → grab the now dynamic body
    if (GRAV.rip) {
      const r = GRAV.rip;
      r.t -= dt;
      if (r.t <= 0) {
        GRAV.rip = null;
        const e = r.entity;
        let b = bodyOf(e);
        if (!b && G.props && G.props.nearest) {
          const e2 = G.props.nearest(e.pos, 1.2);
          b = bodyOf(e2);
          if (b) hold(r.owner, e2, b, r.dist);
        } else if (b) hold(r.owner, e, b, r.dist);
      }
    }
    const owner = GRAV.owner;
    if (!owner) return;
    if (owner.alive === false || (owner === G.player && owner.state !== 'foot')) {
      release(true);
      return;
    }
    aimOf(owner, _o, _d);
    _w.copy(_o).addScaledVector(_d, GRAV.dist);
    const e = GRAV.held;
    const body = GRAV.body;
    if (body) {
      if (!validBody(body) || (e && e.alive === false && e.type !== 'npc')) {
        release(true);
        return;
      }
      const tr = body.translation();
      _v.set(_w.x - tr.x, _w.y - tr.y, _w.z - tr.z);
      const far = _v.length();
      if (far > 7) {
        GRAV.farT += dt;
        if (GRAV.farT > 0.6) {
          release(true);
          return;
        }
      } else GRAV.farT = 0;
      const k = Math.min(1, 26 / Math.max(1, far * 6));
      _v.multiplyScalar(12 * k);
      const sp = _v.length();
      if (sp > 28) _v.multiplyScalar(28 / sp);
      _t.x = _v.x;
      _t.y = _v.y;
      _t.z = _v.z;
      body.setLinvel(_t, true);
      const av = body.angvel();
      _t.x = av.x * 0.86;
      _t.y = av.y * 0.86;
      _t.z = av.z * 0.86;
      body.setAngvel(_t, true);
      body.wakeUp();
      if (e && e.type === 'vehicle' && typeof e.setControls === 'function') e.setControls({ throttle: 0, brake: 0, handbrake: 0 });
    } else if (e && GRAV.virtual) {
      if (e.alive === false) {
        release(true);
        return;
      }
      _w.y -= (e.height || 1.7) * 0.5;
      e.pos.lerp(_w, Math.min(1, dt * 10));
      if (e.velocity) e.velocity.set(0, 0, 0);
      if (typeof e.ragdoll === 'function' && (e.state !== 'ragdoll' || (G.time.frame & 31) === 0)) e.ragdoll({ impulse: { x: 0, y: 0.5, z: 0 }, duration: 30 });
      if (e.body && typeof e.body.setNextKinematicTranslation === 'function') {
        _t.x = e.pos.x;
        _t.y = e.pos.y + (e.height || 1.7) * 0.5;
        _t.z = e.pos.z;
        e.body.setNextKinematicTranslation(_t);
      }
    }
  },

  update(dt) {
    const owner = GRAV.owner;
    const e = GRAV.held;
    const body = GRAV.body;
    if (!owner || (!e && !body)) {
      if (GRAV.beam) GRAV.beam.visible = false;
      return;
    }
    // beam from the muzzle to the object
    const from = muzzle(_o) || _o.set(owner.pos.x, owner.pos.y + 1.4, owner.pos.z);
    if (body && validBody(body)) {
      const tr = body.translation();
      _w.set(tr.x, tr.y, tr.z);
    } else if (e) _w.set(e.pos.x, e.pos.y + (e.height || 1) * 0.5, e.pos.z);
    const beam = ensureBeam();
    if (beam) {
      beam.visible = true;
      _v.copy(_w).sub(from);
      const len = _v.length();
      beam.position.copy(from).addScaledVector(_v, 0.5);
      beam.scale.set(1 + GRAV.charge * 1.5, len, 1 + GRAV.charge * 1.5);
      _v.multiplyScalar(1 / Math.max(1e-4, len));
      beam.quaternion.setFromUnitVectors(UP, _v);
      beam.material.opacity = 0.35 + Math.sin(G.time.now * 14) * 0.1 + GRAV.charge * 0.4;
    }
    GRAV.sparkT -= dt;
    if (GRAV.sparkT <= 0 && G.particles) {
      GRAV.sparkT = 0.18 - GRAV.charge * 0.1;
      G.particles.emit('electric', _w, { count: 2 + Math.round(GRAV.charge * 4), scale: 0.7 + GRAV.charge, color: 0x2de2e6 });
    }
    if (GRAV.hum) GRAV.hum.setPos(_w);
  },
};

const UP = new THREE.Vector3(0, 1, 0);
function ensureBeam() {
  if (GRAV.beam) return GRAV.beam;
  const sc = G.scene || (G.renderer && G.renderer.scene);
  if (!sc) return null;
  const geo = new THREE.CylinderGeometry(0.03, 0.05, 1, 8, 1, true);
  const mat = new THREE.MeshBasicMaterial({ color: 0x2de2e6, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 15;
  m.frustumCulled = false;
  sc.add(m);
  GRAV.beam = m;
  return m;
}

function hold(owner, e, body, dist) {
  GRAV.owner = owner;
  GRAV.held = e || null;
  GRAV.body = body || null;
  GRAV.dist = dist + (e && e.radius ? Math.min(2.5, e.radius * 0.6) : 0.3);
  GRAV.charge = 0;
  GRAV.charging = false;
  GRAV.farT = 0;
  if (body) {
    GRAV.gravScale = typeof body.gravityScale === 'function' ? body.gravityScale() : 1;
    body.setGravityScale(0, true);
    body.wakeUp();
  }
  if (e) e.held = owner;
  const pos = e && e.pos ? e.pos : owner.pos;
  if (G.audio) {
    G.audio.play('grapple', { pos, volume: 0.7, pitch: 1.1 });
    GRAV.hum = G.audio.play('jetpack', { pos, volume: 0.18, loop: true, pitch: 0.6 });
  }
  if (G.particles) G.particles.emit('electric', pos, { count: 10, scale: 1.2, color: 0x2de2e6 });
  if (e && e.type === 'vehicle') emitStim('theft', pos, 18, 0.5, owner);
  return true;
}

function release(sound) {
  const e = GRAV.held;
  const body = GRAV.body;
  if (body && validBody(body)) {
    try {
      body.setGravityScale(GRAV.gravScale, true);
      body.wakeUp();
    } catch (_) {
      /* body removed */
    }
  }
  if (e) {
    e.held = null;
    if (GRAV.virtual && typeof e.ragdoll === 'function' && e.alive !== false) e.ragdoll({ impulse: { x: 0, y: 1, z: 0 }, duration: 1.2 });
  }
  if (GRAV.hum) {
    GRAV.hum.stop(0.15);
    GRAV.hum = null;
  }
  if (sound && G.audio && e && e.pos) G.audio.play('whoosh', { pos: e.pos, volume: 0.3 });
  GRAV.held = null;
  GRAV.body = null;
  GRAV.owner = null;
  GRAV.charge = 0;
  GRAV.charging = false;
  GRAV.virtual = false;
  GRAV.rip = null;
  if (GRAV.beam) GRAV.beam.visible = false;
}

/* --------------------------------------------- jets ------------------------------------------ */

const JET = { def: null, shooter: null, emitter: null, idle: 0, loop: null, groundT: 0, dir: new THREE.Vector3(), pos: new THREE.Vector3(), active: false };
const JET_PRESET = { flamethrower: 'flame_jet', water_gun: 'water_jet', fire_extinguisher: 'steam' };
const JET_COLOR = { fire_extinguisher: 0xf4f6f8 };
// flamethrower on the ground: every hit at least `spacing` m from the last ones leaves a burning
// pool (so a sweep draws a line of fire, also on asphalt); a held jet tops its pool up; at most
// `cap` pools burn at once — the oldest has to burn down before a new one is lit
const FLAME_GROUND = { spacing: 1, size: 1.3, fuel: 10, cap: 24, refresh: 2.5 };
const flameLit = []; // {x, y, z, t} of the pools still burning
const flamePool = [];
const flameStat = { ignitions: 0, refreshed: 0, capped: 0 };

function lightGround(hit, shooter) {
  const F = G.fire;
  if (!F || typeof F.ignite !== 'function' || !hit || !hit.point) return false;
  const now = G.time && Number.isFinite(G.time.game) ? G.time.game : 0;
  const pt = hit.point;
  let n = 0;
  let near = null;
  let nd = FLAME_GROUND.spacing * FLAME_GROUND.spacing;
  for (let i = 0; i < flameLit.length; i++) {
    const e = flameLit[i];
    if (now - e.t >= FLAME_GROUND.fuel || now < e.t) {
      flamePool.push(e);
      continue;
    }
    flameLit[n++] = e;
    const dx = e.x - pt.x;
    const dy = e.y - pt.y;
    const dz = e.z - pt.z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < nd) {
      nd = d;
      near = e;
    }
  }
  flameLit.length = n;
  if (near) {
    if (now - near.t < FLAME_GROUND.refresh) return false;
    near.t = now;
    flameStat.refreshed++;
  } else {
    if (flameLit.length >= FLAME_GROUND.cap) {
      flameStat.capped++;
      return false;
    }
    const e = flamePool.pop() || { x: 0, y: 0, z: 0, t: 0 };
    e.x = pt.x;
    e.y = pt.y;
    e.z = pt.z;
    e.t = now;
    flameLit.push(e);
    flameStat.ignitions++;
  }
  F.ignite(pt, { size: FLAME_GROUND.size, instigator: shooter, fuel: FLAME_GROUND.fuel, normal: hit.normal });
  return true;
}

const _jetRay = { excludeBody: null };
const DOWN = new THREE.Vector3(0, -1, 0);
function jetFilter(e) {
  return e && e.alive !== false && e !== JET.shooter && e.type !== 'projectile' && e.type !== 'pickup' && (typeof e.takeDamage === 'function' || e.body || e.onFire || e.flammable);
}

export const jets = {
  get active() {
    return JET.active;
  },
  /** flamethrower ground fire: {ignitions, refreshed, capped, burning, cap, spacing, size, fuel} */
  get ground() {
    return { ignitions: flameStat.ignitions, refreshed: flameStat.refreshed, capped: flameStat.capped, burning: flameLit.length, cap: FLAME_GROUND.cap, spacing: FLAME_GROUND.spacing, size: FLAME_GROUND.size, fuel: FLAME_GROUND.fuel };
  },
  get weapon() {
    return JET.def ? JET.def.id : '';
  },

  init() {
    /* nothing */
  },

  /**
   * tick(shooter, def, muzzle, dir, eye) → true. One jet tick (called at `def.rate` per second):
   * particles + cone effects (burn / push / extinguish) + ground effects.
   */
  tick(shooter, def, muzzlePos, dir, eye) {
    JET.def = def;
    JET.shooter = shooter;
    JET.idle = 0.16;
    JET.pos.copy(muzzlePos);
    JET.dir.copy(dir).normalize();
    const preset = JET_PRESET[def.id] || 'spray';
    if (!JET.active) {
      JET.active = true;
      if (G.particles && G.particles.emitter) {
        try {
          JET.emitter = G.particles.emitter(preset, { pos: JET.pos, dir: JET.dir, rate: def.id === 'flamethrower' ? 90 : 70, scale: def.id === 'fire_extinguisher' ? 1.1 : 1, color: JET_COLOR[def.id] });
        } catch (_) {
          JET.emitter = null;
        }
      }
      // no dedicated spray sound in the library: a pitched-up wind loop on the sfx bus hisses
      if (G.audio) JET.loop = def.id === 'flamethrower' ? G.audio.play('flame', { pos: JET.pos, loop: true, volume: 0.9 }) : G.audio.play('wind', { pos: JET.pos, loop: true, volume: 0.55, pitch: 1.9, bus: 'sfx' });
    }
    if (JET.emitter) {
      JET.emitter.pos.copy(JET.pos);
      JET.emitter.dir.copy(JET.dir);
      JET.emitter.active = true;
    }
    // cone effects
    const range = def.range || 8;
    const origin = eye || muzzlePos;
    G.entities.query(origin, range + 1, jetFilter, _near);
    for (let i = 0; i < _near.length; i++) {
      const e = _near[i];
      _v.set(e.pos.x - origin.x, e.pos.y + (e.height || e.radius || 0.5) * 0.5 - origin.y, e.pos.z - origin.z);
      const dist = _v.length();
      if (dist > range + (e.radius || 0) || dist < 1e-3) continue;
      _v.multiplyScalar(1 / dist);
      const cos = _v.dot(JET.dir);
      const halfAngle = 0.22 + Math.min(0.6, (e.radius || 0.4) / Math.max(1, dist));
      if (cos < Math.cos(halfAngle)) continue;
      const k = 1 - Math.min(1, dist / (range + 0.5)) * 0.6;
      affect(shooter, def, e, dist, k);
    }
    _near.length = 0;
    // ground / wall point
    JET.groundT -= 1 / Math.max(1, def.rate || 12);
    if (JET.groundT <= 0 && G.physics && G.physics.raycast) {
      JET.groundT = def.fire ? 0.14 : 0.3;
      _jetRay.excludeBody = shooter && shooter.body ? shooter.body : null;
      let hit = G.physics.raycast(origin, JET.dir, range, _jetRay);
      if (!hit) {
        // a level jet still comes down somewhere: the stream arcs, the flame licks the ground
        _v.copy(origin).addScaledVector(JET.dir, range * (def.fire ? 0.7 : 0.8));
        hit = G.physics.raycast(_v, DOWN, def.fire ? 2.4 : 4.5, _jetRay);
      }
      if (hit) {
        if (def.fire) lightGround(hit, shooter);
        // water soaks a spot in about three ticks, foam smothers almost at once
        if (def.extinguish && G.fire && G.fire.extinguish) G.fire.extinguish(hit.point, def.id === 'fire_extinguisher' ? 3.5 : 2.5, def.id === 'fire_extinguisher' ? 0.8 : 0.45);
        if (def.water && G.decals) G.decals.add('water', hit.point, hit.normal, 1.2 + Math.random(), { life: 25 });
        if (def.id === 'fire_extinguisher' && G.decals) G.decals.add('water', hit.point, hit.normal, 1.0, { life: 12, color: 0xf0f3f5 });
        if (def.water && G.particles && hit.normal.y > 0.5) G.particles.emit('splash', hit.point, { count: 4, scale: 0.4 });
        if (def.fire && G.fx && G.fx.impact && Math.random() < 0.3) G.fx.impact('concrete', hit.point, hit.normal, { scale: 0.4 });
      }
    }
    emitStim(def.fire ? 'fire' : 'nudge', origin, def.fire ? def.noise || 40 : 8, def.fire ? 0.7 : 0.2, shooter);
    return true;
  },

  stop() {
    if (!JET.active) return;
    JET.active = false;
    if (JET.emitter) {
      try {
        JET.emitter.stop();
      } catch (_) {
        /* dead */
      }
      JET.emitter = null;
    }
    if (JET.loop) {
      JET.loop.stop(0.12);
      JET.loop = null;
    }
    JET.def = null;
    JET.shooter = null;
  },

  fixedUpdate(dt) {
    if (!JET.active) return;
    JET.idle -= dt;
    if (JET.idle <= 0) this.stop();
  },

  update() {
    if (!JET.active) return;
    // keep the emitter on the muzzle between ticks
    if (JET.shooter === G.player) {
      const m = muzzle(_o);
      if (m) JET.pos.copy(m);
    }
    if (JET.emitter) {
      JET.emitter.pos.copy(JET.pos);
      JET.emitter.dir.copy(JET.dir);
    }
    if (JET.loop) JET.loop.setPos(JET.pos);
  },
};

function affect(shooter, def, e, dist, k) {
  const C = G.combat;
  const living = e.type === 'npc' || e.type === 'animal' || e.type === 'player';
  if (def.fire) {
    if (C && def.damage > 0) {
      _dmg.type = 'fire';
      _dmg.source = shooter;
      _dmg.instigator = shooter;
      _dmg.point = e.pos;
      _dmg.dir = JET.dir;
      _dmg.impulse = 0;
      _dmg.weapon = def.id;
      C.dealDamage(e, def.damage * k * (e.type === 'vehicle' ? 1.5 : 1), _dmg);
    }
    if (G.fire && G.fire.ignite && e.flammable !== false && !e.onFire && Math.random() < 0.08 + 0.1 * k) G.fire.ignite(e, { size: living ? 0.7 : 1, instigator: shooter });
    return;
  }
  // water / foam: push, soak, extinguish
  const body = e.body;
  if (body && validBody(body) && body.isDynamic && body.isDynamic() && def.impulse > 0) {
    _t.x = JET.dir.x * def.impulse * k;
    _t.y = JET.dir.y * def.impulse * k * 0.5 + def.impulse * 0.1;
    _t.z = JET.dir.z * def.impulse * k;
    body.applyImpulse(_t, true);
  }
  if (e.onFire) {
    if (typeof e.extinguish === 'function') e.extinguish();
    if (G.fire && G.fire.extinguish) G.fire.extinguish(e);
  }
  if (living && e !== shooter) {
    if (C) {
      _dmg.type = 'collision';
      _dmg.source = shooter;
      _dmg.instigator = shooter;
      _dmg.point = e.pos;
      _dmg.dir = JET.dir;
      _dmg.impulse = def.impulse * k;
      _dmg.weapon = def.id;
      // soaking annoys (tiny damage keeps NPC reactions / crimes consistent)
      if (def.water) C.dealDamage(e, 0.2, _dmg);
    }
    if (def.water && typeof e.ragdoll === 'function' && dist < 3 && Math.random() < 0.05 * k) e.ragdoll({ impulse: { x: JET.dir.x * 3, y: 2, z: JET.dir.z * 3 }, duration: 1.5 });
  }
}

export default { gravity, jets };
