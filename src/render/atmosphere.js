// MUGEN CITY — shared atmosphere model (helper of the `render` module, not a system).
//
// * One analytic clear-sky model used everywhere: the sky dome, the environment map, the water
//   reflections (GLSL `mgSkyClear(dir)`) and the CPU (`skyColorAt(dir, out)`), so sky, fog and
//   water meet without seams at the horizon.
// * Global three.js shader-chunk patches (installed at import time, before any program compiles):
//   - fog: height-falloff exponential fog + distance aerial perspective + range fade, coloured
//     like the horizon in the view direction (sun-side warm, anti-sun side cool, Mie glow);
//   - directional shadows fade out towards the edge of the shadow frustum.
//   The extra fog parameters are shared uniform objects injected into every ShaderLib entry
//   (and UniformsLib.fog) — a Vector4 whose clone() returns itself, so all materials share them.
//   Materials whose uniforms lack them fall back to three's classic fog.
// * A small tileable RGBA noise texture for clouds / moon / water (built through G.jobs).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { fbm2p, worley2p } from '../core/rng.js';

/** Vector4 shared by reference between every material (UniformsUtils.clone keeps it). */
class SharedVec4 extends THREE.Vector4 {
  clone() {
    return this;
  }
}

// ------------------------------------------------------------------------------------------------
// Fog uniforms (global patch)
// ------------------------------------------------------------------------------------------------

/**
 * mgFogP  (density at baseY [1/m], height falloff [1/m], baseY [m], max opacity)
 * mgFogR  (range fade start [m], range fade end [m] (0 = patch disabled → classic fog), sun exp, near start [m])
 * mgFogS  (sunDir.xyz, mie strength)
 * mgFogA  (anti-sun horizon rgb, 0)
 * mgFogB  (sun-side horizon rgb, 0)
 * mgFogM  (mie colour rgb, unused)
 */
export const FOG_UNIFORMS = {
  mgFogP: { value: new SharedVec4(0.0004, 0.003, 0, 1) },
  mgFogR: { value: new SharedVec4(3000, 4300, 8, 0) },
  mgFogS: { value: new SharedVec4(0, 1, 0, 0) },
  mgFogA: { value: new SharedVec4(0.6, 0.7, 0.85, 0) },
  mgFogB: { value: new SharedVec4(0.7, 0.75, 0.85, 0) },
  mgFogM: { value: new SharedVec4(0, 0, 0, 0) },
};

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogView;
#endif
`;

const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogView = mvPosition.xyz;
#endif
`;

/** GLSL: fog function shared by the global patch and the render module's own shaders. */
export const FOG_FUNC_GLSL = /* glsl */ `
uniform vec4 mgFogP;
uniform vec4 mgFogR;
uniform vec4 mgFogS;
uniform vec4 mgFogA;
uniform vec4 mgFogB;
uniform vec4 mgFogM;
// horizon colour seen in world direction d (matches mgSkyClear at the horizon)
vec3 mgFogColorDir(vec3 d) {
	vec2 hz = d.xz;
	vec2 sz = mgFogS.xz;
	float hl = length(hz);
	float sl = length(sz);
	float az = (hl > 1e-4 && sl > 1e-4) ? dot(hz / hl, sz / sl) : 0.0;
	float side = az * 0.5 + 0.5;
	vec3 col = mix(mgFogA.rgb, mgFogB.rgb, side * side);
	float c = dot(d, mgFogS.xyz);
	// Henyey-Greenstein style forward glow, two lobes (cheap form)
	float g1 = 0.76, g2 = 0.3;
	float hg1 = (1.0 - g1 * g1) / pow(max(1.0 + g1 * g1 - 2.0 * g1 * c, 1e-3), 1.5);
	float hg2 = (1.0 - g2 * g2) / pow(max(1.0 + g2 * g2 - 2.0 * g2 * c, 1e-3), 1.5);
	col += mgFogM.rgb * (hg1 * 0.012 + hg2 * 0.03) * mgFogS.w;
	return col;
}
// fog factor with an explicit range fade (start, end) — the sea uses its own range
float mgFogFactorRange(vec3 w, float camY, float r0, float r1) {
	float dist = length(w);
	float b = mgFogP.y;
	float h0 = camY - mgFogP.z;
	float hb = b * w.y;
	float heightTerm = exp(-b * max(h0, -200.0)) * (abs(hb) > 1e-4 ? (1.0 - exp(-hb)) / hb : 1.0);
	float od = mgFogP.x * max(dist - mgFogR.w, 0.0) * max(heightTerm, 0.0);
	float f = 1.0 - exp(-od);
	f = min(f, mgFogP.w);
	return max(f, smoothstep(r0, r1, dist));
}
// fog factor for a fragment at world offset w (camera → fragment), camera height camY
float mgFogFactor(vec3 w, float camY) {
	return mgFogFactorRange(w, camY, mgFogR.x, mgFogR.y);
}
`;

