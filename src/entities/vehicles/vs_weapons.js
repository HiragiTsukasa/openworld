// MUGEN CITY — vehicle weapons (module vspecial): one path for the player and the AI.
//
//   const ws = new WeaponSet(vehicle, {bind})      vehicle.weapons = ws.list, vehicle.weaponSet = ws
//   ws.add(spec) → Weapon                         {id, name, kind, fire(target?), cooldown, ...}
//   ws.setAimTarget(entity | {x,y,z} | null)      AI: what the guns / turret should track
//   ws.aimPoint (Vector3, world)                  player: camera ray hit; AI: target (+ lead)
//   ws.update(dt) per frame (player buttons, aim), the system ticks cooldowns / salvos
//
// Weapon kinds: 'proj' (pooled ballistic / rocket / homing projectiles → G.combat.explode on
// impact), 'hitscan' (G.combat.fire with a vehicle weapon id + tracer), 'ray' (continuous beam,
// owned by the vehicle controller through spec.onFire / spec.onStop).
// Projectiles are simulated here (fixed tick, ray swept, no tunnelling) and drawn with one
// instanced additive mesh; rockets / missiles add fx trails. Nothing allocates per frame.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../../core/game.js';
import { GB, GRAV, clamp, clamp01, burst, play, stimulus, waterLevelAt, cameraForward } from './vs_common.js';
import { updateSight, sightState } from './vs_sight.js';

export const HIT_GROUPS = GB.TERRAIN | GB.STATIC | GB.VEHICLE | GB.CHARACTER | GB.PROP | GB.RAGDOLL | GB.PLAYER;

/** projectile kinds: speed m/s, accel / vmax (rockets), grav multiplier, blast + direct damage */
export const PROJECTILES = {
  shell: { speed: 250, grav: 1, life: 5, radius: 7.5, damage: 420, direct: 1900, force: 22000, size: 2.4, len: 1.8, width: 0.15, color: [1, 0.72, 0.4], glow: 9, trail: 'tracer', fuse: 0 },
  ac: { speed: 400, grav: 1, life: 2.6, radius: 2.8, damage: 80, direct: 170, force: 3200, size: 0.4, len: 1.3, width: 0.07, color: [1, 0.55, 0.22], glow: 8, trail: '', fuse: 0 },
  rocket: { speed: 70, accel: 230, vmax: 190, grav: 0.1, life: 5, radius: 5.5, damage: 260, direct: 520, force: 11000, size: 1.1, len: 0.7, width: 0.16, color: [1, 0.58, 0.22], glow: 10, trail: 'rocket', wobble: 0.6, fuse: 0 },
  missile: { speed: 90, accel: 260, vmax: 320, grav: 0, life: 8, radius: 6.5, damage: 340, direct: 900, force: 14000, size: 1.3, len: 0.8, width: 0.17, color: [1, 0.66, 0.32], glow: 10, trail: 'rocket', homing: 2.6, fuse: 5 },
};

const MAX_PROJ = 64;
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const _o = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);
const _rayOpts = { groups: HIT_GROUPS, excludeBody: null };
const _burst = { dir: null, count: 8, scale: 1, velocity: null, color: null, speed: 1, life: 1 };
const _hit = { point: new THREE.Vector3(), normal: new THREE.Vector3(), entity: null, distance: 0, ok: false };

function fxCall(name, a, b, c, d) {
  const fx = G.fx;
  if (!fx || typeof fx[name] !== 'function') return null;
  try {
    return fx[name](a, b, c, d);
  } catch (_) {
    return null;
  }
}

/** is e someone sitting in vehicle v (the player capsule rides along inside the hull) */
function aboard(v, e) {
  if (!v || !e || e === v) return e === v;
  if (e.vehicle === v) return true;
  return typeof v.seatOf === 'function' && v.seatOf(e) >= 0;
}

/**
 * castShot(owner, origin, dir, maxDist) → _hit (shared, copy what you keep). Ignores the owner's
 * body and its occupants.
 */
