# Textures and materials — `G.textures`, `G.materials` (tex module)

Every texture of ARCHITECTURE §7 is generated procedurally on the device as a seamless PBR set.
`G.materials` turns those sets into a small number of shared materials with weather, wind and
night shader patches.

* **Files**
  * `src/render/textures.js`: the `G.textures` system (cache, time slicing, upload).
  * `src/render/materials.js`: the `G.materials` system.
  * Generators: `tex_core.js` (noise, Sobel normals, ORM packing, alpha dilation, text helpers,
    **managed textures**), `tex_ground.js`, `tex_build.js`, `tex_sign.js`, `tex_nature.js` and
    `tex_fx.js`.
  * `src/render/tex_avg.js`: baked average colours of every key (written by `tools/tex_avg.mjs`;
    re-run it after changing a generator: `npm run build && node tools/tex_avg.mjs`).
* **Smoke**: `tools/smoke.d/15_tex.mjs`.
* `src/render/texgen.js` (the foundation placeholder) is no longer imported.

## `G.textures`

### Reading keys and sets

**`getSet(key)`** returns `{map, normalMap, roughnessMap, emissiveMap, alpha, meta, ready}`
immediately.
* Absent maps are `null`.
* The textures start as tiny placeholders in the key's average colour. A `G.jobs` job fills them
  in place: the same `THREE.Texture` objects receive the final images, so materials never need
  rebuilding.
* Sets are cached forever.

**`get(key, {type, repeat})`** returns one texture.
* `type` is `map` (the default), `normal`, `roughness` / `orm`, or `emissive`.
* With `repeat` it returns a cached clone that shares the same image.
* A clone you take yourself (`get(k).clone()`) also works. Clones made before the images are
  ready are tracked and re-uploaded when they are.

**`meta(key)`**, **`frames(key)`**, **`atlas(key)`** and **`atlasUV(key, cell, out?)`** give the
metadata. Frame tables exist before generation.

**`keys`** lists the 118 canonical keys and **`aliases`** maps alternative names to them:
* `leaves_broadleaf` / `pine` / `palm` / `bamboo` / `sakura` → `leaves_1` .. `leaves_5`
* `container` → `container_1`
* `vending` → `vending_1`
* `rubber_tread` / `tyre_tread` → `rubber`
* `water_normal_2` → `water_ripple`
* `stop_sign` → `traffic_signs`

**`has(key)`** reports whether a key exists.

**Unknown keys** return a neutral grey set and warn once. They never throw.

### Controlling generation

* **`ready(key)`** reports whether a key's final images were generated at least once.
* **`whenReady(key)`** returns a Promise that resolves when the key's **real pixels are readable**
  from `set.map.image` (…`normalMap` / `roughnessMap` / `emissiveMap`). It starts generation, or
  generates again when the CPU copy was released. Read the pixels in the callback (or within
  about 3 s).
* **`pixels(key)`** returns the set when its real pixels are readable right now, else `null` (and
  starts generation). For job generators that poll: `while (!(set = T.pixels(k))) yield;` — a
  promise cannot resolve inside `G.jobs.flush()`.
* **`complete(key | keys?)`** makes the real pixels available synchronously, for tests or pixel
  reads. It can take 10–100 ms per key.
* **`average(key)`** returns `[albedo hex, ORM hex | -1, alpha 0..1, emissive hex | -1]` from the
  baked table, at once and without generating anything. Use it instead of averaging an image.
* **`stats()`** returns `{keys, ready, generated, generations, pending, gpuMB, cpuMB, lost,
  slowest, worstStep}`.
* **`generationMs[key]`** and **`stepMaxMs[key]`** record total CPU time and the longest slice
  per key.
* **`profile(key)`** re-runs a generator and lists slices over 4 ms.

### Lazy generation and the first frame

`G.textures.lazy` is `true` in the real game and `false` in test mode (`?test=1`: every requested
key is generated at once, as before).

