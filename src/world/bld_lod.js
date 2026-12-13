// MUGEN CITY — buildings: LOD1 shells, far skyline and their shared procedural-window material
// (pure helper, no system).
//
// Shell vertices carry aWin = (u, v) and aWinC = (code, chunkKey) (compact layout: bld_geom.js
// Bucket.toShellGeometry; vertex colours are stored / SHELL_COL_SCALE):
//   code 0..23  facade id: procedural windows (u in bays, v in floors), base colour from the
//               uFacCol uniform table (texture averages) × vertex tint
//   30 plain wall (vertex colour)   31 roof (vertex colour)   32 lit band (emissive at night)
//   33 ground-floor shop band (dark glass, warm lights at night)
// chunkKey ≥ 0 makes the vertex disappear while that chunk's mask texel is set (the far skyline
// hides buildings whose chunk shows LOD0 / LOD1 content); -1 = never masked.

import * as THREE from 'three';
import { FACADE_KEYS, FACADE_KINDS, FACADE_WINSTYLE, FACADE_AVG, facadeKind, tintOf, craneMastX } from './bld_shared.js';
import { SHELL_COL_SCALE } from './bld_geom.js';

export const CODE_PLAIN = 30;
export const CODE_ROOF = 31;
export const CODE_BAND = 32;
export const CODE_SHOP = 33;

// building types whose ground floor shows a shop band (dark glass, warm lights at night)
const SHOP_TYPES = new Set(['tower', 'office', 'zakkyo', 'shophouse', 'shophouse_flat', 'apartment', 'hotel', 'resort']);

