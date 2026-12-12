// MUGEN CITY — reusable AI driver (G.aiDrivers, ARCHITECTURE §15). Module `traffic`.
//
//   G.aiDrivers.attach(vehicle, {mode, target, speedFactor, aggression, persona, siren, rail,
//                                lane, s, dest, route, onArrive, force, tactic, checkpoints}) → driver
//   driver.setMode(mode, target?, opts?), setTarget(t), setDest(x, z, opts), stopAt(p, wait, cb),
//          setTactic(t), pullOver(sec), panic(from, sec), detach()
//
// The driver only writes `vehicle.setControls(...)` (physics) or `vehicle.setRailTransform(...)`
// (cheap far traffic) — it never touches the body, so every class controller works with it.
// Lane following: pure pursuit from the rear axle along lanes + intersection connectors
// (trf_path.js), speed from the limits / curvature (braking points) / leaders (IDM gaps),
// signals, stop / yield / priority rules with gap acceptance, LEFT-hand traffic, lane changes,
// overtaking, pedestrians, obstacles, sirens, recovery. See docs/api/traffic.md.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { PathCursor, PathSamples, laneOf, connector, turnOf, projectPoly, polyPoint } from './trf_path.js';
import { PERSONAS, personaOf } from './trf_persona.js';
import { reactTick, onStimulus, onCollision, reactLabel, startRage } from './trf_react.js';
import { occupantsTick, releaseOccupants, occupantsGlobalTick } from './trf_occupants.js';

const MODES = ['cruise', 'flee', 'pursue', 'goto', 'park', 'race', 'ram', 'escort', 'follow', 'stop', 'bus', 'taxi'];
const LANE_MODES = { cruise: 1, flee: 1, goto: 1, race: 1, escort: 1, follow: 1, bus: 1, taxi: 1, park: 1, stop: 1 };
const drivers = [];
const warned = new Set();

// shared temps (no allocations in the tick)
const ctl = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
const _p = { x: 0, y: 0, z: 0, dx: 0, dz: 1, end: false, el: null, s: 0, lane: null };
const _q = { x: 0, y: 0, z: 0, dx: 0, dz: 1, end: false, el: null, s: 0, lane: null };
const _loc = { i: 0, d: 0, lat: 0 };
const _pr = { s: 0, lat: 0, dist: 0 };
const _ents = [];
const _rayO = { x: 0, y: 0, z: 0 };
const _rayD = { x: 0, y: 0, z: 0 };
const _near = { lane: null, s: 0, dist: 0, x: 0, y: 0, z: 0 };
const _byDist = [];
let rayOpts = null;
let nextId = 1;

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function now() {
  return G.time ? G.time.game : 0;
}

function playerPos() {
  return G.player && G.player.pos ? G.player.pos : null;
}

/** true when lane `c` only continues by turning around (a dead-end street) or not at all */
function deadEndLane(c) {
  const nx = c.next;
  if (!nx || !nx.length) return true;
  const t = c.turns;
  if (!t || !t.length) return false;
  for (let i = 0; i < t.length; i++) if (t[i] !== 'uturn') return false;
  return true;
}

function sameCarriageway(a, b) {
  return !!a && !!b && a.segment === b.segment && a.dir === b.dir;
}

function nodeById(id) {
  const nodes = G.roads && G.roads.nodes;
  if (!nodes || id === undefined || id === null) return null;
  const n = nodes[id];
  return n && n.id === id ? n : null;
}

/** IDM acceleration for speed v, desired v0, gap (m, Infinity = free), closing speed dv */
function idm(v, v0, gap, dv, P, aMax, bComf, s0) {
  let acc;
  if (v0 > 0.2) {
    const r = v / v0;
    const r2 = r * r;
    acc = aMax * (1 - r2 * r2);
  } else acc = v > 0.05 ? -bComf : -0.5; // asked to stand still: comfortable stop, then hold
  if (gap < 400) {
    const sStar = (s0 !== undefined ? s0 : P.s0) + Math.max(0, v * P.T + (v * dv) / (2 * Math.sqrt(aMax * bComf)));
    const g = gap > 0.1 ? gap : 0.1;
    const k = sStar / g;
    acc -= aMax * k * k;
  }
  return acc < -12 ? -12 : acc;
}

/** quick frustum test used for despawns / hopeless recoveries (camera owned by the renderer) */
export function isVisible(pos, radius) {
  return aiDrivers._visible(pos, radius || 3);
}

class Driver {
  constructor(vehicle, o) {
    this.id = nextId++;
    this.vehicle = vehicle;
    this.active = true;
    this.mode = 'cruise';
    this.target = null;
    this.opts = o;
    this.speedFactor = o.speedFactor > 0 ? o.speedFactor : 1;
    this.aggression = o.aggression >= 0 ? Math.min(1, o.aggression) : 0.3;
    this.force = !!o.force;
    this.persona = PERSONAS[o.persona] ? o.persona : vehicle && vehicle.def && vehicle.def.flags && vehicle.def.flags.emergency ? 'pro' : 'calm';
    this.P = personaOf(this.persona);
    this.tactic = o.tactic || null;
    this.arrived = false;
    this.ambient = !!o.ambient;
    this.railAllowed = o.rail !== false;
    this.emergency = !!o.siren;
    this.cur = new PathCursor();
    this.cur.picker = this;
    this.S = new PathSamples(30);
    // route / destination
    this.dest = null;
    this.route = null;
    this.routeIdx = 0;
    this.routeT = -99;
    this.pathPending = false;
    this.mandLC = null;
    /** seconds stopped at a lane end for a mandatory change; the lane given up on (see _laneChange) */
    this.lcWaitT = 0;
    this._lcGiveUp = null;
    this._cyc = false;
    this.goal = null;
    this.stopPoint = null;
    this.stopWait = 0;
    this.stopCb = null;
    this.onArrive = typeof o.onArrive === 'function' ? o.onArrive : null;
    this.checkpoints = null;
    this.cpIdx = 0;
    this.onCheckpoint = null;
    this.lap = 0;
    // geometry
    const def = vehicle && vehicle.def ? vehicle.def : { dims: { length: 4.5, width: 1.8, wheelbase: 2.7 }, maxSpeed: 40, braking: 8, class: 'car' };
    const dims = def.dims || {};
    let rz = 0;
    let fz = 0;
    let nr = 0;
    let nf = 0;
    const wh = vehicle && vehicle.model && vehicle.model.wheels;
    if (wh && wh.length) {
      for (let i = 0; i < wh.length; i++) {
        const w = wh[i];
        if (!w.pos) continue;
        if (w.front) {
          fz += w.pos.z;
          nf++;
        } else {
          rz += w.pos.z;
          nr++;
        }
      }
    }
    const wb = dims.wheelbase || (dims.length || 4.5) * 0.6;
    this.rearZ = nr ? rz / nr : -wb / 2;
    this.frontZ = nf ? fz / nf : wb / 2;
    if (this.frontZ - this.rearZ < 0.8) {
      this.rearZ = -wb / 2;
      this.frontZ = wb / 2;
    }
    this.wb = this.frontZ - this.rearZ;
    this.halfLen = (dims.length || 4.5) / 2;
    this.halfW = (dims.width || 1.8) / 2;
    /** rear axle → front bumper */
    this.frontOff = this.halfLen - this.rearZ;
    this.cls = def.class;
    this.slow = (def.maxSpeed || 40) < 24;
    this.bicycle = def.class === 'bicycle';
    this.heavy = def.class === 'truck' || def.class === 'bus';
    /** long vehicles (buses, trucks, trailers): wider turns, longer recoveries */
    this.long = this.heavy || (dims.length || 4.5) > 7;
    /** tracked / skid-steer armour (tank, apc): pivot turns instead of reversing */
    this.tracked = def.class === 'tank';
    /** three-point-turn state (null when not turning round) */
    this.kturn = null;
    this.grade = 0;
    /** tracked: pivot-in-place timer / direction (+1 left) and whether it pivots now */
    this.pivotT = 0;
    this.pivotDir = 1;
    this.pivoting = false;
    this.aMax = clamp(Math.min(this.P.a, (def.accel || 3) * 0.8), 0.6, 6);
    this.bComf = clamp(Math.min(this.P.b, (def.braking || 8) * 0.45), 1, 6);
    // dynamic state
    this.lod = vehicle && vehicle.mode === 'rail' ? 'rail' : 'physics';
    this.railSpeed = vehicle ? Math.max(0, vehicle.speed || 0) : 0;
    this.speed = 0;
    this.vDes = 0;
    this.vLimit = 13;
    this.leadGap = Infinity;
    this.leadV = 0;
    this.lead = null;
    this.leadKind = 0; // 0 none, 1 vehicle, 2 character, 3 obstacle
    this.stopGap = Infinity;
    this.stopKind = '';
    this.acc = 0;
    this.thrI = 0;
    this.latOff = 0;
    this.latGoal = 0;
    this.latRate = 1.2;
    this.latErr = 0;
    this.offPath = 0;
    this.lcT = 0;
    this.lcCool = 2 + Math.random() * 4;
    this.thinkT = Math.random() * 0.1;
    this.distP = 0;
    this.distCam = 0;
    this.wantPhys = true;
    this.stuckT = 0;
    this.recT = 0;
    this.recSteer = 0;
    this.recTries = 0;
    this.recWindow = 0;
    this.flipT = 0;
    this.hopeless = false;
    this.waitT = 0;
    this.holdT = 0;
    this.stopHoldT = 0;
    this._thinkDt = 0.1;
    this.blockedT = 0;
    this.blockKind = 0;
    this.blockT = 0;
    this.blockEnt = null;
    this.blockPos = null;
    this.honkT = 0;
    this.approach = null; // lane id of the junction approach the decisions below belong to
    this.yellowGo = false;
    this.redGo = false;
    this._telConn = false;
    this._telLane = -1;
    this.sirenLat = false;
    this.stillT = 0;
    this.queueT = 0;
    this.mutualT = 0;
    this.ignoreT = 0;
    this.ignoreLead = null;
    this.pushT = 0;
    /** progress watch: seconds wanting to go + where that window started (see the drive tick) */
    this.progT = 0;
    this.progX = 0;
    this.progZ = 0;
    this.hopeT = 0;
    this.blockT = 0;
    this.blockEnt = null;
    this.blockPos = null;
    this.stopDone = false;
    this.arrivalT = 0;
    this.committed = false;
    this.dirLC = 0;
    this.indicator = 0;
    this.pullT = 0;
    this.pullFrom = null;
    this.pullSrc = { x: 0, y: 0, z: 0 };
    this.threat = { x: 0, y: 0, z: 0 };
    this.threatEnt = null;
    this.fleeT = 0;
    this.react = null;
    this.reactT = 0;
    this.reactData = null;
    this.prevMode = 'cruise';
    this.direct = false;
    this.dTarget = { x: 0, y: 0, z: 0 };
    this.dSpeed = 0;
    this.dStop = 0;
    this.age = 0;
    this.rayT = Math.random() * 0.3;
    this._probeIdx = 0;
    this._obst = new Float64Array([Infinity, Infinity, Infinity, Infinity, Infinity, Infinity]);
    /** lateral position (path frame) of each probe's last hit */
    this._obLat = new Float64Array(6);
    /** small-obstacle dodge: seconds left holding the dodge offset */
    this.dodgeT = 0;
    this.dodging = false;
    /** last contact point (from vehicle:collision) for recoveries */
    this._hitX = 0;
    this._hitZ = 0;
    this._hitT = -99;
    this.rerouted = false;
    this.obstGap = Infinity;
    this.busT = 0;
    this.busLast = null;
    this.taxiT = 30 + Math.random() * 60;
    this.rubberT = 0;
    this._honkBack = 0;
    this.occ = null; // occupant bookkeeping (trf_occupants)
    this.onHopeless = typeof o.onHopeless === 'function' ? o.onHopeless : null;
    this.sawRed = false;
    this.redAtDecision = false;
    /** debugging: the vehicle this driver last gave way to at a junction, and why */
    this.yieldTo = null;
    this.yieldWhy = '';
    if (vehicle) vehicle.ai = this;
  }

  // ---- public API --------------------------------------------------------------------------------

  setMode(mode, target, opts) {
    if (MODES.indexOf(mode) < 0) {
      if (!warned.has(mode)) {
        warned.add(mode);
        console.warn('[MUGEN] aiDrivers: unknown mode "' + mode + '" (cruise used)');
      }
      mode = 'cruise';
    }
    const o = opts || {};
    if (mode !== this.mode) this.prevMode = this.mode;
    this.mode = mode;
    this.arrived = false;
    this.direct = false;
    this.kturn = null;
    if (target !== undefined) this.target = target;
    if (o.aggression >= 0) this.aggression = Math.min(1, o.aggression);
    if (o.speedFactor > 0) this.speedFactor = o.speedFactor;
    if (o.tactic) this.tactic = o.tactic;
    if (typeof o.onArrive === 'function') this.onArrive = o.onArrive;
    if (mode === 'goto') {
      const t = this.target;
      const p = t ? t.pos || t : null;
      if (p && Number.isFinite(p.x)) this.setDest(p.x, p.z, o);
    } else if (mode === 'race') {
      const cps = o.checkpoints || (Array.isArray(target) ? target : null);
      if (cps) this.setCheckpoints(cps, o);
    } else if (mode === 'flee') {
      const t = this.target;
      const p = t ? t.pos || t : null;
      if (p && Number.isFinite(p.x)) {
        this.threat.x = p.x;
        this.threat.z = p.z;
      }
      this.threatEnt = t && t.pos ? t : null;
      this.fleeT = o.duration > 0 ? o.duration : 40;
    } else if (mode !== 'pursue' && mode !== 'escort' && mode !== 'follow') {
      this.route = null;
      this.dest = null;
    }
    if (mode === 'park' && o.spot) this.parkSpot = o.spot;
    if (mode !== 'park') this.parkSpot = null;
    this.cur.replan();
  }

  setTarget(target) {
    this.target = target || null;
    this.arrived = false;
    if (this.mode === 'goto' && target) {
      const p = target.pos || target;
      if (Number.isFinite(p.x)) this.setDest(p.x, p.z);
    }
  }

  setTactic(t) {
    this.tactic = t || null;
  }

  /** setDest(x, z, {onArrive}) — route to a destination (A* through the path queue) */
  setDest(x, z, opts) {
    if (!this.dest) this.dest = { x: 0, z: 0 };
    this.dest.x = x;
    this.dest.z = z;
    this.goal = this.dest;
    this.arrived = false;
    if (opts && typeof opts.onArrive === 'function') this.onArrive = opts.onArrive;
    this.route = null;
    aiDrivers.requestPath(this, x, z);
  }

  /** setCheckpoints([{x, z}], {loops, onCheckpoint}) — race route */
  setCheckpoints(cps, opts) {
    this.checkpoints = cps;
    this.cpIdx = 0;
    this.lap = 0;
    this.loops = opts && opts.loops > 0 ? opts.loops : 1;
    this.onCheckpoint = opts && typeof opts.onCheckpoint === 'function' ? opts.onCheckpoint : null;
    if (cps && cps.length) this.setDest(cps[0].x, cps[0].z);
    if (this.mode === 'race') {
      this.persona = 'racer';
      this.P = PERSONAS.racer;
      this._updateAccel();
    }
  }

  setPersona(id) {
    if (!PERSONAS[id]) return;
    this.persona = id;
    this.P = PERSONAS[id];
    this._updateAccel();
  }

  _updateAccel() {
    const def = this.vehicle && this.vehicle.def;
    if (!def) return;
    this.aMax = clamp(Math.min(this.P.a, (def.accel || 3) * 0.85), 0.6, 7);
    this.bComf = clamp(Math.min(this.P.b, (def.braking || 8) * 0.55), 1, 8);
  }

  /** stopAt({x, z}, waitSeconds, cb) — taxi / bus helper: stop at the point, wait, continue */
  stopAt(p, wait, cb) {
    if (!p) {
      this.stopPoint = null;
      return;
    }
    if (!this._stopP) this._stopP = { x: 0, z: 0 };
    this._stopP.x = p.x;
    this._stopP.z = p.z;
    this.stopPoint = this._stopP;
    this.stopWait = wait > 0 ? wait : 5;
    this.stopHeld = 0;
    this.stopCb = typeof cb === 'function' ? cb : null;
  }

  /** pullOver(seconds) — move to the curb and stop (sirens, police) */
  pullOver(sec, from) {
    this.pullT = Math.max(this.pullT, sec > 0 ? sec : 6);
    if (from && from.pos) {
      this.pullSrc.x = from.pos.x;
      this.pullSrc.z = from.pos.z;
      this.pullFrom = from;
    }
  }

  /** panic(from {x,z} | entity, seconds) — flee from a threat */
  panic(from, sec) {
    const p = from ? from.pos || from : null;
    if (p && Number.isFinite(p.x)) {
      this.threat.x = p.x;
      this.threat.z = p.z;
    }
    this.threatEnt = from && from.pos ? from : null;
    if (this.mode !== 'flee') this.prevMode = this.mode;
    this.mode = 'flee';
    this.fleeT = Math.max(this.fleeT, sec > 0 ? sec : 25);
    this.cur.replan();
  }