export function castShot(owner, origin, dir, maxDist) {
  _hit.ok = false;
  const ph = G.physics;
  if (!ph || !ph.raycast) return _hit;
  _rayOpts.excludeBody = owner && owner.body ? owner.body : null;
  _o.copy(origin);
  let left = maxDist;
  for (let i = 0; i < 3 && left > 0.05; i++) {
    const h = ph.raycast(_o, dir, left, _rayOpts);
    if (!h) break;
    if (owner && h.entity && aboard(owner, h.entity)) {
      _o.copy(h.point).addScaledVector(dir, 0.12);
      left -= h.distance + 0.12;
      continue;
    }
    _hit.ok = true;
    _hit.point.copy(h.point);
    _hit.normal.copy(h.normal);
    _hit.entity = h.entity || null;
    _hit.distance = maxDist - left + h.distance;
    break;
  }
  _rayOpts.excludeBody = null;
  return _hit;
}

/**
 * ballisticDir(from, to, speed, gravK, out) → out = unit launch direction hitting `to` (low arc);
 * flat line when out of range.
 */
export function ballisticDir(from, to, speed, gravK, out) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const x = Math.hypot(dx, dz);
  const g = GRAV * (gravK === undefined ? 1 : gravK);
  if (x < 0.5 || g <= 0) return out.set(dx, dy, dz).normalize();
  const v2 = speed * speed;
  const disc = v2 * v2 - g * (g * x * x + 2 * dy * v2);
  const th = disc >= 0 ? Math.atan2(v2 - Math.sqrt(disc), g * x) : Math.PI / 4;
  const c = Math.cos(th);
  return out.set((dx / x) * c, Math.sin(th), (dz / x) * c);
}

// ---------------------------------------------------------------------------------------------
// projectile pool + renderer

class Projectile {
  constructor() {
    this.active = false;
    this.kind = null;
    this.kname = '';
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.age = 0;
    this.owner = null;
    this.instigator = null;
    this.target = null;
    this.trail = null;
    this.weapon = '';
    this.seed = 0;
  }
}

const pool = [];
for (let i = 0; i < MAX_PROJ; i++) pool.push(new Projectile());
let mesh = null;
let colorAttr = null;
let activeCount = 0;

function ensureMesh() {
  if (mesh || !G.scene) return mesh;
  const g = new THREE.CylinderGeometry(0.5, 1, 1, 8, 1, false);
  g.rotateX(Math.PI / 2); // along +Z, nose (thin end) forward
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
  mesh = new THREE.InstancedMesh(g, mat, MAX_PROJ);
  colorAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PROJ * 3), 3);
  mesh.instanceColor = colorAttr;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 22;
  mesh.name = 'vehicle-projectiles';
  G.scene.add(mesh);
  return mesh;
}

/**
 * launch(kindName, owner, origin, dir, {instigator, target, speed, weapon}) → Projectile | null
 * owner: the firing vehicle (its body is never hit).
 */
export function launch(kindName, owner, origin, dir, opts) {
  const k = PROJECTILES[kindName];
  if (!k || !origin || !dir) return null;
  let p = null;
  for (let i = 0; i < MAX_PROJ; i++) {
    if (!pool[i].active) {
      p = pool[i];
      break;
    }
  }
  if (!p) return null;
  const o = opts || {};
  p.active = true;
  p.kind = k;
  p.kname = kindName;
  p.pos.copy(origin);
  const sp = o.speed > 0 ? o.speed : k.speed;
  p.vel.copy(dir).normalize().multiplyScalar(sp);
  if (owner && owner.velocity) p.vel.add(owner.velocity);
  p.age = 0;
  p.owner = owner || null;
  p.instigator = o.instigator || null;
  p.target = o.target || null;
  p.weapon = o.weapon || kindName;
  p.seed = Math.random() * 100;
  p.trail = null;
  if (k.trail) {
    const style = k.trail === 'tracer' ? 'tracer' : 'rocket';
    p.trail = fxCall('trail', { pos: p.pos, style, life: style === 'tracer' ? 0.25 : 1.6, width: style === 'tracer' ? 0.12 : 0.35 });
  }
  activeCount++;
  return p;
}

