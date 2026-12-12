// MUGEN CITY — fx module helper: lit instanced debris chunks (one draw call).
//
// Small cosmetic rigid bits (concrete chunks, metal scraps, glass shards, splinters, shell
// casings) simulated on the CPU without Rapier: gravity, air drag, spin, bounces with friction
// on G.world.groundAt / heightAt, sinking in water (+ a ripple), rest, shrink-out at the end of
// life. Swap-remove compaction keeps the instanced range dense; nothing allocates per frame.

import * as THREE from 'three';
import { G } from '../core/game.js';

const STRIDE = 20;
// slot layout: 0-2 pos, 3-5 vel, 6-9 quat, 10-12 angular velocity, 13-15 half extents,
// 16 age, 17 life, 18 bounce, 19 floor y (NaN = query)
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _dq = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _c = new THREE.Color();

function groundY(x, z) {
  const w = G.world;
  let y = -1e4;
  try {
    if (w) {
      if (typeof w.groundAt === 'function') y = w.groundAt(x, z);
      else if (typeof w.heightAt === 'function') y = w.heightAt(x, z);
    }
  } catch (_) {
    y = -1e4;
  }
  return Number.isFinite(y) ? y : -1e4;
}

function waterY(x, z) {
  try {
    const wa = G.water;
    if (wa && typeof wa.levelAt === 'function') {
      const v = wa.levelAt(x, z);
      if (Number.isFinite(v)) return v;
      return -Infinity;
    }
    const w = G.world;
    if (w && typeof w.waterLevelAt === 'function') {
      const v = w.waterLevelAt(x, z);
      return Number.isFinite(v) ? v : -Infinity;
    }
  } catch (_) {
    /* ignore */
  }
  return -Infinity;
}

function makeChunkGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const pos = g.attributes.position;
  // deterministic jitter, shared by every chunk (scale per instance gives the variety)
  let s = 12345;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const seen = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = pos.getX(i).toFixed(3) + ',' + pos.getY(i).toFixed(3) + ',' + pos.getZ(i).toFixed(3);
    let k = seen.get(key);
    if (k === undefined) {
      k = 0.72 + rnd() * 0.5;
      seen.set(key, k);
    }
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, pos.getZ(i) * k);
  }
  // PolyhedronGeometry is already non-indexed (toNonIndexed() would only warn)
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  ng.computeVertexNormals();
  return ng;
}

