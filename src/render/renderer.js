// MUGEN CITY — renderer (G.renderer, ARCHITECTURE §5).
//
// scene → HDR half-float target (MSAA per quality) → bloom (threshold + mip chain) →
// composite (ACES tone mapping, grading, vignette, screen effects) → optional FXAA → canvas.
//
//   G.renderer.three / .scene / .camera / .canvas / .frame / .width / .height (CSS px)
//   G.renderer.post.set('exposure', 1.2)
//   G.renderer.addPassHook(fn, 'afterScene')
//   G.renderer.info() → {drawCalls, tris, programs, ...}

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';

// ------------------------------------------------------------------------------------------------
// Shaders (GLSL ES 3.00, RawShaderMaterial)
// ------------------------------------------------------------------------------------------------

const VERT = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG_PREFILTER = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform vec2 uThreshold; // x = threshold, y = knee
in vec2 vUv;
out vec4 outColor;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 safe(vec3 c) { return min(max(c, vec3(0.0)), vec3(64.0)); }
void main() {
  vec3 a = safe(texture(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb);
  vec3 b = safe(texture(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb);
  vec3 c = safe(texture(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb);
  vec3 d = safe(texture(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb);
  // Karis average: suppresses fireflies from tiny very bright pixels
  float wa = 1.0 / (1.0 + luma(a));
  float wb = 1.0 / (1.0 + luma(b));
  float wc = 1.0 / (1.0 + luma(c));
  float wd = 1.0 / (1.0 + luma(d));
  vec3 col = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
  float br = max(col.r, max(col.g, col.b));
  float knee = uThreshold.y;
  float soft = clamp(br - uThreshold.x + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  float contrib = max(soft, br - uThreshold.x) / max(br, 1e-4);
  col *= max(contrib, 0.0);
  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
  outColor = vec4(col, 1.0);
}`;

// 13-tap downsample (Jimenez 2014): stable, alias-free bloom chain
const FRAG_DOWN = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
vec3 t(vec2 o) { return texture(tSrc, vUv + uTexel * o).rgb; }
void main() {
  vec3 A = t(vec2(-2.0, 2.0)), B = t(vec2(0.0, 2.0)), C = t(vec2(2.0, 2.0));
  vec3 D = t(vec2(-1.0, 1.0)), E = t(vec2(1.0, 1.0));
  vec3 F = t(vec2(-2.0, 0.0)), G0 = t(vec2(0.0)), H = t(vec2(2.0, 0.0));
  vec3 I = t(vec2(-1.0, -1.0)), J = t(vec2(1.0, -1.0));
  vec3 K = t(vec2(-2.0, -2.0)), L = t(vec2(0.0, -2.0)), M = t(vec2(2.0, -2.0));
  vec3 s = (D + E + I + J) * 0.125;
  s += (A + B + G0 + F) * 0.03125;
  s += (B + C + H + G0) * 0.03125;
  s += (F + G0 + L + K) * 0.03125;
  s += (G0 + H + M + L) * 0.03125;
  outColor = vec4(s, 1.0);
}`;

const FRAG_UP = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uWeight;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 d = uTexel;
  vec3 s = texture(tSrc, vUv).rgb * 4.0;
  s += (texture(tSrc, vUv + vec2(-d.x, 0.0)).rgb + texture(tSrc, vUv + vec2(d.x, 0.0)).rgb
      + texture(tSrc, vUv + vec2(0.0, -d.y)).rgb + texture(tSrc, vUv + vec2(0.0, d.y)).rgb) * 2.0;
  s += texture(tSrc, vUv + vec2(-d.x, -d.y)).rgb + texture(tSrc, vUv + vec2(d.x, -d.y)).rgb
     + texture(tSrc, vUv + vec2(-d.x,  d.y)).rgb + texture(tSrc, vUv + vec2(d.x,  d.y)).rgb;
  outColor = vec4(s * (uWeight / 16.0), 1.0);
}`;

// screen-space light shafts: radial accumulation of the bright pass towards the sun
const FRAG_RAYS = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uSun;
uniform float uAspect;
uniform float uDensity;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 delta = (vUv - uSun) * (uDensity / 22.0);
  // per-pixel jitter of the march start hides the sample banding
  vec3 p3 = fract(vec3(gl_FragCoord.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  float jit = fract((p3.x + p3.y) * p3.z);
  vec2 uv = vUv + delta * jit;
  float w = 1.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 22; i++) {
    uv -= delta;
    vec2 q = (uv - uSun) * vec2(uAspect, 1.0);
    // only the sky around / above the sun emits shafts (not its reflection on the ground)
    float near = smoothstep(0.55, 0.0, length(q)) * smoothstep(-0.06, 0.0, uv.y - uSun.y);
    acc += min(texture(tSrc, uv).rgb, vec3(8.0)) * w * near;
    w *= 0.94;
  }
  outColor = vec4(acc * (1.0 / 22.0) * smoothstep(-0.45, 0.0, vUv.y - uSun.y), 1.0);
}`;

const FRAG_COMPOSITE = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tRays;
uniform vec2 uTexel;
uniform float uTime;
uniform float uExposure;
uniform float uBloom;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uTint;
uniform vec3 uLift;
uniform vec2 uToe;
uniform vec3 uGamma;
uniform vec3 uGain;
uniform vec3 uRays;
uniform float uVignette;
uniform float uDamage;
uniform float uUnderwater;
uniform float uBlur;
uniform float uSpeed;
uniform float uRadial;
uniform float uGrain;
uniform float uFade;
uniform float uSharpen;
in vec2 vUv;
out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// ACES filmic fit (Stephen Hill), matches three.js ACESFilmicToneMapping
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 acesFilmic(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOutputMat = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602));
  color *= 1.0 / 0.6;
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}
vec3 linearToSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 fetch(vec2 uv) { return max(texture(tScene, uv).rgb, vec3(0.0)); }
float lumT(vec3 c) { float l = dot(c, vec3(0.299, 0.587, 0.114)); return l / (1.0 + l); }

void main() {
  vec2 uv = vUv;
  if (uUnderwater > 0.001) {
    uv += uUnderwater * 0.0032 * vec2(sin(uv.y * 31.0 + uTime * 2.1), cos(uv.x * 27.0 + uTime * 1.7));
  }
  vec3 col;
#if AA == 1
  {
    // FXAA (console-style) on tone-mapped luma of the HDR scene
    vec3 rgbNW = fetch(uv + vec2(-1.0, -1.0) * uTexel);
    vec3 rgbNE = fetch(uv + vec2( 1.0, -1.0) * uTexel);
    vec3 rgbSW = fetch(uv + vec2(-1.0,  1.0) * uTexel);
    vec3 rgbSE = fetch(uv + vec2( 1.0,  1.0) * uTexel);
    vec3 rgbM  = fetch(uv);
    float lNW = lumT(rgbNW), lNE = lumT(rgbNE), lSW = lumT(rgbSW), lSE = lumT(rgbSE), lM = lumT(rgbM);
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
    float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, vec2(-6.0), vec2(6.0)) * uTexel;
    vec3 rgbA = 0.5 * (fetch(uv + dir * (1.0 / 3.0 - 0.5)) + fetch(uv + dir * (2.0 / 3.0 - 0.5)));
    vec3 rgbB = rgbA * 0.5 + 0.25 * (fetch(uv + dir * -0.5) + fetch(uv + dir * 0.5));
    float lB = lumT(rgbB);
    col = (lMax - lMin < 0.04) ? rgbM : ((lB < lMin || lB > lMax) ? rgbA : rgbB);
    if (uSharpen > 0.001) {
      vec3 avg = (rgbNW + rgbNE + rgbSW + rgbSE) * 0.25;
      col = max(col + (rgbM - avg) * uSharpen, col * 0.6);
    }
  }
#else
  col = fetch(uv);
  if (uSharpen > 0.001) {
    vec3 avg = (fetch(uv + vec2(uTexel.x, 0.0)) + fetch(uv - vec2(uTexel.x, 0.0)) + fetch(uv + vec2(0.0, uTexel.y)) + fetch(uv - vec2(0.0, uTexel.y))) * 0.25;
    col = max(col + (col - avg) * uSharpen, col * 0.6);
  }
#endif
  if (uBlur > 0.001) {
    // golden-angle disc, rotated per pixel so the taps dissolve into fine grain
    vec3 acc = col;
    float r = uBlur * 7.0;
    float rot = hash12(gl_FragCoord.xy) * 6.2831853;
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 2.39996323 + rot;
      float rr = r * sqrt((float(i) + 0.5) / 12.0);
      acc += fetch(uv + vec2(cos(a), sin(a)) * rr * uTexel);
    }
    col = mix(col, acc / 13.0, clamp(uBlur * 2.0, 0.0, 1.0));
  }
  vec2 q = vUv * 2.0 - 1.0;
  float r2 = dot(q, q) * 0.5;
  if (uRadial > 0.001) {
    // radial (zoom) blur towards the screen centre, stronger at the edges
    vec3 acc = col;
    vec2 dv = (vec2(0.5) - uv) * uRadial * 0.07 * smoothstep(0.05, 0.9, r2);
    float jit = hash12(gl_FragCoord.xy + uTime);
    for (int i = 1; i <= 6; i++) acc += fetch(uv + dv * (float(i) - jit) / 6.0);
    col = acc / 7.0;
  }
  col += texture(tBloom, uv).rgb * uBloom;
  col += texture(tRays, uv).rgb * uRays;
  col *= uExposure;
  col *= mix(vec3(1.0), vec3(0.45, 0.8, 0.95), uUnderwater);
  // night toe: multiplicative shadow gain before the ACES toe (which crushes dim but lit
  // surfaces to black): x * (1 + a * k / (x + k)) — darks x(1 + a), highlights almost unchanged
  if (uToe.x > 0.001) col *= 1.0 + uToe.x * uToe.y / (col + uToe.y);

  col = acesFilmic(col);

  // grading (display-referred linear): lift / gamma / gain, saturation, tint
  col = col * uGain + uLift * (1.0 - col);
  col = pow(max(col, vec3(0.0)), 1.0 / max(uGamma, vec3(0.2)));
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSaturation);
  col *= uTint;
  col = linearToSRGB(clamp(col, 0.0, 1.0));
  // contrast as a soft S-curve (no clipping)
  vec3 sc = col * col * (3.0 - 2.0 * col);
  col = mix(col, sc, clamp((uContrast - 1.0) * 2.5, -1.0, 1.0));

  col *= 1.0 - uVignette * smoothstep(0.2, 1.05, r2);
  if (uSpeed > 0.001) {
    float ang = atan(q.y, q.x) * 46.0;
    float seg = floor(ang);
    float f = fract(ang);
    float n = hash12(vec2(seg, floor(uTime * 30.0)));
    float profile = smoothstep(0.0, 0.35, f) * smoothstep(1.0, 0.65, f);
    float streak = step(0.86, n) * profile * smoothstep(0.55, 1.35, length(q)) * (0.5 + 0.5 * hash12(vec2(seg, 3.0)));
    col += vec3(streak * uSpeed * 0.28);
  }
  if (uUnderwater > 0.001) col = mix(col, vec3(0.02, 0.2, 0.28), uUnderwater * 0.2 * (0.5 + r2));
  col = mix(col, vec3(0.62, 0.02, 0.03), clamp(uDamage, 0.0, 1.0) * (0.18 + 0.82 * smoothstep(0.15, 1.0, r2)));
  col = mix(col, vec3(0.0), uFade);
  // dithering + subtle film grain (stronger in the darks)
  float n = hash12(gl_FragCoord.xy + fract(uTime) * 61.0);
  float lg = dot(col, vec3(0.333));
  col += (n - 0.5) * (1.0 / 255.0 + uGrain * 0.08 * (1.0 - 0.6 * lg));
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const ENV_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const ENV_FRAG = /* glsl */ `
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 sky = mix(vec3(0.78, 0.86, 0.96), vec3(0.20, 0.42, 0.86), pow(max(h, 0.0), 0.5));
  vec3 ground = mix(vec3(0.42, 0.41, 0.39), vec3(0.16, 0.16, 0.17), pow(max(-h, 0.0), 0.6));
  vec3 c = h > 0.0 ? sky : ground;
  float sun = max(dot(d, normalize(vec3(0.45, 0.72, 0.35))), 0.0);
  c += vec3(1.0, 0.92, 0.78) * (pow(sun, 350.0) * 28.0 + pow(sun, 12.0) * 0.35);
  gl_FragColor = vec4(c * 1.15, 1.0);
}`;

