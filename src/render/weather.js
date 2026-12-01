// MUGEN CITY — weather state (G.weather). Basic foundation version: the complete state API with
// placeholder visuals (rain streaks / snow flakes around the camera, sky dimming and fog through
// G.sky). The `render` module upgrades the visuals behind the same API.
//
//   G.weather.current          'clear' | 'cloudy' | 'rain' | 'storm' | 'fog' | 'snow'
//   G.weather.set(name, {instant})   → true when the kind is known; emits `weather:change {weather, prev}`
//   G.weather.kinds            list of weather ids
//   G.weather.wetness          0..1 how wet the ground is (rises in rain, dries slowly)
//   G.weather.rainIntensity    0..1          G.weather.snowIntensity   0..1
//   G.weather.windDir          THREE.Vector3 (unit, horizontal, direction the wind blows TOWARDS)
//   G.weather.windSpeed        m/s
//   G.weather.overcast         0..1 cloud cover        G.weather.fogAmount   0..1
//   G.weather.flash            0..1 lightning flash (storm), decays quickly
//   G.weather.isRaining / isSnowing

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

const PRESETS = {
  clear: { overcast: 0, fog: 0, rain: 0, snow: 0, wind: 2 },
  cloudy: { overcast: 0.7, fog: 0.05, rain: 0, snow: 0, wind: 4 },
  rain: { overcast: 0.9, fog: 0.22, rain: 0.6, snow: 0, wind: 6 },
  storm: { overcast: 1, fog: 0.32, rain: 1, snow: 0, wind: 14 },
  fog: { overcast: 0.55, fog: 0.9, rain: 0, snow: 0, wind: 1 },
  snow: { overcast: 0.85, fog: 0.3, rain: 0, snow: 0.8, wind: 3 },
};
const KINDS = Object.keys(PRESETS);
const TRANSITION_SEC = 12;
const BOX = 36;
const BOX_H = 24;
const RAIN_COUNT = 2600;
const SNOW_COUNT = 2400;

const PRECIP_VERT = /* glsl */ `
uniform vec3 uCam;
uniform float uTime;
uniform vec3 uFall;      // fall velocity (m/s)
uniform float uStreak;   // streak length in seconds of fall (lines), 0 for points
uniform float uSize;     // flake diameter in meters (points)
uniform float uSway;
attribute float seed;
attribute float tip;
varying float vAlpha;
void main() {
  float speed = 0.75 + 0.5 * seed;
  vec3 p = position + uFall * (uTime * speed);
  p.xz += vec2(sin(uTime * 0.9 + seed * 40.0), cos(uTime * 0.7 + seed * 23.0)) * uSway;
  vec3 rel = mod(p - uCam + vec3(${(BOX / 2).toFixed(1)}, ${(BOX_H / 2).toFixed(1)}, ${(BOX / 2).toFixed(1)}), vec3(${BOX.toFixed(1)}, ${BOX_H.toFixed(1)}, ${BOX.toFixed(1)})) - vec3(${(BOX / 2).toFixed(1)}, ${(BOX_H / 2).toFixed(1)}, ${(BOX / 2).toFixed(1)});
  vec3 world = uCam + rel - uFall * (tip * uStreak);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uSize * 600.0 / max(0.5, -mv.z), 1.5, 10.0);
  vAlpha = smoothstep(${(BOX / 2).toFixed(1)}, ${(BOX / 2 - 8).toFixed(1)}, length(rel.xz));
}`;

