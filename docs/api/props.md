# Props (`G.props`)

Procedural Japanese street furniture: placement per chunk from roads / lots / districts, merged
rendering per chunk, a streamed physics lifecycle, breakaway / damage / fire, interactions and
session persistence. System `props`, order 52, chunk provider `props` (LOD + physics).

Files: `src/world/props.js` (system, lifecycle, interactions), `prop_defs.js` (catalogue),
`prop_models.js` (procedural models), `prop_kit.js` (primitives / templates), `prop_atlas.js`
(canvas atlas: signs, ads, flags, vending fronts), `prop_render.js` (buckets, dyn pool, glow,
far lamps), `prop_place.js` (deterministic placement). Smoke: `tools/smoke.d/52_props.mjs`.

## API

| call | result |
| --- | --- |
| `kinds` | array of kind names (60, incl. spawn-only `can`, `cash`) |
| `defs` | `{kind: def}` — `jp` name, `mode`, `mass`, `hp`, `mat`, `brk`, `breakAs`, `glass`, `variants`, `interact`, `carryable`, `flammable`, `explode`, `lamp`, `col(v)` |
| `spawn(kind, pos, yaw = 0, {dynamic, velocity, variant, amount})` | free prop entity (dynamic body when `dynamic` or a light kind, else a fixed collider that breaks away). `pos.y = NaN` → ground. Max 60 free props (oldest spawn-only ones recycled). |
| `nearest(pos, r = 10, kind?)` | prop entity (made on demand) or `null` |
| `query(pos, r, kind?)` | `[prop entity]` within `r` |
| `entity(pos, r, kind?)` | alias of `nearest` |
| `breakAll(pos, r, info?)` | count; anchored props break away, light ones scatter (`info` like a damage info) |
| `inspect(pos, r, kind?)` | plain records for tests: `{kind, key, state, moved, dark, x, y, z, yaw, sig, signal:{node, seg, xseg}, free}` |
| `refreshSignals()` | re-evaluate all visible traffic lights now (normally 4 Hz) |
| `remove(entity \| id \| key)` | → boolean. Takes a prop away quietly (no debris / events / stimulus): a spawned prop is released, a placed one is gone for the session (like a destroyed one; repaired by `clearArea` / `reset` / the 10-hour repair). Accepts the prop entity, its `G.entities` id or its placement key. `false` for unknown / already gone / carried. Used by the sandbox eraser. |
| `clearArea(pos, r = 30)` | → count. Clean-up / test isolation: spawned props within `r` are removed, hydrant jets end, moved / broken / removed placed props within `r` go back on their spots intact (glass too; the chunk rebakes them ≈ 1.5 s later), and their saved state is forgotten. |
| `reset()` | → count. Everything back to a fresh session: all spawned props removed, every placed prop repaired, broken glass restored, saved state cleared, district lights on. |
| `setDistrictLights(id, on)` / `districtLightsOn(id)` | power cut (`we_sky` 停電): with `on === false` every loaded and later-loaded chunk whose centre lies in district `id` (`G.world.districtAt(...).id`) turns its street-light heads, cones, ground pools, far lamp points and sign / vending / phone panels off; `true` brings them back. `debug:resetState` and `reset()` restore all districts. |
| `showcaseGroup(kinds?, {variants, spacing, perRow})` | `THREE.Group` of the models for screenshots; `group.userData.dispose()` |
| `stats()` | `{chunks0, chunks1, records, visible, meshes, tris, colliders, lamps, entities, bodies, awake, dyn, free, jets, saved, signals}` (also `G.debug.register('props')`) |

### Catalogue (mode)

`anchor` = fixed until hit hard (vehicle Δv / run-over / explosion / damage), then a dynamic body;
`light` = sleeping dynamic body near the player; `static` = never moves (only breaks / burns).

street_light, traffic_light (car + pedestrian heads follow `G.roads.signalState` /
`crossingState`), road_sign (speed, stop, one-way, no-parking, pedestrian…), utility_pole (sagging
wires, transformer), vending_machine, post_box, bench, trash_bin, garbage_bags, hydrant (+ sign),
bollard, guard_rail, traffic_cone, barrier, construction_fence, bus_shelter, phone_booth,
bicycle, bicycle_rack, planter, parking_meter, a_board, newspaper_stand, crate, pallet, barrel,
explosive_barrel, gas_canister, container, dumpster, ac_unit, picnic_table, swing, slide,
drinking_fountain, fountain, beach_umbrella, sunbed, beach_ball, buoy, hay_bale, scarecrow,
stone_lantern, lantern_post, small_torii, billboard, flag, nobori, fence, atm, curve_mirror,
signal_box, beer_crate, plastic_chair, cardboard, tire_stack; spawn-only: can, cash.

## Entities (`type: 'prop'`)

Registered with `G.entities` within 42 m of the player (released past 54 m); `nearest` / `query`
create them on demand anywhere. Fields: `kind`, `jp`, `pos`, `yaw`, `mass`, `health`,
`maxHealth`, `material`, `flammable`, `onFire`, `carryable` (light kinds ≤ 40 kg),
`dynamic`, `vehicleBreakable` (all but `static`), `broken`, `body` (when it has one), `_prop`,
`footprint` (`[hx, hz]` half extents in the prop's own frame / `yaw` of the collider parts a road
vehicle can touch, i.e. below 3.2 m — a street light's or signal's overhead arm is excluded;
`radius` is the bounding radius incl. the arm). The vehicle sweep and the vphys run-over test use
the reachable parts only, so traffic passing under an arm never topples the pole.
Hooks: `takeDamage(amount, info)`, `onBreak(info)`, `ignite / extinguish`,
`getInteractions(player)`, `getSeat(player)` (bench, bus shelter → 「座る」 via `G.interaction`),
`onCarry / onDrop / onThrow`, `glassBroken` (shelter / booth glass gone).

