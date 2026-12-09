// MUGEN CITY — shared PBR material library (G.materials, ARCHITECTURE §7; tex module).
//
//   G.materials.get('asphalt')                       shared textured PBR material (wet + snow aware)
//   G.materials.get('asphalt', {repeat: 8})          cached variant (each opts combination once)
//   G.materials.facade('facade_office_2', {seed})    facade with night windows (4 seed buckets)
//   G.materials.carPaint(0xc0392b)                   clear-coat paint with metal flakes (no UVs needed)
//   G.materials.neon(0xff3df0, {flicker: true})      neon tube   G.materials.lightLens('tail')
//   G.materials.glass(0x9fb4c4)  chrome()  rubber()  solid(color)  glow(color, k)  basic(color)
//
// Every material is created lazily, cached by key + options and SHARED: never mutate one you got
// from here; ask for a variant through `opts` or take `G.materials.clone(mat)` (keeps patches and
// night registration). Material count stays low because variants are keyed by value, not by user.
//
// Shader patches (onBeforeCompile, composed per material, cached by patch names so programs are
// shared): `applyWetness` (wet darkening, glossy film, puddles with rain ripples, snow cover on
// up-facing surfaces), `applyWind` (tree / foliage sway and flag waves), `applyNightWindows`
// (facade windows switching on one by one at dusk). They only touch the colour / roughness /
// normal / emissive stage and the object-space vertex, so shadows, fog, instancing and
// BatchedMesh keep working. Uniforms live in `G.materials.uniforms` and are updated once per frame.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

/** @type {Map<string, THREE.Material>} */
const cache = new Map();
/** night-lit materials: material → [baseIntensity, dayFloor] */
const nightLit = new Map();
const warned = new Set();
let night = 0;
let nightManual = false;
let snowCover = 0;
let instantSeen = 0;
const override = { wetness: null, rain: null, snow: null, night: null, windowLit: null, windSpeed: null };

/** shared uniforms (one object each, referenced by every patched program) */
const U = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uWetness: { value: 0 },
  uRain: { value: 0 },
  uWindDir: { value: new THREE.Vector2(1, 0) },
  uWindSpeed: { value: 2 },
  uSnow: { value: 0 },
  /** 0..1 share of a facade's switchable windows that are on (hour curve × dusk ramp) */
  uWindowLit: { value: 0 },
  /** tileable RGBA noise (G.textures 'noise'), bound lazily */
  uMgNoise: { value: null },
};

function warnOnce(k, msg) {
  if (warned.has(k)) return;
  warned.add(k);
  console.warn('[MUGEN] materials: ' + msg);
}

// ------------------------------------------------------------------------------------------------
// Shader patch system
// ------------------------------------------------------------------------------------------------

/** material → [{name, ...chunks}] */
const patchMap = new WeakMap();

const V_HEAD = `
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindSpeed;
`;

const F_HEAD = `
uniform float uTime;
uniform float uNight;
uniform float uWetness;
uniform float uRain;
uniform float uSnow;
uniform float uWindowLit;
uniform sampler2D uMgNoise;
float mgHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
`;

// world position / geometric world normal from what every lit material already has
const F_SURFACE_PRELUDE = `
  vec3 mgP = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
  vec3 mgN = normalize((vec4(nonPerturbedNormal, 0.0) * viewMatrix).xyz);
  vec3 mgNp = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  float mgUp = smoothstep(0.62, 0.92, mgN.y);
  vec4 mgNs = texture2D(uMgNoise, mgP.xz * 0.043);
  vec4 mgNs2 = texture2D(uMgNoise, mgP.xz * 0.19 + 0.37);
`;

