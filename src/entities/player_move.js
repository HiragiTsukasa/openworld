// MUGEN CITY — player locomotion (module `player`, helper of player.js).
//
// Kinematic capsule driven by Rapier's KinematicCharacterController:
// * sweep(): one collision-aware move + world limit + "never under the terrain" safety net +
//   ground / platform detection (moving vehicles carry the player: the feet are stored in the
//   platform's local frame and re-projected after every physics step → car surfing).
// * foot: analog walk → run → sprint (stamina), smooth acceleration / turning, strafing while
//   aiming, crouch (lower capsule + ceiling check), coyote time + buffered, variable-height
//   jump, air control, slope sliding, landing (roll / hard landing / fall damage / ragdoll),
//   automatic vault and mantle (shape / ray probes: wall ahead + free ledge above), footsteps,
//   bumping NPCs, being hit or pushed by vehicles.
// * swim: surface swimming with waves, diving with oxygen, climbing out onto ledges / boats.
// * climb: kinematic vault / mantle path (also onto moving vehicles).

import { G } from '../core/game.js';
import { C, S, T, DOWN, knock, lastSafe, emitStimulus, angleTo, wrap, damp, clamp, smooth, groundAt, terrainAt, waterAt, setAnim, setting } from './player_shared.js';

const _move = { x: 0, y: 0, z: 0 };
const _out = { x: 0, y: 0, z: 0 };
const _cur = { x: 0, y: 0, z: 0 };
const _bodyPos = { x: 0, y: 0, z: 0 };
const _bodyRot = { x: 0, y: 0, z: 0, w: 1 };
const _pv = { x: 0, y: 0, z: 0 };
const castOpts = { groups: 0, excludeBody: null };
const overlapOpts = { groups: 0, excludeBody: null };
let overlapHit = false;
const overlapCb = () => {
  overlapHit = true;
  return false;
};

/** reusable ledge description filled by probeLedge() */
export const ledge = {
  kind: 'mantle', // 'vault' | 'mantle'
  h: 0,
  wx: 0, wz: 0, // wall contact point
  nx: 0, nz: 0, // wall normal (towards the player)
  topX: 0, topY: 0, topZ: 0,
  landX: 0, landY: 0, landZ: 0,
  body: null,
  entity: null,
};

// ---------------------------------------------------------------------------------------------
// capsule shape
// ---------------------------------------------------------------------------------------------

/** applyShape(p) — capsule from scale + crouch; the body origin stays at feet + centerY */
export function applyShape(p) {
  const col = S.collider;
  if (!col) return;
  const sc = p.scale;
  const r = C.RADIUS * sc;
  const hStand = C.HEIGHT * sc;
  const h = (S.shapeCrouch ? C.CROUCH_HEIGHT : C.HEIGHT) * sc;
  const half = Math.max(0.01, h / 2 - r);
  const center = hStand / 2;
  // keep the body at feet + centerY: when the scale changes, move the body so the feet stay put
  if (Math.abs(center - S.centerY) > 1e-6 && p.body) {
    const cur = p.body.translation(_cur);
    cur.y += center - S.centerY;
    p.body.setTranslation(cur, true);
    p.body.setNextKinematicTranslation(cur);
    syncColliders();
  }
  S.centerY = center;
  col.setRadius(r);
  col.setHalfHeight(half);
  _move.x = 0;
  _move.y = h / 2 - center;
  _move.z = 0;
  col.setTranslationWrtParent(_move);
  S.shapeScale = sc;
  const ctl = S.controller;
  if (ctl) {
    ctl.enableAutostep(C.STEP * sc, 0.15 * sc, false);
    ctl.enableSnapToGround(C.SNAP * Math.max(1, sc));
  }
}

/** canStand(p) → true when a standing capsule fits (ceiling check) */
export function canStand(p) {
  const sc = p.scale;
  const r = C.RADIUS * sc;
  overlapOpts.groups = S.queryGroups;
  overlapOpts.excludeBody = p.body;
  overlapHit = false;
  T.v1.set(p.pos.x, p.pos.y + C.HEIGHT * sc - r, p.pos.z);
  G.physics.overlapSphere(T.v1, r - 0.04, overlapCb, overlapOpts);
  if (!overlapHit) {
    T.v1.y = p.pos.y + C.HEIGHT * sc * 0.62;
    G.physics.overlapSphere(T.v1, r - 0.04, overlapCb, overlapOpts);
  }
  return !overlapHit;
}

export function setCrouch(p, on) {
  if (on === p.crouching) return true;
  if (!on && !canStand(p)) return false;
  p.crouching = on;
  S.shapeCrouch = on;
  applyShape(p);
  return true;
}

/** places the kinematic body so the feet are at p.pos */
export function placeBody(p) {
  if (!p.body) return;
  _cur.x = p.pos.x;
  _cur.y = p.pos.y + S.centerY + C.SKIN;
  _cur.z = p.pos.z;
  p.body.setTranslation(_cur, true);
  p.body.setNextKinematicTranslation(_cur);
  syncColliders();
}

/** moves the capsule collider with its body right away (Rapier syncs colliders only in step) */
function syncColliders() {
  const w = G.physics.world;
  if (w && typeof w.propagateModifiedBodyPositionsToColliders === 'function') w.propagateModifiedBodyPositionsToColliders();
}

// ---------------------------------------------------------------------------------------------
// sweep
// ---------------------------------------------------------------------------------------------

/** downward speed (m/s) used to keep contact while standing on an edge the KCC does not report */
const EDGE_PRESS = 1.5;

/**
 * supportBelow(p, x, bodyY, z, tol) → true when a collider lies within `tol` m under the feet of
 * a capsule whose body is at (x, bodyY, z): a slim sphere swept down from the lower hemisphere.
 */
function supportBelow(p, x, bodyY, z, tol) {
  const P = G.physics;
  if (!P || !P.spherecast) return false;
  const sc = p.scale;
  const r = C.RADIUS * sc;
  const rr = r * 0.8;
  const lift = C.SKIN + r; // hemisphere centre above the feet
  const feet = bodyY - S.centerY - C.SKIN;
  castOpts.groups = S.queryGroups;
  castOpts.excludeBody = p.body;
  T.v1.set(x, feet + lift, z);
  const hit = P.spherecast(T.v1, DOWN, rr, lift - rr + tol, castOpts);
  return !!hit && hit.normal.y > 0.35;
}

/** KCC filter: ignores the colliders of the carried object */
function notCarried(c) {
  const b = c.parent();
  return !b || b !== S.carryBody;
}

/**
 * sweep(p, dx, dy, dz, dt) → wasGrounded. Moves the capsule by a displacement (m) for one tick
 * with collisions, updates pos / grounded / velocity / ground normal / platform.
 */
