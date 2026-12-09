// MUGEN CITY — vegetation rendering helpers (helper of G.vegetation, module `veg`).
//
//   vegMaterial(opts)  → {mat, depth} atlas foliage material (wind + dithered crossfade +
//                        bark-strip wrap + alpha mip boost + flat-lit cards) and its shadow
//                        depth material (G.materials.windDepth + the same patch)
//   fadeMaterial(mat)  → adds the dithered distance fade to any lit material (rocks, canopy)
//   Pool               → growable InstancedMesh written straight into its matrix / colour arrays
//   bakeImpostors()    → side-view albedo atlas of every tree (render target, 8 × 4 cells)
//   FarCards           → camera-facing impostor cards (one InstancedBufferGeometry draw)
//
// Crossfades: every instance gets two ramps from its distance to the real camera (uVgCam, also
// valid in the shadow pass): fade-in (x→y) and fade-out (z→w). Fragments are discarded against an
// interleaved-gradient dither so a fading-out LOD and the fading-in one are exact complements.
import * as THREE from 'three';
import { G } from '../core/game.js';
import { atlasTexture, cellAverage } from './veg_tex.js';
import { geometry, speciesCell } from './veg_models.js';
import { SPECIES } from './veg_species.js';

/** shared camera position for every fade (set once per frame by the system) */
export const U_CAM = { value: new THREE.Vector3() };

const V_HEAD = `
uniform vec3 uVgCam;
uniform vec4 uVgFade;
varying vec2 vVg;
vec2 vgRamps(float d) {
  return vec2(uVgFade.y > uVgFade.x ? clamp((d - uVgFade.x) / (uVgFade.y - uVgFade.x), 0.0, 1.0) : 1.0,
              uVgFade.w > uVgFade.z ? 1.0 - clamp((d - uVgFade.z) / (uVgFade.w - uVgFade.z), 0.0, 1.0) : 1.0);
}
`;
const V_FADE = `
{
#ifdef USE_INSTANCING
  vec3 vgO = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#else
  vec3 vgO = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#endif
  vVg = vgRamps(distance(vgO, uVgCam));
}
`;
const F_HEAD = `
varying vec2 vVg;
float vgIGN(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;
const F_FADE = `
{ float vgN = vgIGN(gl_FragCoord.xy); if (vgN < 1.0 - vVg.x || vgN >= vVg.y) discard; }
`;
// atlas sampling: uv.y >= 1.5 → bark strip wrap (u = strip * 16 + turns, v = 2 + metres / tile)
const F_MAP = `
#ifdef USE_MAP
{
  vec4 vgS;
  if (vMapUv.y >= 1.5) {
    float vgCi = floor(vMapUv.x / 16.0);
    vec2 vgW = vec2(vMapUv.x - vgCi * 16.0, vMapUv.y - 2.0);
    vec2 vgUv = vec2((vgCi + fract(vgW.x)) * 0.125, 0.25 + fract(vgW.y) * 0.25);
    vgS = textureGrad(map, vgUv, dFdx(vgW) * vec2(0.125, 0.25), dFdy(vgW) * vec2(0.125, 0.25));
  } else {
    vgS = texture2D(map, vMapUv);
    vec2 vgT = vMapUv * vec2(textureSize(map, 0));
    vec2 vgDd = max(abs(dFdx(vgT)), abs(dFdy(vgT)));
    vgS.a *= 1.0 + max(log2(max(max(vgDd.x, vgDd.y), 1.0)) - 1.0, 0.0) * 0.3;
#ifdef VG_GRAZE
    // a leaf card seen edge-on is a line of stray texels: let it go
    vec3 vgFn = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
    vgS.a *= smoothstep(0.03, 0.2, abs(dot(vgFn, normalize(vViewPosition))));
#endif
  }
  diffuseColor *= vgS;
}
#endif
`;
// alpha test; with alpha-to-coverage (MSAA tiers) a ~1.4 px ramp centred on the alpha-test
// contour, so the silhouette is the same on every tier and only its edge is resolved
const F_ALPHA = `
#ifdef USE_ALPHATEST
  #ifdef ALPHA_TO_COVERAGE
  diffuseColor.a = clamp((diffuseColor.a - alphaTest) / (max(fwidth(diffuseColor.a), 1e-4) * 1.4) + 0.5, 0.0, 1.0);
  if (diffuseColor.a <= 0.0) discard;
  #else
  if (diffuseColor.a < alphaTest) discard;
  #endif
