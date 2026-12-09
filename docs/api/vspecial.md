# vspecial — boats, helicopters, aeroplanes, tanks, hover car, UFO, vehicle weapons

Class controllers registered with `G.vehicles.registerClass(name, Class)`:

| file | class | systems (order) | vehicles |
|---|---|---|---|
| `src/entities/vehicles/boat.js` | `boat` | `vehicleBoat` | speedboat, jetski, fishing_boat, yacht, `flags.controller = 'boat'`, amphibious craft in the water |
| `src/entities/vehicles/heli.js` | `heli` | `vehicleHeli` (62.4) | helicopter, police_heli, news_heli (armed: attack helicopter); fallback styles `hover` / `ufo` for other `flags.controller = 'heli'` defs |
| `src/entities/vehicles/plane.js` | `plane` | `vehiclePlane` (62.5) | prop_plane, seaplane (floats), jet (retractable gear, afterburner; armed: missiles + cannon) |
| `src/entities/vehicles/tank.js` | `tank` | `vehicleTank` (62.6) | tank, apc (also registers `hover_car` and `ufo`) |
| `src/entities/vehicles/hover.js` | `hover_car` | (vehicleTank) | hover_car |
| `src/entities/vehicles/ufo.js` | `ufo` | (vehicleTank; secret tick) | ufo |
| `src/entities/vehicles/vs_weapons.js` | — | `vehicleWeapons` (62.7) | projectiles, `Weapon` / `WeaponSet`, gunner sight (`vs_sight.js`), armed kits (`vs_armed.js`) |

Helpers: `vs_common.js` (body frame, impulses, hud, button labels, `edgeHeading`), `vs_hydro.js`
(hull-point buoyancy / water drag), `vs_wake.js` (pooled wake ribbons), `vs_fx.js` (spray, rotor /
prop wash), `vs_air.js` (`Autopilot`, `Searchlight`, `Magnet`, `surfaceAt`).

All three are free Rapier dynamic bodies driven by impulses before the step. Nothing allocates per
frame. Every FX is pooled and scaled by `G.quality`.

## Controls (player and AI alike)

`vehicle.setControls({ throttle, brake, steer, pitch, roll, yaw, lift, boost, handbrake })` is the
same stick the player drives through `G.input`. Signs: `roll` / `yaw` > 0 is right, `pitch` > 0 is
stick back (nose up), `lift` > 0 is collective up.

| class | throttle | brake | steer / roll | pitch | yaw | lift | special1 | special2 / sprint |
|---|---|---|---|---|---|---|---|---|
| boat | thrust | reverse | rudder | – | – | – | – | – |
| heli | – | – | cyclic bank (sideways speed) | cyclic (forward speed) | nose | collective (climb rate) | magnet / tractor beam (マグネット / 切り離す) | – |
| plane | throttle | wheel brakes, lift dumpers | bank angle command | pitch rate, release holds the flight path | rudder / nose wheel | – | gear (jet: ギア格納 / ギア展開) | afterburner (アフターバーナー) |
| tank / apc | track speed | brake, held when slow = reverse | skid steer (neutral turn at 0 throttle) | – | – | – | coax MG (機銃) | – |
| hover_car | thrust | brake | yaw rate (handbrake = strafe) | – | – | AI jump (> 0.5) | jump (ジャンプ) | boost |
| ufo | – | – | sideways speed | forward speed (−1 = forward) | turn | climb / sink | tractor beam | cloak |

Armed vehicles fire with `attack` (primary) and `aim` / `special1` (secondary); see *Vehicle weapons*.

## Shared vehicle fields

- **`vehicle.hud`** (the same object as `controller.hud`, updated every frame) holds `altitude`,
  `agl`, `airspeed` (m/s), `vspeed`, `heading` (rad, plus a compass label), `throttle` (0..1),
  `gear` (0..1) and `rotorRpm` (heli, %).
  - Planes also carry `stall` (bool), `flaps` and `boost`.
  - Boats report `airspeed` as the speed over water.
