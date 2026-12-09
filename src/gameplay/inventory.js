// MUGEN CITY — inventory (G.inventory, ARCHITECTURE §11).
//
// Owned weapons + the equipped one, ammo as magazine (`clip`) + reserve per weapon, counted items
// with a catalogue (`ITEM_DEFS`: medkits, snacks, armor vest, repair kit, parachute, lockpicks,
// bait, fish, crops, collectibles, keys, phone) and `use(itemId)`, stack capacity rules, the
// weapon wheel (through G.weapons / G.ui.wheel), quick next / prev, save / load and the starting
// loadout (fists + phone). HUD data travels in `weapon:change`:
//   { weapon: {id, name, icon, ammo (total), mag (clip or null), reserve}, id, def, prev }
// `ammo(id)` is the total (clip + reserve) so badges / HUD keep working; `clip(id)` is the
// magazine (null for belt-fed / ammo-less weapons).

import { G, registerSystem, reportError } from '../core/game.js';

const items = new Map();
const ammo = Object.create(null); // reserve rounds per weapon id
const clips = Object.create(null); // rounds in the magazine per weapon id
const weapons = ['fist'];
const pickupEvent = { item: null };
const useEvent = { item: null, count: 0 };
const changeEvent = { weapon: { id: 'fist', name: '素手', icon: 'w_fist', ammo: Infinity, mag: null, reserve: 0 }, id: 'fist', def: null, prev: 'fist' };
const invEvent = { id: '', count: 0, delta: 0 };
const AMMO_CAP = 9999;

function weaponDef(id) {
  const W = G.weapons;
  return W && W.defs ? W.defs[id] || null : null;
}
function hasMag(def) {
  return !!(def && def.mag > 0);
}
function heal(p, n) {
  if (!p) return false;
  if (p.health >= (p.maxHealth || 100)) return false;
  if (typeof p.heal === 'function') p.heal(n);
  else p.health = Math.min(p.maxHealth || 100, p.health + n);
  if (G.particles) G.particles.emit('heal', p.pos, { count: 10, scale: 0.9 });
  return true;
}
function eat(p, n, text) {
  if (!heal(p, n)) {
    if (G.ui && G.ui.notify) G.ui.notify('体力は満タンだ', { icon: 'medkit', type: 'info', duration: 1.4 });
    return false;
  }
  if (p.stamina !== undefined && p.maxStamina) p.stamina = Math.min(p.maxStamina, p.stamina + n * 0.5);
  if (G.audio) G.audio.play('ui_buy', { volume: 0.4 });
  if (G.ui && G.ui.notify) G.ui.notify(text + ' 体力 +' + n, { icon: 'bowl', type: 'good', duration: 1.5 });
  return true;
}

/**
 * ITEM_DEFS[id] = {id, name (JP), icon, stack (max count), price (¥, 0 = not for sale), sell (¥),
 * category 'heal'|'food'|'gear'|'misc'|'collect', desc, use(player) → boolean | undefined (no use)}
 */
