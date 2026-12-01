// MUGEN CITY — shops (G.shops, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `economy` module (keep the API). Shop TYPES are
// registered with their stock; `open()` shows the generic list panel and buying goes through
// `G.economy.spend`. A handful of placeholder shops are registered so the loop can be played.
//
//   G.shops.register({type, name, items:[{id, label, sub, price, icon, give, onBuy}], onBuy(item, shop)})
//   G.shops.open(poiOrType) → true when a shop panel opened
//   G.shops.buy(type, itemId) → true when bought        G.shops.types (Map), G.shops.current
// item.give: {item: id, n} | {weapon: id} | {health: n} | {armor: n} — handed out by the stub;
// item.onBuy(item) / shop.onBuy(item, shop) run afterwards (return false from shop.onBuy to veto
// BEFORE paying is not supported — check stock in `items` instead).

import { G, registerSystem, reportError } from '../core/game.js';

const types = new Map();

function deliver(item) {
  const g = item.give;
  if (!g) return;
  if (g.weapon && G.inventory) G.inventory.give(g.weapon, 1);
  if (g.item && G.inventory) G.inventory.give(g.item, g.n > 0 ? g.n : 1);
  if (g.health && G.player) G.player.heal(g.health);
  if (g.armor && G.player) G.player.addArmor(g.armor);
}

export const shops = registerSystem({
  name: 'shops',
  order: 82,
  stub: true,

  /** registered shop types: type → definition */
  types,
  /** the open shop definition or null */
  current: null,

  /** register({type, name, items, onBuy}) — adds / replaces a shop type. */
  register(def) {
    if (!def || !def.type) return;
    if (!Array.isArray(def.items)) def.items = [];
    types.set(def.type, def);
  },

  /** get(type) → shop definition or null. */
  get(type) {
    return types.get(type) || null;
  },

  /**
   * buy(type, itemId) → true when the item was paid for and delivered (`ui_buy` sound, money
   * toast); false when unknown or too expensive (`ui_error`).
   */
  buy(type, itemId) {
    const shop = types.get(type);
    const item = shop && shop.items.find((it) => it.id === itemId);
    if (!item || item.disabled) return false;
    const price = item.price > 0 ? item.price : 0;
    if (G.economy && !G.economy.spend(price, 'shop:' + type)) {
      if (G.audio) G.audio.play('ui_error');
      if (G.ui) G.ui.notify('お金が足りない', { type: 'bad', icon: 'yen' });
      return false;
    }
    try {
      deliver(item);
      if (typeof item.onBuy === 'function') item.onBuy(item);
      if (typeof shop.onBuy === 'function') shop.onBuy(item, shop);
    } catch (err) {
      reportError(err, 'shops', 'onBuy:' + type);
    }
    if (G.audio) G.audio.play('ui_buy');
    if (G.ui) G.ui.notify(item.label + ' を購入した', { type: 'good', icon: 'cart' });
    if (G.stats) G.stats.inc('purchases', 1);
    return true;
  },

  /** open(poiOrType) → true when the shop panel opened. Accepts a POI ({type, name}) or a type. */
  open(poiOrType) {
    const type = typeof poiOrType === 'string' ? poiOrType : poiOrType && poiOrType.type;
    const shop = types.get(type);
    if (!shop || !G.ui) {
      if (G.ui && type) G.ui.notify('この店はまだ準備中', { type: 'info', icon: 'cart' });
      return false;
    }
    this.current = shop;
    const title = (poiOrType && poiOrType.name) || shop.name || 'ショップ';
    const items = () =>
      shop.items.map((it) => ({
        label: it.label,
        sub: it.sub,
        price: it.price,
        icon: it.icon || 'cart',
        disabled: !!it.disabled || (G.economy ? !G.economy.canAfford(it.price || 0) : false),
        action: () => {
          this.buy(type, it.id);
          handle.setItems(items());
        },
      }));
    const handle = G.ui.listPanel({
      title,
      items: items(),
      empty: '商品がありません',
      onClose: () => {
        if (this.current === shop) this.current = null;
      },
    });
    return true;
  },

  init() {
    this.register({
      type: 'convenience_store',
      name: 'コンビニ「ムゲンマート」',
      items: [
        { id: 'onigiri', label: 'おにぎり', sub: '体力 +20', price: 150, icon: 'heart', give: { health: 20 } },
        { id: 'bento', label: '特製弁当', sub: '体力 +60', price: 580, icon: 'heart', give: { health: 60 } },
        { id: 'energy', label: 'エナジードリンク', sub: '体力 +35', price: 280, icon: 'bolt', give: { health: 35 } },
      ],
    });
    this.register({
      type: 'gun_shop',
      name: '銃砲店「鉄砲塚」',
      items: [
        { id: 'bat', label: 'バット', price: 3000, icon: 'weapon', give: { weapon: 'bat' } },
        { id: 'pistol', label: 'ピストル', sub: '弾薬つき', price: 25000, icon: 'weapon', give: { weapon: 'pistol' } },
        { id: 'shotgun', label: 'ショットガン', sub: '弾薬つき', price: 68000, icon: 'weapon', give: { weapon: 'shotgun' } },
        { id: 'armor', label: 'ボディアーマー', sub: 'アーマー +100', price: 40000, icon: 'shield', give: { armor: 100 } },
      ],
    });
    this.register({
      type: 'hospital',
      name: '病院',
      items: [{ id: 'treatment', label: '治療', sub: '体力を全回復', price: 2000, icon: 'heart', give: { health: 1000 } }],
    });
  },
});

export default shops;