- **`vehicle.cameraHints`** is `{ dist, height, pitch, lag, fov? }` for the camera rig: boats sit
  low behind the hull, helis sit high and wide, and planes trail far behind with a fast lag.
- **Engine telemetry** on the controller feeds the engine audio: `rpm` (0..1), `rpmAbs`, `load`,
  `gear`, `airborne`, `braking`, `reversing`, `boost`, `boosting`.
  - Heli: `rpm` is the rotor speed. Autorotation keeps it up with the engine off, which gives the
    rotor whine.
  - Boat: the engine revs freely when the propeller leaves the water.
- **`controller.handlesWater = true`** means the generic water damage and flooding is left to the
  class.

## Boat (`vehicle.controller`)

Read-only state:

| field | meaning |
|---|---|
| `afloat` | the hull is buoyant |
| `wet` | wet fraction 0..1 |
| `beached` | resting on ground out of the water |
| `anchored` | riding at anchor |
| `capsized` | rolled over |
| `airborne` | jetski off a wave |
| `thrust` | current thrust |
| `hydro` | the `Hydro` sampler |

Methods:

- **`setAnchor(true | false | null)`** forces the anchor. The default, `null`, is automatic: an
  unattended boat that is slow and has no input drops anchor.
- **`push(dir)`** shoves a beached hull (used by the 「押す」 interaction).

Behaviour:

- **Speed.** Forward resistance is calibrated so full throttle balances at `def.maxSpeed`. Planing
  hulls hump, then plane and trim bow-up.
- **Steering.**
  - The rudder needs way on.
  - Outboards and jets steer with thrust.
  - Reverse is on the brake pedal.
- **Capsize.** Small craft (jetski, speedboat) self-right after about 3 s; the jetski also throws
  its rider. Big hulls stay capsized and sink.
- **Beaching.** With the engine running, a beached boat crawls at about 1 m/s (on its throttle and
  rudder) so it can wriggle free. On foot, 「押す」 slides it back into the water (mass ≤ 9 t).
- **Boarding.**
  - A swimmer next to the hull gets 「乗る」 (ladder).
  - Docks use the normal exits.
  - People on deck ride along as a moving platform.
- **FX.**
  - Wake ribbons (`vs_wake.js`, one draw call per boat)
  - Bow spray and slam splashes
  - Jetski rooster tail
- **Damage.** Hard hits, wrecks and holed hulls flood and sink.

## Helicopter (`vehicle.controller`)

Styles:

| style | used by | rotor |
|---|---|---|
| `heli` | rotorcraft | spins up in about 4 s; about 2 s with the collective pulled |
| `hover` | hover_car | no rotor |
| `ufo` | ufo | no rotor; fast, tractor beam |

Read-only state:

| field | meaning |
|---|---|
| `rpm` | rotor speed 0..1 |
| `landed` | resting on its skids |
| `agl` | height above ground |
| `autorotating` | descending on a windmilling rotor |
| `rotorBroken` | the rotor has broken off |
| `magnet` | the `Magnet` |
| `search` | the `Searchlight`, or null |

Settable flags:

| flag | meaning |
|---|---|
| `searchOn` | `null` = automatic (on at night when crewed); `true` / `false` force it |
| `searchTarget` | an entity or position for the AI to aim the light at; the player's light follows the camera look |
| `ownsSpecial1` | true when special1 belongs to the controller (every helicopter: magnet / searchlight; jets: gear). `player_vehicle.js` then never toggles the siren on special1 — on a siren vehicle (police_heli) the horn button works the siren instead (no honk) |
| `noHold` | set while flying (helis / planes > 20 m AGL, UFO > 15 m): vphys does not hold the body over chunks without colliders while it is more than 8 m above the analytic ground |
| `spawnAirborne(opts)` | `G.vehicles.spawn(id, {airborne: true, alt, speed?})`: rotor at speed, collective trimmed, altitude hold at the spawn height (optional forward `speed`); hovers hands-off (±0.1 m over 5 s) with the engine kept alive until it lands or someone takes the stick |

