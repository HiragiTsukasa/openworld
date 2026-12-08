// MUGEN CITY — statistics, achievements, skills and completion (G.stats, ARCHITECTURE §16).
// Module `economy`. See docs/api/economy.md.
//
// * Counters: `inc(key, n)`, `get`, `set`, `max` (records), `all()`. Other modules feed their own
//   keys (deaths, missionsCompleted, police_escapes, wanted_max, photos, trainRides …); this
//   system tracks distances by travel mode, play time, money flow, combat, vehicles, stunts and
//   records from canonical events.
// * Achievements (ACHIEVEMENTS, 50+): bound to a counter (or a derived value) and a goal;
//   unlocked automatically with a toast, `level_up` sound and an optional cash reward.
//   Event `stats:achievement {id, def}`.
// * Skills (driving, shooting, stamina, strength, flying, stealth): XP from use, levels 0..10,
//   `perk(name)` exposes the small bonuses (shop discounts, stamina regen, max health …).
//   Event `stats:skill {skill, level, prev}`.
// * `completion()` → 0..100 (achievements, properties, skills, missions, collectibles).
// * Phone app 「ステータス」 (概要 / スキル / 記録 / 実績). Save key `stats`.

import { G, registerSystem, reportError } from '../core/game.js';
import { el, esc, injectCSS } from '../ui/theme.js';

const values = Object.create(null);
const unlocked = new Set();
const xp = Object.create(null);

// ------------------------------------------------------------------------------------------------
// skills
// ------------------------------------------------------------------------------------------------

export const SKILLS = {
  driving: { label: '運転', icon: 'steer', color: '#2DE2E6', perk: '改造・修理が安くなり、スタントボーナスが増える' },
  shooting: { label: '射撃', icon: 'target', color: '#FF3D71', perk: '弾薬が安くなり、銃砲店の品揃えが増える' },
  stamina: { label: 'スタミナ', icon: 'run', color: '#3DDC97', perk: 'スタミナの回復が早くなる' },
  strength: { label: '筋力', icon: 'dumbbell', color: '#FFB547', perk: '最大体力が増える' },
  flying: { label: '飛行', icon: 'plane', color: '#8FA8FF', perk: '航空機・ヘリが安く買える' },
  stealth: { label: 'ステルス', icon: 'eye_off', color: '#B98CFF', perk: '万引き・強盗で見つかりにくくなる' },
};
const SKILL_IDS = Object.keys(SKILLS);
const MAX_LEVEL = 10;
/** xp needed for level L (L 1..10): 25·L² → level 10 at 2500 xp */
const xpFor = (l) => 25 * l * l;
function levelOf(v) {
  let l = Math.floor(Math.sqrt(Math.max(0, v) / 25));
  if (l > MAX_LEVEL) l = MAX_LEVEL;
  return l;
}

// ------------------------------------------------------------------------------------------------
// achievements
// ------------------------------------------------------------------------------------------------

const sumKeys = (...keys) => () => keys.reduce((s, k) => s + (values[k] || 0), 0);

