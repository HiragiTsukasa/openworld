// MUGEN CITY — gig jobs (helper of economy.js → G.economy.jobs): the ムゲン便 phone app with
// three kinds of short delivery jobs that pay by distance, the career rank that raises pay, and
// the shared pay scale (`rewardFor`) other modules use so mission / activity rewards stay in line
// with the balance table in docs/api/economy.md.
//
// Job flow: accept an offer (phone) → GPS marker at the pickup → arrive (food / parcel: the
// package is handed over; valet: a customer car waits there, get in) → marker at the drop-off,
// timer starts → arrive → pay (on time +15 %, late −40 %, valet −damage) → rank XP.
// Events: `job:start {job}`, `job:pickup {job}`, `job:complete {job, pay}`, `job:fail {job, reason}`.

import { G, reportError } from '../core/game.js';
import { injectCSS, icon, esc } from '../ui/theme.js';
import { yen, toast, sfx, poisOf, entranceOf, groundY, floatAt, ecoHint } from './eco_util.js';

/** job kinds: pay = (base + perM · route metres) × rank × time factor */
export const JOB_KINDS = {
  food: { label: 'フードデリバリー', short: '出前', icon: 'bowl', color: '#FF8A3D', from: ['restaurant', 'bar'], base: 2000, perM: 26, speed: 11, tip: 0.2, pickupText: '料理を受け取る', dropText: '料理を届ける' },
  parcel: { label: '荷物配達', short: '宅配', icon: 'bag', color: '#2DE2E6', from: ['convenience_store', 'gas_station', 'pawn_shop'], base: 2500, perM: 24, speed: 9.5, tip: 0, pickupText: '荷物を受け取る', dropText: '荷物を届ける' },
  valet: { label: '車の回送', short: '回送', icon: 'car', color: '#FFD23F', from: ['car_dealer', 'mod_garage', 'paint_shop'], base: 4000, perM: 30, speed: 12, tip: 0, vehicle: ['compact', 'sedan', 'wagon', 'kei_car', 'suv', 'sports'], pickupText: '客の車に乗る', dropText: '車を届ける' },
};
const DEST_TYPES = ['safehouse', 'hotel', 'restaurant', 'bar', 'barber', 'gym', 'arcade', 'clothing_shop', 'hospital', 'bank', 'onsen', 'shrine', 'temple', 'stadium', 'train_station', 'farm', 'pawn_shop', 'convenience_store', 'police_station', 'casino'];
/** career ranks by completed jobs */
export const JOB_RANKS = [
  { at: 0, mul: 1, name: 'ビギナー' },
  { at: 5, mul: 1.15, name: 'レギュラー' },
  { at: 15, mul: 1.3, name: 'ベテラン' },
  { at: 35, mul: 1.5, name: 'エース' },
  { at: 70, mul: 1.75, name: '伝説の配達人' },
];
/** reference income of active play (yen per real minute at rank 1) — the balance anchor */
export const PAY_PER_MINUTE = 18000;
const ROUTE_K = 1.3; // straight line → route length
const ARRIVE_R = 9;
const ARRIVE_R_CAR = 13;
const MIN_D = 350;
const MAX_D = 1500;
const OFFER_COUNT = 3;
const OFFER_TTL = 4; // game hours

let offers = [];
let offersAt = -1e9;
let active = null;
let done = 0;
let earned = 0;
let best = 0;
let seq = 1;
let scanT = 0;
const ev = { job: null, pay: 0, reason: '' };

function rankOf(n) {
  let r = JOB_RANKS[0];
  for (const x of JOB_RANKS) if (n >= x.at) r = x;
  return r;
}

function gh() {
  const T = G.time;
  return T ? T.day * 24 + T.hour : 0;
}

function round100(v) {
  return Math.max(100, Math.round(v / 100) * 100);
}

function poiPoint(poi, ahead) {
  const e = entranceOf(poi, ahead);
  return { x: e.x, y: Number.isFinite(e.y) ? e.y : groundY(e.x, e.z), z: e.z };
}

function playerAt() {
  const p = G.player;
  return p && p.pos ? p.pos : (G.world && G.world.spawnPoint) || { x: 0, y: 0, z: 0 };
}

