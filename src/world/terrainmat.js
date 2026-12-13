// MUGEN CITY — terrain splat material (helper of terrain.js, no system).
//
// One MeshStandardMaterial patched through onBeforeCompile (composed with G.materials'
// wetness / snow patches):
//   * 12 ground layers (surface.js LAYERS) in two DataArrayTextures filled from G.textures:
//     albedo (sRGB) and normal.xyz + roughness (ORM G) in alpha; UVs = world metres / meta.tile
//   * per-vertex weights (3 × vec4), macro tint (rgb, ×2) and ground wetness (a)
//   * anti-tiling: a second, rotated and 3.4× larger sample blended by a macro noise and by
//     distance; side projection for rock / cliff on steep faces
//   * distance blend to the per-layer average colour (no texture work far away)
//   * wet sand / banks (darker, glossy), tinted sea bed under the water
// The far variant (TERRAIN_FAR) reads only the average colours and discards fragments in chunks
// that have a near mesh (coverage mask, one texel per chunk).
// Macro texture (whole world, 8–16 m / texel, built by terrain.js from the height grid): RG =
// ground normal xz, B = cavity (valleys / gullies darker, ridges lighter), A = slope-free
// variation. It gives distant terrain (LOD 1 / far mesh) erosion-scale shading detail far below
// its vertex spacing, and macro colour variation everywhere (anti-tiling at distance).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { LAYERS, LAYER_COLOR, splatAt } from './surface.js';
import { texSize, manageTexture, restoreTexture } from '../render/tex_core.js';
import { TEX_AVG } from '../render/tex_avg.js';

const NL = LAYERS.length;
const HALF = CONFIG.WORLD_HALF;
const SIDE = CONFIG.CHUNKS_PER_SIDE;

const V_HEAD = `
attribute vec2 morph;
uniform vec4 uMtRingPos;
uniform vec4 uMtRingR;
attribute vec4 splatA;
attribute vec4 splatB;
attribute vec4 splatC;
attribute vec4 tintW;
varying vec4 vMtA;
varying vec4 vMtB;
varying vec4 vMtC;
varying vec4 vMtTint;
varying vec3 vMtPos;
varying vec3 vMtNrm;
#if TERRAIN_ROAD == 2
varying float vMtLod0;
#endif
`;

const V_BEGIN = `
#if TERRAIN_ROAD == 2
// 1 on LOD 0 chunks: the road meshes are drawn there, the widened paint steps back under them
vMtLod0 = 0.0;
#ifndef TERRAIN_FAR
if (morph.y < 0.5) vMtLod0 = 1.0;
#endif
#endif
#ifndef TERRAIN_FAR
{
  // geomorph towards the next coarser level near the outer edge of the vertex's LOD ring
  vec2 mtP = position.xz - uMtRingPos.xy;
  vec2 mtA = uMtRingPos.zw;
  float mtT = clamp(dot(mtP, mtA) / max(dot(mtA, mtA), 1e-3), 0.0, 1.0);
  float mtD = length(mtP - mtA * mtT);
  vec2 mtR = morph.y < 0.5 ? uMtRingR.xy : uMtRingR.zw;
  transformed.y += morph.x * smoothstep(mtR.x, mtR.y, mtD);
}
#endif
vMtA = splatA;
vMtB = splatB;
vMtC = splatC;
vMtTint = tintW;
vMtPos = transformed;
vMtNrm = normal;
`;

const F_HEAD = `
uniform sampler2DArray tMtAlbedo;
uniform sampler2DArray tMtNormal;
uniform sampler2D tMtMask;
uniform sampler2D tMtNoise;
uniform sampler2D tMtMacro;
uniform vec3 uMtAvg[${NL}];
uniform float uMtInvTile[${NL}];
uniform float uMtRough[${NL}];
uniform vec2 uMtFade;
uniform sampler2D tMtRoad;
#if TERRAIN_ROAD == 1
uniform sampler2D tMtWalk;
#endif
uniform vec3 uMtRoadCol;
uniform vec3 uMtWalkCol;
uniform vec4 uMtRoadK;
varying vec4 vMtA;
varying vec4 vMtB;
varying vec4 vMtC;
varying vec4 vMtTint;
varying vec3 vMtPos;
varying vec3 vMtNrm;
#if TERRAIN_ROAD == 2
varying float vMtLod0;
#endif
`;

