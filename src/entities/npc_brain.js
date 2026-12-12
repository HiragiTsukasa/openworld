// MUGEN CITY — pedestrian brain: activities (a small priority state machine), stimulus
// reactions (§13), witnesses / police calls, fights, followers. Pure functions over Npc objects
// (npc_agent.js); no imports of the agent to keep the module graph acyclic.
//
// Activities (`npc.act`) with priorities: ambient 0 (walk / stand / sit), look 1, film / cheer 2,
// crowd / help / collect 3, call / enterVehicle 4, flee / riot 5, cower / handsUp / fight 6,
// dive 8, ragdoll / getup / injured / burning / vehicle 9, scripted 10. A reaction only replaces
// an activity of lower priority; finished activities `resume()` the base behaviour.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { C, S, T, KIND_INDEX, rnd, chance, clamp, d2, culprit, playerEntity, pick, weighted, wrap, playerWeaponType } from './npc_shared.js';
import { LINES } from './npc_lines.js';
import { makeProp, releaseProp } from './npc_props.js';
import { ambientWeights, findUse, leaveQueue, queueSpot, chatTick, findCover, remark, waryOfPlayer } from './npc_social.js';

export function hasLines(cat) {
  return !!LINES[cat];
}

// ---------------------------------------------------------------------------------------------
// activity plumbing
// ---------------------------------------------------------------------------------------------

/** begin(npc, act, prio, dur) → npc.actP (reset) — the caller fills the params */
export function setAct(n, act, prio, dur) {
  const old = ACTS[n.act];
  if (old && old.exit && n.act !== act) {
    try {
      old.exit(n, act);
    } catch (_) {
      /* never block a transition */
    }
  }
  const A = ACTS[act] || ACTS.stand;
  n.act = ACTS[act] ? act : 'stand';
  n.prio = prio || 0;
  n.actT = 0;
  n.actDur = dur || 0;
  n.behavior = A.beh;
  const p = n.actP;
  p.stage = 0;
  p.flag = false;
  p.n = 0;
  p.a = 0;
  p.b = 0;
  p.kind = '';
  p.fn = null;
  p.run = false;
  p.line = null;
  p.entered = false;
  p.noRagdoll = false;
  p.retaliate = 0;
  if (act !== 'fight') p.target = null;
  n.thinkT = 0;
  return p;
}

const begin = setAct;

/** resume(npc) — back to the base behaviour (wander / follow / idle / scripted / riot) */
export function resume(n) {
  if (!n.alive || n.vehicle) return;
  if (n.state === 'ragdoll' || n.rag) return;
  n.setUpper(null);
  n.setFilming(false);
  if (n.handKind && n.handKind !== 'bag') n.hold(null);
  if (S.rioting && n.base !== 'scripted' && !n.hired && n.faction !== 'police') {
    begin(n, 'riot', 5, 0);
    return;
  }
  const bp = n.baseP;
  switch (n.base) {
    case 'follow': {
      const p = begin(n, 'follow', 0, 0);
      p.target = bp.target;
      break;
    }
    case 'idle':
      begin(n, 'stand', 0, 0);
      break;
    case 'scripted':
      begin(n, 'scripted', 10, 0);
      break;
    case 'scene':
      if (n.scene && n.scene.active) begin(n, 'scene', 1, 0);
      else {
        n.base = 'wander';
        n.scene = null;
        begin(n, 'walk', 0, 0);
      }
      break;
    case 'guard': {
      const p = begin(n, 'stand', 0, 0);
      p.kind = 'guard';
      break;
    }
    default:
      begin(n, 'walk', 0, 0);
  }
  if (n.mood !== 'dead') n.mood = n.mem.fear > 0.6 ? 'scared' : 'calm';
}

/** setBehavior(npc, name, params) — public behaviour switch (see Npc.setBehavior) */
export function setBehavior(n, name, p) {
  if (!n.alive) return;
  if (n.vehicle && name !== 'scripted' && name !== 'follow' && name !== 'wander' && name !== 'idle') n.exitVehicle({ keepAct: true });
  const now = G.time.game;
  switch (name) {
    case 'wander':
      n.base = 'wander';
      resume(n);
      break;
    case 'idle':
      if (p && p.duration > 0) begin(n, 'stand', 1, p.duration);
      else {
        n.base = 'idle';
        resume(n);
      }
      break;
    case 'goto': {
      const pos = p && p.pos;
      if (!pos) break;
      const a = begin(n, 'goto', 1, 0);
      a.x = pos.x;
      a.z = pos.z;
      a.run = !!(p && p.run);
      a.fn = (p && p.onArrive) || null;
      a.b = p && p.stopDist > 0 ? p.stopDist : 0.6;
      n.nav.path = null;
      n.nav.pathI = 0;
      if (p.path !== false && G.roads && G.roads.walkPath && d2(pos.x, pos.z, n.pos.x, n.pos.z) > 45 * 45) {
        try {
          const w = G.roads.walkPath(n.pos.x, n.pos.z, pos.x, pos.z);
          if (w && w.points && w.points.length > 1 && w.length < 4000) {
            n.nav.path = w.points;
            n.nav.pathI = 0;
          }
        } catch (_) {
          n.nav.path = null;
        }
      }
      break;
    }
    case 'follow':
      n.base = 'follow';
      n.baseP.target = (p && p.target) || n.baseP.target || G.player;
      n.baseP.dist = p && p.dist > 0 ? p.dist : 2.2;
      resume(n);
      break;
    case 'attack': {
      const t = (p && p.target) || n.target || G.player;
      startFight(n, t, null);
      break;
    }
    case 'flee': {
      const from = (p && (p.from || p.target)) || n.target || n.pos;
      startFlee(n, from, p && p.duration > 0 ? p.duration : 8, false);
      break;
    }
    case 'cower':
      begin(n, 'cower', 6, p && p.duration > 0 ? p.duration : 6);
      n.mood = 'scared';
      break;
    case 'scripted':
      n.base = 'scripted';
      n.baseP.react = !!(p && p.react);
      resume(n);
      n.actP.noRagdoll = !!(p && p.noRagdoll);
      break;
    case 'enterVehicle': {
      const a = begin(n, 'enterVehicle', 4, 0);
      a.target = p && p.target;
      a.n = p && Number.isFinite(p.seat) ? p.seat : 1;
      a.run = !!(p && p.run);
      break;
    }
    case 'riot':
      begin(n, 'riot', 5, 0);
      break;
    case 'busWait':
      // wait at the nearest bus stop (p.poi forces one); wanders when none is near
      n.base = 'wander';
      if (!findBusStop(n, p && p.poi)) resume(n);
      break;
    default:
      n.base = 'wander';
      resume(n);
  }
  void now;
}

/** react(npc, 'flee'|'cower'|'look', from, dur) — helper for the agent */
export function react(n, kind, from, dur) {
  if (kind === 'flee') startFlee(n, from, dur || 8, false);
  else if (kind === 'cower') begin(n, 'cower', 6, dur || 5);
  else startLook(n, from, dur || 2, null);
}

function setTargetPos(p, from) {
  const fp = from && from.pos ? from.pos : from;
  if (fp && Number.isFinite(fp.x)) p.from.set(fp.x, fp.y || 0, fp.z);
}

function startFlee(n, from, dur, scream) {
  if (!n.alive) return;
  const p = begin(n, 'flee', 5, dur);
  p.target = from && from.pos ? from : null;
  setTargetPos(p, from || n.pos);
  n.mood = 'scared';
  n.setUmbrella(false);
  n.setFilming(false);
  if (n.handKind) n.hold(null);
  if (scream) screamNow(n);
}

function startLook(n, at, dur, line) {
  const p = begin(n, 'look', 1, dur);
  setTargetPos(p, at);
  p.target = at && at.pos ? at : null;
  p.line = line;
  return p;
}

export function startFight(n, target, line) {
  if (!n.alive || !target || target === n || target.alive === false) return;
  if (n.vehicle) n.exitVehicle({ keepAct: true });
  const fresh = n.act !== 'fight';
  const p = begin(n, 'fight', 6, 0);
  // draw + aim before the first shot: a gunman who just picked a fight never fires in the same
  // instant (the target gets a fair moment to react, and a group's first volley is staggered
  // instead of three simultaneous hits). Switching targets mid-fight only needs a short re-aim.
  if (n.weapon === 'pistol') p.b = fresh ? rnd(0.7, 1.4) : rnd(0.25, 0.5);
  p.target = target;
  n.target = target;
  n.mood = 'angry';
  n.setUmbrella(false);
  n.setFilming(false);
  if (n.weapon === 'pistol') n.hold('pistol');
  else if (n.weapon === 'bat') n.hold('bat');
  else n.hold(null);
  if (line !== false) n.say(line || 'attack');
}

/** screamNow(npc) — scream sound + a queued 'scream' stimulus (panic spreads next tick) */
export function screamNow(n) {
  if (S.screamCd > 0) return;
  S.screamCd = 0.35;
  if (G.audio) G.audio.play(n.gender === 'f' ? 'scream_f' : 'scream_m', { pos: n.pos, volume: 0.75, pitch: n.voicePitch });
  queueStimulus('scream', n.pos, 16, 0.7, n);
}

export function queueStimulus(kind, pos, radius, intensity, source) {
  if (S.queue.length >= 12) return;
  S.queue.push({ kind, pos: new THREE.Vector3(pos.x, pos.y, pos.z), radius, intensity, source, internal: true });
}

/** ragdoll slots full → the oldest settled-ish corpse body is frozen */
export function freeRagdollSlot(except) {
  let worst = null;
  let wt = -1;
  for (let i = 0; i < S.list.length; i++) {
    const o = S.list[i];
    if (o === except || !o.rag) continue;
    const score = (o.alive ? 0 : 100) + o.ragT;
    if (score > wt) {
      wt = score;
      worst = o;
    }
  }
  if (worst && (!worst.alive || worst.ragT > 1.5)) worst._settle();
}

// ---------------------------------------------------------------------------------------------
// calls to the police (witnesses)
// ---------------------------------------------------------------------------------------------

/** scheduleCall(npc, type, pos, {severity, instigator, victim, delay}) */
export function scheduleCall(n, type, pos, o) {
  if (!n.alive || n.call || n.hired || n.faction === 'gang_a' || n.faction === 'gang_b' || n.archetype === 'police') return false;
  n.call = {
    type,
    x: pos.x,
    y: pos.y || n.pos.y,
    z: pos.z,
    severity: (o && o.severity) || 1,
    instigator: (o && o.instigator) || null,
    victim: (o && o.victim) || null,
    delay: o && o.delay >= 0 ? o.delay : rnd(1.2, 3.5),
    wait: 0,
    started: false,
    line: (o && o.line) || 'call',
  };
  n.isWitness = true;
  return true;
}

function startCall(n) {
  const c = n.call;
  if (!c) return;
  const p = begin(n, 'call', 4, rnd(5, 7.5));
  c.started = true;
  S.callers++;
  n.setUmbrella(false);
  n.setFilming(false);
  n.hold('phone');
  n.setAnim('phone', 0.25);
  if (c.instigator && c.instigator.pos) n.lookAt(c.instigator, 2);
  n.say(c.line, { force: true });
  p.x = c.x;
  p.z = c.z;
  if (G.ui && G.ui.marker && G.ui.marker.add) {
    try {
      G.ui.marker.add({ id: 'npc_call_' + (n.id || n.seed), entity: n, icon: 'phone', color: '#FF3D71', label: '通報中', height: 2.25, distance: false, edge: true, maxDist: 90 });
    } catch (_) {
      /* ui marker unavailable */
    }
  }
}

/** cancelCall(npc, interrupted) — drops a pending / running call */
export function cancelCall(n, interrupted) {
  const c = n.call;
  if (!c) return;
  n.call = null;
  if (c.started) {
    S.callers = Math.max(0, S.callers - 1);
    if (G.ui && G.ui.marker && G.ui.marker.remove) G.ui.marker.remove('npc_call_' + (n.id || n.seed));
    if (n.handKind === 'phone') n.hold(null);
    if (interrupted && n.alive) n.say('callStop', { force: true });
  }
}

const callEvent = { npc: null, type: '', pos: null, severity: 1, instigator: null, victim: null };

