// MUGEN CITY — audio engine (G.audio, ARCHITECTURE §17).
//
//   G.audio.play(name, {pos, volume, pitch, loop, bus, pan, lowpass, delay, variant}) → handle (always)
//        handle: {stop(fade), setPos(v), setPitch(p), setVolume(v), playing, name}
//   G.audio.engine(kind) → {update({rpm, rpmAbs, load, speed, gear, throttle, boost, damage}), setPos(v), setVolume(v), stop(), playing}
//   G.audio.setListener(pos, forward), G.audio.setVolumes({master, sfx, music, ambient})
//   G.audio.unlocked, G.audio.unlock(opts), G.audio.duck(amount, time)
//
// Graph: sources → per-voice chain (gain → lowpass → stereo pan) → bus (sfx / voice / ui /
// ambient / music) → (world gain, environment lowpass) → master → limiter → destination.
// Every sound is synthesised procedurally (sfx.js / sfx_voice.js) into cached AudioBuffers on
// first use; common ones are pre-warmed through G.jobs after unlock. Loops are logical handles
// that are "virtual" (no nodes) while inaudible and get a physical voice when they matter.
// Engines (engine.js) are real-time node graphs, at most MAX_ENGINES (nearest first). Ambience
// beds are crossfaded by ambience.js. Without an AudioContext (before the first gesture, in test
// mode) every call is a safe no-op that still returns correctly shaped handles.

import { G, registerSystem } from '../core/game.js';
import { renderSfx, resolveSfx, allSfxNames, SFX_META } from './sfx.js';
import { EngineVoice, resolveEngineKind, ENGINE_PROFILES } from './engine.js';
import { Ambience } from './ambience.js';

/** sound names of ARCHITECTURE §17 (`footstep_<surface>`, `voice_<m|f>_<mood>` are families) */
export const SOUND_NAMES = ('ui_tap ui_open ui_close ui_error ui_buy ui_notify jump land punch hit_body hit_metal hit_wood hit_glass ' +
  'gun_pistol gun_smg gun_shotgun gun_rifle gun_sniper gun_minigun rocket tank_fire explosion explosion_big glass_break crash_small ' +
  'crash_big scrape tire_screech horn horn_truck horn_bike siren door_open door_close engine_start splash swim pickup money wanted_up ' +
  'wanted_clear mission_start mission_pass mission_fail phone_open shutter fire rain wind ocean city forest night thunder scream_m ' +
  'scream_f dog cat bird seagull crow cow reload empty ricochet whoosh heli jet prop boat grapple jetpack parachute vending atm ' +
  'register bell train alarm taser flame bubble level_up camera_zoom').split(' ');

const MAX_VOICES = 24;
const MAX_ENGINES = 6;
const MAX_LOGICAL_LOOPS = 64;
const SPEED_OF_SOUND = 343;
const CACHE_BYTES = 24 * 1048576;
const PREWARM = ('ui_tap ui_open ui_close ui_notify ui_error whoosh footstep_concrete footstep_grass footstep_dirt jump land hit_body punch ' +
  'city _suburb forest night ocean rain wind gun_pistol explosion glass_break crash_small horn door_open door_close engine_start splash ' +
  'voice_m_neutral voice_f_neutral voice_m_scared voice_f_scared scream_m scream_f siren hit_metal _radio_tune bird dog').split(' ');

const BUS_NAMES = ['sfx', 'voice', 'ui', 'ambient', 'music'];
const warned = new Set();

// ------------------------------------------------------------------------------------------------
// listener + spatial model
// ------------------------------------------------------------------------------------------------

const L = { x: 0, y: 0, z: 0, fx: 0, fz: -1, vx: 0, vy: 0, vz: 0, px: 0, py: 0, pz: 0, set: false, init: false };
const SP = { gain: 1, cut: 20000, pan: 0, dist: 0, ux: 0, uy: 0, uz: 0 };

/** spatial(x, y, z, ref, max) → fills SP (inverse-distance rolloff, air absorption, pan) */
function spatial(x, y, z, ref, max) {
  const dx = x - L.x;
  const dy = y - L.y;
  const dz = z - L.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  SP.dist = d;
  let g = d <= ref ? 1 : ref / d;
  if (max < 1e8) {
    const edge = (max - d) / (max * 0.3);
    g *= edge >= 1 ? 1 : edge <= 0 ? 0 : edge;
  }
  SP.gain = g;
  const inv = d > 1e-4 ? 1 / d : 0;
  SP.ux = dx * inv;
  SP.uy = dy * inv;
  SP.uz = dz * inv;
  const hd = Math.sqrt(dx * dx + dz * dz);
  let pan = 0;
  let front = 1;
  if (hd > 0.05) {
    const hx = dx / hd;
    const hz = dz / hd;
    pan = hx * -L.fz + hz * L.fx; // right = (-fz, 0, fx)
    front = hx * L.fx + hz * L.fz;
    pan *= Math.min(1, hd / 3) * 0.85;
  }
  SP.pan = pan;
  // air absorption + a touch of "behind the head" darkening
  let cut = 20000 * Math.exp(-d / Math.max(60, (max < 1e8 ? max : 3000) * 0.4));
  if (front < 0) cut *= 1 + front * 0.35;
  SP.cut = cut < 350 ? 350 : cut;
  return SP;
}

// ------------------------------------------------------------------------------------------------
// handles
// ------------------------------------------------------------------------------------------------

