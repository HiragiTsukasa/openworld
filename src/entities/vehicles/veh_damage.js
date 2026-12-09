// MUGEN CITY — vehicle damage, fire, explosion, wreck, water and run-over logic (module vphys).
//
// Helper functions operating on a Vehicle (vehicle.js). Not a system. Called from the Vehicle
// methods / the G.vehicles manager:
//   recordContact(v, other, info)    physics contact callback (aggregated per tick)
//   processContacts(v, dt)           after the step: collision damage, fx, events, ejection
//   applyDamage(v, amount, info)     Vehicle.takeDamage core (zones, bullets, fire, explosion)
//   tickCondition(v, dt)             fire timer, alarm, water, flip recovery, wreck burn-down
//   tickRunOver(v, dt)               predictive hits on pedestrians / animals / light props
//   updateConditionFx(v, dt)         per-frame smoke / fire emitters (near the camera only)

import * as THREE from 'three';
import { G } from '../../core/game.js';
import { emitStimulus, playSound, stopSound, burst, zoneOf, clamp, clamp01, isTwoWheeler, viewPos } from './veh_common.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _imp = { x: 0, y: 0, z: 0 };
const _ang = { x: 0, y: 0, z: 0 };
const _near = [];

const collisionEvent = { vehicle: null, other: null, impulse: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(), dv: 0, zone: '' };
const ZONES = ['front', 'rear', 'left', 'right', 'roof'];

/** victim → game time of the last vehicle hit (shared with the 'damage' listener, see vehicle.js) */
export const lastVehicleHit = new WeakMap();

/** localPoint(v, worldPoint, out) → point in the vehicle's model space */
export function localPoint(v, p, out) {
  _q.copy(v.quat).invert();
  return out.set(p.x - v.pos.x, p.y - v.pos.y, p.z - v.pos.z).applyQuaternion(_q);
}

// ---- contacts --------------------------------------------------------------------------------

/** recordContact(v, otherEntity, info) — keeps the strongest contact of the tick. */
export function recordContact(v, other, info) {
  const h = v._hit;
  if (info.impulse > h.impulse) {
    h.impulse = info.impulse;
    h.other = other || null;
    h.point.copy(info.point);
    h.normal.copy(info.normal);
    h.otherBody = info.otherBody || null;
    h.static = !!(info.otherBody && !info.otherBody.isDynamic());
  }
  h.count++;
}

/**
 * processContacts(v, dt) — turns the strongest contact of the last step into damage, effects,
 * events, alarm, bike ejection and rail → physics promotion.
 */
