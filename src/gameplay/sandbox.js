// MUGEN CITY — sandbox / creative tools (G.sandbox, ARCHITECTURE §16; module `sandbox`).
//
//   G.sandbox.spawn(kind, id, opts) → entity | value | null
//       kind: 'vehicle' | 'npc' | 'animal' | 'flock' | 'prop' | 'piece' | 'structure' | 'weapon' |
//             'item' | 'pickup' | 'money' | 'explosion' | 'fire'
//       opts: {pos, yaw, distance (m in front of the player), mode ('friendly'|'hostile'|'follower'|'dancer'
//              for npc), color, n, ...passed on}. Caps per kind (`caps`); the oldest spawn is recycled.
//   G.sandbox.setCheat(name, on) → bool, G.sandbox.cheats {name: bool}, cheatNames, cheatLabels
//   G.sandbox.world.*   time / freeze / weather / gravity / speed / density / riot / wanted / waves
//   G.sandbox.teleport.*  poi / waypoint / lastVehicle / scenic
//   G.sandbox.chaos.start(id) / stop(id?) / active / ids
//   G.sandbox.build.{start(kind), stop(), place(kind, pos, yaw, scale), remove(piece), undo(), list, clear()}
//   G.sandbox.inspect(entity) / inspectMode / act(action, entity)
//   G.sandbox.used ("サンドボックス使用" save mark), markUsed(), spawned, clear(), clearAll() (全消去), budget()
//   G.sandbox.toys.*  placeable toys / ropes / tool logic (sbx_toys.js)
// Cheats stay on for the session (not saved); build pieces are saved per save slot (key `sandbox`).
// Events: `cheat:change {name, on}`, `sandbox:used`, `sandbox:spawn {kind, id, entity}`,
//         `sandbox:piece {piece, added}`, `sandbox:chaos {id, active}`, `sandbox:build {active}`.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { VEHICLE_DEFS, VEHICLE_IDS } from '../entities/vehicles/defs.js';
import './sbx_icons.js';
import { PIECES, PIECE_IDS } from './sbx_pieces.js';
import { pieces, placer } from './sbx_build.js';
import { chaos, aimPoint } from './sbx_chaos.js';
import { inspector } from './sbx_inspect.js';
import { registerCreativeApp, appTab, openCatalog, APP_TABS } from './sbx_app.js';
import { flyState } from './sbx_fly.js';
import { toys, TOY_DEFS, TOY_IDS } from './sbx_toys.js';

export const CHEATS = {
  invincible: { label: '無敵', sub: 'ダメージを受けない(乗り物も)', icon: 'shield', group: 'body' },
  infiniteAmmo: { label: '弾薬無限', sub: 'リロード不要', icon: 'w_rifle', group: 'combat' },
  infiniteStamina: { label: 'スタミナ無限', sub: 'ずっと走れる', icon: 'run', group: 'body' },
  infiniteOxygen: { label: '酸素無限', sub: '水中で息が続く', icon: 'bubbles', group: 'body' },
  superJump: { label: 'スーパージャンプ', sub: 'ビルも飛び越える', icon: 'jump', group: 'move' },
  superSpeed: { label: 'スーパースピード', sub: '2.4倍の速さで走る', icon: 'speed', group: 'move' },
  explosivePunch: { label: '爆裂パンチ', sub: '殴ると爆発', icon: 'punch', group: 'combat' },
  explosiveBullets: { label: '爆発弾', sub: '着弾点が爆発', icon: 'explosion', group: 'combat' },
  oneHitKill: { label: '一撃必殺', sub: 'どんな相手も一撃', icon: 'target', group: 'combat' },
  superStrength: { label: '怪力', sub: 'グラビティガンで何でも持ち上げる', icon: 'dumbbell', group: 'combat' },
  noFallDamage: { label: '落下ダメージなし', sub: '', icon: 'parachute', group: 'body' },
  noWanted: { label: '手配されない', sub: '警察が追ってこない', icon: 'police', group: 'law' },
  invisible: { label: '警察から透明', sub: '通報も無視される', icon: 'ghost', group: 'law' },
  flight: { label: '飛行', sub: 'ジャンプで上昇・しゃがみで下降', icon: 'wing', group: 'move' },
  noclip: { label: '壁抜け', sub: '飛行中に何でもすり抜ける', icon: 'ghost', group: 'move' },
  giant: { label: '巨大化', sub: '3倍の大きさ', icon: 'scale_up', group: 'size' },
  tiny: { label: '縮小', sub: '1/3の大きさ', icon: 'scale_down', group: 'size' },
  lowGravity: { label: '低重力', sub: '月面の重力', icon: 'moon', group: 'world' },
  slowMotion: { label: 'スローモーション', sub: '', icon: 'timer', group: 'world' },
};
const ABILITY = { infiniteStamina: 'infiniteStamina', infiniteOxygen: 'infiniteOxygen', superJump: 'superJump', superSpeed: 'superSpeed', explosivePunch: 'explosivePunch', noFallDamage: 'noFallDamage', superStrength: 'superStrength' };

