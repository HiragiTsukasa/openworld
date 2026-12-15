// MUGEN CITY — UI test room: the read-only state snapshot a skin is updated with every frame.
//
// snapshot(prev?) → a plain object (re-used between frames: copy what you keep). Everything is read
// from the real game; nothing here changes it. Fields (see tools/uitest/README.md):
//
//   context, base, menu         G.input context ('foot' 'car' 'bike' 'boat' 'heli' 'plane' 'tank'
//                               'passenger' 'menu' 'photo'), the gameplay context under a menu
//   player {state, onFoot, inVehicle, entering (the get-in animation plays), driver, swimming, diving, oxygen, falling, parachute, climbing,
//           ragdoll, down, aiming, crouching, sprinting, carrying, grounded, health, maxHealth,
//           armor, speed, pos (live, read-only), yaw}
//   near {enterExit, interact, vehicle, vehicleKind, target, targetKind, kind, npc, npcDist}
//        enterExit / interact = {label, icon, visible, enabled} (the game's own action labels);
//        kind: 'car' 'bike' 'bicycle' 'boat' 'heli' 'plane' 'tank' 'shop' 'npc' 'pickup' 'prop' |
//        null — what the nearest offer is about; interactHold = seconds the interact button
//        must be held for that offer (0 = a tap), holdProgress 0..1 while it is held;
//        npc = the nearest standing person within 6 m (npcDist m); people = the living persons on
//        foot within 30 m, nearest first (≤ 8 entities, read-only: lock-on choices);
//        rideOffer = null | {vehicle, kind, via: 'enterExit' | 'interact', label, icon} — a vehicle
//        the player can get into now and the G.input button that does it;
//        offers = the best offer of each entity within reach (≤ 4, best first, ≈ 6×/s, foot / swim
//        only): [{entity, id, label, icon, hold, enabled, dist, kind}] — what a tap:world on that
//        entity would run (the first one is usually the game's own interact offer)
//   weapon {id, name, short, kind: 'fists'|'melee'|'ranged'|'thrown', type, clip, mag, reserve,
//           total, needsReload, canReload, auto, usable (attack does something in this state),
//           reloading, reloadProgress 0..1 (a magazine change in progress), owned: [ids]}
//   combat {lock (the locked target or null), sinceAttack, sinceHurt (s; Infinity = never)}
//   vehicle null | {id, name, cls, ctx, speed (m/s, abs), signed, kmh, stopped, canBail, airborne,
//           altitude, lights (headlights lit now), lightsMode ('auto'|'on'|'off'), boost, nitro (sprint
//           boosts this vehicle), health 0..1,
//           entity (the vehicle, read-only)}
//   gadget {id, name, short, active, fuel, owned}
//   night, hour, money, labels {name → {label, icon, visible, enabled}}, touchShown, t

import { G } from '../core/game.js';

/** speed below which a vehicle counts as stopped (m/s) */
export const STOPPED_MS = 0.8;
/** speed above which leaving a vehicle is a bail (player_vehicle.js) */
export const BAIL_MS = 7;

const VEH_KIND = { car: 'car', truck: 'car', bus: 'car', special: 'car', bike: 'bike', bicycle: 'bicycle', boat: 'boat', heli: 'heli', plane: 'plane', tank: 'tank' };

function labelOf(name, out) {
  const inp = G.input;
  const l = inp && inp.actionLabels ? inp.actionLabels[name] : null;
  out.label = l && l.label ? l.label : '';
  out.icon = l && l.icon ? l.icon : '';
  out.visible = !!(l && l.visible !== false && l.label);
  out.enabled = !l || l.enabled !== false;
  return out;
}

function kindOfEntity(e) {
  if (!e) return null;
  if (e.type === 'vehicle' || (e.def && e.def.class)) return VEH_KIND[e.def && e.def.class] || 'car';
  if (e.type === 'shop' || e.shop) return 'shop';
  if (e.type === 'npc') return 'npc';
  if (e.type === 'pickup') return 'pickup';
  if (e.type === 'prop' || e._prop) return e.def && e.def.interact === 'vending' ? 'shop' : 'prop';
  return e.type || null;
}