#endif
`;
// far impostor cards (modelMatrix is identity; instanced attributes)
const V_FAR_HEAD = `
attribute vec4 iPos;
attribute vec4 iDat;
uniform vec3 uVgThin;
varying float vVgB;
`;
const V_FAR_NORMAL = `
  vec3 vgC = iPos.xyz;
  float vgH = iPos.w;
  vec3 vgF = normalize(vgC + vec3(0.0, vgH * 0.5, 0.0) - cameraPosition);
  vec3 vgR = normalize(vec3(-vgF.z, 0.0, vgF.x) + vec3(1e-4, 0.0, 0.0));
  vec3 vgU2 = cross(vgR, vgF);
  vgU2 *= sign(vgU2.y + 1e-4);
  float vgK = smoothstep(0.45, 0.95, -vgF.y);
  vec3 vgUp = normalize(mix(vec3(0.0, 1.0, 0.0), vgU2, vgK));
  vec3 objectNormal = normalize(-vgF * (1.0 - vgK * 0.6) + vgR * position.x * 1.3 + vgUp * (position.y - 0.3) * 0.9 + vec3(0.0, 0.25 - vgK * 0.15, 0.0));
  float vgD = distance(vgC + vec3(0.0, vgH * 0.4, 0.0), uVgCam);
  vVg = vgRamps(vgD);
  float vgKeep = 1.0 - clamp((vgD - uVgThin.x) / max(uVgThin.y - uVgThin.x, 1.0), 0.0, 1.0) * uVgThin.z;
  vVg.y *= clamp((vgKeep - iDat.z) * 14.0, 0.0, 1.0);
  vVgB = iDat.w;
`;
const V_FAR_POS = `
  float vgGrow = 1.0 + (1.0 - vgKeep) * 0.8;
  vec3 transformed = vgC + vec3(0.0, vgH * 0.5 * vgGrow, 0.0) + vgR * (position.x * iDat.x * vgGrow) + vgUp * ((position.y - 0.5) * vgH * vgGrow);
`;
const V_FAR_UV = `
#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = vec2((mod(iDat.y, 8.0) + uv.x) * 0.125, (floor(iDat.y / 8.0) + uv.y) * 0.25);
#endif
`;

// instance colour r ≥ 8 selects the neighbouring atlas cell (plant variant without a new draw)
const V_COLOR = `
#if defined( USE_COLOR_ALPHA )
  vColor = vec4( 1.0 );
#elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
  vColor = vec3( 1.0 );
#endif
#ifdef USE_COLOR
  vColor *= color;
#endif
#ifdef USE_INSTANCING_COLOR
  vColor.xyz *= mod( instanceColor.xyz, 8.0 );
