# vspecial — boats, helicopters, aeroplanes

Class controllers registered with `G.vehicles.registerClass(name, Class)`:

| file | class | systems (order) | vehicles |
|---|---|---|---|
| `src/entities/vehicles/boat.js` | `boat` | `vehicleBoat` | speedboat, jetski, fishing_boat, yacht, `flags.controller = 'boat'`, amphibious craft in the water |
| `src/entities/vehicles/heli.js` | `heli` | `vehicleHeli` (62.4) | helicopter, police_heli, news_heli, `flags.controller = 'heli'` (hover_car → style `hover`, ufo → style `ufo`) |
| `src/entities/vehicles/plane.js` | `plane` | `vehiclePlane` (62.5) | prop_plane, seaplane (floats), jet (retractable gear, afterburner) |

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
| `ownsSpecial1` | true when special1 is the magnet; a player-side siren toggle should skip it |
| `noHold` | set while flying high, so vphys should not hold the body outside physics chunks |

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
- **Thrust.** Propeller thrust falls off with speed. The jet keeps its thrust, and the afterburner
  (×1.45) takes it to about 150 m/s.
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
- Planes need a clear approach. Land from the east on the main runway (`runwayYaw = -π/2`): a
  tall structure blocks the west approach.

## Events

- `vehicle:magnet { vehicle, target, attached }`
- `vehicle:rotorBroken { vehicle }`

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
| prop plane autopilot landing | touchdown 112 km/h at −0.5 m/s, roll 71 m |
| jet | take-off 510 m at 200 km/h; about 450 km/h clean, 485–520 km/h with afterburner at low altitude |
| jet autopilot landing | touchdown 203 km/h, roll 169 m |
| seaplane | water take-off about 31 s / 500 m at 98 km/h; water landing at 139 km/h stops afloat |

Smoke scenario: `tools/smoke.d/66_vspecial.mjs`.
