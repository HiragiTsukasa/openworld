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

import * as THREE from 'three';
import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { LAYERS, LAYER_COLOR } from './surface.js';

const NL = LAYERS.length;
const HALF = CONFIG.WORLD_HALF;
const SIDE = CONFIG.CHUNKS_PER_SIDE;

const V_HEAD = `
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
`;

const V_BEGIN = `
vMtA = splatA;
vMtB = splatB;
vMtC = splatC;
vMtTint = tintW;
vMtPos = position;
vMtNrm = normal;
`;

const F_HEAD = `
uniform sampler2DArray tMtAlbedo;
uniform sampler2DArray tMtNormal;
uniform sampler2D tMtMask;
uniform sampler2D tMtNoise;
uniform vec3 uMtAvg[${NL}];
uniform float uMtInvTile[${NL}];
uniform float uMtRough[${NL}];
uniform vec2 uMtFade;
varying vec4 vMtA;
varying vec4 vMtB;
varying vec4 vMtC;
varying vec4 vMtTint;
varying vec3 vMtPos;
varying vec3 vMtNrm;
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
for (int i = 0; i < ${NL}; i++) {
  mtW[i] *= mtSum;
  mtAvg += uMtAvg[i] * mtW[i];
  mtRough += uMtRough[i] * mtW[i];
}
float mtDist = length(vViewPosition);
vec3 mtN = normalize(vMtNrm);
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
      vec2 uv = (mtSide > 0.5 ? mtSideUv : mtUv) * uMtInvTile[i];
      vec4 c = texture(tMtAlbedo, vec3(uv, li));
      if (mtSide > 0.2 && mtSide < 0.8) {
        vec2 uvo = (mtSide > 0.5 ? mtUv : mtSideUv) * uMtInvTile[i];
        c = mix(c, texture(tMtAlbedo, vec3(uvo, li)), 0.5 - abs(mtSide - 0.5));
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
// wet shore sand / river banks
mtCol *= 1.0 - 0.36 * vMtTint.a;
// sea bed: absorbed reds below the surface
float mtUnder = smoothstep(0.1, -6.0, vMtPos.y);
mtCol = mix(mtCol, mtCol * vec3(0.5, 0.74, 0.78), mtUnder);
// deeper sea bed fades into the deep-water colour (matches the open ocean without a bed)
mtCol = mix(mtCol, vec3(0.012, 0.05, 0.08), 1.0 - exp(-max(0.0, -vMtPos.y) * 0.075));
diffuseColor.rgb *= mtCol;
`;

const F_ROUGH = `
float roughnessFactor = roughness * mix(mtRough, 0.28, vMtTint.a * 0.85);
`;