export function processContacts(v, dt) {
  const h = v._hit;
  const now = G.time.game;
  if (h.count === 0) {
    if (v._scrapeSound && now - v._scrapeT > 0.25) v._scrapeSound = stopSound(v._scrapeSound, 0.2);
    return;
  }
  const impulse = h.impulse;
  const other = h.other;
  h.count = 0;
  h.impulse = 0;
  const mass = v.def.mass;
  let dv = impulse / mass;
  if (v.mode === 'physics') {
    // contact impulses include penetration recovery (spawned / teleported into something):
    // never count more than the velocity actually changed over the step
    const pv = v._preVel;
    const ax = v.velocity.x - pv.x;
    const ay = v.velocity.y - pv.y + 14.7 * dt;
    const az = v.velocity.z - pv.z;
    const real = Math.sqrt(ax * ax + ay * ay + az * az);
    if (real + 0.4 < dv) dv = real + 0.4;
  }
  if (dv < 0.6) return;
  // settling in right after a spawn / teleport is not a crash
  if (now - v._spawnT < 1) {
    if (v.mode === 'rail' || (v.mode === 'frozen' && v._autoFrozen)) v._promote(true);
    return;
  }

  // a hit wakes kinematic / auto-frozen vehicles up
  if (v.mode === 'rail' || (v.mode === 'frozen' && v._autoFrozen)) v._promote(true);

  const speed = v.velocity.length();
  // ---- scraping along walls / ground: sparks + loop ---------------------------------------
  if (dv < 2.5 && speed > 4 && h.static) {
    v._scrapeT = now;
    if (!v._scrapeSound && v._nearCam) v._scrapeSound = playSound('scrape', v.pos, 0.6, 1, true);
    if (v._scrapeSound && v._scrapeSound.setPos) v._scrapeSound.setPos(h.point);
    if (v._nearCam && now - v._sparkT > 0.07) {
      v._sparkT = now;
      burst('spark', h.point, 4, 0.8, h.normal);
    }
  }

  // ---- event + stimulus -------------------------------------------------------------------
  localPoint(v, h.point, _v);
  const zone = zoneOf(_v.x, _v.y, _v.z, v.def.dims);
  if (dv >= 1.2) {
    collisionEvent.vehicle = v;
    collisionEvent.other = other;
    collisionEvent.impulse = impulse;
    collisionEvent.point.copy(h.point);
    collisionEvent.normal.copy(h.normal);
    collisionEvent.dv = dv;
    collisionEvent.zone = zone;
    G.events.emit('vehicle:collision', collisionEvent);
  }
  if (now - v._lastHit < 0.2 || dv < 2.4) return;
  v._lastHit = now;

  // ---- damage --------------------------------------------------------------------------------
  const otherVehicle = other && other.type === 'vehicle' ? other : null;
  const instigator = otherVehicle && otherVehicle.driver ? otherVehicle.driver : null;
  if (dv > 3) {
    const k = v.def.flags.armored ? 0.25 : 1;
    const dmg = Math.pow(dv - 3, 1.45) * (v.maxHealth / 110) * k;
    const info = { type: 'collision', source: other || null, instigator, point: h.point.clone(), dir: h.normal.clone(), impulse, zone };
    if (G.combat && G.combat.dealDamage) G.combat.dealDamage(v, dmg, info);
    else v.takeDamage(dmg, info);
  } else if (!v.wrecked) {
    addZoneDamage(v, zone, dv * 0.012);
  }

  // ---- effects -------------------------------------------------------------------------------
  const big = dv > 9;
  if (v._nearCam) {
    burst('spark', h.point, big ? 22 : 9, big ? 1.3 : 0.9, h.normal);
    if (dv > 6) burst('debris', h.point, big ? 10 : 4, 1, h.normal);
    if (dv > 7 && (zone === 'front' || zone === 'rear')) burst('glass', h.point, 6, 1, h.normal);
  }
  playSound(big ? 'crash_big' : dv > 5 ? 'crash_small' : 'hit_metal', h.point, clamp(0.35 + dv * 0.06, 0.3, 1), 0.9 + Math.random() * 0.2);
  emitStimulus('crash', v.pos, 22 + dv * 3, clamp01(dv / 12), v.driver || v);
  if (v.driver && v.driver === G.player) {
    if (G.fx && G.fx.shake) G.fx.shake(clamp(dv * 0.05, 0.05, 0.9));
    if (G.input && G.input.vibrate && dv > 4) G.input.vibrate(Math.min(120, dv * 8));
  }
  if (v.alarm && !v.driver && dv > 2.5) v.triggerAlarm(otherVehicle ? otherVehicle.driver : null);

  // ---- two-wheelers throw their riders off on hard hits ---------------------------------------
  if (isTwoWheeler(v.def) && v.driver) {
    const limit = v.def.class === 'bicycle' ? 5 : 7.5;
    if (dv > limit && (zone === 'front' || zone === 'left' || zone === 'right' || v.upsideDown)) ejectOccupants(v, speed);
  }
}

/** ejectOccupants(v, speed) — throws everyone off / out (bikes on a crash, explosions). */
export function ejectOccupants(v, speed) {
  const vel = _v2.copy(v._preVel.lengthSq() > v.velocity.lengthSq() ? v._preVel : v.velocity);
  const sp = Math.max(speed || 0, vel.length()); // speed before the impact
  const two = isTwoWheeler(v.def);
  for (let i = 0; i < v.seats.length; i++) {
    const occ = v.seats[i].occupant;
    if (!occ) continue;
    if (typeof occ.exitVehicle === 'function') occ.exitVehicle({ eject: true, instant: true });
    if (v.seats[i].occupant === occ) v.exit(occ, { eject: true, instant: true });
    // thrown off at speed hurts (the rider's own landing / fall damage comes on top)
    if (sp > 6 && G.combat && G.combat.dealDamage && occ.alive !== false) G.combat.dealDamage(occ, (sp - 5) * (two ? 2.6 : 1.6), { type: 'collision', source: v, instigator: null });
    if (typeof occ.ragdoll === 'function' && occ.alive !== false) {
      const imp = new THREE.Vector3(vel.x * 0.85, 2.5 + Math.min(6, (speed || 0) * 0.2), vel.z * 0.85);
      try {
        occ.ragdoll({ impulse: imp, duration: 2.2 });
      } catch (_) {
        /* character module problem */
      }
    }
  }
  // a two-wheeler that lost its rider at speed falls over
  if (two && sp > 4 && v.controller && 'fallen' in v.controller) v.controller.fallen = true;
}