function endProjectile(p) {
  if (p.trail && typeof p.trail.stop === 'function') {
    try {
      p.trail.stop();
    } catch (_) {
      /* fx problem */
    }
  }
  p.trail = null;
  p.active = false;
  p.owner = null;
  p.target = null;
  p.instigator = null;
  activeCount--;
}

/**
 * clearOwner(vehicle) → removed count. Removes the in-flight projectiles fired by `vehicle`
 * (no detonation) and drops it as a homing target — called when a vehicle despawns.
 */
export function clearOwner(vehicle) {
  if (!vehicle || activeCount <= 0) return 0;
  let n = 0;
  for (let i = 0; i < MAX_PROJ; i++) {
    const p = pool[i];
    if (!p.active) continue;
    if (p.owner === vehicle) {
      endProjectile(p);
      n++;
    } else if (p.target === vehicle) p.target = null;
  }
  return n;
}

const _dmgInfo = { type: 'explosion', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: '' };
const _exOpts = { radius: 1, damage: 0, force: 0, instigator: null, source: null, size: 1, fire: false };

function detonate(p, point, entity, inWater) {
  const k = p.kind;
  const combat = G.combat;
  try {
    if (entity && k.direct > 0 && combat && combat.dealDamage && entity !== p.owner) {
      _d.copy(p.vel).normalize();
      _dmgInfo.source = p.owner;
      _dmgInfo.instigator = p.instigator;
      _dmgInfo.point = point;
      _dmgInfo.dir = _d;
      _dmgInfo.impulse = k.force * 0.5;
      _dmgInfo.weapon = p.weapon;
      combat.dealDamage(entity, k.direct, _dmgInfo);
    }
    if (combat && combat.explode) {
      _exOpts.radius = k.radius;
      _exOpts.damage = k.damage;
      _exOpts.force = k.force;
      _exOpts.instigator = p.instigator;
      _exOpts.source = p.owner;
      _exOpts.size = inWater ? k.size * 0.8 : k.size;
      _exOpts.fire = false;
      combat.explode(point, _exOpts);
    } else fxCall('explosion', point, k.size);
  } catch (err) {
    reportError(err, 'vehicleWeapons', 'detonate');
  }
  endProjectile(p);
}

function stepProjectiles(dt) {
  if (activeCount <= 0) return;
  const ph = G.physics;
  for (let i = 0; i < MAX_PROJ; i++) {
    const p = pool[i];
    if (!p.active) continue;
    const k = p.kind;
    p.age += dt;
    // propulsion / guidance
    if (k.accel) {
      const sp = p.vel.length();
      if (sp < k.vmax) p.vel.multiplyScalar(Math.min(k.vmax, sp + k.accel * dt) / Math.max(1, sp));
    }
    if (k.homing && p.target && p.target.alive !== false && p.target.pos && p.age > 0.25) {
      const t = p.target.pos;
      const sp = p.vel.length();
      const tv = p.target.velocity;
      const tti = Math.min(4, _v.copy(t).sub(p.pos).length() / Math.max(30, sp));
      _v.set(t.x + (tv ? tv.x * tti : 0) - p.pos.x, t.y + 0.8 + (tv ? tv.y * tti : 0) - p.pos.y, t.z + (tv ? tv.z * tti : 0) - p.pos.z);
      const dist = _v.length();
      if (k.fuse > 0 && dist < k.fuse) {
        detonate(p, p.pos, null, false);
        continue;
      }
      _v.normalize();
      _w.copy(p.vel).normalize();
      const ang = Math.acos(clamp(_w.dot(_v), -1, 1));
      const turn = k.homing * dt;
      if (ang > 1e-4) {
        _w.lerp(_v, Math.min(1, turn / ang)).normalize();
        p.vel.copy(_w).multiplyScalar(sp);
      }
    }
    if (k.wobble) {
      const a = p.age * 9 + p.seed;
      p.vel.x += Math.sin(a) * k.wobble * dt * 10;
      p.vel.y += Math.cos(a * 1.3) * k.wobble * dt * 6;
    }
    p.vel.y -= GRAV * k.grav * dt;
    const step = p.vel.length() * dt;
    if (!(step > 0) || !Number.isFinite(step)) {
      endProjectile(p);
      continue;
    }
    _d.copy(p.vel).multiplyScalar(1 / (step / dt));
    const h = ph ? castShot(p.owner, p.pos, _d, step + 0.05) : null;
    if (h && h.ok) {
      p.pos.copy(h.point);
      detonate(p, h.point, h.entity, false);
      continue;
    }
    p.pos.addScaledVector(p.vel, dt);
    const wl = waterLevelAt(p.pos.x, p.pos.z);
    if (wl > -1e6 && p.pos.y < wl) {
      p.pos.y = wl;
      detonate(p, p.pos, null, true);
      continue;
    }
    if (p.age > k.life || p.pos.y < -300) {
      // out of fuel: rockets / missiles self-destruct, shells just vanish far away
      if (p.kname === 'rocket' || p.kname === 'missile') detonate(p, p.pos, null, false);
      else endProjectile(p);
    }
  }
}