Flight model:

- **Collective.** A climb-rate command (10 m/s up, 8 m/s down). Release it and the craft holds
  altitude; a soft-landing assist acts below 9 m.
- **Cyclic.**
  - A velocity command in the heading frame: tilt to move, auto-level.
  - Hands-off, it holds position (drift 0.27 m in 10 s).
  - At speed it flies a coordinated turn and weathervanes.
- **Lift efficiency.** Ground effect (under one rotor diameter) and translational lift.
- **Skids.** Real contacts plus friction, so the craft can sit on slopes, roofs and moving trucks.
- **Engine failure.** The craft autorotates; the collective spends rotor speed for the flare.
- **Damage.**
  - Rotor strikes (8-ray disc sweep against walls and ground) damage the rotor and finally break
    it, which emits `vehicle:rotorBroken`.
  - Touchdowns sinking faster than 6 m/s hurt.
- **Magnet** (`vs_air.js`).
  - `magnet.toggle()`, `attach()` (nearest vehicle within reach below, else a dynamic prop) and
    `release()`; `attached` and `load` (kg) report its state.
  - It uses a rope joint; the load's mass is added to the thrust need.
  - The ufo draws a beam (`model.setBeam`) instead of a cable.
  - Emits `vehicle:magnet { vehicle, target, attached }`.
- **Searchlight** (`vs_air.js`). An additive cone plus a ground spot (raycast every 0.12 s); the
  model's `searchlight` bone is aimed with it.
- **Rotor wash.** Dust or water spray under the craft, scaled by `G.quality`.

## Plane (`vehicle.controller`)

Read-only state:

| field | meaning |
|---|---|
| `kind` | `prop` / `sea` / `jet` |
| `Vs` | stall speed (also written to `def.stallSpeed` for the HUD) |
| `Vmax` | top speed |
| `Va` | airspeed |
| `agl` | height above ground |
| `airborne` | in the air |
| `onWater` | on the floats |
| `nContact` | gear contacts |
| `stalled` | the wing has stalled |
| `flaps` | flap setting |
| `gearDown` / `gearPos` | gear state and its 0..1 position |
| `takeoffDist` | length of the last take-off roll |

Method: **`setGear(down)`** — jet only; it refuses on the ground.

Aerodynamics and propulsion:

- **Lift and drag.** Lift is `kL·V²·CL(α)` with a stall break. Drag is `CD0 + K·CL²`, plus flaps
  and gear. Control authority scales with dynamic pressure.
- **Assists.**
  - The roll stick commands a bank angle; release it and the wings level.
  - Yaw is coordinated.
  - The pitch stick commands a pitch rate; release it and the flight-path angle is held
    (auto-trim, turn compensation, speed protection).
  - Stall recovery and assisted rotation.
- **Flaps and brakes.** Flaps deploy automatically below 1.6 Vs. Lift dumpers act on the ground
  under braking.
- **Gear.**
  - Per-wheel raycast springs with tyre friction, nose-wheel steering and brakes. A parked plane
    holds its brakes.
  - It works on runways, roads, fields and beaches.
  - Belly landings scrape on the hull colliders.
- **Thrust.** Propeller thrust falls off with speed. The jet keeps its thrust and gains with speed
  (ram term ∝ (u / Vmax)², `controller.ram`): the airframe drag is sized for `KINDS.jet.vref`
  125 m/s, so take-off, approach, flare and roll-out are unchanged, while the dry balance point
  is `vcap` 190 m/s (684 km/h). The afterburner (×1.3 on the static thrust) takes it to the def's
  216.7 m/s (780 km/h). The pitch stick is limited to `gLim` 5.5 g, so it stays usable at speed.
