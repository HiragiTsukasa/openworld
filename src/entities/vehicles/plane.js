// MUGEN CITY — aeroplanes (class controller 'plane', module vspecial): prop_plane, seaplane, jet.
//
// Flight model on a free Rapier body (gravity on):
// * lift = kL·V²·CL(α) perpendicular to the airflow (kL calibrated from the stall speed, CL
//   linear to the stall angle, then it breaks), drag = kL·V²·(CD0 + K·CL² + flaps + gear):
//   parasitic + induced (calibrated so full throttle balances at the top speed), side force
//   against sideslip
// * thrust along the nose: propeller thrust falls with airspeed, jets keep it (afterburner on
//   boost); engine-out → glide
// * control authority ∝ dynamic pressure. Touch assists: the roll stick commands a bank angle
//   (released → wings level) and the rudder is coordinated; the pitch stick commands a pitch
//   rate, released → the flight-path angle is held (auto-trim, turn compensation); stall
//   recovery lowers the nose; assisted rotation at take-off speed; auto flaps below 1.6 Vs
// * landing gear: per-wheel raycast springs + tyre friction (nose-wheel steering on roll / yaw,
//   brakes on the brake pedal, parked planes hold their brakes); retractable gear on the jet
//   (special1 for the player); belly landings scrape on the hull colliders
// * seaplane floats: vs_hydro buoyancy, water drag that unloads with lift (step / hump), keel
//   and water rudder: water take-offs and landings
// * crashes (sudden Δv) break + explode the aircraft; contrails, wingtip vapour, afterburner,
//   sonic boom past ~148 m/s, prop / jet wash, touchdown tyre smoke
// * vehicle.autopilot: flyTo(pos, alt, speed) / orbit / follow / land(pos, runwayYaw) (take-off
//   roll included when started on the ground)
//
// vehicle.hud: altitude, agl, airspeed, vspeed, heading, throttle, gear, stall, flaps, boost.

import * as THREE from 'three';
import { G, registerSystem } from '../../core/game.js';
import {
  GRAV, GB, BodyFrame, clamp, clamp01, approach, wrapPi, rateImpulse, impulse, impulseAt, inertiaOf, makeHud,
  compass, isPlayerDriver, ButtonLabel, btn, camDist2, waterLevelAt, burst, play, stimulus, live, edgeHeading,
} from './vs_common.js';
import { Hydro } from './vs_hydro.js';
import { FxSet, RotorWash } from './vs_fx.js';
import { Wake } from './vs_wake.js';
import { Autopilot, surfaceAt } from './vs_air.js';
import { JetArms, wantsArmed, noWeapons } from './vs_armed.js';

/** handling per aircraft kind */
const KINDS = {
  prop: { tf: 0.7, fall: 0.4, ab: 1, roll: 2.2, pitch: 0.9, bank: 1.05, yaw: 0.35, vcap: Infinity, gearFixed: true },
  sea: { tf: 0.72, fall: 0.4, ab: 1, roll: 1.9, pitch: 0.8, bank: 0.95, yaw: 0.35, vcap: Infinity, gearFixed: true },
  // vcap: dry top speed (m/s; the def's 780 km/h is reached with the afterburner). vref: the
  // airframe drag is sized for this speed (take-off, approach, flare and roll-out behave as they
  // always did) and the engine gains thrust with speed (ram) so the balance point is vcap.
  // gLim: the pitch rate is limited to this load factor so the stick stays usable at 700 km/h
  jet: { tf: 0.5, fall: 0, ab: 1.3, roll: 2.8, pitch: 0.75, bank: 1.15, yaw: 0.25, vcap: 190, vref: 125, gearFixed: false, gLim: 5.5 },
};

const CL0 = 0.2;
const CLA = 5.0;
const CLMAX = 1.5;
const K_IND = 0.05;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _n = new THREE.Vector3();
const _o = new THREE.Vector3();
const _pv = new THREE.Vector3();
const _fw = new THREE.Vector3();
const _lw = new THREE.Vector3();
const _ld = new THREE.Vector3();
const _dn = new THREE.Vector3();
const _eo = { dir: null, count: 10, scale: 1 };

// afterburner flame: an additive cone along −Z with alpha fading toward the tip (shared)
let flameGeo = null;
let flameMat = null;
function flameAssets() {
  if (flameGeo) return;
  const seg = 12;
  const pos = [];
  const col = [];
  const idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    pos.push(Math.cos(a), Math.sin(a), 0, Math.cos(a) * 0.15, Math.sin(a) * 0.15, -1);
    col.push(1, 0.62, 0.28, 0.9, 1, 0.3, 0.12, 0);
    if (i < seg) {
      const b = i * 2;
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  flameGeo = new THREE.BufferGeometry();
  flameGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  flameGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  flameGeo.setIndex(idx);
  flameMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false });
  flameMat.name = 'vs.flame';
}

function kindOf(def) {
  if (def.body === 'jet' || def.engine === 'jet') return 'jet';
  if (def.flags.floats) return 'sea';
  return 'prop';
}

