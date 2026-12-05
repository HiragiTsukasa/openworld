// MUGEN CITY — sandbox / creative tools (G.sandbox, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `sandbox` module (keep the API). Spawning and cheats
// work through the public APIs of the other systems; the phone app 「クリエイト」 exposes them.
//
//   G.sandbox.spawn(kind, id, opts) → entity | value | null
//       kind: 'vehicle' | 'npc' | 'animal' | 'weapon' | 'item' | 'money' | 'explosion' | 'fire'
//       opts: {pos, yaw, distance (m in front of the player), ...passed on}
//   G.sandbox.setCheat(name, on) → bool (false for unknown names), G.sandbox.cheats {name: bool}
//   G.sandbox.cheatNames, G.sandbox.spawned (entities created through spawn), G.sandbox.clear()
// Cheats: invincible, infiniteStamina, infiniteAmmo, noWanted, superJump, superSpeed,
// explosivePunch, noFallDamage, lowGravity, slowMotion. Other systems read `G.sandbox.cheats.<name>`.

import { G, registerSystem } from '../core/game.js';
import { VEHICLE_DEFS, VEHICLE_IDS } from '../entities/vehicles/defs.js';
import { el, icon, onTap } from '../ui/theme.js';

const CHEATS = {
  invincible: '無敵',
  infiniteStamina: 'スタミナ無限',
  infiniteAmmo: '弾薬無限',
  noWanted: '手配なし',
  superJump: 'スーパージャンプ',
  superSpeed: 'スーパースピード',
  explosivePunch: '爆裂パンチ',
  noFallDamage: '落下ダメージなし',
  lowGravity: '低重力',
  slowMotion: 'スローモーション',
};
const ABILITIES = ['infiniteStamina', 'superJump', 'superSpeed', 'explosivePunch', 'noFallDamage'];
const CLASS_LABEL = { car: '乗用車', truck: 'トラック', bus: 'バス', bike: 'バイク', bicycle: '自転車', boat: 'ボート', heli: 'ヘリ', plane: '飛行機', tank: '軍用', special: '特殊' };

const cheats = {};
/** release function of the slowMotion cheat's G.time.pushScale request */
let slowRelease = null;
for (const k in CHEATS) cheats[k] = false;
const spawned = [];
const place = { x: 0, y: undefined, z: 0 };

function inFront(opts, extra) {
  const o = opts || {};
  if (o.pos) return o.pos;
  const p = G.player;
  const dist = (o.distance > 0 ? o.distance : 6) + (extra || 0);
  const yaw = p ? p.yaw : 0;
  place.x = (p ? p.pos.x : 0) + Math.sin(yaw) * dist;
  place.z = (p ? p.pos.z : 0) + Math.cos(yaw) * dist;
  place.y = undefined;
  return place;
}

function row(label, sub, ic, fn) {
  const r = el('div', { class: 'mg-row' });
  r.appendChild(el('div', { class: 'mg-row-icon', html: icon(ic, 22) }));
  const main = el('div', { class: 'mg-row-main' });
  main.appendChild(el('div', { class: 'mg-row-label', text: label }));
  if (sub) main.appendChild(el('div', { class: 'mg-row-sub', text: sub }));
  r.appendChild(main);
  return onTap(r, fn);
}

