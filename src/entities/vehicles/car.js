// MUGEN CITY — wheeled vehicle physics (class controller 'car', ARCHITECTURE §10.2, module vphys).
//
// Rapier DynamicRayCastVehicleController with per-definition tuning (veh_tuning.js):
// spring / damper suspension sized from a natural frequency, engine force with a constant-force /
// constant-power curve, torque curve + automatic gearbox (rpm for audio), fwd / rwd / awd and
// multi-axle drive, brakes with reverse-on-hold, handbrake drifting with countersteer assist and a
// yaw-rate limiter (fun on a touch stick), speed-sensitive smoothed steering with Ackermann and
// rear / multi-axle steering, traction by surface (G.world.surfaceAt) and wetness / snow
// (G.weather), downforce and anti-roll at speed, air control, nitro, flat tyres. Wheel visuals and
// skid / smoke / dust / spray / exhaust effects live in veh_fx.js.
//
// Rapier conventions for this setup (up = +Y, forward = +Z, axle = −X): positive engine force →
// +Z, positive wheel steering turns LEFT (towards +X), wheelRotation() grows while rolling forward,
// brake = max impulse per step and only acts on a wheel whose engine force is 0, suspension force =
// stiffness × compression × chassis mass, friction slip ≈ friction coefficient (forward impulses
// count half in the friction circle).

import { G, registerSystem } from '../../core/game.js';
import { deriveTuning, torqueCurve } from './veh_tuning.js';
import { GB, SURFACE_GRIP, WET_ROAD, SNOW_COVER, LOOSE_SURFACE, clamp, clamp01, approach, damp, emitStimulus } from './veh_common.js';
import { WheelFx } from './veh_fx.js';

const AXLE = { x: -1, y: 0, z: 0 };
const SUSP_DIR = { x: 0, y: -1, z: 0 };
const _conn = { x: 0, y: 0, z: 0 };
const _imp = { x: 0, y: 0, z: 0 };
const _av = { x: 0, y: 0, z: 0 };
const _cp = { x: 0, y: 0, z: 0 };
const _lv = { x: 0, y: 0, z: 0 };

/**
 * buildLayout(def, model, virtualTrack) → raycast wheel list:
 * {x, y, z, radius, width, front, steerFactor, driven, visual (model.wheels index or -1), side}.
 * `virtualTrack` (m): centre-line wheels (two-wheelers) become a left / right pair.
 */
export function buildLayout(def, model, virtualTrack) {
  const out = [];
  const mw = model.wheels || [];
  const axles = def.axles || [];
  for (let i = 0; i < mw.length; i++) {
    const w = mw[i];
    let ax = null;
    for (let a = 0; a < axles.length; a++) {
      if (Math.abs(axles[a].z - w.pos.z) < 0.1) {
        ax = axles[a];
        break;
      }
    }
    const driven = ax ? !!ax.drive : def.driveType === 'awd' || (def.driveType === 'fwd' ? !!w.front : !w.front);
    const steers = typeof w.steer === 'number' ? w.steer !== 0 : !!w.steer;
    const base = {
      x: w.pos.x, y: w.pos.y, z: w.pos.z, radius: w.radius, width: w.width || 0.2, front: !!w.front, steers, steerFactor: 0, driven, visual: i,
      side: w.pos.x > 0.01 ? 1 : w.pos.x < -0.01 ? -1 : 0, connY: 0, rest: 0, len: 0, popped: !!w.popped,
    };
    if (virtualTrack > 0 && Math.abs(w.pos.x) < 0.05) {
      out.push(Object.assign({}, base, { x: virtualTrack / 2, side: 1 }));
      out.push(Object.assign({}, base, { x: -virtualTrack / 2, side: -1, visual: -1 }));
    } else out.push(base);
  }
  let anyDriven = false;
  for (let i = 0; i < out.length; i++) if (out[i].driven) anyDriven = true;
  if (!anyDriven) for (let i = 0; i < out.length; i++) out[i].driven = true;
  // steering geometry: angle ∝ distance from the mean z of the non-steering wheels
  let zp = 0;
  let np = 0;
  for (let i = 0; i < out.length; i++) {
    if (!out[i].steers) {
      zp += out[i].z;
      np++;
    }
  }
  zp = np ? zp / np : 0;
  let zr = 0;
  for (let i = 0; i < out.length; i++) if (out[i].steers) zr = Math.max(zr, Math.abs(out[i].z - zp));
  for (let i = 0; i < out.length; i++) {
    const w = out[i];
    w.steerFactor = w.steers && zr > 0.1 ? (w.z - zp) / zr : 0;
  }
  out.wheelbase = zr > 0.1 ? zr : Math.max(0.8, def.dims.wheelbase || def.dims.length * 0.6);
  return out;
}

/**
 * CarController — class controller for cars, trucks, buses and wheeled specials
 * (registerVehicleClass interface, see vehicle.js). Public readouts: raw (Rapier controller),
 * tune, layout, contacts, steerAngle, gear (-1 R / 0 N / 1..n), rpm (0..1), rpmAbs, load,
 * braking, reversing, boost (charge 0..1), boosting, slip (rad, rear axle), airborne, airTime,
 * surface (dominant surface kind), surfaceGrip.
 */
