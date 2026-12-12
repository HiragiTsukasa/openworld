// MUGEN CITY — repeatable jobs (module `missions`): G.missions.jobs.
//
// A shift is a Run (kind 'job') whose steps are regenerated for every task. Tasks scale with the
// shift (level 1..5: farther, tighter, more stops) and with the career rank of the job; a streak
// of tasks done in a row multiplies the pay (combo ×1.1 per task, up to ×2). Pay uses the shared
// economy scale (G.economy.jobs.rewardFor); tips depend on speed / damage. Three failed tasks or
// leaving the job vehicle ends the shift; a results screen sums it up.
//
// Start: get into a job vehicle (offer chip 「仕事を始める」 / key J), the depot markers at job
// POIs (taxi stand, hospital, fire / police station, port, helipad, marina, farm …) or the phone
// ミッション app (仕事 tab: call the vehicle / route to the depot).
//
//   jobs.list (defs), get(id), start(id, {vehicle, spawn}) → bool, end(reason) → bool, active
//   (shift state | null), stats(id) → {tasks, shifts, best, earned, rank}, bot() via G.missions.bot()
// Events: `work:start {job}`, `work:task {job, pay, tip, streak, level, failed, reason}`,
//         `work:end {job, tasks, earned, best, reason}` (economy gigs keep the `job:*` events).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { Run } from './mis_core.js';
import { el, icon, onTap, injectCSS } from '../ui/theme.js';
import { safe, d2, playerRef, home, poiNear, poiFront, roadSpot, randomRoad, randomWalk, pois, routeLength, seaSpot, openGround, clearSpot, offset, ring, yen, round100, isDown, groundY, shore, isWater } from './mis_util.js';

const here = () => playerRef() || home();
const pick = (a) => a[Math.floor(Math.random() * a.length) % a.length];

function kerb(s, maxD) {
  return s ? roadSpot(s.x, s.z, maxD || 160, { kerb: true }) || s : null;
}

function poiSpotAny(types, from, min, max, dist) {
  const order = types.slice().sort(() => Math.random() - 0.5);
  for (const t of order) {
    const p = poiNear(t, from.x, from.z, { min, max, random: true, fallback: false });
    if (p) {
      const s = poiFront(p, dist == null ? 3 : dist);
      s.name = p.name;
      return s;
    }
  }
  // remote places: the nearest one beyond `min`, whatever the distance
  const p = poiNear(order[0], from.x, from.z, { min, fallback: false }) || poiNear(order[0], from.x, from.z, {});
  if (!p) return null;
  const s = poiFront(p, dist == null ? 3 : dist);
  s.name = p.name;
  return s;
}

function sea(s, depth, maxR) {
  const w = seaSpot(s.x, s.z, depth || 3, maxR || 1500);
  return w ? { x: w.x, y: 0, z: w.z, yaw: 0 } : null;
}

const FARE_PRESETS = ['civilian_m', 'civilian_f', 'business_m', 'business_f', 'student_f', 'tourist', 'civilian_old'];
const TAXI_DEST = ['hotel', 'restaurant', 'train_station', 'bar', 'gym', 'clothing_shop', 'stadium', 'casino', 'onsen', 'arcade', 'hospital'];
const ADDRESS = ['safehouse', 'barber', 'clothing_shop', 'restaurant', 'gym', 'hotel', 'pawn_shop', 'convenience_store'];

// ---- task generators: (run, w) → {steps, minutes, label, tip(run, w) → yen} | null -------------------