#endif
`;

function patch(sh, o, fade, thin) {
  sh.uniforms.uVgCam = U_CAM;
  sh.uniforms.uVgFade = fade;
  if (thin) sh.uniforms.uVgThin = thin;
  let vs = sh.vertexShader;
  let fs = sh.fragmentShader;
  vs = vs.replace('#include <common>', '#include <common>\n' + V_HEAD + (o.far ? V_FAR_HEAD : ''));
  if (o.far) {
    vs = vs.replace('#include <beginnormal_vertex>', V_FAR_NORMAL);
    vs = vs.replace('#include <begin_vertex>', V_FAR_POS);
    vs = vs.replace('#include <uv_vertex>', V_FAR_UV);
    fs = fs.replace('#include <common>', '#include <common>\nvarying float vVgB;\n');
    fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= vVgB;\n');
  } else {
    vs = vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + V_FADE);
  }
  if (o.vshift) {
    vs = vs.replace('#include <uv_vertex>', '#include <uv_vertex>\n#if defined(USE_INSTANCING_COLOR) && defined(USE_MAP)\n  if (instanceColor.r >= 8.0 && vMapUv.y < 1.5) vMapUv.x += 0.125;\n#endif\n');
    vs = vs.replace('#include <color_vertex>', V_COLOR);
  }
  fs = fs.replace('#include <common>', '#include <common>\n' + F_HEAD);
  fs = fs.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + F_FADE);
  if (o.atlas) {
    fs = fs.replace('#include <map_fragment>', F_MAP);
    fs = fs.replace('#include <alphatest_fragment>', F_ALPHA);
  }
  if (o.flat) fs = fs.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;');
  sh.vertexShader = vs;
  sh.fragmentShader = fs;
}

/**
 * wrap(mat, o, fade?) — chain the vegetation patch after any existing onBeforeCompile
 * (G.materials patches) and extend the program cache key.
 */
function wrap(mat, o, fade, thin) {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  const own = Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile');
  const key = '|vg' + (o.atlas ? 'a' : '') + (o.flat ? 'f' : '') + (o.far ? 'b' : '') + (o.vshift ? 'v' : '');
  mat.onBeforeCompile = function (sh, r) {
    if (own && prev) prev.call(this, sh, r);
    patch(sh, o, fade, thin);
  };
  const ownKey = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey');
  mat.customProgramCacheKey = function () {
    return (ownKey && prevKey ? prevKey.call(this) : '') + key;
  };
  mat.needsUpdate = true;
  return mat;
}

/** fade uniform for a material (vec4 in0, in1, out0, out1; 0 = no ramp) */
export function fadeOf(mat) {
  return mat.userData.vgFade;
}

/** set the ramps of a material (and of its depth twin, which shares the uniform object) */
export function setFade(mat, in0, in1, out0, out1) {
  const f = mat && mat.userData.vgFade;
  if (f) f.value.set(in0, in1, out0, out1);
}

/**
 * vegMaterial({wind, flat, rough, graze}) → {mat, depth}: atlas foliage material (`graze`: cards
 * seen edge-on fade out — crowns only). `wind` is passed to
 * G.materials.applyWind ({strength, speed, height, flutter}); false for no sway.
 */
/** leaf-card materials that take alpha-to-coverage while the scene target is multisampled */
const coverMats = [];

/**
 * syncCoverage() — alpha-to-coverage for the leaf cards on the MSAA tiers (smooth leaf edges
 * instead of 1 px alpha-test steps); plain alpha test where the scene has no samples (FXAA).
 * Call after a quality change.
 */
export function syncCoverage() {
  const q = G.quality;
  const on = !!(q && q.get && (q.get('msaa') | 0) > 0);
  for (const m of coverMats) {
    if (m.alphaToCoverage !== on) {
      m.alphaToCoverage = on;
      m.needsUpdate = true;
    }
  }
  return on;
}

export function vegMaterial(o = {}) {
  const mat = new THREE.MeshStandardMaterial({
    map: atlasTexture(),
    vertexColors: true,
    alphaTest: o.alphaTest || 0.42,
    side: THREE.DoubleSide,
    roughness: o.rough || 0.86,
    metalness: 0,
  });
  mat.name = 'veg:' + (o.name || 'atlas');
  if (o.graze) mat.defines = Object.assign({}, mat.defines, { VG_GRAZE: '' });
  if (mat.alphaTest >= 0.2) {
    coverMats.push(mat);
    mat.addEventListener('dispose', () => {
      const i = coverMats.indexOf(mat);
      if (i >= 0) coverMats.splice(i, 1);
    });
    const q = G.quality;
    mat.alphaToCoverage = !!(q && q.get && (q.get('msaa') | 0) > 0);
  }
  mat.userData.vgFade = { value: new THREE.Vector4(0, 0, 0, 0) };
  const M = G.materials;
  if (o.wind && M && typeof M.applyWind === 'function') {
    try {
      M.applyWind(mat, o.wind);
    } catch (e) {
      /* optional */
    }
  }
  const flags = { atlas: true, flat: o.flat !== false, vshift: !!o.vshift };
  wrap(mat, flags, mat.userData.vgFade);
  let depth = null;
  if (M && typeof M.windDepth === 'function' && o.wind) {
    try {
      depth = M.windDepth(mat);
    } catch (e) {
      depth = null;
    }
  }
  if (!depth) depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: mat.alphaTest, side: mat.side });
  depth.userData.vgFade = mat.userData.vgFade;
  wrap(depth, { atlas: true }, mat.userData.vgFade);
  return { mat, depth };
}

/** fadeMaterial(mat) → mat with the dithered distance fade (rocks, canopy) */
export function fadeMaterial(mat) {
  mat.userData.vgFade = mat.userData.vgFade || { value: new THREE.Vector4(0, 0, 0, 0) };
  return wrap(mat, {}, mat.userData.vgFade);
}

// ------------------------------------------------------------------------------------------------
// instanced pools
// ------------------------------------------------------------------------------------------------
const _col = new THREE.Color();

/**
 * Pool — one InstancedMesh (geometry × material) grown by doubling. Write with begin() /
 * add() / end(); instances are packed (yaw + uniform or xyz scale) straight into the arrays.
 */
export class Pool {
  constructor(parent, geo, mat, depth, o = {}) {
    this.parent = parent;
    this.geo = geo;
    this.mat = mat;
    this.depth = depth;
    this.cast = !!o.cast;
    this.name = o.name || 'veg';
    this.tris = geo && geo.index ? geo.index.count / 3 : 0;
    this.cap = 0;
    this.n = 0;
    this.mesh = null;
    this.order = o.order || 0;
    this._grow(o.cap || 64);
  }
  _grow(cap) {
    const old = this.mesh;
    const m = new THREE.InstancedMesh(this.geo, this.mat, cap);
    m.name = this.name;
    m.frustumCulled = false;
    m.castShadow = this.cast;
    m.receiveShadow = true;
    m.renderOrder = this.order;
    if (this.depth) m.customDepthMaterial = this.depth;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.count = 0;
    m.visible = false;
    if (old) {
      m.instanceMatrix.array.set(old.instanceMatrix.array.subarray(0, Math.min(old.count, cap) * 16));
      m.instanceColor.array.set(old.instanceColor.array.subarray(0, Math.min(old.count, cap) * 3));
      if (old.parent) old.parent.remove(old);
      old.dispose();
    }
    this.mesh = m;
    this.cap = cap;
    this.M = m.instanceMatrix.array;
    this.C = m.instanceColor.array;
    if (this.parent) this.parent.add(m);
  }
  begin() {
    this.n = 0;
  }
  /** add(x, y, z, yaw, sx, sy, sz, r, g, b) */
  add(x, y, z, yaw, sx, sy, sz, r, g, b) {
    if (this.n >= this.cap) {
      if (this.cap >= 65536) return;
      this.mesh.count = this.n;
      this._grow(this.cap * 2);
    }
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const M = this.M, o = this.n * 16;
    M[o] = c * sx; M[o + 1] = 0; M[o + 2] = -s * sx; M[o + 3] = 0;
    M[o + 4] = 0; M[o + 5] = sy; M[o + 6] = 0; M[o + 7] = 0;
    M[o + 8] = s * sz; M[o + 9] = 0; M[o + 10] = c * sz; M[o + 11] = 0;
    M[o + 12] = x; M[o + 13] = y; M[o + 14] = z; M[o + 15] = 1;
    const k = this.n * 3;
    this.C[k] = r; this.C[k + 1] = g; this.C[k + 2] = b;
    this.n++;
  }
  end() {
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    if (this.n) {
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, this.n * 16);
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.clearUpdateRanges();
      m.instanceColor.addUpdateRange(0, this.n * 3);
      m.instanceColor.needsUpdate = true;
    }
  }
  setCast(on) {
    this.cast = !!on;
    this.mesh.castShadow = this.cast;
  }
  dispose() {
    if (this.mesh) {
      if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
      this.mesh.dispose();
    }
    this.mesh = null;
  }
}

// ------------------------------------------------------------------------------------------------
// impostors
// ------------------------------------------------------------------------------------------------
export const IMP_COLS = 8, IMP_ROWS = 4, IMP_CELL = 128;

/**
 * bakeImpostors() → {texture, cells: Map(code → {cell, S}), rt} or null — renders the near
 * geometry of every tree species / variant from the side into an albedo atlas (unlit; the
 * far cards are lit with a rounded normal). Needs G.renderer.three and a ready atlas.
 */
export function bakeImpostors() {
  const R = G.renderer && G.renderer.three;
  if (!R) return null;
  const W = IMP_COLS * IMP_CELL, H = IMP_ROWS * IMP_CELL;
  const rt = new THREE.WebGLRenderTarget(W, H, {
    depthBuffer: true,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace,
  });
  rt.texture.name = 'veg:impostors';
  const scene = new THREE.Scene();
  const mat = new THREE.MeshBasicMaterial({ map: atlasTexture(), vertexColors: true, alphaTest: 0.38, side: THREE.DoubleSide });
  mat.userData.vgFade = { value: new THREE.Vector4(0, 0, 0, 0) };
  wrap(mat, { atlas: true }, mat.userData.vgFade);
  const mesh = new THREE.Mesh(undefined, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, 0, 0.1, 400);
  cam.position.set(0, 0, 150);
  cam.lookAt(0, 0, 0);
  const prevRT = R.getRenderTarget();
  const prevAuto = R.autoClear;
  const prevCol = R.getClearColor(new THREE.Color());
  const prevAlpha = R.getClearAlpha();
  const prevXr = R.xr && R.xr.enabled;
  const cells = new Map();
  try {
    const avg = cellAverage('broad');
    R.setClearColor(_col.setRGB(avg[0] * 0.8, avg[1] * 0.8, avg[2] * 0.8, THREE.SRGBColorSpace), 0);
    R.autoClear = false;
    rt.scissorTest = false;
    rt.viewport.set(0, 0, W, H);
    R.setRenderTarget(rt);
    R.clear(true, true, true);
    let k = 0;
    for (const sp of SPECIES) {
      if (sp.kind !== 'tree') continue;
      for (let v = 0; v < sp.variants && k < IMP_COLS * IMP_ROWS; v++, k++) {
        const geo = geometry(sp.index, v, 0);
        if (!geo) continue;
        if (!geo.boundingBox) geo.computeBoundingBox();
        const bb = geo.boundingBox;
        const wx = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x), Math.abs(bb.min.z), Math.abs(bb.max.z)) * 2;
        const S = Math.max(wx, bb.max.y) * 1.03;
        cam.left = -S / 2;
        cam.right = S / 2;
        cam.top = S;
        cam.bottom = 0;
        cam.updateProjectionMatrix();
        mesh.geometry = geo;
        const px = (k % IMP_COLS) * IMP_CELL, py = Math.floor(k / IMP_COLS) * IMP_CELL;
        rt.viewport.set(px, py, IMP_CELL, IMP_CELL);
        rt.scissor.set(px, py, IMP_CELL, IMP_CELL);
        rt.scissorTest = true;
        R.setRenderTarget(rt);
        R.render(scene, cam);
        cells.set(sp.index * 8 + v, { cell: k, S });
      }
    }
  } catch (e) {
    if (G.debug && G.debug.warn) G.debug.warn('veg: impostor bake failed', e);
  } finally {
    rt.scissorTest = false;
    rt.viewport.set(0, 0, W, H);
    R.setRenderTarget(prevRT);
    R.autoClear = prevAuto;
    R.setClearColor(prevCol, prevAlpha);
    if (R.xr) R.xr.enabled = prevXr;
    mesh.geometry = new THREE.BufferGeometry();
    mesh.geometry.dispose();
    mat.dispose();
  }
  return { texture: rt.texture, cells, rt };
}

// ------------------------------------------------------------------------------------------------
// far cards
// ------------------------------------------------------------------------------------------------
export class FarCards {
  constructor(parent, texture) {
    this.parent = parent;
    this.mat = new THREE.MeshStandardMaterial({ map: texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.92, metalness: 0 });
    this.mat.name = 'veg:far';
    this.mat.userData.vgFade = { value: new THREE.Vector4(0, 0, 0, 0) };
    this.thin = { value: new THREE.Vector3(300, 900, 0.6) };
    wrap(this.mat, { far: true, flat: true }, this.mat.userData.vgFade, this.thin);
    this.cap = 0;
    this.n = 0;
    this.mesh = null;
    this._grow(4096);
  }
  _grow(cap) {
    const old = this.mesh;
    const g = new THREE.InstancedBufferGeometry();
    const e = 0.012;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([e, e, 1 - e, e, 1 - e, 1 - e, e, 1 - e], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const P = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const D = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    P.setUsage(THREE.DynamicDrawUsage);
    D.setUsage(THREE.DynamicDrawUsage);
    if (old) {
      P.array.set(old.geometry.attributes.iPos.array.subarray(0, Math.min(this.n, cap) * 4));
      D.array.set(old.geometry.attributes.iDat.array.subarray(0, Math.min(this.n, cap) * 4));
    }
    g.setAttribute('iPos', P);
    g.setAttribute('iDat', D);
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    const m = new THREE.Mesh(g, this.mat);
    m.name = 'veg:far';
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
    m.visible = false;
    if (old) {
      if (old.parent) old.parent.remove(old);
      old.geometry.dispose();
    }
    this.mesh = m;
    this.cap = cap;
    this.P = P.array;
    this.D = D.array;
    if (this.parent) this.parent.add(m);
  }
  /** staging writes (the live buffers keep drawing until end() swaps the new set in) */
  begin() {
    this.sn = 0;
    if (!this.SP) {
      this.SP = new Float32Array(this.cap * 4);
      this.SD = new Float32Array(this.cap * 4);
    }
  }
  /** add(x, y, z, size, cell, rank, bright) */
  add(x, y, z, size, cell, rank, bright) {
    if (this.sn * 4 >= this.SP.length) {
      if (this.sn >= 262144) return;
      const a = new Float32Array(this.SP.length * 2), b = new Float32Array(this.SD.length * 2);
      a.set(this.SP);
      b.set(this.SD);
      this.SP = a;
      this.SD = b;
    }
    const o = this.sn * 4, P = this.SP, D = this.SD;
    P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = size;
    D[o] = size; D[o + 1] = cell; D[o + 2] = rank; D[o + 3] = bright;
    this.sn++;
  }
  end() {
    if (this.sn > this.cap) {
      let c = this.cap;
      while (c < this.sn) c *= 2;
      this._grow(c);
    }
    this.n = this.sn;
    this.P.set(this.SP.subarray(0, this.n * 4));
    this.D.set(this.SD.subarray(0, this.n * 4));
    const g = this.mesh.geometry;
    g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    const P = g.attributes.iPos, D = g.attributes.iDat;
    P.clearUpdateRanges();
    P.addUpdateRange(0, this.n * 4);
    P.needsUpdate = true;
    D.clearUpdateRanges();
    D.addUpdateRange(0, this.n * 4);
    D.needsUpdate = true;
  }
  get tris() {
    return this.n * 2;
  }
  dispose() {
    if (this.mesh) {
      if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    this.mat.dispose();
    this.mesh = null;
  }
}

// ------------------------------------------------------------------------------------------------
// canopy dome (far forest mass): 4-sided rounded cap, unit radius / height
// ------------------------------------------------------------------------------------------------
export function canopyGeometry() {
  const pos = [0, 1, 0];
  const N = 5;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    pos.push(Math.cos(a) * 0.72, 0.78, Math.sin(a) * 0.72);
  }
  for (let i = 0; i < N; i++) {
    const a = ((i + 0.5) / N) * Math.PI * 2;
    pos.push(Math.cos(a) * 1.0, 0.0, Math.sin(a) * 1.0);
  }
  const idx = [];
  for (let i = 0; i < N; i++) {
    const a = 1 + i, b = 1 + ((i + 1) % N);
    idx.push(0, b, a);
    const c = 1 + N + i;
    idx.push(a, b, c);
    const d = 1 + N + ((i + N - 1) % N);
    idx.push(a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // soften: bias normals upwards so domes shade like canopy, not like rocks
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) {
    const x = n.getX(i), y = n.getY(i) + 0.25, z = n.getZ(i);
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(i, x / l, y / l, z / l);
  }
  return g;
}

/** linear canopy colour of a species (from the atlas leaf cell average, darkened for mass) */
export function canopyColor(si, out) {
  const sp = SPECIES[si];
  const id = sp ? sp.id : 'broad';
  const a = cellAverage(speciesCell(id));
  _col.setRGB(a[0], a[1], a[2], THREE.SRGBColorSpace);
  // mostly forest green: species only tints the mass (sakura / maple read as warm patches)
  const m = id === 'sakura' || id === 'maple' ? 0.4 : 0.6;
  const k = id === 'cedar' || id === 'pine' ? 0.36 : 0.44;
  out[0] = (_col.r * (1 - m) + 0.05 * m) * k;
  out[1] = (_col.g * (1 - m) + 0.085 * m) * k;
  out[2] = (_col.b * (1 - m) + 0.03 * m) * k;
  return out;
}
