// MUGEN CITY — player ↔ vehicles (module `player`, helper of player.js).
//
// * enterVehicle: seat bookkeeping is immediate (state 'vehicle', input context, HUD, camera),
//   the *visual* is a short animation in the vehicle's frame: run to the door, open it, slide
//   into the seat (instant option skips it). Driver seat taken → carjack: the driver is pulled
//   out, `vehicle:stolen {vehicle, from}` + crime 'carjack'.
// * exitVehicle: standing spot from vehicle.exit(); a short visual blend from the seat; bailing
//   out at speed knocks the player down (ragdoll + damage); from aircraft in the air = free fall.
// * vehicleTick: forwards G.input to vehicle.setControls for every class (car / bike / boat /
//   heli / plane / tank), horn / lights / siren, drive-by shooting with a gun.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { S, T, knock, setAnim, currentWeaponDef, emitStimulus, clamp, smooth, wrap } from './player_shared.js';
import { placeBody } from './player_move.js';

const controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: 0, pitch: 0, roll: 0, yaw: 0, lift: 0 };
const ZERO = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: 0, pitch: 0, roll: 0, yaw: 0, lift: 0 };
const anim = {
  v: null,
  seat: 0,
  t: 0,
  walk: 0.4,
  getIn: 0.5,
  from: new THREE.Vector3(),
  door: new THREE.Vector3(),
  seatPos: new THREE.Vector3(),
  fromYaw: 0,
  doorYaw: 0,
  seatState: 'drive',
  stateSet: false,
  opened: false,
};
const stolenEvent = { vehicle: null, from: null };
const enterEvent = { vehicle: null, seat: 0 };
const exitEvent = { vehicle: null, seat: 0 };
let driveByCooldown = 0;
let attackShown = false;

function hudModeFor(ctx) {
  return ctx === 'heli' || ctx === 'plane' ? 'aircraft' : ctx === 'boat' ? 'boat' : 'vehicle';
}

function isRide(v) {
  const c = v.def.class;
  return c === 'bike' || c === 'bicycle' || !!(v.def.flags && v.def.flags.ride);
}

/** enterVehicle(p, v, seat, opts) → true when seated */
export function enterVehicle(p, v, seat, opts) {
  if (!v || p.vehicle || !p.alive || p.state === 'dead' || p.state === 'busted') return false;
  if (v.wrecked || v.alive === false || typeof v.enter !== 'function') return false;
  const o = opts || {};
  if (v.locked && !o.force) {
    if (G.ui) G.ui.notify('この乗り物はロックされている', { type: 'bad', icon: 'lock' });
    if (G.audio) G.audio.play('ui_error');
    return false;
  }
  if (p.carrying && G.interaction && G.interaction.drop) G.interaction.drop();
  // leave whatever state we are in (ragdoll, climb, parachute, custom ...)
  if (p.state !== 'foot' && p.state !== 'swim') {
    if (!p._leaveStateFor('vehicle')) return false;
  }
  const wantSeat = seat === undefined || seat === null ? 0 : seat | 0;
  let from = null;
  if (wantSeat === 0 && !o.passenger && v.driver && v.driver !== p) {
    from = v.driver;
    if (v.ai && typeof v.ai.detach === 'function') {
      try {
        v.ai.detach();
      } catch (_) {
        /* AI already gone */
      }
      v.ai = null;
    }
    if (from.vehicle === v && typeof from.exitVehicle === 'function') from.exitVehicle({ eject: true });
    if (v.driver === from) v.exit(from, { eject: true });
    if (v.driver === from) from = null; // could not be removed: take a free seat instead
    else {
      // dragged out and shoved aside
      if (typeof from.flee === 'function') from.flee(p);
      if (typeof from.ragdoll === 'function' && from.alive !== false) {
        T.v1.set(from.pos.x - v.pos.x, 0, from.pos.z - v.pos.z);
        if (T.v1.lengthSq() < 1e-4) T.v1.set(1, 0, 0);
        T.v1.normalize().multiplyScalar(2.5);
        T.v1.y = 1.5;
        from.ragdoll({ impulse: T.v1, duration: 1.4 });
      }
    }
  }
  const instant = !!o.instant;
  // logical seat now; the walk-to-door is visual only
  const ch = p.character;
  if (ch) ch.group.updateMatrixWorld();
  T.v4.copy(ch ? ch.group.position : p.pos);
  if (!v.enter(p, wantSeat, { instant: true })) return false;
  p.vehicle = v;
  p.seat = v.seatOf(p);
  p.crouching = false;
  p.sprinting = false;
  p.aiming = false;
  S.shapeCrouch = false;
  if (S.collider) S.collider.setEnabled(false);
  S.platform = null;
  p.setState('vehicle');
  const ctx = p.seat === 0 ? v.inputContext || 'car' : 'passenger'; // riding along: look, drive-by, exit
  G.input.setContext(ctx);
  if (G.ui && G.ui.setHudMode) G.ui.setHudMode(hudModeFor(v.inputContext));
  if (G.cameraRig) G.cameraRig.setMode('vehicle');
  if (ch) anim.seatState = ch.state;
  anim.v = null;
  if (!instant && ch && ch.group.parent === v.model.group) startEnterAnim(p, v, T.v4);
  else if (p.seat === 0 && G.audio && !instant && !(v.def.flags && v.def.flags.silent)) G.audio.play('engine_start', { pos: v.pos, volume: 0.7 });
  enterEvent.vehicle = v;
  enterEvent.seat = p.seat;
  G.events.emit('player:enterVehicle', enterEvent);
  if (from && p.seat === 0) {
    stolenEvent.vehicle = v;
    stolenEvent.from = from;
    G.events.emit('vehicle:stolen', stolenEvent);
    emitStimulus('theft', v.pos, 30, 0.9, { target: from });
    if (G.police && G.police.reportCrime) G.police.reportCrime('carjack', v.pos, { severity: 1, victim: from, instigator: p });
  }
  updateAttackButton(p);
  return true;
}

