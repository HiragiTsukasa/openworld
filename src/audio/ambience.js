// MUGEN CITY — ambience manager: crossfading environmental beds + sparse one-shot events.
//
// Every ~0.5 s the listener's surroundings are sampled (G.world.biomeAt / districtAt / isWater
// ring for the coast, height above ground, G.time.hour, G.weather, G.water.cameraUnderwater,
// the player's vehicle + camera mode) into `audio.env`; bed target volumes follow from it and the
// actual volumes glide towards them (slow crossfades). Beds: city hum, suburb quiet, forest
// leaves + birds, summer cicadas (day), higurashi (dusk), night crickets, frogs (wet / farm
// nights), ocean waves (coast), mountain wind, underwater. One-shots: far horns / sirens (city),
// birds, crows (dawn / dusk), seagulls (coast), dogs (residential), cows (farms). Rain and
// weather wind loops are played by G.weather on the same ambient bus.

import { G } from '../core/game.js';

const BEDS = ['city', '_suburb', 'forest', '_cicada', '_higurashi', 'night', '_frogs', 'ocean', 'wind', '_underwater'];
const BED_GAIN = { city: 0.55, _suburb: 0.45, forest: 0.5, _cicada: 0.32, _higurashi: 0.3, night: 0.42, _frogs: 0.35, ocean: 0.75, wind: 0.35, _underwater: 0.8 };
const CLOSED = { car: 1, truck: 1, bus: 1, tank: 1, heli: 1, plane: 1, special: 1 };
const RING = 8;

function smooth01(x) {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
}

export class Ambience {
  constructor(audio) {
    this.audio = audio;
    this.target = {};
    this.level = {};
    this.snd = {};
    this.quiet = {};
    for (const b of BEDS) {
      this.target[b] = 0;
      this.level[b] = 0;
      this.quiet[b] = 0;
      this.snd[b] = null;
    }
    this.env = {
      biome: 'urban', density: 0.5, coast: 0, hour: 12, night: 0, rain: 0, height: 0, underwater: false, interior: 0,
      urban: 0, suburb: 0, nature: 0, wet: 0, farm: 0, mountain: 0,
    };
    audio.env = this.env;
    this._t = 0;
    this._shotT = 4;
    this.enabled = true;
    this.events = 0;
  }

  info() {
    const lv = {};
    for (const b of BEDS) if (this.level[b] > 0.005) lv[b] = +this.level[b].toFixed(2);
    return { env: Object.assign({}, this.env), levels: lv, events: this.events };
  }

  /** sample the world around the listener (cheap: ≤ 12 world queries every 0.5 s) */
  sample() {
    const e = this.env;
    const cam = G.camera;
    const W = G.world;
    const x = cam ? cam.position.x : 0;
    const y = cam ? cam.position.y : 0;
    const z = cam ? cam.position.z : 0;
    let biome = 'urban';
    let density = 0.3;
    let dType = '';
    try {
      if (W && W.biomeAt) biome = W.biomeAt(x, z) || 'urban';
      const d = W && W.districtAt ? W.districtAt(x, z) : null;
      if (d) {
        density = typeof d.density === 'number' ? d.density : 0.5;
        dType = String(d.type || d.id || '');
      } else density = biome === 'urban' ? 0.6 : biome === 'suburb' ? 0.35 : 0.05;
    } catch (_) {
      /* world not ready */
    }
    e.biome = biome;
    e.density = density;
    // coast: fraction of a ring that is water (+ standing over water)
    let wet = 0;
    try {
      if (W && W.isWater) {
        const r = 70 + Math.min(200, Math.max(0, y) * 0.6);
        for (let i = 0; i < RING; i++) {
          const a = (i / RING) * Math.PI * 2;
          if (W.isWater(x + Math.cos(a) * r, z + Math.sin(a) * r)) wet++;
        }
        if (W.isWater(x, z)) wet += 2;
      }
    } catch (_) {
      wet = 0;
    }
    e.coast = Math.min(1, wet / (RING * 0.5));
    let ground = 0;
    try {
      ground = W && W.heightAt ? W.heightAt(x, z) : 0;
      if (!(ground === ground)) ground = 0;
    } catch (_) {
      ground = 0;
    }
    e.height = Math.max(0, y - Math.max(0, ground));
    const hour = G.time && typeof G.time.hour === 'number' ? G.time.hour : 12;
    e.hour = hour;
    // night 0..1 (dusk 18.3..19.6, dawn 4.6..5.8)
    e.night = hour >= 12 ? smooth01((hour - 18.3) / 1.3) : 1 - smooth01((hour - 4.6) / 1.2);
    const wx = G.weather;
    e.rain = wx && typeof wx.precipRain === 'number' ? wx.precipRain : 0;
    e.underwater = !!(G.water && G.water.cameraUnderwater);
    // interior muffling: closed vehicle → 1 (chase cam), 2 (first person)
    let interior = 0;
    const p = G.player;
    const v = p && p.vehicle;
    if (v && v.def && CLOSED[v.def.class] && !(v.def.flags && v.def.flags.open)) {
      const mode = G.cameraRig && G.cameraRig.mode;
      interior = mode === 'first' ? 2 : 1;
    }
    e.interior = interior;
    // area mix
    const urbanB = biome === 'urban' || biome === 'industrial' || biome === 'airport';
    const residential = /resid|house|suburb|hills|oldtown|old/.test(dType);
    e.urban = urbanB ? Math.max(0.35, Math.min(1, density * 1.3)) * (residential ? 0.6 : 1) : biome === 'suburb' ? 0.25 : 0;
    e.suburb = biome === 'suburb' || biome === 'park' || residential ? 1 : biome === 'farmland' ? 0.4 : 0;
    e.nature = biome === 'forest' || biome === 'mountain' || biome === 'park' || biome === 'wetland' ? 1 : biome === 'farmland' || biome === 'suburb' ? 0.5 : biome === 'snow' || biome === 'desert' ? 0.2 : 0;
    e.wet = biome === 'wetland' ? 1 : biome === 'farmland' ? 0.7 : 0;
    e.farm = biome === 'farmland' ? 1 : 0;
    e.mountain = biome === 'mountain' || biome === 'snow' ? 1 : smooth01((y - 150) / 300);
  }