/** {id, title, desc, icon, key | value(), goal, reward (¥), hidden} */
export const ACHIEVEMENTS = [
  { id: 'first_steps', title: 'はじめの一歩', desc: '徒歩で 1 km 移動する', icon: 'run', key: 'distFoot', goal: 1000, reward: 1000 },
  { id: 'marathon', title: 'マラソンランナー', desc: '徒歩で 42 km 移動する', icon: 'run', key: 'distFoot', goal: 42195, reward: 30000 },
  { id: 'road_trip', title: 'ドライブ好き', desc: '車で 50 km 走る', icon: 'car', key: 'distDrive', goal: 50000, reward: 20000 },
  { id: 'island_lap', title: '島一周', desc: '車で 300 km 走る', icon: 'route', key: 'distDrive', goal: 300000, reward: 100000 },
  { id: 'biker', title: '風になる', desc: '二輪で 20 km 走る', icon: 'scooter', key: 'distBike', goal: 20000, reward: 15000 },
  { id: 'sky_high', title: '空の旅', desc: '20 km 飛行する', icon: 'plane', key: 'distFly', goal: 20000, reward: 30000 },
  { id: 'sailor', title: '船乗り', desc: '船で 10 km 航行する', icon: 'boat', key: 'distBoat', goal: 10000, reward: 20000 },
  { id: 'swimmer', title: 'スイマー', desc: '1 km 泳ぐ', icon: 'swim', key: 'distSwim', goal: 1000, reward: 10000 },
  { id: 'speed_demon', title: 'スピード狂', desc: '時速 250 km を出す', icon: 'speed', key: 'maxSpeedKmh', goal: 250, reward: 25000 },
  { id: 'big_air', title: '大ジャンプ', desc: '車で 3 秒間宙を舞う', icon: 'ramp', key: 'longestAir', goal: 3, reward: 20000 },
  { id: 'stuntman', title: 'スタントマン', desc: 'スタントを 25 回決める', icon: 'star', key: 'stunts', goal: 25, reward: 50000 },
  { id: 'first_theft', title: '出来心', desc: '車を盗む', icon: 'key', key: 'vehiclesStolen', goal: 1, reward: 0 },
  { id: 'car_thief', title: '車泥棒', desc: '車を 50 台盗む', icon: 'key', key: 'vehiclesStolen', goal: 50, reward: 40000 },
  { id: 'demolition', title: '解体屋', desc: '車を 25 台破壊する', icon: 'explosion', key: 'vehiclesDestroyed', goal: 25, reward: 30000 },
  { id: 'boom', title: '花火師', desc: '爆発を 50 回起こす', icon: 'bomb', key: 'explosions', goal: 50, reward: 30000 },
  { id: 'wanted5', title: '指名手配', desc: '手配度 5 に達する', icon: 'police', key: 'wanted_max', goal: 5, reward: 0 },
  { id: 'wanted6', title: '島の最重要人物', desc: '手配度 6 に達する', icon: 'siren', key: 'wanted_max', goal: 6, reward: 60000, hidden: true },
  { id: 'escape_artist', title: '逃げ切り名人', desc: '警察から 10 回逃げ切る', icon: 'run', key: 'police_escapes', goal: 10, reward: 50000 },
  { id: 'sharpshooter', title: '狙撃手', desc: '銃弾を 500 発命中させる', icon: 'target', key: 'shotsHit', goal: 500, reward: 40000 },
  { id: 'brawler', title: '喧嘩上等', desc: '格闘攻撃を 50 回当てる', icon: 'punch', key: 'meleeHits', goal: 50, reward: 15000 },
  { id: 'millionaire', title: '百万長者', desc: '資産 ¥1,000,000 に到達する', icon: 'yen', key: 'maxNetWorth', goal: 1e6, reward: 0 },
  { id: 'billionaire', title: '億万長者', desc: '資産 ¥100,000,000 に到達する', icon: 'crown', key: 'maxNetWorth', goal: 1e8, reward: 0 },
  { id: 'big_spender', title: '浪費家', desc: '合計 ¥1,000,000 使う', icon: 'cart', key: 'moneySpent', goal: 1e6, reward: 20000 },
  { id: 'homeowner', title: 'マイホーム', desc: '物件を 2 件所有する', icon: 'home', key: 'propertiesOwned', goal: 2, reward: 30000 },
  { id: 'tycoon', title: '不動産王', desc: '物件を 8 件所有する', icon: 'safehouse', key: 'propertiesOwned', goal: 8, reward: 500000 },
  { id: 'entrepreneur', title: '起業家', desc: 'ビジネスを買収する', icon: 'store', key: 'businessesOwned', goal: 1, reward: 20000 },
  { id: 'mogul', title: '実業家', desc: 'ビジネスを 5 件所有する', icon: 'crown', key: 'businessesOwned', goal: 5, reward: 300000 },
  { id: 'investor', title: '投資家', desc: '株を 10 回取引する', icon: 'arrow_up', key: 'stockTrades', goal: 10, reward: 10000 },
  { id: 'wolf', title: '相場師', desc: '株で ¥500,000 の利益を出す', icon: 'coin', key: 'stockProfit', goal: 500000, reward: 50000 },
  { id: 'jackpot', title: 'ジャックポット', desc: 'スロットで大当たりを出す', icon: 'dice', key: 'slotJackpots', goal: 1, reward: 0 },
  { id: 'blackjack', title: 'ブラックジャック!', desc: 'ブラックジャックで 21 を揃える', icon: 'card', key: 'blackjacks', goal: 1, reward: 5000 },
  { id: 'high_roller', title: 'ハイローラー', desc: 'カジノで合計 ¥1,000,000 勝つ', icon: 'gem', key: 'casinoWon', goal: 1e6, reward: 0 },
  { id: 'holdup', title: '手を上げろ', desc: '店を襲う', icon: 'w_pistol', key: 'holdups', goal: 1, reward: 0 },
  { id: 'bank_job', title: '銀行強盗', desc: '銀行を襲う', icon: 'bank', key: 'bankHeists', goal: 1, reward: 0, hidden: true },
  { id: 'sticky_fingers', title: '万引き常習犯', desc: '万引きを 10 回成功させる', icon: 'hand', key: 'shoplifts', goal: 10, reward: 0 },
  { id: 'fashionista', title: 'おしゃれ番長', desc: '服を 15 点買う', icon: 'shirt', key: 'clothesBought', goal: 15, reward: 20000 },
  { id: 'new_look', title: 'イメチェン', desc: '床屋で髪型を変える', icon: 'scissors', key: 'haircuts', goal: 1, reward: 2000 },
  { id: 'gearhead', title: 'カスタム職人', desc: '車を 10 回改造する', icon: 'wrench', key: 'upgradesBought', goal: 10, reward: 30000 },
  { id: 'car_collector', title: 'コレクター', desc: '乗り物を 5 台購入する', icon: 'car', key: 'vehiclesBought', goal: 5, reward: 100000 },
  { id: 'gourmet', title: '食通', desc: '飲食店で 20 回食事する', icon: 'bowl', key: 'mealsEaten', goal: 20, reward: 10000 },
  { id: 'bar_hopper', title: 'はしご酒', desc: 'お酒を 10 杯飲む', icon: 'glass', key: 'drinks', goal: 10, reward: 5000 },
  { id: 'gym_rat', title: 'ジム通い', desc: 'ジムで 10 回トレーニングする', icon: 'dumbbell', key: 'gymSessions', goal: 10, reward: 15000 },
  { id: 'arcade_ace', title: 'ゲーセンの主', desc: '反射神経ゲームで 900 点以上', icon: 'gamepad', key: 'arcadeBest', goal: 900, reward: 10000 },
  { id: 'angler', title: '釣り人', desc: '魚を 10 匹釣る', icon: 'fish', key: 'fishCaught', goal: 10, reward: 10000 },
  { id: 'treasure', title: '宝探し', desc: 'ムゲンコインを 25 枚集める', icon: 'gem', key: 'collectibles', goal: 25, reward: 50000 },
  { id: 'pilgrim', title: '参拝者', desc: '神社に 5 回お参りする', icon: 'torii', key: 'shrineVisits', goal: 5, reward: 10000 },
  { id: 'photographer', title: 'カメラマン', desc: '写真を 20 枚撮る', icon: 'camera', key: 'photos', goal: 20, reward: 10000 },
  { id: 'commuter', title: '公共交通マスター', desc: '電車・バス・タクシー・フェリーに計 10 回乗る', icon: 'train', value: sumKeys('trainRides', 'busRides', 'taxiRides', 'ferryRides'), goal: 10, reward: 10000 },
  { id: 'resident', title: '無限の住人', desc: '3 時間プレイする', icon: 'clock', key: 'playTime', goal: 10800, reward: 50000 },
  { id: 'mission_master', title: '仕事人', desc: 'ミッションを 10 回クリアする', icon: 'mission', key: 'missionsCompleted', goal: 10, reward: 50000 },
  { id: 'hero', title: '町のヒーロー', desc: 'ひったくりを 3 回阻止する', icon: 'shield', key: 'muggingsStopped', goal: 3, reward: 20000 },
  { id: 'master', title: '達人', desc: 'スキルを 1 つ最大レベルにする', icon: 'medal', key: 'skillMax', goal: MAX_LEVEL, reward: 100000 },
  { id: 'well_rested', title: '早寝早起き', desc: '自宅で 5 回眠る', icon: 'bed', key: 'sleeps', goal: 5, reward: 5000 },
  { id: 'never_give_up', title: '七転び八起き', desc: '10 回ダウンする', icon: 'heart', key: 'deaths', goal: 10, reward: 0 },
  { id: 'jailbird', title: '前科者', desc: '5 回逮捕される', icon: 'bars', key: 'busted', goal: 5, reward: 0 },
];
const ACH_BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));
/** counter key → achievements to check */
const byKey = new Map();
for (const a of ACHIEVEMENTS) {
  if (!a.key) continue;
  if (!byKey.has(a.key)) byKey.set(a.key, []);
  byKey.get(a.key).push(a);
}
const derived = ACHIEVEMENTS.filter((a) => typeof a.value === 'function');

