// MUGEN CITY — particles (G.particles, ARCHITECTURE §17).
//
// FOUNDATION STUB — to be replaced by the `fx` module (keep the API). A single pooled point
// cloud simulated on the CPU: enough for visible bursts / emitters of every preset name, far
// from the final GPU system (no atlas, no soft particles, no lighting, no collisions).
//
//   G.particles.emit(preset, pos, {dir, velocity, count, scale, color, normal})   one-shot burst
//   G.particles.emitter(preset, {pos, dir, rate, scale, color}) → {pos, dir, rate, scale, active, stop()}
// Unknown presets are ignored with one warning.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

// preset → [color, count, speed, spread (0 = along dir .. 1 = sphere), gravity (m/s², + = falls),
//           life (s), size (m), drag (1/s), glow (emissive multiplier)]
const P = {
  smoke: [0x9a9a9a, 8, 1.2, 0.6, -1.2, 1.8, 0.9, 1.2, 1],
  smoke_black: [0x1c1c1c, 10, 1.6, 0.6, -1.6, 2.4, 1.2, 1, 1],
  fire: [0xff8a2a, 10, 1.4, 0.5, -3, 0.7, 0.6, 1, 5],
  spark: [0xffd27a, 12, 7, 0.8, 9, 0.5, 0.07, 0.5, 6],
  dust: [0xb8a98c, 8, 1.6, 0.9, -0.2, 1.2, 0.7, 2, 1],
  dirt: [0x6b5438, 10, 3.5, 0.7, 9, 0.8, 0.14, 0.5, 1],
  debris: [0x4a4a4a, 12, 7, 0.9, 12, 1.2, 0.14, 0.3, 1],
  glass: [0xcfe9ff, 14, 4, 0.9, 12, 0.9, 0.06, 0.4, 1.5],
  splash: [0xdff2ff, 14, 4.5, 0.5, 11, 0.7, 0.16, 0.4, 1],
  spray: [0xe8f6ff, 6, 3, 0.4, 6, 0.6, 0.22, 1, 1],
  ripple: [0xe8f6ff, 6, 1.2, 1, 0, 0.8, 0.2, 2, 1],
  blood: [0x8a0d12, 8, 2.8, 0.7, 10, 0.5, 0.09, 0.6, 1],
  muzzle: [0xffe2a0, 5, 4, 0.25, 0, 0.07, 0.22, 2, 8],
  explosion: [0xffb347, 28, 9, 1, -1, 0.75, 1.3, 2.4, 7],
  tire_smoke: [0xd9d9d9, 3, 0.8, 0.8, -0.6, 1.3, 0.8, 1.5, 1],
  exhaust: [0x8c8c8c, 1, 0.8, 0.3, -0.5, 0.7, 0.25, 1.5, 1],
  steam: [0xf2f2f2, 4, 1, 0.5, -1.4, 1.6, 0.7, 1, 1],
  leaf: [0x4f8a3a, 6, 2, 1, 1.5, 2.2, 0.1, 1.5, 1],
  money: [0x66c26a, 10, 3, 0.8, 2.5, 2, 0.12, 1.2, 1],
  confetti: [0xff4fa3, 24, 5, 0.9, 3, 2.2, 0.08, 1.4, 1.5],
  snow_puff: [0xffffff, 8, 1.6, 0.9, 2, 0.9, 0.3, 2, 1],
  bubbles: [0xcfefff, 6, 0.6, 0.8, -1.5, 1.6, 0.08, 1, 1],
  water_jet: [0xbfe3ff, 6, 14, 0.08, 8, 0.9, 0.2, 0.2, 1],
  flame_jet: [0xff7a1a, 6, 11, 0.12, -1, 0.5, 0.5, 1.2, 6],
  ember: [0xff6a1a, 6, 1.5, 0.8, -1.5, 1.6, 0.05, 0.6, 6],
  shell: [0xd9b24a, 1, 2.5, 0.4, 12, 0.8, 0.04, 0.3, 1],
  feather: [0xf2f2f2, 8, 2, 1, 1.2, 2, 0.08, 2, 1],
  paint: [0xff4fa3, 10, 3, 0.7, 9, 0.6, 0.12, 0.6, 1],
  heal: [0x6dff9a, 10, 1.2, 1, -1.5, 1, 0.12, 1, 4],
  electric: [0x8fd8ff, 10, 5, 1, 0, 0.18, 0.08, 1, 8],
  wood: [0x9a6b3d, 10, 4, 0.8, 11, 0.8, 0.1, 0.5, 1],
  concrete: [0xa9a9a4, 10, 3.5, 0.8, 10, 0.7, 0.1, 0.8, 1],
  sand: [0xd9c38f, 10, 2.5, 0.8, 6, 0.9, 0.2, 1.4, 1],
  rain_splash: [0xdff2ff, 3, 1.4, 0.6, 9, 0.25, 0.05, 0.5, 1],
};

