// MUGEN CITY — pedestrian agent (the `Npc` entity): body, locomotion, sidewalk navigation,
// crossings, ragdoll / injury / death, vehicles, hand props, speech. Decisions live in
// npc_brain.js, interactions in npc_talk.js, population in npc.js.
//
// Entity conventions (as the player): `pos` = feet, `yaw` = heading (forward (sin, cos)),
// `character` = createCharacter() instance, `body` = kinematic capsule (CHARACTER group) tagged
// with the entity while on foot, `rag` = dynamic capsule (RAGDOLL group) while tumbling,
// `vehicle` / `seat` while seated (vehicle.enter / exit do the seat bookkeeping).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { C, S, T, KINDS, turnTo, rnd, chance, clamp, groundY, d2, culprit } from './npc_shared.js';
import { pickLine, VOICE_MOOD } from './npc_lines.js';
import { makeProp, releaseProp, UMBRELLA_COLORS } from './npc_props.js';
import * as B from './npc_brain.js';
import { buildInteractions } from './npc_talk.js';

const SHOUT = { flee: 1, scream: 1, gunfire: 1, explosion: 1, dive: 1, burning: 1, corpse: 1, theft: 1, help: 1, robbedAfter: 1, carjacked: 1, fire: 1, call: 0 };
const ANGRY = { angry: 1, attack: 1, retaliate: 1, bump: 1, nudge3: 1, provoke: 1, diveAfter: 1, roadRage: 1, riot: 1, called: 1, followerFight: 1 };
const _rot = { x: 0, y: 0, z: 0, w: 1 };
const _tv = { x: 0, y: 0, z: 0 };
const _q = new THREE.Quaternion();
const _ray = { x: 0, y: 0, z: 0 };
let wallOpts = null;
let capsuleMask = null;
let castOpts = null;
const swOut = { edge: null, s: 0, t: 0, dist: 0, x: 0, y: 0, z: 0 };

/** prop orientations on the right hand anchor (+Z fingers, +Y thumb) */
function orientHandProp(mesh, kind) {
  mesh.position.set(0, 0, 0);
  mesh.rotation.set(0, 0, 0);
  switch (kind) {
    case 'phone':
      mesh.rotation.set(0, 0, Math.PI / 2);
      mesh.position.set(0.01, 0, 0.02);
      break;
    case 'cigarette':
      mesh.position.set(0, 0.01, 0.05);
      break;
    case 'pistol':
      mesh.rotation.set(-Math.PI / 2 + 0.25, 0, 0);
      mesh.position.set(0, 0.02, 0);
      break;
    case 'bat':
      mesh.rotation.set(-Math.PI / 2, 0, 0);
      mesh.position.set(0, 0.04, 0);
      break;
    case 'can':
      mesh.position.set(0, 0.02, 0.03);
      break;
    case 'bag':
      mesh.position.set(0, -0.02, 0);
      break;
    default:
      break;
  }
}

export class Npc {
  constructor(o, look) {
    this.type = 'npc';
    this.seed = o.seed !== undefined ? o.seed >>> 0 : (S.nextSeed = (Math.imul(S.nextSeed, 1664525) + 1013904223) >>> 0);
    this.preset = look.preset;
    this.archetype = look.archetype || 'civilian';
    this.name = o.name || look.name || '通行人';
    this.displayName = this.name;
    this.faction = o.faction || look.faction || 'civilian';
    this.traits = look.traits;
    this.wealth = look.wealth === undefined ? 0.4 : look.wealth;
    this.weapon = o.weapon !== undefined ? o.weapon : look.weapon || null;
    this.pos = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.yaw = Number.isFinite(o.yaw) ? o.yaw : 0;
    this.radius = C.ENT_RADIUS;
    this.height = C.HEIGHT;
    this.alive = true;
    this.maxHealth = o.health > 0 ? o.health : look.health || 100;
    this.health = this.maxHealth;
    this.armor = look.armor || 0;
    this.flammable = true;
    this.onFire = false;
    this.invincible = !!o.invincible;
    /** coarse public state: idle walk run flee attack follow cower ragdoll getup injured vehicle dead */
    this.state = 'idle';
    /** public behaviour name (setBehavior / reactions): wander idle flee attack follow goto cower scripted */
    this.behavior = 'wander';
    /** calm | scared | angry | happy | curious */
    this.mood = 'calm';
    this.target = null;
    this.vehicle = null;
    this.seat = -1;
    this.isWitness = false;
    this.persistent = !!o.persistent;
    this.ambient = !!o.ambient;
    this.hired = false;
    this.leader = null;
    this.group = null;
    this.gender = 'm';
    this.walkSpeed = look.walk || 1.35;
    this.runSpeed = look.run || C.RUN;
    this.spawnTime = G.time.game;
    this.character = G.characters.create(look.char);
    try {
      const a = this.character.getAppearance ? this.character.getAppearance() : null;
      if (a && a.gender) this.gender = a.gender === 'f' ? 'f' : 'm';
    } catch (_) {
      /* appearance unavailable */
    }
    this.voicePitch = 0.88 + ((this.seed >>> 3) % 100) / 380;
    this.body = null;
    this.rag = null;
    // locomotion
    this.moveX = 0;
    this.moveZ = 0;
    this.wantSpeed = 0;
    this.faceYaw = NaN;
    this.arrive = 0.2;
    this.sepX = 0;
    this.sepZ = 0;
    this.avoidT = 0;
    this.avoidSide = this.seed & 1 ? 1 : -1;
    this.blockedT = 0;
    this.prev = new THREE.Vector3();
    this.prevYaw = this.yaw;
    this.far = false;
    this.camDist2 = 0;
    this.tickAcc = 0;
    this.tickPhase = this.seed & 3;
    this.sway = 0;
    // navigation
    this.nav = { mode: 'none', edge: null, s: 0, dir: 1, lat: 0.6, latX: 0, cross: 0, crossT: 0, waitS: 0, fx: 0, fz: 0, ft: 0, path: null, pathI: 0, destX: NaN, destZ: NaN, lastNode: -1 };
    // brain
    this.act = 'stand';
    this.prio = 0;
    this.actT = 0;
    this.actDur = 0;
    this.thinkT = Math.random() * 0.3;
    this.thinkDt = 0;
    this.actP = { x: 0, y: 0, z: 0, from: new THREE.Vector3(), target: null, kind: '', a: 0, b: 0, n: 0, flag: false, fn: null, run: false, stage: 0, react: false, line: null };
    this.base = 'wander';
    this.baseP = { target: null, dist: 2.2, x: 0, z: 0, react: true };
    this.mem = { fear: 0, anger: 0, like: 0, nudges: 0, nudgeT: -99, aggrT: -99, seenCrimeT: -99 };
    this.stimT = new Float32Array(KINDS.length).fill(-99);
    this.call = null;
    this.afterGetUp = null;
    this.sayT = 0;
    this.anim = '';
    this.upper = null;
    this.handKind = null;
    this.handProp = null;
    this.umbrella = null;
    this.umbGrip = null;
    this.ikTarget = null;
    this.lookV = new THREE.Vector3();
    this.looking = null;
    this.lookT = 0;
    // ragdoll / death
    this.ragT = 0;
    this.ragDur = 2;
    this.ragRest = 0;
    this.ragWater = 0;
    this.centerY = 0.88;
    this.corpseT = 0;
    this.corpseFrozen = false;
    this.stimCorpseT = 0;
    this.dropped = false;
    this.deathInfo = null;
    this.visCd = 0;
    this._items = [];
    this._itemDefs = null;
  }

