# World — `G.world`, `G.terrain`, `G.chunks`, `G.roads`

The `world` module: the real **無限島** (island layout, height pipeline, biomes, districts,
water bodies, map image, terrain rendering, streaming — stage 1), the road network with lanes,
sidewalks, signals, pathfinding, terrain flattening, lots and POIs (stage 2), and the road meshes,
road colliders, bridges and the road distance field painted by the terrain (stage 3).
`G.world.placeholder === false`. This page is the definitive reference for the module.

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
| `src/world/roadmesh.js` | `G.roadmesh` system + chunk provider `roadmesh` (order 48): road / sidewalk / junction / marking / furniture meshes per chunk, road colliders, LOD scheduling |
| `src/world/rm_build.js`, `rm_geo.js` | `Builder` (per-part vertex buffers, lattice-clipped draping, ribbons, walls, collision triangles), pooled buffers |
| `src/world/rm_batch.js` | growable BatchedMesh pools (one per material part) |
| `src/world/rm_edge.js` | strip extrusion, guard rails, noise walls, posts |
| `src/world/rm_mark.js` | markings from the `road_markings` atlas (lines, stop lines, arrows, 止まれ, zebras, chevrons, bays, bus stops, runway marks) |
| `src/world/rm_bridge.js` | bridge decks, parapets, railings, piers, abutments, suspension towers / cables / hangers / anchorages, cable-stayed pylons / stays |
| `src/world/rm_sdf.js` | whole-world road distance field for the terrain shader (`buildRoadSdf`: RG8, single channels, sidewalk as a difference field, minimum painted width) |
| `src/world/testspots.js` | position finders for tests / tools / debug (`G.debug.findDriveSpot` …, see *Finding test positions*) |

Smoke: `tools/smoke.d/10_world.mjs` (API, roads, lots, colliders, streaming tour),
`tools/smoke.d/11_island.mjs` (layout, biomes, districts, water, 100-point collider check,
teleport + 150 m/s flight stress), `tools/smoke.d/12_world_roads.mjs` (8 m polylines, grades,
no wet roads, heightAt = road profile, bridges, junction controls, no at-grade expressway
junctions, A* between all towns with chained lanes, signal cycle, lots facing streets),
`tools/smoke.d/13_roadmesh.mjs` (pools and distance field exist; 200 road raycasts against the
`TERRAIN` group ≤ 3 cm from `groundAt` and no terrain above a road; sidewalk tops at
`heightAt + 0.15`; the suspension deck is hit by rays and walkable; 6 km streaming run at
60 m/s with near meshes ready, short build slices and bounded pools),
`tools/smoke.d/14_world_integration.mjs` (`approxHeightAt` accuracy / speed, the position
finders, every water body rendered with the right shape, lanes around the spawn free of static
colliders, the home on a quiet street, a car mounting the bevelled kerb, fog range growing with
the camera altitude, no self-crossing roads, ramps clear of the expressway main line).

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
* **`approxHeightAt(x, z)`** — fast height for wide-area samplers (water shore depth, far
  shading, test-position searches): the cached lattice value (identical to `heightAt`) when the
  tile is loaded, else the 8 m bicubic grid through the flattener (mean error ≈ 0.13 m, ≤ ~2 m
  on cliffs). Never fills or evicts height tiles, so sweeping the whole island stays cheap
  (thousands of calls per ms) and does not thrash the LRU.
* `sampleHeight(x, z)` = final height without the tile cache; `heightTile(cx, cz)` /
  `heightTileJob(cx, cz)` give the 65² lattice of a chunk (`tile[iz * 65 + ix]`).
* All queries clamp their coordinates into the world (NaN → 0) and never return NaN.

## `G.world` queries (ARCHITECTURE §8.2) and extras