let sndId = 0;

class Snd {
  constructor(a, name) {
    this.a = a;
    this.id = ++sndId;
    this.name = name;
    this.key = '';
    this.meta = null;
    this.buffer = null;
    this.chain = null;
    this.loop = false;
    this.hasPos = false;
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this._posT = -1;
    this.vol = 1;
    this.pitch = 1;
    this.rate = 1;
    this.prio = 5;
    this.ref = 4;
    this.max = 120;
    this.bus = 'sfx';
    this.pan = 0;
    this.lowpass = 0;
    this.t0 = 0;
    this.endT = 0;
    this.state = 0; // 0 live, 2 stopped
    this.score = 0;
    this.aud = 0;
    this._quietT = 0;
    this.doppler = 1;
  }
  /** true until stopped / finished */
  get playing() {
    return this.state < 2;
  }
  stop(fade) {
    if (this.state >= 2) return;
    this.state = 2;
    this.a._release(this, fade === undefined ? 0.05 : Math.max(0, +fade || 0));
  }
  setPos(v) {
    if (!v || !(v.x === v.x) || !(v.z === v.z)) return;
    const t = this.a._clock;
    if (this.hasPos && this._posT >= 0 && t > this._posT) {
      const dt = t - this._posT;
      const k = Math.min(1, dt * 6);
      this.vx += ((v.x - this.x) / dt - this.vx) * k;
      this.vy += (((v.y || 0) - this.y) / dt - this.vy) * k;
      this.vz += ((v.z - this.z) / dt - this.vz) * k;
    }
    this._posT = t;
    this.x = v.x;
    this.y = v.y === v.y && v.y !== undefined ? v.y : 0;
    this.z = v.z;
    this.hasPos = true;
  }
  setPitch(p) {
    if (!(p > 0)) return;
    this.pitch = Math.min(4, Math.max(0.1, p));
    const ch = this.chain;
    if (ch && ch.src && this.a.ctx) ch.src.playbackRate.setTargetAtTime(this.rate * this.pitch * this.doppler, this.a.ctx.currentTime, 0.03);
  }
  setVolume(v) {
    if (!(v >= 0)) v = 0;
    this.vol = Math.min(4, v);
  }
}

