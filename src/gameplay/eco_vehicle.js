// MUGEN CITY — vehicle commerce (helper of shops.js / eco_property.js): dealers with a 3D
// preview, the mod garage (repair, performance / armour / nitro / tyre upgrades, respray, plates),
// the paint shop (respray → `vehicle:respray`, helps lose the police) and the fuel pumps.
//
// applyUpgrades(vehicle, upgrades) — performance tuning applied to a live Vehicle (feature tested
// against the controller's tuning; armour raises maxHealth; nitro sets vehicle.nitro).
// vehicleValue(defId) → dealer price. UPGRADES (table), PAINTS (palette).

import { G, reportError } from '../core/game.js';
import { VEHICLE_DEFS } from '../entities/vehicles/defs.js';
import { yen, toast, sfx, nice, ecoHint } from './eco_util.js';

/** dealer price scale relative to the definitions' list prices */
const PRICE_SCALE = 0.25;

/** upgrade table: per level base prices (× vehicle factor), effects */
export const UPGRADES = {
  engine: { label: 'エンジン', icon: 'engine', levels: [60000, 140000, 300000], desc: '加速と最高速が上がる', names: ['ストリート', 'スポーツ', 'レース'] },
  brakes: { label: 'ブレーキ', icon: 'brake', levels: [25000, 60000, 120000], desc: '制動力が上がる', names: ['強化パッド', 'スポーツ', 'レース'] },
  tyres: { label: 'タイヤ', icon: 'steer', levels: [20000, 50000], desc: 'グリップが上がる', names: ['スポーツ', 'セミスリック'] },
  armor: { label: '装甲', icon: 'shield', levels: [80000, 180000, 380000], desc: '車体の耐久力が上がる', names: ['20%', '50%', '100%'] },
  nitro: { label: 'ニトロ', icon: 'nitro', levels: [150000], desc: 'ブーストボタンで加速', names: ['ニトロ搭載'] },
};
const UPGRADE_IDS = Object.keys(UPGRADES);
const ARMOR_MUL = [1, 1.2, 1.5, 2];

/** respray palette */
export const PAINTS = [
  { id: 'white', label: 'パールホワイト', color: 0xf2f2ee },
  { id: 'black', label: 'ミッドナイトブラック', color: 0x111216 },
  { id: 'silver', label: 'シルバー', color: 0xb9bec6 },
  { id: 'gun', label: 'ガンメタル', color: 0x4a4f57 },
  { id: 'red', label: 'レーシングレッド', color: 0xc81e24 },
  { id: 'coral', label: 'ネオンコーラル', color: 0xff3d71 },
  { id: 'orange', label: 'サンセットオレンジ', color: 0xf26a1b },
  { id: 'yellow', label: 'イエロー', color: 0xf5c518 },
  { id: 'lime', label: 'ライム', color: 0x8fd630 },
  { id: 'green', label: 'ブリティッシュグリーン', color: 0x1f5a3a },
  { id: 'teal', label: 'ティール', color: 0x138a8a },
  { id: 'cyan', label: 'ネオンシアン', color: 0x2de2e6 },
  { id: 'blue', label: 'ロイヤルブルー', color: 0x1f4fbf },
  { id: 'navy', label: 'ネイビー', color: 0x16244a },
  { id: 'purple', label: 'ミッドナイトパープル', color: 0x55287a },
  { id: 'gold', label: 'シャンパンゴールド', color: 0xc9a45a },
];

const PLATE_KANA = 'あいうえかきくけこさすせそたちつてとなにぬねのはひふほまみむめもやゆよらりるれろわ';
export function randomPlate() {
  const n = String(1 + Math.floor(Math.random() * 98)).padStart(2, '0');
  const k = PLATE_KANA[Math.floor(Math.random() * PLATE_KANA.length)];
  const num = String(Math.floor(Math.random() * 9999) + 1);
  return '無限 ' + (300 + Math.floor(Math.random() * 300)) + ' ' + k + ' ' + num.replace(/(\d{2})$/, '-$1').replace(/^-/, '');
}
const VANITY = ['無限 1', '無限 777', '無限 8', '無限 88-88', '無限 3-33', '無限 1-23'];