function drawProjectiles() {
  if (activeCount <= 0 && (!mesh || mesh.count === 0)) return;
  if (!ensureMesh()) return;
  let n = 0;
  const arr = colorAttr.array;
  for (let i = 0; i < MAX_PROJ; i++) {
    const p = pool[i];
    if (!p.active) continue;
    const k = p.kind;
    _d.copy(p.vel);
    const sp = _d.length();
    if (sp < 1e-3) continue;
    _d.multiplyScalar(1 / sp);
    _q.setFromUnitVectors(_z, _d);
    const len = k.len * (0.7 + 0.3 * Math.min(1, sp / 200));
    _s.set(k.width, k.width, len);
    _v.copy(p.pos).addScaledVector(_d, -len * 0.5);
    _m.compose(_v, _q, _s);
    mesh.setMatrixAt(n, _m);
    const flick = 0.85 + 0.15 * Math.sin(p.age * 60 + p.seed);
    arr[n * 3] = k.color[0] * k.glow * flick;
    arr[n * 3 + 1] = k.color[1] * k.glow * flick;
    arr[n * 3 + 2] = k.color[2] * k.glow * flick;
    n++;
  }
  mesh.count = n;
  mesh.visible = n > 0;
  if (n > 0) {
    mesh.instanceMatrix.needsUpdate = true;
    colorAttr.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------------------------
// weapons

const fireEvent = { weapon: '', shooter: null, origin: null, dir: null };

/**
 * Weapon — created by WeaponSet.add(spec). spec:
 *   id, name (JP), kind 'proj'|'hitscan'|'ray', proj (PROJECTILES key), gun (G.combat weapon id),
 *   rate (shots/s), magazine (0 = endless), reload (s), salvo (shots per trigger), salvoGap (s),
 *   spread (rad), range (m), aim 'turret'|'fixed'|'free', cone (rad, max angle from the mount
 *   direction for 'free' / 'fixed'), mount(origin, dir) → bool (world muzzle + barrel dir),
 *   flash (muzzle flash size), sound, pitch, tracer (every nth round), onFire(w, origin, dir),
 *   onStop(w), auto (hold to fire), energy (ray: seconds of continuous fire; recharges),
 *   label {icon}, recoil(w, dir)
 */
export class Weapon {
  constructor(set, spec) {
    this.set = set;
    this.spec = spec;
    this.id = spec.id;
    this.name = spec.name || spec.id;
    this.kind = spec.kind || 'proj';
    this.auto = !!spec.auto;
    this.icon = spec.icon || 'aim';
    this.rate = spec.rate > 0 ? spec.rate : 1;
    this.magazine = spec.magazine > 0 ? spec.magazine : 0;
    this.ammo = this.magazine > 0 ? this.magazine : Infinity;
    this.reload = spec.reload > 0 ? spec.reload : 0;
    this.cooldown = 0; // s until the next shot
    this.reloading = 0; // s left of a magazine change
    this.salvoLeft = 0;
    this.salvoT = 0;
    this.shots = 0;
    this.lastShot = -10;
    this.energyMax = spec.energy > 0 ? spec.energy : 0;
    this.energy = this.energyMax;
    this.overheat = 0;
    this._holdUntil = -1; // ray weapons: trigger held until (game time)
    this._wasFiring = false;
    this.target = null;
  }

  /** true when a shot can leave now */
  get ready() {
    if (this.set.v.wrecked) return false;
    if (this.kind === 'ray') return this.overheat <= 0 && this.energy > 0.05;
    return this.cooldown <= 0 && this.reloading <= 0 && this.ammo > 0 && this.salvoLeft <= 0;
  }

  /** 0..1 — reload / cooldown progress (1 = ready); rays report the energy */
  get progress() {
    if (this.kind === 'ray') return this.energyMax > 0 ? clamp01(this.energy / this.energyMax) : 1;
    if (this.reloading > 0) return 1 - this.reloading / Math.max(0.01, this.reload);
    const cd = 1 / this.rate;
    return this.cooldown > 0 ? 1 - this.cooldown / Math.max(0.01, cd) : 1;
  }

  /**
   * fire(target?) → true when a shot (or salvo / beam tick) left. `target` (entity or point) is
   * tracked by the set (turret / free guns aim at it). Turret guns only fire once aligned.
   */
  fire(target) {
    const set = this.set;
    if (target) set.setAimTarget(target);
    if (!this.ready) return false;
    if (this.spec.aim === 'turret' && set.aligned && !set.aligned(this)) return false;
    if (this.kind === 'ray') {
      // the trigger must be held: every call keeps the beam alive a little longer
      this._holdUntil = G.time.game + 0.15;
      return true;
    }
    if (this.spec.salvo > 1) {
      this.salvoLeft = this.spec.salvo;
      if (this.magazine > 0) this.salvoLeft = Math.min(this.salvoLeft, this.ammo);
      this.salvoT = 0;
      this._shoot();
      return true;
    }
    return this._shoot();
  }

  _shoot() {
    const set = this.set;
    const v = set.v;
    const spec = this.spec;
    if (!spec.mount || !spec.mount(_o, _d)) return false;
    // free / fixed guns swing toward the aim point within their cone
    if (spec.aim !== 'turret' && set.aimValid) {
      _v.copy(set.aimPoint).sub(_o);
      const dist = _v.length();
      if (dist > 1) {
        _v.multiplyScalar(1 / dist);
        if (spec.proj && PROJECTILES[spec.proj] && PROJECTILES[spec.proj].grav > 0.5) ballisticDir(_o, set.aimPoint, PROJECTILES[spec.proj].speed, PROJECTILES[spec.proj].grav, _v);
        const cone = spec.cone > 0 ? spec.cone : 0.05;
        const ang = Math.acos(clamp(_v.dot(_d), -1, 1));
        if (ang <= cone) _d.copy(_v);
        else if (ang > 1e-4) _d.lerp(_v, cone / ang).normalize();
      }
    }
    if (spec.spread > 0) {
      _d.x += (Math.random() - 0.5) * 2 * spec.spread;
      _d.y += (Math.random() - 0.5) * 2 * spec.spread;
      _d.z += (Math.random() - 0.5) * 2 * spec.spread;
      _d.normalize();
    }
    const instigator = set.instigator();
    this.shots++;
    this.lastShot = G.time.game;
    this.cooldown = 1 / this.rate;
    if (this.magazine > 0) {
      this.ammo--;
      if (this.ammo <= 0) {
        this.reloading = this.reload;
        this.ammo = 0;
      }
    } else if (this.reload > 0 && !(spec.salvo > 1)) this.reloading = this.reload;
    if (this.kind === 'proj') {
      launch(spec.proj, v, _o, _d, { instigator, target: this.target || set.lockTarget || null, weapon: this.id });
    } else if (this.kind === 'hitscan') {
      const combat = G.combat;
      let last = null;
      if (combat && combat.fire) {
        try {
          last = combat.fire(instigator && instigator.vehicle === v ? instigator : v, spec.gun || 'minigun', _o, _d, { spread: 0, range: spec.range || 300 });
        } catch (err) {
          reportError(err, 'vehicleWeapons', 'combat.fire');
        }
      }
      const tr = spec.tracer > 0 ? spec.tracer : 0;
      if (tr && this.shots % tr === 0) {
        if (last && last.point) _w.copy(last.point);
        else _w.copy(_o).addScaledVector(_d, Math.min(spec.range || 300, 260));
        fxCall('tracer', _o, _w, { color: 0xffc27a, width: 0.06 });
      }
    }
    // muzzle
    if (spec.flash > 0) fxCall('muzzleFlash', _o, _d, spec.flash, { light: spec.flash > 1.5 });
    if (spec.sound) play(spec.sound, _o, spec.volume || 1, spec.pitch || 1);
    if (spec.smoke > 0) {
      _burst.dir = _d;
      _burst.count = spec.smoke;
      _burst.scale = spec.smokeScale || 1.4;
      _burst.speed = spec.smokeSpeed || 1;
      _burst.life = 1;
      _burst.velocity = v.velocity || null;
      burst('smoke', _o, _burst);
      _burst.speed = 1;
      _burst.velocity = null;
    }
    if (spec.recoil) spec.recoil(this, _o, _d);
    stimulus('gunfire', _o, spec.loud || 120, 1, instigator || v);
    if (instigator && instigator === G.player && G.police && typeof G.police.reportCrime === 'function') {
      try {
        G.police.reportCrime('gunfire', _o, { instigator, severity: spec.proj ? 2 : 1 });
      } catch (_) {
        /* police problem */
      }
    }
    fireEvent.weapon = this.id;
    fireEvent.shooter = instigator || v;
    fireEvent.origin = _o;
    fireEvent.dir = _d;
    G.events.emit('weapon:fire', fireEvent);
    return true;
  }

  /** fixed tick: cooldowns, magazines, salvos, ray energy */
  tick(dt) {
    if (this.cooldown > 0) this.cooldown -= dt;
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        this.reloading = 0;
        if (this.magazine > 0) this.ammo = this.magazine;
        if (this.set.v === (G.player && G.player.vehicle) && this.reload > 2.5) play('reload', this.set.v.pos, 0.8, 0.7);
      }
    }
    if (this.salvoLeft > 0) {
      this.salvoT += dt;
      const gap = this.spec.salvoGap > 0 ? this.spec.salvoGap : 0.12;
      if (this.salvoT >= gap) {
        this.salvoT = 0;
        this.salvoLeft--;
        if (this.salvoLeft > 0 && this.ammo > 0) {
          const keep = this.reloading;
          this.cooldown = 0;
          this._shoot();
          if (keep > this.reloading) this.reloading = keep;
        }
      }
    }
    if (this.kind === 'ray') {
      if (this.overheat > 0) this.overheat -= dt;
      const held = G.time.game <= this._holdUntil;
      if (held && this.overheat <= 0 && this.energy > 0 && !this.set.v.wrecked) {
        this.energy = Math.max(0, this.energy - dt);
        if (this.spec.mount && this.spec.mount(_o, _d) && this.spec.onFire) this.spec.onFire(this, _o, _d, dt);
        if (this.energy <= 0) this.overheat = 2.2;
      } else {
        if (this._wasFiring && this.spec.onStop) this.spec.onStop(this);
        if (G.time.game - this.lastShot > 0.8) this.energy = Math.min(this.energyMax, this.energy + dt * 0.55);
      }
      if (held) this.lastShot = G.time.game;
      this._wasFiring = held && this.overheat <= 0 && this.energy > 0;
    }
  }

  /** stops a running beam */
  /** true while a beam is held */
  get firing() {
    return this.kind === 'ray' && this._wasFiring;
  }

  stop() {
    this._holdUntil = -1;
    this.salvoLeft = 0;
    if (this._wasFiring && this.spec.onStop) this.spec.onStop(this);
    this._wasFiring = false;
  }
}