function completeCall(n) {
  const c = n.call;
  if (!c) return;
  n.call = null;
  S.callers = Math.max(0, S.callers - 1);
  if (G.ui && G.ui.marker && G.ui.marker.remove) G.ui.marker.remove('npc_call_' + (n.id || n.seed));
  T.v4.set(c.x, c.y, c.z);
  S.stats.calls++;
  if (G.police && G.police.reportCrime) {
    S.reporting = true;
    try {
      G.police.reportCrime(c.type, T.v4, { severity: c.severity * 0.6, instigator: c.instigator || undefined, victim: c.victim || undefined, witness: n });
    } catch (_) {
      /* police unavailable */
    }
    S.reporting = false;
  }
  callEvent.npc = n;
  callEvent.type = c.type;
  callEvent.pos = T.v4;
  callEvent.severity = c.severity;
  callEvent.instigator = c.instigator;
  callEvent.victim = c.victim;
  G.events.emit('npc:witnessCall', callEvent);
  n.say('called', { force: true });
  if (n.handKind === 'phone') n.hold(null);
}

// ---------------------------------------------------------------------------------------------
// damage / death / ragdoll hooks (called by the agent)
// ---------------------------------------------------------------------------------------------

function isHostileToMe(n, e) {
  if (!e || e === n) return false;
  if (e === G.player) return n.mem.anger > 0.3 || n.mem.aggrT > G.time.game - 20;
  return true;
}

export function onHurt(n, amount, info, src) {
  const now = G.time.game;
  const t = n.traits;
  if (src) {
    n.lastAttacker = src;
    n.lastHurtT = now;
    if (src === G.player) {
      n.mem.aggrT = now;
      if (t.brave > 0.55 || t.aggr > 0.6) n.mem.anger = Math.min(1, n.mem.anger + 0.5);
      else n.mem.fear = Math.min(1, n.mem.fear + 0.6);
    }
  }
  if (n.call) cancelCall(n, true);
  if (n.vehicle) {
    if (n.seat > 0 && chance(0.5)) {
      const from = src && src.pos ? src : n.pos;
      n.exitVehicle({ keepAct: true });
      startFlee(n, from, 9, true);
    }
    return;
  }
  if (n.prio >= 9) return;
  // hit reaction
  const d = info && info.dir;
  const ch = n.character;
  if (d && (d.x || d.z)) {
    const f = Math.sin(n.yaw) * d.x + Math.cos(n.yaw) * d.z;
    ch.playOneShot(f > 0.3 ? 'hitBack' : f < -0.3 ? 'hitFront' : 'hit', { dir: d });
  } else ch.playOneShot('hit');
  if (G.audio && chance(0.6)) G.audio.play('voice_' + n.gender + '_pain', { pos: n.pos, volume: 0.7, pitch: n.voicePitch });
  if (chance(0.3)) n.say('hurt');
  if (info && info.type === 'fire') {
    if (!n.onFire && n.act !== 'flee') startFlee(n, info.point || n.pos, 5, true);
    return;
  }
  const armed = !!n.weapon;
  const fighter = n.hired || armed || n.faction === 'police' || n.faction === 'gang_a' || n.faction === 'gang_b' || n.archetype === 'guard' || S.rioting;
  if (src && src.alive !== false && src.pos && fighter && !(n.hired && src === G.player)) {
    if (n.act !== 'fight' || n.actP.target !== src) {
      // officers are driven by the police module (base 'scripted', react off): like the gunfire
      // reaction, damage never hijacks them, nor pre-empts a reaction of priority >= 6
      if (n.faction === 'police' && ((n.base === 'scripted' && !n.baseP.react) || !prioOk(n, 6))) return;
      startFight(n, src, n.hired ? 'followerFight' : 'retaliate');
    }
    return;
  }
  if (n.hired) return;
  // civilians run (the brave / aggressive may turn round and fight a bare-handed attacker)
  startFlee(n, src && src.pos ? src : (info && info.point) || n.pos, rnd(9, 14), true);
  if (src && src.pos && t.aggr > 0.55 && t.brave > 0.5 && info && info.type === 'melee' && (src !== G.player || playerWeaponType() !== 'gun')) n.actP.retaliate = rnd(0.7, 1.3);
  if (src === G.player && t.lawful > 0.35) scheduleCall(n, 'assault', n.pos, { instigator: src, victim: n, delay: rnd(2, 4) });
  n.say('flee');
}

export function onIgnite(n) {
  if (!n.alive || n.vehicle || n.prio >= 9 && n.act !== 'burning') return;
  begin(n, 'burning', 9, rnd(4, 7));
  n.mood = 'scared';
}

export function onDeath(n, info, src) {
  if (n.leader === null && n.group) {
    for (let i = 0; i < n.group.length; i++) if (n.group[i] !== n) n.group[i].leader = null;
  }
  const fi = S.followers.indexOf(n);
  if (fi >= 0) S.followers.splice(fi, 1);
  if (n.hired) clearFollowerFlags(n);
  n.hired = false;
  dropLoot(n);
  queueStimulus('scream', n.pos, 14, 0.8, n);
  void info;
  void src;
}

/** after a ragdoll settled: get up / stay down injured (the agent placed the group) */
export function afterRagdoll(n) {
  const now = G.time.game;
  if (n.health < n.maxHealth * 0.3 && chance(0.75) && !n.hired) {
    begin(n, 'injured', 9, rnd(6, 12));
    n.state = 'injured';
    n.setAnim('lie', 0.2);
    return;
  }
  n.getUp();
  begin(n, 'getup', 9, 1.15);
  const src = n.lastAttacker && now - (n.lastHurtT || -99) < 6 ? n.lastAttacker : null;
  if (!n.afterGetUp && src) n.afterGetUp = src;
}

function afterGetUp(n) {
  const src = n.afterGetUp;
  n.afterGetUp = null;
  const t = n.traits;
  if (n.hired) {
    resume(n);
    return;
  }
  if (src && src.pos && src.alive !== false) {
    const attacker = src.type === 'vehicle' ? src.driver : src;
    if (n.carjacked) {
      n.carjacked = false;
      if (t.aggr > 0.5 && attacker && attacker.alive !== false && attacker.pos) {
        startFight(n, attacker, 'carjacked');
        return;
      }
      startFlee(n, src, 8, false);
      n.say('carjacked');
      if (attacker === G.player) scheduleCall(n, 'vehicleTheft', n.pos, { instigator: attacker, victim: n, delay: rnd(3, 5) });
      return;
    }
    if (attacker && attacker.pos && attacker.alive !== false && (t.aggr > 0.6 || n.faction !== 'civilian' || S.rioting) && !(attacker === G.player && playerWeaponType() === 'gun')) {
      startFight(n, attacker, n.faction === 'civilian' ? 'bump' : 'retaliate');
      return;
    }
    startFlee(n, src, rnd(6, 10), false);
    n.say(src.type === 'vehicle' ? 'diveAfter' : 'getUp');
    return;
  }
  n.say('getUp');
  resume(n);
}

// ---------------------------------------------------------------------------------------------
// loot
// ---------------------------------------------------------------------------------------------

const pickups = [];

function dropLoot(n) {
  if (n.dropped) return;
  n.dropped = true;
  const base = n.archetype === 'rich' ? 600 : n.archetype === 'office' ? 260 : n.archetype === 'gang' ? 420 : n.archetype === 'tourist' ? 320 : 120;
  const amount = Math.round((base * rnd(0.2, 1.3)) / 10) * 10;
  if (amount >= 10) spawnCash(n.pos, amount);
  if (n.weapon === 'pistol' || n.weapon === 'bat') makePickup(n.pos, n.weapon, 1);
}

/**
 * spawnCash(pos, amount) → pickup entity. NPC loot is a light pickup entity (no physics body:
 * it never blocks vehicles or spawn-corridor checks); the interaction module auto-collects it.
 */
export function spawnCash(pos, amount) {
  return makePickup(pos, 'cash', amount);
}

/** shared pickup look: a banknote bundle with a paper band / the weapon's hand-prop mesh */
let cashGeo = null;
let cashMat = null;

function tint(g, r, gg, b) {
  const geo = g.index ? g.toNonIndexed() : g;
  const n = geo.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = r;
    a[i * 3 + 1] = gg;
    a[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.dispose();
  return geo;
}

function pickupMesh(kind) {
  if (kind === 'pistol' || kind === 'bat') {
    const m = makeProp(kind);
    if (m) m.scale.setScalar(1.25);
    return m;
  }
  if (!cashGeo) {
    const parts = [tint(new THREE.BoxGeometry(0.17, 0.05, 0.08), 0.62, 0.74, 0.6), tint(new THREE.BoxGeometry(0.035, 0.056, 0.085), 0.95, 0.9, 0.78)];
    let total = 0;
    for (const g of parts) total += g.attributes.position.array.length;
    const pos = new Float32Array(total);
    const nor = new Float32Array(total);
    const clr = new Float32Array(total);
    let o = 0;
    for (const g of parts) {
      pos.set(g.attributes.position.array, o);
      nor.set(g.attributes.normal.array, o);
      clr.set(g.attributes.color.array, o);
      o += g.attributes.position.array.length;
      g.dispose();
    }
    cashGeo = new THREE.BufferGeometry();
    cashGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    cashGeo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    cashGeo.setAttribute('color', new THREE.BufferAttribute(clr, 3));
    cashMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, emissive: 0x1d3a12, emissiveIntensity: 0.35 });
  }
  const m = new THREE.Mesh(cashGeo, cashMat);
  m.castShadow = true;
  return m;
}

/** pickup entity (interaction auto-collects `type: 'pickup'` with collect()); tossed, then lies */
function makePickup(pos, kind, amount) {
  if (!G.entities || !G.scene) return null;
  const mesh = pickupMesh(kind);
  if (!mesh) return null;
  const x = pos.x + rnd(-0.45, 0.45);
  const z = pos.z + rnd(-0.45, 0.45);
  const gy = G.world && G.world.groundAt ? G.world.groundAt(x, z, pos.y + 1) : pos.y;
  const y0 = pos.y + 0.7;
  mesh.position.set(x, y0, z);
  mesh.rotation.set(0, rnd(0, 6.28), 0);
  G.scene.add(mesh);
  const e = {
    type: 'pickup',
    name: kind === 'cash' ? '現金' : kind === 'pistol' ? 'ピストル' : 'バット',
    pos: new THREE.Vector3(x, Number.isFinite(gy) ? gy : pos.y, z),
    radius: 0.3,
    alive: true,
    dynamic: false,
    kind,
    amount,
    life: 90,
    vy: 2.2,
    y: y0,
    t0: G.time.game,
    mesh,
    collect(player) {
      if (!e.alive || G.time.game - e.t0 < 0.4) return;
      if (kind === 'cash') {
        if (G.economy && G.economy.add) G.economy.add(amount, 'pickup');
        if (G.ui && G.ui.floatText) G.ui.floatText(e.pos, '+¥' + amount.toLocaleString('ja-JP'), { kind: 'money' });
        if (G.audio) G.audio.play('money', { pos: e.pos });
      } else {
        if (G.inventory && G.inventory.give) G.inventory.give(kind, 1);
        if (kind === 'pistol' && G.inventory && G.inventory.addAmmo) G.inventory.addAmmo('pistol', 24);
        if (G.ui && G.ui.notify) G.ui.notify((kind === 'pistol' ? 'ピストル' : 'バット') + 'を拾った', { icon: kind === 'pistol' ? 'w_pistol' : 'w_bat', type: 'good' });
        if (G.audio) G.audio.play('pickup', { pos: e.pos });
      }
      removePickup(e);
      void player;
    },
  };
  G.entities.add(e);
  pickups.push(e);
  return e;
}

function removePickup(e) {
  e.alive = false;
  const i = pickups.indexOf(e);
  if (i >= 0) pickups.splice(i, 1);
  if (G.entities) G.entities.remove(e);
  if (e.mesh) {
    if (e.kind === 'cash') {
      if (e.mesh.parent) e.mesh.parent.remove(e.mesh);
    } else releaseProp(e.mesh);
    e.mesh = null;
  }
}

/** tickPickups(dt) — toss / spin / expiry (per frame) */
export function tickPickups(dt) {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const e = pickups[i];
    e.life -= dt;
    if (e.life <= 0) {
      removePickup(e);
      continue;
    }
    const m = e.mesh;
    if (!m) continue;
    const rest = e.pos.y + 0.03;
    if (e.vy !== 0 || e.y > rest) {
      e.vy -= 14.7 * dt;
      e.y += e.vy * dt;
      if (e.y <= rest) {
        e.y = rest;
        e.vy = Math.abs(e.vy) > 1.2 ? -e.vy * 0.3 : 0;
      }
    }
    m.position.y = e.y + (e.vy === 0 ? 0.06 + 0.04 * Math.sin((G.time.game - e.t0) * 3) : 0);
    m.rotation.y += dt * 1.6;
  }
}

export function clearPickups() {
  for (let i = pickups.length - 1; i >= 0; i--) removePickup(pickups[i]);
}