// ---- parts that break off ------------------------------------------------------------------------

const detachEvent = { vehicle: null, part: null, impulse: 0, dir: new THREE.Vector3(), life: 25, name: '', zone: '', onRemove: disposeLoose };
const LOOSE_RANGE2 = 140 * 140;

function disposeLoose(obj) {
  if (obj && obj.geometry && obj.geometry.dispose) obj.geometry.dispose();
}

/**
 * dropLooseParts(v, impulse?) — hands the parts the model has just dropped (bumpers, bonnet,
 * doors; `model.takeLoose()`) to the world as `vehicle:detach {vehicle, part, impulse, dir,
 * name, zone, life, onRemove}`: G.destruction turns each into a tumbling debris body. Parts
 * nobody would see (far from the view, spawned already wrecked) or nobody adopted are disposed.
 */
export function dropLooseParts(v, impulse) {
  const m = v.model;
  if (!m || typeof m.takeLoose !== 'function') return 0;
  let list = null;
  try {
    list = m.takeLoose();
  } catch (_) {
    list = null;
  }
  if (!list) return 0;
  const show = G.time.game - v._spawnT > 0.25 && v.pos.distanceToSquared(viewPos()) < LOOSE_RANGE2 && m.group.visible !== false;
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const part = list[i];
    if (!show) {
      disposeLoose(part);
      continue;
    }
    const info = part.userData.loose || {};
    // thrown away from the middle of the vehicle, a little upwards
    const d = detachEvent.dir.copy(part.position).sub(v.pos);
    d.y = 0;
    if (d.lengthSq() < 1e-4) d.set(0, 0, 1).applyQuaternion(v.quat);
    d.normalize();
    d.y = 0.45;
    detachEvent.vehicle = v;
    detachEvent.part = part;
    detachEvent.impulse = impulse > 0 ? impulse : 420;
    detachEvent.name = info.name || '';
    detachEvent.zone = info.zone || '';
    try {
      G.events.emit('vehicle:detach', detachEvent);
    } catch (_) {
      /* listener problem */
    }
    if (part.parent) n++;
    else disposeLoose(part); // nobody adopted it
  }
  detachEvent.vehicle = null;
  detachEvent.part = null;
  return n;
}

/** addZoneDamage(v, zone, amount) — accumulates absolute 0..1 deformation per zone. */
export function addZoneDamage(v, zone, amount) {
  const z = v.zoneDamage;
  if (!(amount > 0) || !z) return;
  const prev = z[zone] || 0;
  const next = Math.min(1, prev + amount);
  if (next - prev < 0.004) return;
  z[zone] = next;
  try {
    v.model.setDamage(zone, next);
  } catch (_) {
    /* model without damage */
  }
  if (next > 0.45 && prev <= 0.45 && v.model.breakGlass) v.model.breakGlass(zone);
  else if (next > 0.8 && prev <= 0.8 && v.model.breakGlass) v.model.breakGlass(zone);
  if (next > 0.84) dropLooseParts(v, 300 + amount * 900);
}

// ---- damage core -------------------------------------------------------------------------------

/**
 * applyDamage(v, amount, info) → damage applied. Bullets pop tyres / break glass / hurt the
 * engine near the hit point; collisions deform the hit zone; at low health the engine burns and
 * the vehicle explodes a few seconds later; at 0 health it explodes at once.
 */
