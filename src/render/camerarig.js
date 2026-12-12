// MUGEN CITY — camera rig (G.cameraRig, ARCHITECTURE §14). Module `player`.
//
// Modes (smoothly blended into each other):
//   follow     third-person orbit tuned for PORTRAIT: vertical FOV ~72, the character in the
//              lower third, small shoulder offset, sphere-cast collision (fast push-in, slow
//              ease-out), vertical lag on jumps, gentle auto-align behind the movement when the
//              player does not touch the look control
//   aim        over-the-shoulder; in portrait the character keeps to ≤ 25 % of the frame width,
//              left of the crosshair; lower look sensitivity; aim pull (setting 'autoAim' 0..1)
//              towards G.player.aimTarget; scoped weapons (G.weapons.aimFov > 0) zoom from the eye
//   indoors    while G.interiors.isIndoors: shorter, lower boom, wider lens, ceiling-aware
//   first      first person from the head bone (head hidden); also inside vehicles
//   vehicle    chase cam: spring arm per class (car / truck / bike / boat / heli / plane / tank
//              turret), or the vehicle's own `cameraHints {dist, height, pitch, lag, fov, turret}`;
//              speed FOV + distance, look-into-turn, reverse flip, crash shake
//   cinematic  title shot ({sub:'title'}: slow dolly, the player in the lower third, a landmark or
//              the skyline behind, picked with line-of-sight probes) or the death cam ({sub:'death'})
//   free/photo detached camera driven by `free {pos, yaw, pitch, roll, fov}` (fly input)
// Shake: trauma from G.fx (`consumesFxShake`), own shake(), both × setting 'cameraShake' (0..1);
// recoil kick(). shotClear(from, to) is the shared line-of-sight probe for scripted cameras. Calls
// G.audio.setListener each frame and drives the `speedLines` post parameter. The water module
// sets the `underwater` post parameter from the camera position; the rig keeps the lens out of
// the surface band and exposes `underwater`.
//
// Conventions: `yaw` = look heading (forward = (sin yaw, 0, cos yaw)), `pitch` positive = looking
// DOWN. Look input: dx > 0 turns right (yaw decreases), dy > 0 looks down.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';

const MODES = ['follow', 'aim', 'first', 'vehicle', 'cinematic', 'free', 'photo'];
const PITCH_MIN = -1.05;
const PITCH_MAX = 1.3;
const BASE_FOV = 72;
const FOOT_PITCH = 0.2;
const FOOT_FRAME = 0.095; // look-at lift per metre of distance (portrait: subject in the lower third)
const VEHICLE_FRAME = 0.085;
const UPV = new THREE.Vector3(0, 1, 0);

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _pivot = new THREE.Vector3();
const _shoulder = new THREE.Vector3();
const _look = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _tpos = new THREE.Vector3();
const _back = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _q = new THREE.Quaternion();
const _qv = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _vb = { x: 0, y: 0, z: 0 };
const _sa = new THREE.Vector3();
const _sb = new THREE.Vector3();
const _sd = new THREE.Vector3();
const _sp = new THREE.Vector3();
const _sq = new THREE.Vector3();
const _sc = new THREE.Vector3();
const _tc = new THREE.Vector3();
const castOpts = { groups: 0, excludeBody: null };
const losOpts = { groups: 0, excludeBody: null };
const treeBuf = [];
/** the vegetation record behind the last 'canopy' / 'trunk' / 'tree' refusal (debug) */
const BLOCK = { x: 0, y: 0, z: 0, h: 0, species: '' };
const PROBE_DIRS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0],
  [0.7071, 0, 0.7071],
  [-0.7071, 0, 0.7071],
  [0.7071, 0, -0.7071],
  [-0.7071, 0, -0.7071],
];
/** title shot: chosen heading + what it looks at */
const TITLE = { ok: false, scanT: 0, px: NaN, pz: NaN, yaw: NaN, want: 0, tx: 0, ty: 0, tz: 0, target: '', tries: 0, D: 0 };
const TITLE_TYPES = ['ferris_wheel', 'radio_tower', 'lighthouse', 'stadium', 'temple', 'observatory', 'train_station', 'airport_terminal', 'dam', 'wind_turbine', 'radio_telescope', 'container_port'];

/** desired pose of the current mode */
const want = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: BASE_FOV, near: 0.12 };
/** blend snapshot */
const blend = { t: 1, dur: 0, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: BASE_FOV };

const R = {
  curDist: -1,
  idleLook: 10,
  pivotY: NaN,
  dist: 4.2,
  shoulder: 0.22,
  focusH: 1.45,
  frame: FOOT_FRAME,
  fovP: BASE_FOV,
  kick: 0,
  kickVel: 0,
  shakeAmp: 0,
  shakeTime: 0,
  shakeDur: 0.001,
  vehicleZoom: 0,
  revT: 0,
  vehYawPrev: NaN,
  boatY: NaN,
  roll: 0,
  lastFov: 0,
  lastNear: 0,
  speedFx: 0,
  hiddenHead: null,
  hiddenScale: new THREE.Vector3(1, 1, 1),
  hiddenChar: null,
  cineT: 0,
  sub: 'title',
  vehicleId: null,
  shakeScale: 1,
  scoped: false,
  indoor: false,
  /** rail car cabin the player stands in (G.transit.rail.cabinAt; null elsewhere): a tight room */
  cabin: null,
  /** the character hidden because the follow lens is almost inside the head (null = none) */
  closeHid: null,
  ceilY: NaN,
  ceilT: 0,
  whiskT: 0,
  whiskOff: 0,
  stillT: 0,
};
const WHISK = [0.6, -0.6, 1.2, -1.2, 1.8, -1.8];

/**
 * distance along (dir.x, dir.z) from `from` until the lens would leave the current interior's
 * floor rectangle (shrunk by 0.3 m); Infinity without an interior. Interior defs: frame {cx, cz,
 * c, s} + bounds {x0, x1, z0, z1} in the lot frame (src/world/interiors.js header).
 */
function roomExit(from, dir) {
  // a rail car cabin wins (same rectangle maths in the car frame)
  const cab = R.cabin;
  if (cab) return rectExit(from, dir, cab.x, cab.z, cab.c, cab.s, cab);
  const I = G.interiors;
  const d = I && I.current;
  const f = d && d.frame;
  const b = d && d.bounds;
  if (!f || !b || !Number.isFinite(f.c)) return Infinity;
  return rectExit(from, dir, f.cx, f.cz, f.c, f.s, b);
}

function rectExit(from, dir, cx, cz, c, s, b) {
  const dx = from.x - cx;
  const dz = from.z - cz;
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const ux = dir.x * c - dir.z * s;
  const uz = dir.x * s + dir.z * c;
  const m = 0.3;
  let t = Infinity;
  if (ux > 1e-6) t = Math.min(t, (b.x1 - m - lx) / ux);
  else if (ux < -1e-6) t = Math.min(t, (b.x0 + m - lx) / ux);
  if (uz > 1e-6) t = Math.min(t, (b.z1 - m - lz) / uz);
  else if (uz < -1e-6) t = Math.min(t, (b.z0 + m - lz) / uz);
  return t < 0 ? 0 : t;
}