**Breakables / glass** (`G.destruction`): kinds with `breakAs` (static `brk: 'none'` furniture that
should still give way: bicycle rack, swing, slide, small torii, billboard → `'topple'`; drinking
fountain, fence → `'shatter'`) or `glass` panes are registered with
`G.destruction.registerBreakable(entity, {material, hp})` while their entity exists, so bullets /
blasts / `G.destruction.break` work on them. `glass: [[x, y, z, w, h, nx, nz], …]` (prop frame)
panes — bus shelter back wall, phone booth's four sides — are registered with
`G.destruction.registerGlass` while the entity is near; breaking one (bullet, blast,
`breakGlassAt`) removes the prop's whole glass bucket (tempered glass), remembered for the session
like other damage.

Interactions: vending 「買う ¥120」 (drops a can, 「飲む」 heals), kick / break → cans spill;
bin / bags 「あさる」 (yen, a can or nothing; 'rummage' stimulus); bicycle 「乗る」 (spawns a
`bicycle` vehicle and seats the player); ATM 「引き出す」 (`G.economy.openAtm(ent)` when present,
else a balance notice), breaking an ATM bursts `cash` pickups (auto-collected, `G.economy.add`)
plus the vandalism stimulus; phone 「電話する」, post 「投函する」, newspaper 「新聞を読む」
(`G.news` headline when present), fountains 「水を飲む」. Carryable props with their own actions
also list 「持つ」 / 「押す」. Knocked-over (tilted > ~37°) or broken props offer nothing.

## Physics lifecycle

* Render-only beyond the physics radius. Anchored / static props get fixed colliders only within
  46 m of the player (+ look-ahead along a fast vehicle's velocity, hysteresis 16 m); light kinds
  and moved props get sleeping dynamic bodies within 14 m. ≤ 60 awake (farthest put to sleep),
  ≤ 90 bodies. Kinds with `base` put most mass in the first (base) collider so nobori /
  umbrellas stand on slopes.
* Vehicles: a predictive sweep (fixed tick, before the physics step) breaks anchored props in the
  vehicle's swept footprint when Δv exceeds `breakDv × √(mass / (0.2 × vehicle mass))`, so cars
  plough through lights / signs / fences instead of stopping dead; `vehicle:collision` and the
  vphys run-over path are handled too. Breaking away emits sparks / debris / sound,
  `prop:break {prop, kind, pos, info}` and a 'vandalism' stimulus (through `G.destruction.break`
  when present). Street lights go dark when knocked.
* Damage: bullets / melee / explosions (`G.combat`) reduce `health`; `brk` decides topple /
  shatter / explode. Explosive barrels and gas canisters call `G.combat.explode` (chain
  reactions, fire); flammable props burn (`G.fire`). Broken hydrants shoot a water jet for ~150 s (knocks over a player standing in it, puts out fires, wet decals).

## Rendering

Per LOD0 chunk ≤ 6 merged bucket meshes (paint, small, sign atlas, glass, cloth, glow); LOD1
chunks keep only far lamp points. Detail buckets cull per chunk beyond 140 / 220 m. Moved props
are drawn by a global dynamic `BatchedMesh` pool and rebaked into their chunk when they come to
rest. Night: lamp heads, sign / vending / phone panels and lanterns glow (`G.sky` night factor),
soft light cones and warm ground pools (radius × 2.2 of the lamp's reach, ≤ 10 m, sodium-warm
tint, soft wide falloff — the main light on night pavements); far lamps as points. A chunk in a
district with its lights cut (`setDistrictLights`) swaps to unlit paint / sign materials and hides
its glow bucket. Sun shadows: only the big-prop chunk mesh (catalogue `size: 'big'` paint: poles,
lamps, shelters, vending machines, billboards…) has `castShadow`; the small, sign, glass, cloth and
glow buckets never cast (they sit on / against surfaces, and each merged mesh would cost its whole
256 m chunk again in the shadow pass). Moved props in the dynamic pool are few, so its paint and sign
meshes cast (glass does not) until a prop is rebaked into its chunk. Measured: ~12 draw calls and
~100–160 k triangles added in dense downtown.

## Placement rules

Deterministic per chunk (seeded by segment / node / lot ids). Street lights, poles + wires,
signals + signal boxes at signalised nodes, signs per segment, hydrants, guard rails, parking
meters, bollards, boulevard furniture on wide sidewalks, building-line clutter per district
style (vending machines, bikes, A-boards, nobori, bags, crates, AC units…), parks (benches,
playgrounds, fountains), beaches, ports (containers), farms (hay, scarecrows), shrines
(lanterns, torii), billboards. Never on carriageways, driveways / doors (`doorGap`), crosswalk
ramps, building footprints, glass fronts or water (except buoys).

## Persistence

Moved / broken / destroyed props are remembered per session by key (`chunk:index`), restored
when the chunk reloads, and repaired after 10 game hours.
