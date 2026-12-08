// MUGEN CITY — casino (slots / blackjack / roulette), arcade reaction game, gym timing game and
// hotel rooms (module `economy`, used by shops.js). In-game currency only: no real-money notion.
//
// Game logic is synchronous and testable (`games.slots.spin(bet, {instant})`,
// `games.blackjack.deal(bet)` / hit / stand / double, `games.roulette.spin(bet, {type, n})`,
// `games.arcade.finish(reactionMs[])`, `games.gym.finish(kind, good, reps)`); the panels only
// animate. Delayed payouts run on an internal scheduler driven by update(dt), so closing the
// panel mid-spin still pays out.

import { G, reportError } from '../core/game.js';
import { el, esc, onTap, injectCSS, button, icon, tabs as tabsOf, sheet } from '../ui/theme.js';
import { yen, toast, sfx, wealthOf, nice } from './eco_util.js';
import { skipHours } from './eco_property.js';

// ------------------------------------------------------------------------------------------------
// scheduler
// ------------------------------------------------------------------------------------------------

const jobs = [];
function later(sec, fn) {
  jobs.push({ t: sec, fn });
}
function runJobs(dt) {
  for (let i = jobs.length - 1; i >= 0; i--) {
    const j = jobs[i];
    j.t -= dt;
    if (j.t <= 0) {
      jobs.splice(i, 1);
      try {
        j.fn();
      } catch (err) {
        reportError(err, 'shops', 'games.job');
      }
    }
  }
}

const BETS = [100, 1000, 10000, 100000];
let bet = 1000;

function casinoStat(betAmt, win) {
  const S = G.stats;
  if (!S) return;
  S.inc('casinoGames', 1);
  if (win > betAmt) S.inc('casinoWon', win - betAmt);
  else if (win < betAmt) S.inc('casinoLost', betAmt - win);
}

/** house limit: net casino winnings per game day are capped (balance: no infinite money) */
export const CASINO_DAY_CAP = 3000000;
const house = { day: -1, net: 0 };

function houseDay() {
  const d = G.time ? G.time.day : 0;
  if (house.day !== d) {
    house.day = d;
    house.net = 0;
  }
  return house;
}

function takeBet(n, what) {
  const E = G.economy;
  if (!E || !(n > 0)) return false;
  const h = houseDay();
  if (what !== 'arcade' && h.net >= CASINO_DAY_CAP) {
    sfx('ui_error');
    toast('本日の勝ち額の上限に達しました', 'info', 'dice', 'また明日お越しください');
    return false;
  }
  if (!E.spend(n, 'casino:' + what)) {
    sfx('ui_error');
    toast(E.check(n).text || 'お金が足りない', 'bad', 'wallet');
    return false;
  }
  sfx('coin', { volume: 0.5 });
  if (what !== 'arcade') h.net -= n;
  return true;
}

function payWin(n, what) {
  if (n > 0) {
    if (what !== 'arcade') houseDay().net += n;
    G.economy.add(n, 'casino:' + what);
    sfx('money', { volume: 0.7 });
  }
}

// ------------------------------------------------------------------------------------------------
// slots
// ------------------------------------------------------------------------------------------------

const SYMS = [
  { id: 'cherry', w: 28, pay: 5, svg: '<circle cx="17" cy="32" r="8" fill="#FF3D71"/><circle cx="32" cy="34" r="8" fill="#e0245a"/><path d="M17 25 C20 14 26 10 34 8 M32 27 C31 18 32 13 34 8" stroke="#3ddc97" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="14" cy="29" r="2.2" fill="#fff" opacity=".6"/>' },
  { id: 'bar', w: 22, pay: 8, svg: '<rect x="5" y="15" width="38" height="18" rx="4" fill="#2a2f45" stroke="#c9ccd6" stroke-width="2.5"/><text x="24" y="29" text-anchor="middle" font-size="12" font-weight="900" fill="#e8eaf2" font-family="sans-serif">BAR</text>' },
  { id: 'bell', w: 18, pay: 12, svg: '<path d="M24 7c-8 0-12 7-12 15v8l-4 5h32l-4-5v-8c0-8-4-15-12-15z" fill="#FFD23F" stroke="#c99a10" stroke-width="2"/><circle cx="24" cy="39" r="4" fill="#c99a10"/><path d="M18 18c1-4 3-6 6-6" stroke="#fff6c8" stroke-width="2.5" fill="none" stroke-linecap="round"/>' },
  { id: 'star', w: 14, pay: 20, svg: '<path d="M24 5l5.6 12 13 1.4-9.8 8.8 2.8 12.8L24 33.4 12.4 40l2.8-12.8-9.8-8.8 13-1.4z" fill="#2DE2E6" stroke="#138d90" stroke-width="2" stroke-linejoin="round"/>' },
  { id: 'gem', w: 10, pay: 40, svg: '<path d="M10 17l6-8h16l6 8-14 22z" fill="#b07cff" stroke="#6b3fc0" stroke-width="2" stroke-linejoin="round"/><path d="M10 17h28M16 9l4 8 4-8 4 8 4-8M20 17l4 22 4-22" stroke="#e5d4ff" stroke-width="1.4" fill="none"/>' },
  { id: 'seven', w: 8, pay: 100, svg: '<text x="24" y="40" text-anchor="middle" font-size="38" font-weight="900" font-style="italic" fill="#FF3D71" stroke="#FFD23F" stroke-width="2" font-family="sans-serif">7</text>' },
];
const SYM_W = SYMS.reduce((a, s) => a + s.w, 0);
const PAIR_PAY = 1.1;

function rollSym() {
  let r = Math.random() * SYM_W;
  for (let i = 0; i < SYMS.length; i++) {
    r -= SYMS[i].w;
    if (r < 0) return i;
  }
  return 0;
}

/** slotMultiplier([a, b, c]) → payout multiple of the bet (stake included) */
export function slotMultiplier(r) {
  if (r[0] === r[1] && r[1] === r[2]) return SYMS[r[0]].pay;
  if (r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) return PAIR_PAY;
  return 0;
}

function symSvg(i, px) {
  return '<svg viewBox="0 0 48 48" width="' + px + '" height="' + px + '">' + SYMS[i].svg + '</svg>';
}

