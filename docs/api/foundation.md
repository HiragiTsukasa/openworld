# Foundation (engine core) — API notes

Source JSDoc is the ground truth; this file lists what the foundation adds on top of
`docs/ARCHITECTURE.md` and the few places where behaviour is more specific than the contract.
Everything in the contract is implemented as written unless listed under **Deviations**.

## Boot, systems, loop (`core/game.js`, `main.js`)

* Boot pipeline (`main.js`): init systems → save load → `G.jobs.hold(['vmodel:prewarm',
  'transit:sea', 'fx.decalAtlas', 'world:map'])` (the map image is painted after the first
  frame, see docs/api/world.md) → start systems → **start view**: `G.chunks.setDeferFar(lod1
  + 400)` and `jobs.flush(30)` slices until `G.jobs.pending === 0` and `G.chunks.blockingCount
  === 0` (near + mid rings with colliders, great far landmarks, far terrain, the far skyline
  around the start, atlases, every texture the scene draws; 25 s cap) → `G.finishBoot()` → one
  simulation frame without drawing → `G.renderer.precompile()` (the far ring streams meanwhile),
  then a second `precompile()` round for what those jobs added to the scene
  → first drawn frame → loading screen fades → `G.jobs.release()`, `setDeferFar(0)` and the
  backlog (far ring, `buildings:far2`, held warm-ups) drains through the frame loop on the
  boost source `'backlog'` = 6 ms (touch) / 8 ms (desktop) / 14 ms while the title screen is up.
  A teleport before the first frame (save restore, mission resume) is safe: the shader warm-up
  treats materials that disappear while it waits as done.
  `G.bootStats` = `{init, start, startView, warm, firstFrame, backlog, programs, deferred,
  capped}` (ms since navigation; `backlog` is set when the background streaming finished).
  Test mode (`?test=1`) streams everything synchronously as before and skips the warm-up.
  The loading loops yield with a message task (`breathe()`: nested timers are clamped to 4 ms
  each) and write the status text only when it changes (a new text node lays the page out).
  The loader's running light is its own SVG layer (`#boot .emr`): animating it inside the logo
  SVG re-rasterised that SVG's two blur filters every frame, which took a third of the main
  thread at 4x CPU throttle. Keep animated parts of the loading screen out of filtered elements.
* Lost WebGL context: `main.js` shows the notice 描画が停止しました with the 再読み込み button on
  `renderer:contextlost`; on `renderer:contextrestored {reload}` it hides the notice
  (`reload: false`) or reloads the page — automatically once per minute (sessionStorage guard),
  after that only through the button; the save is written first.

* Boot: loading screen → `loadRapier()` → `import('./manifest.js')` → `G.initSystems()` (async
  inits awaited in `order`) → `G.save.load()` → `G.startSystems()` → first-load job flush →
  `G.finishBoot()` (`G.ready = true`, `game:ready`, `game:start {newGame}`) → `G.run()`.
* Core systems have orders outside the §3.4 table: `jobs 1`, `quality 5`, `input 11`
  (`entities 14`, `save 95`, `debug 99` as in the table). `ui/theme.js` registers `ui` (24),
  `ui/hud.js` registers `hud` (25) and fills `G.ui`, `ui/touch.js` registers `touch` (26).
* Extra optional system fields: `runWhenPaused: true` (system keeps receiving `update` /
  `lateUpdate` with the real dt while paused — UI, camera for photo mode), `critical: true`
  (an init error is fatal), `stub: true` (never replaces an already registered system; real
  modules registering the same name replace stubs regardless of load order).
* `G.setPaused(b)` (calls `onPause`, emits `game:pause`), `G.suspend(reason, on)` (loop off while
  rotated / context lost / page hidden — core sets `'hidden'` itself on `visibilitychange` and
  emits `app:hidden {}` / `app:visible {}`; on touch devices the menus open the pause screen when
  the page is hidden mid-game), `G.frame(realDt, render)` (one loop iteration), `G.perf`
  `{fps, frameMs, cpuMs, steps}`, `G.flags` (parsed URL params + `dev`), `G.newGame`.
* `G.time` extras: `realDt`, `tick` (fixed tick counter), `alpha` (interpolation factor between
  fixed ticks). `time.now` advances while paused; `time.game` does not.
* `G.time.pushScale(v)` → `release()`: temporary time-scale request (slow motion, kill cams,
  cheats). `G.time.scale` (read) is the minimum of the base value and all active requests;
  assigning `G.time.scale` only sets the base. `fx.slowmo()` and the slow-motion cheat use it.
  `G.time.scaleRequests` (count) and `G.time.resetScale()` (tests only: drops every request, base
  1 — the smoke harness calls it between scenarios).
