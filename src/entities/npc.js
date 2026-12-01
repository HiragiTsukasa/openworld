// MUGEN CITY — pedestrians (G.npcs, ARCHITECTURE §15).
//
// FOUNDATION STUB — to be replaced by the `npc` module (keep the API). `G.npcs.spawn()` creates
// a placeholder pedestrian: a character on a kinematic capsule that wanders, can be told to
// idle / wander / goto / follow / flee / attack / cower, reacts to loud stimuli by running away,
// takes damage, gets knocked down by vehicles and dies. No ambient population yet
// (`setDensity` only stores the value).
//
// Entity conventions (same as the player): `pos` = feet, `yaw` = heading, `character` =
// createCharacter() instance, `body` = kinematic capsule tagged with the entity, `seat` /
// `vehicle` while riding (vehicle.enter / exit do the seat bookkeeping).

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';

const RADIUS = 0.3;
const HEIGHT = 1.72;
const HALF = HEIGHT / 2;
const WALK = 1.5;
const RUN = 4.6;
const CIVILIANS = ['civilian_m', 'civilian_f', 'business_m', 'business_f', 'tourist', 'worker', 'clerk'];
const LINES = {
  greet: ['こんにちは', 'どうも', 'いい天気ですね', 'やあ'],
  scared: ['うわあ!', '助けて!', 'やめて!', '逃げろ!'],
  angry: ['何するんだ!', 'ふざけるな!', '警察を呼ぶぞ!'],
  hurt: ['痛い!', 'うっ…'],
};

const list = [];
const _t = { x: 0, y: 0, z: 0 };
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _near = [];
const DOWN = { x: 0, y: -1, z: 0 };
const _fwd = { x: 0, y: 0, z: 0 };
const spawnEvent = { npc: null };
let nextSeed = 101;
let groundOpts = null;
let wallOpts = null;

