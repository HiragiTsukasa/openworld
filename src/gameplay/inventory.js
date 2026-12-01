// MUGEN CITY — inventory (G.inventory, ARCHITECTURE §11).
//
// FOUNDATION STUB — to be replaced by the `combat` module (keep the API). Working item counts,
// owned weapons, the equipped weapon and ammo pools; persisted in the save game.

import { G, registerSystem } from '../core/game.js';

const items = new Map();
const ammo = Object.create(null);
const weapons = ['fist'];
const pickupEvent = { item: null };
const weaponEvent = { weapon: 'fist', def: null };

function weaponDef(id) {
  const W = G.weapons;
  return W && W.defs ? W.defs[id] || null : null;
}

function emitWeapon(self) {
  weaponEvent.weapon = self.current;
  weaponEvent.def = weaponDef(self.current);
  G.events.emit('weapon:change', weaponEvent);
}

export const inventory = registerSystem({
  name: 'inventory',
  order: 77,
  stub: true,

  /** owned weapon ids (always contains 'fist'; do not mutate) */
  weapons,
  /** equipped weapon id */
  current: 'fist',
  /** item id → count (do not mutate) */
  items,

  /**
   * give(itemId, n=1) → new count. Weapon ids add the weapon (plus its default ammo, `n` times),
   * `ammo_<weaponId>` adds ammo, everything else is a counted item. Emits `item:pickup`.
   * @param {string} id
   * @param {number} [n]
   * @returns {number}
   */
  give(id, n = 1) {
    if (!id) return 0;
    const count = Math.max(1, Math.round(Number(n) || 1));
    let total;
    const def = weaponDef(id);
    if (def) {
      if (weapons.indexOf(id) < 0) weapons.push(id);
      if (def.ammo > 0) this.addAmmo(id, def.ammo * count);
      total = 1;
    } else if (id.indexOf('ammo_') === 0) {
      total = this.addAmmo(id.slice(5), count);
    } else {
      total = (items.get(id) || 0) + count;
      items.set(id, total);
    }
    pickupEvent.item = { id, count };
    G.events.emit('item:pickup', pickupEvent);
    return total;
  },

  /**
   * has(id, n=1) → true when the player owns the weapon / at least n of the item.
   * @param {string} id
   * @param {number} [n]
   * @returns {boolean}
   */
  has(id, n = 1) {
    if (weapons.indexOf(id) >= 0) return true;
    return (items.get(id) || 0) >= n;
  },

  /**
   * count(id) → number of items (1 for an owned weapon).
   * @param {string} id
   * @returns {number}
   */
  count(id) {
    if (weapons.indexOf(id) >= 0) return 1;
    return items.get(id) || 0;
  },

  /**
   * remove(id, n=1) → true when removed (weapons are dropped entirely; 'fist' stays).
   * @param {string} id
   * @param {number} [n]
   * @returns {boolean}
   */
  remove(id, n = 1) {
    const wi = weapons.indexOf(id);
    if (wi >= 0) {
      if (id === 'fist') return false;
      weapons.splice(wi, 1);
      delete ammo[id];
      if (this.current === id) this.equip('fist');
      return true;
    }
    const have = items.get(id) || 0;
    const take = Math.max(1, Math.round(Number(n) || 1));
    if (have < take) return false;
    if (have === take) items.delete(id);
    else items.set(id, have - take);
    return true;
  },

  /**
   * equip(id) → true when the weapon is owned and now equipped. Emits `weapon:change`.
   * @param {string} id
   * @returns {boolean}
   */
  equip(id) {
    if (weapons.indexOf(id) < 0) return false;
    if (this.current === id) return true;
    this.current = id;
    emitWeapon(this);
    return true;
  },

  /** next() / prev() — cycle through the owned weapons. */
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

  /**
   * ammo(id = current) → rounds left (Infinity for weapons that need none).
   * @param {string} [id]
   * @returns {number}
   */
  ammo(id) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (def && !(def.ammo > 0)) return Infinity;
    return ammo[key] || 0;
  },

  /**
   * addAmmo(id, n) → new amount (capped at 9999).
   * @param {string} id
   * @param {number} n
   * @returns {number}
   */
  addAmmo(id, n) {
    const v = Math.max(0, Math.min(9999, (ammo[id] || 0) + Math.round(Number(n) || 0)));
    ammo[id] = v;
    return v;
  },

  /**
   * useAmmo(id = current, n=1) → true when the rounds were available (and consumed). Always
   * true for weapons without ammo and with the `infiniteAmmo` cheat.
   * @param {string} [id]
   * @param {number} [n]
   * @returns {boolean}
   */
  useAmmo(id, n = 1) {
    const key = id || this.current;
    const def = weaponDef(key);
    if (def && !(def.ammo > 0)) return true;
    if (G.sandbox && G.sandbox.cheats && G.sandbox.cheats.infiniteAmmo) return true;
    const have = ammo[key] || 0;
    if (have < n) return false;
    ammo[key] = have - n;
    return true;
  },

  /** clear() — back to bare hands and no items. */
  clear() {
    items.clear();
    for (const k in ammo) delete ammo[k];
    weapons.length = 0;
    weapons.push('fist');
    if (this.current !== 'fist') {
      this.current = 'fist';
      emitWeapon(this);
    }
  },

  init() {
    G.save.register('inventory', {
      save: () => ({ items: Array.from(items.entries()), ammo: Object.assign({}, ammo), weapons: weapons.slice(), current: this.current }),
      load: (d) => {
        if (!d) return;
        this.clear();
        if (Array.isArray(d.items)) d.items.forEach((e) => items.set(e[0], Number(e[1]) || 0));
        if (d.ammo) for (const k in d.ammo) ammo[k] = Number(d.ammo[k]) || 0;
        if (Array.isArray(d.weapons)) d.weapons.forEach((id) => weapons.indexOf(id) < 0 && weapons.push(id));
        if (d.current) this.equip(d.current);
      },
    });
    G.events.on('game:new', () => this.clear());
  },
});

export default inventory;