export class DebrisPool {
  /** @param {number} cap */
  constructor(cap) {
    this.cap = Math.max(8, cap | 0);
    this.n = 0;
    this.data = new Float32Array(this.cap * STRIDE);
    this.geometry = makeChunkGeometry();
    this.pbr = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 2), 2);
    this.pbr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('iPbr', this.pbr);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 iPbr;\nvarying vec2 vPbr;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = iPbr;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPbr.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPbr.y;');
    };
    mat.customProgramCacheKey = () => 'fx_debris_v1';
    this.material = mat;
    const mesh = new THREE.InstancedMesh(this.geometry, mat, this.cap);
    mesh.name = 'fx.debris';
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.visible = false;
    this.mesh = mesh;
    this.spawned = 0;
  }

  /**
   * spawn(x, y, z, vx, vy, vz, sx, sy, sz, color(THREE.Color), rough, metal, bounce, spin, life)
   * Oldest chunk is recycled when the pool is full.
   */
  spawn(x, y, z, vx, vy, vz, sx, sy, sz, color, rough, metal, bounce, spin, life) {
    let i = this.n;
    if (i >= this.cap) {
      // recycle the oldest (highest age / life)
      let best = 0;
      let bestK = -1;
      for (let j = 0; j < this.n; j++) {
        const b = j * STRIDE;
        const k = this.data[b + 16] / this.data[b + 17];
        if (k > bestK) {
          bestK = k;
          best = j;
        }
      }
      i = best;
    } else this.n++;
    const d = this.data;
    const b = i * STRIDE;
    d[b] = x;
    d[b + 1] = y;
    d[b + 2] = z;
    d[b + 3] = vx;
    d[b + 4] = vy;
    d[b + 5] = vz;
    _q.setFromAxisAngle(_axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), Math.random() * 6.283);
    d[b + 6] = _q.x;
    d[b + 7] = _q.y;
    d[b + 8] = _q.z;
    d[b + 9] = _q.w;
    d[b + 10] = (Math.random() - 0.5) * 2 * spin;
    d[b + 11] = (Math.random() - 0.5) * 2 * spin;
    d[b + 12] = (Math.random() - 0.5) * 2 * spin;
    d[b + 13] = sx * 0.5;
    d[b + 14] = sy * 0.5;
    d[b + 15] = sz * 0.5;
    d[b + 16] = 0;
    d[b + 17] = life;
    d[b + 18] = bounce;
    d[b + 19] = groundY(x, z);
    this.mesh.instanceColor.setXYZ(i, color.r, color.g, color.b);
    this.pbr.setXY(i, rough, metal);
    this.spawned++;
  }

  _remove(i) {
    const last = this.n - 1;
    if (i !== last) {
      const d = this.data;
      d.copyWithin(i * STRIDE, last * STRIDE, last * STRIDE + STRIDE);
      const ic = this.mesh.instanceColor;
      ic.setXYZ(i, ic.getX(last), ic.getY(last), ic.getZ(last));
      this.pbr.setXY(i, this.pbr.getX(last), this.pbr.getY(last));
    }
    this.n = last;
  }

  update(dt) {
    const mesh = this.mesh;
    if (this.n === 0) {
      if (mesh.visible) {
        mesh.visible = false;
        mesh.count = 0;
      }
      return;
    }
    const d = this.data;
    const g = 9.8 * ((G.physics && G.physics.gravityScale) || 1);
    for (let i = this.n - 1; i >= 0; i--) {
      const b = i * STRIDE;
      const age = (d[b + 16] += dt);
      if (age >= d[b + 17]) {
        this._remove(i);
        continue;
      }
      let vx = d[b + 3];
      let vy = d[b + 4];
      let vz = d[b + 5];
      const resting = vx === 0 && vy === 0 && vz === 0;
      if (!resting && dt > 0) {
        vy -= g * dt;
        const drag = 1 - Math.min(0.5, 0.25 * dt);
        vx *= drag;
        vz *= drag;
        let x = d[b] + vx * dt;
        let y = d[b + 1] + vy * dt;
        let z = d[b + 2] + vz * dt;
        // ground query when moved horizontally (cheap analytic heights)
        const fy = (d[b + 19] = groundY(x, z));
        const wy = waterY(x, z);
        const r = Math.min(d[b + 13], d[b + 14], d[b + 15]);
        if (wy > fy && y < wy) {
          // into the water: one ripple, then sink and vanish
          if (d[b + 18] > 0 && G.particles && G.particles.emit) {
            _p.set(x, wy + 0.02, z);
            G.particles.emit('ripple', _p, { count: 1, scale: 0.5 });
          }
          d[b + 18] = 0;
          vx *= 0.2;
          vz *= 0.2;
          vy = Math.max(vy * 0.2, -0.6);
          if (d[b + 17] - age > 0.6) d[b + 17] = age + 0.6;
        } else if (y - r < fy) {
          y = fy + r;
          const bounce = d[b + 18];
          if (vy < -1.2 && bounce > 0) {
            vy = -vy * bounce * (0.7 + Math.random() * 0.5);
            vx *= 0.65;
            vz *= 0.65;
            d[b + 10] *= 0.7;
            d[b + 11] *= 0.7;
            d[b + 12] *= 0.7;
          } else {
            vy = 0;
            vx *= Math.max(0, 1 - 6 * dt);
            vz *= Math.max(0, 1 - 6 * dt);
            d[b + 10] *= Math.max(0, 1 - 8 * dt);
            d[b + 11] *= Math.max(0, 1 - 8 * dt);
            d[b + 12] *= Math.max(0, 1 - 8 * dt);
            if (vx * vx + vz * vz < 0.01) {
              vx = vy = vz = 0;
              d[b + 10] = d[b + 11] = d[b + 12] = 0;
            }
          }
        }
        d[b] = x;
        d[b + 1] = y;
        d[b + 2] = z;
        d[b + 3] = vx;
        d[b + 4] = vy;
        d[b + 5] = vz;
        // spin
        const ax = d[b + 10];
        const ay = d[b + 11];
        const az = d[b + 12];
        const w = Math.sqrt(ax * ax + ay * ay + az * az);
        if (w > 1e-4) {
          _q.set(d[b + 6], d[b + 7], d[b + 8], d[b + 9]);
          _dq.setFromAxisAngle(_axis.set(ax / w, ay / w, az / w), w * dt);
          _q.premultiply(_dq);
          d[b + 6] = _q.x;
          d[b + 7] = _q.y;
          d[b + 8] = _q.z;
          d[b + 9] = _q.w;
        }
      }
      // shrink out over the last 0.6 s
      const left = d[b + 17] - age;
      const k = left < 0.6 ? Math.max(0.001, left / 0.6) : 1;
      _p.set(d[b], d[b + 1], d[b + 2]);
      _q.set(d[b + 6], d[b + 7], d[b + 8], d[b + 9]);
      _s.set(d[b + 13] * k, d[b + 14] * k, d[b + 15] * k);
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m);
    }
    mesh.count = this.n;
    mesh.visible = this.n > 0;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, this.n * 16);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.clearUpdateRanges();
    mesh.instanceColor.addUpdateRange(0, this.n * 3);
    mesh.instanceColor.needsUpdate = true;
    this.pbr.clearUpdateRanges();
    this.pbr.addUpdateRange(0, this.n * 2);
    this.pbr.needsUpdate = true;
  }

  clear() {
    this.n = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  dispose() {
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}

export { _c as debrisTmpColor };