  detach() {
    if (!this.active) return;
    this.active = false;
    const i = drivers.indexOf(this);
    if (i >= 0) drivers.splice(i, 1);
    const v = this.vehicle;
    try {
      releaseOccupants(this, false);
    } catch (err) {
      reportError(err, 'aiDrivers', 'releaseOccupants');
    }
    if (v) {
      if (v.ai === this) v.ai = null;
      if (v.alive !== false && v.clearControls) {
        v.autoReverse = true;
        v.autoPromote = true;
        if (v.setIndicator) v.setIndicator(0);
        if (!(v.driver && v.driver.type === 'player')) v.clearControls();
        if (v.mode === 'rail' && v.body && !v.wrecked) v.setMode('physics');
      }
      if (this.emergency && v.sirenOn && v.siren) v.siren(false);
    }
  }

  /** speed (m/s, ≥ 0 forward) used by the AI */
  get curSpeed() {
    return this.lod === 'rail' ? this.railSpeed : this.vehicle ? this.vehicle.speed : 0;
  }

  get laneMode() {
    return !this.direct && LANE_MODES[this.mode] === 1;
  }

  // ---- lane plan ---------------------------------------------------------------------------------

  /** PathCursor picker: next lane after `lane` */
  pickNext(lane) {
    const next = lane.next;
    if (!next || !next.length) return null;
    const lanes = G.roads.lanes;
    // route following (goto / race / pursue-far / escort-far)
    const R = this.route;
    if (R && R.length) {
      let k = -1;
      for (let j = Math.max(0, this.routeIdx - 1); j < R.length && j < this.routeIdx + 8; j++) {
        if (R[j] === lane || sameCarriageway(R[j], lane)) {
          k = j;
          break;
        }
      }
      if (k >= 0) {
        let j = k + 1;
        while (j < R.length && sameCarriageway(R[j], lane)) j++;
        if (j >= R.length) return null; // final carriageway: stop at the goal
        const N = R[j];
        if (next.indexOf(N.id) >= 0) {
          this.mandLC = null;
          return N;
        }
        for (let i = 0; i < next.length; i++) {
          const c = lanes[next[i]];
          if (c && sameCarriageway(c, N)) {
            this.mandLC = null;
            return c;
          }
        }
        // the route turns from a sibling lane: change lanes first
        for (let j2 = k; j2 < j; j2++) {
          const L = R[j2];
          if (L !== lane && L.next && (L.next.indexOf(N.id) >= 0 || L.next.some((id) => sameCarriageway(lanes[id], N)))) {
            this.mandLC = L;
            break;
          }
        }
        if (!this.mandLC) {
          // any sibling that reaches N's carriageway
          const seg = lane.segment;
          const list = lane.dir > 0 ? seg.lanesFwd : seg.lanesBack;
          for (let i = 0; list && i < list.length; i++) {
            const L = list[i];
            if (L !== lane && L.next && L.next.some((id) => sameCarriageway(lanes[id], N))) {
              this.mandLC = L;
              break;
            }
          }
        }
        // (a change already given up on here: take what this lane offers and route again from there)
        if (this.mandLC && this._lcGiveUp === lane) this.mandLC = null;
        if (this.mandLC) return null;
        // unreachable: fall back to a random choice and re-route
        this._needReroute = true;
      } else if (this.dest) this._needReroute = true;
    }
    if (this.mode === 'flee') return this._pickAway(lane);
    return this._pickRandom(lane);
  }

  _pickRandom(lane) {
    const next = lane.next;
    const n0 = next.length;
    const lanes = G.roads.lanes;
    let total = 0;
    const w = _w8;
    const n = Math.min(next.length, 8);
    for (let i = 0; i < n; i++) {
      const c = lanes[next[i]];
      let x = 0;
      if (c && c.traffic !== false) {
        const t = lane.turns ? lane.turns[i] : 'straight';
        x = t === 'straight' ? 3 : t === 'uturn' ? (n === 1 ? 1 : 0.02) : 1.1;
        if (this.slow && c.type === 'expressway') x *= 0.02;
        if (c.type === 'dirt' && !this.offroadOk) x *= 0.15;
        if (c.type === 'alley') x *= this.heavy ? 0.05 : 0.5;
        if (connector(lane, c).bad) x *= 0.001;
        // cruising traffic does not turn into dead-end streets: the turn-around at the end is
        // far tighter than a car's turning circle (it would wedge on the kerb / furniture)
        if (n0 > 1 && deadEndLane(c)) x *= 0.02;
      }
      w[i] = x;
      total += x;
    }
    if (!(total > 0)) return lanes[next[0]] || null;
    let r = Math.random() * total;
    for (let i = 0; i < n; i++) {
      r -= w[i];
      if (r <= 0 && w[i] > 0) return lanes[next[i]];
    }
    return lanes[next[0]] || null;
  }

  _pickAway(lane) {
    const next = lane.next;
    const lanes = G.roads.lanes;
    let best = null;
    let bestD = -1;
    for (let i = 0; i < next.length; i++) {
      const c = lanes[next[i]];
      if (!c || c.traffic === false) continue;
      const e = c.points[c.points.length - 1];
      let d = (e.x - this.threat.x) * (e.x - this.threat.x) + (e.z - this.threat.z) * (e.z - this.threat.z);
      if (lane.turns && lane.turns[i] === 'uturn') d *= 0.2;
      if (connector(lane, c).bad) d *= 0.01;
      if (deadEndLane(c)) d *= 0.05;
      d *= 0.85 + Math.random() * 0.3;
      if (d > bestD) {
        bestD = d;
        best = c;
      }
    }
    return best || lanes[next[0]] || null;
  }

  /** put the cursor on the lane nearest to the vehicle (heading-aware); false when off the network */
  acquire(maxDist) {
    const v = this.vehicle;
    const roads = G.roads;
    if (!roads || !roads.nearestLane) return false;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = v.pos.x + fx * this.rearZ;
    const rz = v.pos.z + fz * this.rearZ;
    const r = roads.nearestLane(rx, rz, maxDist || 30, _near);
    if (!r || !r.lane) return false;
    let lane = r.lane;
    polyPoint(lane, r.s, _p);
    if (_p.dx * fx + _p.dz * fz < -0.2) {
      // opposite carriageway: pick the matching direction lane of the same segment
      const seg = lane.segment;
      const list = seg ? (lane.dir > 0 ? seg.lanesBack : seg.lanesFwd) : null;
      let best = null;
      let bd = Infinity;
      for (let i = 0; list && i < list.length; i++) {
        projectPoly(list[i], rx, rz, 0, _pr, true);
        if (_pr.dist < bd) {
          bd = _pr.dist;
          best = list[i];
        }
      }
      if (best && bd < (maxDist || 30)) lane = best;
    }
    projectPoly(lane, rx, rz, 0, _pr, true);
    this.cur.set(lane, _pr.s);
    this.latOff = clamp(_pr.lat, -4, 4);
    this.routeIdx = 0;
    if (this.route) {
      for (let j = 0; j < this.route.length; j++) if (sameCarriageway(this.route[j], lane)) {
        this.routeIdx = j;
        break;
      }
    }
    return true;
  }

  // ---- perception / decisions (≈10 Hz physics, ≈4 Hz rail) ---------------------------------------

  think(dt) {
    const v = this.vehicle;
    this._thinkDt = dt;
    const pp = playerPos();
    this.distP = pp ? Math.hypot(v.pos.x - pp.x, v.pos.z - pp.z) : 1e9;
    const cam = G.camera;
    this.distCam = cam ? Math.hypot(v.pos.x - cam.position.x, v.pos.z - cam.position.z) : this.distP;
    const speed = Math.max(0, this.curSpeed);
    this.speed = speed;
    // mode logic first (targets, routes, direct steering)
    this._modeThink(dt);
    if (this.kturn) {
      // turning round in moves (_kturnTick drives): no lane logic meanwhile
      this.leadGap = Infinity;
      this.stopGap = Infinity;
      this._lodWanted();
      return;
    }
    if (this.direct || !this.cur.valid) {
      this.leadGap = Infinity;
      this.stopGap = Infinity;
      if (!this.direct && !this.cur.valid && !this.acquire(40)) this._rejoin();
      if (this.direct && this.lod === 'physics') this.obstGap = this._probeDirect(speed);
      else this.obstGap = Infinity;
      this._lodWanted();
      return;
    }
    // sample the path ahead
    const P = this.P;
    const look = clamp(speed * speed / (2 * this.bComf) + speed * 1.5 + 22, 28, this.lod === 'rail' ? 90 : 130);
    const S = this.S;
    this.cur.sample(this.lod === 'rail' ? 6 : 3.5, look, S);
    // grade over the next ~12 m (bicycles: a climb must not stall them)
    if (S.n > 4) {
      const dd = S.d[4] - S.d[0];
      this.grade = dd > 1 ? clamp((S.y[4] - S.y[0]) / dd, -0.3, 0.3) : 0;
    }
    // desired speed: limits + curvature braking points
    let vLim = this.mode === 'race' ? 90 : S.n ? S.lim[0] : 13;
    const fac = this._speedFactor();
    let vDes = vLim * fac;
    const vmax = v.def.maxSpeed * (this.mode === 'race' || this.mode === 'pursue' || this.mode === 'flee' ? 0.97 : 0.85);
    if (vDes > vmax) vDes = vmax;
    let aLat = P.lat * (this.heavy ? 0.75 : 1) * (this.mode === 'race' ? 1 : this.mode === 'flee' || this.mode === 'pursue' ? 1.5 : 1);
    if (G.weather && G.weather.wetness > 0.3) aLat *= 0.8;
    const b = this.mode === 'race' ? Math.min(v.def.braking * 0.7, 8) : this.bComf;
    for (let i = 1; i < S.n - 1; i++) {
      const ddx = S.dx[i + 1] - S.dx[i - 1];
      const ddz = S.dz[i + 1] - S.dz[i - 1];
      const ds = S.d[i + 1] - S.d[i - 1];
      if (ds < 0.5) continue;
      const k = Math.hypot(ddx, ddz) / ds;
      const lim = S.lim[i] * fac;
      let vc = k > 1e-4 ? Math.sqrt(aLat / k) : 99;
      if (lim < vc && this.mode !== 'race') vc = lim;
      const reach = Math.max(0, S.d[i] - this.wb * 0.5);
      const vAllowed = Math.sqrt(vc * vc + 2 * b * reach);
      if (vAllowed < vDes) vDes = vAllowed;
    }
    // stop-point / goal / route end
    let stopGap = Infinity;
    let stopKind = '';
    if (S.end < Infinity) {
      stopGap = S.end - this.frontOff + 0.5;
      stopKind = 'end';
    }
    const goal = this.stopPoint || (this.mode === 'goto' || this.mode === 'park' ? this.goal : null);
    if (goal) {
      const hit = S.locate(goal.x, goal.z, 9, _loc);
      if (hit) {
        // virtual obstacle placed so that the vehicle's centre stops on the goal (IDM keeps s0)
        const g = hit.d + this.halfLen + this.P.s0 - this.frontOff;
        if (g < stopGap) {
          stopGap = g;
          stopKind = 'goal';
        }
      }
    }
    // junction rules
    const jr = this._junctions(speed);
    if (jr < stopGap) {
      stopGap = jr;
      stopKind = 'rule';
    }
    // mandatory lane change not done yet: stop before the lane end (only for a change on THIS
    // carriageway: the look-ahead also notes the change the route needs on the lane after the
    // junction, and stopping for that one here would hold the car before the junction for ever)
    if (this.mandLC && !this.cur.onConn && sameCarriageway(this.mandLC, this.cur.lane)) {
      const g = this.cur.remaining - this.frontOff - 1;
      if (g < stopGap) {
        stopGap = g;
        stopKind = 'lc';
      }
    }
    // a U-turn tighter than the turning circle (dead-end streets, narrow roads): stop short of
    // the lane end and turn round in three (or more) moves (see _kturnTick)
    if (this.lod === 'physics' && !this.kturn && S.nEv && !this.cur.onConn && !this.bicycle) {
      const e = S.ev[0];
      if (e.turn === 'uturn' && e.next && e.conn && !this._uturnFits(e.conn)) {
        const g = e.d - this.frontOff - 1.5;
        if (g < stopGap) {
          stopGap = g;
          stopKind = 'kturn';
        }
        if (g < 2 && speed < 0.8) this._startKturn(e.lane, e.next);
      }
    } else if (this.lod === 'physics' && !this.kturn && this.cur.onConn && this.cur.el.turn === 'uturn' && speed < 2 && this.stillT > 1 && !this.bicycle && !this._uturnFits(this.cur.el)) {
      // promoted to physics (or wedged) half-way through a tight U-turn: finish it in moves
      this._startKturn(this.cur.el.a, this.cur.el.b);
    }
    // an emergency vehicle under siren runs along the centre line, past the cars pulled over
    if (this.emergency && v.sirenOn && !this.blockKind && !this.stopPoint && this.lcT <= 0) {
      const ln = this.cur.lane;
      // (straddling the centre line: clear of the cars pulled over to the kerb)
      const want = ln && !this.cur.onConn && ln.right === null && !(ln.segment && ln.segment.oneWay) && this.cur.remaining > 20 && this.cur.s > 8 ? -Math.max(0.8, ln.width * 0.5 - 0.1) : 0;
      if (want !== 0 || this.sirenLat) {
        this.latGoal = want;
        this.latRate = 1.3;
        this.sirenLat = want !== 0;
      }
    } else if (this.sirenLat) {
      this.sirenLat = false;
      if (!this.blockKind && !this.stopPoint) this.latGoal = 0;
    }
    // long vehicles swing wide on kerb-side (left) turns: the body and the rear overhang clear the
    // inner corner, where bollards, racks and planters stand (back to the centre on the exit lane)
    if (this.long && !this.blockKind && !this.stopPoint && this.pullT <= 0 && !this.dodging && !this.sirenLat) {
      const want = this.cur.onConn && this.cur.el && this.cur.el.turn === 'left' ? -0.75 : 0;
      if (want !== 0 || this.wideLat) {
        this.latGoal = want;
        this.latRate = 1.2;
        this.wideLat = want !== 0;
      }
    }
    // never enter a junction half-way between lanes: finish the lateral move at the line first
    if (!this.cur.onConn && this.cur.lane && Math.abs(this.latOff) > 0.8 && !this.blockKind && this.pullT <= 0 && !this.stopPoint && this.cur.remaining < 30) {
      this.latGoal = 0;
      if (this.latRate < 1.8) this.latRate = 1.8;
      const g = this.cur.remaining - this.frontOff - 1;
      if (g < stopGap) {
        stopGap = g;
        stopKind = 'lat';
      }
    }
    this.stopGap = stopGap;
    this.stopKind = stopKind;
    // leaders: vehicles, characters, obstacles
    this._findLeader(S, speed);
    if (this._mutual(dt, speed)) vDes = Math.min(vDes, 4);
    this._dodge(dt);
    // siren pull-over / special speed caps
    if (this.pullT > 0) {
      // a siren close behind: creep to the kerb, then stop until it has passed
      const atKerb = Math.abs(this.latOff - this.latGoal) < 0.15 && Math.abs(this.latErr) < 0.6;
      vDes = Math.min(vDes, this._pullDist() < 30 ? (atKerb || this.leadGap < 4 ? 0 : 2.5) : 5);
    }
    if (this.mode === 'stop' || (this.mode === 'park' && this.arrivedPark)) vDes = 0;
    // (the plan also ends at a lane end where a mandatory lane change is still pending: that is not the goal)
    if (this.mode === 'goto' && this.route && S.end < this.frontOff + 5 && speed < 0.8 && !this.arrived && !this.mandLC) this._arrive();
    if (this.offPath > 3) vDes = Math.min(vDes, 7);
    if (this.react) vDes = Math.min(vDes, this._reactSpeedCap());
    if (this.rubberT > 0) vDes = Math.min(vDes, 6);
    if (this.blockKind) vDes = Math.min(vDes, this.emergency && v.sirenOn ? 9 : 3.5);
    this.vDes = vDes > 0 ? vDes : 0;
    // lane changes / overtaking / blocked handling
    this._laneChange(dt, speed);
    this._blocked(dt, speed);
    // indicators: turn coming up
    this._indicators();
    this._lodWanted();
  }

  /** off the lane network (pushed / driven far off): head back to the nearest lane directly */
  _rejoin() {
    const v = this.vehicle;
    const r = G.roads && G.roads.nearestLane ? G.roads.nearestLane(v.pos.x, v.pos.z, 160, _near) : null;
    if (!r || !r.lane) {
      this.vDes = 0;
      return;
    }
    const p = polyPoint(r.lane, Math.min(r.lane.length, r.s + 6), _p);
    this.direct = true;
    this.dTarget.x = p.x;
    this.dTarget.z = p.z;
    this.dSpeed = 6;
    this.dStop = 0;
    this.vDes = 6;
  }

  _speedFactor() {
    let f = this.P.speed * this.speedFactor;
    if (this.mode === 'flee') f *= 1.35 + this.aggression * 0.3;
    else if (this.mode === 'pursue' || this.mode === 'ram') f *= 1.4 + this.aggression * 0.3;
    else if (this.emergency && this.vehicle.sirenOn) f *= 1.35;
    else if (this.mode === 'escort' || this.mode === 'follow') f *= 1.15;
    // (bicycles pedal at a fraction of the limit; on a climb the cap rises with the grade so they
    // keep ≥ 3 m/s up a 6 % hill instead of crawling at the controller's force limit)
    if (this.bicycle) f = Math.min(f, 0.45 + Math.max(0, this.grade || 0) * 3);
    return f;
  }

