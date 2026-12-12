// MUGEN CITY — shops & services (G.shops, ARCHITECTURE §16). Module `economy`.
// See docs/api/economy.md.
//
// * Registry: `register({type, name, icon, items | tabs | open(poi, payload), hours, onBuy})`,
//   `open(poiOrType, payload?)`, `buy(type, itemId, {poi, qty})`, `sell(itemId, n, {poi})`.
//   Every POI type with a business gets a catalogue (eco_catalog.js) or a custom screen:
//   konbini (+ shoplifting, produce buy-back), restaurants / bars (meals with buffs, drinks →
//   drunk sway), gun shop (tiers by progress, ammo, armour), clothing (wardrobe + 3D preview),
//   barber, car / boat / aircraft dealers, mod garage, paint shop, fuel pumps, pawn shop, farm /
//   fish market, bank counter, ATMs, hospital, police counter, hotel, gym, arcade, casino.
// * Landmark interiors call `open(poi)` from their counter `shop` entity, garages / pumps call
//   `open(poi, servicePayload)`. Other shop POIs (restaurant, bar, barber, gym, pawn, arcade,
//   hotel, safehouse, marina, hangar, farm, taxi office …) get entrance markers (entity type
//   'marker' streamed around the player) with 入る-style interactions, opening hours and a
//   greeter / clerk NPC; safehouse and business actions come from G.economy.properties.
// * Robbery: aiming a gun at a clerk / teller starts a hold-up (cash every second while you keep
//   aiming, alarm, police reports, witnesses through `crime`); a dead clerk leaves the shop
//   unattended (looting is theft). Events: `shop:open {poi, type}`, `shop:purchase {shop, item,
//   price, poi}`, `shop:robbery {poi, stage: 'start'|'alarm'|'end', amount}`.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { yen, toast, sfx, floatAt, entranceOf, wealthOf, isOpenAt, hoursLabel, randInt, gameHours, ecoHint } from './eco_util.js';
import { CATALOG, EXTRA_ITEMS, EXTRA_USES, GUN_TIERS, TIER_LEVEL, TIER_MISSIONS, gunTierUnlocked, deliver } from './eco_catalog.js';
import { openDealer, openModGarage, openPaintShop, openFuel, serviceOpenFor, vehicleShop } from './eco_vehicle.js';
import { style } from './eco_style.js';
import { VEHICLE_DEFS } from '../entities/vehicles/defs.js';
import { games } from './eco_games.js';

const types = new Map();

// ------------------------------------------------------------------------------------------------
// road dealer presentation: karts are listed after the real cars, compact tab labels so every
// class tab fits the panel width (the showroom itself is eco_vehicle.openDealer)
// ------------------------------------------------------------------------------------------------

const DEALER_TAB_LABEL = { car: '車', bike: '二輪', truck: '大型', bus: '大型', bicycle: '二輪' };
const isKartId = (id) => {
  const d = id && VEHICLE_DEFS[id];
  return !!d && (d.engine === 'kart' || /kart/.test(String(id)));
};

/** arrangeDealerTabs(spec) — in place: kart rows after the cars, short tab labels */
export function arrangeDealerTabs(spec, poi) {
  if (!spec || !Array.isArray(spec.tabs)) return spec;
  // bicycles join the motorbikes (二輪), buses the trucks (大型), so every tab fits the panel width
  const merge = (into, from) => {
    const a = spec.tabs.find((t) => t.id === into);
    const b = spec.tabs.find((t) => t.id === from);
    if (a && b && Array.isArray(a.items) && Array.isArray(b.items)) {
      a.items = a.items.concat(b.items);
      spec.tabs.splice(spec.tabs.indexOf(b), 1);
    }
  };
  merge('bike', 'bicycle');
  merge('truck', 'bus');
  const disc = discountBadge(poi);
  for (const t of spec.tabs) {
    if (disc && Array.isArray(t.items)) for (const it of t.items) if (it && !it.badge && it.price > 0) it.badge = disc;
    if (DEALER_TAB_LABEL[t.id]) t.label = DEALER_TAB_LABEL[t.id];
    if (!Array.isArray(t.items) || t.items.length < 2) continue;
    const cars = [];
    const karts = [];
    for (const it of t.items) (isKartId(it && it.id) ? karts : cars).push(it);
    for (const it of karts) if (typeof it.sub === 'string') it.sub = it.sub.replace('乗用車', 'カート');
    if (karts.length && cars.length) t.items = cars.concat(karts);
  }
  return spec;
}

/** the road dealer (eco_vehicle.openDealer) with the presentation above applied to its list */
function openRoadDealer(poi) {
  const U = G.ui;
  if (!U || typeof U.listPanel !== 'function') return openDealer(poi, 'road');
  const orig = U.listPanel;
  U.listPanel = function (spec, ...rest) {
    U.listPanel = orig;
    try {
      arrangeDealerTabs(spec, poi);
    } catch (err) {
      reportError(err, 'economy', 'dealer.tabs');
    }
    return orig.call(this, spec, ...rest);
  };
  try {
    return openDealer(poi, 'road');
  } finally {
    if (U.listPanel !== orig) U.listPanel = orig;
  }
}

/** entrance marker POI types → {label, icon, open (shop type), preset (greeter), hours} */
const ENTRANCES = {
  restaurant: { label: '食事する', icon: 'bowl', preset: 'chef' },
  bar: { label: '飲みに入る', icon: 'glass', preset: 'night' },
  barber: { label: '髪を切る', icon: 'scissors', preset: 'clerk', hours: [9, 20] },
  gym: { label: 'トレーニング', icon: 'dumbbell', preset: 'jogger', hours: [6, 23] },
  pawn_shop: { label: '質屋に入る', icon: 'pawn', preset: 'clerk' },
  arcade: { label: 'ゲームで遊ぶ', icon: 'gamepad', preset: 'student', hours: [10, 2] },
  hotel: { label: 'チェックイン', icon: 'bed', preset: 'business_f' },
  marina: { label: 'マリンショップ', icon: 'boat', preset: 'worker' },
  hangar: { label: '航空機を見る', icon: 'plane', preset: 'pilot' },
  farm: { label: '直売所', icon: 'barn', preset: 'farmer', hours: [6, 19], open: 'market' },
  safehouse: { label: null, icon: 'home' },
  taxi_stand: { label: null, icon: 'taxi', bizOnly: true },
  mod_garage: { label: null, icon: 'wrench', bizOnly: true },
  gas_station: { label: null, icon: 'fuel', bizOnly: true },
};
const ENTRANCE_R = 140;
const ENTRANCE_DROP = 185;
const CLERK_R = 48;
const CLERK_DROP = 85;
const MAX_GREETERS = 3;

const entrances = new Map(); // poi.id → entity
const greeters = new Map(); // poi.id → npc
let scanT = 0;
let previewCh = null;

// robbery state
const ROB_CHUNKS = 8;
let rob = null;
const robCooldown = new Map(); // poi.id → game time when the register is full again
let robScanT = 0;
const _fwd = new THREE.Vector3();
const _to = new THREE.Vector3();

function shopTypeOf(poi) {
  if (!poi) return null;
  if (typeof poi === 'string') return poi;
  const e = ENTRANCES[poi.type];
  return (e && e.open) || poi.type;
}

function hoursOf(poi) {
  const t = shopTypeOf(poi);
  const def = types.get(t);
  const e = poi && ENTRANCES[poi.type];
  return (e && e.hours) || (def && def.hours) || null;
}