export const ITEM_DEFS = {
  phone: { id: 'phone', name: 'スマートフォン', icon: 'phone', stack: 1, price: 0, category: 'gear', desc: '地図・ミッション・連絡先' },
  medkit: { id: 'medkit', name: '救急キット', icon: 'medkit', stack: 5, price: 1500, category: 'heal', desc: '体力を60回復', use: (p) => eat(p, 60, '応急処置') },
  onigiri: { id: 'onigiri', name: 'おにぎり', icon: 'bowl', stack: 10, price: 180, category: 'food', desc: '体力を15回復', use: (p) => eat(p, 15, 'おにぎり') },
  bento: { id: 'bento', name: 'のり弁当', icon: 'bowl', stack: 5, price: 620, category: 'food', desc: '体力を35回復', use: (p) => eat(p, 35, '弁当') },
  ramune: { id: 'ramune', name: 'ラムネ', icon: 'glass', stack: 10, price: 130, category: 'food', desc: '体力を8回復、スタミナ回復', use: (p) => eat(p, 8, 'ラムネ') },
  can: { id: 'can', name: '缶ジュース', icon: 'vending', stack: 10, price: 120, category: 'food', desc: '体力を6回復', use: (p) => eat(p, 6, 'ジュース') },
  coffee: { id: 'coffee', name: '缶コーヒー', icon: 'coffee', stack: 10, price: 140, category: 'food', desc: '体力を5回復', use: (p) => eat(p, 5, 'コーヒー') },
  armor_vest: {
    id: 'armor_vest', name: '防弾ベスト', icon: 'shield', stack: 3, price: 4500, category: 'gear', desc: 'アーマー +50',
    use: (p) => {
      if (!p || (p.armor || 0) >= 100) {
        if (G.ui && G.ui.notify) G.ui.notify('アーマーは満タンだ', { icon: 'shield', type: 'info', duration: 1.4 });
        return false;
      }
      if (typeof p.addArmor === 'function') p.addArmor(50);
      else p.armor = Math.min(100, (p.armor || 0) + 50);
      if (G.audio) G.audio.play('ui_buy', { volume: 0.5 });
      if (G.ui && G.ui.notify) G.ui.notify('防弾ベストを装着 アーマー +50', { icon: 'shield', type: 'good', duration: 1.6 });
      return true;
    },
  },
  repair_kit: {
    id: 'repair_kit', name: '修理キット', icon: 'gear', stack: 3, price: 2800, category: 'gear', desc: '乗っている車を修理',
    use: (p) => {
      let v = p && p.vehicle;
      if (!v && G.vehicles && G.vehicles.nearest) v = G.vehicles.nearest(p.pos, 4.5);
      if (!v || typeof v.repair !== 'function') {
        if (G.ui && G.ui.notify) G.ui.notify('近くに修理できる車がない', { icon: 'gear', type: 'info', duration: 1.6 });
        return false;
      }
      v.repair();
      if (G.particles) G.particles.emit('spark', v.pos, { count: 12, scale: 1 });
      if (G.audio) G.audio.play('hit_metal', { pos: v.pos, volume: 0.6 });
      if (G.ui && G.ui.notify) G.ui.notify((v.def && v.def.name ? v.def.name : '車') + 'を修理した', { icon: 'gear', type: 'good', duration: 1.6 });
      return true;
    },
  },
  parachute: { id: 'parachute', name: 'パラシュート', icon: 'parachute', stack: 1, price: 5000, category: 'gear', desc: '高所から降下できる' },
  lockpick: { id: 'lockpick', name: 'ピッキングツール', icon: 'key', stack: 10, price: 800, category: 'gear', desc: '鍵のかかった車を開ける' },
  bait: { id: 'bait', name: '釣りエサ', icon: 'fish', stack: 20, price: 60, category: 'misc', desc: '釣りに使う' },
  fish: { id: 'fish', name: '魚', icon: 'fish', stack: 20, price: 0, sell: 320, category: 'food', desc: '新鮮な魚。食べると体力10回復', use: (p) => eat(p, 10, '刺身') },
  coconut: { id: 'coconut', name: 'ココナッツ', icon: 'bowl', stack: 10, price: 0, sell: 150, category: 'food', desc: '体力を10回復', use: (p) => eat(p, 10, 'ココナッツ') },
  kaki: { id: 'kaki', name: '柿', icon: 'bowl', stack: 20, price: 0, sell: 90, category: 'food', desc: '体力を6回復', use: (p) => eat(p, 6, '柿') },
  rice: { id: 'rice', name: '米', icon: 'bowl', stack: 30, price: 0, sell: 120, category: 'misc', desc: '収穫した米' },
  cabbage: { id: 'cabbage', name: 'キャベツ', icon: 'bowl', stack: 20, price: 0, sell: 100, category: 'food', desc: '体力を5回復', use: (p) => eat(p, 5, 'キャベツ') },
  corn: { id: 'corn', name: 'トウモロコシ', icon: 'bowl', stack: 20, price: 0, sell: 110, category: 'food', desc: '体力を6回復', use: (p) => eat(p, 6, 'トウモロコシ') },
  collectible: { id: 'collectible', name: '招き猫', icon: 'cat', stack: 999, price: 0, category: 'collect', desc: '島じゅうに隠された金運の招き猫。10 匹ごとにごほうび' },
  key: { id: 'key', name: '鍵', icon: 'key', stack: 99, price: 0, category: 'misc', desc: 'どこかの鍵' },
  camera_film: { id: 'camera_film', name: 'フィルム', icon: 'camera', stack: 20, price: 300, category: 'misc', desc: 'フォトモード用' },
  spray_can: { id: 'spray_can', name: 'スプレー缶', icon: 'spray', stack: 10, price: 400, category: 'misc', desc: '落書き用' },
};