* `G.setFpsCap(30 | 60)` → active cap; `G.fpsCap`. At 30 the requestAnimationFrame loop skips
  refreshes that arrive earlier than 33.3 − 4 ms after the last processed one (≈ 30 fps on 60 /
  90 / 120 Hz displays; the processed frame gets the whole dt) and calls
  `G.quality.setFrameCap(33.3)` so dynamic resolution holds 33 ms instead of 60 Hz. Invalid
  values → 60. `G.run()` applies the saved `fpsCap` setting (`G.settings`) before the first
  frame; `ui/settingsui.js` calls it on change. `G.frame()` / `G.debug.advance()` ignore it.
* World limit: `CONFIG.WORLD_LIMIT` (8160) / `CONFIG.WORLD_EDGE_ZONE` (200). The player capsule
  and `player.teleport` clamp |x|, |z| to the limit; `G.physics.keepInWorld(body)` (called by
  `G.vehicles` for every physics-mode vehicle) brakes / pushes dynamic bodies back inside the
  zone. Owners of other far-travelling dynamic bodies call it once per fixed tick.
* `G.settings.get(key, fallback)` / `.set(key, value)` — user settings persisted separately from
  the save (`mugencity.settings.v1`): `quality`, `dynamicResolution`, `lookSensitivity`,
  `invertY`, `haptics`, `pointerLock`, `volumeMaster|Sfx|Music|Ambient`, `leftHanded`, `showFps`.
  Emits `settings:change {key, value}`. Built-in keys are validated on load and in `set()`
  (type of the default, finite numbers clamped: `lookSensitivity` 0.1..5, volumes 0..1, `quality`
  enum); an invalid `set()` is rejected with a warning, an invalid stored value falls back to the
  default. Keys added by modules are stored as given.
* `G.save.collect()` / `.apply(snapshot)` / `.load()` / `.unregister(key)` in addition to §3.7.
  A handler registered after a save was loaded receives its data immediately.
* Core registers the save key `time` (`{hour, day}`; reset to day 1, `START_HOUR` on `game:new`).
  The player key stores a *safe* position: the last place the player stood or swam (a save
  taken while flying / falling / ragdolling uses it), or beside a vehicle resting on the ground
  / water with `y: null` (snapped on load); out-of-world positions load at the spawn point.
* Autosave and the page-hide flush only run in a session the player entered (never behind the
  title or the loading card); `G.save.now()` itself is not gated. `G.save.available` is false
  when storage is blocked (sandboxed iframe) — `save:unavailable {}` is emitted after boot and a
  toast tells the player once the game is entered.
* Additional events: `input:context {context, prev}`, `input:label {name, label, icon, visible,
  enabled}`, `input:pointerlock {locked, available}`, `app:hidden {}` / `app:visible {}`,
  `save:unavailable {}`, `quality:change {level, prev, renderScale, pixelRatio,
  reason}`, `renderer:resize {width, height, pixelRatio}`, `renderer:contextlost`,
  `renderer:contextrestored`, `settings:change`, `ui:hudmode {mode}`, `ui:waypoint {x, z}`,
  `ui:phoneapp {app}`.

## Jobs, entities, rng, mathx

* Loading helpers: `G.jobs.list()` → `[{key, priority, parked}]` (diagnostics),
  `G.jobs.pendingAbove(priority)`, `G.jobs.hold(keys)` / `release()` (jobs with these keys are
  neither run nor counted by `pending` until the release: warm-ups a loading screen must not
  wait for), `G.jobs.boost(source, ms, seconds = Infinity)` (raises the per-frame budget on
  behalf of `source` until `boost(source, 0)` or for `seconds`; sources do not overwrite each
  other: `'backlog'` = the streaming backlog after the loading screen, `'tex'` = the texture rush
  after a jump), `G.jobs.boosted(source)`, `G.jobs.boostMs` (the largest live request; assigning
  it sets the source `'default'`). While a boost is live the frame uses `max(budgetMs, boostMs,
  20 % of a long frame up to 120 ms)`.