class EngineHandle {
  constructor(a, kind) {
    this.a = a;
    this.kind = resolveEngineKind(kind);
    this.requested = String(kind || '');
    this.profile = ENGINE_PROFILES[this.kind];
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.hasPos = false;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this._posT = -1;
    this.vol = 1;
    this.rpm = 0;
    this.rpmAbs = 0;
    this.load = 0;
    this.speed = 0;
    this.gear = 1;
    this.throttle = 0;
    this.boost = 0;
    this.damage = 0;
    this.voice = null;
    this.chain = null;
    this.playing = true;
    this.score = 0;
    this.doppler = 1;
    this._prevThrottle = 0;
    this._popT = -1;
    this._dirty = true;
  }
  update(s) {
    if (!s || !this.playing) return;
    if (s.rpm === s.rpm && s.rpm !== undefined) this.rpm = s.rpm;
    if (s.rpmAbs === s.rpmAbs && s.rpmAbs !== undefined) this.rpmAbs = s.rpmAbs;
    if (s.load === s.load && s.load !== undefined) this.load = s.load;
    if (s.speed === s.speed && s.speed !== undefined) this.speed = s.speed;
    if (s.gear !== undefined) this.gear = s.gear;
    if (s.throttle === s.throttle && s.throttle !== undefined) this.throttle = s.throttle;
    if (s.boost !== undefined) this.boost = s.boost;
    if (s.damage === s.damage && s.damage !== undefined) this.damage = s.damage;
    this._dirty = true;
    // overrun pops (sporty engines lifting off at high rpm)
    if (this.profile.pops && this._prevThrottle > 0.6 && Math.abs(this.throttle) < 0.1 && this.rpm > 0.55 && Math.random() < 0.6) this._popT = 0.04 + Math.random() * 0.12;
    this._prevThrottle = Math.abs(this.throttle);
  }
  setPos(v) {
    Snd.prototype.setPos.call(this, v);
  }
  setVolume(v) {
    this.vol = v >= 0 ? Math.min(2, v) : 0;
  }
  stop() {
    if (!this.playing) return;
    this.playing = false;
    this.a._engineStop(this);
  }
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

export const audio = registerSystem({
  name: 'audio',
  order: 20,

  /** true once a user gesture created / resumed the AudioContext */
  unlocked: false,
  /** the AudioContext (null before unlock and in test mode) */
  ctx: null,
  /** bus volumes 0..1 */
  volumes: { master: 1, sfx: 1, music: 0.7, ambient: 0.8 },
  /** counters for tests / debug */
  stats: { played: 0, engines: 0, last: '', culled: 0, steals: 0, unknown: 0, rendered: 0, renderMs: 0 },
  sounds: SOUND_NAMES,
  MAX_VOICES,
  MAX_ENGINES,
  /** bus input nodes {sfx, voice, ui, ambient, music} (after unlock) */
  buses: null,
  /** environment read by ambience: {underwater, interior, ...} */
  env: null,

  _chains: [],
  _engChains: [],
  _loops: [],
  _oneshots: [],
  _engines: [],
  _cache: new Map(),
  _lastVariant: new Map(),
  _grave: [],
  _clock: 0,
  _duckUntil: 0,
  _duckAmt: 0,
  _paused: false,
  _engRankT: 0,
  _envT: 0,
  _bytes: 0,
  ambience: null,

  // ---- public API -------------------------------------------------------------------------------

  /**
   * play(name, opts) → handle (always). opts: {pos, volume=1, pitch=1, loop, bus, pan (-1..1,
   * non-positional), lowpass (Hz, non-positional), delay (s), variant}. Unknown names are ignored
   * with one warning.
   */
  play(name, opts) {
    let n = String(name);
    this.stats.played++;
    this.stats.last = n;
    const o = opts || EMPTY;
    if (n === 'siren' && o.pos) n = sirenFor(o.pos);
    const res = resolveSfx(n);
    const s = new Snd(this, n);
    if (!res) {
      this.stats.unknown++;
      if (!warned.has(n)) {
        warned.add(n);
        console.warn('[MUGEN] audio: unknown sound "' + n + '" (ignored)');
      }
      s.state = 2;
      return s;
    }
    const m = res.meta || EMPTY;
    s.key = res.key;
    s.meta = m;
    s.loop = o.loop !== undefined ? !!o.loop : !!m.loop;
    s.prio = m.prio === undefined ? 5 : m.prio;
    s.ref = m.ref || 4;
    s.max = m.max || 120;
    s.bus = BUS_NAMES.indexOf(o.bus) >= 0 ? o.bus : m.bus || 'sfx';
    s.vol = o.volume >= 0 ? Math.min(4, o.volume) : 1;
    s.pitch = o.pitch > 0 ? Math.min(4, Math.max(0.1, o.pitch)) : 1;
    const pj = m.pj === undefined ? 0.04 : m.pj;
    s.rate = 1 + (Math.random() * 2 - 1) * pj;
    s.pan = o.pan >= -1 && o.pan <= 1 ? o.pan : 0;
    s.lowpass = o.lowpass > 0 ? o.lowpass : 0;
    if (o.pos && o.pos.x === o.pos.x && o.pos.z === o.pos.z) s.setPos(o.pos);
    // variant (avoid immediate repeats)
    const nv = Math.max(1, m.var || 1);
    let v = o.variant >= 0 ? o.variant % nv : Math.floor(Math.random() * nv);
    if (nv > 1 && o.variant === undefined && this._lastVariant.get(res.key) === v) v = (v + 1) % nv;
    this._lastVariant.set(res.key, v);
    s.variant = v;
    const ctx = this.ctx;
    if (s.loop) {
      this._addLoop(s);
      if (ctx) this._assignLoop(s);
      return s;
    }
    if (!ctx || ctx.state === 'closed') {
      s.state = 2;
      return s;
    }
    // audibility gate for one-shots
    this._audibility(s);
    if (s.aud < 0.0015) {
      this.stats.culled++;
      s.state = 2;
      return s;
    }
    const buf = this._buffer(s.key, v, n);
    if (!buf) {
      s.state = 2;
      return s;
    }
    s.buffer = buf;
    let delay = o.delay > 0 ? o.delay : 0;
    if (m.delay && s.hasPos && SP.dist > 40) delay += SP.dist / SPEED_OF_SOUND;
    if (!this._acquire(s)) {
      this.stats.culled++;
      s.state = 2;
      return s;
    }
    this._start(s, delay, 0);
    this._oneshots.push(s);
    // big events duck the music a little
    if (s.prio >= 10 && s.hasPos && SP.dist < 120 && s.bus === 'sfx') this.duck(0.35, 1.2);
    return s;
  },

  /** engine(kind) → engine sound handle (always). Kinds: see engine.js ENGINE_PROFILES + aliases. */
  engine(kind) {
    this.stats.engines++;
    const h = new EngineHandle(this, kind);
    if (this._engines.length > 48) {
      // callers must stop engines; protect against leaks
      const old = this._engines.shift();
      old.playing = false;
      this._engineStop(old);
    }
    this._engines.push(h);
    return h;
  },

  /** setListener(pos, forward) — listener transform (camera rig calls it every frame). */
  setListener(pos, forward) {
    if (pos && pos.x === pos.x) {
      L.x = pos.x;
      L.y = pos.y || 0;
      L.z = pos.z;
      L.set = true;
    }
    if (forward && forward.x === forward.x) {
      const h = Math.sqrt(forward.x * forward.x + forward.z * forward.z);
      if (h > 1e-4) {
        L.fx = forward.x / h;
        L.fz = forward.z / h;
      }
    }
  },

  /** setVolumes({master, sfx, music, ambient}) — bus volumes 0..1 (persisted by the menus). */
  setVolumes(v) {
    if (!v) return;
    for (const k in this.volumes) if (typeof v[k] === 'number' && v[k] === v[k]) this.volumes[k] = Math.max(0, Math.min(1, v[k]));
    this._applyVolumes();
  },

  /** duck(amount 0..1, time s) — temporarily lowers music / ambience (dialogs, explosions). */
  duck(amount, time) {
    const a = Math.max(0, Math.min(1, +amount || 0));
    const t = Math.max(0.05, +time || 1);
    const now = this._clock;
    if (a <= 0) return;
    if (now < this._duckUntil && a < this._duckAmt) {
      this._duckUntil = Math.max(this._duckUntil, now + t);
      return;
    }
    this._duckAmt = a;
    this._duckUntil = now + t;
    const ctx = this.ctx;
    if (!ctx) return;
    const ct = ctx.currentTime;
    for (const g of [this._n.musicDuck, this._n.ambDuck]) {
      g.gain.cancelScheduledValues(ct);
      g.gain.setTargetAtTime(1 - a, ct, 0.06);
    }
  },

  /**
   * unlock(opts) — call from a user gesture: creates / resumes the AudioContext (idempotent).
   * In test mode it does nothing unless opts.force (smoke tests exercising real audio).
   */
  unlock(opts) {
    const force = !!(opts && opts.force);
    if (G.flags && G.flags.test && !force && !this.ctx) return false;
    try {
      if (!this.ctx) {
        const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
        if (!AC) return false;
        let ctx;
        try {
          ctx = new AC({ latencyHint: 'interactive' });
        } catch (_) {
          ctx = new AC();
        }
        this.ctx = ctx;
        this._build();
        ctx.onstatechange = () => {
          const st = ctx.state;
          if (st === 'running') this.unlocked = true;
          else if (st === 'interrupted' || (st === 'suspended' && !this._hidden && !this._paused)) this.unlocked = false;
          G.events.emit('audio:state', { state: st });
        };
        G.events.emit('audio:ready', { ctx });
      }
      const ctx = this.ctx;
      if (ctx.state !== 'running' && ctx.state !== 'closed') {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
      this.unlocked = ctx.state !== 'closed';
      if (!this._prewarmed) {
        this._prewarmed = true;
        this._prewarm();
      }
      return true;
    } catch (err) {
      console.warn('[MUGEN] audio: unlock failed', err && err.message);
      return false;
    }
  },

  /** names of every synthesised sound (concrete, incl. families) */
  allNames() {
    return allSfxNames();
  },

  /** info() → snapshot for tests / debug */
  info() {
    let active = 0;
    for (let i = 0; i < this._chains.length; i++) if (this._chains[i].snd) active++;
    let engVoices = 0;
    let engNodes = 0;
    for (let i = 0; i < this._engines.length; i++) {
      const v = this._engines[i].voice;
      if (v) {
        engVoices++;
        engNodes += v.nodeCount;
      }
    }
    let virt = 0;
    for (let i = 0; i < this._loops.length; i++) if (!this._loops[i].chain) virt++;
    return {
      state: this.ctx ? this.ctx.state : 'none',
      unlocked: this.unlocked,
      voices: active,
      maxVoices: MAX_VOICES,
      loops: this._loops.length,
      virtualLoops: virt,
      oneshots: this._oneshots.length,
      engines: this._engines.length,
      engineVoices: engVoices,
      engineNodes: engNodes,
      buffers: this._cache.size,
      bufferMB: +(this._bytes / 1048576).toFixed(2),
      grave: this._grave.length,
      ambience: this.ambience ? this.ambience.info() : null,
      stats: Object.assign({}, this.stats),
    };
  },

  /** stopAll(fade) — stops every one-shot, loop and engine (scene resets / tests) */
  stopAll(fade) {
    const f = fade === undefined ? 0.1 : fade;
    for (const s of this._oneshots.slice()) s.stop(f);
    for (const s of this._loops.slice()) s.stop(f);
    for (const e of this._engines.slice()) e.stop();
  },

  // ---- lifecycle --------------------------------------------------------------------------------

  init() {
    const s = G.settings;
    if (s && s.get) {
      this.setVolumes({ master: s.get('volumeMaster', 1), sfx: s.get('volumeSfx', 1), music: s.get('volumeMusic', 0.7), ambient: s.get('volumeAmbient', 0.8) });
    }
    G.events.on('settings:change', (e) => {
      if (!e || typeof e.key !== 'string' || e.key.indexOf('volume') !== 0) return;
      const bus = e.key.slice(6).toLowerCase();
      this.setVolumes({ [bus]: e.value });
    });
    G.events.on('app:hidden', () => {
      this._hidden = true;
      const ctx = this.ctx;
      if (ctx && ctx.state === 'running') {
        const p = ctx.suspend();
        if (p && p.catch) p.catch(() => {});
      }
    });
    G.events.on('app:visible', () => {
      this._hidden = false;
      const ctx = this.ctx;
      if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
    });
    G.events.on('game:pause', (e) => {
      this._paused = !!(e && e.paused);
      const ctx = this.ctx;
      if (!ctx) return;
      const t = ctx.currentTime;
      this._n.world.gain.setTargetAtTime(this._paused ? 0.25 : 1, t, 0.12);
      this._n.ambPause.gain.setTargetAtTime(this._paused ? 0.45 : 1, t, 0.2);
    });
    this.ambience = new Ambience(this);
    if (G.debug && G.debug.register) {
      G.debug.register('audioInfo', () => this.info());
    }
  },

  update(dt) {
    const ctx = this.ctx;
    const rdt = G.time ? G.time.realDt || dt || 0 : dt || 0;
    this._clock += rdt > 0 ? rdt : 0;
    // listener fallback: the camera
    if (!L.set) {
      const cam = G.camera;
      if (cam && cam.position) {
        L.x = cam.position.x;
        L.y = cam.position.y;
        L.z = cam.position.z;
        const e = cam.matrixWorld && cam.matrixWorld.elements;
        if (e) {
          const fx = -e[8];
          const fz = -e[10];
          const h = Math.sqrt(fx * fx + fz * fz);
          if (h > 1e-4) {
            L.fx = fx / h;
            L.fz = fz / h;
          }
        }
      }
    }
    L.set = false;
    // listener velocity (doppler)
    if (rdt > 0) {
      if (L.init) {
        const k = Math.min(1, rdt * 6);
        L.vx += ((L.x - L.px) / rdt - L.vx) * k;
        L.vy += ((L.y - L.py) / rdt - L.vy) * k;
        L.vz += ((L.z - L.pz) / rdt - L.vz) * k;
        const sp2 = L.vx * L.vx + L.vz * L.vz;
        if (sp2 > 200 * 200) L.vx = L.vy = L.vz = 0; // teleport
      }
      L.px = L.x;
      L.py = L.y;
      L.pz = L.z;
      L.init = true;
    }
    if (!ctx) return;
    if (this.ambience) {
      try {
        this.ambience.update(rdt);
      } catch (err) {
        if (!this._ambErr) {
          this._ambErr = true;
          console.warn('[MUGEN] audio: ambience error', err && err.message);
        }
      }
    }
    const now = ctx.currentTime;
    // duck release
    if (this._duckUntil > 0 && this._clock >= this._duckUntil) {
      this._duckUntil = 0;
      this._duckAmt = 0;
      for (const g of [this._n.musicDuck, this._n.ambDuck]) g.gain.setTargetAtTime(1, now, 0.35);
    }
    // one-shots: finished?
    const os = this._oneshots;
    for (let i = os.length - 1; i >= 0; i--) {
      const s = os[i];
      if (s.state >= 2 || now >= s.endT) {
        if (s.state < 2) {
          s.state = 2;
          this._freeChain(s, 0);
        }
        os[i] = os[os.length - 1];
        os.pop();
      }
    }
    // loops: realise / virtualise
    const lp = this._loops;
    for (let i = 0; i < lp.length; i++) {
      const s = lp[i];
      this._audibility(s);
      if (!s.chain) {
        if (s.aud > 0.003) this._assignLoop(s);
      } else if (s.aud < 0.0008) {
        s._quietT += rdt;
        if (s._quietT > 1.5) this._freeChain(s, 0.1);
      } else s._quietT = 0;
    }
    // spatial params on every live chain
    for (let i = 0; i < this._chains.length; i++) {
      const ch = this._chains[i];
      if (ch.snd && ch.snd.state < 2) this._applySpatial(ch, ch.snd, now, false);
    }
    this._updateEngines(rdt, now);
    // environment filters (underwater / interior)
    this._envT -= rdt;
    if (this._envT <= 0) {
      this._envT = 0.2;
      this._updateEnvFilters(now);
    }
    // disconnect faded nodes
    const gr = this._grave;
    for (let i = gr.length - 1; i >= 0; i--) {
      if (now >= gr[i].t) {
        gr[i].fn();
        gr[i] = gr[gr.length - 1];
        gr.pop();
      }
    }
  },

  // ---- internals: graph -------------------------------------------------------------------------

  _n: null,

  _build() {
    const ctx = this.ctx;
    const g = (v) => {
      const n = ctx.createGain();
      n.gain.value = v;
      return n;
    };
    const lpf = (f) => {
      const b = ctx.createBiquadFilter();
      b.type = 'lowpass';
      b.frequency.value = f;
      b.Q.value = 0.6;
      return b;
    };
    const n = {};
    n.limiter = ctx.createDynamicsCompressor();
    n.limiter.threshold.value = -8;
    n.limiter.knee.value = 6;
    n.limiter.ratio.value = 14;
    n.limiter.attack.value = 0.002;
    n.limiter.release.value = 0.22;
    n.master = g(this.volumes.master * 0.85);
    n.master.connect(n.limiter);
    n.limiter.connect(ctx.destination);
    // world sfx path
    n.sfxFilter = lpf(22000);
    n.sfxFilter.connect(n.master);
    n.world = g(1);
    n.world.connect(n.sfxFilter);
    n.sfx = g(this.volumes.sfx);
    n.sfx.connect(n.world);
    n.voice = g(this.volumes.sfx);
    n.voice.connect(n.world);
    n.ui = g(this.volumes.sfx);
    n.ui.connect(n.master);
    // ambience
    n.ambDuck = g(1);
    n.ambDuck.connect(n.master);
    n.ambPause = g(1);
    n.ambPause.connect(n.ambDuck);
    n.ambFilter = lpf(22000);
    n.ambFilter.connect(n.ambPause);
    n.ambient = g(this.volumes.ambient);
    n.ambient.connect(n.ambFilter);
    // music
    n.musicDuck = g(1);
    n.musicDuck.connect(n.master);
    n.musicFilter = lpf(22000);
    n.musicFilter.connect(n.musicDuck);
    n.music = g(this.volumes.music);
    n.music.connect(n.musicFilter);
    this._n = n;
    this.buses = { sfx: n.sfx, voice: n.voice, ui: n.ui, ambient: n.ambient, music: n.music };
    // voice chains
    const mk = () => {
      const ch = { g: g(0), f: lpf(20000), p: ctx.createStereoPanner ? ctx.createStereoPanner() : null, src: null, snd: null, bus: null, _g: -1, _c: -1, _p: 9 };
      ch.g.connect(ch.f);
      if (ch.p) ch.f.connect(ch.p);
      return ch;
    };
    this._chains = [];
    for (let i = 0; i < MAX_VOICES; i++) this._chains.push(mk());
    this._engChains = [];
    for (let i = 0; i < MAX_ENGINES; i++) {
      const ch = mk();
      (ch.p || ch.f).connect(n.sfx);
      ch.bus = 'sfx';
      this._engChains.push(ch);
    }
    // shared engine buffers
    const sr = ctx.sampleRate;
    const nb = ctx.createBuffer(1, Math.round(sr * 2), sr);
    const d = nb.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      d[i] = (seed / 4294967296) * 2 - 1;
    }
    this._shared = { noise: nb, tracks: null };
    this._applyVolumes();
  },

  _applyVolumes() {
    const n = this._n;
    const ctx = this.ctx;
    if (!n || !ctx) return;
    const t = ctx.currentTime;
    const v = this.volumes;
    n.master.gain.setTargetAtTime(v.master * 0.85, t, 0.03);
    n.sfx.gain.setTargetAtTime(v.sfx, t, 0.03);
    n.voice.gain.setTargetAtTime(v.sfx, t, 0.03);
    n.ui.gain.setTargetAtTime(v.sfx, t, 0.03);
    n.ambient.gain.setTargetAtTime(v.ambient, t, 0.03);
    n.music.gain.setTargetAtTime(v.music, t, 0.03);
  },

  _updateEnvFilters(now) {
    const n = this._n;
    const env = this.env || EMPTY;
    const under = !!env.underwater;
    const interior = env.interior || 0; // 0 open, 1 chase cam in closed vehicle, 2 first person
    const sfxCut = under ? 650 : interior === 2 ? 5000 : 22000;
    const ambCut = under ? 420 : interior === 2 ? 900 : interior === 1 ? 2600 : 22000;
    const musCut = under ? 900 : 22000;
    n.sfxFilter.frequency.setTargetAtTime(sfxCut, now, 0.08);
    n.ambFilter.frequency.setTargetAtTime(ambCut, now, 0.15);
    n.musicFilter.frequency.setTargetAtTime(musCut, now, 0.1);
  },

  _prewarm() {
    const self = this;
    if (!G.jobs || !G.jobs.add) return;
    G.jobs.add(
      function* () {
        for (const name of PREWARM) {
          if (!self.ctx) return;
          const res = resolveSfx(name);
          if (!res) continue;
          const nv = Math.max(1, (res.meta && res.meta.var) || 1);
          for (let v = 0; v < Math.min(nv, 4); v++) {
            self._buffer(res.key, v, name);
            yield;
          }
        }
      },
      { priority: -5, key: 'audio-prewarm' },
    );
  },

  /** cached AudioBuffer for a resolved key + variant (renders synchronously on first use) */
  _buffer(key, v, name) {
    const ck = key + '#' + v;
    let b = this._cache.get(ck);
    if (b) {
      // LRU: move to the end
      this._cache.delete(ck);
      this._cache.set(ck, b);
      return b;
    }
    const ctx = this.ctx;
    if (!ctx) return null;
    const t0 = performance.now();
    let r = null;
    try {
      r = renderSfx(name || key, v, ctx.sampleRate);
    } catch (err) {
      console.warn('[MUGEN] audio: render failed', key, err && err.message);
      r = null;
    }
    if (!r) return null;
    const len = r.ch[0].length;
    b = ctx.createBuffer(r.ch.length, len, r.sr);
    for (let c = 0; c < r.ch.length; c++) b.copyToChannel(r.ch[c], c);
    this._cache.set(ck, b);
    this._bytes += len * r.ch.length * 4;
    // evict least recently used buffers above the budget (playing sources keep their own reference)
    if (this._bytes > CACHE_BYTES) {
      for (const [k, old] of this._cache) {
        if (this._bytes <= CACHE_BYTES * 0.8 || k === ck) break;
        this._cache.delete(k);
        this._bytes -= old.length * old.numberOfChannels * 4;
      }
    }
    this.stats.rendered++;
    this.stats.renderMs += performance.now() - t0;
    return b;
  },

  // ---- internals: voices ------------------------------------------------------------------------

  /** audibility (0..) of a handle → s.aud and s.score; fills SP when positional */
  _audibility(s) {
    let a = s.vol * (s.meta && s.meta.gain !== undefined ? s.meta.gain : 1);
    if (s.hasPos && s.bus !== 'ui' && s.bus !== 'music') {
      spatial(s.x, s.y, s.z, s.ref, s.max);
      a *= SP.gain;
    } else SP.dist = 0;
    s.aud = a;
    s.score = (a > 1 ? 1 : a) * (0.4 + s.prio * 0.12) + (s.bus === 'ui' ? 0.5 : 0);
    return a;
  },

  _addLoop(s) {
    const lp = this._loops;
    if (lp.length >= MAX_LOGICAL_LOOPS) {
      // drop the least important / oldest loop
      let wi = 0;
      for (let i = 1; i < lp.length; i++) if (lp[i].prio < lp[wi].prio) wi = i;
      lp[wi].stop(0.05);
    }
    lp.push(s);
  },

  _assignLoop(s) {
    if (s.chain || s.state >= 2 || !this.ctx) return;
    this._audibility(s);
    if (s.aud < 0.003) return;
    if (!s.buffer) s.buffer = this._buffer(s.key, s.variant || 0, s.name);
    if (!s.buffer) return;
    if (!this._acquire(s)) return;
    const dur = s.buffer.duration;
    const off = s.t0 > 0 ? ((this.ctx.currentTime - s.t0) * s.rate * s.pitch) % dur : Math.random() * dur;
    if (!(s.t0 > 0)) s.t0 = this.ctx.currentTime;
    this._start(s, 0, off, true);
  },

  /** find a chain for s: free one, else steal the weakest if s scores higher */
  _acquire(s) {
    const chs = this._chains;
    let free = null;
    let weakest = null;
    for (let i = 0; i < chs.length; i++) {
      const ch = chs[i];
      if (!ch.snd && !ch.busyUntil) {
        free = ch;
        break;
      }
      if (ch.snd && (!weakest || ch.snd.score < weakest.snd.score)) weakest = ch;
    }
    const now = this.ctx.currentTime;
    if (!free) {
      for (let i = 0; i < chs.length; i++) {
        const ch = chs[i];
        if (!ch.snd && ch.busyUntil && now >= ch.busyUntil) {
          ch.busyUntil = 0;
          free = ch;
          break;
        }
      }
    }
    if (!free) {
      if (!weakest || weakest.snd.score * 1.1 >= s.score) return false;
      const victim = weakest.snd;
      this.stats.steals++;
      if (victim.loop) this._freeChain(victim, 0.012);
      else {
        victim.state = 2;
        this._freeChain(victim, 0.012);
      }
      free = weakest;
      free.busyUntil = 0;
      s._stealDelay = 0.025;
    }
    free.snd = s;
    s.chain = free;
    return true;
  },

  _start(s, delay, offset, loop) {
    const ctx = this.ctx;
    const ch = s.chain;
    const now = ctx.currentTime;
    const at = now + (delay || 0) + (s._stealDelay || 0);
    s._stealDelay = 0;
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    src.loop = !!loop;
    src.playbackRate.value = s.rate * s.pitch;
    src.connect(ch.g);
    // bus routing
    const out = ch.p || ch.f;
    if (ch.bus !== s.bus) {
      try {
        out.disconnect();
      } catch (_) {
        /* not connected */
      }
      out.connect(this.buses[s.bus] || this.buses.sfx);
      ch.bus = s.bus;
    }
    this._applySpatial(ch, s, at, true);
    try {
      src.start(at, offset || 0);
    } catch (_) {
      src.start(at);
    }
    ch.src = src;
    if (!s.t0) s.t0 = at;
    s.endT = loop ? Infinity : at + (s.buffer.duration - (offset || 0)) / (s.rate * s.pitch) + 0.05;
  },

  /** spatial + volume params of a chain (instant at start, smoothed afterwards) */
  _applySpatial(ch, s, t, instant) {
    let g = s.vol * (s.meta && s.meta.gain !== undefined ? s.meta.gain : 1);
    let cut = s.lowpass || 20000;
    let pan = s.pan;
    let dop = 1;
    if (s.hasPos && s.bus !== 'ui' && s.bus !== 'music') {
      spatial(s.x, s.y, s.z, s.ref, s.max);
      g *= SP.gain;
      cut = Math.min(cut, SP.cut);
      pan = SP.pan;
      if (s.loop && s._posT >= 0) dop = dopplerOf(s);
    }
    if (g > 4) g = 4;
    if (instant) {
      ch.g.gain.cancelScheduledValues(t);
      ch.g.gain.setValueAtTime(0, Math.max(0, t - 0.001));
      ch.g.gain.linearRampToValueAtTime(g, t + 0.004);
      ch.f.frequency.setValueAtTime(cut, t);
      if (ch.p) ch.p.pan.setValueAtTime(pan, t);
      ch._g = g;
      ch._c = cut;
      ch._p = pan;
      return;
    }
    if (Math.abs(g - ch._g) > ch._g * 0.02 + 0.0005) {
      ch.g.gain.setTargetAtTime(g, t, 0.04);
      ch._g = g;
    }
    if (Math.abs(cut - ch._c) > ch._c * 0.03) {
      ch.f.frequency.setTargetAtTime(cut, t, 0.05);
      ch._c = cut;
    }
    if (ch.p && Math.abs(pan - ch._p) > 0.01) {
      ch.p.pan.setTargetAtTime(pan, t, 0.04);
      ch._p = pan;
    }
    if (s.loop && ch.src && Math.abs(dop - s.doppler) > 0.002) {
      s.doppler = dop;
      ch.src.playbackRate.setTargetAtTime(s.rate * s.pitch * dop, t, 0.06);
    }
  },

  /** stop the physical voice of s (fade s), keep s logical state as is */
  _freeChain(s, fade) {
    const ch = s.chain;
    s.chain = null;
    if (!ch) return;
    const ctx = this.ctx;
    const src = ch.src;
    ch.src = null;
    ch.snd = null;
    if (!ctx) return;
    const t = ctx.currentTime;
    const f = Math.max(0.004, fade || 0);
    try {
      ch.g.gain.cancelScheduledValues(t);
      ch.g.gain.setValueAtTime(ch.g.gain.value, t);
      ch.g.gain.linearRampToValueAtTime(0, t + f);
      if (src) src.stop(t + f + 0.01);
    } catch (_) {
      /* already stopped */
    }
    ch._g = 0;
    ch.busyUntil = t + f + 0.015;
    if (src) this._grave.push({ t: t + f + 0.05, fn: () => src.disconnect() });
  },

  _release(s, fade) {
    if (s.loop) {
      const i = this._loops.indexOf(s);
      if (i >= 0) this._loops.splice(i, 1);
    }
    this._freeChain(s, fade);
  },

  // ---- internals: engines -----------------------------------------------------------------------

  _engineStop(h) {
    const i = this._engines.indexOf(h);
    if (i >= 0) this._engines.splice(i, 1);
    this._dropEngineVoice(h, 0.3);
  },

  _dropEngineVoice(h, fade) {
    const v = h.voice;
    const ch = h.chain;
    h.voice = null;
    h.chain = null;
    if (!v) return;
    const tEnd = v.stop(fade);
    this._grave.push({
      t: tEnd,
      fn: () => {
        v.dispose();
        if (ch) ch.snd = null;
      },
    });
  },

  _updateEngines(rdt, now) {
    const list = this._engines;
    if (!list.length) return;
    // rank every ~0.25 s: nearest (by audible gain) first
    this._engRankT -= rdt;
    if (this._engRankT <= 0) {
      this._engRankT = 0.25;
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        let sc = h.vol * (0.6 + 0.4 * Math.min(1, h.load + h.rpm * 0.5));
        if (h.hasPos) {
          spatial(h.x, h.y, h.z, 5, h.kind === 'jet' || h.kind === 'heli' ? 1200 : 220);
          sc *= SP.gain;
        }
        if (h.kind === 'none') sc = 0;
        h.score = sc * (h.voice ? 1.25 : 1); // hysteresis
      }
      const sorted = list.slice().sort(byScore);
      for (let i = 0; i < sorted.length; i++) {
        const h = sorted[i];
        const want = i < MAX_ENGINES && h.score > 0.004;
        if (!want && h.voice) this._dropEngineVoice(h, 0.25);
        else if (want && !h.voice) {
          const ch = this._engChains.find((c) => !c.snd);
          if (!ch) continue;
          ch.snd = h;
          h.chain = ch;
          try {
            if (h.profile.tracks && !this._shared.tracks) this._shared.tracks = this._buffer('_tracks', 0, '_tracks');
            h.voice = new EngineVoice(this.ctx, ch.g, h.kind, this._shared);
            h._dirty = true;
          } catch (err) {
            ch.snd = null;
            h.chain = null;
            h.voice = null;
            if (!this._engErr) {
              this._engErr = true;
              console.warn('[MUGEN] audio: engine voice failed', err && err.message);
            }
          }
        }
      }
    }
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      const ch = h.chain;
      if (!h.voice || !ch) continue;
      // spatial
      let g = h.vol;
      let cut = 20000;
      let pan = 0;
      let dop = 1;
      if (h.hasPos) {
        spatial(h.x, h.y, h.z, 5, h.kind === 'jet' || h.kind === 'heli' ? 1200 : 220);
        g *= SP.gain;
        cut = SP.cut;
        pan = SP.pan;
        dop = dopplerOf(h);
      }
      ch.g.gain.setTargetAtTime(g, now, 0.05);
      if (Math.abs(cut - ch._c) > ch._c * 0.03) {
        ch.f.frequency.setTargetAtTime(cut, now, 0.05);
        ch._c = cut;
      }
      if (ch.p && Math.abs(pan - ch._p) > 0.01) {
        ch.p.pan.setTargetAtTime(pan, now, 0.05);
        ch._p = pan;
      }
      if (h._dirty || Math.abs(dop - h.doppler) > 0.003) {
        h.doppler = dop;
        h._dirty = false;
        h.voice.set(h, dop);
      }
      if (h._popT >= 0) {
        h._popT -= rdt;
        if (h._popT < 0 && h.hasPos) {
          _pp.x = h.x;
          _pp.y = h.y;
          _pp.z = h.z;
          this.play('_backfire', { pos: _pp, volume: 0.55 * h.vol });
          if (Math.random() < 0.4) h._popT = 0.08 + Math.random() * 0.1;
        }
      }
    }
  },
});