// ---- near.offers: the best interaction of each entity in reach (scored like interaction._scan) ----
const OFFER_EVERY = 0.15;
const _offNear = [];
function offerable(e) {
  return !!e && e.alive !== false && (typeof e.getInteractions === 'function' || e.carryable === true || e.sittable === true || !!e.seats || typeof e.getSeat === 'function' || (e.type === 'shop' && !!(e.shop || e.poi)));
}
function fillOffers(s, p) {
  const OF = s.near.offers;
  const pool = s._offPool;
  OF.length = 0;
  const it = G.interaction;
  if (!p || !it || !it.list || !G.entities || !G.entities.query || p.vehicle || (p.state !== 'foot' && p.state !== 'swim') || p.carrying) return;
  const sc = p.scale || 1;
  const fx = Math.sin(p.yaw || 0);
  const fz = Math.cos(p.yaw || 0);
  const baseR = it.range > 0 ? it.range : 2.4;
  G.entities.query(p.pos, 7 * Math.max(1, sc), offerable, _offNear);
  for (let i = 0; i < _offNear.length; i++) {
    const e = _offNear[i];
    if (e === p) continue;
    let list = null;
    try {
      list = it.list(e);
    } catch (_) {
      list = null;
    }
    if (!list || !list.length) continue;
    const dist = Math.max(0, Math.sqrt(e.pos.distanceToSquared(p.pos)) - (e.radius || 0));
    const dx = e.pos.x - p.pos.x;
    const dz = e.pos.z - p.pos.z;
    const dl = Math.hypot(dx, dz);
    const facing = dl > 0.05 ? (dx * fx + dz * fz) / dl : 1;
    let best = null;
    let bestScore = -Infinity;
    for (let k = 0; k < list.length; k++) {
      const o = list[k];
      if (dist > (o.range > 0 ? o.range : baseR) * sc) continue;
      const sco = (o.priority || 0) * 10 - dist * 1.2 + facing * 1.2 - (o.enabled === false ? 50 : 0);
      if (sco > bestScore) {
        bestScore = sco;
        best = o;
      }
    }
    if (!best) continue;
    const slot = OF.length;
    if (!pool[slot]) pool[slot] = { entity: null, id: '', label: '', icon: '', hold: 0, enabled: true, dist: 0, kind: null, score: 0 };
    const O = pool[slot];
    O.entity = e;
    O.id = best.id || '';
    O.label = best.label || '';
    O.icon = best.icon || '';
    O.hold = best.hold > 0 ? best.hold : 0;
    O.enabled = best.enabled !== false;
    O.dist = dist;
    O.kind = kindOfEntity(e);
    O.score = bestScore;
    OF.push(O);
  }
  _offNear.length = 0;
  if (OF.length > 1) OF.sort((a, b) => b.score - a.score);
  if (OF.length > 4) OF.length = 4;
}

function weaponKind(id, def) {
  if (!id || id === 'fist') return 'fists';
  if (!def) return 'fists';
  if (def.type === 'melee') return 'melee';
  if (def.type === 'thrown') return 'thrown';
  return 'ranged';
}

function make() {
  return {
    t: 0,
    context: 'foot',
    base: 'foot',
    menu: false,
    player: { state: 'foot', onFoot: true, inVehicle: false, entering: false, driver: false, swimming: false, diving: false, oxygen: 1, falling: false, parachute: false, climbing: false, ragdoll: false, down: false, aiming: false, crouching: false, sprinting: false, carrying: false, grounded: true, health: 100, maxHealth: 100, armor: 0, speed: 0, pos: null, yaw: 0 },
    near: { enterExit: { label: '', icon: '', visible: false, enabled: true }, interact: { label: '', icon: '', visible: false, enabled: true }, vehicle: null, vehicleKind: null, target: null, targetKind: null, kind: null, interactHold: 0, holdProgress: 0, npc: null, npcDist: Infinity, people: [], offers: [], rideOffer: null, ride: { vehicle: null, kind: null, via: 'enterExit', label: '', icon: '' } },
    weapon: { id: 'fist', name: '素手', short: '素手', kind: 'fists', type: 'melee', clip: null, mag: 0, reserve: 0, total: 0, needsReload: false, canReload: false, auto: false, usable: true, reloading: false, reloadProgress: 0, owned: [] },
    combat: { lock: null, sinceAttack: Infinity, sinceHurt: Infinity },
    _attackT: -Infinity,
    _offT: -Infinity,
    _offPool: [],
    vehicle: null,
    _veh: { id: '', name: '', cls: '', ctx: '', speed: 0, signed: 0, kmh: 0, stopped: true, canBail: false, airborne: false, altitude: 0, lights: false, lightsMode: 'auto', boost: 0, nitro: false, health: 1, entity: null },
    gadget: { id: null, name: '', short: '', active: false, fuel: 1, owned: [] },
    night: false,
    hour: 12,
    money: 0,
    labels: {},
    touchShown: false,
  };
}

/**
 * snapshot(s?) → state. Pass the previous object to refill it in place (no garbage per frame).
 * @param {object} [s]
 */
