# World slice (placeholder) — `G.world`, `G.roads`, `G.chunks`, terrain, roads, sky, weather, water

Foundation part 2A ships a **small but API-complete world** so every other module can develop
against the real contract (ARCHITECTURE §8). The later `world` / `render` modules replace the
internals (the 16 km island, real atmosphere / ocean) and keep these APIs. `G.world.placeholder`
is `true` while this version is in place.

Files: `src/world/worldmap.js` (G.world), `roads.js` (G.roads), `chunks.js` (G.chunks),
`terrain.js` (G.terrain, provider `terrain`), `roadmesh.js` (G.roadmesh, provider `roadmesh`),
`src/render/sky.js` (G.sky), `weather.js` (G.weather), `water.js` (G.water).
Pure helpers (no system, not in the manifest): `world/landform.js` (island shape, districts,
ground cover), `world/roadnet.js` (road graph generator + ground plan), `world/geo2d.js`.
Smoke: `tools/smoke.d/10_world.mjs` (screenshots `shots/world-city|bird|night.png`).

## The placeholder island

* Roughly circular island, coast ≈ 3 km from the origin, `WORLD_SIZE` stays 16384. Flat city
  plateau (`y = 3`) out to 900 m, gentle hills beyond (up to ~50 m), a beach ring, then sea floor.
* Districts (`G.world.districts`): `central` セントラル (|x|,|z| ≤ 220), `residential` 住宅街
  (west), `industrial` 工業地帯 (east), `beach` ムゲン浜 (coast ring), `countryside` 里山.
* Roads: 9 × 9 street grid, 110 m spacing, centred on the origin (intersections at multiples of
  110 m, a few segments removed); two arterials cross at the origin (`x = 0` 無限大通り, `z = 0`
  中央通り); ring road 環状線 (rounded square, ±580 m); rural road 里山街道 from (580, −220) through
  the hills to the north-east beach; a dirt track 農道 to a farm.
* Spawn: `G.world.spawnPoint` ≈ (−325, 3.15, 60), yaw −π/2, on the sidewalk in front of the
  first safehouse (facing the street). 335 lots, 65 POIs (every basic service near the origin, 8 safehouses).

## `G.world`

Everything of §8.2, plus:

```js
G.world.lots                       // all lots;  G.world.lotAt(x, z) → lot | null
G.world.lotToWorld(lot, lx, lz, out?)   // lot-local → world; +lz points to the lot's street
G.world.poisOfType(type)           // shared array;  G.world.district(id)
G.world.heightTile(cx, cz)         // Float32Array 65×65, tile[iz * 65 + ix], 4 m lattice (cached)
G.world.heightTileJob(cx, cz)      // generator version for `yield*` inside provider jobs
G.world.sampleHeight(x, z)         // analytic height, no cache (== heightAt on 4 m lattice points)
G.world.groundCover(x, z, h, out)  // [sand, rock, dirt, concrete, tint] weights (grass = rest)
G.world.mapScale, plateauRadius, islandRadius, heightStep (4), placeholder (true)
```

* `heightAt` is the **exact** surface of the terrain mesh at LOD 0 and of the heightfield
  collider (4 m lattice, cells split along the (x1,z0)–(x0,z1) diagonal). On a roadway it *is*
  the road surface (roads are flattened into the terrain).
* `groundAt` = `heightAt`, plus `G.roads.curbHeight` (0.15 m) on sidewalks.
* `surfaceAt` returns `road | sidewalk | dirt | grass | sand | rock | concrete | water`.
* `waterLevelAt` is `-Infinity` on dry land. `districtAt` is `null` at sea.
* `mapImage` is a 2048² canvas created lazily on first access (~100 ms). `worldToMap` returns
  `{u, v}` in 0..1 (north up); `mapToWorld(u, v)` → `{x, z}`.
* `randomLandPoint(rng?, {biome, district, nearRoad})` → `{x, y, z} | null`; `rng` may be an
  `RNG`, a `() => float` or omitted. `poisNear` returns a new array sorted by distance.
* **Lots**: `{id, cx, cz, y, w, d, yaw, frontYaw, district (id), zone, kind, poi, seed, spots}`.
  `w` is the frontage, `d` the depth; `yaw === frontYaw` and the lot's local +z axis points at
  its street (front edge at local z = +d/2). All grid lots are axis aligned. `spots` (parking
  bays) exists on `parking` lots. Lots outside the plateau sit on flattened pads.
