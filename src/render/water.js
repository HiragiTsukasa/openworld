// MUGEN CITY — ocean, lakes / rivers and underwater (G.water).
//
//   G.water.level                    sea level (CONFIG.SEA_LEVEL)
//   G.water.heightAt(x, z)           sea surface height incl. Gerstner waves at the current game time
//                                    (allocation-free, matches the shader near the camera; buoyancy)
//   G.water.levelAt(x, z)            water surface height at a point: sea (with waves) / lake level,
//                                    -Infinity on dry land
//   G.water.waveNormalAt(x, z, out)  unit surface normal of the sea waves (THREE.Vector3 `out`)
//   G.water.normalAt(x, z, t?, out?) alias of waveNormalAt (foundation API)
//   G.water.depthAt(x, z)            water depth (0 on dry land)
//   G.water.isUnderwater(pos)        true when {x,y,z} is below the surface of the sea / a lake
//   G.water.underwaterAmountAt(pos)  0..1 smooth version (for fog / post blending)
//   G.water.waveHeight               current significant wave amplitude (m)
//   G.water.cameraUnderwater         true while the rendering camera is submerged
//   G.water.mesh                     the ocean mesh (camera-following grid)
//
// The sea is one camera-following, snapped, radially stretched grid: Gerstner waves near the
// camera fading to flat far away, scrolling detail normals, Fresnel reflection of the analytic
// sky (+ clouds on the higher tiers), sun / moon glitter, depth-based colour and animated shore
// foam from a terrain height texture built here by sampling G.world.heightAt through G.jobs.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { SKY_UNIFORMS, SKY_GLSL, FOG_UNIFORMS, FOG_FUNC_GLSL } from './atmosphere.js';

const GRAV = 9.81;
const MAX_WAVES = 6;
// [wavelength (m), direction offset from the swell (rad), amplitude weight]
const WAVE_SET = [
  [61, 0.0, 0.62],
  [37, 0.42, 0.5],
  [23, -0.55, 0.42],
  [13.7, 0.9, 0.34],
  [8.3, -1.05, 0.3],
  [5.2, 0.3, 0.26],
];
const SWELL_ANGLE = 0.72; // prevailing swell from the south-west
const GRID_RADIUS = 7800;
/** s the camera has to stay in a new local-grid cell before its terrain is sampled */
const LOCAL_DEBOUNCE = 0.5;
const WORLD_HALF = CONFIG.WORLD_HALF || 8192;
const GLOBAL_N = 256;
const LOCAL_N = 128;
const LOCAL_SIZE = 1280;

const _pos = new THREE.Vector3();

// per-wave runtime parameters (CPU mirror of the shader uniforms)
const W_DX = new Float64Array(MAX_WAVES);
const W_DZ = new Float64Array(MAX_WAVES);
const W_K = new Float64Array(MAX_WAVES);
const W_A = new Float64Array(MAX_WAVES);
const W_Q = new Float64Array(MAX_WAVES);
const W_PH = new Float64Array(MAX_WAVES);
const W_W = new Float64Array(MAX_WAVES);

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

const WATER_VERT = /* glsl */ `
uniform vec4 uWaveA[${MAX_WAVES}];   // dir.x, dir.z, k, amplitude
uniform vec4 uWaveB[${MAX_WAVES}];   // Q, phase, 0, 0
uniform vec4 uFade;                  // fade start, fade end, shallow attenuation depth, lake flag
uniform sampler2D tHeightG;
uniform sampler2D tHeightL;
uniform vec4 uHeightG;               // x0, z0, size, valid
uniform vec4 uHeightL;               // x0, z0, size, valid
uniform float uLevel;
varying vec3 vWorld;
varying vec3 vWaveN;
varying float vCrest;
varying float vDepth;
varying float vLevel;

float terrainH(vec2 xz) {
  float h = -60.0;
  if (uHeightG.w > 0.5) h = texture(tHeightG, (xz - uHeightG.xy) / uHeightG.z).r;
  if (uHeightL.w > 0.5) {
    vec2 uv = (xz - uHeightL.xy) / uHeightL.z;
    vec2 e = min(uv, 1.0 - uv);
    float k = smoothstep(0.0, 0.08, min(e.x, e.y));
    if (k > 0.0) h = mix(h, texture(tHeightL, uv).r, k);
  }
  return h;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec2 xz = wp.xz;
#if INLAND
  // lakes / rivers / ponds: the mesh carries the water surface height (rivers slope)
  float lvl = wp.y;
#else
  float lvl = uLevel;
#endif
  float depth = lvl - terrainH(xz);
  float dist = length(xz - cameraPosition.xz);
  float amp = (1.0 - smoothstep(uFade.x, uFade.y, dist)) * smoothstep(0.0, uFade.z, depth);
  vec3 p = vec3(xz.x, lvl, xz.y);
  vec3 n = vec3(0.0, 1.0, 0.0);
  float crest = 0.0;
#if NUM_WAVES > 0
  if (amp > 0.001) {
    for (int i = 0; i < NUM_WAVES; i++) {
      vec4 a = uWaveA[i];
      vec4 b = uWaveB[i];
      float A = a.w * amp;
      float th = a.z * dot(a.xy, xz) - b.y;
      float s = sin(th);
      float c = cos(th);
      p.x += b.x * A * a.x * c;
      p.z += b.x * A * a.y * c;
      p.y += A * s;
      float wa = a.z * A;
      n.x -= a.x * wa * c;
      n.z -= a.y * wa * c;
      n.y -= b.x * wa * s;
      crest += A * s;
    }
  }
#endif
  vWorld = p;
  vWaveN = n;
  vCrest = crest;
  vDepth = depth;
  vLevel = lvl;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const WATER_FRAG = /* glsl */ `