const achEvent = { id: '', def: null };
const skillEvent = { skill: '', level: 0, prev: 0 };

// money:change reasons that are not income / spending (transfers, debug, load)
const NEUTRAL = /^(load|new|set|test|debug|reset)$|^bank:|^stock:/;

// ------------------------------------------------------------------------------------------------
// tracking state
// ------------------------------------------------------------------------------------------------

const track = { x: 0, z: 0, has: false, t: 0, airT: 0, checkT: 0, crouchT: 0, netT: 0 };

function playerVehicle() {
  const p = G.player;
  return (p && p.vehicle) || (G.vehicles && G.vehicles.playerVehicle) || null;
}

function modeOf(p) {
  if (!p) return null;
  const st = p.state;
  if (st === 'vehicle' || p.vehicle) {
    const v = playerVehicle();
    if (!v || !v.def) return null;
    if (v.driver !== p) return 'distPassenger';
    const c = v.def.class;
    if (c === 'heli' || c === 'plane' || (c === 'special' && v.def.flags && v.def.flags.hover)) return 'distFly';
    if (c === 'boat') return 'distBoat';
    if (c === 'bike' || c === 'bicycle') return 'distBike';
    return 'distDrive';
  }
  if (st === 'swim') return 'distSwim';
  if (st === 'foot' || st === 'climb') return 'distFoot';
  if (st === 'parachute' || st === 'glide' || st === 'jetpack') return 'distFly';
  return null;
}

// ------------------------------------------------------------------------------------------------
// the system
// ------------------------------------------------------------------------------------------------

