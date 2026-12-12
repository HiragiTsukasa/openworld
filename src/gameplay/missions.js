// MUGEN CITY — missions (G.missions, ARCHITECTURE §16) — module `missions`, stage 1.
//
// Declarative missions: a definition lists `steps`, each an objective type (mis_obj.js: goto,
// enter / steal, deliver, board, pickup, follow, chase, kill, destroy, survive, escort,
// losecops, wanted, photo, race, rings, hold, choice, phone, map, look, shop, save,
// extinguish, tow, suspect, wait, talk, custom) with dialog, chatter, time limits, fail guards,
// stealth, optional steps, checkpoints and bot hooks. A `Run` (mis_core.js) owns everything the
// mission spawns and cleans it up. The system adds: availability (story order), mission givers
// in the world + phone contacts + the ミッション phone app (mis_world.js), repeatable jobs
// (mis_jobs.js), medals / best times / replays, results screens with rewards and retry from the
// last checkpoint, ambient control (police / traffic / NPC density), save / load.
//
//   G.missions.register(def), get(id), list, story (ordered story defs), completed (Set),
//   isCompleted(id), isAvailable(id), available() → defs, start(id, {replay, checkpoint, force,
//   teleport}) → bool, complete(), fail(reason), abort(), askAbort() (confirm → abort: pause row
//   「ミッションを中断」 + ミッション app), retry(fromCheckpoint = true) → bool (run totals carried),
//   active (def | null), run (Run | null), elapsed, setObjective(text), best(id) → {medal, time},
//   flags (story variables, e.g. ending), offer(id) (giver dialog), objectives (OBJ table),
//   jobs (G.missions.jobs: see mis_jobs.js), bot() (debug: performs the current step)
// Legacy defs (no `steps`): {id, name, description, reward (¥), objective, timeLimit, onStart(m),
//   onUpdate(m, dt), onComplete(m), onFail(m, reason), failOnDeath} keep working.
// Events: `mission:start` / `mission:complete` {mission, medal, time, replay} / `mission:fail`
//   {mission, reason}, `mission:step {mission, index, step}`, `mission:available {mission}`.

import { G, registerSystem, reportError } from '../core/game.js';
import { Run } from './mis_core.js';
import { OBJ } from './mis_obj.js';
import { safe, fmtTime, yen, round100, giverPoi, poiFront, botMove, playerRef, d2 } from './mis_util.js';
import { CHARS, ROLE_CHAR } from './content/mis_chars.js';
import { STORY } from './content/story.js';
import { initWorld, tickWorld, refreshWorld, registerApp, giverState } from './mis_world.js';
import { jobs } from './mis_jobs.js';
import { VEHICLE_DEFS } from '../entities/vehicles/defs.js';

const defs = new Map();
const list = [];
const story = [];
const completed = new Set();
const bestRec = {}; // id → {medal 1..3, time}
const MEDALS = ['', 'ブロンズ', 'シルバー', 'ゴールド'];
const MEDAL_RANK = ['', '銅', '銀', '金'];

let ambientSaved = null;
let pendingResult = null;
let lastFail = null;

function medalFor(def, run) {
  const m = def.medals || {};
  const time = run.elapsed;
  const grades = [];
  const par = m.time || (def.par > 0 ? [def.par, def.par * 1.6] : null);
  if (par) grades.push(time <= par[0] ? 3 : time <= par[1] ? 2 : 1);
  if (m.damage) grades.push(run.metrics.damage <= m.damage[0] ? 3 : run.metrics.damage <= m.damage[1] ? 2 : 1);
  if (m.accuracy && run.metrics.shots >= 5) {
    const acc = run.metrics.hits / Math.max(1, run.metrics.shots);
    grades.push(acc >= m.accuracy[0] ? 3 : acc >= m.accuracy[1] ? 2 : 1);
  }
  if (!grades.length) return 3;
  return Math.max(1, Math.min(...grades));
}

