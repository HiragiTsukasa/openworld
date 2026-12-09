// MUGEN CITY — side activities (G.activities, ARCHITECTURE §16) — module `missions`, stage 2.
//
// Registry of repeatable activities with one running at a time (a `Session` owns everything it
// spawns), records / medals (saved), world start points (glowing start markers + interaction
// near their place, medal pins on the full map), the アクティビティ phone app and debug helpers.
// Content lives in parts:
//   act_race.js    street races (circuit / sprint / off-road / expressway / touge) with AI
//                  racers, boat races, air races and flight school through rings, time trials,
//                  countdown, positions, bets, prizes and the ghost of the best run
//   act_stunt.js   stunt jumps at stunt_jump POIs (slow-mo camera, scoring) + free-form stunt
//                  combos anywhere (air, flips, spins, near misses, drifts, wheelies)
//   act_collect.js 100 招き猫 at collectible POIs (glow + chime, rewards, map hints)
//   act_minis.js   rampages, base jumps, bounty hunting, hitchhikers, treasure diving, photo safari
//   act_fish.js    fishing (cast, bite, reel tension; species by region / time / weather; records)
//   act_club.js    dance battle (rhythm) and arm wrestling in bars at night
//
// API (stub-compatible):
//   register(def), get(id), list, active (def | null), elapsed, session, start(id, opts) → bool,
//   stop(result) → bool. def: {id, name, cat, type, icon, color, desc, spot: {x, y, z, yaw, radius,
//   label}, start(session, opts), update(session, dt) → result | undefined, end(session, result),
//   bot(session)} — legacy {onStart(a), onUpdate(a, dt), onStop(a, result)} still work.
//   record(id) → {best, medal, count, wins, ...} | null, setRecord(id, value, medal, {lower}) →
//   {improved, medal}, finish(result) (from inside an activity), bot() (debug: performs the current
//   activity step), state(), parts (race, stunts, collect, minis, fish, club).
// Events: `activity:start {activity, session}`, `activity:stop {activity, result}`,
//   `activity:record {id, value, medal}`.
// Save key `activities`: {v: 1, rec, parts: {name: data}}.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { Session, safe, d2, sfx, toast, MEDAL, MEDAL_COL, fmtMs, yen, spend } from './act_util.js';
import { hideAll, tickHud, raceHud, comboHud, panel as actPanel, countdown as actCountdown, splash as actSplash, resultCard as actCard } from './act_hud.js';
import { race } from './act_race.js';
import { stunts } from './act_stunt.js';
import { collect } from './act_collect.js';
import { minis } from './act_minis.js';
import { fish } from './act_fish.js';
import { club } from './act_club.js';

const defs = new Map();
const list = [];
const records = {}; // id → {best, medal, count, wins, last}
const PARTS = [race, stunts, collect, minis, fish, club];
const CATS = [
  { id: 'race', label: 'レース', icon: 'checkered' },
  { id: 'stunt', label: 'スタント', icon: 'ramp' },
  { id: 'collect', label: '収集', icon: 'cat' },
  { id: 'mini', label: 'ミニゲーム', icon: 'star' },
  { id: 'rec', label: '記録', icon: 'trophy' },
];

function call(a, fn, x, y) {
  if (typeof a[fn] !== 'function') return undefined;
  try {
    return a[fn](x, y);
  } catch (err) {
    reportError(err, 'activities', fn + ':' + a.id);
    return undefined;
  }
}

function busy() {
  const M = G.missions;
  return !!(M && (M.active || M.work || M.run));
}

// ---- start markers near the player ---------------------------------------------------------------------
const shown = new Map(); // def id → {ent, marker}
let scanT = 0;

function spotEntity(sys, def) {
  const sp = def.spot;
  const ent = {
    type: 'marker',
    name: def.name,
    pos: new THREE.Vector3(sp.x, sp.y, sp.z),
    radius: sp.radius || 6,
    alive: true,
    dynamic: false,
    activity: def,
    getInteractions() {
      if (sys.active || busy()) return [];
      const why = def.canStart ? safe(() => def.canStart(), 'canStart') : null;
      return [{ id: 'act_' + def.id, label: sp.label || def.name + 'に挑戦', icon: def.icon || 'flag', priority: 6, enabled: !why, range: (sp.radius || 6) + 4, action: () => sys.offer(def.id) }];
    },
  };
  if (G.entities && G.entities.add) safe(() => G.entities.add(ent), 'spotAdd');
  let mid = null;
  if (G.ui && G.ui.marker) {
    const rec = records[def.id];
    mid = safe(() => G.ui.marker.add({ id: 'actspot_' + def.id, pos: { x: sp.x, y: sp.y + 0.2, z: sp.z }, icon: def.icon || 'flag', color: rec && rec.medal ? MEDAL_COL[rec.medal] : def.color || '#FF3D71', label: def.name, beam: true, ring: true, radius: sp.radius || 5, maxDist: 160, distance: true, edge: false }), 'spotMarker');
  }
  return { ent, mid };
}

