# World — `G.world`, `G.terrain`, `G.chunks`, `G.roads`

The `world` module: the real **無限島** (island layout, height pipeline, biomes, districts,
water bodies, map image, terrain rendering, streaming — stage 1), the road network with lanes,
sidewalks, signals, pathfinding, terrain flattening, lots and POIs (stage 2). Stage 3 finishes the
road meshes. `G.world.placeholder === false`.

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
| `src/world/roadplan.js`, `roadgraph.js` | planar road plan: named routes per class, interchanges, district street patterns, clean-up (acute / overlapping / crossing edges, stubs, islands) |
| `src/world/roadnet.js` | plan → nodes / segments / heights / bridges / junction geometry / lanes / controls; `corridorAt`, `roadFlatten` |
| `src/world/roads.js` | `G.roads` system (order 42): queries, A*, sidewalk graph, signals, parking |
| `src/world/lots.js`, `pois.js` | lots along every street, lot pads; the POI catalogue (JP names), new-game home |
| `src/world/roadmesh.js` | road / sidewalk / bridge meshes per chunk |

Smoke: `tools/smoke.d/10_world.mjs` (API, roads, lots, colliders, streaming tour),
`tools/smoke.d/11_island.mjs` (layout, biomes, districts, water, 100-point collider check,
teleport + 150 m/s flight stress), `tools/smoke.d/12_world_roads.mjs` (8 m polylines, grades,
no wet roads, heightAt = road profile, bridges, junction controls, no at-grade expressway
junctions, A* between all towns with chained lanes, signal cycle, lots facing streets).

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
* **Flattener:** `G.world.finalFlatten(x, z, h)` is installed at load: exactly the road
  profile across roadway, sidewalks and a small margin (bridge decks leave the ground alone);
  exactly `lot.y` inside a lot and its `PAD_APRON` (4.5 m) margin; outside, lot pads blend back
  over 3–10 m and road corridors over 6–20 m (roads win). `G.world.setFlattener(fn)` with
  `fn(x, z, naturalHeight) → height` (pure, deterministic, fast) replaces it, clears the tile
  cache, bumps `heightVersion` and emits **`world:heights {version}`**: terrain rebuilds its far
  mesh and every loaded chunk; other height-dependent providers should do the same.
  `getFlattener()` returns the current one (compose with it).
* `sampleHeight(x, z)` = final height without the tile cache; `heightTile(cx, cz)` /
  `heightTileJob(cx, cz)` give the 65² lattice of a chunk (`tile[iz * 65 + ix]`).
* All queries clamp their coordinates into the world (NaN → 0) and never return NaN.

## `G.world` queries (ARCHITECTURE §8.2) and extras

```js
heightAt(x, z), baseHeightAt(x, z), normalAt(x, z, out?), groundAt(x, z, refY?)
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
setFlattener(fn), getFlattener(), finalFlatten, heightVersion
lots, lotAt(x, z), lotsInChunk(cx, cz), lotToWorld(lot, lx, lz, out?), pois, poisNear, nearestPoi, poisOfType
```

`groundAt(x, z, refY?)` = walkable surface (terrain, road surface, sidewalks + `curbHeight`
0.15 m; no buildings / props). Without `refY` the ground level (under a bridge: the terrain);
with `refY` the highest deck / sidewalk at most 1.5 m above `refY` wins (standing on a bridge).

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
named layers painted in `order` on every `redrawMap()`: `lots` 20, `roads` 30 (drawn by class:
expressways teal with lighter ramps, arterials amber, rural cream, streets white, alleys grey,
dirt brown, runways grey; bridge decks pale), `labels` 90.
`addMapLayer(name, draw(ctx, m), order)` with `m = {size, scale, px(x), py(z)}` (world → pixel);
call `redrawMap()` after late changes.

### Lots / POIs

Lots `{id, cx, cz, y, w, d, yaw, frontYaw, district (id), zone, kind, poi, seed, spots, street,
side, site}`; `w` frontage, `d` depth, local +z points at the street (front edge at z = +d/2,
`LOT_SETBACK` 0.75 m behind the sidewalk); `street` = index into `G.roads.segments` of the road
it faces, `side` ±1 (which side of that segment), `site` a reserved landmark site id (stadium,
station, prison, ferris, hospital, terminal, base) or null. Every district gets lots along its
streets (and rural roads), never overlapping a road corridor or each other; `heightAt` inside a
lot = `lot.y` (flat pads). Parking lots carry bays in `spots`.

