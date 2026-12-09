// MUGEN CITY — the UFO (class controller 'ufo', module vspecial). Registered by tank.js.
//
// Anti-gravity flight: gravity cancelled, the stick is a velocity command (heading frame, like
// the heli: pitch / roll move, yaw turns, lift = vertical) with inertia damping (sharp starts /
// stops, hover anywhere, fast vertical moves); full stick for > 1.2 s (or boost) warps up to the
// def top speed. Landing legs deploy near the ground. vehicle.autopilot (vs_air.js, heli kind)
// flies it for the AI.
// * special1: tractor beam — a cone of light under the saucer lifts NPCs, animals (cows!),
//   vehicles (≤ 6 t) and props into a slowly turning column below the hull; they ride along;
//   pressing again drops them (fall damage for the living).
// * attack: death ray (G.combat 'fire' damage, sets vehicles ablaze, burns a line with G.fire,
//   scorch decals) on 6 s of energy that recharges; vehicle.weapons[0].
// * special2: cloak — the hull fades to a faint shimmer (vehicle.cloaked = true for AI / police).
// * an eerie engine voice (def.engine 'ufo'), a beam hum, a spinning light ring.
// * secret: on clear nights a landed UFO waits in a crop circle on the farmland
//   (UfoController.secretTick, G.vehicleTank.ufoSecret).

import * as THREE from 'three';
import { G, reportError } from '../../core/game.js';
import {
  GRAV, GB, BodyFrame, clamp, clamp01, approach, wrapPi, rateImpulse, impulse, inertiaOf, makeHud, compass,
  isPlayerDriver, ButtonLabel, btn, camDist2, waterLevelAt, burst, play, stimulus, live, emitter, stopHandle, edgeHeading,
} from './vs_common.js';
import { Autopilot } from './vs_air.js';
import { WeaponSet, castShot } from './vs_weapons.js';
import { waterEntry } from './vs_fx.js';

const UFO_COL = new THREE.Color(0x9dffcf);
const RAY_COL = new THREE.Color(0xff3d71);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _y = new THREE.Vector3(0, 1, 0);
const _down = new THREE.Vector3(0, -1, 0);
const _imp = { x: 0, y: 0, z: 0 };
const _lv = { x: 0, y: 0, z: 0 };
const _probeOpts = { groups: GB.TERRAIN | GB.STATIC, excludeBody: null };
const _eo = { dir: null, count: 6, scale: 1, velocity: null, color: null };
const _info = { type: 'fire', source: null, instigator: null, point: null, dir: null, impulse: 0, weapon: 'death_ray' };
const _ents = [];
const beams = new Set();
const falling = [];

// ---------------------------------------------------------------------------------------------
// shared beam materials / geometry

const BEAM_VS = `
uniform float uR0; uniform float uR1; uniform float uLen;
varying float vY; varying vec3 vN; varying vec3 vV;
void main(){
  float t = -position.y;               // 0 at the emitter, 1 at the ground
  float r = mix(uR0, uR1, t);
  vec3 p = vec3(position.x * r, -t * uLen, position.z * r);
  vY = t;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * vec3(position.x, 0.0, position.z));
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const BEAM_FS = `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha; uniform float uLen;
varying float vY; varying vec3 vN; varying vec3 vV;
void main(){
  float edge = 1.0 - abs(dot(vN, vV));
  float rings = 0.55 + 0.45 * sin(vY * uLen * 1.6 + uTime * 7.0);
  float streak = 0.75 + 0.25 * sin(atan(vN.z, vN.x) * 9.0 + uTime * 2.0);
  float fade = smoothstep(0.0, 0.08, vY) * (1.0 - 0.55 * vY);
  float a = uAlpha * fade * (0.18 + 0.55 * pow(edge, 2.0)) * rings * streak;
  gl_FragColor = vec4(uColor * a * 2.2, a);
}`;
const DISC_FS = `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha;
varying vec2 vUv;
void main(){
  vec2 c = vUv * 2.0 - 1.0;
  float d = length(c);
  float ring = smoothstep(0.08, 0.0, abs(fract(d * 3.0 - uTime * 0.9) - 0.5) - 0.38);
  float a = uAlpha * smoothstep(1.0, 0.7, d) * (0.25 + 0.75 * ring) * (0.6 + 0.4 * smoothstep(0.0, 0.5, d));
  gl_FragColor = vec4(uColor * a * 2.0, a);
}`;
const DISC_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RAY_VS = `
varying vec3 vN; varying vec3 vV; varying float vY;
void main(){
  vY = position.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * vec3(position.x, 0.0, position.z));
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const RAY_FS = `
uniform vec3 uColor; uniform float uTime; uniform float uAlpha;
varying vec3 vN; varying vec3 vV; varying float vY;
void main(){
  float f = abs(dot(vN, vV));
  float core = pow(f, 6.0);
  float glow = pow(f, 1.5);
  float flick = 0.8 + 0.2 * sin(vY * 40.0 - uTime * 60.0);
  vec3 col = mix(uColor, vec3(1.0), core * 0.8) * (core * 6.0 + glow * 1.6) * flick;
  float a = uAlpha * clamp(glow + core, 0.0, 1.0);
  gl_FragColor = vec4(col * uAlpha, a);
}`;

let beamGeo = null;
let discGeo = null;
let rayGeo = null;

function beamMesh() {
  if (!beamGeo) {
    beamGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 6, true);
    beamGeo.translate(0, -0.5, 0); // y: 0 (top) … −1 (bottom)
  }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uR0: { value: 0.5 }, uR1: { value: 3 }, uLen: { value: 10 }, uColor: { value: UFO_COL.clone() }, uTime: { value: 0 }, uAlpha: { value: 0 } },
    vertexShader: BEAM_VS, fragmentShader: BEAM_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const m = new THREE.Mesh(beamGeo, mat);
  m.frustumCulled = false;
  m.renderOrder = 21;
  return m;
}

function discMesh() {
  if (!discGeo) {
    discGeo = new THREE.CircleGeometry(1, 40);
    discGeo.rotateX(-Math.PI / 2);
  }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: UFO_COL.clone() }, uTime: { value: 0 }, uAlpha: { value: 0 } },
    vertexShader: DISC_VS, fragmentShader: DISC_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const m = new THREE.Mesh(discGeo, mat);
  m.frustumCulled = false;
  m.renderOrder = 20;
  return m;
}