export function vehicleDef(id) {
  return VEHICLE_DEFS[id] || null;
}

/** vehicleValue(defId) → dealer price in yen (0 = not for sale) */
export function vehicleValue(id) {
  const d = VEHICLE_DEFS[id];
  if (!d || !(d.price > 0)) return 0;
  return nice(priceCurve(d.price));
}

/**
 * priceCurve(listPrice) → dealer yen. 25 % of the def list price up to ¥2M list (kei car ≈ ¥370k
 * ≈ 20 min of jobs), compressed above so supercars (≈ ¥6M), helicopters (≈ ¥12M) and jets
 * (≈ ¥96M) stay long-term goals instead of a lifetime of play.
 */
export function priceCurve(p) {
  const KNEE = 2000000;
  if (p <= KNEE) return p * PRICE_SCALE;
  return KNEE * PRICE_SCALE * Math.pow(p / KNEE, 0.85);
}

function factor(id) {
  const v = vehicleValue(id) || 400000;
  return Math.max(0.5, Math.min(3, 0.5 + v / 3e6));
}

/** upgradePrice(defId, kind, level (1-based), poi?) → yen */
export function upgradePrice(id, kind, level, poi) {
  const u = UPGRADES[kind];
  if (!u || level < 1 || level > u.levels.length) return 0;
  const base = nice(u.levels[level - 1] * factor(id));
  return G.economy && G.economy.price ? G.economy.price(base, { poi, kind: 'garage', noRep: true }) : base;
}

/**
 * applyUpgrades(v, up) — applies {engine, brakes, tyres, armor, nitro, color, plate} to a live
 * Vehicle. Safe to call repeatedly (scales from the stored base values).
 */
export function applyUpgrades(v, up) {
  if (!v || !up) return;
  try {
    // performance multipliers over stock through the official vehicle API (docs/api/vphys.md)
    const e = Math.max(0, up.engine | 0);
    const a = Math.max(0, Math.min(3, up.armor | 0));
    if (typeof v.setTuning === 'function') {
      v.setTuning({
        power: 1 + 0.14 * e,
        vmax: 1 + 0.05 * e,
        braking: 1 + 0.15 * Math.max(0, up.brakes | 0),
        grip: 1 + 0.06 * Math.max(0, up.tyres | 0),
        armor: ARMOR_MUL[a],
      });
    }
    if (up.nitro) v.nitro = true;
    if (up.color !== undefined && up.color !== null && v.model && v.model.setColor) {
      v.model.setColor(up.color);
      v.color = up.color;
    }
    if (up.plate) v.plate = up.plate;
    v.upgrades = up;
  } catch (err) {
    reportError(err, 'economy', 'applyUpgrades');
  }
}

/** performance stats 0..1 for the dealer / garage detail panes */
export function perfStats(id, up) {
  const d = VEHICLE_DEFS[id];
  if (!d) return [];
  const u = up || {};
  const e = u.engine | 0;
  const spd = (d.maxSpeed * (1 + 0.05 * e) * 3.6) | 0;
  return [
    { label: '最高速度', value: Math.min(1, spd / 340), text: spd + 'km/h' },
    { label: '加速', value: Math.min(1, (d.accel * (1 + 0.1 * e)) / 9), text: (d.accel * (1 + 0.1 * e)).toFixed(1) },
    { label: 'ブレーキ', value: Math.min(1, ((d.braking || 8) * (1 + 0.15 * (u.brakes | 0))) / 14), text: ((d.braking || 8) * (1 + 0.15 * (u.brakes | 0))).toFixed(1) },
    { label: 'グリップ', value: Math.min(1, ((d.grip || 1) * (1 + 0.06 * (u.tyres | 0))) / 1.6), text: ((d.grip || 1) * (1 + 0.06 * (u.tyres | 0))).toFixed(2) },
    { label: '耐久', value: Math.min(1, (ARMOR_MUL[u.armor | 0] * Math.min(2600, 500 + d.mass * 0.35)) / 4000), text: ARMOR_MUL[u.armor | 0] * 100 + '%' },
  ];
}

