# World — `G.world`, `G.terrain`, `G.chunks` (+ placeholder `G.roads` / `G.roadmesh`)

Stage 1 of the `world` module: the real **無限島** (island layout, height pipeline, biomes,
districts, water bodies, map image, terrain rendering, streaming). Roads (`roads.js`,
`roadnet.js`, `roadmesh.js`) are still the foundation placeholder grid around the origin;
stage 2 replaces them with the real network and regenerates lots / POIs on it, stage 3 the road
meshes. `G.world.placeholder === false`.

| file | role |
|---|---|
| `src/world/island.js` | hand-authored layout data: coastlines, islets, relief anchors / ridges / cones, flat zones, cliffs, beaches, desert / dunes / canyon, forests, farms, wetlands, lake + dam, rivers, ponds, `DISTRICT_DEFS`, `SITES`, polygon helpers |
| `src/world/heightfield.js` | height pipeline (macro grids, 8 m height grid, carving, base / final height, 4 m lattice tiles, flattener hook) |
| `src/world/wnoise.js` | fast seeded simplex / fbm / ridged / eroded noise |
| `src/world/surface.js` | ground cover: `splatAt` (12 layer weights + tint + wetness) → terrain shader, `surfaceAt`, `biomeAt`, map colours |
| `src/world/mapimage.js` | 2048² map image (hill-shaded base + overlay layers) |
| `src/world/worldmap.js` | `G.world` system (order 40) |
| `src/world/terrain.js`, `terrainmat.js` | `G.terrain` system (order 46): provider `terrain`, far mesh, macro texture, splat material |
| `src/world/chunks.js` | `G.chunks` system (order 44) |
| `src/world/landform.js` | compatibility layer for the placeholder road generator |

Smoke: `tools/smoke.d/10_world.mjs` (API, placeholder roads, lots, colliders, streaming tour),
`tools/smoke.d/11_island.mjs` (layout, biomes, districts, water, 100-point collider check,
teleport + 150 m/s flight stress).

## The island (deterministic from `CONFIG.WORLD_SEED`; +X east, +Z south)

World 16384 m (±8192). Main island ≈ 11.5 × 9.6 km, **97 km²** of land (`G.world.stats.land`).

* **ムゲンシティ** on the south / east coastal plain (≈ 29 km² of city districts, origin =
  downtown): セントラル (0, 0), ネオン街 (720, 260), 旧市街 (−760, −560), ムゲンヒルズ (−150, −1450,
  hillside ~60 m), 西 / 北 / 南 / 東住宅街, ムゲン大学 (−1450, −850), スタジアム地区 (1500, 450),
  工業地帯 (2000, −650), ムゲン港 (2750, −350) on ムゲン湾, ビーチリゾート along ムゲン浜
  (z ≈ 2450..2880), ムゲン空港 plateau (4000, 1420, y = 6, level runway site 1.8 km E–W).
* Towns: 北の港町 (−1480, −5780), 山の温泉町 (1500, −2640, y ≈ 206), 砂漠の町 (−4000, 900),
  農村 (3400, −2400); 鉄島基地 on the military island (6700, −2700).
* Nature: 無限山脈 west → east through **無限岳** (−700, −2970, 722 m, snow line ≈ 545 m, flat
  summit r ≈ 120 m for the observatory / radio tower), spurs, forests (north, north-west
  highland), ムゲン湖 (level 168 m, dam ムゲンダム at (−2090, −1735)), 無限川 from the dam to the
  south coast (−2640, 2950), 北川, 東川, ponds, 西の砂漠 with dunes and 赤岩峡谷 (terraced canyon),
  東の平野 farmland, 東湿原 wetland, cliffs (north-west, north cape, east cape, south-west),
  beaches. Offshore: 焔島 volcano (1500, 6000, ~470 m, crater), 白灯島 lighthouse island
  (5550, −820), 弁天島, rocks.