function startEnterAnim(p, v, worldFrom) {
  const ch = p.character;
  const g = v.model.group;
  g.updateMatrixWorld();
  const seat = v.seats[p.seat] || v.seats[0];
  anim.v = v;
  anim.seat = p.seat;
  anim.t = 0;
  anim.opened = false;
  anim.stateSet = false;
  anim.from.copy(worldFrom);
  g.worldToLocal(anim.from);
  anim.from.y = Math.max(anim.from.y, 0);
  anim.seatPos.copy(seat.pos);
  const d = v.def.dims;
  const ride = isRide(v);
  const side = seat.pos.x > 0.05 ? 1 : -1;
  if (ride) anim.door.set(-0.62, 0, seat.pos.z);
  else anim.door.set(side * (d.width / 2 + 0.42), 0, seat.pos.z + 0.15);
  // standing on the ground next to the vehicle (feet at the vehicle's origin height)
  anim.door.y = 0;
  const dist = Math.hypot(anim.door.x - anim.from.x, anim.door.z - anim.from.z);
  anim.walk = dist < 0.25 ? 0 : clamp(dist / 4.6, 0.15, 0.85);
  anim.getIn = ride ? 0.38 : 0.55;
  anim.fromYaw = 0;
  anim.doorYaw = Math.atan2(anim.door.x - anim.from.x, anim.door.z - anim.from.z);
  if (anim.walk === 0) anim.doorYaw = Math.atan2(-side, 0);
  ch.group.position.copy(anim.from);
  ch.group.rotation.set(0, anim.doorYaw, 0);
  ch.setState(anim.walk > 0 ? (dist > 1.6 ? 'run' : 'walk') : 'idle', { fade: 0.08 });
  S.animState = '__enter';
}

/** per-frame visual of the entry animation (call from update while in a vehicle) */
export function enterAnimUpdate(p, dt) {
  const v = anim.v;
  if (!v) return;
  const ch = p.character;
  if (!ch || p.vehicle !== v || ch.group.parent !== v.model.group) {
    anim.v = null;
    return;
  }
  anim.t += dt;
  const t = anim.t;
  if (t < anim.walk) {
    const u = smooth(t / anim.walk);
    ch.group.position.lerpVectors(anim.from, anim.door, u);
    ch.group.rotation.set(0, anim.doorYaw, 0);
    return;
  }
  const k = (t - anim.walk) / anim.getIn;
  if (!anim.opened) {
    anim.opened = true;
    const seat = v.seats[anim.seat];
    if (seat && typeof v.openDoor === 'function' && !isRide(v)) v.openDoor(seat.door, 0.35);
    if (!isRide(v)) ch.playOneShot('openDoor', { duration: anim.getIn * 0.8 });
    ch.setState('idle', { fade: 0.08 });
  }
  if (k >= 0.35 && !anim.stateSet) {
    anim.stateSet = true;
    ch.setState(anim.seatState || 'drive', { fade: 0.18 });
  }
  if (k >= 1) {
    finishEnterAnim(p);
    return;
  }
  ch.group.position.lerpVectors(anim.door, anim.seatPos, smooth((k - 0.25) / 0.75));
  ch.group.position.y = anim.seatPos.y * smooth((k - 0.2) / 0.6);
  // face the cabin at the door, then turn into the seat (local yaw 0)
  const side = anim.door.x >= 0 ? 1 : -1;
  const inward = Math.atan2(-side, 0);
  const yaw = k < 0.3 ? anim.doorYaw + wrap(inward - anim.doorYaw) * smooth(k / 0.3) : inward + wrap(0 - inward) * smooth((k - 0.3) / 0.7);
  ch.group.rotation.set(0, yaw, 0);
}