export function applyDamage(v, amount, info) {
  if (v.wrecked || !(amount > 0) || v.invincible) return 0;
  const type = info && info.type ? info.type : 'collision';
  const armored = !!v.def.flags.armored;
  let a = amount;
  if (type === 'bullet') a *= armored ? 0.05 : 0.55;
  else if (type === 'melee') a *= armored ? 0.02 : 0.3;
  else if (type === 'fire') a *= armored ? 0.3 : 1;
  else if (armored && type !== 'explosion' && type !== 'crush') a *= 0.3;
  if (type === 'explosion' && armored) a *= 0.55;
  const point = info && info.point && Number.isFinite(info.point.x) ? info.point : null;
  let zone = info && info.zone ? info.zone : null;
  if (point) {
    localPoint(v, point, _v);
    if (!zone) zone = zoneOf(_v.x, _v.y, _v.z, v.def.dims);
  }
  if (type === 'bullet' || type === 'melee') {
    if (point) bulletEffects(v, _v, type);
  } else if (type === 'explosion') {
    for (let i = 0; i < ZONES.length; i++) addZoneDamage(v, ZONES[i], (a / v.maxHealth) * (ZONES[i] === zone ? 0.9 : 0.4));
    if (a > v.maxHealth * 0.2 && v.model.breakGlass) v.model.breakGlass('all');
  } else if (zone) {
    addZoneDamage(v, zone, (a / v.maxHealth) * 1.6);
  }
  a = Math.min(a, v.health);
  v.health -= a;
  // engine: front impacts hurt it directly (front-engined), overall health caps it
  let eng = v.engineHealth;
  if (type !== 'bullet' && type !== 'melee') eng -= (a / v.maxHealth) * (zone === 'front' ? 95 : 45);
  const cap = (v.health / v.maxHealth) * 150 - 20;
  if (eng > cap) eng = cap;
  v.engineHealth = clamp(eng, 0, 100);
  if (v.driver === G.player && type === 'collision' && a > 5 && G.renderer && G.renderer.post) {
    // tiny flash on hard hits while driving (fades in the renderer)
    G.renderer.post.set('damageFlash', Math.min(0.35, a / v.maxHealth));
  }
  if (v.alarm && !v.driver && (type === 'bullet' || type === 'melee' || type === 'collision')) v.triggerAlarm(info ? info.instigator : null);
  if (v.health <= 0) v.explode(info || null);
  else if (!v.onFire && (v.health < v.maxHealth * 0.15 || (v.engineHealth <= 0 && type !== 'drown'))) v.ignite(info);
  return a;
}

/** bullet / melee hit at local point lp: tyres, glass, engine, fuel tank */
function bulletEffects(v, lp, type) {
  const wheels = v.model.wheels;
  if (type === 'bullet') {
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      const dx = lp.x - w.pos.x;
      const dy = lp.y - w.pos.y;
      const dz = lp.z - w.pos.z;
      const r = w.radius + 0.12;
      if (dx * dx + dy * dy + dz * dz < r * r) {
        if (!w.popped && !v.def.flags.armored) v.popTire(i);
        return;
      }
    }
  }
  const d = v.def.dims;
  if (lp.y > d.height * 0.55 && v.model.breakGlass) {
    v.model.breakGlass(zoneOf(lp.x, lp.y, lp.z, d), type === 'melee' ? 2 : undefined);
    playSound('glass_break', v.pos, 0.6);
  }
  const ep = v.model.enginePos;
  if (ep) {
    const dx = lp.x - ep.x;
    const dz = lp.z - ep.z;
    if (dx * dx + dz * dz < 1.1) v.engineHealth = Math.max(0, v.engineHealth - (type === 'bullet' ? 6 : 2));
  }
  // fuel tank (rear, low): a lucky shot sets it alight
  if (type === 'bullet' && lp.z < -d.length * 0.25 && lp.y < d.height * 0.45 && Math.random() < 0.025 && !v.def.flags.armored) v.ignite(null);
}

// ---- fire / explosion ----------------------------------------------------------------------------

/** startFire(v, info) — engine fire; explodes after `v.fireFuse` seconds unless put out. */
export function startFire(v, info) {
  if (v.onFire || v.wrecked) return;
  v.onFire = true;
  v._fireTimer = v.fireFuse > 0 ? v.fireFuse : 6 + Math.random() * 3;
  v._fireInstigator = (info && info.instigator) || v._fireInstigator || null;
  attachFireFx(v, 1);
  if (G.fire && typeof G.fire.ignite === 'function') {
    try {
      v._fireEntity = G.fire.ignite(v, { size: v.def.dims.length > 6 ? 1.6 : 1, instigator: v._fireInstigator, duration: 40 });
    } catch (_) {
      v._fireEntity = null;
    }
  }
  emitStimulus('fire', v.pos, 25, 0.6, v);
}

/** putOutFire(v) */
export function putOutFire(v) {
  v.onFire = false;
  v._fireTimer = 0;
  detachFireFx(v);
  const f = v._fireEntity;
  v._fireEntity = null;
  if (f && typeof f.extinguish === 'function' && f.alive !== false) {
    try {
      f.extinguish();
    } catch (_) {
      /* ignore */
    }
  }
}

function attachFireFx(v, size) {
  if (v._fireFx) return;
  const fx = G.fx;
  const ep = v.model.enginePos || _v.set(0, v.def.dims.height * 0.5, v.def.dims.length * 0.3);
  if (fx && typeof fx.attachFire === 'function') {
    try {
      v._fireFx = fx.attachFire(v.model.group, { offset: ep, size: size * (v.def.dims.length > 6 ? 1.5 : 1), entity: v }) || null;
    } catch (_) {
      v._fireFx = null;
    }
  }
  if (!v._fireFx && G.particles && G.particles.emitter) {
    v._fireEmitter = G.particles.emitter('fire', { pos: new THREE.Vector3(), rate: 16 * size, scale: size });
  }
}

