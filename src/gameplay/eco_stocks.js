// MUGEN CITY — fictional stock market (helper of economy.js → G.economy.stocks) + 株 phone app.
//
// Tickers drift with a mean-reverting random walk every TICK seconds and react to world events:
// destroying a maker's cars sinks its stock, robberies hit the bank / konbini chain, explosions
// hurt the insurer and lift the arms dealer, big police chases lift the TV network, storms the
// power company … (`shock(ticker, pct, why)` for other modules: missions can move markets).
//
// stocks.list → [{id, name, sector, price, base, prev, hist[], note}]   stocks.get(id)
// stocks.buy(id, shares) / sell(id, shares) → {ok, cost|proceeds, profit, text}
// stocks.holding(id) → {shares, cost}   holdingsList()   portfolioValue()
// Events: `stock:trade {id, shares, price, side}`, `stock:move {id, pct, why}`.

import { G } from '../core/game.js';
import { el, esc, injectCSS } from '../ui/theme.js';
import { yen, yenSigned, toast, sfx } from './eco_util.js';

const TICK = 12; // s of game time per price step
const HIST = 64;
const FEE = 0.005; // 0.5 % commission per trade (min ¥50)
const SHORT_FEE = 0.025; // selling within SHORT_H game hours of the last buy (anti pump-and-dump)
const SHORT_H = 1;
const POSITION_CAP = 30000000; // max market value held per ticker (bounded manipulation)

/** id, name, sector, base price, volatility per tick, brand (vehicle name prefix) */
const DEFS = [
  { id: 'HSN', name: 'ホシノ自動車', sector: '自動車', base: 2400, vol: 0.012, brand: 'ホシノ' },
  { id: 'MYB', name: 'ミヤビモータース', sector: '自動車', base: 3800, vol: 0.011, brand: 'ミヤビ' },
  { id: 'KMM', name: 'コマメ工業', sector: '自動車', base: 860, vol: 0.016, brand: 'コマメ' },
  { id: 'IWO', name: 'イワオ重工', sector: '重工業', base: 5200, vol: 0.013, brand: 'イワオ' },
  { id: 'TKR', name: 'タケル自動車', sector: '自動車', base: 3100, vol: 0.012, brand: 'タケル' },
  { id: 'KZN', name: 'カゼノ発動機', sector: '二輪', base: 1450, vol: 0.017, brand: 'カゼノ' },
  { id: 'MGT', name: 'ムゲン交通', sector: '運輸', base: 1800, vol: 0.009 },
  { id: 'MKB', name: 'ムゲン銀行', sector: '金融', base: 4200, vol: 0.008 },
  { id: 'MMT', name: 'ムゲンマート', sector: '小売', base: 2900, vol: 0.009 },
  { id: 'TPZ', name: '鉄砲塚ホールディングス', sector: '防衛', base: 6800, vol: 0.018 },
  { id: 'MHS', name: 'ムゲン損害保険', sector: '保険', base: 3500, vol: 0.01 },
  { id: 'MDR', name: 'ムゲン電力', sector: '電力', base: 1200, vol: 0.007 },
  { id: 'NTV', name: '無限テレビ', sector: 'メディア', base: 980, vol: 0.02 },
  { id: 'ZPH', name: 'ゼファロ', sector: '高級車', base: 18500, vol: 0.022, brand: 'ゼファロ' },
];

const tickers = DEFS.map((d) => ({ id: d.id, name: d.name, sector: d.sector, base: d.base, vol: d.vol, brand: d.brand || null, price: d.base, prev: d.base, open: d.base, hist: [], pending: 0, note: '' }));
const byId = new Map(tickers.map((t) => [t.id, t]));
const holdings = new Map(); // id → {shares, cost, at (game hour of the last buy)}

function hoursNow() {
  const T = G.time;
  return T ? T.day * 24 + T.hour : 0;
}
let clock = 0;
const tradeEv = { id: '', shares: 0, price: 0, side: '' };
const moveEv = { id: '', pct: 0, why: '' };
// rate limits for chatty sources (per tick)
const budget = new Map();