const slots = {
  SYMS,
  /** spin(bet, {instant, reels}) → {reels, mult, win} | null; pays after 1.8 s unless instant */
  spin(b, opts) {
    const o = opts || {};
    if (!takeBet(b, 'slots')) return null;
    const reels = Array.isArray(o.reels) ? o.reels.slice(0, 3) : [rollSym(), rollSym(), rollSym()];
    const mult = slotMultiplier(reels);
    const win = Math.round(b * mult);
    const done = () => {
      payWin(win, 'slots');
      casinoStat(b, win);
      if (mult >= SYMS[4].pay) {
        if (G.stats) G.stats.inc('slotJackpots', 1);
        toast('ジャックポット! ' + yen(win), 'money', 'dice');
        if (G.particles && G.particles.emit && G.player) G.particles.emit('confetti', { x: G.player.pos.x, y: G.player.pos.y + 2, z: G.player.pos.z }, { count: 40 });
      }
    };
    if (o.instant) done();
    else later(1.8, done);
    return { reels, mult, win };
  },
};

// ------------------------------------------------------------------------------------------------
// blackjack (infinite shoe, dealer stands on 17, blackjack pays 3:2)
// ------------------------------------------------------------------------------------------------

function draw() {
  return { r: 1 + Math.floor(Math.random() * 13), s: Math.floor(Math.random() * 4) };
}

/** handValue(cards) → best total (aces 1 / 11) */
export function handValue(cards) {
  let t = 0;
  let aces = 0;
  for (const c of cards) {
    const v = c.r === 1 ? 11 : Math.min(10, c.r);
    if (c.r === 1) aces++;
    t += v;
  }
  while (t > 21 && aces > 0) {
    t -= 10;
    aces--;
  }
  return t;
}

const blackjack = {
  /** current hand state | null: {bet, player, dealer, done, result, payout, doubled} */
  hand: null,
  /** deal(bet, {player, dealer}) → hand | null */
  deal(b, rig) {
    if (this.hand && !this.hand.done) return this.hand;
    if (!takeBet(b, 'blackjack')) return null;
    const h = { bet: b, player: rig && rig.player ? rig.player.slice() : [draw(), draw()], dealer: rig && rig.dealer ? rig.dealer.slice() : [draw(), draw()], done: false, result: null, payout: 0, doubled: false, deck: rig && rig.deck ? rig.deck.slice() : null };
    this.hand = h;
    const pv = handValue(h.player);
    const dv = handValue(h.dealer);
    if (pv === 21 || dv === 21) {
      if (pv === 21 && dv === 21) this._finish('push');
      else if (pv === 21) this._finish('blackjack');
      else this._finish('lose');
    }
    return h;
  },
  _card() {
    const h = this.hand;
    return h && h.deck && h.deck.length ? h.deck.shift() : draw();
  },
  hit() {
    const h = this.hand;
    if (!h || h.done) return h;
    h.player.push(this._card());
    const v = handValue(h.player);
    if (v > 21) this._finish('bust');
    else if (v === 21) this.stand();
    return h;
  },
  stand() {
    const h = this.hand;
    if (!h || h.done) return h;
    while (handValue(h.dealer) < 17) h.dealer.push(this._card());
    const pv = handValue(h.player);
    const dv = handValue(h.dealer);
    this._finish(dv > 21 || pv > dv ? 'win' : pv === dv ? 'push' : 'lose');
    return h;
  },
  double() {
    const h = this.hand;
    if (!h || h.done || h.player.length !== 2) return h;
    if (!takeBet(h.bet, 'blackjack')) return h;
    h.bet *= 2;
    h.doubled = true;
    h.player.push(this._card());
    if (handValue(h.player) > 21) this._finish('bust');
    else this.stand();
    return h;
  },
  _finish(result) {
    const h = this.hand;
    h.done = true;
    h.result = result;
    h.payout = result === 'blackjack' ? Math.round(h.bet * 2.5) : result === 'win' ? h.bet * 2 : result === 'push' ? h.bet : 0;
    payWin(h.payout, 'blackjack');
    casinoStat(h.bet, h.payout);
    if (result === 'blackjack' && G.stats) G.stats.inc('blackjacks', 1);
  },
};

// ------------------------------------------------------------------------------------------------
// roulette (European single zero)
// ------------------------------------------------------------------------------------------------

const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const BET_TYPES = [
  { id: 'red', label: '赤', pay: 2 },
  { id: 'black', label: '黒', pay: 2 },
  { id: 'odd', label: '奇数', pay: 2 },
  { id: 'even', label: '偶数', pay: 2 },
  { id: 'low', label: '1-18', pay: 2 },
  { id: 'high', label: '19-36', pay: 2 },
];

/** rouletteWins({type, n}, number) → payout multiple (stake included) */
export function rouletteMultiplier(sel, n) {
  if (!sel) return 0;
  if (sel.type === 'num') return sel.n === n ? 36 : 0;
  if (n === 0) return 0;
  const ok = sel.type === 'red' ? RED.has(n) : sel.type === 'black' ? !RED.has(n) : sel.type === 'odd' ? n % 2 === 1 : sel.type === 'even' ? n % 2 === 0 : sel.type === 'low' ? n <= 18 : sel.type === 'high' ? n >= 19 : false;
  return ok ? 2 : 0;
}

const roulette = {
  WHEEL,
  RED,
  /** spin(bet, {type, n}, {instant, result}) → {number, mult, win} | null; pays after 3.4 s */
  spin(b, sel, opts) {
    const o = opts || {};
    if (!sel || !takeBet(b, 'roulette')) return null;
    const number = Number.isInteger(o.result) ? o.result : WHEEL[Math.floor(Math.random() * WHEEL.length)];
    const mult = rouletteMultiplier(sel, number);
    const win = b * mult;
    const done = () => {
      payWin(win, 'roulette');
      casinoStat(b, win);
    };
    if (o.instant) done();
    else later(3.4, done);
    return { number, mult, win };
  },
};

// ------------------------------------------------------------------------------------------------
// arcade / gym
// ------------------------------------------------------------------------------------------------

const ARCADE_FEE = 100;
const ARCADE_TIME = 10;

/** points for one reaction (ms) */
function hitPoints(ms) {
  return Math.max(20, Math.min(100, Math.round(100 - (ms - 300) / 6)));
}

