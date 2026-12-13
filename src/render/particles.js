// MUGEN CITY — particles (G.particles, ARCHITECTURE §17). Owner: fx module.
//
// GPU-instanced, stateless particles: the CPU writes one instance record per particle at spawn
// time (position, velocity, spawn time, life, size, rotation, preset row, tint, floor height)
// into ring buffers; the vertex shader evaluates the whole motion analytically (drag towards
// the wind, gravity / buoyancy, turbulence, spin, ground slide / kill) and samples per-preset
// curves (size, albedo + alpha, HDR emissive + additivity) from a float parameter texture.
// Smoke is lit by the sky's sun / ambient through atlas normals (dark at night); fire and sparks
// are emissive HDR (bloom). Premultiplied blending lets one particle go from additive glow to
// occluding smoke (explosions).
//
// Draw calls: 'soft' pool + 'glow' pool (additive, drawn after) + lit debris mesh — at most 3,
// whatever the particle count. Emitters spawn sub-frame interpolated particles, are culled /
// thinned by camera distance and scaled by G.quality 'particleCap'; nothing allocates per frame.
//
//   G.particles.emit(preset, pos, {dir, normal, velocity, count, scale, color, speed, life,
//                                  delay, alpha, floor}) → boolean
//   G.particles.emitter(preset, {pos, dir, velocity, rate, scale, color, follow, offset, duration,
//                                cull}) → {pos, dir, velocity, rate, scale, color, active, alive, stop()}
// Unknown presets are ignored with one warning.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { FOG_FUNC_GLSL, FOG_UNIFORMS } from './atmosphere.js';
import { buildParticleAtlas, cellIndex, PARTICLE_GRID, runSync } from './fx_atlas.js';
import { DEFAULTS, PRESETS } from './fx_presets.js';
import { DebrisPool } from './fx_debris.js';
import { addRange } from './fx_util.js';

const PARAM_W = 24; // texels per preset row
const ALIGN = { billboard: 0, velocity: 1, flat: 2 };
const NO_FLOOR = -1e5;

// --------------------------------------------------------------------------------------------
// preset compilation
// --------------------------------------------------------------------------------------------

const _col = new THREE.Color();
const _col2 = new THREE.Color();

function rampSample(keys, t, out, isEmissive) {
  // keys: [[t, hex, a(, b)]] → linear colour (× intensity for emissive) + 4th channel
  let k0 = keys[0];
  let k1 = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i][0] && t <= keys[i + 1][0]) {
      k0 = keys[i];
      k1 = keys[i + 1];
      break;
    }
  }
  if (t <= keys[0][0]) k0 = k1 = keys[0];
  if (t >= keys[keys.length - 1][0]) k0 = k1 = keys[keys.length - 1];
  const span = k1[0] - k0[0];
  const f = span > 1e-6 ? (t - k0[0]) / span : 0;
  _col.setHex(k0[1]);
  _col2.setHex(k1[1]);
  if (isEmissive) {
    _col.multiplyScalar(k0[2]);
    _col2.multiplyScalar(k1[2]);
  }
  _col.lerp(_col2, f);
  out[0] = _col.r;
  out[1] = _col.g;
  out[2] = _col.b;
  const a0 = isEmissive ? (k0[3] === undefined ? 1 : k0[3]) : k0[2];
  const a1 = isEmissive ? (k1[3] === undefined ? 1 : k1[3]) : k1[2];
  out[3] = a0 + (a1 - a0) * f;
  return out;
}

function compilePresets() {
  const names = Object.keys(PRESETS);
  const list = [];
  const map = Object.create(null);
  const data = new Float32Array(PARAM_W * 4 * names.length);
  const tmp = [0, 0, 0, 0];
  names.forEach((name, row) => {
    const d = Object.assign({}, DEFAULTS, PRESETS[name]);
    const glow = d.pool === 'glow';
    let f0 = 0;
    let fn = 1;
    if (Array.isArray(d.tile)) {
      f0 = cellIndex(d.tile[0]);
      fn = Math.max(1, d.tile[1] | 0);
    } else f0 = cellIndex(d.tile);
    const o = row * PARAM_W * 4;
    const put = (texel, a, b, c, e) => {
      const k = o + texel * 4;
      data[k] = a;
      data[k + 1] = b;
      data[k + 2] = c;
      data[k + 3] = e;
    };
    put(0, d.gravity, d.drag, d.wind, d.turb);
    put(1, f0, fn, d.anim, d.stretch);
    put(2, ALIGN[d.align] || 0, d.floor, d.tumble, d.spin);
    put(3, glow ? 0 : d.lit, d.heat, d.nearFade, d.flicker);
    const sr = d.sizeRamp;
    put(4, sr[0], sr[1], sr[2], sr[3]);
    put(5, sr[4], sr[5], sr[6], sr[7]);
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      rampSample(d.albedo, t, tmp, false);
      if (glow) tmp[0] = tmp[1] = tmp[2] = 0;
      put(8 + i, tmp[0], tmp[1], tmp[2], tmp[3]);
      if (d.emissive) {
        rampSample(d.emissive, t, tmp, true);
        if (glow) tmp[3] = 1;
      } else {
        tmp[0] = tmp[1] = tmp[2] = 0;
        tmp[3] = glow ? 1 : 0;
      }
      put(16 + i, tmp[0], tmp[1], tmp[2], tmp[3]);
    }
    const colors = d.color === null || d.color === undefined ? null : (Array.isArray(d.color) ? d.color : [d.color]).map((h) => new THREE.Color(h));
    let debris = null;
    if (d.pool === 'debris' && d.debris) {
      const db = d.debris;
      debris = {
        shape: db.shape,
        rough: db.rough === undefined ? 0.8 : db.rough,
        metal: db.metal || 0,
        bounce: db.bounce === undefined ? 0.3 : db.bounce,
        spin: db.spin === undefined ? 8 : db.spin,
        colors: (db.color || [0x808080]).map((h) => new THREE.Color(h)),
      };
    }
    const c = {
      name,
      row,
      pool: d.pool,
      count: d.count,
      speed: d.speed,
      spread: d.spread,
      hemi: !!d.hemi,
      up: d.up,
      life: d.life,
      size: d.size,
      rot: d.rot,
      floor: d.floor,
      colors,
      colorVar: d.colorVar,
      jitter: d.jitter,
      disc: !!d.disc,
      radial: !!d.radial,
      inherit: d.inherit,
      delay: d.delay,
      sub: null,
      subRaw: d.sub,
      debris,
      cull: d.cull,
      lifeMax: d.life[1] + (d.delay ? d.delay[1] : 0),
      ramps: { albedo: d.albedo, emissive: d.emissive || null },
    };
    list.push(c);
    map[name] = c;
  });
  // resolve sub presets
  for (const c of list) {
    if (!c.subRaw) continue;
    c.sub = [];
    for (const s of c.subRaw) {
      const sc = map[s[0]];
      if (!sc) continue;
      c.sub.push({ def: sc, count: s[1] === undefined ? 1 : s[1], scale: s[2] === undefined ? 1 : s[2], speed: s[3] === undefined ? 1 : s[3], color: s[4] === undefined ? null : new THREE.Color(s[4]) });
    }
    if (c.sub.length === 0) c.sub = null;
  }
  return { list, map, data, rows: names.length };
}