function detachFireFx(v) {
  const h = v._fireFx;
  v._fireFx = null;
  if (h) {
    try {
      if (typeof h.stop === 'function') h.stop();
      else if (typeof h.dispose === 'function') h.dispose();
      else if (typeof h === 'function') h();
    } catch (_) {
      /* ignore */
    }
  }
  if (v._fireEmitter) {
    try {
      v._fireEmitter.stop();
    } catch (_) {
      /* ignore */
    }
    v._fireEmitter = null;
  }
}

/** explodeVehicle(v, info) — Vehicle.explode core. */
export function explodeVehicle(v, info) {
  if (v.wrecked) return;
  const instigator = (info && info.instigator) || v._fireInstigator || null;
  v.wrecked = true;
  v.health = 0;
  v.engineHealth = 0;
  v.onFire = false;
  v._fireTimer = 0;
  v._wreckTimer = v.wreckLifetime;
  v._wreckBurn = 22 + Math.random() * 8;
  v.alarmActive = false;
  v._alarmSound = stopSound(v._alarmSound);
  const speed = v.velocity.length();
  // occupants are thrown out and hurt
  for (let i = 0; i < v.seats.length; i++) {
    const occ = v.seats[i].occupant;
    if (!occ) continue;
    if (typeof occ.exitVehicle === 'function') occ.exitVehicle({ eject: true, instant: true });
    if (v.seats[i].occupant === occ) v.exit(occ, { eject: true, instant: true });
    if (G.combat && G.combat.dealDamage) G.combat.dealDamage(occ, 140, { type: 'explosion', source: v, instigator });
    if (typeof occ.ragdoll === 'function' && occ.alive !== false) {
      try {
        occ.ragdoll({ impulse: new THREE.Vector3((Math.random() - 0.5) * 8, 7, (Math.random() - 0.5) * 8), duration: 2.5 });
      } catch (_) {
        /* ignore */
      }
    }
  }
  v.clearControls();
  v.horn(false);
  v.siren(false);
  v.setIndicator(0);
  try {
    v.model.setLights({ head: false, tail: false, brake: false, reverse: false, siren: false, indL: false, indR: false, interior: false });
    v.model.setDamage('all', 1);
    dropLooseParts(v, 2600);
    if (v.model.breakGlass) v.model.breakGlass('all', 2);
    for (let i = 0; i < v.model.wheels.length; i++) if (!v.model.wheels[i].popped) v.popTire(i);
  } catch (_) {
    /* model problem */
  }
  for (let i = 0; i < ZONES.length; i++) v.zoneDamage[ZONES[i]] = 1;
  if (v.body && v.mode === 'physics' && !v.suspended) {
    v.body.wakeUp();
    const m = v.def.mass;
    _imp.x = (Math.random() - 0.5) * m * 1.5;
    _imp.y = m * (v.def.mass > 6000 ? 3 : 6.5);
    _imp.z = (Math.random() - 0.5) * m * 1.5;
    v.body.applyImpulse(_imp, true);
    _ang.x = (Math.random() - 0.5) * 3;
    _ang.y = (Math.random() - 0.5) * 2;
    _ang.z = (Math.random() - 0.5) * 3;
    const av = v.body.angvel();
    _ang.x += av.x;
    _ang.y += av.y;
    _ang.z += av.z;
    v.body.setAngvel(_ang, true);
  } else if (v.mode !== 'physics') v._promote(true);
  if (v.controller && typeof v.controller.onWreck === 'function') {
    try {
      v.controller.onWreck();
    } catch (_) {
      /* ignore */
    }
  }
  G.events.emit('vehicle:destroyed', { vehicle: v, info: info || null });
  _v.set(v.pos.x, v.pos.y + v.def.dims.height * 0.5, v.pos.z);
  const big = v.def.mass > 5000 || v.def.dims.length > 7;
  if (G.combat && G.combat.explode) {
    G.combat.explode(_v.clone(), { radius: 6 + v.def.dims.length * 0.45, damage: big ? 150 : 110, force: big ? 14000 : 9000, instigator, source: v, fire: true, size: big ? 1.8 : 1.2 });
  } else if (G.fx && G.fx.explosion) G.fx.explosion(_v, big ? 1.8 : 1.2);
  // the wreck keeps burning for a while
  attachFireFx(v, big ? 1.4 : 1);
  v.onFire = true; // burning wreck (no fuse any more: tickCondition only drains intact vehicles)
  v._wreckSmoke = 0;
  if (speed > 25) emitStimulus('stunt', v.pos, 60, 1, instigator);
}

