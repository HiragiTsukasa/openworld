// MUGEN CITY — missions (G.missions, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `missions` module (keep the API). A registry with one
// active mission at a time, start / complete / fail bookkeeping, events, rewards, banner +
// objective line, and persistence of the completed set. No mission content, givers or
// checkpoints yet.
//
//   G.missions.register({id, name, description, giver, reward, timeLimit, onStart(m), onUpdate(m, dt), onComplete(m), onFail(m, reason)})
//   G.missions.start(id) → bool, G.missions.active (def | null), G.missions.complete(), G.missions.fail(reason)
//   G.missions.list, G.missions.get(id), G.missions.completed (Set), G.missions.isCompleted(id),
//   G.missions.setObjective(text)       G.missions.elapsed (s since start)
// Events: `mission:start` / `mission:complete` / `mission:fail` `{mission}` (+ `reason` on fail).

import { G, registerSystem, reportError } from '../core/game.js';

const defs = new Map();
const list = [];
const completed = new Set();

function call(m, fn, a, b) {
  if (typeof m[fn] !== 'function') return;
  try {
    m[fn](a, b);
  } catch (err) {
    reportError(err, 'missions', fn + ':' + m.id);
  }
}

export const missions = registerSystem({
  name: 'missions',
  order: 84,
  stub: true,

  /** registered mission definitions, in registration order */
  list,
  /** ids of completed missions */
  completed,
  /** the running mission definition or null */
  active: null,
  /** seconds since the active mission started */
  elapsed: 0,

  /** register(def) — adds / replaces a mission definition (needs `id`). */
  register(def) {
    if (!def || !def.id) return;
    const old = defs.get(def.id);
    if (old) list.splice(list.indexOf(old), 1);
    defs.set(def.id, def);
    list.push(def);
  },

  /** get(id) → definition or null. */
  get(id) {
    return defs.get(id) || null;
  },

  /** isCompleted(id) → boolean. */
  isCompleted(id) {
    return completed.has(id);
  },

  /** start(id) → true when the mission started (false: unknown id or another one is active). */
  start(id) {
    const m = defs.get(id);
    if (!m || this.active) return false;
    this.active = m;
    this.elapsed = 0;
    if (G.ui) {
      G.ui.banner(m.name || 'ミッション', m.description || '', { style: 'mission', duration: 3.5 });
      if (m.objective) G.ui.objective(m.objective);
    }
    if (G.audio) G.audio.play('mission_start');
    call(m, 'onStart', m);
    G.events.emit('mission:start', { mission: m });
    return true;
  },

  /** setObjective(text | null) — objective line of the active mission. */
  setObjective(text) {
    if (G.ui) G.ui.objective(text || null);
  },

  /** complete() → true when a mission was active. Pays `reward` (¥), marks it completed. */
  complete() {
    const m = this.active;
    if (!m) return false;
    this.active = null;
    completed.add(m.id);
    if (G.ui) {
      G.ui.objective(null);
      G.ui.banner('ミッション達成', m.name || '', { style: 'pass', duration: 4 });
    }
    if (G.audio) G.audio.play('mission_pass');
    if (m.reward > 0 && G.economy) G.economy.add(m.reward, 'mission');
    if (G.stats) G.stats.inc('missionsCompleted', 1);
    call(m, 'onComplete', m);
    G.events.emit('mission:complete', { mission: m });
    return true;
  },

  /** fail(reason) → true when a mission was active. */
  fail(reason) {
    const m = this.active;
    if (!m) return false;
    this.active = null;
    if (G.ui) {
      G.ui.objective(null);
      G.ui.banner('ミッション失敗', reason || '', { style: 'fail', duration: 4 });
    }
    if (G.audio) G.audio.play('mission_fail');
    call(m, 'onFail', m, reason || '');
    G.events.emit('mission:fail', { mission: m, reason: reason || '' });
    return true;
  },

  init() {
    G.save.register('missions', {
      save: () => ({ completed: Array.from(completed) }),
      load: (d) => {
        completed.clear();
        if (d && Array.isArray(d.completed)) for (const id of d.completed) completed.add(id);
      },
    });
    G.events.on('game:new', () => {
      this.active = null;
      completed.clear();
      if (G.ui) G.ui.objective(null);
    });
    G.events.on('player:died', () => {
      if (this.active && this.active.failOnDeath !== false) this.fail('ダウンした');
    });
    G.events.on('player:busted', () => {
      if (this.active && this.active.failOnDeath !== false) this.fail('逮捕された');
    });
  },

  fixedUpdate(dt) {
    const m = this.active;
    if (!m) return;
    this.elapsed += dt;
    call(m, 'onUpdate', m, dt);
    if (this.active === m && m.timeLimit > 0 && this.elapsed >= m.timeLimit) this.fail('時間切れ');
  },
});

export default missions;