export function sweep(p, dx, dy, dz, dt) {
  const body = p.body;
  const col = S.collider;
  const cur = body.translation(_cur);
  // resting on a collider edge (kerb lip) the KCC may report no ground: keep pressing down a
  // little so the blocked test below still sees the support, and drops off when it ends
  // (built-in on-foot states only: custom states own their vertical motion)
  const onFoot = p.state === 'foot' || p.state === 'busted';
  if (S.edgeGround && onFoot && dy <= 0 && dy > -EDGE_PRESS * dt) dy = -EDGE_PRESS * dt;
  _move.x = dx;
  _move.y = dy;
  _move.z = dz;
  const ctl = S.controller;
  ctl.computeColliderMovement(col, _move, G.physics.RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, S.queryGroups, S.carryBody ? notCarried : undefined);
  const m = ctl.computedMovement(_out);
  const wasGrounded = p.grounded;
  const kccGrounded = ctl.computedGrounded();
  let grounded = kccGrounded;
  if (!grounded && dy < 0 && m.y > dy * 0.15) {
    // (a) asked to move down, (almost) nothing achieved, no ground reported: the capsule rests on
    // an edge. Gravity must not pile up (a stale -60 m/s became a deadly 'landing'); a few
    // blocked ticks count as ground.
    S.downBlocked++;
    const vyGot = m.y < 0 ? m.y / dt : 0;
    if (S.vy < vyGot) S.vy = vyGot;
    if (S.downBlocked >= 6) grounded = true;
  } else S.downBlocked = 0;
  if (!grounded && onFoot && wasGrounded && dy <= 0 && supportBelow(p, cur.x + m.x, cur.y + m.y, cur.z + m.z, 0.2 * p.scale)) {
    // (c) was standing and solid ground is still within 20 cm under the feet: stay grounded (the
    // edge press above lowers the capsule onto it)
    grounded = true;
  }
  S.edgeGround = grounded && !kccGrounded;
  let nx = cur.x + m.x;
  let ny = cur.y + m.y;
  let nz = cur.z + m.z;
  const L = C.LIMIT;
  if (nx > L) nx = L;
  else if (nx < -L) nx = -L;
  if (nz > L) nz = L;
  else if (nz < -L) nz = -L;
  // blocked horizontally (for vault / mantle / push probes)
  const want = dx * dx + dz * dz;
  const got = m.x * m.x + m.z * m.z;
  S.blocked = want > 1e-6 && got < want * 0.25;
  S.pushing = null;
  if (S.blocked) {
    const n = ctl.numComputedCollisions();
    for (let i = 0; i < n; i++) {
      const c = ctl.computedCollision(i);
      const other = c && c.collider;
      const ob = other && other.parent();
      if (ob && ob.isDynamic()) {
        S.pushing = ob;
        break;
      }
    }
  }
  // analytic floor as a safety net: before chunk colliders exist, or after falling through
  const centre = S.centerY + C.SKIN;
  let feet = ny - centre;
  const ground = groundAt(nx, nz);
  const terrain = terrainAt(nx, nz);
  if (Number.isFinite(ground) || Number.isFinite(terrain)) {
    const chunks = G.chunks;
    const ready = !(chunks && chunks.isReady) || chunks.isReady(nx, nz);
    if (!ready) {
      const floor = Number.isFinite(ground) && feet >= ground - 1.5 ? ground : Number.isFinite(terrain) ? terrain : ground;
      if (feet < floor) {
        ny = floor + centre;
        feet = floor;
        grounded = true;
      }
    } else {
      const floor = Number.isFinite(terrain) ? terrain : ground;
      if (feet < floor - 1.2) {
        // fell through the world: back to the last safe spot (or onto the surface)
        if (lastSafe.valid && Math.hypot(lastSafe.x - nx, lastSafe.z - nz) < 80) {
          nx = lastSafe.x;
          nz = lastSafe.z;
          ny = lastSafe.y + centre + 0.05;
        } else {
          const g = Number.isFinite(ground) && ground > floor - 0.5 ? ground : floor;
          ny = g + centre + 0.05;
        }
        feet = ny - centre;
        S.vy = 0;
        S.fallSpeed = 0;
        grounded = true;
        G.debug.log && G.debug.log('player', 'safety net: restored above ground');
      }
    }
  } else if (ny < -300) {
    const sp = p._spawnPoint();
    nx = sp.x;
    nz = sp.z;
    ny = (Number.isFinite(sp.y) ? sp.y : 0) + centre;
    grounded = true;
  }
  p.velocity.set((nx - cur.x) / dt, (ny - cur.y) / dt, (nz - cur.z) / dt);
  // bumped the head
  if (dy > 0 && m.y < dy * 0.5) S.vy = Math.min(S.vy, 0);
  _cur.x = nx;
  _cur.y = ny;
  _cur.z = nz;
  body.setNextKinematicTranslation(_cur);
  p.pos.set(nx, ny - centre, nz);
  p.grounded = grounded;
  // ground probe: normal + moving platform under the feet
  S.groundBody = null;
  S.groundEntity = null;
  S.groundNormal.set(0, 1, 0);
  if (grounded) {
    castOpts.groups = S.queryGroups;
    castOpts.excludeBody = body;
    T.v1.set(nx, ny, nz);
    const hit = G.physics.raycast(T.v1, DOWN, centre + 0.35 * p.scale, castOpts);
    if (hit) {
      S.groundNormal.copy(hit.normal);
      const hb = hit.body;
      if (hb && !hb.isFixed()) {
        S.groundBody = hb;
        S.groundEntity = hit.entity || null;
      }
    }
  }
  return wasGrounded;
}

// ---------------------------------------------------------------------------------------------
// moving platforms
// ---------------------------------------------------------------------------------------------

const platLocal = { x: 0, y: 0, z: 0 };
let platYaw = 0;

function bodyYaw(q) {
  // yaw of a quaternion (rotation about +Y of its forward vector)
  const fx = 2 * (q.x * q.z + q.w * q.y);
  const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return Math.atan2(fx, fz);
}

/** remembers where the feet are in the frame of the body carrying the player (call after sweep) */
export function attachPlatform(p) {
  const b = S.groundBody;
  if (!b || !b.isValid || !b.isValid() || p.state !== 'foot') {
    S.platform = null;
    return;
  }
  S.platform = b;
  S.lastPlatform = b;
  const t = b.translation(_bodyPos);
  const q = b.rotation(_bodyRot);
  T.q1.set(q.x, q.y, q.z, q.w).invert();
  T.v1.set(p.pos.x - t.x, p.pos.y - t.y, p.pos.z - t.z).applyQuaternion(T.q1);
  platLocal.x = T.v1.x;
  platLocal.y = T.v1.y;
  platLocal.z = T.v1.z;
  platYaw = bodyYaw(q);
  const v = b.velocityAtPoint(p.pos, _pv);
  const e = S.groundEntity;
  if (e && e.type === 'vehicle' && e.mode && e.mode !== 'physics' && e.velocity) S.platformVel.copy(e.velocity);
  else S.platformVel.set(v.x, v.y, v.z);
}

/** postPhysics: re-projects the feet from the platform frame (the platform has moved) */
export function followPlatform(p) {
  const b = S.platform;
  if (!b) return;
  if (!b.isValid || !b.isValid()) {
    S.platform = null;
    return;
  }
  const t = b.translation(_bodyPos);
  const q = b.rotation(_bodyRot);
  T.q1.set(q.x, q.y, q.z, q.w);
  T.v1.set(platLocal.x, platLocal.y, platLocal.z).applyQuaternion(T.q1);
  const dx = t.x + T.v1.x - p.pos.x;
  const dy = t.y + T.v1.y - p.pos.y;
  const dz = t.z + T.v1.z - p.pos.z;
  if (dx * dx + dy * dy + dz * dz > 9 || !Number.isFinite(dx + dy + dz)) {
    S.platform = null;
    return;
  }
  const dyaw = wrap(bodyYaw(q) - platYaw);
  p.pos.x += dx;
  p.pos.y += dy;
  p.pos.z += dz;
  if (Math.abs(dyaw) < 1) p.yaw += dyaw;
  placeBody(p);
}

// ---------------------------------------------------------------------------------------------
// ledge probes (vault / mantle)
// ---------------------------------------------------------------------------------------------

function blockedAt(x, y, z, r, p) {
  overlapOpts.groups = S.queryGroups;
  overlapOpts.excludeBody = p.body;
  overlapHit = false;
  T.v4.set(x, y, z);
  G.physics.overlapSphere(T.v4, r, overlapCb, overlapOpts);
  return overlapHit;
}