  _pullDist() {
    const v = this.vehicle;
    const src = this.pullFrom && this.pullFrom.pos ? this.pullFrom.pos : this.pullSrc;
    return Math.hypot(src.x - v.pos.x, src.z - v.pos.z);
  }

  _reactSpeedCap() {
    switch (this.react) {
      case 'crash':
      case 'handsUp':
      case 'argue':
      case 'angry':
      case 'abandoned':
        return 0;
      case 'brakeCheck':
        return this.reactData && this.reactData.phase === 0 ? 0 : 99;
      default:
        return 99;
    }
  }

  /** stop / yield / signal decisions for the lane ends ahead → gap to the stop line (or Infinity) */
  _junctions(speed) {
    const S = this.S;
    const roads = G.roads;
    this.yieldTo = null;
    this.yieldWhy = '';
    if (!S.nEv || !roads.laneRule) {
      this.approach = null;
      return Infinity;
    }
    let result = Infinity;
    for (let k = 0; k < S.nEv; k++) {
      const e = S.ev[k];
      const gap = e.d - this.frontOff;
      if (gap > 110) break;
      if (!e.next) continue; // dead end / route end handled by S.end
      const first = k === 0 && !this.cur.onConn;
      const rule = roads.laneRule(e.lane);
      if (first && this.approach !== e.lane.id) {
        // new approach: forget earlier decisions
        this.approach = e.lane.id;
        this.yellowGo = false;
        this.redGo = false;
        this.stopDone = false;
        this.committed = false;
        this.stopHoldT = 0;
        this.arrivalT = 0;
        this.waitT = 0;
        this.sawRed = false;
      }
      if (first && this.committed) continue;
      let stop = false;
      const emerg = this.emergency && this.vehicle.sirenOn;
      const panic = this.mode === 'flee' || this.mode === 'pursue' || this.mode === 'ram';
      if (rule === 'signal') {
        const st = roads.laneSignal(e.lane);
        if (st === 'red') {
          if (emerg || panic) {
            // run the red carefully: slow down, wait only for crossing traffic in the box
            stop = first && gap < 25 ? this._conflict(e, 'yield', speed) : false;
            if (!stop && first && gap < 25) this.vDes = Math.min(this.vDes, emerg ? 8 : 12);
          } else {
            if (first && !this.redGo && !this.sawRed && this.P.red > 0 && speed > 8 && gap < 30) this.redGo = Math.random() < this.P.red;
            // amber gamble already taken (could not stop): clear the line during the all-red
            stop = !(first && (this.redGo || this.yellowGo));
          }
          if (first) this.sawRed = true;
        } else if (st === 'yellow') {
          if (first && !this.yellowGo && !this.redGo) {
            const need = (speed * speed) / (2 * this.bComf * 1.15) + 0.5;
            this.yellowGo = gap < need || gap < 2 || Math.random() < this.P.yellow * 0.5 && gap < need * 1.6;
          }
          stop = !(first && this.yellowGo) && !(emerg || panic);
        } else if (st === 'green') {
          if (first) {
            this.redGo = false;
            if (e.turn === 'right' && this._conflict(e, 'right', speed)) stop = true;
          }
        }
        // spill-back: never block the box
        if (!stop && first && gap < 30 && this._exitBlocked(e)) stop = true;
      } else if (rule === 'stop' || rule === 'yield') {
        if (!first) {
          stop = rule === 'stop';
        } else if (rule === 'stop' && !this.stopDone && !emerg) {
          stop = true;
          if (gap < 3.6 && speed < 0.6) {
            this.stopHoldT += this._thinkDt;
            if (!this.arrivalT) this.arrivalT = now();
            if (this.stopHoldT > 0.7) this.stopDone = true;
          } else this.stopHoldT = 0;
        } else {
          if (!this.arrivalT && gap < 6) this.arrivalT = now();
          stop = gap < 35 ? this._conflict(e, rule, speed) : false;
          if (!stop && gap < 30 && this._exitBlocked(e)) stop = true;
          if (!stop && rule === 'yield' && gap < 18) this.vDes = Math.min(this.vDes, 6);
        }
      } else if (first) {
        // priority / none: crossing turns and blocked exits
        if (gap < 35 && (e.turn === 'right' || rule === 'none') && this._conflict(e, e.turn === 'right' ? 'right' : 'none', speed)) stop = true;
        if (!stop && gap < 30 && this._exitBlocked(e)) stop = true;
      }
      if (first) {
        if (stop) {
          this.waitT += speed < 0.5 && gap < 6 ? this._thinkDt : 0;
        } else if (gap < -0.8 || this.cur.onConn) {
          this.committed = true;
          this.redAtDecision = this.sawRed && roads.laneSignal(e.lane) === 'red';
        }
      }
      if (stop) {
        const g = gap - 0.6;
        if (g < result) result = g;
        break;
      }
    }
    return result;
  }

  /** exit lane of a junction occupied by a stopped vehicle near its start (don't block the box) */
  _exitBlocked(e) {
    const N = e.next;
    if (!N || this.waitT > 25) return false;
    for (let i = 0; i < drivers.length; i++) {
      const o = drivers[i];
      if (o === this || !o.cur.valid) continue;
      if (o.cur.lane === N && !o.cur.onConn && o.cur.s < this.halfLen * 2 + 4 && o.speed < 1.2) {
        this.yieldTo = o.vehicle;
        this.yieldWhy = 'exit';
        return true;
      }
    }
    return false;
  }

  /** records who we wait for (debugging: `yieldTo`, `yieldWhy`) → true */
  _yield(o, why) {
    this.yieldTo = o || null;
    this.yieldWhy = why;
    return true;
  }

  /** gap acceptance at junction event e → true when we must wait */
  _conflict(e, rule, speed) {
    const node = nodeById(e.lane.to);
    const myConn = e.conn;
    if (!node || !myConn) return false;
    const P = this.P;
    let gapT = P.gap * (this.heavy ? 1.3 : 1);
    if (this.waitT > P.patience) gapT *= 0.6;
    if (this.waitT > P.patience * 2.5) gapT *= 0.5;
    const myDx = myConn.points[1].x - myConn.points[0].x;
    const myDz = myConn.points[1].z - myConn.points[0].z;
    for (let i = 0; i < drivers.length; i++) {
      const o = drivers[i];
      if (o === this || !o.cur.valid || !o.vehicle || o.react === 'abandoned' || o.hopeless) continue;
      // a car that is waiting for us (we are its leader, or it gives way to us) is no threat:
      // yielding back to it is how two cars at the box locked each other up for good
      if (o.lead === this.vehicle || o.yieldTo === this.vehicle) continue;
      // a car standing still for a while is no threat (queued / waiting itself); after a very
      // long wait only moving traffic counts (never a deadlock)
      if (o.stillT > 3 && (this.waitT > 40 || !o.cur.onConn)) continue;
      const oc = o.cur;
      if (oc.onConn) {
        // inside the junction now
        const c = oc.el;
        if (!c || c.a.to !== e.lane.to) continue;
        if (sameCarriageway(c.a, e.lane) && c.b !== myConn.b) continue;
        if (c.b === myConn.b || crosses(c, myConn)) return this._yield(o.vehicle, 'box');
        continue;
      }
      if (oc.lane.to !== e.lane.to || sameCarriageway(oc.lane, e.lane)) continue;
      const dist = oc.lane.length - oc.s - o.frontOff;
      if (dist > 70) continue;
      const ov = Math.max(o.speed, 0.1);
      // does the other one have to give way to us?
      const oRule = G.roads.laneRule(oc.lane);
      let theyYield = false;
      if (rule === 'right' || rule === 'none') {
        // crossing turn: oncoming straight / left traffic has priority; others yield to us
        if (oRule === 'stop' || oRule === 'yield') theyYield = true;
        else if (oRule === 'signal' && G.roads.laneSignal(oc.lane) !== 'green') theyYield = true;
        else {
          const nx = oc.plan.length ? oc.plan[0] : null;
          const ot = nx ? turnOf(oc.lane, nx) : 'straight';
          if (ot === 'right' && rule === 'right') theyYield = this.id < o.id;
        }
      } else if (oRule === 'stop' || oRule === 'yield') {
        // both minor: first come first served (stopped at the line earlier)
        if (o.arrivalT && this.arrivalT) theyYield = this.arrivalT < o.arrivalT || (this.arrivalT === o.arrivalT && this.id < o.id);
        else theyYield = !o.arrivalT;
        if (oRule === 'stop' && !o.stopDone && dist > 4) theyYield = true;
      } else if (oRule === 'signal' && G.roads.laneSignal(oc.lane) === 'red') theyYield = true;
      if (theyYield) continue;
      const tta = dist / ov;
      if (tta > gapT && dist > 6) continue;
      if (dist < -2) continue;
      // do our paths interact?
      const nx = oc.plan.length ? oc.plan[0] : null;
      if (!nx) {
        if (dist < 10) return this._yield(o.vehicle, 'nopl');
        continue;
      }
      const c2 = connector(oc.lane, nx);
      if (c2.b === myConn.b || crosses(c2, myConn)) return this._yield(o.vehicle, 'cross');
    }
    // non-AI vehicles (the player, police without AI …) inside / approaching the junction
    const list = G.vehicles ? G.vehicles.list : null;
    const R = (node.radius || 10) + 3;
    for (let i = 0; list && i < list.length; i++) {
      const o = list[i];
      if (o === this.vehicle || (o.ai && o.ai.active) || !o.body || Math.abs(o.speed) < 1) continue;
      const dx = o.pos.x - (node.x || 0);
      const dz = o.pos.z - (node.z || 0);
      const d2 = dx * dx + dz * dz;
      if (d2 > 60 * 60) continue;
      if (d2 < R * R) return this._yield(o, 'node');
      // approaching the node
      const d = Math.sqrt(d2);
      const toward = -(dx * o.velocity.x + dz * o.velocity.z) / (d || 1);
      if (toward > 1 && (d - R) / toward < gapT && myDx * o.velocity.x + myDz * o.velocity.z < speed * 3) return this._yield(o, 'appr');
    }
    return false;
  }

