// MUGEN CITY — procedural radio (G.radio, ARCHITECTURE §17).
//
//   G.radio.stations  [{id, name, genre, color, index}]   G.radio.current  station | null (off)
//   G.radio.setStation(i | null), G.radio.next(), G.radio.prev(), G.radio.index (-1 = off)
//   G.radio.nowPlaying() → {station, title, artist, section, bar, bpm} | null
//   G.radio.handlesVehicles (false: vphys tunes the player's car to vehicle.radioStation)
//   G.radio.renderOffline(index, seconds, {clock}) → Promise<{buffer, stats}> (tests / analysis)
//
// Eight fictional stations, each an endless generative piece (music.js) played by sampled synth
// instruments (inst.js) through a small mixer: per-instrument channel (gain, pan, reverb + delay
// sends) → sidechain duck → tone lowpass → G.audio music bus. A lookahead scheduler queues one
// bar at a time ~1.2 s ahead of the AudioContext clock (main-thread hitches never glitch the
// music), with a voice cap. A station's position is a pure function of its clock, so stations
// "keep playing" while you are away. Events: `radio:change {station, index}`, `radio:track
// {station, title, artist}`. Registers the phone app ミュージック (station list + volume).

import { G, registerSystem } from '../core/game.js';
import { STATIONS, STYLE_TRIM, songAt, locate, barEvents, stationInstruments } from './music.js';
import { INSTRUMENTS, renderInstrument } from './inst.js';
import { hash } from './dsp.js';

const LOOKAHEAD = 1.2;
const VOICE_CAP = 14;
const PRIO = { drum: 4, bass: 3, lead: 3, comp: 2, pad: 1 };

const stationList = STATIONS.map((s, i) => ({ id: s.id, name: s.name, genre: s.genre, color: s.color, index: i }));
const OFFSETS = STATIONS.map((s) => hash(s.id, 4242) % 5400);

// ------------------------------------------------------------------------------------------------
// sample bank (per AudioContext)
// ------------------------------------------------------------------------------------------------

class Bank {
  constructor(ctx) {
    this.ctx = ctx;
    this.map = new Map(); // id → [{root, buffer}]
    this.bytes = 0;
    this.ir = null;
  }
  has(id) {
    return this.map.has(id);
  }
  /** render one instrument (all roots) synchronously */
  load(id) {
    if (this.map.has(id)) return;
    const def = INSTRUMENTS[id];
    if (!def) {
      this.map.set(id, []);
      return;
    }
    const arr = [];
    for (const root of def.roots) {
      const r = renderInstrument(id, root);
      if (!r) continue;
      const b = this.ctx.createBuffer(1, r.x.length, r.sr);
      b.copyToChannel(r.x, 0);
      this.bytes += r.x.length * 4;
      arr.push({ root, buffer: b });
    }
    this.map.set(id, arr);
  }
  /** generator rendering a list of instruments, one root per step (for G.jobs) */
  *loadAll(ids) {
    for (const id of ids) {
      if (this.map.has(id)) continue;
      const def = INSTRUMENTS[id];
      if (!def) {
        this.map.set(id, []);
        continue;
      }
      const arr = [];
      for (const root of def.roots) {
        const r = renderInstrument(id, root);
        if (r) {
          const b = this.ctx.createBuffer(1, r.x.length, r.sr);
          b.copyToChannel(r.x, 0);
          this.bytes += r.x.length * 4;
          arr.push({ root, buffer: b });
        }
        yield;
      }
      this.map.set(id, arr);
    }
  }
  /** nearest sample for a midi note */
  sample(id, midi) {
    const arr = this.map.get(id);
    if (!arr || !arr.length) return null;
    let best = arr[0];
    for (let i = 1; i < arr.length; i++) if (Math.abs(arr[i].root - midi) < Math.abs(best.root - midi)) best = arr[i];
    return best;
  }
  /** drop instruments not in keep (memory budget when switching stations) */
  trim(keep) {
    for (const [id, arr] of this.map) {
      if (keep.has(id)) continue;
      for (const s of arr) this.bytes -= s.buffer.length * 4;
      this.map.delete(id);
    }
  }
  /** procedural stereo reverb impulse response */
  reverbIR() {
    if (this.ir) return this.ir;
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const len = Math.round(sr * 2.4);
    const b = ctx.createBuffer(2, len, sr);
    let seed = 777;
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const w = (seed / 4294967296) * 2 - 1;
        const t = i / sr;
        // darker as it decays
        const k = 0.15 + 0.8 * Math.exp(-t * 2.2);
        lp += (w - lp) * k;
        d[i] = lp * Math.exp(-t * 2.6) * (t < 0.012 ? t / 0.012 : 1);
      }
      // early reflections
      for (const [tt, g] of [[0.013, 0.5], [0.021, 0.35], [0.034, 0.3], [0.047, 0.22]]) {
        const idx = Math.round((tt + c * 0.003) * sr);
        if (idx < len) d[idx] += g;
      }
    }
    this.ir = b;
    return b;
  }
}

