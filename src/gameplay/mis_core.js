// MUGEN CITY — missions runtime (module `missions`): the `Run` — one running mission / job shift.
//
// A Run walks the declarative `steps` of a definition, starts the objective type of each step
// (mis_obj.js), shows the objective / markers / GPS, plays dialog (G.ui.dialog, modal) and
// chatter (G.ui.subtitle), checks fail guards, time limits and stealth, records checkpoints, and
// owns every entity it spawned (vehicles, AI cars, NPCs, cargo, structures, fires, rings): all
// of them are removed by `cleanup()` (the vehicle the player sits in is released to the normal
// vehicle lifecycle instead of being yanked away).
//
// Content API (the `run` object passed to definitions):
//   run.def, run.vars, run.pos (named places), run.elapsed, run.stepTime, run.replay, run.level
//   run.get(key), run.group(key), run.has(key), run.remove(key)
//   run.vehicle(key, defId, spot, {color, locked, engineOn})      ensure a parked vehicle
//   run.ai(key, defId, spot, aiOpts)                              ensure an AI-driven vehicle (G.traffic.spawnAI)
//   run.npc(key, npcOpts)                                         ensure a persistent NPC
//   run.enemies(key, n, center, {radius, preset, weapon, attack, health, faction, vehicle})
//   run.item(key, kind, spot, {radius, label})                   cargo pickup (mis_props)
//   run.struct(key, kind, spot)                                   G.destruction set piece
//   run.fire(key, pos, {size, duration})                          contained fire
//   run.track(key, entity, kind)                                  track anything else (cleanup)
//   run.say(who, text, dur) / run.talk(lines) → Promise           subtitle / modal dialog lines
//   run.mark(id, opts) / run.unmark(id) / run.blip(id, opts) / run.unblip(id) / run.dest(pos, opts)
//   run.setObjective(text, sub)

import { G } from '../core/game.js';
import { safe, d2, fmtTime, playerRef, isDown, botMove, groundY } from './mis_util.js';
import { makeItem } from './mis_props.js';
import { CHARS } from './content/mis_chars.js';

let runId = 0;

/** a vehicle a checkpoint restore may move back and enter (alive, not burning out, not driven) */
function cpUsable(v) {
  if (!v || v.wrecked || v.alive === false || v._despawned) return false;
  const L = G.vehicles && G.vehicles.list;
  if (L && L.indexOf(v) < 0) return false;
  const P = G.player;
  if (v.driver && v.driver !== P) return false;
  return typeof v.setTransform === 'function';
}

export class Run {
  constructor(def, sys, opts) {
    const o = opts || {};
    this.id = ++runId;
    this.def = def;
    this.sys = sys;
    this.kind = def.kind || (Array.isArray(def.steps) ? 'story' : 'legacy');
    this.replay = !!o.replay;
    this.level = o.level || 1;
    this.vars = Object.assign({}, o.vars || null);
    this.pos = {};
    this.ents = new Map();
    this.groups = new Map();
    // seconds the HUD objective stays hidden (the chapter title card is showing)
    this.objHold = 0;
    this.markers = new Set();
    this.blips = new Set();
    this.steps = Array.isArray(def.steps) ? def.steps : [];
    this.stepIndex = -1;
    this.step = null;
    this.ob = null;
    this.st = null;
    this.stepTime = 0;
    this.stepLimit = 0;
    this.elapsed = 0;
    this.ended = false;
    this.waiting = false;
    this.checkpoint = -1;
    this.cpSnap = null;
    this.metrics = { damage: 0, vdamage: 0, shots: 0, hits: 0, kills: 0, crashes: 0 };
    // checkpoint retries of this run (elapsed / metrics are carried over by G.missions.retry)
    this.retries = 0;
    this.objText = '';
    this.objSub = '';
    this.subT = 0;
    this.chatterI = 0;
    this.detect = 0;
    this.stealthT = 0;
    this.stealthBlown = null;
    this.guardT = {};
    this.restoring = false;
    this.result = null;
    this.botChoice = o.botChoice;
  }

  // ---- entity tracking ---------------------------------------------------------------------------

  track(key, e, kind) {
    if (!e) return null;
    const old = this.ents.get(key);
    if (old && old.e !== e) this._dispose(old);
    e._misRun = this.id;
    this.ents.set(key, { e, kind: kind || 'other', key });
    return e;
  }