const CLASS_LABEL = { car: '乗用車', truck: 'トラック', bus: 'バス', bike: 'バイク', bicycle: '自転車', boat: 'ボート', heli: 'ヘリ', plane: '飛行機', special: '特殊' };
const CLASS_ICON = { car: 'car', truck: 'truck', bus: 'bus', bike: 'scooter', bicycle: 'bike', boat: 'boat', heli: 'heli', plane: 'plane', special: 'star' };

/** catalogue of buyable vehicle ids for a dealer kind: 'road' | 'boat' | 'air' */
export function dealerStock(kind) {
  const out = [];
  for (const id in VEHICLE_DEFS) {
    const d = VEHICLE_DEFS[id];
    if (!(d.price > 0) || (d.flags && (d.flags.emergency || d.flags.trailer))) continue;
    const c = d.class;
    const air = c === 'heli' || c === 'plane' || c === 'special';
    if (kind === 'boat' ? c !== 'boat' : kind === 'air' ? !air : c === 'boat' || air) continue;
    out.push(id);
  }
  out.sort((a, b) => vehicleValue(a) - vehicleValue(b));
  return out;
}

// ------------------------------------------------------------------------------------------------
// dealer
// ------------------------------------------------------------------------------------------------

let previewModel = null;
function setPreview(id, color) {
  try {
    if (previewModel && previewModel.def && previewModel.def.id === id && previewModel.group) {
      if (color !== undefined && previewModel.setColor) previewModel.setColor(color);
      return previewModel.group;
    }
    disposePreview();
    const VM = G.vehicleModels;
    if (!VM || !VM.create) return null;
    previewModel = VM.create(id, { color, seed: 7, lod: 0 });
    return previewModel ? previewModel.group : null;
  } catch (err) {
    reportError(err, 'economy', 'preview');
    return null;
  }
}
function disposePreview() {
  const m = previewModel;
  previewModel = null;
  if (!m) return;
  try {
    if (m.group && m.group.parent) m.group.parent.remove(m.group);
    if (m.dispose) m.dispose();
  } catch (_) {
    /* ignore */
  }
}

/**
 * openDealer(poi, kind='road') — vehicle showroom: tabs per class, 3D turntable preview, stats,
 * colour picked from the palette. Buying needs a free garage slot (G.economy.properties); the
 * car is delivered to the nearest road right away and lives in the garage afterwards.
 */
export function openDealer(poi, kind, start) {
  const P = G.economy && G.economy.properties;
  if (!G.ui || !G.ui.listPanel) return false;
  const k = kind || 'road';
  const ids = dealerStock(k);
  const classes = [];
  for (const id of ids) if (classes.indexOf(VEHICLE_DEFS[id].class) < 0) classes.push(VEHICLE_DEFS[id].class);
  const ORDER = ['car', 'bike', 'truck', 'bus', 'bicycle', 'boat', 'heli', 'plane', 'special'];
  classes.sort((a, b) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99);
  const colorOf = {};
  const item = (id) => {
    const d = VEHICLE_DEFS[id];
    const price = dealerPrice(id, poi);
    const owned = P ? P.ownsModel(id) : 0;
    const col = colorOf[id] !== undefined ? colorOf[id] : (d.colors && d.colors[0]) || 0xb9bec6;
    colorOf[id] = col;
    return {
      id,
      label: d.name,
      sub: CLASS_LABEL[d.class] + '・最高 ' + Math.round(d.maxSpeed * 3.6) + 'km/h' + (owned ? '・所有 ' + owned + '台' : ''),
      icon: CLASS_ICON[d.class] || 'car',
      price,
      badge: d.flags && d.flags.nitro ? 'NITRO' : undefined,
      desc: (d.flags && d.flags.luxury ? '最高級の乗り心地。' : '') + '購入するとガレージに登録され、すぐ近くの道路に納車されます。色は購入後に塗装店で変更できます。',
      stats: perfStats(id),
      action: () => confirmBuy(id, price, colorOf[id] !== undefined ? colorOf[id] : col, poi, k),
    };
  };
  const tabs = classes.map((c) => ({ id: c, label: CLASS_LABEL[c] || c, icon: CLASS_ICON[c], items: ids.filter((id) => VEHICLE_DEFS[id].class === c).map(item) }));
  const title = (poi && poi.name) || (k === 'boat' ? 'マリンショップ' : k === 'air' ? '航空機販売' : 'カーディーラー');
  G.ui.listPanel({
    title,
    sub: 'ガレージ空き ' + (P ? P.freeSlots() : 0) + ' 台',
    icon: k === 'boat' ? 'boat' : k === 'air' ? 'plane' : 'car',
    tabs,
    money: true,
    onPreview: (it) => (it ? setPreview(it.id, colorOf[it.id]) : null),
    previewOpts: { yaw: 0.7, pitch: 0.16 },
    onClose: disposePreview,
    startTab: start && start.id && VEHICLE_DEFS[start.id] ? VEHICLE_DEFS[start.id].class : undefined,
    startDetail: start && start.id,
  });
  return true;
}