export const NPC_PRESETS = [
  ['civilian_m', '通行人(男性)'], ['civilian_f', '通行人(女性)'], ['business_m', '会社員'], ['business_f', 'OL'],
  ['student_m', '男子学生'], ['student_f', '女子学生'], ['tourist', '観光客'], ['beachgoer', '海水浴客'],
  ['jogger', 'ジョガー'], ['worker', '作業員'], ['clerk', '店員'], ['chef', '料理人'], ['farmer', '農家'],
  ['biker', 'バイカー'], ['festival', '祭り客'], ['night', '夜遊び'], ['civilian_old', 'お年寄り'], ['civilian_rich', 'セレブ'],
  ['pilot', 'パイロット'], ['police', '警察官'], ['swat', '機動隊'], ['soldier', '兵士'], ['medic', '救急隊員'],
  ['firefighter', '消防士'], ['gang_a', 'ギャング(赤)'], ['gang_b', 'ギャング(青)'],
];
export const NPC_MODES = [
  ['friendly', '友好', 'heart'],
  ['hostile', '敵対', 'skull'],
  ['follower', '仲間', 'users'],
  ['dancer', 'ダンサー', 'dance'],
];
export const ANIMALS = [
  ['dog', 'イヌ'], ['cat', 'ネコ'], ['fox', 'キツネ'], ['tanuki', 'タヌキ'], ['deer', 'シカ'], ['boar', 'イノシシ'],
  ['rabbit', 'ウサギ'], ['monkey', 'サル'], ['cow', 'ウシ'], ['horse', 'ウマ'], ['sheep', 'ヒツジ'], ['chicken', 'ニワトリ'],
  ['pigeon', 'ハトの群れ'], ['seagull', 'カモメの群れ'], ['shark', 'サメ(水中)'],
];
export const PROP_KINDS = [
  'explosive_barrel', 'gas_canister', 'barrel', 'crate', 'pallet', 'cardboard', 'traffic_cone', 'barrier', 'construction_fence',
  'tire_stack', 'container', 'dumpster', 'vending_machine', 'bench', 'trash_bin', 'plastic_chair', 'beer_crate', 'hay_bale',
  'beach_ball', 'beach_umbrella', 'sunbed', 'bicycle', 'nobori', 'flag', 'stone_lantern', 'small_torii', 'scarecrow', 'a_board',
];
export const STRUCTURE_KINDS = [
  ['wood_fence', '木の柵'], ['crate_stack', '木箱の山'], ['pallet_stack', 'パレットの山'], ['cardboard_pile', '段ボールの山'],
  ['glass_panel', 'ガラス板'], ['shop_front', '店先'], ['scaffold', '足場'], ['shed', '物置'], ['kiosk', '売店'],
  ['billboard', '看板'], ['sign', '標識'], ['concrete_barrier', 'コンクリート壁'],
];
export const CLASS_LABEL = { car: '乗用車', truck: 'トラック', bus: 'バス', bike: 'バイク', bicycle: '自転車', boat: 'ボート', heli: 'ヘリ', plane: '飛行機', tank: '軍用', special: '特殊' };
export const CLASS_ICON = { car: 'car', truck: 'truck', bus: 'bus', bike: 'bike', bicycle: 'bike', boat: 'boat', heli: 'heli', plane: 'plane', tank: 'tank', special: 'ufo' };

const CAPS = { vehicle: 24, npc: 30, animal: 12, prop: 40, structure: 12, pickup: 24 };
/** everything the sandbox owns at once (spawns + toys ×3 + ropes); over it the oldest is recycled */
const GLOBAL_CAP = 120;
/** awake sandbox-owned physics bodies before the performance guard starts cleaning up */
const ACTIVE_BUDGET = 90;
export const GRAVITY_PRESETS = { normal: 1, moon: 0.17, zero: 0.03, heavy: 2.2 };
export const SPEED_PRESETS = { slow: 0.35, normal: 1, fast: 2 };
export const SCENIC_TYPES = ['viewpoint', 'lighthouse', 'observatory', 'ferris_wheel', 'pier', 'shrine', 'temple', 'onsen', 'dam', 'radio_tower', 'stadium', 'marina', 'stunt_jump'];

let guardT = 2;
let guardNote = -1e9;
const cheats = {};
for (const k in CHEATS) cheats[k] = false;
const spawned = [];
const place = new THREE.Vector3();
const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const castOpts = { groups: 0, excludeBody: null };

let slowRelease = null;
let lastBoom = 0;
let lastVehicle = null;
let streamT = 0;
let enforceT = 0;

/** world-tab state */
const W = {
  frozen: false,
  savedDayLength: 0,
  gravity: 'normal',
  speed: 'normal',
  waves: null, // null = automatic, else 0..1
  wantedLock: false,
  riot: false,
};

function inFront(o, extra) {
  if (o && o.pos) {
    place.set(o.pos.x, Number.isFinite(o.pos.y) ? o.pos.y : NaN, o.pos.z);
    return place;
  }
  const p = G.player;
  const dist = (o && o.distance > 0 ? o.distance : 6) + (extra || 0);
  const yaw = p ? p.yaw : 0;
  place.x = (p ? p.pos.x : 0) + Math.sin(yaw) * dist;
  place.z = (p ? p.pos.z : 0) + Math.cos(yaw) * dist;
  place.y = NaN;
  return place;
}

function groundY(x, z) {
  return G.world ? G.world.groundAt(x, z) : 0;
}

/** nearest water point to (x, z) within r (ring search) or null */
function nearestWater(x, z, r) {
  const w = G.world;
  if (!w || !w.isWater) return null;
  if (w.isWater(x, z)) return { x, z };
  for (let d = 10; d <= r; d += 10) {
    const n = Math.max(8, Math.round(d / 4));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const px = x + Math.cos(a) * d;
      const pz = z + Math.sin(a) * d;
      if (w.isWater(px, pz) && w.isWater(px + 6, pz) && w.isWater(px - 6, pz) && w.isWater(px, pz + 6) && w.isWater(px, pz - 6)) return { x: px, z: pz };
    }
  }
  return null;
}