// ------------------------------------------------------------------------------------------------
// station player
// ------------------------------------------------------------------------------------------------

function onNoteEnd() {
  try {
    this.disconnect();
    if (this._g) this._g.disconnect();
  } catch (_) {
    /* ignore */
  }
  this._g = null;
}

let _ceilCurve = null;
/** soft-knee ceiling curve: linear to ±0.6, then tanh towards ±0.95 (never reaches ±0.99) */
function ceilingCurve() {
  if (_ceilCurve) return _ceilCurve;
  const N = 4097;
  const T = 0.6;
  const C = 0.95;
  const c = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= T ? a : T + (C - T) * Math.tanh((a - T) / (C - T));
    c[i] = x < 0 ? -y : y;
  }
  _ceilCurve = c;
  return c;
}

/** linear gain for a style's loudness trim */
function trimGain(style) {
  const db = STYLE_TRIM[style] || 0;
  return Math.pow(10, db / 20);
}

class StationPlayer {
  /**
   * @param {BaseAudioContext} ctx
   * @param {AudioNode} dest
   * @param {number} si station index
   * @param {Bank} bank
   * @param {{onTrack?: Function}} [opts]
   */
  constructor(ctx, dest, si, bank, opts) {
    this.ctx = ctx;
    this.si = si;
    this.bank = bank;
    this.opts = opts || {};
    this.st = STATIONS[si];
    const g = (v) => {
      const n = ctx.createGain();
      n.gain.value = v;
      return n;
    };
    this.out = g(0);
    this.out.connect(dest);
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 12000;
    this.tone.Q.value = 0.5;
    // gentle bus glue / peak control (also keeps offline renders below full scale)
    this.glue = ctx.createDynamicsCompressor();
    this.glue.threshold.value = -12;
    this.glue.knee.value = 8;
    this.glue.ratio.value = 4;
    this.glue.attack.value = 0.004;
    this.glue.release.value = 0.18;
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 24;
    this.hp.Q.value = 0.6;
    // peak ceiling: the compressor is not brick-wall (fast transients and dense chords overshoot
    // it), so a soft saturator caps every sample at ±0.95 — transparent below ±0.6
    this.ceil = ctx.createWaveShaper();
    this.ceil.curve = ceilingCurve();
    this.ceil.oversample = 'none';
    // loudness trim per style (music.js STYLE_TRIM) ahead of the glue, so stations match in RMS
    // while the compressor and the ceiling still guard the peaks
    this.trim = g(1);
    this.tone.connect(this.trim).connect(this.hp).connect(this.glue).connect(this.ceil).connect(this.out);
    this.mixBus = g(0.9);
    this.mixBus.connect(this.tone);
    this.duck = g(1);
    this.duck.connect(this.mixBus);
    this.drumBus = g(1);
    this.drumBus.connect(this.mixBus);
    this.rev = ctx.createConvolver();
    this.rev.buffer = bank.reverbIR();
    this.revRet = g(0.9);
    this.rev.connect(this.revRet).connect(this.tone);
    this.dly = ctx.createDelay(2);
    this.dly.delayTime.value = 0.36;
    this.dlyFb = g(0.32);
    this.dlyLp = ctx.createBiquadFilter();
    this.dlyLp.type = 'lowpass';
    this.dlyLp.frequency.value = 2600;
    this.dlyRet = g(0.7);
    this.dly.connect(this.dlyLp).connect(this.dlyFb).connect(this.dly);
    this.dlyLp.connect(this.dlyRet).connect(this.tone);
    this.chans = new Map();
    this.active = []; // [{t0, t1}] scheduled notes (voice cap)
    this.song = null;
    this.bar = 0;
    this.barT = 0;
    this.started = false;
    this.stopped = false;
    this.notes = 0;
    this.skipped = 0;
    this.trackQueue = [];
  }

