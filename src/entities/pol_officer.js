// MUGEN CITY — police helper: officer AI on foot (police / SWAT / army), on top of the NPC API.
//
// Officers are ordinary G.npcs NPCs (persistent, base behaviour 'scripted') driven from here:
// movement through npc.goTo, standing / aiming through setBehavior('scripted') + G.weapons.attachTo,
// shots through G.combat.npcFire at a per-weapon trigger discipline (FIRE table). Low wanted
// levels: approach, 「動くな!」, taser a runner, pull the player out of a stopped car, arrest after
// ARREST_TIME s within reach (G.player.arrest()). From level 3 (or when threatened): lethal force
// with distance bands, flanking, strafing, chasing on foot, search sweeps, giving up on
// unreachable targets. Officers ride in their unit's vehicle and get in / out of it.

import { G, reportError } from '../core/game.js';
import { S, OFFICER, FIRE, rnd, pick, d2, wrapPi, shout, radio, lineOfSight, isNight, cameraSees } from './pol_shared.js';

export const ARREST_TIME = 3.2;
const THINK = 0.2;
const fireOpts = { skill: 0.6, spreadMul: 1.3 };
const gotoOpts = { run: true, stopDist: 1.5, path: false };
const _goal = { x: 0, y: NaN, z: 0 };

let arrestPrompt = false;
const arrestEvent = { officer: null, t: 0, total: ARREST_TIME };

export class Officer {
  constructor(npc, kind, unit, seat) {
    this.npc = npc;
    this.kind = kind;
    this.def = OFFICER[kind] || OFFICER.officer;
    this.unit = unit || null;
    this.seat = Number.isFinite(seat) ? seat : -1;
    this.mode = npc.vehicle ? 'ride' : 'approach';
    this.weapon = '';
    this.handle = null;
    this.aiming = false;
    this.reaim = 0;
    this.thinkT = Math.random() * THINK;
    this.fireT = rnd(0.6, 1.4);
    this.burst = 0;
    this.sees = false;
    this.seeT = -99;
    this.goalX = NaN;
    this.goalZ = NaN;
    this.goalT = 0;
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.strafeT = rnd(2, 4);
    this.arrestT = 0;
    this.pullT = 0;
    this.shoutT = 0;
    this.stopShout = false;
    this.lethal = false;
    this.provoked = false;
    this.dead = false;
    this.deadT = 0;
    this.standT = 0;
    this.gone = false;
    this.guard = null; // {x, z} roadblock post
    this.bestDist = Infinity;
    this.progressT = 0;
    this.holdT = 0;
    this.npcTarget = null; // an NPC offender this officer deals with
    this.born = G.time.game;
  }

  get alive() {
    return !!(this.npc && this.npc.alive && !this.gone);
  }

  /** on foot and able to act */
  get active() {
    const n = this.npc;
    return !!(n && n.alive && !this.gone && !n.vehicle);
  }

  setWeapon(id, aiming) {
    const n = this.npc;
    if (this.weapon !== id) {
      this.weapon = id;
      n.weapon = id;
      try {
        this.handle = G.weapons && G.weapons.attachTo ? G.weapons.attachTo(n, id, { aiming: !!aiming }) : null;
      } catch (err) {
        reportError(err, 'police', 'attachTo');
        this.handle = null;
      }
      this.aiming = !!aiming;
      return;
    }
    this.setAiming(aiming);
  }

  setAiming(on) {
    if (on === this.aiming) return;
    this.aiming = on;
    if (this.handle && this.handle.setAiming) this.handle.setAiming(on);
  }

  /** run / walk to a point (re-issues goTo only when the goal moved) */
  moveTo(x, z, run, stopDist) {
    const n = this.npc;
    const moved = !Number.isFinite(this.goalX) || d2(x, z, this.goalX, this.goalZ) > 4 || n.behavior !== 'goto' || G.time.game - this.goalT > 2.5;
    if (!moved) return;
    this.goalX = x;
    this.goalZ = z;
    this.goalT = G.time.game;
    _goal.x = x;
    _goal.z = z;
    gotoOpts.run = !!run;
    gotoOpts.stopDist = stopDist || 1.5;
    gotoOpts.path = d2(x, z, n.pos.x, n.pos.z) > 45 * 45 ? undefined : false;
    try {
      n.goTo(_goal, gotoOpts);
    } catch (err) {
      reportError(err, 'police', 'goTo');
    }
    this.setAiming(false);
  }