// --------------------------------------------------------------------------------------------
// shaders
// --------------------------------------------------------------------------------------------

const VERT = /* glsl */ `
precision highp float;
precision highp int;
attribute vec4 iA; // pos.xyz, t0
attribute vec4 iB; // vel.xyz, life
attribute vec4 iC; // size, rot0, row + seed, floorY
attribute vec4 iD; // tint.rgb, alpha
uniform sampler2D tParams;
uniform float uTime;
uniform vec3 uWind;
uniform vec3 uSunDir;
uniform float uGrid;
varying vec4 vUv;
varying float vBlend;
varying vec4 vAlb;
varying vec4 vEmi;
varying vec3 vL;
varying vec4 vMisc;
varying vec4 vFog;
${FOG_FUNC_GLSL}
vec4 P(int r, int i) { return texelFetch(tParams, ivec2(i, r), 0); }
float rampS(int r, float t) {
  float x = clamp(t, 0.0, 1.0) * 7.0;
  int i = int(min(floor(x), 6.0));
  float f = x - float(i);
  int j = i + 1;
  vec4 va = P(r, 4 + i / 4);
  vec4 vb = P(r, 4 + j / 4);
  return mix(va[i - (i / 4) * 4], vb[j - (j / 4) * 4], f);
}
vec4 rampV(int r, int base, float t) {
  float x = clamp(t, 0.0, 1.0) * 7.0;
  int i = int(min(floor(x), 6.0));
  return mix(P(r, base + i), P(r, base + i + 1), x - float(i));
}
vec2 cellUv(float c, vec2 uv) {
  float col = mod(c, uGrid);
  float row = floor(c / uGrid);
  return (vec2(col, row) + uv) / uGrid;
}
void main() {
  float life = iB.w;
  float age = uTime - iA.w;
  float t = age / max(life, 1e-4);
  vMisc = vec4(0.0);
  if (life <= 0.0 || t < 0.0 || t > 1.0) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }
  int row = int(floor(iC.z));
  float seed = fract(iC.z);
  vec4 p0 = P(row, 0);
  vec4 p1 = P(row, 1);
  vec4 p2 = P(row, 2);
  vec4 p3 = P(row, 3);
  // ---- analytic motion: drag relaxes towards (wind + gravity / drag)
  float k = max(p0.y, 1e-3);
  vec3 vt = uWind * p0.z + vec3(0.0, -p0.x / k, 0.0);
  float e = exp(-k * age);
  float ie = (1.0 - e) / k;
  vec3 pos = iA.xyz + vt * age + (iB.xyz - vt) * ie;
  vec3 vel = vt + (iB.xyz - vt) * e;
  if (p0.w > 0.0) {
    float s = seed * 61.0;
    vec3 ph = vec3(s, s * 1.7 + 2.0, s * 2.3 + 4.0);
    vec3 w = vec3(1.3, 0.9, 1.1);
    pos += p0.w * (cos(ph) - cos(w * age + ph)) / w * vec3(1.0, 0.45, 1.0);
    vel += p0.w * sin(w * age + ph) * vec3(1.0, 0.45, 1.0);
  }
  float floorY = iC.w;
  float fmode = p2.y;
  if (fmode > 2.5 && pos.y < floorY - 0.03) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }
  if (fmode > 1.5 && fmode < 2.5 && pos.y < floorY + 0.015) {
    pos.y = floorY + 0.015;
    vel.y = 0.0;
  }
  // ---- size, rotation, tumble
  float sz = iC.x * rampS(row, t);
  float sgn = fract(seed * 7.31) < 0.5 ? -1.0 : 1.0;
  float rot = iC.y + p2.w * sgn * (0.5 + fract(seed * 3.7)) * ie;
  float cr = cos(rot);
  float sr = sin(rot);
  float wscale = 1.0;
  float back = 1.0;
  if (p2.z > 0.0) {
    float cw = cos(seed * 6.283 + age * p2.z * (0.6 + fract(seed * 5.3)));
    wscale = max(abs(cw), 0.1);
    back = cw < 0.0 ? -1.0 : 1.0;
  }
  // ---- placement
  vec3 Lv = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
  vec4 mv;
  vec3 worldOff;
  vec2 corner = position.xy;
  float alignMode = p2.x;
  if (alignMode > 1.5) {
    // flat on the ground plane
    float cx = corner.x * sz * wscale;
    float cy = corner.y * sz;
    worldOff = vec3(cr * cx - sr * cy, 0.0, -(sr * cx + cr * cy));
    mv = viewMatrix * vec4(pos + worldOff, 1.0);
    vec3 ax = vec3(cr, 0.0, -sr);
    vec3 ay = vec3(-sr, 0.0, -cr);
    vL = vec3(dot(uSunDir, ax), dot(uSunDir, ay), uSunDir.y * back);
  } else {
    mv = viewMatrix * vec4(pos, 1.0);
    vec2 off;
    vec3 ax;
    vec3 ay;
    if (alignMode > 0.5) {
      vec3 vv = (viewMatrix * vec4(vel, 0.0)).xyz;
      // screen-plane direction of motion, perspective-corrected
      vec2 d2 = vv.xy - mv.xy * (vv.z / min(mv.z, -0.05));
      float l2 = length(d2);
      vec2 dir = l2 > 1e-4 ? d2 / l2 : vec2(0.0, 1.0);
      float len = sz + l2 * p1.w;
      vec2 xa = vec2(dir.y, -dir.x);
      off = xa * corner.x * sz * wscale + dir * (corner.y * len - (len - sz) * 0.5);
      ax = vec3(xa, 0.0);
      ay = vec3(dir, 0.0);
    } else {
      vec2 c2 = vec2(corner.x * wscale, corner.y) * sz;
      off = vec2(cr * c2.x - sr * c2.y, sr * c2.x + cr * c2.y);
      ax = vec3(cr, sr, 0.0);
      ay = vec3(-sr, cr, 0.0);
    }
    mv.xy += off;
    vL = vec3(dot(Lv, ax), dot(Lv, ay), Lv.z * back);
    vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    worldOff = camR * off.x + camU * off.y;
  }
  gl_Position = projectionMatrix * mv;
  // ---- atlas frames
  float f0 = p1.x;
  float fn = p1.y;
  float fps = p1.z;
  float fa;
  float fb;
  vBlend = 0.0;
  if (fps > 0.0) {
    float fr = age * fps + seed * fn;
    fa = mod(floor(fr), fn);
    fb = mod(fa + 1.0, fn);
    vBlend = fract(fr);
  } else if (fps < 0.0) {
    float fr = t * (fn - 1.0);
    fa = floor(fr);
    fb = min(fa + 1.0, fn - 1.0);
    vBlend = fract(fr);
  } else {
    fa = floor(fract(seed * 13.17) * fn);
    fb = fa;
  }
  vec2 quv = position.xy + 0.5;
  vUv = vec4(cellUv(f0 + fa, quv), cellUv(f0 + fb, quv));
  // ---- colour
  vec4 alb = rampV(row, 8, t);
  vec4 emi = rampV(row, 16, t);
  alb.rgb *= iD.rgb;
  alb.a *= iD.a;
  emi.rgb *= iD.rgb;
  if (p3.w > 0.0) {
    float fl = 0.5 + 0.5 * sin(age * 31.0 + seed * 91.0) * sin(age * 17.0 + seed * 37.0);
    emi.rgb *= 1.0 - p3.w * 0.7 * fl;
    alb.a *= 1.0 - p3.w * 0.4 * fl;
  }
  // near-camera fade
  float depth = -mv.z;
  alb.a *= smoothstep(0.15, 0.15 + max(p3.z, 0.05), depth);
  vAlb = alb;
  vEmi = emi;
  // soft ground intersection (floor mode 1): fade the part of the quad below the floor
  float wy = pos.y + worldOff.y;
  vMisc = vec4(p3.x, p3.y, fmode > 0.5 && fmode < 1.5 ? (wy - floorY) / max(sz * 0.3, 0.04) : 100.0, 0.0);
  // fog (per vertex)
  vFog = vec4(0.0);
  if (mgFogR.y > 0.0) {
    vec3 wv = pos + worldOff - cameraPosition;
    float f = mgFogFactor(wv, cameraPosition.y);
    vFog = vec4(mgFogColorDir(wv / max(length(wv), 1e-3)), f);
  }
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tAtlas;
uniform vec3 uSunCol;
uniform vec3 uAmbient;
uniform float uEmiK;
varying vec4 vUv;
varying float vBlend;
varying vec4 vAlb;
varying vec4 vEmi;
varying vec3 vL;
varying vec4 vMisc;
varying vec4 vFog;
void main() {
  vec4 tx = texture2D(tAtlas, vUv.xy);
  if (vBlend > 0.002) tx = mix(tx, texture2D(tAtlas, vUv.zw), vBlend);
  float cov = tx.a * vAlb.a * clamp(vMisc.z, 0.0, 1.0);
  if (cov < 0.003) discard;
  vec3 col = vAlb.rgb * clamp(tx.r * 1.6, 0.0, 1.6);
  if (vMisc.x > 0.0) {
    vec2 nxy = tx.gb * 2.0 - 1.0;
    vec3 n = vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))));
    float ndl = dot(n, vL);
    float diff = clamp((ndl + 0.3) / 1.3, 0.0, 1.0);
    // thin edges let the light through when it comes from behind
    float trans = (1.0 - tx.a) * max(-vL.z, 0.0) * 0.6;
    vec3 light = uAmbient * (0.8 + 0.35 * n.y) + uSunCol * (diff + trans);
    col *= mix(vec3(1.0), light, vMisc.x);
  }
  vec3 emi = vEmi.rgb * uEmiK;
  if (vMisc.y > 0.0) {
    float h = tx.r;
    vec3 heat = mix(vec3(0.95, 0.22, 0.05), vec3(1.0, 0.92, 0.75), h) * (0.2 + h * 1.4);
    emi *= mix(vec3(0.4 + h), heat, vMisc.y);
  } else {
    emi *= 0.4 + tx.r;
  }
  vec3 rgb = (col + emi) * cov;
  float a = cov * (1.0 - clamp(vEmi.a, 0.0, 1.0));
  rgb = mix(rgb, vFog.rgb * a, vFog.a);
  gl_FragColor = vec4(rgb, a);
}
`;