const yenText = (n) => '¥' + Math.round(Number(n) || 0).toLocaleString('ja-JP');

/** why a vehicle cannot be bought right now (no garage slot / not enough money) or '' */
function cannotBuy(id, price) {
  const P = G.economy && G.economy.properties;
  const E = G.economy;
  const d = VEHICLE_DEFS[id];
  if (!P || !E || !d) return '今は購入できません';
  if (P.freeSlots(d) <= 0) return d.class === 'heli' || d.class === 'plane' ? 'ヘリポート付きの物件が必要です。' : d.class === 'boat' ? '桟橋付きの物件が必要です。' : 'ガレージに空きがありません。物件を買うか、車を売ってください。';
  const money = Number.isFinite(E.money) ? E.money : 0;
  if (money < price) return 'お金が足りません。\n価格 ' + yenText(price) + '\n所持金 ' + yenText(money) + '(あと ' + yenText(price - money) + ')';
  return '';
}

/**
 * confirmBuy — the dealer's 購入する asks first (G.ui.confirm: name, price, balance after the
 * purchase); a purchase that cannot be made says why. Cancel / OK on a refusal reopens the
 * dealer on the same vehicle.
 */
let buyBusy = false;
function confirmBuy(id, price, color, poi, kind) {
  const d = VEHICLE_DEFS[id];
  if (!d || buyBusy) return false;
  const reopen = () => {
    try {
      if (!G.ui.panelOpen) openDealer(poi, kind, { id });
    } catch (err) {
      reportError(err, 'economy', 'dealer.reopen');
    }
  };
  if (!G.ui || typeof G.ui.confirm !== 'function') return buyVehicle(id, price, color, poi);
  const why = cannotBuy(id, price);
  buyBusy = true;
  const done = () => {
    buyBusy = false;
  };
  if (why) {
    sfx('ui_error');
    const p = G.ui.dialog ? G.ui.dialog({ title: d.name + 'は購入できません', text: why, icon: 'warning', choices: [{ label: 'OK' }] }) : null;
    if (p && p.then) p.then(() => (done(), reopen()), done);
    else done();
    return false;
  }
  const money = G.economy.money;
  G.ui
    .confirm({ title: d.name, text: '購入しますか?\n価格 ' + yenText(price) + '\n購入後の残高 ' + yenText(money - price), ok: '購入する', cancel: 'やめる', icon: 'cart' })
    .then((ok) => {
      done();
      if (ok) {
        if (!buyVehicle(id, price, color, poi)) reopen();
      } else reopen();
    }, done);
  return true;
}