/** snaps the character into the seat (end of the entry animation, or skipped by driving off) */
function finishEnterAnim(p) {
  const v = anim.v;
  const ch = p.character;
  anim.v = null;
  if (!v || !ch) return;
  if (!anim.stateSet) {
    anim.stateSet = true;
    ch.setState(anim.seatState || 'drive', { fade: 0.12 });
  }
  if (ch.group.parent === v.model.group) {
    ch.group.position.copy(anim.seatPos);
    ch.group.rotation.set(0, 0, 0);
  }
  S.animState = anim.seatState;
  if (p.seat === 0 && G.audio && !(v.def.flags && v.def.flags.silent)) G.audio.play('engine_start', { pos: v.pos, volume: 0.7 });
}

/** true while the entry animation runs (driving input is held back) */
export function entering() {
  return !!anim.v;
}

/** exitVehicle(p, opts) → true when the player left a vehicle */
export function exitVehicle(p, opts) {
  const v = p.vehicle;
  if (!v) return false;
  const o = opts || {};
  const seat = p.seat;
  const vel = v.velocity || T.v1.set(0, 0, 0);
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  knock.set(vel.x, vel.y, vel.z);
  const yaw = v.yaw || 0;
  const ch = p.character;
  // where the character sits right now (for the visual blend)
  if (ch) {
    ch.group.updateMatrixWorld();
    ch.group.getWorldPosition(S.exitFrom);
  } else S.exitFrom.copy(v.pos);
  anim.v = null;
  const air = v.inputContext === 'heli' || v.inputContext === 'plane';
  let agl = 0;
  if (air && G.world && G.world.groundAt) {
    const g = G.world.groundAt(v.pos.x, v.pos.z);
    agl = Number.isFinite(g) ? v.pos.y - g : 0;
  }
  const bail = !o.instant && (speed > 7 || o.eject) && !(air && agl > 4);
  let pt = null;
  if (v.seatOf(p) >= 0) pt = v.exit(p, { instant: !!o.instant, eject: !!(o.eject || bail) });
  p.vehicle = null;
  p.seat = -1;
  S.lastVehicle = v;
  S.exitGrace = 1.2;
  if (S.collider) S.collider.setEnabled(p.state !== 'dead');
  const x = pt ? pt.x : v.pos.x;
  const y = pt ? pt.y : v.pos.y + (v.height || 1.5);
  const z = pt ? pt.z : v.pos.z;
  p.pos.set(x, y, z);
  p.renderPos.copy(p.pos);
  p.yaw = yaw;
  p.velocity.set(0, 0, 0);
  S.vx = S.vy = S.vz = 0;
  S.speed = 0;
  S.airTime = 0;
  S.fallSpeed = 0;
  S.fallStartY = y;
  placeBody(p);
  if (ch) {
    if (ch.group.parent !== G.scene) G.scene.add(ch.group);
    ch.group.position.copy(p.pos);
    ch.group.quaternion.identity();
    ch.group.rotation.set(0, yaw, 0);
    ch.setParams({ turn: 0, lean: 0 });
    if (ch.setUpper) ch.setUpper(null);
    S.animState = '';
    setAnim('idle', o.instant ? 0 : 0.2);
  }
  S.exitBlend = o.instant || bail ? 0 : 0.42;
  if (p.state === 'vehicle') p.setState('foot');
  if (p.state !== 'dead' && p.state !== 'busted') G.input.setContext('foot');
  if (G.ui && G.ui.setHudMode) G.ui.setHudMode('foot');
  if (G.cameraRig && G.cameraRig.mode === 'vehicle') G.cameraRig.setMode('follow');
  else if (G.cameraRig && G.cameraRig.mode === 'first' && G.cameraRig.blendTo) G.cameraRig.blendTo('first');
  if (!o.instant && G.audio) G.audio.play('door_close', { pos: p.pos, volume: 0.5 });
  updateAttackButton(p);
  exitEvent.vehicle = v;
  exitEvent.seat = seat;
  G.events.emit('player:exitVehicle', exitEvent);
  if (air && agl > 4 && !o.instant) {
    // stepping out of an aircraft: free fall with its velocity
    S.vx = vel.x;
    S.vz = vel.z;
    S.vy = Math.min(vel.y, 2);
    p.grounded = false;
    S.airTime = 0.3;
    S.fallStartY = p.pos.y;
  } else if (bail && p.state === 'foot') {
    if (speed > 9) {
      const dmg = (speed - 9) * 1.7;
      if (G.combat) G.combat.dealDamage(p, dmg, { type: 'fall', source: v });
      else p.takeDamage(dmg, { type: 'fall', source: v });
    }
    if (p.alive && p.state === 'foot') {
      // tumble out sideways
      const side = T.v2.set(-Math.cos(yaw), 0, Math.sin(yaw));
      T.v3.set(x - v.pos.x, 0, z - v.pos.z);
      if (T.v3.dot(side) < 0) side.multiplyScalar(-1);
      knock.multiplyScalar(0.82).addScaledVector(side, 3);
      knock.y = Math.max(knock.y, 0) + 2.2;
      p.ragdoll({ impulse: knock, duration: 1.4 + Math.min(1.5, speed / 18) });
    }
  }
  return true;
}