// ------------------------------------------------------------------------------------------------
// State
// ------------------------------------------------------------------------------------------------

let three = null;
let scene = null;
let camera = null;
let canvas = null;
let frameEl = null;
let hdr = true;
let needsResize = true;
let needsTargets = true;
let bufferW = 1;
let bufferH = 1;
let overrideScene = null;
let overrideCamera = null;
let defaultEnv = null;
let depthTextureWanted = false;

let fsGeo = null;
let fsMesh = null;
let fsCam = null;
let rtScene = null;
let rtRays = null;
/** @type {THREE.WebGLRenderTarget[]} */
const bloomMips = [];
let matPrefilter = null;
let matDown = null;
let matUp = null;
let matComposite = null;
let matRays = null;
let aaMode = -1;

const hooks = { beforeScene: [], afterScene: [], afterPost: [] };
const hookCtx = { three: null, scene: null, camera: null, target: null, width: 0, height: 0, dt: 0, stage: '' };
const lastInfo = {
  drawCalls: 0, tris: 0, points: 0, lines: 0, postCalls: 0, programs: 0, geometries: 0, textures: 0,
  width: 0, height: 0, bufferWidth: 0, bufferHeight: 0, pixelRatio: 1, hdr: true, msaa: 0, frame: 0,
};
const resizeEvent = { width: 0, height: 0, pixelRatio: 1 };
const _v = new THREE.Vector3();
const warnedPost = new Set();