  /** leader along the sampled path: vehicles, characters, static / prop obstacles */
  _findLeader(S, speed) {
    const v = this.vehicle;
    let gapBest = Infinity;
    let vBest = 0;
    let ent = null;
    let kind = 0;
    const n = S.n;
    if (n < 2) {
      this.leadGap = Infinity;
      this.lead = null;
      this.leadKind = 0;
      return;
    }
    const look = S.d[n - 1] + 6;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const list = G.vehicles ? G.vehicles.list : null;
    const lat0 = this.latOff;
    // the band we sweep while moving towards the lateral goal (pulling out, passing, changing lanes)
    const latLo = Math.min(lat0, this.latGoal);
    const latHi = Math.max(lat0, this.latGoal);
    // where we really are (a physics car lags behind its lateral goal; it cannot slide sideways)
    const latA = this.lod === 'physics' && !this.direct ? this.latErr + this.latOff : lat0;
    const nearD = this.frontOff + 5 + speed * 0.9;
    const ign = this.ignoreT > 0 ? this.ignoreLead : null;
    for (let i = 0; list && i < list.length; i++) {
      const o = list[i];
      if (o === v || !o.body || o === ign) continue;
      const dx = o.pos.x - v.pos.x;
      const dz = o.pos.z - v.pos.z;
      if (dx * fx + dz * fz < -2) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 > look * look) continue;
      const hw0 = o.halfWidth || 0.9;
      const hl0 = o.halfLength || 2.2;
      const hit = S.locate(o.pos.x, o.pos.z, this.halfW + (hl0 > hw0 ? hl0 : hw0) + 1.2, _loc);
      if (!hit) continue;
      if (Math.abs(o.pos.y - S.y[hit.i]) > 4) continue;
      // footprint relative to our path direction (a car standing across the path is wide)
      const k0 = hit.i;
      const ofx = Math.sin(o.yaw);
      const ofz = Math.cos(o.yaw);
      const cA = Math.abs(ofx * S.dx[k0] + ofz * S.dz[k0]);
      const sA = Math.abs(ofx * S.dz[k0] - ofz * S.dx[k0]);
      const ohw = sA * hl0 + cA * hw0;
      const ohl = cA * hl0 + sA * hw0;
      // lateral overlap with where we will be (lane offset included)
      const parked = o.parked || (!o.driver && !o.ai && Math.abs(o.speed) < 0.3);
      const margin = parked ? 0.15 : 0.45;
      const wReq = this.halfW + ohw * (parked ? 0.85 : 1) + margin;
      const dLat = hit.lat < latLo ? latLo - hit.lat : hit.lat > latHi ? hit.lat - latHi : 0;
      // where we really are still counts when it is about to touch (a passing car has to move
      // forward to move sideways)
      const touch = Math.abs(hit.lat - latA) < wReq - (this.blockKind ? 0.25 : 0) && hit.d < (this.blockKind ? this.frontOff + ohl + 1.3 : nearD + ohl);
      if (dLat > wReq && !touch) continue;
      const gap = hit.d - this.frontOff - ohl;
      if (gap < -ohl - 1.5) continue;
      if (gap < gapBest) {
        gapBest = gap;
        const k = hit.i;
        const along = o.velocity.x * S.dx[k] + o.velocity.z * S.dz[k];
        vBest = along;
        ent = o;
        kind = 1;
      }
    }
    // characters (pedestrians, player on foot, animals) on or stepping into the path
    const ents = G.entities;
    if (ents && ents.query) {
      const mi = Math.min(n - 1, (n * 0.4) | 0);
      _rayO.x = S.x[mi];
      _rayO.y = S.y[mi];
      _rayO.z = S.z[mi];
      const r = Math.min(45, S.d[mi] + 14);
      ents.query(_rayO, r, charFilter, _ents);
      for (let i = 0; i < _ents.length; i++) {
        const c = _ents[i];
        if (c.vehicle || c === this.vehicle.driver) continue;
        let x = c.pos.x;
        let z = c.pos.z;
        const vel = c.velocity;
        if (vel) {
          x += vel.x * 0.9;
          z += vel.z * 0.9;
        }
        const hit = S.locate(x, z, this.halfW + 2.5, _loc) || S.locate(c.pos.x, c.pos.z, this.halfW + 2.5, _loc);
        if (!hit) continue;
        if (Math.abs(c.pos.y - S.y[hit.i]) > 2.5) continue;
        if (Math.abs(hit.lat - lat0) > this.halfW + 0.75 && !(hit.d < nearD && Math.abs(hit.lat - latA) < this.halfW + 0.75)) continue;
        const gap = hit.d - this.frontOff - 0.6;
        if (gap < -1) continue;
        if (gap < gapBest) {
          gapBest = gap;
          vBest = 0;
          ent = c;
          kind = 2;
        }
      }
    }
    // static / prop obstacles (physics only, ≈3 Hz)
    // (two heights in turn: knee-high fallen poles / debris and bonnet-high obstacles)
    // (and both front corners low: a pole lying across the road)
    // (six probes in turn: centre at knee and bonnet height, both front corners and half-way
    // out at knee height — small sphere casts, so thin racks / posts between rays are seen)
    const ob = this._obst;
    if (this.lod === 'physics' && this.rayT <= 0) {
      this.rayT = 0.1;
      const k = (this._probeIdx = (this._probeIdx + 1) % 6);
      const lat = k === 2 ? 1 : k === 3 ? -1 : k === 4 ? 0.5 : k === 5 ? -0.5 : 0;
      ob[k] = this._probe(S, speed, k === 1 ? 0.75 : 0.42, lat * Math.max(0.3, this.halfW - 0.15));
      this._obLat[k] = _pr.lat;
      this.obstGap = Math.min(ob[0], ob[1], ob[2], ob[3], ob[4], ob[5]);
    } else if (this.lod !== 'physics') {
      ob[0] = ob[1] = ob[2] = ob[3] = ob[4] = ob[5] = Infinity;
    }
    if (this.obstGap < gapBest) {
      gapBest = this.obstGap;
      vBest = 0;
      ent = null;
      kind = 3;
    }
    this.leadGap = gapBest;
    this.leadV = vBest;
    this.lead = ent;
    this.leadKind = kind;
  }

  _probe(S, speed, hy, side) {
    const v = this.vehicle;
    const ph = G.physics;
    if (!ph || !ph.raycast) return Infinity;
    if (!rayOpts) {
      const Gr = ph.GROUPS || {};
      rayOpts = { groups: (Gr.STATIC | 0) | (Gr.PROP | 0) | (Gr.DEBRIS | 0), excludeBody: null };
    }
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    _rayO.x = v.pos.x + fx * (this.halfLen + 0.1) + fz * side;
    _rayO.y = v.pos.y + hy;
    _rayO.z = v.pos.z + fz * (this.halfLen + 0.1) - fx * side;
    // aim at the path point ~12 m ahead (follows bends)
    const k = Math.min(S.n - 1, 4);
    let dx = S.x[k] - _rayO.x;
    let dz = S.z[k] - _rayO.z;
    const l = Math.hypot(dx, dz);
    if (l < 1) {
      dx = fx;
      dz = fz;
    } else {
      dx /= l;
      dz /= l;
    }
    // follow the road grade (no ground hits on hills)
    const gy = l >= 1 ? clamp((S.y[k] - S.y[0]) / l, -0.35, 0.35) : 0;
    const gn = 1 / Math.sqrt(1 + gy * gy);
    _rayD.x = dx * gn;
    _rayD.y = gy * gn;
    _rayD.z = dz * gn;
    rayOpts.excludeBody = v.body;
    const dist = clamp(v.stoppingDistance ? v.stoppingDistance(speed, 0.3) + 6 : 20, 8, 30);
    const hit = ph.spherecast && hy > 0.3 ? ph.spherecast(_rayO, _rayD, 0.16, dist, rayOpts) : ph.raycast(_rayO, _rayD, dist, rayOpts);
    rayOpts.excludeBody = null;
    if (!hit) return Infinity;
    const e = hit.entity;
    if (e && (e.type === 'vehicle' || e.type === 'npc' || e.type === 'player' || e.type === 'animal')) return Infinity;
    if (hit.normal && hit.normal.y > 0.8) return Infinity; // road / ground surface
    // only obstacles inside our corridor (not building corners beside a bend)
    const loc = S.locate(hit.point.x, hit.point.z, this.halfW + 0.4, _loc);
    if (!loc) return Infinity;
    if (Math.abs(loc.lat - this.latOff) > this.halfW + 0.3) return Infinity;
    _pr.lat = loc.lat;
    return hit.distance - 0.4;
  }

  /** forward probe for direct (off-lane) driving: static / prop / other vehicles */
  _probeDirect(speed) {
    const v = this.vehicle;
    const ph = G.physics;
    if (!ph || !ph.raycast) return Infinity;
    if (!this._dOpts) {
      const Gr = ph.GROUPS || {};
      this._dOpts = { groups: (Gr.STATIC | 0) | (Gr.PROP | 0) | (Gr.VEHICLE | 0), excludeBody: null };
    }
    const dx = this.dTarget.x - v.pos.x;
    const dz = this.dTarget.z - v.pos.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.5) return Infinity;
    _rayO.x = v.pos.x + Math.sin(v.yaw) * (this.halfLen + 0.15);
    _rayO.y = v.pos.y + 0.7;
    _rayO.z = v.pos.z + Math.cos(v.yaw) * (this.halfLen + 0.15);
    _rayD.x = dx / l;
    _rayD.y = 0;
    _rayD.z = dz / l;
    this._dOpts.excludeBody = v.body;
    const dist = clamp(speed * speed / (2 * this.bComf) + 6, 6, 40);
    // a sphere nearly as wide as the car: a thin ray slips past tree trunks and posts beside the centre line
    const r = Math.max(0.35, this.halfW - 0.25);
    const hit = ph.spherecast ? ph.spherecast(_rayO, _rayD, r, Math.min(dist, l), this._dOpts) : ph.raycast(_rayO, _rayD, Math.min(dist, l), this._dOpts);
    this._dOpts.excludeBody = null;
    if (!hit) return Infinity;
    const e = hit.entity;
    // the chase target itself is not an obstacle (ram / PIT / box)
    if (e && (e === this.target || (this.target && e === this.target.vehicle))) return Infinity;
    if (e && (e.type === 'npc' || e.type === 'player' || e.type === 'animal')) return Infinity;
    return hit.distance - 0.5;
  }

  /** lane changes: mandatory (route), discretionary (overtake), avoidance */
  _laneChange(dt, speed) {
    this.lcCool -= dt;
    const cur = this.cur;
    if (cur.onConn || !cur.lane || this.lod === 'rail' && this.distP < 30) return;
    const lane = cur.lane;
    if (this._lcGiveUp && this._lcGiveUp !== lane) this._lcGiveUp = null;
    if (this.mandLC) {
      if (!sameCarriageway(this.mandLC, lane)) {
        this.mandLC = null;
        return;
      }
      if (this.mandLC === lane) {
        this.mandLC = null;
        cur.replan();
        return;
      }
      // standing at the lane end for the change while the neighbour lane never clears (a bus
      // too long to fit the last metres, the car alongside queued too): give the change up, drive
      // on where this lane leads and route again from there — the queue behind waited for ever
      this.lcWaitT = this.stopKind === 'lc' && Math.abs(speed) < 0.5 ? this.lcWaitT + dt : 0;
      if (this.lcWaitT > 12) {
        this.lcWaitT = 0;
        this._lcGiveUp = lane;
        this.mandLC = null;
        if (this.dest) this._needReroute = true;
        cur.replan();
        return;
      }
      const dir = this.mandLC.index > lane.index ? 1 : -1; // +1: towards the curb (left)
      this._tryLC(dir, speed, true);
      return;
    }
    if (this.lcCool > 0 || this.mode === 'park' || this.mode === 'stop' || this.pullT > 0 || this.react || this.dodging) {
      if (this.pullT > 0 && lane.left !== null && this.lcCool <= 0) this._tryLC(1, speed, false);
      return;
    }
    if (cur.remaining < 45 + speed) return;
    // overtake a slow leader (not at queues: the leader itself must be free)
    const P = this.P;
    if (this.leadKind === 1 && this.leadGap < 28 + speed && this.leadGap > 7 + speed * 1.2 && this.leadV < this.vDes * 0.75 && this.vDes > 6 && P.overtake > 0) {
      const ld = this.lead && this.lead.ai;
      const queue = ld && ld.leadGap < 12 && ld.leadKind === 1;
      // (under a siren never on the kerb side: the cars ahead are pulling over there, and the
      // emergency vehicle runs along the centre line instead)
      const siren = this.emergency && this.vehicle.sirenOn;
      if (!queue && Math.random() < P.overtake * 0.6 && (!siren || lane.right !== null)) {
        const dir = lane.right !== null ? -1 : 1;
        if (!this._tryLC(dir, speed, false) && lane.left !== null && !siren) this._tryLC(1, speed, false);
      }
      this.lcCool = 2.5;
      return;
    }
    // keep left after overtaking (curb lane is the default lane in left-hand traffic)
    if (lane.left !== null && this.leadGap > 60 && this.mode === 'cruise' && Math.random() < 0.15) {
      this._tryLC(1, speed, false);
      this.lcCool = 4;
    }
  }

  /** dir +1 = towards the curb (lane.left), −1 = towards the centre (lane.right) */
  _tryLC(dir, speed, mandatory) {
    const cur = this.cur;
    const lane = cur.lane;
    const T = laneOf(dir > 0 ? lane.left : lane.right);
    if (!T || T.traffic === false) return false;
    const v = this.vehicle;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    let rx;
    let rz;
    if (this.lod === 'rail') {
      // rail: the reference point is the cursor itself (+ the current lateral offset)
      polyPoint(cur.el, cur.s, _p);
      rx = _p.x + _p.dz * this.latOff;
      rz = _p.z - _p.dx * this.latOff;
    } else {
      rx = v.pos.x + fx * this.rearZ;
      rz = v.pos.z + fz * this.rearZ;
    }
    const sGuess = lane.length > 0 ? (cur.s * T.length) / lane.length : cur.s;
    projectPoly(T, rx, rz, sGuess, _pr, false);
    const sT = _pr.s;
    const latT = _pr.lat;
    // (not on the last metres before a junction — except a mandatory change from the stop before the lane end:
    // a car spawned / routed onto the end of the wrong lane, or one that found the neighbour lane occupied all
    // the way, would otherwise stand there for ever)
    if (T.length - sT < (mandatory && speed < 1.5 ? 2 : 12)) return false;
    // safety gaps in the target lane
    const back = Math.max(7, speed * (mandatory ? 0.9 : 1.4));
    const ahead = Math.max(7, speed * (mandatory ? 0.6 : 1.1));
    const list = G.vehicles ? G.vehicles.list : null;
    for (let i = 0; list && i < list.length; i++) {
      const o = list[i];
      if (o === v || !o.body) continue;
      const dx = o.pos.x - v.pos.x;
      const dz = o.pos.z - v.pos.z;
      if (dx * dx + dz * dz > 70 * 70) continue;
      projectPoly(T, o.pos.x, o.pos.z, sT + dx * fx + dz * fz, _pr, false);
      if (Math.abs(_pr.lat) > T.width * 0.5 + (o.halfWidth || 0.9) + 0.2) continue;
      const rel = _pr.s - sT;
      const ol = o.halfLength || 2.2;
      const ov = o.velocity ? o.velocity.x * fx + o.velocity.z * fz : 0;
      if (rel > -this.halfLen - ol - back * (ov > speed ? 1 + (ov - speed) * 0.15 : 0.6) && rel < this.frontOff + ol + ahead * (ov < speed ? 1 : 0.5)) return false;
    }
    cur.set(T, sT);
    this.latOff = clamp(latT, -5, 5);
    this.latRate = mandatory ? 1.6 : 1.1;
    this.dirLC = dir;
    this.lcT = 3;
    this.lcCool = 5 + Math.random() * 4;
    if (this.route) {
      for (let j = Math.max(0, this.routeIdx - 2); j < this.route.length; j++) if (sameCarriageway(this.route[j], T)) {
        this.routeIdx = j;
        break;
      }
    }
    if (mandatory) this.mandLC = null;
    return true;
  }

  /** blocked by a character / stopped obstacle: honk, then drive around or get out */
  _blocked(dt, speed) {
    const v = this.vehicle;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    if (this.blockKind) {
      // passing an obstacle: back to the lane once it is behind us
      const be = this.blockEnt;
      const bp = be && be.pos && be.alive !== false ? be.pos : this.blockPos;
      const dx = bp.x - v.pos.x;
      const dz = bp.z - v.pos.z;
      this.blockT += dt;
      // no progress while passing: back up a little and try again later
      if (this.blockT > 6 && this.stillT > 5 && this.recT <= 0 && this.lod === 'physics') {
        this.stillT = 0;
        if (this._rearClear()) {
          // reverse with the wheels turned away from the passing side: the nose swings out
          this.recT = 2.2;
          this.recSteer = this.blockKind * 0.8;
        }
      }
      if (dx * fx + dz * fz < -(this.halfLen + 4) || this.blockT > 25 || dx * dx + dz * dz > 45 * 45) {
        this.blockKind = 0;
        this.blockEnt = null;
        this.latGoal = 0;
        this.latRate = 1.2;
        this.blockedT = 0;
      }
      return;
    }
    const L = this.lead;
    let blocked = this.leadGap < 7 && speed < 0.6;
    this._cyc = false;
    const hurry = this.mode === 'flee' || (this.emergency && v.sirenOn);
    // seconds standing right behind a stopped vehicle (a siren / flight passes a queue after 1.5 s)
    // (under a siren a leader creeping to the kerb at walking pace counts as stopped)
    const slowL = hurry ? 1.5 : 0.3;
    this.queueT = blocked && this.leadKind === 1 && L && Math.abs(L.speed) < slowL ? this.queueT + dt : 0;
    if (blocked) {
      if (this.leadKind === 1) {
        const la = L && L.ai && L.ai.active !== false ? L.ai : null;
        // queued behind a driver that will move on (waiting at a light / stop line, or itself
        // queued behind such a car): not blocked — passing a queue at a red light is what
        // wedged cars in the oncoming lane and backed them into each other
        blocked = Math.abs(L.speed) < slowL && (!la || !!la.react || la.mode === 'stop' || la.mode === 'park' || la.hopeless || la.pullT > 0 || (la.stillT > 10 && !la._queued()) || la.stillT > 75 || (la.stopPoint && la.stopHeld > 0) || (hurry && this.queueT > 1.5) || (this._cyc = this.stillT > 6 && this._cycleYield()));
      } else blocked = this.leadKind === 2 || this.leadKind === 3;
    }
    if (!blocked || this.react) {
      this.blockedT = Math.max(0, this.blockedT - dt * 2);
      return;
    }
    this.blockedT += dt;
    const P = this.P;
    const t = this.blockedT;
    if (t > 1.6 && this.honkT <= 0 && Math.random() < 0.3 + P.honk * 0.6) {
      v.honk(t > 6 ? 1.1 : 0.35 + Math.random() * 0.3);
      this.honkT = t > 6 ? 4 : 2.5;
      if (t > 5 && this.leadKind === 2 && L && L.type === 'player' && G.ui && G.ui.speechBubble && Math.random() < 0.5) {
        G.ui.speechBubble(this.occDriver() || v, ANNOYED[(Math.random() * ANNOYED.length) | 0], 2.5);
      }
    }
    // reckless / angry drivers get out to confront a player blocking the road
    if (t > 7 && this.leadKind === 2 && L && L.type === 'player' && Math.random() < P.rage * 0.05 && this.occDriver()) {
      startRage(this, L);
      this.blockedT = 0;
      return;
    }
    // steer around after a while (backing up a little first when too close)
    // (never at a stop line / red light, and pedestrians get longer to clear the road)
    const wait = (hurry ? 1.2 : 4 + P.patience * 0.35) + (this.leadKind === 2 ? 5 : 0);
    // blocked for long with no way round: back out towards the lane, finally give up (hazards on,
    // the others pass)
    // (in a gridlock the leader waits for us: we are the one that must make room)
    if (t > 22 && this.lod === 'physics' && this.recT <= 0 && this.leadKind !== 2 && (this._cyc || !this._leadWaits())) {
      if (this._rearClear()) {
        this.recT = 1.8;
        this.recSteer = this.latErr < 0 ? 0.8 : -0.8;
        this.blockedT = 8;
        this.recTries++;
        this.recWindow = 30;
        if (this.recTries > 4) this._stuckOut();
      } else if (t > 45) this._stuckOut();
      return;
    }
    if (t > wait && !this.direct && this.stopGap > this.leadGap + 10) {
      const side = this._freeSide();
      if (side === 0) return;
      this.blockKind = side;
      this.blockT = 0;
      this.blockEnt = L || null;
      if (!this.blockPos) this.blockPos = { x: 0, z: 0 };
      this.blockPos.x = v.pos.x + fx * (this.leadGap + this.frontOff);
      this.blockPos.z = v.pos.z + fz * (this.leadGap + this.frontOff);
      // clear the leader where it actually stands across the lane (a car pulled over to the kerb
      // needs only half the swerve: a full one ran police cars into the far kerb on narrow roads)
      const aligned = L && Number.isFinite(L.yaw) && Math.abs(Math.cos(L.yaw - v.yaw)) > 0.9;
      const ow = L && L.halfWidth ? (aligned ? L.halfWidth : Math.max(L.halfWidth, Math.min(L.halfLength || 2, 1.6))) : 1;
      // (measured across the leader's heading when it is aligned with the lane: our own nose
      // may already point out of the lane after backing up)
      const hx = aligned ? Math.sin(L.yaw) : fx;
      const hz = aligned ? Math.cos(L.yaw) : fz;
      const ll = L && L.pos ? (L.pos.x - v.pos.x) * hz - (L.pos.z - v.pos.z) * hx + this.latOff + clamp(this.latErr, -2, 2) : 0;
      this.latGoal = clamp(ll + side * (this.halfW + ow + 1.0), -5, 5);
      this.latRate = 2.5;
      if (this.lod === 'physics' && this.leadGap < 5.5 && this.leadKind !== 2 && this._rearClear()) {
        this.recT = 1.6;
        this.recSteer = side * 0.8;
      }
    }
  }

  /**
   * two drivers that each see the other as their leader (noses crossed at a junction, a car
   * turning across one waiting at the line) would wait for each other forever: after 2.5 s the
   * one inside the junction (else the older one) creeps past, ignoring the other for 6 s
   */
  _mutual(dt, speed) {
    if (this.ignoreT > 0) {
      this.ignoreT -= dt;
      return true;
    }
    const L = this.lead;
    const la = this.leadKind === 1 && L && L.ai && L.ai.active ? L.ai : null;
    if (la && la.lead === this.vehicle && speed < 0.5 && this.leadGap < 8 && Math.abs(L.speed) < 0.5 && !la.hopeless) {
      this.mutualT += dt;
      if (this.mutualT > 2.5 && la.ignoreT <= 0) {
        const iGo = (this.cur.onConn && !la.cur.onConn) || (this.cur.onConn === la.cur.onConn && this.id < la.id);
        if (iGo) {
          this.ignoreLead = L;
          this.ignoreT = 6;
          this.mutualT = 0;
          T_mutual();
        }
      }
    } else this.mutualT = 0;
    return false;
  }

  /**
   * a small obstacle in part of the lane (a toppled bin, a rack, debris): steer round it inside
   * the lane (straddling the centre line a little at most) instead of stopping behind it
   */
  _dodge(dt) {
    const cur = this.cur;
    if (this.dodging) {
      this.dodgeT -= dt;
      if ((this.dodgeT <= 0 && !(this.obstGap < 10)) || cur.onConn || this.lod !== 'physics' || this.dodgeT < -8) this._endDodge();
      return;
    }
    if (this.lod !== 'physics' || cur.onConn || !cur.lane || this.leadKind !== 3 || this.obstGap > 22 || this.latGoal !== 0 || Math.abs(this.latOff) > 0.05) return;
    if (this.blockKind || this.pullT > 0 || this.stopPoint || this.lcT > 0 || this.react || this.direct || cur.remaining < 25) return;
    const ob = this._obst;
    const g0 = this.obstGap + 2.5;
    let lo = Infinity;
    let hi = -Infinity;
    let n = 0;
    for (let i = 0; i < 6; i++) {
      if (!(ob[i] < g0)) continue;
      const l = this._obLat[i];
      if (l < lo) lo = l;
      if (l > hi) hi = l;
      n++;
    }
    if (!n) return;
    const lane = cur.lane;
    const inner = Math.max(0, lane.width * 0.5 - this.halfW);
    const m = 0.45;
    let want;
    if (lo > this.latOff - 0.1) want = lo - this.halfW - m; // all on our left part: pass right
    else if (hi < this.latOff + 0.1) want = hi + this.halfW + m; // on our right part: pass left
    else return; // across the middle: the blocked logic waits / passes properly
    if (want < -inner - 1.1 || want > inner + 0.25 || Math.abs(want - this.latOff) > 2.2) return;
    if (!this._sideClear(want < this.latOff ? -1 : 1)) return;
    this.latGoal = want;
    this.latRate = 1.6;
    this.dodging = true;
    this.dodgeT = 1.5 + this.obstGap / Math.max(3, this.speed);
    aiDrivers.telemetry.dodges++;
  }

  _endDodge() {
    this.dodging = false;
    this.dodgeT = 0;
    if (!this.blockKind && !(this.pullT > 0) && !this.stopPoint) this.latGoal = 0;
    this.latRate = 1.2;
  }

  /** nobody alongside / just ahead on that side (+1 left, −1 right) within 3.5 m */
  _sideClear(dir) {
    const v = this.vehicle;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const list = G.vehicles ? G.vehicles.list : null;
    for (let i = 0; list && i < list.length; i++) {
      const o = list[i];
      if (o === v || !o.body) continue;
      const dx = o.pos.x - v.pos.x;
      const dz = o.pos.z - v.pos.z;
      const along = dx * fx + dz * fz;
      if (along < -this.halfLen - 6 || along > this.halfLen + 14) continue;
      const lat = (dx * fz - dz * fx) * dir;
      if (lat > 0.3 && lat < 4) return false;
    }
    return true;
  }

  /** the leader waits for something that ends (a light, a queue, a bus dwelling at its stop) */
  _leadWaits() {
    const L = this.lead;
    const la = this.leadKind === 1 && L && L.ai && L.ai.active ? L.ai : null;
    if (!la || la.hopeless) return false;
    if (la._queued()) return true;
    if (la.stopPoint && la.stopHeld < la.stopWait + 30) return true;
    const b = L._trfBus;
    return !!(b && b.phase !== 'drive' && la.stillT < 90);
  }

  /**
   * gridlock: true when the chain of stopped leaders comes back to this driver (two cars nose to
   * nose on crossing connectors, a bus swung into the oncoming queue, a bicycle and the car that
   * waits for it) and this driver is the one that gives way: the member furthest off its path
   * (ties: the highest vehicle id). Everybody else keeps queueing, so exactly one of them steers
   * round / backs out (the blocked branch) and the knot unties.
   */
  _cycleYield() {
    const me = this.vehicle;
    let best = this;
    let bestOff = Math.abs(this.latErr || 0);
    let L = this.lead;
    for (let i = 0; i < 6; i++) {
      const a = L && L.ai && L.ai.active ? L.ai : null;
      if (!a || a.hopeless || Math.abs(L.speed) > 0.6) return false;
      if (a === this) return best === this;
      const off = Math.abs(a.latErr || 0);
      if (off > bestOff + 0.3 || (Math.abs(off - bestOff) <= 0.3 && (L.id || 0) > (best.vehicle.id || 0))) {
        best = a;
        bestOff = off;
      }
      if (a.leadKind !== 1 || a.leadGap > 9) return false;
      L = a.lead;
      if (L === me) return best === this;
    }
    return false;
  }

  /** true while this driver waits for a junction rule or queues behind a moving-on driver */
  _queued() {
    const k = this.stopKind;
    if ((k === 'rule' || k === 'lc' || k === 'lat') && this.stopGap < 12) return true;
    if (this.leadKind !== 1 || this.leadGap > 9) return false;
    const la = this.lead && this.lead.ai;
    return !!la && la.active && !la.hopeless && la.react !== 'abandoned' && la.mode !== 'park' && !(la.stillT > 75);
  }

  /** pulling back into the lane from the curb: nobody alongside or closing in from behind */
  _mergeClear() {
    const v = this.vehicle;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const list = G.vehicles ? G.vehicles.list : null;
    const lo = -Math.max(0, this.latOff) - 2.4;
    for (let i = 0; list && i < list.length; i++) {
      const o = list[i];
      if (o === v || !o.body) continue;
      const dx = o.pos.x - v.pos.x;
      const dz = o.pos.z - v.pos.z;
      const along = dx * fx + dz * fz;
      if (along > this.halfLen + 3 || along < -40) continue;
      const lat = dx * fz - dz * fx;
      if (lat < lo || lat > 0.8) continue;
      if (o.velocity && o.velocity.x * fx + o.velocity.z * fz < -0.5) continue; // oncoming
      if (along > -this.halfLen - (o.halfLength || 2.2) - 2) return false;
      const sp = Math.abs(o.speed || 0);
      if (sp > 1 && -along < 6 + sp * 2.2) return false;
    }
    return true;
  }

  /** nothing within a few metres behind us */
  _rearClear() {
    const v = this.vehicle;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const list = G.vehicles ? G.vehicles.list : null;
    for (let i = 0; list && i < list.length; i++) {
      const o = list[i];
      if (o === v) continue;
      const dx = o.pos.x - v.pos.x;
      const dz = o.pos.z - v.pos.z;
      const along = dx * fx + dz * fz;
      if (along > 0 || along < -(this.halfLen + (o.halfLength || 2.2) + 6)) continue;
      if (Math.abs(dx * fz - dz * fx) < this.halfW + (o.halfWidth || 0.9) + 0.6) return false;
    }
    return true;
  }

  /** which side (+1 left / −1 right) has room to pass the leader, 0 none */
  _freeSide() {
    const v = this.vehicle;
    const list = G.vehicles ? G.vehicles.list : null;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    let leftBad = false;
    let rightBad = false;
    const lane = this.cur.lane;
    if (!lane) return 0;
    for (let i = 0; list && i < list.length; i++) {
      const o = list[i];
      if (o === v || o === this.lead) continue;
      const dx = o.pos.x - v.pos.x;
      const dz = o.pos.z - v.pos.z;
      const along = dx * fx + dz * fz;
      // (after a long wait a shorter clear stretch will do)
      if (along < -8 || along > (this.blockedT > 15 ? 22 : 45)) continue;
      const lat = dx * fz - dz * fx;
      if (lat > 0.5 && lat < 6) leftBad = true;
      if (lat < -0.5 && lat > -6) rightBad = true;
    }
    // prefer the right side (centre / overtaking side) when it is our own carriageway
    if (!rightBad) return -1;
    // the curb side only when there is a lane there (never across the pavement)
    if (!leftBad && lane.left !== null) return 1;
    return 0;
  }

  _indicators() {
    const v = this.vehicle;
    let ind = 0;
    if (this.lcT > 0) ind = this.dirLC > 0 ? -1 : 1;
    else if (this.pullT > 0 || this.react === 'crash' || this.react === 'abandoned') ind = 2;
    else if (this.S.nEv) {
      const e = this.S.ev[0];
      if (e.d < 35 && e.turn === 'left') ind = -1;
      else if (e.d < 35 && e.turn === 'right') ind = 1;
    } else if (this.cur.onConn && this.cur.el && this.cur.el.turn) {
      const t = this.cur.el.turn;
      ind = t === 'left' ? -1 : t === 'right' ? 1 : 0;
    }
    if (ind !== this.indicator) {
      this.indicator = ind;
      if (v.setIndicator && (this.lod === 'physics' || this.distCam < 160)) v.setIndicator(ind);
    }
  }

  /** decides rail vs physics (traffic / budget pass may override) */
  _lodWanted() {
    const v = this.vehicle;
    const R = aiDrivers.physicsRadius;
    if (!this.railAllowed || !this.laneMode || !this.cur.valid || this.react === 'abandoned') {
      this.wantPhys = true;
      return;
    }
    if (v.mode === 'physics' && this.distP < aiDrivers.railRadius) this.wantPhys = true;
    else if (v.mode === 'rail' && this.distP > R) this.wantPhys = false;
    else this.wantPhys = this.distP < R;
    // never in rail while off the path or upside down — unless the vehicle system holds the body (its chunk
    // has no colliders: beyond the physics ring): there is nothing to drive on, the rail is the only way it
    // can move at all, and a held car off its lane would otherwise stand there until it is despawned
    if (v.mode === 'physics' && v.suspended !== true && (this.offPath > 1.6 || v.upsideDown || this.stuckT > 0.5 || this.recT > 0 || this.kturn || this.blockKind || Math.abs(this.latOff) > 0.6 || Math.abs(this.latErr) > 1)) this.wantPhys = true;
  }

  // ---- modes --------------------------------------------------------------------------------------

  _modeThink(dt) {
    const v = this.vehicle;
    const t = this.target;
    const tp = t ? t.pos || t : null;
    this.direct = false;
    switch (this.mode) {
      case 'flee': {
        if (this.threatEnt && this.threatEnt.pos && this.threatEnt.alive !== false) {
          this.threat.x = this.threatEnt.pos.x;
          this.threat.z = this.threatEnt.pos.z;
        } else if (tp && Number.isFinite(tp.x)) {
          this.threat.x = tp.x;
          this.threat.z = tp.z;
        }
        this.fleeT -= dt;
        const far = Math.hypot(v.pos.x - this.threat.x, v.pos.z - this.threat.z) > 260;
        if (this.fleeT <= 0 || far) {
          this.mode = this.prevMode === 'flee' ? 'cruise' : this.prevMode || 'cruise';
          this.threatEnt = null;
          this.cur.replan();
        }
        if (!this.cur.valid && !this.acquire(60)) {
          this.direct = true;
          this.dTarget.x = v.pos.x * 2 - this.threat.x;
          this.dTarget.z = v.pos.z * 2 - this.threat.z;
          this.dSpeed = v.def.maxSpeed * 0.7;
          this.dStop = 0;
        }
        break;
      }
      case 'pursue':
      case 'ram':
      case 'escort':
      case 'follow':
        this._chaseThink(dt, tp);
        break;
      case 'goto':
        if (this.dest && !this.arrived) {
          const d = Math.hypot(v.pos.x - this.dest.x, v.pos.z - this.dest.z);
          if (d < 9 + this.halfLen && Math.abs(v.speed) < 0.8 && this.age > 0.5) this._arrive();
          else if (!this.route && d < 30 && this.stillT > 3.5 && this.age > 1.5 && this.obstGap < 12) this._arrive(); // blocked right next to it: as close as it gets
          else {
            if (!this.route && !this.pathPending && !this.directGoal && now() - this.routeT > 4) aiDrivers.requestPath(this, this.dest.x, this.dest.z);
            // no road route (none, rejected as a long detour, or not computed yet): head straight there
            if (!this.route && (this.directGoal || (d < 70 && !this.pathPending))) this._directTo(this.dest.x, this.dest.z, Math.min(12, v.def.maxSpeed * 0.5), 3 + this.halfLen);
          }
          if (this._needReroute && !this.pathPending && now() - this.routeT > 3) {
            this._needReroute = false;
            aiDrivers.requestPath(this, this.dest.x, this.dest.z);
          }
        } else if (this.arrived) this.vDes = 0;
        break;
      case 'race':
        this._raceThink();
        break;
      case 'park':
        this._parkThink(dt);
        break;
      case 'bus':
        this._busThink(dt);
        break;
      case 'taxi':
        this.taxiT -= dt;
        if (this.taxiT <= 0 && !this.stopPoint && this.cur.valid && !this.cur.onConn && this.cur.remaining > 40) {
          this.taxiT = 50 + Math.random() * 80;
          this.cur.walk(25, _q);
          const lx = _q.x + _q.dz * (this.cur.lane.width * 0.45);
          const lz = _q.z - _q.dx * (this.cur.lane.width * 0.45);
          this.stopAt({ x: lx, z: lz }, 4 + Math.random() * 4);
        }
        break;
      default:
        break;
    }
    // stop-point bookkeeping (taxi / bus / scripted)
    if (this.stopPoint) {
      const d = Math.hypot(v.pos.x - this.stopPoint.x, v.pos.z - this.stopPoint.z);
      if (d < this.halfLen + 5 && Math.abs(v.speed) < 0.6) {
        this.stopHeld += dt;
        this.latGoal = this.cur.lane ? Math.max(0, (this.cur.lane.width - this.halfW * 2) * 0.5 + 0.5) : 0;
        if (this.stopHeld >= this.stopWait && this._mergeClear()) {
          const cb = this.stopCb;
          this.stopPoint = null;
          this.stopCb = null;
          this.latGoal = 0;
          if (cb) {
            try {
              cb(this);
            } catch (err) {
              reportError(err, 'aiDrivers', 'stopAt callback');
            }
          }
        }
      } else if (d < 30) this.latGoal = this.cur.lane ? Math.max(0, (this.cur.lane.width - this.halfW * 2) * 0.5 + 0.4) : 0;
    }
    // pull-over latitude towards the curb
    if (this.pullT > 0) {
      this.pullT -= dt;
      const lane = this.cur.lane;
      if (lane && lane.left === null) this.latGoal = Math.max(0, (lane.width - this.halfW * 2) * 0.5 + 0.55);
      if (this.pullT <= 0 && !this.stopPoint && !this.blockKind) {
        if (this._mergeClear()) this.latGoal = 0;
        else this.pullT = 0.4;
      }
    } else if (this.bicycle && !this.blockKind && !this.stopPoint && !this.dodging) {
      // two-wheelers keep to the curb side of the lane, but take the centre through junctions
      const lane = this.cur.lane;
      this.latGoal = lane && !this.cur.onConn && this.cur.remaining > 30 && this.cur.el.cum && this.cur.s > 12 ? Math.max(0, lane.width * 0.5 - 0.75) : 0;
    }
  }

  _arrive() {
    if (this.arrived) return;
    this.arrived = true;
    const cb = this.onArrive;
    if (cb) {
      try {
        cb(this);
      } catch (err) {
        reportError(err, 'aiDrivers', 'onArrive');
      }
    }
  }

  /** direct steering (off the lane graph) towards (x, z) at speed, stopping `stop` m before */
  _directTo(x, z, speed, stop) {
    this.direct = true;
    this.dTarget.x = x;
    this.dTarget.z = z;
    this.dSpeed = speed;
    this.dStop = stop || 0;
  }

  _chaseThink(dt, tp) {
    const v = this.vehicle;
    if (!tp || !Number.isFinite(tp.x)) {
      this.direct = false;
      if (this.mode === 'escort' || this.mode === 'follow') return;
      this.vDes = 0;
      return;
    }
    const t = this.target;
    const tv = t && t.velocity ? t.velocity : null;
    const dx = tp.x - v.pos.x;
    const dz = tp.z - v.pos.z;
    const dist = Math.hypot(dx, dz);
    const isVeh = t && t.type === 'vehicle';
    const onFoot = t && (t.type === 'player' || t.type === 'npc') && !t.vehicle;
    const near = this.mode === 'ram' ? 120 : this.mode === 'escort' || this.mode === 'follow' ? 30 : 65;
    if (dist > near && !onFoot) {
      // far: follow the road network towards the target (re-routed every few seconds)
      if (!this.pathPending && now() - this.routeT > (dist > 250 ? 5 : 2.5)) {
        if (!this.dest) this.dest = { x: 0, z: 0 };
        this.dest.x = tp.x;
        this.dest.z = tp.z;
        this.goal = null;
        aiDrivers.requestPath(this, tp.x, tp.z);
      }
      if (!this.cur.valid) this.acquire(60);
      if (!this.route && dist < 160) this._directTo(tp.x, tp.z, v.def.maxSpeed * 0.8, 0);
      return;
    }
    // near: direct tactics
    const ag = this.aggression;
    let tactic = this.tactic;
    if (this.mode === 'ram') tactic = 'ram';
    else if (this.mode === 'escort' || this.mode === 'follow') tactic = 'follow';
    else if (!tactic) tactic = onFoot ? 'stop' : ag < 0.35 ? 'tail' : ag < 0.6 ? 'ram' : ag < 0.82 ? 'pit' : 'box';
    const tvx = tv ? tv.x : 0;
    const tvz = tv ? tv.z : 0;
    const tSpeed = Math.hypot(tvx, tvz);
    const tyaw = isVeh && Number.isFinite(t.yaw) ? t.yaw : tSpeed > 1 ? Math.atan2(tvx, tvz) : 0;
    const tfx = Math.sin(tyaw);
    const tfz = Math.cos(tyaw);
    const lead = clamp(dist / Math.max(5, Math.abs(v.speed) + 3), 0, 1.4);
    let px = tp.x + tvx * lead;
    let pz = tp.z + tvz * lead;
    let speed = tSpeed + 8 + ag * 10;
    let stop = 0;
    const tl = isVeh ? t.halfLength || 2.3 : 0.5;
    const tw = isVeh ? t.halfWidth || 0.9 : 0.5;
    switch (tactic) {
      case 'tail':
      case 'follow': {
        const gapWanted = tactic === 'follow' ? 7 + this.halfLen + tl : 12 + this.halfLen + tl;
        px = tp.x - tfx * gapWanted;
        pz = tp.z - tfz * gapWanted;
        const behind = Math.hypot(px - v.pos.x, pz - v.pos.z);
        speed = tSpeed + clamp(behind * 0.5, -tSpeed, 12);
        if (dist < gapWanted * 0.7) speed = Math.max(0, tSpeed - 3);
        break;
      }
      case 'pit': {
        // aim at the rear quarter on our side, then steer into it
        const lat = (dx * tfz - dz * tfx) > 0 ? -1 : 1; // which side we are on relative to target
        const along = -(dx * tfx + dz * tfz);
        const ox = tp.x - tfx * (tl * 0.6) + tfz * lat * (tw + this.halfW * (along > -this.halfLen ? 0.6 : 1.2)) * -1;
        const oz = tp.z - tfz * (tl * 0.6) - tfx * lat * (tw + this.halfW * (along > -this.halfLen ? 0.6 : 1.2)) * -1;
        px = ox + tvx * lead;
        pz = oz + tvz * lead;
        speed = tSpeed + 6;
        break;
      }
      case 'box':
        px = tp.x + tfx * (tl + 6) + tvx * lead;
        pz = tp.z + tfz * (tl + 6) + tvz * lead;
        speed = tSpeed + 5;
        break;
      case 'stop':
        stop = 6.5 + this.halfLen;
        speed = clamp(dist * 0.6, 0, 22);
        if (dist < stop + 1.5 && Math.abs(v.speed) < 1) this.arrived = true;
        break;
      default: // ram
        speed = Math.max(tSpeed + 10, 16) + ag * 12;
        break;
    }
    speed = Math.min(speed, v.def.maxSpeed);
    this._directTo(px, pz, speed, stop);
  }

  _raceThink() {
    const cps = this.checkpoints;
    const v = this.vehicle;
    if (!cps || !cps.length) return;
    const cp = cps[this.cpIdx];
    if (!cp) return;
    const d = Math.hypot(v.pos.x - cp.x, v.pos.z - cp.z);
    if (d < (cp.radius || 14)) {
      const idx = this.cpIdx;
      this.cpIdx++;
      if (this.cpIdx >= cps.length) {
        this.lap++;
        if (this.lap >= this.loops) {
          this.cpIdx = cps.length - 1;
          this.mode = 'stop';
          this.arrived = true;
          this.route = null;
          this.goal = null;
        } else this.cpIdx = 0;
      }
      if (this.onCheckpoint) {
        try {
          this.onCheckpoint(this, idx, this.lap);
        } catch (err) {
          reportError(err, 'aiDrivers', 'onCheckpoint');
        }
      }
      if (this.mode === 'race') {
        const n = cps[this.cpIdx];
        this.dest = this.dest || { x: 0, z: 0 };
        this.dest.x = n.x;
        this.dest.z = n.z;
        this.goal = null;
        aiDrivers.requestPath(this, n.x, n.z);
      }
      return;
    }
    // no road between checkpoints: straight line
    if (!this.route && !this.pathPending) this._directTo(cp.x, cp.z, v.def.maxSpeed * 0.9, 0);
  }

  _parkThink(dt) {
    const v = this.vehicle;
    const sp = this.parkSpot;
    if (sp) {
      const d = Math.hypot(v.pos.x - sp.x, v.pos.z - sp.z);
      const yaw = Number.isFinite(sp.yaw) ? sp.yaw : v.yaw;
      if (d < 0.9 || (d < 2 && Math.abs(v.speed) < 0.3)) {
        this.arrivedPark = true;
        this.vDes = 0;
        this.direct = true;
        this.dTarget.x = sp.x + Math.sin(yaw) * 5;
        this.dTarget.z = sp.z + Math.cos(yaw) * 5;
        this.dSpeed = 0;
        if (!this.arrived) {
          this._arrive();
          v.parked = true;
        }
        return;
      }
      if (d < 22) {
        // final approach: line up along the bay's yaw
        const ax = sp.x - Math.sin(yaw) * Math.min(d * 0.6, 5);
        const az = sp.z - Math.cos(yaw) * Math.min(d * 0.6, 5);
        const dd = Math.hypot(ax - v.pos.x, az - v.pos.z);
        this._directTo(dd > 1.2 ? ax : sp.x, dd > 1.2 ? az : sp.z, clamp(d * 0.35, 1.2, 5), 0);
        return;
      }
      if (!this.dest || this.dest.x !== sp.x || this.dest.z !== sp.z) this.setDest(sp.x, sp.z);
      return;
    }
    // no spot: pull over to the curb and stop
    const lane = this.cur.lane;
    this.latGoal = lane && lane.left === null ? Math.max(0, (lane.width - this.halfW * 2) * 0.5 + 0.6) : 0;
    if (Math.abs(this.latOff - this.latGoal) < 0.3) this.arrivedPark = true;
    if (this.arrivedPark && Math.abs(v.speed) < 0.3 && !this.arrived) {
      this._arrive();
      v.parked = true;
    }
  }

  _busThink(dt) {
    this.busT -= dt;
    if (this.busT > 0 || this.stopPoint || !this.cur.valid) return;
    this.busT = 1.5;
    const W = G.world;
    if (!W || !W.poisNear) return;
    const v = this.vehicle;
    const list = W.poisNear(v.pos.x, v.pos.z, 70, 'bus_stop');
    if (!list || !list.length) return;
    this.cur.sample(4, 60, this.S);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p === this.busLast) continue;
      const hit = this.S.locate(p.x, p.z, 9, _loc);
      if (!hit || hit.d < 12 || hit.lat < -1) continue;
      this.busLast = p;
      this.stopAt(p, 6 + Math.random() * 4);
      break;
    }
  }

  // ---- per tick ------------------------------------------------------------------------------------

  tick(dt) {
    const v = this.vehicle;
    if (!v || v.alive === false || !v.body) {
      this.detach();
      return;
    }
    if (v.driver && v.driver.type === 'player' && !this.force) {
      // the player took the wheel
      G.events.emit('traffic:taken', { driver: this, vehicle: v });
      this.detach();
      return;
    }
    this.age += dt;
    // a two-wheeler whose visible rider was only released by the occupant LOD (beyond
    // `occupantRadius` of the camera) must not lie down: the bike controller marks it fallen
    // when seat 0 empties at speed, and the AI then pushed a bike with no drive until it gave
    // up 'stuck'. A crash (a recent collision) still leaves it lying.
    const ctl = v.controller;
    if (ctl && ctl.fallen && !v.driver && !v.wrecked && !this.hopeless && this.react !== 'abandoned' && now() - this._hitT > 2) ctl.fallen = false;
    if (v.wrecked || !v.isDrivable()) {
      this._disabled(dt);
      return;
    }
    if (this.hopeless && this.mode !== 'race' && this._hopelessTick(dt)) return;
    if (this.honkT > 0) this.honkT -= dt;
    if (this.lcT > 0) this.lcT -= dt;
    if (this.rayT > 0) this.rayT -= dt;
    this.stillT = Math.abs(v.speed) < 0.3 ? this.stillT + dt : 0;
    if (this.recWindow > 0) {
      this.recWindow -= dt;
      if (this.recWindow <= 0) this.recTries = 0;
    }
    reactTick(this, dt);
    if (!this.active) return;
    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT += this.lod === 'rail' ? 0.22 + Math.random() * 0.06 : 0.09 + Math.random() * 0.02;
      if (this.thinkT < 0) this.thinkT = 0.05;
      this.think(dt > 0.05 ? dt : this.lod === 'rail' ? 0.25 : 0.1);
    }
    // lateral offset relaxes towards its goal
    const lg = this.latGoal;
    if (this.latOff !== lg) {
      const st = this.latRate * dt;
      this.latOff = Math.abs(lg - this.latOff) <= st ? lg : this.latOff + Math.sign(lg - this.latOff) * st;
    }
    // longitudinal estimate between thinks
    const speed = Math.max(0, this.curSpeed);
    if (this.leadGap < Infinity) this.leadGap -= (speed - this.leadV) * dt;
    if (this.stopGap < Infinity) this.stopGap -= speed * dt;
    if (this.obstGap < Infinity) {
      this.obstGap -= speed * dt;
      const ob = this._obst;
      for (let i = 0; i < 6; i++) ob[i] -= speed * dt;
    }
    let acc;
    if (this.direct) {
      acc = this._directAcc(speed);
    } else {
      const P = this.P;
      const a1 = idm(speed, this.vDes, this.leadGap, speed - this.leadV, P, this.aMax, this.bComf);
      // stop lines: pull up to the line (no standstill gap)
      const a2 = this.stopGap < 400 ? idm(speed, this.vDes, this.stopGap, speed, P, this.aMax, this.bComf, 1.0) : a1;
      acc = a1 < a2 ? a1 : a2;
      // a stop line we can no longer reach comfortably is still a stop line: full braking
      if (this.stopGap < 400 && this.stopGap < speed * speed / (2 * this.bComf) * 0.5 && acc > -this.vehicle.def.braking) acc = Math.min(acc, -speed * speed / (2 * Math.max(0.3, this.stopGap)));
    }
    this.acc = acc;
    if (this.lod === 'rail' && v.mode !== 'frozen' && !this.direct) this._railTick(dt, acc);
    else this._physTick(dt, acc, speed);
    // telemetry
    const T = aiDrivers.telemetry;
    T.vehicleSeconds += dt;
    // red-light compliance: the signal state when crossing the stop line (lane → junction connector)
    const onC = this.cur.onConn;
    if (onC && !this._telConn && this.cur.el && this.cur.el.a && this.cur.el.a.id !== this._telLane && G.roads.laneRule(this.cur.el.a) === 'signal') {
      this._telLane = this.cur.el.a.id;
      T.signalCrossings++;
      if (G.roads.laneSignal(this.cur.el.a) === 'red' && !this.siren && this.react !== 'panic' && this.mode !== 'flee') {
        if ((this.yellowGo || this.committed) && !this.redGo) T.lateAmber++;
        else T.redRuns++;
        if (this.redGo) T.redRunsIntended++;
        if (aiDrivers.debugLog && aiDrivers.debugLog.length < 40) aiDrivers.debugLog.push('red ' + v.def.id + ' ' + this.describe() + ' lane=' + this.cur.el.a.id + ' persona=' + this.persona);
      }
    }
    this._telConn = onC;
    if (this.lod === 'physics' && !this.direct && this.cur.valid && this.lcT <= 0 && this.latGoal === 0 && !this.cur.onConn && speed > 3) {
      const e = Math.abs(this.latErr);
      T.latErrSum += e;
      T.latErrN++;
      if (e > T.latErrMax) T.latErrMax = e;
      if (e > 1.2 && aiDrivers.debugLog && aiDrivers.debugLog.length < 15) aiDrivers.debugLog.push('lat ' + e.toFixed(2) + ' ' + v.def.id + ' ' + this.describe() + ' s=' + this.cur.s.toFixed(1) + '/' + this.cur.el.length.toFixed(1) + ' lane=' + this.cur.lane.id + ' off=' + this.latOff.toFixed(2) + ' goal=' + this.latGoal + ' react=' + this.react + ' age=' + this.age.toFixed(1));
    }
  }

  _directAcc(speed) {
    const v = this.vehicle;
    const dx = this.dTarget.x - v.pos.x;
    const dz = this.dTarget.z - v.pos.z;
    const dist = Math.hypot(dx, dz);
    let want = this.dSpeed;
    if (this.dStop > 0) {
      const g = dist - this.dStop;
      want = Math.min(want, Math.sqrt(Math.max(0, 2 * this.bComf * 1.3 * Math.max(0, g))));
    }
    // sharp heading change: slow down
    let ang = wrapPi(Math.atan2(dx, dz) - v.yaw);
    const turn = Math.abs(ang);
    if (turn > 0.5) want = Math.min(want, Math.max(4, 14 - turn * 8));
    // obstacle in front (raycast)
    if (this.obstGap < 30) want = Math.min(want, Math.sqrt(Math.max(0, 2 * this.bComf * (this.obstGap - 2))));
    this.vDes = want;
    void ang;
    return idm(speed, want, Infinity, 0, this.P, Math.max(this.aMax, 3), this.bComf);
  }

  _railTick(dt, acc) {
    const v = this.vehicle;
    let spd = this.railSpeed + acc * dt;
    if (spd < 0) spd = 0;
    if (spd > this.vDes + 3 && acc > 0) spd = this.vDes + 3;
    this.railSpeed = spd;
    const cur = this.cur;
    if (!cur.valid) {
      if (!this.acquire(40)) {
        this.lod = 'physics';
        if (v.mode === 'rail') v.setMode('physics');
      }
      return;
    }
    cur.advance(spd * dt);
    if (cur.ended && spd > 0) this.railSpeed = 0;
    const r = polyPoint(cur.el, cur.s, _p);
    const f = cur.walk(this.wb, _q);
    const lo = this.latOff;
    const rx = r.x + r.dz * lo;
    const rz = r.z - r.dx * lo;
    const fx = f.x + f.dz * lo;
    const fz = f.z - f.dx * lo;
    let hx = fx - rx;
    let hz = fz - rz;
    const hl = Math.hypot(hx, hz);
    if (hl > 1e-3) {
      hx /= hl;
      hz /= hl;
    } else {
      hx = r.dx;
      hz = r.dz;
    }
    const k = -this.rearZ;
    const cx = rx + hx * k;
    const cz = rz + hz * k;
    const cy = r.y + (f.y - r.y) * (this.wb > 0 ? k / this.wb : 0.5);
    const yaw = Math.atan2(hx, hz);
    if (!v.setRailTransform(cx, cy, cz, yaw, spd)) {
      // held in physics (near the player / hit): keep driving with the controls
      this.lod = 'physics';
      this._physTick(dt, acc, Math.max(0, v.speed));
    }
    this.latErr = 0;
    this.offPath = 0;
  }

  _physTick(dt, acc, speed) {
    const v = this.vehicle;
    if (v.mode === 'rail') {
      // asked for physics but still a rail body: switch (keeps the motion)
      v.setMode('physics');
    }
    if (v.mode === 'frozen') {
      if (this.mode === 'park' && this.arrived) return;
      v.setMode('physics');
    }
    this.lod = 'physics';
    v.autoReverse = false;
    const yaw = v.yaw;
    const hx = Math.sin(yaw);
    const hz = Math.cos(yaw);
    const rx = v.pos.x + hx * this.rearZ;
    const rz = v.pos.z + hz * this.rearZ;
    let tx;
    let tz;
    let Ld;
    if (this.kturn) {
      this._kturnTick(dt, speed);
      return;
    }
    // recovery: reverse out
    if (this.recT > 0) {
      this.recT -= dt;
      ctl.throttle = this.long ? -0.85 : -0.65;
      ctl.brake = 0;
      ctl.steer = this.recSteer;
      ctl.handbrake = false;
      ctl.boost = false;
      v.setControls(ctl);
      if (this.recT <= 0) {
        this.stuckT = 0;
        // re-snap the cursor to the lane we backed onto (heading-aware; it may have been
        // cleared while pushed off the network — then think() steers back directly)
        if (!this.direct) this.acquire(30);
      }
      return;
    }
    if (this.direct || !this.cur.valid) {
      tx = this.dTarget.x;
      tz = this.dTarget.z;
      Ld = Math.max(3, Math.hypot(tx - rx, tz - rz));
      this.latErr = 0;
      this.offPath = 0;
    } else {
      const pr = this.cur.project(rx, rz);
      this.latErr = pr.lat - this.latOff;
      this.offPath = Math.abs(pr.lat) > 2.2 ? Math.abs(pr.lat) - 2.2 : 0;
      if (pr.dist > 30) {
        // lost the lane (pushed off / teleported): re-acquire
        if (!this.acquire(30)) {
          this.cur.clear();
          return;
        }
      }
      Ld = clamp(3.5 + 0.75 * speed + Math.abs(pr.lat) * 0.5, 5.5, this.mode === 'race' ? 34 : 28);
      if (this.cur.onConn) Ld = Math.max(4.5, Ld * 0.8);
      const w = this.cur.walk(Ld, _q);
      const lo = this.latOff;
      tx = w.x + w.dz * lo;
      tz = w.z - w.dx * lo;
    }
    // pure pursuit from the rear axle
    const dx = tx - rx;
    const dz = tz - rz;
    const fwdC = dx * hx + dz * hz;
    const leftC = dx * hz - dz * hx;
    const L2 = Math.max(1, dx * dx + dz * dz);
    let kappa = (2 * leftC) / L2;
    const R = v.turnRadius ? v.turnRadius(Math.max(speed, 2)) : 6;
    const kMax = 1 / Math.max(1, R);
    if (fwdC < 0) kappa = (leftC >= 0 ? 1 : -1) * kMax * 1.2;
    const lim = Math.atan(this.wb * kMax);
    let steer = -Math.atan(this.wb * kappa) / (lim > 1e-3 ? lim : 0.6);
    steer = clamp(steer, -1, 1);
    // pulling away on a plain lane: no full-lock swing at walking pace (the car eases onto the
    // lane tangent instead of swinging wide across it)
    if (!this.direct && !this.tracked && this.cur.valid && !this.cur.onConn && speed < 4 && fwdC > 0 && this.cur.remaining > 12 && Math.abs(this.latGoal - this.latOff) < 0.05 && Math.abs(this.latErr) < 0.8 && !this.blockKind) {
      const cap = 0.25 + speed * 0.12;
      steer = clamp(steer, -cap, cap);
    }
    // longitudinal
    let thr = 0;
    let brk = 0;
    let hb = false;
    const def = v.def;
    const vTarget = speed + acc * 0.7;
    const want = this.direct ? this.vDes : this.vDes;
    if (want < 0.3 && speed < 0.5 && (acc < 0.2 || this.stopGap < 2.5 || this.leadGap < 3)) {
      brk = 1;
      this.thrI = 0;
      this.holdT += dt;
      hb = this.holdT > 1.2;
    } else {
      this.holdT = 0;
      if (acc > -0.35) {
        const err = vTarget - speed;
        // grade ahead (hill starts): feed forward, never roll back into the car behind
        const S = this.S;
        let grade = 0;
        if (S.n > 2 && !this.direct) {
          const k = S.n > 3 ? 3 : S.n - 1;
          const dd = S.d[k] - S.d[0];
          if (dd > 1) grade = clamp((S.y[k] - S.y[0]) / dd, -0.3, 0.3);
        }
        const rolling = v.speed < -0.2;
        this.thrI = clamp(this.thrI + err * dt * 0.12 + (rolling ? dt * 0.8 : 0), 0, grade > 0.03 || rolling ? 0.9 : 0.55);
        const ff = 0.08 + 0.55 * (speed / Math.max(10, def.maxSpeed)) * (speed / Math.max(10, def.maxSpeed)) * 2.2 + Math.max(0, grade) * 2.4;
        thr = clamp(err * 0.35 + ff + this.thrI, 0, 1);
        if (acc > this.aMax * 0.8 && speed < 6) thr = Math.max(thr, 0.55);
        if (rolling && this.mode !== 'race') {
          // throttle + brake would be a burnout: stop the roll first, pull away with more throttle
          thr = 0;
          brk = 1;
        }
      } else {
        this.thrI *= 0.9;
        brk = clamp(-acc / Math.max(3, def.braking * 0.8), 0.05, 1);
      }
    }
    // tracked (skid steer): the steer input is a yaw rate, the throttle a target speed — pivot on
    // the spot when the path is well off the nose (never reverse round a corner)
    if (this.tracked) {
      // (brake at a standstill would make the tracks reverse: hold with a zero target speed)
      const ang = Math.atan2(leftC, fwdC);
      const vmaxT = Math.max(5, def.maxSpeed || 17);
      let tv = acc > -0.35 ? Math.min(want, speed + Math.max(0, acc) * 1.2 + 0.8) : Math.max(0, speed + acc * 0.8);
      if (want < 0.3) tv = 0;
      brk = acc < -3 && speed > 1.3 ? clamp(-acc / 8, 0, 1) : 0;
      hb = false;
      if (this.pivotT > 0) {
        this.pivotT -= dt;
        thr = 0;
        brk = 0;
        steer = -this.pivotDir;
        this.pivoting = true;
      } else if (Math.abs(ang) > 0.7 && want > 0.3) {
        // turn in place (slow down first)
        thr = 0;
        brk = speed > 1.5 ? 0.6 : 0;
        steer = clamp(-ang * 1.4, -1, 1);
        this.pivoting = true;
      } else {
        this.pivoting = false;
        steer = clamp(-ang * 1.8, -1, 1);
        thr = brk > 0 ? 0 : clamp(tv / vmaxT, 0, 1) * (Math.abs(ang) > 0.35 ? 0.6 : 1);
      }
    }
    // stuck detection: want to go, nothing ahead, not moving
    // (not while the vehicle system holds the body because its chunk has no colliders yet — a forced
    // physics driver (`rail: false`) beyond the physics ring: it waits for the ground, it is not wedged,
    // and must not reverse / re-route / give up 'stuck' over it)
    const blocked = this.leadGap < 5 || this.stopGap < 5 || this.react || this.pivoting || v.suspended === true;
    // (tracks: the throttle is a target speed, any positive one is a push)
    const push = (this.tracked ? thr > 0.04 && !this.pivoting : thr > 0.3) && v.suspended !== true;
    if (want > 2 && !blocked && Math.abs(v.speed) < 0.4 && push) {
      this.stuckT += dt;
      if (this.stuckT > 2.8) this._recover();
    } else this.stuckT = Math.max(0, this.stuckT - dt * 0.5);
    // pushing against something unseen (wedged on a kerb / pole / another car): back out too
    if (want > 1 && push && Math.abs(v.speed) < 0.3) {
      this.pushT += dt;
      if (this.pushT > 4.5) {
        this.pushT = 0;
        this._recover();
      }
    } else this.pushT = Math.max(0, this.pushT - dt);
    // no real progress although it keeps driving: wedged on debris (a toppled pole, a wreck),
    // the body jitters and reads as speed, so the two checks above never fire — measure the
    // distance actually covered instead
    if (want > 2 && push && !blocked) {
      if (this.progT <= 0) {
        this.progX = v.pos.x;
        this.progZ = v.pos.z;
      }
      this.progT += dt;
      if (this.progT >= 4) {
        const dx = v.pos.x - this.progX;
        const dz = v.pos.z - this.progZ;
        this.progT = 0;
        if (dx * dx + dz * dz < 1) this._recover();
      }
    } else this.progT = 0;
    ctl.throttle = thr;
    ctl.brake = brk;
    ctl.steer = steer;
    ctl.handbrake = hb;
    ctl.boost = this.mode === 'race' && speed > 15 && Math.abs(steer) < 0.15 && this.leadGap > 30 && (def.flags && def.flags.nitro) ? true : false;
    v.setControls(ctl);
    // flipped
    if (v.upsideDown) {
      this.flipT += dt;
      if (this.flipT > 3) this._giveUp('flipped');
    } else this.flipT = 0;
  }

  /** does a U-turn connector fit the turning circle (with a little kerb overhang)? */
  _uturnFits(c) {
    const p = c.points;
    if (!p || p.length < 2) return true;
    const a = p[0];
    const b = p[p.length - 1];
    const w = Math.hypot(b.x - a.x, b.z - a.z);
    const v = this.vehicle;
    const R = v.turnRadius ? v.turnRadius(2) : this.wb / 0.68;
    return w * 0.5 + 0.6 >= R + (this.tracked ? -99 : 0);
  }

  /** begins a three-point turn from the end of lane A onto lane T (the U-turn's destination) */
  _startKturn(A, T) {
    if (!A || !T) return;
    const pa = polyPoint(A, A.length, _p);
    const ox = pa.x;
    const oz = pa.z;
    const fx = pa.dx;
    const fz = pa.dz;
    const pt = polyPoint(T, 0, _q);
    // lateral of T's start in A's end frame (left vector = (fz, -fx)); side +1 = left, -1 = right
    const latT = (pt.x - ox) * fz - (pt.z - oz) * fx;
    const side = latT >= 0 ? 1 : -1;
    const kerbLanes = A.left !== null && A.left !== undefined ? 1 : 0;
    this.kturn = {
      phase: 1, t: 0, pt: 0, still: 0, wait: 0, cycles: 0, side, ox, oz, fx, fz, target: T,
      yawT: Math.atan2(pt.dx, pt.dz),
      near: -(A.width * (0.5 + kerbLanes)) - 0.25,
      far: Math.abs(latT) + T.width * 0.5 + 0.25,
    };
    this.latOff = 0;
    this.latGoal = 0;
    this.blockKind = 0;
    this.recT = 0;
    this.stuckT = 0;
    this.pushT = 0;
    this.progT = 0;
    aiDrivers.telemetry.kturns++;
  }

  /** lateral position (towards the turn side) of a point in the three-point-turn frame */
  _kU(x, z) {
    const k = this.kturn;
    return ((x - k.ox) * k.fz - (z - k.oz) * k.fx) * k.side;
  }

  /** clear distance along the heading (dir +1 forward / −1 back) from the bumper, up to `max` */
  _kRay(dir, max) {
    const v = this.vehicle;
    const ph = G.physics;
    if (!ph || !ph.raycast) return Infinity;
    if (!this._kOpts) {
      const Gr = ph.GROUPS || {};
      this._kOpts = { groups: (Gr.STATIC | 0) | (Gr.PROP | 0) | (Gr.VEHICLE | 0) | (Gr.DEBRIS | 0), excludeBody: null };
    }
    const hx = Math.sin(v.yaw) * dir;
    const hz = Math.cos(v.yaw) * dir;
    const off = dir > 0 ? this.halfLen + 0.05 : this.halfLen + 0.05;
    _rayO.x = v.pos.x + hx * off;
    _rayO.y = v.pos.y + 0.45;
    _rayO.z = v.pos.z + hz * off;
    _rayD.x = hx;
    _rayD.y = 0;
    _rayD.z = hz;
    this._kOpts.excludeBody = v.body;
    const hit = ph.raycast(_rayO, _rayD, max, this._kOpts);
    this._kOpts.excludeBody = null;
    if (!hit || (hit.normal && hit.normal.y > 0.8)) return Infinity;
    this._kHitVeh = !!(hit.entity && hit.entity.type === 'vehicle');
    return hit.distance;
  }

  /**
   * three-point turn: forward on full lock towards the new lane until the far kerb (or anything
   * in front), back on the opposite lock until the near kerb, forward again — repeated up to 4
   * times — until the car points along the new lane; then the cursor is put on that lane
   */
  _kturnTick(dt, speed) {
    const k = this.kturn;
    const v = this.vehicle;
    k.t += dt;
    k.pt += dt;
    const yaw = v.yaw;
    const hx = Math.sin(yaw);
    const hz = Math.cos(yaw);
    const err = wrapPi(k.yawT - yaw);
    const fwd = k.phase !== 2;
    const sd = fwd ? this.halfLen : -this.halfLen;
    const bx = v.pos.x + hx * sd;
    const bz = v.pos.z + hz * sd;
    const lx = hz * this.halfW;
    const lz = -hx * this.halfW;
    const u1 = this._kU(bx + lx, bz + lz);
    const u2 = this._kU(bx - lx, bz - lz);
    const sp = v.speed;
    let thr = 0;
    let brk = 0;
    let steer = 0;
    let next = 0; // 0 stay, 1 switch direction, 2 done
    if (Math.abs(err) < (fwd && k.pt > 0.6 ? 0.3 : 0.18) && fwd) next = 2;
    else if (k.t > 40 || k.cycles > 4) next = 3;
    else {
      // something right in the way of the motion (kerb posts, walls, cars)
      const ray = (this._kRayT = (this._kRayT || 0) - dt) <= 0 ? this._kRay(fwd ? 1 : -1, 1.6) : this._kLast;
      if (this._kRayT <= 0) {
        this._kRayT = 0.1;
        this._kLast = ray;
      }
      if (ray < 0.9 && this._kHitVeh && k.wait < 4) {
        // a car right behind / in front: wait for it before giving up this move
        k.wait += dt;
        brk = 1;
      } else if (fwd) {
        const uMax = Math.max(u1, u2);
        if ((uMax > k.far && k.pt > 0.4) || ray < 0.8 || k.pt > 8) next = 1;
      } else {
        const uMin = Math.min(u1, u2);
        if ((uMin < k.near && k.pt > 0.4) || ray < 0.8 || Math.abs(err) < 0.95 || k.pt > 8 || !this._rearClear()) next = 1;
      }
      // no motion although we push: switch
      if (!next && !brk) {
        k.still = Math.abs(sp) < 0.15 && k.pt > 1 ? k.still + dt : 0;
        if (k.still > 1.4) next = 1;
      }
    }
    if (next === 1) {
      k.phase = fwd ? 2 : 3;
      if (!fwd) k.cycles++;
      k.pt = 0;
      k.still = 0;
      k.wait = 0;
      this._kRayT = 0;
      brk = 1;
    } else if (next >= 2) {
      // aligned (or out of moves): continue on the new lane from where we are
      this.kturn = null;
      const T = k.target;
      const rx = v.pos.x + hx * this.rearZ;
      const rz = v.pos.z + hz * this.rearZ;
      projectPoly(T, rx, rz, 0, _pr, true);
      this.cur.set(T, _pr.s);
      this.latOff = clamp(_pr.lat, -2, 2);
      this.latGoal = 0;
      this.latRate = 1;
      this.approach = null;
      this.recTries = 0;
      this.stuckT = 0;
      if (next === 3) this.acquire(30);
      return;
    } else if (!brk) {
      const want = fwd ? 2.2 : -1.8;
      steer = fwd ? -k.side : k.side;
      // stop first when the direction changes
      if (fwd ? sp < -0.3 : sp > 0.3) brk = 1;
      else if (fwd) {
        thr = sp < want ? 0.5 : 0;
        if (sp > want + 1) brk = 0.4;
      } else {
        thr = sp > want ? -0.55 : 0;
        if (sp < want - 1) brk = 0.4;
      }
    }
    ctl.throttle = thr;
    ctl.brake = brk;
    ctl.steer = steer;
    ctl.handbrake = false;
    ctl.boost = false;
    v.setControls(ctl);
    this.latErr = 0;
    this.offPath = 0;
  }

  _recover() {
    const v = this.vehicle;
    this.recTries++;
    this.recWindow = 30;
    this.stuckT = 0;
    aiDrivers.telemetry.recovers++;
    if (this.recTries > (this.long ? 4 : 3)) {
      this._stuckOut();
      return;
    }
    if (this.tracked) {
      // tracks: pivot away instead of reversing (a short back-off only when pushed into something)
      this._pivotAway();
      return;
    }
    // never reverse into someone
    if (!this._rearClear()) {
      // boxed in from behind: wait (a few tries, then give up with hazards so others pass)
      this.stuckT = -2;
      if (this.honkT <= 0) {
        v.honk(0.4);
        this.honkT = 3;
      }
      return;
    }
    // reverse (long vehicles further) with the nose swinging away from what we hit
    this.recT = (this.long ? 2.6 : 1.4) + Math.random() * 0.8;
    const side = this._contactSide();
    if (side !== 0) {
      // contact on the left (+1): reversing on left lock (−) swings the nose to the right
      this.recSteer = side > 0 ? -0.85 : 0.85;
    } else {
      // else: the wheel turned away from the target direction
      // (the cursor can be invalid — off the network, see think(): aim straight ahead then)
      const wq = this.direct ? this.dTarget : this.cur.valid ? this.cur.walk(10, _q) : null;
      const tx = wq ? wq.x : v.pos.x + Math.sin(v.yaw);
      const tz = wq ? wq.z : v.pos.z + Math.cos(v.yaw);
      const ang = wrapPi(Math.atan2(tx - v.pos.x, tz - v.pos.z) - v.yaw);
      this.recSteer = ang > 0 ? 0.8 : -0.8; // target left → reverse turning right
    }
  }

  /** which side the car is wedged on: +1 left, −1 right, 0 unknown (recent hit, else feelers) */
  _contactSide() {
    const v = this.vehicle;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    if (now() - this._hitT < 6) {
      const dx = this._hitX - v.pos.x;
      const dz = this._hitZ - v.pos.z;
      const lat = dx * fz - dz * fx;
      if (dx * fx + dz * fz > -this.halfLen * 0.3 && Math.abs(lat) > 0.25) return lat > 0 ? 1 : -1;
    }
    // two short feelers from the front corners
    const ph = G.physics;
    if (!ph || !ph.raycast) return 0;
    if (!this._kOpts) {
      const Gr = ph.GROUPS || {};
      this._kOpts = { groups: (Gr.STATIC | 0) | (Gr.PROP | 0) | (Gr.VEHICLE | 0) | (Gr.DEBRIS | 0), excludeBody: null };
    }
    let dl = Infinity;
    let dr = Infinity;
    this._kOpts.excludeBody = v.body;
    for (let k = 0; k < 2; k++) {
      const sd = k === 0 ? 1 : -1;
      _rayO.x = v.pos.x + fx * (this.halfLen - 0.3) + fz * sd * (this.halfW - 0.1);
      _rayO.y = v.pos.y + 0.5;
      _rayO.z = v.pos.z + fz * (this.halfLen - 0.3) - fx * sd * (this.halfW - 0.1);
      _rayD.x = fx + fz * sd * 0.35;
      _rayD.y = 0;
      _rayD.z = fz - fx * sd * 0.35;
      const l = Math.hypot(_rayD.x, _rayD.z);
      _rayD.x /= l;
      _rayD.z /= l;
      const hit = ph.raycast(_rayO, _rayD, 1.8, this._kOpts);
      const d = hit && !(hit.normal && hit.normal.y > 0.8) ? hit.distance : Infinity;
      if (k === 0) dl = d;
      else dr = d;
    }
    this._kOpts.excludeBody = null;
    if (dl < dr - 0.2) return 1;
    if (dr < dl - 0.2) return -1;
    return 0;
  }

  /** tracked vehicles: turn on the spot away from the contact / towards the path */
  _pivotAway() {
    const v = this.vehicle;
    const side = this._contactSide();
    let dir = side !== 0 ? -side : 0;
    if (!dir) {
      const wq = this.direct ? this.dTarget : this.cur.valid ? this.cur.walk(12, _q) : null;
      const ang = wq ? wrapPi(Math.atan2(wq.x - v.pos.x, wq.z - v.pos.z) - v.yaw) : 1;
      dir = ang > 0 ? 1 : -1;
    }
    // pivotT > 0: _physTick turns in place (steer −dir·1 = towards dir), short reverse first
    this.pivotT = 1.6;
    this.pivotDir = dir;
    this.recT = this._rearClear() ? 0.6 : 0;
    this.recSteer = 0;
  }

  /** out of recoveries: a routed driver first tries another route from here, then gives up */
  _stuckOut() {
    if (this.dest && !this.rerouted && (this.mode === 'goto' || this.mode === 'race' || this.mode === 'pursue')) {
      this.rerouted = true;
      this.recTries = 1;
      this.recWindow = 40;
      this.route = null;
      this.mandLC = null;
      this.acquire(30);
      aiDrivers.requestPath(this, this.dest.x, this.dest.z);
      aiDrivers.telemetry.reroutes++;
      return;
    }
    aiDrivers.telemetry.giveUps++;
    this._giveUp('stuck');
  }

  _giveUp(why) {
    if (this.hopeless) return;
    this.hopeless = true;
    this.hopelessWhy = why;
    this.hopeT = 0;
    G.events.emit('traffic:hopeless', { driver: this, vehicle: this.vehicle, why });
    if (this.onHopeless) {
      try {
        this.onHopeless(this, why);
      } catch (err) {
        reportError(err, 'aiDrivers', 'onHopeless');
      }
    }
  }

  /** given up (stuck / flipped): stop pushing, hazards on; a stuck car retries now and then */
  _hopelessTick(dt) {
    const v = this.vehicle;
    this.hopeT += dt;
    if (this.hopelessWhy === 'stuck' && this.hopeT > 14 && !v.upsideDown && this._rearClear()) {
      // one more go: back out with the other steering lock, then drive on
      this.hopeless = false;
      this.hopeT = 0;
      this.recTries = 2;
      this.recWindow = 30;
      this.recT = 1.8;
      this.recSteer = this.recSteer > 0 ? -0.9 : 0.9;
      return false;
    }
    if (v.mode === 'rail' && v.body) v.setMode('physics');
    this.lod = 'physics';
    ctl.throttle = 0;
    ctl.brake = 1;
    ctl.steer = 0;
    ctl.handbrake = true;
    ctl.boost = false;
    v.setControls(ctl);
    // standing still for good: a frozen (fixed) body costs nothing and still blocks
    if (v.mode === 'physics' && Math.abs(v.speed) < 0.15 && this.hopeT > 2 && !v.upsideDown) v.setMode('frozen');
    if (this.indicator !== 2 && v.setIndicator) {
      this.indicator = 2;
      v.setIndicator(2);
    }
    return true;
  }

  _disabled(dt) {
    const v = this.vehicle;
    if (v.mode === 'rail' && v.body) v.setMode('physics');
    this.lod = 'physics';
    if (!v.wrecked) {
      ctl.throttle = 0;
      ctl.brake = 1;
      ctl.steer = 0;
      ctl.handbrake = true;
      ctl.boost = false;
      v.setControls(ctl);
    }
    this.deadT = (this.deadT || 0) + dt;
    if (this.deadT > 2.5 && !this.hopeless) this._giveUp(v.wrecked ? 'wrecked' : 'disabled');
  }

  /** NPC (or fallback character) in the driver seat, or null */
  occDriver() {
    const v = this.vehicle;
    return v && v.driver && v.driver.type !== 'player' ? v.driver : null;
  }

  /** short debug / HUD description */
  describe() {
    return this.mode + (this.react ? '/' + reactLabel(this.react) : '') + ' ' + this.lod + ' v=' + this.curSpeed.toFixed(1) + '/' + this.vDes.toFixed(1) + ' gap=' + (this.leadGap < 999 ? this.leadGap.toFixed(1) : '-') + ' stop=' + (this.stopGap < 999 ? this.stopGap.toFixed(1) + this.stopKind : '-');
  }
}

