// MUGEN CITY — real-time engine sound synthesis (WebAudio node graphs driven by rpm / load).
//
// `EngineVoice` is one physical voice: harmonic oscillator stacks built from PeriodicWaves (a
// "firing" wave at the cylinder firing frequency and a "cycle" wave at the full engine cycle that
// carries the lumpy sub-harmonics), intake / exhaust noise bands, optional turbo whistle, gear /
// motor whine, road (tyre) noise, rotor chop (helicopters), turbine whine + roar (jets), propeller
// buzz, track clatter (tanks) and water wash (boats) — all through a soft saturator, a load
// dependent lowpass and an exhaust resonance. audio.js owns the logical handles and assigns these
// voices to the nearest few. Parameters are smoothed with setTargetAtTime.

import { rng, hash } from './dsp.js';

/**
 * Engine profiles. rpm absolute; cyl cylinders; two: two-stroke; lope 0..1 uneven-firing
 * sub-harmonics; res exhaust resonance Hz; bright lowpass base Hz; drive saturation; noise intake
 * noise amount; turbo whistle amount; whine [ratio of firing freq, amount]; diesel clatter; road
 * tyre noise; water wash; vol overall.
 */
export const ENGINE_PROFILES = {
  kei: { cyl: 3, idle: 950, red: 7600, lope: 0.18, res: 520, bright: 1500, drive: 1.6, noise: 0.18, road: 1, vol: 0.75 },
  i4: { cyl: 4, idle: 800, red: 6800, lope: 0.12, res: 380, bright: 1300, drive: 1.7, noise: 0.15, road: 1, vol: 0.8 },
  i4turbo: { cyl: 4, idle: 900, red: 7400, lope: 0.14, res: 330, bright: 1700, drive: 2.2, noise: 0.2, turbo: 0.12, road: 1, vol: 0.9, pops: 1 },
  v6: { cyl: 6, idle: 750, red: 7000, lope: 0.16, res: 300, bright: 1500, drive: 2, noise: 0.16, road: 1, vol: 0.9 },
  v8: { cyl: 8, idle: 680, red: 6600, lope: 0.55, res: 210, bright: 1100, drive: 2.8, noise: 0.15, road: 1, vol: 1, pops: 1 },
  v12: { cyl: 12, idle: 950, red: 8800, lope: 0.06, res: 520, bright: 2600, drive: 2.2, noise: 0.18, road: 1, vol: 0.95, pops: 1 },
  diesel: { cyl: 4, idle: 750, red: 4600, lope: 0.2, res: 260, bright: 1000, drive: 1.8, noise: 0.12, clatter: 0.5, turbo: 0.05, road: 1, vol: 0.85 },
  truck: { cyl: 6, idle: 600, red: 2600, lope: 0.25, res: 170, bright: 800, drive: 2.2, noise: 0.15, clatter: 0.45, turbo: 0.1, road: 1.3, vol: 1 },
  bus: { cyl: 6, idle: 620, red: 2800, lope: 0.2, res: 190, bright: 850, drive: 2, noise: 0.15, clatter: 0.35, turbo: 0.06, road: 1.3, vol: 0.95 },
  tractor: { cyl: 3, idle: 700, red: 2400, lope: 0.45, res: 160, bright: 700, drive: 2.4, noise: 0.12, clatter: 0.6, road: 0.6, vol: 0.95 },
  moto: { cyl: 4, idle: 1300, red: 13000, lope: 0.12, res: 650, bright: 2600, drive: 2.4, noise: 0.22, road: 0.6, vol: 0.9, pops: 1 },
  single: { cyl: 1, idle: 1400, red: 9500, lope: 0.5, res: 420, bright: 1700, drive: 2.6, noise: 0.25, road: 0.6, vol: 0.85 },
  scooter: { cyl: 1, two: 1, idle: 1900, red: 8600, lope: 0.3, res: 900, bright: 2400, drive: 2.2, noise: 0.3, whine: [0.5, 0.05], road: 0.5, vol: 0.7 },
  kart: { cyl: 1, two: 1, idle: 1800, red: 11000, lope: 0.3, res: 700, bright: 2600, drive: 2.6, noise: 0.3, road: 0.5, vol: 0.8 },
  outboard: { cyl: 2, two: 1, idle: 900, red: 6000, lope: 0.3, res: 500, bright: 1600, drive: 2.4, noise: 0.25, water: 1, vol: 0.85 },
  jetski: { cyl: 3, two: 1, idle: 1200, red: 7200, lope: 0.2, res: 600, bright: 1900, drive: 2.2, noise: 0.25, whine: [2.5, 0.05], water: 1, vol: 0.85 },
  marine: { cyl: 6, idle: 600, red: 3200, lope: 0.25, res: 180, bright: 850, drive: 2, noise: 0.12, clatter: 0.3, water: 1.2, vol: 1 },
  tank: { cyl: 12, idle: 600, red: 2700, lope: 0.3, res: 150, bright: 750, drive: 2.6, noise: 0.15, clatter: 0.3, turbo: 0.05, tracks: 1, vol: 1.1 },
  prop: { cyl: 6, idle: 700, red: 2700, lope: 0.3, res: 240, bright: 1100, drive: 2.2, noise: 0.12, prop: 1, vol: 1 },
  electric: { special: 'electric', road: 1, vol: 0.7 },
  heli: { special: 'heli', vol: 1.1 },
  jet: { special: 'jet', vol: 1.1 },
  hover: { special: 'hover', vol: 0.75 },
  ufo: { special: 'ufo', vol: 0.8 },
  none: { special: 'none', vol: 0 },
};