const POST_DEFAULTS = {
  exposure: 1.0,
  saturation: 1.04,
  contrast: 1.03,
  tint: 0xffffff,
  vignette: 0.22,
  damageFlash: 0,
  underwater: 0,
  blur: 0,
  speedLines: 0,
  grain: 0.12,
  fade: 0,
  godRays: 1,
  sharpen: 0,
  radialBlur: 0,
  bloomStrength: 0.5,
  bloomThreshold: 1.0,
  bloomKnee: 0.5,
  bloomRadius: 0.7,
};
const postParams = Object.assign({}, POST_DEFAULTS);
/** user / gameplay tint (post.set('tint')) */
const postTint = new THREE.Color(1, 1, 1);
/**
 * Scene grading driven by the sky / weather every frame (multiplied with the post params):
 * exposure, saturation, contrast, lift / gamma / gain (THREE.Color), rays (0..1 light-shaft
 * strength), sunColor (THREE.Color, shaft tint), tint (THREE.Color).
 */
const grade = {
  exposure: 1,
  saturation: 1,
  contrast: 1,
  lift: new THREE.Color(0, 0, 0),
  gamma: new THREE.Color(1, 1, 1),
  gain: new THREE.Color(1, 1, 1),
  tint: new THREE.Color(1, 1, 1),
  rays: 0,
  sunColor: new THREE.Color(1, 0.9, 0.75),
  /** night shadow gain before tone mapping: darks × (1 + toe), knee `toeK` (HDR units) */
  toe: 0,
  toeK: 0.06,
};
const _sunNdc = new THREE.Vector3();
const _camDir = new THREE.Vector3();

/** neutral scene grade (no time-of-day / weather tint): used while an override scene renders */
function neutralGrade() {
  grade.exposure = 1;
  grade.saturation = 1;
  grade.contrast = 1;
  grade.lift.setRGB(0, 0, 0);
  grade.gamma.setRGB(1, 1, 1);
  grade.gain.setRGB(1, 1, 1);
  grade.tint.setRGB(1, 1, 1);
  grade.rays = 0;
  grade.toe = 0;
}

function smooth01(x) {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
}

function makePassMaterial(fragmentShader, uniforms, additive) {
  const m = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  if (additive) {
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
    m.blendSrcAlpha = THREE.OneFactor;
    m.blendDstAlpha = THREE.OneFactor;
    m.transparent = true;
  } else {
    m.blending = THREE.NoBlending;
  }
  return m;
}

function makeTarget(w, h, opts) {
  const rt = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: opts.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.NoColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: !!opts.depth,
    stencilBuffer: false,
    samples: opts.samples || 0,
  });
  rt.texture.name = opts.name || 'rt';
  return rt;
}

function disposeTargets() {
  if (rtScene) {
    if (rtScene.depthTexture) rtScene.depthTexture.dispose();
    rtScene.dispose();
  }
  if (rtRays) rtRays.dispose();
  for (let i = 0; i < bloomMips.length; i++) bloomMips[i].dispose();
  bloomMips.length = 0;
  rtScene = null;
  rtRays = null;
}

function buildTargets() {
  disposeTargets();
  const q = G.quality;
  const maxSamples = three.capabilities.maxSamples || 0;
  const samples = Math.min(q.get('msaa') || 0, maxSamples);
  rtScene = makeTarget(bufferW, bufferH, { hdr, depth: true, samples, name: 'scene' });
  if (depthTextureWanted) {
    const dt = new THREE.DepthTexture(bufferW, bufferH);
    dt.type = THREE.UnsignedIntType;
    dt.minFilter = THREE.NearestFilter;
    dt.magFilter = THREE.NearestFilter;
    rtScene.depthTexture = dt;
  }
  if (q.get('bloom')) {
    const levels = Math.max(2, Math.min(7, q.get('bloomLevels') || 4));
    let w = bufferW;
    let h = bufferH;
    for (let i = 0; i < levels; i++) {
      w = Math.max(2, w >> 1);
      h = Math.max(2, h >> 1);
      bloomMips.push(makeTarget(w, h, { hdr, name: 'bloom' + i }));
      if (w <= 4 || h <= 4) break;
    }
  }
  // light shafts on the higher tiers (quarter resolution, fed by the bloom bright pass)
  if (bloomMips.length >= 2 && (q.get('cloudQuality') | 0) >= 2) rtRays = makeTarget(bloomMips[1].width, bloomMips[1].height, { hdr, name: 'rays' });
  // FXAA inside the composite whenever MSAA is off
  const mode = samples > 0 ? 0 : 1;
  if (mode !== aaMode && matComposite) {
    aaMode = mode;
    matComposite.defines.AA = mode;
    matComposite.needsUpdate = true;
  }
  lastInfo.msaa = samples;
  needsTargets = false;
}

function applySize(self) {
  const cssW = Math.max(1, Math.round(frameEl.clientWidth || canvas.clientWidth || 390));
  const cssH = Math.max(1, Math.round(frameEl.clientHeight || canvas.clientHeight || 844));
  let pr = G.quality.pixelRatio || 1;
  // keep the back buffer within sane bounds (memory / fill rate on huge displays)
  const longSide = Math.max(cssW, cssH) * pr;
  if (longSide > 2800) pr *= 2800 / longSide;
  const w = Math.max(1, Math.floor(cssW * pr));
  const h = Math.max(1, Math.floor(cssH * pr));
  const sizeChanged = w !== bufferW || h !== bufferH;
  bufferW = w;
  bufferH = h;
  three.setPixelRatio(pr);
  three.setSize(cssW, cssH, false);
  if (needsTargets || !rtScene) buildTargets();
  else if (sizeChanged) {
    rtScene.setSize(w, h);
    let mw = w;
    let mh = h;
    for (let i = 0; i < bloomMips.length; i++) {
      mw = Math.max(2, mw >> 1);
      mh = Math.max(2, mh >> 1);
      bloomMips[i].setSize(mw, mh);
    }
    if (rtRays && bloomMips.length >= 2) rtRays.setSize(bloomMips[1].width, bloomMips[1].height);
  }
  camera.aspect = cssW / cssH;
  camera.updateProjectionMatrix();
  const changed = self.width !== cssW || self.height !== cssH || self.pixelRatio !== pr;
  self.width = cssW;
  self.height = cssH;
  self.pixelRatio = pr;
  needsResize = false;
  if (changed) {
    resizeEvent.width = cssW;
    resizeEvent.height = cssH;
    resizeEvent.pixelRatio = pr;
    G.events.emit('renderer:resize', resizeEvent);
  }
}