  /** stop and stand (aim pose re-applied next tick) */
  hold() {
    const n = this.npc;
    this.goalX = NaN;
    if (n.behavior !== 'scripted') {
      n.setBehavior('scripted', { react: false });
      this.reaim = 2;
    }
  }

  faceTo(x, z, dt) {
    const n = this.npc;
    const want = Math.atan2(x - n.pos.x, z - n.pos.z);
    const d = wrapPi(want - n.yaw);
    const step = Math.min(Math.abs(d), 7 * dt);
    n.yaw = wrapPi(n.yaw + Math.sign(d) * step);
    return Math.abs(d);
  }

  /** fixed tick: facing, aim re-apply, bursts; think at 5 Hz */
  tick(dt) {
    const n = this.npc;
    if (!n || this.gone) return;
    if (!n.alive) {
      if (!this.dead) onOfficerDown(this);
      this.deadT += dt;
      return;
    }
    if (this.shoutT > 0) this.shoutT -= dt;
    if (this.fireT > 0) this.fireT -= dt;
    if (this.reaim > 0) {
      this.reaim--;
      if (this.handle && this.handle.setAiming) this.handle.setAiming(this.reaim > 0 ? false : this.aiming);
    }
    const tgt = this.aimAt;
    if (tgt && tgt.pos && this.mode === 'hold' && !n.vehicle && n.state !== 'ragdoll') {
      const err = this.faceTo(tgt.pos.x, tgt.pos.z, dt);
      if (this.burst > 0 && this.fireT <= 0 && err < 0.3) this.shoot(tgt);
    }
    this.thinkT -= dt;
    if (this.thinkT > 0) return;
    this.thinkT = THINK * (n.far ? 2 : 1);
    try {
      this.think(this.thinkT);
    } catch (err) {
      reportError(err, 'police', 'officer think');
    }
  }

  shoot(tgt) {
    const n = this.npc;
    const f = FIRE[this.weapon] || FIRE.pistol;
    fireOpts.skill = n.skill || this.def.skill;
    fireOpts.spreadMul = S.level >= 5 ? 1.05 : S.level >= 3 ? 1.2 : 1.4;
    let ok = false;
    try {
      ok = G.combat && G.combat.npcFire ? G.combat.npcFire(n, tgt, this.weapon, fireOpts) : false;
    } catch (err) {
      reportError(err, 'police', 'npcFire');
    }
    if (n.character && n.character.recoil) n.character.recoil(this.weapon === 'rifle' ? 0.5 : 0.8);
    this.burst--;
    this.fireT = this.burst > 0 ? f.gap : rnd(f.pause[0], f.pause[1]);
    if (this.burst <= 0 && Math.random() < 0.12) shout(n, this.weapon === 'taser' ? 'stop' : 'fire');
    return ok;
  }

  /** start a burst if the trigger is ready */
  trigger(tgt) {
    if (this.burst > 0 || this.fireT > 0) return;
    const f = FIRE[this.weapon] || FIRE.pistol;
    this.burst = f.burst;
    this.aimAt = tgt;
  }

