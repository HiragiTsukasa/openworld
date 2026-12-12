// MUGEN CITY — sky, sun / moon lighting, fog and environment (G.sky).
//
//   G.sky.sunDir / moonDir      THREE.Vector3, unit vectors towards the sun / moon (also below the horizon)
//   G.sky.lightDir              direction towards the active directional light (sun by day, moon by night)
//   G.sky.sunLight              THREE.DirectionalLight — the only shadow caster; frustum follows the view
//   G.sky.hemiLight             THREE.HemisphereLight (sky / ground ambient)
//   G.sky.sunColor              THREE.Color, colour of the directional light (linear, normalised)
//   G.sky.ambientColor          THREE.Color, hemisphere sky colour × intensity (for unlit sprites)
//   G.sky.horizonColor / zenithColor / fogColor   THREE.Color (linear HDR); fogColor = horizonColor
//   G.sky.nightFactor (= night) 0 day .. 1 night, smooth through dusk / dawn
//   G.sky.isNight               sun below the horizon
//   G.sky.ambient               0..1 overall ambient brightness scalar
//   G.sky.skyColorAt(dir, out)  analytic clear-sky colour in a direction (matches the dome / fog)
//   G.sky.envMap                current PMREM environment texture (also scene.environment)
//   G.sky.fogReach              current far range of the distance fog (m); grows with camera altitude
//   G.sky.setHour(h)            passthrough to G.time.setHour + immediate refresh
//
// Everything is driven by G.time.hour / day and G.weather (cloudCover, cloudDark, fogDensity,
// rainIntensity, lightning, windDir / windSpeed). Fog is a global shader patch (atmosphere.js):
// height falloff + aerial perspective coloured like the horizon in the view direction.

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { G, registerSystem } from '../core/game.js';
import { SKY_UNIFORMS, SKY_GLSL, FOG_UNIFORMS, skyColorAt, noiseTexture } from './atmosphere.js';

const DOME_RADIUS = 7600;
/**
 * Night lighting levels (streets must stay readable: asphalt ≈ 35-55 / 255 at 22:00 between the
 * lamp pools). key: moon / sky-glow directional intensity (keyBase share without a moon; kept
 * below 0.6, the moon is a soft key, most of the night fill is the blue sky ambient), amb:
 * hemisphere sky ambient, bounce: warm city bounce (hemisphere ground), env: extra environment
 * intensity, shadowFill: share of the key that still reaches shadowed ground at night, exposure:
 * extra exposure at full night, toe: pre-tone-map shadow gain (renderer
 * grade.toe), flash: lightning hemisphere boost at night.
 */
const NIGHT = { key: 0.55, keyBase: 0.55, keyOvercast: 0.45, shadowFill: 0.75, amb: 1.05, bounce: 0.05, env: 0.5, exposure: 0.85, toe: 1.4, toeK: 0.06, flash: 0.2 };

/** night factor range over which the moon / sky-glow shadows fade out; above it no shadow pass */
const NIGHT_SHADOW_FADE = [0.7, 0.92];
/** the sun direction moves in steps of this many game hours (keeps shadow texels stable) */
const HOUR_STEP = 1 / 90;
const DEG = Math.PI / 180;
const ENV_INTERVAL = 20; // s between regular environment refreshes
const ENV_MIN_INTERVAL = 2.5; // s minimum between refreshes on big changes

