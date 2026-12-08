// MUGEN CITY — combat feel (owned by `combat`, used by combat.js): hit-stop, the slow-motion beat
// and layered / distance-delayed sound of big explosions, per-weapon screen shake, real debris.
// Everything here is cosmetic and bounded; nothing changes damage.
//
//   hitStop(frames = 4)                    near-freeze for a few rendered frames (melee impact)
//   later(delay, sound, pos, volume, pitch) queued one-shot sound (≤ 12 pending)
//   explosionFeel(center, size, radius, force)
//   shotFeel(def)   meleeFeel(weapon, charged, killed, blade)   tick(realDt)

import * as THREE from 'three';
import { G } from '../core/game.js';

const queue = [];
const pool = [];
const SHOT_SHAKE = { pistol: 0.05, smg: 0.035, shotgun: 0.2, rifle: 0.05, sniper: 0.26, heavy: 0.04, launcher: 0.22 };
const SURF_DEBRIS = { road: 'concrete', sidewalk: 'concrete', concrete: 'concrete', rock: 'concrete', wood: 'wood' };
const _dopts = { dir: null, spread: 0.9, size: 1.2, color: undefined, velocity: null, life: 0 };
const UP = new THREE.Vector3(0, 1, 0);

let stopRelease = null;
let stopFrames = 0;
let stopReal = 0;
let lastSlow = -100;

/** hitStop(frames=4, scale=0.05) — brief near-freeze; never fights an active slow motion. */
export function hitStop(frames, scale) {
  const T = G.time;
  if (!T || typeof T.pushScale !== 'function') return;
  if (G.fx && G.fx.slowmoActive) return;
  const n = frames > 0 ? Math.min(8, frames) : 4;
  if (stopRelease) {
    if (n > stopFrames) stopFrames = n;
    return;
  }
  stopRelease = T.pushScale(scale > 0 ? scale : 0.05);
  stopFrames = n;
  stopReal = 0.15;
}

/** later(delay s, sound, pos, volume, pitch) — one-shot sound after a delay (real time). */
export function later(delay, name, pos, volume, pitch) {
  if (queue.length >= 12 || !pos) return;
  const q = pool.pop() || { t: 0, name: '', pos: new THREE.Vector3(), volume: 1, pitch: 1 };
  q.t = delay;
  q.name = name;
  q.pos.set(pos.x, pos.y, pos.z);
  q.volume = volume === undefined ? 1 : volume;
  q.pitch = pitch === undefined ? 1 : pitch;
  queue.push(q);
}

function listenerPos() {
  const p = G.player;
  if (p && p.pos) return p.pos;
  return G.camera ? G.camera.position : null;
}

/**
 * explosionFeel(center, size, radius, force) — on top of G.fx.explosion (which already does the
 * flash, shake, scorch and the blast sound): a short slow-motion beat for big blasts close to the
 * player, haptics, debris clatter a moment later, a delayed dull boom when it is far away (sound
 * travels at 343 m/s), and real chunks of the ground it tore up.
 */
export function explosionFeel(center, size, radius, force) {
  const lp = listenerPos();
  if (!lp) return;
  const d = Math.sqrt(lp.distanceToSquared(center));
  const now = G.time.now || 0;
  if (size >= 0.9 && d < 12 + 9 * Math.min(3, size) && G.fx && G.fx.slowmo && !G.fx.slowmoActive && now - lastSlow > 3) {
    lastSlow = now;
    G.fx.slowmo(0.45, 0.1 + 0.05 * Math.min(3, size), { ramp: 0.22 });
  }
  if (d < 45 && G.input && G.input.vibrate) G.input.vibrate(Math.round(20 + 25 * Math.min(2, size) * (1 - d / 45)));
  if (d < 60) {
    if (size >= 0.7) later(0.32 + Math.random() * 0.2, 'crash_small', center, 0.4 * Math.min(1, size), 0.75 + Math.random() * 0.2);
    // chunks of the surface (fx.explosion only throws sprites)
    const D = G.destruction;
    const W = G.world;
    if (D && D.spawnDebris && W && W.surfaceAt && W.groundAt) {
      const gy = W.groundAt(center.x, center.z);
      const mat = SURF_DEBRIS[W.surfaceAt(center.x, center.z)];
      if (mat && Number.isFinite(gy) && Math.abs(center.y - gy) < Math.max(1.5, radius * 0.35)) {
        _dopts.dir = UP;
        _dopts.spread = Math.min(1.6, 0.5 + size * 0.5);
        _dopts.size = 0.75 + Math.min(0.4, size * 0.15);
        D.spawnDebris(center, mat, Math.round(2 + Math.min(4, size * 1.5)), force > 0 ? force * 0.5 : 2500, _dopts);
      }
    }
  } else if (d > 90) {
    later(Math.min(3.5, d / 343), size > 1.4 ? 'explosion_big' : 'explosion', center, Math.max(0.12, Math.min(0.55, 0.75 - d / 700)), 0.55);
  }
}

/** shotFeel(def) — per-weapon screen shake for the player's own shots. */
export function shotFeel(def) {
  const s = SHOT_SHAKE[def.cls];
  if (s > 0 && G.fx && G.fx.shake) G.fx.shake(s);
}

/** meleeFeel(weapon, charged 0..1, killed, blade) — impact shake + hit-stop for hits that connect. */
export function meleeFeel(weapon, charged, killed, blade) {
  const heavy = charged > 0.4 || weapon === 'bat' || weapon === 'katana';
  if (G.fx && G.fx.shake) G.fx.shake(0.06 + (heavy ? 0.1 : 0) + (charged > 0 ? charged * 0.12 : 0));
  if (killed || charged > 0.4) hitStop(killed && (heavy || blade) ? 5 : 3);
  else if (heavy) hitStop(2);
}

/** tick(realDt) — once per rendered frame. */
export function tick(realDt) {
  const rdt = realDt > 0 ? realDt : 1 / 60;
  if (stopRelease) {
    stopFrames--;
    stopReal -= rdt;
    if (stopFrames <= 0 || stopReal <= 0) {
      stopRelease();
      stopRelease = null;
    }
  }
  for (let i = queue.length - 1; i >= 0; i--) {
    const q = queue[i];
    q.t -= rdt;
    if (q.t > 0) continue;
    queue.splice(i, 1);
    if (G.audio && G.audio.play) G.audio.play(q.name, { pos: q.pos, volume: q.volume, pitch: q.pitch });
    pool.push(q);
  }
}

/** reset() — drops pending sounds and any hit-stop (new game, tests). */
export function reset() {
  if (stopRelease) stopRelease();
  stopRelease = null;
  while (queue.length) pool.push(queue.pop());
}

export default { hitStop, later, explosionFeel, shotFeel, meleeFeel, tick, reset };
