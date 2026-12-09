# vphys — vehicle runtime, car / bike physics, damage

Files (`src/entities/vehicles/`): `vehicle.js` (`Vehicle` + `G.vehicles`, order 62),
`car.js` (`vehicleCar`, 62.1, class `car`), `bike.js` (`vehicleBike`, 62.2, class `bike`) and
helpers `veh_common.js` (constants, temps, small utils), `veh_tuning.js` (def → handling numbers),
`veh_registry.js` (controller registry, chassis colliders), `veh_damage.js` (contacts, damage,
fire, explosion, wreck, water, flip, run-over), `veh_fx.js` (skids / smoke / dust / spray /
exhaust / backfire), `veh_lamps.js` (lights, doors, horn / siren / engine audio, telemetry),
`veh_interact.js` (interaction objects). Source JSDoc is the ground truth.
Smoke: `tools/smoke.d/26_vphys.mjs` (incl. 30 % / 45 % ramp starts for bus / van / box truck,
the hold rule for aircraft, `vehicle:repair`, `setTuning`, cap eviction vs. autopilot).

## `G.vehicles`

| member | |
|---|---|
| `spawn(id, {pos, yaw, color, seed, locked, alarm, damaged, parked, mode, lod, persistent, engineOn, airborne, alt, speed})` | → `Vehicle`; `pos.y` omitted = ground. At the cap the farthest non-persistent vehicle that is not in use (no occupants, no active `autopilot`) is evicted. Emits `vehicle:spawn {vehicle}` |
| `spawn(id, {pos, airborne: true, alt, speed?})` | aircraft only (class `heli` / `plane`, heli-style specials, `ufo`; ignored for everything else): spawned in flight `alt` m above the ground / sea at `pos` (default 70 m, planes 160 m; an explicit `pos.y` wins when `alt` is omitted) — engine on, rotor at speed / engine spooled, retractable gear up, planes at `speed` m/s along `yaw` (default ≈ 0.62 Vmax). It holds its altitude hands-off until a pilot, `vehicle.autopilot` or an AI takes over (helis hover, planes fly straight and level). Controller hook: `spawnAirborne(opts)` |
| `ufoSecretSite()` | → `{x, y, z, id: 'ufo_site', poi}` (a copy) or `null`: the field next to the first farm (by id) where the UFO waits at night (`ufo.js`) |
| `despawn(v)` | disposes body / model / sounds / fx; emits `vehicle:despawn {vehicle}` |
| `list`, `defs`, `ids`, `Vehicle` | live list (do not mutate), data |
| `playerVehicle` | the vehicle the player sits in or `null` |
| `nearest(pos, radius, filter?)`, `inRadius(pos, radius, out?, filter?)` | lookups |
| `registerClass(name, Controller)` / `registerVehicleClass` (export) | class controller registry (below) |
| `registerController(name, {create})`, `getController(name)`, `hasClass(name)` | legacy factory form, same registry |
| `stats()` | `{count, physics, rail, frozen, sleeping, suspended, wrecks, burning, engineSounds, fixedMs, updateMs, cap}` |
| `clear()` | despawns everything |
| `cap` (getter; quality low 36 / medium 56 / high 80 / ultra 110), `maxVehicles` (0 = use cap) | |
| `wreckLifetime` 180 s, `railPromoteRadius` 45 m, `railDemoteRadius` 85 m | tunables |
| `holdOutsidePhysics` (true) | physics vehicles over a chunk without colliders yet are held (suspended). Aircraft in flight are not: a controller with `noHold` true keeps simulating while it is more than 8 m above the analytic ground (helis / planes / the UFO set it above ~20 m AGL), so a plane crossing unloaded chunks no longer stops in mid-air |
| `runOverPlayer` (false) | vehicles also damage the player (player.js does its own check today) |

Debug: `G.debug.vehicleInfo(v)`, `G.debug.vehiclePad({x, y, z, length, width, yaw})` → `{collider, remove()}`
(static box, top at `y`; test tracks in the sky).