function gauss() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function seedHistory(t) {
  t.hist.length = 0;
  let p = t.base;
  for (let i = 0; i < HIST; i++) {
    p = Math.max(t.base * 0.4, p * Math.exp(gauss() * t.vol + 0.04 * Math.log(t.base / p)));
    t.hist.push(Math.round(p));
  }
  t.price = t.hist[t.hist.length - 1];
  t.prev = t.hist[t.hist.length - 2];
  t.open = t.hist[0];
}

function brandOf(vehicle) {
  const n = vehicle && vehicle.def && vehicle.def.name;
  if (!n) return null;
  for (const t of tickers) if (t.brand && n.indexOf(t.brand) === 0) return t;
  return null;
}

function isPlayerish(e) {
  const p = G.player;
  return !!e && !!p && (e === p || e === p.vehicle);
}

export const stocks = {
  /** live ticker records (do not mutate) */
  list: tickers,

  get(id) {
    return byId.get(id) || null;
  },

  /**
   * shock(id, pct, why?, {limitKey, limit}) — queue a price move of pct (−0.3..0.3); applied over
   * the next ticks. Optional rate limit: at most `limit` total |pct| per tick for `limitKey`.
   */
  shock(id, pct, why, opts) {
    const t = byId.get(id);
    if (!t || !Number.isFinite(pct)) return;
    let v = Math.max(-0.3, Math.min(0.3, pct));
    if (opts && opts.limitKey) {
      const used = budget.get(opts.limitKey) || 0;
      const room = (opts.limit || 0.02) - used;
      if (room <= 0) return;
      if (Math.abs(v) > room) v = Math.sign(v) * room;
      budget.set(opts.limitKey, used + Math.abs(v));
    }
    t.pending += v;
    if (why) t.note = why;
    moveEv.id = id;
    moveEv.pct = v;
    moveEv.why = why || '';
    G.events.emit('stock:move', moveEv);
  },

  /** step() — one market tick (exposed for tests) */
  step() {
    budget.clear();
    for (const t of tickers) {
      const apply = t.pending * 0.6;
      t.pending -= apply;
      if (Math.abs(t.pending) < 0.0005) t.pending = 0;
      const drift = 0.03 * Math.log(t.base / t.price); // mean reversion
      const next = t.price * Math.exp(gauss() * t.vol + drift * 0.5) * (1 + apply);
      t.prev = t.price;
      t.price = Math.max(10, Math.round(next));
      t.hist.push(t.price);
      if (t.hist.length > HIST) t.hist.shift();
    }
  },

  /** change(id) → fraction since the start of the chart window */
  change(id) {
    const t = byId.get(id);
    if (!t || !t.hist.length) return 0;
    return t.price / t.hist[0] - 1;
  },

  holding(id) {
    return holdings.get(id) || { shares: 0, cost: 0 };
  },

  holdingsList() {
    const out = [];
    for (const [id, h] of holdings) if (h.shares > 0) out.push({ id, shares: h.shares, cost: h.cost, value: h.shares * (byId.get(id) ? byId.get(id).price : 0) });
    return out;
  },

  portfolioValue() {
    let v = 0;
    for (const [id, h] of holdings) {
      const t = byId.get(id);
      if (t) v += h.shares * t.price;
    }
    return v;
  },

  /** fee(amount) → commission */
  fee(amount) {
    return Math.max(50, Math.round(amount * FEE));
  },

  /** buy(id, shares) → {ok, cost, text} (cost = price × shares + fee, paid in cash) */
  buy(id, shares) {
    const t = byId.get(id);
    const n = Math.floor(Number(shares) || 0);
    if (!t || n <= 0) return { ok: false, cost: 0, text: '無効な注文です' };
    const gross = t.price * n;
    const cost = gross + this.fee(gross);
    const held = holdings.get(id);
    if ((held ? held.shares * t.price : 0) + gross > POSITION_CAP) return { ok: false, cost, text: '1銘柄の保有上限(¥' + POSITION_CAP.toLocaleString('ja-JP') + ')を超えます' };
    const E = G.economy;
    if (!E || !E.spend(cost, 'stock:buy')) return { ok: false, cost, text: 'お金が足りません' };
    const h = holdings.get(id) || { shares: 0, cost: 0 };
    h.shares += n;
    h.cost += cost;
    h.at = hoursNow();
    holdings.set(id, h);
    // a big order nudges the price
    if (gross > 200000) this.shock(id, Math.min(0.03, gross / 2e7), '大口の買い注文');
    if (G.stats) G.stats.inc('stockTrades', 1);
    tradeEv.id = id;
    tradeEv.shares = n;
    tradeEv.price = t.price;
    tradeEv.side = 'buy';
    G.events.emit('stock:trade', tradeEv);
    return { ok: true, cost, text: t.name + ' を ' + n + ' 株購入' };
  },

  /** sell(id, shares) → {ok, proceeds, profit, text} */
  sell(id, shares) {
    const t = byId.get(id);
    const h = holdings.get(id);
    const n = Math.min(Math.floor(Number(shares) || 0), h ? h.shares : 0);
    if (!t || n <= 0) return { ok: false, proceeds: 0, profit: 0, text: '保有株がありません' };
    const gross = t.price * n;
    const short = Number.isFinite(h.at) && hoursNow() - h.at < SHORT_H;
    const proceeds = gross - (short ? Math.max(this.fee(gross), Math.round(gross * SHORT_FEE)) : this.fee(gross));
    const basis = (h.cost * n) / h.shares;
    h.shares -= n;
    h.cost -= basis;
    if (h.shares <= 0) holdings.delete(id);
    const profit = Math.round(proceeds - basis);
    if (G.economy) G.economy.add(proceeds, 'stock:sell');
    if (G.stats) {
      G.stats.inc('stockTrades', 1);
      G.stats.inc('stockProfit', profit);
    }
    if (gross > 200000) this.shock(id, -Math.min(0.03, gross / 2e7), '大口の売り注文');
    tradeEv.id = id;
    tradeEv.shares = n;
    tradeEv.price = t.price;
    tradeEv.side = 'sell';
    G.events.emit('stock:trade', tradeEv);
    return { ok: true, proceeds, profit, text: t.name + ' を ' + n + ' 株売却(損益 ' + yenSigned(profit) + ')' };
  },

  reset() {
    holdings.clear();
    clock = 0;
    for (const t of tickers) {
      t.pending = 0;
      t.note = '';
      seedHistory(t);
    }
  },

  init() {
    this.reset();
    const on = (n, f) => G.events.on(n, f);
    on('vehicle:destroyed', (e) => {
      const v = e && e.vehicle;
      if (!v) return;
      const by = e.info && isPlayerish(e.info.instigator);
      const t = brandOf(v);
      if (t) this.shock(t.id, by ? -0.012 : -0.004, by ? t.name.replace(/(自動車|モータース|工業|重工|発動機)$/, '') + '車の連続爆破事件' : '車両火災の報道', { limitKey: 'veh:' + t.id, limit: 0.05 });
      this.shock('MHS', -0.004, '保険金の支払い増加', { limitKey: 'ins', limit: 0.03 });
      if (v.def && (v.def.id === 'taxi' || v.def.id === 'bus')) this.shock('MGT', -0.01, '車両への襲撃', { limitKey: 'mgt', limit: 0.03 });
    });
    on('vehicle:stolen', () => this.shock('MHS', -0.002, '車両盗難の多発', { limitKey: 'ins', limit: 0.03 }));
    on('explosion', (e) => {
      if (!e || !isPlayerish(e.instigator)) return;
      this.shock('MHS', -0.003, '爆発事故の多発', { limitKey: 'ins', limit: 0.03 });
      this.shock('TPZ', 0.004, '治安悪化で防犯需要', { limitKey: 'tpz', limit: 0.02 });
    });
    on('weapon:fire', (e) => {
      if (e && e.shooter === G.player) this.shock('TPZ', 0.0006, '銃器需要の高まり', { limitKey: 'tpzf', limit: 0.006 });
    });
    on('crime', (e) => {
      if (!e || e.type !== 'robbery') return;
      const vp = e.victim ? e.victim.workplace || e.victim.poi : null;
      const bank = vp ? vp.type === 'bank' : false;
      this.shock(bank ? 'MKB' : 'MMT', bank ? -0.04 : -0.012, bank ? '銀行強盗事件' : '店舗強盗が相次ぐ', { limitKey: 'rob', limit: 0.05 });
    });
    on('wanted:change', (e) => {
      if (e && e.level >= 4 && e.level > (e.prev || 0)) this.shock('NTV', 0.02, 'カーチェイス中継で視聴率急上昇');
    });
    on('weather:change', (e) => {
      const w = e && e.weather;
      if (w === 'storm') this.shock('MDR', -0.025, '嵐による停電');
      else if (w === 'clear' || w === 'sunny') this.shock('MDR', 0.006, '好天で電力需要安定');
    });
    on('stock:external', (e) => e && this.shock(e.id, e.pct, e.why));
    on('stats:achievement', () => this.shock('NTV', 0.002, '話題の人物', { limitKey: 'ntv', limit: 0.01 }));
  },

  start() {
    registerApp(this);
  },

  update(dt) {
    clock += dt;
    if (clock >= TICK) {
      clock -= TICK;
      if (clock > TICK) clock = 0;
      this.step();
    }
  },

  save() {
    const h = {};
    for (const [id, v] of holdings) h[id] = { shares: v.shares, cost: Math.round(v.cost) };
    const p = {};
    for (const t of tickers) p[t.id] = t.hist.slice(-24);
    return { holdings: h, hist: p };
  },

  load(d) {
    this.reset();
    if (!d) return;
    if (d.holdings) for (const id in d.holdings) {
      const v = d.holdings[id];
      if (byId.has(id) && v && v.shares > 0) holdings.set(id, { shares: Math.floor(v.shares), cost: Number(v.cost) || 0 });
    }
    if (d.hist) for (const id in d.hist) {
      const t = byId.get(id);
      const arr = d.hist[id];
      if (!t || !Array.isArray(arr) || arr.length < 2) continue;
      const tail = arr.filter((x) => Number.isFinite(x) && x > 0);
      if (tail.length < 2) continue;
      t.hist.splice(0, t.hist.length, ...t.hist.slice(0, HIST - tail.length), ...tail);
      // rescale the seeded head so it joins the saved tail
      t.price = tail[tail.length - 1];
      t.prev = tail[tail.length - 2];
    }
  },
};

