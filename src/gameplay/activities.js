// MUGEN CITY — side activities (G.activities, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `missions` module (keep the API). Registry of
// repeatable activities (races, taxi fares, deliveries, stunt jumps ...) with one running at a
// time. No activity content yet.
//
//   G.activities.register({id, name, type, onStart(a), onUpdate(a, dt), onStop(a, result)})
//   G.activities.start(id) → bool, G.activities.stop(result?), G.activities.active, G.activities.list
// Events: `activity:start {activity}`, `activity:stop {activity, result}`.

import { G, registerSystem, reportError } from '../core/game.js';

const defs = new Map();
const list = [];

function call(a, fn, x, y) {
  if (typeof a[fn] !== 'function') return;
  try {
    a[fn](x, y);
  } catch (err) {
    reportError(err, 'activities', fn + ':' + a.id);
  }
}

export const activities = registerSystem({
  name: 'activities',
  order: 86,
  stub: true,

  list,
  /** the running activity definition or null */
  active: null,
  /** seconds since the active activity started */
  elapsed: 0,

  /** register(def) — adds / replaces an activity definition (needs `id`). */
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

  /** start(id) → true when started (false: unknown id, or a mission / activity is running). */
  start(id) {
    const a = defs.get(id);
    if (!a || this.active || (G.missions && G.missions.active)) return false;
    this.active = a;
    this.elapsed = 0;
    if (G.ui && a.name) G.ui.banner(a.name, a.description || '', { style: 'mission', duration: 3 });
    call(a, 'onStart', a);
    G.events.emit('activity:start', { activity: a });
    return true;
  },

  /** stop(result?) → true when an activity was running. */
  stop(result) {
    const a = this.active;
    if (!a) return false;
    this.active = null;
    call(a, 'onStop', a, result);
    G.events.emit('activity:stop', { activity: a, result: result === undefined ? null : result });
    return true;
  },

  init() {
    G.events.on('player:died', () => this.stop({ failed: true }));
    G.events.on('game:new', () => this.stop({ failed: true }));
  },

  fixedUpdate(dt) {
    const a = this.active;
    if (!a) return;
    this.elapsed += dt;
    call(a, 'onUpdate', a, dt);
  },
});

export default activities;