  think(dt) {
    const n = this.npc;
    const P = G.player;
    if (n.vehicle) {
      this.mode = 'ride';
      this.sees = seesPlayer(this);
      if (this.sees) this.seeT = G.time.game;
      return;
    }
    if (n.state === 'ragdoll' || n.state === 'getup' || n.state === 'injured' || (n.stunnedUntil && n.stunnedUntil > G.time.now)) {
      this.burst = 0;
      return;
    }
    // stand down → back to the car / walk away (units module despawns us out of view)
    if (S.level <= 0 || S.ignore || this.unit && this.unit.standing) {
      this.standDown(dt);
      return;
    }
    if (this.npcTarget) {
      if (this.dealWithNpc(dt)) return;
    }
    if (!P || !P.pos || P.state === 'dead' || P.state === 'busted') {
      this.burst = 0;
      this.hold();
      this.setAiming(false);
      return;
    }
    this.sees = seesPlayer(this);
    if (this.sees) this.seeT = G.time.game;
    const recent = G.time.game - this.seeT < 1.5;
    const tp = P.pos;
    const dist = Math.sqrt(d2(tp.x, tp.z, n.pos.x, n.pos.z));
    // guards at a roadblock hold their post until the player comes close
    if (this.guard && dist > 70 && !recent) {
      this.burst = 0;
      if (d2(n.pos.x, n.pos.z, this.guard.x, this.guard.z) > 9) this.moveTo(this.guard.x, this.guard.z, false, 1);
      else {
        this.hold();
        this.mode = 'guard';
        this.faceTo(tp.x, tp.z, 0.3);
      }
      return;
    }
    const threat = playerThreat();
    this.lethal = !this.def.soft || S.level >= 3 || this.provoked || (S.level >= 2 && threat) || (threat && G.time.game - S.copHitT < 6);
    if (this.lethal) this.engage(dist, recent, dt);
    else this.arrest(dist, recent, dt);
  }

  // ---- low levels: stop, taser, pull out, arrest ---------------------------------------------
  arrest(dist, recent, dt) {
    const n = this.npc;
    const P = G.player;
    const tp = P.pos;
    const v = P.vehicle;
    const pSpeed = v ? Math.abs(v.speed || 0) : Math.hypot(P.velocity ? P.velocity.x : 0, P.velocity ? P.velocity.z : 0);
    this.mode = 'arrest';
    this.aimAt = P;
    if (!recent && dist > 8) {
      // go where the player was last seen
      this.arrestT = 0;
      this.setWeapon(this.def.soft || this.def.weapon, false);
      this.moveTo(S.lastKnown.x, S.lastKnown.z, true, 2.5);
      if (d2(n.pos.x, n.pos.z, S.lastKnown.x, S.lastKnown.z) < 16) this.sweep();
      return;
    }
    if (!this.stopShout && dist < 16) {
      this.stopShout = true;
      shout(n, v ? 'out' : P.aiming ? 'drop' : 'stop');
      if (G.ui && G.ui.subtitle) G.ui.subtitle(v ? '「車から降りろ! 両手を見せるんだ!」' : '「動くな! 警察だ!」', { speaker: this.def.name, duration: 2.4 });
    }
    // taser a runner
    if (this.def.soft === 'taser' && !v && dist < 9.5 && dist > 2.2 && pSpeed > 2.2 && this.sees && this.fireT <= 0) {
      this.setWeapon('taser', true);
      this.hold();
      this.mode = 'hold';
      this.trigger(P);
      return;
    }
    if (dist > 3.2) {
      this.burst = 0;
      this.mode = 'arrest';
      this.setWeapon(this.def.soft || this.def.weapon, false);
      this.moveTo(tp.x, tp.z, dist > 5, 2.4);
      this.arrestT = Math.max(0, this.arrestT - dt * 2);
      return;
    }
    // within reach
    this.hold();
    this.mode = 'hold';
    this.aimAt = P;
    this.setWeapon(this.def.soft === 'taser' ? 'pistol' : this.def.weapon, true);
    this.burst = 0;
    if (v) {
      if (Math.abs(v.speed || 0) < 1.2) {
        this.pullT += dt;
        if (this.pullT > 1.1) {
          this.pullT = 0;
          shout(n, 'out');
          try {
            P.exitVehicle({ instant: false });
          } catch (err) {
            reportError(err, 'police', 'pull out');
          }
        }
      } else this.pullT = 0;
      return;
    }
    const still = pSpeed < 1.3 && !P.aiming;
    const down = P.state === 'ragdoll';
    if (still || down) {
      this.arrestT += dt * (down ? 2 : 1);
      if (this.shoutT <= 0) {
        this.shoutT = 2.4;
        shout(n, 'arrest');
      }
    } else this.arrestT = Math.max(0, this.arrestT - dt * 1.5);
    arrestEvent.officer = this;
    arrestEvent.t = this.arrestT;
    S.arrestT = Math.max(S.arrestT, this.arrestT);
    if (this.arrestT >= ARREST_TIME && (P.state === 'foot' || P.state === 'ragdoll' || P.state === 'swim')) {
      this.arrestT = 0;
      doArrest(this);
    }
  }

