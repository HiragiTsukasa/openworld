// MUGEN CITY — aircraft helpers (module vspecial): autopilot, searchlight, cargo magnet.
// Used by heli.js (all three) and plane.js (autopilot).
//
//   const ap = new Autopilot(vehicle, 'heli' | 'plane')     vehicle.autopilot = ap
//     ap.hoverAt(pos, alt) / flyTo(pos, alt, speed) / orbit(target, radius, alt) /
//     ap.follow(entity, offset) / land(pos) / stop()        (alt = metres above the ground there)
//     ap.mode ('' when off), ap.done, ap.step(frame, dt) → ap.cmd {vx, vz, y, speed, heading, land}
//   const sl = new Searchlight(vehicle, localPos)            sl.update(dt, on, aimDirWorld)
//   const mg = new Magnet(vehicle, hookLocal, {beam})        mg.toggle() / attach() / release()

import * as THREE from 'three';
import { G } from '../../core/game.js';
import { GB, clamp, clamp01, wrapPi, groundAt, waterLevelAt, play, camDist2 } from './vs_common.js';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

/** walkable / floatable surface under x, z (ground or water) */
export function surfaceAt(x, z) {
  const g = groundAt(x, z);
  const w = waterLevelAt(x, z);
  return w > g ? w : g;
}

// ---------------------------------------------------------------------------------------------
// Autopilot

function entityPos(e) {
  if (!e) return null;
  if (e.isVector3) return e;
  if (e.pos && Number.isFinite(e.pos.x)) return e.pos;
  if (Number.isFinite(e.x) && Number.isFinite(e.z)) return e;
  return null;
}

export class Autopilot {
  constructor(vehicle, kind) {
    this.v = vehicle;
    this.kind = kind || 'heli';
    this.mode = '';
    this.done = false;
    this.target = new THREE.Vector3();
    this.entity = null;
    this.offset = new THREE.Vector3();
    this.alt = 30;
    this.speed = 0;
    this.radius = 60;
    this.angle = 0;
    this.phase = 0;
    this.t = 0;
    this.approach = new THREE.Vector3();
    this.runwayYaw = 0;
    /** command consumed by the controller (world velocity, absolute altitude, heading) */
    this.cmd = { vx: 0, vz: 0, y: 0, speed: 0, heading: NaN, land: false, hold: false, vy: NaN };
  }

  get active() {
    return this.mode !== '';
  }

  _start(mode) {
    this.mode = mode;
    this.done = false;
    this.phase = 0;
    this.t = 0;
    const v = this.v;
    if (v && v.canRunEngine && v.canRunEngine()) v.setEngine(true);
    if (v && v.mode && v.mode !== 'physics' && v.setMode) v.setMode('physics');
    return this;
  }

  /** hover over pos at alt metres above the ground there (default 30) */
  hoverAt(pos, alt) {
    const p = entityPos(pos);
    if (!p) return this;
    this.target.set(p.x, 0, p.z);
    this.alt = Number.isFinite(alt) ? alt : 30;
    return this._start('hover');
  }

  /** fly to pos at alt (m above the ground there) with speed m/s (planes: also climbs / turns) */
  flyTo(pos, alt, speed) {
    const p = entityPos(pos);
    if (!p) return this;
    this.target.set(p.x, 0, p.z);
    this.alt = Number.isFinite(alt) ? alt : this.kind === 'plane' ? 150 : 40;
    this.speed = speed > 0 ? speed : 0;
    return this._start('flyTo');
  }

  /** circle target (entity or position) at radius / alt */
  orbit(target, radius, alt) {
    const p = entityPos(target);
    if (!p) return this;
    this.entity = target && !target.isVector3 && target.pos ? target : null;
    this.target.set(p.x, 0, p.z);
    this.radius = radius > 5 ? radius : 60;
    this.alt = Number.isFinite(alt) ? alt : 50;
    const v = this.v;
    this.angle = Math.atan2(v.pos.x - p.x, v.pos.z - p.z);
    return this._start('orbit');
  }

