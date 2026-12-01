// MUGEN CITY — audio engine (G.audio, ARCHITECTURE §17).
//
// FOUNDATION STUB — to be replaced by the `audio` module (keep the API). SILENT: every call is
// accepted and returns a correctly shaped handle with no-op methods, so gameplay code never has
// to guard audio. `G.audio.stats` counts what was requested (tests / debugging).
//
//   G.audio.play(name, {pos, volume, pitch, loop, bus}) → handle {stop(fade), setPos(v), setPitch(p), setVolume(v), playing}
//   G.audio.engine(kind) → {update({rpm, load, speed}), setPos(v), stop()}
//   G.audio.setListener(pos, forward), G.audio.setVolumes({master, sfx, music, ambient}),
//   G.audio.unlocked, G.audio.duck(amount, time)

import { G, registerSystem } from '../core/game.js';

/** sound names of ARCHITECTURE §17 (`footstep_<surface>`, `voice_<m|f>_<mood>` are families) */
export const SOUND_NAMES = ('ui_tap ui_open ui_close ui_error ui_buy ui_notify jump land punch hit_body hit_metal hit_wood hit_glass ' +
  'gun_pistol gun_smg gun_shotgun gun_rifle gun_sniper gun_minigun rocket tank_fire explosion explosion_big glass_break crash_small ' +
  'crash_big scrape tire_screech horn horn_truck horn_bike siren door_open door_close engine_start splash swim pickup money wanted_up ' +
  'wanted_clear mission_start mission_pass mission_fail phone_open shutter fire rain wind ocean city forest night thunder scream_m ' +
  'scream_f dog cat bird seagull crow cow reload empty ricochet whoosh heli jet prop boat grapple jetpack parachute vending atm ' +
  'register bell train alarm taser flame bubble level_up camera_zoom').split(' ');

const known = new Set(SOUND_NAMES);
const warned = new Set();

function makeHandle(name, loop) {
  const h = {
    name,
    playing: !!loop,
    stop() {
      h.playing = false;
    },
    setPos() {},
    setPitch() {},
    setVolume() {},
  };
  return h;
}

export const audio = registerSystem({
  name: 'audio',
  order: 20,
  stub: true,

  /** true once a user gesture unlocked the AudioContext (the stub never plays anything) */
  unlocked: false,
  /** current bus volumes 0..1 */
  volumes: { master: 1, sfx: 1, music: 0.7, ambient: 0.8 },
  /** request counters: {played, engines, last} */
  stats: { played: 0, engines: 0, last: '' },
  sounds: SOUND_NAMES,

  /**
   * play(name, {pos, volume, pitch, loop, bus}) → handle (always). Unknown names are ignored
   * with one warning.
   */
  play(name, opts) {
    const n = String(name);
    if (!known.has(n) && !/^(footstep_|voice_[mf]_)/.test(n) && !warned.has(n)) {
      warned.add(n);
      console.warn('[MUGEN] audio: unknown sound "' + n + '" (ignored)');
    }
    this.stats.played++;
    this.stats.last = n;
    return makeHandle(n, opts && opts.loop);
  },

  /** engine(kind) → engine sound handle {update({rpm, load, speed}), setPos(v), stop()}. */
  engine(kind) {
    this.stats.engines++;
    const e = {
      kind: kind || 'car',
      rpm: 0,
      load: 0,
      speed: 0,
      playing: true,
      update(s) {
        if (!s) return;
        if (s.rpm !== undefined) e.rpm = s.rpm;
        if (s.load !== undefined) e.load = s.load;
        if (s.speed !== undefined) e.speed = s.speed;
      },
      setPos() {},
      stop() {
        e.playing = false;
      },
    };
    return e;
  },

  /** setListener(pos, forward) — listener transform (called by the camera rig every frame). */
  setListener() {},

  /** setVolumes({master, sfx, music, ambient}) — bus volumes 0..1 (persisted by the menus). */
  setVolumes(v) {
    if (!v) return;
    for (const k in this.volumes) if (typeof v[k] === 'number') this.volumes[k] = Math.max(0, Math.min(1, v[k]));
  },

  /** duck(amount 0..1, time s) — temporarily lowers music / ambience (dialogs, explosions). */
  duck() {},

  /** unlock() — call from a user gesture (the real engine resumes its AudioContext here). */
  unlock() {
    this.unlocked = true;
  },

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
  },
});

export default audio;
