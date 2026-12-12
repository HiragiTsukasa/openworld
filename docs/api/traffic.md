# traffic: AI drivers, road traffic, parked cars, emergency services

Module `traffic`, ARCHITECTURE §15. It runs as two systems:

| file | system (order) | role |
|---|---|---|
| `src/entities/traffic.js` | `traffic` (72) | Population manager for ambient traffic, parked cars, LOD, accidents, the starter car and services. |
| `src/entities/aidriver.js` | `aiDrivers` (73) | Reusable AI driver that can be attached to any vehicle. |
| `src/entities/trf_path.js` | | Lane and junction-connector polylines, `PathCursor` and `PathSamples`. |
| `src/entities/trf_persona.js` | | Driver personalities. |
| `src/entities/trf_react.js` | | Reactions: panic, sirens, honks, aiming, crashes, the bonnet rider, road rage. |
| `src/entities/trf_occupants.js` | | Visible drivers and passengers (NPCs) near the camera. |
| `src/entities/trf_services.js` | | Ambulance, fire engine, tow truck and police dispatch. |
| `src/entities/trf_transit.js` | `transit` (72.5) | Public transport and ambient air / sea traffic (`G.transit`, stage 2). |
| `trf_taxi.js`, `trf_bus.js` | | Taxi rides; bus lines, stops and boarding. |
| `trf_rail.js`, `trf_rail_model.js` | | ムゲン環状線 monorail: line, stations, trains, car model. |
| `trf_air.js`, `trf_air_model.js` | | Airliners, general aviation, helicopters, light planes; airliner model. |
| `trf_sea.js`, `trf_sea_model.js` | | Boat lanes, ferry route; ferry model. |
| `trf_race.js` | | `G.traffic.spawnRacer` / `G.traffic.convoy`. |
| `trf_tutil.js`, `trf_geo.js` | | `Path3`, fillet / resample, speed profiles, `NavLights`; geometry builder. |

Nothing allocates per frame:
- Drivers keep their own scratch buffers.
- Connectors are cached.
- Paths (A*) are queued and limited to `G.aiDrivers.pathsPerFrame` per frame.

`G.aiDrivers.telemetry.tickMs` holds AI time per tick as an exponential moving average. It is about 0.05–0.15 ms with 24 vehicles on `high`.

## G.aiDrivers

`attach(vehicle, opts) → driver` replaces any existing driver of that vehicle. The driver steers only through `vehicle.setControls()` when in physics, or `vehicle.setRailTransform()` when in rail mode. It never touches the body, so cars, trucks, buses, bikes and bicycles all work. It sets `vehicle.ai = driver` and `vehicle.autoReverse = vehicle.autoPromote = false`.

**opts**
- `mode` (default `'cruise'`)
- `target`
- `speedFactor` (default 1)
- `aggression` (0..1, default 0.3)
- `persona`
- `tactic`
- `siren`: makes it an emergency driver and turns the siren on.
- `rail` (default true): allows cheap rail mode when far.
- `lane` and `s`: the start lane (an id or a lane object) and the arc length on it.
- `dest {x, z}`: a destination for `goto`.
- `checkpoints`, `loops`
- `onArrive(driver)`, `onCheckpoint(driver, i, lap)`, `onHopeless(driver, why)`
- `force`: drive even with a character in seat 0.

**Other members**
- `of(vehicle)`: returns that vehicle's driver, or null.
- `list`: the active drivers.
- `clear()`

**Tunables**
- `physicsRadius` 62: vehicles closer than this to the player want physics.
- `railRadius` 95: physics vehicles go back to rail beyond this.
- `maxPhysics`: 6, 8, 10 or 14 by quality.
- `occupantRadius`, `maxOccupants`: visible NPC drivers and passengers.
- `pathsPerFrame` 1
- `reactScale`: multiplies every reaction radius.

**Telemetry and debugging**
- `telemetry` fields: `vehicleSeconds`, `collisions` (vehicle-vs-vehicle contacts with dv ≥ 2 involving an AI), `latErrSum` / `latErrN` / `latErrMax`, `signalCrossings`, `redRuns`, `redRunsIntended` (reckless personas), `lateAmber`, `paths`, `pathMs`, `tickMs`, `peakMs`, `mutual` (mutual-leader standoffs resolved), `kturns` (three-point turns started), `dodges` (in-lane swerves round small obstacles), `recovers` (reverse-and-steer recoveries), `reroutes` (a stuck `goto` / `race` / `pursue` car tried a new route instead of giving up), `giveUps` (`stuck` give-ups).
- `resetTelemetry()`
- `debugLog`: an array to collect anomalies, or null.