- **Airborne spawn** (`spawnAirborne({speed})`, `G.vehicles.spawn(id, {airborne: true, alt,
  speed?})`). In flight along the spawn yaw at `speed` (default ≈ 0.62 Vmax, never below
  1.45 Vs), engine spooled, throttle trimmed for level flight, retractable gear up. With nobody
  aboard it flies straight and level at that speed (`controller.cruise`) until a pilot, the
  autopilot or an AI takes over — altitude within ±1.5 m over 5 s.
- **Engine out.** The aircraft glides.
- **Seaplane.** Float buoyancy and a step/hump water drag that unloads with lift, plus keel and
  water rudder, allow water take-offs and landings.
- **Crashes.**
  - A sudden Δv over 17 m/s above 22 m/s, sinking over 14 m/s at touchdown, or hitting the water
    on wheels breaks and explodes the aircraft.
  - Sinking over 6.5 m/s at touchdown damages it.
- **Bail-out.** Leaving the seat in flight drops the player into skydive / parachute (player
  module).
- **FX.**
  - Jet: afterburner flame cones; contrails above 380 m; sonic boom past about 148 m/s (`thunder`,
    `shockwave`, camera shake).
  - Wingtip vapour under high load.
  - Prop / jet wash and touchdown tyre smoke.
  - Seaplane wake.

## Autopilot (`vehicle.autopilot`, `vs_air.js`)

Positions are `{x, z}` and altitudes are metres above the surface (ground or water) at the target.

| call | heli | plane |
|---|---|---|
| `hoverAt(pos, alt)` | holds the point | – |
| `flyTo(pos, alt, speed)` | flies there, then hovers | flies there, then orbits; from the ground it does the take-off roll, rotation, gear-up and climb |
| `orbit(target, radius, alt)` | circles a point or entity | same |
| `follow(entity, offset)` | station-keeps at an offset from a moving entity | same |
| `land(pos, runwayYaw)` | descends and settles | 1600 m approach fix at 120 m, then a 0.06 glide on the runway line, flare and roll-out with brakes |
| `stop()` | hands back to the stick | same |

- State: `active`, `mode` (`''` when off), `done`, `phase` (land: 0 fix, 1 final, 2 flare, 3 roll).
- While active it keeps the engine on and the vehicle in physics mode, and it suppresses
  vphys' idle shut-off.
- Planes need a clear approach. Both ends of the main runway are clear since world-geo's
  `RUNWAY_CLEAR` zone (verified 2026-12-09, q=low, autopilot `land` from an airborne spawn 2.6 /
  3.6 km out at 220 m): from the west (`runwayYaw = +π/2`, heading east) the prop plane touches
  down at 139 km/h, −0.4 m/s and rolls 112 m; the jet at 182 km/h, −0.7 m/s, 155 m, no damage.
  From the east (`runwayYaw = −π/2`) prop 142 km/h / 119 m, jet 188 km/h / 162 m (the jet took
  5 % damage on that touchdown in this run — a firm landing, not an obstacle).

## Tank / APC (`tank.js`, class `tank`)

Tracked skid-steer on a free dynamic body (tank 48 t, apc 18 t from the defs). The hull collider is
raised so only the suspension carries it: five rays per side (tank) or one per road wheel (apc),
spring `k = m·g / n / sag`, critical-ish damping, bump stops.

- **Drive.** A speed controller per track pair with a power curve and a µN cap. Lateral grip
  scrubs sideways speed. Steering is a yaw-rate controller, so with `throttle 0` and `steer ±1`
  the tank turns on the spot (neutral steer, ≈ 0.65 rad/s, < 0.1 m drift). Brake held when
  slow means reverse.
- **Crushing.** While moving, vehicles lighter than 30 % of the tank (26 % for the apc) whose
  footprint overlaps the hull are crushed:
  - their colliders get a solver group that ignores the tank (no launch), and the tank rides over
    them on a support height;
  - they take `dealDamage(o, max(600, 0.7·maxHealth), {type: 'crush'})`, `damageZone('roof', 1)`,
    `model.setDamage('roof', 1)`, broken glass and a flattened model (`group.scale.y` → 0.58);
  - occupants take 300 (the player 45);
  - `vehicle:crush {vehicle, target, instigator}` is emitted.

  The solver groups are restored 0.6 s after the car leaves the footprint. People and animals in
  the footprint take 420 crush damage once a second.
