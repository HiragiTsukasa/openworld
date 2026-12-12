// MUGEN CITY — properties (helper of economy.js → G.economy.properties): safehouses with save
// beds, wardrobes, a shared stash and persistent garages; buyable businesses with income; fast
// travel between owned safehouses; the 不動産 and ガレージ phone apps.
//
// Safehouses: every `safehouse` POI. The new-game home (nearest to G.world.spawnPoint) is free and
// owned from the start. Price / garage slots by district wealth; wealthy ones have a helipad
// (aircraft), waterside ones a jetty (boats).
// Garage records {uid, id, color, plate, upgrades, home, state: 'stored'|'out'|'wrecked'}: stored
// vehicles stand parked at their safehouse while the player is near (persistent vehicles), a
// vehicle driven away is 'out' and returns to its garage when it despawns; a destroyed one is
// 'wrecked' until the insurance is paid. `deliver(uid)` brings one to the nearest road.
// Businesses: income per game hour × notoriety (wanted level, district reputation), capped at
// 36 h; collect at the property (shop entrance menu) or remotely (5 % fee).
// Events: `property:buy {prop}`, `garage:store {record, vehicle}`, `garage:deliver {record, vehicle}`,
// `business:collect {prop, amount}`.

import { G, reportError } from '../core/game.js';
import { yen, nice, toast, sfx, poisOf, poiById, wealthOf, districtOf, entranceOf, groundY, gameHours, repAt, floatAt, ecoHint } from './eco_util.js';
import { applyUpgrades, vehicleValue, vehicleDef, randomPlate, CLASS_ICON } from './eco_vehicle.js';

const BUSINESS = [
  { type: 'taxi_stand', key: 'taxi', label: 'タクシー会社', name: 'ムゲン無線タクシー', price: 1800000, perHour: 9000, icon: 'taxi', desc: '島中を走るタクシーの配車会社。手配度が高いと客足が遠のく。' },
  { type: 'bar', key: 'club', label: 'ナイトクラブ', price: 3500000, perHour: 16000, icon: 'music', prefer: 'neon', desc: 'ネオン街の夜を支配するクラブ。夜ほど稼ぐ。', night: true },
  { type: 'farm', key: 'farm', label: '農場', price: 900000, perHour: 4200, icon: 'barn', desc: '米と野菜の直売で堅実な収入。' },
  { type: 'mod_garage', key: 'garage', label: '整備工場', price: 2400000, perHour: 11000, icon: 'wrench', desc: '改造と修理の売上。' },
  { type: 'arcade', key: 'arcade', label: 'ゲームセンター', price: 1500000, perHour: 7500, icon: 'gamepad', desc: '学生たちのたまり場。' },
  { type: 'restaurant', key: 'restaurant', label: '飲食店', price: 1200000, perHour: 6000, icon: 'bowl', desc: '地元で人気の店。評判が売上を左右する。' },
  { type: 'hotel', key: 'hotel', label: 'ホテル', price: 6000000, perHour: 26000, icon: 'bed', desc: '観光客で賑わうホテル。' },
  { type: 'gas_station', key: 'gas', label: 'ガソリンスタンド', price: 2800000, perHour: 12500, icon: 'fuel', desc: '給油と洗車の安定収入。' },
  { type: 'marina', key: 'marina', label: 'ボートレンタル', price: 4200000, perHour: 18000, icon: 'boat', desc: '観光客にボートを貸し出す。' },
];
const BIZ_CAP_HOURS = 36;
const SPAWN_R = 120;
const DESPAWN_R = 210;
const DELIVERY_FEE = 500;
const DELIVERY_TIMEOUT = 75; // s before the courier is "teleported" to the kerb (stuck / far)

const props = new Map(); // id → property record
let built = false;
let homeId = null;
const garage = []; // records
const stash = Object.create(null);
let uidSeq = 1;
let lastH = null;
let scanT = 0;
let delivery = null; // {uid, v, t, phase: 'drive' | 'ready', target}
const spotCache = new Map();

function home() {
  return homeId ? props.get(homeId) : null;
}

function nearWater(poi) {
  const W = G.world;
  if (!W || !W.isWater) return null;
  for (let r = 18; r <= 70; r += 13) {
    for (let a = 0; a < 12; a++) {
      const ang = (a / 12) * Math.PI * 2;
      const x = poi.x + Math.sin(ang) * r;
      const z = poi.z + Math.cos(ang) * r;
      if (W.isWater(x, z) && (!W.waterLevelAt || W.waterLevelAt(x, z) - (W.heightAt ? W.heightAt(x, z) : -5) > 1.6)) return { x, z };
    }
  }
  return null;
}

function build() {
  if (built) return;
  const W = G.world;
  if (!W || !Array.isArray(W.pois) || !W.pois.length) return;
  built = true;
  const safes = poisOf('safehouse');
  const sp = W.spawnPoint || { x: 0, z: 0 };
  let best = null;
  let bd = Infinity;
  for (const p of safes) {
    const d = (p.x - sp.x) ** 2 + (p.z - sp.z) ** 2;
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  homeId = best ? 'safe:' + best.id : null;
  for (const p of safes) {
    const id = 'safe:' + p.id;
    const w = wealthOf(p);
    const water = nearWater(p);
    const heli = w >= 0.72;
    // balance: a bedsit ≈ 1 h of jobs, a family flat 1.5–2.5 h, hillside villas are long-term goals
    let price = nice(850000 + Math.pow(w, 1.6) * 16000000);
    let slots = 3 + Math.round(w * 4);
    if (heli) {
      price = nice(price * 1.6 + 6000000);
      slots += 2;
    }
    if (water) price = nice(price * 1.25);
    if (id === homeId) {
      price = 0;
      slots = 3;
    }
    const d = districtOf(p);
    props.set(id, {
      id,
      kind: 'safehouse',
      poi: p,
      name: id === homeId ? '自宅' + (d ? '(' + d.name + ')' : '') : (d ? d.name + 'の' : '') + (heli ? '高級邸宅' : w > 0.45 ? 'マンション' : 'アパート'),
      district: d ? d.name : '',
      price,
      slots: Math.min(10, slots),
      heli,
      dock: !!water,
      water,
      owned: id === homeId,
    });
  }
  // balance: prices follow a fixed ladder by desirability (wealth, helipad, dock) so every world
  // seed has a bedsit at ≈ ¥1.2M (≈ 1 h of jobs), a median home ≈ ¥3.5M and a top villa ≈ ¥30M
  const ladder = [];
  for (const p of props.values()) if (p.kind === 'safehouse' && p.id !== homeId) ladder.push(p);
  ladder.sort((a, b) => a.price - b.price);
  for (let i = 0; i < ladder.length; i++) {
    const f = ladder.length > 1 ? i / (ladder.length - 1) : 0;
    ladder[i].price = nice(1200000 * Math.pow(25, Math.pow(f, 1.6)));
  }
  const hp = best || sp;
  for (const B of BUSINESS) {
    let list = poisOf(B.type);
    if (!list.length) continue;
    if (B.prefer) {
      const pref = list.filter((p) => {
        const dd = districtOf(p);
        return dd && (dd.type === B.prefer || dd.id === B.prefer || (dd.name || '').indexOf('ネオン') >= 0);
      });
      if (pref.length) list = pref;
    }
    let pick = null;
    let pd = Infinity;
    for (const p of list) {
      const d = (p.x - hp.x) ** 2 + (p.z - hp.z) ** 2;
      if (d < pd) {
        pd = d;
        pick = p;
      }
    }
    if (!pick) continue;
    const id = 'biz:' + B.key;
    const d = districtOf(pick);
    props.set(id, {
      id,
      kind: 'business',
      biz: B,
      poi: pick,
      name: B.name || pick.name || B.label,
      district: d ? d.name : '',
      price: nice(B.price * (0.85 + 0.3 * wealthOf(pick))),
      perHour: B.perHour,
      owned: false,
      pending: 0,
    });
  }
}

// ------------------------------------------------------------------------------------------------
// garage helpers
// ------------------------------------------------------------------------------------------------

function capability(def) {
  const c = def ? def.class : 'car';
  if (c === 'boat') return 'dock';
  if (c === 'heli' || c === 'plane' || c === 'special') return 'heli';
  return 'road';
}

function propAccepts(p, def) {
  const cap = capability(def);
  return cap === 'road' || (cap === 'dock' && p.dock) || (cap === 'heli' && p.heli);
}

function usedSlots(p) {
  let n = 0;
  for (const r of garage) if (r.home === p.id) n++;
  return n;
}

/** garage spots in front of a safehouse: roadside bays near the door, else along the frontage */
function spotsOf(p) {
  let s = spotCache.get(p.id);
  if (s) return s;
  s = [];
  const poi = p.poi;
  const R = G.roads;
  const CH = 256;
  const H = 8192;
  if (R && R.parkingSpots) {
    const cx = Math.floor((poi.x + H) / CH);
    const cz = Math.floor((poi.z + H) / CH);
    const cand = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const arr = R.parkingSpots(cx + i, cz + j) || [];
      for (const q of arr) {
        const d = (q.x - poi.x) ** 2 + (q.z - poi.z) ** 2;
        if (d < 55 * 55) cand.push({ x: q.x, y: q.y, z: q.z, yaw: q.yaw, d });
      }
    }
    cand.sort((a, b) => a.d - b.d);
    for (const c of cand) {
      if (s.some((o) => (o.x - c.x) ** 2 + (o.z - c.z) ** 2 < 25)) continue;
      s.push(c);
      if (s.length >= 10) break;
    }
  }
  if (s.length < 3) {
    // fallback: kerbside of the street in front of the house, parallel to the frontage
    const e = entranceOf(poi, 6.5);
    const yaw = poi.yaw + Math.PI / 2;
    for (let i = 0; i < 6; i++) {
      const off = (i % 2 ? 1 : -1) * (3.5 + Math.floor(i / 2) * 6);
      const x = e.x + Math.sin(yaw) * off;
      const z = e.z + Math.cos(yaw) * off;
      s.push({ x, y: groundY(x, z), z, yaw });
    }
  }
  spotCache.set(p.id, s);
  return s;
}