/**
 * probeLedge(p, dirX, dirZ, {maxH, vehicles, auto, fromY}) → ledge | null. Looks for a wall in
 * front of the player (sphere casts at knee / chest height), then for a walkable top within reach
 * and room to stand on it; low and thin obstacles become vaults.
 */
export function probeLedge(p, dirX, dirZ, opts) {
  const sc = p.scale;
  const r = C.RADIUS * sc;
  const maxH = (opts.maxH || C.MANTLE_MAX) * sc;
  const P = G.physics;
  const GR = P.GROUPS;
  const groups = GR.TERRAIN | GR.STATIC | GR.PROP | (opts.vehicles ? GR.VEHICLE : 0);
  castOpts.groups = groups;
  castOpts.excludeBody = p.body;
  const baseY = Number.isFinite(opts.fromY) ? opts.fromY : p.pos.y;
  const dl = Math.hypot(dirX, dirZ);
  if (dl < 1e-4) return null;
  const dx = dirX / dl;
  const dz = dirZ / dl;
  T.v2.set(dx, 0, dz);
  let hit = null;
  const heights = opts.auto ? 1 : maxH > 1.5 * sc ? 3 : 2;
  for (let k = 0; k < heights && !hit; k++) {
    const hy = k === 0 ? 0.5 : k === 1 ? 1.05 : 1.55;
    T.v1.set(p.pos.x, baseY + hy * sc, p.pos.z);
    const h = P.spherecast(T.v1, T.v2, 0.2 * sc, r + (opts.reach || 0.7) * sc, castOpts);
    if (h && Math.abs(h.normal.y) < 0.6) hit = h;
  }
  if (!hit) return null;
  let nx = hit.normal.x;
  let nz = hit.normal.z;
  const nl = Math.hypot(nx, nz);
  if (nl < 1e-3) return null;
  nx /= nl;
  nz /= nl;
  if (-(nx * dx + nz * dz) < 0.5) return null; // not facing the wall
  const hb = hit.body;
  const ent = hit.entity || null;
  if (hb && hb.isDynamic()) {
    // light dynamic props are pushed, not climbed; vehicles only when allowed
    const isVeh = ent && ent.type === 'vehicle';
    if (!isVeh || !opts.vehicles) return null;
  }
  const wx = hit.point.x;
  const wz = hit.point.z;
  // walkable top: ray down from above the reach just behind the wall face
  const tx = wx - nx * 0.3 * sc;
  const tz = wz - nz * 0.3 * sc;
  T.v1.set(tx, baseY + maxH + 0.35 * sc, tz);
  const down = P.raycast(T.v1, DOWN, maxH + 0.25 * sc, castOpts);
  if (!down || down.distance < 0.03 || down.normal.y < 0.72) return null;
  const ly = down.point.y;
  const h = ly - baseY;
  if (h < C.VAULT_MIN * sc || h > maxH) return null;
  const topBody = down.body && !down.body.isFixed() ? down.body : null;
  const topEnt = down.entity || null;
  // headroom where the body rises next to the wall, and room to stand / crouch on top
  const sx = wx + nx * (r + 0.05);
  const sz = wz + nz * (r + 0.05);
  if (blockedAt(sx, ly + r + 0.25 * sc, sz, r * 0.9, p)) return null;
  const ox = wx - nx * (r + 0.12 * sc);
  const oz = wz - nz * (r + 0.12 * sc);
  if (blockedAt(ox, ly + r + 0.06 * sc, oz, r * 0.92, p)) return null;
  ledge.kind = 'mantle';
  ledge.h = h;
  ledge.wx = wx;
  ledge.wz = wz;
  ledge.nx = nx;
  ledge.nz = nz;
  ledge.topX = ox;
  ledge.topY = ly;
  ledge.topZ = oz;
  ledge.landX = ox;
  ledge.landY = ly;
  ledge.landZ = oz;
  ledge.body = topBody;
  ledge.entity = topEnt;
  const standRoom = !blockedAt(ox, ly + C.HEIGHT * sc - r, oz, r * 0.92, p);
  // vault: low and thin → the ground drops again within ~1.1 m behind the wall face
  if (h <= C.VAULT_MAX * sc && !topBody && opts.allowVault !== false) {
    for (let d = 0.3; d <= 1.15; d += 0.25) {
      const fx = wx - nx * d * sc;
      const fz = wz - nz * d * sc;
      T.v1.set(fx, ly + 0.25 * sc, fz);
      const f = P.raycast(T.v1, DOWN, 0.55 * sc, castOpts);
      if (f && f.normal.y > 0.6) continue; // still on top of the obstacle
      // far side: land beyond it
      const lx = wx - nx * (d + r + 0.35 * sc);
      const lz = wz - nz * (d + r + 0.35 * sc);
      T.v1.set(lx, ly + 0.3 * sc, lz);
      const g = P.raycast(T.v1, DOWN, 8 * sc, castOpts);
      const gy = g ? g.point.y : ly - 1;
      if (blockedAt(lx, Math.max(gy, ly - 0.5) + 0.9 * sc, lz, r * 0.9, p)) break;
      if (blockedAt((lx + ox) / 2, ly + 0.55 * sc, (lz + oz) / 2, r * 0.8, p)) break;
      ledge.kind = 'vault';
      ledge.landX = lx;
      ledge.landY = gy;
      ledge.landZ = lz;
      return ledge;
    }
  }
  if (!standRoom && h > 1.0 * sc) return null; // no ducking onto high ledges
  return ledge;
}

// ---------------------------------------------------------------------------------------------
// climb (vault / mantle) path
// ---------------------------------------------------------------------------------------------

const climb = {
  kind: 'mantle',
  t: 0,
  dur: 0.6,
  x0: 0, y0: 0, z0: 0,
  wx: 0, wz: 0, // body next to the wall
  topX: 0, topY: 0, topZ: 0,
  landX: 0, landY: 0, landZ: 0,
  yaw: 0,
  body: null,
  local: false,
  speed: 0,
  fromWater: false,
};

function toLocal(body, x, y, z, out) {
  const t = body.translation(_bodyPos);
  const q = body.rotation(_bodyRot);
  T.q2.set(q.x, q.y, q.z, q.w).invert();
  T.v3.set(x - t.x, y - t.y, z - t.z).applyQuaternion(T.q2);
  out.x = T.v3.x;
  out.y = T.v3.y;
  out.z = T.v3.z;
}

const _l = { x: 0, y: 0, z: 0 };

/** startClimb(p, ledge) — enters the 'climb' state along the probed ledge */
export function startClimb(p, L, fromWater) {
  const sc = p.scale;
  const r = C.RADIUS * sc;
  climb.kind = L.kind;
  climb.t = 0;
  climb.fromWater = !!fromWater;
  climb.x0 = p.pos.x;
  climb.y0 = p.pos.y;
  climb.z0 = p.pos.z;
  climb.wx = L.wx + L.nx * (r + 0.04);
  climb.wz = L.wz + L.nz * (r + 0.04);
  climb.topX = L.topX;
  climb.topY = L.topY;
  climb.topZ = L.topZ;
  climb.landX = L.landX;
  climb.landY = L.landY;
  climb.landZ = L.landZ;
  climb.yaw = Math.atan2(-L.nx, -L.nz);
  const hs = Math.hypot(S.vx, S.vz);
  climb.speed = Math.max(S.speed, hs);
  const h = L.h / sc;
  if (L.kind === 'vault') climb.dur = clamp(1.9 / Math.max(3.5, climb.speed), 0.42, 0.62);
  else climb.dur = h < 1.25 ? 0.42 + h * 0.12 : 0.55 + h * 0.24;
  // moving platform: keep the path in its frame
  climb.body = L.body && L.body.isValid && L.body.isValid() ? L.body : null;
  climb.local = !!climb.body;
  if (climb.local) {
    const b = climb.body;
    toLocal(b, climb.x0, climb.y0, climb.z0, _l);
    climb.x0 = _l.x; climb.y0 = _l.y; climb.z0 = _l.z;
    toLocal(b, climb.wx, climb.y0, climb.wz, _l);
    climb.wx = _l.x; climb.wz = _l.z;
    toLocal(b, climb.topX, climb.topY, climb.topZ, _l);
    climb.topX = _l.x; climb.topY = _l.y; climb.topZ = _l.z;
    climb.landX = climb.topX; climb.landY = climb.topY; climb.landZ = climb.topZ;
  }
  p.setState('climb', { kind: L.kind, height: L.h });
  return true;
}

