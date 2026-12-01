// MUGEN CITY — random world events (G.worldEvents, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `missions` module (keep the API). Registry of ambient
// events (street race passing by, robbery in progress, meteor shower, festival ...) that can be
// triggered by hand; nothing is scheduled automatically yet.
//
//   G.worldEvents.register({id, name, weight, cooldown, canStart(ctx), start(ev, opts), update(ev, dt), stop(ev)})
//   G.worldEvents.trigger(id, opts) → running event | null   G.worldEvents.stop(idOrEvent)
//   G.worldEvents.active [running events], G.worldEvents.list, G.worldEvents.enabled
// Running event: {def, id, t (s since start), data:{}, stop()}.
// Events: `worldevent:start {event}`, `worldevent:stop {event}`.

import { G, registerSystem, reportError } from '../core/game.js';

const defs = new Map();
const list = [];
const active = [];

export const worldEvents = registerSystem({
  name: 'worldEvents',
  order: 87,
  stub: true,

  list,
  active,
  /** false stops the (future) automatic scheduler */
  enabled: true,

  /** register(def) — adds / replaces a world event definition (needs `id`). */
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

  /** trigger(id, opts) → running event, or null (unknown id / `canStart` said no). */
  trigger(id, opts) {
    const def = defs.get(id);
    if (!def) return null;
    const ev = {
      def,
      id,
      t: 0,
      data: {},
      stop: () => this.stop(ev),
    };
    try {
      if (typeof def.canStart === 'function' && def.canStart(opts || null) === false) return null;
      if (typeof def.start === 'function') def.start(ev, opts || null);
    } catch (err) {
      reportError(err, 'worldEvents', 'start:' + id);
      return null;
    }
    active.push(ev);
    G.events.emit('worldevent:start', { event: ev });
    return ev;
  },

  /** stop(idOrEvent) → number of events stopped. */
  stop(target) {
    let n = 0;
    for (let i = active.length - 1; i >= 0; i--) {
      const ev = active[i];
      if (ev !== target && ev.id !== target) continue;
      active.splice(i, 1);
      n++;
      try {
        if (typeof ev.def.stop === 'function') ev.def.stop(ev);
      } catch (err) {
        reportError(err, 'worldEvents', 'stop:' + ev.id);
      }
      G.events.emit('worldevent:stop', { event: ev });
    }
    return n;
  },

  fixedUpdate(dt) {
    for (let i = active.length - 1; i >= 0; i--) {
      const ev = active[i];
      ev.t += dt;
      try {
        if (typeof ev.def.update === 'function') ev.def.update(ev, dt);
      } catch (err) {
        reportError(err, 'worldEvents', 'update:' + ev.id);
        this.stop(ev);
        continue;
      }
      if (ev.def.duration > 0 && ev.t >= ev.def.duration && active.indexOf(ev) >= 0) this.stop(ev);
    }
  },
});

export default worldEvents;