```js
heightAt(x, z), approxHeightAt(x, z), baseHeightAt(x, z), normalAt(x, z, out?), groundAt(x, z, refY?)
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

`groundAt(x, z, refY?)` = walkable surface (terrain, road surface, sidewalks and raised
arterial medians + `curbHeight` 0.15 m; no buildings / props). Without `refY` the ground level
(under a bridge: the terrain); with `refY` the highest deck / sidewalk at most 1.5 m above `refY`
wins (standing on a bridge). It equals the road colliders (smoke: ≤ 3 cm). Kerbs are
**bevelled for vehicles**: the last `KERB_RAMP` (0.3 m, `roadnet.js`) of carriageway in front
of a sidewalk or raised median rises linearly to the kerb top, in `groundAt` and in the kerb-face
colliders alike, so wheels roll up onto a sidewalk (a 12–18 m/s car mounting it at 15–20° keeps
its speed, vertical speed ≤ ~1.3 m/s) instead of being launched; pedestrians still walk on the
raised sidewalk.
`surfaceAt` answers `road` on carriageways, `sidewalk` on sidewalks, `concrete` on runways /
taxiways.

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
`G.water` renders every entry: a lake as its shore polygon (triangulated, pushed ~5 m outward
under the banks) at `level`, a river as a ribbon along `points` (width `w` + 2.5 m) whose
vertices carry the sloping surface `y`, a pond as a disc; the inland shader takes the water
level per vertex and clamps its depth tint (meshes in `G.water.bodies`, `mesh.userData.body`).

### Map image

`G.world.mapImage` — 2048² canvas (8 m / px): depth-shaded sea, hill-shaded
land coloured with the terrain's splat rules, district tints, rivers / lake, labels. Overlays are
named layers painted in `order` on every `redrawMap()`: `lots` 20, `roads` 30 (drawn by class:
expressways teal with lighter ramps, arterials amber, rural cream, streets white, alleys grey,
dirt brown, runways grey; bridge decks pale), `labels` 90.
`addMapLayer(name, draw(ctx, m), order)` with `m = {size, scale, px(x), py(z)}` (world → pixel);
call `redrawMap()` after late changes.
Build: test mode paints it while loading. In the real game the job `world:map` paints it after
the first frame (held with the other late jobs, `src/main.js`; 12 ms per frame behind the
title, 4 ms in play, 8 % of a long frame up to 48 ms).
Until then `mapImage.mgReady === false`: per-frame readers must not draw it (`mapExtent().pending`
in `src/ui/mapcore.js`; the radar shows roads and lots on plain glass meanwhile), and
`mapImage.mgFinish()` completes it synchronously (≤ 0.6 s at 1×; the full map calls it through
`finishMapImage()` before it draws).

### Lots / POIs

Lots `{id, cx, cz, y, w, d, yaw, frontYaw, district (id), zone, kind, poi, seed, spots, street,
side, site}`; `w` frontage, `d` depth, local +z points at the street (front edge at z = +d/2,
`LOT_SETBACK` 0.75 m behind the sidewalk); `street` = index into `G.roads.segments` of the road
it faces, `side` ±1 (which side of that segment), `site` a reserved landmark site id (stadium,
station, prison, ferris, hospital, terminal, base) or null. Every district gets lots along its
streets (and rural roads), never overlapping a road corridor or each other; `heightAt` inside a
lot = `lot.y` (flat pads). Parking lots carry bays in `spots`. The lot RNG of a street side is
seeded from the street's end positions (not its index), so editing one part of the road plan
leaves lots elsewhere unchanged.

* **Lot banks** (`bld_plan.lotBanks`, `BANK_RISE` 0.35 m): a pad is level, but the terrain is a
  4 m lattice, so where the ground just outside an edge differs (a sloped street, a neighbouring
  pad on another level) the cell straddling the edge carries the step up to ≈ 4.6 m into the lot
  as a bank. Plans sample the final height 2.2 m outside the corners / edge midpoints (8
  `sampleHeight` calls per lot) and inset the buildable rectangle off a rising bank (front ≤ 3 m,
  other sides ≤ 5 m, ≥ 60 % of each axis kept: `plan.bank {x0, x1, z0, z1, drop}`); next to a
  falling edge (> 1 m) buildings get a concrete foundation `b.plinth` (lot-relative y, down to
  the lower ground). LOD0 adds concrete retaining walls (擁壁) just inside the back / side edges
  in ≈ 4 m stepped sections: up to the higher ground beyond, or down to the lower ground with a
  0.45 m parapet (visual only; the terrain collider carries the bank). Beyond the 4.5 m level
  apron the natural ground blends back as an earth bank (3–10 m, `LotPads`).
* **Runway approach** (`lots.js RUNWAY_CLEAR {half: 60, length: 1500, slope: 1/20, minH: 9}`):
  past each threshold of `sites.runway`, within ±60 m of the centre line, nothing may rise above
  the 1:20 surface from the threshold. `runwayClearZones(net)` gives the zones,
  `approachCap(zones, cx, cz, w, d, yaw, y)` the height a rectangle may use; lots with less than
  9 m are not made, the others carry `lot.maxH` and `bld_plan` drops any building whose top
  (+ 4 m for roof clutter) would pierce it. Smoke 11 checks the plans and raycasts the glide
  paths both ways.
* **Façades**: `plan.party` (bits 2 back, 4 right, 8 left) marks lot sides with a built-up
  neighbouring lot right against them; zakkyo rows draw a plain wall only on a true party wall
  (`b.blank` face bits at LOD0, a row neighbour or `plan.party` at the lot edge); every face
  looking onto a street, a crossing, a plaza or a gap carries the facade (smoke 60).

POIs: the helipad lot is zone `special` (not a car park). Collectibles are 招き猫. Stunt jumps
(`pois.js JUMP_DROP` 7 m): a landing window 11–55 m past the POI (beyond the lip) drops at most
7 m below the ramp base, rises at most 1.5 m and stays out of water; candidates prefer a ≈ 2.5 m
drop on even ground (smoke 10 asserts drop ≤ 8 m).

POIs `{id, type, name (JP), x, y, z, yaw, lot | null, district, data}`; every type of §8.2
exists, 14 safehouses. A POI on a lot stands 1.5 m inside its front edge, facing the street.
The **new-game home** (first safehouse, `spawnPoint` on the sidewalk in front of it) is a home in
南住宅街 on a quiet street (`street`, one lane each way, sidewalks, no ramp), on a straight
stretch with no left turn, bridge or parking lot just ahead (a first drive from the door is
clean). The established home lot near (1216, 1276) on the street (1228,1187)–(1193,1296)
(`HOME_PIN`, any quiet fault-free home lot within 22 m) is taken first, so road-plan changes that
re-seed lots nearby keep the spawn street; otherwise it is chosen among the first 400 candidates by an open-view score (few built lots / little
relief 12–36 m across the street) plus distance to `HOME_HINT` (1122, 1036). `spawnPoint.yaw`
looks down the street in the near lane's driving direction (slightly towards the road), so the
title and the first frame show the street, the home and the starter car; other safehouses prefer south-east facing houses near
their district centre.

## `G.terrain` (provider `terrain`, order 46)

* **LOD 0** 4 m lattice (= `heightAt`), **LOD 1** 16 m lattice, **far mesh**: one permanent mesh
  of the whole world on a 64 m lattice (≈ 90k tris, deep sea skipped) that is always drawn
  where a chunk has no near mesh (coverage mask) — the island silhouette and mountains are
  visible from anywhere, and the ground never has holes whatever the streaming state. It is
  the BatchedMesh `'terrain:far'` (one draw call) of 512 m tiles (8 × 8 lattice quads), each
  frustum-culled on its own (`perObjectFrustumCulled`); no shadows.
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
  The layer arrays are 512² (256² on low and wherever the quality key `textureSize` is 0.5, i.e.
  on phones). **Half-size sets on a medium / high preset** (phones) are corrected while they are
  copied into the array (`fillLayer`), because the generators draw a quarter of the blades /
  leaves into a half-size tile and gravel with stones twice as large: `DENSE` overlays `grass`,
  `grass_dry` and `forest_floor` with shifted copies of themselves (the texel that shows a blade
  / leaf wins, with its normal and roughness), `RETILE` repeats `gravel` twice per `meta.tile`,
  and every layer is scaled to the mean colour of its full-size set (`src/render/tex_avg.js`,
  `TEX_AVG[1]`), which is also the colour the ground fades to in the distance (`uMtAvg`). The
  result has the tone, feature size and coverage of the 512² look at a quarter of the memory;
  only the sharpness within about 3 m of the camera is lower. Low keeps its own (unchanged) look;
  a new ground layer whose half-size set looks different needs an entry in those two tables.
* Colliders: one Rapier heightfield (group `TERRAIN`, friction 0.9) per physics chunk, built
  from the same lattice tile → identical to `heightAt` (smoke checks ≤ 3 cm at 100 points).
* `lodHeight(x, z, lod)` → height of a LOD's surface (0 = `heightAt`, 1 = 16 m lattice, ≥ 2 = far
  mesh) for placing far-LOD geometry; `stats()` → `{pages, lod0, lod1, farTris, builds,
  farBuilds, farMs, macroMs, layers}`; `material`, `materialFar`, `root`.

## `G.chunks`

```js
G.chunks.registerProvider({ name, order, *setLOD(chunk, lod, prevLod) {}, setPhysics(chunk, active) {} });
G.chunks.get(cx, cz), at(x, z), index(v), forEachLoaded(fn), loadedCount, pendingCount, physicsCount
G.chunks.ensureLoadedAround(x, z)   // sync (jobs.flush) — teleports, spawn, tests; also ({x, z})
G.chunks.arrival                    // {radius: 80, ms: 700, nearMs: 1300, frameMs: 350, rush: 5} (writable)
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
  before loads (farthest first). A chunk created by a ring that moved on before its first load
  ran (fast travel, a starved job budget) is destroyed as soon as it is no longer wanted, so
  once settled (`pending === 0`) `alive === loaded`.
