# Render — `G.sky`, `G.weather`, `G.water`, `G.renderer` post pipeline

Files: `src/render/sky.js` (G.sky, order 30), `weather.js` (G.weather, order 32), `water.js`
(G.water), `renderer.js` (G.renderer), helper `atmosphere.js` (shared sky / fog uniforms, GLSL,
global three.js fog patch — not a system). Smoke: `tools/smoke.d/35_render.mjs` (screenshots
`shots/render-storm-night.png`, `shots/render-underwater.png`).

Everything is procedural and allocation-free per frame. All three systems run while paused
(`runWhenPaused`) so the menu background keeps animating.

## Time of day

* The sun rises in the east (+X) at **05:30**, culminates in the south (+Z) and sets in the west
  at **18:30** (≈ 63° at noon). Golden hour ≈ 17:00–18:30, blue hour ≈ 18:30–19:30, full night
  from ≈ 19:30 to 04:30 (`nightFactor` = 1). The moon trails the sun by about half a day (a
  gibbous / full moon most nights; phase in `G.sky.moonPhase`).
* `G.sky.sunDir` moves in steps of 1/90 h (40 game seconds) so shadow texels stay stable.

## `G.sky`

| member | |
|---|---|
| `sunDir`, `moonDir` | `THREE.Vector3` unit vectors towards the sun / moon (also below the horizon) |
| `lightDir` | direction of the active directional light (sun by day, moon by night) |
| `sunLight` | `THREE.DirectionalLight`, the only shadow caster. Texel- and depth-snapped view-following frustum (size / map from `G.quality` `shadowMapSize` / `shadowDistance`), shadows fade out towards the frustum edge (global `shadowmap_pars_fragment` patch). Becomes moonlight at night. |
| `hemiLight` | `THREE.HemisphereLight` — sky / ground colours from the dome |
| `sunColor` | linear colour of the directional light (normalised; intensity on the light) |
| `ambientColor` | hemisphere sky colour × intensity (unlit sprites / particles) |
| `horizonColor`, `zenithColor` | linear HDR sky colours; `fogColor` = `horizonColor` |
| `nightFactor` (= `night`) | 0 day … 1 night, smooth through dusk / dawn |
| `isNight` | sun more than 1° below the horizon |
| `ambient` | 0..1 overall ambient brightness scalar |
| `sunElevation` | degrees |
| `skyColorAt(dir, out)` | analytic clear-sky colour (matches dome / fog / water reflection) → `out` (`THREE.Color`) |
| `envMap` | current PMREM environment texture (also `scene.environment`) |
| `refreshEnvironment()` | request a refresh as soon as allowed |
| `envUpdates`, `envUpdatedAt` | diagnostics |
| `setHour(h)` | passthrough to `G.time.setHour` + immediate refresh |
| `underwater` | 0..1 camera submersion used for fog |
| `fogReach` | current far range of the distance fog (m): the weather / quality base range at ground level, stretched up to ×4.2 with the camera altitude (from 60 m up), so aircraft see the whole island; the perspective camera's `far` follows it (≥ `CONFIG.CAMERA_FAR`) |
| `skyUniforms`, `fogUniforms` | the shared uniform objects (read-only diagnostics) |
| `setShadowsEnabled(on)` / `shadowsEnabled` | the settings switch for the sun / moon shadow map (`false` = no shadow map at any tier). Survives `quality:change` (the map size comes from `G.quality` only while enabled) |
| night shadow fade / `shadowPass` | at night `sunLight.shadow.intensity` fades to 0 while `night` goes 0.7 → 0.92 (smoothstep); at 0 `shadow.autoUpdate = false`, so no shadow pass is rendered (deep night: ~40–50 % fewer triangles). `sunLight.castShadow` and every mesh's `castShadow` stay unchanged (no shader recompiles). `shadowPass` (bool, read only) = a shadow pass is rendered this frame (fade not complete and `castShadow` on) |
| `nightLevels` | the night lighting constants (live object, tuning / tests): `key` moon + city-glow key light, `keyBase` share without the moon, `keyOvercast` cut under full cloud, `shadowFill` share of the key still reaching shadowed ground (`LightShadow.intensity`), `amb` blue-sky / `bounce` warm city hemisphere light, `env` extra env-map intensity, `exposure` extra exposure, `toe` / `toeK` night shadow lift (see grade), `flash` lightning hemi boost at night |