export const stats = registerSystem({
  name: 'stats',
  order: 83,

  SKILLS,
  ACHIEVEMENTS,

  /**
   * inc(key, n=1) → new value. Unknown keys start at 0.
   * @param {string} key
   * @param {number} [n]
   * @returns {number}
   */
  inc(key, n = 1) {
    if (!key) return 0;
    const v = (values[key] || 0) + (Number(n) || 0);
    values[key] = v;
    this._check(key);
    return v;
  },

  /** get(key) → number (0 for unknown keys). */
  get(key) {
    return values[key] || 0;
  },

  /** set(key, value) — direct write. */
  set(key, value) {
    if (!key) return;
    values[key] = Number(value) || 0;
    this._check(key);
  },

  /** max(key, value) → stored value; keeps the larger one (records). */
  max(key, value) {
    const v = Number(value) || 0;
    if (!(values[key] >= v)) {
      values[key] = v;
      this._check(key);
    }
    return values[key];
  },

  /** all() → plain object copy of every counter. */
  all() {
    return Object.assign({}, values);
  },

  // ---- achievements ------------------------------------------------------------------------------

  /**
   * unlock(achievementId, {title, silent}?) → true when it was newly unlocked (toast, sound,
   * reward, `stats:achievement`). Unknown ids are accepted (custom achievements of other modules).
   */
  unlock(id, opts) {
    if (!id || unlocked.has(id)) return false;
    unlocked.add(id);
    const def = ACH_BY_ID.get(id) || null;
    const title = (opts && opts.title) || (def && def.title) || id;
    if (!(opts && opts.silent) && G.ready) {
      if (G.ui && G.ui.notify) G.ui.notify('実績解除: ' + title, { type: 'good', icon: (def && def.icon) || 'trophy', sub: def ? def.desc : undefined, duration: 4.5 });
      if (G.audio) G.audio.play('level_up', { volume: 0.8 });
    }
    if (def && def.reward > 0 && G.economy && G.economy.add) G.economy.add(def.reward, 'achievement');
    achEvent.id = id;
    achEvent.def = def;
    G.events.emit('stats:achievement', achEvent);
    return true;
  },

  /** isUnlocked(id) → boolean */
  isUnlocked(id) {
    return unlocked.has(id);
  },

  /** achievements → array of unlocked ids */
  get achievements() {
    return Array.from(unlocked);
  },

  /** achievementList() → [{id, title, desc, icon, goal, value, progress 0..1, unlocked, hidden, reward}] */
  achievementList() {
    return ACHIEVEMENTS.map((a) => {
      const v = a.value ? a.value() : values[a.key] || 0;
      return { id: a.id, title: a.title, desc: a.desc, icon: a.icon, goal: a.goal, value: v, progress: Math.max(0, Math.min(1, v / a.goal)), unlocked: unlocked.has(a.id), hidden: !!a.hidden, reward: a.reward || 0 };
    });
  },

  _check(key) {
    const list = byKey.get(key);
    if (!list) return;
    const v = values[key] || 0;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!unlocked.has(a.id) && v >= a.goal) this.unlock(a.id);
    }
  },

  _checkDerived() {
    for (let i = 0; i < derived.length; i++) {
      const a = derived[i];
      if (!unlocked.has(a.id) && a.value() >= a.goal) this.unlock(a.id);
    }
  },

  // ---- skills ---------------------------------------------------------------------------------------

  /** skills → skill ids */
  get skills() {
    return SKILL_IDS;
  },

  /**
   * addXp(skill, n) → level afterwards. Level-ups toast 「運転スキル Lv.3」 and emit `stats:skill`.
   * @param {string} name
   * @param {number} n
   */
  addXp(name, n) {
    if (!SKILLS[name] || !(n > 0)) return this.skillLevel(name);
    const prev = levelOf(xp[name] || 0);
    xp[name] = (xp[name] || 0) + n;
    const lvl = levelOf(xp[name]);
    if (lvl !== prev) {
      skillEvent.skill = name;
      skillEvent.level = lvl;
      skillEvent.prev = prev;
      if (G.ready && G.ui && G.ui.notify) G.ui.notify(SKILLS[name].label + 'スキル Lv.' + lvl, { type: 'good', icon: SKILLS[name].icon, sub: SKILLS[name].perk });
      if (G.ready && G.audio) G.audio.play('level_up', { volume: 0.6 });
      G.events.emit('stats:skill', skillEvent);
      this.max('skillMax', lvl);
      this._applyPerks();
    }
    return lvl;
  },

  /** skillLevel(name) → 0..10 */
  skillLevel(name) {
    return levelOf(xp[name] || 0);
  },

  /** skill(name) → {id, label, icon, color, perk, xp, level, next (xp for the next level), progress 0..1} */
  skill(name) {
    const d = SKILLS[name];
    if (!d) return null;
    const v = xp[name] || 0;
    const l = levelOf(v);
    const lo = xpFor(l);
    const hi = xpFor(Math.min(MAX_LEVEL, l + 1));
    return { id: name, label: d.label, icon: d.icon, color: d.color, perk: d.perk, xp: v, level: l, next: hi, progress: l >= MAX_LEVEL ? 1 : (v - lo) / Math.max(1, hi - lo) };
  },

  /**
   * perk(name) → number. Multipliers / bonuses derived from skill levels:
   * 'garageDiscount' (driving, 1 → 0.8), 'stuntBonus' (driving, 1 → 2), 'ammoDiscount' (shooting,
   * 1 → 0.75), 'gunTier' (shooting, 0..3), 'staminaRegen' (stamina, 1 → 1.6), 'maxHealth'
   * (strength, 100 → 130), 'aircraftDiscount' (flying, 1 → 0.7), 'stealth' (stealth, 0 → 1).
   */
  perk(name) {
    const L = (s) => this.skillLevel(s);
    switch (name) {
      case 'garageDiscount': return 1 - 0.02 * L('driving');
      case 'stuntBonus': return 1 + 0.1 * L('driving');
      case 'ammoDiscount': return 1 - 0.025 * L('shooting');
      case 'gunTier': return Math.min(3, Math.floor(L('shooting') / 3));
      case 'staminaRegen': return 1 + 0.06 * L('stamina');
      case 'maxHealth': return 100 + 3 * L('strength');
      case 'aircraftDiscount': return 1 - 0.03 * L('flying');
      case 'stealth': return L('stealth') / MAX_LEVEL;
      default: return 1;
    }
  },

  _applyPerks() {
    const p = G.player;
    if (!p) return;
    const want = this.perk('maxHealth');
    // only touch a max health in our own range (sandbox / scale may own other values)
    if (Number.isFinite(p.maxHealth) && p.maxHealth >= 100 && p.maxHealth <= 130 && p.maxHealth !== want) {
      const gain = want - p.maxHealth;
      p.maxHealth = want;
      if (gain > 0 && Number.isFinite(p.health) && p.health > 0) p.health = Math.min(want, p.health + gain);
      else if (p.health > want) p.health = want;
    }
  },

  // ---- completion -----------------------------------------------------------------------------------

  /** completion() → 0..100 (one decimal). */
  completion() {
    try {
      const ach = unlocked.size / ACHIEVEMENTS.length;
      let sk = 0;
      for (const s of SKILL_IDS) sk += this.skillLevel(s);
      sk /= SKILL_IDS.length * MAX_LEVEL;
      const E = G.economy;
      const prop = E && E.properties ? E.properties.completion() : 0;
      let mis = 0;
      const M = G.missions;
      if (M) {
        const list = Array.isArray(M.list) ? M.list : M.defs instanceof Map ? Array.from(M.defs.values()) : null;
        const total = list ? list.length : 0;
        const done = M.completed instanceof Set ? M.completed.size : typeof M.completedCount === 'number' ? M.completedCount : values.missionsCompleted || 0;
        mis = total > 0 ? Math.min(1, done / total) : Math.min(1, done / 30);
      }
      let col = 0;
      const W = G.world;
      const nCol = W && Array.isArray(W.pois) ? W.pois.filter((p) => p.type === 'collectible').length : 0;
      col = Math.min(1, (values.collectibles || 0) / Math.max(1, nCol || 50));
      const pct = ach * 35 + prop * 20 + sk * 15 + mis * 20 + col * 10;
      return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
    } catch (err) {
      reportError(err, 'stats', 'completion');
      return 0;
    }
  },

  /** reset() — new game: counters, achievements and skills cleared. */
  reset() {
    for (const k in values) delete values[k];
    for (const k in xp) delete xp[k];
    unlocked.clear();
    track.has = false;
    track.airT = 0;
  },

  // ---- lifecycle ------------------------------------------------------------------------------------

  init() {
    G.save.register('stats', {
      save: () => ({ values: Object.assign({}, values), unlocked: Array.from(unlocked), xp: Object.assign({}, xp) }),
      load: (d) => {
        if (!d) return;
        for (const k in values) delete values[k];
        for (const k in xp) delete xp[k];
        if (d.values) for (const k in d.values) values[k] = Number(d.values[k]) || 0;
        if (d.xp) for (const k in d.xp) if (SKILLS[k]) xp[k] = Number(d.xp[k]) || 0;
        unlocked.clear();
        if (Array.isArray(d.unlocked)) d.unlocked.forEach((id) => unlocked.add(id));
        this._applyPerks();
      },
    });
    const ev = G.events;
    const isPlayer = (e) => !!e && (e === G.player || (G.player && e === G.player.vehicle));
    // deaths are counted by player.js, missions by missions.js
    ev.on('player:busted', () => this.inc('busted'));
    ev.on('player:respawn', () => this._applyPerks());
    ev.on('vehicle:stolen', () => this.inc('vehiclesStolen'));
    ev.on('vehicle:destroyed', (e) => {
      const info = e && e.info;
      if (info && isPlayer(info.instigator)) this.inc('vehiclesDestroyed');
    });
    ev.on('explosion', (e) => {
      if (e && isPlayer(e.instigator)) this.inc('explosions');
    });
    ev.on('weapon:fire', (e) => {
      if (e && e.shooter === G.player) this.inc('shotsFired');
    });
    ev.on('damage', (e) => {
      const info = e && e.info;
      if (!info || !isPlayer(info.instigator) || e.target === G.player) return;
      if (info.type === 'bullet') {
        this.inc('shotsHit');
        this.addXp('shooting', 1);
      } else if (info.type === 'melee') {
        this.inc('meleeHits');
        this.addXp('strength', 2);
      }
    });
    ev.on('death', (e) => {
      const ent = e && e.entity;
      const info = e && e.info;
      if (!ent || !info || !isPlayer(info.instigator)) return;
      if (ent.type === 'npc') {
        this.inc('kills');
        if (G.police && G.police.isCop && G.police.isCop(ent)) this.inc('copsKilled');
        if (info.type === 'bullet') this.addXp('shooting', 3);
      }
    });
    ev.on('money:change', (e) => {
      if (!e || NEUTRAL.test(e.reason || '')) return;
      if (e.delta > 0) this.inc('moneyEarned', e.delta);
      else if (e.delta < 0) this.inc('moneySpent', -e.delta);
      this.max('maxMoney', e.money);
    });
    ev.on('inventory:change', (e) => {
      if (!e || !(e.delta > 0)) return;
      if (e.id === 'fish') this.inc('fishCaught', e.delta);
      else if (e.id === 'collectible') this.inc('collectibles', e.delta);
    });
    ev.on('stimulus', (e) => {
      if (e && e.kind === 'stunt' && isPlayer(e.source)) {
        this.inc('stunts');
        this.addXp('driving', 10);
      }
    });
    ev.on('police:escape', () => this.addXp('stealth', 15));
    ev.on('game:new', () => this.reset());
    ev.on('debug:resetState', () => this.reset());
  },

  start() {
    this._applyPerks();
    try {
      registerApp(this);
    } catch (err) {
      reportError(err, 'stats', 'app');
    }
  },

  fixedUpdate(dt) {
    const p = G.player;
    if (!p || !p.pos) return;
    values.playTime = (values.playTime || 0) + dt;
    // stamina perk: a little extra regeneration
    if (p.stamina < 1 && p.state === 'foot') {
      const extra = this.perk('staminaRegen') - 1;
      if (extra > 0) p.stamina = Math.min(1, p.stamina + (dt / 3.5) * extra);
    }
    track.t += dt;
    const v = playerVehicle();
    // airtime of the player's ground vehicle
    if (v && v.driver === p && v.telemetry && v.def && v.def.class !== 'heli' && v.def.class !== 'plane' && v.def.class !== 'boat') {
      if (v.telemetry.airborne) track.airT += dt;
      else if (track.airT > 0) {
        if (track.airT > 0.6) this.max('longestAir', Math.round(track.airT * 100) / 100);
        track.airT = 0;
      }
      const kmh = Math.abs(v.telemetry.kmh || 0);
      if (kmh > (values.maxSpeedKmh || 0) + 0.5) this.max('maxSpeedKmh', Math.round(kmh));
    } else track.airT = 0;
    if (p.state === 'foot' && p.crouching && p.velocity && Math.hypot(p.velocity.x, p.velocity.z) > 0.5) {
      track.crouchT += dt;
      if (track.crouchT >= 2) {
        track.crouchT -= 2;
        this.addXp('stealth', 1);
      }
    }
    if (track.t < 0.25) return;
    const step = track.t;
    track.t = 0;
    const mode = modeOf(p);
    const x = p.pos.x;
    const z = p.pos.z;
    if (!track.has || !mode) {
      track.has = !!mode;
      track.x = x;
      track.z = z;
      return;
    }
    const d = Math.hypot(x - track.x, z - track.z);
    track.x = x;
    track.z = z;
    // teleports / respawns are not travel
    if (d < 0.05 || d > 140 * step) return;
    values[mode] = (values[mode] || 0) + d;
    if (mode === 'distDrive' || mode === 'distBike') this.addXp('driving', d / 30);
    else if (mode === 'distFoot') this.addXp('stamina', d / (p.velocity && Math.hypot(p.velocity.x, p.velocity.z) > 4.5 ? 15 : 40));
    else if (mode === 'distSwim') this.addXp('stamina', d / 10);
    else if (mode === 'distFly') this.addXp('flying', d / 60);
    else if (mode === 'distBoat') this.addXp('driving', d / 80);
    track.checkT += step;
    if (track.checkT >= 1) {
      track.checkT = 0;
      this._check(mode);
      this._check('playTime');
      this._checkDerived();
      const E = G.economy;
      if (E && typeof E.netWorth === 'function') this.max('maxNetWorth', E.netWorth());
    }
  },
});

