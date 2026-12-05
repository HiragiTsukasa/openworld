// MUGEN CITY — fx module helper: camera-facing ribbon trails (rocket smoke, tracers, light
// streaks, tyre smoke, water wakes) in ONE mesh with a global quad budget (ring buffer).
// Segments are committed every `minDist` metres; width growth and fade-out run in the vertex
// shader from per-vertex birth times, so live trails cost nothing per frame beyond new segments.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { FOG_FUNC_GLSL, FOG_UNIFORMS } from './atmosphere.js';
import { addRange } from './fx_util.js';

const VERT = /* glsl */ `
attribute vec3 aT;   // tangent
attribute vec4 aA;   // side (-1 / 1), v (m), birth, life
attribute vec4 aB;   // width0, grow (m/s), additivity, lit
attribute vec4 aC;   // linear rgb (HDR), alpha
uniform float uTime;
varying vec4 vCol;
varying vec3 vMisc;  // u (-1..1), v, lit
varying float vAdd;
varying vec4 vFog;
${FOG_FUNC_GLSL}
void main() {
  float age = uTime - aA.z;
  float k = clamp(age / max(aA.w, 1e-3), 0.0, 1.0);
  vec3 view = normalize(cameraPosition - position);
  vec3 side = cross(normalize(aT), view);
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(0.0, 1.0, 0.0);
  float w = aB.x + aB.y * age;
  vec3 p = position + side * aA.x * w * 0.5;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = age < 0.0 || k >= 1.0 ? vec4(0.0, 0.0, -2.0, 1.0) : projectionMatrix * mv;
  float fade = (1.0 - k) * (1.0 - k);
  vCol = vec4(aC.rgb, aC.a * fade * smoothstep(0.0, 0.25, -mv.z));
  vMisc = vec3(aA.x, aA.y, aB.w);
  vAdd = aB.z;
  vFog = vec4(0.0);
  if (mgFogR.y > 0.0) {
    vec3 wv = p - cameraPosition;
    vFog = vec4(mgFogColorDir(wv / max(length(wv), 1e-3)), mgFogFactor(wv, cameraPosition.y));
  }
}`;

const FRAG = /* glsl */ `
uniform vec3 uSunCol;
uniform vec3 uAmbient;
varying vec4 vCol;
varying vec3 vMisc;
varying float vAdd;
varying vec4 vFog;
float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float n1(float x) { float i = floor(x); float f = fract(x); return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f)); }
void main() {
  float u = vMisc.x;
  float edge = 1.0 - u * u;
  float a = vCol.a * edge;
  if (vMisc.z > 0.5) {
    // smoke: break the band up along its length
    a *= 0.55 + 0.45 * n1(vMisc.y * 1.7 + u * 1.3);
    a *= smoothstep(0.0, 0.5, edge);
  } else {
    a *= edge;
  }
  if (a < 0.003) discard;
  vec3 col = vCol.rgb;
  if (vMisc.z > 0.5) col *= uAmbient + uSunCol * (0.55 + 0.45 * u);
  vec3 rgb = col * a;
  float oa = a * (1.0 - vAdd);
  rgb = mix(rgb, vFog.rgb * oa, vFog.a);
  gl_FragColor = vec4(rgb, oa);
}`;

export const RIBBON_STYLES = {
  smoke: { width: 0.35, grow: 1.1, life: 2.4, color: 0xd0d0d0, alpha: 0.5, add: 0, emissive: 1, lit: 1, minDist: 0.5 },
  rocket: { width: 0.45, grow: 1.4, life: 3.2, color: 0xc4c4c4, alpha: 0.62, add: 0, emissive: 1, lit: 1, minDist: 0.6 },
  tracer: { width: 0.03, grow: 0, life: 0.08, color: 0xffd890, alpha: 0.75, add: 1, emissive: 7, lit: 0, minDist: 0.8 },
  light: { width: 0.09, grow: 0, life: 0.35, color: 0xff3d71, alpha: 1, add: 1, emissive: 6, lit: 0, minDist: 0.35 },
  tyre: { width: 0.55, grow: 1.6, life: 1.5, color: 0xe4e4e4, alpha: 0.32, add: 0, emissive: 1, lit: 1, minDist: 0.45 },
  water: { width: 0.4, grow: 0.7, life: 1.2, color: 0xf2f8ff, alpha: 0.45, add: 0, emissive: 1, lit: 1, minDist: 0.5 },
  spark: { width: 0.06, grow: 0, life: 0.25, color: 0xffa040, alpha: 1, add: 1, emissive: 10, lit: 0, minDist: 0.3 },
};