const _w8 = [0, 0, 0, 0, 0, 0, 0, 0];
const ANNOYED = ['邪魔だよ!', 'どいてくれ!', '危ないぞ!', 'ちょっと!', '何やってんだ!'];

function T_mutual() {
  aiDrivers.telemetry.mutual++;
}

function charFilter(e) {
  return e.type === 'npc' || e.type === 'player' || e.type === 'animal';
}

/** do two connector polylines cross (segment intersection, sampled)? */
function crosses(c1, c2) {
  if (c1 === c2) return true;
  const p = c1.points;
  const q = c2.points;
  for (let i = 0; i < p.length - 1; i += 1) {
    const ax = p[i].x;
    const az = p[i].z;
    const bx = p[i + 1].x;
    const bz = p[i + 1].z;
    for (let j = 0; j < q.length - 1; j++) {
      const cx = q[j].x;
      const cz = q[j].z;
      const ex = q[j + 1].x;
      const ez = q[j + 1].z;
      const d1 = (ex - cx) * (az - cz) - (ez - cz) * (ax - cx);
      const d2 = (ex - cx) * (bz - cz) - (ez - cz) * (bx - cx);
      if ((d1 > 0) === (d2 > 0)) continue;
      const d3 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      const d4 = (bx - ax) * (ez - az) - (bz - az) * (ex - ax);
      if ((d3 > 0) !== (d4 > 0)) return true;
    }
  }
  // too close at the ends (merging) also counts
  const pe = p[p.length - 1];
  const qe = q[q.length - 1];
  return (pe.x - qe.x) * (pe.x - qe.x) + (pe.z - qe.z) * (pe.z - qe.z) < 4;
}