const POOL_FS = `
uniform vec3 uColor; uniform float uAlpha;
varying vec2 vUv;
void main(){
  float d = length(vUv * 2.0 - 1.0);
  float a = 1.0 - smoothstep(0.0, 1.0, d);
  a = uAlpha * a * (0.35 + 0.65 * a);
  gl_FragColor = vec4(uColor * a, a);
}`;

/** soft pool of light on the ground under the hovering saucer */
function poolMesh() {
  if (!discGeo) {
    discGeo = new THREE.CircleGeometry(1, 40);
    discGeo.rotateX(-Math.PI / 2);
  }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: UFO_COL.clone() }, uAlpha: { value: 0 } },
    vertexShader: DISC_VS, fragmentShader: POOL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const m = new THREE.Mesh(discGeo, mat);
  m.frustumCulled = false;
  m.renderOrder = 19;
  m.name = 'ufo.pool';
  return m;
}

function rayMesh() {
  if (!rayGeo) {
    rayGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
    rayGeo.translate(0, 0.5, 0); // y: 0 … 1 along the ray
  }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: RAY_COL.clone() }, uTime: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: RAY_VS, fragmentShader: RAY_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const m = new THREE.Mesh(rayGeo, mat);
  m.frustumCulled = false;
  m.renderOrder = 23;
  return m;
}

function groundBelow(x, y, z, maxDist, body) {
  const ph = G.physics;
  let gy = -Infinity;
  if (ph && ph.raycast) {
    _p.set(x, y, z);
    _probeOpts.excludeBody = body || null;
    const h = ph.raycast(_p, _down, maxDist, _probeOpts);
    _probeOpts.excludeBody = null;
    if (h) gy = h.point.y;
  }
  if (gy === -Infinity && G.world && G.world.groundAt) {
    const g = G.world.groundAt(x, z);
    if (Number.isFinite(g) && y - g < maxDist) gy = g;
  }
  const wl = waterLevelAt(x, z);
  return wl > gy ? wl : gy;
}

function visualOf(e) {
  if (e.character && e.character.group) return e.character.group;
  if (e.group && e.group.isObject3D) return e.group;
  if (e.model && e.model.group) return e.model.group;
  return null;
}

// ---------------------------------------------------------------------------------------------
// tractor beam

const CAPTURABLE = { npc: 1, animal: 1, vehicle: 1, prop: 1, pickup: 1 };

export class TractorBeam {
  constructor(ufo) {
    this.ufo = ufo;
    this.v = ufo.v;
    this.on = false;
    this.k = 0; // visual intensity 0..1
    this.captured = [];
    this.scanT = 0;
    this.len = 8;
    this.r1 = 2;
    this.origin = new THREE.Vector3();
    this.ground = new THREE.Vector3();
    this.cone = null;
    this.disc = null;
    this.hum = null;
    this.sparkle = null;
    this.lifted = 0; // total ever captured (tests / stats)
    this.max = 8;
    beams.add(this);
  }

  toggle() {
    if (this.on) this.release();
    else this.engage();
    return this.on;
  }

  engage() {
    if (this.on || this.v.wrecked) return;
    this.on = true;
    this.scanT = 0;
    play('whoosh', this.v.pos, 0.8, 0.45);
    try {
      if (this.v.model.setBeam) this.v.model.setBeam(true);
    } catch (_) {
      /* model problem */
    }
    G.events.emit('vehicle:magnet', { vehicle: this.v, target: null, attached: true });
  }

  /** drops everything and switches the beam off */
  release() {
    const uv = this.v.velocity;
    for (let i = 0; i < this.captured.length; i++) this._drop(this.captured[i], uv);
    this.captured.length = 0;
    if (this.on) {
      this.on = false;
      play('whoosh', this.v.pos, 0.6, 0.35);
      try {
        if (this.v.model.setBeam) this.v.model.setBeam(false);
      } catch (_) {
        /* model problem */
      }
      G.events.emit('vehicle:magnet', { vehicle: this.v, target: null, attached: false });
    }
  }

  _drop(rec, uv) {
    const e = rec.e;
    if (rec.body) {
      try {
        if (rec.e.body && rec.e.body.setGravityScale && rec.gs !== undefined) rec.e.body.setGravityScale(rec.gs, true);
      } catch (_) {
        /* body gone */
      }
      return;
    }
    // living: hand them to the fall simulation (gravity, landing damage)
    if (e.alive !== false) {
      const gy = groundBelow(rec.pos.x, rec.pos.y, rec.pos.z, 400, null);
      falling.push({ e, pos: rec.pos.clone(), vel: new THREE.Vector3(uv ? uv.x * 0.6 : 0, 0, uv ? uv.z * 0.6 : 0), gy: Number.isFinite(gy) ? gy : rec.pos.y - 2, spin: rec.spin, t: 0 });
    }
  }

  _canCapture(e) {
    const v = this.v;
    if (!e || e === v || e.alive === false || !CAPTURABLE[e.type]) return false;
    if (e === G.player || e.vehicle || (v.seatOf && v.seatOf(e) >= 0)) return false;
    for (let i = 0; i < this.captured.length; i++) if (this.captured[i].e === e) return false;
    for (let i = 0; i < falling.length; i++) if (falling[i].e === e) return false;
    if (e.type === 'vehicle') {
      if (!e.body || !e.def || e.def.mass > 6000 || e.driver === G.player) return false;
    }
    if (e.type === 'prop' && e.body && e.body.isFixed && e.body.isFixed()) return false;
    if (e.type === 'prop' && !e.body) return false;
    return true;
  }

  _capture(e) {
    const rec = { e, body: false, pos: new THREE.Vector3().copy(e.pos), spin: (Math.random() - 0.5) * 1.6, t: 0, ragT: 0, gs: undefined, off: Math.random() * 6.28 };
    if (e.type === 'vehicle' || (e.body && e.body.isDynamic && e.body.isDynamic())) {
      rec.body = true;
      if (e.type === 'vehicle' && e.mode && e.mode !== 'physics' && e.setMode) {
        try {
          e.setMode('physics');
        } catch (_) {
          /* vphys problem */
        }
      }
      try {
        if (e.body.gravityScale) rec.gs = e.body.gravityScale();
        e.body.wakeUp();
      } catch (_) {
        rec.gs = undefined;
      }
    } else if (typeof e.ragdoll === 'function') {
      try {
        e.ragdoll({ impulse: { x: 0, y: 1, z: 0 }, duration: 2 });
      } catch (_) {
        /* npc problem */
      }
    }
    this.captured.push(rec);
    this.lifted++;
    if (e.type === 'npc' && typeof e.say === 'function') {
      try {
        e.say('scared');
      } catch (_) {
        /* npc problem */
      }
    }
    if (e.type === 'animal' && e.kind === 'cow') play('cow', e.pos, 1, 1);
    else if (e.type === 'npc') play(Math.random() < 0.5 ? 'scream_m' : 'scream_f', e.pos, 0.9, 1);
    stimulus('scream', e.pos, 40, 0.8, this.v);
  }

