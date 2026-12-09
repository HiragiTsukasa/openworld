// MUGEN CITY — weather (G.weather): state machine with smooth blends, precipitation, lightning,
// wind, wetness and ambience.
//
//   G.weather.current / target  weather id now in effect / being blended to (current === target;
//                               `from` is the one blended away from)
//   G.weather.blend             0..1 progress of the running transition (1 = settled)
//   G.weather.set(name, {instant, hold, duration})  → true when known; emits `weather:change {weather, prev}`
//   G.weather.kinds             'clear' | 'cloudy' | 'rain' | 'storm' | 'fog' | 'snow'
//   G.weather.auto              automatic seeded schedule on/off (off in test mode)
//   G.weather.cloudCover / cloudDark / cirrus / fogDensity        0..1
//   G.weather.rainIntensity / snowIntensity                        0..1 (weather level, not local)
//   G.weather.precipRain / precipSnow                              0..1 at the camera (snow line applied)
//   G.weather.wetness           0..1 ground wetness (ramps up in rain, dries slowly)
//   G.weather.windDir           THREE.Vector2 (x, y = world x, z), unit, direction the wind blows TOWARDS
//                               (also readable as .z, the world z component)
//   G.weather.windSpeed         m/s including gusts; windBase = without gusts; gust 0..1
//   G.weather.lightning         0..1 flash brightness (storm); lightningDir unit Vector3 towards the strike
//   G.weather.strike(opts?)     forces a lightning strike (tests / events)
//   aliases: overcast (= cloudCover), fogAmount (= fogDensity), flash (= lightning), isRaining, isSnowing
//
// Simulation runs in fixedUpdate (before G.materials reads it in update), visuals in update / a
// beforeScene pass hook. Events: `weather:change`, `weather:lightning {dir, distance}`.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { hash2 } from '../core/rng.js';

const PRESETS = {
  clear: { cloud: 0.16, dark: 0.0, fog: 0.0, rain: 0, snow: 0, wind: 3, gust: 0.15, cirrus: 0.55, bolt: 0 },
  cloudy: { cloud: 0.66, dark: 0.18, fog: 0.06, rain: 0, snow: 0, wind: 5, gust: 0.25, cirrus: 0.3, bolt: 0 },
  rain: { cloud: 0.93, dark: 0.5, fog: 0.22, rain: 0.62, snow: 0, wind: 7, gust: 0.35, cirrus: 0, bolt: 0 },
  storm: { cloud: 1.0, dark: 0.88, fog: 0.3, rain: 1.0, snow: 0, wind: 15, gust: 0.75, cirrus: 0, bolt: 1 },
  fog: { cloud: 0.45, dark: 0.08, fog: 0.95, rain: 0, snow: 0, wind: 1.2, gust: 0.05, cirrus: 0, bolt: 0 },
  snow: { cloud: 0.9, dark: 0.32, fog: 0.34, rain: 0, snow: 0.85, wind: 4, gust: 0.3, cirrus: 0, bolt: 0 },
};
const KINDS = Object.keys(PRESETS);
const CHANNELS = ['cloud', 'dark', 'fog', 'rain', 'snow', 'wind', 'gust', 'cirrus', 'bolt'];
const DEFAULT_TRANSITION = 24;
const AUTO_TRANSITION = 70;
const SLOT_HOURS = 3;
const SNOW_LINE = 380;
const SCHEDULE = [
  ['clear', 0.38],
  ['cloudy', 0.26],
  ['rain', 0.14],
  ['storm', 0.06],
  ['fog', 0.12],
  ['snow', 0.04],
];

// precipitation volume around the camera
const BOX = 44;
const BOX_H = 30;
const RAIN_MAX = [3600, 6400, 10000, 13000];
// snow flakes are tiny and slow: low / medium tiers need more of them to read as snowfall
const SNOW_MAX = [3600, 5000, 6400, 7600];
// the volume is centred this far above the camera (most of the space below a walker is ground)
const BOX_LIFT = 4;
const SPLASH_N = 96;
const SPEED = [0.85, 1.0, 1.15];

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/**
 * Vector2 (x, y = world x, z) that also reads / writes like a horizontal Vector3: `.z` aliases
 * `.y`, `set(x, y, z)` with three arguments and `copy(vector3)` take x / z.
 */
class WindDir extends THREE.Vector2 {
  get z() {
    return this.y;
  }

  set z(v) {
    this.y = v;
  }

  set(x, y, z) {
    return z !== undefined ? super.set(x, z) : super.set(x, y);
  }