const PATCHES = {
  wet: {
    fSurface: `
  if (uWetness > 0.002) {
    float mgPor = clamp(roughnessFactor * 1.3 - 0.2, 0.0, 1.0);
    float mgWet = uWetness * mix(0.6, 1.0, mgUp);
    float mgTh = mix(0.75, 0.57, uWetness);
    float mgPud = mgUp * smoothstep(mgTh, mgTh + 0.03, mgNs.r * 0.72 + mgNs2.g * 0.28) * smoothstep(0.3, 0.7, uWetness);
    diffuseColor.rgb *= mix(1.0, mix(0.8, 0.45, mgPor), mgWet) * (1.0 - mgPud * 0.3);
    roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.3 + 0.07, mgWet * 0.85);
    roughnessFactor = mix(roughnessFactor, 0.025, mgPud);
    metalnessFactor *= 1.0 - mgPud;
    normal = normalize(mix(normal, nonPerturbedNormal, max(mgPud, mgWet * 0.3)));
    if (uRain > 0.01 && mgPud > 0.01) {
      vec2 mgQ = mgP.xz * 2.3;
      vec2 mgC = floor(mgQ);
      float mgH = mgHash(mgC);
      vec2 mgD = fract(mgQ) - 0.5 - (vec2(mgHash(mgC + 17.1), mgHash(mgC + 31.7)) - 0.5) * 0.35;
      float mgPh = fract(uTime * 0.85 + mgH * 7.0);
      float mgR = length(mgD);
      float mgRing = sin(clamp((mgR - mgPh * 0.42) * 42.0, -3.14159, 3.14159)) * (1.0 - mgPh) * step(mgH, uRain * 0.8 + 0.1);
      mgRing *= mgPud * (1.0 - smoothstep(12.0, 30.0, length(vViewPosition)));
      vec3 mgRn = vec3(mgD.x, 0.0, mgD.y) / max(mgR, 1e-3) * mgRing * 0.45;
      normal = normalize(normal + (viewMatrix * vec4(mgRn, 0.0)).xyz);
    }
  }
`,
  },
  snow: {
    fSurface: `
  if (uSnow > 0.002) {
    float mgS = smoothstep(0.42, 0.78, mix(mgN.y, mgNp.y, 0.5) + (mgNs2.b - 0.5) * 0.35);
    mgS *= clamp(uSnow * 1.6 - (1.0 - mgNs.r) * 0.7 + 0.15, 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.9, 0.93) * (0.94 + mgNs2.r * 0.12), mgS);
    roughnessFactor = mix(roughnessFactor, 0.62, mgS);
    metalnessFactor *= 1.0 - mgS;
    normal = normalize(mix(normal, nonPerturbedNormal, mgS * 0.75));
  }
`,
  },
  windows: {
    uniforms: (mat) => ({ uWinSeed: mat.userData.mg.uWinSeed, uLitRatio: mat.userData.mg.uLitRatio }),
    fHead: 'uniform float uWinSeed;\nuniform float uLitRatio;\n',
    fEmissive: `
#ifdef USE_EMISSIVEMAP
  {
    vec4 mgE = texture2D(emissiveMap, vEmissiveMapUv);
    vec2 mgTile = floor(vEmissiveMapUv);
    float mgThr = uLitRatio * uWindowLit * (0.15 + 0.85 * smoothstep(0.05, 0.85, uNight));
    mgThr = clamp(mgThr + (mgHash(mgTile + uWinSeed + 3.7) - 0.5) * 0.16 * uWindowLit, 0.0, 1.0);
    float mgR = fract(mgE.a + mgHash(mgTile + uWinSeed));
    float mgOn = 1.0 - smoothstep(mgThr - 0.006, mgThr + 0.006, mgR);
    vec2 mgTs = vec2(textureSize(emissiveMap, 0));
    float mgTpp = max(length(dFdx(vEmissiveMapUv * mgTs)), length(dFdy(vEmissiveMapUv * mgTs)));
    mgOn = mix(mgOn, mgThr, smoothstep(1.5, 4.0, mgTpp));
    totalEmissiveRadiance *= mgE.rgb * mgOn;
  }
#endif
`,
  },
  flicker: {
    uniforms: (mat) => ({ uFlicker: mat.userData.mg.uFlicker }),
    fHead: 'uniform vec2 uFlicker;\n',
    fEmissiveAfter: `
  {
    float mgB = step(0.78, fract(uTime * 0.11 + uFlicker.y));
    float mgF = step(0.3, mgHash(vec2(floor(uTime * 13.0), uFlicker.y * 31.0)));
    totalEmissiveRadiance *= 1.0 - mgB * (1.0 - mgF) * uFlicker.x;
  }
`,
  },
  flakes: {
    uniforms: (mat) => ({ uFlake: mat.userData.mg.uFlake }),
    vHead: 'varying vec3 vMgObj;\n',
    vBegin: '  vMgObj = transformed;\n',
    fHead: 'varying vec3 vMgObj;\nuniform float uFlake;\n',
    fSurface: `
  {
    vec3 mgFp = vMgObj * 240.0;
    vec3 mgFc = floor(mgFp);
    vec3 mgFr = vec3(mgHash(mgFc.xy + mgFc.z * 1.37), mgHash(mgFc.yz + mgFc.x * 2.11), mgHash(mgFc.zx + mgFc.y * 3.07)) - 0.5;
    float mgFade = 1.0 - smoothstep(0.35, 1.1, length(fwidth(mgFp)));
    normal = normalize(normal + mgFr * uFlake * mgFade);
  }
`,
  },
};

/** wind vertex chunk; mode 'tree' (height-weighted sway + leaf flutter) or 'flag' (uv.x-weighted wave) */
function windPatch(mode) {
  const weight =
    mode === 'flag'
      ? '  float mgWt = clamp(uv.x, 0.0, 1.0);\n'
      : '  float mgWt = clamp(transformed.y / max(uWind.z, 0.01), 0.0, 1.6);\n  mgWt *= mgWt;\n';
  const disp =
    mode === 'flag'
      ? `    float mgWave = sin(mgT * 3.2 - uv.x * 7.0 + mgPh * 3.0) + 0.5 * sin(mgT * 5.3 - uv.x * 11.0 + uv.y * 2.0);
    transformed.z += mgWave * uWind.x * mgS * mgWt;
    transformed.x -= abs(mgWave) * uWind.x * 0.15 * mgS * mgWt;
`
      : `    float mgSway = (sin(mgT * 1.1 + mgPh) * 0.6 + sin(mgT * 2.37 + mgPh * 1.7) * 0.25 + 0.55) * mgS;
    vec3 mgD = vec3(uWindDir.x, 0.0, uWindDir.y) * mgSway * uWind.x * mgWt;
    float mgFl = sin(mgT * 8.5 + dot(mgWp, vec3(2.1, 3.3, 1.7))) * uWind.w * mgS * min(mgWt * 4.0, 1.0);
    mgD += vec3(mgFl * 0.6, mgFl, mgFl * 0.45);
    transformed += inverse(mgM) * mgD;
`;
  return {
    uniforms: (mat) => ({ uWind: mat.userData.mg.uWind }),
    vHead: 'uniform vec4 uWind;\n',
    vBegin: `
  {
    vec4 mgO = vec4(transformed, 1.0);
    mat3 mgM = mat3(modelMatrix);
#ifdef USE_BATCHING
    mgO = batchingMatrix * mgO;
    mgM = mgM * mat3(batchingMatrix);
#endif
#ifdef USE_INSTANCING
    mgO = instanceMatrix * mgO;
    mgM = mgM * mat3(instanceMatrix);
#endif
    vec3 mgWp = (modelMatrix * mgO).xyz;
${weight}    float mgS = clamp(uWindSpeed * 0.1, 0.05, 1.8);
    float mgT = uTime * uWind.y;
    float mgPh = dot(mgWp.xz, vec2(0.071, 0.053));
${disp}  }
`,
  };
}