Lifecycle: wrecks despawn after `wreckLifetime` when the player is > 90 m away; sunk vehicles after
40 s; anything below y −400 or with NaN position at once. Engine idles off 25 s after the last
input without driver / AI / active `autopilot` (a vehicle flown by its autopilot counts as in use:
it is neither idled nor evicted at the cap). Up to 6 engine sounds (nearest within 75 m + the player's vehicle).
Lights, doors and controller `update` run within 320 m of the camera.

## Class controllers

Lookup per definition: `def.id` → `def.flags.controller` → `def.class` → `vehicleControllerName(def)`.
`car` / `bike` are skipped for models without wheels (they stay plain rigid bodies). `Controller`
is a class (`new C(vehicle, opts)` then `init`), `{create(vehicle, opts)}` or a prototype object.
Every method is optional:

```
init(vehicle, opts)          once, body + model exist (vehicle.body, vehicle.model)
setControls(controls)        after vehicle.setControls merged new inputs
fixedUpdate(dt)              mode 'physics', not suspended, before the physics step (also while asleep)
postPhysics(dt)              after the step
update(dt)                   per frame near the camera
onMode(mode, prev), onEnter(entity, seat), onExit(entity, seat), onWreck(), onPush(),
popTire(i), repairTires(), dispose()
setTuning({power, vmax, braking, grip})   Vehicle.setTuning forwards the multipliers (car / bike)
spawnAirborne({alt, speed, ...spawn opts}) G.vehicles.spawn(.., {airborne: true}) — start in flight
flags read by the runtime: noHold (in flight: never held over collider-less chunks),
ownsSpecial1 (the controller uses the special1 button itself — see "Sound / lights")
telemetry fields read by the runtime: rpm 0..1, rpmAbs, gear (-1 R, 0 N), load, braking, reversing,
boost (0..1 charge), boosting, slip (rad), airborne
```

## `Vehicle` (entity type `'vehicle'`)

State: `def, model, body, pos, velocity, quat, yaw, speed` (signed, m/s along forward), `radius,
height, alive, wrecked, health, maxHealth, engineHealth (0..100), onFire, flammable, inWater,
submerged (0..1), flooded, upsideDown, grounded, suspended, mode ('physics'|'rail'|'frozen'),
driver, passengers, seats [{pos, role, occupant, door}], locked, alarm, alarmActive, engineOn,
lightsMode ('auto'|'on'|'off'), hornOn, sirenOn, indicator (-1|0|1), radioStation, persistent,
autoReverse, autoPromote, invincible, controls {throttle −1..1, brake 0..1, steer −1..1 (+ = right),
handbrake, boost, pitch, roll, yaw, lift}, zoneDamage {front, rear, left, right, roof} 0..1,
visual {roll, pitch, pivotZ, lift}, controller, controllerName, inputContext,
tuning {power, vmax, braking, grip, armor} (multipliers over stock, read-only — see setTuning),
telemetry {kmh, speed, gear ('R'|'N'|'1'..), gearIndex, rpm, rpmAbs, throttle, boost, boosting,
health, engine, altitude, agl, heading, drift, airborne}`.

Driving / AI helpers: `setControls(c)` (the only input path; persists), `clearControls()`,
`forward(out)`, `left(out)`, `up(out)`, `kmh`, `lateralSpeed`, `slipAngle`, `halfLength`,
`halfWidth`, `stoppingDistance(speed?, reaction = 0.25)`, `turnRadius(speed)`, `predict(t, out)`,
`isDrivable()`, `groundBelow(maxDist)`, `setEngine(on)`, `canRunEngine()`.

Tuning: `setTuning({power, vmax, braking, grip, armor})` → `vehicle.tuning`. Multipliers over the
stock values (1 = stock; absolute, not cumulative; omitted keys keep their value; clamped to
0.25..4). `power` scales the engine force (acceleration follows at 70 %), `vmax` the top speed
(gear tops and drag are re-balanced so the new speed is the balance point), `braking` the brake
force, `grip` the tyre grip — applied by the class controller (`controller.setTuning`, wheeled
vehicles) — and `armor` scales `maxHealth` (the health fraction is kept). This is the only
supported way to change performance (`eco_vehicle.js` upgrades use it); do not write
`controller.tune` directly.

Modes: `setMode(mode)`; `setRailTransform(x, y, z, yaw, speed)` → false when the vehicle is held
in physics (near the player / after an impact) — the AI should then drive it with `setControls`.
`y` NaN = ground. Rail vehicles within `railPromoteRadius` of the player (moving, fed within
0.5 s) and rail / auto-frozen vehicles that get hit switch to physics keeping their velocity and
yaw rate. `setTransform(x, y, z, yaw)` teleports (1 s collision-damage grace, as after spawn).

Occupants: `enter(entity, seat, {instant})` (parents `entity.character.group` at `seat.pos`,
sets drive / ride / sit, door anim, engine on), `exit(entity, {eject, instant})` → exit point
(right-hand-drive side first, free spot by overlap test), `exitPoint(seat, out)`, `seatsFree()`,
`seatOf(e)`, `freeSeat(passengerOnly)`, `occupants(out)`, `openDoor(i, hold)`.

Damage (§11): `takeDamage(amount, info)` — `bullet` ×0.55 (pops a tyre within reach of the hit,
breaks glass, hurts the engine), `melee` ×0.3, `explosion` spreads over all zones, `collision`
deforms `info.zone` (or the zone of `info.point`), armoured vehicles shrug most of it off.
Below 15 % health / engine 0 → engine fire (`G.fx.attachFire`, `G.fire.ignite`), explosion after
`fireFuse` (6–9 s) → `G.combat.explode`, occupants thrown out, burnt wreck that burns ~25 s
(`onFire` true) and can be pushed. `damageZone(zone, amount)`, `popTire(i)`, `repair()`
(also revives wrecks; emits `vehicle:repair {vehicle}` when the vehicle is alive), `ignite(info)`, `extinguish()`, `explode(info)`, `flip()`, `push(dir, strength)`.
Contacts: Δv from the impulse, capped by the real velocity change of the step → `vehicle:collision
{vehicle, other, impulse, point, normal, dv, zone}` (dv ≥ 1.2), damage above 3 m/s, sparks /
debris / glass, crash sounds, `stimulus` `crash`, alarm; two-wheelers throw their rider off
(dv > 7.5, bicycles 5) and fall over. Moving vehicles hit NPCs / animals / props in their path:
`G.combat.dealDamage(victim, f(closing speed), {type: 'collision', source: vehicle, instigator:
driver})` + ragdoll, once per victim per 1.2 s (shared with player.js / npc.js self checks via the
`damage` event); props break with `G.destruction.break` above 5 m/s. A prop's extent is its
`footprint` (reachable parts, oriented by its `yaw`) when it has one, else `radius` (≤ 1.2 m).
Water: non-boats float ~3 s, flood (engine dies), occupants bail out, then sink.
Loose parts: past 0.85 zone damage a bumper breaks off, past 0.96 the bonnet (front) and one
front door (left / right); an explosion drops whatever is still on. The model hands out a
standalone mesh (`model.takeLoose()`, vmodel) and the vehicle emits `vehicle:detach {vehicle,
part, impulse, dir, name, zone, life, onRemove}` — `G.destruction` listens and turns the part
into a tumbling debris body (`detachPart`, at most 10 in the world, 25 s). Only within 140 m of
the view; `repair()` puts everything back. Listeners must not call `detachPart` themselves.

Sound / lights: `horn(on)`, `honk(seconds)` (`honk` stimulus), `siren(on)` (loop + `siren`
stimulus every 1.5 s; the loop is `siren_police` / `siren_ambulance` / `siren_fire` by
`def.flags.siren` kind, falling back to `siren` when the audio module has no such sound —
`vehicle.sirenSound` is the name in use). The player toggles the siren with special1, or with the
horn button on vehicles whose controller owns special1 (`controller.ownsSpecial1`: helicopters —
magnet / searchlight, jets — landing gear; no honk there), `setLights('auto'|'on'|'off')` (auto: AI and player at night / in rain;
brake, reverse, hazards on alarm / dead engine / flood), `setIndicator(dir)`, `triggerAlarm(by)`,
`stopAlarm()`, `breakIn(by)` (glass, `theft` stimulus, police report for the player). Engine audio
via `G.audio.engine(def.engine)` → `handle.update({rpm 0..1, rpmAbs, load, speed, gear, throttle,
boost, damage})`. The player's vehicle tunes `G.radio` to `radioStation` unless
`G.radio.handlesVehicles`; it also drives `G.renderer.post` `speedLines` above ~140 km/h.

Interactions (`getInteractions(player)`): 乗る / こじ開ける (locked, hold) / 奪う (NPC driver) /
助手席に乗る (someone else drives) / 修理 (damaged, hold 2 s, roadside fix) / ひっくり返す (on its
side or roof) / 押す (wrecks and dead vehicles; rolls along the wheels). `onTap` honks the car
the player drives.

## Car (`car.js`) / bike (`bike.js`)

Rapier `DynamicRayCastVehicleController`, one raycast wheel per `model.wheels` unit (multi-axle,
dual wheels, rear steer). Handling comes from `deriveTuning(def, model)` (`veh_tuning.js`): kind
table (car, sports, muscle, suv, van, offroad, truck, bus, monster, kart, buggy, utility, bike,
bicycle) + def (mass, maxSpeed, accel, braking, grip, drive, gears, engine). Engine: constant
force up to a knee, then constant power, drag sized so `def.maxSpeed` is the balance point
(every road vehicle reaches ≥ 85 % on a straight); torque curve + automatic gearbox (rpm / gear
for audio + HUD, CVT for scooters / electric), reverse on held brake, burnout on throttle + brake,
nitro (`controls.boost`, 3.5 s charge, recharges in 14 s). Slopes: a crawl gear (`tune.gradeCrawl`,
below `tune.crawlSpeed` ≈ 3.5–6 m/s) pushes the body uphill with what the tyres cannot transmit, so
every wheeled vehicle — buses, vans, trucks included — pulls away from a standstill on 30 % and
45 % ramps; a hill hold keeps a vehicle without input from rolling back (AI cars: stock strength; stronger for parked /
driverless ones) and the brakes add the slope's pull, so stopping on a 45 % grade works.
Chassis colliders (`veh_registry.js colliderDescs`): cars / trucks / buses carry two shells — the
plain box (and model boxes) for everything dynamic, and a convex hull with chamfered nose and
tail (approach / departure angle `APPROACH_TAN` 0.55 ≈ 29° from the outer wheels) that alone
touches terrain and static geometry, so long overhangs no longer jam at the foot of a ramp or on
a kerb. `descs.groups` + `applyColliderGroups(body, descs)` set the per-collider groups. Steering is
speed-limited to the grip, rate-limited, with countersteer assist; anti-roll, yaw limiter,
downforce, air control (steer / pitch in the air), surface grip from `G.world.surfaceAt` + wetness.
Player drift: handbrake or power-on slide enters a held drift whose angle follows the steering
(into the turn = wider, centre = hold, countersteer / lift = exit) and keeps most of the speed.
Wheel visuals (suspension, spin, steer, handbrake lock), skids (`G.decals.skid` per wheel), tyre
smoke, dust / sand / snow / splashes, wet-road spray, rim sparks on flats, exhaust puffs,
backfires, nitro flames, landing thumps. `CarController` exports `buildLayout`, `popTire`,
`repairTires`, `drifting`, `slip`, `yawRate`, `surface`, `contacts`.
Bikes: hidden outrigger wheel pairs + upright stabiliser; visual lean from the real lateral
acceleration, launch wheelies (`flags.wheelie`) / manual wheelie with `controls.pitch` > 0.35,
stoppies under hard braking, kickstand lean when parked, lying on the side after a crash
(`controller.fallen`), bicycle crank turning with speed, rider params `{lean, turn, speed}`.