  get(key) {
    const r = this.ents.get(key);
    if (r) return r.e;
    const g = this.groups.get(key);
    return g || null;
  }

  has(key) {
    const e = this.get(key);
    return !!e && !(Array.isArray(e) ? e.length === 0 : isDown(e));
  }

  group(key) {
    return this.groups.get(key) || [];
  }

  remove(key) {
    const r = this.ents.get(key);
    if (r) {
      this.ents.delete(key);
      this._dispose(r);
    }
    const g = this.groups.get(key);
    if (g) {
      this.groups.delete(key);
      for (const e of g) {
        for (const [k, rr] of this.ents) {
          if (rr.e === e) {
            this.ents.delete(k);
            this._dispose(rr);
          }
        }
      }
    }
  }

  _alive(key) {
    const r = this.ents.get(key);
    if (!r) return null;
    if (r.kind === 'vehicle' || r.kind === 'ai') return r.e.wrecked || r.e.alive === false || r.e._despawned ? null : r.e;
    if (r.kind === 'npc') return r.e.alive === false || r.e._despawned ? null : r.e;
    return r.e;
  }

  vehicle(key, defId, s, opts) {
    const cur = this._alive(key);
    if (cur) return cur;
    if (!s || !G.vehicles || !G.vehicles.spawn) return null;
    const o = opts || {};
    const v = safe(
      () =>
        G.vehicles.spawn(defId, {
          pos: { x: s.x, y: Number.isFinite(o.y) ? o.y : Number.isFinite(s.y) ? s.y + 0.3 : undefined, z: s.z },
          yaw: Number(s.yaw) || 0,
          color: o.color,
          locked: !!o.locked,
          persistent: true,
          engineOn: !!o.engineOn,
        }),
      'spawnVehicle:' + defId
    );
    if (!v) return null;
    v.persistent = true;
    v.missionKey = key;
    return this.track(key, v, 'vehicle');
  }

  ai(key, defId, s, opts) {
    const cur = this._alive(key);
    if (cur) return cur;
    if (!s) return null;
    const o = Object.assign({ pos: { x: s.x, y: s.y, z: s.z }, yaw: Number(s.yaw) || 0, keep: true, persistent: true }, opts || null);
    let v = null;
    if (G.traffic && G.traffic.spawnAI) v = safe(() => G.traffic.spawnAI(defId, o), 'spawnAI:' + defId);
    if (!v && G.vehicles) {
      v = safe(() => G.vehicles.spawn(defId, { pos: o.pos, yaw: o.yaw, persistent: true }), 'spawnAIv');
      if (v && G.aiDrivers) safe(() => G.aiDrivers.attach(v, o), 'aiAttach');
    }
    if (!v) return null;
    v.persistent = true;
    v.missionKey = key;
    return this.track(key, v, 'ai');
  }

  npc(key, opts) {
    const cur = this._alive(key);
    if (cur) return cur;
    if (!G.npcs || !G.npcs.spawn) return null;
    const o = Object.assign({ persistent: true, behavior: 'idle' }, opts || null);
    if (o.pos) o.pos = { x: o.pos.x, y: Number.isFinite(o.pos.y) ? o.pos.y : NaN, z: o.pos.z };
    if (o.char && CHARS[o.char]) {
      const c = CHARS[o.char];
      if (!o.preset) o.preset = c.preset;
      if (!o.name) o.name = c.name;
      if (c.appearance && !o.appearance) o.appearance = c.appearance;
      if (c.outfit && !o.outfit) o.outfit = c.outfit;
    }
    delete o.char;
    const n = safe(() => G.npcs.spawn(o), 'spawnNpc');
    if (!n) return null;
    n.missionKey = key;
    if (o.friendly) n.friendly = true;
    if (o.displayName) n.displayName = o.displayName;
    return this.track(key, n, 'npc');
  }