const arcade = {
  fee: ARCADE_FEE,
  /** finish(reactionMs[], misses) → {score, prize} — records the result (fee paid separately) */
  finish(rts, misses) {
    let score = 0;
    for (const ms of rts || []) score += hitPoints(ms);
    score = Math.max(0, score - 10 * (misses | 0));
    const prize = score >= 1200 ? 5000 : score >= 900 ? 2000 : score >= 700 ? 600 : score >= 500 ? 200 : 0;
    if (G.stats) {
      G.stats.inc('arcadePlays', 1);
      G.stats.max('arcadeBest', score);
    }
    if (prize > 0) G.economy.add(prize, 'arcade:prize');
    return { score, prize };
  },
};

const GYM_FEE = 800;
const GYM_KINDS = [
  { id: 'bench', label: 'ベンチプレス', skill: 'strength', icon: 'dumbbell', sub: '筋力' },
  { id: 'boxing', label: 'サンドバッグ', skill: 'strength', icon: 'punch', sub: '筋力' },
  { id: 'run', label: 'ランニング', skill: 'stamina', icon: 'run', sub: 'スタミナ' },
];
const GYM_REPS = 8;

const gym = {
  fee: GYM_FEE,
  KINDS: GYM_KINDS,
  /** finish(kindId, good, reps) → xp gained */
  finish(kindId, good, reps) {
    const k = GYM_KINDS.find((x) => x.id === kindId) || GYM_KINDS[0];
    const g = Math.max(0, Math.min(reps || GYM_REPS, good | 0));
    const xp = g * 5 + (g >= (reps || GYM_REPS) ? 10 : 0);
    if (G.stats) {
      G.stats.inc('gymSessions', 1);
      if (G.stats.addXp && xp > 0) G.stats.addXp(k.skill, xp);
    }
    const p = G.player;
    if (p && Number.isFinite(p.stamina)) p.stamina = 1;
    return xp;
  },
};

// ------------------------------------------------------------------------------------------------
// hotel
// ------------------------------------------------------------------------------------------------

function hotelRooms(poi) {
  const w = poi ? wealthOf(poi) : 0.5;
  const k = 0.8 + 0.8 * w;
  return [
    { id: 'rest', label: '休憩(3時間)', sub: '体力回復・3時間経過', icon: 'clock', price: nice(3000 * k), hours: 3 },
    { id: 'night', label: '宿泊(朝まで)', sub: '体力全回復・朝 8:00 まで・セーブ', icon: 'bed', price: nice(8800 * k), hours: 'morning', save: true },
    { id: 'suite', label: 'スイートルーム', sub: '朝まで・セーブ・回復と幸運(10分)', icon: 'crown', price: nice(48000 * k), hours: 'morning', save: true, suite: true },
  ];
}

function stay(room) {
  const T = G.time;
  const h = room.hours === 'morning' ? ((8 - T.hour + 24) % 24) || 24 : room.hours;
  skipHours(h);
  const p = G.player;
  if (p && p.heal) p.heal(1000);
  const B = G.economy.buffs;
  if (B) {
    B.clear('drunk');
    if (room.suite) {
      B.add('regen', { duration: 600, rate: 1 });
      B.add('luck', { duration: 600 });
    }
  }
  if (G.stats) {
    G.stats.inc('hotelStays', 1);
    G.stats.inc('sleeps', 1);
  }
  if (room.save && G.save && G.save.now) G.save.now();
  toast(room.save ? 'よく眠れた(セーブしました)' : 'ひと休みした', 'good', 'bed', String(Math.floor(T.hour)).padStart(2, '0') + ':00');
}

// ------------------------------------------------------------------------------------------------
// UI
// ------------------------------------------------------------------------------------------------

const SUIT = [
  'M12 2s-8 6.5-8 11.2C4 16 6 18 8.4 18c1.4 0 2.6-.6 3.1-1.6-.2 2.2-1 3.9-2.5 5.1h6c-1.5-1.2-2.3-2.9-2.5-5.1.5 1 1.7 1.6 3.1 1.6 2.4 0 4.4-2 4.4-4.8C20 8.5 12 2 12 2z',
  'M12 21s-7.5-4.6-9.5-9.2C1 8.2 3.2 4.5 6.8 4.5c2.1 0 3.6 1.2 5.2 3.2 1.6-2 3.1-3.2 5.2-3.2 3.6 0 5.8 3.7 4.3 7.3C19.5 16.4 12 21 12 21z',
  'M12 2l8 10-8 10-8-10z',
  'M12 2.5a4.2 4.2 0 0 0-3.9 5.8A4.2 4.2 0 1 0 10.6 16c.3-.1.5-.3.8-.5-.3 2.4-1 4.3-2.6 5.5h6.4c-1.6-1.2-2.3-3.1-2.6-5.5.3.2.5.4.8.5a4.2 4.2 0 1 0 2.5-7.7A4.2 4.2 0 0 0 12 2.5z',
];
const RANK = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

function cardHtml(c, hidden, i) {
  if (hidden) return '<div class="eg-card back" style="--i:' + i + '"></div>';
  const red = c.s === 1 || c.s === 2;
  const s = '<svg viewBox="0 0 24 24"><path d="' + SUIT[c.s] + '"/></svg>';
  return '<div class="eg-card' + (red ? ' red' : '') + '" style="--i:' + i + '"><b>' + RANK[c.r] + '</b>' + s + '<i>' + s + '</i></div>';
}