### Modes (`driver.setMode(mode, target?, opts?)`)

Any other mode name warns once (`unknown mode`) and falls back to `cruise`.

| mode | behaviour |
|---|---|
| `cruise` | Random route along lanes. Straight on is preferred. Slow vehicles avoid expressways; trucks avoid alleys. |
| `goto` | `target` is a position or entity, or use `setDest(x, z)`. The A* route is queued and starts from the lane the cursor is on (on a connector: the lane it leads to), not from the lane nearest to the car, so a car just past a junction never gets a route back round the block. Very long detours for short hops drive directly. `onArrive` fires on arrival, or when the car is blocked within 30 m of the destination and cannot get closer (3.5 s still, probe hit). |
| `flee` | Away from `target` or the threat: lanes leading away, high speed, runs reds carefully. |
| `pursue` | Chases `target`. Far away it follows a periodic route; close up it steers directly. The tactic follows aggression: `tail` (keeps distance), `follow`, `pit` (nudges the rear quarter), `box` (cuts in front), `ram`. A target on foot is closed in on and stopped next to. `setTactic(t)` overrides. |
| `ram` | Full-speed direct ramming. |
| `escort`, `follow` | Stays behind `target` and matches its speed: about 7 m gap for `follow`, 12 m for `escort`. |
| `race` | `setCheckpoints([{x,z}...], {loops, onCheckpoint})`. Brakes for curvature (v² = v_c² + 2bd) and uses nitro on straights. |
| `park` | Uses `target` as a parking spot `{x, z, yaw}` if given, otherwise pulls over to the kerb and stops. |
| `stop` | Comfortable stop, then holds (hazards stay on if set). |
| `bus` | Cruises and stops at `bus_stop` POIs. |
| `taxi` | Cruises with random kerbside stops. `stopAt(p, wait, cb)` is a scripted stop. |

**Other driver methods and fields**
- `setTarget(t)`, `setDest(x, z, {onArrive})`, `setPersona(id)`
- `pullOver(sec)`: kerbside stop.
- `panic(from, sec)`: switches to flee.
- `detach()`
- Read-only fields: `mode`, `persona`, `lod` (`physics` or `rail`), `react`, `curSpeed`, `cur` (a `PathCursor`), `latOff`, `latErr`, `leadGap`, `stopGap`, `stopKind` (`rule`, `lc`, `lat`, `kturn`, …), `yieldTo` / `yieldWhy` (the vehicle this car gives way to at a junction this think, and why, e.g. `exit` for spill-back; null when none), `kturn` (the three-point turn in progress, `{phase, …}`, or null), `long` (length > 7 m or heavy: buses, trucks), `tracked` (tanks).
- `describe()`: a one-line state string for debugging.

### Driving model

**Lane following**
- Pure pursuit from the rear axle along lanes and junction connectors (9-sample polylines from `roads.connectorPoint`, cached).
- Look-ahead is 3.5 + 0.75·v m, shorter inside junctions.
- Lateral offsets (kerb stops, bicycles, passing) ease in at a limited rate.
- A car never enters a junction half-way between lanes; it finishes the lateral move at the stop line first.

**Speed**
- IDM over the leader gap and the stop gap: s* = s0 + vT + vΔv / (2√(ab)), with per-persona s0, T, a and b.
- The desired speed is the lane limit × persona × `speedFactor`, capped by the curvature braking points ahead.

**Leaders**
- Vehicles: their footprint is rotated into the path frame, so a car standing across the road blocks it.
- Characters on or stepping into the path.
- A probe for static, prop and debris colliders inside the corridor. Six slots take turns every 0.1 s: the centre at knee and bonnet height, both front corners and half-way to them at knee height. Each is a thin sphere cast (r 0.16 m) that follows the road grade and ignores the road surface, and it remembers where across the lane it hit. Off the lanes (direct driving) a sphere cast nearly as wide as the car is used instead, so trunks and posts beside the centre line are seen.
- **Dodging small obstacles:** when the probe hits (a bin, a bicycle rack, a fallen sign) with more than 25 m of lane left, the car moves its lateral goal past the hits on the freer side, within the lane plus a little of the next lane or kerb strip, and only when a side check sees that side empty. It returns to the lane centre once the obstacle is behind. No discretionary lane change starts while dodging.