  /** enemies(key, n, center, opts) → array of hostile NPCs around `center` (a group) */
  enemies(key, n, center, opts) {
    const o = opts || {};
    const out = this.groups.get(key) || [];
    if (!center) return out;
    const r = o.radius || 9;
    for (let i = out.length; i < n; i++) {
      const a = (o.angle || 0) + (i / Math.max(1, n)) * Math.PI * 2 + Math.random() * 0.4;
      const rr = r * (0.6 + Math.random() * 0.5);
      const x = center.x + Math.cos(a) * rr;
      const z = center.z + Math.sin(a) * rr;
      const e = this.npc(key + '#' + i, {
        pos: { x, y: NaN, z },
        yaw: Math.atan2(center.x - x, center.z - z),
        preset: o.preset || (i % 3 === 2 ? 'gang_b' : 'gang_a'),
        archetype: o.archetype || 'gang',
        faction: o.faction || 'gang_b',
        weapon: o.weapon === undefined ? (i % 2 ? 'bat' : 'pistol') : o.weapon,
        health: o.health || 110,
        behavior: o.attack === false ? 'idle' : 'idle',
        name: o.name,
      });
      if (!e) continue;
      e.missionEnemy = true;
      e.skill = o.skill || 0.45;
      out.push(e);
      if (o.attack !== false) safe(() => e.attack(G.player), 'enemyAttack');
    }
    this.groups.set(key, out);
    return out;
  }

  item(key, kind, s, opts) {
    const cur = this.ents.get(key);
    if (cur && !cur.e.collected) return cur.e;
    if (cur && cur.e.collected) return null;
    const it = makeItem(kind, s, opts);
    it.missionKey = key;
    return this.track(key, it, 'item');
  }

  struct(key, kind, s) {
    const cur = this._alive(key);
    if (cur && !cur.broken) return cur;
    if (!G.destruction || !G.destruction.spawn) return null;
    const e = safe(() => G.destruction.spawn(kind, { x: s.x, y: s.y, z: s.z }, Number(s.yaw) || 0), 'struct:' + kind);
    return e ? this.track(key, e, 'struct') : null;
  }

  fire(key, pos, opts) {
    if (!G.fire || !G.fire.ignite) return null;
    const o = opts || {};
    const f = safe(() => G.fire.ignite({ x: pos.x, y: Number.isFinite(pos.y) ? pos.y : groundY(pos.x, pos.z), z: pos.z }, { size: o.size || 1.4, duration: o.duration || 240, quiet: true }), 'fire');
    if (!f) return null;
    const rec = { type: 'misfire', fire: f, pos: { x: pos.x, y: pos.y, z: pos.z }, alive: true };
    return this.track(key, rec, 'fire');
  }

  _dispose(r) {
    const e = r.e;
    const P = G.player;
    safe(() => {
      switch (r.kind) {
        case 'vehicle':
        case 'ai': {
          if (P && P.vehicle === e) {
            // never pull the car from under the player: hand it to the normal lifecycle
            e.persistent = false;
            e.missionKey = null;
            if (e.ai && e.ai.detach && r.kind === 'ai') e.ai.detach();
            return;
          }
          // passengers that belong to the mission leave first (despawned with their own record)
          if (r.kind === 'ai' && G.traffic && G.traffic.remove) G.traffic.remove(e);
          else if (G.vehicles) G.vehicles.despawn(e);
          e._despawned = true;
          return;
        }
        case 'npc': {
          if (e.vehicle && e.exitVehicle) e.exitVehicle({ instant: true });
          if (G.npcs && G.npcs.despawn) G.npcs.despawn(e);
          e._despawned = true;
          return;
        }
        case 'item':
          e.dispose();
          return;
        case 'struct':
          if (typeof e.dispose === 'function') e.dispose();
          else if (G.entities) G.entities.remove(e);
          return;
        case 'fire':
          if (G.fire && G.fire.extinguish) G.fire.extinguish(e.fire);
          e.alive = false;
          return;
        case 'mesh':
          if (e.dispose) e.dispose();
          else if (e.parent) e.parent.remove(e);
          return;
        default:
          if (e && typeof e.dispose === 'function') e.dispose();
      }
    }, 'dispose:' + r.kind);
  }

  // ---- markers / HUD ------------------------------------------------------------------------------

  mark(id, opts) {
    const mid = 'mis_' + id;
    if (G.ui && G.ui.marker && G.ui.marker.add) safe(() => G.ui.marker.add(Object.assign({ id: mid }, opts)), 'mark');
    this.markers.add(mid);
    return mid;
  }

  unmark(id) {
    const mid = String(id).indexOf('mis_') === 0 ? id : 'mis_' + id;
    if (G.ui && G.ui.marker && G.ui.marker.remove) safe(() => G.ui.marker.remove(mid), 'unmark');
    this.markers.delete(mid);
  }