const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogView;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	${FOG_FUNC_GLSL}
#endif
`;

const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	if ( mgFogR.y > 0.0 ) {
		vec3 mgW = transpose( mat3( viewMatrix ) ) * vFogView;
		float mgF = mgFogFactor( mgW, cameraPosition.y );
		vec3 mgC = mgFogColorDir( mgW / max( length( mgW ), 1e-3 ) );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, mgC, mgF );
	} else {
		#ifdef FOG_EXP2
			float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		#else
			float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		#endif
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	}
#endif
`;

let patched = false;
/** Installs the global shader-chunk patches (idempotent; runs at import time). */
export function installChunkPatches() {
  if (patched) return;
  patched = true;
  const SC = THREE.ShaderChunk;
  SC.fog_pars_vertex = FOG_PARS_VERTEX;
  SC.fog_vertex = FOG_VERTEX;
  SC.fog_pars_fragment = FOG_PARS_FRAGMENT;
  SC.fog_fragment = FOG_FRAGMENT;
  // shadows fade out towards the edge of the (view-following) shadow frustum
  const ret = 'return mix( 1.0, shadow, shadowIntensity );';
  const src = SC.shadowmap_pars_fragment;
  const i = src.indexOf(ret);
  if (i >= 0) {
    SC.shadowmap_pars_fragment =
      src.slice(0, i) +
      'vec2 mgSE = abs( shadowCoord.xy * 2.0 - 1.0 );\n\t\tshadow = mix( shadow, 1.0, smoothstep( 0.82, 0.99, max( mgSE.x, mgSE.y ) ) );\n\t\t' +
      src.slice(i);
  }
  // share the fog parameters with every built-in material
  for (const key in THREE.ShaderLib) {
    const u = THREE.ShaderLib[key] && THREE.ShaderLib[key].uniforms;
    if (u && u.fogColor) Object.assign(u, FOG_UNIFORMS);
  }
  if (THREE.UniformsLib.fog) Object.assign(THREE.UniformsLib.fog, FOG_UNIFORMS);
}
installChunkPatches();

// ------------------------------------------------------------------------------------------------
// Sky uniforms + GLSL (dome, environment, water)
// ------------------------------------------------------------------------------------------------

/** Shared sky uniforms (by reference) — written by G.sky every frame. */
export const SKY_UNIFORMS = {
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
  uMoonR: { value: new THREE.Vector3(1, 0, 0) },
  uMoonU: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color(1, 1, 1) }, // sun disc radiance (HDR)
  uZenith: { value: new THREE.Color(0.1, 0.28, 0.75) },
  uHorSun: { value: new THREE.Color(0.75, 0.86, 1.0) },
  uHorAnti: { value: new THREE.Color(0.62, 0.75, 0.95) },
  uMieCol: { value: new THREE.Color(0.4, 0.4, 0.38) },
  uGround: { value: new THREE.Color(0.2, 0.19, 0.17) },
  // x: horizon exponent, y: sun visibility (0..1, clouds / below horizon), z: night 0..1, w: moon brightness
  uSkyP: { value: new THREE.Vector4(4, 1, 0, 0) },
  // x: low cloud cover, y: darkness, z: cirrus amount, w: lightning brightness
  uCloud: { value: new THREE.Vector4(0.3, 0, 0.4, 0) },
  uCloudOff: { value: new THREE.Vector4(0, 0, 0, 0) },
  uCloudLit: { value: new THREE.Color(1, 1, 1) },
  uCloudAmb: { value: new THREE.Color(0.5, 0.55, 0.65) },
  uCirrusLit: { value: new THREE.Color(1, 1, 1) },
  uFlashDir: { value: new THREE.Vector3(0, 0.5, 1) },
  uStarRot: { value: new THREE.Matrix3() },
  uSkyTime: { value: 0 },
  tNoise: { value: null },
};