- **Pushing / breaking.** Every 0.15 s at speed it calls `G.props.breakAll(pos, r, info)`,
  `G.vegetation.breakAll(pos, r, info)` (or `knockDown`) and breaks prop entities in front of
  the hull. All of these hooks are optional.
- **Armour.** Damage scaling comes from vphys (`armored`): bullets ×0.05, explosions ×0.55,
  crush ×1. Only explosives and other tanks matter.
- **Turret.**
  - `controller.turretYaw` and `barrelPitch` slew toward the solved ballistic aim at 0.62 /
    0.32 rad/s for the tank, 1.25 / 0.9 for the apc.
  - Barrel limits are −0.12..0.34 rad (tank) and −0.14..0.95 (apc).
  - The aim point is the camera ray for the player (`castShot` to 1200 m), else
    `weaponSet.aimTarget` plus lead.
  - Guns fire only when `weaponSet.aligned(w)` (yaw error < 0.018, pitch < 0.012).
- **Weapons.**

  | vehicle | weapon | notes |
  |---|---|---|
  | tank | `tank_cannon` 主砲 | shell projectile (250 m/s, gravity, radius 7.5, 420 / 1900 direct); 4.5 s reload; 32 kN·s hull recoil; muzzle flash, blast smoke, flame tongue, ground dust ring, shake / camera kick |
  | apc | `apc_cannon` 機関砲 | autocannon, 4 rounds/s, 30 rounds, 4 s reload |
  | both | `coax_mg` 機銃 | hitscan through `G.combat.fire(…, 'minigun', …)` |

  Touch buttons: `attack` fires the main gun; `special1` / `aim` fire the MG.
- **APC extras.**
  - 6 seats, all in `defs.apc.seats` (driver, gunner, 4 troops); nothing is appended at run time.
  - The rear ramp opens on enter / exit.
  - It swims (hydro hull) with water-jets up to 3.2 m/s and a trim vane, and sets
    `handlesWater` (`flags.amphibious`).
- **Visuals.**
  - Track UV scroll comes from the model animator; `setTracks` is used only while slipping.
  - Dust or snow is thrown behind the tracks by surface, plus a swim wash.
  - The `_tracks` clatter loop plays.
  - Hatches open while crewed; the commander hatch opens on exit.
- **HUD.** `vehicle.hud` adds `speed`, `turret` (deg), `weapon`, `reload` (0..1), `ammo`.
- **Camera.** `cameraHints = {dist 10, height 3.2, pitch 0.22, lag 0, fov 64, turret: true}`.

## Hover car (`hover.js`, class `hover_car`)

Registered by id, so it wins over `flags.controller = 'heli'`. Input context `car`.

- **Lift.** Four pads ray-cast to `max(ground, water)` and spring-damp to 0.8 m. With the engine
  off it floats on water (≈ 0.2 m) and settles on land. `handlesWater = true`.
- **Drive.** Thrust to a target speed with slidey lateral grip; handbrake strafes; yaw-rate
  steering.
- **Boost.** `boost` (special2 / sprint) gives 3.5 s of charge, 1.22× top speed and 1.9× thrust;
  the thrusters switch to flame jets.
- **Jump.** Player `special1` (ジャンプ), or AI `controls.lift > 0.5`: an m·10.5 impulse with a
  1.1 s cooldown.
- **Visuals.**
  - Bank and pitch via `vehicle.visual`, plus a hover bob.
  - Over land: pad dust and sparkles. Over water: mist plus a rooster-tail wake of `water_jet`
    droplets and spray.
  - Cyan thruster particles.

## UFO (`ufo.js`, class `ufo`)

