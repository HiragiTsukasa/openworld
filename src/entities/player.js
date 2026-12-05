// MUGEN CITY — player controller (G.player, ARCHITECTURE §14).
//
// FOUNDATION SLICE — owned by the `player` module later (keep the API). The system object is
// the player ENTITY (type 'player'). On foot: Rapier KinematicCharacterController capsule,
// camera-relative walk / run / sprint, jump, crouch, slopes / steps, falling, simple swimming.
// Vehicles: enter / exit with seats, driving by forwarding G.input to `vehicle.setControls`.
// Health / armor / damage / death / respawn, teleport, emotes → stimulus.
//
// Conventions:
// * `pos` is the FEET position (ground level). While in a vehicle `pos` follows the vehicle.
// * `G.input` context is switched only on transitions (enter / exit / death), never per frame.
// * The visual position is interpolated between fixed ticks: cameras should follow
//   `character.group.position` (or the vehicle's `model.group.position`), not `pos`.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';

const RADIUS = 0.3;
const HEIGHT = 1.75;
const HALF = HEIGHT / 2; // capsule centre above the feet
const SKIN = 0.02; // character controller gap
const WALK = 2.0;
const RUN = 5.4;
const SPRINT = 8.3;
const CROUCH = 1.7;
const SWIM = 2.6;
const JUMP_HEIGHT = 1.15;
const GRAVITY = CONFIG.GRAVITY;
const RESPAWN_SEC = 4.5;

const _move = { x: 0, y: 0, z: 0 };
const _t = { x: 0, y: 0, z: 0 };
const _out = { x: 0, y: 0, z: 0 };
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _prev = new THREE.Vector3();
const _near = [];
const DOWN = { x: 0, y: -1, z: 0 };
const stateEvent = { state: 'foot', prev: 'foot' };
const stimulus = { kind: '', pos: null, radius: 0, intensity: 0, source: null };

let controller = null;
let collider = null;
let moveGroups = 0;
let ragdollGroups = 0;
let vy = 0;
// commanded horizontal velocity (kept separately from the measured `velocity`, so a blocked tick
// of the character controller does not cost the player its speed)
let wishX = 0;
let wishZ = 0;
let airTime = 0;
let fallSpeed = 0;
let stateTimer = 0;
let exitGrace = 0;
let lastVehicle = null;
let flash = 0;
let districtTimer = 0;
let district = null;
let saved = null;
let deferLoad = false;
/** last position where the player stood on something (on foot, grounded) or swam: what saves keep */
const lastSafe = { x: 0, y: 0, z: 0, yaw: 0, valid: false };
/** seconds without fall damage after a teleport / load (colliders may still be settling) */
let fallGrace = 0;
const SWIM_DEPTH = 1.38; // feet below the water surface while swimming
const LIMIT = CONFIG.WORLD_LIMIT;
let animState = 'idle';
let emoteTimer = 0;
const knock = new THREE.Vector3();

function angleTo(current, target, maxStep) {
  let d = target - current;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  if (d > maxStep) d = maxStep;
  else if (d < -maxStep) d = -maxStep;
  return current + d;
}

/** standing height at (x, z): the water surface (swimming depth) over deep water, else the ground */
function spawnHeight(x, z, fromY) {
  const g = groundHeight(x, z, fromY);
  const world = G.world;
  const wl = world && world.waterLevelAt ? world.waterLevelAt(x, z) : -Infinity;
  return Number.isFinite(wl) && wl - g > 1.3 ? wl - SWIM_DEPTH : g;
}