const ALIAS = {
  car_small: 'kei', car: 'i4', car_sport: 'i4turbo', sport: 'i4turbo', diesel_truck: 'truck', bike: 'moto', motorcycle: 'moto',
  boat: 'outboard', plane: 'prop', helicopter: 'heli', bicycle: 'none', special: 'hover', v10: 'v12', supercar: 'v12', muscle: 'v8',
  van: 'diesel', truck: 'truck', semi: 'truck', aircraft: 'prop', ship: 'marine', dirt_bike: 'single', go_kart: 'kart',
};

/** resolveEngineKind(kind) → profile key (unknown → 'i4') */
export function resolveEngineKind(kind) {
  const k = String(kind || 'i4');
  if (ENGINE_PROFILES[k]) return k;
  if (ALIAS[k]) return ALIAS[k];
  return 'i4';
}

const waveCache = new WeakMap();
function waves(ctx, key, p) {
  let m = waveCache.get(ctx);
  if (!m) waveCache.set(ctx, (m = new Map()));
  let w = m.get(key);
  if (w) return w;
  const r = rng(hash(key, 77));
  // firing wave: rich decaying harmonic stack with a little randomness per engine type
  const NF = 40;
  const fr = new Float32Array(NF + 1);
  const fi = new Float32Array(NF + 1);
  for (let k = 1; k <= NF; k++) {
    const a = Math.pow(k, -0.85) * (0.7 + 0.6 * r()) * (k === 2 ? 1.2 : 1);
    const ph = r() * Math.PI * 2;
    fr[k] = a * Math.cos(ph);
    fi[k] = a * Math.sin(ph);
  }
  // cycle wave: sub-firing orders = uneven firing / lope
  const cyl = p.cyl || 4;
  const NC = Math.max(16, cyl * 3);
  const cr = new Float32Array(NC + 1);
  const ci = new Float32Array(NC + 1);
  for (let k = 1; k <= NC; k++) {
    const firing = k % cyl === 0;
    let a = firing ? 0.15 / (k / cyl) : (0.4 + 0.6 * r()) / (1 + Math.abs(k - cyl * 0.5) * 0.35);
    if (key === 'v8' && (k === 4 || k === 2 || k === 12)) a *= 2.2; // cross-plane burble
    const ph = r() * Math.PI * 2;
    cr[k] = a * Math.cos(ph);
    ci[k] = a * Math.sin(ph);
  }
  // sharp pulse (rotor slap / prop blade pass)
  const NP = 32;
  const pr = new Float32Array(NP + 1);
  const pi = new Float32Array(NP + 1);
  for (let k = 1; k <= NP; k++) pr[k] = Math.pow(0.9, k) * (k % 2 ? 1 : 0.7);
  w = {
    fire: ctx.createPeriodicWave(fr, fi),
    cycle: ctx.createPeriodicWave(cr, ci),
    pulse: ctx.createPeriodicWave(pr, pi),
  };
  m.set(key, w);
  return w;
}

const curveCache = new Map();
function shaperCurve(drive) {
  const k = Math.round(drive * 10) / 10;
  let c = curveCache.get(k);
  if (c) return c;
  const n = 1024;
  c = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * k) / norm;
  }
  curveCache.set(k, c);
  return c;
}