export const pickupList = pickups;

// ---------------------------------------------------------------------------------------------
// activities
// ---------------------------------------------------------------------------------------------

function locoAnim(n, run) {
  const sp = Math.hypot(n.velocity.x, n.velocity.z);
  if (sp < 0.15 && n.wantSpeed < 0.05) {
    if (n.anim === 'walk' || n.anim === 'run' || n.anim === 'flee' || n.anim === 'sprint') n.setAnim('idle', 0.3);
    else if (!n.anim) n.setAnim('idle', 0.3);
    n.state = 'idle';
    return;
  }
  const name = run === 'flee' ? 'flee' : sp > 2.4 || run === true ? 'run' : 'walk';
  n.setAnim(name, 0.25);
  n.state = name === 'walk' ? 'walk' : name === 'flee' ? 'flee' : 'run';
}

const AMBIENT = {
  civilian: { phone: 2, look: 2, smoke: 0.5, bench: 1, window: 1 },
  office: { phone: 4, look: 1, smoke: 1, bench: 0.3 },
  nightlife: { chat: 3, phone: 1.5, smoke: 1.5, dance: 1 },
  drunk: { drunk: 3, bench: 1, look: 1 },
  student: { chat: 2, phone: 3, look: 1 },
  elderly: { bench: 4, look: 2, chat: 1 },
  jogger: { stretch: 2 },
  tourist: { photo: 5, look: 2, phone: 1 },
  hiker: { photo: 2, look: 3 },
  beach: { sunbathe: 4, chat: 2, photo: 1 },
  worker: { smoke: 2, lean: 2, phone: 1 },
  farmer: { look: 2, stretch: 1 },
  gang: { lean: 3, smoke: 2, chat: 2 },
  guard: { look: 3, lean: 1 },
  police: { look: 3, phone: 1 },
  rich: { phone: 3, look: 1, photo: 1 },
};

function startAmbient(n) {
  const w = ambientWeights(n, AMBIENT[n.archetype] || AMBIENT.civilian);
  const k = weighted(w);
  const t = n.traits;
  switch (k) {
    case 'phone': {
      const p = begin(n, 'stand', 0, rnd(6, 14));
      p.kind = 'phone';
      break;
    }
    case 'smoke': {
      const p = begin(n, 'stand', 0, rnd(8, 16));
      p.kind = 'smoke';
      break;
    }
    case 'lean': {
      const p = begin(n, 'stand', 0, rnd(10, 22));
      p.kind = 'lean';
      break;
    }
    case 'look': {
      const p = begin(n, 'stand', 0, rnd(2, 4.5));
      p.kind = 'look';
      break;
    }
    case 'window': {
      // window shopping: face the lot side of the sidewalk for a while
      const p = begin(n, 'stand', 0, rnd(4, 9));
      p.kind = 'window';
      break;
    }
    case 'photo': {
      const p = begin(n, 'stand', 0, rnd(4, 7));
      p.kind = 'photo';
      break;
    }
    case 'stretch': {
      const p = begin(n, 'stand', 0, rnd(4, 7));
      p.kind = 'stretch';
      break;
    }
    case 'dance': {
      const p = begin(n, 'stand', 0, rnd(6, 10));
      p.kind = 'dance';
      break;
    }
    case 'drunk':
      n.say('drunk');
      break;
    case 'sunbathe':
      if (G.world && G.world.surfaceAt && G.world.surfaceAt(n.pos.x, n.pos.z) === 'sand') {
        const p = begin(n, 'stand', 0, rnd(25, 60));
        p.kind = 'sunbathe';
      }
      break;
    case 'chat':
      if (n.group && n.leader === null && n.group.length > 1) {
        const p = begin(n, 'stand', 0, rnd(8, 16));
        p.kind = 'chat';
      } else if (chance(0.5)) {
        const p = begin(n, 'stand', 0, rnd(6, 12));
        p.kind = 'phone';
      }
      break;
    case 'vend':
    case 'atm':
      if (!findUse(n, k, begin) && chance(0.5)) {
        const p = begin(n, 'stand', 0, rnd(2, 4));
        p.kind = 'look';
      }
      break;
    case 'bench':
      if (!findBench(n)) {
        const p = begin(n, 'stand', 0, rnd(3, 5));
        p.kind = 'look';
      }
      break;
    case 'bus':
      if (!findBusStop(n)) {
        const p = begin(n, 'stand', 0, rnd(3, 5));
        p.kind = 'phone';
      }
      break;
    default:
      break;
  }
  void t;
}

function benchFilter(e) {
  return e.type === 'prop' && typeof e.getSeat === 'function' && !e.broken;
}

// ---- bus stops: ambient passengers wait before the bus arrives (transit boards them) ---------------
const busWaiters = new Map(); // poi.id → [npc]
function findBusStop(n, forced) {
  const W = G.world;
  if (!W || !W.poisNear) return false;
  const stops = forced && Number.isFinite(forced.x) ? [forced] : W.poisNear(n.pos.x, n.pos.z, 40, 'bus_stop');
  if (!stops || !stops.length) return false;
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < stops.length; i++) {
    const p = stops[i];
    const q = busWaiters.get(p.id);
    if (q && q.length >= 4) continue;
    const dd = d2(p.x, p.z, n.pos.x, n.pos.z);
    if (dd < bd) {
      bd = dd;
      best = p;
    }
  }
  if (!best) return false;
  let q = busWaiters.get(best.id);
  if (!q) {
    q = [];
    busWaiters.set(best.id, q);
  }
  q.push(n);
  const p = begin(n, 'busWait', 0, rnd(45, 120));
  p.target = best;
  p.kind = chance(0.6) ? 'phone' : 'idle';
  n.waitingBus = best;
  return true;
}

function leaveBusStop(n) {
  const poi = n.waitingBus;
  n.waitingBus = null;
  const q = poi ? busWaiters.get(poi.id) : null;
  if (!q) return;
  const i = q.indexOf(n);
  if (i >= 0) q.splice(i, 1);
  if (!q.length) busWaiters.delete(poi.id);
}

/** queue spot i beside the stop, along the kerb (lane direction when known) → out {x, z, yaw} */
function busSpot(poi, i, out) {
  let dx = Math.cos(poi.yaw || 0);
  let dz = -Math.sin(poi.yaw || 0);
  let fx = Math.sin(poi.yaw || 0);
  let fz = Math.cos(poi.yaw || 0);
  const R = G.roads;
  if (R && R.nearestLane) {
    const nl = R.nearestLane(poi.x, poi.z, 18);
    if (nl && nl.lane && R.lanePoint) {
      const lp = R.lanePoint(nl.lane, nl.s, T.p);
      const l = Math.hypot(lp.dx, lp.dz) || 1;
      dx = lp.dx / l;
      dz = lp.dz / l;
      fx = nl.x - poi.x;
      fz = nl.z - poi.z;
      const fl = Math.hypot(fx, fz) || 1;
      fx /= fl;
      fz /= fl;
    }
  }
  const k = 0.9 + Math.max(0, i) * 0.85;
  out.x = poi.x - dx * k - fx * 0.3;
  out.z = poi.z - dz * k - fz * 0.3;
  out.yaw = Math.atan2(fx, fz);
  return out;
}

/** waitingAt(poi | {x, z}, r = 12) → NPCs waiting for a bus at that stop (read-only array) */
export function waitingAt(poi, r) {
  _waitOut.length = 0;
  if (!poi) return _waitOut;
  if (poi.id !== undefined && busWaiters.has(poi.id)) {
    const q = busWaiters.get(poi.id);
    for (let i = 0; i < q.length; i++) if (q[i].alive && q[i].act === 'busWait') _waitOut.push(q[i]);
    return _waitOut;
  }
  if (!Number.isFinite(poi.x)) return _waitOut;
  const rr = (r || 12) * (r || 12);
  for (const q of busWaiters.values()) for (let i = 0; i < q.length; i++) if (q[i].alive && q[i].act === 'busWait' && d2(q[i].pos.x, q[i].pos.z, poi.x, poi.z) < rr) _waitOut.push(q[i]);
  return _waitOut;
}
const _waitOut = [];

function findBench(n) {
  if (!G.entities || !G.entities.query) return false;
  const near = T.near;
  G.entities.query(n.pos, 16, benchFilter, near);
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < near.length; i++) {
    const e = near[i];
    if (S.seats.has(e)) continue;
    const dd = n.pos.distanceToSquared(e.pos);
    if (dd < bd) {
      bd = dd;
      best = e;
    }
  }
  near.length = 0;
  if (!best) return false;
  let seat = null;
  try {
    seat = best.getSeat(n);
  } catch (_) {
    seat = null;
  }
  if (!seat || !seat.pos) return false;
  const p = begin(n, 'sit', 0, rnd(15, 45));
  p.target = best;
  p.x = seat.pos.x;
  p.y = seat.pos.y;
  p.z = seat.pos.z;
  p.a = Number.isFinite(seat.yaw) ? seat.yaw : n.yaw;
  S.seats.set(best, n);
  return true;
}

function nearPlayer(n, r) {
  const P = playerEntity();
  if (!P) return null;
  return d2(P.pos.x, P.pos.z, n.pos.x, n.pos.z) < r * r ? P : null;
}