// --------------------------------------------------------------------------------------------
// pools
// --------------------------------------------------------------------------------------------

const ATTR_NAMES = ['iA', 'iB', 'iC', 'iD'];

class SpritePool {
  constructor(name, cap, material, renderOrder) {
    this.name = name;
    this.cap = cap;
    this.cursor = 0;
    this.used = 0;
    this.maxDeath = -1;
    this.lo = Infinity;
    this.hi = -1;
    this.full = false;
    this.death = new Float32Array(cap);
    const geo = new THREE.InstancedBufferGeometry();
    const quad = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
    geo.setAttribute('position', new THREE.BufferAttribute(quad, 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = this._attr(geo, 'iA');
    this.B = this._attr(geo, 'iB');
    this.C = this._attr(geo, 'iC');
    this.D = this._attr(geo, 'iD');
    geo.instanceCount = 0;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.geometry = geo;
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'fx.particles.' + name;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.visible = false;
    mesh.layers.set(CONFIG.LAYER_FX === undefined ? 1 : CONFIG.LAYER_FX);
    this.mesh = mesh;
  }

  _attr(geo, name) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a.array;
  }

  /** next slot index (ring buffer, overwrites the oldest) */
  slot() {
    const i = this.cursor;
    this.cursor = i + 1 >= this.cap ? 0 : i + 1;
    if (i + 1 > this.used) this.used = i + 1;
    if (i < this.lo) this.lo = i;
    if (i > this.hi) this.hi = i;
    if (this.cursor === 0) this.full = true;
    return i;
  }

  flush() {
    if (this.hi < 0) return;
    const geo = this.geometry;
    const lo = this.full ? 0 : this.lo;
    const n = (this.full ? this.used : this.hi + 1) - lo;
    for (let k = 0; k < ATTR_NAMES.length; k++) addRange(geo.attributes[ATTR_NAMES[k]], lo * 4, n * 4);
    geo.instanceCount = this.used;
    this.lo = Infinity;
    this.hi = -1;
    this.full = false;
  }

  live(now) {
    let n = 0;
    const d = this.death;
    for (let i = 0; i < this.used; i++) if (d[i] > now) n++;
    return n;
  }

  clear() {
    this.death.fill(0);
    this.B.fill(0);
    this.maxDeath = -1;
    if (this.used > 0) {
      this.lo = 0;
      this.hi = this.used - 1;
      this.flush();
    }
    this.cursor = 0;
    this.used = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  rebase(dt) {
    const A = this.A;
    for (let i = 0; i < this.used; i++) {
      A[i * 4 + 3] -= dt;
      this.death[i] -= dt;
    }
    this.maxDeath -= dt;
    this.lo = 0;
    this.hi = Math.max(0, this.used - 1);
  }

  dispose() {
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geometry.dispose();
  }
}

// --------------------------------------------------------------------------------------------
// state
// --------------------------------------------------------------------------------------------

const compiled = compilePresets();
const PRESET_LIST = Object.keys(PRESETS);
let paramTex = null;
let atlasTex = null;
let material = null;
let soft = null;
let glow = null;
let debris = null;
let clock = 0;
let qMul = 1;
let capBase = 0;
let built = false;
const emitters = [];
const warned = new Set();

const uniforms = {
  tParams: { value: null },
  tAtlas: { value: null },
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector3() },
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
  uSunCol: { value: new THREE.Color(1, 1, 1) },
  uAmbient: { value: new THREE.Color(0.4, 0.42, 0.45) },
  uEmiK: { value: 1 },
  uGrid: { value: PARTICLE_GRID },
};
Object.assign(uniforms, FOG_UNIFORMS);

// temps (no per-frame allocation)
const _dir = new THREE.Vector3();
const _rnd = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _tint = new THREE.Color();
const _t2 = new THREE.Color();
const _cam = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const spawnCfg = { scale: 1, speedMul: 1, lifeMul: 1, alpha: 1, delay: 0, floor: NaN, t0: 0, frameDt: 0, tint: null, vel: null, dirX: 0, dirY: 1, dirZ: 0 };

const rand = (a, b) => a + Math.random() * (b - a);

function lookup(preset) {
  const c = compiled.map[preset];
  if (!c && !warned.has(preset)) {
    warned.add(preset);
    console.warn('[MUGEN] particles: unknown preset "' + preset + '" (ignored)');
  }
  return c || null;
}

/** ground / water floor under x, z (cheap analytic queries) */
function floorAt(x, z) {
  let y = NO_FLOOR;
  const w = G.world;
  try {
    if (w) {
      if (typeof w.groundAt === 'function') y = w.groundAt(x, z);
      else if (typeof w.heightAt === 'function') y = w.heightAt(x, z);
    }
    let wl = -Infinity;
    const wa = G.water;
    if (wa && typeof wa.levelAt === 'function') wl = wa.levelAt(x, z);
    else if (w && typeof w.waterLevelAt === 'function') wl = w.waterLevelAt(x, z);
    if (Number.isFinite(wl) && wl > y) y = wl;
  } catch (_) {
    /* world not ready */
  }
  return Number.isFinite(y) ? y : NO_FLOOR;
}

function setColor(out, c) {
  if (c === null || c === undefined) return false;
  if (c.isColor) out.copy(c);
  else if (typeof c === 'number' || typeof c === 'string') out.set(c);
  else if (Array.isArray(c)) out.setRGB(c[0], c[1], c[2]);
  else if (typeof c.r === 'number') out.setRGB(c.r, c.g, c.b);
  else return false;
  return true;
}

function qualityCap() {
  const q = G.quality;
  let cap = 1500;
  try {
    cap = (q && q.get && q.get('particleCap')) || 1500;
  } catch (_) {
    cap = 1500;
  }
  return Math.max(256, Math.min(8192, cap | 0));
}

function debrisCap() {
  const q = G.quality;
  let cap = 48;
  try {
    cap = (q && q.get && q.get('debrisCap')) || 48;
  } catch (_) {
    cap = 48;
  }
  return Math.max(16, Math.min(256, cap | 0));
}

// ---- spawn one particle with the shared spawn config -----------------------------------------

function spawnOne(c, x, y, z, k, n) {
  const S = spawnCfg;
  const scale = S.scale;
  // direction
  let dx;
  let dy;
  let dz;
  const sp = c.spread;
  if (c.radial) {
    const a = Math.random() * Math.PI * 2;
    dx = Math.cos(a);
    dy = 0.05;
    dz = Math.sin(a);
  } else if (sp <= 0) {
    dx = S.dirX;
    dy = S.dirY;
    dz = S.dirZ;
  } else {
    // uniform unit vector
    const u = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    let rx = r * Math.cos(a);
    let ry = u;
    let rz = r * Math.sin(a);
    if (c.hemi && rx * S.dirX + ry * S.dirY + rz * S.dirZ < 0) {
      rx = -rx;
      ry = -ry;
      rz = -rz;
    }
    dx = S.dirX * (1 - sp) + rx * sp;
    dy = S.dirY * (1 - sp) + ry * sp;
    dz = S.dirZ * (1 - sp) + rz * sp;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l;
    dy /= l;
    dz /= l;
  }
  const spd = rand(c.speed[0], c.speed[1]) * S.speedMul * Math.sqrt(scale);
  let vx = dx * spd;
  let vy = dy * spd;
  let vz = dz * spd;
  if (c.up) vy += rand(c.up[0], c.up[1]) * Math.sqrt(scale);
  if (S.vel) {
    vx += S.vel.x * c.inherit;
    vy += S.vel.y * c.inherit;
    vz += S.vel.z * c.inherit;
  }
  // position jitter
  const j = c.jitter * scale;
  if (j > 0) {
    if (c.disc || c.radial) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * j;
      x += Math.cos(a) * r;
      z += Math.sin(a) * r;
    } else {
      x += (Math.random() * 2 - 1) * j;
      y += (Math.random() * 2 - 1) * j;
      z += (Math.random() * 2 - 1) * j;
    }
  }
  // tint
  let tr = 1;
  let tg = 1;
  let tb = 1;
  if (S.tint) {
    tr = S.tint.r;
    tg = S.tint.g;
    tb = S.tint.b;
  } else if (c.colors) {
    const cc = c.colors[(Math.random() * c.colors.length) | 0];
    tr = cc.r;
    tg = cc.g;
    tb = cc.b;
  }
  if (c.colorVar > 0) {
    const v = 1 + (Math.random() * 2 - 1) * c.colorVar;
    tr *= v;
    tg *= v;
    tb *= v;
  }
  const life = rand(c.life[0], c.life[1]) * S.lifeMul;
  let t0 = S.t0 + S.delay;
  if (c.delay) t0 += rand(c.delay[0], c.delay[1]);
  // sub-frame spawn time for emitters (k / n through the frame)
  if (n > 1) t0 -= (1 - k / n) * S.frameDt;

