// MUGEN CITY — animals (G.animals, order 70).
//
// Rigged land animals (animal_rig.js: one skinned draw call each) living by biome / POI / time
// of day: strays and leashed dogs, cats on walls and roofs in the old town, deer at temples and in
// the forest, foxes, tanuki, rabbits, boars (charge when provoked), monkeys at the onsen, farm
// herds (cows can be tipped, horses ridden, sheep, chickens). Instanced critters (animal_inst.js):
// bird flocks that peck and scatter, koi, jumping fish, dolphins, sharks that attack swimmers far
// out, butterflies by day, fireflies at night. Every land animal / shark is an entity
// (type 'animal', faction 'animal') that flees, fights back, takes damage, ragdolls and dies.
//
//   G.animals.spawn(kind, {pos, yaw, variant, home:{x,z,r}, owner, wild, tame, calm, perch, persistent}) → Animal
//   G.animals.despawn(a), clear(), list, kinds, setDensity(0..1), ambient (bool)
//   G.animals.addFlock(kind, x, z, n, opts) / scatter(x, z, r) / flocks
//   G.animals.leash(npc, kind?) → dog walked by an NPC
//   G.animals.spawnShark(target?) / sharks
//   G.animals.stats(), G.debug.animalStats(), G.debug.animalSheet(opts)

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { createRig, animateRig, disposeRig, SPECIES, SPECIES_KINDS, B, rigSheet } from './animal_rig.js';
import { Critters, BIRDS } from './animal_inst.js';

const MAX_QUADS = 14;
const AMBIENT_MAX = 7;
const DESPAWN = 150;
const COLLIDER_R = 45;
const list = [];
const sharks = [];
const herds = new Map();
const leashes = [];
const warned = new Set();

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const DOWN = { x: 0, y: -1, z: 0 };
const deathEvent = { entity: null, info: null };
let groundOpts = null;
let probeOpts = null;
let tick = 0;
let perf = 0;
let perfAvg = 0;
let soundNames = null;

function rnd(a, b) {
  return a + Math.random() * (b - a);
}
function chance(p) {
  return Math.random() < p;
}
function wrap(a) {
  a %= Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}
function pick(a) {
  return a[(Math.random() * a.length) | 0];
}
function d2(ax, az, bx, bz) {
  return (ax - bx) * (ax - bx) + (az - bz) * (az - bz);
}
function report(err, where) {
  if (G.debug && G.debug.reportError) G.debug.reportError(err, 'animals', where);
  else if (G.debug && G.debug.errors) G.debug.errors.push({ msg: String(err && err.message), stack: String(err && err.stack), system: 'animals', t: G.time.now });
}

function groundY(x, z, ref) {
  const W = G.world;
  if (W && W.groundAt) {
    const y = W.groundAt(x, z, ref);
    if (Number.isFinite(y)) return y;
  }
  _v.set(x, (ref || 0) + 2, z);
  const hit = G.physics && G.physics.raycast ? G.physics.raycast(_v, DOWN, 60, groundOpts) : null;
  return hit ? hit.point.y : ref || 0;
}
function isWater(x, z) {
  return !!(G.world && G.world.isWater && G.world.isWater(x, z));
}
function waterDepth(x, z) {
  const W = G.world;
  if (!W || !W.waterLevelAt) return 0;
  const wl = W.waterLevelAt(x, z);
  if (!Number.isFinite(wl)) return 0;
  return wl - (W.heightAt ? W.heightAt(x, z) : wl);
}

function play(name, pos, volume, pitch) {
  if (!name || !G.audio) return;
  if (soundNames && !soundNames.has(name)) return;
  G.audio.play(name, { pos, volume: volume === undefined ? 0.8 : volume, pitch: pitch || 1 });
}

function bubble(a, text, dur) {
  if (G.ui && G.ui.speechBubble) {
    try {
      G.ui.speechBubble(a, text, dur || 2.2, { force: true });
    } catch (_) {
      /* ui unavailable */
    }
  }
}

/** frustum test (no pop-in for ambient spawns) */
const _frustum = new THREE.Frustum();
const _pm = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
function inView(x, y, z, r) {
  const cam = G.camera;
  if (!cam) return false;
  _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_pm);
  _sphere.center.set(x, y + 0.5, z);
  _sphere.radius = r || 1.5;
  return _frustum.intersectsSphere(_sphere);
}

// ---------------------------------------------------------------------------------------------
// lines (Japanese bubbles)
// ---------------------------------------------------------------------------------------------

const VOICE = {
  dog: { happy: ['ワンッ♪', 'クゥ〜ン', 'ハッハッ♪', 'ワフッ'], bark: ['ワン！ワン！', 'ウゥ〜…ワンッ！', 'ワンワンワン！'], eat: ['ハグハグ…', 'ワフワフ♪'], hurt: ['キャン！'] },
  cat: { happy: ['ゴロゴロ…', 'ニャ〜♪', 'ミャウ'], bark: ['シャーッ！', 'フーッ！'], eat: ['カリカリ…', 'ニャムニャム'], hurt: ['ギャッ！'] },
  fox: { happy: ['コンッ♪', 'ケーン'], bark: ['ケーン！'], eat: ['ハムハム'], hurt: ['ギャン！'] },
  tanuki: { happy: ['キュルル♪'], bark: ['ウーッ'], eat: ['モグモグ'], hurt: ['キュッ！'] },
  deer: { happy: ['ピィ♪', 'キュン'], bark: ['ピャッ！'], eat: ['ムシャムシャ…', 'せんべい♪'], hurt: ['ピィーッ！'], bow: ['ペコリ'] },
  boar: { happy: ['ブフッ'], bark: ['ブゴォッ！', 'フゴフゴ！'], eat: ['ブヒブヒ'], hurt: ['プギーッ！'] },
  rabbit: { happy: ['ぷぅ♪', 'スンスン'], bark: ['ダンッ！'], eat: ['ポリポリ'], hurt: ['キュッ'] },
  monkey: { happy: ['キキッ♪', 'ウキー'], bark: ['キーッ！キーッ！'], eat: ['ウキキ♪'], hurt: ['ギャッ！'], steal: ['ウキャキャ！'] },
  cow: { happy: ['モ〜♪', 'ンモ〜'], bark: ['ブモォ！'], eat: ['モグモグ…'], hurt: ['モ゛ォーッ！'], tipped: ['モ〜〜！？', 'ンモッ！？'] },
  horse: { happy: ['ブルルッ♪', 'ヒヒン♪'], bark: ['ヒヒーン！'], eat: ['モシャモシャ'], hurt: ['ヒヒーンッ！'] },
  sheep: { happy: ['メェ〜♪', 'メェェ'], bark: ['メ゛ェ！'], eat: ['モグモグ'], hurt: ['メ゛ェーッ！'] },
  chicken: { happy: ['コッコッ♪', 'クルル'], bark: ['コケーッ！'], eat: ['コッコッコッ'], hurt: ['コケッ！'] },
  shark: { happy: [''], bark: [''], eat: [''], hurt: [''] },
};
function line(kind, cat) {
  const v = VOICE[kind] || VOICE.dog;
  const arr = v[cat] || v.happy;
  return pick(arr);
}

// ---------------------------------------------------------------------------------------------
// Animal entity
// ---------------------------------------------------------------------------------------------

const PETTABLE = { dog: 1, cat: 1, deer: 1, horse: 1, cow: 1, sheep: 1, rabbit: 1, monkey: 1, chicken: 1, tanuki: 1, fox: 1 };
const FEEDABLE = { dog: 1, cat: 1, deer: 1, horse: 1, cow: 1, sheep: 1, rabbit: 1, monkey: 1, chicken: 1, tanuki: 1, fox: 1, boar: 1 };
const PET_KINDS = { dog: 1, cat: 1, cow: 1, horse: 1, sheep: 1, chicken: 1 };
/** distance at which wild animals bolt from a walking player */
const SHY = { deer: 16, fox: 13, rabbit: 9, tanuki: 9, monkey: 3.5, boar: 0, cat: 2.2, chicken: 2, sheep: 4, horse: 0, cow: 0, dog: 0 };

class Animal {
  constructor(kind, o) {
    const sp = SPECIES[kind];
    this.type = 'animal';
    this.kind = kind;
    this.sp = sp;
    this.name = sp.name;
    this.displayName = sp.name;
    this.faction = 'animal';
    this.pos = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.yaw = Number.isFinite(o.yaw) ? o.yaw : Math.random() * Math.PI * 2;
    this.radius = sp.radius;
    this.height = sp.sh + sp.bh;
    this.alive = true;
    this.maxHealth = o.health > 0 ? o.health : sp.health;
    this.health = this.maxHealth;
    this.mass = sp.mass;
    this.flammable = true;
    this.onFire = false;
    this.variant = Number.isFinite(o.variant) ? o.variant : (Math.random() * sp.coats.length) | 0;
    this.rig = createRig(kind, this.variant);
    this.group = this.rig.mesh;
    this.state = 'idle';
    this.stateT = 0;
    this.stateDur = rnd(2, 6);
    this.speed = 0;
    this.wantSpeed = 0;
    this.wantYaw = this.yaw;
    this.tx = 0;
    this.tz = 0;
    this.home = o.home ? { x: o.home.x, z: o.home.z, r: o.home.r || 20 } : null;
    this.owner = o.owner || null;
    this.friend = null;
    this.friendT = 0;
    this.target = null;
    this.from = new THREE.Vector3();
    this.wild = o.wild !== undefined ? !!o.wild : !!sp.wild;
    this.tame = !!o.tame;
    // calm: never barks at / walks up to the player on its own (tests, scripted scenes)
    this.calm = !!o.calm;
    this.perch = !!o.perch;
    this.persistent = !!o.persistent;
    this.ambient = !!o.ambient;
    this.herd = o.herd || null;
    this.thinkT = Math.random() * 0.3;
    this.probeT = Math.random() * 0.2;
    this.avoidT = 0;
    this.avoidDir = 0;
    this.blocked = 0;
    this.provoked = 0;
    this.charges = 0;
    this.hitCd = 0;
    this.barkT = 0;
    this.sayCd = 0;
    this.fedT = -999;
    this.pettedT = -999;
    this.body = null;
    this.rag = null;
    this.ragT = 0;
    this.corpseT = 0;
    this.tippedT = 0;
    this.far = false;
    this.camD2 = 0;
    this.lastHurtBy = null;
    this.rider = null;
    this._items = [];
    this._defs = null;
    this.vis = true;
  }

  // ---- public ------------------------------------------------------------------------------------
  /** flee(from entity | position, seconds?) */
  flee(from, sec) {
    if (!this.alive || this.state === 'ragdoll' || this.perch) return;
    const p = from && from.pos ? from.pos : from;
    if (p && Number.isFinite(p.x)) this.from.set(p.x, p.y || 0, p.z);
    else this.from.copy(this.pos);
    this.setState('flee', sec || rnd(5, 8));
    if (this.owner) return;
    if (this.sayCd <= 0 && chance(0.35)) this.voice('bark', 0.6);
  }
  /** attack(target) — dogs bite, boars charge (others flee) */
  attack(target) {
    if (!this.alive || !target || !target.pos) return;
    if (this.kind === 'boar' || this.kind === 'dog' || this.kind === 'monkey' || this.kind === 'horse') {
      this.target = target;
      this.charges = 0;
      this.setState(this.kind === 'boar' ? 'charge' : 'attack', this.kind === 'boar' ? 9 : 10);
      this.voice('bark', 1);
    } else this.flee(target);
  }
  /** follow(entity, seconds) — tags along (fed / petted animals) */
  follow(target, sec) {
    if (!this.alive || !target) return;
    this.friend = target;
    this.friendT = sec || 60;
    this.setState('follow', 0);
  }
  setState(s, dur) {
    if (this.state === s && s !== 'flee') {
      if (dur) this.stateDur = Math.max(this.stateDur - this.stateT, dur) + this.stateT;
      return;
    }
    this.state = s;
    this.stateT = 0;
    this.stateDur = dur || 0;
    const r = this.rig;
    r.graze = 0;
    r.peck = 0;
    r.happy = 0;
    if (s === 'sit' || s === 'lie' || s === 'sleep' || s === 'beg') r.pose = s;
    else if (s === 'dead' || s === 'tipped') r.pose = s;
    else r.pose = 'stand';
  }
  voice(cat, vol) {
    if (this.sayCd > 0) return;
    this.sayCd = 2.5;
    const sp = this.sp;
    const txt = line(this.kind, cat);
    if (txt && this.camD2 < 35 * 35) bubble(this, txt, 2);
    if (sp.sound) play(sp.sound, this.pos, vol || 0.8, (sp.pitch || 1) * (cat === 'hurt' ? 1.25 : 1));
    if (cat === 'bark') this.rig.bark = 1;
  }