// replaces <map_fragment>: declares mtCol / mtRough / mtNr / mtFade in main() scope
const F_MAP = `
float mtW[${NL}];
mtW[0] = vMtA.x; mtW[1] = vMtA.y; mtW[2] = vMtA.z; mtW[3] = vMtA.w;
mtW[4] = vMtB.x; mtW[5] = vMtB.y; mtW[6] = vMtB.z; mtW[7] = vMtB.w;
mtW[8] = vMtC.x; mtW[9] = vMtC.y; mtW[10] = vMtC.z; mtW[11] = vMtC.w;
float mtSum = 0.0;
for (int i = 0; i < ${NL}; i++) mtSum += mtW[i];
mtSum = 1.0 / max(mtSum, 1e-3);
vec3 mtAvg = vec3(0.0);
float mtRough = 0.0;
int mtDom = 0;
float mtDomW = 0.0;
for (int i = 0; i < ${NL}; i++) {
  mtW[i] *= mtSum;
  mtAvg += uMtAvg[i] * mtW[i];
  mtRough += uMtRough[i] * mtW[i];
  if (mtW[i] > mtDomW) { mtDomW = mtW[i]; mtDom = i; }
}
// distant ground: one coarse (1/8 frequency) sample of the dominant layer keeps the texture's
// large-scale pattern instead of a flat average colour
{
  float fi = float(mtDom);
  vec3 mtCoarse = texture(tMtAlbedo, vec3(vMtPos.xz * uMtInvTile[mtDom] * 0.09 + 0.37, fi), 2.5).rgb;
  float mtLa = dot(uMtAvg[mtDom], vec3(0.3, 0.55, 0.15));
  float mtLc = dot(mtCoarse, vec3(0.3, 0.55, 0.15));
  mtAvg *= mix(1.0, clamp(mtLc / max(mtLa, 1e-3), 0.65, 1.45), 0.6 * mtDomW);
}
float mtDist = length(vViewPosition);
vec3 mtN = normalize(vMtNrm);
vec4 mtMac = texture2D(tMtMacro, (vMtPos.xz + ${HALF.toFixed(1)}) * ${(1 / (2 * HALF)).toFixed(10)});
vec2 mtMxz = mtMac.rg * 2.0 - 1.0;
vec3 mtMN = vec3(mtMxz.x, sqrt(max(0.0, 1.0 - dot(mtMxz, mtMxz))), mtMxz.y);
#ifdef TERRAIN_FAR
float mtMacK = 1.0;
#else
float mtMacK = smoothstep(50.0, 240.0, mtDist);
#endif
// distant ground: the 8 m macro normal carries the gullies / ridges the coarse mesh cannot
mtN = normalize(mix(mtN, mtMN, mtMacK * 0.85));
vec3 mtCol = mtAvg;
vec4 mtNr = vec4(0.5, 0.5, 1.0, 0.0);
float mtFade = 1.0;
#ifdef TERRAIN_FAR
  if (texelFetch(tMtMask, ivec2(clamp(floor((vMtPos.xz + ${HALF.toFixed(1)}) / ${CONFIG.CHUNK.toFixed(1)}), 0.0, ${(SIDE - 1).toFixed(1)})), 0).r > 0.5) discard;
#else
  mtFade = smoothstep(uMtFade.x, uMtFade.y, mtDist);
  if (mtFade < 0.999) {
    vec2 mtUv = vMtPos.xz;
    float mtNs = texture2D(tMtNoise, mtUv * 0.0027).r * 0.65 + texture2D(tMtNoise, mtUv * 0.011 + 0.31).g * 0.35;
    float mtMix = clamp((mtNs - 0.5) * 2.2 + 0.5, 0.0, 1.0) * 0.6 + smoothstep(14.0, 110.0, mtDist) * 0.4;
    float mtSide = smoothstep(0.86, 0.5, mtN.y);
    vec2 mtSideUv = abs(mtN.x) > abs(mtN.z) ? vec2(vMtPos.z, -vMtPos.y) : vec2(vMtPos.x, -vMtPos.y);
    vec3 mtDet = vec3(0.0);
    vec4 mtNacc = vec4(0.0);
    float mtWs = 0.0;
    for (int i = 0; i < ${NL}; i++) {
      float w = mtW[i];
      if (w < 0.03) continue;
      float li = float(i);
      // planar projection from above, side projection on steep faces (blended in between)
      // side projection only for the stone layers (rock, cliff); soft layers stay planar
      float sideL = (i == 8 || i == 9) ? mtSide : 0.0;
      vec2 uv = (sideL > 0.5 ? mtSideUv : mtUv) * uMtInvTile[i];
      vec4 c = texture(tMtAlbedo, vec3(uv, li));
      if (sideL > 0.2 && sideL < 0.8) {
        vec2 uvo = (mtSide > 0.5 ? mtUv : mtSideUv) * uMtInvTile[i];
        c = mix(c, texture(tMtAlbedo, vec3(uvo, li)), 0.5 - abs(sideL - 0.5));
      }
#ifdef TERRAIN_HQ
      vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.29 + vec2(0.37, 0.71);
      c = mix(c, texture(tMtAlbedo, vec3(uv2, li)), mtMix);
#endif
      // height-style blend: brighter (raised) texels win at layer borders
      float hw = w * w * (0.4 + dot(c.rgb, vec3(0.9)));
      mtDet += c.rgb * hw;
#ifdef TERRAIN_NORMALS
      mtNacc += texture(tMtNormal, vec3(uv, li)) * hw;
#endif
      mtWs += hw;
    }
    mtDet /= max(mtWs, 1e-4);
    mtCol = mix(mtDet, mtAvg, mtFade);
#ifdef TERRAIN_NORMALS
    mtNr = mtNacc / max(mtWs, 1e-4);
    mtRough = mix(mtNr.a, mtRough, mtFade);
#endif
  }
#endif
mtCol *= vMtTint.rgb * 2.0;
// sedimentary strata on bare stone (bands follow altitude, warped by noise)
{
  float mtStone = mtW[8] + mtW[9];
  if (mtStone > 0.05) {
    float mtWarp = texture2D(tMtNoise, vMtPos.xz * 0.0041 + 0.53).r;
    float mtSt = sin(vMtPos.y * 0.62 + mtWarp * 7.0) * 0.6 + sin(vMtPos.y * 0.17 + mtWarp * 3.0) * 0.4;
    mtCol *= 1.0 + mtStone * 0.09 * mtSt * (0.5 + mtWarp);
  }
}
// cavity + macro variation (valleys darker / ridges lighter, broad patches at every distance)
float mtCav = mtMac.b * 2.0 - 1.0;
mtCol *= clamp(1.0 + mtCav * (0.32 + 0.25 * mtMacK), 0.55, 1.35) * (0.84 + 0.18 * texture2D(tMtNoise, vMtPos.xz * 0.0013 + 0.17).b + 0.14 * texture2D(tMtNoise, vMtPos.xz * 0.0071 + 0.61).g);
// wet shore sand / river banks
mtCol *= 1.0 - 0.36 * vMtTint.a;
// sea bed: absorbed reds below the surface
float mtUnder = smoothstep(0.1, -6.0, vMtPos.y);
mtCol = mix(mtCol, mtCol * vec3(0.5, 0.74, 0.78), mtUnder);
// deeper sea bed fades into the deep-water colour (matches the open ocean without a bed)
mtCol = mix(mtCol, vec3(0.012, 0.05, 0.08), 1.0 - exp(-max(0.0, -vMtPos.y) * 0.075));
// paved roads beyond the near ring: painted from the road distance field (roadmesh)
float mtRoadA = 0.0;
if (uMtRoadK.y > 0.5) {
#if TERRAIN_ROAD == 1
  // two single-channel fields of their own sizes: the carriageway distance, and the sidewalk as
  // the difference to it (0 .. -uMtRoadK.z metres; constant along a street, so half the size holds it)
  vec2 mtRuv = (vMtPos.xz + ${HALF.toFixed(1)}) * ${(1 / (2 * HALF)).toFixed(10)};
  vec2 mtRd = vec2((texture2D(tMtRoad, mtRuv).r * 255.0 - 128.0) * (uMtRoadK.x / 127.0));
  mtRd.y += (texture2D(tMtWalk, mtRuv).r - 1.0) * uMtRoadK.z;
#elif TERRAIN_ROAD == 2
  // one field: R the carriageway distance, G the sidewalk as the difference to it
  vec2 mtRg = texture2D(tMtRoad, (vMtPos.xz + ${HALF.toFixed(1)}) * ${(1 / (2 * HALF)).toFixed(10)}).rg;
  // (uMtRoadK.w: what the field paints narrow streets wider than they are — taken back where
  // the real road meshes lie on top)
  vec2 mtRd = vec2((mtRg.r * 255.0 - 128.0) * (uMtRoadK.x / 127.0) + step(0.5, vMtLod0) * uMtRoadK.w);
  mtRd.y += (mtRg.g - 1.0) * uMtRoadK.z;
#else
  vec2 mtRd = (texture2D(tMtRoad, (vMtPos.xz + ${HALF.toFixed(1)}) * ${(1 / (2 * HALF)).toFixed(10)}).rg * 255.0 - 128.0) * (uMtRoadK.x / 127.0);
#endif
  vec2 mtFw = max(fwidth(mtRd), vec2(0.04));
  float mtAr = 1.0 - smoothstep(-mtFw.x, mtFw.x, mtRd.x);
  float mtAw = (1.0 - smoothstep(-mtFw.y, mtFw.y, mtRd.y)) * (1.0 - mtAr);
  float mtRn = 0.9 + 0.2 * texture2D(tMtNoise, vMtPos.xz * 0.031 + 0.21).r;
  mtCol = mix(mtCol, uMtRoadCol * mtRn, mtAr);
  mtCol = mix(mtCol, uMtWalkCol * mtRn, mtAw);
  mtRoadA = mtAr + mtAw;
  mtRough = mix(mtRough, 0.9, mtRoadA);
}
diffuseColor.rgb *= mtCol;
`;