export function climbEnter(p) {
  S.vx = S.vz = 0;
  S.vy = 0;
  S.platform = null;
  p.grounded = false;
  if (p.crouching) setCrouch(p, false) || (p.crouching = false);
  const ch = p.character;
  if (!ch) return;
  if (climb.kind === 'vault') {
    setAnim('run', 0.08);
    ch.playOneShot('vault', { duration: climb.dur + 0.15 });
  } else if ((climb.topY - climb.y0) / p.scale < 1.25 && !climb.fromWater) {
    setAnim('climb', 0.1);
    ch.playOneShot('vault', { duration: climb.dur + 0.1 });
  } else setAnim('climb', 0.1);
  if (G.audio) G.audio.play(climb.kind === 'vault' ? 'whoosh' : 'footstep_concrete', { pos: p.pos, volume: 0.5 });
}

export function climbTick(p, dt) {
  climb.t += dt / climb.dur;
  const t = climb.t > 1 ? 1 : climb.t;
  let x;
  let y;
  let z;
  if (climb.kind === 'vault') {
    const u = smooth(t);
    x = climb.x0 + (climb.landX - climb.x0) * u;
    z = climb.z0 + (climb.landZ - climb.z0) * u;
    // the body clears the top; it may drop to a lower ground (falls the rest as usual)
    const base = climb.y0 + (Math.max(climb.landY, climb.y0 - 0.2) - climb.y0) * t;
    const clear = climb.topY + 0.18 * p.scale - base;
    y = base + Math.max(0, clear) * Math.sin(Math.PI * Math.min(1, t * 1.15));
  } else {
    // rise along the wall, then step forward onto the top
    const u1 = smooth(t / 0.68);
    const u2 = smooth((t - 0.52) / 0.48);
    const hx = climb.x0 + (climb.wx - climb.x0) * smooth(t / 0.3);
    const hz = climb.z0 + (climb.wz - climb.z0) * smooth(t / 0.3);
    x = hx + (climb.topX - hx) * u2;
    z = hz + (climb.topZ - hz) * u2;
    y = climb.y0 + (climb.topY + 0.04 * p.scale - climb.y0) * u1;
  }
  if (climb.local) {
    const b = climb.body;
    if (!b || !b.isValid || !b.isValid()) {
      climb.local = false;
      p.setState('foot');
      return;
    }
    const bt = b.translation(_bodyPos);
    const q = b.rotation(_bodyRot);
    T.q1.set(q.x, q.y, q.z, q.w);
    T.v1.set(x, y, z).applyQuaternion(T.q1);
    x = bt.x + T.v1.x;
    y = bt.y + T.v1.y;
    z = bt.z + T.v1.z;
  }
  p.velocity.set((x - p.pos.x) / dt, (y - p.pos.y) / dt, (z - p.pos.z) / dt);
  p.pos.set(x, y, z);
  p.yaw = angleTo(p.yaw, climb.yaw + (climb.local ? 0 : 0), 14 * dt);
  _cur.x = x;
  _cur.y = y + S.centerY + C.SKIN;
  _cur.z = z;
  p.body.setNextKinematicTranslation(_cur);
  if (climb.t >= 1) {
    const keep = climb.kind === 'vault' ? climb.speed * 0.85 : 0;
    p.setState('foot');
    S.speed = keep;
    S.vx = Math.sin(p.yaw) * keep;
    S.vz = Math.cos(p.yaw) * keep;
    S.vy = 0;
    S.airTime = 0;
    S.fallSpeed = 0;
    S.fallStartY = p.pos.y;
    p.grounded = climb.kind !== 'vault' || Math.abs(climb.landY - p.pos.y) < 0.3;
    if (p.character && climb.kind !== 'vault') p.character.playOneShot('land', { duration: 0.3 });
  }
}

/** tryLedge(p, mode) → true when a vault / mantle started. mode: 'auto' | 'jump' | 'air' | 'water' */
export function tryLedge(p, mode) {
  const sc = p.scale;
  let dx = Math.sin(p.yaw);
  let dz = Math.cos(p.yaw);
  const input = G.input;
  if (mode !== 'auto') {
    // prefer the stick direction
    const m = S.wishMag || 0;
    if (m > 0.3) {
      dx = S.wishX;
      dz = S.wishZ;
    }
  }
  let L = null;
  if (mode === 'auto') L = probeLedge(p, dx, dz, { maxH: C.VAULT_MAX, auto: true, vehicles: false, reach: 0.45 + Math.min(0.5, S.speed * 0.06) });
  else if (mode === 'jump') L = probeLedge(p, dx, dz, { maxH: C.MANTLE_MAX, vehicles: true, reach: 0.75 });
  else if (mode === 'air') {
    // hands reach ~2.05 m above the feet
    L = probeLedge(p, dx, dz, { maxH: 2.05, vehicles: true, reach: 0.55, allowVault: false });
    if (L && L.h < 0.6 * sc) L = null;
  } else if (mode === 'water') L = probeLedge(p, dx, dz, { maxH: 2.05, vehicles: true, reach: 0.7, allowVault: false });
  void input;
  if (!L) return false;
  if (mode === 'auto' && L.kind === 'mantle' && L.h > 1.05 * sc) return false;
  return startClimb(p, L, mode === 'water');
}

// ---------------------------------------------------------------------------------------------
// landing / fall damage
// ---------------------------------------------------------------------------------------------