function groundHeight(x, z, fromY) {
  const world = G.world;
  if (world && world.groundAt) {
    const y = world.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  _v.set(x, (Number.isFinite(fromY) ? fromY : 0) + 80, z);
  const hit = G.physics.raycast(_v, DOWN, 2000, { groups: G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC });
  return hit ? hit.point.y : 0;
}

export const player = registerSystem({
  name: 'player',
  order: 64,

  // ---- entity fields ---------------------------------------------------------------------------
  type: 'player',
  /** display name (the system / entity `name` must stay 'player') */
  displayName: 'プレイヤー',
  faction: 'civilian',
  /** feet position (live) */
  pos: new THREE.Vector3(),
  yaw: 0,
  velocity: new THREE.Vector3(),
  radius: 0.5,
  height: HEIGHT,
  alive: true,
  health: 100,
  maxHealth: 100,
  armor: 0,
  /** 0..1 */
  stamina: 1,
  /** 0..1 */
  oxygen: 1,
  /** 'foot'|'vehicle'|'swim'|'climb'|'ragdoll'|'dead'|'busted'|'parachute'|'glide'|'jetpack'|'grapple'|'cutscene' */
  state: 'foot',
  /** createCharacter() instance */
  character: null,
  vehicle: null,
  seat: -1,
  grounded: true,
  aiming: false,
  crouching: false,
  sprinting: false,
  carrying: null,
  invincible: false,
  controlEnabled: true,
  abilities: { superJump: false, superSpeed: false, explosivePunch: false, noFallDamage: false, infiniteStamina: false },
  scale: 1,
  /** Rapier kinematic body of the capsule */
  body: null,
  /** interpolated render position of the feet (valid on foot) */
  renderPos: new THREE.Vector3(),

  // ---- API ---------------------------------------------------------------------------------------

  /**
   * teleport(x, y, z, yaw?) — moves the player (leaving any vehicle) and loads the surroundings.
   * A non-finite `y` snaps to the ground, or to swimming depth over deep water. x / z are clamped
   * to the world limit (`CONFIG.WORLD_LIMIT`); non-finite x / z go to the spawn point.
   */
  teleport(x, y, z, yaw) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      const sp = this._spawnPoint();
      x = sp.x;
      z = sp.z;
      y = sp.y;
    }
    x = x > LIMIT ? LIMIT : x < -LIMIT ? -LIMIT : x;
    z = z > LIMIT ? LIMIT : z < -LIMIT ? -LIMIT : z;
    if (Math.abs(y) > 1e4) y = NaN;
    if (this.vehicle) this.exitVehicle({ instant: true });
    try {
      const chunks = G.chunks;
      // during the production boot the world streams behind the loading screen (main.js)
      if (deferLoad && chunks && chunks.preload) chunks.preload(x, z);
      else if (chunks && chunks.ensureLoadedAround) chunks.ensureLoadedAround(x, z);
    } catch (err) {
      reportError(err, 'player', 'teleport.chunks');
    }
    if (!Number.isFinite(y)) y = spawnHeight(x, z, this.pos.y);
    this.pos.set(x, y, z);
    fallGrace = 2;
    this.renderPos.copy(this.pos);
    _prev.copy(this.pos);
    this.velocity.set(0, 0, 0);
    vy = 0;
    wishX = wishZ = 0;
    airTime = 0;
    fallSpeed = 0;
    if (Number.isFinite(yaw)) this.yaw = yaw;
    if (this.body) {
      _t.x = x;
      _t.y = y + HALF + SKIN;
      _t.z = z;
      this.body.setTranslation(_t, true);
      this.body.setNextKinematicTranslation(_t);
    }
    if (this.character) {
      this.character.group.position.copy(this.pos);
      this.character.group.rotation.y = this.yaw;
    }
    if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
  },

  /** setControlEnabled(b) — false freezes player input (cutscenes, menus keep their own context). */
  setControlEnabled(b) {
    this.controlEnabled = !!b;
    if (!b && this.vehicle && this.seat === 0) this.vehicle.clearControls();
  },

  /**
   * enterVehicle(vehicle, seat=0, {instant, force, passenger}) → true when seated. A driver in
   * seat 0 is pulled out (carjack → `vehicle:stolen {vehicle, from}`) unless `passenger` is set;
   * other occupied seats fall back to the next free seat. Switches input context, HUD mode and
   * camera.
   */
  enterVehicle(v, seat, opts) {
    if (!v || this.vehicle || this.state === 'dead' || this.state === 'busted') return false;
    if (v.wrecked || v.alive === false) return false;
    const o = opts || {};
    if (v.locked && !o.force) {
      if (G.ui) G.ui.notify('この乗り物はロックされている', { type: 'bad', icon: 'lock' });
      if (G.audio) G.audio.play('ui_error');
      return false;
    }
    if (this.state === 'ragdoll') this._endRagdoll(true);
    const wantSeat = seat === undefined || seat === null ? 0 : seat;
    // carjacking: someone else in the driver seat is pulled out (unless asked for a passenger seat)
    let from = null;
    if (wantSeat === 0 && !o.passenger && v.driver && v.driver !== this) {
      from = v.driver;
      if (from.vehicle === v && typeof from.exitVehicle === 'function') from.exitVehicle({ eject: true });
      if (v.driver === from) v.exit(from, { eject: true });
      if (v.driver === from) from = null; // could not be removed: take a free seat instead
      else if (typeof from.flee === 'function') from.flee(this);
    }
    if (!v.enter(this, wantSeat, o)) return false;
    this.vehicle = v;
    this.seat = v.seatOf(this);
    this.crouching = false;
    this.sprinting = false;
    this.aiming = false;
    if (collider) collider.setEnabled(false);
    this._setState('vehicle');
    G.input.setContext(this.seat === 0 ? v.inputContext : 'car');
    const ctx = v.inputContext;
    if (G.ui) G.ui.setHudMode(ctx === 'heli' || ctx === 'plane' ? 'aircraft' : ctx === 'boat' ? 'boat' : 'vehicle');
    if (G.cameraRig) G.cameraRig.setMode('vehicle');
    if (!o.instant && G.audio) G.audio.play('door_close', { pos: v.pos });
    G.events.emit('player:enterVehicle', { vehicle: v, seat: this.seat });
    if (from && this.seat === 0) G.events.emit('vehicle:stolen', { vehicle: v, from });
    return true;
  },

  /**
   * exitVehicle({instant, eject}) → true when the player left a vehicle. Bailing out at speed
   * knocks the player down.
   */
  exitVehicle(opts) {
    const v = this.vehicle;
    if (!v) return false;
    const o = opts || {};
    const seat = this.seat;
    const speed = Math.abs(v.speed);
    knock.copy(v.velocity);
    const yaw = v.yaw;
    const p = v.exit(this, o);
    this.vehicle = null;
    this.seat = -1;
    lastVehicle = v;
    exitGrace = 1.2;
    if (collider) collider.setEnabled(true);
    const x = p ? p.x : v.pos.x;
    const y = p ? p.y : v.pos.y + v.height;
    const z = p ? p.z : v.pos.z;
    this.pos.set(x, y, z);
    this.renderPos.copy(this.pos);
    _prev.copy(this.pos);
    this.yaw = yaw;
    vy = 0;
    wishX = wishZ = 0;
    this.velocity.set(0, 0, 0);
    _t.x = x;
    _t.y = y + HALF + SKIN;
    _t.z = z;
    this.body.setTranslation(_t, true);
    this.body.setNextKinematicTranslation(_t);
    if (this.character) {
      this.character.group.position.copy(this.pos);
      this.character.group.rotation.set(0, yaw, 0);
      this.character.setParams({ turn: 0, lean: 0 });
      this.character.setState('idle', { fade: o.instant ? 0 : 0.2 });
    }
    animState = 'idle';
    if (this.state === 'vehicle') this._setState('foot');
    if (this.state !== 'dead') G.input.setContext('foot');
    if (G.ui) G.ui.setHudMode('foot');
    if (G.cameraRig) G.cameraRig.setMode('follow');
    if (!o.instant && G.audio) G.audio.play('door_open', { pos: this.pos });
    G.events.emit('player:exitVehicle', { vehicle: v, seat });
    if (!o.instant && this.state === 'foot' && (speed > 9 || o.eject)) {
      if (speed > 9) this.takeDamage((speed - 9) * 2.2, { type: 'fall', source: v });
      if (this.state === 'foot') this.ragdoll({ impulse: knock.multiplyScalar(0.7), duration: 1.6 });
    }
    return true;
  },

  /** ragdoll({impulse (Vector3, velocity change in m/s), duration}) — knocks the player down. */
  ragdoll(opts) {
    if (this.state === 'dead' || this.state === 'busted') return;
    if (this.vehicle) this.exitVehicle({ instant: true });
    const o = opts || {};
    if (o.impulse) knock.set(o.impulse.x || 0, o.impulse.y || 0, o.impulse.z || 0);
    else knock.set(0, 0, 0);
    vy = Math.max(2.5, knock.y);
    stateTimer = o.duration > 0 ? o.duration : 2;
    this.crouching = false;
    this.aiming = false;
    if (collider) collider.setCollisionGroups(ragdollGroups);
    if (this.state !== 'ragdoll') this._setState('ragdoll');
    if (this.character) this.character.setState('die', { fade: 0.1 });
    animState = 'die';
  },

  /** heal(n) — restores health (clamped to maxHealth). */
  heal(n) {
    if (this.state === 'dead' || !(n > 0)) return;
    this.health = Math.min(this.maxHealth, this.health + n);
  },

  /** addArmor(n) — adds armor (max 100). */
  addArmor(n) {
    if (!(n > 0)) return;
    this.armor = Math.min(100, this.armor + n);
  },

  /**
   * takeDamage(n, info) → damage dealt to health. Armor absorbs 70 % of non-fall / drown
   * damage. Use `G.combat.dealDamage(G.player, n, info)` so the `damage` event is emitted.
   */
  takeDamage(n, info) {
    if (!(n > 0) || this.invincible || this.state === 'dead' || this.state === 'cutscene') return 0;
    let dmg = n;
    const type = info && info.type;
    if (this.armor > 0 && type !== 'fall' && type !== 'drown') {
      const absorbed = Math.min(this.armor, dmg * 0.7);
      this.armor -= absorbed;
      dmg -= absorbed;
    }
    dmg = Math.min(dmg, this.health);
    this.health -= dmg;
    flash = Math.min(1, flash + 0.35 + dmg / 60);
    G.input.vibrate(30);
    if (this.health <= 0.001) {
      this.health = 0;
      this._die(info || null);
    } else if (this.character && this.state === 'foot' && dmg > 4) this.character.playOneShot('hit');
    return dmg;
  },

  /** kill(info) — immediate death (ignores invincibility). */
  kill(info) {
    if (this.state === 'dead') return;
    this.health = 0;
    this._die(info || null);
  },

  /**
   * respawn(pos?) — revives the player at `pos` {x, y, z, yaw}, else at the nearest hospital,
   * else at the world spawn point. Emits `player:respawn {pos}`.
   */
  respawn(pos) {
    let p = pos || null;
    const world = G.world;
    if (!p && world && world.nearestPoi) {
      const poi = world.nearestPoi(this.pos.x, this.pos.z, this.state === 'busted' ? 'police_station' : 'hospital');
      if (poi) p = { x: poi.x, y: poi.y, z: poi.z, yaw: poi.yaw };
    }
    if (!p) p = this._spawnPoint();
    this.health = this.maxHealth;
    this.armor = 0;
    this.stamina = 1;
    this.oxygen = 1;
    this.alive = true;
    if (collider) collider.setCollisionGroups(moveGroups);
    this._setState('foot');
    this.teleport(p.x, p.y, p.z, p.yaw);
    if (this.character) this.character.setState('idle', { fade: 0 });
    animState = 'idle';
    G.input.setContext('foot');
    if (G.ui) G.ui.setHudMode('foot');
    if (G.cameraRig) G.cameraRig.setMode('follow');
    G.events.emit('player:respawn', { pos: this.pos });
  },

  /** bust() — arrested: 「逮捕」 banner, respawn at the nearest police station. */
  bust() {
    if (this.state === 'dead' || this.state === 'busted') return;
    if (this.vehicle) this.exitVehicle({ instant: true });
    this._setState('busted');
    stateTimer = RESPAWN_SEC;
    if (this.character) this.character.setState('handsUp');
    animState = 'handsUp';
    if (G.ui) G.ui.banner('逮捕', '警察署に連行された', { style: 'busted', duration: RESPAWN_SEC });
    G.events.emit('player:busted', {});
  },

  /**
   * emote(name) — wave | cheer | point | dance1 | dance2 | dance3 | talk | phone ... Emits a
   * `stimulus` ('dance' for dances, 'emote' otherwise) so the world can react.
   */
  emote(name) {
    if (this.state !== 'foot' || !this.character) return false;
    const n = name || 'wave';
    const dance = /^dance/.test(n);
    if (dance || n === 'talk' || n === 'phone' || n === 'smoke') {
      this.character.setState(n);
      animState = n;
      emoteTimer = dance ? 5 : 3;
    } else {
      this.character.playOneShot(n);
    }
    stimulus.kind = dance ? 'dance' : 'emote';
    stimulus.pos = this.pos;
    stimulus.radius = 16;
    stimulus.intensity = dance ? 0.6 : 0.35;
    stimulus.source = this;
    stimulus.emote = n;
    G.events.emit('stimulus', stimulus);
    return true;
  },

  /** setInvincible(b) */
  setInvincible(b) {
    this.invincible = !!b;
  },

  /** nearestVehicle(maxDist=3.2) → closest vehicle the player could enter right now, or null. */
  nearestVehicle(maxDist = 3.2) {
    if (!G.vehicles) return null;
    G.entities.query(this.pos, maxDist, 'vehicle', _near);
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < _near.length; i++) {
      const v = _near[i];
      if (v.wrecked || !v.seatsFree || v.seatsFree() === 0) continue;
      const d = v.pos.distanceToSquared(this.pos);
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    _near.length = 0;
    return best;
  },

  // ---- internals -----------------------------------------------------------------------------

  _setState(state) {
    if (state === this.state) return;
    stateEvent.prev = this.state;
    stateEvent.state = state;
    this.state = state;
    G.events.emit('player:state', stateEvent);
  },

  _spawnPoint() {
    const world = G.world;
    if (world && world.spawnPoint && Number.isFinite(world.spawnPoint.x)) return world.spawnPoint;
    return { x: 0, y: NaN, z: -2, yaw: 0 };
  },

  _die(info) {
    if (this.state === 'dead') return;
    if (this.vehicle) this.exitVehicle({ instant: true });
    this.alive = false;
    stateTimer = RESPAWN_SEC;
    this.crouching = false;
    this.aiming = false;
    if (this.state !== 'ragdoll') knock.set(0, 0, 0);
    if (collider) collider.setCollisionGroups(ragdollGroups);
    this._setState('dead');
    if (this.character) this.character.setState('die', { fade: 0.08 });
    animState = 'die';
    if (G.ui) G.ui.banner('ダウン', '病院へ搬送中…', { style: 'down', duration: RESPAWN_SEC });
    if (G.cameraRig && G.cameraRig.mode !== 'follow') G.cameraRig.setMode('follow');
    G.events.emit('player:died', { info });
    G.events.emit('death', { entity: this, info });
  },

  _endRagdoll(silent) {
    wishX = wishZ = 0;
    if (collider) collider.setCollisionGroups(moveGroups);
    this._setState('foot');
    if (this.character) {
      this.character.setState('idle', { fade: 0.15 });
      if (!silent) this.character.playOneShot('getUp');
    }
    animState = 'idle';
  },

  /** moves the capsule by a velocity for one tick, returns nothing; updates pos / grounded */
  _sweep(vx, vyy, vz, dt) {
    const body = this.body;
    const cur = body.translation(_t);
    _move.x = vx * dt;
    _move.y = vyy * dt;
    _move.z = vz * dt;
    controller.computeColliderMovement(collider, _move, G.physics.RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, collider.collisionGroups());
    const m = controller.computedMovement(_out);
    const wasGrounded = this.grounded;
    this.grounded = controller.computedGrounded();
    let nx = cur.x + m.x;
    let ny = cur.y + m.y;
    let nz = cur.z + m.z;
    // world boundary: the capsule is held at the limit (vehicles: G.physics.keepInWorld)
    if (nx > LIMIT) nx = LIMIT;
    else if (nx < -LIMIT) nx = -LIMIT;
    if (nz > LIMIT) nz = LIMIT;
    else if (nz < -LIMIT) nz = -LIMIT;
    // analytic ground as a safety net: before chunk colliders exist, or after falling through
    const world = G.world;
    if (world && world.groundAt) {
      const gy = world.groundAt(nx, nz);
      if (Number.isFinite(gy)) {
        const feet = ny - HALF - SKIN;
        const ready = !(G.chunks && G.chunks.isReady) || G.chunks.isReady(nx, nz);
        if ((!ready && feet < gy) || feet < gy - 2.5) {
          ny = gy + HALF + SKIN;
          this.grounded = true;
        }
      }
    } else if (ny < -300) {
      const sp = this._spawnPoint();
      this.teleport(sp.x, sp.y, sp.z, sp.yaw);
      return wasGrounded;
    }
    this.velocity.set((nx - cur.x) / dt, (ny - cur.y) / dt, (nz - cur.z) / dt);
    // bumped the head / blocked upwards
    if (vyy > 0 && m.y < _move.y * 0.5) vy = Math.min(vy, 0);
    _t.x = nx;
    _t.y = ny;
    _t.z = nz;
    body.setNextKinematicTranslation(_t);
    this.pos.set(nx, ny - HALF - SKIN, nz);
    return wasGrounded;
  },

  _tickFoot(dt) {
    const input = G.input;
    const can = this.controlEnabled;
    const mx = can ? input.move.x : 0;
    const my = can ? input.move.y : 0;
    let mag = Math.sqrt(mx * mx + my * my);
    if (mag > 1) mag = 1;
    const camYaw = G.cameraRig ? G.cameraRig.yaw : this.yaw;
    const fx = Math.sin(camYaw);
    const fz = Math.cos(camYaw);
    let dx = fx * my - fz * mx;
    let dz = fz * my + fx * mx;
    const dl = Math.sqrt(dx * dx + dz * dz);
    if (dl > 1e-5) {
      dx /= dl;
      dz /= dl;
    }

    // ---- water ----------------------------------------------------------------------------------
    const world = G.world;
    const wl = world && world.waterLevelAt ? world.waterLevelAt(this.pos.x, this.pos.z) : -Infinity;
    const depth = wl - this.pos.y;
    const swimming = this.state === 'swim' ? depth > 1.0 : depth > 1.3;

    let speed;
    if (swimming) {
      if (this.state !== 'swim') {
        this._setState('swim');
        this.crouching = false;
        if (G.audio) G.audio.play('splash', { pos: this.pos });
      }
      speed = SWIM * mag * (can && input.btn('sprint').down ? 1.5 : 1);
      vy = Math.max(-3, Math.min(3, (wl - 1.38 - this.pos.y) * 4));
      this.sprinting = false;
      this.oxygen = 1;
    } else {
      if (this.state === 'swim') this._setState('foot');
      if (can && input.btn('crouch').pressed && this.grounded) this.crouching = !this.crouching;
      this.aiming = can && input.btn('aim').down;
      const wantSprint = can && input.btn('sprint').down && mag > 0.5 && !this.crouching && !this.aiming;
      this.sprinting = wantSprint && this.stamina > 0.03;
      if (this.sprinting && !this.abilities.infiniteStamina) this.stamina = Math.max(0, this.stamina - dt / 10);
      else if (!wantSprint) this.stamina = Math.min(1, this.stamina + dt / 5);
      if (this.crouching) speed = CROUCH * mag;
      else if (this.sprinting) speed = SPRINT;
      else if (this.aiming) speed = WALK * 1.2 * mag;
      else speed = mag < 0.5 ? (mag / 0.5) * WALK * 1.25 : WALK * 1.25 + ((mag - 0.5) / 0.5) * (RUN - WALK * 1.25);
      if (this.abilities.superSpeed) speed *= 2.4;
      if (this.grounded) {
        // no downward push on the ground: Rapier's controller occasionally blocks a whole tick
        // when pressed into the floor; snap-to-ground keeps contact on slopes and steps
        if (vy < 0) vy = 0;
        if (can && input.btn('jump').pressed) {
          vy = Math.sqrt(2 * -GRAVITY * JUMP_HEIGHT) * (this.abilities.superJump ? 2.8 : 1);
          this.crouching = false;
          this.grounded = false;
          airTime = 0.2;
          if (G.audio) G.audio.play('jump', { pos: this.pos });
        }
      } else {
        vy += GRAVITY * dt;
        if (vy < -60) vy = -60;
      }
    }

    // ---- horizontal velocity (snappy on the ground, floaty in the air) -----------------------------
    const accel = (this.grounded || swimming ? 45 : 10) * dt;
    const tvx = dx * speed;
    const tvz = dz * speed;
    let hvx = wishX;
    let hvz = wishZ;
    const ex = tvx - hvx;
    const ez = tvz - hvz;
    const el = Math.sqrt(ex * ex + ez * ez);
    if (el <= accel || el < 1e-6) {
      hvx = tvx;
      hvz = tvz;
    } else {
      hvx += (ex / el) * accel;
      hvz += (ez / el) * accel;
    }

    wishX = hvx;
    wishZ = hvz;
    if (!this.grounded && vy < fallSpeed) fallSpeed = vy;
    const wasGrounded = this._sweep(hvx, vy, hvz, dt);

    // ---- landing ----------------------------------------------------------------------------------
    if (this.grounded) {
      if (!wasGrounded && airTime > 0.25) {
        const impact = -fallSpeed;
        if (impact > 17 && !this.abilities.noFallDamage && !swimming && fallGrace <= 0) this.takeDamage((impact - 17) * 7, { type: 'fall' });
        if (this.state === 'foot' && this.character && impact > 7) this.character.playOneShot('land');
        if (G.audio) G.audio.play('land', { pos: this.pos });
      }
      airTime = 0;
      fallSpeed = 0;
    } else airTime += dt;

    // ---- facing -----------------------------------------------------------------------------------
    if (this.aiming) this.yaw = angleTo(this.yaw, camYaw, 14 * dt);
    else if (mag > 0.05) this.yaw = angleTo(this.yaw, Math.atan2(dx, dz), (this.grounded ? 11 : 5) * dt);

    // ---- buttons ----------------------------------------------------------------------------------
    if (can && input.btn('enterExit').pressed && this.state !== 'swim') {
      const v = this.nearestVehicle();
      if (v) this.enterVehicle(v);
    }
    if (can && input.btn('emote').pressed) this.emote('wave');

    // ---- run over by a vehicle ---------------------------------------------------------------------
    if (G.vehicles && this.state === 'foot') this._checkVehicleHit(dt);
  },

  _checkVehicleHit(dt) {
    G.entities.query(this.pos, 3, 'vehicle', _near);
    for (let i = 0; i < _near.length; i++) {
      const v = _near[i];
      if (!v.def || !v.quat) continue;
      if (v === lastVehicle && exitGrace > 0) continue;
      const sp = v.velocity.length();
      if (sp < 3.5) continue;
      const d = v.def.dims;
      _v.copy(this.pos).sub(v.pos).applyQuaternion(_q.copy(v.quat).invert());
      if (_v.y < -0.6 || _v.y > d.height + 0.2) continue;
      const reach = sp * dt * 2 + 0.4;
      if (Math.abs(_v.x) > d.width / 2 + 0.4 || Math.abs(_v.z) > d.length / 2 + reach) continue;
      // moving towards the player?
      const tx = this.pos.x - v.pos.x;
      const tz = this.pos.z - v.pos.z;
      if (v.velocity.x * tx + v.velocity.z * tz <= 0) continue;
      const dmg = (sp - 3) * 4.2;
      const info = { type: 'collision', source: v, instigator: v.driver || null, dir: v.velocity, impulse: sp * 80 };
      if (G.combat) G.combat.dealDamage(this, dmg, info);
      else this.takeDamage(dmg, info);
      if (this.state === 'foot') {
        knock.copy(v.velocity).multiplyScalar(0.75);
        knock.y = 3 + sp * 0.12;
        this.ragdoll({ impulse: knock, duration: 1.8 });
      }
      if (G.audio) G.audio.play('hit_body', { pos: this.pos });
      break;
    }
    _near.length = 0;
  },

  _tickRagdoll(dt) {
    // knocked down: slide with the knock velocity, then get up (or stay down when dead)
    vy += GRAVITY * dt;
    if (this.grounded && vy < 0) vy = 0;
    const drag = Math.max(0, 1 - (this.grounded ? 4 : 0.4) * dt);
    knock.x *= drag;
    knock.z *= drag;
    this._sweep(knock.x, vy, knock.z, dt);
    if (this.state === 'ragdoll') {
      stateTimer -= dt;
      if (stateTimer <= 0 && this.grounded) this._endRagdoll(false);
    }
  },

  _tickVehicle() {
    const v = this.vehicle;
    if (!v || !v.body || v.alive === false) {
      this.exitVehicle({ instant: true });
      return;
    }
    this.pos.copy(v.pos);
    this.yaw = v.yaw;
    this.velocity.copy(v.velocity);
    this.grounded = v.grounded;
    _t.x = v.pos.x;
    _t.y = v.pos.y + HALF + 0.5;
    _t.z = v.pos.z;
    this.body.setNextKinematicTranslation(_t);
    const input = G.input;
    if (!this.controlEnabled) return;
    if (this.seat === 0) {
      v.setControls({
        throttle: input.throttle,
        brake: input.brake,
        steer: input.steer,
        handbrake: input.btn('handbrake').down,
        pitch: input.pitch,
        roll: input.roll,
        yaw: input.yaw,
        lift: input.lift,
      });
      const horn = input.btn('horn');
      if (horn.pressed) v.horn(true);
      else if (horn.released) v.horn(false);
      if (input.btn('lights').pressed) v.setLights(v.lightsMode === 'on' ? 'off' : 'on');
      if (v.def.flags.siren && input.btn('special1').pressed) v.siren(!v.sirenOn);
      if (this.character) this.character.setParams({ turn: input.steer });
    }
    if (input.btn('enterExit').pressed) this.exitVehicle();
  },

  // ---- lifecycle ----------------------------------------------------------------------------------

  init() {
    const physics = G.physics;
    const R = physics.RAPIER;
    this.character = G.characters.create({ preset: 'player', seed: 7 });
    G.scene.add(this.character.group);
    const desc = R.ColliderDesc.capsule(HALF - RADIUS, RADIUS).setFriction(0);
    this.body = physics.addBody({ type: 'kinematic', pos: { x: 0, y: HALF + SKIN, z: 0 }, colliders: [desc], groups: 'PLAYER', entity: this });
    collider = this.body.collider(0);
    moveGroups = collider.collisionGroups();
    ragdollGroups = physics.mask([physics.GROUPS.PLAYER], [physics.GROUPS.TERRAIN, physics.GROUPS.STATIC]);
    controller = physics.world.createCharacterController(SKIN);
    controller.setUp({ x: 0, y: 1, z: 0 });
    controller.enableAutostep(0.42, 0.18, true);
    controller.enableSnapToGround(0.35);
    controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    controller.setMinSlopeSlideAngle((42 * Math.PI) / 180);
    controller.setApplyImpulsesToDynamicBodies(true);
    controller.setCharacterMass(75);
    G.entities.add(this);

    G.save.register('player', {
      save: () => this._savePosition({ health: this.health, armor: this.armor }),
      load: (d) => {
        if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return;
        saved = d;
        if (G.ready) this._applySave();
      },
    });
    G.events.on('game:new', () => {
      saved = null;
      lastSafe.valid = false;
      this.health = this.maxHealth;
      this.armor = 0;
      this.alive = true;
      if (collider) collider.setCollisionGroups(moveGroups);
      this._setState('foot');
      const sp = this._spawnPoint();
      this.teleport(sp.x, sp.y, sp.z, sp.yaw);
      G.input.setContext('foot');
    });
  },

  /**
   * where a save puts the player: never mid-air. On foot / swimming → the last position where the
   * player stood or swam; in a vehicle resting on the ground / water → beside it (y snapped on
   * load); flying, falling, ragdoll → the last safe position.
   */
  _savePosition(out) {
    const v = this.vehicle;
    let x = this.pos.x;
    let y = this.pos.y;
    let z = this.pos.z;
    let yaw = this.yaw;
    const world = G.world;
    if (v && v.pos) {
      const g = world && world.groundAt ? world.groundAt(v.pos.x, v.pos.z) : NaN;
      const wl = world && world.waterLevelAt ? world.waterLevelAt(v.pos.x, v.pos.z) : -Infinity;
      const floor = Math.max(Number.isFinite(g) ? g : -Infinity, wl);
      if (Number.isFinite(floor) && v.pos.y - floor < 3) {
        x = v.pos.x;
        z = v.pos.z;
        y = NaN; // snapped to the ground / water surface on load
      } else if (lastSafe.valid) {
        x = lastSafe.x;
        y = lastSafe.y;
        z = lastSafe.z;
        yaw = lastSafe.yaw;
      } else y = NaN;
    } else if (!((this.state === 'foot' && this.grounded) || this.state === 'swim')) {
      if (lastSafe.valid) {
        x = lastSafe.x;
        y = lastSafe.y;
        z = lastSafe.z;
        yaw = lastSafe.yaw;
      } else y = NaN;
    }
    out.x = x;
    out.y = Number.isFinite(y) ? y : null;
    out.z = z;
    out.yaw = yaw;
    return out;
  },

  _applySave() {
    const d = saved;
    if (!d) return false;
    // out-of-world positions (old saves, corruption) fall back to the spawn point
    const world = G.world;
    const inside = !world || !world.inBounds || world.inBounds(d.x, d.z);
    if (!inside || Math.abs(d.x) > LIMIT + 64 || Math.abs(d.z) > LIMIT + 64) {
      const sp = this._spawnPoint();
      this.teleport(sp.x, sp.y, sp.z, sp.yaw);
    } else this.teleport(d.x, Number.isFinite(d.y) ? d.y + 0.05 : NaN, d.z, d.yaw);
    if (d.health > 0) this.health = Math.min(this.maxHealth, d.health);
    if (d.armor >= 0) this.armor = Math.min(100, d.armor);
    return true;
  },

  start() {
    // tests start in a fully streamed world; the real boot only requests the chunks here and
    // lets the loading screen run the generation jobs with a progress bar
    deferLoad = !G.flags.test;
    try {
      if (!this._applySave()) {
        const sp = this._spawnPoint();
        this.teleport(sp.x, sp.y, sp.z, sp.yaw);
      }
    } finally {
      deferLoad = false;
    }
  },

  fixedUpdate(dt) {
    if (!this.body) return;
    _prev.copy(this.pos);
    if (exitGrace > 0) exitGrace -= dt;
    switch (this.state) {
      case 'vehicle':
        this._tickVehicle(dt);
        break;
      case 'dead':
      case 'busted':
        if (this.state === 'dead') this._tickRagdoll(dt);
        stateTimer -= dt;
        if (stateTimer <= 0) {
          const dead = this.state === 'dead';
          if (dead && G.economy && G.economy.money > 0) {
            const fee = Math.min(5000, Math.round(G.economy.money * 0.1));
            if (fee > 0 && G.economy.spend(fee, 'hospital') && G.ui) G.ui.notify('治療費 ¥' + fee.toLocaleString('ja-JP') + ' を支払った', { type: 'money' });
          }
          if (G.police && G.police.clear) G.police.clear();
          this.respawn();
        }
        break;
      case 'ragdoll':
        this._tickRagdoll(dt);
        break;
      case 'cutscene':
        break;
      default:
        this._tickFoot(dt);
    }
    if (fallGrace > 0) fallGrace -= dt;
    if (this.alive && ((this.state === 'foot' && this.grounded) || this.state === 'swim')) {
      lastSafe.x = this.pos.x;
      lastSafe.y = this.pos.y;
      lastSafe.z = this.pos.z;
      lastSafe.yaw = this.yaw;
      lastSafe.valid = true;
    }
  },

  update(dt) {
    const ch = this.character;
    if (!ch) return;
    if (this.state !== 'vehicle') {
      const a = G.time.alpha;
      this.renderPos.set(_prev.x + (this.pos.x - _prev.x) * a, _prev.y + (this.pos.y - _prev.y) * a, _prev.z + (this.pos.z - _prev.z) * a);
      ch.group.position.copy(this.renderPos);
      ch.group.rotation.y = this.yaw;
      const hs = Math.hypot(this.velocity.x, this.velocity.z);
      let want = animState;
      if (this.state === 'foot') {
        if (emoteTimer > 0) {
          emoteTimer -= dt;
          if (hs > 0.5 || !this.grounded || emoteTimer <= 0) emoteTimer = 0;
        }
        if (emoteTimer <= 0) {
          if (!this.grounded && airTime > 0.12) want = vy > 0.5 ? 'jump' : 'fall';
          else if (hs > 0.35) want = this.crouching ? 'crouchWalk' : this.sprinting ? 'sprint' : hs > 3 ? 'run' : 'walk';
          else want = this.crouching ? 'crouch' : this.aiming ? 'aim1h' : 'idle';
        }
      } else if (this.state === 'swim') want = hs > 0.4 ? 'swim' : 'swimIdle';
      if (want !== animState) {
        animState = want;
        ch.setState(want);
      }
      ch.setParams({ speed: hs });
    } else {
      this.renderPos.copy(this.pos);
    }
    ch.update(dt);

    // damage flash
    if (flash > 0) {
      flash = Math.max(0, flash - dt * 1.6);
      if (G.renderer) G.renderer.post.set('damageFlash', flash);
    }

    // district banner
    districtTimer -= dt;
    if (districtTimer <= 0) {
      districtTimer = 0.6;
      const world = G.world;
      if (world && world.districtAt) {
        const d = world.districtAt(this.pos.x, this.pos.z) || null;
        if (d !== district) {
          district = d;
          if (d) {
            G.events.emit('player:districtEnter', { district: d });
            if (G.ui && d.name && G.ready) G.ui.banner(d.name, '', { style: 'area', duration: 2.5 });
          }
        }
      }
    }
  },
});

export default player;