const ACTS = {
  // ---- ambient ----------------------------------------------------------------------------------
  walk: {
    beh: 'wander',
    tick(n, dt, think) {
      const t = n.traits;
      const L = n.leader;
      if (L && (!L.alive || L.vehicle || L.prio >= 5 || L.pos.distanceToSquared(n.pos) > 30 * 30)) n.leader = null;
      if (n.leader) {
        const ld = n.leader;
        if (ld.act === 'stand' && ld.actP.kind === 'chat') {
          const p = begin(n, 'stand', 0, Math.max(2, ld.actDur - ld.actT));
          p.kind = 'chat';
          p.target = ld;
          return;
        }
        // walk beside the leader (alternate sides), at the leader's pace
        const side = n.seed & 1 ? 1 : -1;
        const fx = Math.sin(ld.yaw);
        const fz = Math.cos(ld.yaw);
        const tx = ld.pos.x + fz * 0.75 * side - fx * 0.25;
        const tz = ld.pos.z - fx * 0.75 * side - fz * 0.25;
        const lsp = Math.hypot(ld.velocity.x, ld.velocity.z);
        const dist = Math.sqrt(d2(tx, tz, n.pos.x, n.pos.z));
        n.navTo(tx, tz, Math.min(3.5, Math.max(lsp, ld.walkSpeed * 0.6) + dist * 0.6), think, 0.25);
        if (dist < 0.4 && lsp < 0.2) n.wantSpeed = 0;
        if (n.wantSpeed === 0) n.faceYaw = ld.yaw;
        locoAnim(n, false);
        return;
      }
      let speed = n.walkSpeed;
      const W = G.weather;
      const wet = W && !n.umbrella && n.archetype !== 'beach' ? W.rainIntensity || 0 : 0;
      if (wet > 0.3) speed *= 1.35;
      if (t.drunk > 0.5) n.sway = Math.sin(n.actT * 1.3 + n.seed) * 0.7;
      else n.sway = 0;
      const r = n.navWander(speed, think);
      locoAnim(n, n.archetype === 'jogger' ? true : false);
      if (r === 'wait') {
        if (n.nav.crossT > 2.5 && !n.upper && chance(0.002)) {
          n.hold('phone');
          n.setUpper('phone');
        }
      } else if (n.upper === 'phone' && n.act === 'walk' && !n.call && chance(0.004)) {
        n.setUpper(null);
        n.hold(null);
      }
      if (!think) return;
      if (n.archetype === 'jogger' && n.anim === 'run' && chance(0.02)) n.say('jog');
      // memory of the player: the scared keep away, the angry come back for more
      const P = nearPlayer(n, 9);
      if (P) {
        if (n.mem.fear > 0.5 && !P.vehicle) {
          startFlee(n, P, 6, false);
          n.say('scared');
          return;
        }
        if (n.mem.anger > 0.65 && t.brave > 0.5 && G.time.game - n.mem.aggrT < 120 && !P.vehicle) {
          startFight(n, P, 'retaliate');
          return;
        }
        if (!P.vehicle && !n.waryDone && d2(P.pos.x, P.pos.z, n.pos.x, n.pos.z) < 36) {
          n.waryDone = true;
          if (waryOfPlayer(n, P)) {
            startFlee(n, P, 4, false);
            n.say('repWary');
            return;
          }
        }
        if (!P.vehicle && chance(0.008)) {
          n.lookAt(P, 2.5);
          n.say(remark(n));
        } else if (P.vehicle && Math.abs(P.vehicle.speed || 0) < 2 && chance(0.01)) {
          n.lookAt(P.vehicle, 2.5);
          n.say('carComment');
        }
      }
      if (r !== 'wait' && n.actT > 4 && chance(0.016) && !n.leader) startAmbient(n);
    },
  },

  stand: {
    beh: 'idle',
    tick(n, dt, think) {
      const p = n.actP;
      n.stop();
      if (!p.entered) {
        p.entered = true;
        switch (p.kind) {
          case 'phone':
            n.hold('phone');
            n.setAnim('phone', 0.3);
            if (chance(0.4)) n.say('phone');
            break;
          case 'smoke':
            n.hold('cigarette');
            n.setAnim('smoke', 0.3);
            break;
          case 'lean':
            n.setAnim('lean', 0.4);
            break;
          case 'chat':
            n.setAnim('talk', 0.3);
            break;
          case 'photo':
            n.setFilming(true);
            n.setAnim('idle', 0.3);
            p.a = n.yaw + rnd(-1.2, 1.2);
            if (chance(0.5)) n.say('photo');
            break;
          case 'stretch':
            n.setAnim('idle', 0.3);
            n.character.playOneShot('cheer', { duration: 2 });
            if (chance(0.4)) n.say('stretch');
            break;
          case 'dance':
            n.setAnim(pick(['dance1', 'dance2', 'dance3']), 0.4);
            break;
          case 'sunbathe':
            n.setAnim('lie', 0.6);
            if (chance(0.3)) n.say('sunbathe');
            break;
          case 'window':
            n.setAnim('idle', 0.3);
            p.a = n.yaw + (n.nav.dir > 0 ? -1 : 1) * Math.PI * 0.5;
            break;
          case 'look':
            n.setAnim('idle', 0.3);
            p.a = n.yaw + rnd(-1.6, 1.6);
            break;
          case 'guard':
            n.setAnim('idle', 0.3);
            p.a = n.yaw;
            break;
          default:
            n.setAnim('idle', 0.3);
        }
      }
      n.state = 'idle';
      if (p.kind === 'chat' && p.target && p.target.alive) {
        n.faceYaw = Math.atan2(p.target.pos.x - n.pos.x, p.target.pos.z - n.pos.z);
        if (think && !(p.target.type === 'npc' && chatTick(n, p.target)) && chance(0.03)) n.say('chat');
      } else if (p.kind === 'chat' && n.group) {
        // the leader faces the middle of the group
        let cx = 0;
        let cz = 0;
        let k = 0;
        for (let i = 0; i < n.group.length; i++) {
          const o = n.group[i];
          if (o === n || !o.alive) continue;
          cx += o.pos.x;
          cz += o.pos.z;
          k++;
        }
        if (k > 0) n.faceYaw = Math.atan2(cx / k - n.pos.x, cz / k - n.pos.z);
        let mate = null;
        for (let i = 0; i < n.group.length && !mate; i++) if (n.group[i] !== n && n.group[i].alive) mate = n.group[i];
        if (think && !(mate && chatTick(n, mate)) && chance(0.03)) n.say('chat');
      } else if (p.kind === 'photo' || p.kind === 'window' || p.kind === 'look' || p.kind === 'guard') {
        n.faceYaw = p.a;
        if (p.kind === 'guard' && think && chance(0.02)) p.a = n.yaw + rnd(-1.4, 1.4);
      } else n.faceYaw = NaN;
      if (p.kind === 'smoke' && think && chance(0.08) && G.particles && n.camDist2 < 30 * 30) {
        T.v1.set(n.pos.x + Math.sin(n.yaw) * 0.2, n.pos.y + 1.6, n.pos.z + Math.cos(n.yaw) * 0.2);
        G.particles.emit('smoke', T.v1, { count: 1, scale: 0.15 });
      }
      if (n.actDur > 0 && n.actT >= n.actDur) {
        if (p.kind === 'photo') n.setFilming(false);
        resume(n);
      }
    },
    exit(n) {
      if (n.actP.kind === 'photo') n.setFilming(false);
      if (n.handKind === 'phone' || n.handKind === 'cigarette') n.hold(null);
    },
  },

  sit: {
    beh: 'idle',
    tick(n, dt, think) {
      const p = n.actP;
      if (p.stage === 0) {
        const dist = n.navTo(p.x + Math.sin(p.a) * 0.45, p.z + Math.cos(p.a) * 0.45, n.walkSpeed, think, 0.3);
        locoAnim(n, false);
        if (dist < 0.45 || n.actT > 14) {
          if (dist > 2) {
            resume(n);
            return;
          }
          p.stage = 1;
          n.place(p.x, p.y, p.z, p.a);
          n.setAnim('sit', 0.35, { seat: 'sit' });
          n.state = 'idle';
          n._setCollider(false);
        }
        return;
      }
      n.stop();
      n.velocity.set(0, 0, 0);
      n.faceYaw = p.a;
      n.yaw = p.a;
      if (think && chance(0.01)) n.say(n.archetype === 'elderly' ? 'chat' : 'tired');
      if (n.actDur > 0 && n.actT >= n.actDur) resume(n);
    },
    exit(n) {
      const p = n.actP;
      if (p.target) S.seats.delete(p.target);
      if (p.stage === 1) {
        // stand up in front of the seat
        n.pos.x += Math.sin(p.a) * 0.45;
        n.pos.z += Math.cos(p.a) * 0.45;
        n.place(n.pos.x, NaN, n.pos.z, p.a);
        n._setCollider(true);
      }
    },
  },

  follow: {
    beh: 'follow',
    tick(n, dt, think) {
      const p = n.actP;
      const t = p.target || n.baseP.target;
      if (!t || t.alive === false || !t.pos) {
        if (n.hired) dismissFollower(n, true);
        n.base = 'wander';
        resume(n);
        return;
      }
      if (n.hired && think) followerThink(n, t);
      if (n.act !== 'follow') return;
      const dist = Math.sqrt(d2(t.pos.x, t.pos.z, n.pos.x, n.pos.z));
      const keep = n.baseP.dist || 2.2;
      if (t.vehicle && n.hired) {
        // the player drives off without us: run after the car
        n.navTo(t.pos.x, t.pos.z, dist > 8 ? n.runSpeed : n.walkSpeed, think, keep + 1.5);
      } else {
        const sp = dist > 9 ? n.runSpeed : dist > keep + 2.5 ? n.walkSpeed * 1.6 : n.walkSpeed;
        // stand slightly behind and to the side of the target
        const side = n.seed & 1 ? 1 : -1;
        const fx = Math.sin(t.yaw || 0);
        const fz = Math.cos(t.yaw || 0);
        const tx = t.pos.x - fx * keep * 0.8 + fz * side * 0.9;
        const tz = t.pos.z - fz * keep * 0.8 - fx * side * 0.9;
        n.navTo(tx, tz, sp, think, 0.6);
        if (dist < keep * 0.6) n.wantSpeed = 0;
        if (n.wantSpeed === 0) n.faceYaw = Math.atan2(t.pos.x - n.pos.x, t.pos.z - n.pos.z);
      }
      if (think) n._probe();
      locoAnim(n, false);
      if (dist > 150 && n.hired) {
        // lost: catch up behind the player
        const P = t;
        n.place(P.pos.x - Math.sin(P.yaw || 0) * 3, NaN, P.pos.z - Math.cos(P.yaw || 0) * 3, P.yaw || 0);
      }
    },
  },

  goto: {
    beh: 'goto',
    tick(n, dt, think) {
      const p = n.actP;
      const sp = p.run ? n.runSpeed : n.walkSpeed;
      const dist = n.navTo(p.x, p.z, sp, think, p.b);
      if (think) n._probe();
      locoAnim(n, p.run);
      if (dist <= p.b + 0.05 || (n.blockedT > 6 && dist < 3)) {
        const fn = p.fn;
        n.nav.path = null;
        begin(n, 'stand', 1, n.base === 'scripted' ? 0.1 : 3);
        if (fn) {
          try {
            fn(n);
          } catch (_) {
            /* mission callback */
          }
        }
      }
    },
  },

  // ---- reactions -------------------------------------------------------------------------------
  look: {
    beh: 'idle',
    tick(n, dt) {
      const p = n.actP;
      n.stop();
      if (!p.entered) {
        p.entered = true;
        n.setAnim('idle', 0.3);
        if (p.target) n.lookAt(p.target, n.actDur);
        else n.lookAt(p.from, n.actDur);
        if (p.line) n.say(p.line);
      }
      const fp = p.target && p.target.pos ? p.target.pos : p.from;
      n.faceYaw = Math.atan2(fp.x - n.pos.x, fp.z - n.pos.z);
      n.state = 'idle';
      if (n.actT >= n.actDur) resume(n);
      void dt;
    },
  },

  film: {
    beh: 'idle',
    tick(n, dt, think) {
      const p = n.actP;
      const fp = p.target && p.target.pos ? p.target.pos : p.from;
      const dist = Math.sqrt(d2(fp.x, fp.z, n.pos.x, n.pos.z));
      if (dist < 6) {
        // a little further back
        n.navTo(n.pos.x + (n.pos.x - fp.x) * 0.5, n.pos.z + (n.pos.z - fp.z) * 0.5, n.walkSpeed, think, 0.3);
      } else n.stop();
      if (!p.entered) {
        p.entered = true;
        n.setFilming(true);
        n.say('film');
      }
      n.faceYaw = Math.atan2(fp.x - n.pos.x, fp.z - n.pos.z);
      locoAnim(n, false);
      if (n.actT >= n.actDur) resume(n);
    },
    exit(n) {
      n.setFilming(false);
    },
  },

  cheer: {
    beh: 'idle',
    tick(n) {
      const p = n.actP;
      n.stop();
      if (!p.entered) {
        p.entered = true;
        n.setAnim(p.kind || 'cheer', 0.3);
        if (p.line) n.say(p.line);
      }
      const fp = p.target && p.target.pos ? p.target.pos : p.from;
      n.faceYaw = Math.atan2(fp.x - n.pos.x, fp.z - n.pos.z);
      n.state = 'idle';
      if (n.actT >= n.actDur) resume(n);
    },
  },

  crowd: {
    beh: 'idle',
    tick(n, dt, think) {
      const p = n.actP;
      const fp = p.target && p.target.pos ? p.target.pos : p.from;
      if (p.stage === 0) {
        if (!p.entered) {
          p.entered = true;
          // spot on a ring around the scene, on our side
          const ang = Math.atan2(n.pos.x - fp.x, n.pos.z - fp.z) + rnd(-0.5, 0.5);
          const r = rnd(2.4, 4.2);
          p.x = fp.x + Math.sin(ang) * r;
          p.z = fp.z + Math.cos(ang) * r;
        }
        const dist = n.navTo(p.x, p.z, n.walkSpeed * 1.3, think, 0.4);
        if (think) n._probe();
        locoAnim(n, false);
        if (dist < 0.5 || n.actT > 12) {
          p.stage = 1;
          n.lookAt(p.target || p.from, n.actDur);
          if (chance(0.6)) n.say(p.line || 'corpseCrowd');
          if (chance(0.35)) n.setFilming(true);
        }
        return;
      }
      n.stop();
      n.faceYaw = Math.atan2(fp.x - n.pos.x, fp.z - n.pos.z);
      locoAnim(n, false);
      if (think && chance(0.02)) n.say(p.line || 'corpseCrowd');
      if (n.actT >= n.actDur) resume(n);
    },
    exit(n) {
      n.setFilming(false);
    },
  },

  help: {
    beh: 'idle',
    tick(n, dt, think) {
      const p = n.actP;
      const v = p.target;
      if (!v || !v.pos) {
        resume(n);
        return;
      }
      const dist = Math.sqrt(d2(v.pos.x, v.pos.z, n.pos.x, n.pos.z));
      if (p.stage === 0) {
        n.navTo(v.pos.x, v.pos.z, n.runSpeed * 0.7, think, 1.0);
        locoAnim(n, false);
        if (dist < 1.2 || n.actT > 10) {
          p.stage = 1;
          p.a = n.actT;
          n.setAnim('crouch', 0.3);
          n.say('help');
        }
        return;
      }
      n.stop();
      n.faceYaw = Math.atan2(v.pos.x - n.pos.x, v.pos.z - n.pos.z);
      n.state = 'idle';
      if (n.actT - p.a > 4 && !p.flag) {
        p.flag = true;
        if (v.alive === false || v.act === 'injured') {
          const killer = v.lastAttacker === G.player || (v.deathInfo && culprit(v.deathInfo.instigator) === G.player) ? G.player : null;
          if (scheduleCall(n, v.alive === false ? 'murder' : 'assault', v.pos, { instigator: killer, victim: v, delay: 0, line: 'callAmbulance' })) return;
        }
      }
      if (v.alive && v.act !== 'injured' && n.actT - p.a > 1) resume(n);
      if (n.actT >= n.actDur) resume(n);
    },
  },

  call: {
    beh: 'idle',
    tick(n, dt, think) {
      const c = n.call;
      if (!c) {
        resume(n);
        return;
      }
      n.stop();
      n.state = 'idle';
      n.faceYaw = Math.atan2(c.x - n.pos.x, c.z - n.pos.z) + Math.PI * 0.7;
      if (think && n.actT > 2.5 && n.actT < 3) n.say('call');
      if (n.actT >= n.actDur) {
        completeCall(n);
        const P = playerEntity();
        if (P && c.instigator === P && d2(P.pos.x, P.pos.z, n.pos.x, n.pos.z) < 30 * 30) startFlee(n, P, 6, false);
        else resume(n);
      }
    },
    exit(n, next) {
      if (n.call && n.call.started) cancelCall(n, next !== 'flee');
      n.setAnim('idle', 0.2);
    },
  },

  flee: {
    beh: 'flee',
    tick(n, dt, think) {
      const p = n.actP;
      const fp = p.target && p.target.pos && p.target.alive !== false ? p.target.pos : p.from;
      n.navFlee(fp.x, fp.z, n.runSpeed * (n.traits.drunk > 0.5 ? 0.7 : n.archetype === 'elderly' ? 0.6 : 1), think);
      if (think) n._probe();
      locoAnim(n, 'flee');
      if (think && chance(0.04)) n.say('flee');
      if (p.retaliate > 0 && n.actT > p.retaliate && p.target && p.target.alive !== false) {
        startFight(n, p.target, 'retaliate');
        return;
      }
      const far = d2(fp.x, fp.z, n.pos.x, n.pos.z) > 55 * 55;
      if (n.actT >= n.actDur || (far && n.actT > 3)) {
        n.mood = 'calm';
        if (n.call && !n.call.started) startCall(n);
        else if (chance(0.4)) startLook(n, p.from, rnd(1.5, 3), null);
        else resume(n);
      }
    },
  },

  cower: {
    beh: 'cower',
    tick(n, dt, think) {
      n.stop();
      n.state = 'cower';
      if (!n.actP.entered) {
        n.actP.entered = true;
        n.setAnim('cower', 0.2);
        n.say('cower');
      }
      if (think && chance(0.03)) n.say('cower');
      if (n.actT >= n.actDur) {
        const p = n.actP;
        startFlee(n, p.target || p.from, rnd(6, 10), false);
      }
    },
  },

  handsUp: {
    beh: 'cower',
    tick(n, dt, think) {
      const p = n.actP;
      n.stop();
      n.state = 'cower';
      if (!p.entered) {
        p.entered = true;
        n.setAnim('handsUp', 0.2);
        n.hold(null);
        n.say(p.line || 'handsUp', { force: true });
      }
      if (p.target && p.target.pos) n.faceYaw = Math.atan2(p.target.pos.x - n.pos.x, p.target.pos.z - n.pos.z);
      if (think && chance(0.03)) n.say('aimed');
      // released when nobody aims for a moment
      if (n.actT >= n.actDur) {
        const aimer = p.target;
        startFlee(n, aimer || p.from, rnd(8, 12), true);
        if (aimer === G.player && n.traits.lawful > 0.3) scheduleCall(n, p.kind === 'robbed' ? 'robbery' : 'assault', n.pos, { instigator: aimer, victim: n, delay: rnd(3, 6), line: p.kind === 'robbed' ? 'robbedAfter' : 'call' });
      }
    },
  },

  fight: {
    beh: 'attack',
    tick(n, dt, think) {
      fightTick(n, dt, think);
    },
    exit(n) {
      n.setUpper(null);
      if (n.handKind === 'pistol' || n.handKind === 'bat') n.hold(null);
    },
  },

  riot: {
    beh: 'attack',
    tick(n, dt, think) {
      const p = n.actP;
      if (think && (!p.target || p.target.alive === false || n.actT - p.a > 4)) {
        p.a = n.actT;
        p.target = riotTarget(n);
        if (p.target && chance(0.3)) n.say('riot');
      }
      if (p.target && p.target.pos) {
        fightTick(n, dt, think);
        if (n.act !== 'riot') return;
      } else {
        n.navWander(n.runSpeed * 0.7, think);
        locoAnim(n, true);
        if (think && chance(0.03)) n.say('riot');
      }
      if (!S.rioting) {
        n.say('calmDown');
        resume(n);
      }
    },
    exit(n) {
      n.setUpper(null);
      if (n.handKind === 'pistol' || n.handKind === 'bat') n.hold(null);
    },
  },

  dive: {
    beh: 'flee',
    tick(n, dt) {
      const p = n.actP;
      n.wantSpeed = 0;
      n.faceYaw = NaN;
      n.state = 'run';
      if (!p.entered) {
        p.entered = true;
        n.character.playOneShot('landRoll');
        n.say('dive', { force: true });
        if (G.audio && chance(0.6)) G.audio.play(n.gender === 'f' ? 'scream_f' : 'scream_m', { pos: n.pos, volume: 0.6, pitch: n.voicePitch });
      }
      if (n.actT >= n.actDur) {
        const v = p.target;
        if (v && v.driver === G.player) {
          n.mem.anger = Math.min(1, n.mem.anger + 0.3);
          if (n.traits.lawful > 0.6) scheduleCall(n, 'recklessDriving', n.pos, { instigator: G.player, delay: rnd(2, 4) });
        }
        const lp = startLook(n, v && v.pos ? v : p.from, rnd(1.5, 2.5), 'diveAfter');
        void lp;
      }
      void dt;
    },
  },

  getup: {
    beh: 'idle',
    tick(n) {
      n.stop();
      n.velocity.set(0, 0, 0);
      n.state = 'getup';
      if (n.actT >= n.actDur) {
        n.state = 'idle';
        afterGetUp(n);
      }
    },
  },

  busWait: {
    beh: 'idle',
    tick(n, dt, think) {
      const p = n.actP;
      const poi = p.target;
      const q = poi ? busWaiters.get(poi.id) : null;
      const i = q ? q.indexOf(n) : -1;
      if (!poi || i < 0) {
        resume(n);
        return;
      }
      busSpot(poi, i, T.p);
      if (p.stage === 0) {
        const dist = n.navTo(T.p.x, T.p.z, n.walkSpeed, think, 0.25);
        if (dist > 0.5) {
          locoAnim(n, false);
          if (n.actT > 40) resume(n);
          return;
        }
        p.stage = 1;
        n.stop();
        if (p.kind === 'phone') {
          n.hold('phone');
          n.setAnim('phone', 0.3);
        } else n.setAnim('idle', 0.3);
        if (chance(0.4)) n.say('busWait');
        return;
      }
      n.stop();
      n.faceYaw = T.p.yaw;
      n.state = 'idle';
      if (think && chance(0.01)) n.say('busWait');
      if (think && chance(0.15)) {
        // glance down the road for the bus
        n.lookAt({ x: poi.x + Math.sin(T.p.yaw + 1.2) * 20, y: n.pos.y + 1.5, z: poi.z + Math.cos(T.p.yaw + 1.2) * 20 }, 2);
      }
      if (n.actT >= n.actDur) {
        if (chance(0.5)) n.say('busLate');
        resume(n);
      }
    },
    exit(n) {
      leaveBusStop(n);
      if (n.handKind === 'phone') n.hold(null);
    },
  },

  injured: {
    beh: 'cower',
    tick(n, dt, think) {
      n.stop();
      n.velocity.set(0, 0, 0);
      n.state = 'injured';
      if (think && chance(0.03)) {
        n.say('injured');
        if (G.audio && n.camDist2 < 25 * 25) G.audio.play('voice_' + n.gender + '_pain', { pos: n.pos, volume: 0.5, pitch: n.voicePitch * 0.9 });
      }
      if (n.actT >= n.actDur) {
        n.getUp();
        begin(n, 'getup', 9, 1.15);
        n.walkSpeed = Math.min(n.walkSpeed, 0.9);
      }
    },
  },

  burning: {
    beh: 'flee',
    tick(n, dt, think) {
      const p = n.actP;
      if (!p.entered) {
        p.entered = true;
        n.say('burning', { force: true });
        screamNow(n);
        n.nav.mode = 'free';
        n.nav.ft = 0;
      }
      if (!n.onFire) {
        startFlee(n, n.pos, 5, false);
        return;
      }
      if (think && n.nav.ft > 1.2) n.nav.ft = 0; // zig-zag panic
      n.nav.ft -= dt;
      n._navFree(n.runSpeed, think);
      locoAnim(n, 'flee');
      if (think && chance(0.08)) n.say('burning');
      if (n.actT >= n.actDur) {
        // stop, drop and roll
        if (n.traits.brave > 0.35 || chance(0.5)) {
          n.say('roll');
          T.v1.set(rnd(-1, 1), 1.2, rnd(-1, 1));
          n.onFire = false;
          n.ragdoll({ impulse: T.v1, duration: 1.6 });
        } else n.actDur += 3;
      }
    },
  },

  collect: {
    beh: 'goto',
    tick(n, dt, think) {
      const p = n.actP;
      const dist = n.navTo(p.x, p.z, n.runSpeed * 0.8, think, 0.5);
      locoAnim(n, false);
      if (dist < 0.6 || n.actT > 10) {
        if (!p.flag) {
          p.flag = true;
          n.character.playOneShot('pickUp');
          n.say('money');
        }
        n.stop();
        if (n.actT > 11.5 || dist < 0.6) {
          if (p.stage === 0) {
            p.stage = 1;
            p.a = n.actT;
          }
          if (n.actT - p.a > 1.4) resume(n);
        }
      }
    },
  },

  enterVehicle: {
    beh: 'follow',
    tick(n, dt, think) {
      const p = n.actP;
      const v = p.target;
      if (!v || v.wrecked || v.alive === false || (v.seats && v.seats[p.n] && v.seats[p.n].occupant && v.seats[p.n].occupant !== n)) {
        let alt = -1;
        if (v && !v.wrecked && v.alive !== false && typeof v.freeSeat === 'function') alt = v.freeSeat(true);
        if (alt === undefined || alt === null || alt < 0) {
          resume(n);
          return;
        }
        p.n = alt;
      }
      if (typeof v.exitPoint === 'function') v.exitPoint(p.n, T.v2);
      else T.v2.copy(v.pos);
      const exitX = T.v2.x;
      const exitZ = T.v2.z;
      const dist = Math.hypot(exitX - n.pos.x, exitZ - n.pos.z);
      // door on the far side: walk round the nearer end of the vehicle instead of into it
      let tx = exitX;
      let tz = exitZ;
      const dims = v.def && v.def.dims;
      if (dims && Number.isFinite(v.yaw)) {
        const sn = Math.sin(v.yaw);
        const cs = Math.cos(v.yaw);
        const ax = n.pos.x - v.pos.x;
        const az = n.pos.z - v.pos.z;
        const lx = ax * cs - az * sn;
        const lz = ax * sn + az * cs;
        const ex = (exitX - v.pos.x) * cs - (exitZ - v.pos.z) * sn;
        const hl = dims.length * 0.5;
        const hw = dims.width * 0.5;
        if (lx * ex < 0 && Math.abs(lx) > hw * 0.5 && Math.abs(lz) < hl + 0.5) {
          const cx = (lx > 0 ? 1 : -1) * (hw + 0.85);
          const cz = (lz > 0 ? 1 : -1) * (hl + 0.85);
          tx = v.pos.x + cx * cs + cz * sn;
          tz = v.pos.z - cx * sn + cz * cs;
        } else if (Math.abs(lz) > hl && lx * ex < 0) {
          const cx = (ex > 0 ? 1 : -1) * (hw + 0.85);
          const cz = (lz > 0 ? 1 : -1) * (hl + 0.85);
          tx = v.pos.x + cx * cs + cz * sn;
          tz = v.pos.z - cx * sn + cz * cs;
        }
      }
      n.navTo(tx, tz, p.run ? n.runSpeed : n.walkSpeed * 1.4, think, 0.35);
      if (think) n._probe();
      locoAnim(n, false);
      if (dist < 1.3 || (n.actT > 6 && dist < 3) || n.actT > 20) {
        if (!n._seat(v, p.n, false)) resume(n);
        else if (n.hired) n.say('followerEnter');
      }
    },
  },

  vehicle: {
    beh: 'idle',
    tick() {},
  },

  ragdoll: {
    beh: 'flee',
    tick() {},
  },

  // ---- stage 2: vending / ATM queues, rain shelter, ambient scenes ------------------------------
  use: {
    beh: 'idle',
    tick(n, dt, think) {
      const p = n.actP;
      const prop = p.target;
      if (!prop || prop.broken || !prop.pos) {
        resume(n);
        return;
      }
      const i = queueSpot(n, prop, T.p);
      if (i < 0) {
        resume(n);
        return;
      }
      const dist = n.navTo(T.p.x, T.p.z, n.walkSpeed, think, 0.2);
      if (dist > 0.45 && p.stage === 0) {
        locoAnim(n, false);
        if (n.actT > 30) resume(n);
        return;
      }
      n.stop();
      n.faceYaw = T.p.yaw;
      n.state = 'idle';
      if (i > 0) {
        if (n.anim !== 'idle') n.setAnim('idle', 0.3);
        if (think && chance(0.012)) n.say('queue');
        return;
      }
      if (p.stage === 0) {
        p.stage = 1;
        p.a = n.actT;
        n.setAnim('idle', 0.3);
        n.character.playOneShot('point', { duration: 1.4 });
        if (chance(0.45)) n.say(p.kind === 'atm' ? 'atm' : 'vending');
      } else if (p.stage === 1 && n.actT - p.a > 2.8) {
        p.stage = 2;
        n.character.playOneShot('pickUp', { duration: 1.1 });
        if (G.audio && n.camDist2 < 25 * 25) G.audio.play(p.kind === 'atm' ? 'atm' : 'vending', { pos: n.pos, volume: 0.4 });
      } else if (p.stage === 2 && n.actT - p.a > 4.4) {
        if (p.kind !== 'atm') {
          leaveQueue(n, prop);
          p.target = null;
          begin(n, 'walk', 0, 0);
          n.hold('can');
          return;
        }
        resume(n);
      }
    },
    exit(n) {
      leaveQueue(n, n.actP.target);
    },
  },

  shelter: {
    beh: 'wander',
    tick(n, dt, think) {
      const p = n.actP;
      const W = G.weather;
      const raining = W && (W.rainIntensity || 0) > 0.12;
      if (p.stage === 0) {
        const dist = n.navTo(p.x, p.z, C.RUN * 0.8, think, 0.4);
        locoAnim(n, true);
        if (dist < 0.6 || n.actT > 20) {
          p.stage = 1;
          n.stop();
          n.setAnim(chance(0.5) ? 'phone' : 'idle', 0.4);
          if (n.anim === 'phone') n.hold('phone');
          p.a = n.yaw + rnd(-0.6, 0.6);
        }
        return;
      }
      n.stop();
      n.state = 'idle';
      n.faceYaw = p.a;
      if (think && chance(0.01)) n.say('tired');
      if (!raining || (n.actDur > 0 && n.actT >= n.actDur)) resume(n);
    },
    exit(n) {
      if (n.handKind === 'phone') n.hold(null);
    },
  },

  scene: {
    beh: 'scripted',
    tick(n, dt, think) {
      const sc = n.scene;
      if (!sc || !sc.active) {
        n.scene = null;
        n.base = 'wander';
        begin(n, 'walk', 0, 0);
        return;
      }
      sc.tickMember(n, dt, think);
    },
    exit(n, next) {
      const sc = n.scene;
      if (sc && sc.active && sc.onLeave) sc.onLeave(n, next);
    },
  },

  scripted: {
    beh: 'scripted',
    tick(n) {
      n.stop();
      if (!n.anim || n.anim === 'walk' || n.anim === 'run' || n.anim === 'flee') n.setAnim('idle', 0.3);
      n.state = 'idle';
    },
  },
};