function track(kind, e) {
  if (!e) return e;
  e.sbxKind = kind;
  spawned.push(e);
  // cap per kind: recycle the oldest
  let n = 0;
  for (const s of spawned) if (s.sbxKind === kind) n++;
  const cap = CAPS[kind] || 32;
  for (let i = 0; n > cap && i < spawned.length; i++) {
    const s = spawned[i];
    if (s.sbxKind !== kind || s === e || (G.player && G.player.vehicle === s)) continue;
    removeEntity(s);
    i--;
    n--;
  }
  return e;
}

/** removes an entity created by the sandbox (or anything deletable) → bool */
export function removeEntity(e) {
  if (!e) return false;
  const i = spawned.indexOf(e);
  if (i >= 0) spawned.splice(i, 1);
  try {
    if (e.sbxToy) return toys.remove(e);
    if (e.type === 'vehicle' && G.vehicles) {
      if (G.vehicles.list.indexOf(e) < 0) return false;
      if (G.player && G.player.vehicle === e) G.player.exitVehicle({ instant: true });
      G.vehicles.despawn(e);
      return true;
    }
    if (e.type === 'npc' && G.npcs) {
      if (G.npcs.list.indexOf(e) < 0) return false;
      G.npcs.despawn(e);
      return true;
    }
    if (e.type === 'animal' && G.animals) {
      if (G.animals.list.indexOf(e) < 0) return false;
      G.animals.despawn(e);
      return true;
    }
    if (e.sandbox && e.piece) return pieces.remove(e);
    if (e.kind === 'kaiju') {
      chaos.stop('kaiju');
      return true;
    }
    if (e.type === 'pickup' && G.weapons && G.weapons.pickups && G.weapons.pickups.remove) {
      G.weapons.pickups.remove(e);
      return true;
    }
    if (e.sbxBoombox && G.gadgets && G.gadgets.removeBoombox) return G.gadgets.removeBoombox(e);
    if (e.type === 'prop' && G.props) {
      // released quietly (breaking an explosive barrel would blow up)
      if (typeof G.props.remove === 'function') {
        const at = e.pos ? { x: e.pos.x, y: e.pos.y, z: e.pos.z } : null;
        if (G.props.remove(e)) {
          if (G.particles && at) G.particles.emit('dust', at, { count: 5 });
          return true;
        }
      }
      if (G.destruction && G.destruction.break) return G.destruction.break(e, { type: 'explosion', instigator: G.player || null }) !== false;
    }
    if (e.type === 'structure' && G.destruction && G.destruction.break) return G.destruction.break(e, { type: 'explosion' }) !== false;
  } catch (err) {
    reportError(err, 'sandbox', 'remove');
  }
  return false;
}

function vehicleSpawnPoint(def, o) {
  const p = G.player;
  const len = def.dims ? def.dims.length : 4.5;
  const at = inFront(o, Math.max(0, len / 2 - 1));
  const cls = def.class;
  let x = at.x;
  let z = at.z;
  let y = at.y;
  if (cls === 'boat' && !(o && o.pos)) {
    const w = nearestWater(x, z, 220);
    if (w) {
      x = w.x;
      z = w.z;
      y = NaN;
      if (w.x !== at.x && G.ui) G.ui.notify('近くの水辺に出しました', { icon: 'boat', duration: 2.2 });
    }
  }
  if ((cls === 'plane' || cls === 'heli') && !(o && o.pos) && p) {
    const d = cls === 'plane' ? Math.max(12, len) : Math.max(9, len * 0.8);
    x = p.pos.x + Math.sin(p.yaw) * d;
    z = p.pos.z + Math.cos(p.yaw) * d;
  }
  return { x, y, z };
}

function setNpcMode(n, mode) {
  const p = G.player;
  if (!n || !p) return;
  n.sbxMode = mode;
  try {
    if (mode === 'hostile') {
      if (n.attack) n.attack(p);
      else if (n.setBehavior) n.setBehavior('attack', { target: p });
    } else if (mode === 'follower') {
      if (G.npcs.hire && (G.npcs.followers || []).length < 3) G.npcs.hire(n);
      else if (n.follow) n.follow(p, 2.5);
      n.friendly = true;
    } else if (mode === 'dancer') {
      if (n.setBehavior) n.setBehavior('scripted', { react: true });
      danceNpc(n);
    } else {
      n.friendly = true;
    }
  } catch (err) {
    reportError(err, 'sandbox', 'npcMode');
  }
}

function danceNpc(n) {
  const k = 'dance' + (1 + ((Math.random() * 3) | 0));
  n.sbxDance = k;
  if (typeof n.setAnim === 'function') n.setAnim(k, 0.3);
  else if (n.character) n.character.setState(k);
}

// ---- system ------------------------------------------------------------------------------------------