function applyQualitySettings() {
  const q = G.quality;
  const shadowSize = q.get('shadowMapSize') || 0;
  const enabled = shadowSize > 0;
  const type = q.get('shadowSoft') ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  if (three.shadowMap.enabled !== enabled || three.shadowMap.type !== type) {
    three.shadowMap.enabled = enabled;
    three.shadowMap.type = type;
    three.shadowMap.needsUpdate = true;
    // shadow support is baked into compiled programs
    scene.traverse((o) => {
      const m = o.material;
      if (!m) return;
      if (Array.isArray(m)) for (let i = 0; i < m.length; i++) m[i].needsUpdate = true;
      else m.needsUpdate = true;
    });
  }
  camera.far = Math.max(1000, CONFIG.CAMERA_FAR);
  camera.updateProjectionMatrix();
}

function runHooks(stage, target, dt) {
  const list = hooks[stage];
  if (list.length === 0) return;
  hookCtx.three = three;
  hookCtx.scene = overrideScene || scene;
  hookCtx.camera = overrideCamera || camera;
  hookCtx.target = target;
  hookCtx.width = bufferW;
  hookCtx.height = bufferH;
  hookCtx.dt = dt;
  hookCtx.stage = stage;
  for (let i = 0; i < list.length; i++) {
    try {
      list[i](hookCtx);
    } catch (err) {
      reportError(err, 'renderer', 'hook:' + stage);
    }
  }
}

function drawPass(material, target) {
  fsMesh.material = material;
  three.setRenderTarget(target);
  three.render(fsMesh, fsCam);
}

function setTint(value) {
  const u = postTint;
  if (value && value.isColor) u.copy(value);
  else if (Array.isArray(value)) u.setRGB(value[0], value[1], value[2]);
  else u.set(value);
}

// ------------------------------------------------------------------------------------------------
// System
// ------------------------------------------------------------------------------------------------

// ---- shadow pass warm-up -------------------------------------------------------------------------
// three creates the depth programs of the shadow pass inside the first drawn frame, one blocking
// link after the other (nine variants: 3 s on a software rasteriser). precompile() creates them
// ahead: one proxy per kind of caster (instanced / skinned / batched / alpha-tested ...) that
// carries the depth material the shadow pass will choose for it. A proxy inherits everything
// from the real object, so three derives the very same program key; a key that still differs
// (three shares one depth material and compiles it for the first caster it meets) only means
// that variant is compiled in the first frame as before.
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
/** depth materials of the warm-up, kept alive: disposing one would delete its program */
const warmDepth = new Map();
let warmScene = null;

function warmDepthMaterial(sig) {
  let m = warmDepth.get(sig);
  if (!m) {
    m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    m.name = 'shadow:warm';
    warmDepth.set(sig, m);
  }
  return m;
}

/**
 * three's compileAsync, tolerant of materials that go away while it waits: a teleport between
 * G.ready and the first frame unloads chunks whose programs are still being polled, and three's
 * own polling then throws on `undefined.isReady()` inside a timer. A material without a program
 * counts as done; polling stops at `deadline` (performance.now() ms).
 */
function compileWait(renderer, root, cam, target, deadline) {
  const materials = renderer.compile(root, cam, target);
  const parallel = renderer.extensions.get('KHR_parallel_shader_compile') !== null;
  return new Promise((resolve) => {
    const check = () => {
      try {
        materials.forEach((m) => {
          const program = renderer.properties.get(m).currentProgram;
          if (!program || program.isReady()) materials.delete(m);
        });
      } catch (_) {
        materials.clear();
      }
      if (materials.size === 0 || performance.now() > deadline) resolve();
      else setTimeout(check, 10);
    };
    if (parallel) check();
    else setTimeout(check, 10);
  });
}

function shadowWarmScene(root, cam) {
  const list = [];
  const seen = new Set();
  const one = (object, material) => {
    if (!material || material.visible === false) return;
    const geo = object.geometry;
    if (!geo || !geo.attributes) return;
    const a = geo.attributes;
    const mo = geo.morphAttributes || {};
    const custom = object.customDepthMaterial;
    const side = material.shadowSide !== null && material.shadowSide !== undefined ? material.shadowSide : SHADOW_SIDE[material.side];
    const cut = material.alphaTest > 0;
    const unique = !custom && ((material.displacementMap && material.displacementScale !== 0) || (material.alphaMap && cut) || (material.map && cut));
    const sig =
      (custom ? custom.uuid : unique ? material.uuid : 'd') + '|' + side + '|' + (cut ? 1 : 0) + (material.map ? 'm' + material.map.channel : '') + (material.alphaMap ? 'a' + material.alphaMap.channel : '') +
      '|' + (object.isInstancedMesh ? 'i' + (object.instanceColor ? 'c' : '') + (object.morphTexture ? 'm' : '') : '') + (object.isBatchedMesh ? 'b' + (object._colorsTexture ? 'c' : '') : '') +
      (object.isSkinnedMesh ? 's' : '') + (object.isPoints ? 'p' : '') + (object.isLine ? 'l' : '') +
      '|' + (a.uv ? 'u' : '') + (a.uv1 ? '1' : '') + (a.uv2 ? '2' : '') + (a.uv3 ? '3' : '') + (a.color ? 'c' + a.color.itemSize : '') +
      '|' + (mo.position ? mo.position.length : 0) + (mo.normal ? 'n' : '') + (mo.color ? 'c' : '') + (material.wireframe ? 'w' : '');
    if (seen.has(sig)) return;
    seen.add(sig);
    const dm = custom || warmDepthMaterial(sig);
    // (what WebGLShadowMap.getDepthMaterial copies over before the draw)
    dm.visible = material.visible;
    dm.wireframe = material.wireframe;
    dm.side = side;
    dm.alphaMap = material.alphaMap;
    dm.alphaTest = material.alphaTest;
    dm.map = material.map;
    dm.clipShadows = material.clipShadows;
    dm.clippingPlanes = material.clippingPlanes;
    dm.clipIntersection = material.clipIntersection;
    dm.displacementMap = material.displacementMap;
    dm.displacementScale = material.displacementScale;
    dm.displacementBias = material.displacementBias;
    const proxy = Object.create(object);
    proxy.material = dm;
    proxy.children = [];
    list.push(proxy);
  };
  root.traverseVisible((object) => {
    if (!object.castShadow || !(object.isMesh || object.isLine || object.isPoints)) return;
    if (cam && !object.layers.test(cam.layers)) return;
    const material = object.material;
    if (Array.isArray(material)) for (let i = 0; i < material.length; i++) one(object, material[i]);
    else one(object, material);
  });
  if (list.length === 0) return null;
  if (!warmScene) warmScene = new THREE.Scene();
  // (not .add(): a proxy must not change the parent of the object it stands for)
  warmScene.children = list;
  return warmScene;
}