function spotFor(p, rec, index) {
  const def = vehicleDef(rec.id);
  const cap = capability(def);
  if (cap === 'dock' && p.water) return { x: p.water.x, y: 0, z: p.water.z, yaw: p.poi.yaw };
  if (cap === 'heli') {
    const e = entranceOf(p.poi, 12 + (index % 2) * 10);
    return { x: e.x, y: e.y, z: e.z, yaw: p.poi.yaw };
  }
  const s = spotsOf(p);
  return s[index % s.length];
}

function spawnRecord(rec, at) {
  const V = G.vehicles;
  if (!V || !V.spawn || !at) return null;
  let v = null;
  try {
    const def = vehicleDef(rec.id);
    const air = def && (def.class === 'heli' || def.class === 'plane');
    v = V.spawn(rec.id, { pos: { x: at.x, y: def && def.class === 'boat' ? 0.2 : air ? at.y + 0.3 : at.y + 0.05, z: at.z }, yaw: at.yaw || 0, color: rec.color, parked: true, persistent: true });
  } catch (err) {
    reportError(err, 'economy', 'garage.spawn');
  }
  if (!v) return null;
  v.ownedUid = rec.uid;
  v.locked = false;
  applyUpgrades(v, Object.assign({}, rec.upgrades || {}, { color: rec.color, plate: rec.plate }));
  rec.live = v;
  return v;
}

function despawnRecord(rec) {
  const v = rec.live;
  rec.live = null;
  if (!v) return;
  try {
    if (G.vehicles && G.vehicles.despawn && v.alive !== false) G.vehicles.despawn(v);
  } catch (err) {
    reportError(err, 'economy', 'garage.despawn');
  }
}

function playerIn(v) {
  const p = G.player;
  return !!p && !!v && (p.vehicle === v || v.driver === p || (v.passengers && v.passengers.indexOf(p) >= 0));
}

function notoriety(poi) {
  const lvl = G.police && Number.isFinite(G.police.level) ? G.police.level : 0;
  const rep = repAt(poi);
  let f = 1 - 0.08 * lvl + 0.15 * Math.max(0, rep) - 0.3 * Math.max(0, -rep);
  return Math.max(0.3, Math.min(1.2, f));
}

const propEv = { prop: null };
const storeEv = { record: null, vehicle: null };
const collectEv = { prop: null, amount: 0 };