  if (c.pool === 'debris') {
    if (!debris || !c.debris) return;
    const db = c.debris;
    const sh = db.shape;
    const col = db.colors[(Math.random() * db.colors.length) | 0];
    if (S.tint) _t2.copy(S.tint);
    else _t2.copy(col);
    const sc = scale > 1 ? Math.pow(scale, 0.4) : scale;
    debris.spawn(x, y, z, vx, vy, vz, rand(sh[0][0], sh[0][1]) * sc, rand(sh[1][0], sh[1][1]) * sc, rand(sh[2][0], sh[2][1]) * sc, _t2, db.rough, db.metal, db.bounce, db.spin, life);
    return;
  }
  const pool = c.pool === 'glow' ? glow : soft;
  if (!pool) return;
  const i = pool.slot();
  const o = i * 4;
  const A = pool.A;
  const B = pool.B;
  const C = pool.C;
  const D = pool.D;
  A[o] = x;
  A[o + 1] = y;
  A[o + 2] = z;
  A[o + 3] = t0;
  B[o] = vx;
  B[o + 1] = vy;
  B[o + 2] = vz;
  B[o + 3] = life;
  C[o] = rand(c.size[0], c.size[1]) * scale;
  C[o + 1] = c.rot ? rand(c.rot[0], c.rot[1]) : Math.random() * Math.PI * 2;
  C[o + 2] = c.row + Math.random() * 0.998;
  C[o + 3] = Number.isFinite(S.floor) ? S.floor : NO_FLOOR;
  D[o] = tr;
  D[o + 1] = tg;
  D[o + 2] = tb;
  D[o + 3] = S.alpha;
  const death = t0 + life;
  pool.death[i] = death;
  if (death > pool.maxDeath) pool.maxDeath = death;
}