POIs `{id, type, name (JP), x, y, z, yaw, lot | null, district, data}`; every type of §8.2
exists, 14 safehouses. A POI on a lot stands 1.5 m inside its front edge, facing the street.
The **new-game home** (first safehouse, `spawnPoint` on the sidewalk in front of it, facing the
street) is a home in 南住宅街 nearest `HOME_HINT` (1122, 1036) on a straight two-way street with
no left turn, bridge or parking lot just ahead (a first drive from the door is clean) and no
building plot 10–19 m across the street; other safehouses prefer south-east facing houses near
their district centre.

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

## Roads (`G.roads`, ARCHITECTURE §8.3)

≈ 585 km: ring + cross-island expressways (divided, 3 lanes in the city; 8 diamond
interchanges, ramps meet the crossing road at grade; no tunnels), arterials, city / suburban
streets in district patterns, alleys, rural roads to every town and POI, mountain switchbacks,
dirt tracks, runway / taxiways (`traffic: false`), port and parking roads. Polyline points ≤ 8 m
apart, grades ≤ 12 % (10 m baseline), no road through a lake or the sea.

* **Segments** (`roads.segments[i]`): `type` (expressway arterial street alley rural dirt runway
  taxiway) and finer `cls` (+ ramp narrow mountain expressway3 …), `lanes` per direction,
  `laneWidth`, `width`/`half`, `median`, `divided`, `oneWay`, `ramp`, `gradeSep` (expressway:
  no at-grade junctions), `exclusive`/`traffic` (runways), `points` with heights, `cum`,
  `length`, `strip`, `lanesFwd`/`lanesBack`, `name`.
* **Bridges**: `segment.bridge === true` with `bridgeKind` `beam` (water) | `viaduct` (valley,
  overpass) | `cable` (ムゲンベイブリッジ) | `suspension` (焔島大橋); `roads.bridges` lists
  `{segment, kind, name, length, deck}`. Decks never touch the terrain below; a road crossing
  under a grade-separated road gets ≥ 7.4 m clearance (the upper one becomes an overpass
  bridge). `corridorAt` / `isOnRoad` / `roadInfoAt` / `groundAt` take an optional `y` to pick
  the deck or the road below.
* **Intersections** are nodes with a `radius`, `poly`, `corners`, `arms` (`{segment, dx, dz,
  priority, rule, group}`) and `control` `signal | stop | priority | none`; `approachRule(node,
  segment)` → `signal | priority | stop | yield | none`, `laneRule(lane)`; `signalState(node,
  segment)` → `green | yellow | red | none` on a global clock (`signalTiming`), `laneSignal`,
  `crossingState` for pedestrians.
* **Lanes** (left-hand traffic): each lane has `next` (connected lanes across the node, with
  `turns`), no U-turns except at dead ends; ramps join / leave the expressway lanes. `lanePoint`,
  `connectorPoint`, `nearestLane`, `randomLaneNear(x, z, minR, maxR, rng)` (lanes with
  `traffic !== false`), `findPath(ax, az, bx, bz)` (A*, → `{points, lanes, length}`).
* **Sidewalks**: `sidewalkGraph` edges `sidewalk | crosswalk | crossing`; `nearestSidewalk`,
  `randomSidewalkNear`, `sidewalkPoint`, `walkPath`. `parkingSpots(cx, cz)` → roadside bays
  and parking-lot bays of a chunk.
* Per-frame queries (`corridorAt`, `isOnRoad`, `roadInfoAt`, `nearestLane`, `lanePoint`,
  `signalState`, …) are allocation-free (pass `out` or read the returned shared object at once);
  spawn / planning helpers (`randomLaneNear`, `randomSidewalkNear`, `findPath`, `walkPath`)
  return fresh objects; `parkingSpots` returns the chunk's stored array (do not mutate).

## Notes for other modules

* Never assume chunk content exists outside the rings; query `G.world` (global, always ready).
* Height-dependent placement: `heightAt` near the player; `G.terrain.lodHeight(x, z, lod)` for
  geometry shown only at a coarse LOD.
* Fog / view distance belong to `G.sky`; the far terrain mesh covers the whole 16 km world.
