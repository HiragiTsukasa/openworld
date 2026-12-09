# Audio — `G.audio`, `G.radio`

Files (all in `src/audio/`):

| file | role |
| --- | --- |
| `audio.js` | system `audio` (order 20): AudioContext, buses, voice pool, spatialisation, engines, buffer cache |
| `sfx.js`, `sfx_voice.js` | pure offline recipes for every sound (Float32Array, run in Node too) |
| `dsp.js` | pure DSP toolkit (SVF filters, polyBLEP oscillators, modal / FM / Karplus-Strong, reverb, loop crossfade) |
| `engine.js` | real-time engine voice graphs + `ENGINE_PROFILES` |
| `ambience.js` | biome / weather / time-of-day ambience beds + sparse one-shot events |
| `inst.js`, `music.js` | sampled instruments (rendered procedurally) and the deterministic composer |
| `radio.js` | system `radio` (order 21): 8 stations, lookahead scheduler, ミュージック phone app |

Smoke scenario: `tools/smoke.d/70_audio.mjs`.

Everything is synthesised at runtime. There are no audio files and no network access. Unknown
names never throw: they warn once (`console.warn`) and return a no-op handle.

## Lifecycle and unlock

* The `AudioContext` is created and resumed on the **first user gesture**: `G.input` calls
  `G.audio.unlock()` on every touch, click or key until it is unlocked, and once more after
  `app:visible`. `unlock` is idempotent. After that `G.audio.unlocked === true` and `audio:ready {ctx}` is emitted.
  `audio:state {state}` follows context state changes.
* **Test mode (`?test=1`) never creates a context** unless `G.audio.unlock({force: true})` is
  called. Without a context every call is a safe no-op that still returns correctly shaped
  handles. Loops are kept as *virtual* logical handles, so they start sounding when the context
  appears.
* `app:hidden` suspends the context and `app:visible` resumes it. `game:pause` attenuates the
  world buses and the ambience, while UI and music keep playing.
* Volumes are read from `G.settings` on init: `volumeMaster`, `volumeSfx`, `volumeMusic` (0.7),
  `volumeAmbient` (0.8).

## Graph

```
source → voice chain (gain → lowpass → StereoPanner) → bus(sfx|voice|ui|ambient|music)
       → world gain / environment lowpass (underwater, closed vehicle) → duck → master → limiter
```

* **Voice pool:** 24 pooled chains. Each sound name has a priority (`SFX_META[name].prio`). When
  the pool is full the lowest score (priority × audibility) is stolen with a 25 ms fade. One-shots
  that would be inaudible (too far, or below a priority threshold) are culled. Loops are
  logical handles (cap 64): a loop holds a chain only while audible, otherwise it is virtual.
* **Spatialisation:** inverse-distance rolloff per sound (`ref`, `max`) with a fade to 0 at
  `max`. Stereo pan comes from the listener's right vector. A distance lowpass models air
  absorption. Distant guns, explosions and thunder get a speed-of-sound delay (343 m/s). Loops
  and engines get Doppler from `setPos` deltas.
* **Listener:** `setListener(pos, forward)` is called by the camera rig. Otherwise the system
  falls back to `G.camera` every frame.
* **Buffer cache:** LRU, 24 MB, rendered lazily. The common sounds (UI, footsteps, punches,
  pistol, explosion, voices…) are pre-warmed through `G.jobs` after unlock (`audio-prewarm`,
  priority −5).

## `G.audio` API

```js
G.audio.play(name, {pos, volume, pitch, loop, bus, pan, lowpass, delay, variant}) → Snd
//   Snd: {stop(fade=0.05), setPos(v3), setPitch(p), setVolume(v), playing, name}
//   pos   world position (omit = 2D / UI). pitch multiplies the random per-play variation.
//   loop  forces looping (looped families loop by default: fire, siren, horn, rain, wind, …)
//   bus   'sfx' | 'voice' | 'ui' | 'ambient' | 'music' (default from SFX_META)
//   variant  fixed variation index (default: random of the cached variants)
G.audio.engine(kind) → EngineHandle
//   {update({rpm 0..1, rpmAbs, load, speed, gear, throttle, boost, damage}), setPos(v3),
//    setVolume(v), stop(), playing}
G.audio.setListener(pos, forward)
G.audio.setVolumes({master, sfx, music, ambient, ui, voice})   // 0..1
G.audio.duck(amount 0..1, seconds)    // temporary duck of world + music (cutscenes, phone calls)
G.audio.unlock({force})               // gesture unlock; tests need {force:true}
G.audio.allNames() → string[]         // every playable concrete name
G.audio.info() → {state, unlocked, voices, maxVoices, loops, virtualLoops, oneshots, engines,
                  engineVoices, engineNodes, buffers, bufferMB, grave, ambience, stats}
G.audio.stopAll(fade)
G.audio.unlocked, G.audio.ctx, G.audio.env   // env = ambience sample (biome, hour, rain, …)
```