* **POIs** carry `lot` (or `null` for lot-less ones: ATMs, bus stops, pier, collectibles ...)
  and `district` (id). A POI with a lot stands 1.5 m inside the lot's front edge, `yaw` facing
  the street.

## `G.roads`

Everything of §8.3. Conventions and extras:

* Segment `a → b`; `dir = +1` lanes drive a → b on the **left**. `lane.index` 0 is next to the
  centre line; `lane.left` (towards the curb) / `lane.right` (towards the centre) are lane ids or
  `null`. `lane.next[i]` is entered with `lane.turns[i]` (`straight | left | right | uturn`;
  U-turns only at dead ends). `lane.from` / `lane.to` are node ids. `next` / `prev` hold ids.
* Lane polylines end at the stop line. `connectorPoint(laneA, laneB, t, out?)` gives a smooth
  path through the intersection; `findPath` already includes these connectors in `points`.
  Consecutive `findPath().lanes` are joined by `next`, or are neighbours on the same segment
  (`left` / `right`: a lane change into a turn lane).
* `signalState(node, segment)` takes objects or ids; `laneSignal(lane)` is the state at the end
  of a lane; `crossingState(node, segment)` → `walk | wait | none` for pedestrians.
  `signalTiming` = `{green: 14, yellow: 3, allRed: 2, cycle: 38}`; `node.signalOffset`.
* `corridorAt(x, z, out?)` → `{kind, segment, node, lateral, y}`, kind 0 off-road / 1 roadway /
  2 sidewalk (the single source of truth for `isOnRoad`, `surfaceAt`, `groundAt` and the meshes).
* Nodes: `{id, x, y, z, segments, arms, kind ('intersection'|'joint'|'end'), signal, crosswalks,
  poly, corners, deadEnd, radius}`. Segments: `{id, a, b, type, lanes, laneWidth, width, half,
  speedLimit, sidewalk, sidewalkWidth, oneWay, parking, name, points, cum, length, strip,
  lanesFwd, lanesBack}`. `segment.strip` (`[{x, y, z, s, tx, tz, nx, nz}]`) is the part between
  the two intersections that carries lanes, sidewalks and markings. `G.roads.types` is the
  per-type table.
* Sidewalk graph: nodes `{id, x, y, z, edges: [edgeId]}`, edges `{id, a, b, points, cum,
  length, type: 'sidewalk' | 'crosswalk', segment, node}`; `sidewalkPoint(edge, s, out?)`.
  `walkPath` returns `{points, edges, length}`.
* `parkingSpots(cx, cz)` → `[{x, y, z, yaw, kind: 'roadside' | 'lot', segment, lot}]` (shared
  array). Roadside bays exist on streets with `segment.parking` (wider roadway, painted bays).
* Query results are plain objects; pass `out` where offered to avoid allocations.

## `G.chunks`

```js
G.chunks.registerProvider({
  name: 'buildings',
  order: 50,
  *setLOD(chunk, lod, prevLod) {
    const d = chunk.data.buildings || (chunk.data.buildings = { mesh: null });
    if (d.mesh) { chunk.group.remove(d.mesh); d.mesh.geometry.dispose(); d.mesh = null; }
    if (lod < 0) return;                      // unload: everything disposed above
    for (const lot of G.world.lotsInChunk(chunk.cx, chunk.cz)) { /* build ... */ yield; }
    d.mesh = mergedMesh;                      // world coordinates (chunk.group is identity)
    chunk.group.add(d.mesh);
  },
  setPhysics(chunk, active) { /* create / remove static colliders (only called at LOD 0) */ },
});
```

* One job per chunk at a time; providers run in `order` (reverse on unload). `setLOD` may be a
  generator (yield every ~0.5 ms) or a plain function. `prevLod` is `-1` on first load — also
  for a provider registered after the chunk was loaded (late providers are brought up to date).
* Physics is only ever active at LOD 0: `setPhysics(chunk, false)` always precedes a LOD change
  away from 0 / an unload. `chunk:lod {chunk, lod, prevLod}` and `chunk:physics {chunk, active}`
  fire after the providers ran.
* `chunk.group` has an identity transform and `matrixAutoUpdate = false`: position meshes in
  world space (`mesh.position.set(chunk.x0, 0, chunk.z0)` + local geometry is the usual way).