const CSS = `
.eco-game .mg-sheet-body{padding:12px 14px 16px}
.eg-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 10px}
.eg-bal{flex:0 0 auto;font:800 16px/1 var(--mg-num);color:var(--mg-money);letter-spacing:.02em}
.eg-bal small{display:block;font:600 10px/1.2 var(--mg-font);color:var(--mg-dim);margin-bottom:3px}
.eg-chips{display:flex;gap:4px;flex:0 1 auto;min-width:0}
.eg-chip{min-width:38px;height:34px;padding:0 6px;border-radius:17px;border:2px dashed rgba(255,255,255,.28);background:#2a2f45;color:#fff;font:800 12px/1 var(--mg-num)}
.eg-chip.on{background:var(--mg-coral);border-color:#fff;box-shadow:0 0 12px rgba(255,61,113,.55)}
.eg-felt{border-radius:16px;padding:14px 12px;background:radial-gradient(120% 90% at 50% 0%,#1d5c4a 0%,#0f3a30 60%,#0a2a23 100%);border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 0 30px rgba(0,0,0,.45)}
.eg-slot{background:linear-gradient(180deg,#2a2140,#161226);border:1px solid rgba(255,210,63,.35)}
.eg-reels{display:flex;gap:8px;justify-content:center}
.eg-reel{width:84px;height:96px;border-radius:12px;background:linear-gradient(180deg,#fff 0%,#e9ebf3 45%,#cfd3e1 100%);display:flex;align-items:center;justify-content:center;box-shadow:inset 0 6px 10px rgba(0,0,0,.35),inset 0 -6px 10px rgba(0,0,0,.25);overflow:hidden}
.eg-reel.spin svg{filter:blur(1.5px);transform:translateY(6px) scaleY(1.15);opacity:.85}
.eg-reel.land svg{animation:egLand .35s cubic-bezier(.3,1.6,.5,1)}
@keyframes egLand{0%{transform:translateY(-18px)}100%{transform:none}}
.eg-pay{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 8px;margin-top:12px;font:600 11px/1.2 var(--mg-font);color:var(--mg-dim)}
.eg-pay span{display:flex;align-items:center;gap:4px}
.eg-pay b{color:var(--mg-money);font-family:var(--mg-num)}
.eg-msg{min-height:26px;margin:12px 0 8px;text-align:center;font:800 16px/1.4 var(--mg-font);color:#fff}
.eg-msg.win{color:var(--mg-money);text-shadow:0 0 14px rgba(255,210,63,.6)}
.eg-msg.lose{color:var(--mg-dim)}
.eg-actions{display:flex;gap:8px}
.eg-actions .mg-btn{flex:1;min-width:0;padding-left:6px;padding-right:6px;white-space:nowrap}
.eg-hand{display:flex;gap:6px;min-height:84px;align-items:center;flex-wrap:wrap}
.eg-lbl{font:700 11px/1 var(--mg-font);color:rgba(255,255,255,.7);margin:4px 0 6px;display:flex;justify-content:space-between}
.eg-lbl b{color:#fff;font-family:var(--mg-num);font-size:13px}
.eg-card{position:relative;width:54px;height:78px;border-radius:8px;background:#fbfbfd;color:#1a1d2b;box-shadow:0 3px 8px rgba(0,0,0,.4);animation:egDeal .3s ease-out both;animation-delay:calc(var(--i) * 60ms)}
.eg-card b{position:absolute;left:6px;top:4px;font:800 16px/1 var(--mg-num)}
.eg-card svg{position:absolute;left:5px;top:24px;width:14px;height:14px;fill:currentColor}
.eg-card i svg{left:auto;right:6px;top:auto;bottom:6px;width:26px;height:26px}
.eg-card.red{color:#e0245a}
.eg-card.back{background:repeating-linear-gradient(45deg,#FF3D71 0 6px,#c4214f 6px 12px);border:3px solid #fff}
@keyframes egDeal{from{transform:translateY(-20px) rotate(-8deg);opacity:0}to{transform:none;opacity:1}}
.eg-wheelwrap{position:relative;width:220px;height:220px;margin:0 auto}
.eg-wheel{width:220px;height:220px;transition:transform 3.2s cubic-bezier(.12,.62,.1,1);filter:drop-shadow(0 6px 12px rgba(0,0,0,.5))}
.eg-ptr{position:absolute;left:50%;top:-6px;width:0;height:0;margin-left:-9px;border-left:9px solid transparent;border-right:9px solid transparent;border-top:18px solid var(--mg-money);filter:drop-shadow(0 2px 2px rgba(0,0,0,.6));z-index:2}
.eg-bets{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;margin-top:12px}
.eg-bt{min-width:0;padding:0;height:36px;border-radius:9px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#fff;font:800 12px/1 var(--mg-font)}
.eg-bt.r{background:#c41f45}.eg-bt.k{background:#1a1d2b}.eg-bt.g{background:#178a4c}
.eg-bt.on{outline:3px solid var(--mg-money);outline-offset:1px}
.eg-nums{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:3px;margin-top:8px}
.eg-nums .eg-bt{height:28px;font-size:11px;border-radius:6px}
.eg-note{margin-top:12px;font:600 10px/1.4 var(--mg-font);color:var(--mg-faint);text-align:center}
.eg-arena{position:relative;height:300px;border-radius:16px;background:radial-gradient(circle at 50% 40%,#1c2340,#0b0e1a);border:1px solid rgba(45,226,230,.35);overflow:hidden;touch-action:none}
.eg-tgt{position:absolute;width:58px;height:58px;margin:-29px 0 0 -29px;border-radius:50%;background:radial-gradient(circle,#fff 0 14%,#FF3D71 15% 38%,#fff 39% 52%,#FF3D71 53% 100%);box-shadow:0 0 18px rgba(255,61,113,.8);animation:egPop .18s ease-out}
@keyframes egPop{from{transform:scale(.2)}to{transform:scale(1)}}
.eg-hud{position:absolute;left:10px;right:10px;top:8px;display:flex;justify-content:space-between;font:800 14px/1 var(--mg-num);color:var(--mg-cyan);pointer-events:none}
.eg-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;color:#fff;font:700 14px/1.5 var(--mg-font)}
.eg-big{font:900 44px/1 var(--mg-num);color:var(--mg-money)}
.eg-bar{position:relative;height:40px;border-radius:12px;background:rgba(255,255,255,.08);overflow:hidden;border:1px solid rgba(255,255,255,.16)}
.eg-zone{position:absolute;top:0;bottom:0;background:rgba(61,220,151,.45);border-left:2px solid #3ddc97;border-right:2px solid #3ddc97}
.eg-cur{position:absolute;top:-2px;bottom:-2px;width:6px;margin-left:-3px;background:#fff;border-radius:3px;box-shadow:0 0 10px #fff}
.eg-reps{display:flex;gap:6px;justify-content:center;margin:12px 0}
.eg-rep{width:18px;height:18px;border-radius:50%;background:rgba(255,255,255,.12)}
.eg-rep.ok{background:#3ddc97}.eg-rep.ng{background:var(--mg-coral)}
`;

let panelState = null; // {kind, cleanup, tick}

function balanceNode() {
  const n = el('div', { class: 'eg-bal' });
  const upd = () => {
    n.innerHTML = '<small>所持金</small>' + esc(yen(G.economy ? G.economy.money : 0));
  };
  upd();
  G.events.on('money:change', upd);
  return { node: n, off: () => G.events.off('money:change', upd) };
}

