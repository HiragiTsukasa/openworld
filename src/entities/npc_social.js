// MUGEN CITY — social depth for pedestrians (npc files only): district reputation, NPC-to-NPC
// conversations, vending machine / ATM use with queues, running for shelter when rain starts,
// the night shift of ambient behaviour, follower orders and "who is attacking the player".
//
// Reputation: one value per district id in -1..1 (0 = nobody knows you). Player crimes lower it
// (crime events, scaled by severity), heroics raise it (stopping a mugging, beating someone who
// attacks civilians, helping the lost, tipping buskers…); it drifts slowly back towards 0 and is
// saved. It shapes greetings and remarks, wary NPCs keep away from the player, hire prices, and
// stray dogs bark at a feared player (animals.js reads G.npcs.reputation).

import { G } from '../core/game.js';
import { S, T, rnd, chance, d2, pick } from './npc_shared.js';
import { CONVOS } from './npc_lines.js';

// ---------------------------------------------------------------------------------------------
// reputation
// ---------------------------------------------------------------------------------------------

const rep = new Map();
const repEvent = { district: null, value: 0, delta: 0, reason: '' };
const TIER = [
  [0.6, '英雄'],
  [0.25, '好意的'],
  [-0.25, '普通'],
  [-0.6, '警戒'],
  [-Infinity, '恐怖'],
];

export function districtIdAt(x, z) {
  const d = G.world && G.world.districtAt ? G.world.districtAt(x, z) : null;
  return d ? d.id : null;
}

/** reputation(districtId | {x, z} | null) → -1..1 (null → the player's current district) */
export function reputation(id) {
  let key = id;
  if (key && typeof key === 'object' && Number.isFinite(key.x)) key = districtIdAt(key.x, key.z);
  if (key === undefined || key === null) {
    const P = G.player;
    key = P && P.pos ? districtIdAt(P.pos.x, P.pos.z) : null;
  }
  if (key === null || key === undefined) return 0;
  return rep.get(key) || 0;
}

export function repLabel(v) {
  for (const [t, name] of TIER) if (v >= t) return name;
  return '普通';
}

/** reputationAdd(districtId | pos, delta, reason) → new value; emits npc:reputation */
export function reputationAdd(id, delta, reason) {
  let key = id;
  if (key && typeof key === 'object' && Number.isFinite(key.x)) key = districtIdAt(key.x, key.z);
  if (key === null || key === undefined || !Number.isFinite(delta) || delta === 0) return reputation(key);
  const old = rep.get(key) || 0;
  const v = Math.max(-1, Math.min(1, old + delta));
  rep.set(key, v);
  repEvent.district = key;
  repEvent.value = v;
  repEvent.delta = delta;
  repEvent.reason = reason || '';
  G.events.emit('npc:reputation', repEvent);
  const a = repLabel(old);
  const b = repLabel(v);
  if (a !== b && G.ui && G.ui.notify) {
    const d = G.world && G.world.district ? G.world.district(key) : null;
    const name = d && d.name ? d.name : 'この地区';
    G.ui.notify(name + 'での評判: ' + b, { icon: v > old ? 'heart' : 'warning', type: v > old ? 'good' : 'bad' });
  }
  return v;
}

const CRIME_W = { murder: 0.22, gunfire: 0.1, explosion: 0.16, assault: 0.07, carjack: 0.06, theft: 0.04, vandalism: 0.025, robbery: 0.08, arson: 0.12, hitAndRun: 0.1, trespass: 0.02, speeding: 0.01 };

function onCrime(c) {
  if (!c || !c.pos) return;
  if (c.instigator && c.instigator !== G.player) return;
  const w = CRIME_W[c.type] !== undefined ? CRIME_W[c.type] : 0.04;
  reputationAdd(districtIdAt(c.pos.x, c.pos.z), -w * Math.min(2, c.severity > 0 ? c.severity : 1), 'crime:' + c.type);
}