  computeTargets() {
    const e = this.env;
    const T = this.target;
    const day = 1 - e.night;
    const dry = 1 - Math.min(1, e.rain * 1.2);
    // high above ground the ground layers fade (flying)
    const lift = 1 - smooth01((e.height - 25) / 160);
    const hour = e.hour;
    const dusk = hour > 16.8 && hour < 19.4 ? Math.sin(((hour - 16.8) / 2.6) * Math.PI) : 0;
    const summerDay = hour > 8.5 && hour < 17.5 ? 1 : hour > 7 && hour <= 8.5 ? (hour - 7) / 1.5 : hour >= 17.5 && hour < 18.5 ? 1 - (hour - 17.5) : 0;
    T.city = e.urban * (0.75 + 0.25 * day) * lift;
    T._suburb = Math.max(e.suburb * 0.7, e.urban * 0.25) * lift;
    T.forest = e.nature * (0.45 + 0.55 * day) * (0.5 + 0.5 * dry) * lift;
    T._cicada = Math.max(e.nature, e.suburb * 0.6) * summerDay * dry * lift;
    T._higurashi = Math.max(e.nature, e.suburb * 0.5) * dusk * dry * lift;
    T.night = e.night * Math.max(e.nature, e.suburb * 0.8, e.urban * 0.12) * (1 - 0.7 * e.rain) * lift;
    T._frogs = e.night * Math.max(e.wet, e.coast * 0.2 * e.nature) * (0.6 + 0.4 * e.rain) * lift;
    T.ocean = e.coast * (1 - smooth01((e.height - 60) / 300));
    T.wind = Math.max(e.mountain * 0.8, smooth01((e.height - 40) / 250) * 0.6);
    const uw = e.underwater ? 1 : 0;
    for (const b of BEDS) T[b] *= 1 - uw;
    T._underwater = uw;
  }

  update(dt) {
    const a = this.audio;
    if (!this.enabled || !a.ctx) return;
    this._t -= dt;
    if (this._t <= 0) {
      this._t = 0.5;
      this.sample();
      this.computeTargets();
    }
    const T = this.target;
    for (let i = 0; i < BEDS.length; i++) {
      const b = BEDS[i];
      const tgt = T[b] || 0;
      // crossfade speed: ~2.5 s, faster when diving / surfacing
      const rate = b === '_underwater' || this.env.underwater ? 3 : 0.4;
      let lv = this.level[b];
      lv += (tgt - lv) * Math.min(1, dt * rate);
      if (Math.abs(tgt - lv) < 0.001) lv = tgt;
      this.level[b] = lv;
      let s = this.snd[b];
      if (lv > 0.01) {
        if (!s || !s.playing) s = this.snd[b] = a.play(b, { loop: true, volume: 0, bus: 'ambient' });
        s.setVolume(lv * (BED_GAIN[b] || 0.5));
        this.quiet[b] = 0;
      } else if (s) {
        s.setVolume(0);
        this.quiet[b] += dt;
        if (this.quiet[b] > 4) {
          s.stop(0.3);
          this.snd[b] = null;
        }
      }
    }
    this._events(dt);
  }

  _events(dt) {
    this._shotT -= dt;
    if (this._shotT > 0) return;
    const e = this.env;
    this._shotT = 2.5 + Math.random() * 5;
    if (e.underwater || e.height > 120) return;
    const day = 1 - e.night;
    const dry = 1 - Math.min(1, e.rain * 1.3);
    const hour = e.hour;
    const twilight = (hour > 5 && hour < 7.5) || (hour > 16.5 && hour < 19) ? 1 : 0;
    // weighted pick
    const opts = [
      ['_horn_far', e.urban * 0.9 * (0.4 + 0.6 * day), 0.16, 700],
      ['_siren_far', e.urban * 0.12, 0.12, 900],
      ['bird', (e.nature + e.suburb * 0.6) * day * dry * 1.2, 0.18, 3500],
      ['crow', (e.urban * 0.5 + e.suburb + e.nature * 0.4) * (0.15 + twilight) * dry * 0.5, 0.2, 2200],
      ['seagull', e.coast * day * dry * 0.9, 0.22, 3000],
      ['dog', e.suburb * 0.35, 0.14, 1600],
      ['cow', e.farm * day * 0.4, 0.2, 1400],
    ];
    let sum = 0;
    for (const o of opts) sum += o[1];
    if (sum < 0.05) return;
    let r = Math.random() * sum;
    for (const o of opts) {
      r -= o[1];
      if (r > 0) continue;
      const far = Math.random();
      this.audio.play(o[0], {
        bus: 'ambient',
        volume: o[2] * (0.5 + 0.5 * (1 - far)) * (e.interior ? 0.6 : 1),
        pan: Math.random() * 1.6 - 0.8,
        lowpass: o[3] * (1.6 - far),
      });
      this.events++;
      break;
    }
  }
}
