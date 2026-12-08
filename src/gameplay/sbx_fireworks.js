// MUGEN CITY — fireworks (module `sandbox`). One pooled additive THREE.Points cloud (≤ 2600 sparks,
// one draw call, HDR colours so they bloom) + rising shells with spark trails. Burst styles: peony
// (牡丹), chrysanthemum (菊, trailing), ring (輪), willow (柳, gold, slow fall), heart (ハート, faces
// the camera), double (二重), strobe (点滅). No per-frame allocations; capacity overflow just drops
// sparks.
//
//   fireworks.launch(pos, {dir, speed, fuse, style, color, color2}) → bool
//   fireworks.burst(pos, style, color, color2)
//   fireworks.update(dt), fireworks.clear(), fireworks.stats() → {shells, sparks}

import * as THREE from 'three';
import { G } from '../core/game.js';

const MAX = 2600;
const MAX_SHELLS = 24;
export const FW_COLORS = [0xff3d71, 0x2de2e6, 0xffd23f, 0xb48cff, 0x7dff9a, 0xff8a3d, 0xffffff, 0xff5ab4];
export const FW_STYLES = ['peony', 'chrys', 'ring', 'willow', 'heart', 'double', 'strobe'];

const VERT = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale / max(0.5, -mv.z), 1.5, 64.0);
  vColor = aColor;
  vAlpha = aAlpha;
}`;
const FRAG = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  float core = smoothstep(0.22, 0.0, d);
  gl_FragColor = vec4((vColor * a + vec3(core) * 1.5) * vAlpha, 1.0);
}`;

const P = {
  pos: new Float32Array(MAX * 3),
  col: new Float32Array(MAX * 3),
  size: new Float32Array(MAX),
  alpha: new Float32Array(MAX),
  vel: new Float32Array(MAX * 3),
  base: new Float32Array(MAX * 3),
  life: new Float32Array(MAX),
  max: new Float32Array(MAX),
  drag: new Float32Array(MAX),
  grav: new Float32Array(MAX),
  flags: new Uint8Array(MAX), // 1 strobe, 2 trail-emitter (chrys)
  n: 0,
};
const shells = [];
for (let i = 0; i < MAX_SHELLS; i++) shells.push({ on: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), t: 0, fuse: 2, style: 'peony', c1: 0xffffff, c2: 0xffffff, acc: 0 });

let points = null;
let geo = null;
let mat = null;
// motion streaks: one additive line per spark (head = spark colour, tail = black)
let lines = null;
let lgeo = null;
const LP = new Float32Array(MAX * 6);
const LC = new Float32Array(MAX * 6);
const _c = new THREE.Color();
const _c2 = new THREE.Color();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const flashEvt = { pos: null, radius: 0, intensity: 0, kind: 'flash', source: null };