// ---- path request queue (A* is synchronous: at most one per frame) -------------------------------

const pathQueue = [];

function runPathQueue() {
  const roads = G.roads;
  let n = 0;
  while (pathQueue.length && n < aiDrivers.pathsPerFrame) {
    const req = pathQueue.shift();
    const d = req.d;
    d.pathPending = false;
    if (!d.active || !d.vehicle || !roads || !roads.findPath) continue;
    n++;
    const v = d.vehicle;
    let res = null;
    const t0 = performance.now();
    // route from the lane the driver is actually on (a point just ahead of the cursor): at a
    // junction the lane nearest to the car's position can be a crossing or opposite lane, which
    // turns a 45 m hop into a 450 m loop
    let sx = v.pos.x;
    let sz = v.pos.z;
    const cur = d.cur;
    if (cur && cur.valid) {
      // on a connector the cursor's lane is the one it came from; the route starts on the lane it leads to
      const lane = cur.onConn ? cur.plan && cur.plan[0] : cur.lane;
      const ls = cur.onConn ? 2 : cur.s + 2;
      if (lane && Number.isFinite(ls)) {
        polyPoint(lane, Math.min(lane.length, Math.max(0, ls)), _p);
        if (Number.isFinite(_p.x) && Math.hypot(_p.x - v.pos.x, _p.z - v.pos.z) < 30) {
          sx = _p.x;
          sz = _p.z;
        }
      }
    }
    try {
      res = roads.findPath(sx, sz, req.x, req.z);
    } catch (err) {
      reportError(err, 'aiDrivers', 'findPath');
    }
    aiDrivers.telemetry.pathMs += performance.now() - t0;
    aiDrivers.telemetry.paths++;
    d.routeT = now();
    if (!res || !res.lanes || !res.lanes.length) {
      d.route = null;
      d.directGoal = Math.hypot(req.x - v.pos.x, req.z - v.pos.z) < 120;
      continue;
    }
    // a short hop that the network turns into a long detour (other carriageway, U-turn far away)
    const straight = Math.hypot(req.x - v.pos.x, req.z - v.pos.z);
    if (d.mode === 'goto' && straight < 90 && res.length > Math.max(160, straight * 3.2)) {
      d.route = null;
      d.directGoal = true;
      continue;
    }
    d.directGoal = false;
    d.route = res.lanes;
    d.routeLen = res.length;
    d.routeIdx = 0;
    d.mandLC = null;
    // join the route: if we are on its first carriageway keep the cursor, else re-acquire
    const first = res.lanes[0];
    if (!d.cur.valid || !sameCarriageway(d.cur.lane, first) || d.cur.onConn) {
      if (!(d.cur.onConn && d.cur.plan.length && sameCarriageway(d.cur.plan[0], first))) d.acquire(40);
    }
    d.cur.replan();
    if (d.cur.onConn) {
      // the connector's destination stays; make sure it is on the route
      const dst = d.cur.plan[0];
      if (dst && !sameCarriageway(dst, first)) d.acquire(40);
    }
    if (d.mode === 'goto' && d.dest) d.goal = d.dest;
  }
}