`G.debug` registers `audioInfo`, which returns `G.audio.info()`.

### Sound names

The full §17 list is supported. Families and extras:

* `footstep_<surface>`: concrete, grass, dirt, sand, rock, snow, mud, water, wood, metal.
  Aliases: road, sidewalk, tile, asphalt → concrete; gravel, farmland → dirt; ice → snow;
  carpet, forest_floor → grass; glass → metal. An unknown surface falls back to concrete.
* `voice_<m|f>_<mood>`: neutral, happy, angry, scared, sad, surprised, question, laugh, pain,
  cheer, hey. These are formant "Japanese-like" babble, with 4 variants each.
* Animals: `dog cat bird seagull crow cow`. Screams: `scream_m scream_f`.
* Sirens:
  * `siren` is the Japanese police wail.
  * `siren_ambulance` is a two-tone with glide.
  * `siren_fire` is a wail plus bell.
  * `play('siren', {pos})` picks the variant from the nearest vehicle's def (ambulance or fire
    truck). You can pass the explicit name instead.
* Extensions:
  * `_backfire`, also reached through the aliases `backfire` and `tire_pop`.
  * `_bicycle_bell` (`bicycle_bell`), `_tracks`, and `_radio_tune`.
  * Internal ambience beds: `_cicada _higurashi _frogs _underwater _suburb _horn_far _siren_far`.
* Aliases used by other modules:
  * UI: `ui_click` / `ui_select` → ui_tap; `ui_back` → ui_close; `notify` → ui_notify.
  * Impacts: `throw` → whoosh; `impact_soft` / `hit_flesh` → hit_body;
    `explosion_small` → explosion; `hit_concrete` → hit_wood.
  * Money: `coin` / `cash` → money.
  * Vehicles: `car_horn` → horn; `helicopter` → heli; `plane` → prop; `ship` → boat.
* fx and weather use: `explosion explosion_big fire`(loop) `glass_break splash hit_metal hit_wood
  hit_glass hit_body ricochet thunder rain wind`. Weather plays `thunder` with its own distance
  delay and owns the `rain` / `wind` loops.

Every buffer is rendered with seeded variation (2–4 variants per name) plus random pitch jitter
per play (`SFX_META[name].pj`).

### Engines

`kind` accepts the defs.js engine names and aliases:

| engine name / alias | profile |
| --- | --- |
| `car_small` | kei |
| `car` | i4 |
| `car_sport` | i4turbo |
| `v8` | v8 |
| `diesel_truck` | truck |
| `bus` | bus |
| `bike` | moto |
| `scooter` | scooter |
| `electric` | electric |
| `tank` | tank |
| `boat` | outboard |
| `heli` | heli |
| `prop` | prop |
| `jet` | jet |
| `special` | hover |
| `bicycle` | none: chain/tyre only |

Further profiles: `v6 v12 diesel tractor single kart jetski marine ufo`.

* Each voice is built from a firing PeriodicWave plus a cycle wave (lope / burble), noise bands,
  turbo whine, diesel clatter, rotor AM or jet roar, depending on the profile.
* Parameters are smoothed with `setTargetAtTime`.
* At most **6** engines are voiced. They are ranked every 0.25 s by loudness, with hysteresis.
  The rest are virtual and cost nothing.
* An overrun (throttle lift at high rpm) occasionally pops `_backfire`.
* `damage` adds misfire roughness.

## Ambience

`ambience.js` samples the world every 0.5 s into `G.audio.env`:

* biome and building density
* coast proximity (`world.isWater` ring)
* height
* hour / night
* rain
* underwater
* interior: 1 = closed vehicle, 2 = first-person cabin

It crossfades looped beds on the `ambient` bus: city, suburb, forest, cicadas (summer day),
higurashi (dusk), night insects, frogs (wet farmland), ocean, high-altitude wind, underwater.
Sparse positional one-shots also play: birds, crows, far horns, far sirens, dogs, seagulls.
Underwater and in-vehicle states apply a lowpass to the world buses.

## `G.radio`