  /** keep station relative to an entity: offset {x: right, y: up, z: forward} in its heading frame */
  follow(entity, offset) {
    if (!entityPos(entity)) return this;
    this.entity = entity;
    if (offset) this.offset.set(offset.x || 0, offset.y || 25, offset.z || -20);
    else this.offset.set(0, 25, -20);
    return this._start('follow');
  }

  /** land at pos (helis descend vertically; planes fly an approach along runwayYaw / current heading) */
  land(pos, runwayYaw) {
    const p = entityPos(pos);
    if (!p) return this;
    this.target.set(p.x, surfaceAt(p.x, p.z), p.z);
    const v = this.v;
    this.runwayYaw = Number.isFinite(runwayYaw) ? runwayYaw : Math.atan2(p.x - v.pos.x, p.z - v.pos.z);
    return this._start('land');
  }

  stop() {
    this.mode = '';
    this.entity = null;
    return this;
  }

  /**
   * step(frame, dt) → cmd. Helicopters: desired world velocity (vx, vz), absolute altitude y,
   * heading (NaN = keep), land (descend and settle). Planes use target/alt/speed directly.
   */
  step(f, dt) {
    const c = this.cmd;
    const v = this.v;
    const p = v.pos;
    this.t += dt;
    c.heading = NaN;
    c.land = false;
    c.hold = false;
    c.vy = NaN;
    const vmax = Math.max(8, (v.def.maxSpeed || 40) * 0.85);
    let tx = this.target.x;
    let tz = this.target.z;
    let alt = this.alt;
    let spd = this.speed > 0 ? Math.min(this.speed, vmax) : vmax * 0.7;
    if (this.entity) {
      const e = entityPos(this.entity);
      if (!e || this.entity.alive === false) {
        this.stop();
        c.vx = c.vz = 0;
        c.y = p.y;
        c.hold = true;
        return c;
      }
      this.target.set(e.x, 0, e.z);
      tx = e.x;
      tz = e.z;
    }
    if (this.mode === 'follow') {
      const e = this.entity;
      const yaw = Number.isFinite(e.yaw) ? e.yaw : 0;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const o = this.offset;
      tx += fx * o.z - fz * o.x;
      tz += fz * o.z + fx * o.x;
      alt = o.y;
      const ev = e.velocity;
      const dx = tx - p.x;
      const dz = tz - p.z;
      c.vx = clamp(dx * 0.5 + (ev ? ev.x : 0), -vmax, vmax);
      c.vz = clamp(dz * 0.5 + (ev ? ev.z : 0), -vmax, vmax);
      c.y = e.pos.y + alt;
      c.heading = Math.atan2(e.pos.x - p.x, e.pos.z - p.z);
      c.speed = Math.hypot(c.vx, c.vz);
      return c;
    }
    if (this.mode === 'orbit') {
      const r = this.radius;
      const w = Math.min(spd, 30) / r;
      this.angle += w * dt;
      const gx = tx + Math.sin(this.angle) * r;
      const gz = tz + Math.cos(this.angle) * r;
      const dx = gx - p.x;
      const dz = gz - p.z;
      // tangential speed + a pull onto the circle
      c.vx = clamp(Math.cos(this.angle) * w * r + dx * 0.4, -vmax, vmax);
      c.vz = clamp(-Math.sin(this.angle) * w * r + dz * 0.4, -vmax, vmax);
      c.y = surfaceAt(tx, tz) + alt;
      c.heading = Math.atan2(tx - p.x, tz - p.z); // nose (and searchlight) on the target
      c.speed = Math.hypot(c.vx, c.vz);
      return c;
    }
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = Math.hypot(dx, dz);
    const gy = surfaceAt(tx, tz);
    if (this.mode === 'land') {
      // approach overhead, then descend and settle
      const s = Math.min(spd, Math.sqrt(2 * 2.5 * d), d * 0.4);
      c.vx = d > 0.3 ? (dx / d) * s : 0;
      c.vz = d > 0.3 ? (dz / d) * s : 0;
      c.heading = d > 25 ? Math.atan2(dx, dz) : NaN;
      if (d > 20) c.y = Math.max(p.y, gy + 25);
      else {
        c.y = gy;
        c.land = true;
        c.vy = -clamp((p.y - gy) * 0.35, 0.8, 5);
      }
      if (d < 3 && v.grounded) {
        this.done = true;
        this.mode = '';
      }
      c.speed = s;
      return c;
    }
    // hover / flyTo
    // braking profile: constant deceleration far out, linear (no overshoot) close in
    const brake = Math.min(Math.sqrt(2 * 2.5 * d), 0.45 * d);
    const s = Math.min(this.mode === 'hover' ? vmax * 0.6 : spd, brake);
    c.vx = d > 0.05 ? (dx / d) * s : 0;
    c.vz = d > 0.05 ? (dz / d) * s : 0;
    if (d > 30) c.heading = Math.atan2(dx, dz);
    // terrain / obstacles en route: never lower than the ground along the way + alt
    const here = surfaceAt(p.x, p.z);
    c.y = Math.max(gy + alt, d > 40 ? here + Math.min(alt, 25) : -Infinity);
    c.speed = s;
    if (d < 2.5) {
      c.hold = true;
      if (this.mode === 'flyTo') this.done = true;
      if (this.mode === 'hover' && Math.abs(p.y - c.y) < 2) this.done = true;
    }
    return c;
  }
}