function curHour() {
  return G.time ? G.time.hour : 12;
}

/** the shopkeeper NPC of a POI: landmark interior clerk or our greeter */
function clerkOf(poi) {
  if (!poi) return null;
  const I = G.interiors;
  if (I && I.forPoi) {
    try {
      const defs = I.forPoi(poi) || [];
      for (const d of defs) if (d && d.clerkNpc) return d.clerkNpc;
    } catch (_) {
      /* ignore */
    }
  }
  const gr = greeters.get(poi.id);
  if (gr) return gr;
  // any other live NPC working this counter (scripted clerks: isClerk + workplace)
  const E = G.entities;
  if (E && typeof E.query === 'function' && Number.isFinite(poi.x)) {
    clerkHits.length = 0;
    clerkAt.x = poi.x;
    clerkAt.y = poi.y || 0;
    clerkAt.z = poi.z;
    try {
      E.query(clerkAt, 40, isClerkFor, clerkHits);
    } catch (_) {
      clerkHits.length = 0;
    }
    for (const n of clerkHits) if (n.workplace && n.workplace.id === poi.id) return n;
  }
  return null;
}
const clerkHits = [];
const clerkAt = { x: 0, y: 0, z: 0 };
const isClerkFor = (e) => !!(e && e.isClerk && e.alive !== false && e.workplace);

function poiPrice(base, poi, kind) {
  const E = G.economy;
  return E && E.price ? E.price(base, { poi: poi && typeof poi === 'object' ? poi : null, kind }) : base;
}

// ------------------------------------------------------------------------------------------------
// generic list shop
// ------------------------------------------------------------------------------------------------

/** 割引 badge text when the shop's district gives the hero discount (G.economy.discountAt) */
function discountBadge(poi) {
  const E = G.economy;
  const d = E && typeof E.discountAt === 'function' && poi && typeof poi === 'object' ? E.discountAt(poi) : 0;
  return d >= 0.01 ? '割引 ' + Math.round(d * 100) + '%' : null;
}

function itemRow(type, it, poi, handle, extra) {
  const price = it.price > 0 ? poiPrice(it.price, poi, it.kind) : it.price;
  const disc = price > 0 && !it.badge && !it.owned ? discountBadge(poi) : null;
  return Object.assign({
    id: it.id,
    label: it.label,
    sub: it.sub,
    desc: it.desc,
    icon: it.icon || 'cart',
    iconColor: it.iconColor,
    price,
    maxQty: it.maxQty,
    disabled: !!it.disabled,
    locked: !!it.locked,
    lockedLabel: it.lockedLabel,
    owned: it.owned,
    badge: it.badge || disc || undefined,
    stats: it.stats,
    detail: it.maxQty > 1 || it.desc ? undefined : false,
    action: (_row, info) => {
      const q = info && info.qty > 0 ? info.qty : 1;
      shops.buy(type, it.id, { poi, qty: q, price, item: it });
      if (handle.h && handle.refreshItems) handle.refreshItems();
    },
  }, extra || null);
}

function openList(type, def, poi, opts) {
  const o = opts || {};
  const handle = { h: null, refreshItems: null };
  const tabs = def.tabs ? def.tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon, items: [] })) : null;
  const build = (tabId) => {
    if (typeof o.itemsFor === 'function') return o.itemsFor(tabId, handle);
    const src = def.tabs ? (def.tabs.find((t) => t.id === tabId) || def.tabs[0]).items : typeof def.items === 'function' ? def.items(poi) : def.items || [];
    return src.map((it) => itemRow(type, it, poi, handle));
  };
  let cur = tabs ? tabs[0].id : null;
  if (tabs) for (const t of tabs) t.items = build(t.id);
  handle.refreshItems = () => handle.h && handle.h.setItems(build(cur));
  const title = o.title || (poi && poi.name) || def.name || 'ショップ';
  const token = ++shops._token;
  const h = G.ui.listPanel({
    title,
    sub: o.sub || (def.hours ? hoursLabel(def.hours) : undefined),
    icon: def.icon || 'cart',
    items: tabs ? undefined : build(null),
    tabs: tabs || undefined,
    money: true,
    empty: '商品がありません',
    onTab: (t) => {
      cur = t.id;
      if (handle.h) handle.h.setItems(build(cur));
    },
    onPreview: o.onPreview,
    previewOpts: o.previewOpts,
    onClose: () => {
      // a later open() may already own `current` (panels replace each other)
      if (shops._token === token) {
        shops.current = null;
        shops._openPoi = null;
      }
      if (typeof o.onClose === 'function') o.onClose();
    },
  });
  handle.h = h;
  return h;
}

// ------------------------------------------------------------------------------------------------
// special shops
// ------------------------------------------------------------------------------------------------

function weaponName(id) {
  const d = G.weapons && G.weapons.defs && G.weapons.defs[id];
  return d ? d.name : id;
}

function gunItems(tab, poi, handle) {
  const W = G.weapons && G.weapons.defs;
  const I = G.inventory;
  if (!W || !I) return [];
  const unlocked = gunTierUnlocked();
  const out = [];
  if (tab === 'weapons') {
    GUN_TIERS.forEach((ids, tier) => {
      for (const id of ids) {
        const d = W[id];
        if (!d || !(d.price > 0)) continue;
        const owned = I.has(id);
        const locked = tier > unlocked;
        out.push(itemRow('gun_shop', { id: 'w_' + id, label: d.name, sub: locked ? '射撃 Lv.' + TIER_LEVEL[tier] + ' またはミッション ' + TIER_MISSIONS[tier] + ' 回で解禁' : owned ? '所持中' : d.ammo ? '弾薬 ' + d.ammo + ' 発付き' : undefined, icon: d.icon || 'w_' + id, price: d.price, locked, lockedLabel: '未解禁', disabled: locked, owned, give: { weapon: id },
          stats: [{ label: '威力', value: Math.min(1, (d.damage * Math.max(1, d.pellets || 1)) / 150), text: String(Math.round(d.damage * Math.max(1, d.pellets || 1))) }, { label: '連射', value: Math.min(1, (d.rate || 1) / 14), text: (d.rate || 1).toFixed(1) }, { label: '射程', value: Math.min(1, (d.range || 2) / 250), text: Math.round(d.range || 2) + 'm' }] }, poi, handle, { owned, detail: undefined }));
      }
    });
  } else if (tab === 'ammo') {
    for (const id of I.weapons || []) {
      const d = W[id];
      if (!d || !(d.ammoPrice > 0) || !(d.ammo > 0)) continue;
      out.push(itemRow('gun_shop', { id: 'a_' + id, label: d.name + ' の弾薬', sub: d.ammo + ' 発・所持 ' + (Number.isFinite(I.ammo(id)) ? I.ammo(id) : '∞'), icon: 'reload', price: d.ammoPrice, kind: 'ammo', maxQty: 5, give: { ammo: id, n: d.ammo } }, poi, handle));
    }
  } else {
    out.push(itemRow('gun_shop', { id: 'armor50', label: 'ボディアーマー', sub: 'アーマー +50', icon: 'shield', price: 5000, give: { armor: 50 } }, poi, handle));
    out.push(itemRow('gun_shop', { id: 'armor100', label: '重装アーマー', sub: 'アーマー全快', icon: 'shield', price: 12000, give: { armor: 100 } }, poi, handle));
    if (I.itemDefs && I.itemDefs.armor_vest) out.push(itemRow('gun_shop', { id: 'vest', label: I.itemDefs.armor_vest.name, sub: '持ち歩ける予備', icon: 'shield', price: I.itemDefs.armor_vest.price || 4000, give: { item: 'armor_vest', n: 1 }, maxQty: 3 }, poi, handle));
    out.push(itemRow('gun_shop', { id: 'parachute', label: 'パラシュート', icon: 'parachute', price: 5000, give: { item: 'parachute', n: 1 } }, poi, handle));
  }
  return out;
}