* Providers run in `order` (reverse on unload); `setLOD` may be a generator (yield every
  ~0.5 ms); `prevLod` is −1 on first load and for late providers. `setPhysics(chunk, false)`
  always precedes a LOD change away from 0 / an unload. Events `chunk:lod {chunk, lod,
  prevLod}` / `chunk:physics {chunk, active}` fire after the providers ran.
* `chunk = {cx, cz, x0, z0, x1, z1, centerX, centerZ, seed, lod, physics, group (identity
  transform, matrixAutoUpdate false: place meshes in world space), data:{}, key, wantLod}`.
* Providers must dispose what they create and keep draw calls low (merge / instance).
* **Arrival** (real game, lazy texture sets): after the chunk flush `ensureLoadedAround` finishes
  the texture sets drawn around the arrival point (`G.textures.completeNear`, nearest first:
  sets within `arrival.radius` get `nearMs` of wall-clock time, the others only while less than
  `ms` has passed) and starts `G.textures.rush(arrival.rush, …)` (near sets that turn up in the
  first frames are finished before those frames, at most `frameMs`). `G.ui.fade(false)` waits for
  `G.textures.settled()`, so faded jumps open on the final textures (docs/api/tex.md).

### Loading screens and release order

* `G.chunks.setDeferFar(distance)` / `deferFar` — while > 0, chunks that would be loaded fresh at
  LOD 2 farther than `distance` from the focus are not started, except chunks a provider flags
  with `farLandmark(chunk)` (landmarks: chunks holding a great far landmark).
  `G.chunks.blockingCount` = `pendingCount` without those waiting chunks. `setDeferFar(0)` lets
  them stream in. `ensureLoadedAround` ignores the mode. Used by the boot (foundation.md).
* Release first: an LOD 0 chunk farther than `lod0 + 2 chunks` from the focus (teleport, fast
  travel) is released before any new content is generated (score 72), so the old and the new
  neighbourhood never coexist — geometry pools, colliders and the heap no longer peak at twice a
  ring after a teleport.

## Roads (`G.roads`, ARCHITECTURE §8.3)

≈ 585 km: ring + cross-island expressways (divided, 3 lanes in the city; 8 diamond
interchanges, ramps meet the crossing road at grade and leave the main line along its actual
curve, so they never cross it; no tunnels), arterials, city / suburban
streets in district patterns, alleys, rural roads to every town and POI, mountain switchbacks,
dirt tracks, runway / taxiways (`traffic: false`), port and parking roads. Polyline points ≤ 8 m
apart, grades ≤ 12 % (10 m baseline), no road through a lake or the sea. Routed centrelines
are smoothed and then **untangled** (a simplified switchback that folds over itself is turned
into a plain hairpin by reversing the piece between the two crossing edges), so no road
crosses itself (smoke 14).

