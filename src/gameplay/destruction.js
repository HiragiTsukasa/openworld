// MUGEN CITY — destruction (G.destruction, ARCHITECTURE §11). Owned by `combat`.
//
//   break(target, info) → boolean          the one entry point other modules call (props, trees,
//                                          vehicles' run-over sweep, tanks …)
//   registerBreakable(entity, {material, hp, debris, key, explosive, onBreak}) → boolean
//   unregister(entity);  damage(entity, amount, info) → broke
//   registerGlass({pos | x,y,z, w, h, nx, nz | yaw, key, entity, alarm, onBreak}) → handle
//   breakGlassAt(point, radius, info) → n;  rayGlass(origin, dir, maxDist, info) → n
//   spawnDebris(pos, material, count, impulse, {dir, spread, size, color, velocity, life}) → n
//   chip(point, normal, material, scale)     concrete chipping: crack decal + grit
//   spawn(kind, pos, yaw, {key}) → structure entity   pre-fractured set pieces (see dst_structs.js)
//   detachPart(vehicle, object3d, {impulse, dir, life, onRemove}) → record | null
//   isBroken(key), markBroken(key), kinds, materials, structures, stats(), clear()
//
// Materials: wood, metal, concrete, glass, plastic, cardboard (dst_debris.js: colours, chunk
// shapes, particles, sounds). Debris chunks are pooled dynamic bodies in group DEBRIS (cap by
// quality 14 / 24 / 40 / 60) that turn into body-less rubble at rest and shrink away.
// Events: emits `prop:break {prop, kind, material, pos, info}` (kind = the prop kind for props,
// else the material), stimuli 'vandalism' and 'alarm'; listens `explosion`, `damage`,
// `prop:break` (building panes), `vehicle:collision`, `vehicle:detach`, `quality:change`, `game:new`.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { MATERIALS, materialOf, createPieces } from './dst_debris.js';
import { STRUCTS, STRUCT_KINDS } from './dst_structs.js';

const MAX_STRUCTS = 28;
const MAX_PANES = 256;
const MAX_PARTS = 10;
const MAX_KEYS = 4000;
// prop kinds whose debris differs from their `material` field
const KIND_MAT = { cardboard: 'cardboard', beer_crate: 'plastic', garbage_bags: 'plastic', beach_ball: 'plastic', traffic_cone: 'plastic', plastic_chair: 'plastic', can: 'metal', phone_booth: 'glass', bus_shelter: 'glass' };
const UP = new THREE.Vector3(0, 1, 0);

const registry = new Map(); // entity → cfg
const structures = [];
const panes = [];
const parts = [];
const alarms = [];
const brokenKeys = new Set();
const glassHits = new WeakMap(); // vehicle → {n, t}
const _p = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const _box = new THREE.Box3();
const _vel = { x: 0, y: 0, z: 0 };
const _ang = { x: 0, y: 0, z: 0 };
const _dopts = { dir: null, spread: 0.3, size: 1, color: undefined, velocity: null, life: 0 };
const stimulus = { kind: 'vandalism', pos: null, radius: 20, intensity: 0.5, source: null };
const rayOpts = { groups: 0 };

let pieces = null;
let chipT = 0;
let chipN = 0;
let charT = 0;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rnd = Math.random;

function emitStim(kind, pos, radius, intensity, source) {
  stimulus.kind = kind;
  stimulus.pos = pos;
  stimulus.radius = radius;
  stimulus.intensity = intensity;
  stimulus.source = source || null;
  G.events.emit('stimulus', stimulus);
}

function instigatorOf(info) {
  return (info && (info.instigator || info.source)) || null;
}

function play(name, pos, volume) {
  if (G.audio && G.audio.play) G.audio.play(name, { pos, volume: volume === undefined ? 0.9 : volume });
}

function speedOf(impulse) {
  return clamp(1.5 + Math.sqrt(impulse > 0 ? impulse : 60) * 0.17, 1.5, 14);
}

// ---- alarms ----------------------------------------------------------------------------------------

function ringAlarm(pos, source) {
  for (let i = 0; i < alarms.length; i++) if (alarms[i].pos.distanceToSquared(pos) < 400) return;
  if (alarms.length >= 2) return;
  const a = { pos: new THREE.Vector3(pos.x, pos.y, pos.z), t: 7, pulse: 0, source: source || null, sound: null };
  if (G.audio && G.audio.play) a.sound = G.audio.play('alarm', { pos: a.pos, loop: true, volume: 0.6 });
  alarms.push(a);
}

function tickAlarms(dt) {
  for (let i = alarms.length - 1; i >= 0; i--) {
    const a = alarms[i];
    a.t -= dt;
    a.pulse -= dt;
    if (a.pulse <= 0) {
      a.pulse = 2;
      emitStim('alarm', a.pos, 45, 0.6, a.source);
    }
    if (a.t <= 0) {
      if (a.sound && a.sound.stop) a.sound.stop(0.4);
      alarms.splice(i, 1);
    }
  }
}

// ---- glass -----------------------------------------------------------------------------------------

function shatterGlass(pos, w, h, nx, nz, info, alarm, quiet) {
  const area = Math.max(0.2, w * h);
  const dir = info && info.dir && Number.isFinite(info.dir.x) ? info.dir : _n.set(nx, 0, nz);
  if (G.fx && G.fx.glassShatter) G.fx.glassShatter(pos, clamp(area * 0.45, 0.3, 3), dir);
  else {
    if (G.particles) G.particles.emit('glass', pos, { count: Math.min(40, Math.round(area * 8)), dir });
    if (!quiet) play('glass_break', pos, 0.9);
  }
  // a few real shards that fall and lie about, glitter on the ground
  _dopts.dir = dir;
  _dopts.spread = Math.min(1, Math.max(w, h) * 0.35);
  _dopts.size = 1;
  _dopts.color = undefined;
  _dopts.velocity = null;
  _dopts.life = 0;
  destruction.spawnDebris(pos, 'glass', Math.min(5, 2 + Math.round(area)), 30, _dopts);
  if (G.decals && G.decals.add && G.world) {
    const gy = G.world.groundAt ? G.world.groundAt(pos.x, pos.z) : pos.y;
    if (Number.isFinite(gy) && pos.y - gy < 4) G.decals.add('glass', _p2.set(pos.x + dir.x * 0.5, gy + 0.03, pos.z + dir.z * 0.5), UP, clamp(0.8 + area * 0.3, 0.8, 2.2), { life: 120 });
  }
  const src = instigatorOf(info);
  emitStim('vandalism', pos, 22, 0.55, src);
  if (alarm) ringAlarm(pos, src);
}