/** shellBuilding(B, bucket, b, far, metrics, col) — B frame must be set to the lot */
export function shellBuilding(B, bucket, b, far, metrics, col) {
  const parts = b.parts;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const W = p.x1 - p.x0, D = p.z1 - p.z0, H = p.y1 - p.y0;
    if (far && W * D < 20 && H < 6) continue;
    if (p.kind === 'skeleton') {
      // construction: a few floor slabs as plain boxes
      B.wCode = CODE_PLAIN;
      const n = Math.max(2, Math.round(H / 3.6));
      for (let k = 1; k <= n; k += far ? 2 : 1) B.box(bucket, p.x0, (k * H) / n - 0.4, p.z0, p.x1, (k * H) / n, p.z1, col(0xa5a29b), far ? 31 : 63);
      continue;
    }
    if (p.kind === 'crown') {
      B.wCode = CODE_PLAIN;
      B.box(bucket, p.x0, p.y0, p.z0, p.x1, p.y1, p.z1, col(p.wall), 15 | 16);
      if (b.p && b.p.crown !== 0) {
        B.wCode = CODE_BAND;
        const yb = p.y1 - Math.min(1.2, (p.y1 - p.y0) * 0.25);
        B.box(bucket, p.x0 - 0.05, yb, p.z0 - 0.05, p.x1 + 0.05, yb + 0.35, p.z1 + 0.05, BAND_COLS[b.id % BAND_COLS.length], 15);
      }
      continue;
    }
    const roofed = p.roof === 'gable' || p.roof === 'hip' || p.roof === 'vault';
    let wallTop = p.y1;
    if (p.fac >= 0) {
      const M = metrics(p.fac);
      const yb = Math.max(p.y0, p.facBase);
      B.wCode = p.fac;
      const tt = tintOf(p, b.id);
      const uOff = ((b.id * 7) % 512) * M.bay;
      const hasBase = yb > p.y0 + 0.01;
      const shop = hasBase && b.groundH > 2 && SHOP_TYPES.has(b.type);
      if (far) {
        // far skyline: one wall span per side from the ground (below facBase the window shader
        // draws plain wall in the facade colour), the shop band only on the front, so a facade
        // part costs 4–5 quads instead of 8; the street still glows at night
        if (shop) {
          if (p.y1 > yb + 0.01) B.walls(bucket, p.x0, p.z0, p.x1, p.z1, yb, p.y1, M.bay, M.floor, p.facBase, uOff, tt, 1);
          B.walls(bucket, p.x0, p.z0, p.x1, p.z1, p.y0, p.y1, M.bay, M.floor, p.facBase, uOff, tt, 2 | 4 | 8);
          B.wCode = CODE_SHOP;
          B.walls(bucket, p.x0, p.z0, p.x1, p.z1, p.y0, yb, 4, yb - Math.max(0, p.y0), 0, 0, col(0x3a3d42), 1);
        } else if (p.y1 > p.y0 + 0.01) {
          B.walls(bucket, p.x0, p.z0, p.x1, p.z1, p.y0, p.y1, M.bay, M.floor, p.facBase, uOff, tt, 15);
        }
      } else {
        if (p.y1 > yb + 0.01) B.walls(bucket, p.x0, p.z0, p.x1, p.z1, yb, p.y1, M.bay, M.floor, p.facBase, uOff, tt, 15);
        if (hasBase) {
          // ground floor: shop band on the front, plain base elsewhere
          if (shop) {
            B.wCode = CODE_SHOP;
            B.walls(bucket, p.x0, p.z0, p.x1, p.z1, p.y0, yb, 4, yb - Math.max(0, p.y0), 0, 0, col(0x3a3d42), 1);
            B.wCode = CODE_PLAIN;
            B.box(bucket, p.x0, p.y0, p.z0, p.x1, yb, p.z1, col(0x8f8a82), 2 | 4 | 8);
          } else {
            B.wCode = CODE_PLAIN;
            B.box(bucket, p.x0, p.y0, p.z0, p.x1, yb, p.z1, col(0x8f8a82), 15);
          }
        }
      }
    } else {
      B.wCode = CODE_PLAIN;
      B.box(bucket, p.x0, p.y0, p.z0, p.x1, p.y1, p.z1, col(p.wall), 15);
    }
    if (!roofed && p.roof !== 'saw' && p.parapet > 0.05 && !far) {
      B.wCode = CODE_PLAIN;
      B.box(bucket, p.x0, p.y1, p.z0, p.x1, p.y1 + p.parapet, p.z1, col(p.fac >= 0 ? 0xb7b2a8 : p.wall), 15);
      wallTop = p.y1 + p.parapet;
    } else if (!roofed && p.parapet > 0.05) {
      wallTop = p.y1;
    }
    B.wCode = CODE_ROOF;
    if (p.roof === 'gable' || p.roof === 'vault') {
      B.gable(bucket, p.x0, p.z0, p.x1, p.z1, p.y1, p.roofH, p.roof === 'vault' ? false : p.ridgeX, far ? 0 : p.over, col(p.roofCol), bucket, col(p.wall));
    } else if (p.roof === 'hip') {
      B.hip(bucket, p.x0, p.z0, p.x1, p.z1, p.y1, p.roofH, far ? 0 : p.over, col(p.roofCol));
    } else if (p.roof === 'saw') {
      B.box(bucket, p.x0, p.y1, p.z0, p.x1, p.y1 + p.roofH * 0.5, p.z1, col(p.roofCol), 15 | 16);
    } else {
      B.floorQuad(bucket, p.x0, p.z0, p.x1, p.z1, wallTop, col(p.roofCol));
    }
  }
  // spires
  if (b.p && b.p.spireH > 0) {
    const c = parts[parts.length - 1];
    const sx = (c.x0 + c.x1) * 0.5, sz = (c.z0 + c.z1) * 0.5;
    const r = b.p.crown === 1 ? 0.8 : 0.3;
    B.wCode = CODE_PLAIN;
    B.box(bucket, sx - r, c.y0, sz - r, sx + r, c.y1 + b.p.spireH, sz + r, col(0xb8c0c6), 15 | 16);
  }
}

const BAND_COLS = [[1.6, 1.6, 1.7], [0.3, 1.5, 1.6], [1.8, 1.2, 0.6], [1.8, 0.4, 0.9]];