Anti-gravity flight: gravity is cancelled and the stick is a velocity command in the heading frame.

- **Flight.**
  - Cruise is 58 m/s; holding the stick past 0.9 for 1.2 s, or `boost`, warps toward
    `def.maxSpeed`.
  - `lift` climbs or sinks at ±26 / 22 m/s; altitude and position hold when centred.
  - Inertia damping `a = (vT − v)·1.8`, capped at 24 + 10·warp m/s².
  - The craft leans into acceleration; landing gear deploys below 5 m.
  - The AI flies it through `vehicle.autopilot` like a heli.
- **Tractor beam** (`controller.beam`, special1 toggles トラクタービーム / ビーム解除).
  - `engage()`, `release()`, `toggle()`; `captured` (up to 8), `lifted` (total ever captured).
  - It captures npcs, animals, vehicles ≤ 6 t and dynamic props / pickups inside the cone, never
    the player or occupants.
  - Bodies are pulled to a turning column under the hull with anti-gravity and tumble. Living
    entities are lifted kinematically (ragdolled, screaming / mooing).
  - On release, bodies get their gravity back. Living entities fall under gravity and take landing
    damage `(v − 9)·9`.
  - Visuals and sound: shader cone, ground ring, sparkles, dust / spray, a hum
    (`G.audio.engine('ufo')`). `vehicle:magnet` is emitted on engage and release.
- **Death ray** (`death_ray` 怪光線, `attack`).
  - A hold-to-fire ray with 6 s of energy, a 2.2 s overheat, and recharge after 0.8 s idle.
  - It burns along its hit line:
    - `dealDamage` of type `fire` (60 per tick to vehicles, 24 to others, every 0.1 s);
    - it ignites the entity after 1.2 s, and `G.fire.ignite` runs on the ground track;
    - it leaves scorch decals, sparks and embers.
- **Cloak** (special2, `controller.setCloak(on)`). Materials shimmer transparent and
  `vehicle.cloaked = true` (police sight can read it).
- **Secret.**
  - On nights (21–4 h) within 450 m of a farmland field site, a landed UFO waits in a crop circle.
  - The first boarding shows the notification 未確認飛行物体を手に入れた….
  - It despawns by day once the player is more than 600 m away.
  - `G.debug.noSecrets = true` disables it.
  - Statics: `UfoController.secret`, `secretSite()`. Public: `G.vehicles.ufoSecretSite()` →
    `{x, y, z, id: 'ufo_site', poi}` (copy) or `null` — the field 70–205 m from the first farm
    POI (sorted by id), the same site the secret tick uses.
- **Night read.** The underside carries two emissive rings, an emitter ring, lens studs and two
  additive glow discs just below the hull skin, so the craft reads from below at night at q=low
  and q=high. Below 55 m AGL (engine on, not cloaked, within 300 m of the view) a soft additive
  pool lights the ground under it (`controller.poolMesh`, radius 4.2 m + 0.3 × AGL, stronger at
  night).
- **Airborne spawn.** `G.vehicles.spawn('ufo', {airborne: true, alt})` hovers at `alt` with the
  drive on.

## Vehicle weapons (`vs_weapons.js`, system `vehicleWeapons` 62.7)

Every special vehicle has **`vehicle.weapons`**, an array that is empty when the vehicle is unarmed.
Armed ones also have **`vehicle.weaponSet`**. The player and the AI share one path:

```js
v.weaponSet.setAimTarget(entityOrPoint); // AI: aim (turrets slew, free guns swing, lead applied)
v.weapons[0].fire();                     // primary  (player: attack)
v.weapons[1].fire();                     // secondary (player: aim / special1)
```

**`Weapon`**:

| member | meaning |
|---|---|
| `id`, `name`, `kind` (`proj` \| `hitscan` \| `ray`) | identity |
| `fire(target?)` → bool | true when a shot / salvo / beam tick left; turret guns fire only once aligned |
| `ready`, `progress` (0..1), `cooldown`, `reloading`, `ammo`, `magazine` | readiness and reload state |
| `energy`, `overheat`, `firing` | rays only |
| `stop()` | stops the weapon |