  copy(v) {
    this.x = v.x;
    this.y = v.isVector3 ? v.z : v.y;
    return this;
  }
}

const PRECIP_VERT = /* glsl */ `
uniform vec3 uCam;
uniform vec3 uOff[3];        // per speed class accumulated fall offset (wrapped by the box)
uniform vec3 uVel;           // fall + wind velocity (m/s)
uniform vec3 uCamVel;        // camera velocity (m/s)
uniform vec4 uP;             // x: streak time (s), y: width (m), z: px scale (m per px at 1 m), w: snow 0/1
uniform float uTime;
attribute vec4 aOff;         // xyz in [0, box), w = seed
varying float vAlpha;
varying vec2 vUv;
void main() {
  vec3 box = vec3(${BOX.toFixed(1)}, ${BOX_H.toFixed(1)}, ${BOX.toFixed(1)});
  float seed = aOff.w;
  int cls = int(mod(floor(seed * 7.0), 3.0));
  float sp = cls == 0 ? ${SPEED[0].toFixed(3)} : (cls == 1 ? ${SPEED[1].toFixed(3)} : ${SPEED[2].toFixed(3)});
  vec3 p = aOff.xyz + uOff[cls];
  if (uP.w > 0.5) {
    p.x += sin(uTime * (0.7 + seed) + seed * 40.0) * 0.35;
    p.z += cos(uTime * (0.6 + seed * 0.8) + seed * 23.0) * 0.35;
  }
  vec3 ctr = uCam + vec3(0.0, ${BOX_LIFT.toFixed(1)}, 0.0);
  vec3 rel = mod(p - ctr + box * 0.5, box) - box * 0.5;
  vec3 c = ctr + rel;
  vec4 mv = viewMatrix * vec4(c, 1.0);
  float z = max(-mv.z, 0.05);
  float minW = uP.z * z * 1.25;
  float w = max(uP.y, minW);
  vAlpha = uP.y / w;
  // fade near (huge streaks) and at the volume edge
  float d = length(c - uCam);
  vAlpha *= smoothstep(0.6, 2.2, d) * (1.0 - smoothstep(${(BOX * 0.5 - 7).toFixed(1)}, ${(BOX * 0.5).toFixed(1)}, length(rel.xz)));
  vAlpha *= 1.0 - smoothstep(${(BOX_H * 0.5 - 5).toFixed(1)}, ${(BOX_H * 0.5).toFixed(1)}, abs(rel.y));
  vUv = position.xy;
  if (uP.w < 0.5) {
    // rain: streak along the velocity relative to the camera (motion blur)
    vec3 rv = uVel * sp - uCamVel;
    vec3 tail = c - rv * uP.x;
    vec4 mt = viewMatrix * vec4(tail, 1.0);
    vec3 axis = mt.xyz - mv.xyz;
    vec3 side = cross(axis, mv.xyz);
    float sl = length(side);
    side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
    vec3 pos = mix(mv.xyz, mt.xyz, position.y) + side * (position.x * w * 0.5);
    gl_Position = projectionMatrix * vec4(pos, 1.0);
  } else {
    // snow: camera-facing soft flake
    vec3 pos = mv.xyz + vec3(position.x, position.y * 2.0 - 1.0, 0.0) * w * 0.5;
    gl_Position = projectionMatrix * vec4(pos, 1.0);
  }
}`;

const PRECIP_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform vec4 uP;
varying float vAlpha;
varying vec2 vUv;
void main() {
  float a;
  if (uP.w < 0.5) {
    a = (1.0 - abs(vUv.x)) * smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.6, vUv.y);
  } else {
    vec2 q = vec2(vUv.x, vUv.y * 2.0 - 1.0);
    a = smoothstep(1.0, 0.2, length(q));
  }
  a *= uOpacity * vAlpha;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const SPLASH_VERT = /* glsl */ `
uniform float uNow;
attribute vec4 aSplash;      // x, y, z, birth time
varying vec2 vUv;
varying float vAge;
void main() {
  float age = (uNow - aSplash.w) / 0.55;
  vAge = age;
  float r = 0.06 + 0.32 * clamp(age, 0.0, 1.0);
  vec3 p = aSplash.xyz + vec3(position.x * r, 0.02, position.y * r);
  if (age < 0.0 || age > 1.0) p = vec3(0.0, -1e5, 0.0);
  vUv = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const SPLASH_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
varying float vAge;
void main() {
  float d = length(vUv);
  float ring = smoothstep(0.62, 0.86, d) * smoothstep(1.0, 0.88, d);
  float dot0 = smoothstep(0.35, 0.0, d) * smoothstep(0.25, 0.0, vAge);
  float a = (ring * (1.0 - vAge) + dot0 * 0.8) * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
}`;

