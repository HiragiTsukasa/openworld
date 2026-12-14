// MUGEN CITY — UI test room: the read-only state snapshot a skin is updated with every frame.
//
// snapshot(prev?) → a plain object (re-used between frames: copy what you keep). Everything is read
// from the real game; nothing here changes it. Fields (see tools/uitest/README.md):
//
//   context, base, menu         G.input context ('foot' 'car' 'bike' 'boat' 'heli' 'plane' 'tank'
//                               'passenger' 'menu' 'photo'), the gameplay context under a menu
//   player {state, onFoot, inVehicle, driver, swimming, falling, parachute, climbing,
//           ragdoll, down, aiming, crouching, sprinting, carrying, grounded, health, maxHealth,
//           armor, speed}
//   near {enterExit, interact, vehicle, vehicleKind, target, targetKind, kind}
//        enterExit / interact = {label, icon, visible, enabled} (the game's own action labels);
//        kind: 'car' 'bike' 'bicycle' 'boat' 'heli' 'plane' 'tank' 'shop' 'npc' 'pickup' 'prop' |
//        null — what the nearest offer is about
//   weapon {id, name, short, kind: 'fists'|'melee'|'ranged'|'thrown', type, clip, mag, reserve,
//           total, needsReload, canReload, auto, owned: [ids]}
//   vehicle null | {id, name, cls, ctx, speed (m/s, abs), signed, kmh, stopped, canBail, airborne,
//           altitude, lights (headlights lit now), lightsMode ('auto'|'on'|'off'), boost, health 0..1}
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
    player: { state: 'foot', onFoot: true, inVehicle: false, driver: false, swimming: false, falling: false, parachute: false, climbing: false, ragdoll: false, down: false, aiming: false, crouching: false, sprinting: false, carrying: false, grounded: true, health: 100, maxHealth: 100, armor: 0, speed: 0 },
    near: { enterExit: { label: '', icon: '', visible: false, enabled: true }, interact: { label: '', icon: '', visible: false, enabled: true }, vehicle: null, vehicleKind: null, target: null, targetKind: null, kind: null },
    weapon: { id: 'fist', name: '素手', short: '素手', kind: 'fists', type: 'melee', clip: null, mag: 0, reserve: 0, total: 0, needsReload: false, canReload: false, auto: false, owned: [] },
    vehicle: null,
    _veh: { id: '', name: '', cls: '', ctx: '', speed: 0, signed: 0, kmh: 0, stopped: true, canBail: false, airborne: false, altitude: 0, lights: false, lightsMode: 'auto', boost: 0, health: 1 },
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
    P.onFoot = !p.vehicle && (st === 'foot' || st === 'jetpack' || st === 'skate' || st === 'hoverboard');
    P.swimming = st === 'swim';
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
    V.health = v.maxHealth > 0 ? v.health / v.maxHealth : 1;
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