  fixedUpdate(dt, f) {
    const v = this.v;
    if (!this.on) return;
    if (v.wrecked || !v.engineOn) {
      this.release();
      return;
    }
    // origin: the emitter under the hull; the beam points straight down
    const a = this.ufo.beamLocal;
    f.point(a.x, a.y, a.z, this.origin);
    const gy = groundBelow(this.origin.x, this.origin.y - 0.3, this.origin.z, 140, v.body);
    this.len = clamp(Number.isFinite(gy) ? this.origin.y - gy : 140, 1.5, 140);
    this.r1 = 0.6 + this.len * 0.26;
    this.ground.set(this.origin.x, this.origin.y - this.len, this.origin.z);
    // scan for new victims
    this.scanT -= dt;
    if (this.scanT <= 0 && this.captured.length < this.max && G.entities && G.entities.query) {
      this.scanT = 0.2;
      _ents.length = 0;
      _p.copy(this.origin);
      _p.y -= this.len * 0.5;
      try {
        G.entities.query(_p, this.len * 0.5 + this.r1 + 1, null, _ents);
      } catch (_) {
        _ents.length = 0;
      }
      for (let i = 0; i < _ents.length && this.captured.length < this.max; i++) {
        const e = _ents[i];
        if (!this._canCapture(e)) continue;
        const h = this.origin.y - e.pos.y;
        if (h < 0.8 || h > this.len + 1.5) continue;
        const r = 0.6 + h * 0.26 + (e.radius || 0.5) * 0.5;
        const dx = e.pos.x - this.origin.x;
        const dz = e.pos.z - this.origin.z;
        if (dx * dx + dz * dz > r * r) continue;
        this._capture(e);
      }
      _ents.length = 0;
    }
    // lift / carry
    const uv = f.vel;
    const t = G.time.game;
    for (let i = this.captured.length - 1; i >= 0; i--) {
      const rec = this.captured[i];
      const e = rec.e;
      if (e.alive === false || (rec.body && (!e.body || (e.type === 'vehicle' && !G.vehicles.list.includes(e))))) {
        this.captured.splice(i, 1);
        continue;
      }
      rec.t += dt;
      const slot = i;
      const hy = this.origin.y - 2.6 - slot * 1.25 - (e.type === 'vehicle' ? 1.2 : 0);
      const ang = t * 0.9 + rec.off;
      const orb = Math.min(1.4, 0.3 + slot * 0.25);
      const hx = this.origin.x + Math.cos(ang) * orb;
      const hz = this.origin.z + Math.sin(ang) * orb;
      if (rec.body) {
        const b = e.body;
        let m = 1;
        try {
          m = b.mass() || (e.def ? e.def.mass : 50);
        } catch (_) {
          m = e.def ? e.def.mass : 50;
        }
        const lv = b.linvel(_lv);
        const pos = e.pos;
        const rise = Math.min(7, 2 + rec.t * 3);
        const dvx = clamp((hx - pos.x) * 1.2, -8, 8) + uv.x - lv.x;
        const dvy = clamp((hy - pos.y) * 1.3, -rise, rise) + uv.y - lv.y;
        const dvz = clamp((hz - pos.z) * 1.2, -8, 8) + uv.z - lv.z;
        _imp.x = m * dvx * Math.min(1, dt * 3);
        _imp.y = m * (dvy * Math.min(1, dt * 3) + GRAV * dt);
        _imp.z = m * dvz * Math.min(1, dt * 3);
        if (_imp.x === _imp.x && _imp.y === _imp.y && _imp.z === _imp.z) b.applyImpulse(_imp, true);
        // slow tumble
        const av = b.angvel(_lv);
        const I = m * 1.5;
        _imp.x = I * (Math.sin(ang * 0.7) * 0.25 - av.x) * dt * 2;
        _imp.y = I * (rec.spin - av.y) * dt * 2;
        _imp.z = I * (Math.cos(ang * 0.5) * 0.2 - av.z) * dt * 2;
        if (_imp.x === _imp.x && _imp.y === _imp.y && _imp.z === _imp.z) b.applyTorqueImpulse(_imp, true);
        rec.pos.copy(pos);
      } else {
        // living: kinematic rise in the beam (positions are forced in lateTick)
        const rise = Math.min(4.5, 1.2 + rec.t * 2.2);
        rec.pos.x += clamp(hx - rec.pos.x, -6 * dt, 6 * dt) + uv.x * dt;
        rec.pos.z += clamp(hz - rec.pos.z, -6 * dt, 6 * dt) + uv.z * dt;
        rec.pos.y += clamp(hy - rec.pos.y, -rise * dt, rise * dt) + uv.y * dt;
        rec.ragT -= dt;
        if (rec.ragT <= 0 && typeof e.ragdoll === 'function' && e.state !== 'ragdoll') {
          rec.ragT = 0.5;
          try {
            e.ragdoll({ impulse: { x: 0, y: 1, z: 0 }, duration: 2 });
          } catch (_) {
            /* npc problem */
          }
        }
      }
    }
  }

  /** forces the captured living entities onto their beam positions (after their own update) */
  lateTick(dt) {
    for (let i = 0; i < this.captured.length; i++) {
      const rec = this.captured[i];
      if (rec.body) continue;
      const e = rec.e;
      e.pos.copy(rec.pos);
      if (e.velocity && e.velocity.set) e.velocity.set(0, 0, 0);
      const g = visualOf(e);
      if (g) {
        g.position.copy(rec.pos);
        g.rotation.y += rec.spin * dt;
        g.rotation.z = Math.sin(rec.t * 1.3 + rec.off) * 0.6;
        g.rotation.x = Math.cos(rec.t * 0.9 + rec.off) * 0.4;
      }
    }
  }