function ensureNoise() {
  if (!U.uMgNoise.value && G.textures) U.uMgNoise.value = G.textures.get('noise');
}

function compose(mat, shader) {
  const list = patchMap.get(mat) || [];
  ensureNoise();
  Object.assign(shader.uniforms, U);
  let vHead = V_HEAD;
  let vBegin = '';
  let fHead = F_HEAD;
  let fSurface = '';
  let fEmissive = null;
  let fEmissiveAfter = '';
  for (const p of list) {
    if (p.uniforms) Object.assign(shader.uniforms, p.uniforms(mat));
    if (p.vHead) vHead += p.vHead;
    if (p.vBegin) vBegin += p.vBegin;
    if (p.fHead) fHead += p.fHead;
    if (p.fSurface) fSurface += p.fSurface;
    if (p.fEmissive) fEmissive = p.fEmissive;
    if (p.fEmissiveAfter) fEmissiveAfter += p.fEmissiveAfter;
  }
  let vs = shader.vertexShader.replace('#include <common>', '#include <common>\n' + vHead);
  if (vBegin) vs = vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vBegin);
  let fs = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + fHead);
  if (fSurface) fs = fs.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{\n' + F_SURFACE_PRELUDE + fSurface + '}\n');
  if (fEmissive || fEmissiveAfter) fs = fs.replace('#include <emissivemap_fragment>', (fEmissive || '#include <emissivemap_fragment>') + '\n' + fEmissiveAfter);
  shader.vertexShader = vs;
  shader.fragmentShader = fs;
}

/**
 * addPatch(mat, name, patch?) — attach a named shader patch (idempotent). Only lit standard /
 * physical materials are patched; others are returned unchanged.
 */
function addPatch(mat, name, patch) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) {
    warnOnce('patch:' + name, 'shader patch "' + name + '" needs a MeshStandardMaterial (skipped)');
    return mat;
  }
  let list = patchMap.get(mat);
  if (!list) {
    list = [];
    patchMap.set(mat, list);
    mat.onBeforeCompile = (shader) => compose(mat, shader);
    mat.customProgramCacheKey = () =>
      'mg:' +
      (patchMap.get(mat) || [])
        .map((p) => p.name)
        .sort()
        .join(',');
  }
  if (list.some((p) => p.name === name)) return mat;
  list.push(Object.assign({ name }, patch || PATCHES[name]));
  mat.needsUpdate = true;
  return mat;
}

function mgData(mat) {
  if (!mat.userData.mg) mat.userData.mg = {};
  return mat.userData.mg;
}

// ------------------------------------------------------------------------------------------------
// Night switching
// ------------------------------------------------------------------------------------------------

function registerNight(m, base, floor = 0) {
  nightLit.set(m, [base, floor]);
  m.emissiveIntensity = base * (floor + (1 - floor) * night);
}

function applyNight(f) {
  f = f < 0 ? 0 : f > 1 ? 1 : f;
  U.uNight.value = f;
  if (Math.abs(f - night) < 1e-3) return;
  night = f;
  for (const [m, e] of nightLit) m.emissiveIntensity = e[0] * (e[1] + (1 - e[1]) * f);
}

function autoNight(hour) {
  // lights on 18:00 → 19:00, off 05:30 → 06:30
  if (hour >= 19 || hour < 5.5) return 1;
  if (hour >= 18) return hour - 18;
  if (hour < 6.5) return 1 - (hour - 5.5);
  return 0;
}

/** share of switchable windows that are on, by hour (evening peak, late-night thinning) */
const LIT_CURVE = [
  [0, 0.6], [1, 0.45], [2, 0.32], [3, 0.24], [4, 0.2], [5, 0.26], [6, 0.34], [7, 0.32], [8.5, 0.2],
  [12, 0.16], [16, 0.24], [17, 0.5], [18, 0.74], [19, 0.9], [21, 0.96], [22.5, 0.86], [24, 0.6],
];
function litCurve(h) {
  h = ((h % 24) + 24) % 24;
  for (let i = 1; i < LIT_CURVE.length; i++) {
    const b = LIT_CURVE[i];
    if (h <= b[0]) {
      const a = LIT_CURVE[i - 1];
      return a[1] + ((b[1] - a[1]) * (h - a[0])) / (b[0] - a[0]);
    }
  }
  return LIT_CURVE[0][1];
}

// ------------------------------------------------------------------------------------------------
// Material construction
// ------------------------------------------------------------------------------------------------