const F_ROUGH = `
float roughnessFactor = roughness * mix(mtRough, 0.28, vMtTint.a * 0.85);
`;

const F_NORMAL = `
#if defined(TERRAIN_FAR) || !defined(TERRAIN_NORMALS)
normal = normalize((viewMatrix * vec4(mtN, 0.0)).xyz);
#else
if (mtFade >= 0.999) normal = normalize((viewMatrix * vec4(mtN, 0.0)).xyz);
else {
  vec3 mtT = normalize(vec3(1.0, 0.0, 0.0) - mtN * mtN.x);
  vec3 mtB = cross(mtT, mtN);
  vec3 mtTn = mtNr.xyz * 2.0 - 1.0;
  mtTn.xy *= (1.0 - mtFade) * 0.85 * (1.0 - mtRoadA);
  vec3 mtNw = normalize(mtT * mtTn.x + mtB * mtTn.y + mtN * max(mtTn.z, 0.25));
  normal = normalize((viewMatrix * vec4(mtNw, 0.0)).xyz);
}
#endif
`;

const shared = {
  tMtAlbedo: { value: null },
  tMtNormal: { value: null },
  tMtMask: { value: null },
  tMtNoise: { value: null },
  tMtMacro: { value: null },
  uMtAvg: { value: LAYER_COLOR.map((c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)) },
  uMtInvTile: { value: LAYERS.map(() => 1 / 3) },
  uMtRough: { value: LAYERS.map((k) => (k === 'snow' ? 0.6 : k === 'sand' ? 0.85 : 0.93)) },
  uMtFade: { value: new THREE.Vector2(70, 420) },
  tMtRoad: { value: null },
  tMtWalk: { value: null },
  uMtRoadCol: { value: new THREE.Color(0.05, 0.05, 0.055) },
  uMtWalkCol: { value: new THREE.Color(0.3, 0.29, 0.27) },
  uMtRoadK: { value: new THREE.Vector4(10, 0, 0, 0) },
  uMtRingPos: { value: new THREE.Vector4(0, 0, 0, 0) },
  uMtRingR: { value: new THREE.Vector4(200, 320, 800, 1100) },
};

