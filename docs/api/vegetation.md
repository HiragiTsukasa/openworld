# Vegetation (`G.vegetation`)

Trees, shrubs, ground cover, crops, beach / water plants, rocks and a camera-centred grass field —
all procedural and deterministic per chunk. System `vegetation`, order 54, chunk provider
`vegetation` (LOD + physics hooks).

Files: `src/world/vegetation.js` (system, chunk data, rebuilds, physics, interactions, API),
`veg_species.js` (catalogue), `veg_place.js` (deterministic distribution), `veg_models.js`
(procedural models: trunk tubes + leaf cards, rocks, grass tuft), `veg_tex.js` (2048² foliage /
bark-strip atlas built from the `leaves_*` / `bark_*` textures + own painted cards),
`veg_render.js` (materials, instanced pools, impostor bake, far cards, canopy dome),
`veg_grass.js` (grass field, burnt-ground grid). Smoke: `tools/smoke.d/54_veg.mjs` (+ burnt
ground in `78_fire.mjs`). Shots: `tools/shot.d/fire_foliage.mjs` (close-range crowns).

## API

| call | result |
| --- | --- |
| `treesNear(pos, r, out?)` | `out` (array, entries pooled — copy what you keep): `{x, y, z, species, jp, radius (trunk m, 0 = passable), height, scale, burnt, broken, key}` for every tree / stump within `r` (chunks at LOD ≤ 1) |
| `densityAt(x, z)` | 0..1 natural tree cover (works anywhere, also for unloaded areas; lots / roads not subtracted) |
| `fuelAt(x, z)` | 0..1 flammable material at a point (trees within 7 m, plants, grass, dry grass; burnt ground ≈ 0) |
| `burnAt(pos, r = 4, opts?)` | count. Trees inside `r` become blackened snags (stay as charred dead trees, colliders kept), plants and grass are removed, the ground is recorded as burnt, scorch decal unless `opts.decal === false` (callers that draw their own charred ground — `G.fire`); emits `vegetation:burn {pos, radius, count}`. Persists for the session. |
| `burntAt(x, z)` | true when the ground there has burnt this session. `burnGrid` (`{mark(x, z, r), at(x, z), count, clear()}`): one 128 × 128 bitmap of 2 m cells per 256 m chunk, allocated on the first burn in it (2 KB each, ≤ 1536 chunks) — a wildfire of any size stays bare; the grass field and `fuelAt` read it (O(1)) |
| `breakAt(pos, r = 3, info?)` | count of breakable trees felled (fall as dynamic bodies, `prop:break`) |
| `setDensity(d)` | 0..1 render / collider density multiplier (by per-record rank; 0 hides all vegetation) |
| `find(kind)` | `{x, z, yaw?}` deterministic spot for screenshots / tests: `forest`, `cedar`, `sakura`, `maple`, `bamboo`, `cactus` / `desert`, `wetland`, `palm` / `beach`, `farm` / `orchard`, `park` (largest park lot), `street` (arterial with a raised median) — also `G.debug.findVegetation(kind)` |
| `stats()` | `{ready, chunks, trees, plants, near, mid, far, plantsDrawn, canopy, grass, colliders, falling, coconuts, session, drawCalls, tris, ms, farMs, dist}` — also `G.debug.vegStats()` |
| `colliderList()` | `[{key, x, y, z, r, hh, rock}]` (tests) |
| `provider` | the chunk provider object |

Vehicles: a predictive sweep (fixed tick, before the physics step) fells breakable trees in the
swept box of a fast vehicle whose momentum (mass × speed / 1000) exceeds species `brk` × scale,
so it ploughs through (the trunk becomes a dynamic body pushed ahead).
Events listened: `vehicle:collision` (fallback for slower hits: vehicle mass × Δv / 1000 > species
`brk` × scale; weaker hits shake leaves, palms drop coconuts), `explosion` (fells breakable trees
within 0.6 × radius, shakes the rest), `fire:start` (`burnAt(pos, fire.radius || 3)` — only for fires that are not ground fires: those
char what they burn cell by cell through `G.fire`),
`quality:change`, `world:heights` (re-seat trees on the new ground).
Events emitted: `prop:break {prop, kind:'wood', pos, info}` (through `G.destruction.break` when
present), `vegetation:burn`.

Static tree colliders carry an entity `{type:'tree', veg:true, material:'wood', kind, name,
flammable, pos, takeDamage(amount, info), ignite()}` (`G.physics.entityOf(collider)`): damage
above ~6 × `brk` fells breakable trees, `info.type === 'fire'` burns.

## Species

Trees (`kind:'tree'`): `broad` 広葉樹 (2 shapes), `birch` シラカバ, `sakura` 桜 (2), `maple` モミジ
(2, red), `cedar` スギ (2), `pine` マツ (2: tall / garden-pruned), `palm` ヤシ (2, coconuts),
`bamboo` 竹 (clump), `cactus` サボテン (2), `dead` 枯れ木 (2, also burnt trees), `willow` ヤナギ,
`fruit` 柿の木 (2: with / without fruit), `street` イチョウ (street tree), `stump` 切り株 (felled).
Plants: `bush`, `azalea` ツツジ, `hedge` 生け垣, `fern`, `flowers`, `reeds`, `tallgrass`, `dryshrub`,
`rice` 稲, `veg` キャベツ, `corn`, `lotus` ハス (floating), `seaweed` (under water), `barrel`
タルサボテン, `shells`, `drift` 流木. Rocks: `rock`, `boulder` (ball collider). Each species has
`fuel`, `brk` (momentum × scale that fells it; 0 = sturdy: only young trees under 0.65 scale
break, at 40 × scale), `col` (trunk radius / height), `fade` (plants), `fruit` (item).

