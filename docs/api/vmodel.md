# vmodel — vehicle definitions + vehicle models

Files: `src/entities/vehicles/defs.js` (data), `models.js` (dispatcher, `G.vehicleModels`, order 61),
`models_road.js` (every car / truck / bus / two-wheeler + trailer), `models_special.js` (special
dispatcher) with `models_boats.js`, `models_air.js`, `models_armor.js`, `models_future.js` and their
shared helpers / per-instance extras `models_special_kit.js`; `modelkit.js` (Kit, atlas,
materials, instancing; plus a legacy blueprint API no longer used by vmodel).
Source JSDoc is the ground truth. Smoke: `tools/smoke.d/25_vmodel.mjs` (shot `shots/vmodel-lineup.png`).

## Definitions (`defs.js`)

`VEHICLE_DEFS[id]` per ARCHITECTURE §10.1 plus: `maker`, `model`, `body` (builder key),
`dims.{…, overhangF}`, `axles:[{z, track, r, w, steer (1 / −1 rear steer / 0), drive, dual}]`,
`wheelCount` (wheel units = `model.wheels.length`; a dual pair counts once), `tyreCount`,
`seats:[{x, y, z, role, h}]` (`y` = character root, `h` = cushion height), `engine`, `gears`,
`power`, `spawn:{traffic, parked, night}`, `colors` (palette), `livery` (`{c2, c3}` for service
vehicles), `flags` (`body`, `emergency`, `siren`, `taxi`, `ride`, `trailer`, `fifthWheel`, `kingpinZ`, `ladder`, `forks` …).

Exports: `VEHICLE_DEFS`, `VEHICLE_IDS` (drivable), `ROAD_IDS`, `EXTRA_IDS` (`trailer`),
`VEHICLE_CLASSES`, `ROAD_CLASSES`, `PALETTES`, `vehicleColor(def, seed)`,
`spawnWeight(def, {district, hour, purpose, classes})`, `pickVehicleId(random, ctx)`,
`vehicleInputContext(def)`, `vehicleControllerName(def)`.

## `G.vehicleModels`

| member | |
|---|---|
| `create(id, {color, color2, color3, seed, lod})` / `createVehicleModel` | model (below); unknown string id → `sedan` + one warning per id; a missing / non-string id (a bad save record) → `sedan` with one `G.debug.log` line, no warning |
| `defs`, `ids`, `roadIds`, `extraIds` | data |
| `pickId(random, ctx)`, `spawnWeight(def, ctx)` | ambient spawning |
| `prewarm(ids?, lods?)` | builds blueprints in `G.jobs` (auto at boot outside test mode) |
| `stats(id, lod)` | `{tris, glowTris, drawCalls}` of a road blueprint |
| `lineup(ids \| null, {cols, lod, lights})` | grid group of models (`null` disposes) |

Debug: `G.debug.showVehicle(id, {yaw, pitch, lod, lights, brake, siren, interior, doors, joints:{name: v}, damage, damageZone, dirt, distance})`,
`G.debug.vehicleLineup(ids?, opts)`.

Open (rel-final-ui item 13): some caller passes `createVehicleModel(undefined)` on つづきから; it
was not found. `G.vehicles.spawn` passes `def.id` (every def has one), and economy garage records
are already dropped on load when their id has no def (eco_property.js `load`). Left to check:
the sbx_app.js previews (`vehicleGhost(id)`, catalog `it.id`), which do not check the id. Their
owner should validate ids on load. Until then the sedan fallback above hides it.

Blueprints are cached per `(id, lod)`; an instance owns a skeleton, its materials and (once
damaged) deformed geometry copies. Cached create ≈ 0.1 ms (desktop).

## Model

```
{ group, def, lod, seed, color, burnt, info:{tris, drawCalls},
  wheels:[{pivot, spin, tyre, radius, width, pos:{x,y,z}, front, left, steer}],
  doors:[{name, pivot, open (0..1 accessor), side 'left'|'right', kind, seat}],
  joints:{name: {open, pivot, kind}},   // doors + bonnet, boot, hatch, tailgate, ladder, ladderExt,
                                        // turret, boom, hopper, rollDoor, forks, mast
  parts:{body, glass[], detail, lights, glow, <bone names>, <anchors>},
  seats:[{pos: Vector3, role}], exhausts, headlightPos, taillightPos, sirenPos, enginePos,
  colliders:[{shape:'box', half:[x,y,z], offset:[x,y,z]}], panes, paneNames,
  setLights(state), setDamage(zone, amount), setColor(hex, hex2?, hex3?), setDirt(v),
  breakGlass(which?, stage?), popTire(i), repairTires(), setJoint(name, v), takeLoose(), dispose() }
```