  blip(id, opts) {
    const bid = 'mis_' + id;
    if (G.ui && G.ui.minimap && G.ui.minimap.addBlip) safe(() => G.ui.minimap.addBlip(Object.assign({ id: bid, edge: true }, opts)), 'blip');
    this.blips.add(bid);
    return bid;
  }

  unblip(id) {
    const bid = String(id).indexOf('mis_') === 0 ? id : 'mis_' + id;
    if (G.ui && G.ui.minimap && G.ui.minimap.removeBlip) safe(() => G.ui.minimap.removeBlip(bid), 'unblip');
    this.blips.delete(bid);
  }

  dest(pos, opts) {
    this.destPos = pos || null;
    if (G.markers && G.markers.destination) safe(() => G.markers.destination(pos ? { x: pos.x, y: Number.isFinite(pos.y) ? pos.y : groundY(pos.x, pos.z), z: pos.z } : null, opts), 'dest');
  }

  clearMarks() {
    for (const id of Array.from(this.markers)) this.unmark(id);
    for (const id of Array.from(this.blips)) this.unblip(id);
    this.dest(null);
  }

  setObjective(text, sub) {
    const t = text || '';
    const s = sub || '';
    if (t === this.objText && s === this.objSub) return;
    this.objText = t;
    this.objSub = s;
    if (this.objHold > 0) return;
    if (G.ui && G.ui.objective) safe(() => G.ui.objective(t || null, s ? { sub: s } : undefined), 'objective');
  }

  /** say(who, text, seconds) — non-blocking subtitle line */
  say(who, text, dur) {
    const c = CHARS[who];
    const speaker = c ? c.name : who || '';
    if (G.ui && G.ui.subtitle) safe(() => G.ui.subtitle(text, { speaker, duration: dur || Math.min(7, 2.2 + String(text).length * 0.09) }), 'say');
    if (G.audio && c && c.voice) G.audio.play(c.voice, { volume: 0.35 });
  }

  /** talk(lines) → Promise — modal dialog lines [[who, text, {choices}]...]; the run waits. */
  talk(lines) {
    if (!lines || !lines.length || !G.ui || !G.ui.dialog) return Promise.resolve(-1);
    this.waiting = true;
    const self = this;
    let i = 0;
    let lastPick = -1;
    const nextLine = () => {
      if (self.ended || i >= lines.length) return Promise.resolve(lastPick);
      const ln = lines[i++];
      const who = ln[0];
      const c = CHARS[who];
      const opts = {
        speaker: c ? c.name : who === 'you' ? 'あなた' : who || '',
        portrait: c ? c.portrait : who === 'you' ? '私' : '',
        color: c ? c.color : '#9aa3b8',
        title: c ? c.title : '',
        text: typeof ln[1] === 'function' ? ln[1](self) : ln[1],
      };
      if (ln[2] && ln[2].choices) opts.choices = ln[2].choices;
      self.sys._dialogOpen = true;
      const p = safe(() => G.ui.dialog(opts), 'dialog');
      return Promise.resolve(p).then((idx) => {
        self.sys._dialogOpen = false;
        lastPick = idx;
        return nextLine();
      });
    };
    return nextLine().then((pick) => {
      self.waiting = false;
      return pick;
    }, () => {
      self.waiting = false;
      self.sys._dialogOpen = false;
      return -1;
    });
  }

  // ---- step machine --------------------------------------------------------------------------------

  /** begin(index) — start at step `index` (0, or a checkpoint when retrying) */
  begin(index) {
    const start = index > 0 ? index : 0;
    this.restoring = start > 0;
    safe(this.def.setup, 'setup:' + this.def.id, this);
    if (this.restoring) {
      // run the setup of every step before the checkpoint that persists entities
      for (let i = 0; i < start; i++) {
        const s = this.steps[i];
        if (s && s.persist && (!s.when || s.when(this))) safe(s.setup, 'setup:' + (s.id || i), this);
      }
    }
    this.goStep(start);
  }

  goStep(i) {
    if (this.ended) return;
    let idx = i;
    while (idx < this.steps.length) {
      const s = this.steps[idx];
      if (!s || (typeof s.when === 'function' && !safe(s.when, 'when', this))) {
        idx++;
        continue;
      }
      break;
    }
    if (idx >= this.steps.length) {
      if (typeof this.onFinish === 'function') this.onFinish(this);
      else this.sys.complete();
      return;
    }
    this.startStep(idx);
  }

