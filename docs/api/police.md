# Police — `G.police`

Wanted system and law-enforcement response: crime detection, witnesses, heat → wanted level 1–6,
search and evasion, the units fielded per level (cruisers, SWAT, army, aircraft, roadblocks),
officer AI, radio and megaphone lines, and the player-as-cop hooks.

| file | role |
|---|---|
| `src/entities/police.js` | system `police` (order 74): public API, heat / level / state, sight and cool-down, teleport detection |
| `src/entities/pol_shared.js` | tables (crime heat, floors, levels, cool-downs, caps, response per level, crews, officer kinds, bribe fees), line banks, shared state `S`, helpers |
| `src/entities/pol_crime.js` | incidents, witnesses, event listeners that turn game events into crimes, restricted zones, reckless driving |
| `src/entities/pol_officer.js` | `Officer` AI on top of the NPC API (arrest / engage / cover / sweep / stand down) |
| `src/entities/pol_units.js` | the director, cars / vans / armour / aircraft, armour driver, vigilante suspects |
| `src/entities/pol_roadblock.js` | roadblocks: instanced barricades, cones, spike strips, jersey walls, parked cars, guards |

## Public API

```js
G.police.level                      // 0..6 (read-only; use setLevel)
G.police.state                      // 'none' | 'pursuit' | 'search'
G.police.heat                       // current heat (LEVEL_HEAT = [0, 1, 2.2, 4, 6.5, 10, 15])
G.police.lastKnown                  // THREE.Vector3: where the police last saw the player (alias lastSeen)
G.police.search                     // {x, z, r, active, t}: the search area (also drawn on the minimap)
G.police.units                      // active unit records (see below); officers, roadblocks likewise
G.police.sees                       // a unit / officer has eyes on the player right now
G.police.cooldownLeft               // seconds before the level clears (search state), else 0
G.police.hidden                     // '' | 'indoors' | 'bush' | 'dive' | 'cloak'
G.police.crimeTypes / crimeLabels   // the crime list / Japanese labels

G.police.reportCrime(type, pos, opts) → level afterwards
  // opts {severity = 1, instigator, victim, witness, direct, floor}
G.police.setLevel(n)                // 1..6 starts a pursuit (police know where the player is); 0 = clear()
G.police.clear()                    // level 0, units stand down (ignored while setLocked(n > 0))
G.police.reset()                    // clear() + every unit, officer and roadblock removed at once
G.police.setLocked(level | null)    // pins the level (missions); null unlocks
G.police.setIgnorePlayer(b)         // the police look away (missions, cutscenes): reports are dropped
G.police.bribeFee() → yen           // BRIBE_FEE[level]: 0, 3000, 9000, 25000, 60000, 150000, 400000
G.police.bribe() → boolean          // pays and clears; refused at level ≥ 4 while seen, or without money
G.police.isCop(entity) → boolean    // police / army faction NPCs, our officers and unit vehicles, the
                                    // player while driving a police vehicle with no wanted level
G.police.suspects() → [{v, driver, blip, down, ...}]   // vigilante suspects (player-as-cop)
G.police.spawnSuspect(opts) → suspect | null           // a fleeing gang car near the player
G.police.spawnUnit(kind, opts) → unit | roadblock | null
  // kind: 'police' | 'police_suv' | 'swat_van' | 'apc' | 'tank' | 'car' | 'heli' | 'attack' | 'foot'
  //       | 'roadblock' ({pos, dir, level, wall} or predicted ahead of the player)
  // opts: {pos, yaw, level, role, mode, target, minR, maxR}
G.police.spawnOfficer(kind, {pos, yaw, vehicle, seat, unit, guard}) → Officer
  // kind: 'officer' | 'swat' | 'soldier' | 'marksman' | 'pilot'
G.police.stats() → telemetry (level, state, heat, counts, caps, spawned per kind, peaks,
  first response per level, crimes, reports, witness / cop reports, unnoticed, escapes, arrests,
  bribes, spikes, ...)
```