const TAU_P = 0.045; // parameter smoothing (s)

function setT(param, v, t, tau) {
  if (!(v === v)) return;
  param.setTargetAtTime(v, t, tau || TAU_P);
}

/**
 * EngineVoice(ctx, out, kind, shared) — shared: {noise: AudioBuffer (2 s white, looping),
 * tracks: AudioBuffer | null}. out: destination node (the spatial chain input).
 */
export class EngineVoice {
  constructor(ctx, out, kind, shared) {
    this.ctx = ctx;
    this.kind = resolveEngineKind(kind);
    const p = (this.p = ENGINE_PROFILES[this.kind]);
    this.nodes = [];
    this.sources = [];
    const t = ctx.currentTime;
    const N = (node) => {
      this.nodes.push(node);
      return node;
    };
    const gainN = (v) => {
      const g = N(ctx.createGain());
      g.gain.value = v;
      return g;
    };
    const filt = (type, f, q) => {
      const b = N(ctx.createBiquadFilter());
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q === undefined ? 0.7 : q;
      return b;
    };
    const oscN = (type, f, wave) => {
      const o = N(ctx.createOscillator());
      if (wave) o.setPeriodicWave(wave);
      else o.type = type;
      o.frequency.value = f;
      this.sources.push(o);
      return o;
    };
    const noiseN = (buf, rate) => {
      const s = N(ctx.createBufferSource());
      s.buffer = buf;
      s.loop = true;
      s.playbackRate.value = rate || 1;
      this.sources.push(s);
      return s;
    };
    // output gain (fade in / out + profile volume)
    this.out = gainN(0);
    this.out.connect(out);
    setT(this.out.gain, p.vol, t, 0.08);
    this.sum = gainN(1);
    const sp = p.special;
    if (!sp) {
      const w = waves(ctx, this.kind, p);
      this.oFire = oscN('sine', 50, w.fire);
      this.oCyc = oscN('sine', 12, w.cycle);
      this.gFire = gainN(0.5);
      this.gCyc = gainN(0.2);
      this.oFire.connect(this.gFire).connect(this.sum);
      this.oCyc.connect(this.gCyc).connect(this.sum);
      // intake / exhaust noise
      this.nSrc = noiseN(shared.noise, 1);
      this.nBp = filt('bandpass', 1200, 0.9);
      this.gNoise = gainN(0);
      this.nSrc.connect(this.nBp).connect(this.gNoise).connect(this.sum);
      if (p.clatter) {
        // diesel clatter: noise burst train at the firing rate (AM by the pulse wave)
        this.clSrc = noiseN(shared.noise, 1.37);
        this.clHp = filt('highpass', 2500, 0.7);
        this.clAm = gainN(0);
        this.oClat = oscN('sine', 30, w.pulse);
        this.gClatDepth = gainN(p.clatter * 0.5);
        this.oClat.connect(this.gClatDepth).connect(this.clAm.gain);
        this.clSrc.connect(this.clHp).connect(this.clAm).connect(this.sum);
      }
      if (p.turbo) {
        this.oTurbo = oscN('sine', 3000);
        this.gTurbo = gainN(0);
        this.oTurbo.connect(this.gTurbo).connect(this.sum);
      }
      if (p.whine) {
        this.oWhine = oscN('triangle', 400);
        this.gWhine = gainN(0);
        this.oWhine.connect(this.gWhine).connect(this.sum);
      }
      if (p.prop) {
        this.oProp = oscN('sine', 60, w.pulse);
        this.propLp = filt('lowpass', 900, 0.8);
        this.gProp = gainN(0);
        this.oProp.connect(this.propLp).connect(this.gProp).connect(this.out);
      }
      this.shaper = N(ctx.createWaveShaper());
      this.shaper.curve = shaperCurve(p.drive || 2);
      this.shaper.oversample = 'none';
      this.lpf = filt('lowpass', p.bright, 0.8);
      this.res = N(ctx.createBiquadFilter());
      this.res.type = 'peaking';
      this.res.frequency.value = p.res;
      this.res.Q.value = 1.4;
      this.res.gain.value = 7;
      this.pre = gainN(0.55);
      this.sum.connect(this.pre).connect(this.shaper).connect(this.lpf).connect(this.res).connect(this.out);
    } else if (sp === 'heli') {
      const w = waves(ctx, 'heli', { cyl: 4 });
      // rotor wash: noise AM'd by the blade-pass pulse
      this.nSrc = noiseN(shared.noise, 0.8);
      this.rotLp = filt('lowpass', 500, 0.6);
      this.rotAm = gainN(0.15);
      this.oBlade = oscN('sine', 18, w.pulse);
      this.gBladeDepth = gainN(0.9);
      this.oBlade.connect(this.gBladeDepth).connect(this.rotAm.gain);
      this.nSrc.connect(this.rotLp).connect(this.rotAm).connect(this.sum);
      // blade slap thump
      this.oSlap = oscN('sine', 18, w.pulse);
      this.slapLp = filt('lowpass', 220, 0.9);
      this.gSlap = gainN(0.5);
      this.oSlap.connect(this.slapLp).connect(this.gSlap).connect(this.sum);
      // turbine + tail rotor
      this.oTurb = oscN('sine', 1200);
      this.gTurb = gainN(0.03);
      this.oTurb.connect(this.gTurb).connect(this.sum);
      this.oTail = oscN('sawtooth', 100);
      this.tailBp = filt('bandpass', 800, 1.5);
      this.gTail = gainN(0.05);
      this.oTail.connect(this.tailBp).connect(this.gTail).connect(this.sum);
      this.sum.connect(this.out);
    } else if (sp === 'jet') {
      this.nSrc = noiseN(shared.noise, 1);
      this.jLp = filt('lowpass', 900, 0.5);
      this.gRoar = gainN(0.2);
      this.nSrc.connect(this.jLp).connect(this.gRoar).connect(this.sum);
      this.nSrc2 = noiseN(shared.noise, 0.31);
      this.jLow = filt('lowpass', 160, 0.7);
      this.gRumble = gainN(0.6);
      this.nSrc2.connect(this.jLow).connect(this.gRumble).connect(this.sum);
      this.oW1 = oscN('sine', 3000);
      this.oW2 = oscN('sine', 4500);
      this.gW = gainN(0.02);
      this.oW1.connect(this.gW);
      this.oW2.connect(this.gW);
      this.gW.connect(this.sum);
      this.sum.connect(this.out);
    } else if (sp === 'electric') {
      this.oM = oscN('sine', 200);
      this.oM3 = oscN('sine', 600);
      this.gM = gainN(0);
      this.gM3 = gainN(0);
      this.oM.connect(this.gM).connect(this.sum);
      this.oM3.connect(this.gM3).connect(this.sum);
      // low-speed pedestrian warning tone (two soft detuned tones)
      this.oA = oscN('triangle', 440);
      this.oB = oscN('triangle', 660);
      this.gAv = gainN(0);
      this.oA.connect(this.gAv);
      this.oB.connect(this.gAv);
      this.avLp = filt('lowpass', 1400, 0.7);
      this.gAv.connect(this.avLp).connect(this.sum);
      this.sum.connect(this.out);
    } else if (sp === 'hover' || sp === 'ufo') {
      this.oH = oscN('sine', 55);
      this.oH2 = oscN('sawtooth', 110);
      this.h2Lp = filt('lowpass', 400, 4);
      this.gH = gainN(0.5);
      this.gH2 = gainN(0.15);
      this.oH.connect(this.gH).connect(this.sum);
      this.oH2.connect(this.h2Lp).connect(this.gH2).connect(this.sum);
      // warble: LFO → frequency
      this.oLfo = oscN('sine', sp === 'ufo' ? 6 : 3);
      this.gLfo = gainN(sp === 'ufo' ? 60 : 8);
      this.oLfo.connect(this.gLfo);
      this.gLfo.connect(this.oH2.frequency);
      if (sp === 'ufo') {
        this.oS = oscN('sine', 1800);
        this.gS = gainN(0.04);
        this.gLfo.connect(this.oS.frequency);
        this.oS.connect(this.gS).connect(this.sum);
      }
      this.sum.connect(this.out);
    }
    // road / tyre noise
    if (p.road) {
      this.rSrc = noiseN(shared.noise, 0.53);
      this.rLp = filt('lowpass', 420, 0.6);
      this.gRoad = gainN(0);
      this.rSrc.connect(this.rLp).connect(this.gRoad).connect(this.out);
    }
    if (p.water) {
      this.wSrc = noiseN(shared.noise, 0.71);
      this.wBp = filt('bandpass', 600, 0.6);
      this.gWater = gainN(0);
      this.wSrc.connect(this.wBp).connect(this.gWater).connect(this.out);
    }
    if (p.tracks && shared.tracks) {
      this.tSrc = noiseN(shared.tracks, 0.5);
      this.gTracks = gainN(0);
      this.tSrc.connect(this.gTracks).connect(this.out);
    }
    for (let i = 0; i < this.sources.length; i++) {
      try {
        const s = this.sources[i];
        if (s.buffer) s.start(t, Math.random() * 1.5);
        else s.start(t);
      } catch (_) {
        /* ignore */
      }
    }
    this._r = rng((Math.random() * 1e9) | 0);
    this.misfire = 0;
    this.stopped = false;
  }