/** dealerPrice(id, poi) → what a dealer asks for a vehicle model */
export function dealerPrice(id, poi) {
  const d = VEHICLE_DEFS[id];
  let price = vehicleValue(id);
  if (d && G.economy && G.economy.price) price = G.economy.price(price, { poi, kind: d.class === 'heli' || d.class === 'plane' ? 'aircraft' : undefined, noRep: true });
  return price;
}

function buyVehicle(id, price, color, poi) {
  const P = G.economy && G.economy.properties;
  const E = G.economy;
  if (!P || !E) return false;
  const d = VEHICLE_DEFS[id];
  if (P.freeSlots(d) <= 0) {
    sfx('ui_error');
    toast(d && (d.class === 'heli' || d.class === 'plane') ? 'ヘリポート付きの物件が必要です' : d && d.class === 'boat' ? '桟橋付きの物件が必要です' : 'ガレージに空きがありません', 'bad', 'home');
    return false;
  }
  if (!E.pay(price, 'dealer:' + id)) return false;
  const rec = P.addVehicle({ id, color, plate: randomPlate() });
  if (G.stats) {
    G.stats.inc('vehiclesBought', 1);
    G.stats.inc('purchases', 1);
  }
  sfx('register');
  if (E.receipt) E.receipt({ shop: d.class === 'boat' ? 'マリンショップ' : d.class === 'heli' || d.class === 'plane' ? '航空機販売' : 'カーディーラー', poi: poi && typeof poi === 'object' ? poi : null, lines: [{ label: d.name, qty: 1, price }], total: price, icon: CLASS_ICON[d.class] || 'car' });
  toast(d.name + ' を購入した', 'good', 'car', 'ナンバー ' + (rec ? rec.plate : '') + '・ガレージに登録しました');
  if (G.ui && G.ui.closePanel) G.ui.closePanel();
  if (rec && P.deliver) P.deliver(rec.uid, { free: true, near: poi });
  G.events.emit('shop:purchase', { shop: 'car_dealer', item: id, price, poi });
  return true;
}

// ------------------------------------------------------------------------------------------------
// mod garage / paint shop / fuel
// ------------------------------------------------------------------------------------------------

function liveRecord(v) {
  const P = G.economy && G.economy.properties;
  return P && v ? P.recordOf(v) : null;
}

function repairCost(v, poi) {
  if (!v) return 0;
  const frac = v.maxHealth > 0 ? 1 - Math.max(0, v.health) / v.maxHealth : 0;
  let zone = 0;
  if (v.zoneDamage) for (const k in v.zoneDamage) zone += v.zoneDamage[k] || 0;
  if (frac < 0.01 && zone < 0.02 && !v.wrecked) return 0;
  const value = vehicleValue(v.def.id) || 300000;
  const base = 600 + (frac + zone * 0.1) * (2500 + value * 0.025) + (v.wrecked ? value * 0.08 : 0);
  return G.economy && G.economy.price ? G.economy.price(base, { poi, kind: 'garage', noRep: true }) : Math.round(base);
}

function currentUp(v) {
  const rec = liveRecord(v);
  return Object.assign({ engine: 0, brakes: 0, tyres: 0, armor: 0, nitro: 0 }, (rec && rec.upgrades) || v.upgrades || {});
}

function commit(v, up) {
  applyUpgrades(v, up);
  const rec = liveRecord(v);
  if (rec) {
    rec.upgrades = Object.assign({}, up);
    if (up.color !== undefined) rec.color = up.color;
    if (up.plate) rec.plate = up.plate;
  }
}

