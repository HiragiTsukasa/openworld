# Landmarks — API notes (`G.landmarks`, order 56 / `G.interiors`, order 58)

Stage 1: civic / service / shop buildings with seamless walk-in interiors on the landmark POI lots
that `buildings.js` skips (`LANDMARK_POI_TYPES` in `bld_shared.js`). Source JSDoc is the ground
truth for signatures. Smoke coverage: `tools/smoke.d/56_landmarks.mjs`. Viewers:
`tools/shot.d/lm_view.mjs` (per type: ext / front / top / door / int, `LM_HOUR` for night) and
`tools/shot.d/lm_action.mjs` (car through the konbini front, shutter, pump explosion).

| file | role |
|---|---|
| `src/world/landmarks.js` | system + chunk provider (`setLOD` / `setPhysics`), materials (interior fill, glow, sign atlas), colliders, breakable panes, sliding doors, shutters, pumps, service / display vehicles, clerks, public API |
| `src/world/interiors.js` | interior registry: `at`, `current`, `interior:enter` / `interior:exit`, door / clerk / counter spots, the one real interior light |
| `src/world/lm_types.js` | one generator per POI type (stage 1: the 16 types below), footprints, sign styles |
| `src/world/lm_kit.js` | `SignAtlas`, palettes, interior kit (`room`, `counter`, `shelfUnit`, `fridgeWall`, `clothesRack`, `mannequin`, `chairRow`, `poster`…) and exterior kit (`massing`, `fascia`, `signBoard`, `pylon`, `canopy`, `bollards`, `bayLine`, `helipadMarking`, `windsock`…) |
| `src/world/lm_geom.js` | `Bucket` / `Builder`: lot-frame boxes, walls with openings, cylinders, panels with atlas UVs, `collide()` specs |

## Types (stage 1)

`convenience_store` (konbini: full-height breakable glass front, sliding door, aisles, fridge
wall, counter, soft bollards a car drives over), `gun_shop` (barred windows, pegboard wall, glass
case), `clothing_shop` (racks, mannequins, fitting booth), `bank` (colonnade, raised marble
lobby, teller windows, vault door), `casino` (neon, marquee bulbs, canopy + red carpet, tables,
cashier), `hospital` (ER canopy, ambulance bay + ambulances, roof helipad, 28 × 14 m lobby),
`police_station` (lobby, cruisers in front bays), `fire_station` (open bays with fire trucks),
`gas_station` (canopy, 2–4 exploding pumps, kiosk), `car_dealer` (glass showroom with display
cars), `mod_garage` / `paint_shop` (shutter bays that roll up on approach, office), `parking`
(surface lot or deck; bays feed `G.roads.parkingSpots` via `lot.spots`), `helipad` (pad, lights,
windsock, shelter), `taxi_stand` (pole sign + bench), `bus_stop` (data only: props builds the
shelter, roads paint the stop).

Lotless POIs (helipad, taxi_stand, bus_stop) use `LOTLESS_SIZE` footprints around the POI point.
Everything is deterministic from `lot.seed` (or a hash of the POI id). No real brands.

## LOD / chunks

A landmark belongs to the chunk of its lot centre. LOD0 (within `LOD0_RADIUS`): full exterior +
interior + spots + dynamic parts; LOD1: exterior shell for `SHELL_TYPES` (dark glass fronts, no
interior); LOD2 / far: nothing (the buildings far skyline does not include landmark lots).
Physics follows the chunk `setPhysics`; door / shutter colliders are created and removed live
while the chunk has physics. One merged mesh per material key per chunk (`chunk.data.landmarks`).

## `G.landmarks`

- `list` — every record `{poi, lot, type, name, cx, cz, y, yaw, w, d, lotless, seed, key, item, spots}`.
- `get(poiOrId)` → `{poi, type, name, lot, bounds {cx, cz, y, yaw, w, d}, spots, built, lod (-1 | 0 | 1), interiors [ids]}` | null.
- `spots(poiOrId)` → `{door, clerk, counter, bay, pump, helipad, wait, deck}` world spots
  `{x, y, z, yaw, kind}` (lists per kind). Computed by a dry run of the generator when the chunk
  is not built, cached per POI; `spots(type)` → `[{poi, spots}]` for every POI of a type.
  `door` stands 1.4 m outside the entrance facing in; `clerk` behind the counter facing the
  customer; `counter` the customer's side; `bay` the garage / fire bays; `pump` each pump island;
  `helipad` the pad centre (hospital roof / pad); `wait` taxi / bus waiting spot; `deck` upper deck.