function burst(c, x, y, z, n, frames) {
  for (let k = 0; k < n; k++) spawnOne(c, x, y, z, k, frames ? n : 0);
}

// --------------------------------------------------------------------------------------------
// GPU resources
// --------------------------------------------------------------------------------------------

function buildParams() {
  const tex = new THREE.DataTexture(compiled.data, PARAM_W, compiled.rows, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.name = 'fx:particles:params';
  tex.needsUpdate = true;
  return tex;
}

function atlasSize() {
  const lvl = G.quality && G.quality.level;
  // 512² on low and wherever the big atlases are half size (quality key `atlasSize`: phones)
  return lvl === 'low' || (G.quality && G.quality.get('atlasSize') < 0.99) ? 512 : 1024;
}

function makeAtlasTexture(res) {
  const tex = new THREE.DataTexture(res.data, res.size, res.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 1;
  tex.name = 'fx:particles';
  // generated once: the pixel array is only needed for the upload
  tex.needsUpdate = true;
  if (G.textures && G.textures.manage) G.textures.manage(tex, { upload: true });
  return tex;
}

function buildPools() {
  const cap = qualityCap();
  capBase = cap;
  qMul = Math.max(0.5, Math.min(1.2, Math.sqrt(cap / 3000)));
  if (soft) soft.dispose();
  if (glow) glow.dispose();
  soft = new SpritePool('soft', Math.max(256, Math.round(cap * 0.75)), material, 20);
  glow = new SpritePool('glow', Math.max(128, Math.round(cap * 0.4)), material, 21);
  if (G.scene) {
    G.scene.add(soft.mesh);
    G.scene.add(glow.mesh);
  }
  const dcap = debrisCap();
  if (!debris || debris.cap !== dcap) {
    if (debris) debris.dispose();
    debris = new DebrisPool(dcap);
    if (G.scene) G.scene.add(debris.mesh);
  }
}

function build() {
  if (built || !G.scene) return;
  built = true;
  paramTex = buildParams();
  uniforms.tParams.value = paramTex;
  // placeholder atlas until the generated one is ready (1 white texel → invisible-safe soft dots)
  const ph = new THREE.DataTexture(new Uint8Array([255, 128, 128, 0]), 1, 1, THREE.RGBAFormat);
  ph.needsUpdate = true;
  uniforms.tAtlas.value = ph;
  material = new THREE.ShaderMaterial({
    name: 'fx.particles',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    fog: false,
  });
  buildPools();
  const size = atlasSize();
  const finish = (res) => {
    if (!res) return;
    atlasTex = makeAtlasTexture(res);
    uniforms.tAtlas.value = atlasTex;
    ph.dispose();
    particles.atlasReady = true;
  };
  const jobs = G.jobs;
  if (jobs && typeof jobs.add === 'function') {
    try {
      jobs.add(
        (function* () {
          const res = yield* buildParticleAtlas(size);
          finish(res);
        })(),
        { priority: 9, key: 'fx.particleAtlas' }
      );
      return;
    } catch (_) {
      /* fall through: synchronous build */
    }
  }
  finish(runSync(buildParticleAtlas(size)));
}

// --------------------------------------------------------------------------------------------
// emitters
// --------------------------------------------------------------------------------------------

function stopEmitter() {
  this.active = false;
  this.alive = false;
}

function makeEmitter(c, preset, o) {
  const e = {
    preset,
    pos: new THREE.Vector3(),
    dir: new THREE.Vector3(0, 1, 0),
    velocity: new THREE.Vector3(),
    rate: o.rate > 0 ? o.rate : c ? c.count * 2 : 0,
    scale: o.scale > 0 ? o.scale : 1,
    color: o.color === undefined ? null : o.color,
    alpha: o.alpha > 0 ? o.alpha : 1,
    active: o.active !== false,
    alive: true,
    follow: o.follow || null,
    offset: new THREE.Vector3(),
    duration: o.duration > 0 ? o.duration : 0,
    cull: o.cull > 0 ? o.cull : c ? c.cull : 160,
    age: 0,
    stop: stopEmitter,
    _c: c,
    _acc: Math.random(),
    _last: new THREE.Vector3(),
    _hasLast: false,
    _subAcc: c && c.sub ? new Float32Array(c.sub.length) : null,
    _floorT: 0,
    _floor: NaN,
  };
  if (o.pos) e.pos.set(o.pos.x, o.pos.y, o.pos.z);
  if (o.dir) e.dir.set(o.dir.x, o.dir.y, o.dir.z);
  if (o.velocity) e.velocity.set(o.velocity.x, o.velocity.y, o.velocity.z);
  if (o.offset) e.offset.set(o.offset.x, o.offset.y, o.offset.z);
  return e;
}

function followTarget(e) {
  const f = e.follow;
  if (!f) return true;
  if (f.isObject3D) {
    if (!f.parent) return false;
    // not necessarily rendered this frame: refresh the world matrix before following
    f.updateWorldMatrix(true, false);
    _pos.copy(e.offset).applyMatrix4(f.matrixWorld);
    e.pos.copy(_pos);
    return true;
  }
  if (f.alive === false) return false;
  const p = f.pos || f.position || f;
  if (p && typeof p.x === 'number') {
    e.pos.set(p.x + e.offset.x, p.y + e.offset.y, p.z + e.offset.z);
    return true;
  }
  return false;
}

function updateEmitters(dt) {
  if (emitters.length === 0) return;
  const cam = G.camera;
  if (cam) _cam.copy(cam.position);
  for (let i = emitters.length - 1; i >= 0; i--) {
    const e = emitters[i];
    if (e.alive && e.duration > 0) {
      e.age += dt;
      if (e.age >= e.duration) e.alive = false;
    }
    if (e.alive && e.follow && !followTarget(e)) e.alive = false;
    if (!e.alive) {
      e.active = false;
      emitters[i] = emitters[emitters.length - 1];
      emitters.pop();
      continue;
    }
    const c = e._c;
    if (!e.active || !(e.rate > 0) || dt <= 0) {
      e._hasLast = false;
      continue;
    }
    const d2 = cam ? _cam.distanceToSquared(e.pos) : 0;
    const cull = e.cull * (e.scale > 1 ? Math.sqrt(e.scale) : 1);
    if (d2 > cull * cull) {
      e._hasLast = false;
      continue;
    }
    const d = Math.sqrt(d2);
    const lod = d < 35 ? 1 : Math.max(0.3, 1 - ((d - 35) / Math.max(1, cull - 35)) * 0.7);
    e._acc += e.rate * qMul * lod * dt;
    let n = e._acc | 0;
    e._acc -= n;
    if (n > 40) n = 40;
    if (!e._hasLast) {
      e._last.copy(e.pos);
      e._hasLast = true;
    }
    if (n > 0) {
      const S = spawnCfg;
      S.scale = e.scale;
      S.speedMul = 1;
      S.lifeMul = 1;
      S.alpha = e.alpha;
      S.delay = 0;
      S.t0 = clock;
      S.frameDt = dt;
      const tint = setColor(_tint, e.color) ? _tint : null;
      S.tint = tint;
      S.vel = e.velocity.lengthSq() > 0 ? e.velocity : null;
      const dl = e.dir.length() || 1;
      S.dirX = e.dir.x / dl;
      S.dirY = e.dir.y / dl;
      S.dirZ = e.dir.z / dl;
      // floor every ~0.25 s or when moved
      e._floorT -= dt;
      if (c.floor > 0 && (e._floorT <= 0 || e._last.distanceToSquared(e.pos) > 4)) {
        e._floor = floorAt(e.pos.x, e.pos.z);
        e._floorT = 0.25;
      }
      S.floor = c.floor > 0 ? e._floor : NaN;
      const lx = e._last.x;
      const ly = e._last.y;
      const lz = e._last.z;
      const px = e.pos.x;
      const py = e.pos.y;
      const pz = e.pos.z;
      for (let k = 0; k < n; k++) {
        const f = (k + 1) / n;
        spawnOne(c, lx + (px - lx) * f, ly + (py - ly) * f, lz + (pz - lz) * f, k + 1, n);
      }
      if (c.sub) {
        for (let s = 0; s < c.sub.length; s++) {
          const sb = c.sub[s];
          e._subAcc[s] += (n * sb.count * sb.def.count) / Math.max(1, c.count);
          let m = e._subAcc[s] | 0;
          e._subAcc[s] -= m;
          if (m > 12) m = 12;
          if (m > 0) {
            const sc = S.scale;
            S.scale = sc * sb.scale;
            S.speedMul = sb.speed;
            S.tint = sb.color && !tint ? sb.color : tint;
            S.floor = sb.def.floor > 0 ? e._floor : NaN;
            burst(sb.def, px, py, pz, m, false);
            S.scale = sc;
            S.speedMul = 1;
          }
        }
      }
    }
    e._last.copy(e.pos);
  }
}

// --------------------------------------------------------------------------------------------
// system
// --------------------------------------------------------------------------------------------

function doEmit(c, at, o, countOverride, depth) {
  const S = spawnCfg;
  const scale = o.scale > 0 ? o.scale : 1;
  let n;
  if (countOverride > 0) n = countOverride;
  else if (o.count > 0 && depth === 0) n = o.count;
  else n = c.count * Math.min(3, Math.sqrt(scale)) * qMul;
  n = Math.round(n);
  if (n < 1) n = c.count > 0 ? 1 : 0;
  if (n > 160) n = 160;
  S.scale = scale;
  S.speedMul = o.speed > 0 ? o.speed : 1;
  S.lifeMul = o.life > 0 ? o.life : 1;
  S.alpha = o.alpha > 0 ? o.alpha : 1;
  S.delay = o.delay > 0 ? o.delay : 0;
  S.t0 = clock;
  S.frameDt = 0;
  S.tint = setColor(_tint, o.color) ? _tint : null;
  S.vel = o.velocity || null;
  const d = o.dir || o.normal || UP;
  const dl = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z) || 1;
  S.dirX = d.x / dl;
  S.dirY = d.y / dl;
  S.dirZ = d.z / dl;
  if (c.floor > 0) S.floor = typeof o.floor === 'number' ? o.floor : o._floor !== undefined ? o._floor : floorAt(at.x, at.z);
  else S.floor = NaN;
  burst(c, at.x, at.y, at.z, n, false);
  if (c.sub && depth < 2) {
    const ratio = c.count > 0 ? n / (c.count * Math.min(3, Math.sqrt(scale)) * qMul) : 1;
    const flo = Number.isFinite(S.floor) ? S.floor : undefined;
    const baseColor = o.color;
    for (let s = 0; s < c.sub.length; s++) {
      const sb = c.sub[s];
      const so = subOpts[depth];
      so.dir = o.dir;
      so.normal = o.normal;
      so.velocity = o.velocity;
      so.scale = scale * sb.scale;
      so.speed = (o.speed > 0 ? o.speed : 1) * sb.speed;
      so.life = o.life;
      so.delay = o.delay;
      so.alpha = o.alpha;
      so.color = sb.color || baseColor;
      so.floor = o.floor;
      so._floor = flo;
      so.count = 0;
      const m = Math.max(1, Math.round(sb.def.count * sb.count * Math.min(3, Math.sqrt(so.scale)) * qMul * Math.min(2, ratio)));
      doEmit(sb.def, at, so, m, depth + 1);
    }
  }
}
const subOpts = [{}, {}, {}];
const EMPTY = {};

export const particles = registerSystem({
  name: 'particles',
  order: 36,

  /** every preset name (ARCHITECTURE §17 names + internal helpers such as smoke_column) */
  presets: PRESET_LIST,
  /** bursts emitted so far (tests / debugging) */
  emitted: 0,
  /** true once the procedural atlas has been generated */
  atlasReady: false,

  /** live particles (soft + glow pools + debris chunks) */
  get count() {
    return (soft ? soft.live(clock) : 0) + (glow ? glow.live(clock) : 0) + (debris ? debris.n : 0);
  },
  /** live continuous emitters */
  get emitterCount() {
    return emitters.length;
  },
  /** particle clock (scaled game seconds since boot, rebased now and then) */
  get time() {
    return clock;
  },

  /**
   * emit(preset, pos, opts) — one-shot burst.
   * opts: {dir | normal (main direction, default up), velocity (Vector3 inherited), count,
   * scale (size × scale, speed × √scale), color (hex | THREE.Color | [r,g,b]: tint), speed
   * (multiplier), life (multiplier), delay (s), alpha (multiplier), floor (ground y override)}.
   * @returns {boolean} false for an unknown preset / missing position
   */
  emit(preset, at, opts) {
    const c = lookup(preset);
    if (!c || !at || !Number.isFinite(at.x) || !Number.isFinite(at.y) || !Number.isFinite(at.z)) return false;
    this.emitted++;
    if (!built) return true;
    try {
      doEmit(c, at, opts || EMPTY, 0, 0);
    } catch (err) {
      if (!warned.has('emit:' + preset)) {
        warned.add('emit:' + preset);
        console.warn('[MUGEN] particles: emit failed', preset, err && err.message);
      }
    }
    return true;
  },

  /**
   * emitter(preset, opts) → continuous emitter handle.
   * opts: {pos, dir, velocity, rate (particles/s, default 2 × preset count), scale, color, alpha,
   * follow (Object3D | entity with pos), offset (local to follow), duration (s, auto stop),
   * cull (m, no emission beyond), active}.
   * Handle: {pos, dir, velocity (Vector3s you may write), rate, scale, color, active (pause),
   * alive, stop()}. Unknown preset → a dead handle (never throws).
   */
  emitter(preset, opts) {
    const o = opts || EMPTY;
    const c = lookup(preset);
    const e = makeEmitter(c, preset, o);
    if (!c) {
      e.active = false;
      e.alive = false;
      return e;
    }
    if (e.follow) followTarget(e);
    emitters.push(e);
    return e;
  },

  /** clear() — removes every particle, debris chunk and emitter. */
  clear() {
    for (let i = 0; i < emitters.length; i++) {
      emitters[i].alive = false;
      emitters[i].active = false;
    }
    emitters.length = 0;
    if (soft) soft.clear();
    if (glow) glow.clear();
    if (debris) debris.clear();
  },

  /**
   * configure({cap, debrisCap}) — resizes the pools (tests / settings). Clears live particles.
   * configure({reset: true}) restores the G.quality-driven pools.
   */
  configure(o) {
    if (!built || !o) return;
    if (o.reset) {
      // back to the quality-driven pools
      buildPools();
      return;
    }
    if (o.cap > 0) {
      const cap = Math.max(256, Math.min(16384, o.cap | 0));
      capBase = cap;
      if (soft) soft.dispose();
      if (glow) glow.dispose();
      soft = new SpritePool('soft', Math.round(cap * 0.75), material, 20);
      glow = new SpritePool('glow', Math.round(cap * 0.4), material, 21);
      G.scene.add(soft.mesh);
      G.scene.add(glow.mesh);
    }
    if (o.debrisCap > 0) {
      if (debris) debris.dispose();
      debris = new DebrisPool(o.debrisCap | 0);
      G.scene.add(debris.mesh);
    }
  },

  /** stats() → {soft, glow, debris, emitters, caps, drawCalls (visible meshes)} */
  stats() {
    const s = soft ? soft.live(clock) : 0;
    const g = glow ? glow.live(clock) : 0;
    const d = debris ? debris.n : 0;
    return {
      soft: s,
      glow: g,
      debris: d,
      emitters: emitters.length,
      caps: { soft: soft ? soft.cap : 0, glow: glow ? glow.cap : 0, debris: debris ? debris.cap : 0 },
      meshes: (soft && soft.mesh.visible ? 1 : 0) + (glow && glow.mesh.visible ? 1 : 0) + (debris && debris.mesh.visible ? 1 : 0),
      atlasReady: this.atlasReady,
      qualityMul: qMul,
    };
  },

  /** preset(name) → compiled preset (read-only diagnostics) or null */
  preset(name) {
    return compiled.map[name] || null;
  },

  /**
   * rampAt(name, t, kind = 'emissive') → [r, g, b, a] | null: the colour curve of a preset at
   * life fraction t (0..1) as the GPU sees it (8 samples, linear in between; emissive × its HDR
   * intensity, a = additivity; albedo a = opacity). Diagnostics / tests.
   */
  rampAt(name, t, kind) {
    const c = compiled.map[name];
    const keys = c && c.ramps ? c.ramps[kind === 'albedo' ? 'albedo' : 'emissive'] : null;
    if (!keys || !keys.length) return null;
    const x = Math.max(0, Math.min(1, Number(t) || 0)) * 7;
    const i0 = Math.min(6, Math.floor(x));
    const f = x - i0;
    const a = rampSample(keys, i0 / 7, [0, 0, 0, 0], kind !== 'albedo');
    const b = rampSample(keys, (i0 + 1) / 7, [0, 0, 0, 0], kind !== 'albedo');
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
  },

  init() {
    build();
    if (G.events) {
      G.events.on('quality:change', () => {
        if (!built) return;
        const cap = qualityCap();
        if (cap !== capBase || (debris && debris.cap !== debrisCap())) buildPools();
      });
    }
    if (G.debug && G.debug.register) {
      G.debug.register('particles', () => this.stats());
    }
  },

  update(dt) {
    if (!built) return;
    clock += dt;
    if (clock > 4000) {
      // keep float precision: rebase every live spawn time
      soft.rebase(3000);
      glow.rebase(3000);
      clock -= 3000;
    }
    uniforms.uTime.value = clock;
    // wind / light
    const w = G.weather;
    if (w && w.windDir && Number.isFinite(w.windSpeed)) {
      const wy = w.windDir.y !== undefined ? w.windDir.y : w.windDir.z;
      uniforms.uWind.value.set(w.windDir.x * w.windSpeed, 0, wy * w.windSpeed);
    } else uniforms.uWind.value.set(0.6, 0, 0.3);
    const sky = G.sky;
    if (sky && sky.lightDir) {
      uniforms.uSunDir.value.copy(sky.lightDir);
      if (sky.sunLight) uniforms.uSunCol.value.copy(sky.sunLight.color).multiplyScalar(sky.sunLight.intensity * 0.36);
      if (sky.ambientColor) uniforms.uAmbient.value.copy(sky.ambientColor).multiplyScalar(0.62);
    }
    // night grading raises exposure (up to ~2.3×); keep self-lit fire from blowing out to white
    const gr = G.renderer && G.renderer.grade;
    const ex = gr && gr.exposure > 0 ? gr.exposure : 1;
    uniforms.uEmiK.value = ex > 1 ? Math.pow(ex, -0.6) : 1;
    updateEmitters(dt);
    soft.flush();
    glow.flush();
    soft.mesh.visible = soft.maxDeath > clock && soft.used > 0;
    glow.mesh.visible = glow.maxDeath > clock && glow.used > 0;
    if (debris) debris.update(dt);
  },
});

export default particles;