  // =============================================================================================
  // public API
  // =============================================================================================

  /**
   * setBehavior(name, params) — 'wander' | 'idle' {duration} | 'flee' {from, duration} |
   * 'attack' {target, weapon} | 'follow' {target, dist} | 'goto' {pos, run, onArrive} |
   * 'cower' {duration} | 'scripted' {react}. Unknown names → 'wander'.
   */
  setBehavior(name, params) {
    if (!this.alive) return;
    B.setBehavior(this, name, params || null);
  }

  /** goTo(pos, {run, onArrive(npc), stopDist, path}) — walks / runs there (sidewalk path when far). */
  goTo(pos, opts) {
    if (!this.alive || !pos) return;
    const o = opts || {};
    B.setBehavior(this, 'goto', { pos, run: !!o.run, onArrive: o.onArrive || null, stopDist: o.stopDist, path: o.path });
  }

  /** say(textOrCategory, {force, duration, style}) → the text shown (null when skipped). */
  say(text, opts) {
    if (text === null || text === undefined) return null;
    if (!this.alive && text !== 'dying') return null;
    const cat = typeof text === 'string' && B.hasLines(text) ? text : null;
    const line = cat ? pickLine(cat, this) : String(text);
    if (!line) return null;
    const o = opts || null;
    const force = !!(o && o.force);
    const now = G.time.game;
    if (!force) {
      if (now < this.sayT || S.sayTokens < 1) return null;
      const cam = G.camera;
      if (cam && cam.position.distanceToSquared(this.pos) > 42 * 42) return null;
    }
    S.sayTokens = Math.max(0, S.sayTokens - 1);
    this.sayT = now + (force ? 0.5 : 2.8);
    const style = o && o.style ? o.style : cat && SHOUT[cat] ? 'shout' : cat && ANGRY[cat] ? 'angry' : undefined;
    const dur = o && o.duration > 0 ? o.duration : clamp(1.6 + line.length * 0.09, 2, 4.2);
    if (G.ui && G.ui.speechBubble) G.ui.speechBubble(this, line, dur, style ? { style, force } : force ? { force } : undefined);
    const mood = (cat && VOICE_MOOD[cat]) || 'neutral';
    if (G.audio) G.audio.play('voice_' + this.gender + '_' + mood, { pos: this.pos, volume: 0.65, pitch: this.voicePitch });
    return line;
  }

  /** flee(from, duration?) — runs away from an entity or position. */
  flee(from, duration) {
    B.setBehavior(this, 'flee', { from, duration });
  }

  /** attack(target) — fights the target (melee, or the NPC's weapon). */
  attack(target) {
    B.setBehavior(this, 'attack', { target });
  }

  /** follow(target, dist?) — walks after the target. */
  follow(target, dist) {
    B.setBehavior(this, 'follow', { target, dist });
  }

  /** cower(duration?) */
  cower(duration) {
    B.setBehavior(this, 'cower', { duration });
  }

  /** lookAt(entity | position | null, seconds = 2) — turns the head (and body when idle). */
  lookAt(what, seconds) {
    const ch = this.character;
    if (!what) {
      this.looking = null;
      this.lookT = 0;
      ch.setParams({ lookAt: null });
      return;
    }
    let tgt = null;
    if (what.character && what.character.bone) tgt = what.character.bone('head');
    if (!tgt) {
      const p = what.pos || what;
      if (!Number.isFinite(p.x)) return;
      this.lookV.set(p.x, (Number.isFinite(p.y) ? p.y : this.pos.y) + (what.pos ? 1.5 : 0), p.z);
      tgt = this.lookV;
    }
    this.looking = what;
    this.lookT = seconds > 0 ? seconds : 2;
    ch.setParams({ lookAt: tgt });
  }

  /** takeDamage(amount, info) → damage applied. Dies at 0 health (emits `death`). */
  takeDamage(amount, info) {
    if (!this.alive || !(amount > 0) || this.invincible) return 0;
    const inf = info || {};
    let amt = amount;
    if (this.armor > 0 && (inf.type === 'bullet' || inf.type === 'melee')) amt *= 1 - this.armor;
    const a = Math.min(amt, this.health);
    this.health -= a;
    let src = culprit(inf.instigator || inf.source);
    if (this.health <= 0.001) {
      this.health = 0;
      // no instigator (fall, crash, burning out, kill-plane …): blame the recent attacker
      const lh = src ? null : this._recentHit();
      if (lh) src = culprit(lh.instigator);
      this._die(lh && src ? Object.assign({}, inf, { instigator: lh.instigator, lastHit: true }) : inf, src);
      return a;
    }
    B.onHurt(this, a, inf, src);
    return a;
  }

  /** kill(info) — dies at once. */
  kill(info) {
    if (!this.alive) return;
    this.health = 0;
    const inf = info || { type: 'crush' };
    let src = culprit(inf.instigator || inf.source);
    const lh = src ? null : this._recentHit();
    if (lh) src = culprit(lh.instigator);
    this._die(lh && src ? Object.assign({}, inf, { instigator: lh.instigator, lastHit: true }) : inf, src);
  }

  /** combat's `_lastHit` record (combat.js recordHit) when it names an instigator < 12 s ago */
  _recentHit() {
    const lh = this._lastHit;
    if (!lh || !lh.instigator || !(G.time.now - lh.time < 12)) return null;
    return lh;
  }

  /**
   * ragdoll(impulse | {impulse, duration}) — tumbling dynamic body (velocity change m/s), then
   * gets up, stays down injured or (dead) settles as a corpse.
   */
  ragdoll(arg) {
    const imp = arg && arg.impulse ? arg.impulse : arg && Number.isFinite(arg.x) ? arg : null;
    const duration = arg && arg.duration > 0 ? arg.duration : 2.2;
    if (this.vehicle) this.exitVehicle({ eject: true, keepAct: true });
    if (this.alive && this.actP.noRagdoll && this.act === 'scripted') return;
    this._startRagdoll(imp, duration);
  }

  /** ignite(info) — set on fire (G.fire registers the flame and its damage). */
  ignite(info) {
    if (!this.alive || this.onFire) return;
    this.onFire = true;
    if (G.fire && G.fire.ignite) G.fire.ignite(this, { instigator: info && info.instigator });
    B.onIgnite(this);
  }

  /** extinguish() */
  extinguish() {
    this.onFire = false;
  }

  /**
   * enterVehicle(vehicle, seat?, {instant, walk, run}) → true when seated now (or, with `walk`,
   * walking / running to the door first). Seat 0 = driver; default the first free passenger seat.
   */
  enterVehicle(v, seat, opts) {
    if (!this.alive || !v || typeof v.enter !== 'function' || v.wrecked || v.alive === false) return false;
    if (this.vehicle === v) return true;
    if (this.vehicle) this.exitVehicle({ instant: true });
    const o = opts || {};
    let idx = seat;
    if (idx === undefined || idx === null) idx = typeof v.freeSeat === 'function' ? v.freeSeat(true) : 1;
    if (idx === undefined || idx === null || idx < 0) return false;
    if (!o.walk || o.instant || this.state === 'ragdoll' || this.pos.distanceToSquared(v.pos) < 3.2 * 3.2 || this.far) return this._seat(v, idx, o.instant !== false);
    B.setBehavior(this, 'enterVehicle', { target: v, seat: idx, run: o.run !== false });
    return true;
  }