${SKY_GLSL}
${FOG_FUNC_GLSL}
uniform sampler2D tNormal;
uniform sampler2D tHeightG;
uniform sampler2D tHeightL;
uniform vec4 uHeightG;
uniform vec4 uHeightL;
uniform vec4 uScroll;      // detail normal offsets (layer 1 xy, layer 2 xy)
uniform vec4 uWaterP;      // x: detail strength, y: time, z: storm 0..1, w: rain ripple 0..1
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uLightDir;
uniform vec3 uLightCol;    // directional light colour × intensity
uniform vec3 uAmbient;     // sky ambient (hemisphere sky colour × intensity)
uniform vec4 uMoonGlit;    // moon glitter colour rgb, strength
uniform float uLevel;
varying vec3 vWorld;
varying vec3 vWaveN;
varying float vCrest;
varying float vDepth;
varying float vLevel;

float terrainHF(vec2 xz) {
  float h = -60.0;
  if (uHeightG.w > 0.5) h = texture(tHeightG, (xz - uHeightG.xy) / uHeightG.z).r;
  if (uHeightL.w > 0.5) {
    vec2 uv = (xz - uHeightL.xy) / uHeightL.z;
    vec2 e = min(uv, 1.0 - uv);
    float k = smoothstep(0.0, 0.08, min(e.x, e.y));
    if (k > 0.0) h = mix(h, texture(tHeightL, uv).r, k);
  }
  return h;
}

void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-3);
  float th = terrainHF(vWorld.xz);
  float depth = vLevel - th;
#if INLAND
  // the sampled terrain grids are far coarser than a river or a lake shore: the terrain's own
  // depth test draws the banks; colour as moderately deep water, no shore discard
  depth = clamp(depth, 1.4, 7.0);
#else
  if (depth < -0.6) discard;