// ---------------------------------------------------------------------------------------------
// fights
// ---------------------------------------------------------------------------------------------

function riotFilter(e) {
  return (e.type === 'npc' || e.type === 'player') && e.alive !== false && !e.vehicle;
}

function riotTarget(n) {
  const near = T.near;
  G.entities.query(n.pos, 16, riotFilter, near);
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < near.length; i++) {
    const e = near[i];
    if (e === n || e.hired) continue;
    const dd = e.pos.distanceToSquared(n.pos) * (e.type === 'player' ? 0.5 : 1) * (0.7 + Math.random() * 0.6);
    if (dd < bd) {
      bd = dd;
      best = e;
    }
  }
  near.length = 0;
  return best;
}

const fireDir = { x: 0, y: 0, z: 1 };

function fightTick(n, dt, think) {
  const p = n.actP;
  const t = p.target;
  if (!t || t.alive === false || !t.pos || (t.type === 'npc' && t.state === 'dead')) {
    n.target = null;
    if (n.act === 'fight') {
      n.mood = 'calm';
      resume(n);
    }
    return;
  }
  const tp = t.pos;
  const dx = tp.x - n.pos.x;
  const dz = tp.z - n.pos.z;
  const dist = Math.hypot(dx, dz);
  const gun = n.weapon === 'pistol';
  // give up on things that got away
  if (dist > (gun ? 70 : 45) || (t.vehicle && Math.abs(t.vehicle.speed || 0) > 12 && dist > 20) || n.actT > 60) {
    n.target = null;
    n.say(n.faction === 'police' ? 'siren' : 'angry');
    resume(n);
    return;
  }
  // a cop does not shoot the player who is not wanted (unless shot at)
  const yawTo = Math.atan2(dx, dz);
  p.b -= dt;
  if (gun) {
    if (n.handKind !== 'pistol') n.hold('pistol');
    const want = dist > 16 ? n.runSpeed : dist < 5 ? -1 : 0;
    if (want > 0) {
      n.navTo(tp.x, tp.z, want, think, 10);
      n.setUpper(null);
      locoAnim(n, true);
    } else {
      if (want < 0) n.navTo(n.pos.x - dx, n.pos.z - dz, n.walkSpeed, think, 0.2);
      else n.stop();
      n.faceYaw = yawTo;
      n.yaw = wrap(n.yaw + wrap(yawTo - n.yaw) * Math.min(1, dt * 8));
      n.setUpper('aim1h');
      n.character.setParams({ aimPitch: -Math.atan2((tp.y + 1.1) - (n.pos.y + 1.4), Math.max(dist, 0.5)), aimYaw: 0 });
      locoAnim(n, false);
      n.state = 'attack';
      if (p.b <= 0 && Math.abs(wrap(yawTo - n.yaw)) < 0.35) {
        p.b = rnd(0.45, 1.0) + (p.n % 4 === 3 ? rnd(0.8, 1.6) : 0);
        p.n++;
        T.v1.set(n.pos.x + Math.sin(n.yaw) * 0.45, n.pos.y + 1.38, n.pos.z + Math.cos(n.yaw) * 0.45);
        const skill = n.faction === 'police' ? 0.75 : n.archetype === 'guard' ? 0.6 : 0.4;
        const spread = 0.02 + (1 - skill) * 0.07 + dist * 0.0012 + (Math.hypot(t.velocity ? t.velocity.x : 0, t.velocity ? t.velocity.z : 0) > 4 ? 0.04 : 0);
        T.v2.set(tp.x - T.v1.x, tp.y + (t.type === 'vehicle' ? 0.8 : 1.15) - T.v1.y, tp.z - T.v1.z).normalize();
        fireDir.x = T.v2.x;
        fireDir.y = T.v2.y;
        fireDir.z = T.v2.z;
        if (G.combat && G.combat.fire) {
          try {
            G.combat.fire(n, 'pistol', T.v1, fireDir, { spread });
          } catch (_) {
            /* combat unavailable */
          }
        }
        n.character.recoil(0.8);
        if (chance(0.12)) n.say('attack');
      }
    }
    return;
  }
  // melee
  if (dist > 1.55) {
    n.setUpper(null);
    n.navTo(tp.x, tp.z, dist > 4 ? n.runSpeed : n.walkSpeed * 1.5, think, 1.2);
    if (think) n._probe();
    locoAnim(n, dist > 4);
    n.state = 'attack';
    return;
  }
  n.stop();
  n.faceYaw = yawTo;
  n.yaw = wrap(n.yaw + wrap(yawTo - n.yaw) * Math.min(1, dt * 10));
  if (n.anim !== 'idle') n.setAnim('idle', 0.15);
  n.state = 'attack';
  if (p.b <= 0 && Math.abs(wrap(yawTo - n.yaw)) < 0.5) {
    p.b = rnd(0.75, 1.35);
    const kick = chance(0.22);
    n.character.playOneShot(kick ? 'kick' : 'punch');
    const bat = n.weapon === 'bat';
    const dmg = bat ? rnd(16, 24) : n.traits.drunk > 0.5 ? rnd(4, 7) : rnd(7, 12) * (kick ? 1.3 : 1);
    if (G.combat && G.combat.melee) {
      try {
        G.combat.melee(n, { range: bat ? 2.0 : 1.7, arc: 1.3, damage: dmg, impulse: bat ? 320 : 220, weapon: bat ? 'bat' : 'fist' });
      } catch (_) {
        /* combat unavailable */
      }
    } else if (t.takeDamage) t.takeDamage(dmg, { type: 'melee', source: n, instigator: n });
    if (G.audio) G.audio.play('whoosh', { pos: n.pos, volume: 0.4 });
    if (chance(0.15)) n.say('attack');
  }
}