const JOBS = [
  {
    id: 'taxi',
    name: 'タクシー',
    icon: 'taxi',
    color: '#FFD23F',
    vehicles: ['taxi'],
    depot: 'taxi_stand',
    risk: 0,
    desc: 'お客さんを拾って目的地へ。速くて丁寧ならチップ、4件ごとにVIP客。',
    task(run, w) {
      const P = here();
      const s = randomWalk(P.x, P.z, 120, 380) || randomRoad(P.x, P.z, 120, 380);
      if (!s) return null;
      const vip = w.taskN % 4 === 0;
      run.pos.fare_kerb = kerb(s) || s;
      const n = run.npc('fare', { preset: vip ? 'civilian_rich' : pick(FARE_PRESETS), pos: { x: s.x, y: NaN, z: s.z }, yaw: 0, name: vip ? 'VIP客' : 'お客さん', behavior: 'idle' });
      if (!n) return null;
      if (vip && G.ui) G.ui.notify('VIP客からの配車依頼!', { type: 'money', icon: 'crown', duration: 3 });
      const dst = poiSpotAny(TAXI_DEST, s, 350, 520 + w.level * 260, 4) || randomRoad(s.x, s.z, 400, 900);
      if (!dst) return null;
      const dk = kerb(dst) || dst;
      run.pos.dest = dk;
      const len = routeLength(s, dk);
      const lim = Math.round(len / (8.5 + w.level * 0.6) + 28);
      run.vars.limit = lim;
      run.vars.vip = vip;
      return {
        label: vip ? 'VIP送迎' : '送迎',
        minutes: (len / 11 + 50) / 60,
        par: lim * 0.6,
        steps: [
          { type: 'board', npc: 'fare', label: vip ? 'VIP客' : 'お客さん', radius: 16, greet: vip ? '急いでくれたまえ。…丁寧にな。' : 'お願いします!' },
          { type: 'deliver', what: 'passenger', npc: 'fare', target: 'dest', radius: 11, label: dst.name || '目的地', time: lim, timeFail: 'お客さんが怒って降りてしまった', say: ['', vip ? 'VIP「悪くない運転だ」' : 'お客さん「ありがとう!」'] },
        ],
        tip(r) {
          const left = Math.max(0, 1 - r.stepTime / lim);
          const clean = r.metrics.vdamage < 40 ? 1 : 0.4;
          return round100((vip ? 15000 : 4000) * left * clean);
        },
      };
    },
  },
  {
    id: 'delivery',
    name: '宅配便',
    icon: 'kei_truck',
    color: '#2DE2E6',
    vehicles: ['kei_truck', 'van', 'box_truck'],
    depot: 'convenience_store',
    risk: 0,
    desc: '軽トラで荷物を配達。レベルが上がると配達先が増える。',
    task(run, w) {
      const n = 2 + Math.floor(w.level / 2);
      let from = here();
      const steps = [];
      let total = 0;
      for (let i = 0; i < n; i++) {
        const a = poiSpotAny(ADDRESS, from, 180, 520 + w.level * 120, 3) || randomRoad(from.x, from.z, 200, 600);
        if (!a) return null;
        const k = 'a' + i;
        run.pos[k] = kerb(a) || a;
        const len = routeLength(from, run.pos[k]);
        total += len;
        steps.push({ type: 'goto', target: k, stop: 3, radius: 10, icon: 'gift', label: (a.name || 'お届け先') + '(' + (i + 1) + '/' + n + ')', time: Math.round(len / 8.5 + 25), timeFail: '配達時間に遅れた', say: ['', pick(['「ハンコでいいですか?」', '「いつもありがとう!」', '「…頼んだの、たぶん猫です」'])] });
        from = run.pos[k];
      }
      return { label: n + '件の配達', minutes: (total / 10 + n * 20) / 60, steps, tip: () => 0 };
    },
  },
  {
    id: 'pizza',
    name: 'ピザ配達',
    icon: 'scooter',
    color: '#FF7A45',
    vehicles: ['scooter'],
    depot: 'restaurant',
    risk: 0.3,
    desc: 'スクーターでアツアツのピザを届ける。冷める前に着けばチップ大。',
    task(run, w) {
      const P = here();
      const r = poiSpotAny(['restaurant'], P, 0, 700, 3);
      if (!r) return null;
      run.pos.shop = kerb(r) || r;
      const a = poiSpotAny(ADDRESS, r, 300, 600 + w.level * 150, 3) || randomRoad(r.x, r.z, 300, 800);
      if (!a) return null;
      run.pos.addr = kerb(a) || a;
      const len = routeLength(r, run.pos.addr);
      const lim = Math.round(len / (9.5 + w.level * 0.5) + 16);
      return {
        label: 'アツアツ配達',
        minutes: (len / 11 + 45) / 60,
        par: lim * 0.55,
        steps: [
          { type: 'goto', target: 'shop', stop: 3, radius: 9, icon: 'bowl', label: (r.name || 'ピザ屋') + 'で受け取り' },
          { type: 'goto', target: 'addr', stop: 4, radius: 9, icon: 'gift', label: a.name || 'お届け先', time: lim, timeFail: 'ピザが冷めてしまった…', setup: (rr) => (rr.vars.heatT = rr.elapsed), say: ['', '「アツアツだ! ありがとう!」'] },
        ],
        tip(rr) {
          return round100(6000 * Math.max(0, 1 - rr.stepTime / lim));
        },
      };
    },
  },
  {
    id: 'ambulance',
    name: '救急搬送',
    icon: 'hospital',
    color: '#FF4D5E',
    vehicles: ['ambulance'],
    depot: 'hospital',
    risk: 0.5,
    desc: '急病人を病院へ。時間内に、なるべく揺らさずに。',
    task(run, w) {
      const P = here();
      const s = randomWalk(P.x, P.z, 150, 420 + w.level * 60);
      if (!s) return null;
      run.pos.pat_kerb = kerb(s) || s;
      const n = run.npc('pat', { preset: pick(FARE_PRESETS), pos: { x: s.x, y: NaN, z: s.z }, name: '急病人', behavior: 'idle' });
      if (!n) return null;
      const h = poiNear('hospital', s.x, s.z);
      const hs = h ? kerb(poiFront(h, 6)) : null;
      if (!hs) return null;
      run.pos.hosp = hs;
      const len = routeLength(s, hs) + d2(P, s);
      const lim = Math.round(len / (9 + w.level * 0.5) + 35);
      return {
        label: '救急搬送',
        minutes: (len / 11 + 50) / 60,
        par: lim * 0.6,
        steps: [
          { type: 'board', npc: 'pat', label: '急病人', radius: 16, greet: 'う、うう…お腹が…食べすぎ…' },
          { type: 'deliver', what: 'passenger', npc: 'pat', target: 'hosp', radius: 12, label: h.name || '病院', time: lim, timeFail: '搬送が間に合わなかった' },
        ],
        tip(r) {
          return round100(5000 * (r.metrics.vdamage < 60 ? 1 : 0.3));
        },
      };
    },
  },
  {
    id: 'fire',
    name: '消防',
    icon: 'fire',
    color: '#FF7A45',
    vehicles: ['fire_truck'],
    depot: 'fire_station',
    risk: 0.6,
    desc: '火災現場へ急行して放水。火が広がる前に消し止めろ。',
    task(run, w) {
      const P = here();
      const s = randomWalk(P.x, P.z, 180, 450 + w.level * 60) || randomRoad(P.x, P.z, 180, 500);
      if (!s) return null;
      const f = run.fire('fire', s, { size: 1.3 + w.level * 0.25, duration: 400 });
      if (!f) return null;
      const lim = Math.round(routeLength(P, s) / 9 + 75);
      return {
        label: '消火活動',
        minutes: (lim * 0.8) / 60,
        par: lim * 0.55,
        steps: [{ type: 'extinguish', fire: 'fire', radius: 34, label: '火災現場で放水しろ', time: lim, timeFail: '火事が広がってしまった' }],
        tip: () => 0,
      };
    },
  },
  {
    id: 'vigilante',
    name: '自警パトロール',
    icon: 'police_car',
    color: '#7FB2FF',
    vehicles: ['police', 'police_suv'],
    depot: 'police_station',
    risk: 1,
    desc: 'パトカーで逃走車両を追跡して止める。レベルが上がると容疑者も手強く。',
    task(run, w) {
      return {
        label: '逃走車両の確保',
        minutes: 2.2,
        steps: [{ type: 'suspect', time: 150 + w.level * 10, timeFail: '容疑者に逃げられた' }],
        tip: () => 0,
      };
    },
  },
  {
    id: 'garbage',
    name: 'ごみ収集',
    icon: 'trash',
    color: '#3DDC97',
    vehicles: ['garbage_truck'],
    depot: null,
    risk: 0,
    desc: '集積所を回ってごみを回収。止まって3秒、次へ。',
    task(run, w) {
      const n = 3 + w.level;
      let from = here();
      const steps = [];
      let total = 0;
      for (let i = 0; i < n; i++) {
        const s = randomRoad(from.x, from.z, 70, 220);
        if (!s) return null;
        const k = 'g' + i;
        run.pos[k] = kerb(s) || s;
        total += d2(from, s);
        steps.push({ type: 'hold', target: k, radius: 8, duration: 2.5, stop: 1.5, icon: 'trash', label: '集積所で停車して回収(' + (i + 1) + '/' + n + ')', time: Math.round(d2(from, s) / 6 + 40), timeFail: '回収時間に遅れた' });
        from = s;
      }
      return { label: n + 'か所の回収', minutes: (total / 8 + n * 15) / 60, steps, tip: () => 0 };
    },
  },
  {
    id: 'bus',
    name: '路線バス',
    icon: 'bus',
    color: '#2DE2E6',
    vehicles: ['bus'],
    depot: 'train_station',
    risk: 0,
    desc: 'バス停を順番に回る。停留所でしっかり止まること。',
    task(run, w) {
      const n = 3 + Math.min(3, w.level);
      const all = pois('bus_stop');
      if (all.length < n) return null;
      let from = here();
      const used = new Set();
      const steps = [];
      let total = 0;
      for (let i = 0; i < n; i++) {
        let best = null;
        let bd = Infinity;
        for (const b of all) {
          if (used.has(b)) continue;
          const d = Math.hypot(b.x - from.x, b.z - from.z);
          if (d > 90 && d < bd) {
            bd = d;
            best = b;
          }
        }
        if (!best) return null;
        used.add(best);
        const k = 'b' + i;
        run.pos[k] = kerb(poiFront(best, 2)) || poiFront(best, 2);
        total += bd;
        steps.push({ type: 'hold', target: k, radius: 12, duration: 3, stop: 2.2, icon: 'bus', label: 'バス停「' + (best.name || '停留所') + '」で停車(' + (i + 1) + '/' + n + ')', time: Math.round(bd / 6 + 45), timeFail: '時刻表から大幅に遅れた', say: ['', pick(['「次は〜終点…じゃなかった」', '「ご乗車ありがとうございます」', '「お降りの際は足元にご注意ください」'])] });
        from = best;
      }
      return { label: n + '停留所', minutes: (total / 9 + n * 18) / 60, steps, tip: () => 0 };
    },
  },
  {
    id: 'trucking',
    name: 'トラック輸送',
    icon: 'truck',
    color: '#FFB547',
    vehicles: ['semi', 'box_truck'],
    depot: 'port',
    risk: 0.3,
    desc: '港から島じゅうへ大型輸送。積み荷を傷めると減額。',
    task(run, w) {
      const P = here();
      const d = poiSpotAny(['lumber_mill', 'farm', 'gas_station', 'stadium', 'airport_terminal'], P, 900, 1600 + w.level * 400, 6) || randomRoad(P.x, P.z, 1000, 2000);
      if (!d) return null;
      run.pos.dest = kerb(d, 300) || d;
      const len = routeLength(P, run.pos.dest);
      return {
        label: '長距離輸送',
        minutes: (len / 11 + 40) / 60,
        par: len / 13,
        steps: [{ type: 'deliver', what: 'vehicle', target: 'dest', radius: 14, minHealth: 0.35, label: d.name || '納品先', time: Math.round(len / 7.5 + 60), timeFail: '納期に間に合わなかった' }],
        tip(r) {
          return round100(8000 * (r.metrics.vdamage < 80 ? 1 : 0));
        },
      };
    },
  },
  {
    id: 'tow',
    name: 'レッカー',
    icon: 'wrench',
    color: '#FFD23F',
    vehicles: ['tow_truck'],
    depot: 'mod_garage',
    risk: 0.1,
    desc: '故障車を見つけてフックし、整備工場まで運ぶ。',
    task(run, w) {
      const P = here();
      const s = randomRoad(P.x, P.z, 160, 420 + w.level * 60);
      if (!s) return null;
      const k = kerb(s) || s;
      const car = run.vehicle('car', pick(['compact', 'sedan', 'kei_car', 'wagon']), k, { color: pick([0x8a2b2b, 0x2b4a8a, 0xdddddd, 0x333333]) });
      if (!car) return null;
      car.health = (car.maxHealth || 1000) * 0.3;
      const g = poiNear('mod_garage', k.x, k.z) || poiNear('paint_shop', k.x, k.z) || poiNear('gas_station', k.x, k.z);
      if (!g) return null;
      run.pos.shop = kerb(poiFront(g, 6)) || poiFront(g, 6);
      const len = d2(P, k) + routeLength(k, run.pos.shop);
      return {
        label: '故障車の牽引',
        minutes: (len / 9 + 60) / 60,
        steps: [{ type: 'tow', car: 'car', dest: 'shop', radius: 14, destLabel: g.name || '整備工場', time: Math.round(len / 6 + 90), timeFail: '依頼主が待ちくたびれた' }],
        tip: () => 0,
      };
    },
  },
  {
    id: 'courier',
    name: '空の宅配便',
    icon: 'heli',
    color: '#B48CFF',
    vehicles: ['helicopter', 'news_heli'],
    depot: 'helipad',
    risk: 0.4,
    desc: 'ヘリで島の端から端へ。目的地に着陸して荷物を降ろす。',
    task(run, w) {
      const P = here();
      const d = poiSpotAny(['helipad', 'hospital', 'lighthouse', 'observatory', 'radio_tower', 'viewpoint', 'dam', 'stadium', 'onsen'], P, 700, 1800 + w.level * 500, 0);
      if (!d) return null;
      run.pos.dest = clearSpot(d.x, d.z, 6);
      const len = d2(P, d);
      return {
        label: '空輸',
        minutes: (len / 30 + 50) / 60,
        par: len / 35 + 20,
        steps: [{ type: 'hold', target: 'dest', radius: 24, duration: 2, stop: 3, icon: 'helipad', label: (d.name || '目的地') + 'に着陸', air: 20, time: Math.round(len / 18 + 70), timeFail: '配達時間に遅れた' }],
        tip: () => 0,
      };
    },
  },
  {
    id: 'fishing',
    name: '漁船',
    icon: 'anchor',
    color: '#2DE2E6',
    vehicles: ['fishing_boat'],
    depot: 'marina',
    risk: 0.2,
    desc: '漁場で網を引き、浮かんだ魚箱を拾って港へ戻る。',
    task(run, w) {
      const P = here();
      const dock = poiNear('marina', P.x, P.z) || poiNear('boat_dock', P.x, P.z) || poiNear('pier', P.x, P.z);
      const dk = dock ? poiFront(dock, 3) : shore(P.x, P.z);
      if (!dk) return null;
      run.pos.dock = sea(dk, 2, 400) || dk;
      const g = sea({ x: P.x + (Math.random() - 0.5) * 900, z: P.z + (Math.random() - 0.5) * 900 }, 10 + w.level * 2, 2200);
      if (!g) return null;
      run.pos.ground = g;
      const r = ring(g, 2 + Math.min(2, w.level), 14, Math.random() * 6);
      const keys = [];
      for (let i = 0; i < r.length; i++) {
        const k = 'fish' + i;
        run.pos[k] = { x: r[i].x, z: r[i].z };
        keys.push(k);
      }
      const len = d2(P, g) + d2(g, run.pos.dock);
      return {
        label: '漁',
        minutes: (len / 10 + 60) / 60,
        steps: [
          { type: 'hold', target: 'ground', radius: 30, duration: 6, stop: 2.5, icon: 'anchor', label: '漁場で網を引け', air: 0 },
          {
            type: 'pickup',
            items: keys,
            label: '魚箱',
            radius: 8,
            setup(rr) {
              for (const k of keys) rr.item(k, 'crate', rr.pos[k], { label: '魚箱', radius: 8 });
            },
          },
          { type: 'goto', target: 'dock', radius: 32, stop: 4, icon: 'anchor', label: '港で水揚げ', time: Math.round(d2(g, run.pos.dock) / 6 + 70), timeFail: '魚が傷んでしまった' },
        ],
        tip: (rr) => round100((rr.vars.carried || 0) * 1500),
      };
    },
  },
  {
    id: 'farm',
    name: '畑仕事',
    icon: 'barn',
    color: '#3DDC97',
    vehicles: ['tractor'],
    depot: 'farm',
    risk: 0,
    desc: 'トラクターで畑を耕す。目印をジグザグに通過しろ。',
    task(run, w) {
      const P = here();
      const f = poiNear('farm', P.x, P.z);
      const base = openGround(f ? f.x : P.x, f ? f.z : P.z, 26, 500);
      if (!base) return null;
      const n = 6 + w.level * 2;
      const yaw = Math.random() * 6.28;
      const cps = [];
      for (let i = 0; i < n; i++) {
        const side = i % 2 === 0 ? -16 : 16;
        const fwd = Math.floor(i / 2) * 9 - n * 2;
        const o = offset({ x: base.x, z: base.z, yaw }, fwd, side);
        cps.push({ x: o.x, y: groundY(o.x, o.z), z: o.z });
      }
      run.pos.rows = cps;
      return {
        label: '耕作',
        minutes: (n * 12) / 60,
        par: n * 7,
        steps: [{ type: 'race', checkpoints: 'rows', radius: 5, label: '畑を耕せ(目印を順に通過)', time: 40 + n * 12, timeFail: '日が暮れてしまった' }],
        tip: () => 0,
      };
    },
  },
];