/** GLSL helpers + the clear-sky / cloud model. Requires the SKY_UNIFORMS declared by the caller. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uMoonR;
uniform vec3 uMoonU;
uniform vec3 uSunCol;
uniform vec3 uZenith;
uniform vec3 uHorSun;
uniform vec3 uHorAnti;
uniform vec3 uMieCol;
uniform vec3 uGround;
uniform vec4 uSkyP;
uniform vec4 uCloud;
uniform vec4 uCloudOff;
uniform vec3 uCloudLit;
uniform vec3 uCloudAmb;
uniform vec3 uCirrusLit;
uniform vec3 uFlashDir;
uniform mat3 uStarRot;
uniform float uSkyTime;
uniform sampler2D tNoise;

float mgHash13(vec3 p3) {
	p3 = fract(p3 * 0.1031);
	p3 += dot(p3, p3.zyx + 31.32);
	return fract((p3.x + p3.y) * p3.z);
}
vec3 mgHash33(vec3 p3) {
	p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
	p3 += dot(p3, p3.yxz + 33.33);
	return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float mgHG(float c, float g) {
	return (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * c, 1e-3), 1.5);
}

// analytic clear sky (no clouds, no sun disc / moon / stars)
vec3 mgSkyClear(vec3 d) {
	float y = max(d.y, 0.0);
	vec2 hz = d.xz;
	vec2 sz = uSunDir.xz;
	float hl = length(hz);
	float sl = length(sz);
	float az = (hl > 1e-4 && sl > 1e-4) ? dot(hz / hl, sz / sl) : 0.0;
	float side = az * 0.5 + 0.5;
	vec3 hor = mix(uHorAnti, uHorSun, side * side);
	float g = pow(1.0 - y, uSkyP.x);
	vec3 col = mix(uZenith, hor, g);
	float c = dot(d, uSunDir);
	col += uMieCol * (mgHG(c, 0.76) * 0.012 + mgHG(c, 0.3) * 0.03) * (0.35 + 0.65 * g);
	return col;
}

// low (cumulus / stratus) cloud layer: x = alpha, y = lighting 0..1, z = distance fade
vec3 mgCloudLow(vec3 d, float quality) {
	float dy = d.y + 0.035;
	if (dy <= 0.0 || uCloud.x < 0.005) return vec3(0.0);
	vec2 p = d.xz / dy * 1.15;                 // km on a curved 1.15 km deck
	vec2 q = p * 0.075 + uCloudOff.xy;
	vec4 n1 = texture(tNoise, q);
	vec4 n2 = texture(tNoise, q * 3.1 + n1.ra * 0.11 + uCloudOff.xy * 0.4);
	float dens = n1.r * 0.58 + n1.g * 0.12 + n2.g * 0.2 + n2.b * 0.1;
	float cover = uCloud.x;
	float t = mix(0.74, 0.2, cover);
	float a = smoothstep(t, t + 0.16 + cover * 0.12, dens);
	float lit = 0.6;
	if (quality > 0.5) {
		vec2 sd = normalize(uSunDir.xz + vec2(1e-4)) * 0.05;
		vec4 m1 = texture(tNoise, q + sd);
		vec4 m2 = texture(tNoise, (q + sd) * 3.1 + m1.ra * 0.11 + uCloudOff.xy * 0.4);
		float dens2 = m1.r * 0.58 + m1.g * 0.12 + m2.g * 0.2 + m2.b * 0.1;
		lit = clamp(0.55 + (dens - dens2) * 4.5, 0.0, 1.0);
	}
	// thick cloud centres are darker underneath
	lit *= 1.0 - smoothstep(t + 0.05, t + 0.45, dens) * 0.55;
	float fade = smoothstep(0.0, 0.18, dy) ;
	return vec3(a * fade, lit, 1.0 - smoothstep(0.02, 0.35, dy));
}

// high cirrus layer: x = alpha, y = lighting
vec2 mgCloudHigh(vec3 d) {
	float dy = d.y + 0.02;
	if (dy <= 0.0 || uCloud.z < 0.005) return vec2(0.0);
	vec2 p = d.xz / dy * 6.0;
	vec2 q = vec2(p.x * 0.012 + p.y * 0.006, p.y * 0.035 - p.x * 0.01) + uCloudOff.zw;
	vec4 n1 = texture(tNoise, q);
	vec4 n2 = texture(tNoise, q * vec2(4.3, 1.7) + n1.rg * 0.2);
	float dens = n1.a * 0.6 + n2.b * 0.4;
	float a = smoothstep(0.55, 0.85, dens) * uCloud.z * smoothstep(0.0, 0.25, dy);
	return vec2(a, n2.r);
}

// composite clouds over a sky colour (shared by dome, env map and water reflections)
vec3 mgApplyClouds(vec3 sky, vec3 d, float quality, out float cloudAlpha) {
	cloudAlpha = 0.0;
	float c = dot(d, uSunDir);
	float phase = mgHG(c, 0.6) * 0.12 + 0.6;
	vec2 hi = mgCloudHigh(d);
	if (hi.x > 0.0) {
		vec3 cc = uCirrusLit * (0.55 + 0.45 * hi.y) * phase + uCloudAmb * 0.35;
		sky = mix(sky, cc, hi.x);
		cloudAlpha = hi.x * 0.5;
	}
	vec3 lo = mgCloudLow(d, quality);
	if (lo.x > 0.0) {
		vec3 cc = mix(uCloudAmb, uCloudLit * phase, lo.y);
		// silver lining on thin edges facing the sun
		cc += uCloudLit * mgHG(c, 0.85) * 0.05 * (1.0 - lo.x) * uSkyP.y;
		// lightning lights the clouds from inside
		cc += vec3(0.75, 0.8, 1.0) * uCloud.w * (0.1 + 0.9 * pow(max(dot(d, uFlashDir), 0.0), 5.0)) * (0.6 + 0.8 * lo.x);
		// aerial perspective towards the horizon
		vec3 haze = mix(uHorAnti, uHorSun, 0.5);
		cc = mix(cc, haze, lo.z * 0.75);
		sky = mix(sky, cc, lo.x);
		cloudAlpha = max(cloudAlpha, lo.x);
	}
	return sky;
}
`;

// ------------------------------------------------------------------------------------------------
// CPU sky model
// ------------------------------------------------------------------------------------------------

function hg(c, g) {
  const den = Math.max(1 + g * g - 2 * g * c, 1e-3);
  return (1 - g * g) / (den * Math.sqrt(den));
}

/**
 * skyColorAt(dir, out) → out (THREE.Color, linear HDR). Mirrors GLSL `mgSkyClear(dir)` with the
 * current SKY_UNIFORMS (no clouds / sun disc). Allocation-free.
 * @param {{x:number,y:number,z:number}} d unit direction
 * @param {THREE.Color} out
 */