/** tall-building warning light positions (lot-local) → cb(x, y, z) */
export function warningLights(b, cb) {
  const parts = b.parts;
  if (b.type === 'construction') {
    const p = parts[0];
    cb(craneMastX(p, b.lot ? b.lot.w : 1e9), b.p.craneH + 6.3, (p.z0 + p.z1) / 2);
    return;
  }
  // like real aviation rules: only structures of roughly 60 m and more carry obstruction lights
  if (!b.tall || b.height < 60) return;
  let top = parts[0];
  for (const p of parts) if (p.y1 > top.y1) top = p;
  if (b.p && b.p.spireH > 0) {
    cb((top.x0 + top.x1) / 2, top.y1 + b.p.spireH + 0.4, (top.z0 + top.z1) / 2);
    if (b.height < 110) return;
  }
  const y = top.y1 + 0.5;
  cb(top.x0 + 0.3, y, top.z0 + 0.3);
  cb(top.x1 - 0.3, y, top.z1 - 0.3);
  if (b.height > 140) {
    cb(top.x1 - 0.3, y, top.z0 + 0.3);
    cb(top.x0 + 0.3, y, top.z1 - 0.3);
  }
}

// ------------------------------------------------------------------------------------------------
// material
// ------------------------------------------------------------------------------------------------

/**
 * createShellMaterial(uniforms) → MeshStandardMaterial with the procedural window shader.
 * uniforms: {uMask (DataTexture 64x64 R8), uFacCol (Vector3[24]), uFacWin (float[24]),
 *            uNight {value}, uGlass (Color), uWinWarm (Color), uWinCool (Color)}
 */
export function createShellMaterial(U) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04, envMapIntensity: 0.8 });
  mat.name = 'buildings:shell';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uMask = U.uMask;
    sh.uniforms.uFacCol = U.uFacCol;
    sh.uniforms.uFacWin = U.uFacWin;
    sh.uniforms.uNight = U.uNight;
    sh.uniforms.uGlass = U.uGlass;
    sh.uniforms.uWinWarm = U.uWinWarm;
    sh.uniforms.uWinCool = U.uWinCool;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 aWin;
