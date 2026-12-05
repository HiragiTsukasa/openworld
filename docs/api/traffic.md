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
- `telemetry` fields: `vehicleSeconds`, `collisions` (vehicle-vs-vehicle contacts with dv ≥ 2 involving an AI), `latErrSum` / `latErrN` / `latErrMax`, `signalCrossings`, `redRuns`, `redRunsIntended` (reckless personas), `lateAmber`, `paths`, `pathMs`, `tickMs`, `peakMs`.
- `resetTelemetry()`
- `debugLog`: an array to collect anomalies, or null.

### Modes (`driver.setMode(mode, target?, opts?)`)

Any other mode name warns once (`unknown mode`) and falls back to `cruise`.

| mode | behaviour |
|---|---|
| `cruise` | Random route along lanes. Straight on is preferred. Slow vehicles avoid expressways; trucks avoid alleys. |
| `goto` | `target` is a position or entity, or use `setDest(x, z)`. The A* route is queued. Very long detours for short hops drive directly. `onArrive` fires on arrival. |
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
- Read-only fields: `mode`, `persona`, `lod` (`physics` or `rail`), `react`, `curSpeed`, `cur` (a `PathCursor`), `latOff`, `latErr`, `leadGap`, `stopGap`.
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
- A ray probe for static, prop and debris colliders inside the corridor. Four rays take turns (knee and bonnet height at the centre, knee height at both front corners). They follow the road grade and ignore the road surface.

**Junctions and signals.** Left-hand traffic.
- **Signal:** stop at red. On yellow, go only when the car cannot stop comfortably (the "amber gamble"); a car that took the gamble clears the line during the all-red. Right turns yield to oncoming traffic. Spill-back: a car does not enter when its exit is blocked.
- **Stop sign:** full stop of at least 0.7 s, then gap acceptance.
- **Yield:** slows down, then gap acceptance.
- **Priority / none:** right turns and unmarked junctions check for conflicts.
- **Gap acceptance** looks at cars already inside the junction on crossing connectors, approaching cars with priority within the persona's time gap, and non-AI vehicles near the node.
- Connectors that loop back, which occur in overlapping junction clusters, are avoided whenever there is a choice.
- Emergency vehicles and panicking drivers cross reds slowly, yielding only to traffic already in the box.

**Lane changes**
- Overtaking slow leaders; drifting back to the kerb lane on open roads.
- Mandatory changes for the route, holding at the line if a change is not done in time.
- Every change is checked against gaps ahead and behind in the target lane.

**Blocked**
- Honks, with an annoyed speech bubble at a player blocking the road.
- Road rage: a reckless driver gets out and confronts the player.
- After a delay based on patience (shorter in panic or under siren), the car backs up a little, passes on the free side, and returns once the obstacle is behind it.
- It never passes at a stop line, never passes on the kerb side without a lane there, and gives pedestrians 5 s longer.

**Hill starts:** grade feed-forward on the throttle, and the brakes stop a roll-back before the car pulls away.

**Recovery**
- Stuck: reverses with steering, never into a vehicle behind it, at most 3 times per 30 s.
- Flipped for more than 3 s: hopeless.
- Off the road: re-acquires the nearest lane, or drives directly.
- Stuck when long blocked with no way round: backs out towards the lane, then gives up.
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
- **Siren from behind on the same carriageway, or oncoming:** pulls over to the kerb and stops until the vehicle has passed, then merges back when the lane behind is clear. The emergency vehicle runs along the centre line.
- **Honked at from behind:** moves on, or gets annoyed (speech bubble, honks back). Honk chains form in jams.
- **Aimed at (player within 14 m):** hands up (stays still), or floors it.
- **Player on the roof or bonnet:** brake-check and swerves.
- **Crash:** the at-fault driver either drives off (hit-and-run) or both stop with hazards and argue next to the cars; a reckless driver may attack. Both then drive on.
- **Crash, fire or corpse nearby:** rubber-necking (slows down).

## G.traffic

**Members**
- `setDensity(d)` (0..1)
- `setAmbient(on)`: ambient traffic, parked cars and automatic service dispatch. Off in test mode (`?test=1`); tests call `setAmbient(true)`. Turning it off removes the ambient and parked cars.
- `spawnAI(defId, opts) → Vehicle | null`. Takes `{lane, s}` or `{pos, yaw}`, plus `mode`, `persona` / `preset`, `target`, `dest`, `speedFactor`, `aggression`, `tactic`, `siren`, `rail`, `keep` (never auto-despawned, never LOD-swapped), `color`, `seed`, `lod`, `speed` (initial m/s), `occupants` (false = no visible NPCs), `checkpoints`, `onArrive`, `persistent`.
- `spawn(id, opts)`: legacy alias with `keep: true`.
- `remove(v)`, `clear()` (all traffic, parked cars and service jobs), `clearParked()`, `clearNear(pos, r)` (not persistent vehicles, not the player's).
- `dispatch(kind, pos, {target, delay, onDone, force}) → job | null`
- `stageAccident(pos?)`: two damaged cars arguing.
- `spawnStarter(id)`
- Read-only: `starter`, `list`, `parked`, `playerUsed`, `target`, `cap`
- `stats()`: `{traffic, physics, rail, parked, target, cap, density, occupants, orphans, jobs, playerUsed, aiMs, drivers}`

**Population**
- **Cap:** quality `trafficCap` (10, 16, 24 or 36), multiplied by `density`, a district factor and a time-of-day factor (rush hours busy, night thin). The result is clamped to the cap.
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
- A vehicle starts at the station when it is 60–750 m away and the start is not in view; otherwise it starts on an unseen lane 170–300 m away.
- It drives with siren on, the `pro` persona and a queued route.
- Phases are `enroute`, `onscene`, `return` and `leave`.
- Dispatches to within 30 m of an active job are merged.
- On completion: `onDone(job)`, then the vehicle drives back and despawns when unseen.

**Automatic dispatch** (only while `ambient && services.auto`, within 260 m of the player)
- NPC `death` or a `corpse` stimulus → ambulance.
- `fire:start` → fire engine.
- A wreck left for `services.towDelay` s (45) → tow truck.

Every dispatch emits `traffic:dispatch {job}`.

## Events

| event | payload |
|---|---|
| `traffic:taken` | `{driver, vehicle}`: the player took the wheel. |
| `traffic:hopeless` | `{driver, vehicle, why}`: `stuck`, `flipped`, `wrecked` or `disabled`. |
| `traffic:abandoned` | `{driver, vehicle}` |
| `traffic:replaced` | `{old, vehicle}`: LOD re-spawn. |
| `traffic:dispatch` | `{job}` |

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

The smoke run uses a stand-alone junction and measures 0 collisions and 0 red runs. Seeded 3-minute runs at the overlapping 1054/3320 junction cluster near spawn measure 0–0.09 collisions per vehicle-minute, a mean lane error of about 0.05–0.3 m and 0 red runs, with a few late-amber entries.