// ------------------------------------------------------------------------------------------------
// phone app 「ステータス」
// ------------------------------------------------------------------------------------------------

const CSS = `
.mg-st-ring{display:flex;align-items:center;gap:16px;padding:16px;border-radius:20px;
  background:linear-gradient(150deg,rgba(45,226,230,.16),rgba(255,61,113,.12));border:1px solid rgba(255,255,255,.1)}
.mg-st-ring svg{flex:none}
.mg-st-ring .k{font:800 11px/1 var(--mg-font);letter-spacing:.2em;color:var(--mg-cyan)}
.mg-st-ring .v{margin-top:6px;font:900 30px/1 var(--mg-num);font-variant-numeric:tabular-nums}
.mg-st-ring .s{margin-top:6px;font-size:12px;color:var(--mg-dim);line-height:1.5}
.mg-st-tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.mg-st-tiles div{padding:11px 12px;border-radius:14px;background:rgba(255,255,255,.05)}
.mg-st-tiles span{display:block;font-size:11px;color:var(--mg-dim);font-weight:700}
.mg-st-tiles b{display:block;margin-top:4px;font:800 16px var(--mg-num);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-st-tiles b.m{color:var(--mg-money)}
.mg-st-sk{display:flex;flex-direction:column;gap:8px}
.mg-st-skr{display:grid;grid-template-columns:40px 1fr auto;gap:10px;align-items:center;padding:11px 12px;border-radius:15px;background:rgba(255,255,255,.05)}
.mg-st-skr .ic{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(150deg,color-mix(in srgb,var(--c) 85%,#fff),color-mix(in srgb,var(--c) 45%,#120a24))}
.mg-st-skr .n{font-size:14px;font-weight:800}
.mg-st-skr .p{font-size:11px;color:var(--mg-dim);margin-top:2px;line-height:1.4}
.mg-st-skr .bar{height:6px;border-radius:3px;background:rgba(255,255,255,.1);margin-top:6px;overflow:hidden}
.mg-st-skr .bar i{display:block;height:100%;border-radius:inherit;background:var(--c);transform-origin:left}
.mg-st-skr .lv{font:900 18px var(--mg-num);color:var(--c);text-align:right;min-width:44px}
.mg-st-skr .lv small{display:block;font:700 10px var(--mg-font);color:var(--mg-dim)}
.mg-st-rec{display:flex;flex-direction:column;border-radius:15px;background:rgba(255,255,255,.05);overflow:hidden}
.mg-st-rec div{display:flex;justify-content:space-between;gap:10px;padding:10px 13px;font-size:13px;border-bottom:1px solid rgba(255,255,255,.05)}
.mg-st-rec div:last-child{border-bottom:0}
.mg-st-rec span{color:var(--mg-dim)}
.mg-st-rec b{font-family:var(--mg-num);font-variant-numeric:tabular-nums}
.mg-st-ach{display:flex;flex-direction:column;gap:7px}
.mg-st-a{display:grid;grid-template-columns:38px 1fr auto;gap:10px;align-items:center;padding:10px 12px;border-radius:14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.05)}
.mg-st-a .ic{width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.07);color:var(--mg-dim)}
.mg-st-a.on{border-color:rgba(255,210,63,.35);background:linear-gradient(90deg,rgba(255,210,63,.12),rgba(255,210,63,.02))}
.mg-st-a.on .ic{background:linear-gradient(150deg,#ffe27a,#e0a810);color:#2a1d00;box-shadow:0 4px 14px rgba(255,210,63,.35)}
.mg-st-a .t{font-size:13.5px;font-weight:800}
.mg-st-a .d{font-size:11.5px;color:var(--mg-dim);margin-top:2px}
.mg-st-a .bar{height:4px;border-radius:2px;background:rgba(255,255,255,.08);margin-top:6px;overflow:hidden}
.mg-st-a .bar i{display:block;height:100%;background:var(--mg-cyan);transform-origin:left}
.mg-st-a .r{font:800 11.5px var(--mg-num);color:var(--mg-money);text-align:right;white-space:nowrap}
.mg-st-a .r.done{color:var(--mg-good)}
`;