  channel(id, drum) {
    let ch = this.chans.get(id);
    if (ch) return ch;
    const ctx = this.ctx;
    const def = INSTRUMENTS[id] || {};
    const S = this.song ? this.song.S : null;
    const inp = ctx.createGain();
    inp.gain.value = def.gain || 0.4;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const last = pan || inp;
    if (pan) inp.connect(pan);
    last.connect(drum ? this.drumBus : this.duck);
    const rs = ctx.createGain();
    const ds = ctx.createGain();
    const revAmt = S ? S.rev : 0.2;
    const dlyAmt = S ? S.dly : 0.1;
    const kind = drum ? 'drum' : /pad|strings|choir/.test(id) ? 'pad' : /lead|bell|vibes|shaku|pluck|lead_gtr|lead_sq/.test(id) ? 'lead' : 'comp';
    rs.gain.value = revAmt * (kind === 'drum' ? (id.indexOf('snare') >= 0 || id === 'clap' || id === 'taiko' ? 0.8 : 0.25) : kind === 'pad' ? 1.2 : 1);
    ds.gain.value = kind === 'lead' || id === 'pluck' ? dlyAmt * 1.4 : kind === 'drum' ? 0 : dlyAmt * 0.4;
    last.connect(rs).connect(this.rev);
    last.connect(ds).connect(this.dly);
    ch = { inp, pan, kind, nodes: [inp, pan, rs, ds] };
    this.chans.set(id, ch);
    return ch;
  }

  /** start playing at the station clock (seconds); `at` = ctx time for clock */
  start(clock, at, fadeIn) {
    const ctx = this.ctx;
    const loc = locate(this.si, clock);
    this.song = loc.song;
    this.applySong(at);
    this.bar = loc.bar;
    this.barT = at - loc.offset;
    this.skipBefore = at;
    this.started = true;
    const f = fadeIn === undefined ? 0.6 : fadeIn;
    this.out.gain.setValueAtTime(0, Math.max(0, at - 0.01));
    this.out.gain.linearRampToValueAtTime(1, at + f);
    void ctx;
  }

  applySong(t) {
    const S = this.song.S;
    const ctx = this.ctx;
    const tt = Math.max(ctx.currentTime, t);
    this.dly.delayTime.setValueAtTime(Math.min(1.9, this.song.spb * 0.75), tt);
    this.tone.frequency.setValueAtTime(S.tone || 12000, tt);
    this.trim.gain.setValueAtTime(trimGain(this.song.style), tt);
    // channel sends follow the style (new channels pick it up on creation)
    for (const [id, ch] of this.chans) {
      void id;
      void ch;
    }
  }

  /** schedule bars up to ctx time `horizon` */
  schedule(horizon) {
    if (!this.started || this.stopped) return;
    const ctx = this.ctx;
    // fell behind (long hitch): jump forward, never schedule into the past
    if (this.barT + this.song.barSec < ctx.currentTime - 0.05) {
      const lag = ctx.currentTime - this.barT;
      const skip = Math.floor(lag / this.song.barSec);
      this.bar += skip;
      this.barT += skip * this.song.barSec;
      this.skipBefore = ctx.currentTime + 0.05;
    }
    let guard = 0;
    while (this.barT < horizon && guard++ < 8) {
      if (this.bar >= this.song.bars) {
        const k = this.song.index + 1;
        this.song = songAt(this.si, k);
        this.bar = 0;
        this.applySong(this.barT);
        this.trackQueue.push({ t: this.barT, song: this.song });
      }
      this.scheduleBar(this.song, this.bar, this.barT);
      this.barT += this.song.barSec;
      this.bar++;
    }
  }