const byId = {};
for (const j of JOBS) byId[j.id] = j;

const VEH_JOB = {};
for (const j of JOBS) for (const v of j.vehicles) if (!VEH_JOB[v]) VEH_JOB[v] = j.id;

const REASONS = { abort: 'シフト終了', left: '仕事の車を離れた', wrecked: '車両が大破した', fails: '失敗が続いた', died: 'ダウンした', busted: '逮捕された', none: '依頼がなかった' };

// ---- career stats (saved) -------------------------------------------------------------------------
let stats = {};
function stat(id) {
  if (!stats[id]) stats[id] = { tasks: 0, shifts: 0, best: 0, earned: 0 };
  return stats[id];
}
function rankOf(id) {
  return Math.min(5, 1 + Math.floor(stat(id).tasks / 8));
}

// ---- offer chip (get into a job vehicle) ------------------------------------------------------------
const CSS = `
.mis-jobchip{position:absolute;left:50%;bottom:var(--mg-stack-b,calc(var(--sab,0px) + 228px));transform:translateX(-50%) translateY(12px);opacity:0;max-width:calc(100% - 24px);
  display:flex;align-items:center;gap:10px;padding:10px 16px 10px 12px;border-radius:999px;pointer-events:none;cursor:pointer;
  background:rgba(14,10,28,.78);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.14);
  box-shadow:0 10px 30px rgba(0,0,0,.45),0 0 0 1px rgba(255,61,113,.25) inset;color:#fff;font:800 14px/1.2 var(--mg-font,sans-serif);
  transition:opacity .25s ease,transform .25s ease;white-space:nowrap}
.mis-jobchip.on{opacity:1;pointer-events:auto;transform:translateX(-50%) translateY(0)}
.mis-jobchip.free{left:0;bottom:auto;transform:translateY(12px)}
.mis-jobchip.free.on{transform:none}
.mis-jobchip.wait{visibility:hidden;pointer-events:none}
.mis-jobchip>span:nth-child(2){min-width:0;overflow:hidden;text-overflow:ellipsis}
.mis-jobchip .s{overflow:hidden;text-overflow:ellipsis}
.mis-jobchip .ic{width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--c,#FF3D71);color:#0b0716}
.mis-jobchip .s{display:block;font-size:11px;font-weight:700;color:rgba(255,255,255,.62);margin-top:2px}
.mis-jobchip kbd{margin-left:4px;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,.12);font:700 11px/1 var(--mg-num,monospace)}
`;

