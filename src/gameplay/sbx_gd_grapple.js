// MUGEN CITY — grappling hook (module `sandbox`, helper of gadgets.js).
//
// fireGrapple(player) casts from the screen centre (~70 m): a static surface attaches the hook and
// enters the 'grapple' player state (zip towards it; keep the gadget button held to swing on a
// fixed-length rope instead; release / jump lets go with the swing's momentum). A loose entity
// (person, animal, prop, light vehicle) is yanked towards the player instead.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { hookModel, ropeMesh } from './sbx_gd_models.js';

export const GRAPPLE_RANGE = 70;

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _hand = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const castOpts = { groups: 0, excludeBody: null };

const R = {
  anchor: new THREE.Vector3(),
  normal: new THREE.Vector3(0, 1, 0),
  len: 0,
  mode: 'zip',
  t: 0,
  stuck: 0,
  rope: null,
  hook: null,
  // rope animation outside the state (whiff / yank / retract)
  fx: { t: 0, dur: 0, kind: '', to: new THREE.Vector3() },
  attached: false,
  pulls: 0,
};

function damp(a, b, k, dt) {
  return a + (b - a) * (1 - Math.exp(-k * dt));
}
function ensureVisuals() {
  if (!R.rope) {
    R.rope = ropeMesh();
    R.rope.visible = false;
    R.hook = hookModel();
    R.hook.visible = false;
  }
  if (G.scene && !R.rope.parent) G.scene.add(R.rope, R.hook);
}
function handPos(p, out) {
  const ch = p.character;
  if (ch && ch.bone) {
    const b = ch.bone('handL');
    if (b) {
      b.getWorldPosition(out);
      return out;
    }
  }
  return out.set(p.pos.x, p.pos.y + 1.5 * (p.scale || 1), p.pos.z);
}
function drawRope(from, to) {
  _d.subVectors(to, from);
  const len = _d.length();
  R.rope.visible = len > 0.05;
  R.rope.position.copy(from);
  R.rope.scale.set(1, Math.max(0.01, len), 1);
  if (len > 1e-4) R.rope.quaternion.setFromUnitVectors(UP, _d.multiplyScalar(1 / len));
}

/** screen-centre ray → {point, normal, entity, body, distance} | null */
function aim(p) {
  const cam = G.camera;
  const ph = G.physics;
  if (!cam || !ph || !ph.raycast) return null;
  cam.updateMatrixWorld();
  _v.setFromMatrixPosition(cam.matrixWorld);
  _d.set(0, 0.08, 0.5).unproject(cam).sub(_v).normalize();
  const G2 = ph.GROUPS;
  castOpts.groups = G2.TERRAIN | G2.STATIC | G2.VEHICLE | G2.CHARACTER | G2.PROP;
  castOpts.excludeBody = p.body || null;
  // start the ray at the player's depth so nothing between camera and player is hit
  const toP = _a.subVectors(p.pos, _v).dot(_d);
  if (toP > 0) _v.addScaledVector(_d, Math.max(0, toP - 0.5));
  const hit = ph.raycast(_v, _d, GRAPPLE_RANGE + 6, castOpts);
  if (!hit) {
    R.fx.to.copy(_v).addScaledVector(_d, GRAPPLE_RANGE);
    return null;
  }
  return hit;
}

function yankable(e) {
  if (!e || e === G.player) return false;
  if (e.type === 'npc' || e.type === 'animal') return e.alive !== false;
  if (e.type === 'vehicle') return !!e.body && (e.def ? e.def.mass || 1500 : 1500) < 3600 && e !== G.player.vehicle;
  if (e.type === 'prop' || e.isProp) return !!(e.body && e.body.isDynamic && e.body.isDynamic());
  return false;
}

function yank(p, e, point) {
  _d.subVectors(p.pos, point);
  _d.y = 0;
  const dist = _d.length() || 1;
  _d.multiplyScalar(1 / dist);
  const k = Math.min(1, dist / 30);
  if (e.type === 'npc' || e.type === 'animal') {
    _v.set(_d.x * (8 + 10 * k), 4 + 3 * k, _d.z * (8 + 10 * k));
    if (e.ragdoll) e.ragdoll({ impulse: _v, duration: 2.5 });
    else if (e.body && e.body.applyImpulse) e.body.applyImpulse(_v.multiplyScalar(60), true);
  } else if (e.type === 'vehicle') {
    const mass = e.def ? e.def.mass || 1500 : 1500;
    _v.set(_d.x * mass * (6 + 8 * k), mass * 2.5, _d.z * mass * (6 + 8 * k));
    e.body.applyImpulse(_v, true);
  } else if (e.body) {
    const mass = e.body.mass ? e.body.mass() : 30;
    _v.set(_d.x * mass * (9 + 9 * k), mass * 5, _d.z * mass * (9 + 9 * k));
    e.body.applyImpulse(_v, true);
  }
  R.pulls++;
}

