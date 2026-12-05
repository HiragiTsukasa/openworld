// MUGEN CITY — instanced critters (used by animals.js only): bird flocks that peck on the ground
// and scatter into the air, koi in ponds, jumping fish, dolphin pods, shark bodies, butterflies,
// fireflies and the pink hearts of a happy animal. One InstancedMesh per shape (a few draw calls
// for everything); wing flapping / fish undulation run in the vertex shader from a per-instance
// `iAnim` attribute, so the CPU only writes matrices.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { Builder, spline, V } from './animal_rig.js';

const UPV = new THREE.Vector3(0, 1, 0);
const uCritT = { value: 0 };

// ---------------------------------------------------------------------------------------------
// material: vertex colours + shader animation (mode 0 flap, 1 lateral swim, 2 vertical swim)
// ---------------------------------------------------------------------------------------------

function critterMaterial(mode, k, opts) {
  const o = opts || {};
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: o.roughness || 0.7, metalness: 0, side: o.double ? THREE.DoubleSide : THREE.FrontSide, envMapIntensity: o.env || 0.8 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uCritT = uCritT;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aW;\nattribute vec4 iAnim;\nuniform float uCritT;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float ph = uCritT * iAnim.z + iAnim.x;
          #if CRIT_MODE == 0
            float d = abs(aW);
            if (d > 0.0) {
              float side = sign(aW);
              float fold = iAnim.w;
              float ang = sin(ph) * iAnim.y * (1.0 - fold) - 0.25 * fold;
              float dd = d * (1.0 - 0.78 * fold);
              float hx = transformed.x - side * d;
              transformed.x = hx + side * dd * cos(ang);
              transformed.y += dd * sin(ang) - 0.004 * fold;
              transformed.z -= d * fold * 0.5;
            }
          #elif CRIT_MODE == 1
            transformed.x += sin(ph - position.z * ${k.toFixed(3)}) * iAnim.y * aW;
          #else
            transformed.y += sin(ph - position.z * ${k.toFixed(3)}) * iAnim.y * aW;
          #endif
        }`
      );
  };
  m.defines = { CRIT_MODE: mode };
  m.customProgramCacheKey = () => 'mugen-critter-' + mode + '-' + k;
  return m;
}

function finishGeo(bl, wFn) {
  const g = bl.geometry();
  g.deleteAttribute('skinIndex');
  g.deleteAttribute('skinWeight');
  g.deleteAttribute('aRough');
  const pos = g.attributes.position;
  const w = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) w[i] = wFn(i, pos.getX(i), pos.getY(i), pos.getZ(i));
  g.setAttribute('aW', new THREE.BufferAttribute(w, 1));
  return g;
}

const B0 = () => [0, 0, 0];

// ---- shapes ----------------------------------------------------------------------------------------

function birdGeo() {
  const bl = new Builder();
  const body = spline([V(0, 0.0, -0.11), V(0, 0.005, -0.04), V(0, 0.01, 0.04), V(0, 0.03, 0.085)], [[0.012, 0.01], [0.042, 0.045], [0.046, 0.05], [0.028, 0.03]], 8);
  bl.tube(body.pts, body.rad, { seg: 10, ref: UPV, bone: B0, color: (t, a) => (Number.isFinite(a) && Math.sin(a) < -0.3 ? 0xe8e8e8 : 0xffffff), rough: 0.8 });
  bl.blob(V(0, 0.055, 0.1), 0.026, 0.027, 0.03, { rings: 5, seg: 8, bone: B0, color: () => 0xd8dde4, rough: 0.7 });
  const bk = spline([V(0, 0.05, 0.125), V(0, 0.046, 0.145)], [[0.008, 0.007], [0.001, 0.001]], 3);
  bl.tube(bk.pts, bk.rad, { seg: 6, ref: UPV, bone: B0, color: () => 0xe8a030, rough: 0.4 });
  for (const sx of [-1, 1]) bl.blob(V(sx * 0.02, 0.06, 0.112), 0.004, 0.005, 0.005, { rings: 3, seg: 6, bone: B0, color: () => 0x0a0a0a, rough: 0.1 });
  const tail = spline([V(0, 0.004, -0.1), V(0, 0.0, -0.15), V(0, -0.004, -0.19)], [[0.02, 0.004], [0.03, 0.004], [0.032, 0.003]], 4);
  bl.tube(tail.pts, tail.rad, { seg: 6, ref: UPV, bone: B0, color: () => 0xc0c4ca, rough: 0.7 });
  for (const sx of [-1, 1]) {
    const lg = spline([V(sx * 0.015, -0.025, 0.0), V(sx * 0.016, -0.06, 0.01)], [[0.004, 0.004], [0.003, 0.003]], 3);
    bl.tube(lg.pts, lg.rad, { seg: 5, ref: V(0, 0, 1), bone: B0, color: () => 0xc86a6a, rough: 0.6 });
  }
  const wingStart = bl.count;
  for (const sx of [-1, 1]) {
    const w = spline([V(sx * 0.03, 0.025, 0.02), V(sx * 0.12, 0.03, 0.0), V(sx * 0.22, 0.03, -0.03), V(sx * 0.3, 0.028, -0.07)], [[0.004, 0.05], [0.004, 0.048], [0.003, 0.036], [0.002, 0.014]], 7);
    bl.tube(w.pts, w.rad, { seg: 6, ref: V(0, 0, 1), bone: B0, color: (t) => (t > 0.7 ? 0x3a3c42 : t > 0.45 ? 0xb8bcc4 : 0xf2f2f2), rough: 0.75 });
  }
  const wingEnd = bl.count;
  return finishGeo(bl, (i, x) => (i >= wingStart && i < wingEnd ? Math.sign(x) * Math.max(0.0001, Math.abs(x) - 0.03) : 0));
}

function butterflyGeo() {
  const bl = new Builder();
  const body = spline([V(0, 0, -0.018), V(0, 0, 0.012)], [[0.003, 0.003], [0.0025, 0.0025]], 3);
  bl.tube(body.pts, body.rad, { seg: 5, ref: UPV, bone: B0, color: () => 0x141414, rough: 0.6 });
  const ws = bl.count;
  for (const sx of [-1, 1]) {
    // fore + hind wing as flat discs
    bl.blob(V(sx * 0.024, 0, 0.008), 0.022, 0.0015, 0.016, { rings: 4, seg: 10, dir: V(sx, 0, 0.4), bone: B0, color: () => 0xffffff, rough: 0.6 });
    bl.blob(V(sx * 0.018, 0, -0.012), 0.016, 0.0015, 0.012, { rings: 4, seg: 10, dir: V(sx, 0, -0.5), bone: B0, color: () => 0xf0f0f0, rough: 0.6 });
  }
  const we = bl.count;
  return finishGeo(bl, (i, x) => (i >= ws && i < we ? Math.sign(x) * Math.max(0.0001, Math.abs(x) - 0.002) : 0));
}

function fishGeo(kind) {
  const bl = new Builder();
  let len;
  let colFn;
  let rough = 0.35;
  if (kind === 'koi') {
    len = 0.45;
    colFn = (t, a, p) => {
      const n = Math.sin(p.z * 31 + 1.3) + Math.sin(p.z * 17 + p.x * 40);
      return Number.isFinite(a) && Math.sin(a) > -0.2 && n > 0.3 ? 0xe2401c : 0xf6f2ea;
    };
  } else if (kind === 'shark') {
    len = 3.2;
    colFn = (t, a) => (Number.isFinite(a) && Math.sin(a) < -0.25 ? 0xe8ecee : 0x5c6c78);
    rough = 0.5;
  } else if (kind === 'dolphin') {
    len = 2.2;
    colFn = (t, a) => (Number.isFinite(a) && Math.sin(a) < -0.3 ? 0xd8dee2 : 0x6e7f8c);
    rough = 0.25;
  } else {
    len = 0.5;
    colFn = (t, a) => (Number.isFinite(a) && Math.sin(a) < -0.2 ? 0xe8ecf0 : 0x7a8ea0);
    rough = 0.25;
  }
  const L = len;
  const flat = kind === 'dolphin' ? 1.0 : kind === 'shark' ? 1.05 : 1.45;
  const r = kind === 'dolphin' ? 0.13 * L : kind === 'shark' ? 0.11 * L : 0.11 * L;
  const body = spline(
    [V(0, 0, -L * 0.5), V(0, 0, -L * 0.3), V(0, 0, 0), V(0, 0, L * 0.3), V(0, kind === 'dolphin' ? -0.02 * L : 0, L * 0.48)],
    [[r * 0.12, r * 0.18], [r * 0.45, r * 0.6 * flat], [r * 0.9, r * flat], [r * 0.8, r * 0.9 * flat], [r * 0.22, r * 0.25]],
    14
  );
  bl.tube(body.pts, body.rad, { seg: 12, ref: UPV, bone: B0, color: colFn, rough });
  if (kind === 'dolphin') {
    const beak = spline([V(0, -0.02 * L, L * 0.46), V(0, -0.03 * L, L * 0.56)], [[r * 0.25, r * 0.22], [r * 0.12, r * 0.1]], 4);
    bl.tube(beak.pts, beak.rad, { seg: 8, ref: UPV, bone: B0, color: () => 0x7a8a96, rough });
  }
  // eyes
  for (const sx of [-1, 1]) bl.blob(V(sx * r * 0.62, r * 0.25, L * 0.34), r * 0.09, r * 0.09, r * 0.09, { rings: 3, seg: 6, bone: B0, color: () => 0x080808, rough: 0.1 });
  // tail fin
  const finCol = kind === 'koi' ? 0xf2d0b8 : kind === 'shark' ? 0x55636e : kind === 'dolphin' ? 0x66767f : 0x8a9aa8;
  if (kind === 'dolphin') {
    for (const sx of [-1, 1]) {
      const f = spline([V(0, 0, -L * 0.48), V(sx * L * 0.1, 0, -L * 0.54), V(sx * L * 0.16, 0, -L * 0.58)], [[r * 0.3, r * 0.05], [r * 0.25, r * 0.04], [r * 0.08, r * 0.02]], 4);
      bl.tube(f.pts, f.rad, { seg: 6, ref: V(0, 0, 1), bone: B0, color: () => finCol, rough });
    }
  } else {
    const up = kind === 'shark' ? 1.25 : 1;
    for (const sy of [-1, 1]) {
      const f = spline([V(0, 0, -L * 0.47), V(0, sy * L * 0.08 * (sy > 0 ? up : 0.7), -L * 0.55), V(0, sy * L * 0.13 * (sy > 0 ? up : 0.7), -L * 0.6)], [[r * 0.04, r * 0.3], [r * 0.03, r * 0.28], [r * 0.015, r * 0.1]], 4);
      bl.tube(f.pts, f.rad, { seg: 6, ref: V(0, 0, 1), bone: B0, color: () => finCol, rough });
    }
  }
  // dorsal fin
  const dh = kind === 'shark' ? 0.16 : kind === 'dolphin' ? 0.1 : 0.06;
  const df = spline([V(0, r * flat * 0.8, L * 0.08), V(0, r * flat + L * dh * 0.6, -L * 0.02), V(0, r * flat + L * dh, -L * 0.1)], [[r * 0.05, L * 0.08], [r * 0.04, L * 0.05], [r * 0.02, L * 0.01]], 4);
  bl.tube(df.pts, df.rad, { seg: 6, ref: V(1, 0, 0), bone: B0, color: () => finCol, rough });
  // pectorals
  for (const sx of [-1, 1]) {
    const pf = spline([V(sx * r * 0.7, -r * 0.4, L * 0.18), V(sx * (r + L * 0.08), -r * 0.7, L * 0.08)], [[r * 0.02, L * 0.05], [r * 0.01, L * 0.02]], 3);
    bl.tube(pf.pts, pf.rad, { seg: 6, ref: V(0, 1, 0), bone: B0, color: () => finCol, rough });
  }
  return finishGeo(bl, (i, x, y, z) => {
    const u = Math.max(0, Math.min(1, (L * 0.25 - z) / (L * 0.85)));
    return u * u;
  });
}

// ---------------------------------------------------------------------------------------------
// pools
// ---------------------------------------------------------------------------------------------

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();

class Pool {
  constructor(name, geo, mat, max) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.name = 'critters_' + name;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.anim = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.anim.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iAnim', this.anim);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = name !== 'butterflies';
    this.max = max;
    this.n = 0;
  }
  begin() {
    this.n = 0;
  }
  /** push one instance (returns false when full) */
  push(x, y, z, yaw, pitch, roll, scale, sx, phase, amp, freq, w, color) {
    if (this.n >= this.max) return false;
    const i = this.n++;
    _e.set(pitch, yaw, roll, 'YXZ');
    _q.setFromEuler(_e);
    _p.set(x, y, z);
    _s.set(scale * sx, scale, scale);
    _m.compose(_p, _q, _s);
    this.mesh.setMatrixAt(i, _m);
    const a = this.anim.array;
    a[i * 4] = phase;
    a[i * 4 + 1] = amp;
    a[i * 4 + 2] = freq;
    a[i * 4 + 3] = w;
    if (color !== undefined) {
      _c.set(color);
      this.mesh.instanceColor.setXYZ(i, _c.r, _c.g, _c.b);
    }
    return true;
  }
  end() {
    this.mesh.count = this.n;
    if (this.n > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.anim.needsUpdate = true;
      this.mesh.instanceColor.needsUpdate = true;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// birds
// ---------------------------------------------------------------------------------------------

/** bird kinds: colour, scale, wing-span stretch, flee distance (walk / run), sound */
export const BIRDS = {
  pigeon: { name: 'ハト', color: 0x8e98a6, scale: 1.0, span: 1.0, flee: 3.2, sound: 'bird', pitch: 0.55, walk: 0.35 },
  crow: { name: 'カラス', color: 0x16171b, scale: 1.3, span: 1.15, flee: 6, sound: 'crow', pitch: 1, walk: 0.4 },
  sparrow: { name: 'スズメ', color: 0x8c6a48, scale: 0.55, span: 0.95, flee: 4.5, sound: 'bird', pitch: 1.3, walk: 0.25 },
  seagull: { name: 'カモメ', color: 0xf6f6f2, scale: 1.45, span: 1.35, flee: 4.5, sound: 'seagull', pitch: 1, walk: 0.4 },
};

const MAX_BIRDS = 140;
const flocks = [];
let birdPool = null;

function groundAt(x, z, ref) {
  const W = G.world;
  if (W && W.groundAt) {
    const y = W.groundAt(x, z, ref);
    if (Number.isFinite(y)) return y;
  }
  return W && W.heightAt ? W.heightAt(x, z) : 0;
}
/** ground or water surface, whichever is higher */
function surfaceY(x, z, ref) {
  const y = groundAt(x, z, ref);
  const W = G.world;
  if (W && W.isWater && W.isWater(x, z)) {
    const wl = W.waterLevelAt(x, z);
    if (Number.isFinite(wl) && wl > y) return wl;
  }
  return y;
}

/**
 * Flock: {kind, def, x, z, birds[], state 'ground'|'flying', alarmT, airT, circling, alive}.
 * Birds peck around (x, z) and take off when scattered, then land at a new spot.
 */
class Flock {
  constructor(kind, x, z, n, o) {
    this.kind = kind;
    this.def = BIRDS[kind] || BIRDS.pigeon;
    this.x = x;
    this.z = z;
    this.y = groundAt(x, z, 1e4);
    this.r = o && o.radius > 0 ? o.radius : 2.5 + n * 0.25;
    this.state = 'ground';
    this.airT = 0;
    this.circling = !!(o && o.circling);
    this.alive = true;
    this.home = { x, z };
    this.scatters = 0;
    this.birds = [];
    this.alarmCd = 0;
    const tint = this.def.color;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * this.r;
      const b = {
        x: x + Math.cos(a) * d,
        y: this.y,
        z: z + Math.sin(a) * d,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: Math.random() * 6.28,
        pitch: 0,
        bank: 0,
        tx: x,
        tz: z,
        t: Math.random() * 3,
        peck: 0,
        fly: this.circling ? 1 : 0,
        phase: Math.random() * 6.28,
        size: 0.9 + Math.random() * 0.2,
        circA: Math.random() * 6.28,
        circR: 12 + Math.random() * 14,
        circH: 12 + Math.random() * 14,
        dead: false,
        fall: 0,
        tint: i % 5 === 0 && kind === 'pigeon' ? 0xb8b2aa : tint,
      };
      if (this.circling) b.y = this.y + b.circH;
      else b.y = groundAt(b.x, b.z, this.y + 2);
      this.birds.push(b);
    }
    if (this.circling) this.state = 'flying';
  }

  /** scatter(fromX, fromZ, strength 0..1) — every bird takes off away from the threat */
  scatter(fx, fz, strength) {
    if (this.state === 'flying' && !this.circling) return false;
    if (this.circling) return false;
    this.state = 'flying';
    this.airT = 0;
    this.scatters++;
    // new landing spot away from the threat (or gone for good after repeated alarms)
    let dx = this.x - fx;
    let dz = this.z - fz;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
    const far = 35 + Math.random() * 40;
    const ang = Math.atan2(dx, dz) + (Math.random() - 0.5) * 1.6;
    this.lx = this.x + Math.sin(ang) * far;
    this.lz = this.z + Math.cos(ang) * far;
    if (G.world && G.world.isWater && G.world.isWater(this.lx, this.lz) && this.kind !== 'seagull') {
      this.lx = this.x - Math.sin(ang) * far * 0.6;
      this.lz = this.z - Math.cos(ang) * far * 0.6;
    }
    this.leave = this.scatters > 2 || strength > 0.95;
    for (const b of this.birds) {
      if (b.dead) continue;
      b.fly = 1;
      const s = 2.5 + Math.random() * 2;
      const a2 = Math.atan2(b.x - fx, b.z - fz) + (Math.random() - 0.5) * 1.2;
      b.vx = Math.sin(a2) * s;
      b.vz = Math.cos(a2) * s;
      b.vy = 4 + Math.random() * 3;
      b.delay = Math.random() * 0.25;
      b.tx = this.lx + (Math.random() - 0.5) * this.r * 2;
      b.tz = this.lz + (Math.random() - 0.5) * this.r * 2;
    }
    if (G.particles && G.particles.emit) {
      _p.set(this.x, this.y + 0.3, this.z);
      G.particles.emit('feather', _p, { count: 3 + Math.min(6, this.birds.length >> 1) });
    }
    if (G.audio) {
      _p.set(this.x, this.y + 0.5, this.z);
      G.audio.play('whoosh', { pos: _p, volume: 0.5, pitch: 1.6 });
      G.audio.play(this.def.sound, { pos: _p, volume: 0.6, pitch: this.def.pitch });
    }
    return true;
  }

  update(dt, px, pz) {
    const D = this.def;
    let alive = 0;
    let airborne = 0;
    const isGround = this.state === 'ground';
    this.airT += dt;
    for (const b of this.birds) {
      if (b.dead) {
        if (b.fall < 3) {
          b.fall += dt;
          b.vy -= 14 * dt;
          b.x += b.vx * dt;
          b.z += b.vz * dt;
          b.y += b.vy * dt;
          const gy = groundAt(b.x, b.z, b.y + 1);
          if (b.y < gy) {
            b.y = gy;
            b.vx = b.vz = b.vy = 0;
          }
          b.pitch = -1.3;
          b.bank += dt * 3;
        }
        continue;
      }
      alive++;
      b.t -= dt;
      if (b.fly > 0) {
        airborne++;
        if (b.delay > 0) {
          b.delay -= dt;
          continue;
        }
        if (this.circling) {
          b.circA += dt * (4.5 / b.circR);
          const tx = this.x + Math.cos(b.circA) * b.circR;
          const tz = this.z + Math.sin(b.circA) * b.circR;
          const ty = this.y + b.circH + Math.sin(b.circA * 2 + b.phase) * 2;
          b.vx += (tx - b.x) * dt * 1.2 - b.vx * dt * 0.6;
          b.vz += (tz - b.z) * dt * 1.2 - b.vz * dt * 0.6;
          b.vy += (ty - b.y) * dt * 1.2 - b.vy * dt * 1.2;
        } else {
          // fly to the landing spot: climb, cruise, descend
          const dx = b.tx - b.x;
          const dz = b.tz - b.z;
          const dist = Math.hypot(dx, dz);
          const gy = groundAt(b.x, b.z, b.y);
          const cruise = this.leave ? 22 : Math.min(9, 3 + dist * 0.25);
          const ty = gy + (dist > 6 ? cruise : 0.05);
          const sp = this.leave ? 9 : Math.min(8, 2.5 + dist * 0.6);
          const ax = (dist > 0.01 ? (dx / dist) * sp : 0) - b.vx;
          const az = (dist > 0.01 ? (dz / dist) * sp : 0) - b.vz;
          b.vx += ax * dt * 1.6;
          b.vz += az * dt * 1.6;
          b.vy += ((ty - b.y) * 1.2 - b.vy) * dt * 2;
          if (!this.leave && dist < 0.4 && b.y - gy < 0.25 && this.airT > 2.5) {
            b.fly = 0;
            b.y = gy;
            b.vx = b.vy = b.vz = 0;
            b.t = 0.5 + Math.random();
          }
        }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;
        const hs = Math.hypot(b.vx, b.vz);
        if (hs > 0.3) {
          const yaw = Math.atan2(b.vx, b.vz);
          let dy = yaw - b.yaw;
          dy = Math.atan2(Math.sin(dy), Math.cos(dy));
          b.yaw += dy * Math.min(1, dt * 5);
          b.bank += (-dy * 2 - b.bank) * Math.min(1, dt * 3);
        }
        b.pitch = Math.max(-0.6, Math.min(0.6, -Math.atan2(b.vy, Math.max(0.5, hs)) * 0.7));
        continue;
      }
      // ---- on the ground: wander + peck ----
      b.bank *= 0.9;
      b.pitch = 0;
      if (b.t <= 0) {
        b.t = 0.6 + Math.random() * 2.2;
        if (Math.random() < 0.55) {
          // short walk / hop inside the flock disc
          const a = Math.random() * 6.28;
          const d = Math.sqrt(Math.random()) * this.r;
          b.tx = this.x + Math.cos(a) * d;
          b.tz = this.z + Math.sin(a) * d;
          b.peck = 0;
        } else {
          b.tx = b.x;
          b.tz = b.z;
          b.peck = 1;
        }
      }
      const dx = b.tx - b.x;
      const dz = b.tz - b.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        const s = Math.min(D.walk, dist * 2);
        b.x += (dx / dist) * s * dt;
        b.z += (dz / dist) * s * dt;
        let dy = Math.atan2(dx, dz) - b.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        b.yaw += dy * Math.min(1, dt * 8);
        b.y = groundAt(b.x, b.z, b.y + 0.5);
      }
    }
    if (!isGround && airborne === 0 && !this.circling) {
      this.state = 'ground';
      this.x = this.lx;
      this.z = this.lz;
      this.y = groundAt(this.x, this.z, this.y + 5);
    }
    if (this.leave && this.airT > 14) this.alive = false;
    if (alive === 0 && this.airT > 4) this.alive = false;
    void px;
    void pz;
  }

  render(pool, t) {
    const D = this.def;
    for (const b of this.birds) {
      const s = D.scale * b.size;
      let amp = 0;
      let freq = 0;
      let fold = 1;
      let pitch = b.pitch;
      let y = b.y + 0.06 * s;
      if (b.dead) {
        fold = 0.5;
      } else if (b.fly > 0) {
        fold = 0;
        const climbing = b.vy > 0.5;
        const glide = !climbing && this.circling && Math.sin(t * 0.7 + b.phase) > 0.2;
        amp = glide ? 0.06 : climbing ? 1.0 : 0.75;
        freq = (D.scale > 1.2 ? 9 : 14) * (climbing ? 1.3 : 1);
      } else if (b.peck > 0) {
        // pecking: quick nods of the whole body
        pitch = Math.max(0, Math.sin(t * 9 + b.phase)) * 0.55;
        y -= pitch * 0.02;
      }
      pool.push(b.x, y, b.z, b.yaw, pitch, b.bank, s, D.span, b.phase, amp, freq, fold, b.tint);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// fish / dolphins / sharks (visual slots driven by animals.js) and koi ponds
// ---------------------------------------------------------------------------------------------

const koi = []; // {x, z, y, cx, cz, r, a, speed, depth, tint}
const jumps = []; // {x, y, z, yaw, t, dur, h, dist, splash2}
let koiPool = null;
let fishPool = null;
let dolphinPool = null;
let sharkPool = null;
let flyPool = null;
const pods = []; // {x, z, yaw, members:[{off, phase, jumpT, y}]}
const sharkSlots = []; // set each frame by animals.js through drawShark

// butterflies / fireflies
const flies = []; // {x, y, z, cx, cy, cz, phase, color, t}
let fireflyPoints = null;
const FIREFLIES = 48;
const fireflyData = new Float32Array(FIREFLIES * 4);
const fireflyBase = new Float32Array(FIREFLIES);
let fireflyCount = 0;
let fireflyCenter = { x: 0, y: 0, z: 0 };

// hearts
const hearts = [];
let heartTex = null;

function heartTexture() {
  if (heartTex) return heartTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(32, 56);
  g.bezierCurveTo(4, 36, 4, 12, 20, 10);
  g.bezierCurveTo(28, 9, 32, 16, 32, 20);
  g.bezierCurveTo(32, 16, 36, 9, 44, 10);
  g.bezierCurveTo(60, 12, 60, 36, 32, 56);
  g.fill();
  heartTex = new THREE.CanvasTexture(c);
  heartTex.colorSpace = THREE.SRGBColorSpace;
  return heartTex;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// ---------------------------------------------------------------------------------------------
// public module object
// ---------------------------------------------------------------------------------------------

export const Critters = {
  BIRDS,
  flocks,
  koi,
  pods,
  group: null,
  ready: false,

  init(scene) {
    if (this.ready) return;
    const grp = new THREE.Group();
    grp.name = 'critters';
    this.group = grp;
    birdPool = new Pool('birds', birdGeo(), critterMaterial(0, 0, { roughness: 0.75 }), MAX_BIRDS);
    koiPool = new Pool('koi', fishGeo('koi'), critterMaterial(1, 9, { roughness: 0.3 }), 16);
    fishPool = new Pool('fish', fishGeo('fish'), critterMaterial(1, 9, { roughness: 0.25 }), 8);
    dolphinPool = new Pool('dolphins', fishGeo('dolphin'), critterMaterial(2, 2.4, { roughness: 0.25 }), 8);
    sharkPool = new Pool('sharks', fishGeo('shark'), critterMaterial(1, 1.6, { roughness: 0.45 }), 3);
    flyPool = new Pool('butterflies', butterflyGeo(), critterMaterial(0, 0, { roughness: 0.6, double: true }), 28);
    koiPool.mesh.castShadow = false;
    fishPool.mesh.castShadow = false;
    for (const p of [birdPool, koiPool, fishPool, dolphinPool, sharkPool, flyPool]) grp.add(p.mesh);
    // fireflies: additive HDR points
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FIREFLIES * 3), 3).setUsage(THREE.DynamicDrawUsage));
    fg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(FIREFLIES * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const fm = new THREE.PointsMaterial({ size: 0.5, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: true });
    fm.color.setRGB(3.2, 3.6, 1.2);
    fireflyPoints = new THREE.Points(fg, fm);
    fireflyPoints.frustumCulled = false;
    fireflyPoints.visible = false;
    fireflyPoints.layers.set(1);
    fireflyPoints.layers.enable(0);
    grp.add(fireflyPoints);
    if (scene) scene.add(grp);
    this.ready = true;
  },

  // ---- flocks ----------------------------------------------------------------------------------------
  /** addFlock(kind, x, z, n, {radius, circling}) → Flock */
  addFlock(kind, x, z, n, o) {
    let total = 0;
    for (const f of flocks) total += f.birds.length;
    const k = Math.max(0, Math.min(n | 0, MAX_BIRDS - total));
    if (k <= 0) return null;
    const f = new Flock(kind, x, z, k, o);
    flocks.push(f);
    return f;
  },
  removeFlock(f) {
    const i = flocks.indexOf(f);
    if (i >= 0) flocks.splice(i, 1);
  },
  birdCount() {
    let n = 0;
    for (const f of flocks) for (const b of f.birds) if (!b.dead) n++;
    return n;
  },
  /** scatterNear(x, z, radius, strength) → number of flocks scattered */
  scatterNear(x, z, r, strength) {
    let n = 0;
    for (const f of flocks) {
      if (f.state !== 'ground') continue;
      const dx = f.x - x;
      const dz = f.z - z;
      if (dx * dx + dz * dz <= (r + f.r) * (r + f.r) && f.scatter(x, z, strength)) n++;
    }
    return n;
  },
  /** shootRay(origin, dir, range) → birds killed by a hitscan shot along the ray */
  shootRay(o, d, range) {
    let killed = 0;
    for (const f of flocks) {
      for (const b of f.birds) {
        if (b.dead) continue;
        const ox = b.x - o.x;
        const oy = b.y + 0.05 - o.y;
        const oz = b.z - o.z;
        const t = ox * d.x + oy * d.y + oz * d.z;
        if (t < 0 || t > range) continue;
        const qx = ox - d.x * t;
        const qy = oy - d.y * t;
        const qz = oz - d.z * t;
        if (qx * qx + qy * qy + qz * qz > 0.3 * 0.3 * f.def.scale) continue;
        b.dead = true;
        b.fly = 0;
        b.vx = d.x * 3;
        b.vy = 1;
        b.vz = d.z * 3;
        killed++;
        if (G.particles) {
          _p.set(b.x, b.y, b.z);
          G.particles.emit('feather', _p, { count: 8 });
        }
      }
      if (killed && f.state === 'ground') f.scatter(o.x, o.z, 1);
    }
    return killed;
  },

  // ---- water life -------------------------------------------------------------------------------------
  /** setKoi(pond | null, n) — koi swimming in a pond {x, z, radius, level} */
  setKoi(pond, n) {
    koi.length = 0;
    if (!pond) return;
    const tints = [0xffffff, 0xffffff, 0xffd060, 0xffa060, 0xffffff, 0xff8a70];
    const r = Math.max(1.5, (pond.radius || 6) * 0.7);
    for (let i = 0; i < n; i++) {
      koi.push({ cx: pond.x, cz: pond.z, r: r * (0.35 + Math.random() * 0.6), a: Math.random() * 6.28, speed: (0.15 + Math.random() * 0.2) * (Math.random() < 0.5 ? -1 : 1), y: (pond.level || 0) - 0.07 - Math.random() * 0.1, x: pond.x, z: pond.z, yaw: 0, tint: tints[i % tints.length], phase: Math.random() * 6.28, feed: 0, wob: Math.random() * 6 });
    }
  },
  /** koiFeed(x, z) — koi gather at a point for a while */
  koiFeed(x, z) {
    for (const k of koi) {
      k.feed = 8 + Math.random() * 4;
      k.fx = x + (Math.random() - 0.5) * 1.2;
      k.fz = z + (Math.random() - 0.5) * 1.2;
    }
    return koi.length;
  },
  /** jumpFish(x, waterY, z) — a fish leaps out of the water with splashes */
  jumpFish(x, y, z) {
    if (jumps.length >= 6) return;
    jumps.push({ x, y, z, yaw: Math.random() * 6.28, t: 0, dur: 0.7 + Math.random() * 0.3, h: 0.5 + Math.random() * 0.6, dist: 0.8 + Math.random() * 0.8, splash2: false });
    if (G.particles) {
      _p.set(x, y, z);
      G.particles.emit('splash', _p, { count: 6, scale: 0.4 });
    }
  },
  /** addPod(x, z, n, yaw) → pod (dolphins swimming along, leaping) */
  addPod(x, z, n, yaw) {
    const pod = { x, z, yaw: yaw || 0, speed: 5 + Math.random() * 2, members: [], t: 0 };
    for (let i = 0; i < n; i++) pod.members.push({ ox: (Math.random() - 0.5) * 8, oz: (Math.random() - 0.5) * 10, phase: Math.random() * 6.28, jumpT: 0.5 + Math.random() * 4, jump: 0, x: 0, y: 0, z: 0, pitch: 0 });
    pods.push(pod);
    return pod;
  },
  removePod(p) {
    const i = pods.indexOf(p);
    if (i >= 0) pods.splice(i, 1);
  },
  /** drawShark(x, y, z, yaw, pitch, swimAmp, swimFreq) — queue a shark body this frame */
  drawShark(x, y, z, yaw, pitch, amp, freq, phase) {
    if (sharkSlots.length < 3) sharkSlots.push(x, y, z, yaw, pitch, amp, freq, phase);
  },

  // ---- insects ----------------------------------------------------------------------------------------
  /** setButterflies(n, center) — n butterflies flutter around center (re-seeded when far) */
  setButterflies(n, cx, cy, cz) {
    const want = Math.max(0, Math.min(28, n | 0));
    while (flies.length > want) flies.pop();
    const cols = [0xfff2a0, 0xffffff, 0xf8a040, 0x9ad0ff, 0xffd8f0, 0xf0f060];
    while (flies.length < want) {
      const a = Math.random() * 6.28;
      const d = 6 + Math.random() * 18;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      flies.push({ x, y: cy + 1, z, cx: x, cz: z, h: 0.4 + Math.random() * 1.4, phase: Math.random() * 6.28, color: cols[(Math.random() * cols.length) | 0], t: Math.random() * 10, yaw: 0, vx: 0, vz: 0 });
    }
    this._bfCenter = { x: cx, y: cy, z: cz };
  },
  /** setFireflies(n, center) */
  setFireflies(n, cx, cy, cz) {
    fireflyCount = Math.max(0, Math.min(FIREFLIES, n | 0));
    fireflyCenter.x = cx;
    fireflyCenter.y = cy;
    fireflyCenter.z = cz;
    for (let i = 0; i < fireflyCount; i++) {
      if (fireflyData[i * 4 + 3] !== 0 && Math.abs(fireflyData[i * 4] - cx) < 40 && Math.abs(fireflyData[i * 4 + 2] - cz) < 40) continue;
      const a = Math.random() * 6.28;
      const d = 2 + Math.random() * 18;
      fireflyData[i * 4] = cx + Math.cos(a) * d;
      fireflyData[i * 4 + 2] = cz + Math.sin(a) * d;
      fireflyData[i * 4 + 1] = 0.4 + Math.random() * 2.2;
      fireflyData[i * 4 + 3] = Math.random() * 100 + 1;
      fireflyBase[i] = surfaceY(fireflyData[i * 4], fireflyData[i * 4 + 2], cy + 5);
    }
    if (fireflyPoints) fireflyPoints.visible = fireflyCount > 0;
  },

  /** hearts(pos, n) — little pink hearts float up (petting) */
  hearts(pos, n) {
    if (!this.group) return;
    const k = n || 3;
    for (let i = 0; i < k; i++) {
      let h = hearts.find((x) => !x.sprite.visible);
      if (!h) {
        if (hearts.length >= 12) return;
        const mat = new THREE.SpriteMaterial({ map: heartTexture(), color: new THREE.Color(2.2, 0.35, 0.7), transparent: true, depthWrite: false, fog: true });
        const sp = new THREE.Sprite(mat);
        sp.visible = false;
        this.group.add(sp);
        h = { sprite: sp, t: 0, vx: 0, vz: 0 };
        hearts.push(h);
      }
      h.t = -i * 0.18;
      h.sprite.position.set(pos.x + (Math.random() - 0.5) * 0.3, pos.y, pos.z + (Math.random() - 0.5) * 0.3);
      h.vx = (Math.random() - 0.5) * 0.3;
      h.vz = (Math.random() - 0.5) * 0.3;
      h.sprite.visible = true;
      h.sprite.scale.setScalar(0.01);
    }
  },

  // ---- per frame ----------------------------------------------------------------------------------------
  update(dt, px, py, pz) {
    if (!this.ready) return;
    const t = (uCritT.value += dt);
    // birds
    birdPool.begin();
    for (let i = flocks.length - 1; i >= 0; i--) {
      const f = flocks[i];
      f.update(dt, px, pz);
      if (!f.alive) {
        flocks.splice(i, 1);
        continue;
      }
      f.render(birdPool, t);
    }
    birdPool.end();
    // koi
    koiPool.begin();
    for (const k of koi) {
      if (k.feed > 0) {
        k.feed -= dt;
        const dx = k.fx - k.x;
        const dz = k.fz - k.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.15) {
          k.x += (dx / d) * 1.3 * dt;
          k.z += (dz / d) * 1.3 * dt;
          k.yaw = Math.atan2(dx, dz);
        }
        if (k.feed <= 0) k.a = Math.atan2(k.z - k.cz, k.x - k.cx);
      } else {
        k.a += (k.speed / k.r) * dt;
        const tx = k.cx + Math.cos(k.a) * k.r + Math.sin(t * 0.3 + k.wob) * 0.4;
        const tz = k.cz + Math.sin(k.a) * k.r + Math.cos(t * 0.27 + k.wob) * 0.4;
        const dx = tx - k.x;
        const dz = tz - k.z;
        k.x += dx * Math.min(1, dt * 1.5);
        k.z += dz * Math.min(1, dt * 1.5);
        if (dx * dx + dz * dz > 1e-5) k.yaw = Math.atan2(dx, dz);
      }
      koiPool.push(k.x, k.y, k.z, k.yaw, 0, 0, 1.35, 1, k.phase, 0.05, k.feed > 0 ? 9 : 5, 0, k.tint);
    }
    koiPool.end();
    // jumping fish
    fishPool.begin();
    for (let i = jumps.length - 1; i >= 0; i--) {
      const j = jumps[i];
      j.t += dt;
      const u = j.t / j.dur;
      if (u >= 1) {
        jumps.splice(i, 1);
        continue;
      }
      const x = j.x + Math.sin(j.yaw) * j.dist * u;
      const z = j.z + Math.cos(j.yaw) * j.dist * u;
      const y = j.y - 0.15 + Math.sin(u * Math.PI) * j.h;
      if (u > 0.85 && !j.splash2 && G.particles) {
        j.splash2 = true;
        _p.set(x, j.y, z);
        G.particles.emit('splash', _p, { count: 5, scale: 0.35 });
      }
      fishPool.push(x, y, z, j.yaw, -Math.cos(u * Math.PI) * 1.1, 0, 0.8, 1, 0, 0.06, 14, 0, 0xffffff);
    }
    fishPool.end();
    // dolphins
    dolphinPool.begin();
    for (const pod of pods) {
      pod.t += dt;
      pod.x += Math.sin(pod.yaw) * pod.speed * dt;
      pod.z += Math.cos(pod.yaw) * pod.speed * dt;
      const fx = Math.sin(pod.yaw);
      const fz = Math.cos(pod.yaw);
      for (const m of pod.members) {
        m.jumpT -= dt;
        let y = -0.32 + Math.sin(pod.t * 1.3 + m.phase) * 0.42;
        let pitch = -Math.cos(pod.t * 1.3 + m.phase) * 0.25;
        if (m.jumpT <= 0 && m.jump <= 0) m.jump = 1.3;
        if (m.jump > 0) {
          m.jump -= dt;
          const u = 1 - m.jump / 1.3;
          y = -0.8 + Math.sin(u * Math.PI) * 2.2;
          pitch = -Math.cos(u * Math.PI) * 0.9;
          if (m.jump <= 0) {
            m.jumpT = 2.5 + Math.random() * 4.5;
            if (G.particles) {
              _p.set(m.x, 0, m.z);
              G.particles.emit('splash', _p, { count: 8, scale: 0.6 });
            }
          }
        }
        m.x = pod.x + fz * m.ox + fx * m.oz;
        m.z = pod.z - fx * m.ox + fz * m.oz;
        m.y = y;
        dolphinPool.push(m.x, y, m.z, pod.yaw, pitch, 0, 1, 1, m.phase, 0.12, 4.5, 0, 0xffffff);
      }
    }
    dolphinPool.end();
    // sharks queued by animals.js
    sharkPool.begin();
    for (let i = 0; i < sharkSlots.length; i += 8) sharkPool.push(sharkSlots[i], sharkSlots[i + 1], sharkSlots[i + 2], sharkSlots[i + 3], sharkSlots[i + 4], 0, 1, 1, sharkSlots[i + 7], sharkSlots[i + 5], sharkSlots[i + 6], 0, 0xffffff);
    sharkPool.end();
    sharkSlots.length = 0;
    // butterflies
    flyPool.begin();
    const bc = this._bfCenter;
    for (const f of flies) {
      f.t += dt;
      // erratic fluttering around its anchor
      const ax = f.cx + Math.sin(f.t * 0.9 + f.phase) * 1.6 + Math.sin(f.t * 2.3) * 0.4;
      const az = f.cz + Math.cos(f.t * 0.7 + f.phase * 1.3) * 1.6 + Math.cos(f.t * 2.9) * 0.4;
      f.vx += ((ax - f.x) * 1.5 - f.vx) * dt * 2;
      f.vz += ((az - f.z) * 1.5 - f.vz) * dt * 2;
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      if (!(f.gy > -1e4) || ((f.k = (f.k | 0) + 1) & 7) === 0) f.gy = surfaceY(f.x, f.z, py + 5);
      f.y = f.gy + f.h + Math.sin(f.t * 3.1 + f.phase) * 0.25;
      if (Math.abs(f.vx) + Math.abs(f.vz) > 0.05) f.yaw = Math.atan2(f.vx, f.vz);
      if (bc && (Math.abs(f.cx - px) > 34 || Math.abs(f.cz - pz) > 34)) {
        const a = Math.random() * 6.28;
        f.cx = px + Math.cos(a) * (8 + Math.random() * 16);
        f.cz = pz + Math.sin(a) * (8 + Math.random() * 16);
        f.x = f.cx;
        f.z = f.cz;
      }
      flyPool.push(f.x, f.y, f.z, f.yaw, 0, 0, 1.2, 1, f.phase, 1.1, 16, 0, f.color);
    }
    flyPool.end();
    // fireflies: drift + blink
    if (fireflyPoints && fireflyCount > 0) {
      const pa = fireflyPoints.geometry.attributes.position;
      const ca = fireflyPoints.geometry.attributes.color;
      const P = pa.array;
      const Cc = ca.array;
      for (let i = 0; i < FIREFLIES; i++) {
        if (i >= fireflyCount) {
          Cc[i * 3] = Cc[i * 3 + 1] = Cc[i * 3 + 2] = 0;
          continue;
        }
        const s = fireflyData[i * 4 + 3];
        const x = fireflyData[i * 4] + Math.sin(t * 0.3 + s) * 1.2;
        const z = fireflyData[i * 4 + 2] + Math.cos(t * 0.27 + s * 1.7) * 1.2;
        const y = fireflyBase[i] + fireflyData[i * 4 + 1] + Math.sin(t * 0.8 + s) * 0.3;
        P[i * 3] = x;
        P[i * 3 + 1] = y;
        P[i * 3 + 2] = z;
        const blink = Math.max(0, Math.sin(t * (1.3 + (s % 1)) + s * 7));
        const v = blink * blink;
        Cc[i * 3] = v;
        Cc[i * 3 + 1] = v;
        Cc[i * 3 + 2] = v;
      }
      pa.needsUpdate = true;
      ca.needsUpdate = true;
    }
    // hearts
    for (const h of hearts) {
      if (!h.sprite.visible) continue;
      h.t += dt;
      if (h.t < 0) continue;
      const u = h.t / 1.3;
      if (u >= 1) {
        h.sprite.visible = false;
        continue;
      }
      h.sprite.position.x += h.vx * dt;
      h.sprite.position.z += h.vz * dt;
      h.sprite.position.y += dt * 0.7;
      const s = 0.18 * Math.min(1, u * 5) * (1 - u * 0.3);
      h.sprite.scale.set(s, s, s);
      h.sprite.material.opacity = 1 - Math.max(0, u - 0.6) / 0.4;
    }
  },

  clear() {
    flocks.length = 0;
    koi.length = 0;
    jumps.length = 0;
    pods.length = 0;
    flies.length = 0;
    fireflyCount = 0;
    if (fireflyPoints) fireflyPoints.visible = false;
    for (const h of hearts) h.sprite.visible = false;
    if (this.ready) for (const p of [birdPool, koiPool, fishPool, dolphinPool, sharkPool, flyPool]) {
      p.begin();
      p.end();
    }
  },

  stats() {
    return { flocks: flocks.length, birds: this.birdCount(), koi: koi.length, jumps: jumps.length, pods: pods.length, dolphins: pods.reduce((a, p) => a + p.members.length, 0), butterflies: flies.length, fireflies: fireflyCount };
  },
};

export default Critters;
