// MUGEN CITY — wheel / exhaust effects for wheeled vehicles (module vphys). Helper, not a system.
//
// WheelFx(vehicle, controller) — per frame, only for vehicles near the camera:
//   skid marks (G.decals.skid / skidEnd keyed per wheel), tyre smoke on hard surfaces, dust / dirt /
//   sand / snow on loose ground, water spray on wet roads, splashes in water, rim sparks on flat
//   tyres, one screech loop per vehicle, exhaust puffs, nitro flames, backfires on gear changes and
//   lift-off, landing thumps. No per-frame allocations.

import * as THREE from 'three';
import { G } from '../../core/game.js';
import { SURFACE_DUST, LOOSE_SURFACE, clamp01, burst, playSound, stopSound } from './veh_common.js';

const _p = { x: 0, y: 0, z: 0 };
const _vel = { x: 0, y: 0, z: 0 };
const _w = new THREE.Vector3();
const _w2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
let uid = 1;

export class WheelFx {
  constructor(vehicle, ctl) {
    this.v = vehicle;
    this.ctl = ctl;
    const n = ctl.n;
    this.n = n;
    const id = uid++;
    this.keys = [];
    for (let i = 0; i < n; i++) this.keys.push('vs' + id + '_' + i);
    this.skidOn = new Uint8Array(n);
    this.emitT = new Float32Array(n);
    this.slip = new Float32Array(n);
    this.exhaustT = Math.random() * 0.3;
    this.screech = null;
    this.screechVol = 0;
    this.prevThrottle = 0;
    this.prevRpm = 0;
    this.flameT = 0;
    this.pendingBackfire = 0;
    this.maxSlip = 0;
    this.active = true;
  }

  /** onShift(up) — gear change: sports engines may backfire */
  onShift(up) {
    const T = this.ctl.tune;
    if (up && T.backfire && this.v._nearCam && Math.random() < 0.45) this.pendingBackfire = 0.04;
  }

  /** onLand(airTime) — suspension thump + dust */
  onLand(air) {
    const v = this.v;
    if (!v._nearCam || air < 0.35) return;
    playSound(air > 1 ? 'crash_small' : 'land', v.pos, clamp01(0.25 + air * 0.25), 0.7);
    const kind = this.ctl.surface;
    burst(LOOSE_SURFACE[kind] ? SURFACE_DUST[kind] || 'dust' : 'dust', v.pos, Math.min(24, 6 + air * 8), 1.2);
    if (G.fx && G.fx.shake && v.driver === G.player) G.fx.shake(Math.min(0.5, air * 0.15));
  }

  update(dt) {
    const v = this.v;
    const ctl = this.ctl;
    const vc = ctl.raw;
    const body = ctl.body;
    const L = ctl.layout;
    const decals = G.decals;
    const physics = v.mode === 'physics' && !v.suspended && !body.isSleeping();
    const weather = G.weather;
    const wet = weather ? weather.wetness || 0 : 0;
    const abs = Math.abs(v.speed);
    const q = v.quat;
    // forward + left axes
    const fx = 2 * (q.x * q.z + q.w * q.y);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    let maxSlip = 0;
    const vt = ctl._vt > 0;
    for (let i = 0; i < this.n; i++) {
      const w = L[i];
      if (w.visual < 0) continue; // second wheel of a two-wheeler's virtual pair
      let intensity = 0;
      let contact = physics && vc.wheelIsInContact(i);
      let kind = ctl.surfaces[i];
      if (contact) {
        const cp = vc.wheelContactPoint(i, _p);
        if (!cp) contact = false;
        else {
          _w.set(cp.x, cp.y, cp.z);
          if (vt) {
            // virtual outrigger wheel → the real tyre on the centre line
            _w.x -= w.x * (1 - 2 * (q.y * q.y + q.z * q.z));
            _w.z -= w.x * (2 * (q.x * q.z - q.w * q.y));
          }
          const pv = body.velocityAtPoint(_p, _vel);
          // wheel axle direction in the ground plane (steered)
          const sa = vc.wheelSteering(i) || 0;
          const yaw = Math.atan2(fx, fz) + sa;
          const ax = Math.cos(yaw);
          const az = -Math.sin(yaw);
          const lat = Math.abs(pv.x * ax + pv.z * az);
          let slip = (lat - 1.6) / 5;
          if (ctl.handbrake && !w.front && abs > 2) slip = Math.max(slip, 0.55 + abs * 0.02);
          if (ctl.brakeIn > 0.85 && abs > 6 && ctl.grips[i] < 0.9) slip = Math.max(slip, 0.4);
          if (w.driven && ctl.burnout > 0.2) slip = Math.max(slip, ctl.burnout);
          if (w.driven && ctl.drive > 0.9 && abs < 7 && ctl.gear === 1 && ctl.tune.accel > 5.5) slip = Math.max(slip, 0.45);
          intensity = clamp01(slip);
        }
      }
      this.slip[i] = intensity;
      if (intensity > maxSlip && kind !== 'water' && !LOOSE_SURFACE[kind] && kind !== 'grass') maxSlip = intensity;
      // ---- skid marks ----
      const key = this.keys[i];
      if (decals && contact && intensity > 0.18 && kind !== 'water') {
        _w2.set(_w.x, _w.y + 0.02, _w.z);
        decals.skid(key, _w2, w.width * (w.popped ? 0.6 : 0.9), intensity);
        this.skidOn[i] = 1;
      } else if (this.skidOn[i]) {
        this.skidOn[i] = 0;
        if (decals) decals.skidEnd(key);
      }
      if (!contact) continue;
      // ---- particles (rate limited per wheel) ----
      this.emitT[i] -= dt;
      if (this.emitT[i] > 0) continue;
      if (kind === 'water') {
        if (abs > 2) {
          burst('splash', _w, 3, 0.8);
          this.emitT[i] = 0.08;
        }
      } else if (LOOSE_SURFACE[kind] || (kind === 'grass' && (abs > 8 || intensity > 0.3))) {
        if (abs > 3 || intensity > 0.2) {
          const preset = SURFACE_DUST[kind] || 'dust';
          burst(preset, _w, intensity > 0.3 ? 3 : 1, 0.7 + Math.min(1.3, abs * 0.03 + intensity));
          this.emitT[i] = 0.06 + 0.12 / (1 + abs * 0.2);
        }
      } else if (intensity > 0.32) {
        burst('tire_smoke', _w, intensity > 0.7 ? 2 : 1, 0.6 + intensity * 0.9);
        this.emitT[i] = 0.045;
      } else if (wet > 0.35 && abs > 9 && !w.front) {
        _dir.set(-fx, 0.25, -fz);
        burst('spray', _w, 1, 0.6 + abs * 0.012, _dir);
        this.emitT[i] = 0.07;
      } else if (w.popped && abs > 6) {
        burst('spark', _w, 2, 0.6);
        this.emitT[i] = 0.05;
      } else this.emitT[i] = 0.05;
    }
    this.maxSlip = maxSlip;
    // ---- screech loop ----
    const want = maxSlip > 0.22 && abs > 1.5 ? clamp01(maxSlip) : 0;
    this.screechVol += (want - this.screechVol) * Math.min(1, dt * 10);
    if (this.screechVol > 0.06) {
      if (!this.screech) this.screech = playSound('tire_screech', v.pos, this.screechVol, 1, true);
      if (this.screech) {
        if (this.screech.setVolume) this.screech.setVolume(this.screechVol * 0.9);
        if (this.screech.setPos) this.screech.setPos(v.pos);
        if (this.screech.setPitch) this.screech.setPitch(0.85 + Math.min(0.3, abs * 0.006));
      }
    } else if (this.screech) this.screech = stopSound(this.screech, 0.15);
    this._exhaust(dt, fx, fz);
  }