// ---------------------------------------------------------------------------------------------
// followers
// ---------------------------------------------------------------------------------------------

/** hire(npc) → true. The follower walks with the player, fights for them and rides along. */
export function hireFollower(n) {
  if (!n.alive || n.hired) return false;
  if (S.followers.length >= C.MAX_FOLLOWERS) return false;
  n.hired = true;
  // combat friendly-fire rule (combat.isFriendly): the player never hurts a recruited follower
  n.follower = true;
  if (n.friendly !== true) {
    n.friendly = true;
    n.hireFriendly = true;
  }
  n.persistent = true;
  n.ambient = false;
  n.vanish = false;
  n.leader = null;
  if (n.group) {
    const g = n.group;
    for (let i = 0; i < g.length; i++) if (g[i].leader === n) g[i].leader = null;
    n.group = null;
  }
  n.mem.fear = 0;
  n.mem.anger = 0;
  n.mem.like = 1;
  if (!n.weapon && (n.archetype === 'gang' || n.archetype === 'guard')) n.weapon = n.archetype === 'gang' ? 'pistol' : 'bat';
  n.maxHealth = Math.max(n.maxHealth, 150);
  n.health = Math.max(n.health, 150);
  S.followers.push(n);
  n.base = 'follow';
  n.baseP.target = G.player;
  n.baseP.dist = 2.4 + S.followers.length * 0.6;
  resume(n);
  if (G.ui && G.ui.minimap && G.ui.minimap.addBlip) {
    try {
      G.ui.minimap.addBlip({ id: 'npc_follower_' + (n.id || n.seed), entity: n, icon: 'person', color: '#2DE2E6', label: n.name });
    } catch (_) {
      /* minimap unavailable */
    }
  }
  return true;
}

/** drops the follower / friendly flags hireFollower set (a mission's own `friendly` stays) */
function clearFollowerFlags(n) {
  n.follower = false;
  if (n.hireFriendly) {
    n.friendly = false;
    n.hireFriendly = false;
  }
}

export function dismissFollower(n, silent) {
  const i = S.followers.indexOf(n);
  if (i >= 0) S.followers.splice(i, 1);
  if (G.ui && G.ui.minimap && G.ui.minimap.removeBlip) G.ui.minimap.removeBlip('npc_follower_' + (n.id || n.seed));
  clearFollowerFlags(n);
  if (!n.hired) return;
  n.hired = false;
  n.persistent = false;
  n.ambient = true;
  n.base = 'wander';
  if (n.vehicle && n.alive) n.exitVehicle({ keepAct: true });
  if (!silent && n.alive) n.say('dismissed', { force: true });
  if (n.alive) resume(n);
}

/** a hired follower looks for enemies: whoever hurt the player / whom the player fights */
function followerThink(n, P) {
  const now = G.time.game;
  const e = S.enemyOfPlayer;
  if (e && e.alive !== false && e.pos && now - S.enemyT < 8 && e !== n && !e.hired && e.pos.distanceToSquared(n.pos) < 40 * 40) {
    startFight(n, e, 'followerFight');
    return;
  }
  if (!P.vehicle && chance(0.004)) n.say('followerHello');
}

// ---------------------------------------------------------------------------------------------
// tick
// ---------------------------------------------------------------------------------------------