function breakPane(h, info) {
  if (!h || h.broken) return false;
  h.broken = true;
  const i = panes.indexOf(h);
  if (i >= 0) panes.splice(i, 1);
  const pn = h.pane;
  if (h.key !== undefined && h.key !== null) destruction.markBroken(h.key);
  try {
    if (typeof pn.onBreak === 'function') pn.onBreak(info || null, pn);
  } catch (err) {
    reportError(err, 'destruction', 'pane.onBreak');
  }
  _p.set(h.x, h.y, h.z);
  shatterGlass(_p, h.w, h.h, h.nx, h.nz, info, !!pn.alarm, false);
  destruction.broken++;
  G.events.emit('prop:break', { prop: pn.entity || pn, kind: 'glass', material: 'glass', pos: _p.clone(), info: info || null });
  return true;
}

// ---- structures (pre-fractured set pieces) -------------------------------------------------------

function worldOf(st, spec, outPos, outQuat) {
  const s = Math.sin(st.yaw);
  const c = Math.cos(st.yaw);
  outPos.set(st.base.x + spec.x * c + spec.z * s, st.base.y + spec.y, st.base.z - spec.x * s + spec.z * c);
  if (outQuat) {
    _e.set(spec.rx || 0, st.yaw + (spec.ry || 0), 0, 'YXZ');
    outQuat.setFromEuler(_e);
  }
  return outPos;
}

function detach(st, it, info, boost) {
  if (it.gone) return;
  it.gone = true;
  st.left--;
  const spec = it.spec;
  const pc = it.piece;
  it.piece = null;
  if (!pc || !pc.alive) return;
  if (spec.glass) {
    worldOf(st, spec, _p, null);
    pieces.free(pc);
    shatterGlass(_p, spec.hx * 2, spec.hy * 2, Math.sin(st.yaw), Math.cos(st.yaw), info, !!st.def.alarm, false);
    // a glazed frame with no glass left is an opening: bullets and people pass through
    if (st.material === 'glass' && st.colliders.length && !st.items.some((o) => o.spec.glass && !o.gone)) removeColliders(st);
    return;
  }
  // push away from the hit (or along it), a little upward, tumbling
  const pt = info && info.point && Number.isFinite(info.point.x) ? info.point : null;
  const type = info && info.type;
  let sp = speedOf(info && info.impulse > 0 ? info.impulse : type === 'explosion' ? 2500 : type === 'collision' ? 900 : 80) * (boost || 1);
  if (type === 'fire') sp = 0.6;
  const src = info && info.source;
  if (type === 'collision' && src && src.velocity) {
    _d.copy(src.velocity);
    sp = Math.max(2, _d.length() * 0.8);
    _d.normalize();
  } else if (pt && (type === 'explosion' || !(info && info.dir))) {
    _d.set(pc.pos.x - pt.x, pc.pos.y - pt.y + 0.3, pc.pos.z - pt.z);
    const dist = _d.length();
    if (dist < 0.01) _d.set(0, 1, 0);
    else _d.multiplyScalar(1 / dist);
    // a blast throws what is next to it and merely topples the far end (rubble stays on the scene)
    if (type === 'explosion') sp = clamp(9.5 - dist * 1.6, 2.2, 9) * (boost || 1);
  } else if (info && info.dir && Number.isFinite(info.dir.x)) _d.copy(info.dir);
  else _d.set(rnd() - 0.5, 0.2, rnd() - 0.5).normalize();
  const k = sp * (0.55 + rnd() * 0.6);
  _vel.x = _d.x * k + (rnd() - 0.5) * 1.2;
  _vel.y = Math.max(0, _d.y) * k + (type === 'fire' ? 0 : 0.8 + rnd() * 1.6);
  _vel.z = _d.z * k + (rnd() - 0.5) * 1.2;
  const w = type === 'fire' ? 1.5 : 7;
  _ang.x = (rnd() - 0.5) * w;
  _ang.y = (rnd() - 0.5) * w;
  _ang.z = (rnd() - 0.5) * w;
  if (st.onFire || st.charred) pieces.char(pc, 0.75);
  if (!pieces.toDebris(pc, _vel, _ang, 32 + rnd() * 10)) {
    if (G.particles) G.particles.emit(materialOf(spec.mat).fx, pc.pos, { count: 4, scale: 0.6 });
    pieces.free(pc);
  }
}

function removeColliders(st) {
  const P = G.physics;
  for (let i = 0; i < st.colliders.length; i++) {
    try {
      if (P) P.remove(st.colliders[i]);
    } catch (_) {
      /* already gone */
    }
  }
  st.colliders.length = 0;
}

