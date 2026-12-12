# Buildings — API notes (`G.buildings`, system order 50)

Procedural buildings for every lot of `G.world.lotsInChunk` **except landmark POI lots**.
Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/60_buildings.mjs`.

| file | role |
|---|---|
| `src/world/buildings.js` | system, chunk provider (`setLOD` / `setPhysics`), materials, colliders, glass, far skyline, public API |
| `src/world/bld_shared.js` | `LANDMARK_POI_TYPES`, `isLandmarkLot`, facade catalogue, `districtStyle`, palettes, tints (no system; also imported by `landmarks.js`) |
| `src/world/bld_plan.js` | `planLot(lot, ctx)`: typology + massing per lot, deterministic from `lot.seed` |
| `src/world/bld_detail.js` | LOD0 detail per typology (shop fronts, signs, balconies, roofs, clutter, cranes, parks…) |
| `src/world/bld_lod.js` | LOD1 / far shells + the procedural-window shell material, warning-light positions |
| `src/world/bld_geom.js` | `Bucket` (growable typed arrays), `Builder` (lot-frame boxes / walls / roofs / signs), `glowGeometry` |
| `src/world/bld_atlas.js` | `SignAtlas`: one canvas texture with fictional shop / office / neon / vertical signs, billboards, utility cells |

## Landmark lots

`LANDMARK_POI_TYPES` (exported from `bld_shared.js`, also `G.buildings.LANDMARK_POI_TYPES`) lists
the POI types built by `landmarks.js` (hospital, police_station, gas_station, shrine, stadium,
parking, bus_stop …). A lot whose `lot.poi.type` is in that list is skipped completely: no plan,
no mesh, no collider, `at()` returns null there. Every other POI lot (safehouse, restaurant, bar,
barber, pawn_shop, arcade, hotel, gym …) gets a fitting building whose sign shows the POI name
(its own atlas slot) and whose door faces the street near the POI point (`doors()` entry with `poi`).

## Lot frame / plans

`G.buildings.plan(lot)` → `{lot, open, buildings, sides}` (cached per `lot.id`). Lot frame:
x along the frontage, +z towards the street (front edge `z = d/2`); world =
`(cx + lx·cosθ + lz·sinθ, cz − lx·sinθ + lz·cosθ)` with θ = `lot.yaw`. `open` is `'park' | 'plaza' |
'parking' | null`. Each building: `{id, k, type, parts, height, roofRel, roofY, baseY, flatRoof,
door {x, z}, poi, style, lot, x, z, yaw, radius, p {...typology flags}}`; a part is a box
`{x0, z0, x1, z1, y0, y1}` (lot frame, metres above `lot.y`) with `fac` (facade id, −1 plain),
`roof` (`flat | gable | hip | saw | vault`), `roofH`, `parapet`, `kind` (`main | podium | tier |
crown | spire | core | upper | skeleton …`). Building ids are `lot.id·16 + k`. Parts always lie
inside the lot (and so never on roads or sidewalks).

Typologies (by district style × zone × wealth × density × lot size): `tower` / `hotel` (podium
shops, setbacks, crown: helipad / spire / lit band + mast / slanted), `office`, `zakkyo` (narrow
mixed-use with stacked vertical neon), `apartment` (balconies, laundry, cores), `danchi` (numbered
slab blocks), `shophouse(_flat)`, `machiya`, `kura`, `ryokan`, `house` (tiled roofs, garden
walls, carports), `villa`, `warehouse` (cladding, docks, truck apron, fences, containers),
`factory` (saw-tooth, tanks, chimney, office annex), `garage` (parking structure), `school`,
`resort`, `adobe`, `farmhouse` / `barn` / `greenhouse`, `construction` (frame + tower crane).
District styles come from `districtStyle(district)` (id / name / style / type keywords):
downtown, neon, residential, hills, oldtown, industrial, port, beach, campus, airport, fishing,
onsen, desert, village, rural.

## Public API

```
G.buildings.at(x, z)              → building | null   (any lot, loaded or not; fast: lot lookup + part test)
                                     {id, lot, type, height, roofY, flatRoof, x, z, yaw, poi, parts, ...}
G.buildings.inChunk(chunk | cx, cz) → [building]      planned buildings of the chunk's lots (shared array)
G.buildings.plan(lot)             → plan (see above)
G.buildings.randomRoof(near?, radius = 500, rng?) → {x, y, z, building} | null
                                     centre of the highest flat walkable part (≥ 40 m²; helipads count);
                                     the centre of every cluttered roof is kept free
G.buildings.doors(chunk | cx, cz) → [{x, y, z, yaw, poi, building}]   LOD0 chunks only (else [])
G.buildings.glassPanes(chunk | cx, cz) → [{x, y, z, w, h, nx, nz, broken, building, key}]  LOD0 only
G.buildings.breakGlass(paneOrPoint, info?) → boolean  (a point breaks the nearest pane within 1.5 m)
G.buildings.parkingSpots(chunk | cx, cz) → [{x, y, z, yaw, kind: 'lot', segment: null, lot}]  open parking lots, LOD0 only
G.buildings.setDistrictLights(id, on) → boolean   power cut (we_sky 停電): `on === false` turns the
                                     windows, shop interiors, signs and neon of every LOD0 / LOD1 chunk
                                     whose centre lies in district `id` dark (unlit twin materials, now
                                     and for chunks loaded later) and drops their street spill; `true`
                                     restores. debug:resetState restores every district. The far
                                     skyline stays lit.