/** live weapon sets (ticked by the system) */
export const sets = new Set();

/**
 * WeaponSet — the weapons of one vehicle. opts.bind = {primary: ['attack'], secondary:
 * ['aim', 'special1']} (button names), opts.labels = {button: label}, opts.hide = [buttons].
 */
export class WeaponSet {
  constructor(vehicle, opts) {
    const o = opts || {};
    this.v = vehicle;
    this.list = [];
    this.aimPoint = new THREE.Vector3();
    this.aimValid = false;
    this.aimTarget = null;
    this.lockTarget = null;
    this.bind = o.bind || { primary: ['attack'], secondary: ['aim'] };
    this.labels = o.labels || null;
    this.hide = o.hide || null;
    this.aligned = null; // (weapon) → bool, set by turret controllers
    this.playerSeats = o.playerSeats || [0];
    this.sight = o.sight || 'gun';
    this.tapHold = !!o.tapHold;
    this._holdT = 0;
    this._labelsOn = false;
    this._aimT = 0;
    vehicle.weapons = this.list;
    vehicle.weaponSet = this;
    sets.add(this);
  }

  add(spec) {
    const w = new Weapon(this, spec);
    this.list.push(w);
    return w;
  }

  get primary() {
    return this.list[0] || null;
  }

  get secondary() {
    return this.list[1] || null;
  }

