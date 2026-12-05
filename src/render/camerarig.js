// MUGEN CITY — camera rig (G.cameraRig, ARCHITECTURE §14).
//
// FOUNDATION SLICE — owned by the `player` module later (keep the API). Modes:
//   follow    third-person orbit around the player with collision avoidance
//   aim       over-the-shoulder (entered automatically while `G.player.aiming` on foot)
//   first     first person (on foot or in a vehicle)
//   vehicle   chase camera: follows the heading, pulls back with size, FOV widens with speed
//   cinematic slow orbit (title screen backdrop)
//   free / photo  detached fly camera (move stick + look; jump / crouch = up / down)
//
// Conventions: `yaw` is the horizontal look heading (forward = (sin yaw, 0, cos yaw)), `pitch`
// is positive when looking DOWN. Look input: dx > 0 turns right (yaw decreases), dy > 0 looks
// down. Portrait framing: the camera aims above the target so it sits in the lower third.
// The rig follows interpolated render positions (`player.renderPos`, `vehicle.model.group`).

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';

const MODES = ['follow', 'aim', 'first', 'vehicle', 'cinematic', 'free', 'photo'];
const PITCH_MIN = -0.75;
const PITCH_MAX = 1.25;
// default look pitch (rad, + = down) / look-at lift per metre of distance. Tuned for portrait:
// the target sits in the lower third but its feet / wheels stay above the touch buttons.
const FOOT_PITCH = 0.22;
const FOOT_FRAME = 0.1;
const VEHICLE_PITCH = 0.28;
const VEHICLE_FRAME = 0.09;

const _focus = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _back = new THREE.Vector3();
const _look = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _tpos = new THREE.Vector3();
const castOpts = { groups: 0, excludeBody: null };
const freePos = new THREE.Vector3();

let curDist = 4.4;
let idleLook = 10;
let shakeAmp = 0;
let shakeTime = 0;
let shakeDur = 0.001;
let kick = 0;
let vehicleZoom = 0;
let lastFov = 0;
let hidden = null;
let warned = false;
let speedFx = 0;