function chipsNode(onChange) {
  const row = el('div', { class: 'eg-chips' });
  const lab = (v) => (v >= 10000 ? v / 10000 + '万' : v >= 1000 ? v / 1000 + '千' : String(v));
  const btns = BETS.map((v) => {
    const b = el('button', { class: 'eg-chip' + (v === bet ? ' on' : ''), text: lab(v), attrs: { type: 'button', 'aria-label': yen(v) } });
    onTap(b, () => {
      bet = v;
      btns.forEach((x, i) => x.classList.toggle('on', BETS[i] === bet));
      if (onChange) onChange(v);
      sfx('ui_click', { volume: 0.5 });
    });
    row.appendChild(b);
    return b;
  });
  return row;
}

function mountSlots(box) {
  const top = el('div', { class: 'eg-top' });
  const bal = balanceNode();
  top.appendChild(bal.node);
  top.appendChild(chipsNode());
  box.appendChild(top);
  const felt = el('div', { class: 'eg-felt eg-slot' });
  const reelsRow = el('div', { class: 'eg-reels' });
  const reels = [0, 1, 2].map((i) => {
    const r = el('div', { class: 'eg-reel', html: symSvg([5, 4, 3][i], 60) });
    reelsRow.appendChild(r);
    return r;
  });
  felt.appendChild(reelsRow);
  const pay = el('div', { class: 'eg-pay' });
  for (let i = SYMS.length - 1; i >= 0; i--) pay.appendChild(el('span', { html: symSvg(i, 16) + symSvg(i, 16) + symSvg(i, 16) + '<b>×' + SYMS[i].pay + '</b>' }));
  felt.appendChild(pay);
  box.appendChild(felt);
  const msg = el('div', { class: 'eg-msg', text: '3つ揃えば当たり!(2つで ×1.1)' });
  box.appendChild(msg);
  const st = { spinning: false, t: 0, res: null, stopAt: [0.9, 1.3, 1.7], stopped: 0, swapT: 0 };
  const go = button('スピン', { icon: 'play', variant: 'primary', size: 'lg', block: true, onTap: () => {
    if (st.spinning) return;
    const r = slots.spin(bet);
    if (!r) return;
    st.spinning = true;
    st.t = 0;
    st.res = r;
    st.stopped = 0;
    msg.className = 'eg-msg';
    msg.textContent = '…';
    reels.forEach((x) => x.classList.add('spin'));
    go.classList.add('disabled');
    sfx('vending', { volume: 0.4 });
  } });
  box.appendChild(go);
  return {
    tick(dt) {
      if (!st.spinning) return;
      st.t += dt;
      st.swapT += dt;
      const swap = st.swapT > 0.06;
      if (swap) st.swapT = 0;
      for (let i = 0; i < 3; i++) {
        if (i < st.stopped) continue;
        if (st.t >= st.stopAt[i]) {
          st.stopped = i + 1;
          reels[i].classList.remove('spin');
          reels[i].innerHTML = symSvg(st.res.reels[i], 60);
          reels[i].classList.remove('land');
          void reels[i].offsetWidth;
          reels[i].classList.add('land');
          sfx('ui_click', { volume: 0.6 });
        } else if (swap) reels[i].innerHTML = symSvg(Math.floor(Math.random() * SYMS.length), 60);
      }
      if (st.stopped >= 3) {
        st.spinning = false;
        go.classList.remove('disabled');
        const r = st.res;
        if (r.win > 0) {
          msg.className = 'eg-msg win';
          msg.textContent = (r.mult >= 40 ? 'ジャックポット! ' : r.mult > 2 ? '大当たり! ' : '当たり ') + yen(r.win);
        } else {
          msg.className = 'eg-msg lose';
          msg.textContent = 'はずれ…';
        }
      }
    },
    cleanup: bal.off,
  };
}

function mountBlackjack(box) {
  const top = el('div', { class: 'eg-top' });
  const bal = balanceNode();
  top.appendChild(bal.node);
  top.appendChild(chipsNode());
  box.appendChild(top);
  const felt = el('div', { class: 'eg-felt' });
  const dl = el('div', { class: 'eg-lbl' });
  const dh = el('div', { class: 'eg-hand' });
  const pl = el('div', { class: 'eg-lbl' });
  const ph = el('div', { class: 'eg-hand' });
  felt.appendChild(dl);
  felt.appendChild(dh);
  felt.appendChild(pl);
  felt.appendChild(ph);
  box.appendChild(felt);
  const msg = el('div', { class: 'eg-msg', text: 'ディーラーは 17 以上でスタンド・BJ は 3:2' });
  box.appendChild(msg);
  const acts = el('div', { class: 'eg-actions' });
  box.appendChild(acts);
  const RES = { blackjack: 'ブラックジャック!', win: '勝ち!', push: '引き分け', lose: '負け…', bust: 'バースト…' };
  const render = () => {
    const h = blackjack.hand;
    acts.textContent = '';
    if (!h) {
      dl.innerHTML = '<span>ディーラー</span>';
      pl.innerHTML = '<span>あなた</span>';
      dh.innerHTML = cardHtml(null, true, 0) + cardHtml(null, true, 1);
      ph.innerHTML = '';
    } else {
      const hide = !h.done;
      dl.innerHTML = '<span>ディーラー</span><b>' + (hide ? '?' : handValue(h.dealer)) + '</b>';
      pl.innerHTML = '<span>あなた(賭け ' + esc(yen(h.bet)) + ')</span><b>' + handValue(h.player) + '</b>';
      dh.innerHTML = h.dealer.map((c, i) => cardHtml(c, hide && i === 1, i)).join('');
      ph.innerHTML = h.player.map((c, i) => cardHtml(c, false, i)).join('');
      if (h.done) {
        msg.className = 'eg-msg ' + (h.payout > h.bet ? 'win' : h.payout === h.bet ? '' : 'lose');
        msg.textContent = RES[h.result] + (h.payout > 0 ? ' ' + yen(h.payout) : '');
      } else {
        msg.className = 'eg-msg';
        msg.textContent = 'ヒット or スタンド?';
      }
    }
    if (!h || h.done) {
      acts.appendChild(button('配る(' + yen(bet) + ')', { icon: 'play', variant: 'primary', size: 'lg', onTap: () => {
        blackjack.hand = null;
        if (blackjack.deal(bet)) sfx('ui_click');
        render();
      } }));
    } else {
      acts.appendChild(button('ヒット', { variant: 'primary', size: 'lg', onTap: () => {
        blackjack.hit();
        render();
      } }));
      acts.appendChild(button('スタンド', { size: 'lg', onTap: () => {
        blackjack.stand();
        render();
      } }));
      if (h.player.length === 2) acts.appendChild(button('ダブル', { size: 'lg', onTap: () => {
        blackjack.double();
        render();
      } }));
    }
  };
  render();
  return { cleanup: bal.off };
}