function setAmbient(def) {
  const a = def.ambient || {};
  const P = G.police;
  ambientSaved = { traffic: G.traffic ? G.traffic.density : undefined, npcs: G.npcs ? G.npcs.density : undefined, ignore: !!a.ignorePolice, locked: false };
  if (P) {
    if (!a.keepWanted) safe(() => P.clear(), 'policeClear');
    if (a.ignorePolice && P.setIgnorePlayer) safe(() => P.setIgnorePlayer(true), 'policeIgnore');
  }
  if (Number.isFinite(a.traffic) && G.traffic && G.traffic.setDensity) safe(() => G.traffic.setDensity(a.traffic), 'trafficDensity');
  if (Number.isFinite(a.npcs) && G.npcs && G.npcs.setDensity) safe(() => G.npcs.setDensity(a.npcs), 'npcDensity');
  if (G.economy && G.economy.jobs && G.economy.jobs.active && G.economy.jobs.cancel) safe(() => G.economy.jobs.cancel(), 'gigCancel');
}

function restoreAmbient() {
  const s = ambientSaved;
  ambientSaved = null;
  if (!s) return;
  const P = G.police;
  if (P) {
    if (s.ignore && P.setIgnorePlayer) safe(() => P.setIgnorePlayer(false), 'policeUnignore');
    if (P.setLocked) safe(() => P.setLocked(null), 'policeUnlock');
  }
  if (Number.isFinite(s.traffic) && G.traffic && G.traffic.setDensity) safe(() => G.traffic.setDensity(s.traffic), 'trafficRestore');
  if (Number.isFinite(s.npcs) && G.npcs && G.npcs.setDensity) safe(() => G.npcs.setDensity(s.npcs), 'npcRestore');
}

/** grant the reward unlocks of a story mission; returns result-screen reward rows */
function grantUnlocks(def, replay) {
  const rows = [];
  const u = def.reward && def.reward.unlock;
  if (!u || replay) return rows;
  if (Array.isArray(u.gadgets) && G.gadgets && G.gadgets.unlock) {
    for (const g of u.gadgets) {
      if (safe(() => G.gadgets.unlock(g, { silent: true }), 'unlockGadget')) {
        const gd = G.gadgets.get ? G.gadgets.get(g) : null;
        rows.push({ label: 'ガジェット: ' + (gd ? gd.name : g), icon: 'gadget' });
      }
    }
  }
  if (Array.isArray(u.vehicles)) {
    const P = G.economy && G.economy.properties;
    for (const v of u.vehicles) {
      const rec = P && P.addVehicle ? safe(() => P.addVehicle({ id: v.id, color: v.color }), 'addVehicle') : null;
      const vd = VEHICLE_DEFS[v.id] || null;
      rows.push({ label: '車両: ' + (v.name || (vd && vd.name) || v.id) + (rec ? '(ガレージ)' : ''), icon: 'car' });
    }
  }
  if (Array.isArray(u.weapons) && G.inventory) {
    for (const w of u.weapons) {
      safe(() => G.inventory.give(w[0], w[1] || 1), 'giveWeapon');
      rows.push({ label: '武器: ' + (w[2] || w[0]), icon: 'weapon' });
    }
  }
  if (Array.isArray(u.items) && G.inventory) {
    for (const it of u.items) {
      safe(() => G.inventory.give(it[0], it[1] || 1), 'giveItem');
      rows.push({ label: (it[2] || it[0]) + ' ×' + (it[1] || 1), icon: 'gift' });
    }
  }
  if (u.property) {
    const P = G.economy && G.economy.properties;
    if (P && Array.isArray(P.list) && (P.grant || P.buy)) {
      const cands = P.list.filter((p) => p.kind === (u.property.kind || 'safehouse') && !p.owned && p.price > 0);
      cands.sort((a, b) => (u.property.best ? b.price - a.price : a.price - b.price));
      const p = cands[u.property.best ? Math.min(cands.length - 1, 2) : 0];
      if (p) {
        let r = null;
        if (typeof P.grant === 'function') r = safe(() => P.grant(p.id, { source: 'mission', quiet: true }), 'grantProperty');
        else {
          // older economy without grant(): credit the deed's value and buy it at once
          G.economy.add(p.price, 'mission:property');
          r = safe(() => P.buy(p.id), 'grantProperty');
          if (!(r && r.ok)) G.economy.spend(p.price, 'mission:property');
        }
        if (r && r.ok) rows.push({ label: '物件: ' + p.name, icon: 'home' });
      }
    }
  }
  if (Array.isArray(u.text)) for (const t of u.text) rows.push({ label: t, icon: 'star' });
  return rows;
}