  takeDamage(amount, info) {
    if (!this.alive || !(amount > 0)) return 0;
    const d = Math.min(amount, this.health);
    this.health -= d;
    const src = info ? info.instigator || info.source : null;
    this.lastHurtBy = src && src.pos ? src : this.lastHurtBy;
    if (this.health <= 0) {
      this.die(info);
      return d;
    }
    this.voice('hurt', 1);
    // a dog bites back only when it was already riled (second hit / barking at the attacker)
    const wasProvoked = this.provoked > 0 || this.state === 'attack' || this.state === 'charge';
    this.provoked = 20;
    const t = info && info.type;
    const big = t === 'explosion' || (t === 'collision' && amount > 12);
    if (big || (t === 'melee' && amount > 25 && this.mass < 30)) this.ragdoll(info);
    if (this.kind === 'shark') return d;
    if (src && src.pos && src !== this) {
      const brave = this.kind === 'boar' || (this.kind === 'dog' && !this.owner && wasProvoked && this.health > this.maxHealth * 0.4) || (this.kind === 'monkey' && chance(0.5)) || (this.kind === 'horse' && chance(0.3));
      if (brave && this.state !== 'ragdoll') this.attack(src);
      else if (this.state !== 'ragdoll') this.flee(src, 10);
    }
    return d;
  }

  die(info) {
    if (!this.alive) return;
    this.alive = false;
    this.health = 0;
    this.state = 'dead';
    this.rig.pose = 'dead';
    this.speed = 0;
    this.corpseT = 0;
    this.voice('hurt', 1);
    const dir = info && info.dir;
    this.rig.deadSide = dir ? (dir.x * Math.cos(this.yaw) - dir.z * Math.sin(this.yaw) > 0 ? -1 : 1) : chance(0.5) ? 1 : -1;
    if (this.kind !== 'shark') this.ragdoll(info, true);
    this._removeCollider();
    if (this.owner) dropLeash(this);
    deathEvent.entity = this;
    deathEvent.info = info || null;
    G.events.emit('death', deathEvent);
    if (G.stats && G.stats.inc) G.stats.inc('animalsKilled', 1);
    const by = info ? info.instigator || info.source : null;
    if (by === G.player && PET_KINDS[this.kind]) {
      if (G.npcs && G.npcs.emit) G.npcs.emit('scream', this.pos, 16, 0.6, G.player);
      if (G.npcs && G.npcs.reputationAdd) {
        const dd = G.world && G.world.districtAt ? G.world.districtAt(this.pos.x, this.pos.z) : null;
        if (dd) G.npcs.reputationAdd(dd.id, -0.06, 'animal');
      }
    }
  }

  /** ragdoll(info, dead) — knocked flying: a dynamic ball carries the body */
  ragdoll(info, dead) {
    if (this.rag || !G.physics || !G.physics.addBody || this.kind === 'shark') {
      if (!dead) this.setState('flee', 6);
      return;
    }
    const R = G.physics.RAPIER;
    if (!R) return;
    const r = Math.max(0.12, Math.min(this.sp.bw, this.sp.bh) * 1.1);
    const y0 = this.pos.y + this.sp.hp * 0.7;
    _v.set(this.pos.x, y0, this.pos.z);
    let body = null;
    try {
      body = G.physics.addBody({ type: 'dynamic', pos: _v, colliders: [R.ColliderDesc.ball(r).setFriction(0.9).setRestitution(0.1)], mass: this.mass, linearDamping: 0.4, angularDamping: 2, groups: G.physics.GROUPS.RAGDOLL, ccd: true });
    } catch (err) {
      report(err, 'ragdoll');
      body = null;
    }
    if (!body) return;
    this._removeCollider();
    const imp = info && info.impulse > 0 ? info.impulse : 0;
    const dir = info && info.dir ? info.dir : null;
    const veh = info && info.source && info.source.type === 'vehicle' ? info.source : null;
    let vx = 0;
    let vy = 2;
    let vz = 0;
    if (veh && veh.velocity) {
      vx = veh.velocity.x * 1.1;
      vz = veh.velocity.z * 1.1;
      vy = 2 + Math.hypot(vx, vz) * 0.35;
    } else if (dir) {
      const k = Math.min(14, imp / Math.max(5, this.mass) + 2);
      vx = dir.x * k;
      vz = dir.z * k;
      vy = 1.5 + k * 0.3;
    }
    if (info && info.type === 'explosion' && info.point) {
      const dx = this.pos.x - info.point.x;
      const dz = this.pos.z - info.point.z;
      const dl = Math.hypot(dx, dz) || 1;
      vx = (dx / dl) * 9;
      vz = (dz / dl) * 9;
      vy = 7;
    }
    body.setLinvel({ x: vx, y: vy, z: vz }, true);
    this.rag = body;
    this.ragT = 0;
    if (this.alive) {
      this.state = 'ragdoll';
      this.rig.pose = 'dead';
      this.rig.deadSide = vx * Math.cos(this.yaw) - vz * Math.sin(this.yaw) > 0 ? -1 : 1;
    }
  }

  _tickRagdoll(dt) {
    const b = this.rag;
    this.ragT += dt;
    let t = null;
    try {
      t = b.translation();
    } catch (_) {
      t = null;
    }
    if (t) {
      // held kinematically (UFO tractor beam): pos overwritten since the last tick → carry the body
      if (this.ragT > 0.05 && d2(this.pos.x, this.pos.z, t.x, t.z) + (this.pos.y + this.sp.hp * 0.7 - t.y) * (this.pos.y + this.sp.hp * 0.7 - t.y) > 2.25) {
        _v.set(this.pos.x, this.pos.y + this.sp.hp * 0.7, this.pos.z);
        b.setTranslation(_v, true);
        _v.set(0, 0, 0);
        b.setLinvel(_v, true);
        b.setAngvel(_v, true);
        this.ragT = Math.min(this.ragT, 0.6);
        return;
      }
      const gy = groundY(t.x, t.z, t.y + 1);
      this.pos.set(t.x, Math.max(gy, t.y - this.sp.hp * 0.7), t.z);
      if (G.physics.keepInWorld) G.physics.keepInWorld(b);
    }
    const lv = b.linvel();
    const sp = Math.hypot(lv.x, lv.y, lv.z);
    if ((this.ragT > 1.2 && sp < 0.4) || this.ragT > 5 || this.pos.y < -30) {
      G.physics.remove(b);
      this.rag = null;
      this.pos.y = groundY(this.pos.x, this.pos.z, this.pos.y + 1);
      if (this.alive) {
        this.rig.pose = 'stand';
        this.setState('flee', 6);
        this.from.copy(this.pos).add(_v.set(rnd(-1, 1), 0, rnd(-1, 1)));
      }
    }
  }

  ignite() {
    if (!this.alive || this.onFire) return;
    this.onFire = true;
    this.fireT = 4;
    this.flee(this.pos, 8);
  }
  extinguish() {
    this.onFire = false;
  }

  // ---- interactions -----------------------------------------------------------------------------
  getInteractions(player) {
    const out = this._items;
    out.length = 0;
    if (!this.alive || this.kind === 'shark') return out;
    const st = this.state;
    if (st === 'flee' || st === 'charge' || st === 'attack' || st === 'ragdoll' || st === 'tipped' || this.rider) return out;
    if (this.wild && !this.tame && this.kind !== 'deer' && this.friend !== player && this.kind !== 'monkey') return out;
    if (!this._defs) this._defs = makeDefs(this);
    const D = this._defs;
    const now = G.time.game;
    if (PETTABLE[this.kind]) out.push(D.pet);
    if (FEEDABLE[this.kind] && now - this.fedT > 90) out.push(D.feed);
    if (this.kind === 'cow' && (st === 'idle' || st === 'graze' || st === 'sleep' || st === 'wander')) out.push(D.tip);
    if ((this.sp.rideable || this.kind === 'cow') && G.player && G.player.registerState && !this.owner) out.push(D.ride);
    void player;
    return out;
  }
  onTap() {
    return false;
  }

  _removeCollider() {
    if (this.body) {
      try {
        G.physics.remove(this.body);
      } catch (_) {
        /* gone */
      }
      this.body = null;
    }
  }
  _makeCollider() {
    if (this.body || !this.alive || this.rag || !G.physics || !G.physics.addBody) return;
    const R = G.physics.RAPIER;
    if (!R) return;
    const sp = this.sp;
    const GR = G.physics.GROUPS;
    try {
      const desc = this.kind === 'shark' ? R.ColliderDesc.capsule(0.9, 0.35).setRotation({ x: 0.7071, y: 0, z: 0, w: 0.7071 }) : R.ColliderDesc.cuboid(Math.max(0.08, sp.bw * 0.95), Math.max(0.1, (sp.hp + sp.bh) * 0.5), Math.max(0.12, sp.L * 0.5 + sp.bh * 0.5)).setTranslation(0, (sp.hp + sp.bh) * 0.5, sp.bh * 0.25);
      this.body = G.physics.addBody({ type: 'kinematic', pos: this.pos, rot: this.yaw, colliders: [desc], entity: this, groups: G.physics.mask(GR.CHARACTER, 0x8000) });
      this.body.userData = this;
    } catch (err) {
      report(err, 'collider');
      this.body = null;
    }
  }
  _syncCollider() {
    const b = this.body;
    if (!b) return;
    _e.set(0, this.yaw, 0);
    _q.setFromEuler(_e);
    b.setNextKinematicTranslation(this.pos);
    b.setNextKinematicRotation(_q);
  }
}

// ---------------------------------------------------------------------------------------------
// interactions
// ---------------------------------------------------------------------------------------------

function facePlayer(a) {
  const P = G.player;
  if (!P || !P.pos) return;
  a.yaw = a.wantYaw = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
  const py = Math.atan2(a.pos.x - P.pos.x, a.pos.z - P.pos.z);
  if (P.state === 'foot') P.yaw = py;
  const ch = P.character;
  if (ch && ch.playOneShot) {
    try {
      ch.playOneShot(a.sp.sh < 0.6 ? 'pickUp' : 'point', { duration: 1.4 });
    } catch (_) {
      /* character busy */
    }
  }
}

function headPos(a, out) {
  out.set(a.pos.x + Math.sin(a.yaw) * a.sp.L * 0.6, a.pos.y + a.sp.sh + a.sp.bh + 0.15, a.pos.z + Math.cos(a.yaw) * a.sp.L * 0.6);
  return out;
}

function pet(a) {
  if (!a.alive) return;
  facePlayer(a);
  a.pettedT = G.time.game;
  const sit = a.kind === 'dog' || a.kind === 'cat' || a.kind === 'monkey' || a.kind === 'fox' || a.kind === 'tanuki';
  a.setState(sit ? (a.kind === 'cat' && chance(0.5) ? 'lie' : 'sit') : 'happy', 3.5);
  a.rig.happy = 1;
  a.rig.lookPitch = -0.35;
  a.sayCd = 0;
  a.voice('happy', 0.7);
  Critters.hearts(headPos(a, _v2), 3);
  if (a.kind === 'deer') setTimeout0(a, 1.2, () => bubble(a, line('deer', 'bow'), 1.5));
  if (a.owner && a.owner.alive && a.owner.say) a.owner.say(pick(['うちの子、かわいいでしょう？', 'なでてもらえて良かったねぇ', '人なつっこいんですよ']), { force: true });
  if (G.stats && G.stats.inc) G.stats.inc('animalsPetted', 1);
  if (G.npcs && G.npcs.emit) G.npcs.emit('emote', a.pos, 10, 0.3, G.player);
  if ((a.kind === 'dog' || a.kind === 'cat') && !a.owner && !a.home) a.follow(G.player, 40);
  events('animal:pet', a);
}

function feed(a) {
  if (!a.alive) return;
  facePlayer(a);
  a.fedT = G.time.game;
  a.sayCd = 0;
  if (a.kind === 'monkey' && chance(0.6)) {
    // the monkey snatches the food and bolts
    a.voice('steal', 1);
    if (G.ui && G.ui.notify) G.ui.notify('サルにエサを奪われた！', { type: 'info', icon: 'warning' });
    a.flee(G.player, 6);
    events('animal:feed', a);
    return;
  }
  const herb = a.kind === 'cow' || a.kind === 'sheep' || a.kind === 'horse' || a.kind === 'deer' || a.kind === 'rabbit';
  a.setState('eat', 3.5);
  a.rig.graze = herb ? 1 : 0.6;
  a.voice('eat', 0.7);
  Critters.hearts(headPos(a, _v2), 2);
  if (G.stats && G.stats.inc) G.stats.inc('animalsFed', 1);
  const follows = !a.owner && (a.kind === 'dog' || a.kind === 'cat' || a.kind === 'deer' || a.kind === 'chicken' || a.kind === 'sheep' || a.kind === 'fox' || a.kind === 'tanuki');
  if (follows) setTimeout0(a, 3.6, () => {
    if (a.alive) {
      a.tame = true;
      a.follow(G.player, a.kind === 'dog' ? 240 : 90);
      if (a.kind === 'deer') bubble(a, line('deer', 'bow'), 1.5);
    }
  });
  events('animal:feed', a);
}

function tip(a) {
  if (!a.alive || a.kind !== 'cow') return;
  facePlayer(a);
  const P = G.player;
  if (P && P.character && P.character.playOneShot) P.character.playOneShot('push', { duration: 0.8 });
  a.rig.deadSide = chance(0.5) ? 1 : -1;
  a.setState('tipped', rnd(4, 6));
  a.sayCd = 0;
  a.voice('tipped', 1);
  if (G.particles) {
    _v.copy(a.pos);
    _v.y += 0.3;
    G.particles.emit('dust', _v, { count: 10, scale: 1.4 });
  }
  if (G.npcs && G.npcs.emit) G.npcs.emit('vandalism', a.pos, 25, 0.3, P);
  if (G.stats && G.stats.inc) G.stats.inc('cowsTipped', 1);
  events('animal:tip', a);
}

