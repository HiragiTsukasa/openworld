// MUGEN CITY — effect handle sets for the special vehicles (module vspecial): wakes, spray,
// rooster tails, rotor wash, contrails, afterburner flames. Lazily created near the camera,
// parked (rate 0 / inactive) when not needed, stopped on dispose.
//
//   const fx = new FxSet();
//   fx.emitter(key, preset, opts) → live particle emitter handle (re-created when it died) | null
//   fx.trail(key, opts)           → live ribbon trail handle | null
//   fx.rate(key, r) / fx.idle(key) / fx.stop(key) / fx.stopAll()
//   RotorWash                      ring of dust / spray under a hovering rotor (heli, prop wash)

import * as THREE from 'three';
import { G } from '../../core/game.js';
import { emitter, trail, stopHandle, waterLevelAt, groundAt, burst, play, camDist2 } from './vs_common.js';

export class FxSet {
  constructor() {
    this.h = Object.create(null);
  }

  /** live emitter `key` (created with `preset` / opts when missing or dead) */
  emitter(key, preset, opts) {
    let h = this.h[key];
    if (h && h.alive !== false) return h;
    h = emitter(preset, opts);
    this.h[key] = h;
    return h;
  }

  /**
   * live emitter `key` without a per-frame options object: created parked (rate 0) with its own
   * dir / velocity vectors on first use or after it died (allocation only then).
   */
  ensure(key, preset, scale, cull, color) {
    let h = this.h[key];
    if (h && h.alive !== false) return h;
    const o = { rate: 0, scale: scale || 1, cull: cull || 120, dir: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3() };
    if (color !== undefined && color !== null) o.color = color;
    h = emitter(preset, o);
    this.h[key] = h;
    return h;
  }

  /** live trail `key` */
  trail(key, opts) {
    let h = this.h[key];
    if (h && h.alive !== false) return h;
    h = trail(opts);
    this.h[key] = h;
    return h;
  }

  get(key) {
    return this.h[key] || null;
  }

  /** sets an emitter's rate (0 parks it) if it exists */
  rate(key, r) {
    const h = this.h[key];
    if (!h) return;
    if ('rate' in h) h.rate = r;
    if ('active' in h) h.active = r > 0;
  }

  idle(key) {
    const h = this.h[key];
    if (!h) return;
    if ('rate' in h) h.rate = 0;
    if ('active' in h) h.active = false;
  }

  stop(key) {
    this.h[key] = stopHandle(this.h[key]);
  }

  stopAll() {
    for (const k in this.h) this.h[k] = stopHandle(this.h[k]);
  }

  any() {
    for (const k in this.h) if (this.h[k]) return true;
    return false;
  }
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();

/**
 * RotorWash — dust / sand / spray kicked up below a rotor or propeller. update(fx, x, y, z,
 * strength 0..1, radius) with the hub position; finds the surface below (water or ground).
 */
export class RotorWash {
  constructor(prefix) {
    this.prefix = prefix || 'wash';
    this.angle = Math.random() * 6.28;
    this.surface = '';
    this.timer = 0;
    this.groundY = 0;
    this.oW = { pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 1, 0), rate: 0, scale: 1.4, cull: 160 };
    this.oD = { pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 1, 0), rate: 0, scale: 1.6, cull: 160 };
  }

  update(fx, x, y, z, strength, radius, dt) {
    const kw = this.prefix + 'W';
    const kd = this.prefix + 'D';
    if (!(strength > 0.02)) {
      fx.idle(kw);
      fx.idle(kd);
      return;
    }
    // surface under the hub (sampled a few times a second)
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.25;
      const wl = waterLevelAt(x, z);
      const g = groundAt(x, z);
      if (wl > g + 0.1) this.surface = 'water';
      else {
        const s = G.world && G.world.surfaceAt ? G.world.surfaceAt(x, z) : 'grass';
        this.surface = s === 'sand' ? 'sand' : s === 'snow' ? 'snow' : s === 'road' || s === 'concrete' || s === 'sidewalk' ? 'hard' : 'dirt';
      }
      this.groundY = this.surface === 'water' ? wl : g;
    }
    const gy = this.groundY;
    const agl = y - gy;
    const k = strength * Math.max(0, 1 - agl / (radius * 3.2));
    if (k < 0.04) {
      fx.idle(kw);
      fx.idle(kd);
      return;
    }
    // rotate the emission direction around the hub: a ring builds up over a few frames
    this.angle += 2.39996;
    const r = radius * (0.55 + 0.35 * Math.random());
    const ca = Math.cos(this.angle);
    const sa = Math.sin(this.angle);
    _p.set(x + ca * r, gy + 0.15, z + sa * r);
    _d.set(ca, 0.35, sa).normalize();
    if (this.surface === 'water') {
      this.oW.pos.copy(_p);
      const h = fx.emitter(kw, 'spray', this.oW);
      if (h) {
        h.pos.copy(_p);
        if (h.dir) h.dir.copy(_d);
        h.rate = 60 * k;
        h.active = true;
      }
      fx.idle(kd);
    } else {
      const preset = this.surface === 'sand' ? 'sand' : this.surface === 'snow' ? 'snow_puff' : 'dust';
      // a different preset needs its own emitter
      if (fx.get(kd) && fx.get(kd).__preset !== preset) fx.stop(kd);
      let h = fx.get(kd);
      if (!h || h.alive === false) {
        this.oD.pos.copy(_p);
        h = fx.emitter(kd, preset, this.oD);
        if (h) h.__preset = preset;
      }
      if (h) {
        h.pos.copy(_p);
        if (h.dir) h.dir.copy(_d);
        h.rate = (this.surface === 'hard' ? 10 : 34) * k;
        h.active = true;
      }
      fx.idle(kw);
    }
  }
}

const _splashO = { dir: null, count: 20, scale: 1 };
const _splashP = new THREE.Vector3();

/**
 * waterEntry(state, f, size) — splash + sound when an aircraft hits the water fast (vertical
 * speed < −2.5 m/s or a skim > 12 m/s). `state.wet` keeps the previous contact; `f` = BodyFrame.
 */
export function waterEntry(state, f, size) {
  const wl = waterLevelAt(f.pos.x, f.pos.z);
  const wet = wl > -1e6 && f.pos.y < wl + 0.35;
  if (wet && !state.wet) {
    const vy = -f.vel.y;
    const hs = Math.hypot(f.vel.x, f.vel.z);
    if ((vy > 2.5 || hs > 12) && camDist2(f.pos) < 300 * 300) {
      const k = Math.min(3, (Math.max(vy, hs * 0.3) / 8) * (size || 1));
      _splashP.set(f.pos.x, wl + 0.05, f.pos.z);
      _splashO.dir = null;
      _splashO.count = Math.round(16 + 20 * k);
      _splashO.scale = 0.8 + k;
      burst('splash', _splashP, _splashO);
      _splashO.count = Math.round(4 + 6 * k);
      _splashO.scale = 1.2 + k;
      burst('spray', _splashP, _splashO);
      play('splash', _splashP, Math.min(1, 0.4 + 0.25 * k), 0.8);
    }
  }
  state.wet = wet;
  return wet;
}
