// MUGEN CITY — player controller (G.player, ARCHITECTURE §14). Module `player`.
//
// The system object IS the player entity (type 'player'). A small state machine drives it:
//   foot, swim, climb (vault / mantle), vehicle, ragdoll, dead, busted, parachute, sit, cutscene
//   + custom states registered by other modules (`registerState`, e.g. jetpack / grapple / glider).
// Helpers (same module): player_shared.js (constants, private state), player_move.js
// (capsule, locomotion, swimming, ledges, platforms, footsteps), player_vehicle.js (enter / exit /
// driving / drive-by), player_ragdoll.js (physical knock-downs), player_combat.js (aiming,
// lock-on, trigger, recoil), player_parachute.js.
//
// Conventions:
// * `pos` is the FEET position. While in a vehicle `pos` follows the vehicle.
// * `renderPos` is the interpolated feet position (cameras / attachments follow it).
// * `G.input` contexts are switched only on transitions, never per frame.
// * Damage: always through `G.combat.dealDamage(G.player, n, info)` (emits `damage`).

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { C, S, T, lastSafe, prevPos, knock, emitStimulus, setAnim, spawnHeight, groundHeight, waterAt, clamp, wrap, damp } from './player_shared.js';
import {
  applyShape, setCrouch, placeBody, footEnter, footTick, swimEnter, swimExit, swimTick, climbEnter, climbTick, followPlatform, footsteps, sweep,
} from './player_move.js';
import { enterVehicle as enterV, exitVehicle as exitV, vehicleTick, enterAnimUpdate, exitBlendUpdate, entering, updateAttackButton } from './player_vehicle.js';
import { startRagdoll, ragdollTick, ragdollVisual, endRagdoll, removeRagdoll, ragdollActive } from './player_ragdoll.js';
import { combatTick, combatVisual, onWeaponFire, setLockTarget, getAim, resetCombat } from './player_combat.js';
import { checkParachute, parachuteState, parachuteVisual, hideParachute, parachuteLabelOff } from './player_parachute.js';

/** visual lift (m at scale 1) of the swimming body above the capsule feet: crawl / tread */
const SWIM_LIFT_MOVE = 1.1;
const SWIM_LIFT_IDLE = 0.66;

const stateEvent = { state: 'foot', prev: 'foot' };
const hurtEvent = { amount: 0, dir: null, info: null };
const diedEvent = { info: null };
const deathEvent = { entity: null, info: null };
const respawnEvent = { pos: null };
const districtEvent = { district: null };
const charParams = { speed: 0, lookAt: null };
const _near = [];
const warned = new Set();
const FREE_ONLY = { free: true };
let jackMsgAt = -1e9;

/** feedback when a noJack mission step refused a carjack (rate-limited) */
function jackRefused(p) {
  const now = G.time ? G.time.now : 0;
  if (now - jackMsgAt < 2.5) return;
  jackMsgAt = now;
  const r = G.missions && G.missions.run;
  const t = r && r.step && typeof r.step.noJack === 'string' ? r.step.noJack : '今は人の車を奪えない';
  if (G.ui && G.ui.notify) G.ui.notify(t, { type: 'bad', icon: 'car', duration: 2.5 });
  if (G.audio) G.audio.play('ui_error', { volume: 0.5 });
}

/**
 * fades the screen in after a teleport / respawn — in the real game once the arrival scene shows no
 * placeholder texture any more (G.textures.settled: lazy texture sets finish behind the fade, at
 * most 2.5 s; the player stands still meanwhile) → Promise
 * @param {number} seconds
 */
function fadeInSettled(seconds) {
  const ui = G.ui;
  if (!ui || !ui.fade) return Promise.resolve();
  const tex = G.textures;
  if (!tex || !tex.lazy || typeof tex.settled !== 'function') return Promise.resolve(ui.fade(false, seconds));
  S.inputBlock = Math.max(S.inputBlock, 3);
  return tex
    .settled(2.5)
    .catch(() => 0)
    .then(() => {
      S.inputBlock = Math.min(S.inputBlock, 0.3);
      return ui.fade(false, seconds);
    });
}

const EMOTES = [
  { id: 'wave', label: '手を振る', icon: 'hand' },
  { id: 'cheer', label: '喜ぶ', icon: 'star' },
  { id: 'point', label: '指さす', icon: 'arrow_up' },
  { id: 'dance1', label: 'ダンス1', icon: 'music' },
  { id: 'dance2', label: 'ダンス2', icon: 'music' },
  { id: 'dance3', label: 'ダンス3', icon: 'music' },
  { id: 'phone', label: '電話', icon: 'phone' },
  { id: 'handsUp', label: '降参', icon: 'hand' },
];
const LOOPING_EMOTES = { dance1: 6, dance2: 6, dance3: 6, talk: 4, phone: 5, smoke: 5, handsUp: 3, cheer: 0, lean: 6 };

/**
 * chargeFlowPenalty(kind 'hospital' | 'arrest', level) → yen paid: G.economy.chargePenalty (the
 * fair, capped share of the cash — the same figure the insurance refund settles on, so no refund
 * round trip), else a legacy share of the cash.
 */
function chargeFlowPenalty(kind, level) {
  const eco = G.economy;
  if (!eco || !(eco.money > 0)) return 0;
  try {
    if (typeof eco.chargePenalty === 'function') return Math.max(0, Number(eco.chargePenalty(kind, level)) || 0);
  } catch (err) {
    reportError(err, 'player', 'chargePenalty');
    return 0;
  }
  const fee = kind === 'arrest' ? Math.min(eco.money, Math.max(500, Math.round(eco.money * 0.08))) : Math.round(eco.money * 0.1);
  return fee > 0 && eco.spend && eco.spend(fee, kind === 'arrest' ? 'fine' : 'hospital') ? fee : 0;
}

/** the player's look for the save: {hair:{style, color}, face:{beard}, outfit} | null */
function captureLook(p) {
  const ch = p && p.character;
  if (!ch || typeof ch.getAppearance !== 'function') return S.savedLook || null;
  try {
    const a = ch.getAppearance();
    if (!a) return null;
    return {
      hair: a.hair ? { style: a.hair.style, color: a.hair.color } : null,
      face: { beard: a.face ? a.face.beard : 'none' },
      outfit: a.outfit ? JSON.parse(JSON.stringify(a.outfit)) : null,
    };
  } catch (err) {
    reportError(err, 'player', 'captureLook');
    return null;
  }
}

/** re-applies a saved look to the player character */
function applyLook(p, look) {
  const ch = p && p.character;
  if (!look || !ch || typeof ch.setAppearance !== 'function') return false;
  try {
    ch.setAppearance({ hair: look.hair || undefined, face: look.face || undefined, outfit: look.outfit || undefined });
    return true;
  } catch (err) {
    reportError(err, 'player', 'applyLook');
    return false;
  }
}