export const sandbox = registerSystem({
  name: 'sandbox',
  order: 88,

  /** active cheats: name → boolean */
  cheats,
  cheatNames: Object.keys(CHEATS),
  cheatLabels: Object.fromEntries(Object.keys(CHEATS).map((k) => [k, CHEATS[k].label])),
  cheatDefs: CHEATS,
  /** entities created through spawn() */
  spawned,
  caps: CAPS,
  /** "サンドボックス使用": set once any creative tool was used in this save */
  used: false,
  /** tap any entity to open the inspector */
  inspectMode: false,
  pieces,
  placer,
  chaos,
  pieceDefs: PIECES,
  pieceIds: PIECE_IDS,
  vehicleIds: VEHICLE_IDS,
  npcPresets: NPC_PRESETS,
  npcModes: NPC_MODES,
  animalKinds: ANIMALS,
  propKinds: PROP_KINDS,
  structureKinds: STRUCTURE_KINDS,
  worldState: W,
  aimPoint,
  /** placeable toys + rope / paint / size / balloon / firework tools (sbx_toys.js) */
  toys,
  toyDefs: TOY_DEFS,
  toyIds: TOY_IDS,

  /** markUsed() — flags the save as sandbox-assisted (never blocks progress) */
  markUsed() {
    if (this.used) return;
    this.used = true;
    G.events.emit('sandbox:used', {});
  },

  // ---- spawning ------------------------------------------------------------------------------------

  /** spawn(kind, id, opts) → the spawned entity (or the new count / balance), null on failure. */
  spawn(kind, id, opts) {
    const o = opts || {};
    const p = G.player;
    let e = null;
    try {
      switch (kind) {
        case 'vehicle': {
          if (!G.vehicles) return null;
          const def = VEHICLE_DEFS[id] && VEHICLE_IDS.indexOf(id) >= 0 ? VEHICLE_DEFS[id] : VEHICLE_DEFS.sedan;
          const at = vehicleSpawnPoint(def, o);
          const yaw = o.yaw !== undefined ? o.yaw : p ? p.yaw + Math.PI / 2 : 0;
          const sp = Object.assign({}, o, { pos: { x: at.x, y: at.y, z: at.z }, yaw });
          delete sp.distance;
          e = G.vehicles.spawn(def.id, sp);
          track('vehicle', e);
          break;
        }
        case 'npc': {
          if (!G.npcs) return null;
          const at = inFront(o, 0);
          const sp = Object.assign({ yaw: p ? p.yaw + Math.PI : 0 }, o, { pos: { x: at.x, y: at.y, z: at.z }, preset: id || o.preset || 'civilian' });
          delete sp.mode;
          delete sp.distance;
          if (o.mode === 'dancer') sp.behavior = 'scripted';
          e = G.npcs.spawn(sp);
          if (e) {
            track('npc', e);
            setNpcMode(e, o.mode || 'friendly');
          }
          break;
        }
        case 'animal': {
          if (!G.animals) return null;
          const at = inFront(o, 0);
          if (id === 'pigeon' || id === 'seagull' || id === 'crow' || id === 'sparrow') return this.spawn('flock', id, o);
          if (id === 'shark') {
            e = G.animals.spawnShark ? G.animals.spawnShark(p, { dist: 18 }) : null;
            break;
          }
          e = G.animals.spawn(id || 'dog', Object.assign({}, o, { pos: { x: at.x, y: at.y, z: at.z }, persistent: true }));
          track('animal', e);
          break;
        }
        case 'flock': {
          if (!G.animals || !G.animals.addFlock) return null;
          const at = inFront(o, 4);
          return G.animals.addFlock(id || 'pigeon', at.x, at.z, o.n || 12, { radius: 5 });
        }
        case 'prop': {
          if (!G.props || !G.props.spawn) return null;
          const at = inFront(o, 0);
          e = G.props.spawn(id || 'crate', { x: at.x, y: at.y, z: at.z }, o.yaw !== undefined ? o.yaw : p ? p.yaw : 0, { dynamic: o.dynamic !== false });
          track('prop', e);
          break;
        }
        case 'structure': {
          if (!G.destruction || !G.destruction.spawn) return null;
          const at = inFront(o, 2);
          const y = Number.isFinite(at.y) ? at.y : groundY(at.x, at.z);
          e = G.destruction.spawn(id || 'crate_stack', { x: at.x, y, z: at.z }, o.yaw !== undefined ? o.yaw : p ? p.yaw : 0, {});
          track('structure', e);
          break;
        }
        case 'piece': {
          if (!PIECES[id]) return null;
          const at = inFront(o, PIECES[id].size[2] / 2);
          e = pieces.add(id, at.x, Number.isFinite(at.y) ? at.y : groundY(at.x, at.z), at.z, o.yaw !== undefined ? o.yaw : p ? p.yaw : 0, o.scale || 1);
          break;
        }
        case 'weapon':
        case 'item': {
          if (!G.inventory) return null;
          const n = G.inventory.give(id, o.n > 0 ? o.n : 1);
          if (kind === 'weapon' && o.equip !== false && G.inventory.equip && G.inventory.has(id)) G.inventory.equip(id);
          this.markUsed();
          return n;
        }
        case 'pickup': {
          if (!G.weapons || !G.weapons.spawnPickup) return null;
          const at = inFront(o, 0);
          const y = Number.isFinite(at.y) ? at.y : groundY(at.x, at.z) + 0.6;
          const isWeapon = G.weapons.defs && G.weapons.defs[id];
          e = isWeapon ? G.weapons.spawnPickup('weapon', { x: at.x, y, z: at.z }, Object.assign({ weapon: id }, o)) : G.weapons.spawnPickup(id || 'health', { x: at.x, y, z: at.z }, o);
          track('pickup', e);
          break;
        }
        case 'money': {
          if (!G.economy) return null;
          this.markUsed();
          const n = Number(id) || o.n || 10000;
          G.economy.add(n, 'sandbox');
          return G.economy.money;
        }
        case 'explosion': {
          const at = inFront(o, 6);
          const pos = { x: at.x, y: Number.isFinite(at.y) ? at.y : p ? p.pos.y + 0.5 : 0.5, z: at.z };
          this.markUsed();
          return G.combat ? G.combat.explode(pos, Object.assign({ radius: 6, damage: 100, instigator: p || null }, o)) : null;
        }
        case 'fire': {
          const at = inFront(o, 2);
          this.markUsed();
          return G.fire ? G.fire.ignite({ x: at.x, y: Number.isFinite(at.y) ? at.y : p ? p.pos.y : 0, z: at.z }, o) : null;
        }
        default:
          return null;
      }
    } catch (err) {
      reportError(err, 'sandbox', 'spawn:' + kind);
      return null;
    }
    if (e) {
      this.markUsed();
      G.events.emit('sandbox:spawn', { kind, id, entity: e });
    }
    return e || null;
  },

  /**
   * clearAll() → number of things removed. One-tap 全消去: spawns, toys, ropes, balloons, frozen
   * objects, chaos, fireworks (build pieces stay — they belong to the save; see build.clear).
   */
  clearAll() {
    let n = spawned.length + toys.count() + inspector.balloons.length + chaos.active.length;
    try {
      placer.stop();
      chaos.stop();
      inspector.close();
      inspector.clear();
      this.clear();
      toys.clear();
    } catch (err) {
      reportError(err, 'sandbox', 'clearAll');
    }
    // 全消去 also puts out every fire (napalm / explosions / burning cars would keep spreading)
    try {
      if (G.fire && G.fire.clear) G.fire.clear(false);
    } catch (err) {
      reportError(err, 'sandbox', 'clearAll:fire');
    }
    if (G.particles && G.player) G.particles.emit('confetti', G.player.pos, { count: 20 });
    G.events.emit('sandbox:clearAll', { count: n });
    return n;
  },

  /** budget() → {spawned, toys, ropes, balloons, total, cap} (the global budget) */
  budget() {
    const t = toys.stats();
    return { spawned: spawned.length, toys: t.toys, ropes: t.ropes, balloons: inspector.balloons.length, total: spawned.length + t.toys * 3 + t.ropes, cap: GLOBAL_CAP };
  },

  /** performance / global-cap guard (~0.5 Hz): recycles the oldest sandbox things over budget */
  _guard() {
    const L = this.budget();
    let over = L.total - GLOBAL_CAP;
    // awake sandbox-owned bodies (spawned vehicles / props, toy parts)
    let awake = 0;
    for (const e of spawned) {
      const b = e && e.body;
      try {
        if (b && b.isValid && b.isValid() && b.isDynamic && b.isDynamic() && !b.isSleeping()) awake++;
      } catch (_) {
        /* ignore */
      }
    }
    if (awake > ACTIVE_BUDGET) over = Math.max(over, Math.min(6, awake - ACTIVE_BUDGET));
    let removed = 0;
    const pv = G.player ? G.player.vehicle : null;
    for (let i = 0; over > 0 && i < spawned.length; ) {
      const e = spawned[i];
      if (e === pv || (e && e.sbxDomino)) {
        i++;
        continue;
      }
      removeEntity(e);
      over--;
      removed++;
    }
    while (over > 0 && toys.list.length > 0) {
      toys.remove(toys.list[0]);
      over -= 3;
      removed++;
    }
    if (removed) {
      G.events.emit('sandbox:guard', { removed, awake, total: L.total });
      const now = G.time.now;
      if (now - guardNote > 30 && G.ui && G.ui.notify) {
        guardNote = now;
        G.ui.notify('数が多すぎるので古いものを片付けました', { icon: 'broom', duration: 2.4 });
      }
    }
    return removed;
  },

  /** clear() — despawns everything created through spawn() (build pieces stay; see build.clear) */
  clear() {
    for (let i = spawned.length - 1; i >= 0; i--) removeEntity(spawned[i]);
    spawned.length = 0;
  },

  /** remove(entity) → bool (anything the inspector can delete) */
  remove(e) {
    return removeEntity(e);
  },

  // ---- cheats --------------------------------------------------------------------------------------

  /** setCheat(name, on) → true when the cheat exists (and is now `on`). */
  setCheat(name, on) {
    if (!(name in cheats)) return false;
    const v = !!on;
    const was = cheats[name];
    cheats[name] = v;
    if (v) this.markUsed();
    try {
      this._applyCheat(name, v, was);
    } catch (err) {
      reportError(err, 'sandbox', 'cheat:' + name);
    }
    G.events.emit('cheat:change', { name, on: v });
    return true;
  },

  _applyCheat(name, v, was) {
    const p = G.player;
    if (name === 'invincible') {
      if (p && p.setInvincible) p.setInvincible(v);
      if (p && p.vehicle) p.vehicle.invincible = v || !!p.vehicle.sbxWasInvincible;
    } else if (ABILITY[name]) {
      if (p && p.setAbility) p.setAbility(ABILITY[name], v);
      else if (p && p.abilities) p.abilities[ABILITY[name]] = v;
    } else if (name === 'noWanted') {
      if (v && G.police) G.police.clear();
    } else if (name === 'invisible') {
      if (G.police && G.police.setIgnorePlayer) G.police.setIgnorePlayer(v);
      if (v && G.police && !W.wantedLock) G.police.clear();
    } else if (name === 'lowGravity') {
      this.world.setGravity(v ? 'moon' : 'normal');
    } else if (name === 'slowMotion') {
      if (slowRelease) slowRelease();
      slowRelease = v ? G.time.pushScale(0.4) : null;
    } else if (name === 'giant' || name === 'tiny') {
      if (v) cheats[name === 'giant' ? 'tiny' : 'giant'] = false;
      if (p && p.setScale) p.setScale(cheats.giant ? 3 : cheats.tiny ? 0.34 : 1);
    } else if (name === 'flight' || name === 'noclip') {
      if (!p) return;
      if (name === 'noclip' && v) cheats.flight = true;
      if (name === 'flight' && !v) cheats.noclip = false;
      if (cheats.flight && p.state !== 'fly' && p.state !== 'vehicle') {
        if (p.state !== 'foot' && p.state !== 'swim' && p._leaveStateFor) p._leaveStateFor('fly');
        p.setState('fly');
      } else if (!cheats.flight && p.state === 'fly') p.setState('foot');
    }
    void was;
  },

  /** re-applies cheats that other systems may reset (respawn, scale, vehicle changes) */
  _enforce() {
    const p = G.player;
    if (!p) return;
    if (cheats.invincible && !p.invincible && p.setInvincible) p.setInvincible(true);
    for (const k in ABILITY) if (cheats[k] && p.abilities && !p.abilities[ABILITY[k]]) p.abilities[ABILITY[k]] = true;
    const sc = cheats.giant ? 3 : cheats.tiny ? 0.34 : null;
    if (sc && Math.abs(p.scale - sc) > 0.01 && p.state !== 'vehicle' && p.setScale) p.setScale(sc);
    if (cheats.flight && (p.state === 'foot' || p.state === 'swim') && p.alive !== false) p.setState('fly');
  },

  // ---- world ------------------------------------------------------------------------------------------

  world: {
    setTime(h) {
      sandbox.markUsed();
      if (G.sky && G.sky.setHour) G.sky.setHour(h);
      else G.time.setHour(h);
    },
    freezeTime(on) {
      const v = !!on;
      if (v === W.frozen) return;
      W.frozen = v;
      if (v) {
        sandbox.markUsed();
        W.savedDayLength = G.time.dayLengthSec;
        G.time.dayLengthSec = 1e12;
      } else {
        G.time.dayLengthSec = W.savedDayLength > 0 ? W.savedDayLength : 1440;
      }
    },
    setWeather(name) {
      sandbox.markUsed();
      if (G.weather && G.weather.set) return G.weather.set(name, { hold: 6, duration: 6 });
      return false;
    },
    /** setGravity('normal'|'moon'|'zero'|'heavy' | number) */
    setGravity(g) {
      const s = typeof g === 'number' ? g : GRAVITY_PRESETS[g];
      if (!Number.isFinite(s)) return false;
      W.gravity = typeof g === 'number' ? 'custom' : g;
      if (s !== 1) sandbox.markUsed();
      if (G.physics && G.physics.setGravityScale) G.physics.setGravityScale(s);
      cheats.lowGravity = W.gravity === 'moon';
      return true;
    },
    /** setSpeed('slow'|'normal'|'fast' | number) — base time scale */
    setSpeed(v) {
      const s = typeof v === 'number' ? v : SPEED_PRESETS[v];
      if (!(s > 0)) return false;
      W.speed = typeof v === 'number' ? 'custom' : v;
      if (s !== 1) sandbox.markUsed();
      G.time.scale = s;
      return true;
    },
    setTraffic(d) {
      if (G.traffic && G.traffic.setDensity) G.traffic.setDensity(Math.max(0, Math.min(1, d)));
    },
    setPedestrians(d) {
      if (G.npcs && G.npcs.setDensity) G.npcs.setDensity(Math.max(0, Math.min(1, d)));
    },
    setRiot(on) {
      W.riot = !!on;
      if (on) sandbox.markUsed();
      if (G.npcs && G.npcs.riot) G.npcs.riot(!!on);
    },
    setWanted(n) {
      const lv = Math.max(0, Math.min(6, n | 0));
      sandbox.markUsed();
      if (!G.police) return;
      if (W.wantedLock && G.police.setLocked) G.police.setLocked(null);
      if (lv > 0 && (cheats.noWanted || cheats.invisible)) {
        sandbox.setCheat('noWanted', false);
        sandbox.setCheat('invisible', false);
      }
      if (G.police.setLevel) G.police.setLevel(lv);
      if (W.wantedLock && G.police.setLocked) G.police.setLocked(lv);
    },
    lockWanted(on) {
      W.wantedLock = !!on;
      if (!G.police || !G.police.setLocked) return;
      G.police.setLocked(on ? G.police.level | 0 : null);
    },
    /** setWaves(null = automatic | 0..1 sea state / storm strength) */
    setWaves(v) {
      W.waves = v === null || v === undefined ? null : Math.max(0, Math.min(1, Number(v) || 0));
      if (W.waves !== null) sandbox.markUsed();
    },
    lightning() {
      if (G.weather && G.weather.strike) G.weather.strike({ distance: 120 + Math.random() * 300 });
    },
    get state() {
      return W;
    },
  },

  // ---- player helpers -----------------------------------------------------------------------------------

  heal() {
    const p = G.player;
    if (!p) return;
    this.markUsed();
    if (p.heal) p.heal(p.maxHealth || 100);
    if (p.addArmor) p.addArmor(100);
    p.stamina = 1;
    p.oxygen = 1;
    if (p.vehicle && p.vehicle.repair) p.vehicle.repair();
    if (G.particles) G.particles.emit('heal', p.pos, { count: 16 });
    if (G.audio) G.audio.play('pickup', { volume: 0.7 });
  },

  /** unlockAll() — every weapon (with ammo), every gadget, gear items */
  unlockAll() {
    this.markUsed();
    const inv = G.inventory;
    if (inv && G.weapons && G.weapons.ids) {
      for (const id of G.weapons.ids) {
        if (id === 'fist') continue;
        inv.give(id, 1);
        const d = G.weapons.defs[id];
        if (d && d.ammo > 0 && inv.addAmmo) inv.addAmmo(id, d.maxAmmo || d.ammo * 4);
      }
      for (const it of ['parachute', 'medkit', 'armor_vest', 'repair_kit', 'lockpick']) inv.give(it, 3);
    }
    if (G.gadgets && G.gadgets.unlockAll) G.gadgets.unlockAll();
  },

  // ---- teleport ------------------------------------------------------------------------------------------

  teleport: {
    to(x, z, y, yaw) {
      const p = G.player;
      if (!p || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      sandbox.markUsed();
      if (p.state === 'fly' || p.state === 'drone') p.setState('foot');
      p.teleport(x, Number.isFinite(y) ? y : NaN, z, Number.isFinite(yaw) ? yaw : p.yaw, { fade: true });
      return true;
    },
    poi(poi) {
      if (!poi) return false;
      const yaw = Number.isFinite(poi.yaw) ? poi.yaw : 0;
      return this.to(poi.x + Math.sin(yaw) * 6, poi.z + Math.cos(yaw) * 6, NaN, yaw + Math.PI);
    },
    waypoint() {
      const mm = G.ui && G.ui.minimap;
      const wp = mm && (mm.waypoint || (mm.getWaypoint && mm.getWaypoint()));
      const r = G.minimap && G.minimap.view && G.minimap.view.waypoint;
      const w = wp || r || (sandbox._waypoint && sandbox._waypoint.x !== undefined ? sandbox._waypoint : null);
      if (!w || !Number.isFinite(w.x)) return false;
      return this.to(w.x, w.z);
    },
    lastVehicle() {
      const v = lastVehicle;
      const p = G.player;
      if (!v || !p || !G.vehicles || G.vehicles.list.indexOf(v) < 0 || v.wrecked) return false;
      sandbox.markUsed();
      p.teleport(v.pos.x - Math.cos(v.yaw) * 2.6, NaN, v.pos.z + Math.sin(v.yaw) * 2.6, v.yaw);
      if (p.enterVehicle) p.enterVehicle(v, 0, { instant: true });
      return true;
    },
    scenic() {
      const pois = (G.world && G.world.pois) || [];
      const list = pois.filter((q) => SCENIC_TYPES.indexOf(q.type) >= 0);
      if (!list.length) return false;
      const q = list[(Math.random() * list.length) | 0];
      if (G.ui) G.ui.notify(q.name || '絶景スポット', { icon: 'binoculars', duration: 2.5 });
      return this.poi(q);
    },
  },

  // ---- build ------------------------------------------------------------------------------------------------

  build: {
    get list() {
      return pieces.list;
    },
    get active() {
      return placer.active && placer.mode === 'build';
    },
    start(kind) {
      sandbox.markUsed();
      if (G.phone && G.phone.isOpen) G.phone.close();
      return placer.startBuild(kind || 'ramp');
    },
    stop() {
      if (placer.mode === 'build') placer.stop();
    },
    /** place(kind, pos, yaw, scale) → piece (pos.y NaN → ground) */
    place(kind, pos, yaw, scale) {
      if (!PIECES[kind] || !pos) return null;
      sandbox.markUsed();
      const y = Number.isFinite(pos.y) ? pos.y : groundY(pos.x, pos.z);
      const pc = pieces.add(kind, pos.x, y, pos.z, yaw || 0, scale || 1);
      if (pc) placer.history.push({ op: 'add', piece: pc });
      return pc;
    },
    remove(piece) {
      return pieces.remove(piece);
    },
    undo() {
      return placer.undo();
    },
    clear() {
      pieces.clear();
      placer.history.length = 0;
    },
    save() {
      return pieces.save();
    },
    load(arr) {
      pieces.load(arr);
      pieces.stream();
    },
  },

  // ---- inspector -------------------------------------------------------------------------------------

  /** inspect(entity) — opens the object inspector panel */
  inspect(e) {
    return inspector.open(e);
  },

  /** act(action, entity) → bool: freeze | unfreeze | delete | clone | fire | huge | tiny | balloon | launch */
  act(action, e) {
    this.markUsed();
    return inspector.act(action, e);
  },

  /** openApp(tab?) — opens the クリエイティブ phone app (tab: spawn|world|player|gadget|teleport|chaos|build|inspect) */
  openApp(tab) {
    if (tab) appTab(tab);
    if (!G.phone) return false;
    if (G.phone.isOpen && G.phone.app === 'creative' && G.phone.refresh) G.phone.refresh();
    else G.phone.open('creative');
    return true;
  },
  appTabs: APP_TABS,
  /** openCatalog('vehicles'|'people'|'animals'|'stunt'|'props'|'structures'|'weapons'|'items') — spawn list panel */
  openCatalog(kind) {
    return openCatalog(kind);
  },

  setInspectMode(on) {
    this.inspectMode = !!on;
    if (on && G.ui && G.ui.notify) G.ui.notify('タップした物を調べられます', { icon: 'search', duration: 2.5 });
  },

  // ---- lifecycle -------------------------------------------------------------------------------------

  init() {
    if (G.player && G.player.registerState) G.player.registerState('fly', flyState);
    registerCreativeApp(this);
    G.save.register('sandbox', {
      save: () => ({ v: 1, used: !!this.used, pieces: pieces.save() }),
      load: (d) => {
        if (!d) return;
        this.used = !!d.used;
        pieces.load(d.pieces);
      },
    });
    G.events.on('debug:resetState', () => this.reset());
    G.events.on('game:new', () => {
      this.reset();
      this.used = false;
    });
    G.events.on('player:respawn', () => {
      enforceT = 0;
    });
    G.events.on('player:enterVehicle', (e) => {
      const v = e && e.vehicle;
      if (!v) return;
      lastVehicle = v;
      v.sbxWasInvincible = !!v.invincible;
      if (cheats.invincible) v.invincible = true;
    });
    G.events.on('player:exitVehicle', (e) => {
      const v = e && e.vehicle;
      if (!v) return;
      lastVehicle = v;
      if (v.sbxWasInvincible !== undefined) v.invincible = v.sbxWasInvincible;
    });
    G.events.on('weapon:fire', (e) => this._onFire(e));
    G.events.on('tap:world', (hit) => {
      if (!this.inspectMode || !hit || !hit.entity || placer.active) return;
      const ent = hit.entity;
      if (ent === G.player) return;
      // let the interaction menu (same tap) open first, then replace it with the inspector
      this._pendingInspect = ent;
    });
    // story missions: chaos stops (never soft-locks a mission); the creative app asks first
    G.events.on('mission:start', () => {
      try {
        placer.stop();
        if (chaos.active.length) {
          chaos.stop();
          if (G.ui && G.ui.notify) G.ui.notify('ミッション開始 カオスを止めました', { icon: 'explosion', duration: 2.4 });
        }
      } catch (err) {
        reportError(err, 'sandbox', 'missionGuard');
      }
    });
    G.events.on('ui:waypoint', (w) => {
      this._waypoint = w ? { x: w.x, z: w.z } : null;
    });
    if (G.debug && G.debug.register) {
      G.debug.register('sandboxStats', () => this.stats());
    }
  },

  /** reset() — cheats off, chaos stopped, pieces / spawns removed, world back to normal (tests, new game) */
  reset() {
    try {
      placer.stop();
      chaos.stop();
      inspector.close();
      inspector.clear();
      for (const k of this.cheatNames) if (cheats[k]) this.setCheat(k, false);
      if (slowRelease) {
        slowRelease();
        slowRelease = null;
      }
      if (W.frozen) this.world.freezeTime(false);
      if (W.gravity !== 'normal') this.world.setGravity('normal');
      if (W.speed !== 'normal') this.world.setSpeed('normal');
      if (W.riot) this.world.setRiot(false);
      if (W.wantedLock) this.world.lockWanted(false);
      W.waves = null;
      this.clear();
      toys.clear();
      pieces.clear();
      placer.history.length = 0;
      this.inspectMode = false;
      lastVehicle = null;
    } catch (err) {
      reportError(err, 'sandbox', 'reset');
    }
  },

  _onFire(e) {
    if (!cheats.explosiveBullets || !e || e.shooter !== G.player || !e.origin || !e.dir) return;
    const w = e.weapon && (e.weapon.id || e.weapon);
    const def = G.weapons && G.weapons.defs ? G.weapons.defs[w] : null;
    if (def && (def.type === 'melee' || def.type === 'spray' || def.type === 'special' || def.projectile)) return;
    const now = G.time.now;
    if (now - lastBoom < 0.09) return;
    lastBoom = now;
    _dir.copy(e.dir).normalize();
    castOpts.groups = 0;
    castOpts.excludeBody = G.player.body || null;
    const hit = G.physics.raycast(e.origin, _dir, def && def.range ? def.range : 250, castOpts);
    if (!hit) return;
    _v.copy(hit.point).addScaledVector(_dir, -0.3);
    if (G.combat && G.combat.explode) G.combat.explode(_v, { radius: 3.6, damage: 60, force: 3200, size: 0.55, instigator: G.player });
  },

  fixedUpdate(dt) {
    pieces.fixedUpdate(dt);
    toys.fixedUpdate(dt);
    inspector.fixedUpdate(dt);
    // storm / sea strength override (after weather's own tick: order 88 > 32)
    if (W.waves !== null && G.weather) {
      const w = 0.6 + W.waves * 24;
      G.weather.windBase = w;
      G.weather.windSpeed = w * (1 + 0.25 * (G.weather.gust || 0));
    }
  },

  update(dt) {
    placer.update(dt);
    chaos.update(dt);
    pieces.update(dt);
    toys.update(dt);
    inspector.update(dt);
    if (this._pendingInspect) {
      const e = this._pendingInspect;
      this._pendingInspect = null;
      inspector.open(e);
    }
    streamT -= dt;
    if (streamT <= 0) {
      streamT = 0.5;
      pieces.stream();
    }
    guardT -= dt;
    if (guardT <= 0) {
      guardT = 2;
      try {
        this._guard();
      } catch (err) {
        reportError(err, 'sandbox', 'guard');
      }
    }
    enforceT -= dt;
    if (enforceT <= 0) {
      enforceT = 0.5;
      this._enforce();
      // keep the frozen clock frozen even if settings re-applied the day length
      if (W.frozen && G.time.dayLengthSec < 1e11) {
        W.savedDayLength = G.time.dayLengthSec;
        G.time.dayLengthSec = 1e12;
      }
    }
  },

  stats() {
    const byKind = {};
    for (const s of spawned) byKind[s.sbxKind] = (byKind[s.sbxKind] || 0) + 1;
    return { spawned: spawned.length, byKind, pieces: pieces.stats(), chaos: chaos.stats(), cheats: this.cheatNames.filter((k) => cheats[k]), used: this.used, placer: placer.active ? placer.mode : null, inspect: inspector.stats() };
  },
});

export default sandbox;