  /** exitVehicle({eject, instant}) → true when the NPC left its vehicle. */
  exitVehicle(opts) {
    const v = this.vehicle;
    if (!v) return false;
    let p = null;
    try {
      p = v.seatOf(this) >= 0 ? v.exit(this, opts || null) : null;
    } catch (_) {
      p = null;
    }
    this._onFoot(p);
    if (!(opts && opts.keepAct)) B.resume(this);
    return true;
  }

  /** hire() / dismiss() — see G.npcs.hire */
  getInteractions(player) {
    return buildInteractions(this, player);
  }

  /** onTap(hit) — looks at the player; the interaction module opens the menu. */
  onTap() {
    if (this.alive && G.player && this.prio < 4 && !this.vehicle) this.lookAt(G.player, 3);
    return false;
  }

  // =============================================================================================
  // body
  // =============================================================================================

  _makeBody() {
    if (this.body || !G.physics || !G.physics.world) return;
    if (capsuleMask === null) {
      // pedestrians steer round props instead of shoving them: an unstoppable kinematic capsule
      // would knock street furniture into the road (props still see them through queries)
      const g = G.physics.GROUPS;
      capsuleMask = G.physics.mask ? G.physics.mask(g.CHARACTER, g.TERRAIN | g.STATIC | g.VEHICLE | g.SENSOR) : 'CHARACTER';
    }
    this.body = G.physics.addBody({
      type: 'kinematic',
      pos: { x: this.pos.x, y: this.pos.y + C.HALF, z: this.pos.z },
      colliders: [G.physics.RAPIER.ColliderDesc.capsule(C.HALF - C.RADIUS, C.RADIUS)],
      groups: capsuleMask,
      entity: this,
    });
  }

  _removeBody() {
    if (!this.body) return;
    try {
      G.physics.remove(this.body);
    } catch (_) {
      /* already gone */
    }
    this.body = null;
  }

  _setCollider(on) {
    const b = this.body;
    if (!b) return;
    try {
      const c = b.collider(0);
      if (c && c.isEnabled() !== !!on) c.setEnabled(!!on);
    } catch (_) {
      /* collider gone */
    }
  }

  _syncBody(teleport) {
    const b = this.body;
    if (!b) return;
    _tv.x = this.pos.x;
    _tv.y = this.pos.y + C.HALF;
    _tv.z = this.pos.z;
    if (teleport) b.setTranslation(_tv, true);
    b.setNextKinematicTranslation(_tv);
  }

  /** place(x, y, z, yaw) — teleports (ground when y is not finite). */
  place(x, y, z, yaw) {
    const gy = Number.isFinite(y) ? y : groundY(x, z, this.pos.y);
    this.pos.set(x, gy, z);
    this.prev.copy(this.pos);
    if (Number.isFinite(yaw)) this.yaw = this.prevYaw = yaw;
    this.velocity.set(0, 0, 0);
    this._syncBody(true);
  }

  // =============================================================================================
  // animation / props
  // =============================================================================================

  /** setAnim(state, fade, params) — base character state (deduplicated) */
  setAnim(name, fade, params) {
    if (this.anim === name && !params) return;
    this.anim = name;
    const ch = this.character;
    if (params) {
      params.fade = fade === undefined ? 0.25 : fade;
      ch.setState(name, params);
    } else ch.setState(name, { fade: fade === undefined ? 0.25 : fade });
  }

  setUpper(name, w) {
    if (this.upper === name) return;
    this.upper = name;
    this.character.setUpper(name, w === undefined ? 1 : w);
  }

  /** hold(kind | null, color?) — hand prop on the right hand */
  hold(kind, color) {
    if (this.handKind === kind) return;
    if (this.handProp) {
      try {
        this.character.detach(this.handProp);
      } catch (_) {
        releaseProp(this.handProp);
      }
      this.handProp = null;
    }
    this.handKind = kind || null;
    if (!kind) return;
    const m = makeProp(kind, color);
    if (!m) return;
    orientHandProp(m, kind);
    try {
      this.character.attach(m, 'handR');
      this.handProp = m;
    } catch (_) {
      this.handProp = null;
    }
  }

  /** umbrella on / off (right hand by IK, canopy over the head) */
  setUmbrella(on) {
    const ch = this.character;
    if (on && !this.umbrella) {
      const col = UMBRELLA_COLORS[this.seed % UMBRELLA_COLORS.length];
      const m = makeProp('umbrella', col);
      if (!m) return;
      if (!this.umbGrip) {
        this.umbGrip = new THREE.Object3D();
        // right hand (character -x), in front of the chest; the shaft leans back over the head
        this.umbGrip.position.set(-0.1, 1.12, 0.24);
      }
      m.position.set(-0.1, 1.12, 0.24);
      m.rotation.set(-0.2, 0, -0.12);
      ch.group.add(m);
      ch.group.add(this.umbGrip);
      this.umbrella = m;
      if (this.handKind) this.hold(null);
      ch.setIK('handR', this.umbGrip, 1);
    } else if (!on && this.umbrella) {
      releaseProp(this.umbrella);
      if (this.umbGrip && this.umbGrip.parent) this.umbGrip.parent.remove(this.umbGrip);
      this.umbrella = null;
      ch.setIK('handR', null);
    }
  }

  /** IK target in front of the face (filming / photos with the phone) */
  setFilming(on) {
    const ch = this.character;
    if (on) {
      if (!this.ikTarget) {
        this.ikTarget = new THREE.Object3D();
        this.ikTarget.position.set(-0.06, 1.42, 0.36);
      }
      if (!this.ikTarget.parent) ch.group.add(this.ikTarget);
      this.hold('phone');
      if (this.handProp) this.handProp.rotation.set(Math.PI / 2, 0, 0);
      ch.setIK('handR', this.ikTarget, 1);
      ch.setIK('handL', this.ikTarget, 0.6);
    } else if (this.ikTarget && this.ikTarget.parent) {
      this.ikTarget.parent.remove(this.ikTarget);
      ch.setIK('handR', null);
      ch.setIK('handL', null);
      if (this.handKind === 'phone') this.hold(null);
    }
  }

  // =============================================================================================
  // navigation (sets moveX / moveZ / wantSpeed; the locomotion integrates)
  // =============================================================================================

  stop() {
    this.wantSpeed = 0;
    this.moveX = this.pos.x;
    this.moveZ = this.pos.z;
  }

  /** snapToGraph(maxDist) → true when the NPC now follows a sidewalk edge */
  snapToGraph(maxDist) {
    const R = G.roads;
    const nav = this.nav;
    nav.cross = 0;
    nav.path = null;
    if (R && R.nearestSidewalk && R.sidewalkGraph && R.sidewalkGraph.edges.length) {
      const r = R.nearestSidewalk(this.pos.x, this.pos.z, maxDist || 30, swOut);
      if (r && r.edge && r.edge.type === 'sidewalk') {
        nav.mode = 'graph';
        nav.edge = r.edge;
        nav.s = r.s;
        R.sidewalkPoint(r.edge, r.s, T.p);
        const fx = Math.sin(this.yaw);
        const fz = Math.cos(this.yaw);
        nav.dir = T.p.dx * fx + T.p.dz * fz >= 0 ? 1 : -1;
        this._pickLat();
        return true;
      }
    }
    nav.mode = 'free';
    nav.ft = 0;
    return false;
  }

  _pickLat() {
    const nav = this.nav;
    const seg = nav.edge && nav.edge.segment;
    const w = seg && seg.sidewalkWidth > 0 ? seg.sidewalkWidth : 2.6;
    const half = Math.max(0, w * 0.5 - 0.42);
    // keep left (Japan), with variety
    nav.lat = half * (chance(0.78) ? rnd(0.15, 1) : rnd(-1, 0));
    nav.latX = rnd(-0.7, 0.7);
  }

