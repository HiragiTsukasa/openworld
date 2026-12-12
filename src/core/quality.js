// MUGEN CITY — quality presets + dynamic resolution (G.quality, ARCHITECTURE §3.8).
//
//   G.quality.level            'low' | 'medium' | 'high' | 'ultra'
//   G.quality.get('npcCap')    preset value for the current level
//   G.quality.pixelRatio       final canvas pixel ratio = min(devicePixelRatio, cap) × renderScale
//
// `auto` mode adapts renderScale (minRenderScale..1) to hold the frame time and emits
// `quality:change {level, prev, renderScale, pixelRatio, reason}` whenever anything changes.
// Touch devices (coarse pointer) read every preset through the touch caps (config.js TOUCH_CAPS).
// When the level was chosen automatically and frames stay over budget at the lowest render
// scale, the level steps down once per cooldown and the reached level is remembered as the
// ceiling of the next automatic detection (setting `qualityAutoCeiling`).

import { G, registerSystem } from './game.js';
import { QUALITY_PRESETS, QUALITY_LEVELS, presetFor } from './config.js';

const SCALE_STEP = 0.05;
const WINDOW_FRAMES = 30;
/** net over-budget time at the lowest render scale (ms of sampled frames) before a level step */
const LEVEL_OVER_MS = 6000;
/** sampled-frame time (ms) between two automatic level steps */
const LEVEL_COOLDOWN_MS = 20000;
/** settings key of the remembered automatic ceiling ('low' | 'medium' | 'high' | 'ultra' | null) */
const CEILING_KEY = 'qualityAutoCeiling';
/** a learned frame cap slower than this (ms) is not a display cadence (30 Hz = 33.3 ms) */
const MAX_DISPLAY_CAP_MS = 34.5;
const LEVEL_NAMES = { low: '低', medium: '中', high: '高', ultra: '最高' };

let winSum = 0;
let winCpu = 0;
let winCount = 0;
/** sampled realtime frame ms (paused / loading frames excluded): clock of the level fallback */
let clockMs = 0;
/** net over-budget ms accumulated at the lowest render scale */
let overMs = 0;
let lastLevelStepAt = -1e12;
let overCount = 0;
let underCount = 0;
let raiseHoldoff = 6; // evaluation windows of good frames required before raising
let sinceRaise = 1e9;
/**
 * frame-time cap (ms) learned when lowering the resolution did not make frames faster: the
 * browser / display limits the rate (30 Hz power saving, throttled iframes), so the controller
 * targets that cadence instead of 60 Hz. 0 = no cap known.
 */
let capMs = 0;
/** frame time the player asked for (G.setFpsCap(30) → 33.3 ms; 0 = uncapped) */
let userCapMs = 0;
/** {scale, avg} when the current series of reductions started (null when none is running) */
let probe = null;
const PROBE_STEPS = 3; // reductions without any gain before the frame time counts as capped
const changeEvent = { level: 'high', prev: 'high', renderScale: 1, pixelRatio: 1, reason: '' };

function deviceRatio() {
  if (G.flags.test) return 1;
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
  return dpr > 0 ? dpr : 1;
}

function isIOS() {
  try {
    const ua = navigator.userAgent || '';
    return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  } catch (_) {
    return false;
  }
}

/**
 * phones / tablets: the primary pointer is coarse (a touch laptop with a mouse / trackpad keeps the
 * desktop profile), or a mobile user agent with touch, or iPadOS (desktop UA + multi-touch)
 */
function isCoarsePointer() {
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
    if (!(navigator.maxTouchPoints > 0)) return false;
    return isIOS() || /android|mobi/i.test(navigator.userAgent || '');
  } catch (_) {
    return false;
  }
}

/**
 * recommended level of a touch device from its GPU string: flagship families → medium, everything
 * else → low; an unknown / masked GPU → medium on iOS or with ≥ 8 cores and ≥ 6 GB, else low
 */
function touchLevel(gpu, cores, mem, ios) {
  if (/apple (gpu|a\d|m\d)|xclipse|immortalis/.test(gpu)) return 'medium';
  let m = /adreno[^0-9]*(\d{3})/.exec(gpu);
  if (m) return +m[1] >= 700 ? 'medium' : 'low'; // Adreno 7xx / 8xx
  m = /mali[- ]?g(\d+)/.exec(gpu);
  if (m) {
    const n = m[1];
    return (n.length >= 3 && n[0] >= '6') || (n.length === 2 && n[0] === '7') ? 'medium' : 'low'; // G6xx+ / G7x
  }
  if (/mali|powervr|rogue|sgx|adreno|vivante/.test(gpu)) return 'low';
  if (ios) return 'medium';
  return cores >= 8 && mem >= 6 ? 'medium' : 'low';
}

