// MUGEN CITY — boats (class controller 'boat', module vspecial): speedboat, jetski,
// fishing_boat, yacht and anything with `flags.controller = 'boat'`.
//
// Physics (Rapier dynamic body, impulses before the step):
// * buoyancy: hull sample points (model.buoyancyPoints) against G.water (waves heave / pitch /
//   roll the hull, storms make it rough) — vs_hydro.js
// * hydrodynamics: forward resistance (calibrated so def.maxSpeed is the balance point, a hump
//   before planing), keel carving (lateral slip turns into the heading, with a speed loss),
//   roll / pitch damping, planing lift + trim, wave faces launch planing hulls (jetski jumps)
// * propulsion: thrust at the propeller / jet nozzle (no thrust when it leaves the water: the
//   engine revs up), reverse on the brake pedal; steering needs way on (rudder boats) or thrust
//   (outboard / jet), planing hulls bank into turns
// * small craft capsize (jetski riders fall off) and right themselves; beached boats crawl and
//   offer 「押す」; unattended boats ride at anchor; wrecks and badly holed hulls sink
// * boarding from the water (swimming next to the hull → 「乗る」), docks use the normal exits,
//   people on deck ride along (player moving-platform support)
// * FX: wake ribbons, bow spray, slamming splashes, jetski rooster tail; engine audio telemetry
//
// API on the controller (vehicle.controller): afloat, beached, anchored, capsized, wet, thrust,
// hydro, setAnchor(on), push(dir), hud (also vehicle.hud) — see docs/api/vspecial.md.

import * as THREE from 'three';
import { G, registerSystem } from '../../core/game.js';
import {
  GRAV, BodyFrame, clamp, clamp01, lerp, smooth01, approach, rateImpulse, impulse, impulseAt, inertiaOf,
  makeHud, compass, camDist2, waterLevelAt, burst, play, stimulus, live,
} from './vs_common.js';
import { Hydro } from './vs_hydro.js';
import { FxSet } from './vs_fx.js';
import { BoatArms, wantsArmed, noWeapons } from './vs_armed.js';
import { Wake } from './vs_wake.js';

/** handling per hull kind */
const KINDS = {
  speedboat: { planing: true, alat: 15, yaw: 1.0, lat: 2.2, latPlane: 1.25, bank: 0.016, rev: 0.45, selfRight: true, eject: false, jet: false, ramp: 2.6, trailW: 0.9, spray: 1, carve: 0.22 },
  jetski: { planing: true, alat: 22, yaw: 1.7, lat: 2.4, latPlane: 1.2, bank: 0.03, rev: 0.32, selfRight: true, eject: true, jet: true, ramp: 4.2, trailW: 0.45, spray: 0.7, carve: 0.1 },
  fishing: { planing: false, alat: 5, yaw: 0.42, lat: 2.6, latPlane: 2.6, bank: 0, rev: 0.5, selfRight: false, eject: false, jet: false, ramp: 0, trailW: 1.4, spray: 1.3, carve: 0.3 },
  yacht: { planing: false, alat: 4, yaw: 0.32, lat: 2.4, latPlane: 2.4, bank: 0, rev: 0.5, selfRight: false, eject: false, jet: false, ramp: 0, trailW: 2.0, spray: 1.8, carve: 0.3 },
};

function kindOf(def) {
  const b = def.flags && def.flags.body;
  if (b === 'jetski') return 'jetski';
  if (b === 'speedboat') return 'speedboat';
  if (b === 'fishing') return 'fishing';
  if (b === 'yacht') return 'yacht';
  if (def.mass < 700) return 'jetski';
  if (def.mass < 3500) return 'speedboat';
  return def.mass < 14000 ? 'fishing' : 'yacht';
}

const _w = new THREE.Vector3();
const _w2 = new THREE.Vector3();
const _v = new THREE.Vector3();
const NO_IA = Object.freeze([]);

export class BoatController {
  constructor(vehicle) {
    this.v = vehicle;
    this.__inited = false;
  }

