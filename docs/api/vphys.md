# vphys — vehicle runtime, car / bike physics, damage

Files (`src/entities/vehicles/`): `vehicle.js` (`Vehicle` + `G.vehicles`, order 62),
`car.js` (`vehicleCar`, 62.1, class `car`), `bike.js` (`vehicleBike`, 62.2, class `bike`) and
helpers `veh_common.js` (constants, temps, small utils), `veh_tuning.js` (def → handling numbers),
`veh_registry.js` (controller registry, chassis colliders), `veh_damage.js` (contacts, damage,
fire, explosion, wreck, water, flip, run-over), `veh_fx.js` (skids / smoke / dust / spray /
exhaust / backfire), `veh_lamps.js` (lights, doors, horn / siren / engine audio, telemetry),
`veh_interact.js` (interaction objects). Source JSDoc is the ground truth.
Smoke: `tools/smoke.d/26_vphys.mjs`.

## `G.vehicles`

| member | |
|---|---|
| `spawn(id, {pos, yaw, color, seed, locked, alarm, damaged, parked, mode, lod, persistent, engineOn})` | → `Vehicle`; `pos.y` omitted = ground. At the cap the farthest non-persistent, unoccupied vehicle is evicted. Emits `vehicle:spawn {vehicle}` |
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
| `holdOutsidePhysics` (true) | physics vehicles over a chunk without colliders yet are held (suspended) |
| `runOverPlayer` (false) | vehicles also damage the player (player.js does its own check today) |

Debug: `G.debug.vehicleInfo(v)`, `G.debug.vehiclePad({x, y, z, length, width, yaw})` → `{collider, remove()}`
(static box, top at `y`; test tracks in the sky).

Lifecycle: wrecks despawn after `wreckLifetime` when the player is > 90 m away; sunk vehicles after
40 s; anything below y −400 or with NaN position at once. Engine idles off 25 s after the last
input without driver / AI. Up to 6 engine sounds (nearest within 75 m + the player's vehicle).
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
telemetry {kmh, speed, gear ('R'|'N'|'1'..), gearIndex, rpm, rpmAbs, throttle, boost, boosting,
health, engine, altitude, agl, heading, drift, airborne}`.

Driving / AI helpers: `setControls(c)` (the only input path; persists), `clearControls()`,
`forward(out)`, `left(out)`, `up(out)`, `kmh`, `lateralSpeed`, `slipAngle`, `halfLength`,
`halfWidth`, `stoppingDistance(speed?, reaction = 0.25)`, `turnRadius(speed)`, `predict(t, out)`,
`isDrivable()`, `groundBelow(maxDist)`, `setEngine(on)`, `canRunEngine()`.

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
(also revives wrecks), `ignite(info)`, `extinguish()`, `explode(info)`, `flip()`, `push(dir, strength)`.
Contacts: Δv from the impulse, capped by the real velocity change of the step → `vehicle:collision
{vehicle, other, impulse, point, normal, dv, zone}` (dv ≥ 1.2), damage above 3 m/s, sparks /
debris / glass, crash sounds, `stimulus` `crash`, alarm; two-wheelers throw their rider off
(dv > 7.5, bicycles 5) and fall over. Moving vehicles hit NPCs / animals / props in their path:
`G.combat.dealDamage(victim, f(closing speed), {type: 'collision', source: vehicle, instigator:
driver})` + ragdoll, once per victim per 1.2 s (shared with player.js / npc.js self checks via the
`damage` event); props break with `G.destruction.break` above 5 m/s. A prop's extent is its
`footprint` (reachable parts, oriented by its `yaw`) when it has one, else `radius` (≤ 1.2 m).
Water: non-boats float ~3 s, flood (engine dies), occupants bail out, then sink.

Sound / lights: `horn(on)`, `honk(seconds)` (`honk` stimulus), `siren(on)` (loop + `siren`
stimulus every 1.5 s), `setLights('auto'|'on'|'off')` (auto: AI and player at night / in rain;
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
nitro (`controls.boost`, 3.5 s charge, recharges in 14 s), grade assist on slopes. Steering is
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