const VERT = `
attribute vec4 pcolor;
attribute float psize;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = pcolor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, psize * uScale / max(0.1, -mv.z));
}`;
const FRAG = `
varying vec4 vColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.12, length(d)) * vColor.a;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor.rgb, a);
}`;

let cap = 0;
let points = null;
let geo = null;
let mat = null;
let pos = null;
let col = null;
let siz = null;
// per particle simulation state: vx, vy, vz, life, maxLife, gravity, drag, size0
let sim = null;
let alive = 0;
let cursor = 0;
const emitters = [];
const warned = new Set();
const _c = new THREE.Color();
const _dir = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function spawn(def, x, y, z, dx, dy, dz, scale, color, speedMul, baseV) {
  if (!sim) return;
  const i = cursor;
  cursor = (cursor + 1) % cap;
  const s = i * 8;
  if (sim[s + 3] <= 0) alive++;
  // random direction blended with the main direction by `spread`
  const spread = def[3];
  let rx = Math.random() * 2 - 1;
  let ry = Math.random() * 2 - 1;
  let rz = Math.random() * 2 - 1;
  const rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
  rx = dx * (1 - spread) + (rx / rl) * spread;
  ry = dy * (1 - spread) + (ry / rl) * spread;
  rz = dz * (1 - spread) + (rz / rl) * spread;
  const sp = def[2] * speedMul * (0.5 + Math.random() * 0.8) * Math.sqrt(scale);
  sim[s] = rx * sp + (baseV ? baseV.x : 0);
  sim[s + 1] = ry * sp + (baseV ? baseV.y : 0);
  sim[s + 2] = rz * sp + (baseV ? baseV.z : 0);
  const life = def[5] * (0.7 + Math.random() * 0.6);
  sim[s + 3] = life;
  sim[s + 4] = life;
  sim[s + 5] = def[4];
  sim[s + 6] = def[7];
  sim[s + 7] = def[6] * scale * (0.7 + Math.random() * 0.6);
  const j = i * 3;
  const jitter = def[6] * scale * 0.3;
  pos[j] = x + (Math.random() - 0.5) * jitter;
  pos[j + 1] = y + (Math.random() - 0.5) * jitter;
  pos[j + 2] = z + (Math.random() - 0.5) * jitter;
  _c.set(color !== undefined && color !== null ? color : def[0]);
  const glow = def[8];
  const shade = 0.8 + Math.random() * 0.4;
  const k = i * 4;
  col[k] = _c.r * glow * shade;
  col[k + 1] = _c.g * glow * shade;
  col[k + 2] = _c.b * glow * shade;
  col[k + 3] = 1;
  siz[i] = sim[s + 7];
}

function lookup(preset) {
  const def = P[preset];
  if (!def && !warned.has(preset)) {
    warned.add(preset);
    console.warn('[MUGEN] particles: unknown preset "' + preset + '" (ignored)');
  }
  return def || null;
}

