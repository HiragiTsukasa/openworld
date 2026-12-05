# Textures and materials — `G.textures`, `G.materials` (tex module)

Every texture of ARCHITECTURE §7 is generated procedurally on the device as a seamless PBR set.
`G.materials` turns those sets into a small number of shared materials with weather, wind and
night shader patches.

* **Files**
  * `src/render/textures.js`: the `G.textures` system (cache, time slicing, upload).
  * `src/render/materials.js`: the `G.materials` system.
  * Generators: `tex_core.js` (noise, Sobel normals, ORM packing, alpha dilation, text helpers),
    `tex_ground.js`, `tex_build.js`, `tex_sign.js`, `tex_nature.js` and `tex_fx.js`.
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

* **`ready(key)`** reports whether a key's final images exist.
* **`whenReady(key)`** returns a Promise and starts generation.
* **`complete(key | keys?)`** finishes generation synchronously, for tests or pixel reads. It
  can take 10–100 ms per key.
* **`stats()`** returns `{keys, ready, pending, gpuMB, slowest, worstStep}`.
* **`generationMs[key]`** and **`stepMaxMs[key]`** record total CPU time and the longest slice
  per key.
* **`profile(key)`** re-runs a generator and lists slices over 4 ms.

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
* **Size** scales with `G.quality.get('textureSize')`: 0.5 on low, 1 on medium, high and ultra.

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