// ------------------------------------------------------------------------------------------------
// 株 phone app
// ------------------------------------------------------------------------------------------------

const CSS = `
.mg-sk-head{padding:14px 16px;border-radius:20px;background:linear-gradient(150deg,rgba(61,220,151,.16),rgba(45,226,230,.08));border:1px solid rgba(255,255,255,.08)}
.mg-sk-head .k{font:800 11px/1 var(--mg-font);letter-spacing:.2em;color:var(--mg-dim)}
.mg-sk-head .v{margin-top:6px;font:900 26px/1 var(--mg-num);font-variant-numeric:tabular-nums}
.mg-sk-head .s{margin-top:6px;font:800 13px var(--mg-num)}
.mg-sk-list{display:flex;flex-direction:column;gap:6px;margin-top:10px}
.mg-sk-row{display:grid;grid-template-columns:1fr 74px 82px;gap:8px;align-items:center;padding:10px 12px;border-radius:14px;background:rgba(255,255,255,.045);
  border:1px solid rgba(255,255,255,.05);pointer-events:auto;cursor:pointer;touch-action:manipulation}
.mg-sk-row:active{background:rgba(45,226,230,.1)}
.mg-sk-row .n{font-size:13.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-sk-row .t{font:700 11px var(--mg-num);color:var(--mg-dim);margin-top:2px;letter-spacing:.06em}
.mg-sk-row .t b{color:var(--mg-cyan);font-weight:800;margin-left:4px}
.mg-sk-row .p{text-align:right;font:800 14px var(--mg-num);font-variant-numeric:tabular-nums}
.mg-sk-row .c{display:block;font-size:11.5px;margin-top:2px}
.up{color:#3DDC97}.dn{color:#FF5D6E}
.mg-sk-chart{width:100%;height:auto;display:block;border-radius:16px;background:rgba(255,255,255,.04)}
.mg-sk-note{font-size:12.5px;color:var(--mg-dim);line-height:1.6;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.04)}
.mg-sk-note b{color:var(--mg-text)}
.mg-sk-qty{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.mg-sk-qty div{height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;font:800 14px var(--mg-num);background:rgba(255,255,255,.06);
  border:1px solid rgba(255,255,255,.08);pointer-events:auto;cursor:pointer}
.mg-sk-qty div.on{background:rgba(45,226,230,.16);border-color:rgba(45,226,230,.6);color:var(--mg-cyan)}
.mg-sk-btns{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mg-sk-sum{display:flex;justify-content:space-between;font-size:13px;color:var(--mg-dim)} .mg-sk-sum b{color:var(--mg-text);font-family:var(--mg-num)}
`;