export const sandbox = registerSystem({
  name: 'sandbox',
  order: 88,
  stub: true,

  /** active cheats: name → boolean */
  cheats,
  cheatNames: Object.keys(CHEATS),
  cheatLabels: CHEATS,
  /** entities created through spawn() */
  spawned,

  /** spawn(kind, id, opts) → the spawned entity (or the new count / balance), null on failure. */
  spawn(kind, id, opts) {
    const o = opts || {};
    const p = G.player;
    let e = null;
    switch (kind) {
      case 'vehicle': {
        if (!G.vehicles) return null;
        const def = VEHICLE_DEFS[id] || VEHICLE_DEFS.sedan;
        const yaw = o.yaw !== undefined ? o.yaw : p ? p.yaw + Math.PI / 2 : 0;
        e = G.vehicles.spawn(def.id, Object.assign({}, o, { pos: inFront(o, def.dims.width / 2 + 1), yaw }));
        break;
      }
      case 'npc':
        if (!G.npcs) return null;
        e = G.npcs.spawn(Object.assign({ preset: id, yaw: p ? p.yaw + Math.PI : 0 }, o, { pos: inFront(o, 0) }));
        break;
      case 'animal':
        if (!G.animals) return null;
        e = G.animals.spawn(id, Object.assign({}, o, { pos: inFront(o, 0) }));
        break;
      case 'weapon':
      case 'item':
        return G.inventory ? G.inventory.give(id, o.n > 0 ? o.n : 1) : null;
      case 'money':
        return G.economy ? G.economy.add(Number(id) || o.n || 10000, 'sandbox') : null;
      case 'explosion': {
        const at = inFront(o, 6);
        const pos = { x: at.x, y: Number.isFinite(at.y) ? at.y : p ? p.pos.y + 0.5 : 0.5, z: at.z };
        return G.combat ? G.combat.explode(pos, Object.assign({ radius: 6, damage: 100, instigator: p || null }, o)) : null;
      }
      case 'fire': {
        const at = inFront(o, 2);
        return G.fire ? G.fire.ignite({ x: at.x, y: Number.isFinite(at.y) ? at.y : p ? p.pos.y : 0, z: at.z }, o) : null;
      }
      default:
        return null;
    }
    if (e) {
      spawned.push(e);
      if (spawned.length > 64) spawned.shift();
    }
    return e;
  },

  /** setCheat(name, on) → true when the cheat exists (and is now `on`). */
  setCheat(name, on) {
    if (!(name in cheats)) return false;
    const v = !!on;
    cheats[name] = v;
    const p = G.player;
    if (name === 'invincible' && p) p.setInvincible(v);
    else if (ABILITIES.indexOf(name) >= 0 && p && p.abilities) p.abilities[name] = v;
    else if (name === 'noWanted' && v && G.police) G.police.clear();
    else if (name === 'lowGravity' && G.physics) G.physics.setGravityScale(v ? 0.3 : 1);
    else if (name === 'slowMotion') {
      if (slowRelease) slowRelease();
      slowRelease = v ? G.time.pushScale(0.4) : null;
    }
    G.events.emit('cheat:change', { name, on: v });
    return true;
  },

  /** clear() — despawns everything created through spawn(). */
  clear() {
    for (let i = spawned.length - 1; i >= 0; i--) {
      const e = spawned[i];
      if (e.type === 'vehicle' && G.vehicles) G.vehicles.despawn(e);
      else if (e.type === 'npc' && G.npcs) G.npcs.despawn(e);
      else if (e.type === 'animal' && G.animals) G.animals.despawn(e);
    }
    spawned.length = 0;
  },

  _vehicleMenu() {
    const tabs = [];
    const byClass = {};
    for (const id of VEHICLE_IDS) {
      const d = VEHICLE_DEFS[id];
      (byClass[d.class] = byClass[d.class] || []).push({
        label: d.name,
        sub: Math.round(d.maxSpeed * 3.6) + ' km/h・' + d.seats.length + '人乗り',
        icon: d.class === 'boat' ? 'boat' : d.class === 'heli' ? 'heli' : d.class === 'plane' ? 'plane' : d.class === 'bike' || d.class === 'bicycle' ? 'bike' : 'car',
        action: () => {
          const v = this.spawn('vehicle', id);
          if (v && G.ui) G.ui.notify(d.name + ' を出現させた', { type: 'good', icon: 'car' });
        },
      });
    }
    for (const c in CLASS_LABEL) if (byClass[c]) tabs.push({ label: CLASS_LABEL[c], items: byClass[c] });
    G.ui.listPanel({ title: '乗り物を出す', tabs, closeOnSelect: true });
  },

  _cheatMenu() {
    const items = () =>
      this.cheatNames.map((name) => ({
        label: CHEATS[name],
        sub: cheats[name] ? 'オン' : 'オフ',
        icon: cheats[name] ? 'check' : 'dot',
        action: () => {
          this.setCheat(name, !cheats[name]);
          handle.setItems(items());
        },
      }));
    const handle = G.ui.listPanel({ title: 'チート', items: items() });
  },

  init() {
    if (!G.ui || !G.ui.registerPhoneApp) return;
    G.ui.registerPhoneApp({
      id: 'creative',
      name: 'クリエイト',
      icon: 'plus',
      order: 60,
      render: (container) => {
        const listNode = el('div', { class: 'mg-list' });
        listNode.appendChild(row('乗り物を出す', '全' + VEHICLE_IDS.length + '種類', 'car', () => this._vehicleMenu()));
        listNode.appendChild(row('通行人を出す', '', 'person', () => {
          this.spawn('npc');
          G.ui.closePanel();
        }));
        listNode.appendChild(row('イヌを出す', '', 'person', () => {
          this.spawn('animal', 'dog');
          G.ui.closePanel();
        }));
        listNode.appendChild(row('武器一式', 'バット・ピストル・ショットガン・ライフル', 'weapon', () => {
          for (const w of ['bat', 'pistol', 'shotgun', 'rifle', 'rpg']) this.spawn('weapon', w);
          G.ui.notify('武器を手に入れた', { type: 'good', icon: 'weapon' });
        }));
        listNode.appendChild(row('お金 +¥100,000', '', 'yen', () => this.spawn('money', 100000)));
        listNode.appendChild(row('爆発', '目の前で起こす', 'fire', () => {
          G.ui.closePanel();
          this.spawn('explosion', null, { distance: 9 });
        }));
        listNode.appendChild(row('時間を進める', '+3時間', 'clock', () => G.time.setHour((G.time.hour + 3) % 24)));
        listNode.appendChild(row('チート', '', 'bolt', () => this._cheatMenu()));
        container.appendChild(listNode);
      },
    });
  },
});

export default sandbox;