  init(vehicle, opts) {
    if (this.__inited) return;
    this.__inited = true;
    const v = vehicle || this.v;
    this.v = v;
    const def = v.def;
    const model = v.model;
    const d = def.dims;
    this.kind = kindOf(def);
    this.K = KINDS[this.kind];
    this.f = new BodyFrame();
    this.hydro = new Hydro(v, { zeta: 0.42 });
    this.I = inertiaOf(v.body, def.mass);
    this.vmax = Math.max(4, def.maxSpeed || 15);
    this.Tmax = def.mass * Math.max(0.6, def.accel || 2);
    // thrust point: jet nozzle / propeller / stern
    const thr = model.thrusters && model.thrusters[0];
    this.tp = new THREE.Vector3();
    if (thr) this.tp.copy(thr);
    else if (model.parts && model.parts.propeller && model.parts.propeller.position) {
      // the propeller bone origin sits on its shaft (model space for body-level bones)
      const pp = model.parts.propeller.position;
      this.tp.set(0, Math.min(0.3, Math.max(0, pp.y)), Math.min(-d.length * 0.3, pp.z));
    } else this.tp.set(0, 0.12, -d.length * 0.46);
    if (this.kind === 'speedboat') this.tp.set(0, 0.04, -d.length * 0.5 - 0.2);
    if (this.K.jet) this.tp.y = Math.min(this.tp.y, 0.04); // the intake / pump sits under the hull
    // resistance normalisation: base(1) = 1 → def.maxSpeed is the balance point
    this.rNorm = 1 / this._base(1);
    // roll stiffness of the buoyancy columns (feed-forward for banking into turns)
    let kr = 0;
    const hp = this.hydro.points;
    for (let i = 0; i < hp.length; i++) kr += this.hydro.k * hp[i].x * hp[i].x;
    this.kRoll = kr;
    if (v.body.setLinearDamping) v.body.setLinearDamping(0);
    let com = null;
    try {
      com = v.body.localCom();
    } catch (_) {
      com = null;
    }
    this.comY = com && Number.isFinite(com.y) ? com.y : d.height * 0.38;
    this.thr = 0;
    this.vent = 0;
    this.planeF = 0;
    // telemetry (read by the vehicle runtime for audio / HUD)
    this.rpm = 0;
    this.rpmAbs = 0;
    this.load = 0;
    this.gear = 0;
    this.airborne = false;
    this.braking = false;
    this.reversing = false;
    this.handlesWater = true;
    // state
    this.afloat = false;
    this.beached = false;
    this.anchored = false;
    this.anchorLock = null; // null = automatic, true / false = forced
    this.anchor = new THREE.Vector3();
    this.capT = 0;
    this.capsized = false;
    this.wreckT = 0;
    this.pushT = 0;
    this.pushDir = new THREE.Vector3();
    this.groundT = 0;
    this.groundD = Infinity;
    this.airT = 0;
    this.slamT = 0;
    this.propAngle = 0;
    this.wakeAcc = 0;
    this.hud = makeHud();
    v.hud = this.hud;
    // chase camera hint (G.cameraRig may read it)
    v.cameraHints = { dist: d.length * 0.75 + 5, height: d.height + 1.3, pitch: 0.2, lag: 2.4 };
    this.fx = new FxSet();
    this.wake = null;
    this.sprayT = 0;
    this._eo = { dir: null, velocity: null, scale: 1, count: 8 };
    const V3 = () => new THREE.Vector3(0, 1, 0);
    this._fo = {
      bow: { pos: V3(), dir: V3(), rate: 0, scale: 0.9 * this.K.spray, cull: 150 },
      foam: { pos: V3(), dir: V3(), normal: V3(), rate: 0, scale: this.K.trailW, cull: 120 },
      jet: { pos: V3(), dir: V3(), rate: 0, scale: 0.8, cull: 120 },
    };
    // interactions: boarding from the water, pushing a beached hull
    this._ia = [];
    this._iaBoard = {
      id: 'board', label: '乗る', icon: 'boat', priority: 7, hold: 0, enabled: true,
      action: (p) => {
        if (!p || typeof p.enterVehicle !== 'function') return;
        const seat = v.driver ? Math.max(1, v.freeSeat(true)) : 0;
        p.enterVehicle(v, seat, v.driver ? { passenger: true } : undefined);
      },
    };
    this._iaPush = {
      id: 'pushBoat', label: '押す', icon: 'arrow_up', priority: 4, hold: 0, enabled: true,
      action: (p) => {
        if (!p || !p.pos) return;
        _v.set(v.pos.x - p.pos.x, 0, v.pos.z - p.pos.z);
        this.push(_v);
        stimulus('nudge', v.pos, 10, 0.2, p);
      },
    };
    const self = this;
    const base = Object.getPrototypeOf(v).getInteractions;
    v.getInteractions = function getInteractions(p) {
      const out = base.call(v, p);
      try {
        return self._interactions(p, out);
      } catch (_) {
        return out;
      }
    };
    // a calm resting start: settle at the waterline
    this.anchored = false;
    // optional bow gun (def.flags.armed / spawn opts.armed): AI + desktop aim
    this.arms = wantsArmed(v, opts) ? new BoatArms(this, v) : null;
    if (!this.arms) noWeapons(v);
    live.add(this);
  }