/** gadget rows (G.gadgets.shopItems): buying `gadget_<id>` unlocks the gadget; owned ones show 所持中 */
function gadgetRaw() {
  const Gd = G.gadgets;
  let list = null;
  try {
    list = Gd && typeof Gd.shopItems === 'function' ? Gd.shopItems() : null;
  } catch (err) {
    reportError(err, 'shops', 'gadgets.shopItems');
  }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const g of list) {
    if (!g || typeof g.id !== 'string' || !(g.price > 0)) continue;
    const owned = !!g.owned;
    const equipped = owned && !!G.gadgets && G.gadgets.current === g.gadget;
    // owned rows stay `disabled` for G.shops.buy (never sold twice); the panel row overrides it
    // with its 装備する action (gadgetItems)
    out.push({ id: g.id, label: g.name || g.id, sub: equipped ? '所持中' : owned ? '所持中・タップで装備' : g.desc, desc: g.desc, icon: g.icon || 'gadget', price: g.price, owned, equipped, disabled: owned, give: { item: g.id, n: 1 }, gadget: g.gadget });
  }
  // not yet owned first, cheapest first
  out.sort((a, b) => (a.owned ? 1 : 0) - (b.owned ? 1 : 0) || a.price - b.price);
  return out;
}

/**
 * owned gadgets: 装備する really equips (G.gadgets.equip), with a toast; the equipped one shows
 * 装備中 (disabled). Not owned: the normal purchase row.
 */
function gadgetItems(poi, handle) {
  return gadgetRaw().map((it) => {
    if (!it.owned) return itemRow('gun_shop', it, poi, handle);
    return itemRow('gun_shop', it, poi, handle, {
      equipped: it.equipped,
      disabled: it.equipped,
      equippedLabel: '装備中',
      actionLabel: it.equipped ? undefined : '装備する',
      action: () => {
        const Gd = G.gadgets;
        let ok = false;
        try {
          ok = !!(Gd && typeof Gd.equip === 'function' && Gd.equip(it.gadget));
        } catch (err) {
          reportError(err, 'shops', 'gadgets.equip');
        }
        if (G.ui && G.ui.notify) G.ui.notify(ok ? it.label + 'を装備した' : 'いまは装備できません', { type: ok ? 'good' : 'bad', icon: it.icon || 'gadget', duration: 2.5 });
        if (handle.h && handle.refreshItems) handle.refreshItems();
        return ok;
      },
    });
  });
}

function hospitalRaw() {
  const p = G.player;
  const missing = p ? Math.max(0, p.maxHealth - p.health) : 0;
  return [
    { id: 'treat', label: missing > 0.5 ? '治療を受ける' : '治療の必要なし', sub: '体力を全回復(体力 ' + Math.round(p ? p.health : 0) + ')', icon: 'heart', price: missing > 0.5 ? 400 + Math.round(missing * 25) : undefined, disabled: missing <= 0.5, give: { health: 1000 } },
    { id: 'checkup', label: '酔い覚まし点滴', sub: '酔いがさめる', icon: 'medkit', price: 3000, sober: 2 },
    { id: 'vitamin', label: 'ビタミン注射', sub: 'スタミナ無限(120秒)・回復', icon: 'bolt', price: 6000, buff: { name: 'stamina', duration: 120 }, eat: 20 },
    { id: 'medkit', label: '救急キット', sub: '体力 60 回復', icon: 'medkit', price: 1200, give: { item: 'medkit', n: 1 }, maxQty: 5 },
  ];
}

function hospitalItems(poi, handle) {
  return hospitalRaw().map((it) => itemRow('hospital', it, poi, handle));
}

function policeItems(poi, handle) {
  const P = G.police;
  const lvl = P ? P.level : 0;
  const fee = P && P.bribeFee ? Math.round(P.bribeFee() * 1.5) : 5000 * lvl;
  const out = [];
  out.push(itemRow('police_station', { id: 'fine', label: lvl > 0 ? '罰金を払う' : '罰金はありません', sub: lvl > 2 ? '手配度 3 以上は受け付けられない' : lvl > 0 ? '手配度 ' + lvl + ' を解除' : '前科なし', icon: 'police', price: lvl > 0 && lvl <= 2 ? fee : undefined, disabled: !(lvl > 0 && lvl <= 2), onBuy: () => {
    if (P && P.clear) P.clear();
    toast('罰金を払った。手配が解除された', 'good', 'police');
  } }, poi, handle));
  const day = G.time ? G.time.day : 0;
  const found = shops._lostDay !== day;
  out.push({ id: 'lost', label: '落とし物を確認する', sub: found ? '何か届いているかも' : '今日はもう確認した', icon: 'bag', value: found ? '確認' : '済み', disabled: !found, detail: false, action: () => {
    shops._lostDay = day;
    const r = Math.random();
    if (r < 0.45) {
      const n = randInt(5, 40) * 100;
      G.economy.add(n, 'pickup');
      toast('落とし物の財布が届いていた(' + yen(n) + ')', 'money', 'wallet');
    } else if (r < 0.7 && G.inventory) {
      G.inventory.give('lottery', 1);
      toast('宝くじが 1 枚届いていた', 'good', 'tag');
    } else toast('あなた宛ての落とし物はありません', 'info', 'bag');
    if (handle.refreshItems) handle.refreshItems();
  } });
  if (lvl > 0) out.push({ id: 'surrender', label: '自首する', sub: '逮捕される(罰金は軽め)', icon: 'hand', value: '自首', detail: false, action: () => {
    G.ui.closePanel();
    if (G.player && G.player.arrest) G.player.arrest();
  } });
  return out;
}

function sellItems(type, poi, handle) {
  const def = CATALOG[type] || CATALOG.pawn_shop;
  const I = G.inventory;
  if (!I || !I.list) return [];
  const out = [];
  for (const it of I.list()) {
    if (!it || it.count <= 0) continue;
    if (def.buys !== '*' && (!Array.isArray(def.buys) || def.buys.indexOf(it.id) < 0)) continue;
    const base = I.sellPrice ? I.sellPrice(it.id) : 0;
    if (!(base > 0)) continue;
    const unit = Math.max(10, Math.round((G.economy.sellPrice(base, { poi }) * (def.sellRate || 1)) / 10) * 10);
    out.push({ id: 's_' + it.id, label: it.name, sub: '所持 ' + it.count + '・1個 ' + yen(unit), icon: it.icon || 'bag', value: yen(unit * it.count), detail: false, action: () => {
      shops.sell(it.id, it.count, { poi, unit });
      if (handle.refreshItems) handle.refreshItems();
    } });
  }
  return out;
}

function stealItems(type, poi, handle) {
  const def = CATALOG[type];
  const src = def.tabs ? def.tabs.flatMap((t) => t.items) : def.items || [];
  return src.filter((it) => it.steal).map((it) => ({ id: 'st_' + it.id, label: it.label, sub: '見つかると通報される', icon: 'hand', iconColor: '#FF3D71', value: 'こっそり盗る', detail: false, action: () => {
    shops.steal(type, it.id, poi);
    if (handle.refreshItems) handle.refreshItems();
  } }));
}