class Structure {
  constructor(kind, def, pos, yaw, key) {
    this.type = 'prop';
    this.kind = kind;
    this.name = def.jp;
    this.def = def;
    this.base = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.pos = new THREE.Vector3(pos.x, pos.y + Math.min(0.9, def.height * 0.4), pos.z);
    this.yaw = yaw;
    this.radius = def.radius;
    this.height = def.height;
    this.mass = def.brk * 22 + 10; // vphys run-over sweep: breakable by vehicles heavier than 5 × this
    this.alive = true;
    this.dynamic = false;
    this.material = def.material;
    this.health = def.hp;
    this.maxHealth = def.hp;
    this.flammable = !!def.flammable;
    this.onFire = false;
    this.charred = false;
    this.broken = false;
    this.vehicleBreakable = true;
    this.key = key === undefined ? null : key;
    this.items = [];
    this.colliders = [];
    this.left = 0;
    this.loose = 0;
    this.looseGone = 0;
    this._dst = true;
  }
  takeDamage(amount, info) {
    if (this.broken || !(amount > 0)) return 0;
    const type = info && info.type ? info.type : 'collision';
    const md = materialOf(this.material);
    let a = amount;
    if (type === 'bullet') a *= this.material === 'glass' ? 0.3 : md.bulletMul;
    else if (type === 'explosion') a *= 2.5;
    else if (type === 'melee') a *= this.material === 'glass' ? 3 : this.material === 'metal' || this.material === 'concrete' ? 0.5 : 1.2;
    else if (type === 'fire') {
      if (!this.flammable) return 0;
    } else if (type === 'electric' || type === 'drown') return 0;
    // a hit on a pane breaks that pane whatever is left of the frame
    const pt = info && info.point && Number.isFinite(info.point.x) ? info.point : null;
    let pane = false;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.gone || !it.spec.glass) continue;
      if (type === 'explosion') detach(this, it, info);
      else if (pt && (type === 'bullet' || type === 'melee' || type === 'collision')) {
        worldOf(this, it.spec, _p, null);
        const dx = pt.x - _p.x;
        const dz = pt.z - _p.z;
        const lat = Math.abs(dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw));
        const dep = Math.abs(dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw));
        if (lat < it.spec.hx + 0.12 && Math.abs(pt.y - _p.y) < it.spec.hy + 0.12 && dep < 0.6) {
          detach(this, it, info);
          pane = true;
        }
      }
    }
    // a bullet spends itself on the pane it shattered: the frame stands
    if (pane && type === 'bullet') return amount;
    this.health = Math.max(0, this.health - a);
    if (pt && type !== 'fire') {
      const m = md.impact;
      if (G.fx && G.fx.impact && type !== 'bullet') G.fx.impact(m, pt, UP, { scale: 0.7, sound: true });
    }
    if (this.health <= 0) {
      destruction.break(this, info);
      return a;
    }
    // planks / panels come off one by one as it weakens
    const want = Math.floor((1 - this.health / this.maxHealth) * this.loose * 0.85);
    let guard = 6;
    while (this.looseGone < want && guard-- > 0) {
      let best = null;
      let bd = Infinity;
      for (let i = 0; i < this.items.length; i++) {
        const it = this.items[i];
        if (it.gone || it.spec.core || it.spec.glass || !it.piece) continue;
        const d = pt ? it.piece.pos.distanceToSquared(pt) : rnd();
        if (d < bd) {
          bd = d;
          best = it;
        }
      }
      if (!best) break;
      this.looseGone++;
      detach(this, best, info, 0.7);
      if (this.looseGone === 1 || rnd() < 0.5) play(md.sound, this.pos, 0.7);
    }
    return a;
  }
  /** full collapse (called through G.destruction.break) */
  onBreak(info) {
    if (!this.alive) return false;
    // the big pieces first: they get the debris bodies when one blast frees more than the budget
    const order = this.items.slice().sort((a, b) => b.spec.hx * b.spec.hy * b.spec.hz - a.spec.hx * a.spec.hy * a.spec.hz);
    for (let i = 0; i < order.length; i++) detach(this, order[i], info, 1);
    removeColliders(this);
    this.alive = false;
    this.onFire = false;
    const i = structures.indexOf(this);
    if (i >= 0) structures.splice(i, 1);
    G.entities.remove(this);
    return true;
  }
  ignite(info) {
    if (!this.flammable || this.onFire || !this.alive) return false;
    this.onFire = true;
    this.charred = true;
    if (G.fire && G.fire.ignite && !(info && info.fromFire)) G.fire.ignite(this, { size: Math.min(1.6, 0.6 + this.radius * 0.4), instigator: info && info.instigator, duration: 14 });
    return true;
  }
  extinguish() {
    this.onFire = false;
  }
  /** remove without breaking (clean-up) */
  dispose() {
    if (!this.alive) return;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.piece && it.piece.alive) pieces.free(it.piece);
      it.piece = null;
      it.gone = true;
    }
    removeColliders(this);
    this.alive = false;
    const i = structures.indexOf(this);
    if (i >= 0) structures.splice(i, 1);
    G.entities.remove(this);
  }
}

// ---- vehicle parts -------------------------------------------------------------------------------

function removePart(rec) {
  const i = parts.indexOf(rec);
  if (i >= 0) parts.splice(i, 1);
  const P = G.physics;
  try {
    if (P && rec.body) {
      P.unbind(rec.body);
      P.remove(rec.body);
    }
  } catch (_) {
    /* already gone */
  }
  rec.body = null;
  if (rec.obj && rec.obj.parent) rec.obj.parent.remove(rec.obj);
  try {
    if (typeof rec.onRemove === 'function') rec.onRemove(rec.obj);
  } catch (err) {
    reportError(err, 'destruction', 'part.onRemove');
  }
  rec.obj = null;
}

// ---- system ----------------------------------------------------------------------------------------