  /** hull resistance shape (fraction of the max thrust) at un = u / vmax */
  _base(un) {
    const a = Math.abs(un);
    const hump = this.K.planing ? 0.32 * Math.exp(-Math.pow((a - 0.3) / 0.14, 2)) : 0.25 * smooth01((a - 0.75) / 0.5);
    return 0.8 * a * a + 0.2 * a + hump;
  }

  // ---- public ---------------------------------------------------------------------------------

  /** setAnchor(true | false | null) — force the anchor on / off, null = automatic (unattended) */
  setAnchor(on) {
    this.anchorLock = on === null || on === undefined ? null : !!on;
    if (this.anchorLock === false) this.anchored = false;
  }

  /** push(dir) — shove a beached hull (direction on the ground plane, any length) */
  push(dir) {
    const l = Math.hypot(dir.x, dir.z);
    if (!(l > 1e-4)) return;
    this.pushDir.set(dir.x / l, 0, dir.z / l);
    this.pushT = 1.1;
    const body = this.v.body;
    if (body) body.wakeUp();
    burst('sand', this.v.pos, { count: 8, scale: 0.8 });
  }

  /** onPush — the vehicle runtime's push (wrecks) also slides a beached hull */
  onPush() {
    this.pushT = Math.max(this.pushT, 0.5);
  }

  _interactions(p, out) {
    const v = this.v;
    if (!p || p.vehicle) return out;
    if (p.state === 'swim' && !v.wrecked && v.seatsFree() > 0 && this.hydro.wet > 0.2 && v.mode !== 'frozen') {
      // within reach of the hull (local box + 1.6 m)
      const f = this.f;
      _v.set(p.pos.x - v.pos.x, p.pos.y - v.pos.y, p.pos.z - v.pos.z);
      const lx = _v.dot(f.ax);
      const lz = _v.dot(f.az);
      const d = v.def.dims;
      const ex = Math.max(0, Math.abs(lx) - d.width / 2);
      const ez = Math.max(0, Math.abs(lz) - d.length / 2);
      if (Math.hypot(ex, ez) < 1.8 && Math.abs(_v.y) < 3) {
        this._ia.length = 0;
        this._ia.push(this._iaBoard);
        return this._ia;
      }
      return out;
    }
    if (this.beached && !v.driver && p.state === 'foot' && out !== NO_IA && Array.isArray(out) && !Object.isFrozen(out) && v.def.mass <= 9000) {
      if (out.indexOf(this._iaPush) < 0) out.push(this._iaPush);
    }
    return out;
  }

  // ---- simulation -----------------------------------------------------------------------------