  scheduleBar(song, bar, t0) {
    const be = barEvents(song, bar);
    const S = song.S;
    const spb = song.spb;
    const ctx = this.ctx;
    const skip = this.skipBefore || 0;
    // prune voice bookkeeping
    const act = this.active;
    for (let i = act.length - 1; i >= 0; i--) if (act[i].t1 < t0) act.splice(i, 1);
    // priority order: drums, bass, lead, comp, pad
    const evs = be.events;
    for (const e of evs) {
      const def = INSTRUMENTS[e.inst];
      e._k = e.drum ? 'drum' : e.inst === S.bassInst ? 'bass' : e.inst === S.lead || e.inst === S.leadAlt ? 'lead' : def && def.loop && def.att > 0.2 ? 'pad' : 'comp';
    }
    evs.sort((a, b) => PRIO[b._k] - PRIO[a._k] || a.beat - b.beat);
    for (const e of evs) {
      let beat = e.beat;
      // swing on the off-beat 16ths
      if (S.swing && !e.drum) {
        const st = Math.round(beat * 4);
        if (Math.abs(beat * 4 - st) < 0.01 && st % 2 === 1) beat += S.swing * 0.25;
      } else if (S.swing && e.drum) {
        const st = Math.round(beat * 4);
        if (st % 2 === 1) beat += S.swing * 0.25;
      }
      let t = t0 + beat * spb;
      if (!S.quant) t += (Math.random() - 0.5) * (e.drum ? 0.006 : 0.012);
      if (t < skip) continue;
      const smp = this.bank.sample(e.inst, e.midi);
      if (!smp) continue;
      const def = INSTRUMENTS[e.inst];
      const durSec = Math.max(0.05, e.dur * spb);
      const rel = def.rel || 0.05;
      const tEnd = e.drum ? t + Math.min(smp.buffer.duration, Math.max(durSec, 0.2) + (def.dur > 1 ? def.dur : 0.4)) : t + durSec + rel;
      // voice cap (drums are short: count them at half weight)
      let n = 0;
      for (let i = 0; i < act.length; i++) if (act[i].t0 <= t && act[i].t1 > t) n += act[i].w;
      const w = e.drum ? 0.5 : 1;
      if (n + w > VOICE_CAP && !(e.drum && e.inst === S.kit.k)) {
        this.skipped++;
        continue;
      }
      act.push({ t0: t, t1: tEnd, w });
      const src = ctx.createBufferSource();
      src.buffer = smp.buffer;
      let rate = e.drum ? 1 : Math.pow(2, (e.midi - smp.root) / 12);
      if (S.detune && !e.drum) rate *= Math.pow(2, ((Math.random() - 0.5) * S.detune) / 1200);
      src.playbackRate.value = rate;
      if (def.loop && !e.drum) {
        src.loop = true;
        src.loopStart = def.loop[0];
        src.loopEnd = Math.min(def.loop[1], smp.buffer.duration);
      }
      const gn = ctx.createGain();
      const vel = e.vel * e.vel;
      const att = def.att || 0;
      if (att > 0.003) {
        gn.gain.setValueAtTime(0, t);
        gn.gain.linearRampToValueAtTime(vel, t + Math.min(att, durSec * 0.8));
      } else gn.gain.setValueAtTime(vel, t);
      if (!e.drum) {
        gn.gain.setValueAtTime(vel, Math.max(t + Math.min(att, durSec * 0.8), t + durSec - 0.001));
        gn.gain.setTargetAtTime(0, t + durSec, Math.max(0.01, rel / 3));
      }
      const ch = this.channel(e.inst, e.drum);
      if (ch.pan && e.pan) {
        // per-note pan via a tiny offset of the channel pan is not possible; use a dedicated panner
        const p = ctx.createStereoPanner();
        p.pan.value = e.pan;
        src.connect(gn).connect(p).connect(ch.inp);
        src._p = p;
      } else src.connect(gn).connect(ch.inp);
      src._g = gn;
      src.onended = onNoteEnd;
      try {
        src.start(t);
        src.stop(tEnd + 0.05);
      } catch (_) {
        /* ignore */
      }
      this.notes++;
    }
    // sidechain pump on every kick
    if (S.side) {
      const d = this.duck.gain;
      for (const kb of be.kick) {
        const tk = t0 + kb * spb;
        if (tk < skip) continue;
        d.setValueAtTime(1 - S.side, tk);
        d.setTargetAtTime(1, tk + 0.01, spb * 0.16);
      }
    }
  }

  /** number of scheduled notes sounding at time t (voice-cap bookkeeping; drums count 0.5) */
  voicesAt(t) {
    let n = 0;
    for (const a of this.active) if (a.t0 <= t && a.t1 >= t) n += a.w || 1;
    return n;
  }

  /** fade out and stop; returns ctx time when nodes can be released */
  stop(fade) {
    if (this.stopped) return this.ctx.currentTime;
    this.stopped = true;
    const t = this.ctx.currentTime;
    const f = fade === undefined ? 0.5 : fade;
    try {
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setValueAtTime(this.out.gain.value, t);
      this.out.gain.linearRampToValueAtTime(0, t + f);
    } catch (_) {
      /* ignore */
    }
    return t + f + LOOKAHEAD + 0.5;
  }

