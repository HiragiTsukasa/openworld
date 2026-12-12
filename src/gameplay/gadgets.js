// MUGEN CITY — gadgets (G.gadgets, ARCHITECTURE §16; module `sandbox`).
//
//   G.gadgets.list [{id, name, icon, color, price, kind, state, desc, hint}]  (19 gadgets; kind 'toy' =
//   the creative tools rope / paintgun / sizeray / balloongun / fwlauncher, see sbx_toys.js)
//   G.gadgets.owned (Set of ids), has(id), get(id), unlock(id), unlockAll(), lock(id)
//   G.gadgets.equip(id, {grant}) → bool (grant: unlock first — the creative app), unequip(), next()
//   G.gadgets.current (id | null), G.gadgets.active (the equipped gadget is running), use() → bool
//   G.gadgets.fuel 0..1 (jetpack / rocket boots, regenerates), shopItems(), itemId(id)
//   Tools: scan(), megaphone(mode), placeBoombox(), removeBoombox(rec), timeStop(), placePortal(),
//          clearPortals(), magnet(), flashlight(on), grappleTo(point, normal) (tests)
// Gadget button (touch util button / key G): tap = use(), hold = gadget wheel (on foot). While
// the grapple is equipped the hook fires on press and holding swings.
// Shops / missions: every gadget is also an inventory item `gadget_<id>` (price below); giving it
// (G.inventory.give / shops) unlocks the gadget. Saved under key `gadgets` {owned, current}.
// Events: `gadget:change {id, prev}`, `gadget:use {id, active}`, `gadget:unlock {id}`,
// `gadget:state {id, active}`, `gadget:grapple {mode}`, `gadget:proximity {clearance, speed, score,
// combo}`, `gadget:glideEnd {time, distance, score, best}`, `gadget:scan {...}`,
// `gadget:megaphone {mode, count}`, `gadget:boombox {boombox, placed}`, `gadget:timestop {active}`,
// `gadget:portal {slot, pos}`, `gadget:warp {from, to}`, `gadget:magnet {active}`.

import { G, registerSystem, reportError } from '../core/game.js';
import { el, icon, esc, injectCSS } from '../ui/theme.js';
import './sbx_icons.js';
import { jetpackState, glideState, skateState, hoverboardState, openParachute, moveStats } from './sbx_gd_move.js';
import { grappleState, fireGrapple, tickGrappleFx, grappleStats, grappleTo, GRAPPLE_RANGE } from './sbx_gd_grapple.js';
import { droneState, tickDroneBombs, droneStats, clearDrone, DRONE_RANGE } from './sbx_gd_drone.js';
import {
  scan, megaphone, megaphoneMenu, placeBoombox, removeBoombox, timeStop, placePortal, clearPortals, magnet, magnetOff,
  flashlight, toolsFixed, toolsUpdate, toolsReset, toolsStats, TIMEWATCH,
} from './sbx_gd_tools.js';
import { useTool as toyTool, paintColor } from './sbx_toys.js';