const fmtYen = (n) => '¥' + Math.round(n || 0).toLocaleString('ja-JP');
const fmtKm = (m) => ((m || 0) / 1000).toFixed(1) + ' km';
function fmtTime(s) {
  const t = Math.floor(s || 0);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h > 0 ? h + '時間' + m + '分' : m + '分';
}

function ringSVG(pct) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(1, pct / 100)));
  return '<svg width="84" height="84" viewBox="0 0 84 84"><defs><linearGradient id="mgstg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2DE2E6"/><stop offset="1" stop-color="#FF3D71"/></linearGradient></defs>' +
    '<circle cx="42" cy="42" r="' + r + '" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="8"/>' +
    '<circle cx="42" cy="42" r="' + r + '" fill="none" stroke="url(#mgstg)" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 42 42)"/>' +
    '<text x="42" y="47" text-anchor="middle" fill="#fff" font-size="15" font-weight="900" font-family="system-ui">' + Math.round(pct) + '%</text></svg>';
}

function renderOverview(S, c) {
  const pct = S.completion();
  const E = G.economy;
  const ring = el('div', { class: 'mg-st-ring', html: ringSVG(pct) + '<div><div class="k">達成率</div><div class="v">' + pct.toFixed(1) + '%</div><div class="s">実績 ' + unlocked.size + ' / ' + ACHIEVEMENTS.length + '・プレイ時間 ' + fmtTime(values.playTime) + '</div></div>' });
  c.appendChild(ring);
  const tiles = [
    ['所持金', fmtYen(E ? E.money : 0), 'm'],
    ['総資産', fmtYen(E && E.netWorth ? E.netWorth() : 0), 'm'],
    ['稼いだ額', fmtYen(values.moneyEarned), ''],
    ['使った額', fmtYen(values.moneySpent), ''],
    ['移動距離', fmtKm((values.distFoot || 0) + (values.distDrive || 0) + (values.distBike || 0) + (values.distBoat || 0) + (values.distFly || 0) + (values.distSwim || 0)), ''],
    ['最高手配度', String(values.wanted_max || 0) + ' ★', ''],
  ];
  c.appendChild(el('div', { class: 'mg-st-tiles', html: tiles.map((t) => '<div><span>' + esc(t[0]) + '</span><b class="' + t[2] + '">' + esc(t[1]) + '</b></div>').join('') }));
}