G.buildings.districtLightsOn(id) → false while the district's lights are cut
G.buildings.stats()               → {plans, built, chunks0, chunks1, meshes, colliders, farMeshes, farReady,
                                     lights, atlasReady, broken, spill, darkChunks, darkDistricts}
                                     (also G.debug.register('buildings'))
G.buildings.farReady, .atlas (SignAtlas), .count, .brokenCount, .LANDMARK_POI_TYPES
```

`chunk` arguments accept a chunk object (`{cx, cz}`) or two numbers.

## Glass, damage, events

Shop windows / lobby glass are individual panes inside the merged atlas mesh. There is no
`G.destruction.registerGlass` in the contract, so panes are exposed via `glassPanes()` and broken
by this module:

* listens `explosion` (panes within 1.6 × radius, ≤ 25 per blast) and `vehicle:collision`
  (speed ≥ 5 m/s or impulse > 4000 → nearest pane within 1.4 m of the contact point);
* building colliders carry a shared entity per building: `{type: 'structure', name, building,
  pos, radius, material: 'concrete', takeDamage(amount, info), onBreak(info)}`; `takeDamage` /
  `onBreak` with `info.point` break the nearest pane of that building (bullets through shop
  windows). The structure itself never takes damage.
* a break collapses the pane's vertices, emits particles `'glass'`, sound `'glass_break'`,
  `stimulus {kind: 'vandalism', pos, radius, source}` and `prop:break {prop: pane, pos, info}`.
  Broken panes stay broken for the session (rebuilt chunks keep them broken).

## LOD / rendering

| LOD | content | draw calls |
|---|---|---|
| 0 (chunk LOD0) | full detail merged by material: ≤ 4 facade materials (module-owned clones of `G.materials.get('facade_*', {vertexColors: true})` that follow the shared originals' night emissive and add per-window occupancy), struct (concrete), tile roofs, corrugated metal (tiny tile / metal buckets fold into struct), one atlas mesh for shop glass + signs + neon (`aGlow` 2 / 0 / 1) | ≤ 8 per chunk |
| 1 (chunk LOD1) | shells: walls, parapets, pitched / saw / vault roofs, shop bands, procedural windows | 1 per chunk |
| ≥ 2 | nothing per chunk — the far skyline covers it | 0 |
| far | whole-island skyline built once at `start()` (`G.jobs`): the group `'buildings:far'` holds one BatchedMesh with one piece per chunk, each frustum-culled on its own; `setMask(chunk)` hides that chunk's piece (`setVisibleAt`) while it shows LOD0 / LOD1 (no double drawing, no gaps) | 1 |
| lights | aircraft warning lights on structures ≥ 60 m and on crane jibs; one `THREE.Points`, blinking, night only | 1 |

Facade UVs are in metres from the texture meta (`G.textures.meta(key)` bay / floor sizes); each
building offsets its u by whole bays so neighbours never share a window pattern. Shell window
codes (`aWin.z`): 0–23 facade ids (`FACADE_KEYS` order), 30 plain wall, 31 roof, 32 lit band,
33 shop band. Night: lit-window fraction and warm / cool tint per floor section, HDR neon
(bloom), lit shop interiors, sign back-lighting; driven by `G.materials` night factor.
Lit LOD0 windows are not flat panels: an interior hint per window (ceiling-light gradient, darker
frame / mullion edge, some blinds / curtains, a furniture silhouette near the sill; faded out
where a window is under a few pixels) and a moderate emissive level so they stay below white
after tonemapping; LOD1 shell windows use the same tints × 0.62.

**Street spill** (night): one global additive ground mesh (1 draw call, ≤ 1400 quads) laid on the
pavement / road in front of lit glass, shop fronts, neon and back-lit signs of every loaded LOD0
chunk (≤ 110 sources per chunk; warm for windows, the sign atlas colour for neon), rebuilt when chunks swap; its
opacity follows the night factor. This is what tints night pavements in the shopping / neon
streets; it is dropped for districts with their lights cut.

Generation is time-sliced (≈ 0.6 ms slices inside the chunk generator, deterministic: same
`lot.seed` → same plan, geometry, colliders, doors, panes); everything is disposed on unload or
LOD change. Mobile budget measured by the smoke test: downtown 30–80 building draw calls and
115–290 k building triangles (low … high quality), total ≤ 250 draw calls.

## Physics

Colliders only for chunks inside the physics radius (`setPhysics`, LOD0 only), group `STATIC`:
cuboids for walls / slabs / podiums / roof clutter / fences / containers, convex hulls for
pitched roofs. Roofs are walkable; colliders never leave their lot (no invisible walls on
streets); construction cranes stand inside the site.

## Extension points

* new typology: add a `plan*` in `bld_plan.js` (return `B(type, parts, flags)` via `addB`) and a
  `case` in `detailBuilding` (`bld_detail.js`); LOD1 / far shells work from the parts alone.
* new sign texts: name tables at the top of `bld_atlas.js` (fictional names only).
* `landmarks.js` imports `LANDMARK_POI_TYPES` / `isLandmarkLot` from `bld_shared.js`.