/** per fixed tick (or LOD-batched tick) for an NPC on foot */
export function tick(n, dt) {
  n.actT += dt;
  n.thinkT -= dt;
  const think = n.thinkT <= 0;
  if (think) {
    n.thinkDt = (n.far ? 0.9 : 0.25) + Math.random() * 0.1;
    n.thinkT = n.thinkDt;
    n.nav.ft -= n.thinkDt;
    // pending police call
    const c = n.call;
    if (c && !c.started) {
      c.delay -= n.thinkDt;
      if (c.delay <= 0 && n.prio <= 3 && n.act !== 'call') {
        if (S.callers < C.MAX_CALLERS) startCall(n);
        else if ((c.wait += n.thinkDt) > 25) n.call = null;
      }
    }
    if (n.onFire && n.act !== 'burning' && n.act !== 'ragdoll') begin(n, 'burning', 9, rnd(4, 7));
    if (!n.far && n.act !== 'sit' && n.act !== 'vehicle') n._probe();
  }
  const A = ACTS[n.act] || ACTS.walk;
  A.tick(n, dt, think);
}

// ---------------------------------------------------------------------------------------------
// perception
// ---------------------------------------------------------------------------------------------

const COOLDOWN = {
  gunfire: 0.4, explosion: 0.4, aim: 0, melee: 1, crash: 3, honk: 2.5, siren: 8, engineRev: 6, speeding: 4, scream: 1.2,
  fire: 3, corpse: 8, theft: 3, vandalism: 3, alarm: 8, dance: 1.5, emote: 1.5, bump: 0.3, jumpOnCar: 2, nudge: 0.2,
  throw: 1, flash: 2, music: 6, money: 1, stunt: 3, weatherShelter: 30,
};

/** sees (x, z): within 7 m always, else not behind the head */
function facing(n, x, z) {
  const dx = x - n.pos.x;
  const dz = z - n.pos.z;
  const dd = dx * dx + dz * dz;
  if (dd < 49) return true;
  const d = Math.sqrt(dd);
  return (dx * Math.sin(n.yaw) + dz * Math.cos(n.yaw)) / d > -0.25;
}

function armedFighter(n) {
  return !!n.weapon || n.faction === 'police' || n.archetype === 'guard' || n.faction === 'gang_a' || n.faction === 'gang_b';
}

/**
 * perceive(npc, stimulus, dist) — reaction to one stimulus (§13). Returns true when the NPC
 * reacted visibly (activity change, speech or head turn).
 */
export function perceive(n, s, dist) {
  const ki = KIND_INDEX[s.kind];
  if (ki === undefined || !n.alive) return false;
  const now = G.time.game;
  const kind = s.kind;
  const src = culprit(s.source);
  if (src === n) return false;
  const tgt = s.target || null;
  // being aimed at refreshes hands-up every frame
  if (kind === 'aim' && tgt === n && n.act === 'handsUp') {
    n.actDur = Math.max(n.actDur, n.actT + 1.4);
    return true;
  }
  if (kind === 'bump' && tgt === n && src) {
    n.lastAttacker = src;
    n.lastHurtT = now;
    n.mem.anger = Math.min(1, n.mem.anger + 0.25);
  }
  if (now - n.stimT[ki] < (COOLDOWN[kind] || 1)) return false;
  n.stimT[ki] = now;
  if (n.vehicle) return perceiveSeated(n, s, src, dist);
  if (n.act === 'scripted' && !n.baseP.react) return false;
  if (n.prio >= 9) return false;
  const R = REACT[kind];
  if (!R) return false;
  const did = R(n, s, dist, src, tgt);
  if (did) {
    n.reacted = kind;
    n.reactT = now;
    S.stats.reactions++;
  }
  return did;
}

function perceiveSeated(n, s, src, dist) {
  const kind = s.kind;
  if (kind === 'jumpOnCar' && s.target === n.vehicle && n.seat === 0 && src && src.pos) {
    n.say('jumpOnCar', { force: true });
    // only AI-driven (traffic) cars stop and let an angry driver out
    const ai = G.aiDrivers && G.aiDrivers.of ? G.aiDrivers.of(n.vehicle) : null;
    if (ai && n.traits.aggr > 0.45 && Math.abs(n.vehicle.speed || 0) < 3) {
      try {
        ai.detach();
      } catch (_) {
        /* ai gone */
      }
      n.exitVehicle({ keepAct: true });
      startFight(n, src, 'roadRage');
    }
    return true;
  }
  if ((kind === 'gunfire' || kind === 'explosion') && dist < 14 && n.seat > 0 && chance(0.5)) {
    const v = n.vehicle;
    if (v && Math.abs(v.speed || 0) < 3) {
      n.exitVehicle({ keepAct: true });
      startFlee(n, s.pos, 10, true);
      return true;
    }
  }
  return false;
}

function prioOk(n, p) {
  return n.prio < p;
}

