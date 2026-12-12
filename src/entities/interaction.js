// MUGEN CITY — interaction system (G.interaction, ARCHITECTURE §12). Module `player`.
//
// * A few times per second the entities near the player are asked for `getInteractions(player)`
//   → [{id, label (JP), icon, priority, hold (s), enabled, range, action(player)}]. The best one
//   (priority, distance, facing; the shown one keeps a hysteresis bonus so prompts never flicker)
//   is shown on the `interact` button + HUD prompt and runs when the button is pressed — or held
//   for `hold` seconds (progress ring over the button, `holdProgress` 0..1). Emits
//   `interaction {entity, id}`.
// * Tap on an entity (`tap:world`): while aiming → lock-on (`G.player.setLockTarget`); else
//   `entity.onTap(hit)`; when that is missing or does not return true, its single interaction
//   runs, or a wheel (G.ui.wheel) / list (G.ui.listPanel) of all its interactions opens. A tapped
//   entity is preferred by the prompt for 3 s.
// * Built-in interactions (only when the entity offers none of its own):
//   - `carryable` entities: 「持つ」 (carried in front of the chest; attack = charge-throw with an
//     arc preview, interact = put down). Heavier than 40 kg (`mass` or the body mass): 「押す」
//     (a shove; walking into them pushes them too).
//   - `sittable` / `seats: [{pos, yaw}]` / `getSeat(player) → {pos, yaw}`: 「座る」.
//   - shop entities (`type: 'shop'`, `shop` / `poi`): 「店に入る」 → G.shops.open.
// * Pickups (`type: 'pickup'` with `collect(player)`, `autoCollect !== false`) are collected by
//   walking over them (`pickupRadius`, default radius + 0.9 m).
// * Markers (`type: 'marker'` with `onEnter(player)` / `onExit(player)`, `triggerRadius`) are told
//   when the player (on foot or in a vehicle) enters / leaves them.
// * The `enterExit` touch button is only shown on foot while a vehicle is within reach
//   (player.enterExitTarget: a free vehicle first). It reads 奪う when it would carjack and is
//   hidden when the interact pill already offers 乗る / 奪う for it. A mission step with `noJack`
//   (player.jackBlocked) drops the 奪う / 助手席に乗る pills of cars someone else drives.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { S as PS } from './player_shared.js';

const SCAN_SEC = 0.1;
const DEFAULT_RANGE = 2.4;
const TAP_RANGE = 5;
const HYSTERESIS = 1;
const HEAVY_KG = 40;
const ARC_N = 120; // integration steps (25 ms)
const ARC_DOTS = 40;
const THROW_MIN = 7.5;
const THROW_MAX = 19;
const CHARGE_SEC = 0.9;

const _near = [];
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _t = { x: 0, y: 0, z: 0 };
const _zero = { x: 0, y: 0, z: 0 };
const _q = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _v3 = new THREE.Vector3();
const _pv = new THREE.Vector3();
const arcCast = { groups: 0, excludeBody: null };
const _qr = { x: 0, y: 0, z: 0, w: 1 };
const _up = new THREE.Vector3(0, 1, 0);
const stimulus = { kind: 'throw', pos: null, radius: 12, intensity: 0.4, source: null };
const interactionEvent = { entity: null, id: '' };
const promptOpts = { icon: 'interact', progress: 0 };
const labelOpts = { label: '', icon: 'interact', visible: true, enabled: true };
const carryLabel = { label: '置く', icon: 'interact', visible: true, enabled: true };
const throwLabel = { label: '投げる', icon: 'throw', visible: true, enabled: true };
const standLabel = { label: '立つ', icon: 'interact', visible: true, enabled: true };
const markersInside = [];
let scanTimer = 0;
let shownKey = null; // null = force a refresh on the next scan ("" means "nothing shown")
let enterShown = null; // null (layout default) | false (hidden) | true (乗る) | 'jack' (奪う)
const enterOn = { visible: true };
const enterOff = { visible: false };
const jackBtn = { visible: true, label: '奪う', icon: 'person' };
let holdDone = false;
let holdArmed = false;
let tapped = null;
let tappedUntil = 0;
let attackLabelSet = false;
let carryMode = ''; // '' | 'carry' | 'sit'
// carry / throw
let carriedType = -1;
let charging = false;
let chargeT = 0;
let arc = null; // {line, ring, geo}
let ring = null; // hold ring DOM {root, circle, shown, last}
const carryYaw = { v: 0 };

function hasInteractions(e) {
  if (e.alive === false) return false;
  return typeof e.getInteractions === 'function' || e.carryable === true || e.sittable === true || !!e.seats || typeof e.getSeat === 'function' || (e.type === 'shop' && !!(e.shop || e.poi)) || (e.type === 'pickup' && typeof e.collect === 'function') || (e.type === 'marker' && (typeof e.onEnter === 'function' || typeof e.onExit === 'function'));
}