**`WeaponSet`**:

| member | meaning |
|---|---|
| `list` | the weapons |
| `aimPoint`, `aimValid`, `aimTarget`, `lockTarget` | aim state |
| `setAimTarget(t)` | sets the AI aim target |
| `instigator()` | driver or gunner |
| `playerGunner()` | whether the player is the driver or gunner |
| `stopAll()`, `dispose()` | stop all weapons; dispose the set |
| `tapHold` | jet: tap = primary, hold = secondary |

Projectiles are a pool of 64 drawn as one additive instanced mesh. Each fixed tick they integrate
(gravity / thrust / homing), sweep-cast (`castShot`, which skips the owner and its occupants) and
check for water. On impact they deal direct `dealDamage(type 'explosion')` to the hit entity and
call `G.combat.explode(point, {radius, damage, force, instigator, source: owner})`.

| kind | speed (m/s) | radius (m) | damage / direct |
|---|---|---|---|
| `shell` | 250 | 7.5 | 420 / 1900 |
| `ac` | 400 | 2.8 | 80 / 170 |
| `rocket` | 70 → 190 | 5.5 | 260 / 520 |
| `missile` | 90 → 320, homing | 6.5 | 340 / 900 |

Hitscan guns go through `G.combat.fire(shooter, gun, origin, dir, {spread, range})`.
Every shot emits `weapon:fire {weapon, shooter, origin, dir}`, a `gunfire` stimulus and, for the
player, `G.police.reportCrime('gunfire')`. Helpers: `launch(kind, owner, origin, dir, opts)`,
`castShot(owner, origin, dir, maxDist)`, `ballisticDir(from, to, speed, gravK, out)`,
`G.vehicleWeapons.count / active() / clear()`, `clearOwner(vehicle)` → number removed. A despawned
vehicle takes its in-flight projectiles with it (`vehicle:despawn` → `clearOwner`; projectiles
homing on it lose their target).

**Gunner sight** (`vs_sight.js`). A DOM overlay in `G.ui.layer('hud')` while the player crews an
armed vehicle. It shows:
- a reticle (`gun` / `ray` / `air`);
- a reload or energy ring (cyan when ready, coral while reloading);
- a secondary bar;
- the barrel impact marker (turrets);
- an info pill: 装填中 / 発射可能 / 照射中 / オーバーヒート.

## Armed variants (`vs_armed.js`)

Armed variants are created when `def.flags.armed` is set or the spawn opts carry
`{armed: true}`. `police_heli` and `news_heli` always stay unarmed (searchlight only).

| vehicle | weapons | buttons |
|---|---|---|
| attack helicopter (`helicopter` + armed) | stub wings with two rocket pods: `heli_rockets` ロケット, 2-round salvos, 14 rounds, 6 s reload, ±0.28 rad cone; chin gun `heli_gun` 機関砲, swivels ±70° toward the aim; the magnet is disabled | `attack` = rockets, `special1` / `aim` = gun |
| armed jet (`jet` + armed) | four wing missiles `jet_missile` ミサイル, homing on a locked vehicle in a 20° nose cone (lock after 0.6 s, `hud.lock`), 9 s reload; nose cannon `jet_gun` | `attack`: tap = missile, hold = cannon; `aim` = cannon |
| armed boat (any boat + armed) | bow gun `boat_gun` | AI, or desktop `aim` |

HUD fields: `weapon`, `weaponName`, `reload`, `ammo`, `weapon2`, `reload2`, `ammo2`.

## Polish shared by all special vehicles

- **CCD.** vphys enables CCD for fast defs. Projectiles sweep-cast.
- **Water entry.** Aircraft hitting the water fast (`waterEntry` in `vs_fx.js`) throw a splash, spray
  and sound. Heli and UFO do it here; the plane already handles it with its own hydro floats.