**Junctions and signals.** Left-hand traffic.
- **Signal:** stop at red. On yellow, go only when the car cannot stop comfortably (the "amber gamble"); a car that took the gamble clears the line during the all-red. Right turns yield to oncoming traffic. Spill-back: a car does not enter when its exit is blocked.
- **Stop sign:** full stop of at least 0.7 s, then gap acceptance.
- **Yield:** slows down, then gap acceptance.
- **Priority / none:** right turns and unmarked junctions check for conflicts.
- **Gap acceptance** looks at cars already inside the junction on crossing connectors, approaching cars with priority within the persona's time gap, and non-AI vehicles near the node. A car never yields to one that is itself yielding to it or queued behind it (`o.yieldTo === this` / `o.lead === this`): such pairs used to wait for each other in the box for ever.
- **Patience:** the junction wait timer counts real time in both rail (about 4 Hz) and physics thinking, and only while the car is stopped at the line.
- **Mutual leaders:** two cars that each see the other as the vehicle ahead (crossing paths in a junction cluster) are resolved after 2.5 s. The one on a connector (else the lower id) ignores the other for 6 s and creeps through at ≤ 4 m/s.
- Connectors that loop back, which occur in overlapping junction clusters, are avoided whenever there is a choice.
- Emergency vehicles and panicking drivers cross reds slowly, yielding only to traffic already in the box.

**Lane changes**
- Overtaking slow leaders; drifting back to the kerb lane on open roads.
- Mandatory changes for the route, holding at the line if a change is not done in time. A car standing (< 0.5 m/s) at the lane end for a required change gives it up after 12 s: it drops the change, sets `_needReroute` (with a destination; the new route is requested once ≥ 3 s have passed since the last one) and calls `replan()`, driving on where its lane leads.
- Every change is checked against gaps ahead and behind in the target lane.