// ---- system --------------------------------------------------------------------------------------

export const aiDrivers = registerSystem({
  name: 'aiDrivers',
  order: 73,

  /** every active driver */
  list: drivers,
  modes: MODES,
  personas: PERSONAS,
  Driver,

  /** tunables */
  physicsRadius: 62,
  railRadius: 95,
  maxPhysics: 10,
  pathsPerFrame: 1,
  /** AI vehicles closer than this to the camera get visible driver / passenger NPCs */
  occupantRadius: 55,
  maxOccupants: 10,
  /** stimulus radius multiplier for driver reactions */
  reactScale: 1,

  telemetry: {
    vehicleSeconds: 0, collisions: 0, latErrSum: 0, latErrN: 0, latErrMax: 0, redRuns: 0, redRunsIntended: 0, lateAmber: 0, signalCrossings: 0,
    paths: 0, pathMs: 0, tickMs: 0, peakMs: 0, mutual: 0, kturns: 0, reroutes: 0, giveUps: 0, dodges: 0, recovers: 0,
  },

  resetTelemetry() {
    const T = this.telemetry;
    for (const k in T) T[k] = 0;
  },

  /**
   * attach(vehicle, opts) → driver. opts: {mode='cruise', target, speedFactor=1, aggression=0.3,
   * persona ('calm'|'hurried'|'timid'|'reckless'|'elderly'|'pro'|'racer'), tactic, siren, rail
   * (allow cheap rail mode when far, default true), lane / s (start lane), dest {x,z},
   * checkpoints, loops, onArrive(driver), onCheckpoint(driver, i, lap), onHopeless(driver, why),
   * force (drive even with a character in the seat), ambient}. A vehicle has at most one driver.
   */
  attach(vehicle, opts) {
    const o = opts || {};
    for (let i = drivers.length - 1; i >= 0; i--) if (drivers[i].vehicle === vehicle) drivers[i].detach();
    const d = new Driver(vehicle, o);
    if (!vehicle) {
      d.active = false;
      return d;
    }
    vehicle.autoReverse = false;
    vehicle.autoPromote = false;
    if (o.lane !== undefined && o.lane !== null) {
      const l = laneOf(o.lane);
      if (l) d.cur.set(l, o.s || 0);
    }
    if (!d.cur.valid) d.acquire(35);
    if (o.siren && vehicle.siren) vehicle.siren(true);
    d.setMode(o.mode || 'cruise', o.target, o);
    if (o.dest && Number.isFinite(o.dest.x)) d.setDest(o.dest.x, o.dest.z, o);
    if (o.checkpoints) d.setCheckpoints(o.checkpoints, o);
    drivers.push(d);
    return d;
  },

  /** of(vehicle) → the driver attached to a vehicle, or null. */
  of(vehicle) {
    if (vehicle && vehicle.ai && vehicle.ai.active) return vehicle.ai;
    for (let i = 0; i < drivers.length; i++) if (drivers[i].vehicle === vehicle) return drivers[i];
    return null;
  },

  /** requestPath(driver, x, z) — queues an A* request (one per frame) */
  requestPath(d, x, z) {
    for (let i = 0; i < pathQueue.length; i++) {
      if (pathQueue[i].d === d) {
        pathQueue[i].x = x;
        pathQueue[i].z = z;
        return;
      }
    }
    d.pathPending = true;
    d.routeT = now();
    pathQueue.push({ d, x, z });
  },

  /** detachAll() */
  clear() {
    for (let i = drivers.length - 1; i >= 0; i--) drivers[i].detach();
    pathQueue.length = 0;
  },

  _frustum: null,
  _frustumFrame: -1,
  _visible(pos, radius) {
    const cam = G.camera;
    if (!cam) return false;
    const dx = pos.x - cam.position.x;
    const dy = pos.y - cam.position.y;
    const dz = pos.z - cam.position.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 450 * 450) return false;
    if (d2 < 12 * 12) return true;
    const f = this._frustum;
    if (!f) return true;
    if (this._frustumFrame !== (G.time ? G.time.frame : 0)) this._updateFrustum();
    const s = this._sphere;
    s.center.set(pos.x, pos.y, pos.z);
    s.radius = radius;
    return f.intersectsSphere(s);
  },
  _sphere: null,
  _updateFrustum() {
    const cam = G.camera;
    const f = this._frustum;
    if (!cam || !f || !this._m4) return;
    this._frustumFrame = G.time ? G.time.frame : 0;
    cam.updateMatrixWorld();
    this._m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    f.setFromProjectionMatrix(this._m4);
  },

  init() {
    this._frustum = new THREE.Frustum();
    this._m4 = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
    G.events.on('stimulus', (s) => {
      try {
        onStimulus(drivers, s);
      } catch (err) {
        reportError(err, 'aiDrivers', 'stimulus');
      }
    });
    G.events.on('vehicle:collision', (e) => {
      try {
        const v = e && e.vehicle;
        if (v && v.ai && v.ai.active) {
          if (e.other && e.other.type === 'vehicle' && (e.dv || 0) >= 2) this.telemetry.collisions++;
          if (e.point) {
            v.ai._hitX = e.point.x;
            v.ai._hitZ = e.point.z;
            v.ai._hitT = now();
          }
          onCollision(v.ai, e);
        }
      } catch (err) {
        reportError(err, 'aiDrivers', 'collision');
      }
    });
    G.events.on('vehicle:despawn', (e) => {
      const v = e && e.vehicle;
      if (v && v.ai && v.ai.active) v.ai.detach();
    });
    this.applyQuality();
    G.events.on('quality:change', () => this.applyQuality());
  },

  applyQuality() {
    const lvl = G.quality ? G.quality.level : 'high';
    this.maxPhysics = lvl === 'low' ? 6 : lvl === 'medium' ? 8 : lvl === 'ultra' ? 14 : 10;
    this.maxOccupants = lvl === 'low' ? 4 : lvl === 'medium' ? 7 : lvl === 'ultra' ? 14 : 10;
    this.occupantRadius = lvl === 'low' ? 35 : lvl === 'medium' ? 45 : 55;
  },

  fixedUpdate(dt) {
    const t0 = performance.now();
    // physics budget: the nearest drivers that want physics get it
    // (drivers that cannot use rail — off the lanes, direct steering, wrecks — take their slots first)
    _byDist.length = 0;
    let forced = 0;
    for (let i = 0; i < drivers.length; i++) {
      const d = drivers[i];
      if (d.hopeless) {
        // parked as a frozen body (see _hopelessTick): no cost — but until it has come to rest it is a
        // dynamic body like any other and takes a slot
        d.lod = 'physics';
        if (d.vehicle && d.vehicle.mode === 'physics') forced++;
      } else if (d.wantPhys && d.railAllowed && d.laneMode) {
        // (off the path / recovering: it cannot go on the rail now — see cannotRail — so it takes its slot
        // first instead of coming on top of the budget)
        if (cannotRail(d)) {
          d.lod = 'physics';
          forced++;
        } else _byDist.push(d);
      } else if (!d.wantPhys) d.lod = 'rail';
      else {
        d.lod = 'physics';
        forced++;
      }
    }
    const slots = Math.max(2, this.maxPhysics - forced);
    if (_byDist.length > slots) {
      _byDist.sort(byDistP);
      // (a kinematic rail car right next to the player would shove physics bodies around)
      for (let i = 0; i < _byDist.length; i++) _byDist[i].lod = i < slots || _byDist[i].distP < 32 ? 'physics' : 'rail';
    } else for (let i = 0; i < _byDist.length; i++) _byDist[i].lod = 'physics';
    for (let i = 0; i < drivers.length; i++) {
      const d = drivers[i];
      // switch to rail only when on the path and upright
      if (d.lod === 'rail' && cannotRail(d)) d.lod = 'physics';
      if (d.lod === 'rail' && d.vehicle && d.vehicle.mode !== 'rail') d.railSpeed = Math.max(0, d.vehicle.speed);
    }
    for (let i = drivers.length - 1; i >= 0; i--) {
      const d = drivers[i];
      if (!d) continue;
      try {
        d.tick(dt);
      } catch (err) {
        reportError(err, 'aiDrivers', 'tick');
        d.thinkT = 0.5;
      }
    }
    const ms = performance.now() - t0;
    const T = this.telemetry;
    T.tickMs += (ms - T.tickMs) * 0.05;
    if (ms > T.peakMs) T.peakMs = ms;
  },

  update(dt) {
    runPathQueue();
    occupantsGlobalTick(drivers);
    for (let i = 0; i < drivers.length; i++) {
      try {
        occupantsTick(drivers[i], dt);
      } catch (err) {
        reportError(err, 'aiDrivers', 'occupants');
      }
    }
  },
});

/**
 * a physics car that cannot be put on the rail right now: no lane cursor, or off the path / upside down /
 * mid-manoeuvre (a body held by the vehicle system — see _lodWanted — may always go)
 */
function cannotRail(d) {
  const v = d.vehicle;
  return !!v && v.mode === 'physics' && (!d.cur.valid || (v.suspended !== true && (Math.abs(d.latErr) > 1.5 || v.upsideDown || !!d.kturn || d.recT > 0)));
}

function byDistP(a, b) {
  return a.distP - b.distP;
}

export default aiDrivers;