let chip = null;
let chipT = 0;
let chipJob = null;

function showChip(sys, jobId) {
  if (!G.ui || !G.ui.layer || typeof document === 'undefined') return;
  const def = byId[jobId];
  if (!def) return;
  injectCSS('mis-jobs', CSS);
  if (!chip) {
    chip = el('div', { class: 'mis-jobchip', attrs: { role: 'button' } });
    onTap(chip, () => {
      if (chipJob) jobs.start(sys, chipJob, { vehicle: G.player && G.player.vehicle });
      hideChip();
    });
    G.ui.layer('missions', 41).appendChild(chip);
  }
  chipJob = jobId;
  chip.style.setProperty('--c', def.color);
  const touch = isTouchUi();
  // the J key only exists on a keyboard
  chip.innerHTML = '<span class="ic">' + icon(def.icon, 20) + '</span><span>仕事を始める: ' + def.name + '<span class="s">' + def.desc.split('。')[0] + '</span></span>' + (touch ? '' : '<kbd>J</kbd>');
  chip.classList.add('on');
  chipT = 9;
  chipPlaceT = 0;
  placeChip();
}

function isTouchUi() {
  const r = G.ui && G.ui.root;
  return !!(r && r.classList && r.classList.contains('mg-touch')) || !!(G.input && G.input.isTouch);
}