export const particles = registerSystem({
  name: 'particles',
  order: 36,
  stub: true,

  /** every preset name */
  presets: Object.keys(P),
  /** number of live particles */
  get count() {
    return alive;
  },
  /** bursts emitted so far (tests / debugging) */
  emitted: 0,

  /**
   * emit(preset, pos, {dir, velocity, count, scale=1, color, normal}) — one-shot burst.
   * `dir` / `normal`: main direction (default up); `velocity`: Vector3 added to every particle.
   * @returns {boolean} false for an unknown preset
   */
  emit(preset, at, opts) {
    const def = lookup(preset);
    if (!def || !at) return false;
    this.emitted++;
    if (!sim) return true;
    const o = opts || {};
    const d = o.dir || o.normal || UP;
    const scale = o.scale > 0 ? o.scale : 1;
    const n = Math.max(1, Math.min(96, Math.round(o.count > 0 ? o.count : def[1] * Math.min(3, Math.sqrt(scale)))));
    for (let i = 0; i < n; i++) spawn(def, at.x, at.y, at.z, d.x, d.y, d.z, scale, o.color, 1, o.velocity || null);
    return true;
  },

  /**
   * emitter(preset, {pos, dir, rate (particles/s), scale, color}) → continuous emitter handle
   * {pos (Vector3), dir (Vector3), rate, scale, active, stop()}. Move it by writing to `pos`.
   */
  emitter(preset, opts) {
    const o = opts || {};
    const def = lookup(preset);
    const e = {
      preset,
      pos: new THREE.Vector3(),
      dir: new THREE.Vector3(0, 1, 0),
      rate: o.rate > 0 ? o.rate : def ? def[1] * 2 : 0,
      scale: o.scale > 0 ? o.scale : 1,
      color: o.color,
      active: true,
      _def: def,
      _acc: 0,
      _dead: false,
      stop() {
        e.active = false;
        e._dead = true;
      },
    };
    if (o.pos) e.pos.set(o.pos.x, o.pos.y, o.pos.z);
    if (o.dir) e.dir.set(o.dir.x, o.dir.y, o.dir.z);
    if (def) emitters.push(e);
    return e;
  },

  /** clear() — removes every particle and emitter. */
  clear() {
    for (let i = 0; i < emitters.length; i++) emitters[i]._dead = true;
    emitters.length = 0;
    if (sim) {
      sim.fill(0);
      siz.fill(0);
      geo.attributes.psize.needsUpdate = true;
    }
    alive = 0;
  },

  init() {
    if (!G.scene) return;
    cap = Math.max(128, Math.min(1024, (G.quality && G.quality.get('particleCap')) || 512));
    pos = new Float32Array(cap * 3);
    col = new Float32Array(cap * 4);
    siz = new Float32Array(cap);
    sim = new Float32Array(cap * 8);
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('psize', new THREE.BufferAttribute(siz, 1).setUsage(THREE.DynamicDrawUsage));
    mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uScale: { value: 600 } }, transparent: true, depthWrite: false });
    points = new THREE.Points(geo, mat);
    points.name = 'particles';
    points.frustumCulled = false;
    points.renderOrder = 20;
    G.scene.add(points);
  },

  update(dt) {
    if (!sim) return;
    for (let i = emitters.length - 1; i >= 0; i--) {
      const e = emitters[i];
      if (e._dead) {
        emitters.splice(i, 1);
        continue;
      }
      if (!e.active || !(e.rate > 0)) continue;
      e._acc += e.rate * dt;
      let n = e._acc | 0;
      e._acc -= n;
      if (n > 12) n = 12;
      _dir.copy(e.dir);
      for (let k = 0; k < n; k++) spawn(e._def, e.pos.x, e.pos.y, e.pos.z, _dir.x, _dir.y, _dir.z, e.scale, e.color, 1, null);
    }
    if (alive === 0 && !points.visible) return;
    let live = 0;
    for (let i = 0; i < cap; i++) {
      const s = i * 8;
      let life = sim[s + 3];
      if (life <= 0) continue;
      life -= dt;
      if (life <= 0) {
        sim[s + 3] = 0;
        siz[i] = 0;
        continue;
      }
      sim[s + 3] = life;
      live++;
      const drag = Math.max(0, 1 - sim[s + 6] * dt);
      sim[s] *= drag;
      sim[s + 1] = sim[s + 1] * drag - sim[s + 5] * dt;
      sim[s + 2] *= drag;
      const j = i * 3;
      pos[j] += sim[s] * dt;
      pos[j + 1] += sim[s + 1] * dt;
      pos[j + 2] += sim[s + 2] * dt;
      const t = life / sim[s + 4];
      col[i * 4 + 3] = t < 0.5 ? t * 2 : 1;
      siz[i] = sim[s + 7] * (1.6 - t * 0.6);
    }
    alive = live;
    points.visible = live > 0;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.pcolor.needsUpdate = true;
    geo.attributes.psize.needsUpdate = true;
    if (G.renderer) mat.uniforms.uScale.value = (G.renderer.height || 800) * 0.75;
  },
});

export default particles;
