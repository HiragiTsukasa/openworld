// MUGEN CITY — economy (G.economy, ARCHITECTURE §16). Module `economy`. See docs/api/economy.md.
//
// * Wallet: `money` (cash, integer yen, never negative), `add / spend / canAfford / check / set`,
//   every change emits `money:change {money, delta, reason}` (the HUD counts it up).
// * Bank: `bank` balance, `deposit / withdraw`, daily interest, ATMs (`openAtm(ent)` from props,
//   hacking with the ハッキング端末 item = cash + robbery report), the 銀行 phone app.
// * Prices: `price(base, ctx)` applies district wealth, district reputation (G.npcs) and skill
//   perks; `sellPrice(base, ctx)`.
// * Sub-systems (helpers in eco_*.js): `properties` (safehouses, garages, businesses, fast
//   travel, 不動産 / ガレージ apps), `stocks` (株 app), `buffs` (food / drink effects, drunk sway).
// * Ledger of recent transactions + per-category income / spending. Save key `economy`.

import { G, registerSystem, reportError } from '../core/game.js';
import { el, esc, injectCSS } from '../ui/theme.js';
import { yen, yenSigned, toast, sfx, floatAt, repAt, wealthOf, gameHours } from './eco_util.js';
import { properties } from './eco_property.js';
import { stocks } from './eco_stocks.js';
import { buffs } from './eco_buffs.js';
import { jobs } from './eco_jobs.js';
import { world as ecoWorld } from './eco_world.js';

const START_MONEY = 5000;
const INTEREST_DAILY = 0.002; // 0.2 % per game day
const LEDGER_MAX = 60;
const ATM_HACK_SEC = 3.2;
const ATM_HACK_COOLDOWN = 600; // s of game time per ATM
/** wallet / bank ceiling: ¥999,999,999,999 (HUD width, float-exact integers) */
export const MONEY_MAX = 999999999999;
/** death / arrest penalties (see docs/api/economy.md, balance table) */
const PENALTY = {
  hospital: { rate: 0.06, min: 1000, max: 120000 },
  // share: the most of the cash on hand the fine may take, by wanted level (0..5): a broke player
  // keeps most of their pocket money at 1-2 stars, a 5-star arrest still costs most of it
  arrest: { rate: 0.05, min: 2000, max: 200000, perLevel: 4000, share: [0.25, 0.25, 0.35, 0.5, 0.7, 0.85] },
};

function clampMoney(v) {
  return v > MONEY_MAX ? MONEY_MAX : v < 0 ? 0 : v;
}

const ledger = [];
const flow = { income: Object.create(null), spend: Object.create(null) };
const atmCooldown = new Map();
let hack = null; // {ent, pos, t, amount}

function category(reason) {
  const r = String(reason || '');
  const i = r.indexOf(':');
  return i > 0 ? r.slice(0, i) : r || 'other';
}

const NEUTRAL = /^(load|new|set|test|debug|reset)$/;

function record(delta, reason, money) {
  if (NEUTRAL.test(reason || '')) return;
  const t = G.time;
  if (ledger.length >= LEDGER_MAX) ledger.shift();
  ledger.push({ day: t ? t.day : 0, hour: t ? Math.round(t.hour * 100) / 100 : 0, delta, reason: reason || '', money });
  const cat = category(reason);
  if (cat === 'bank' || cat === 'stock') return;
  const bucket = delta > 0 ? flow.income : flow.spend;
  bucket[cat] = (bucket[cat] || 0) + Math.abs(delta);
}

/** fair death / arrest fee for `cash` on hand (see PENALTY) */
function penaltyOn(kind, cash, level) {
  const P = PENALTY[kind] || PENALTY.hospital;
  const c = Math.max(0, Number(cash) || 0);
  const lv = Math.max(0, Math.min(5, Math.floor(Number.isFinite(level) ? level : G.police ? G.police.level | 0 : 0)));
  let fee = c * P.rate + (P.perLevel ? P.perLevel * lv : 0);
  fee = Math.max(P.min, Math.min(P.max, fee));
  fee = fee < 10000 ? Math.round(fee / 100) * 100 : Math.round(fee / 1000) * 1000;
  if (P.share) {
    // capped at a share of the cash (rounded down, so the cap really holds)
    const cap = c * P.share[lv];
    if (fee > cap) fee = cap < 10000 ? Math.floor(cap / 100) * 100 : Math.floor(cap / 1000) * 1000;
  }
  return Math.min(c, fee);
}