/** gadget catalogue (prices in ¥ for shops; `state` = the player state it drives) */
export const GADGETS = [
  { id: 'jetpack', name: 'ジェットパック', icon: 'jetpack', color: '#FF3D71', price: 250000, kind: 'state', state: 'jetpack', desc: '燃料が続く限り空を飛べる。燃料は自動で回復する', hint: 'ジャンプで上昇・しゃがみで下降・ダッシュでブースト' },
  { id: 'grapple', name: 'グラップルフック', icon: 'grapple', color: '#2DE2E6', price: 60000, kind: 'tool', state: 'grapple', desc: GRAPPLE_RANGE + 'm先までワイヤーを撃って移動。人や物は引き寄せる', hint: 'タップで巻き取り・押し続けるとスイング' },
  { id: 'glider', name: 'ウイングスーツ', icon: 'glider', color: '#FF3D71', price: 90000, kind: 'air', state: 'glide', desc: '高い所から滑空。急降下で加速し、引き起こすと上昇', hint: '空中で使う・前に倒すと急降下・ジャンプでパラシュート' },
  { id: 'parachute', name: 'パラシュート', icon: 'parachute', color: '#FFD23F', price: 5000, kind: 'air', state: 'parachute', desc: '何度でも使えるパラシュート', hint: '空中で使う' },
  { id: 'skates', name: 'ロケットブーツ', icon: 'skate', color: '#FF7A45', price: 45000, kind: 'state', state: 'skate', desc: '滑るように走り、ロケット噴射で急加速', hint: 'ダッシュでロケット・ジャンプで大ジャンプ' },
  { id: 'hoverboard', name: 'ホバーボード', icon: 'hoverboard', color: '#2DE2E6', price: 120000, kind: 'state', state: 'hoverboard', desc: '地面も水面も滑る浮遊ボード', hint: 'ダッシュでブースト・ジャンプでオーリー' },
  { id: 'drone', name: 'ドローン', icon: 'drone', color: '#7FB2FF', price: 80000, kind: 'state', state: 'drone', desc: 'カメラ付きドローンを操縦。爆弾や物を運べる(' + DRONE_RANGE + 'm)', hint: '攻撃で投下・つかむ、ガジェットで戻る' },
  { id: 'scanner', name: 'スキャナー', icon: 'scanner', color: '#2DE2E6', price: 15000, kind: 'tool', desc: '周りの人・車・アイテム・危険物を探知する', hint: '' },
  { id: 'megaphone', name: 'メガホン', icon: 'megaphone', color: '#FFD23F', price: 12000, kind: 'tool', desc: '群衆をついて来させる・散らす・踊らせる', hint: '' },
  { id: 'boombox', name: 'ラジカセ', icon: 'boombox', color: '#B48CFF', price: 8000, kind: 'tool', desc: '置くと音楽が流れ、近くの人が踊り出す', hint: 'もう一度使うと片付ける' },
  { id: 'timewatch', name: 'タイムウォッチ', icon: 'watch', color: '#7FB2FF', price: 180000, kind: 'tool', desc: TIMEWATCH.duration + '秒間、時間の流れを遅くする(' + TIMEWATCH.cooldown + '秒で充電)', hint: '' },
  { id: 'portal', name: 'ワープゲート', icon: 'portal', color: '#FF3D71', price: 150000, kind: 'tool', desc: '2つのゲートをつないでワープ。車も通れる', hint: '照準の先に交互に設置' },
  { id: 'magnet', name: 'マグネットグローブ', icon: 'magnet', color: '#FF3D71', price: 70000, kind: 'tool', desc: '前方の車や物を浮かせて引き寄せ、投げ飛ばす', hint: 'もう一度使うと投げる' },
  { id: 'flashlight', name: 'ライト', icon: 'lights', color: '#FFD23F', price: 2000, kind: 'tool', desc: '暗い所を照らす', hint: '' },
  { id: 'rope', name: 'ロープ', icon: 'rope', color: '#FFB547', price: 25000, kind: 'toy', desc: '2つの物(または物と地面)をロープでつなぐ。車で車をけん引できる', hint: '1回目で片側、2回目でもう一方を狙ってつなぐ' },
  { id: 'paintgun', name: 'ペイントガン', icon: 'paint', color: '#FF3D71', price: 9000, kind: 'toy', desc: '車・服・壁など何でも塗る。使うたびに色が変わる', hint: '' },
  { id: 'sizeray', name: 'サイズ光線', icon: 'sizeray', color: '#9B6BFF', price: 120000, kind: 'toy', desc: '狙った物や人を 2倍 → 半分 → 元通り に', hint: '' },
  { id: 'balloongun', name: '風船ガン', icon: 'balloon', color: '#2DE2E6', price: 30000, kind: 'toy', desc: '狙った物・人・車に風船をつけて浮かせる', hint: '' },
  { id: 'fwlauncher', name: '花火ランチャー', icon: 'firework', color: '#FFD23F', price: 18000, kind: 'toy', desc: '照準の先で花火が開く', hint: '' },
];
// short HUD names (touch button, HUD chip, wheel; at most 5 characters): full names stay in shops / menus
const SHORT = {
  jetpack: 'ジェット', grapple: 'フック', glider: 'ウイング', parachute: '落下傘', skates: 'ブーツ', hoverboard: 'ボード', drone: 'ドローン',
  scanner: 'スキャン', megaphone: 'メガホン', boombox: 'ラジカセ', timewatch: 'ウォッチ', portal: 'ワープ', magnet: 'マグネット', flashlight: 'ライト',
  rope: 'ロープ', paintgun: 'ペンキ', sizeray: 'サイズ', balloongun: '風船', fwlauncher: '花火',
};
for (const g of GADGETS) g.shortName = SHORT[g.id] || g.name;
const STARTER = ['parachute', 'jetpack', 'scanner', 'flashlight'];
const byId = new Map(GADGETS.map((g) => [g.id, g]));
const owned = new Set(STARTER);
const OUR_STATES = { jetpack: 1, glide: 1, skate: 1, hoverboard: 1, drone: 1, grapple: 1 };