// layout of the road field (define TERRAIN_ROAD): 0 one RG texture (carriageway, sidewalk
// distances), 1 two single-channel textures (carriageway distance; sidewalk as the difference to
// it — one more sampler), 2 one RG texture (carriageway distance, sidewalk difference)
let roadMode = 0;

function patch(mat, far, tier) {
  if (G.materials && G.materials.applyWetness) {
    try {
      G.materials.applyWetness(mat);
    } catch (_) {
      /* plain material */
    }
  }
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prev === 'function' && prev !== THREE.Material.prototype.onBeforeCompile) prev.call(mat, shader, renderer);
    Object.assign(shader.uniforms, shared);
    shader.defines = shader.defines || {};
    if (far) shader.defines.TERRAIN_FAR = '';
    if (tier >= 1) shader.defines.TERRAIN_NORMALS = '';
    if (tier >= 2) shader.defines.TERRAIN_HQ = '';
    shader.defines.TERRAIN_ROAD = roadMode;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + V_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + V_BEGIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + F_HEAD)
      .replace('#include <map_fragment>', F_MAP)
      .replace('#include <roughnessmap_fragment>', F_ROUGH)
      .replace('#include <normal_fragment_maps>', F_NORMAL);
  };
  mat.customProgramCacheKey = () => (typeof prevKey === 'function' ? prevKey.call(mat) : '') + '|mgTerrain:' + (far ? 'far' : 'near') + tier + 'r' + roadMode;
  mat.needsUpdate = true;
  return mat;
}

/** pixels of a texture image scaled to size² (RGBA bytes), or null */
function pixelsOf(tex, size) {
  const img = tex && tex.image;
  if (!img || typeof document === 'undefined') return null;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (img.data && img.width) {
      if (img.width === size && img.height === size) return new Uint8Array(img.data.buffer, img.data.byteOffset, size * size * 4);
      const tmp = document.createElement('canvas');
      tmp.width = img.width;
      tmp.height = img.height;
      const id = tmp.getContext('2d').createImageData(img.width, img.height);
      id.data.set(img.data.subarray(0, img.width * img.height * 4));
      tmp.getContext('2d').putImageData(id, 0, 0);
      ctx.drawImage(tmp, 0, 0, size, size);
    } else {
      ctx.drawImage(img, 0, 0, size, size);
    }
    return new Uint8Array(ctx.getImageData(0, 0, size, size).data.buffer);
  } catch (_) {
    return null;
  }
}