function emit(self, delta, reason) {
  record(delta, reason, self.money);
  // fresh payload: listeners may change money (achievement rewards) inside the emit
  G.events.emit('money:change', { money: self.money, delta, reason: reason || '' });
}

/** Japanese label for a ledger reason */
const REASON_LABEL = {
  shop: '買い物', vending: '自販機', ride: 'アトラクション', taxi: 'タクシー', bus: 'バス', train: '電車', ferry: 'フェリー', hospital: '病院',
  bank: '銀行', atm: 'ATM', robbery: '強盗', holdup: '強盗', pawn: '質屋', sell: '売却', casino: 'カジノ', arcade: 'ゲーセン',
  property: '不動産', business: 'ビジネス', garage: 'ガレージ', dealer: '車の購入', mod: '改造', paint: '塗装', fuel: '給油',
  stock: '株', interest: '利息', achievement: '実績報酬', stunt: 'スタント', mission: 'ミッション', pickup: '拾得', rummage: 'ゴミあさり',
  fine: '罰金', bribe: '賄賂', death: '治療費', busted: '罰金', hotel: 'ホテル', gym: 'ジム', barber: '床屋', clothes: '服',
  food: '飲食', bar: 'バー', wardrobe: '服', fasttravel: '移動', delivery: '配送', insurance: '保険',
  job: 'アルバイト', refund: '返金', hire: '雇用', gift: 'プレゼント', vehicle: '車両', sandbox: 'クリエイティブ',
};

export function reasonLabel(reason) {
  const cat = category(reason);
  return REASON_LABEL[cat] || REASON_LABEL[reason] || (reason ? String(reason) : 'その他');
}

