// MUGEN CITY — shop catalogues (helper of shops.js): stock per shop type, extra inventory items,
// delivery of a bought item (`deliver(item, qty)`: items, weapons, ammo, health, armour, buffs,
// drinks) and the gun shop tiers.
//
// Item spec: {id, label, sub, desc, price (base ¥, adjusted by G.economy.price at the shop),
//   icon, kind ('ammo'), give: {item, n} | {weapon} | {ammo: weaponId, n} | {health} | {armor},
//   eat: hp, buff: {name, duration, rate}, drink: amount (drunk), sober: amount, meal: true,
//   tier (gun shop: 0..3), maxQty, steal (konbini shelf item), onBuy(item, ctx)}

import { G } from '../core/game.js';
import { toast, sfx } from './eco_util.js';

/** extra items registered with G.inventory at start */
export const EXTRA_ITEMS = [
  { id: 'hack_tool', name: 'ハッキング端末', icon: 'phone', stack: 1, price: 45000, category: 'gear', desc: 'ATMを不正操作できる(犯罪)' },
  { id: 'lottery', name: '宝くじ', icon: 'tag', stack: 20, price: 300, category: 'misc', desc: '使うと当選発表。最高 ¥1,000,000' },
  { id: 'energy', name: 'エナジードリンク', icon: 'bolt', stack: 10, price: 280, category: 'food', desc: '体力 15 回復、少しの間スタミナ無限' },
  { id: 'taiyaki', name: 'たい焼き', icon: 'bowl', stack: 10, price: 200, category: 'food', desc: '体力を12回復' },
  { id: 'gold_bar', name: '金の延べ棒', icon: 'gem', stack: 20, price: 0, sell: 120000, category: 'collect', desc: '質屋で高く売れる' },
  { id: 'watch', name: '高級腕時計', icon: 'clock', stack: 20, price: 0, sell: 38000, category: 'collect', desc: '質屋で売れる' },
  { id: 'jewel', name: '宝石', icon: 'gem', stack: 20, price: 0, sell: 25000, category: 'collect', desc: '質屋で売れる' },
];

function eatUse(hp, label) {
  return (p) => {
    const pl = p || G.player;
    if (!pl || !pl.heal || pl.health >= pl.maxHealth) return false;
    pl.heal(hp);
    toast(label + '(体力 +' + hp + ')', 'good', 'heart');
    return true;
  };
}

/** extra `use` handlers (installed after registration) */
export const EXTRA_USES = {
  energy: (p) => {
    const pl = p || G.player;
    if (pl && pl.heal) pl.heal(15);
    if (G.economy && G.economy.buffs) G.economy.buffs.add('stamina', { duration: 45, silent: true });
    toast('エナジー全開!(スタミナ無限 45秒)', 'good', 'bolt');
    return true;
  },
  taiyaki: eatUse(12, 'たい焼き'),
  lottery: () => {
    const r = Math.random();
    let win = 0;
    if (r < 0.0006) win = 1000000;
    else if (r < 0.006) win = 100000;
    else if (r < 0.03) win = 10000;
    else if (r < 0.12) win = 1000;
    else if (r < 0.3) win = 300;
    if (win > 0) {
      if (G.economy) G.economy.add(win, 'lottery');
      sfx(win >= 100000 ? 'level_up' : 'money');
      toast('宝くじ当選!' + (win >= 100000 ? ' 大当たり!' : ''), 'money', 'tag', '¥' + win.toLocaleString('ja-JP'));
      if (win >= 100000 && G.news && G.news.post) G.news.post('宝くじで高額当選者 — 「ムゲン銀行で受け取りました」', 'economy');
    } else toast('はずれ…', 'info', 'tag');
    return true;
  },
};

// ------------------------------------------------------------------------------------------------
// catalogues
// ------------------------------------------------------------------------------------------------

const inv = (id, n = 1) => ({ item: id, n });