**Junction merge** (`roadplan.mergeJunctions`, `JUNCTION_MERGE` 16.5 m, last planning step):
two at-grade intersections (≥ 3 edges each) closer than 16.5 m become one node — the lower id
survives (or the `keep` node; it takes the position of the busier node), the short connector
and any edge that would loop back to the node are dropped, a duplicate arm to the same far node
keeps the higher road class, and an arm that would leave within ≈ 32° of another (cos > 0.85)
is dropped when it is the minor street with a far node that stays connected (22°–32° forks of
two major roads stay; under 22° the pair is left alone). Edges are
re-pointed in place, so segment / node order (and every id that does not take part) is
unchanged. Pairs with a grade-separated arm are left alone. Smoke 12 asserts no two
intersections closer than 15 m and no segment looping to its own node. Interchange ramps sit on
the ground: on a carriageway the nearest centre line wins the terrain flattening (as in
`corridorAt`), so a ramp running next to the crossing road is not flattened to the other road's
profile (smoke 12: 0 ramp profile samples off the ground).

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
* **Sidewalks**: `sidewalkGraph` edges (`type` `sidewalk | crosswalk | crossing`); `nearestSidewalk`,
  `randomSidewalkNear`, `sidewalkPoint`, `walkPath`. `parkingSpots(cx, cz)` → roadside bays
  and parking-lot bays of a chunk.
* Per-frame queries (`corridorAt`, `isOnRoad`, `roadInfoAt`, `nearestLane`, `lanePoint`,
  `signalState`, …) are allocation-free (pass `out` or read the returned shared object at once);
  spawn / planning helpers (`randomLaneNear`, `randomSidewalkNear`, `findPath`, `walkPath`)
  return fresh objects; `parkingSpots` returns the chunk's stored array (do not mutate).

## Lane, sidewalk and height conventions

* **Left-hand traffic.** A segment runs `a → b`; its strip points carry the unit normal `(nx,
  nz)` pointing to the **right** of `a → b`, and `corridorAt(…).lateral` is positive on that
  side. `dir +1` lanes drive `a → b` on the left (negative lateral), `dir −1` lanes drive `b → a`
  (positive lateral). `lane.index` 0 is the lane next to the centre line (or median); one-way
  carriageways are centred. Lane `points` run in the driving direction, `lanePoint(lane, s)`
  gives position + unit direction at arc length `s`.
* Lane `{id, segment, dir, index, width, speedLimit, length, points, cum, next, turns}`;
  `points[i].y` = the road surface (`heightAt` on the ground, the deck profile on bridges).
* **Heights.** On the ground the carriageway surface **is** the terrain: `heightAt` follows the
  road profile across the carriageway, sidewalks and a small margin, and the road colliders sit on
  it. Sidewalks, kerbed corner islands and arterial medians are raised by `curbHeight` (0.15 m)
  with kerb faces bevelled for wheels over the last `KERB_RAMP` (0.3 m) of carriageway;
  `groundAt` includes both. Bridge decks follow `segment.points[i].y`
  (smooth profile) and leave the terrain alone; ask `groundAt(x, z, refY)` /
  `corridorAt(x, z, out, refY)` with a height to pick a deck.
* Sidewalk graph edges carry heights `heightAt + curbHeight` (crosswalk interiors drop to the
  road). `nearestSidewalk` / `randomSidewalkNear` / `sidewalkPoint` give positions on top of
  the kerb.
* Lot fields and POIs: see *Lots / POIs* above; lot pads are flat (`heightAt === lot.y` inside
  the pad), local +z points at the street, `frontYaw` = yaw of the street-facing direction.

## Coordinates and yaw

* World metres, **+X east, +Y up, +Z south**; the world spans `[-8192, 8192)` on X / Z
  (`CONFIG.WORLD_SIZE` 16384), chunks are 256 m (`CHUNKS_PER_SIDE` 64, key `cx * 64 + cz`,
  `cx = floor((x + 8192) / 256)`).
* **Yaw** = `atan2(dx, dz)`: 0 faces +Z (south), π/2 faces +X (east). A local point `(lx, lz)`
  of an object with yaw `ψ` maps to `x = X + lx·cos ψ + lz·sin ψ`, `z = Z − lx·sin ψ + lz·cos ψ`
  (`lotToWorld` does this for lots). three.js `rotation.y = ψ` gives the same orientation.

## Road meshes (`G.roadmesh`, provider `roadmesh`, order 48)

* **LOD 0** (near ring): carriageways draped on the 4 m lattice (exactly flush with the terrain,
  no z-fighting: polygon offset + lattice clipping), junction polygons with rounded kerbs,
  sidewalks / kerbs / kerb faces / tactile paving, medians, verges, guard rails, noise barriers
  on urban viaducts, markings (`road_markings` atlas, metre UVs, faded out towards the ring
  edge), bridges with parapets, railings, piers, abutments; road colliders (trimesh, group
  `TERRAIN`, friction 0.9, ≤ 2000 triangles per piece, one piece per job step) inside the
  physics ring.