function renderSkills(S, c) {
  const box = el('div', { class: 'mg-st-sk' });
  for (const id of SKILL_IDS) {
    const s = S.skill(id);
    const r = el('div', { class: 'mg-st-skr' });
    r.style.setProperty('--c', s.color);
    r.innerHTML = '<div class="ic">' + G.ui.icon(s.icon, 22) + '</div><div><div class="n">' + esc(s.label) + '</div><div class="p">' + esc(s.perk) + '</div><div class="bar"><i style="transform:scaleX(' + s.progress.toFixed(3) + ')"></i></div></div><div class="lv">' + (s.level >= MAX_LEVEL ? 'MAX' : 'Lv.' + s.level) + '<small>' + Math.floor(s.xp) + ' XP</small></div>';
    box.appendChild(r);
  }
  c.appendChild(box);
}

const RECORDS = [
  ['徒歩', 'distFoot', fmtKm], ['車', 'distDrive', fmtKm], ['二輪', 'distBike', fmtKm], ['船', 'distBoat', fmtKm], ['飛行', 'distFly', fmtKm], ['水泳', 'distSwim', fmtKm],
  ['最高速度', 'maxSpeedKmh', (v) => Math.round(v || 0) + ' km/h'], ['最長滞空', 'longestAir', (v) => (v || 0).toFixed(1) + ' 秒'], ['スタント', 'stunts'],
  ['盗んだ車', 'vehiclesStolen'], ['破壊した車', 'vehiclesDestroyed'], ['爆発', 'explosions'], ['倒した相手', 'kills'],
  ['発砲数', 'shotsFired'], ['命中数', 'shotsHit'], ['命中率', null, () => (values.shotsFired > 0 ? Math.min(100, Math.round((100 * (values.shotsHit || 0)) / values.shotsFired)) : 0) + '%'],
  ['最高手配度', 'wanted_max'], ['逃げ切り', 'police_escapes'], ['ダウン', 'deaths'], ['逮捕', 'busted'],
  ['強盗', 'holdups'], ['万引き', 'shoplifts'], ['買い物', 'purchases'], ['カジノ勝ち', 'casinoWon', fmtYen], ['カジノ負け', 'casinoLost', fmtYen],
  ['株の損益', 'stockProfit', fmtYen], ['釣った魚', 'fishCaught'], ['ムゲンコイン', 'collectibles'], ['写真', 'photos'], ['ミッション', 'missionsCompleted'],
];