// ---------------------------------------------------------------------------------------------
// Searchlight: an additive light cone from the lamp plus a pool of light where it hits

let coneGeo = null;
let coneMat = null;
let spotMat = null;
let slUsers = 0;

function searchAssets() {
  if (coneGeo) return;
  // open cone, apex at the origin, along +Z, length 1, radius 1 at the far end; vertex alpha
  // fades along the length
  const seg = 20;
  const pos = new Float32Array((seg + 1) * 2 * 3);
  const col = new Float32Array((seg + 1) * 2 * 4);
  const idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const b = i * 2;
    pos[b * 3 + 2] = 0;
    pos[(b + 1) * 3] = Math.cos(a);
    pos[(b + 1) * 3 + 1] = Math.sin(a);
    pos[(b + 1) * 3 + 2] = 1;
    col.set([1, 0.97, 0.88, 0.085], b * 4);
    col.set([1, 0.97, 0.88, 0.0], (b + 1) * 4);
    if (i < seg) idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  coneGeo = new THREE.BufferGeometry();
  coneGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  coneGeo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  coneGeo.setIndex(idx);
  coneMat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: true,
  });
  coneMat.name = 'vs.searchCone';
  const S = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,250,230,1)');
  g.addColorStop(0.55, 'rgba(255,245,220,0.55)');
  g.addColorStop(1, 'rgba(255,240,210,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  spotMat = new THREE.MeshBasicMaterial({
    map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: true,
  });
  spotMat.name = 'vs.searchSpot';
}

const _plane = new THREE.PlaneGeometry(2, 2);
_plane.rotateX(-Math.PI / 2);

export class Searchlight {
  constructor(vehicle, local) {
    this.v = vehicle;
    this.local = new THREE.Vector3().copy(local || _b.set(0, 0.6, 1.9));
    this.cone = null;
    this.spot = null;
    this.on = false;
    this.dir = new THREE.Vector3(0, -0.8, 0.6).normalize();
    this.hit = new THREE.Vector3();
    this.hitOk = false;
    this.halfAngle = 0.09;
    this.rayT = 0;
    this.origin = new THREE.Vector3();
  }

  _build() {
    searchAssets();
    slUsers++;
    this.cone = new THREE.Mesh(coneGeo, coneMat);
    this.cone.name = 'vs.searchCone';
    this.cone.frustumCulled = false;
    this.cone.renderOrder = 14;
    this.spot = new THREE.Mesh(_plane, spotMat);
    this.spot.name = 'vs.searchSpot';
    this.spot.frustumCulled = false;
    this.spot.renderOrder = 13;
    G.scene.add(this.cone);
    G.scene.add(this.spot);
  }