function massOf(e) {
  if (Number.isFinite(e.mass)) return e.mass;
  const b = e.body;
  if (b && b.isValid && b.isValid() && b.mass) {
    try {
      return b.mass();
    } catch (_) {
      return 10;
    }
  }
  return 10;
}

function builtins(entity) {
  let list = entity._builtinInteractions;
  if (list) return list;
  list = [];
  if (entity.carryable === true) {
    if (massOf(entity) > HEAVY_KG) {
      list.push({ id: 'push', label: '押す', icon: 'push', priority: 0, action: () => interaction.shove(entity) });
    } else list.push({ id: 'carry', label: '持つ', icon: 'interact', priority: 1, action: () => interaction.carry(entity) });
  }
  if (entity.sittable === true || entity.seats || typeof entity.getSeat === 'function') {
    list.push({ id: 'sit', label: '座る', icon: 'sit', priority: 1, range: 1.6, action: () => interaction.sit(entity) });
  }
  if (entity.type === 'shop' && (entity.shop || entity.poi)) {
    list.push({
      id: 'shop',
      label: entity.shopLabel || '店に入る',
      icon: 'shop',
      priority: 2,
      action: () => {
        if (G.shops && G.shops.open) G.shops.open(entity.poi || entity.shop);
      },
    });
  }
  entity._builtinInteractions = list;
  return list;
}

function interactionsOf(entity, player) {
  let list = null;
  if (typeof entity.getInteractions === 'function') {
    try {
      list = entity.getInteractions(player);
    } catch (err) {
      reportError(err, 'interaction', 'getInteractions');
    }
  }
  if ((!list || list.length === 0) && player.carrying !== entity) {
    const b = builtins(entity);
    if (b.length) list = b;
  }
  return list && list.length ? list : null;
}

function run(entity, it, player) {
  if (it && (it.id === 'jack' || it.id === 'passenger') && player && player.jackBlocked && player.jackBlocked()) {
    // noJack mission step: enterVehicle refuses with the step's hint toast
    if (typeof player.enterVehicle === 'function') player.enterVehicle(entity);
    return false;
  }
  if (!it || it.enabled === false) {
    if (G.audio) G.audio.play('ui_error');
    return false;
  }
  try {
    if (typeof it.action === 'function') it.action(player);
  } catch (err) {
    reportError(err, 'interaction', 'action:' + it.id);
  }
  interactionEvent.entity = entity;
  interactionEvent.id = it.id;
  G.events.emit('interaction', interactionEvent);
  scanTimer = 0;
  shownKey = null;
  return true;
}

function bodyOf(e) {
  const b = e && e.body;
  return b && b.isValid && b.isValid() ? b : null;
}

// ---- hold ring (DOM, owned here) --------------------------------------------------------------

function ringEl() {
  if (ring) return ring;
  if (typeof document === 'undefined' || !G.ui || !G.ui.layer) return null;
  const NS = 'http://www.w3.org/2000/svg';
  const root = document.createElement('div');
  root.className = 'mg-holdring';
  root.style.cssText = 'position:absolute;width:76px;height:76px;margin:-38px 0 0 -38px;pointer-events:none;display:none;filter:drop-shadow(0 0 4px rgba(0,0,0,.5))';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 76 76');
  svg.setAttribute('width', '76');
  svg.setAttribute('height', '76');
  const bg = document.createElementNS(NS, 'circle');
  bg.setAttribute('cx', '38');
  bg.setAttribute('cy', '38');
  bg.setAttribute('r', '33');
  bg.setAttribute('fill', 'none');
  bg.setAttribute('stroke', 'rgba(255,255,255,0.25)');
  bg.setAttribute('stroke-width', '5');
  const fg = document.createElementNS(NS, 'circle');
  fg.setAttribute('cx', '38');
  fg.setAttribute('cy', '38');
  fg.setAttribute('r', '33');
  fg.setAttribute('fill', 'none');
  fg.setAttribute('stroke', '#ffd23f');
  fg.setAttribute('stroke-width', '5');
  fg.setAttribute('stroke-linecap', 'round');
  fg.setAttribute('transform', 'rotate(-90 38 38)');
  fg.setAttribute('stroke-dasharray', '207.3');
  fg.setAttribute('stroke-dashoffset', '207.3');
  svg.appendChild(bg);
  svg.appendChild(fg);
  root.appendChild(svg);
  try {
    G.ui.layer('top').appendChild(root);
  } catch (err) {
    reportError(err, 'interaction', 'ring');
    return null;
  }
  ring = { root, circle: fg, shown: false, last: -1 };
  return ring;
}