  dispose() {
    try {
      this.out.disconnect();
      this.tone.disconnect();
      this.trim.disconnect();
      this.glue.disconnect();
      this.hp.disconnect();
      this.mixBus.disconnect();
      this.duck.disconnect();
      this.drumBus.disconnect();
      this.rev.disconnect();
      this.revRet.disconnect();
      this.dly.disconnect();
      this.dlyFb.disconnect();
      this.dlyLp.disconnect();
      this.dlyRet.disconnect();
      for (const ch of this.chans.values()) for (const n of ch.nodes) if (n) n.disconnect();
    } catch (_) {
      /* ignore */
    }
    this.chans.clear();
  }
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

export const radio = registerSystem({
  name: 'radio',
  order: 21,

  stations: stationList,
  /** index of the playing station, -1 = off */
  index: -1,
  /** the playing station or null */
  current: null,
  /** true would mean the radio picks stations for vehicles itself (vphys does it) */
  handlesVehicles: false,
  /** debug counters */
  stats: { notes: 0, skipped: 0, switches: 0, loads: 0 },

  _player: null,
  _bank: null,
  _loading: null,
  _pendingIndex: -1,
  _grave: [],

  /** station clock (seconds) — deterministic per station + time */
  clock(i) {
    const now = G.time ? G.time.now : 0;
    return now + (OFFSETS[i] || 0);
  },

  /** setStation(i | null) — tunes to station i (wraps), null / -1 switches the radio off. */
  setStation(i) {
    const n = STATIONS.length;
    const idx = i === null || i === undefined || i < 0 || !Number.isFinite(+i) ? -1 : (((+i | 0) % n) + n) % n;
    if (idx === this.index) return;
    this.index = idx;
    this.current = idx < 0 ? null : stationList[idx];
    if (idx >= 0) this._lastIndex = idx;
    this.stats.switches++;
    G.events.emit('radio:change', { station: this.current, index: idx });
    this._tune(idx);
  },

  /** next() → the new station (null = off; "off" is one step of the cycle). */
  next() {
    this.setStation(this.index + 1 >= STATIONS.length ? null : this.index + 1);
    return this.current;
  },

  /** prev() → the new station (null = off). */
  prev() {
    this.setStation(this.index < 0 ? STATIONS.length - 1 : this.index - 1 < 0 ? null : this.index - 1);
    return this.current;
  },

  /** nowPlaying(i?) → {station, title, artist, section, bar, bpm} | null (any station: it keeps playing) */
  nowPlaying(i) {
    const idx = i === undefined ? this.index : i;
    if (idx < 0 || idx >= STATIONS.length) return null;
    try {
      const loc = locate(idx, this.clock(idx));
      const s = loc.song;
      let section = 'ident';
      for (const sec of s.sections) if (loc.bar >= sec.start) section = sec.name;
      return { station: stationList[idx], title: s.title, artist: s.artist, section, bar: loc.bar, bars: s.bars, bpm: s.bpm, style: s.style, song: s.index };
    } catch (_) {
      return null;
    }
  },

  /** playing → true when music is actually being scheduled */
  get playing() {
    return !!(this._player && this._player.started && !this._player.stopped);
  },

  _tune(idx) {
    const A = G.audio;
    const ctx = A && A.ctx;
    // fade the old player
    if (this._player) {
      const p = this._player;
      this._player = null;
      if (ctx) {
        const tEnd = p.stop(0.35);
        this._grave.push({ t: tEnd, p });
      } else p.dispose();
    }
    if (this._loading) {
      this._loading.cancel();
      this._loading = null;
    }
    this._pendingIndex = idx;
    if (idx < 0 || !ctx) return;
    if (A.play) A.play('_radio_tune', { volume: 0.45 });
    this._ensureBank(ctx);
    const st = STATIONS[idx];
    const need = stationInstruments(st);
    // free other stations' instruments when over budget
    if (this._bank.bytes > 16 * 1048576) this._bank.trim(new Set(need));
    const missing = need.filter((id) => !this._bank.has(id));
    if (!missing.length) {
      this._startPlayer(idx, 0.25);
      return;
    }
    if (G.jobs && G.jobs.add) {
      const bank = this._bank;
      this.stats.loads++;
      this._loading = G.jobs.add(bank.loadAll(missing), { priority: 6, key: 'radio-bank' });
      this._loadingIdx = idx;
    } else {
      for (const id of missing) this._bank.load(id);
      this._startPlayer(idx, 0.25);
    }
  },

  _ensureBank(ctx) {
    if (!this._bank || this._bank.ctx !== ctx) this._bank = new Bank(ctx);
  },

  _startPlayer(idx, delay) {
    const A = G.audio;
    const ctx = A && A.ctx;
    if (!ctx || idx !== this.index || idx < 0) return;
    const dest = A.buses && A.buses.music ? A.buses.music : ctx.destination;
    const p = new StationPlayer(ctx, dest, idx, this._bank);
    const at = ctx.currentTime + (delay || 0.05);
    p.start(this.clock(idx) + (delay || 0.05), at, 0.7);
    this._player = p;
    this._lastSong = p.song.index;
    p.schedule(ctx.currentTime + LOOKAHEAD);
  },

  init() {
    G.events.on('audio:ready', () => {
      // a station chosen before audio existed starts now
      if (this.index >= 0 && !this._player) this._tune(this.index);
    });
    G.events.on('app:visible', () => {
      // resync after the background (the clock kept its place)
      if (this.index >= 0 && this._player) this._tune(this.index);
    });
    if (G.debug && G.debug.register) G.debug.register('radioInfo', () => this.info());
  },

  start() {
    this._registerPhoneApp();
  },

  update() {
    // radio button cycles stations while driving (hold opens the wheel in touch.js)
    const p = G.player;
    if (p && p.vehicle && p.seat === 0 && G.input && G.input.btn && G.input.btn('radio').pressed) {
      const s = this.next();
      if (G.ui && G.ui.notify) G.ui.notify(s ? s.name : 'ラジオ オフ', { icon: 'radio', sub: s ? s.genre : '', duration: 2 });
    }
    const A = G.audio;
    const ctx = A && A.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    // instrument loading finished?
    if (this._loading && this._loading.done) {
      this._loading = null;
      this._startPlayer(this._loadingIdx, 0.05);
    }
    const pl = this._player;
    if (pl) {
      pl.schedule(now + LOOKAHEAD);
      this.stats.notes = pl.notes;
      this.stats.skipped = pl.skipped;
      // song changes → HUD popup when the new song actually starts
      const q = pl.trackQueue;
      while (q.length && q[0].t <= now) {
        const tr = q.shift();
        const st = stationList[this.index];
        G.events.emit('radio:track', { station: st, title: tr.song.title, artist: tr.song.artist });
        if (st && G.ui && G.ui.notify && G.player && G.player.vehicle) G.ui.notify(st.name, { icon: 'radio', sub: '「' + tr.song.title + '」' + tr.song.artist, duration: 3 });
        this._refreshApp();
      }
    }
    const gr = this._grave;
    for (let i = gr.length - 1; i >= 0; i--) {
      if (now >= gr[i].t) {
        gr[i].p.dispose();
        gr.splice(i, 1);
      }
    }
  },

  info() {
    const pl = this._player;
    return {
      index: this.index,
      playing: this.playing,
      loading: !!this._loading,
      song: pl && pl.song ? { title: pl.song.title, artist: pl.song.artist, bpm: pl.song.bpm, bar: pl.bar, bars: pl.song.bars, style: pl.song.style } : null,
      scheduled: pl ? pl.active.length : 0,
      voices: pl ? pl.voicesAt(pl.ctx.currentTime) : 0,
      bankMB: this._bank ? +(this._bank.bytes / 1048576).toFixed(2) : 0,
      graves: this._grave.length,
      stats: Object.assign({}, this.stats),
    };
  },

  /**
   * renderOffline(index, seconds = 30, {clock, sampleRate}) → Promise<{buffer, stats, notes, skipped}>
   * Renders a station through an OfflineAudioContext (tests / analysis; synchronous sample render).
   */
  async renderOffline(index, seconds, opts) {
    const o = opts || {};
    const sec = Math.max(1, Math.min(120, seconds || 30));
    const sr = o.sampleRate || 32000;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC) return null;
    const ctx = new OAC(2, Math.round(sr * sec), sr);
    const bank = new Bank(ctx);
    const idx = Math.max(0, Math.min(STATIONS.length - 1, index | 0));
    for (const id of stationInstruments(STATIONS[idx])) bank.load(id);
    const p = new StationPlayer(ctx, ctx.destination, idx, bank);
    p.start(o.clock || 0, 0, 0.01);
    for (let n = 0; n < 200 && p.barT < sec + 0.5; n++) p.schedule(sec + 0.5);
    const buffer = await ctx.startRendering();
    p.dispose();
    const L = buffer.getChannelData(0);
    const R = buffer.getChannelData(1);
    let peak = 0;
    let sum = 0;
    let dc = 0;
    let nan = 0;
    let clip = 0;
    let silentWin = 0;
    const win = Math.round(sr * 0.25);
    let ws = 0;
    let wc = 0;
    let nw = 0;
    for (let i = 0; i < L.length; i++) {
      const v = (L[i] + R[i]) * 0.5;
      if (v !== v) {
        nan++;
        continue;
      }
      const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (a > peak) peak = a;
      if (a >= 0.999) clip++;
      sum += v * v;
      dc += v;
      ws += v * v;
      if (++wc === win) {
        nw++;
        if (Math.sqrt(ws / win) < 0.002) silentWin++;
        ws = 0;
        wc = 0;
      }
    }
    return {
      buffer,
      stats: { peak, rms: Math.sqrt(sum / L.length), dc: dc / L.length, nan, clip, silence: silentWin / Math.max(1, nw), notes: p.notes, skipped: p.skipped, song: p.song.title, bpm: p.song.bpm, style: p.song.style, bankMB: bank.bytes / 1048576 },
    };
  },

  /**
   * loudness(index, {clocks, seconds, sampleRate}) → Promise<{db, dbs, peak}>
   * Station loudness for calibration / tests: offline renders at several station clocks (different
   * songs), cut into 0.4 s blocks and gated like broadcast loudness meters (blocks under -50 dBFS
   * or 10 dB below the ungated mean are ignored, so intros and breaks do not skew it). db is the
   * gated mean RMS in dBFS, dbs the plain RMS of each render, peak the max sample.
   */
  async loudness(index, opts) {
    const o = opts || {};
    const clocks = o.clocks || [30, 330, 760, 1240, 1810, 2470];
    const sr = o.sampleRate || 16000;
    const dbs = [];
    const blocks = [];
    let peak = 0;
    const blk = Math.round(sr * 0.4);
    for (const c of clocks) {
      const r = await this.renderOffline(index, o.seconds || 6, { clock: c, sampleRate: sr });
      if (!r) return null;
      dbs.push(20 * Math.log10(Math.max(1e-6, r.stats.rms)));
      if (r.stats.peak > peak) peak = r.stats.peak;
      const L = r.buffer.getChannelData(0);
      const R = r.buffer.getChannelData(1);
      for (let s0 = 0; s0 + blk <= L.length; s0 += blk) {
        let e = 0;
        for (let i = s0; i < s0 + blk; i++) e += (L[i] * L[i] + R[i] * R[i]) * 0.5;
        blocks.push(e / blk);
      }
    }
    const gate = (min) => {
      let sum = 0;
      let n = 0;
      for (const e of blocks) {
        if (e > min) {
          sum += e;
          n++;
        }
      }
      return n ? sum / n : 1e-12;
    };
    const ungated = gate(1e-5); // -50 dBFS absolute gate
    const db = 10 * Math.log10(gate(Math.max(1e-5, ungated * 0.1)));
    return { db, dbs, peak };
  },

  // ---- phone app ----------------------------------------------------------------------------------

  _app: null,
  _lastIndex: -1,

  _refreshApp() {
    const a = this._app;
    if (a && a.render && a.node && a.node.isConnected) a.render();
  },

  _registerPhoneApp() {
    const ui = G.ui;
    if (!ui || typeof ui.registerPhoneApp !== 'function') return;
    const self = this;
    const app = { node: null, render: null };
    this._app = app;
    const onChange = () => self._refreshApp();
    try {
      ui.registerPhoneApp({
        id: 'music',
        name: 'ミュージック',
        icon: 'music',
        color: '#FF3D71',
        order: 45,
        render(container) {
          app.node = container;
          app.render = () => renderMusicApp(container, self);
          app.render();
        },
        onOpen() {
          G.events.on('radio:change', onChange);
          G.events.on('radio:track', onChange);
        },
        onClose() {
          G.events.off('radio:change', onChange);
          G.events.off('radio:track', onChange);
          app.node = null;
        },
      });
    } catch (err) {
      console.warn('[MUGEN] radio: phone app registration failed', err && err.message);
    }
  },
});