function wheelSvg() {
  const n = WHEEL.length;
  const step = (Math.PI * 2) / n;
  const R = 108;
  const r0 = 70;
  let s = '<svg class="eg-wheel" viewBox="-110 -110 220 220">';
  s += '<circle r="110" fill="#3a2a17"/><circle r="104" fill="#5a3f20"/>';
  for (let i = 0; i < n; i++) {
    const a0 = i * step - step / 2 - Math.PI / 2;
    const a1 = a0 + step;
    const num = WHEEL[i];
    const col = num === 0 ? '#178a4c' : RED.has(num) ? '#c41f45' : '#1a1d2b';
    const p = (a, r) => (Math.cos(a) * r).toFixed(2) + ' ' + (Math.sin(a) * r).toFixed(2);
    s += '<path d="M' + p(a0, r0) + ' L' + p(a0, R - 6) + ' A' + (R - 6) + ' ' + (R - 6) + ' 0 0 1 ' + p(a1, R - 6) + ' L' + p(a1, r0) + ' A' + r0 + ' ' + r0 + ' 0 0 0 ' + p(a0, r0) + 'Z" fill="' + col + '" stroke="#d9b77a" stroke-width=".6"/>';
    const am = i * step - Math.PI / 2;
    const deg = (i * 360) / n;
    s += '<text x="' + (Math.cos(am) * 90).toFixed(2) + '" y="' + (Math.sin(am) * 90).toFixed(2) + '" transform="rotate(' + deg.toFixed(2) + ' ' + (Math.cos(am) * 90).toFixed(2) + ' ' + (Math.sin(am) * 90).toFixed(2) + ')" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="800" fill="#fff" font-family="sans-serif">' + num + '</text>';
  }
  s += '<circle r="68" fill="#2a1d10"/><circle r="56" fill="url(#egcone)"/>';
  s += '<defs><radialGradient id="egcone"><stop offset="0" stop-color="#ffe9a8"/><stop offset=".5" stop-color="#d9b77a"/><stop offset="1" stop-color="#7a5a2a"/></radialGradient></defs>';
  for (let k = 0; k < 4; k++) s += '<rect x="-3" y="-50" width="6" height="100" rx="3" fill="#f3e2b0" transform="rotate(' + k * 45 + ')"/>';
  s += '<circle r="10" fill="#f3e2b0"/></svg>';
  return s;
}

function mountRoulette(box) {
  const top = el('div', { class: 'eg-top' });
  const bal = balanceNode();
  top.appendChild(bal.node);
  top.appendChild(chipsNode());
  box.appendChild(top);
  const felt = el('div', { class: 'eg-felt' });
  const wrap = el('div', { class: 'eg-wheelwrap', html: '<div class="eg-ptr"></div>' + wheelSvg() });
  felt.appendChild(wrap);
  const wheel = wrap.querySelector('.eg-wheel');
  let sel = { type: 'red' };
  let rot = 0;
  let spinning = false;
  const bets = el('div', { class: 'eg-bets' });
  const nums = el('div', { class: 'eg-nums' });
  const all = [];
  const mark = () => {
    for (const b of all) b.node.classList.toggle('on', b.sel.type === sel.type && b.sel.n === sel.n);
  };
  for (const t of BET_TYPES) {
    const b = el('button', { class: 'eg-bt' + (t.id === 'red' ? ' r' : t.id === 'black' ? ' k' : ''), text: t.label, attrs: { type: 'button' } });
    const s = { type: t.id };
    all.push({ node: b, sel: s });
    onTap(b, () => {
      sel = s;
      mark();
    });
    bets.appendChild(b);
  }
  for (let n = 0; n <= 36; n++) {
    const b = el('button', { class: 'eg-bt ' + (n === 0 ? 'g' : RED.has(n) ? 'r' : 'k'), text: String(n), attrs: { type: 'button' } });
    const s = { type: 'num', n };
    all.push({ node: b, sel: s });
    onTap(b, () => {
      sel = s;
      mark();
    });
    nums.appendChild(b);
  }
  felt.appendChild(bets);
  felt.appendChild(nums);
  box.appendChild(felt);
  mark();
  const msg = el('div', { class: 'eg-msg', text: '赤・黒などは 2 倍、数字は 36 倍' });
  box.appendChild(msg);
  const go = button('スピン', { icon: 'play', variant: 'primary', size: 'lg', block: true, onTap: () => {
    if (spinning) return;
    const r = roulette.spin(bet, sel);
    if (!r) return;
    spinning = true;
    go.classList.add('disabled');
    msg.className = 'eg-msg';
    msg.textContent = 'ボールが回っている…';
    const idx = WHEEL.indexOf(r.number);
    const target = -(idx * 360) / WHEEL.length;
    const cur = ((rot % 360) + 360) % 360;
    rot = rot - cur + 360 * 5 + (((target % 360) + 360) % 360);
    if (wheel) wheel.style.transform = 'rotate(' + rot + 'deg)';
    later(3.3, () => {
      spinning = false;
      go.classList.remove('disabled');
      const col = r.number === 0 ? '緑' : RED.has(r.number) ? '赤' : '黒';
      msg.className = 'eg-msg ' + (r.win > 0 ? 'win' : 'lose');
      msg.textContent = r.number + '(' + col + ')' + (r.win > 0 ? ' 当たり! ' + yen(r.win) : ' はずれ');
    });
  } });
  box.appendChild(go);
  return { cleanup: bal.off };
}