const EMPTY = {};
const SIREN_BY_ID = { ambulance: 'siren_ambulance', fire_truck: 'siren_fire' };

/** Japanese emergency vehicles sound different: pick the siren by the vehicle at pos */
function sirenFor(pos) {
  try {
    const V = G.vehicles;
    if (V && typeof V.nearest === 'function') {
      const v = V.nearest(pos, 4);
      const id = v && v.def && v.def.id;
      if (id && SIREN_BY_ID[id]) return SIREN_BY_ID[id];
    }
  } catch (_) {
    /* vehicles not ready */
  }
  return 'siren';
}
const _pp = { x: 0, y: 0, z: 0 };

function byScore(a, b) {
  return b.score - a.score;
}

/** doppler factor for a moving handle (uses SP.u* from the last spatial() call) */
function dopplerOf(h) {
  if (SP.dist < 1) return 1;
  const vs = h.vx * SP.ux + h.vy * SP.uy + h.vz * SP.uz; // source moving away (+)
  const vl = L.vx * SP.ux + L.vy * SP.uy + L.vz * SP.uz; // listener moving towards source (+)
  let f = (SPEED_OF_SOUND + vl) / (SPEED_OF_SOUND + vs);
  if (!(f === f)) f = 1;
  return f < 0.7 ? 0.7 : f > 1.4 ? 1.4 : f;
}

export { SFX_META };
export default audio;