/** visual blend from the seat to the standing spot after getting out (call from update) */
export function exitBlendUpdate(p, dt) {
  if (S.exitBlend <= 0) return;
  S.exitBlend -= dt;
  const ch = p.character;
  if (!ch || p.state !== 'foot') {
    S.exitBlend = 0;
    return;
  }
  const k = smooth(S.exitBlend / 0.42);
  ch.group.position.x += (S.exitFrom.x - p.renderPos.x) * k;
  ch.group.position.y += (S.exitFrom.y - p.renderPos.y) * k;
  ch.group.position.z += (S.exitFrom.z - p.renderPos.z) * k;
}

/** shows the drive-by attack button while seated with a gun (cars, bikes, boats) */
export function updateAttackButton(p) {
  const v = p.vehicle;
  const def = currentWeaponDef();
  const ctx = v ? v.inputContext : null;
  const want = !!v && (ctx === 'car' || ctx === 'bike' || ctx === 'boat') && def && def.type !== 'melee' && def.type !== 'thrown' && def.id !== 'fist';
  if (want === attackShown) return;
  attackShown = want;
  if (want) G.input.setActionLabel('attack', { visible: true, label: '撃つ', icon: 'aim' });
  else G.input.setActionLabel('attack', null);
}

/** fixed tick in the 'vehicle' state */
export function vehicleTick(p, dt) {
  const v = p.vehicle;
  if (!v || !v.body || v.alive === false || v.seatOf(p) < 0) {
    if (v) exitVehicle(p, { instant: true });
    else p.setState('foot');
    return;
  }
  p.pos.copy(v.pos);
  p.yaw = v.yaw;
  p.velocity.copy(v.velocity);
  p.grounded = !!v.grounded;
  T.r.x = v.pos.x;
  T.r.y = v.pos.y + S.centerY + 0.5;
  T.r.z = v.pos.z;
  p.body.setNextKinematicTranslation(T.r);
  const input = G.input;
  if (driveByCooldown > 0) driveByCooldown -= dt;
  if (S.driveBy > 0) {
    S.driveBy -= dt;
    if (S.driveBy <= 0) {
      p.aiming = false;
      if (p.character && p.character.setUpper) p.character.setUpper(null);
    }
  }
  // impatient driver: any pedal / steering input skips the rest of the get-in animation
  if (anim.v && p.seat === 0 && p.controlEnabled && (Math.abs(input.throttle) > 0.1 || input.brake > 0.1 || Math.abs(input.steer) > 0.3)) finishEnterAnim(p);
  const can = p.controlEnabled && !anim.v;
  if (p.seat === 0) {
    if (!can) v.setControls(ZERO);
    else {
      controls.throttle = input.throttle;
      controls.brake = input.brake;
      controls.steer = input.steer;
      controls.handbrake = input.btn('handbrake').down;
      controls.boost = input.btn('sprint').down || input.btn('special2').down ? 1 : 0;
      controls.pitch = input.pitch;
      controls.roll = input.roll;
      controls.yaw = input.yaw;
      controls.lift = input.lift;
      v.setControls(controls);
      const horn = input.btn('horn');
      const hasSiren = !!(v.def.flags && v.def.flags.siren && v.siren);
      // special1 belongs to the class controller on some vehicles (police helicopter: searchlight,
      // jet: landing gear …) — there the horn button works the siren instead
      const ownsS1 = !!(v.controller && v.controller.ownsSpecial1);
      if (hasSiren && ownsS1) {
        if (horn.pressed) v.siren(!v.sirenOn);
      } else if (horn.pressed) {
        v.horn(true);
        emitStimulus('honk', v.pos, 25, 0.5);
      } else if (horn.released) v.horn(false);
      if (input.btn('lights').pressed && v.setLights) v.setLights(v.lightsMode === 'on' ? 'off' : 'on');
      if (hasSiren && !ownsS1 && input.btn('special1').pressed) v.siren(!v.sirenOn);
      if (p.character && v.inputContext !== 'bike') p.character.setParams({ turn: input.steer });
    }
  }
  if (!p.controlEnabled) return;
  // weapons on board (the tank / aircraft use their own attack buttons)
  const ctx = v.inputContext;
  if (ctx === 'car' || ctx === 'bike' || ctx === 'boat') {
    if (input.btn('weaponNext').pressed && G.inventory && G.inventory.next) G.inventory.next();
    if (input.btn('weaponPrev').pressed && G.inventory && G.inventory.prev) G.inventory.prev();
    updateAttackButton(p);
    const def = currentWeaponDef();
    const b = input.btn('attack');
    if (attackShown && (b.pressed || (def.auto && b.down)) && driveByCooldown <= 0 && !anim.v) driveBy(p, v, def);
  }
  if (input.btn('enterExit').pressed) exitVehicle(p);
}