const _c = new THREE.Color();
const _v = new THREE.Vector3();

export class RibbonSystem {
  constructor(quads) {
    this.quads = quads;
    this.cursor = 0;
    this.used = 0;
    this.lo = Infinity;
    this.hi = -1;
    this.clock = 0;
    this.lastWrite = -1e9;
    this.trails = [];
    const g = new THREE.BufferGeometry();
    const V = quads * 4;
    this.P = new Float32Array(V * 3);
    this.T = new Float32Array(V * 3);
    this.A = new Float32Array(V * 4);
    this.B = new Float32Array(V * 4);
    this.C = new Float32Array(V * 4);
    const add = (name, arr, n) => g.setAttribute(name, new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage));
    add('position', this.P, 3);
    add('aT', this.T, 3);
    add('aA', this.A, 4);
    add('aB', this.B, 4);
    add('aC', this.C, 4);
    const idx = new Uint32Array(quads * 6);
    for (let q = 0; q < quads; q++) {
      const v = q * 4;
      idx[q * 6] = v;
      idx[q * 6 + 1] = v + 1;
      idx[q * 6 + 2] = v + 2;
      idx[q * 6 + 3] = v;
      idx[q * 6 + 4] = v + 2;
      idx[q * 6 + 5] = v + 3;
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.geometry = g;
    this.uniforms = Object.assign(
      {
        uTime: { value: 0 },
        uSunCol: { value: new THREE.Color(1, 1, 1) },
        uAmbient: { value: new THREE.Color(0.4, 0.4, 0.45) },
      },
      FOG_UNIFORMS
    );
    this.material = new THREE.ShaderMaterial({
      name: 'fx.ribbons',
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(g, this.material);
    mesh.name = 'fx.ribbons';
    mesh.frustumCulled = false;
    mesh.renderOrder = 22;
    mesh.visible = false;
    mesh.layers.set(CONFIG.LAYER_FX === undefined ? 1 : CONFIG.LAYER_FX);
    this.mesh = mesh;
  }

  /** create a trail record (the caller wraps it in a public handle) */
  create(styleName, o) {
    const st = RIBBON_STYLES[styleName] || RIBBON_STYLES.smoke;
    const t = {
      style: styleName in RIBBON_STYLES ? styleName : 'smoke',
      width: o.width > 0 ? o.width : st.width,
      grow: o.grow >= 0 ? o.grow : st.grow,
      life: o.life > 0 ? o.life : st.life,
      add: st.add,
      lit: st.lit,
      minDist: o.minDist > 0 ? o.minDist : st.minDist,
      r: 1,
      g: 1,
      b: 1,
      a: o.alpha > 0 ? o.alpha : st.alpha,
      has: false,
      x: 0,
      y: 0,
      z: 0,
      tx: 0,
      ty: 0,
      tz: 1,
      v: 0,
      alive: true,
    };
    _c.set(o.color !== undefined && o.color !== null ? o.color : st.color);
    const e = o.emissive > 0 ? o.emissive : st.emissive;
    t.r = _c.r * e;
    t.g = _c.g * e;
    t.b = _c.b * e;
    return t;
  }

  /** feed(t, x, y, z) — record the trail head; commits a segment every minDist */
  feed(t, x, y, z) {
    if (!t.has) {
      t.has = true;
      t.x = x;
      t.y = y;
      t.z = z;
      return;
    }
    const dx = x - t.x;
    const dy = y - t.y;
    const dz = z - t.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < t.minDist * t.minDist) return;
    if (d2 > 2500) {
      // teleport: restart
      t.x = x;
      t.y = y;
      t.z = z;
      t.has = true;
      t.v = 0;
      t.fresh = true;
      return;
    }
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    const nz = dz / d;
    if (!t.started) {
      t.tx = nx;
      t.ty = ny;
      t.tz = nz;
      t.started = true;
    }
    this._quad(t, x, y, z, nx, ny, nz, d);
    t.tx = nx;
    t.ty = ny;
    t.tz = nz;
    t.x = x;
    t.y = y;
    t.z = z;
  }

  /** segment(x0..z1, style opts) — one-off straight segment (tracers) */
  segment(t, x0, y0, z0, x1, y1, z1) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1e-3) return;
    t.x = x0;
    t.y = y0;
    t.z = z0;
    t.tx = dx / d;
    t.ty = dy / d;
    t.tz = dz / d;
    this._quad(t, x1, y1, z1, t.tx, t.ty, t.tz, d);
  }

  _quad(t, x, y, z, nx, ny, nz, d) {
    const q = this.cursor;
    this.cursor = q + 1 >= this.quads ? 0 : q + 1;
    if (q + 1 > this.used) this.used = q + 1;
    if (q < this.lo) this.lo = q;
    if (q > this.hi) this.hi = q;
    const now = this.clock;
    this.lastWrite = now;
    const v0 = t.v;
    const v1 = t.v + d;
    t.v = v1;
    // vertices: 0 = start/-1, 1 = start/+1, 2 = end/+1, 3 = end/-1
    for (let k = 0; k < 4; k++) {
      const vi = q * 4 + k;
      const end = k >= 2;
      const side = k === 0 || k === 3 ? -1 : 1;
      const p3 = vi * 3;
      const p4 = vi * 4;
      this.P[p3] = end ? x : t.x;
      this.P[p3 + 1] = end ? y : t.y;
      this.P[p3 + 2] = end ? z : t.z;
      this.T[p3] = end ? nx : t.tx;
      this.T[p3 + 1] = end ? ny : t.ty;
      this.T[p3 + 2] = end ? nz : t.tz;
      this.A[p4] = side;
      this.A[p4 + 1] = end ? v1 : v0;
      this.A[p4 + 2] = now;
      this.A[p4 + 3] = t.life;
      this.B[p4] = t.width;
      this.B[p4 + 1] = t.grow;
      this.B[p4 + 2] = t.add;
      this.B[p4 + 3] = t.lit;
      this.C[p4] = t.r;
      this.C[p4 + 1] = t.g;
      this.C[p4 + 2] = t.b;
      this.C[p4 + 3] = t.a;
    }
  }

  update(dt, sunCol, ambient) {
    this.clock += dt;
    this.uniforms.uTime.value = this.clock;
    if (sunCol) this.uniforms.uSunCol.value.copy(sunCol);
    if (ambient) this.uniforms.uAmbient.value.copy(ambient);
    if (this.hi >= 0) {
      const g = this.geometry;
      const lo = this.lo;
      const n = this.hi - lo + 1;
      for (let k = 0; k < ATTRS.length; k++) {
        const size = ATTRS[k][1];
        addRange(g.attributes[ATTRS[k][0]], lo * 4 * size, n * 4 * size);
      }
      g.setDrawRange(0, this.used * 6);
      this.lo = Infinity;
      this.hi = -1;
    }
    this.mesh.visible = this.used > 0 && this.clock - this.lastWrite < 6;
  }

  clear() {
    // hide every segment: birth far in the future (shader collapses age < 0)
    for (let i = 0; i < this.used * 4; i++) this.A[i * 4 + 2] = 1e9;
    if (this.used > 0) addRange(this.geometry.attributes.aA, 0, this.used * 16);
    this.cursor = 0;
    this.used = 0;
    this.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  dispose() {
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}

const ATTRS = [
  ['position', 3],
  ['aT', 3],
  ['aA', 4],
  ['aB', 4],
  ['aC', 4],
];

export { _v as ribbonTmp };