function hideSpot(id) {
  const s = shown.get(id);
  if (!s) return;
  shown.delete(id);
  s.ent.alive = false;
  if (G.entities && G.entities.remove) safe(() => G.entities.remove(s.ent), 'spotRemove');
  if (s.mid && G.ui && G.ui.marker) safe(() => G.ui.marker.remove(s.mid), 'spotUnmark');
}

function scanSpots(sys) {
  const P = G.player;
  if (!P || !P.pos) return;
  const hideAllSpots = !!sys.active || busy() || !sys.spots;
  for (const def of list) {
    if (!def.spot || def.hidden) continue;
    const near = !hideAllSpots && d2(P.pos, def.spot) < (def.spot.show || 150);
    if (near && !shown.has(def.id)) {
      if (def.available && !safe(() => def.available(), 'available')) continue;
      shown.set(def.id, spotEntity(sys, def));
    } else if (!near && shown.has(def.id)) hideSpot(def.id);
  }
}

// ---- medal pins on the full map --------------------------------------------------------------------------
const pins = new Set();
function refreshPins() {
  const M = G.ui && G.ui.minimap;
  if (!M || !M.addBlip) return;
  for (const def of list) {
    const rec = records[def.id];
    if (!def.spot || !rec || !rec.medal) continue;
    const id = 'actmedal_' + def.id;
    safe(() => M.addBlip({ id, pos: { x: def.spot.x, y: 0, z: def.spot.z }, icon: 'medal', color: MEDAL_COL[rec.medal], label: def.name + '(' + MEDAL[rec.medal] + ')', mapOnly: true, scale: 0.8 }), 'pin');
    pins.add(id);
  }
}

// ---- phone app ---------------------------------------------------------------------------------------------
function itemFor(def) {
  const rec = records[def.id];
  const m = rec ? rec.medal || 0 : 0;
  return {
    id: def.id,
    act: def,
    icon: m ? 'medal' : def.icon || 'flag',
    iconColor: m ? MEDAL_COL[m] : def.color || '#FF3D71',
    label: def.name,
    sub: (def.typeLabel ? def.typeLabel + ' ・ ' : '') + (rec && Number.isFinite(rec.best) ? (def.lower === false ? 'ベスト ' + Math.round(rec.best) + (def.unit || '') : 'ベスト ' + fmtMs(rec.best)) : '未挑戦'),
    badge: m ? MEDAL[m] : undefined,
  };
}

function detailFor(sys, def) {
  const rec = records[def.id];
  const stats = [];
  if (def.typeLabel) stats.push({ label: '種目', value: def.typeLabel });
  if (def.lengthM) stats.push({ label: '距離', value: def.lengthM >= 1000 ? (def.lengthM / 1000).toFixed(1) + ' km' : Math.round(def.lengthM) + ' m' });
  if (rec && Number.isFinite(rec.best)) stats.push({ label: 'ベスト', value: def.lower === false ? Math.round(rec.best) + (def.unit || '') : fmtMs(rec.best) });
  if (rec && rec.medal) stats.push({ label: 'メダル', value: MEDAL[rec.medal] });
  if (def.medals) stats.push({ label: 'ゴールド', value: def.lower === false ? def.medals[0] + (def.unit || '') + ' 以上' : fmtMs(def.medals[0]) + ' 以内' });
  if (rec && rec.count) stats.push({ label: '挑戦回数', value: rec.count + ' 回' });
  const actions = [];
  if (def.spot) {
    actions.push({ label: '地図で見る', icon: 'route', style: 'primary', action: () => {
      if (G.ui && G.ui.minimap) G.ui.minimap.setWaypoint(def.spot.x, def.spot.z);
      if (G.phone) G.phone.close();
    } });
    if (!sys.active && !busy()) {
      const fee = 800;
      actions.push({ label: 'スタート地点へ移動(' + yen(fee) + ')', icon: 'nav', style: 'glass', action: () => {
        if (G.police && G.police.level > 0) return toast('手配中は移動できない', 'bad', 'warning');
        if (!spend(fee, 'activity_travel')) return toast('お金が足りない', 'bad', 'yen');
        if (G.phone) G.phone.close();
        setTimeout(() => sys.travelTo(def), 300);
      } });
    }
  }
  return { icon: def.icon || 'flag', color: def.color || '#FF3D71', title: def.name, sub: def.typeLabel || '', chips: [rec && rec.medal ? MEDAL[rec.medal] + 'メダル' : '未獲得'], text: def.desc || '', stats, actions };
}