  _exhaust(dt, fx, fz) {
    const v = this.v;
    const ctl = this.ctl;
    const T = ctl.tune;
    const ex = v.model.exhausts;
    if (!v.engineOn || T.electric || T.silent || !ex || ex.length === 0) return;
    const g = v.model.group;
    const thr = Math.max(0, v.controls.throttle);
    // backfire on lift-off from high rpm (sports engines)
    if (T.backfire && this.prevThrottle > 0.7 && thr < 0.15 && this.prevRpm > 0.7 && Math.random() < 0.5) this.pendingBackfire = 0.05;
    this.prevThrottle = thr;
    this.prevRpm = ctl.rpm;
    if (this.pendingBackfire > 0) {
      this.pendingBackfire -= dt;
      if (this.pendingBackfire <= 0) {
        this.pendingBackfire = 0;
        for (let i = 0; i < ex.length; i++) {
          _w.copy(ex[i]).applyQuaternion(g.quaternion).add(g.position);
          _dir.set(-fx, 0, -fz);
          burst('muzzle', _w, 1, 0.5, _dir);
          burst('spark', _w, 3, 0.5, _dir);
        }
        playSound('gun_pistol', v.pos, 0.18, 0.45 + Math.random() * 0.1);
      }
    }
    // nitro flames
    if (ctl.boosting) {
      this.flameT -= dt;
      if (this.flameT <= 0) {
        this.flameT = 0.03;
        for (let i = 0; i < ex.length; i++) {
          _w.copy(ex[i]).applyQuaternion(g.quaternion).add(g.position);
          _dir.set(-fx, 0, -fz);
          burst('flame_jet', _w, 2, 0.6, _dir);
        }
      }
    }
    // exhaust puffs: faster with throttle, only close to the camera
    if (v._camD2 > 45 * 45) return;
    this.exhaustT -= dt;
    if (this.exhaustT > 0) return;
    this.exhaustT = thr > 0.5 ? 0.09 : 0.32;
    for (let i = 0; i < ex.length; i++) {
      _w.copy(ex[i]).applyQuaternion(g.quaternion).add(g.position);
      _dir.set(-fx, 0.15, -fz);
      burst('exhaust', _w, 1, 0.4 + thr * 0.5 + (v.engineHealth < 40 ? 0.4 : 0), _dir);
    }
  }

  /** idle() — vehicle far from the camera: finish skids, stop the screech */
  idle() {
    const decals = G.decals;
    for (let i = 0; i < this.n; i++) {
      if (this.skidOn[i]) {
        this.skidOn[i] = 0;
        if (decals) decals.skidEnd(this.keys[i]);
      }
    }
    if (this.screech) this.screech = stopSound(this.screech, 0.1);
    this.screechVol = 0;
  }

  dispose() {
    this.idle();
  }
}