- `at(x, z)` → record whose lot contains the point | null. `nearest(x, z, type?, maxR?)` → record | null.
- `breakGlass(point, info?)` → true when a pane / door within 1.6 m shattered (destruction /
  combat hook; also reached through the structure entity's `takeDamage(amount, {point})`).
- `explodePump(poiOrId, index = 0)` → true. Pumps also blow up on hard vehicle impact
  (`onContact`, impulse > `PUMP_IMPULSE` or speed > 9 m/s), fire or explosion damage; neighbours
  chain. Effects go through `G.fx` / `G.fire` / `G.destruction` when present.
- `doorState(poiOrId)` → `[{open 0..1, broken, x, y, z, hasCollider}]`; `shutterState(poiOrId)` →
  `[{open, x, y, z, hasCollider}]`; `panes(poiOrId)` → `[{x, y, z, w, h, broken}]`;
  `pumps(poiOrId)` → `[{x, y, z, broken}]`; `vehiclesOf(poiOrId)` → live spawned vehicles.
- `stats()` → counters (`built0`, `built1`, `meshes`, `colliders` (live), `collidersMade`,
  `panes`, `broken`, `pumpsBlown`, `vehicles` (spawned total), `liveVehicles`, `clerks`,
  `doors`, `shutters`, `interiors`, `active`, `tris`, `dyn`, `buildMs`, `worstMs`, `records`,
  `atlasCells`, `brokenPanes`); also `G.debug.landmarks()`.
- flags: `spawnClerks` (false in `?test=1`), `spawnVehicles`.

Behaviour: sliding doors open for the player (on foot) / NPCs within 2.4 m, colliders lift at 40 %
open; a vehicle through a closed door breaks it. Garage shutters roll up for any vehicle within
14 m in front of the bay (or the player within 5 m) and close again. Panes are STATIC colliders
that exclude vehicles plus a SENSOR↔VEHICLE trigger: a car passes through and shatters the glass
(shards via `G.destruction` / `G.fx` when present). Service vehicles (ambulance, cruiser, fire
truck, taxi) and dealer display cars are spawned through `G.vehicles.spawn(..., {parked, locked})`
when the player is near and despawned when far / on unload. Interior fill, sign glow and ceiling
panels are emissive and track `G.sky.nightFactor` (uniforms shared by all landmark materials);
street fronts light up at night without real lights.

## `G.interiors`

Registry of walk-in interiors (landmarks registers one per room: `{id, poi, type, name, open,
frame, bounds (lot frame), light, door, clerk, counter, preset}`).

- `at(pos | x, z, y?)` / `inside(pos)` → interior definition | null (allocation-free).
- `current` — the interior the player is in; `isIndoors`. Events `interior:enter` /
  `interior:exit` with `{poi, interior}` (camera: tighten / drop weather; audio: muffle).
- `forPoi(poiOrId)` → definitions (empty when the chunk is not built); `spots(poiOrId)` →
  `G.landmarks.spots`.
- `clerkSpot(poiOrId)` / `counterSpot(poiOrId)` / `doorSpot(poiOrId)` → `{x, y, z, yaw}` | null
  (from the built interior, else computed).
- `register(def)` / `unregister(id)` for other modules' interiors; `defs`, `list`.
- one real `PointLight` follows the current closed interior (`lightDay` 26 / `lightNight` 60).

## Economy / NPC hooks

- Every interior landmark registers a `shop` entity at the counter (`type: 'shop'`, `poi`,
  `landmark`), so the built-in interaction shows 「店に入る」 → `G.shops.open(poi)`. The economy
  module decides the catalogue per `poi.type` (`convenience_store`, `gun_shop`, `clothing_shop`,
  `bank`, `casino`, `car_dealer`, `mod_garage`, `paint_shop`, `gas_station`).
- Shopkeepers: `G.npcs.spawn({pos: clerkSpot, yaw, preset, behavior: 'idle'})` per interior when
  the player is within 60 m (`clerks` stat); presets `clerk`, `medic`, `officer`, `dealer`,
  `mechanic`, `teller`, `croupier` (fall back to the default when a preset is unknown).
- Missions: `G.landmarks.spots('bank')[i].spots.door`, `nearest(x, z, 'gas_station')`,
  `explodePump`, `doorState` (heists: break-in detection), `helipad` spots for heli landings.
- Fuel: `spots(gas).pump` positions; `vehiclesOf(poi)` for taxis at stands.

## Known limits / needs

- `pois.js` maps `helipad` lots to the `parking` zone, so traffic parks cars on helipad lots;
  landmarks does not draw bays there, but `lot.spots` still exist (pois / lots module).
- Runway west approach: buildings-module building 210928 on lot 13183 (`res_east`, commercial,
  2912 / 1417, 31 m tall) and two 27 m blocks (lots 9332, 13519) stand under the approach; the
  airport clear zone belongs to `lots.js` / `buildings.js`.
- Stage 2 will add the remaining `LANDMARK_POI_TYPES` (stadium, station, shrine, temple, port,
  airport terminal, military base, ferris wheel, …).