function ensure() {
  if (points) {
    if (!points.parent && G.scene) {
      G.scene.add(points);
      G.scene.add(lines);
    }
    return true;
  }
  if (!G.scene) return false;
  geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P.pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(P.col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(P.size, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(P.alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setDrawRange(0, 0);
  mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uScale: { value: 600 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 20;
  points.layers.set(1);
  points.layers.enable(0);
  G.scene.add(points);
  lgeo = new THREE.BufferGeometry();
  lgeo.setAttribute('position', new THREE.BufferAttribute(LP, 3).setUsage(THREE.DynamicDrawUsage));
  lgeo.setAttribute('color', new THREE.BufferAttribute(LC, 3).setUsage(THREE.DynamicDrawUsage));
  lgeo.setDrawRange(0, 0);
  lines = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  lines.frustumCulled = false;
  lines.renderOrder = 20;
  G.scene.add(lines);
  return true;
}

function spark(x, y, z, vx, vy, vz, color, life, size, drag, grav, flags, hdr) {
  if (P.n >= MAX) return -1;
  const i = P.n++;
  const k = i * 3;
  P.pos[k] = x;
  P.pos[k + 1] = y;
  P.pos[k + 2] = z;
  P.vel[k] = vx;
  P.vel[k + 1] = vy;
  P.vel[k + 2] = vz;
  _c.setHex(color);
  const h = hdr || 3.2;
  P.base[k] = _c.r * h;
  P.base[k + 1] = _c.g * h;
  P.base[k + 2] = _c.b * h;
  P.col[k] = P.base[k];
  P.col[k + 1] = P.base[k + 1];
  P.col[k + 2] = P.base[k + 2];
  P.life[i] = life;
  P.max[i] = life;
  P.size[i] = size;
  P.alpha[i] = 1;
  P.drag[i] = drag;
  P.grav[i] = grav;
  P.flags[i] = flags || 0;
  return i;
}

function kill(i) {
  const j = --P.n;
  if (i === j) return;
  const a = i * 3;
  const b = j * 3;
  for (let q = 0; q < 3; q++) {
    P.pos[a + q] = P.pos[b + q];
    P.vel[a + q] = P.vel[b + q];
    P.col[a + q] = P.col[b + q];
    P.base[a + q] = P.base[b + q];
  }
  P.life[i] = P.life[j];
  P.max[i] = P.max[j];
  P.size[i] = P.size[j];
  P.alpha[i] = P.alpha[j];
  P.drag[i] = P.drag[j];
  P.grav[i] = P.grav[j];
  P.flags[i] = P.flags[j];
}

export const fireworks = {
  /** launch(pos, {dir, speed, fuse, style, color, color2}) → false when every shell slot is busy */
  launch(pos, opts) {
    if (!ensure() || !pos) return false;
    const o = opts || {};
    let s = null;
    for (const sh of shells) if (!sh.on) {
      s = sh;
      break;
    }
    if (!s) return false;
    s.on = true;
    s.pos.set(pos.x, pos.y, pos.z);
    const sp = o.speed > 0 ? o.speed : 34 + Math.random() * 8;
    if (o.dir) s.vel.set(o.dir.x, o.dir.y, o.dir.z).normalize().multiplyScalar(sp);
    else s.vel.set((Math.random() - 0.5) * 4, sp, (Math.random() - 0.5) * 4);
    s.t = 0;
    s.fuse = o.fuse > 0 ? o.fuse : 1.5 + Math.random() * 0.5;
    s.style = FW_STYLES.indexOf(o.style) >= 0 ? o.style : FW_STYLES[(Math.random() * FW_STYLES.length) | 0];
    s.c1 = Number.isFinite(o.color) ? o.color : FW_COLORS[(Math.random() * FW_COLORS.length) | 0];
    s.c2 = Number.isFinite(o.color2) ? o.color2 : FW_COLORS[(Math.random() * FW_COLORS.length) | 0];
    s.acc = 0;
    if (G.audio) G.audio.play('whoosh', { pos: s.pos, volume: 0.55, pitch: 1.9 });
    return true;
  },

  /** burst(pos, style, color, color2) — explodes a shell at pos */
  burst(pos, style, c1, c2) {
    if (!ensure()) return;
    const st = style || 'peony';
    const x = pos.x;
    const y = pos.y;
    const z = pos.z;
    const col1 = Number.isFinite(c1) ? c1 : 0xff3d71;
    const col2 = Number.isFinite(c2) ? c2 : col1;
    const big = 0.9 + Math.random() * 0.3;
    if (st === 'ring') {
      // random tilted plane
      _a.set(Math.random() - 0.5, Math.random() * 0.4, Math.random() - 0.5).normalize();
      _b.set(0, 1, 0).cross(_a).normalize();
      if (_b.lengthSq() < 0.1) _b.set(1, 0, 0);
      _v.crossVectors(_a, _b).normalize();
      const n = 72;
      for (let i = 0; i < n; i++) {
        const t = (i / n) * Math.PI * 2;
        const vx = (Math.cos(t) * _b.x + Math.sin(t) * _v.x) * 15 * big;
        const vy = (Math.cos(t) * _b.y + Math.sin(t) * _v.y) * 15 * big;
        const vz = (Math.cos(t) * _b.z + Math.sin(t) * _v.z) * 15 * big;
        spark(x, y, z, vx, vy, vz, i % 2 ? col1 : col2, 1.8 + Math.random() * 0.4, 0.55, 1.4, 2.5, 0);
      }
      for (let i = 0; i < 30; i++) this._sphereSpark(x, y, z, 5 * big, 0xffffff, 1.0, 0.4, 2.2, 3, 0);
    } else if (st === 'heart') {
      // vertical heart facing the camera
      const cam = G.camera;
      if (cam) cam.getWorldDirection(_a);
      else _a.set(0, 0, -1);
      _a.y = 0;
      _a.normalize();
      _b.set(-_a.z, 0, _a.x);
      const n = 80;
      for (let i = 0; i < n; i++) {
        const t = (i / n) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        const k = 0.95 * big;
        spark(x, y, z, _b.x * hx * k, hy * k, _b.z * hx * k, col1, 2.0 + Math.random() * 0.3, 0.6, 1.6, 1.2, 0);
      }
    } else if (st === 'willow') {
      for (let i = 0; i < 110; i++) this._sphereSpark(x, y, z, (10 + Math.random() * 4) * big, 0xffc65a, 3.2 + Math.random() * 1.2, 0.5, 1.7, 5.5, 2, 2.4);
    } else if (st === 'double') {
      for (let i = 0; i < 80; i++) this._sphereSpark(x, y, z, 15 * big, col1, 1.9 + Math.random() * 0.4, 0.55, 1.3, 2.5, 0);
      for (let i = 0; i < 60; i++) this._sphereSpark(x, y, z, 8 * big, col2, 1.7 + Math.random() * 0.4, 0.5, 1.3, 2.5, 0);
    } else if (st === 'strobe') {
      for (let i = 0; i < 90; i++) this._sphereSpark(x, y, z, (11 + Math.random() * 3) * big, 0xf4f8ff, 2.4 + Math.random() * 0.6, 0.6, 1.5, 2.5, 1, 4);
    } else if (st === 'chrys') {
      for (let i = 0; i < 70; i++) this._sphereSpark(x, y, z, 14 * big, col1, 2.1 + Math.random() * 0.4, 0.55, 1.2, 2.8, 2);
    } else {
      for (let i = 0; i < 120; i++) this._sphereSpark(x, y, z, (13 + Math.random() * 2) * big, i % 3 === 0 ? col2 : col1, 1.8 + Math.random() * 0.5, 0.6, 1.3, 2.5, 0);
    }
    if (G.audio) G.audio.play('explosion', { pos, volume: 0.42, pitch: 1.5 + Math.random() * 0.3 });
    if (G.fx && G.fx.lightFlash) G.fx.lightFlash(pos, col1, 1400, 0.45, { distance: 150 });
    flashEvt.pos = pos;
    flashEvt.radius = 120;
    flashEvt.intensity = 0.2;
    flashEvt.kind = 'flash';
    G.events.emit('stimulus', flashEvt);
  },

  _sphereSpark(x, y, z, speed, color, life, size, drag, grav, flags, hdr) {
    // uniform direction on the sphere
    const u = Math.random() * 2 - 1;
    const t = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    const s = speed * (0.85 + Math.random() * 0.15);
    spark(x, y, z, r * Math.cos(t) * s, u * s, r * Math.sin(t) * s, color, life, size, drag, grav, flags, hdr);
  },

  update(dt) {
    if (!points) return;
    if (!(dt > 0)) return;
    const g = G.physics && Number.isFinite(G.physics.gravityScale) ? G.physics.gravityScale : 1;
    // shells
    for (const s of shells) {
      if (!s.on) continue;
      s.t += dt;
      s.vel.y -= 9.8 * g * dt;
      s.vel.multiplyScalar(1 - 0.25 * dt);
      s.pos.addScaledVector(s.vel, dt);
      s.acc += dt;
      while (s.acc > 0.009) {
        s.acc -= 0.009;
        spark(s.pos.x, s.pos.y, s.pos.z, s.vel.x * 0.3 + (Math.random() - 0.5) * 1.2, s.vel.y * 0.3, s.vel.z * 0.3 + (Math.random() - 0.5) * 1.2, 0xffb54a, 0.4 + Math.random() * 0.3, 0.3, 3, 4, 0, 2.6);
      }
      if (s.t >= s.fuse || s.vel.y < -2) {
        s.on = false;
        this.burst(s.pos, s.style, s.c1, s.c2);
      }
    }
    // sparks
    const now = G.time.now;
    for (let i = P.n - 1; i >= 0; i--) {
      P.life[i] -= dt;
      if (P.life[i] <= 0) {
        kill(i);
        continue;
      }
      const k = i * 3;
      const dr = Math.max(0, 1 - P.drag[i] * dt);
      P.vel[k] *= dr;
      P.vel[k + 1] = P.vel[k + 1] * dr - P.grav[i] * g * dt;
      P.vel[k + 2] *= dr;
      P.pos[k] += P.vel[k] * dt;
      P.pos[k + 1] += P.vel[k + 1] * dt;
      P.pos[k + 2] += P.vel[k + 2] * dt;
      const f = P.life[i] / P.max[i];
      let a = f < 0.35 ? f / 0.35 : 1;
      if (P.flags[i] === 1) a *= Math.sin(now * 40 + i * 1.7) > 0.2 ? 1 : 0.05;
      P.alpha[i] = a;
      // colour cools towards orange as it dies
      const warm = 1 - f;
      P.col[k] = P.base[k];
      P.col[k + 1] = P.base[k + 1] * (1 - warm * 0.3);
      P.col[k + 2] = P.base[k + 2] * (1 - warm * 0.6);
      if (P.flags[i] === 2 && Math.random() < dt * 14) spark(P.pos[k], P.pos[k + 1], P.pos[k + 2], 0, -0.5, 0, 0xffa040, 0.4, 0.28, 2, 2, 0, 2);
    }
    // streaks (after the loop: kill() reorders the slots)
    for (let i = 0; i < P.n; i++) {
      const k = i * 3;
      const o = i * 6;
      let vx = P.vel[k] * 0.055;
      let vy = P.vel[k + 1] * 0.055;
      let vz = P.vel[k + 2] * 0.055;
      const l2 = vx * vx + vy * vy + vz * vz;
      if (l2 > 6.25) {
        const s2 = 2.5 / Math.sqrt(l2);
        vx *= s2;
        vy *= s2;
        vz *= s2;
      }
      LP[o] = P.pos[k];
      LP[o + 1] = P.pos[k + 1];
      LP[o + 2] = P.pos[k + 2];
      LP[o + 3] = P.pos[k] - vx;
      LP[o + 4] = P.pos[k + 1] - vy;
      LP[o + 5] = P.pos[k + 2] - vz;
      const a = P.alpha[i] * 0.85;
      LC[o] = P.col[k] * a;
      LC[o + 1] = P.col[k + 1] * a;
      LC[o + 2] = P.col[k + 2] * a;
      LC[o + 3] = 0;
      LC[o + 4] = 0;
      LC[o + 5] = 0;
    }
    lgeo.setDrawRange(0, P.n * 2);
    if (P.n > 0) {
      lgeo.attributes.position.needsUpdate = true;
      lgeo.attributes.color.needsUpdate = true;
    }
    lines.visible = P.n > 0;
    geo.setDrawRange(0, P.n);
    if (P.n > 0) {
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aColor.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
      geo.attributes.aAlpha.needsUpdate = true;
    }
    const cam = G.camera;
    const R = G.renderer;
    if (cam && R) mat.uniforms.uScale.value = (R.height || 844) / (2 * Math.tan(((cam.fov || 60) * Math.PI) / 360));
    points.visible = P.n > 0;
  },

  clear() {
    for (const s of shells) s.on = false;
    P.n = 0;
    if (geo) geo.setDrawRange(0, 0);
    if (lgeo) lgeo.setDrawRange(0, 0);
  },

  stats() {
    let n = 0;
    for (const s of shells) if (s.on) n++;
    return { shells: n, sparks: P.n };
  },
};

void _c2;
export default fireworks;
