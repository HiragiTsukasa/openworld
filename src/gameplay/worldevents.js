// MUGEN CITY — random world events (G.worldEvents, ARCHITECTURE §16) — module `missions`, stage 2.
//
// A rate-limited, context-aware director keeps the world alive around the player: every few
// seconds it looks at where the player is (district type, hour, weather, on foot / driving,
// wanted level, missions / activities running) and may start one of the registered events near
// them. Each event owns a `Session` (act_util.js) for everything it spawns, so stop() always
// cleans up; events end by themselves (done / time limit / the player left the area).
//
// Content: we_street.js (purse snatcher, police chase, gang shoot-out, street race passing by,
// armoured cash van, accident + ambulance, building / forest fire + fire brigade, runaway bus,
// celebrity mob, street performer, lost dog, drunk driver, prison transport breakout),
// we_sky.js (UFO sighting, meteor shower, meteor strike, festival night, beach fireworks, power
// cut, small earthquake, whale sighting, treasure rumour). No tsunami.
//
// District memory (saved): rampages / player crimes raise a district's `heat` (more police posts,
// boarded-up shop windows, wary pedestrians through G.npcs.reputation); heroics raise `hero`
// (cheering pedestrians, shop discounts via discountAt(pos)); wrecks and scorch marks linger.
//
// API (stub-compatible):
//   register(def) / get(id) / list / active / enabled
//   trigger(id, opts) → running event | null   (opts.force: ignore canStart / context)
//   stop(idOrEvent) → n   stopAll()   rumour(id, delay?)   director {enabled, gap, maxActive, ...}
//   memory.{get(districtId), at(pos), heat(pos), hero(pos), addHeat(pos, v, reason),
//           addHero(pos, v, reason), discountAt(pos), wrecks}
//   def: {id, name, cat, weight, cooldown, life, radius, when(ctx) → bool, canStart(ctx) → bool,
//         start(ev, opts) → false aborts, update(ev, dt) → truthy ends, stop(ev), bot(ev)}
//   ev: {def, id, t, data, s (Session), pos, stop(), end(reason)}
// Events: `worldevent:start {event}`, `worldevent:stop {event, reason}`, `district:memory
// {district, heat, hero, reason}`. Save key `worldEvents`: {v: 1, mem, last}.

import { G, registerSystem, reportError } from '../core/game.js';
import { Session, safe, districtAt, hour, weatherName, toast, news } from './act_util.js';
import { STREET_EVENTS } from './we_street.js';
import { SKY_EVENTS, registerSkyItems } from './we_sky.js';
import { memory } from './we_memory.js';

const defs = new Map();
const list = [];
const active = [];
const lastRun = {}; // id → G.time.now-ish seconds (session clock)
let clock = 0;
let pending = null; // {id, t}

function nowS() {
  return clock;
}

function ctxNow() {
  const P = G.player;
  const pos = P && P.pos ? P.pos : { x: 0, y: 0, z: 0 };
  const dist = districtAt(pos.x, pos.z);
  const h = hour();
  const v = P && P.vehicle;
  return {
    pos,
    district: dist,
    type: dist ? dist.type : '',
    hour: h,
    night: h >= 19.5 || h < 4.8,
    evening: h >= 17 && h < 23,
    weather: weatherName(),
    rain: /rain|storm|snow/.test(String(weatherName())),
    onFoot: !v,
    vehicle: v || null,
    speed: v ? Math.abs(v.speed || 0) : 0,
    wanted: G.police ? G.police.level || 0 : 0,
    mission: !!(G.missions && G.missions.active),
    activity: !!(G.activities && G.activities.active),
    urban: !!(dist && /downtown|entertainment|oldtown|residential|campus|industrial|port|hills|airport/.test(dist.type)),
  };
}