function spark(hist, w, h, color, fill) {
  if (!hist.length) return '';
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of hist) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = Math.max(1, hi - lo);
  const pts = hist.map((v, i) => ((i / (hist.length - 1)) * w).toFixed(1) + ',' + (h - 3 - ((v - lo) / span) * (h - 6)).toFixed(1));
  const line = '<polyline fill="none" stroke="' + color + '" stroke-width="' + (fill ? 2.2 : 1.6) + '" stroke-linejoin="round" stroke-linecap="round" points="' + pts.join(' ') + '"/>';
  const area = fill ? '<polygon fill="url(#mgskg)" points="0,' + h + ' ' + pts.join(' ') + ' ' + w + ',' + h + '"/>' : '';
  const grad = fill ? '<defs><linearGradient id="mgskg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + color + '" stop-opacity=".35"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>' : '';
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" preserveAspectRatio="none" class="' + (fill ? 'mg-sk-chart' : '') + '">' + grad + area + line + '</svg>';
}

function pctText(x) {
  return (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%';
}

function renderDetail(S, t, c, nav) {
  let qty = 10;
  const draw = () => {
    c.textContent = '';
    const ch = S.change(t.id);
    const col = ch >= 0 ? '#3DDC97' : '#FF5D6E';
    c.appendChild(el('div', { class: 'mg-sk-head', html: '<div class="k">' + esc(t.id) + '・' + esc(t.sector) + '</div><div class="v">' + esc(yen(t.price)) + '</div><div class="s ' + (ch >= 0 ? 'up' : 'dn') + '">' + pctText(ch) + '(直近)</div>' }));
    const chart = el('div', { style: 'margin-top:10px', html: spark(t.hist, 320, 150, col, true) });
    c.appendChild(chart);
    if (t.note) c.appendChild(el('div', { class: 'mg-sk-note', style: 'margin-top:10px', html: '最近の材料: <b>' + esc(t.note) + '</b>' }));
    const h = S.holding(t.id);
    const val = h.shares * t.price;
    const pl = val - h.cost;
    c.appendChild(el('div', { class: 'mg-sk-note', style: 'margin-top:8px', html: '<div class="mg-sk-sum"><span>保有</span><b>' + h.shares + ' 株</b></div><div class="mg-sk-sum"><span>評価額</span><b>' + esc(yen(val)) + '</b></div><div class="mg-sk-sum"><span>評価損益</span><b class="' + (pl >= 0 ? 'up' : 'dn') + '">' + esc(yenSigned(pl)) + '</b></div>' }));
    const qrow = el('div', { class: 'mg-sk-qty', style: 'margin-top:12px' });
    for (const q of [1, 10, 100, 1000]) {
      const b = el('div', { class: q === qty ? 'on' : '', text: q + '株' });
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        qty = q;
        sfx('ui_tap', { volume: 0.4 });
        draw();
      });
      qrow.appendChild(b);
    }
    c.appendChild(qrow);
    const gross = t.price * qty;
    c.appendChild(el('div', { class: 'mg-sk-sum', style: 'margin:10px 4px 6px', html: '<span>概算(手数料 ' + esc(yen(S.fee(gross))) + ')</span><b>' + esc(yen(gross)) + '</b>' }));
    const btns = el('div', { class: 'mg-sk-btns' });
    const buy = G.ui.c.button('買う', { icon: 'arrow_up', variant: 'primary', size: 'lg', block: true, onTap: () => {
      const r = S.buy(t.id, qty);
      sfx(r.ok ? 'ui_buy' : 'ui_error');
      toast(r.text, r.ok ? 'money' : 'bad', 'yen');
      draw();
    } });
    if (!G.economy || !G.economy.canAfford(gross + S.fee(gross))) buy.classList.add('disabled');
    const sell = G.ui.c.button('売る', { icon: 'arrow_down', variant: 'cyan', size: 'lg', block: true, onTap: () => {
      const r = S.sell(t.id, qty);
      sfx(r.ok ? 'money' : 'ui_error');
      toast(r.text, r.ok ? 'money' : 'bad', 'yen');
      draw();
    } });
    if (h.shares <= 0) sell.classList.add('disabled');
    btns.appendChild(buy);
    btns.appendChild(sell);
    c.appendChild(btns);
  };
  draw();
}