const evt = { animal: null };
function events(name, a) {
  evt.animal = a;
  G.events.emit(name, evt);
}

const timers = [];
function setTimeout0(a, sec, fn) {
  timers.push({ a, t: G.time.game + sec, fn });
}
function tickTimers() {
  if (!timers.length) return;
  const now = G.time.game;
  for (let i = timers.length - 1; i >= 0; i--) {
    if (now < timers[i].t) continue;
    const tm = timers[i];
    timers.splice(i, 1);
    if (!list.includes(tm.a)) continue;
    try {
      tm.fn();
    } catch (err) {
      report(err, 'timer');
    }
  }
}

function makeDefs(a) {
  const run = (fn) => () => {
    try {
      fn(a);
    } catch (err) {
      report(err, 'interaction');
    }
  };
  return {
    pet: { id: 'pet', label: 'なでる', icon: 'hand', priority: 3, range: 2.6, action: run(pet) },
    feed: { id: 'feed', label: 'えさをあげる', icon: 'bowl', priority: 2, range: 2.6, action: run(feed) },
    tip: { id: 'tip', label: '牛を倒す', icon: 'push', priority: 1, range: 2.4, hold: 0.5, action: run(tip) },
    ride: { id: 'ride', label: a.kind === 'cow' ? '牛に乗る' : '乗る', icon: 'enter', priority: 1, range: 2.6, action: run(startRide) },
  };
}

// ---------------------------------------------------------------------------------------------
// riding (joke vehicle): a player state that drives the animal with the capsule
// ---------------------------------------------------------------------------------------------

const ride = { animal: null, vy: 0, speed: 0, registered: false };

function registerRide() {
  const P = G.player;
  if (ride.registered || !P || typeof P.registerState !== 'function') return;
  ride.registered = true;
  P.registerState('animalRide', {
    canInterrupt: true,
    enter() {},
    exit(next, player) {
      const a = ride.animal;
      ride.animal = null;
      if (a) {
        a.rider = null;
        a.setState('idle', 2);
      }
      const ch = player && player.character;
      if (ch) {
        if (ch.setParams) ch.setParams({ seat: null });
        if (ch.setState) ch.setState('idle');
      }
      if (G.input && G.input.setActionLabel) G.input.setActionLabel('interact', { visible: true });
    },
    fixedUpdate(dt, player) {
      const a = ride.animal;
      if (!a || !a.alive || a.state === 'ragdoll') {
        player.setState('foot');
        return;
      }
      const inp = G.input;
      const mv = inp && inp.move ? inp.move : { x: 0, y: 0 };
      const sprint = inp && inp.btn && inp.btn('sprint').down;
      const top = a.kind === 'cow' ? 4.5 : sprint ? a.sp.run : a.sp.gait[1] * 0.9;
      const want = Math.max(-1.2, mv.y * top);
      ride.speed += (want - ride.speed) * Math.min(1, dt * (want > ride.speed ? 1.6 : 3));
      const turn = (a.kind === 'cow' ? 1.4 : 2.2) * (0.4 + 0.6 * Math.min(1, Math.abs(ride.speed) / 3 + 0.3));
      a.yaw = wrap(a.yaw - mv.x * turn * dt);
      player.yaw = a.yaw;
      ride.vy = player.grounded ? -2 : ride.vy - 14.7 * dt;
      const dx = Math.sin(a.yaw) * ride.speed * dt;
      const dz = Math.cos(a.yaw) * ride.speed * dt;
      if (isWater(player.pos.x + dx * 8, player.pos.z + dz * 8) && waterDepth(player.pos.x + dx * 8, player.pos.z + dz * 8) > 1) ride.speed *= 0.5;
      player.move(dx, ride.vy * dt, dz, dt);
      a.pos.copy(player.pos);
      a.speed = Math.abs(ride.speed);
      a.rig.speed = ride.speed;
      if (inp && inp.btn && (inp.btn('interact').pressed || inp.btn('enterExit').pressed)) dismount(player);
    },
    update(dt, player) {
      const a = ride.animal;
      if (!a) return;
      const ch = player.character;
      if (!ch) return;
      if (ch.state !== 'ride' && ch.setState) ch.setState('ride');
      if (ch.setParams) ch.setParams({ seat: 'horse', speed: a.speed });
      const sp = a.sp;
      ch.group.position.set(a.group.position.x, a.group.position.y + sp.sh + sp.bh * 0.55 - 0.32, a.group.position.z);
      ch.group.position.x += Math.sin(a.yaw) * sp.L * 0.12;
      ch.group.position.z += Math.cos(a.yaw) * sp.L * 0.12;
      ch.group.rotation.set(0, a.yaw, 0);
    },
  });
}

function startRide(a) {
  const P = G.player;
  if (!P || !a.alive || P.state !== 'foot') return;
  registerRide();
  ride.animal = a;
  ride.speed = 0;
  ride.vy = 0;
  a.rider = P;
  a.friend = null;
  a.setState('ridden', 0);
  P.teleport(a.pos.x, a.pos.y + 0.2, a.pos.z, a.yaw);
  if (!P.setState('animalRide')) {
    a.rider = null;
    ride.animal = null;
    a.setState('idle', 2);
    return;
  }
  a.voice('happy', 0.8);
  if (G.ui && G.ui.notify) G.ui.notify(a.kind === 'cow' ? '牛に乗った！（降りる: 調べる）' : '馬に乗った！ ダッシュで駆け足（降りる: 調べる）', { type: 'info', icon: 'run' });
  if (G.stats && G.stats.inc) G.stats.inc(a.kind === 'cow' ? 'cowRides' : 'horseRides', 1);
  events('animal:ride', a);
}

function dismount(player) {
  const a = ride.animal;
  player.setState('foot');
  if (a) {
    const sx = Math.cos(a.yaw);
    const sz = -Math.sin(a.yaw);
    player.teleport(a.pos.x + sx * 1.2, NaN, a.pos.z + sz * 1.2, a.yaw);
  }
}

// ---------------------------------------------------------------------------------------------
// leashed dogs
// ---------------------------------------------------------------------------------------------

let leashMesh = null;
const LEASH_SEG = 8;
const MAX_LEASH = 3;
const LEASH_W = 0.014;