  fixedUpdate(dt) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    const c = v.controls;
    const input = c.throttle !== 0 || c.brake > 0 || c.steer !== 0;
    if (body.isSleeping()) {
      // near the camera the waves keep rocking it; far away it may rest
      if (!input && this.pushT <= 0 && !(camDist2(v.pos) < 220 * 220 && waterLevelAt(v.pos.x, v.pos.z) > -1e6)) return;
      body.wakeUp();
    }
    const f = this.f.read(body);
    const K = this.K;
    const def = v.def;
    const m = def.mass;
    const hydro = this.hydro;
    // ---- condition: flooding / sinking ------------------------------------------------------
    if (v.wrecked) {
      this.wreckT += dt;
      hydro.scale = Math.max(0, 1 - this.wreckT / 14);
      if ((hydro.sub > 0.9 || this.wreckT > 22) && v.floats) v.floats = false; // generic sinking + despawn
    } else {
      this.wreckT = 0;
      const hp = v.maxHealth > 0 ? v.health / v.maxHealth : 1;
      hydro.scale = hp < 0.25 ? 0.72 + hp : 1;
    }
    const wet = hydro.step(body, f, dt);
    const wetK = wet > 0 ? 0.45 + 0.55 * wet : 0;
    this.afloat = wet > 0.3;
    const up = f.ay.y;
    const u = f.u;
    const un = u / this.vmax;
    const running = v.engineOn && !v.wrecked && v.engineHealth > 0 && !v.flooded;
    // ---- propulsion ---------------------------------------------------------------------------
    let cmd = 0;
    if (running) cmd = c.throttle > 0.02 ? c.throttle : c.brake > 0.02 ? -c.brake : c.throttle < -0.02 ? c.throttle : 0;
    if (cmd < 0) cmd *= K.rev;
    if (this.capsized) cmd = 0;
    this.thr = approach(this.thr, cmd, dt * (cmd * this.thr < 0 ? 2.4 : 1.4));
    f.point(this.tp.x, this.tp.y, this.tp.z, _w);
    const lvl = waterLevelAt(_w.x, _w.z);
    const propIn = lvl > -1e6 ? clamp01((lvl - _w.y + 0.2) / 0.3) : 0;
    this.vent = approach(this.vent, 1 - propIn, dt * 4);
    const engineK = v.engineHealth < 40 ? 0.55 + v.engineHealth / 90 : 1;
    const T = this.Tmax * this.thr * propIn * engineK;
    if (T !== 0) {
      // thrust line just under the centre of mass: a hint of bow-up, no back flips
      f.point(this.tp.x, this.comY - 0.12, this.tp.z, _w);
      impulseAt(body, f.az.x * T * dt, f.az.y * T * dt, f.az.z * T * dt, _w);
    }
    this.braking = false;
    this.reversing = this.thr < -0.05 && u < 0.5;
    // ---- hydrodynamics (only with water under the hull) ------------------------------------------
    if (wet > 0) {
      // forward resistance: quadratic + linear, balance at vmax; displacement / planing hump
      const R = this.Tmax * this.rNorm * this._base(un) * Math.sign(un);
      const rk = R * dt * wetK;
      impulse(body, -f.az.x * rk, 0, -f.az.z * rk);
      // keel: carve the horizontal velocity towards the heading (keeps most of the speed)
      this.planeF = K.planing ? smooth01((u - 0.28 * this.vmax) / (0.3 * this.vmax)) : 0;
      const lat = lerp(K.lat, K.latPlane, this.planeF);
      const b = Math.min(1, lat * dt * wetK);
      const hx = f.az.x;
      const hz = f.az.z;
      const hl = Math.hypot(hx, hz) || 1;
      const vx = f.vel.x;
      const vz = f.vel.z;
      const sp = Math.hypot(vx, vz);
      if (sp > 0.01) {
        const sg = u >= 0 ? 1 : -1;
        const slip = Math.abs(f.vl) / sp;
        const keep = 1 - K.carve * slip * b;
        const tx = (hx / hl) * sg * sp * keep;
        const tz = (hz / hl) * sg * sp * keep;
        impulse(body, (tx - vx) * b * m, 0, (tz - vz) * b * m);
      }
      // planing: lift + a little bow-up trim
      if (K.planing && this.planeF > 0) impulse(body, 0, m * GRAV * 0.2 * this.planeF * wetK * dt, 0);
      // planing hull meets a rising wave face: the water throws it up (wave jumps)
      if (K.ramp > 0 && u > 6) {
        const vyS = Math.min(7, u * hydro.slope * K.ramp);
        if (vyS > f.vel.y) impulse(body, 0, m * (vyS - f.vel.y) * Math.min(1, 5 * dt) * wetK, 0);
      }
      // slamming: big vertical speed into the water
      if (f.vel.y < -4 && this.airT > 0.25) this._slam(f, -f.vel.y);
      this.airT = 0;
    } else {
      this.airT += dt;
      this.planeF = 0;
    }
    // ---- steering / attitude --------------------------------------------------------------------
    let dwx = 0;
    let dwy = 0;
    let dwz = 0;
    if (wet > 0) {
      const wash = Math.abs(this.thr) * propIn * (K.jet || this.kind === 'speedboat' ? 8 : 3);
      const auth = clamp01((Math.abs(u) + wash) / (this.vmax * 0.25 + 2));
      let rT = (-c.steer * K.yaw * auth) / (1 + 0.55 * Math.max(0, un));
      const rCap = K.alat / Math.max(1, Math.abs(u));
      if (rT > rCap) rT = rCap;
      else if (rT < -rCap) rT = -rCap;
      if (u < -0.6 || (Math.abs(u) <= 0.6 && this.thr < -0.05)) rT = -rT;
      if (this.capsized) rT = 0;
      dwy = (rT - f.wy) * Math.min(1, 2.6 * dt * wetK);
      // planing hulls lean into the turn; everything is damped in the water
      const bankT = clamp(-K.bank * f.wy * Math.max(0, u), -0.42, 0.42);
      if (K.bank > 0 && this.planeF > 0.05 && !this.capsized) {
        // feed-forward against the buoyancy roll stiffness + a soft PD
        const tz = this.kRoll * bankT * this.planeF * wet * dt;
        rateImpulse(body, f, this.I, 0, 0, tz / this.I.z);
        dwz += ((bankT - f.bank) * 2 - f.wz) * Math.min(1, 1.2 * dt) * this.planeF * wetK;
      }
      dwz -= f.wz * Math.min(1, 0.7 * dt) * wetK;
      dwx -= f.wx * Math.min(1, 0.7 * dt) * wetK;
      if (K.planing) {
        const trim = 0.035 * this.planeF + 0.06 * Math.exp(-Math.pow((un - 0.3) / 0.12, 2));
        dwx += (-(trim - f.pitch) * 1.2 - f.wx) * Math.min(1, 0.9 * dt) * wetK * 0.5;
      }
    } else if (!this.beached) {
      // in the air: a little attitude control for small craft (land flat)
      if (K.planing && up > 0.2) {
        // nose follows the arc a little, wings level: lands flat (assisted, phone friendly)
        const pT = clamp(Math.atan2(f.vel.y, Math.max(4, Math.abs(u))) * 0.5, -0.3, 0.25);
        dwx += (-(pT - f.pitch) * 3 - f.wx) * Math.min(1, 4 * dt);
        dwz += ((-c.steer * 0.2 - f.bank) * 3 - f.wz) * Math.min(1, 4 * dt);
        dwy += (-c.steer * 0.8 - f.wy) * Math.min(1, 1.5 * dt);
      }
    }
    // ---- capsize / self-righting ----------------------------------------------------------------
    if (up < 0.3 && (wet > 0.05 || this.beached)) this.capT += dt;
    else this.capT = Math.max(0, this.capT - dt * 2);
    this.capsized = this.capT > 0.4;
    if (this.capsized && K.eject && up < 0.2) this._ejectAll();
    if (K.selfRight && !v.wrecked && this.capT > (v.driver ? 1.0 : 1.8)) {
      // rotate the up axis back to world up (righting assist)
      let axx = -f.ay.z;
      let axz = f.ay.x;
      let al = Math.hypot(axx, axz);
      if (al < 1e-3) {
        axx = f.az.x;
        axz = f.az.z;
        al = Math.hypot(axx, axz) || 1;
      }
      const ang = Math.acos(clamp(up, -1, 1));
      const rate = Math.min(2.6, ang * 2.6);
      const wxw = (axx / al) * rate;
      const wzw = (axz / al) * rate;
      const tx = wxw * f.ax.x + wzw * f.ax.z;
      const tz = wxw * f.az.x + wzw * f.az.z;
      dwx += (tx - f.wx) * Math.min(1, 3.5 * dt);
      dwz += (tz - f.wz) * Math.min(1, 3.5 * dt);
      if (up < 0.2) impulse(body, 0, m * 4 * dt, 0);
    }
    if (dwx !== 0 || dwy !== 0 || dwz !== 0) rateImpulse(body, f, this.I, dwx, dwy, dwz);
    // ---- beached / pushed / anchored -------------------------------------------------------------
    this.groundT -= dt;
    if (this.groundT <= 0) {
      this.groundT = 0.2;
      this.groundD = wet < 0.5 ? v.groundBelow(0.8) : Infinity;
    }
    this.beached = wet < 0.34 && this.groundD < 0.4 && !this.capsized;
    if (this.beached && running && cmd !== 0) {
      // crawl a little on the sand so a stranded boat can wriggle free
      // (the hull's own friction is ~0.5 g: the shove has to beat it, and the bouncing hull rides
      // a little lighter on the ground)
      const want = Math.sign(cmd) * 1.6;
      if (Math.abs(u) < 2.5) {
        const a = Math.max(-20, Math.min(20, (want - u) * 12));
        impulse(body, f.az.x * m * a * dt, m * 5 * dt, f.az.z * m * a * dt);
      }
      dwy = (-c.steer * 0.45 * Math.sign(cmd) - f.wy) * Math.min(1, 3 * dt);
      rateImpulse(body, f, this.I, 0, dwy, 0);
    }
    if (this.pushT > 0) {
      this.pushT -= dt;
      const a = this.beached || wet < 0.5 ? 10.5 : 3;
      impulse(body, this.pushDir.x * m * a * dt, m * 0.6 * dt, this.pushDir.z * m * a * dt);
    }
    const unattended = !v.driver && !v.ai && cmd === 0 && Math.abs(c.steer) < 0.02 && !v.wrecked;
    const wantAnchor = this.anchorLock !== null ? this.anchorLock : unattended && wet > 0.3 && this.pushT <= 0 && (this.anchored || f.speed < 2.5);
    if (wantAnchor && !v.wrecked && wet > 0.2) {
      if (!this.anchored) {
        this.anchored = true;
        this.anchor.copy(f.pos);
      }
      const dx = f.pos.x - this.anchor.x;
      const dz = f.pos.z - this.anchor.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 30) this.anchor.set(f.pos.x - (dx / dist) * 30, 0, f.pos.z - (dz / dist) * 30); // dragged
      const slack = 1.5;
      const pull = dist > slack ? (dist - slack) * 0.45 : 0;
      const kd = Math.min(1, 0.5 * dt);
      impulse(body, m * (-(dx / (dist || 1)) * pull * dt - f.vel.x * kd), 0, m * (-(dz / (dist || 1)) * pull * dt - f.vel.z * kd));
      rateImpulse(body, f, this.I, 0, -f.wy * Math.min(1, 0.8 * dt), 0);
    } else if (this.anchored) this.anchored = false;
    // ---- telemetry --------------------------------------------------------------------------------
    const spd = clamp01(Math.abs(u) / this.vmax);
    this.rpm = running ? clamp01(0.14 + 0.62 * Math.abs(this.thr) + 0.24 * spd + this.vent * 0.3 * Math.abs(this.thr)) : 0;
    this.rpmAbs = this.rpm * (this.kind === 'jetski' ? 7500 : this.kind === 'speedboat' ? 5800 : 2400);
    this.load = Math.abs(this.thr) * (1 - this.vent * 0.7);
    this.gear = this.thr < -0.05 ? -1 : Math.abs(this.thr) < 0.03 ? 0 : 1;
    this.airborne = wet < 0.2 && !this.beached && this.groundD > 0.6;
  }

  postPhysics() {
    const v = this.v;
    v.grounded = this.beached;
  }

  _slam(f, vy) {
    const v = this.v;
    if (camDist2(v.pos) > 160 * 160) return;
    const now = G.time.game;
    if (now - this.slamT < 0.3) return;
    this.slamT = now;
    const lvl = this.hydro.level > -1e6 ? this.hydro.level : f.pos.y;
    _w2.set(f.pos.x, lvl, f.pos.z);
    const s = clamp(vy / 6, 0.5, 2) * (v.def.dims.length / 6);
    burst('splash', _w2, { scale: s, velocity: f.vel });
    if (G.fx && G.fx.splash) {
      try {
        G.fx.splash(_w2, s, { sound: true, velocity: f.vel });
      } catch (_) {
        /* fx problem */
      }
    } else play('splash', _w2, clamp(vy / 8, 0.3, 1));
    if (v.driver === G.player && G.fx && G.fx.shake) G.fx.shake(clamp(vy / 20, 0.05, 0.3));
  }

  _ejectAll() {
    const v = this.v;
    for (let i = 0; i < v.seats.length; i++) {
      const occ = v.seats[i].occupant;
      if (!occ) continue;
      try {
        if (typeof occ.exitVehicle === 'function') occ.exitVehicle({ eject: true });
        if (v.seats[i].occupant === occ) v.exit(occ, { eject: true });
      } catch (_) {
        /* occupant problem */
      }
    }
  }

  // ---- per frame --------------------------------------------------------------------------------

  update(dt) {
    if (this.arms) this.arms.update(dt);
    const v = this.v;
    const model = v.model;
    const parts = model.parts || {};
    const running = v.engineOn && !v.wrecked;
    // propellers
    const spin = running ? 9 + 75 * Math.abs(this.thr) + this.vent * 40 * Math.abs(this.thr) : 0;
    if (spin > 0) {
      this.propAngle = (this.propAngle + spin * dt * (this.thr < 0 ? -1 : 1)) % (Math.PI * 2);
      if (parts.propeller) parts.propeller.rotation.z = this.propAngle;
      if (parts.propeller2) parts.propeller2.rotation.z = -this.propAngle;
    }
    // jetski rider leans with the hull
    if (this.kind === 'jetski' && v.driver && v.driver.character && v.driver.character.setParams) {
      try {
        v.driver.character.setParams({ lean: this.f.bank * 0.6 });
      } catch (_) {
        /* character problem */
      }
    }
    // HUD readout
    const h = this.hud;
    const f = this.f;
    h.altitude = v.pos.y;
    h.agl = this.hydro.level > -1e6 ? v.pos.y - this.hydro.level : 0;
    h.airspeed = Math.abs(f.u);
    h.vspeed = f.vel.y;
    h.heading = compass(v.yaw);
    h.throttle = this.thr;
    h.gear = this.gear;
    h.rotorRpm = 0;
    h.depth = this.hydro.sub;
    this._fx(dt);
  }

  _fx(dt) {
    const v = this.v;
    const fx = this.fx;
    const f = this.f;
    const K = this.K;
    const near = camDist2(v.pos) < 190 * 190 && v.mode === 'physics';
    const wet = this.hydro.wet;
    const sp = Math.abs(f.u);
    if (!near) {
      if (fx.any()) fx.stopAll();
      if (this.wake) {
        this.wake.dispose();
        this.wake = null;
      }
      return;
    }
    const d = v.def.dims;
    const lvl = this.hydro.level > -1e6 ? this.hydro.level : v.pos.y;
    // wake: foam track + Kelvin arms on the water
    if (!this.wake) this.wake = new Wake({ width: d.width * (K.jet ? 1.0 : 0.9), arms: K.jet ? 0.7 : 1, life: K.planing ? 7 : 9, maxPts: 56, step: K.jet ? 1.2 : 1.8 });
    const hl = Math.hypot(f.az.x, f.az.z) || 1;
    if (wet > 0 && !v.wrecked && (sp > 1.2 || Math.abs(this.thr) > 0.15)) {
      f.point(0, 0, -d.length * 0.5, _w);
      const k = clamp01(0.25 + sp / 14) * (0.4 + 0.6 * wet);
      this.wake.feed(_w.x, _w.z, f.az.x / hl, f.az.z / hl, sp, k);
    }
    this.wake.update();
    const live = wet > 0 && !v.wrecked && v.mode === 'physics';
    // bow spray: mist + thrown droplets at speed
    const sprayK = live && sp > 4 ? clamp01((sp - 4) / 14) : 0;
    f.point(0, 0.2, d.length * (K.planing ? 0.12 + 0.14 * (1 - this.planeF) : 0.42), _w);
    _w.y = lvl + 0.35;
    this._fo.bow.pos.copy(_w);
    const bow = sprayK > 0 || fx.get('bow') ? fx.emitter('bow', 'spray', this._fo.bow) : null;
    if (bow) {
      bow.pos.copy(_w);
      this.wakeAcc = -this.wakeAcc || 1;
      if (bow.dir) bow.dir.set(f.ax.x * this.wakeAcc, 0.7, f.ax.z * this.wakeAcc).normalize();
      if (bow.velocity) bow.velocity.copy(f.vel).multiplyScalar(0.55);
      bow.rate = sprayK * 60 * K.spray;
      bow.active = sprayK > 0;
    }
    this.sprayT -= dt;
    if (sprayK > 0.15 && this.sprayT <= 0) {
      this.sprayT = 0.1 + Math.random() * 0.08;
      const side = Math.random() < 0.5 ? 1 : -1;
      f.point(side * d.width * 0.42, 0.2, d.length * (K.planing ? 0.05 : 0.3), _w);
      _w.y = lvl + 0.2;
      _w2.set(f.ax.x * side * 0.9 - f.az.x * 0.3, 0.8, f.ax.z * side * 0.9 - f.az.z * 0.3).normalize();
      this._eo.dir = _w2;
      this._eo.velocity = f.vel;
      this._eo.scale = (0.6 + sprayK * 0.8) * K.spray;
      this._eo.count = 6 + Math.round(sprayK * 8);
      burst('splash_sheet', _w, this._eo);
    }
    // churned water at the stern
    const foamRate = live && sp < 3.5 && Math.abs(this.thr) > 0.15 ? 5 + 8 * Math.abs(this.thr) : 0;
    f.point(0, 0.1, -d.length * 0.5, _w);
    _w.y = lvl + 0.05;
    this._fo.foam.pos.copy(_w);
    const foam = foamRate > 0 || fx.get('foam') ? fx.emitter('foam', 'ripple', this._fo.foam) : null;
    if (foam) {
      foam.pos.copy(_w);
      foam.rate = foamRate;
      foam.active = foamRate > 0;
    }
    // jetski rooster tail
    if (K.jet) {
      const on = live && this.thr > 0.3 && sp > 3 && this.vent < 0.5;
      f.point(this.tp.x, 0.25, this.tp.z - 0.1, _w);
      this._fo.jet.pos.copy(_w);
      const jet = on || fx.get('jet') ? fx.emitter('jet', 'water_jet', this._fo.jet) : null;
      if (jet) {
        jet.pos.copy(_w);
        if (jet.dir) jet.dir.set(-f.az.x, 0.55, -f.az.z).normalize();
        if (jet.velocity) jet.velocity.copy(f.vel).multiplyScalar(0.8);
        jet.rate = on ? 30 * this.thr : 0;
        jet.active = on;
      }
    }
  }

  onMode(mode) {
    if (mode !== 'physics') this.fx.stopAll();
  }

  _dropFx() {
    this.fx.stopAll();
    if (this.wake) {
      this.wake.dispose();
      this.wake = null;
    }
  }

  onEnter(entity, seat) {
    if (seat === 0) {
      this.anchored = false;
      if (this.anchorLock === true) this.anchorLock = null;
    }
  }

  onExit() {}

  onWreck() {
    this.wreckT = 0;
    if (this.arms) this.arms.stop();
  }

  dispose() {
    this._dropFx();
    if (this.arms) {
      this.arms.dispose();
      this.arms = null;
    }
    live.delete(this);
    const v = this.v;
    if (v && Object.prototype.hasOwnProperty.call(v, 'getInteractions')) delete v.getInteractions;
  }
}

export const vehicleBoat = registerSystem({
  name: 'vehicleBoat',
  order: 62.3,
  BoatController,
  KINDS,
  /** legacy factory form */
  create(vehicle, opts) {
    const c = new BoatController(vehicle);
    c.init(vehicle, opts);
    return c;
  },
  init() {
    if (G.vehicles && G.vehicles.registerClass) G.vehicles.registerClass('boat', BoatController);
    else if (G.vehicles && G.vehicles.registerController) G.vehicles.registerController('boat', { create: (v, o) => vehicleBoat.create(v, o) });
  },
});

export default vehicleBoat;