* `G.geomem` (`core/geomem.js`): `releaseOnUpload(geometry, keep?, bounds = true)` drops the CPU
  array of every attribute / the index once three uploaded it (an empty array of the same type
  stays; `count` is kept; a missing bounding sphere is computed first unless `bounds` is false);
  `keep` lists attribute names that stay (`'index'` for the index). `releaseObject(root, keep?)`
  does it for a subtree. `G.geomem.stats()` → `{released, mb, geometries}`, `G.geomem.released`,
  `releaseBatch(batchedMesh)` is the same for a complete, never edited `THREE.BatchedMesh`: it
  first forces the per-geometry bounds (three computes them lazily from the vertex data; without
  them the per-instance culling draws every instance). `releaseTexture(dataTexture)` drops the
  pixel array of a DataTexture nobody reads again once it is uploaded.
  `G.geomem.hold(on)` (tests that hash vertex data hold the copies and regenerate),
  `?geokeep=1` keeps every copy. Only for geometry nobody reads or edits after the upload (no
  raycast against it, no attribute edits, no `toNonIndexed` / merge). A released geometry cannot
  be re-uploaded: after a lost WebGL context the page reloads (see Renderer).

* `G.jobs.add()` returns a handle `{cancel(), done, cancelled, error, promise}`; a new job with
  the same `key` cancels the pending one. Also `G.jobs.cancel(key)`, `.has(key)`, `.pending`,
  `.loading` (larger budget), `.clear()`. A throwing job is reported and dropped.
* A job that waits must not spin on a bare `yield` (it would be re-stepped all frame long and
  starve lower priorities): `yield G.jobs.NEXT_FRAME` parks it until the next frame's `run()`
  (one `flush()` counts as one frame), `yield G.jobs.sleep(seconds)` for that much real time.
* `G.entities.query()` tests sphere overlap in 3D (`dist ≤ radius + e.radius`); without `out` it
  returns a new array. Extras: `get(id)`, `has(e)`, `count`, `update(e)` (re-hash a static entity
  now), `raycast(origin, dir, maxDist, filter, maxRadius)` (ray vs. bounding spheres). `all` is
  an array (do not remove while iterating it); `byType()` returns a live `Set`.
* `core/rng.js`: `RNG` (sfc32: `next, range, int, irange, chance, sign, pick, weighted, shuffle,
  gauss, inCircle, fork, getState/setState`), `mulberry32`, `sfc32`, `hash1/2/3(+f)`,
  `hashString`, `valueNoise2/3`, `valueNoise2p` (tileable), `simplex2/3`, `fbm2/3`, `vfbm2`,
  `fbm2p`, `ridged2`, `warp2`, `warpedFbm2`, `worley2`, `worley2p`. Noise returns ~[-1, 1]
  (ridged / worley: [0, 1]).
* `core/mathx.js`: scalar helpers, angle helpers (yaw convention of §1), easing, `tmpVec3()`…
  ring pools (never store the returned objects), `formatYen(n)`.

## Input (`core/input.js`)

* Sign conventions: `move.x/steer/roll/yaw +1 = right`, `move.y +1 = forward`, `pitch +1 = nose
  up`, `lift +1 = up`, `look.dx > 0 = turn right`, `look.dy > 0 = look down` (radians per frame).
* `btn(name).pressed/released` are valid in `update()` **and** `fixedUpdate()` (each edge is
  delivered to exactly one fixed tick). Quick taps between two frames are never lost.
* Context `menu` suppresses all gameplay input (only `pause`, `phone`, `map` stay live).
* Contexts are a **base + overlay stack**: `setContext(ctx)` sets the gameplay base (player,
  vehicles, missions); `pushContext(ctx)` (UI: panels, dialogs, title, pause, photo mode) pushes
  an overlay and returns a restore that removes exactly that overlay, in any order, once.
  `input.context` is the effective context (top overlay, else the base), `input.baseContext` the
  base; a base change under an overlay takes effect when the overlays are gone.
  `input:context` fires only when the effective context changes.
* Fixed-tick button edges never cross a pause or a context switch: presses made while paused
  (or at time scale 0) are not delivered to the first tick after resuming.
* Every user gesture (pointer down, touch end, key down) calls `G.audio.unlock()` until
  `G.audio.unlocked`, and once more after `app:visible`.
* Desktop without pointer lock (the browser refused it, e.g. a sandboxed iframe):
  `input.pointerLockAvailable = false`, `input:pointerlock {locked:false, available:false}` and
  the on-screen buttons are shown (mouse drag still looks around).
* Device feeds used by `ui/touch.js`: `feedMove`, `feedButton`, `feedAxis`, `feedLook`,
  `press(name)` (one-frame tap), `tap(x, y)` (world tap → `tap:world`, payload also has `normal,
  distance, origin, dir, collider`; `point` is null when nothing was hit; entities without their
  own collider are found by a ray-vs-sphere fallback when they define `onTap` or
  `getInteractions`).
* `simulate(state)` **replaces** the simulated state (`move`, `buttons`, axes persist until the
  next call; `look`, `taps` are one-shot); `simulate(null)` clears it.
