// MUGEN CITY — player ragdoll (module `player`, helper of player.js).
//
// A knock-down is ONE dynamic capsule (group RAGDOLL: terrain, buildings, vehicles, props) that
// tumbles with the hit's velocity; the character group follows the body's full rotation while
// the character plays its flailing 'ragdoll' state (tumble from the body's spin / speed). The
// kinematic controller capsule is disabled meanwhile. When the body comes to rest the player gets
// up ('getUp' one-shot, lying-on-the-back orientation from the body axis). Death keeps the body
// until the respawn.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { C, S, T, knock, setAnim, waterAt, terrainAt, groundAt, clamp } from './player_shared.js';
import { placeBody, applyShape } from './player_move.js';

const R = {
  body: null,
  t: 0,
  duration: 2,
  rest: 0,
  centerY: 0.9,
  pos: new THREE.Vector3(),
  quat: new THREE.Quaternion(),
  lin: new THREE.Vector3(),
  ang: new THREE.Vector3(),
  water: 0,
};
export const ragdollState = R;

const _t = { x: 0, y: 0, z: 0 };
const _q = { x: 0, y: 0, z: 0, w: 1 };
const _v = { x: 0, y: 0, z: 0 };
const castOpts = { groups: 0, excludeBody: null };

/** ragdollActive() → the dynamic body exists */
export function ragdollActive() {
  return !!(R.body && R.body.isValid && R.body.isValid());
}

/**
 * startRagdoll(p, impulse (velocity change m/s), duration) — spawns (or re-kicks) the body.
 */
export function startRagdoll(p, impulse, duration) {
  const P = G.physics;
  const RA = P.RAPIER;
  const sc = p.scale;
  R.t = 0;
  R.rest = 0;
  R.water = 0;
  R.duration = duration > 0 ? duration : 2;
  R.centerY = 0.88 * sc;
  if (!ragdollActive()) {
    const desc = RA.ColliderDesc.capsule(0.55 * sc, 0.24 * sc).setFriction(0.9).setRestitution(0.05);
    T.q1.setFromAxisAngle(T.v1.set(0, 1, 0), p.yaw);
    _q.x = T.q1.x;
    _q.y = T.q1.y;
    _q.z = T.q1.z;
    _q.w = T.q1.w;
    _t.x = p.pos.x;
    _t.y = p.pos.y + R.centerY + 0.02;
    _t.z = p.pos.z;
    R.body = P.addBody({
      type: 'dynamic',
      pos: _t,
      rot: _q,
      colliders: [desc],
      mass: 70 * sc * sc * sc,
      linearDamping: 0.12,
      angularDamping: 1.1,
      ccd: true,
      canSleep: false,
      groups: 'RAGDOLL',
      entity: p,
    });
    // inherit the current motion
    _v.x = p.velocity.x;
    _v.y = Math.max(-30, p.velocity.y);
    _v.z = p.velocity.z;
    R.body.setLinvel(_v, true);
  }
  if (S.collider) S.collider.setEnabled(false);
  const b = R.body;
  const lv = b.linvel(_v);
  _v.x = lv.x + (impulse ? impulse.x : 0);
  _v.y = lv.y + (impulse ? impulse.y : 0);
  _v.z = lv.z + (impulse ? impulse.z : 0);
  b.setLinvel(_v, true);
  // tumble about the horizontal axis across the push (+ a little twist)
  const ix = impulse ? impulse.x : 0;
  const iz = impulse ? impulse.z : 0;
  const il = Math.hypot(ix, iz);
  const spin = Math.min(9, 1.2 + il * 0.55);
  const av = b.angvel(_t);
  if (il > 0.1) {
    _t.x = av.x + (iz / il) * spin;
    _t.y = av.y + (Math.random() - 0.5) * 2.5;
    _t.z = av.z - (ix / il) * spin;
  } else {
    _t.x = av.x + (Math.random() - 0.5) * 3;
    _t.y = av.y + (Math.random() - 0.5) * 2;
    _t.z = av.z + (Math.random() - 0.5) * 3;
  }
  b.setAngvel(_t, true);
  readBody();
  const ch = p.character;
  if (ch) {
    setAnim('ragdoll', 0.06);
    ch.setParams({ tumble: 1, velocity: R.lin });
  }
}

function readBody() {
  const b = R.body;
  const t = b.translation(_t);
  R.pos.set(t.x, t.y, t.z);
  const q = b.rotation(_q);
  R.quat.set(q.x, q.y, q.z, q.w);
  const lv = b.linvel(_v);
  R.lin.set(lv.x, lv.y, lv.z);
  const av = b.angvel(_v);
  R.ang.set(av.x, av.y, av.z);
}

/** removes the body (no get-up) */
export function removeRagdoll() {
  if (R.body) {
    try {
      G.physics.remove(R.body);
    } catch (_) {
      /* already gone */
    }
  }
  R.body = null;
}

/**
 * ragdollTick(p, dt, dead) → 'rest' when the body lies still long enough (and the player may
 * get up), 'water' when it floats in deep water, else null. Keeps p.pos / velocity in sync.
 */