  update(dt) {
    const v = this.v;
    const target = this.on ? 1 : 0;
    this.k = approach(this.k, target, dt * 3);
    const show = this.k > 0.01 && camDist2(this.origin) < 900 * 900;
    if (show && !this.cone && G.scene) {
      this.cone = beamMesh();
      this.disc = discMesh();
      G.scene.add(this.cone);
      G.scene.add(this.disc);
    }
    if (this.cone) {
      this.cone.visible = show;
      this.disc.visible = show && this.len < 120;
      if (show) {
        const t = G.time.now;
        const u = this.cone.material.uniforms;
        u.uR0.value = 0.42;
        u.uR1.value = this.r1;
        u.uLen.value = this.len * (0.15 + 0.85 * this.k);
        u.uTime.value = t;
        u.uAlpha.value = this.k * (0.85 + 0.15 * Math.sin(t * 11));
        this.cone.position.copy(this.origin);
        const du = this.disc.material.uniforms;
        du.uTime.value = t;
        du.uAlpha.value = this.k * 0.9;
        this.disc.position.set(this.ground.x, this.ground.y + 0.06, this.ground.z);
        this.disc.scale.setScalar(this.r1 * 1.15);
      }
    }
    // rising sparkles + dust swirl + hum
    if (show && this.on) {
      if (!this.sparkle || this.sparkle.alive === false) this.sparkle = emitter('heal', { rate: 0, scale: 1.3, color: 0x9dffcf, cull: 300 });
      if (this.sparkle) {
        this.sparkle.pos.set(this.ground.x + (Math.random() - 0.5) * this.r1, this.ground.y + 0.3, this.ground.z + (Math.random() - 0.5) * this.r1);
        this.sparkle.rate = 26 + this.len * 0.6;
      }
      if (Math.random() < dt * 5 && this.len < 60) {
        _eo.dir = null;
        _eo.count = 4;
        _eo.scale = 1.6;
        _eo.color = null;
        _p.copy(this.ground);
        _p.x += (Math.random() - 0.5) * this.r1 * 1.4;
        _p.z += (Math.random() - 0.5) * this.r1 * 1.4;
        burst(waterLevelAt(_p.x, _p.z) > _p.y - 0.2 ? 'spray' : 'dust', _p, _eo);
      }
      if (!this.hum && G.audio && typeof G.audio.engine === 'function') {
        try {
          this.hum = G.audio.engine('ufo');
        } catch (_) {
          this.hum = null;
        }
      }
      if (this.hum) {
        try {
          this.hum.setPos(this.origin);
          this.hum.update({ rpm: 0.85 + 0.1 * Math.sin(G.time.now * 3), rpmAbs: 5000, load: 1, speed: 0, gear: 1, throttle: 1 });
        } catch (_) {
          /* audio problem */
        }
      }
    } else {
      if (this.sparkle) this.sparkle.rate = 0;
      if (this.hum) {
        try {
          this.hum.stop();
        } catch (_) {
          /* audio problem */
        }
        this.hum = null;
      }
    }
  }

  dispose() {
    this.release();
    if (this.cone) {
      this.cone.removeFromParent();
      this.cone.material.dispose();
      this.disc.removeFromParent();
      this.disc.material.dispose();
      this.cone = null;
      this.disc = null;
    }
    this.sparkle = stopHandle(this.sparkle);
    if (this.hum) {
      try {
        this.hum.stop();
      } catch (_) {
        /* audio problem */
      }
      this.hum = null;
    }
    beams.delete(this);
  }
}

