// MUGEN CITY — helicopters and hover craft (class controller 'heli', module vspecial):
// helicopter, police_heli, news_heli, and the 'special' class craft with
// `flags.controller = 'heli'` (hover_car, ufo).
//
// Arcade-sim flight on a free Rapier body (gravity on, real attitude):
// * rotor: spins up / down with the engine (≈ 4 s), thrust along the body up axis ∝ rpm²,
//   ground effect (< 1 rotor diameter) and translational lift add efficiency
// * collective (`lift`): climb / descend rate command; released → altitude hold; soft-landing
//   assist near the ground; on the skids with the collective down the craft sits (slopes, roofs,
//   moving trucks: real contacts + friction)
// * cyclic (left stick: `pitch` / `roll`): a velocity command → tilt (auto-level, strong
//   stabilisation); hands-off → hover hold (position hold); at speed `roll` banks into a
//   coordinated turn, the nose weathervanes into the airflow; `yaw` turns the nose
// * engine failure → autorotation (descent spins the rotor, collective spends it: flare to
//   land), rotor strikes (rotor disc vs. walls / ground) damage and finally break the rotor,
//   hard landings hurt
// * police / news: searchlight aimed by the camera look (player) or `searchTarget` (AI)
// * cargo magnet (special1, player) / tractor beam (ufo): rope joint to a vehicle / prop below
// * vehicle.autopilot: hoverAt / flyTo / orbit / follow / land (vs_air.js)
// * AI: vehicle.setControls({pitch, roll, yaw, lift, throttle}) like the player's stick
//
// vehicle.hud / controller.hud: altitude, agl, airspeed, vspeed, heading, throttle (collective),
// gear, rotorRpm (%). Camera hint: vehicle.cameraHints.

import * as THREE from 'three';
import { G, registerSystem } from '../../core/game.js';
import {
  GRAV, GB, BodyFrame, clamp, clamp01, approach, wrapPi, rateImpulse, impulse, inertiaOf, makeHud, compass,
  isPlayerDriver, cameraForward, ButtonLabel, btn, camDist2, waterLevelAt, burst, play, stimulus, live, edgeHeading,
} from './vs_common.js';
import { FxSet, RotorWash, waterEntry } from './vs_fx.js';
import { Autopilot, Searchlight, Magnet } from './vs_air.js';
import { HeliArms, wantsArmed, noWeapons } from './vs_armed.js';

/** handling per craft style */
const STYLES = {
  heli: { tilt: 0.42, bank: 0.5, climb: 10, descent: 8, yaw: 1.25, side: 15, spool: 4.2, tf: 2.1, rotor: true },
  hover: { tilt: 0.2, bank: 0.24, climb: 12, descent: 10, yaw: 1.6, side: 18, spool: 1.0, tf: 2.4, rotor: false },
  ufo: { tilt: 0.12, bank: 0.14, climb: 18, descent: 14, yaw: 2.2, side: 30, spool: 0.8, tf: 3.0, rotor: false },
};

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);
const _rayO = new THREE.Vector3();
const _rayD = new THREE.Vector3();
const _eo = { dir: null, count: 10, scale: 1 };