A unit record: `{id, kind ('car' | 'adopted' | 'heli' | 'attack' | 'foot'), def, role ('pursuit' |
'scripted' | 'npc'), v, driver, crew [Officer], state ('enroute' | 'pursue' | 'search' |
'dismount' | 'leave' | 'wreck' | 'abandoned'), standing, sees, minLevel}`. An `Officer`:
`{npc, kind, def, unit, mode, sees, alive, guard}`.

## Crimes, witnesses, heat

Crime types (heat per report × severity; level floor when severity ≥ 0.5):

| type | heat | floor | | type | heat | floor |
|---|---|---|---|---|---|---|
| assault | 0.7 | – | | robbery | 1.6 | 1 |
| murder | 1.7 | 2 | | trespass | 0.6 | zone level |
| copAssault | 1.6 | 2 | | recklessDriving | 0.5 | 1 |
| copKill | 3.0 | 3 | | arson | 1.3 | 1 |
| gunfire | 0.8 | 1 | | aircraftViolation | 2.4 | 4 |
| carjack | 1.0 | 1 | | propertyDamage | 0.35 | – |
| vehicleTheft | 0.6 | – | | explosion | 1.9 | 2 |
| hitAndRun | 1.0 | 1 | | | | |

Every report becomes an *incident* (pooled, max 24). Who learns about it:

- **No instigator, or `opts.direct`** → known at once (`by: 'direct'`), optionally with `floor`.
  Use this for scripted / system crimes (mission triggers, alarms that call the police).
- **The player as instigator** → known only when
  - a cop sees the player or the deed right now (our officers on foot or seated, unit vehicles,
    ambient patrol cars, police / army NPCs; gunfire and explosions are heard within 75 m) →
    instant (`by: 'cop'`), the patrol car that saw it joins the pursuit;
  - or a civilian witness phones it in: the NPC module listens to `crime`, lawful NPCs within 45 m
    call 5–7.5 s later via `reportCrime(type, pos, {witness, severity × 0.6, ...})` (`by:
    'witness'`). Killing or scaring the caller first stops the call. A phone report starts a
    *search* around the crime scene, not a pursuit.
  - glass broken by the player trips a shop alarm 4.5–6.5 s later (`by: 'alarm'`, floor 1).
  - an explosion in a built-up area (town biome, or buildings within ~90 m) is heard and called in at once
    (`by: 'alarm'`): a search at the blast. Out in the open it needs a witness.
  - a witness report needs the incident on record (registered through `reportCrime` / the
    listeners); a bare `crime` event emitted by someone else, or one from before a reset, is
    dropped.
  - otherwise the incident expires unnoticed after 22 s (`stats().unnoticed`).