* `bike` context only: `pitch` = rider lean from the stick's vertical axis (touch stick +
  simulated `move.y`, pull back = +1; 25 % dead zone, rescaled) plus Ctrl / C (lean back = +1).
  `player_vehicle` forwards it as `controls.pitch` → `bike.js` wheelie (> 0.35 with throttle) /
  stoppie (< −0.35 with hard braking). Tests: `simulate({move: {x: 0, y: -0.9}, throttle: 1,
  brake: 0})` (the explicit axes override the move-derived pedals). Cars never get a pitch.
* Desktop keys: WASD / arrows, Space, Shift, C, E, F, R, Q (next weapon), Z (previous), T
  (weapon wheel), X, H, L, N (radio; also R in vehicles), V, Tab, M, Esc / P, B, G, 1 / 2
  (special1 / special2), J / K (attack / aim without pointer lock), mouse buttons while the
  pointer is locked, wheel = next / previous weapon. Aircraft: W/S pitch, A/D roll, Q/E yaw,
  Shift = up / throttle, Ctrl or C = down / brake.

## Physics (`physics/physics.js`, Rapier 0.21)

* `G.physics.MASKS.<GROUP>` holds the default interaction groups of the §6 table. `PLAYER`
  behaves like `CHARACTER` (everything that collides with characters collides with the player).
  `groups` arguments accept a group name (`'VEHICLE'`), a single `GROUPS` bit or a full value
  from `mask()`. Defaults: `addStatic` → STATIC, dynamic bodies → PROP, kinematic → CHARACTER.
* Rapier scene queries only see colliders after the next world step; the wrapper additionally
  tests colliders created since the last step, so add-then-raycast in one tick works.
* Query hits come from a ring of 16 reusable objects — copy what you keep. Query `groups` is a
  mask of `GROUPS` bits to hit (default: everything solid; sensors only with `sensors: true`);
  `filter(collider, entity)` is an optional predicate.
* `onContact(target, cb, {minImpulse})` fires on steps where the pair's contact impulse is at
  least `minImpulse` (default `0.5 × mass`, 40 for non-dynamic) — resting contacts are silent.
  `info = {impulse, force, point, normal, otherCollider, otherBody, collider}` (reused object).
  Returns an unsubscribe function. Any number of listeners may watch one body (each with its own
  `minImpulse`); an unsubscribe removes only its own. `onTrigger` listeners stack the same way.
* `keepInWorld(body)` — soft world boundary for a dynamic body (see Boot, systems, loop).
* Extras: `onTrigger(target, cb(otherEntity, {entered, ...}))` for sensors, `addCollider(body,
  desc, opts)`, `setMass(body, kg)`, `syncBinding(body)` (after teleporting a bound body),
  `applyExplosion(pos, radius, impulse, cb?)` (returns the number of bodies pushed),
  `gravityScale`, `stats()` also returns `bindings`, `stepMs`.

## Renderer (`render/renderer.js`)

* `post.set(key, value)` keys: `exposure, saturation, contrast, tint, vignette, damageFlash,
  underwater, blur, speedLines, grain, fade, bloomStrength, bloomThreshold, bloomKnee,
  bloomRadius`; `post.get`, `post.reset`, `post.params`.
* `addPassHook(fn, stage)` with stages `beforeScene | afterScene | afterPost`; returns a remove
  function. `fn({three, scene, camera, target, width, height, dt, stage})`.
* `setOverride(scene, camera)`, `getDefaultEnvironment()` (neutral PMREM; `scene.environment`
  is free for the sky module), `useDepthTexture(on)` / `depthTexture`, `sceneTarget`,
  `worldToScreen(pos, out)`, `resize()`, `gpu`, `contextLost`, `frame` (the `#game` element),
  `canvas`, `THREE`.
* `info()` → `{drawCalls, tris, points, lines, postCalls, programs, geometries, textures, width,
  height, bufferWidth, bufferHeight, pixelRatio, hdr, msaa, frame}` (scene numbers exclude post).
* After a WebGL context restore, modules owning render targets must rebuild them on
  `renderer:contextrestored`.
* Dynamic resolution (`quality.auto`, off in test mode): lowers `renderScale` while frames are
  slower than ~21 ms, raises it after sustained fast frames. If three steps lower made frames no
  faster, the frame rate is capped by the display / browser (30 Hz power saving, throttled
  iframe): the scale is restored and the cap (`G.quality.frameCapMs`) becomes the target until
  frames run clearly faster again.
  A learned cap is only accepted when it is a plausible display cadence (≤ 34.5 ms) and the
  frame is not CPU bound (window CPU average > 17.6 ms and ≥ 70 % of the frame time): otherwise
  the scale keeps dropping to `minRenderScale` and the level fallback below takes over.