function lootItems(type, poi, handle) {
  // unattended shop: take goods for free (theft) and empty the register
  const def = CATALOG[type] || {};
  const src = def.tabs ? def.tabs.flatMap((t) => t.items) : def.items || [];
  const out = [];
  const key = poi ? poi.id : type;
  if (!(robCooldown.get(key) > gameHours())) {
    out.push({ id: 'register', label: 'レジの金を奪う', sub: '無人の店から盗む(犯罪)', icon: 'cash', iconColor: '#FFD23F', value: '奪う', detail: false, action: () => {
      const amt = Math.round(registerTotal(poi) * 0.6);
      robCooldown.set(key, gameHours() + 24);
      G.economy.add(amt, 'robbery:register');
      sfx('register');
      floatAt(G.player.pos, '+' + yen(amt), 'money');
      toast('レジから ' + yen(amt) + ' を奪った', 'money', 'cash');
      if (G.stats) G.stats.inc('moneyRobbed', amt);
      reportTheft(poi, 0.8);
      if (handle.refreshItems) handle.refreshItems();
    } });
  }
  for (const it of src) {
    if (!it.give) continue;
    out.push({ id: 'l_' + it.id, label: it.label, sub: '無料(窃盗)', icon: it.icon || 'bag', value: '持っていく', detail: false, action: () => {
      deliver(it, 1, { poi });
      sfx('pickup');
      reportTheft(poi, 0.3);
    } });
  }
  return out;
}

function reportTheft(poi, severity) {
  const p = G.player;
  const pos = (poi && { x: poi.x, y: poi.y, z: poi.z }) || (p && p.pos);
  // grab-and-run (shelf / unattended till): shoplifting — armed hold-ups stay 'robbery'
  if (G.police && G.police.reportCrime && pos) G.police.reportCrime('shoplifting', pos, { severity, instigator: p });
  G.events.emit('stimulus', { kind: 'theft', pos: p ? p.pos : pos, radius: 12, intensity: 0.5, source: p });
}

/** hold-up haul bounds (see the balance table in docs/api/economy.md) */
const ROB_BASE = { bank: 260000, casino: 120000, gun_shop: 30000, convenience_store: 14000, gas_station: 11000, bar: 16000, restaurant: 10000, pawn_shop: 26000, clothing_shop: 18000, hotel: 18000, arcade: 8000, barber: 6000, gym: 7000 };
const ROB_RECENT_H = 24; // game hours a hold-up keeps the island "on alert"
const BANK_GLOBAL_H = 24; // one bank job per game day, island-wide
const robRecent = []; // game hours of recent hold-ups (diminishing returns)

function registerTotal(poi) {
  const t = poi ? poi.type : 'convenience_store';
  const w = poi ? wealthOf(poi) : 0.5;
  const base = ROB_BASE[t] || 9000;
  const now = gameHours();
  while (robRecent.length && robRecent[0] < now - ROB_RECENT_H) robRecent.shift();
  // every hold-up in the last game day makes registers emptier / cash locked away: ×1/(1+0.35n)
  const alert = 1 / (1 + 0.35 * robRecent.length);
  return Math.max(1000, Math.round((base * (0.75 + 0.5 * w) * (0.85 + Math.random() * 0.3) * alert) / 100) * 100);
}

// ------------------------------------------------------------------------------------------------
// entrances (markers at non-landmark shop POIs)
// ------------------------------------------------------------------------------------------------

function makeEntrance(poi) {
  const cfg = ENTRANCES[poi.type];
  const e = entranceOf(poi, poi.type === 'safehouse' ? 2.4 : 2.2);
  const ent = {
    type: 'marker',
    pos: new THREE.Vector3(e.x, e.y + 0.9, e.z),
    radius: 0.6,
    triggerRadius: 1.6,
    alive: true,
    dynamic: false,
    poi,
    shopEntrance: true,
    name: poi.name,
    _acts: [],
    getInteractions(player) {
      const out = this._acts;
      out.length = 0;
      try {
        if (cfg.label && !cfg.bizOnly) {
          const hours = hoursOf(poi);
          const open = isOpenAt(curHour(), hours);
          const clerk = clerkOf(poi);
          const unattended = clerk && clerk.alive === false;
          out.push({ id: 'shop', label: unattended ? '無人の店を物色する' : open ? cfg.label : '閉店中(' + hoursLabel(hours) + ')', icon: cfg.icon, priority: 2, enabled: open || unattended, action: () => shops.open(poi) });
        }
        const P = G.economy && G.economy.properties;
        const extra = P ? P.interactionsFor(poi, player) : null;
        if (extra) for (const x of extra) out.push(x);
      } catch (err) {
        reportError(err, 'shops', 'entrance');
      }
      return out;
    },
  };
  if (G.entities && G.entities.add) G.entities.add(ent);
  return ent;
}

function dropEntrance(id) {
  const ent = entrances.get(id);
  if (!ent) return;
  entrances.delete(id);
  ent.alive = false;
  if (G.entities && G.entities.remove) G.entities.remove(ent);
}

function scanEntrances() {
  const p = G.player;
  const W = G.world;
  if (!p || !p.pos || !W || !W.poisNear) return;
  const near = W.poisNear(p.pos.x, p.pos.z, ENTRANCE_R);
  for (const poi of near) {
    const cfg = ENTRANCES[poi.type];
    if (!cfg || entrances.has(poi.id)) continue;
    if (cfg.bizOnly) {
      const P = G.economy && G.economy.properties;
      if (!P || !P.forPoi(poi)) continue;
    }
    entrances.set(poi.id, makeEntrance(poi));
  }
  const d2max = ENTRANCE_DROP * ENTRANCE_DROP;
  for (const [id, ent] of entrances) {
    const dx = ent.pos.x - p.pos.x;
    const dz = ent.pos.z - p.pos.z;
    if (dx * dx + dz * dz > d2max) dropEntrance(id);
  }
  // (no screen pin: the interaction prompt + speech of the greeter mark the door; a G.ui.marker
  // per shop would clutter the screen and the marker list other modules rely on)
  if (shops.spawnClerks) scanGreeters(p);
}

function scanGreeters(p) {
  const N = G.npcs;
  if (!N || !N.spawn) return;
  for (const [id, npc] of greeters) {
    const poi = npc.workplace;
    const far = !poi || (poi.x - p.pos.x) ** 2 + (poi.z - p.pos.z) ** 2 > CLERK_DROP * CLERK_DROP;
    if (far || !entrances.has(id)) {
      greeters.delete(id);
      try {
        N.despawn(npc);
      } catch (_) {
        /* ignore */
      }
    }
  }
  if (greeters.size >= MAX_GREETERS) return;
  for (const ent of entrances.values()) {
    const poi = ent.poi;
    const cfg = ENTRANCES[poi.type];
    if (!cfg.preset || greeters.has(poi.id)) continue;
    if ((poi.x - p.pos.x) ** 2 + (poi.z - p.pos.z) ** 2 > CLERK_R * CLERK_R) continue;
    if (!isOpenAt(curHour(), hoursOf(poi))) continue;
    const side = poi.yaw + Math.PI / 2;
    const x = ent.pos.x + Math.sin(side) * 1.6;
    const z = ent.pos.z + Math.cos(side) * 1.6;
    let npc = null;
    try {
      npc = N.spawn({ pos: { x, y: NaN, z }, yaw: poi.yaw, preset: cfg.preset, behavior: 'idle', persistent: true, seed: (poi.id | 0) * 7 + 1 });
    } catch (err) {
      reportError(err, 'shops', 'greeter');
    }
    if (npc) {
      npc.isClerk = true;
      npc.workplace = poi;
      greeters.set(poi.id, npc);
    }
    if (greeters.size >= MAX_GREETERS) break;
  }
}