function paintItems(v, poi, handle, opts) {
  const up = currentUp(v);
  const base = opts && opts.paintShop ? 6000 : 9000;
  const price = G.economy ? G.economy.price(base * factor(v.def.id), { poi, kind: 'garage', noRep: true }) : base;
  return PAINTS.map((p) => ({
    id: 'paint_' + p.id,
    label: p.label,
    icon: 'spray',
    iconColor: '#' + p.color.toString(16).padStart(6, '0'),
    price,
    equipped: up.color === p.color,
    detail: false,
    action: () => {
      if (!G.economy.pay(price, (opts && opts.paintShop ? 'paint:' : 'mod:') + 'respray')) return false;
      up.color = p.color;
      commit(v, up);
      sfx('spray', { volume: 0.7 });
      if (G.particles && G.particles.emit && v.pos) G.particles.emit('paint', v.pos, { count: 18, color: p.color });
      if (G.stats) G.stats.inc('resprays', 1);
      G.events.emit('vehicle:respray', { vehicle: v, color: p.color, poi });
      G.events.emit('shop:respray', { vehicle: v, color: p.color, poi });
      const Pol = G.police;
      if (Pol && Pol.level > 0 && !Pol.sees) {
        toast('塗装を変えた。警察の目をごまかせそうだ', 'good', 'eye_off');
        if (G.stats && G.stats.addXp) G.stats.addXp('stealth', 10);
      } else toast(p.label + ' に塗装した', 'good', 'spray');
      if (handle && handle.setItems) handle.setItems(paintItems(v, poi, handle, opts));
      return true;
    },
  }));
}

function upgradeItems(v, poi, handle) {
  const up = currentUp(v);
  const out = [];
  for (const kind of UPGRADE_IDS) {
    const u = UPGRADES[kind];
    const cur = up[kind] | 0;
    for (let l = 1; l <= u.levels.length; l++) {
      const owned = cur >= l;
      const next = l === cur + 1;
      const price = upgradePrice(v.def.id, kind, l, poi);
      out.push({
        id: kind + l,
        label: u.label + (u.levels.length > 1 ? ' Lv.' + l : '') + '「' + u.names[l - 1] + '」',
        sub: u.desc,
        icon: u.icon,
        price,
        owned,
        ownedLabel: '装着済み',
        locked: !owned && !next,
        lockedLabel: '前段階が必要',
        disabled: !owned && !next,
        detail: false,
        action: () => {
          if (owned || !next) return false;
          if (!G.economy.pay(price, 'mod:' + kind)) return false;
          up[kind] = l;
          commit(v, up);
          sfx('register');
          if (G.audio) G.audio.play('engine_start', { volume: 0.6 });
          if (G.stats) {
            G.stats.inc('upgradesBought', 1);
            G.stats.addXp && G.stats.addXp('driving', 15);
          }
          toast(u.label + ' を取り付けた', 'good', u.icon);
          if (handle && handle.setItems) handle.setItems(upgradeItems(v, poi, handle));
          return true;
        },
      });
    }
  }
  return out;
}

function repairItems(v, poi, handle) {
  const cost = repairCost(v, poi);
  const items = [];
  items.push({
    id: 'repair',
    label: cost > 0 ? '修理する' : '修理の必要なし',
    sub: '車体・エンジン・ガラス・タイヤ(体力 ' + Math.round((Math.max(0, v.health) / Math.max(1, v.maxHealth)) * 100) + '%)',
    icon: 'wrench',
    price: cost > 0 ? cost : undefined,
    value: cost > 0 ? undefined : '良好',
    disabled: cost <= 0,
    detail: false,
    action: () => {
      if (!G.economy.pay(cost, 'mod:repair')) return false;
      v.repair();
      const up = currentUp(v);
      applyUpgrades(v, up);
      v.health = v.maxHealth;
      sfx('register');
      toast('修理が完了した', 'good', 'wrench');
      if (handle && handle.setItems) handle.setItems(repairItems(v, poi, handle));
      return true;
    },
  });
  const platePrice = 3000;
  items.push({ id: 'plate', label: 'ナンバープレート変更', sub: '現在: ' + (currentUp(v).plate || v.plate || '未登録'), icon: 'tag', price: platePrice, detail: false, action: () => {
    if (!G.economy.pay(platePrice, 'mod:plate')) return false;
    const up = currentUp(v);
    up.plate = randomPlate();
    commit(v, up);
    toast('新しいナンバー: ' + up.plate, 'good', 'tag');
    if (handle && handle.setItems) handle.setItems(repairItems(v, poi, handle));
    return true;
  } });
  const vanity = VANITY[Math.floor(Math.random() * VANITY.length)];
  items.push({ id: 'vanity', label: '希望ナンバー「' + vanity + '」', sub: '縁起のいい番号', icon: 'star', price: 25000, detail: false, action: () => {
    if (!G.economy.pay(25000, 'mod:plate')) return false;
    const up = currentUp(v);
    up.plate = vanity;
    commit(v, up);
    toast('ナンバー「' + vanity + '」を取得', 'good', 'tag');
    if (handle && handle.setItems) handle.setItems(repairItems(v, poi, handle));
    return true;
  } });
  return items;
}