* **LOD 1 / 2**: ground roads are **painted by the terrain shader** from a whole-world road
  distance field (`rm_sdf.js`; signed distance to the carriageway edge and to the outer sidewalk
  edge, antialiased with `fwidth`), so far roads cost no geometry. Only bridges (deck, piers,
  towers, cables), dirt tracks (LOD 1) and runways / taxiways get far geometry. On phones only
  the 2 × 2 chunks around the player are LOD 0, so the paint starts a few tens of metres away:
  it has to look like the meshes. Bilinear filtering cannot rebuild a strip narrower than about
  one texel (the distance has a kink at the centre line), hence three layouts (`roadmesh.js`
  `sdfPlan`, terrain define `TERRAIN_ROAD`, `stats().sdfLayout`):

  | quality | layout | textures (GL, with mips) |
  |---|---|---|
  | desktop medium / high / ultra (`atlasSize` 1) | `rg`: RG8 4096² (4 m texels), R carriageway, G sidewalk distance | `roads:sdf` 44.7 MB |
  | medium / high on phones (`atlasSize` 0.5) | `split`: R8 4096² carriageway distance + R8 2048² **difference** sidewalk − carriageway (constant along a street = minus the sidewalk width, so 8 m texels hold it exactly; clamped to the widest sidewalk nearby) | `roads:sdf` 22.4 MB + `roads:sdf:walk` 5.6 MB |
  | low | `rg+delta`: RG8 2048² (8 m texels), R carriageway distance with every street painted at least 4.4 m half width (0.55 texel: a continuous strip instead of blobs), G the difference as above | `roads:sdf` 11.2 MB |

  On low the paint is wider than a narrow street's mesh; on LOD 0 chunks (vertex attribute
  `morph.y` = 0) the shader therefore steps the painted edges back by `minHalf −` the narrowest
  real half width, so nothing shows beside the road meshes. `G.terrain.setRoads(tex, roadColor,
  walkColor, dmax, walkTex?, walkRange?, nearShrink?)` takes all three layouts (see
  `terrainmat.js`); the terrain programs use at most 11 samplers (medium on phones, the layout
  with the extra one).
* Great bridges: 焔島大橋 (suspension: vermilion painted-steel towers on concrete caissons, main
  cables, hangers, anchorages) and ムゲンベイブリッジ (cable-stayed: H-pylons, stay fans that
  thicken with distance so they stay visible); both drawn at every LOD.
* Materials come from `G.materials.get(key)` (`asphalt`, `asphalt_worn`, `concrete`, `gravel`,
  `sidewalk`, `curb`, `road_markings`, `metal`); UVs are world metres / `G.textures.meta(key).tile`.
  Large surfaces use a second rotated texture tap against visible tiling.
* All parts live in ≈ 10 BatchedMesh pools (one per material, `VarBatch` in rm_batch.js) →
  **≈ 8–10 draw calls** for all roads. A pool that runs out first **compacts** in place; it
  **grows** only when the live data plus the new part would fill more than 88 % of it (growth
  ×1.25, with at least 15 % headroom over the need). Start capacities are measured peaks per
  near-ring radius (roadmesh.js: the phone-ring drive peak × 1.15, scaled by
  `(lod0 / 180 m)^1.25` up to 2.6× for larger rings), so a session normally never grows.
  Normals are stored as normalized `Int8` (unit vectors). `VarBatch.stats()` →
  `{live, verts, indices, maxVerts, maxIndices, grows, compactions}`.
* API: `stats()` → `{batches {name: {live, verts, maxVerts, maxIndices, …}}, builds [lod0, lod1, lod2],
  sliceMax, slices, slicesLong, itemMax, itemWhat, colliders, colliderMs, sdfMs, sdfSize
  (carriageway field), sdfWalkSize, sdfMinHalf, sdfLayout ('rg' | 'split' | 'rg+delta'),
  drawCalls}`, `resetStats()`, `piecesInChunk(cx, cz)` → `{edges: [{seg, k}], nodes}`,
  debug timers `profileEdge(segId, k, reps)` / `profileNodes(lod, top)`, `sdfSelfTest()` (one
  synthetic street through the field layouts, read back like the shader: gaps and edge errors
  for the smoke test), `dispose()`.
* Rebuilds every loaded chunk on `world:heights`.

### Road mesh memory

* `MeshBuf.build()` welds bit-identical vertices (the terrain-lattice clipping duplicates most
  of them: asphalt 166.7k → 46.6k in downtown) and emits a compact layout, 33 B / vertex:
  position f32 x3, normal Int8 normalized x3, uv f32 x2, colour and morph as half floats.
* `VarBatch` pools start at the welded peak of a tour of every built-up district (x 1.1 x 1.15;
  617,550 vertex slots at the phone rings, was 1,099,400 and growing), compact before they grow
  and shrink back to the start size once less than 40 % of a grown pool is live
  (`stats().batches[*].shrinks`). BatchedMesh re-creates attributes without the half-float flag:
  VarBatch re-flags them after the first add and after every resize.

## Writing a chunk provider

A provider adds content per 256 m chunk and follows the streaming rings. Complete example
(benches along every sidewalk, LOD 0 only, with colliders inside the physics ring):

