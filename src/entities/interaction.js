// MUGEN CITY — interaction system (G.interaction, ARCHITECTURE §12).
//
// FOUNDATION SLICE — owned by the `player` module later (keep the API).
// * A few times per second the entities near the player are asked for `getInteractions(player)`
//   → [{id, label (JP), icon, priority, hold (s), enabled, range, action(player)}]. The best one
//   (priority, then distance) is shown on the `interact` button + HUD prompt and runs when the
//   button is pressed (held for `hold` seconds when set). Emits `interaction {entity, id}`.
// * `tap:world` on an entity → `entity.onTap(hit)`; when that is missing or does not return
//   true, its single interaction runs, or a list of all its interactions opens.
// * Entities flagged `carryable` get a 「持つ」 interaction: carried in front of the player,
//   thrown with the attack button, dropped with interact.
// * The `enterExit` touch button is only shown on foot while a vehicle is within reach.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';

const SCAN_SEC = 0.12;
const DEFAULT_RANGE = 2.4;
const TAP_RANGE = 5;

const _near = [];
const _v = new THREE.Vector3();
const _t = { x: 0, y: 0, z: 0 };
const _zero = { x: 0, y: 0, z: 0 };
const stimulus = { kind: 'throw', pos: null, radius: 12, intensity: 0.4, source: null };
let scanTimer = 0;
let shownKey = '';
let enterShown = null;
let holdDone = false;
let tapped = null;
let tappedUntil = 0;

function hasInteractions(e) {
  return (typeof e.getInteractions === 'function' || e.carryable === true) && e.alive !== false;
}

function carryInteraction(entity) {
  let it = entity._carryInteraction;
  if (!it) {
    it = entity._carryInteraction = [
      {
        id: 'carry',
        label: '持つ',
        icon: 'interact',
        priority: 1,
        action() {
          interaction.carry(entity);
        },
      },
    ];
  }
  return it;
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
  if ((!list || list.length === 0) && entity.carryable === true && player.carrying !== entity) list = carryInteraction(entity);
  return list || null;
}

function run(entity, it, player) {
  if (!it || it.enabled === false) {
    if (G.audio) G.audio.play('ui_error');
    return false;
  }
  try {
    if (typeof it.action === 'function') it.action(player);
  } catch (err) {
    reportError(err, 'interaction', 'action:' + it.id);
  }
  G.events.emit('interaction', { entity, id: it.id });
  scanTimer = 0;
  return true;
}