// ---- per-tick condition ---------------------------------------------------------------------------

/** tickCondition(v, dt) — fire fuse, wreck timers, alarm, water, flip recovery (fixed tick). */
export function tickCondition(v, dt) {
  if (v.onFire && !v.wrecked) {
    v._fireTimer -= dt;
    v.health = Math.max(1, v.health - v.maxHealth * 0.02 * dt);
    if (v._fireTimer <= 0) v.explode({ type: 'fire', instigator: v._fireInstigator || null });
  }
  if (v.wrecked) {
    if (v._wreckTimer > 0) v._wreckTimer -= dt;
    if (v._wreckBurn > 0) {
      v._wreckBurn -= dt;
      if (v._wreckBurn <= 0) {
        detachFireFx(v);
        v.onFire = false;
      }
    }
  }
  if (v.alarmActive) {
    v._alarmT -= dt;
    v._alarmPulse -= dt;
    if (v._alarmPulse <= 0) {
      v._alarmPulse = 2;
      emitStimulus('alarm', v.pos, 45, 0.6, v._alarmBy || v);
    }
    if (v._alarmT <= 0 || v.driver === G.player) v.stopAlarm();
  }
  if (!v.floats) tickWater(v, dt);
  tickFlip(v, dt);
}

const _lv = { x: 0, y: 0, z: 0 };

/** non-floating vehicles in water: float briefly, sink, engine floods, occupants bail out */
function tickWater(v, dt) {
  const world = G.world;
  if (!world || !world.waterLevelAt || !v.body || v.mode !== 'physics' || v.suspended) return;
  const wl = world.waterLevelAt(v.pos.x, v.pos.z);
  const depth = wl - v.pos.y;
  if (!(depth > 0.05)) {
    if (v._waterT > 0) {
      v._waterT = 0;
      v.submerged = 0;
      v.body.setLinearDamping(v._baseLinDamp);
      v.body.setAngularDamping(v._baseAngDamp);
    }
    return;
  }
  const h = v.def.dims.height;
  const sub = clamp01(depth / h);
  v.submerged = sub;
  if (v._waterT === 0) {
    // splash on entry
    _v.set(v.pos.x, wl, v.pos.z);
    burst('splash', _v, 30, 1.6);
    playSound('splash', _v, 1);
    v.body.setLinearDamping(1.2);
    v.body.setAngularDamping(1.6);
  }
  v._waterT += dt;
  // buoyancy: starts slightly above weight (floats), fades below it (sinks)
  const t = v._waterT;
  const buoy = (t < 3 ? 1.25 : Math.max(0.55, 1.25 - (t - 3) * 0.12)) * sub * 1.6;
  const m = v.def.mass;
  const g = 14.7;
  _imp.x = 0;
  _imp.y = Math.min(buoy, 1.4) * m * g * dt;
  _imp.z = 0;
  v.body.applyImpulse(_imp, true);
  // drift / drag
  const lv = v.body.linvel(_lv);
  lv.x *= 1 - Math.min(1, 0.8 * dt);
  lv.z *= 1 - Math.min(1, 0.8 * dt);
  v.body.setLinvel(lv, true);
  // engine floods
  if (depth > v.def.dims.groundClearance + 0.4 && v.engineHealth > 0) {
    v.engineHealth = 0;
    v.engineOn = false;
    v.flooded = true;
  }
  // occupants bail out
  if (sub > 0.35 && t > 1.2) {
    for (let i = 0; i < v.seats.length; i++) {
      const occ = v.seats[i].occupant;
      if (!occ) continue;
      if (typeof occ.exitVehicle === 'function') occ.exitVehicle({ instant: true });
      if (v.seats[i].occupant === occ) v.exit(occ, { instant: true });
    }
  }
  if (v._nearCam && t < 6 && Math.random() < dt * 6) {
    _v.set(v.pos.x + (Math.random() - 0.5) * v.def.dims.width, wl, v.pos.z + (Math.random() - 0.5) * v.def.dims.length);
    burst('bubbles', _v, 4, 1);
  }
}

/**
 * Flip recovery: a player-driven vehicle lying on its roof / side for 3 s rights itself
 * smoothly; `v.flip()` (ひっくり返す) does the same on demand.
 */