function stepFalling(dt) {
  for (let i = falling.length - 1; i >= 0; i--) {
    const r = falling[i];
    const e = r.e;
    r.t += dt;
    r.vel.y -= GRAV * dt;
    r.pos.addScaledVector(r.vel, dt);
    if (r.pos.y <= r.gy || e.alive === false || r.t > 12) {
      r.pos.y = Math.max(r.pos.y, r.gy);
      const sp = -r.vel.y;
      if (e.alive !== false) {
        e.pos.copy(r.pos);
        const g = visualOf(e);
        if (g) {
          g.position.copy(r.pos);
          g.rotation.x = 0;
          g.rotation.z = 0;
        }
        if (sp > 9 && G.combat && G.combat.dealDamage) {
          _info.type = 'fall';
          _info.source = null;
          _info.instigator = null;
          _info.point = r.pos;
          _info.dir = _down;
          try {
            G.combat.dealDamage(e, (sp - 9) * 9, _info);
          } catch (_) {
            /* combat problem */
          }
        }
        if (typeof e.ragdoll === 'function' && e.alive !== false) {
          try {
            e.ragdoll({ impulse: { x: r.vel.x * 0.3, y: 1, z: r.vel.z * 0.3 }, duration: 2.5 });
          } catch (_) {
            /* npc problem */
          }
        }
        _eo.dir = null;
        _eo.count = 8;
        _eo.scale = 1;
        _eo.color = null;
        burst('dust', r.pos, _eo);
      }
      falling.splice(i, 1);
      continue;
    }
    e.pos.copy(r.pos);
    const g = visualOf(e);
    if (g) {
      g.position.copy(r.pos);
      g.rotation.y += r.spin * dt;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// controller

export class UfoController {
  constructor(vehicle) {
    this.v = vehicle;
    this.__inited = false;
  }

  init(vehicle) {
    if (this.__inited) return;
    this.__inited = true;
    const v = vehicle || this.v;
    this.v = v;
    const def = v.def;
    const d = def.dims;
    const parts = v.model.parts || {};
    this.f = new BodyFrame();
    this.f.read(v.body);
    this.I = inertiaOf(v.body, def.mass);
    this.mass = def.mass;
    this.vcruise = 58;
    this.vwarp = Math.max(this.vcruise, def.maxSpeed || 116);
    this.warp = 0;
    this.fullT = 0;
    this.beamLocal = new THREE.Vector3(0, 0.24, 0);
    if (parts.beam && parts.beam.position) {
      // anchors are model-space children of the body bone (rest pose)
      v.model.group.updateMatrixWorld(true);
      _w.copy(parts.beam.getWorldPosition(_v));
      this.beamLocal.copy(v.model.group.worldToLocal(_w));
    }
    try {
      v.body.enableCcd(true);
    } catch (_) {
      /* old rapier */
    }
    if (v.body.setLinearDamping) v.body.setLinearDamping(0);
    if (v.body.setAngularDamping) v.body.setAngularDamping(1.5);
    this.handlesWater = true;
    this.rpm = 0;
    this.rpmAbs = 0;
    this.load = 0;
    this.gear = 1;
    this.airborne = false;
    this.braking = false;
    this.reversing = false;
    this.boost = 1;
    this.boosting = false;
    this.agl = 0;
    this.landed = true;
    this.altHold = false;
    this.altY = 0;
    this.posHold = false;
    this.holdPos = new THREE.Vector3();
    this.gearPos = 1;
    this.ringSpin = 0;
    this.cloak = 0; // 0..1
    this.cloakOn = false;
    this.cloakMats = null;
    this.noHold = false;
    this.autopilot = new Autopilot(v, 'heli');
    v.autopilot = this.autopilot;
    this.beam = new TractorBeam(this);
    // death ray
    this.rayK = 0;
    this.rayFrom = new THREE.Vector3();
    this.rayTo = new THREE.Vector3();
    this.rayHitN = new THREE.Vector3(0, 1, 0);
    this.rayMesh = null;
    this.poolMesh = null;
    this.rayDmgT = 0;
    this.rayFireP = new THREE.Vector3(1e9, 0, 0);
    this.rayFireT = 0;
    this.rayDecalP = new THREE.Vector3(1e9, 0, 0);
    this.raySnd = null;
    this.rayEnt = null;
    this.rayEntT = 0;
    this.rayLive = false;
    this.rayFxT = 0;
    this.ws = new WeaponSet(v, {
      bind: { primary: ['attack'], secondary: [] },
      labels: { attack: { label: '怪光線', icon: 'flash' } },
      sight: 'ray',
    });
    this.ws.add({
      id: 'death_ray', name: '怪光線', kind: 'ray', energy: 6, aim: 'free', cone: 1.4, auto: true,
      mount: (o, dir) => this._rayMount(o, dir),
      onFire: (w, o, dir, dt) => this._ray(o, dir, dt),
      onStop: () => this._rayOff(),
    });
    this.label = new ButtonLabel('special1');
    this.label2 = new ButtonLabel('special2');
    this.hud = makeHud();
    this.hud.energy = 1;
    this.hud.beam = 0;
    v.hud = this.hud;
    v.cameraHints = { dist: d.length * 1.6 + 6, height: 3.2, pitch: 0.24, lag: 1.4, fov: 66 };
    v.cloaked = false;
    live.add(this);
  }

  setControls() {}

  _probe(f) {
    const gy = groundBelow(f.com.x, f.com.y, f.com.z, 250, this.v.body);
    this.agl = Number.isFinite(gy) ? Math.max(0, f.pos.y - gy) : 250;
  }

  fixedUpdate(dt) {
    const v = this.v;
    const body = v.body;
    if (!body) return;
    const c = v.controls;
    const running = v.engineOn && !v.wrecked && v.engineHealth > 0;
    const ap = this.autopilot;
    if (body.isSleeping()) {
      if (!running && !ap.active && !this.beam.on) {
        this.rpm = 0;
        return;
      }
      body.wakeUp();
    }
    const f = this.f.read(body);
    const m = this.mass;
    this._probe(f);
    // (update() only runs near the camera: never leave the ground pool behind)
    if (this.poolMesh && this.poolMesh.visible && camDist2(v.pos) > 300 * 300) this.poolMesh.visible = false;
    waterEntry(this, f, 1.8);
    const vx = f.vel.x;
    const vy = f.vel.y;
    const vz = f.vel.z;
    const hs = Math.hypot(vx, vz);
    this.landed = this.agl < 0.7 && Math.abs(vy) < 1.5;
    this.airborne = !this.landed;
    this.noHold = this.agl > 15;
    v.grounded = this.landed;
    if (!running) {
      this.rpm = approach(this.rpm, 0, dt * 0.6);
      this.load = 0;
      this.beam.fixedUpdate(dt, f);
      return;
    }
    // ---- commands -----------------------------------------------------------------------------
    const yaw = f.heading;
    const hfx = Math.sin(yaw);
    const hfz = Math.cos(yaw);
    const hlx = hfz;
    const hlz = -hfx;
    const player = isPlayerDriver(v);
    const stick = Math.abs(c.pitch || 0) + Math.abs(c.roll || 0) + Math.abs(c.lift || 0) + Math.abs(c.yaw || 0);
    if (ap.active && player && stick > 0.25) ap.stop();
    if (ap.active) v._engineIdle = 0;
    else if (this.airSpawn) {
      if (this.landed || v.driver) this.airSpawn = false;
      else v._engineIdle = 0; // hovering where it was spawned
    }
    let vxT = 0;
    let vzT = 0;
    let vyT = 0;
    let wyT = 0;
    let headingT = NaN;
    const mag = Math.hypot(c.pitch || 0, c.roll || 0);
    this.fullT = mag > 0.9 ? this.fullT + dt : 0;
    this.boosting = (c.boost || 0) > 0.5 || this.fullT > 1.2;
    this.warp = approach(this.warp, this.boosting ? 1 : 0, dt * (this.boosting ? 0.6 : 1.5));
    const vmax = this.vcruise + (this.vwarp - this.vcruise) * this.warp;
    if (ap.active) {
      const cmd = ap.step(f, dt);
      vxT = cmd.vx * 1.6;
      vzT = cmd.vz * 1.6;
      vyT = cmd.land ? (Number.isFinite(cmd.vy) ? cmd.vy : -3) : clamp((cmd.y - v.pos.y) * 0.8, -18, 22);
      headingT = cmd.heading;
      if (cmd.hold) {
        vxT = clamp((ap.target.x - v.pos.x) * 0.8, -6, 6);
        vzT = clamp((ap.target.z - v.pos.z) * 0.8, -6, 6);
      }
      this.altHold = false;
      this.posHold = false;
    } else {
      const fwdT = -(c.pitch || 0) * vmax;
      const sideR = (c.roll || 0) * Math.min(vmax, 40);
      vxT = hfx * fwdT - hlx * sideR;
      vzT = hfz * fwdT - hlz * sideR;
      const centred = Math.abs(c.pitch || 0) < 0.04 && Math.abs(c.roll || 0) < 0.04;
      if (centred && (this.posHold || hs < 2)) {
        if (!this.posHold) {
          this.posHold = true;
          this.holdPos.copy(v.pos);
        }
        vxT = clamp((this.holdPos.x - v.pos.x) * 0.8, -4, 4);
        vzT = clamp((this.holdPos.z - v.pos.z) * 0.8, -4, 4);
      } else this.posHold = false;
      const lift = c.lift || 0;
      if (Math.abs(lift) > 0.05) {
        vyT = lift > 0 ? lift * 26 : lift * 22;
        this.altHold = false;
      } else {
        if (!this.altHold) {
          this.altHold = true;
          this.altY = v.pos.y + vy * 0.25;
        }
        vyT = clamp((this.altY - v.pos.y) * 1.2, -6, 6);
      }
      wyT = -(c.yaw || 0) * 1.9;
    }
    if (edgeHeading(v.pos.x, v.pos.z, vxT, vzT) === edgeHeading(v.pos.x, v.pos.z, vxT, vzT)) {
      const L = Math.hypot(v.pos.x, v.pos.z) || 1;
      const outV = (vxT * v.pos.x + vzT * v.pos.z) / L;
      if (outV > 0) {
        vxT -= (outV * v.pos.x) / L;
        vzT -= (outV * v.pos.z) / L;
      }
    }
    if (vyT < 0 && this.agl < 8) vyT = Math.max(vyT, -(0.7 + this.agl * 0.9));
    if (v.pos.y > 1400 && vyT > 0) vyT = 0;
    // ---- anti-gravity + inertia damping -------------------------------------------------------
    let ax = (vxT - vx) * 1.8;
    let az = (vzT - vz) * 1.8;
    const al = Math.hypot(ax, az);
    const amax = 24 + 10 * this.warp;
    if (al > amax) {
      ax *= amax / al;
      az *= amax / al;
    }
    const ay = clamp((vyT - vy) * 2.4, -30, 30);
    impulse(body, m * ax * dt, m * (ay + GRAV) * dt, m * az * dt);
    // ---- attitude: lean into the acceleration ---------------------------------------------------
    const aF = ax * hfx + az * hfz;
    const aR = -(ax * hlx + az * hlz);
    const noseDownT = this.landed ? 0 : clamp(Math.atan(aF / GRAV) * 0.45, -0.22, 0.22);
    const bankT = this.landed ? 0 : clamp(Math.atan(aR / GRAV) * 0.45, -0.22, 0.22);
    if (Number.isFinite(headingT)) wyT = clamp(wrapPi(headingT - yaw) * 1.4, -1.4, 1.4);
    const wxT = clamp(3 * (noseDownT + f.pitch), -1.5, 1.5);
    const wzT = clamp(3 * (bankT - f.bank), -1.5, 1.5);
    const k = Math.min(1, 9 * dt);
    rateImpulse(body, f, this.I, (wxT - f.wx) * k, (wyT - f.wy) * k, (wzT - f.wz) * k);
    // ---- telemetry ---------------------------------------------------------------------------------
    const sp = hs / this.vwarp;
    this.rpm = approach(this.rpm, clamp01(0.35 + 0.5 * sp + 0.2 * Math.abs(vy) / 20 + 0.15 * this.warp), dt * 1.5);
    this.rpmAbs = this.rpm * 6000;
    this.load = clamp01((Math.hypot(ax, az) + Math.abs(ay)) / 30);
    this.beam.fixedUpdate(dt, f);
  }

  postPhysics() {
    this.v.grounded = this.landed;
  }

  // ---- death ray ----------------------------------------------------------------------------

  _rayMount(o, dir) {
    const f = this.f;
    const a = this.beamLocal;
    f.point(a.x, a.y - 0.05, a.z, o);
    const ws = this.ws;
    if (ws.aimValid) dir.copy(ws.aimPoint).sub(o);
    else f.toWorld(0, -0.5, 1, dir);
    if (dir.lengthSq() < 1e-6) dir.set(0, -1, 0);
    dir.normalize();
    // the emitter sits under the hull: it cannot shoot up through the saucer
    const up = dir.dot(f.ay);
    if (up > -0.05) {
      dir.addScaledVector(f.ay, -(up + 0.05));
      dir.normalize();
    }
    return true;
  }

  _ray(o, dir, dt) {
    const v = this.v;
    const h = castShot(v, o, dir, 320);
    this.rayFrom.copy(o);
    if (h.ok) {
      this.rayTo.copy(h.point);
      this.rayHitN.copy(h.normal);
    } else this.rayTo.copy(o).addScaledVector(dir, 320);
    this.rayLive = true;
    this.rayK = 1;
    if (!this.raySnd) {
      play('taser', o, 1, 0.6);
      try {
        this.raySnd = G.audio && G.audio.play ? G.audio.play('flame', { pos: o, loop: true, volume: 0.7, pitch: 1.9 }) : null;
      } catch (_) {
        this.raySnd = null;
      }
    } else if (this.raySnd.setPos) this.raySnd.setPos(this.rayTo);
    if (!h.ok) return;
    const now = G.time.game;
    const inst = this.ws.instigator();
    // damage ticks
    this.rayDmgT -= dt;
    if (this.rayDmgT <= 0 && h.entity && G.combat && G.combat.dealDamage) {
      this.rayDmgT = 0.1;
      _info.type = 'fire';
      _info.source = v;
      _info.instigator = inst;
      _info.point = h.point;
      _info.dir = dir;
      _info.impulse = 40;
      _info.weapon = 'death_ray';
      try {
        G.combat.dealDamage(h.entity, h.entity.type === 'vehicle' ? 60 : 24, _info);
      } catch (err) {
        reportError(err, 'vehicleTank', 'ray.damage');
      }
      if (h.entity !== this.rayEnt) {
        this.rayEnt = h.entity;
        this.rayEntT = 0;
      }
      this.rayEntT += 0.1;
      if (this.rayEntT > 1.2 && typeof h.entity.ignite === 'function' && !h.entity.onFire) {
        try {
          h.entity.ignite(_info);
        } catch (_) {
          /* entity problem */
        }
      }
    }
    // burn line
    if (G.fire && typeof G.fire.ignite === 'function' && now - this.rayFireT > 0.3 && this.rayFireP.distanceToSquared(h.point) > 6) {
      this.rayFireT = now;
      this.rayFireP.copy(h.point);
      try {
        G.fire.ignite(h.point.clone(), { size: 0.7, instigator: inst });
      } catch (_) {
        /* fire problem */
      }
    }
    if (G.decals && typeof G.decals.add === 'function' && this.rayDecalP.distanceToSquared(h.point) > 0.5) {
      this.rayDecalP.copy(h.point);
      try {
        G.decals.add('scorch', h.point, h.normal, 0.9);
      } catch (_) {
        /* decal problem */
      }
    }
    this.rayFxT -= dt;
    if (this.rayFxT <= 0 && camDist2(h.point) < 400 * 400) {
      this.rayFxT = 0.05;
      _eo.dir = h.normal;
      _eo.count = 5;
      _eo.scale = 1;
      _eo.color = null;
      burst('spark', h.point, _eo);
      _eo.count = 3;
      burst('ember', h.point, _eo);
      if (Math.random() < 0.3) burst('smoke', h.point, _eo);
    }
    if (Math.random() < dt * 2) stimulus('gunfire', o, 140, 1, inst || v);
  }

  _rayOff() {
    this.rayLive = false;
    this.rayEnt = null;
    this.rayEntT = 0;
    this.raySnd = stopHandle(this.raySnd);
  }

  // ---- cloak --------------------------------------------------------------------------------------

  setCloak(on) {
    on = !!on && !this.v.wrecked;
    if (on === this.cloakOn) return;
    this.cloakOn = on;
    this.v.cloaked = on;
    play('whoosh', this.v.pos, 0.8, on ? 0.4 : 0.6);
    play('taser', this.v.pos, 0.5, 0.4);
    _eo.dir = null;
    _eo.count = 30;
    _eo.scale = 2.4;
    _eo.color = 0x9dffcf;
    burst('electric', this.v.pos, _eo);
    if (on && !this.cloakMats) {
      const mats = [];
      this.v.model.group.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        const list = Array.isArray(o.material) ? o.material : [o.material];
        for (let i = 0; i < list.length; i++) {
          const mm = list[i];
          if (mats.some((r) => r.m === mm)) continue;
          mats.push({ m: mm, transparent: mm.transparent, opacity: mm.opacity, depthWrite: mm.depthWrite });
        }
      });
      this.cloakMats = mats;
    }
  }

  _cloakUpdate(dt) {
    const target = this.cloakOn ? 1 : 0;
    if (this.cloak === target && (!this.cloakOn || !this.cloakMats)) return;
    this.cloak = approach(this.cloak, target, dt * 1.4);
    const mats = this.cloakMats;
    if (!mats) return;
    const t = G.time.now;
    const k = this.cloak;
    for (let i = 0; i < mats.length; i++) {
      const r = mats[i];
      const m = r.m;
      if (k <= 0) {
        if (m.transparent !== r.transparent) {
          m.transparent = r.transparent;
          m.needsUpdate = true;
        }
        m.opacity = r.opacity;
        m.depthWrite = r.depthWrite;
        continue;
      }
      if (!m.transparent) {
        m.transparent = true;
        m.needsUpdate = true;
      }
      const shimmer = 0.05 + 0.05 * Math.sin(t * 9 + i * 1.7) + 0.04 * Math.sin(t * 23 + i);
      m.opacity = r.opacity * (1 - k) + Math.max(0.02, shimmer) * k * r.opacity;
      m.depthWrite = k < 0.5 ? r.depthWrite : false;
    }
    if (this.cloakOn && Math.random() < dt * 3 && camDist2(this.v.pos) < 200 * 200) {
      const a = Math.random() * 6.283;
      this.f.point(Math.cos(a) * 3, 0.95, Math.sin(a) * 3, _p);
      _eo.dir = null;
      _eo.count = 3;
      _eo.scale = 0.8;
      _eo.color = 0x9dffcf;
      burst('electric', _p, _eo);
    }
    if (k <= 0) this.cloakMats = null;
  }

  update(dt) {
    const v = this.v;
    const model = v.model;
    const parts = model.parts || {};
    const player = isPlayerDriver(v);
    if (player && !v.wrecked) {
      const b1 = btn('special1');
      if (b1 && b1.pressed) this.beam.toggle();
      const b2 = btn('special2');
      if (b2 && b2.pressed) this.setCloak(!this.cloakOn);
      this.label.update(v, this.beam.on ? 'ビーム解除' : 'トラクタービーム', this.beam.on ? 'arrow_down' : 'magic');
      this.label2.update(v, this.cloakOn ? 'ステルス解除' : 'ステルス', 'eye');
    } else {
      this.label.update(v, '', '');
      this.label2.update(v, '', '');
    }
    // ring spin / landing legs
    const hs = Math.hypot(this.f.vel.x, this.f.vel.z);
    if (parts.ring && !model.burnt && v.engineOn) parts.ring.rotation.y += dt * (0.6 + hs * 0.05 + (this.beam.on ? 3 : 0) + this.warp * 4);
    const gearT = this.agl < 5 && hs < 8 ? 1 : !v.engineOn ? 1 : 0;
    const gp = approach(this.gearPos, gearT, dt * 1.2);
    if (gp !== this.gearPos) {
      this.gearPos = gp;
      try {
        if (model.setGear) model.setGear(gp);
      } catch (_) {
        /* model problem */
      }
    }
    this.beam.update(dt);
    this._cloakUpdate(dt);
    // glow pool on the ground under the hull (engine on, below ~55 m, fades with height / cloak)
    let poolA = 0;
    if (v.engineOn && !v.wrecked && !model.burnt && G.scene && this.agl < 55 && camDist2(v.pos) < 300 * 300) {
      const sky = G.sky;
      const night = sky && Number.isFinite(sky.night) ? clamp01(sky.night) : 0;
      poolA = (0.1 + 0.34 * night) * (1 - this.agl / 55) * (1 - this.cloak) * clamp01(this.rpm * 2);
    }
    if (poolA > 0.01) {
      if (!this.poolMesh) {
        this.poolMesh = poolMesh();
        G.scene.add(this.poolMesh);
      }
      const m = this.poolMesh;
      const r = 4.2 + this.agl * 0.3;
      m.visible = true;
      m.position.set(v.pos.x, v.pos.y - this.agl + 0.07, v.pos.z);
      m.scale.set(r, 1, r);
      m.material.uniforms.uAlpha.value = poolA * (0.92 + 0.08 * Math.sin(G.time.now * 5));
    } else if (this.poolMesh) this.poolMesh.visible = false;
    // death ray visual
    const w = this.ws.list[0];
    if (!this.rayLive || (w && !w.firing)) this.rayK = approach(this.rayK, 0, dt * 8);
    if (this.rayK > 0.01 && G.scene) {
      if (!this.rayMesh) {
        this.rayMesh = rayMesh();
        G.scene.add(this.rayMesh);
      }
      const m = this.rayMesh;
      m.visible = true;
      _v.copy(this.rayTo).sub(this.rayFrom);
      const len = _v.length();
      if (len > 0.01) {
        _v.multiplyScalar(1 / len);
        _q.setFromUnitVectors(_y, _v);
        m.position.copy(this.rayFrom);
        m.quaternion.copy(_q);
        const wdt = 0.22 + 0.06 * Math.sin(G.time.now * 50);
        m.scale.set(wdt, len, wdt);
      }
      m.material.uniforms.uTime.value = G.time.now;
      m.material.uniforms.uAlpha.value = this.rayK;
    } else if (this.rayMesh) this.rayMesh.visible = false;
    if (this.rayLive && w && !w.firing) this._rayOff();
    // hud
    const h = this.hud;
    const f = this.f;
    h.altitude = v.pos.y;
    h.agl = this.agl;
    h.airspeed = f.speed;
    h.vspeed = f.vel.y;
    h.heading = compass(v.yaw);
    h.throttle = this.rpm;
    h.gear = this.gearPos;
    h.energy = w ? w.progress : 1;
    h.beam = this.beam.captured.length;
    h.cloak = this.cloak;
    h.boost = this.warp;
  }

  onMode(mode) {
    if (mode !== 'physics') this.beam.release();
  }

  onEnter(entity, seat) {
    if (seat === 0 && entity === G.player) {
      this.autopilot.stop();
      try {
        if (G.stats && G.stats.unlock) G.stats.unlock('ufo_pilot');
      } catch (_) {
        /* stats problem */
      }
    }
  }

  /** spawnAirborne() — G.vehicles.spawn('ufo', {airborne: true}): hovering at the spawn height. */
  spawnAirborne() {
    const v = this.v;
    this.rpm = 1;
    this.landed = false;
    this.airborne = true;
    this.airSpawn = true;
    this.altHold = true;
    this.altY = v.pos.y;
    this.posHold = false;
    this.agl = 250;
    this.noHold = true;
    v.grounded = false;
  }

  onExit() {
    this.label.clear();
    this.label2.clear();
    this.ws.stopAll();
    this._rayOff();
  }

  onWreck() {
    this.beam.release();
    this.setCloak(false);
    this.cloak = 1;
    this.cloakOn = false;
    this._cloakUpdate(10);
    this.ws.stopAll();
    this._rayOff();
  }

  dispose() {
    this.beam.dispose();
    this.cloakOn = false;
    this.cloak = 1;
    if (this.cloakMats) this._cloakUpdate(10);
    this._rayOff();
    if (this.rayMesh) {
      this.rayMesh.removeFromParent();
      this.rayMesh.material.dispose();
      this.rayMesh = null;
    }
    if (this.poolMesh) {
      this.poolMesh.removeFromParent();
      this.poolMesh.material.dispose();
      this.poolMesh = null;
    }
    this.label.clear();
    this.label2.clear();
    this.ws.dispose();
    this.autopilot.stop();
    if (this.v && this.v.autopilot === this.autopilot) this.v.autopilot = null;
    live.delete(this);
  }
}

// ---------------------------------------------------------------------------------------------
// secret: a landed UFO in a crop circle on clear nights

const secret = { site: null, vehicle: null, checkT: 0, decals: false, found: false };

function secretSite() {
  if (secret.site !== null) return secret.site;
  secret.site = false;
  const w = G.world;
  if (!w) return false;
  let poi = null;
  try {
    const farms = (w.pois || []).filter((p) => p && p.type === 'farm');
    farms.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    poi = farms[0] || (w.nearestPoi ? w.nearestPoi(0, 0, 'observatory') : null);
  } catch (_) {
    poi = null;
  }
  if (!poi) return false;
  // a flat open field near the POI
  let best = null;
  for (let i = 0; i < 16 && !best; i++) {
    const a = i * 2.39996;
    const r = 70 + i * 9;
    const x = poi.x + Math.cos(a) * r;
    const z = poi.z + Math.sin(a) * r;
    if (w.isWater && w.isWater(x, z)) continue;
    if (G.roads && G.roads.isOnRoad && G.roads.isOnRoad(x, z)) continue;
    const h0 = w.heightAt(x, z);
    const h1 = w.heightAt(x + 6, z);
    const h2 = w.heightAt(x, z + 6);
    if (Math.abs(h1 - h0) > 0.8 || Math.abs(h2 - h0) > 0.8) continue;
    best = { x, z, y: h0, id: 'ufo_site', poi: poi.id !== undefined ? poi.id : null };
  }
  secret.site = best || false;
  return secret.site;
}

function cropCircle(site) {
  const d = G.decals;
  if (!d || typeof d.add !== 'function') return;
  const n = new THREE.Vector3(0, 1, 0);
  try {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      d.add('mud', new THREE.Vector3(site.x + Math.cos(a) * 9, site.y + 0.05, site.z + Math.sin(a) * 9), n, 2.6, { opacity: 0.55 });
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      d.add('mud', new THREE.Vector3(site.x + Math.cos(a) * 15, site.y + 0.05, site.z + Math.sin(a) * 15), n, 2.2, { opacity: 0.5 });
    }
  } catch (_) {
    /* decals problem */
  }
}