export function ragdollTick(p, dt, dead) {
  if (!ragdollActive()) return 'rest';
  const b = R.body;
  G.physics.keepInWorld(b);
  readBody();
  R.t += dt;
  // never under the terrain
  const terrain = terrainAt(R.pos.x, R.pos.z);
  if (Number.isFinite(terrain) && R.pos.y < terrain - 0.6) {
    _t.x = R.pos.x;
    _t.y = terrain + 0.6;
    _t.z = R.pos.z;
    b.setTranslation(_t, true);
    _v.x = R.lin.x * 0.3;
    _v.y = Math.max(0, R.lin.y);
    _v.z = R.lin.z * 0.3;
    b.setLinvel(_v, true);
    R.pos.y = _t.y;
  }
  // water: buoyancy + drag
  const wl = waterAt(R.pos.x, R.pos.z);
  if (Number.isFinite(wl) && R.pos.y < wl + 0.1) {
    const sub = clamp((wl + 0.1 - R.pos.y) / 0.5, 0, 1);
    const m = b.mass();
    _v.x = -R.lin.x * 2.5 * m * dt * sub;
    _v.y = (-C.GRAVITY * 1.25 * sub - R.lin.y * 2) * m * dt;
    _v.z = -R.lin.z * 2.5 * m * dt * sub;
    b.applyImpulse(_v, true);
    const gnd = terrainAt(R.pos.x, R.pos.z);
    if (!Number.isFinite(gnd) || wl - gnd > C.SWIM_ENTER * p.scale) R.water += dt;
  } else R.water = 0;
  p.pos.set(R.pos.x, R.pos.y - R.centerY * 0.35, R.pos.z);
  p.velocity.copy(R.lin);
  const speed = R.lin.length();
  const spin = R.ang.length();
  if (speed < 0.7 && spin < 1.2) R.rest += dt;
  else R.rest = 0;
  const ch = p.character;
  if (ch) ch.setParams({ tumble: clamp(speed / 7 + spin / 8, 0, 1) * (dead && R.t > 1.5 ? 0.2 : 1), velocity: R.lin });
  if (R.water > 0.8 && !dead) return 'water';
  if (!dead && R.t >= R.duration && (R.rest > 0.35 || R.t > R.duration + 5)) return 'rest';
  return null;
}

/** places the character group on the body (call every frame while ragdolling) */
export function ragdollVisual(p) {
  const ch = p.character;
  if (!ch || !ragdollActive()) return;
  const b = R.body;
  const t = b.translation(_t);
  const q = b.rotation(_q);
  T.q2.set(q.x, q.y, q.z, q.w);
  T.v3.set(0, -R.centerY, 0).applyQuaternion(T.q2);
  ch.group.position.set(t.x + T.v3.x, t.y + T.v3.y, t.z + T.v3.z);
  ch.group.quaternion.copy(T.q2);
  p.renderPos.copy(ch.group.position);
}

/**
 * endRagdoll(p) — removes the body, stands the controller up where the body lies and plays
 * the get-up (the caller switches the state). Returns the getting-up time (s).
 */
export function endRagdoll(p, silent) {
  let x = p.pos.x;
  let y = p.pos.y;
  let z = p.pos.z;
  let yaw = p.yaw;
  if (ragdollActive()) {
    readBody();
    x = R.pos.x;
    z = R.pos.z;
    // head direction = body +Y; the get-up starts lying on the back with the head towards -Z
    T.v1.set(0, 1, 0).applyQuaternion(R.quat);
    const hl = Math.hypot(T.v1.x, T.v1.z);
    if (hl > 0.3) yaw = Math.atan2(-T.v1.x, -T.v1.z);
    // ground under the body
    castOpts.groups = S.queryGroups;
    castOpts.excludeBody = R.body;
    T.v2.set(x, R.pos.y + 0.6, z);
    const hit = G.physics.raycast(T.v2, { x: 0, y: -1, z: 0 }, 3.5, castOpts);
    if (hit) y = hit.point.y;
    else {
      const g = groundAt(x, z);
      y = Number.isFinite(g) ? g : R.pos.y - 0.3;
    }
    // floating in deep water: hand over at swimming depth, never on the sea bed far below
    const wl = waterAt(x, z);
    const swimY = wl - C.SWIM_DEPTH * p.scale;
    if (Number.isFinite(wl) && y < swimY) y = Math.min(swimY, Math.max(y, R.pos.y - 0.3, wl - 3 * p.scale));
  }
  removeRagdoll();
  const ch = p.character;
  if (ch) {
    ch.group.quaternion.identity();
    ch.group.rotation.set(0, yaw, 0);
  }
  p.pos.set(x, y, z);
  p.yaw = yaw;
  p.velocity.set(0, 0, 0);
  S.vx = S.vy = S.vz = 0;
  S.speed = 0;
  S.airTime = 0;
  S.fallSpeed = 0;
  S.fallStartY = y;
  if (S.collider) S.collider.setEnabled(true);
  S.shapeCrouch = false;
  p.crouching = false;
  applyShape(p);
  placeBody(p);
  knock.set(0, 0, 0);
  if (ch) {
    setAnim('idle', 0);
    if (!silent) ch.playOneShot('getUp');
  }
  return silent ? 0 : 1.05;
}