function mountArcade(box) {
  const arena = el('div', { class: 'eg-arena' });
  const hud = el('div', { class: 'eg-hud', html: '<span>SCORE 0</span><span>10.0</span>' });
  const center = el('div', { class: 'eg-center' });
  arena.appendChild(hud);
  arena.appendChild(center);
  box.appendChild(arena);
  const st = { on: false, t0: 0, next: 0, shownAt: 0, tgt: null, rts: [], misses: 0, score: 0 };
  const best = G.stats ? G.stats.get('arcadeBest') : 0;
  const idle = (res) => {
    center.style.display = '';
    center.innerHTML = res
      ? '<div>スコア</div><div class="eg-big">' + res.score + '</div><div>' + (res.prize > 0 ? '景品 ' + esc(yen(res.prize)) + ' ゲット!' : '景品はなし') + '</div>'
      : '<div class="eg-big">' + icon('target', 44) + '</div><div>10 秒間、出てきた的を素早くタップ!<br>自己ベスト ' + (G.stats ? G.stats.get('arcadeBest') : best) + ' 点</div>';
    const b = button((res ? 'もう一回' : 'スタート') + '(' + yen(ARCADE_FEE) + ')', { icon: 'play', variant: 'primary', size: 'lg', onTap: start });
    center.appendChild(b);
  };
  const start = () => {
    if (!G.economy.spend(ARCADE_FEE, 'arcade')) {
      sfx('ui_error');
      toast('お金が足りない', 'bad', 'wallet');
      return;
    }
    sfx('coin');
    center.style.display = 'none';
    st.on = true;
    st.t0 = performance.now();
    st.next = st.t0 + 600;
    st.rts.length = 0;
    st.misses = 0;
    st.score = 0;
  };
  onTap(arena, (e) => {
    if (!st.on) return;
    const t = e && e.target;
    if (st.tgt && t && (t === st.tgt || st.tgt.contains(t))) {
      const rt = performance.now() - st.shownAt;
      st.rts.push(rt);
      st.score += hitPoints(rt);
      st.tgt.remove();
      st.tgt = null;
      st.next = performance.now() + 150 + Math.random() * 350;
      sfx('ui_click', { volume: 0.7 });
    } else {
      st.misses++;
      st.score = Math.max(0, st.score - 10);
    }
  });
  idle(null);
  return {
    tick() {
      if (!st.on) return;
      const now = performance.now();
      const left = Math.max(0, ARCADE_TIME - (now - st.t0) / 1000);
      hud.innerHTML = '<span>SCORE ' + st.score + '</span><span>' + left.toFixed(1) + '</span>';
      if (left <= 0) {
        st.on = false;
        if (st.tgt) st.tgt.remove();
        st.tgt = null;
        const res = arcade.finish(st.rts, st.misses);
        sfx(res.prize > 0 ? 'money' : 'ui_notify');
        idle(res);
        return;
      }
      if (!st.tgt && now >= st.next) {
        const w = arena.clientWidth || 300;
        const h = arena.clientHeight || 300;
        const t = el('div', { class: 'eg-tgt' });
        t.style.left = Math.round(36 + Math.random() * Math.max(10, w - 72)) + 'px';
        t.style.top = Math.round(56 + Math.random() * Math.max(10, h - 96)) + 'px';
        arena.appendChild(t);
        st.tgt = t;
        st.shownAt = now;
      }
    },
  };
}

function mountGym(box) {
  const pick = el('div');
  box.appendChild(pick);
  const play = el('div');
  box.appendChild(play);
  const st = { on: false, kind: null, pos: 0, dir: 1, speed: 0.9, rep: 0, good: 0, zone: [0.4, 0.6], res: [] };
  const reps = el('div', { class: 'eg-reps' });
  const bar = el('div', { class: 'eg-bar' });
  const zone = el('div', { class: 'eg-zone' });
  const cur = el('div', { class: 'eg-cur' });
  bar.appendChild(zone);
  bar.appendChild(cur);
  const msg = el('div', { class: 'eg-msg' });
  const showPick = () => {
    play.style.display = 'none';
    pick.style.display = '';
    pick.textContent = '';
    pick.appendChild(el('div', { class: 'eg-msg', text: 'メニューを選んでください(1回 ' + yen(GYM_FEE) + ')' }));
    for (const k of GYM_KINDS) {
      const lvl = G.stats && G.stats.skillLevel ? G.stats.skillLevel(k.skill) : 0;
      const b = button(k.label, { icon: k.icon, block: true, size: 'lg', badge: k.sub + ' Lv.' + lvl, onTap: () => begin(k) });
      b.style.marginBottom = '8px';
      pick.appendChild(b);
    }
  };
  const newZone = () => {
    const w = Math.max(0.1, 0.24 - st.rep * 0.016);
    const c = 0.2 + Math.random() * 0.6;
    st.zone[0] = Math.max(0, c - w / 2);
    st.zone[1] = Math.min(1, c + w / 2);
    zone.style.left = st.zone[0] * 100 + '%';
    zone.style.width = (st.zone[1] - st.zone[0]) * 100 + '%';
  };
  const drawReps = () => {
    reps.innerHTML = '';
    for (let i = 0; i < GYM_REPS; i++) reps.appendChild(el('div', { class: 'eg-rep' + (st.res[i] === 1 ? ' ok' : st.res[i] === 0 ? ' ng' : '') }));
  };
  const begin = (k) => {
    if (!G.economy.spend(GYM_FEE, 'gym')) {
      sfx('ui_error');
      toast('お金が足りない', 'bad', 'wallet');
      return;
    }
    st.on = true;
    st.kind = k;
    st.rep = 0;
    st.good = 0;
    st.res.length = 0;
    st.speed = 0.9;
    pick.style.display = 'none';
    play.style.display = '';
    play.textContent = '';
    play.appendChild(el('div', { class: 'eg-msg', text: k.label + ': 緑のゾーンでタップ!' }));
    play.appendChild(bar);
    play.appendChild(reps);
    play.appendChild(msg);
    msg.textContent = '';
    const tap = button('タップ!', { icon: k.icon, variant: 'primary', size: 'lg', block: true });
    onTap(tap, () => {
      if (!st.on) return;
      const ok = st.pos >= st.zone[0] && st.pos <= st.zone[1];
      st.res.push(ok ? 1 : 0);
      if (ok) st.good++;
      st.rep++;
      sfx(ok ? 'ui_confirm' : 'ui_error', { volume: 0.6 });
      st.speed += 0.12;
      drawReps();
      if (st.rep >= GYM_REPS) {
        st.on = false;
        const xp = gym.finish(st.kind.id, st.good, GYM_REPS);
        msg.className = 'eg-msg win';
        msg.textContent = st.good + ' / ' + GYM_REPS + ' 成功・経験値 +' + xp;
        tap.remove();
        play.appendChild(button('メニューに戻る', { icon: 'back', block: true, size: 'lg', onTap: showPick }));
      } else newZone();
    });
    play.appendChild(tap);
    newZone();
    drawReps();
  };
  showPick();
  return {
    tick(dt) {
      if (!st.on) return;
      st.pos += st.dir * st.speed * Math.min(0.05, dt);
      if (st.pos > 1) {
        st.pos = 1;
        st.dir = -1;
      } else if (st.pos < 0) {
        st.pos = 0;
        st.dir = 1;
      }
      cur.style.left = st.pos * 100 + '%';
    },
  };
}