function warnOnce(key, msg) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn('[MUGEN] player: ' + msg);
}

// ---------------------------------------------------------------------------------------------
// built-in states — signature of every state: enter(params, prev, p), exit(next, p),
// fixedUpdate(dt, p), update(dt, p), canInterrupt (bool | fn(next, reason) → bool)
// ---------------------------------------------------------------------------------------------

const STATES = {
  foot: {
    canInterrupt: true,
    enter: (params, prev, p) => footEnter(p, params, prev),
    exit: () => parachuteLabelOff(),
    fixedUpdate: (dt, p) => footTick(p, dt),
  },
  swim: {
    canInterrupt: true,
    enter: (params, prev, p) => swimEnter(p, params),
    exit: () => swimExit(),
    fixedUpdate: (dt, p) => swimTick(p, dt),
  },
  climb: {
    canInterrupt: true,
    enter: (params, prev, p) => climbEnter(p),
    fixedUpdate: (dt, p) => climbTick(p, dt),
  },
  vehicle: {
    canInterrupt: true,
    fixedUpdate: (dt, p) => vehicleTick(p, dt),
  },
  ragdoll: {
    canInterrupt: true,
    fixedUpdate: (dt, p) => {
      const r = ragdollTick(p, dt, false);
      if (r === 'rest') {
        S.inputBlock = endRagdoll(p, false);
        p.setState('foot');
      } else if (r === 'water') {
        endRagdoll(p, true);
        p.setState('swim', { splash: 0 });
      }
    },
  },
  dead: {
    canInterrupt: false,
    fixedUpdate: (dt, p) => ragdollTick(p, dt, true),
  },
  busted: {
    canInterrupt: false,
    enter: (params, prev, p) => {
      S.vx = S.vz = 0;
      setAnim('handsUp', 0.25);
      void p;
    },
    fixedUpdate: (dt, p) => {
      if (!p.grounded) S.vy += C.GRAVITY * dt;
      else S.vy = 0;
      sweep(p, 0, S.vy * dt, 0, dt);
    },
  },
  parachute: {
    canInterrupt: true,
    enter: (params, prev, p) => parachuteState.enter(p),
    exit: (next, p) => parachuteState.exit(p, next),
    fixedUpdate: (dt, p) => parachuteState.fixedUpdate(p, dt),
  },
  sit: {
    canInterrupt: true,
    enter: (params, prev, p) => {
      const o = params || {};
      S.sitting = true;
      S.vx = S.vz = S.vy = 0;
      if (o.pos) {
        p.pos.set(o.pos.x, Number.isFinite(o.pos.y) ? o.pos.y : groundHeight(o.pos.x, o.pos.z, p.pos.y), o.pos.z);
        placeBody(p);
      }
      if (Number.isFinite(o.yaw)) p.yaw = o.yaw;
      S.sitEntity = o.entity || null;
      if (p.character) {
        S.animState = 'sit';
        p.character.setState('sit', { fade: 0.35 });
        p.character.setParams({ seat: o.seat || 'sit' });
      }
      S.sitT = 0;
    },
    exit: (next, p) => {
      S.sitting = false;
      S.sitEntity = null;
      if (p.character) p.character.setParams({ seat: null });
    },
    fixedUpdate: (dt, p) => {
      S.sitT += dt;
      const input = G.input;
      if (!p.controlEnabled || S.sitT < 0.5) return;
      const m = Math.hypot(input.move.x, input.move.y);
      if (m > 0.4 || input.btn('jump').pressed || input.btn('interact').pressed || input.btn('crouch').pressed) {
        p.setState('foot');
        S.inputBlock = 0.35;
        if (p.character) p.character.playOneShot('getUp', { duration: 0.6 });
      }
    },
  },
  cutscene: {
    canInterrupt: true,
    fixedUpdate: () => {},
  },
};

function canInterrupt(state, next, reason) {
  const def = STATES[state];
  if (!def) return true;
  const c = def.canInterrupt;
  if (typeof c === 'function') {
    try {
      return c.call(def, next, reason) !== false;
    } catch (err) {
      reportError(err, 'player', 'canInterrupt:' + state);
      return true;
    }
  }
  return c !== false;
}

function callState(def, fn, a, b, p, label) {
  const f = def && def[fn];
  if (typeof f !== 'function') return;
  try {
    f.call(def, a, b, p);
  } catch (err) {
    reportError(err, 'player', 'state.' + label + '.' + fn);
  }
}