export class CarController {
  constructor(vehicle, opts) {
    this.vehicle = vehicle;
    this.opts = opts || {};
  }

  /** virtual track width for centre-line wheels (overridden by two-wheelers) */
  virtualTrack() {
    return 0;
  }

  init(vehicle, opts) {
    this.__inited = true;
    const v = (this.vehicle = vehicle);
    this.opts = opts || this.opts || {};
    const physics = G.physics;
    const def = v.def;
    this.def = def;
    this.body = v.body;
    this.world = physics.world;
    this._vt = this.virtualTrack();
    this._ackermann = this._vt === 0;
    this.layout = buildLayout(def, v.model, this._vt);
    const L = this.layout;
    const n = (this.n = L.length);
    const T = (this.tune = deriveTuning(def, v.model, n));
    this.wheelbase = L.wheelbase;
    this.nRear = 0;
    this.nFront = 0;
    this.nDriven = 0;
    for (let i = 0; i < n; i++) {
      if (L[i].front) this.nFront++;
      else this.nRear++;
      if (L[i].driven) this.nDriven++;
    }
    if (this.nRear === 0) this.nRear = n;
    if (this.nFront === 0) this.nFront = n;

    // ---- Rapier raycast vehicle --------------------------------------------------------------
    const vc = (this.raw = this.world.createVehicleController(this.body));
    vc.indexUpAxis = 1;
    vc.setIndexForwardAxis = 2;
    const leq = T.bump + 0.06; // spring length at equilibrium (ray starts this far above the hub)
    for (let i = 0; i < n; i++) {
      const w = L[i];
      w.connY = w.y + leq;
      w.rest = leq + T.sag;
      w.len = leq;
      w.baseRadius = w.radius;
      _conn.x = w.x;
      _conn.y = w.connY;
      _conn.z = w.z;
      vc.addWheel(_conn, SUSP_DIR, AXLE, w.rest, w.radius);
      vc.setWheelSuspensionStiffness(i, T.stiffness);
      vc.setWheelSuspensionCompression(i, T.dampC);
      vc.setWheelSuspensionRelaxation(i, T.dampR);
      vc.setWheelMaxSuspensionTravel(i, T.sag + T.bump);
      vc.setWheelMaxSuspensionForce(i, T.maxSuspForce);
      vc.setWheelFrictionSlip(i, T.mu);
      vc.setWheelSideFrictionStiffness(i, 1);
      if (w.popped) this._applyPopped(i);
    }
    // anti-roll pairs (same axle, opposite sides)
    this.pairs = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (Math.abs(L[i].z - L[j].z) < 0.1 && L[i].side * L[j].side < 0) this.pairs.push(i, j, Math.abs(L[i].x - L[j].x));
      }
    }

    this.rayGroups = (((0xffff << 16) >>> 0) | GB.TERRAIN | GB.STATIC | GB.PROP | GB.VEHICLE) >>> 0;
    this.rayFlags = physics.RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

    // ---- state --------------------------------------------------------------------------------
    this.steerAngle = 0;
    this.gear = 0;
    this.rpmN = 0;
    this.rpm = 0;
    this.rpmAbs = T.idleRpm;
    this.load = 0;
    this.shiftT = 0;
    this.boost = 1;
    this.boosting = false;
    this.braking = false;
    this.reversing = false;
    this.slip = 0;
    this.contacts = 0;
    this.airborne = false;
    this.airTime = 0;
    this.lastAirTime = 0;
    this.drive = 0;
    this.brakeIn = 0;
    this.handbrake = false;
    this.hbGrip = 1;
    this.drifting = false; // player drift hold active
    this.driftT = 0; // seconds in the current drift
    this._driftOff = 0;
    this._driftPush = 0;
    this._pushT = 0;
    this._velAng = 0;
    this._velYawRate = 0;
    this.burnout = 0;
    this.yawRate = 0;
    this.surface = 'road';
    this.surfaceGrip = 1;
    this.surfaces = new Array(n).fill('road');
    this.grips = new Float32Array(n).fill(1);
    this.inContact = new Uint8Array(n);
    this.tick = (v.seed >>> 0) % 7;
    this.idleT = 0;
    this.wrecked = false;
    this._revT = 0;
    this._speedT = 0;
    this._prevThrottle = 0;
    this.fx = new WheelFx(v, this);
  }

  _applyPopped(i) {
    const w = this.layout[i];
    w.popped = true;
    w.radius = w.baseRadius * 0.84;
    this.raw.setWheelRadius(i, w.radius);
  }

  popTire(mi) {
    const L = this.layout;
    for (let i = 0; i < L.length; i++) if (L[i].visual === mi || (L[i].visual === -1 && i > 0 && L[i - 1].visual === mi)) this._applyPopped(i);
  }

  repairTires() {
    const L = this.layout;
    for (let i = 0; i < L.length; i++) {
      if (!L[i].popped) continue;
      L[i].popped = false;
      L[i].radius = L[i].baseRadius;
      this.raw.setWheelRadius(i, L[i].radius);
    }
    this.wrecked = false;
  }

  onWreck() {
    this.wrecked = true;
    this.boosting = false;
  }

  onMode() {
    this.steerAngle = 0;
    this.shiftT = 0;
    this.idleT = 0;
  }

  /** onPush() — someone pushes the car by hand: release the parking brake for a moment */
  onPush() {
    this._pushT = 1.2;
    if (this.body.isSleeping()) this.body.wakeUp();
  }

  setControls() {
    // wake a sleeping body when inputs arrive (AI cars have no occupant)
    const c = this.vehicle.controls;
    if ((c.throttle !== 0 || c.brake > 0 || c.steer !== 0 || c.handbrake) && this.body.isSleeping() && this.vehicle.mode === 'physics' && !this.vehicle.suspended) this.body.wakeUp();
  }

  // ---- fixed tick ----------------------------------------------------------------------------

  fixedUpdate(dt) {
    const v = this.vehicle;
    const body = this.body;
    const c = v.controls;
    if (body.isSleeping()) {
      if (c.throttle === 0 && !(c.brake > 0) && c.steer === 0 && !c.handbrake) return;
      body.wakeUp();
    }
    const T = this.tune;
    const L = this.layout;
    const n = this.n;
    const vc = this.raw;
    const speed = v.speed;
    const abs = speed < 0 ? -speed : speed;
    const q = v.quat;
    // yaw rate about the body up axis
    let av = body.angvel(_av);
    const ux = 2 * (q.x * q.y - q.w * q.z);
    const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
    const uz = 2 * (q.y * q.z + q.w * q.x);
    const yawRate = av.x * ux + av.y * uy + av.z * uz;
    this.yawRate = yawRate;
    // turn rate of the direction of travel (drift hold works relative to it)
    {
      const vx = v.velocity.x;
      const vz = v.velocity.z;
      if (vx * vx + vz * vz > 4) {
        const va = Math.atan2(vx, vz);
        let d = va - this._velAng;
        if (d > Math.PI) d -= 2 * Math.PI;
        else if (d < -Math.PI) d += 2 * Math.PI;
        this._velAng = va;
        this._velYawRate += (clamp(d / dt, -4, 4) - this._velYawRate) * 0.5;
      } else this._velYawRate = 0;
    }

    // ---- pedals → drive / brake ----------------------------------------------------------------
    const dead = v.wrecked || this.wrecked || v.engineHealth <= 0 || v.flooded || !v.engineOn;
    let drive = 0; // + forward, - reverse
    let brake = 0;
    const thr = c.throttle;
    const brk = c.brake > 0.02 ? c.brake : 0;
    if (thr < -0.02) drive = thr;
    else if (brk > 0) {
      if (v.autoReverse && speed < 0.6 && thr < 0.05) drive = -brk;
      else brake = brk;
      if (thr > 0.05 && brake > 0 && abs < 3) {
        // throttle + brake while (nearly) stopped: burnout / engine rev
        drive = thr;
        brake = 0;
        this.burnout = Math.min(1, this.burnout + dt * 2);
      }
    } else drive = thr > 0.02 ? thr : 0;
    if (!(thr > 0.05 && brk > 0 && abs < 3)) this.burnout = Math.max(0, this.burnout - dt * 3);
    if (drive > 0 && speed < -1) {
      brake = Math.max(brake, drive);
      drive = 0;
    } else if (drive < 0 && speed > 1.2) {
      brake = Math.max(brake, -drive);
      drive = 0;
    }
    if (dead) {
      drive = 0;
      if (v.wrecked || this.wrecked) brake = Math.max(brake, 0.35);
    }
    // being pushed by hand: brakes released for a moment so the car rolls
    const pushing = this._pushT > 0 && !v.driver;
    if (this._pushT > 0) this._pushT -= dt;
    if (pushing) brake = 0;
    const handbrake = !!c.handbrake && !v.wrecked;
    this.drive = drive;
    this.brakeIn = brake;
    this.handbrake = handbrake;
    this.braking = brake > 0.05 && abs > 0.3;
    this.reversing = drive < 0 || (speed < -0.4 && thr <= 0.02);

    // ---- gearbox / rpm -----------------------------------------------------------------------------
    this._gearbox(dt, drive, abs, speed);

    // ---- engine force ---------------------------------------------------------------------------------
    let force = 0;
    let gradePush = 0; // m/s² along the forward axis (crawl gear, see below)
    this.boosting = false;
    if (drive > 0 && this.shiftT <= 0) {
      const vv = abs > 1 ? abs : 1;
      let fb = T.mass * Math.min(T.accel, T.power / vv);
      let lim = T.vmax * 1.06;
      if (c.boost && (T.nitro || v.nitro) && this.boost > 0.02) {
        this.boosting = true;
        fb *= 1.65;
        lim *= 1.22;
        this.boost = Math.max(0, this.boost - dt / 3.5);
      }
      const tq = T.cvt ? 1 : torqueCurve(this.rpmN, T.peak) / 0.95;
      force = drive * fb * tq * (0.3 + 0.7 * (v.engineHealth / 100));
      // uphill: low gears give back most of the slope's pull
      const fy = 2 * (q.y * q.z - q.w * q.x);
      if (fy > 0.03 && this.contacts >= 2) {
        const share = T.gradeAssist * clamp01(1.4 - abs / T.vmax);
        force += drive * T.mass * T.g * fy * share;
        // crawl gear: below ~20 km/h the rest of the slope's pull is given back at the body
        // (not through the tyres, which are traction-limited), so the heaviest bus pulls away
        // from standstill on any ramp it can stand on
        const crawl = T.gradeCrawl * clamp01(1.6 - abs / T.crawlSpeed);
        if (crawl > share && this.burnout <= 0.3) gradePush = drive * T.g * Math.min(fy, 0.6) * (crawl - share) * (0.3 + 0.7 * (v.engineHealth / 100));
      }
      if (abs > lim) force = 0;
      if (this.burnout > 0.3) force *= 0.15; // held by the brake: wheels spin, car creeps
    } else if (drive < 0) {
      force = -speed > T.reverseMax ? 0 : drive * T.mass * Math.min(T.accel, 4) * 0.75;
      const fy = 2 * (q.y * q.z - q.w * q.x);
      if (fy < -0.03 && this.contacts >= 2 && force !== 0) force += drive * T.mass * T.g * -fy * T.gradeAssist;
    }
    if (!this.boosting && this.boost < 1) this.boost = Math.min(1, this.boost + dt / 14);
    this.load = clamp01(Math.abs(drive) * (this.shiftT > 0 ? 0.2 : 1));

    // ---- steering (speed sensitive, + input = right = negative Rapier angle) -------------------------
    const surfaceMu = T.mu * this.surfaceGrip;
    const aLat = surfaceMu * T.g * 1.2;
    let lim = T.steerLock;
    if (abs > 3) lim = clamp(Math.atan((this.wheelbase * aLat) / (abs * abs)), 0.03, T.steerLock);
    let target = -c.steer * lim;
    // rear-axle slip angle (+ = rear sliding towards the left)
    const latV = v.lateralSpeed;
    const rearLat = latV - this.wheelbase * 0.5 * yawRate;
    const beta = abs > 3 ? Math.atan2(rearLat, abs) : 0;
    this.slip = beta;
    const grounded = this.contacts >= 2;
    if (speed > 3 && grounded) {
      const ai = !v.driver || v.driver.type !== 'player';
      const assist = ai ? 0.9 : this.drifting ? 0.85 : T.assist * (1 - 0.45 * Math.abs(c.steer));
      target += clamp(beta * assist, -0.6, 0.6);
    }
    target = clamp(target, -T.steerLock - 0.12, T.steerLock + 0.12);
    const back = Math.abs(target) < Math.abs(this.steerAngle) || target * this.steerAngle < 0;
    this.steerAngle = approach(this.steerAngle, target, (back ? 1.6 : 1) * T.steerRate * dt);
    let pull = 0; // flat tyres pull the car to their side
    for (let i = 0; i < n; i++) if (L[i].popped && L[i].front) pull += L[i].side * 0.035;
    const steer = this.steerAngle + (abs > 2 ? pull : 0);

    // ---- surface / grip ------------------------------------------------------------------------------
    this.tick++;
    if ((this.tick & 7) === 0 || this.surfaceGrip === 0) this._sampleSurfaces();
    const hbTarget = handbrake ? T.handbrakeGrip : 1;
    this.hbGrip = approach(this.hbGrip, hbTarget, (handbrake ? 6 : 2.6) * dt);
    let powerOS = 1;
    if (T.powerOversteer > 0 && drive > 0.3 && speed > 6 && T.driveType !== 'fwd' && (!v.driver || v.driver.type === 'player')) {
      // loosens the rear while a slide builds up, gives grip back in a big slide so it stays catchable
      const ab = Math.abs(beta);
      const sliding = ab < 0.25 ? clamp01((ab - 0.04) / 0.21) : clamp01(1 - (ab - 0.25) / 0.35);
      powerOS = 1 - T.powerOversteer * (T.driveType === 'awd' ? 0.45 : 1) * drive * (0.3 + 0.7 * sliding);
    }

    // ---- per wheel ----------------------------------------------------------------------------------------
    const nDriven = this.nDriven;
    const perWheel = force / nDriven;
    // rolling down a slope: the brakes get the slope's pull on top (a bus brakes at 6 m/s², a
    // 45 % ramp pulls with 6 m/s²: it could never stop on one)
    const fwdY = 2 * (q.y * q.z - q.w * q.x);
    const slopePull = grounded && fwdY * speed < 0 ? T.g * Math.min(0.6, Math.abs(fwdY)) : 0;
    const brakeTotal = brake * (T.braking + slopePull) * T.mass * dt;
    const frontBrake = (brakeTotal * 0.6) / this.nFront;
    const rearBrake = (brakeTotal * 0.4) / this.nRear;
    const coast = drive <= 0.02 && drive >= -0.02 && brake === 0; // engine braking only off-throttle
    // hill hold at a standstill; nobody at the wheel = parking brake (also catches a slow roll)
    const hold = coast && drive === 0 && !pushing && (abs < 0.6 || (abs < 3 && !v.driver && !v.ai));
    const coastImp = ((hold ? (v.ai ? 7 : 8.5) : pushing ? 0.12 : 0.35 + 0.8 * this.rpmN * (dead ? 0 : 1)) * T.mass * dt) / n;
    const handImp = (T.braking * (this._vt > 0 ? 0.8 : 0.5) * T.mass * dt) / this.nRear;
    for (let i = 0; i < n; i++) {
      const w = L[i];
      const rearLocked = handbrake && !w.front;
      let sf = w.steerFactor;
      if (sf !== 0 && w.side !== 0 && this._ackermann) sf *= 1 + 0.12 * w.side * (steer > 0 ? 1 : -1); // Ackermann
      vc.setWheelSteering(i, steer * sf);
      const ef = w.driven && !rearLocked ? perWheel : 0;
      vc.setWheelEngineForce(i, ef);
      let b = 0;
      if (rearLocked) b = handImp;
      else if (brake > 0) b = w.front ? frontBrake : rearBrake;
      else if (coast) b = coastImp;
      if (w.popped && ef === 0) b += ((pushing ? 0.3 : 0.8) * T.mass * dt) / n;
      vc.setWheelBrake(i, b);
      let mu = T.mu * this.grips[i] * (w.front ? T.frontBias : T.rearBias);
      if (!w.front) mu *= this.hbGrip * powerOS;
      if (w.popped) mu *= 0.5;
      if (v.wrecked) mu *= 0.6;
      if (pushing) mu *= 0.35;
      vc.setWheelFrictionSlip(i, mu);
    }
    vc.updateVehicle(dt, this.rayFlags, this.rayGroups);
    // the wheel impulses changed the body's spin: everything below starts from the fresh value
    av = body.angvel(_av);
    const yawRate2 = av.x * ux + av.y * uy + av.z * uz;

    // ---- body forces: drag, downforce, anti-roll, yaw limiter, air control -------------------------------
    const lv = body.linvel(_lv);
    const hs = Math.hypot(lv.x, lv.z);
    if (hs > 0.2) {
      const dragAcc = T.drag * hs * hs + (grounded ? T.rollRes * 0.5 : 0);
      const k = (Math.min(dragAcc * dt, hs) * T.mass) / hs;
      _imp.x = -lv.x * k;
      _imp.y = 0;
      _imp.z = -lv.z * k;
      body.applyImpulse(_imp, true);
    }
    if (grounded) {
      if (T.downforce > 0 && abs > 10) {
        const df = T.downforce * abs * abs * T.mass * dt;
        _imp.x = -ux * df;
        _imp.y = -uy * df;
        _imp.z = -uz * df;
        body.applyImpulse(_imp, true);
      }
      this._antiRoll(dt, q, av);
      this._driftPush = 0;
      this._yawLimiter(dt, abs, aLat, yawRate2, handbrake, ux, uy, uz, av);
      if (this._driftPush > 0 && hs > 1) {
        // held drift: push along the direction of travel so the slide does not scrub all speed
        const k = (this._driftPush * T.mass * dt) / hs;
        _imp.x = lv.x * k;
        _imp.y = 0;
        _imp.z = lv.z * k;
        body.applyImpulse(_imp, true);
      }
    } else if (this.contacts === 0) {
      this._airControl(dt, c, av, q);
    }
    if (gradePush > 0 && this.contacts >= 2) {
      const k = gradePush * T.mass * dt;
      _imp.x = 2 * (q.x * q.z + q.w * q.y) * k;
      _imp.y = 2 * (q.y * q.z - q.w * q.x) * k;
      _imp.z = (1 - 2 * (q.x * q.x + q.y * q.y)) * k;
      body.applyImpulse(_imp, true);
    }
    if (this.boosting) {
      // a little extra shove so nitro also works when traction-limited
      const fx = 2 * (q.x * q.z + q.w * q.y);
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      _imp.x = fx * T.mass * 1.2 * dt;
      _imp.y = 0;
      _imp.z = fz * T.mass * 1.2 * dt;
      body.applyImpulse(_imp, true);
    }
    this._stimuli(dt, abs, drive, brk, thr);
  }

  /**
   * setTuning({power, vmax, braking, grip}) — multipliers over the stock tuning (Vehicle.setTuning).
   * Drag is re-balanced so the net force reaches zero at the new top speed.
   */
  setTuning(t) {
    const T = this.tune;
    if (!T || !t) return;
    if (!T.stock) T.stock = { power: T.power, accel: T.accel, vmax: T.vmax, braking: T.braking, mu: T.mu, downforce: T.downforce, gearTop: Float32Array.from(T.gearTop) };
    const S = T.stock;
    const pw = t.power > 0 ? t.power : 1;
    const top = t.vmax > 0 ? t.vmax : 1;
    T.power = S.power * pw;
    T.accel = S.accel * (1 + (pw - 1) * 0.7);
    T.vmax = S.vmax * top;
    for (let i = 0; i < S.gearTop.length; i++) T.gearTop[i] = S.gearTop[i] * top;
    T.drag = Math.max(0, (T.power / T.vmax - T.rollRes) / (T.vmax * T.vmax));
    T.downforce = S.downforce / (top * top);
    T.braking = S.braking * (t.braking > 0 ? t.braking : 1);
    T.mu = S.mu * (t.grip > 0 ? t.grip : 1);
  }

  _gearbox(dt, drive, abs, speed) {
    const T = this.tune;
    if (this.shiftT > 0) this.shiftT -= dt;
    let x;
    if (drive < 0 || (speed < -0.5 && drive <= 0)) {
      this.gear = -1;
      x = abs / (T.reverseMax * 1.15);
    } else if (T.cvt) {
      this.gear = abs < 0.3 && drive === 0 ? 0 : 1;
      x = 0.12 + 0.55 * (abs / T.vmax) + 0.33 * drive;
    } else {
      if (this.gear <= 0) this.gear = drive > 0 || abs > 0.5 ? 1 : 0;
      else if (abs < 0.25 && drive === 0) this.gear = 0;
      const g = this.gear;
      if (g >= 1) {
        const top = T.gearTop[g - 1];
        x = abs / top;
        if (this.shiftT <= 0) {
          if (x > 0.96 && g < T.gears && drive > 0.1) {
            this.gear = g + 1;
            this.shiftT = T.shiftTime;
            if (this.fx) this.fx.onShift(true);
          } else if (g > 1) {
            const lower = abs / T.gearTop[g - 2];
            if (x < 0.42 || (drive > 0.85 && lower < 0.78) || (drive === 0 && lower < 0.5)) {
              this.gear = g - 1;
              this.shiftT = T.shiftTime * 0.5;
            }
          }
        }
        x = abs / T.gearTop[this.gear - 1];
      } else x = 0;
      if (this.gear === 1 && drive > 0) x = Math.max(x, 0.18 + 0.55 * drive * (1 - Math.min(1, x))); // clutch slip
    }
    if (this.burnout > 0.2 || (drive > 0 && this.vehicle.controls.brake > 0.05 && abs < 3)) x = Math.max(x, 0.72 + 0.25 * drive);
    if (this.shiftT > 0) x *= 0.82;
    this.rpmN = damp(this.rpmN, clamp(x, 0, 1.04), this.shiftT > 0 ? 18 : 10, dt);
    this.rpmAbs = T.idleRpm + (T.redline - T.idleRpm) * clamp01(this.rpmN);
    this.rpm = clamp01(this.rpmAbs / T.redline);
  }

  _sampleSurfaces() {
    const vc = this.raw;
    const world = G.world;
    const weather = G.weather;
    const wet = weather ? clamp01(weather.wetness || 0) : 0;
    const snow = weather ? clamp01((weather.snowIntensity || 0) * 1.2) : 0;
    const T = this.tune;
    let sum = 0;
    let cnt = 0;
    let best = '';
    let bestN = 0;
    for (let i = 0; i < this.n; i++) {
      let kind = this.surfaces[i];
      const col = vc.wheelIsInContact(i) ? vc.wheelGroundObject(i) : null;
      if (col) {
        let terrain = false;
        try {
          terrain = ((col.collisionGroups() >>> 16) & GB.TERRAIN) !== 0;
        } catch (_) {
          terrain = false;
        }
        if (terrain && world && world.surfaceAt) {
          const p = vc.wheelContactPoint(i, _cp);
          kind = p ? world.surfaceAt(p.x, p.z) || 'road' : 'road';
        } else kind = 'road';
      }
      this.surfaces[i] = kind;
      let g = SURFACE_GRIP[kind];
      if (g === undefined) g = 0.9;
      if (g >= 0.95) {
        g *= 1 - (1 - WET_ROAD) * wet;
        g += (SNOW_COVER - g) * snow * 0.8;
      } else if (wet > 0.3 && (kind === 'dirt' || kind === 'grass')) g *= 1 - 0.18 * wet;
      if (T.offroad && LOOSE_SURFACE[kind]) g += (1 - g) * 0.55;
      else if (T.offroad && kind === 'grass') g += (1 - g) * 0.4;
      this.grips[i] = g;
      sum += g;
      cnt++;
      if (kind === best) bestN++;
      else if (bestN === 0) {
        best = kind;
        bestN = 1;
      } else bestN--;
    }
    this.surfaceGrip = cnt ? sum / cnt : 1;
    this.surface = best || 'road';
  }

  _antiRoll(dt, q, av) {
    const P = this.pairs;
    if (P.length === 0) return;
    const T = this.tune;
    const vc = this.raw;
    // roll relative to the ground from suspension lengths
    let roll = 0;
    let np = 0;
    for (let k = 0; k < P.length; k += 3) {
      const a = P[k];
      const b = P[k + 1];
      if (!vc.wheelIsInContact(a) || !vc.wheelIsInContact(b)) continue;
      const la = vc.wheelSuspensionLength(a);
      const lb = vc.wheelSuspensionLength(b);
      if (la === null || lb === null) continue;
      const L = this.layout;
      // + = left side compressed more → body rolled towards the left
      roll += ((lb - la) * (L[a].side > 0 ? 1 : -1)) / P[k + 2];
      np++;
    }
    if (np === 0) return;
    roll /= np;
    // forward axis
    const fx = 2 * (q.x * q.z + q.w * q.y);
    const fy = 2 * (q.y * q.z - q.w * q.x);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const rollRate = av.x * fx + av.y * fy + av.z * fz;
    // rolling towards the left = negative rotation about +Z (forward) in a right-handed frame
    const d = (roll * T.antiRoll * 10 - rollRate * T.antiRoll * 0.12) * dt;
    av.x += fx * d;
    av.y += fy * d;
    av.z += fz * d;
    this.body.setAngvel(av, true);
  }

  _yawLimiter(dt, abs, aLat, yawRate, handbrake, ux, uy, uz, av) {
    if (abs < 4) {
      this.drifting = false;
      return;
    }
    const T = this.tune;
    const v = this.vehicle;
    const player = v.driver && v.driver.type === 'player';
    const two = this._vt > 0;
    const beta = this.slip;
    const ab = beta < 0 ? -beta : beta;
    const c = v.controls;
    let dw = 0;
    // ---- player drift hold: once the tail is out (handbrake / power), the slide angle follows
    // the steering instead of snapping back or spinning out: steer into the turn = wider angle,
    // centred = held angle, countersteer or lift off = straighten out. Works on the yaw rate
    // relative to the turn rate of the direction of travel, so the tyres cannot fight it.
    if (player && !two && T.driftAllowance >= 0.3) {
      const thr = c.throttle > 0 ? c.throttle : 0;
      const into = clamp(c.steer * Math.sign(beta), -1, 1); // + = steering into the turn
      if (!this.drifting) {
        if (ab > 0.16 && abs > 8 && (handbrake || thr > 0.5) && beta * yawRate < 0.05) {
          this.drifting = true;
          this.driftT = 0;
          this._driftOff = 0;
        }
      } else {
        this._driftOff = (thr < 0.2 && !handbrake) || into < -0.55 ? this._driftOff + dt : 0;
        if (ab < 0.06 || abs < 5 || this._driftOff > 0.3 || this.contacts < 2) this.drifting = false;
      }
      if (this.drifting) {
        this.driftT += dt;
        const amt = 0.55 + 0.45 * T.driftAllowance;
        let bt = (0.22 + 0.14 * thr + 0.22 * into) * amt;
        if (handbrake) bt += 0.08;
        if (this._driftOff > 0) bt *= 0.4;
        bt = clamp(bt, 0.04, 0.7);
        const wt = this._velYawRate + 3.5 * (beta - Math.sign(beta) * bt);
        dw = clamp((wt - yawRate) * Math.min(1, 9 * dt), -0.3, 0.3);
        // a held drift keeps most of its speed (arcade)
        if (thr > 0.2) this._driftPush = thr * Math.min(T.accel, 6) * 0.55 * Math.min(1, ab * 3);
        av.x += ux * dw;
        av.y += uy * dw;
        av.z += uz * dw;
        this.body.setAngvel(av, true);
        return;
      }
    } else this.drifting = false;
    let allow = player ? T.driftAllowance : 0.2;
    if (handbrake) allow += two ? 0.2 : 0.6;
    const rMax = (aLat / abs) * (1 + allow) + 0.15;
    const a = Math.abs(yawRate);
    if (a > rMax) dw = -(a - rMax) * Math.sign(yawRate) * Math.min(1, (player ? 5 : 9) * dt);
    // slip-angle limiter: a slide settles at a held angle instead of spinning out
    // (beta > 0 = rear sliding left = yawing right; pushing the yaw rate up reduces it)
    let bMax = two ? 0.28 : player ? 0.42 + 0.3 * T.driftAllowance : 0.22;
    if (handbrake && !two) bMax += 0.12;
    const soft = bMax * 0.7;
    if (ab > soft && beta * yawRate < 0) {
      const ex = ab - soft;
      dw += Math.sign(beta) * Math.min(ex * (ab > bMax ? 14 : 5), 3) * dt * (1 + Math.min(1, abs / 25));
    }
    if (dw === 0) return;
    av.x += ux * dw;
    av.y += uy * dw;
    av.z += uz * dw;
    this.body.setAngvel(av, true);
  }

  _airControl(dt, c, av, q) {
    const T = this.tune;
    const k = T.airControl * dt;
    if (k <= 0) return;
    // body axes
    const lx = 1 - 2 * (q.y * q.y + q.z * q.z);
    const ly = 2 * (q.x * q.y + q.w * q.z);
    const lz = 2 * (q.x * q.z - q.w * q.y);
    const fx = 2 * (q.x * q.z + q.w * q.y);
    const fy = 2 * (q.y * q.z - q.w * q.x);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    // steer → yaw (about world up), pitch input → pitch, gentle self-levelling of roll
    av.y += -c.steer * k * 0.9;
    const pitchIn = c.pitch || 0;
    const pr = pitchIn * k; // + = nose up = rotation about -left
    av.x -= lx * pr;
    av.y -= ly * pr;
    av.z -= lz * pr;
    // roll levelling: left axis y component → roll error
    const rollErr = ly; // > 0 = left side up
    const rr = -rollErr * k * 1.2;
    av.x += fx * rr;
    av.y += fy * rr;
    av.z += fz * rr;
    this.body.setAngvel(av, true);
  }

  _stimuli(dt, abs, drive, brk, thr) {
    const v = this.vehicle;
    if (!v.driver) return;
    this._revT -= dt;
    if (this._revT <= 0 && thr > 0.8 && abs < 2 && (brk > 0 || this.burnout > 0.2)) {
      this._revT = 1.2;
      emitStimulus('engineRev', v.pos, 30, 0.5, v.driver);
    }
    this._speedT -= dt;
    if (this._speedT <= 0 && abs > 33 && v.driver.type === 'player') {
      this._speedT = 2;
      emitStimulus('speeding', v.pos, 40, clamp01((abs - 30) / 40), v.driver);
    }
  }

  // ---- after the step ---------------------------------------------------------------------------

  postPhysics(dt) {
    const v = this.vehicle;
    const vc = this.raw;
    let contacts = 0;
    for (let i = 0; i < this.n; i++) {
      const ic = vc.wheelIsInContact(i);
      this.inContact[i] = ic ? 1 : 0;
      if (ic) contacts++;
    }
    this.contacts = contacts;
    v.grounded = contacts > 0;
    const air = contacts === 0;
    if (air) {
      this.airTime += dt;
      if (this.airTime > 0.15) this.airborne = true;
    } else {
      if (this.airborne) {
        this.lastAirTime = this.airTime;
        if (this.fx) this.fx.onLand(this.airTime);
        if (this.airTime > 1.6 && v.driver && v.driver.type === 'player') emitStimulus('stunt', v.pos, 50, clamp01(this.airTime / 4), v.driver);
      }
      this.airTime = 0;
      this.airborne = false;
    }
    // let an abandoned, resting vehicle fall asleep
    const c = v.controls;
    const idle = !v.driver && c.throttle === 0 && !(c.brake > 0) && c.steer === 0;
    if (idle && Math.abs(v.speed) < 0.08 && contacts === this.n && v.velocity.lengthSq() < 0.01 && v._flipping <= 0) {
      this.idleT += dt;
      if (this.idleT > 1.5 && !this.body.isSleeping()) this.body.sleep();
    } else this.idleT = 0;
  }

  // ---- per frame ------------------------------------------------------------------------------------

  update(dt) {
    const v = this.vehicle;
    const mw = v.model.wheels;
    const L = this.layout;
    const vc = this.raw;
    const rail = v.mode !== 'physics';
    const sleeping = !rail && this.body.isSleeping();
    const k = 1 - Math.exp(-20 * dt);
    let railSteer = 0;
    if (rail) {
      const sp = Math.abs(v.speed);
      railSteer = sp > 1 ? clamp(Math.atan((this.wheelbase * v._railYawRate) / sp), -0.6, 0.6) : 0;
      this.rpmN = damp(this.rpmN, v.engineOn ? 0.15 + Math.min(0.6, sp / this.tune.vmax) : 0, 4, dt);
      this.rpm = this.rpmN;
    }
    for (let i = 0; i < this.n; i++) {
      const w = L[i];
      if (w.visual < 0) continue;
      const mwheel = mw[w.visual];
      if (!mwheel) continue;
      if (rail) {
        w.len += (w.rest - this.tune.sag - w.len) * k;
        mwheel.spin.rotation.x += (v.speed / w.radius) * dt;
      } else if (!sleeping) {
        const len = vc.wheelIsInContact(i) ? vc.wheelSuspensionLength(i) : w.rest;
        if (len !== null && len === len) w.len += (len - w.len) * k;
        const rot = vc.wheelRotation(i);
        if (rot !== null && rot === rot) {
          let extra = 0;
          if (w.driven && (this.burnout > 0.2 || (this.airborne && this.drive > 0.5))) {
            w.extraSpin = (w.extraSpin || 0) + dt * 38 * Math.max(this.burnout, this.airborne ? this.drive : 0);
            extra = w.extraSpin;
          } else if (w.extraSpin) w.extraSpin = 0;
          if (this.handbrake && !w.front && !v.wrecked) w.lockRot = w.lockRot !== undefined ? w.lockRot : rot;
          else w.lockRot = undefined;
          mwheel.spin.rotation.x = ((w.lockRot !== undefined ? w.lockRot : rot) + extra) % 6.283185307179586;
        }
      }
      mwheel.pivot.position.y = w.connY - w.len;
      const sa = rail ? railSteer * w.steerFactor : this.raw.wheelSteering(i);
      mwheel.pivot.rotation.y = sa === null || sa !== sa ? 0 : sa;
    }
    if (this.fx && v._nearCam) this.fx.update(dt);
    else if (this.fx) this.fx.idle();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.fx) this.fx.dispose();
    try {
      this.world.removeVehicleController(this.raw);
    } catch (_) {
      /* world already gone */
    }
  }
}

export const vehicleCar = registerSystem({
  name: 'vehicleCar',
  order: 62.1,

  CarController,
  buildLayout,

  /** create(vehicle, opts) → initialised CarController (legacy factory form). */
  create(vehicle, opts) {
    const c = new CarController(vehicle, opts);
    c.init(vehicle, opts);
    return c;
  },

  init() {
    G.vehicles.registerClass('car', CarController);
  },
});

export default vehicleCar;