export const economy = registerSystem({
  name: 'economy',
  order: 80,

  /** current cash in yen (integer, never negative) */
  money: START_MONEY,
  startMoney: START_MONEY,
  /** bank account balance (yen) */
  bank: 0,
  /** daily bank interest rate */
  interestRate: INTEREST_DAILY,

  properties,
  stocks,
  buffs,
  jobs,
  world: ecoWorld,
  reasonLabel,
  MONEY_MAX,

  // ---- wallet ------------------------------------------------------------------------------------

  /**
   * add(n, reason?) → new balance. Adds (or with a negative n removes, clamped at 0) cash.
   * @param {number} n
   * @param {string} [reason]
   * @returns {number}
   */
  add(n, reason) {
    const num = Number(n);
    if (!Number.isFinite(num)) return this.money;
    const v = Math.round(num);
    if (v === 0) return this.money;
    const before = this.money;
    this.money = clampMoney(before + v);
    if (this.money !== before) emit(this, this.money - before, reason);
    return this.money;
  },

  /**
   * spend(n, reason?) → true when the player could afford it (cash is deducted). Never goes
   * negative; a failed spend changes nothing and emits nothing.
   * @param {number} n
   * @param {string} [reason]
   * @returns {boolean}
   */
  spend(n, reason) {
    const v = Math.round(Number(n));
    if (!Number.isFinite(v) || v < 0) return false; // NaN / negative prices are never free
    if (v > this.money) return false;
    if (v === 0) return true;
    this.money -= v;
    emit(this, -v, reason);
    return true;
  },

  /** canAfford(n) → boolean (cash only). */
  canAfford(n) {
    const v = Number(n);
    return Number.isFinite(v) && v <= this.money;
  },

  /**
   * check(n) → {ok, reason: 'ok'|'money'|'invalid', short (yen missing), text (JP message)}.
   * @param {number} n
   */
  check(n) {
    const v = Math.round(Number(n));
    if (!Number.isFinite(v) || v < 0) return { ok: false, reason: 'invalid', short: 0, text: '無効な金額です' };
    if (v > this.money) return { ok: false, reason: 'money', short: v - this.money, text: 'お金が足りません(あと ' + yen(v - this.money) + ')' };
    return { ok: true, reason: 'ok', short: 0, text: '' };
  },

  /**
   * pay(n, reason, {silent}) → bool: spend with the standard failure feedback (ui_error + toast).
   */
  pay(n, reason, opts) {
    if (this.spend(n, reason)) return true;
    if (!(opts && opts.silent)) {
      sfx('ui_error', { volume: 0.7 });
      toast(this.check(n).text || 'お金が足りません', 'bad', 'wallet');
    }
    return false;
  },

  /** set(n, reason?) — sets the cash directly (cheats, new game, tests). */
  set(n, reason) {
    const v = clampMoney(Math.round(Number(n) || 0));
    const delta = v - this.money;
    if (delta === 0) return;
    this.money = v;
    emit(this, delta, reason || 'set');
  },

  /** netWorth() → cash + bank + stock portfolio value */
  netWorth() {
    let v = this.money + this.bank;
    try {
      v += stocks.portfolioValue();
    } catch (_) {
      /* ignore */
    }
    return Math.round(v);
  },

  // ---- prices -----------------------------------------------------------------------------------

  /**
   * price(base, {poi, pos, kind, noRep}) → integer yen. Wealthy districts charge more (×0.9..1.3),
   * a district that likes the player gives up to 12 % off, a feared player pays up to 15 % more
   * (wary) — except that terrified shopkeepers (≤ −0.6) knock 10 % off. `kind` adds skill perks:
   * 'garage' (driving), 'ammo' (shooting), 'aircraft' (flying).
   */
  price(base, ctx) {
    let p = Math.max(0, Number(base) || 0);
    if (p === 0) return 0;
    const c = ctx || {};
    const at = c.poi || c.pos || null;
    if (at) {
      p *= 0.9 + 0.4 * wealthOf(at);
      if (!c.noRep) {
        const rep = repAt(at);
        if (rep > 0) p *= 1 - 0.12 * Math.min(1, rep);
        else if (rep <= -0.6) p *= 0.9;
        else if (rep < 0) p *= 1 + 0.15 * Math.min(1, -rep);
      }
      // hero district (G.worldEvents.memory): shops knock up to 15 % off
      if (!c.noDiscount) {
        const d = this.discountAt(at);
        if (d > 0) p *= 1 - d;
      }
    }
    const S = G.stats;
    if (S && S.perk) {
      if (c.kind === 'garage') p *= S.perk('garageDiscount');
      else if (c.kind === 'ammo') p *= S.perk('ammoDiscount');
      else if (c.kind === 'aircraft') p *= S.perk('aircraftDiscount');
    }
    return p < 1000 ? Math.max(10, Math.round(p / 10) * 10) : Math.round(p / 100) * 100;
  },

  /**
   * discountAt(poi | pos) → 0..0.15: the hero-district discount shops give there
   * (G.worldEvents.memory.discountAt; 0 when that system is missing). Shops show a 割引 badge.
   */
  discountAt(at) {
    const M = G.worldEvents && G.worldEvents.memory;
    if (!at || !M || typeof M.discountAt !== 'function' || !Number.isFinite(at.x)) return 0;
    try {
      const d = Number(M.discountAt(at));
      return Number.isFinite(d) && d > 0 ? Math.min(0.15, d) : 0;
    } catch (_) {
      return 0;
    }
  },

  /** sellPrice(base, {poi}) → what a shop pays the player (≈ 55 % of the base, wealth adjusted) */
  sellPrice(base, ctx) {
    const b = Math.max(0, Number(base) || 0);
    const w = ctx && (ctx.poi || ctx.pos) ? wealthOf(ctx.poi || ctx.pos) : 0.5;
    return Math.max(0, Math.round((b * (0.9 + 0.2 * w)) / 10) * 10);
  },

  // ---- bank --------------------------------------------------------------------------------------

  /** deposit(n) → bool: cash → bank. n = 'all' deposits everything. */
  deposit(n) {
    let v = n === 'all' ? this.money : Math.round(Number(n) || 0);
    v = Math.min(v, MONEY_MAX - this.bank);
    if (!(v > 0) || !this.spend(v, 'bank:deposit')) return false;
    this.bank += v;
    G.events.emit('bank:change', { balance: this.bank, delta: v });
    return true;
  },

  /** withdraw(n) → bool: bank → cash. n = 'all' withdraws everything. */
  withdraw(n) {
    let v = n === 'all' ? this.bank : Math.round(Number(n) || 0);
    if (n === 'all') v = Math.min(v, MONEY_MAX - this.money);
    if (!(v > 0) || v > this.bank || this.money + v > MONEY_MAX) return false;
    this.bank -= v;
    this.add(v, 'bank:withdraw');
    G.events.emit('bank:change', { balance: this.bank, delta: -v });
    return true;
  },

  /** payInterest(days=1) → interest paid into the bank */
  payInterest(days = 1) {
    const d = Math.max(0, Math.floor(days));
    if (!d || this.bank <= 0) return 0;
    const gain = Math.min(MONEY_MAX - this.bank, Math.floor(this.bank * (Math.pow(1 + this.interestRate, d) - 1)));
    if (gain <= 0) return 0;
    this.bank += gain;
    record(gain, 'interest', this.money);
    G.events.emit('bank:change', { balance: this.bank, delta: gain });
    return gain;
  },

  /** ledger(n=20) → newest-first transactions [{day, hour, delta, reason, label, money}] */
  ledger(n = 20) {
    const out = [];
    for (let i = ledger.length - 1; i >= 0 && out.length < n; i--) {
      const r = ledger[i];
      out.push(Object.assign({ label: reasonLabel(r.reason) }, r));
    }
    return out;
  },

  /** flow() → {income: {category: yen}, spend: {category: yen}} since the start of the game */
  flow() {
    return { income: Object.assign({}, flow.income), spend: Object.assign({}, flow.spend) };
  },

  // ---- penalties / receipts ------------------------------------------------------------------------

  /**
   * penaltyFor(kind: 'hospital' | 'arrest', level?) → yen the player would pay now: a share of the
   * cash on hand with a floor and a ceiling (never more than the cash; the bank is safe).
   * Arrest adds ¥4,000 per wanted level (level defaults to G.police.level) and never takes more
   * than a share of the cash that grows with the level: 25 % at 1 star, 35 % at 2, 50 % at 3,
   * 70 % at 4, 85 % at 5.
   */
  penaltyFor(kind, level) {
    return penaltyOn(kind, this.money, level);
  },

  /** chargePenalty(kind, level?) → yen charged (reason 'hospital' | 'fine'); player.js death / arrest flow */
  chargePenalty(kind, level) {
    const fee = this.penaltyFor(kind, level);
    this._charging = true;
    try {
      if (fee > 0 && this.spend(fee, kind === 'arrest' ? 'fine' : 'hospital')) return fee;
    } finally {
      this._charging = false;
    }
    return 0;
  },

  /**
   * receipt({shop, poi, lines:[{label, qty, price}], total, icon}) — 領収書 toast (lands in the
   * phone's notification shade): shop name, item summary, total and the balance after.
   */
  receipt(r) {
    if (!r || !G.ui || !G.ui.notify) return;
    const lines = Array.isArray(r.lines) ? r.lines : [];
    const what = lines.length ? lines.map((l) => (l.label || '') + (l.qty > 1 ? ' ×' + l.qty : '')).join('・') : '';
    const shop = (r.poi && r.poi.name) || r.shop || 'ご利用店';
    const total = Number.isFinite(r.total) ? r.total : lines.reduce((a, l) => a + (l.price || 0) * (l.qty || 1), 0);
    G.ui.notify('領収書 ' + yen(total) + (what ? '  ' + what : ''), { type: 'money', icon: r.icon || 'tag', sub: shop + '・残高 ' + yen(this.money), duration: 3.2, sound: false });
    G.events.emit('economy:receipt', { shop, poi: r.poi || null, total, lines });
  },

  // ---- ATM ---------------------------------------------------------------------------------------

  /**
   * openAtm(ent?) → true. Withdraw / deposit panel (props call it for 「引き出す」). With the
   * ハッキング端末 item a 不正操作 tab appears (crime).
   */
  openAtm(ent) {
    if (!G.ui || !G.ui.listPanel) return false;
    const E = this;
    const amounts = [1000, 5000, 10000, 50000, 100000];
    const mk = (mode) => {
      const items = amounts.map((a) => ({
        id: mode + a,
        label: yen(a),
        sub: mode === 'w' ? '口座残高 ' + yen(E.bank) : '所持金 ' + yen(E.money),
        icon: mode === 'w' ? 'cash' : 'bank',
        value: mode === 'w' ? '引き出す' : '預ける',
        disabled: mode === 'w' ? a > E.bank : a > E.money,
        detail: false,
        action: () => {
          const ok = mode === 'w' ? E.withdraw(a) : E.deposit(a);
          sfx(ok ? 'atm' : 'ui_error');
          handle.setItems(mk(mode));
        },
      }));
      const all = mode === 'w' ? E.bank : E.money;
      items.push({ id: mode + 'all', label: mode === 'w' ? '全額引き出す' : '全額預ける', sub: yen(all), icon: 'wallet', value: yen(all), disabled: all <= 0, detail: false, action: () => {
        const ok = mode === 'w' ? E.withdraw('all') : E.deposit('all');
        sfx(ok ? 'atm' : 'ui_error');
        handle.setItems(mk(mode));
      } });
      return items;
    };
    const tabs = [
      { id: 'w', label: '引き出し', icon: 'cash', items: mk('w') },
      { id: 'd', label: '預け入れ', icon: 'bank', items: mk('d') },
    ];
    const canHack = ent && G.inventory && G.inventory.has && G.inventory.has('hack_tool');
    if (canHack) {
      tabs.push({ id: 'h', label: '不正操作', icon: 'warning', items: [{ id: 'hack', label: 'ATMをハッキングする', sub: '現金を抜き取る(犯罪・通報される)', icon: 'bolt', iconColor: '#FF3D71', detail: false, action: () => {
        handle.close();
        E.hackAtm(ent);
      } }] });
    }
    let handle = null;
    handle = G.ui.listPanel({
      title: 'ムゲン銀行 ATM',
      sub: '残高 ' + yen(E.bank) + '・手数料無料',
      icon: 'bank',
      money: true,
      tabs,
      onTab: (tab) => {
        if (handle && (tab.id === 'w' || tab.id === 'd')) handle.setItems(mk(tab.id));
      },
    });
    return true;
  },

  /**
   * hackAtm(ent) → bool: starts a 3 s hack at an ATM (player must stay close). Pays ¥4k–14k,
   * reports a robbery (witnesses / police) and puts the ATM on cooldown.
   */
  hackAtm(ent) {
    const p = G.player;
    if (!p || !ent || !ent.pos || hack) return false;
    const key = ent.id !== undefined ? ent.id : Math.round(ent.pos.x) + ',' + Math.round(ent.pos.z);
    const now = G.time.game;
    if ((atmCooldown.get(key) || -1e9) > now) {
      toast('このATMは空っぽだ', 'bad', 'bank');
      return false;
    }
    hack = { ent, key, pos: { x: ent.pos.x, y: ent.pos.y, z: ent.pos.z }, t: 0, amount: 4000 + Math.floor(Math.random() * 10) * 1000 };
    sfx('atm');
    if (G.ui && G.ui.objective) G.ui.objective('ATMをハッキング中…', { sub: '0%' });
    return true;
  },

  _updateHack(dt) {
    const p = G.player;
    if (!hack || !p) return;
    const dx = p.pos.x - hack.pos.x;
    const dz = p.pos.z - hack.pos.z;
    if (dx * dx + dz * dz > 9 || p.state !== 'foot') {
      hack = null;
      if (G.ui && G.ui.objective) G.ui.objective(null);
      toast('ハッキングを中断した', 'bad', 'warning');
      return;
    }
    hack.t += dt;
    if (G.ui && G.ui.objective) G.ui.objective('ATMをハッキング中…', { sub: Math.min(100, Math.round((hack.t / ATM_HACK_SEC) * 100)) + '%' });
    if (hack.t < ATM_HACK_SEC) return;
    const h = hack;
    hack = null;
    if (G.ui && G.ui.objective) G.ui.objective(null);
    atmCooldown.set(h.key, G.time.game + ATM_HACK_COOLDOWN);
    this.add(h.amount, 'robbery:atm');
    sfx('money');
    floatAt(h.pos, '+' + yen(h.amount), 'money');
    if (G.particles && G.particles.emit) G.particles.emit('money', h.pos, { count: 14 });
    toast('ATMから ' + yen(h.amount) + ' を抜き取った', 'money', 'cash');
    if (G.stats) {
      G.stats.inc('atmHacks', 1);
      G.stats.inc('moneyRobbed', h.amount);
      G.stats.addXp && G.stats.addXp('stealth', 8);
    }
    G.events.emit('stimulus', { kind: 'alarm', pos: h.pos, radius: 30, intensity: 0.6, source: p });
    if (G.police && G.police.reportCrime) G.police.reportCrime('robbery', h.pos, { severity: 0.8, instigator: p });
  },

  // ---- lifecycle -----------------------------------------------------------------------------------

  /** newGame() — starting cash, no bank, fresh properties / stocks / buffs */
  newGame() {
    this.set(START_MONEY, 'new');
    this.bank = 0;
    ledger.length = 0;
    for (const k in flow.income) delete flow.income[k];
    for (const k in flow.spend) delete flow.spend[k];
    atmCooldown.clear();
    hack = null;
    properties.reset();
    stocks.reset();
    buffs.reset();
    jobs.reset();
    ecoWorld.reset();
  },

  init() {
    G.save.register('economy', {
      save: () => ({
        money: this.money,
        bank: this.bank,
        ledger: ledger.slice(-30),
        flow: { income: Object.assign({}, flow.income), spend: Object.assign({}, flow.spend) },
        lastDay: this._lastDay,
        properties: properties.save(),
        stocks: stocks.save(),
        buffs: buffs.save(),
        jobs: jobs.save(),
      }),
      load: (d) => {
        if (!d) return;
        if (Number.isFinite(d.money)) this.set(d.money, 'load');
        this.bank = Number.isFinite(d.bank) ? clampMoney(Math.round(d.bank)) : 0;
        ledger.length = 0;
        if (Array.isArray(d.ledger)) for (const r of d.ledger) if (r && Number.isFinite(r.delta) && ledger.length < LEDGER_MAX) ledger.push(r);
        for (const k in flow.income) delete flow.income[k];
        for (const k in flow.spend) delete flow.spend[k];
        if (d.flow && typeof d.flow === 'object') {
          for (const k in d.flow.income || {}) if (Number.isFinite(d.flow.income[k])) flow.income[k] = d.flow.income[k];
          for (const k in d.flow.spend || {}) if (Number.isFinite(d.flow.spend[k])) flow.spend[k] = d.flow.spend[k];
        }
        if (Number.isFinite(d.lastDay)) this._lastDay = d.lastDay;
        try {
          properties.load(d.properties || null);
        } catch (err) {
          reportError(err, 'economy', 'load.properties');
        }
        try {
          stocks.load(d.stocks || null);
        } catch (err) {
          reportError(err, 'economy', 'load.stocks');
        }
        try {
          buffs.load(d.buffs || null);
        } catch (err) {
          reportError(err, 'economy', 'load.buffs');
        }
        try {
          jobs.load(d.jobs || null);
        } catch (err) {
          reportError(err, 'economy', 'load.jobs');
        }
      },
    });
    G.events.on('game:new', () => this.newGame());
    G.events.on('debug:resetState', () => {
      properties.reset();
      stocks.reset();
      buffs.reset();
      jobs.reset();
      ecoWorld.reset();
      hack = null;
      atmCooldown.clear();
    });
    // the respawn flow (player.js) charges its own share of the cash; anything above the fair,
    // capped fee comes straight back as an insurance refund (no-op once it uses chargePenalty)
    G.events.on('money:change', (e) => {
      if (this._charging || !e || !(e.delta < 0) || (e.reason !== 'hospital' && e.reason !== 'fine')) return;
      const paid = -e.delta;
      const fair = penaltyOn(e.reason === 'fine' ? 'arrest' : 'hospital', e.money + paid);
      const back = paid - fair;
      if (back < 1) return;
      this.add(back, 'refund');
      if (G.ui && G.ui.notify) G.ui.notify((e.reason === 'fine' ? '罰金の上限超過分 ' : '保険適用で治療費 ') + yen(back) + ' が戻った', { type: 'money', icon: e.reason === 'fine' ? 'police' : 'medkit', sub: '実費 ' + yen(fair), duration: 3 });
    });
    G.events.on('time:day', (e) => {
      const day = e && Number.isFinite(e.day) ? e.day : G.time.day;
      const last = Number.isFinite(this._lastDay) ? this._lastDay : day - 1;
      if (day > last) this.payInterest(Math.min(30, day - last));
      this._lastDay = day;
    });
    properties.init(this);
    stocks.init(this);
    buffs.init(this);
    jobs.init(this);
    ecoWorld.init(this);
    if (G.debug && G.debug.register) {
      G.debug.register('money', (n) => this.set(n, 'debug'));
      G.debug.register('economy', () => ({ money: this.money, bank: this.bank, netWorth: this.netWorth(), owned: properties.ownedIds(), garage: properties.garageList().length, stocks: stocks.holdingsList().length, buffs: buffs.list() }));
    }
  },

  start() {
    this._lastDay = G.time.day;
    properties.start();
    stocks.start();
    jobs.start();
    ecoWorld.start();
    try {
      registerBankApp(this);
    } catch (err) {
      reportError(err, 'economy', 'bankApp');
    }
  },

  update(dt) {
    if (hack) this._updateHack(dt);
    properties.update(dt);
    stocks.update(dt);
    buffs.update(dt);
    jobs.update(dt);
    ecoWorld.update(dt);
  },

  lateUpdate(dt) {
    buffs.lateUpdate(dt);
  },

  /** game hours helper (day · 24 + hour) */
  gameHours,
});