function groundY(x, z, fromY) {
  const world = G.world;
  if (world && world.groundAt) {
    const y = world.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  _v.set(x, fromY + 1.2, z);
  const hit = G.physics.raycast(_v, DOWN, 30, groundOpts);
  return hit ? hit.point.y : fromY;
}

/** ground height for a spawn without y: near the reference height first, then from far above */
function spawnGround(x, z, refY) {
  const world = G.world;
  if (world && world.groundAt) {
    const y = world.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  _v.set(x, refY + 3, z);
  let hit = G.physics.raycast(_v, DOWN, 80, groundOpts);
  if (!hit) {
    _v.y = refY + 800;
    hit = G.physics.raycast(_v, DOWN, 4000, groundOpts);
  }
  return hit ? hit.point.y : refY;
}

function turnTo(cur, target, maxStep) {
  let d = target - cur;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return cur + Math.max(-maxStep, Math.min(maxStep, d));
}

/** Npc — entity of type 'npc' (ARCHITECTURE §15). Created by `G.npcs.spawn`. */
export class Npc {
  constructor(opts) {
    const o = opts || {};
    this.type = 'npc';
    this.seed = o.seed !== undefined ? o.seed >>> 0 : (nextSeed = (Math.imul(nextSeed, 1664525) + 1013904223) >>> 0);
    this.preset = o.preset || CIVILIANS[this.seed % CIVILIANS.length];
    this.name = o.name || '通行人';
    this.faction = o.faction || (/^(police|swat)/.test(this.preset) ? 'police' : this.preset === 'soldier' ? 'army' : this.preset === 'medic' ? 'medic' : this.preset === 'firefighter' ? 'fire' : /^gang_/.test(this.preset) ? this.preset : 'civilian');
    this.pos = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.yaw = o.yaw || 0;
    this.radius = 0.5;
    this.height = HEIGHT;
    this.alive = true;
    this.maxHealth = o.health > 0 ? o.health : 100;
    this.health = this.maxHealth;
    this.flammable = true;
    this.onFire = false;
    /** 'idle'|'walk'|'run'|'flee'|'attack'|'follow'|'cower'|'ragdoll'|'vehicle'|'dead' */
    this.state = 'idle';
    /** current behaviour name (setBehavior) */
    this.behavior = 'wander';
    /** 'calm' | 'scared' | 'angry' */
    this.mood = 'calm';
    this.target = null;
    this.vehicle = null;
    this.seat = -1;
    /** true once this NPC saw a crime (police module) */
    this.isWitness = false;
    this.character = G.characters.create({ preset: this.preset, seed: this.seed });
    this.body = null;
    this._timer = 0;
    this._goal = new THREE.Vector3();
    this._hasGoal = false;
    this._knock = new THREE.Vector3();
    this._down = 0;
    this._vy = 0;
    this._attackCd = 0;
    this._anim = 'idle';
    this._gone = 0;
    this._interactions = null;
    this._params = null;
    this._walking = false;
    this._heading = this.yaw;
  }

  /**
   * setBehavior(name, params) — 'idle' | 'wander' | 'goto' {pos} | 'follow' {target} |
   * 'flee' {from, duration} | 'attack' {target} | 'cower' {duration}. Unknown names → 'wander'.
   */
  setBehavior(name, params) {
    if (!this.alive) return;
    const p = params || null;
    this._params = p;
    this._timer = 0;
    this._hasGoal = false;
    switch (name) {
      case 'idle':
      case 'cower':
        this.behavior = name;
        this._timer = p && p.duration > 0 ? p.duration : name === 'cower' ? 6 : 0;
        break;
      case 'goto':
        this.behavior = 'goto';
        if (p && p.pos) {
          this._goal.set(p.pos.x, 0, p.pos.z);
          this._hasGoal = true;
        }
        break;
      case 'follow':
      case 'attack':
        this.behavior = name;
        this.target = (p && p.target) || this.target;
        break;
      case 'flee':
        this.behavior = 'flee';
        this.target = (p && (p.from || p.target)) || this.target;
        this._timer = p && p.duration > 0 ? p.duration : 8;
        this.mood = 'scared';
        break;
      default:
        this.behavior = 'wander';
    }
  }

  /** say(textOrCategory) — speech bubble; categories: greet | scared | angry | hurt. */
  say(text) {
    if (!this.alive || !G.ui) return;
    const lines = LINES[text];
    G.ui.speechBubble(this, lines ? lines[(Math.random() * lines.length) | 0] : String(text), 2.5);
  }

  /** flee(from) — runs away from an entity or position for a while. */
  flee(from) {
    this.setBehavior('flee', { from });
  }

  /** attack(target) — chases and punches the target. */
  attack(target) {
    this.mood = 'angry';
    this.setBehavior('attack', { target });
  }

  /** follow(target) — walks after the target. */
  follow(target) {
    this.setBehavior('follow', { target });
  }

  /** takeDamage(amount, info) → damage applied. Dies at 0 health (emits `death`). */
  takeDamage(amount, info) {
    if (!this.alive || !(amount > 0)) return 0;
    const a = Math.min(amount, this.health);
    this.health -= a;
    if (this.health <= 0.001) {
      this.health = 0;
      this._die(info || null);
    } else {
      this.character.playOneShot('hit');
      if (this.state !== 'ragdoll' && this.state !== 'vehicle') {
        const src = info && (info.instigator || info.source);
        if (this.faction === 'civilian' || !src) this.flee(src || this.pos);
        else this.attack(src);
      }
    }
    return a;
  }

  /** ragdoll(impulse | {impulse, duration}) — knocked down, gets up after a moment. */
  ragdoll(arg) {
    if (!this.alive) return;
    if (this.vehicle) this.exitVehicle();
    const imp = arg && arg.impulse ? arg.impulse : arg && arg.x !== undefined ? arg : null;
    if (imp) this._knock.set(imp.x || 0, 0, imp.z || 0);
    else this._knock.set(0, 0, 0);
    this._vy = Math.max(2, imp ? imp.y || 0 : 0);
    this._down = arg && arg.duration > 0 ? arg.duration : 2.2;
    this.state = 'ragdoll';
    this._setAnim('die', 0.1);
    this._setCollider(false);
  }

  /** enterVehicle(vehicle, seat) → true when seated. */
  enterVehicle(v, seat) {
    if (!this.alive || this.vehicle || !v || typeof v.enter !== 'function') return false;
    if (!v.enter(this, seat === undefined ? 1 : seat, { instant: true })) return false;
    this.vehicle = v;
    this.seat = v.seatOf(this);
    this.state = 'vehicle';
    this._setCollider(false);
    return true;
  }

  /** exitVehicle() → true when the NPC left its vehicle. */
  exitVehicle() {
    const v = this.vehicle;
    if (!v) return false;
    const p = v.exit(this, null);
    this.vehicle = null;
    this.seat = -1;
    if (p) this.pos.copy(p);
    this.state = 'idle';
    this._setAnim('idle', 0);
    this._setCollider(this.alive);
    this._syncBody(true);
    return true;
  }

  /** getInteractions(player) → [{id, label, icon, priority, action}] */
  getInteractions() {
    if (!this.alive || this.state === 'vehicle') return NONE;
    if (!this._interactions) {
      const npc = this;
      this._interactions = [
        {
          id: 'talk',
          label: '話しかける',
          icon: 'chat',
          priority: 2,
          action() {
            npc.say(npc.mood === 'scared' ? 'scared' : npc.mood === 'angry' ? 'angry' : 'greet');
            npc.character.playOneShot('wave');
          },
        },
      ];
    }
    return this._interactions;
  }

  // ---- internals -------------------------------------------------------------------------------

  _setAnim(name, fade) {
    if (this._anim === name) return;
    this._anim = name;
    this.character.setState(name, fade === undefined ? undefined : { fade });
  }

  _setCollider(on) {
    if (!this.body) return;
    const c = this.body.collider(0);
    if (c) c.setEnabled(!!on);
  }

  _syncBody(teleport) {
    if (!this.body) return;
    _t.x = this.pos.x;
    _t.y = this.pos.y + HALF;
    _t.z = this.pos.z;
    if (teleport) this.body.setTranslation(_t, true);
    this.body.setNextKinematicTranslation(_t);
  }

  _die(info) {
    if (!this.alive) return;
    if (this.vehicle) this.exitVehicle();
    this.alive = false;
    this.state = 'dead';
    this.velocity.set(0, 0, 0);
    this._gone = 20;
    this._setAnim('die', 0.1);
    this._setCollider(false);
    G.events.emit('death', { entity: this, info });
  }

  /** moves towards (tx, tz) at `speed`; returns the remaining distance */
  _steer(tx, tz, speed, dt) {
    const dx = tx - this.pos.x;
    const dz = tz - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) this.yaw = turnTo(this.yaw, Math.atan2(dx, dz), 6 * dt);
    this._move(speed, dt);
    return dist;
  }

  _move(speed, dt) {
    if (speed <= 0) {
      this.velocity.set(0, 0, 0);
      return;
    }
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    // something solid right ahead → turn away instead of walking through it
    _v.set(this.pos.x, this.pos.y + 0.9, this.pos.z);
    _fwd.x = fx;
    _fwd.y = 0;
    _fwd.z = fz;
    wallOpts.excludeBody = this.body;
    const hit = G.physics.raycast(_v, _fwd, 0.9, wallOpts);
    wallOpts.excludeBody = null;
    if (hit) {
      this.yaw += (this.seed & 1 ? 1 : -1) * 2.4 * dt;
      this.velocity.set(0, 0, 0);
      return;
    }
    const nx = this.pos.x + fx * speed * dt;
    const nz = this.pos.z + fz * speed * dt;
    const world = G.world;
    if (world && world.isWater && world.isWater(nx, nz)) {
      this.yaw += Math.PI * 0.6;
      this.velocity.set(0, 0, 0);
      return;
    }
    const ny = groundY(nx, nz, this.pos.y);
    if (ny - this.pos.y > 0.6) {
      // too steep / a ledge: turn around
      this.yaw += Math.PI * 0.5;
      this.velocity.set(0, 0, 0);
      return;
    }
    this.velocity.set(fx * speed, 0, fz * speed);
    this.pos.set(nx, Math.max(ny, this.pos.y - 9 * dt), nz);
  }

  _tick(dt) {
    if (!this.alive) {
      this._gone -= dt;
      return;
    }
    if (this._attackCd > 0) this._attackCd -= dt;
    if (this.state === 'vehicle') {
      const v = this.vehicle;
      if (!v || v.alive === false || !v.body) this.exitVehicle();
      else this.pos.copy(v.pos);
      return;
    }
    if (this.state === 'ragdoll') {
      this._vy -= 14.7 * dt;
      const gy = groundY(this.pos.x, this.pos.z, this.pos.y);
      this.pos.x += this._knock.x * dt;
      this.pos.z += this._knock.z * dt;
      this.pos.y = Math.max(gy, this.pos.y + this._vy * dt);
      const drag = Math.max(0, 1 - (this.pos.y <= gy + 0.01 ? 4 : 0.4) * dt);
      this._knock.multiplyScalar(drag);
      this._down -= dt;
      if (this._down <= 0 && this.pos.y <= gy + 0.02) {
        this.state = 'idle';
        this._setAnim('idle', 0.2);
        this.character.playOneShot('getUp');
        this._setCollider(true);
        if (this.behavior !== 'attack') this.setBehavior('flee', { from: this.target || this.pos, duration: 6 });
      }
      this._syncBody(false);
      return;
    }

    const t = this.target;
    const tp = t ? t.pos || t : null;
    let speed = 0;
    switch (this.behavior) {
      case 'idle':
      case 'cower':
        if (this._timer > 0) {
          this._timer -= dt;
          if (this._timer <= 0) this.setBehavior('wander');
        }
        this.velocity.set(0, 0, 0);
        break;
      case 'goto':
        if (this._hasGoal && this._steer(this._goal.x, this._goal.z, WALK, dt) < 0.8) this.setBehavior('idle', { duration: 3 });
        speed = WALK;
        break;
      case 'follow':
        if (!tp || t.alive === false) this.setBehavior('wander');
        else {
          const d = Math.hypot(tp.x - this.pos.x, tp.z - this.pos.z);
          speed = d > 7 ? RUN : d > 2.2 ? WALK : 0;
          this._steer(tp.x, tp.z, speed, dt);
        }
        break;
      case 'attack':
        if (!tp || t.alive === false) {
          this.mood = 'calm';
          this.setBehavior('wander');
        } else {
          const d = Math.hypot(tp.x - this.pos.x, tp.z - this.pos.z);
          speed = d > 1.5 ? RUN : 0;
          this._steer(tp.x, tp.z, speed, dt);
          if (d <= 1.7 && this._attackCd <= 0) {
            this._attackCd = 1.2;
            this.character.playOneShot('punch');
            if (G.combat && t.takeDamage) G.combat.dealDamage(t, 6, { type: 'melee', source: this, instigator: this, point: tp });
          }
        }
        break;
      case 'flee':
        this._timer -= dt;
        if (this._timer <= 0) {
          this.mood = 'calm';
          this.setBehavior('wander');
        } else {
          if (tp) this.yaw = turnTo(this.yaw, Math.atan2(this.pos.x - tp.x, this.pos.z - tp.z), 5 * dt);
          speed = RUN;
          this._move(RUN, dt);
        }
        break;
      default:
        // wander: walk a while, stand a while, pick a new heading
        this._timer -= dt;
        if (this._timer <= 0) {
          this._walking = !this._walking;
          this._timer = this._walking ? 4 + Math.random() * 6 : 1 + Math.random() * 3;
          if (this._walking) this._heading = this.yaw + (Math.random() - 0.5) * 2.4;
        }
        if (this._walking) {
          this.yaw = turnTo(this.yaw, this._heading, 2.5 * dt);
          speed = WALK;
          this._move(WALK, dt);
        } else this.velocity.set(0, 0, 0);
    }
    const moving = this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z > 0.04;
    this.state = this.behavior === 'attack' ? 'attack' : this.behavior === 'flee' ? 'flee' : this.behavior === 'cower' ? 'cower' : moving ? (speed > WALK + 0.5 ? 'run' : 'walk') : 'idle';
    this._setAnim(this.behavior === 'cower' ? 'cower' : moving ? (speed > WALK + 0.5 ? (this.behavior === 'flee' ? 'flee' : 'run') : 'walk') : 'idle');
    this._checkVehicleHit(dt);
    this._syncBody(false);
  }

  _checkVehicleHit(dt) {
    if (!G.vehicles) return;
    G.entities.query(this.pos, 3.5, 'vehicle', _near);
    for (let i = 0; i < _near.length; i++) {
      const v = _near[i];
      if (!v.def || !v.quat) continue;
      const sp = v.velocity.length();
      if (sp < 3) continue;
      const d = v.def.dims;
      _v.copy(this.pos).sub(v.pos).applyQuaternion(_q.copy(v.quat).invert());
      if (_v.y < -0.6 || _v.y > d.height + 0.2) continue;
      if (Math.abs(_v.x) > d.width / 2 + 0.4 || Math.abs(_v.z) > d.length / 2 + sp * dt * 2 + 0.5) continue;
      if (v.velocity.x * (this.pos.x - v.pos.x) + v.velocity.z * (this.pos.z - v.pos.z) <= 0) continue;
      const info = { type: 'collision', source: v, instigator: v.driver || null, dir: v.velocity, impulse: sp * 80 };
      this.target = v;
      if (G.combat) G.combat.dealDamage(this, (sp - 2.5) * 6, info);
      else this.takeDamage((sp - 2.5) * 6, info);
      this._knock.copy(v.velocity).multiplyScalar(0.8);
      if (this.alive) this.ragdoll({ impulse: { x: this._knock.x, y: 3 + sp * 0.1, z: this._knock.z }, duration: 2.5 });
      if (G.audio) G.audio.play('hit_body', { pos: this.pos });
      break;
    }
    _near.length = 0;
  }
}

const NONE = Object.freeze([]);

export const npcs = registerSystem({
  name: 'npcs',
  order: 68,
  stub: true,

  /** every spawned NPC (do not mutate) */
  list,
  Npc,
  /** requested ambient density 0..1 (the stub has no ambient population) */
  density: 1,
  /** riot flag (stub: stored only) */
  rioting: false,

  /**
   * spawn({pos, yaw, preset, seed, behavior, faction, health, name}) → Npc. `pos.y` defaults to
   * the ground height. behavior: see Npc.setBehavior (default 'wander').
   */
  spawn(opts) {
    const o = opts || {};
    const npc = new Npc(o);
    const ref = G.player && G.player.pos ? G.player.pos : null;
    const p = o.pos || ref || { x: 0, y: 0, z: 0 };
    const x = p.x || 0;
    const z = p.z || 0;
    const y = Number.isFinite(p.y) && o.pos ? p.y : spawnGround(x, z, ref ? ref.y : 0);
    npc.pos.set(x, y, z);
    npc.body = G.physics.addBody({
      type: 'kinematic',
      pos: { x, y: y + HALF, z },
      colliders: [G.physics.RAPIER.ColliderDesc.capsule(HALF - RADIUS, RADIUS)],
      groups: 'CHARACTER',
      entity: npc,
    });
    const g = npc.character.group;
    g.position.copy(npc.pos);
    g.rotation.y = npc.yaw;
    G.scene.add(g);
    if (o.behavior) npc.setBehavior(o.behavior, o);
    G.entities.add(npc);
    list.push(npc);
    spawnEvent.npc = npc;
    G.events.emit('npc:spawn', spawnEvent);
    return npc;
  },

  /** despawn(npc) — removes an NPC. Idempotent. */
  despawn(npc) {
    const i = list.indexOf(npc);
    if (i < 0) return;
    if (npc.vehicle) npc.exitVehicle();
    list.splice(i, 1);
    npc.alive = false;
    G.entities.remove(npc);
    if (npc.body) G.physics.remove(npc.body);
    npc.body = null;
    const g = npc.character.group;
    if (g.parent) g.parent.remove(g);
    npc.character.dispose();
    spawnEvent.npc = npc;
    G.events.emit('npc:despawn', spawnEvent);
  },

  /** clear() — despawns every NPC. */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) this.despawn(list[i]);
  },

  /** setDensity(0..1) — ambient pedestrian density. */
  setDensity(d) {
    this.density = Math.max(0, Math.min(1, Number(d) || 0));
  },

  /** riot(on) — everybody fights everybody (stub: flag only). */
  riot(on) {
    this.rioting = !!on;
  },

  init() {
    const g = G.physics.GROUPS;
    groundOpts = { groups: g.TERRAIN | g.STATIC };
    wallOpts = { groups: g.STATIC | g.VEHICLE | g.PROP, excludeBody: null };
    // the reactive world, minimal: loud / violent stimuli make nearby civilians run
    G.events.on('stimulus', (s) => {
      if (!s || !s.pos || list.length === 0) return;
      if (s.kind !== 'gunfire' && s.kind !== 'explosion' && s.kind !== 'aim' && s.kind !== 'fire') return;
      const r = Math.min(s.radius || 30, 60);
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (!n.alive || n === s.source || n.state === 'vehicle' || n.state === 'ragdoll' || n.behavior === 'attack') continue;
        if (n.faction !== 'civilian' || n.pos.distanceToSquared(s.pos) > r * r) continue;
        if (n.behavior !== 'flee') n.say('scared');
        n.setBehavior('flee', { from: { x: s.pos.x, y: s.pos.y, z: s.pos.z }, duration: 9 });
      }
    });
  },

  fixedUpdate(dt) {
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      try {
        n._tick(dt);
      } catch (err) {
        reportError(err, 'npcs', 'tick');
      }
      if (!n.alive && n._gone <= 0) {
        const p = G.player;
        if (!p || p.pos.distanceToSquared(n.pos) > 30 * 30 || n._gone < -40) this.despawn(n);
      }
    }
  },

  update(dt) {
    const cam = G.camera;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const ch = n.character;
      if (n.state !== 'vehicle') {
        const g = ch.group;
        g.position.copy(n.pos);
        g.rotation.y = n.yaw;
      }
      // animate only what can be seen
      if (cam && cam.position.distanceToSquared(n.pos) > 90 * 90) continue;
      ch.setParams({ speed: Math.hypot(n.velocity.x, n.velocity.z) });
      ch.update(dt);
    }
  },
});

export default npcs;