function tickFlip(v, dt) {
  if (!v.body || v.mode !== 'physics' || v.suspended) return;
  const up = v._upY;
  const lying = up < 0.5 && v.velocity.lengthSq() < 9;
  if (v._flipping > 0) {
    v._flipping -= dt;
    // rotate the up axis back towards world up around the vehicle's forward axis
    const q = v.quat;
    const ux = 2 * (q.x * q.y - q.w * q.z);
    const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
    const uz = 2 * (q.y * q.z + q.w * q.x);
    // axis = up × worldUp = (-uz, 0, ux) (normalised), rate ~3 rad/s
    let ax = -uz;
    let az = ux;
    const len = Math.hypot(ax, az);
    if (len < 1e-3 && uy < 0) {
      ax = 2 * (q.x * q.z + q.w * q.y); // upside down exactly: roll about forward
      az = 1 - 2 * (q.x * q.x + q.y * q.y);
    } else if (len > 1e-3) {
      ax /= len;
      az /= len;
    }
    const rate = uy > 0.92 ? 0 : 3.2;
    _ang.x = ax * rate;
    _ang.y = 0;
    _ang.z = az * rate;
    v.body.setAngvel(_ang, true);
    const lv = v.body.linvel(_lv);
    lv.x *= 0.9;
    lv.z *= 0.9;
    if (uy < 0.6 && lv.y < 2.2) lv.y = 2.2; // lift off the ground while rolling over
    v.body.setLinvel(lv, true);
    if (uy > 0.92 || v._flipping <= 0) {
      v._flipping = 0;
      _ang.x = _ang.y = _ang.z = 0;
      v.body.setAngvel(_ang, true);
    }
    return;
  }
  if (lying && v.driver && v.driver === G.player && !v.wrecked) {
    v._flipT += dt;
    if (v._flipT > 3) v.flip();
  } else v._flipT = 0;
}

// ---- run over ------------------------------------------------------------------------------------

const RUN_TYPES = { npc: 1, animal: 1, prop: 1, player: 1 };
function runFilter(e) {
  return RUN_TYPES[e.type] === 1;
}

/**
 * tickRunOver(v, dt) — predictive hit test in front of / behind a moving vehicle so victims are
 * knocked away (ragdoll, collider off) BEFORE the chassis would stop dead against them.
 */
export function tickRunOver(v, dt) {
  const sp = v.speed;
  const asp = sp < 0 ? -sp : sp;
  if (asp < 2.5 || !G.entities || !G.entities.query) return;
  const d = v.def.dims;
  const reach = asp * dt * 3 + 0.5;
  G.entities.query(v.pos, d.length * 0.5 + reach + 1.2, runFilter, _near);
  if (_near.length === 0) return;
  const now = G.time.game;
  for (let i = 0; i < _near.length; i++) {
    const e = _near[i];
    if (!e || e === v || e.alive === false || (e.vehicle && e.vehicle !== null)) continue;
    if (e.type === 'player' && !G.vehicles.runOverPlayer) continue;
    if (e.type === 'prop' && (e.vehicleBreakable === false || e.broken || (e.mass || 40) > v.def.mass * 0.2)) continue;
    const last = lastVehicleHit.get(e);
    if (last !== undefined && now - last < 1.2) continue;
    localPoint(v, e.pos, _v);
    let er = e.radius > 0 ? Math.min(1.2, e.radius) : 0.35;
    let ez = er;
    // props carry their ground-level footprint: a pole's bounding radius includes the overhead
    // arm, which would topple every street light / signal a car passes under
    const fp = e.footprint;
    if (fp && Number.isFinite(e.yaw)) {
      const a = e.yaw - v.yaw;
      const ca = Math.abs(Math.cos(a));
      const sa = Math.abs(Math.sin(a));
      er = fp[0] * ca + fp[1] * sa + 0.1;
      ez = fp[0] * sa + fp[1] * ca + 0.1;
    }
    if (_v.y < -0.8 || _v.y > d.height + 0.3) continue;
    if (Math.abs(_v.x) > d.width * 0.5 + er) continue;
    const front = d.length * 0.5;
    if (sp > 0 ? _v.z < -front || _v.z > front + reach + ez : _v.z > front || _v.z < -front - reach - ez) continue;
    // closing speed along the vehicle's motion
    const ev = e.velocity;
    let rel = asp;
    if (ev && Number.isFinite(ev.x)) {
      const fx = v.velocity.x / asp;
      const fz = v.velocity.z / asp;
      rel = asp - (ev.x * fx + ev.z * fz);
    }
    if (rel < 2.5) continue;
    hitVictim(v, e, rel, now);
  }
  _near.length = 0;
}