  startStep(idx) {
    const step = this.steps[idx];
    this.stepIndex = idx;
    this.step = step;
    this.stepTime = 0;
    this.chatterI = 0;
    this.detect = 0;
    this.ob = null;
    this.st = null;
    this.guardT = {};
    if (this.kind !== 'job') G.events.emit('mission:step', { mission: this.def, index: idx, step });
    if (step.checkpoint && !this.restoring) this.snapCheckpoint(idx);
    else if (step.checkpoint) this.checkpoint = idx;
    safe(step.setup, 'setup:' + (step.id || idx), this);
    this.stepLimit = typeof step.time === 'function' ? Number(safe(step.time, 'time', this)) || 0 : Number(step.time) || 0;
    if (this.restoring) {
      this.restoring = false;
      this.placePlayer(step);
    }
    const go = () => {
      if (this.ended || this.step !== step) return;
      const OBJ = this.sys.objectives;
      const ob = OBJ[step.type || 'talk'] || OBJ.talk;
      // a step whose label is a function gets a resolved view (objective types read step.label)
      const view = typeof step.label === 'function' ? Object.assign({}, step, { label: String(safe(step.label, 'label', this) || '') }) : step;
      this.ob = ob;
      this.st = { t: 0, step: view };
      safe(ob.start, 'obStart:' + step.type, this, this.st, view);
      if (this.ended || this.step !== step) return;
      this.refreshObjective(true);
    };
    if (step.talk && step.talk.length) this.talk(step.talk).then(go);
    else go();
  }

  snapCheckpoint(idx) {
    this.checkpoint = idx;
    const P = G.player;
    const ref = playerRef();
    const v = P && P.vehicle;
    this.cpSnap = {
      x: ref ? ref.x : 0,
      y: ref ? ref.y : 0,
      z: ref ? ref.z : 0,
      yaw: v ? Number(v.yaw) || 0 : P ? Number(P.yaw) || 0 : 0,
      vehKey: v && v.missionKey && v._misRun === this.id ? v.missionKey : null,
      vehDef: v && v.def ? v.def.id : null,
      // the vehicle itself (any vehicle, e.g. the starter car): reused on retry while it is usable
      veh: v || null,
      vehHealth: v && Number.isFinite(v.health) ? v.health : null,
      vars: JSON.parse(JSON.stringify(this.vars, (k, val) => (val && typeof val === 'object' && (val.isVector3 || val.type) ? undefined : val))),
    };
  }

  /** after a checkpoint restart: put the player where the checkpoint was reached */
  placePlayer(step) {
    const P = G.player;
    if (!P) return;
    let sp = typeof step.respawn === 'function' ? safe(step.respawn, 'respawn', this) : null;
    const snap = this.cpSnap;
    if (!sp && snap) sp = { x: snap.x, z: snap.z, y: snap.y, yaw: snap.yaw, vehicle: snap.vehKey, vehDef: snap.vehDef, ref: snap.veh, health: snap.vehHealth };
    if (!sp) return;
    if (P.vehicle) safe(() => P.exitVehicle({ instant: true }), 'cpExit');
    let v = sp.vehicle ? this._alive(sp.vehicle) : null;
    // the vehicle the player sat in at the checkpoint (not a mission vehicle, e.g. the starter
    // car): move it back instead of spawning a second one on top of it
    if (!v && sp.ref && cpUsable(sp.ref)) {
      v = sp.ref;
      v.locked = false;
      if (v.onFire || (Number.isFinite(sp.health) && Number.isFinite(v.health) && v.health < sp.health)) safe(() => v.repair(), 'cpRepair');
      // a mission vehicle released at the failure (the player sat in it) is this run's again
      if (sp.vehicle) {
        v.persistent = true;
        v.missionKey = sp.vehicle;
        this.track(sp.vehicle, v, 'vehicle');
      }
    }
    // nothing may stand on the pose: wrecks / leftovers are removed, parked cars pushed aside
    if (sp.vehDef || v) this._clearSpot(sp, v);
    if (!v && sp.vehDef) v = this.vehicle(sp.vehicle || '_cpveh', sp.vehDef, { x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw });
    if (G.chunks && G.chunks.ensureLoadedAround) safe(() => G.chunks.ensureLoadedAround(sp.x, sp.z), 'cpLoad');
    if (v) {
      safe(() => v.setTransform(sp.x, (Number.isFinite(sp.y) ? sp.y : groundY(sp.x, sp.z)) + 0.4, sp.z, sp.yaw || 0), 'cpMove');
      safe(() => P.enterVehicle(v, 0, { instant: true, force: true }), 'cpEnter');
    } else {
      safe(() => P.teleport(sp.x, NaN, sp.z, sp.yaw || 0), 'cpTeleport');
    }
  }