* `G.quality.setFrameCap(ms)` (0 = none) — a deliberate frame cap the resolution controller
  targets; `frameCapMs` reports max(learned cap, set cap).
* **Automatic level (`G.quality.detect(gpu?)`)**, run at boot (empty GPU string), by
  `refineForGPU(gpu)` once the renderer knows the GPU, and by the settings 自動 choice.
  Touch devices (`G.quality.touch`: primary pointer coarse, or a mobile / iPadOS user agent with
  touch points; a touch laptop with a mouse stays desktop) never get more than `medium`:
  iOS / flagship GPU strings (Apple GPU, Adreno 7xx / 8xx, Mali-G7x and G6xx+ (3 digits),
  Immortalis, Xclipse) → `medium`; other GPUs (Adreno ≤ 6xx, Mali-G5x / G6x / T / 4xx, PowerVR,
  SGX, Vivante) → `low`; an unknown / masked GPU → `medium` on iOS or with ≥ 8 cores and ≥ 6 GB
  (`deviceMemory`, 4 when unknown), else `low`. Software GL → `low`. Desktop: `high` (`medium`
  with ≤ 2 cores). The result never exceeds the remembered ceiling (below).
* **Touch profile** (`config.js` `TOUCH_CAPS`, `presetFor(level, touch)`): on touch devices
  `G.quality.get(key)` returns `min(preset, cap)` at every level, also for a manual 高 / 最高 —
  `maxPixelRatio` 1.5, `shadowMapSize` 1024, `shadowDistance` 28, `npcCap` 22, `trafficCap` 16,
  `parkedCap` 20, `viewDistance` 3000, `lod0Radius` 180, `lod1Radius` 600, `lod2Radius` 3000,
  `propDensity` 0.65 (downtown at touch-medium: 166 draws / 639k tris by day, 147 / 695k at
  night, after GC 475 / 533 MB heap; before the caps 225 / 913k and 179 / 840k; touch-low 135 / 437k and 97 / 381k; `tools/shot.d/stab_budget.mjs --gc --touch 1`). A cap never goes below the low preset, so
  `low` is identical everywhere; desktop presets are unchanged. Read presets only through `G.quality.get` (or `presetFor` with
  `G.quality.touch` when a module must hold a whole table). `setTouchProfile(on)` forces the
  profile (tools / tests; emits `quality:change` reason `level`).
* **Automatic level fallback** (inside `sampleFrame`): when `autoLevel` (level chosen
  automatically) and `auto` (dynamic resolution) are on, `renderScale` is already at
  `minRenderScale` and the 30-frame window average stays over budget (21 ms, or 1.2 × the frame
  cap) for a net 6 s of sampled frames, the level steps down once (ultra → high → medium → low),
  then waits ≥ 20 s of sampled frames before another step. It never raises, never runs while
  paused / loading (those frames are not sampled) or in test mode (`auto` is off there; a test
  sets `G.quality.auto = true` by hand), and a manual level (`set()`, `G.debug.setQuality`)
  turns `autoLevel` off. A step emits `quality:change` twice — reason `detect` (modules apply the
  new level as for a GPU detection) then reason `auto-level` (notification) — shows the toast
  画質を自動調整しました, and stores the reached level as the ceiling: settings key
  `qualityAutoCeiling` (persisted with the settings, `mugencity.settings.v1`), so later
  `detect()` calls (next boot, settings 自動) never exceed it. `G.quality.autoCeiling` (getter,
  level or null), `G.quality.resetAutoCeiling()`.
* Quality keys beyond §3.8: `minRenderScale, shadowSoft, bloomLevels, fxaa, anisotropy,
  textureSize, atlasSize, nearTextureSize, lod0Radius, lod1Radius, lod2Radius, physicsRadius,
  parkedCap, animalCap, decalCap, debrisCap, vegetationDensity, propDensity, waterQuality,
  cloudQuality, dynamicLights, envMapSize`.
* Phone-safe detection: `G.quality.detect(gpuName?, hints?)` gives a touch device `medium` only
  when it is strong — a flagship GPU family (Adreno 7xx+, Mali-G7x / G6xx+, Immortalis, Xclipse)
  and more than 4 GB where `navigator.deviceMemory` is reported (`<= 4` → `low` whatever the
  GPU), an iOS device of the 6 GB+ screen classes (logical short side >= 393 pt, iPads >= 834 x
  1194) on iOS 16+, an unknown GPU with >= 8 cores and >= 8 GB. Everything else → `low`.
  `hints = {mem, cores, touch, ios, iosStrong}` replaces what the browser reports (tools, tests).