  // ---- lethal force --------------------------------------------------------------------------
  engage(dist, recent, dt) {
    const n = this.npc;
    const P = G.player;
    const tp = P.pos;
    const weapon = this.def.weapon;
    const f = FIRE[weapon] || FIRE.pistol;
    const tgt = P.vehicle && P.vehicle.alive !== false ? P.vehicle : P;
    this.arrestT = 0;
    if (!recent) {
      this.burst = 0;
      this.setWeapon(weapon, false);
      if (G.time.game - this.seeT < 8) {
        // last seen spot, flanking a little
        const ox = Math.cos(n.yaw) * this.side * 6;
        const oz = -Math.sin(n.yaw) * this.side * 6;
        this.moveTo(S.lastKnown.x + ox, S.lastKnown.z + oz, true, 2);
        this.mode = 'chase';
      } else this.sweep();
      return;
    }
    // a moving car: chase on foot only at close range, shoot it from level 3
    const fast = P.vehicle && Math.abs(P.vehicle.speed || 0) > 7;
    const maxD = f.range * (fast ? 0.6 : 0.72);
    const minD = Math.min(14, f.range * 0.22);
    // progress check: give up on targets that cannot be reached (roofs, water, cliffs)
    if (dist < this.bestDist - 2) {
      this.bestDist = dist;
      this.progressT = 0;
    } else this.progressT += dt;
    if (dist > maxD || !this.sees) {
      if (this.progressT > 16 && dist < 90) {
        // unreachable: hold position and cover the spot
        this.hold();
        this.mode = 'hold';
        this.setWeapon(weapon, true);
        if (this.sees && dist < f.range) this.trigger(tgt);
        if (this.progressT > 26) {
          this.progressT = 0;
          this.bestDist = Infinity;
        }
        return;
      }
      this.burst = 0;
      this.setWeapon(weapon, false);
      // flank: approach from the side picked at spawn
      const ax = n.pos.x - tp.x;
      const az = n.pos.z - tp.z;
      const al = Math.hypot(ax, az) || 1;
      const want = Math.max(minD + 4, maxD * 0.6);
      const px = tp.x + (ax / al) * want + (-az / al) * this.side * Math.min(10, dist * 0.25);
      const pz = tp.z + (az / al) * want + (ax / al) * this.side * Math.min(10, dist * 0.25);
      this.moveTo(px, pz, true, 2);
      this.mode = 'chase';
      if (dist < 25 && this.shoutT <= 0) {
        this.shoutT = 5;
        shout(n, 'chase');
      }
      return;
    }
    if (fast && S.level < 3) {
      // do not shoot at a moving car at level 2
      this.setWeapon(weapon, false);
      this.hold();
      this.mode = 'hold';
      return;
    }
    // strafe / reposition now and then (cover-ish): sidestep across the line of fire
    this.strafeT -= dt;
    if (this.strafeT <= 0 && dist > minD) {
      this.strafeT = rnd(3, 6);
      const ax = n.pos.x - tp.x;
      const az = n.pos.z - tp.z;
      const al = Math.hypot(ax, az) || 1;
      this.side = -this.side;
      const s = rnd(3, 5) * this.side;
      this.moveTo(n.pos.x + (-az / al) * s, n.pos.z + (ax / al) * s, true, 0.8);
      this.mode = 'strafe';
      this.setWeapon(weapon, false);
      return;
    }
    if (this.mode === 'strafe' && n.behavior === 'goto') return;
    if (dist < minD * 0.7 && weapon !== 'pistol') {
      // too close for a long gun: back off
      const ax = n.pos.x - tp.x;
      const az = n.pos.z - tp.z;
      const al = Math.hypot(ax, az) || 1;
      this.moveTo(n.pos.x + (ax / al) * 5, n.pos.z + (az / al) * 5, false, 0.8);
      this.mode = 'strafe';
      return;
    }
    this.hold();
    this.mode = 'hold';
    this.setWeapon(weapon, true);
    this.trigger(tgt);
  }