/** per frame (system update): spawns / retires the secret UFO near the player at night */
UfoController.secretTick = function secretTick(dt) {
  secret.checkT -= dt;
  if (secret.checkT > 0) return;
  secret.checkT = 2;
  const p = G.player;
  const vs = G.vehicles;
  if (!p || !vs || !vs.spawn || G.debug && G.debug.noSecrets) return;
  const v = secret.vehicle;
  if (v && (!v.alive || vs.list.indexOf(v) < 0)) secret.vehicle = null;
  const hour = G.time && Number.isFinite(G.time.hour) ? G.time.hour : 12;
  const night = hour >= 21 || hour < 4;
  const site = secretSite();
  if (!site) return;
  const dx = p.pos.x - site.x;
  const dz = p.pos.z - site.z;
  const d2 = dx * dx + dz * dz;
  if (!secret.vehicle && night && d2 < 450 * 450 && d2 > 60 * 60) {
    try {
      secret.vehicle = vs.spawn('ufo', { pos: { x: site.x, y: site.y + 0.2, z: site.z }, yaw: 0.7, persistent: true });
      if (!secret.decals) {
        secret.decals = true;
        cropCircle(site);
      }
    } catch (err) {
      reportError(err, 'vehicleTank', 'ufoSecret');
    }
  } else if (secret.vehicle && !night && d2 > 600 * 600 && !secret.vehicle.driver) {
    try {
      vs.despawn(secret.vehicle);
    } catch (_) {
      /* vphys problem */
    }
    secret.vehicle = null;
  }
  if (secret.vehicle && !secret.found && secret.vehicle.driver === p) {
    secret.found = true;
    try {
      if (G.ui && G.ui.notify) G.ui.notify('未確認飛行物体を手に入れた…', { type: 'good', icon: 'star' });
      if (G.stats && G.stats.inc) G.stats.inc('secrets', 1);
    } catch (_) {
      /* ui problem */
    }
  }
};

/** per frame after every update: beam captives + falling abductees */
UfoController.lateTick = function lateTick(dt) {
  for (const b of beams) b.lateTick(dt);
  if (falling.length) stepFalling(dt);
};

UfoController.secret = secret;
UfoController.secretSite = secretSite;
UfoController.beams = beams;
UfoController.falling = falling;

export default UfoController;