  /** per frame: on, world aim direction (unit; smoothed here) */
  update(dt, on, aim) {
    const v = this.v;
    const want = !!on && !v.wrecked && !!G.scene && camDist2(v.pos) < 900 * 900;
    if (!want) {
      if (this.cone) this.cone.visible = this.spot.visible = false;
      this.on = false;
      return;
    }
    if (!this.cone) this._build();
    this.on = true;
    if (aim && aim.lengthSq() > 0.01) {
      _a.copy(aim).normalize();
      this.dir.lerp(_a, Math.min(1, dt * 4)).normalize();
    }
    // lamp position (world) and the bone aim
    const parts = v.model.parts || {};
    this.origin.copy(this.local).applyQuaternion(v.quat).add(v.pos);
    const bone = parts.searchlight;
    if (bone && bone.parent) {
      // bone rotation in the vehicle frame: the lamp looks along +Z
      _q.copy(v.quat).invert();
      _a.copy(this.dir).applyQuaternion(_q);
      bone.rotation.set(Math.atan2(-_a.y, Math.hypot(_a.x, _a.z)), Math.atan2(_a.x, _a.z), 0, 'YXZ');
    }
    // where does it hit (a few rays per second)
    this.rayT -= dt;
    if (this.rayT <= 0) {
      this.rayT = 0.12;
      let dist = 220;
      let ok = false;
      const ph = G.physics;
      if (ph && ph.raycast) {
        const h = ph.raycast(this.origin, this.dir, 220, { excludeBody: v.body, groups: GB.TERRAIN | GB.STATIC | GB.VEHICLE });
        if (h) {
          dist = h.distance;
          ok = true;
        }
      }
      if (!ok && this.dir.y < -0.05) {
        // water / terrain without colliders
        const t = (this.origin.y - surfaceAt(this.origin.x, this.origin.z)) / -this.dir.y;
        if (t > 0 && t < 220) {
          dist = t;
          ok = true;
        }
      }
      this.hitOk = ok;
      this.hit.copy(this.dir).multiplyScalar(dist).add(this.origin);
    } else if (this.hitOk) {
      // keep the pool under the moving lamp between rays
      const d = this.hit.distanceTo(this.origin);
      this.hit.copy(this.dir).multiplyScalar(d).add(this.origin);
    }
    const len = this.hitOk ? this.hit.distanceTo(this.origin) : 160;
    const r = Math.tan(this.halfAngle) * len;
    const cone = this.cone;
    cone.visible = true;
    cone.position.copy(this.origin);
    cone.quaternion.setFromUnitVectors(_b.set(0, 0, 1), this.dir);
    cone.scale.set(r, r, len);
    const spot = this.spot;
    spot.visible = this.hitOk;
    if (this.hitOk) {
      spot.position.copy(this.hit);
      spot.position.y += 0.08;
      const s = r * 1.35 / Math.max(0.35, -this.dir.y);
      spot.scale.set(r * 1.35, 1, s);
      spot.rotation.set(0, Math.atan2(this.dir.x, this.dir.z), 0);
    }
  }

