// MUGEN CITY — fire visuals helper (owned by `combat`, used by fire.js).
//
// One instanced, camera-facing flame mesh for every burning ground cell (1 draw call whatever the
// size of the fire): procedural flames from scrolling noise octaves, HDR emissive (blooms), wind
// lean, plus a flat ember-bed glow per cell that reads from above and fakes light on the ground
// at night. Smoke / embers / lights / sound are done by fire.js through G.particles / G.fx.
//
//   createFlameField(maxInstances) → { mesh, begin(), flame(x, y, z, w, h, seed, heat),
//                                     glow(x, y, z, size, seed, heat), end(time), count, dispose() }

import * as THREE from 'three';
import { G } from '../core/game.js';
import { CONFIG } from '../core/config.js';

const VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iData; // w, h (< 0: ground glow of size w), seed, heat
uniform vec3 uWind;   // xz = wind velocity (m/s)
uniform float uTime;
varying vec2 vUv;
varying vec2 vSize;   // flame width, height (m)
varying vec4 vData;   // seed, heat, kind, distance fade
void main() {
  vUv = uv;
  vSize = iData.xy;
  float kind = iData.y < 0.0 ? 1.0 : 0.0;
  vec3 wp = iPos;
  vec3 toCam = cameraPosition - iPos;
  float dist = length(toCam);
  if (kind > 0.5) {
    // flat quad on the ground
    wp.x += position.x * iData.x;
    wp.z += (uv.y - 0.5) * iData.x;
    wp.y += 0.06;
  } else {
    vec3 vd = toCam / max(dist, 1e-3);
    // cylindrical billboard that tilts towards the camera when seen from above
    vec3 right = normalize(vec3(vd.z, 0.0, -vd.x) + vec3(1e-4, 0.0, 0.0));
    float tilt = smoothstep(0.45, 0.95, abs(vd.y));
    vec3 camUp = normalize(cross(vd, right));
    camUp *= camUp.y < 0.0 ? -1.0 : 1.0;
    vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, tilt * 0.8));
    float y = uv.y;
    float sway = sin(uTime * 3.1 + iData.z * 40.0 + y * 2.0) * 0.06 * y;
    wp += right * (position.x * iData.x + sway * iData.x) + up * ((y - 0.07) * iData.y);
    // wind lean (bends the tip downwind)
    float lean = min(0.9, length(uWind.xz) * 0.055) * y * y * iData.y;
    wp.xz += normalize(uWind.xz + vec2(1e-4)) * lean;
  }
  vData = vec4(iData.z, iData.w, kind, 1.0 - smoothstep(380.0, 520.0, dist));
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
uniform float uTime;
uniform float uEmiK;
uniform float uGlow;
varying vec2 vUv;
varying vec2 vSize;
varying vec4 vData;
void main() {
  float seed = vData.x;
  float heat = vData.y * vData.w;
  if (vData.z > 0.5) {
    // ember bed: glowing coals / lit ground under the flames
    vec2 c = vUv - 0.5;
    float d = length(c) * 2.0;
    float n = texture2D(uNoise, vUv * 2.6 + vec2(seed * 3.1, seed + uTime * 0.05)).r;
    float n2 = texture2D(uNoise, vUv * 6.0 - vec2(seed, uTime * 0.09)).g;
    float fl = 0.8 + 0.2 * sin(uTime * 9.0 + seed * 31.0) * n2;
    // wide soft light spill + glowing embers under the flames
    float spill = pow(max(0.0, 1.0 - d), 1.6) * fl;
    float hot = smoothstep(0.5, 0.9, n * n2 * 2.3) * smoothstep(0.5, 0.1, d);
    vec3 col = vec3(1.0, 0.36, 0.07) * spill * uGlow + vec3(1.0, 0.55, 0.15) * hot * 1.2;
    gl_FragColor = vec4(col * heat * uEmiK, 0.0);
    return;
  }
  // flames: a height field of tongues (streaky noise scrolling upwards), measured in metres so a
  // wide grass flame gets several tongues and a tall tree flame long ones
  float y = vUv.y;
  vec2 p = vec2((vUv.x - 0.5) * vSize.x, y * vSize.y);
  float t = uTime * 1.15 + seed * 17.0;
  float w1 = texture2D(uNoise, vec2(p.x * 0.21 + seed * 5.3, p.y * 0.13 - t * 0.33)).r;
  float w2 = texture2D(uNoise, vec2(p.x * 0.5 - seed * 2.7, p.y * 0.3 - t * 0.6)).g;
  float px = p.x + ((w1 - 0.5) * 1.7 + (w2 - 0.5) * 0.75) * (0.2 + p.y * 0.55);
  float n1 = texture2D(uNoise, vec2(px * 0.42 + seed * 2.1, p.y * 0.1 - t * 0.5)).r;
  float n2 = texture2D(uNoise, vec2(px * 1.05 - seed, p.y * 0.3 - t * 1.1)).g;
  float n3 = texture2D(uNoise, vec2(px * 2.3 + seed * 7.0, p.y * 0.75 - t * 2.0)).r;
  float n = clamp((n1 * 0.5 + n2 * 0.33 + n3 * 0.17 - 0.5) * 1.9 + 0.5, 0.0, 1.0);
  // envelope: rounded foot, narrowing with height, never touching the quad's own edges
  float ex = (abs(vUv.x - 0.5) * 2.0 + (w2 - 0.5) * 0.3 * y) * (1.0 + 0.25 * y);
  float side = 1.0 - smoothstep(0.5, 1.0, ex);
  float dens = (0.22 + 1.3 * n) * (0.35 + 0.65 * side) - y * 1.05 - 0.16;
  dens *= side * smoothstep(0.0, 0.07, y) * (1.0 - smoothstep(0.86, 1.0, y));
  float a = smoothstep(0.0, 0.13, dens);
  // heat: hottest low in the body, cooling towards the edges and tips
  float tt = clamp(dens * (1.05 + 0.7 * n3) * (1.0 - 0.4 * y), 0.0, 1.0);
  // ramp: deep red edge → orange body → amber core (kept saturated: tone mapping + bloom pale it)
  vec3 col = mix(vec3(0.55, 0.04, 0.005), vec3(1.0, 0.22, 0.014), smoothstep(0.0, 0.25, tt));
  col = mix(col, vec3(1.0, 0.4, 0.035), smoothstep(0.22, 0.6, tt));
  col = mix(col, vec3(1.0, 0.54, 0.09), smoothstep(0.66, 1.0, tt));
  float hdr = 0.9 + 0.4 * tt;
  float al = a * clamp(heat, 0.0, 1.0);
  gl_FragColor = vec4(col * hdr * al * uEmiK, al * mix(0.6, 0.92, tt));
}
`;

/** tileable 2-channel value noise (two independent octave stacks), 64² */
function makeNoise() {
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  const lat = [];
  let s = 1234567;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let c = 0; c < 2; c++) {
    const oct = [];
    for (const g of [4, 8, 16]) {
      const a = new Float32Array(g * g);
      for (let i = 0; i < a.length; i++) a[i] = rnd();
      oct.push({ g, a });
    }
    lat.push(oct);
  }
  const sm = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      for (let c = 0; c < 2; c++) {
        let v = 0;
        let amp = 0.55;
        for (const o of lat[c]) {
          const fx = (x / N) * o.g;
          const fy = (y / N) * o.g;
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const tx = sm(fx - x0);
          const ty = sm(fy - y0);
          const x1 = (x0 + 1) % o.g;
          const y1 = (y0 + 1) % o.g;
          const a = o.a[y0 * o.g + x0] * (1 - tx) + o.a[y0 * o.g + x1] * tx;
          const b = o.a[y1 * o.g + x0] * (1 - tx) + o.a[y1 * o.g + x1] * tx;
          v += (a * (1 - ty) + b * ty) * amp;
          amp *= 0.5;
        }
        data[(y * N + x) * 4 + c] = Math.max(0, Math.min(255, Math.round((v / 0.9625) * 255)));
      }
      data[(y * N + x) * 4 + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createFlameField(maxInstances) {
  const cap = Math.max(16, maxInstances | 0);
  const geo = new THREE.InstancedBufferGeometry();
  // quad strip, 4 vertical segments (pivot at the bottom centre)
  const SEG = 4;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= SEG; i++) {
    const y = i / SEG;
    pos.push(-0.5, 0, 0, 0.5, 0, 0);
    uv.push(0, y, 1, y);
    if (i < SEG) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  const aData = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
  aPos.setUsage(THREE.DynamicDrawUsage);
  aData.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', aPos);
  geo.setAttribute('iData', aData);
  geo.instanceCount = 0;
  const noise = makeNoise();
  const uniforms = {
    uNoise: { value: noise },
    uTime: { value: 0 },
    uEmiK: { value: 1 },
    uGlow: { value: 0.3 },
    uWind: { value: new THREE.Vector3(0.6, 0, 0.3) },
  };
  const material = new THREE.ShaderMaterial({
    name: 'fire.flames',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'fire.flames';
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;
  mesh.visible = false;
  mesh.layers.set(CONFIG.LAYER_FX === undefined ? 1 : CONFIG.LAYER_FX);
  let n = 0;
  const P = aPos.array;
  const D = aData.array;
  return {
    mesh,
    cap,
    count: 0,
    begin() {
      n = 0;
    },
    /** upright flame of width w / height h with its base at (x, y, z) */
    flame(x, y, z, w, h, seed, heat) {
      if (n >= cap) return;
      const o = n * 3;
      const q = n * 4;
      P[o] = x;
      P[o + 1] = y;
      P[o + 2] = z;
      D[q] = w;
      D[q + 1] = h;
      D[q + 2] = seed;
      D[q + 3] = heat;
      n++;
    },
    /** flat ember-bed glow of diameter size */
    glow(x, y, z, size, seed, heat) {
      if (n >= cap) return;
      const o = n * 3;
      const q = n * 4;
      P[o] = x;
      P[o + 1] = y;
      P[o + 2] = z;
      D[q] = size;
      D[q + 1] = -1;
      D[q + 2] = seed;
      D[q + 3] = heat;
      n++;
    },
    end(time) {
      this.count = n;
      geo.instanceCount = n;
      mesh.visible = n > 0;
      if (!n) return;
      aPos.clearUpdateRanges();
      aPos.addUpdateRange(0, n * 3);
      aPos.needsUpdate = true;
      aData.clearUpdateRanges();
      aData.addUpdateRange(0, n * 4);
      aData.needsUpdate = true;
      uniforms.uTime.value = time % 4096;
      const w = G.weather;
      if (w && w.windDir) {
        const wy = w.windDir.y !== undefined ? w.windDir.y : w.windDir.z;
        const sp = w.windSpeed > 0 ? w.windSpeed : 0;
        uniforms.uWind.value.set(w.windDir.x * sp, 0, wy * sp);
      }
      // night grading raises exposure: keep the flames orange instead of blowing out to white
      const gr = G.renderer && G.renderer.grade;
      const ex = gr && gr.exposure > 0 ? gr.exposure : 1;
      uniforms.uEmiK.value = ex > 1 ? Math.pow(ex, -0.6) : 1;
      // the light spill on the ground only shows when the scene is dark
      const night = G.sky && G.sky.night !== undefined ? G.sky.night : G.materials && G.materials.uniforms && G.materials.uniforms.uNight ? G.materials.uniforms.uNight.value : 0;
      uniforms.uGlow.value = 0.07 + 0.45 * Math.max(0, Math.min(1, +night || 0));
    },
    dispose() {
      if (mesh.parent) mesh.parent.remove(mesh);
      geo.dispose();
      material.dispose();
      noise.dispose();
    },
  };
}

/** soft-edged charcoal blob with ash flecks (RGBA, 64²) */
function makeCharTexture() {
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  let s = 987654321;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const G8 = 8;
  const lat = new Float32Array(G8 * G8);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const sm = (t) => t * t * (3 - 2 * t);
  const noise = (u, v) => {
    const fx = u * G8;
    const fy = v * G8;
    const x0 = Math.floor(fx) % G8;
    const y0 = Math.floor(fy) % G8;
    const x1 = (x0 + 1) % G8;
    const y1 = (y0 + 1) % G8;
    const tx = sm(fx - Math.floor(fx));
    const ty = sm(fy - Math.floor(fy));
    return (lat[y0 * G8 + x0] * (1 - tx) + lat[y0 * G8 + x1] * tx) * (1 - ty) + (lat[y1 * G8 + x0] * (1 - tx) + lat[y1 * G8 + x1] * tx) * ty;
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N;
      const v = (y + 0.5) / N;
      const r = Math.hypot(u - 0.5, v - 0.5) * 2;
      const n = noise(u, v) * 0.65 + noise(u * 2 + 0.3, v * 2 + 0.7) * 0.35;
      const edge = r + (n - 0.5) * 0.7;
      let a = 1 - Math.min(1, Math.max(0, (edge - 0.42) / 0.5));
      a = a * a * (3 - 2 * a);
      const fleck = rnd();
      const ash = fleck > 0.93 ? 34 + fleck * 40 : n * 14;
      const o = (y * N + x) * 4;
      data[o] = 14 + ash;
      data[o + 1] = 12 + ash * 0.96;
      data[o + 2] = 10 + ash * 0.9;
      data[o + 3] = Math.round(a * 218);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _nrm = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Burnt ground: one instanced mesh of terrain-aligned charcoal patches in a ring (the oldest is
 * overwritten), independent of the shared decal budget so a whole wildfire leaves its mark.
 *   createCharField(cap) → { mesh, add(x, y, z, size, rot, nx, ny, nz), count, clear(), dispose() }
 */
export function createCharField(maxInstances) {
  const cap = Math.max(32, maxInstances | 0);
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const tex = makeCharTexture();
  const material = new THREE.MeshBasicMaterial({
    name: 'fire.char',
    map: tex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    fog: true,
    toneMapped: true,
  });
  const mesh = new THREE.InstancedMesh(geo, material, cap);
  mesh.name = 'fire.char';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.count = 0;
  mesh.visible = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  let next = 0;
  let used = 0;
  return {
    mesh,
    cap,
    count: 0,
    add(x, y, z, size, rot, nx, ny, nz) {
      _nrm.set(nx || 0, ny === undefined ? 1 : ny, nz || 0).normalize();
      _q.setFromUnitVectors(_up, _nrm);
      _q2.setFromAxisAngle(_up, rot || 0);
      _q.multiply(_q2);
      _m4.compose(_p.set(x, y, z), _q, _s.set(size, 1, size));
      mesh.setMatrixAt(next, _m4);
      next = (next + 1) % cap;
      if (used < cap) used++;
      mesh.count = used;
      mesh.visible = true;
      mesh.instanceMatrix.needsUpdate = true;
      this.count = used;
    },
    clear() {
      next = 0;
      used = 0;
      mesh.count = 0;
      mesh.visible = false;
      this.count = 0;
    },
    dispose() {
      if (mesh.parent) mesh.parent.remove(mesh);
      geo.dispose();
      material.dispose();
      tex.dispose();
    },
  };
}

export default createFlameField;