export const properties = {
  /** all property records (safehouses + businesses) */
  get list() {
    build();
    return Array.from(props.values());
  },

  get(id) {
    build();
    return props.get(id) || null;
  },

  /** forPoi(poi | id) → property record on that POI | null */
  forPoi(poi) {
    build();
    const pid = poi && typeof poi === 'object' ? poi.id : poi;
    for (const p of props.values()) if (p.poi.id === pid) return p;
    return null;
  },

  homeId() {
    build();
    return homeId;
  },

  ownedIds() {
    build();
    const out = [];
    for (const p of props.values()) if (p.owned) out.push(p.id);
    return out;
  },

  isOwned(id) {
    const p = this.get(id);
    return !!(p && p.owned);
  },

  /** completion share 0..1 (owned safehouses + businesses) */
  completion() {
    build();
    let n = 0;
    let o = 0;
    for (const p of props.values()) {
      n++;
      if (p.owned) o++;
    }
    return n ? o / n : 0;
  },

  /** buy(id, {remote}) → {ok, text} */
  buy(id) {
    const p = this.get(id);
    const E = G.economy;
    if (!p) return { ok: false, text: '物件が見つかりません' };
    if (p.owned) return { ok: false, text: 'すでに所有しています' };
    if (!E || !E.spend(p.price, 'property:' + p.kind)) return { ok: false, text: E ? E.check(p.price).text : 'お金が足りません' };
    p.owned = true;
    if (p.kind === 'business') p.pending = 0;
    this._countOwned();
    sfx('register');
    sfx('level_up', { volume: 0.6 });
    if (G.ui && G.ui.banner) G.ui.banner(p.kind === 'business' ? 'ビジネス買収' : '物件購入', p.name, { style: 'pass', duration: 2.6 });
    propEv.prop = p;
    G.events.emit('property:buy', propEv);
    if (G.news && G.news.post && p.price >= 3000000) G.news.post('「' + p.name + '」に新オーナー。巨額の取引が話題に', 'economy');
    return { ok: true, text: p.name + ' を購入した' };
  },

  /**
   * grant(id, {source, quiet}) → {ok, text}: the deed changes hands for free (mission rewards,
   * gifts). Same bookkeeping as buy() — stats, blips, `property:buy {prop, source}` (+
   * `property:grant {prop, source}`) — without touching the money; `quiet` skips the banner
   * (the mission pass screen lists the reward itself).
   */
  grant(id, opts) {
    const o = opts || {};
    const p = this.get(id);
    if (!p) return { ok: false, text: '物件が見つかりません' };
    if (p.owned) return { ok: false, text: 'すでに所有しています' };
    p.owned = true;
    if (p.kind === 'business') p.pending = 0;
    this._countOwned();
    if (!o.quiet) {
      sfx('level_up', { volume: 0.6 });
      if (G.ui && G.ui.banner) G.ui.banner(p.kind === 'business' ? 'ビジネス獲得' : '物件獲得', p.name, { style: 'pass', duration: 2.6 });
    }
    const src = o.source || 'grant';
    G.events.emit('property:buy', { prop: p, source: src });
    G.events.emit('property:grant', { prop: p, source: src });
    return { ok: true, text: p.name + ' を手に入れた' };
  },

  _countOwned() {
    let s = 0;
    let b = 0;
    for (const p of props.values()) if (p.owned) p.kind === 'business' ? b++ : s++;
    if (G.stats) {
      G.stats.max('propertiesOwned', s);
      G.stats.max('businessesOwned', b);
    }
  },

  // ---- businesses ---------------------------------------------------------------------------------

  /** income per game hour right now (after notoriety) */
  hourly(id) {
    const p = this.get(id);
    if (!p || p.kind !== 'business') return 0;
    let r = p.perHour * notoriety(p.poi);
    if (p.biz.night) {
      const h = G.time ? G.time.hour : 12;
      r *= h >= 20 || h < 4 ? 1.6 : h >= 10 && h < 18 ? 0.6 : 1;
    }
    return r;
  },

  /** accrue(hours) — adds income for elapsed game hours (called automatically) */
  accrue(hours) {
    const h = Math.max(0, Math.min(72, Number(hours) || 0));
    if (!h) return;
    for (const p of props.values()) {
      if (p.kind !== 'business' || !p.owned) continue;
      p.pending = Math.min(p.perHour * BIZ_CAP_HOURS, p.pending + this.hourly(p.id) * h);
    }
  },

  /** collect(id, {remote}) → amount paid */
  collect(id, opts) {
    const p = this.get(id);
    if (!p || p.kind !== 'business' || !p.owned) return 0;
    const gross = Math.floor(p.pending);
    if (gross <= 0) return 0;
    const fee = opts && opts.remote ? Math.round(gross * 0.05) : 0;
    p.pending = 0;
    const amount = gross - fee;
    if (G.economy) G.economy.add(amount, 'business:' + p.biz.key);
    if (G.stats) G.stats.inc('businessIncome', amount);
    collectEv.prop = p;
    collectEv.amount = amount;
    G.events.emit('business:collect', collectEv);
    return amount;
  },

  collectAll(opts) {
    let sum = 0;
    for (const p of props.values()) if (p.kind === 'business' && p.owned) sum += this.collect(p.id, opts);
    if (sum > 0) {
      sfx('money');
      toast('売上 ' + yen(sum) + ' を受け取った', 'money', 'store', opts && opts.remote ? '振込手数料 5%' : undefined);
    }
    return sum;
  },

  incomeSummary() {
    build();
    let pending = 0;
    let perDay = 0;
    for (const p of props.values()) {
      if (p.kind !== 'business' || !p.owned) continue;
      pending += p.pending;
      perDay += this.hourly(p.id) * 24;
    }
    return { pending: Math.floor(pending), perDay: Math.round(perDay) };
  },

  // ---- garage -------------------------------------------------------------------------------------

  garageList() {
    return garage;
  },

  /** recordOf(vehicle) → garage record | null */
  recordOf(v) {
    if (!v || !v.ownedUid) return null;
    for (const r of garage) if (r.uid === v.ownedUid) return r;
    return null;
  },

  ownsModel(id) {
    let n = 0;
    for (const r of garage) if (r.id === id) n++;
    return n;
  },

  /** freeSlots(def?) → free garage slots over owned safehouses that can take that vehicle class */
  freeSlots(def) {
    build();
    let n = 0;
    for (const p of props.values()) if (p.kind === 'safehouse' && p.owned && (!def || propAccepts(p, def))) n += Math.max(0, p.slots - usedSlots(p));
    return n;
  },

  /** bestHome(def, pos?) → the nearest owned safehouse with a free slot for that vehicle */
  bestHome(def, pos) {
    build();
    const at = pos || (G.player && G.player.pos) || { x: 0, z: 0 };
    let best = null;
    let bd = Infinity;
    for (const p of props.values()) {
      if (p.kind !== 'safehouse' || !p.owned || !propAccepts(p, def) || usedSlots(p) >= p.slots) continue;
      const d = (p.poi.x - at.x) ** 2 + (p.poi.z - at.z) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  },

  /** addVehicle({id, color, plate, upgrades, home}) → record | null (no free slot) */
  addVehicle(o) {
    const def = vehicleDef(o && o.id);
    if (!def) return null;
    const h = o.home ? this.get(o.home) : this.bestHome(def);
    if (!h || usedSlots(h) >= h.slots) return null;
    const rec = { uid: 'v' + uidSeq++, id: def.id, color: o.color !== undefined ? o.color : (def.colors && def.colors[0]) || 0xb9bec6, plate: o.plate || randomPlate(), upgrades: Object.assign({}, o.upgrades || {}), home: h.id, state: 'stored', live: null };
    garage.push(rec);
    if (G.stats) G.stats.max('vehiclesOwned', garage.length);
    return rec;
  },

  /** store(vehicle, propId?) → record | null: the player's vehicle goes into a safehouse garage */
  store(v, propId) {
    if (!v || !v.def || v.wrecked) {
      toast('この車は保管できない', 'bad', 'warning');
      return null;
    }
    let rec = this.recordOf(v);
    const p = propId ? this.get(propId) : rec ? this.get(rec.home) : this.bestHome(v.def, v.pos);
    if (!p || !p.owned) return null;
    if (!propAccepts(p, v.def)) {
      toast(capability(v.def) === 'dock' ? '桟橋のない物件です' : 'ヘリポートのない物件です', 'bad', 'home');
      return null;
    }
    if (!rec) {
      if (usedSlots(p) >= p.slots) {
        toast('ガレージが満杯です(' + p.slots + '台)', 'bad', 'home');
        return null;
      }
      const col = v.color !== undefined ? v.color : v.model && v.model.color !== undefined ? v.model.color : undefined;
      rec = this.addVehicle({ id: v.def.id, color: col, plate: v.plate, upgrades: v.upgrades, home: p.id });
      if (!rec) return null;
    } else rec.home = p.id;
    const pl = G.player;
    if (playerIn(v) && pl && pl.exitVehicle) pl.exitVehicle({ instant: true });
    if (v.repair && v.health < v.maxHealth * 0.2) v.repair();
    rec.live = v;
    despawnRecord(rec);
    rec.state = 'stored';
    storeEv.record = rec;
    storeEv.vehicle = v;
    G.events.emit('garage:store', storeEv);
    sfx('door_close');
    toast(vehicleDef(rec.id).name + ' をガレージに保管した', 'good', 'home', p.name + '(' + usedSlots(p) + '/' + p.slots + ')');
    return rec;
  },

  /**
   * deliver(uid, {free, near}) → vehicle | null: the record's vehicle appears on the nearest road
   * near the player (¥500 unless free) with a GPS blip.
   */
  deliver(uid, opts) {
    const rec = garage.find((r) => r.uid === uid);
    const pl = G.player;
    if (!rec || !pl) return null;
    if (rec.state === 'wrecked') {
      toast('先に保険で修理してください', 'bad', 'shield');
      return null;
    }
    if (rec.live && playerIn(rec.live)) return rec.live;
    if (delivery && delivery.phase === 'drive') {
      toast('別の車を配送中です', 'bad', 'car');
      return null;
    }
    if (!(opts && opts.free) && !G.economy.pay(DELIVERY_FEE, 'delivery')) return null;
    despawnRecord(rec);
    const def = vehicleDef(rec.id);
    const at = (opts && opts.near) || pl.pos;
    let pos = null;
    const cap = capability(def);
    if (cap === 'road' && !(opts && opts.instant) && this.courier !== false) {
      const cv = courierDelivery(rec, def, at);
      if (cv) return cv;
    }
    if (cap === 'road' && G.roads && G.roads.randomLaneNear) {
      const r = G.roads.randomLaneNear(at.x, at.z, 14, 55);
      if (r) pos = { x: r.x, y: r.y, z: r.z, yaw: Number.isFinite(r.yaw) ? r.yaw : Math.atan2(r.dx || 0, r.dz || 1) };
    }
    if (!pos && cap === 'dock') {
      const w = nearWater(at);
      if (w) pos = { x: w.x, y: 0, z: w.z, yaw: 0 };
    }
    if (!pos) {
      const yaw = pl.yaw || 0;
      const x = pl.pos.x + Math.sin(yaw) * 9;
      const z = pl.pos.z + Math.cos(yaw) * 9;
      pos = { x, y: groundY(x, z), z, yaw };
    }
    const v = spawnRecord(rec, pos);
    if (!v) return null;
    rec.state = 'out';
    endDelivery();
    delivery = { uid: rec.uid, v, t: 0, phase: 'ready', target: pos };
    if (G.ui && G.ui.minimap && G.ui.minimap.addBlip) G.ui.minimap.addBlip({ id: 'eco_delivery', entity: v, icon: CLASS_ICON[def.class] || 'car', color: '#2DE2E6', label: def.name, route: true, edge: true });
    sfx('ui_notify');
    toast(def.name + ' を近くに届けた', 'good', 'car', 'GPS に表示中');
    G.events.emit('garage:deliver', { record: rec, vehicle: v });
    return v;
  },

  /** insure(uid) → bool: pays the insurance (5 % of the value, min ¥5,000) for a wrecked record */
  insure(uid, opts) {
    const rec = garage.find((r) => r.uid === uid);
    if (!rec || rec.state !== 'wrecked') return false;
    const fee = this.insuranceFee(rec);
    if (!G.economy.pay(fee, 'insurance')) return false;
    rec.state = 'stored';
    rec.live = null;
    if (G.stats) G.stats.inc('insuranceClaims', 1);
    if (G.economy.receipt) G.economy.receipt({ shop: 'ムゲン海上火災 保険', lines: [{ label: vehicleDef(rec.id).name + ' 修理', qty: 1, price: fee }], total: fee, icon: 'shield' });
    toast(vehicleDef(rec.id).name + ' が修理されてガレージに戻った', 'good', 'shield', opts && opts.deliver ? '近くに届けます' : '');
    if (opts && opts.deliver) this.deliver(uid, { free: true });
    return true;
  },

  /** insurance fee for a wrecked record: 8 % of the value (min ¥8,000, max ¥2.5M) */
  insuranceFee(rec) {
    return Math.min(2500000, Math.max(8000, nice((vehicleValue(rec.id) || 200000) * 0.08)));
  },

  /** delivery → {uid, phase: 'drive' | 'ready', t, vehicle, courier} of the running courier / last drop | null */
  get delivery() {
    return delivery ? { uid: delivery.uid, phase: delivery.phase, t: delivery.t, vehicle: delivery.v, courier: !!delivery.courier } : null;
  },

  /** set false to place delivered vehicles instantly (no NPC courier) */
  courier: true,

  /** completeDelivery() — tests / skip: the running courier arrives now (parked at the kerb) */
  completeDelivery() {
    if (!delivery || delivery.phase !== 'drive') return false;
    handOver(delivery, true);
    return true;
  },

  /** sellVehicle(uid) → yen received (50 % of the value + 30 % of upgrades) */
  sellVehicle(uid) {
    const i = garage.findIndex((r) => r.uid === uid);
    if (i < 0) return 0;
    const rec = garage[i];
    if (rec.live && playerIn(rec.live)) {
      toast('乗車中の車は売れません', 'bad', 'car');
      return 0;
    }
    despawnRecord(rec);
    garage.splice(i, 1);
    const val = Math.round(((vehicleValue(rec.id) || 50000) * (rec.state === 'wrecked' ? 0.1 : 0.5)) / 100) * 100;
    if (val > 0 && G.economy) G.economy.add(val, 'sell:vehicle');
    return val;
  },

  // ---- safehouse actions -----------------------------------------------------------------------------

  /** sleep(propId, hours=8|'morning') → true: fade, skip time, heal, save */
  sleep(propId, hours) {
    const p = this.get(propId);
    if (!p || !p.owned || p.kind !== 'safehouse') return false;
    if (G.police && G.police.level > 0) {
      toast('手配中は眠れない', 'bad', 'police');
      return false;
    }
    const T = G.time;
    const before = T.hour;
    let h = hours === 'morning' ? ((8 - before + 24) % 24 || 24) : Math.max(1, Number(hours) || 8);
    const run = () => {
      skipHours(h);
      const pl = G.player;
      if (pl && pl.heal) pl.heal(1000);
      if (G.economy && G.economy.buffs) G.economy.buffs.clear('drunk');
      if (G.stats) G.stats.inc('sleeps', 1);
      if (G.save && G.save.now) G.save.now();
      toast('ぐっすり眠った(セーブしました)', 'good', 'bed', String(Math.floor(T.hour)).padStart(2, '0') + ':00');
    };
    if (G.ui && G.ui.fade && !G.flags.test) {
      G.ui.fade(true, 0.6).then(() => {
        run();
        G.ui.fade(false, 0.8);
      });
    } else run();
    return true;
  },

  /** fastTravel(propId) → bool: owned safehouse, not wanted */
  fastTravel(propId) {
    const p = this.get(propId);
    const pl = G.player;
    if (!p || !p.owned || !pl) return false;
    if (G.police && G.police.level > 0) {
      toast('手配中はファストトラベルできない', 'bad', 'police');
      return false;
    }
    const e = entranceOf(p.poi, 2.6);
    const go = () => {
      if (pl.vehicle && pl.exitVehicle) pl.exitVehicle({ instant: true });
      if (G.chunks && G.chunks.ensureLoadedAround) G.chunks.ensureLoadedAround(e.x, e.z);
      pl.teleport(e.x, NaN, e.z, p.poi.yaw + Math.PI);
      if (G.stats) G.stats.inc('fastTravels', 1);
      G.events.emit('fasttravel:done', { poi: p.poi });
    };
    if (G.ui && G.ui.fade && !G.flags.test) {
      G.ui.fade(true, 0.5).then(() => {
        go();
        G.ui.fade(false, 0.7);
      });
    } else go();
    return true;
  },

  stashList() {
    const out = [];
    for (const k in stash) if (stash[k] > 0) out.push({ id: k, n: stash[k] });
    return out;
  },

  /** stashPut(itemId, n) / stashTake(itemId, n) → moved count */
  stashPut(id, n) {
    const I = G.inventory;
    if (!I) return 0;
    const c = Math.min(Math.max(1, n | 0), I.count ? I.count(id) : 0);
    if (c <= 0 || !I.remove(id, c)) return 0;
    stash[id] = (stash[id] || 0) + c;
    return c;
  },

  stashTake(id, n) {
    const I = G.inventory;
    if (!I || !(stash[id] > 0)) return 0;
    const c = Math.min(stash[id], Math.max(1, n | 0));
    const before = I.count ? I.count(id) : 0;
    I.give(id, c);
    const moved = (I.count ? I.count(id) : before + c) - before;
    stash[id] -= moved;
    if (stash[id] <= 0) delete stash[id];
    return moved;
  },

  /**
   * interactionsFor(poi, player) → extra interactions for an entrance (shops.js merges them):
   * safehouse door (家に入る / 物件を見る), business (売上を回収 / 買収する).
   */
  interactionsFor(poi, player) {
    const p = this.forPoi(poi);
    if (!p) return null;
    const out = [];
    if (p.kind === 'safehouse') {
      // hold: the home door is right at the spawn point — a stray tap must not open the menu
      if (p.owned) out.push({ id: 'home', label: '家に入る', icon: 'home', priority: 3, hold: 0.35, action: () => openHome(this, p) });
      else out.push({ id: 'view', label: '物件を見る ' + yen(p.price), icon: 'safehouse', priority: 2, hold: 0.35, action: () => openPropertyCard(this, p) });
      if (p.owned && player && player.vehicle && player.vehicle.driver === player) out.push({ id: 'store', label: 'ガレージに入れる', icon: 'parking', priority: 6, range: 14, action: () => this.store(player.vehicle, p.id) });
    } else if (p.owned) {
      const amt = Math.floor(p.pending);
      out.push({ id: 'collect', label: amt > 0 ? '売上を回収 ' + yen(amt) : '売上なし', icon: 'cash', priority: amt > 0 ? 4 : 0, enabled: amt > 0, action: () => {
        const got = this.collect(p.id);
        if (got > 0) {
          sfx('money');
          floatAt(G.player && G.player.pos, '+' + yen(got), 'money');
          toast(p.name + ' の売上 ' + yen(got), 'money', p.biz.icon);
        }
      } });
    } else out.push({ id: 'bizview', label: 'ビジネスを見る', icon: p.biz.icon, priority: 0, action: () => openPropertyCard(this, p) });
    return out;
  },

  // ---- lifecycle --------------------------------------------------------------------------------------

  reset() {
    build();
    for (const r of garage) despawnRecord(r);
    garage.length = 0;
    for (const k in stash) delete stash[k];
    for (const p of props.values()) {
      p.owned = p.id === homeId;
      if (p.kind === 'business') p.pending = 0;
    }
    uidSeq = 1;
    lastH = gameHours();
    endDelivery();
  },

  init() {
    G.events.on('fasttravel:request', (e) => {
      if (!e || !e.poi || e.poi.type !== 'safehouse' || e.handled) return;
      const p = this.forPoi(e.poi);
      if (p && !p.owned) {
        e.handled = true;
        toast('所有している物件にだけファストトラベルできます', 'bad', 'home', '不動産アプリで購入できます');
      }
    });
    G.events.on('vehicle:destroyed', (e) => {
      const r = e && this.recordOf(e.vehicle);
      if (!r) return;
      r.state = 'wrecked';
      r.live = null;
      toast(vehicleDef(r.id).name + ' が大破した', 'bad', 'shield', 'ガレージアプリで保険修理できます');
    });
    G.events.on('vehicle:despawn', (e) => {
      const v = e && e.vehicle;
      if (!v || !v.ownedUid) return;
      for (const r of garage) {
        if (r.uid !== v.ownedUid) continue;
        if (r.live === v) r.live = null;
        if (r.state === 'out') r.state = 'stored';
      }
    });
    G.events.on('player:enterVehicle', (e) => {
      if (delivery && e && e.vehicle === delivery.v) endDelivery();
    });
    G.events.on('time:hour', (e) => {
      if (e && e.jump) this._accrueNow();
    });
  },

  start() {
    build();
    lastH = gameHours();
    this._countOwned();
    registerApps(this);
  },

  _accrueNow() {
    const h = gameHours();
    if (lastH === null) lastH = h;
    const d = h - lastH;
    lastH = h;
    if (d > 0) this.accrue(d);
  },

  update(dt) {
    scanT += dt;
    if (delivery) {
      delivery.t += dt;
      try {
        if (delivery.phase === 'drive') updateCourier(delivery);
        else if (delivery.t > 180 || !delivery.v || delivery.v.alive === false) endDelivery();
      } catch (err) {
        reportError(err, 'economy', 'courier');
        endDelivery();
      }
    }
    if (scanT < 1) return;
    scanT = 0;
    build();
    this._accrueNow();
    const pl = G.player;
    if (!pl || !pl.pos) return;
    // stored vehicles stand at their safehouse while the player is near
    for (const p of props.values()) {
      if (p.kind !== 'safehouse' || !p.owned) continue;
      const dx = p.poi.x - pl.pos.x;
      const dz = p.poi.z - pl.pos.z;
      const d2 = dx * dx + dz * dz;
      let idx = 0;
      for (const r of garage) {
        if (r.home !== p.id) continue;
        const i = idx++;
        if (r.state === 'stored' && !r.live && d2 < SPAWN_R * SPAWN_R && (!G.chunks || !G.chunks.isReady || G.chunks.isReady(p.poi.x, p.poi.z))) {
          r.spot = spotFor(p, r, i);
          spawnRecord(r, r.spot);
        } else if (r.live && r.state === 'stored') {
          const v = r.live;
          if (v.alive === false) {
            r.live = null;
            continue;
          }
          const sp = r.spot;
          const moved = sp ? (v.pos.x - sp.x) ** 2 + (v.pos.z - sp.z) ** 2 > 22 * 22 : false;
          if (moved || playerIn(v)) r.state = 'out';
          else if (d2 > DESPAWN_R * DESPAWN_R) despawnRecord(r);
        }
      }
    }
  },

  save() {
    build();
    const biz = {};
    const owned = [];
    for (const p of props.values()) {
      if (p.owned) owned.push(p.id);
      if (p.kind === 'business' && p.pending > 0) biz[p.id] = Math.floor(p.pending);
    }
    return {
      owned,
      biz,
      lastH,
      uidSeq,
      garage: garage.map((r) => ({ uid: r.uid, id: r.id, color: r.color, plate: r.plate, upgrades: r.upgrades, home: r.home, state: r.state === 'wrecked' ? 'wrecked' : 'stored' })),
      stash: Object.assign({}, stash),
    };
  },

  load(d) {
    build();
    for (const r of garage) despawnRecord(r);
    garage.length = 0;
    for (const k in stash) delete stash[k];
    if (!d) {
      this.reset();
      return;
    }
    const own = new Set(Array.isArray(d.owned) ? d.owned : []);
    for (const p of props.values()) {
      p.owned = p.id === homeId || own.has(p.id);
      if (p.kind === 'business') p.pending = d.biz && Number.isFinite(d.biz[p.id]) ? d.biz[p.id] : 0;
    }
    uidSeq = Number.isFinite(d.uidSeq) ? d.uidSeq : 1;
    if (Array.isArray(d.garage)) {
      for (const r of d.garage) {
        if (!r || !vehicleDef(r.id) || !props.has(r.home)) continue;
        garage.push({ uid: r.uid || 'v' + uidSeq++, id: r.id, color: r.color, plate: r.plate || randomPlate(), upgrades: r.upgrades || {}, home: r.home, state: r.state === 'wrecked' ? 'wrecked' : 'stored', live: null });
      }
    }
    if (d.stash) for (const k in d.stash) if (d.stash[k] > 0) stash[k] = d.stash[k] | 0;
    lastH = Number.isFinite(d.lastH) ? d.lastH : gameHours();
    this._countOwned();
  },
};

function endDelivery() {
  const d = delivery;
  delivery = null;
  if (G.ui && G.ui.minimap && G.ui.minimap.removeBlip) G.ui.minimap.removeBlip('eco_delivery');
  if (d && d.phase === 'drive' && d.v && d.v.alive !== false) handOver(d, true);
}

/** the courier NPC drives a road vehicle from 140–260 m away to the kerb next to `at` */
function courierDelivery(rec, def, at) {
  const T = G.traffic;
  const R = G.roads;
  if (!T || !T.spawnAI || !R || !R.randomLaneNear || !R.nearestLane) return null;
  const tgt = R.nearestLane(at.x, at.z, 60);
  if (!tgt) return null;
  let start = null;
  for (let i = 0; i < 4 && !start; i++) start = R.randomLaneNear(tgt.x, tgt.z, 140, 260);
  if (!start) return null;
  let v = null;
  try {
    v = T.spawnAI(rec.id, { lane: start.lane, s: start.s, mode: 'goto', target: { x: tgt.x, z: tgt.z }, dest: { x: tgt.x, z: tgt.z }, keep: true, persistent: true, ambient: false, occupants: true, lod: 0, speedFactor: 0.85, aggression: 0.15, color: rec.color, onArrive: () => {
      if (delivery && delivery.v === v && delivery.phase === 'drive') handOver(delivery, false);
    } });
  } catch (err) {
    reportError(err, 'economy', 'courier.spawn');
  }
  if (!v) return null;
  v.ownedUid = rec.uid;
  v.locked = false;
  applyUpgrades(v, Object.assign({}, rec.upgrades || {}, { color: rec.color, plate: rec.plate }));
  rec.live = v;
  rec.state = 'out';
  endDelivery();
  delivery = { uid: rec.uid, v, t: 0, phase: 'drive', courier: true, target: { x: tgt.x, y: tgt.y, z: tgt.z } };
  if (G.ui && G.ui.minimap && G.ui.minimap.addBlip) G.ui.minimap.addBlip({ id: 'eco_delivery', entity: v, icon: CLASS_ICON[def.class] || 'car', color: '#2DE2E6', label: def.name + '(配送中)', route: true, edge: true, blink: true });
  sfx('ui_notify');
  toast(def.name + ' を配送中', 'info', 'car', 'スタッフが運転して届けます(GPS に表示)');
  G.events.emit('garage:deliver', { record: rec, vehicle: v, courier: true });
  return v;
}

function updateCourier(d) {
  const v = d.v;
  if (!v || v.alive === false || v.wrecked) {
    delivery = null;
    if (G.ui && G.ui.minimap && G.ui.minimap.removeBlip) G.ui.minimap.removeBlip('eco_delivery');
    return;
  }
  const pl = G.player;
  if (pl && pl.vehicle === v) {
    handOver(d, false);
    return;
  }
  const near = pl && pl.pos && (v.pos.x - pl.pos.x) ** 2 + (v.pos.z - pl.pos.z) ** 2 < 14 * 14 && Math.abs(v.speed || 0) < 3;
  if (near || d.t > DELIVERY_TIMEOUT || (!v.ai && d.t > 2)) {
    handOver(d, d.t > DELIVERY_TIMEOUT || !v.ai);
    return;
  }
  // a long detour out of sight: the courier "knows a shortcut" — hop onto a lane closer in
  if (!d.hopped && d.t > 28 && pl && pl.pos) hopCloser(d, v, pl);
}

function hopCloser(d, v, pl) {
  const R = G.roads;
  const A = G.aiDrivers;
  const tg = d.target;
  const dv = Math.hypot(v.pos.x - tg.x, v.pos.z - tg.z);
  const seen = Math.hypot(v.pos.x - pl.pos.x, v.pos.z - pl.pos.z) < 95;
  if (dv < 110 || seen || !R || !R.randomLaneNear || !A || !A.attach) return;
  d.hopped = true;
  for (let i = 0; i < 6; i++) {
    const c = R.randomLaneNear(tg.x, tg.z, 70, 120);
    if (!c || Math.hypot(c.x - pl.pos.x, c.z - pl.pos.z) < 80) continue;
    try {
      if (v.setTransform) v.setTransform(c.x, NaN, c.z, Number.isFinite(c.yaw) ? c.yaw : v.yaw || 0);
      A.attach(v, { mode: 'goto', target: { x: tg.x, z: tg.z }, dest: { x: tg.x, z: tg.z }, lane: c.lane, s: c.s, speedFactor: 0.85, aggression: 0.15, ambient: false, occupants: true, onArrive: () => {
        if (delivery === d && d.phase === 'drive') handOver(d, false);
      } });
    } catch (err) {
      reportError(err, 'economy', 'courier.hop');
    }
    return;
  }
}

/** the courier parks, gets out, says a line and walks off; `snap` = place the car at the kerb first */
function handOver(d, snap) {
  const v = d.v;
  d.phase = 'ready';
  d.t = 0;
  if (!v || v.alive === false) return;
  if (snap && d.target && v.setTransform && !playerIn(v)) {
    const R = G.roads;
    const n = R && R.nearestLane ? R.nearestLane(d.target.x, d.target.z, 40) : null;
    let yaw = v.yaw || 0;
    if (n && n.lane && R.lanePoint) {
      const lp = R.lanePoint(n.lane, n.s, {});
      if (lp && Number.isFinite(lp.dx)) yaw = Math.atan2(lp.dx, lp.dz);
    }
    v.setTransform(d.target.x, NaN, d.target.z, yaw);
  }
  let npc = v.driver && v.driver.type !== 'player' ? v.driver : null;
  try {
    if (npc) {
      if (typeof npc.exitVehicle === 'function') npc.exitVehicle({});
      else v.exit(npc, {});
      if (v.seatOf && v.seatOf(npc) >= 0) v.exit(npc, { instant: true });
      if (v.seatOf && v.seatOf(npc) >= 0) npc = null;
    }
  } catch (err) {
    reportError(err, 'economy', 'courier.exit');
    npc = null;
  }
  try {
    const drv = G.aiDrivers && G.aiDrivers.of ? G.aiDrivers.of(v) : v.ai;
    if (drv && drv.detach) drv.detach();
  } catch (err) {
    reportError(err, 'economy', 'courier.detach');
  }
  if (v.setControls && !playerIn(v)) v.setControls({ throttle: 0, brake: 1, handbrake: 1, steer: 0 });
  v.locked = false;
  if (npc && npc.alive !== false) {
    if (G.ui && G.ui.speechBubble) G.ui.speechBubble(npc, 'お待たせしました!キーはつけたままです', 3);
    try {
      if (npc.setBehavior) npc.setBehavior('wander');
    } catch (_) {
      /* ignore */
    }
  }
  const def = v.def || {};
  if (G.ui && G.ui.minimap && G.ui.minimap.addBlip) G.ui.minimap.addBlip({ id: 'eco_delivery', entity: v, icon: CLASS_ICON[def.class] || 'car', color: '#2DE2E6', label: (def.name || '') + '(到着)', route: true, edge: true });
  if (!playerIn(v)) {
    sfx('ui_notify');
    toast((def.name || '車') + ' が到着しました', 'good', 'car', 'ナンバー ' + (v.plate || ''));
  }
}

/** skipHours(h) — jumps the clock forward (day roll-over included); business income accrues */
export function skipHours(h) {
  const T = G.time;
  if (!T) return;
  const total = T.hour + h;
  const days = Math.floor(total / 24);
  if (days > 0) {
    for (let i = 0; i < days; i++) {
      T.day++;
      G.events.emit('time:day', { day: T.day });
    }
  }
  T.setHour(total % 24);
  // after a skip the weather is whatever the schedule says for the new hour (no long blend)
  const Wt = G.weather;
  try {
    if (Wt && Wt.auto && Wt.scheduledAt && Wt.set) {
      const want = Wt.scheduledAt(T.day * 24 + T.hour);
      if (want && want !== Wt.current) Wt.set(want, { instant: true });
    }
  } catch (err) {
    reportError(err, 'economy', 'skip.weather');
  }
  // the market kept trading while the player slept
  const St = G.economy && G.economy.stocks;
  if (St && St.step) for (let i = 0, n = Math.min(24, Math.round(h * 2)); i < n; i++) St.step();
}

// ------------------------------------------------------------------------------------------------
// UI: home menu, property card, apps
// ------------------------------------------------------------------------------------------------

function itemName(id) {
  const I = G.inventory;
  const d = I && I.itemDefs && I.itemDefs[id];
  if (d) return d.name;
  const W = G.weapons && G.weapons.defs && G.weapons.defs[id];
  return W ? W.name : id;
}

function openStash(P) {
  const I = G.inventory;
  let handle = null;
  const putItems = () => {
    const out = [];
    const list = I && I.list ? I.list() : [];
    for (const it of list) {
      const id = it.id || it;
      const n = it.count !== undefined ? it.count : it.n !== undefined ? it.n : I.count ? I.count(id) : 0;
      if (!id || id === 'phone' || !(n > 0) || (G.weapons && G.weapons.defs && G.weapons.defs[id])) continue;
      out.push({ id: 'put_' + id, label: itemName(id), sub: '所持 ' + n, icon: (I.itemDefs[id] && I.itemDefs[id].icon) || 'bag', value: '預ける', detail: false, action: () => {
        P.stashPut(id, n);
        handle.setItems(putItems());
      } });
    }
    return out;
  };
  const takeItems = () => P.stashList().map((s) => ({ id: 'take_' + s.id, label: itemName(s.id), sub: '保管 ' + s.n, icon: (I && I.itemDefs[s.id] && I.itemDefs[s.id].icon) || 'bag', value: '取り出す', detail: false, action: () => {
    P.stashTake(s.id, s.n);
    handle.setItems(takeItems());
  } }));
  handle = G.ui.listPanel({
    title: '保管庫',
    sub: 'どの物件からも同じ保管庫を使えます',
    icon: 'bag',
    money: false,
    tabs: [{ id: 'take', label: '取り出す', items: takeItems() }, { id: 'put', label: '預ける', items: putItems() }],
    onTab: (t) => handle && handle.setItems(t.id === 'take' ? takeItems() : putItems()),
    empty: '何もありません',
  });
}

function garageItems(P, homeFilter, handle, rebuild) {
  const out = [];
  for (const r of garage) {
    if (homeFilter && r.home !== homeFilter) continue;
    const def = vehicleDef(r.id);
    const hp = P.get(r.home);
    const st = r.state === 'wrecked' ? '大破' : r.state === 'out' ? '外出中' : '保管中';
    out.push({
      id: r.uid,
      label: def ? def.name : r.id,
      sub: st + '・' + (hp ? hp.name : '') + '・' + (r.plate || ''),
      icon: (def && CLASS_ICON[def.class]) || 'car',
      iconColor: r.color !== undefined ? '#' + (r.color >>> 0).toString(16).padStart(6, '0').slice(-6) : undefined,
      value: st,
      detail: false,
      action: () => openGarageRecord(P, r, rebuild),
    });
  }
  return out;
}

function openGarageRecord(P, r, after) {
  const def = vehicleDef(r.id);
  const choices = [];
  if (r.state === 'wrecked') choices.push({ label: '保険で修理 ' + yen(P.insuranceFee(r)), icon: 'shield', action: () => P.insure(r.uid) });
  else choices.push({ label: '近くに届けてもらう ' + yen(DELIVERY_FEE), icon: 'car', action: () => {
    if (G.ui.closePanel) G.ui.closePanel();
    P.deliver(r.uid);
  } });
  choices.push({ label: '売却する', icon: 'cash', style: 'danger', action: () => {
    const got = P.sellVehicle(r.uid);
    if (got > 0) toast(def.name + ' を ' + yen(got) + ' で売却した', 'money', 'cash');
  } });
  choices.push({ label: '戻る', icon: 'back' });
  G.ui.dialog({ title: def ? def.name : r.id, text: 'ナンバー ' + (r.plate || '-') + '\n改造: ' + upgradesText(r.upgrades), icon: (def && CLASS_ICON[def.class]) || 'car', choices }).then(() => {
    if (typeof after === 'function') after();
  });
}

function upgradesText(u) {
  if (!u) return 'なし';
  const parts = [];
  if (u.engine) parts.push('エンジン' + u.engine);
  if (u.brakes) parts.push('ブレーキ' + u.brakes);
  if (u.tyres) parts.push('タイヤ' + u.tyres);
  if (u.armor) parts.push('装甲' + u.armor);
  if (u.nitro) parts.push('ニトロ');
  return parts.length ? parts.join(' / ') : 'なし';
}

function openHome(P, p) {
  const shops = G.shops;
  const items = [
    { id: 'sleep', label: '朝まで眠る', sub: '体力全回復・セーブ・時間が進む', icon: 'bed', detail: false, action: () => {
      G.ui.closePanel();
      P.sleep(p.id, 'morning');
    } },
    { id: 'nap', label: '仮眠する(3時間)', sub: '体力全回復・セーブ', icon: 'clock', detail: false, action: () => {
      G.ui.closePanel();
      P.sleep(p.id, 3);
    } },
    { id: 'wardrobe', label: 'ワードローブ', sub: '持っている服に無料で着替える', icon: 'shirt', detail: false, action: () => shops && shops.openWardrobe && shops.openWardrobe({ home: true }) },
    { id: 'stash', label: '保管庫', sub: 'アイテムを預ける・取り出す', icon: 'bag', detail: false, action: () => openStash(P) },
    { id: 'garage', label: 'ガレージ', sub: usedSlots(p) + ' / ' + p.slots + ' 台' + (p.heli ? '・ヘリポート' : '') + (p.dock ? '・桟橋' : ''), icon: 'parking', detail: false, action: () => {
      let h = null;
      const rebuild = () => h && G.ui.panelOpen === 'list' && h.setItems(garageItems(P, p.id, h, rebuild));
      h = G.ui.listPanel({ title: 'ガレージ', sub: p.name, icon: 'parking', money: false, items: garageItems(P, p.id, null, rebuild), empty: '車を家の前に停めて「ガレージに入れる」' });
    } },
  ];
  G.ui.listPanel({ title: p.name, sub: p.district + '・セーフハウス', icon: 'home', money: false, items });
  ecoHint('eco_home', '眠るとセーブされます。家の前に車を停めると「ガレージに入れる」で保管できます。', { title: 'セーフハウス', icon: 'home' });
}

function propSpec(P, p) {
  const isBiz = p.kind === 'business';
  const stats = [{ label: '場所', value: p.district || '-' }, { label: '価格', value: p.price > 0 ? yen(p.price) : '無料' }];
  if (isBiz) {
    stats.push({ label: '収入(現在)', value: yen(Math.round(P.hourly(p.id))) + ' / 時' });
    if (p.owned) stats.push({ label: '未回収', value: yen(Math.floor(p.pending)) });
  } else {
    stats.push({ label: 'ガレージ', value: p.slots + ' 台' });
    const f = [];
    if (p.heli) f.push('ヘリポート');
    if (p.dock) f.push('桟橋');
    f.push('ベッド', 'ワードローブ', '保管庫');
    stats.push({ label: '設備', value: f.join('・') });
  }
  return stats;
}

/**
 * confirmPropBuy(P, p, back) — every property purchase asks first (G.ui.confirm: name, price,
 * balance after the purchase); one that cannot be afforded says why (price, money, shortfall).
 * `back()` reopens the screen the purchase started from (the confirm replaces the open panel).
 */
let propBuyBusy = false;
function confirmPropBuy(P, p, back) {
  if (!p || p.owned || propBuyBusy) return;
  const E = G.economy;
  const money = E && Number.isFinite(E.money) ? E.money : 0;
  const reopen = () => {
    try {
      if (typeof back === 'function' && !G.ui.panelOpen) back();
    } catch (err) {
      reportError(err, 'economy', 'property.reopen');
    }
  };
  const buyNow = () => {
    const r = P.buy(p.id);
    if (!r.ok) {
      sfx('ui_error');
      toast(r.text, 'bad', 'wallet');
    }
    return r.ok;
  };
  if (!G.ui || typeof G.ui.confirm !== 'function') return void buyNow();
  propBuyBusy = true;
  const done = () => {
    propBuyBusy = false;
  };
  if (!E.canAfford(p.price)) {
    sfx('ui_error');
    const t = 'お金が足りません。\n価格 ' + yen(p.price) + '\n所持金 ' + yen(money) + '(あと ' + yen(p.price - money) + ')';
    const pr = G.ui.dialog ? G.ui.dialog({ title: p.name + 'は購入できません', text: t, icon: 'warning', choices: [{ label: 'OK' }] }) : null;
    if (pr && pr.then) pr.then(() => (done(), reopen()), done);
    else done();
    return;
  }
  G.ui
    .confirm({ title: p.name, text: 'この物件を購入しますか?\n価格 ' + yen(p.price) + '\n購入後の残高 ' + yen(money - p.price), ok: '購入する', cancel: 'やめる', icon: 'cart' })
    .then((ok) => {
      done();
      if (!ok || !buyNow()) reopen();
    }, done);
}

function openPropertyCard(P, p) {
  const isBiz = p.kind === 'business';
  const choices = [];
  // the card's 購入する asks once more with the balance after the purchase (the dialog closes first)
  if (!p.owned) choices.push({ label: '購入する ' + yen(p.price), icon: 'cart', style: 'primary', action: () => {
    confirmPropBuy(P, p, () => openPropertyCard(P, p));
  } });
  choices.push({ label: 'やめる', icon: 'close' });
  const text = (isBiz ? p.biz.desc + '\n' : '') + propSpec(P, p).map((s) => s.label + ': ' + s.value).join('\n');
  G.ui.dialog({ title: p.name, speaker: isBiz ? p.biz.label : '不動産', icon: isBiz ? p.biz.icon : 'safehouse', text, choices });
}

function registerApps(P) {
  if (!G.ui || typeof G.ui.registerPhoneApp !== 'function') return;
  const views = G.phone && G.phone.views;
  const detail = (p, c, nav) => {
    const isBiz = p.kind === 'business';
    const actions = [];
    if (!p.owned) actions.push({ label: '購入する ' + yen(p.price), icon: 'cart', action: () => {
      // the confirm replaces the phone; reopen the app on this property afterwards
      confirmPropBuy(P, p, () => {
        if (!G.phone || !G.phone.open || !G.phone.open('realestate')) return;
        if (G.phone.push) G.phone.push({ title: p.name, render: (c2, n3) => detail(p, c2, n3) });
      });
    } });
    if (isBiz && p.owned) actions.push({ label: '売上を送金(手数料5%)', icon: 'cash', disabled: p.pending < 1, action: () => {
      P.collectAll({ remote: true });
      if (nav && nav.refresh) nav.refresh();
    } });
    if (!isBiz && p.owned) actions.push({ label: 'ファストトラベル', icon: 'nav', action: () => {
      if (G.phone && G.phone.close) G.phone.close();
      P.fastTravel(p.id);
    } });
    actions.push({ label: '地図で見る', icon: 'map', variant: 'glass', action: () => {
      if (G.ui.minimap && G.ui.minimap.setWaypoint) G.ui.minimap.setWaypoint(p.poi.x, p.poi.z);
      if (G.phone && G.phone.close) G.phone.close();
      if (G.minimap && G.minimap.open) G.minimap.open({ focus: { x: p.poi.x, z: p.poi.z }, zoom: 2, select: p.poi.id });
    } });
    views.detail(c, { icon: isBiz ? p.biz.icon : p.heli ? 'helipad' : 'safehouse', color: p.owned ? '#3DDC97' : isBiz ? '#FFB547' : '#2DE2E6', title: p.name, sub: p.owned ? '所有中' : isBiz ? p.biz.label : 'セーフハウス', text: isBiz ? p.biz.desc : '', stats: propSpec(P, p), actions }, nav);
  };
  const row = (p) => ({
    label: p.name,
    sub: (p.district || '') + (p.kind === 'business' ? '・' + yen(Math.round(P.hourly(p.id))) + '/時' : '・ガレージ ' + p.slots + '台'),
    icon: p.kind === 'business' ? p.biz.icon : p.heli ? 'helipad' : 'safehouse',
    iconColor: p.owned ? '#3DDC97' : undefined,
    value: p.owned ? '所有' : yen(p.price),
    _p: p,
  });
  if (G.phone && G.phone.createApp && views) {
    G.phone.createApp({
      id: 'realestate',
      name: '不動産',
      icon: 'safehouse',
      color: '#FF8A3D',
      order: 44,
      type: 'tabs',
      header: (c) => {
        const s = P.incomeSummary();
        const owned = P.ownedIds().length;
        c.appendChild(Object.assign(document.createElement('div'), { className: 'mg-pa-sec', textContent: '所有 ' + owned + ' 件・ビジネス収入 ' + yen(s.perDay) + '/日' }));
      },
      tabs: () => [
        { id: 'safe', label: '物件', items: P.list.filter((p) => p.kind === 'safehouse').sort((a, b) => a.price - b.price).map(row) },
        { id: 'biz', label: 'ビジネス', items: P.list.filter((p) => p.kind === 'business').sort((a, b) => a.price - b.price).map(row) },
        { id: 'own', label: '所有', items: P.list.filter((p) => p.owned).map(row) },
      ],
      onSelect: (it, nav) => nav.push({ title: it.label, render: (c, n2) => detail(it._p, c, n2 || nav) }),
      empty: '物件がありません',
    });
    G.phone.createApp({
      id: 'garage',
      name: 'ガレージ',
      icon: 'parking',
      color: '#2DE2E6',
      order: 46,
      header: (c) => {
        c.appendChild(Object.assign(document.createElement('div'), { className: 'mg-pa-sec', textContent: '所有車 ' + garage.length + ' 台・空き ' + P.freeSlots() + ' 台' }));
      },
      items: () => garageItems(P, null, null, null).map((it) => Object.assign(it, { action: undefined, _uid: it.id })),
      onSelect: (it, nav) => {
        const r = garage.find((x) => x.uid === it._uid);
        if (!r) return;
        const def = vehicleDef(r.id);
        nav.push({ title: def ? def.name : r.id, render: (c, n2) => {
          const actions = [];
          if (r.state === 'wrecked') {
            actions.push({ label: '保険で修理して届ける ' + yen(P.insuranceFee(r)), icon: 'shield', disabled: !G.economy.canAfford(P.insuranceFee(r)), action: () => {
              if (P.insure(r.uid, { deliver: true }) && G.phone && G.phone.close) G.phone.close();
            } });
            actions.push({ label: '保険で修理(ガレージ保管)', icon: 'parking', variant: 'glass', disabled: !G.economy.canAfford(P.insuranceFee(r)), action: () => {
              P.insure(r.uid);
              (n2 || nav).back && (n2 || nav).back();
            } });
          } else actions.push({ label: '近くに届けてもらう ' + yen(DELIVERY_FEE), icon: 'car', action: () => {
            if (P.deliver(r.uid) && G.phone && G.phone.close) G.phone.close();
          } });
          if (r.live && r.live.alive !== false && !r.live.wrecked) {
            const v = r.live;
            actions.push({ label: v.locked ? 'アンロック' : 'ロックする', icon: v.locked ? 'unlock' : 'lock', variant: 'glass', action: () => {
              v.locked = !v.locked;
              if (!v.locked && v.alarmActive && v.stopAlarm) v.stopAlarm();
              sfx('ui_tap', { pos: v.pos, volume: 0.6, pitch: v.locked ? 1.8 : 1.4 });
              toast(v.locked ? 'ロックしました' : 'ロックを解除しました', 'info', v.locked ? 'lock' : 'unlock', r.plate || '');
              (n2 || nav).refresh && (n2 || nav).refresh();
            } });
            actions.push({ label: '地図で見る', icon: 'map', variant: 'glass', action: () => {
              if (G.phone && G.phone.close) G.phone.close();
              if (G.minimap && G.minimap.open) G.minimap.open({ focus: { x: v.pos.x, z: v.pos.z }, zoom: 2 });
            } });
          }
          actions.push({ label: '売却する', icon: 'cash', variant: 'danger', action: () => {
            const got = P.sellVehicle(r.uid);
            if (got > 0) toast(def.name + ' を ' + yen(got) + ' で売却した', 'money', 'cash');
            (n2 || nav).back && (n2 || nav).back();
          } });
          const hp = P.get(r.home);
          views.detail(c, { icon: (def && CLASS_ICON[def.class]) || 'car', color: r.color !== undefined ? '#' + (r.color >>> 0).toString(16).padStart(6, '0').slice(-6) : '#2DE2E6', title: def ? def.name : r.id, sub: r.plate,
            stats: [{ label: '保管場所', value: hp ? hp.name : '-' }, { label: '状態', value: r.state === 'wrecked' ? '大破' : r.state === 'out' ? '外出中' : '保管中' }, { label: '改造', value: upgradesText(r.upgrades) }, { label: '査定額', value: yen(Math.round((vehicleValue(r.id) || 0) * 0.5)) }], actions }, n2 || nav);
        } });
      },
      empty: '所有している車はありません。ディーラーで買うか、盗んだ車を家の前で「ガレージに入れる」',
    });
  }
}