  dispose() {
    if (this.cone) {
      if (this.cone.parent) this.cone.parent.remove(this.cone);
      if (this.spot.parent) this.spot.parent.remove(this.spot);
      this.cone = this.spot = null;
      slUsers--;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Cargo magnet: a rope joint from the hook to the nearest vehicle / loose prop below

let cableMat = null;
let padGeo = null;
let padMat = null;
const _list = [];
const _down = new THREE.Vector3(0, -1, 0);
const _anchor1 = { x: 0, y: 0, z: 0 };
const _anchor2 = { x: 0, y: 0, z: 0 };

export class Magnet {
  /**
   * @param {object} vehicle
   * @param {THREE.Vector3} hook model-space hook point (below the fuselage)
   * @param {{beam?:boolean, reach?:number}} [opts]
   */
  constructor(vehicle, hook, opts) {
    this.v = vehicle;
    this.hook = new THREE.Vector3().copy(hook);
    this.beam = !!(opts && opts.beam);
    this.reach = (opts && opts.reach) || 16;
    this.joint = null;
    this.target = null; // vehicle entity or null (a prop body)
    this.tbody = null;
    this.tlocal = new THREE.Vector3();
    this.len = 0;
    this.load = 0; // carried mass (kg)
    this.line = null;
    this.pad = null;
    this.hookW = new THREE.Vector3();
    this.cooldown = 0;
  }

  get attached() {
    return !!this.joint;
  }

  toggle() {
    if (this.joint) {
      this.release();
      return false;
    }
    return this.attach();
  }

  /** attach to the best candidate below → true on success */
  attach() {
    const v = this.v;
    const ph = G.physics;
    if (!ph || !ph.world || !ph.RAPIER || !v.body || this.cooldown > 0) return false;
    this.hookW.copy(this.hook).applyQuaternion(v.quat).add(v.pos);
    const hw = this.hookW;
    let best = null;
    let bestD = Infinity;
    const vs = G.vehicles;
    if (vs && vs.inRadius) {
      _list.length = 0;
      vs.inRadius(hw, this.reach, _list);
      for (let i = 0; i < _list.length; i++) {
        const o = _list[i];
        if (o === v || !o.body || o.def.class === 'heli' || o.def.class === 'plane' || o.def.mass > 9000) continue;
        const top = o.pos.y + o.height;
        const dy = hw.y - top;
        if (dy < -0.8 || dy > this.reach) continue;
        const dh = Math.hypot(o.pos.x - hw.x, o.pos.z - hw.z);
        if (dh > Math.max(4, o.radius + 1.5)) continue;
        const score = dh * 2 + dy;
        if (score < bestD) {
          bestD = score;
          best = o;
        }
      }
      _list.length = 0;
    }
    let body = null;
    let target = null;
    if (best) {
      if (best.mode !== 'physics' && best.setMode) best.setMode('physics');
      if (best.mode !== 'physics' || !best.body) best = null;
    }
    if (best) {
      target = best;
      body = best.body;
      this.tlocal.set(0, best.height * 0.95, 0);
    } else if (ph.raycast) {
      // loose props / debris
      const h = ph.raycast(hw, _down, this.reach, { excludeBody: v.body, groups: GB.PROP | GB.DEBRIS | GB.VEHICLE });
      if (h && h.body && h.body.isDynamic && h.body.isDynamic() && h.body !== v.body && h.body.mass() < 9000) {
        body = h.body;
        target = h.entity && h.entity.type === 'vehicle' ? h.entity : null;
        // hit point in the body's frame
        const t = body.translation();
        const r = body.rotation();
        _q.set(r.x, r.y, r.z, r.w).invert();
        this.tlocal.set(h.point.x - t.x, h.point.y - t.y, h.point.z - t.z).applyQuaternion(_q);
      }
    }
    if (!body) {
      play('ui_error', v.pos, 0.4);
      return false;
    }
    // rope: slack to the current distance (at least 4 m, at most reach)
    const t = body.translation();
    const r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _a.copy(this.tlocal).applyQuaternion(_q).add(_b.set(t.x, t.y, t.z));
    this.len = clamp(_a.distanceTo(hw), this.beam ? 2 : 4, this.reach);
    _anchor1.x = this.hook.x;
    _anchor1.y = this.hook.y;
    _anchor1.z = this.hook.z;
    _anchor2.x = this.tlocal.x;
    _anchor2.y = this.tlocal.y;
    _anchor2.z = this.tlocal.z;
    try {
      const jd = ph.RAPIER.JointData.rope(this.len, _anchor1, _anchor2);
      this.joint = ph.world.createImpulseJoint(jd, v.body, body, true);
    } catch (_) {
      this.joint = null;
    }
    if (!this.joint) return false;
    body.wakeUp();
    this.tbody = body;
    this.target = target;
    this.load = body.mass ? body.mass() : 0;
    if (target) {
      target.parked = false;
      target.magnetBy = v;
    }
    play(this.beam ? 'grapple' : 'hit_metal', hw, 0.8);
    if (this.beam && v.model.setBeam) v.model.setBeam(true);
    G.events.emit('vehicle:magnet', { vehicle: v, target, attached: true });
    return true;
  }

  release() {
    const ph = G.physics;
    if (this.joint && ph && ph.world) {
      try {
        if (ph.world.impulseJoints.get(this.joint.handle)) ph.world.removeImpulseJoint(this.joint, true);
      } catch (_) {
        /* already gone with its body */
      }
    }
    const was = this.joint;
    this.joint = null;
    if (this.target) this.target.magnetBy = null;
    if (this.tbody) {
      try {
        this.tbody.wakeUp();
      } catch (_) {
        /* removed */
      }
    }
    const target = this.target;
    this.target = null;
    this.tbody = null;
    this.load = 0;
    this.cooldown = 0.4;
    const v = this.v;
    if (this.beam && v.model.setBeam) v.model.setBeam(false);
    if (was) {
      play('hit_metal', v.pos, 0.5, 1.3);
      G.events.emit('vehicle:magnet', { vehicle: v, target, attached: false });
    }
  }

  /** per fixed tick: drops the load when its body went away / the target was despawned */
  fixedUpdate(dt) {
    if (this.cooldown > 0) this.cooldown -= dt;
    if (!this.joint) return;
    const ph = G.physics;
    let ok = !!(ph && ph.world);
    try {
      ok = ok && !!ph.world.impulseJoints.get(this.joint.handle) && !!this.tbody && ph.world.bodies.contains(this.tbody.handle);
    } catch (_) {
      ok = false;
    }
    if (ok && this.target && (!this.target.body || this.target.body !== this.tbody || this.target.mode !== 'physics')) ok = false;
    if (!ok) {
      this.joint = null; // its body took it along
      this.release();
    }
  }

  /** per frame: the cable */
  update() {
    const v = this.v;
    const on = !!this.joint && !this.beam && !!G.scene;
    if (!on) {
      if (this.line) this.line.visible = this.pad.visible = false;
      return;
    }
    if (!this.line) {
      if (!cableMat) {
        cableMat = new THREE.LineBasicMaterial({ color: 0x2a2c30 });
        padGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.22, 14);
        padMat = new THREE.MeshStandardMaterial({ color: 0xd9a21f, roughness: 0.5, metalness: 0.5 });
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      this.line = new THREE.Line(g, cableMat);
      this.line.frustumCulled = false;
      this.line.name = 'vs.cable';
      this.pad = new THREE.Mesh(padGeo, padMat);
      this.pad.name = 'vs.magnet';
      G.scene.add(this.line);
      G.scene.add(this.pad);
    }
    this.hookW.copy(this.hook).applyQuaternion(v.quat).add(v.pos);
    const b = this.tbody;
    let tx = this.hookW.x;
    let ty = this.hookW.y - this.len;
    let tz = this.hookW.z;
    try {
      const t = b.translation();
      const r = b.rotation();
      _q.set(r.x, r.y, r.z, r.w);
      _a.copy(this.tlocal).applyQuaternion(_q);
      tx = t.x + _a.x;
      ty = t.y + _a.y;
      tz = t.z + _a.z;
      this.pad.quaternion.copy(_q);
    } catch (_) {
      /* body gone: fixedUpdate releases */
    }
    const P = this.line.geometry.attributes.position;
    P.array[0] = this.hookW.x;
    P.array[1] = this.hookW.y;
    P.array[2] = this.hookW.z;
    P.array[3] = tx;
    P.array[4] = ty + 0.22;
    P.array[5] = tz;
    P.needsUpdate = true;
    this.line.visible = true;
    this.pad.visible = true;
    this.pad.position.set(tx, ty + 0.11, tz);
  }

  dispose() {
    this.release();
    if (this.line) {
      if (this.line.parent) this.line.parent.remove(this.line);
      if (this.pad.parent) this.pad.parent.remove(this.pad);
      this.line.geometry.dispose();
      this.line = this.pad = null;
    }
  }
}

export { wrapPi, clamp01 };