  /** sweep the search area: random points inside it */
  sweep() {
    const n = this.npc;
    const sa = S.search;
    this.mode = 'search';
    this.setAiming(false);
    if (!Number.isFinite(this.goalX) || d2(n.pos.x, n.pos.z, this.goalX, this.goalZ) < 9 || G.time.game - this.goalT > 12) {
      const r = sa.active ? sa.r * 0.8 : 25;
      const cx = sa.active ? sa.x : S.lastKnown.x;
      const cz = sa.active ? sa.z : S.lastKnown.z;
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * r;
      this.goalT = 0;
      this.moveTo(cx + Math.cos(a) * rr, cz + Math.sin(a) * rr, Math.random() < 0.5, 2);
      if (Math.random() < 0.2) shout(n, 'lost');
    }
  }

  standDown(dt) {
    const n = this.npc;
    this.burst = 0;
    this.arrestT = 0;
    this.setAiming(false);
    this.standT += dt;
    this.mode = 'leave';
    const u = this.unit;
    const v = u && u.v;
    if (v && v.alive !== false && !v.wrecked && !u.gone && d2(v.pos.x, v.pos.z, n.pos.x, n.pos.z) < 70 * 70) {
      if (n.behavior !== 'enterVehicle' || this.standT > 25) {
        let seat = this.seat >= 0 && v.seats && v.seats[this.seat] && !v.seats[this.seat].occupant ? this.seat : -1;
        if (seat < 0 && typeof v.freeSeat === 'function') seat = v.freeSeat(false);
        if (seat >= 0) {
          this.seat = seat;
          try {
            n.enterVehicle(v, seat, { walk: true, run: false });
          } catch (err) {
            reportError(err, 'police', 'enterVehicle');
          }
        }
      }
      return;
    }
    // no car: walk away from the player
    const P = G.player;
    if (P && P.pos && !Number.isFinite(this.goalX)) {
      const ax = n.pos.x - P.pos.x;
      const az = n.pos.z - P.pos.z;
      const al = Math.hypot(ax, az) || 1;
      this.moveTo(n.pos.x + (ax / al) * 60, n.pos.z + (az / al) * 60, false, 3);
    }
  }

  /** an NPC offender (fight, mugging): stop it, arrest-ish, shoot when it shoots back */
  dealWithNpc() {
    const n = this.npc;
    const t = this.npcTarget;
    if (!t || t.alive === false || t.state === 'dead' || d2(t.pos.x, t.pos.z, n.pos.x, n.pos.z) > 70 * 70 || (S.level > 0 && G.time.game - S.seenT < 10)) {
      this.npcTarget = null;
      return false;
    }
    this.mode = 'npc';
    if (n.behavior !== 'attack') {
      shout(n, 'civ');
      try {
        n.attack(t);
      } catch (err) {
        reportError(err, 'police', 'attack npc');
      }
    }
    return true;
  }
}

// ---------------------------------------------------------------------------------------------