/** fires the hook → 'attach' | 'yank' | 'miss' */
export function fireGrapple(p) {
  if (!p || !p.alive) return 'miss';
  ensureVisuals();
  const hit = aim(p);
  if (G.audio) G.audio.play('grapple', { pos: p.pos, volume: 0.8 });
  if (!hit || hit.point.distanceTo(p.pos) > GRAPPLE_RANGE) {
    if (hit) R.fx.to.copy(p.pos).addScaledVector(_d.subVectors(hit.point, p.pos).normalize(), GRAPPLE_RANGE);
    R.fx.kind = 'miss';
    R.fx.t = 0;
    R.fx.dur = 0.45;
    G.events.emit('gadget:grapple', { mode: 'miss' });
    return 'miss';
  }
  const e = hit.entity;
  if (yankable(e)) {
    R.fx.to.copy(hit.point);
    R.fx.kind = 'yank';
    R.fx.t = 0;
    R.fx.dur = 0.5;
    yank(p, e, hit.point);
    G.events.emit('gadget:grapple', { mode: 'yank', entity: e });
    return 'yank';
  }
  R.anchor.copy(hit.point);
  R.normal.copy(hit.normal || UP);
  if (!p.setState('grapple')) return 'miss';
  G.events.emit('gadget:grapple', { mode: 'attach', point: R.anchor });
  return 'attach';
}