function openGamePanel(data) {
  if (!G.ui || !G.ui.openPanel) return false;
  G.ui.openPanel('eco_game', data);
  return G.ui.panelOpen === 'eco_game';
}

export const games = {
  slots,
  blackjack,
  roulette,
  arcade,
  gym,
  BETS,
  get bet() {
    return bet;
  },
  set bet(v) {
    if (BETS.indexOf(v) >= 0) bet = v;
  },
  hotelRooms,
  /** pending delayed payouts (debug) */
  get pending() {
    return jobs.length;
  },

  /** openCasino(poi, {tab: 0 slots | 1 blackjack | 2 roulette}) */
  openCasino(poi, opts) {
    const ok = openGamePanel({ kind: 'casino', title: (poi && poi.name) || 'カジノ', sub: 'ゲーム内通貨のみ使用できます', icon: 'dice', poi, tab: opts && opts.tab });
    if (ok && G.ui.hint) G.ui.hint('eco_casino', 'カジノはゲーム内のお金だけで遊べます。賭け金はチップで選びます。', { title: 'カジノ', icon: 'dice' });
    return ok;
  },
  openArcade(poi) {
    return openGamePanel({ kind: 'arcade', title: (poi && poi.name) || 'ゲームセンター', sub: '反射神経ゲーム・1回 ' + yen(ARCADE_FEE), icon: 'gamepad', poi });
  },
  openGym(poi) {
    return openGamePanel({ kind: 'gym', title: (poi && poi.name) || 'ジム', sub: '筋力・スタミナを鍛える', icon: 'dumbbell', poi });
  },
  openHotel(poi) {
    if (!G.ui || !G.ui.listPanel) return false;
    const rooms = hotelRooms(poi);
    G.ui.listPanel({
      title: (poi && poi.name) || 'ホテル',
      sub: 'フロント',
      icon: 'bed',
      money: true,
      items: rooms.map((r) => ({ id: r.id, label: r.label, sub: r.sub, icon: r.icon, price: r.price, detail: false, action: () => this.stayAt(poi, r.id) })),
    });
    return true;
  },
  /** stayAt(poi, roomId) → true when paid and rested (refused while wanted) */
  stayAt(poi, roomId) {
    const room = hotelRooms(poi).find((r) => r.id === roomId);
    if (!room) return false;
    if (G.police && G.police.level > 0) {
      toast('手配中はチェックインできない', 'bad', 'police');
      return false;
    }
    if (!G.economy.spend(room.price, 'hotel')) {
      sfx('ui_error');
      toast(G.economy.check(room.price).text || 'お金が足りない', 'bad', 'wallet');
      return false;
    }
    if (G.ui && G.ui.panelOpen) G.ui.closePanel();
    if (G.ui && G.ui.fade && !(G.flags && G.flags.test)) {
      G.ui.fade(true, 0.6).then(() => {
        stay(room);
        G.ui.fade(false, 0.8);
      });
    } else stay(room);
    return true;
  },

  start() {
    injectCSS('eco_games', CSS);
    if (!G.ui || !G.ui.registerPanel) return;
    G.ui.registerPanel('eco_game', {
      className: 'eco-game',
      modal: false,
      open(body, data) {
        const d = data || {};
        const sh = sheet({ title: d.title, sub: d.sub, icon: d.icon, onClose: () => G.ui.panelOpen === 'eco_game' && G.ui.closePanel() });
        body.appendChild(sh.node);
        const box = sh.body;
        let mounted = null;
        const mount = (fn) => {
          if (mounted && mounted.cleanup) mounted.cleanup();
          box.textContent = '';
          mounted = fn(box);
          if (d.kind === 'casino') box.appendChild(el('div', { class: 'eg-note', text: 'ゲーム内通貨のみ・現実のお金は一切使えません' }));
          panelState.tick = mounted && mounted.tick ? mounted.tick : null;
        };
        panelState = { kind: d.kind, tick: null, cleanup: () => mounted && mounted.cleanup && mounted.cleanup() };
        if (d.kind === 'casino') {
          const games3 = [mountSlots, mountBlackjack, mountRoulette];
          const t = tabsOf([{ id: 'slots', label: 'スロット', icon: 'dice' }, { id: 'bj', label: 'ブラックジャック', icon: 'card' }, { id: 'rl', label: 'ルーレット', icon: 'target' }], { onChange: (_d, i) => mount(games3[i]) });
          sh.node.insertBefore(t.node, box);
          const ti = d.tab > 0 && d.tab < 3 ? d.tab | 0 : 0;
          if (ti) t.select(ti, true);
          mount(games3[ti]);
        } else if (d.kind === 'arcade') mount(mountArcade);
        else if (d.kind === 'gym') mount(mountGym);
      },
      close() {
        if (panelState && panelState.cleanup) panelState.cleanup();
        panelState = null;
      },
    });
  },

  update(dt) {
    if (jobs.length) runJobs(dt);
    if (panelState && panelState.tick) {
      try {
        panelState.tick(dt);
      } catch (err) {
        reportError(err, 'shops', 'games.tick');
        panelState.tick = null;
      }
    }
  },

  reset() {
    jobs.length = 0;
    blackjack.hand = null;
    house.day = -1;
    house.net = 0;
  },

  /** house → {day, net, cap}: today's net casino winnings vs the daily cap */
  get house() {
    houseDay();
    return { day: house.day, net: house.net, cap: CASINO_DAY_CAP };
  },
};