- The same deed reported twice (combat's own report + an event listener, or several witnesses)
  merges into one incident: same victim and crime group, or same type within 10 m, within 1.6 s
  (2.5 s for gunfire / property damage). Extra witnesses add 0.2 × severity.
- `crime {type, pos, severity, victim, instigator, incident}` is emitted once per new incident
  (witness reports do not re-emit it). Crimes of NPCs are routed to nearby officers or a
  dispatched cruiser (`role: 'npc'`) and never add heat.

Crimes the module detects on its own from events: `damage` (assault / copAssault / hitAndRun;
shots at unit vehicles), `death` (murder / copKill), `weapon:fire` (gunfire; not water /
extinguisher / paint / gravity / fists, not an on-duty player cop), `explosion`,
`vehicle:stolen` (carjack / vehicleTheft; a police car is always noticed), `prop:break`
(propertyDamage; ATMs are left to the props module's robbery report), `vehicle:collision` with a
unit (recklessDriving at level 0, copAssault otherwise), reckless driving seen by a cop
(sidewalk, speeding, wrong side, red light), restricted zones (warning subtitle, then trespass
after 3 s at a military zone / 2 s elsewhere; aircraft over military airspace →
aircraftViolation, floor 4). Zones come from `G.landmarks.inRestricted(x, z, y)`; until that
exists, `military_base` (170 m) and `prison` (70 m) POIs are used.

Heat adds up to levels (`LEVEL_HEAT`), every change emits `wanted:change {level, prev}`.

## Search and evasion

- Pursuit while any unit / officer sees the player (sight: 58 m on foot, 40 m on foot at night,
  75 m from a car, 190 m from an aircraft; a 1.4 rad cone on foot; × visibility × recognition; a
  line-of-sight ray; an officer within 3.5 m always notices).
- Out of sight for 2.5 s → *search* around the last known position plus a short lead. The area
  (`G.ui.minimap.setSearchArea`) grows from ~90 m by 2.4 + 0.6 × level m/s.
- Cool-down (`COOLDOWN = [0, 9, 14, 20, 27, 35, 44]` s) runs only while unseen: × 0.65 inside the
  area, × 1.5 outside, × 1.4 hidden indoors / in bushes, × 1.25 in an unrecognised vehicle, × 1.1
  at night, × 0.5 for the first 12 s of a level (responders still on their way). At the end:
  `police:escape {level, time}`, a notification and, after a big chase, a news post.
- Visibility: indoors 0.22, diving 0.3, bushes / crouching lower, cloaked aircraft 0.
- Vehicle recognition: the police remember the vehicle they last saw. Changing vehicle out of
  sight (recognition 0.55) or a respray (`vehicle:respray {vehicle}` or `shop:respray`; fallback:
  stopping 2.5 s inside a `paint_shop` POI unseen) lowers recognition and shortens the cool-down.
- Bribe: `bribe()` (fee by level); in game by calling the phone contact 「裏の弁護士 ゴトウ」
  (`G.phone.addContact`, id `fixer`). Fast travel is refused while wanted.

## Response by level

Units spawn out of the camera's view (frustum + occlusion ray), on lanes leading towards the
player, preferring a nearby police station for the first cars. Far cars approach in `goto` mode
(cheap rail mode), switch to `pursue` within 130 m or on sight. Against a player **on foot** a
car keeps to the road (`goto` the player's position, re-routed when the player has moved 12 m)
and hands over to the driver's direct `pursue` only for the last metres — within 36 m with a clear
line, within 14 m, or where the road ends (`unit.closeIn`; back to the road once the player is
30 m from there). The driver's `pursue` steers straight at a target on foot and stops for the
first wall on that line, so a unit left to it halts a block short and merely dismounts. Cars
stopped 18 s more than 55 m away and unseen are replaced. Tanks / APCs start inside the physics ring and use the module's own
tracked-vehicle driver (pivot turns, hold at ~40 m from a player on foot).

| level | road units (in priority order) | foot | air | extra |
|---|---|---|---|---|
| 1 | police | officer pair | – | taser, arrest, megaphone |
| 2 | police ×2 | officer pair | – | PIT |
| 3 | police, police_suv, police | officers | police_heli (searchlight, marksman) | roadblocks with spike strips |
| 4 | swat_van, police_suv, police, swat_van | SWAT | police_heli | ramming, rifles |
| 5 | apc, police_suv, swat_van, apc | soldiers | attack heli, police_heli | APC autocannon |
| 6 | tank, apc, police_suv, apc, tank | soldiers | attack heli ×2 | tank gun, jersey-barrier walls |

Caps by quality (road vehicles / officers on foot / aircraft / roadblocks): low 3 / 6 / 1 / 1,
medium 4 / 8 / 1 / 1, high 5 / 10 / 2 / 1, ultra 7 / 14 / 2 / 2. The first *n* entries of the row
are the target mix; when the cap is full and a heavier unit is missing, the farthest unseen
lower-tier unit stands down to make room (`police_heli` makes room for an attack helicopter
likewise). Units above the current level stand down when it drops; standing units drive off
and are removed out of view, wrecks after a while, officers walk back or are despawned unseen.
A teleport (> 250 m jump) removes everything left far behind (`police:relocate`).

The first heavy unit of a level: at 4+ stars the row's lead unit (SWAT van / APC / tank) does not
wait for the usual spawn gap or a free slot — as soon as the level is reached it spawns once,
unseen (frustum + occlusion), on a lane of the route towards the player 52–104 m out (tracked
units 42–84 m, inside the physics ring), already rolling at 15 m/s and in physics mode (the body
gets the velocity: `spawnAI`'s `speed` only seeds rail mode), a lower unit standing down for it
when the cap is full. The director insists on a short way round first (road path ≤ 95 m for four
tries 0.15 s apart, then ≤ 135 m for two, × 0.8 for tracked units), then takes any route spot,
then the normal spawn. It reaches the player within ~12 s, typically 4–9 s (`stats.fastHeavy`;
`unit.fast`). Every such spot has a road route to the player (the candidates are sorted by a
straight-line guess and checked with `G.roads.findPath`, at most six per try; a hop the driver
would reject as a long detour is skipped). Later units of the row use the normal spawn rules. `reset()` re-arms it, so every
wanted episode gets its fast lead unit.

Vehicles of the law carry a faction like their crews (`vehicle.faction`: `'police'`; `'army'` for
`apc`, `tank` and the attack `helicopter`; roadblock cars too) for as long as a unit owns them:
`G.combat` treats same-faction fire as friendly, so officers shooting past their own cruiser no
longer wreck it. The faction is dropped when the unit gives the vehicle up (stolen by the player,
stood down), so a stolen cruiser takes police fire like any car.

Aircraft spawn in the air inside the physics ring, each on its own orbit lane (radius / height),
above the roofs under the orbit and on the way there. They are created with
`G.vehicles.spawn(id, {pos, yaw, airborne: true})` — rotor at flight speed and lift on from the
first frame, no drop at the spawn (`unit.airborneSpawn`, `stats.airborneSpawns`); when the
vehicles module has no airborne spawn the unit spins the rotor up by hand as before. The police helicopter's searchlight is
forced on at night and sweeps the search area while searching; it uses the megaphone.

Explosive weapons (tank gun, APC autocannon, rockets) hold fire while another unit or officer is
near the impact point or in the line of fire.

## Officers

- **Arrest** (levels 1–2, soft weapons): approach, 「動くな! 警察だ!」, taser a runner within
  9.5 m, pull the player out of a stopped car, then a 3.2 s arrest timer while within reach and
  in sight (`police:arrestProgress {officer, t, total}`; HUD prompt 「確保されそうだ!」). Running
  away resets it. Done → `G.player.arrest()` + `police:arrest {officer, level}`.
- **Lethal force** from level 3, when the player is armed and aiming / shooting, or after an
  officer was hit: bursts with skill by kind, flanking / strafing / backing off, cover behind the
  unit's car once per engagement, gives up after 16 s of no progress on an unreachable target.
- Crews dismount near a player on foot or stopped (the driver stays in from level 3 when the
  player is in a car), remount and follow when the player drives off. Dismounts respect the
  on-foot cap: a crew steps out only while the officers on foot (and those still in the door)
  are below `caps.foot + 2`; the rest stay aboard and follow, once a second, as room frees up
  (three vehicles unloading at once used to field 11 on the low tier). A wrecked vehicle's
  crew always bails out. `officer.ordered` tells the two kinds of exit apart: false for a seated
  crew member (and again once it is back aboard), true when the unit ordered it out. A crew
  member that finds itself outside without the order — the NPC brain lets a passenger bail out
  and flee from gunfire within 14 m of a slow vehicle, the unit's own guns included — joins the
  others while the cap has room, else walks back and gets in; until then it does not count
  (`stats().onFoot` = alive, on foot, not standing down, `ordered`).
- Crew in a car fire from the windows at level ≥ 3.
- A downed officer: radio line, colleagues provoked, `police:officerDown {npc, byPlayer, killer}`.
- NPC crimes: nearby officers deal with the offender; for serious ones (murder, gunfire,
  explosion, robbery, arson, attacks on cops) a cruiser is dispatched otherwise.

## Roadblocks

`spawnUnit('roadblock', {pos, dir, level, wall})`, or automatically at level ≥ 3 while the player
flees in a car (first after 18 s, then every 32–45 s), 170–230 m ahead on the predicted route
(`findPath`), never in view. 2–3 cars parked at an angle (police / swat_van at 4 / apc at 5+),
striped A-frame barricades with blinking lamps at the edges (jersey walls with colliders at 6),
a cone taper, a spike strip 14 m in front (pops tyres: `police:spikes {vehicle, wheel}`), and
2–3 guards. Barricades and cones get knocked flying by vehicles. Removed once passed or when the
level drops and it is out of view. `police:roadblock {roadblock, pos}`.

## Player-as-cop / vigilante

While the player drives a police vehicle with no wanted level, `isCop(G.player)` is true,
`police:vigilante {on}` fires and a hint offers suspects: `spawnSuspect()` puts a fleeing gang car
on the map (minimap blip); it is down when wrecked, its driver killed or arrested
(`police:suspectDown {suspect, how}`). The player's own gunfire is not a crime while on duty.

## Events

| event | payload |
|---|---|
| `crime` | `{type, pos, severity, victim, instigator, incident}` (reused object) |
| `wanted:change` | `{level, prev}` |
| `police:report` | `{type, pos, severity, by ('cop' / 'witness' / 'direct' / 'alarm' / 'guard'), witness, incident}` |
| `police:state` | `{state, prev}` |
| `police:spawn` | `{unit}` |
| `police:arrestProgress` / `police:arrest` | `{officer, t, total}` / `{officer, level}` |
| `police:escape` | `{level, time}` |
| `police:bribe` | `{fee, level}` |
| `police:officerDown` | `{npc, byPlayer, killer}` |
| `police:roadblock` / `police:spikes` | `{roadblock, pos}` / `{vehicle, wheel}` |
| `police:relocate` | `{}` |
| `police:vigilante` / `police:suspectDown` | `{on}` / `{suspect, how}` |

Payload objects may be reused: copy what you keep.

Listens to: `game:new`, `debug:resetState`, `player:busted` / `player:died` (→ clear),
`player:enterVehicle` / `player:exitVehicle`, `vehicle:respray`, `shop:respray`,
`fasttravel:request`, plus the crime sources above.

## Flavour and stats

Radio subtitles (`警察無線`) for dispatch, sightings, losing the player, helicopter / roadblock /
tank deployment and the clear; megaphone lines from cruisers (levels 1–2) and the helicopter (car /
on-foot variants); officers shout (「動くな!」, 「車から降りろ!」, 「撃て!」). Sirens on units. News
posts at level ≥ 4 and after escaping a big chase. `G.stats`: `wanted_max`, `police_escapes`,
`wanted_max_escaped`, `police_arrests`, `police_killed` (officers the player killed),
`police_deaths` (player deaths while wanted).

## Debug

`G.debug.policeStats()`, `G.debug.policeInfo()` (units, officers), `G.debug.policeBlind(b)` (the
police cannot see the player: tests of search / clear), `G.debug.policeRoadblock(opts)`.

## Performance

No per-frame allocations (temps and payloads are module-level), sight checks at 10 Hz, officer
thinking at 5 Hz, the director at 2 Hz, roof / path queries every 2–3 s per unit. Roadblock props
are four InstancedMesh pools (barricades 28, cones 40, spike segments 16, walls 24) plus lamps.
Caps by quality as above.