function registerApp(sys) {
  const P = G.phone;
  if (!P || !P.createApp) return;
  safe(() => P.createApp({
    id: 'activities',
    name: 'アクティビティ',
    icon: 'trophy',
    color: '#2DE2E6',
    order: 16,
    type: 'tabs',
    empty: 'まだありません',
    header(c) {
      if (!G.ui || !G.ui.c || !G.ui.c.card) return;
      const node = G.ui.c.card({ icon: 'trophy', title: 'メダル ' + sys.medalCount() + ' ・ 招き猫 ' + collect.found.size + '/' + collect.total(), sub: sys.active ? '挑戦中: ' + sys.active.name : 'レース・スタント・釣り・収集…島じゅうに遊びがある', color: '#2DE2E6' });
      if (node) {
        node.style.marginBottom = '10px';
        c.appendChild(node);
      }
    },
    tabs: () => CATS.map((c) => ({ id: c.id, label: c.label, icon: c.icon, items: () => sys.appItems(c.id) })),
    detail(it) {
      if (it.act) return detailFor(sys, it.act);
      if (it.detail) return it.detail();
      return null;
    },
    onSelect(it) {
      if (it.action) it.action();
    },
  }), 'activitiesApp');
}

// ---- system ----------------------------------------------------------------------------------------------------
export const activities = registerSystem({
  name: 'activities',
  order: 86,

  list,
  /** the running activity definition or null */
  active: null,
  /** the running Session or null */
  session: null,
  /** seconds since the active activity started */
  elapsed: 0,
  parts: { race, stunts, collect, minis, fish, club },
  /** activity HUD widgets (act_hud.js), docked in the HUD layout model: {race, combo, panel, countdown, splash, card} */
  widgets: { race: raceHud, combo: comboHud, panel: actPanel, countdown: actCountdown, splash: actSplash, card: actCard },
  /** results screens (tests may switch them off) */
  results: true,
  /** world start points (glowing markers + interaction); off in test mode until a test sets it */
  spots: true,

  register(def) {
    if (!def || !def.id) return;
    const old = defs.get(def.id);
    if (old) list.splice(list.indexOf(old), 1);
    defs.set(def.id, def);
    list.push(def);
  },

  get(id) {
    return defs.get(id) || null;
  },

  record(id) {
    return records[id] || null;
  },

  /** setRecord(id, value, medal, {lower = true}) → {improved, medal (best), first} */
  setRecord(id, value, medal, opts) {
    const lower = !(opts && opts.lower === false);
    const r = records[id] || (records[id] = { best: null, medal: 0, count: 0, wins: 0 });
    const first = !r.medal && medal > 0;
    let improved = false;
    if (Number.isFinite(value) && (!Number.isFinite(r.best) || (lower ? value < r.best : value > r.best))) {
      r.best = value;
      improved = true;
    }
    if (medal > r.medal) r.medal = medal;
    if (opts && opts.win) r.wins++;
    G.events.emit('activity:record', { id, value, medal: r.medal, improved });
    refreshPins();
    const s = shown.get(id);
    if (s) {
      hideSpot(id);
      scanT = 0;
    }
    return { improved, medal: r.medal, first };
  },

  medalCount() {
    let n = 0;
    for (const k in records) if (records[k].medal) n++;
    return n;
  },

  /** offer(id) → Promise<bool>: confirmation dialog (activity-specific options), then start */
  offer(id, opts) {
    const def = defs.get(id);
    if (!def || this.active || busy()) return Promise.resolve(false);
    if (typeof def.offer === 'function') return Promise.resolve(safe(() => def.offer(this, opts), 'offer')).then((o) => (o ? this.start(id, o === true ? opts : o) : false));
    return Promise.resolve(this.start(id, opts));
  },

  /**
   * start(id, opts) → true when started (false: unknown id, or a mission / activity is running).
   * (The core's lifecycle `start()` call has no id: it is a no-op here; content boots on
   * `game:ready`.)
   */
  start(id, opts) {
    const a = defs.get(id);
    if (!a || this.active || busy()) return false;
    if (a.canStart && !(opts && opts.force)) {
      const why = safe(() => a.canStart(opts), 'canStart');
      if (why) {
        toast(why, 'bad', 'warning');
        return false;
      }
    }
    const s = new Session(a, opts);
    this.active = a;
    this.session = s;
    this.elapsed = 0;
    for (const [k] of shown) hideSpot(k);
    if (typeof a.start === 'function') {
      try {
        const ok = a.start(s, opts || {});
        if (ok === false) {
          s.cleanup();
          this.active = null;
          this.session = null;
          return false;
        }
      } catch (err) {
        reportError(err, 'activities', 'start:' + id);
        s.cleanup();
        hideAll();
        this.active = null;
        this.session = null;
        return false;
      }
    } else {
      if (G.ui && a.name) G.ui.banner(a.name, a.description || a.desc || '', { style: 'activity', kicker: a.typeLabel || 'アクティビティ', duration: 3 });
      call(a, 'onStart', a);
    }
    const r = records[id] || (records[id] = { best: null, medal: 0, count: 0, wins: 0 });
    r.count++;
    G.events.emit('activity:start', { activity: a, session: s });
    return true;
  },

  /** stop(result?) → true when an activity was running. */
  stop(result) {
    const a = this.active;
    if (!a) return false;
    const s = this.session;
    this.active = null;
    this.session = null;
    const res = result === undefined ? null : result;
    if (s) {
      s.done = true;
      s.result = res;
      if (typeof a.end === 'function') {
        try {
          a.end(s, res);
        } catch (err) {
          reportError(err, 'activities', 'end:' + a.id);
        }
      }
      s.cleanup();
    }
    call(a, 'onStop', a, res);
    hideAll();
    scanT = 0.5;
    G.events.emit('activity:stop', { activity: a, result: res });
    return true;
  },

  /** finish(result) — called by content when the running activity is over */
  finish(result) {
    return this.stop(result || {});
  },

  /** travelTo(def) — fade + teleport to the start of an activity */
  travelTo(def) {
    const sp = def && def.spot;
    if (!sp || !G.player) return;
    const go = () => {
      const P = G.player;
      if (P.vehicle && sp.vehicleOk !== false) {
        const v = P.vehicle;
        if (G.chunks && G.chunks.ensureLoadedAround) safe(() => G.chunks.ensureLoadedAround(sp.x, sp.z), 'ensure');
        if (v.setTransform) v.setTransform(sp.x - Math.sin(sp.yaw || 0) * 8, sp.y + 0.6, sp.z - Math.cos(sp.yaw || 0) * 8, sp.yaw || 0);
      } else if (G.debug && G.debug.teleport) G.debug.teleport(sp.x - Math.sin(sp.yaw || 0) * 4, sp.z - Math.cos(sp.yaw || 0) * 4);
      else P.teleport(sp.x, NaN, sp.z, sp.yaw || 0);
    };
    if (G.ui && G.ui.fade) Promise.resolve(G.ui.fade(true, 0.35)).then(() => {
      safe(go, 'travel');
      G.ui.fade(false, 0.45);
    });
    else go();
  },

  appItems(cat) {
    const out = [];
    const add = (p, fn) => {
      if (!p || typeof p[fn] !== 'function') return;
      const items = safe(() => p[fn](this), fn + ':' + p.name);
      if (Array.isArray(items)) for (const it of items) out.push(it);
    };
    if (cat === 'rec') return this.recordItems();
    if (cat === 'collect') {
      add(collect, 'appItems');
      add(minis, 'collectItems');
      return out;
    }
    if (cat === 'stunt') add(stunts, 'appItems');
    if (cat === 'mini') {
      add(fish, 'appItems');
      add(club, 'appItems');
      add(minis, 'appItems');
    }
    for (const def of list) if (def.cat === cat && !def.hidden && !def.appHidden) out.push(itemFor(def));
    return out;
  },

  recordItems() {
    const out = [];
    out.push({ id: 'r_medals', icon: 'medal', iconColor: '#FFD23F', label: '獲得メダル', value: this.medalCount() + ' 個' });
    for (const p of PARTS) if (p.recordItems) for (const it of safe(() => p.recordItems(this), 'recordItems') || []) out.push(it);
    return out;
  },

  /** bot() — debug: performs the current activity step (tests / bots) */
  bot() {
    const s = this.session;
    if (!s || !this.active || typeof this.active.bot !== 'function') return false;
    safe(() => this.active.bot(s), 'bot');
    return true;
  },

  state() {
    const s = this.session;
    return { active: this.active ? this.active.id : null, t: s ? s.t : 0, data: s && s.data && s.data.state ? s.data.state() : null, shown: shown.size, defs: list.length, medals: this.medalCount(), stunts: stunts.state(), collect: { found: collect.found.size, total: collect.total() } };
  },

  init() {
    if (G.flags && G.flags.test) this.spots = false;
    for (const p of PARTS) if (p.init) safe(() => p.init(this), 'init:' + p.name);
    G.events.on('player:died', () => this.stop({ failed: true, reason: 'ダウンした' }));
    G.events.on('player:busted', () => this.stop({ failed: true, reason: '逮捕された' }));
    G.events.on('game:new', () => {
      this.stop({ failed: true, quiet: true });
      this.reset();
    });
    G.events.on('mission:start', () => this.stop({ failed: true, quiet: true }));
    G.events.on('debug:resetState', () => {
      this.stop({ failed: true, quiet: true });
      this.reset();
    });
    if (G.save && G.save.register) {
      G.save.register('activities', {
        save: () => {
          const parts = {};
          for (const p of PARTS) if (p.save) parts[p.name] = safe(() => p.save(), 'save:' + p.name);
          return { v: 1, rec: JSON.parse(JSON.stringify(records)), parts };
        },
        load: (d) => {
          this.reset();
          if (!d || typeof d !== 'object') return;
          if (d.rec && typeof d.rec === 'object') {
            for (const k in d.rec) {
              const r = d.rec[k];
              if (!r || typeof r !== 'object') continue;
              records[k] = { best: Number.isFinite(r.best) ? r.best : null, medal: Math.max(0, Math.min(3, r.medal | 0)), count: r.count | 0, wins: r.wins | 0 };
            }
          }
          const parts = d.parts || {};
          for (const p of PARTS) if (p.load && parts[p.name] !== undefined) safe(() => p.load(parts[p.name]), 'load:' + p.name);
          refreshPins();
        },
      });
    }
    this.registerDebug();
  },

  reset() {
    for (const k in records) delete records[k];
    const M = G.ui && G.ui.minimap;
    for (const id of pins) if (M && M.removeBlip) safe(() => M.removeBlip(id), 'unpin');
    pins.clear();
    for (const p of PARTS) if (p.reset) safe(() => p.reset(), 'reset:' + p.name);
  },

  fixedUpdate(dt) {
    const a = this.active;
    if (!a) return;
    this.elapsed += dt;
    const s = this.session;
    if (s) s.t += dt;
    if (typeof a.update === 'function' && s) {
      let r;
      try {
        r = a.update(s, dt);
      } catch (err) {
        reportError(err, 'activities', 'update:' + a.id);
        this.stop({ failed: true, reason: 'エラー' });
        return;
      }
      if (r !== undefined && r !== null && this.session === s) this.stop(r);
    } else call(a, 'onUpdate', a, dt);
  },

  update(dt) {
    const rdt = Math.min(0.1, (G.time && G.time.realDt) || dt);
    tickHud(rdt);
    for (const p of PARTS) if (p.tick) {
      try {
        p.tick(this, dt, rdt);
      } catch (err) {
        reportError(err, 'activities', 'tick:' + p.name);
      }
    }
    scanT -= dt;
    if (scanT <= 0) {
      scanT = 0.5;
      safe(() => scanSpots(this), 'scanSpots');
    }
  },

  registerDebug() {
    const D = G.debug;
    if (!D || !D.register) return;
    D.register('actStart', (id, opts) => this.start(id, Object.assign({ force: true }, opts || {})));
    D.register('actStop', (r) => this.stop(r || { failed: true, quiet: true }));
    D.register('actBot', () => this.bot());
    D.register('actState', () => this.state());
    D.register('actList', (cat) => list.filter((d) => !cat || d.cat === cat).map((d) => d.id));
  },
});

// the core calls system.start() once after init + save load: register content + the phone app then
const sysStart = () => {
  for (const p of PARTS) if (p.start) safe(() => p.start(activities), 'start:' + p.name);
  registerApp(activities);
  refreshPins();
};
G.events.on('game:ready', sysStart);

export default activities;