function land(p) {
  const drop = S.fallStartY - p.pos.y;
  // the impact can never exceed what the real drop allows (a capsule stuck on an edge must not
  // turn accumulated gravity into a lethal landing on flat ground)
  const impact = Math.min(-S.fallSpeed, Math.sqrt(2 * -C.GRAVITY * gravityScale(p) * Math.max(0, drop)) + 1);
  const ab = p.abilities;
  const hs = Math.hypot(S.vx, S.vz);
  const safe = ab.noFallDamage || S.superJumping || S.fallGrace > 0 || p.invincible;
  const onVehicle = S.groundEntity && S.groundEntity.type === 'vehicle';
  const ch = p.character;
  S.superJumping = false;
  S.jumping = false;
  if (impact > 7.5 || drop > 2.5) {
    const vol = clamp(impact / 20, 0.25, 1);
    if (G.audio) G.audio.play(onVehicle ? 'hit_metal' : 'land', { pos: p.pos, volume: vol });
    if (impact > 9) emitStimulus('bump', p.pos, 6 + impact * 0.8, clamp(impact / 25, 0.2, 1), { landing: true });
    if (impact > 11 && G.particles && G.chunks) G.particles.emit('dust', p.pos, { count: Math.round(impact), scale: p.scale });
    if (impact > 12 && G.fx && G.fx.shake) G.fx.shake(clamp((impact - 10) / 40, 0, 0.5), p.pos);
  }
  if (onVehicle) {
    const v = S.groundEntity;
    if (impact > 5 || drop > 1) {
      emitStimulus('jumpOnCar', v.pos, 18, clamp(impact / 15, 0.3, 1), { target: v });
      if (typeof v.triggerAlarm === 'function' && !v.driver && v.alarm) v.triggerAlarm(p);
    }
  }
  if (impact > 24.5 && !safe) {
    // too high: no roll saves this
    const dmg = (impact - 13) * 5.5;
    knock.set(S.vx * 0.6, 1.5, S.vz * 0.6);
    if (G.combat) G.combat.dealDamage(p, dmg, { type: 'fall', point: p.pos });
    else p.takeDamage(dmg, { type: 'fall' });
    if (p.alive && p.state === 'foot') p.ragdoll({ impulse: knock, duration: 2.2 });
    return;
  }
  if (impact > 13.5) {
    let dmg = (impact - 13.5) * 6.5;
    const roll = hs > 2.6;
    if (roll) dmg *= 0.45;
    if (!safe && dmg > 0.5) {
      if (G.combat) G.combat.dealDamage(p, dmg, { type: 'fall', point: p.pos });
      else p.takeDamage(dmg, { type: 'fall' });
    }
    if (!p.alive || p.state !== 'foot') return;
    if (roll) {
      if (ch) ch.playOneShot('landRoll');
      S.landTimer = 0.55;
      S.speed = Math.max(S.speed, Math.min(hs, C.RUN));
    } else {
      if (ch) ch.playOneShot('land', { duration: 0.55 });
      S.landTimer = 0.45;
      S.speed *= 0.2;
    }
    if (G.input) G.input.vibrate(40);
    return;
  }
  if (impact > 7.5 && ch) {
    ch.playOneShot('land', { duration: 0.32 });
    S.landTimer = hs < 2 ? 0.18 : 0;
    S.speed *= 0.75;
  }
}

// ---------------------------------------------------------------------------------------------
// foot
// ---------------------------------------------------------------------------------------------

/** camera-relative stick → world direction in S.wishX / S.wishZ, magnitude S.wishMag */
export function readStick(p) {
  const input = G.input;
  const can = p.controlEnabled && S.inputBlock <= 0;
  let mx = can ? input.move.x : 0;
  let my = can ? input.move.y : 0;
  let mag = Math.sqrt(mx * mx + my * my);
  if (mag > 1) {
    mx /= mag;
    my /= mag;
    mag = 1;
  }
  if (mag < 0.12) mag = 0;
  const camYaw = G.cameraRig ? G.cameraRig.yaw : p.yaw;
  const fx = Math.sin(camYaw);
  const fz = Math.cos(camYaw);
  let dx = fx * my - fz * mx;
  let dz = fz * my + fx * mx;
  const dl = Math.sqrt(dx * dx + dz * dz);
  if (dl > 1e-5) {
    dx /= dl;
    dz /= dl;
  } else {
    dx = Math.sin(p.yaw);
    dz = Math.cos(p.yaw);
  }
  S.wishX = dx;
  S.wishZ = dz;
  S.wishMag = mag;
  S.stickX = mx;
  S.stickY = my;
  return mag;
}

function gravityScale(p) {
  const g = G.physics && G.physics.gravityScale > 0 ? G.physics.gravityScale : 1;
  return (p.abilities.moonGravity ? 0.28 : 1) * g;
}

export function footEnter(p, params, prev) {
  if (prev === 'climb' || prev === 'parachute') return;
  if (prev !== 'swim') {
    S.vy = 0;
    S.airTime = 0;
  }
  S.fallStartY = p.pos.y;
  S.fallSpeed = Math.min(0, S.vy);
}