## Distribution (veg_place)

Generation runs in this module's own low-priority `G.jobs` jobs (key `veg:<chunk key>`;
the provider hook only does bookkeeping, so chunk streaming never waits for vegetation).
Per chunk from a coarse 16 m grid of terrain splat weights (approximate heights, no tile fills),
district, slope, altitude and coast distance: forests with noise-driven clumps and clearings,
altitude bands (lowland broadleaf / bamboo groves / sakura patches → cedar & maple slopes → pine /
birch below the tree line), coastal pine belts, desert cactus scatter, wetland willows, alpine
snags. Excluded: roads / sidewalks (corridor + 2.8 m), lots (except compositions), water,
landmark sites, airports, steep rock / snow / concrete. Compositions: park lots (sakura avenue
along the paths, quadrant groves, hedge borders with path gaps, azaleas around the fountain),
house gardens (small pines / fruit trees / shrubs), shrine / temple cedar + sakura rings,
street trees (イチョウ, palms in beach districts) on raised arterial medians and in the strip
just outside each sidewalk, clipped azalea rows on narrow medians, rural tree lines, orchards,
beach-resort palms. Plants on a 3.2 m grid by context (forest floor, meadow, dunes, beach,
desert, wetland, under water, ponds), crops in rows aligned to the field direction (rice paddies,
vegetable rows, corn). Records `[x, y, z, yaw, scale, code, tint, rank]` sorted into 8 × 8 cells
of 32 m; LOD 0 chunks re-seat trees on `groundAt`.

## Rendering

* Global `InstancedMesh` pools (species × variant × LOD), refilled when the camera has moved
  ~6 m (near / mid / plants / rocks), 40 m (impostor cards, time-sliced ≤ 1.2 ms per frame) or
  120 m (canopy). One atlas material per LOD (trunk + crown in one draw).
* Distances (high, × 0.55 / 0.75 / 1.25 for low / medium / ultra): near 3D 0–60 m, mid 48–200 m,
  impostor cards 170 m – min(980, lod1Radius − 110) m (thinned by rank with distance, kept cards
  grow), canopy domes (32 m cells from the tree records at LOD 1, 64 m cells from `densityAt` at
  LOD 2) fade in from ~700 m. Plants fade at their species distance, rocks near / mid at 26 m,
  grass field radius 18 + 13 × `grassDensity` (none on low; off when the camera is high).
* Every transition is a complementary dithered crossfade by 3D distance to the real camera
  (`uVgCam`, also in the shadow pass) — no pops. Wind: `G.materials.applyWind` (+
  `windDepth` as `customDepthMaterial`); bark strips wrap around trunks (atlas strip mode).
* Leaf cards up close: every leaf card in the atlas is finished at build time — the cluster
  fades out before the cell border along a noise-warped distance (leaf-sized lobes; the stem on
  the anchor edge is kept), so no card shows the straight edge of its quad, and alpha is smoothed
  (3 × 3 binomial) so the alpha-tested contour stays round under magnification. Half-size
  texture sources (`textureSize` 0.5 on low) are resampled bilinearly in both axes. On the MSAA
  tiers (high / ultra) the atlas materials use alpha-to-coverage with a ~1.4 px ramp centred on
  the alpha-test contour (`syncCoverage()` in `veg_render.js`, re-run on `quality:change`): leaf
  edges are resolved by the scene's samples instead of 1 px steps, same silhouette on every tier;
  low / medium keep the plain alpha test (FXAA). Crown cards seen edge-on fade out (near / falling
  tree materials, `graze`), which removes the dotted lines of grazing cards. The atlas stays
  2048² on every tier (no extra heap).
* Shadows: near trees, hedges / driftwood, near rocks (mid trees only on ultra).
* Budget (high, dense forest): ~30–35 draw calls incl. shadow passes, ~150–260k triangles.

## Physics & interaction

Trunk / boulder colliders exist around the player (radius ≈ 0.45 × physicsRadius, ≤ 96 added per
0.2 s), removed outside or when a chunk leaves physics / LOD ≤ 1. Felled trees: passable stump
+ dynamic trunk body (bound mesh, ≤ 12, removed after 90 s). Bushes / tall grass / reeds / hedges
/ corn are passable and rustle (leaf particles + `footstep_grass`). Interactions (entities near
the player): ヤシの木を揺らす (coconuts: small dynamic bodies, 「ココナッツを拾う」 →
`G.inventory.give('coconut')`, carryable), 柿を収穫 (`kaki` ×3, fruit regrows after 10 min),
crops 「…を収穫」 (`rice` ×2, `cabbage`, `corn`; the plant is removed). Broken / burnt / picked
/ harvested state persists for the session by position key.