**Environment map**: a low-res cube capture of the dome (no clouds' lighting baked from flashes)
prefiltered with PMREM, **time-sliced over two frames** (capture, then prefilter into a reused
target). Refreshed every 20 s, or after ≥ 2.5 s on a big change (sun elevation, cloud cover,
night, fog), immediately after a time jump (`time:hour`) or an instant weather change. Never
captured during a lightning flash or while the camera is underwater. Size from `G.quality`.

**Exposure / grade**: the sky writes `G.renderer.grade` every frame (exposure curve brighter at
night / blue hour and under overcast, warm golden-hour gain, cool night lift, desaturated rain,
milky fog). Gameplay keeps using `G.renderer.post.set(...)` — both are multiplied. While
`G.renderer.setOverride(scene, cam)` is active (shop / wardrobe preview studio, character
previews) the sky writes the **neutral** grade instead, so previews look the same at noon and
midnight.

**Night streets** (22:00 targets: asphalt / pavement around 35–55 / 255 on screen, windows not
clipped): a soft cool moon / city-sky-glow key light (intensity < 0.6, soft shadows: `shadowFill`), a strong blue sky /
warm city-bounce hemisphere, a pre-tonemap shadow lift (`grade.toe`, keeps the ACES toe from
crushing dim lit ground to black), a moderate night exposure, and on the ground the props'
wider warm lamp pools plus the buildings' window / neon / shop spill (see props.md,
buildings.md). Lightning lifts the hemisphere / env much less at night than by day (a night
flash frame stays within ≈ 1.3× the frame mean; by day it stays visible). Everything is gated by
`nightFactor`, so day frames are unchanged.

**Fog** (global, every built-in and `fog: true` ShaderMaterial): exponential height fog
(density from weather haze / `fogDensity`, falloff with altitude) whose colour follows the sky
horizon in the view direction (warm towards the sun, Mie glow), plus range fade into the sky at
the far plane (which opens up with the camera altitude, see `fogReach`). Custom ShaderMaterials can `#include <fog_pars_fragment>` / `<fog_fragment>` with
`fog: true` and get the same result; shaders that need the fog directly can embed
`FOG_FUNC_GLSL` (`mgFogColorDir(dir)`, `mgFogFactor(worldPos, camY)`) with `FOG_UNIFORMS`.

Events listened to: `quality:change`, `renderer:contextrestored`, `time:hour`.
Debug: `G.debug.skyInfo()`.

## `G.weather`

| member | |
|---|---|
| `kinds` | `'clear' 'cloudy' 'rain' 'storm' 'fog' 'snow'` |
| `current`, `target` | weather in effect / blended to (equal; `from` = blended away from) |
| `blend` | 0..1 progress of the running transition (1 = settled) |
| `set(name, {instant, hold=2, duration})` | → `true` if known. Default transition 24 s (auto schedule 70 s); `hold` game hours before the auto schedule may change it. `instant` also refreshes the env map and snaps the sea state. Emits `weather:change {weather, prev}`. |
| `auto` | seeded automatic schedule (3-hour slots from `WORLD_SEED`; first morning clear; off in test mode) |
| `scheduledAt(absHour)` | the scheduled weather for an absolute hour (`day * 24 + hour`) |
| `cloudCover`, `cloudDark`, `cirrus`, `fogDensity` | 0..1 |
| `rainIntensity`, `snowIntensity` | 0..1 weather level |
| `precipRain`, `precipSnow` | 0..1 at the camera: above the snow line (`snowLine` = 380 m) rain falls as snow |
| `wetness` | 0..1 ground wetness (≈ 1 min to soaked, dries over minutes) |
| `windDir` | `THREE.Vector2` (x, y = world x, z), unit, direction the wind blows **towards**; `.z` aliases `.y` |
| `windSpeed`, `windBase`, `gust` | m/s with gusts / without; gust 0..1 |
| `lightning`, `lightningDir` | 0..1 flash brightness; unit `Vector3` towards the last strike |
| `strike({distance, dir}?)` | forced strike: flash, bolt, thunder `G.audio.play('thunder')` after distance / 343 s. Emits `weather:lightning {dir, distance}` |
| `strikes`, `instantCount` | counters (diagnostics / followers); `G.materials` snaps the snow cover to its target when `instantCount` changes (instant snow ↔ clear shows at once) |
| `indoors` | true while the player is inside an interior (`G.interiors.isIndoors`, `interior:enter` / `interior:exit`): rain streaks, snow flakes and splashes are hidden, the rain loop is muffled (×0.35) |
| `visibleRain`, `visibleSnow` | streaks / flakes drawn this frame (0 indoors; diagnostics) |
| aliases | `overcast` (= cloudCover), `fogAmount` (= fogDensity), `flash` (= lightning), `isRaining`, `isSnowing` |