const PRECIP_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uRound;
varying float vAlpha;
void main() {
  float a = uOpacity * vAlpha;
  if (uRound > 0.5) a *= smoothstep(0.5, 0.25, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(uColor, a);
}`;

function makePrecip(count, lines) {
  const per = lines ? 2 : 1;
  const pos = new Float32Array(count * per * 3);
  const seed = new Float32Array(count * per);
  const tip = new Float32Array(count * per);
  // deterministic scatter (no gameplay meaning)
  let s = 1234567;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const x = rnd() * BOX;
    const y = rnd() * BOX_H;
    const z = rnd() * BOX;
    const sd = rnd();
    for (let k = 0; k < per; k++) {
      const v = i * per + k;
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = z;
      seed[v] = sd;
      tip[v] = k;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('tip', new THREE.BufferAttribute(tip, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uCam: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uFall: { value: new THREE.Vector3(0, -20, 0) },
      uStreak: { value: lines ? 0.04 : 0 },
      uSize: { value: lines ? 0 : 0.075 },
      uSway: { value: lines ? 0 : 0.3 },
      uRound: { value: lines ? 0 : 1 },
      uColor: { value: new THREE.Color(lines ? 0xd4dde6 : 0xf4f8ff) },
      uOpacity: { value: 0 },
    },
    vertexShader: PRECIP_VERT,
    fragmentShader: PRECIP_FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const obj = lines ? new THREE.LineSegments(geo, mat) : new THREE.Points(geo, mat);
  obj.frustumCulled = false;
  obj.visible = false;
  obj.renderOrder = 900;
  obj.layers.set(G.config.LAYER_FX);
  return obj;
}

const changeEvent = { weather: 'clear', prev: 'clear' };

export const weather = registerSystem({
  name: 'weather',
  order: 32,

  kinds: KINDS,
  current: 'clear',
  wetness: 0,
  rainIntensity: 0,
  snowIntensity: 0,
  overcast: 0,
  fogAmount: 0,
  flash: 0,
  windDir: new THREE.Vector3(1, 0, 0),
  windSpeed: 2,
  /** seconds a weather transition takes */
  transitionSec: TRANSITION_SEC,

  get isRaining() {
    return this.rainIntensity > 0.05;
  },

  get isSnowing() {
    return this.snowIntensity > 0.05;
  },

  init() {
    this._rain = makePrecip(RAIN_COUNT, true);
    this._snow = makePrecip(SNOW_COUNT, false);
    this._rain.name = 'rain';
    this._snow.name = 'snow';
    G.scene.add(this._rain);
    G.scene.add(this._snow);
    this._windAngle = 0.6;
    this._flashTimer = 6;
    // the precipitation volume follows the camera that is about to render
    G.renderer.addPassHook((ctx) => {
      if (ctx.scene !== G.scene || !(this._rain.visible || this._snow.visible)) return;
      const t = G.time.game;
      this._rain.material.uniforms.uTime.value = t;
      this._snow.material.uniforms.uTime.value = t;
      ctx.camera.getWorldPosition(this._rain.material.uniforms.uCam.value);
      this._snow.material.uniforms.uCam.value.copy(this._rain.material.uniforms.uCam.value);
    }, 'beforeScene');
    G.save.register('weather', {
      save: () => ({ current: this.current, wetness: this.wetness }),
      load: (d) => {
        if (d && PRESETS[d.current]) this.set(d.current, { instant: true });
        if (d && typeof d.wetness === 'number') this.wetness = Math.max(0, Math.min(1, d.wetness));
      },
    });
  },

  start() {
    if (G.flags.weather && PRESETS[G.flags.weather]) this.set(G.flags.weather, { instant: true });
  },

  /**
   * set(name, {instant=false}) → boolean. Switches the weather (smooth transition unless
   * `instant`). Unknown names are ignored (returns false). Emits `weather:change {weather, prev}`.
   */
  set(name, opts) {
    const preset = PRESETS[name];
    if (!preset) return false;
    const prev = this.current;
    this.current = name;
    if (opts && opts.instant) {
      this.overcast = preset.overcast;
      this.fogAmount = preset.fog;
      this.rainIntensity = preset.rain;
      this.snowIntensity = preset.snow;
      this.windSpeed = preset.wind;
      if (preset.rain > 0) this.wetness = Math.max(this.wetness, preset.rain);
      else if (name === 'clear') this.wetness = 0;
      this._applyVisuals();
    }
    if (prev !== name) {
      changeEvent.weather = name;
      changeEvent.prev = prev;
      G.events.emit('weather:change', changeEvent);
    }
    return true;
  },

  _applyVisuals() {
    const rain = this._rain;
    const snow = this._snow;
    if (!rain) return;
    rain.visible = this.rainIntensity > 0.02;
    snow.visible = this.snowIntensity > 0.02;
    // unlit particles: dim them with the ambient light so they do not glow at night
    const lit = 0.25 + 0.75 * (G.sky && typeof G.sky.ambient === 'number' ? G.sky.ambient : 1);
    rain.material.uniforms.uOpacity.value = (0.3 + 0.4 * this.rainIntensity) * lit;
    snow.material.uniforms.uOpacity.value = (0.35 + 0.5 * this.snowIntensity) * lit;
    const wx = this.windDir.x * this.windSpeed;
    const wz = this.windDir.z * this.windSpeed;
    rain.material.uniforms.uFall.value.set(wx * 0.5, -22, wz * 0.5);
    snow.material.uniforms.uFall.value.set(wx * 0.35, -1.6, wz * 0.35);
    rain.geometry.setDrawRange(0, Math.max(2, Math.round(RAIN_COUNT * Math.min(1, this.rainIntensity * 1.2)) * 2));
    snow.geometry.setDrawRange(0, Math.max(1, Math.round(SNOW_COUNT * Math.min(1, this.snowIntensity * 1.2))));
  },

  update(dt) {
    const preset = PRESETS[this.current] || PRESETS.clear;
    const k = dt > 0 ? Math.min(1, dt / TRANSITION_SEC) * 3 : 0;
    this.overcast += (preset.overcast - this.overcast) * k;
    this.fogAmount += (preset.fog - this.fogAmount) * k;
    this.rainIntensity += (preset.rain - this.rainIntensity) * k;
    this.snowIntensity += (preset.snow - this.snowIntensity) * k;
    this.windSpeed += (preset.wind - this.windSpeed) * k;
    // the ground gets wet within ~40 s of rain and dries over ~2 min
    if (this.rainIntensity > 0.05) this.wetness = Math.min(1, this.wetness + (dt * this.rainIntensity) / 25);
    else this.wetness = Math.max(0, this.wetness - dt / 120);
    // slowly veering wind
    this._windAngle += dt * 0.004 * (1 + this.windSpeed * 0.1);
    this.windDir.set(Math.cos(this._windAngle), 0, Math.sin(this._windAngle));
    // lightning
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 4);
    if (this.current === 'storm' && this.rainIntensity > 0.8) {
      this._flashTimer -= dt;
      if (this._flashTimer <= 0) {
        this._flashTimer = 5 + Math.random() * 12;
        this.flash = 1;
        G.events.emit('weather:lightning', {});
      }
    }
    this._applyVisuals();
  },
});

export default weather;