#endif
  // distance to the shore ≈ depth / slope (keeps foam bands narrow on flat beaches)
  float slope = length(vec2(terrainHF(vWorld.xz + vec2(4.0, 0.0)) - th, terrainHF(vWorld.xz + vec2(0.0, 4.0)) - th)) / 4.0;
  float shoreD = max(depth, 0.0) / max(slope, 0.015);
  // detail normals: two scrolling layers, faded with distance (less aliasing / sparkle far away)
  float det = uWaterP.x * (1.0 - smoothstep(60.0, 900.0, dist));
  vec2 uv1 = vWorld.xz * 0.045 + uScroll.xy;
  vec2 uv2 = vWorld.xz * 0.11 + uScroll.zw;
  vec3 n1 = texture(tNormal, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture(tNormal, uv2).xyz * 2.0 - 1.0;
  vec2 dn = (n1.xy + n2.xy) * det;
  // broad far-field undulation keeps the distant sea alive
  vec3 nf = texture(tNormal, vWorld.xz * 0.006 + uScroll.xy * 0.2).xyz * 2.0 - 1.0;
  dn += nf.xy * 0.18 * smoothstep(80.0, 600.0, dist);
  vec3 N = normalize(vec3(vWaveN.x + dn.x, vWaveN.y, vWaveN.z + dn.y));
  bool below = !gl_FrontFacing;
  if (below) N = -N;
  float NdV = max(dot(N, V), 1e-3);
  vec3 col;
  float alpha = 1.0;
  if (!below) {
    float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
    F = mix(F, 0.6, uWaterP.z * 0.15);
    vec3 R = reflect(-V, N);
    R.y = max(R.y, 0.012);
    R = normalize(R);
    vec3 refl = mgSkyClear(R);
#if WATER_CLOUDS
    float ca;
    refl = mgApplyClouds(refl, R, 0.0, ca);
#else
    // overcast tint for the reflection
    vec3 deck = mix(uCloudAmb, uCloudLit, 0.45);
    refl = mix(refl, deck, smoothstep(0.35, 1.0, uCloud.x) * 0.85);
#endif
    // body colour: turquoise shallows → deep blue, lit by sky + sun
    float dk = 1.0 - exp(-max(depth, 0.0) * 0.13);
    vec3 body = mix(uShallow, uDeep, dk);
    float NdL = max(dot(N, uLightDir), 0.0);
    vec3 light = uAmbient * 0.85 + uLightCol * (0.25 + 0.25 * NdL) * 0.32;
    // light scattered through the wave crests
    float sss = pow(max(dot(V, -uLightDir) * 0.5 + 0.5, 0.0), 3.0) * clamp(vCrest * 0.6 + 0.3, 0.0, 1.0);
    vec3 scat = uShallow * uLightCol * sss * 0.09 * (1.0 - dk * 0.5);
    col = body * light + scat;
    col = mix(col, refl, F);
    // sun glitter (sharp) + sheen (broad)
    vec3 H = normalize(uLightDir + V);
    float NdH = max(dot(N, H), 0.0);
    float shin = mix(1400.0, 160.0, smoothstep(50.0, 1500.0, dist));
    float spec = pow(NdH, shin) * (shin * 0.04) + pow(NdH, 90.0) * 0.06;
    col += uLightCol * spec * F * 2.6 * smoothstep(0.0, 0.05, uLightDir.y);
    // moon path at night
    if (uMoonGlit.w > 0.0) {
      vec3 Hm = normalize(uMoonDir + V);
      float sm = pow(max(dot(N, Hm), 0.0), mix(700.0, 120.0, smoothstep(50.0, 1500.0, dist)));
      col += uMoonGlit.rgb * sm * uMoonGlit.w * smoothstep(-0.02, 0.08, uMoonDir.y);
    }
    // foam: shore break lines + storm whitecaps
    float t = uWaterP.y;
    float fn = texture(tNoise, vWorld.xz * 0.035 + uScroll.xy * 0.5).g;
    float fn2 = texture(tNoise, vWorld.xz * 0.13 - uScroll.zw * 0.3).b;
    float shore = 1.0 - smoothstep(0.0, 14.0, shoreD);
    float bands = sin(shoreD * 0.9 - t * 1.3 + fn * 4.0) * 0.5 + 0.5;
    float edge = 1.0 - smoothstep(0.0, 2.5, shoreD + (fn - 0.5) * 2.0);
    float foam = (shore * smoothstep(0.62, 0.95, bands) * 0.7 + edge) * smoothstep(0.3, 0.75, fn2 + fn * 0.45);
    foam += smoothstep(0.55, 1.4, vCrest) * uWaterP.z * smoothstep(0.45, 0.75, fn2) * (1.0 - smoothstep(150.0, 600.0, dist));
    foam = clamp(foam, 0.0, 1.0) * (1.0 - smoothstep(300.0, 900.0, dist));
    vec3 foamCol = uAmbient * 0.75 + uLightCol * max(uLightDir.y, 0.0) * 0.3;
    col = mix(col, foamCol, foam * 0.8);
    // transparency over the shallows (soft shore blend); opaque out at sea
    float ab = 1.0 - exp(-max(depth, 0.0) * 0.45);
    alpha = clamp(smoothstep(-0.05, 0.3, depth) * (0.5 + 0.5 * ab) + F * 0.5 + foam * 0.6, 0.0, 1.0);
  } else {
    // seen from below: Snell's window to the sky, total internal reflection outside
    float cosT = dot(V, vec3(0.0, -1.0, 0.0));
    float window = smoothstep(0.62, 0.7, cosT);
    vec3 R = refract(-V, N, 1.33);
    vec3 skyc = (dot(R, R) > 0.0) ? mgSkyClear(normalize(vec3(R.x, abs(R.y) + 0.05, R.z))) : vec3(0.0);
    vec3 tir = uDeep * uAmbient * 0.6;
    col = mix(tir, skyc * 0.9, window);
  }
  vec3 w = vWorld - cameraPosition;
  float ff = mgFogFactorRange(w, cameraPosition.y, ${(GRID_RADIUS * 0.7).toFixed(1)}, ${(GRID_RADIUS * 0.97).toFixed(1)});
  col = mix(col, mgFogColorDir(w / max(length(w), 1e-3)), ff);
  alpha = mix(alpha, 1.0, ff);
  gl_FragColor = vec4(max(col, vec3(0.0)), alpha);
}`;

/** radially stretched grid: fine spacing near the centre, reaching GRID_RADIUS at the edge */
function makeGrid(n) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * n * 3);
  const step = 2 / (n - 1);
  const c1 = Math.min(0.08, 1.25 / (step * GRID_RADIUS));
  const map = (s) => {
    const a = Math.abs(s);
    return Math.sign(s) * GRID_RADIUS * (c1 * a + (1 - c1) * a * a * a * a);
  };
  let k = 0;
  for (let j = 0; j < n; j++) {
    const z = map(-1 + j * step);
    for (let i = 0; i < n; i++) {
      pos[k++] = map(-1 + i * step);
      pos[k++] = 0;
      pos[k++] = z;
    }
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  k = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      idx[k++] = a;
      idx[k++] = c;
      idx[k++] = b;
      idx[k++] = b;
      idx[k++] = c;
      idx[k++] = d;
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), GRID_RADIUS * 1.5);
  return { geo, snap: GRID_RADIUS * c1 * step * 2 };
}

function makeHeightTexture(n) {
  const data = new Uint16Array(n * n).fill(THREE.DataUtils.toHalfFloat(-60));
  const tex = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType);
  tex.name = 'water:height';
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const water = registerSystem({
  name: 'water',
  order: 34,
  runWhenPaused: true,

  level: CONFIG.SEA_LEVEL,
  waveHeight: 0,
  cameraUnderwater: false,
  /** 0..1 smooth submersion of the rendering camera */
  underwaterAmount: 0,
  /** @type {THREE.Mesh} */
  mesh: null,
  /** inland water meshes built from G.world.waterBodies */
  bodies: [],
  /** terrain height grids: {global, local} sampling progress (diagnostics) */
  heightInfo: { globalN: 0, localN: 0, localX: NaN, localZ: NaN, samples: 0 },

  init() {
    const q = G.quality;
    this._quality = -1;
    this._seaState = 0.4;
    this._t = 0;
    this._scroll = new Float64Array(4);
    // terrain height grids (CPU copies used for wave attenuation in heightAt)
    this._gH = null; // Float32Array GLOBAL_N² (null until sampled)
    this._gN = 0;
    this._lH = null;
    this._lX0 = 0;
    this._lZ0 = 0;
    this._texG = makeHeightTexture(GLOBAL_N);
    this._texL = makeHeightTexture(LOCAL_N);
    const normal = (G.textures && G.textures.get && G.textures.get('water_normal')) || null;
    if (normal) {
      normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
    }
    this._flatNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    this._flatNormal.needsUpdate = true;
    this._uni = {
      uWaveA: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
      uWaveB: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
      uFade: { value: new THREE.Vector4(180, 700, 5, 0) },
      tHeightG: { value: this._texG },
      tHeightL: { value: this._texL },
      uHeightG: { value: new THREE.Vector4(-WORLD_HALF, -WORLD_HALF, 2 * WORLD_HALF, 0) },
      uHeightL: { value: new THREE.Vector4(0, 0, LOCAL_SIZE, 0) },
      uLevel: { value: this.level },
      tNormal: { value: normal || this._flatNormal },
      uScroll: { value: new THREE.Vector4() },
      uWaterP: { value: new THREE.Vector4(0.12, 0, 0, 0) },
      uShallow: { value: new THREE.Color(0.06, 0.42, 0.44) },
      uDeep: { value: new THREE.Color(0.006, 0.05, 0.11) },
      uLightDir: { value: new THREE.Vector3(0, 1, 0) },
      uLightCol: { value: new THREE.Color(1, 1, 1) },
      uAmbient: { value: new THREE.Color(0.5, 0.6, 0.8) },
      uMoonGlit: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    this._mat = null;
    this._buildMesh(q);
    G.events.on('quality:change', (e) => {
      if (e.reason === 'level' || e.reason === 'detect') this._buildMesh(G.quality);
    });

    // terrain height sampling (time sliced)
    this._startGlobalSampling();
    this._localJob = null;

    // follow the camera that is about to render, snapped to the fine grid spacing
    G.renderer.addPassHook((ctx) => {
      if (ctx.scene !== G.scene) return;
      ctx.camera.getWorldPosition(_pos);
      const s = this._snap || 4;
      this.mesh.position.set(Math.round(_pos.x / s) * s, 0, Math.round(_pos.z / s) * s);
      this.mesh.updateMatrixWorld();
      // the shader fades the waves out with the distance from the rendering camera: heightAt too
      this._camX = _pos.x;
      this._camZ = _pos.z;
      this._hasCam = true;
      const amt = this.underwaterAmountAt(_pos);
      this.underwaterAmount = amt;
      const under = amt > 0.5;
      if (under !== this.cameraUnderwater) this.cameraUnderwater = under;
      if (amt > 0 || this._postUnder > 0) {
        G.renderer.post.set('underwater', amt);
        this._postUnder = amt;
      }
      this._maybeLocal(_pos.x, _pos.z);
    }, 'beforeScene');
    this._postUnder = 0;
    this._bodiesBuilt = false;
    this._bodiesTry = 0;
  },

  start() {
    this._buildBodies();
  },

  _buildMesh(q) {
    const wq = Math.max(0, Math.min(3, q.get('waterQuality') | 0));
    if (wq === this._quality && this.mesh) return;
    this._quality = wq;
    const n = [64, 100, 136, 168][wq];
    const waves = [2, 4, 5, 6][wq];
    this._numWaves = waves;
    const { geo, snap } = makeGrid(n);
    this._snap = snap;
    if (this._mat) this._mat.dispose();
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, SKY_UNIFORMS, FOG_UNIFORMS, this._uni),
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      defines: { NUM_WAVES: waves, WATER_CLOUDS: wq >= 2 ? 1 : 0, INLAND: 0 },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    mat.name = 'ocean';
    this._mat = mat;
    this._uni.uFade.value.x = [120, 160, 220, 300][wq];
    this._uni.uFade.value.y = [400, 600, 800, 1100][wq];
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = geo;
      this.mesh.material = mat;
      return;
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ocean';
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    this.mesh = mesh;
    G.scene.add(mesh);
  },

  /** inland lakes / rivers from G.world.waterBodies (optional world data) */
  _buildBodies() {
    if (this._bodiesBuilt) return;
    const list = G.world && Array.isArray(G.world.waterBodies) ? G.world.waterBodies : null;
    if (!list) return;
    this._bodiesBuilt = true;
    for (const b of list) {
      try {
        let geo = null;
        const lvl = Number(b.level);
        if (!Number.isFinite(lvl)) continue;
        if (b.type === 'lake' && Array.isArray(b.points) && b.points.length >= 3) {
          // shore polygon {x, z}[] at the lake level
          geo = this._polygon(b.points, lvl, 5);
        } else if (Array.isArray(b.points) && b.points.length >= 2) {
          // river centre line {x, y (surface), z, w (width)}[]
          geo = this._ribbon(b.points, Number(b.width) || 20, lvl);
        } else if (Number.isFinite(b.radius) && Number.isFinite(b.x) && Number.isFinite(b.z)) {
          geo = new THREE.CircleGeometry(b.radius * 1.08, 64).rotateX(-Math.PI / 2);
          geo.translate(b.x, lvl, b.z);
        }
        if (!geo) continue;
        // inland water: same shader, no swell (wave matrix is world-space; level per body)
        const mat = this._lakeMaterial(lvl);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = 'water_' + (b.type || 'lake');
        mesh.renderOrder = 10;
        mesh.userData.body = b;
        G.scene.add(mesh);
        this.bodies.push(mesh);
      } catch (err) {
        G.debug && G.debug.log && G.debug.log('water', 'body failed', err);
      }
    }
  },

  _lakeMaterial(level) {
    const uni = Object.assign({}, this._uni, {
      uLevel: { value: level },
      uFade: { value: new THREE.Vector4(0, 1, 1, 1) },
      uShallow: { value: new THREE.Color(0.08, 0.3, 0.26) },
      uDeep: { value: new THREE.Color(0.01, 0.06, 0.06) },
    });
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, SKY_UNIFORMS, FOG_UNIFORMS, uni),
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      defines: { NUM_WAVES: 0, WATER_CLOUDS: 0, INLAND: 1 },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    mat.name = 'lake';
    return mat;
  },

  /** filled polygon (lake shore) at `level`, pushed `grow` m outwards under the banks */
  _polygon(points, level, grow) {
    const n = points.length;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = points[i];
      const b = points[(i + 1) % n];
      area += a.x * b.z - b.x * a.z;
    }
    const sgn = area >= 0 ? 1 : -1;
    const contour = [];
    for (let i = 0; i < n; i++) {
      const a = points[(i + n - 1) % n];
      const p = points[i];
      const b = points[(i + 1) % n];
      // outward normal of the two adjacent edges (orientation from the signed area)
      let nx = 0;
      let nz = 0;
      for (const [u, v] of [[a, p], [p, b]]) {
        const ex = v.x - u.x;
        const ez = v.z - u.z;
        const l = Math.hypot(ex, ez) || 1;
        nx += (ez / l) * sgn;
        nz += (-ex / l) * sgn;
      }
      const l = Math.hypot(nx, nz) || 1;
      contour.push(new THREE.Vector2(p.x + (nx / l) * grow, p.z + (nz / l) * grow));
    }
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos.set([contour[i].x, level, contour[i].y], i * 3);
    const idx = [];
    for (const t of tris) {
      // face up (+Y) whatever the polygon orientation
      const a = contour[t[0]];
      const b = contour[t[1]];
      const c = contour[t[2]];
      const ny = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y);
      if (ny >= 0) idx.push(t[0], t[1], t[2]);
      else idx.push(t[0], t[2], t[1]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    return geo;
  },

  _ribbon(points, width, level) {
    const n = points.length;
    const pos = new Float32Array(n * 2 * 3);
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(n - 1, i + 1)];
      let dx = b.x - a.x;
      let dz = b.z - a.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const w = (Number(p.w) || Number(p.width) || width) * 0.5 + 2.5;
      const y = Number.isFinite(p.y) ? p.y : level;
      pos.set([p.x - dz * w, y, p.z + dx * w, p.x + dz * w, y, p.z - dx * w], i * 6);
    }
    const idx = [];
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    return geo;
  },

  // ---- terrain height sampling ----------------------------------------------------------------

  _sampleHeight(x, z) {
    const w = G.world;
    if (!w || !w.heightAt) return -60;
    // bulk sampling: the world's fast path (no 4 m tile fills / cache thrash) when it exists
    const h = w.approxHeightAt ? w.approxHeightAt(x, z) : w.heightAt(x, z);
    return Number.isFinite(h) ? Math.max(-200, Math.min(2000, h)) : -60;
  },

  _startGlobalSampling() {
    const self = this;
    const job = function* () {
      // progressive: 64² first (quick), then the full GLOBAL_N² grid
      for (const n of [64, GLOBAL_N]) {
        const arr = new Float32Array(n * n);
        const cell = (2 * WORLD_HALF) / n;
        let t0 = performance.now();
        for (let j = 0; j < n; j++) {
          for (let i = 0; i < n; i++) {
            arr[j * n + i] = self._sampleHeight(-WORLD_HALF + (i + 0.5) * cell, -WORLD_HALF + (j + 0.5) * cell);
            self.heightInfo.samples++;
            if (performance.now() - t0 > 1.0) {
              yield;
              t0 = performance.now();
            }
          }
        }
        self._setGlobal(arr, n);
      }
    };
    G.jobs.add(job, { priority: 4, key: 'water_height_global' });
  },

  _setGlobal(arr, n) {
    this._gH = arr;
    this._gN = n;
    // upload into the GLOBAL_N texture (nearest-upsampled when the grid is coarser)
    const data = this._texG.image.data;
    const N = GLOBAL_N;
    const r = N / n;
    for (let j = 0; j < N; j++) {
      const sj = Math.min(n - 1, Math.floor(j / r));
      for (let i = 0; i < N; i++) data[j * N + i] = THREE.DataUtils.toHalfFloat(arr[sj * n + Math.min(n - 1, Math.floor(i / r))]);
    }
    this._texG.needsUpdate = true;
    this._uni.uHeightG.value.w = 1;
    this.heightInfo.globalN = n;
    this._lReqX = NaN; // re-evaluate the shore test with the better grid
  },

  _maybeLocal(x, z) {
    if (this._localJob && !this._localJob.done) return;
    const cx = this._lCX;
    if (this._lH && Math.abs(x - cx) < LOCAL_SIZE * 0.22 && Math.abs(z - this._lCZ) < LOCAL_SIZE * 0.22) return;
    // keep the grid on a coarse lattice so re-centring is stable
    const cell = LOCAL_SIZE / LOCAL_N;
    const ncx = Math.round(x / (cell * 8)) * cell * 8;
    const ncz = Math.round(z / (cell * 8)) * cell * 8;
    if (this._lH && ncx === this._lCX && ncz === this._lCZ) return;
    // only where the window contains a shore: skip deep sea and dry inland areas (global grid)
    if (ncx !== this._lReqX || ncz !== this._lReqZ) {
      this._lReqX = ncx;
      this._lReqZ = ncz;
      this._lReqT = G.time.now;
      this._lReqNeed = this._windowHasShore(ncx, ncz);
    }
    if (!this._lReqNeed) return;
    // debounce: start once the camera settled in this cell for a moment (fast flights / teleport
    // sequences do not queue work that would be stale on completion)
    if (G.time.now - this._lReqT < LOCAL_DEBOUNCE) return;
    const self = this;
    const x0 = ncx - LOCAL_SIZE / 2;
    const z0 = ncz - LOCAL_SIZE / 2;
    const job = function* () {
      const n = LOCAL_N;
      const arr = new Float32Array(n * n);
      let t0 = performance.now();
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          arr[j * n + i] = self._sampleHeight(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell);
          self.heightInfo.samples++;
          if (performance.now() - t0 > 1.0) {
            yield;
            t0 = performance.now();
          }
        }
      }
      self._lH = arr;
      self._lX0 = x0;
      self._lZ0 = z0;
      self._lCX = ncx;
      self._lCZ = ncz;
      const data = self._texL.image.data;
      for (let k = 0; k < n * n; k++) data[k] = THREE.DataUtils.toHalfFloat(arr[k]);
      self._texL.needsUpdate = true;
      self._uni.uHeightL.value.set(x0, z0, LOCAL_SIZE, 1);
      self.heightInfo.localN++;
      self.heightInfo.localX = ncx;
      self.heightInfo.localZ = ncz;
    };
    this._localJob = G.jobs.add(job, { priority: 6, key: 'water_height_local' });
  },

  /** true when the local window around (cx, cz) may contain a shore (unknown → true) */
  _windowHasShore(cx, cz) {
    const g = this._gH;
    const n = this._gN;
    if (!g || n < 2) return true;
    const cell = (2 * WORLD_HALF) / n;
    const half = LOCAL_SIZE / 2 + cell;
    const i0 = Math.max(0, Math.floor((cx - half + WORLD_HALF) / cell));
    const i1 = Math.min(n - 1, Math.floor((cx + half + WORLD_HALF) / cell));
    const j0 = Math.max(0, Math.floor((cz - half + WORLD_HALF) / cell));
    const j1 = Math.min(n - 1, Math.floor((cz + half + WORLD_HALF) / cell));
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const v = g[j * n + i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    const L = this.level;
    return !(lo > L + 2.5 || hi < L - 40);
  },

  /** terrain height from the sampled grids (bilinear), NaN when nothing is sampled yet */
  terrainHeightAt(x, z) {
    if (this._lH) {
      const cell = LOCAL_SIZE / LOCAL_N;
      const u = (x - this._lX0) / cell - 0.5;
      const v = (z - this._lZ0) / cell - 0.5;
      if (u >= 0 && v >= 0 && u < LOCAL_N - 1 && v < LOCAL_N - 1) return bilinear(this._lH, LOCAL_N, u, v);
    }
    if (this._gH) {
      const n = this._gN;
      const cell = (2 * WORLD_HALF) / n;
      const u = Math.max(0, Math.min(n - 1.001, (x + WORLD_HALF) / cell - 0.5));
      const v = Math.max(0, Math.min(n - 1.001, (z + WORLD_HALF) / cell - 0.5));
      return bilinear(this._gH, n, u, v);
    }
    return NaN;
  },

  // ---- per frame --------------------------------------------------------------------------------

  update(dt) {
    const w = G.weather || {};
    const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
    const wind = num(w.windSpeed, 3) * (1 + 0.35 * num(w.gust, 0));
    const storm = clamp01((num(w.windSpeed, 3) - 7) / 8);
    // sea state follows the wind slowly
    const target = Math.max(0.18, Math.min(1.7, 0.16 + wind * 0.085));
    // an instant weather change (load / tests / debug) snaps the sea state instead of easing
    const ic = num(w.instantCount, 0);
    if (ic !== this._instantSeen) {
      this._instantSeen = ic;
      this._seaState = target;
    } else this._seaState += (target - this._seaState) * Math.min(1, (dt > 0 ? dt : 0) / 20);
    const s = this._seaState;
    const t = G.time.game;
    this._t = t;
    // wave parameters (amplitude depends on the sea state, phases in double precision)
    let maxA = 0;
    const nw = this._numWaves || MAX_WAVES;
    for (let i = 0; i < MAX_WAVES; i++) {
      const [lambda, off, weight] = WAVE_SET[i];
      const k = (2 * Math.PI) / lambda;
      const ang = SWELL_ANGLE + off;
      const om = Math.sqrt(GRAV * k);
      W_DX[i] = Math.cos(ang);
      W_DZ[i] = Math.sin(ang);
      W_K[i] = k;
      W_A[i] = i < nw ? s * weight * lambda * 0.011 : 0;
      W_Q[i] = 0.75;
      W_W[i] = om;
      W_PH[i] = (om * t) % (Math.PI * 2);
      maxA += W_A[i];
      this._uni.uWaveA.value[i].set(W_DX[i], W_DZ[i], k, W_A[i]);
      this._uni.uWaveB.value[i].set(W_Q[i], W_PH[i], 0, 0);
    }
    this.waveHeight = maxA;
    // detail normal scroll with the wind
    const wd = w.windDir;
    const wx = wd && typeof wd.x === 'number' ? wd.x : 1;
    const wz = wd && typeof wd.z === 'number' ? wd.z : wd && typeof wd.y === 'number' ? wd.y : 0;
    const sc = this._scroll;
    if (dt > 0) {
      const sp = 0.012 + wind * 0.0016;
      sc[0] = (sc[0] + wx * sp * dt) % 1;
      sc[1] = (sc[1] + wz * sp * dt) % 1;
      sc[2] = (sc[2] + (wx * 0.6 - wz * 0.5) * sp * 1.7 * dt) % 1;
      sc[3] = (sc[3] + (wz * 0.6 + wx * 0.5) * sp * 1.7 * dt) % 1;
    }
    const u = this._uni;
    u.uScroll.value.set(sc[0], sc[1], sc[2], sc[3]);
    u.uWaterP.value.set(0.1 + 0.08 * s, t % 600, storm, num(w.rainIntensity, 0));
    // lighting from the sky
    const sky = G.sky;
    if (sky && sky.sunLight) {
      u.uLightDir.value.copy(sky.lightDir || sky.sunDir);
      u.uLightCol.value.copy(sky.sunLight.color).multiplyScalar(sky.sunLight.intensity);
      if (sky.hemiLight) u.uAmbient.value.copy(sky.hemiLight.color).multiplyScalar(sky.hemiLight.intensity);
      const night = num(sky.night, 0);
      const moonUp = sky.moonDir ? clamp01(sky.moonDir.y * 5) : 0;
      const clear = 1 - clamp01(num(w.cloudCover, 0.3) * 1.2 - 0.2);
      u.uMoonGlit.value.set(0.7, 0.78, 1.0, 3.2 * night * moonUp * clear);
      // deep colour darkens with the sky
      const day = 1 - night;
      u.uShallow.value.setRGB(0.04 + 0.02 * day, 0.3 + 0.28 * day, 0.3 + 0.22 * day).multiplyScalar(0.35 + 0.65 * day);
      u.uDeep.value.setRGB(0.004, 0.03 + 0.025 * day, 0.07 + 0.05 * day).multiplyScalar(0.4 + 0.6 * day);
    }
    if (!this._bodiesBuilt && ++this._bodiesTry % 120 === 1) this._buildBodies();
  },

  // ---- queries ------------------------------------------------------------------------------------

  /** wave amplitude factor: camera-distance fade × shallow-water attenuation (as in the shader) */
  _shallowK(x, z) {
    // distance fade from the rendering camera (shader: 1 - smoothstep(uFade.x, uFade.y, dist))
    let f = 1;
    if (this._hasCam) {
      const fv = this._uni.uFade.value;
      const dx = x - this._camX;
      const dz = z - this._camZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist >= fv.y) return 0;
      if (dist > fv.x) {
        const t = (dist - fv.x) / (fv.y - fv.x);
        f = 1 - t * t * (3 - 2 * t);
      }
    }
    const th = this.terrainHeightAt(x, z);
    if (!Number.isFinite(th)) return f;
    const d = (this.level - th) / this._uni.uFade.value.z;
    const k = d < 0 ? 0 : d > 1 ? 1 : d;
    return f * k * k * (3 - 2 * k);
  },

  /**
   * heightAt(x, z) → sea surface height (m) at the current game time, Gerstner waves included.
   * Allocation-free; inverts the horizontal wave displacement (2 fixed-point iterations).
   */
  heightAt(x, z) {
    const amp = this._shallowK(x, z);
    if (amp <= 0) return this.level;
    let px = x;
    let pz = z;
    for (let it = 0; it < 2; it++) {
      let dx = 0;
      let dz = 0;
      for (let i = 0; i < MAX_WAVES; i++) {
        const A = W_A[i] * amp;
        if (A === 0) continue;
        const c = Math.cos(W_K[i] * (W_DX[i] * px + W_DZ[i] * pz) - W_PH[i]);
        dx += W_Q[i] * A * W_DX[i] * c;
        dz += W_Q[i] * A * W_DZ[i] * c;
      }
      px = x - dx;
      pz = z - dz;
    }
    let y = 0;
    for (let i = 0; i < MAX_WAVES; i++) {
      const A = W_A[i] * amp;
      if (A === 0) continue;
      y += A * Math.sin(W_K[i] * (W_DX[i] * px + W_DZ[i] * pz) - W_PH[i]);
    }
    return this.level + y;
  },

  /** waveNormalAt(x, z, out) → unit normal of the sea surface (THREE.Vector3). */
  waveNormalAt(x, z, out) {
    const o = out || new THREE.Vector3();
    const amp = this._shallowK(x, z);
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (amp > 0) {
      for (let i = 0; i < MAX_WAVES; i++) {
        const A = W_A[i] * amp;
        if (A === 0) continue;
        const th = W_K[i] * (W_DX[i] * x + W_DZ[i] * z) - W_PH[i];
        const wa = W_K[i] * A;
        const c = Math.cos(th);
        nx -= W_DX[i] * wa * c;
        nz -= W_DZ[i] * wa * c;
        ny -= W_Q[i] * wa * Math.sin(th);
      }
    }
    return o.set(nx, ny, nz).normalize();
  },

  /** normalAt(x, z, t?, out?) — foundation alias of waveNormalAt (t is ignored). */
  normalAt(x, z, t, out) {
    return this.waveNormalAt(x, z, out);
  },

  /** inland body containing (x, z) → its level, else NaN */
  _lakeLevel(x, z) {
    const list = this.bodies;
    for (let i = 0; i < list.length; i++) {
      const b = list[i].userData.body;
      if (Number.isFinite(b.radius) && (x - b.x) * (x - b.x) + (z - b.z) * (z - b.z) <= b.radius * b.radius) return b.level;
    }
    return NaN;
  },

  /** levelAt(x, z) → water surface height (sea with waves / lake level), -Infinity on dry land. */
  levelAt(x, z) {
    const world = G.world;
    const lvl = world && world.waterLevelAt ? world.waterLevelAt(x, z) : this.level;
    if (lvl === -Infinity || !Number.isFinite(lvl)) {
      const lk = this._lakeLevel(x, z);
      return Number.isFinite(lk) ? lk : -Infinity;
    }
    if (Math.abs(lvl - this.level) > 0.01) return lvl;
    return this.heightAt(x, z);
  },

  /** depthAt(x, z) → meters of water above the ground (0 on dry land). */
  depthAt(x, z) {
    const world = G.world;
    if (!world || !world.heightAt) return 0;
    const lvl = this.levelAt(x, z);
    if (lvl === -Infinity) return 0;
    const d = lvl - world.heightAt(x, z);
    return d > 0 ? d : 0;
  },

  /** isUnderwater(pos) → true when a point {x, y, z} is below the surface of the sea / a lake. */
  isUnderwater(pos) {
    const lvl = this.levelAt(pos.x, pos.z);
    return lvl !== -Infinity && pos.y < lvl;
  },

  /** underwaterAmountAt(pos) → 0..1, 0.5 exactly at the surface (smooth over ±0.15 m). */
  underwaterAmountAt(pos) {
    const lvl = this.levelAt(pos.x, pos.z);
    if (lvl === -Infinity) return 0;
    return clamp01((lvl - pos.y) / 0.3 + 0.5);
  },
});

function bilinear(arr, n, u, v) {
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  const k = j * n + i;
  const a = arr[k];
  const b = arr[k + 1];
  const c = arr[k + n];
  const d = arr[k + n + 1];
  return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv;
}

export default water;