/** an NPC is "bad" when it was hurting civilians (fight / mugging) — beating it is heroic */
function wasVillain(n) {
  if (!n || n.type !== 'npc') return false;
  if (n.villain) return true;
  const t = n.act === 'fight' ? n.actP.target : null;
  return !!(t && t !== G.player && t.type === 'npc' && t.faction !== 'gang_a' && t.faction !== 'gang_b');
}

function onDeath(e) {
  const n = e && e.entity;
  const info = e && e.info;
  if (!n || n.type !== 'npc' || !info) return;
  const by = info.instigator || info.source;
  const byPlayer = by === G.player || (by && by.hired);
  if (byPlayer && wasVillain(n)) {
    reputationAdd(districtIdAt(n.pos.x, n.pos.z), 0.1, 'hero:villain');
    if (G.stats && G.stats.inc) G.stats.inc('villainsStopped', 1);
  }
}

// who hurt the player recently (dogs / followers defend)
const atk = { npc: null, t: -99 };
function onDamage(e) {
  if (!e || !e.info) return;
  const src = e.info.instigator || e.info.source;
  if (e.target === G.player && src && src.type === 'npc' && src.alive) {
    atk.npc = src;
    atk.t = G.time.game;
  }
}
export function attackerOfPlayer() {
  const n = atk.npc;
  if (!n || !n.alive || G.time.game - atk.t > 12) return null;
  return n;
}

// ---------------------------------------------------------------------------------------------
// greetings / remarks
// ---------------------------------------------------------------------------------------------

/** greeting category for talking to the player */
export function greetCategory(n) {
  if (n.mem.fear > 0.5) return 'scared';
  if (n.mem.anger > 0.5) return 'angry';
  const r = reputation(n.pos);
  if (r > 0.55) return 'greet:hero';
  if (r < -0.3) return 'greet:wary';
  if (isNight() && chance(0.5)) return 'greet:night';
  if (r > 0.2) return 'greet:friendly';
  return 'greet';
}

/** remark when the player walks by (replaces the generic greet / outfit comment) */
export function remark(n) {
  const r = reputation(n.pos);
  if (r > 0.45 && chance(0.6)) return 'repHero';
  if (r < -0.35 && chance(0.6)) return 'repWary';
  if (isNight() && chance(0.3)) return 'night';
  return chance(0.5) ? 'outfit' : 'greet';
}

/** wary pedestrians keep away from a feared player (true = handled) */
export function waryOfPlayer(n, P) {
  const r = reputation(n.pos);
  if (r > -0.45 || n.traits.brave > 0.8 || n.archetype === 'gang' || n.faction === 'police') return false;
  if (!chance(Math.min(0.9, -r))) return false;
  n.mem.fear = Math.max(n.mem.fear, 0.55);
  return true;
}

export function isNight() {
  const h = G.time.hour;
  return h >= 21 || h < 5;
}

/** night shift of the ambient repertoire: phones glow, fewer benches, more smoking / chatting */
const NIGHT = {
  civilian: { phone: 3, look: 2, smoke: 1 },
  office: { phone: 4, smoke: 2, vend: 1 },
  student: { chat: 3, phone: 3, vend: 1 },
  elderly: { look: 2, bench: 1 },
  worker: { smoke: 3, vend: 1, phone: 1 },
  tourist: { photo: 3, phone: 2 },
  rich: { phone: 3, atm: 1 },
};
const DAY_EXTRA = { civilian: { vend: 0.8, atm: 0.3, bus: 0.9 }, office: { vend: 1, atm: 0.6, bus: 1.2 }, student: { vend: 1.2, bus: 1.2 }, worker: { vend: 1.4, bus: 0.5 }, tourist: { vend: 0.6, atm: 0.4, bus: 0.8 }, rich: { atm: 0.8 }, elderly: { atm: 0.3, bus: 1.2 }, nightlife: { bus: 0.5 }, drunk: { bus: 0.4 } };
const _w = {};
/** ambientWeights(npc, base) → weights table (reused object) */
export function ambientWeights(n, base) {
  for (const k in _w) delete _w[k];
  const night = isNight() ? NIGHT[n.archetype] : null;
  Object.assign(_w, night || base);
  const ex = DAY_EXTRA[n.archetype];
  if (ex && !night) for (const k in ex) _w[k] = (_w[k] || 0) + ex[k];
  else if (ex && ex.bus) _w.bus = ex.bus * 0.6; // last buses: a few people still wait at night
  return _w;
}