export const CATALOG = {
  convenience_store: {
    name: 'コンビニ',
    icon: 'store',
    tabs: [
      { id: 'food', label: '食品', items: [
        { id: 'onigiri', label: 'おにぎり(鮭)', price: 180, icon: 'bowl', give: inv('onigiri'), maxQty: 10, steal: true },
        { id: 'bento', label: 'のり弁当', price: 620, icon: 'bowl', give: inv('bento'), maxQty: 5, steal: true },
        { id: 'taiyaki', label: 'たい焼き', price: 200, icon: 'bowl', give: inv('taiyaki'), maxQty: 10, steal: true },
        { id: 'ramune', label: 'ラムネ', price: 130, icon: 'glass', give: inv('ramune'), maxQty: 10, steal: true },
        { id: 'coffee', label: '缶コーヒー', price: 140, icon: 'coffee', give: inv('coffee'), maxQty: 10, steal: true },
        { id: 'energy', label: 'エナジードリンク', sub: 'スタミナ無限 45秒', price: 280, icon: 'bolt', give: inv('energy'), maxQty: 10, steal: true },
      ] },
      { id: 'goods', label: '日用品', items: [
        { id: 'medkit', label: '救急キット', sub: '体力 60 回復', price: 1500, icon: 'medkit', give: inv('medkit'), maxQty: 5, steal: true },
        { id: 'repair_kit', label: '修理キット', sub: '車をその場で修理', price: 3500, icon: 'wrench', give: inv('repair_kit'), maxQty: 3 },
        { id: 'spray_can', label: 'スプレー缶', price: 400, icon: 'spray', give: inv('spray_can'), maxQty: 10, steal: true },
        { id: 'camera_film', label: 'フィルム', price: 300, icon: 'camera', give: inv('camera_film'), maxQty: 10, steal: true },
        { id: 'bait', label: '釣りエサ', price: 60, icon: 'fish', give: inv('bait'), maxQty: 20, steal: true },
        { id: 'lottery', label: '宝くじ', sub: '最高 ¥1,000,000', price: 300, icon: 'tag', give: inv('lottery'), maxQty: 20 },
      ] },
    ],
    sellRate: 0.8,
    buys: ['coconut', 'kaki', 'rice', 'cabbage', 'corn'],
  },
  gas_station: {
    name: 'スタンド売店',
    icon: 'fuel',
    items: [
      { id: 'coffee', label: '缶コーヒー', price: 150, icon: 'coffee', give: inv('coffee'), maxQty: 10, steal: true },
      { id: 'energy', label: 'エナジードリンク', price: 300, icon: 'bolt', give: inv('energy'), maxQty: 10, steal: true },
      { id: 'onigiri', label: 'おにぎり', price: 190, icon: 'bowl', give: inv('onigiri'), maxQty: 10, steal: true },
      { id: 'repair_kit', label: '修理キット', price: 3200, icon: 'wrench', give: inv('repair_kit'), maxQty: 3 },
      { id: 'spray_can', label: 'スプレー缶', price: 420, icon: 'spray', give: inv('spray_can'), maxQty: 10 },
    ],
  },
  restaurant: {
    name: '食事処',
    icon: 'bowl',
    hours: [11, 23],
    items: [
      { id: 'ramen', label: '豚骨ラーメン', sub: '体力 +40・回復(60秒)', price: 950, icon: 'bowl', eat: 40, meal: true, buff: { name: 'regen', duration: 60, rate: 1.5 } },
      { id: 'gyudon', label: '特盛牛丼', sub: '体力 +35・スタミナ無限(90秒)', price: 780, icon: 'bowl', eat: 35, meal: true, buff: { name: 'stamina', duration: 90 } },
      { id: 'curry', label: 'カツカレー', sub: '体力 +50・スタミナ無限(60秒)', price: 1100, icon: 'bowl', eat: 50, meal: true, buff: { name: 'stamina', duration: 60 } },
      { id: 'teishoku', label: '焼き魚定食', sub: '体力全回復', price: 1300, icon: 'fish', eat: 200, meal: true },
      { id: 'sushi', label: '特上寿司', sub: '体力全回復・回復(180秒)', price: 4800, icon: 'fish', eat: 200, meal: true, buff: { name: 'regen', duration: 180, rate: 2 } },
      { id: 'kakigori', label: 'かき氷', sub: '体力 +15', price: 450, icon: 'glass', eat: 15, meal: true },
      { id: 'beer_r', label: '生ビール', sub: '酔う', price: 550, icon: 'glass', drink: 0.3 },
    ],
  },
  bar: {
    name: 'バー',
    icon: 'glass',
    hours: [17, 5],
    items: [
      { id: 'beer', label: '生ビール', sub: 'ほろ酔い', price: 600, icon: 'glass', drink: 0.3 },
      { id: 'highball', label: 'ハイボール', sub: 'ほろ酔い', price: 650, icon: 'glass', drink: 0.35 },
      { id: 'sake', label: '冷酒', sub: 'よく酔う', price: 900, icon: 'glass', drink: 0.45 },
      { id: 'shochu', label: '芋焼酎ロック', sub: 'かなり酔う', price: 800, icon: 'glass', drink: 0.55 },
      { id: 'champagne', label: 'シャンパンタワー', sub: '店中が盛り上がる', price: 120000, icon: 'star', drink: 0.8, onBuy: (it, ctx) => {
        if (G.events) G.events.emit('stimulus', { kind: 'music', pos: G.player.pos, radius: 25, intensity: 1, source: G.player });
        toast('店中から歓声が上がった!', 'good', 'star');
      } },
      { id: 'oolong', label: 'ウーロン茶', sub: '酔いがさめる', price: 400, icon: 'coffee', sober: 0.6 },
      { id: 'edamame', label: '枝豆と唐揚げ', sub: '体力 +20', price: 700, icon: 'bowl', eat: 20, meal: true },
    ],
  },
  gun_shop: {
    name: '銃砲店',
    icon: 'weapon',
    hours: [10, 22],
  },
  hospital: {
    name: '病院',
    icon: 'hospital',
  },
  pawn_shop: {
    name: '質屋',
    icon: 'pawn',
    hours: [10, 21],
    items: [
      { id: 'hack_tool', label: 'ハッキング端末', sub: 'ATMを不正操作できる', price: 45000, icon: 'phone', give: inv('hack_tool'), maxQty: 1 },
      { id: 'lockpick', label: 'ピッキングツール', price: 800, icon: 'key', give: inv('lockpick'), maxQty: 10 },
      { id: 'parachute', label: 'パラシュート', price: 5000, icon: 'parachute', give: inv('parachute'), maxQty: 1 },
      { id: 'camera_film', label: 'フィルム', price: 280, icon: 'camera', give: inv('camera_film'), maxQty: 10 },
      { id: 'bat', label: '中古の金属バット', price: 1500, icon: 'w_bat', give: { weapon: 'bat' } },
      { id: 'knife', label: '中古のナイフ', price: 2200, icon: 'w_knife', give: { weapon: 'knife' } },
    ],
    sellRate: 1,
    buys: '*',
  },
  market: {
    name: '直売所',
    icon: 'barn',
    items: [
      { id: 'bait', label: '釣りエサ', price: 50, icon: 'fish', give: inv('bait'), maxQty: 20 },
      { id: 'kaki_b', label: '干し柿', sub: '体力 +6', price: 150, icon: 'bowl', give: inv('kaki'), maxQty: 10 },
      { id: 'corn_b', label: '焼きトウモロコシ', sub: '体力 +6', price: 300, icon: 'bowl', give: inv('corn'), maxQty: 10 },
    ],
    sellRate: 1.25,
    buys: ['fish', 'coconut', 'kaki', 'rice', 'cabbage', 'corn'],
  },
};