**Blocked**
- A queue is not a blockage. A leader stopped at a red light, waiting for a lane change, queued behind an active car, or a bus dwelling at a stop does not count as blocking, however long it waits. Only a parked, stopped, hopeless or reacting leader, or one still for more than 10 s that is not queued (75 s in any case), lets the car pass or back out. An emergency vehicle under siren (or a fleeing car) treats a queue still (or creeping below 1.5 m/s) for 1.5 s as a blockage, so it overtakes queues. The swerve clears the leader where it actually stands across the lane (measured along the leader's heading), so a car pulled over to the kerb needs only half a swerve. Under a siren a car never overtakes on the kerb side.
- Gridlock (`_cycleYield`): when the chain of stopped leaders (up to 6 cars) loops back to the car, the member furthest out of its lane (largest lateral error; ties: highest vehicle id) treats it as a blockage after being still for 6 s. Only that one steers round or backs out; the others keep queueing.
- Honks, with an annoyed speech bubble at a player blocking the road.
- Road rage: a reckless driver gets out and confronts the player.
- After a delay based on patience (shorter in panic or under siren), the car backs up a little, passes on the free side, and returns once the obstacle is behind it.
- It never passes at a stop line, never passes on the kerb side without a lane there, and gives pedestrians 5 s longer.

**Hill starts:** grade feed-forward on the throttle, and the brakes stop a roll-back before the car pulls away.

**Pulling away:** below 4 m/s on plain lanes the steering lock is capped (0.25 + 0.12·v). A car starting from the kerb or after a stop aligns with the lane tangent instead of swinging wide across the road.

**Long vehicles** (`long`: buses, trucks) swing 0.75 m wide on kerb-side (left) turns, so the body and rear overhang clear the inner corner where bollards, racks and planters stand. They recover for longer (see Recovery), and a bus queueing or dwelling at a stop never counts as blocking the car behind it.

**Bicycles:** the speed cap (0.45 of the lane-limit factor) rises with the climb ahead (+3 × grade, measured over about 12 m of path), so an AI bicycle holds ≥ 3 m/s up a 6 % street. Bicycles keep to the kerb side of the lane (not while dodging) and never three-point turn.

**Three-point turns:** a U-turn connector narrower than the vehicle's turning circle (`w/2 + 0.6 < turnRadius(2)`, typically at dead ends) is not driven as one arc. The car stops 1.5 m short of the lane end and turns round in moves: forward on full lock, reverse on the opposite lock, forward again. It switches move when a bumper ray (static, prop, vehicle, debris) or the kerb edge is within 0.8 m, after 1.4 s stuck, or after 8 s. It finishes when the heading is within 0.3 rad of the exit lane and rejoins it there, and gives up after 40 s or 4 cycles. A car promoted to physics half-way round a tight U-turn finishes it the same way. Physics is held for the whole manoeuvre.

**Tracked vehicles (tanks, `def.class === 'tank'`):** the controller reads throttle as a target-speed fraction and steer as a yaw rate, and brake at a standstill means reverse. The AI therefore never brakes below 1.3 m/s (it holds with zero throttle), pivots on the spot when the target direction is more than 0.7 rad off, and steers proportionally otherwise. Every U-turn fits (a pivot turn), and stuck recovery pivots away from the contact instead of reversing.

**Recovery**
- Stuck: reverses with steering away from the contact, never into a vehicle behind it, at most 3 times per 30 s (4 for long vehicles, which also reverse longer, 2.6–3.4 s instead of 1.4–2.2 s, with more throttle). The contact side comes from the last collision point within 6 s, else from two front-corner feeler rays; the reverse steers so the nose swings away from it. After the reverse the cursor is re-snapped to the nearest lane (`acquire(30)`). Stuck
  means "not moving" (speed), "pushing" (throttle, no speed) or **no progress**: wanting to go
  with < 1 m covered in 4 s (a car wedged on debris jitters and reads as speed).
- Dead ends: cruising cars avoid lanes that only continue by a U-turn (weight × 0.02 when there
  is another choice; fleeing × 0.05) and ambient cars never spawn on them — the turn-around is
  tighter than a car's turning circle.
- Flipped for more than 3 s: hopeless.
- Two-wheelers: when the occupant LOD releases the visible rider (beyond `occupantRadius` of the camera) the bike controller would mark a moving bike `fallen` (no drive, lying on its side). The driver clears that flag unless the bike collided within the last 2 s, so only a real crash leaves it lying. (This was the main source of `stuck` give-ups by scooters in downtown soaks.)
- Off the road: re-acquires the nearest lane, or drives directly.
- Stuck when long blocked with no way round (and the leader is not just queued or at a stop): backs out towards the lane, then gives up.
- Before giving up `stuck`, a car with a destination (`goto`, `race`, `pursue`) drops its route and asks for a new one, once (`telemetry.reroutes`). Only a second failure makes it hopeless.
- **Invalid cursor in recovery (root cause):** `_physTick` invalidates the cursor when the car is more than 30 m off its path with no lane within 30 m (pushed off the road, thrown by an explosion). The think step then kept the last `vDes` and steering target, so the stuck detector fired and `_recover` walked an invalid cursor. Now a car with an invalid cursor that cannot `acquire(40)` drives directly towards the nearest lane within 160 m (`_rejoin`, 6 m/s) until it can re-acquire. The recovery guard (`cur.valid ? cur.walk() : null`) stays, and every recovery ends with a re-snap.
- Hopeless cars emit `traffic:hopeless {driver, vehicle, why}`. They stop with hazards on and become a frozen body (free, still solid); others pass them. A stuck car retries every 14 s. The traffic manager despawns hopeless cars once unseen.

**Rail mode (far):**
- The same longitudinal model at about 4 Hz thinking.
- Positions are set kinematically along the lane polyline: rear axle on the path, front axle one wheelbase further on.
- The vehicle is promoted to physics within `physicsRadius`, nearest first, within `maxPhysics`. It also leaves rail when held by an impact (`setRailTransform` returns false).

### Personalities (`trf_persona.js`)

| persona | traits |
|---|---|
| `calm` | Default, polite. |
| `hurried` | Faster, shorter gaps, more lane changes; more common at rush hour. |
| `timid` | Slow, long gaps, waits long at junctions. |
| `reckless` | Fast; sometimes runs reds; honks; road rage; hit-and-run. More common at night and in the neon district. |
| `elderly` | Slow, brakes early, gets out after a crash. More common in villages. |
| `pro` | Emergency services. |
| `racer` | Race mode. |

### Reactions (`trf_react.js`, from `stimulus` and `vehicle:collision`)

- **Gunfire, explosion or scream:** panic (flee mode with hazards). A driver boxed in within 22 m abandons the car instead: they get out and run, and the car is left with its doors open (`traffic:abandoned`).
- **Siren from behind on the same carriageway, or oncoming:** pulls over to the kerb and stops until the vehicle has passed, then merges back when the lane behind is clear. Only cars within 10 m of the emergency vehicle's line react (not a parallel street). On a multi-lane carriageway the car changes to the kerb lane promptly. The emergency vehicle straddles the centre line (lane centre − (width/2 − 0.1) m) and, when a queue still blocks it for 1.5 s, overtakes it at up to 9 m/s. A pulling-over car only stops once it is physically at the kerb (|latErr| < 0.6 m), not half-way across two lanes.
- **Honked at from behind:** moves on, or gets annoyed (speech bubble, honks back). Honk chains form in jams.
- **Aimed at (player within 14 m):** hands up (stays still), or floors it.
- **Player on the roof or bonnet:** brake-check and swerves.
- **Crash:** the at-fault driver either drives off (hit-and-run) or both stop with hazards and argue next to the cars; a reckless driver may attack. Both then drive on. A driver carrying the player as a passenger (taxi, bus) only apologises and drives on.
- **Crash, fire or corpse nearby:** rubber-necking (slows down).

## G.traffic

**Members**
- `setDensity(d)` (0..1)
- `setAmbient(on)`: ambient traffic, parked cars and automatic service dispatch. Off in test mode (`?test=1`); tests call `setAmbient(true)`. Turning it off removes the ambient and parked cars.
- `spawnAI(defId, opts) → Vehicle | null`. Takes `{lane, s}` or `{pos, yaw}`, plus `mode`, `persona` / `preset`, `target`, `dest`, `speedFactor`, `aggression`, `tactic`, `siren`, `rail`, `keep` (never auto-despawned, never LOD-swapped), `color`, `seed`, `lod`, `speed` (initial m/s), `occupants` (false = no visible NPCs), `checkpoints`, `onArrive`, `persistent`, `armed` (passed to `G.vehicles.spawn`: weapons on helicopters, boats and jets that support them; omitted = the def's default).
- `spawn(id, opts)`: legacy alias with `keep: true`.
- `remove(v)`, `clear()` (all traffic, parked cars and service jobs), `clearParked()`, `clearNear(pos, r)` (not persistent vehicles, not the player's).
- `dispatch(kind, pos, {target, delay, onDone, force}) → job | null`
- `stageAccident(pos?)`: two damaged cars arguing.
- `spawnStarter(id)`
- `spawnRacer(defId, route, skill, opts) → {vehicle, driver, skill, finished, progress(), remove()}`. `route` = checkpoints `[{x, z, radius?}]`; the racer starts on the lane nearest `route[0]` (or `opts.lane/s`, `opts.pos/yaw`). `skill` 0..1 scales speed factor (0.86–1.12), aggression and nitro use. `opts`: `loops`, `color`, `seed`, `occupants`, `onCheckpoint(i, lap)`, `onFinish(racer)`, `rail` (default false; true allows cheap rail driving while far from the player), `pace` (default 1, multiplies the speed factor). `racer.setPace(p)` changes the pace later (rubber-banding). `progress()` → `{checkpoint, lap, loops, fraction, distToNext, finished}`. Emits `traffic:raceFinish {racer}`.
- `convoy(defs[], route, opts) → {vehicles, drivers, leader, wp, arrived, alive(), clear()}`. The first def leads (`goto` through the route waypoints one by one), the others `escort` the vehicle ahead, 13 m apart on the start lane. A destroyed member is bridged (a destroyed leader is replaced by the next one). `opts`: `speedFactor`, `siren`, `rail` (default false), `pace` (× speed factor), `armed`, `onArrive(convoy)`, `onBroken(convoy, vehicle)`. Emits `traffic:convoyArrive {convoy}`.
- Read-only: `starter`, `list`, `parked`, `playerUsed`, `target`, `cap`
- `stats()`: `{traffic, physics, rail, parked, target, cap, density, occupants, orphans, jobs, playerUsed, aiMs, drivers}`

**Population**
- **Cap:** quality `trafficCap` (10, 16, 24 or 36), multiplied by `density`, a district factor and a time-of-day factor (rush hours busy, night thin). The result is clamped to the cap. Busy centres (downtown 7:30–20:30, the entertainment district by day and at night) use district factor 1.35 and never drop below the full time factor, so the cap is reached there.
- **Near the camera first:** `nearShare` (0.6) of the target should be within `nearR` (150 m) of the camera. When the population is at target with fewer than that nearby, one far (> 175 m) unseen car that is not near the player is despawned per pass, and new spawns try rings within `nearR` first (4 of 6 tries). Spawns are thinned by the district factor, so busy districts fill first. `G.traffic._nearCount` is the current count (debug).
- **On screen:** `viewShare` (0.3) of the target should be on screen: in the view within `nearR` and not behind a building or terrain (a physics ray from the camera, STATIC | TERRAIN). With fewer on screen, an unseen car behind the camera (70–150 m away, not near the player) is recycled at most every 1.5 s, and spawns first take a street in the picture (a point sampled 25–135 m down the view, on a lane the camera can see), backed up along that lane to where it is out of the view, so the car drives into the picture. Then lanes 35–150 m away, out of sight, that come into view within 45 m. A car is never spawned in view (190 m rule). Holding a street-level camera at (-76, 79) at 13:00 (q=high), the cars on screen (sampled over 20 s) went from 0.9 to 6.1. `G.traffic._viewCount` is the current count (debug).
- **Spawning**
  - At most 2 per 0.35 s pass, on lanes `spawnMin`–`spawnMax` m away (75–240), never in view within 190 m, at least 16 m from other cars.
  - The model comes from `pickVehicleId` (district, hour, purpose). Expressways get cars and trucks only. Up to 2 ambient police patrols are marked `v.patrol`.
  - Buses run in `bus` mode and taxis in `taxi` mode.
- **Despawning:** beyond `despawnR` (300), beyond `despawnHiddenR` (175) once unseen, or immediately after a teleport of more than 350 m.
- **Model LOD:** there is no runtime model swap in `vphys`. Ambient and parked cars that nobody references are re-spawned with the other model LOD while unseen, at `lodNear` 80 and `lodFar` 135 m. This emits `traffic:replaced {old, vehicle}`.
- **Headlights:** moving traffic gets `setLights('auto')`, so `vphys` switches lights on at night and in rain; parked cars are dark. The AI adds indicators and hazards.
- **Visible drivers:** `G.npcs.spawn({inVehicle, seat, behavior: 'drive'})` near the camera. When that is not available, an NPC is entered into the seat; failing that, a plain character is created.

**Parked cars**
- They fill `G.roads.parkingSpots(cx, cz)` in chunks within `parkedR` (150), up to `maxParked` (26).
- Occupancy is deterministic per chunk and spot hash.
- Rare exotic cars (4 %) appear in hills and downtown.
- 45 % are locked with alarms.
- They never appear in view within 95 m.
- A spot whose car was taken or moved stays empty for the session.

**Player vehicles**
- The last `keepPlayerVehicles` (3) cars the player drove are persistent.
- Taking a traffic car (`traffic:taken {driver, vehicle}`) detaches its driver and releases it from the pools.

**Accidents:** about every `accidentEvery` s (420) of play near the player, two damaged cars stop and argue. Queues, honking chains and passing emerge on their own.

### Emergency services (`trf_services.js`)

| kind | from (POI kind) | on scene |
|---|---|---|
| `ambulance` | `hospital` | Medic crew get out. Heal particles; `body.revive()` if it exists, otherwise the corpse is removed. |
| `fire` | `fire_station` | Water jets (`water_jet` emitters) from the roof monitor and the crew. Calls `G.fire.extinguish(pos, 12)` until `G.fire.at(pos)` is false. |
| `tow` | `mod_garage` / `gas_station` / `car_dealer` | Hooks the wreck (frozen, carried behind the truck) and drives away. |
| `police` | `police_station` | Stays on scene for 12 s. |

**Dispatch**
- A vehicle starts at the station when it is 60–750 m away and the start is not in view; otherwise it starts on an unseen lane 170–300 m away. Those candidate lanes are scored (station side, out of view, no expressway, heading towards the scene); the best 4 are routed with `roads.findPath` and the shortest drive wins (route length + 0.15 × score; no route counts as 4 km).
- It drives with siren on, the `pro` persona and a queued route.
- Phases are `enroute`, `onscene`, `return` and `leave`.
- Dispatches to within 30 m of an active job are merged.
- On completion: `onDone(job)`, then the vehicle drives back and despawns when unseen.

**Automatic dispatch** (only while `ambient && services.auto`, within 260 m of the player)
- NPC `death` or a `corpse` stimulus → ambulance.
- `fire:start` → fire engine.
- A wreck left for `services.towDelay` s (45) → tow truck.

Every dispatch emits `traffic:dispatch {job}`.

## G.transit (stage 2)

`setAmbient(on)` switches trains, flights, helicopters, boats and the ferry (on outside test mode;
tests call `G.transit.setAmbient(true)` or enable a part: `rail/air/sea.setEnabled(true)`).
`clear()` removes everything spawned (lines / routes stay built; ambient parts repopulate).
`G.traffic.clear()` calls it. `stats()` → `{ambient, taxi, bus, rail, air, sea, navLights}`.
`navLights` is one additive point cloud (≤ 512 lights: red / green / white, beacons, strobes)
that keeps aircraft, boats and the ferry visible from afar at night.

**Taxi** (`G.transit.taxi`)
- Ambient taxis (and any taxi given to `adopt(v)`) offer 「タクシーに乗る」. Taxi stands (POI
  `taxi_stand`) offer 「タクシーを呼ぶ」; the phone contact ムゲン交通タクシー calls one to the player.
  `call(pos)` sends the nearest free taxi within 260 m or spawns one 110–230 m away.
- `hail(v)`: the driver stops, the player sits in the back (passenger), and a list of
  destinations opens (waypoint first, then POIs by tab: 主要 / 拠点 / 店 / 施設 / 観光, with the
  estimated fare). Then ふつうに / 急いで！ (reckless persona, ×1.5 fare) / スキップ.
- The driver's actual goal is the kerb point of the road route next to the destination
  (`ride.road`, the end of `G.roads.findPath`), never the POI itself, which sits inside its lot.
- `go(dest {x, z, name}, hurry, skip)`, `setHurry(on)`, `skip()` (fade, the taxi is placed ~45 m
  before the kerb point on that point's own lane, so no junction lies in between, and the clock
  advances by the driving time), `cancel()`, `kick(reason)`.
- Fare: ¥500 + ¥0.42 per metre driven (`fareFor(m, hurry)`), charged on arrival (all the money
  if short); leaving mid-ride pays the meter. A meter panel (top right) shows destination, fare,
  distance, 急いで and スキップ.
- The driver throws the player out and flees on wanted level ≥ 2, weapons aimed / fired, melee,
  or heavy damage. Events `taxi:board`, `taxi:start`, `taxi:skip`, `taxi:arrive`, `taxi:kick`,
  `taxi:end`, `taxi:call`.

**Bus** (`G.transit.bus`)
- `build()` chains `bus_stop` POIs (on the approach lane) into circular lines (`lines[]`: `{id,
  no, name, color, stops[]}`; 3–7 stops, 220–1100 m apart). Ambient buses are adopted on spawn;
  `spawn(line, stop, {back, physics, keep})` puts one on a line; a bus is fed near the player
  when none is within 600 m of the nearest stop.
- At each stop: indicator, doors open (left side), 7–10 s dwell, waiting NPCs walk to the door
  and board, riders alight; the next stop is announced. 「バスに乗る ¥220」 while it dwells (the
  player rides as a passenger); 奪う steals it as usual. Events `bus:stop {bus, stop}`, `bus:board`.

**Monorail ムゲン環状線** (`G.transit.rail`)
- An elevated straddle-beam loop (~8 km) over the median of the ring arterial: beam, pillars
  (cantilevered where the median is narrow), 4–8 stations on portal frames with canopy, name
  boards (前駅|次駅), railings and an elevator tower (「ホームへ上がる」 / 「地上へ降りる」). Static
  geometry and colliders come from the chunk provider `rail` (49). Elevated: no level crossings.
- 1–2 four-car trains (kinematic bodies per car near the player: floor, walls, roof, door panels)
  run a speed profile (21 m/s), brake to the platform mark, dwell 22 s with doors open and
  announcements (speech bubbles; subtitles while riding). The player stands inside or on the
  roof and is carried (moving-platform). `board(t, roof)` (¥180 inside), `alight(t)`,
  `riding(t)` → `'inside' | 'roof' | null`, `trainNear(pos, r)`, `stationNear(x, z)`,
  `trackDistance(x, z)`. Events `rail:arrive {train, station}`, `rail:board {train, car, roof}`.
- `cabinAt(pos)` → the interior box of the visible car whose cabin holds `pos` (feet height:
  floor − 0.3 … roof − 0.3 m), or `null`: `{x, y, z, yaw, c, s, x0, x1, z0, z1, floorY, ceilY}`.
  `x, y, z, yaw` = car origin; `c = cos(yaw)`, `s = sin(yaw)` in the interiors' lot frame
  (`lx = dx·c − dz·s`, `lz = dx·s + dz·c`); `x0..x1` / `z0..z1` = inner wall faces in car metres;
  `floorY` / `ceilY` in world metres. **One reused object** — read it at once, do not keep it.
  The camera rig uses it for its indoor branch (see player.md, camera rig).

**Air** (`G.transit.air`)
- Airliners (own model) cycle: 3° straight-in approach from the east with gear and landing
  lights, flare, roll-out, taxi to a stand at the terminal, 70–110 s turnaround, pushback, taxi
  to the west hold, line-up, take-off roll east, rotation, gear up, climb-out. One runway lock.
  On the ground near the player an airliner has a kinematic body (walk on the wings, ride it).
- General aviation (`prop_plane` model) lands and parks on the spur apron, where it becomes a
  real `G.vehicles` plane (enterable / stealable); an untouched one is taken back and departs.
  A helicopter waits on the airport heliport while the player is near.
- `news_heli` / `police_heli` cruise over the city; the news helicopter orbits big events
  (explosions, fires, `newsTo(pos, s)`); the police one keeps clear while the police chase.
  A light plane circles the island at a safe height.
- A close explosion brings a flying aircraft down (falls, explodes) or burns a taxiing one.
- `forceArrival(i)`, `forceDeparture(i)`, `timeScale`, `stats()`. Events `air:land`,
  `air:takeoff`, `air:park {craft, vehicle?}`, `air:crash`.

**Sea** (`G.transit.sea`)
- `build(sync)` (a `G.jobs` job by default): boat lanes are loops over open water ≥ 3.5 m deep
  off the docks (no pier / low deck within 12 m above the water); the ferry route is a water-grid
  A* (≥ 6 m deep, 16 m clearance) between the two docks it connects, string-pulled and filleted.
- Boats (fishing boats off the fishing harbour, yachts / speedboats off the marina, jet skis off
  the beach) are simulated everywhere (nav lights) and are real vehicles with a skipper within
  1.5 km: rail mode at the waterline, physics + autopilot when vphys promotes them. Entering one
  releases it (`sea:boatTaken`).
- フェリーむげん: double-ended car ferry (10 m/s, 40 s at each dock, ramps down) with a kinematic
  body (walk / drive on the car deck; parked vehicles on deck are carried). 「フェリーに乗る ¥300」
  at the dock, 「到着までスキップ」 while sailing, 「フェリーを降りる」 when docked. `board()`,
  `skip()`, `alight()`, `onFerry()`. Events `ferry:depart`, `ferry:arrive`, `ferry:board`.

## Events

| event | payload |
|---|---|
| `traffic:taken` | `{driver, vehicle}`: the player took the wheel. |
| `traffic:hopeless` | `{driver, vehicle, why}`: `stuck`, `flipped`, `wrecked` or `disabled`. |
| `traffic:abandoned` | `{driver, vehicle}` |
| `traffic:replaced` | `{old, vehicle}`: LOD re-spawn. |
| `traffic:dispatch` | `{job}` |
| `traffic:raceFinish` | `{racer}` |
| `traffic:convoyArrive` | `{convoy}` |
| `taxi:*`, `bus:*`, `rail:*`, `air:*`, `ferry:*`, `sea:boatTaken` | see G.transit |

## Verification

`tools/smoke.d/72_traffic.mjs` checks:
- Traffic is bounded.
- Vehicles keep left and stay in lane (sampled lateral offset).
- Vehicles stop at red with no red runs.
- No deadlock after 3 minutes at a signalised junction.
- Collisions are about 0 per vehicle-minute.
- Parked cars exist and can be entered.
- Rail ↔ physics promotion works.
- `pursue` closes the distance.
- An ambulance is dispatched to a corpse stub.
- After a teleport and `clear()`, nothing leaks.
- A 4-way signal released from all-red with two cars queued on every approach (rail and physics mixed) clears completely, with no give-ups and no red runs.
- An AI bicycle climbs a ~6 % lane at ≥ 3 m/s.
- A sedan at a dead end narrower than its turning circle turns round in moves and drives back out.
- A tank reaches a `goto` target 90–140 m away by road, reversing ≤ 5 s.
- Under a siren the car ahead eases to the kerb and slows, and the police car overtakes it.
- `spawnAI({armed})`, `spawnRacer({rail, pace})` and `racer.setPace`.
- Downtown at 13:00 with q=high: ≥ 8 moving cars within 150 m.

The scenario starts clean (`setAmbient(false)`, `clear()`, `vehicles.clear()`, `npcs.clear()`, `debug.resetState()`, seeded random). The old "1 red run" and junction-deadlock flake came from queued cars treating a leader stopped at a long red as a blockage: after 10 s they tried to pass or back out across the stop line. Rail cars' junction patience also ran 2.5× slow, and two cars could each yield to the other in the box. All three are fixed in `aidriver.js` (queue-aware blocking, real-time patience, no mutual yields).

The smoke run uses a stand-alone junction and measures 0 collisions and 0 red runs. Seeded 3-minute runs at the overlapping 1054/3320 junction cluster near spawn measure 0–0.09 collisions per vehicle-minute, a mean lane error of about 0.05–0.3 m and 0 red runs, with a few late-amber entries.

`tools/smoke.d/73_transit.mjs` checks: a taxi hail → skip ride → arrival with the fare charged
and the player getting out; a bus stopping at its stop and driving on; boarding the monorail,
staying inside and on the roof while it runs, the stop at the platform mark of the next station;
an airliner landing / parking and another taking off; boat lanes and the ferry route on water,
real boats following their lane near the player, the ferry carrying the player (board, sail,
skip, dock, alight); bodies / boats released after teleporting away and nothing left after
`clear()`.