- Model space: +Z forward, +X = vehicle LEFT, origin on the ground at the footprint centre. RHD:
  the driver sits at x < 0. Wheel pivots rotate in y (steer), `spin` in x (roll), `tyre` scales
  when popped.
- `setLights({head, tail, brake, reverse, indL, indR, siren, interior, high})` merges; `indL`,
  `indR`, `siren` take `true` or a phase number (blink pattern). Head lamps add fake cones / road
  pools (one extra additive draw only while lit). The road pool is a beam footprint ~13–15 m long
  that starts just ahead of the nose, widens and fades with distance (`HEAD_POOL` 0.42 in
  `models_road.js`, tuned to the night levels: visible on asphalt at 22:00 at q=low and q=high);
  the glow mesh is polygon-offset so the pool does not z-fight the road.
- `setDamage(zone, a)` — `'front'|'rear'|'left'|'right'|'roof'|'all'`, absolute 0..1: crumples the
  body (LOD0), scratches / darkens paint, cracks then removes glass, hangs then drops bumpers, pops
  the bonnet. `'all'` ≥ 0.95 = burnt wreck (`model.burnt`); `'all'` 0 repairs (not tyres).
- Parts that break off (LOD0): a bumper past 0.85 of its zone, the bonnet past 0.96 front, one
  front door per side past 0.96 left / right. The skinned copy collapses into its pivot and
  `takeLoose()` → `THREE.Mesh[] | null` hands out a standalone twin once: world transform of the
  part as it sat on the car, geometry centred on the part (own geometry — the taker disposes
  `mesh.geometry`; shared `vmodel:loose` vertex-colour material + the detail atlas material),
  `userData.loose = {name, zone}`. A part drops once until its zone falls below half the
  threshold or the model is repaired (`setDamage('all', 0)` puts everything back). The vehicle
  runtime forwards the meshes as `vehicle:detach` (vphys.md); a model nobody asks just keeps the
  part hidden, so previews and line-ups need nothing.
- `breakGlass(which, stage)` — `'all'` | pane index | pane name (`windscreen`, `rear`, `sideFL` …) |
  zone; stage 0 intact, 1 cracked, 2 gone (default: advance one stage).
- Bikes: anchors `handlebarL/R`, `footPegL/R` (on the steering `fork` bone / body); bones `fork`,
  `steer` follow the front wheel's steer angle.
- Bones / anchors usable by other modules: `steer` (steering wheel), `fork`, `bumperFront`,
  `bumperRear`, `bonnet`, `boot`, `hatch`, door bones `door{F|R|S|B}{L|R}`.

- Underbody (LOD0, every `carBody` vehicle: cars, vans, buses, truck / pickup cabs): a floor pan
  (swatch `chassis`) with a centre tunnel, sill rails, axle beams, engine sump + gearbox (front,
  or rear for buses / mid-engined cars), drive shaft + differential (rwd / awd), exhaust line with
  silencer, fuel tank — or a battery pack for electric drives. All `minor` detail-slot boxes just
  under the sill plane, so a vehicle on its side or roof shows a chassis instead of the inside of
  the shell. `st.underbody: false` skips it.

## Budgets (checked by the smoke scenario)

LOD0: 3–4 draw calls (paint, detail, glass, lights; +1 glow at night), ≤ 5.6k tris for cars,
≤ 7k for buses / trucks (actual 4.3–5.4k with the underbody, limo 5.8k, bus 6.5k). LOD1: one draw call, ≤ 950 tris, ~600 average.
Paint, glass and lamps are skinned (one skeleton); LOD1 is a single static mesh with tones and
lamp channels in vertex attributes.

## Kit (`modelkit.js`) — for builders