const F_NORMAL = `
#if defined(TERRAIN_NORMALS) && !defined(TERRAIN_FAR)
if (mtFade < 0.999) {
  vec3 mtT = normalize(vec3(1.0, 0.0, 0.0) - mtN * mtN.x);
  vec3 mtB = cross(mtT, mtN);
  vec3 mtTn = mtNr.xyz * 2.0 - 1.0;
  mtTn.xy *= (1.0 - mtFade) * 0.85;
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
  uMtAvg: { value: LAYER_COLOR.map((c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)) },
  uMtInvTile: { value: LAYERS.map(() => 1 / 3) },
  uMtRough: { value: LAYERS.map((k) => (k === 'snow' ? 0.6 : k === 'sand' ? 0.85 : 0.93)) },
  uMtFade: { value: new THREE.Vector2(70, 420) },
};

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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + V_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + V_BEGIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + F_HEAD)
      .replace('#include <map_fragment>', F_MAP)
      .replace('#include <roughnessmap_fragment>', F_ROUGH)
      .replace('#include <normal_fragment_maps>', F_NORMAL);
  };
  mat.customProgramCacheKey = () => (typeof prevKey === 'function' ? prevKey.call(mat) : '') + '|mgTerrain:' + (far ? 'far' : 'near') + tier;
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

function srgbToLinear(v) {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/**
 * createTerrainMaterials({tier, size}) → {near, far, mask, setMask(cx, cz, on), fill(), dispose()}. tier 0 (low: one sample, no normal maps) .. 2 (high: anti-tiling + normals).
 */
export function createTerrainMaterials(opts) {
  const tier = opts.tier;
  const size = opts.size;
  const albedo = new Uint8Array(size * size * 4 * NL);
  const normal = new Uint8Array(size * size * 4 * NL);
  for (let l = 0; l < NL; l++) {
    const c = LAYER_COLOR[l];
    const o = l * size * size * 4;
    for (let i = 0; i < size * size; i++) {
      albedo[o + i * 4] = c[0] * 255;
      albedo[o + i * 4 + 1] = c[1] * 255;
      albedo[o + i * 4 + 2] = c[2] * 255;
      albedo[o + i * 4 + 3] = 255;
      normal[o + i * 4] = 128;
      normal[o + i * 4 + 1] = 128;
      normal[o + i * 4 + 2] = 255;
      normal[o + i * 4 + 3] = 235;
    }
  }
  const tA = new THREE.DataArrayTexture(albedo, size, size, NL);
  tA.colorSpace = THREE.SRGBColorSpace;
  const tN = new THREE.DataArrayTexture(normal, size, size, NL);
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
  const maskData = new Uint8Array(SIDE * SIDE);
  const mask = new THREE.DataTexture(maskData, SIDE, SIDE, THREE.RedFormat, THREE.UnsignedByteType);
  mask.magFilter = mask.minFilter = THREE.NearestFilter;
  mask.generateMipmaps = false;
  mask.needsUpdate = true;
  shared.tMtAlbedo.value = tA;
  shared.tMtNormal.value = tN;
  shared.tMtMask.value = mask;
  shared.tMtNoise.value = G.textures ? G.textures.get('noise') : null;
  const fade = tier >= 2 ? [80, 460] : tier === 1 ? [60, 340] : [40, 220];
  shared.uMtFade.value.set(fade[0], fade[1]);

  const near = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), false, tier);
  near.name = 'terrain';
  const far = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), true, tier);
  far.name = 'terrain_far';

  let disposed = false;
  const filled = new Array(NL).fill(false);

  function fillLayer(l) {
    if (disposed || filled[l]) return;
    const T = G.textures;
    const set = T.getSet(LAYERS[l]);
    if (!set || !set.map) return;
    const meta = set.meta || (T.meta ? T.meta(LAYERS[l]) : null);
    if (meta && meta.tile > 0) shared.uMtInvTile.value[l] = 1 / meta.tile;
    const px = pixelsOf(set.map, size);
    if (!px) return;
    filled[l] = true;
    const o = l * size * size * 4;
    albedo.set(px, o);
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < size * size * 4; i += 16) {
      r += srgbToLinear(px[i] / 255);
      g += srgbToLinear(px[i + 1] / 255);
      b += srgbToLinear(px[i + 2] / 255);
    }
    const n = (size * size) / 4;
    shared.uMtAvg.value[l].setRGB(r / n, g / n, b / n, THREE.LinearSRGBColorSpace);
    const pn = set.normalMap ? pixelsOf(set.normalMap, size) : null;
    const po = set.roughnessMap ? pixelsOf(set.roughnessMap, size) : null;
    if (pn) {
      let rs = 0;
      for (let i = 0; i < size * size; i++) {
        normal[o + i * 4] = pn[i * 4];
        normal[o + i * 4 + 1] = pn[i * 4 + 1];
        normal[o + i * 4 + 2] = pn[i * 4 + 2];
        const rv = po ? po[i * 4 + 1] : 235;
        normal[o + i * 4 + 3] = rv;
        rs += rv;
      }
      shared.uMtRough.value[l] = rs / (size * size * 255);
    }
    if (tA.userData.uploaded) tA.addLayerUpdate(l);
    if (tN.userData.uploaded) tN.addLayerUpdate(l);
    tA.needsUpdate = true;
    tN.needsUpdate = true;
  }

  return {
    near,
    far,
    mask,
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
      if (!T) return;
      for (let l = 0; l < NL; l++) {
        if (filled[l]) continue;
        if (T.ready && T.ready(LAYERS[l])) fillLayer(l);
        else if (T.whenReady) {
          const key = LAYERS[l];
          T.whenReady(key).then(() => fillLayer(l), () => {});
        }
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
}
