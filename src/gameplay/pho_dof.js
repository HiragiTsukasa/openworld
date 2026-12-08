// MUGEN CITY — photo mode depth of field (module `sandbox`). A gather bokeh pass on the HDR scene
// target, run through G.renderer.addPassHook('afterScene') only while photo mode has the blur on:
// scene colour + depth → own half-float target (24-tap golden-angle disc, circle of confusion from
// linear depth vs. the focus distance, foreground bleeds over sharp background but never the other
// way round) → copied back into the scene target before bloom / grading. Costs nothing when off.
//
//   dof.set({focus (m), amount 0..1}), dof.enable(on), dof.active, dof.dispose()

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uAmount;
uniform float uMaxR;
uniform vec2 uTexel;
varying vec2 vUv;
float linDepth(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  float z = d * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
float coc(float z) {
  float c = abs(z - uFocus) / max(z, 0.05);
  return clamp(c * uAmount * 2.4, 0.0, 1.0);
}
void main() {
  float zc = linDepth(vUv);
  float cc = coc(zc);
  vec3 acc = texture2D(tColor, vUv).rgb;
  float wsum = 1.0;
  float rot = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
  for (int i = 0; i < 24; i++) {
    float fi = float(i);
    float a = fi * 2.39996323 + rot;
    float rr = sqrt((fi + 0.5) / 24.0);
    vec2 uv2 = vUv + vec2(cos(a), sin(a)) * rr * uMaxR * uTexel;
    float zs = linDepth(uv2);
    float cs = coc(zs);
    float reach = zs < zc ? cs : min(cs, cc);
    float w = smoothstep(rr - 0.12, rr + 0.02, reach);
    acc += texture2D(tColor, uv2).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
}`;

const COPY = `
precision highp float;
uniform sampler2D tSrc;
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.0); }`;

let rt = null;
let matDof = null;
let matCopy = null;
let quad = null;
let qscene = null;
let qcam = null;
let removeHook = null;
let depthByUs = false;

function ensure(w, h, type) {
  if (!matDof) {
    matDof = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uNear: { value: 0.1 },
        uFar: { value: 1000 },
        uFocus: { value: 10 },
        uAmount: { value: 0.5 },
        uMaxR: { value: 12 },
        uTexel: { value: new THREE.Vector2(1, 1) },
      },
    });
    matCopy = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: COPY, depthTest: false, depthWrite: false, uniforms: { tSrc: { value: null } } });
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), matDof);
    quad.frustumCulled = false;
    qscene = new THREE.Scene();
    qscene.add(quad);
    qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  if (!rt || rt.width !== w || rt.height !== h || rt.texture.type !== type) {
    if (rt) rt.dispose();
    rt = new THREE.WebGLRenderTarget(w, h, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    rt.texture.name = 'photo-dof';
  }
}

function hook(ctx) {
  if (!dof.active || !(dof.amount > 0.01)) return;
  const R = G.renderer;
  const depth = R && R.depthTexture;
  const target = ctx && ctx.target;
  const three = ctx && ctx.three;
  const cam = ctx && ctx.camera;
  if (!depth || !target || !three || !cam) return;
  try {
    const w = target.width;
    const h = target.height;
    ensure(w, h, target.texture.type);
    const u = matDof.uniforms;
    u.tColor.value = target.texture;
    u.tDepth.value = depth;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uFocus.value = Math.max(0.3, dof.focus);
    u.uAmount.value = dof.amount;
    u.uMaxR.value = 2 + dof.amount * 0.02 * h;
    u.uTexel.value.set(1 / w, 1 / h);
    const prevAuto = three.autoClear;
    three.autoClear = false;
    quad.material = matDof;
    three.setRenderTarget(rt);
    three.render(qscene, qcam);
    matCopy.uniforms.tSrc.value = rt.texture;
    quad.material = matCopy;
    three.setRenderTarget(target);
    three.render(qscene, qcam);
    three.autoClear = prevAuto;
    dof.frames++;
  } catch (err) {
    reportError(err, 'photo', 'dof');
    dof.amount = 0;
  }
}

export const dof = {
  /** focus distance (m, view depth) */
  focus: 10,
  /** blur strength 0..1 (0 = off) */
  amount: 0,
  /** the pass hook is installed */
  active: false,
  /** frames processed (diagnostics) */
  frames: 0,

  set(o) {
    if (!o) return;
    if (Number.isFinite(o.focus)) this.focus = Math.max(0.3, Math.min(2000, o.focus));
    if (Number.isFinite(o.amount)) this.amount = Math.max(0, Math.min(1, o.amount));
    if (this.amount > 0.01 && !this.active) this.enable(true);
  },

  /** enable(on) — installs / removes the pass hook and the scene depth texture */
  enable(on) {
    const R = G.renderer;
    if (!R || !R.addPassHook) return false;
    if (on && !this.active) {
      if (!R.depthTexture && R.useDepthTexture) {
        R.useDepthTexture(true);
        depthByUs = true;
      }
      removeHook = R.addPassHook(hook, 'afterScene');
      this.active = true;
    } else if (!on && this.active) {
      if (removeHook) removeHook();
      removeHook = null;
      this.active = false;
      if (depthByUs && R.useDepthTexture) R.useDepthTexture(false);
      depthByUs = false;
    }
    return this.active;
  },

  dispose() {
    this.enable(false);
    if (rt) rt.dispose();
    rt = null;
  },
};

export default dof;