* Crash memory: `G.quality.noteCrash(reason, level?)` → new ceiling | null. When the level is
  automatic the next detection stays one level below the level that failed (the running session
  keeps its level). Called for a lost WebGL context and for the *boot marker*: `quality.init`
  stores `{level, t}` under the settings key `bootMark` when a boot starts at an automatic
  level; `G.quality.bootSurvived()` (main.js, 15 s after the first frame and on `pagehide`)
  removes it. A marker younger than 5 minutes found at the next boot means the page died while
  loading (on phones: the tab was killed for its memory) → `G.quality.crashedLastBoot` holds
  that level and the automatic level starts one step lower.
* Early fallback: during the first minute of sampled play two consecutive evaluation windows
  slower than 45 ms on average step the automatic level down at once (8 s between two such
  steps) instead of first walking the resolution to its floor.

## Textures / materials (`render/textures.js`, `render/texgen.js`, `render/materials.js`)

* `G.textures.get(key, {type: 'map'|'normal'|'roughness'|'emissive', repeat})`, `getSet`,
  `has`, `keys`, `meta(key)`, `atlas(key)` / `atlasUV(key, cell, out)`, `makeSign(text, style)`
  (presets `shop, neon, road, billboard, plate, danger, wood, info`), `shopName(rngOrSeed,
  kind)`, `slogan(rngOrSeed)`.
* Facade sets: one tile = `meta.bays × meta.floors` windows covering `meta.tileW × meta.tileH`
  meters; all have normal / roughness / emissive maps.
* Atlases are 4 × 4: `road_markings` (line_solid, line_dashed, line_double, line_yellow,
  arrow_straight, arrow_left, arrow_right, arrow_straight_left, arrow_straight_right, stop_line,
  stop_text, speed_40, speed_60, diamond, zebra, bike), `particle_atlas` (soft, smoke1, smoke2,
  fire1, fire2, spark, debris, drop, ring, star, leaf, glass, flash, puff, line, dot),
  `sprite_atlas` (glow, cone, shadow, arrow, ring, cross, heart, yen, star, exclaim, question,
  dot, square, triangle, bolt, chevron), `sign_atlas`, `neon_atlas` (16 signs each).
* `G.materials.get(key, opts)` (variants cached per option set), `solid(color, opts)`,
  `glow(color, intensity, opts)`, `basic(color, opts)`, `setNight(f)` / `night` (drives facade
  window + billboard emission; follows the game clock until the sky module calls it).

## UI (`ui/theme.js`, `ui/hud.js`, `ui/touch.js`)

* `ui/theme.js` exports `ui, icon(name, size), el(tag, props, children), injectCSS(id, css),
  onTap(node, fn), ICONS` (≈ 65 stroke icons). `G.ui.layer(name)` returns a full-frame layer
  (`world 10, hud 20, controls 30, panel 40, overlay 50, top 60`). CSS variables `--mg-*` and
  safe-area variables `--sat/--sar/--sab/--sal` are defined on `#game`.
* Panels: `G.ui.registerPanel(name, {open(container, data, ctl), close(), modal})`;
  `openPanel` switches input to `menu`, `closePanel` restores it. `listPanel()` returns
  `{close(), setItems(items)}` (`closeOnSelect`, `empty` options); `dialog()` resolves with the
  chosen index (`G.ui.activeDialog.choose(i)` for scripts).
* The basic HUD handles the `pause` button while `G.menus` is absent and the `phone` button
  while `G.phone` is absent — the UI module takes over simply by registering those systems.
* `G.touch.layouts[context]` is editable (`G.touch.rebuild()`), `G.touch.setVisible(b)`,
  `G.touch.button(id)`. A finger holding the joystick or dragging the view keeps working across
  context switches (car enter / exit, panel close); buttons are released on a rebuild.
* `listPanel` tabs: `[{id, label, items?}]` — a tab without its own `items` shows the shared
  `items`; `onTab(tab, index)` is called on every switch (use `handle.setItems()` there).

## Debug & tools

* Test mode (`?test=1`): no realtime loop (add `&live=1` to keep it), pixel ratio 1, seeded
  `Math.random`, no storage writes, no CSS animations, instant fades, no pointer lock.
