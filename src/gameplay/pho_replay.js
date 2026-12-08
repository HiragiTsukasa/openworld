// MUGEN CITY — instant replay + cinematic driving camera (module `sandbox`, part of G.photo).
//
// replay: a 15 s ring buffer (20 Hz) of the render transforms of the player (character group), the
// player's vehicle and up to 5 nearby vehicles. After a big crash, a long jump or a wreck a small
// 「リプレイ」 button appears for 6 s; play() freezes the simulation (time scale 0), letterboxes the
// screen and plays the buffer back from cinematic angles (chase, trackside, orbit, helicopter,
// wheel-level), then restores every transform, the HUD, the input context and time exactly.
//
//   G.photo.replay.play({seconds = 10, speed = 1}) → bool, stop(), playing, available (s), stats()
//   G.photo.director.enable(on) / enabled — automatic cinematic camera while driving (cuts every
//   4–7 s; dragging the view hands control back for 4 s; parked = normal camera)
// Events: `replay:start {seconds}`, `replay:end {}`, `replay:offer {reason}`.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { el, icon, injectCSS, onTap } from '../ui/theme.js';

const HZ = 20;
const SECONDS = 15;
const N = HZ * SECONDS;
const SLOTS = 7; // 0 player character, 1 player vehicle, 2.. nearby vehicles
const STRIDE = 8; // px py pz qx qy qz qw valid

const CSS = `
.rp-bar{position:absolute;left:0;right:0;height:11%;background:#000;pointer-events:none;transition:transform .35s ease}
.rp-bar.t{top:0;transform:translateY(-100%)}.rp-bar.b{bottom:0;transform:translateY(100%)}
.rp-on .rp-bar{transform:none}
.rp-lab{position:absolute;left:16px;top:calc(11% - 38px);display:flex;align-items:center;gap:8px;font:900 13px var(--mg-font);letter-spacing:.22em;color:#fff;pointer-events:none}
.rp-lab i{width:10px;height:10px;border-radius:50%;background:#FF3D71;box-shadow:0 0 10px #FF3D71;animation:rp-b 1s steps(2) infinite}
@keyframes rp-b{50%{opacity:.2}}
.rp-prog{position:absolute;left:16px;right:16px;bottom:calc(11% - 22px);height:3px;border-radius:2px;background:rgba(255,255,255,.2);pointer-events:none;overflow:hidden}
.rp-prog b{display:block;height:100%;width:100%;background:linear-gradient(90deg,#FF3D71,#2DE2E6);transform-origin:0 50%;transform:scaleX(0)}
.rp-skip{position:absolute;right:14px;bottom:calc(11% - 66px);height:38px;padding:0 16px;border-radius:19px;display:flex;align-items:center;gap:6px;cursor:pointer;
  pointer-events:auto;font:800 12.5px var(--mg-font);color:#fff;background:rgba(10,12,20,.6);box-shadow:inset 0 0 0 1px rgba(255,255,255,.2)}
.rp-cam{position:absolute;left:16px;bottom:calc(11% - 60px);font:700 11px var(--mg-font);color:rgba(255,255,255,.75);letter-spacing:.1em;pointer-events:none}
.rp-offer{position:absolute;right:12px;top:calc(var(--sat,0px) + 150px);height:44px;padding:0 16px 0 12px;border-radius:22px;display:flex;align-items:center;gap:8px;
  cursor:pointer;pointer-events:auto;font:800 13px var(--mg-font);color:#fff;background:linear-gradient(135deg,rgba(255,61,113,.92),rgba(160,30,90,.92));
  box-shadow:0 8px 22px rgba(255,61,113,.45),inset 0 0 0 1px rgba(255,255,255,.25);opacity:0;transform:translateX(30px);transition:opacity .25s,transform .25s}
.rp-offer.on{opacity:1;transform:none}
.rp-offer.off{pointer-events:none}
`;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _look = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _near = [];

function ground(x, z) {
  const w = G.world;
  if (!w) return 0;
  const g = w.groundAt ? w.groundAt(x, z) : w.heightAt ? w.heightAt(x, z) : 0;
  return Number.isFinite(g) ? g : 0;
}