export class PlaneController {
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
    const d = def.dims;
    const model = v.model;
    const m = def.mass;
    this.kind = kindOf(def);
    const K = (this.K = KINDS[this.kind]);
    this.f = new BodyFrame();
    this.I = inertiaOf(v.body, m);
    // speeds: stall (clean) from the take-off speed, top speed (jets: capped, afterburner above)
    this.Vs = def.stallSpeed > 0 ? def.stallSpeed : Math.max(12, (def.flags.takeoff || 30) * 0.78);
    if (!(def.stallSpeed > 0)) def.stallSpeed = this.Vs; // the HUD stall warning reads it
    this.Vmax = Math.min(Math.max(this.Vs * 2, def.maxSpeed || 60), K.vcap);
    this.kL = (m * GRAV) / (this.Vs * this.Vs * CLMAX);
    this.T0 = m * Math.max(2, def.accel || 5) * K.tf;
    const Tv = this.T0 * (1 - K.fall);
    const Vref = K.vref > 0 ? Math.min(this.Vmax, K.vref) : this.Vmax;
    const q = this.kL * Vref * Vref;
    const clc = (m * GRAV) / q;
    this.CD0 = Math.max(0.008, Tv / q - K_IND * clc * clc);
    // ram gain: extra thrust ∝ (u / Vmax)² that balances the drag at Vmax (0 without vref)
    this.ram = 0;
    if (Vref < this.Vmax) {
      const qm = this.kL * this.Vmax * this.Vmax;
      const clm = (m * GRAV) / qm;
      this.ram = Math.max(0, (qm * (this.CD0 + K_IND * clm * clm)) / this.T0 - (1 - K.fall));
    }
    let com = null;
    try {
      com = v.body.localCom();
    } catch (_) {
      com = null;
    }
    this.comY = com && Number.isFinite(com.y) ? com.y : d.height * 0.35;
    this.comZ = com && Number.isFinite(com.z) ? com.z : 0;
    if (v.body.setLinearDamping) v.body.setLinearDamping(0);
    if (v.body.setAngularDamping) v.body.setAngularDamping(0.6);
    // landing gear (raycast springs)
    const ws = model.wheels || [];
    this.wheels = [];
    const nW = Math.max(1, ws.length);
    const kSpring = (m * GRAV) / (nW * 0.1);
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      const r = w.radius || 0.25;
      // main legs must sit behind the centre of mass (a tricycle gear); the model may put them
      // level with it, so their contact is moved a little aft for the physics
      const z = w.steer ? w.pos.z : Math.min(w.pos.z, this.comZ - 0.4);
      this.wheels.push({
        x: w.pos.x, z, r, top: r + 0.5, L0: 0.5 + r + 0.2, steer: !!w.steer, main: !w.steer, mw: w,
        k: kSpring, c: 2 * 0.55 * Math.sqrt(kSpring * (m / nW)), contact: false, x0: 0, spin: 0, fn: 0,
      });
    }
    this.hydro = def.flags.floats ? new Hydro(v, { zeta: 0.5, reserve: 3 }) : null;
    this.handlesWater = !!this.hydro;
    // propeller / fans, thrusters (model space), wingtips
    const parts = model.parts || {};
    this.prop = parts.propeller || null;
    this.fans = [parts.fanL, parts.fanR].filter(Boolean);
    this.thrusters = (model.thrusters || []).map((t) => new THREE.Vector3(t.x, t.y, t.z));
    if (this.prop && this.prop.position) this.propPos = this.prop.position.clone();
    else this.propPos = new THREE.Vector3(0, d.height * 0.4, d.length * 0.45);
    this.tipX = d.width * 0.48;
    this.wingY = this.kind === 'sea' ? 2.6 : this.kind === 'jet' ? 1.3 : 1.16;
    // state
    this.thr = 0; // engine output 0..1 (spools toward the throttle)
    this.rpm = 0;
    this.rpmAbs = 0;
    this.load = 0;
    this.gear = 1;
    this.airborne = false;
    this.braking = false;
    this.reversing = false;
    this.boost = 0;
    this.boosting = false;
    this.gearPos = 1;
    this.gearDown = true;
    this.flaps = 0;
    this.alpha = 0;
    this.Va = 0;
    this.stalled = false;
    this.gHold = 0;
    this.gBase = 0;
    this.gHoldOn = false;
    this.agl = 0;
    this.onGround = false;
    this.onWater = false;
    this.nContact = 0;
    this.lastVel = new THREE.Vector3();
    this.hasLast = false;
    this.gLoad = 1;
    this.boomT = -10;
    this.propAngle = 0;
    this.crashed = false;
    this.noHold = false;
    this.cruise = 0; // > 0: unattended level flight at this speed (airborne spawn)
    this.takeoffStart = null;
    this.ownsSpecial1 = !K.gearFixed;
    // AI / autopilot
    this.ai = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0, bankT: NaN, gammaT: NaN };
    this.autopilot = new Autopilot(v, 'plane');
    v.autopilot = this.autopilot;
    this.hud = makeHud();
    v.hud = this.hud;
    v.cameraHints = { dist: Math.max(10, d.length * 1.15 + 5), height: d.height * 0.6 + 1.6, pitch: 0.12, lag: 1.2, fov: 64 };
    this.fx = new FxSet();
    this.wash = new RotorWash('pwash');
    this.wake = null;
    this.label = new ButtonLabel('special1');
    this.label2 = K.ab > 1 ? new ButtonLabel('special2') : null;
    this._fo = {
      spray: { pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 1, 0), rate: 0, scale: 0.9, cull: 200 },
    };
    this._tr = {
      con: { pos: new THREE.Vector3(), style: 'smoke', width: 0.7, grow: 2.2, life: 7, alpha: 0.42 },
      tip: { pos: new THREE.Vector3(), style: 'water', width: 0.16, grow: 0.5, life: 0.7, alpha: 0.5 },
    };
    // armed jet (def.flags.armed / spawn opts.armed): wing missiles + nose cannon
    this.arms = this.kind === 'jet' && wantsArmed(v, opts) ? new JetArms(this, v) : null;
    if (!this.arms) noWeapons(v);
    live.add(this);
  }

  setControls() {}

  /** gear lever (jet): down / up; on the ground the gear stays down */
  setGear(down) {
    if (this.K.gearFixed) return;
    if (!down && this.nContact > 0) return;
    if (this.gearDown !== !!down) play(down ? 'door_open' : 'door_close', this.v.pos, 0.6, 0.7);
    this.gearDown = !!down;
  }

  // ---- landing gear ------------------------------------------------------------------------------
  _gear(f, dt, steer, brake) {
    const v = this.v;
    const body = v.body;
    const ph = G.physics;
    const m = v.def.mass;
    const W = this.wheels;
    let n = 0;
    if (!ph || !ph.raycast || this.gearPos < 0.9) {
      for (let i = 0; i < W.length; i++) W[i].contact = false;
      this.nContact = 0;
      return 0;
    }
    _dn.copy(f.ay).negate();
    const mPer = m / Math.max(1, W.length);
    for (let i = 0; i < W.length; i++) {
      const w = W[i];
      f.point(w.x, w.top, w.z, _o);
      const h = ph.raycast(_o, _dn, w.L0, { excludeBody: body, groups: GB.TERRAIN | GB.STATIC | GB.VEHICLE });
      const was = w.contact;
      w.contact = false;
      w.fn = 0;
      if (!h) continue;
      const x = w.L0 - h.distance;
      if (!(x > 0)) continue;
      w.contact = true;
      n++;
      f.pointVel(h.point, _pv);
      const vn = _pv.dot(f.ay);
      if (!was && vn < -3.5) this._touchdown(w, h.point, -vn);
      let fn = w.k * x - w.c * vn;
      if (x > 0.32) fn += w.k * 6 * (x - 0.32); // bump stop
      if (!(fn > 0)) fn = 0;
      w.fn = fn;
      // wheel heading (steerable wheels turn with the input; + = left)
      const dl = w.steer ? steer : 0;
      const cs = Math.cos(dl);
      const sn = Math.sin(dl);
      _fw.copy(f.az).multiplyScalar(cs).addScaledVector(f.ax, sn);
      _lw.copy(f.ax).multiplyScalar(cs).addScaledVector(f.az, -sn);
      const vLong = _pv.dot(_fw);
      const vLat = _pv.dot(_lw);
      w.spin = vLong;
      const mu = 0.9;
      // lateral: cancel the side slip at the contact, up to the friction limit
      let jl = -vLat * mPer * 0.7;
      const jmax = mu * fn * dt;
      if (jl > jmax) jl = jmax;
      else if (jl < -jmax) jl = -jmax;
      // longitudinal: rolling resistance + brakes (main wheels)
      const fb = 0.02 * fn + (w.main ? brake * 0.75 * fn : 0);
      let jlong = -Math.sign(vLong) * fb * dt;
      const jstop = Math.abs(vLong) * mPer * 0.8;
      if (Math.abs(jlong) > jstop) jlong = -Math.sign(vLong) * jstop;
      impulseAt(body,
        f.ay.x * fn * dt + _lw.x * jl + _fw.x * jlong,
        f.ay.y * fn * dt + _lw.y * jl + _fw.y * jlong,
        f.ay.z * fn * dt + _lw.z * jl + _fw.z * jlong, h.point);
    }
    this.nContact = n;
    return n;
  }

  _touchdown(w, p, sink) {
    const v = this.v;
    if (w.main && Math.abs(this.f.u) > 15 && camDist2(p) < 250 * 250) {
      _eo.dir = null;
      _eo.count = 6;
      _eo.scale = 1;
      burst('tire_smoke', p, _eo);
      play('tire_screech', p, clamp01(sink / 6) * 0.6, 1.2);
    }
    if (sink > 14) {
      this._crash(sink); // the gear collapses
      return;
    }
    if (sink > 6.5 && v.takeDamage) {
      v.takeDamage((sink - 6.5) * 90, { type: 'crash', point: p, source: null });
      play('crash_small', p, clamp01(sink / 12));
    }
  }

  // ---- autopilot (planes) ---------------------------------------------------------------------
  _autopilot(f, dt, out) {
    const ap = this.autopilot;
    const v = this.v;
    const p = v.pos;
    const Vs = this.Vs;
    const yaw = f.heading;
    out.brake = 0;
    out.yaw = 0;
    let tx = ap.target.x;
    let tz = ap.target.z;
    if (ap.entity && ap.entity.pos) {
      tx = ap.entity.pos.x;
      tz = ap.entity.pos.z;
      if (ap.mode === 'follow') {
        const e = ap.entity;
        const ey = Number.isFinite(e.yaw) ? e.yaw : 0;
        tx += Math.sin(ey) * ap.offset.z - Math.cos(ey) * ap.offset.x;
        tz += Math.cos(ey) * ap.offset.z + Math.sin(ey) * ap.offset.x;
      }
    }
    let altY = surfaceAt(tx, tz) + ap.alt;
    let spd = ap.speed > 0 ? ap.speed : Math.min(this.Vmax * 0.75, Vs * 2.4);
    let headingT = Math.atan2(tx - p.x, tz - p.z);
    const dx = tx - p.x;
    const dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    if (ap.mode === 'orbit' || ap.mode === 'hover') {
      // circle the point (planes cannot hover)
      const r = ap.mode === 'orbit' ? ap.radius : Math.max(250, Vs * 8);
      const ang = Math.atan2(p.x - tx, p.z - tz);
      const lead = ang + 0.35;
      headingT = Math.atan2(tx + Math.sin(lead) * r - p.x, tz + Math.cos(lead) * r - p.z);
      if (ap.mode === 'hover') ap.done = dist < r * 1.3;
    } else if (ap.mode === 'follow') {
      altY = ap.entity.pos.y + ap.offset.y;
      const ev = ap.entity.velocity;
      spd = clamp((ev ? ev.length() : spd) + (dist - 30) * 0.05, Vs * 1.3, this.Vmax);
    } else if (ap.mode === 'land') {
      return this._apLand(f, dt, out);
    } else if (ap.mode === 'flyTo' && dist < Math.max(80, spd * 2.5)) {
      ap.done = true;
      ap.mode = 'orbit';
      ap.radius = Math.max(250, Vs * 8);
    }
    // ground: take-off roll first
    if (this.onGround && f.speed < Vs * 1.25) {
      out.throttle = 1;
      out.bankT = 0;
      out.gammaT = NaN;
      out.pitch = f.speed > Vs * 1.12 ? 0.6 : 0;
      out.roll = clamp(wrapPi(yaw - (this.takeoffYaw === undefined ? (this.takeoffYaw = yaw) : this.takeoffYaw)) * 2, -1, 1);
      return out;
    }
    this.takeoffYaw = undefined;
    // terrain clearance ahead
    const ahead = surfaceAt(p.x + f.vel.x * 6, p.z + f.vel.z * 6);
    altY = Math.max(altY, ahead + 60);
    const he = wrapPi(headingT - yaw);
    out.bankT = clamp(-he * 1.6, -0.75, 0.75);
    // climb as steep as the speed allows (never below ~1.4 Vs)
    out.gammaT = Math.min(clamp((altY - p.y) * 0.012, -0.12, 0.2), clamp((f.speed - Vs * 1.3) * 0.02, this.agl < 150 ? 0.03 : -0.05, 0.2));
    out.throttle = clamp01(0.55 + (spd - f.speed) * 0.08 + out.gammaT * 4);
    out.pitch = 0;
    out.roll = 0;
    if (!this.K.gearFixed && this.agl > 60) this.setGear(false);
    return out;
  }

  _apLand(f, dt, out) {
    const ap = this.autopilot;
    const v = this.v;
    const p = v.pos;
    const Vs = this.Vs;
    const yaw = f.heading;
    const ry = ap.runwayYaw;
    const rfx = Math.sin(ry);
    const rfz = Math.cos(ry);
    const T = ap.target; // touchdown point (y = ground)
    // along-track (negative before the touchdown point) and cross-track (+ = left of the centre line)
    const ax = p.x - T.x;
    const az = p.z - T.z;
    const along = ax * rfx + az * rfz;
    const cross = ax * rfz - az * rfx;
    out.yaw = 0;
    out.brake = 0;
    out.pitch = 0;
    out.roll = 0;
    if (ap.phase === 0) {
      // to the approach fix, 1.6 km out on the extended centre line, 120 m up
      const fxp = T.x - rfx * 1600;
      const fzp = T.z - rfz * 1600;
      const d = Math.hypot(fxp - p.x, fzp - p.z);
      const he = wrapPi(Math.atan2(fxp - p.x, fzp - p.z) - yaw);
      out.bankT = clamp(-he * 1.6, -0.7, 0.7);
      out.gammaT = clamp((T.y + 120 - p.y) * 0.012, -0.1, 0.15);
      out.throttle = clamp01(0.5 + (Vs * 2 - f.speed) * 0.08);
      if (d < 250 || (along > -1700 && along < -900 && Math.abs(cross) < 120 && Math.abs(wrapPi(ry - yaw)) < 0.5)) ap.phase = 1;
      return out;
    }
    if (ap.phase === 1) {
      // final: centre line + 3.5° glide slope at 1.3 Vs, gear and flaps down
      this.setGear(true);
      const glideY = T.y + Math.max(0, -along) * 0.06;
      const hdg = ry - clamp(cross * 0.006, -0.35, 0.35);
      const he = wrapPi(hdg - yaw);
      out.bankT = clamp(-he * 2, -0.45, 0.45);
      // too fast: flatten the descent to bleed the speed (idle power + flaps)
      const fast = clamp((f.speed - Vs * 1.3) * 0.012, 0, 0.06);
      out.gammaT = clamp(-0.06 + (glideY - p.y) * 0.025 + fast, -0.14, 0.1);
      out.throttle = clamp01(0.35 + (Vs * 1.3 - f.speed) * 0.15 + (glideY - p.y) * 0.01);
      if (this.agl < 6 || this.nContact > 0) ap.phase = 2;
      return out;
    }
    if (ap.phase === 2) {
      // flare
      out.bankT = 0;
      out.gammaT = -0.015;
      out.throttle = 0;
      if (this.nContact >= 2) ap.phase = 3;
      return out;
    }
    // roll-out
    out.bankT = 0;
    out.gammaT = NaN;
    out.throttle = 0;
    out.brake = f.speed > 3 ? 0.8 : 1;
    out.roll = clamp(-wrapPi(ry - yaw) * 2 + cross * 0.05, -1, 1);
    if (f.speed < 1.5) {
      ap.done = true;
      ap.mode = '';
    }
    return out;
  }

  fixedUpdate(dt) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    const K = this.K;
    const c = v.controls;
    const ap = this.autopilot;
    const running = v.engineOn && !v.wrecked && v.engineHealth > 0 && !v.flooded;
    const player = isPlayerDriver(v);
    if (ap.active) {
      v._engineIdle = 0; // an engaged autopilot is in use (vphys idles engines off)
      if (player && Math.abs(c.pitch) + Math.abs(c.roll) + Math.abs(c.yaw) > 0.3) ap.stop();
    }
    if (body.isSleeping()) {
      if (!running && !ap.active && !(this.hydro && camDist2(v.pos) < 200 * 200 && waterLevelAt(v.pos.x, v.pos.z) > -1e6)) {
        this.thr = 0;
        return;
      }
      body.wakeUp();
    }
    const f = this.f.read(body);
    const m = v.def.mass;
    // ---- hitting the water hard (no floats, or floats too fast / too steep) -----------------------
    if (!v.wrecked && !this.crashed) {
      const wl = waterLevelAt(f.com.x, f.com.z);
      if (wl > f.com.y - this.comY + 0.1 && (this.hydro ? f.speed > 50 || f.vel.y < -9 : f.speed > 28)) {
        _eo.dir = null;
        _eo.count = 30;
        _eo.scale = 2.5;
        _w.set(f.com.x, wl, f.com.z);
        burst('splash', _w, _eo);
        this._crash(f.speed);
      }
    }
    // ---- inputs ----------------------------------------------------------------------------------
    const A = this.ai;
    const useAp = ap.active && v.mode === 'physics';
    let pitchIn = c.pitch;
    let rollIn = c.roll;
    let yawIn = c.yaw;
    let throttleIn = c.throttle;
    let brakeIn = c.brake;
    let bankT = NaN;
    let gammaT = NaN;
    if (useAp) {
      this._autopilot(f, dt, A);
      pitchIn = A.pitch;
      rollIn = A.roll;
      yawIn = A.yaw;
      throttleIn = A.throttle;
      brakeIn = A.brake;
      bankT = A.bankT;
      gammaT = A.gammaT;
    }
    if (!v.driver && !useAp) {
      if (this.cruise > 0 && running && !this.onGround && !this.crashed) {
        // spawned in flight with nobody aboard yet: straight and level at the spawn speed
        const V = this.cruise;
        const qS = this.kL * V * V;
        const cl = (m * GRAV) / qS;
        throttleIn = clamp01((qS * (this.CD0 + K_IND * cl * cl)) / this._thrustAt(V) + 0.04 * (V - f.u));
        brakeIn = 0;
        bankT = 0;
        gammaT = 0;
        v._engineIdle = 0;
      } else {
        // unattended: engine to idle, parking brake on the ground
        this.cruise = 0;
        throttleIn = 0;
        brakeIn = 1;
      }
    } else this.cruise = 0;
    const boostOn = running && K.ab > 1 && !!c.boost && throttleIn > 0.5;
    this.boosting = boostOn;
    this.boost = boostOn ? 1 : 0;
    const thrT = running ? clamp01(throttleIn) : 0;
    this.thr = approach(this.thr, thrT, dt * (this.kind === 'jet' ? 0.45 : 0.9));
    // ---- air data --------------------------------------------------------------------------------
    const u = f.u;
    const vu = f.vu;
    const Va2 = u * u + vu * vu;
    const Va = Math.sqrt(Va2);
    this.Va = Va;
    const alpha = Va > 1 ? Math.atan2(-vu, Math.max(0.5, u)) : 0;
    this.alpha = alpha;
    const Vs = this.Vs;
    // ground / water probes
    const gy = surfaceAt(f.com.x, f.com.z);
    this.agl = Math.max(0, f.com.y - this.comY - gy);
    // gear (jet)
    this.gearPos = approach(this.gearPos, this.gearDown ? 1 : 0, dt / 3);
    // auto flaps: full below ~1.1 Vs, none above 1.7 Vs (and never at speed)
    const flapsT = this.gearDown || this.agl < 30 ? clamp01(((ap.mode === 'land' ? 2.1 : 1.7) * Vs - Va) / (0.6 * Vs)) : 0;
    this.flaps = approach(this.flaps, flapsT, dt * 0.5);
    // ---- landing gear + nose-wheel steering + brakes ---------------------------------------------
    const steerIn = clamp(rollIn + yawIn * 0.6, -1, 1);
    const maxSteer = 0.05 + 0.5 * (1 - clamp01(Math.abs(u) / (1.2 * Vs)));
    const nc = this._gear(f, dt, -steerIn * maxSteer, clamp01(brakeIn));
    this.braking = brakeIn > 0.05 && nc > 0;
    // ---- floats --------------------------------------------------------------------------------
    let wet = 0;
    if (this.hydro) {
      wet = this.hydro.step(body, f, dt);
      this.onWater = wet > 0.15;
    }
    this.onGround = nc > 0 || this.onWater;
    const wasAir = this.airborne;
    this.airT = this.onGround ? 0 : (this.airT || 0) + dt;
    this.airborne = !this.onGround && (this.agl > 0.8 || this.airT > 0.25);
    if (this.airborne !== wasAir) {
      this.gHoldOn = false;
      // lift-off under power: hold a climb (initial climb assist)
      if (this.airborne && this.thr > 0.5) {
        this.gHoldOn = true;
        this.gHold = this.gBase = 0.15;
      }
    }
    this.noHold = this.airborne && this.agl > 20;
    // take-off distance bookkeeping (tests / HUD)
    if (this.onGround && this.thr > 0.8 && Math.abs(u) < 3 && !this.takeoffStart) this.takeoffStart = v.pos.clone();
    if (!this.onGround && this.takeoffStart && this.agl > 3) {
      this.takeoffDist = Math.hypot(v.pos.x - this.takeoffStart.x, v.pos.z - this.takeoffStart.z);
      this.takeoffStart = null;
    }
    if (this.onGround && Math.abs(u) < 1) this.takeoffStart = this.thr > 0.8 ? this.takeoffStart : null;
    // ---- aerodynamics ----------------------------------------------------------------------------
    const kL = this.kL;
    const fl = this.flaps;
    const clmax = CLMAX + 0.4 * fl;
    const as = (clmax - CL0 - 0.4 * fl) / CLA;
    let CL;
    const a0 = alpha + (CL0 + 0.4 * fl) / CLA; // zero-lift angle shift
    if (alpha > as) {
      CL = Math.max(clmax * 0.55, clmax - 2.8 * (alpha - as));
      this.stalled = this.airborne;
    } else if (alpha < -as) {
      CL = Math.min(-clmax * 0.5, -clmax * 0.6 + 2.8 * (alpha + as));
      this.stalled = this.airborne;
    } else {
      CL = CLA * a0;
      if (CL > clmax) CL = clmax;
      this.stalled = false;
    }
    if (Va < 2) CL = 0;
    // on the wheels with the brakes on: lift dumpers (the weight goes onto the brakes)
    if (nc > 0 && brakeIn > 0.1 && pitchIn <= 0.05) CL *= 0.25;
    const qS = kL * Va2;
    const L = qS * CL;
    const gearDrag = this.gearPos * (K.gearFixed ? 0 : 0.012);
    const CD = this.CD0 + K_IND * CL * CL + 0.03 * fl + gearDrag + (this.stalled ? 0.12 : 0);
    const D = qS * CD;
    // lift ⟂ the airflow in the symmetry plane: dir = normalize(vel_sym × left)
    if (Va > 1) {
      _ld.copy(f.az).multiplyScalar(u).addScaledVector(f.ay, vu); // airflow in the symmetry plane
      _n.crossVectors(_ld, f.ax).normalize();
      const iy = L * dt;
      const id = D * dt / Va;
      impulse(body, _n.x * iy - _ld.x * id, _n.y * iy - _ld.y * id, _n.z * iy - _ld.z * id);
    }
    // side force against sideslip, ∝ q
    const vl = f.vl;
    const sideK = kL * Math.max(Va, 3) * 1.4 * dt;
    impulse(body, -f.ax.x * vl * sideK, -f.ax.y * vl * sideK, -f.ax.z * vl * sideK);
    this.gLoad = (L / (m * GRAV)) || 0;
    // ---- thrust ----------------------------------------------------------------------------------
    let T = 0;
    if (running) {
      const fall = K.fall > 0 ? 1 - K.fall * clamp01(u / this.Vmax) : 1;
      const x = this.ram > 0 ? clamp(u / this.Vmax, 0, 1.5) : 0;
      T = this.T0 * this.thr * (fall * (boostOn ? K.ab : 1) + this.ram * x * x);
      if (brakeIn > 0.05 && this.onGround && this.thr < 0.05 && this.kind === 'jet') T = -this.T0 * 0.35 * brakeIn * clamp01(u / 10); // reversers
    }
    this.thrust = T;
    if (T !== 0) impulse(body, f.az.x * T * dt, f.az.y * T * dt, f.az.z * T * dt);
    // ---- water: drag that unloads with lift, keel, water rudder ---------------------------------
    if (this.hydro && wet > 0) {
      const unload = clamp01(1 - L / (m * GRAV));
      const dw = (wet * (0.12 * m * GRAV * unload + 0.03 * m * Math.abs(u) * (0.3 + unload))) * dt;
      impulse(body, -f.az.x * Math.sign(u) * dw, 0, -f.az.z * Math.sign(u) * dw);
      const keel = -vl * m * 1.2 * wet * dt;
      impulse(body, f.ax.x * keel, 0, f.ax.z * keel);
    }
    // ---- control: assisted rate commands ---------------------------------------------------------
    const auth = clamp01((Va * Va) / (Vs * Vs) * 0.85) * (v.wrecked ? 0.2 : 1);
    const bank = f.bank;
    const gamma = Math.atan2(f.vel.y, Math.max(1, Math.hypot(f.vel.x, f.vel.z)));
    const V = Math.max(Va, 8);
    let wxT; // + nose down
    let wzT; // + roll right
    let wyT; // + left
    if (this.airborne || (!this.onGround && this.agl > 0.3)) {
      // roll: bank-angle command, released → wings level; the world edge turns the aircraft back
      let bT = Number.isFinite(bankT) ? bankT : rollIn * K.bank;
      const eh = edgeHeading(f.pos.x, f.pos.z, f.vel.x, f.vel.z);
      if (eh === eh) bT = clamp(-wrapPi(eh - f.heading) * 1.6, -0.8, 0.8);
      wzT = clamp(2.6 * (bT - bank), -K.roll, K.roll);
      // pitch: rate command; released → hold the flight-path angle (+ turn compensation)
      const cb = Math.cos(bank);
      const turnQ = (GRAV * Math.sin(bank) * Math.tan(clamp(bank, -1.2, 1.2))) / V;
      // body pitch rate (nose up): flight-path rate × cos(bank) + the turn's pitch component
      let q;
      if (Number.isFinite(gammaT)) {
        q = clamp(1.4 * (gammaT - gamma), -0.5, 0.5) * Math.max(0.3, cb) + turnQ;
        this.gHoldOn = false;
      } else if (Math.abs(pitchIn) > 0.05) {
        q = pitchIn * K.pitch;
        // load-factor limit: the same stick gives a wider loop at speed instead of a snap
        if (K.gLim) q = clamp(q, -(K.gLim * GRAV) / V, (K.gLim * GRAV) / V);
        this.gHoldOn = false;
      } else {
        if (!this.gHoldOn) {
          this.gHoldOn = true;
          // capture the flight path on release (near-level snaps to level)
          const gc = Math.abs(gamma) < 0.05 ? 0 : gamma;
          this.gHold = this.gBase = clamp(gc, -0.35, 0.35);
        }
        // auto-trim speed protection: a held climb that bleeds the speed is lowered (and comes
        // back once the speed is healthy again)
        if (Va < 1.35 * Vs && this.gHold > -0.06) this.gHold -= dt * 0.3 * (1.35 - Va / Vs);
        else if (Va > 1.6 * Vs && this.gHold < this.gBase) this.gHold = Math.min(this.gBase, this.gHold + dt * 0.03);
        q = clamp(1.2 * (this.gHold - gamma), -0.4, 0.4) * Math.max(0.3, cb) + turnQ;
      }
      // stall recovery: nose down unless the pilot really pulls
      if ((this.stalled || alpha > as * 0.92) && pitchIn < 0.6) q = Math.min(q, -0.35);
      if (Va < 0.7 * Vs) q = Math.min(q, -0.5); // no airflow over the tail: the nose drops
      wxT = -q; // nose-down positive
      // coordinated yaw + rudder + weathervane against the sideslip
      wyT = (-GRAV * Math.tan(clamp(bank, -1.2, 1.2)) / V) * Math.cos(bank) - yawIn * K.yaw;
      wyT += clamp(Math.atan2(vl, Math.max(2, u)) * 1.5, -0.5, 0.5);
      const k = Math.min(1, 8 * dt) * Math.max(0.12, auth);
      rateImpulse(body, f, this.I, (wxT - f.wx) * k, (wyT - f.wy) * k, (wzT - f.wz) * k);
    } else if (this.onGround) {
      // on the wheels / floats: elevator for rotation, wings level, rudder at speed
      let q = pitchIn * K.pitch;
      if (q === 0 && (player || (useAp && gammaT > 0)) && this.thr > 0.5 && Va > Vs * 1.15) q = 0.25; // assisted rotation
      wxT = -q;
      wzT = clamp(-2 * bank, -1, 1);
      const k = Math.min(1, 8 * dt) * auth;
      const kr = Math.min(1, 8 * dt) * Math.max(auth, 0.3);
      // water rudder (floats): turns the craft at low speed
      let wy = f.wy;
      if (this.onWater && nc === 0) {
        const wyW = -steerIn * 0.55 * clamp01(Math.abs(u) / 3 + 0.3);
        rateImpulse(body, f, this.I, 0, (wyW - wy) * Math.min(1, 4 * dt) * wet, 0);
      } else if (auth > 0.2) rateImpulse(body, f, this.I, 0, (-yawIn * K.yaw - wy) * Math.min(1, 3 * dt) * auth * 0.5, 0);
      // nose up only (the gear carries the nose down)
      if (wxT < 0 || f.pitch > 0.02) rateImpulse(body, f, this.I, (wxT - f.wx) * k, 0, (wzT - f.wz) * kr);
      else rateImpulse(body, f, this.I, 0, 0, (wzT - f.wz) * kr);
    }
    // velocity after our impulses: the step should only add gravity (+ small contact forces)
    const lv = body.linvel();
    this.lastVel.set(lv.x, lv.y, lv.z);
    this.hasLast = true;
  }

  _crash(dv) {
    const v = this.v;
    if (this.crashed) return;
    this.crashed = true;
    stimulus('explosion', v.pos, 120, 1, v);
    try {
      if (v.model.setDamage) v.model.setDamage('all', 1);
      v.explode({ type: 'crash', impact: dv });
    } catch (_) {
      /* already destroyed */
    }
    this.thr = 0;
  }

  postPhysics(dt) {
    const v = this.v;
    v.grounded = this.onGround;
    // crash: a sudden velocity change over the step that our own forces did not make
    if (v.body && this.hasLast && !v.wrecked && v.mode === 'physics') {
      this.hasLast = false;
      const lv = v.body.linvel();
      const g = GRAV * (dt > 0 ? dt : 1 / 60);
      const dv = Math.hypot(lv.x - this.lastVel.x, lv.y - this.lastVel.y + g, lv.z - this.lastVel.z);
      this.impact = dv;
      if (dv > 17 && this.lastVel.lengthSq() > 22 * 22) this._crash(dv);
    }
  }

  update(dt) {
    const v = this.v;
    const model = v.model;
    const parts = model.parts || {};
    const K = this.K;
    const running = v.engineOn && !v.wrecked;
    // engine telemetry: idle 0.25 → full 1
    this.rpm = running ? 0.25 + 0.75 * this.thr : approach(this.rpm, 0, dt * 0.5);
    this.rpmAbs = this.rpm * (this.kind === 'jet' ? 9000 : 2700);
    this.load = this.thr;
    this.gear = 1;
    // propeller / fans
    if (this.rpm > 0.01) {
      this.propAngle = (this.propAngle + this.rpm * 70 * dt) % (Math.PI * 2);
      if (this.prop) this.prop.rotation.z = this.propAngle;
      for (let i = 0; i < this.fans.length; i++) this.fans[i].rotation.z = this.propAngle;
    }
    // surfaces / gear
    const c = v.controls;
    if (model.setGear) model.setGear(this.gearPos);
    if (model.setSurfaces) {
      const A = this.autopilot.active ? this.ai : c;
      model.setSurfaces({ aileron: clamp(A.roll || 0, -1, 1), elevator: clamp(A.pitch || 0, -1, 1), rudder: clamp(A.yaw || 0, -1, 1), flaps: this.flaps });
    }
    // wheels
    const W = this.wheels;
    for (let i = 0; i < W.length; i++) {
      const w = W[i];
      const mw = w.mw;
      if (!mw) continue;
      if (mw.spin && w.contact) mw.spin.rotation.x = (mw.spin.rotation.x + (w.spin / w.r) * dt) % 6.283185307179586;
      if (mw.pivot && w.steer) mw.pivot.rotation.y = -clamp(c.roll + c.yaw * 0.6, -1, 1) * (0.05 + 0.5 * (1 - clamp01(Math.abs(this.f.u) / (1.2 * this.Vs))));
    }
    // player: gear lever (jet)
    if (!K.gearFixed && isPlayerDriver(v) && !v.wrecked) {
      const b = btn('special1');
      if (b && b.pressed) this.setGear(!this.gearDown);
      this.label.update(v, this.gearDown ? 'ギア格納' : 'ギア展開', this.gearDown ? 'chevron_up' : 'chevron_down');
    } else this.label.update(v, '', '');
    // jet: afterburner on special2 (the player's boost input)
    if (this.label2) this.label2.update(v, isPlayerDriver(v) && !v.wrecked ? 'アフターバーナー' : '', 'nitro');
    if (this.arms) this.arms.update(dt);
    this._fx(dt);
    // HUD
    const h = this.hud;
    const f = this.f;
    h.altitude = v.pos.y;
    h.agl = this.agl;
    h.airspeed = this.Va;
    h.vspeed = f.vel.y;
    h.heading = compass(v.yaw);
    h.throttle = this.thr;
    h.gear = this.gearPos;
    h.rotorRpm = 0;
    h.stall = this.stalled || (this.airborne && this.Va < this.Vs * 1.05);
    h.flaps = this.flaps;
    h.boost = this.boost;
  }

  /** afterburner / exhaust glow at thruster i (model-space t), strength 0..1 */
  _flame(i, t, k) {
    if (!this.flames) this.flames = [];
    let m = this.flames[i];
    if (!k) {
      if (m) m.visible = false;
      return;
    }
    if (!m) {
      flameAssets();
      m = new THREE.Mesh(flameGeo, flameMat);
      m.name = 'vs.flame';
      m.position.set(t.x, t.y, t.z + 0.1);
      m.renderOrder = 15;
      this.v.model.group.add(m);
      this.flames[i] = m;
    }
    m.visible = true;
    const fl = 0.85 + Math.random() * 0.3;
    m.scale.set(0.42 * k + 0.1, 0.42 * k + 0.1, (3.6 * k + 0.6) * fl);
  }

  _fx(dt) {
    const v = this.v;
    const f = this.f;
    const fx = this.fx;
    const near = camDist2(v.pos) < 700 * 700;
    if (!near || v.mode !== 'physics') {
      fx.stopAll();
      if (this.wake) this.wake.clear();
      if (this.flames) for (let i = 0; i < this.flames.length; i++) this._flame(i, null, 0);
      return;
    }
    const sp = f.speed;
    // jet: afterburner flames + contrails at altitude
    if (this.kind === 'jet') {
      for (let i = 0; i < this.thrusters.length && i < 2; i++) {
        const t = this.thrusters[i];
        f.point(t.x, t.y, t.z, _w);
        this._flame(i, t, this.boosting ? 1 : this.thr > 0.9 ? 0.25 : 0);
        const ck = i ? 'conR' : 'conL';
        if (v.pos.y > 380 && sp > 70) {
          const o = this._tr.con;
          o.pos.copy(_w);
          const h = fx.trail(ck, o);
          if (h) {
            h.pos.copy(_w);
            h.active = true;
          }
        } else fx.idle(ck);
      }
      // sonic-ish boom
      const now = G.time.game;
      if (sp > 148 && now - this.boomT > 10) {
        this.boomT = now;
        play('thunder', v.pos, 1, 1.5);
        _eo.dir = null;
        _eo.count = 1;
        _eo.scale = 3;
        burst('shockwave', v.pos, _eo);
        stimulus('explosion', v.pos, 160, 0.6, v);
        if (G.fx && G.fx.shake && camDist2(v.pos) < 160 * 160) G.fx.shake(0.25, 0.4);
      }
    }
    // wingtip vapour in hard manoeuvres / humid high-speed passes
    const vapour = this.airborne && sp > 45 && (this.gLoad > 2.1 || (this.alpha > 0.12 && sp > 70));
    for (let s = 0; s < 2; s++) {
      const key = s ? 'tipR' : 'tipL';
      if (vapour) {
        f.point(s ? -this.tipX : this.tipX, this.wingY, 0, _w);
        const o = this._tr.tip;
        o.pos.copy(_w);
        const h = fx.trail(key, o);
        if (h) {
          h.pos.copy(_w);
          h.active = true;
        }
      } else fx.idle(key);
    }
    // prop / jet wash on the ground
    if (this.onGround && this.thr > 0.3 && !this.onWater) {
      f.point(this.propPos.x, this.propPos.y, this.propPos.z - (this.kind === 'jet' ? 9 : 3), _w);
      this.wash.update(fx, _w.x, _w.y, _w.z, this.thr, this.kind === 'jet' ? 4 : 2.5, dt);
    } else this.wash.update(fx, 0, 0, 0, 0, 1, dt);
    // floats: spray + wake
    if (this.hydro) {
      if (this.onWater && sp > 3) {
        if (!this.wake) this.wake = new Wake({ width: 3.2, arms: 0.8, life: 6, maxPts: 48, step: 1.8 });
        const hl = Math.hypot(f.az.x, f.az.z) || 1;
        f.point(0, 0.3, -2.5, _w);
        this.wake.feed(_w.x, _w.z, f.az.x / hl, f.az.z / hl, sp, clamp01(sp / 18) * clamp01(this.hydro.wet * 1.5));
        const o = this._fo.spray;
        f.point(1.3, 0.3, 2.4, _w);
        o.pos.copy(_w);
        const h = fx.emitter('spray', 'spray', o);
        if (h) {
          h.pos.copy(_w);
          h.rate = clamp01((sp - 3) / 20) * 40 * this.hydro.wet;
          h.active = true;
        }
      } else fx.idle('spray');
      if (this.wake) this.wake.update();
    }
  }

  onMode(mode) {
    if (mode !== 'physics') this.fx.stopAll();
    this.hasLast = false;
  }

  onEnter(entity, seat) {
    if (seat === 0 && entity === G.player) this.autopilot.stop();
  }

  /** full dry thrust (N) available at airspeed V */
  _thrustAt(V) {
    const x = clamp(V / this.Vmax, 0, 1.5);
    return this.T0 * (1 - this.K.fall * Math.min(1, x) + this.ram * x * x);
  }

  /**
   * spawnAirborne({speed}) — G.vehicles.spawn(id, {airborne: true}): in flight along the spawn
   * yaw at `speed` m/s (default: cruise ≈ 0.62 Vmax), engine spooled, retractable gear up. Flies
   * straight and level until a pilot / autopilot / AI takes over.
   */
  spawnAirborne(o) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    const V = clamp(o && Number.isFinite(o.speed) ? o.speed : this.Vmax * 0.62, this.Vs * 1.45, this.Vmax);
    const yaw = v.yaw;
    const vx = Math.sin(yaw) * V;
    const vz = Math.cos(yaw) * V;
    body.setLinvel({ x: vx, y: 0, z: vz }, true);
    v.velocity.set(vx, 0, vz);
    v.speed = V;
    const qS = this.kL * V * V;
    const cl = (v.def.mass * GRAV) / qS;
    this.thr = clamp01((qS * (this.CD0 + K_IND * cl * cl)) / this._thrustAt(V));
    this.cruise = V;
    this.gearDown = !!this.K.gearFixed;
    this.gearPos = this.gearDown ? 1 : 0;
    this.flaps = 0;
    this.onGround = false;
    this.airborne = true;
    this.airT = 1;
    this.agl = Math.max(0, v.pos.y - surfaceAt(v.pos.x, v.pos.z));
    this.noHold = this.agl > 20;
    this.gHoldOn = false;
    this.hasLast = false;
    v.grounded = false;
  }

  onExit() {
    this.label.clear();
    if (this.label2) this.label2.clear();
  }

  onWreck() {
    this.thr = 0;
    if (this.arms) this.arms.stop();
  }

  dispose() {
    if (this.arms) {
      this.arms.dispose();
      this.arms = null;
    }
    this.fx.stopAll();
    this.label.clear();
    if (this.label2) this.label2.clear();
    if (this.flames) {
      for (const m of this.flames) if (m && m.parent) m.parent.remove(m);
      this.flames = null;
    }
    if (this.wake) {
      this.wake.dispose();
      this.wake = null;
    }
    this.autopilot.stop();
    live.delete(this);
    if (this.v && this.v.autopilot === this.autopilot) this.v.autopilot = null;
  }
}

export const vehiclePlane = registerSystem({
  name: 'vehiclePlane',
  order: 62.5,
  PlaneController,
  KINDS,
  /** legacy factory form */
  create(vehicle, opts) {
    const c = new PlaneController(vehicle);
    c.init(vehicle, opts);
    return c;
  },
  init() {
    if (G.vehicles && G.vehicles.registerClass) G.vehicles.registerClass('plane', PlaneController);
    else if (G.vehicles && G.vehicles.registerController) G.vehicles.registerController('plane', { create: (v, o) => vehiclePlane.create(v, o) });
  },
});

export default vehiclePlane;