* `G.world.sites` (named anchors for landmarks / roads / missions): `peak, observatory,
  radio_tower, dam {x, z, yaw}, lighthouse, crater, military_base, runway {x, z, yaw, length,
  width}, port, bridge {ax, az, bx, bz} (suspension bridge site), fishing_harbor, onsen,
  desert_town, village, beach, canyon_view, shrine_benten`.

## Heights

```
macro design (coast SDF, Shepard base anchors, ridge envelopes, cones, flat zones, region channels)
  + noise (ridged / eroded mountains, domain-warped hills, mesas, dunes, cliffs, shelves)
  + carving (rivers, lake basin with sloped banks + dam channel, ponds, canyon terraces)
  → Float32 grid 2049² at 8 m (built at load through G.jobs, ~1–2.5 s, loading screen shows %)
baseHeightAt(x, z) = bicubic grid + analytic fine detail (10–23 m octaves, region-scaled)
heightAt(x, z)     = baseHeight through the flattener, cached on a 4 m lattice per chunk (65²
                     tiles, LRU ≤ 520) and interpolated on the lattice triangles
```

* `heightAt` is **exactly** the LOD 0 terrain mesh and the Rapier heightfield collider (4 m
  lattice, each cell split along the (x1, z0)–(x0, z1) diagonal). Fast, allocation-free.
* **Flattener hook (stage 2):** `G.world.setFlattener(fn)` with `fn(x, z, naturalHeight) →
  height` (pure, deterministic, fast; called once per 4 m lattice vertex). It replaces the
  stage-1 `placeholderFlatten` (plateau around the origin + lot pads + placeholder road
  corridors), clears the tile cache, bumps `heightVersion` and emits **`world:heights
  {version}`**: terrain rebuilds its far mesh and every loaded chunk; other height-dependent
  providers should do the same. `getFlattener()` returns the current one (compose with it).
* `sampleHeight(x, z)` = final height without the tile cache; `heightTile(cx, cz)` /
  `heightTileJob(cx, cz)` give the 65² lattice of a chunk (`tile[iz * 65 + ix]`).
* All queries clamp their coordinates into the world (NaN → 0) and never return NaN.

## `G.world` queries (ARCHITECTURE §8.2) and extras

```js
heightAt(x, z), baseHeightAt(x, z), normalAt(x, z, out?), groundAt(x, z)
isWater(x, z), waterLevelAt(x, z)          // sea 0, lake / river / pond level, else -Infinity
waterAt(x, z, out?) → {level, dist, kind (1 river | 2 lake | 3 pond | 0), width}
biomeAt(x, z)      // ocean beach urban suburb industrial farmland forest mountain snow desert wetland park airport
surfaceAt(x, z)    // road sidewalk grass dirt sand rock snow mud water concrete
groundCover(x, z, h?, out?) → Float32Array(16): 12 layer weights (groundLayers order), tint rgb, wetness
coastDistance(x, z) // metres inland (negative at sea)
districtAt(x, z) → district | null,  district(id),  districts
randomLandPoint(rng?, {biome, district, nearRoad}) → {x, y, z} | null
spawnPoint {x, y, z, yaw}, inBounds(x, z), sites, stats {ms, land, maxH, peak}, islandBox
waterBodies, mapImage, worldToMap(x, z, out?) → {u, v}, mapToWorld(u, v, out?) → {x, z}
redrawMap(), addMapLayer(name, draw(ctx, m), order), removeMapLayer(name)
setFlattener(fn), getFlattener(), placeholderFlatten, heightVersion
lots, lotAt(x, z), lotsInChunk(cx, cz), lotToWorld(lot, lx, lz, out?), pois, poisNear, nearestPoi, poisOfType
```

### Districts