  _edgeLen(e) {
    return e.length || 0;
  }

  /** wander along the graph (or freely); returns 'wait' while waiting at a crossing */
  navWander(speed, think) {
    const nav = this.nav;
    if (nav.mode === 'graph' && nav.edge) return this._navGraph(speed, think, null);
    if (nav.mode !== 'free') {
      if (think) this.snapToGraph(30);
      if (nav.mode !== 'free') return null;
    }
    this._navFree(speed, think);
    return null;
  }

  /** flee from (fx, fz): along sidewalks when not too close, else straight away */
  navFlee(fx, fz, speed, think) {
    const nav = this.nav;
    const dx = this.pos.x - fx;
    const dz = this.pos.z - fz;
    const dist = Math.hypot(dx, dz) || 1;
    if (nav.mode === 'graph' && nav.edge && dist > 7) {
      if (think) {
        const R = G.roads;
        R.sidewalkPoint(nav.edge, nav.s, T.p2);
        const tx = T.p2.dx * nav.dir;
        const tz = T.p2.dz * nav.dir;
        if ((tx * dx + tz * dz) / dist < -0.35) nav.dir = -nav.dir;
      }
      nav.cross = nav.cross === 1 ? 2 : nav.cross;
      this.fleeX = fx;
      this.fleeZ = fz;
      this._navGraph(speed, think, this);
      return;
    }
    if (think || nav.mode !== 'flee') {
      if (nav.mode !== 'flee') nav.mode = 'flee';
      // straight away with a little jitter, bending around water / walls
      let ang = Math.atan2(dx, dz) + rnd(-0.35, 0.35);
      for (let k = 0; k < 5; k++) {
        const tx = this.pos.x + Math.sin(ang) * 9;
        const tz = this.pos.z + Math.cos(ang) * 9;
        if (this._freeOk(tx, tz, true)) {
          nav.fx = tx;
          nav.fz = tz;
          break;
        }
        ang += (k & 1 ? 1 : -1) * (0.6 + k * 0.4);
      }
    }
    this.moveX = nav.fx;
    this.moveZ = nav.fz;
    this.wantSpeed = speed;
  }

  /** go to (x, z) directly (path points first when one is set) */
  navTo(x, z, speed, think, stopDist) {
    const nav = this.nav;
    if (nav.path && nav.pathI < nav.path.length) {
      const p = nav.path[nav.pathI];
      const dd = d2(p.x, p.z, this.pos.x, this.pos.z);
      if (dd < 1.4 * 1.4) nav.pathI++;
      if (nav.pathI < nav.path.length) {
        const q = nav.path[nav.pathI];
        this.moveX = q.x;
        this.moveZ = q.z;
        this.wantSpeed = speed;
        return Math.sqrt(d2(x, z, this.pos.x, this.pos.z));
      }
    }
    const dist = Math.sqrt(d2(x, z, this.pos.x, this.pos.z));
    this.moveX = x;
    this.moveZ = z;
    this.wantSpeed = dist > (stopDist || 0.3) ? speed : 0;
    if (nav.mode === 'graph') nav.mode = 'none';
    return dist;
  }

  /** a free-walk target is acceptable (land, no big step, not a road for calm walkers) */
  _freeOk(x, z, allowRoad) {
    const W = G.world;
    if (!W) return true;
    if (W.inBounds && !W.inBounds(x, z)) return false;
    if (W.isWater && W.isWater(x, z)) return false;
    const gy = groundY(x, z, this.pos.y, true);
    if (Math.abs(gy - this.pos.y) > 3.5) return false;
    if (!allowRoad && G.roads && G.roads.isOnRoad && G.roads.isOnRoad(x, z)) return false;
    return true;
  }

  _navFree(speed, think) {
    const nav = this.nav;
    const dd = d2(nav.fx, nav.fz, this.pos.x, this.pos.z);
    if (think && (nav.ft <= 0 || dd < 0.8 * 0.8)) {
      let ok = false;
      for (let k = 0; k < 5 && !ok; k++) {
        const ang = this.yaw + rnd(-1.5, 1.5) + (k > 2 ? Math.PI : 0);
        const r = rnd(5, 13);
        const tx = this.pos.x + Math.sin(ang) * r;
        const tz = this.pos.z + Math.cos(ang) * r;
        if (this._freeOk(tx, tz, k > 3)) {
          nav.fx = tx;
          nav.fz = tz;
          ok = true;
        }
      }
      if (!ok) {
        nav.fx = this.pos.x - Math.sin(this.yaw) * 4;
        nav.fz = this.pos.z - Math.cos(this.yaw) * 4;
      }
      nav.ft = rnd(8, 16);
    }
    this.moveX = nav.fx;
    this.moveZ = nav.fz;
    this.wantSpeed = speed;
  }

  /** follow the current sidewalk edge; flee (this) → choose edges away from fleeX / fleeZ */
  _navGraph(speed, think, flee) {
    const R = G.roads;
    const nav = this.nav;
    const e = nav.edge;
    if (!R || !e) {
      nav.mode = 'none';
      return null;
    }
    const len = e.length || 0;
    if (nav.cross === 1) {
      // waiting at the kerb for the signal / a gap in the traffic
      R.sidewalkPoint(e, nav.waitS, T.p);
      const tx = T.p.dx * nav.dir;
      const tz = T.p.dz * nav.dir;
      this.moveX = T.p.x + tz * nav.latX;
      this.moveZ = T.p.z - tx * nav.latX;
      const dd = d2(this.moveX, this.moveZ, this.pos.x, this.pos.z);
      this.wantSpeed = dd > 0.3 * 0.3 ? Math.min(speed, 1.2) : 0;
      this.faceYaw = Math.atan2(tx, tz);
      if (think) {
        nav.crossT += this.thinkDt;
        if (flee || this._canCross(e)) {
          nav.cross = 2;
          nav.s = nav.waitS;
        }
      }
      return 'wait';
    }
    const look = clamp(speed * 1.1, 1.1, 3.2);
    let st = nav.s + nav.dir * look;
    if (st > len) st = len;
    else if (st < 0) st = 0;
    R.sidewalkPoint(e, st, T.p);
    const tx = T.p.dx * nav.dir;
    const tz = T.p.dz * nav.dir;
    const lat = nav.cross === 2 || e.type !== 'sidewalk' ? nav.latX : nav.lat + this.sway;
    this.moveX = T.p.x + tz * lat;
    this.moveZ = T.p.z - tx * lat;
    let sp = speed;
    if (nav.cross === 2 && think && e.node !== null && e.node !== undefined && R.crossingState) {
      if (R.crossingState(e.node, e.segment) === 'wait') nav.hurry = true;
    }
    if (nav.cross === 2 && nav.hurry) sp = Math.max(speed, 2.6);
    this.wantSpeed = sp;
    this.faceYaw = NaN;
    // progress along the edge: projection of the position onto the tangent near s
    R.sidewalkPoint(e, nav.s, T.p2);
    const px = this.pos.x - T.p2.x;
    const pz = this.pos.z - T.p2.z;
    const ahead = px * T.p2.dx * nav.dir + pz * T.p2.dz * nav.dir;
    if (ahead > 0) nav.s += nav.dir * Math.min(ahead, 4);
    if (nav.s > len) nav.s = len;
    else if (nav.s < 0) nav.s = 0;
    const atEnd = nav.dir > 0 ? nav.s >= len - 0.25 : nav.s <= 0.25;
    if (atEnd) this._nextEdge(flee);
    return null;
  }