export const grappleState = {
  canInterrupt: true,
  enter(params, prev, p) {
    ensureVisuals();
    R.mode = 'zip';
    R.t = 0;
    R.stuck = 0;
    R.attached = true;
    R.len = R.anchor.distanceTo(p.pos);
    R.fx.kind = '';
    R.hook.visible = true;
    R.hook.position.copy(R.anchor);
    R.hook.quaternion.setFromUnitVectors(UP, _n.copy(R.normal).multiplyScalar(-1));
    const m = p.motion;
    if (p.grounded) m.vy = Math.max(m.vy || 0, 3);
    if (G.input.setActionLabel) G.input.setActionLabel('jump', { label: '離す', icon: 'close' });
    p._gdAnim = '';
    if (p.character) p.character.setState('grapple');
    if (G.particles) G.particles.emit('spark', R.anchor, { count: 6, normal: R.normal });
    if (G.audio) G.audio.play('hit_metal', { pos: R.anchor, volume: 0.5 });
  },
  exit(next, p) {
    R.attached = false;
    R.hook.visible = false;
    // the rope snaps back to the hand
    R.fx.to.copy(R.anchor);
    R.fx.kind = 'retract';
    R.fx.t = 0;
    R.fx.dur = 0.25;
    if (G.input.setActionLabel) G.input.setActionLabel('jump', null);
    p._gdAnim = '';
    if (p.motion) {
      p.motion.animState = null;
      p.motion.fallSpeed = 0;
      p.motion.fallStartY = p.pos.y;
      p.motion.fallGrace = Math.max(p.motion.fallGrace || 0, 0.8);
    }
    if (p.character && p.character.group) p.character.group.rotation.x = 0;
  },
  fixedUpdate(dt, p) {
    const m = p.motion;
    const input = G.input;
    const can = p.controlEnabled !== false && input.context !== 'menu';
    R.t += dt;
    const gb = input.btn('gadget');
    if (R.mode === 'zip' && gb.down && gb.heldTime > 0.25 && R.t > 0.2) {
      R.mode = 'swing';
      R.len = Math.max(3, R.anchor.distanceTo(p.pos));
    }
    if ((R.mode === 'swing' && !gb.down && R.t > 0.3) || (can && (input.btn('jump').pressed || input.btn('crouch').pressed)) || R.t > 8) {
      // let go with the current velocity (a swing launch)
      if (R.mode === 'swing') m.vy = Math.max(m.vy, m.vy + 3);
      p.setState('foot');
      return;
    }
    _a.set(p.pos.x, p.pos.y + 1.1, p.pos.z);
    _d.subVectors(R.anchor, _a);
    const dist = _d.length();
    if (dist < 0.001) {
      p.setState('foot');
      return;
    }
    _d.multiplyScalar(1 / dist);
    if (R.mode === 'zip') {
      const sp = 32;
      m.vx = damp(m.vx || 0, _d.x * sp, 5, dt);
      m.vy = damp(m.vy || 0, _d.y * sp, 5, dt);
      m.vz = damp(m.vz || 0, _d.z * sp, 5, dt);
      if (dist < 2.2) {
        // arrived: a wall pops the player up over the edge, a floor drops them on it
        if (Math.abs(R.normal.y) < 0.55) {
          m.vy = 9;
          m.vx = -R.normal.x * 3;
          m.vz = -R.normal.z * 3;
        } else {
          m.vy = Math.max(m.vy * 0.2, 2);
          m.vx *= 0.3;
          m.vz *= 0.3;
        }
        p.move(m.vx * dt, m.vy * dt, m.vz * dt, dt);
        p.setState('foot');
        return;
      }
    } else {
      // pendulum: gravity + stick push, then constrain to the rope length
      const g = (CONFIG.GRAVITY || -14.7) * (G.physics && Number.isFinite(G.physics.gravityScale) ? G.physics.gravityScale : 1);
      m.vy += g * dt;
      if (can) {
        const s = input.move;
        const y = G.cameraRig ? G.cameraRig.yaw : p.yaw;
        m.vx += (Math.sin(y) * s.y - Math.cos(y) * s.x) * 9 * dt;
        m.vz += (Math.cos(y) * s.y + Math.sin(y) * s.x) * 9 * dt;
      }
      _v.set(_a.x + m.vx * dt, _a.y + m.vy * dt, _a.z + m.vz * dt);
      _n.subVectors(_v, R.anchor);
      const l = _n.length();
      if (l > R.len) {
        _n.multiplyScalar(1 / l);
        const radial = m.vx * _n.x + m.vy * _n.y + m.vz * _n.z;
        if (radial > 0) {
          m.vx -= radial * _n.x;
          m.vy -= radial * _n.y;
          m.vz -= radial * _n.z;
        }
        // positional correction back onto the sphere
        const c = (l - R.len) / dt;
        m.vx -= _n.x * c * 0.5;
        m.vy -= _n.y * c * 0.5;
        m.vz -= _n.z * c * 0.5;
      }
      m.vx *= 1 - 0.05 * dt;
      m.vz *= 1 - 0.05 * dt;
    }
    p.move(m.vx * dt, m.vy * dt, m.vz * dt, dt);
    if (m.blocked) {
      R.stuck += dt;
      if (R.stuck > 0.6) {
        p.setState('foot');
        return;
      }
    } else R.stuck = 0;
    m.fallSpeed = 0;
    m.fallStartY = p.pos.y;
    const hv = Math.hypot(m.vx, m.vz);
    if (hv > 1) p.yaw = Math.atan2(m.vx, m.vz);
  },
  update(dt, p) {
    if (p.character && p._gdAnim !== 'grapple') {
      p._gdAnim = 'grapple';
      p.character.setState('grapple');
    }
    drawRope(handPos(p, _hand), R.anchor);
  },
};

/** per-frame rope animation outside the state (miss / yank / retract) */
export function tickGrappleFx(dt) {
  const f = R.fx;
  if (!f.kind || !R.rope) return;
  const p = G.player;
  f.t += dt;
  if (!p || f.t >= f.dur) {
    f.kind = '';
    R.rope.visible = false;
    if (!R.attached) R.hook.visible = false;
    return;
  }
  const k = f.t / f.dur;
  // out then back (retract: only back)
  const reach = f.kind === 'retract' ? 1 - k : k < 0.4 ? k / 0.4 : 1 - (k - 0.4) / 0.6;
  handPos(p, _hand);
  _v.lerpVectors(_hand, f.to, Math.max(0, Math.min(1, reach)));
  drawRope(_hand, _v);
  R.hook.visible = true;
  R.hook.position.copy(_v);
}

export function grappleStats() {
  return { attached: R.attached, mode: R.mode, len: +R.len.toFixed(2), t: +R.t.toFixed(2), pulls: R.pulls, anchor: { x: +R.anchor.x.toFixed(2), y: +R.anchor.y.toFixed(2), z: +R.anchor.z.toFixed(2) } };
}

/** test helper: attach to a world point directly */
export function grappleTo(p, point, normal) {
  ensureVisuals();
  R.anchor.set(point.x, point.y, point.z);
  if (normal) R.normal.set(normal.x, normal.y, normal.z);
  else R.normal.set(0, 0, 1);
  return p.setState('grapple');
}