* `G.debug.advance(s, {render = true, renderEach = false})`: `renderEach` renders every simulated
  frame (recordings, render-dependent checks; slow headless). While frames run unrendered
  `G.debug.simNoRender` is true — `characters` then keeps posing every character within 90 m of
  the camera (normally a character nobody saw for 3 frames is posed every 12th frame), so riders
  and pedestrians are in their real pose after `advance(…, {render: false})`. Other systems that
  skip work for unseen objects may read the same flag. `G.debug.renderedFrames` counts frames
  rendered through the debug API (tests).
* `G.debug.showcase(obj, {time})`: `'night'` (also `'dusk'`, `'dawn'`, `'day'` or an hour 0..24,
  night from 20:00 to 04:30 with ramps) dims and cools the studio lights, darkens the backdrop,
  turns the environment down and drives `G.materials.setNight(k)` (re-applied every frame while the
  showcase is up) so lamps, lenses, windows and signs light up, plus a night grade on
  `G.renderer.grade` (cool gain / lift, lower saturation, no light shafts); `showcase(null)`
  restores the world grade and hands the night factor back to the sky. Vehicle lamps follow the
  vehicle (`v.lightsMode = 'on'` before showcasing shows head / tail lights).
* `G.debug` extras: `render()`, `screenStats()`, `clearErrors(match?)`, `setOverlay(on)`,
  `camActive`, `log(tag, ...)`. `showcase()` hides the HUD unless `{ui: true}`.
  `seedRandom(seed)` replaces `Math.random` with a seeded generator (mulberry32) so an
  RNG-sensitive check is reproducible; `seedRandom(null)` restores the previous generator
  (returns the seed or null). `resetState()` emits `debug:resetState` so modules drop
  persistent gameplay bookkeeping that would leak between smoke scenarios (listeners reset
  state only — never despawn or rebuild); `h.reset()` calls it after every scenario.
  The world registers position finders on `G.debug`
  (`findDriveSpot`, `findOpenGround`, `findClearSpot`, `findSeaSpot`, `findShore`, see
  world.md *Finding test positions*): scenarios place things by query, not by coordinates.
* Bound objects (`G.physics.bind`) are interpolated: with exact 1/60 s frames (`advance`) they
  trail the body by one tick.
* `tools/lib.mjs` helpers passed to scenarios / scripts: `evalG, advance, settle, assert,
  assertNear, shot, stats, errors, simulate, reset, snapshotBoot, wait, expectProblem(regex),
  log`; exports `seedFor(name)`, `openGame({args})` (extra Chromium flags).
  `node tools/smoke.mjs [filter] [--q low] [--release] [--ordered] [--repeat N] [--no-isolate]`;
  scenarios may `export const timeout = seconds`. **Isolation:** after the base checks the
  harness records the boot values (`h.snapshotBoot()`: traffic / npcs / animals `density` +
  `ambient`, `animals.sharksEnabled`, vehicles `holdOutsidePhysics` / `runOverPlayer` /
  `maxVehicles`, `police.ignorePlayer`, `weather.auto`, `missions.results`, `chunks.viewScale`,
  clock, day length, weather, quality) and runs the **standard reset** before every scenario
  (`h.reset({full: true, seed: seedFor(file)})`, every step guarded: simulated input, debug cam,
  showcase, panels, phone, minimap, pause menu, time scale, mission abort, activity stop, world
  events, gadget, chaos, wanted level, player on foot / respawned / healthy / scale 1 / no
  abilities, non-persistent vehicles despawned, `G.debug.resetState()`, boot values restored,
  teleport to `G.world.spawnPoint` + settle + 0.25 s, `seedRandom`). After every scenario it runs
  the light reset (`h.reset()`). `--ordered` runs the filters in the given order (repeats allowed)
  to reproduce order-dependent failures; `--repeat N` runs the list N times in one page.
* `node tools/shot.mjs --gc …` exposes `window.gc()` and precise `performance.memory`;
  `tools/shot.d/stab_budget.mjs` measures draw calls, triangles, retained heap and the CPU-side
  geometry / texture bytes reachable from the scene at downtown day, neon night and a 240 m
  helicopter view (`STAB_OUT`, `STAB_VIEWS`), against the budgets of ARCHITECTURE §3.8, and
  the rendered cost per scene group (hide it, render, diff `G.renderer.info()`; shadow passes
  included). `tools/shot.d/stab_shots.mjs` shoots a motorcycle wheelie driven only by
  `G.input.simulate` (stick pulled back + throttle) and `G.debug.showcase(car, {time})` at night
  and day. `40_robustness` covers the engine edge cases (world edge,
  saves, settings, jobs, time scale, dynamic resolution); `50_production` boots `index.html`
  without `?test=1` in its own browser context (title → はじめる → real frames → save → reload →
  つづきから) and `artifact.html` inside `<iframe sandbox="allow-scripts">`. All scenarios share one page: the harness calls `h.reset()`
  and restores the viewport after each one, and reloads the game after a timeout.