function registerApp(S) {
  if (!G.ui || typeof G.ui.registerPhoneApp !== 'function') return;
  injectCSS('eco-stocks', CSS);
  G.ui.registerPhoneApp({
    id: 'stocks',
    name: '株',
    icon: 'arrow_up',
    color: '#3DDC97',
    order: 42,
    render(c, nav) {
      const pv = S.portfolioValue();
      let cost = 0;
      for (const h of S.holdingsList()) cost += h.cost;
      const pl = pv - cost;
      c.appendChild(el('div', { class: 'mg-sk-head', html: '<div class="k">ムゲン証券・ポートフォリオ</div><div class="v">' + esc(yen(pv)) + '</div><div class="s ' + (pl >= 0 ? 'up' : 'dn') + '">評価損益 ' + esc(yenSigned(pl)) + '</div>' }));
      const list = el('div', { class: 'mg-sk-list' });
      for (const t of tickers) {
        const ch = S.change(t.id);
        const h = S.holding(t.id);
        const r = el('div', { class: 'mg-sk-row', html: '<div style="min-width:0"><div class="n">' + esc(t.name) + '</div><div class="t">' + esc(t.id) + (h.shares ? '<b>' + h.shares + '株</b>' : '') + '</div></div>' + spark(t.hist.slice(-32), 74, 30, ch >= 0 ? '#3DDC97' : '#FF5D6E', false) + '<div class="p">' + esc(yen(t.price)) + '<span class="c ' + (ch >= 0 ? 'up' : 'dn') + '">' + pctText(ch) + '</span></div>' });
        r.addEventListener('click', (e) => {
          e.stopPropagation();
          sfx('ui_tap', { volume: 0.4 });
          if (nav && nav.push) nav.push({ title: t.name, render: (c2) => renderDetail(S, t, c2, nav) });
        });
        list.appendChild(r);
      }
      c.appendChild(list);
    },
  });
}