  /** setAimTarget(entity | {x,y,z} | null) */
  setAimTarget(t) {
    this.aimTarget = t || null;
    for (let i = 0; i < this.list.length; i++) this.list[i].target = t && t.pos ? t : null;
  }

  /** the character responsible for shots: driver, else the gunner, else null */
  instigator() {
    const v = this.v;
    if (v.driver) return v.driver;
    const s = v.seats;
    for (let i = 1; s && i < s.length; i++) if (s[i].role === 'gunner' && s[i].occupant) return s[i].occupant;
    return null;
  }

  /** the player controls these guns (driver or gunner seat) */
  playerGunner() {
    const p = G.player;
    if (!p || p.vehicle !== this.v || p.controlEnabled === false) return false;
    const idx = typeof this.v.seatOf === 'function' ? this.v.seatOf(p) : -1;
    return this.playerSeats.indexOf(idx) >= 0;
  }

  /** updates aimPoint: player → camera ray, AI → aimTarget (+ lead) */
  updateAim() {
    if (this.playerGunner() && G.camera) {
      const cam = G.camera.position;
      cameraForward(_w);
      const h = castShot(this.v, cam, _w, 1200);
      if (h.ok && h.distance > 2) this.aimPoint.copy(h.point);
      else this.aimPoint.copy(cam).addScaledVector(_w, 1200);
      this.aimValid = true;
      return;
    }
    const t = this.aimTarget;
    if (t) {
      const p = t.pos || t;
      if (Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
        this.aimPoint.set(p.x, p.y + (t.pos ? Math.min(1.2, (t.height || 1.6) * 0.5) : 0), p.z);
        if (t.velocity) {
          const dist = this.aimPoint.distanceTo(this.v.pos);
          const lead = Math.min(2.5, dist / 260);
          this.aimPoint.x += t.velocity.x * lead;
          this.aimPoint.z += t.velocity.z * lead;
        }
        this.aimValid = true;
        return;
      }
    }
    this.aimValid = false;
  }