`new Kit(def, lod)`: `bone(name, parent, pos, rot)`, `joint(name, bone, kind, {side, dir, max, len,
door, seat})` (kinds `hinge slide lift scissor raise extend yaw roll`), `anchor`, `link`,
`collider`, primitives `box rbox cyl tube quad prism lathe torus` on slots `paint | detail | glass |
light | glow` with `{at, rot, scale, mirror, bone, tone | sw | rect, lid, col, pane, minor, only0}`,
`loft(spec)` (cross-section body shell with rules), `wheel(o)`, `glowCone(at, len, r0, r1, col,
alpha, lid, pitch)` (`pitch` > 0 dips the beam towards the road — it used to tilt it up),
`glowPool(at, w, l, col, alpha, lid, beam?)` (flat ground disc; with `beam` a head-lamp footprint
whose far end is raised by `beam` m to follow a crowned road), `finish()`;
`instantiateKit(blueprint, opts)`. Atlas: `atlas()` (1024×2048 canvas, swatches `SW`, lenses,
rims, treads, plates, grilles, decals). `wheel({…, parent})` hangs a wheel from another bone
(retracting gear). At LOD1 primitive segment counts are capped. Blueprint hooks used by the
special models: `bp.extraLights` (extra `setLights` keys), `bp.lightHook(lights, uL, model)`
(recomputes lamp channels, returns "extra glow on"), `model.lampUniforms` (per-instance `uL[16]`).
Legacy API (unused by vmodel, kept for compatibility): `newBlueprint, instantiate, sideProfile,
topProfile, box, cyl, ellipsoid, addWheel, boxCollider, merge, KIT_MATERIALS`.

## Special vehicles (boats, aircraft, armour, future craft)

Built on the same Kit (one skeleton; paint / detail / glass / light meshes + glow at night) and
picked by `def.flags.body`: `speedboat jetski fishing yacht` (boats), `heli` (helicopter,
police_heli, news_heli), `prop` (prop_plane, seaplane via `flags.floats`), `jet`, `tank`, `apc`,
`hover` (hover_car), `ufo`. Everything in the Model section above applies (setLights / setDamage /
breakGlass / setJoint / dispose, colliders, seats, doors …). Extras per instance:

```
{ waterline, buoyancyPoints: Vector3[] (also parts.buoyancyPoints), thrusters: Vector3[],
  muzzle: [x,y,z] (armed vehicles, model space at rest), gearDown, blur: {spinner: 0..1}, tracks: {left, right},
  setGear(down 0..1), setSurfaces({aileron, elevator, rudder, flaps} −1..1),
  setInputs({steer, throttle, pitch, roll, yaw} −1..1), setSpin(name | 'all', rad/s | null),
  setTracks(leftMetres, rightMetres), setBeam(on) }
```

- **Animator**: an object at the front of `model.group` runs once per rendered frame (scene-graph
  matrix update). It measures each spinner bone's rotation per frame (the controllers keep setting
  `parts.rotor.rotation.y`, `parts.tailRotor.rotation.x`, `parts.propeller.rotation.z`); above
  ~0.1 rad/frame the blades fade into a textured blur disc (`parts.blur`, one extra skinned draw
  only while spinning, blades hidden above 55 %). `setSpin(name, rate)` spins a part on its own
  (showroom / parked engines). Tread UVs scroll from `setTracks` or from the group's own world
  motion (forward + yaw × half track). Controls: `setInputs`, else the owning vehicle's
  `controls` (`G.vehicles.list[i].model === model`) when present; steer → helm wheels / outboards /
  rudders / handlebars / nozzles, pitch → cyclic, roll → yokes, and roll / pitch / yaw → ailerons /
  elevator / rudder (unless `setSurfaces` was called within 0.5 s).
- **Lamps** (`setLights` keys on top of the road ones): `nav` (steady red left / green right /
  white tail; on with head / tail / a running engine), `beacon` (red flashing anti-collision,
  automatic while the engine runs), `strobe` (white double flash, automatic), `search`
  (searchlight / landing beam), `beam` (UFO tractor beam, same channel; `setBeam`), `glow`
  (hover pads / UFO ring: number 0..1 or automatic pulse). Head = landing / docking lights, tail =
  stern / tail light (aircraft and boats have no brake lamps). Siren channels on police_heli.