// ------------------------------------------------------------------------------------------------
// robbery
// ------------------------------------------------------------------------------------------------

function rangedWeapon() {
  const I = G.inventory;
  const id = I && I.current;
  const d = id && G.weapons && G.weapons.defs ? G.weapons.defs[id] : null;
  return !!d && (d.type === 'gun' || d.type === 'launcher' || (d.cls && d.cls !== 'melee' && d.cls !== 'thrown' && d.cls !== 'spray' && d.cls !== 'special' && d.type !== 'melee'));
}

function aimedAt(p, npc) {
  if (!npc || !npc.pos) return false;
  const lock = p.aimTarget || (G.markers && G.markers.lockTarget) || null;
  if (lock === npc) return true;
  const rig = G.cameraRig;
  if (!rig || !rig.getForward) return false;
  rig.getForward(_fwd);
  _to.set(npc.pos.x - p.pos.x, npc.pos.y + 1.2 - (p.pos.y + 1.4), npc.pos.z - p.pos.z);
  const d = _to.length();
  if (d < 0.5 || d > 12) return false;
  _to.multiplyScalar(1 / d);
  return _fwd.dot(_to) > 0.93;
}

function findAimedClerk(p) {
  const N = G.npcs;
  const list = N && N.list ? N.list : null;
  if (!list) return null;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (!n || !n.isClerk || n.alive === false || !n.workplace) continue;
    const dx = n.pos.x - p.pos.x;
    const dz = n.pos.z - p.pos.z;
    if (dx * dx + dz * dz > 144) continue;
    if (aimedAt(p, n)) return n;
  }
  return null;
}

function startRobbery(npc, force) {
  const poi = npc.workplace;
  const now = gameHours();
  if ((robCooldown.get(poi.id) || -1e9) > now) {
    const t = G.time.now;
    if (!(npc._ecoRefuse > t - 6)) {
      npc._ecoRefuse = t;
      if (G.ui && G.ui.speechBubble) G.ui.speechBubble(npc, 'レジは空っぽです…!', 2.5, { force: true });
    }
    return;
  }
  const bank = poi.type === 'bank';
  if (bank && shops._bankAt > now - BANK_GLOBAL_H) {
    const t = G.time.now;
    if (!(npc._ecoRefuse > t - 6)) {
      npc._ecoRefuse = t;
      if (G.ui && G.ui.speechBubble) G.ui.speechBubble(npc, '金庫は時間錠でロック中です…!', 2.5, { force: true });
      toast('銀行は厳戒態勢だ(' + Math.ceil(shops._bankAt + BANK_GLOBAL_H - now) + '時間後に解除)', 'bad', 'bank');
    }
    return;
  }
  const total = registerTotal(poi);
  robRecent.push(now);
  if (bank) shops._bankAt = now;
  rob = { npc, poi, t: 0, chunkT: 0, paid: 0, chunks: 0, total, alarmAt: bank ? 2 : 3.5 - (G.stats ? G.stats.perk('stealth') : 0) * 2, alarm: null, lost: 0, bank, force: !!force };
  robCooldown.set(poi.id, now + (bank ? 48 : 24));
  if (G.ui && G.ui.speechBubble) G.ui.speechBubble(npc, bank ? 'お、お金は渡します…!' : 'う、撃たないで!', 2.5, { force: true, style: 'shout' });
  if (npc.setBehavior) {
    try {
      npc.setBehavior('cower');
    } catch (_) {
      /* ignore */
    }
  }
  if (G.ui && G.ui.objective) G.ui.objective(bank ? '銀行強盗中: 窓口係に銃を向け続けろ' : '強盗中: 店員に銃を向け続けろ', { sub: yen(0) + ' / ' + yen(total) });
  if (G.police && G.police.reportCrime) G.police.reportCrime('robbery', npc.pos, { severity: bank ? 3 : 1, instigator: G.player, victim: npc, floor: bank ? 3 : undefined });
  if (G.stats) {
    G.stats.inc('holdups', 1);
    if (bank) G.stats.inc('bankHeists', 1);
  }
  G.events.emit('shop:robbery', { poi, stage: 'start', amount: 0 });
  sfx('ui_notify');
}

function endRobbery(reason) {
  const r = rob;
  rob = null;
  if (!r) return;
  if (r.alarm && r.alarm.stop) r.alarm.stop(2.5);
  if (G.ui && G.ui.objective) G.ui.objective(null);
  if (r.paid > 0) {
    toast(reason === 'done' ? '強盗成功! ' + yen(r.paid) + ' を奪った' : '強盗を中断した(' + yen(r.paid) + ')', reason === 'done' ? 'money' : 'info', 'cash', G.police && G.police.level > 0 ? '警察が来る、逃げろ!' : undefined);
  }
  if (G.stats && G.stats.addXp) G.stats.addXp('stealth', reason === 'done' ? 12 : 4);
  G.events.emit('shop:robbery', { poi: r.poi, stage: 'end', amount: r.paid });
}

function updateRobbery(dt) {
  const p = G.player;
  if (!p || !p.pos) return;
  if (!rob) {
    robScanT += dt;
    if (robScanT < 0.2) return;
    robScanT = 0;
    if (!p.aiming || p.state !== 'foot' || !rangedWeapon()) return;
    const npc = findAimedClerk(p);
    if (npc) startRobbery(npc);
    return;
  }
  const r = rob;
  const n = r.npc;
  const dx = n.pos.x - p.pos.x;
  const dz = n.pos.z - p.pos.z;
  if (n.alive === false || dx * dx + dz * dz > 16 * 16 || p.state === 'dead' || p.state === 'busted') {
    endRobbery('abort');
    return;
  }
  const holding = r.force || (p.aiming && rangedWeapon() && aimedAt(p, n));
  if (!holding) {
    r.lost += dt;
    if (r.lost > 2) endRobbery('abort');
    return;
  }
  r.lost = 0;
  r.t += dt;
  if (!r.alarm && r.t >= r.alarmAt) {
    r.alarm = G.audio ? G.audio.play('alarm', { pos: n.pos, loop: true, volume: 0.8 }) : null;
    G.events.emit('stimulus', { kind: 'alarm', pos: n.pos, radius: 60, intensity: 0.8, source: p });
    if (G.police && G.police.reportCrime) G.police.reportCrime('robbery', n.pos, { severity: r.bank ? 2 : 0.8, instigator: p, victim: n });
    toast('非常ベルが鳴った!', 'bad', 'siren');
    G.events.emit('shop:robbery', { poi: r.poi, stage: 'alarm', amount: r.paid });
  }
  r.chunkT += dt;
  if (r.chunkT >= 1) {
    r.chunkT -= 1;
    r.chunks++;
    const amt = r.chunks >= ROB_CHUNKS ? r.total - r.paid : Math.round(r.total / ROB_CHUNKS / 10) * 10;
    r.paid += amt;
    G.economy.add(amt, r.bank ? 'robbery:bank' : 'robbery:shop');
    if (G.stats) G.stats.inc('moneyRobbed', amt);
    floatAt({ x: n.pos.x, y: n.pos.y + 1.6, z: n.pos.z }, '+' + yen(amt), 'money');
    if (G.particles && G.particles.emit) G.particles.emit('money', { x: n.pos.x, y: n.pos.y + 1.1, z: n.pos.z }, { count: 6 });
    sfx('money', { volume: 0.6 });
    if (G.ui && G.ui.objective) G.ui.objective(r.bank ? '銀行強盗中: 窓口係に銃を向け続けろ' : '強盗中: 店員に銃を向け続けろ', { sub: yen(r.paid) + ' / ' + yen(r.total) });
    if (r.chunks >= ROB_CHUNKS) endRobbery('done');
  }
}

