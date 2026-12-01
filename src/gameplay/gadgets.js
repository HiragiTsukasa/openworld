// MUGEN CITY — gadgets (G.gadgets, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `sandbox` module (keep the API). Bookkeeping only:
// which gadgets the player owns, which one is equipped, and the `gadget` button toggling its
// `active` flag. The gadgets do not move the player yet (jetpack / grapple / glider / parachute
// states belong to the real module).
//
//   G.gadgets.equip(id) → bool, G.gadgets.unequip(), G.gadgets.current (id | null), G.gadgets.active
//   G.gadgets.unlock(id), G.gadgets.owned (Set), G.gadgets.list [{id, name}], G.gadgets.use() → bool
// Events: `gadget:change {id, prev}`, `gadget:use {id, active}`.

import { G, registerSystem } from '../core/game.js';

const LIST = [
  { id: 'jetpack', name: 'ジェットパック' },
  { id: 'grapple', name: 'グラップルフック' },
  { id: 'glider', name: 'グライダー' },
  { id: 'parachute', name: 'パラシュート' },
  { id: 'gravity_gun', name: 'グラビティガン' },
  { id: 'flashlight', name: 'ライト' },
];
const byId = new Map(LIST.map((g) => [g.id, g]));
const owned = new Set(LIST.map((g) => g.id));

export const gadgets = registerSystem({
  name: 'gadgets',
  order: 89,
  stub: true,

  list: LIST,
  /** owned gadget ids (the stub starts with everything unlocked) */
  owned,
  /** equipped gadget id or null */
  current: null,
  /** true while the equipped gadget is switched on */
  active: false,

  /** get(id) → {id, name} or null. */
  get(id) {
    return byId.get(id) || null;
  },

  /** unlock(id) → true for a known gadget. */
  unlock(id) {
    if (!byId.has(id)) return false;
    owned.add(id);
    return true;
  },

  /** equip(id) → true when the gadget is known, owned and now equipped. */
  equip(id) {
    if (!byId.has(id) || !owned.has(id)) return false;
    if (this.current === id) return true;
    const prev = this.current;
    this.current = id;
    this.active = false;
    G.events.emit('gadget:change', { id, prev });
    return true;
  },

  /** unequip() */
  unequip() {
    if (this.current === null) return;
    const prev = this.current;
    this.current = null;
    this.active = false;
    G.events.emit('gadget:change', { id: null, prev });
  },

  /** next() → id of the newly equipped gadget (cycles through the owned ones, then none). */
  next() {
    const ids = LIST.filter((g) => owned.has(g.id)).map((g) => g.id);
    const i = ids.indexOf(this.current);
    if (i + 1 >= ids.length) this.unequip();
    else this.equip(ids[i + 1]);
    return this.current;
  },

  /** use() → true when a gadget is equipped (toggles `active`, emits `gadget:use`). */
  use() {
    if (!this.current) return false;
    this.active = !this.active;
    G.events.emit('gadget:use', { id: this.current, active: this.active });
    return true;
  },

  update() {
    const p = G.player;
    if (!p || p.state !== 'foot' || !G.input.btn('gadget').pressed) return;
    if (!this.current) {
      const id = this.next();
      if (G.ui && id) G.ui.notify('ガジェット: ' + byId.get(id).name, { icon: 'gadget', duration: 2 });
    } else if (this.use() && G.ui) {
      G.ui.notify(byId.get(this.current).name + (this.active ? ' オン' : ' オフ') + '(準備中)', { icon: 'gadget', duration: 1.6 });
    }
  },
});

export default gadgets;