function nearestOf(types, at, maxR) {
  let best0 = null;
  let bd = Infinity;
  for (const t of types) {
    for (const p of poisOf(t)) {
      const d = (p.x - at.x) ** 2 + (p.z - at.z) ** 2;
      if (d < bd && d < maxR * maxR) {
        bd = d;
        best0 = p;
      }
    }
  }
  return best0;
}

function pickDest(from, rnd) {
  const cand = [];
  for (const t of DEST_TYPES) {
    for (const p of poisOf(t)) {
      if (p.id === from.id) continue;
      const d = Math.hypot(p.x - from.x, p.z - from.z);
      if (d >= MIN_D && d <= MAX_D && (!G.world || !G.world.isWater || !G.world.isWater(p.x, p.z))) cand.push(p);
    }
  }
  if (!cand.length) return null;
  return cand[Math.floor(rnd() * cand.length) % cand.length];
}

function makeOffer(kind, rnd) {
  const K = JOB_KINDS[kind];
  const at = playerAt();
  const from = nearestOf(K.from, at, 1400);
  if (!from) return null;
  const to = pickDest(from, rnd);
  if (!to) return null;
  const a = poiPoint(from, 3.2);
  const b = poiPoint(to, 3.2);
  const meters = Math.round(Math.hypot(b.x - a.x, b.z - a.z) * ROUTE_K);
  const limit = Math.round(meters / K.speed + 35);
  const vehicle = K.vehicle ? K.vehicle[Math.floor(rnd() * K.vehicle.length) % K.vehicle.length] : null;
  return { id: 'j' + seq++, kind, label: K.label, icon: K.icon, color: K.color, from, to, a, b, meters, limit, vehicle, quote: jobs.quote(kind, meters), stage: 'offer' };
}

function marker(pos, label, color) {
  try {
    if (G.markers && G.markers.destination) G.markers.destination(pos, { label, color: color || '#FFD23F', radius: 4, icon: 'pin' });
    else if (G.ui && G.ui.minimap && G.ui.minimap.setWaypoint) G.ui.minimap.setWaypoint(pos.x, pos.z);
  } catch (err) {
    reportError(err, 'economy', 'jobs.marker');
  }
}

function clearMarker() {
  try {
    if (G.markers && G.markers.destination) G.markers.destination(null);
  } catch (_) {
    /* ignore */
  }
}