function damp(cur, target, lambda, dt) {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

function wrap(a) {
  a = a % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

function dampAngle(cur, target, lambda, dt) {
  return cur + wrap(target - cur) * (1 - Math.exp(-lambda * dt));
}

function clamp(x, a, b) {
  return x < a ? a : x > b ? b : x;
}

function smooth(t) {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

function setting(key, def) {
  const s = G.settings;
  if (!s || typeof s.get !== 'function') return def;
  try {
    const v = s.get(key, def);
    return v === undefined || v === null ? def : v;
  } catch (_) {
    return def;
  }
}

/** resolves what the rig looks at: {pos (render position), yaw, vehicle, entity, body} */
const tgt = { pos: _tpos, yaw: 0, vehicle: null, entity: null, body: null };
function resolveTarget(rig) {
  const e = rig.target || G.player;
  if (!e || !e.pos) return null;
  const v = e.vehicle || (e.type === 'vehicle' ? e : null);
  tgt.entity = e;
  tgt.vehicle = v || null;
  if (v) {
    tgt.pos.copy(v.model && v.model.group ? v.model.group.position : v.pos);
    tgt.yaw = v.yaw || 0;
    tgt.body = v.body || null;
  } else {
    tgt.pos.copy(e.renderPos || (e.character && e.character.group ? e.character.group.position : e.pos));
    tgt.yaw = e.yaw || 0;
    tgt.body = e.body || null;
  }
  return tgt;
}

function vehicleKind(v) {
  const ctx = v.inputContext;
  const d = v.def;
  if (ctx === 'bike') return 'bike';
  if (ctx === 'boat') return 'boat';
  if (ctx === 'heli') return 'heli';
  if (ctx === 'plane') return 'plane';
  if (ctx === 'tank') return 'tank';
  const c = d.flags && d.flags.controller;
  if (c === 'ufo' || d.engine === 'ufo') return 'ufo';
  if (d.class === 'truck' || d.class === 'bus' || d.dims.height > 2.4) return 'truck';
  return 'car';
}

/** crown of a vegetation record as a vertical capsule a→b (returns its radius) */
function crownOf(tr, a, b) {
  const h = tr.height > 0 ? tr.height : 6;
  const r = h * 0.3 + 0.45;
  a.set(tr.x, tr.y + Math.max(h * 0.3, 0.6), tr.z);
  b.set(tr.x, tr.y + Math.max(h - r * 0.6, h * 0.5), tr.z);
  return r;
}

const _u = new THREE.Vector3();
const _w = new THREE.Vector3();
const _r0 = new THREE.Vector3();
/** squared distance between segments p1→q1 and p2→q2 (Ericson, closest points) */
function segSegDist2(p1, q1, p2, q2) {
  _u.subVectors(q1, p1);
  _w.subVectors(q2, p2);
  _r0.subVectors(p1, p2);
  const a = _u.lengthSq();
  const e = _w.lengthSq();
  const f = _w.dot(_r0);
  let s = 0;
  let t = 0;
  if (a <= 1e-9 && e <= 1e-9) return _r0.lengthSq();
  if (a <= 1e-9) t = clamp(f / e, 0, 1);
  else {
    const c = _u.dot(_r0);
    if (e <= 1e-9) s = clamp(-c / a, 0, 1);
    else {
      const b = _u.dot(_w);
      const den = a * e - b * b;
      s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  const dx = p1.x + _u.x * s - (p2.x + _w.x * t);
  const dy = p1.y + _u.y * s - (p2.y + _w.y * t);
  const dz = p1.z + _u.z * s - (p2.z + _w.z * t);
  return dx * dx + dy * dy + dz * dz;
}

/** distance² from point c to segment a→b */
function segDist2(a, b, c) {
  _sq.subVectors(b, a);
  const L2 = _sq.lengthSq();
  let t = L2 > 1e-9 ? ((c.x - a.x) * _sq.x + (c.y - a.y) * _sq.y + (c.z - a.z) * _sq.z) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = a.x + _sq.x * t - c.x;
  const dy = a.y + _sq.y * t - c.y;
  const dz = a.z + _sq.z * t - c.z;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * line of sight from a camera position to a subject point: physics ray / sphere sweep against
 * terrain, buildings and props, a clearance ring of `margin` m around the lens, and the
 * vegetation crowns / trunks (trees far from the player may have no colliders).
 * → '' when clear, else the reason ('los' | 'margin' | 'tree' | 'canopy' | 'ground').
 */
function shotBlock(from, to, o) {
  const P = G.physics;
  const margin = o && o.margin >= 0 ? o.margin : 1.5;
  const skip = o && o.skipEnd >= 0 ? o.skipEnd : 2.5;
  losOpts.excludeBody = (o && o.excludeBody) || null;
  const W = G.world;
  if (W && W.heightAt) {
    const gy = W.heightAt(from.x, from.z);
    if (Number.isFinite(gy) && from.y < gy + 0.6) return 'ground';
  }
  _sd.subVectors(to, from);
  const len = _sd.length();
  if (P && P.raycast && len > skip + 0.1) {
    const G0 = P.GROUPS;
    losOpts.groups = G0.TERRAIN | G0.STATIC | G0.PROP;
    _sa.copy(_sd).multiplyScalar(1 / len);
    // the sweep stops short of the subject (its own wheels / ground contact)
    const hit = P.spherecast(from, _sa, 0.25, len - skip, losOpts);
    if (hit) return 'los';
    losOpts.groups = G0.STATIC | G0.PROP;
    for (let i = 0; i < PROBE_DIRS.length && margin > 0; i++) {
      const d = PROBE_DIRS[i];
      _sb.set(d[0], d[1], d[2]);
      if (P.raycast(from, _sb, margin, losOpts)) return 'margin';
    }
  }
  losOpts.excludeBody = null;
  const V = G.vegetation;
  if (V && typeof V.treesNear === 'function' && (!o || o.veg !== false)) {
    // crowns along the sight line (sampled every 8 m) and around the lens
    const steps = Math.max(1, Math.ceil(len / 8));
    for (let s = 0; s <= steps; s++) {
      const k = s / steps;
      if (len * (1 - k) < skip && s > 0) break;
      _sp.copy(from).addScaledVector(_sd, k);
      treeBuf.length = 0;
      let list;
      try {
        list = V.treesNear(_sp, s === 0 ? margin + 7 : 7, treeBuf);
      } catch (_) {
        list = null;
      }
      if (!list) break;
      for (let i = 0; i < list.length; i++) {
        const tr = list[i];
        if (!tr || tr.broken) continue;
        const cr = crownOf(tr, _sb, _sc);
        if (s === 0) {
          // the lens itself: outside the crown + margin and clear of the trunk
          if (segDist2(_sb, _sc, from) < (cr + margin) * (cr + margin)) {
            BLOCK.species = tr.species;
            return 'tree';
          }
          const tdx = from.x - tr.x;
          const tdz = from.z - tr.z;
          if (tdx * tdx + tdz * tdz < (margin + (tr.radius || 0.3)) ** 2 && from.y < tr.y + (tr.height || 6)) return 'tree';
        }
        // the sight line through a crown (the last metres at the subject are allowed)
        _sp.copy(to).addScaledVector(_sd, -skip / Math.max(len, 0.01));
        BLOCK.x = tr.x;
        BLOCK.y = tr.y;
        BLOCK.z = tr.z;
        BLOCK.h = tr.height;
        BLOCK.species = tr.species;
        // (the outer leaves are sparse: only the inner ~3/4 of the crown counts)
        if (segSegDist2(from, _sp, _sb, _sc) < cr * cr * 0.56) return 'canopy';
        // trunk: a vertical segment from the ground into the crown
        _sb.set(tr.x, tr.y, tr.z);
        if (segSegDist2(from, _sp, _sb, _sc) < ((tr.radius || 0.3) + 0.35) ** 2) return 'trunk';
      }
    }
  }
  return '';
}

// ---- title shot ------------------------------------------------------------------------------------
const LM_HEIGHT = { ferris_wheel: 62, radio_tower: 120, lighthouse: 26, stadium: 32, temple: 22, observatory: 22, train_station: 20, airport_terminal: 26, dam: 40, wind_turbine: 80, radio_telescope: 34, container_port: 46 };
const TITLE_DIST = 6.3;
const TITLE_OFF = 0.6;
const TITLE_H = 1.5;

function titleCam(px, py, pz, yaw, sc, out) {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return out.set(px - fx * TITLE_DIST * sc - fz * TITLE_OFF * sc, py + TITLE_H * sc, pz - fz * TITLE_DIST * sc + fx * TITLE_OFF * sc);
}

/** terrain / near colliders between the lens and a far point (far buildings have no colliders) */
function farBlocked(from, tx, ty, tz) {
  const W = G.world;
  const dx = tx - from.x;
  const dy = ty - from.y;
  const dz = tz - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 1)) return false;
  if (W && W.heightAt) {
    for (let i = 1; i <= 16; i++) {
      const k = i / 17;
      const gy = W.heightAt(from.x + dx * k, from.z + dz * k);
      if (Number.isFinite(gy) && gy > from.y + dy * k) return true;
    }
  }
  const P = G.physics;
  if (P && P.raycast) {
    losOpts.groups = P.GROUPS.STATIC | P.GROUPS.PROP;
    losOpts.excludeBody = null;
    _sb.set(dx / len, dy / len, dz / len);
    if (P.raycast(from, _sb, Math.min(len, 420), losOpts)) return true;
  }
  return false;
}

/** the current title shot still works (colliders stream in after the first pick) */
function titleValid(t, sc) {
  if (!TITLE.ok) return false;
  const px = t.pos.x;
  const py = t.pos.y;
  const pz = t.pos.z;
  titleCam(px, py, pz, TITLE.want, sc, _tc);
  _sp.set(px, py + 1.45 * sc, pz);
  if (shotBlock(_tc, _sp, { margin: 0.9, skipEnd: 0.5, excludeBody: t.body })) return false;
  if (Number.isFinite(TITLE.tx)) return !farBlocked(_tc, TITLE.tx, TITLE.ty, TITLE.tz);
  const P = G.physics;
  if (!P || !P.raycast) return true;
  losOpts.groups = P.GROUPS.STATIC | P.GROUPS.PROP;
  losOpts.excludeBody = null;
  _sb.set(Math.sin(TITLE.want), 0.03, Math.cos(TITLE.want));
  return !P.raycast(_sp, _sb, 25, losOpts);
}

/** chooses the title heading: a visible landmark, else the skyline, else the clearest street view */
function pickTitleShot(t, sc) {
  const px = t.pos.x;
  const py = t.pos.y;
  const pz = t.pos.z;
  TITLE.px = px;
  TITLE.pz = pz;
  TITLE.tries++;
  const W = G.world;
  const body = t.body;
  const cands = [];
  if (W && W.pois) {
    for (let i = 0; i < W.pois.length; i++) {
      const p = W.pois[i];
      const r = TITLE_TYPES.indexOf(p.type);
      if (r < 0) continue;
      const d = Math.hypot(p.x - px, p.z - pz);
      if (d < 200 || d > 2600) continue;
      const gy = Number.isFinite(p.y) ? p.y : W.heightAt ? W.heightAt(p.x, p.z) : 0;
      cands.push({ yaw: Math.atan2(p.x - px, p.z - pz), x: p.x, y: gy + (LM_HEIGHT[p.type] || 30) * 0.85, z: p.z, score: r * 0.15 + d / 2600, name: p.type });
    }
  }
  cands.sort((a, b) => a.score - b.score);
  if (cands.length > 6) cands.length = 6;
  // the downtown skyline (セントラル at the origin)
  const dd = Math.hypot(px, pz);
  const skyYaw = Math.atan2(-px, -pz);
  if (dd > 450) cands.push({ yaw: skyYaw, x: 0, y: (W && W.heightAt ? W.heightAt(0, 0) : 0) + 110, z: 0, score: 9, name: 'skyline' });
  // street views: every 30°, scored by how far the view runs open (down the street) and how
  // close it turns towards the skyline
  const y0 = t.yaw || 0;
  for (let i = 0; i < 12; i++) cands.push({ yaw: y0 + (i * Math.PI) / 6, x: NaN, y: 0, z: 0, score: 10 + i, name: 'street' });
  let best = null;
  let bestOpen = -1;
  _sp.set(px, py + 1.45 * sc, pz);
  const P = G.physics;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    titleCam(px, py, pz, c.yaw, sc, _tc);
    const why = shotBlock(_tc, _sp, { margin: 0.9, skipEnd: 0.5, excludeBody: body });
    if (why) continue;
    if (c.name === 'street') {
      let open = 300;
      if (P && P.raycast) {
        losOpts.groups = P.GROUPS.STATIC | P.GROUPS.PROP;
        losOpts.excludeBody = null;
        _sb.set(Math.sin(c.yaw), 0.03, Math.cos(c.yaw));
        const h = P.raycast(_sp, _sb, 300, losOpts);
        if (h) open = h.distance;
      }
      const toward = dd > 450 ? Math.cos(wrap(c.yaw - skyYaw)) : 0;
      const sOpen = open * (1 + 0.6 * toward) * (i === cands.length - 12 ? 1.15 : 1);
      if (open > 25 && sOpen > bestOpen) {
        bestOpen = sOpen;
        best = c;
      }
      continue;
    }
    if (!farBlocked(_tc, c.x, c.y, c.z)) {
      best = c;
      break;
    }
  }
  TITLE.ok = !!best;
  const c = best || { yaw: y0, x: NaN, y: 0, z: 0, name: 'street' };
  if (!Number.isFinite(TITLE.yaw) || TITLE.tries <= 1) TITLE.yaw = c.yaw;
  TITLE.want = c.yaw;
  TITLE.tx = c.x;
  TITLE.ty = c.y;
  TITLE.tz = c.z;
  TITLE.target = c.name;
}

/** zoom FOV of the equipped scoped weapon (G.weapons.aimFov), 0 when none */
function scopeFov() {
  const W = G.weapons;
  if (!W) return 0;
  let f = 0;
  try {
    f = Number(W.aimFov);
  } catch (_) {
    f = 0;
  }
  return f > 5 && f < 60 ? f : 0;
}

// ---- first-person head hiding -------------------------------------------------------------------

function findHeadBone(ch) {
  const sk = ch && ch.skeleton;
  if (!sk || !sk.bones) return null;
  for (let i = 0; i < sk.bones.length; i++) {
    const n = sk.bones[i].name;
    if (n === 'head' || n === 'Head') return sk.bones[i];
  }
  return null;
}

function hideHead(entity) {
  restoreHead();
  const ch = entity && entity.character;
  if (!ch) return;
  const bone = findHeadBone(ch);
  if (bone) {
    R.hiddenHead = bone;
    R.hiddenScale.copy(bone.scale);
  } else {
    R.hiddenChar = ch;
    ch.setVisible(false);
  }
}

function restoreHead() {
  if (R.hiddenHead) {
    R.hiddenHead.scale.copy(R.hiddenScale);
    R.hiddenHead = null;
  }
  if (R.hiddenChar) {
    R.hiddenChar.setVisible(true);
    R.hiddenChar = null;
  }
}

/**
 * follow camera squeezed against the character (tight rooms, back to a wall): below 0.8 m of boom
 * the player's character is hidden (shown again above 0.95 m, or in any other mode), so the
 * view shows the room instead of the back of the head. Only undoes its own hiding.
 */
function closeHide(rig, mode) {
  const p = G.player;
  const ch = p && p.character;
  const sc = p && p.scale > 0 ? p.scale : 1;
  const lim = (R.closeHid ? 0.95 : 0.8) * sc;
  const on = !!(ch && ch.group && ch.setVisible) && mode === 'follow' && !rig.target && !p.vehicle && !R.scoped && rig.distance > 0 && rig.distance < lim;
  if (on) {
    if (!R.closeHid && ch.group.visible) {
      ch.setVisible(false);
      R.closeHid = ch;
    }
  } else if (R.closeHid) {
    const c = R.closeHid;
    R.closeHid = null;
    if (c.group && !c.group.visible) c.setVisible(true);
  }
}

export const cameraRig = registerSystem({
  name: 'cameraRig',
  order: 65,
  runWhenPaused: true,

  /** 'follow' | 'aim' | 'first' | 'vehicle' | 'cinematic' | 'free' | 'photo' */
  mode: 'follow',
  /** horizontal look heading (rad) */
  yaw: 0,
  /** look pitch (rad, + = down) */
  pitch: FOOT_PITCH,
  /** current orbit distance (m, after collision) */
  distance: 4.2,
  /** current vertical field of view (deg) */
  fov: BASE_FOV,
  /** entity override set by setTarget (null = the player) */
  target: null,
  modes: MODES,
  /** the rig reads G.fx.shakeOffset / shakeRot itself (set in init when G.fx provides them) */
  consumesFxShake: false,
  /** camera below the water surface */
  underwater: false,
  /** free / photo camera: position, yaw, pitch (+ down), roll (rad), fov (deg) */
  free: { pos: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, fov: 60, speed: 10 },
  /** cinematic sub-mode: 'title' | 'death' */
  sub: 'title',
  /** blend time (s) used by the next mode switch when not given explicitly */
  blendTime: 0.45,
  /** setting 'cameraShake' (0..1) as applied this frame */
  shakeScale: 1,
  /** shake offset applied to the lens this frame (m; after the setting) — tests / tuning */
  shakeApplied: 0,
  /** aim pull strength applied this frame (setting 'autoAim' 0..1; 0 when no target) */
  aimPull: 0,
  /** true while a scoped weapon zooms from the eye (G.weapons.aimFov > 0) */
  scoped: false,
  /** true while the indoor framing is active (G.interiors.isIndoors) */
  indoors: false,
  /** last vehicle rig {dist, height, fov, pitch, lag, hinted, turret, kind} (read only) */
  rig: null,
  /** title shot {target: landmark type | 'skyline' | 'street', ok, yaw} (read only) */
  title: TITLE,
  /** reason of the last shotClear() refusal ('' = clear) and the tree behind it (debug) */
  lastBlock: '',
  blockInfo: BLOCK,

  /**
   * shotClear(from, to, {margin = 1.5, excludeBody, skipEnd = 2.5, veg = true}) → true when a
   * camera at `from` sees `to`: no terrain / building / prop on the sight line (sphere sweep,
   * stopping `skipEnd` m short of the subject), nothing solid within `margin` m of the lens, the
   * lens outside every tree crown (+ margin) and no crown / trunk across the line
   * (G.vegetation.treesNear, so trees without colliders count too). Allocation-free; a few casts.
   */
  shotClear(from, to, opts) {
    let why = 'error';
    try {
      why = from && to ? shotBlock(from, to, opts || null) : 'error';
    } catch (_) {
      why = 'error';
    }
    losOpts.excludeBody = null;
    this.lastBlock = why;
    return why === '';
  },

  /**
   * setMode(mode, {blend (s), sub}) — switches the camera mode with a smooth blend (unknown
   * names are ignored with one warning). `sub` selects the cinematic flavour ('title' | 'death').
   */
  setMode(mode, opts) {
    if (MODES.indexOf(mode) < 0) {
      if (!this._warned) {
        this._warned = true;
        console.warn('[MUGEN] cameraRig.setMode: unknown mode "' + mode + '"');
      }
      return;
    }
    const o = opts || null;
    if (mode === 'cinematic') {
      const sub = (o && o.sub) || 'title';
      if (sub === 'title' && (this.mode !== 'cinematic' || R.sub !== 'title')) {
        TITLE.tries = 0;
        TITLE.scanT = 0;
        TITLE.yaw = NaN;
        TITLE.D = 0;
        R.cineT = 0;
      }
      this.sub = R.sub = sub;
    }
    if (mode === this.mode) return;
    const prev = this.mode;
    this.mode = mode;
    if (mode !== 'aim') R.scoped = this.scoped = false;
    const cam = G.camera;
    if (mode === 'first') hideHead(this.target || G.player);
    else restoreHead();
    if (mode === 'free' || mode === 'photo') {
      const f = this.free;
      if (cam) {
        f.pos.copy(cam.position);
        _e.setFromQuaternion(cam.quaternion, 'YXZ');
        f.yaw = wrap(_e.y - Math.PI);
        f.pitch = -_e.x;
        f.roll = 0;
        f.fov = cam.fov;
      }
      blend.t = 1;
      return;
    }
    if (mode === 'vehicle') {
      R.idleLook = 10;
      const t = resolveTarget(this);
      const hp = t && t.vehicle && t.vehicle.cameraHints ? Number(t.vehicle.cameraHints.pitch) : NaN;
      this.pitch = Number.isFinite(hp) ? clamp(hp, -0.6, 1.2) : 0.22;
      if (t && t.vehicle) this.yaw = t.vehicle.yaw || t.yaw;
      R.revT = 0;
      R.boatY = NaN;
      R.vehYawPrev = NaN;
    } else if (prev === 'vehicle' && (mode === 'follow' || mode === 'aim')) {
      this.pitch = FOOT_PITCH;
    }
    if (prev === 'cinematic' && mode === 'follow') {
      const t = resolveTarget(this);
      if (t) this.yaw = t.yaw;
      this.pitch = FOOT_PITCH;
    }
    // follow ↔ aim blend through their damped parameters; everything else blends the pose
    const paramBlend = (prev === 'follow' && mode === 'aim') || (prev === 'aim' && mode === 'follow');
    const dur = o && o.blend !== undefined ? o.blend : prev === 'free' || prev === 'photo' ? 0 : mode === 'vehicle' || prev === 'vehicle' ? 0.6 : this.blendTime;
    if (!paramBlend && cam && dur > 0 && G.ready) {
      blend.pos.copy(cam.position);
      blend.quat.copy(cam.quaternion);
      blend.fov = cam.fov;
      blend.t = 0;
      blend.dur = dur;
    } else if (!paramBlend) blend.t = 1;
    R.curDist = -1;
    R.pivotY = NaN;
  },

  /** blendTo(mode) — alias of setMode with the default blend */
  blendTo(mode) {
    this.setMode(mode);
  },

  /** shake(amount 0..1+, duration s) — camera shake (G.fx trauma when available). */
  shake(amount, duration) {
    const a = Number(amount) || 0;
    if (a <= 0) return;
    if (this.consumesFxShake && G.fx && typeof G.fx.shake === 'function') {
      G.fx.shake(Math.min(1, a));
      return;
    }
    if (a >= R.shakeAmp * (1 - R.shakeTime / R.shakeDur)) {
      R.shakeAmp = Math.min(2, a);
      R.shakeDur = duration > 0 ? duration : 0.45;
      R.shakeTime = 0;
    }
  },

  /** kick(pitch) — recoil: tilts the view up by `pitch` rad and springs back. */
  kick(pitch) {
    const k = Number(pitch) || 0;
    R.kickVel += k * 22;
  },

  /** setTarget(entity | null) — follow another entity (null = back to the player). */
  setTarget(entity) {
    restoreHead();
    this.target = entity || null;
    if (this.mode === 'first') hideHead(this.target || G.player);
    R.curDist = -1;
    R.pivotY = NaN;
  },

  /** getForward(out?) → unit view direction of the camera (world space; new Vector3 without out). */
  getForward(out) {
    if (!out) out = new THREE.Vector3();
    const cam = G.camera;
    if (cam) return cam.getWorldDirection(out);
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, -Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  },

  /** snap() — drops all smoothing and puts the camera behind the target (after teleports). */
  snap() {
    const t = resolveTarget(this);
    if (t) this.yaw = t.vehicle ? t.vehicle.yaw : t.yaw;
    if (this.mode === 'follow' || this.mode === 'aim') this.pitch = FOOT_PITCH;
    R.curDist = -1;
    R.idleLook = 10;
    R.kick = 0;
    R.kickVel = 0;
    R.pivotY = NaN;
    R.boatY = NaN;
    blend.t = 1;
    this._place(0);
  },

  /** cycle() — next view for the current context (camera button). */
  cycle() {
    const p = G.player;
    if (this.mode === 'vehicle') {
      R.vehicleZoom = (R.vehicleZoom + 1) % 3;
      if (R.vehicleZoom === 2) {
        R.vehicleZoom = 0;
        this.setMode('first');
      }
    } else if (this.mode === 'first') this.setMode(p && p.vehicle ? 'vehicle' : 'follow');
    else if (this.mode === 'follow' || this.mode === 'aim') this.setMode('first');
  },

  init() {
    const p = G.physics.GROUPS;
    castOpts.groups = p.TERRAIN | p.STATIC;
    this.fov = BASE_FOV;
    // trauma shake from the fx module
    this.consumesFxShake = !!(G.fx && G.fx.shakeOffset && G.fx.shakeRot);
    G.events.on('vehicle:collision', (e) => {
      const p2 = G.player;
      if (!e || !p2 || !p2.vehicle || e.vehicle !== p2.vehicle) return;
      const dv = e.dv || (e.impulse ? e.impulse / Math.max(500, p2.vehicle.def.mass || 1200) : 0);
      if (dv > 2) this.shake(Math.min(1, dv / 18), 0.5);
    });
    // indoor framing (the interiors module may also be polled: isIndoors)
    G.events.on('interior:enter', () => {
      R.indoor = true;
      R.ceilT = 0;
    });
    G.events.on('interior:exit', () => {
      R.indoor = false;
    });
    G.events.on('title:closed', (e) => {
      if (e && e.newGame) this.startPose();
    });
  },

  start() {
    this.consumesFxShake = !!(G.fx && G.fx.shakeOffset && G.fx.shakeRot);
    this.snap();
  },

  /**
   * startPose() — new game: turn the player toward the parked starter car, a little off-axis, so
   * the follow camera sits on the far side of the character: the first frame shows the character
   * in front of the car with nothing between them and the camera (the car never fills the frame).
   * Picks the first off-axis angle whose camera spot has a clear shot to the head. → bool
   */
  startPose() {
    const p = G.player;
    const car = G.traffic && G.traffic.starter;
    if (!p || !p.pos || p.vehicle || p.state !== 'foot' || !car || !car.pos || car.alive === false || car.driver) return false;
    const dx = car.pos.x - p.pos.x;
    const dz = car.pos.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.5 || d > 40) return false;
    const base = Math.atan2(dx, dz);
    const head = new THREE.Vector3(p.pos.x, p.pos.y + 1.5, p.pos.z);
    const spot = new THREE.Vector3();
    let yaw = base - 0.45;
    // negative first: the car shows on the left of the character, clear of the right-hand action pill
    const OFFS = [-0.45, 0.45, -0.75, 0.75, -0.3, 0.3, -1.05, 1.05];
    for (let i = 0; i < OFFS.length; i++) {
      const a = base + OFFS[i];
      spot.set(p.pos.x - Math.sin(a) * 5, p.pos.y + 2.2, p.pos.z - Math.cos(a) * 5);
      if (this.shotClear(spot, head, { margin: 0.5, skipEnd: 0.6 })) {
        yaw = a;
        break;
      }
    }
    try {
      if (typeof p.teleport === 'function') p.teleport(p.pos.x, p.pos.y, p.pos.z, wrap(yaw));
    } catch (err) {
      return false;
    }
    this.snap();
    return true;
  },

  lateUpdate(dt) {
    // first person: the head bone (and hair / hat on it) collapses after the character's own
    // per-frame pose (which rewrites bone scales); restored when leaving the mode
    if (R.hiddenHead) R.hiddenHead.scale.setScalar(0.001);
    if (G.debug && G.debug.camActive) return;
    const freeMode = this.mode === 'free' || this.mode === 'photo';
    if (G.time.paused && !freeMode) return;
    const rdt = G.time.paused || freeMode ? Math.min(0.1, G.time.realDt || dt) : dt;
    const input = G.input;
    const p = G.player;
    const ss = Number(setting('cameraShake', 1));
    this.shakeScale = R.shakeScale = Number.isFinite(ss) ? clamp(ss, 0, 1) : 1;
    const I = G.interiors;
    this.indoors = !!(I && typeof I.isIndoors === 'boolean' ? I.isIndoors : R.indoor) && !this.target;

    // look input (sensitivity: the user's setting is applied by input; aim is slower)
    let ldx = input.look.dx;
    let ldy = input.look.dy;
    if (this.mode === 'aim') {
      const s = Number(setting('aimSensitivity', 0.62)) || 0.62;
      const zoom = this.fov < 40 ? this.fov / 60 : 1;
      ldx *= s * zoom;
      ldy *= s * zoom;
    }
    if (freeMode) {
      const f = this.free;
      f.yaw = wrap(f.yaw - ldx);
      f.pitch = clamp(f.pitch + ldy, -1.5, 1.5);
    } else if (ldx !== 0 || ldy !== 0) {
      this.yaw -= ldx;
      this.pitch += ldy;
      R.idleLook = 0;
    } else R.idleLook += rdt;
    if (!Number.isFinite(this.yaw)) this.yaw = 0;
    if (!Number.isFinite(this.pitch)) this.pitch = 0;
    this.pitch = clamp(this.pitch, PITCH_MIN, PITCH_MAX);
    this.yaw = wrap(this.yaw);

    if (input.btn('camera').pressed && input.context !== 'menu' && !freeMode) this.cycle();

    // follow ↔ aim follows the player's aiming flag
    if (!this.target && p) {
      if (this.mode === 'follow' && p.aiming && !p.vehicle) this.setMode('aim');
      else if (this.mode === 'aim' && (!p.aiming || p.vehicle)) this.setMode('follow');
    }

    if (freeMode) {
      const f = this.free;
      const speed = (input.btn('sprint').down ? 4 : 1) * (f.speed > 0 ? f.speed : 10) * rdt;
      const cy = Math.cos(f.yaw);
      const sy = Math.sin(f.yaw);
      const cp = Math.cos(f.pitch);
      const mx = input.move.x;
      const my = input.move.y;
      f.pos.x += (sy * cp * my - cy * mx) * speed;
      f.pos.z += (cy * cp * my + sy * mx) * speed;
      f.pos.y += (-Math.sin(f.pitch) * my + (input.btn('jump').down ? 1 : 0) - (input.btn('crouch').down ? 1 : 0)) * speed;
      const w = G.world;
      if (w && w.heightAt) {
        const gy = w.heightAt(f.pos.x, f.pos.z);
        if (Number.isFinite(gy) && f.pos.y < gy + 0.3) f.pos.y = gy + 0.3;
      }
    }
    this._place(rdt);
  },

  /** computes the desired pose of the current mode, blends, shakes and applies it (dt = 0 snaps) */
  _place(dt) {
    const cam = G.camera;
    if (!cam) return;
    const mode = this.mode;
    want.near = 0.12;
    if (mode === 'free' || mode === 'photo') this._poseFree();
    else if (!this._poseOrbit(dt)) return;
    closeHide(this, mode);

    // blend from the previous mode's pose
    if (blend.t < 1 && dt > 0) {
      blend.t = Math.min(1, blend.t + dt / Math.max(0.01, blend.dur));
      const k = smooth(blend.t);
      cam.position.lerpVectors(blend.pos, want.pos, k);
      cam.quaternion.slerpQuaternions(blend.quat, want.quat, k);
      this.fov = blend.fov + (want.fov - blend.fov) * k;
    } else {
      blend.t = 1;
      cam.position.copy(want.pos);
      cam.quaternion.copy(want.quat);
      this.fov = dt > 0 && mode !== 'free' && mode !== 'photo' ? damp(this.fov, want.fov, 5, dt) : want.fov;
    }

    // recoil kick: a damped spring tilting the view up
    if (dt > 0) {
      R.kickVel += (-R.kick * 160 - R.kickVel * 18) * dt;
      R.kick += R.kickVel * dt;
      if (Math.abs(R.kick) < 1e-5 && Math.abs(R.kickVel) < 1e-4) R.kick = R.kickVel = 0;
    }
    if (R.kick !== 0) cam.rotateX(clamp(R.kick, -0.2, 0.2));

    // shake (× the 画面の揺れ setting)
    let applied = 0;
    if (mode !== 'photo') {
      const fx = G.fx;
      const sk = R.shakeScale;
      if (this.consumesFxShake && fx && fx.shakeOffset && fx.shakeRot && sk > 0) {
        const o = fx.shakeOffset;
        const r = fx.shakeRot;
        const k = (mode === 'first' || this.scoped ? 0.4 : 1) * sk;
        applied += Math.hypot(o.x, o.y, o.z) * k;
        cam.position.x += o.x * k;
        cam.position.y += o.y * k;
        cam.position.z += o.z * k;
        cam.rotateX(r.x * k);
        cam.rotateY(r.y * k);
        cam.rotateZ(r.z * k);
      }
      if (R.shakeAmp > 0) {
        R.shakeTime += dt;
        const k = 1 - R.shakeTime / R.shakeDur;
        if (k <= 0) R.shakeAmp = 0;
        else if (sk > 0) {
          const a = R.shakeAmp * k * k * sk;
          applied += a * 0.12;
          const t = G.time.now * 31;
          cam.position.x += Math.sin(t * 1.3) * a * 0.12;
          cam.position.y += Math.sin(t * 1.7 + 1) * a * 0.12;
          cam.rotateZ(Math.sin(t * 2.1 + 2) * a * 0.025);
          cam.rotateX(Math.sin(t * 1.9 + 3) * a * 0.02);
        }
      }
    }
    this.shakeApplied = applied;

    // keep the lens out of the water surface band (the water module tints the view)
    const wl = G.world && G.world.waterLevelAt ? G.world.waterLevelAt(cam.position.x, cam.position.z) : -Infinity;
    if (Number.isFinite(wl) && mode !== 'free' && mode !== 'photo') {
      const p = G.player;
      const diving = p && p.state === 'swim' && p.pos.y + 1.62 * (p.scale || 1) < wl - 0.05;
      const d = cam.position.y - wl;
      if (Math.abs(d) < 0.3) cam.position.y = diving ? wl - 0.3 : wl + 0.3;
    }
    const water = G.water;
    this.underwater = water && typeof water.cameraUnderwater === 'boolean' ? water.cameraUnderwater : Number.isFinite(wl) && cam.position.y < wl;

    // projection: fov, near plane by mode / quality, far plane at least the sky dome
    const q = G.quality && G.quality.level;
    let near = want.near * (q === 'low' ? 1.5 : 1);
    if (Math.abs(this.fov - R.lastFov) > 0.02 || Math.abs(near - R.lastNear) > 1e-4) {
      R.lastFov = this.fov;
      R.lastNear = near;
      cam.fov = this.fov;
      cam.near = near;
      if (cam.far < CONFIG.CAMERA_FAR) cam.far = CONFIG.CAMERA_FAR;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();

    // speed lines + audio listener
    const tv = tgt.vehicle && mode !== 'free' && mode !== 'photo' ? Math.abs(tgt.vehicle.speed || 0) : 0;
    const sfx = tv > 32 ? Math.min(0.6, (tv - 32) / 60) : 0;
    if (Math.abs(sfx - R.speedFx) > 0.01) {
      R.speedFx = sfx;
      if (G.renderer && G.renderer.post) G.renderer.post.set('speedLines', sfx);
    }
    if (G.audio && G.audio.setListener) {
      cam.getWorldDirection(_v);
      G.audio.setListener(cam.position, _v);
    }
  },

  _poseFree() {
    const f = this.free;
    want.pos.copy(f.pos);
    _e.set(-f.pitch, f.yaw + Math.PI, f.roll || 0, 'YXZ');
    want.quat.setFromEuler(_e);
    want.fov = f.fov > 5 && f.fov < 140 ? f.fov : 60;
    want.near = 0.1;
    this.distance = 0;
  },

  /** orbit-style modes (follow / aim / first / vehicle / cinematic) → false without a target */
  _poseOrbit(dt) {
    const t = resolveTarget(this);
    if (!t) return false;
    const mode = this.mode;
    const p = t.entity;
    const v = t.vehicle;
    const sc = p && p.scale > 0 ? p.scale : 1;
    let pitch = this.pitch;

    // ---- first person -----------------------------------------------------------------------
    if (mode === 'first') {
      // turn with the vehicle
      if (v) {
        if (Number.isFinite(R.vehYawPrev) && dt > 0) this.yaw = wrap(this.yaw + wrap(v.yaw - R.vehYawPrev));
        R.vehYawPrev = v.yaw;
      }
      const ch = p && p.character;
      let ok = false;
      if (ch && ch.bone) {
        const head = ch.bone('head');
        if (head) {
          ch.group.updateMatrixWorld();
          head.getWorldPosition(want.pos);
          ok = Number.isFinite(want.pos.x);
        }
      }
      if (!ok) want.pos.set(t.pos.x, t.pos.y + (p && p.crouching ? 1.05 : 1.62) * sc, t.pos.z);
      want.pos.y += 0.06 * sc;
      want.pos.x += Math.sin(this.yaw) * 0.1 * sc;
      want.pos.z += Math.cos(this.yaw) * 0.1 * sc;
      _e.set(-pitch, this.yaw + Math.PI, 0, 'YXZ');
      want.quat.setFromEuler(_e);
      want.fov = p && p.aiming ? 62 : 78;
      want.near = 0.05;
      this.distance = 0;
      return true;
    }
    R.vehYawPrev = NaN;

    // ---- scoped zoom (G.weapons.aimFov > 0): the lens moves to the eye ----------------------------
    const zf = mode === 'aim' && !v && !this.target ? scopeFov() : 0;
    const scoped = zf > 0 && !!p && p.state !== 'swim';
    if (scoped !== R.scoped) {
      R.scoped = this.scoped = scoped;
      if (scoped) hideHead(p);
      else restoreHead();
      const cam = G.camera;
      if (cam && dt > 0 && G.ready) {
        blend.pos.copy(cam.position);
        blend.quat.copy(cam.quaternion);
        blend.fov = cam.fov;
        blend.t = 0;
        blend.dur = 0.18;
      }
      R.curDist = -1;
    }
    if (scoped) {
      const ch = p.character;
      let ok = false;
      if (ch && ch.bone) {
        const head = ch.bone('head');
        if (head) {
          ch.group.updateMatrixWorld();
          head.getWorldPosition(want.pos);
          ok = Number.isFinite(want.pos.x);
        }
      }
      if (!ok) want.pos.set(t.pos.x, t.pos.y + (p.crouching ? 1.05 : 1.62) * sc, t.pos.z);
      want.pos.y += 0.07 * sc;
      want.pos.x += Math.sin(this.yaw) * 0.16 * sc;
      want.pos.z += Math.cos(this.yaw) * 0.16 * sc;
      _e.set(-pitch, this.yaw + Math.PI, 0, 'YXZ');
      want.quat.setFromEuler(_e);
      want.fov = zf;
      want.near = 0.05;
      this.distance = 0;
      R.fovP = zf;
      return true;
    }

    let dist;
    let focusH;
    let shoulder = 0;
    let frame = FOOT_FRAME;
    let fov = BASE_FOV;
    let minDist = 0.5;
    let roll = 0;
    let lagY = 10;
    // inside a monorail car: a tight room (short boom kept inside the car, under its roof)
    R.cabin = null;
    if (!v && mode !== 'cinematic' && p && p === G.player) {
      const rail = G.transit && G.transit.rail;
      if (rail && rail.cabinAt) R.cabin = rail.cabinAt(t.pos) || null;
    }
    const tight = this.indoors || !!R.cabin;

    if (mode === 'cinematic') {
      R.cineT += dt;
      if (R.sub === 'death') {
        if (dt > 0) this.yaw += dt * 0.2;
        this.pitch = damp(this.pitch, 0.55, 1.5, dt);
        dist = 5.2 * sc;
        focusH = 0.4 * sc;
        fov = 58;
      } else if (!v && p) {
        return this._poseTitle(t, p, dt, sc);
      } else {
        if (dt > 0) this.yaw += dt * 0.07;
        this.pitch = 0.1 + 0.05 * Math.sin(R.cineT * 0.15);
        dist = (v ? v.def.dims.length + 7 : 8.5) * sc;
        focusH = 1.55 * sc;
        fov = 54;
      }
      pitch = this.pitch;
      shoulder = 0;
      frame = 0.04;
      lagY = 4;
    } else if (v) {
      const r = this._vehicleRig(v, dt);
      dist = r.dist;
      focusH = r.height;
      fov = r.fov;
      minDist = r.minDist;
      frame = VEHICLE_FRAME;
      roll = r.roll;
      lagY = r.lagY;
      pitch = this.pitch;
      want.near = r.near;
    } else {
      // on foot (follow / aim)
      const aim = mode === 'aim';
      const swim = p && p.state === 'swim';
      const crouch = p && p.crouching;
      const hs = p && p.velocity ? Math.hypot(p.velocity.x, p.velocity.z) : 0;
      let dWant = (swim ? 4.6 : crouch ? 3.7 : 4.2) + (p && p.sprinting ? 0.45 : 0) + (p && p.carrying ? 0.35 : 0);
      let sWant = 0.22;
      let hWant = crouch ? 1.08 : swim ? 1.25 : 1.45;
      if (p && p.state === 'parachute') {
        // pilot + canopy in frame
        dWant = 9.5;
        hWant = 2.5;
      } else if (p && (p.state === 'glide' || p.state === 'jetpack')) dWant = 6.5;
      let fWant = BASE_FOV + (p && p.sprinting ? 4 : 0);
      let frWant = FOOT_FRAME;
      const indoor = tight && !aim;
      if (indoor) {
        // rooms: a shorter, lower boom and a wider lens (walls / ceiling handled below)
        dWant = Math.min(dWant, crouch ? 2.6 : 3.0);
        hWant = crouch ? 1.0 : 1.32;
        fWant = BASE_FOV + 6;
        frWant = 0.06;
      }
      if (aim) {
        // over the right shoulder. Portrait: far enough that the character (≈ 0.5 m wide) keeps
        // to ≤ 25 % of the frame width, centred at a quarter of the width (crosshair area clear)
        const cam = G.camera;
        const aspect = cam && cam.aspect > 0 ? cam.aspect : 0.46;
        fWant = 60;
        const halfW = Math.tan((fWant * Math.PI) / 360) * aspect; // visible half-width per metre
        dWant = clamp(0.5 / (0.235 * 2 * halfW), 2.5, 4.6) * (tight ? 0.8 : 1);
        sWant = clamp(0.5 * dWant * halfW, 0.22, 0.75);
        hWant = crouch ? 1.15 : 1.58;
        frWant = 0.04;
      }
      const k = dt > 0 ? 1 - Math.exp(-11 * dt) : 1;
      R.dist += (dWant * sc - R.dist) * k;
      R.shoulder += (sWant * sc - R.shoulder) * k;
      R.focusH += (hWant * sc - R.focusH) * k;
      R.frame += (frWant - R.frame) * k;
      R.fovP += (fWant - R.fovP) * k;
      dist = R.dist;
      shoulder = R.shoulder;
      focusH = R.focusH;
      frame = R.frame;
      fov = R.fovP;
      minDist = 0.45 * sc;
      // gentle auto-align behind the movement (not while aiming / looking around)
      if (!aim && dt > 0 && R.idleLook > 1.3 && hs > 1.2 && p && p.state !== 'ragdoll') {
        const mv = Math.atan2(p.velocity.x, p.velocity.z);
        const diff = wrap(mv - this.yaw);
        if (Math.abs(diff) < 2.0) this.yaw = dampAngle(this.yaw, mv, 0.35 + Math.min(1.4, hs * 0.16), dt);
        this.pitch = damp(this.pitch, FOOT_PITCH, 0.9, dt);
      }
      // aim pull towards the player's target (setting 自動照準 'autoAim' 0..1)
      this.aimPull = 0;
      if (aim && dt > 0 && p && p.aimTarget && p.aimTarget.pos) {
        const s = clamp(Number(setting('autoAim', 0.5)) || 0, 0, 1);
        if (s > 0) {
          const ap = p.aimTarget.pos;
          const ty = Math.atan2(ap.x - t.pos.x, ap.z - t.pos.z);
          const dh = Math.hypot(ap.x - t.pos.x, ap.z - t.pos.z);
          const tp = Math.atan2(t.pos.y + 1.5 * sc - (ap.y + (p.aimTarget.height || 1.6) * 0.62), Math.max(0.5, dh));
          if (Math.abs(wrap(ty - this.yaw)) < 0.4) {
            this.aimPull = s;
            this.yaw = dampAngle(this.yaw, ty, s * 6, dt);
            this.pitch = damp(this.pitch, tp, s * 4, dt);
          }
        }
      }
      pitch = this.pitch;
      lagY = p && !p.grounded && p.state === 'foot' ? 6 : 14;
      // short portrait screens: the touch cluster covers more of the frame
      const rw = G.renderer ? G.renderer.width : 0;
      const rh = G.renderer ? G.renderer.height : 0;
      if (rw > 0 && rh > 0) {
        const kk = clamp((2.16 - rh / rw) / 0.4, 0, 1);
        if (kk > 0) {
          frame -= (frame + 0.05) * kk * (aim ? 0.4 : 1);
          dist *= 1 + 0.1 * kk;
        }
      }
    }

    // pivot (vertical lag absorbs steps / jumps)
    const ty = t.pos.y + focusH;
    if (!Number.isFinite(R.pivotY) || dt <= 0 || Math.abs(R.pivotY - ty) > 6) R.pivotY = ty;
    else R.pivotY = damp(R.pivotY, ty, lagY, dt);
    _pivot.set(t.pos.x, R.pivotY, t.pos.z);

    const cp = Math.cos(pitch);
    _fwd.set(Math.sin(this.yaw) * cp, -Math.sin(pitch), Math.cos(this.yaw) * cp);
    _right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    castOpts.excludeBody = t.body;
    // shoulder offset (collision-checked)
    _shoulder.copy(_pivot);
    if (shoulder > 0) {
      const h = G.physics.spherecast(_pivot, _right, 0.16, shoulder, castOpts);
      const s = h ? Math.max(0, h.distance - 0.05) : shoulder;
      _shoulder.addScaledVector(_right, s);
    }
    // boom collision: sweep a small sphere from the shoulder back towards the camera (wider
    // indoors so the lens never grazes a wall or shelf)
    _back.copy(_fwd).multiplyScalar(-1);
    let allowed = dist;
    const indoorNow = tight && !v && mode !== 'cinematic';
    const hit = G.physics.spherecast(_shoulder, _back, indoorNow ? 0.26 : 0.2, dist, castOpts);
    if (hit) allowed = Math.max(minDist, hit.distance - 0.05);
    // indoors the lens stays inside the room (windows / open doors are not walls to the sweep)
    if (indoorNow) allowed = Math.max(minDist, Math.min(allowed, roomExit(_shoulder, _back)));
    // indoors, boxed in (back to a wall / window): whisker probes swing the camera round to the
    // side of the room with space, only once the player has stood still for a while and is not
    // steering the view (a turning camera would bend the walk: move input is camera-relative)
    if (dt > 0) {
      const pv = p && p.velocity;
      R.stillT = pv && Math.hypot(pv.x, pv.z) < 0.3 ? R.stillT + dt : 0;
    }
    if (indoorNow && dt > 0 && mode === 'follow' && R.idleLook > 1.5 && R.stillT > 1.5 && allowed < dist * 0.7) {
      R.whiskT -= dt;
      if (R.whiskT <= 0) {
        R.whiskT = 0.2;
        let best = allowed;
        R.whiskOff = 0;
        for (let i = 0; i < WHISK.length; i++) {
          const yo = this.yaw + WHISK[i];
          _v.set(-Math.sin(yo) * cp, Math.sin(pitch), -Math.cos(yo) * cp);
          const wh = G.physics.spherecast(_shoulder, _v, 0.26, dist, castOpts);
          const free = Math.min(wh ? wh.distance - 0.05 : dist, roomExit(_shoulder, _v));
          if (free > best + 0.6) {
            best = free;
            R.whiskOff = WHISK[i];
          }
        }
      }
      if (R.whiskOff !== 0) this.yaw = dampAngle(this.yaw, this.yaw + R.whiskOff, 1.2, dt);
    } else {
      R.whiskOff = 0;
      R.whiskT = 0;
    }
    if (R.curDist < 0 || dt <= 0) R.curDist = allowed;
    else if (allowed < R.curDist) R.curDist = damp(R.curDist, allowed, 28, dt);
    else R.curDist = damp(R.curDist, allowed, 2.6, dt);
    if (R.curDist > dist) R.curDist = dist;
    castOpts.excludeBody = null;
    this.distance = R.curDist;
    _pos.copy(_shoulder).addScaledVector(_back, R.curDist);
    // never below the terrain
    const world = G.world;
    if (world && world.heightAt) {
      const gy = world.heightAt(_pos.x, _pos.z);
      if (Number.isFinite(gy) && _pos.y < gy + 0.3) _pos.y = gy + 0.3;
    }
    // indoors: stay under the ceiling (probed straight up from the pivot a few times a second)
    if (indoorNow) {
      R.ceilT -= dt;
      if (R.cabin) R.ceilY = R.cabin.ceilY;
      else if (R.ceilT <= 0 || !Number.isFinite(R.ceilY)) {
        R.ceilT = 0.25;
        _v.set(0, 1, 0);
        castOpts.excludeBody = t.body;
        const up = G.physics.raycast(_pivot, _v, 6, castOpts);
        castOpts.excludeBody = null;
        R.ceilY = up ? up.point.y : NaN;
      }
      if (Number.isFinite(R.ceilY) && _pos.y > R.ceilY - 0.3) _pos.y = Math.max(_pivot.y - 0.2, R.ceilY - 0.3);
    } else R.ceilY = NaN;
    want.pos.copy(_pos);
    _look.set(_shoulder.x, _shoulder.y + R.curDist * frame, _shoulder.z);
    _m.lookAt(_pos, _look, UPV);
    want.quat.setFromRotationMatrix(_m);
    if (roll !== 0) {
      _qv.setFromAxisAngle(_v.set(0, 0, 1), roll);
      want.quat.multiply(_qv);
    }
    want.fov = fov;
    return true;
  },

  /**
   * title shot: a slow dolly behind the player towards a visible landmark (else the downtown
   * skyline, else the clearest street view), the player in the lower third and left of centre;
   * the boom is collision-checked every frame and the shot re-picked while chunks stream in.
   */
  _poseTitle(t, p, dt, sc) {
    const px = t.pos.x;
    const py = t.pos.y;
    const pz = t.pos.z;
    TITLE.scanT -= dt;
    const moved = !(Math.abs(px - TITLE.px) < 1.5 && Math.abs(pz - TITLE.pz) < 1.5);
    if (moved || TITLE.scanT <= 0) {
      TITLE.scanT = TITLE.ok ? 2 : 1;
      if (moved) TITLE.tries = 0;
      // re-validated all along (building / tree colliders stream in after the first pick)
      if (moved || !titleValid(t, sc)) pickTitleShot(t, sc);
      if (moved) TITLE.yaw = TITLE.want;
    }
    if (!Number.isFinite(TITLE.yaw)) TITLE.yaw = TITLE.want;
    TITLE.yaw = dt > 0 ? dampAngle(TITLE.yaw, TITLE.want, 0.6, dt) : TITLE.want;
    const k = R.cineT;
    // dolly: a slow push-in / pull-out with a sideways truck and a breath of height
    const yaw = TITLE.yaw + 0.06 * Math.sin(k * 0.031);
    let D = (TITLE_DIST - 0.7 * (0.5 - 0.5 * Math.cos(k * 0.045))) * sc;
    const off = (TITLE_OFF + 0.22 * Math.sin(k * 0.027)) * sc;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    _pivot.set(px, py + 1.45 * sc, pz);
    // boom collision (sphere from the head back to the lens)
    _pos.set(px - fx * D - fz * off, py + (TITLE_H + 0.06 * Math.sin(k * 0.05)) * sc, pz - fz * D + fx * off);
    _back.subVectors(_pos, _pivot);
    const bl = _back.length();
    _back.multiplyScalar(1 / Math.max(bl, 1e-4));
    castOpts.excludeBody = t.body;
    const hit = G.physics.spherecast(_pivot, _back, 0.25, bl, castOpts);
    castOpts.excludeBody = null;
    const allowed = hit ? Math.max(1.2 * sc, hit.distance - 0.1) : bl;
    if (!(TITLE.D > 0) || dt <= 0) TITLE.D = allowed;
    else TITLE.D = allowed < TITLE.D ? damp(TITLE.D, allowed, 12, dt) : damp(TITLE.D, allowed, 1.5, dt);
    _pos.copy(_pivot).addScaledVector(_back, Math.min(TITLE.D, bl));
    const W = G.world;
    if (W && W.heightAt) {
      const gy = W.heightAt(_pos.x, _pos.z);
      if (Number.isFinite(gy) && _pos.y < gy + 0.4) _pos.y = gy + 0.4;
    }
    D = Math.hypot(_pos.x - px, _pos.z - pz);
    // heading: the landmark stays put while the lens trucks; pitch puts the chest at ~60 %
    let hy = yaw;
    if (Number.isFinite(TITLE.tx)) hy = Math.atan2(TITLE.tx - _pos.x, TITLE.tz - _pos.z);
    const fov = 54;
    const chest = Math.atan2(_pos.y - (py + 1.2 * sc), Math.max(0.5, D));
    let pitch = chest - Math.atan(0.2 * Math.tan((fov * Math.PI) / 360));
    if (Number.isFinite(TITLE.tx)) {
      // keep the landmark below the logo band (top 40 %) when it stands tall and near
      const lm = -Math.atan2(TITLE.ty - _pos.y, Math.hypot(TITLE.tx - _pos.x, TITLE.tz - _pos.z));
      const topK = Math.atan(0.25 * Math.tan((fov * Math.PI) / 360));
      if (lm < pitch - topK) pitch = Math.max(pitch - 0.08, lm + topK);
    }
    pitch = clamp(pitch, -0.3, 0.35);
    this.yaw = hy;
    this.pitch = pitch;
    want.pos.copy(_pos);
    _e.set(-pitch, hy + Math.PI, 0, 'YXZ');
    want.quat.setFromEuler(_e);
    want.fov = fov;
    this.distance = D;
    R.curDist = -1;
    R.pivotY = NaN;
    return true;
  },

  /** vehicle chase rig: distance, height, fov, auto-follow, look-into-turn, reverse flip */
  _vehicleRig(v, dt) {
    const out = this._vrig || (this.rig = this._vrig = { dist: 6, height: 1.5, fov: BASE_FOV, minDist: 2, roll: 0, lagY: 12, near: 0.2, pitch: 0.2, lag: 4, hinted: false, turret: false, kind: 'car' });
    const d = v.def.dims;
    const kind = vehicleKind(v);
    const sp = Math.abs(v.speed || 0);
    const f = clamp(sp / Math.max(15, v.def.maxSpeed || 30), 0, 1);
    let dist;
    let height;
    let pitch0;
    let lag;
    let fovBoost = 13;
    let distBoost = 0.2;
    out.lagY = 12;
    out.roll = 0;
    out.near = 0.2;
    switch (kind) {
      case 'bike':
        dist = 3.6 + d.length * 0.25;
        height = 1.3;
        pitch0 = 0.16;
        lag = 6;
        fovBoost = 15;
        out.roll = -(v.visual && v.visual.roll ? v.visual.roll : 0) * 0.3;
        break;
      case 'truck':
        dist = d.length * 0.62 + 5.2;
        height = d.height + 0.35;
        pitch0 = 0.21;
        lag = 3;
        break;
      case 'boat':
        // plain dims fallback; boats normally carry cameraHints (vehicles/boat.js: further back,
        // higher, a lazier lag) which win below
        dist = d.length * 0.6 + 4.2;
        height = d.height + 1.0;
        pitch0 = 0.2;
        lag = 3;
        out.lagY = 2.2;
        break;
      case 'heli':
        dist = 10 + d.length * 0.35;
        height = d.height * 0.55;
        pitch0 = 0.3;
        lag = 1.4;
        fovBoost = 8;
        break;
      case 'plane':
        dist = d.length * 0.85 + 7;
        height = d.height * 0.55 + 0.9;
        pitch0 = 0.12;
        lag = 3.5;
        fovBoost = 10;
        if (v.quat) {
          // bank with the aircraft a little
          _v.set(1, 0, 0).applyQuaternion(v.quat);
          out.roll = -Math.asin(clamp(_v.y, -1, 1)) * 0.3;
        }
        break;
      case 'tank':
        dist = 9.5;
        height = 3.1;
        pitch0 = 0.22;
        lag = 0;
        fovBoost = 4;
        break;
      case 'ufo':
        dist = d.length * 1.4 + 6;
        height = d.height + 0.6;
        pitch0 = 0.24;
        lag = 1.4;
        fovBoost = 8;
        break;
      default:
        dist = d.length * 0.85 + 3.3;
        height = d.height * 0.62 + 0.32;
        pitch0 = 0.2;
        lag = 4.5;
    }
    // the vehicle's own framing (vspecial: boats, aircraft, tank turret, hover car, UFO) wins over
    // the def.dims defaults above
    let baseFov = BASE_FOV - 1;
    let turret = false;
    const hint = v.cameraHints;
    out.hinted = false;
    if (hint && typeof hint === 'object') {
      out.hinted = true;
      if (hint.dist > 0) dist = clamp(hint.dist, 2, 80);
      if (Number.isFinite(hint.height)) height = clamp(hint.height, -2, 30);
      if (Number.isFinite(hint.pitch)) pitch0 = clamp(hint.pitch, -0.6, 1.2);
      if (Number.isFinite(hint.lag) && hint.lag >= 0) lag = hint.lag;
      if (hint.fov > 20 && hint.fov < 120) baseFov = hint.fov;
      turret = !!hint.turret;
    }
    if (turret) lag = 0;
    out.kind = kind;
    out.turret = turret;
    out.pitch = pitch0;
    out.lag = lag;
    if (R.vehicleZoom === 1) dist *= 1.55;
    dist *= 1 + distBoost * f;
    out.dist = dist;
    out.height = height;
    out.fov = baseFov + fovBoost * f;
    out.minDist = Math.max(1.2, Math.min(d.length * 0.5, dist * 0.6));
    // altitude: coarser depth precision is fine far above the ground
    if ((kind === 'heli' || kind === 'plane' || kind === 'ufo') && v.telemetry && v.telemetry.agl > 60) out.near = 0.5;
    // auto-follow behind the heading
    if (dt > 0 && lag > 0) {
      let heading = v.yaw || 0;
      if (kind === 'plane' && v.velocity && sp > 8) heading = Math.atan2(v.velocity.x, v.velocity.z);
      // reverse: flip to look backwards after a moment
      if ((v.speed || 0) < -2.5 && kind !== 'heli' && kind !== 'plane' && kind !== 'ufo') R.revT += dt;
      else R.revT = Math.max(0, R.revT - dt * 3);
      if (R.revT > 0.7) heading += Math.PI;
      // look into the turn
      if (v.body && v.body.angvel && kind !== 'heli' && kind !== 'ufo') {
        const av = v.body.angvel(_vb);
        heading += clamp(av.y * 0.2, -0.32, 0.32) * (R.revT > 0.7 ? -1 : 1);
      }
      if (R.idleLook > 1.1 && (sp > 1.5 || kind === 'heli' || kind === 'ufo')) {
        this.yaw = dampAngle(this.yaw, heading, lag * (0.45 + f), dt);
        let pw = pitch0;
        if (kind === 'plane' && v.velocity && sp > 8) pw = pitch0 - Math.atan2(v.velocity.y, Math.hypot(v.velocity.x, v.velocity.z)) * 0.7;
        this.pitch = damp(this.pitch, pw, 1.6, dt);
      }
    }
    return out;
  },
});

export default cameraRig;
