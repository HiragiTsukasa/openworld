// MUGEN CITY — composite effects (G.fx, ARCHITECTURE §17).
//
// FOUNDATION STUB — to be replaced by the `fx` module (keep the API). Minimal but visible:
// explosions = particle bursts + sound + camera shake + a short light flash, impacts = a small
// burst by surface kind, screen flash = a DOM overlay, slow motion = G.time.pushScale.
//
//   G.fx.explosion(pos, size=1), G.fx.impact(kind, pos, normal), G.fx.shake(amount, pos?),
//   G.fx.flash(color, alpha), G.fx.slowmo(scale, duration), G.fx.trail(opts) → {stop()},
//   G.fx.lightFlash(pos, color, intensity, duration)

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

const IMPACT = { body: 'blood', flesh: 'blood', metal: 'spark', vehicle: 'spark', concrete: 'concrete', stone: 'concrete', wood: 'wood', glass: 'glass', water: 'splash', dirt: 'dirt', grass: 'dirt', sand: 'sand', snow: 'snow_puff', paint: 'paint', electric: 'electric' };
const lights = [];
let flashNode = null;
let flashAlpha = 0;
let slowmoLeft = 0;
let slowmoRelease = null;
const _v = new THREE.Vector3();

export const fx = registerSystem({
  name: 'fx',
  order: 38,
  stub: true,
  runWhenPaused: true,

  /** explosion(pos, size=1) — fireball, smoke, debris, sound, shake, light flash. */
  explosion(pos, size) {
    if (!pos) return;
    const s = size > 0 ? size : 1;
    const p = G.particles;
    if (p) {
      p.emit('explosion', pos, { scale: s });
      p.emit('smoke_black', pos, { scale: s * 1.4 });
      p.emit('debris', pos, { scale: s });
      p.emit('spark', pos, { scale: s });
    }
    if (G.audio) G.audio.play(s > 1.2 ? 'explosion_big' : 'explosion', { pos });
    this.shake(0.9 * Math.min(2, s), pos);
    this.lightFlash(pos, 0xffa040, 30 * s, 0.4);
  },

  /**
   * impact(kind, pos, normal) — small burst for a hit on a surface. kind: body | metal |
   * concrete | wood | glass | water | dirt | sand | snow | paint | electric (else dust).
   */
  impact(kind, pos, normal) {
    if (!pos || !G.particles) return;
    G.particles.emit(IMPACT[kind] || 'dust', pos, { normal: normal || undefined, scale: 0.6 });
  },

  /**
   * shake(amount, pos?) — camera shake; with `pos` the amount falls off with the distance to
   * the camera (none beyond ~70 m).
   */
  shake(amount, pos) {
    let a = Number(amount) || 0;
    if (a <= 0 || !G.cameraRig) return;
    if (pos && G.camera) {
      const d = _v.set(pos.x, pos.y, pos.z).distanceTo(G.camera.position);
      a *= Math.max(0, 1 - d / 70);
    }
    if (a > 0.01) G.cameraRig.shake(a, 0.25 + a * 0.35);
  },

  /** flash(color=0xffffff, alpha=0.6) — full-screen colour flash that fades out. */
  flash(color, alpha) {
    if (!flashNode) return;
    const c = typeof color === 'number' ? '#' + color.toString(16).padStart(6, '0') : color || '#ffffff';
    flashNode.style.background = c;
    flashAlpha = Math.max(flashAlpha, Math.min(1, alpha === undefined ? 0.6 : alpha));
    flashNode.style.opacity = String(flashAlpha);
    flashNode.style.display = '';
  },

  /** slowmo(scale=0.3, duration=1.5 real seconds) — slows the game clock, then restores it. */
  slowmo(scale, duration) {
    const s = Math.max(0.05, Math.min(1, scale === undefined ? 0.3 : scale));
    if (slowmoRelease) slowmoRelease();
    slowmoRelease = G.time.pushScale(s);
    slowmoLeft = duration > 0 ? duration : 1.5;
  },

  /**
   * trail({entity | pos, preset='smoke', rate, scale, color}) → handle {emitter, stop()}: a
   * particle emitter that follows `entity.pos` until stopped.
   */
  trail(opts) {
    const o = opts || {};
    const emitter = G.particles ? G.particles.emitter(o.preset || 'smoke', { pos: o.pos || (o.entity && o.entity.pos), rate: o.rate, scale: o.scale, color: o.color }) : null;
    const t = {
      emitter,
      entity: o.entity || null,
      stop() {
        if (emitter) emitter.stop();
        const i = trails.indexOf(t);
        if (i >= 0) trails.splice(i, 1);
      },
    };
    if (emitter && t.entity) trails.push(t);
    return t;
  },

  /**
   * lightFlash(pos, color, intensity, duration=0.3) — short point light. The stub owns ONE
   * light that stays in the scene with intensity 0 (a constant light count avoids shader
   * recompiles); a new flash replaces the running one.
   */
  lightFlash(pos, color, intensity, duration) {
    const slot = lights[0];
    if (!pos || !slot) return;
    slot.light.position.set(pos.x, pos.y + 0.6, pos.z);
    slot.light.color.set(color === undefined ? 0xffffff : color);
    slot.peak = intensity > 0 ? intensity : 10;
    slot.dur = slot.left = duration > 0 ? duration : 0.3;
    slot.light.intensity = slot.peak;
  },

  init() {
    if (G.scene) {
      const light = new THREE.PointLight(0xffffff, 0, 40, 2);
      light.name = 'fx.lightFlash';
      G.scene.add(light);
      lights.push({ light, left: 0, dur: 1, peak: 0 });
    }
    if (G.ui && G.ui.layer && typeof document !== 'undefined') {
      flashNode = document.createElement('div');
      flashNode.style.cssText = 'position:absolute;inset:0;pointer-events:none;opacity:0;display:none';
      G.ui.layer('overlay').appendChild(flashNode);
    }
  },

  update(dt) {
    const rdt = G.time.realDt || dt;
    if (flashAlpha > 0) {
      flashAlpha = Math.max(0, flashAlpha - rdt * 2.5);
      flashNode.style.opacity = String(flashAlpha);
      if (flashAlpha === 0) flashNode.style.display = 'none';
    }
    if (slowmoLeft > 0 && !G.time.paused) {
      slowmoLeft -= rdt;
      if (slowmoLeft <= 0 && slowmoRelease) {
        slowmoRelease();
        slowmoRelease = null;
      }
    }
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      if (l.left <= 0) continue;
      l.left -= dt;
      if (l.left <= 0) l.light.intensity = 0;
      else {
        const k = l.left / l.dur;
        l.light.intensity = l.peak * k * k;
      }
    }
    for (let i = trails.length - 1; i >= 0; i--) {
      const t = trails[i];
      if (t.entity.alive === false) t.stop();
      else t.emitter.pos.copy(t.entity.pos);
    }
  },
});

const trails = [];

export default fx;