function objective(j) {
  if (!G.ui || !G.ui.objective) return;
  if (!j) {
    G.ui.objective(null);
    return;
  }
  const K = JOB_KINDS[j.kind];
  if (j.stage === 'pickup') G.ui.objective(K.short + ': ' + (j.from.name || '店') + 'で' + K.pickupText, { sub: yen(j.quote) });
  else {
    const left = Math.max(0, Math.ceil(j.limit - j.t));
    G.ui.objective(K.short + ': ' + (j.to.name || '目的地') + 'へ' + K.dropText, { sub: j.t > j.limit ? '遅刻' : Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') });
  }
}

function inRange(p, pt) {
  const r = p.vehicle ? ARRIVE_R_CAR : ARRIVE_R;
  const dx = p.pos.x - pt.x;
  const dz = p.pos.z - pt.z;
  if (dx * dx + dz * dz > r * r) return false;
  const v = p.vehicle;
  return !v || Math.abs(v.speed || 0) < 7;
}

function spawnValetCar(j) {
  const V = G.vehicles;
  if (!V || !V.spawn) return null;
  let pos = null;
  const R = G.roads;
  if (R && R.nearestLane) {
    const n = R.nearestLane(j.a.x, j.a.z, 40);
    if (n) pos = { x: n.x, y: n.y, z: n.z, yaw: n.lane && n.lane.points && n.lane.points.length > 1 ? Math.atan2(n.lane.points[1].x - n.lane.points[0].x, n.lane.points[1].z - n.lane.points[0].z) : j.from.yaw || 0 };
  }
  if (!pos) pos = { x: j.a.x, y: groundY(j.a.x, j.a.z), z: j.a.z, yaw: j.from.yaw || 0 };
  let v = null;
  try {
    v = V.spawn(j.vehicle || 'sedan', { pos: { x: pos.x, y: pos.y + 0.05, z: pos.z }, yaw: pos.yaw, parked: true, persistent: true, locked: false });
  } catch (err) {
    reportError(err, 'economy', 'jobs.valet');
  }
  if (v) {
    v.jobCar = true;
    j.car = v;
    j.carHealth0 = v.health;
  }
  return v;
}

function finish(j, ok, reason) {
  if (active !== j) return;
  active = null;
  clearMarker();
  objective(null);
  if (G.ui && G.ui.minimap && G.ui.minimap.removeBlip) G.ui.minimap.removeBlip('eco_jobcar');
  ev.job = j;
  if (ok) {
    const K = JOB_KINDS[j.kind];
    const elapsed = Number.isFinite(jobs.simElapsed) ? jobs.simElapsed : j.t;
    jobs.simElapsed = null;
    let f = elapsed <= j.limit * 0.6 ? 1.15 : elapsed <= j.limit ? 1 : 0.6;
    if (j.car) {
      const h0 = j.carHealth0 || 1;
      const lost = Math.max(0, Math.min(1, 1 - (j.car.health || 0) / h0));
      f *= 1 - 0.8 * lost;
    }
    const tip = K.tip > 0 && elapsed <= j.limit ? K.tip * Math.random() : 0;
    const pay = round100(jobs.quote(j.kind, j.meters) * f * (1 + tip));
    j.pay = pay;
    G.economy.add(pay, 'job:' + j.kind);
    done++;
    earned += pay;
    best = Math.max(best, pay);
    const prevRank = rankOf(done - 1);
    const rank = rankOf(done);
    if (G.stats) {
      G.stats.inc('jobsDone', 1);
      G.stats.inc('jobEarnings', pay);
      if (G.stats.addXp) G.stats.addXp(j.car ? 'driving' : 'stamina', 6);
    }
    sfx('money');
    const p = G.player;
    if (p && p.pos) floatAt({ x: p.pos.x, y: p.pos.y + 2, z: p.pos.z }, '+' + yen(pay), 'money');
    if (G.ui && G.ui.banner) G.ui.banner(K.short + '完了', yen(pay) + (f > 1.05 ? '(早着ボーナス)' : f < 0.95 ? (elapsed > j.limit ? '(遅刻)' : '(損傷で減額)') : '') + (tip > 0.01 ? '+チップ' : ''), { style: 'pass', duration: 2.4 });
    if (rank !== prevRank) toast('ランクアップ: ' + rank.name, 'good', 'medal', '報酬 ×' + rank.mul.toFixed(2));
    if (j.car) {
      const car = j.car;
      j.car = null;
      // the customer's car stays parked at the drop-off; nobody's — despawned when far
      car.jobCar = false;
      car.persistent = false;
    }
    ev.pay = pay;
    G.events.emit('job:complete', ev);
  } else {
    if (j.car && j.car.alive !== false && !(G.player && G.player.vehicle === j.car)) {
      try {
        G.vehicles.despawn(j.car);
      } catch (_) {
        /* ignore */
      }
    } else if (j.car) {
      j.car.jobCar = false;
      j.car.persistent = false;
    }
    j.car = null;
    if (reason !== 'cancel') {
      sfx('mission_fail');
      toast('配達失敗: ' + (reason === 'time' ? '時間切れ' : reason === 'car' ? '車が壊れた' : reason === 'down' ? 'ダウンした' : '中止'), 'bad', 'warning');
    }
    ev.reason = reason || '';
    G.events.emit('job:fail', ev);
  }
  offersAt = -1e9; // fresh offers next time the app opens
}

export const jobs = {
  KINDS: JOB_KINDS,
  RANKS: JOB_RANKS,
  PAY_PER_MINUTE,
  /** bot / test hook: elapsed seconds used for the next completion's time bonus (then cleared) */
  simElapsed: null,

  get active() {
    return active;
  },
  get done() {
    return done;
  },
  get earned() {
    return earned;
  },
  rank() {
    const r = rankOf(done);
    const i = JOB_RANKS.indexOf(r);
    const next = JOB_RANKS[i + 1] || null;
    return { name: r.name, mul: r.mul, level: i + 1, next: next ? next.at - done : 0 };
  },

  /** quote(kind, meters) → yen before the time bonus / tip (rank included) */
  quote(kind, meters) {
    const K = JOB_KINDS[kind] || JOB_KINDS.parcel;
    return round100((K.base + K.perM * Math.max(0, meters || 0)) * rankOf(done).mul);
  },

  /**
   * rewardFor(minutes, {risk 0..2, rank}) → yen: the shared pay scale for any job / mission. An
   * activity that keeps the player busy `minutes` pays PAY_PER_MINUTE per minute × (1 + risk)
   * (risk 0 = errand, 0.5 = chase / timed, 1 = shoot-out, 2 = heist), × the career rank unless
   * `rank: false`. Rounded to ¥100.
   */
  rewardFor(minutes, opts) {
    const o = opts || {};
    const m = Math.max(0, Number(minutes) || 0);
    const risk = Math.max(0, Math.min(3, Number(o.risk) || 0));
    return round100(m * PAY_PER_MINUTE * (1 + risk) * (o.rank === false ? 1 : rankOf(done).mul));
  },

  /** offers({refresh}) → current offers (3, regenerated every few game hours / after a job) */
  offers(opts) {
    if ((opts && opts.refresh) || gh() - offersAt > OFFER_TTL || !offers.length) {
      offersAt = gh();
      offers = [];
      const rnd = Math.random;
      const kinds = Object.keys(JOB_KINDS);
      for (let i = 0; i < kinds.length && offers.length < OFFER_COUNT; i++) {
        try {
          const o = makeOffer(kinds[i], rnd);
          if (o) offers.push(o);
        } catch (err) {
          reportError(err, 'economy', 'jobs.offer');
        }
      }
    }
    return offers;
  },

  /** accept(offerOrId) → bool: starts the job (one at a time; refused while wanted ≥ 2) */
  accept(o) {
    const j = typeof o === 'string' ? offers.find((x) => x.id === o) : o;
    if (!j || j.stage !== 'offer') return false;
    if (active) {
      toast('配達中の仕事があります', 'bad', 'bag');
      return false;
    }
    if (G.police && G.police.level >= 2) {
      toast('手配中は仕事を受けられない', 'bad', 'police');
      return false;
    }
    if (G.missions && G.missions.active) {
      toast('ミッション中は受けられない', 'bad', 'mission');
      return false;
    }
    active = j;
    j.stage = 'pickup';
    j.t = 0;
    offers = offers.filter((x) => x !== j);
    marker(j.a, JOB_KINDS[j.kind].pickupText, j.color);
    objective(j);
    sfx('mission_start', { volume: 0.5 });
    ecoHint('eco_jobs', '受け取り地点へ向かい、制限時間内に届けると報酬アップ。仕事をこなすほどランクが上がり報酬が増えます。', { title: 'ムゲン便', icon: 'bag' });
    ev.job = j;
    G.events.emit('job:start', ev);
    return true;
  },

  /** cancel() — drops the active job (no pay) */
  cancel() {
    if (active) finish(active, false, 'cancel');
  },

  /** pickup() / dropoff() — tests: complete the current stage as if the player arrived */
  pickup() {
    const j = active;
    if (!j || j.stage !== 'pickup') return false;
    if (j.vehicle && !j.car) spawnValetCar(j);
    j.stage = 'deliver';
    j.t = 0;
    marker(j.b, JOB_KINDS[j.kind].dropText, j.color);
    objective(j);
    sfx('pickup');
    toast(JOB_KINDS[j.kind].vehicle ? '客の車を預かった' : '受け取った', 'good', j.icon, (j.to.name || '目的地') + 'まで ' + (j.meters >= 1000 ? (j.meters / 1000).toFixed(1) + 'km' : j.meters + 'm'));
    ev.job = j;
    G.events.emit('job:pickup', ev);
    return true;
  },

  dropoff() {
    const j = active;
    if (!j || j.stage !== 'deliver') return false;
    finish(j, true);
    return true;
  },

  stats() {
    return { done, earned, best, rank: rankOf(done).name, active: active ? active.kind + ':' + active.stage : null, offers: offers.length };
  },

  reset() {
    if (active) finish(active, false, 'cancel');
    offers = [];
    offersAt = -1e9;
    done = 0;
    earned = 0;
    best = 0;
    this.simElapsed = null;
  },

  save() {
    return { done, earned, best };
  },

  load(d) {
    if (active) finish(active, false, 'cancel');
    done = d && Number.isFinite(d.done) ? Math.max(0, d.done | 0) : 0;
    earned = d && Number.isFinite(d.earned) ? Math.max(0, d.earned) : 0;
    best = d && Number.isFinite(d.best) ? Math.max(0, d.best) : 0;
  },

  init() {
    const fail = (why) => () => active && finish(active, false, why);
    G.events.on('player:died', fail('down'));
    G.events.on('player:busted', fail('down'));
    G.events.on('mission:start', fail('cancel'));
    G.events.on('vehicle:destroyed', (e) => {
      if (active && active.car && e && e.vehicle === active.car) finish(active, false, 'car');
    });
  },

  start() {
    registerApp(this);
  },

  update(dt) {
    const j = active;
    if (!j) return;
    j.t += dt;
    const p = G.player;
    if (!p || !p.pos) return;
    scanT += dt;
    if (scanT < 0.25) return;
    scanT = 0;
    try {
      if (j.stage === 'pickup') {
        if (j.vehicle) {
          if (!j.car && (p.pos.x - j.a.x) ** 2 + (p.pos.z - j.a.z) ** 2 < 150 * 150) {
            const v = spawnValetCar(j);
            if (v && G.ui && G.ui.minimap && G.ui.minimap.addBlip) G.ui.minimap.addBlip({ id: 'eco_jobcar', entity: v, icon: 'car', color: '#FFD23F', label: '客の車', edge: true });
          }
          if (j.car && p.vehicle === j.car) this.pickup();
        } else if (inRange(p, j.a)) this.pickup();
      } else if (j.stage === 'deliver') {
        if (j.car && p.vehicle !== j.car) {
          if (G.ui && G.ui.objective && !j._toldCar) {
            j._toldCar = true;
            toast('客の車で届けてください', 'info', 'car');
          }
        } else if (inRange(p, j.b)) this.dropoff();
        else if (j.t > j.limit * 2) finish(j, false, 'time');
        else if ((j.t | 0) !== (j._lastSec | 0)) {
          j._lastSec = j.t;
          objective(j);
        }
      }
    } catch (err) {
      reportError(err, 'economy', 'jobs.update');
    }
  },
};

// ------------------------------------------------------------------------------------------------
// ムゲン便 phone app
// ------------------------------------------------------------------------------------------------

// ムゲン便 app header: rank card + three stat cells (fits 360-430 px phones on one row each)
const HEAD_CSS = `
.eco-jh{display:flex;flex-direction:column;gap:10px;margin:4px 0 12px;padding:12px 14px;border-radius:16px;
  background:linear-gradient(150deg,rgba(255,138,61,.2),rgba(255,61,113,.1));border:1px solid rgba(255,138,61,.35)}
.eco-jh .rk{display:flex;align-items:center;gap:10px;min-width:0}
.eco-jh .rk .ic{width:34px;height:34px;border-radius:11px;flex:none;display:flex;align-items:center;justify-content:center;background:#FF8A3D;color:#1a0d04}
.eco-jh .rk .nm{flex:1;min-width:0}
.eco-jh .rk .nm b{display:block;font:900 16px/1.2 var(--mg-font);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.eco-jh .rk .nm span{display:block;font:700 11px/1.3 var(--mg-font);color:var(--mg-dim)}
.eco-jh .rk .mul{flex:none;font:900 15px var(--mg-num);color:#FFD23F}
.eco-jh .cells{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.eco-jh .cells div{min-width:0;padding:7px 6px;border-radius:11px;background:rgba(0,0,0,.22);text-align:center}
.eco-jh .cells span{display:block;font:700 10.5px/1.2 var(--mg-font);color:var(--mg-dim)}
.eco-jh .cells b{display:block;margin-top:3px;font:900 14px/1.2 var(--mg-num);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.eco-jh .bar{height:5px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden}
.eco-jh .bar i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,#FF8A3D,#FFD23F)}
`;

function jobsHeader(c, J) {
  injectCSS('eco-jobs-head', HEAD_CSS);
  const r = J.rank();
  const ri = JOB_RANKS.findIndex((x) => x.name === r.name);
  const nxt = ri >= 0 && ri + 1 < JOB_RANKS.length ? JOB_RANKS[ri + 1] : null;
  const from = ri >= 0 ? JOB_RANKS[ri].at : 0;
  const prog = nxt ? Math.max(0, Math.min(1, (done - from) / Math.max(1, nxt.at - from))) : 1;
  const box = document.createElement('div');
  box.className = 'eco-jh';
  box.innerHTML =
    '<div class="rk"><div class="ic">' + icon('medal', 19) + '</div><div class="nm"><span>配達ランク</span><b>' + esc(r.name) + '</b></div><div class="mul">×' + r.mul.toFixed(2) + '</div></div>' +
    '<div class="cells"><div><span>完了</span><b>' + done + ' 件</b></div><div><span>累計</span><b>' + esc(yen(earned)) + '</b></div><div><span>' + (nxt ? '次のランクまで' : '最高ランク') + '</span><b>' + (r.next ? r.next + ' 件' : '—') + '</b></div></div>' +
    '<div class="bar"><i style="width:' + Math.round(prog * 100) + '%"></i></div>';
  c.appendChild(box);
}

function registerApp(J) {
  const P = G.phone;
  const views = P && P.views;
  if (!P || !P.createApp || !views) return;
  const kmText = (m) => (m >= 1000 ? (m / 1000).toFixed(1) + 'km' : m + 'm');
  P.createApp({
    id: 'jobs',
    name: 'ムゲン便',
    icon: 'bag',
    color: '#FF8A3D',
    order: 42,
    badge: () => (active ? 1 : 0),
    header: (c) => jobsHeader(c, J),
    items: () => {
      const out = [];
      if (active) {
        const K = JOB_KINDS[active.kind];
        out.push({ label: '配達中: ' + K.label, sub: (active.stage === 'pickup' ? '受け取り: ' + (active.from.name || '') : 'お届け先: ' + (active.to.name || '')), icon: K.icon, iconColor: K.color, value: yen(active.quote), badge: '進行中', _job: active });
      }
      for (const o of J.offers()) {
        out.push({ label: o.label, sub: (o.from.name || '') + ' → ' + (o.to.name || '') + '・' + kmText(o.meters) + '・制限 ' + Math.ceil(o.limit / 60) + '分', icon: o.icon, iconColor: o.color, value: yen(o.quote), chevron: true, _job: o });
      }
      return out;
    },
    onSelect: (it, nav) => {
      const o = it && it._job;
      if (!o) return;
      nav.push({ title: JOB_KINDS[o.kind].label, render: (c, n2) => {
        const actions = [];
        if (o === active) actions.push({ label: '仕事を中止する', icon: 'close', variant: 'danger', action: () => {
          J.cancel();
          (n2 || nav).back && (n2 || nav).back();
        } });
        else actions.push({ label: '引き受ける', icon: 'check', disabled: !!active, action: () => {
          if (J.accept(o) && G.phone && G.phone.close) G.phone.close();
        } });
        views.detail(c, { icon: o.icon, color: o.color, title: o.label, sub: (o.from.name || '') + ' → ' + (o.to.name || ''), text: JOB_KINDS[o.kind].vehicle ? '店に預けられた客の車を届け先まで運ぶ。車の損傷は報酬から差し引かれる。' : '受け取って、制限時間内に届けよう。早く着くと報酬 +15%。',
          stats: [{ label: '報酬', value: yen(o.quote) }, { label: '距離', value: kmText(o.meters) }, { label: '制限時間', value: Math.ceil(o.limit / 60) + ' 分' }, { label: 'ランク', value: J.rank().name }], actions }, n2 || nav);
      } });
    },
    empty: '近くに仕事がありません。街の中心へ移動してみよう',
  });
}
