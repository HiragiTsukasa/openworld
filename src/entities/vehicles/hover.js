// MUGEN CITY — hover car 「未来」 (class controller 'hover_car', module vspecial). Registered by
// tank.js (system vehicleTank).
//
// Four anti-gravity pads hold the car ~0.8 m over whatever is below — ground, roads, decks AND
// water (sea / lakes with waves): per-pad spring + damper along world up, so the body pitches /
// rolls over terrain and the car floats off ledges and lands on its pads. Drives like a car
// (input context 'car'): thrust toward a target speed, low lateral grip (it slides), yaw-rate
// steering, handbrake = strafe (sideways thrust, nose held), boost (sprint / special2 / nitro,
// 3.5 s charge), jump on special1 (AI: controls.lift > 0.5). Banking / pitching visuals through
// vehicle.visual, glowing pad particles (spray over water, dust / sparkle over land), cyan
// thruster flames on boost. Engine off: rests on its belly; over water the pads idle-float it.

import * as THREE from 'three';
import { G } from '../../core/game.js';
import {
  GRAV, GB, BodyFrame, clamp, clamp01, approach, rateImpulse, impulse, impulseAt, inertiaOf, makeHud, compass,
  isPlayerDriver, ButtonLabel, btn, camDist2, waterLevelAt, burst, play, live,
} from './vs_common.js';
import { FxSet } from './vs_fx.js';
import { noWeapons } from './vs_armed.js';

const _o = new THREE.Vector3();
const _p = new THREE.Vector3();
const _pv = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);
const _up = new THREE.Vector3(0, 1, 0);
const _rayOpts = { groups: GB.TERRAIN | GB.STATIC | GB.VEHICLE, excludeBody: null };
const _eo = { dir: null, count: 8, scale: 1, velocity: null, color: 0x2de2e6 };
const CYAN = 0x2de2e6;

export class HoverController {
  constructor(vehicle) {
    this.v = vehicle;
    this.__inited = false;
  }

  init(vehicle) {
    if (this.__inited) return;
    this.__inited = true;
    const v = vehicle || this.v;
    this.v = v;
    const def = v.def;
    const d = def.dims;
    this.f = new BodyFrame();
    this.f.read(v.body);
    this.I = inertiaOf(v.body, def.mass);
    this.mass = def.mass;
    this.vmax = Math.max(20, def.maxSpeed || 70);
    this.accel = def.accel || 7.5;
    this.h0 = 0.8; // pad height over the surface
    this.padY = 0.2;
    const px = d.width * 0.34;
    const pz = d.length * 0.32;
    this.pads = [];
    for (const z of [pz, -pz]) for (const x of [px, -px]) this.pads.push({ x, z, h: 9, inRange: false, overWater: false, sy: 0, N: 0 });
    const kPad = (this.mass * GRAV) / 4 / 0.2;
    this.k = kPad;
    this.c = 2 * 0.8 * Math.sqrt((kPad * this.mass) / 4);
    try {
      v.body.enableCcd(true);
    } catch (_) {
      /* old rapier */
    }
    if (v.body.setLinearDamping) v.body.setLinearDamping(0);
    if (v.body.setAngularDamping) v.body.setAngularDamping(1.2);
    // drive like a car (joystick steers, throttle / brake pedals)
    v.inputContext = 'car';
    this.handlesWater = true;
    // state / telemetry
    this.rpm = 0;
    this.rpmAbs = 0;
    this.load = 0;
    this.gear = 1;
    this.airborne = false;
    this.braking = false;
    this.reversing = false;
    this.boost = 1;
    this.boosting = false;
    this.hovering = false;
    this.overWater = false;
    this.agl = 0;
    this.u = 0;
    this.strafe = false;
    this.jumpReq = false;
    this.jumpCd = 0;
    this.jumps = 0;
    this.airT = 0;
    this.bank = 0;
    this.pitchVis = 0;
    this.prevU = 0;
    this.t = Math.random() * 10;
    this.fx = new FxSet();
    this.label = new ButtonLabel('special1');
    this.hud = makeHud();
    this.hud.gear = 0;
    v.hud = this.hud;
    v.cameraHints = { dist: d.length * 0.85 + 3.6, height: 1.6, pitch: 0.18, lag: 4.5, fov: 66 };
    noWeapons(v);
    live.add(this);
  }

