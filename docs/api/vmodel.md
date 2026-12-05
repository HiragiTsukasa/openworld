# vmodel — vehicle definitions + road vehicle models

Files: `src/entities/vehicles/defs.js` (data), `models.js` (dispatcher, `G.vehicleModels`, order 61),
`models_road.js` (every car / truck / bus / two-wheeler + trailer), `modelkit.js` (Kit, atlas,
materials, instancing; also the legacy blueprint API used by `models_special.js`).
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
| `create(id, {color, color2, color3, seed, lod})` / `createVehicleModel` | model (below); unknown id → `sedan` + one warning per id |
| `defs`, `ids`, `roadIds`, `extraIds` | data |
| `pickId(random, ctx)`, `spawnWeight(def, ctx)` | ambient spawning |
| `prewarm(ids?, lods?)` | builds blueprints in `G.jobs` (auto at boot outside test mode) |
| `stats(id, lod)` | `{tris, glowTris, drawCalls}` of a road blueprint |
| `lineup(ids \| null, {cols, lod, lights})` | grid group of models (`null` disposes) |

Debug: `G.debug.showVehicle(id, {yaw, pitch, lod, lights, brake, siren, interior, doors, joints:{name: v}, damage, damageZone, dirt, distance})`,
`G.debug.vehicleLineup(ids?, opts)`.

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
  breakGlass(which?, stage?), popTire(i), repairTires(), setJoint(name, v), dispose() }
```

- Model space: +Z forward, +X = vehicle LEFT, origin on the ground at the footprint centre. RHD:
  the driver sits at x < 0. Wheel pivots rotate in y (steer), `spin` in x (roll), `tyre` scales
  when popped.
- `setLights({head, tail, brake, reverse, indL, indR, siren, interior, high})` merges; `indL`,
  `indR`, `siren` take `true` or a phase number (blink pattern). Head lamps add fake cones / road
  pools (one extra additive draw only while lit).
- `setDamage(zone, a)` — `'front'|'rear'|'left'|'right'|'roof'|'all'`, absolute 0..1: crumples the
  body (LOD0), scratches / darkens paint, cracks then removes glass, hangs then drops bumpers, pops
  the bonnet. `'all'` ≥ 0.95 = burnt wreck (`model.burnt`); `'all'` 0 repairs (not tyres).
- `breakGlass(which, stage)` — `'all'` | pane index | pane name (`windscreen`, `rear`, `sideFL` …) |
  zone; stage 0 intact, 1 cracked, 2 gone (default: advance one stage).
- Bikes: anchors `handlebarL/R`, `footPegL/R` (on the steering `fork` bone / body); bones `fork`,
  `steer` follow the front wheel's steer angle.
- Bones / anchors usable by other modules: `steer` (steering wheel), `fork`, `bumperFront`,
  `bumperRear`, `bonnet`, `boot`, `hatch`, door bones `door{F|R|S|B}{L|R}`.

## Budgets (checked by the smoke scenario)

LOD0: 3–4 draw calls (paint, detail, glass, lights; +1 glow at night), ≤ 5.6k tris for cars,
≤ 7k for buses / trucks (actual 4.4–5.7k, bus 6.3k). LOD1: one draw call, ≤ 950 tris, ~600 average.
Paint, glass and lamps are skinned (one skeleton); LOD1 is a single static mesh with tones and
lamp channels in vertex attributes.

## Kit (`modelkit.js`) — for builders

`new Kit(def, lod)`: `bone(name, parent, pos, rot)`, `joint(name, bone, kind, {side, dir, max, len,
door, seat})` (kinds `hinge slide lift scissor raise extend yaw roll`), `anchor`, `link`,
`collider`, primitives `box rbox cyl tube quad prism lathe torus` on slots `paint | detail | glass |
light | glow` with `{at, rot, scale, mirror, bone, tone | sw | rect, lid, col, pane, minor, only0}`,
`loft(spec)` (cross-section body shell with rules), `wheel(o)`, `glowCone`, `glowPool`, `finish()`;
`instantiateKit(blueprint, opts)`. Atlas: `atlas()` (1024×2048 canvas, swatches `SW`, lenses,
rims, treads, plates, grilles, decals). Legacy API kept for `models_special.js`: `newBlueprint,
instantiate, sideProfile, topProfile, box, cyl, ellipsoid, addWheel, boxCollider, merge, KIT_MATERIALS`.