  /**
   * set(state, doppler) — state: {rpm 0..1, rpmAbs, load 0..1, speed m/s, throttle, boost, damage}
   */
  set(s, doppler) {
    if (this.stopped) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = this.p;
    const dp = doppler || 1;
    const rpm01 = clamp01(s.rpm);
    const load = clamp01(s.load);
    const speed = Math.abs(s.speed || 0);
    const dmg = clamp01(s.damage || 0);
    const sp = p.special;
    if (!sp) {
      const rpmAbs = s.rpmAbs > 1 ? Math.min(p.red * 1.05, Math.max(p.idle * 0.6, s.rpmAbs)) : p.idle + rpm01 * (p.red - p.idle);
      const r01 = clamp01((rpmAbs - p.idle) / (p.red - p.idle));
      const cycleHz = (rpmAbs / 60) * (p.two ? 1 : 0.5);
      const fireHz = cycleHz * (p.cyl || 4);
      setT(this.oFire.frequency, fireHz * dp, t);
      setT(this.oCyc.frequency, cycleHz * dp, t);
      // misfires when damaged
      let mf = 1;
      if (dmg > 0.4 && this._r() < (dmg - 0.4) * 0.25) mf = 0.15;
      setT(this.gFire.gain, (0.35 + 0.65 * load) * (0.55 + 0.45 * r01) * mf, t, mf < 1 ? 0.01 : TAU_P);
      const offThrottle = (s.throttle !== undefined ? Math.abs(s.throttle) < 0.08 : load < 0.1) && r01 > 0.25;
      setT(this.gCyc.gain, p.lope * ((0.6 + 0.6 * (1 - r01)) * (0.55 + 0.45 * load) + (offThrottle ? 0.35 : 0)), t);
      const cutoff = p.bright * (0.45 + 0.9 * load) * (0.6 + 1.5 * r01) * (1 - 0.35 * dmg);
      setT(this.lpf.frequency, Math.max(220, Math.min(11000, cutoff)), t);
      setT(this.nBp.frequency, (700 + 3200 * r01) * dp, t);
      setT(this.gNoise.gain, p.noise * (0.25 + 0.75 * load) * (0.3 + r01) * 0.6, t);
      setT(this.pre.gain, 0.45 + 0.35 * load, t);
      if (this.oClat) {
        setT(this.oClat.frequency, fireHz * dp, t);
        setT(this.gClatDepth.gain, p.clatter * (0.25 + 0.4 * (1 - r01)) * (0.6 + 0.4 * load), t);
      }
      if (this.oTurbo) {
        const b = s.boost && s.boost !== true ? clamp01(s.boost) : clamp01(load * r01 * 1.3);
        setT(this.oTurbo.frequency, (2200 + 7000 * b) * dp, t, 0.25);
        setT(this.gTurbo.gain, p.turbo * b * b, t, 0.2);
      }
      if (this.oWhine) {
        setT(this.oWhine.frequency, fireHz * p.whine[0] * dp, t);
        setT(this.gWhine.gain, p.whine[1] * (0.3 + 0.7 * r01), t);
      }
      if (this.oProp) {
        const bladeHz = (rpmAbs / 60) * 2;
        setT(this.oProp.frequency, bladeHz * dp, t);
        setT(this.gProp.gain, 0.35 * (0.3 + 0.7 * r01) * (0.5 + 0.5 * load), t);
      }
    } else if (sp === 'heli') {
      const spin = clamp01(Math.max(rpm01, s.rpmAbs > 1 ? s.rpmAbs / 400 : 0));
      const blade = 4 + 15.5 * spin;
      setT(this.oBlade.frequency, blade * dp, t, 0.15);
      setT(this.oSlap.frequency, blade * dp, t, 0.15);
      setT(this.gSlap.gain, (0.25 + 0.55 * load) * spin, t);
      setT(this.gBladeDepth.gain, 0.5 + 0.7 * load, t);
      setT(this.rotLp.frequency, 350 + 700 * load * spin, t);
      setT(this.oTurb.frequency, (500 + 1100 * spin) * dp, t, 0.4);
      setT(this.gTurb.gain, 0.012 + 0.03 * spin, t, 0.3);
      setT(this.oTail.frequency, blade * 5.3 * dp, t, 0.15);
      setT(this.gTail.gain, 0.06 * spin, t);
      setT(this.sum.gain, 0.3 + 0.7 * spin, t, 0.3);
    } else if (sp === 'jet') {
      const n1 = clamp01(Math.max(rpm01, 0.08));
      setT(this.jLp.frequency, 500 + 4200 * n1 * (0.6 + 0.4 * load), t, 0.3);
      setT(this.gRoar.gain, 0.08 + 0.75 * Math.pow(n1, 1.5), t, 0.3);
      setT(this.gRumble.gain, 0.3 + 0.7 * n1, t, 0.3);
      setT(this.oW1.frequency, (1600 + 5200 * n1) * dp, t, 0.5);
      setT(this.oW2.frequency, (2400 + 7800 * n1) * dp, t, 0.5);
      setT(this.gW.gain, 0.012 + 0.03 * n1, t, 0.3);
    } else if (sp === 'electric') {
      const f = 120 + speed * 42;
      setT(this.oM.frequency, f * dp, t);
      setT(this.oM3.frequency, f * 3.02 * dp, t);
      setT(this.gM.gain, Math.min(0.35, 0.02 + speed * 0.008) * (0.5 + 0.5 * load), t);
      setT(this.gM3.gain, Math.min(0.12, speed * 0.003) * (0.3 + 0.7 * load), t);
      const av = speed < 8 ? 0.06 * (1 - speed / 8) : 0;
      setT(this.gAv.gain, av, t, 0.2);
      setT(this.oA.frequency, (440 + speed * 12) * dp, t);
      setT(this.oB.frequency, (660 + speed * 18) * dp, t);
    } else if (sp === 'hover' || sp === 'ufo') {
      setT(this.oH.frequency, (55 + speed * 1.2) * dp, t, 0.2);
      setT(this.oH2.frequency, (110 + speed * 3 + load * 40) * dp, t, 0.2);
      setT(this.h2Lp.frequency, 300 + 1500 * load + speed * 20, t, 0.2);
    }
    if (this.gRoad) setT(this.gRoad.gain, Math.min(0.55, speed / 70) * (p.road || 1), t, 0.12);
    if (this.rLp) setT(this.rLp.frequency, 300 + speed * 18, t, 0.2);
    if (this.gWater) {
      setT(this.gWater.gain, (0.05 + Math.min(0.6, speed / 25)) * p.water, t, 0.2);
      setT(this.wBp.frequency, 400 + speed * 30, t, 0.3);
    }
    if (this.gTracks) {
      setT(this.gTracks.gain, Math.min(0.8, speed / 4), t, 0.15);
      setT(this.tSrc.playbackRate, 0.3 + speed / 5, t, 0.15);
    }
  }

  /** stop(fade s) → time (ctx seconds) when the nodes can be disconnected */
  stop(fade) {
    if (this.stopped) return this.ctx.currentTime;
    this.stopped = true;
    const t = this.ctx.currentTime;
    const f = Math.max(0.02, fade === undefined ? 0.3 : fade);
    try {
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setValueAtTime(this.out.gain.value, t);
      this.out.gain.linearRampToValueAtTime(0, t + f);
      for (let i = 0; i < this.sources.length; i++) this.sources[i].stop(t + f + 0.05);
    } catch (_) {
      /* ignore */
    }
    return t + f + 0.1;
  }

  dispose() {
    for (let i = 0; i < this.nodes.length; i++) {
      try {
        this.nodes[i].disconnect();
      } catch (_) {
        /* ignore */
      }
    }
    this.nodes.length = 0;
    this.sources.length = 0;
  }

  get nodeCount() {
    return this.nodes.length;
  }
}

function clamp01(v) {
  return v > 0 ? (v < 1 ? v : 1) : 0;
}
