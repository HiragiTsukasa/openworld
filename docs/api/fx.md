# FX — `G.particles`, `G.decals`, `G.fx`

Files: `src/render/particles.js` (G.particles, order 36), `decals.js` (G.decals, order 37),
`fx.js` (G.fx, order 38, `runWhenPaused`), helpers `fx_presets.js` (preset table), `fx_atlas.js`
(procedural particle + decal atlases), `fx_debris.js` (lit instanced debris), `fx_ribbons.js`
(trail ribbons), `fx_util.js`. Smoke: `tools/smoke.d/37_fx.mjs` (screenshot `shots/fx-burst.png`).

Everything is procedural, pooled and allocation-free per frame. Unknown preset / kind names never
throw: they are ignored with a single `console.warn` (not an error).

## Rendering model

* **3 draw calls** for all particles, whatever their number: `soft` (alpha / occluding sprites,
  renderOrder 20), `glow` (additive emissive, 21) and `debris` (lit `MeshStandardMaterial` chunks,
  instanced). A mesh is hidden while its pool is empty. Ribbons (trails, tracers) add one more,
  decals one, skids one. All particle / ribbon meshes are on `CONFIG.LAYER_FX`.
* Sprites are **stateless**: one instanced quad per particle with its spawn state (position,
  velocity, birth, life, seed, tint); the vertex shader evaluates motion analytically (drag that
  relaxes to wind + gravity / drag, turbulence, floor slide / fade / kill, spin, tumble, velocity
  stretch, flipbook cross-fade) and size / colour / alpha / HDR emissive curves from a float
  parameter texture (one row per preset). Spawning writes 12 floats into a ring buffer and
  uploads only the touched range — no per-frame CPU work per particle.
* Premultiplied blending lets one particle go from additive fire to occluding smoke (explosion
  fireballs cool into black smoke). Smoke is lit by `G.sky` (sun direction / colour + ambient,
  normal-mapped atlas cells → dark at night, warm at sunset); fire / sparks are HDR emissive and
  bloom. Emissive is compensated for the night exposure boost (`grade.exposure^-0.6`) so flames
  stay orange at night. Fog matches the world (`atmosphere.js`). Near-camera fade avoids
  full-screen quads.
* Pools: `G.quality('particleCap')` (600 / 1500 / 3000 / 6000) → soft 75 %, glow 40 % of it;
  debris `debrisCap` (24 / 48 / 80 / 140). Burst counts and emitter rates are scaled by
  `qualityMul` = √(cap / 3000) clamped to 0.5…1.2. Pools rebuild on `quality:change`.
  Measured: 4600 live particles = +3 draw calls, ≈ 0.4 ms / frame CPU (low quality tier, test
  machine).

## `G.particles`