function serviceVehicle(payload) {
  const v = (payload && payload.vehicle) || (G.player && G.player.vehicle) || null;
  return v && v.def && !v.wrecked ? v : v && v.def ? v : null;
}

let openFor = null;

/** openModGarage(poi, payload) — the 「カスタムする」 panel for the vehicle in the bay */
export function openModGarage(poi, payload) {
  const v = serviceVehicle(payload);
  if (!v) {
    toast('車をガレージのベイに入れてください', 'info', 'wrench');
    return false;
  }
  if (v.def.class === 'bicycle' || v.def.class === 'boat' || v.def.class === 'heli' || v.def.class === 'plane') {
    toast('この乗り物は改造できません', 'bad', 'wrench');
    return false;
  }
  openFor = v;
  let handle = null;
  const tabs = [
    { id: 'repair', label: '修理', icon: 'wrench', items: [] },
    { id: 'perf', label: '性能', icon: 'engine', items: [] },
    { id: 'paint', label: '塗装', icon: 'spray', items: [] },
  ];
  handle = G.ui.listPanel({
    title: (poi && poi.name) || '整備工場',
    sub: v.def.name + (liveRecord(v) ? '(所有車)' : ''),
    icon: 'wrench',
    money: true,
    tabs,
    onTab: (tab) => {
      if (!handle) return;
      handle.setItems(tab.id === 'repair' ? repairItems(v, poi, handle) : tab.id === 'perf' ? upgradeItems(v, poi, handle) : paintItems(v, poi, handle));
    },
    onPreview: (it) => {
      if (!it || it.id.indexOf('paint_') !== 0) return setPreview(v.def.id, currentUp(v).color !== undefined ? currentUp(v).color : v.color);
      const p = PAINTS.find((x) => 'paint_' + x.id === it.id);
      return setPreview(v.def.id, p ? p.color : undefined);
    },
    previewOpts: { yaw: 0.7, pitch: 0.16 },
    onClose: () => {
      disposePreview();
      openFor = null;
    },
  });
  tabs[0].items = repairItems(v, poi, handle);
  tabs[1].items = upgradeItems(v, poi, handle);
  tabs[2].items = paintItems(v, poi, handle);
  handle.setItems(tabs[0].items);
  ecoHint('eco_mod', '性能タブでエンジンやニトロを取り付けよう。所有車ならガレージに保存されます。', { title: '整備工場', icon: 'wrench' });
  return true;
}

/** openPaintShop(poi, payload) — respray only (cheaper), helps lose the police */
export function openPaintShop(poi, payload) {
  const v = serviceVehicle(payload);
  if (!v) {
    toast('車を塗装ブースに入れてください', 'info', 'spray');
    return false;
  }
  openFor = v;
  let handle = null;
  handle = G.ui.listPanel({
    title: (poi && poi.name) || '塗装工房',
    sub: v.def.name + '・塗り替えで警察の目をごまかせる',
    icon: 'spray',
    money: true,
    items: [],
    onPreview: (it) => {
      const p = it && PAINTS.find((x) => 'paint_' + x.id === it.id);
      return setPreview(v.def.id, p ? p.color : v.color);
    },
    previewOpts: { yaw: 0.7, pitch: 0.16 },
    onClose: () => {
      disposePreview();
      openFor = null;
    },
  });
  handle.setItems(paintItems(v, poi, handle, { paintShop: true }));
  return true;
}