function damp(cur, target, lambda, dt) {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

function dampAngle(cur, target, lambda, dt) {
  const d = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
  return cur + d * (1 - Math.exp(-lambda * dt));
}

/** resolves what the rig looks at: {pos (render position), yaw, vehicle, entity} */
const tgt = { pos: _tpos, yaw: 0, vehicle: null, entity: null, body: null };
function resolveTarget(rig) {
  const e = rig.target || G.player;
  if (!e || !e.pos) return null;
  const v = e.vehicle || (e.type === 'vehicle' ? e : null);
  tgt.entity = e;
  tgt.vehicle = v || null;
  if (v) {
    tgt.pos.copy(v.model && v.model.group ? v.model.group.position : v.pos);
    tgt.yaw = v.yaw;
    tgt.body = v.body || null;
  } else {
    tgt.pos.copy(e.renderPos || (e.character && e.character.group ? e.character.group.position : e.pos));
    tgt.yaw = e.yaw || 0;
    tgt.body = e.body || null;
  }
  return tgt;
}

function showCharacter(entity, visible) {
  if (!entity || !entity.character) return;
  entity.character.setVisible(visible);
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
  distance: 4.4,
  /** current vertical field of view (deg) */
  fov: CONFIG.CAMERA_FOV,
  /** entity override set by setTarget (null = the player) */
  target: null,
  modes: MODES,

  /** setMode(mode) — switches the camera mode (unknown names are ignored with one warning). */
  setMode(mode) {
    if (MODES.indexOf(mode) < 0) {
      if (!warned) {
        warned = true;
        console.warn('[MUGEN] cameraRig.setMode: unknown mode "' + mode + '"');
      }
      return;
    }
    if (mode === this.mode) return;
    const prev = this.mode;
    this.mode = mode;
    if (hidden) {
      showCharacter(hidden, true);
      hidden = null;
    }
    if (mode === 'first') {
      hidden = this.target || G.player;
      showCharacter(hidden, false);
    }
    if (mode === 'free' || mode === 'photo') {
      const cam = G.camera;
      if (cam) freePos.copy(cam.position);
    }
    if (mode === 'vehicle') {
      idleLook = 10;
      this.pitch = VEHICLE_PITCH;
      const t = resolveTarget(this);
      if (t) this.yaw = t.yaw;
    } else if (prev === 'vehicle' && mode === 'follow') {
      this.pitch = FOOT_PITCH;
    }
    if (prev === 'first' || mode === 'first' || mode === 'vehicle' || prev === 'vehicle') curDist = -1; // re-seed
  },

  /** shake(amount 0..1+, duration s) — camera shake (explosions, crashes). */
  shake(amount, duration) {
    const a = Number(amount) || 0;
    if (a <= 0) return;
    if (a >= shakeAmp * (1 - shakeTime / shakeDur)) {
      shakeAmp = Math.min(2, a);
      shakeDur = duration > 0 ? duration : 0.45;
      shakeTime = 0;
    }
  },

  /** kick(pitch) — recoil: tilts the view up by `pitch` rad and recovers. */
  kick(pitch) {
    kick += Number(pitch) || 0;
  },

  /** setTarget(entity | null) — follow another entity (null = back to the player). */
  setTarget(entity) {
    if (hidden) {
      showCharacter(hidden, true);
      hidden = null;
    }
    this.target = entity || null;
    curDist = -1;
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
    if (t) this.yaw = t.yaw;
    curDist = -1;
    idleLook = 10;
    kick = 0;
    this._place(0);
  },

  /** cycle() — next view for the current context (camera button). */
  cycle() {
    const p = G.player;
    if (this.mode === 'vehicle') {
      vehicleZoom = (vehicleZoom + 1) % 3;
      if (vehicleZoom === 2) {
        vehicleZoom = 0;
        this.setMode('first');
      }
    } else if (this.mode === 'first') this.setMode(p && p.vehicle ? 'vehicle' : 'follow');
    else if (this.mode === 'follow' || this.mode === 'aim') this.setMode('first');
  },

  init() {
    const p = G.physics.GROUPS;
    castOpts.groups = p.TERRAIN | p.STATIC;
    this.fov = CONFIG.CAMERA_FOV;
  },

  start() {
    this.snap();
  },

  lateUpdate(dt) {
    if (G.debug && G.debug.camActive) return;
    const free = this.mode === 'free' || this.mode === 'photo';
    if (G.time.paused && !free) return;
    const rdt = G.time.paused ? G.time.realDt : dt;
    const input = G.input;

    // look input
    const ldx = input.look.dx;
    const ldy = input.look.dy;
    if (ldx !== 0 || ldy !== 0) {
      this.yaw -= ldx;
      this.pitch += ldy;
      idleLook = 0;
    } else idleLook += rdt;
    if (!Number.isFinite(this.yaw)) this.yaw = 0;
    if (!Number.isFinite(this.pitch)) this.pitch = 0;
    if (this.pitch < PITCH_MIN) this.pitch = PITCH_MIN;
    else if (this.pitch > PITCH_MAX) this.pitch = PITCH_MAX;
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;

    if (input.btn('camera').pressed && input.context !== 'menu') this.cycle();

    // follow ↔ aim follows the player's aiming flag
    const p = G.player;
    if (!this.target && p) {
      if (this.mode === 'follow' && p.aiming && !p.vehicle) this.mode = 'aim';
      else if (this.mode === 'aim' && (!p.aiming || p.vehicle)) this.mode = 'follow';
    }

    if (free) {
      const speed = (input.btn('sprint').down ? 40 : 10) * rdt;
      const cy = Math.cos(this.yaw);
      const sy = Math.sin(this.yaw);
      const cp = Math.cos(this.pitch);
      const mx = input.move.x;
      const my = input.move.y;
      freePos.x += (sy * cp * my - cy * mx) * speed;
      freePos.z += (cy * cp * my + sy * mx) * speed;
      freePos.y += (-Math.sin(this.pitch) * my + (input.btn('jump').down ? 1 : 0) - (input.btn('crouch').down ? 1 : 0)) * speed;
    }
    this._place(rdt);
  },

  /** positions the camera for the current mode (dt = 0 snaps) */
  _place(dt) {
    const cam = G.camera;
    if (!cam) return;
    const mode = this.mode;
    let fovTarget = CONFIG.CAMERA_FOV;

    if (kick !== 0) kick = Math.abs(kick) < 1e-4 ? 0 : damp(kick, 0, 9, dt);
    const pitch = this.pitch - kick;
    const cp = Math.cos(pitch);
    _fwd.set(Math.sin(this.yaw) * cp, -Math.sin(pitch), Math.cos(this.yaw) * cp);

    if (mode === 'free' || mode === 'photo') {
      cam.position.copy(freePos);
      _look.copy(freePos).add(_fwd);
      cam.up.set(0, 1, 0);
      cam.lookAt(_look);
      this.distance = 0;
    } else {
      const t = resolveTarget(this);
      if (!t) return;
      const v = t.vehicle;
      let dist;
      let focusH;
      let frame = FOOT_FRAME; // look-at lift per metre of distance
      let minDist = 0.6;
      let shoulder = 0;

      if (mode === 'cinematic') {
        if (dt > 0) this.yaw += dt * 0.12;
        this.pitch = 0.22;
        dist = v ? v.def.dims.length + 7 : 8;
        focusH = 1.3;
        fovTarget = 62;
      } else if (v) {
        const d = v.def.dims;
        const sp = Math.abs(v.speed);
        if (mode === 'first') {
          dist = 0;
          focusH = 0;
        } else {
          dist = (d.length * 0.95 + 3.4 + Math.max(0, d.height - 1.6) * 1.6) * (vehicleZoom === 1 ? 1.6 : 1);
          focusH = d.height * 0.7 + 0.25;
          minDist = d.length * 0.5;
          frame = VEHICLE_FRAME;
          // settle behind the vehicle when the player is not looking around
          if (dt > 0 && idleLook > 1.1 && sp > 1.5) {
            this.yaw = dampAngle(this.yaw, v.speed < -2 ? t.yaw + Math.PI : t.yaw, 2.6, dt);
            this.pitch = damp(this.pitch, VEHICLE_PITCH, 1.5, dt);
          }
        }
        fovTarget = CONFIG.CAMERA_FOV - 2 + Math.min(1, sp / Math.max(20, v.def.maxSpeed)) * 12;
      } else if (mode === 'first') {
        dist = 0;
        focusH = 0;
        fovTarget = 80;
      } else if (mode === 'aim') {
        dist = 2.1;
        focusH = 1.52;
        shoulder = 0.55;
        frame = 0.1;
        fovTarget = 58;
      } else {
        dist = 4.4;
        focusH = 1.42;
      }

      // short portrait screens (e.g. 360x640): the touch cluster covers more of the frame, so
      // push the subject up (less look-at lift) and step back a little
      const rw = G.renderer ? G.renderer.width : 0;
      const rh = G.renderer ? G.renderer.height : 0;
      if (rw > 0 && rh > 0 && dist > 0 && mode !== 'cinematic') {
        let k = (2.16 - rh / rw) / 0.4;
        k = k < 0 ? 0 : k > 1 ? 1 : k;
        if (k > 0) {
          frame -= (frame + 0.055) * k;
          dist *= 1 + 0.12 * k;
        }
      }

      if (dist === 0) {
        // first person: eye of the character / driver
        if (v) {
          const seat = v.seats[Math.max(0, t.entity.seat | 0)] || v.seats[0];
          _focus.copy(seat.pos);
          _focus.y += 1.02;
          _focus.z += 0.1;
          _focus.applyQuaternion(v.model.group.quaternion).add(t.pos);
        } else {
          _focus.set(t.pos.x, t.pos.y + (t.entity.crouching ? 1.05 : 1.62), t.pos.z);
        }
        cam.position.copy(_focus);
        _look.copy(_focus).add(_fwd);
        cam.up.set(0, 1, 0);
        cam.lookAt(_look);
        this.distance = 0;
      } else {
        _focus.set(t.pos.x, t.pos.y + focusH, t.pos.z);
        if (shoulder) {
          // offset to the character's right (−cos yaw, 0, sin yaw)
          _focus.x -= Math.cos(this.yaw) * shoulder;
          _focus.z += Math.sin(this.yaw) * shoulder;
        }
        // collision: sweep a small sphere from the focus back towards the camera
        _back.copy(_fwd).multiplyScalar(-1);
        let allowed = dist;
        castOpts.excludeBody = t.body;
        const hit = G.physics.spherecast(_focus, _back, 0.22, dist, castOpts);
        castOpts.excludeBody = null;
        if (hit) allowed = Math.max(minDist, hit.distance - 0.05);
        if (curDist < 0 || dt <= 0 || allowed < curDist) curDist = allowed;
        else curDist = damp(curDist, allowed, 5, dt);
        this.distance = curDist;
        _pos.copy(_focus).addScaledVector(_back, curDist);
        // never below the terrain
        const world = G.world;
        if (world && world.heightAt) {
          const gy = world.heightAt(_pos.x, _pos.z);
          if (Number.isFinite(gy) && _pos.y < gy + 0.3) _pos.y = gy + 0.3;
        }
        cam.position.copy(_pos);
        _look.set(_focus.x, _focus.y + curDist * frame, _focus.z);
        cam.up.set(0, 1, 0);
        cam.lookAt(_look);
      }
    }

    // shake
    if (shakeAmp > 0) {
      shakeTime += dt;
      const k = 1 - shakeTime / shakeDur;
      if (k <= 0) shakeAmp = 0;
      else {
        const a = shakeAmp * k * k;
        cam.position.x += (Math.random() - 0.5) * a * 0.25;
        cam.position.y += (Math.random() - 0.5) * a * 0.25;
        cam.rotateZ((Math.random() - 0.5) * a * 0.03);
        cam.rotateX((Math.random() - 0.5) * a * 0.03);
      }
    }

    // field of view
    this.fov = dt > 0 ? damp(this.fov, fovTarget, 4, dt) : fovTarget;
    if (Math.abs(this.fov - lastFov) > 0.02) {
      lastFov = this.fov;
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();

    // speed lines + audio listener
    const tv = tgt.vehicle && mode !== 'free' && mode !== 'photo' ? Math.abs(tgt.vehicle.speed) : 0;
    const fx = tv > 32 ? Math.min(0.6, (tv - 32) / 60) : 0;
    if (Math.abs(fx - speedFx) > 0.01) {
      speedFx = fx;
      if (G.renderer) G.renderer.post.set('speedLines', fx);
    }
    if (G.audio && G.audio.setListener) G.audio.setListener(cam.position, _fwd);
  },
});

export default cameraRig;