// ------------------------------------------------------------------------------------------------
// the system
// ------------------------------------------------------------------------------------------------

export const shops = registerSystem({
  name: 'shops',
  order: 82,

  /** registered shop types: type → definition */
  types,
  /** the open shop definition or null */
  current: null,
  /** spawn greeter NPCs at shop entrances (off in ?test=1 for deterministic scenarios) */
  spawnClerks: true,
  /** game hour of the last bank hold-up (island-wide bank cooldown) */
  _bankAt: -1e9,
  /** the POI whose screen is open (null for type-only opens) */
  _openPoi: null,
  _opening: false,
  _token: 0,
  _refuseT: new Map(),
  CATALOG,
  style,
  games,
  /** programmatic dealer / mod garage / paint actions (see eco_vehicle.js) */
  vehicles: vehicleShop,

  /** register({type, name, icon, items | tabs | open(poi, payload), hours, onBuy}) — adds / replaces. */
  register(def) {
    if (!def || !def.type) return;
    if (!Array.isArray(def.items) && typeof def.items !== 'function' && !def.tabs) def.items = [];
    types.set(def.type, def);
  },

  /** get(type) → shop definition or null. */
  get(type) {
    return types.get(type) || null;
  },

  /** isOpen(poiOrType) → bool by opening hours */
  isOpen(poiOrType) {
    return isOpenAt(curHour(), hoursOf(typeof poiOrType === 'string' ? { type: poiOrType } : poiOrType));
  },

  /**
   * findItem(type, itemId) → catalogue item | null
   */
  findItem(type, itemId) {
    const def = types.get(type);
    if (!def) return null;
    const lists = def.tabs ? def.tabs.map((t) => t.items) : [typeof def.items === 'function' ? def.items(null) : def.items || []];
    for (const l of lists) for (const it of l) if (it.id === itemId) return it;
    return null;
  },

  /**
   * buy(type, itemId, {poi, qty, price}) → true when the item was paid for and delivered
   * (`ui_buy` / `register` sound, toast); false when unknown or too expensive (`ui_error`).
   */
  buy(type, itemId, opts) {
    const o = opts || {};
    const shop = types.get(type);
    const item = o.item || this.findItem(type, itemId);
    if (!shop || !item || item.disabled || item.locked) return false;
    const qty = Math.max(1, o.qty | 0);
    const unit = Number.isFinite(o.price) ? o.price : item.price > 0 ? poiPrice(item.price, o.poi, item.kind) : 0;
    const total = unit * qty;
    if (G.economy && !G.economy.spend(total, 'shop:' + type)) {
      sfx('ui_error');
      if (G.ui) G.ui.notify(G.economy.check(total).text || 'お金が足りない', { type: 'bad', icon: 'wallet' });
      return false;
    }
    try {
      deliver(item, qty, { poi: o.poi, type });
      if (typeof shop.onBuy === 'function') shop.onBuy(item, shop);
    } catch (err) {
      reportError(err, 'shops', 'onBuy:' + type);
    }
    sfx(total > 0 ? 'register' : 'ui_buy', { volume: 0.7 });
    if (total > 0 && G.economy && G.economy.receipt) G.economy.receipt({ shop: shop.name, poi: o.poi && typeof o.poi === 'object' ? o.poi : null, lines: [{ label: (item.label || item.id) + (item.eat || item.drink ? '(いただきます)' : ''), qty, price: unit }], total, icon: item.icon || 'cart' });
    else if (G.ui) G.ui.notify((item.label || item.id) + (qty > 1 ? ' ×' + qty : '') + ' を受け取った', { type: 'good', icon: item.icon || 'cart' });
    if (G.stats) G.stats.inc('purchases', 1);
    G.events.emit('shop:purchase', { shop: type, item: item.id, price: total, poi: o.poi || null });
    return true;
  },

  /**
   * sell(itemId, n, {poi, unit}) → yen received (items only; pawn / market / konbini buy-back).
   */
  sell(itemId, n, opts) {
    const I = G.inventory;
    if (!I) return 0;
    const have = I.count ? I.count(itemId) : I.has(itemId) ? 1 : 0;
    const c = Math.min(have, Math.max(1, n | 0));
    if (c <= 0) return 0;
    const unit = opts && opts.unit > 0 ? opts.unit : Math.round(G.economy.sellPrice(I.sellPrice ? I.sellPrice(itemId) : 0, opts || null));
    if (!(unit > 0) || !I.remove(itemId, c)) return 0;
    const amt = unit * c;
    G.economy.add(amt, 'sell:' + itemId);
    sfx('register');
    toast(c + ' 個を ' + yen(amt) + ' で売った', 'money', 'cash');
    if (G.stats) G.stats.inc('itemsSold', c);
    return amt;
  },

  /**
   * steal(type, itemId, poi) → bool: shoplifting off the shelf. Success chance rises with the
   * stealth skill; getting caught makes the clerk shout and report a theft.
   */
  steal(type, itemId, poi) {
    const item = this.findItem(type, itemId);
    if (!item || !item.steal) return false;
    const clerk = clerkOf(poi);
    const attended = !!clerk && clerk.alive !== false;
    const chance = attended ? 0.55 + 0.4 * (G.stats ? G.stats.perk('stealth') : 0) : 1;
    if (Math.random() < chance) {
      deliver(item, 1, { poi, type, stolen: true });
      sfx('pickup', { volume: 0.5 });
      toast(item.label + ' をこっそりポケットに入れた', 'good', 'hand');
      if (G.stats) {
        G.stats.inc('shoplifts', 1);
        G.stats.addXp && G.stats.addXp('stealth', 6);
      }
      return true;
    }
    if (G.ui && G.ui.closePanel) G.ui.closePanel();
    if (clerk && G.ui && G.ui.speechBubble) G.ui.speechBubble(clerk, '万引きだ! 誰か!', 3, { force: true, style: 'shout' });
    toast('見つかった! 通報される', 'bad', 'warning');
    reportTheft(poi, 0.5);
    return false;
  },

  /**
   * open(poiOrType, payload?) → true when a shop screen opened. Accepts a POI ({type, name}) or a
   * type string; landmark service points pass their `service:use` payload (vehicle).
   */
  open(poiOrType, payload) {
    if (!G.ui || !G.ui.listPanel) return false;
    if (this._opening) return false; // re-entrant open from inside a shop's own open()
    const poi = poiOrType && typeof poiOrType === 'object' ? poiOrType : null;
    const type = shopTypeOf(poiOrType);
    const def = types.get(type);
    if (!def) {
      if (type) toast('この店はまだ準備中', 'info', 'cart');
      return false;
    }
    if (poi && !payload && this.refuse(poi)) return false;
    this._opening = true;
    try {
      // unattended (dead clerk) → loot
      const clerk = poi ? clerkOf(poi) : null;
      if (clerk && clerk.alive === false && CATALOG[type] && !payload) {
        this.current = def;
        openList(type, def, poi, { title: (poi.name || def.name) + '(無人)', sub: '店員がいない…', itemsFor: (_t, h) => lootItems(type, poi, h) });
        return true;
      }
      if (poi && !payload && !isOpenAt(curHour(), hoursOf(poi))) {
        toast('営業時間外です(' + hoursLabel(hoursOf(poi)) + ')', 'info', 'clock');
        return false;
      }
      this.current = def;
      this._openPoi = poi;
      G.events.emit('shop:open', { poi, type });
      if (typeof def.open === 'function') {
        const r = def.open(poi, payload);
        if (r === false && this.current === def) this.current = null;
        return r !== false;
      }
      openList(type, def, poi, null);
      return true;
    } catch (err) {
      reportError(err, 'shops', 'open:' + type);
      return false;
    } finally {
      this._opening = false;
    }
  },

  /**
   * refuse(poi) → true when the shop turns the player away right now (a walk-in counter, not a
   * vehicle service): wanted (the clerk refuses; at ★2+ also calls the police, which tells them
   * where the player is) or still sitting in a vehicle. Police stations, hospitals and the
   * paint / mod garages always serve (fines, treatment, losing the police).
   */
  refuse(poi) {
    const t = poi && poi.type;
    if (!t || t === 'police_station' || t === 'hospital' || t === 'paint_shop' || t === 'mod_garage' || t === 'safehouse' || t === 'atm') return false;
    const pl = G.player;
    const clerk = clerkOf(poi);
    const attended = !clerk || clerk.alive !== false;
    if (!attended) return false; // unattended: loot screen
    const lvl = G.police && Number.isFinite(G.police.level) ? G.police.level : 0;
    if (lvl >= 1) {
      const now = G.time ? G.time.now : 0;
      const last = this._refuseT.get(poi.id) || -1e9;
      if (clerk && G.ui && G.ui.speechBubble) G.ui.speechBubble(clerk, lvl >= 2 ? 'け、警察を呼びます!' : '手配中の方はお断りしています', 2.6, { force: true, style: lvl >= 2 ? 'shout' : undefined });
      toast(lvl >= 2 ? '店員に通報された!' : '手配中は店に断られる', 'bad', 'police', '手配度を下げてから来よう');
      sfx('ui_error');
      if (lvl >= 2 && now - last > 30 && G.police && G.police.reportCrime) {
        this._refuseT.set(poi.id, now);
        const pos = (pl && pl.pos) || { x: poi.x, y: poi.y, z: poi.z };
        try {
          G.police.reportCrime('trespass', pos, { severity: 0.25, direct: true, instigator: pl });
        } catch (err) {
          reportError(err, 'shops', 'refuse.report');
        }
      }
      return true;
    }
    if (pl && pl.vehicle && t !== 'gas_station' && t !== 'car_dealer' && t !== 'hangar' && t !== 'helipad' && t !== 'marina') {
      toast('車を降りてから入ろう', 'info', 'car');
      return true;
    }
    return false;
  },

  /** openWardrobe({home, poi}) — the player's wardrobe (owned clothes free) */
  openWardrobe(opts) {
    return style.openWardrobe(opts || {});
  },

  /** robbery → {poi, paid, total, t} while a hold-up runs | null */
  get robbery() {
    return rob ? { poi: rob.poi, paid: rob.paid, total: rob.total, t: rob.t, bank: rob.bank, alarm: !!rob.alarm } : null;
  },

  /**
   * startRobbery(npc, {scripted}) — missions / tests: begin a hold-up on a clerk NPC (needs
   * npc.workplace). `scripted` keeps it running without the player aiming.
   */
  startRobbery(npc, opts) {
    if (!rob && npc && npc.workplace) startRobbery(npc, !!(opts && opts.scripted));
    return !!rob;
  },

  stopRobbery() {
    endRobbery('abort');
  },

  /** entrances (debug): POI ids with a live entrance marker */
  entranceIds() {
    return Array.from(entrances.keys());
  },

  /** entranceFor(poi | id) → the entrance entity | null */
  entranceFor(poi) {
    const id = poi && typeof poi === 'object' ? poi.id : poi;
    return entrances.get(id) || null;
  },

  /** clerkOf(poi) → clerk NPC | null */
  clerkOf,

  stats() {
    return { types: types.size, entrances: entrances.size, greeters: greeters.size, robbing: !!rob, cooldowns: robCooldown.size };
  },

  init() {
    if (G.flags && G.flags.test) this.spawnClerks = false;
    // inventory extras
    const I = G.inventory;
    if (I && I.registerItem) {
      for (const d of EXTRA_ITEMS) {
        if (I.itemDefs && I.itemDefs[d.id]) continue;
        const def = I.registerItem(Object.assign({}, d));
        if (def && EXTRA_USES[d.id]) def.use = EXTRA_USES[d.id];
      }
    }
    this._registerAll();
    G.events.on('service:exit', () => {
      const v = serviceOpenFor();
      if (v && G.ui && (G.ui.panelOpen === 'list') && !(G.player && G.player.vehicle === v && v.speed < 1)) G.ui.closePanel();
    });
    G.events.on('debug:resetState', () => {
      if (rob) endRobbery('abort');
      robCooldown.clear();
      robRecent.length = 0;
      this._bankAt = -1e9;
      this._refuseT.clear();
      this._lostDay = null;
      style.reset();
      games.reset();
    });
    G.events.on('game:new', () => {
      robCooldown.clear();
      robRecent.length = 0;
      this._bankAt = -1e9;
      style.reset();
    });
    G.save.register('shops', {
      save: () => ({ style: style.save(), lostDay: this._lostDay }),
      load: (d) => {
        if (!d) return;
        style.load(d.style || null);
        this._lostDay = Number.isFinite(d.lostDay) ? d.lostDay : null;
      },
    });
    if (G.debug && G.debug.register) G.debug.register('shops', () => this.stats());
  },

  _registerAll() {
    for (const type in CATALOG) {
      const c = CATALOG[type];
      if (type === 'gun_shop' || type === 'hospital') continue;
      const def = { type, name: c.name, icon: c.icon, hours: c.hours, tabs: c.tabs, items: c.items };
      if (c.buys || (type === 'convenience_store')) {
        // custom open: catalogue tabs + 買取 / 万引き
        def.open = (poi) => {
          const tabs = (c.tabs || [{ id: 'items', label: '商品', items: c.items }]).map((t) => ({ id: t.id, label: t.label, items: [] }));
          if (c.buys) tabs.push({ id: '_sell', label: type === 'pawn_shop' ? '売る' : '買取', items: [] });
          if (type === 'convenience_store') tabs.push({ id: '_steal', label: '万引き', items: [] });
          const fake = { name: c.name, icon: c.icon, hours: c.hours, tabs };
          openList(type, fake, poi, { title: poi ? poi.name : c.name, itemsFor: (tabId, h) => {
            if (tabId === '_sell') return sellItems(type, poi, h);
            if (tabId === '_steal') return stealItems(type, poi, h);
            const src = c.tabs ? (c.tabs.find((t) => t.id === tabId) || c.tabs[0]).items : c.items;
            return src.map((it) => itemRow(type, it, poi, h));
          } });
          if (type === 'convenience_store') ecoHint('eco_konbini', '「万引き」タブでこっそり盗むこともできます。見つかると通報されます。', { title: 'コンビニ', icon: 'store' });
          return true;
        };
      }
      this.register(def);
    }
    const self = this;
    this.register({ type: 'gun_shop', name: '銃砲店', icon: 'weapon', hours: CATALOG.gun_shop.hours, open(poi) {
      const tabs = [{ id: 'weapons', label: '武器' }, { id: 'ammo', label: '弾薬' }, { id: 'armor', label: '防具' }];
      if (gadgetRaw().length) tabs.push({ id: 'gadgets', label: 'ガジェット' });
      openList('gun_shop', { name: '銃砲店', icon: 'weapon', tabs }, poi, { sub: '解禁ランク ' + (gunTierUnlocked() + 1) + ' / 4', itemsFor: (t, h) => (t === 'gadgets' ? gadgetItems(poi, h) : gunItems(t || 'weapons', poi, h)) });
      ecoHint('eco_guns', '射撃スキルやミッションの進行で、より強力な武器が解禁されます。', { title: '銃砲店', icon: 'weapon' });
      return true;
    }, items: [] });
    // flat catalogue entries for buy(type, id) lookups on special shops
    this.findItem = ((orig) => function (type, id) {
      if (type === 'gun_shop') {
        const W = G.weapons && G.weapons.defs;
        if (id.indexOf('w_') === 0 && W && W[id.slice(2)]) {
          const wid = id.slice(2);
          const tier = GUN_TIERS.findIndex((l) => l.indexOf(wid) >= 0);
          return { id, label: W[wid].name, price: W[wid].price, give: { weapon: wid }, locked: tier > gunTierUnlocked(), icon: 'w_' + wid };
        }
        if (id.indexOf('a_') === 0 && W && W[id.slice(2)]) {
          const wid = id.slice(2);
          return { id, label: W[wid].name + ' の弾薬', price: W[wid].ammoPrice, kind: 'ammo', give: { ammo: wid, n: W[wid].ammo } };
        }
        if (id === 'armor50') return { id, label: 'ボディアーマー', price: 5000, give: { armor: 50 } };
        if (id.indexOf('gadget_') === 0) {
          const g = gadgetRaw().find((x) => x.id === id);
          if (g) return g;
        }
        if (id === 'armor100') return { id, label: '重装アーマー', price: 12000, give: { armor: 100 } };
      }
      return orig.call(self, type, id);
    })(this.findItem);
    this.register({ type: 'hospital', name: '病院', icon: 'hospital', items: () => hospitalRaw(), open(poi) {
      openList('hospital', { name: '病院', icon: 'hospital' }, poi, { title: poi ? poi.name : '病院', sub: '受付', itemsFor: (_t, h) => hospitalItems(poi, h) });
      return true;
    } });
    this.register({ type: 'police_station', name: '警察署', icon: 'police', open(poi) {
      openList('police_station', { name: '警察署', icon: 'police' }, poi, { title: poi ? poi.name : '警察署', sub: '受付窓口', itemsFor: (_t, h) => policeItems(poi, h) });
      return true;
    } });
    this.register({ type: 'bank', name: 'ムゲン銀行', icon: 'bank', open() {
      return G.economy.openAtm(null);
    } });
    this.register({ type: 'atm', name: 'ATM', icon: 'bank', open() {
      return G.economy.openAtm(null);
    } });
    this.register({ type: 'clothing_shop', name: 'ブティック', icon: 'shirt', open: (poi) => style.openShop(poi) });
    this.register({ type: 'barber', name: '理容室', icon: 'scissors', hours: [9, 20], open: (poi) => style.openBarber(poi) });
    this.register({ type: 'car_dealer', name: 'カーディーラー', icon: 'car', open: (poi) => openRoadDealer(poi) });
    this.register({ type: 'hangar', name: '航空機販売', icon: 'plane', open: (poi) => openDealer(poi, 'air') });
    this.register({ type: 'helipad', name: 'ヘリ販売', icon: 'heli', open: (poi) => openDealer(poi, 'air') });
    this.register({ type: 'marina', name: 'マリンショップ', icon: 'boat', open(poi) {
      G.ui.listPanel({ title: poi ? poi.name : 'マリーナ', icon: 'boat', money: true, items: [
        { id: 'boats', label: 'ボートを買う', sub: '水上バイクからクルーザーまで', icon: 'boat', chevron: true, detail: false, action: () => openDealer(poi, 'boat') },
        { id: 'fish', label: '魚市場で売る', sub: '魚や収穫物を高く買い取り', icon: 'fish', chevron: true, detail: false, action: () => self.open('market') },
      ] });
      return true;
    } });
    this.register({ type: 'mod_garage', name: '整備工場', icon: 'wrench', open(poi, payload) {
      if (payload && (payload.kind === 'mod' || payload.vehicle)) return openModGarage(poi, payload);
      const v = G.player && G.player.vehicle;
      if (v) return openModGarage(poi, { vehicle: v });
      openList('mod_garage', { name: '整備工場', icon: 'wrench' }, poi, { sub: '車をベイに入れるとカスタムできます', itemsFor: (_t, h) => [itemRow('mod_garage', { id: 'repair_kit', label: '修理キット', sub: '車をその場で修理', price: 3000, icon: 'wrench', give: { item: 'repair_kit', n: 1 }, maxQty: 3 }, poi, h)] });
      return true;
    } });
    this.register({ type: 'paint_shop', name: '塗装工房', icon: 'spray', open(poi, payload) {
      const v = (payload && payload.vehicle) || (G.player && G.player.vehicle);
      if (v) return openPaintShop(poi, { vehicle: v });
      toast('車を塗装ブースに入れてください', 'info', 'spray');
      return false;
    } });
    const gasCat = CATALOG.gas_station;
    this.register({ type: 'gas_station', name: gasCat.name, icon: 'fuel', items: gasCat.items, open(poi, payload) {
      if (payload && payload.vehicle && (payload.kind === 'fuel' || !payload.kind)) return openFuel(poi, payload);
      openList('gas_station', { name: gasCat.name, icon: 'fuel', items: gasCat.items }, poi, null);
      return true;
    } });
    this.register({ type: 'hotel', name: 'ホテル', icon: 'bed', open: (poi) => games.openHotel(poi) });
    this.register({ type: 'gym', name: 'ジム', icon: 'dumbbell', hours: [6, 23], open: (poi) => games.openGym(poi) });
    this.register({ type: 'arcade', name: 'ゲームセンター', icon: 'gamepad', hours: [10, 2], open: (poi) => games.openArcade(poi) });
    this.register({ type: 'casino', name: 'カジノ', icon: 'dice', open: (poi) => games.openCasino(poi) });
    this.register({ type: 'safehouse', name: 'セーフハウス', icon: 'home', open(poi) {
      const P = G.economy && G.economy.properties;
      const acts = P ? P.interactionsFor(poi, G.player) : null;
      if (acts && acts[0]) acts[0].action();
      return !!acts;
    } });
  },

  start() {
    style.start();
    games.start();
  },

  update(dt) {
    if (this.current && G.ui && !G.ui.panelOpen && !this._opening) {
      this.current = null;
      this._openPoi = null;
    }
    scanT += dt;
    if (scanT >= 0.5) {
      scanT = 0;
      try {
        scanEntrances();
      } catch (err) {
        reportError(err, 'shops', 'scan');
      }
    }
    updateRobbery(dt);
    style.update(dt);
    games.update(dt);
  },
});

export default shops;