function emitChange(self, prev) {
  const id = self.current;
  const def = weaponDef(id);
  const w = changeEvent.weapon;
  w.id = id;
  w.name = def ? def.name : id === 'fist' ? '素手' : id;
  w.icon = def ? def.icon : 'w_fist';
  w.ammo = self.ammo(id);
  w.mag = self.clip(id);
  w.reserve = self.reserve(id);
  changeEvent.id = id;
  changeEvent.def = def;
  changeEvent.prev = prev;
  G.events.emit('weapon:change', changeEvent);
}
function emitInv(id, count, delta) {
  invEvent.id = id;
  invEvent.count = count;
  invEvent.delta = delta;
  G.events.emit('inventory:change', invEvent);
}

export const inventory = registerSystem({
  name: 'inventory',
  order: 77,

  /** owned weapon ids (always contains 'fist'; do not mutate) */
  weapons,
  /** equipped weapon id */
  current: 'fist',
  /** item id → count (do not mutate) */
  items,
  /** item catalogue */
  itemDefs: ITEM_DEFS,

  /**
   * give(itemId, n=1) → new count. Weapon ids add the weapon (first time: a full magazine +
   * `def.ammo` reserve; again: `def.ammo × n` reserve), `ammo_<weaponId>` adds reserve ammo,
   * everything else is a counted item (capped at its `stack`). Emits `item:pickup`.
   */
  give(id, n = 1) {
    if (!id) return 0;
    const count = Math.max(1, Math.round(Number(n) || 1));
    let total;
    const def = weaponDef(id);
    if (def) {
      if (weapons.indexOf(id) < 0) {
        weapons.push(id);
        if (hasMag(def)) clips[id] = def.mag;
        if (def.ammo > 0) this.addAmmo(id, def.ammo * count - (hasMag(def) ? Math.min(def.mag, def.ammo) : 0));
        emitInv(id, 1, 1);
      } else if (def.ammo > 0) this.addAmmo(id, def.ammo * count);
      total = 1;
    } else if (id.indexOf('ammo_') === 0) {
      total = this.addAmmo(id.slice(5), count);
    } else {
      const idef = ITEM_DEFS[id];
      const cap = idef && idef.stack > 0 ? idef.stack : 99;
      const have = items.get(id) || 0;
      total = Math.min(cap, have + count);
      items.set(id, total);
      emitInv(id, total, total - have);
    }
    pickupEvent.item = { id, count };
    G.events.emit('item:pickup', pickupEvent);
    return total;
  },

  /** has(id, n=1) → owns the weapon / at least n of the item */
  has(id, n = 1) {
    if (weapons.indexOf(id) >= 0) return true;
    return (items.get(id) || 0) >= n;
  },

  /** count(id) → items held (1 for an owned weapon) */
  count(id) {
    if (weapons.indexOf(id) >= 0) return 1;
    return items.get(id) || 0;
  },

  /** capacity(id) → max stack of an item (Infinity for weapons' ammo cap see maxAmmo) */
  capacity(id) {
    const idef = ITEM_DEFS[id];
    if (idef) return idef.stack > 0 ? idef.stack : 99;
    const def = weaponDef(id);
    if (def) return def.maxAmmo > 0 ? def.maxAmmo : AMMO_CAP;
    return 99;
  },

  /** remove(id, n=1) → true when removed (weapons are dropped entirely; 'fist' stays) */
  remove(id, n = 1) {
    const wi = weapons.indexOf(id);
    if (wi >= 0) {
      if (id === 'fist') return false;
      weapons.splice(wi, 1);
      delete ammo[id];
      delete clips[id];
      emitInv(id, 0, -1);
      if (this.current === id) this.equip('fist');
      return true;
    }
    const have = items.get(id) || 0;
    const take = Math.max(1, Math.round(Number(n) || 1));
    if (have < take) return false;
    if (have === take) items.delete(id);
    else items.set(id, have - take);
    emitInv(id, have - take, -take);
    return true;
  },

  /**
   * use(itemId) → true when the item was used (consumables are removed). Unknown items or items
   * without an effect return false.
   */
  use(id) {
    const idef = ITEM_DEFS[id];
    if (!idef || typeof idef.use !== 'function' || !this.has(id)) return false;
    let ok = false;
    try {
      ok = idef.use(G.player) !== false;
    } catch (err) {
      reportError(err, 'inventory', 'use');
      return false;
    }
    if (!ok) return false;
    this.remove(id, 1);
    useEvent.item = id;
    useEvent.count = items.get(id) || 0;
    G.events.emit('item:use', useEvent);
    return true;
  },

  /**
   * registerItem(def) → def — adds (or replaces) an item definition so shops / missions can sell
   * and give it: {id, name (JP), icon, stack, price (¥), sell (¥), category, desc, use(player) →
   * boolean}. Unknown ids given before registration are kept as plain counted items.
   */
  registerItem(def) {
    if (!def || typeof def.id !== 'string' || !def.id) return null;
    const d = Object.assign({ name: def.id, icon: 'gem', stack: 99, price: 0, category: 'misc', desc: '' }, def);
    ITEM_DEFS[d.id] = d;
    return d;
  },

  /** sellPrice(id) → ¥ a pawn shop pays (def.sell, else 40 % of the price), 0 when unsellable */
  sellPrice(id) {
    const idef = ITEM_DEFS[id];
    if (!idef) return 0;
    if (idef.sell > 0) return idef.sell;
    return idef.price > 0 ? Math.round(idef.price * 0.4) : 0;
  },

  /** list() → [{id, name, icon, count, def}] items held (for panels) */
  list() {
    const out = [];
    for (const [id, count] of items) {
      const idef = ITEM_DEFS[id];
      out.push({ id, name: idef ? idef.name : id, icon: idef ? idef.icon : 'gem', count, def: idef || null, usable: !!(idef && idef.use) });
    }
    return out;
  },

  /** equip(id) → true when owned and now equipped. Emits `weapon:change`. */
  equip(id) {
    if (weapons.indexOf(id) < 0) return false;
    if (this.current === id) return true;
    const prev = this.current;
    this.current = id;
    emitChange(this, prev);
    return true;
  },

  /** next() / prev() — cycle through the owned weapons */
  next() {
    const i = weapons.indexOf(this.current);
    this.equip(weapons[(i + 1) % weapons.length]);
    return this.current;
  },
  prev() {
    const i = weapons.indexOf(this.current);
    this.equip(weapons[(i - 1 + weapons.length) % weapons.length]);
    return this.current;
  },

  /** openWheel() → wheel handle | null (G.weapons owns it) */
  openWheel() {
    return G.weapons && typeof G.weapons.openWheel === 'function' ? G.weapons.openWheel() : null;
  },

  /** ammo(id = current) → clip + reserve (Infinity for weapons that need none) */
  ammo(id) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (def && !(def.ammo > 0)) return Infinity;
    return (ammo[key] || 0) + (clips[key] || 0);
  },

  /** clip(id = current) → rounds in the magazine, or null for belt-fed / ammo-less weapons */
  clip(id) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (!hasMag(def)) return null;
    return clips[key] || 0;
  },

  /** reserve(id = current) → rounds outside the magazine */
  reserve(id) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (def && !(def.ammo > 0)) return Infinity;
    return ammo[key] || 0;
  },

  /** needsReload(id = current) → magazine not full and the weapon has a magazine */
  needsReload(id) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (!hasMag(def)) return false;
    return (clips[key] || 0) < def.mag;
  },

  /** fillMag(id = current) → rounds moved from the reserve into the magazine */
  fillMag(id) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (!hasMag(def)) return 0;
    const have = clips[key] || 0;
    const want = def.mag - have;
    if (want <= 0) return 0;
    const infinite = !!(G.sandbox && G.sandbox.cheats && G.sandbox.cheats.infiniteAmmo);
    const take = infinite ? want : Math.min(want, ammo[key] || 0);
    if (take <= 0) return 0;
    clips[key] = have + take;
    if (!infinite) ammo[key] = (ammo[key] || 0) - take;
    if (key === this.current) emitChange(this, this.current);
    return take;
  },

  /** canFire(id = current) → a round is available in the magazine (or the reserve for belt-fed) */
  canFire(id) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (!def || !(def.ammo > 0)) return true;
    if (G.sandbox && G.sandbox.cheats && G.sandbox.cheats.infiniteAmmo) return true;
    return hasMag(def) ? (clips[key] || 0) > 0 : (ammo[key] || 0) > 0;
  },

  /** addAmmo(id, n) → new total (clip + reserve), reserve capped at `def.maxAmmo` */
  addAmmo(id, n) {
    const def = weaponDef(id);
    const cap = def && def.maxAmmo > 0 ? def.maxAmmo : AMMO_CAP;
    const before = ammo[id] || 0;
    const v = Math.max(0, Math.min(cap, before + Math.round(Number(n) || 0)));
    ammo[id] = v;
    if (v !== before) emitInv(id, v, v - before);
    if (id === this.current) emitChange(this, this.current);
    return v + (clips[id] || 0);
  },

  /**
   * useAmmo(id = current, n=1) → true when the rounds were available (and consumed): from the
   * magazine for weapons with one, else from the reserve. Always true for weapons without ammo
   * and with the `infiniteAmmo` cheat.
   */
  useAmmo(id, n = 1) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (def && !(def.ammo > 0)) return true;
    if (G.sandbox && G.sandbox.cheats && G.sandbox.cheats.infiniteAmmo) return true;
    if (hasMag(def)) {
      const have = clips[key] || 0;
      if (have < n) return false;
      clips[key] = have - n;
    } else {
      const have = ammo[key] || 0;
      if (have < n) return false;
      ammo[key] = have - n;
    }
    if (key === this.current) emitChange(this, this.current);
    return true;
  },

  /** clear() — back to bare hands and no items (starting loadout re-added by `game:new`) */
  clear() {
    items.clear();
    for (const k in ammo) delete ammo[k];
    for (const k in clips) delete clips[k];
    weapons.length = 0;
    weapons.push('fist');
    if (this.current !== 'fist') {
      const prev = this.current;
      this.current = 'fist';
      emitChange(this, prev);
    }
  },

  /** startingLoadout() — fists + phone */
  startingLoadout() {
    if (!items.has('phone')) items.set('phone', 1);
  },

  /** snapshot() → plain save data */
  snapshot() {
    return { items: Array.from(items.entries()), ammo: Object.assign({}, ammo), clips: Object.assign({}, clips), weapons: weapons.slice(), current: this.current };
  },

  /** restore(data) */
  restore(d) {
    if (!d) return;
    this.clear();
    if (Array.isArray(d.items)) d.items.forEach((e) => e && e[0] && items.set(e[0], Math.max(0, Number(e[1]) || 0)));
    if (d.ammo) for (const k in d.ammo) ammo[k] = Math.max(0, Number(d.ammo[k]) || 0);
    if (d.clips) for (const k in d.clips) clips[k] = Math.max(0, Number(d.clips[k]) || 0);
    if (Array.isArray(d.weapons)) d.weapons.forEach((id) => typeof id === 'string' && weapons.indexOf(id) < 0 && weapons.push(id));
    this.startingLoadout();
    if (d.current && weapons.indexOf(d.current) >= 0) this.equip(d.current);
    else emitChange(this, this.current);
  },

  init() {
    G.save.register('inventory', {
      save: () => this.snapshot(),
      load: (d) => this.restore(d),
    });
    G.events.on('game:new', () => {
      this.clear();
      this.startingLoadout();
    });
    // tests (smoke harness, between scenarios): back to the new-game loadout — fists equipped,
    // phone, no other weapons / items / ammo
    G.events.on('debug:resetState', () => {
      try {
        if (G.weapons && G.weapons.reloading && typeof G.weapons.cancelReload === 'function') G.weapons.cancelReload();
        this.clear();
        this.startingLoadout();
      } catch (err) {
        reportError(err, 'inventory', 'resetState');
      }
    });
    this.startingLoadout();
  },
});

export default inventory;