```js
import * as THREE from 'three';

const benches = {
  name: 'benches',
  order: 60, // after terrain (46) and roadmesh (48)
  mesh: null,

  init() {
    const geo = new THREE.BoxGeometry(1.6, 0.45, 0.5);
    const mat = G.materials.get('concrete');
    this.mesh = new THREE.InstancedMesh(geo, mat, 4096);
    this.mesh.count = 0;
    G.scene.add(this.mesh);
    G.chunks.registerProvider(this);
    // heights changed (new flattener): re-place what is loaded
    G.events.on('world:heights', () => G.chunks.registerProvider(this));
  },

  // generator: yield every ~0.5 ms of work; prevLod is -1 on first load
  *setLOD(chunk, lod) {
    const d = chunk.data.benches || (chunk.data.benches = { items: [], bodies: [] });
    d.items.length = 0;
    if (lod === 0) {
      const R = G.roads;
      for (const e of R.sidewalkGraph.edges) {
        if (e.type !== 'sidewalk' || e.length < 12) continue;
        const p = R.sidewalkPoint(e, e.length * 0.5);
        if (p.x < chunk.x0 || p.x >= chunk.x1 || p.z < chunk.z0 || p.z >= chunk.z1) continue;
        // on the kerb top; yaw = atan2(dx, dz) of the sidewalk direction
        d.items.push({ x: p.x, y: G.world.groundAt(p.x, p.z), z: p.z, yaw: Math.atan2(p.dx, p.dz) });
        yield;
      }
    }
    this.rebuild();
  },

  // one InstancedMesh for every loaded chunk (one draw call)
  rebuild() {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let n = 0;
    G.chunks.forEachLoaded((c) => {
      const d = c.data.benches;
      if (!d) return;
      for (const it of d.items) {
        if (n >= 4096) return;
        q.setFromAxisAngle(up, it.yaw);
        m.compose(new THREE.Vector3(it.x, it.y + 0.225, it.z), q, new THREE.Vector3(1, 1, 1));
        this.mesh.setMatrixAt(n++, m);
      }
    });
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  },

  // only at LOD 0; always called with false before a LOD change away from 0 or an unload
  setPhysics(chunk, active) {
    const d = chunk.data.benches;
    if (!d) return;
    for (const b of d.bodies) G.physics.remove(b);
    d.bodies.length = 0;
    if (!active) return;
    for (const it of d.items) {
      const desc = G.physics.RAPIER.ColliderDesc.cuboid(0.8, 0.225, 0.25);
      d.bodies.push(G.physics.addStatic(desc, { pos: { x: it.x, y: it.y + 0.225, z: it.z }, rot: it.yaw }));
    }
  },
};
```

Rules: place in world space (`chunk.group` has an identity transform); free everything when
`setLOD` is called with a coarser LOD or `lod < 0` (unload); merge / instance (≤ a few draw calls
per provider); keep each generator step short (the scheduler runs jobs within a ~3 ms per-frame
budget, a step over ~5 ms is a visible hitch); never read chunk data of other providers — query
`G.world` / `G.roads` (global, always ready). `G.chunks.ensureLoadedAround(x, z)` runs
everything synchronously (teleports, tests).

### Geometry memory of chunk content

* Static chunk meshes release their CPU arrays after the upload (`releaseOnUpload`, see
  foundation.md `G.geomem`): building LOD 0 / LOD 1 meshes (glass keeps `position`: panes break),
  the far skyline batches and the far terrain batch (`releaseBatch`: per-instance bounds are
  forced first, the batches stay culled per tile / chunk). A provider that edits or reads an
  attribute later must list it in `keep`. The terrain macro texture drops its pixel copy after
  the upload (`releaseTexture`).
* Road pools (`VarBatch`, roadmesh.js): start capacities are the measured peaks of a tour of
  every built-up district. On touch presets the five street pools (asphalt, worn, sidewalk,
  curb, markings) start at 40 % of that and go to the full size in one step when a dense
  district needs it (`opts.growVerts / growIndices`); a pool that grew shrinks back once its
  live data fills less than 40 %, but not within 45 s of the growth. `G.roadmesh.stats()
  .batches[name]` → `{live, verts, indices, maxVerts, maxIndices, grows, shrinks, compactions}`.
* The dynamic prop pool (knocked-over props, three BatchedMeshes) starts with an eighth of its
  geometry space (20 000 of 160 000 vertices for painted parts) and doubles on demand up to the
  old limits (`PropRenderer._dynRoom`).
* Building shells (LOD 1 and the far skyline) use `Bucket.toShellGeometry()`, 27 B / vertex
  instead of 60: position Int16 normalized (metres / `SHELL_POS_SCALE` = 1024 → 3.1 cm steps; the
  mesh / batch instance is scaled by 1024), normal Int8 normalized, colour Uint16 normalized
  (/ `SHELL_COL_SCALE` = 2; the shader multiplies by 2), `aWin` f32 x2 (window u, v), `aWinC`
  Int16 x2 (facade code, chunk key).
* The far skyline is built in two BatchedMeshes in the real game: `buildings:far` (chunks within
  `lod1 + 700 m` of the start position, behind the loading screen) and the rest of the city by
  the job `buildings:far2` after `game:ready`; `G.buildings.farReady` turns true when both exist.
  Tests and rebuilds make one batch.

## Performance notes

* Height queries: `heightAt` is a cached lattice lookup (cheap); a **cold** 4 m tile costs
  ≈ 10–20 ms to fill — providers that sample many heights in a new area should first run
  `yield* G.world.heightTileJob(cx, cz)` (sliced) for that chunk.