/**
 * nearLayers(x, z, radius) → boolean[NL]: the ground layers that occur within `radius` of a point
 * (coarse grid of splat samples), or null when the world cannot be sampled.
 */
function nearLayers(x, z, radius) {
  const W = G.world;
  if (!W || typeof W.heightAt !== 'function') return null;
  const near = new Array(NL).fill(false);
  const sp = new Float32Array(16);
  const n = 10;
  const e = 4;
  try {
    for (let j = -n; j <= n; j++) {
      for (let i = -n; i <= n; i++) {
        const px = x + (i / n) * radius;
        const pz = z + (j / n) * radius;
        const h = W.heightAt(px, pz);
        const hx = W.heightAt(px + e, pz) - h;
        const hz = W.heightAt(px, pz + e) - h;
        splatAt(px, pz, h, e / Math.sqrt(hx * hx + hz * hz + e * e), sp);
        for (let l = 0; l < NL; l++) if (sp[l] > 0.02) near[l] = true;
      }
    }
  } catch (_) {
    return null;
  }
  return near;
}

// Half-size ground sets (quality key `textureSize` 0.5) on a preset that would use full-size ones
// (medium / high on phones). The generators draw a quarter of the blades / leaves into a half-size
// tile (same size per tile, so the ground between them shows: darker, duller, emptier), and gravel
// with stones twice as large per tile. The copy into the layer array makes up for both:
//   DENSE[key]   [copies, wR, wG, wB, margin]: the layer is overlaid with shifted copies of
//                itself; a copy's texel replaces the one below when its score (R·wR + G·wG +
//                B·wB) / 256 is higher by more than the margin, i.e. where it shows a blade or a
//                leaf (with its normal and roughness) over bare soil: the coverage of the
//                full-size set. The forest floor scores red against green so that its moss
//                patches are not multiplied.
//   RETILE[key]  the layer repeats this many times per `meta.tile` metres
// and the copied pixels of every layer are scaled to the mean colour of the full-size set
// (src/render/tex_avg.js), which is also the colour the ground fades to in the distance.
const DENSE = { grass: [3, 77, 141, 38, 12], grass_dry: [3, 77, 141, 38, 12], forest_floor: [4, 256, -128, 0, 30] };
const RETILE = { gravel: 2 };
// texel shifts of the overlaid copies (fractions of the tile; any shift keeps it seamless)
const DENSE_SHIFT = [0, 0, 0.51, 0.26, 0.23, 0.68, 0.77, 0.44];

/** pick[i] = the source texel of texel i after overlaying the shifted copies (px: RGBA, size²) */
function densePick(px, size, def, pick) {
  const n = size * size;
  const score = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    pick[i] = i;
    score[i] = (px[i * 4] * def[1] + px[i * 4 + 1] * def[2] + px[i * 4 + 2] * def[3]) >> 8;
  }
  const best = score.slice();
  const margin = def[4];
  for (let c = 1; c < def[0] && c * 2 + 1 < DENSE_SHIFT.length; c++) {
    const sx = Math.round(DENSE_SHIFT[c * 2] * size);
    const sy = Math.round(DENSE_SHIFT[c * 2 + 1] * size);
    for (let y = 0; y < size; y++) {
      const yy = (y + sy) % size;
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const j = yy * size + ((x + sx) % size);
        if (score[j] > best[i] + margin) {
          best[i] = score[j];
          pick[i] = j;
        }
      }
    }
  }
  return pick;
}

/** scales the n RGBA texels at data[o…] so that their mean colour becomes rgb (sRGB bytes) */
function matchMean(data, o, n, rgb) {
  for (let pass = 0; pass < 2; pass++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += data[o + i * 4 + c];
      const mean = sum / n;
      if (mean < 1) continue;
      const g = Math.min(1.6, Math.max(0.6, rgb[c] / mean));
      if (Math.abs(g - 1) < 0.002) continue;
      for (let i = 0; i < n; i++) {
        const v = data[o + i * 4 + c] * g + 0.5;
        data[o + i * 4 + c] = v > 255 ? 255 : v | 0;
      }
    }
  }
}