/** viewport rects of the visible on-screen controls (touch.js owns them; read-only) */
function controlRects(out) {
  out.length = 0;
  const layer = G.ui && G.ui.layer ? G.ui.layer('controls') : null;
  if (!layer || (G.touch && G.touch.visible === false)) return out;
  const nodes = layer.querySelectorAll('.mg-tb, .mg-sld');
  for (let i = 0; i < nodes.length; i++) {
    const r = nodes[i].getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out.push(r);
  }
  // the HUD's bottom stack too (prompt, subtitle, radio popup, hint card)
  const hud = G.ui.layer('hud');
  const stack = hud ? hud.querySelectorAll('.mg-radio.on, .mg-sub-line:not(.mg-hidden), .mg-prompt:not(.mg-hidden)') : [];
  _radioRect = null;
  for (let i = 0; i < stack.length; i++) {
    const r = stack[i].getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(stack[i]).visibility !== 'hidden') {
      out.push(r);
      if (stack[i].classList.contains('mg-radio')) _radioRect = r;
    }
  }
  return out;
}
const _rects = [];
let _radioRect = null;

/**
 * placeChip() — touch: the lowest free slot (centre, left or right) above the bottom of the screen
 * that intersects no visible touch control (heli lift slider, 降りる …) nor the HUD's bottom stack
 * (prompt, subtitle, radio popup) and stays under the objective / banner stage; desktop: centred on
 * top of the HUD's bottom stack (CSS).
 */
function placeChip() {
  if (!chip) return;
  if (!isTouchUi()) {
    chip.classList.remove('free', 'wait');
    chipWait = false;
    chip.style.left = '';
    chip.style.top = '';
    return;
  }
  safe(() => {
    const host = chip.parentNode;
    if (!host) return;
    const fr = host.getBoundingClientRect();
    if (fr.height < 1) return;
    chip.classList.add('free');
    const cw = chip.offsetWidth;
    const ch = chip.offsetHeight;
    const obs = controlRects(_rects);
    const M = 8;
    let skip = null;
    const freeAt = (x, y) => {
      for (let i = 0; i < obs.length; i++) {
        const r = obs[i];
        if (r === skip) continue;
        if (x < r.right - fr.left + M && x + cw > r.left - fr.left - M && y < r.bottom - fr.top + M && y + ch > r.top - fr.top - M) return false;
      }
      return true;
    };
    const st = G.hud && G.hud.stage;
    const minY = st && st.free > 0 && st.free < fr.height * 0.7 ? st.free : fr.height * 0.3;
    const sab = G.ui.safeInsets ? G.ui.safeInsets().bottom || 0 : 0;
    const xc = Math.round((fr.width - cw) / 2);
    const xs = [xc, 12, Math.round(fr.width - cw - 12)];
    let px = xc;
    let py = Math.round(minY);
    let found = false;
    // pass 0: clear of everything. No room (tall vehicle controls + subtitle + radio popup under
    // a banner)? pass 1: the radio popup — a 2.6 s notice, the lowest-priority block — yields.
    for (let pass = 0; pass < 2 && !found; pass++) {
      if (pass === 1) {
        if (!_radioRect) break;
        skip = _radioRect;
      }
      for (let y = Math.round(fr.height - sab - ch - 12); y >= minY && !found; y -= 6) {
        for (let k = 0; k < xs.length; k++) {
          const x = xs[k];
          if (x < 0 || !freeAt(x, y)) continue;
          px = x;
          py = y;
          found = true;
          break;
        }
      }
    }
    if (found && skip && G.hud && G.hud.hideRadio) G.hud.hideRadio();
    // no slot at all (small screen: tall controls + subtitle right under the banner stage): the
    // chip waits out of sight instead of covering the subtitle; its timer runs slower meanwhile
    chipWait = !found;
    chip.classList.toggle('wait', chipWait);
    chip.style.left = Math.max(0, px) + 'px';
    chip.style.top = py + 'px';
  }, 'placeChip');
}
let chipPlaceT = 0;
let chipRev = -1;
let chipWait = false;