export class HeliController {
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
    const parts = v.model.parts || {};
    this.style = def.flags.controller === 'heli' ? (def.body === 'ufo' ? 'ufo' : 'hover') : 'heli';
    this.S = STYLES[this.style];
    this.f = new BodyFrame();
    this.I = inertiaOf(v.body, def.mass);
    this.vmax = Math.max(15, def.maxSpeed || 50);
    this.cdH = (GRAV * Math.tan(this.S.tilt)) / (this.vmax * this.vmax);
    this.cdV = this.S.rotor ? GRAV / (15 * 15) : 0.01;
    let com = null;
    try {
      com = v.body.localCom();
    } catch (_) {
      com = null;
    }
    this.comY = com && Number.isFinite(com.y) ? com.y : d.height * 0.4;
    // rotor hub (model space) and radius
    this.hub = new THREE.Vector3(0, d.height * 0.92, 0);
    if (parts.rotor && parts.rotor.position) this.hub.copy(parts.rotor.position);
    this.R = this.S.rotor ? d.length * 0.46 : Math.max(d.length, d.width) * 0.5;
    if (v.body.setLinearDamping) v.body.setLinearDamping(0);
    // state
    this.rpm = 0; // 0..1 rotor speed (telemetry: engine audio)
    this.rpmAbs = 0;
    this.load = 0;
    this.gear = 1;
    this.airborne = false;
    this.braking = false;
    this.reversing = false;
    this.boost = 0;
    this.boosting = false;
    this.thrust = 0; // N
    this.collective = 0; // 0..1 share of the available thrust
    this.agl = 0;
    this.groundN = 1;
    this.landed = true;
    this.rotorHealth = 100;
    this.rotorBroken = false;
    this.autorotating = false;
    this.altHold = false;
    this.altY = 0;
    this.posHold = false;
    this.holdPos = new THREE.Vector3();
    this.prevVy = 0;
    this.rayK = 0;
    this.strikeT = -10;
    this.rotorAngle = 0;
    this.tailAngle = 0;
    this.noHold = false;
    this.airSpawn = false; // spawned in flight: the engine keeps running until it lands / is flown
    this.searchOn = null; // null = automatic (night), true / false = forced
    this.searchTarget = null;
    this.ownsSpecial1 = this.style !== 'hover';
    this.autopilot = new Autopilot(v, 'heli');
    v.autopilot = this.autopilot;
    this.hud = makeHud();
    this.hud.gear = 1;
    v.hud = this.hud;
    v.cameraHints = this.style === 'heli'
      ? { dist: d.length * 0.95 + 4, height: 3.4, pitch: 0.22, lag: 1.8, fov: 62 }
      : { dist: Math.max(d.length, d.width) * 1.1 + 4, height: 2.6, pitch: 0.2, lag: 1.6 };
    this.fx = new FxSet();
    this.wash = new RotorWash('wash');
    const hasLamp = !!parts.searchlight || !!def.flags.searchlight || !!def.flags.news;
    this.search = hasLamp ? new Searchlight(v, new THREE.Vector3(-0.58, 0.6, Math.min(1.92, d.length * 0.19))) : null;
    // attack-helicopter mode (def.flags.armed / spawn opts.armed; police / news stay unarmed)
    this.armed = this.style === 'heli' && wantsArmed(v, opts);
    this.arms = null;
    this.magnet = this.style === 'hover' || this.armed ? null : new Magnet(v, new THREE.Vector3(0, this.style === 'ufo' ? 0.4 : 0.25, 0), { beam: this.style === 'ufo', reach: this.style === 'ufo' ? 22 : 16 });
    this.label = new ButtonLabel('special1');
    if (this.armed) this.arms = new HeliArms(this, v);
    else noWeapons(v);
    live.add(this);
  }

  setControls() {}

  /** rotor / thrust available fraction */
  _probe(f) {
    // ground (or water) below the skids: one ray a tick from the centre of mass
    _rayO.copy(f.com);
    let dist = 80;
    let ny = 1;
    const ph = G.physics;
    if (ph && ph.raycast) {
      const h = ph.raycast(_rayO, _down, 80, { excludeBody: this.v.body, groups: GB.TERRAIN | GB.STATIC | GB.VEHICLE | GB.PROP });
      if (h) {
        dist = h.distance;
        ny = h.normal.y;
      }
    }
    const wl = waterLevelAt(_rayO.x, _rayO.z);
    if (wl > -1e6 && _rayO.y - wl < dist) {
      dist = Math.max(0, _rayO.y - wl);
      ny = 1;
    }
    this.agl = Math.max(0, dist - this.comY);
    this.groundN = ny;
  }

  /** rotor disc vs. the world: one ray a tick sweeping around the disc */
  _rotorStrike(f) {
    if (!this.S.rotor || this.rotorBroken || this.rpm < 0.25) return;
    const ph = G.physics;
    if (!ph || !ph.raycast) return;
    this.rayK = (this.rayK + 1) % 8;
    const a = this.rayK * 0.785398 + 0.39;
    f.point(this.hub.x, this.hub.y, this.hub.z, _rayO);
    _rayD.copy(f.ax).multiplyScalar(Math.cos(a)).addScaledVector(f.az, Math.sin(a));
    const h = ph.raycast(_rayO, _rayD, this.R, { excludeBody: this.v.body, groups: GB.TERRAIN | GB.STATIC | GB.VEHICLE });
    if (!h) return;
    const now = G.time.game;
    if (now - this.strikeT < 0.18) return;
    this.strikeT = now;
    const v = this.v;
    this.rotorHealth -= 18 + 30 * this.rpm;
    _eo.dir = h.normal;
    _eo.count = 14;
    _eo.scale = 1.2;
    burst('spark', h.point, _eo);
    burst('debris', h.point, _eo);
    play('hit_metal', h.point, 1, 0.8);
    stimulus('crash', h.point, 40, 0.7, v);
    if (v.takeDamage) v.takeDamage(25 + 40 * this.rpm, { type: 'crash', point: h.point, source: null });
    // the strike kicks the airframe
    const s = Math.sign(Math.sin(a)) || 1;
    rateImpulse(v.body, f, this.I, -0.8 * s, 1.6 * this.rpm, 1.4 * Math.cos(a));
    if (this.rotorHealth <= 0) this._breakRotor();
  }

  _breakRotor() {
    if (this.rotorBroken) return;
    this.rotorBroken = true;
    this.rotorHealth = 0;
    const v = this.v;
    const parts = v.model.parts || {};
    if (parts.rotorBlades) {
      parts.rotorBlades.scale.setScalar(0.0001);
      parts.rotorBlades.userData.wreckHide = true;
    }
    v.engineHealth = Math.min(v.engineHealth, 15);
    _eo.dir = null;
    _eo.count = 24;
    _eo.scale = 1.6;
    f_point(this, _w);
    burst('debris', _w, _eo);
    play('crash_big', _w, 1);
    G.events.emit('vehicle:rotorBroken', { vehicle: v });
  }

  fixedUpdate(dt) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    const S = this.S;
    const c = v.controls;
    const ap = this.autopilot;
    const running = v.engineOn && !v.wrecked && v.engineHealth > 0 && !v.flooded && !this.rotorBroken;
    if (this.magnet) this.magnet.fixedUpdate(dt);
    if (body.isSleeping()) {
      if (!running && this.rpm < 0.02 && !ap.active) {
        this.rpm = 0;
        return;
      }
      body.wakeUp();
    }
    const f = this.f.read(body);
    const m = v.def.mass;
    this._probe(f);
    waterEntry(this, f, 1.4);
    const vy = f.vel.y;
    // ---- rotor speed ---------------------------------------------------------------------------
    if (running) {
      // pulling the collective rolls the throttle open: a quicker spool-up
      this.rpm = approach(this.rpm, 1, (dt / S.spool) * (1 + Math.max(0, c.lift || 0)));
      this.autorotating = false;
    } else if (this.rotorBroken || !S.rotor) {
      this.rpm = approach(this.rpm, 0, dt * (this.rotorBroken ? 2.5 : 0.8));
      this.autorotating = false;
    } else {
      // autorotation: the airflow up through the disc drives the rotor, collective spends it
      const through = Math.max(0, -f.vu - 3);
      this.rpm += dt * (0.032 * through - 0.05 - 0.26 * this.collective * this.rpm);
      this.rpm = clamp(this.rpm, 0, 1.05);
      this.autorotating = !this.landed && this.rpm > 0.2;
    }
    const rpm = this.rpm;
    const rpm2 = rpm * rpm;
    // ---- commands --------------------------------------------------------------------------------
    const player = isPlayerDriver(v);
    const stick = Math.abs(c.pitch) + Math.abs(c.roll) + Math.abs(c.lift) + Math.abs(c.yaw);
    if (ap.active && player && stick > 0.25) ap.stop();
    const useAp = ap.active && (running || this.autorotating);
    if (ap.active) v._engineIdle = 0; // an engaged autopilot is in use (vphys idles engines off)
    else if (this.airSpawn) {
      if (this.landed || v.driver) this.airSpawn = false;
      else v._engineIdle = 0; // hovering where it was spawned, waiting for its crew / orders
    }
    const yaw = f.heading;
    const hfx = Math.sin(yaw);
    const hfz = Math.cos(yaw);
    // left (model +X) in the heading frame
    const hlx = hfz;
    const hlz = -hfx;
    const vx = f.vel.x;
    const vz = f.vel.z;
    const hs = Math.hypot(vx, vz);
    const u = vx * hfx + vz * hfz;
    const fwdK = clamp01((u - 12) / 18);
    let vxT = 0;
    let vzT = 0;
    let vyT = 0;
    let wyT = 0;
    let lift = c.lift;
    let headingT = NaN;
    let landing = false;
    if (useAp) {
      const cmd = ap.step(f, dt);
      vxT = cmd.vx;
      vzT = cmd.vz;
      if (cmd.land) {
        landing = true;
        vyT = Number.isFinite(cmd.vy) ? cmd.vy : -2;
        lift = -1;
      } else {
        vyT = clamp((cmd.y - v.pos.y) * 0.5, -S.descent * 0.7, S.climb * 0.8);
        lift = vyT > 0.5 ? 1 : 0;
      }
      headingT = cmd.heading;
      this.altHold = false;
      if (cmd.hold) {
        // station keeping over the autopilot target
        this.posHold = true;
        vxT = clamp((ap.target.x - v.pos.x) * 0.5, -3, 3);
        vzT = clamp((ap.target.z - v.pos.z) * 0.5, -3, 3);
      } else this.posHold = false;
    } else {
      // stick → velocity command in the heading frame
      const fwdT = -c.pitch * this.vmax;
      const sideR = c.roll * S.side * (1 - fwdK);
      vxT = hfx * fwdT - hlx * sideR;
      vzT = hfz * fwdT - hlz * sideR;
      const centred = Math.abs(c.pitch) < 0.04 && Math.abs(c.roll) < 0.04;
      if (centred && (this.posHold || hs < 1.2)) {
        if (!this.posHold) {
          this.posHold = true;
          this.holdPos.copy(v.pos);
        }
        vxT = clamp((this.holdPos.x - v.pos.x) * 0.5, -3, 3);
        vzT = clamp((this.holdPos.z - v.pos.z) * 0.5, -3, 3);
      } else this.posHold = false;
      // collective → climb rate; released → altitude hold
      if (Math.abs(lift) > 0.05) {
        vyT = lift > 0 ? lift * S.climb : lift * S.descent;
        this.altHold = false;
      } else {
        if (!this.altHold) {
          this.altHold = true;
          this.altY = v.pos.y + vy * 0.35;
        }
        vyT = clamp((this.altY - v.pos.y) * 0.8, -3, 3);
      }
      wyT = -c.yaw * S.yaw;
    }
    // the soft world edge: no outward speed command near it (it would brake the craft hard)
    if (edgeHeading(v.pos.x, v.pos.z, vxT, vzT) === edgeHeading(v.pos.x, v.pos.z, vxT, vzT)) {
      const L = Math.hypot(v.pos.x, v.pos.z) || 1;
      const outV = (vxT * v.pos.x + vzT * v.pos.z) / L;
      if (outV > 0) {
        vxT -= (outV * v.pos.x) / L;
        vzT -= (outV * v.pos.z) / L;
      }
    }
    // soft-landing assist
    if (vyT < 0 && this.agl < 9) vyT = Math.max(vyT, -(0.6 + this.agl * 0.45));
    // ---- ground state ----------------------------------------------------------------------------
    const wasLanded = this.landed;
    this.landed = this.agl < 0.32 && Math.abs(vy) < 2.5;
    const sitting = this.landed && lift <= 0.05;
    if (sitting) {
      this.altHold = false;
      this.posHold = false;
    }
    if (this.landed && !wasLanded) {
      // touchdown
      const sink = -this.prevVy;
      if (sink > 6 && v.takeDamage) {
        v.takeDamage((sink - 6) * 70, { type: 'crash', point: v.pos, source: null });
        if (sink > 11) v.engineHealth = Math.max(0, v.engineHealth - (sink - 11) * 12);
        play('crash_small', v.pos, clamp01(sink / 14));
      }
    }
    this.prevVy = vy;
    this.airborne = !this.landed;
    this.noHold = !this.landed && this.agl > 20;
    // ---- vertical: thrust along the body up axis ------------------------------------------------
    const ge = S.rotor ? clamp01(1 - this.agl / (this.R * 2)) : 0;
    const etl = S.rotor ? clamp01((hs - 6) / 14) : 0;
    const eta = 1 + 0.22 * ge + 0.15 * etl;
    const Tavail = S.tf * m * GRAV * rpm2 * eta;
    const load = this.magnet ? this.magnet.load : 0;
    const upY = Math.max(0.55, f.ay.y);
    let T;
    if (sitting && !landing) T = 0.25 * m * GRAV * rpm2;
    else if (landing && this.landed) T = 0.2 * m * GRAV * rpm2;
    else {
      const ay = clamp((vyT - vy) * 2.2, -GRAV * 0.85, GRAV * 1.2) + this.cdV * vy * Math.abs(vy) * rpm;
      T = ((m + load) * GRAV + m * ay) / upY;
    }
    if (!(T > 0)) T = 0;
    if (T > Tavail) T = Tavail;
    this.thrust = T;
    this.collective = Tavail > 1 ? T / Tavail : 0;
    if (T > 0) impulse(body, f.ay.x * T * dt, f.ay.y * T * dt, f.ay.z * T * dt);
    // ---- aerodynamic drag (fuselage + rotor disc) -----------------------------------------------
    const kh = m * this.cdH * hs * dt;
    const kv = m * this.cdV * Math.abs(vy) * (S.rotor ? 0.25 + rpm : 1) * dt;
    impulse(body, -vx * kh, -vy * kv, -vz * kh);
    // ---- attitude: tilt toward the wanted acceleration ------------------------------------------
    if (rpm > 0.05 || !S.rotor) {
      let ax = (vxT - vx) * (useAp ? 0.7 : 0.9) + this.cdH * hs * vx;
      let az = (vzT - vz) * (useAp ? 0.7 : 0.9) + this.cdH * hs * vz;
      const amax = GRAV * Math.tan(S.tilt);
      const al = Math.hypot(ax, az);
      if (al > amax) {
        ax *= amax / al;
        az *= amax / al;
      }
      const aF = ax * hfx + az * hfz;
      const aR = -(ax * hlx + az * hlz);
      let noseDownT = Math.atan(aF / GRAV);
      let bankT = Math.atan(aR / GRAV);
      // at speed the stick banks into coordinated turns
      if (!useAp) bankT += fwdK * c.roll * 0.55;
      if (sitting) {
        noseDownT = 0;
        bankT = 0;
      }
      noseDownT = clamp(noseDownT, -S.tilt, S.tilt);
      bankT = clamp(bankT, -S.bank - 0.2 * fwdK, S.bank + 0.2 * fwdK);
      if (fwdK > 0 && !sitting) {
        wyT += (-fwdK * GRAV * Math.tan(bankT) * 0.7) / Math.max(u, 12);
        // weathervane: the nose follows the airflow
        if (Math.abs(c.yaw) < 0.05 && u > 12) wyT += fwdK * 0.6 * wrapPi(Math.atan2(vx, vz) - yaw);
      }
      if (Number.isFinite(headingT) && !sitting) wyT = clamp(wrapPi(headingT - yaw) * 1.2, -0.9, 0.9);
      if (sitting) wyT = 0;
      const wxT = clamp(3.2 * (noseDownT + f.pitch), -1.6, 1.6);
      const wzT = clamp(3.2 * (bankT - f.bank), -1.8, 1.8);
      const auth = (S.rotor ? rpm2 : Math.min(1, rpm * 2)) * (sitting ? 0.1 : 1);
      const k = Math.min(1, 10 * dt) * auth;
      rateImpulse(body, f, this.I, (wxT - f.wx) * k, (wyT - f.wy) * k, (wzT - f.wz) * k);
    }
    this._rotorStrike(f);
  }

  postPhysics() {
    this.v.grounded = this.landed;
  }

  update(dt) {
    const v = this.v;
    const S = this.S;
    const parts = v.model.parts || {};
    const rpm = this.rpm;
    // rotors
    if (S.rotor && rpm > 0.002) {
      this.rotorAngle = (this.rotorAngle + rpm * 40 * dt) % (Math.PI * 2);
      this.tailAngle = (this.tailAngle + rpm * 68 * dt) % (Math.PI * 2);
      if (parts.rotor) parts.rotor.rotation.y = this.rotorAngle;
      if (parts.tailRotor) parts.tailRotor.rotation.x = this.tailAngle;
    }
    this.rpmAbs = rpm * (S.rotor ? 410 : 6000);
    this.load = this.collective;
    // player buttons: magnet / tractor beam on special1
    const player = isPlayerDriver(v);
    if (this.magnet) {
      if (player && !v.wrecked) {
        const b = btn('special1');
        if (b && b.pressed) this.magnet.toggle();
        const att = this.magnet.attached;
        if (this.style === 'ufo') this.label.update(v, att ? 'ビーム解除' : 'トラクタービーム', att ? 'arrow_down' : 'magic');
        else this.label.update(v, att ? '切り離す' : 'マグネット', att ? 'arrow_down' : 'grapple');
      } else this.label.update(v, '', '');
      this.magnet.update();
    }
    if (this.arms) this.arms.update(dt);
    // searchlight
    if (this.search) {
      const sky = G.sky;
      const dark = sky ? sky.night > 0.3 || (sky.sunElevation !== undefined && sky.sunElevation < 4) : false;
      const crewed = !!v.driver || this.autopilot.active;
      const on = this.searchOn === null ? crewed && dark && rpm > 0.5 : !!this.searchOn;
      let aim = null;
      if (on) {
        const f = this.f;
        if (player || (G.player && v.seatOf && v.seatOf(G.player) >= 0)) {
          cameraForward(_aim);
          if (_aim.y > -0.15) _aim.y = -0.15;
          aim = _aim;
        } else if (this.searchTarget) {
          const t = this.searchTarget.pos || this.searchTarget;
          if (Number.isFinite(t.x)) aim = _aim.set(t.x - v.pos.x, t.y - v.pos.y, t.z - v.pos.z);
        }
        if (!aim) aim = _aim.copy(f.az).multiplyScalar(0.7).add(_w.set(0, -1, 0));
      }
      this.search.update(dt, on, aim);
    }
    // rotor wash
    if (camDist2(v.pos) < 200 * 200 && rpm > 0.3) {
      this.f.point(this.hub.x, this.hub.y, this.hub.z, _w);
      const strength = rpm * clamp01(0.3 + this.collective) * (S.rotor ? 1 : 0.6);
      this.wash.update(this.fx, _w.x, _w.y, _w.z, strength, this.R, dt);
    } else this.wash.update(this.fx, 0, 0, 0, 0, 1, dt);
    // HUD
    const h = this.hud;
    const f = this.f;
    h.altitude = v.pos.y;
    h.agl = this.agl;
    h.airspeed = f.speed;
    h.vspeed = f.vel.y;
    h.heading = compass(v.yaw);
    h.throttle = this.collective;
    h.gear = 1;
    h.rotorRpm = Math.round(rpm * 100);
    h.stall = this.autorotating;
  }

  onMode(mode) {
    if (mode !== 'physics') {
      this.fx.stopAll();
      if (this.magnet) this.magnet.release();
    }
  }

  onEnter(entity, seat) {
    if (seat === 0 && entity === G.player) this.autopilot.stop();
  }

  /**
   * spawnAirborne({speed}) — G.vehicles.spawn(id, {airborne: true}): rotor at speed, hovering
   * (altitude + position hold) where it was spawned, or moving along the spawn yaw at `speed`.
   */
  spawnAirborne(o) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    this.rpm = 1;
    this.rpmAbs = 1;
    this.collective = 0.6;
    this.landed = false;
    this.airborne = true;
    this.airSpawn = true;
    this.altHold = true;
    this.altY = v.pos.y;
    this.posHold = false;
    this.prevVy = 0;
    this.agl = 80;
    this.noHold = true;
    v.grounded = false;
    const V = o && Number.isFinite(o.speed) ? clamp(o.speed, 0, this.vmax) : 0;
    if (V > 0) {
      const vx = Math.sin(v.yaw) * V;
      const vz = Math.cos(v.yaw) * V;
      body.setLinvel({ x: vx, y: 0, z: vz }, true);
      v.velocity.set(vx, 0, vz);
      v.speed = V;
    }
  }

  onExit() {
    this.label.clear();
  }

  onWreck() {
    if (this.magnet) this.magnet.release();
    if (this.arms) this.arms.stop();
    this.searchOn = false;
  }

  dispose() {
    this.fx.stopAll();
    this.label.clear();
    if (this.magnet) this.magnet.dispose();
    if (this.arms) {
      this.arms.dispose();
      this.arms = null;
    }
    if (this.search) this.search.dispose();
    this.autopilot.stop();
    live.delete(this);
    if (this.v && this.v.autopilot === this.autopilot) this.v.autopilot = null;
  }
}

function f_point(ctl, out) {
  return ctl.f.point(ctl.hub.x, ctl.hub.y, ctl.hub.z, out);
}

export const vehicleHeli = registerSystem({
  name: 'vehicleHeli',
  order: 62.4,
  HeliController,
  STYLES,
  /** legacy factory form */
  create(vehicle, opts) {
    const c = new HeliController(vehicle);
    c.init(vehicle, opts);
    return c;
  },
  init() {
    if (G.vehicles && G.vehicles.registerClass) G.vehicles.registerClass('heli', HeliController);
    else if (G.vehicles && G.vehicles.registerController) G.vehicles.registerController('heli', { create: (v, o) => vehicleHeli.create(v, o) });
  },
});

export default vehicleHeli;