function onExplosion(e) {
  if (!e || !e.pos) return;
  const r = e.radius > 0 ? e.radius : 6;
  // registered panes near the blast
  if (panes.length) {
    const rr = r * 1.6;
    let n = 0;
    for (let i = panes.length - 1; i >= 0 && n < 12; i--) {
      const h = panes[i];
      const dx = h.x - e.pos.x;
      const dy = h.y - e.pos.y;
      const dz = h.z - e.pos.z;
      if (dx * dx + dy * dy + dz * dz < rr * rr) {
        _d.set(dx, dy, dz).normalize();
        if (breakPane(h, { type: 'explosion', point: e.pos, dir: _d.clone(), instigator: e.instigator || null })) n++;
      }
    }
  }
  // chipped concrete: cracks on the walls / ground facing the blast, a few real chunks
  const P = G.physics;
  const pl = G.player;
  if (!P || !P.raycast || !G.decals || !pl || !pl.pos || pl.pos.distanceToSquared(e.pos) > 120 * 120) return;
  rayOpts.groups = P.GROUPS ? P.GROUPS.STATIC | P.GROUPS.TERRAIN : undefined;
  const a0 = rnd() * 6.28;
  let cracks = 0;
  for (let i = 0; i < 5 && cracks < 3; i++) {
    const a = a0 + (i / 5) * 6.283;
    if (i === 4) _d.set(0, -1, 0);
    else _d.set(Math.cos(a), -0.12, Math.sin(a)).normalize();
    _p.set(e.pos.x, e.pos.y + 0.4, e.pos.z);
    let hit = null;
    try {
      hit = P.raycast(_p, _d, r * 0.75, rayOpts);
    } catch (_) {
      hit = null;
    }
    if (!hit || !hit.normal) continue;
    const ent = hit.entity;
    if (ent && ent.type !== 'structure' && ent.type !== undefined) continue;
    const surf = !ent && G.world && G.world.surfaceAt ? G.world.surfaceAt(hit.point.x, hit.point.z) : 'concrete';
    if (!ent && surf !== 'road' && surf !== 'sidewalk' && surf !== 'concrete' && surf !== 'rock') continue;
    cracks++;
    _p2.set(hit.point.x + hit.normal.x * 0.02, hit.point.y + hit.normal.y * 0.02, hit.point.z + hit.normal.z * 0.02);
    G.decals.add('crack', _p2, hit.normal, clamp(r * 0.28, 1.1, 2.6) * (0.8 + rnd() * 0.4), { exact: !!ent, life: 300 });
    _dopts.dir = hit.normal;
    _dopts.spread = 0.5;
    _dopts.size = 1.1;
    _dopts.color = undefined;
    _dopts.velocity = null;
    _dopts.life = 0;
    destruction.spawnDebris(_p2, 'concrete', 2, 500, _dopts);
  }
}

function onDamage(e) {
  // vehicle glass: a spray of shards where a bullet / blow goes through a window
  const v = e && e.target;
  const info = e && e.info;
  if (!v || v.type !== 'vehicle' || !info || !info.point || (info.type !== 'bullet' && info.type !== 'melee') || !v.pos || !v.def || !v.def.dims) return;
  const d = v.def.dims;
  if (info.point.y - v.pos.y < d.height * 0.55) return;
  let r = glassHits.get(v);
  if (!r) {
    r = { n: 0, t: -1 };
    glassHits.set(v, r);
  }
  const now = G.time.game;
  if (r.n >= 5 || now - r.t < 0.25) return;
  r.n++;
  r.t = now;
  if (G.particles) {
    G.particles.emit('glass', info.point, { count: 8, scale: 0.6, dir: info.dir || UP, velocity: v.velocity || undefined });
    G.particles.emit('glass_glint', info.point, { count: 6, scale: 0.6, dir: info.dir || UP });
  }
}

function onPropBreak(e) {
  // building shop windows (buildings.js breaks its own panes; our own events carry `material`)
  const p = e && e.prop;
  if (!p || e.material !== undefined || p.type !== undefined || !(p.w > 0) || !(p.h > 0) || p.nx === undefined || !e.pos) return;
  _dopts.dir = e.info && e.info.dir && Number.isFinite(e.info.dir.x) ? e.info.dir : _n.set(p.nx, 0, p.nz);
  _dopts.spread = Math.min(1, Math.max(p.w, p.h) * 0.35);
  _dopts.size = 1.1;
  _dopts.color = undefined;
  _dopts.velocity = null;
  _dopts.life = 0;
  destruction.spawnDebris(e.pos, 'glass', 3, 30, _dopts);
  if (G.particles) G.particles.emit('glass_glint', e.pos, { count: Math.min(24, Math.round(p.w * p.h * 4)), dir: _dopts.dir });
  if (G.decals && G.decals.add && G.world && G.world.groundAt) {
    const gy = G.world.groundAt(e.pos.x + p.nx * 0.6, e.pos.z + p.nz * 0.6);
    if (Number.isFinite(gy) && e.pos.y - gy < 4) G.decals.add('glass', _p2.set(e.pos.x + p.nx * 0.6, gy + 0.03, e.pos.z + p.nz * 0.6), UP, clamp(0.9 + p.w * 0.3, 0.9, 2.4), { life: 150 });
  }
  if (p.w * p.h > 1.5 && p.y !== undefined && (!G.world || !G.world.groundAt || p.y - G.world.groundAt(p.x, p.z) < 4.5)) ringAlarm(e.pos, instigatorOf(e.info));
  destruction.broken++;
}

function onVehicleCollision(e) {
  const o = e && e.other;
  if (!o) return;
  const v = e.vehicle;
  if (o._dst && !o.broken) {
    const imp = e.impulse > 0 ? e.impulse : 0;
    if (imp < 300) return;
    o.takeDamage(imp * 0.012, { type: 'collision', source: v || null, instigator: (v && v.driver) || null, point: e.point || null, dir: null, impulse: imp });
    return;
  }
  const cfg = registry.get(o);
  if (cfg && !o.broken && e.impulse > 600) destruction.damage(o, e.impulse * 0.01, { type: 'collision', source: v || null, instigator: (v && v.driver) || null, point: e.point || null });
}