  setControls() {}

  fixedUpdate(dt) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    const c = v.controls;
    const running = v.engineOn && !v.wrecked && v.engineHealth > 0;
    if (this.jumpCd > 0) this.jumpCd -= dt;
    if (body.isSleeping()) {
      if (!running) {
        this.rpm = 0;
        return;
      }
      body.wakeUp();
    }
    const f = this.f.read(body);
    const m = this.mass;
    // ---- pads -------------------------------------------------------------------------------------
    const ph = G.physics;
    _rayOpts.excludeBody = body;
    let inRange = 0;
    let water = 0;
    let aglSum = 0;
    const reach = this.h0 + 1.8;
    for (let i = 0; i < 4; i++) {
      const pad = this.pads[i];
      f.point(pad.x, this.padY + 0.25, pad.z, _o);
      let surf = -Infinity;
      const hit = ph && ph.raycast ? ph.raycast(_o, _down, reach + 0.25, _rayOpts) : null;
      if (hit) surf = hit.point.y;
      const wl = waterLevelAt(_o.x, _o.z);
      pad.overWater = wl > surf;
      if (wl > surf) surf = wl;
      const h = _o.y - 0.25 - surf;
      pad.h = h;
      aglSum += Math.min(h, reach);
      pad.inRange = h < reach;
      pad.N = 0;
      if (!pad.inRange) continue;
      inRange++;
      if (pad.overWater) water++;
      const target = running ? this.h0 : pad.overWater ? 0.22 : -1;
      if (target < 0) continue;
      _p.set(_o.x, _o.y - 0.25, _o.z);
      f.pointVel(_p, _pv);
      let N = (m * GRAV) / 4 + this.k * (target - h) - this.c * _pv.y;
      if (h > target + 1.0) N *= clamp01(1 - (h - target - 1.0) / 0.8);
      N = clamp(N, 0, m * GRAV * 1.6);
      pad.N = N;
      impulseAt(body, 0, N * dt, 0, _p);
    }
    _rayOpts.excludeBody = null;
    this.agl = aglSum / 4;
    this.hovering = running && inRange >= 2;
    this.overWater = water >= 2;
    this.airborne = inRange === 0;
    this.airT = this.airborne ? this.airT + dt : 0;
    v.grounded = inRange > 0;
    // ---- drive --------------------------------------------------------------------------------------
    const yaw = f.heading;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const lx = fz;
    const lz = -fx;
    const vx = f.vel.x;
    const vz = f.vel.z;
    const u = vx * fx + vz * fz;
    const vl = vx * lx + vz * lz;
    this.u = u;
    const thr = running ? clamp(c.throttle || 0, -1, 1) : 0;
    const brk = running ? clamp01(c.brake || 0) : 0;
    const steer = running ? clamp(c.steer || 0, -1, 1) : 0;
    const wantBoost = running && (c.boost > 0.5) && thr > 0.1;
    if (wantBoost && this.boost > 0.02) {
      if (!this.boosting) play('whoosh', v.pos, 0.9, 0.7);
      this.boosting = true;
      this.boost = Math.max(0, this.boost - dt / 3.5);
    } else {
      this.boosting = false;
      this.boost = Math.min(1, this.boost + dt / 12);
    }
    this.strafe = running && !!c.handbrake;
    const ctl = this.airborne ? 0.22 : 1;
    let F = 0;
    let braking = false;
    if (running) {
      const vmax = this.vmax * (this.boosting ? 1.22 : 1);
      if (thr > 0.02) {
        const aMax = this.accel * (this.boosting ? 1.9 : 1) * (1 - 0.55 * clamp01(u / vmax));
        F = m * clamp((thr * vmax - u) * 1.4, -12, aMax);
      } else if (thr < -0.02 || brk > 0.02) {
        const b = Math.max(brk, -thr);
        if (u > 2) {
          F = -m * 16 * b;
          braking = true;
        } else F = m * clamp((-b * 16 - u) * 1.5, -8, 8);
      } else F = -m * u * 0.22;
    } else F = this.hovering || this.overWater ? -m * u * 0.4 : 0;
    this.braking = braking;
    this.reversing = u < -0.5 && (thr < -0.02 || brk > 0.02);
    // lateral: slidey grip, or a strafe command
    let Fl;
    if (this.strafe) Fl = m * clamp((-steer * 14 - vl) * 3, -16, 16);
    else Fl = -m * vl * (running ? 2.4 : 1.2);
    impulse(body, (fx * F + lx * Fl) * ctl * dt, 0, (fz * F + lz * Fl) * ctl * dt);
    // yaw rate
    if (running) {
      const rate = (1.9 - 0.95 * clamp01(Math.abs(u) / this.vmax)) * (this.reversing ? -1 : 1);
      const wyT = this.strafe ? 0 : -steer * rate;
      rateImpulse(body, f, this.I, 0, (wyT - f.wy) * 0.3 * (this.airborne ? 0.4 : 1), 0);
      // keep it flat-ish: pitch / roll damping (the pads align it to the surface)
      const lev = this.airborne ? 0.12 : 0.06;
      rateImpulse(body, f, this.I, (-f.wx - f.pitch * -2) * lev, 0, (-f.wz - f.bank * 2) * lev);
    }
    // ---- jump -------------------------------------------------------------------------------------
    if (running && (c.lift || 0) > 0.5 && !isPlayerDriver(v)) this.jumpReq = true;
    if (this.jumpReq) {
      this.jumpReq = false;
      if (running && inRange >= 2 && this.jumpCd <= 0) {
        this.jumpCd = 1.1;
        this.jumps++;
        impulse(body, 0, m * 10.5, 0);
        play('whoosh', v.pos, 1, 0.55);
        if (camDist2(v.pos) < 140 * 140) {
          for (let i = 0; i < 4; i++) {
            const pad = this.pads[i];
            f.point(pad.x, 0, pad.z, _p);
            _eo.dir = _down;
            _eo.count = 8;
            _eo.scale = 1.1;
            _eo.color = CYAN;
            burst(pad.overWater ? 'splash' : 'electric', _p, _eo);
          }
        }
      }
    }
    // ---- telemetry --------------------------------------------------------------------------------
    const sp = Math.abs(u) / this.vmax;
    const tgt = running ? clamp01(0.3 + 0.55 * sp + 0.25 * Math.abs(thr) + (this.boosting ? 0.2 : 0)) : 0;
    this.rpm = approach(this.rpm, tgt, dt * 2);
    this.rpmAbs = this.rpm * 9000;
    this.load = running ? clamp01(Math.abs(thr) + (this.boosting ? 0.5 : 0)) : 0;
    this.gear = 1;
  }

  postPhysics() {}

  update(dt) {
    const v = this.v;
    const f = this.f;
    this.t += dt;
    const player = isPlayerDriver(v);
    if (player && !v.wrecked) {
      const b = btn('special1');
      if (b && b.pressed) this.jumpReq = true;
      this.label.update(v, 'ジャンプ', 'chevron_up');
    } else this.label.update(v, '', '');
    // banking / pitch visuals
    const sp = Math.abs(this.u);
    const steer = v.engineOn ? clamp(v.controls.steer || 0, -1, 1) : 0;
    const bankT = v.wrecked ? 0 : this.strafe ? steer * 0.16 : clamp(steer * clamp01(sp / 22) * 0.34, -0.34, 0.34);
    this.bank += (bankT - this.bank) * Math.min(1, dt * 4);
    const acc = dt > 0 ? (this.u - this.prevU) / dt : 0;
    this.prevU = this.u;
    const pT = clamp(-acc * 0.006, -0.06, 0.08);
    this.pitchVis += (pT - this.pitchVis) * Math.min(1, dt * 3);
    const vis = v.visual;
    if (vis) {
      vis.roll = this.bank;
      vis.pitch = this.pitchVis;
      vis.pivotZ = 0;
      vis.lift = this.hovering ? Math.sin(this.t * 2.3) * 0.03 : 0;
    }
    // pad particles + thrusters
    const near = camDist2(v.pos) < 120 * 120 && !v.wrecked && this.hovering;
    for (let i = 0; i < 4; i += 3) {
      // two emitters: front-left + rear-right pad pair centres
      const key = i ? 'padR' : 'padF';
      if (!near) {
        this.fx.idle(key + 'w');
        this.fx.idle(key + 'g');
        continue;
      }
      const pad = this.pads[i];
      const water = pad.overWater;
      const h = this.fx.ensure(key + (water ? 'w' : 'g'), water ? 'spray' : 'dust', water ? 2 : 0.9, 120);
      this.fx.idle(key + (water ? 'g' : 'w'));
      if (h) {
        f.point(0, -Math.min(pad.h, 1.2) + (water ? 0.35 : 0.1), pad.z, h.pos);
        h.rate = water ? 18 + sp * 1.2 : clamp01(sp / 10) * 10 + 2;
      }
    }
    // rooster-tail wake off the rear over water
    const wakeOn = near && this.pads[2].overWater && sp > 3;
    if (!wakeOn) {
      this.fx.idle('wake');
      this.fx.idle('wakeMist');
    } else {
      const L = v.def.dims.length;
      const y = -Math.min(this.pads[2].h, 1.2) + 0.4;
      const k = Math.min(1, sp / 30);
      const h = this.fx.ensure('wake', 'water_jet', 1.1, 140);
      if (h) {
        f.point(0, y, -L * 0.45, h.pos);
        if (h.dir) h.dir.copy(f.az).multiplyScalar(-0.75).add(_up).normalize();
        if (h.velocity) h.velocity.copy(f.vel).multiplyScalar(0.5);
        if ('scale' in h) h.scale = 0.9 + 0.7 * k;
        h.rate = 30 + 90 * k;
      }
      const m = this.fx.ensure('wakeMist', 'spray', 2.4, 140);
      if (m) {
        f.point(0, y, -L * 0.55, m.pos);
        if (m.dir) m.dir.copy(f.az).multiplyScalar(-0.4).add(_up).normalize();
        if (m.velocity) m.velocity.copy(f.vel).multiplyScalar(0.3);
        if ('scale' in m) m.scale = 1.6 + 1.6 * k;
        m.rate = 10 + 40 * k;
      }
    }
    const thr = near ? (this.boosting ? 1 : clamp01(v.controls.throttle || 0) * 0.4) : 0;
    const th = v.model.thrusters;
    for (let i = 0; i < 2; i++) {
      const key = 'thr' + i;
      if (!th || !th[i] || thr <= 0.05) {
        this.fx.idle(key + 'b');
        this.fx.idle(key + 'e');
        continue;
      }
      const t = th[i];
      const b = this.boosting;
      this.fx.idle(key + (b ? 'e' : 'b'));
      const h = this.fx.ensure(key + (b ? 'b' : 'e'), b ? 'flame_jet' : 'electric', b ? 0.55 : 0.4, 90, CYAN);
      if (h) {
        if (t.isVector3) f.point(t.x, t.y, t.z - 0.1, h.pos);
        else f.point(t[0], t[1], t[2] - 0.1, h.pos);
        if (h.dir) h.dir.copy(f.az).negate();
        if (h.velocity) h.velocity.copy(f.vel);
        h.rate = this.boosting ? 60 : 10 * thr;
      }
    }
    // a faint sparkle under the pads while hovering
    if (near && Math.random() < dt * 6) {
      const pad = this.pads[(Math.random() * 4) | 0];
      f.point(pad.x, 0.1, pad.z, _p);
      _eo.dir = _down;
      _eo.count = 2;
      _eo.scale = 0.5;
      _eo.color = CYAN;
      burst('electric', _p, _eo);
    }
    // hud
    const hd = this.hud;
    hd.altitude = v.pos.y;
    hd.agl = this.agl;
    hd.airspeed = sp;
    hd.vspeed = f.vel.y;
    hd.heading = compass(v.yaw);
    hd.throttle = clamp01(v.controls.throttle || 0);
    hd.boost = this.boost;
  }

  onMode(mode) {
    if (mode !== 'physics') this.fx.stopAll();
  }

  onExit() {
    this.label.clear();
  }

  onWreck() {
    this.fx.stopAll();
    if (this.v.visual) {
      this.v.visual.roll = 0;
      this.v.visual.pitch = 0;
      this.v.visual.lift = 0;
    }
  }

  dispose() {
    this.fx.stopAll();
    this.label.clear();
    live.delete(this);
  }
}

export default HoverController;