function makeQuad() {
  // corners (x: -1..1 across, y: 0..1 along)
  return new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]);
}

const changeEvent = { weather: 'clear', prev: 'clear' };
const lightningEvent = { dir: null, distance: 0 };

export const weather = registerSystem({
  name: 'weather',
  order: 32,
  runWhenPaused: true,

  kinds: KINDS,
  current: 'clear',
  from: 'clear',
  blend: 1,
  auto: true,
  transitionSec: DEFAULT_TRANSITION,
  snowLine: SNOW_LINE,

  cloudCover: PRESETS.clear.cloud,
  cloudDark: 0,
  cirrus: PRESETS.clear.cirrus,
  fogDensity: 0,
  rainIntensity: 0,
  snowIntensity: 0,
  precipRain: 0,
  precipSnow: 0,
  /** the player is inside an interior (G.interiors): precipitation visuals off, rain muffled */
  indoors: false,
  wetness: 0,
  windDir: new WindDir(1, 0),
  windBase: 3,
  windSpeed: 3,
  gust: 0,
  lightning: 0,
  /** incremented by every instant set() (followers such as the sea state snap instead of easing) */
  instantCount: 0,
  lightningDir: new THREE.Vector3(0, 0.3, 1).normalize(),
  /** lightning strikes so far (diagnostics) */
  strikes: 0,

  get target() {
    return this.current;
  },
  get overcast() {
    return this.cloudCover;
  },
  get fogAmount() {
    return this.fogDensity;
  },
  get flash() {
    return this.lightning;
  },
  get isRaining() {
    return this.rainIntensity > 0.05;
  },
  get isSnowing() {
    return this.snowIntensity > 0.05;
  },

  init() {
    this._from = {};
    this._to = {};
    this._val = {};
    for (const c of CHANNELS) {
      this._from[c] = this._to[c] = this._val[c] = PRESETS.clear[c];
    }
    this._dur = DEFAULT_TRANSITION;
    this._windAngle = 0.6;
    this._t = 0;
    this._boltTimer = 6;
    this._boltT = -10;
    this._thunder = []; // pending thunder: [time, volume, pitch]
    this._holdUntil = -1;
    this.auto = !G.flags.test;
    this._camPrev = new THREE.Vector3(NaN, 0, 0);
    this._camVel = new THREE.Vector3();
    this._off = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
    this._qi = -1;
    this._buildPrecip();
    this._buildBolt();
    this._loops = { rain: null, wind: null };
    this._loopCheck = 0;
    G.events.on('quality:change', (e) => {
      if (e.reason === 'level' || e.reason === 'detect') this._applyQualityCounts();
    });
    G.events.on('app:visible', () => this._resetLoops());
    // indoors: no rain / snow particles or splashes, muffled rain (interiors module events)
    G.events.on('interior:enter', () => {
      this.indoors = true;
    });
    G.events.on('interior:exit', () => {
      this.indoors = false;
    });
    G.renderer.addPassHook((ctx) => {
      if (ctx.scene === G.scene) this._beforeRender(ctx);
    }, 'beforeScene');
    G.save.register('weather', {
      save: () => ({ current: this.current, wetness: this.wetness, holdUntil: this._holdUntil }),
      load: (d) => {
        if (d && PRESETS[d.current]) this.set(d.current, { instant: true, hold: 0 });
        if (d && typeof d.wetness === 'number') this.wetness = clamp01(d.wetness);
        if (d && typeof d.holdUntil === 'number' && isFinite(d.holdUntil)) this._holdUntil = d.holdUntil;
      },
    });
    if (G.debug && G.debug.register) G.debug.register('weatherInfo', () => this.info());
  },

  start() {
    if (G.flags.weather && PRESETS[G.flags.weather]) this.set(G.flags.weather, { instant: true });
  },

  /** info() → plain snapshot of the weather state (tests / debug). */
  info() {
    return {
      current: this.current,
      from: this.from,
      blend: this.blend,
      cloudCover: this.cloudCover,
      fogDensity: this.fogDensity,
      rain: this.rainIntensity,
      snow: this.snowIntensity,
      wetness: this.wetness,
      wind: this.windSpeed,
      gust: this.gust,
      lightning: this.lightning,
      strikes: this.strikes,
      auto: this.auto,
    };
  },

  /**
   * set(name, {instant=false, hold=2, duration}) → boolean. Blends to the weather over
   * `duration` s (default `transitionSec`) or switches at once. A manual change holds the
   * automatic schedule for `hold` game hours. Unknown names return false.
   */
  set(name, opts) {
    const preset = PRESETS[name];
    if (!preset) return false;
    const o = opts || {};
    const prev = this.current;
    const hold = o.hold === undefined ? 2 : Number(o.hold) || 0;
    this._holdUntil = this._absHour() + hold;
    this._startBlend(name, o.instant ? 0 : Number(o.duration) > 0 ? Number(o.duration) : this.transitionSec);
    if (o.instant) {
      this.instantCount++;
      if (G.sky && G.sky.refreshEnvironment) G.sky.refreshEnvironment();
      if (preset.rain > 0) this.wetness = Math.max(this.wetness, preset.rain);
      else if (name === 'clear') this.wetness = 0;
    }
    if (prev !== name) {
      changeEvent.weather = name;
      changeEvent.prev = prev;
      G.events.emit('weather:change', changeEvent);
    }
    return true;
  },

  _startBlend(name, duration) {
    const preset = PRESETS[name];
    if (this.current !== name) this.from = this.current;
    this.current = name;
    for (const c of CHANNELS) {
      this._from[c] = this._val[c];
      this._to[c] = preset[c];
    }
    this._dur = duration;
    this.blend = duration > 0 ? 0 : 1;
    this._applyBlend();
  },

  _absHour() {
    const t = G.time;
    return (t.day || 1) * 24 + (t.hour || 0);
  },

  /** scheduled weather for an absolute hour (deterministic from the world seed) */
  scheduledAt(absHour) {
    const slot = Math.floor(absHour / SLOT_HOURS);
    if (absHour < 24 + 14) return 'clear'; // a sunny first morning
    const r = (hash2(slot, 7, CONFIG.WORLD_SEED | 0) >>> 0) / 4294967296;
    let acc = 0;
    let pick = 'clear';
    for (const [k, wgt] of SCHEDULE) {
      acc += wgt;
      if (r < acc) {
        pick = k;
        break;
      }
    }
    // fog only in the early morning, snow rarely and not in storms of summer nights
    const hourOfDay = absHour % 24;
    if (pick === 'fog' && (hourOfDay < 3 || hourOfDay > 10)) pick = 'cloudy';
    return pick;
  },

  _applyBlend() {
    const b = this.blend;
    const f = this._from;
    const t = this._to;
    const v = this._val;
    for (const c of CHANNELS) {
      let k = b;
      // clouds lead, precipitation follows (and stops early)
      if (c === 'rain' || c === 'snow' || c === 'bolt') k = t[c] > f[c] ? sstep(0.35, 1, b) : sstep(0, 0.55, b);
      else k = sstep(0, 1, b);
      v[c] = f[c] + (t[c] - f[c]) * k;
    }
    this.cloudCover = v.cloud;
    this.cloudDark = v.dark;
    this.cirrus = v.cirrus;
    this.fogDensity = v.fog;
    this.rainIntensity = v.rain;
    this.snowIntensity = v.snow;
    this.windBase = v.wind;
  },

  fixedUpdate(dt) {
    if (!(dt > 0)) return;
    this._t += dt;
    // automatic schedule
    if (this.auto && this._absHour() >= this._holdUntil) {
      const want = this.scheduledAt(this._absHour());
      if (want !== this.current) {
        const prev = this.current;
        this._startBlend(want, AUTO_TRANSITION);
        changeEvent.weather = want;
        changeEvent.prev = prev;
        G.events.emit('weather:change', changeEvent);
      }
    }
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / Math.max(0.01, this._dur));
      this._applyBlend();
    }
    // wetness: up in rain (~1 min to soaked), dries over a few minutes (faster in sunshine)
    const rain = this.rainIntensity;
    if (rain > 0.05) this.wetness = Math.min(1, this.wetness + (dt * (0.3 + rain)) / 55);
    else this.wetness = Math.max(0, this.wetness - (dt * (0.35 + 0.65 * (1 - this.cloudCover))) / 200);
    // wind: slowly veering direction, gusts from layered sines
    const t = this._t;
    this._windAngle += dt * 0.0025 * (1 + this.windBase * 0.08);
    const ang = this._windAngle + Math.sin(t * 0.031) * 0.35;
    this.windDir.set(Math.cos(ang), Math.sin(ang));
    const g = 0.5 + 0.5 * (Math.sin(t * 0.37) * 0.5 + Math.sin(t * 0.91 + 1.3) * 0.3 + Math.sin(t * 2.3 + 0.4) * 0.2);
    this.gust = clamp01(g * g * this._val.gust * 1.6);
    this.windSpeed = this.windBase * (1 + 0.6 * this.gust);
    // lightning
    if (this._val.bolt > 0.5) {
      this._boltTimer -= dt;
      if (this._boltTimer <= 0) {
        this._boltTimer = 4 + Math.random() * 11;
        this.strike();
      }
    }
    this._updateFlash();
    // thunder after the sound travel time
    for (let i = this._thunder.length - 1; i >= 0; i--) {
      const th = this._thunder[i];
      if (this._t >= th[0]) {
        this._thunder.splice(i, 1);
        G.audio.play('thunder', { volume: th[1], pitch: th[2] });
      }
    }
  },

  /**
   * strike({distance, dir}?) — forces a lightning strike: flash, bolt in the sky, thunder after
   * distance / 343 s. Emits `weather:lightning {dir, distance}`.
   */
  strike(opts) {
    const o = opts || {};
    const az = Math.random() * Math.PI * 2;
    const dist = Number(o.distance) > 0 ? Number(o.distance) : 700 + Math.random() * 6000;
    if (o.dir && typeof o.dir.x === 'number') this.lightningDir.copy(o.dir).normalize();
    else this.lightningDir.set(Math.cos(az), 0.12 + Math.random() * 0.25, Math.sin(az)).normalize();
    this._boltT = this._t;
    this._boltTimer = Math.max(this._boltTimer, 3); // no natural strike right after a forced one
    this._boltDist = dist;
    this._boltPending = true;
    this.strikes++;
    const vol = Math.max(0.15, Math.min(1, 1.25 - dist / 6000));
    this._thunder.push([this._t + dist / 343, vol, 0.75 + Math.random() * 0.35]);
    lightningEvent.dir = this.lightningDir;
    lightningEvent.distance = dist;
    G.events.emit('weather:lightning', lightningEvent);
    this._updateFlash();
  },

  _updateFlash() {
    const e = this._t - this._boltT;
    let f = 0;
    if (e >= 0 && e < 1.2) {
      // a few flickering return strokes
      f = Math.exp(-e / 0.07) + 0.65 * Math.exp(-Math.max(0, e - 0.13) / 0.06) * (e > 0.13 ? 1 : 0) + 0.85 * Math.exp(-Math.max(0, e - 0.32) / 0.09) * (e > 0.32 ? 1 : 0);
      f *= Math.max(0.35, 1.2 - (this._boltDist || 3000) / 7000);
    }
    this.lightning = clamp01(f);
  },

  // ---- visuals ----------------------------------------------------------------------------------

  _buildPrecip() {
    const qi = Math.max(0, Math.min(3, G.quality.get('cloudQuality') | 0));
    const maxN = Math.max(RAIN_MAX[3], SNOW_MAX[3]);
    const make = (count, snow) => {
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(makeQuad(), 3));
      geo.setIndex([0, 1, 2, 2, 1, 3]);
      const off = new Float32Array(count * 4);
      let s = snow ? 98765 : 1234567;
      const rnd = () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
      };
      for (let i = 0; i < count; i++) {
        off[i * 4] = rnd() * BOX;
        off[i * 4 + 1] = rnd() * BOX_H;
        off[i * 4 + 2] = rnd() * BOX;
        off[i * 4 + 3] = rnd();
      }
      geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
      geo.instanceCount = 0;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uCam: { value: new THREE.Vector3() },
          uOff: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
          uVel: { value: new THREE.Vector3(0, -9, 0) },
          uCamVel: { value: new THREE.Vector3() },
          uP: { value: new THREE.Vector4(snow ? 0 : 0.07, snow ? 0.05 : 0.014, 0.002, snow ? 1 : 0) },
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(1, 1, 1) },
          uOpacity: { value: 0 },
        },
        vertexShader: PRECIP_VERT,
        fragmentShader: PRECIP_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = snow ? 'snow' : 'rain';
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 900;
      mesh.layers.set(G.config.LAYER_FX);
      G.scene.add(mesh);
      return mesh;
    };
    this._rain = make(maxN, false);
    this._snow = make(maxN, true);
    // splash ripples
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    geo.setIndex([0, 2, 1, 1, 2, 3]);
    this._splashData = new Float32Array(SPLASH_N * 4).fill(-1e4);
    const attr = new THREE.InstancedBufferAttribute(this._splashData, 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSplash', attr);
    geo.instanceCount = SPLASH_N;
    const smat = new THREE.ShaderMaterial({
      uniforms: { uNow: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) }, uOpacity: { value: 0 } },
      vertexShader: SPLASH_VERT,
      fragmentShader: SPLASH_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const splash = new THREE.Mesh(geo, smat);
    splash.name = 'rain_splash';
    splash.frustumCulled = false;
    splash.visible = false;
    splash.renderOrder = 899;
    splash.layers.set(G.config.LAYER_FX);
    G.scene.add(splash);
    this._splash = splash;
    this._splashNext = 0;
    this._splashAcc = 0;
    this._qi = qi;
    this._applyQualityCounts();
  },

  _applyQualityCounts() {
    const qi = Math.max(0, Math.min(3, G.quality.get('cloudQuality') | 0));
    this._qi = qi;
    this._rainMax = RAIN_MAX[qi];
    this._snowMax = SNOW_MAX[qi];
  },

  _buildBolt() {
    const SEG = 26;
    const BR = 10;
    const pts = (SEG + 1 + 2 * (BR + 1)) * 2;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(pts * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const idx = [];
    const strip = (start, n) => {
      for (let i = 0; i < n; i++) {
        const a = (start + i) * 2;
        idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
    };
    strip(0, SEG);
    strip(SEG + 1, BR);
    strip(SEG + 1 + BR + 1, BR);
    geo.setIndex(idx);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 7.5, 10), transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    mat.toneMapped = false;
    const bolt = new THREE.Mesh(geo, mat);
    bolt.name = 'lightning_bolt';
    bolt.frustumCulled = false;
    bolt.visible = false;
    bolt.renderOrder = 950;
    G.scene.add(bolt);
    this._bolt = bolt;
    this._boltSeg = SEG;
    this._boltBr = BR;
  },

  /** lays the bolt ribbon out towards lightningDir at the strike distance, facing the camera */
  _layoutBolt(camPos) {
    const geo = this._bolt.geometry;
    const pos = geo.attributes.position.array;
    const d = this.lightningDir;
    const dist = Math.min(this._boltDist || 3000, 6500);
    const hx = d.x / Math.hypot(d.x, d.z);
    const hz = d.z / Math.hypot(d.x, d.z);
    const gx = camPos.x + hx * dist;
    const gz = camPos.z + hz * dist;
    const top = 1150;
    const w = Math.max(3, dist * 0.0028);
    // side vector (perpendicular to the view direction, horizontal)
    const sx = -hz;
    const sz = hx;
    let k = 0;
    const SEG = this._boltSeg;
    let x = gx + (Math.random() - 0.5) * 200;
    let z = gz + (Math.random() - 0.5) * 200;
    const main = [];
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG;
      const y = top * (1 - t);
      x += (Math.random() - 0.5) * 95;
      z += (Math.random() - 0.5) * 40;
      main.push(x, y, z);
      const ww = w * (1.2 - 0.6 * t);
      pos[k++] = x - sx * ww;
      pos[k++] = y;
      pos[k++] = z - sz * ww;
      pos[k++] = x + sx * ww;
      pos[k++] = y;
      pos[k++] = z + sz * ww;
    }
    for (let b = 0; b < 2; b++) {
      const si = 3 + Math.floor(Math.random() * (SEG * 0.5));
      let bx = main[si * 3];
      let by = main[si * 3 + 1];
      let bz = main[si * 3 + 2];
      const dir = Math.random() < 0.5 ? -1 : 1;
      for (let i = 0; i <= this._boltBr; i++) {
        bx += dir * (25 + Math.random() * 45);
        by -= 30 + Math.random() * 40;
        bz += (Math.random() - 0.5) * 30;
        const ww = w * 0.55 * (1 - i / (this._boltBr + 1));
        pos[k++] = bx - sx * ww;
        pos[k++] = by;
        pos[k++] = bz - sz * ww;
        pos[k++] = bx + sx * ww;
        pos[k++] = by;
        pos[k++] = bz + sz * ww;
      }
    }
    geo.attributes.position.needsUpdate = true;
  },

  update(dt) {
    // camera-local precipitation: rain turns to snow above the snow line
    const cam = G.camera;
    const camY = cam ? cam.position.y : 0;
    const snowK = sstep(this.snowLine - 60, this.snowLine + 60, camY);
    const r = this.rainIntensity;
    this.precipRain = r * (1 - snowK);
    this.precipSnow = Math.min(1, this.snowIntensity + r * snowK * 0.8);
    // accumulate the fall offsets (wrapped by the box: continuous in the shader's mod)
    if (dt > 0) {
      const wx = this.windDir.x * this.windSpeed;
      const wz = this.windDir.y * this.windSpeed;
      for (let c = 0; c < 3; c++) {
        const o = this._off[c];
        o[0] = wrap(o[0] + wx * 0.45 * SPEED[c] * dt, BOX);
        o[1] = wrap(o[1] - 9.5 * SPEED[c] * dt, BOX_H);
        o[2] = wrap(o[2] + wz * 0.45 * SPEED[c] * dt, BOX);
      }
      this._soff = this._soff || [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
      for (let c = 0; c < 3; c++) {
        const o = this._soff[c];
        o[0] = wrap(o[0] + wx * 0.6 * SPEED[c] * dt, BOX);
        o[1] = wrap(o[1] - 1.25 * SPEED[c] * dt, BOX_H);
        o[2] = wrap(o[2] + wz * 0.6 * SPEED[c] * dt, BOX);
      }
    }
    this._updateAudio(dt);
  },

  _beforeRender(ctx) {
    const cam = ctx.camera;
    const rain = this._rain;
    const snow = this._snow;
    const camPos = cam.getWorldPosition(_cp);
    // camera velocity (smoothed) for correct streak directions while moving
    const rdt = Math.max(1 / 240, Math.min(0.25, ctx.dt || 1 / 60));
    if (Number.isFinite(this._camPrev.x)) {
      _cv.subVectors(camPos, this._camPrev).divideScalar(rdt);
      if (_cv.lengthSq() > 120 * 120) _cv.set(0, 0, 0); // teleport / cut
      this._camVel.lerp(_cv, 0.35);
    }
    this._camPrev.copy(camPos);
    const sky = G.sky;
    const amb = sky && sky.ambientColor ? sky.ambientColor : _white;
    const flash = this.lightning;
    const under = G.water && G.water.cameraUnderwater;
    // colour: drops refract the bright horizon / sky (brighter than the scene behind them)
    _col.copy(amb).multiplyScalar(0.6);
    if (sky && sky.horizonColor) _col.lerp(sky.horizonColor, 0.6);
    _col.r += 0.02 + flash * 0.6;
    _col.g += 0.022 + flash * 0.62;
    _col.b += 0.026 + flash * 0.7;
    const pxScale = (2 * Math.tan(((cam.fov || 70) * Math.PI) / 360)) / Math.max(1, ctx.height || 844);
    const t = G.time.now % 628.3;
    const inside = this._isIndoors();
    const pr = under || inside ? 0 : this.precipRain;
    const ps = under || inside ? 0 : this.precipSnow;
    rain.visible = pr > 0.01;
    snow.visible = ps > 0.01;
    if (rain.visible) {
      const u = rain.material.uniforms;
      u.uCam.value.copy(camPos);
      for (let c = 0; c < 3; c++) u.uOff.value[c].set(this._off[c][0], this._off[c][1], this._off[c][2]);
      u.uVel.value.set(this.windDir.x * this.windSpeed * 0.45, -9.5, this.windDir.y * this.windSpeed * 0.45);
      u.uCamVel.value.copy(this._camVel);
      u.uP.value.z = pxScale;
      u.uTime.value = t;
      u.uColor.value.copy(_col).multiplyScalar(1.9);
      u.uOpacity.value = 0.4 + 0.25 * pr;
      rain.geometry.instanceCount = Math.round(this._rainMax * Math.min(1, pr * 1.1));
    }
    if (snow.visible) {
      const u = snow.material.uniforms;
      u.uCam.value.copy(camPos);
      for (let c = 0; c < 3; c++) u.uOff.value[c].set(this._soff[c][0], this._soff[c][1], this._soff[c][2]);
      u.uP.value.z = pxScale;
      u.uTime.value = t;
      u.uColor.value.copy(_col).multiplyScalar(2.2);
      u.uColor.value.r += 0.06;
      u.uColor.value.g += 0.06;
      u.uColor.value.b += 0.07;
      u.uOpacity.value = 0.75 + 0.25 * ps;
      snow.geometry.instanceCount = Math.round(this._snowMax * Math.min(1, ps * 1.1));
    }
    // splash ripples near the camera
    const splash = this._splash;
    splash.visible = pr > 0.05 && camPos.y < 400;
    if (splash.visible) {
      const now = G.time.now;
      this._splashAcc += Math.min(0.25, ctx.dt || 1 / 60) * 150 * pr;
      const data = this._splashData;
      let changed = false;
      const world = G.world;
      cam.getWorldDirection(_fw);
      while (this._splashAcc >= 1) {
        this._splashAcc -= 1;
        const i = this._splashNext;
        this._splashNext = (i + 1) % SPLASH_N;
        const a = Math.random() * Math.PI * 2;
        const rr = 2 + Math.sqrt(Math.random()) * 14;
        const x = camPos.x + Math.cos(a) * rr + _fw.x * 6;
        const z = camPos.z + Math.sin(a) * rr + _fw.z * 6;
        let y = world && world.groundAt ? world.groundAt(x, z) : 0;
        if (!Number.isFinite(y)) y = 0;
        if (y < 0) y = 0;
        data[i * 4] = x;
        data[i * 4 + 1] = y;
        data[i * 4 + 2] = z;
        data[i * 4 + 3] = now - Math.random() * 0.05;
        changed = true;
      }
      if (changed) splash.geometry.attributes.aSplash.needsUpdate = true;
      const su = splash.material.uniforms;
      su.uNow.value = now;
      su.uColor.value.copy(_col).multiplyScalar(1.6);
      su.uOpacity.value = 0.35 + 0.3 * pr;
    }
    // lightning bolt
    const bolt = this._bolt;
    const e = this._t - this._boltT;
    if (this._boltPending && e < 0.45) {
      this._boltPending = false;
      this._layoutBolt(camPos);
    }
    bolt.visible = e >= 0 && e < 0.45 && !under;
    if (bolt.visible) bolt.material.opacity = clamp01(this.lightning * 1.4);
  },

  _resetLoops() {
    for (const k in this._loops) {
      const h = this._loops[k];
      if (h && h.stop) h.stop(0.2);
      this._loops[k] = null;
    }
  },

  /** rain streak instances drawn this frame (0 when hidden: indoors, underwater, dry) */
  get visibleRain() {
    return this._rain && this._rain.visible ? this._rain.geometry.instanceCount : 0;
  },

  /** snow flake instances drawn this frame */
  get visibleSnow() {
    return this._snow && this._snow.visible ? this._snow.geometry.instanceCount : 0;
  },

  /** event flag, with the interiors module's own state as the source of truth when present */
  _isIndoors() {
    const I = G.interiors;
    if (I) {
      try {
        const v = I.isIndoors;
        if (typeof v === 'boolean') return v;
      } catch (_) {
        /* fall back to the event flag */
      }
    }
    return this.indoors;
  },

  _updateAudio(dt) {
    const audio = G.audio;
    if (!audio || !audio.play) return;
    const camY = G.camera ? G.camera.position.y : 0;
    const under = G.water && G.water.cameraUnderwater ? 1 : 0;
    const rainVol = clamp01(this.precipRain * 1.1) * (1 - under) * (this._isIndoors() ? 0.35 : 1) * 0.9;
    const windVol = clamp01((this.windSpeed - 2) / 16 + this.gust * 0.25 + Math.max(0, camY - 80) / 600) * (1 - under) * 0.7;
    this._loopCheck -= dt > 0 ? dt : 0.016;
    if (this._loopCheck <= 0) {
      this._loopCheck = 1;
      if (!audio.unlocked) {
        this._resetLoops();
        return;
      }
      if (!this._loops.rain && rainVol > 0.02) this._loops.rain = audio.play('rain', { loop: true, volume: 0, bus: 'ambient' });
      if (!this._loops.wind && windVol > 0.02) this._loops.wind = audio.play('wind', { loop: true, volume: 0, bus: 'ambient' });
    }
    const lr = this._loops.rain;
    if (lr && lr.setVolume) lr.setVolume(rainVol);
    const lw = this._loops.wind;
    if (lw && lw.setVolume) lw.setVolume(windVol);
  },
});

function wrap(v, m) {
  v %= m;
  return v < 0 ? v + m : v;
}

const _cp = new THREE.Vector3();
const _cv = new THREE.Vector3();
const _fw = new THREE.Vector3();
const _col = new THREE.Color();
const _white = new THREE.Color(1, 1, 1);

export default weather;