const REACT = {
  gunfire(n, s, dist, src) {
    const t = n.traits;
    if (armedFighter(n) && src && src.pos && dist < 50 && src !== n && (src === G.player || src.faction !== n.faction)) {
      if (!(n.act === 'fight' && n.actP.target === src) && prioOk(n, 6)) {
        startFight(n, src, 'gunfire');
        if (src === G.player) n.mem.aggrT = G.time.game;
        return true;
      }
      return false;
    }
    if (src === G.player && t.lawful > 0.3 && !n.call && chance(0.35 + t.lawful * 0.4)) scheduleCall(n, 'gunfire', s.pos, { instigator: src, delay: rnd(2, 5) });
    if (dist > 28 && t.curious > 0.6 && t.brave > 0.55 && prioOk(n, 2)) {
      const p = begin(n, 'film', 2, rnd(5, 9));
      setTargetPos(p, s.pos);
      return true;
    }
    if (dist < 14 && t.brave < 0.45 && prioOk(n, 6)) {
      const p = begin(n, 'cower', 6, rnd(2.5, 5));
      setTargetPos(p, s.pos);
      p.target = src && src.pos ? src : null;
      screamNow(n);
      return true;
    }
    if (prioOk(n, 5) || (n.act === 'flee' && n.actT > 2)) {
      startFlee(n, src && src.pos ? src : s.pos, rnd(10, 16), chance(0.6));
      n.say('gunfire');
      return true;
    }
    return false;
  },

  explosion(n, s, dist, src) {
    const t = n.traits;
    if (src === G.player && t.lawful > 0.3 && !n.call && chance(0.5)) scheduleCall(n, 'explosion', s.pos, { instigator: src, delay: rnd(3, 6) });
    if (dist > 35 && t.curious > 0.55 && prioOk(n, 2)) {
      const p = begin(n, 'film', 2, rnd(6, 10));
      setTargetPos(p, s.pos);
      return true;
    }
    if (dist < 12 && prioOk(n, 6) && chance(0.5)) {
      const p = begin(n, 'cower', 6, rnd(1.5, 3));
      setTargetPos(p, s.pos);
      screamNow(n);
      return true;
    }
    if (prioOk(n, 5) || n.act === 'flee') {
      startFlee(n, s.pos, rnd(10, 16), true);
      n.say('explosion');
      return true;
    }
    return false;
  },

  aim(n, s, dist, src, tgt) {
    const t = n.traits;
    if (tgt === n) {
      if (src === G.player) {
        n.mem.aggrT = G.time.game;
        n.mem.fear = Math.min(1, n.mem.fear + 0.3);
      }
      if (n.call) cancelCall(n, true);
      if (armedFighter(n) && prioOk(n, 6.5) && n.act !== 'fight') {
        n.say(n.faction === 'police' ? 'aimed' : 'aimed');
        startFight(n, src || G.player, false);
        return true;
      }
      if (t.brave > 0.8 && t.aggr > 0.6 && dist < 2.5 && prioOk(n, 6.5)) {
        startFight(n, src, 'aimed');
        return true;
      }
      if (n.hired) return false;
      if (!prioOk(n, 6.5) && n.act !== 'flee' && n.act !== 'cower') return false;
      const p = begin(n, t.brave < 0.2 ? 'cower' : 'handsUp', 6, t.brave < 0.2 ? 4 : 1.4);
      p.target = src && src.pos ? src : null;
      setTargetPos(p, s.pos);
      p.line = 'aimed';
      return true;
    }
    // somebody else is held at gunpoint nearby
    if (dist < 14 && prioOk(n, 5) && !n.hired) {
      if (armedFighter(n) && src && n.faction !== 'civilian') {
        startFight(n, src, 'aimed');
        return true;
      }
      if (t.brave < 0.6 || chance(0.5)) {
        startFlee(n, src || s.pos, rnd(6, 10), false);
        n.say('aimedOther');
        return true;
      }
      startLook(n, src || s.pos, rnd(1.5, 3), 'aimedOther');
      return true;
    }
    return false;
  },

  melee(n, s, dist, src, tgt) {
    const t = n.traits;
    if (tgt === n) return false; // onHurt handles the victim
    // a friend is attacked → help
    if (tgt && tgt.type === 'npc' && n.group && n.group.indexOf(tgt) >= 0 && src && t.brave > 0.5 && prioOk(n, 6)) {
      startFight(n, src, 'retaliate');
      return true;
    }
    if (src === G.player && t.lawful > 0.6 && !n.call && chance(0.3)) scheduleCall(n, 'assault', s.pos, { instigator: src, victim: tgt, delay: rnd(3, 6) });
    if (dist > 16) return false;
    if (t.brave < 0.3 && prioOk(n, 5)) {
      startFlee(n, s.pos, rnd(4, 7), false);
      return true;
    }
    if (prioOk(n, 3) && (t.curious > 0.45 || chance(0.4))) {
      const p = begin(n, 'crowd', 3, rnd(8, 16));
      p.target = tgt && tgt.pos ? tgt : null;
      setTargetPos(p, s.pos);
      p.line = 'fight';
      return true;
    }
    if (prioOk(n, 1)) {
      startLook(n, s.pos, rnd(1.5, 3), 'fight');
      return true;
    }
    return false;
  },

  crash(n, s, dist, src) {
    const t = n.traits;
    if (dist > 40) return false;
    if (dist < 25 && t.curious + t.brave > 1.1 && prioOk(n, 3) && chance(0.6)) {
      // a person hit by the vehicle?
      const v = victimNear(s.pos);
      if (v) {
        const p = begin(n, 'help', 3, rnd(12, 20));
        p.target = v;
        return true;
      }
      const p = begin(n, 'crowd', 3, rnd(6, 12));
      setTargetPos(p, s.pos);
      p.line = 'crash';
      return true;
    }
    if (prioOk(n, 2) && t.curious > 0.6 && chance(0.4)) {
      const p = begin(n, 'film', 2, rnd(4, 7));
      setTargetPos(p, s.pos);
      return true;
    }
    if (prioOk(n, 1)) {
      startLook(n, s.pos, rnd(1.5, 3), 'crash');
      return true;
    }
    void src;
    return false;
  },

  honk(n, s, dist, src) {
    if (dist > 14) return false;
    // standing on the road → hurry out of the way
    if (n.nav.cross === 2) n.nav.hurry = true;
    if (prioOk(n, 1)) {
      const p = startLook(n, s.source && s.source.pos ? s.source : s.pos, rnd(1, 2), dist < 9 ? 'honk' : null);
      void p;
      return true;
    }
    void src;
    return false;
  },

  siren(n, s, dist) {
    if (dist > 40 || !prioOk(n, 1) || !chance(0.5)) return false;
    startLook(n, s.source && s.source.pos ? s.source : s.pos, rnd(1.5, 3), chance(0.3) ? 'siren' : null);
    return true;
  },

  engineRev(n, s, dist) {
    if (dist > 22 || !prioOk(n, 1) || !chance(0.6)) return false;
    startLook(n, s.source && s.source.pos ? s.source : s.pos, rnd(1.2, 2.5), chance(0.5) ? 'engineRev' : null);
    return true;
  },

  speeding(n, s, dist) {
    if (dist > 25 || !prioOk(n, 1)) return false;
    startLook(n, s.source && s.source.pos ? s.source : s.pos, rnd(1, 2), chance(0.4) ? 'speeding' : null);
    return true;
  },

  scream(n, s, dist, src) {
    const t = n.traits;
    if (src && src.type === 'npc' && (src.act === 'flee' || src.act === 'burning' || src.act === 'cower' || !src.alive) && prioOk(n, 5) && (t.brave < 0.55 || dist < 6)) {
      const from = src.act === 'flee' && src.actP ? src.actP.from : s.pos;
      startFlee(n, from, rnd(6, 10), chance(0.35));
      return true;
    }
    if (prioOk(n, 1)) {
      startLook(n, s.pos, rnd(1.2, 2.5), 'scream');
      return true;
    }
    return false;
  },

  fire(n, s, dist, src) {
    const t = n.traits;
    if (dist < 9 && prioOk(n, 5)) {
      startFlee(n, s.pos, rnd(5, 8), chance(0.4));
      n.say('fire');
      return true;
    }
    if (dist > 30) return false;
    if (t.lawful > 0.5 && !n.call && chance(0.25)) scheduleCall(n, 'arson', s.pos, { instigator: src === G.player ? src : null, delay: rnd(2, 5), line: 'callFire' });
    if (t.curious > 0.6 && prioOk(n, 2)) {
      const p = begin(n, 'film', 2, rnd(5, 9));
      setTargetPos(p, s.pos);
      return true;
    }
    if (prioOk(n, 1)) {
      startLook(n, s.pos, rnd(2, 3.5), 'fire');
      return true;
    }
    return false;
  },

  corpse(n, s, dist) {
    const t = n.traits;
    if (dist > 22 || !facing(n, s.pos.x, s.pos.z)) return false;
    const body = s.source && s.source.type === 'npc' ? s.source : null;
    if (n.faction === 'police' && prioOk(n, 3)) {
      const p = begin(n, 'crowd', 3, rnd(10, 18));
      p.target = body;
      setTargetPos(p, s.pos);
      p.line = 'corpse';
      return true;
    }
    if (t.brave < 0.35 && prioOk(n, 5)) {
      startFlee(n, s.pos, rnd(5, 8), true);
      n.say('corpse');
      return true;
    }
    if (prioOk(n, 3)) {
      if (t.lawful > 0.4 && !n.call && body && chance(0.5)) {
        const killer = body.deathInfo && culprit(body.deathInfo.instigator || body.deathInfo.source);
        scheduleCall(n, 'murder', s.pos, { instigator: killer === G.player ? killer : null, victim: body, delay: rnd(1, 3) });
      }
      const p = begin(n, chance(0.3) && body ? 'help' : 'crowd', 3, rnd(10, 20));
      p.target = body;
      setTargetPos(p, s.pos);
      p.line = 'corpseCrowd';
      n.say('corpse');
      return true;
    }
    return false;
  },

  theft(n, s, dist, src) {
    const t = n.traits;
    if (dist > 32) return false;
    if (src === G.player && t.lawful > 0.4 && !n.call && chance(0.5)) scheduleCall(n, 'vehicleTheft', s.pos, { instigator: src, delay: rnd(2, 4) });
    if (n.faction === 'police' && src && prioOk(n, 6)) {
      startFight(n, src, 'attack');
      return true;
    }
    if (prioOk(n, 1)) {
      startLook(n, s.pos, rnd(1.5, 3), 'theft');
      return true;
    }
    return false;
  },

  vandalism(n, s, dist, src) {
    const t = n.traits;
    if (dist > 22) return false;
    if (src === G.player && t.lawful > 0.55 && !n.call && chance(0.35)) scheduleCall(n, 'propertyDamage', s.pos, { instigator: src, delay: rnd(2, 5) });
    if (prioOk(n, 1)) {
      startLook(n, src && src.pos ? src : s.pos, rnd(1.5, 3), 'vandalism');
      return true;
    }
    return false;
  },

  alarm(n, s, dist) {
    if (dist > 30 || !prioOk(n, 1) || !chance(0.5)) return false;
    startLook(n, s.pos, rnd(1.5, 3), chance(0.4) ? 'alarm' : null);
    return true;
  },

  dance(n, s, dist, src) {
    const t = n.traits;
    if (dist > 18 || !facing(n, s.pos.x, s.pos.z)) return false;
    if (n.act === 'cheer' && n.actP.target === src) {
      n.actDur = Math.max(n.actDur, n.actT + 4);
      return true;
    }
    if (!prioOk(n, 2)) return false;
    const r = Math.random();
    if (n.archetype === 'office' || n.archetype === 'guard' || n.archetype === 'police') {
      startLook(n, src || s.pos, rnd(2, 4), 'dance');
      return true;
    }
    if (r < 0.3 && t.curious > 0.3) {
      const p = begin(n, 'film', 2, rnd(5, 8));
      p.target = src && src.pos ? src : null;
      setTargetPos(p, s.pos);
      return true;
    }
    const p = begin(n, 'cheer', 2, rnd(4, 8));
    p.target = src && src.pos ? src : null;
    setTargetPos(p, s.pos);
    p.kind = r < 0.6 ? 'cheer' : pick(['dance1', 'dance2', 'dance3']);
    p.line = p.kind === 'cheer' ? 'dance' : 'danceJoin';
    return true;
  },

  emote(n, s, dist, src) {
    if (dist > 16 || !facing(n, s.pos.x, s.pos.z) || !prioOk(n, 2)) return false;
    const e = s.emote || '';
    const ch = n.character;
    if (e === 'wave') {
      startLook(n, src || s.pos, 2, 'waveBack');
      ch.playOneShot('wave');
      return true;
    }
    if (e === 'cheer') {
      const p = begin(n, 'cheer', 2, rnd(1.5, 3));
      p.target = src && src.pos ? src : null;
      setTargetPos(p, s.pos);
      p.kind = 'cheer';
      p.line = 'cheerBack';
      return true;
    }
    if (e === 'point') {
      const sy = src && Number.isFinite(src.yaw) ? src.yaw : 0;
      T.v1.set(s.pos.x + Math.sin(sy) * 20, s.pos.y + 1.5, s.pos.z + Math.cos(sy) * 20);
      startLook(n, T.v1, rnd(2, 3), 'point');
      return true;
    }
    startLook(n, src || s.pos, rnd(1.5, 2.5), e === 'handsUp' ? 'playerHandsUp' : e === 'phone' ? 'playerPhone' : 'look');
    return true;
  },

  bump(n, s, dist, src, tgt) {
    if (tgt === n) {
      // knocked down by the player (ragdoll already running) → after get-up (afterRagdoll)
      if (n.prio >= 9 || n.state === 'ragdoll') return true;
      if (n.traits.aggr > 0.65 && src && src.pos) {
        startFight(n, src, 'bump');
        return true;
      }
      startLook(n, src || s.pos, 2, 'bump');
      return true;
    }
    if (dist > 10 || !prioOk(n, 1)) return false;
    startLook(n, s.pos, rnd(1, 2), chance(0.3) ? (chance(0.5) ? 'look' : 'jumpOnCar') : null);
    return true;
  },

  nudge(n, s, dist, src, tgt) {
    if (tgt !== n || !src) return false;
    const now = G.time.game;
    const m = n.mem;
    if (now - m.nudgeT > 20) m.nudges = 0;
    m.nudges++;
    m.nudgeT = now;
    const t = n.traits;
    if (m.nudges >= 3 && t.aggr > 0.35 && prioOk(n, 6)) {
      m.anger = Math.min(1, m.anger + 0.4);
      startFight(n, src, 'nudge3');
      return true;
    }
    if (!prioOk(n, 2)) return false;
    startLook(n, src, rnd(1.2, 2), m.nudges >= 3 ? 'nudge3' : m.nudges === 2 ? 'nudge2' : 'nudge');
    return true;
  },

  jumpOnCar(n, s, dist, src) {
    const t = n.traits;
    if (dist > 22 || !prioOk(n, 2)) return false;
    if (t.curious > 0.55 && chance(0.4)) {
      const p = begin(n, 'film', 2, rnd(4, 7));
      p.target = src && src.pos ? src : null;
      setTargetPos(p, s.pos);
      return true;
    }
    startLook(n, src || s.pos, rnd(1.5, 3), 'jumpOnCar');
    return true;
  },

  throw(n, s, dist, src) {
    if (dist > 12 || !prioOk(n, 1)) return false;
    startLook(n, src || s.pos, rnd(1, 2), 'throw');
    return true;
  },

  flash(n, s, dist) {
    if (dist > 14 || !prioOk(n, 6)) return false;
    const p = begin(n, 'cower', 6, rnd(0.8, 1.6));
    setTargetPos(p, s.pos);
    n.say('flash');
    return true;
  },

  music(n, s, dist, src) {
    if (dist > 20 || !prioOk(n, 2)) return false;
    if (!chance(0.45)) {
      // not in the mood to dance: a glance at the music
      startLook(n, src && src.pos ? src : s.pos, rnd(1.5, 3), chance(0.3) ? 'music' : null);
      return true;
    }
    const p = begin(n, 'cheer', 2, rnd(4, 8));
    p.target = src && src.pos ? src : null;
    setTargetPos(p, s.pos);
    p.kind = n.traits.curious > 0.5 ? pick(['dance1', 'dance2', 'dance3']) : 'idle';
    p.line = 'music';
    n.mood = 'happy';
    return true;
  },

  money(n, s, dist) {
    if (dist > 26 || !prioOk(n, 3) || n.archetype === 'rich' || n.faction === 'police') return false;
    const p = begin(n, 'collect', 3, 12);
    p.x = s.pos.x + rnd(-1.5, 1.5);
    p.z = s.pos.z + rnd(-1.5, 1.5);
    n.say('money');
    return true;
  },

  stunt(n, s, dist, src) {
    if (dist > 60 || !prioOk(n, 2)) return false;
    if (chance(0.4) && n.traits.curious > 0.4) {
      const p = begin(n, 'film', 2, rnd(3, 6));
      p.target = src && src.pos ? src : null;
      setTargetPos(p, s.pos);
      return true;
    }
    const p = begin(n, 'cheer', 2, rnd(2, 4));
    p.target = src && src.pos ? src : null;
    setTargetPos(p, s.pos);
    p.kind = 'cheer';
    p.line = 'stunt';
    return true;
  },

  weatherShelter(n, s, dist) {
    if (!prioOk(n, 1) || n.umbrella) return false;
    if (n.act !== 'sit' && n.archetype !== 'beach' && chance(0.65) && findCover(n, T.p)) {
      const p = begin(n, 'shelter', 1, rnd(45, 120));
      p.x = T.p.x;
      p.z = T.p.z;
      n.say(chance(0.5) ? 'shelter' : 'weather:rain');
      n.setUpper('carry');
      return true;
    }
    n.say('weather:rain');
    n.walkSpeed = Math.min(2.2, n.walkSpeed * 1.25);
    void dist;
    return true;
  },
};

function victimFilter(e) {
  return e.type === 'npc' && (e.state === 'ragdoll' || e.act === 'injured' || e.alive === false);
}

function victimNear(pos) {
  const near = T.near;
  G.entities.query(pos, 9, victimFilter, near);
  const v = near.length ? near[0] : null;
  near.length = 0;
  return v;
}

/** dive(npc, vehicle, sideX, sideZ) — jump out of a vehicle's path */
export function dive(n, v, sx, sz) {
  if (!n.alive || n.prio >= 8 || n.vehicle) return false;
  const p = begin(n, 'dive', 8, 0.95);
  p.target = v;
  setTargetPos(p, v.pos);
  n.velocity.set(sx * 5.2, 0, sz * 5.2);
  n.yaw = Math.atan2(sx, sz);
  n.setUmbrella(false);
  n.setFilming(false);
  if (n.handKind) n.hold(null);
  S.stats.dives++;
  return true;
}

/** witness(npc, crime, dist) — a crime happened in view */
export function witness(n, c, dist) {
  if (!n.alive || n.hired || c.instigator === n) return;
  const t = n.traits;
  const inst = c.instigator && c.instigator.pos ? c.instigator : null;
  n.mem.seenCrimeT = G.time.game;
  if (n.faction === 'police') {
    const serious = c.type === 'murder' || c.type === 'copAssault' || c.type === 'copKill' || c.type === 'gunfire' || c.type === 'assault' || c.type === 'robbery' || c.type === 'carjack';
    if (serious && inst && dist < 45 && prioOk(n, 6)) startFight(n, inst, 'attack:police');
    return;
  }
  if (c.victim === n || n.vehicle || n.call) return;
  const p = (0.12 + 0.55 * t.lawful) * (dist > 25 ? 0.5 : 1) * (n.archetype === 'gang' ? 0 : 1);
  if (chance(p)) scheduleCall(n, c.type, c.pos || n.pos, { severity: c.severity || 1, instigator: inst, victim: c.victim, delay: rnd(1.5, 4) });
}

/** S.enemyOfPlayer bookkeeping for followers (damage events) */
export function noteCombat(target, info) {
  const P = G.player;
  if (!P || !info) return;
  const inst = culprit(info.instigator || info.source);
  if (target === P && inst && inst !== P && inst.type === 'npc' && !inst.hired) {
    S.enemyOfPlayer = inst;
    S.enemyT = G.time.game;
  } else if (inst === P && target && target.type === 'npc' && !target.hired && target.alive !== false) {
    S.enemyOfPlayer = target;
    S.enemyT = G.time.game;
  }
}
