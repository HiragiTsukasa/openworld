// MUGEN CITY — sky, sun / moon lighting and fog (G.sky). Basic foundation version; the `render`
// module upgrades the visuals (atmosphere, clouds, env map) behind the same API.
//
//   G.sky.sunDir        THREE.Vector3, unit vector from the ground towards the sun (also below the horizon)
//   G.sky.moonDir       THREE.Vector3, unit vector towards the moon
//   G.sky.lightDir      THREE.Vector3, direction towards the active light source (sun by day, moon by night)
//   G.sky.sunLight      THREE.DirectionalLight (the only shadow-casting light; follows the view)
//   G.sky.hemiLight     THREE.HemisphereLight
//   G.sky.isNight       boolean (sun below the horizon)
//   G.sky.night         0 (day) .. 1 (night), smooth
//   G.sky.ambient       0..1 overall ambient brightness (for sprites, particles, UI tinting)
//   G.sky.sunColor / ambientColor / fogColor / zenithColor      THREE.Color (linear, read-only)
//   G.sky.setHour(h)    passthrough to G.time.setHour
//
// Everything is driven by G.time.hour; G.weather (when present) dims the sun and thickens the fog
// through `overcast`, `fogAmount` and `flash`.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

const DOME_RADIUS = 7600;
/** sun direction is updated in steps of this many game hours (keeps shadows from crawling) */
const HOUR_STEP = 1 / 30;

const _a = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _center = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const C = (r, g, b) => new THREE.Color(r, g, b);
const PAL = {
  dayZenith: C(0.035, 0.15, 0.56), dayHorizon: C(0.42, 0.63, 0.9),
  duskZenith: C(0.12, 0.16, 0.42), duskHorizon: C(1.0, 0.5, 0.24),
  nightZenith: C(0.004, 0.007, 0.022), nightHorizon: C(0.014, 0.022, 0.05),
  overcast: C(0.48, 0.52, 0.58),
  sunDay: C(1.0, 0.96, 0.9), sunDusk: C(1.0, 0.56, 0.3), moon: C(0.5, 0.62, 1.0),
  hemiSkyDay: C(0.75, 0.86, 1.0), hemiGroundDay: C(0.42, 0.4, 0.36),
  hemiSkyNight: C(0.2, 0.28, 0.55), hemiGroundNight: C(0.08, 0.08, 0.12),
};