function hideChip() {
  chipJob = null;
  chipT = 0;
  chipWait = false;
  if (chip) chip.classList.remove('on', 'wait');
}

// ---- depot markers -------------------------------------------------------------------------------------
const depots = new Map(); // jobId → {ent, poi}
let depotScan = 0;

function depotPlace(def, from) {
  if (def.depot === 'port') {
    const s = G.world && G.world.sites && G.world.sites.port;
    return s && Number.isFinite(s.x) && Math.hypot(s.x - from.x, s.z - from.z) < 140 ? { x: s.x, z: s.z, yaw: 0, name: '港' } : null;
  }
  if (!def.depot) return null;
  const p = poiNear(def.depot, from.x, from.z, { max: 70, fallback: false });
  if (!p) return null;
  const s = poiFront(p, 3);
  if (def.depot === 'hospital' || def.depot === 'police_station') {
    // the player respawns at these doors: the depot ring sits beside the entrance, not on it
    const yaw = Number(p.yaw) || 0;
    s.x += Math.cos(yaw) * 6;
    s.z -= Math.sin(yaw) * 6;
    s.y = groundY(s.x, s.z);
  }
  s.name = p.name;
  return s;
}

function scanDepots(sys) {
  const P = playerRef();
  const busy = !!sys.run || !G.player || G.player.vehicle;
  for (const def of JOBS) {
    const cur = depots.get(def.id);
    const place = busy || !P ? null : depotPlace(def, P);
    if (cur && (!place || d2(cur.pos, place) > 4)) {
      if (G.entities) G.entities.remove(cur.ent);
      if (G.ui && G.ui.marker) G.ui.marker.remove('misjob_' + def.id);
      depots.delete(def.id);
    }
    if (place && !depots.has(def.id)) {
      const ent = {
        type: 'marker',
        name: def.name,
        pos: new THREE.Vector3(place.x, groundY(place.x, place.z) + 1, place.z),
        radius: 1,
        alive: true,
        dynamic: false,
        triggerRadius: 3,
        onEnter() {},
        getInteractions() {
          return [{ id: 'misjob_' + def.id, label: '仕事: ' + def.name, icon: def.icon, priority: 7, action: () => jobs.start(sys, def.id, { spawn: true }) }];
        },
      };
      if (G.entities) G.entities.add(ent);
      if (G.ui && G.ui.marker) G.ui.marker.add({ id: 'misjob_' + def.id, pos: { x: place.x, y: groundY(place.x, place.z), z: place.z }, icon: def.icon, color: def.color, label: '仕事: ' + def.name, beam: false, ring: true, radius: 1.6, maxDist: 70, minDist: 5 });
      depots.set(def.id, { ent, pos: { x: place.x, z: place.z } });
    }
  }
}

function clearDepots() {
  for (const [id, d] of depots) {
    if (G.entities) G.entities.remove(d.ent);
    if (G.ui && G.ui.marker) G.ui.marker.remove('misjob_' + id);
  }
  depots.clear();
}

/** where a fresh job vehicle appears next to `from` */
function vehicleSpot(def, from) {
  const id = def.vehicles[0];
  const cls = G.vehicleModels && G.vehicleModels.defs && G.vehicleModels.defs[id] ? G.vehicleModels.defs[id].class : '';
  if (cls === 'boat') return sea(from, 2.5, 500);
  if (cls === 'heli' || cls === 'plane') return clearSpot(from.x + 8, from.z + 8, 7);
  if (id === 'tractor') return clearSpot(from.x + 6, from.z + 6, 4);
  return kerb(from, 120) || clearSpot(from.x + 5, from.z + 5, 4);
}

// ---- shift flow ------------------------------------------------------------------------------------------

function cleanupTask(run) {
  safe(run.ob && run.ob.end, 'jobObEnd', run, run.st, run.st && run.st.step);
  run.ob = null;
  run.step = null;
  for (const [k, r] of Array.from(run.ents)) {
    if (k === 'veh') continue;
    run.ents.delete(k);
    run._dispose(r);
  }
  run.groups.clear();
  run.clearMarks();
}

function nextTask(sys) {
  const w = sys.work;
  const run = sys.run;
  if (!w || !run) return;
  w.taskN++;
  w.level = Math.min(5, 1 + Math.floor(w.tasks / 2) + Math.floor((w.rank - 1) / 2));
  run.level = w.level;
  const t = safe(() => w.def.task(run, w), 'jobTask:' + w.def.id);
  if (!t || !t.steps || !t.steps.length) {
    w.none++;
    cleanupTask(run);
    if (w.none >= 4) {
      jobs.end(sys, 'none');
      return;
    }
    w.gap = 2;
    return;
  }
  w.none = 0;
  w.task = t;
  const steps = t.steps.slice();
  // not in the job vehicle yet (depot start): get in first
  const v = w.veh;
  if (v && G.player && G.player.vehicle !== v && !isDown(v)) steps.unshift({ type: 'enter', vehicle: 'veh', label: v.def ? v.def.name : '仕事の車' });
  run.steps = steps;
  run.stepIndex = -1;
  run.elapsed = 0;
  run.metrics.vdamage = 0;
  run.ended = false;
  if (G.ui) G.ui.notify(w.def.name + ': 新しい依頼「' + t.label + '」', { type: 'info', icon: w.def.icon, duration: 2.5 });
  run.goStep(0);
}