/** openFuel(poi, payload) — fuel pump: refuel (nitro refill), car wash, tyre fix */
export function openFuel(poi, payload) {
  const v = serviceVehicle(payload);
  if (!v) return false;
  openFor = v;
  const E = G.economy;
  const P = (b) => (E ? E.price(b, { poi }) : b);
  let handle = null;
  const items = () => [
    { id: 'fuel', label: 'ハイオク満タン', sub: v.nitro || (v.def.flags && v.def.flags.nitro) ? 'ニトロも再充填' : 'エンジン好調', icon: 'fuel', price: P(v.def.class === 'bike' ? 1200 : 4800), detail: false, action: (it) => {
      if (!E.pay(it.price, 'fuel:refuel')) return false;
      if (v.controller && Number.isFinite(v.controller.boost)) v.controller.boost = 1;
      if (Number.isFinite(v.engineHealth)) v.engineHealth = Math.min(100, v.engineHealth + 10);
      sfx('register');
      toast('満タンにした', 'good', 'fuel');
      return true;
    } },
    { id: 'wash', label: '洗車', sub: 'ピカピカに', icon: 'bubbles', price: P(800), detail: false, action: (it) => {
      if (!E.pay(it.price, 'fuel:wash')) return false;
      if (v.model && v.model.setDirt) v.model.setDirt(0);
      if (G.particles && G.particles.emit && v.pos) G.particles.emit('bubbles', v.pos, { count: 20 });
      toast('洗車した', 'good', 'bubbles');
      return true;
    } },
    { id: 'tyre', label: 'パンク修理', sub: 'タイヤを全部交換', icon: 'steer', price: P(2500), detail: false, action: (it) => {
      if (!E.pay(it.price, 'fuel:tyre')) return false;
      if (v.repairTires) v.repairTires();
      else if (v.controller && v.controller.repairTires) v.controller.repairTires();
      if (v.model && v.model.repairTires) v.model.repairTires();
      toast('タイヤを交換した', 'good', 'steer');
      return true;
    } },
  ];
  handle = G.ui.listPanel({ title: (poi && poi.name) || 'ガソリンスタンド', sub: v.def.name, icon: 'fuel', money: true, items: items(), onClose: () => (openFor = null) });
  return true;
}

/** the vehicle a service panel is open for (closed on service:exit) */
export function serviceOpenFor() {
  return openFor;
}

export { yen as _yen, CLASS_LABEL, CLASS_ICON };

/**
 * Programmatic shop actions (missions, phone, tests) — the same paths the panels use.
 * buy(id, {poi, color}) → bool, upgrade(v, kind, {poi}) → bool (next level), respray(v, paintId,
 * {poi, paintShop}) → bool, repair(v, {poi}) → bool, repairCost(v, poi) → ¥.
 */
export const vehicleShop = {
  price: dealerPrice,
  buy(id, opts) {
    const d = VEHICLE_DEFS[id];
    if (!d) return false;
    const poi = (opts && opts.poi) || null;
    const col = opts && opts.color !== undefined ? opts.color : (d.colors && d.colors[0]) || 0xb9bec6;
    return buyVehicle(id, dealerPrice(id, poi), col, poi);
  },
  upgrade(v, kind, opts) {
    if (!v || !v.def || !UPGRADES[kind]) return false;
    const cur = currentUp(v)[kind] | 0;
    const it = upgradeItems(v, (opts && opts.poi) || null, null).find((x) => x.id === kind + (cur + 1));
    return it ? it.action() === true : false;
  },
  respray(v, paintId, opts) {
    if (!v || !v.def) return false;
    const it = paintItems(v, (opts && opts.poi) || null, null, opts || null).find((x) => x.id === 'paint_' + paintId);
    return it ? it.action() === true : false;
  },
  repair(v, opts) {
    if (!v || !v.def || repairCost(v, (opts && opts.poi) || null) <= 0) return false;
    return repairItems(v, (opts && opts.poi) || null, null)[0].action() === true;
  },
  repairCost,
};