/** gives the projection back to the camera rig after an override */
function restoreFov() {
  const cam = G.camera;
  const rig = G.cameraRig;
  if (cam && rig && Number.isFinite(rig.fov) && Math.abs(cam.fov - rig.fov) > 0.01) {
    cam.fov = rig.fov;
    cam.updateProjectionMatrix();
  }
}

function aimCamera(cam, pos, target, fov) {
  cam.position.copy(pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(target);
  if (Number.isFinite(fov) && Math.abs(cam.fov - fov) > 0.01) {
    cam.fov = fov;
    cam.updateProjectionMatrix();
  }
  cam.updateMatrixWorld();
}

// ---- replay ------------------------------------------------------------------------------------------

const R = {
  data: [],
  objs: new Array(SLOTS).fill(null),
  groups: new Array(SLOTS).fill(null),
  head: 0,
  count: 0,
  acc: 0,
  // playback
  t: 0,
  start: 0,
  len: 0,
  speed: 1,
  release: null,
  restoreInput: null,
  hud: true,
  touch: true,
  saved: [],
  node: null,
  prog: null,
  camLab: null,
  shot: -1,
  shotT: 0,
  shotPos: new THREE.Vector3(),
  camPos: new THREE.Vector3(),
  camLook: new THREE.Vector3(),
  // offer
  offer: null,
  offerT: 0,
  cool: 0,
  air: 0,
};
for (let i = 0; i < SLOTS; i++) R.data.push(new Float32Array(N * STRIDE));

const SHOTS = [
  { id: 'chase', name: 'チェイス' },
  { id: 'trackside', name: 'トラックサイド' },
  { id: 'orbit', name: 'オービット' },
  { id: 'heli', name: 'ヘリ' },
  { id: 'wheel', name: 'ローアングル' },
];

function slotIndex(frameBack) {
  // frameBack 0 = newest
  return (R.head - 1 - frameBack + N * 4) % N;
}

function readSlot(slot, f, out, q) {
  const d = R.data[slot];
  const o = f * STRIDE;
  if (d[o + 7] < 0.5) return false;
  out.set(d[o], d[o + 1], d[o + 2]);
  if (q) q.set(d[o + 3], d[o + 4], d[o + 5], d[o + 6]);
  return true;
}

/** sample slot at fractional frame position fp (0 = oldest of the playback window) */
function sample(slot, fp, out, q) {
  const f0 = Math.floor(fp);
  const a = fp - f0;
  const i0 = (R.start + f0) % N;
  const i1 = (R.start + Math.min(R.len - 1, f0 + 1)) % N;
  if (!readSlot(slot, i0, out, q)) return false;
  if (!readSlot(slot, i1, _v2, _q)) return true;
  out.lerp(_v2, a);
  if (q) q.slerp(_q, a);
  return true;
}

function focusSlot() {
  return R.objs[1] ? 1 : 0;
}

export const replay = {
  playing: false,
  /** seconds of buffered history */
  get available() {
    return R.count / HZ;
  },

  init() {
    G.events.on('vehicle:collision', (e) => {
      const p = G.player;
      if (!e || !p || !p.vehicle || e.vehicle !== p.vehicle) return;
      const m = (e.vehicle.def && e.vehicle.def.mass) || 1400;
      if ((e.impulse || 0) / m > 9) this.offer('crash');
    });
    G.events.on('vehicle:destroyed', (e) => {
      const p = G.player;
      if (e && p && (e.vehicle === p.vehicle || e.vehicle === R.objs[1])) this.offer('wreck');
    });
    G.events.on('debug:resetState', () => {
      this.stop();
      this.clear();
    });
  },

  clear() {
    R.head = 0;
    R.count = 0;
    R.objs.fill(null);
    R.groups.fill(null);
  },

  /** offer(reason) — shows the 「リプレイ」 button for 6 s (cooldown 8 s) */
  offer(reason) {
    if (this.playing || R.cool > 0 || R.count < HZ * 3 || (G.photo && G.photo.active)) return false;
    R.cool = 8;
    R.offerT = 6;
    if (!R.offer && G.ui && G.ui.layer) {
      injectCSS('rp-ui', CSS);
      R.offer = onTap(el('div', { class: 'rp-offer', html: icon('play', 18) + '<span>リプレイ</span>', attrs: { 'data-act': 'replay' } }), () => {
        R.offerT = 0;
        this.play();
      });
      G.ui.layer('hud').appendChild(R.offer);
    }
    if (R.offer) {
      R.offer.classList.remove('off');
      requestAnimationFrame(() => R.offer && R.offer.classList.add('on'));
    }
    G.events.emit('replay:offer', { reason });
    return true;
  },

  _record() {
    const p = G.player;
    if (!p) return;
    // slot assignment
    R.objs[0] = p.character ? p : null;
    R.groups[0] = p.character ? p.character.group : null;
    const pv = p.vehicle || null;
    if (pv !== R.objs[1]) {
      R.objs[1] = pv;
      R.groups[1] = pv && pv.model ? pv.model.group : null;
    }
    // nearby vehicles: keep existing slots while alive and near, fill free ones
    if (G.vehicles && G.vehicles.list) {
      for (let s = 2; s < SLOTS; s++) {
        const v = R.objs[s];
        if (v && (G.vehicles.list.indexOf(v) < 0 || v === pv || v.pos.distanceToSquared(p.pos) > 90 * 90)) {
          R.objs[s] = null;
          R.groups[s] = null;
        }
      }
      _near.length = 0;
      for (const v of G.vehicles.list) {
        if (v === pv || !v.model || !v.pos || v.pos.distanceToSquared(p.pos) > 60 * 60) continue;
        if (R.objs.indexOf(v) >= 0) continue;
        _near.push(v);
      }
      _near.sort((a, b) => a.pos.distanceToSquared(p.pos) - b.pos.distanceToSquared(p.pos));
      let k = 0;
      for (let s = 2; s < SLOTS && k < _near.length; s++) {
        if (R.objs[s]) continue;
        R.objs[s] = _near[k];
        R.groups[s] = _near[k].model.group;
        k++;
      }
      _near.length = 0;
    }
    const f = R.head;
    for (let s = 0; s < SLOTS; s++) {
      const d = R.data[s];
      const o = f * STRIDE;
      const g = R.groups[s];
      if (!g || !g.parent || g.parent !== G.scene) {
        d[o + 7] = 0;
        continue;
      }
      g.updateMatrixWorld();
      g.matrixWorld.decompose(_v, _q, _s);
      d[o] = _v.x;
      d[o + 1] = _v.y;
      d[o + 2] = _v.z;
      d[o + 3] = _q.x;
      d[o + 4] = _q.y;
      d[o + 5] = _q.z;
      d[o + 6] = _q.w;
      d[o + 7] = 1;
    }
    // slot identity changed this frame → older samples of that slot are invalid
    R.head = (R.head + 1) % N;
    R.count = Math.min(N, R.count + 1);
    // airtime → stunt offer
    if (pv && pv.pos) {
      const h = pv.pos.y - ground(pv.pos.x, pv.pos.z);
      if (h > 2.5) R.air += 1 / HZ;
      else {
        if (R.air > 1.3) this.offer('jump');
        R.air = 0;
      }
    } else R.air = 0;
  },

  /** play({seconds, speed}) → true when the replay started */
  play(opts) {
    if (this.playing || R.count < HZ * 2) return false;
    if (G.photo && G.photo.active) return false;
    const o = opts || {};
    const secs = Math.max(2, Math.min(SECONDS, Number(o.seconds) || 10));
    R.len = Math.min(R.count, Math.round(secs * HZ));
    R.start = (R.head - R.len + N) % N;
    R.t = 0;
    R.speed = Math.max(0.1, Math.min(2, Number(o.speed) || 1));
    R.shot = -1;
    R.shotT = 0;
    try {
      this.playing = true;
      R.release = G.time.pushScale(0);
      R.restoreInput = G.input.pushContext('menu');
      R.hud = !(G.hud && G.hud.visible === false);
      if (G.hud && G.hud.setVisible) G.hud.setVisible(false);
      R.touch = !(G.touch && G.touch.visible === false);
      if (G.touch && G.touch.setVisible) G.touch.setVisible(false);
      R.saved.length = 0;
      for (let s = 0; s < SLOTS; s++) {
        const g = R.groups[s];
        R.saved.push(g ? { g, p: g.position.clone(), q: g.quaternion.clone() } : null);
      }
      if (R.offer) R.offer.classList.remove('on');
      injectCSS('rp-ui', CSS);
      const node = el('div', { style: 'position:absolute;inset:0;pointer-events:none', attrs: { 'data-act': 'replayView' } });
      node.innerHTML = '<div class="rp-bar t"></div><div class="rp-bar b"></div><div class="rp-lab"><i></i>REPLAY</div><div class="rp-prog"><b></b></div><div class="rp-cam"></div>';
      node.appendChild(onTap(el('div', { class: 'rp-skip', html: icon('skip_next', 16) + '<span>スキップ</span>', attrs: { 'data-act': 'skip' } }), () => this.stop()));
      G.ui.layer('top').appendChild(node);
      R.node = node;
      R.prog = node.querySelector('.rp-prog b');
      R.camLab = node.querySelector('.rp-cam');
      requestAnimationFrame(() => R.node && R.node.classList.add('rp-on'));
      if (G.renderer && G.renderer.post) {
        R.grain = G.renderer.post.get('grain');
        G.renderer.post.set('grain', Math.max(R.grain || 0, 0.22));
      }
      G.events.emit('replay:start', { seconds: R.len / HZ });
      return true;
    } catch (err) {
      reportError(err, 'photo', 'replay.play');
      this.stop();
      return false;
    }
  },

  /** stop() — ends the replay and restores everything */
  stop() {
    if (!this.playing) return;
    this.playing = false;
    try {
      for (const s of R.saved) {
        if (!s) continue;
        s.g.position.copy(s.p);
        s.g.quaternion.copy(s.q);
      }
      R.saved.length = 0;
      if (R.release) R.release();
      R.release = null;
      if (R.restoreInput) R.restoreInput();
      R.restoreInput = null;
      if (G.hud && G.hud.setVisible) G.hud.setVisible(R.hud);
      if (G.touch && G.touch.setVisible) G.touch.setVisible(R.touch);
      if (R.node) R.node.remove();
      R.node = null;
      if (G.renderer && G.renderer.post && R.grain !== undefined) G.renderer.post.set('grain', R.grain);
      restoreFov();
      if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
    } catch (err) {
      reportError(err, 'photo', 'replay.stop');
    }
    G.events.emit('replay:end', {});
  },

  update(dt, rdt) {
    if (R.cool > 0) R.cool -= rdt;
    if (R.offerT > 0) {
      R.offerT -= rdt;
      if (R.offerT <= 0 && R.offer) R.offer.classList.remove('on');
    }
    if (this.playing) {
      if (G.input.btn('pause').pressed) this.stop();
      return;
    }
    if (G.time.paused || !(dt > 0)) return;
    R.acc += dt;
    if (R.acc >= 1 / HZ) {
      R.acc = Math.min(R.acc - 1 / HZ, 1 / HZ);
      try {
        this._record();
      } catch (err) {
        reportError(err, 'photo', 'replay.record');
      }
    }
  },

  lateUpdate(dt, rdt) {
    if (!this.playing) return;
    R.t += rdt * R.speed * HZ;
    if (R.t >= R.len - 1) {
      this.stop();
      return;
    }
    const fp = R.t;
    for (let s = 0; s < SLOTS; s++) {
      const g = R.groups[s];
      if (!g) continue;
      if (sample(s, fp, _v, _q)) {
        g.position.copy(_v);
        g.quaternion.copy(_q);
        g.updateMatrixWorld();
      }
    }
    // player character: keep the walk cycle alive
    const p = G.player;
    if (p && p.character && R.groups[0] && !p.vehicle) p.character.update(rdt * R.speed);
    if (R.prog) R.prog.style.transform = 'scaleX(' + (fp / (R.len - 1)).toFixed(4) + ')';
    this._camera(fp, rdt);
  },

  _camera(fp, rdt) {
    const cam = G.camera;
    const slot = focusSlot();
    if (!cam || !sample(slot, fp, _look, _q)) return;
    const big = slot === 1 && R.objs[1] && R.objs[1].def && R.objs[1].def.dims ? Math.max(1, R.objs[1].def.dims.length / 4.5) : slot === 1 ? 1 : 0.5;
    _look.y += 0.8 * big;
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, 1);
    _fwd.normalize();
    R.shotT -= rdt * R.speed;
    if (R.shot < 0 || R.shotT <= 0) {
      R.shot = (R.shot + 1 + (Math.random() < 0.35 ? 1 : 0)) % SHOTS.length;
      R.shotT = 2.2 + Math.random() * 1.4;
      if (R.camLab) R.camLab.textContent = 'CAM ' + (R.shot + 1) + ' · ' + SHOTS[R.shot].name;
      // trackside: a fixed point beside where the target will be in ~1.2 s
      const ahead = Math.min(R.len - 1, fp + HZ * 1.2);
      if (sample(slot, ahead, R.shotPos, null)) {
        const side = Math.random() < 0.5 ? -1 : 1;
        R.shotPos.x += -_fwd.z * side * 7 * big;
        R.shotPos.z += _fwd.x * side * 7 * big;
        R.shotPos.y = Math.max(R.shotPos.y, ground(R.shotPos.x, R.shotPos.z)) + 1.3;
      } else R.shotPos.copy(_look).addScaledVector(_fwd, 8);
      R.camPos.set(NaN, 0, 0);
    }
    const id = SHOTS[R.shot].id;
    let fov = 55;
    const t = fp / HZ;
    if (id === 'chase') {
      _v.copy(_look).addScaledVector(_fwd, -7 * big);
      _v.y += 2.2 * big;
      fov = 58;
    } else if (id === 'trackside') {
      _v.copy(R.shotPos);
      fov = 42;
    } else if (id === 'orbit') {
      const a = t * 0.6;
      _v.set(_look.x + Math.sin(a) * 9 * big, _look.y + 2.5 * big, _look.z + Math.cos(a) * 9 * big);
      fov = 50;
    } else if (id === 'heli') {
      _v.copy(_look).addScaledVector(_fwd, -14 * big);
      _v.x += -_fwd.z * 20 * big;
      _v.z += _fwd.x * 20 * big;
      _v.y += 24 * big;
      fov = 30;
    } else {
      _v.copy(_look);
      _v.x += -_fwd.z * 3.6 * big + _fwd.x * 2;
      _v.z += _fwd.x * 3.6 * big + _fwd.z * 2;
      _v.y = _look.y - 0.6 * big;
      fov = 72;
    }
    const gy = ground(_v.x, _v.z) + 0.45;
    if (_v.y < gy) _v.y = gy;
    if (!Number.isFinite(R.camPos.x) || id === 'trackside') {
      R.camPos.copy(_v);
      R.camLook.copy(_look);
    } else {
      const k = 1 - Math.exp(-rdt * 6);
      R.camPos.lerp(_v, k);
      R.camLook.lerp(_look, 1 - Math.exp(-rdt * 10));
    }
    aimCamera(cam, R.camPos, id === 'trackside' ? _look : R.camLook, fov);
  },

  stats() {
    return { playing: this.playing, available: Math.round(this.available * 10) / 10, slots: R.objs.filter(Boolean).length, offer: R.offerT > 0, t: Math.round(R.t), len: R.len, shot: R.shot >= 0 ? SHOTS[R.shot].id : null };
  },
};