  /** _clearSpot(sp, keep) — frees 5.5 m (a car length + margin) around a checkpoint pose before a vehicle is put there */
  _clearSpot(sp, keep) {
    const V = G.vehicles;
    const L = V && V.list;
    if (!L || !L.length) return;
    const P = G.player;
    const R = 5.5;
    const hit = [];
    for (let i = 0; i < L.length; i++) {
      const u = L[i];
      if (!u || u === keep || u === (P && P.vehicle) || !u.pos) continue;
      const dx = u.pos.x - sp.x;
      const dz = u.pos.z - sp.z;
      if (dx * dx + dz * dz < R * R) hit.push(u);
    }
    if (!hit.length) return;
    const yaw = Number(sp.yaw) || 0;
    // sideways (perpendicular to the checkpoint heading)
    const sx = Math.cos(yaw);
    const sz = -Math.sin(yaw);
    let side = 0;
    for (const u of hit) {
      const busy = !!u.driver || (Array.isArray(u.passengers) && u.passengers.some((x) => !!x));
      if (busy) continue;
      let own = null;
      for (const r of this.ents.values()) if (r.e === u) own = r;
      const dead = u.wrecked || u.alive === false;
      if (own && (dead || own.key === '_cpveh')) {
        this.ents.delete(own.key);
        this._dispose(own);
      } else if (!own && (dead || !u.persistent)) {
        safe(() => V.despawn(u), 'cpClear');
        u._despawned = true;
      } else {
        // a persistent / mission car: parked beside the pose, never deleted
        const n = side++;
        const k = (n % 2 === 0 ? 1 : -1) * (6.5 + 2 * Math.floor(n / 2));
        const x = sp.x + sx * k;
        const z = sp.z + sz * k;
        safe(() => u.setTransform(x, groundY(x, z) + 0.4, z, yaw), 'cpAside');
      }
    }
  }

  /** finishStep() — the objective is met */
  finishStep() {
    const step = this.step;
    if (!step || this.ended) return;
    const ob = this.ob;
    this.ob = null;
    safe(ob && ob.end, 'obEnd:' + step.type, this, this.st, this.st ? this.st.step : step);
    if (step.bonus > 0) this.vars._stepBonus = (this.vars._stepBonus || 0) + step.bonus;
    safe(step.onDone, 'onDone:' + (step.id || this.stepIndex), this);
    if (this.ended) return;
    if (step.say) this.say(step.say[0], step.say[1]);
    const next = this.stepIndex + 1;
    this.step = null;
    if (step.after && step.after.length) {
      this.step = { type: 'wait', _after: true };
      this.talk(step.after).then(() => {
        if (!this.ended) this.goStep(next);
      });
    } else this.goStep(next);
  }

  /** skipStep() — optional step given up (time out) */
  skipStep() {
    const step = this.step;
    if (!step) return;
    safe(this.ob && this.ob.end, 'obEnd', this, this.st, step);
    this.ob = null;
    const next = this.stepIndex + 1;
    this.step = null;
    this.goStep(next);
  }