  /** per frame: aim + player triggers */
  update(dt) {
    this.updateAim();
    const player = this.playerGunner() && !this.v.wrecked;
    this._labels(player);
    if (!player) return;
    const input = G.input;
    if (!input || typeof input.btn !== 'function') return;
    if (input.context === 'menu') return;
    const b = this.bind;
    const p = this.list[0];
    const s = this.list[1];
    if (this.tapHold) {
      // one button for two weapons: tap → primary (missile), hold → secondary (gun)
      if (anyButton(input, b.primary, true)) {
        this._holdT += dt;
        if (this._holdT >= 0.25 && s) s.fire();
      } else {
        if (this._holdT > 0 && this._holdT < 0.25 && p) p.fire();
        this._holdT = 0;
      }
      if (s && anyButton(input, b.secondary, true)) s.fire();
      return;
    }
    if (p && anyButton(input, b.primary, p.auto || p.kind === 'ray')) p.fire();
    if (s && anyButton(input, b.secondary, s.auto || s.kind === 'ray')) s.fire();
  }

  _labels(on) {
    if (on === this._labelsOn) return;
    this._labelsOn = on;
    const input = G.input;
    if (!input || typeof input.setActionLabel !== 'function') return;
    try {
      if (this.labels) {
        for (const k in this.labels) {
          const l = this.labels[k];
          // a fresh object per call (only on a state change): the input layer may keep it
          if (on) input.setActionLabel(k, { label: l.label, icon: l.icon || 'aim', visible: true });
          else input.setActionLabel(k, null);
        }
      }
      if (this.hide) {
        for (let i = 0; i < this.hide.length; i++) {
          if (on) input.setActionLabel(this.hide[i], { visible: false });
          else input.setActionLabel(this.hide[i], null);
        }
      }
    } catch (_) {
      /* ui problem */
    }
  }