| member | |
|---|---|
| `emit(preset, pos, opts)` → boolean | one-shot burst. opts: `dir` \| `normal` (main direction, default up), `velocity` (inherited, e.g. a car's), `count` (override), `scale` (size × scale, speed × √scale, count × √scale), `color` (hex \| `THREE.Color` \| `[r,g,b]` tint), `speed` / `life` / `alpha` (multipliers), `delay` (s), `floor` (ground y override). `false` for an unknown preset or a non-finite position. |
| `emitter(preset, opts)` → handle | continuous emitter. opts: `pos`, `dir`, `velocity`, `rate` (particles/s, default 2 × preset count), `scale`, `color`, `alpha`, `follow` (Object3D — `offset` local — or entity with `pos` / `alive`), `offset`, `duration` (s, auto stop), `cull` (m; no emission beyond, LOD-thinned past 35 m), `active`. Handle: `{pos, dir, velocity, rate, scale, color, active, alive, stop()}` — write the vectors / numbers freely. Dies when stopped, when `duration` elapses, when a followed Object3D leaves the scene or an entity gets `alive === false`. Unknown preset → dead handle. Emission is interpolated along the path moved since the last frame (no gaps behind fast cars). |
| `presets` | array of every preset name |
| `preset(name)` | compiled preset (diagnostics) or null |
| `rampAt(name, t, kind='emissive')` → `[r, g, b, a]` \| null | a preset's colour curve at life fraction `t` as the GPU samples it (8 steps, linear between): emissive = linear colour × HDR intensity, `a` = additivity; `kind 'albedo'` → linear colour + opacity. Tests / tuning. |
| `count`, `emitterCount`, `emitted` (bursts), `atlasReady`, `time` | diagnostics |
| `stats()` | `{soft, glow, debris, emitters, caps:{soft, glow, debris}, meshes, atlasReady, qualityMul}` |
| `clear()` | removes every particle, debris chunk and emitter |
| `configure({cap, debrisCap})` / `configure({reset:true})` | resize pools (tests) / back to quality caps |

### Presets (§17)

`smoke smoke_black fire spark dust dirt debris glass splash spray ripple blood muzzle explosion
tire_smoke exhaust steam leaf money confetti snow_puff bubbles water_jet flame_jet ember shell
feather paint heal electric wood concrete sand rain_splash`

Notes: `debris`, `glass`, `wood`, `concrete`, `shell` include lit mesh chunks that bounce on the
ground (`debris` pool); `explosion` / `fire` / `flame_jet` / `spark` / `ember` / `muzzle` /
`electric` / `heal` are emissive; `fire`, `steam`, `exhaust`, `tire_smoke`, `smoke*`,
`water_jet`, `flame_jet`, `bubbles` are meant for emitters (a single `emit` is one puff);
`paint` / `confetti` / `money` / `leaf` take `color` tints; `ripple` / `rain_splash` lie flat
(`normal` = surface normal). Internal helper presets (`smoke_column`, `flash`, `shockwave`,
`spark_shower`, `tracer`, `glass_glint`, …) are emitted by composites and are also valid names.

## `G.decals`

| member | |
|---|---|
| `add(kind, pos, normal, size, opts)` → handle | projected quad aligned to `normal`. kinds: `bullet scorch blood oil crack paint water mud glass`. `size` in metres (per-kind default). opts: `color`, `rotation` (rad, default random), `life` (s; fades out at the end), `opacity`, `variant` (cell within the kind), `exact` (no ground snapping), `surface` ('metal' / 'glass' bullet holes). Ground kinds (scorch, blood, oil, water, mud, glass) snap to and tilt with the terrain unless `exact`. Handle: `{kind, pos, normal, size, alive, remove()}`. |
| `skid(key, pos, width=0.22, intensity=1)` | extends (or starts) the skid strip `key` (one per wheel, e.g. `'car12:2'`). Points closer than 0.28 m are merged, jumps > 4 m restart the strip; marks fade out over 90 s. |
| `skidEnd(key)` | ends the strip (next `skid` with the key starts a new one) |
| `count`, `capacity`, `skidQuads`, `skidBudget`, `list`, `kinds`, `atlasReady` | diagnostics |
| `stats()` | `{decals, capacity, skidQuads, skidBudget, strips, atlasReady}` |
| `clear()` | removes every decal and skid |

Caps: `G.quality('decalCap')` (64 / 128 / 256 / 512) in a ring — the oldest decal is recycled
(its handle reads `alive === false`). Skids share one global quad budget (600 / 1200 / 2000 / 3200 by quality) in a ring as well. Decals are one instanced `MeshStandardMaterial` (polygon offset,
renderOrder −1, wet / glossy kinds have low roughness); skids are one multiply-blended mesh
(renderOrder −2). Grass blades cover terrain decals — expected.

## `G.fx`

| member | |
|---|---|
| `explosion(pos, size=1, opts)` | flash, fireball cooling to black smoke, shockwave, sparks, embers, metal / concrete debris, dust ring on the ground, a smoke column emitter, scorch decal, light flash, camera shake (by distance), screen flash + radial blur kick, sound (`explosion` / `explosion_big`). size 1 ≈ car, 0.4 grenade, 3 fuel tank. Fireball colour (`explosion` preset): a short white-hot flash (first ≈ 7 % of the life), a hot orange core, deep red embers, then near-black smoke (albedo ≈ 0x121110) — checked in smoke 37_fx via `G.particles.rampAt`. In water: water column + spray instead. opts: `fire` (s of lingering flames), `sound`, `decal`, `shake`, `light`, `debris` ('mixed' \| 'metal' \| 'concrete' \| false), `smoke` (all default on). |
| `impact(kind, pos, normal, opts)` | surface hit: `concrete metal wood glass dirt sand water flesh rubber grass snow paint electric` + aliases (`body npc player animal → flesh`, `vehicle steel → metal`, `stone rock road asphalt sidewalk brick → concrete`, `tree → wood`, `mud → dirt`, `tire → rubber`, `leaves foliage → grass`); unknown → concrete. opts: `scale`, `dir` (incoming), `sound` (default false), `decal` (default false: bullet hole / blood), `color` (paint). |
| `splash(pos, size, {sound, velocity})`, `dustPuff(pos, size, {color})`, `bloodHit(pos, dir, amount, {decal})`, `glassShatter(pos, size, dir)`, `muzzleFlash(pos, dir, size, {light})`, `sparks(pos, dir, amount)` | small composites |
| `tracer(from, to, {color, width})` | glowing bullet head travelling at ~380 m/s + a short-lived ribbon line |
| `attachFire(target, opts \| size)` → handle | flames + fire smoke (lingers ~3.5 s after stop) + embers + flickering pooled light + `fire` loop sound. target: Object3D (offset local; its world matrix is refreshed each frame, so a parent moved after the last render — a car body, a ragdoll limb — is followed exactly), entity with `pos` (+ `alive`), or a fixed position. opts: `size`, `offset`, `duration`, `light`, `sound`, `smoke`. Handle `{stop(), setSize(s), size, pos, active}`; auto-stops when the target dies. |
| `attachSmoke(target, {size, dark, offset, duration})`, `attachSparks(target, {size, offset, duration, interval})` | engine smoke / chimneys; intermittent spark showers |
| `trail(opts)` → handle | ribbon trail following `entity` / `object` / `pos` (+ `offset`; an `object` is read through a freshly updated world matrix). `style`: `smoke rocket tracer light tyre water spark`; overrides `color width grow life alpha emissive`; optional particle `preset` + `rate` / `scale` along it. Handle `{pos, active, stop(), emitter, style}`. |
| `shake(amount, pos?)` | adds trauma (0..1+), distance falloff with `pos`. |
| `trauma`, `shakeOffset` (m, Vector3), `shakeRot` (rad, Vector3) | trauma model: offset / rotation = trauma² × smooth noise; trauma decays 1.1 /s (real time) |
| `flash(color=0xffffff, alpha=0.6)` | full-screen flash (`G.renderer.post` exposure kick) |
| `slowmo(scale=0.3, duration=1.5, {ramp=0.35})` | instant slow motion via `G.time.pushScale`, held for `duration` real seconds, smooth ramp back, restores the previous scale. `slowmoActive`. A new call replaces the old one. |
| `lightFlash(pos, color, intensity, duration=0.3, {distance})` → boolean | short point light from a constant pool of `clamp(dynamicLights − 2, 1, 4)` lights (intensity 0 when idle → no shader recompiles); steals the oldest / weakest flash; fire attachments lease lights by distance. |
| `stats()` | `{trauma, lights, lightsBusy, attachments, trails, ribbonQuads, slowmo, explosions}` |
| `clear()` | stops attachments / trails, resets lights, shake and slow motion |

## Integration notes (for other modules)

* **Camera rig**: read `G.fx.shakeOffset` / `G.fx.shakeRot` every frame and set
  `G.cameraRig.consumesFxShake = true`; otherwise `G.fx.shake` also calls
  `G.cameraRig.shake(amount)` if it exists.
* **Combat / vehicles**: `fx.explosion` already adds the scorch decal, debris, light, sound and
  shake — do not add another. Bullet hits: `fx.impact(surface, point, normal, {dir, decal: true,
  sound: true})`. Muzzle: `fx.muzzleFlash(pos, dir)`; tracers: `fx.tracer(from, to)`.
* **Burning vehicles / props**: `fx.attachFire(vehicle, {size})` follows `vehicle.pos` and stops
  itself when `vehicle.alive === false`; keep the handle and `stop()` it when extinguished.
* **Skids**: one key per wheel; call `skid` every frame while sliding and `skidEnd` when grip
  returns. The ribbon spacing and fade are handled here.
* Own atlases (`fx_atlas.js`) are used instead of `G.textures` `particle_atlas`: the particle
  atlas stores a heat mask + normals for lit smoke and has more cells (flipbook flames, money,
  feathers, bolts, …). Generated on `G.jobs` in slices; until ready particles still render as
  soft dots.