`G.world.districts[i]` = `{index, id, name (JP), type, style, kind ('city' | 'town' |
'nature' | 'island'), city ('ムゲンシティ' | null), wealth 0..1, density 0..1, baseY (typical
ground m), flatness 0..1, biome, color, center {x, z}, radius, bounds {x0, z0, x1, z1}, area
(m²), shape}`. `style` ∈ `downtown neon residential hills oldtown industrial port beach campus
airport fishing onsen desert village rural` (what `bld_shared.districtStyle` maps to building
typologies); `type` is finer (`downtown entertainment residential hills oldtown industrial port
resort campus airport fishing onsen desert village military mountain forest lake canyon
farmland wetland coast rural volcano island`). City districts are weighted Voronoi cells of
their seeds inside the city boundary, towns are discs, nature regions Voronoi cells over the rest
of the land; a 16 m raster makes `districtAt` O(1). `null` at sea.

### Water bodies

`G.world.waterBodies` (for the water renderer; beds are carved below `level`):

* `{type: 'lake', id, name, level, x, z, radius, points: [{x, z}] (shore polygon), bounds,
  dam {x, z, yaw, width, crest}}`
* `{type: 'river', id, name, level (source), levelEnd (mouth), x, z, points: [{x, y, z, w, s}]
  (centreline with water surface height y, width w, arc length s), width (mean), length}`
* `{type: 'pond', id, level, x, z, radius}`

`waterLevelAt` / `isWater` already include them (rivers slope with their points' `y`).

### Map image

`G.world.mapImage` — 2048² canvas (8 m / px), built while loading: depth-shaded sea, hill-shaded
land coloured with the terrain's splat rules, district tints, rivers / lake, labels. Overlays are
named layers painted in `order` on every `redrawMap()`: `lots` 20, `roads` 30 (placeholder roads
— stage 2 / 3 replace this layer under the same name), `labels` 90.
`addMapLayer(name, draw(ctx, m), order)` with `m = {size, scale, px(x), py(z)}` (world → pixel);
call `redrawMap()` after late changes.

### Lots / POIs (unchanged contract; stage 2 regenerates them)

Lots `{id, cx, cz, y, w, d, yaw, frontYaw, district (id), zone, kind, poi, seed, spots}`; `w`
frontage, `d` depth, local +z points at the street (front edge at z = +d/2); `heightAt` inside a
lot ≈ `lot.y` (flat pads). Stage 1 has the placeholder street grid lots downtown plus small
clusters in every other district style (towns, port, beach, hills, campus, residential,
industrial) so every building typology appears. POIs `{id, type, name, x, y, z, yaw, lot | null,
district, data}`; every type of §8.2 exists, ≥ 8 safehouses.

## `G.terrain` (provider `terrain`, order 46)

* **LOD 0** 4 m lattice (= `heightAt`), **LOD 1** 16 m lattice, **far mesh**: one permanent mesh
  of the whole world on a 64 m lattice (≈ 90k tris, deep sea skipped) that is always drawn
  where a chunk has no near mesh (coverage mask) — the island silhouette and mountains are
  visible from anywhere, and the ground never has holes whatever the streaming state.
* **Geomorphing**: near vertices carry the next coarser level's height; the vertex shader blends
  to it near the outer edge of their ring (measured from `G.chunks.ring`), so LOD borders are
  seamless; short skirts only cover transitional states. Near meshes live in BatchedMesh pools
  (one draw call per page, ≈ 2–4 draw calls for all terrain).
* **Material** (`terrainmat.js`): 12 ground layers from `G.textures` (`grass grass_dry
  forest_floor farmland dirt mud sand gravel rock cliff snow concrete`) in texture arrays, UVs =
  world metres / `meta.tile`; per-vertex weights, macro tint and wetness from `surface.js`;
  anti-tiling second sample, side projection for rock / cliff, strata, distance blend to a
  coarse blurred sample, wet sand / banks, tinted sea bed. A whole-world **macro texture** (8 m:
  normal + cavity) gives LOD 1 / far ground gully-scale shading. Works with fog, shadows
  (receive) and `G.materials.applyWetness`. Quality tiers: low = one sample per layer, no normal
  maps, 1024² macro; medium + normal maps; high / ultra + anti-tiling.
* Colliders: one Rapier heightfield (group `TERRAIN`, friction 0.9) per physics chunk, built
  from the same lattice tile → identical to `heightAt` (smoke checks ≤ 3 cm at 100 points).
* `lodHeight(x, z, lod)` → height of a LOD's surface (0 = `heightAt`, 1 = 16 m lattice, ≥ 2 = far
  mesh) for placing far-LOD geometry; `stats()` → `{pages, lod0, lod1, farTris, builds,
  farBuilds, farMs, macroMs, layers}`; `material`, `materialFar`, `root`.

