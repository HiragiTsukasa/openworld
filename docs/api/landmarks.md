# Landmarks — API notes (`G.landmarks`, order 56 / `G.interiors`, order 58)

Stage 1: civic / service / shop buildings with seamless walk-in interiors on the landmark POI lots
that `buildings.js` skips (`LANDMARK_POI_TYPES` in `bld_shared.js`). Stage 2: the great landmarks
and set pieces of 無限島 (airport, harbour, stadium, ferris wheel, shrines / temples, onsen, towers,
military base, prison, dam, ...) plus virtual sites that have no POI (container terminal, wind
turbines, radio telescope, volcano crater, shipwreck, sunken ruins, island jetty, runway lights).
Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/56_landmarks.mjs`
(stage 1) and `tools/smoke.d/57_landmarks2.mjs` (stage 2). Viewers:
`tools/shot.d/lm_view.mjs` (per type: `LM_VIEW=ext|front|top|door|int`, `LM_HOUR` for night,
`LM_HUD=0`, `LM_SORT=area` largest lot first), `tools/shot.d/lm_action.mjs`
(`LM_ACT=crash,shutter,pump,ramp`: car through the konbini front, shutter rolling up, pump
explosion, car up the parking-deck ramp) and `tools/shot.d/lm_play.mjs` (the real chase camera:
walks the player in through the door with simulated input, then stands at the counter).

| file | role |
|---|---|
| `src/world/landmarks.js` | system + chunk provider (`setLOD` / `setPhysics`), materials (interior shading, glow, sign atlas, contact shadows, night light pools), colliders, breakable panes, sliding doors, shutters, pumps, service / display vehicles, clerks, counter `shop` entities, public API |
| `src/world/interiors.js` | interior registry: `at`, `current`, `interior:enter` / `interior:exit`, door / clerk / counter spots, the one real interior light |
| `src/world/lm_types.js` | one **generator** per POI type (stage 1: the 16 types below), footprints, lot finishing (`site`), sign styles |
| `src/world/lm_kit.js` | `SignAtlas`, palettes, interior kit (`room`, `counter`, `shelfUnit` (stocked with goods strips: `goods: kind | [kind per level]`), `fridgeWall` (`bento` option), `clothesRack`, `mannequin`, `fittingBooth`, `chairRow`, `desk`, `displayCase`, `ropeLine`, `bars`, `planter`, `poster`), exterior kit (`massing`, `facadeBox`, `fascia`, `signBoard`, `pylon`, `verticalSign`, `canopy`, `lampPost`, `entranceLight`, `bollards`, `bayLine`, `steps`, `helipadMarking`, `windsock`, `roofKit` — condensers / duct / stair hut / water tank on flat roofs, `avoid` rect; `massing` calls it unless `roofKit: false`), baked shading (`shadeRing`, `shadeEdge`, `shadeWall`, `lightPool`, `lightSpill`) |
| `src/world/lm_goods.js` | `drawGoods(c2d, x, y, w, h, kind, seed)`: painted shelf strips (front view of stocked goods with facings, labels, price rail, shelf shadow) for `snack, box, drink, cup, book, ammo, oil, parts, bento`, `tools` (garage pegboard, front view), `rifles` (wall rack, front view), `arms` (showcase bed seen from above: `displayCase({goods: 'arms'})`) and `slots` (four slot-machine faces per cell) |
| `src/world/lm_decor.js` | lobby decor: `wallDoor`, `noticeBoard`, `wallScreen`, `bench`, `bin`, `hangingSign`, `waterCooler`, `workbench` (garage bench + painted `tools` pegboards + roll cab; `opts.depth` 0.38–0.72 for a narrow bench, the second under-bench box only on benches > 1.9 m), `oilDrums` |
| `src/world/lm_great.js` | stage-2 entry: small set pieces (lighthouse, observatory, radio tower, viewpoint, stunt jump, race start, piers, marinas, boat docks, wind turbine, radio telescope, crater, shipwreck, ruins, island jetty, airfield lights), `virtualPois(W)`, `GREAT_BUILDERS / GREAT_LOTLESS / GREAT_SHELL / GREAT_FAR / ZONE_TYPES`; the ctx contract is documented in its header |
| `src/world/lm_great_civic.js` | ferris wheel park (+ carousel, lucky cat, stalls), stadium, train station, shrine, temple, onsen, farm, lumber mill, dam |
| `src/world/lm_great_big.js` | airport terminal (+ control tower, jet bridges, radar, fuel farm, apron), hangars, container terminal (gantry cranes, stacks, moored ship), military base, prison |
| `src/world/lm_gkit.js` | stage-2 kit: palette `P`, sign styles `ST`, `plinth`, `beacon` (blinking), `lampBox`, `postLamp`, `deck` (piled timber / concrete decks with colliders), `rail`, `sign`, `bench`, `binoculars` (adds the use), `chochin`, `yatai`, `truss`, `tree` |
| `src/world/lm_live.js` | stage-2 runtime: rotating parts (`ctx.anim`: ferris wheel with instanced gondolas, lighthouse / searchlight beams, rotors, radar, dome), interaction points (`ctx.use`), ride / scenic view / blessing, onsen soak + lava hazard, particle emitters (`ctx.fx`), restricted zones |
| `src/world/lm_geom.js` | `Bucket` / `Builder`: lot-frame boxes, walls with openings, cylinders, panels with atlas UVs, per-vertex-alpha quads, `collide()` specs; `FarView` (LOD1 merge) and the dry mode |

## Types (stage 1)

`convenience_store` (konbini: full-height breakable glass front, sliding door, gondola aisles,
fridge wall, counter, soft bollards a car drives over, customer parking), `gun_shop` (barred
window, rack wall, glass counter, showcases, ammo shelves), `clothing_shop` (racks, podium
mannequins, tables, fitting booths), `bank` (colonnade, raised marble lobby, teller windows,
queue ropes, vault door, ATMs, desks), `casino` (neon, marquee bulbs, canopy + red carpet, slot
rows, card tables, cashier), `hospital` (ER canopy, ambulance bay + ambulances, roof helipad,
lobby with reception, waiting rows, gurney), `police_station` (lobby desk, holding cell, duty
desks, cruisers in front bays), `fire_station` (open bays with fire trucks, hose tower),
`gas_station` (canopy with downlights, 2–4 exploding pumps, kiosk shop), `car_dealer` (glass
showroom with display cars on turn plates, outdoor display row), `mod_garage` / `paint_shop`
(shutter bays that roll up on approach, lift, tool wall, office), `parking` (surface lot with
painted bays, fence, booth and lamps; lots ≥ 1100 m² get an upper deck on columns with a
**drive-up ramp** along the front, a landing, parapets, painted deck bays and lamps — the ground
bays are the lot's own `lot.spots`, which also feed `G.roads.parkingSpots`), `helipad` (pad,
lights, windsock, shelter), `taxi_stand` (two-sided pole sign with a lit beacon, bench, and a
yellow hatched stand bay painted on the carriageway beyond the kerb), `bus_stop` (data only:
props builds the shelter, roads paint the stop).

Every building type finishes its whole lot with `site()`: paved slab, block walls on the back and
sides, staff parking behind / beside the building where there is room (sometimes a parked civil
car), and a service corner (dumpsters, condensers, crates). Lotless POIs (helipad, taxi_stand,
bus_stop) use `LOTLESS_SIZE` footprints around the POI point. Everything is deterministic from
`lot.seed` (or a hash of the POI id). No real brands.

## Types (stage 2)

POI-backed: `airport_terminal` (glass hall with wave roof, landside drop-off + parking, airside
apron to the parallel taxiway, three jet bridges at the stands transit parks its airliners on,
control tower with beacon, radar mast, windsock, fuel farm + tankers), `hangar` (open barrel
hangar, aircraft spawned inside / in front), `stadium` (raked bowl with tunnel, roof ring,
floodlight banks, drivable pitch, scoreboard), `ferris_wheel` (大観覧車 ムゲンアイ: 77 m wheel
turning live with 32 lit gondolas, boarding platform with the **乗る** use, ticket booth, carousel,
giant lucky cat, stalls, cherry trees), `train_station` (concourse, platforms with ramps, barrel
shed, parked trains), `shrine` (torii, stairs / sandō, haiden, lanterns, komainu, chōzuya, sacred
tree, ema, **お参り**), `temple` (pagoda, bell house with **鐘をつく**, gate, incense smoke),
`onsen` (ryokan, two steaming rotenburo pools that heal while soaking), `lighthouse` (rotating
beam at night, climb / base jump), `observatory` (turning dome, **望遠鏡** scenic view),
`radio_tower` (red / white lattice, blinking red beacons, ladder platforms at 40 / 80 / 120 m,
base jump), `military_base` (fence, gate, watchtowers with searchlights, barracks, HQ, motor pool
with tank / APC slots, helipad + helicopter, aircraft shelter + jet, radar dome, supply depot),
`prison` (wall with razor wire, gatehouse, towers with searchlights, cell blocks, yard, workshops,
sports field), `dam` (gravity dam with spillway + spray, drivable crest road, gate piers, control
house, binoculars), `farm`, `lumber_mill`, `viewpoint` (deck, rails, coin binoculars, rest),
`stunt_jump` (drivable ramp along the POI yaw, apron, chevrons, signs), `race_start` (arch over the
road, start lamps, grid boxes), `pier` (beach pier with café head and stalls / port pier / fishing
breakwater with harbour light), `marina` (fishing harbour with fish market / yacht marina with
pontoons), `boat_dock` (jetty, floating stage, booth).

Virtual sites (`virtualPois(W)`, ids `lmv_*`, `rec.virtual = true`, deterministic from the world):
`container_port` (reclaimed quay out in the bay north-east of the port, causeway + ramp back to
the beach: gantry cranes, climbable container stacks, moored container ship, trucks; the beach and
shallows west of the causeway stay open for coast tests / boats), `wind_turbine` x6 on the eastern ridge (clearings: low
`G.vegetation.densityAt`), `radio_telescope` on the summit plateau, `crater` (lava lake that
burns, crust, steam / embers / smoke), `shipwreck` and `ruins` on the sea bed, `isle_pier`
(lighthouse island jetty out past the surf), `airfield` x6 (runway edge lights, threshold /
approach lights, PAPI; lamps grow with LOD so the rows read at night from afar). Airfield
lighting burns day and night (always-on glow: bright points on dark posts against the pale
concrete by day, amber caution-zone edge lights on the end pieces); the approach light bars
stand beyond the threshold (off the runway) and the PAPI 60 m in from it, facing the approach.

## Stage 2 build contract (ctx additions)

- `ctx.lod` 0 / 1 / 2 (LOD2 = `'far2'` silhouettes up to ~4.5 km for `GREAT_FAR` types, <= 2 draws).
- `ctx.anim({kind, x, y, z, yaw, axis, speed, phase, build(B, lod), gondola?, farLive?})` — a
  rotating part: live meshes at LOD0, baked static into the shell at LOD1 / LOD2 (`farLive`
  parts, the lighthouse beam, keep turning on the LOD1 shell). Kinds in use: `ferris`, `spin`,
  `beam` (`len, r0, r1, rgb, single, tilt`; additive, no fog, night only), `rotor`, `dish`,
  `radar`, `dome`.
- `ctx.use({kind, x, y, z, yaw, label, to?})` — interaction point (entity type `structure`,
  `getInteractions`): `ride`, `pray`, `bell`, `binoculars`, `scope`, `climb` / `down` (teleport
  to `to`), `jump` (base jump; gives a parachute when the inventory has the item).
- `ctx.vehicle(ids, x, y, z, yaw, kind)` — spawn slot (`y` NaN = ground); spawned through
  `G.vehicles.spawn` within 130 m while `spawnVehicles` is on.
- `ctx.fx({preset, x, y, z, rate, scale, range, night})` — particle emitter (`G.particles`),
  started / stopped by camera distance at LOD0.
- `ctx.soak(x0, z0, x1, z1, y)` (heals 6 hp/s), `ctx.hazard(...)` (lava: 18 dmg / 0.5 s, may ignite).
- `ctx.terrainY(lx, lz, water?)`, `ctx.spot(kind, x, y, z, yaw)`, `ctx.sign`, `ctx.facade` as stage 1.
- Records with a half-diagonal > 90 m (`big`) manage their own colliders by player distance
  (on within footprint radius + 110 m, off beyond + 130 m, checked every frame so the collider
  set right after a teleport is deterministic) instead of the chunk's `setPhysics`.

## Build pipeline / LOD / budgets

- A type builder is a `function*`: it `yield`s at section boundaries and the chunk provider runs
  it inside the chunk job, so a landmark never costs more than a few ms per slice
  (`stats().worstMs`, per type in `stats().byType` = `{n, ms, worst, worstStep}`; the smoke
  asserts < 40 ms on the test machine). Slices that rasterise a new atlas cell (first use of a
  sign text / goods strip, cached afterwards) are timed apart in `stats().worstSignMs`.
- `buildItem(rec, buckets, mode)` — `'full'` (LOD0: exterior + interior + spots + dynamic parts),
  `'far'` (LOD1: every non-facade bucket is merged through `FarView` into the one sign-atlas
  material with flat tints → 1 draw per far chunk, plus the shared `fac:*` facade materials;
  only for `SHELL_TYPES`, which leaves out parking / helipad / stands), `'dry'` (no geometry, no
  atlas cells: spots + collider specs only → `spots()` before the chunk exists).
- LOD0 buckets, one merged mesh each per chunk: `asphalt, concrete, tiles, plaster, brick,
  metal_painted, roof_flat, corrugated, glass, mark, sign, fac:<key>` and interior `int_floor,
  int_wall, int_furn, int_print` (sign-atlas texture with the interior shading: goods strips),
  `int_screen` (sign-atlas texture that glows by day and night: slot screens), `int_glow`,
  `int_shade` (soft contact shadows / AO, alpha quads) plus `ext_pool` (additive night light
  pools, hidden by day). `int_furn` / `int_print` / `int_screen` / `int_shade` meshes are hidden
  beyond 125 m (`cullInteriors`, 0.3 s cadence).
- Goods: `ctx.goods(kind, variant)` → atlas cell (`SignAtlas.goods`, 3 variants per kind,
  reference counted like signs). A shelf level is one strip quad per ~0.9 m and side in front of
  a dark stock block — far fewer triangles than a box per product.
- Physics follows the chunk `setPhysics`; door / shutter colliders are created and removed live
  while the chunk has physics. Collider specs are lot-frame cuboids `{x, y, z, hx, hy, hz, yaw}`
  (`B.collide`); extras: `soft` (stops characters, vehicles plough through), `pump` (index),
  `tiltZ` (radians about the lot-frame z axis — ramps).
- Painted stripes (`B.line` / `rectOutline` / `K.bayLine`, bucket `mark`) always face up whatever
  way the line runs; `ctx.groundY(lx, lz)` / `ctx.surface(lx, lz)` give the real ground height
  (+ 5 cm) and ground cover outside the lot (kerb finding, light pools on the sidewalk).
- Signs: one 2048² `SignAtlas` (126 horizontal + 25 vertical cells, half size at low quality).
  Cells are reference counted per built item (`atlas.retain / release`); when the atlas is full
  the oldest cell no built landmark uses is redrawn for the new text, so a long session across
  the island never ends up with blank signs (`stats().atlasCells / atlasFree / atlasRecycled`,
  `G.landmarks.atlas`). Once the atlas is on the GPU, cells drawn later go up one by one
  (`texSubImage2D`) instead of re-sending the whole canvas: at most 32 cells per frame, the rest
  stay queued for the next frames (no full upload), and the mip chain is regenerated at most
  once per frame however often `flush()` runs (chunk builds flush as they go). A full upload only
  happens while the texture is not on the GPU yet. `stats().atlasUploads = {full, cells, mips,
  mipsMaxFrame, deferred, queued}` (56_landmarks: 80 cells in one frame → ≤ 32 up, queue drains,
  `mipsMaxFrame` ≤ 1).
- Sign glow at night: light-box cells (lit, non-neon) get a capped emission (near-white texels
  low, coloured texels with a hue-preserving cap) so night exposure and bloom keep the lettering
  readable; neon cells (`style.base === 'neon'`, flagged through vertex glow 1.5) keep the full
  `tune.signNight` boost.
- Lighting without real lights: interiors use a shader model (outdoor ambient / sun scaled down,
  a shaped emissive fill), ceiling lamps are HDR emissive, signs glow by `G.sky.nightFactor`,
  fronts throw baked light pools / spill onto the forecourt at night. One real `PointLight`
  (always in the scene, intensity 0 when idle — no shader recompiles) follows the interior the
  player is in, or the nearest closed interior within 30 m.
- Night lamps in far shells: post lamps in a LOD1 / LOD2 shell (`!ctx.detail`, which is what
  q=low shows past 160 m) still emit their lantern box, and the park ring / gate pillars of the
  ferris wheel, shrine lanterns, pagoda doorway, temple gate lanterns + bell lamp and stadium
  perimeter posts are emitted in both LODs, so a site keeps its night silhouette when the shell
  swaps in (57_landmarks2 checks far lamps ≥ half of near at q=low). Every `lampBox` /
  `chochin` counts into the item's `lit`.
- Garage workbench: the bench goes on the side wall when the gap beside the bay is ≥ 0.75 m;
  gaps under 1.2 m get a short 1.6 m bench of depth `min(0.45, gap − 0.33)` (no roll cab), wider
  gaps the full 2.4 m bench + cab.
- `G.landmarks.tune` — live look knobs: `fillDay / fillNight`, `ambDay / ambNight`, `dirDay /
  dirNight` (interior), `signDay / signNight` (0.08 / 2.0), `glowDay / glowNight`, `poolNight`.

## `G.landmarks`

- `list` — every record `{poi, lot, type, name, cx, cz, y, yaw, w, d, lotless, seed, key, item, spots}`.
- `get(poiOrId)` → `{poi, type, name, lot, bounds {cx, cz, y, yaw, w, d}, spots, built, lod (-1 | 0 | 1), lit, interiors [ids]}` | null
  (`lit` = lamp boxes in the built item at its current LOD).
- `lighting` → `{night, glowBase, glowNight, poolK, pools, lit, lit0, lit1}` — night glow state
  for checks: sky night factor, landmark glow uniforms (base / night gain), light-pool gain,
  chunks whose `ext_pool` mesh is visible, and lamp counts over built items (total / LOD0 / LOD1+).
- `spots(poiOrId)` → `{door, clerk, counter, bay, pump, helipad, wait, deck, browse}` world spots
  `{x, y, z, yaw, kind}` (lists per kind). Computed by a dry run when the chunk is not built,
  cached per POI; `spots(type)` → `[{poi, spots}]` for every POI of a type.
  `door` stands 1.4 m outside the entrance facing in; `clerk` behind the counter facing the
  customer; `counter` the customer's side; `bay` the garage / fire bays; `pump` each pump island;
  `helipad` the pad centre (hospital roof / pad); `wait` taxi / bus waiting spot; `deck` every
  painted bay on a parking deck (`y` = deck surface, 3.9 m above the lot); `browse` where a
  customer stands looking at goods (aisles, fridge, racks, showcases, slot machines, bank queue /
  ATMs, hospital reception, a dealer display car, the kiosk fridge).
- `at(x, z)` → record whose lot contains the point | null. `nearest(x, z, type?, maxR?)` → record | null.
- `breakGlass(point, info?)` → true when a pane / door within 1.6 m shattered. Panes, pumps and
  the building are `structure` entities with `takeDamage(amount, info)` / `onBreak(info)`, which
  is how `G.destruction.break(entity, info)`, bullets and explosions reach them.
- `serviceAt(pos | x, z | x, y, z)` → `{poi, type, kind: 'mod' | 'paint' | 'fuel', spot, index}` | null
  (vehicle service point of a built landmark at a position); `service` → the one the player's
  vehicle stands on right now `{…, vehicle, entity}` | null. See *Economy / NPC hooks*.
- `explodePump(poiOrId, index = 0)` → true. Pumps also blow up on hard vehicle impact
  (`onContact`, impulse > `PUMP_IMPULSE` or speed > 9 m/s), fire or explosion damage; neighbours
  chain. Emits `explosion`, `prop:break` and a stimulus; effects through `G.fx` / `G.fire`.
- Broken panes / doors / pumps stay broken across chunk reloads and are repaired after 300 s of
  game time (`REPAIR_AFTER`) the next time the chunk is rebuilt. `reset()` forgets all damage and
  rebuilds (tests, new game).
- `doorState(poiOrId)` → `[{open 0..1, broken, x, y, z, hasCollider}]`; `shutterState(poiOrId)` →
  `[{open, x, y, z, hasCollider}]`; `panes(poiOrId)` → `[{x, y, z, w, h, broken}]`;
  `pumps(poiOrId)` → `[{x, y, z, broken}]`; `vehiclesOf(poiOrId)` → live spawned vehicles.
- Glass: a shattered pane / glass door emits `prop:break {prop: {x, y, z, w, h, nx, nz, pos, poi,
  landmark, entity}, kind: 'glass', pos, info}` — a plain pane descriptor (no `type`, no
  `material`, `n` = the side the shards fall to), so `G.destruction` adds shards, glints, a glass
  decal and the shop alarm. Bullets reach panes through their colliders (`structure` entities).
- `stats()` → counters (`built0`, `built1`, `meshes`, `colliders` (live), `collidersMade`,
  `panes`, `broken`, `pumpsBlown`, `vehicles` (spawned total), `liveVehicles`, `clerks`,
  `doors`, `shutters`, `interiors`, `active`, `tris`, `dyn`, `buildMs`, `worstMs`, `worstSignMs`, `customers`, `byType`,
  `records`, `atlasCells`, `atlasFree`, `atlasRecycled`, `atlasUploads`, `brokenPanes`); also `G.debug.landmarks()`.
- Stage 2:
  - `restrictedZones` → `[{id, poi, type, kind ('military' | 'prison'), name, level (4 / 2),
    cx, cz, yaw, w, d, y0, y1, contains(x, z, y?), polygon() → [{x, z}] x4}]` (lot + margin);
    `inRestricted(x, z, y?)` → zone | null. For police (wanted level on entry) and map overlays.
  - `uses(poiOrId)` → `[{kind, x, y, z, yaw, label}]` of a built landmark; `use(poiOrId, kind,
    index = 0)` runs one as if pressed (tests / missions).
  - `riding` → `{poi, index, y, maxY, startY, t}` while in a ferris-wheel gondola | null;
    `stopRide()`. Event `landmark:ride {poi, on}`.
  - `scenic` → `{poi, kind}` while the binocular / telescope view is up (camera rig `free` mode)
    | null; `stopScenic()`.
  - `blessed` → true for 600 s of game time after お参り / the temple bell (full health +
    armour); event `landmark:blessing {poi, kind, until}`; stats `shrineVisits` / `templeBells`.
  - `anims(poiOrId)` → `[{kind, angle}]`; `colliderSpecs(poiOrId)` → lot-frame collider specs.
  - spots per type (see the generators): e.g. `gate` (airport stands, base / prison gates),
    `grid` (race start), `approach` / `lip` (stunt ramps), `pool` (onsen), `jetty`, `helipad`,
    `motorpool`, `hq`, `yard`, `cells`, `crest`, `spillway`, `telescope`, `top`, `door`,
    `runway`, `threshold`, `lava`, `dish`, `quay`, `stacks`, `ship`, `causeway`.
  - `stats()` adds `anims`, `uses`, `rides`, `prays`, `scenics`, `zones`, `built2`.
- flags: `spawnClerks`, `spawnCustomers`, `spawnVehicles` — all default **false** under
  `?test=1` so other scenarios see a deterministic world; scenarios / shot scripts switch them on.

Behaviour: sliding doors open for the player (on foot) / NPCs within 2.4 m, colliders lift at 40 %
open; a vehicle through a closed door breaks it. Garage shutters roll up for any vehicle within
14 m in front of the bay (or the player within 5 m) and close again. Panes are STATIC colliders
that exclude vehicles plus a SENSOR↔VEHICLE trigger: a car passes through and shatters the glass.
Service vehicles (ambulance, cruiser, fire truck), dealer display cars and parked civil cars are
spawned through `G.vehicles.spawn(..., {parked, locked})` when the player is near and despawned
when far / on unload.

## `G.interiors`

Registry of walk-in interiors (landmarks registers one per room: `{id, poi, type, name, open,
frame, bounds (lot frame), light, door, clerk, counter, preset}`).

- `at(pos | x, z, y?)` / `inside(pos)` → interior definition | null (allocation-free).
- `current` — the interior the player is in; `isIndoors`. Events `interior:enter` /
  `interior:exit` with `{poi, interior}`.
- `forPoi(poiOrId)` → definitions (empty when the chunk is not built); `spots(poiOrId)` →
  `G.landmarks.spots`.
- `clerkSpot(poiOrId)` / `counterSpot(poiOrId)` / `doorSpot(poiOrId)` → `{x, y, z, yaw}` | null
  (from the built interior, else computed by the dry run).
- `register(def)` / `unregister(id)` for other modules' interiors; `defs`, `list`.
- `lightDay` 26 / `lightNight` 40 — intensity of the shared interior light.

## Economy / NPC hooks

- While the player is inside an interior with a counter, one `shop` entity stands at the
  customer's side of that counter (`type: 'shop'`, `poi`, `landmark`, `interior`, `shopLabel`;
  added on `interior:enter`, removed on `interior:exit`), so the built-in interaction shows
  the label (「買い物をする」「武器を見る」「窓口を利用する」…) → `G.shops.open(poi)`. The economy
  module owns the catalogue per `poi.type`: `convenience_store`, `gun_shop`, `clothing_shop`,
  `bank`, `casino`, `hospital`, `police_station`, `gas_station`, `car_dealer`, `mod_garage`,
  `paint_shop` (`G.shops.register({type, name, items, onBuy})`; use `G.ui.listPanel` /
  `preview3D` / `hint` for the panel). `entity.interior.clerkNpc` is the shopkeeper when spawned.
- **Vehicle service points** — garage bays (`mod_garage` → kind `mod`, `paint_shop` → `paint`,
  within 3.4 m of `spots(poi).bay[i]`) and working fuel pumps (`gas_station` → `fuel`, within
  4.6 m of `spots(poi).pump[i]`). While the player's vehicle stands on one (speed < 7 m/s):
  event `service:enter {poi, type, kind, spot, index, vehicle}` (payload object reused), one
  `shop` entity at the spot (`service`, `spot`, `index`, `vehicle`, `shopLabel`
  「カスタムする」「塗装する」「給油する」) whose interaction emits `service:use {poi, type, kind,
  service, spot, index, vehicle}` and calls `G.shops.open(poi, thatPayload)`; `service:exit` when
  the vehicle leaves / the chunk unloads. Poll with `G.landmarks.service` / `serviceAt(pos)`.
  Also: `shutterState`, `vehiclesOf(dealerPoi)` (display cars, `kind: 'display'`).
- Customers: when the player comes within 45 m, 1–3 browsing NPCs per shop type
  (`G.npcs.spawn({pos: browseSpot, yaw, behavior: 'idle', persistent: true})`, random spots / looks
  per visit; `npc.isCustomer`, `npc.shopAt = poi`), despawned beyond 80 m / on unload.
- Shopkeepers: `G.npcs.spawn({pos: clerkSpot, yaw, preset, behavior: 'idle', persistent: true})`
  per interior when the player is within 55 m, despawned beyond 90 m / on unload (`clerks` stat;
  `npc.isClerk`, `npc.workplace = poi`). Presets used: `clerk` (shops, casino, kiosk, dealer),
  `business_f` (bank), `medic` (hospital), `police` (station), `worker` (garages).
- Missions: `G.landmarks.spots('bank')[i].spots.door`, `nearest(x, z, 'gas_station')`,
  `explodePump`, `doorState` / `panes` (heists: break-in detection), `helipad` spots.

## Known limits / needs

- Camera pull-in, rain / weather cut-off and the minimap label indoors are for the camera rig,
  weather and UI modules: consume `G.interiors.current` / `isIndoors` / `interior:enter` /
  `interior:exit` (the chase camera already works indoors through its collision probe).
- `pois.js` maps `helipad` lots to the `parking` zone, so traffic may park cars on helipad lots.
- `G.roads.parkingSpots` indexes `lot.spots` at init: parked traffic uses the ground bays under a
  deck (3.4 m clearance); the deck bays are only exposed through `spots(poi).deck`.
- Runway west approach (x 2800–2912, z 1405–1428): not a landmark — `res_east` commercial shop
  lots 13183 (2912 / 1417) and 14666 (2799 / 1413) built by the buildings module; the airport
  clear zone belongs to `lots.js` / `buildings.js` (not changed by stage 2).
- Vegetation keeps clear of POI sites by a fixed radius per type (`veg_place.js SITE_R`) and does
  not know the virtual sites or lotless footprints (shrine / temple on hills, crater floor, wind
  turbine pads): trees can stand in the lava lake or beside the turbine towers. Veg could skip
  `G.landmarks.at(x, z)` / the `list` footprints (`cx, cz, w, d, yaw`).
- Boat lanes do not know the container quay / moored ship / piers (only their colliders stop boats).
- The ride is free; economy may charge 500 yen on `landmark:ride {on: true}` if wanted.
- Small exterior props drawn with the interior furniture material (shop awnings, the casino
  carpet) disappear with the interiors beyond 125 m.
- Airport terminal: transit parks airliners 254 m off the runway centreline (stands owned by
  transit — `airportStandOffsets` in src/entities/trf_air.js; lm_great_big.js mirrors the numbers);
  the terminal derives its airside facade from the same formula (nose + 1.5 m) and places the jet
  bridges beside the noses — keep the two in sync if either changes.