// ------------------------------------------------------------------------------------------------
// 銀行 phone app
// ------------------------------------------------------------------------------------------------

const BANK_CSS = `
.mg-bk-card{position:relative;padding:18px 18px 16px;border-radius:22px;overflow:hidden;color:#fff;
  background:radial-gradient(120% 140% at 100% 0%,rgba(45,226,230,.55),rgba(45,226,230,0) 55%),linear-gradient(145deg,#1d2a6b,#3a1550 60%,#5a1238);
  box-shadow:0 14px 30px rgba(10,8,30,.5),inset 0 1px 0 rgba(255,255,255,.25)}
.mg-bk-card .k{font:800 11px/1 var(--mg-font);letter-spacing:.25em;opacity:.85}
.mg-bk-card .v{margin-top:10px;font:900 32px/1 var(--mg-num);font-variant-numeric:tabular-nums}
.mg-bk-card .s{margin-top:8px;font-size:12px;opacity:.8}
.mg-bk-card .chip{position:absolute;right:18px;top:16px;width:38px;height:28px;border-radius:6px;background:linear-gradient(135deg,#ffe48a,#c99a1c)}
.mg-bk-row{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.mg-bk-row div{padding:11px 12px;border-radius:14px;background:rgba(255,255,255,.05)}
.mg-bk-row span{display:block;font-size:11px;color:var(--mg-dim);font-weight:700}
.mg-bk-row b{display:block;margin-top:4px;font:800 16px var(--mg-num);font-variant-numeric:tabular-nums}
.mg-bk-tx{display:flex;flex-direction:column;border-radius:15px;background:rgba(255,255,255,.05);overflow:hidden}
.mg-bk-tx div{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:9px 13px;border-bottom:1px solid rgba(255,255,255,.05)}
.mg-bk-tx div:last-child{border-bottom:0}
.mg-bk-tx b{font-size:13.5px}
.mg-bk-tx i{font-style:normal;font:800 13.5px var(--mg-num);text-align:right;font-variant-numeric:tabular-nums}
.mg-bk-tx i.p{color:var(--mg-good)} .mg-bk-tx i.n{color:#ff7c8a}
.mg-bk-tx small{grid-column:1/3;font-size:11px;color:var(--mg-dim)}
.mg-bk-btns{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.mg-bk-btns .mg-btn{white-space:nowrap;padding-left:8px;padding-right:8px}.mg-bk-btns .mg-btn:nth-child(3){grid-column:1/-1}
`;