* Streaming focus = `G.player.pos` when a player exists, else the camera position.
  `ensureLoadedAround(x, z)` loads synchronously and pins the focus there until the player /
  camera moves. In test mode the world around the start position is loaded during `start()`.
* `preload(x, z)` → pending count: the non-blocking `ensureLoadedAround` for loading screens
  (pins the focus and queues the jobs; run them with `G.jobs.flush(ms)` between repaints).
  `readyAround(x, z, radius)` → every chunk within `radius` is settled (see
  `docs/api/foundation.md`, "Integrated foundation build").
* Extras: `unregisterProvider(name)`, `pendingCount`, `physicsCount`, `radii` (`{lod0, lod1,
  lod2, physics}` from the quality preset), `focus`, `refresh()`, `index(v)`, `providers`,
  `chunk.key` (`cx * 64 + cz`), `chunk.wantLod`. A chunk keeps its LOD / physics until it is
  24 m beyond the ring radius (hysteresis).

## Terrain and road meshes

* `terrain` provider: LOD 0 = 4 m lattice with a 5-texture splat (grass / sand / rock / dirt /
  concrete), LOD 1 = 16 m, LOD 2 = 32 m lattice with vertex colours; skirts hide LOD seams;
  chunks in deep water have no mesh. Heightfield collider (group `TERRAIN`) per physics chunk.
  `G.terrain.lodHeight(x, z, lod)` is the height of the *visible* mesh of a LOD — use it to
  place far-LOD geometry on the coarse ground.
* `roadmesh` provider: LOD 0 = asphalt + sidewalks with curbs + painted markings (centre /
  lane lines, parking bays, stop lines, zebra crossings), 3 draw calls per chunk; LOD 1 / 2 =
  one vertex-coloured mesh. Sidewalks get one trimesh collider (group `TERRAIN`) per physics
  chunk; the roadway collider is the terrain heightfield.
  `G.roadmesh.piecesInChunk(cx, cz)` → `{edges: [{seg, k}], nodes}`.
* Visible road surfaces are lifted 3 cm above the physical surface (more at far LODs) and use
  polygon offset; put decals on roads at `groundAt + 0.05` with their own polygon offset.

## `G.sky`, `G.weather`, `G.water` (basic versions)

```js
G.sky.sunDir, moonDir, lightDir      // unit Vector3 towards the sun / moon / active light
G.sky.sunLight, hemiLight, dome      // DirectionalLight (shadows follow the view), HemisphereLight, Mesh
G.sky.isNight, night (0..1), ambient (0..1), sunColor, ambientColor, fogColor, zenithColor
G.sky.fogNear, fogFar, setHour(h)

G.weather.current, kinds             // 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog' | 'snow'
G.weather.set(name, {instant})       // → boolean; emits weather:change {weather, prev}
G.weather.wetness, rainIntensity, snowIntensity, overcast, fogAmount, flash   // 0..1
G.weather.windDir (unit Vector3, blowing towards), windSpeed (m/s), isRaining, isSnowing

G.water.level, waveHeight (0), heightAt(x, z, t?), normalAt(x, z, t?, out?),
G.water.depthAt(x, z), isUnderwater(pos), cameraUnderwater, mesh
```

* The sun rises in the east (+X), culminates in the south (+Z). The sky owns `scene.fog`
  (far ≈ LOD 2 radius), `scene.environment` intensity and calls `G.materials.setNight()`.
* `ambient` is a scalar brightness; use `ambientColor` / `hemiLight` for colours.
* Weather transitions take ~12 s unless `instant`; `weather:lightning {}` fires in storms.
  Weather is saved (`G.save` key `weather`).
* `?time=h`, `?weather=name` and `?pos=x,z` (camera start while there is no player) are applied
  at start in dev / test runs.

## Deviations / notes

* Placeholder scope: one island, five districts, no bridges / expressways / runways (the type
  table has them), no lakes or rivers, `biomeAt` never returns `snow | desert | wetland | airport`.
* `mapImage` is 2048² (contract: ≥ 1024²).
* Far terrain is one draw call per chunk (≈ 100–200 draw calls for terrain + roads at `high`);
  the real world module should merge far LODs.
* `tools/smoke.d/00_core.mjs` no longer uses the removed `_testscene.js`; it builds its own
  physics fixture at (7000, 7000) and removes it at the end.