* Simulation runs in **fixedUpdate**, i.e. before every `update` — `G.materials` (order 16)
  reads this frame's wetness / snow, so there is no one-frame lag. `G.sky` calls
  `G.materials.setNight()` from its own update each frame.
* Visuals: GPU-instanced rain streaks / snow flakes in a camera-centred wrapped volume (one draw
  each; counts by `cloudQuality`), streaks stretched along the fall velocity **relative to the
  camera** (correct while driving), wind drift, ≥ 1 px width with alpha compensation; splash
  ripples on the ground near the camera; lightning bolt ribbon in the sky. Snow flake caps per
  tier: 3600 / 5000 / 6400 / 7600 (low → ultra).
* Audio: looped `'rain'` / `'wind'` on the ambient bus, volume by intensity / wind (re-created
  after the audio unlock and `app:visible`), thunder one-shots.
* Saved with the game (`current`, `wetness`, hold).
* Debug: `G.debug.weatherInfo()`.

## `G.water`

| member | |
|---|---|
| `level` | sea level (`CONFIG.SEA_LEVEL`) |
| `heightAt(x, z)` | sea surface height incl. Gerstner waves at the current game time. Allocation-free, ≈ 0.2 µs, matches the vertex shader (same waves, same shallow-water attenuation; horizontal displacement inverted). For buoyancy. |
| `levelAt(x, z)` | water surface at a point: sea (with waves) / lake level; `-Infinity` on dry land |
| `waveNormalAt(x, z, out)` / `normalAt(x, z, t?, out?)` | unit wave normal |
| `depthAt(x, z)` | water depth (0 on land) |
| `isUnderwater(pos)` / `underwaterAmountAt(pos)` | boolean / smooth 0..1 for `{x, y, z}` |
| `waveHeight` | current sum of wave amplitudes (`|heightAt − level| ≤ waveHeight`) |
| `cameraUnderwater` | the rendering camera is submerged |
| `terrainHeightAt(x, z)` | sampled terrain height used for depth / foam |
| `mesh`, `bodies` | ocean mesh; inland water meshes |

* Ocean: one camera-following, snapped, radially stretched grid (resolution / wave count / wave
  fade distance by `waterQuality`), Gerstner swell + wind waves near the camera fading to flat
  far away, sea state follows the wind (calm ≈ ±0.2 m … storm ≈ ±1.2 m), two scrolling detail
  normal layers, Fresnel reflection of the analytic sky (+ clouds on higher tiers), sun / moon
  glitter, depth colour turquoise → deep blue, animated shore foam bands, night and storm tones.
* Depth / foam come from height textures sampled from `G.world.approxHeightAt` (falls back to
  `heightAt`; no height-tile fills) through `G.jobs`
  (`water_height_global` 256² over the island, `water_height_local` 128² / 1.28 km around the
  camera, re-centred as it moves).
* Inland water from `G.world.waterBodies` (formats in world.md *Water bodies*): a lake with a
  shore polygon (`points: [{x, z}]`, ≥ 3) → triangulated polygon at `level`, pushed ~5 m
  outward under the banks; a river (`points: [{x, y, z, w}]`) → ribbon `w` + 2.5 m wide whose
  vertices carry the sloping surface `y`; a pond / lake without points → disc of `radius`.
  Same water shader with `INLAND` defined: the surface level comes per vertex, no swell, the
  depth tint is clamped (1.4–7 m) because the depth textures cover the sea only. Meshes are in
  `bodies` (`mesh.userData.body` = the world entry); `levelAt` also asks
  `G.world.waterLevelAt`.
* Underwater: dense teal height-less fog for every material, dome dissolved into the water
  colour, `post.underwater` blended by submersion, surface seen from below (Snell window).

## `G.renderer` post pipeline