* Road build items are small (one strip edge or one junction); measured slices stay below
  ~1 ms with rare outliers (smoke 13 asserts ≤ 2 % of slices over 6 ms, none over 60 ms —
  wall-clock limits loose enough for a busy test machine). Collider pieces
  are created one per job step (≤ 2000 triangles, ≈ 1–3 ms).
* Budgets at high quality: roads ≈ 8–10 draw calls; near road geometry ≈ 60–150k triangles in
  dense downtown, ≈ 10–40k elsewhere; far roads are free (distance field).
* Memory: pools are bounded by the near ring (smoke: < 4.5 M vertex slots after a 6 km run at
  60 m/s); per-chunk CPU buffers are pooled and released after upload.
* `corridorAt` / `groundAt` are hash lookups (≈ 1 µs) and allocation-free.
* Wide-area sampling (thousands of points spread over the island): `approxHeightAt` — no tile
  fills, ≈ 1 µs per call.
* Boot (phone emulation, 4x CPU throttle): `world.init` + `roads.init` ≈ 6–7 s with the world
  bake (≈ 15 s when the world is generated, 49 s before the perf-world pass); no step blocks the
  main thread for more than ≈ 0.2 s. See "Island build" below.

## Island build: pipeline, world bake, typed stores, fingerprint (perf-world)

The island is a deterministic function of `CONFIG.WORLD_SEED`; saves and ~45 smoke scenarios pin
world positions. Everything below is an optimisation that keeps the generated world **bit for
bit** (heights, roads, lanes, sidewalks, lots, POIs, districts, map image).

**Pipeline of `world.init`** (async, time-sliced: steps of ≈ 8 ms through `G.jobs` / `slice.js`,
the loading text keeps moving; `roads.init` is async and sliced as well):

| phase | what | where it runs |
|---|---|---|
| heights | macro grids (coast / lake distance, region channels), the 2049² height grid in bands of 64 rows, rivers / lake / ponds, district grid | ≤ 4 blob workers (`hf_pool.js`, `hf_worker.js`; bundled as a string by `build.mjs`) + the main thread; the result never depends on the workers (`?hfw=0` switches them off) |
| roads + lots | the planned network with vertical profiles ("stage 1"), then strips / junction polygons / control / indices ("final geometry"), then the lots | main thread — with the world bake stage 1 and the lots are **restored**, and that job runs while the workers compute the heights |
| pois, map | POIs, spawn point, base layer of the map image | main thread, after the heights |

`G.world.genInfo` (diagnostics): `{workers, ready, bands, workerBands, main: {prep, band, waited},
worker: {prep, band}, macro: 'worker' | 'main', ms: {heights, roadnet, lots, pois, map}` (wall time
per phase; with the bake `roadnet` is only what was left to do after the heights), `busy: {…}`
(time inside the steps of each phase — phases overlap with the bake), `slow: [{step, at, ms}]`
(longest uninterrupted steps), `bake: {used, reason, ms, net, lots, district}}`.
`G.roads.lazyInfo()` → lane / sidewalk store statistics.

**World bake** (`src/world/bake.js`, data in `src/world/worldbake_data.js`, ≈ 2.4 MB of base64
deflate in the page). Recorded once from a real Chromium run and embedded; restored at boot
instead of generated (≈ −8 s of main-thread work on a phone):

* sections: `net` = the network after stage 1 (nodes, segments + attribute sets, centre lines
  with heights — bit-exact doubles), `lots` = the finished lot list, `district` = the district
  grid. Everything else (strips, junction geometry, indices, lanes, sidewalks, POIs, the map)
  is derived at run time **from the restored values**, so the world is self-consistent on every
  JS engine and identical to the generated one where it was recorded.
* `npm run bake` (= `node tools/worldbake.mjs`): builds, boots `dist/dev.html` in headless
  Chromium in capture mode (`globalThis.__WORLD_BAKE_CAPTURE`), writes the data file, builds
  again. The capture proves itself: the restored object graph must equal the live one (same
  keys, key order, object sharing; numbers by `Object.is`). `node tools/worldbake.mjs --check`
  reports whether the committed bake is current.
* **Staleness**: the data file stores a hash of the generator sources (minified, so comments
  and formatting do not count) + the `CONFIG` values they read — list in
  `tools/worldbake.hash.mjs` (`core/rng.js`, `world/{island, heightfield, wnoise, geo2d,
  roadgraph, roadplan, roadnet, segstore, lots, worldmap, bake}.js`). `npm run build` leaves a
  stale bake out, prints a warning, and the game generates the world at boot as before (slower,
  same world). **After changing one of those files run `npm run bake` and commit the data
  file**; smoke `10_world` fails while the bake is not in use.
* Not used (the generators run instead): no / stale bake, another seed (`?seed=`), `?bake=0`,
  no `DecompressionStream`, a big-endian machine, any error while restoring. `net` and `lots`
  are only used together.
* Node runs of the world modules (`tools/worldhash.mjs` without `--bake`) set
  `globalThis.__WORLD_BAKE_OFF`: the bake holds Chromium's floats, Node's own generator differs
  from it in the last bits of some `Math` functions.

**Typed geometry stores** (the object-per-point arrays are gone; ≈ 80 MB less JS heap):

* `net.store` (`SegStore`, `segstore.js`): centre lines `PX / PY / PZ` (Float64), `PC`
  (Float32 arc length), `pSeg`, ranges `pOff[id] … pOff[id + 1]`; strips `SX SY SZ SS STX STZ SNX
  SNZ`, `sSeg`, `sOff`. **`seg.points`, `seg.cum`, `seg.strip` are getters** that build the
  classic arrays on demand and keep the 256 most recently used: treat them as read-only
  snapshots and do not hold on to them; loops over many segments should read the store.