attribute vec2 aWinC;
uniform sampler2D uMask;
uniform vec3 uFacCol[24];
uniform float uFacWin[24];
varying vec4 vWin;
varying vec3 vBase;
varying float vStyle;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
vColor *= ${SHELL_COL_SCALE.toFixed(1)};`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vWin = vec4(aWin, aWinC);
int bCode = int(aWinC.x + 0.5);
vBase = vec3(1.0);
vStyle = 0.0;
if (bCode < 24) { vBase = uFacCol[bCode]; vStyle = uFacWin[bCode]; }
if (aWinC.y > -0.5) {
  int ck = int(aWinC.y + 0.5);
  float hidden = texelFetch(uMask, ivec2(ck - (ck / 64) * 64, ck / 64), 0).r;
  if (hidden > 0.5) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
uniform vec3 uGlass;
uniform vec3 uWinWarm;
uniform vec3 uWinCool;
varying vec4 vWin;
varying vec3 vBase;
varying float vStyle;
float bHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bWin = 0.0;
float bLit = 0.0;
vec3 bLitCol = vec3(0.0);`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  int code = int(vWin.z + 0.5);
  vec2 cell = floor(vWin.xy);
  vec2 f = fract(vWin.xy);
  vec2 aa = fwidth(vWin.xy);
  float blur = smoothstep(0.18, 0.5, max(aa.x, aa.y));
  if (code < 24) {
    diffuseColor.rgb *= vBase;
    vec2 lo = vec2(0.14, 0.22); vec2 hi = vec2(0.86, 0.80); float frac = 0.42; float lr = 0.42;
    if (vStyle > 1.5 && vStyle < 2.5) { lo = vec2(0.04, 0.06); hi = vec2(0.96, 0.94); frac = 0.85; lr = 0.36; }
    else if (vStyle > 2.5 && vStyle < 3.5) { lo = vec2(0.18, 0.22); hi = vec2(0.82, 0.86); frac = 0.41; lr = 0.5; }
    else if (vStyle > 3.5 && vStyle < 4.5) { lo = vec2(0.28, 0.3); hi = vec2(0.72, 0.74); frac = 0.2; lr = 0.55; }
    else if (vStyle > 4.5 && vStyle < 5.5) { lo = vec2(0.06, 0.72); hi = vec2(0.94, 0.86); frac = 0.12; lr = 0.25; }
    else if (vStyle > 5.5) { lo = vec2(0.1, 0.2); hi = vec2(0.9, 0.86); frac = 0.53; lr = 0.6; }
    vec2 e = max(aa, vec2(0.001));
    vec2 w2 = smoothstep(lo - e, lo + e, f) * (1.0 - smoothstep(hi - e, hi + e, f));
    float wm = w2.x * w2.y * step(0.0, vWin.y);
    bWin = mix(wm, frac * step(0.0, vWin.y), blur);
    // occupancy clusters: whole floor sections share a bias so lit windows group like real offices
    float sect = bHash(vec2(floor(cell.x / 5.0), cell.y) + 17.3);
    float h = mix(bHash(cell + vec2(floor(vWin.x / 64.0) * 7.0, 0.0)), sect, 0.55);
    float on = step(h, lr * 0.62 * uNight);
    bLit = mix(wm * on, frac * lr * 0.45 * uNight, blur);
    float tone = bHash(vec2(floor(cell.x / 5.0), cell.y) + 3.1);
    bLitCol = mix(uWinWarm, uWinCool, step(0.6, tone)) * (0.45 + 0.6 * bHash(cell + 9.7));
    diffuseColor.rgb = mix(diffuseColor.rgb, uGlass * (0.7 + 0.5 * bHash(cell + 1.3)), bWin * 0.92);
  } else if (code == 32) {
    bLit = 1.0;
    bLitCol = diffuseColor.rgb * (0.35 + uNight * 1.6);
    diffuseColor.rgb = min(diffuseColor.rgb, vec3(1.0));
  } else if (code == 33) {
    float wm = smoothstep(0.08, 0.12, f.x) * (1.0 - smoothstep(0.88, 0.92, f.x)) * (1.0 - smoothstep(0.7, 0.74, f.y));
    bWin = mix(wm, 0.6, blur);
    float on = step(bHash(cell + 5.0), 0.75);
    bLit = mix(wm * on, 0.45, blur) * (0.25 + uNight);
    bLitCol = uWinWarm * 1.3;
    diffuseColor.rgb = mix(diffuseColor.rgb, uGlass, bWin);
  }
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.12, bWin);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += bLitCol * bLit;`);
  };
  mat.customProgramCacheKey = () => 'buildings-shell-v2';
  return mat;
}

/** createShellUniforms() → uniform objects shared by every shell material */
export function createShellUniforms() {
  const data = new Uint8Array(64 * 64);
  const mask = new THREE.DataTexture(data, 64, 64, THREE.RedFormat, THREE.UnsignedByteType);
  mask.name = 'buildings:mask';
  mask.minFilter = THREE.NearestFilter;
  mask.magFilter = THREE.NearestFilter;
  mask.generateMipmaps = false;
  mask.needsUpdate = true;
  const facCol = [];
  const facWin = [];
  for (let i = 0; i < 24; i++) {
    const kind = FACADE_KEYS[i] ? facadeKind(i) : 'office';
    const c = new THREE.Color().setHex(FACADE_AVG[kind] || 0xa0a0a0);
    facCol.push(new THREE.Vector3(c.r, c.g, c.b));
    facWin.push(FACADE_WINSTYLE[kind] || 1);
  }
  return {
    maskData: data,
    uMask: { value: mask },
    uFacCol: { value: facCol },
    uFacWin: { value: facWin },
    uNight: { value: 0 },
    uGlass: { value: new THREE.Color(0x1c2a36) },
    uWinWarm: { value: new THREE.Color(1.0, 0.72, 0.42).multiplyScalar(1.7) },
    uWinCool: { value: new THREE.Color(0.75, 0.88, 1.0).multiplyScalar(1.5) },
  };
}

export { FACADE_KINDS };