/** camera-facing ribbons (a 1 px line vanishes on a phone) */
function makeLeashMesh() {
  const g = new THREE.BufferGeometry();
  const vpl = (LEASH_SEG + 1) * 2;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_LEASH * vpl * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const idx = [];
  for (let l = 0; l < MAX_LEASH; l++) {
    for (let i = 0; i < LEASH_SEG; i++) {
      const a = l * vpl + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  g.setIndex(idx);
  g.setDrawRange(0, 0);
  const m = new THREE.MeshBasicMaterial({ color: 0xa01c30, side: THREE.DoubleSide, fog: true });
  leashMesh = new THREE.Mesh(g, m);
  leashMesh.frustumCulled = false;
  leashMesh.name = 'leashes';
  if (G.scene) G.scene.add(leashMesh);
}

function dropLeash(a) {
  const i = leashes.indexOf(a);
  if (i >= 0) leashes.splice(i, 1);
  const o = a.owner;
  a.owner = null;
  if (o) o._dog = null;
  a.home = { x: a.pos.x, z: a.pos.z, r: 25 };
  a.ambient = true;
}

/** leash(npc, kind='dog') → the dog now walked by that NPC (null when impossible) */
function leash(npc, kind) {
  if (!npc || !npc.alive || npc._dog || leashes.length >= MAX_LEASH || !npc.pos) return null;
  const k = kind && SPECIES[kind] ? kind : 'dog';
  const fx = Math.sin(npc.yaw || 0);
  const fz = Math.cos(npc.yaw || 0);
  const a = spawn(k, { pos: { x: npc.pos.x - fx * 1.1 + fz * 0.6, y: NaN, z: npc.pos.z - fz * 1.1 - fx * 0.6 }, yaw: npc.yaw, owner: npc, ambient: true });
  if (!a) return null;
  npc._dog = a;
  leashes.push(a);
  a.setState('leash', 0);
  return a;
}

const _hand = new THREE.Vector3();
const _neck = new THREE.Vector3();
function drawLeashes() {
  if (!leashMesh) return;
  const arr = leashMesh.geometry.attributes.position.array;
  const cam = G.camera;
  let k = 0;
  let n = 0;
  for (const a of leashes) {
    const o = a.owner;
    if (!o || !o.alive || !a.alive || n >= MAX_LEASH) continue;
    const hb = o.character && o.character.bone ? o.character.bone('handR') : null;
    if (hb) hb.getWorldPosition(_hand);
    else _hand.set(o.pos.x, o.pos.y + 0.9, o.pos.z);
    a.rig.bones[B.NECK].getWorldPosition(_neck);
    const dist = _hand.distanceTo(_neck);
    const sag = Math.max(0.05, 1.9 - dist) * 0.35;
    // ribbon side vector: perpendicular to the leash and the view direction
    _v.subVectors(_neck, _hand);
    if (cam) _v2.subVectors(_hand, cam.position);
    else _v2.set(0, 1, 0);
    _v.cross(_v2);
    const l = _v.length();
    if (l > 1e-6) _v.multiplyScalar(LEASH_W / l);
    else _v.set(LEASH_W, 0, 0);
    for (let i = 0; i <= LEASH_SEG; i++) {
      const u = i / LEASH_SEG;
      const x = _hand.x + (_neck.x - _hand.x) * u;
      const z = _hand.z + (_neck.z - _hand.z) * u;
      const y = _hand.y + (_neck.y - _hand.y) * u - Math.sin(u * Math.PI) * sag;
      arr[k++] = x - _v.x;
      arr[k++] = y - _v.y;
      arr[k++] = z - _v.z;
      arr[k++] = x + _v.x;
      arr[k++] = y + _v.y;
      arr[k++] = z + _v.z;
    }
    n++;
  }
  leashMesh.geometry.setDrawRange(0, n * LEASH_SEG * 6);
  if (n) leashMesh.geometry.attributes.position.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------------
// spawning
// ---------------------------------------------------------------------------------------------

function quadCount() {
  let n = 0;
  for (const a of list) if (a.kind !== 'shark') n++;
  return n;
}

function spawn(kind, opts) {
  const o = opts || {};
  let k = kind;
  if (!SPECIES[k]) {
    if (BIRDS[k]) {
      const p = o.pos || (G.player && G.player.pos) || { x: 0, z: 0 };
      return Critters.addFlock(k, p.x, p.z, o.count || 8, o);
    }
    if (k === 'shark') return spawnShark(o.target || G.player, o);
    if (!warned.has(k)) {
      warned.add(k);
      console.warn('[MUGEN] animals.spawn: unknown kind "' + k + '" (dog used)');
    }
    k = 'dog';
  }
  let a;
  try {
    a = new Animal(k, o);
  } catch (err) {
    report(err, 'spawn');
    return null;
  }
  const ref = G.player && G.player.pos ? G.player.pos : _v.set(0, 0, 0);
  const p = o.pos || ref;
  const x = Number.isFinite(p.x) ? p.x : 0;
  const z = Number.isFinite(p.z) ? p.z : 0;
  const y = Number.isFinite(p.y) && o.pos ? p.y : groundY(x, z, (ref.y || 0) + 30);
  a.pos.set(x, y, z);
  a.tx = x;
  a.tz = z;
  if (!a.home && !a.owner && o.bounded !== false) a.home = { x, z, r: o.radius || 30 };
  a.group.position.copy(a.pos);
  a.group.rotation.y = a.yaw;
  if (G.scene) G.scene.add(a.group);
  G.entities.add(a);
  list.push(a);
  if (a.perch) a.setState(chance(0.6) ? 'sleep' : 'sit', rnd(20, 60));
  else if (o.state) a.setState(o.state, o.stateDur || 6);
  G.events.emit('animal:spawn', { animal: a });
  return a;
}

function despawn(a) {
  const i = list.indexOf(a);
  if (i < 0) return;
  list.splice(i, 1);
  const si = sharks.indexOf(a);
  if (si >= 0) sharks.splice(si, 1);
  if (ride.animal === a && G.player && G.player.state === 'animalRide') G.player.setState('foot');
  if (a.owner) dropLeash(a);
  const li = leashes.indexOf(a);
  if (li >= 0) leashes.splice(li, 1);
  a.alive = false;
  a._removeCollider();
  if (a.rag) {
    try {
      G.physics.remove(a.rag);
    } catch (_) {
      /* gone */
    }
    a.rag = null;
  }
  G.entities.remove(a);
  if (a.rig) disposeRig(a.rig);
  if (a.herd) {
    const hi = a.herd.members.indexOf(a);
    if (hi >= 0) a.herd.members.splice(hi, 1);
  }
  G.events.emit('animal:despawn', { animal: a });
}

// ---------------------------------------------------------------------------------------------
// sharks
// ---------------------------------------------------------------------------------------------

function spawnShark(target, o) {
  const T = target && target.pos ? target : G.player;
  if (!T || !T.pos || sharks.length >= 2) return null;
  const a = new SharkProxy(T, o || {});
  list.push(a);
  sharks.push(a);
  G.entities.add(a);
  if (G.ui && G.ui.notify && T === G.player) G.ui.notify('背びれが見える…サメだ！ 早く浅瀬へ！', { type: 'bad', icon: 'warning', duration: 4 });
  G.events.emit('animal:spawn', { animal: a });
  return a;
}

class SharkProxy {
  constructor(target, o) {
    this.type = 'animal';
    this.kind = 'shark';
    this.name = 'サメ';
    this.displayName = 'サメ';
    this.faction = 'animal';
    this.sp = { name: 'サメ', sh: 0, bh: 0.4, hp: 0, bw: 0.4, L: 3, radius: 1, mass: 300, sound: '', health: 220 };
    this.target = target;
    const a0 = Math.random() * Math.PI * 2;
    const R = o.dist || 38;
    this.pos = new THREE.Vector3(target.pos.x + Math.cos(a0) * R, -1.6, target.pos.z + Math.sin(a0) * R);
    this.velocity = new THREE.Vector3();
    this.yaw = Math.atan2(target.pos.x - this.pos.x, target.pos.z - this.pos.z);
    this.radius = 1.2;
    this.alive = true;
    this.health = this.maxHealth = 220;
    this.state = 'circle';
    this.stateT = 0;
    this.circR = R;
    this.circA = a0;
    this.biteCd = 6;
    this.bites = 0;
    this.phase = Math.random() * 6;
    this.body = null;
    this.rig = null;
    this.ambient = true;
    this.camD2 = 0;
    this.lastHurtBy = null;
    this._items = [];
  }
  getInteractions() {
    this._items.length = 0;
    return this._items;
  }
  takeDamage(amount, info) {
    if (!this.alive || !(amount > 0)) return 0;
    const d = Math.min(amount, this.health);
    this.health -= d;
    if (G.particles) G.particles.emit('blood', this.pos, { count: 6 });
    if (this.health <= 0) {
      this.alive = false;
      this.state = 'dead';
      this.stateT = 0;
      this._removeCollider();
      deathEvent.entity = this;
      deathEvent.info = info || null;
      G.events.emit('death', deathEvent);
      if (G.stats && G.stats.inc) G.stats.inc('sharksKilled', 1);
    } else if (this.health < this.maxHealth * 0.45) this.state = 'leave';
    return d;
  }
  flee() {
    this.state = 'leave';
  }
  _removeCollider() {
    if (this.body) {
      try {
        G.physics.remove(this.body);
      } catch (_) {
        /* gone */
      }
      this.body = null;
    }
  }
  _makeCollider() {
    Animal.prototype._makeCollider.call(this);
  }
  _syncCollider() {
    Animal.prototype._syncCollider.call(this);
  }

  /** fixed tick: circle closer, lunge, bite, repeat while the target swims in deep water */
  tick(dt) {
    this.stateT += dt;
    const T = this.target;
    const tp = T && T.pos ? T.pos : null;
    let speed = 4;
    let turnRate = 2.2;
    let tx = this.pos.x + Math.sin(this.yaw) * 10;
    let tz = this.pos.z + Math.cos(this.yaw) * 10;
    let ty = -1.0;
    const deep = tp && T.alive !== false && (T === G.player ? T.state === 'swim' : true) && waterDepth(tp.x, tp.z) > 6;
    if (this.state === 'dead') {
      this.pos.y -= dt * 0.8;
      return this.stateT > 12;
    }
    if (!deep && this.state !== 'leave' && this.stateT > 3) {
      this.state = 'leave';
      this.stateT = 0;
    }
    if (this.state === 'circle' && tp) {
      this.circR = Math.max(5, this.circR - dt * 2.2);
      this.circA += (dt * 6) / Math.max(4, this.circR);
      tx = tp.x + Math.cos(this.circA) * this.circR;
      tz = tp.z + Math.sin(this.circA) * this.circR;
      ty = -0.28; // the dorsal fin cuts the surface
      speed = 6;
      this.biteCd -= dt;
      if (this.biteCd <= 0 && this.circR < 9) {
        this.state = 'lunge';
        this.stateT = 0;
        if (G.audio) G.audio.play('whoosh', { pos: this.pos, volume: 0.7, pitch: 0.6 });
      }
    } else if (this.state === 'lunge' && tp) {
      tx = tp.x;
      tz = tp.z;
      ty = -0.45;
      const dd = d2(this.pos.x, this.pos.z, tp.x, tp.z);
      // fast and agile: a 10 m/s shark turning at 2.2 rad/s orbits a swimmer at 4.5 m and never
      // connects, so the lunge turns hard and slows down for the last metres
      speed = dd < 36 ? 7 : 10;
      turnRate = 5.5;
      if (dd < 3.0 * 3.0) {
        this.bite(T);
        this.state = 'circle';
        this.circR = 14;
        this.biteCd = rnd(5, 8);
      } else if (this.stateT > 4) {
        this.state = 'circle';
        this.circR = 12;
        this.biteCd = 3;
      }
    } else if (this.state === 'leave') {
      speed = 7;
      ty = -2.5;
      if (tp) {
        tx = this.pos.x + (this.pos.x - tp.x);
        tz = this.pos.z + (this.pos.z - tp.z);
      }
      if (!tp || d2(this.pos.x, this.pos.z, tp.x, tp.z) > 120 * 120) return true;
    }
    const want = Math.atan2(tx - this.pos.x, tz - this.pos.z);
    const dy = wrap(want - this.yaw);
    this.yaw = wrap(this.yaw + Math.max(-turnRate * dt, Math.min(turnRate * dt, dy)));
    this.pos.x += Math.sin(this.yaw) * speed * dt;
    this.pos.z += Math.cos(this.yaw) * speed * dt;
    this.pos.y += (ty - this.pos.y) * Math.min(1, dt * 1.5);
    this.velocity.set(Math.sin(this.yaw) * speed, 0, Math.cos(this.yaw) * speed);
    this.speed = speed;
    return false;
  }
  bite(T) {
    this.bites++;
    _v.set(T.pos.x, Math.max(T.pos.y, -0.2), T.pos.z);
    if (G.particles) {
      G.particles.emit('blood', _v, { count: 16 });
      G.particles.emit('splash', _v, { count: 14, scale: 1.2 });
    }
    if (G.audio) {
      G.audio.play('splash', { pos: _v, volume: 1 });
      G.audio.play('hit_body', { pos: _v, volume: 1, pitch: 0.7 });
    }
    _v2.set(Math.sin(this.yaw), 0.2, Math.cos(this.yaw));
    const info = { type: 'melee', source: this, instigator: this, point: _v.clone(), dir: _v2.clone(), impulse: 300 };
    if (G.combat && G.combat.dealDamage) G.combat.dealDamage(T, 28, info);
    else if (T.takeDamage) T.takeDamage(28, info);
    if (G.fx && G.fx.shake && T === G.player) G.fx.shake(0.6);
    G.events.emit('animal:sharkBite', { animal: this, target: T });
  }
  draw() {
    const swimAmp = this.state === 'lunge' ? 0.35 : 0.22;
    Critters.drawShark(this.pos.x, this.pos.y, this.pos.z, this.yaw, this.state === 'dead' ? 0 : 0.0, swimAmp, this.state === 'lunge' ? 9 : 5, this.phase);
    if (this.state === 'dead') return;
    if (this.pos.y > -0.8 && G.particles && Math.random() < 0.15) {
      _v.set(this.pos.x + Math.sin(this.yaw) * 0.4, 0, this.pos.z + Math.cos(this.yaw) * 0.4);
      G.particles.emit('ripple', _v, { count: 1, scale: 0.8 });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// brain + locomotion
// ---------------------------------------------------------------------------------------------

/** idle repertoire per kind: state → weight */
const IDLE = {
  dog: { wander: 4, sit: 2, lie: 1, sniff: 3 },
  cat: { wander: 2, sit: 3, lie: 2, sleep: 2 },
  fox: { wander: 4, sit: 1, sniff: 2 },
  tanuki: { wander: 4, sniff: 3, sit: 1 },
  deer: { wander: 3, graze: 5, lie: 1 },
  boar: { wander: 3, sniff: 5 },
  rabbit: { wander: 3, graze: 4, sit: 2 },
  monkey: { wander: 2, sit: 5, sniff: 1 },
  cow: { wander: 2, graze: 6, lie: 1 },
  horse: { wander: 3, graze: 5 },
  sheep: { wander: 3, graze: 6, lie: 1 },
  chicken: { wander: 4, peck: 5 },
};

function weighted(obj) {
  let tot = 0;
  for (const k in obj) tot += obj[k];
  let r = Math.random() * tot;
  for (const k in obj) if ((r -= obj[k]) <= 0) return k;
  return 'wander';
}

function newIdle(a) {
  const night = isNight();
  if (night && (a.kind === 'cow' || a.kind === 'sheep' || a.kind === 'chicken' || a.kind === 'horse') && chance(0.6)) {
    a.setState(a.kind === 'horse' ? 'idle' : a.kind === 'chicken' ? 'sit' : 'sleep', rnd(20, 50));
    return;
  }
  const s = weighted(IDLE[a.kind] || IDLE.dog);
  switch (s) {
    case 'wander': {
      const h = a.home;
      let ang = Math.random() * Math.PI * 2;
      let dist = rnd(3, 10) * (a.sp.mass > 100 ? 0.7 : 1);
      let bx = a.pos.x;
      let bz = a.pos.z;
      if (h && d2(a.pos.x, a.pos.z, h.x, h.z) > h.r * h.r * 0.5) {
        ang = Math.atan2(h.x - a.pos.x, h.z - a.pos.z) + rnd(-0.5, 0.5);
        dist = Math.min(dist * 1.5, Math.sqrt(d2(a.pos.x, a.pos.z, h.x, h.z)));
      }
      a.tx = bx + Math.sin(ang) * dist;
      a.tz = bz + Math.cos(ang) * dist;
      a.setState('wander', rnd(4, 9));
      break;
    }
    case 'graze':
      a.setState('graze', rnd(5, 14));
      a.rig.graze = 1;
      break;
    case 'peck':
      a.setState('peck', rnd(2, 5));
      break;
    case 'sniff': {
      const ang = a.yaw + rnd(-1, 1);
      a.tx = a.pos.x + Math.sin(ang) * rnd(1.5, 4);
      a.tz = a.pos.z + Math.cos(ang) * rnd(1.5, 4);
      a.setState('sniff', rnd(3, 6));
      break;
    }
    default:
      a.setState(s, rnd(6, 18));
  }
}

function isNight() {
  const h = G.time.hour;
  return h < 5 || h > 19.3;
}

/** decision step (4 Hz near, ~1 Hz far) */
function think(a, dt) {
  const P = G.player;
  const pp = P && P.pos && P.alive !== false ? P.pos : null;
  const st = a.state;
  if (a.sayCd > 0) a.sayCd -= dt;
  if (a.provoked > 0) a.provoked -= dt;
  if (a.onFire) {
    a.fireT -= dt;
    if (a.fireT <= 0) a.onFire = false;
    else if (G.combat && G.combat.dealDamage) G.combat.dealDamage(a, 6 * dt, { type: 'fire', source: a, instigator: a });
  }
  if (st === 'ridden' || st === 'ragdoll' || st === 'dead') return;
  // leashed dog follows its human
  if (a.owner) {
    const o = a.owner;
    if (!o.alive || !G.npcs || !G.npcs.list.includes(o)) {
      dropLeash(a);
      if (o && !o.alive) {
        a.setState('sit', 20);
        a.voice('bark', 1);
      }
      return;
    }
    if (o.state === 'flee' || o.act === 'flee') a.setState('leash', 0);
    else if (st !== 'leash' && st !== 'sit' && st !== 'sniff' && st !== 'happy' && st !== 'eat') a.setState('leash', 0);
    return;
  }
  // player proximity
  if (pp && st !== 'flee' && st !== 'charge' && st !== 'attack') {
    const dd = d2(a.pos.x, a.pos.z, pp.x, pp.z);
    const pv = P.velocity ? Math.hypot(P.velocity.x, P.velocity.z) : 0;
    const veh = P.vehicle;
    if (veh && Math.abs(veh.speed || 0) > 4 && dd < 14 * 14 && a.mass < 120) {
      a.flee(P, 4);
      return;
    }
    let shy = a.tame || a.friend === P ? 0 : SHY[a.kind] || 0;
    if (shy > 0) {
      if (P.crouching && pv < 2) shy *= 0.35;
      else if (pv > 4) shy *= 1.6;
      if (dd < shy * shy) {
        a.flee(P, rnd(5, 9));
        return;
      }
    }
    if (a.kind === 'boar' && !veh && dd < 7 * 7 && (a.provoked > 0 || (isNight() && chance(0.06)) || (pv > 4 && chance(0.04)))) {
      a.attack(P);
      return;
    }
    if (a.kind === 'dog' && !veh && dd < 6 * 6 && st !== 'follow' && !a.calm) {
      const rep = G.npcs && G.npcs.reputation ? G.npcs.reputation(districtId(a)) : 0;
      if ((rep < -0.4 || a.provoked > 0 || (isNight() && chance(0.03))) && a.barkT <= 0) {
        a.barkT = rnd(4, 8);
        a.setState('bark', 2.5);
        a.voice('bark', 1);
      } else if (pv < 0.4 && chance(0.05) && st !== 'happy') {
        // curious: come and sniff the player
        a.tx = pp.x;
        a.tz = pp.z;
        a.setState('approach', 5);
      }
    }
    if (a.kind === 'monkey' && !veh && dd < 3 * 3 && chance(0.02)) {
      a.voice('bark', 0.8);
      a.setState('bark', 1.5);
    }
  }
  if (a.barkT > 0) a.barkT -= dt;
  // follow a friend (fed / petted)
  if (a.friend) {
    a.friendT -= dt;
    if (a.friendT <= 0 || !a.friend.pos || a.friend.alive === false) {
      a.friend = null;
      if (st === 'follow') a.setState('idle', 2);
      a.home = { x: a.pos.x, z: a.pos.z, r: 25 };
    } else if (st !== 'follow' && st !== 'happy' && st !== 'eat' && st !== 'sit' && st !== 'lie') a.setState('follow', 0);
    return;
  }
  // timers
  if (a.stateDur > 0 && a.stateT >= a.stateDur) {
    if (st === 'tipped') {
      a.setState('flee', 4);
      a.from.copy(pp || a.pos);
      a.voice('bark', 1);
      return;
    }
    newIdle(a);
  } else if (st === 'idle' && a.stateT > 2) newIdle(a);
  // bounded: go home when far
  const h = a.home;
  if (h && st !== 'flee' && st !== 'charge' && st !== 'attack' && d2(a.pos.x, a.pos.z, h.x, h.z) > h.r * h.r * 1.3 && st !== 'wander') {
    a.tx = h.x + rnd(-h.r, h.r) * 0.4;
    a.tz = h.z + rnd(-h.r, h.r) * 0.4;
    a.setState('wander', 10);
  }
}

function districtId(a) {
  const d = G.world && G.world.districtAt ? G.world.districtAt(a.pos.x, a.pos.z) : null;
  return d ? d.id : null;
}

/** locomotion per tick: steer toward the state's goal, avoid statics / water, stick to ground */
function locomote(a, dt) {
  const sp = a.sp;
  const st = a.state;
  const r = a.rig;
  a.stateT += dt;
  let speed = 0;
  let goalYaw = a.yaw;
  let hasGoal = false;
  const P = G.player;
  r.lookYaw *= 0.95;
  r.lookPitch *= 0.95;
  r.bark *= Math.max(0, 1 - dt * 3);
  r.peck = st === 'peck' ? 1 : r.peck * 0.9;
  switch (st) {
    case 'wander':
    case 'sniff':
    case 'approach': {
      const dx = a.tx - a.pos.x;
      const dz = a.tz - a.pos.z;
      const dist = Math.hypot(dx, dz);
      const stop = st === 'approach' ? 1.4 + sp.radius : 0.4;
      if (dist > stop) {
        goalYaw = Math.atan2(dx, dz);
        hasGoal = true;
        speed = st === 'sniff' ? sp.walk * 0.6 : st === 'approach' ? sp.walk * 1.2 : sp.walk;
        if (st === 'sniff') r.graze = 0.55;
      } else if (st === 'approach') {
        a.setState(a.kind === 'dog' ? 'beg' : 'sit', 4);
        a.rig.wag = 1;
      } else if (a.stateT > 1) a.stateDur = Math.min(a.stateDur, a.stateT + 0.5);
      break;
    }
    case 'flee': {
      const dx = a.pos.x - a.from.x;
      const dz = a.pos.z - a.from.z;
      goalYaw = Math.atan2(dx, dz);
      hasGoal = true;
      speed = sp.run * (a.health < a.maxHealth * 0.4 ? 0.6 : 1);
      if (a.stateT > a.stateDur) {
        a.setState('idle', 1);
        if (a.home && d2(a.pos.x, a.pos.z, a.home.x, a.home.z) > a.home.r * a.home.r) a.home = { x: a.pos.x, z: a.pos.z, r: a.home.r };
      }
      break;
    }
    case 'leash': {
      const o = a.owner;
      if (!o) break;
      const fx = Math.sin(o.yaw);
      const fz = Math.cos(o.yaw);
      const tx = o.pos.x - fx * 0.5 - fz * 0.75;
      const tz = o.pos.z - fz * 0.5 + fx * 0.75;
      const dx = tx - a.pos.x;
      const dz = tz - a.pos.z;
      const dist = Math.hypot(dx, dz);
      const osp = o.velocity ? Math.hypot(o.velocity.x, o.velocity.z) : 0;
      if (dist > 0.35) {
        goalYaw = Math.atan2(dx, dz);
        hasGoal = true;
        speed = Math.min(sp.run, osp + dist * 1.6);
      } else if (osp < 0.2) {
        goalYaw = o.yaw;
        hasGoal = true;
        if (a.stateT > 3 && chance(0.004)) a.setState('sit', rnd(3, 8));
      }
      if (dist > 4) {
        // yanked along
        a.pos.x += dx * 0.2;
        a.pos.z += dz * 0.2;
      }
      r.graze = osp > 0.3 && osp < 1.6 ? Math.max(0, Math.sin(a.stateT * 0.5)) * 0.4 : 0;
      break;
    }
    case 'follow': {
      const f = a.friend;
      if (!f || !f.pos) break;
      const dx = f.pos.x - a.pos.x;
      const dz = f.pos.z - a.pos.z;
      const dist = Math.hypot(dx, dz);
      const keep = 1.6 + sp.radius;
      if (f.vehicle) {
        if (dist > 30) speed = 0;
      } else if (dist > keep) {
        goalYaw = Math.atan2(dx, dz);
        hasGoal = true;
        speed = Math.min(sp.run, sp.walk + (dist - keep) * 1.4);
        if (dist > 60 && !inView(f.pos.x - Math.sin(f.yaw) * 4, f.pos.y, f.pos.z - Math.cos(f.yaw) * 4, 1)) {
          // catch up out of sight
          a.pos.set(f.pos.x - Math.sin(f.yaw) * 4, NaN, f.pos.z - Math.cos(f.yaw) * 4);
          a.pos.y = groundY(a.pos.x, a.pos.z, f.pos.y + 1);
        }
      } else {
        goalYaw = Math.atan2(dx, dz);
        r.wag = 0.6;
        if (a.stateT > 6 && chance(0.003)) a.setState(a.kind === 'cat' ? 'sit' : 'sit', rnd(2, 4));
      }
      // defend the friend: bite whoever hurt them
      if (a.kind === 'dog' && f === P && G.npcs && G.npcs.attackerOfPlayer) {
        const e = G.npcs.attackerOfPlayer();
        if (e && e.alive && e.pos && d2(e.pos.x, e.pos.z, a.pos.x, a.pos.z) < 25 * 25) a.attack(e);
      }
      break;
    }
    case 'charge':
    case 'attack': {
      const t = a.target;
      if (!t || !t.pos || t.alive === false || (t === P && P.state === 'dead')) {
        a.setState('idle', 2);
        break;
      }
      const dx = t.pos.x - a.pos.x;
      const dz = t.pos.z - a.pos.z;
      const dist = Math.hypot(dx, dz);
      goalYaw = Math.atan2(dx, dz);
      hasGoal = true;
      speed = st === 'charge' ? sp.run : sp.run * 0.85;
      a.hitCd -= dt;
      const reach = sp.radius + (t.radius || 0.4) + 0.35;
      if (dist < reach && a.hitCd <= 0) {
        hitTarget(a, t, dx / (dist || 1), dz / (dist || 1));
        a.hitCd = st === 'charge' ? 1.6 : 1.1;
        if (st === 'charge') {
          a.charges++;
          // run through, turn and come again
          a.tx = a.pos.x + (dx / (dist || 1)) * 8;
          a.tz = a.pos.z + (dz / (dist || 1)) * 8;
        }
      }
      if (a.stateT > a.stateDur || a.charges >= 3 || dist > 45) {
        a.target = null;
        a.setState(a.kind === 'boar' ? 'flee' : 'idle', 4);
        a.from.copy(t.pos);
      }
      break;
    }
    case 'bark':
    case 'happy':
    case 'eat':
    case 'sit':
    case 'beg':
      if (P && P.pos && (st === 'bark' || st === 'happy' || st === 'beg')) {
        goalYaw = Math.atan2(P.pos.x - a.pos.x, P.pos.z - a.pos.z);
        hasGoal = st !== 'happy';
      }
      if (st === 'bark' && Math.sin(a.stateT * 9) > 0.9) r.bark = 1;
      if (st === 'happy' || st === 'beg') r.happy = 1;
      if (st === 'eat') r.graze = a.kind === 'dog' || a.kind === 'cat' ? 0.7 : 1;
      break;
    case 'graze':
      r.graze = 1;
      if (chance(0.01)) {
        a.yaw = wrap(a.yaw + rnd(-0.3, 0.3));
        a.pos.x += Math.sin(a.yaw) * 0.15;
        a.pos.z += Math.cos(a.yaw) * 0.15;
      }
      break;
    default:
      break;
  }
  // turning toward the goal
  if (hasGoal) {
    const turnRate = sp.mass > 100 ? 2.2 : sp.mass > 30 ? 3.2 : 5;
    let gy = goalYaw;
    if (a.avoidT > 0) {
      a.avoidT -= dt;
      gy = wrap(goalYaw + a.avoidDir);
    }
    const dy = wrap(gy - a.yaw);
    const step = Math.max(-turnRate * dt, Math.min(turnRate * dt, dy));
    a.yaw = wrap(a.yaw + step);
    r.turn = step / dt;
    if (Math.abs(dy) > 1.6 && speed > 0) speed *= 0.4;
  } else r.turn *= 0.9;
  a.wantSpeed = speed;
  const acc = speed > a.speed ? (sp.mass > 100 ? 3 : 7) : 9;
  a.speed += Math.max(-acc * dt, Math.min(acc * dt, a.wantSpeed - a.speed));
  if (a.perch) a.speed = 0;
  let sp0 = a.speed;
  if (sp0 > 0.01) {
    // obstacle probe
    a.probeT -= dt;
    if (a.probeT <= 0 && a.body) {
      a.probeT = 0.2;
      _v.set(a.pos.x, a.pos.y + Math.max(0.25, sp.sh * 0.6), a.pos.z);
      _v2.set(Math.sin(a.yaw), 0, Math.cos(a.yaw));
      const hit = G.physics.raycast(_v, _v2, sp.radius + 0.4 + sp0 * 0.35, probeOpts);
      if (hit && (!hit.entity || hit.entity.type !== 'animal')) {
        a.avoidDir = a.avoidDir || (chance(0.5) ? 1.3 : -1.3);
        a.avoidT = 0.8;
        a.blocked += 0.2;
        if (a.blocked > 1.5) {
          a.avoidDir = -a.avoidDir;
          a.blocked = 0;
        }
      } else if (a.avoidT <= 0) {
        a.avoidDir = 0;
        a.blocked = Math.max(0, a.blocked - 0.1);
      }
    }
    const nx = a.pos.x + Math.sin(a.yaw) * sp0 * dt;
    const nz = a.pos.z + Math.cos(a.yaw) * sp0 * dt;
    if (isWater(nx, nz) && waterDepth(nx, nz) > 0.4) {
      a.avoidDir = 2.4;
      a.avoidT = 1;
      sp0 = 0;
      a.speed *= 0.3;
    } else {
      const ny = groundY(nx, nz, a.pos.y + 0.8);
      if (ny - a.pos.y > 0.55 + sp0 * dt) {
        // wall / steep step: turn away
        a.avoidDir = a.avoidDir || (chance(0.5) ? 1.4 : -1.4);
        a.avoidT = 0.9;
        a.speed *= 0.5;
        sp0 = 0;
      } else {
        a.pos.x = nx;
        a.pos.z = nz;
        a.pos.y = ny;
      }
    }
  } else if (!a.perch && (tick & 7) === (a.id & 7)) {
    a.pos.y = groundY(a.pos.x, a.pos.z, a.pos.y + 0.8);
  }
  a.velocity.set(Math.sin(a.yaw) * sp0, 0, Math.cos(a.yaw) * sp0);
  r.speed = sp0;
}

/** an attacking animal connects */
function hitTarget(a, t, dx, dz) {
  const dmg = a.kind === 'boar' ? 22 : a.kind === 'horse' ? 18 : a.kind === 'dog' ? 9 : 6;
  _v.set(t.pos.x, t.pos.y + 0.8, t.pos.z);
  _v2.set(dx, 0.3, dz);
  const info = { type: 'melee', source: a, instigator: a, point: _v.clone(), dir: _v2.clone(), impulse: dmg * 25 };
  if (G.combat && G.combat.dealDamage) G.combat.dealDamage(t, dmg, info);
  else if (t.takeDamage) t.takeDamage(dmg, info);
  if (a.kind === 'boar' || a.kind === 'horse') {
    if (t === G.player && G.player.ragdoll && G.player.state === 'foot') {
      try {
        G.player.ragdoll({ impulse: { x: dx * 6, y: 4, z: dz * 6 }, duration: 1.2 });
      } catch (_) {
        /* refused */
      }
    } else if (t.ragdoll && t.type === 'npc') t.ragdoll({ impulse: { x: dx * 6, y: 3, z: dz * 6 }, duration: 1.5 });
    if (G.fx && G.fx.shake && t === G.player) G.fx.shake(0.4);
  }
  play('hit_body', _v, 0.9, a.kind === 'dog' ? 1.3 : 0.8);
  a.voice('bark', 1);
}

// vehicles run animals over (no physics contact: animal colliders are query-only)
function vehicleHits(a) {
  const V = G.vehicles && G.vehicles.list;
  if (!V || !a.alive || a.state === 'ragdoll' || a.rider || a.perch) return;
  for (let i = 0; i < V.length; i++) {
    const v = V[i];
    if (!v || !v.pos || v.wrecked) continue;
    const spd = v.velocity ? Math.hypot(v.velocity.x, v.velocity.z) : Math.abs(v.speed || 0);
    if (spd < 2.5) continue;
    const dims = v.def && v.def.dims ? v.def.dims : null;
    const hl = dims ? dims.length * 0.5 : 2.2;
    const hw = dims ? dims.width * 0.5 : 0.9;
    const dx = a.pos.x - v.pos.x;
    const dz = a.pos.z - v.pos.z;
    if (dx * dx + dz * dz > (hl + a.radius + 1) * (hl + a.radius + 1)) continue;
    if (Math.abs(a.pos.y - v.pos.y) > 2.5) continue;
    const yaw = Number.isFinite(v.yaw) ? v.yaw : 0;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const lz = dx * fx + dz * fz;
    const lx = dx * fz - dz * fx;
    if (Math.abs(lz) > hl + a.radius * 0.8 || Math.abs(lx) > hw + a.radius * 0.6) continue;
    const dmg = spd * spd * 0.35 * (v.def && v.def.mass ? Math.min(3, v.def.mass / 1200) : 1);
    _v.copy(a.pos);
    _v.y += a.sp.hp;
    const info = { type: 'collision', source: v, instigator: v.driver || null, point: _v.clone(), dir: v.velocity ? v.velocity.clone().normalize() : null, impulse: spd * 60 };
    if (G.combat && G.combat.dealDamage) G.combat.dealDamage(a, dmg, info);
    else a.takeDamage(dmg, info);
    if (a.alive && a.state !== 'ragdoll') a.ragdoll(info);
    play(a.mass > 100 ? 'crash_small' : 'hit_body', _v, 1);
    if (a.mass >= 50 && v.body && v.body.applyImpulse && v.velocity) {
      const m = Math.min(a.mass * spd * 0.9, (v.def && v.def.mass ? v.def.mass : 1200) * spd * 0.45);
      try {
        v.body.applyImpulse({ x: -(v.velocity.x / spd) * m, y: 0, z: -(v.velocity.z / spd) * m }, true);
      } catch (_) {
        /* body gone */
      }
      if (v.takeDamage) v.takeDamage(a.mass * spd * 0.004, { type: 'collision', source: a });
    }
    if (v.driver === G.player && G.police && G.police.reportCrime && PET_KINDS[a.kind]) {
      /* running over livestock / pets is noticed by witnesses (stimulus); no crime by itself */
    }
    return;
  }
}

// ---------------------------------------------------------------------------------------------
// stimuli
// ---------------------------------------------------------------------------------------------

const SCATTER = { gunfire: [45, 1], explosion: [70, 1], honk: [16, 0.7], engineRev: [10, 0.5], crash: [25, 0.8], scream: [14, 0.6], melee: [9, 0.5], throw: [10, 0.6], alarm: [18, 0.6], siren: [12, 0.4], fire: [14, 0.7], bump: [3, 0.4], speeding: [8, 0.5], stunt: [14, 0.6], flash: [10, 0.6], dance: [3, 0.3] };
const FLEE = { gunfire: 50, explosion: 70, crash: 18, scream: 10, melee: 8, throw: 8, honk: 10, alarm: 12, fire: 15, engineRev: 6 };

function onStimulus(s) {
  if (!s || !s.pos || !s.kind) return;
  const sc = SCATTER[s.kind];
  if (sc) Critters.scatterNear(s.pos.x, s.pos.z, Math.min(s.radius || sc[0], sc[0]), sc[1]);
  const fr = FLEE[s.kind];
  const src = s.source && s.source.type === 'vehicle' ? s.source.driver || s.source : s.source;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.alive || a.kind === 'shark' || a.rider) continue;
    const dd = d2(a.pos.x, a.pos.z, s.pos.x, s.pos.z);
    if (s.kind === 'bump' && s.target === a) {
      if (a.kind === 'dog' && !a.owner && a.provoked > 0) a.attack(src || G.player);
      else if (a.kind === 'cow' || a.kind === 'horse' || a.kind === 'sheep') {
        a.voice('bark', 0.7);
        a.flee(s.pos, 2.5);
      } else if (a.kind === 'boar') a.attack(src || G.player);
      else a.flee(s.pos, 4);
      continue;
    }
    if ((s.kind === 'dance' || s.kind === 'emote' || s.kind === 'music') && dd < 9 * 9 && a.kind === 'dog' && !a.owner && a.state !== 'flee') {
      if (s.kind === 'music' && chance(0.3)) {
        a.setState('sit', 4);
        bubble(a, 'ワオ〜ン♪', 2);
      } else {
        a.setState('beg', 3);
        a.rig.wag = 1;
      }
      continue;
    }
    if (!fr) continue;
    const r = Math.min(fr, s.radius > 0 ? s.radius * 1.2 : fr);
    if (dd > r * r) continue;
    if (s.kind === 'honk' && dd > 8 * 8 && a.mass > 100) continue;
    if (a.kind === 'boar' && (s.kind === 'gunfire' || s.kind === 'melee') && dd < 15 * 15 && src && src.pos && chance(0.5)) {
      a.attack(src);
      continue;
    }
    if (a.owner) {
      a.voice('bark', 1);
      continue;
    }
    a.flee(s.pos, s.kind === 'gunfire' || s.kind === 'explosion' ? rnd(8, 12) : rnd(3, 6));
  }
}

function onWeaponFire(e) {
  if (!e || !e.origin || !e.dir) return;
  try {
    Critters.shootRay(e.origin, e.dir, 80);
  } catch (err) {
    report(err, 'shootRay');
  }
}

// ---------------------------------------------------------------------------------------------
// ambient population
// ---------------------------------------------------------------------------------------------

/** ambient kinds by biome (weights) */
const BIOME_KINDS = {
  urban: { dog: 1, cat: 2.5 },
  suburb: { dog: 1.2, cat: 2, tanuki: 0.4 },
  industrial: { dog: 1.5, cat: 1 },
  park: { cat: 1.5, dog: 0.5, rabbit: 0.4 },
  forest: { deer: 2.5, fox: 1, boar: 1, rabbit: 1, tanuki: 0.8, monkey: 0.3 },
  mountain: { deer: 2, fox: 1, boar: 0.8, monkey: 0.6, rabbit: 0.5 },
  snow: { deer: 1, fox: 1.2 },
  farmland: { rabbit: 1.5, fox: 0.6, boar: 0.4, tanuki: 0.6, cat: 0.6 },
  wetland: { deer: 1, tanuki: 0.6 },
  desert: { fox: 0.4 },
  beach: { dog: 0.5 },
  airport: { cat: 0.3 },
};
const BIRD_BIOME = {
  urban: { pigeon: 3, crow: 1.5 },
  suburb: { sparrow: 2.5, crow: 1, pigeon: 1 },
  industrial: { crow: 2, pigeon: 1.5 },
  park: { pigeon: 2.5, sparrow: 2, crow: 1 },
  forest: { crow: 1, sparrow: 1.5 },
  mountain: { crow: 1 },
  farmland: { sparrow: 3, crow: 2 },
  wetland: { sparrow: 1, crow: 1 },
  beach: { seagull: 4 },
  airport: { crow: 1, pigeon: 1 },
  desert: { crow: 1 },
  snow: { crow: 0.5 },
};

const koiPond = { x: 0, z: 0, radius: 0, level: 0 };
const pop = { koiX: 0, koiZ: 0, t: 0, flockT: 0, waterT: 0, insectT: 0, cicadaT: 0, herdT: 0, leashT: 0, perchT: 0, ctx: null, pondId: null, pod: null, sharkT: 0 };

function context(x, z) {
  const W = G.world;
  const biome = W && W.biomeAt ? W.biomeAt(x, z) : 'urban';
  const d = W && W.districtAt ? W.districtAt(x, z) : null;
  return { biome, district: d, type: d ? d.type : null, style: d ? d.style : null, hour: G.time.hour, night: isNight(), rain: G.weather ? G.weather.rainIntensity || 0 : 0 };
}

function ambientTarget(ctx) {
  const base = ctx.biome === 'forest' || ctx.biome === 'mountain' || ctx.biome === 'farmland' || ctx.biome === 'wetland' ? 6 : ctx.biome === 'ocean' || ctx.biome === 'desert' ? 1 : 3.5;
  const rain = ctx.rain > 0.3 ? 0.5 : 1;
  return Math.min(AMBIENT_MAX, Math.round(base * rain * S.density * (G.quality && G.quality.level === 'low' ? 0.6 : 1)));
}

function pickAmbientKind(ctx, x, z) {
  const b = BIOME_KINDS[ctx.biome] || BIOME_KINDS.urban;
  const w = Object.assign({}, b);
  if (ctx.style === 'oldtown') w.cat = (w.cat || 0) + 3;
  if (ctx.style === 'port' || ctx.style === 'fishing') w.cat = (w.cat || 0) + 2;
  if (ctx.night) {
    if (w.boar) w.boar *= 2.5;
    if (w.tanuki) w.tanuki *= 3;
    if (w.fox) w.fox *= 1.6;
    if (w.deer) w.deer *= 0.6;
    if (w.monkey) w.monkey = 0;
  } else {
    if (w.tanuki) w.tanuki *= 0.3;
    if (w.boar) w.boar *= 0.6;
  }
  // monkeys near hot springs
  if (G.world && G.world.poisNear && G.world.poisNear(x, z, 400, 'onsen').length) w.monkey = (w.monkey || 0) + 2;
  let tot = 0;
  for (const k in w) tot += w[k];
  if (tot <= 0) return null;
  return weighted(w);
}

function validGround(x, z, kind) {
  if (isWater(x, z)) return false;
  const W = G.world;
  if (W && W.inBounds && !W.inBounds(x, z)) return false;
  if (kind !== 'dog' && kind !== 'cat' && G.roads && G.roads.isOnRoad && G.roads.isOnRoad(x, z)) return false;
  if (W && W.lotAt) {
    const lot = W.lotAt(x, z);
    if (lot && lot.zone !== 'park' && lot.zone !== 'farm' && lot.zone !== 'parking' && lot.zone !== 'plaza') return false;
  }
  const y = groundY(x, z, 1e4);
  if (G.physics && G.physics.raycast) {
    _v.set(x, y + 25, z);
    const hit = G.physics.raycast(_v, DOWN, 30, groundOpts);
    if (hit && hit.point.y > y + 0.5) return false; // roof / structure above the ground
  }
  return true;
}

function spawnAmbient(ctx) {
  const P = G.player;
  const kind = pickAmbientKind(ctx, P.pos.x, P.pos.z);
  if (!kind) return false;
  for (let tries = 0; tries < 6; tries++) {
    let x;
    let z;
    if ((kind === 'dog' || kind === 'cat') && G.roads && G.roads.randomSidewalkNear && chance(0.6)) {
      const s = G.roads.randomSidewalkNear(P.pos.x, P.pos.z, 25, 75, Math);
      if (!s) continue;
      x = s.x + rnd(-1, 1);
      z = s.z + rnd(-1, 1);
    } else {
      const ang = Math.random() * Math.PI * 2;
      const d = rnd(28, 80);
      x = P.pos.x + Math.sin(ang) * d;
      z = P.pos.z + Math.cos(ang) * d;
    }
    const y = groundY(x, z, P.pos.y + 30);
    if (inView(x, y, z, 1.5) && d2(x, z, P.pos.x, P.pos.z) < 70 * 70) continue;
    if (!validGround(x, z, kind)) continue;
    const group = kind === 'deer' || kind === 'monkey' ? ((Math.random() * 3) | 0) + 1 : kind === 'rabbit' && chance(0.3) ? 2 : 1;
    for (let i = 0; i < group && quadCount() < MAX_QUADS; i++) spawn(kind, { pos: { x: x + rnd(-2, 2), y: NaN, z: z + rnd(-2, 2) }, ambient: true, radius: kind === 'cat' ? 18 : 35 });
    return true;
  }
  return false;
}

/** cats on walls and roofs (old town / residential) */
function spawnPerchCat(ctx) {
  if (!(ctx.style === 'oldtown' || ctx.style === 'residential' || ctx.style === 'fishing') || ctx.night && chance(0.5)) return false;
  const P = G.player;
  if (!G.physics || !G.physics.raycast) return false;
  for (let tries = 0; tries < 16; tries++) {
    const ang = Math.random() * Math.PI * 2;
    const d = rnd(16, 50);
    const x = P.pos.x + Math.sin(ang) * d;
    const z = P.pos.z + Math.cos(ang) * d;
    const gy = groundY(x, z, P.pos.y + 30);
    _v.set(x, gy + 14, z);
    const hit = G.physics.raycast(_v, DOWN, 16, groundOpts);
    if (!hit || !hit.normal || hit.normal.y < 0.62) continue;
    const h = hit.point.y - gy;
    if (h < 1.1 || h > 10) continue;
    if (inView(x, hit.point.y, z, 1)) continue;
    const n = hit.normal;
    const flat = n.y > 0.97;
    // on a pitched roof: face down the slope, body tilted with it
    const c = spawn('cat', { pos: { x, y: hit.point.y + 0.01, z }, yaw: flat ? Math.random() * 6.28 : Math.atan2(n.x, n.z), perch: true, ambient: true, bounded: false });
    if (c && !flat) {
      c.perchTilt = Math.acos(Math.min(1, n.y));
      c.group.rotation.order = 'YXZ';
    }
    return true;
  }
  return false;
}

/** POI-bound herds: farms, onsen monkeys, temple deer, harbour cats */
function updateHerds(px, pz) {
  const W = G.world;
  if (!W || !W.poisNear) return;
  const near = W.poisNear(px, pz, 200);
  for (const poi of near) {
    if (herds.has(poi.id)) continue;
    const plan = herdPlan(poi);
    if (!plan) continue;
    if (quadCount() + plan.count > MAX_QUADS + 2) continue;
    const h = { poi, members: [], plan, x: plan.x, z: plan.z, r: plan.r };
    herds.set(poi.id, h);
    for (const [kind, n, o] of plan.kinds) {
      for (let i = 0; i < n; i++) {
        let placed = false;
        for (let k = 0; k < 8 && !placed; k++) {
          const ang = Math.random() * Math.PI * 2;
          const d = Math.sqrt(Math.random()) * h.r * 0.8;
          const x = h.x + Math.sin(ang) * d;
          const z = h.z + Math.cos(ang) * d;
          if (!validGround(x, z, kind)) continue;
          const a = spawn(kind, Object.assign({ pos: { x, y: NaN, z }, home: { x: h.x, z: h.z, r: h.r }, herd: h, tame: true }, o || null));
          if (a) {
            h.members.push(a);
            placed = true;
          }
        }
      }
    }
    if (plan.flock) Critters.addFlock(plan.flock[0], plan.x + rnd(-6, 6), plan.z + rnd(-6, 6), plan.flock[1]);
  }
  // release far herds
  for (const [id, h] of herds) {
    if (d2(px, pz, h.x, h.z) < 280 * 280) continue;
    for (let i = h.members.length - 1; i >= 0; i--) despawn(h.members[i]);
    herds.delete(id);
  }
}

function herdPlan(poi) {
  const t = poi.type;
  const fy = Number.isFinite(poi.yaw) ? poi.yaw : 0;
  const h = G.time.hour;
  const day = h > 6 && h < 18.5;
  const seed = (Math.abs(Math.round(poi.x * 7 + poi.z * 13)) % 97) / 97;
  if (t === 'farm') {
    // pasture behind the farm house
    const x = poi.x - Math.sin(fy) * 34;
    const z = poi.z - Math.cos(fy) * 34;
    const kinds = [];
    if (seed < 0.45) kinds.push(['cow', 3 + (seed * 10 > 2 ? 1 : 0)], ['horse', 1]);
    else if (seed < 0.75) kinds.push(['sheep', 5], ['horse', 1]);
    else kinds.push(['horse', 2], ['cow', 2]);
    kinds.push(['chicken', 4]);
    return { x, z, r: 22, kinds, count: kinds.reduce((s, k) => s + k[1], 0), flock: ['sparrow', 6] };
  }
  if (t === 'onsen' && day) return { x: poi.x - Math.sin(fy) * 14, z: poi.z - Math.cos(fy) * 14, r: 16, kinds: [['monkey', 3]], count: 3 };
  if ((t === 'temple' || t === 'shrine') && day) {
    const k = [['deer', seed < 0.5 ? 3 : 2]];
    if (seed > 0.4) k.push(['cat', 1]);
    return { x: poi.x - Math.sin(fy) * 10, z: poi.z - Math.cos(fy) * 10, r: 16, kinds: k, count: 4, flock: ['pigeon', 9] };
  }
  if (t === 'pier' || t === 'boat_dock' || t === 'marina') return { x: poi.x, z: poi.z, r: 12, kinds: [['cat', 1]], count: 1, flock: ['seagull', 7] };
  if (t === 'train_station' || t === 'bus_stop') return t === 'train_station' ? { x: poi.x + Math.sin(fy) * 6, z: poi.z + Math.cos(fy) * 6, r: 6, kinds: [], count: 0, flock: ['pigeon', 10] } : null;
  return null;
}

function updateFlocks(ctx, px, pz) {
  // drop flocks far away
  for (let i = Critters.flocks.length - 1; i >= 0; i--) {
    const f = Critters.flocks[i];
    if (d2(f.x, f.z, px, pz) > 170 * 170) Critters.removeFlock(f);
  }
  const want = ctx.rain > 0.5 ? 1 : ctx.night ? (ctx.biome === 'beach' ? 1 : 0) : 3;
  let ground = 0;
  for (const f of Critters.flocks) if (!f.circling) ground++;
  if (ground < want && Critters.birdCount() < 110) {
    const w = BIRD_BIOME[ctx.biome];
    if (w) {
      const kind = weighted(w);
      for (let tries = 0; tries < 5; tries++) {
        let x;
        let z;
        if (G.roads && G.roads.randomSidewalkNear && (kind === 'pigeon' || kind === 'crow') && chance(0.7)) {
          const s = G.roads.randomSidewalkNear(px, pz, 20, 70, Math);
          if (!s) continue;
          x = s.x;
          z = s.z;
        } else {
          const ang = Math.random() * Math.PI * 2;
          const d = rnd(20, 70);
          x = px + Math.sin(ang) * d;
          z = pz + Math.cos(ang) * d;
        }
        if (isWater(x, z)) continue;
        const y = groundY(x, z, 1e4);
        if (inView(x, y, z, 2) && d2(x, z, px, pz) < 40 * 40) continue;
        Critters.addFlock(kind, x, z, kind === 'sparrow' ? 8 : kind === 'seagull' ? 6 : (6 + Math.random() * 8) | 0);
        break;
      }
    }
  }
  // circling seagulls over the coast / harbour, crows over the city at dusk
  const coast = ctx.biome === 'beach' || ctx.style === 'port' || ctx.style === 'fishing';
  let circ = 0;
  for (const f of Critters.flocks) if (f.circling) circ++;
  if (coast && circ === 0 && !ctx.night) Critters.addFlock('seagull', px + rnd(-30, 30), pz + rnd(-30, 30), 5, { circling: true });
}

function updateWater(ctx, px, py, pz, dt) {
  const W = G.world;
  // koi pond
  const ponds = W && W.waterBodies ? W.waterBodies : null;
  let best = null;
  let bd = 160 * 160;
  if (ponds) {
    for (const wb of ponds) {
      if (wb.type !== 'pond') continue;
      const dd = d2(px, pz, wb.x, wb.z);
      if (dd < bd) {
        bd = dd;
        best = wb;
      }
    }
  }
  const pid = best ? best.id || best.x + ',' + best.z : null;
  // big ponds: the koi school lives near the player's side of the shore
  let ax = best ? best.x : 0;
  let az = best ? best.z : 0;
  if (best && best.radius > 10) {
    const dx = px - best.x;
    const dz = pz - best.z;
    const dl = Math.hypot(dx, dz) || 1;
    const k = Math.max(0, best.radius - 6);
    ax = best.x + (dx / dl) * k;
    az = best.z + (dz / dl) * k;
  }
  if (pid !== pop.pondId || (best && best.radius > 10 && d2(ax, az, pop.koiX, pop.koiZ) > 22 * 22)) {
    pop.pondId = pid;
    pop.koiX = ax;
    pop.koiZ = az;
    koiPond.x = ax;
    koiPond.z = az;
    koiPond.radius = best ? (best.radius > 10 ? 6 : best.radius) : 0;
    koiPond.level = best ? best.level : 0;
    Critters.setKoi(best ? koiPond : null, best ? 8 : 0);
    koiEntity.setPond(best ? koiPond : null);
  }
  // fish jumping in nearby water
  pop.waterT -= dt;
  if (pop.waterT <= 0) {
    pop.waterT = rnd(2.5, 7);
    for (let k = 0; k < 4; k++) {
      const ang = Math.random() * Math.PI * 2;
      const d = rnd(10, 45);
      const x = px + Math.sin(ang) * d;
      const z = pz + Math.cos(ang) * d;
      if (!isWater(x, z) || waterDepth(x, z) < 0.8) continue;
      const wl = W.waterLevelAt(x, z);
      if (!inView(x, wl, z, 1)) continue;
      Critters.jumpFish(x, wl, z);
      break;
    }
  }
  // dolphins offshore when the player is at sea (boat / swimming) in daylight
  const atSea = isWater(px, pz) && waterDepth(px, pz) > 10 && W.waterLevelAt(px, pz) === 0;
  if (atSea && !ctx.night && !pop.pod) {
    const P = G.player;
    const yaw = P.vehicle && Number.isFinite(P.vehicle.yaw) ? P.vehicle.yaw : P.yaw || 0;
    const side = chance(0.5) ? 1 : -1;
    const x = px + Math.cos(yaw) * 60 * side + Math.sin(yaw) * 40;
    const z = pz - Math.sin(yaw) * 60 * side + Math.cos(yaw) * 40;
    if (isWater(x, z) && waterDepth(x, z) > 8) pop.pod = Critters.addPod(x, z, 3 + ((Math.random() * 3) | 0), yaw + rnd(-0.3, 0.3));
  }
  if (pop.pod) {
    const pd = pop.pod;
    if (d2(pd.x, pd.z, px, pz) > 320 * 320 || !isWater(pd.x + Math.sin(pd.yaw) * 30, pd.z + Math.cos(pd.yaw) * 30)) {
      if (d2(pd.x, pd.z, px, pz) > 320 * 320) {
        Critters.removePod(pd);
        pop.pod = null;
      } else pd.yaw += 0.8 * dt;
    }
  }
  // sharks far out
  const P = G.player;
  if (P && P.state === 'swim' && waterDepth(px, pz) > 16 && W.waterLevelAt(px, pz) === 0 && S.sharks) {
    pop.sharkT += dt;
    if (pop.sharkT > 8 && sharks.length === 0) {
      pop.sharkT = 0;
      spawnShark(P, {});
    }
  } else pop.sharkT = Math.max(0, pop.sharkT - dt);
  void py;
}

/** koi pond pseudo-entity: 「コイにエサをあげる」 at the nearest shore point */
const koiEntity = {
  type: 'animal',
  kind: 'koi',
  name: 'コイ',
  faction: 'animal',
  pos: new THREE.Vector3(),
  radius: 0.5,
  alive: false,
  dynamic: true,
  pond: null,
  invulnerable: true,
  _items: [],
  _feed: null,
  _t: -99,
  setPond(p) {
    this.pond = p;
    const want = !!p;
    if (want && !this.alive) {
      this.alive = true;
      G.entities.add(this);
    } else if (!want && this.alive) {
      this.alive = false;
      G.entities.remove(this);
    }
  },
  update(px, pz) {
    const p = this.pond;
    if (!p) return;
    const dx = px - p.x;
    const dz = pz - p.z;
    const d = Math.hypot(dx, dz) || 1;
    const r = Math.max(0.5, (p.radius || 5) - 0.6);
    this.pos.set(p.x + (dx / d) * r, p.level || 0, p.z + (dz / d) * r);
  },
  takeDamage() {
    return 0;
  },
  getInteractions() {
    const out = this._items;
    out.length = 0;
    if (!this.pond || G.time.game - this._t < 20) return out;
    if (!this._feed) {
      this._feed = {
        id: 'koiFeed',
        label: 'コイにエサをあげる',
        icon: 'bowl',
        priority: 2,
        range: 3,
        action: () => {
          this._t = G.time.game;
          const n = Critters.koiFeed(this.pos.x, this.pos.z);
          if (G.particles) G.particles.emit('ripple', this.pos, { count: 4, scale: 0.8 });
          if (G.ui && G.ui.notify) G.ui.notify(n > 0 ? 'コイが集まってきた！' : '…何もいないようだ', { type: 'info', icon: 'bowl' });
          if (G.stats && G.stats.inc) G.stats.inc('koiFed', 1);
        },
      };
    }
    out.push(this._feed);
    return out;
  },
};

function updateInsects(ctx, px, py, pz) {
  const b = ctx.biome;
  const green = b === 'park' || b === 'farmland' || b === 'forest' || b === 'wetland' || b === 'suburb' || (b === 'mountain' && py < 500);
  const h = ctx.hour;
  const day = h > 7 && h < 17.5;
  const dry = ctx.rain < 0.15;
  Critters.setButterflies(day && dry && green ? (b === 'suburb' ? 4 : 12) : 0, px, py, pz);
  const nightT = h > 19.6 || h < 3.5;
  const wet = b === 'wetland' || b === 'farmland' || b === 'forest' || b === 'park' || !!pop.pondId;
  Critters.setFireflies(nightT && dry && wet ? (b === 'wetland' || pop.pondId ? 44 : 22) : 0, px, py, pz);
}

function updateCicadas(ctx, px, py, pz, dt) {
  const h = ctx.hour;
  const lvl = h > 8.5 && h < 17.5 && ctx.rain < 0.1 ? (ctx.biome === 'forest' || ctx.biome === 'park' ? 1 : ctx.biome === 'suburb' || ctx.style === 'oldtown' ? 0.6 : ctx.biome === 'mountain' || ctx.biome === 'farmland' ? 0.5 : 0.15) : 0;
  S.cicadaLevel = lvl;
  pop.cicadaT -= dt;
  if (lvl <= 0 || pop.cicadaT > 0) return;
  pop.cicadaT = rnd(4, 9) / Math.max(0.3, lvl);
  const ang = Math.random() * Math.PI * 2;
  const d = rnd(8, 25);
  _v.set(px + Math.sin(ang) * d, py + rnd(3, 7), pz + Math.cos(ang) * d);
  G.events.emit('animals:cicada', { pos: _v, intensity: lvl });
  play('cicada', _v, 0.5 * lvl);
}

function updateLeashWalkers(ctx) {
  if (leashes.length >= 2 || ctx.night || ctx.rain > 0.3 || !G.npcs || !G.npcs.list) return;
  const h = ctx.hour;
  if (!((h > 6 && h < 9.5) || (h > 15.5 && h < 19.5) || chance(0.25))) return;
  if (!(ctx.biome === 'urban' || ctx.biome === 'suburb' || ctx.biome === 'park')) return;
  const P = G.player;
  for (const n of G.npcs.list) {
    if (!n.alive || n.vehicle || n._dog || n.hired || n.persistent || n.scene || !n.ambient) continue;
    if (n.act !== 'walk' || n.leader || (n.group && n.group.length > 1)) continue;
    if (n.archetype !== 'elderly' && n.archetype !== 'civilian' && n.archetype !== 'rich') continue;
    const dd = d2(n.pos.x, n.pos.z, P.pos.x, P.pos.z);
    if (dd < 18 * 18 || dd > 70 * 70) continue;
    if (inView(n.pos.x, n.pos.y, n.pos.z, 1) && dd < 45 * 45) continue;
    if (leash(n, 'dog')) return;
  }
}

function populate(dt) {
  const P = G.player;
  if (!P || !P.pos) return;
  const px = P.pos.x;
  const py = P.pos.y;
  const pz = P.pos.z;
  pop.t -= dt;
  if (pop.t <= 0) {
    pop.t = 0.7;
    const ctx = context(px, pz);
    pop.ctx = ctx;
    if (S.ambient) {
      let amb = 0;
      for (const a of list) if (a.ambient && !a.owner && a.kind !== 'shark') amb++;
      if (amb < ambientTarget(ctx) && quadCount() < MAX_QUADS) spawnAmbient(ctx);
      pop.perchT -= 0.7;
      if (pop.perchT <= 0) {
        pop.perchT = rnd(8, 16);
        let perched = 0;
        for (const a of list) if (a.perch) perched++;
        if (perched < 2 && quadCount() < MAX_QUADS) spawnPerchCat(ctx);
      }
      pop.leashT -= 0.7;
      if (pop.leashT <= 0) {
        pop.leashT = rnd(5, 10);
        updateLeashWalkers(ctx);
      }
      pop.herdT -= 0.7;
      if (pop.herdT <= 0) {
        pop.herdT = 2;
        updateHerds(px, pz);
      }
      pop.flockT -= 0.7;
      if (pop.flockT <= 0) {
        pop.flockT = 3;
        updateFlocks(ctx, px, pz);
      }
      pop.insectT -= 0.7;
      if (pop.insectT <= 0) {
        pop.insectT = 4;
        updateInsects(ctx, px, py, pz);
      }
    }
    // despawn far ambient animals and corpses
    for (let i = list.length - 1; i >= 0; i--) {
      const a = list[i];
      if (a.persistent || a.herd || a.kind === 'shark' || a.rider || (a.friend && a.alive)) continue;
      const dd = d2(a.pos.x, a.pos.z, px, pz);
      if (dd > DESPAWN * DESPAWN || (dd > 70 * 70 && !a.alive) || (!a.alive && a.corpseT > 60 && !inView(a.pos.x, a.pos.y, a.pos.z, 1))) despawn(a);
    }
  }
  if (S.ambient && pop.ctx) {
    updateWater(pop.ctx, px, py, pz, dt);
    updateCicadas(pop.ctx, px, py, pz, dt);
  }
  koiEntity.update(px, pz);
}

// ---------------------------------------------------------------------------------------------
// system
// ---------------------------------------------------------------------------------------------

const S = { density: 1, ambient: true, sharks: true, cicadaLevel: 0 };

export const animals = registerSystem({
  name: 'animals',
  order: 70,

  list,
  sharks,
  kinds: SPECIES_KINDS.concat(Object.keys(BIRDS), ['shark']),
  species: SPECIES,
  birds: BIRDS,
  critters: Critters,
  get flocks() {
    return Critters.flocks;
  },
  get density() {
    return S.density;
  },
  /** ambient spawning on / off (tests turn it off) */
  get ambient() {
    return S.ambient;
  },
  set ambient(v) {
    S.ambient = !!v;
  },
  /** 0..1 cicada chorus level near the player (audio hook; also 'animals:cicada' events) */
  get cicadaLevel() {
    return S.cicadaLevel;
  },
  /** sharks may appear around players swimming far out */
  get sharksEnabled() {
    return S.sharks;
  },
  set sharksEnabled(v) {
    S.sharks = !!v;
  },

  /**
   * spawn(kind, {pos, yaw, variant, home:{x,z,r}, radius, owner, wild, tame, calm, perch,
   * persistent, state, count}) → Animal (bird kinds → a Flock; 'shark' → a shark hunting
   * opts.target). `calm: true` (tests / scripted scenes): a dog never barks at or walks up to
   * the player on its own; it still reacts to petting, feeding, damage and gunfire.
   * Unknown kinds → dog (one warning).
   */
  spawn,
  despawn,
  /** clear() — removes every animal, flock, pod, koi and insect */
  clear() {
    if (G.player && G.player.state === 'animalRide') G.player.setState('foot');
    for (let i = list.length - 1; i >= 0; i--) despawn(list[i]);
    herds.clear();
    leashes.length = 0;
    Critters.clear();
    pop.pod = null;
    pop.pondId = null;
    koiEntity.setPond(null);
  },
  setDensity(d) {
    S.density = Math.max(0, Math.min(1, Number(d) || 0));
  },
  /** addFlock(kind 'pigeon'|'crow'|'sparrow'|'seagull', x, z, n, {radius, circling}) → Flock */
  addFlock(kind, x, z, n, o) {
    return Critters.addFlock(BIRDS[kind] ? kind : 'pigeon', x, z, n || 8, o);
  },
  /** scatter(x, z, radius, strength) → flocks scattered (birds take off) */
  scatter(x, z, r, strength) {
    return Critters.scatterNear(x, z, r || 10, strength === undefined ? 1 : strength);
  },
  /** leash(npc, kind='dog') → a dog walked on a leash by that NPC */
  leash,
  /** spawnShark(target = player, {dist}) → shark entity circling then biting the target */
  spawnShark(target, o) {
    return spawnShark(target || G.player, o || {});
  },
  /** nearest(pos, r, kind?) → Animal | null */
  nearest(pos, r, kind) {
    let best = null;
    let bd = (r || 30) * (r || 30);
    for (const a of list) {
      if (!a.alive || (kind && a.kind !== kind)) continue;
      const dd = a.pos.distanceToSquared(pos);
      if (dd < bd) {
        bd = dd;
        best = a;
      }
    }
    return best;
  },
  /** pet / feed / tip / ride programmatically (tests, missions) */
  pet(a) {
    pet(a);
  },
  feed(a) {
    feed(a);
  },
  tip(a) {
    tip(a);
  },
  ride(a) {
    startRide(a);
  },
  dismount() {
    if (G.player && G.player.state === 'animalRide') dismount(G.player);
  },
  get riding() {
    return ride.animal;
  },
  koi: koiEntity,

  stats() {
    let alive = 0;
    let dead = 0;
    let colliders = 0;
    const byKind = {};
    for (const a of list) {
      if (a.alive) alive++;
      else dead++;
      if (a.body) colliders++;
      byKind[a.kind] = (byKind[a.kind] || 0) + 1;
    }
    return Object.assign({ total: list.length, alive, dead, quads: quadCount(), colliders, herds: herds.size, leashes: leashes.length, sharks: sharks.length, byKind, ms: Math.round(perfAvg * 1000) / 1000, cicada: S.cicadaLevel }, Critters.stats());
  },

  init() {
    const g = G.physics.GROUPS;
    groundOpts = { groups: g.TERRAIN | g.STATIC };
    probeOpts = { groups: g.STATIC | g.VEHICLE | g.PROP | g.TERRAIN };
    S.ambient = !(G.flags && G.flags.test);
    try {
      const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('animals') : null;
      if (q === '1' || q === '0') S.ambient = q === '1';
    } catch (_) {
      /* no location */
    }
    try {
      const names = G.audio && G.audio.allNames ? G.audio.allNames() : null;
      if (names && names.length) soundNames = new Set(names);
    } catch (_) {
      soundNames = null;
    }
    Critters.init(G.scene);
    makeLeashMesh();
    G.events.on('stimulus', onStimulus);
    G.events.on('weapon:fire', onWeaponFire);
    G.events.on('explosion', (e) => {
      if (e && e.pos) Critters.scatterNear(e.pos.x, e.pos.z, Math.max(30, (e.radius || 5) * 6), 1);
    });
    G.events.on('npc:despawn', (e) => {
      const n = e && e.npc;
      if (n && n._dog) {
        const d = n._dog;
        if (inView(d.pos.x, d.pos.y, d.pos.z, 1)) dropLeash(d);
        else despawn(d);
      }
    });
    G.events.on('game:new', () => this.clear());
    G.events.on('player:respawn', () => {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].kind === 'shark') despawn(list[i]);
    });
    if (G.debug && G.debug.register) {
      G.debug.register('animalStats', () => this.stats());
      G.debug.register('animalSheet', (o) => rigSheet(o));
      G.debug.register('animalInfo', (a) => {
        const x = a || list[0];
        if (!x) return null;
        return { kind: x.kind, state: x.state, pos: [x.pos.x, x.pos.y, x.pos.z], health: x.health, alive: x.alive, home: x.home, owner: !!x.owner, friend: !!x.friend, collider: !!x.body, rag: !!x.rag, pose: x.rig ? x.rig.pose : null };
      });
    }
  },

  start() {
    registerRide();
  },

  fixedUpdate(dt) {
    const t0 = performance.now();
    tick++;
    const P = G.player;
    const px = P && P.pos ? P.pos.x : 0;
    const pz = P && P.pos ? P.pos.z : 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const a = list[i];
      if (i >= list.length) continue;
      try {
        if (a.kind === 'shark') {
          if (a.tick(dt)) {
            despawn(a);
            continue;
          }
          const near = d2(a.pos.x, a.pos.z, px, pz) < COLLIDER_R * COLLIDER_R;
          if (near && a.alive && !a.body) a._makeCollider();
          if (a.body) a._syncCollider();
          continue;
        }
        if (a.rag) {
          a._tickRagdoll(dt);
          continue;
        }
        if (!a.alive) {
          a.corpseT += dt;
          continue;
        }
        // LOD: far animals tick every 3rd step
        if (a.far) {
          a.acc = (a.acc || 0) + dt;
          if ((tick + (a.id | 0)) % 3 !== 0) continue;
        }
        const step = a.far ? Math.min(0.15, a.acc || dt) : dt;
        a.acc = 0;
        a.thinkT -= step;
        if (a.thinkT <= 0) {
          a.thinkT = a.far ? 1 : 0.25;
          think(a, a.far ? 1 : 0.25);
        }
        if (a.state !== 'ridden') locomote(a, step);
        else a.stateT += step;
        if ((tick & 1) === 0) vehicleHits(a);
        const dd = d2(a.pos.x, a.pos.z, px, pz);
        if (dd < COLLIDER_R * COLLIDER_R && !a.body) a._makeCollider();
        else if (dd > (COLLIDER_R + 10) * (COLLIDER_R + 10) && a.body) a._removeCollider();
        if (a.body) a._syncCollider();
        if (G.physics.keepInWorld && a.body) {
          /* kinematic: keep the position inside the world limit ourselves */
        }
      } catch (err) {
        report(err, 'tick');
      }
    }
    tickTimers();
    perf += performance.now() - t0;
  },

  update(dt) {
    const t0 = performance.now();
    try {
      populate(dt);
    } catch (err) {
      report(err, 'populate');
    }
    const cam = G.camera;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.kind === 'shark') {
        a.draw();
        continue;
      }
      const g = a.group;
      a.camD2 = cam ? cam.position.distanceToSquared(a.pos) : 0;
      a.far = a.camD2 > 60 * 60 && !a.rider && !a.friend;
      g.position.copy(a.pos);
      if (a.perchTilt) g.rotation.set(a.perchTilt, a.yaw, 0);
      else g.rotation.y = a.yaw;
      // animate: every frame near, every 2nd frame far; skip when culled far away
      const animate = !a.far || (G.time.frame & 1) === (i & 1);
      if (animate) {
        try {
          animateRig(a.rig, a.far ? dt * 2 : dt);
        } catch (err) {
          report(err, 'animate');
        }
      }
      if (a.onFire && G.particles && Math.random() < 0.3) G.particles.emit('fire', a.pos, { count: 1, scale: 0.4 });
    }
    drawLeashes();
    const P = G.player;
    try {
      Critters.update(dt, P && P.pos ? P.pos.x : 0, P && P.pos ? P.pos.y : 0, P && P.pos ? P.pos.z : 0);
    } catch (err) {
      report(err, 'critters');
    }
    const ms = perf + (performance.now() - t0);
    perf = 0;
    perfAvg += (ms - perfAvg) * 0.05;
  },
});

export default animals;