function taskDone(sys) {
  const w = sys.work;
  const run = sys.run;
  if (!w || !run) return;
  const t = w.task || { minutes: 1 };
  const E = G.economy;
  const base = E && E.jobs && E.jobs.rewardFor ? E.jobs.rewardFor(Math.max(0.4, t.minutes), { risk: w.def.risk + w.level * 0.08 }) : round100(t.minutes * 18000);
  const fast = t.par > 0 && run.elapsed <= t.par ? 1.15 : 1;
  w.streak++;
  w.best = Math.max(w.best, w.streak);
  const mult = 1 + Math.min(10, w.streak - 1) * 0.1;
  const tip = Math.max(0, Math.round(Number(safe(t.tip, 'tip', run, w)) || 0));
  const pay = round100(base * fast * mult) + tip;
  if (E && E.add) E.add(pay, 'job:' + w.def.id);
  w.tasks++;
  w.earned += pay;
  const s = stat(w.def.id);
  s.tasks++;
  s.earned += pay;
  s.best = Math.max(s.best, w.streak);
  if (G.stats && G.stats.inc) safe(() => G.stats.inc('jobsDone', 1), 'statJobs');
  const P = playerRef();
  if (G.ui) {
    if (P && G.ui.floatText) G.ui.floatText({ x: P.x, y: P.y + 2.2, z: P.z }, '+' + yen(pay), { kind: 'money' });
    G.ui.notify('依頼完了 +' + yen(pay), { type: 'money', icon: 'yen', sub: (mult > 1 ? 'コンボ ×' + mult.toFixed(1) : '') + (tip > 0 ? (mult > 1 ? ' ・ ' : '') + 'チップ ' + yen(tip) : '') + (fast > 1 ? ' ・ スピードボーナス' : ''), duration: 3 });
  }
  if (G.audio) G.audio.play('money', { volume: 0.7 });
  G.events.emit('work:task', { job: w.def.id, pay, tip, streak: w.streak, level: w.level, failed: false });
  cleanupTask(run);
  w.gap = 2.5;
}

function taskFail(sys, why) {
  const w = sys.work;
  const run = sys.run;
  if (!w || !run) return;
  w.fails++;
  const broke = w.streak > 1;
  w.streak = 0;
  if (G.ui) G.ui.notify('依頼失敗: ' + why, { type: 'bad', icon: 'warning', sub: broke ? 'コンボが途切れた' : '', duration: 3 });
  if (G.audio) G.audio.play('ui_error', { volume: 0.6 });
  G.events.emit('work:task', { job: w.def.id, pay: 0, tip: 0, streak: 0, level: w.level, failed: true, reason: why });
  cleanupTask(run);
  if (w.fails >= 3) {
    jobs.end(sys, 'fails');
    return;
  }
  w.gap = 3;
}