const _a = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _center = new THREE.Vector3();
const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
const _c3 = new THREE.Color();
const _m4 = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
function smooth(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
const sstep01 = (x) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const lum = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

// Sky keyframes by sun elevation (degrees): zenith, sun-side horizon, anti-sun horizon, Mie glow.
// Linear HDR colours, tuned by eye against the tone mapper.
const KEYS = [
  [-90, [0.0016, 0.0032, 0.0105], [0.007, 0.011, 0.026], [0.006, 0.01, 0.024], [0, 0, 0]],
  [-18, [0.0016, 0.0032, 0.0105], [0.007, 0.011, 0.026], [0.006, 0.01, 0.024], [0, 0, 0]],
  [-12, [0.004, 0.008, 0.024], [0.03, 0.03, 0.06], [0.014, 0.02, 0.046], [0.01, 0.006, 0.006]],
  [-6, [0.016, 0.03, 0.085], [0.24, 0.12, 0.09], [0.05, 0.055, 0.12], [0.06, 0.028, 0.016]],
  [-2.5, [0.04, 0.07, 0.19], [0.8, 0.34, 0.15], [0.14, 0.13, 0.25], [0.28, 0.1, 0.035]],
  [1.5, [0.06, 0.11, 0.3], [1.2, 0.5, 0.2], [0.24, 0.24, 0.4], [0.75, 0.3, 0.08]],
  [6, [0.075, 0.17, 0.44], [1.05, 0.66, 0.34], [0.36, 0.42, 0.6], [0.7, 0.4, 0.16]],
  [12, [0.095, 0.24, 0.62], [0.9, 0.84, 0.74], [0.5, 0.6, 0.8], [0.52, 0.42, 0.28]],
  [25, [0.075, 0.22, 0.66], [0.7, 0.8, 0.96], [0.55, 0.68, 0.9], [0.44, 0.41, 0.35]],
  [55, [0.06, 0.2, 0.64], [0.64, 0.77, 0.96], [0.54, 0.68, 0.93], [0.4, 0.39, 0.36]],
  [90, [0.06, 0.2, 0.64], [0.64, 0.77, 0.96], [0.54, 0.68, 0.93], [0.4, 0.39, 0.36]],
];

function sampleKeys(elev, idx, out) {
  let i = 0;
  while (i < KEYS.length - 2 && elev > KEYS[i + 1][0]) i++;
  const k0 = KEYS[i];
  const k1 = KEYS[i + 1];
  let t = clamp01((elev - k0[0]) / (k1[0] - k0[0]));
  t = t * t * (3 - 2 * t);
  const a = k0[idx];
  const b = k1[idx];
  out.setRGB(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
  return out;
}

// Rayleigh + aerosol optical depth per air mass (r, g, b)
const TAU_R = [0.042, 0.095, 0.232];
const TAU_M = [0.05, 0.058, 0.07];
/** sunlight transmittance at elevation (degrees), normalised to 1 at noon-ish; haze 0..1 */
function transmittance(elevDeg, haze, out) {
  const h = Math.max(elevDeg, -4);
  const m = 1 / (Math.sin(Math.max(h, -4) * DEG) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
  const am = Math.min(Math.max(m, 1), 40);
  const hk = 1 + haze * 2.5;
  out.setRGB(
    Math.exp(-(TAU_R[0] + TAU_M[0] * hk) * (am - 1.1)),
    Math.exp(-(TAU_R[1] + TAU_M[1] * hk) * (am - 1.1)),
    Math.exp(-(TAU_R[2] + TAU_M[2] * hk) * (am - 1.1))
  );
  return out;
}

/** sun / moon path: rises in the east (+X) at 05:30, culminates in the south (+Z), sets in the west at 18:30 */
const RISE = 5.5;
const SET = 18.5;
function pathDir(hour, decl, out) {
  let h = hour % 24;
  if (h < 0) h += 24;
  let th;
  if (h >= RISE && h <= SET) th = ((h - RISE) / (SET - RISE)) * Math.PI;
  else th = Math.PI + ((((h - SET) % 24) + 24) % 24 / (24 - (SET - RISE))) * Math.PI;
  return out.set(Math.cos(th), Math.sin(th) * 0.86, Math.sin(th) * 0.5 + decl).normalize();
}

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w * 0.99999;
}`;

const DOME_FRAG = /* glsl */ `
${SKY_GLSL}
uniform vec4 uDomeP;   // x: sun disc radius (rad), y: star amount, z: cloud quality, w: exposure comp
uniform vec4 uMoonP;   // x: angular radius, y: brightness, z: halo, w: earthshine
uniform float uDomeFog; // dense fog: the dome dissolves into the fog colour
uniform vec4 uDomeFogC; // rgb: explicit fog colour (underwater), w: its weight (0 = horizon colour)
varying vec3 vDir;

vec3 stars(vec3 d) {
  vec3 sd = uStarRot * d;
  vec3 col = vec3(0.0);
  // milky way: a faint dusty band around a great circle
  float w = dot(sd, normalize(vec3(0.35, 0.25, 0.9)));
  float band = exp(-w * w * 26.0);
  vec2 mq = vec2(atan(sd.z, sd.x) * 0.9, w * 2.2);
  float dust = texture(tNoise, mq * 0.7).r * 0.7 + texture(tNoise, mq * 2.3).b * 0.3;
  float lanes = smoothstep(0.35, 0.75, texture(tNoise, mq * 1.3 + 0.3).a);
  col += vec3(0.010, 0.011, 0.016) * band * (0.4 + dust) * (1.0 - 0.6 * lanes);
  // two star layers: dense faint + sparse bright
  for (int l = 0; l < 2; l++) {
    float sc = l == 0 ? 150.0 : 62.0;
    vec3 p = sd * sc;
    vec3 cell = floor(p);
    vec3 f = p - cell - 0.5;
    float h = mgHash13(cell + float(l) * 17.0);
    float thr = (l == 0 ? 0.80 : 0.86) - band * 0.12;
    if (h > thr) {
      vec3 o = (mgHash33(cell) - 0.5) * 0.5;
      float r = length(f - o);
      float rad = l == 0 ? 0.24 : 0.17;
      float s = smoothstep(rad, 0.0, r);
      float b = pow((h - thr) / (1.0 - thr), l == 0 ? 2.0 : 3.0);
      float tw = 0.72 + 0.28 * sin(uSkyTime * (2.0 + h * 7.0) + h * 91.0);
      vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.68), mgHash13(cell + 3.7));
      col += tint * s * b * tw * (l == 0 ? 1.1 : 6.0);
    }
  }
  return col;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 col = mgSkyClear(d);
#ifdef ENV
  // lower hemisphere: ground / sea bounce
  col = mix(col, uGround, smoothstep(0.0, -0.15, d.y));
#else
  float above = smoothstep(-0.012, 0.004, d.y);
  // stars + milky way
  if (uDomeP.y > 0.001 && d.y > -0.02) {
    float ext = smoothstep(0.0, 0.22, d.y);
    col += stars(d) * uDomeP.y * ext;
  }
  // moon: lit disc with phase, maria and a soft halo
  float md = dot(d, uMoonDir);
  if (uMoonP.y > 0.0 && md > 0.9) {
    vec2 q = vec2(dot(d, uMoonR), dot(d, uMoonU)) / uMoonP.x;
    float rr = dot(q, q);
    if (rr < 1.15) {
      float edge = smoothstep(1.0, 0.86, rr);
      vec3 n = vec3(q, sqrt(max(1.0 - rr, 0.0)));
      vec3 sl = normalize(vec3(dot(uSunDir, uMoonR), dot(uSunDir, uMoonU), -dot(uSunDir, uMoonDir)));
      float lit = smoothstep(-0.05, 0.12, dot(n, sl));
      float maria = 0.45 + 0.55 * smoothstep(0.36, 0.64, texture(tNoise, q * 0.3 + 0.31).r);
      maria *= 0.85 + 0.15 * texture(tNoise, q * 0.9 + 0.7).b;
      vec3 mc = vec3(1.0, 0.97, 0.92) * maria * (lit + uMoonP.w) * uMoonP.y;
      col = mix(col, col * 0.35 + mc, edge * above);
    }
    col += vec3(0.55, 0.62, 0.8) * pow(max(md, 0.0), 900.0) * uMoonP.z * above;
  }
  // sun disc with limb darkening
  float sd = dot(d, uSunDir);
  float sr = uDomeP.x;
  float cs = cos(sr);
  if (sd > cs - 0.0005 && uSkyP.y > 0.0) {
    float ang = acos(clamp(sd, -1.0, 1.0));
    float disc = smoothstep(sr * 1.12, sr * 0.88, ang);
    float limb = 1.0 - 0.45 * (1.0 - sqrt(max(1.0 - (ang / sr) * (ang / sr), 0.0)));
    col += uSunCol * disc * limb * uSkyP.y * above;
  }
#endif
  float ca;
  col = mgApplyClouds(col, d, uDomeP.z, ca);
  if (uDomeFog > 0.0) {
    vec3 hz = mix(mix(uHorAnti, uHorSun, 0.5), uDomeFogC.rgb, uDomeFogC.w);
    col = mix(col, hz, uDomeFog * (1.0 - 0.35 * smoothstep(0.2, 1.0, d.y) * (1.0 - uDomeFogC.w)));
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

export const sky = registerSystem({
  name: 'sky',
  order: 30,
  runWhenPaused: true,

  sunDir: new THREE.Vector3(0.5, 0.8, 0.3).normalize(),
  moonDir: new THREE.Vector3(-0.5, -0.8, -0.3).normalize(),
  lightDir: new THREE.Vector3(0.5, 0.8, 0.3).normalize(),
  /** @type {THREE.DirectionalLight} */
  sunLight: null,
  /** @type {THREE.HemisphereLight} */
  hemiLight: null,
  /** night lighting levels (tuning; see NIGHT above) */
  nightLevels: NIGHT,
  /** @type {THREE.Mesh} sky dome (follows the camera) */
  dome: null,
  isNight: false,
  /** false while the night fade has switched the sun / moon shadow pass off (or shadows are off) */
  shadowPass: true,
  night: 0,
  ambient: 1,
  /** sun elevation in degrees (negative below the horizon) */
  sunElevation: 30,
  /** moon illuminated fraction 0..1 */
  moonPhase: 1,
  sunColor: new THREE.Color(1, 1, 1),
  ambientColor: new THREE.Color(1, 1, 1),
  horizonColor: new THREE.Color(0.6, 0.75, 0.95),
  zenithColor: new THREE.Color(0.1, 0.3, 0.8),
  /** fog distances (approximate visibility range, meters) */
  fogNear: 400,
  fogFar: 4000,
  /** current environment map (PMREM texture) */
  envMap: null,
  /** number of environment refreshes so far (diagnostics / tests) */
  envUpdates: 0,
  /** G.time.now of the last environment refresh */
  envUpdatedAt: -1e9,
  /** shared shader uniforms (read-only diagnostics; atmosphere.js owns them) */
  skyUniforms: SKY_UNIFORMS,
  fogUniforms: FOG_UNIFORMS,

  get nightFactor() {
    return this.night;
  },
  get fogColor() {
    return this.horizonColor;
  },

  init() {
    const scene = G.scene;
    this.group = new THREE.Group();
    this.group.name = 'sky';
    scene.add(this.group);
    SKY_UNIFORMS.tNoise.value = noiseTexture();

    this._domeU = {
      uDomeP: { value: new THREE.Vector4(0.0095, 0, 2, 1) },
      uMoonP: { value: new THREE.Vector4(0.026, 0, 0, 0.02) },
      uDomeFog: { value: 0 },
      uDomeFogC: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, SKY_UNIFORMS, this._domeU),
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
    });
    mat.name = 'sky_dome';
    const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 48, 24), mat);
    dome.name = 'sky_dome';
    dome.frustumCulled = false;
    // drawn after the opaque world: early-z skips the pixels covered by geometry
    dome.renderOrder = 100000;
    dome.matrixAutoUpdate = false;
    this.dome = dome;
    this.group.add(dome);

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x555555, 1);
    this.hemiLight.name = 'sky_hemi';
    this.group.add(this.hemiLight);

    const sun = new THREE.DirectionalLight(0xffffff, 3);
    sun.name = 'sun';
    this.sunLight = sun;
    this.group.add(sun);
    this.group.add(sun.target);
    this._shadowSize = -1;
    this._applyQuality();
    G.events.on('quality:change', (e) => {
      if (e.reason === 'level' || e.reason === 'detect') this._applyQuality();
    });

    scene.background = null;
    // three's Fog keeps `fogColor` / near / far fed for materials outside the global patch
    scene.fog = new THREE.Fog(this.horizonColor.getHex(), this.fogNear, this.fogFar);
    this._env = null;
    this._envState = 0;
    this._envSig = new Float32Array(4).fill(-999);
    this._envDomeMat = null;
    scene.environment = G.renderer.getDefaultEnvironment();
    this._hourKey = NaN;
    this._cloudOff = new Float64Array(4);
    this._flashSmooth = 0;
    this._lastNow = G.time.now;
    this._refresh(true);
    G.renderer.addPassHook((ctx) => {
      if (ctx.scene !== G.scene) return;
      this._follow(ctx.camera);
      this._envStep();
    }, 'beforeScene');
    G.events.on('renderer:contextrestored', () => this._disposeEnv());
    // clock jumps (setHour, loading a save) refresh the environment at once
    G.events.on('time:hour', (e) => {
      if (e && e.jump) {
        this._envForce = true;
        this._refresh(true);
      }
    });
    if (G.debug && G.debug.register) {
      G.debug.register('skyInfo', () => ({
        hour: G.time.hour,
        elev: this.sunElevation,
        night: this.night,
        sun: this.sunLight.intensity,
        hemi: this.hemiLight.intensity,
        exposure: G.renderer.grade ? G.renderer.grade.exposure : 1,
        env: this.envUpdates,
      }));
    }
  },

  start() {
    if (G.flags.time !== null && G.flags.time !== undefined) G.time.setHour(G.flags.time);
    this._refresh(true);
  },

  /** setHour(h) — jumps the game clock (passthrough to G.time.setHour) and refreshes now. */
  setHour(h) {
    G.time.setHour(h);
    this._refresh(true);
  },

  /**
   * skyColorAt(dir, out?) → THREE.Color (linear HDR): analytic clear-sky colour in direction
   * `dir` (unit vector), consistent with the dome and the fog. Allocation-free with `out`.
   */
  skyColorAt(dir, out) {
    return skyColorAt(dir, out || new THREE.Color());
  },

  /** refreshEnvironment() — requests an environment-map refresh as soon as allowed. */
  refreshEnvironment() {
    this._envForce = true;
  },

  /**
   * setShadowsEnabled(on) — user shadow switch (settings). Survives quality changes: the shadow
   * map is only allocated while both the quality preset and this switch allow it.
   * @param {boolean} on
   */
  setShadowsEnabled(on) {
    const v = on !== false;
    if (v === this.shadowsEnabled) return;
    this.shadowsEnabled = v;
    this._shadowSize = -1;
    if (this.sunLight) this._applyQuality();
  },

  shadowsEnabled: true,

  _applyQuality() {
    const q = G.quality;
    const size = this.shadowsEnabled === false ? 0 : q.get('shadowMapSize') || 0;
    const sun = this.sunLight;
    this.shadowDistance = q.get('shadowDistance') || 0;
    this._cloudQ = Math.max(0, Math.min(3, q.get('cloudQuality') | 0));
    if (this._domeU) this._domeU.uDomeP.value.z = this._cloudQ;
    const envSize = Math.max(16, Math.min(256, q.get('envMapSize') || 64));
    if (this._envSize !== envSize) {
      this._envSize = envSize;
      this._disposeEnv();
    }
    if (size === this._shadowSize) return;
    this._shadowSize = size;
    sun.castShadow = size > 0 && this.shadowDistance > 0;
    if (!sun.castShadow && sun.shadow.map) {
      // free the depth target while shadows are off
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
    if (sun.castShadow) {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
      const d = this.shadowDistance;
      const cam = sun.shadow.camera;
      cam.left = -d;
      cam.right = d;
      cam.top = d;
      cam.bottom = -d;
      cam.near = 1;
      cam.far = 900;
      cam.updateProjectionMatrix();
      const texel = (2 * d) / size;
      sun.shadow.bias = -0.00004;
      sun.shadow.normalBias = texel * 1.1;
      sun.shadow.radius = 1.5;
    }
  },

  /** recompute directions, colours, lights, fog and grading from the clock + weather */
  _refresh(force) {
    const time = G.time;
    const hour = Math.round(time.hour / HOUR_STEP) * HOUR_STEP;
    const day = time.day || 1;
    const w = G.weather || {};
    const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
    const cover = clamp01(num(w.cloudCover, num(w.overcast, 0.25)));
    const dark = clamp01(num(w.cloudDark, cover * 0.5));
    const fogD = Math.max(0, num(w.fogDensity, num(w.fogAmount, 0)));
    const rain = clamp01(num(w.rainIntensity, 0));
    const snow = clamp01(num(w.snowIntensity, 0));
    const flash = clamp01(num(w.lightning, num(w.flash, 0)));
    const U = SKY_UNIFORMS;

    // ---- directions ---------------------------------------------------------------------------
    if (force || hour !== this._hourKey) {
      this._hourKey = hour;
      pathDir(hour, 0.12, this.sunDir);
      // the moon trails the sun by ~half a day (± a few hours over the month), always a gibbous moon
      const lag = 12 + 2.6 * Math.sin(day * 0.83 + 1.3);
      pathDir(hour - lag, 0.2 + 0.08 * Math.sin(day * 0.37), this.moonDir);
    }
    const sunDir = this.sunDir;
    const moonDir = this.moonDir;
    const elev = Math.asin(Math.max(-1, Math.min(1, sunDir.y))) / DEG;
    const moonElev = Math.asin(Math.max(-1, Math.min(1, moonDir.y))) / DEG;
    this.sunElevation = elev;
    this.night = smooth(5.5, -9, elev);
    this.isNight = elev < -1;
    const dayK = smooth(-7, 12, elev);
    const haze = clamp01(fogD * 0.5 + rain * 0.4 + cover * 0.25);
    U.uSunDir.value.copy(sunDir);
    U.uMoonDir.value.copy(moonDir);
    _a.crossVectors(moonDir, UP);
    if (_a.lengthSq() < 1e-6) _a.set(1, 0, 0);
    U.uMoonR.value.copy(_a.normalize());
    U.uMoonU.value.crossVectors(U.uMoonR.value, moonDir).normalize();
    this.moonPhase = 0.5 - 0.5 * sunDir.dot(moonDir);

    // ---- clear sky colours ----------------------------------------------------------------------
    const zen = sampleKeys(elev, 1, U.uZenith.value);
    const horS = sampleKeys(elev, 2, U.uHorSun.value);
    const horA = sampleKeys(elev, 3, U.uHorAnti.value);
    const mie = sampleKeys(elev, 4, U.uMieCol.value);
    // moonlit night sky
    const moonUp = smooth(-3, 10, moonElev);
    const moonSky = moonUp * this.night * (0.4 + 0.6 * this.moonPhase);
    zen.r += 0.004 * moonSky;
    zen.g += 0.009 * moonSky;
    zen.b += 0.022 * moonSky;
    horA.r += 0.01 * moonSky;
    horA.g += 0.016 * moonSky;
    horA.b += 0.03 * moonSky;
    horS.r += 0.01 * moonSky;
    horS.g += 0.016 * moonSky;
    horS.b += 0.03 * moonSky;
    // city light pollution at night: warm haze low on the horizon
    const city = this.night * (0.6 + 0.8 * cover);
    horA.r += 0.016 * city;
    horA.g += 0.011 * city;
    horA.b += 0.012 * city;
    horS.r += 0.016 * city;
    horS.g += 0.011 * city;
    horS.b += 0.012 * city;
    // haze whitens the horizon by day
    _c1.setRGB(0.78, 0.8, 0.84).multiplyScalar(0.25 + 0.75 * dayK);
    horA.lerp(_c1, haze * 0.35 * dayK);
    horS.lerp(_c1, haze * 0.3 * dayK);
    // overcast: everything goes towards a grey deck lit by the hidden sun
    const oc = Math.pow(cover, 1.6);
    const dayLum = 0.012 + 0.9 * dayK * (0.35 + 0.65 * smooth(0, 25, elev));
    _c2.setRGB(0.58, 0.61, 0.66).multiplyScalar(dayLum * (1 - 0.55 * dark));
    _c2.r += 0.012 * city;
    _c2.g += 0.008 * city;
    _c2.b += 0.008 * city;
    zen.lerp(_c3.copy(_c2).multiplyScalar(0.82), oc * 0.92);
    horA.lerp(_c2, oc * 0.9);
    horS.lerp(_c2, oc * 0.85);
    mie.multiplyScalar((1 - oc * 0.85) * (1 + haze * 0.8));
    // fog weather: milky horizon
    const fogMilk = clamp01(fogD - 0.3) * 0.8;
    this._domeFogBase = sstep01((fogD - 0.45) / 0.5) * 0.92;
    _c3.setRGB(0.62, 0.66, 0.7).multiplyScalar(0.02 + 0.85 * dayK);
    horA.lerp(_c3, fogMilk);
    horS.lerp(_c3, fogMilk * 0.9);
    zen.lerp(_c3, fogMilk * 0.6);
    // lightning flash brightens the whole sky a little
    if (flash > 0) {
      const f = flash * 0.14;
      zen.r += f * 0.5;
      zen.g += f * 0.55;
      zen.b += f * 0.7;
      horA.r += f * 0.6;
      horA.g += f * 0.65;
      horA.b += f * 0.8;
      horS.r += f * 0.6;
      horS.g += f * 0.65;
      horS.b += f * 0.8;
    }
    U.uSkyP.value.x = 4.2 - 1.2 * haze;
    this.zenithColor.copy(zen);
    this.horizonColor.copy(horA).lerp(horS, 0.5);

    // ---- sun / moon light ---------------------------------------------------------------------
    const T = transmittance(elev, haze, _c1);
    const sunVis = smooth(-1.2, 1.2, elev) * (1 - oc * 0.97);
    U.uSkyP.value.y = sunVis;
    U.uSunCol.value.copy(T).multiplyScalar(42 * (1 - 0.6 * haze));
    const tMax = Math.max(T.r, T.g, T.b, 1e-4);
    const sunLightK = smooth(-1.5, 8, elev) * Math.max(0.3, Math.min(1, lum(T) * 1.25));
    const sunI = 4.2 * sunLightK * (1 - 0.82 * oc) * (1 - 0.3 * fogMilk);
    // night key: moonlight plus the city's sky glow (a lit cloud deck / light pollution keeps a
    // soft key from above even without a moon), so streets stay readable on every night
    const moonVis = smooth(-2, 12, moonElev) * (0.45 + 0.55 * this.moonPhase);
    const moonI = NIGHT.key * this.night * (NIGHT.keyBase + (1 - NIGHT.keyBase) * moonVis) * (1 - NIGHT.keyOvercast * oc);
    const sun = this.sunLight;
    if (sunI >= moonI || elev > -1) {
      this.lightDir.copy(sunDir);
      if (this.lightDir.y < 0.07) {
        this.lightDir.y = 0.07;
        this.lightDir.normalize();
      }
      this.sunColor.setRGB(T.r / tMax, T.g / tMax, T.b / tMax);
      // overcast light is neutral
      this.sunColor.lerp(_c3.setRGB(0.92, 0.95, 1.0), oc * 0.7);
      sun.intensity = sunI;
    } else {
      this.lightDir.copy(moonDir);
      // a low / set moon: the key comes from high up (sky glow), never along the street level
      if (this.lightDir.y < 0.55) {
        this.lightDir.y = 0.55;
        this.lightDir.normalize();
      }
      this.sunColor.setRGB(0.58, 0.7, 1.0);
      sun.intensity = moonI;
    }
    sun.color.copy(this.sunColor);
    // moon / sky-glow shadows are soft and filled by the city's light: streets in the shade of a
    // tower stay readable at night. Deep into the night they fade out completely and the shadow
    // pass is skipped (the whole shadow-caster set, ~0.5 M triangles at high, for a barely visible
    // 25 % shade). The fade runs over dusk / dawn (night 0.7 → 0.92), so nothing pops; the map
    // and the light's castShadow stay as they are (no program switch, no re-allocation).
    const shadowK = 1 - smooth(NIGHT_SHADOW_FADE[0], NIGHT_SHADOW_FADE[1], this.night);
    sun.shadow.intensity = (1 - NIGHT.shadowFill * this.night) * shadowK;
    const pass = shadowK > 0;
    if (sun.shadow.autoUpdate !== pass) {
      sun.shadow.autoUpdate = pass;
      sun.shadow.needsUpdate = pass;
    }
    this.shadowPass = pass && sun.castShadow;

    // ---- ambient ---------------------------------------------------------------------------------
    const hemi = this.hemiLight;
    // sky ambient: average of the dome, ground: bounce of the sun + sky
    _c2.copy(zen).multiplyScalar(0.55).add(_c3.copy(horA).lerp(horS, 0.5).multiplyScalar(0.45));
    const skyL = Math.max(lum(_c2), 1e-5);
    // nights keep a readable moonlit-blue ambient (the city is lit by neon, not physics)
    const nightAmb = NIGHT.amb * this.night * (0.75 + 0.25 * moonUp);
    hemi.color.copy(_c2).multiplyScalar(1 / skyL).multiplyScalar(skyL);
    // moonlit blue from above, warm sodium / neon bounce from the streets below
    hemi.color.r += nightAmb * 0.62;
    hemi.color.g += nightAmb * 0.74;
    hemi.color.b += nightAmb * 1.0;
    hemi.groundColor.copy(this.sunColor).multiplyScalar(0.05 * sunI * 0.3).add(_c3.copy(_c2).multiplyScalar(0.25));
    hemi.groundColor.r += (0.01 + NIGHT.bounce * 1.0) * city;
    hemi.groundColor.g += (0.007 + NIGHT.bounce * 0.74) * city;
    hemi.groundColor.b += (0.005 + NIGHT.bounce * 0.55) * city;
    hemi.intensity = 0.6;
    // lightning: absolute cold light added on top. At night it is capped relative to the night
    // ambient (the exposure / toe lift would otherwise turn a strike into a white frame)
    if (flash > 0) {
      const fl = flash * (0.36 * (1 - 0.75 * dayK) * dayK + NIGHT.flash * (1 - dayK));
      hemi.color.r += fl * 0.62;
      hemi.color.g += fl * 0.68;
      hemi.color.b += fl * 0.85;
    }
    this.ambient = clamp01(0.12 + 0.88 * dayK) * (1 - 0.35 * oc);
    this.ambientColor.copy(hemi.color).multiplyScalar(hemi.intensity);
    G.scene.environmentIntensity = 0.85 + NIGHT.env * this.night + flash * 0.9 * (1 - 0.75 * dayK) * dayK;
    // ground colour of the environment map (lower hemisphere)
    U.uGround.value.copy(this.sunColor).multiplyScalar(sunI * 0.03).add(_c3.copy(_c2).multiplyScalar(0.3));

    // ---- clouds -----------------------------------------------------------------------------------
    // lit side: sunlight (+ moon at night); shadow side: sky ambient, darker with storms
    const cl = U.uCloudLit.value;
    cl.copy(T).multiplyScalar(1.0 / tMax).multiplyScalar(2.1 * smooth(-3, 6, elev) * (1 - 0.65 * oc));
    cl.r += _c2.r * 0.9 + 0.05 * moonSky;
    cl.g += _c2.g * 0.9 + 0.06 * moonSky;
    cl.b += _c2.b * 0.9 + 0.08 * moonSky;
    const ca = U.uCloudAmb.value;
    ca.copy(_c2).multiplyScalar(0.95 * (1 - 0.6 * dark)).lerp(_c3.copy(horA).lerp(horS, 0.5), 0.25);
    ca.r += 0.022 * city;
    ca.g += 0.014 * city;
    ca.b += 0.011 * city;
    cl.lerp(ca, dark * 0.5);
    transmittance(elev + 4, haze, U.uCirrusLit.value).multiplyScalar(1.9 * smooth(-7, 3, elev));
    U.uCirrusLit.value.add(_c3.copy(_c2).multiplyScalar(0.6));
    U.uCirrusLit.value.r += 0.02 * moonSky;
    U.uCirrusLit.value.g += 0.025 * moonSky;
    U.uCirrusLit.value.b += 0.035 * moonSky;
    U.uCloud.value.x = cover;
    U.uCloud.value.y = dark;
    U.uCloud.value.z = clamp01(num(w.cirrus, 0.45 + 0.2 * Math.sin(day * 1.7))) * (1 - oc * 0.8);
    U.uCloud.value.w = flash * 1.6;
    if (w.lightningDir && typeof w.lightningDir.x === 'number') U.uFlashDir.value.copy(w.lightningDir);

    // ---- stars, moon, sun disc ----------------------------------------------------------------------
    U.uSkyP.value.z = this.night;
    U.uSkyP.value.w = moonSky;
    const dp = this._domeU.uDomeP.value;
    dp.y = smooth(0.35, 0.95, this.night) * (1 - oc * 0.95) * (1 - fogMilk);
    const mp = this._domeU.uMoonP.value;
    mp.y = (0.25 + 0.8 * this.night) * smooth(-2, 4, moonElev) * (1 - oc * 0.9) * (1 - fogMilk * 0.8);
    mp.z = 0.06 * this.night * (1 - oc * 0.5);
    // celestial rotation around the pole (north, 35° up)
    _a.set(0, Math.sin(35 * DEG), -Math.cos(35 * DEG));
    _m4.makeRotationAxis(_a, ((time.hour + (day % 7) * 1.37) / 24) * Math.PI * 2);
    U.uStarRot.value.setFromMatrix4(_m4);
    U.uSkyTime.value = time.now % 1000;

    // ---- fog (global patch uniforms) --------------------------------------------------------------
    const q = G.quality;
    const reach = Math.min(q.get('viewDistance') || 5200, (q.get('lod2Radius') || 4500) * 0.98);
    // visibility in meters at sea level
    let vis = 22000 / (1 + haze * 3.5);
    if (fogD > 0) vis = Math.min(vis, 22000 / (1 + fogD * 60));
    vis = Math.max(vis, 140);
    const fogDensity = 3 / vis;
    const falloff = 1 / (420 - 300 * clamp01(fogD - 0.4));
    this._fogBase = { density: fogDensity, falloff };
    this.fogFar = Math.min(vis, reach);
    this.fogNear = Math.min(this.fogFar * 0.25, 600);
    const fp = FOG_UNIFORMS.mgFogP.value;
    fp.set(fogDensity, falloff, 0, 1);
    FOG_UNIFORMS.mgFogR.value.set(reach * 0.8, reach, 8, 0);
    // base range at ground level; _follow stretches it with the camera altitude
    this._fogReach = reach;
    if (!(this.fogReach > 0)) this.fogReach = reach;
    FOG_UNIFORMS.mgFogS.value.set(sunDir.x, sunDir.y, sunDir.z, 1);
    FOG_UNIFORMS.mgFogA.value.set(horA.r, horA.g, horA.b, 0);
    FOG_UNIFORMS.mgFogB.value.set(horS.r, horS.g, horS.b, 0);
    FOG_UNIFORMS.mgFogM.value.set(mie.r, mie.g, mie.b, 0);
    const fog = G.scene.fog;
    if (fog && fog.isFog) {
      fog.color.copy(this.horizonColor);
      fog.near = this.fogNear;
      fog.far = this.fogFar;
    }

    // ---- grading / exposure -----------------------------------------------------------------------
    const grade = G.renderer.grade;
    if (grade && G.renderer.overrideActive && G.renderer.resetGrade) {
      // preview3d / showcase / studio scenes are graded neutrally (debug.showcase applies its own
      // night grade on top in lateUpdate)
      G.renderer.resetGrade();
    } else if (grade) {
      const golden = smooth(-4, 3, elev) * smooth(16, 5, elev) * (1 - oc);
      const blue = smooth(-12, -4, elev) * smooth(2, -3, elev);
      grade.exposure = (1.0 + NIGHT.exposure * this.night + 0.12 * golden + 0.35 * blue) * (1 + 0.28 * oc * dayK) * (1 + 0.15 * fogMilk);
      // night: lift the darks before the ACES toe (dim streets would crush to black)
      grade.toe = NIGHT.toe * smooth(0.05, 0.85, this.night);
      grade.toeK = NIGHT.toeK;
      grade.saturation = (1.04 + 0.1 * golden + 0.04 * blue - 0.05 * this.night) * (1 - 0.16 * oc - 0.08 * fogMilk) * (1 - 0.05 * snow);
      grade.contrast = 1.04 + 0.04 * golden - 0.06 * fogMilk - 0.03 * oc;
      grade.gain.setRGB(1 + 0.06 * golden - 0.05 * this.night, 1 + 0.01 * golden - 0.01 * this.night, 1 - 0.08 * golden + 0.07 * this.night + 0.03 * oc);
      grade.lift.setRGB(0.004 * golden, 0.002 * blue + 0.002 * this.night, 0.008 * blue + 0.01 * this.night + 0.004 * fogMilk);
      grade.gamma.setRGB(1, 1, 1);
      // god rays: low sun, clear sky
      grade.rays = smooth(-1, 4, elev) * smooth(40, 8, elev) * (1 - oc) * (1 - fogMilk) * 0.9 + smooth(4, 40, elev) * 0.25 * (1 - oc);
      grade.sunColor.copy(T).multiplyScalar(1 / tMax);
    }

    if (G.materials && G.materials.setNight) G.materials.setNight(clamp01(smooth(5, -4, elev) + 0.3 * oc * dark * dayK));
  },

  update(dt) {
    // cloud drift (wind), accumulated in double precision and wrapped
    const w = G.weather || {};
    const wd = w.windDir;
    const ws = typeof w.windSpeed === 'number' && isFinite(w.windSpeed) ? w.windSpeed : 3;
    if (dt > 0) {
      const wx = wd && typeof wd.x === 'number' ? wd.x : 1;
      const wz = wd && typeof wd.z === 'number' ? wd.z : wd && typeof wd.y === 'number' ? wd.y : 0;
      const o = this._cloudOff;
      // low deck: texture units per second (texture = 1 / 0.075 km at 1.15 km)
      const k1 = (dt * (4 + ws * 1.6) * 0.075) / 1000;
      o[0] = (o[0] + wx * k1) % 64;
      o[1] = (o[1] + wz * k1) % 64;
      const k2 = (dt * (6 + ws * 0.8) * 0.012) / 1000;
      o[2] = (o[2] + wx * k2) % 64;
      o[3] = (o[3] + wz * k2) % 64;
      SKY_UNIFORMS.uCloudOff.value.set(o[0], o[1], o[2], o[3]);
    }
    this._refresh(false);
  },

  /** dome + shadow frustum follow the camera that is about to render (pass hook `beforeScene`) */
  _follow(cam) {
    if (!cam) return;
    cam.getWorldPosition(_pos);
    const dome = this.dome;
    dome.matrix.makeTranslation(_pos.x, _pos.y, _pos.z);
    dome.matrixWorld.copy(dome.matrix);

    // far fog range grows with the camera altitude (aircraft see the whole island: the far
    // terrain mesh and the skyline cover the world); the camera's far plane follows it
    if (this._fogReach > 0) {
      const alt = _pos.y > 60 ? _pos.y - 60 : 0;
      const k = 1 + Math.min(3.2, alt / 320);
      const reach = this._fogReach * k;
      FOG_UNIFORMS.mgFogR.value.set(reach * (0.8 + 0.08 * (k - 1)), reach, 8, 0);
      this.fogReach = reach;
      if (cam.isPerspectiveCamera) {
        const far = Math.max(CONFIG.CAMERA_FAR || 9000, reach * 1.08);
        if (Math.abs(cam.far - far) > far * 0.02) {
          cam.far = far;
          cam.updateProjectionMatrix();
        }
      }
    }
    // underwater: dense teal fog for every material
    const water = G.water;
    let under = 0;
    if (water && water.underwaterAmountAt) under = water.underwaterAmountAt(_pos);
    else if (water && water.isUnderwater) under = water.isUnderwater(_pos) ? 1 : 0;
    const base = this._fogBase;
    this.underwater = under;
    if (base && under > 0) {
      const dk = 0.2 + 0.8 * (1 - this.night);
      FOG_UNIFORMS.mgFogP.value.set(base.density + (0.055 - base.density) * under, base.falloff * (1 - under), 0, 1);
      if (under > 0.5) {
        FOG_UNIFORMS.mgFogA.value.set(0.01 * dk, 0.06 * dk, 0.075 * dk, 0);
        FOG_UNIFORMS.mgFogB.value.set(0.016 * dk, 0.08 * dk, 0.09 * dk, 0);
        FOG_UNIFORMS.mgFogM.value.set(0, 0, 0, 0);
      }
    }
    // the dome (seen past the far edge of the sea surface / seabed) dissolves into the water
    const du = this._domeU;
    if (under > 0.5) {
      const dk = 0.2 + 0.8 * (1 - this.night);
      du.uDomeFog.value = 1;
      du.uDomeFogC.value.set(0.013 * dk, 0.07 * dk, 0.082 * dk, 1);
    } else {
      du.uDomeFog.value = this._domeFogBase || 0;
      du.uDomeFogC.value.w = 0;
    }

    // shadow frustum follows the view, snapped to shadow texels
    const sun = this.sunLight;
    const d = this.shadowDistance || 100;
    cam.getWorldDirection(_a);
    _a.y = 0;
    if (_a.lengthSq() < 1e-6) _a.set(0, 0, 1);
    _a.normalize();
    const focus = G.player && G.player.pos && !(G.debug && G.debug.camActive) ? G.player.pos : null;
    if (focus && Math.abs(focus.x - _pos.x) + Math.abs(focus.z - _pos.z) < 200) {
      _center.copy(focus).addScaledVector(_a, d * 0.45);
    } else {
      // free camera: centre ahead of the camera, near the ground
      _center.copy(_pos).addScaledVector(_a, d * 0.6);
      const gy = G.world && G.world.heightAt ? G.world.heightAt(_center.x, _center.z) : 0;
      _center.y = Math.max(gy, Math.min(_pos.y, gy + 30));
    }
    if (sun.castShadow) {
      const texel = (2 * d) / this._shadowSize;
      _right.crossVectors(UP, this.lightDir);
      if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
      _right.normalize();
      _up.crossVectors(this.lightDir, _right).normalize();
      const cx = _center.dot(_right);
      const cy = _center.dot(_up);
      const cz = _center.dot(this.lightDir);
      _center.addScaledVector(_right, Math.round(cx / texel) * texel - cx);
      _center.addScaledVector(_up, Math.round(cy / texel) * texel - cy);
      // depth snapping keeps the depth quantisation stable too
      _center.addScaledVector(this.lightDir, Math.round(cz / 2) * 2 - cz);
    }
    sun.target.position.copy(_center);
    sun.position.copy(_center).addScaledVector(this.lightDir, 450);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
  },

  // ---- environment map (PMREM of the sky dome, time-sliced, rate limited) ---------------------------

  _disposeEnv() {
    const e = this._env;
    this._env = null;
    this._envState = 0;
    if (!e) return;
    if (e.pmremRT && G.scene.environment === e.pmremRT.texture) G.scene.environment = G.renderer.getDefaultEnvironment();
    e.cubeRT.dispose();
    if (e.pmremRT) e.pmremRT.dispose();
    e.pmrem.dispose();
    e.geo.dispose();
    e.mat.dispose();
    this.envMap = null;
  },

  _envStep() {
    const three = G.renderer.three;
    if (!three || G.renderer.contextLost) return;
    const now = G.time.now;
    if (this._envState === 1) {
      // second half of a refresh: prefilter the captured cube into the PMREM target
      const e = this._env;
      const prev = three.getRenderTarget();
      if (!e.pmremRT) e.pmremRT = e.pmrem.fromCubemap(e.cubeRT.texture);
      else e.pmrem.fromCubemap(e.cubeRT.texture, e.pmremRT);
      three.setRenderTarget(prev);
      three.autoClear = false;
      this.envMap = e.pmremRT.texture;
      if (G.scene.environment !== this.envMap) G.scene.environment = this.envMap;
      this._envState = 0;
      this.envUpdates++;
      return;
    }
    const sig = this._envSig;
    const U = SKY_UNIFORMS;
    const s0 = this.sunElevation;
    const s1 = U.uCloud.value.x;
    const s2 = this.night;
    const s3 = FOG_UNIFORMS.mgFogP.value.x * 1000;
    const big = Math.abs(s0 - sig[0]) > 2.5 || Math.abs(s1 - sig[1]) > 0.12 || Math.abs(s2 - sig[2]) > 0.08 || Math.abs(s3 - sig[3]) > 0.4;
    const since = now - this.envUpdatedAt;
    const due = !this._env || this._envForce || since >= ENV_INTERVAL || (big && since >= ENV_MIN_INTERVAL);
    if (!due || (since < 0.2 && !this._envForce && this._env)) return;
    // never bake a lightning flash into the environment (it would linger until the next refresh)
    if (this._env && ((G.weather && G.weather.lightning > 0.02) || this.underwater > 0.5)) return;
    // forced refreshes (time jumps, instant weather) are rare: capture + prefilter in one frame so
    // the first frame after the jump is not lit by the old environment
    const sync = this._envForce || !this._env;
    this._envForce = false;
    sig[0] = s0;
    sig[1] = s1;
    sig[2] = s2;
    sig[3] = s3;
    this.envUpdatedAt = now;
    if (!this._env) {
      const size = Math.max(16, this._envSize >> 1);
      const cubeRT = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: false });
      const mat = new THREE.ShaderMaterial({
        uniforms: Object.assign({}, SKY_UNIFORMS, this._domeU),
        vertexShader: DOME_VERT.replace('gl_Position.z = gl_Position.w * 0.99999;', ''),
        fragmentShader: DOME_FRAG,
        defines: { ENV: 1 },
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        fog: false,
        toneMapped: false,
      });
      const geo = new THREE.SphereGeometry(50, 32, 16);
      const scene = new THREE.Scene();
      scene.add(new THREE.Mesh(geo, mat));
      const cam = new THREE.CubeCamera(1, 100, cubeRT);
      scene.add(cam);
      this._env = { cubeRT, mat, geo, scene, cam, pmrem: new THREE.PMREMGenerator(three), pmremRT: null };
    }
    const e = this._env;
    const prev = three.getRenderTarget();
    e.cam.update(three, e.scene);
    three.setRenderTarget(prev);
    this._envState = 1;
    if (sync) this._envStep();
  },
});

export default sky;