/** gun shop stock: weapons (tier), ammo, armour */
export const GUN_TIERS = [
  ['bat', 'knife', 'pistol', 'taser', 'molotov', 'water_gun', 'fire_extinguisher'],
  ['smg', 'shotgun', 'katana', 'grenade', 'paint_gun'],
  ['rifle', 'sniper', 'sticky_bomb', 'flamethrower'],
  ['minigun', 'rpg'],
];
export const TIER_LEVEL = [0, 3, 6, 9]; // shooting skill level that unlocks a tier
export const TIER_MISSIONS = [0, 3, 8, 15]; // … or this many completed missions

export function gunTierUnlocked() {
  const S = G.stats;
  const lvl = S && S.skillLevel ? S.skillLevel('shooting') : 0;
  const mis = S ? S.get('missionsCompleted') : 0;
  let t = 0;
  for (let i = 1; i < TIER_LEVEL.length; i++) if (lvl >= TIER_LEVEL[i] || mis >= TIER_MISSIONS[i]) t = i;
  return t;
}

// ------------------------------------------------------------------------------------------------
// delivery
// ------------------------------------------------------------------------------------------------

/**
 * deliver(item, qty, ctx) → true when the item did something. Handles give / eat / buff / drink /
 * sober; `item.onBuy(item, ctx)` runs afterwards.
 */
export function deliver(item, qty, ctx) {
  const n = Math.max(1, qty | 0);
  const g = item.give;
  const I = G.inventory;
  const p = G.player;
  if (g) {
    if (g.weapon && I) I.give(g.weapon, 1);
    if (g.item && I) I.give(g.item, (g.n > 0 ? g.n : 1) * n);
    if (g.ammo && I) I.give('ammo_' + g.ammo, (g.n > 0 ? g.n : 1) * n);
    if (g.health && p && p.heal) p.heal(g.health * n);
    if (g.armor && p && p.addArmor) p.addArmor(g.armor * n);
  }
  if (item.eat && p && p.heal) p.heal(item.eat * n);
  const B = G.economy && G.economy.buffs;
  if (B) {
    if (item.buff) B.add(item.buff.name, { duration: item.buff.duration * n, rate: item.buff.rate });
    if (item.drink) {
      for (let i = 0; i < n; i++) B.add('drunk', { amount: item.drink });
      if (G.stats) G.stats.inc('drinks', n);
    }
    if (item.sober) {
      const lvl = B.level('drunk');
      if (lvl > 0) {
        B.clear('drunk');
        if (lvl - item.sober > 0.02) B.add('drunk', { amount: lvl - item.sober, silent: true });
      }
    }
  }
  if (item.meal && G.stats) G.stats.inc('mealsEaten', n);
  if (typeof item.onBuy === 'function') item.onBuy(item, ctx);
  return true;
}