export const worldEvents = registerSystem({
  name: 'worldEvents',
  order: 87,

  list,
  active,
  memory,
  /** false stops the automatic director (manual trigger() still works) */
  enabled: true,

  director: {
    enabled: true,
    /** seconds between director looks */
    every: 12,
    /** minimum seconds between two automatic event starts */
    gap: 75,
    /** at most this many automatic starts per 10 minutes */
    perTen: 5,
    maxActive: 2,
    /** chance that a look with candidates starts one */
    chance: 0.55,
    t: 6,
    lastStart: -1e9,
    starts: [], // session-clock times of automatic starts (rate limit window)
    history: [], // [{id, t, auto}]
    skipped: 0,
  },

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

  isActive(id) {
    for (const ev of active) if (ev.id === id) return ev;
    return null;
  },

  /** trigger(id, opts) → running event, or null (unknown id / already running / `canStart` said no). */
  trigger(id, opts) {
    const def = defs.get(id);
    if (!def) return null;
    const o = opts || {};
    if (this.isActive(id)) {
      if (!o.force) return null;
      this.stop(id);
    }
    const ctx = ctxNow();
    try {
      if (!o.force && typeof def.when === 'function' && !def.when(ctx)) return null;
      if (!o.force && typeof def.canStart === 'function' && def.canStart(ctx) === false) return null;
    } catch (err) {
      reportError(err, 'worldEvents', 'canStart:' + id);
      return null;
    }
    const s = new Session(def, o);
    const ev = {
      def,
      id,
      t: 0,
      data: {},
      s,
      pos: { x: ctx.pos.x, y: ctx.pos.y, z: ctx.pos.z },
      ctx,
      auto: !!o.auto,
      ended: null,
      stop: () => this.stop(ev),
      end: (reason) => {
        if (!ev.ended) ev.ended = reason || 'done';
      },
    };
    try {
      if (typeof def.start === 'function' && def.start(ev, o) === false) {
        s.cleanup();
        return null;
      }
    } catch (err) {
      reportError(err, 'worldEvents', 'start:' + id);
      s.cleanup();
      return null;
    }
    active.push(ev);
    lastRun[id] = nowS();
    this.director.history.push({ id, t: Math.round(nowS()), auto: !!o.auto });
    if (this.director.history.length > 30) this.director.history.shift();
    G.events.emit('worldevent:start', { event: ev });
    return ev;
  },

  /** stop(idOrEvent, reason?) → number of events stopped. */
  stop(target, reason) {
    let n = 0;
    for (let i = active.length - 1; i >= 0; i--) {
      const ev = active[i];
      if (target !== undefined && target !== null && ev !== target && ev.id !== target) continue;
      active.splice(i, 1);
      n++;
      try {
        if (typeof ev.def.stop === 'function') ev.def.stop(ev, reason || ev.ended || 'stop');
      } catch (err) {
        reportError(err, 'worldEvents', 'stop:' + ev.id);
      }
      safe(() => ev.s.cleanup(), 'cleanup:' + ev.id);
      G.events.emit('worldevent:stop', { event: ev, reason: reason || ev.ended || 'stop' });
    }
    return n;
  },

  stopAll() {
    return this.stop(null, 'clear');
  },

  /** rumour(id, delay = 20..40 s) — an NPC / the news hints at an event: it starts soon, cooldown or not */
  rumour(id, delay) {
    if (!defs.get(id)) return false;
    pending = { id, t: Number.isFinite(delay) ? delay : 20 + Math.random() * 20 };
    return true;
  },

  /** bot(idOrEvent?) — debug: performs the "player" side of a running event (tests) */
  bot(target) {
    for (const ev of active) {
      if (target && ev !== target && ev.id !== target) continue;
      if (typeof ev.def.bot === 'function') safe(() => ev.def.bot(ev), 'bot:' + ev.id);
      return true;
    }
    return false;
  },

  /** candidates(ctx?) → ids the director could start now (debug / tests) */
  candidates(ctx) {
    const c = ctx || ctxNow();
    const out = [];
    const t = nowS();
    for (const def of list) {
      if (this.isActive(def.id)) continue;
      if (lastRun[def.id] !== undefined && t - lastRun[def.id] < (def.cooldown || 600)) continue;
      let ok = false;
      try {
        ok = (typeof def.when !== 'function' || def.when(c)) && (typeof def.canStart !== 'function' || def.canStart(c) !== false);
      } catch (err) {
        ok = false;
      }
      if (ok) out.push(def.id);
    }
    return out;
  },

  /** directorTick(dt) — one look (called from update; exposed for tests) → started id | null */
  look() {
    const D = this.director;
    const t = nowS();
    while (D.starts.length && t - D.starts[0] > 600) D.starts.shift();
    if (!this.enabled || !D.enabled) return null;
    if (t - D.lastStart < D.gap || D.starts.length >= D.perTen) {
      D.skipped++;
      return null;
    }
    let autoActive = 0;
    for (const ev of active) if (ev.auto) autoActive++;
    if (autoActive >= D.maxActive) return null;
    const ctx = ctxNow();
    const P = G.player;
    if (!P || P.state === 'dead' || P.state === 'busted' || ctx.mission || G.cutscene) return null;
    if (G.time && G.time.paused) return null;
    const ids = this.candidates(ctx);
    if (!ids.length || Math.random() > D.chance) return null;
    let sum = 0;
    for (const id of ids) sum += defs.get(id).weight || 1;
    let r = Math.random() * sum;
    let pickId = ids[0];
    for (const id of ids) {
      r -= defs.get(id).weight || 1;
      if (r <= 0) {
        pickId = id;
        break;
      }
    }
    const ev = this.trigger(pickId, { auto: true });
    if (!ev) return null;
    D.lastStart = t;
    D.starts.push(t);
    return pickId;
  },

  update(dt) {
    clock += dt;
    const P = G.player;
    // running events
    for (let i = active.length - 1; i >= 0; i--) {
      const ev = active[i];
      if (!active.includes(ev)) continue;
      ev.t += dt;
      ev.s.t = ev.t;
      let res;
      try {
        res = typeof ev.def.update === 'function' ? ev.def.update(ev, dt) : undefined;
      } catch (err) {
        reportError(err, 'worldEvents', 'update:' + ev.id);
        res = 'error';
      }
      const far = P && P.pos && ev.pos && Math.hypot(P.pos.x - ev.pos.x, P.pos.z - ev.pos.z) > (ev.def.radius || 420);
      if (res || ev.ended || ev.t > (ev.def.life || ev.def.duration || 180) || (far && ev.t > 5)) this.stop(ev, ev.ended || (res && typeof res === 'string' ? res : far ? 'left' : res ? 'done' : 'timeout'));
    }
    // rumours
    if (pending) {
      pending.t -= dt;
      if (pending.t <= 0 && G.missions && G.missions.active) pending.t = 30; // wait until the mission is over
      else if (pending.t <= 0) {
        const id = pending.id;
        pending = null;
        if (!this.isActive(id)) this.trigger(id, { force: true, rumour: true });
      }
    }
    // director
    const D = this.director;
    D.t -= dt;
    if (D.t <= 0) {
      D.t = D.every * (0.7 + Math.random() * 0.6);
      safe(() => this.look(), 'look');
    }
    safe(() => memory.tick(dt), 'memory');
  },

  /** resetAll() — stop every event, forget district memory, cooldowns and the director history */
  resetAll() {
    this.stopAll();
    memory.reset();
    for (const k in lastRun) delete lastRun[k];
    pending = null;
    const D = this.director;
    D.lastStart = -1e9;
    D.starts.length = 0;
    D.history.length = 0;
    D.skipped = 0;
  },

  stats() {
    return { active: active.map((e) => e.id), defs: list.length, history: this.director.history.slice(-6), starts10: this.director.starts.length, skipped: this.director.skipped, memory: memory.stats() };
  },

  /** state for tests */
  lastRun,
  get clock() {
    return clock;
  },

  init() {
    for (const def of STREET_EVENTS) this.register(def);
    for (const def of SKY_EVENTS) this.register(def);
    safe(() => memory.init(), 'memInit');
    safe(registerSkyItems, 'skyItems');
    G.events.on('player:died', () => this.stop(null, 'player'));
    // never while a mission plays: stop the busy ones when a mission starts
    G.events.on('mission:start', () => {
      for (const ev of active.slice()) if (!ev.def.calm) this.stop(ev, 'mission');
    });
    // the automatic director stays off in deterministic test mode (tests trigger events by hand)
    if (G.flags && G.flags.test) this.director.enabled = false;
    G.events.on('debug:resetState', () => this.resetAll());
    G.events.on('game:new', () => this.resetAll());
    if (G.save && G.save.register) {
      G.save.register('worldEvents', {
        save: () => ({ v: 1, mem: memory.save() }),
        load: (d) => {
          if (d && d.mem) memory.load(d.mem);
        },
        reset: () => this.resetAll(),
      });
    }
    if (G.debug) {
      G.debug.weTrigger = (id, opts) => this.trigger(id, Object.assign({ force: true }, opts || {}));
      G.debug.weStop = (id) => this.stop(id === undefined ? null : id, 'debug');
      G.debug.weBot = (id) => this.bot(id);
      G.debug.weList = () => list.map((d) => d.id);
      G.debug.weState = () => this.stats();
    }
  },
});

export default worldEvents;

// helpers re-exported for the event content files
export { toast, news };