In lazy mode `getSet(key)` only creates the set: its maps are 4 × 4 placeholders in the key's baked
average colour (`set.ready` is already `true` — the colours are final, the detail is not). The
pixels are generated when one of these happens:

1. **Something draws the set.** three.js uploads the placeholder, `G.textures` sees the upload
   and starts the generator (job key `tex:<key>`, priority 65). The detail swaps in a few frames
   later, with no change of the mean colour.
2. **A pixel consumer asks**: `whenReady`, `pixels`, `complete`.
3. **The loading screen.** `start()` adds the job `tex:scan`: while the world streams in it calls
   `queueVisible()` every few flushes, so the boot's job flush also generates what the start scene
   draws. On `game:ready` `completeVisible()` finishes whatever is still missing, synchronously,
   before the first frame.

Hooks for a boot pipeline or a loading screen:

| Call | Result |
|---|---|
| `visiblePending()` | number of sets the scene draws that would show their placeholder: not generated yet, or (lazy mode, objects within 120 m of the player) generated but dropped by `trim()` before their first upload (0 = no placeholder in the next frame) |
| `queueVisible()` | queues those sets through `G.jobs` (keys `tex:<key>`), returns how many |
| `completeVisible(maxMs?)` | generates them synchronously (optionally time-boxed), returns how many |

"The scene draws" means: sets referenced by a material of a visible scene object (map slots and
texture uniforms), sets whose placeholder already reached the GPU, and requested shader inputs
(`noise`, `water_normal`, `water_ripple`).

Measured on medium-touch (390 × 844, software WebGL): 38 of 118 keys are generated before the
first frame, 1.6 s at 1× CPU and 3.7 s at 4× throttle (before: 66 keys, 8.4 s at 1×).

### Cold jumps: teleport, respawn, fast travel

A jump to a place whose sets were never drawn would show flat placeholder facades and floors for
seconds (one set costs 70–200 ms on a phone, the frame loop gives texture jobs 3 ms per frame).
`G.chunks.ensureLoadedAround(x, z)` — behind every `G.player.teleport`, respawn, checkpoint and
fast travel — therefore ends with the arrival sequence (lazy mode only, budget in
`G.chunks.arrival`):

1. `completeNear(x, z, radius, maxMs, nearMs)`: the sets the loaded scene draws are generated
   synchronously, nearest first. Those used within 120 m of the arrival point are uploaded at
   once, also when their object is behind the camera.
2. `rush(seconds, at)`: the frame loop takes over what is left and what appears in the next
   frames.
3. Fades wait: `G.ui.fade(false)` (the fade-in from black) waits for `G.textures.settled()`
   first in the real game (≤ 2.5 s; instant in test mode), so every faded jump opens on the
   final textures.

| Call | Result |
|---|---|
| `completeNear(x, z, radius = 80, maxMs = Infinity, nearMs = maxMs)` | number of sets finished. Distance of a set = horizontal distance from (x, z) to the bounds of the nearest visible scene object that uses it. Sets within `radius` get up to `nearMs` of wall-clock time in total, the others only run while less than `maxMs` has passed; whatever is cut off continues as a `tex:<key>` job. 0 outside lazy mode |
| `wanted(x = 0, z = 0)` | `[{key, dist}]`: what `completeNear(x, z)` would make, in its order (diagnostics) |
| `rush(seconds = 5, at?)` | for up to `seconds`: every set the scene draws is queued whether its placeholder was drawn or not (and uploaded when done if it is used within 120 m); while sets are missing the job budget is raised with `G.jobs.boost('tex', 10 ms on touch / 12 ms)`. The scene is looked at after the updates of each of the first three frames (`lateUpdate`), then five times per second. `at = {x, z, radius, ms}`: near sets that turn up in those first three frames are finished before the frame is drawn (at most `ms` in total). Ends when nothing is left, not before 1.5 s |
| `rushing` | `true` while a rush is on |
| `settled(maxSeconds = 2.5)` | `Promise<number>`: resolved when `visiblePending() === 0` and no key is generating (checked after two frames at the earliest), or after `maxSeconds`, with the number of sets still missing. Keeps a rush going. Resolves at once with 0 outside lazy mode, so callers need no mode check; a second call within one frame and 250 ms of the last result (no `rush()` in between) returns that result at once, so a caller's own wait and the fade's wait do not add up |
| `invalidate(keys?)` | puts generated sets back to their placeholder (CPU pixels and GPU copy dropped) — tests and diagnostics; returns how many |