const CSS = `
.gd-hud{position:absolute;left:12px;bottom:calc(var(--sab,0px) + var(--mg-ctl-h,80px) + 132px);display:flex;align-items:center;gap:8px;
  padding:6px 12px 6px 7px;border-radius:18px;background:rgba(8,10,18,.6);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.12),0 6px 18px rgba(0,0,0,.3);color:#fff;font:800 12px var(--mg-font,system-ui);
  pointer-events:none;transition:opacity .25s;opacity:0;white-space:nowrap}
.gd-hud.on{opacity:1}
.gd-hud .i{width:26px;height:26px;border-radius:9px;display:flex;align-items:center;justify-content:center;background:var(--c,#FF3D71);color:#fff}
.gd-hud .m{width:84px;height:6px;border-radius:3px;background:rgba(255,255,255,.16);overflow:hidden;display:none}
.gd-hud .m b{display:block;height:100%;width:100%;border-radius:3px;background:linear-gradient(90deg,#FF3D71,#FFD23F);transform-origin:0 50%}
.gd-hud.meter .m{display:block}
.gd-hud .v{font:800 11.5px var(--mg-num,system-ui);color:#FFD23F;display:none}
.gd-hud.val .v{display:inline}
`;

const H = { root: null, ic: null, name: null, bar: null, val: null, shown: 0, key: '', meterKey: '' };
// holding the gadget button opens the wheel on foot and while riding / flying a gadget (not in
// the drone, whose button flies it back, nor mid-swing on the grapple)
const WHEEL_STATES = { foot: 1, jetpack: 1, glide: 1, skate: 1, hoverboard: 1, parachute: 1 };
const btnState = { press: false, wheel: false, fired: false };

function notify(text, ic, type) {
  if (G.ui && G.ui.notify) G.ui.notify(text, { icon: ic || 'gadget', type: type || 'info', duration: 2 });
}