export const quality = registerSystem({
  name: 'quality',
  order: 5,
  runWhenPaused: true,

  /** current preset id */
  level: 'high',
  /** true when the level was chosen automatically (no URL param / user setting) */
  autoLevel: true,
  /** dynamic resolution on/off */
  auto: true,
  /** 0.55..1 multiplier applied on top of the capped device pixel ratio */
  renderScale: 1,
  /** final pixel ratio used by the renderer */
  pixelRatio: 1,
  /** all level ids, worst → best */
  levels: QUALITY_LEVELS,
  /** touch profile on (coarse-pointer device): presets are read through config.js TOUCH_CAPS */
  touch: null,

  /**
   * get(key) → preset value for the current level (undefined + one warning for unknown keys).
   * Keys: shadowMapSize, shadowDistance, bloom, msaa, maxPixelRatio, lodBias, npcCap, trafficCap,
   * particleCap, grassDensity, viewDistance, reflections, ... (see QUALITY_PRESETS in config.js).
   * @param {string} key
   * @returns {any}
   */
  get(key) {
    const preset = presetFor(this.level, this.touch);
    const v = preset[key];
    if (v === undefined && !warned.has(key)) {
      warned.add(key);
      console.warn('[MUGEN] quality.get: unknown key "' + key + '"');
    }
    return v;
  },

  /**
   * set(level, {persist=false}) → true when the level changed. Emits `quality:change`.
   * @param {'low'|'medium'|'high'|'ultra'} level
   * @param {{persist?: boolean}} [opts]
   * @returns {boolean}
   */
  set(level, opts) {
    if (!QUALITY_PRESETS[level]) {
      console.warn('[MUGEN] quality.set: unknown level "' + level + '"');
      return false;
    }
    if (opts && opts.persist && G.settings) G.settings.set('quality', level);
    if (level === this.level) return false;
    const prev = this.level;
    this.level = level;
    this.autoLevel = false;
    const min = QUALITY_PRESETS[level].minRenderScale;
    if (this.renderScale < min) this.renderScale = min;
    overMs = 0;
    this._recompute();
    this._emit(prev, 'level');
    return true;
  },

  /**
   * setTouchProfile(on) — forces the touch caps on / off (tools and tests; the profile is chosen at
   * boot from the pointer type). Emits `quality:change` (reason 'level') so modules re-read presets.
   * @param {boolean} on
   */
  setTouchProfile(on) {
    const t = !!on;
    if (t === this.touch) return;
    this.touch = t;
    this._recompute();
    this._emit(this.level, 'level');
  },

  /** remembered ceiling of the automatic level (set by the level fallback), null = none */
  get autoCeiling() {
    let v = null;
    try {
      v = G.settings ? G.settings.get(CEILING_KEY, null) : null;
    } catch (_) {
      v = null;
    }
    return typeof v === 'string' && QUALITY_PRESETS[v] ? v : null;
  },

  /** resetAutoCeiling() — forgets the remembered ceiling (the next detect() may return any level) */
  resetAutoCeiling() {
    try {
      if (G.settings && G.settings.get(CEILING_KEY, null) !== null) G.settings.set(CEILING_KEY, null);
    } catch (_) {
      /* ignore */
    }
  },

  /**
   * setAuto(on) — enables / disables dynamic resolution (resets renderScale to 1 when disabled).
   * @param {boolean} on
   */
  setAuto(on) {
    this.auto = !!on && !G.flags.test;
    if (!this.auto && this.renderScale !== 1) this.setRenderScale(1, 'manual');
  },

  /**
   * setRenderScale(scale, reason='manual') — sets the resolution multiplier (clamped to the
   * preset's minRenderScale..1, quantized to 0.05). Emits `quality:change` when it changes.
   * @param {number} scale
   * @param {string} [reason]
   */
  setRenderScale(scale, reason = 'manual') {
    const min = QUALITY_PRESETS[this.level].minRenderScale;
    let s = Math.round(scale / SCALE_STEP) * SCALE_STEP;
    s = s < min ? min : s > 1 ? 1 : s;
    if (Math.abs(s - this.renderScale) < 1e-4) return;
    this.renderScale = s;
    this._recompute();
    this._emit(this.level, reason);
  },

  /**
   * detect(gpuName?) → recommended level for this device. Touch devices never get more than
   * 'medium': iOS / flagship GPUs (Apple, Adreno 7xx+, Mali-G7x / G6xx+, Immortalis, Xclipse) →
   * 'medium', other GPUs → 'low', an unknown GPU → 'medium' on iOS or with ≥ 8 cores and ≥ 6 GB,
   * else 'low'. Desktop: 'high' ('medium' with ≤ 2 cores). Software GL → 'low'. The result never
   * exceeds the remembered automatic ceiling (`autoCeiling`).
   * @param {string} [gpuName]
   * @returns {'low'|'medium'|'high'|'ultra'}
   */
  detect(gpuName) {
    const gpu = (typeof gpuName === 'string' ? gpuName : '').toLowerCase();
    let level;
    if (/swiftshader|llvmpipe|software|basic render/.test(gpu)) level = 'low';
    else {
      let cores = 4;
      let mem = 4;
      try {
        cores = navigator.hardwareConcurrency || 4;
        mem = navigator.deviceMemory || 4;
      } catch (_) {
        /* ignore */
      }
      const touch = typeof this.touch === 'boolean' ? this.touch : isCoarsePointer();
      if (touch) level = touchLevel(gpu, cores, mem, isIOS());
      else level = cores <= 2 ? 'medium' : 'high';
    }
    const ceil = this.autoCeiling;
    if (ceil && QUALITY_LEVELS.indexOf(level) > QUALITY_LEVELS.indexOf(ceil)) level = ceil;
    return level;
  },

  /**
   * refineForGPU(gpuName) — called by the renderer once the GPU string is known; re-runs
   * `detect` when the level was chosen automatically.
   * @param {string} gpuName
   */
  refineForGPU(gpuName) {
    if (!this.autoLevel) return;
    const level = this.detect(gpuName);
    if (level !== this.level) {
      const prev = this.level;
      this.level = level;
      this._recompute();
      this._emit(prev, 'detect');
    }
  },

  /**
   * sampleFrame(frameMs, cpuMs) — feeds one realtime frame into the dynamic resolution
   * controller. Called by the core loop only.
   * @param {number} frameMs
   * @param {number} cpuMs
   */
  sampleFrame(frameMs, cpuMs) {
    if (!this.auto || frameMs <= 0 || frameMs > 250) return;
    if (G.time.paused || (G.jobs && G.jobs.loading)) return;
    winSum += frameMs;
    winCpu += cpuMs > 0 ? cpuMs : 0;
    winCount++;
    clockMs += frameMs;
    sinceRaise++;
    if (winCount < WINDOW_FRAMES) return;
    const windowMs = winSum;
    const avg = winSum / winCount;
    const cpuAvg = winCpu / winCount;
    winSum = 0;
    winCpu = 0;
    winCount = 0;
    const min = QUALITY_PRESETS[this.level].minRenderScale;
    const atMin = this.renderScale <= min + 1e-6;
    // a known cap is lifted once frames run clearly faster than it
    if (capMs > 0 && avg < capMs * 0.7) capMs = 0;
    const cap = Math.max(capMs, userCapMs);
    const over = cap > 0 ? cap * 1.2 : 21;
    const under = cap > 0 ? cap * 1.06 : 17.6;
    const severe = cap > 0 ? cap * 1.45 : 30;
    if (probe && avg < probe.avg * 0.92) probe = null; // the reductions helped
    if (avg > over) {
      underCount = 0;
      overCount++;
      // the last raise was a mistake: wait longer before trying again
      if (sinceRaise < WINDOW_FRAMES * 4 && raiseHoldoff < 120) raiseHoldoff *= 2;
      let probed = probe && (probe.scale - this.renderScale >= PROBE_STEPS * SCALE_STEP - 1e-6 || (this.renderScale <= min + 1e-6 && probe.scale > this.renderScale + 1e-6));
      // not a display cap: the main thread alone is over a 60 Hz frame (CPU bound), or the cadence
      // is slower than 30 Hz — keep lowering; at the floor the level fallback takes over
      if (probed && ((cpuAvg > 17.6 && cpuAvg >= avg * 0.7) || probe.avg > MAX_DISPLAY_CAP_MS)) {
        probed = false;
        probe = null;
      }
      if (probed) {
        // several steps lower and not faster: the frame rate is capped, not GPU bound —
        // restore the resolution and hold the cadence that was measured
        capMs = probe.avg;
        const back = probe.scale;
        probe = null;
        overCount = 0;
        raiseHoldoff = 6;
        this.setRenderScale(back, 'auto');
        return;
      }
      if ((overCount >= 2 || avg > severe) && this.renderScale > min) {
        overCount = 0;
        if (!probe) probe = { scale: this.renderScale, avg };
        this.setRenderScale(this.renderScale - (avg > severe ? SCALE_STEP * 2 : SCALE_STEP), 'auto');
      }
      // automatic level fallback: the resolution is already at its floor and frames stay slow
      if (atMin && this.autoLevel) {
        overMs = Math.min(LEVEL_OVER_MS * 2, overMs + windowMs);
        if (overMs >= LEVEL_OVER_MS && clockMs - lastLevelStepAt >= LEVEL_COOLDOWN_MS) this._stepLevelDown();
      }
      return;
    } else if (avg < under) {
      overCount = 0;
      underCount++;
      probe = null;
      if (underCount >= raiseHoldoff && this.renderScale < 1) {
        underCount = 0;
        sinceRaise = 0;
        this.setRenderScale(this.renderScale + SCALE_STEP, 'auto');
      }
    } else {
      overCount = 0;
      underCount = 0;
    }
    overMs = Math.max(0, overMs - windowMs);
    // cpuMs only marks CPU-bound frames (see the probe above): it cannot see GPU time, so a
    // GPU-bound frame and a capped frame look alike — the reduction probe tells them apart
  },

  /** one automatic step down (never raises; the reached level becomes the remembered ceiling) */
  _stepLevelDown() {
    const i = QUALITY_LEVELS.indexOf(this.level);
    if (i <= 0) return false;
    const prev = this.level;
    const next = QUALITY_LEVELS[i - 1];
    this.level = next;
    const min = QUALITY_PRESETS[next].minRenderScale;
    if (this.renderScale < min) this.renderScale = min;
    lastLevelStepAt = clockMs;
    overMs = 0;
    overCount = 0;
    underCount = 0;
    probe = null;
    try {
      if (G.settings) G.settings.set(CEILING_KEY, next);
    } catch (_) {
      /* ignore */
    }
    this._recompute();
    // modules apply presets on 'level' / 'detect': an automatic step is announced like a
    // detection, then once more as 'auto-level' for anything that reports it
    this._emit(prev, 'detect');
    this._emit(prev, 'auto-level');
    try {
      const ui = G.ui;
      const say = ui && (typeof ui.notify === 'function' ? ui.notify : typeof ui.toast === 'function' ? ui.toast : null);
      if (say) say.call(ui, '画質を自動調整しました', { type: 'info', sub: '画質: ' + (LEVEL_NAMES[prev] || prev) + ' → ' + (LEVEL_NAMES[next] || next) });
    } catch (_) {
      /* ignore */
    }
    return true;
  },

  /** frame-time cap in ms the controller targets (0 = none): learned (see sampleFrame) or set */
  get frameCapMs() {
    return Math.max(capMs, userCapMs);
  },

  /**
   * setFrameCap(ms) — the frame time the loop is capped to on purpose (`G.setFpsCap(30)` →
   * 33.3; 0 = uncapped). Dynamic resolution then holds that cadence instead of 60 Hz.
   * @param {number} ms
   */
  setFrameCap(ms) {
    const v = Number(ms);
    userCapMs = Number.isFinite(v) && v > 0 ? v : 0;
    winSum = 0;
    winCount = 0;
    overCount = 0;
    underCount = 0;
    probe = null;
  },

  _recompute() {
    const cap = presetFor(this.level, this.touch).maxPixelRatio;
    const base = Math.min(deviceRatio(), cap);
    this.pixelRatio = Math.max(0.3, base * this.renderScale);
  },

  _emit(prev, reason) {
    changeEvent.level = this.level;
    changeEvent.prev = prev;
    changeEvent.renderScale = this.renderScale;
    changeEvent.pixelRatio = this.pixelRatio;
    changeEvent.reason = reason;
    G.events.emit('quality:change', changeEvent);
  },

  init() {
    this.touch = isCoarsePointer();
    const flagLevel = G.flags.quality;
    const stored = G.settings ? G.settings.get('quality', 'auto') : 'auto';
    if (flagLevel) {
      this.level = flagLevel;
      this.autoLevel = false;
    } else if (stored && stored !== 'auto' && QUALITY_PRESETS[stored]) {
      this.level = stored;
      this.autoLevel = false;
    } else {
      this.level = this.detect('');
      this.autoLevel = true;
    }
    this.auto = !G.flags.test && (G.settings ? G.settings.get('dynamicResolution', true) !== false : true);
    this.renderScale = 1;
    this._recompute();
    try {
      // devicePixelRatio changes when the window moves between screens / browser zoom
      window.addEventListener('resize', () => {
        const before = this.pixelRatio;
        this._recompute();
        if (Math.abs(before - this.pixelRatio) > 1e-3) this._emit(this.level, 'dpr');
      });
    } catch (_) {
      /* ignore */
    }
  },
});

const warned = new Set();

export default quality;