function registerBankApp(E) {
  if (!G.ui || typeof G.ui.registerPhoneApp !== 'function') return;
  injectCSS('eco-bank', BANK_CSS);
  const views = G.phone && G.phone.views;
  G.ui.registerPhoneApp({
    id: 'bank',
    name: '銀行',
    icon: 'bank',
    color: '#3D7BFF',
    order: 40,
    render(c, nav) {
      const card = el('div', { class: 'mg-bk-card', html: '<div class="chip"></div><div class="k">ムゲン銀行 普通預金</div><div class="v">' + esc(yen(E.bank)) + '</div><div class="s">金利 ' + (E.interestRate * 100).toFixed(1) + '%/日・毎日 0:00 に利息が付きます</div>' });
      c.appendChild(card);
      const ps = properties.incomeSummary();
      c.appendChild(el('div', { class: 'mg-bk-row', html: '<div><span>所持金</span><b style="color:var(--mg-money)">' + esc(yen(E.money)) + '</b></div><div><span>総資産</span><b>' + esc(yen(E.netWorth())) + '</b></div>' +
        '<div><span>ビジネス未回収</span><b>' + esc(yen(ps.pending)) + '</b></div><div><span>ビジネス収入/日</span><b>' + esc(yen(ps.perDay)) + '</b></div>' }));
      const btns = el('div', { class: 'mg-bk-btns' });
      const mk = (label, icon, variant, fn) => {
        const b = G.ui.c.button(label, { icon, variant, size: 'lg', block: true, onTap: () => {
          fn();
          if (nav && nav.refresh) nav.refresh();
        } });
        btns.appendChild(b);
      };
      mk('全額預金', 'bank', 'primary', () => {
        if (!E.deposit('all')) sfx('ui_error');
        else sfx('atm');
      });
      mk('1万円 引出し', 'cash', 'glass', () => {
        if (!E.withdraw(Math.min(10000, E.bank))) sfx('ui_error');
        else sfx('atm');
      });
      if (ps.pending > 0) mk('売上を送金 (手数料5%)', 'store', 'cyan', () => properties.collectAll({ remote: true }));
      c.appendChild(btns);
      if (views) views.section(c, '最近の取引');
      const tx = E.ledger(25);
      const box = el('div', { class: 'mg-bk-tx' });
      box.innerHTML = tx.length
        ? tx.map((r) => '<div><b>' + esc(r.label) + '</b><i class="' + (r.delta >= 0 ? 'p' : 'n') + '">' + esc(yenSigned(r.delta)) + '</i><small>' + r.day + '日目 ' + String(Math.floor(r.hour)).padStart(2, '0') + ':' + String(Math.floor((r.hour % 1) * 60)).padStart(2, '0') + '</small></div>').join('')
        : '<div><b style="color:var(--mg-dim)">取引はまだありません</b></div>';
      c.appendChild(box);
    },
  });
}

export default economy;