function smooth(e0, e1, x) {
  let t = (x - e0) / (e1 - e0);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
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
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunColor;
uniform float uSun;
uniform float uNight;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.5));
  float sd = max(dot(d, uSunDir), 0.0);
  // glow around the sun and the disc itself (HDR: blooms)
  col += uSunColor * (pow(sd, 48.0) * 0.35 + pow(sd, 6.0) * 0.08) * uSun;
  col += uSunColor * smoothstep(0.99955, 0.9998, sd) * 14.0 * uSun;
  float md = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.8, 0.86, 1.0) * (smoothstep(0.9996, 0.9999, md) * 2.2 + pow(md, 96.0) * 0.06) * uNight;
  // stars
  float starK = smoothstep(0.55, 1.0, uNight);
  if (starK > 0.0 && d.y > 0.0) {
    vec2 uv = vec2(atan(d.z, d.x) * 80.0, asin(d.y) * 120.0);
    vec2 cell = floor(uv);
    vec2 f = fract(uv) - 0.5;
    float r = hash(cell);
    vec2 o = vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5;
    float star = step(0.93, r) * smoothstep(0.16, 0.0, length(f - o * 0.6));
    col += vec3(0.9, 0.95, 1.0) * star * (0.5 + r) * starK * smoothstep(0.0, 0.25, d.y);
  }
  gl_FragColor = vec4(col, 1.0);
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
  /** @type {THREE.Mesh} sky dome (follows the camera) */
  dome: null,
  isNight: false,
  night: 0,
  ambient: 1,
  sunColor: new THREE.Color(1, 1, 1),
  ambientColor: new THREE.Color(1, 1, 1),
  fogColor: new THREE.Color(0.6, 0.75, 0.95),
  zenithColor: new THREE.Color(0.1, 0.3, 0.8),
  /** fog distances currently applied (meters) */
  fogNear: 400,
  fogFar: 4000,

  init() {
    const scene = G.scene;
    this.group = new THREE.Group();
    this.group.name = 'sky';
    scene.add(this.group);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: this.zenithColor },
        uHorizon: { value: this.fogColor },
        uSunDir: { value: this.sunDir },
        uMoonDir: { value: this.moonDir },
        uSunColor: { value: new THREE.Color(1, 1, 1) },
        uSun: { value: 1 },
        uNight: { value: 0 },
      },
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 32, 16), mat);
    dome.name = 'sky_dome';
    dome.frustumCulled = false;
    dome.renderOrder = -1000;
    dome.matrixAutoUpdate = false;
    this.dome = dome;
    this.group.add(dome);

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x555555, 1);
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
    scene.fog = new THREE.Fog(this.fogColor.getHex(), this.fogNear, this.fogFar);
    scene.environment = G.renderer.getDefaultEnvironment();
    this._hourKey = NaN;
    this._weatherKey = NaN;
    this._refresh(true);
    G.renderer.addPassHook((ctx) => {
      if (ctx.scene === G.scene) this._follow(ctx.camera);
    }, 'beforeScene');
  },

  start() {
    if (G.flags.time !== null && G.flags.time !== undefined) G.time.setHour(G.flags.time);
    this._refresh(true);
  },

  /** setHour(h) — jumps the game clock (passthrough to G.time.setHour). */
  setHour(h) {
    G.time.setHour(h);
    this._refresh(true);
  },

  _applyQuality() {
    const q = G.quality;
    const size = q.get('shadowMapSize') || 0;
    const sun = this.sunLight;
    this.shadowDistance = q.get('shadowDistance') || 0;
    if (size === this._shadowSize) return;
    this._shadowSize = size;
    sun.castShadow = size > 0 && this.shadowDistance > 0;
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
      cam.far = 700;
      cam.updateProjectionMatrix();
      const texel = (2 * d) / size;
      sun.shadow.bias = -0.0003;
      sun.shadow.normalBias = texel * 0.7;
    }
  },

  /** recompute directions, colours and light intensities from the clock + weather */
  _refresh(force) {
    const hour = Math.round(G.time.hour / HOUR_STEP) * HOUR_STEP;
    const w = G.weather;
    const overcast = w && typeof w.overcast === 'number' ? w.overcast : 0;
    const fogAmount = w && typeof w.fogAmount === 'number' ? w.fogAmount : 0;
    const flash = w && typeof w.flash === 'number' ? w.flash : 0;
    const weatherKey = Math.round(overcast * 200) + Math.round(fogAmount * 200) * 1000 + Math.round(flash * 50) * 1e6;
    if (!force && hour === this._hourKey && weatherKey === this._weatherKey) return;
    this._hourKey = hour;
    this._weatherKey = weatherKey;

    // sun path: rises in the east (+X), culminates in the south (+Z), sets in the west
    const th = ((hour - 6) / 12) * Math.PI;
    this.sunDir.set(Math.cos(th), Math.sin(th) * 0.86, Math.sin(th) * 0.5 + 0.12).normalize();
    this.moonDir.set(-Math.cos(th), -Math.sin(th) * 0.8, 0.45 - Math.sin(th) * 0.2).normalize();
    const e = this.sunDir.y;
    const day = smooth(-0.04, 0.32, e);
    const dusk = Math.max(0, 1 - Math.abs(e - 0.02) / 0.3);
    const night = smooth(0.1, -0.16, e);
    this.night = night;
    this.isNight = e < -0.02;

    // sky colours
    const zen = this.zenithColor.copy(PAL.nightZenith).lerp(PAL.dayZenith, day).lerp(PAL.duskZenith, dusk * 0.55);
    const hor = this.fogColor.copy(PAL.nightHorizon).lerp(PAL.dayHorizon, day).lerp(PAL.duskHorizon, dusk * 0.7 * (1 - overcast));
    if (overcast > 0) {
      const lum = 0.06 + 0.94 * day;
      _a.set(PAL.overcast.r * lum, PAL.overcast.g * lum, PAL.overcast.b * lum);
      zen.r += (_a.x * 0.8 - zen.r) * overcast;
      zen.g += (_a.y * 0.8 - zen.g) * overcast;
      zen.b += (_a.z * 0.8 - zen.b) * overcast;
      hor.r += (_a.x - hor.r) * overcast * 0.9;
      hor.g += (_a.y - hor.g) * overcast * 0.9;
      hor.b += (_a.z - hor.b) * overcast * 0.9;
    }

    // direct light: the sun by day, the moon by night
    const sun = this.sunLight;
    const sunUp = e > -0.03;
    const dim = 1 - 0.8 * overcast;
    if (sunUp) {
      this.lightDir.copy(this.sunDir);
      if (this.lightDir.y < 0.06) {
        this.lightDir.y = 0.06;
        this.lightDir.normalize();
      }
      this.sunColor.copy(PAL.sunDusk).lerp(PAL.sunDay, smooth(0.02, 0.4, e));
      sun.intensity = 3.3 * smooth(-0.03, 0.14, e) * dim;
    } else {
      this.lightDir.copy(this.moonDir);
      if (this.lightDir.y < 0.25) {
        this.lightDir.y = 0.25;
        this.lightDir.normalize();
      }
      this.sunColor.copy(PAL.moon);
      sun.intensity = 0.42 * smooth(-0.03, -0.2, e) * dim;
    }
    sun.color.copy(this.sunColor);

    // ambient
    const hemi = this.hemiLight;
    hemi.color.copy(PAL.hemiSkyNight).lerp(PAL.hemiSkyDay, day);
    hemi.groundColor.copy(PAL.hemiGroundNight).lerp(PAL.hemiGroundDay, day);
    hemi.intensity = (0.42 + 0.62 * day) * (1 - 0.25 * overcast) + flash * 2.5;
    this.ambient = Math.min(1, 0.14 + 0.86 * day) * (1 - 0.3 * overcast);
    this.ambientColor.copy(hemi.color).multiplyScalar(hemi.intensity);
    G.scene.environmentIntensity = (0.16 + 0.84 * day) * (1 - 0.35 * overcast);

    // dome
    const u = this.dome.material.uniforms;
    u.uSunColor.value.copy(this.sunColor);
    u.uSun.value = (sunUp ? smooth(-0.06, 0.02, e) : 0) * (1 - overcast);
    u.uNight.value = night * (1 - overcast * 0.9);

    // fog
    const q = G.quality;
    const reach = Math.min(q.get('viewDistance') || 5200, (q.get('lod2Radius') || 4500) * 0.96);
    this.fogFar = reach * (1 - 0.94 * fogAmount) * (1 - 0.35 * overcast);
    this.fogNear = this.fogFar * (0.3 - 0.28 * fogAmount);
    const fog = G.scene.fog;
    if (fog && fog.isFog) {
      fog.color.copy(hor);
      fog.near = this.fogNear;
      fog.far = this.fogFar;
    }

    if (G.materials && G.materials.setNight) G.materials.setNight(smooth(0.12, -0.08, e));
  },

  update() {
    this._refresh(false);
  },

  /** dome + shadow frustum follow the camera that is about to render (pass hook `beforeScene`) */
  _follow(cam) {
    if (!cam) return;
    cam.getWorldPosition(_pos);
    const dome = this.dome;
    dome.matrix.makeTranslation(_pos.x, _pos.y, _pos.z);
    dome.matrixWorld.copy(dome.matrix);

    // shadow frustum follows the view, snapped to shadow texels
    const sun = this.sunLight;
    const d = this.shadowDistance || 100;
    cam.getWorldDirection(_a);
    _a.y = 0;
    if (_a.lengthSq() < 1e-6) _a.set(0, 0, 1);
    _a.normalize();
    const focus = G.player && G.player.pos && !(G.debug && G.debug.camActive) ? G.player.pos : null;
    if (focus) {
      _center.copy(focus).addScaledVector(_a, d * 0.45);
    } else {
      // without a player the camera may be high above the ground
      _center.copy(_pos).addScaledVector(_a, d * 0.7);
      const gy = G.world && G.world.heightAt ? G.world.heightAt(_center.x, _center.z) : 0;
      _center.y = Math.max(gy, Math.min(_pos.y, gy + 30));
    }
    if (sun.castShadow) {
      const texel = (2 * d) / this._shadowSize;
      _right.crossVectors(UP, this.lightDir).normalize();
      _up.crossVectors(this.lightDir, _right).normalize();
      const cx = _center.dot(_right);
      const cy = _center.dot(_up);
      _center.addScaledVector(_right, Math.round(cx / texel) * texel - cx);
      _center.addScaledVector(_up, Math.round(cy / texel) * texel - cy);
    }
    sun.target.position.copy(_center);
    sun.position.copy(_center).addScaledVector(this.lightDir, 350);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
  },
});

export default sky;