export function footTick(p, dt) {
  const input = G.input;
  const can = p.controlEnabled && S.inputBlock <= 0;
  const sc = p.scale;
  const ab = p.abilities;
  const mag = readStick(p);
  const dx = S.wishX;
  const dz = S.wishZ;

  // ---- water ------------------------------------------------------------------------------------
  const wl = waterAt(p.pos.x, p.pos.z);
  if (Number.isFinite(wl) && wl - p.pos.y > C.SWIM_ENTER * sc) {
    p.setState('swim', { splash: -S.vy });
    return;
  }

  // ---- stance: crouch / sprint / aim -------------------------------------------------------------
  if (can && input.btn('crouch').pressed && (p.grounded || p.crouching)) setCrouch(p, !p.crouching);
  const sb = input.btn('sprint');
  if (can && sb.released && sb.heldTime < 0.25 && mag > 0.3 && G.input.isTouch) S.sprintLock = !S.sprintLock;
  if (mag < 0.25) S.sprintLock = false;
  const heavy = p.carrying && p.carrying.heavy;
  const wantSprint = can && (sb.down || S.sprintLock) && mag > 0.45 && !p.aiming && !heavy;
  if (wantSprint && p.crouching) setCrouch(p, false);
  if (S.exhausted && p.stamina > 0.3) S.exhausted = false;
  p.sprinting = wantSprint && !p.crouching && !S.exhausted;

  // ---- target speed ----------------------------------------------------------------------------
  const speedMul = (ab.superSpeed ? 2.4 : 1) * (sc > 1 ? Math.sqrt(sc) : sc < 1 ? Math.sqrt(sc) : 1) * (p.carrying ? (heavy ? 0.55 : 0.85) : 1);
  let target;
  if (p.crouching) target = C.CROUCH * mag;
  else if (p.aiming) target = C.AIM * mag;
  else if (p.sprinting) target = C.SPRINT;
  else target = mag < 0.6 ? 0.7 + ((mag - 0.12) / 0.48) * (C.WALK * 1.05 - 0.7) : C.WALK * 1.05 + ((mag - 0.6) / 0.4) * (C.RUN - C.WALK * 1.05);
  if (mag === 0) target = 0;
  target *= speedMul;
  if (S.landTimer > 0) {
    S.landTimer -= dt;
    target *= 0.25;
  }

  // ---- horizontal velocity ---------------------------------------------------------------------
  let hvx;
  let hvz;
  if (p.grounded) {
    if (p.aiming) {
      // strafing: velocity follows the stick, the body faces the camera
      const ax = dx * target - S.vx;
      const az = dz * target - S.vz;
      const al = Math.hypot(ax, az);
      const acc = 26 * dt;
      if (al <= acc) {
        S.vx = dx * target;
        S.vz = dz * target;
      } else {
        S.vx += (ax / al) * acc;
        S.vz += (az / al) * acc;
      }
      S.speed = Math.hypot(S.vx, S.vz);
      hvx = S.vx;
      hvz = S.vz;
    } else {
      if (mag > 0) {
        const wishYaw = Math.atan2(dx, dz);
        const diff = wrap(wishYaw - p.yaw);
        const ad = Math.abs(diff);
        let rate = 15 - clamp((S.speed - 2) / 6, 0, 1) * 7.5;
        if (ad > 2.5 && S.speed > 3.5) {
          // sharp reversal: plant, skid and pivot
          S.speed = Math.max(0, S.speed - 30 * dt);
          rate = S.speed < 1.5 ? 30 : 4;
        }
        p.yaw = angleTo(p.yaw, wishYaw, rate * dt);
        if (ad > 0.9) target *= Math.max(0.4, 0.5 + 0.5 * Math.cos(ad));
      }
      const up = target > S.speed;
      const acc = (up ? (p.sprinting ? 15 : S.speed < 2 ? 30 : 20) : mag > 0 ? 18 : 28) * dt * (ab.superSpeed ? 2 : 1);
      S.speed = up ? Math.min(target, S.speed + acc) : Math.max(target, S.speed - acc);
      hvx = Math.sin(p.yaw) * S.speed;
      hvz = Math.cos(p.yaw) * S.speed;
      S.vx = hvx;
      S.vz = hvz;
    }
    // steep ground: slide down
    const n = S.groundNormal;
    if (n.y < 0.64 && n.y > 0.05) {
      const l = Math.hypot(n.x, n.z) || 1;
      hvx += (n.x / l) * 5.5;
      hvz += (n.z / l) * 5.5;
      S.sliding = true;
    } else S.sliding = false;
  } else {
    // air control: keep momentum, steer a little
    const airMax = Math.max(Math.hypot(S.vx, S.vz), C.RUN * 0.7 * speedMul);
    const tx = mag > 0 ? dx * Math.max(target, 0) : S.vx;
    const tz = mag > 0 ? dz * Math.max(target, 0) : S.vz;
    const ax = tx - S.vx;
    const az = tz - S.vz;
    const al = Math.hypot(ax, az);
    const acc = (mag > 0 ? 6.5 : 0.4) * dt;
    if (al > 1e-6) {
      const k = Math.min(1, acc / al);
      S.vx += ax * k;
      S.vz += az * k;
    }
    const hl = Math.hypot(S.vx, S.vz);
    if (hl > airMax) {
      S.vx *= airMax / hl;
      S.vz *= airMax / hl;
    }
    hvx = S.vx;
    hvz = S.vz;
    if (p.aiming) p.yaw = angleTo(p.yaw, G.cameraRig ? G.cameraRig.yaw : p.yaw, 10 * dt);
    else if (mag > 0) p.yaw = angleTo(p.yaw, Math.atan2(dx, dz), 4 * dt);
  }
  if (p.aiming && G.cameraRig) p.yaw = angleTo(p.yaw, G.cameraRig.yaw, 16 * dt);

  // ---- jump / gravity --------------------------------------------------------------------------
  const jb = input.btn('jump');
  if (can && jb.pressed) S.jumpBuffer = C.JUMP_BUFFER;
  else S.jumpBuffer -= dt;
  if (p.grounded) S.coyote = C.COYOTE;
  else S.coyote -= dt;
  const g = C.GRAVITY * gravityScale(p);
  if (S.jumpBuffer > 0 && S.coyote > 0 && !S.jumping && can) {
    S.jumpBuffer = 0;
    // a wall with a ledge in reach → climb instead of jumping
    if (!p.carrying && !p.aiming && tryLedge(p, 'jump')) return;
    if (p.crouching && !setCrouch(p, false)) {
      /* low ceiling: stay crouched, no jump */
    } else {
      // low gravity raises the jump: the take-off speed stays the normal one (apex x 1/scale, max 6x)
      const lowG = gravityScale(p);
      let v = Math.sqrt(2 * -g * C.JUMP * sc * (lowG < 1 ? Math.min(6, 1 / Math.max(lowG, 1e-3)) : 1));
      if (ab.superJump) {
        v *= 2.8;
        S.superJumping = true;
      }
      S.vy = v;
      S.jumping = true;
      S.jumpHeld = true;
      S.coyote = 0;
      p.grounded = false;
      S.airTime = 0;
      S.fallStartY = p.pos.y;
      // leaving a moving platform keeps its velocity
      if (S.platform) {
        S.vx = hvx + S.platformVel.x;
        S.vz = hvz + S.platformVel.z;
        S.vy += Math.max(0, S.platformVel.y);
        hvx = S.vx;
        hvz = S.vz;
        S.platform = null;
      } else {
        S.vx = hvx;
        S.vz = hvz;
      }
      if (G.audio) G.audio.play('jump', { pos: p.pos, volume: 0.6 });
      if (p.character && !p.aiming) p.character.playOneShot('jump', { duration: 0.35 });
    }
  }
  if (S.jumpHeld && !jb.down) S.jumpHeld = false;
  if (p.grounded && S.vy <= 0) {
    // never push into the floor while grounded (snap-to-ground keeps the contact)
    S.vy = S.sliding ? -2 : 0;
    S.jumping = false;
  } else {
    let gg = g;
    if (S.vy > 0 && !S.jumpHeld && S.jumping && !S.superJumping && gravityScale(p) >= 1) gg *= 2.3; // variable jump height
    S.vy += gg * dt;
    if (S.vy < -60) S.vy = -60;
  }

  // ---- ledges ----------------------------------------------------------------------------------
  if (!p.carrying && !p.aiming && !p.crouching) {
    if (p.grounded && S.blocked && mag > 0.55 && S.speed > 1.2 && can) {
      if (tryLedge(p, 'auto')) return;
    } else if (!p.grounded && S.airTime > 0.08 && S.vy < 3.5 && S.vy > -12 && mag > 0.4 && S.blocked && can) {
      if (tryLedge(p, 'air')) return;
    }
  }
  // falling far: parachute / skydive
  if (!p.grounded && S.vy < -14 && S.downBlocked === 0 && p.state === 'foot' && G.player._checkParachute && G.player._checkParachute(dt)) return;

  // ---- move ------------------------------------------------------------------------------------
  if (!p.grounded && S.vy < S.fallSpeed) S.fallSpeed = S.vy;
  const wasGrounded = sweep(p, hvx * dt + S.pushX, S.vy * dt, hvz * dt + S.pushZ, dt);
  S.pushX = S.pushZ = 0;
  if (p.grounded) {
    if (!wasGrounded && S.airTime > 0.15) land(p);
    S.airTime = 0;
    S.fallSpeed = 0;
    S.fallStartY = p.pos.y;
    if (!wasGrounded && !p.aiming) S.speed = Math.min(Math.hypot(S.vx, S.vz), Math.max(S.speed, Math.hypot(S.vx, S.vz) * 0.8));
  } else {
    if (wasGrounded && !S.jumping) {
      // walked off an edge: keep the ground velocity (+ platform)
      S.vx = hvx + (S.platform ? S.platformVel.x : 0);
      S.vz = hvz + (S.platform ? S.platformVel.z : 0);
      S.platform = null;
    }
    S.airTime += dt;
    if (p.pos.y > S.fallStartY) S.fallStartY = p.pos.y;
  }
  if (p.state !== 'foot') return; // landing may have knocked the player down
  attachPlatform(p);

  // pushing a dynamic body
  S.pushAnim = !!(S.pushing && p.grounded && mag > 0.5);
  if (S.pushing && S.pushing.isValid && S.pushing.isValid() && mag > 0.5) {
    // help the character controller: a firmer shove on light bodies
    const m = S.pushing.mass();
    if (m > 0 && m < 2500) {
      T.r.x = dx * 75 * dt * 6;
      T.r.y = 0;
      T.r.z = dz * 75 * dt * 6;
      S.pushing.applyImpulse(T.r, true);
    }
  }

  // ---- stamina ---------------------------------------------------------------------------------
  const hs = Math.hypot(p.velocity.x, p.velocity.z);
  if (p.sprinting && hs > 2 && !ab.infiniteStamina) {
    p.stamina -= dt / 9;
    S.staminaDelay = 0.9;
    if (p.stamina <= 0) {
      p.stamina = 0;
      S.exhausted = true;
      S.sprintLock = false;
    }
  }

  // ---- buttons ---------------------------------------------------------------------------------
  if (can) {
    if (input.btn('enterExit').pressed && !p.carrying) {
      // a free vehicle in reach wins over a driven one (never carjack when 乗る was meant)
      const v = p.enterExitTarget ? p.enterExitTarget(3.6) : p.nearestVehicle(3.6);
      if (v) p.enterVehicle(v);
    }
  }
  // ---- surroundings ----------------------------------------------------------------------------
  checkVehicles(p, dt);
  checkPeople(p, dt);
}