/** a free standing spot near (x, z): sidewalks first, then a spiral search */
function findFreeSpot(x, z, fromY) {
  const P = G.physics;
  const groups = P.GROUPS.TERRAIN | P.GROUPS.STATIC;
  const blockGroups = P.GROUPS.STATIC | P.GROUPS.VEHICLE | P.GROUPS.PROP;
  const test = (cx, cz) => {
    const wl = waterAt(cx, cz);
    T.v1.set(cx, (Number.isFinite(fromY) ? fromY : 0) + 60, cz);
    const hit = P.raycast(T.v1, { x: 0, y: -1, z: 0 }, 200, { groups });
    const gy = hit ? hit.point.y : groundHeight(cx, cz, fromY);
    if (Number.isFinite(wl) && wl - gy > 0.5) return null;
    let blocked = false;
    T.v2.set(cx, gy + 0.95, cz);
    P.overlapSphere(T.v2, 0.4, () => {
      blocked = true;
      return false;
    }, { groups: blockGroups });
    if (blocked) return null;
    return { x: cx, y: gy, z: cz };
  };
  const first = test(x, z);
  if (first) return first;
  const roads = G.roads;
  if (roads && roads.nearestSidewalk) {
    try {
      const s = roads.nearestSidewalk(x, z, 45);
      if (s && Number.isFinite(s.x)) {
        const r = test(s.x, s.z);
        if (r) return r;
      }
    } catch (_) {
      /* roads not ready */
    }
  }
  for (let ring = 1; ring <= 8; ring++) {
    const rad = ring * 2.5;
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + ring * 0.7;
      const r = test(x + Math.cos(a) * rad, z + Math.sin(a) * rad);
      if (r) return r;
    }
  }
  return { x, y: NaN, z };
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
  height: C.HEIGHT,
  alive: true,
  health: 100,
  maxHealth: 100,
  armor: 0,
  /** 0..1 */
  stamina: 1,
  /** 0..1 */
  oxygen: 1,
  /** 'foot'|'vehicle'|'swim'|'climb'|'ragdoll'|'dead'|'busted'|'parachute'|'sit'|'cutscene'|<custom> */
  state: 'foot',
  /** createCharacter() instance */
  character: null,
  vehicle: null,
  seat: -1,
  grounded: true,
  aiming: false,
  crouching: false,
  sprinting: false,
  /** carried entity (interaction.js) */
  carrying: null,
  /** lock-on / aim-assist target (entity) or null */
  aimTarget: null,
  invincible: false,
  controlEnabled: true,
  /** parachute opens by itself at a safe height when one is carried */
  autoParachute: true,
  abilities: { superJump: false, superSpeed: false, moonGravity: false, explosivePunch: false, noFallDamage: false, infiniteStamina: false, infiniteOxygen: false },
  /** size multiplier (giant / tiny mode, setScale) */
  scale: 1,
  /** Rapier kinematic body of the capsule */
  body: null,
  /** interpolated render position of the feet */
  renderPos: new THREE.Vector3(),
  /** last hit: {amount, dir (Vector3, travel direction of the blow), type, time} */
  lastDamage: { amount: 0, dir: new THREE.Vector3(), type: '', time: -99 },
  /** registered states (built-in + custom) */
  states: STATES,

  // ---- state machine -------------------------------------------------------------------------

  /**
   * registerState(name, {enter(params, prev, player), exit(next, player), fixedUpdate(dt, player),
   * update(dt, player), canInterrupt}) — adds a movement state (jetpack, grapple, glider ...).
   * Use `G.player.move(dx, dy, dz, dt)` for collision-aware motion and `G.player.motion`
   * (vx, vy, vz) for the commanded velocity; `setState('foot')` to hand control back.
   */
  registerState(name, def) {
    if (!name || !def || typeof name !== 'string') return false;
    STATES[name] = def;
    return true;
  },

  /** setState(name, params) → true when the state changed (unknown names are refused). */
  setState(name, params) {
    const next = STATES[name];
    if (!next) {
      warnOnce('state:' + name, 'unknown state "' + name + '"');
      return false;
    }
    if (name === this.state) return true;
    const prev = this.state;
    callState(STATES[prev], 'exit', name, this, this, prev);
    this.state = name;
    S.stateTime = 0;
    stateEvent.prev = prev;
    stateEvent.state = name;
    G.events.emit('player:state', stateEvent);
    callState(next, 'enter', params || null, prev, this, name);
    return true;
  },

  /** move(dx, dy, dz, dt) → grounded. Collision-aware capsule move (custom states). */
  move(dx, dy, dz, dt) {
    if (!this.body || !(dt > 0)) return this.grounded;
    sweep(this, dx, dy, dz, dt);
    return this.grounded;
  },

  /** commanded velocity of the controller (custom states may read / write vx, vy, vz) */
  get motion() {
    return S;
  },

  /** locomotion(dt) — runs one tick of the built-in on-foot movement (for custom states). */
  locomotion(dt) {
    footTick(this, dt);
  },

  /** leaves the current state for an action (vehicle entry ...) → false when it refuses */
  _leaveStateFor(reason) {
    const st = this.state;
    if (st === 'foot' || st === 'swim') return true;
    if (st === 'dead' || st === 'busted') return false;
    if (!canInterrupt(st, 'foot', reason)) return false;
    if (st === 'ragdoll') {
      endRagdoll(this, true);
    }
    this.setState('foot');
    return true;
  },

  // ---- API ---------------------------------------------------------------------------------------

  /**
   * teleport(x, y, z, yaw?, {fade}) — moves the player (leaving any vehicle / special state) and
   * loads the surroundings. A non-finite `y` snaps to the ground, or to swimming depth over deep
   * water. x / z are clamped to the world limit; non-finite x / z go to the spawn point.
   * With `{fade: true}` the screen fades out / in around it (returns a Promise).
   */
  teleport(x, y, z, yaw, opts) {
    if (opts && opts.fade && G.ui && G.ui.fade && !G.flags.test) {
      S.inputBlock = Math.max(S.inputBlock, 0.8);
      return G.ui.fade(true, 0.25).then(() => {
        this.teleport(x, y, z, yaw);
        return fadeInSettled(0.45);
      });
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      const sp = this._spawnPoint();
      x = sp.x;
      z = sp.z;
      y = sp.y;
    }
    const L = C.LIMIT;
    x = x > L ? L : x < -L ? -L : x;
    z = z > L ? L : z < -L ? -L : z;
    if (Math.abs(y) > 1e4) y = NaN;
    if (this.vehicle) this.exitVehicle({ instant: true });
    if (this.carrying && G.interaction && G.interaction.drop) G.interaction.drop();
    const st = this.state;
    if (st === 'ragdoll' || st === 'climb' || st === 'parachute' || st === 'sit' || (STATES[st] && !['foot', 'swim', 'dead', 'busted', 'cutscene'].includes(st))) {
      if (ragdollActive()) endRagdoll(this, true);
      this.setState('foot');
    }
    hideParachute();
    try {
      const chunks = G.chunks;
      // during the production boot the world streams behind the loading screen (main.js)
      if (S.deferLoad && chunks && chunks.preload) chunks.preload(x, z);
      else if (chunks && chunks.ensureLoadedAround) chunks.ensureLoadedAround(x, z);
    } catch (err) {
      reportError(err, 'player', 'teleport.chunks');
    }
    if (!Number.isFinite(y)) y = spawnHeight(x, z, this.pos.y);
    this.pos.set(x, y, z);
    S.fallGrace = 2;
    this.renderPos.copy(this.pos);
    prevPos.copy(this.pos);
    this.velocity.set(0, 0, 0);
    S.vx = S.vy = S.vz = 0;
    S.speed = 0;
    S.airTime = 0;
    S.fallSpeed = 0;
    S.fallStartY = y;
    S.downBlocked = 0;
    S.edgeGround = false;
    S.platform = null;
    S.exitBlend = 0;
    if (Number.isFinite(yaw)) this.yaw = yaw;
    if (this.body) placeBody(this);
    const ch = this.character;
    if (ch) {
      if (ch.group.parent !== G.scene && !this.vehicle) G.scene.add(ch.group);
      ch.group.position.copy(this.pos);
      ch.group.quaternion.identity();
      ch.group.rotation.y = this.yaw;
    }
    // over deep water: swim right away
    const wl = waterAt(x, z);
    if (this.state === 'foot' && Number.isFinite(wl) && wl - y > C.SWIM_ENTER * this.scale - 0.05) this.setState('swim', { splash: 0 });
    if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
    return true;
  },

  /** setControlEnabled(b) — false freezes player input (cutscenes; menus keep their own context). */
  setControlEnabled(b) {
    this.controlEnabled = !!b;
    if (!b) {
      if (this.vehicle && this.seat === 0) this.vehicle.clearControls();
      this.aiming = false;
      this.sprinting = false;
    }
  },

  /**
   * enterVehicle(vehicle, seat=0, {instant, force, passenger}) → true when seated. The seat is
   * taken at once; without `instant` the character runs to the door and gets in (visual, ~1 s,
   * driving input held back meanwhile). A driver in seat 0 is pulled out (carjack →
   * `vehicle:stolen {vehicle, from}` + crime 'carjack') unless `passenger` is set.
   */
  enterVehicle(v, seat, opts) {
    try {
      // a mission step that forbids carjacking (step.noJack, e.g. the s01 tutorial's 乗る step): the
      // player never gets into a car someone else drives (no carjack, no ride-along), whichever
      // button / pill / tap asked for it; scripted `force` entries pass
      if (v && !(opts && opts.force) && this.wouldJack(v) && this.jackBlocked()) {
        jackRefused(this);
        return false;
      }
      return enterV(this, v, seat, opts);
    } catch (err) {
      reportError(err, 'player', 'enterVehicle');
      return false;
    }
  },

  /**
   * exitVehicle({instant, eject}) → true when the player left a vehicle. Bailing out above
   * ~7 m/s knocks the player down; stepping out of an aircraft in the air is a free fall.
   */
  exitVehicle(opts) {
    return exitV(this, opts);
  },

  /** entering → true while the get-in animation plays */
  get entering() {
    return entering();
  },

  /**
   * ragdoll({impulse (Vector3, velocity change m/s), duration (s), force}) → true when the
   * player was knocked down (physical tumble, gets up when at rest).
   */
  ragdoll(opts) {
    if (!this.alive || this.state === 'dead' || this.state === 'busted') return false;
    const o = opts || {};
    if (this.state !== 'ragdoll' && !o.force && !canInterrupt(this.state, 'ragdoll', 'ragdoll')) return false;
    if (this.vehicle) this.exitVehicle({ instant: true });
    if (this.carrying && G.interaction && G.interaction.drop) G.interaction.drop();
    if (o.impulse) knock.set(o.impulse.x || 0, o.impulse.y || 0, o.impulse.z || 0);
    else knock.set(0, 0, 0);
    this.aiming = false;
    if (this.crouching) {
      this.crouching = false;
      S.shapeCrouch = false;
      applyShape(this);
    }
    if (this.state === 'climb' || this.state === 'sit') this.setState('foot');
    startRagdoll(this, knock, o.duration > 0 ? o.duration : 2);
    if (this.state !== 'ragdoll') this.setState('ragdoll');
    return true;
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
   * takeDamage(n, info) → damage dealt to health. Armor absorbs 70 % of everything except
   * falls / drowning. Hit reaction from `info.dir` (travel direction of the blow) or the source;
   * explosions and tasers knock the player down. Emits `player:hurt {amount, dir, info}`.
   * Use `G.combat.dealDamage(G.player, n, info)` so the `damage` event is emitted.
   */
  takeDamage(n, info) {
    if (!(n > 0) || this.invincible || !this.alive || this.state === 'dead' || this.state === 'cutscene') return 0;
    const type = info && info.type;
    // the blast of an explosive punch never hurts the puncher
    if (type === 'explosion' && S.punchGuard > 0 && info.instigator === this) return 0;
    let dmg = n;
    if (type === 'fall' && dmg > 15) {
      // tumbling into deep water (bailing out of a boat, off a pier) hurts far less
      const wl = waterAt(this.pos.x, this.pos.z);
      const bed = G.world && G.world.heightAt ? G.world.heightAt(this.pos.x, this.pos.z) : NaN;
      const src = info && info.source;
      // only at the surface or bailing out of a boat (a pier / a bridge deck over the sea is no cushion)
      const low = this.pos.y < wl + 0.3 || (src && src.type === 'vehicle' && src.pos && src.pos.y < wl + 2);
      if (low && Number.isFinite(wl) && (!Number.isFinite(bed) || wl - bed > C.SWIM_ENTER * this.scale)) dmg = 15;
    }
    if (this.armor > 0 && type !== 'fall' && type !== 'drown') {
      const absorbed = Math.min(this.armor, dmg * 0.7);
      this.armor -= absorbed;
      dmg -= absorbed;
    }
    dmg = Math.min(dmg, this.health);
    this.health -= dmg;
    S.sinceDamage = 0;
    S.flash = Math.min(1, S.flash + 0.3 + dmg / 50);
    if (G.input) G.input.vibrate(30);
    // where the blow came from
    const dir = this.lastDamage.dir;
    if (info && info.dir && Number.isFinite(info.dir.x)) dir.set(info.dir.x, 0, info.dir.z);
    else if (info && info.source && info.source.pos && info.source !== this) dir.set(this.pos.x - info.source.pos.x, 0, this.pos.z - info.source.pos.z);
    else if (info && info.point) dir.set(this.pos.x - info.point.x, 0, this.pos.z - info.point.z);
    else dir.set(0, 0, 0);
    if (dir.lengthSq() > 1e-6) dir.normalize();
    this.lastDamage.amount = dmg;
    this.lastDamage.type = type || '';
    this.lastDamage.time = G.time.now;
    hurtEvent.amount = dmg;
    hurtEvent.dir = dir;
    hurtEvent.info = info || null;
    G.events.emit('player:hurt', hurtEvent);
    if (this.health <= 0.001) {
      this.health = 0;
      this._die(info || null);
      return dmg;
    }
    if (type === 'explosion' && n > 14 && this.state !== 'vehicle') {
      const k = clamp(n / 12, 3, 13);
      T.v1.copy(dir).multiplyScalar(k);
      T.v1.y = 2 + k * 0.45;
      this.ragdoll({ impulse: T.v1, duration: 2 });
    } else if (type === 'electric' && this.state !== 'vehicle') {
      T.v1.copy(dir).multiplyScalar(1.2);
      T.v1.y = 0.5;
      this.ragdoll({ impulse: T.v1, duration: 2.6 });
    } else if (this.character && dmg > 2 && (this.state === 'foot' || this.state === 'swim')) {
      S.hitDir.copy(dir);
      if (dir.lengthSq() < 1e-6) S.hitDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.character.playOneShot('hit', { dir: S.hitDir });
      if (type === 'melee' && dmg > 18 && this.state === 'foot') S.speed *= 0.3;
    }
    return dmg;
  },

  /** kill(info) — immediate death (ignores invincibility). */
  kill(info) {
    if (this.state === 'dead') return;
    this.health = 0;
    this._die(info || null);
  },

  /**
   * respawn(pos?) — revives the player at `pos` {x, y, z, yaw}, else at the nearest hospital
   * (police station after an arrest), else at the world spawn point. Emits `player:respawn`.
   */
  respawn(pos) {
    const busted = this.state === 'busted';
    let p = pos || null;
    const world = G.world;
    removeRagdoll();
    hideParachute();
    if (this.vehicle) this.exitVehicle({ instant: true });
    if (!p && world && world.nearestPoi) {
      const poi = world.nearestPoi(this.pos.x, this.pos.z, busted ? 'police_station' : 'hospital');
      if (poi && Number.isFinite(poi.x)) {
        try {
          if (G.chunks && G.chunks.ensureLoadedAround) G.chunks.ensureLoadedAround(poi.x, poi.z);
        } catch (err) {
          reportError(err, 'player', 'respawn.chunks');
        }
        const spot = findFreeSpot(poi.x, poi.z, poi.y);
        p = { x: spot.x, y: spot.y, z: spot.z, yaw: poi.yaw };
      }
    }
    if (!p) p = this._spawnPoint();
    this.health = this.maxHealth;
    this.stamina = 1;
    this.oxygen = 1;
    this.alive = true;
    S.exhausted = false;
    S.inputBlock = 0;
    S.flowStep = 0;
    S.sinceDamage = 99;
    if (S.slowRelease) {
      S.slowRelease();
      S.slowRelease = null;
    }
    this.aiming = false;
    this.aimTarget = null;
    resetCombat();
    if (S.collider) {
      S.collider.setEnabled(true);
      S.collider.setCollisionGroups(S.moveGroups);
    }
    const ch = this.character;
    if (ch) {
      if (ch.group.parent !== G.scene) G.scene.add(ch.group);
      ch.group.quaternion.identity();
    }
    this.setState('foot');
    this.teleport(p.x, Number.isFinite(p.y) ? p.y : NaN, p.z, p.yaw);
    if (ch) {
      S.animState = '';
      setAnim('idle', 0);
      if (ch.setUpper) ch.setUpper(null);
    }
    G.input.setContext('foot');
    if (G.ui && G.ui.setHudMode) G.ui.setHudMode('foot');
    if (G.cameraRig) {
      G.cameraRig.setMode('follow', { blend: 0 });
      G.cameraRig.snap();
    }
    respawnEvent.pos = this.pos;
    G.events.emit('player:respawn', respawnEvent);
  },

  /** arrest() — 「逮捕」: hands up, fade, respawn at the nearest police station with a fine. */
  arrest() {
    if (this.state === 'dead' || this.state === 'busted' || !this.alive) return false;
    if (this.vehicle) this.exitVehicle({ instant: true });
    if (this.carrying && G.interaction && G.interaction.drop) G.interaction.drop();
    if (ragdollActive()) endRagdoll(this, true);
    if (this.state !== 'foot' && this.state !== 'swim') this.setState('foot');
    this.aiming = false;
    this.aimTarget = null;
    this.setState('busted');
    S.bustLevel = G.police ? G.police.level | 0 : 0; // the fine scales with the level at the arrest
    S.flowStep = 11;
    S.flowTimer = 0;
    if (G.input) G.input.vibrate(80);
    G.events.emit('player:busted', {});
    return true;
  },

  /** bust() — alias of arrest() (foundation name). */
  bust() {
    return this.arrest();
  },

  /**
   * emote(name) → true when played: wave | cheer | point | dance1 | dance2 | dance3 | talk |
   * phone | smoke | handsUp ... Emits a `stimulus` ('dance' for dances, 'emote' otherwise).
   */
  emote(name) {
    if (this.state !== 'foot' || !this.character || !this.alive || this.vehicle) return false;
    const n = name || 'wave';
    const dance = /^dance/.test(n);
    const loop = LOOPING_EMOTES[n];
    if (loop > 0) {
      S.animState = n;
      this.character.setState(n, { fade: 0.25 });
      S.emoteTimer = loop;
      S.emoteName = n;
    } else {
      this.character.playOneShot(n);
    }
    emitStimulus(dance ? 'dance' : 'emote', this.pos, dance ? 20 : 16, dance ? 0.6 : 0.35, { emote: n });
    return true;
  },

  /** emoteWheel() — radial emote picker (G.ui.wheel) or a wave when no wheel exists. */
  emoteWheel() {
    const ui = G.ui;
    if (ui && typeof ui.wheel === 'function') {
      try {
        ui.wheel({ title: 'エモート', items: EMOTES, slowmo: false, onSelect: (id) => this.emote(typeof id === 'object' && id ? id.id : id) });
        return true;
      } catch (err) {
        reportError(err, 'player', 'emoteWheel');
      }
    }
    if (ui && typeof ui.listPanel === 'function') {
      ui.listPanel({ title: 'エモート', closeOnSelect: true, items: EMOTES.map((e) => ({ label: e.label, icon: e.icon, action: () => this.emote(e.id) })) });
      return true;
    }
    return this.emote('wave');
  },

  /** emotes: the list offered by the emote wheel [{id, label, icon}] */
  emotes: EMOTES,

  /** setInvincible(b) */
  setInvincible(b) {
    this.invincible = !!b;
  },

  /** setAbility(name, on) — superJump | superSpeed | moonGravity | explosivePunch | noFallDamage | infiniteStamina | infiniteOxygen */
  setAbility(name, on) {
    this.abilities[name] = !!on;
  },

  /**
   * setScale(s) — giant / tiny mode (0.25 .. 6): rescales the capsule, the character, speed,
   * jump height, steps and the camera.
   */
  setScale(s) {
    const v = clamp(Number(s) || 1, 0.25, 6);
    if (Math.abs(v - this.scale) < 1e-4) return;
    this.scale = v;
    this.height = C.HEIGHT * v;
    this.radius = 0.5 * v;
    applyShape(this);
    placeBody(this);
    if (this.character) this.character.group.scale.setScalar(v);
    G.events.emit('player:scale', { scale: v });
  },

  /**
   * sit({pos, yaw, entity, seat}) → true. Sits down on anything (bench, wall, steps): `pos` is
   * the floor point in front of the seat, `yaw` the facing; moving / jumping / interact stands up.
   */
  sit(opts) {
    if (this.state !== 'foot' || !this.alive) return false;
    return this.setState('sit', opts || {});
  },

  /** setLockTarget(entity | null) — lock-on target for aim assist / shooting. */
  setLockTarget(e) {
    setLockTarget(this, e);
  },

  /** getAim(origin, dir) — origin (chest) + unit direction of the player's next shot. */
  getAim(origin, dir) {
    return getAim(this, origin || new THREE.Vector3(), dir || new THREE.Vector3());
  },

  /**
   * nearestVehicle(maxDist=3.2, {free}) → closest enterable vehicle (distance to its body box), or
   * null. By default a vehicle driven by someone else counts (entering it is a carjack, see
   * wouldJack); with `free: true` only vehicles without another driver are returned.
   */
  nearestVehicle(maxDist = 3.2, opts) {
    if (!G.vehicles || !G.entities) return null;
    const free = !!(opts && opts.free === true);
    G.entities.query(this.pos, maxDist + 8, 'vehicle', _near);
    let best = null;
    let bestD = maxDist;
    for (let i = 0; i < _near.length; i++) {
      const v = _near[i];
      if (v.wrecked || v.alive === false || !v.seatsFree || !v.def) continue;
      const jack = !!(v.driver && v.driver !== this);
      if (free && jack) continue;
      if (v.seatsFree() === 0 && !jack) continue;
      let d;
      if (v.quat) {
        T.q1.copy(v.quat).invert();
        T.v1.copy(this.pos).sub(v.pos).applyQuaternion(T.q1);
        const dims = v.def.dims;
        const ex = Math.max(0, Math.abs(T.v1.x) - dims.width / 2);
        const ez = Math.max(0, Math.abs(T.v1.z) - dims.length / 2);
        const ey = T.v1.y > dims.height ? T.v1.y - dims.height : T.v1.y < -1.5 ? -1.5 - T.v1.y : 0;
        d = Math.hypot(ex, ez, ey);
      } else d = Math.max(0, v.pos.distanceTo(this.pos) - (v.radius || 2));
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    _near.length = 0;
    return best;
  },

  /** wouldJack(vehicle) → true when entering it (driver seat) pulls another driver out (carjack). */
  wouldJack(v) {
    return !!(v && v.driver && v.driver !== this);
  },

  /**
   * jackBlocked() → true while the running mission step forbids carjacking (`step.noJack`; the
   * s01 tutorial's 乗る step). enterVehicle then refuses vehicles driven by someone else (no
   * carjack, no ride-along) unless `force` is passed; interaction drops their 奪う / 助手席 pills.
   */
  jackBlocked() {
    const M = G.missions;
    const r = M && M.run;
    return !!(r && !r.ended && r.step && r.step.noJack);
  },

  /**
   * enterExitTarget(maxDist=3.6) → the vehicle the enterExit button acts on: the nearest free
   * vehicle in reach, else the nearest occupied one (a carjack — wouldJack(v)) unless
   * jackBlocked(), else null. player_move's button and interaction's 乗る / 奪う label use it.
   */
  enterExitTarget(maxDist = 3.6) {
    const v = this.nearestVehicle(maxDist, FREE_ONLY);
    if (v || this.jackBlocked()) return v;
    return this.nearestVehicle(maxDist);
  },

  // ---- internals -----------------------------------------------------------------------------

  /** legacy name kept for other modules: state change without params */
  _setState(state) {
    this.setState(state);
  },

  _checkParachute(dt) {
    return checkParachute(this, dt);
  },

  _spawnPoint() {
    const world = G.world;
    if (world && world.spawnPoint && Number.isFinite(world.spawnPoint.x)) return world.spawnPoint;
    return { x: 0, y: NaN, z: -2, yaw: 0 };
  },

  _die(info) {
    if (this.state === 'dead') return;
    if (this.vehicle) this.exitVehicle({ instant: true });
    if (this.carrying && G.interaction && G.interaction.drop) G.interaction.drop();
    this.alive = false;
    this.health = 0;
    this.crouching = false;
    this.aiming = false;
    this.sprinting = false;
    this.aimTarget = null;
    // the killing blow throws the body
    if (info && info.dir && Number.isFinite(info.dir.x) && this.state !== 'ragdoll') {
      const k = info.type === 'explosion' ? 9 : info.type === 'collision' ? clamp((info.impulse || 600) / 90, 3, 14) : 2.5;
      knock.set(info.dir.x * k, 1.5 + k * 0.3, info.dir.z * k);
    } else if (this.state !== 'ragdoll') knock.set(0, 0.5, 0);
    else knock.set(0, 0, 0);
    if (this.state === 'climb' || this.state === 'sit' || this.state === 'parachute') this.setState('foot');
    startRagdoll(this, knock, 999);
    this.setState('dead');
    S.flowStep = 1;
    S.flowTimer = 0;
    if (S.slowRelease) S.slowRelease();
    S.slowRelease = G.time.pushScale ? G.time.pushScale(0.4) : null;
    if (G.cameraRig) G.cameraRig.setMode('cinematic', { sub: 'death', blend: 0.8 });
    if (G.stats && G.stats.inc) G.stats.inc('deaths', 1);
    diedEvent.info = info;
    G.events.emit('player:died', diedEvent);
    deathEvent.entity = this;
    deathEvent.info = info;
    G.events.emit('death', deathEvent);
  },

  /** death / arrest timelines (real time) */
  _flow(rdt) {
    if (!S.flowStep) return;
    S.flowTimer += rdt;
    const t = S.flowTimer;
    const ui = G.ui;
    switch (S.flowStep) {
      // ---- death ----
      case 1:
        if (t > 1.3 && S.slowRelease) {
          S.slowRelease();
          S.slowRelease = null;
        }
        if (t >= 0.8) {
          if (ui && ui.banner) ui.banner('ダウン', '病院へ搬送中…', { style: 'down', duration: 3.2 });
          S.flowStep = 2;
        }
        break;
      case 2:
        if (t > 1.3 && S.slowRelease) {
          S.slowRelease();
          S.slowRelease = null;
        }
        if (t >= 3.4) {
          if (ui && ui.fade) ui.fade(true, 0.55);
          S.flowStep = 3;
        }
        break;
      case 3:
        if (t >= 4.05) {
          S.flowStep = 0;
          // the economy's fair, capped fee (no insurance refund round trip), one toast
          const fee = chargeFlowPenalty('hospital', G.police ? G.police.level | 0 : 0);
          if (G.police && G.police.clear) G.police.clear();
          this.respawn();
          fadeInSettled(0.7);
          if (fee > 0 && ui && ui.notify) ui.notify('治療費 ¥' + fee.toLocaleString('ja-JP') + ' を支払った', { type: 'money', icon: 'medkit', sub: '保険適用後の実費' });
        }
        break;
      // ---- arrest ----
      case 11:
        if (t >= 0.35) {
          if (ui && ui.banner) ui.banner('逮捕', '警察署へ連行された', { style: 'busted', duration: 3 });
          S.flowStep = 12;
        }
        break;
      case 12:
        if (t >= 3.1) {
          if (ui && ui.fade) ui.fade(true, 0.55);
          S.flowStep = 13;
        }
        break;
      case 13:
        if (t >= 3.75) {
          S.flowStep = 0;
          const fine = chargeFlowPenalty('arrest', S.bustLevel || (G.police ? G.police.level | 0 : 0));
          S.bustLevel = 0;
          if (G.police && G.police.clear) G.police.clear();
          this.respawn();
          fadeInSettled(0.7);
          if (fine > 0 && ui && ui.notify) ui.notify('罰金 ¥' + fine.toLocaleString('ja-JP') + ' を支払った', { type: 'money', icon: 'police' });
        }
        break;
      default:
        S.flowStep = 0;
    }
  },

  // ---- lifecycle ----------------------------------------------------------------------------------

  init() {
    const physics = G.physics;
    const R = physics.RAPIER;
    const GR = physics.GROUPS;
    S.hitDir = new THREE.Vector3();
    S.inputBlock = 0;
    S.pushX = S.pushZ = 0;
    S.wishX = 0;
    S.wishZ = 1;
    S.wishMag = 0;
    S.stickX = S.stickY = 0;
    S.blocked = false;
    S.pushing = null;
    S.sliding = false;
    S.diving = false;
    S.sitting = false;
    S.lockManual = false;
    S.slowRelease = null;
    this.character = G.characters.create({ preset: 'player', seed: 7 });
    G.scene.add(this.character.group);
    const desc = R.ColliderDesc.capsule(C.HEIGHT / 2 - C.RADIUS, C.RADIUS).setFriction(0);
    this.body = physics.addBody({ type: 'kinematic', pos: { x: 0, y: C.HEIGHT / 2 + C.SKIN, z: 0 }, colliders: [desc], groups: 'PLAYER', entity: this });
    S.collider = this.body.collider(0);
    S.moveGroups = S.collider.collisionGroups();
    // movement queries: terrain, buildings, vehicles, props (NPCs are handled softly)
    S.queryGroups = physics.mask([GR.PLAYER], [GR.TERRAIN, GR.STATIC, GR.VEHICLE, GR.PROP]);
    // no contact forces against vehicles: the kinematic capsule must not act as an immovable
    // pole for cars (hits are handled by player_move.checkVehicles), props are still pushed
    try {
      S.collider.setSolverGroups(physics.mask([GR.PLAYER], [GR.TERRAIN, GR.STATIC, GR.PROP]));
    } catch (_) {
      /* older Rapier */
    }
    const ctl = physics.world.createCharacterController(C.SKIN);
    S.controller = ctl;
    ctl.setUp({ x: 0, y: 1, z: 0 });
    ctl.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    ctl.setMinSlopeSlideAngle((44 * Math.PI) / 180);
    ctl.setApplyImpulsesToDynamicBodies(true);
    ctl.setCharacterMass(75);
    applyShape(this);
    G.entities.add(this);
    if (G.debug && G.debug.register) G.debug.register('playerState', () => ({
      state: this.state,
      grounded: this.grounded,
      speed: Math.hypot(this.velocity.x, this.velocity.z),
      vy: S.vy,
      platform: !!S.platform,
      crouching: this.crouching,
      aiming: this.aiming,
      stamina: this.stamina,
      oxygen: this.oxygen,
      anim: S.animState,
      ragdoll: ragdollActive(),
      flow: S.flowStep,
    }));

    G.events.on('weapon:fire', onWeaponFire);
    // explosivePunch (G.combat.melee blows up the player's hits): the puncher is spared
    G.events.on('stimulus', (e) => {
      if (e && e.kind === 'melee' && e.source === this && this.abilities.explosivePunch) S.punchGuard = 0.3;
    });
    G.save.register('player', {
      save: () => this._savePosition({ health: this.health, armor: this.armor, look: captureLook(this) }),
      load: (d) => {
        // the look first: it is valid even when the position is not
        S.savedLook = d && d.look && typeof d.look === 'object' ? d.look : null;
        if (S.savedLook) applyLook(this, S.savedLook);
        if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return;
        S.saved = d;
        if (G.ready) this._applySave();
      },
    });
    G.events.on('game:new', () => {
      S.saved = null;
      S.savedLook = null;
      lastSafe.valid = false;
      removeRagdoll();
      hideParachute();
      if (this.vehicle) this.exitVehicle({ instant: true });
      this.health = this.maxHealth;
      this.armor = 0;
      this.stamina = 1;
      this.oxygen = 1;
      this.alive = true;
      S.flowStep = 0;
      if (S.collider) {
        S.collider.setEnabled(true);
        S.collider.setCollisionGroups(S.moveGroups);
      }
      if (this.scale !== 1) this.setScale(1);
      this.setState('foot');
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
    const useSafe = () => {
      if (lastSafe.valid) {
        x = lastSafe.x;
        y = lastSafe.y;
        z = lastSafe.z;
        yaw = lastSafe.yaw;
      } else y = NaN;
    };
    if (v && v.pos) {
      const g = world && world.groundAt ? world.groundAt(v.pos.x, v.pos.z) : NaN;
      const wl = world && world.waterLevelAt ? world.waterLevelAt(v.pos.x, v.pos.z) : -Infinity;
      const floor = Math.max(Number.isFinite(g) ? g : -Infinity, wl);
      if (Number.isFinite(floor) && v.pos.y - floor < 3) {
        x = v.pos.x;
        z = v.pos.z;
        y = NaN; // snapped to the ground / water surface on load
      } else useSafe();
    } else if (!((this.state === 'foot' && this.grounded && !S.platform) || this.state === 'swim' || this.state === 'sit')) useSafe();
    out.x = x;
    out.y = Number.isFinite(y) ? y : null;
    out.z = z;
    out.yaw = yaw;
    return out;
  },

  _applySave() {
    const d = S.saved;
    if (!d) return false;
    // out-of-world positions (old saves, corruption) fall back to the spawn point
    const world = G.world;
    const inside = !world || !world.inBounds || world.inBounds(d.x, d.z);
    if (this.state === 'dead' || this.state === 'busted' || ragdollActive()) {
      removeRagdoll();
      this.alive = true;
      S.flowStep = 0;
      if (S.collider) S.collider.setEnabled(true);
      this.setState('foot');
    }
    if (!inside || Math.abs(d.x) > C.LIMIT + 64 || Math.abs(d.z) > C.LIMIT + 64) {
      const sp = this._spawnPoint();
      this.teleport(sp.x, sp.y, sp.z, sp.yaw);
    } else this.teleport(d.x, Number.isFinite(d.y) ? d.y + 0.05 : NaN, d.z, d.yaw);
    if (d.health > 0) this.health = Math.min(this.maxHealth, d.health);
    if (d.armor >= 0) this.armor = Math.min(100, d.armor);
    if (S.savedLook) applyLook(this, S.savedLook);
    this.alive = true;
    return true;
  },

  /** true when the player save carried an appearance (older saves keep it in the 'shops' key) */
  get lookSaved() {
    return !!S.savedLook;
  },

  start() {
    // tests start in a fully streamed world; the real boot only requests the chunks here and
    // lets the loading screen run the generation jobs with a progress bar
    S.deferLoad = !G.flags.test;
    try {
      if (!this._applySave()) {
        const sp = this._spawnPoint();
        this.teleport(sp.x, sp.y, sp.z, sp.yaw);
      }
    } finally {
      S.deferLoad = false;
    }
  },

  fixedUpdate(dt) {
    if (!this.body) return;
    prevPos.copy(this.pos);
    if (S.exitGrace > 0) S.exitGrace -= dt;
    if (S.hitCooldown > 0) S.hitCooldown -= dt;
    if (S.punchGuard > 0) S.punchGuard -= dt;
    if (S.inputBlock > 0) S.inputBlock -= dt;
    if (S.fallGrace > 0) S.fallGrace -= dt;
    S.stateTime += dt;
    S.sinceDamage += dt;
    const def = STATES[this.state] || STATES.foot;
    callState(def, 'fixedUpdate', dt, this, this, this.state);
    if (this.yaw > Math.PI || this.yaw < -Math.PI) this.yaw = wrap(this.yaw);
    // aiming / trigger / lock-on (after movement so the facing is current)
    combatTick(this, dt);
    // emotes
    const input = G.input;
    if (this.controlEnabled && this.state === 'foot' && S.inputBlock <= 0 && input.btn('emote').pressed) this.emoteWheel();
    // ---- vitals ----------------------------------------------------------------------------
    if (this.alive) {
      if (S.sinceDamage > 5 && this.health < this.maxHealth * 0.6) this.health = Math.min(this.maxHealth * 0.6, this.health + 4 * dt);
      if (!this.sprinting || this.state !== 'foot') {
        if (S.staminaDelay > 0) S.staminaDelay -= dt;
        else if (this.stamina < 1) this.stamina = Math.min(1, this.stamina + dt / 3.5);
      }
      if (this.state !== 'swim' && this.oxygen < 1) this.oxygen = Math.min(1, this.oxygen + dt / 2);
    }
    if (this.alive && ((this.state === 'foot' && this.grounded && !S.platform) || this.state === 'swim')) {
      lastSafe.x = this.pos.x;
      lastSafe.y = this.pos.y;
      lastSafe.z = this.pos.z;
      lastSafe.yaw = this.yaw;
      lastSafe.valid = true;
    }
  },

  postPhysics() {
    if (this.state === 'foot' && S.platform) followPlatform(this);
  },

  update(dt) {
    const ch = this.character;
    const rdt = Math.min(0.1, G.time.realDt > 0 ? G.time.realDt : dt);
    this._flow(rdt);
    if (!ch) return;
    const st = this.state;
    if (st === 'vehicle') {
      this.renderPos.copy(this.pos);
      enterAnimUpdate(this, dt);
    } else if (ragdollActive() && (st === 'ragdoll' || st === 'dead')) {
      ragdollVisual(this);
    } else {
      const a = G.time.alpha;
      this.renderPos.set(prevPos.x + (this.pos.x - prevPos.x) * a, prevPos.y + (this.pos.y - prevPos.y) * a, prevPos.z + (this.pos.z - prevPos.z) * a);
      if (ch.group.parent === G.scene || !ch.group.parent) {
        ch.group.position.copy(this.renderPos);
        ch.group.rotation.set(0, this.yaw, 0);
        exitBlendUpdate(this, dt);
        // swimming: the capsule floats deep (C.SWIM_DEPTH); lift the body so the crawl lies at the
        // surface and the tread keeps head and shoulders out (diving stays under)
        const lift = st === 'swim' && !S.diving ? (S.animState === 'swim' ? SWIM_LIFT_MOVE : SWIM_LIFT_IDLE) * this.scale : 0;
        S.swimLift = damp(S.swimLift, lift, lift > 0 ? 6 : 10, rdt);
        if (S.swimLift < 0.002) S.swimLift = 0;
        ch.group.position.y += S.swimLift;
      } else S.swimLift = 0;
      this._animate(dt);
    }
    if (ch.group.scale.x !== this.scale && st !== 'vehicle') ch.group.scale.setScalar(this.scale);
    combatVisual(this);
    parachuteVisual(this, dt);
    footsteps(this, dt);
    // custom state per-frame hook
    const def = STATES[st];
    if (def && def.update && !(st in BUILTIN_UPDATE)) callState(def, 'update', dt, this, this, st);
    ch.update(dt);

    // damage flash
    if (S.flash > 0) {
      S.flash = Math.max(0, S.flash - dt * 1.6);
      if (G.renderer && G.renderer.post) G.renderer.post.set('damageFlash', S.flash);
    }
    this._district(dt);
  },

  /** base animation for the built-in on-foot / swimming states */
  _animate(dt) {
    const ch = this.character;
    const st = this.state;
    const hs = Math.hypot(this.velocity.x, this.velocity.z) - (S.platform ? Math.hypot(S.platformVel.x, S.platformVel.z) : 0);
    let want = null;
    if (st === 'foot') {
      if (S.emoteTimer > 0) {
        S.emoteTimer -= dt;
        if (hs > 0.5 || !this.grounded || S.emoteTimer <= 0) S.emoteTimer = 0;
      }
      if (S.emoteTimer <= 0) {
        if (!this.grounded && S.airTime > 0.14) want = S.vy > 0.5 ? 'jump' : S.vy < -17 && S.airTime > 1 ? 'skydive' : 'fall';
        else if (S.pushAnim && hs < 2.5) want = 'push';
        else if (hs > 0.35) want = this.crouching ? 'crouchWalk' : this.sprinting && hs > 6 ? 'sprint' : hs > 3.1 ? 'run' : 'walk';
        else want = this.crouching ? 'crouch' : 'idle';
      }
    } else if (st === 'swim') want = S.diving ? 'dive' : hs > 0.4 ? 'swim' : 'swimIdle';
    if (want && want !== S.animState) setAnim(want);
    charParams.speed = Math.max(0, hs);
    // glance at what the player can interact with
    const it = G.interaction;
    const tgt = it && it.target;
    charParams.lookAt = !this.aiming && tgt && tgt.pos && st === 'foot' && tgt.pos.distanceToSquared(this.pos) < 25 ? tgt.pos : null;
    ch.setParams(charParams);
  },

  _district(dt) {
    S.districtTimer -= dt;
    if (S.districtTimer > 0) return;
    S.districtTimer = 0.5;
    const world = G.world;
    if (!world || !world.districtAt) return;
    const d = world.districtAt(this.pos.x, this.pos.z) || null;
    if (d === S.district) {
      S.districtPending = null;
      return;
    }
    // must stay in the new district for a moment (no flicker along borders)
    if (d !== S.districtPending) {
      S.districtPending = d;
      S.districtPendingT = 0;
      return;
    }
    S.districtPendingT += 0.5;
    if (S.districtPendingT < 1) return;
    S.district = d;
    S.districtPending = null;
    if (d) {
      districtEvent.district = d;
      G.events.emit('player:districtEnter', districtEvent);
      if (G.ui && G.ui.banner && d.name && G.ready && this.alive) G.ui.banner(d.name, d.subtitle || '', { style: 'area', duration: 2.6 });
    }
  },
});

/** states whose per-frame work is done by player.update itself */
const BUILTIN_UPDATE = { foot: 1, swim: 1, climb: 1, vehicle: 1, ragdoll: 1, dead: 1, busted: 1, parachute: 1, cutscene: 1 };



void updateAttackButton;
void setCrouch;

export default player;