/** per-key PBR tweaks for textured surfaces (metalness comes from the ORM blue channel) */
const SURFACE_PROPS = {
  chrome: { envMapIntensity: 1.4, roughness: 0.6 },
  glass: { transparent: true, opacity: 0.38, depthWrite: false, envMapIntensity: 1.6 },
  tiles: { envMapIntensity: 1.1 },
  snow: { normalScale: 0.6 },
  plastic: { envMapIntensity: 0.9 },
};

/** keys whose materials get wet / snow-covered automatically (ground, roofs, walls, street furniture) */
const WEATHER_RE =
  /^(asphalt|asphalt_worn|concrete|concrete_wall|crosswalk|sidewalk|sidewalk_tactile|tactile|tactile_dots|curb|grass|grass_dry|dirt|mud|sand|rock|cliff|gravel|farmland|forest_floor|manhole|drain|roof_\w+|brick|plaster|tiles|wood|wood_dark|metal|metal_rust|metal_painted|corrugated|container_\d|road_markings|graffiti_\d|facade_\w+)$/;
/** keys with tree sway */
const WIND_RE = /^(leaves_\d|bark|bark_\w+|bamboo)$/;
const TREE_WIND = { strength: 0.22, speed: 1, height: 7, flutter: 0.035 };

/** emissive night behaviour per key: [base intensity, day floor] */
function nightFor(key) {
  if (key === 'neon_atlas') return [2.4, 0.4];
  if (/^billboard_\d+$/.test(key)) return [0.95, 0.05];
  if (/^vending_\d+$/.test(key)) return [1.3, 0.3];
  if (key === 'sign_atlas') return [1.5, 0.08];
  if (key === 'shoji') return [0.9, 0];
  // lit windows stay below the clip point at night exposure (interior detail, not white quads)
  if (/^facade_/.test(key)) return [1.3, 0];
  return null;
}

const BASIC_KEYS = {
  light_glow: { additive: true },
  sprite_atlas: {},
  particle_atlas: {},
  noise: { opaque: true },
  cloud: {},
  smoke: {},
  fire: { additive: true },
  flare: { additive: true },
  caustics: { additive: true },
};

function stableKey(key, opts) {
  if (!opts) return key;
  const names = Object.keys(opts).sort();
  let s = key;
  for (let i = 0; i < names.length; i++) {
    let v = opts[names[i]];
    if (v && v.isColor) v = v.getHex();
    s += '|' + names[i] + '=' + (Array.isArray(v) ? v.join(',') : String(v));
  }
  return s;
}

function tex(key, type, opts) {
  if (opts && opts.repeat !== undefined) return G.textures.get(key, { type, repeat: opts.repeat });
  return G.textures.get(key, type === 'map' ? undefined : { type });
}

function applyCommon(m, opts) {
  if (!opts) return m;
  if (opts.color !== undefined && m.color) m.color.set(opts.color);
  if (opts.emissive !== undefined && m.emissive) m.emissive.set(opts.emissive);
  if (opts.emissiveIntensity !== undefined && m.emissiveIntensity !== undefined) m.emissiveIntensity = opts.emissiveIntensity;
  if (opts.roughness !== undefined && m.roughness !== undefined) m.roughness = opts.roughness;
  if (opts.metalness !== undefined && m.metalness !== undefined) m.metalness = opts.metalness;
  if (opts.envMapIntensity !== undefined && m.envMapIntensity !== undefined) m.envMapIntensity = opts.envMapIntensity;
  if (opts.normalScale !== undefined && m.normalScale) m.normalScale.set(opts.normalScale, opts.normalScale);
  if (opts.opacity !== undefined) {
    m.opacity = opts.opacity;
    if (opts.opacity < 1 && opts.transparent === undefined) m.transparent = true;
  }
  if (opts.transparent !== undefined) m.transparent = opts.transparent;
  if (opts.alphaTest !== undefined) m.alphaTest = opts.alphaTest;
  if (opts.depthWrite !== undefined) m.depthWrite = opts.depthWrite;
  if (opts.depthTest !== undefined) m.depthTest = opts.depthTest;
  if (opts.side !== undefined) m.side = opts.side === 'double' ? THREE.DoubleSide : opts.side === 'back' ? THREE.BackSide : opts.side === 'front' ? THREE.FrontSide : opts.side;
  if (opts.flatShading !== undefined) m.flatShading = opts.flatShading;
  if (opts.vertexColors !== undefined) m.vertexColors = opts.vertexColors;
  if (opts.fog !== undefined) m.fog = opts.fog;
  if (opts.polygonOffset) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = typeof opts.polygonOffset === 'number' ? opts.polygonOffset : -2;
    m.polygonOffsetUnits = m.polygonOffsetFactor;
  }
  return m;
}

/** textured PBR material from a G.textures set: map + normal + ORM (roughness/metalness/AO) + emissive */
function texturedPBR(key, opts, extra) {
  const set = G.textures.getSet(key);
  const orm = set.roughnessMap ? tex(key, 'roughness', opts) : null;
  const m = new THREE.MeshStandardMaterial(
    Object.assign(
      {
        map: tex(key, 'map', opts),
        normalMap: set.normalMap ? tex(key, 'normal', opts) : null,
        roughnessMap: orm,
        metalnessMap: orm,
        aoMap: orm,
        roughness: orm ? 1 : 0.7,
        metalness: orm ? 1 : 0,
      },
      extra
    )
  );
  if (set.emissiveMap && set.emissiveMap !== set.map) {
    m.emissiveMap = tex(key, 'emissive', opts);
    m.emissive.set(0xffffff);
  } else if (set.emissiveMap) {
    m.emissiveMap = m.map;
    m.emissive.set(0xffffff);
  }
  return m;
}