export const gadgets = registerSystem({
  name: 'gadgets',
  order: 89,

  /** catalogue (array, do not mutate) */
  list: GADGETS,
  /** owned gadget ids */
  owned,
  /** equipped gadget id or null */
  current: null,
  /** jetpack / rocket-boot fuel 0..1 */
  fuel: 1,
  _fuelIdle: 0,

  /** true while the equipped gadget is running (its state, magnet, light, bullet time …) */
  get active() {
    const id = this.current;
    if (!id) return false;
    const p = G.player;
    const d = byId.get(id);
    if (d.state && p && p.state === d.state) return true;
    const t = toolsStats();
    if (id === 'magnet') return t.magnet.on;
    if (id === 'flashlight') return t.flashlight;
    if (id === 'timewatch') return t.timestop.active;
    if (id === 'boombox') return t.boombox.count > 0;
    if (id === 'portal') return t.portal.a || t.portal.b;
    return false;
  },
  set active(v) {
    /* read-only (kept for API compatibility) */
  },

  get(id) {
    return byId.get(id) || null;
  },
  has(id) {
    return owned.has(id);
  },
  itemId(id) {
    return 'gadget_' + id;
  },

  /** shop rows: [{id (inventory item id), gadget, name, icon, price, desc, owned}] */
  shopItems() {
    return GADGETS.map((g) => ({ id: 'gadget_' + g.id, gadget: g.id, name: g.name, icon: g.icon, price: g.price, desc: g.desc, owned: owned.has(g.id) }));
  },

  /** unlock(id, {silent}) → true for a known gadget */
  unlock(id, opts) {
    if (!byId.has(id)) return false;
    if (owned.has(id)) return true;
    owned.add(id);
    G.events.emit('gadget:unlock', { id });
    if (!(opts && opts.silent)) notify('ガジェット入手: ' + byId.get(id).name, byId.get(id).icon, 'good');
    return true;
  },
  unlockAll() {
    for (const g of GADGETS) this.unlock(g.id, { silent: true });
    return owned.size;
  },
  /** lock(id) — removes ownership (tests / missions taking gear away) */
  lock(id) {
    if (this.current === id) this.unequip();
    return owned.delete(id);
  },

  /** equip(id, {grant}) → true when equipped (grant = unlock first, the creative app) */
  equip(id, opts) {
    if (!byId.has(id)) return false;
    if (!owned.has(id)) {
      if (!(opts && opts.grant)) return false;
      this.unlock(id, { silent: true });
    }
    if (this.current === id) return true;
    const prev = this.current;
    this._deactivate();
    this.current = id;
    this._label();
    H.shown = 2.2;
    G.events.emit('gadget:change', { id, prev });
    return true;
  },

  unequip() {
    if (this.current === null) return;
    const prev = this.current;
    this._deactivate();
    this.current = null;
    this._label();
    G.events.emit('gadget:change', { id: null, prev });
  },

  /** next() → newly equipped id (cycles the owned gadgets, then none) */
  next() {
    const ids = GADGETS.filter((g) => owned.has(g.id)).map((g) => g.id);
    const i = ids.indexOf(this.current);
    if (i + 1 >= ids.length) this.unequip();
    else this.equip(ids[i + 1]);
    return this.current;
  },

  /** use() → true when the equipped gadget did something */
  use() {
    const id = this.current;
    const p = G.player;
    if (!id || !p || !p.alive) return false;
    let ok = false;
    try {
      ok = this._use(id, p);
    } catch (err) {
      reportError(err, 'gadgets', 'use:' + id);
      ok = false;
    }
    if (ok) {
      G.events.emit('gadget:use', { id, active: this.active });
    }
    return ok;
  },

  _use(id, p) {
    const st = p.state;
    if (st === 'vehicle' || st === 'dead' || st === 'busted' || st === 'cutscene' || st === 'ragdoll') {
      if (st === 'vehicle') notify('乗り物に乗っている間は使えない', byId.get(id).icon, 'bad');
      return false;
    }
    const air = !p.grounded && st !== 'swim';
    switch (id) {
      case 'jetpack':
        if (st === 'jetpack') return p.setState('foot');
        if (this.fuel < 0.05) {
          notify('燃料切れ 少し待とう', 'jetpack', 'bad');
          return false;
        }
        return p.setState('jetpack', { hop: true });
      case 'glider': {
        if (st === 'glide') return p.setState('foot');
        const gy = G.world ? G.world.groundAt(p.pos.x, p.pos.z) : p.pos.y;
        if (!air || p.pos.y - gy < 4) {
          notify('高い所から飛び降りて使おう', 'glider');
          return false;
        }
        return p.setState('glide');
      }
      case 'parachute': {
        if (st === 'parachute') return false;
        const gy = G.world ? G.world.groundAt(p.pos.x, p.pos.z) : p.pos.y;
        if (!air || p.pos.y - gy < 5) {
          notify('空中で使おう', 'parachute');
          return false;
        }
        return openParachute(p);
      }
      case 'skates':
        return p.setState(st === 'skate' ? 'foot' : 'skate');
      case 'hoverboard':
        return p.setState(st === 'hoverboard' ? 'foot' : 'hoverboard');
      case 'drone':
        return p.setState(st === 'drone' ? 'foot' : 'drone');
      case 'grapple':
        if (st === 'grapple') return p.setState('foot');
        return fireGrapple(p) !== 'miss';
      case 'scanner':
        return !!scan(p);
      case 'megaphone':
        megaphoneMenu();
        return true;
      case 'boombox':
        return !!placeBoombox(p);
      case 'timewatch':
        return timeStop() || true;
      case 'portal':
        return !!placePortal(p);
      case 'magnet':
        return !!magnet(p);
      case 'flashlight':
        flashlight(p);
        return true;
      case 'rope':
      case 'paintgun':
      case 'sizeray':
      case 'balloongun':
      case 'fwlauncher': {
        const ok = toyTool(id, p);
        if (id === 'paintgun') this._label();
        return ok;
      }
      default:
        return false;
    }
  },

  /** switches the equipped gadget off (leaves its state) */
  _deactivate() {
    const p = G.player;
    const id = this.current;
    if (!id) return;
    const d = byId.get(id);
    if (p && d.state && d.state !== 'parachute' && p.state === d.state) p.setState('foot');
    if (id === 'magnet') magnetOff();
    if (id === 'flashlight') flashlight(p, false);
    if (id === 'portal') clearPortals();
  },

  /** gadget wheel (hold the gadget button) */
  openWheel() {
    if (!G.ui || !G.ui.wheel) return false;
    const items = GADGETS.filter((g) => owned.has(g.id)).map((g) => ({ id: g.id, label: g.shortName || g.name, icon: g.icon }));
    items.push({ id: 'none', label: '外す', icon: 'close' });
    G.ui.wheel({
      title: 'ガジェット',
      items,
      current: this.current || 'none',
      onSelect: (id) => {
        if (id === 'none') this.unequip();
        else {
          this.equip(id);
          this._tutorial(id);
        }
      },
    });
    return true;
  },

  /** one-time tutorial card per gadget (remembered in the save by G.ui.hint) */
  _tutorial(id) {
    const d = byId.get(id);
    if (!d || !d.hint || !G.ui || !G.ui.hint) return;
    G.ui.hint('gadget_' + id, d.hint, { title: d.name, icon: d.icon });
  },

  _label() {
    if (!G.input || !G.input.setActionLabel) return;
    const d = this.current ? byId.get(this.current) : null;
    // short name on the 46 px button (the paint colour shows in the gadget chip / toasts)
    const label = d ? d.shortName || d.name : '';
    G.input.setActionLabel('gadget', d ? { label, icon: d.icon } : null);
  },

  // ---- tools passthrough (tests / missions) ----------------------------------------------------------
  scan: () => scan(G.player),
  megaphone: (mode) => megaphone(mode),
  placeBoombox: () => placeBoombox(G.player),
  removeBoombox: (rec) => removeBoombox(rec),
  timeStop: () => timeStop(),
  placePortal: (at) => placePortal(G.player, at),
  clearPortals: () => clearPortals(),
  magnet: () => magnet(G.player),
  flashlight: (on) => flashlight(G.player, on),
  grappleTo: (point, normal) => grappleTo(G.player, point, normal),
  fireGrapple: () => fireGrapple(G.player),

  // ---- lifecycle ---------------------------------------------------------------------------------------------

  init() {
    const p = G.player;
    if (p && p.registerState) {
      p.registerState('jetpack', jetpackState);
      p.registerState('glide', glideState);
      p.registerState('skate', skateState);
      p.registerState('hoverboard', hoverboardState);
      p.registerState('drone', droneState);
      p.registerState('grapple', grappleState);
    }
    // inventory items: buying / receiving `gadget_<id>` unlocks the gadget
    const inv = G.inventory;
    if (inv && inv.registerItem) {
      for (const g of GADGETS) {
        inv.registerItem({ id: 'gadget_' + g.id, name: g.name, icon: g.icon, stack: 1, price: g.price, sell: 0, category: 'gear', desc: g.desc, use: () => this.equip(g.id) });
      }
    }
    G.events.on('inventory:change', (e) => {
      if (!e || typeof e.id !== 'string' || e.id.indexOf('gadget_') !== 0 || !(e.delta > 0)) return;
      const id = e.id.slice(7);
      if (byId.has(id)) this.unlock(id);
    });
    G.save.register('gadgets', {
      save: () => ({ v: 1, owned: [...owned], current: this.current }),
      load: (d) => {
        if (!d || !Array.isArray(d.owned)) return;
        owned.clear();
        for (const id of STARTER) owned.add(id);
        for (const id of d.owned) if (byId.has(id)) owned.add(id);
        this.current = null;
        if (d.current && owned.has(d.current)) this.equip(d.current);
        this._label();
      },
    });
    G.events.on('debug:resetState', () => this.reset());
    G.events.on('game:new', () => {
      this.reset();
      owned.clear();
      for (const id of STARTER) owned.add(id);
    });
    G.events.on('player:enterVehicle', () => {
      magnetOff();
    });
    if (G.debug && G.debug.register) G.debug.register('gadgetStats', () => this.stats());
  },

  /** reset() — leaves gadget states, clears placed tools, refuels (tests / new game) */
  reset() {
    try {
      const p = G.player;
      if (p && OUR_STATES[p.state]) p.setState('foot');
      this.current = null;
      this._label();
      toolsReset();
      clearDrone();
      this.fuel = 1;
      btnState.press = false;
    } catch (err) {
      reportError(err, 'gadgets', 'reset');
    }
  },

  fixedUpdate(dt) {
    toolsFixed(dt);
    tickDroneBombs(dt);
    // fuel regenerates after a short pause
    const p = G.player;
    const burning = p && (p.state === 'jetpack' || (p.state === 'skate' && moveStats().ground.boost));
    if (!burning) {
      this._fuelIdle += dt;
      if (this._fuelIdle > 1 && this.fuel < 1) this.fuel = Math.min(1, this.fuel + dt * (p && p.grounded ? 0.16 : 0.07));
    } else this._fuelIdle = 0;
  },

  update(dt) {
    const p = G.player;
    const realDt = Math.min(0.1, G.time.realDt > 0 ? G.time.realDt : dt);
    try {
      if (p) this._button(p);
      // wingsuit: jump while falling with the glider equipped
      if (p && this.current === 'glider' && p.state === 'foot' && !p.grounded && G.input.btn('jump').pressed && G.input.context !== 'menu') {
        const gy = G.world ? G.world.groundAt(p.pos.x, p.pos.z) : p.pos.y;
        if (p.pos.y - gy > 6 && p.motion && p.motion.airTime > 0.25) p.setState('glide');
      }
      toolsUpdate(dt, realDt);
      tickGrappleFx(dt);
      this._hud(realDt);
    } catch (err) {
      reportError(err, 'gadgets', 'update');
    }
  },

  /** player states in which holding the gadget button (0.4 s) opens the gadget wheel */
  wheelStates: WHEEL_STATES,

  _button(p) {
    const input = G.input;
    const b = input.btn('gadget');
    if (input.context === 'menu' || (G.ui && G.ui.panelOpen)) {
      btnState.press = false;
      return;
    }
    if (b.pressed) {
      btnState.press = true;
      btnState.wheel = false;
      btnState.fired = false;
      // the hook fires on press so a hold becomes a swing
      if (this.current === 'grapple' && p.state !== 'grapple' && p.state !== 'drone' && p.state !== 'vehicle') btnState.fired = this.use() || false;
    }
    if (!btnState.press) return;
    if (b.down && !btnState.wheel && !btnState.fired && b.heldTime > 0.4 && WHEEL_STATES[p.state]) {
      btnState.wheel = true;
      btnState.press = false;
      this.openWheel();
      return;
    }
    if (b.released) {
      btnState.press = false;
      if (btnState.wheel || btnState.fired || p.state === 'drone') return;
      if (!this.current) this.openWheel();
      else this.use();
    }
  },

  _hud(realDt) {
    if (!H.root) {
      if (!G.ui || !G.ui.layer) return;
      injectCSS('gd-hud', CSS);
      H.root = el('div', { class: 'gd-hud' });
      H.root.innerHTML = '<div class="i"></div><span class="n"></span><div class="m"><b></b></div><span class="v"></span>';
      G.ui.layer('hud').appendChild(H.root);
      H.ic = H.root.firstChild;
      H.name = H.root.children[1];
      H.bar = H.root.querySelector('.m b');
      H.val = H.root.querySelector('.v');
    }
    const id = this.current;
    const p = G.player;
    let meter = -1;
    let val = '';
    if (id && p) {
      const st = p.state;
      if ((id === 'jetpack' || id === 'skates') && (st === 'jetpack' || st === 'skate' || this.fuel < 0.999)) meter = this.fuel;
      else if (id === 'timewatch') {
        const t = toolsStats().timestop;
        if (t.active) meter = t.left / TIMEWATCH.duration;
        else if (t.cooldown > 0) meter = 1 - t.cooldown / TIMEWATCH.cooldown;
      } else if (id === 'glider' && st === 'glide') {
        const g = moveStats().glide;
        val = Math.round(g.speed * 3.6) + ' km/h' + (g.score > 0 ? '  ' + g.score + 'pt' : '');
      } else if (id === 'magnet') {
        const m = toolsStats().magnet;
        if (m.on) val = m.held + ' 個';
      } else if (id === 'paintgun') val = paintColor()[1] || '';
    }
    if (H.shown > 0) H.shown -= realDt;
    const show = !!id && p && p.state !== 'drone' && p.state !== 'vehicle' && (meter >= 0 || val !== '' || H.shown > 0);
    const key = (show ? 1 : 0) + '|' + id + '|' + (meter >= 0 ? 'm' : '') + (val ? 'v' : '');
    if (key !== H.key) {
      H.key = key;
      H.root.classList.toggle('on', show);
      H.root.classList.toggle('meter', meter >= 0);
      H.root.classList.toggle('val', val !== '');
      if (id) {
        const d = byId.get(id);
        H.ic.innerHTML = icon(d.icon, 16);
        H.root.style.setProperty('--c', d.color);
        H.name.innerHTML = esc(d.shortName || d.name);
      }
    }
    if (meter >= 0) {
      const mk = meter.toFixed(2);
      if (mk !== H.meterKey) {
        H.meterKey = mk;
        H.bar.style.transform = 'scaleX(' + mk + ')';
      }
    }
    if (val && H.val.textContent !== val) H.val.textContent = val;
  },

  stats() {
    return {
      current: this.current,
      active: this.active,
      owned: [...owned],
      fuel: +this.fuel.toFixed(3),
      state: G.player ? G.player.state : null,
      move: moveStats(),
      grapple: grappleStats(),
      drone: droneStats(),
      tools: toolsStats(),
    };
  },
});

export default gadgets;