function showRing(progress) {
  const r = ringEl();
  if (!r) return;
  if (!r.shown) {
    r.shown = true;
    // over the interact button (touch) or above the HUD prompt (desktop)
    const layer = r.root.parentNode;
    const lr = layer && layer.getBoundingClientRect ? layer.getBoundingClientRect() : null;
    const btn = G.touch && G.touch.button ? G.touch.button('interact') : null;
    const br = btn && btn.getBoundingClientRect ? btn.getBoundingClientRect() : null;
    if (lr && br && br.width > 0) {
      r.root.style.left = (br.left + br.width / 2 - lr.left).toFixed(0) + 'px';
      r.root.style.top = (br.top + br.height / 2 - lr.top).toFixed(0) + 'px';
    } else {
      r.root.style.left = '50%';
      r.root.style.top = '64%';
    }
    r.root.style.display = 'block';
  }
  const q = Math.round(progress * 50);
  if (q !== r.last) {
    r.last = q;
    r.circle.setAttribute('stroke-dashoffset', (207.3 * (1 - q / 50)).toFixed(1));
  }
}

function hideRing() {
  if (!ring || !ring.shown) return;
  ring.shown = false;
  ring.last = -1;
  ring.root.style.display = 'none';
}

// ---- throw arc preview ------------------------------------------------------------------------

function arcObj() {
  if (arc) return arc;
  // dotted arc: small instanced balls read better than 1 px lines on phones
  const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9, depthWrite: false }), ARC_DOTS);
  dots.frustumCulled = false;
  dots.renderOrder = 5;
  dots.count = 0;
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.34, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
  ringMesh.renderOrder = 5;
  arc = { dots, ring: ringMesh, shown: false };
  return arc;
}

function showArc(on) {
  if (!on && (!arc || !arc.shown)) return;
  const a = arcObj();
  if (on === a.shown) return;
  a.shown = on;
  if (on) {
    G.scene.add(a.dots);
    G.scene.add(a.ring);
  } else {
    G.scene.remove(a.dots);
    G.scene.remove(a.ring);
  }
}

function gravityY() {
  const w = G.physics && G.physics.world;
  const g = w && w.gravity ? w.gravity.y : -14.7;
  return Number.isFinite(g) && g < -0.1 ? g : -14.7;
}

/** throw velocity for the current camera direction + charge → out (Vector3) */
function throwVelocity(player, speed, out) {
  if (G.cameraRig && G.cameraRig.getForward) G.cameraRig.getForward(out);
  else out.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  const h = Math.hypot(out.x, out.z) || 1;
  // keep the camera's heading, aim a little above the crosshair (an arc, not a laser)
  const pitch = Math.max(-0.35, Math.min(1.0, Math.atan2(out.y, h) + 0.32));
  out.set((out.x / h) * Math.cos(pitch), Math.sin(pitch), (out.z / h) * Math.cos(pitch)).multiplyScalar(speed);
  return out;
}

function chargeSpeed() {
  const k = Math.max(0, Math.min(1, (chargeT - 0.05) / CHARGE_SEC));
  return THROW_MIN + (THROW_MAX - THROW_MIN) * k * (2 - k);
}

function carryOrigin(player, out) {
  const sc = player.scale || 1;
  const fx = Math.sin(player.yaw);
  const fz = Math.cos(player.yaw);
  const e = player.carrying;
  const r = e && e.radius > 0 ? Math.min(0.6, e.radius) : 0.25;
  out.set(player.pos.x + fx * (0.42 + r) * sc, player.pos.y + 1.12 * sc, player.pos.z + fz * (0.42 + r) * sc);
  return out;
}

function updateArc(player) {
  const a = arcObj();
  carryOrigin(player, _v2);
  throwVelocity(player, chargeSpeed(), _v);
  const g = gravityY();
  const world = G.world;
  let x = _v2.x;
  let y = _v2.y;
  let z = _v2.z;
  let n = 0;
  let landed = false;
  const step = 0.025;
  _pv.set(x, y, z);
  for (let i = 0; i < ARC_N && !landed; i++) {
    const nx = x + _v.x * step;
    const nz = z + _v.z * step;
    _v.y += g * step;
    let ny = y + _v.y * step;
    const gy = world && world.heightAt ? world.heightAt(nx, nz) : -Infinity;
    if (Number.isFinite(gy) && ny <= gy + 0.03) {
      ny = gy + 0.03;
      landed = true;
    }
    x = nx;
    y = ny;
    z = nz;
    if (i % 3 === 2 && n < ARC_DOTS) {
      // walls / roofs / cars along the last segment end the arc
      if (!landed) {
        _v3.set(x - _pv.x, y - _pv.y, z - _pv.z);
        const len = _v3.length();
        if (len > 1e-4) {
          _v3.multiplyScalar(1 / len);
          arcCast.groups = G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC | G.physics.GROUPS.VEHICLE | G.physics.GROUPS.PROP;
          arcCast.excludeBody = PS.carryBody || player.body;
          const hit = G.physics.raycast(_pv, _v3, len, arcCast);
          if (hit) {
            x = hit.point.x;
            y = hit.point.y + 0.03;
            z = hit.point.z;
            landed = true;
          }
        }
      }
      _pv.set(x, y, z);
      _m4.makeTranslation(x, y, z);
      a.dots.setMatrixAt(n++, _m4);
    }
  }
  a.dots.count = n;
  a.dots.instanceMatrix.needsUpdate = true;
  a.ring.visible = landed;
  if (landed) a.ring.position.set(x, y + 0.01, z);
}