export const renderer = registerSystem({
  name: 'renderer',
  order: 10,
  critical: true,
  runWhenPaused: true,

  /** THREE.WebGLRenderer */
  three: null,
  /** THREE.Scene (also G.scene) */
  scene: null,
  /** THREE.PerspectiveCamera (also G.camera) */
  camera: null,
  /** the <canvas> element */
  canvas: null,
  /** the portrait frame element (#game) */
  frame: null,
  /** frame size in CSS px */
  width: 390,
  height: 844,
  /** effective pixel ratio of the back buffer */
  pixelRatio: 1,
  /** true while the WebGL context is lost */
  contextLost: false,
  /** number of context losses since boot */
  contextLosses: 0,
  /** true after a restore that cannot rebuild its GPU resources: the page has to be reloaded */
  contextNeedsReload: false,
  /** GPU / driver string (may be empty) */
  gpu: '',
  /** the THREE namespace, for modules that want constants without importing */
  THREE,

  /** Scene grading set by the sky every frame (see `grade` above); multiplied with `post`. */
  grade,

  /**
   * overrideActive → true while `setOverride` renders another scene (preview3d, showcase, studio).
   * The sky then writes a neutral grade (`resetGrade()`) instead of the time-of-day one.
   */
  get overrideActive() {
    return !!overrideScene;
  },

  /** resetGrade() — puts the scene grade back to neutral (exposure 1, no lift / gain / tint). */
  resetGrade() {
    neutralGrade();
  },

  /** Post-processing controls. */
  post: {
    /** current parameter values (read-only snapshot object, updated by set) */
    params: postParams,
    /** false = skip bloom / grading and tone-map only (debug) */
    enabled: true,

    /**
     * post.set(key, value) — sets a post-processing parameter:
     * exposure, saturation, contrast, tint (hex | THREE.Color | [r,g,b]), vignette, damageFlash,
     * underwater, blur, speedLines, grain, fade (0..1), godRays (0..1 light-shaft multiplier,
     * high tiers only), sharpen (extra 0..1 on top of the automatic render-scale sharpening),
     * radialBlur (0..1 zoom blur), bloomStrength, bloomThreshold, bloomKnee, bloomRadius.
     * Unknown keys warn once.
     * @param {string} key
     * @param {any} value
     */
    set(key, value) {
      if (!(key in POST_DEFAULTS)) {
        if (!warnedPost.has(key)) {
          warnedPost.add(key);
          console.warn('[MUGEN] renderer.post.set: unknown key "' + key + '"');
        }
        return;
      }
      if (key === 'tint') {
        postParams.tint = value;
        setTint(value);
        return;
      }
      const v = Number(value);
      if (!Number.isFinite(v)) return;
      postParams[key] = v;
    },

    /**
     * post.get(key) → current value of a parameter.
     * @param {string} key
     * @returns {any}
     */
    get(key) {
      return postParams[key];
    },

    /**
     * post.reset() — restores every parameter to its default.
     */
    reset() {
      for (const key in POST_DEFAULTS) this.set(key, POST_DEFAULTS[key]);
    },
  },

  init() {
    frameEl = document.getElementById('game');
    if (!frameEl) {
      frameEl = document.createElement('div');
      frameEl.id = 'game';
      frameEl.style.cssText = 'position:fixed;inset:0;overflow:hidden;background:#000';
      document.body.appendChild(frameEl);
    }
    canvas = frameEl.querySelector('canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'canvas';
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
      frameEl.insertBefore(canvas, frameEl.firstChild);
    }

    three = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: G.flags.test === true,
      failIfMajorPerformanceCaveat: false,
    });
    // release: no getProgramInfoLog / getShaderInfoLog / LINK_STATUS round trip after every link
    // (each one blocks until the driver finished compiling); dev + test builds keep the checks
    three.debug.checkShaderErrors = G.flags.dev === true || G.flags.test === true || G.flags.debug === true;
    const gl = three.getContext();
    hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      this.gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    } catch (_) {
      this.gpu = '';
    }
    G.quality.refineForGPU(this.gpu);

    three.outputColorSpace = THREE.SRGBColorSpace;
    three.toneMapping = THREE.NoToneMapping;
    three.autoClear = false;
    three.info.autoReset = false;
    three.sortObjects = true;
    three.setClearColor(0x0b0e14, 1);

    scene = new THREE.Scene();
    scene.name = 'world';
    camera = new THREE.PerspectiveCamera(CONFIG.CAMERA_FOV, 390 / 844, CONFIG.CAMERA_NEAR, CONFIG.CAMERA_FAR);
    camera.position.set(0, 3, -8);
    camera.lookAt(0, 1, 0);
    camera.layers.enable(CONFIG.LAYER_FX);
    camera.layers.enable(CONFIG.LAYER_UI3D);
    scene.add(camera);

    this.three = three;
    this.scene = scene;
    this.camera = camera;
    this.canvas = canvas;
    this.frame = frameEl;
    G.scene = scene;
    G.camera = camera;

    // post pipeline
    fsGeo = new THREE.BufferGeometry();
    fsGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    fsMesh = new THREE.Mesh(fsGeo, null);
    fsMesh.frustumCulled = false;
    fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    matPrefilter = makePassMaterial(FRAG_PREFILTER, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: new THREE.Vector2(postParams.bloomThreshold, postParams.bloomKnee) },
    });
    matDown = makePassMaterial(FRAG_DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    matUp = makePassMaterial(FRAG_UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } }, true);
    matComposite = makePassMaterial(FRAG_COMPOSITE, {
      tScene: { value: null },
      tBloom: { value: null },
      tRays: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uTime: { value: 0 },
      uLift: { value: new THREE.Vector3(0, 0, 0) },
      uToe: { value: new THREE.Vector2(0, 0.06) },
      uGamma: { value: new THREE.Vector3(1, 1, 1) },
      uGain: { value: new THREE.Vector3(1, 1, 1) },
      uRays: { value: new THREE.Vector3(0, 0, 0) },
      uRadial: { value: 0 },
      uSharpen: { value: 0 },
      uExposure: { value: postParams.exposure },
      uBloom: { value: postParams.bloomStrength },
      uSaturation: { value: postParams.saturation },
      uContrast: { value: postParams.contrast },
      uTint: { value: new THREE.Color(0xffffff) },
      uVignette: { value: postParams.vignette },
      uDamage: { value: 0 },
      uUnderwater: { value: 0 },
      uBlur: { value: 0 },
      uSpeed: { value: 0 },
      uGrain: { value: 0 },
      uFade: { value: 0 },
    });
    matComposite.defines = { AA: 0 };
    matRays = makePassMaterial(FRAG_RAYS, {
      tSrc: { value: null },
      uSun: { value: new THREE.Vector2(0.5, 0.5) },
      uAspect: { value: 0.46 },
      uDensity: { value: 0.85 },
    });
    setTint(postParams.tint);
    this._blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this._blackTex.needsUpdate = true;

    applyQualitySettings();
    applySize(this);

    // resize handling
    const flag = () => {
      needsResize = true;
    };
    try {
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(flag).observe(frameEl);
    } catch (_) {
      /* ignore */
    }
    window.addEventListener('resize', flag);
    window.addEventListener('orientationchange', flag);

    G.events.on('quality:change', (e) => {
      needsResize = true;
      if (e.reason === 'level' || e.reason === 'detect') {
        needsTargets = true;
        applyQualitySettings();
      }
      // apply now: the canvas back buffer always matches G.quality.pixelRatio after the event
      // (deferring to the next render left a window where the two disagreed)
      if (three && !this.contextLost) {
        try {
          applySize(this);
        } catch (err) {
          reportError(err, 'renderer', 'quality:change');
        }
      }
    });

    // context loss (phones: the GPU process ran out of memory, or the tab sat in the background).
    // The loop is suspended and main.js shows the notice (`renderer:contextlost`). A restored
    // context is only usable when every GPU resource can be re-created: geometry whose CPU copy
    // was released after its upload (G.geomem) and textures without a generator cannot, so the
    // restore event then carries {reload: true} and the game stays suspended until the reload.
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.contextLosses++;
      G.suspend('contextlost', true);
      reportError(new Error('WebGL context lost'), 'renderer', 'contextlost');
      G.events.emit('renderer:contextlost', { count: this.contextLosses });
    });
    canvas.addEventListener('webglcontextrestored', () => {
      let reload = !!(G.geomem && G.geomem.released > 0);
      try {
        const T = G.textures;
        if (T && typeof T.regenerateAll === 'function' && !reload) {
          const r = T.regenerateAll();
          if (r && r.lost > 0) reload = true;
        }
      } catch (err) {
        reportError(err, 'renderer', 'contextrestored');
        reload = true;
      }
      // a synthetic event (tests) lost nothing
      if (G.flags.test && !three.getContext().isContextLost()) reload = false;
      this.contextNeedsReload = reload;
      if (reload) {
        G.events.emit('renderer:contextrestored', { reload: true });
        return;
      }
      this.contextLost = false;
      needsTargets = true;
      needsResize = true;
      // render-target contents are gone: rebuild the default environment if it is in use.
      // Modules that own render targets (sky, water ...) listen to `renderer:contextrestored`.
      const old = defaultEnv;
      defaultEnv = null;
      if (old) {
        try {
          const fresh = this.getDefaultEnvironment();
          if (scene.environment === old) scene.environment = fresh;
          if (overrideScene && overrideScene.environment === old) overrideScene.environment = fresh;
          old.dispose();
        } catch (err) {
          reportError(err, 'renderer', 'contextrestored');
        }
      }
      G.suspend('contextlost', false);
      G.events.emit('renderer:contextrestored', { reload: false });
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  },

  /**
   * render(dt) — renders one frame through the post pipeline. Called by the core loop.
   * @param {number} [dt] real seconds since the previous frame (drives time-based effects)
   */
  render(dt = 0) {
    if (!three || this.contextLost) return;
    if (needsResize || needsTargets) applySize(this);
    const activeScene = overrideScene || scene;
    const activeCamera = overrideCamera || camera;
    const info = three.info;
    info.reset();

    runHooks('beforeScene', rtScene, dt);

    three.setRenderTarget(rtScene);
    three.autoClear = true;
    three.render(activeScene, activeCamera);
    three.autoClear = false;
    lastInfo.drawCalls = info.render.calls;
    lastInfo.tris = info.render.triangles;
    lastInfo.points = info.render.points;
    lastInfo.lines = info.render.lines;

    runHooks('afterScene', rtScene, dt);

    const uni = matComposite.uniforms;
    const P = postParams;
    let bloomTex = this._blackTex;
    let raysTex = this._blackTex;
    let raysOn = false;
    if (this.post.enabled && bloomMips.length > 0 && P.bloomStrength > 0) {
      // prefilter + downsample chain
      matPrefilter.uniforms.tSrc.value = rtScene.texture;
      matPrefilter.uniforms.uTexel.value.set(1 / bufferW, 1 / bufferH);
      matPrefilter.uniforms.uThreshold.value.set(P.bloomThreshold, Math.max(1e-3, P.bloomKnee));
      drawPass(matPrefilter, bloomMips[0]);
      for (let i = 1; i < bloomMips.length; i++) {
        const src = bloomMips[i - 1];
        matDown.uniforms.tSrc.value = src.texture;
        matDown.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        drawPass(matDown, bloomMips[i]);
      }
      // light shafts from the bright pass (before the upsample chain overwrites it)
      raysOn = this._raysSetup(activeCamera);
      if (raysOn) {
        matRays.uniforms.tSrc.value = bloomMips[Math.min(2, bloomMips.length - 1)].texture;
        drawPass(matRays, rtRays);
        raysTex = rtRays.texture;
      }
      // additive upsample chain back to mip 0
      const radius = P.bloomRadius;
      let norm = 1;
      let w = 1;
      for (let i = bloomMips.length - 1; i > 0; i--) {
        const src = bloomMips[i];
        matUp.uniforms.tSrc.value = src.texture;
        matUp.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        matUp.uniforms.uWeight.value = radius;
        drawPass(matUp, bloomMips[i - 1]);
        w *= radius;
        norm += w;
      }
      bloomTex = bloomMips[0].texture;
      uni.uBloom.value = P.bloomStrength / norm;
    } else {
      uni.uBloom.value = 0;
    }

    const on = this.post.enabled;
    uni.tScene.value = rtScene.texture;
    uni.tBloom.value = bloomTex;
    uni.tRays.value = raysTex;
    if (!raysOn) uni.uRays.value.set(0, 0, 0);
    uni.uTexel.value.set(1 / bufferW, 1 / bufferH);
    uni.uTime.value = G.time.now % 3600;
    uni.uExposure.value = P.exposure * (on ? grade.exposure : 1);
    uni.uSaturation.value = on ? P.saturation * grade.saturation : 1;
    uni.uContrast.value = on ? P.contrast * grade.contrast : 1;
    uni.uTint.value.copy(postTint);
    if (on) {
      uni.uTint.value.multiply(grade.tint);
      uni.uLift.value.set(grade.lift.r, grade.lift.g, grade.lift.b);
      uni.uToe.value.set(grade.toe > 0 ? grade.toe : 0, grade.toeK > 0 ? grade.toeK : 0.06);
      uni.uGamma.value.set(grade.gamma.r, grade.gamma.g, grade.gamma.b);
      uni.uGain.value.set(grade.gain.r, grade.gain.g, grade.gain.b);
    } else {
      uni.uLift.value.set(0, 0, 0);
      uni.uToe.value.set(0, 0.06);
      uni.uGamma.value.set(1, 1, 1);
      uni.uGain.value.set(1, 1, 1);
    }
    uni.uVignette.value = on ? P.vignette : 0;
    uni.uDamage.value = P.damageFlash;
    uni.uUnderwater.value = P.underwater;
    uni.uBlur.value = P.blur;
    uni.uSpeed.value = P.speedLines;
    uni.uRadial.value = Math.max(P.radialBlur, P.speedLines * 0.6);
    uni.uGrain.value = on ? P.grain : 0;
    uni.uFade.value = P.fade;
    // sharpen to compensate a reduced render scale (the browser upscales the canvas)
    const rs = G.quality.renderScale || 1;
    uni.uSharpen.value = on ? Math.min(0.9, Math.max(0, (1 - rs) * 1.4) + P.sharpen) : 0;
    drawPass(matComposite, null);

    runHooks('afterPost', null, dt);

    lastInfo.postCalls = info.render.calls - lastInfo.drawCalls;
    lastInfo.frame = G.time.frame;
  },

  /**
   * precompile(maxMs = 15000) → Promise<{programs, ms, parallel}>. Creates the shader programs
   * the next frame needs before that frame is drawn: every material of the scene with the lights,
   * shadows, fog and environment of the scene and the HDR target bound (the program keys of the
   * real pass), plus the post passes. With KHR_parallel_shader_compile the driver compiles them
   * on its own threads while the caller's loading screen keeps animating; the promise resolves
   * when they are linked (or after `maxMs`). Without the extension this only front-loads the
   * work. The depth programs of the shadow pass are created the same way (see shadowWarmScene).
   * May be called again: materials that already have their program cost a key comparison only.
   * @param {number} [maxMs]
   * @returns {Promise<{programs: number, ms: number, parallel: boolean}>}
   */
  precompile(maxMs = 15000) {
    const t0 = performance.now();
    const out = { programs: 0, ms: 0, parallel: false };
    if (!three || this.contextLost) return Promise.resolve(out);
    const before = three.info.programs ? three.info.programs.length : 0;
    let wait = null;
    let waitShadow = null;
    try {
      if (needsResize || needsTargets) applySize(this);
      out.parallel = !!three.extensions.get('KHR_parallel_shader_compile');
      const activeScene = overrideScene || scene;
      const activeCamera = overrideCamera || camera;
      activeScene.updateMatrixWorld();
      activeCamera.updateMatrixWorld();
      // the passes that run before the scene (sky environment, reflections ...) change what the
      // scene's materials compile against: run them as the frame would
      runHooks('beforeScene', rtScene, 0);
      const prev = three.getRenderTarget();
      three.setRenderTarget(rtScene);
      wait = compileWait(three, activeScene, activeCamera, null, t0 + maxMs);
      // post passes: linear targets, then the final blit to the canvas (sRGB output key)
      const passes = [matPrefilter, matDown, matUp, matRays];
      three.setRenderTarget(bloomMips.length > 0 ? bloomMips[0] : rtScene);
      for (let i = 0; i < passes.length; i++) {
        if (!passes[i]) continue;
        fsMesh.material = passes[i];
        three.compile(fsMesh, fsCam);
      }
      three.setRenderTarget(null);
      fsMesh.material = matComposite;
      three.compile(fsMesh, fsCam);
      // shadow pass: the depth-material variants of the casters (compiled with the scene's
      // lights; the shadow pass finds them in the program cache by their key)
      if (three.shadowMap.enabled) {
        three.setRenderTarget(rtScene);
        const proxies = shadowWarmScene(activeScene, activeCamera);
        if (proxies) {
          // (the shadow pass draws without a scene: no fog in its program keys)
          const fog = activeScene.fog;
          activeScene.fog = null;
          try {
            waitShadow = compileWait(three, proxies, activeCamera, activeScene, t0 + maxMs);
          } finally {
            activeScene.fog = fog;
          }
        }
      }
      three.setRenderTarget(prev);
    } catch (err) {
      reportError(err, 'renderer', 'precompile');
    }
    const done = () => {
      out.programs = (three.info.programs ? three.info.programs.length : 0) - before;
      out.ms = performance.now() - t0;
      return out;
    };
    if (!wait && !waitShadow) return Promise.resolve(done());
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve(done());
      };
      Promise.all([wait, waitShadow]).then(finish, finish);
      setTimeout(finish, Math.max(0, maxMs));
    });
  },

  /** light-shaft pass parameters for this frame → true when the pass should run */
  _raysSetup(cam) {
    if (!rtRays || bloomMips.length < 2 || overrideScene) return false;
    const k = grade.rays * postParams.godRays;
    if (!(k > 0.01)) return false;
    const sky = G.sky;
    if (!sky || !sky.sunDir) return false;
    cam.getWorldDirection(_camDir);
    const facing = _camDir.dot(sky.sunDir);
    if (facing < 0.05) return false;
    _sunNdc.copy(sky.sunDir).multiplyScalar(1000).add(cam.getWorldPosition(_v)).project(cam);
    const sx = _sunNdc.x * 0.5 + 0.5;
    const sy = _sunNdc.y * 0.5 + 0.5;
    if (sx < -0.25 || sx > 1.25 || sy < -0.25 || sy > 1.25) return false;
    matRays.uniforms.uSun.value.set(sx, sy);
    matRays.uniforms.uAspect.value = this.width / Math.max(1, this.height);
    const edge = Math.max(Math.abs(sx - 0.5), Math.abs(sy - 0.5));
    const s = k * smooth01((facing - 0.05) / 0.5) * smooth01((0.75 - edge) / 0.3) * 0.6;
    const c = grade.sunColor;
    matComposite.uniforms.uRays.value.set(c.r * s, c.g * s, c.b * s);
    return true;
  },

  /**
   * resize() — forces the frame size / pixel ratio to be re-read before the next render.
   */
  resize() {
    needsResize = true;
  },

  /**
   * info() → {drawCalls, tris, points, lines, postCalls, programs, geometries, textures, width,
   * height, bufferWidth, bufferHeight, pixelRatio, hdr, msaa, frame}. Scene statistics of the
   * last rendered frame (drawCalls / tris exclude the post passes).
   * @returns {object}
   */
  info() {
    if (three) {
      lastInfo.programs = three.info.programs ? three.info.programs.length : 0;
      lastInfo.geometries = three.info.memory.geometries;
      lastInfo.textures = three.info.memory.textures;
    }
    lastInfo.width = this.width;
    lastInfo.height = this.height;
    lastInfo.bufferWidth = bufferW;
    lastInfo.bufferHeight = bufferH;
    lastInfo.pixelRatio = this.pixelRatio;
    lastInfo.hdr = hdr;
    return lastInfo;
  },

  /**
   * addPassHook(fn, stage='afterScene') → remove(). Registers `fn(ctx)` called every frame with
   * ctx = {three, scene, camera, target, width, height, dt, stage}. Stages:
   * 'beforeScene' (before the main pass), 'afterScene' (HDR target still holds the scene —
   * render extra passes into `ctx.target`), 'afterPost' (after the final blit to the canvas).
   * @param {(ctx: object) => void} fn
   * @param {'beforeScene'|'afterScene'|'afterPost'} [stage]
   * @returns {() => void}
   */
  addPassHook(fn, stage = 'afterScene') {
    const list = hooks[stage] || hooks.afterScene;
    list.push(fn);
    return () => {
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  },

  /**
   * setOverride(scene | null, camera | null) — renders another scene / camera through the same
   * pipeline instead of the world (model viewer, photo studio). Pass nulls to restore.
   * @param {THREE.Scene|null} sceneOverride
   * @param {THREE.Camera|null} cameraOverride
   */
  setOverride(sceneOverride, cameraOverride) {
    const had = !!overrideScene;
    overrideScene = sceneOverride || null;
    overrideCamera = cameraOverride || null;
    // previews are graded neutrally (the sky keeps it neutral while the override is active and
    // restores the world grade on its next refresh)
    if (overrideScene && !had) neutralGrade();
    if (overrideCamera && overrideCamera.isPerspectiveCamera) {
      overrideCamera.aspect = this.width / this.height;
      overrideCamera.updateProjectionMatrix();
    }
  },

  /**
   * getDefaultEnvironment() → THREE.Texture (PMREM). A neutral procedural sky environment for
   * PBR reflections, generated lazily. The sky module replaces `scene.environment` later.
   * @returns {THREE.Texture}
   */
  getDefaultEnvironment() {
    if (defaultEnv) return defaultEnv;
    const pmrem = new THREE.PMREMGenerator(three);
    const envScene = new THREE.Scene();
    const geo = new THREE.SphereGeometry(40, 32, 16);
    const mat = new THREE.ShaderMaterial({
      vertexShader: ENV_VERT,
      fragmentShader: ENV_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
    });
    envScene.add(new THREE.Mesh(geo, mat));
    const prevTarget = three.getRenderTarget();
    // a smooth gradient: prefiltered from a 64² cube (PMREM target 0.7 MB) — fromScene always
    // works at 256² (a 768 × 1024 half-float target, 6 MB, kept for the whole session)
    let cube = null;
    try {
      cube = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType, generateMipmaps: false });
      const cubeCam = new THREE.CubeCamera(0.1, 100, cube);
      const tm = three.toneMapping;
      three.toneMapping = THREE.NoToneMapping;
      cubeCam.update(three, envScene);
      three.toneMapping = tm;
      defaultEnv = pmrem.fromCubemap(cube.texture).texture;
    } catch (err) {
      reportError(err, 'renderer', 'defaultEnvironment');
      defaultEnv = pmrem.fromScene(envScene, 0.02).texture;
    }
    if (cube) cube.dispose();
    three.setRenderTarget(prevTarget);
    three.autoClear = false;
    pmrem.dispose();
    geo.dispose();
    mat.dispose();
    return defaultEnv;
  },

  /**
   * useDepthTexture(on=true) → THREE.DepthTexture | null. Attaches a sampleable depth texture to
   * the HDR scene target (soft particles, water). Available as `G.renderer.depthTexture` after
   * the next frame.
   * @param {boolean} [on]
   * @returns {THREE.DepthTexture|null}
   */
  useDepthTexture(on = true) {
    if (depthTextureWanted !== !!on) {
      depthTextureWanted = !!on;
      needsTargets = true;
      if (three && !this.contextLost) applySize(this);
    }
    return this.depthTexture;
  },

  /** depthTexture → the scene depth texture, or null when not enabled. */
  get depthTexture() {
    return rtScene ? rtScene.depthTexture : null;
  },

  /** sceneTarget → the HDR WebGLRenderTarget the world is rendered into. */
  get sceneTarget() {
    return rtScene;
  },

  /**
   * worldToScreen(pos, out) → out {x, y, z, visible}. Projects a world position to frame CSS
   * px. `visible` is false behind the camera or outside the frame. Uses the camera matrices of
   * the current frame (call `camera.updateMatrixWorld()` first if you moved it this frame).
   * @param {{x:number,y:number,z:number}} pos
   * @param {{x:number,y:number,z:number,visible:boolean}} out
   * @returns {{x:number,y:number,z:number,visible:boolean}}
   */
  worldToScreen(pos, out) {
    const cam = overrideCamera || camera;
    _v.set(pos.x, pos.y, pos.z).applyMatrix4(cam.matrixWorldInverse);
    const behind = _v.z > -cam.near;
    _v.applyMatrix4(cam.projectionMatrix);
    out.x = (_v.x * 0.5 + 0.5) * this.width;
    out.y = (-_v.y * 0.5 + 0.5) * this.height;
    out.z = _v.z;
    out.visible = !behind && _v.x >= -1 && _v.x <= 1 && _v.y >= -1 && _v.y <= 1;
    if (behind) out.z = 2;
    return out;
  },
});

export default renderer;