  _canCross(e) {
    const R = G.roads;
    if (e.node !== null && e.node !== undefined && R.crossingState) {
      const st = R.crossingState(e.node, e.segment);
      if (st === 'walk') return true;
      if (st === 'wait') {
        const t = this.traits;
        if (t.lawful < 0.35 && this.nav.crossT > 5 && chance(0.06 + t.drunk * 0.1)) {
          R.sidewalkPoint(e, (e.length || 0) * 0.5, T.p2);
          if (!this._carsNear(T.p2.x, T.p2.z, 30)) {
            this.say('jaywalk');
            return true;
          }
        }
        return false;
      }
    }
    R.sidewalkPoint(e, (e.length || 0) * 0.5, T.p2);
    return !this._carsNear(T.p2.x, T.p2.z, 24);
  }

  /** a moving vehicle approaches (x, z) within r */
  _carsNear(x, z, r) {
    const V = G.vehicles;
    const list = V && V.list;
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v || v.alive === false || !v.pos) continue;
      const sp = Math.abs(v.speed || 0);
      if (sp < 1.5) continue;
      const dx = x - v.pos.x;
      const dz = z - v.pos.z;
      const dd = dx * dx + dz * dz;
      if (dd > r * r) continue;
      if (dd < 9) return true;
      const vel = v.velocity;
      if (vel && vel.x * dx + vel.z * dz > 0) return true;
    }
    return false;
  }

  _nextEdge(flee) {
    const R = G.roads;
    const graph = R.sidewalkGraph;
    const nav = this.nav;
    const e = nav.edge;
    const nid = nav.dir > 0 ? e.b : e.a;
    const node = graph.nodes[nid];
    const wasCross = e.type !== 'sidewalk';
    nav.cross = 0;
    nav.hurry = false;
    if (!node) {
      nav.dir = -nav.dir;
      return;
    }
    const ids = node.edges;
    let best = null;
    let bestW = -1;
    let total = 0;
    const t = this.traits;
    const P = G.player;
    const hasDest = Number.isFinite(nav.destX);
    for (let pass = 0; pass < 2; pass++) {
      let r = pass === 1 ? Math.random() * total : 0;
      for (let i = 0; i < ids.length; i++) {
        const ne = graph.edges[ids[i]];
        if (!ne || (ne === e && ids.length > 1)) continue;
        if (wasCross && ne.type !== 'sidewalk' && ids.length > 2) continue; // no crossing straight after a crossing
        const other = graph.nodes[ne.a === nid ? ne.b : ne.a];
        let w = ne.type === 'sidewalk' ? 1 : ne.type === 'crosswalk' ? 0.6 : 0.1 + 0.3 * (1 - t.lawful);
        if (other) {
          if (flee) {
            const dNow = d2(node.x, node.z, flee.fleeX, flee.fleeZ);
            const dNext = d2(other.x, other.z, flee.fleeX, flee.fleeZ);
            w = dNext > dNow ? 3 + w : 0.05;
          } else if (hasDest) {
            const dNow = d2(node.x, node.z, nav.destX, nav.destZ);
            const dNext = d2(other.x, other.z, nav.destX, nav.destZ);
            w *= dNext < dNow ? 4 : 0.4;
          } else if (P && this.ambient && d2(other.x, other.z, P.pos.x, P.pos.z) > 60 * 60 && d2(other.x, other.z, P.pos.x, P.pos.z) > d2(node.x, node.z, P.pos.x, P.pos.z)) w *= 0.3;
          if (ne.type === 'sidewalk' && ne.length < 1.5) w *= 0.5;
        }
        if (pass === 0) {
          total += w;
          if (w > bestW) {
            bestW = w;
            best = ne;
          }
        } else if ((r -= w) <= 0) {
          best = ne;
          break;
        }
      }
      if (total <= 0) break;
    }
    if (!best) {
      nav.dir = -nav.dir;
      return;
    }
    nav.edge = best;
    nav.dir = best.a === nid ? 1 : -1;
    nav.s = nav.dir > 0 ? 0 : best.length;
    nav.lastNode = nid;
    if (best.type === 'sidewalk') {
      if (!wasCross || chance(0.3)) this._pickLat();
    } else {
      // stop at the kerb first
      const cum = best.cum;
      const n = cum ? cum.length : 0;
      if (best.type === 'crosswalk' && n >= 4) nav.waitS = nav.dir > 0 ? Math.max(0, cum[1] - 0.55) : Math.min(best.length, cum[n - 2] + 0.55);
      else nav.waitS = nav.dir > 0 ? Math.min(0.8, best.length * 0.25) : Math.max(best.length - 0.8, best.length * 0.75);
      nav.cross = flee ? 2 : 1;
      nav.crossT = 0;
      nav.latX = rnd(-0.75, 0.75);
    }
  }

  // =============================================================================================
  // per-tick simulation
  // =============================================================================================

  /** locomotion: steer towards moveX / moveZ at wantSpeed, separation, avoidance, ground */
  _locomote(dt) {
    const v = this.velocity;
    const want = this.wantSpeed;
    let dvx = 0;
    let dvz = 0;
    if (want > 0.01) {
      const dx = this.moveX - this.pos.x;
      const dz = this.moveZ - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > this.arrive) {
        const sp = Math.min(want, (d - this.arrive) * 2.2 + 0.35);
        dvx = (dx / d) * sp;
        dvz = (dz / d) * sp;
        if (this.avoidT > 0) {
          const k = this.avoidSide * Math.min(1.4, sp) * 0.95;
          dvx += (dz / d) * k;
          dvz -= (dx / d) * k;
        }
      }
    }
    if (this.avoidT > 0) this.avoidT -= dt;
    dvx += this.sepX;
    dvz += this.sepZ;
    const accel = (want > 2.5 ? 11 : 6.5) * dt;
    let ax = dvx - v.x;
    let az = dvz - v.z;
    const al = Math.hypot(ax, az);
    if (al > accel) {
      ax *= accel / al;
      az *= accel / al;
    }
    v.x += ax;
    v.z += az;
    v.y = 0;
    const sp = Math.hypot(v.x, v.z);
    const turnRate = want > 2.5 ? 9 : 5.5;
    if (sp > 0.3 && want > 0.01) this.yaw = turnTo(this.yaw, Math.atan2(v.x, v.z), turnRate * dt);
    else if (Number.isFinite(this.faceYaw)) this.yaw = turnTo(this.yaw, this.faceYaw, 4 * dt);
    if (sp < 0.02) {
      v.x = 0;
      v.z = 0;
      this._groundStick(dt);
      return;
    }
    const nx = this.pos.x + v.x * dt;
    const nz = this.pos.z + v.z * dt;
    const gy = groundY(nx, nz, this.pos.y + 0.4, true);
    if (gy - this.pos.y > 0.55 || gy < this.pos.y - 2.5) {
      // a wall / ledge / drop: stop, sidestep
      v.x *= 0.2;
      v.z *= 0.2;
      this.blockedT += dt;
      if (this.avoidT <= 0) {
        this.avoidT = 0.8;
        if (this.blockedT > 1.6) this.avoidSide = -this.avoidSide;
      }
      return;
    }
    this.blockedT = Math.max(0, this.blockedT - dt * 0.5);
    this.pos.x = nx;
    this.pos.z = nz;
    if (gy >= this.pos.y) this.pos.y = gy;
    else this.pos.y = Math.max(gy, this.pos.y - 7 * dt);
    this._vehicleClear();
  }

  /**
   * keeps the capsule out of vehicle boxes: the kinematic body would otherwise shove parked
   * cars around (and get "run over" by the car it pushed).
   */
  _vehicleClear() {
    const V = G.vehicles;
    const list = V && V.list;
    if (!list || list.length === 0) return;
    const r = C.RADIUS + 0.06;
    const vel = this.velocity;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v || !v.pos || !v.def || !v.def.dims) continue;
      const d = v.def.dims;
      const hl = d.length * 0.5 + r;
      const hw = d.width * 0.5 + r;
      const dx = this.pos.x - v.pos.x;
      const dz = this.pos.z - v.pos.z;
      const rr = hl + hw;
      if (dx * dx + dz * dz > rr * rr) continue;
      if (this.pos.y > v.pos.y + d.height + 0.1 || this.pos.y + C.HEIGHT < v.pos.y - 0.8) continue;
      const yaw = Number.isFinite(v.yaw) ? v.yaw : 0;
      const sn = Math.sin(yaw);
      const cs = Math.cos(yaw);
      const lz = dx * sn + dz * cs;
      const lx = dx * cs - dz * sn;
      const px = hw - Math.abs(lx);
      const pz = hl - Math.abs(lz);
      if (px <= 0 || pz <= 0) continue;
      let nx;
      let nz;
      let k;
      if (px < pz) {
        nx = lx >= 0 ? cs : -cs;
        nz = lx >= 0 ? -sn : sn;
        k = px;
      } else {
        nx = lz >= 0 ? sn : -sn;
        nz = lz >= 0 ? cs : -cs;
        k = pz;
      }
      this.pos.x += nx * k;
      this.pos.z += nz * k;
      const vn = vel.x * nx + vel.z * nz;
      if (vn < 0) {
        vel.x -= nx * vn;
        vel.z -= nz * vn;
      }
      if (this.avoidT <= 0 && this.wantSpeed > 0.3) {
        this.avoidT = 0.6;
        this.avoidSide = vel.x * nz - vel.z * nx > 0 ? -1 : 1;
      }
    }
  }

  _groundStick(dt) {
    const gy = groundY(this.pos.x, this.pos.z, this.pos.y + 0.4, true);
    if (gy >= this.pos.y || this.pos.y - gy > 2.5) this.pos.y = gy;
    else this.pos.y = Math.max(gy, this.pos.y - 7 * dt);
  }

  /** forward obstacle probe (statics, props, vehicles) → sidestep */
  _probe() {
    if (this.wantSpeed < 0.4 || !G.physics || !G.physics.raycast) return;
    if (!wallOpts) {
      const g = G.physics.GROUPS;
      wallOpts = { groups: g.STATIC | g.PROP | g.VEHICLE, excludeBody: null };
    }
    const dx = this.moveX - this.pos.x;
    const dz = this.moveZ - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.3) return;
    T.v1.set(this.pos.x, this.pos.y + 0.75, this.pos.z);
    _ray.x = dx / d;
    _ray.y = 0;
    _ray.z = dz / d;
    wallOpts.excludeBody = this.body;
    const hit = G.physics.raycast(T.v1, _ray, this.wantSpeed > 2.5 ? 2.2 : 1.25, wallOpts);
    wallOpts.excludeBody = null;
    if (!hit) return;
    // side: the normal's lateral component decides
    const n = hit.normal;
    const side = n ? n.x * _ray.z - n.z * _ray.x : 0;
    this.avoidSide = side > 0.05 ? -1 : side < -0.05 ? 1 : this.avoidSide;
    this.avoidT = 0.7;
    if (hit.entity && hit.entity.type === 'vehicle' && this.nav.mode === 'graph' && this.blockedT > 2.5) {
      // parked car across the sidewalk: turn back
      this.nav.dir = -this.nav.dir;
      this.blockedT = 0;
    }
  }

  // =============================================================================================
  // ragdoll / injury / death
  // =============================================================================================

  _startRagdoll(imp, duration) {
    const P = G.physics;
    if (!P || !P.world || !P.RAPIER) return;
    this.setUmbrella(false);
    this.setFilming(false);
    this.hold(null);
    this.setUpper(null);
    this.lookAt(null);
    if (!this.rag) {
      if (S.ragdolls >= C.MAX_RAGDOLLS) B.freeRagdollSlot(this);
      if (S.ragdolls >= C.MAX_RAGDOLLS) {
        // no body available: animated knock-down instead
        if (this.alive) {
          this.character.playOneShot('stagger');
          B.setAct(this, 'stand', 2, 1.2);
        }
        return;
      }
      const ch = this.character;
      // start from the visible pose (a frozen corpse keeps its transform)
      let x = this.pos.x;
      let y = this.pos.y + this.centerY + 0.02;
      let z = this.pos.z;
      if (this.corpseFrozen) {
        y = this.pos.y + 0.35;
      }
      _q.setFromAxisAngle(T.v2.set(0, 1, 0), this.yaw);
      if (this.corpseFrozen) _q.copy(ch.group.quaternion);
      _rot.x = _q.x;
      _rot.y = _q.y;
      _rot.z = _q.z;
      _rot.w = _q.w;
      _tv.x = x;
      _tv.y = y;
      _tv.z = z;
      this.rag = P.addBody({
        type: 'dynamic',
        pos: _tv,
        rot: _rot,
        colliders: [P.RAPIER.ColliderDesc.capsule(0.55, 0.24).setFriction(0.9).setRestitution(0.05)],
        mass: 68,
        linearDamping: 0.15,
        angularDamping: 1.2,
        ccd: true,
        canSleep: true,
        groups: 'RAGDOLL',
        entity: this,
      });
      S.ragdolls++;
      _tv.x = this.velocity.x;
      _tv.y = 0;
      _tv.z = this.velocity.z;
      this.rag.setLinvel(_tv, true);
      this.corpseFrozen = false;
      if (ch.group.parent !== G.scene && G.scene) G.scene.add(ch.group);
    }
    const b = this.rag;
    const lv = b.linvel();
    _tv.x = lv.x + (imp ? imp.x || 0 : 0);
    _tv.y = lv.y + (imp ? imp.y || 0 : 0);
    _tv.z = lv.z + (imp ? imp.z || 0 : 0);
    b.setLinvel(_tv, true);
    const ix = imp ? imp.x || 0 : 0;
    const iz = imp ? imp.z || 0 : 0;
    const il = Math.hypot(ix, iz);
    const spin = Math.min(9, 1.2 + il * 0.55);
    const av = b.angvel();
    if (il > 0.1) {
      _tv.x = av.x + (iz / il) * spin;
      _tv.y = av.y + rnd(-1.2, 1.2);
      _tv.z = av.z - (ix / il) * spin;
    } else {
      _tv.x = av.x + rnd(-1.5, 1.5);
      _tv.y = av.y + rnd(-1, 1);
      _tv.z = av.z + rnd(-1.5, 1.5);
    }
    b.setAngvel(_tv, true);
    this._setCollider(false);
    this.ragT = 0;
    this.ragRest = 0;
    this.ragWater = 0;
    this.ragDur = duration > 0 ? duration : 2.2;
    this.state = this.alive ? 'ragdoll' : 'dead';
    this.velocity.set(lv.x, lv.y, lv.z);
    this.setAnim('ragdoll', 0.06);
    this.character.setParams({ tumble: 1, velocity: this.velocity });
    if (this.alive) B.setAct(this, 'ragdoll', 9, 0);
  }

  _removeRagdoll() {
    if (!this.rag) return;
    try {
      G.physics.remove(this.rag);
    } catch (_) {
      /* gone */
    }
    this.rag = null;
    S.ragdolls = Math.max(0, S.ragdolls - 1);
  }

  _tickRagdoll(dt) {
    const b = this.rag;
    if (!b || !b.isValid || !b.isValid()) {
      this.rag = null;
      S.ragdolls = Math.max(0, S.ragdolls - 1);
      this._settle();
      return;
    }
    if (G.physics.keepInWorld) G.physics.keepInWorld(b);
    const t = b.translation();
    this.ragT += dt;
    // held kinematically by something else (UFO tractor beam): our pos was overwritten since
    // the last tick → carry the body along instead of letting it drop out of the beam
    if (this.ragT > 0.05 && (this.pos.x - t.x) * (this.pos.x - t.x) + (this.pos.z - t.z) * (this.pos.z - t.z) + (this.pos.y + this.centerY * 0.35 - t.y) * (this.pos.y + this.centerY * 0.35 - t.y) > 2.25) {
      _tv.x = this.pos.x;
      _tv.y = this.pos.y + this.centerY * 0.35;
      _tv.z = this.pos.z;
      b.setTranslation(_tv, true);
      _tv.x = _tv.y = _tv.z = 0;
      b.setLinvel(_tv, true);
      b.setAngvel(_tv, true);
      this.ragRest = 0;
      this.ragT = Math.min(this.ragT, this.ragDur * 0.5);
      this.heldT = (this.heldT || 0) + dt;
      this.character.setParams({ tumble: 0.6, velocity: this.velocity });
      return;
    }
    this.heldT = 0;
    const lv = b.linvel();
    const av = b.angvel();
    const W = G.world;
    const terrain = W && W.heightAt ? W.heightAt(t.x, t.z) : -Infinity;
    if (Number.isFinite(terrain) && t.y < terrain - 0.6) {
      _tv.x = t.x;
      _tv.y = terrain + 0.6;
      _tv.z = t.z;
      b.setTranslation(_tv, true);
      _tv.x = lv.x * 0.3;
      _tv.y = Math.max(0, lv.y);
      _tv.z = lv.z * 0.3;
      b.setLinvel(_tv, true);
    }
    const wl = W && W.waterLevelAt ? W.waterLevelAt(t.x, t.z) : -Infinity;
    if (Number.isFinite(wl) && t.y < wl + 0.1) {
      const sub = clamp((wl + 0.1 - t.y) / 0.5, 0, 1);
      const m = b.mass();
      _tv.x = -lv.x * 2.5 * m * dt * sub;
      _tv.y = (14.7 * 1.25 * sub - lv.y * 2) * m * dt;
      _tv.z = -lv.z * 2.5 * m * dt * sub;
      b.applyImpulse(_tv, true);
      this.ragWater += dt;
    } else this.ragWater = 0;
    this.pos.set(t.x, t.y - this.centerY * 0.35, t.z);
    this.velocity.set(lv.x, lv.y, lv.z);
    const speed = Math.hypot(lv.x, lv.y, lv.z);
    const spin = Math.hypot(av.x, av.y, av.z);
    if (speed < 0.7 && spin < 1.2) this.ragRest += dt;
    else this.ragRest = 0;
    this.character.setParams({ tumble: clamp(speed / 7 + spin / 8, 0, 1) * (!this.alive && this.ragT > 1.5 ? 0.2 : 1), velocity: this.velocity });
    if (this.alive) {
      if (this.ragWater > 6) {
        this.health = 0;
        this._die({ type: 'drown' }, null);
        return;
      }
      if (this.ragT >= this.ragDur && (this.ragRest > 0.25 || this.ragT > this.ragDur + 1.3) && this.ragWater < 0.5) this._settle();
    } else if (this.ragRest > 1.0 || this.ragT > 9) this._settle();
  }

  /** body at rest → upright group; alive: get up / stay down injured; dead: corpse */
  _settle() {
    let x = this.pos.x;
    let y = this.pos.y;
    let z = this.pos.z;
    let yaw = this.yaw;
    const b = this.rag;
    if (b && b.isValid && b.isValid()) {
      const t = b.translation();
      const q = b.rotation();
      x = t.x;
      z = t.z;
      _q.set(q.x, q.y, q.z, q.w);
      T.v1.set(0, 1, 0).applyQuaternion(_q);
      const hl = Math.hypot(T.v1.x, T.v1.z);
      // head direction = body +Y; the lying poses have the head towards local -Z
      if (hl > 0.3) yaw = Math.atan2(-T.v1.x, -T.v1.z);
      if (!castOpts) {
        const g = G.physics.GROUPS;
        castOpts = { groups: g.TERRAIN | g.STATIC, excludeBody: null };
      }
      T.v2.set(x, t.y + 0.6, z);
      castOpts.excludeBody = b;
      const hit = G.physics.raycast(T.v2, T.down, 3.5, castOpts);
      castOpts.excludeBody = null;
      y = hit ? hit.point.y : groundY(x, z, t.y + 0.4, true);
    } else y = groundY(x, z, y + 0.5, true);
    this._removeRagdoll();
    const ch = this.character;
    ch.group.quaternion.identity();
    ch.group.rotation.set(0, yaw, 0);
    this.pos.set(x, y, z);
    this.prev.copy(this.pos);
    this.yaw = this.prevYaw = yaw;
    this.velocity.set(0, 0, 0);
    this.character.setParams({ tumble: 0 });
    if (!this.alive) {
      this.corpseFrozen = true;
      this.setAnim('lie', 0.25);
      if (ch.setExpression) ch.setExpression('dead', 9999);
      return;
    }
    this._syncBody(true);
    B.afterRagdoll(this);
  }

  /**
   * revive(health?) — a corpse comes back to life (ambulance medics, cheats): gets up with
   * `health` (default 40 %) and wanders off. → true when it was dead. Emits npc:revive {npc}.
   */
  revive(health) {
    if (this.alive || !S.list.includes(this)) return false;
    this.alive = true;
    this.health = Math.max(1, Math.min(this.maxHealth, Number.isFinite(health) ? health : this.maxHealth * 0.4));
    this.mood = 'calm';
    this.deathInfo = null;
    this.corpseT = 0;
    this.corpseFrozen = false;
    this.stimCorpseT = 0;
    this.onFire = false;
    this.behavior = 'wander';
    this.base = 'wander';
    this.lastAttacker = null;
    this.afterGetUp = null;
    S.corpses = Math.max(0, S.corpses - 1);
    try {
      if (this.character.setExpression) this.character.setExpression('pain', 5);
    } catch (_) {
      /* optional */
    }
    if (this.rag) {
      this.state = 'ragdoll'; // settles → afterRagdoll gets it up
    } else {
      const ch = this.character;
      ch.group.quaternion.identity();
      ch.group.rotation.set(0, this.yaw, 0);
      this.pos.y = groundY(this.pos.x, this.pos.z, this.pos.y + 0.5, true);
      this.prev.copy(this.pos);
      this.getUp();
      B.setAct(this, 'getup', 9, 1.15);
      this.say('revived', { force: true });
    }
    G.events.emit('npc:revive', { npc: this });
    return true;
  }

  /** stand up from lying (injured / after ragdoll) */
  getUp() {
    if (!this.alive) return;
    this._setCollider(true);
    this._syncBody(true);
    this.setAnim('idle', 0);
    this.character.playOneShot('getUp');
    this.state = 'getup';
  }

  _die(info, src) {
    if (!this.alive) return;
    const inf = info || {};
    if (this.vehicle) {
      const v = this.vehicle;
      try {
        if (v.seatOf(this) >= 0) {
          const p = v.exit(this, { instant: true });
          if (p) this.pos.copy(p);
        }
      } catch (_) {
        /* vehicle gone */
      }
      this.vehicle = null;
      this.seat = -1;
    }
    this.alive = false;
    this.state = 'dead';
    this.behavior = 'dead';
    this.mood = 'dead';
    this.deathInfo = inf;
    this.corpseT = 0;
    this.stimCorpseT = 1.5;
    this.onFire = false;
    this.setUmbrella(false);
    this.setFilming(false);
    this.hold(null);
    this.setUpper(null);
    this.lookAt(null);
    this._setCollider(false);
    if (this.call) B.cancelCall(this, false);
    S.corpses++;
    B.onDeath(this, inf, src);
    G.events.emit('death', { entity: this, info: inf });
    if (this.rag) return; // keeps tumbling, settles as a corpse
    const ty = inf.type;
    if (ty === 'explosion') {
      const d = inf.dir;
      T.v3.set(d ? d.x : 0, 0, d ? d.z : 0);
      if (T.v3.lengthSq() < 1e-4) T.v3.set(rnd(-1, 1), 0, rnd(-1, 1));
      T.v3.normalize().multiplyScalar(5 + Math.min(8, (inf.impulse || 3000) / 900));
      T.v3.y = 4;
      this._startRagdoll(T.v3, 3);
      return;
    }
    // falls in the direction the blow travels
    const ch = this.character;
    const d = inf.dir;
    if (d && (d.x || d.z)) T.v3.set(d.x, 0, d.z).normalize();
    else T.v3.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.anim = 'die';
    ch.setState('die', { fade: 0.08, dir: T.v3 });
    this.velocity.set(0, 0, 0);
    this.say('dying', { force: false });
  }

  // =============================================================================================
  // vehicles
  // =============================================================================================

  _seat(v, idx, instant) {
    let ok = false;
    try {
      ok = v.enter(this, idx, { instant: !!instant });
    } catch (_) {
      ok = false;
    }
    if (!ok) return false;
    this.vehicle = v;
    this.seat = v.seatOf(this);
    this.state = 'vehicle';
    this.setUmbrella(false);
    this.setFilming(false);
    this.hold(null);
    this.setUpper(null);
    this._removeBody(); // seated occupants need no capsule (re-made on foot)
    this.velocity.set(0, 0, 0);
    this.nav.mode = 'none';
    this.anim = '';
    B.setAct(this, 'vehicle', 9, 0);
    return true;
  }

  /** back on foot at p (the vehicle's exit point) or where the character group stands */
  _onFoot(p) {
    const ch = this.character;
    this.vehicle = null;
    this.seat = -1;
    if (ch.group.parent && G.scene && ch.group.parent !== G.scene) G.scene.add(ch.group);
    const x = p ? p.x : ch.group.position.x;
    const z = p ? p.z : ch.group.position.z;
    const y = groundY(x, z, (p ? p.y : ch.group.position.y) + 0.8, true);
    ch.group.quaternion.identity();
    this.pos.set(x, y, z);
    this.prev.copy(this.pos);
    this.velocity.set(0, 0, 0);
    if (ch.setParams) ch.setParams({ turn: 0, lean: 0 });
    this.state = 'idle';
    this.anim = '';
    this.setAnim('idle', 0.15);
    if (!this.body) this._makeBody();
    this._setCollider(this.alive);
    this._syncBody(true);
    this.nav.mode = 'none';
  }

  _tickVehicle() {
    const v = this.vehicle;
    if (!v || v.alive === false || !v.seatOf || v.seatOf(this) < 0) {
      // the vehicle put us out (explosion, flood) or vanished
      this._onFoot(null);
      if (v && (v.wrecked || v.onFire)) B.react(this, 'flee', v.pos || this.pos, 8);
      else B.resume(this);
      return;
    }
    this.pos.copy(v.pos);
    this.velocity.copy(v.velocity || this.velocity);
    if (v.onFire || v.wrecked || v.flooded || (v.submerged > 0.45 && !(v.def && v.def.class === 'boat'))) {
      const from = T.v3.copy(v.pos);
      this.exitVehicle({ eject: false, keepAct: true });
      B.react(this, 'flee', from, 9);
      this.say('flee');
    }
  }

  // =============================================================================================
  // per-tick / per-frame entry points (called by the npcs system)
  // =============================================================================================

  _tick(dt) {
    if (this.vehicle) {
      this._tickVehicle();
      return;
    }
    if (this.rag) {
      this._tickRagdoll(dt);
      if (this.rag || !this.alive) return;
    }
    if (!this.alive) {
      this.corpseT += dt;
      if (!this.corpseFrozen && this.corpseT > 2.5) {
        this.corpseFrozen = true;
        this.visCd = 0;
        try {
          this.character.setExpression('dead');
        } catch (_) {
          /* optional */
        }
      }
      return;
    }
    this.prev.copy(this.pos);
    this.prevYaw = this.yaw;
    B.tick(this, dt);
    if (this.state === 'ragdoll' || this.vehicle || !this.alive) return;
    this._locomote(dt);
    this._syncBody(false);
  }

  /** per rendered frame: place the group (interpolated) and pose the character */
  _visual(dt, alpha, far) {
    const ch = this.character;
    if (!this.vehicle) {
      const g = ch.group;
      if (this.rag) {
        const b = this.rag;
        if (b.isValid && b.isValid()) {
          const t = b.translation();
          const q = b.rotation();
          _q.set(q.x, q.y, q.z, q.w);
          T.v3.set(0, -this.centerY, 0).applyQuaternion(_q);
          g.position.set(t.x + T.v3.x, t.y + T.v3.y, t.z + T.v3.z);
          g.quaternion.copy(_q);
        }
      } else if (!this.corpseFrozen && this.alive) {
        const a = far ? 1 : alpha;
        g.position.set(this.prev.x + (this.pos.x - this.prev.x) * a, this.prev.y + (this.pos.y - this.prev.y) * a, this.prev.z + (this.pos.z - this.prev.z) * a);
        g.rotation.y = this.prevYaw + ((((this.yaw - this.prevYaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI) * a;
      } else if (!this.alive && !this.corpseFrozen && this.anim === 'die') {
        g.position.copy(this.pos);
        g.rotation.y = this.yaw;
      }
      const vis = !far || this.camDist2 < 60 * 60;
      if (this.handProp) this.handProp.visible = vis;
      if (this.umbrella) this.umbrella.visible = this.camDist2 < 150 * 150;
    }
    if (this.lookT > 0) {
      this.lookT -= dt;
      if (this.lookT <= 0) this.lookAt(null);
    }
    // corpses settle, then pose rarely
    if (this.corpseFrozen) {
      this.visCd -= dt;
      if (this.visCd > 0) return;
      this.visCd = 0.5;
      ch.update(0.5);
      return;
    }
    ch.update(dt);
  }

  /** releases everything (called by G.npcs.despawn) */
  _dispose() {
    this.setUmbrella(false);
    this.setFilming(false);
    this.hold(null);
    if (this.call) B.cancelCall(this, false);
    this._removeRagdoll();
    this._removeBody();
    const g = this.character.group;
    if (g.parent) g.parent.remove(g);
    try {
      this.character.dispose();
    } catch (_) {
      /* already disposed */
    }
  }
}