// ------------------------------------------------------------------------------------------------
// phone app UI (DOM)
// ------------------------------------------------------------------------------------------------

const APP_CSS = `
.mg-mu{display:flex;flex-direction:column;gap:12px;padding:4px 2px 16px;font-family:"Hiragino Sans","Noto Sans JP","Yu Gothic",system-ui,sans-serif;color:#fff}
.mg-mu-now{position:relative;overflow:hidden;border-radius:18px;padding:16px;background:linear-gradient(135deg,rgba(255,61,113,.28),rgba(45,226,230,.18));border:1px solid rgba(255,255,255,.12)}
.mg-mu-now .lbl{font-size:11px;letter-spacing:.12em;color:rgba(255,255,255,.7)}
.mg-mu-now .st{font-size:21px;font-weight:800;margin-top:4px;padding-right:44px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-mu-now .lbl,.mg-mu-now .tr{padding-right:44px}
.mg-mu-now .tr{font-size:13px;margin-top:6px;color:rgba(255,255,255,.88);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-mu-eq{position:absolute;right:14px;top:16px;display:flex;gap:3px;align-items:flex-end;height:26px}
.mg-mu-eq i{display:block;width:4px;border-radius:2px;background:#2DE2E6;animation:mgmueq 0.9s ease-in-out infinite alternate}
.mg-mu-eq i:nth-child(2){animation-delay:-.3s;background:#FF3D71}.mg-mu-eq i:nth-child(3){animation-delay:-.6s}.mg-mu-eq i:nth-child(4){animation-delay:-.15s;background:#FFD23F}
.mg-mu-eq.off i{animation:none;height:4px!important;opacity:.4}
@keyframes mgmueq{from{height:4px}to{height:26px}}
.mg-mu-btns{display:flex;gap:8px;margin-top:12px}
.mg-mu-btn{flex:1;min-height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.28);color:#fff;font:inherit;font-size:14px;font-weight:700;cursor:pointer;pointer-events:auto}
.mg-mu-btn.on{background:#FF3D71;border-color:#FF3D71}
.mg-mu-list{display:flex;flex-direction:column;gap:6px}
.mg-mu-row{display:flex;align-items:center;gap:12px;min-height:52px;padding:8px 12px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);cursor:pointer;pointer-events:auto}
.mg-mu-row.cur{background:rgba(45,226,230,.14);border-color:rgba(45,226,230,.55)}
.mg-mu-dot{width:34px;height:34px;border-radius:10px;flex:none;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;color:#111}
.mg-mu-row .t{font-weight:700;font-size:15px}.mg-mu-row .s{font-size:11.5px;color:rgba(255,255,255,.65);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-mu-row .tx{flex:1;min-width:0}
.mg-mu-vol{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:14px;background:rgba(255,255,255,.05)}
.mg-mu-vol input{flex:1;accent-color:#2DE2E6;pointer-events:auto}
.mg-mu-vol span{font-size:12px;color:rgba(255,255,255,.7);min-width:36px;text-align:right}
`;