export function skyColorAt(d, out) {
  const U = SKY_UNIFORMS;
  const s = U.uSunDir.value;
  const y = Math.max(d.y, 0);
  const hl = Math.hypot(d.x, d.z);
  const sl = Math.hypot(s.x, s.z);
  const az = hl > 1e-4 && sl > 1e-4 ? (d.x * s.x + d.z * s.z) / (hl * sl) : 0;
  const side = az * 0.5 + 0.5;
  const w = side * side;
  const A = U.uHorAnti.value;
  const B = U.uHorSun.value;
  const Z = U.uZenith.value;
  const g = Math.pow(1 - y, U.uSkyP.value.x);
  const c = d.x * s.x + d.y * s.y + d.z * s.z;
  const mie = (hg(c, 0.76) * 0.012 + hg(c, 0.3) * 0.03) * (0.35 + 0.65 * g);
  const M = U.uMieCol.value;
  out.r = Z.r + (A.r + (B.r - A.r) * w - Z.r) * g + M.r * mie;
  out.g = Z.g + (A.g + (B.g - A.g) * w - Z.g) * g + M.g * mie;
  out.b = Z.b + (A.b + (B.b - A.b) * w - Z.b) * g + M.b * mie;
  return out;
}

// ------------------------------------------------------------------------------------------------
// Noise texture (tileable RGBA8, 128²): r fbm (period 4), g inverted worley (8), b fbm (16), a fbm (8)
// ------------------------------------------------------------------------------------------------

const NOISE_N = 128;
let noiseTex = null;

/** noiseTexture() → shared tileable RGBA noise DataTexture (filled through G.jobs). */
export function noiseTexture() {
  if (noiseTex) return noiseTex;
  const N = NOISE_N;
  const data = new Uint8Array(N * N * 4).fill(128);
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'sky:noise';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.name = 'mg_sky_noise';
  tex.needsUpdate = true;
  noiseTex = tex;
  const raw = new Float32Array(N * N * 4);
  const job = function* () {
    let t0 = performance.now();
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N;
        const v = y / N;
        const i = (y * N + x) * 4;
        raw[i] = fbm2p(u * 4, v * 4, 4, 5, 0.52, 11);
        raw[i + 1] = 1 - worley2p(u * 8, v * 8, 8, 23);
        raw[i + 2] = fbm2p(u * 16, v * 16, 16, 3, 0.5, 37);
        raw[i + 3] = fbm2p(u * 8, v * 8, 8, 4, 0.55, 53);
      }
      if (performance.now() - t0 > 0.5) {
        yield;
        t0 = performance.now();
      }
    }
    // normalise every channel to the full 0..255 range
    for (let c = 0; c < 4; c++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = c; i < raw.length; i += 4) {
        const v = raw[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const k = hi > lo ? 255 / (hi - lo) : 0;
      for (let i = c; i < raw.length; i += 4) data[i] = Math.round((raw[i] - lo) * k);
    }
    tex.needsUpdate = true;
  };
  if (G.jobs && G.jobs.add) G.jobs.add(job, { priority: 50, key: 'mg_sky_noise' });
  else for (const _ of job()) void _;
  return tex;
}