function hitVictim(v, e, rel, now) {
  lastVehicleHit.set(e, now);
  const info = { type: 'collision', source: v, instigator: v.driver || null, point: e.pos.clone(), dir: v.velocity.clone(), impulse: rel * 80 };
  const living = e.type !== 'prop';
  const dmg = living ? (rel - 2.2) * (e.type === 'animal' ? 8 : 7) : rel * 12;
  if (G.combat && G.combat.dealDamage) G.combat.dealDamage(e, dmg, info);
  else if (typeof e.takeDamage === 'function') e.takeDamage(dmg, info);
  if (living) {
    if (e.alive !== false || typeof e.ragdoll === 'function') {
      const imp = new THREE.Vector3(v.velocity.x * 0.8, 2.8 + rel * 0.16, v.velocity.z * 0.8);
      if (typeof e.ragdoll === 'function') {
        try {
          e.ragdoll({ impulse: imp, duration: 2.4 });
        } catch (_) {
          /* ignore */
        }
      }
    }
    playSound('hit_body', e.pos, clamp(0.4 + rel * 0.04, 0.4, 1));
    if (rel > 8 && v._nearCam) burst('blood', e.pos, 6, 0.8);
    emitStimulus('crash', e.pos, 30, clamp01(rel / 15), v.driver || v);
    // the vehicle loses a little speed
    if (v.body && v.mode === 'physics') {
      const m = Math.min(v.def.mass * 0.3, e.mass || (e.type === 'animal' ? 60 : 75));
      const k = (m * Math.min(rel, 12) * 0.5) / Math.max(1, v.velocity.length());
      _imp.x = -v.velocity.x * k;
      _imp.y = 0;
      _imp.z = -v.velocity.z * k;
      v.body.applyImpulse(_imp, true);
    }
  } else {
    if (rel > 5 && G.destruction && typeof G.destruction.break === 'function') G.destruction.break(e, info);
    playSound(e.material === 'wood' ? 'hit_wood' : 'hit_metal', e.pos, 0.7);
  }
}

// ---- per-frame condition fx ----------------------------------------------------------------------

/** updateConditionFx(v, dt) — engine smoke (white → black), fire emitter position. */
export function updateConditionFx(v, dt) {
  const near = v._nearCam;
  const ep = v.model.enginePos;
  if (ep) _v2.copy(ep).applyQuaternion(v.model.group.quaternion).add(v.model.group.position);
  else _v2.copy(v.model.group.position);
  if (v._fireEmitter) v._fireEmitter.pos.copy(_v2);
  // smoke
  let want = null;
  if (v.wrecked) want = v._wreckBurn > -90 ? 'smoke_black' : null;
  else if (v.flooded) want = null;
  else if (v.engineHealth < 22 || v.onFire) want = 'smoke_black';
  else if (v.engineHealth < 55) want = 'smoke';
  if (!near) want = null;
  if (want !== v._smokeKind) {
    if (v._smoke) {
      try {
        v._smoke.stop();
      } catch (_) {
        /* ignore */
      }
      v._smoke = null;
    }
    v._smokeKind = want;
    if (want && G.particles && G.particles.emitter) {
      try {
        v._smoke = G.particles.emitter(want, { pos: new THREE.Vector3().copy(_v2), rate: 6, scale: 1 });
      } catch (_) {
        v._smoke = null;
      }
    }
  }
  if (v._smoke) {
    v._smoke.pos.copy(_v2);
    v._smoke.pos.y += 0.25;
    const sev = v.wrecked ? 0.8 : 1 - v.engineHealth / 60;
    v._smoke.rate = 3 + sev * 14;
    v._smoke.scale = 0.7 + sev * 0.9;
  }
  if (v.wrecked && v._wreckBurn <= -90 && v._smoke) {
    v._smoke.stop();
    v._smoke = null;
  }
  if (v.wrecked && v._wreckBurn > -100) v._wreckBurn -= dt * (v._wreckBurn <= 0 ? 1 : 0);
}

/** disposeConditionFx(v) — stops every emitter / sound owned by the condition logic. */
export function disposeConditionFx(v) {
  detachFireFx(v);
  if (v._smoke) {
    try {
      v._smoke.stop();
    } catch (_) {
      /* ignore */
    }
    v._smoke = null;
  }
  v._smokeKind = null;
  v._scrapeSound = stopSound(v._scrapeSound);
  v._alarmSound = stopSound(v._alarmSound);
  const f = v._fireEntity;
  v._fireEntity = null;
  if (f && typeof f.extinguish === 'function' && f.alive !== false) {
    try {
      f.extinguish();
    } catch (_) {
      /* ignore */
    }
  }
}

export { viewPos };