- **Rail / ambient modes.** `onMode(mode !== 'physics')` parks FX, drops beam captives and
  releases crushed cars.
- **Wrecks.** `onWreck` stops weapons, beams and cloak. Smoke and fire come from vphys like
  road vehicles.
- **FX emitters.** `FxSet.ensure(key, preset, scale, cull, color)` returns a parked emitter
  without per-frame allocations.

## Events

- `vehicle:magnet { vehicle, target, attached }` (heli magnet, UFO beam)
- `vehicle:rotorBroken { vehicle }`
- `vehicle:crush { vehicle, target, instigator }` (tank / apc ran over a car)
- `weapon:fire { weapon, shooter, origin, dir }` (every vehicle weapon shot; hitscan guns also through `G.combat.fire`)
- `explosion` (from `G.combat.explode`, projectile impacts)

Vehicles still use the generic vehicle events (`vehicle:spawn`, `vehicle:despawn` and the others).

## Measured telemetry (dev harness, q=low)

| vehicle | result |
|---|---|
| boats (calm, top speed vs def) | speedboat 110/110, jetski 100/100, fishing_boat 44/44, yacht 62/62 km/h; float level |
| jetski (storm) | wave jumps about 0.4 m high, 0.6 s air; no flips |
| helicopter | climb 9.4 m/s; hands-off drift 0.27 m / 10 s; cruise 190 km/h (max 230); hoverAt settles to ±0.3 m |
| helicopter magnet | carries a sedan (1460 kg) at 18 m |
| helicopter autorotation | about −11 m/s, survivable landing |
| prop plane | take-off roll 220–270 m at about 110 km/h; climb about 6 m/s; cruise 252 km/h |
| prop plane (stall, turn) | stall 80 km/h; 60° bank turn holds altitude |
| prop plane autopilot landing | touchdown 139–142 km/h at −0.4..−0.6 m/s, roll 112–119 m (from an airborne spawn, both runway directions; 112 km/h / 71 m from a low circuit) |
| jet | take-off roll 411 m, lift-off at 189 km/h, 13.7 m/s climb 12 s later; level flight from 172 m/s: 185 m/s (666 km/h) dry after 30 s (balance point 190 m/s = 684 km/h), 206.5 m/s (743 km/h) after 22 s of afterburner (balance point 216.7 m/s = 780 km/h, the def); altitude drift < 10 m hands-off |
| jet autopilot landing | touchdown 182–188 km/h, roll 155–162 m (both runway directions) |
| airborne spawn (5 s hands-off) | helicopter / police_heli ±0.1 m; prop_plane −1.3 m at 45 m/s; jet +0.5 m at 118 m/s, gear up |
| seaplane | water take-off about 31 s / 500 m at 98 km/h; water landing at 139 km/h stops afloat |

| tank | 38 km/h after 6 s; neutral turn 1.9 rad / 3 s, 0.01 m drift; cannon shell lands within ≈ 4 m of a ground point 90 m away |
| tank crush | sedan 1011 → 303 hp, roof 1, flattened to 0.58; the tank drives over it |
| apc | 42 km/h after 5 s, 6 seats |
| hover_car | 0.6 m over land and over water, 113 km/h, jump ≈ 3.8 m, floats with the engine off |
| ufo | holds 14 m; beam lifts a kei car + cow > 10 m in 4 s, drops them; 288 km/h after 3 s, damped to 28 km/h in 3 s |
| attack heli | rockets (2-round salvo) + chin gun at 30 m hover; police_heli unarmed |

Smoke scenarios: `tools/smoke.d/66_vspecial.mjs` (boats, heli, planes; final wave: police heli
siren button, jet top speed, airborne spawns, projectile cleanup, `ufoSecretSite`, apc seats),
`tools/smoke.d/67_vspecial2.mjs`
(tank / apc / ufo / hover car / armed heli / armed jet).
