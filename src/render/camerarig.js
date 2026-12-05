// MUGEN CITY — camera rig (G.cameraRig, ARCHITECTURE §14). Module `player`.
//
// Modes (smoothly blended into each other):
//   follow     third-person orbit tuned for PORTRAIT: vertical FOV ~72, the character in the
//              lower third, small shoulder offset, sphere-cast collision (fast push-in, slow
//              ease-out), vertical lag on jumps, gentle auto-align behind the movement when the
//              player does not touch the look control
//   aim        tight over-the-shoulder, lower look sensitivity, optional aim assist (setting
//              'aimAssist' 0..1) pulling towards G.player.aimTarget, sniper zoom
//   first      first person from the head bone (head hidden); also inside vehicles
//   vehicle    chase cam: spring arm per class (car / truck / bike / boat / heli / plane / tank
//              turret), speed FOV + distance, look-into-turn, reverse flip, crash shake
//   cinematic  slow orbit ({sub:'title'}) or the death cam ({sub:'death'})
//   free/photo detached camera driven by `free {pos, yaw, pitch, roll, fov}` (fly input)
// Shake: trauma from G.fx (`consumesFxShake`), own shake(), recoil kick(). Calls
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
const castOpts = { groups: 0, excludeBody: null };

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
};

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
  if (d.class === 'truck' || d.class === 'bus' || d.dims.height > 2.4) return 'truck';
  return 'car';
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
    if (mode === 'cinematic') this.sub = R.sub = (o && o.sub) || 'title';
    if (mode === this.mode) return;
    const prev = this.mode;
    this.mode = mode;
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
      this.pitch = 0.22;
      const t = resolveTarget(this);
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
  },

  start() {
    this.consumesFxShake = !!(G.fx && G.fx.shakeOffset && G.fx.shakeRot);
    this.snap();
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

    // shake
    if (mode !== 'photo') {
      const fx = G.fx;
      if (this.consumesFxShake && fx && fx.shakeOffset && fx.shakeRot) {
        const o = fx.shakeOffset;
        const r = fx.shakeRot;
        const k = mode === 'first' ? 0.4 : 1;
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
        else {
          const a = R.shakeAmp * k * k;
          const t = G.time.now * 31;
          cam.position.x += Math.sin(t * 1.3) * a * 0.12;
          cam.position.y += Math.sin(t * 1.7 + 1) * a * 0.12;
          cam.rotateZ(Math.sin(t * 2.1 + 2) * a * 0.025);
          cam.rotateX(Math.sin(t * 1.9 + 3) * a * 0.02);
        }
      }
    }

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

    let dist;
    let focusH;
    let shoulder = 0;
    let frame = FOOT_FRAME;
    let fov = BASE_FOV;
    let minDist = 0.5;
    let roll = 0;
    let lagY = 10;

    if (mode === 'cinematic') {
      R.cineT += dt;
      if (R.sub === 'death') {
        if (dt > 0) this.yaw += dt * 0.2;
        this.pitch = damp(this.pitch, 0.55, 1.5, dt);
        dist = 5.2 * sc;
        focusH = 0.4 * sc;
        fov = 58;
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
      if (aim) {
        dWant = 2.5;
        // over the right shoulder: the character sits left of centre, never off-screen on
        // narrow portrait frames (half the visible half-width)
        const cam = G.camera;
        const aspect = cam && cam.aspect > 0 ? cam.aspect : 0.46;
        sWant = clamp(0.5 * dWant * Math.tan((29 * Math.PI) / 180) * aspect, 0.22, 0.6);
        hWant = crouch ? 1.15 : 1.56;
        frWant = 0.055;
        const inv = G.inventory;
        fWant = inv && inv.current === 'sniper' ? 26 : 58;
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
      // aim assist: pull towards the player's target
      if (aim && dt > 0 && p && p.aimTarget && p.aimTarget.pos) {
        const s = clamp(Number(setting('aimAssist', 0.5)) || 0, 0, 1);
        if (s > 0) {
          const ap = p.aimTarget.pos;
          const ty = Math.atan2(ap.x - t.pos.x, ap.z - t.pos.z);
          const dh = Math.hypot(ap.x - t.pos.x, ap.z - t.pos.z);
          const tp = Math.atan2(t.pos.y + 1.5 * sc - (ap.y + (p.aimTarget.height || 1.6) * 0.62), Math.max(0.5, dh));
          if (Math.abs(wrap(ty - this.yaw)) < 0.4) {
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
    // boom collision: sweep a small sphere from the shoulder back towards the camera
    _back.copy(_fwd).multiplyScalar(-1);
    let allowed = dist;
    const hit = G.physics.spherecast(_shoulder, _back, 0.2, dist, castOpts);
    if (hit) allowed = Math.max(minDist, hit.distance - 0.05);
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

  /** vehicle chase rig: distance, height, fov, auto-follow, look-into-turn, reverse flip */
  _vehicleRig(v, dt) {
    const out = this._vrig || (this._vrig = { dist: 6, height: 1.5, fov: BASE_FOV, minDist: 2, roll: 0, lagY: 12, near: 0.2 });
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
        dist = d.length * 0.75 + 5;
        height = d.height + 1.3;
        pitch0 = 0.2;
        lag = 2.4;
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
      default:
        dist = d.length * 0.85 + 3.3;
        height = d.height * 0.62 + 0.32;
        pitch0 = 0.2;
        lag = 4.5;
    }
    if (R.vehicleZoom === 1) dist *= 1.55;
    dist *= 1 + distBoost * f;
    out.dist = dist;
    out.height = height;
    out.fov = BASE_FOV - 1 + fovBoost * f;
    out.minDist = Math.max(1.2, d.length * 0.5);
    // altitude: coarser depth precision is fine far above the ground
    if ((kind === 'heli' || kind === 'plane') && v.telemetry && v.telemetry.agl > 60) out.near = 0.5;
    // auto-follow behind the heading
    if (dt > 0 && lag > 0) {
      let heading = v.yaw || 0;
      if (kind === 'plane' && v.velocity && sp > 8) heading = Math.atan2(v.velocity.x, v.velocity.z);
      // reverse: flip to look backwards after a moment
      if ((v.speed || 0) < -2.5 && kind !== 'heli' && kind !== 'plane') R.revT += dt;
      else R.revT = Math.max(0, R.revT - dt * 3);
      if (R.revT > 0.7) heading += Math.PI;
      // look into the turn
      if (v.body && v.body.angvel && kind !== 'heli') {
        const av = v.body.angvel(_vb);
        heading += clamp(av.y * 0.2, -0.32, 0.32) * (R.revT > 0.7 ? -1 : 1);
      }
      if (R.idleLook > 1.1 && (sp > 1.5 || kind === 'heli')) {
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