  tick(dt) {
    for (let i = 0; i < this.list.length; i++) this.list[i].tick(dt);
  }

  /** hud readout of weapon i */
  stopAll() {
    for (let i = 0; i < this.list.length; i++) this.list[i].stop();
  }

  dispose() {
    this.stopAll();
    this._labels(false);
    sets.delete(this);
    if (this.v.weaponSet === this) {
      this.v.weaponSet = null;
      this.v.weapons = [];
    }
  }
}

function anyButton(input, names, held) {
  if (!names) return false;
  for (let i = 0; i < names.length; i++) {
    const b = input.btn(names[i]);
    if (b && (held ? b.down : b.pressed)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// system: projectiles + weapon cooldowns

export const vehicleWeapons = registerSystem({
  name: 'vehicleWeapons',
  order: 62.7,
  PROJECTILES,
  launch,
  castShot,
  ballisticDir,
  sets,
  clearOwner,
  init() {
    // a despawned vehicle takes its in-flight projectiles with it
    G.events.on('vehicle:despawn', (e) => {
      if (e && e.vehicle) clearOwner(e.vehicle);
    });
  },
  /** active projectile count (tests) */
  get count() {
    return activeCount;
  },
  /** list of active projectiles (tests; new array) */
  active() {
    const out = [];
    for (let i = 0; i < MAX_PROJ; i++) if (pool[i].active) out.push(pool[i]);
    return out;
  },
  fixedUpdate(dt) {
    for (const s of sets) {
      if (!s.v.alive) {
        s.dispose();
        continue;
      }
      s.tick(dt);
    }
    stepProjectiles(dt);
  },
  update(dt) {
    for (const s of sets) {
      try {
        s.update(dt);
      } catch (err) {
        reportError(err, 'vehicleWeapons', 'set.update');
      }
    }
    drawProjectiles();
  },
  lateUpdate(dt) {
    try {
      updateSight(dt);
    } catch (err) {
      reportError(err, 'vehicleWeapons', 'sight');
    }
  },
  sightState,
  clear() {
    for (let i = 0; i < MAX_PROJ; i++) if (pool[i].active) endProjectile(pool[i]);
    activeCount = 0;
    drawProjectiles();
  },
});

export default vehicleWeapons;