export const jobs = {
  list: JOBS,
  REASONS,
  /** the job id a vehicle def starts (taxi → 'taxi' …) */
  forVehicle(defId) {
    return VEH_JOB[defId] || null;
  },
  get(id) {
    return byId[id] || null;
  },
  stats(id) {
    const s = stat(id);
    return { tasks: s.tasks, shifts: s.shifts, best: s.best, earned: s.earned, rank: rankOf(id) };
  },
  get active() {
    return this._sys && this._sys.work ? this._sys.work : null;
  },

  /**
   * start(sys, id, {vehicle, spawn}) → true when the shift began. `vehicle`: the job vehicle the
   * player sits in; `spawn`: spawn one next to the player (depot / phone).
   */
  start(sys, id, opts) {
    const def = byId[id];
    const o = opts || {};
    if (!def || !sys || sys.run || sys.active) return false;
    const run = new Run({ id: 'job_' + id, kind: 'job', name: def.name, steps: [] }, sys, { level: 1 });
    sys.run = run;
    const w = { def, run, level: 1, rank: rankOf(id), streak: 0, best: 0, tasks: 0, taskN: 0, earned: 0, fails: 0, none: 0, gap: 0, away: 0, task: null, veh: null, t: 0 };
    sys.work = w;
    let v = o.vehicle && o.vehicle.def && def.vehicles.includes(o.vehicle.def.id) ? o.vehicle : null;
    if (!v && G.player && G.player.vehicle && G.player.vehicle.def && def.vehicles.includes(G.player.vehicle.def.id)) v = G.player.vehicle;
    if (!v && o.spawn !== false) {
      const sp = vehicleSpot(def, here());
      if (sp) v = run.vehicle('veh', def.vehicles[0], sp, {});
    }
    w.veh = v;
    if (G.economy && G.economy.jobs && G.economy.jobs.active && G.economy.jobs.cancel) safe(() => G.economy.jobs.cancel(), 'gigCancel');
    hideChip();
    clearDepots();
    stat(id).shifts++;
    if (G.ui) G.ui.banner(def.name, 'シフト開始 ・ ランク ' + w.rank, { style: 'mission', duration: 2.5, kicker: 'お仕事' });
    G.events.emit('work:start', { job: id });
    run.onFinish = () => taskDone(sys);
    return true;
  },

  /** end(sys, reason) → true when a shift was running */
  end(sys, reason) {
    const w = sys && sys.work;
    if (!w) return false;
    const run = sys.run;
    sys.work = null;
    sys.run = null;
    if (run) {
      run.ended = true;
      run.cleanup();
    }
    const s = stat(w.def.id);
    s.best = Math.max(s.best, w.best);
    const why = REASONS[reason] || reason || '';
    if (G.ui && G.ui.objective) G.ui.objective(null);
    G.events.emit('work:end', { job: w.def.id, tasks: w.tasks, earned: w.earned, best: w.best, reason: reason || '' });
    if (sys.results && G.ui && G.ui.result && reason !== 'died' && reason !== 'busted') {
      safe(() =>
        G.ui.result({
          kicker: 'お仕事終了 ・ ' + why,
          title: w.def.name,
          sub: w.tasks > 0 ? 'おつかれさまでした!' : '今日はツイてなかった…',
          style: w.tasks > 0 ? 'pass' : 'fail',
          rank: w.tasks >= 8 ? 'S' : w.tasks >= 5 ? 'A' : w.tasks >= 2 ? 'B' : 'C',
          stats: [
            { label: '完了した依頼', value: String(w.tasks) },
            { label: '最高コンボ', value: '×' + w.best },
            { label: 'レベル', value: String(w.level) },
            { label: 'キャリアランク', value: String(rankOf(w.def.id)) },
          ],
          rewards: w.earned > 0 ? [{ money: w.earned }] : [],
          buttons: [{ label: 'OK', icon: 'check', style: 'primary' }],
        }), 'jobResult');
    }
    return true;
  },

  // ---- system hooks (called by missions.js) -------------------------------------------------------
  init(sys) {
    this._sys = sys;
    G.events.on('player:enterVehicle', (e) => {
      const v = (e && e.vehicle) || (G.player && G.player.vehicle);
      if (!v || !v.def || sys.run || sys.active) return;
      const id = VEH_JOB[v.def.id];
      if (id) showChip(sys, id);
    });
    G.events.on('player:exitVehicle', () => hideChip());
    // the HUD re-measured its layout (a subtitle / radio popup / prompt came or went — from any
    // system, at any point of the frame, or from a timer between frames): re-place the chip as soon
    // as the current task ends. Placing it only from frame() left it over a block that appeared
    // later in the same frame (systems after missions, async lines) until the next frame.
    let replaceQueued = false;
    G.events.on('hud:layout', () => {
      if (replaceQueued || chipT <= 0 || !chip) return;
      replaceQueued = true;
      queueMicrotask(() => {
        replaceQueued = false;
        if (chipT <= 0 || !chip) return;
        placeChip();
        chipRev = G.hud && G.hud.stage ? G.hud.stage.rev | 0 : 0;
      });
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (e.repeat || (e.key !== 'j' && e.key !== 'J')) return;
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
        if (chipJob) {
          jobs.start(sys, chipJob, { vehicle: G.player && G.player.vehicle });
          hideChip();
        } else if (sys.work) jobs.end(sys, 'abort');
      });
    }
  },

  tick(sys, dt) {
    const w = sys.work;
    const run = sys.run;
    if (!w || !run) return;
    w.t += dt;
    const P = G.player;
    // leaving the job vehicle for long ends the shift
    const v = w.veh;
    if (v && isDown(v)) {
      jobs.end(sys, 'wrecked');
      return;
    }
    const inJob = !!(P && P.vehicle && P.vehicle.def && w.def.vehicles.includes(P.vehicle.def.id));
    if (inJob && P.vehicle !== v) w.veh = P.vehicle;
    const entering = (run.step && run.step.type === 'enter') || w.taskN === 0;
    if (!inJob && !entering) {
      w.away += dt;
      if (w.away > 0.1 && w.away < 0.1 + dt * 1.5) run.say('', '仕事の車に戻ろう(25秒でシフト終了)', 3);
      if (w.away > 25) {
        jobs.end(sys, 'left');
        return;
      }
    } else w.away = 0;
    if (w.taskN === 0) {
      nextTask(sys);
      return;
    }
    if (w.gap > 0) {
      w.gap -= dt;
      run.setObjective(w.def.name + ': 次の依頼を待っています…', (w.streak > 1 ? 'コンボ ×' + (1 + Math.min(10, w.streak - 1) * 0.1).toFixed(1) + ' ・ ' : '') + '稼ぎ ' + yen(w.earned));
      if (w.gap <= 0) {
        w.gap = 0;
        nextTask(sys);
      }
      return;
    }
    if (!run.step) return;
    const why = run.tick(dt);
    if (why && sys.work === w) taskFail(sys, why);
  },

  /** rescan the depot markers on the next frame (the player teleported) */
  rescan() {
    depotScan = 0;
  },

  /** per-frame (missions.update → world) */
  frame(sys, dt) {
    if (chipT > 0) {
      chipT -= chipWait ? dt * 0.25 : dt; // waiting for room: the offer lasts longer, not forever
      if (chipT <= 0 || sys.run || !G.player || !G.player.vehicle) hideChip();
      else {
        // controls change with the vehicle context (heli slider …) and the HUD's bottom stack
        // moves (a subtitle lifts the radio popup): keep the chip in a free slot — at once when
        // the HUD re-measured its layout (stage.rev), else twice a second
        chipPlaceT -= dt;
        const st = G.hud && G.hud.stage;
        const rev = st ? st.rev | 0 : 0;
        if (chipPlaceT <= 0 || rev !== chipRev) {
          chipPlaceT = 0.5;
          placeChip();
          chipRev = G.hud && G.hud.stage ? G.hud.stage.rev | 0 : 0;
        }
      }
    }
    depotScan -= dt;
    if (depotScan <= 0) {
      depotScan = 1;
      safe(() => scanDepots(sys), 'depots');
    }
  },

  /** spawn the job vehicle next to the player (phone: 車両を呼ぶ) → vehicle | null */
  callVehicle(id) {
    const def = byId[id];
    if (!def || !G.vehicles) return null;
    const sp = vehicleSpot(def, here());
    if (!sp) return null;
    return safe(() => G.vehicles.spawn(def.vehicles[0], { pos: { x: sp.x, y: Number.isFinite(sp.y) ? sp.y + 0.3 : undefined, z: sp.z }, yaw: sp.yaw || 0 }), 'callVehicle');
  },

  /** nearest depot / start place of a job from the player → {x, z, name} | null */
  depotOf(id) {
    const def = byId[id];
    const P = here();
    if (!def) return null;
    if (def.depot === 'port') {
      const s = G.world && G.world.sites && G.world.sites.port;
      return s ? { x: s.x, z: s.z, name: '港' } : null;
    }
    if (!def.depot) return null;
    const p = poiNear(def.depot, P.x, P.z);
    return p ? { x: p.x, z: p.z, name: p.name } : null;
  },

  save() {
    const out = {};
    for (const k of Object.keys(stats)) out[k] = Object.assign({}, stats[k]);
    return { stats: out };
  },
  load(d) {
    stats = {};
    if (d && d.stats && typeof d.stats === 'object') {
      for (const k of Object.keys(d.stats)) {
        const s = d.stats[k];
        if (byId[k] && s) stats[k] = { tasks: s.tasks | 0, shifts: s.shifts | 0, best: s.best | 0, earned: Number(s.earned) || 0 };
      }
    }
  },
  reset() {
    stats = {};
    hideChip();
    clearDepots();
  },
};

export default jobs;
