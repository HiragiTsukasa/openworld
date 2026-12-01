# Foundation slice (entities / gameplay / stubs) — API notes

Foundation part 2B: a minimal **playable vertical slice** (walk, drive every vehicle, get hurt,
blow things up) plus an **API-complete stub of every system** in `docs/ARCHITECTURE.md`, so each
module owner replaces exactly their files and everything else keeps working.

Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/20_slice.mjs`
(player, driving, every vehicle def, every character state) and `tools/smoke.d/21_stubs.mjs`
(every other system). Screenshot tour: `node tools/shot.mjs --script tools/shot.d/slice.mjs`.

## 1. What to replace (file → owner module)

Every file below starts with `FOUNDATION SLICE / STUB / PLACEHOLDER`. Replace the file's contents,
keep the system `name`, `order` and the public API. Systems registered with `stub: true` never
replace an already registered system, so load order never matters while both exist.

| files | `G.<name>` (order) | owner | state of the stub |
|---|---|---|---|
| `entities/character.js` | `characters` (60) | character | segmented box humanoid, every state name posed procedurally, cross-fade, one-shots, bones, attach, outfits, LOD flag |
| `entities/vehicles/defs.js` | – (data) | vmodel | all 48 ids with sensible data |
| `entities/vehicles/models.js`, `modelkit.js`, `models_road.js`, `models_special.js` | `vehicleModels` (61) | vmodel / vspecial-model | parametric boxes + cabin + wheels + glass + lights, complete §10.1 structure |
| `entities/vehicles/vehicle.js`, `car.js`, `bike.js` | `vehicles` (62), `vehicleCar` (62.1), `vehicleBike` (62.2) | vphys | real raycast-vehicle car; bike = car with a virtual wheel track |
| `entities/vehicles/boat.js`, `heli.js`, `plane.js`, `tank.js` | `vehicleBoat/Heli/Plane/Tank` (62.3–62.6) | vspecial | arcade velocity controllers |
| `entities/player.js`, `render/camerarig.js`, `entities/interaction.js` | `player` (64), `cameraRig` (65), `interaction` (66) | player | working slice (see §3) |
| `entities/npc.js`, `entities/animals.js` | `npcs` (68), `animals` (70) | npc | `spawn()` works (wander / flee / follow / attack / die); no ambient population |
| `entities/traffic.js`, `entities/aidriver.js` | `traffic` (72), `aiDrivers` (73) | traffic | no ambient traffic; `aiDrivers.attach` steers straight at targets / along the nearest lane |
| `entities/police.js` | `police` (74) | police | wanted level from crime heat, pursuit → search → clear, no responders |
| `gameplay/combat.js`, `weapons.js`, `inventory.js`, `fire.js`, `destruction.js` | `combat` (76), `weapons` (76.5), `inventory` (77), `fire` (78), `destruction` (79) | combat | damage / explosions / melee / hitscan work; fire burns + hurts, no spreading |
| `gameplay/economy.js`, `shops.js`, `stats.js` | `economy` (80), `shops` (82), `stats` (83) | economy | money (starts ¥5000) with events + save; three placeholder shops |
| `gameplay/missions.js`, `activities.js`, `worldevents.js`, `news.js` | `missions` (84), `activities` (86), `worldEvents` (87), `news` (87.5) | missions | registries with start / complete / fail bookkeeping, no content |
| `gameplay/sandbox.js`, `gadgets.js`, `photomode.js` | `sandbox` (88), `gadgets` (89), `photo` (90) | sandbox | spawn + cheats work; gadgets are bookkeeping only; photo mode = paused free camera |
| `render/particles.js`, `decals.js`, `fx.js` | `particles` (36), `decals` (37), `fx` (38) | fx | CPU point cloud for every preset; decals only recorded; fx = bursts + shake + one light |
| `audio/audio.js`, `audio/radio.js` | `audio` (20), `radio` (21) | audio | silent, correctly shaped handles; station bookkeeping |
| `ui/minimap.js`, `phone.js`, `menus.js`, `markers.js` | `minimap` (27), `phone` (28), `menus` (29), `markers` (29.5) | ui | radar with `G.world.mapImage`, full map, phone app grid, title / pause / settings |
| `world/buildings.js`, `props.js`, `vegetation.js`, `landmarks.js`, `interiors.js` | same names (50–58) | buildings / props / landmarks | empty chunk providers (registered only when `G.chunks.registerProvider` exists) |

`src/core/stubs.js` from the source tree in ARCHITECTURE §2 does not exist: the stubs live in the
files their owners will replace.

`src/manifest.js`: the slice's import lines sit right after `./render/materials.js` (not at
the end) so the world slice's removal of the `_testscene.js` line merges cleanly (verified with a
trial merge of `mod/f-world`: all smoke scenarios pass on the placeholder world).

Edits to files of foundation part 1: `ui/hud.js` (radar hand-over `G.hud.minimapCanvas` +
`G.minimap.ownsRadar`, prompt position), `tools/smoke.d/00_core.mjs` (`debug.teleport` check now
accepts a player).

## 2. Entity conventions

* `pos` of characters (player, NPCs) is the **feet** position; of vehicles the model origin
  (ground centre, bottom of the wheels). `yaw` follows ARCHITECTURE §1 (`forward = (sin, 0, cos)`).
* Anything that can sit in a vehicle is an entity with `character` (a `createCharacter()` instance);
  `vehicle.enter(entity, seat)` parents `entity.character.group` to the seat and sets the pose
  (`drive` / `sit` / `ride`), `vehicle.exit(entity)` re-parents it to the scene and returns the
  standing spot. The entity itself owns its collider, state and events — see `player.enterVehicle`
  / `Npc.enterVehicle` for the two-step pattern. While on board set `entity.vehicle` + `entity.seat`.
* Entities with their own Rapier collider are found by taps / hitscan through the collider's
  entity tag (`G.physics.addBody({entity})`); entities without one need `onTap` / `getInteractions`
  for the ray-vs-sphere fallback and are **not** hit by `G.combat.fire`.
* Damage always goes through `G.combat.dealDamage(target, amount, info)` (it calls
  `target.takeDamage`, emits `damage`, reports crimes of the player). The target emits `death
  {entity, info}` itself.
* Optional entity fields used by the slice: `height` (m), `faction`, `flammable` (default
  true), `onFire`, `ignite(info)` / `extinguish()`, `carryable`, `onCarry(by)`, `onThrow(by,
  velocity)`, `onBreak(info)`, `material` (`glass|wood|metal|concrete`, break effects),
  `ragdoll({impulse, duration})`.
* New events: `game:new {}` (a fresh game starts — reset your state to new-game defaults; the save
  is already erased), `title:closed {newGame}`, `radio:change {station, index}`, `gadget:change`,
  `gadget:use`, `photo:enter|exit|shot`, `activity:start|stop`, `worldevent:start|stop`,
  `cheat:change {name, on}`.

## 3. Player, camera, interaction

* `G.player` is the system object **and** the entity. Extra fields: `renderPos` (interpolated feet
  position — cameras / attachments follow this, not `pos`), `crouching`, `sprinting`, `invincible`,
  `controlEnabled`, `displayName`, `bust()`, `nearestVehicle(maxDist)`. `player.name` stays
  `'player'` (system name).
* Movement: Rapier `KinematicCharacterController` capsule (r 0.3, h 1.75, autostep 0.42, snap to
  ground 0.35, max slope 52°). Gotcha kept in the code: **do not push the capsule into the floor
  while grounded** (vertical velocity 0, snap-to-ground does the rest) — with a downward component
  the controller sporadically blocks a whole tick. The commanded horizontal velocity is kept
  separately from the measured `velocity`.
* Driving: in state `'vehicle'` the player forwards `G.input` to
  `vehicle.setControls({throttle, brake, steer, handbrake, pitch, roll, yaw, lift})` every fixed
  tick (seat 0 only), `horn` / `lights` / `special1` (siren) buttons included; the input context is
  `vehicle.inputContext` (`car|bike|boat|heli|plane|tank`, from `vehicleInputContext(def)`), the HUD
  mode `vehicle|aircraft|boat`, the camera mode `vehicle`. The input context is switched **only on
  transitions**, never per frame.
* `G.cameraRig`: `yaw` = look heading, `pitch` positive = looking down; `snap()` after teleports,
  `cycle()` (camera button). It follows `player.renderPos` / `vehicle.model.group.position`.
  Portrait framing constants (`FOOT_*`, `VEHICLE_*`) keep feet / wheels above the touch buttons.
  The rig calls `G.audio.setListener` and sets the `speedLines` post parameter.
* `G.interaction`: interaction objects may add `range` (m, default 2.4 from the entity's bounding
  sphere). `current` / `target`, `refresh()`, `trigger()`, `menu(entity)`, `carry(entity)`,
  `drop()`, `throwCarried(speed)`. The `enterExit` touch button is shown on foot only while a
  vehicle is in reach **and** the `interact` button does not already offer 「乗る」.

## 4. Vehicles

* `G.vehicles.spawn(id, {pos, yaw, color, seed, locked, damaged, parked, mode, lod})`; `pos.y`
  defaults to the ground. Also `despawn`, `nearest`, `clear`, `list`, `defs`, `ids`.
* **Class controllers plug in by name**: from your system's `init()` call
  `G.vehicles.registerController('car'|'bike'|'boat'|'heli'|'plane'|'tank', {create(vehicle, opts) → ctl})`.
  `ctl = {fixedUpdate(dt)` (mode `'physics'` only, before the physics step)`, postPhysics(dt)?,
  update(dt)?` (per-frame visuals; when present it must spin the wheels itself)`, onMode(mode,
  prev)?, popTire(i)?, dispose()}`. The controller reads `vehicle.controls` and drives
  `vehicle.body`; it sets `vehicle.grounded`. `vehicleControllerName(def)` (defs.js) picks the
  controller: `def.flags.controller` (hover car and UFO use `'heli'`), else by class
  (`car/truck/bus/special → car`, `bike/bicycle → bike`). Unregistered names fall back to `car`.
* The body is built by `vehicle.js` from `model.colliders` with explicit mass / low centre of mass
  (`def.flags.comY` overrides); origin = model origin. `vehicle._readBack()` fills `pos, quat, yaw,
  velocity, speed, upsideDown, inWater` after every step.
* Drivers (player, AI) only call `setControls` — throttle 0..1 (negative = explicit reverse),
  brake 0..1 (reverses when stopped while `vehicle.autoReverse`, which AI drivers switch off),
  steer −1..1 (+1 = right). Controls persist until changed; `clearControls()` on driver exit.
* Car controller facts (Rapier `DynamicRayCastVehicleController`, up = +Y, forward = +Z, axle =
  −X): positive engine force → +Z, positive wheel steering turns **left**, brake only acts on
  wheels without engine force. `ctl.raw` is the Rapier controller, `ctl.contacts` the wheels on the
  ground. A sleeping car is woken by any control input (AI cars have no occupant).
* Tanks / APCs slide on a near-frictionless hull box (`CoefficientCombineRule.Min`); boats float
  on `G.world.waterLevelAt` and crawl when beached; helis / planes are velocity controllers.
* Model extras beyond §10.1: `wheels[i].steer/width`, `model.lights` / `model.damage` (current
  state), `waterline` (boats), `muzzle` (armour), `parts.turret/barrel/rotor/tailRotor/propeller`.
  Right-hand drive: the driver seat is at `x < 0` (+X is the vehicle's left).
* `G.debug.showVehicle(id, opts)` shows one model in the showcase viewer.

## 5. Stub behaviour other modules can rely on today

* `G.combat.explode(pos, {radius, damage, force, instigator, source, fire, size})` → number of
  entities hurt; chain reactions are queued. `melee()` → array of entities hit; `fire()` → `{point,
  normal, distance, entity} | null`.
* `G.police.reportCrime(type, pos, opts)` → level afterwards; only crimes of the player (or
  without instigator) add heat. `G.sandbox.cheats.noWanted` suppresses it.
* `G.fire.ignite(pos | entity, {size, instigator, duration})` → fire entity; an entity's own
  `ignite()` (vehicles) registers its fire through `G.fire.ignite(this)`.
* `G.npcs.spawn({pos, yaw, preset, seed, behavior, faction})`, `Npc.setBehavior('idle'|'wander'|
  'goto'|'follow'|'flee'|'attack'|'cower', params)`, `despawn`, `clear`. Civilians flee from
  `gunfire` / `explosion` / `aim` / `fire` stimuli.
* `G.aiDrivers.attach(vehicle, opts)` → `{mode, target, setMode, setTarget, detach, arrived}`;
  `G.traffic.spawn(id, opts)` = vehicle + AI driver (`vehicle.ai`).
* `G.shops.register / open / buy`, `G.missions.register / start / complete / fail`,
  `G.news.post`, `G.sandbox.spawn(kind, id, opts)` / `setCheat`, `G.gadgets.equip`,
  `G.photo.enter / exit`.
* UI: `G.minimap.open()` (panel `'map'`, `setZoom(0|1|2)` = 3 km / 8 km / whole map), `G.phone.open(appId?)` (panel `'phone'`; apps without
  `render` are launchers that only run `onOpen`), `G.menus.showTitle / openPause / openSettings`
  (panel `'settings'`), `G.markers.destination(pos, opts)`. Phone apps registered by the slice:
  `map`, `news`, `camera`, `creative`, `settings`. The title screen is skipped in test mode.
* Audio is silent; `G.audio.stats` counts requests. Particles: `G.particles.emitted` / `count`.

## 6. Deviations / open points

* Extra helper systems beyond the §3.4 table: `characters` (60), `vehicleModels` (61),
  `vehicleCar … vehicleTank` (62.1–62.6), `weapons` (76.5). `G.characters.create` =
  `createCharacter`, `G.vehicleModels.create` = `createVehicleModel`.
* The slice was developed on the flat test scene; every world query is guarded
  (`G.world?.groundAt` with a physics raycast fallback, `waterLevelAt`, `surfaceAt`, `isWater`,
  `districtAt`, `nearestPoi`, `spawnPoint`, `G.roads.nearestLane / lanePoint`). It now runs on
  the placeholder world (`docs/api/foundation.md`, "Integrated foundation build"): the new-game
  flow, walking over curbs, lane driving, far teleports, swimming and day / night are covered by
  `tools/smoke.d/30_integration.mjs`; boats on water and surface grip were not exercised yet.
* `vehicle.suspended` — the body is taken out of the simulation while its chunk has no colliders
  (outside the physics ring) and resumes when they are back.
* `G.menus.startNewGame()` / `continueGame()` are asynchronous (loading step) — `await` them;
  `G.traffic.spawnStarter()` parks the starter car next to the spawn point on `game:new`.
* NPCs / animals move analytically on the ground height (no character controller): they avoid
  walls with one forward ray and do not climb steps > 0.6 m.
* `fx.lightFlash` keeps ONE point light in the scene (intensity 0 when idle) so the light count —
  and with it every lit shader — never changes at runtime.
* No ragdoll physics: `ragdoll()` of the player / NPCs is a knock-down slide with the `die` pose.