// ---------------------------------------------------------------------------------------------
// swim
// ---------------------------------------------------------------------------------------------

export function swimEnter(p, params) {
  S.diving = false;
  S.platform = null;
  p.sprinting = false;
  if (p.crouching) {
    p.crouching = false;
    S.shapeCrouch = false;
    applyShape(p);
  }
  const impact = params && params.splash > 0 ? params.splash : Math.max(0, -S.vy);
  if (impact > 9) S.diving = true; // plunged in from height: under water first
  S.vy = Math.max(S.vy, -12);
  if (G.audio) G.audio.play('splash', { pos: p.pos, volume: clamp(0.4 + impact / 20, 0.3, 1) });
  if (G.particles) {
    T.v1.set(p.pos.x, waterAt(p.pos.x, p.pos.z), p.pos.z);
    if (Number.isFinite(T.v1.y)) G.particles.emit('splash', T.v1, { count: Math.round(10 + impact * 2), scale: clamp(0.6 + impact / 12, 0.6, 2.2) });
  }
  if (impact > 5) emitStimulus('bump', p.pos, 12, 0.3, { landing: true });
  S.airTime = 0;
  S.fallSpeed = 0;
}

export function swimExit() {
  S.diving = false;
}

export function swimTick(p, dt) {
  const input = G.input;
  const can = p.controlEnabled && S.inputBlock <= 0;
  const sc = p.scale;
  const mag = readStick(p);
  const dx = S.wishX;
  const dz = S.wishZ;
  const wl = waterAt(p.pos.x, p.pos.z);
  const surfaceFeet = wl - C.SWIM_DEPTH * sc;
  if (!Number.isFinite(wl)) {
    p.setState('foot');
    return;
  }
  const depth = wl - p.pos.y;
  if (depth < C.SWIM_LEAVE * sc && !S.diving) {
    p.setState('foot');
    return;
  }
  // dive / surface
  if (can && input.btn('crouch').pressed) {
    if (!S.diving) {
      S.diving = true;
      S.vy = -2.5;
    } else if (p.pos.y > surfaceFeet - 1.2) S.diving = false;
  }
  const fast = can && input.btn('sprint').down && mag > 0.4 && p.stamina > 0.05 && !S.exhausted;
  const speed = (fast ? C.SWIM_FAST : C.SWIM) * mag * Math.sqrt(sc) * (p.abilities.superSpeed ? 2 : 1);
  if (fast && !p.abilities.infiniteStamina) {
    p.stamina = Math.max(0, p.stamina - dt / 14);
    S.staminaDelay = 0.8;
    if (p.stamina <= 0) S.exhausted = true;
  }
  p.sprinting = false;
  // horizontal
  const ax = dx * speed - S.vx;
  const az = dz * speed - S.vz;
  const al = Math.hypot(ax, az);
  const acc = (mag > 0 ? 5 : 2.5) * dt;
  if (al > 1e-6) {
    const k = Math.min(1, acc / al);
    S.vx += ax * k;
    S.vz += az * k;
  }
  if (mag > 0.05) p.yaw = angleTo(p.yaw, Math.atan2(dx, dz), 5 * dt);
  // vertical
  if (S.diving) {
    const pitch = G.cameraRig ? G.cameraRig.pitch : 0;
    // steer with the camera pitch while swimming; buoyancy lifts an idle diver back up
    let wantVy = -Math.sin(clamp(pitch, -1.2, 1.2)) * speed * 1.1 + (mag < 0.2 ? 1.7 : 0.3);
    if (can && input.btn('jump').down) wantVy = 2.4;
    if (can && input.btn('crouch').down && input.btn('crouch').heldTime > 0.2) wantVy = -2.4;
    S.vy = damp(S.vy, wantVy, 3, dt);
    if (p.pos.y >= surfaceFeet - 0.05 && S.vy >= -0.1 && !(can && input.btn('crouch').down)) {
      S.diving = false;
      if (G.audio) G.audio.play('splash', { pos: p.pos, volume: 0.35 });
    }
    if (p.pos.y > surfaceFeet) S.vy = Math.min(S.vy, (surfaceFeet - p.pos.y) * 4);
  } else {
    S.vy = clamp((surfaceFeet - p.pos.y) * 4.5, -4, 3);
    if (can && input.btn('jump').pressed) S.vy = 2.2; // small hop at the surface
  }
  // climb out onto a ledge / boat
  if (!S.diving && mag > 0.5 && S.blocked && can) {
    if (tryLedge(p, 'water')) return;
  }
  const wasGrounded = sweep(p, S.vx * dt + S.pushX, S.vy * dt, S.vz * dt + S.pushZ, dt);
  void wasGrounded;
  S.pushX = S.pushZ = 0;
  if (p.state !== 'swim') return;
  // shallow again
  if (p.grounded && wl - p.pos.y < C.SWIM_LEAVE * sc) {
    p.setState('foot');
    return;
  }
  // oxygen
  const headUnder = p.pos.y + 1.62 * sc < wl - 0.05;
  if (headUnder) {
    if (!p.abilities.infiniteOxygen) p.oxygen = Math.max(0, p.oxygen - dt / 38);
    if (p.oxygen <= 0) {
      S.drownTimer = (S.drownTimer || 0) + dt;
      if (S.drownTimer > 0.5) {
        S.drownTimer = 0;
        if (G.combat) G.combat.dealDamage(p, 6, { type: 'drown' });
        else p.takeDamage(6, { type: 'drown' });
      }
    }
    S.bubbleTimer -= dt;
    if (S.bubbleTimer <= 0 && G.particles) {
      S.bubbleTimer = 0.45 + Math.random() * 0.5;
      T.v1.set(p.pos.x, p.pos.y + 1.6 * sc, p.pos.z);
      G.particles.emit('bubbles', T.v1, { count: 4 });
    }
  } else {
    p.oxygen = Math.min(1, p.oxygen + dt / 2.5);
    S.rippleTimer -= dt;
    if (S.rippleTimer <= 0 && G.particles) {
      const hs = Math.hypot(S.vx, S.vz);
      S.rippleTimer = hs > 0.5 ? 0.35 : 1.1;
      T.v1.set(p.pos.x, wl + 0.02, p.pos.z);
      G.particles.emit('ripple', T.v1, { count: 1, scale: sc });
      if (hs > 1.2 && Math.random() < 0.6) G.particles.emit('splash', T.v1, { count: 3, scale: 0.4 });
    }
    S.swimSound = (S.swimSound || 0) - dt;
    if (S.swimSound <= 0 && Math.hypot(S.vx, S.vz) > 0.6) {
      S.swimSound = 0.9;
      if (G.audio) G.audio.play('swim', { pos: p.pos, volume: 0.35 });
    }
  }
  if (can && input.btn('enterExit').pressed) {
    const v = p.enterExitTarget ? p.enterExitTarget(3.2) : p.nearestVehicle(3.2);
    if (v) p.enterVehicle(v);
  }
  checkVehicles(p, dt);
}

// ---------------------------------------------------------------------------------------------
// vehicles / people around the player
// ---------------------------------------------------------------------------------------------

const _near = [];