function create(key, opts) {
  const T = G.textures;
  const k = T.aliases && T.aliases[key] ? T.aliases[key] : key;
  let m;
  if (BASIC_KEYS[k]) {
    const def = BASIC_KEYS[k];
    m = new THREE.MeshBasicMaterial({
      map: tex(k, 'map', opts),
      transparent: !def.opaque,
      depthWrite: !!def.opaque,
      blending: def.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  } else if (/^leaves_\d+$/.test(k)) {
    const meta = T.getSet(k).meta;
    m = new THREE.MeshStandardMaterial({
      map: tex(k, 'map', opts),
      normalMap: tex(k, 'normal', opts),
      alphaTest: meta.alphaTest || 0.45,
      side: THREE.DoubleSide,
      roughness: 0.72,
      metalness: 0,
    });
  } else if (k === 'road_markings' || /^graffiti_\d+$/.test(k) || k === 'traffic_signs') {
    m = texturedPBR(k, opts, { transparent: k !== 'traffic_signs', alphaTest: k === 'traffic_signs' ? 0.5 : 0, depthWrite: k === 'traffic_signs', roughness: 0.72, metalness: 0 });
    if (k !== 'traffic_signs') {
      m.polygonOffset = true;
      m.polygonOffsetFactor = m.polygonOffsetUnits = -2;
    }
  } else if (k === 'water_normal' || k === 'water_ripple') {
    m = new THREE.MeshStandardMaterial({ color: 0x1b5f80, normalMap: tex(k, 'map', opts), roughness: 0.06, metalness: 0, transparent: true, opacity: 0.86, envMapIntensity: 1.4 });
  } else if (T.has(k)) {
    m = texturedPBR(k, opts);
    if (/^facade_glass/.test(k)) m.envMapIntensity = 1.3;
    applyCommon(m, SURFACE_PROPS[k]);
  } else {
    warnOnce(key, 'unknown key "' + key + '" (neutral fallback used)');
    m = new THREE.MeshStandardMaterial({ color: 0x8c8c8c, roughness: 0.8, metalness: 0 });
  }
  applyCommon(m, opts);
  m.name = key;
  if (m.isMeshStandardMaterial && !(opts && opts.weather === false)) {
    if (/^facade_/.test(k)) {
      const set = T.getSet(k);
      const md = mgData(m);
      md.uWinSeed = { value: (((opts && opts.seed) | 0) & 3) * 17.31 + (hashKey(k) % 97) * 0.731 };
      md.uLitRatio = { value: set.meta.litRatio || 0.5 };
      // litRatio lands in meta when the generator finishes
      if (!set.ready) T.whenReady(k).then((s) => (md.uLitRatio.value = s.meta.litRatio || 0.5));
      addPatch(m, 'windows');
    }
    if (WEATHER_RE.test(k)) {
      addPatch(m, 'wet');
      addPatch(m, 'snow');
    }
    if (WIND_RE.test(k)) materials.applyWind(m, TREE_WIND);
  }
  const nf = m.isMeshStandardMaterial && m.emissiveMap ? nightFor(k) : null;
  if (nf && !(opts && opts.emissiveIntensity !== undefined)) registerNight(m, nf[0], nf[1]);
  return m;
}

function hashKey(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function cached(ck, make) {
  let m = cache.get(ck);
  if (!m) {
    m = make();
    cache.set(ck, m);
  }
  return m;
}

function hex(c) {
  return new THREE.Color(c).getHex();
}

/** vehicle / signal lens colours: [emissive colour, night intensity, day floor (share of night)] */
const LENS = {
  head: [0xfff1dc, 2.4, 0.2],
  high: [0xf2f6ff, 3.2, 0.15],
  tail: [0xff0c1c, 0.9, 0.35],
  brake: [0xff0c18, 2.4, 1],
  indicator: [0xff9410, 2.6, 1],
  reverse: [0xffffff, 2.2, 1],
  fog: [0xfff0c4, 1.6, 0.25],
  police_red: [0xff0c26, 4, 1],
  police_blue: [0x2a54ff, 5, 1],
  street: [0xffcf8a, 3.2, 0],
  street_led: [0xe9f0ff, 3.2, 0],
  signal_red: [0xff1c18, 2.2, 1],
  signal_amber: [0xffa018, 2.4, 1],
  signal_green: [0x18ffb8, 2.4, 1],
  ped_red: [0xff2018, 2, 1],
  ped_green: [0x28ffc0, 2, 1],
  off: [0x000000, 0, 0],
};

export const materials = registerSystem({
  name: 'materials',
  order: 16,
  runWhenPaused: true,

  /**
   * Shared uniforms of every patched material, updated once per frame (read-only for others):
   * uTime (real s), uNight (0..1), uWetness (0..1), uRain (0..1), uWindDir (vec2 x/z, towards),
   * uWindSpeed (m/s), uSnow (0..1 snow cover, eased), uWindowLit (0..1 hour curve).
   */
  uniforms: U,

  /**
   * get(key, opts?) → cached shared THREE.Material for a texture key of ARCHITECTURE §7
   * (aliases accepted). Ground / roof / wall / facade keys get wetness + snow, trees get wind,
   * facades get night windows, signs / neon / vending / billboards follow the night factor.
   * opts (each distinct combination is cached as its own variant):
   *   color, emissive, emissiveIntensity, roughness, metalness (multiplies the ORM metal channel),
   *   envMapIntensity, normalScale, opacity, transparent, alphaTest, depthWrite, depthTest,
   *   side ('front'|'back'|'double'), flatShading, vertexColors, fog, polygonOffset,
   *   repeat (number | [x, y]), seed (facades: window phase bucket 0..3), weather:false (no patches).
   * 'car_paint' is routed to carPaint(opts.color). Unknown keys return a neutral grey material and
   * warn once (never throws).
   * @param {string} key
   * @param {object} [opts]
   * @returns {THREE.Material}
   */
  get(key, opts) {
    key = String(key);
    if (key === 'car_paint') {
      const o = Object.assign({}, opts);
      const c = o.color === undefined ? 0xa9adb3 : o.color;
      delete o.color;
      return materials.carPaint(c, Object.keys(o).length ? o : undefined);
    }
    return cached(stableKey(key, opts), () => create(key, opts));
  },

  /**
   * facade(key, {seed, repeat}) → shared facade material (night windows + wetness). Buildings
   * with different seeds land in one of 4 buckets with different window switch-on orders; give
   * each building an integer UV offset as well so its tiles hash differently.
   * @param {string} key facade_* key
   * @param {{seed?: number, repeat?: number|number[]}} [opts]
   */
  facade(key, opts) {
    const o = Object.assign({}, opts);
    o.seed = ((o.seed | 0) & 3) >>> 0;
    if (!o.seed) delete o.seed;
    return materials.get(key, Object.keys(o).length ? o : undefined);
  },

  /**
   * carPaint(color, opts?) → cached car paint: metallic base with procedural object-space flakes
   * (no UVs needed) and, on high / ultra quality, a MeshPhysical clear coat.
   * opts: roughness, metalness, flake (0..0.5), envMapIntensity.
   * @param {number|string} color
   * @param {object} [opts]
   */
  carPaint(color, opts) {
    const physical = !!(G.quality && (G.quality.level === 'high' || G.quality.level === 'ultra'));
    return cached(stableKey('carPaint:' + hex(color) + (physical ? ':cc' : ''), opts), () => {
      const P = {
        color,
        roughness: opts && opts.roughness !== undefined ? opts.roughness : 0.36,
        metalness: opts && opts.metalness !== undefined ? opts.metalness : 0.5,
        envMapIntensity: opts && opts.envMapIntensity !== undefined ? opts.envMapIntensity : 1.25,
      };
      const m = physical ? new THREE.MeshPhysicalMaterial(Object.assign(P, { clearcoat: 1, clearcoatRoughness: 0.035 })) : new THREE.MeshStandardMaterial(P);
      mgData(m).uFlake = { value: opts && opts.flake !== undefined ? opts.flake : physical ? 0.34 : 0.16 };
      addPatch(m, 'flakes');
      m.name = 'car_paint';
      return m;
    });
  },

  /**
   * glass(tint?, opts?) → cached clear glass (vehicle / shop windows): low roughness, strong
   * reflections, transparent, no depth write. opts: opacity (0.35), roughness.
   * @param {number|string} [tint]
   * @param {object} [opts]
   */
  glass(tint = 0x9fb2c0, opts) {
    return cached(stableKey('glass:' + hex(tint), opts), () => {
      const orm = G.textures.get('glass', { type: 'roughness' });
      const m = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.35, roughnessMap: orm, metalness: 0, transparent: true, opacity: 0.35, depthWrite: false, envMapIntensity: 1.8 });
      applyCommon(m, opts);
      m.name = 'glass';
      return m;
    });
  },

  /** chrome(opts?) → cached polished metal (bumpers, rims, handles). */
  chrome(opts) {
    return materials.get('chrome', opts);
  },

  /** rubber(opts?) → cached tyre-tread rubber (u across the tread, v around the tyre). */
  rubber(opts) {
    return materials.get('rubber', opts);
  },

  /**
   * neon(color, {flicker}) → cached neon-tube material: emissive with a daytime floor (35 %),
   * blooms at night; flicker adds rare stutter bursts. Shared per colour + flicker flag.
   * @param {number|string} color
   * @param {{flicker?: boolean|number, intensity?: number}} [opts]
   */
  neon(color, opts) {
    const fl = opts && opts.flicker ? (opts.flicker === true ? 1 : +opts.flicker) : 0;
    const k = opts && opts.intensity ? opts.intensity : 1.8;
    return cached('neon:' + hex(color) + ':' + fl + ':' + k, () => {
      const c = new THREE.Color(color);
      const m = new THREE.MeshStandardMaterial({ color: c.clone().multiplyScalar(0.35), emissive: c, roughness: 0.35, metalness: 0 });
      registerNight(m, k, 0.35);
      if (fl > 0) {
        mgData(m).uFlicker = { value: new THREE.Vector2(fl, (hex(color) % 1000) / 1000) };
        addPatch(m, 'flicker');
      }
      m.name = 'neon';
      return m;
    });
  },

  /**
   * lightLens(kind) → cached lamp lens: head, high, tail, brake, indicator, reverse, fog,
   * police_red, police_blue, street, street_led, signal_red / amber / green, ped_red / green, off.
   * Lenses with a day floor < 1 (head, tail, street…) brighten at night; switch a lamp by
   * swapping lens materials (e.g. 'tail' ↔ 'brake', 'signal_red' ↔ 'off'), never by mutating.
   * @param {string} kind
   */
  lightLens(kind) {
    let L = LENS[kind];
    if (!L) {
      warnOnce('lens:' + kind, 'unknown lens "' + kind + '" (head used)');
      L = LENS.head;
      kind = 'head';
    }
    return cached('lens:' + kind, () => {
      const c = new THREE.Color(L[0]);
      const tint = kind === 'off' ? new THREE.Color(0x30302e) : c.clone().multiplyScalar(0.5).lerp(new THREE.Color(0x404040), 0.15);
      const m = new THREE.MeshStandardMaterial({ color: tint, emissive: c, emissiveIntensity: L[1], roughness: 0.1, metalness: 0, envMapIntensity: 1.6 });
      if (L[2] < 1) registerNight(m, L[1], L[2]);
      m.name = 'lens:' + kind;
      return m;
    });
  },

  /**
   * solid(color, opts?) → cached untextured MeshStandardMaterial.
   * opts: roughness (0.6), metalness (0), emissive, emissiveIntensity, opacity, transparent,
   * side, flatShading, vertexColors, envMapIntensity, weather (true: wet / snow patch).
   * @param {number|string} color
   * @param {object} [opts]
   * @returns {THREE.MeshStandardMaterial}
   */
  solid(color, opts) {
    return cached(stableKey('solid:' + hex(color), opts), () => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0 });
      applyCommon(m, opts);
      if (opts && opts.weather) materials.applyWetness(m);
      m.name = 'solid';
      return m;
    });
  },

  /**
   * glow(color, intensity=2, opts?) → cached emissive MeshStandardMaterial (intensity > 1 blooms:
   * neon tubes, lamps, tail lights).
   * @param {number|string} color
   * @param {number} [intensity]
   * @param {object} [opts]
   */
  glow(color, intensity = 2, opts) {
    return cached(stableKey('glow:' + hex(color) + ':' + intensity, opts), () => {
      const m = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: intensity, roughness: 0.5, metalness: 0 });
      applyCommon(m, opts);
      m.name = 'glow';
      return m;
    });
  },

  /**
   * basic(color, opts?) → cached unlit MeshBasicMaterial (opts: opacity, transparent, side,
   * additive, depthWrite, depthTest, fog).
   * @param {number|string} color
   * @param {object} [opts]
   */
  basic(color, opts) {
    return cached(stableKey('basic:' + hex(color), opts), () => {
      const m = new THREE.MeshBasicMaterial({ color });
      applyCommon(m, opts);
      if (opts && opts.additive) {
        m.blending = THREE.AdditiveBlending;
        m.transparent = true;
        m.depthWrite = false;
      }
      m.name = 'basic';
      return m;
    });
  },

  /**
   * applyWetness(mat, {snow=true}) → mat. Rain wetness (darker, glossier; puddles with ripple
   * rings on up-facing surfaces) and snow cover, driven by uWetness / uRain / uSnow. In place:
   * call it on your own material or a clone, not on a shared one you did not create.
   * @param {THREE.Material} mat
   * @param {{snow?: boolean}} [opts]
   */
  applyWetness(mat, opts) {
    addPatch(mat, 'wet');
    if (!opts || opts.snow !== false) addPatch(mat, 'snow');
    return mat;
  },

  /**
   * applyWind(mat, {strength, speed, height, flutter, mode}) → mat. Vertex sway in world wind
   * direction scaled by uWindSpeed. mode 'tree' (default): weight (localY / height)², plus leaf
   * flutter; mode 'flag': weight uv.x, travelling wave along +X displacing local Z.
   * strength = metres at the top in a 10 m/s wind (0.22), speed = time scale (1).
   * Shadows: set mesh.customDepthMaterial = G.materials.windDepth(mat) for swaying shadows.
   * @param {THREE.Material} mat
   * @param {{strength?: number, speed?: number, height?: number, flutter?: number, mode?: string}} [o]
   */
  applyWind(mat, o) {
    o = o || {};
    const mode = o.mode === 'flag' ? 'flag' : 'tree';
    const v = new THREE.Vector4(o.strength === undefined ? 0.22 : o.strength, o.speed === undefined ? 1 : o.speed, o.height === undefined ? 6 : o.height, o.flutter === undefined ? 0.03 : o.flutter);
    const md = mgData(mat);
    if (md.uWind) md.uWind.value.copy(v);
    else md.uWind = { value: v };
    return addPatch(mat, 'wind:' + mode, windPatch(mode));
  },

  /**
   * applyNightWindows(mat, {litRatio, seed}) → mat. Facade emissive data texture (RGB light, A rank):
   * windows switch on one by one as dusk falls (uNight) up to litRatio × the hour curve, with a
   * per-tile (floor(uv)) and per-seed phase so neighbouring buildings differ; far mips fall back to
   * the average lit share. Facade materials from get / facade() already have it.
   * @param {THREE.Material} mat
   * @param {{litRatio?: number, seed?: number}} [o]
   */
  applyNightWindows(mat, o) {
    const md = mgData(mat);
    md.uWinSeed = md.uWinSeed || { value: 0 };
    md.uLitRatio = md.uLitRatio || { value: 0.55 };
    if (o && o.seed !== undefined) md.uWinSeed.value = (o.seed % 1000) * 0.731;
    if (o && o.litRatio !== undefined) md.uLitRatio.value = o.litRatio;
    if (!nightLit.has(mat) && mat.emissive) registerNight(mat, mat.emissiveIntensity > 0 ? mat.emissiveIntensity : 1.9, 0);
    return addPatch(mat, 'windows');
  },

  /**
   * clone(mat) → independent copy that keeps shader patches (with its own per-material uniforms)
   * and night registration. Use instead of mat.clone() for anything from this library.
   * @param {THREE.Material} mat
   */
  clone(mat) {
    const c = mat.clone();
    c.userData = Object.assign({}, mat.userData);
    if (mat.userData.mg) {
      const md = (c.userData.mg = {});
      for (const n in mat.userData.mg) {
        const v = mat.userData.mg[n].value;
        md[n] = { value: v && v.clone ? v.clone() : v };
      }
    }
    const list = patchMap.get(mat);
    if (list) for (const p of list) addPatch(c, p.name, p);
    const nl = nightLit.get(mat);
    if (nl) registerNight(c, nl[0], nl[1]);
    return c;
  },

  /**
   * windDepth(mat) → cached MeshDepthMaterial with the same wind sway / alpha cut-out, for
   * mesh.customDepthMaterial (directional / spot shadows of swaying foliage).
   * @param {THREE.Material} mat
   */
  windDepth(mat) {
    const md = mgData(mat);
    if (md._depth) return md._depth;
    const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map || null, alphaTest: mat.alphaTest || 0, side: mat.side });
    d.userData.mg = { uWind: md.uWind || { value: new THREE.Vector4(0.22, 1, 6, 0.03) } };
    const p = (patchMap.get(mat) || []).find((q) => /^wind:/.test(q.name));
    if (p) {
      patchMap.set(d, [p]);
      d.onBeforeCompile = (shader) => compose(d, shader);
      d.customProgramCacheKey = () => 'mg:' + p.name;
    }
    Object.defineProperty(md, '_depth', { value: d, enumerable: false, configurable: true });
    return d;
  },

  /** patchNames(mat) → names of the shader patches on a material (diagnostics). */
  patchNames(mat) {
    return (patchMap.get(mat) || []).map((p) => p.name);
  },

  /**
   * setOverride(name, value|null) — pin a driving value for photo mode / tests:
   * 'wetness' | 'rain' | 'snow' | 'night' | 'windowLit' | 'windSpeed'. null returns to live data.
   */
  setOverride(name, value) {
    if (name in override) override[name] = value === null || value === undefined ? null : +value;
    materials.update(0);
  },

  /**
   * setNight(factor) — 0 (day) .. 1 (night): drives the emissive intensity of night-lit shared
   * materials (facade windows, billboards, neon, lenses) and uNight. Owned by the sky module;
   * until it is called the factor follows G.sky.night or the game clock. null = automatic.
   * @param {number|null} factor
   */
  setNight(factor) {
    if (factor === null || factor === undefined) {
      nightManual = false;
      return;
    }
    nightManual = true;
    applyNight(+factor || 0);
  },

  /** night → current night factor (0..1). */
  get night() {
    return night;
  },

  /** count → number of cached materials (diagnostics). */
  get count() {
    return cache.size;
  },

  update(dt) {
    const t = G.time || {};
    U.uTime.value = typeof t.now === 'number' ? t.now : performance.now() / 1000;
    const hour = typeof t.hour === 'number' ? t.hour : 12;
    if (override.night !== null) applyNight(override.night);
    else if (!nightManual) applyNight(G.sky && typeof G.sky.night === 'number' ? G.sky.night : autoNight(hour));
    else U.uNight.value = night;
    U.uWindowLit.value = override.windowLit !== null ? override.windowLit : litCurve(hour);
    const w = G.weather || {};
    const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
    U.uWetness.value = override.wetness !== null ? override.wetness : Math.min(1, Math.max(0, num(w.wetness, 0)));
    U.uRain.value = override.rain !== null ? override.rain : Math.min(1, Math.max(0, num(w.rainIntensity, 0)));
    U.uWindSpeed.value = override.windSpeed !== null ? override.windSpeed : Math.max(0, num(w.windSpeed, 2));
    if (w.windDir && typeof w.windDir.x === 'number') {
      const x = w.windDir.x;
      const z = typeof w.windDir.z === 'number' ? w.windDir.z : num(w.windDir.y, 0);
      const l = Math.hypot(x, z);
      if (l > 1e-4) U.uWindDir.value.set(x / l, z / l);
    }
    const target = Math.min(1, num(w.snowIntensity, 0) * 1.25);
    const rdt = Math.min(0.25, Math.max(0, num(t.realDt, dt || 0)));
    // an instant weather change (load / tests / debug / photo mode) snaps the cover instead of
    // easing over minutes
    const ic = num(w.instantCount, 0);
    if (ic !== instantSeen) {
      instantSeen = ic;
      snowCover = target;
    } else snowCover += (target - snowCover) * Math.min(1, rdt / (target > snowCover ? 30 : 90));
    U.uSnow.value = override.snow !== null ? override.snow : snowCover;
  },
});

export default materials;