- **Damage**: `setDamage('all', 1)` (burnt) also applies the wreck pose (rotor blades droop, tail
  rotor gone, propeller bent, turret knocked askew, barrel drooping, hatch / ramp open) and darkens
  the treads; repairing restores it.
- **Seats** follow the usual convention (`y` = character root on the floor, `h` = cushion). The
  character is parented at `seat.pos`; heli pilots sit at z ≈ 1.55 behind the glazed nose; tank /
  APC gunners sit on the turret axis so their torso stays in the hatch when the turret turns.

### Parts reference (`model.parts`)

| ids | bones / anchors |
|---|---|
| all | `body`, `blur` (if any spinner disc), `gear[]`, `ailerons[]`, `elevator[]`, `rudder[]`, `flaps[]` (possibly empty), `buoyancyPoints` |
| speedboat | `outboard` (yaw with steer) → `propeller`; `steer` (helm wheel, spins about z) + anchor `helm` (hand IK target); waterline 0.33 |
| jetski | `steer` (handlebars) + anchors `handlebarL/R`; anchors `footPegL/R`; `nozzle` (yaw); waterline 0.22 |
| fishing_boat | `steer` + `helm` (classic wooden wheel), `radar` (spins), `propeller`, `rudder`; waterline 0.62 |
| yacht | flybridge `steer` + `helm`, `radar`, `propeller`, `propeller2`, `rudderL/R`; waterline 0.78 |
| helicopter, police_heli, news_heli | `rotor` (y) → `rotorBlades`; `tailRotor` (x) → `tailBlades`; doors `doorFL/doorFR` (hinge); `cyclic`, `cyclic2`; police: `searchlight` + anchor `searchlightLens`, siren lamps; news: `camera` (gimbal ball) |
| prop_plane | `propeller` (z) → `propBlades`; `gearN` (nose, folds aft), `gearL/R` (fold inward) with the wheels; `aileronL/R`, `flapsL/R`, `elevator`, `rudder`; doors `doorL/R`; `yoke`, `yoke2` |
| seaplane | as prop_plane with floats, wheels on `gearNL/NR`, `gearML/MR` (telescoping, slide 0.32); anchor `waterRudder`; waterline 0.3 + float buoyancy |
| jet | `fanL/R` (engine fans, z); `gearN` (twin nose wheels, folds forward), `gearL/R`; `aileronL/R`, `flapsL/R`, `elevator`, `rudder` (hinge raked with the fin); airstair door `doorL` (roll, hinged at the sill); `yoke`, `yoke2`; `thrusters` at the engine exhausts |
| tank | `turret` (yaw pivot at the ring; tank.js uses its position) → `barrel` (pitch at the trunnions) → anchor `muzzle`; `hatch` (commander, on the turret axis) + anchor `cupola`; `hatchD` (driver); road wheels `rwL0..5 / rwR0..5`, `sprL/R`, `idlL/R` (spin with the tracks); `tread` (LOD0 track band mesh) |
| apc | 8 wheels (4 axles, first two steer); `turret` → `barrel` → `muzzle`; `hatchT` + `cupola`; `hatchD`, `hatchL/R` (roof, roll), `ramp` (rear, lift), `trimVane`; waterline 1.12, water-jet `thrusters` |
| hover_car | gull-wing canopy halves `canopyL/R` (roll joints, doors); `steer` (yoke); hover pads + thrusters on the `glow` channel |
| ufo | `ring` (rim lights, rotates); `dome` (raise joint, the boarding door); `leg0..2` (`parts.gear`, telescoping); anchor `beam` (tractor-beam origin; cone on `setBeam`) |

Colliders: aircraft fuselages, hover car and UFO use convex `hull` colliders (`points` flat
`[x,y,z,…]` in model space) plus boxes for wings / skids / gear; boats use hull points from the
lofted hull; armour uses boxes (hull + turret).

Budgets (smoke): LOD0 ≤ 6.5k tris (≤ 9k yacht, jet, fishing_boat, tank, seaplane; actual 1.5–8.4k),
≤ 6 draw calls (4 + blur + tread / glow); LOD1 ≤ 1.3k (≤ 1.8k big ones), 1–2 draw calls.