function srgbToLinear(v) {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/**
 * createTerrainMaterials({tier, size}) → {near, far, mask, setMask(cx, cz, on), setMorph(...), fill(), dispose()}. tier 0 (low: one sample, no normal maps) .. 2 (high: anti-tiling + normals).
 */
export function createTerrainMaterials(opts) {
  const tier = opts.tier;
  // never larger than the generated ground textures (quality key `textureSize`: 256² on phones)
  const size = Math.min(opts.size, texSize(512));
  // half-size sets where the preset asks for full-size ones: see DENSE / RETILE above (low keeps
  // its look: its sets were always half size)
  const half = tier >= 1 && size < opts.size;
  const fullAvg = (l) => {
    const a = half ? TEX_AVG[1] && TEX_AVG[1][LAYERS[l]] : null;
    return a && a[0] >= 0 ? [(a[0] >> 16) & 255, (a[0] >> 8) & 255, a[0] & 255] : null;
  };
  // the two layer arrays are only needed until every layer is on the GPU (see release below)
  let albedo = null;
  let normal = null;
  const phA = { data: new Uint8Array(4 * NL), width: 1, height: 1, depth: NL, __ph: true };
  const phN = { data: new Uint8Array(4 * NL), width: 1, height: 1, depth: NL, __ph: true };
  // tier 0 never samples the normal / roughness array: it stays a 1 × 1 stand-in
  const useNormal = tier > 0;
  // flat colour of a layer until its texture arrives: the baked average of the texture (no change
  // of the mean colour when it fills in), else the palette colour
  const flat = [];
  for (let l = 0; l < NL; l++) {
    const a = G.textures && G.textures.average ? G.textures.average(LAYERS[l]) : null;
    flat.push(fullAvg(l) || (a ? [(a[0] >> 16) & 255, (a[0] >> 8) & 255, a[0] & 255] : [LAYER_COLOR[l][0] * 255, LAYER_COLOR[l][1] * 255, LAYER_COLOR[l][2] * 255]));
    if (a) shared.uMtAvg.value[l].setRGB(flat[l][0] / 255, flat[l][1] / 255, flat[l][2] / 255, THREE.SRGBColorSpace);
    if (a && a[1] >= 0) shared.uMtRough.value[l] = ((a[1] >> 8) & 255) / 255;
  }
  const alloc = () => {
    albedo = new Uint8Array(size * size * 4 * NL);
    normal = useNormal ? new Uint8Array(size * size * 4 * NL) : null;
    for (let l = 0; l < NL; l++) {
      const c = flat[l];
      const o = l * size * size * 4;
      for (let i = 0; i < size * size; i++) {
        albedo[o + i * 4] = c[0];
        albedo[o + i * 4 + 1] = c[1];
        albedo[o + i * 4 + 2] = c[2];
        albedo[o + i * 4 + 3] = 255;
      }
      if (normal) {
        for (let i = 0; i < size * size; i++) {
          normal[o + i * 4] = 128;
          normal[o + i * 4 + 1] = 128;
          normal[o + i * 4 + 2] = 255;
          normal[o + i * 4 + 3] = 235;
        }
      }
      phA.data.set([c[0], c[1], c[2], 255], l * 4);
      phN.data.set([128, 128, 255, 235], l * 4);
    }
  };
  alloc();
  const tA = new THREE.DataArrayTexture(albedo, size, size, NL);
  tA.colorSpace = THREE.SRGBColorSpace;
  tA.name = 'terrain:layers';
  const tN = useNormal ? new THREE.DataArrayTexture(normal, size, size, NL) : new THREE.DataArrayTexture(phN.data, 1, 1, NL);
  tN.name = 'terrain:layers:normal';
  for (const t of [tA, tN]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = G.quality ? G.quality.get('anisotropy') || 1 : 1;
    t.needsUpdate = true;
    // per-layer uploads only once the full array exists on the GPU
    t.onUpdate = () => {
      t.userData.uploaded = true;
    };
  }
  // managed: kept while layers are still arriving, released after the upload of the last one; a
  // lost GPU copy (restored WebGL context) refills both arrays
  let refill = null;
  manageTexture(tA, { keep: true, placeholder: phA, regen: () => refill && refill(), onRelease: () => (albedo = null) });
  if (useNormal) manageTexture(tN, { keep: true, placeholder: phN, regen: () => refill && refill(), onRelease: () => (normal = null) });
  const maskData = new Uint8Array(SIDE * SIDE);
  const mask = new THREE.DataTexture(maskData, SIDE, SIDE, THREE.RedFormat, THREE.UnsignedByteType);
  mask.name = 'terrain:mask';
  mask.magFilter = mask.minFilter = THREE.NearestFilter;
  mask.generateMipmaps = false;
  mask.needsUpdate = true;
  shared.tMtAlbedo.value = tA;
  shared.tMtNormal.value = tN;
  shared.tMtMask.value = mask;
  shared.tMtNoise.value = G.textures ? G.textures.get('noise') : null;
  if (!shared.tMtRoad.value) {
    const t = new THREE.DataTexture(new Uint8Array([255, 255]), 1, 1, THREE.RGFormat, THREE.UnsignedByteType);
    t.name = 'terrain:roads:none';
    t.needsUpdate = true;
    shared.tMtRoad.value = t;
  }
  if (!shared.tMtWalk.value) shared.tMtWalk.value = shared.tMtRoad.value;
  // the layout roadmesh will hand over (see roadmesh.js sdfPlan): compiled once, in the boot warm-up
  roadMode = tier === 0 ? 2 : G.quality && G.quality.get && G.quality.get('atlasSize') < 0.99 ? 1 : 0;
  const fade = tier >= 2 ? [110, 650] : tier === 1 ? [80, 460] : [50, 260];
  shared.uMtFade.value.set(fade[0], fade[1]);

  const near = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), false, tier);
  near.name = 'terrain';
  const far = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), true, tier);
  far.name = 'terrain_far';

  let disposed = false;
  const filled = new Array(NL).fill(false);
  const asked = new Array(NL).fill(false);

  function fillLayer(l) {
    if (disposed || filled[l] || !albedo || (useNormal && !normal)) return;
    const T = G.textures;
    const set = T.getSet(LAYERS[l]);
    if (!set || !set.map) return;
    const meta = set.meta || (T.meta ? T.meta(LAYERS[l]) : null);
    if (meta && meta.tile > 0) shared.uMtInvTile.value[l] = ((half && RETILE[LAYERS[l]]) || 1) / meta.tile;
    const px = pixelsOf(set.map, size);
    if (!px) return;
    filled[l] = true;
    const n = size * size;
    const o = l * n * 4;
    // (px may be a view of the set's own pixels: never written to)
    const dense = half ? DENSE[LAYERS[l]] : null;
    const pick = dense ? densePick(px, size, dense, new Uint32Array(n)) : null;
    if (pick) {
      for (let i = 0; i < n; i++) {
        const j = pick[i] * 4;
        albedo[o + i * 4] = px[j];
        albedo[o + i * 4 + 1] = px[j + 1];
        albedo[o + i * 4 + 2] = px[j + 2];
        albedo[o + i * 4 + 3] = px[j + 3];
      }
    } else albedo.set(px, o);
    const target = fullAvg(l);
    if (target) matchMean(albedo, o, n, target);
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < n * 4; i += 16) {
      r += srgbToLinear(albedo[o + i] / 255);
      g += srgbToLinear(albedo[o + i + 1] / 255);
      b += srgbToLinear(albedo[o + i + 2] / 255);
    }
    shared.uMtAvg.value[l].setRGB((r * 4) / n, (g * 4) / n, (b * 4) / n, THREE.LinearSRGBColorSpace);
    const pn = set.normalMap ? pixelsOf(set.normalMap, size) : null;
    const po = set.roughnessMap ? pixelsOf(set.roughnessMap, size) : null;
    if (pn) {
      let rs = 0;
      for (let i = 0; i < n; i++) {
        const j = (pick ? pick[i] : i) * 4;
        const rv = po ? po[j + 1] : 235;
        if (normal) {
          normal[o + i * 4] = pn[j];
          normal[o + i * 4 + 1] = pn[j + 1];
          normal[o + i * 4 + 2] = pn[j + 2];
          normal[o + i * 4 + 3] = rv;
        }
        rs += rv;
      }
      shared.uMtRough.value[l] = rs / (n * 255);
    }
    if (tA.userData.uploaded) tA.addLayerUpdate(l);
    if (useNormal && tN.userData.uploaded) tN.addLayerUpdate(l);
    if (filled.every(Boolean)) {
      // the last layer: after this upload the GPU holds everything, the arrays can go
      manageTexture(tA, { keep: false });
      if (useNormal) manageTexture(tN, { keep: false });
    }
    tA.needsUpdate = true;
    if (useNormal) tN.needsUpdate = true;
  }

  let api = null;
  /** layers needed before the first frame (null: not known yet) */
  let first = null;
  let waiting = false;
  refill = () => {
    if (disposed || albedo) return;
    alloc();
    filled.fill(false);
    asked.fill(false);
    for (const t of useNormal ? [tA, tN] : [tA]) {
      t.userData.uploaded = false;
      t.clearLayerUpdates();
      manageTexture(t, { keep: true });
    }
    restoreTexture(tA, { data: albedo, width: size, height: size, depth: NL });
    if (useNormal) restoreTexture(tN, { data: normal, width: size, height: size, depth: NL });
    if (api) api.fill();
  };

  api = {
    near,
    far,
    mask,
    /** layer array size actually used (≤ opts.size) */
    size,
    /** size of the whole-world macro texture the terrain should build (quality key `atlasSize`) */
    macroSize: tier === 0 || (G.quality && G.quality.get && G.quality.get('atlasSize') < 0.99) ? 1024 : 2048,
    /** the shared geomorph uniforms {uMtRingPos, uMtRingR} (other providers' draped meshes follow the same morph) */
    morphUniforms: { uMtRingPos: shared.uMtRingPos, uMtRingR: shared.uMtRingR },
    /**
     * setMorph(ring {x, z, ax, az}, start0, end0, start1, end1): geomorph rings (metres from the
     * ring capsule) for LOD 0 → 1 and LOD 1 → far
     */
    setMorph(ring, s0, e0, s1, e1) {
      shared.uMtRingPos.value.set(ring.x, ring.z, ring.ax, ring.az);
      shared.uMtRingR.value.set(s0, Math.max(s0 + 1, e0), s1, Math.max(s1 + 1, e1));
    },
    /**
     * setRoads(texture | null, roadColor, walkColor, dmax, walkTexture?, walkRange?) — whole-world
     * road distance field (see rm_sdf.js) painted as asphalt / paving; null switches it off.
     *   (tex, …, dmax)                   RG: R carriageway, G sidewalk distance
     *   (tex, …, dmax, null, walkRange)  RG: R carriageway distance, G the difference sidewalk −
     *                                    carriageway (255 = 0 m .. 0 = −walkRange m)
     *   (tex, …, dmax, walkTex, walkRange)  the same two values in two single-channel textures of
     *                                    their own sizes
     * nearShrink (RG + difference layout only): metres the painted edges step back on LOD 0
     * chunks, for a field that paints narrow streets wider than their meshes.
     */
    setRoads(tex, road, walk, dmax, walkTex, walkRange, nearShrink) {
      if (tex && !tex.name) tex.name = 'roads:sdf';
      if (walkTex && !walkTex.name) walkTex.name = 'roads:sdf:walk';
      if (tex) {
        shared.tMtRoad.value = tex;
        shared.tMtWalk.value = walkTex || tex;
        const mode = walkTex ? 1 : walkRange > 0 ? 2 : 0;
        if (mode !== roadMode) {
          // not the predicted layout: the two programs are rebuilt for it
          roadMode = mode;
          near.needsUpdate = true;
          far.needsUpdate = true;
        }
      }
      if (road) shared.uMtRoadCol.value.copy(road);
      if (walk) shared.uMtWalkCol.value.copy(walk);
      shared.uMtRoadK.value.set(dmax || 10, tex ? 1 : 0, walkRange || 0, nearShrink || 0);
    },
    /** setMacro(texture) — the whole-world macro normal / cavity texture (see header) */
    setMacro(tex) {
      if (tex && tex.isTexture) {
        if (!tex.name) tex.name = 'terrain:macro';
        // built once from the height grid: the CPU copy is only needed for the upload
        manageTexture(tex);
      }
      shared.tMtMacro.value = tex;
    },
    /** set the coverage bit of a chunk (true: a near mesh is drawn there) */
    setMask(cx, cz, on) {
      const i = cz * SIDE + cx;
      const v = on ? 255 : 0;
      if (maskData[i] !== v) {
        maskData[i] = v;
        // uploaded with the next render, in the same frame as the slot visibility change
        mask.needsUpdate = true;
      }
    },
    /** copies the ground textures into the arrays as they become ready */
    fill() {
      const T = G.textures;
      if (!T || !T.whenReady) return;
      // behind the loading screen only the layers around the start position are made (the detail
      // textures fade to the layer's average colour beyond uMtFade.y); the others follow in the
      // background once the game runs. Tests (eager textures) fill everything at once.
      if (!G.ready && T.lazy && !first) {
        if (!waiting && G.jobs && G.jobs.add) {
          waiting = true;
          G.jobs.add(
            function* () {
              let n = 0;
              while (G.state !== 'started' && G.state !== 'ready' && n++ < 2000) yield G.jobs.NEXT_FRAME;
              const p = (G.player && G.player.pos) || (G.chunks && G.chunks.focus) || null;
              first = (p && nearLayers(p.x, p.z, shared.uMtFade.value.y + 80)) || new Array(NL).fill(true);
              waiting = false;
              if (!disposed) api.fill();
            },
            { priority: 70, key: 'terrain:layers' }
          );
        }
        return;
      }
      for (let l = 0; l < NL; l++) {
        if (filled[l] || asked[l]) continue;
        if (!G.ready && first && !first[l]) continue;
        asked[l] = true;
        // whenReady: the set's real pixels are readable in this callback (they are dropped again
        // afterwards — the layer arrays are the only copy the terrain needs)
        T.whenReady(LAYERS[l]).then(
          () => {
            asked[l] = false;
            fillLayer(l);
          },
          () => {
            asked[l] = false;
          }
        );
      }
    },
    get filledCount() {
      return filled.filter(Boolean).length;
    },
    dispose() {
      disposed = true;
      tA.dispose();
      tN.dispose();
      mask.dispose();
      near.dispose();
      far.dispose();
    },
  };
  return api;
}