## Integrated foundation build (world slice + gameplay slice)

How the placeholder world (`docs/api/world.md`) and the gameplay slice
(`docs/api/foundation-slice.md`) run together. Smoke: `tools/smoke.d/30_integration.mjs`;
screenshot tour: `node tools/shot.mjs --script tools/shot.d/integration.mjs` (title, loading,
foot, drive, night, map, bird, coast and the 360x640 / 430x932 layouts → `shots/integration/`).

* **Boot** (real run): `player.start()` places the player at the saved position, else at
  `G.world.spawnPoint`, and only *requests* the surrounding chunks (`G.chunks.preload`);
  `main.js firstLoad()` runs the generation jobs behind the boot screen with a progress bar, so
  meshes and colliders around the start position exist before `game:ready`. In test mode
  everything is loaded synchronously (`ensureLoadedAround`) as before.
* **Title → loading → game** (`G.menus`): `startNewGame()` / `continueGame()` return promises.
  A new game shows the loading card (`G.menus.loading`, `.loadCount`), streams the world around
  the spawn point in time slices, emits `game:new`, waits for `G.chunks.readyAround(player,
  physics radius)` and only then closes the title, re-enables player control and emits
  `title:closed {newGame}`. `continueGame()` skips the card when the world around the player is
  already streamed (the usual case).
* **Streaming API additions** (`G.chunks`): `preload(x, z)` → pending chunk count (non-blocking
  `ensureLoadedAround`: pins the focus, queues jobs, the caller / frame loop runs them) and
  `readyAround(x, z, radius)` (every chunk within `radius` settled, the centre one at LOD 0 with
  colliders). Loading screens: `while (G.chunks.preload(x, z) > 0) { G.jobs.flush(30); await
  nextTask(); }`.
* **Starter car**: `G.traffic.spawnStarter(id = 'compact')` / `G.traffic.starter` — one car at
  the curb next to the spawn point (a roadside bay within 25 m is preferred), spawned on every
  `game:new` and at every real boot (not at boot in test mode). It is the only ambient content
  of the stubbed traffic system; the real traffic module replaces it.
* **Vehicles outside the physics ring** are held, not dropped: `G.vehicles` disables the body of
  a `'physics'`-mode vehicle while `G.chunks.at(pos).physics` is false (`vehicle.suspended`;
  `speed` / `velocity` read 0 meanwhile) and re-enables it — velocity intact — when the colliders
  are back. Outside the chunk grid nothing is held (the world limit brings the vehicle back). A car left behind is still
  parked where it was when the player returns. Other owners of far dynamic bodies must do the
  same (or remove them); the player capsule has an analytic `groundAt` safety net.
* **Camera framing** adapts to short portrait frames (aspect below ~2.16, e.g. 360x640): less
  look-at lift and a slightly longer boom keep the character / vehicle above the touch cluster.
* Chunk providers after boot, in order: `terrain` (46), `roadmesh` (48), `buildings` (50),
  `props` (52), `vegetation` (54), `landmarks` (56), `interiors` (58) — the last five are the
  empty stubs their module owners replace.

## Streaming view distance (`G.chunks`)

* `G.chunks.setViewScale(k)` (0.5..1.5, default 1) → applied scale; `G.chunks.viewScale`. The
  user's 描画距離: `lod1 = preset × min(1.25, k)`, `lod2 = preset × k`; lod0 / physics stay at the
  preset (detail and colliders). The scale lives in chunks and `readRadii()` re-applies it on
  every `quality:change` (level / detect), so a quality switch never drops it.
  `ui/settingsui.js` calls it for the `viewDistance` setting.

## Test hooks in gameplay modules

* `G.inventory` listens to `debug:resetState`: back to the new-game loadout (fists equipped,
  phone, no other weapons / items / ammo; a running reload is cancelled).
* `G.animals.spawn(kind, {calm: true})`: a dog never barks at or walks up to the player on its
  own (it still reacts to petting, feeding, damage and gunfire) — deterministic pet tests.

## Deviations / open points

* `src/core/stubs.js` (default gameplay API stubs) is not part of the foundation slices so far;
  `G.debug` / the HUD guard every optional system instead.
* The temporary `src/world/_testscene.js` is gone: the placeholder world (`docs/api/world.md`)
  provides the ground, sky and lighting. The core smoke scenario builds its own small physics
  fixture far out at sea.