export function snapshot(s) {
  if (!s) s = make();
  const inp = G.input;
  const p = G.player;
  s.t = G.time ? G.time.now : 0;
  s.context = inp ? inp.context : 'foot';
  s.base = inp && inp.baseContext ? inp.baseContext : s.context;
  s.menu = s.context === 'menu';

  // ---- player ----
  const P = s.player;
  if (p) {
    const st = p.state;
    P.state = st;
    P.inVehicle = !!p.vehicle;
    P.driver = !!p.vehicle && p.seat === 0;
    // the get-in animation is still playing (the game already counts the player as in the vehicle)
    P.entering = !!p.vehicle && !!p.entering;
    P.onFoot = !p.vehicle && (st === 'foot' || st === 'jetpack' || st === 'skate' || st === 'hoverboard');
    P.swimming = st === 'swim';
    // swimming under the surface (the game's dive state) and the breath left 0..1
    P.diving = st === 'swim' && !!(p.motion && p.motion.diving);
    P.oxygen = Number.isFinite(p.oxygen) ? p.oxygen : 1;
    P.parachute = st === 'parachute' || st === 'glide';
    P.climbing = st === 'climb';
    P.ragdoll = st === 'ragdoll';
    P.down = st === 'dead' || st === 'busted';
    P.grounded = p.grounded !== false;
    P.falling = !p.vehicle && st === 'foot' && p.grounded === false && p.velocity && p.velocity.y < -2;
    P.aiming = !!p.aiming;
    P.crouching = !!p.crouching;
    P.sprinting = !!p.sprinting;
    P.carrying = !!p.carrying;
    P.health = p.health;
    P.maxHealth = p.maxHealth;
    P.armor = p.armor || 0;
    P.speed = p.velocity ? Math.hypot(p.velocity.x, p.velocity.z) : 0;
    P.pos = p.pos;
    P.yaw = p.yaw || 0;
  }

  // ---- what is near ----
  const N = s.near;
  labelOf('enterExit', N.enterExit);
  labelOf('interact', N.interact);
  let veh = null;
  try {
    veh = p && !p.vehicle && p.enterExitTarget ? p.enterExitTarget() : null;
  } catch (_) {
    veh = null;
  }
  N.vehicle = veh;
  N.vehicleKind = veh ? VEH_KIND[veh.def && veh.def.class] || 'car' : null;
  const it = G.interaction;
  N.target = it ? it.target : null;
  N.targetKind = kindOfEntity(N.target);
  N.kind = N.targetKind || N.vehicleKind;
  // the ride offer: which button gets the player in — enterExit within its reach (≈ 3.6 m of the
  // vehicle), else the interaction offer 乗る (reaches farther: the player walks to the door)
  const R = N.ride;
  if (veh) {
    R.vehicle = veh;
    R.kind = N.vehicleKind;
    R.via = 'enterExit';
    R.label = N.enterExit.visible ? N.enterExit.label : '乗る';
    R.icon = N.enterExit.visible && N.enterExit.icon ? N.enterExit.icon : 'car_enter';
    N.rideOffer = R;
  } else if (N.target && N.interact.visible && N.target.type === 'vehicle' && N.target.def) {
    R.vehicle = N.target;
    R.kind = N.targetKind;
    R.via = 'interact';
    R.label = N.interact.label;
    R.icon = N.interact.icon || 'car_enter';
    N.rideOffer = R;
  } else N.rideOffer = null;
  const cur = it ? it.current : null;
  N.interactHold = cur && cur.hold > 0 ? cur.hold : 0;
  N.holdProgress = it && it.holdProgress > 0 ? it.holdProgress : 0;
  N.npc = null;
  N.npcDist = Infinity;
  // people: the living persons on foot within 30 m (nearest first, at most 8) — lock-on choices
  const PL = N.people;
  PL.length = 0;
  if (p && G.npcs && G.npcs.list) {
    const L = G.npcs.list;
    for (let i = 0; i < L.length; i++) {
      const n = L[i];
      if (!n || n.alive === false || n.vehicle || n.state === 'dead') continue;
      const d = Math.hypot(n.pos.x - p.pos.x, n.pos.z - p.pos.z);
      if (d < 6 && d < N.npcDist && Math.abs(n.pos.y - p.pos.y) < 3) {
        N.npc = n;
        N.npcDist = d;
      }
      if (d < 30 && Math.abs(n.pos.y - p.pos.y) < 8) PL.push(n);
    }
    if (PL.length > 1) PL.sort((a, b) => Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) - Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z));
    if (PL.length > 8) PL.length = 8;
  }
  // offers: refreshed every OFFER_EVERY s of game time (and at once after a jump back in time)
  if (s.t - s._offT >= OFFER_EVERY || s.t < s._offT) {
    s._offT = s.t;
    fillOffers(s, p);
  }

  // ---- weapon ----
  const W = s.weapon;
  const inv = G.inventory;
  const id = inv ? inv.current : 'fist';
  const def = G.weapons && G.weapons.get ? G.weapons.get(id) : null;
  W.id = id;
  W.name = def ? def.name : '素手';
  W.short = def ? def.shortName || def.name : '素手';
  W.kind = weaponKind(id, def);
  W.type = def ? def.type : 'melee';
  W.auto = !!(def && def.auto);
  W.mag = def && def.mag > 0 ? def.mag : 0;
  W.clip = inv ? inv.clip(id) : null;
  const res = inv ? inv.reserve(id) : 0;
  W.reserve = Number.isFinite(res) ? res : -1;
  const tot = inv ? inv.ammo(id) : 0;
  W.total = Number.isFinite(tot) ? tot : -1;
  W.needsReload = !!(inv && inv.needsReload(id));
  W.canReload = W.needsReload && (W.reserve > 0 || W.reserve === -1 || !!(G.sandbox && G.sandbox.cheats && G.sandbox.cheats.infiniteAmmo));
  W.owned = inv && inv.weapons ? inv.weapons : W.owned;
  // attacking works on foot (player state 'foot'), and from a vehicle seat with a gun (drive-by)
  W.usable = !!p && (p.vehicle ? W.kind === 'ranged' : p.state === 'foot');
  // a magazine change in progress (G.weapons) and how far it is 0..1
  W.reloading = !!(G.weapons && G.weapons.reloading);
  W.reloadProgress = W.reloading && Number.isFinite(G.weapons.reloadProgress) ? G.weapons.reloadProgress : 0;

  // ---- combat ----
  const C = s.combat;
  C.lock = p && p.aimTarget && p.aimTarget.alive !== false ? p.aimTarget : null;
  if (inp && inp.btn && inp.btn('attack').pressed) s._attackT = s.t;
  C.sinceAttack = s.t - s._attackT;
  const ld = p && p.lastDamage;
  C.sinceHurt = ld && ld.time > -50 ? Math.max(0, s.t - ld.time) : Infinity;

  // ---- vehicle ----
  const v = p ? p.vehicle : null;
  if (v) {
    const V = s._veh;
    const sp = Number.isFinite(v.speed) ? v.speed : v.velocity ? Math.hypot(v.velocity.x, v.velocity.y, v.velocity.z) : 0;
    V.id = v.def ? v.def.id : '';
    V.name = v.def ? v.def.name || v.def.id : '';
    V.cls = v.def ? v.def.class : '';
    V.ctx = v.inputContext || s.base;
    V.signed = sp;
    V.speed = Math.abs(sp);
    V.kmh = Math.round(V.speed * 3.6);
    V.stopped = V.speed < STOPPED_MS;
    V.canBail = V.speed > BAIL_MS;
    let agl = 0;
    if (G.world && G.world.groundAt && v.pos) {
      const g = G.world.groundAt(v.pos.x, v.pos.z);
      const w = G.world.waterLevelAt ? G.world.waterLevelAt(v.pos.x, v.pos.z) : -Infinity;
      const base = Math.max(Number.isFinite(g) ? g : 0, Number.isFinite(w) ? w : -Infinity);
      agl = v.pos.y - base;
    }
    V.altitude = agl;
    V.airborne = (V.ctx === 'heli' || V.ctx === 'plane') && agl > 2;
    V.lights = ((v._lightBits | 0) & 1) !== 0;
    V.lightsMode = v.lightsMode || 'auto';
    V.boost = v.hud && Number.isFinite(v.hud.boost) ? v.hud.boost : 0;
    // nitro: sprint boosts this vehicle (car.js: tuning flag or the garage upgrade)
    V.nitro = !!(v.nitro || (v.controller && v.controller.tune && v.controller.tune.nitro));
    V.health = v.maxHealth > 0 ? v.health / v.maxHealth : 1;
    V.entity = v;
    s.vehicle = V;
  } else s.vehicle = null;

  // ---- gadget ----
  const gd = G.gadgets;
  const Gd = s.gadget;
  if (gd) {
    const gdef = gd.current ? gd.get(gd.current) : null;
    Gd.id = gd.current || null;
    Gd.name = gdef ? gdef.name : '';
    Gd.short = gdef ? gdef.shortName || gdef.name : '';
    Gd.active = !!gd.active;
    Gd.fuel = Number.isFinite(gd.fuel) ? gd.fuel : 1;
    Gd.owned = gd.owned ? Array.from(gd.owned) : [];
  }

  // ---- world / misc ----
  s.night = !!(G.sky && G.sky.isNight);
  s.hour = G.time ? G.time.hour : 12;
  s.money = G.economy ? G.economy.money : 0;
  s.labels = inp && inp.actionLabels ? inp.actionLabels : s.labels;
  s.touchShown = !!(G.touch && G.touch.shown);
  return s;
}