// ---------------------------------------------------------------------------------------------
// conversations between NPCs
// ---------------------------------------------------------------------------------------------

const convos = [];
/** chatTick(npc, partner) — chatting pairs exchange scripted bubbles instead of random lines */
export function chatTick(n, partner) {
  if (n.convoT > G.time.game || !partner || !partner.alive || partner.convoT > G.time.game) return false;
  if (n.camDist2 > 32 * 32 || !chance(0.08)) return false;
  const c = pick(CONVOS);
  const now = G.time.game;
  n.convoT = partner.convoT = now + c.length * 2.2 + rnd(6, 12);
  for (let i = 0; i < c.length; i++) convos.push({ n: i % 2 === 0 ? n : partner, other: i % 2 === 0 ? partner : n, text: c[i], t: now + i * 2.1 });
  return true;
}
function tickConvos() {
  if (!convos.length) return;
  const now = G.time.game;
  for (let i = convos.length - 1; i >= 0; i--) {
    const c = convos[i];
    if (now < c.t) continue;
    convos.splice(i, 1);
    if (!c.n.alive || c.n.prio > 2 || !S.list.includes(c.n)) continue;
    c.n.say(c.text, { force: true, duration: 2.2 });
    if (c.n.character && c.n.character.playOneShot && chance(0.4)) c.n.character.playOneShot('talk', { duration: 1.4 });
    if (c.other && c.other.alive) c.n.faceYaw = Math.atan2(c.other.pos.x - c.n.pos.x, c.other.pos.z - c.n.pos.z);
  }
}

// ---------------------------------------------------------------------------------------------
// vending machines / ATMs (queues)
// ---------------------------------------------------------------------------------------------

const queues = new Map(); // prop entity → [npc]
function useFilter(e) {
  return e.type === 'prop' && (e.kind === 'vending_machine' || e.kind === 'atm') && !e.broken && !e.onFire;
}

/** findUse(npc, kind 'vend' | 'atm') → true when the NPC joined a queue (act 'use') */
export function findUse(n, kind, begin) {
  if (!G.entities || !G.entities.query) return false;
  const want = kind === 'atm' ? 'atm' : 'vending_machine';
  const near = T.near;
  G.entities.query(n.pos, 20, useFilter, near);
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < near.length; i++) {
    const e = near[i];
    if (e.kind !== want) continue;
    const q = queues.get(e);
    if (q && q.length >= 3) continue;
    const dd = n.pos.distanceToSquared(e.pos);
    if (dd < bd) {
      bd = dd;
      best = e;
    }
  }
  near.length = 0;
  if (!best) return false;
  let q = queues.get(best);
  if (!q) {
    q = [];
    queues.set(best, q);
  }
  q.push(n);
  const p = begin(n, 'use', 0, 60);
  p.target = best;
  p.kind = want;
  return true;
}

/** leaveQueue(npc) — called from the act's exit */
export function leaveQueue(n, prop) {
  const q = prop ? queues.get(prop) : null;
  if (!q) return;
  const i = q.indexOf(n);
  if (i >= 0) q.splice(i, 1);
  if (!q.length) queues.delete(prop);
}

/** queueSpot(npc, prop, out) → index in the queue (spot written to out: x, z, yaw) */
export function queueSpot(n, prop, out) {
  const q = queues.get(prop);
  const i = q ? q.indexOf(n) : -1;
  const fx = Math.sin(prop.yaw || 0);
  const fz = Math.cos(prop.yaw || 0);
  const k = 0.7 + Math.max(0, i) * 0.85;
  out.x = prop.pos.x + fx * k;
  out.z = prop.pos.z + fz * k;
  out.yaw = Math.atan2(-fx, -fz);
  return i;
}

export function queueStats() {
  let n = 0;
  for (const q of queues.values()) n += q.length;
  return { queues: queues.size, queued: n };
}

// ---------------------------------------------------------------------------------------------
// rain: run for cover
// ---------------------------------------------------------------------------------------------