HDR scene target (MSAA on high tiers) → Karis-weighted bright pass → 13-tap downsample mip chain
→ tent upsample (no flicker) → optional god rays (from a bloom mip, high tiers, sun on screen,
sky only) → composite: FXAA (when MSAA is off), sharpening (automatic when the render scale < 1),
blur / radial blur, bloom, rays, exposure, underwater tint + wobble, ACES, lift / gamma / gain,
saturation, tint, contrast S-curve, vignette, speed lines, damage flash, fade, film grain.

`post.set(key, value)` / `post.get(key)` / `post.reset()` keys (defaults):
`exposure` 1, `saturation` 1.04, `contrast` 1.03, `tint` 0xffffff, `vignette` 0.22,
`damageFlash` 0, `underwater` 0, `blur` 0, `speedLines` 0, `grain` 0.12, `fade` 0,
**`godRays` 1** (0..1 multiplier, high tiers only), **`sharpen` 0** (extra on top of the
automatic render-scale sharpening), **`radialBlur` 0** (0..1 zoom blur; `speedLines` also adds a
little), `bloomStrength` 0.5, `bloomThreshold` 1.0, `bloomKnee` 0.5, `bloomRadius` 0.7.

`G.renderer.grade` (written by the sky, multiplied with post): `exposure`, `saturation`,
`contrast`, `lift`, `gamma`, `gain`, `tint` (THREE.Color), `rays` (0..1), `sunColor`, **`toe`**
/ **`toeK`** (pre-tonemap shadow lift `col *= 1 + toe·k / (col + k)`: strong on dim values,
≈ none on bright ones; 0 by day, `nightLevels.toe` at night).
`G.renderer.overrideActive` (true while `setOverride` renders another scene), `resetGrade()`
(neutral grade: exposure / saturation / contrast 1, no lift / tint / rays / toe); starting an
override resets the grade too.

Quality changes resize the targets immediately (no one-frame canvas / pixel-ratio race).

### Shader warm-up and context loss

* `G.renderer.precompile(maxMs = 15000)` → `Promise<{programs, ms, parallel}>`: runs the
  `beforeScene` hooks (the sky environment decides what the scene's materials compile against),
  then `three.compile(scene, camera)` with the HDR target bound and waits for the programs
  (`compileWait`: three's `compileAsync` polling, except that a material disposed while it waits
  counts as done — a teleport between `G.ready` and the first frame unloads chunks whose programs
  are still being polled, and three's own polling threw on `undefined.isReady()`; polling ends
  at `maxMs`), and `three.compile` for the post passes (linear targets; the final blit against
  the canvas). With
  `KHR_parallel_shader_compile` the driver links on its own threads while the loading screen
  animates. Call it after one simulation frame (`G.frame(0, false)`): lights, camera and pooled
  meshes must be where the first drawn frame has them, or the program keys differ. The depth
  programs of the shadow pass are created too: one proxy object per kind of shadow caster
  (instanced / skinned / batched / alpha-tested, attribute set) carrying the depth material
  three will pick for it, compiled against the scene's lights and without fog (the shadow pass
  draws without a scene). May be called again (boot does, after the jobs that ran during the
  first round): existing programs cost a key comparison. At medium-touch 88 programs exist
  before the first drawn frame and 1 is created in it.
* `getDefaultEnvironment()` is prefiltered from a 64² cube (0.7 MB; `PMREMGenerator.fromScene`
  always works at 256² = a 6 MB half-float target that stayed allocated for the session).
* `three.debug.checkShaderErrors` is on in dev / test / `?debug=1` builds only (release: no
  info-log round trip per program).
* `webglcontextlost` → `G.renderer.contextLost = true`, `contextLosses++`, `G.suspend
  ('contextlost')`, an entry in `G.debug.errors` (`renderer.contextlost`), event
  `renderer:contextlost {count}`. `webglcontextrestored` → when GPU resources cannot be rebuilt
  (`G.geomem.released > 0`, or `G.textures.regenerateAll().lost > 0`) the renderer stays
  suspended, sets `contextNeedsReload` and emits `renderer:contextrestored {reload: true}`;
  otherwise it rebuilds its targets / environment, resumes and emits `{reload: false}`.

## `atmosphere.js` exports

`FOG_UNIFORMS`, `FOG_FUNC_GLSL`, `installChunkPatches()` (runs on import), `SKY_UNIFORMS`,
`SKY_GLSL` (`mgSkyClear(dir)`, `mgApplyClouds(col, dir, quality, out alpha)`), `skyColorAt(dir,
out)` (CPU mirror of the clear sky), `noiseTexture()` (shared tileable RGBA noise).