/** can this officer see the player right now */
export function seesPlayer(off) {
  const n = off.npc;
  const P = G.player;
  if (S.blind || S.vis <= 0 || !P || !P.pos || P.alive === false) return false;
  const tp = P.pos;
  const v = n.vehicle;
  const ox = v ? v.pos.x : n.pos.x;
  const oz = v ? v.pos.z : n.pos.z;
  const dx = tp.x - ox;
  const dz = tp.z - oz;
  const dd = dx * dx + dz * dz;
  const air = v && v.def && v.def.class === 'heli';
  let range = air ? 190 : v ? 70 : isNight() && !P.vehicle ? 40 : 56;
  range *= S.vis * S.recog;
  if (dd > range * range) return false;
  if (!v && dd > 12 * 12 && G.time.game - off.seeT > 2) {
    const a = Math.abs(wrapPi(Math.atan2(dx, dz) - n.yaw));
    if (a > 1.35) return false;
  }
  const oy = v ? v.pos.y + (air ? -1 : 1.5) : n.pos.y + 1.6;
  return lineOfSight(ox, oy, oz, tp.x, tp.y + 1.2, tp.z, v ? v.body : null);
}

/** the player looks dangerous: aiming, shooting recently, attacking cops */
export function playerThreat() {
  const P = G.player;
  if (!P) return false;
  const now = G.time.game;
  return !!P.aiming || now - S.playerShotT < 5 || now - S.copHitT < 8;
}

function doArrest(off) {
  const P = G.player;
  if (!P || typeof P.arrest !== 'function') return;
  let ok = false;
  try {
    ok = P.arrest();
  } catch (err) {
    reportError(err, 'police', 'arrest');
  }
  if (!ok) return;
  S.stats.arrests++;
  radio('arrest', P.pos.x, P.pos.z, null, true);
  if (G.stats && G.stats.inc) G.stats.inc('police_arrests', 1);
  if (S.episodeMax >= 3 && G.news && G.news.post) G.news.post('大規模追跡の末、容疑者を逮捕。けが人の有無を確認中', 'crime');
  G.events.emit('police:arrest', { officer: off.npc, level: S.level });
}

function onOfficerDown(off) {
  off.dead = true;
  off.burst = 0;
  const n = off.npc;
  const hit = n._lastHit;
  const byPlayer = !!(hit && G.player && (hit.instigator === G.player || hit.instigator === G.player.vehicle));
  S.copsDown++;
  if (G.time.game - S.downLineT > 8) {
    S.downLineT = G.time.game;
    radio('officerDown', n.pos.x, n.pos.z, null, true);
  }
  // nearby colleagues get serious
  for (let i = 0; i < S.officers.length; i++) {
    const o = S.officers[i];
    if (o === off || !o.alive) continue;
    if (d2(o.npc.pos.x, o.npc.pos.z, n.pos.x, n.pos.z) > 60 * 60) continue;
    if (byPlayer) o.provoked = true;
    else if (hit && hit.instigator && hit.instigator.type === 'npc' && hit.instigator.alive) o.npcTarget = hit.instigator;
  }
  G.events.emit('police:officerDown', { npc: n, byPlayer });
}

/** spawn an officer on foot (pos) or seated (vehicle + seat) */
export function spawnOfficer(kind, opts) {
  const def = OFFICER[kind] || OFFICER.officer;
  const o = opts || {};
  if (!G.npcs || typeof G.npcs.spawn !== 'function') return null;
  let npc = null;
  try {
    const spec = {
      pos: o.pos || (o.vehicle ? o.vehicle.pos : null),
      yaw: o.yaw || 0,
      preset: def.preset,
      faction: def.faction,
      weapon: 'pistol',
      health: def.health,
      name: def.name,
      traits: { brave: 1, lawful: 1, aggr: 0.45, curious: 0.2, drunk: 0 },
      persistent: true,
      behavior: 'scripted',
    };
    if (o.vehicle) {
      spec.inVehicle = o.vehicle;
      spec.seat = o.seat || 0;
    }
    npc = G.npcs.spawn(spec);
  } catch (err) {
    reportError(err, 'police', 'spawnOfficer');
  }
  if (!npc) return null;
  if (o.vehicle && npc.vehicle !== o.vehicle) {
    // the seat was refused (taken): keep the officer on foot next to the car
    if (!npc.vehicle && o.vehicle.pos) npc.pos.set(npc.pos.x, npc.pos.y, npc.pos.z);
  }
  npc.armor = def.armor;
  npc.skill = def.skill;
  npc.maxHealth = def.health;
  npc.health = def.health;
  const off = new Officer(npc, kind, o.unit || null, o.seat);
  npc._pol = off;
  off.setWeapon(def.soft && S.level <= 2 ? def.soft : def.weapon, false);
  S.officers.push(off);
  const key = kind === 'officer' ? 'foot' : kind;
  S.stats.spawned[key] = (S.stats.spawned[key] || 0) + 1;
  return off;
}