function driveBy(p, v, def) {
  driveByCooldown = 1 / Math.max(0.3, def.rate || 2);
  const inv = G.inventory;
  if (def.ammo > 0 && inv && typeof inv.useAmmo === 'function' && !inv.useAmmo(def.id, 1)) {
    if (G.audio) G.audio.play('empty', { pos: v.pos });
    return;
  }
  const ch = p.character;
  // origin: the shooting hand (or above the seat)
  if (ch && ch.bone) {
    ch.group.updateMatrixWorld();
    ch.bone('head').getWorldPosition(T.v1);
    T.v1.y += 0.05;
  } else T.v1.set(v.pos.x, v.pos.y + 1.4, v.pos.z);
  const rig = G.cameraRig;
  if (rig) rig.getForward(T.v2);
  else T.v2.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
  // a soft lock: the living target closest to the view ray
  p.aiming = true;
  const tgt = G.combat && G.combat.lockOnTarget ? G.combat.lockOnTarget(p, { range: Math.min(def.range || 60, 50), angle: 0.32 }) : null;
  if (tgt && tgt.pos) T.v2.set(tgt.pos.x - T.v1.x, tgt.pos.y + (tgt.height || 1.6) * 0.6 - T.v1.y, tgt.pos.z - T.v1.z).normalize();
  // push the origin out of the cabin towards the shot
  T.v1.addScaledVector(T.v2, 0.9);
  S.driveBy = 1.6;
  if (ch && ch.setUpper) {
    ch.setUpper(def.aim === 'aim2h' ? 'aim2h' : 'aim1h', 1);
    const aimYaw = wrap(Math.atan2(T.v2.x, T.v2.z) - v.yaw);
    ch.setParams({ aimYaw: clamp(aimYaw, -2.2, 2.2), aimPitch: -Math.asin(clamp(T.v2.y, -1, 1)) });
  }
  if (G.combat && G.combat.fire) G.combat.fire(p, def.id, T.v1, T.v2, { spread: (def.spread || 0.01) * 2.2 });
  if (rig && rig.kick) rig.kick(Math.min(0.05, (def.damage || 10) * 0.0007));
}