A placeholder that is drawn without a jump (an object that appears in an already loaded scene)
starts a 3 s rush by itself, so the rest of the scene's sets are queued before they are drawn and
the raised budget applies.

**The 120 m rule.** Pixels that no frame uploaded are dropped after about 3 s (`trim()`), and the
set would be generated a second time, behind its placeholder, when the camera turns to it. Within
120 m of the player a generated set is therefore uploaded ahead of its first draw (arrival, rush,
start of the game), and a set that lost its pixels before any upload counts as missing again
(`visiblePending()`, `wanted()`, `completeNear()`, `rush()`). Farther away a texture goes to the
GPU with its first draw, as before: the sets of objects hundreds of metres behind the camera would
cost 5–10 MB of texture memory per place. `G.textures.lastArrival` = `{ms, walkMs, uploadMs,
uploads, wanted, near, made, cut}` describes the last `completeNear()` (diagnostics).

Callers of `ensureLoadedAround` get steps 1 and 2 for free, and every fade around the jump gets
step 3 from `G.ui.fade(false)` (`src/ui/hud.js`; a newer `fade()` call during the wait wins).
`G.player.teleport(x, y, z, yaw, {fade: true})`, the hospital / arrest flow and the map's fast
travel also await `settled()` themselves (the player's input stays blocked meanwhile). `G.jobs.boost(source, ms, seconds?)` keeps one request
per source — the texture rush (`'tex'`) and the streaming backlog (`'backlog'`) do not overwrite
each other; `G.jobs.boostMs` is the largest live request.

### CPU pixels are released after the upload

Every map of a set, every sign and plate, and every atlas registered with `manage()` is a
**managed texture**: right after three.js uploaded it, its canvas or typed array is swapped for a
tiny stand-in (`image.__ph === true`, 4 × 4 canvas or 1 × 1 data image in the average colour) and
the canvas is shrunk to 0 × 0. Pixels that nothing uploaded are dropped after about 3 s.

Rules that follow:

* **Never read `texture.image` of a set directly.** Use `whenReady` / `pixels` / `complete`, then
  read. `makeSign` / `makePlate` textures redraw themselves when `image` is read.
* **Never set `needsUpdate` on a managed texture** to change sampler state after it was released;
  that would upload the stand-in. (`quality:change` skips released textures for this reason.)
* `texture.dispose()` still works. A texture that is drawn again afterwards uploads its stand-in
  and regenerates through its `regen` callback.
* **`manage(texture, opts?)`** registers a texture created outside this module whose pixels never
  change after the upload. Give it a `name` first. `opts`: `regen(tex)` (re-create the pixels and
  hand them back with `tex_core.restoreTexture`), `onRelease(tex, image)` (last chance to read),
  `keep` (track only), `free: false` (do not shrink a shared canvas), `placeholder`, `upload:
  true` (upload now through `renderer.initTexture`).
* **`trim(force?)`** releases what can be released (runs by itself once per second).
* **`inventory()`** lists every managed texture: `{name, w, h, cpuBytes, released, gpu, lost,
  regen}`.
* **Lost WebGL context**: after `webglcontextrestored` call **`regenerateAll()`**. It regenerates
  every generated set (they re-upload when done) and returns `{sets, lost}`. `lost` (also
  `G.textures.lost`) counts managed textures without a `regen` callback whose GPU copy is gone:
  when it is above 0 the page should reload. Without the call the same happens lazily, texture by
  texture.

### Signs, plates and names

**`makeSign(text, style)`** returns a cached, clamped sign texture.
* `userData.aspect` is width ÷ height.
* `userData.emissive` is true for neon and lit styles.
* `text` may contain `'\n'` for a second line.
* Preset styles: `shop`, `lightbox`, `neon`, `vertical`, `banner`, `wood`, `road` (`st.arrow`),
  `station` (`st.roma`, `st.next`), `plate`, `billboard`, `warning`, `danger` and `info`.
* `style` can also be an object, merged over a preset.

**`makePlate(seed, kind?)`** draws a fictional Japanese-style licence plate.
* Regions: 無限 / 夕凪 / 風見 / 月見 / 白波 / 星浦 / 鶴丘 / 朝霧.
* `userData.text` holds the plate string; the aspect is 2.

**Name helpers**: `shopName(seed, kind)`, `slogan(seed)` and `brands` (16 fictional brands).

### Conventions

* **Albedo** (`map`) is sRGB.
* **Normal maps** are tangent space in the OpenGL convention (+Y up), built by Sobel from the
  height field, with `NoColorSpace`.
* **`roughnessMap` is ORM-packed**: R = ambient occlusion, G = roughness, B = metalness. three.js
  reads roughness from G and metalness from B. `G.materials` uses the same texture as
  `roughnessMap`, `metalnessMap` and `aoMap`, with `roughness = metalness = 1`.
* **Alpha cut-outs and decals** are RGBA `DataTexture`s: `flipY = false`, rows bottom-up, and the
  colour of transparent texels is dilated from their opaque neighbours. Mipmaps therefore keep
  their colour instead of fading to black fringes. This applies to `road_markings`, `manhole`,
  `graffiti_*`, `traffic_signs`, the leaves and every fx sprite.
* **Data textures** (`noise`, `water_normal`, `water_ripple`) use `NoColorSpace`.
* **Sampling**: every map has mipmaps and trilinear filtering. Anisotropy comes from
  `G.quality.get('anisotropy')`.
* **Wrapping**: surfaces repeat; atlases, sprites and signs clamp.
* **Size** scales with quality keys (see `QUALITY_PRESETS` and `TOUCH_CAPS` in `config.js`):

  | Key | low | medium, high, ultra | Touch devices | Used by |
  |---|---|---|---|---|
  | `textureSize` | 0.5 | 1 | capped to 0.5 | every `G.textures` key, `makeSign`, `makePlate`, the terrain layer arrays |
  | `nearTextureSize` | 0.5 | 1 | not capped | `asphalt`, `asphalt_worn`, `tiles`: surfaces that fill the screen from a metre away |
  | `atlasSize` | 0.5 | 1 | capped to 0.5 | the big shared atlases: buildings, props, vegetation, vehicles, landmarks, decals, particles, the road distance field, the terrain macro texture, NPC atlases |

  Desktop medium, high and ultra are unchanged. `tex_core.texSize(base)` applies `textureSize`;
  `G.textures` steps the `nearTextureSize` keys with `tex_core.texScaleOverride`.
* **Names**: every texture has a `name` (`asphalt:normal`, `buildings:signs`, `vehicle_atlas`,
  `character-atlas`, `roads:sdf`, …), so a GL inventory can attribute memory to its owner.

### Key catalogue

Sizes below are at texture size 1. `meta.tile` is metres per texture repeat, so set UVs to
world metres ÷ tile.

| Family | Keys | Maps (map / normal / ORM / emissive) | Meta |
|---|---|---|---|
| Ground | `asphalt` `asphalt_worn` `concrete` `concrete_wall` `crosswalk` `sidewalk` `sidewalk_tactile` `curb` `grass` `grass_dry` `dirt` `mud` `sand` `rock` `cliff` `snow` `gravel` `farmland` `forest_floor` | 512 / 512 / 256 | `tile` |
| Ground details | `tactile` `tactile_dots` (256), `manhole` (alpha), `drain` (256×512) | map / normal / ORM | `tile` |
| Road markings | `road_markings`: 1024×1536 decal atlas, alpha | map | `frames{name: {u0,v0,u1,v1, metres:{w,l}, color}}`, +V = driving direction |
| Facades | `facade_office_1-4` `facade_glass_1-3` `facade_apartment_1-4` `facade_house_1-4` `facade_shop_1-4` `facade_industrial_1-3` `facade_old_1-2` | 512 / 256 / 256 / 256 RGBA data | `{tileW, tileH, floors, bays, groundFloor, litRatio, family, fascia}` |
| Building materials | `roof_flat` `roof_tile` `roof_metal` `brick` `plaster` `wood` `wood_dark` `metal` `metal_rust` `metal_painted` (white, tintable) `corrugated` `tiles` `shoji` (+emissive) `glass` (ORM only) | 512 / 512 / 256 | `tile` |
| Containers | `container_1-6` | 512 / 512 / 256 | `{tileW 12.2, tileH 2.6, brand}` |
| Signage | `sign_atlas` (1024², lit frames in emissive), `neon_atlas` (emissive = map), `poster_atlas` (6×2 grid), `plate` (4×4 grid + normal), `traffic_signs` (alpha), `billboard_1-8` (1024×512, emissive = map), `graffiti_1-4` (alpha), `vending_1-3` (512×1024 + half-size normal / ORM / emissive) | | `frames` / `grid` / `{title, brand, aspect, metres}` |
| Nature | `bark` `bark_pine` `bark_birch` `bark_palm` `bark_sakura` (512), `bamboo` (256), `hedge`, `flowers` | map / normal / ORM | `tile` |
| Leaf cards | `leaves_1-5` (broadleaf, pine, palm, bamboo, sakura): alpha cut-outs, bottom-centred | 512 / 512 | `{kind:'leaves', type, aspect, alphaTest 0.45, fill, stem}` |
| Props | `fabric` `rubber` (tread: u across, v around) `tyre_sidewall` (1024×256, ring u) `plastic` `chrome` `car_paint` | map / normal / ORM | `tile` |
| FX | `particle_atlas` (greyscale 4×4: soft smoke1 smoke2 fire1 fire2 spark debris drop ring star leaf glass flash puff line dot), `sprite_atlas` (4×4: glow cone shadow arrow ring cross heart yen star exclaim question dot square triangle bolt chevron), `light_glow` `flare` `smoke` `fire` `cloud` (alpha), `noise` (data, r fbm4 / g fbm16 / b ridged8 / a worley8), `caustics`, `water_normal` `water_ripple` (data normals) | map | `grid` |

**Facade notes**
* A facade tile repeats horizontally every `tileW` metres and spans `floors` storeys in `tileH`.
* `groundFloor` names a shop facade key for the street level.
* The emissive map holds RGB = interior light colour and A = the window's switch-on rank (0..254).
  Non-window texels have A = 255. Each window's rank also extends into a 1–4 texel margin, so
  bilinear filtering does not mix in other ranks.

### Generation cost and GPU memory

Measured with headless Chrome on a shared CI machine at quality `high` (texture size 1).
Generation runs in `G.jobs` slices of about 1.2 ms. A new key gets 3 ms of synchronous budget,
then the job takes over.

Memory after boot on a phone (medium-touch, 390 × 844): about 26 MB of live 2D canvases (233 MB
before the release-after-upload lifecycle) and about 103 MB of GL textures (311 MB before).
The per-key table below predates the faster noise loops; current totals are in the smoke log.

The totals below cover generating **all 118 keys**, which never happens in one scene:
* CPU: ≈ 9.0 s in total.
* GPU estimate (RGBA8 + mipmaps): ≈ 308 MB at texture size 1, ≈ 77 MB at 0.5 (`low`).
* A city view is estimated to use 25–40 keys, about 60–110 MB.

| Family | Keys | ms per key | Worst slice (ms) | GPU MB (all) |
|---|---|---|---|---|
| Ground surfaces | 19 | 57–223 (grass) | 5–26 | 57 |
| road_markings | 1 | 165 | 18.6 | 8.0 |
| Facades | 24 | 59–74 | 5–12.5 | 55 |
| Roofs and building materials | 15 | 7–119 | 4–17 | 40 |
| Containers | 6 | 59 | 4.6 | 18 |
| sign / neon / poster / plate / traffic atlases | 5 | 32–76 | 4–7 | 29 |
| Billboards | 8 | 19 | 19.6 | 21.6 |
| Vending | 3 | 63 | 17.6 | 14.1 |
| Barks and bamboo | 6 | 16–125 | 2–25 | 15.7 |
| Leaves | 5 | 47 | 11.2 | 13.5 |
| Props (fabric, tyres, plastic, chrome, paint, hedge, flowers) | 8 | 9–63 | 2–7 | 18 |
| FX | 11 | 3–287 (water_ripple) | 1–16 | 8.5 |

The budget is that every slice stays under 30 ms; the smoke test asserts it. Occasional spikes
above 20 ms are garbage-collection pauses during bulk generation. Individual re-profiles of the
same keys stay at 10–22 ms.

## `G.materials`

All materials are **shared and cached by value** (key + options). Never mutate one. Request a
variant through `opts`, or take `G.materials.clone(mat)`.

### Getting materials

**`get(key, opts?)`** returns the material for a §7 key (aliases accepted).

Options (each combination is cached once):
* `color`, `emissive`, `emissiveIntensity`
* `roughness`, `metalness` (multiplies the ORM metal channel)
* `envMapIntensity`, `normalScale`
* `opacity`, `transparent`, `alphaTest`
* `depthWrite`, `depthTest`, `side` (`'front'` | `'back'` | `'double'`)
* `flatShading`, `vertexColors`, `fog`, `polygonOffset`
* `repeat` (number or `[x, y]`)
* `seed`: facade window bucket
* `weather: false` disables the automatic patches

Notes:
* `get('car_paint', {color})` is routed to `carPaint(color)`.
* Unknown keys return grey and warn once.

**`facade(key, {seed, repeat})`** returns a facade material. Seeds fall into 4 buckets, each with
a different window switch-on order (at most 4 materials per facade key).

**`carPaint(color, {roughness, metalness, flake, envMapIntensity})`** returns car paint.
* Metal flakes are procedural in object space, so meshes need no UVs. They fade out when a flake
  is smaller than a pixel.
* On `high` and `ultra` it is a `MeshPhysicalMaterial` with a clear coat; elsewhere a
  `MeshStandardMaterial`.

**`glass(tint, {opacity, roughness})`** returns clear, reflective, transparent glass with no
depth write, using the `glass` ORM for smudges.

**`chrome()`** and **`rubber()`** return the textured `chrome` and `rubber` (tread) materials.

**`neon(color, {flicker, intensity})`** returns a neon tube.
* It glows at 35 % of its night brightness by day.
* `flicker` adds rare stutter bursts.
* Cached per colour and flicker setting.

**`lightLens(kind)`** returns a lamp lens.

| Kind | Brightness |
|---|---|
| `head`, `high`, `tail`, `fog`, `street`, `street_led` | follows night (`street*` is dark by day) |
| `brake`, `indicator`, `reverse`, `police_red`, `police_blue`, `signal_red` / `amber` / `green`, `ped_red` / `green` | constant |
| `off` | unlit |

Switch a lamp by swapping lens materials (for example `tail` ↔ `brake`, `signal_red` ↔ `off`).

**`solid(color, opts)`** returns an untextured standard material. `opts.weather` adds the
wet/snow patches.

**`glow(color, k, opts)`** returns an emissive material.

**`basic(color, opts)`** returns an unlit material; `opts.additive` gives additive blending.

### Shader patches

Patches are composed per material through `onBeforeCompile`. Programs are shared per set of patch
names through `customProgramCacheKey`. Patches only change the surface colour, roughness, normal
and emissive stage and the object-space vertex, so shadows, fog, `InstancedMesh` and
`BatchedMesh` keep working. World position and normal come from `vViewPosition` and
`nonPerturbedNormal`; no extra varyings are needed.

**`applyWetness(mat, {snow = true})`**
* Wet darkening scales with porosity (rough surfaces darken more).
* A glossy water film covers the surface.
* Puddles form on up-facing surfaces from world-XZ noise. Their area grows with `uWetness`; they
  are mirror-smooth with flattened normals.
* In rain (`uRain`), ripple rings appear in puddles within about 30 m of the camera.
* Snow cover lands on up-facing surfaces and normal-mapped ledges as `uSnow` rises.

**`applyWind(mat, {strength = 0.22, speed = 1, height = 6, flutter = 0.03, mode})`**
* Default mode `'tree'`: sway in the world wind direction, weighted by (local y ÷ height)², with
  a phase that rolls across the city, plus per-vertex leaf flutter. Amplitude scales with
  `uWindSpeed` (0.05 to 1.8 × `strength`).
* Mode `'flag'`: a travelling wave along +X (weighted by `uv.x`) that displaces local Z.
* Displacement is applied in object space, so instancing and batching keep working.
* For swaying shadows, set `mesh.customDepthMaterial = G.materials.windDepth(mat)`.

**`applyNightWindows(mat, {litRatio, seed})`** drives the facade emissive data texture.
* Windows switch on one by one as dusk falls (`uNight`).
* They fill up to `litRatio × uWindowLit` (an hour curve: about 50 % at 17:00, 96 % at 21:00 and
  20 % at 04:00).
* Each tile (`floor(uv)`) and seed has its own phase, so neighbouring buildings and floors differ.
* When a window gets smaller than a few pixels, it falls back to the average lit share, so there
  is no shimmer.

**Automatic patches from `get()`**
* Ground, roof, wall, metal, container, decal and facade keys get **wet + snow**.
* `facade_*` also get **night windows**.
* `leaves_*`, `bark*` and `bamboo` get **tree wind** with matching parameters, so trunks and
  leaves move together.
* Emissive keys follow the night factor:

  | Key | Day share of night brightness |
  |---|---|
  | `neon_atlas` | 40 % |
  | `vending_*` | 30 % |
  | `sign_atlas` | 8 % |
  | `billboard_*` | 5 % |
  | `shoji` | 0 % |
  | `facade_*` | 0 % |

### Shared uniforms

**`uniforms`** holds one object per uniform, updated once per frame by the materials system:

| Uniform | Source |
|---|---|
| `uTime` | real seconds (`G.time.now`) |
| `uNight` | 0..1, from `setNight` (sky), else `G.sky.night`, else the game clock |
| `uWetness` | `G.weather.wetness` |
| `uRain` | `G.weather.rainIntensity` |
| `uWindDir` | vec2 x/z towards, from `G.weather.windDir` |
| `uWindSpeed` | `G.weather.windSpeed` (m/s) |
| `uSnow` | snow cover: eases to `snowIntensity` × 1.25 over ~30 s and melts over ~90 s |
| `uWindowLit` | hour curve |

Every source is read defensively: a missing system leaves the defaults in place.

### Other methods

* **`clone(mat)`** returns an independent copy that keeps patches (with fresh per-material
  uniforms) and night registration. Use it instead of `mat.clone()`.
* **`setOverride(name, value | null)`** pins `wetness`, `rain`, `snow`, `night`, `windowLit` or
  `windSpeed` for photo mode or tests.
* **`setNight(f | null)`** is called by the sky; `null` returns to automatic.
* **`night`** and **`count`** are diagnostic getters.
* **`patchNames(mat)`** lists a material's patches.

### Material budget

`get()` over all 118 keys plus every helper creates about 136 materials and 7–10 patched
programs. Variants are value-keyed, so a city adds few more.

### When to clone

| Material | Rule |
|---|---|
| `get(key)` surfaces, `facade()`, `carPaint()`, `glass()`, `neon()`, `lightLens()`, `solid` / `glow` / `basic` | **Do not mutate.** Share them. Ask for a variant (options, colour, seed bucket, lens kind) instead. |
| Per-object animated state (a fading sign, a damaged car panel, a flashing billboard) | **Clone** with `G.materials.clone(mat)`, then mutate. Dispose it yourself. |
| Textures from `G.textures.get()` | Shared. For your own repeat or offset, use `get(key, {repeat})` or `.clone()`; clones stay valid when the images arrive. |

## Integration notes for other modules

* **Atlases you build yourself** (a canvas or data texture drawn once): give the texture a `name`
  and call `G.textures.manage(texture, {regen})`. Keep no reference to the canvas. If you need a
  few pixels later (colour sampling), keep a small copy made in `onRelease`.
* **Reading pixels of a key** (terrain layer arrays, the vegetation atlas): `whenReady(key)` or
  poll `pixels(key)` inside a job; copy what you need, the source is released again.

* **Buildings**: use `G.materials.facade(key, {seed: buildingId})`.
  * Give each building an integer UV offset (u += n × 1, which is seamless) so tiles hash to
    different window phases.
  * UV u = metres ÷ `meta.tileW`; v = metres ÷ `meta.tileH`.
  * Use `meta.groundFloor` for the street storey.
  * Roofs use `roof_*`.
* **Terrain and roads**: UVs in world metres ÷ `meta.tile`. Road markings come from
  `frames('road_markings')`.
* **Vehicles**: `carPaint(color)`, `glass(tint)`, `chrome()`, `rubber()`, `tyre_sidewall`, and
  `lightLens('head' | 'tail' | 'brake' | 'indicator' | 'reverse' | …)`.
* **Trees**:
  * Leaf cards are `leaves_*`, bottom-centred with `meta.aspect` and `alphaTest`.
  * Trunks are `bark_*`.
  * Keep local y = height above the tree base so the sway weighting is right. Use `windDepth` for
    swaying shadows.
* **Particles and fx**: `particle_atlas` and `sprite_atlas` use a 4×4 grid (`atlasUV`); the
  particle atlas is greyscale, so tint it per particle.

## Smoke scenario `16_tex_lazy.mjs`

Switches lazy mode on inside the eager test page: building sets around the neon district are put
back with `invalidate()`, then a teleport there must return with no set missing inside the
arrival radius; with the synchronous budget set to 0 the rush must raise the job budget and
bring `visiblePending()` to 0 within a bounded number of frames, `settled()` must resolve with
0, and rush and boost must end by themselves. Sets that were generated and lost their pixels
again before any upload (`complete()` + `trim(true)`) must count as missing and come back the
same way. Also checks that boost sources are independent.
The fade wait itself is not reachable in test mode (fades are instant there):
`node tools/shot.d/lazy_tp.mjs [--q medium] [--throttle 4] [--only neon,beach] [--early]` checks
the real game (plain and faded teleports, fast travel through the map panel, death → hospital
respawn; prints ok / FAIL lines and writes screenshots to `shots/lazy`).

## Smoke scenario (`15_tex.mjs`)

1. **Textures**: every key completes with sizes 64–2048, correct colour spaces, mipmaps and meta,
   and its maps (albedo, normal or ORM) have real variance.
   * Facade meta is complete.
   * Every slice stays under 30 ms, re-measured once.
   * Atlas frames lie inside [0, 1] and do not overlap.
   * Aliases resolve.
   * The GPU estimate stays under 512 MB.
2. **Materials**: every key's material and every helper is built.
   * Family patches are present.
   * Caching, the `car_paint` routing, seed buckets and `clone()` behave.
   * All materials render together, plain and instanced, with night, rain, wetness and snow
     forced on, and no shader errors.
   * Windows follow the night factor.
3. **Uniforms** follow `G.time`, `G.weather` and night.
4. **Signs and plates**: every `makeSign` style, `makePlate`, and `shopName` variety.
5. **Lifecycle**: the baked averages match the generators; `trim(true)` drops every CPU copy and
   leaves 4 × 4 stand-ins in the average colour; `pixels` / `complete` regenerate on request;
   signs redraw when `image` is read; every managed texture has a name.