/** suspend tokens → nesting count (G.interaction.suspend / resume) */
const holds = new Map();
let baseEnabled = true;

export const interaction = registerSystem({
  name: 'interaction',
  order: 66,

  /**
   * true while prompts and taps work: the base switch (assignable: `enabled = false` for a
   * cutscene, restore the saved value after) AND no outstanding suspend() token.
   */
  get enabled() {
    return baseEnabled && holds.size === 0;
  },
  set enabled(v) {
    baseEnabled = !!v;
  },

  /**
   * suspend(token = 'default') — reentrant pause of prompts and taps: every suspend(token) needs
   * one resume(token); different owners use different tokens and never undo each other.
   * @returns {number} nesting count of that token
   */
  suspend(token) {
    const k = token === undefined || token === null ? 'default' : token;
    const n = (holds.get(k) || 0) + 1;
    holds.set(k, n);
    this.holdProgress = 0;
    return n;
  },

  /**
   * resume(token = 'default') — ends one suspend(token). Unknown tokens are ignored.
   * @returns {boolean} true when interaction is active again
   */
  resume(token) {
    const k = token === undefined || token === null ? 'default' : token;
    const n = holds.get(k) || 0;
    if (n <= 1) holds.delete(k);
    else holds.set(k, n - 1);
    return this.enabled;
  },

  /** tokens currently suspending interaction (copy) */
  get suspendedBy() {
    return Array.from(holds.keys());
  },
  /** best interaction right now: {id, label, icon, ...} or null */
  current: null,
  /** the entity `current` belongs to */
  target: null,
  /** default reach in meters (from the entity's bounding sphere) */
  range: DEFAULT_RANGE,
  /** 0..1 while a `hold` interaction is being held (HUD may draw it too) */
  holdProgress: 0,
  /** 0..1 throw charge while the attack button is held with something carried */
  charge: 0,

  /** refresh() — re-evaluates the nearby interactions immediately. */
  refresh() {
    scanTimer = 0;
    shownKey = null;
    // an explicit refresh re-ranks from scratch (no hysteresis bonus)
    this.current = null;
    this.target = null;
    this._scan();
  },

  /** trigger() → true when the current interaction ran. */
  trigger() {
    if (!this.current || !G.player) return false;
    return run(this.target, this.current, G.player);
  },

  /** list(entity) → the entity's interactions for the player (own + built-in), or [] */
  list(entity) {
    const player = G.player;
    if (!entity || !player) return [];
    return interactionsOf(entity, player) || [];
  },

  /**
   * menu(entity) → true when a wheel / list of the entity's interactions was opened
   * (G.ui.wheel when the UI provides one, else G.ui.listPanel).
   */
  menu(entity) {
    const player = G.player;
    if (!entity || !player || !G.ui) return false;
    const list = interactionsOf(entity, player);
    if (!list || list.length === 0) return false;
    const title = entity.displayName || entity.label || (typeof entity.name === 'string' ? entity.name : '') || '';
    if (typeof G.ui.wheel === 'function' && list.length <= 8) {
      try {
        G.ui.wheel({
          title,
          items: list.map((it) => ({ id: it.id, label: it.label, icon: it.icon || 'interact', disabled: it.enabled === false })),
          onSelect: (id) => {
            const key = id && typeof id === 'object' ? id.id : id;
            for (let i = 0; i < list.length; i++) if (list[i].id === key) run(entity, list[i], player);
          },
        });
        return true;
      } catch (err) {
        reportError(err, 'interaction', 'wheel');
      }
    }
    if (!G.ui.listPanel) return false;
    G.ui.listPanel({
      title,
      closeOnSelect: true,
      items: list.map((it) => ({ label: it.label, icon: it.icon || 'interact', disabled: it.enabled === false, action: () => run(entity, it, player) })),
    });
    return true;
  },

  /** carry(entity) → true when the player picked the entity up (light carryables only). */
  carry(entity) {
    const player = G.player;
    if (!player || !entity || player.carrying || player.state !== 'foot' || entity.alive === false) return false;
    if (massOf(entity) > HEAVY_KG * (player.scale || 1) ** 3 && !(player.abilities && player.abilities.superStrength)) return false;
    player.carrying = entity;
    const b = bodyOf(entity);
    PS.carryBody = b;
    carriedType = -1;
    if (b) {
      try {
        carriedType = b.bodyType();
        b.setBodyType(G.physics.RAPIER.RigidBodyType.KinematicPositionBased, true);
      } catch (err) {
        reportError(err, 'interaction', 'carry.bodyType');
      }
    }
    carryYaw.v = 0;
    charging = false;
    chargeT = 0;
    try {
      if (typeof entity.onCarry === 'function') entity.onCarry(player);
    } catch (err) {
      reportError(err, 'interaction', 'onCarry');
    }
    if (player.character) player.character.playOneShot('pickUp', { duration: 0.45 });
    if (G.audio) G.audio.play('pickup', { pos: player.pos, volume: 0.5 });
    scanTimer = 0;
    shownKey = null;
    return true;
  },

  /** release the carried body back to the simulation (internal) */
  _release(e, vel) {
    const player = G.player;
    if (player) player.carrying = null;
    PS.carryBody = null;
    charging = false;
    chargeT = 0;
    this.charge = 0;
    showArc(false);
    const b = bodyOf(e);
    if (b) {
      try {
        b.setBodyType(carriedType >= 0 ? carriedType : G.physics.RAPIER.RigidBodyType.Dynamic, true);
        b.setLinvel(vel || _zero, true);
        if (vel) {
          _t.x = vel.z * 0.4;
          _t.y = 1.5;
          _t.z = -vel.x * 0.4;
          b.setAngvel(_t, true);
        } else b.setAngvel(_zero, true);
      } catch (err) {
        reportError(err, 'interaction', 'release');
      }
    }
    carriedType = -1;
    scanTimer = 0;
    shownKey = null;
  },

  /** drop() — puts the carried entity down in front of the player. */
  drop() {
    const player = G.player;
    const e = player && player.carrying;
    if (!e) return false;
    this._release(e, null);
    if (typeof e.onDrop === 'function') {
      try {
        e.onDrop(player);
      } catch (err) {
        reportError(err, 'interaction', 'onDrop');
      }
    }
    return true;
  },

  /**
   * throwCarried(speed=13) — throws the carried entity along the camera direction (a lifted arc),
   * inheriting the player's velocity. The entity gets `thrownBy` / `thrownAt` (combat damage).
   */
  throwCarried(speed = 13) {
    const player = G.player;
    const e = player && player.carrying;
    if (!e) return false;
    const yaw = G.cameraRig && Number.isFinite(G.cameraRig.yaw) ? G.cameraRig.yaw : player.yaw;
    player.yaw = yaw;
    throwVelocity(player, speed, _v);
    _v.x += player.velocity.x * 0.8;
    _v.z += player.velocity.z * 0.8;
    // start from in front of the chest, clear of the capsule
    const b = bodyOf(e);
    carryOrigin(player, _v2);
    if (b) {
      _t.x = _v2.x;
      _t.y = _v2.y;
      _t.z = _v2.z;
      b.setTranslation(_t, true);
    }
    this._release(e, _v);
    e.thrownBy = player;
    e.thrownAt = G.time.now;
    try {
      if (typeof e.onThrow === 'function') e.onThrow(player, _v);
    } catch (err) {
      reportError(err, 'interaction', 'onThrow');
    }
    if (player.character) player.character.playOneShot('throw', { duration: 0.5 });
    if (G.audio) G.audio.play('throw', { pos: player.pos, volume: 0.6 });
    stimulus.pos = player.pos;
    stimulus.source = player;
    stimulus.intensity = Math.min(1, 0.25 + speed / 40);
    G.events.emit('stimulus', stimulus);
    interactionEvent.entity = e;
    interactionEvent.id = 'throw';
    G.events.emit('interaction', interactionEvent);
    return true;
  },

  /** shove(entity) — pushes a heavy object away from the player (built-in 「押す」). */
  shove(entity) {
    const player = G.player;
    const b = bodyOf(entity);
    if (!player || !b) return false;
    _v.set(entity.pos.x - player.pos.x, 0, entity.pos.z - player.pos.z);
    if (_v.lengthSq() < 1e-4) _v.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
    _v.normalize();
    player.yaw = Math.atan2(_v.x, _v.z);
    const m = Math.min(massOf(entity), 900);
    const k = m * 2.6 * (player.abilities && player.abilities.superStrength ? 4 : 1);
    _t.x = _v.x * k;
    _t.y = m * 0.4;
    _t.z = _v.z * k;
    b.applyImpulse(_t, true);
    if (player.character) player.character.playOneShot('punch', { duration: 0.45 });
    if (G.audio) G.audio.play('impact_soft', { pos: entity.pos, volume: 0.6 });
    return true;
  },

  /** sit(entity) → true when the player sat down on the entity (built-in 「座る」). */
  sit(entity) {
    const player = G.player;
    if (!player || !entity || player.state !== 'foot') return false;
    let seat = null;
    try {
      if (typeof entity.getSeat === 'function') seat = entity.getSeat(player);
    } catch (err) {
      reportError(err, 'interaction', 'getSeat');
    }
    if (!seat && Array.isArray(entity.seats) && entity.seats.length) {
      let bd = Infinity;
      for (let i = 0; i < entity.seats.length; i++) {
        const s = entity.seats[i];
        if (!s || !s.pos) continue;
        const d = (s.pos.x - player.pos.x) ** 2 + (s.pos.z - player.pos.z) ** 2;
        if (d < bd) {
          bd = d;
          seat = s;
        }
      }
    }
    if (!seat) {
      // generic: sit facing away from the entity's centre
      const yaw = Math.atan2(player.pos.x - entity.pos.x, player.pos.z - entity.pos.z);
      seat = { pos: player.pos.clone(), yaw };
    }
    const ok = player.sit({ pos: seat.pos, yaw: Number.isFinite(seat.yaw) ? seat.yaw : player.yaw, entity, seat: seat.pose || 'sit' });
    if (ok && typeof entity.onSit === 'function') {
      try {
        entity.onSit(player);
      } catch (err) {
        reportError(err, 'interaction', 'onSit');
      }
    }
    return ok;
  },

  _scan() {
    const player = G.player;
    let best = null;
    let bestEntity = null;
    let bestScore = -Infinity;
    if (!player) return;
    const st = player.state;
    const active = this.enabled && (st === 'foot' || st === 'swim') && player.controlEnabled && !player.carrying && G.input.context !== 'menu';
    const sc = player.scale || 1;
    const prevItem = this.current;
    const prevEntity = this.target;
    const now = G.time.now;
    const fx = Math.sin(player.yaw);
    const fz = Math.cos(player.yaw);
    const IN = G.interiors;
    const room = active && IN && IN.current && typeof IN.at === 'function' ? IN.current : null;
    const noJack = active && typeof player.jackBlocked === 'function' && player.jackBlocked();
    // markers / pickups work in vehicles as well
    const queryR = (active ? 7 : 4) * Math.max(1, sc) + (player.vehicle ? 6 : 0);
    G.entities.query(player.vehicle ? player.vehicle.pos : player.pos, queryR, hasInteractions, _near);
    for (let i = 0; i < _near.length; i++) {
      const e = _near[i];
      if (e === player || e === player.vehicle) continue;
      const dist = Math.max(0, Math.sqrt(e.pos.distanceToSquared(player.pos)) - (e.radius || 0));
      if (e.type === 'pickup' && typeof e.collect === 'function') {
        if (e.autoCollect !== false && player.alive && st !== 'dead') {
          const r = e.pickupRadius > 0 ? e.pickupRadius : 0.9 * sc + (player.vehicle ? 1.5 : 0);
          if (dist <= r) {
            try {
              e.collect(player);
            } catch (err) {
              reportError(err, 'interaction', 'collect');
            }
          }
        }
        if (typeof e.getInteractions !== 'function') continue;
      }
      if (e.type === 'marker') this._marker(e, player);
      if (!active) continue;
      // indoors: a car parked against the shop front is behind the wall — it never outranks the
      // counter (vehicles inside the same interior, e.g. a showroom, still count)
      if (room && e.type === 'vehicle' && G.interiors.at(e.pos) !== room) continue;
      const list = interactionsOf(e, player);
      if (!list) continue;
      // facing: things in front win over things behind
      const dx = e.pos.x - player.pos.x;
      const dz = e.pos.z - player.pos.z;
      const dl = Math.hypot(dx, dz);
      const facing = dl > 0.05 ? (dx * fx + dz * fz) / dl : 1;
      for (let k = 0; k < list.length; k++) {
        const it = list[k];
        if (noJack && (it.id === 'jack' || it.id === 'passenger')) continue;
        if (dist > (it.range > 0 ? it.range : this.range) * sc) continue;
        let score = (it.priority || 0) * 10 - dist * 1.2 + facing * 1.2 - (it.enabled === false ? 50 : 0);
        if (e === tapped && now < tappedUntil) score += 100;
        if (e === prevEntity && prevItem && it.id === prevItem.id) score += HYSTERESIS;
        if (score > bestScore) {
          bestScore = score;
          best = it;
          bestEntity = e;
        }
      }
    }
    _near.length = 0;
    // markers the player left (or that disappeared)
    for (let i = markersInside.length - 1; i >= 0; i--) {
      const m = markersInside[i];
      if (m._mgSeen !== now || m.alive === false) {
        markersInside.splice(i, 1);
        m._mgInside = false;
        if (typeof m.onExit === 'function') {
          try {
            m.onExit(player);
          } catch (err) {
            reportError(err, 'interaction', 'marker.onExit');
          }
        }
      }
    }
    this.current = best;
    this.target = bestEntity;
    // prompt / interact button
    let key;
    if (player.carrying) key = 'carry';
    else if (st === 'sit') key = 'sit';
    else key = best ? (bestEntity.id || 0) + ':' + best.id + ':' + best.label + ':' + (best.enabled === false ? 0 : 1) : '';
    // nothing to offer but somebody left the pill on (e.g. a dismount that forced it visible):
    // clear it again — the interact pill belongs to this module
    if (key === '' && shownKey === '' && G.input.getActionLabel && G.input.getActionLabel('interact')) shownKey = null;
    if (key !== shownKey) {
      shownKey = key;
      if (key === 'carry') {
        G.input.setActionLabel('interact', carryLabel);
        if (G.ui) G.ui.prompt(null);
      } else if (key === 'sit') {
        G.input.setActionLabel('interact', standLabel);
        if (G.ui) G.ui.prompt(null);
      } else if (best) {
        labelOpts.label = best.label;
        labelOpts.icon = best.icon || 'interact';
        labelOpts.enabled = best.enabled !== false;
        G.input.setActionLabel('interact', labelOpts);
        promptOpts.icon = labelOpts.icon;
        promptOpts.progress = 0;
        if (G.ui) G.ui.prompt(best.hold > 0 ? best.label + '（長押し）' : best.label, promptOpts);
      } else {
        G.input.setActionLabel('interact', null);
        if (G.ui) G.ui.prompt(null);
      }
      carryMode = key === 'carry' || key === 'sit' ? key : '';
    }
    // attack button reads 投げる while carrying
    const wantThrow = !!player.carrying;
    if (wantThrow !== attackLabelSet) {
      attackLabelSet = wantThrow;
      G.input.setActionLabel('attack', wantThrow ? throwLabel : null);
    }
    // enter / exit button: on foot only while a vehicle is in reach; default layout otherwise
    // (hidden too while the interact button already offers 乗る for a vehicle — one button is enough)
    // The button acts on player.enterExitTarget (a free vehicle first): when that would carjack it
    // reads 奪う — never 乗る — and it is hidden when the pill already offers 奪う for that vehicle.
    let wantEnter = null;
    if (st === 'foot' && !player.vehicle) {
      const ev = player.carrying ? null : player.enterExitTarget ? player.enterExitTarget() : player.nearestVehicle ? player.nearestVehicle() : null;
      const jack = !!ev && (player.wouldJack ? player.wouldJack(ev) : !!(ev.driver && ev.driver !== player));
      if (!ev || (best && bestEntity && bestEntity.type === 'vehicle' && (best.id === 'enter' || (best.id === 'jack' && bestEntity === ev)))) wantEnter = false;
      else wantEnter = jack ? 'jack' : true;
    } else if (st !== 'vehicle') wantEnter = false;
    if (wantEnter !== enterShown) {
      // leaving the 奪う label: back to the layout default (乗る) before applying visibility
      if (enterShown === 'jack') G.input.setActionLabel('enterExit', null);
      enterShown = wantEnter;
      G.input.setActionLabel('enterExit', wantEnter === null ? null : wantEnter === 'jack' ? jackBtn : wantEnter ? enterOn : enterOff);
    }
  },

  _marker(m, player) {
    const r = m.triggerRadius > 0 ? m.triggerRadius : m.radius > 0 ? m.radius : 1.5;
    const ref = player.vehicle ? player.vehicle.pos : player.pos;
    const d = Math.hypot(m.pos.x - ref.x, m.pos.z - ref.z);
    const dy = Math.abs(m.pos.y - ref.y);
    const inside = d <= r && dy < Math.max(4, r);
    if (inside) {
      m._mgSeen = G.time.now;
      if (!m._mgInside) {
        m._mgInside = true;
        markersInside.push(m);
        if (typeof m.onEnter === 'function') {
          try {
            m.onEnter(player);
          } catch (err) {
            reportError(err, 'interaction', 'marker.onEnter');
          }
        }
      }
    }
  },

  _onTap(hit) {
    const player = G.player;
    if (!this.enabled || !player || !hit || G.input.context === 'menu') return;
    const e = hit.entity;
    if (!e || e === player || e.alive === false) return;
    // lock-on selection while aiming
    if (player.aiming && (e.type === 'npc' || e.type === 'animal' || e.type === 'vehicle')) {
      if (player.setLockTarget) player.setLockTarget(e);
      if (G.audio) G.audio.play('ui_click', { volume: 0.4 });
      return;
    }
    tapped = e;
    tappedUntil = G.time.now + 3;
    scanTimer = 0;
    if (typeof e.onTap === 'function') {
      let consumed = false;
      try {
        consumed = e.onTap(hit) === true;
      } catch (err) {
        reportError(err, 'interaction', 'onTap');
      }
      if (consumed) return;
    }
    if (player.state !== 'foot' && player.state !== 'swim') return;
    const list = interactionsOf(e, player);
    if (!list || list.length === 0) return;
    const dist = Math.sqrt(e.pos.distanceToSquared(player.pos)) - (e.radius || 0);
    if (dist > TAP_RANGE * (player.scale || 1)) return;
    // noJack mission step: a tap on a car someone else drives only shows the step's hint
    if (e.type === 'vehicle' && player.wouldJack && player.wouldJack(e) && player.jackBlocked && player.jackBlocked()) {
      player.enterVehicle(e);
      return;
    }
    if (list.length === 1) run(e, list[0], player);
    else this.menu(e);
  },

  init() {
    G.events.on('tap:world', (hit) => this._onTap(hit));
    // tests: a scenario never leaves interaction suspended for the next one
    G.events.on('debug:resetState', () => {
      holds.clear();
      baseEnabled = true;
    });
    // a state / control-set change (enter / exit a vehicle, ride, swim) re-sends the true prompt
    // state on the next scan, so no stale 乗る / 奪う pill survives into the vehicle layout
    G.events.on('player:state', () => {
      scanTimer = 0;
      shownKey = null;
    });
    G.events.on('input:context', () => {
      scanTimer = 0;
      shownKey = null;
    });
    G.events.on('game:new', () => {
      tapped = null;
      markersInside.length = 0;
    });
  },

  fixedUpdate(dt) {
    // carried entity rides in front of the player's chest
    const player = G.player;
    const e = player && player.carrying;
    if (!e) {
      if (charging) {
        charging = false;
        showArc(false);
      }
      return;
    }
    if (e.alive === false || player.state !== 'foot' || (bodyOf(e) === null && e.body)) {
      this.drop();
      return;
    }
    carryOrigin(player, _v2);
    const b = bodyOf(e);
    if (b) {
      _t.x = _v2.x;
      _t.y = _v2.y;
      _t.z = _v2.z;
      b.setNextKinematicTranslation(_t);
      carryYaw.v = player.yaw;
      _q.setFromAxisAngle(_up, player.yaw);
      _qr.x = _q.x;
      _qr.y = _q.y;
      _qr.z = _q.z;
      _qr.w = _q.w;
      b.setNextKinematicRotation(_qr);
    } else e.pos.copy(_v2);
    if (!player.controlEnabled) return;
    const input = G.input;
    const atk = input.btn('attack');
    if (atk.pressed) {
      charging = true;
      chargeT = 0;
    }
    if (charging) {
      chargeT += dt;
      this.charge = Math.min(1, chargeT / CHARGE_SEC);
      // face where the throw goes
      if (G.cameraRig && Number.isFinite(G.cameraRig.yaw)) {
        let d = G.cameraRig.yaw - player.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        player.yaw += d * Math.min(1, dt * 12);
      }
      if (!atk.down) {
        charging = false;
        this.throwCarried(chargeSpeed());
        return;
      }
    }
    if (input.btn('interact').pressed && !charging) this.drop();
  },

  update(dt) {
    scanTimer -= dt;
    if (scanTimer <= 0) {
      scanTimer = SCAN_SEC;
      this._scan();
    }
    const player = G.player;
    // throw arc preview
    if (charging && player && player.carrying && chargeT > 0.12) {
      showArc(true);
      updateArc(player);
    } else showArc(false);
    const cur = this.current;
    const b = G.input.btn('interact');
    if (!cur || !player || player.carrying || carryMode) {
      if (this.holdProgress > 0) {
        this.holdProgress = 0;
        hideRing();
      }
      holdArmed = false;
      return;
    }
    const hold = cur.hold > 0 ? cur.hold : 0;
    if (hold === 0) {
      if (b.pressed) this.trigger();
      return;
    }
    // hold-to-confirm: the press must start while this interaction is shown
    if (b.pressed) {
      holdArmed = true;
      holdDone = false;
    }
    if (b.down && holdArmed && !holdDone) {
      this.holdProgress = Math.min(1, b.heldTime / hold);
      showRing(this.holdProgress);
      if (this.holdProgress >= 1) {
        holdDone = true;
        this.holdProgress = 0;
        hideRing();
        this.trigger();
      }
    } else {
      if (!b.down) {
        holdArmed = false;
        holdDone = false;
      }
      if (this.holdProgress > 0) {
        this.holdProgress = 0;
        hideRing();
      }
    }
  },
});

void carryYaw;
void _v2;

export default interaction;