/** vehicles hitting the player (ragdoll) or slowly pushing into the capsule (push-out) */
export function checkVehicles(p, dt) {
  if (!G.vehicles || !G.entities) return;
  G.entities.query(p.pos, 7, 'vehicle', _near);
  const sc = p.scale;
  const r = C.RADIUS * sc;
  for (let i = 0; i < _near.length; i++) {
    const v = _near[i];
    if (!v.def || !v.quat || !v.pos || v === p.vehicle) continue;
    if (v === S.lastVehicle && S.exitGrace > 0) continue;
    if (S.platform && v.body === S.platform) continue;
    const d = v.def.dims;
    T.q1.copy(v.quat).invert();
    T.v1.copy(p.pos).sub(v.pos).applyQuaternion(T.q1);
    if (T.v1.y < -0.8 || T.v1.y > d.height + 0.05) continue;
    const hw = d.width / 2 + r;
    const hl = d.length / 2 + r;
    const vel = v.velocity;
    const sp = vel ? Math.hypot(vel.x, vel.z) : 0;
    const reach = sp * dt * 2 + 0.25;
    if (Math.abs(T.v1.x) > hw + 0.15 || Math.abs(T.v1.z) > hl + reach) continue;
    const tx = p.pos.x - v.pos.x;
    const tz = p.pos.z - v.pos.z;
    const closing = sp > 0 ? (vel.x * tx + vel.z * tz) / (Math.hypot(tx, tz) || 1) - (p.velocity.x * vel.x + p.velocity.z * vel.z) / (sp || 1) : 0;
    if (sp > 4 && closing > 2.5 && p.state !== 'ragdoll' && S.hitCooldown <= 0) {
      S.hitCooldown = 1.2;
      const dmg = (sp - 3.5) * 4.2;
      const info = { type: 'collision', source: v, instigator: v.driver || null, dir: T.v2.set(vel.x, 0, vel.z).normalize().clone(), point: p.pos.clone(), impulse: sp * 80 };
      if (G.combat) G.combat.dealDamage(p, dmg, info);
      else p.takeDamage(dmg, info);
      if (p.alive && (p.state === 'foot' || p.state === 'swim')) {
        knock.set(vel.x * 0.8, 3 + sp * 0.14, vel.z * 0.8);
        p.ragdoll({ impulse: knock, duration: 1.6 + Math.min(1.2, sp / 20) });
      }
      if (G.audio) G.audio.play('hit_body', { pos: p.pos });
      if (G.fx && G.fx.shake) G.fx.shake(Math.min(0.7, sp / 25), p.pos);
      break;
    }
    // inside the footprint: kinematic push-out along the shallowest axis
    const px = hw - Math.abs(T.v1.x);
    const pz = hl - Math.abs(T.v1.z);
    if (px > 0 && pz > 0 && T.v1.y < d.height - 0.25) {
      if (px < pz) T.v2.set(Math.sign(T.v1.x || 1) * Math.min(px, 0.25), 0, 0);
      else T.v2.set(0, 0, Math.sign(T.v1.z || 1) * Math.min(pz, 0.25));
      T.v2.applyQuaternion(v.quat);
      S.pushX += T.v2.x;
      S.pushZ += T.v2.z;
    }
  }
  _near.length = 0;
}

/** walking / sprinting into people: soft separation, shoulder checks, `bump` / `nudge` stimuli */
export function checkPeople(p, dt) {
  if (!G.entities) return;
  if (S.bumpCooldown > 0) S.bumpCooldown -= dt;
  const hs = Math.hypot(p.velocity.x, p.velocity.z);
  G.entities.query(p.pos, 1.4 * p.scale, (e) => (e.type === 'npc' || e.type === 'animal') && e.alive !== false && !e.vehicle, _near);
  for (let i = 0; i < _near.length; i++) {
    const e = _near[i];
    const dx = e.pos.x - p.pos.x;
    const dz = e.pos.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    const min = (C.RADIUS + 0.28) * p.scale + (e.radius > 0 && e.radius < 0.6 ? e.radius - 0.3 : 0);
    if (d > min || Math.abs(e.pos.y - p.pos.y) > 1.2) continue;
    const nx = d > 1e-3 ? dx / d : Math.sin(p.yaw);
    const nz = d > 1e-3 ? dz / d : Math.cos(p.yaw);
    // soft separation (the player steps around)
    S.pushX -= nx * (min - d) * 0.5;
    S.pushZ -= nz * (min - d) * 0.5;
    const towards = (p.velocity.x * nx + p.velocity.z * nz);
    if (S.bumpCooldown > 0 || towards < 1) continue;
    S.bumpCooldown = 0.8;
    const hard = p.sprinting && hs > 6 || p.scale > 2.5;
    if (hard && typeof e.ragdoll === 'function') {
      T.v1.set(nx * (3 + hs * 0.3), 2, nz * (3 + hs * 0.3));
      e.ragdoll({ impulse: T.v1, duration: 1.5 });
      if (G.audio) G.audio.play('hit_body', { pos: e.pos, volume: 0.7 });
      S.speed *= 0.55;
    }
    emitStimulus(hard ? 'bump' : 'nudge', e.pos, hard ? 10 : 4, hard ? 0.8 : 0.25, { target: e });
  }
  _near.length = 0;
}

// ---------------------------------------------------------------------------------------------
// footsteps
// ---------------------------------------------------------------------------------------------

const SURFACE_FX = { dirt: 'dust', sand: 'sand', snow: 'snow_puff', mud: 'dirt', grass: null, water: 'splash' };

export function footsteps(p, dt) {
  if (p.state !== 'foot' || !p.grounded) {
    S.footPhase = 0;
    return;
  }
  const hs = Math.hypot(p.velocity.x, p.velocity.z) - (S.platform ? Math.hypot(S.platformVel.x, S.platformVel.z) : 0);
  if (hs < 0.6) return;
  const stride = (0.62 + Math.min(hs, 9) * 0.085) * p.scale;
  S.footPhase += (hs * dt) / stride;
  if (S.footPhase < 1) return;
  S.footPhase -= 1;
  if (S.footPhase > 1) S.footPhase = 0;
  const x = p.pos.x;
  const z = p.pos.z;
  let surface = 'concrete';
  const onVeh = S.groundEntity && S.groundEntity.type === 'vehicle';
  if (onVeh) surface = 'metal';
  else if (G.world && G.world.surfaceAt) surface = G.world.surfaceAt(x, z) || 'concrete';
  const wl = waterAt(x, z);
  const wet = Number.isFinite(wl) && wl > p.pos.y - 0.02;
  if (wet) surface = 'water';
  const vol = clamp(0.18 + hs * 0.05, 0.15, 0.6) * (p.crouching ? 0.5 : 1) * Math.min(2, p.scale);
  if (G.audio) G.audio.play(onVeh ? 'hit_metal' : 'footstep_' + surface, { pos: p.pos, volume: onVeh ? vol * 0.4 : vol });
  if (!G.particles) return;
  let preset = SURFACE_FX[surface];
  if (!preset && (surface === 'road' || surface === 'sidewalk' || surface === 'concrete')) {
    const wetness = G.weather && G.weather.wetness > 0.45;
    if (wetness && hs > 2.5) preset = 'rain_splash';
  }
  if (preset && (hs > 2.5 || surface === 'water' || surface === 'snow')) {
    T.v1.set(x, wet ? wl : p.pos.y + 0.03, z);
    G.particles.emit(preset, T.v1, { count: hs > 6 ? 4 : 2, scale: 0.5 * p.scale });
  }
  if (p.scale > 2.5) {
    if (G.fx && G.fx.shake) G.fx.shake(Math.min(0.5, (p.scale - 2) * 0.08), p.pos);
    emitStimulus('bump', p.pos, 12 * p.scale, 0.5, { landing: true });
  }
  void setting;
}