  /** tick(dt) → fail reason string | null (called by the system at 60 Hz) */
  tick(dt) {
    if (this.ended) return null;
    if (this.objHold > 0) {
      this.objHold -= dt;
      if (this.objHold <= 0 && this.objText && G.ui && G.ui.objective) {
        const s = this.objSub;
        safe(() => G.ui.objective(this.objText, s ? { sub: s } : undefined), 'objective');
      }
    }
    if (this.waiting || this.sys._dialogOpen) return null;
    this.elapsed += dt;
    if (this.kind === 'legacy') return null;
    const step = this.step;
    if (!step || !this.ob) return null;
    this.stepTime += dt;
    this.st.t += dt;
    // fail guards (mission-wide and per step)
    const g = this.checkGuards(this.def.guards, dt, 'm') || this.checkGuards(step.guards, dt, 's');
    if (g) return g;
    // time limits
    if (this.stepLimit > 0 && this.stepTime >= this.stepLimit) {
      if (step.optional) {
        this.skipStep();
        return null;
      }
      return step.timeFail || '時間切れ';
    }
    if (this.def.timeLimit > 0 && this.elapsed >= this.def.timeLimit) return '時間切れ';
    // stealth
    if (step.stealth && this.stealthOff !== step) {
      const r = this.stealthTick(step.stealth, dt);
      if (r) return r;
    }
    // chatter
    if (step.chatter && this.chatterI < step.chatter.length) {
      const c = step.chatter[this.chatterI];
      if (this.stepTime >= c[0]) {
        this.chatterI++;
        this.say(c[1], c[2]);
      }
    }
    const r = safe(this.ob.update, 'obUpdate:' + step.type, this, this.st, dt);
    if (this.ended || this.step !== step) return null;
    if (r === true) {
      this.finishStep();
      return null;
    }
    if (typeof r === 'string' && r) {
      if (step.optional) {
        this.skipStep();
        return null;
      }
      return r;
    }
    this.subT -= dt;
    if (this.subT <= 0) {
      this.subT = 0.25;
      this.refreshObjective(false);
    }
    return null;
  }

  refreshObjective() {
    const step = this.step;
    if (!step || !this.ob) return;
    let text = typeof step.text === 'function' ? safe(step.text, 'text', this) : step.text;
    if (!text && this.ob.text) text = safe(this.ob.text, 'obText', this, this.st, this.st.step);
    const parts = [];
    if (this.stepLimit > 0) parts.push('残り ' + fmtTime(this.stepLimit - this.stepTime));
    else if (this.def.timeLimit > 0) parts.push('残り ' + fmtTime(this.def.timeLimit - this.elapsed));
    const pr = this.ob.progress ? safe(this.ob.progress, 'obProgress', this, this.st, this.st.step) : '';
    if (pr) parts.push(pr);
    if (step.stealth && this.detect > 0.02) parts.push('警戒 ' + Math.round(this.detect * 100) + '%');
    if (step.optional) parts.unshift('任意');
    this.setObjective(text || '', parts.join(' ・ '));
  }