const UP = { x: 0, y: 1, z: 0 };
let coverOpts = null;
function shelterFilter(e) {
  return e.type === 'prop' && (e.kind === 'bus_shelter' || e.kind === 'phone_booth') && !e.broken;
}

/** findCover(npc, out) → true when a covered spot (shelter prop, eaves, awning, bridge) is near */
export function findCover(n, out) {
  const near = T.near;
  if (G.entities && G.entities.query) {
    G.entities.query(n.pos, 28, shelterFilter, near);
    if (near.length) {
      const e = near[0];
      near.length = 0;
      out.x = e.pos.x + Math.sin(e.yaw || 0) * 0.2 + rnd(-0.6, 0.6);
      out.z = e.pos.z + Math.cos(e.yaw || 0) * 0.2 + rnd(-0.3, 0.3);
      return true;
    }
    near.length = 0;
  }
  if (!G.physics || !G.physics.raycast) return false;
  if (!coverOpts) coverOpts = { groups: G.physics.GROUPS.STATIC };
  const a0 = Math.random() * Math.PI * 2;
  for (let k = 0; k < 8; k++) {
    const a = a0 + (k * Math.PI) / 4;
    const d = 2.5 + (k % 3) * 3.5;
    const x = n.pos.x + Math.sin(a) * d;
    const z = n.pos.z + Math.cos(a) * d;
    T.v1.set(x, n.pos.y + 1.9, z);
    const hit = G.physics.raycast(T.v1, UP, 7, coverOpts);
    if (!hit) continue;
    // inside a building? (a wall right next to the point both ways) — accept only open spots
    out.x = x;
    out.z = z;
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// follower orders
// ---------------------------------------------------------------------------------------------

/** current attack target for the followers: aimed / locked-on entity, else whoever hurt the player */
export function orderTarget() {
  const P = G.player;
  if (!P) return null;
  const a = P.aimTarget || (G.combat && G.combat.lockOnTarget) || null;
  if (a && a.alive !== false && a.pos && !a.hired && a !== P) return a;
  return attackerOfPlayer();
}

// ---------------------------------------------------------------------------------------------
// system hooks
// ---------------------------------------------------------------------------------------------

let decayT = 0;
export function socialInit() {
  G.events.on('crime', onCrime);
  G.events.on('death', onDeath);
  G.events.on('damage', onDamage);
  G.events.on('game:new', () => {
    rep.clear();
    queues.clear();
    convos.length = 0;
  });
  // test isolation (G.debug.resetState, called by the smoke harness between scenarios)
  G.events.on('debug:resetState', () => {
    rep.clear();
    decayT = 0;
  });
  if (G.save && G.save.register) {
    G.save.register('reputation', {
      save: () => {
        const o = {};
        for (const [k, v] of rep) if (Math.abs(v) > 0.005) o[k] = Math.round(v * 1000) / 1000;
        return o;
      },
      load: (d) => {
        rep.clear();
        if (d && typeof d === 'object') for (const k in d) if (Number.isFinite(d[k])) rep.set(k, Math.max(-1, Math.min(1, d[k])));
      },
    });
  }
}

export function socialTick(dt) {
  tickConvos();
  decayT += dt;
  if (decayT >= 5) {
    // fades by ~0.1 per in-game hour of real play (5 s steps)
    const k = decayT * 0.00045;
    decayT = 0;
    for (const [id, v] of rep) {
      const nv = v > 0 ? Math.max(0, v - k) : Math.min(0, v + k);
      if (nv === 0) rep.delete(id);
      else rep.set(id, nv);
    }
  }
  // drop queue entries of NPCs that are gone
  if (queues.size && (G.time.frame & 31) === 0) {
    for (const [p, q] of queues) {
      for (let i = q.length - 1; i >= 0; i--) if (!q[i].alive || q[i].act !== 'use' || !S.list.includes(q[i])) q.splice(i, 1);
      if (!q.length) queues.delete(p);
    }
  }
}

export function reputationTable() {
  const o = {};
  for (const [k, v] of rep) o[k] = v;
  return o;
}

void d2;