* `G.roads`: `lane.points` / `lane.cum` and the sidewalk edges' `points` / `cum` are getters
  too (1536 cached views per set); heights are snapped lazily per lane / edge and re-snapped
  after `world:heights`.
* `net.corridor`, `net.edges` (CSR grids: `{inv, cx0, cx1, cz0, cz1, nz, start, items}`, see
  `csrCell`) replace the former `GridHash` buckets — same cells, same per-cell order, so every
  nearest-road search visits the same candidates in the same order. `net.flat`: the terrain
  flattening index (SoA centre lines + per-chunk piece lists + 16 m cells).
* Scattered `heightAt` queries evaluate only the three lattice vertices of their triangle
  (sparse tiles, promoted to a full 65² tile after 900 vertices); whole tiles are filled by
  `roadFlattenTile` / `LotPads.applyTile` over the lattice (≈ 0.7 ms per tile at 1x).

**Fingerprint** (`tools/worldhash.mjs`, hashes in `tools/worldhash.fp.js`): reduces the whole
generated world to ≈ 200 hashes (heights on a 64 m grid + 5 000 seeded points, every node /
segment / lane / sidewalk, lots, POIs, districts, water, sites, map image, test spots).

```
node tools/worldhash.mjs --out base                 # Node run of the world modules (~15 s)
node tools/worldhash.mjs --compare base.json        # exit 1 + the differing fields on any change
node tools/worldhash.mjs --browser --out b          # real boot of dist/dev.html (adds map + spots)
node tools/worldhash.mjs --browser --compare b.json           # with the bake
node tools/worldhash.mjs --browser --nobake --compare b.json  # generated at run time — must match too
```

Record a fingerprint before touching the generators and compare after: an optimisation must
reproduce it exactly (Node and Chromium each against their own baseline — the two engines agree
on every discrete field but not on the last bits of float geometry). A deliberate change of the
world needs a new bake.

**Writing generator code**: long loops yield on `due()` (`slice.js`; the driver calls
`sliceStart()` before every step) instead of on fixed counts; where the yields fall must never
change a result. The final geometry of the network must not read the terrain (it runs before
the heights exist when the bake is used) — heights belong to stage 1.

## Finding test positions (`src/world/testspots.js`)

Tests, tools and debug code find places on the real island **by query**, never by hard-coded
coordinates (registered on `G.debug` by `roads.start`; deterministic, never throw → `null`):

```js
G.debug.findDriveSpot(x, z, {length = 80, left = 1.2, right = 1.2, maxR = 2500,
  types = ['street', 'arterial', 'rural'], maxGrade = 0.05, maxTurn = 0.05, traffic = true, tries = 30})
  // → {x, y, z, yaw, lane (id), s, length, type}: nearest lane point with a straight, gentle,
  //   kerb-free stretch of `length` m ahead; the corridor (`left` / `right` m from the lane
  //   centre, driver's left / right) is checked against sidewalks / kerb bevels and swept for
  //   STATIC | PROP | VEHICLE colliders with physics overlap tests at two heights (chunks are
  //   loaded first) and rejected when a loose / knocked-over prop (`G.props.inspect`) lies on
  //   it — session-persisted debris from earlier crash tests otherwise ends up under the car
G.debug.findOpenGround(x, z, {radius = 10, maxSlope = 0.12, maxR = 1500, step = 24, minY = 1})
  // → {x, y, z}: flat ground (no road, lot or water) of `radius` m, free of colliders
G.debug.findClearSpot(x, z, {radius = 2.5, maxR = 60, step = 3, maxSlope = 0.25})
  // → {x, y, z}: nearest dry, gentle point (roads / lots allowed) free of colliders — where a
  //   vehicle or prop can be dropped next to the player
G.debug.findSeaSpot(x, z, {minDepth = 12, radius = 120, maxR = 6000, step = 60})
  // → {x, z, depth, minDepth}: sea (not inland water) whose whole disc is ≥ minDepth deep
G.debug.findShore(x, z, {maxR = 3000, step = 40})
  // → {x, y, z, yaw, seaX, seaZ}: a dry beach point with open sea in direction yaw
```

Use with `G.debug.seedRandom(n)` (core) around RNG-sensitive checks. `tools/shot.d/scan_lanes.mjs`
(`node tools/shot.mjs --script tools/shot.d/scan_lanes.mjs`) sweeps every lane / sidewalk sample
of the island for intruding static / prop colliders (current result: none).

## Notes for other modules

* Never assume chunk content exists outside the rings; query `G.world` (global, always ready).
* Vegetation placement (`veg_place.js`, owned here, documented in vegetation.md) keeps trees out
  of every `G.landmarks.list` footprint (lot, lotless and `lmv_*` virtual sites, +2.5 m), landmark
  lots and the 焔島 crater (235 m), and street trees off the street furniture: the chunk's props
  are replayed read-only with `prop_place.placeChunk` (same seed / road index as props.js) and a
  tree keeps 0.9 m + the prop's radius (small 0.6, medium 1.0, big 1.8 m) clear (smoke 54).
* Height-dependent placement: `heightAt` near the player; `G.terrain.lodHeight(x, z, lod)` for
  geometry shown only at a coarse LOD.
* Fog / view distance belong to `G.sky`; the far terrain mesh covers the whole 16 km world.