function renderRecords(c) {
  const box = el('div', { class: 'mg-st-rec' });
  box.innerHTML = RECORDS.map((r) => {
    const v = r[1] ? values[r[1]] || 0 : 0;
    const txt = r[2] ? r[2](v) : Math.round(v).toLocaleString('ja-JP');
    return '<div><span>' + esc(r[0]) + '</span><b>' + esc(txt) + '</b></div>';
  }).join('');
  c.appendChild(box);
}

function renderAchievements(S, c) {
  const list = S.achievementList().sort((a, b) => (b.unlocked - a.unlocked) || (b.progress - a.progress));
  const box = el('div', { class: 'mg-st-ach' });
  let html = '';
  for (const a of list) {
    const secret = a.hidden && !a.unlocked;
    html += '<div class="mg-st-a' + (a.unlocked ? ' on' : '') + '"><div class="ic">' + G.ui.icon(secret ? 'lock' : a.icon, 20) + '</div><div><div class="t">' + esc(secret ? '???' : a.title) + '</div><div class="d">' + esc(secret ? '秘密の実績' : a.desc) + '</div>' +
      (a.unlocked ? '' : '<div class="bar"><i style="transform:scaleX(' + a.progress.toFixed(3) + ')"></i></div>') + '</div><div class="r' + (a.unlocked ? ' done' : '') + '">' + (a.unlocked ? '達成' : a.reward > 0 ? fmtYen(a.reward) : Math.round(a.progress * 100) + '%') + '</div></div>';
  }
  box.innerHTML = html;
  c.appendChild(box);
}

function registerApp(S) {
  if (!G.ui || typeof G.ui.registerPhoneApp !== 'function') return;
  injectCSS('stats', CSS);
  const views = G.phone && G.phone.views;
  G.ui.registerPhoneApp({
    id: 'stats',
    name: 'ステータス',
    icon: 'trophy',
    color: '#FFB547',
    order: 60,
    render(container) {
      const tabs = [
        { id: 'overview', label: '概要' },
        { id: 'skills', label: 'スキル' },
        { id: 'records', label: '記録' },
        { id: 'ach', label: '実績' },
      ];
      const draw = (tab, node) => {
        if (tab.id === 'overview') renderOverview(S, node);
        else if (tab.id === 'skills') renderSkills(S, node);
        else if (tab.id === 'records') renderRecords(node);
        else renderAchievements(S, node);
      };
      if (views && views.tabs) views.tabs(container, tabs, draw);
      else draw(tabs[0], container);
    },
  });
}

export default stats;