## `G.chunks`

```js
G.chunks.registerProvider({ name, order, *setLOD(chunk, lod, prevLod) {}, setPhysics(chunk, active) {} });
G.chunks.get(cx, cz), at(x, z), index(v), forEachLoaded(fn), loadedCount, pendingCount, physicsCount
G.chunks.ensureLoadedAround(x, z)   // sync (jobs.flush) — teleports, spawn, tests
G.chunks.preload(x, z) → pending, readyAround(x, z, radius), isReady(x, z)
G.chunks.follow(source | null)      // stream around source.pos (+ look ahead along source.velocity) instead of the player
G.chunks.stats() → {alive, loaded, pending, inflight, physics, lod:[n0,n1,n2], capacity, ahead, jobs, loads, unloads, promotedUnloads}
G.chunks.radii {lod0, lod1, lod2, physics}, focus {x, z}, ring {x, z, ax, az, version}, ahead {x, z, px, pz}
G.chunks.unregisterProvider(name), refresh(), providers
```

* Rings from the quality preset (`lod0Radius`, `lod1Radius`, `lod2Radius`, `physicsRadius`);
  physics only at LOD 0. A chunk keeps its finer LOD / physics until it is 24 m beyond the ring
  (hysteresis).
* **Scheduling**: ≤ 3 chunk jobs queued at a time; the next chunk is picked by a live score
  (target LOD, physics, distance, in front of the camera), so generation follows the player.
* **Fast travel**: rings are measured from the travel capsule `focus → focus + velocity ×
  2.2 s` (≤ 700 m; physics ring ≤ 260 m) using the player's vehicle / own velocity (or the
  `follow` source), so chunks ahead are ready before a car / jet arrives.
* **Bounded memory**: when more chunks are alive than the rings need (`capacity`), unloads run
  before loads (farthest first).
* Providers run in `order` (reverse on unload); `setLOD` may be a generator (yield every
  ~0.5 ms); `prevLod` is −1 on first load and for late providers. `setPhysics(chunk, false)`
  always precedes a LOD change away from 0 / an unload. Events `chunk:lod {chunk, lod,
  prevLod}` / `chunk:physics {chunk, active}` fire after the providers ran.
* `chunk = {cx, cz, x0, z0, x1, z1, centerX, centerZ, seed, lod, physics, group (identity
  transform, matrixAutoUpdate false: place meshes in world space), data:{}, key, wantLod}`.
* Providers must dispose what they create and keep draw calls low (merge / instance).

## Placeholder roads (`G.roads`, `G.roadmesh`) — replaced in stages 2 / 3

The foundation street grid around the origin (9 × 9 streets, 110 m spacing, arterials 無限大通り
/ 中央通り, ring road 環状線, a rural road to ムゲン湾 and a farm track) keeps working on the new
terrain: the placeholder flattener levels a plateau (`G.world.plateauRadius`) and the corridors.
Its API is the full §8.3 contract (see the source JSDoc of `roads.js`): `corridorAt(x, z, out?)
→ {kind 0 off / 1 roadway / 2 sidewalk, segment, node, lateral, y}` is the single source for
`isOnRoad`, `surfaceAt`, `groundAt` (sidewalk = road + `curbHeight` 0.15 m) and the meshes.

## Notes for other modules

* Never assume chunk content exists outside the rings; query `G.world` (global, always ready).
* Height-dependent placement: `heightAt` near the player; `G.terrain.lodHeight(x, z, lod)` for
  geometry shown only at a coarse LOD.
* Fog / view distance belong to `G.sky`; the far terrain mesh covers the whole 16 km world.