  /**
   * guards: [{alive: key, reason}, {near: key, dist, time, reason}, {wanted: n, reason},
   * {inVehicle: key, time, reason}, fn(run) → reason | null]
   */
  checkGuards(list, dt, tag) {
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      if (typeof g === 'function') {
        const r = safe(g, 'guard', this);
        if (r) return r;
        continue;
      }
      if (g.when && !safe(g.when, 'guardWhen', this)) continue;
      const id = tag + i;
      if (g.alive) {
        const r = this.ents.get(g.alive);
        if (r && isDown(r.e)) return g.reason || (r.kind === 'npc' ? '守るべき人がやられた' : '車が壊された');
      }
      if (g.near) {
        const e = this.get(g.near);
        const ref = playerRef();
        if (e && !Array.isArray(e) && e.pos && ref) {
          const far = d2(e.pos, ref) > (g.dist || 150);
          this.guardT[id] = far ? (this.guardT[id] || 0) + dt : 0;
          if (this.guardT[id] > (g.time || 8)) return g.reason || '離れすぎた';
          if (far && this.guardT[id] > 0.1 && this.guardT[id] < dt * 1.5) this.say('', g.warn || '戻れ! 離れすぎている', 3);
        }
      }
      if (g.wanted && G.police && G.police.level >= g.wanted) return g.reason || '警察に目をつけられた';
      if (g.inVehicle) {
        const v = this.get(g.inVehicle);
        const out = !G.player || !v || G.player.vehicle !== v;
        this.guardT[id] = out ? (this.guardT[id] || 0) + dt : 0;
        if (out && this.guardT[id] > 0.1 && this.guardT[id] < dt * 1.5) this.say('', g.warn || '車に戻れ!', 3);
        if (this.guardT[id] > (g.time || 25)) return g.reason || '車を放置した';
      }
    }
    return null;
  }

  /**
   * stealth: {group, view = 17, cone = 0.85 (half angle rad), fill = 1.4 s, reason, onSpotted(run)}
   * Guards (NPCs of `group`) see the player within `view` m inside their facing cone with line of
   * sight (crouching halves the distance); the meter fills, then the mission fails (or onSpotted).
   */
  stealthTick(cfg, dt) {
    this.stealthT -= dt;
    if (this.stealthT > 0) return null;
    this.stealthT = 0.1;
    const P = G.player;
    if (!P) return null;
    const list = this.group(cfg.group);
    let seen = 0;
    const night = G.sky && G.sky.nightFactor > 0.5 ? 0.75 : 1;
    const crouch = P.crouching || P.crouched ? 0.55 : 1;
    const view = (cfg.view || 17) * night * crouch;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (!n || n.alive === false || n.state === 'ragdoll' || n.state === 'dead' || n.state === 'cower') continue;
      const dx = P.pos.x - n.pos.x;
      const dz = P.pos.z - n.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > view) continue;
      const yaw = Number(n.yaw) || 0;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const cos = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
      if (d > 3 && cos < Math.cos(cfg.cone || 0.85)) continue;
      // line of sight
      if (G.physics && G.physics.raycast && d > 2) {
        const o = { x: n.pos.x, y: n.pos.y + 1.6, z: n.pos.z };
        const t = { x: P.pos.x - o.x, y: P.pos.y + 1.2 - o.y, z: P.pos.z - o.z };
        const L = Math.hypot(t.x, t.y, t.z) || 1;
        const G2 = G.physics.GROUPS;
        const hit = safe(() => G.physics.raycast(o, { x: t.x / L, y: t.y / L, z: t.z / L }, L - 0.4, { groups: G2 ? G2.STATIC | G2.TERRAIN : undefined }), 'losRay');
        if (hit && hit.distance < L - 0.6) continue;
      }
      seen = Math.max(seen, 1 - d / (view + 1) + 0.35);
    }
    if (seen > 0) this.detect = Math.min(1, this.detect + (0.1 * seen) / (cfg.fill || 1.4) * 2.2);
    else this.detect = Math.max(0, this.detect - 0.05);
    if (this.detect >= 1) {
      if (typeof cfg.onSpotted === 'function') {
        this.detect = 0;
        safe(cfg.onSpotted, 'onSpotted', this);
        this.stealthOff = this.step;
        this.stealthBlown = cfg.group;
        return null;
      }
      return cfg.reason || '見つかってしまった';
    }
    return null;
  }

  /** debug: make the current step happen (mission bots / tests) */
  bot() {
    if (this.ended) return false;
    if (this.waiting || this.sys._dialogOpen) {
      if (G.ui && G.ui.activeDialog) {
        const pick = this.step && this.step.type === 'choice' ? this.botChoice || 0 : 0;
        G.ui.activeDialog.choose(pick);
      }
      return true;
    }
    if (!this.step || !this.ob) return false;
    // a blown stealth step is a firefight: the bot defends itself like a player would (drops the
    // guards that turned on it) instead of finishing this and the next objectives in their volley
    if (this.stealthBlown) this._botDefend(this.stealthBlown);
    if (this.ob.bot) safe(this.ob.bot, 'bot:' + this.step.type, this, this.st, this.st.step);
    return true;
  }

  _botDefend(key) {
    const P = G.player;
    if (!P || !G.combat || !G.combat.dealDamage) return;
    for (const e of this.group(key)) {
      if (!e || isDown(e) || e.target !== P) continue;
      safe(() => G.combat.dealDamage(e, 5000, { type: 'melee', instigator: P, source: P, zone: 'head' }), 'botDefend');
    }
  }

  botMove(x, z, o) {
    botMove(x, z, o);
  }

  /** cleanup() — removes every tracked entity, marker, blip and the objective */
  cleanup() {
    safe(this.ob && this.ob.end, 'obEnd', this, this.st, this.step);
    this.ob = null;
    for (const r of Array.from(this.ents.values())) this._dispose(r);
    this.ents.clear();
    this.groups.clear();
    this.clearMarks();
    this.setObjective('', '');
    if (G.ui && G.ui.objective) safe(() => G.ui.objective(null), 'objClear');
    if (G.ui && G.ui.subtitle) safe(() => G.ui.subtitle(null), 'subClear');
  }
}