/** despawn an officer now */
export function removeOfficer(off) {
  if (off.gone) return;
  off.gone = true;
  const n = off.npc;
  try {
    if (G.weapons && G.weapons.detachFrom) G.weapons.detachFrom(n);
  } catch (_) {
    /* weapon gone */
  }
  if (n) n._pol = null;
  try {
    if (G.npcs && G.npcs.despawn && G.npcs.list.indexOf(n) >= 0) G.npcs.despawn(n);
  } catch (err) {
    reportError(err, 'police', 'despawn officer');
  }
  const i = S.officers.indexOf(off);
  if (i >= 0) S.officers.splice(i, 1);
}

/** per fixed tick: officer AI, cleanup of the dead / left-behind */
export function officersTick(dt) {
  S.arrestT = 0;
  const P = G.player;
  for (let i = S.officers.length - 1; i >= 0; i--) {
    const o = S.officers[i];
    const n = o.npc;
    if (!n || o.gone || (G.npcs && G.npcs.list.indexOf(n) < 0 && !n.alive)) {
      if (!o.gone) {
        o.gone = true;
        if (n) n._pol = null;
      }
      S.officers.splice(i, 1);
      continue;
    }
    o.tick(dt);
    // cleanup: corpses / stood-down officers out of view or far
    if (!P || !P.pos) continue;
    const far2 = d2(n.pos.x, n.pos.z, P.pos.x, P.pos.z);
    const rideHome = n.vehicle && o.unit && o.unit.gone;
    const leaving = o.mode === 'leave' && !n.vehicle;
    if (rideHome || (o.dead && (o.deadT > 90 || (o.deadT > 20 && far2 > 40 * 40 && !cameraSees(n.pos.x, n.pos.y, n.pos.z, 1)))) ||
      (leaving && ((far2 > 45 * 45 && !cameraSees(n.pos.x, n.pos.y, n.pos.z, 1)) || o.standT > 32)) ||
      (!n.vehicle && far2 > 420 * 420 && !cameraSees(n.pos.x, n.pos.y, n.pos.z, 1))) {
      removeOfficer(o);
    }
  }
  // arrest feedback (prompt while an officer is about to cuff the player)
  if (G.ui && typeof G.ui.prompt === 'function') {
    if (S.arrestT > 0.25) {
      arrestPrompt = true;
      const left = Math.max(0, ARREST_TIME - S.arrestT);
      G.ui.prompt('確保されそうだ! 走って振り切れ (' + left.toFixed(1) + ')', { icon: 'warning' });
    } else if (arrestPrompt) {
      arrestPrompt = false;
      G.ui.prompt(null);
    }
  }
  if (S.arrestT > 0) {
    arrestEvent.t = S.arrestT;
    G.events.emit('police:arrestProgress', arrestEvent);
  }
}

/** officers on foot (alive, not standing down) */
export function countOnFoot() {
  let c = 0;
  for (let i = 0; i < S.officers.length; i++) {
    const o = S.officers[i];
    if (o.alive && !o.npc.vehicle && o.mode !== 'leave') c++;
  }
  return c;
}

/** an officer nearest to (x, z) that can act */
export function nearestOfficer(x, z, r, filter) {
  let best = null;
  let bd = r * r;
  for (let i = 0; i < S.officers.length; i++) {
    const o = S.officers[i];
    if (!o.active || (filter && !filter(o))) continue;
    const dd = d2(o.npc.pos.x, o.npc.pos.z, x, z);
    if (dd < bd) {
      bd = dd;
      best = o;
    }
  }
  return best;
}

export { pick };