let cssAdded = false;
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function renderMusicApp(container, R) {
  if (!cssAdded) {
    cssAdded = true;
    const st = document.createElement('style');
    st.textContent = APP_CSS;
    document.head.appendChild(st);
  }
  container.textContent = '';
  const root = el('div', 'mg-mu');
  const np = R.nowPlaying();
  const now = el('div', 'mg-mu-now');
  now.appendChild(el('div', 'lbl', R.current ? 'ON AIR' : 'ラジオ オフ'));
  now.appendChild(el('div', 'st', R.current ? R.current.name : '局を選んでください'));
  now.appendChild(el('div', 'tr', np ? '「' + np.title + '」 ' + np.artist : R.current ? '' : '車でもスマホでも聴けます'));
  const eq = el('div', 'mg-mu-eq' + (R.current ? '' : ' off'));
  for (let i = 0; i < 4; i++) eq.appendChild(el('i'));
  now.appendChild(eq);
  const btns = el('div', 'mg-mu-btns');
  const prev = el('button', 'mg-mu-btn', '前の局');
  const power = el('button', 'mg-mu-btn' + (R.current ? ' on' : ''), R.current ? '停止' : '再生');
  const next = el('button', 'mg-mu-btn', '次の局');
  prev.onclick = () => {
    R.prev();
    tap();
  };
  next.onclick = () => {
    R.next();
    tap();
  };
  power.onclick = () => {
    if (R.current) R.setStation(null);
    else R.setStation(R._lastIndex >= 0 ? R._lastIndex : 0);
    tap();
  };
  btns.append(prev, power, next);
  now.appendChild(btns);
  root.appendChild(now);
  const list = el('div', 'mg-mu-list');
  R.stations.forEach((s, i) => {
    const row = el('div', 'mg-mu-row' + (i === R.index ? ' cur' : ''));
    const dot = el('div', 'mg-mu-dot', String(i + 1));
    dot.style.background = s.color;
    const tx = el('div', 'tx');
    tx.appendChild(el('div', 't', s.name));
    const pl = R.nowPlaying(i);
    tx.appendChild(el('div', 's', s.genre + (pl ? ' ・ 「' + pl.title + '」' : '')));
    row.append(dot, tx);
    row.onclick = () => {
      R.setStation(i === R.index ? null : i);
      tap();
    };
    list.appendChild(row);
  });
  root.appendChild(list);
  const vol = el('div', 'mg-mu-vol');
  vol.appendChild(el('span', '', '音量'));
  const inp = document.createElement('input');
  inp.type = 'range';
  inp.min = '0';
  inp.max = '1';
  inp.step = '0.05';
  const cur = G.settings && G.settings.get ? G.settings.get('volumeMusic', 0.6) : G.audio ? G.audio.volumes.music : 0.6;
  inp.value = String(cur);
  const pct = el('span', '', Math.round(cur * 100) + '%');
  inp.oninput = () => {
    const v = +inp.value;
    pct.textContent = Math.round(v * 100) + '%';
    if (G.settings && G.settings.set) G.settings.set('volumeMusic', v);
    else if (G.audio) G.audio.setVolumes({ music: v });
  };
  vol.append(inp, pct);
  root.appendChild(vol);
  container.appendChild(root);
}

function tap() {
  if (G.audio) G.audio.play('ui_tap', { volume: 0.5 });
}

export default radio;