// ---- cinematic auto camera while driving --------------------------------------------------------

const D = {
  shot: -1,
  t: 0,
  pos: new THREE.Vector3(),
  cam: new THREE.Vector3(),
  look: new THREE.Vector3(),
  hold: 0,
  slow: 0,
  on: false,
  label: null,
};

export const director = {
  enabled: false,
  /** the auto camera is driving the view this frame */
  live: false,

  init() {},

  enable(on) {
    this.enabled = !!on;
    if (!this.enabled) {
      this.live = false;
      D.shot = -1;
    }
    G.events.emit('director:change', { enabled: this.enabled });
  },

  update(dt, rdt) {
    if (!this.enabled) return;
    const input = G.input;
    if (input && input.look && (Math.abs(input.look.dx) + Math.abs(input.look.dy) > 0.002)) D.hold = 4;
    else if (D.hold > 0) D.hold -= rdt;
    if (input && input.btn('camera').pressed && this.live) D.hold = 6;
  },

  lateUpdate(dt, rdt) {
    const was = this.live;
    this._drive(rdt);
    if (was && !this.live && !replay.playing) restoreFov();
  },

  _drive(rdt) {
    this.live = false;
    if (!this.enabled || replay.playing || G.time.paused) return;
    const p = G.player;
    const v = p && p.vehicle;
    const cam = G.camera;
    if (!v || !v.pos || !cam || p.state !== 'vehicle' || p.aiming || D.hold > 0 || (G.debug && G.debug.camActive)) {
      D.shot = -1;
      return;
    }
    const sp = Math.abs(v.speed || 0);
    if (sp < 4) D.slow += rdt;
    else D.slow = 0;
    if (D.slow > 2) {
      D.shot = -1;
      return;
    }
    try {
      this._shot(v, cam, rdt);
      this.live = true;
    } catch (err) {
      reportError(err, 'photo', 'director');
      this.enabled = false;
    }
  },

  _shot(v, cam, rdt) {
    const big = v.def && v.def.dims ? Math.max(1, v.def.dims.length / 4.5) : 1;
    const air = v.def && (v.def.class === 'heli' || v.def.class === 'plane');
    const k = air ? 2.6 : 1;
    _look.copy(v.pos);
    _look.y += 0.9 * big;
    const vel = v.velocity;
    _fwd.set(Math.sin(v.yaw || 0), 0, Math.cos(v.yaw || 0));
    if (vel && vel.lengthSq() > 9) _fwd.set(vel.x, 0, vel.z).normalize();
    D.t -= rdt;
    let cut = D.shot < 0 || D.t <= 0;
    // trackside: cut once the car is well past the camera
    if (!cut && D.shot === 1) {
      _v.subVectors(_look, D.pos);
      if (_v.dot(_fwd) > 26 * big * k || _v.length() > 70 * k) cut = true;
    }
    if (cut) {
      D.shot = (D.shot + 1 + (Math.random() < 0.4 ? 1 : 0)) % 4;
      D.t = 4 + Math.random() * 3;
      if (D.shot === 1) {
        const lead = Math.max(18, Math.min(60, Math.abs(v.speed || 0) * 1.6)) * k;
        const side = Math.random() < 0.5 ? -1 : 1;
        D.pos.copy(_look).addScaledVector(_fwd, lead);
        D.pos.x += -_fwd.z * side * 8 * big * k;
        D.pos.z += _fwd.x * side * 8 * big * k;
        D.pos.y = Math.max(D.pos.y - 0.9 * big, ground(D.pos.x, D.pos.z)) + 1.2 * k;
      }
      D.cam.set(NaN, 0, 0);
    }
    let fov = 60;
    if (D.shot === 0) {
      // low chase
      _v.copy(_look).addScaledVector(_fwd, -6.5 * big * k);
      _v.y += 1.1 * big * k;
      fov = 66;
    } else if (D.shot === 1) {
      _v.copy(D.pos);
      fov = 40;
    } else if (D.shot === 2) {
      // side tracking
      _v.copy(_look).addScaledVector(_fwd, 1.5 * big);
      _v.x += -_fwd.z * 6 * big * k;
      _v.z += _fwd.x * 6 * big * k;
      _v.y += 0.4 * k;
      fov = 52;
    } else {
      // helicopter
      _v.copy(_look).addScaledVector(_fwd, -22 * big * k);
      _v.x += -_fwd.z * 12 * big * k;
      _v.z += _fwd.x * 12 * big * k;
      _v.y += 18 * big * k;
      fov = 34;
    }
    const gy = ground(_v.x, _v.z) + 0.5;
    if (_v.y < gy) _v.y = gy;
    if (!Number.isFinite(D.cam.x) || D.shot === 1) {
      D.cam.copy(_v);
      D.look.copy(_look);
    } else {
      D.cam.lerp(_v, 1 - Math.exp(-rdt * 5));
      D.look.lerp(_look, 1 - Math.exp(-rdt * 12));
    }
    aimCamera(cam, D.cam, D.shot === 1 ? _look : D.look, fov);
    if (G.audio && G.audio.setListener) {
      cam.getWorldDirection(_v2);
      G.audio.setListener(cam.position, _v2);
    }
  },

  stats() {
    return { enabled: this.enabled, live: this.live, shot: D.shot, hold: Math.max(0, Math.round(D.hold * 10) / 10) };
  },
};

void _m;