```js
G.radio.stations            // [{id, name, genre, color, index}] (8)
G.radio.index               // -1 = off
G.radio.current             // station | null
G.radio.setStation(i|null)  // wraps; null / -1 = off. Emits radio:change {station, index}
G.radio.next(), G.radio.prev()
G.radio.nowPlaying(i?) → {station, title, artist, section, bar, bars, bpm, style, song}
G.radio.playing             // true while the scheduler is running
G.radio.handlesVehicles     // false: vehicles tune via vehicle.radioStation (vphys)
G.radio.info()              // {index, playing, loading, song, scheduled, voices, bankMB, graves, stats}
G.radio.renderOffline(i, seconds, {clock, sampleRate}) → Promise<{buffer, stats}>
//   stats: {peak, rms, dc, nan, clip, silence, notes, skipped, song, bpm, style, bankMB}
G.radio.loudness(i, {clocks, seconds = 6, sampleRate = 16000}) → Promise<{db, dbs, peak}>
//   gated loudness over renders at several clocks (calibration / tests), see "Loudness"
```

Events: `radio:change {station, index}`. `radio:track {station, title, artist}` fires when a
new song starts; in a vehicle it also shows a HUD notification with icon `radio`. The `radio`
input action (button) cycles stations.

### Stations

| # | id | name | genre |
| --- | --- | --- | --- |
| 0 | mugen_fm | ムゲンFM | シティポップ (city pop + synthwave) |
| 1 | neon808 | ネオン808 | ハウス・テクノ |
| 2 | lofi_kissa | ローファイ喫茶 | ローファイ |
| 3 | pikopiko | ピコピコ放送 | チップチューン |
| 4 | yofukashi | よふかしジャズ | ジャズ・ボサノバ |
| 5 | tekkotsu | テッコツロック | ロック |
| 6 | shijima | しじまFM | アンビエント・ピアノ |
| 7 | miyabi | みやびラジオ | 和風 (koto, shamisen, shakuhachi, taiko) |

### Composition

The music is generated, not looped. Each station has an endless deterministic list of songs:
`songAt(station, k)`. Each song has:

* a fictional Japanese title and artist
* a key, tempo, form and progression
* a station ident in its first 2 bars
* intro / verse / pre / chorus / bridge / solo / break / outro sections, with drum fills
* a key change on the last chorus

The station clock is `G.time.now` plus a per-station offset. Leaving and coming back resumes the
"broadcast" where it would be, and `nowPlaying` is the same for the same time.

### Playback

Instruments are sampled once per station (`G.jobs` key `radio-bank`) at a few roots each and
pitched with `playbackRate`. Sustained instruments loop over a crossfaded region. The bank is
trimmed above 16 MB.

The scheduler works one bar at a time with a 1.2 s lookahead. It applies:

* swing and humanise
* per-channel reverb (procedural IR convolver) and delay sends
* sidechain pumping on kicks
* a tone lowpass, a 24 Hz highpass, a glue compressor and a peak ceiling (WaveShaper: linear to
  ±0.6, soft knee to an asymptote of ±0.95, so no station / seed / clock can reach full scale;
  `renderOffline` peaks sit around 0.75–0.89)

**Loudness.** Each song's style has a trim (`STYLE_TRIM` in music.js, dB) on a gain node between
the tone filter and the highpass, i.e. ahead of the glue compressor and the ceiling, which still
guard the peaks. The trims put every station at ≈ -12.5 dBFS within ±1.5 dB (measured within
±0.35 dB). `loudness()` cuts offline renders (default clocks 30 / 330 / 760 / 1240 / 1810 / 2470 s)
into 0.4 s blocks, drops blocks under -50 dBFS and 10 dB below the ungated mean (intros, breaks),
and returns the mean RMS of the rest in `db`. Re-measure after changing an arrangement; the
compressor makes a trim change land at roughly half its size on loud styles. `70_audio` asserts the
±1.5 dB spread and peaks under 0.95.

The voice cap is 14, with drums counted at half weight, in this priority order:
drums > bass > lead > comp > pad. Every note's nodes disconnect on `ended`. Stopped stations
fade out and are disposed once silent. Changing station plays `_radio_tune` (static) and fades
the old station out.

### ミュージック phone app

`G.ui.registerPhoneApp({id: 'music', name: 'ミュージック', order: 45})` provides:

* a now-playing card (station, song 「title」 artist, EQ animation)
* the buttons 前の局 / 再生|停止 / 次の局
* 8 station rows with colour, number, genre and current song
* a music volume slider bound to `G.settings` `volumeMusic`

It re-renders on `radio:change` / `radio:track` while open.