export const destruction = registerSystem({
  name: 'destruction',
  order: 79,

  /** number of things broken so far */
  broken: 0,
  /** material table (colours, chunk shapes, particles, sounds) */
  materials: MATERIALS,
  /** spawnable pre-fractured structure kinds */
  kinds: STRUCT_KINDS,
  /** live structures spawned through spawn() */
  structures,

  init() {
    pieces = createPieces();
    const on = (n, fn, tag) =>
      G.events.on(n, (e) => {
        try {
          fn(e);
        } catch (err) {
          reportError(err, 'destruction', tag || n);
        }
      });
    on('explosion', onExplosion);
    on('damage', onDamage);
    on('prop:break', onPropBreak);
    on('vehicle:collision', onVehicleCollision);
    on('vehicle:detach', (e) => {
      if (e && e.vehicle && e.part) this.detachPart(e.vehicle, e.part, e);
    });
    on('quality:change', () => pieces && pieces.caps());
    on('game:new', () => this.clear());
    if (G.debug && G.debug.register) G.debug.register('destructionStats', () => this.stats());
  },

  /**
   * break(target, info) → boolean. info: damage info (§11) — {type, source, instigator, point,
   * dir, impulse}. Vehicles are sent to `explode()`, living things are not breakable. Entities
   * with `onBreak(info)` break their own way (return false to refuse); registered breakables use
   * their config; anything else simply dies. Adds material debris / FX / sound, a 'vandalism'
   * stimulus, explosive chains, and always emits `prop:break {prop, kind, material, pos, info}`.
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
    const cfg = registry.get(target) || null;
    const at = target.pos ? new THREE.Vector3(target.pos.x, target.pos.y, target.pos.z) : null;
    const hadBody = !!target.body;
    if (typeof target.onBreak === 'function') {
      try {
        if (target.onBreak(info || null) === false) return false;
      } catch (err) {
        reportError(err, 'destruction', 'onBreak');
      }
    } else if (cfg && typeof cfg.onBreak === 'function') {
      try {
        if (cfg.onBreak(info || null, target) === false) return false;
      } catch (err) {
        reportError(err, 'destruction', 'cfg.onBreak');
      }
      target.alive = false;
    } else {
      target.alive = false;
      if (target.mesh) target.mesh.visible = false;
      if (target.body && G.physics) {
        try {
          G.physics.unbind(target.body);
          G.physics.remove(target.body);
        } catch (_) {
          /* already gone */
        }
        target.body = null;
      }
      G.entities.remove(target);
    }
    target.broken = true;
    this.broken++;
    registry.delete(target);
    const key = (cfg && cfg.key !== undefined ? cfg.key : target._dst ? target.key : null);
    if (key !== undefined && key !== null) this.markBroken(key);
    const material = (cfg && cfg.material) || (target._prop && KIND_MAT[target.kind]) || target.material || 'concrete';
    const md = materialOf(material);
    const src = instigatorOf(info);
    if (at) {
      const shattered = target.alive === false;
      if (target._dst) {
        // the structure threw its own pieces: add dust and the crash
        if (G.particles) G.particles.emit(md.fx, _p.set(at.x, at.y, at.z), { scale: clamp(target.radius, 0.8, 2.2) });
        if (G.particles && target.height > 2) G.particles.emit('dust', _p.set(at.x, target.base.y + 0.3, at.z), { scale: clamp(target.radius, 1, 2.5) });
        play(md.breakSound, at, 1);
        if (target.height > 3 && G.fx && G.fx.shake) G.fx.shake(0.25, at);
      } else if (shattered || cfg) {
        const scale = clamp(target.radius || 0.6, 0.4, 2.2);
        _p.set(at.x, at.y + (target.veg ? 0.5 : 0.3), at.z);
        _dopts.dir = info && info.dir && Number.isFinite(info.dir.x) ? info.dir : null;
        _dopts.spread = scale * 0.5;
        _dopts.size = material === 'glass' ? 1 : clamp(0.7 + scale * 0.5, 0.8, 1.6);
        _dopts.color = undefined;
        _dopts.velocity = null;
        _dopts.life = 0;
        const n = cfg && cfg.debris >= 0 ? cfg.debris : target.veg ? 3 : Math.round(3 + scale * 3);
        this.spawnDebris(_p, material, n, info && info.impulse > 0 ? info.impulse : info && info.type === 'explosion' ? 1500 : 200, _dopts);
        if (material === 'glass' && G.fx && G.fx.glassShatter) G.fx.glassShatter(_p, scale, _dopts.dir || UP);
        else {
          if (G.particles && !target._prop) G.particles.emit(md.fx, _p, { scale });
          play(md.breakSound, at, 0.85);
        }
      } else if (!hadBody && !target._prop && G.particles) G.particles.emit(md.fx, at, { scale: 0.8 });
      emitStim('vandalism', at, 20, 0.5, src);
      const ex = cfg && cfg.explosive;
      if (ex && G.combat && G.combat.explode) G.combat.explode(at, { radius: ex.radius || 5, damage: ex.damage >= 0 ? ex.damage : 90, force: ex.force || 5000, fire: ex.fire !== false, instigator: src, source: target });
    }
    G.events.emit('prop:break', { prop: target, kind: target._prop ? target.kind : material, material, pos: at, info: info || null });
    return true;
  },

  /**
   * registerBreakable(entity, {material='concrete', hp, debris, key, explosive: {radius, damage,
   * force, fire}, onBreak(info, entity)}) → false when `key` is already broken this session (the
   * entity gets `broken = true`: build it broken / skip it). Gives the entity `material`,
   * `health` and a `takeDamage` that breaks it at 0 hp when it has none of its own.
   */
  registerBreakable(entity, opts) {
    if (!entity || typeof entity !== 'object') return false;
    const o = opts || {};
    if (o.key !== undefined && o.key !== null && brokenKeys.has(o.key)) {
      entity.broken = true;
      return false;
    }
    const cfg = { material: o.material || entity.material || 'concrete', hp: o.hp > 0 ? o.hp : entity.health > 0 ? entity.health : 40, debris: o.debris >= 0 ? o.debris : -1, key: o.key === undefined ? null : o.key, explosive: o.explosive || null, onBreak: o.onBreak || null };
    if (!entity.material) entity.material = cfg.material;
    if (!(entity.health > 0)) {
      entity.health = cfg.hp;
      entity.maxHealth = cfg.hp;
    }
    if (typeof entity.takeDamage !== 'function') entity.takeDamage = (amount, info) => (destruction.damage(entity, amount, info) ? amount : amount);
    registry.set(entity, cfg);
    return true;
  },

  /** unregister(entity) — forget a registered breakable (its owner removed it). */
  unregister(entity) {
    return registry.delete(entity);
  },

  /** damage(entity, amount, info) → true when a registered breakable broke from it. */
  damage(entity, amount, info) {
    const cfg = registry.get(entity);
    if (!cfg || entity.broken || !(amount > 0)) return false;
    const md = materialOf(cfg.material);
    const type = info && info.type;
    let a = amount;
    if (type === 'bullet') a *= cfg.explosive ? 1 : md.bulletMul;
    else if (type === 'explosion') a *= 2;
    else if (type === 'fire' && !md.flammable && !cfg.explosive) return false;
    cfg.hp -= a;
    entity.health = Math.max(0, cfg.hp);
    if (cfg.hp > 0) {
      if (info && info.point && G.fx && G.fx.impact && type !== 'bullet') G.fx.impact(md.impact, info.point, UP, { scale: 0.6, sound: true });
      return false;
    }
    return this.break(entity, info);
  },

  /**
   * registerGlass(pane) → handle {pane, broken, remove()} | null. pane: {pos | x, y, z (centre), w,
   * h, nx, nz (outward normal) | yaw, key, entity, alarm, onBreak(info, pane)}. The owner draws
   * the glass and hides it in onBreak; bullets (`rayGlass`), blasts and `breakGlassAt` break it
   * with shards, sound, a 'vandalism' stimulus (+ 'alarm' when `alarm`). A pane whose `key` was
   * broken earlier this session comes back with `broken: true` and is not tracked.
   */
  registerGlass(pane) {
    if (!pane) return null;
    const c = pane.pos || pane;
    if (!Number.isFinite(c.x + c.y + c.z)) return null;
    let nx = pane.nx;
    let nz = pane.nz;
    if (nx === undefined && pane.normal) {
      nx = pane.normal.x;
      nz = pane.normal.z;
    }
    if (nx === undefined) {
      const yaw = pane.yaw || 0;
      nx = Math.sin(yaw);
      nz = Math.cos(yaw);
    }
    const l = Math.hypot(nx, nz) || 1;
    const h = { pane, x: c.x, y: c.y, z: c.z, w: pane.w > 0 ? pane.w : 1, h: pane.h > 0 ? pane.h : 1, nx: nx / l, nz: nz / l, key: pane.key === undefined ? null : pane.key, broken: false, remove: null };
    h.remove = () => {
      const i = panes.indexOf(h);
      if (i >= 0) panes.splice(i, 1);
    };
    if (h.key !== null && brokenKeys.has(h.key)) {
      h.broken = true;
      return h;
    }
    if (panes.length >= MAX_PANES) panes.shift();
    panes.push(h);
    return h;
  },

  /** breakGlass(handle, info) → boolean */
  breakGlass(handle, info) {
    return breakPane(handle, info);
  },

  /**
   * breakGlassAt(point, radius=1, info) → panes broken: registered panes whose rectangle is
   * within `radius` of the point, plus the nearest building pane (G.buildings.breakGlass).
   */
  breakGlassAt(point, radius, info) {
    if (!point || !Number.isFinite(point.x)) return 0;
    const r = radius > 0 ? radius : 1;
    let n = 0;
    for (let i = panes.length - 1; i >= 0; i--) {
      const h = panes[i];
      const dx = point.x - h.x;
      const dy = point.y - h.y;
      const dz = point.z - h.z;
      const lat = Math.abs(dx * h.nz - dz * h.nx);
      const dep = Math.abs(dx * h.nx + dz * h.nz);
      if (lat < h.w * 0.5 + r && Math.abs(dy) < h.h * 0.5 + r && dep < r + 0.2 && breakPane(h, info)) n++;
    }
    const B = G.buildings;
    if (B && typeof B.breakGlass === 'function') {
      try {
        if (B.breakGlass(point, info || null)) n++;
      } catch (err) {
        reportError(err, 'destruction', 'buildings.breakGlass');
      }
    }
    return n;
  },

  /**
   * rayGlass(origin, dir, maxDist, info) → registered panes a shot passes through (they break;
   * bullets keep going). Cheap when nothing is registered.
   */
  rayGlass(origin, dir, maxDist, info) {
    if (!panes.length || !origin || !dir) return 0;
    let n = 0;
    for (let i = panes.length - 1; i >= 0 && n < 3; i--) {
      const h = panes[i];
      const denom = dir.x * h.nx + dir.z * h.nz;
      if (Math.abs(denom) < 1e-3) continue;
      const t = ((h.x - origin.x) * h.nx + (h.z - origin.z) * h.nz) / denom;
      if (t < 0 || t > maxDist) continue;
      const px = origin.x + dir.x * t - h.x;
      const py = origin.y + dir.y * t - h.y;
      const pz = origin.z + dir.z * t - h.z;
      if (Math.abs(py) > h.h * 0.5 || Math.abs(px * h.nz - pz * h.nx) > h.w * 0.5) continue;
      if (breakPane(h, info)) n++;
    }
    return n;
  },

  /**
   * spawnDebris(pos, material, count, impulse, {dir, spread, size, color, velocity, life}) →
   * chunks spawned. Pooled dynamic chunks of the material's shape (planks, sheets, shards,
   * lumps …) thrown at about 1.5 + 0.17 √impulse m/s around `dir` (default up); bounded by the
   * body budget (the oldest flying chunk is put to rest first). count ≤ 14 per call.
   */
  spawnDebris(pos, material, count, impulse, opts) {
    if (!pieces || !pos || !Number.isFinite(pos.x + pos.y + pos.z)) return 0;
    const pl = G.player;
    if (pl && pl.pos && pl.pos.distanceToSquared(pos) > 90 * 90) return 0; // nobody would see it
    const o = opts || _dopts;
    const n = clamp(Math.round(count > 0 ? count : 4), 1, 14);
    const sp = speedOf(impulse);
    const spread = o.spread > 0 ? o.spread : 0.3;
    const dir = o.dir && Number.isFinite(o.dir.x) ? o.dir : null;
    let made = 0;
    for (let i = 0; i < n; i++) {
      _d.set(rnd() - 0.5, rnd() * 0.9 + 0.1, rnd() - 0.5).normalize();
      if (dir) _d.multiplyScalar(0.75).add(dir).normalize();
      const k = sp * (0.45 + rnd() * 0.7);
      _vel.x = _d.x * k + (o.velocity ? o.velocity.x : 0);
      _vel.y = Math.abs(_d.y) * k + 0.6 + (o.velocity ? o.velocity.y : 0);
      _vel.z = _d.z * k + (o.velocity ? o.velocity.z : 0);
      _ang.x = (rnd() - 0.5) * 16;
      _ang.y = (rnd() - 0.5) * 16;
      _ang.z = (rnd() - 0.5) * 16;
      _p2.set(pos.x + (rnd() - 0.5) * spread * 2, pos.y + rnd() * spread, pos.z + (rnd() - 0.5) * spread * 2);
      if (pieces.spawnChunk(_p2, material, o.size > 0 ? o.size : 1, _vel, _ang, o.color, o.life > 0 ? o.life : 8 + rnd() * 3)) made++;
    }
    return made;
  },

  /**
   * chip(point, normal, material='concrete', scale=1) → boolean. A heavy round / blow chips a
   * hard surface: small crack decal, grit, now and then a real chunk (rate limited).
   */
  chip(point, normal, material, scale) {
    if (!point || !Number.isFinite(point.x)) return false;
    const now = G.time.now !== undefined ? G.time.now : G.time.game;
    if (now - chipT > 1) {
      chipT = now;
      chipN = 0;
    }
    if (chipN >= 6) return false;
    chipN++;
    const s = scale > 0 ? scale : 1;
    const nrm = normal && Number.isFinite(normal.x) ? normal : UP;
    const mat = material || 'concrete';
    if (G.decals && G.decals.add) G.decals.add('crack', point, nrm, (0.28 + rnd() * 0.22) * s, { exact: true, life: 200 });
    if (G.particles) G.particles.emit(materialOf(mat).fx, point, { count: 4, scale: 0.45 * s, dir: nrm });
    if (rnd() < 0.3) {
      _dopts.dir = nrm;
      _dopts.spread = 0.08;
      _dopts.size = 0.55 * s;
      _dopts.color = undefined;
      _dopts.velocity = null;
      _dopts.life = 0;
      this.spawnDebris(point, mat, 1, 120, _dopts);
    }
    return true;
  },

  /**
   * spawn(kind, pos, yaw=0, {key}) → structure entity | null. Pre-fractured breakable set pieces
   * (`kinds`: wood_fence, crate_stack, cardboard_pile, glass_panel, shop_front, scaffold, shed,
   * kiosk, billboard, sign, concrete_barrier). Entity: type 'prop', `kind`, `material`, `health`,
   * `takeDamage` (pieces come off as it weakens, panes shatter where hit), `onBreak` (collapse),
   * `ignite` (wood burns down), `dispose()`. `pos.y` NaN → ground. Max 28 alive (oldest removed).
   */
  spawn(kind, pos, yaw, opts) {
    const def = STRUCTS[kind];
    if (!def || !pos || !pieces || !Number.isFinite(pos.x + pos.z)) return null;
    const o = opts || {};
    if (o.key !== undefined && o.key !== null && brokenKeys.has(o.key)) return null;
    while (structures.length >= MAX_STRUCTS) structures[0].dispose();
    let y = pos.y;
    if (!Number.isFinite(y)) y = G.world && G.world.groundAt ? G.world.groundAt(pos.x, pos.z) : 0;
    const st = new Structure(kind, def, _p.set(pos.x, Number.isFinite(y) ? y : 0, pos.z), +yaw || 0, o.key);
    let seed = (Math.floor(pos.x * 31 + pos.z * 17) ^ (kind.length * 7919)) >>> 0 || 1;
    const srnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const built = def.build(srnd);
    for (let i = 0; i < built.pieces.length; i++) {
      const spec = built.pieces[i];
      worldOf(st, spec, _p2, _q);
      const pc = pieces.add(_p2.x, _p2.y, _p2.z, _q, spec.hx, spec.hy, spec.hz, spec.color, spec.mat, spec.glass);
      st.items.push({ spec, piece: pc, gone: !pc });
      if (pc) {
        st.left++;
        if (!spec.core && !spec.glass) st.loose++;
      }
    }
    const P = G.physics;
    if (P && P.addStatic && P.RAPIER) {
      _q2.setFromAxisAngle(UP, st.yaw);
      for (let i = 0; i < built.colliders.length; i++) {
        const b = built.colliders[i];
        worldOf(st, b, _p2, null);
        try {
          const c = P.addStatic(P.RAPIER.ColliderDesc.cuboid(b.hx, b.hy, b.hz), { pos: _p2, rot: _q2, entity: st });
          if (c) st.colliders.push(c);
        } catch (err) {
          reportError(err, 'destruction', 'collider');
        }
      }
    }
    structures.push(st);
    G.entities.add(st);
    return st;
  },

  /**
   * detachPart(vehicle, object3d, {impulse=600, dir, life=25, mass, onRemove(obj)}) → record |
   * null. Vehicle part detachment hook: the Object3D (bumper, door, hood, wheel …) leaves the
   * vehicle model, keeps its world transform and becomes a tumbling debris body; after `life`
   * seconds it is removed from the scene (`onRemove` lets the owner dispose it). Also reachable
   * through the `vehicle:detach {vehicle, part, impulse, dir}` event. Max 10 loose parts.
   */
  detachPart(vehicle, obj, opts) {
    const P = G.physics;
    if (!obj || !obj.isObject3D || !P || !P.addBody || !P.RAPIER || !G.scene) return null;
    const o = opts || {};
    while (parts.length >= MAX_PARTS) removePart(parts[0]);
    obj.updateWorldMatrix(true, true);
    // local bounding box → cuboid collider at the part's own transform
    let hx = 0.25;
    let hy = 0.12;
    let hz = 0.25;
    let ox = 0;
    let oy = 0;
    let oz = 0;
    const geo = obj.isMesh && obj.geometry ? obj.geometry : null;
    obj.getWorldScale(_p2);
    if (geo) {
      if (!geo.boundingBox) geo.computeBoundingBox();
      const bb = geo.boundingBox;
      hx = Math.max(0.03, (bb.max.x - bb.min.x) * 0.5 * Math.abs(_p2.x));
      hy = Math.max(0.03, (bb.max.y - bb.min.y) * 0.5 * Math.abs(_p2.y));
      hz = Math.max(0.03, (bb.max.z - bb.min.z) * 0.5 * Math.abs(_p2.z));
      ox = (bb.max.x + bb.min.x) * 0.5 * _p2.x;
      oy = (bb.max.y + bb.min.y) * 0.5 * _p2.y;
      oz = (bb.max.z + bb.min.z) * 0.5 * _p2.z;
    } else {
      _box.setFromObject(obj);
      if (!_box.isEmpty()) {
        hx = clamp((_box.max.x - _box.min.x) * 0.5, 0.05, 1.5);
        hy = clamp((_box.max.y - _box.min.y) * 0.5, 0.05, 1.5);
        hz = clamp((_box.max.z - _box.min.z) * 0.5, 0.05, 1.5);
      }
    }
    G.scene.attach(obj);
    obj.getWorldPosition(_p);
    obj.getWorldQuaternion(_q);
    const sp = speedOf(o.impulse > 0 ? o.impulse : 600) * 0.6;
    const vv = vehicle && vehicle.velocity ? vehicle.velocity : null;
    if (o.dir && Number.isFinite(o.dir.x)) _d.copy(o.dir).normalize();
    else _d.set(rnd() - 0.5, 0.6, rnd() - 0.5).normalize();
    _vel.x = (vv ? vv.x : 0) + _d.x * sp;
    _vel.y = (vv ? vv.y : 0) + Math.abs(_d.y) * sp + 1;
    _vel.z = (vv ? vv.z : 0) + _d.z * sp;
    _ang.x = (rnd() - 0.5) * 8;
    _ang.y = (rnd() - 0.5) * 8;
    _ang.z = (rnd() - 0.5) * 8;
    let body = null;
    try {
      body = P.addBody({
        type: 'dynamic',
        pos: _p,
        rot: _q,
        colliders: [P.RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(ox, oy, oz).setRestitution(0.25).setFriction(0.7)],
        mass: o.mass > 0 ? o.mass : clamp(hx * hy * hz * 8 * 900, 2, 120),
        linearDamping: 0.1,
        angularDamping: 0.4,
        groups: 'DEBRIS',
        linvel: _vel,
        angvel: _ang,
      });
      P.bind(body, obj);
    } catch (err) {
      reportError(err, 'destruction', 'detachPart');
      body = null;
    }
    if (!body) return null;
    const rec = { obj, body, life: o.life > 0 ? o.life : 25, onRemove: o.onRemove || null, vehicle: vehicle || null };
    parts.push(rec);
    if (G.particles) G.particles.emit('spark', _p, { count: 8 });
    play('hit_metal', _p, 0.8);
    return rec;
  },

  /** isBroken(key) / markBroken(key) — session memory of broken things (bounded, FIFO). */
  isBroken(key) {
    return brokenKeys.has(key);
  },
  markBroken(key) {
    if (key === undefined || key === null) return;
    if (brokenKeys.size >= MAX_KEYS) brokenKeys.delete(brokenKeys.values().next().value);
    brokenKeys.add(key);
  },

  /** stats() → budgets */
  stats() {
    const s = pieces ? pieces.stats() : { instances: 0, glass: 0, bodies: 0, bodyCap: 0, resting: 0, restCap: 0, capacity: 0 };
    s.structures = structures.length;
    s.registered = registry.size;
    s.panes = panes.length;
    s.parts = parts.length;
    s.alarms = alarms.length;
    s.keys = brokenKeys.size;
    s.broken = this.broken;
    return s;
  },

  /** clear(forget = false) — removes structures, debris, loose parts; `true` also forgets broken keys. */
  clear(forget) {
    for (let i = structures.length - 1; i >= 0; i--) structures[i].dispose();
    for (let i = parts.length - 1; i >= 0; i--) removePart(parts[i]);
    for (let i = alarms.length - 1; i >= 0; i--) {
      if (alarms[i].sound && alarms[i].sound.stop) alarms[i].sound.stop(0.1);
    }
    alarms.length = 0;
    if (pieces) pieces.clearDebris();
    if (forget) {
      brokenKeys.clear();
      panes.length = 0;
      registry.clear();
    }
  },

  fixedUpdate(dt) {
    if (alarms.length) tickAlarms(dt);
    for (let i = parts.length - 1; i >= 0; i--) {
      const r = parts[i];
      r.life -= dt;
      let gone = r.life <= 0;
      if (!gone && r.body) {
        try {
          const t = r.body.translation();
          const pl = G.player && G.player.pos;
          if (t.y < -50 || (pl && (t.x - pl.x) * (t.x - pl.x) + (t.z - pl.z) * (t.z - pl.z) > 250 * 250)) gone = true;
        } catch (_) {
          gone = true;
        }
      }
      if (gone) removePart(r);
    }
  },

  update(dt) {
    if (!pieces) return;
    pieces.update(dt);
    // burning wooden structures blacken piece by piece
    if (structures.length) {
      charT -= dt;
      if (charT <= 0) {
        charT = 0.25;
        for (let i = 0; i < structures.length; i++) {
          const st = structures[i];
          if (!st.onFire) continue;
          const it = st.items[(rnd() * st.items.length) | 0];
          if (it && it.piece && !it.gone && it.spec.mat !== 'metal') pieces.char(it.piece, 0.45);
        }
      }
    }
  },
});

export default destruction;