export const interaction = registerSystem({
  name: 'interaction',
  order: 66,

  /** false disables prompts and taps (cutscenes) */
  enabled: true,
  /** best interaction right now: {id, label, icon, ...} or null */
  current: null,
  /** the entity `current` belongs to */
  target: null,
  /** default reach in meters (from the entity's bounding sphere) */
  range: DEFAULT_RANGE,

  /** refresh() — re-evaluates the nearby interactions immediately. */
  refresh() {
    scanTimer = 0;
    this._scan();
  },

  /** trigger() → true when the current interaction ran. */
  trigger() {
    if (!this.current || !G.player) return false;
    return run(this.target, this.current, G.player);
  },

  /** menu(entity) → true when a list of the entity's interactions was opened. */
  menu(entity) {
    const player = G.player;
    if (!entity || !player || !G.ui) return false;
    const list = interactionsOf(entity, player);
    if (!list || list.length === 0) return false;
    G.ui.listPanel({
      title: entity.name || '',
      closeOnSelect: true,
      items: list.map((it) => ({ label: it.label, icon: it.icon || 'interact', disabled: it.enabled === false, action: () => run(entity, it, player) })),
    });
    return true;
  },

  /** carry(entity) → true when the player picked the entity up. */
  carry(entity) {
    const player = G.player;
    if (!player || !entity || player.carrying || player.state !== 'foot') return false;
    player.carrying = entity;
    if (typeof entity.onCarry === 'function') entity.onCarry(player);
    if (player.character) player.character.setState('carry');
    return true;
  },

  /** drop() — puts the carried entity down. */
  drop() {
    const player = G.player;
    const e = player && player.carrying;
    if (!e) return false;
    player.carrying = null;
    if (e.body && e.body.isValid && e.body.isValid()) e.body.setLinvel(_zero, true);
    scanTimer = 0;
    return true;
  },

  /** throwCarried(speed=13) — throws the carried entity along the camera direction. */
  throwCarried(speed = 13) {
    const player = G.player;
    const e = player && player.carrying;
    if (!e) return false;
    player.carrying = null;
    if (G.cameraRig) G.cameraRig.getForward(_v);
    else _v.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
    _v.y = Math.max(_v.y, 0) + 0.3;
    _v.normalize().multiplyScalar(speed);
    if (e.body && e.body.isValid && e.body.isValid()) e.body.setLinvel(_v, true);
    if (typeof e.onThrow === 'function') e.onThrow(player, _v);
    if (player.character) player.character.playOneShot('throw');
    stimulus.pos = player.pos;
    stimulus.source = player;
    G.events.emit('stimulus', stimulus);
    scanTimer = 0;
    return true;
  },

  _scan() {
    const player = G.player;
    let best = null;
    let bestEntity = null;
    let bestScore = -Infinity;
    const active = this.enabled && player && (player.state === 'foot' || player.state === 'swim') && player.controlEnabled && G.input.context !== 'menu';
    if (active) {
      G.entities.query(player.pos, 6, hasInteractions, _near);
      const now = G.time.now;
      for (let i = 0; i < _near.length; i++) {
        const e = _near[i];
        if (e === player) continue;
        const list = interactionsOf(e, player);
        if (!list) continue;
        const dist = Math.max(0, Math.sqrt(e.pos.distanceToSquared(player.pos)) - (e.radius || 0));
        for (let k = 0; k < list.length; k++) {
          const it = list[k];
          if (dist > (it.range > 0 ? it.range : this.range)) continue;
          let score = (it.priority || 0) * 10 - dist - (it.enabled === false ? 50 : 0);
          if (e === tapped && now < tappedUntil) score += 100;
          if (score > bestScore) {
            bestScore = score;
            best = it;
            bestEntity = e;
          }
        }
      }
      _near.length = 0;
    }
    this.current = best;
    this.target = bestEntity;
    const key = best ? (bestEntity.id || 0) + ':' + best.id + ':' + best.label + ':' + (best.enabled === false ? 0 : 1) : '';
    if (key !== shownKey) {
      shownKey = key;
      if (best) {
        G.input.setActionLabel('interact', { label: best.label, icon: best.icon || 'interact', visible: true, enabled: best.enabled !== false });
        if (G.ui) G.ui.prompt(best.label, { icon: best.icon || 'interact' });
      } else {
        G.input.setActionLabel('interact', null);
        if (G.ui) G.ui.prompt(null);
      }
    }
    // enter / exit button: on foot only while a vehicle is in reach; default layout otherwise
    let wantEnter = null;
    // (hidden too while the interact button already offers 乗る for a vehicle — one button is enough)
    if (player && player.state === 'foot' && !player.vehicle) {
      wantEnter = !!(player.nearestVehicle && player.nearestVehicle()) && !(best && best.id === 'enter' && bestEntity.type === 'vehicle');
    }
    else if (player && player.state !== 'vehicle') wantEnter = false;
    if (wantEnter !== enterShown) {
      enterShown = wantEnter;
      G.input.setActionLabel('enterExit', wantEnter === null ? null : { visible: wantEnter });
    }
  },

  _onTap(hit) {
    const player = G.player;
    if (!this.enabled || !player || !hit || G.input.context === 'menu') return;
    const e = hit.entity;
    if (!e || e === player || e.alive === false) return;
    tapped = e;
    tappedUntil = G.time.now + 3;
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
    if (dist > TAP_RANGE) return;
    if (list.length === 1) run(e, list[0], player);
    else this.menu(e);
  },

  init() {
    G.events.on('tap:world', (hit) => this._onTap(hit));
    G.events.on('player:state', () => {
      scanTimer = 0;
    });
  },

  fixedUpdate() {
    // carried entity rides in front of the player's chest
    const player = G.player;
    const e = player && player.carrying;
    if (!e) return;
    if (e.alive === false || player.state !== 'foot') {
      this.drop();
      return;
    }
    const x = player.pos.x + Math.sin(player.yaw) * 0.75;
    const y = player.pos.y + 1.15;
    const z = player.pos.z + Math.cos(player.yaw) * 0.75;
    if (e.body && e.body.isValid && e.body.isValid()) {
      _t.x = x;
      _t.y = y;
      _t.z = z;
      e.body.setTranslation(_t, true);
      e.body.setLinvel(_zero, true);
      e.body.setAngvel(_zero, true);
    } else e.pos.set(x, y, z);
    const input = G.input;
    if (input.btn('attack').pressed) this.throwCarried();
    else if (input.btn('interact').pressed) this.drop();
  },

  update(dt) {
    scanTimer -= dt;
    if (scanTimer <= 0) {
      scanTimer = SCAN_SEC;
      this._scan();
    }
    const cur = this.current;
    const player = G.player;
    if (!cur || !player || player.carrying) return;
    const b = G.input.btn('interact');
    const hold = cur.hold > 0 ? cur.hold : 0;
    if (hold === 0) {
      if (b.pressed) this.trigger();
    } else if (b.down) {
      if (!holdDone && b.heldTime >= hold) {
        holdDone = true;
        this.trigger();
      }
    } else holdDone = false;
  },
});

export default interaction;