function rewardMoney(def, replay) {
  const r = def.reward;
  if (typeof r === 'number') return replay ? 0 : r;
  if (!r) return 0;
  let money = r.money || 0;
  if (!money && r.minutes > 0 && G.economy && G.economy.jobs && G.economy.jobs.rewardFor) money = G.economy.jobs.rewardFor(r.minutes, { risk: r.risk || 0, rank: false });
  if (replay) money = round100(money * 0.3);
  return money;
}

export const missions = registerSystem({
  name: 'missions',
  order: 84,

  list,
  story,
  completed,
  objectives: OBJ,
  CHARS,
  ROLE_CHAR,
  /** story variables (ending, choices …), saved */
  flags: {},
  /** the running mission definition (story / side / legacy) or null; jobs use `work` */
  active: null,
  /** the running Run (mission or job shift) */
  run: null,
  /** the running job shift state (mis_jobs.js) or null */
  work: null,
  /** repeatable jobs: list, get(id), stats(id), forVehicle(defId), callVehicle(id), depotOf(id) */
  jobs,
  /** UI: true while a mission dialog is up (runs wait) */
  _dialogOpen: false,
  /** results screens on (tests may turn it off) */
  results: true,

  get elapsed() {
    return this.run ? this.run.elapsed : 0;
  },

  /** register(def) — adds / replaces a definition (needs `id`). Story defs (`chapter`) are ordered. */
  register(def) {
    if (!def || !def.id) return;
    const old = defs.get(def.id);
    if (old) {
      list.splice(list.indexOf(old), 1);
      const si = story.indexOf(old);
      if (si >= 0) story.splice(si, 1);
    }
    defs.set(def.id, def);
    list.push(def);
    if (def.chapter > 0) {
      story.push(def);
      story.sort((a, b) => a.chapter - b.chapter);
    }
  },

  get(id) {
    return defs.get(id) || null;
  },

  isCompleted(id) {
    return completed.has(id);
  },

  /** isAvailable(id) → requirements met, not completed, nothing running */
  isAvailable(id) {
    const d = defs.get(id);
    if (!d || completed.has(id)) return false;
    if (Array.isArray(d.requires)) for (const r of d.requires) if (!completed.has(r)) return false;
    return true;
  },

  /** available() → story / side defs that can be started now */
  available() {
    return list.filter((d) => Array.isArray(d.steps) && d.kind !== 'job' && this.isAvailable(d.id));
  },

  best(id) {
    return bestRec[id] || null;
  },

  medalName(m) {
    return MEDALS[m] || '';
  },

  /** setObjective(text | null) — objective line of the active mission (legacy API) */
  setObjective(text) {
    if (this.run) this.run.setObjective(text || '', '');
    else if (G.ui) G.ui.objective(text || null);
  },

  /**
   * start(id, {replay, checkpoint, force, teleport, botChoice}) → true when the mission started.
   * Refused while another mission / job runs, for unknown ids, and (story) when not available
   * unless `replay` / `force`.
   */
  start(id, opts) {
    const def = defs.get(id);
    const o = opts || {};
    if (!def || this.run || this.active) return false;
    const steps = Array.isArray(def.steps);
    if (steps && !o.force && !o.replay && Number.isInteger(o.checkpoint) === false && !this.isAvailable(id)) return false;
    if (o.replay && steps && !completed.has(id) && !o.force) return false;
    const run = new Run(def, this, { replay: !!o.replay, botChoice: o.botChoice, vars: o.vars });
    this.run = run;
    this.active = def;
    pendingResult = null;
    if (steps) {
      setAmbient(def);
      if (Number.isFinite(def.hour) && G.time) {
        const h = G.time.hour;
        const dh = Math.abs(((h - def.hour + 36) % 24) - 12);
        if (12 - dh > 1.5) {
          G.time.setHour(def.hour);
          if (G.ui) G.ui.notify(String(Math.floor(def.hour)).padStart(2, '0') + ':00 — 時間が過ぎた', { icon: 'clock', type: 'info', duration: 2.5 });
        }
      }
      if (def.weather && G.debug && G.debug.setWeather) safe(() => G.debug.setWeather(def.weather), 'weather');
      if (o.teleport || o.replay) {
        const sp = safe(def.startAt, 'startAt', run) || (def.giver ? poiFront(giverPoi(def.giver), 4) : null);
        if (sp && d2(sp, playerRef() || sp) > 60) {
          const P = G.player;
          if (P && P.vehicle) safe(() => P.exitVehicle({ instant: true }), 'startExit');
          if (P) safe(() => P.teleport(sp.x, NaN, sp.z, sp.yaw || 0), 'startTeleport');
        }
      }
    }
    // the objective line waits for the title card (they share the centre of the screen)
    if (steps && G.ui && G.ui.banner) run.objHold = 3.3;
    if (G.ui) G.ui.banner(def.name || 'ミッション', def.subtitle || def.description || '', { style: 'mission', duration: 3.5, kicker: o.replay ? 'リプレイ' : def.chapter ? '第' + def.chapter + '話' : undefined });
    if (G.audio) G.audio.play('mission_start');
    if (!steps && def.objective && G.ui) G.ui.objective(def.objective);
    safe(def.onStart, 'onStart:' + def.id, def, run);
    G.events.emit('mission:start', { mission: def, replay: !!o.replay });
    if (steps) {
      if (Number.isInteger(o.checkpoint) && o.checkpoint > 0 && o.cpSnap) {
        run.cpSnap = o.cpSnap;
        run.checkpoint = o.checkpoint;
        if (o.cpSnap.vars) Object.assign(run.vars, o.cpSnap.vars);
        // run totals: time / damage / shots … keep adding up over checkpoint retries
        const c = o.carry;
        if (c && typeof c === 'object') {
          if (Number.isFinite(c.elapsed) && c.elapsed > 0) run.elapsed = c.elapsed;
          if (c.metrics) for (const k of Object.keys(run.metrics)) if (Number.isFinite(c.metrics[k])) run.metrics[k] = c.metrics[k];
          run.retries = (Number(c.retries) || 0) + 1;
        }
      }
      run.begin(Number.isInteger(o.checkpoint) ? o.checkpoint : 0);
    }
    return true;
  },

  /** complete() → true when a mission was active. Pays the reward, records medal / best time. */
  complete() {
    const run = this.run;
    const def = this.active;
    if (!run || !def) return false;
    run.ended = true;
    this.run = null;
    this.active = null;
    const steps = Array.isArray(def.steps);
    const medal = steps ? medalFor(def, run) : 0;
    const time = run.elapsed;
    const first = !completed.has(def.id);
    completed.add(def.id);
    if (steps) {
      const b = bestRec[def.id] || { medal: 0, time: Infinity };
      bestRec[def.id] = { medal: Math.max(b.medal, medal), time: Math.min(b.time, time) };
    }
    let money = rewardMoney(def, run.replay || !first);
    const bonusRows = [];
    if (steps && Array.isArray(def.bonus)) {
      for (const bn of def.bonus) {
        const ok = !!safe(bn.check, 'bonus', run);
        bonusRows.push({ label: (ok ? '達成: ' : '未達成: ') + bn.text, value: ok ? '+' + yen(bn.money || 0) : '—' });
        if (ok) money += bn.money || 0;
      }
    }
    if (run.vars._stepBonus > 0) money += run.vars._stepBonus;
    if (money > 0 && G.economy) G.economy.add(money, 'mission');
    const unlockRows = steps ? grantUnlocks(def, run.replay || !first) : [];
    if (G.stats) {
      if (first || !steps) G.stats.inc('missionsCompleted', 1);
      if (steps && medal === 3) G.stats.inc('missionGold', 1);
    }
    run.cleanup();
    restoreAmbient();
    if (G.ui && G.ui.objective) G.ui.objective(null);
    if (!steps && G.ui) G.ui.banner('ミッション達成', def.name || '', { style: 'pass', duration: 4 });
    if (!steps && G.audio) G.audio.play('mission_pass');
    safe(def.onComplete, 'onComplete:' + def.id, def, run);
    G.events.emit('mission:complete', { mission: def, medal, time, replay: run.replay, money });
    if (steps) {
      for (const d of story) if (d !== def && this.isAvailable(d.id) && Array.isArray(d.requires) && d.requires.includes(def.id)) G.events.emit('mission:available', { mission: d });
      refreshWorld(this);
      if (G.save && G.save.now && !run.replay) safe(() => G.save.now(), 'autosave');
      if (this.results) this._showResult(def, run, { medal, time, money, unlockRows, bonusRows, first });
    }
    return true;
  },

  /** fail(reason) → true when a mission was active */
  fail(reason) {
    const run = this.run;
    const def = this.active;
    if (!run || !def) return false;
    run.ended = true;
    this.run = null;
    this.active = null;
    const why = reason || '';
    const steps = Array.isArray(def.steps);
    if (steps) lastFail = { id: def.id, checkpoint: run.checkpoint, cpSnap: run.cpSnap, replay: run.replay, botChoice: run.botChoice, totals: { elapsed: run.elapsed, metrics: Object.assign({}, run.metrics), retries: run.retries } };
    run.cleanup();
    restoreAmbient();
    if (G.ui && G.ui.objective) G.ui.objective(null);
    if (!steps && G.ui) G.ui.banner('ミッション失敗', why, { style: 'fail', duration: 4 });
    if (G.audio && !steps) G.audio.play('mission_fail');
    safe(def.onFail, 'onFail:' + def.id, def, why, run);
    G.events.emit('mission:fail', { mission: def, reason: why });
    if (steps && this.results) {
      const P = G.player;
      const show = () => this._showFail(def, why, lastFail);
      if (P && (P.state === 'dead' || P.state === 'busted')) pendingResult = { show, t: 8 };
      else show();
    }
    return true;
  },

  /** abort() — quits the running mission / job quietly (no fail screen) */
  abort() {
    if (this.work) return jobs.end(this, 'abort');
    if (!this.run) return false;
    const r = this.results;
    this.results = false;
    const ok = this.fail('中止した');
    this.results = r;
    return ok;
  },

  /** label of what abort() would end: '第2話「…」' / job name (pause row sub text) */
  abortName() {
    if (this.work) return (this.work.def.name || '仕事') + '(勤務中)';
    const d = this.active;
    if (!d) return '';
    return d.chapter ? '第' + d.chapter + '話「' + (d.name || '') + '」' : d.name || 'ミッション';
  },

  /**
   * askAbort() → Promise<bool>: danger confirm, then abort(). Used by the pause row
   * 「ミッションを中断」 and the ミッション phone app. The mission clock / guards wait while the
   * player decides; an open pause menu closes once the abort is confirmed.
   */
  askAbort() {
    if (!this.run && !this.work) return Promise.resolve(false);
    if (this._abortAsk) return this._abortAsk;
    const ui = G.ui;
    if (!ui || typeof ui.confirm !== 'function') return Promise.resolve(this.abort());
    const job = !!this.work;
    const run = this.run;
    const prevDlg = this._dialogOpen;
    this._dialogOpen = true;
    const opts = job
      ? { title: 'シフトを終える', text: (this.work.def.name || '仕事') + 'のシフトを終えます。ここまでの稼ぎはそのまま受け取れます。', ok: '終える', cancel: '続ける', danger: true, icon: 'stop' }
      : { title: 'ミッションを中断', text: this.abortName() + 'を中断します。進行状況は失われます。', ok: '中断する', cancel: '続ける', danger: true, icon: 'warning' };
    let p;
    try {
      p = Promise.resolve(ui.confirm(opts));
    } catch (err) {
      reportError(err, 'missions', 'askAbort');
      p = Promise.resolve(false);
    }
    const done = (ok) => {
      this._abortAsk = null;
      this._dialogOpen = prevDlg;
      if (!ok || this.run !== run) return false;
      const M = G.menus;
      if (M && M.pauseShown && typeof M.closePause === 'function') safe(() => M.closePause(), 'abortClosePause');
      return !!this.abort();
    };
    this._abortAsk = p.then(done, () => done(false));
    return this._abortAsk;
  },

  _abortRow() {
    const M = G.menus;
    if (!M || typeof M.addPauseRow !== 'function') return false;
    safe(() =>
      M.addPauseRow({
        id: 'mission_abort',
        icon: 'stop',
        label: this.work ? 'シフトを終える' : 'ミッションを中断',
        sub: () => this.abortName(),
        order: 12,
        cls: 'danger',
        when: () => !!(this.run || this.work),
        closePause: false,
        action: () => {
          this.askAbort();
        },
      }), 'abortRow');
    return true;
  },

  /** startJob(id, {vehicle, spawn}) → true when a job shift began (see mis_jobs.js) */
  startJob(id, opts) {
    return jobs.start(this, id, opts);
  },

  /** endJob(reason = 'abort') → true when a shift was running */
  endJob(reason) {
    return jobs.end(this, reason || 'abort');
  },

  /** retry(fromCheckpoint = true) → restarts the last failed mission */
  retry(fromCheckpoint) {
    const f = lastFail;
    if (!f || this.run) return false;
    const useCp = fromCheckpoint !== false && f.checkpoint > 0;
    // only a checkpoint retry carries the run totals (time, damage, retries); 最初から resets them
    return this.start(f.id, { force: true, replay: f.replay, checkpoint: useCp ? f.checkpoint : undefined, cpSnap: useCp ? f.cpSnap : undefined, carry: useCp ? f.totals : undefined, botChoice: f.botChoice, teleport: !useCp });
  },

  get lastFail() {
    return lastFail;
  },

  /** offer(id) — giver dialog: intro + 引き受ける / あとで */
  offer(id) {
    const def = defs.get(id);
    if (!def || this.run) return Promise.resolve(false);
    const c = CHARS[def.who] || CHARS[ROLE_CHAR[def.giver]] || null;
    if (!G.ui || !G.ui.dialog) return Promise.resolve(this.start(id));
    this._dialogOpen = true;
    return Promise.resolve(
      G.ui.dialog({
        speaker: c ? c.name : '',
        portrait: c ? c.portrait : '',
        color: c ? c.color : '#FFD23F',
        title: '第' + (def.chapter || '-') + '話「' + def.name + '」',
        text: def.intro || def.description || '',
        choices: [
          { label: '引き受ける', icon: 'check', style: 'primary' },
          { label: 'あとで', icon: 'close' },
        ],
      })
    ).then((i) => {
      this._dialogOpen = false;
      return i === 0 ? this.start(id) : false;
    });
  },

  // ---- results ------------------------------------------------------------------------------------

  _showResult(def, run, r) {
    if (!G.ui || !G.ui.result) {
      if (G.ui) G.ui.banner('ミッション完了', def.name, { style: 'pass', duration: 4 });
      return;
    }
    const stats = [{ label: 'タイム', value: fmtTime(r.time) }];
    if (run.metrics.shots >= 5) stats.push({ label: '命中率', value: Math.round((run.metrics.hits / Math.max(1, run.metrics.shots)) * 100) + '%' });
    if (run.metrics.kills > 0) stats.push({ label: '撃破', value: String(run.metrics.kills) });
    stats.push({ label: '被ダメージ', value: String(Math.round(run.metrics.damage)) });
    if (run.retries > 0) stats.push({ label: 'リトライ', value: String(run.retries) });
    stats.push({ label: 'メダル', value: MEDALS[r.medal] });
    for (const b of r.bonusRows) stats.push(b);
    const rewards = [];
    if (r.money > 0) rewards.push({ money: r.money });
    for (const u of r.unlockRows) rewards.push(u);
    if (!r.first && !run.replay) rewards.push({ label: 'クリア済み(報酬 30%)', icon: 'info' });
    if (run.replay) rewards.push({ label: 'リプレイ報酬', icon: 'medal' });
    const ending = def.endingText ? safe(def.endingText, 'endingText', run) : '';
    safe(() =>
      G.ui
        .result({
          kicker: def.chapter ? '第' + def.chapter + '話 クリア' : 'ミッション完了',
          title: def.name,
          sub: ending || def.passText || '',
          style: 'pass',
          rank: MEDAL_RANK[r.medal],
          stats,
          rewards,
          buttons: [{ label: '続ける', icon: 'check', style: 'primary' }],
        })
        .then(() => safe(def.afterResult, 'afterResult', run)), 'result');
  },

  _showFail(def, why, f) {
    if (!G.ui || !G.ui.result) return;
    const buttons = [];
    const acts = [];
    if (f && f.checkpoint > 0) {
      buttons.push({ label: 'チェックポイントから', icon: 'flag', style: 'primary' });
      acts.push(() => this.retry(true));
    }
    buttons.push({ label: '最初からやり直す', icon: 'rotate_left', style: buttons.length ? 'glass' : 'primary' });
    acts.push(() => this.retry(false));
    buttons.push({ label: 'やめる', icon: 'close', style: 'glass' });
    acts.push(() => false);
    safe(() =>
      Promise.resolve(G.ui.result({ kicker: 'ミッション失敗', title: def.name, sub: why, style: 'fail', stats: [], rewards: [], buttons })).then((i) => {
        const fn = acts[i];
        if (fn) safe(fn, 'failChoice');
      }), 'failResult');
  },

  // ---- debug / bots --------------------------------------------------------------------------------

  /** bot() — performs the current step with debug helpers (tests / mission bots) */
  bot() {
    if (this.run) return this.run.bot();
    if (G.ui && G.ui.activeDialog) {
      G.ui.activeDialog.choose(0);
      return true;
    }
    return false;
  },

  /** state() → plain snapshot for tests */
  state() {
    const r = this.run;
    return {
      active: this.active ? this.active.id : null,
      work: this.work ? this.work.def.id : null,
      step: r ? r.stepIndex : -1,
      stepType: r && r.step ? r.step.type || 'talk' : null,
      stepId: r && r.step ? r.step.id || null : null,
      waiting: r ? r.waiting || this._dialogOpen : false,
      checkpoint: r ? r.checkpoint : -1,
      entities: r ? r.ents.size : 0,
      elapsed: r ? r.elapsed : 0,
      retries: r ? r.retries : 0,
      completed: Array.from(completed),
      objective: r ? r.objText : '',
      sub: r ? r.objSub : '',
      job: this.work ? { id: this.work.def.id, tasks: this.work.tasks, streak: this.work.streak, level: this.work.level, earned: this.work.earned, fails: this.work.fails, gap: this.work.gap } : null,
      givers: giverState(),
    };
  },

  // ---- lifecycle -----------------------------------------------------------------------------------

  init() {
    for (const d of STORY) this.register(d);
    jobs.init(this);
    G.save.register('missions', {
      save: () => {
        // copies: a snapshot must not change when the live state does (collect → reset → apply)
        const best = {};
        for (const k of Object.keys(bestRec)) best[k] = { medal: bestRec[k].medal, time: bestRec[k].time };
        return { v: 2, completed: Array.from(completed), best, flags: Object.assign({}, this.flags), jobs: jobs.save() };
      },
      load: (d) => {
        completed.clear();
        for (const k of Object.keys(bestRec)) delete bestRec[k];
        this.flags = {};
        if (!d || typeof d !== 'object') return;
        if (Array.isArray(d.completed)) for (const id of d.completed) if (typeof id === 'string') completed.add(id);
        if (d.best && typeof d.best === 'object') {
          for (const k of Object.keys(d.best)) {
            const b = d.best[k];
            if (b && Number.isFinite(b.medal)) bestRec[k] = { medal: Math.max(0, Math.min(3, b.medal | 0)), time: Number.isFinite(b.time) ? b.time : Infinity };
          }
        }
        if (d.flags && typeof d.flags === 'object') this.flags = Object.assign({}, d.flags);
        safe(() => jobs.load(d.jobs), 'jobsLoad');
        refreshWorld(this);
      },
    });
    const reset = () => {
      if (this.run) this.abort();
      completed.clear();
      for (const k of Object.keys(bestRec)) delete bestRec[k];
      this.flags = {};
      lastFail = null;
      pendingResult = null;
      jobs.reset();
      if (G.ui) G.ui.objective(null);
      refreshWorld(this);
    };
    G.events.on('game:new', reset);
    G.events.on('debug:resetState', reset);
    G.events.on('player:died', () => {
      const d = this.active;
      if (d && d.failOnDeath !== false) this.fail('ダウンした');
      else if (this.work) jobs.end(this, 'died');
    });
    G.events.on('player:busted', () => {
      const d = this.active;
      if (d && d.failOnDeath !== false) this.fail('逮捕された');
      else if (this.work) jobs.end(this, 'busted');
    });
    G.events.on('player:respawn', () => {
      if (pendingResult) {
        const p = pendingResult;
        pendingResult = null;
        setTimeout(() => safe(p.show, 'pendingResult'), 600);
      }
    });
    // metrics for medals
    G.events.on('damage', (e) => {
      const r = this.run;
      if (!r || !e) return;
      const P = G.player;
      if (e.target === P) r.metrics.damage += Number(e.amount) || 0;
      else if (P && P.vehicle && e.target === P.vehicle) r.metrics.vdamage += Number(e.amount) || 0;
      else if (e.info && e.info.instigator === P && e.info.type === 'bullet') r.metrics.hits++;
    });
    G.events.on('weapon:fire', (e) => {
      if (this.run && e && e.shooter === G.player) this.run.metrics.shots++;
    });
    G.events.on('death', (e) => {
      if (this.run && e && e.info && e.info.instigator === G.player && e.entity !== G.player) this.run.metrics.kills++;
    });
    G.events.on('vehicle:collision', (e) => {
      const r = this.run;
      if (r && e && G.player && e.vehicle === G.player.vehicle && e.impulse > 1500) r.metrics.crashes++;
    });
    initWorld(this);
    registerApp(this);
    // pause menu row 「ミッションを中断」 / 「シフトを終える」 (label follows what is running)
    if (!this._abortRow()) G.events.once('game:ready', () => this._abortRow());
    G.events.on('mission:start', () => this._abortRow());
    G.events.on('work:start', () => this._abortRow());
    if (G.debug && G.debug.register) {
      G.debug.register('missionBot', () => this.bot());
      G.debug.register('missionState', () => this.state());
      G.debug.register('missionStart', (id, o) => this.start(id, Object.assign({ force: true }, o || null)));
      G.debug.register('missionUnlockAll', () => {
        for (const d of story) completed.add(d.id);
        refreshWorld(this);
      });
    }
  },

  fixedUpdate(dt) {
    if (pendingResult) {
      pendingResult.t -= dt;
      if (pendingResult.t <= 0) {
        const p = pendingResult;
        pendingResult = null;
        safe(p.show, 'pendingResult');
      }
    }
    const run = this.run;
    if (!run) return;
    if (this.work) {
      safe(() => jobs.tick(this, dt), 'jobTick');
      return;
    }
    const def = this.active;
    if (!def) return;
    if (run.kind === 'legacy') {
      if (!run.waiting) run.elapsed += dt;
      safe(def.onUpdate, 'onUpdate:' + def.id, def, dt);
      if (this.active === def && def.timeLimit > 0 && run.elapsed >= def.timeLimit) this.fail('時間切れ');
      return;
    }
    let why = null;
    try {
      why = run.tick(dt);
    } catch (err) {
      reportError(err, 'missions', 'tick:' + def.id);
    }
    if (why && this.run === run) this.fail(why);
  },

  update(dt) {
    safe(() => tickWorld(this, dt), 'world');
  },
});

// keep the registered system's `start` lifecycle free for start(id) above: the core calls
// `start()` without arguments after load — that call is a harmless refusal (no id).

export default missions;
