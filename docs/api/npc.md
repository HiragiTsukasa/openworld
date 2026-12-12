# Pedestrians & animals — API notes (`G.npcs`, order 68; `G.animals`, order 70)

Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/68_npc.mjs`
(population bounds, sidewalks vs road, crosswalk wait / cross, a reaction to every §13 stimulus
kind, damage → ragdoll → get up → death → cash pickup, witness call + interruption, follower in
the player's car, occupants + carjacking, despawn leak check, riot) and `69_animals.mjs` (animals
by biome / bounded / grounded, flee + flock scatter on gunfire, pet / tip / ride, damage → death,
shark attack offshore, every ambient scene kind + interference + cleanup, bus-stop waiting,
reputation, follower orders, clear() leak check).

| file | role |
|---|---|
| `src/entities/npc.js` | system: archetypes, population (spawn / despawn ring, density), public API, event wiring, update loops |
| `src/entities/npc_agent.js` | `Npc` entity: kinematic capsule, sidewalk-graph steering, crossings, avoidance, vehicle clearance, ragdoll / injury / death / revive, seats, hand props, speech |
| `src/entities/npc_brain.js` | activities (`ACTS`), stimulus reactions (`REACT`), witnesses + calls, fights, panic relay, followers, loot, vending / ATM queues, bus-stop waiting, shelter |
| `src/entities/npc_scenes.js` | ambient scenes (`SCENE_DEFS`): placement, `Scene`, 17 scripted group scenes, scheduler |
| `src/entities/npc_sceneprops.js` | merged scene props: guitar, case, stall, cones, barrier, placards, ball, net, tripod, lanterns … |
| `src/entities/npc_social.js` | district reputation, NPC-to-NPC conversations, queues, rain cover, night weights, follower order targets |
| `src/entities/npc_talk.js` | interaction menu + dialogs (話しかける / 雇う / カツアゲ / お金を渡す / 押す / orders …) |
| `src/entities/npc_lines.js` | Japanese line bank `LINES` (`category` and `category:variant`), `CONVOS`, `pickLine`, `VOICE_MOOD` |
| `src/entities/npc_props.js` | shared hand-prop meshes: phone, cigarette, umbrella, pistol, bat, rod, can, bag |
| `src/entities/npc_shared.js` | constants `C`, module state `S`, temps, helpers (npc files only) |
| `src/entities/animals.js` | system `G.animals`: `Animal` entity, brains (idle / graze / flee / charge / follow), herds, leashes, riding, shark, koi, spawning by biome / POI / time |
| `src/entities/animal_rig.js` | procedural quadruped / bird rigs (`SPECIES`, 12 kinds, coats), gait + pose animation, `rigSheet` |
| `src/entities/animal_inst.js` | instanced critters: bird flocks, koi, jumping fish, dolphin pods, shark body, butterflies, fireflies, hearts |

## Spawning

```js
const n = G.npcs.spawn({
  pos: {x, y: NaN, z},      // y NaN / missing → ground (G.world.groundAt)
  yaw, seed,                // seed → stable look / traits
  preset: 'business_m',     // CHARACTER_PRESETS id; or archetype: 'office' (see below)
  behavior: 'wander',       // wander | idle | goto | follow | attack | flee | cower | scripted | riot
  target,                   // for follow / attack / flee
  faction: 'gang_a',        // default from the preset (civilian | police | gang_a | gang_b | …)
  weapon: 'pistol',         // 'pistol' | 'bat' | null (gang / guard / police archetypes roll one)
  health, name, traits: {brave, aggr, curious, lawful, drunk},   // 0..1 overrides
  outfit, appearance,       // forwarded to G.characters.create
  persistent: true,         // never auto-despawned (missions); despawn it yourself
  inVehicle: v, seat: 0,    // cheap seated occupant (driver = 0): no capsule, no brain
});
G.npcs.despawn(n);  G.npcs.clear();
```

`spawn` emits `npc:spawn {npc}`; `despawn` emits `npc:despawn {npc}` (the event object is reused:
read it synchronously). Scripted mission NPCs: `persistent: true, behavior: 'scripted'`
(`setBehavior('scripted', {react: true})` lets them still react to stimuli; `{noRagdoll}`).

**Archetypes** (`G.npcs.archetypes`, extendable): civilian, office, nightlife, drunk, student,
elderly, jogger, tourist, hiker, beach, worker, farmer, gang, guard, police, rich. Each sets
presets, walk speed, group chance, traits, weapon, wealth (loot), health / armour, outfit.

## Ambient population

- Target = `npcCap` (quality: 12 / 22 / 32 / 48) × `setDensity(0..1)` × district density
  (kind, density, time of day, weather — rain −45 %) × (1 − 0.6 × recent player violence), capped
  at `npcCap`.
- Spawns are time-sliced (one attempt / 0.12 s) on sidewalks (`randomSidewalkNear`) or open ground
  (beach, hikers, farmers), 70 % in a near band 16–45 m and 30 % at 45–92 m around a centre
  pushed ahead of the player's travel. Points in the camera frustum and not occluded by
  buildings / terrain are rejected (no pop-in). Groups of 2–3 (friends, colleagues, gangs).
- **Fill window** (4 s): after a teleport / jump of more than 60 m in one tick, or when
  `G.npcs.ambient` is switched on, spawning fills the view first: centre = player + 26 m along the
  camera's horizontal forward, 85 % within 4–38 m, at least 12 m from the player, visible points
  allowed, one attempt / 0.06 s. Afterwards the normal no-pop-in rules apply. Accept check
  (`68_npc`): by day at (-20, 120) on `high`, ≥ 10 pedestrians within 80 m, several in view.
- Archetypes by district type, hour, biome, landmark POIs nearby (`pickArchetype(x, z)`).
- Despawn: farther than 125 m, or 66 m when hidden; corpses after 70 s out of view (max 12).
  Script-spawned (non-ambient, non-persistent) NPCs are only garbage-collected beyond 400 m and
  after 60 s alive; `persistent: true` ones never.
- `G.npcs.ambient = false` stops ambient spawns. **Off by default under `?test=1`**
  (deterministic tests); `&npcs=1` turns it on, `&npcs=0` off in any mode.
- Rain: some carry umbrellas (clear vinyl is the most common), the rest hurry.
- LOD: NPCs beyond 70 m from the camera tick every 4th fixed step (no interpolation) and hide
  hand props; decisions (think) run at 4 Hz near / ~1 Hz far, staggered.

## The `Npc` entity (`type: 'npc'`)

Fields: `character, pos, velocity, yaw, radius, alive, health, maxHealth, armor, state, behavior,
mood, faction, archetype, preset, name, displayName, traits, weapon, target, vehicle, seat,
isWitness, persistent, ambient, hired, act` (current activity), `reacted` (last stimulus kind it
visibly reacted to).

`state` (coarse, for other modules): `idle walk run flee attack follow cower ragdoll getup injured
vehicle dead`. `behavior` (§15): `wander idle goto follow attack flee cower scripted`.

```js
n.setBehavior(name, params)          // see spawn behaviours; 'goto' {pos, run, onArrive, stopDist}
n.goTo(pos, {run, onArrive(npc), stopDist, path})   // sidewalk route when > 45 m
n.say('greet' | '任意のテキスト', {force, duration, style})   // category or raw text → line shown
n.flee(from, sec)  n.attack(target)  n.follow(target, dist)  n.cower(sec)  n.lookAt(what, sec)
n.takeDamage(amount, info)  n.kill(info)  n.ragdoll({impulse, duration})  n.ignite()  n.extinguish()
n.enterVehicle(v, seat?, {instant, walk, run})   // seats now; {walk:true} walks to the door first
n.exitVehicle({eject, instant})
n.revive(health?)                    // a corpse gets up again (ambulance medics): → true when it was dead; emits npc:revive {npc}
n.getInteractions(player)  n.onTap()
```

`behavior: 'busWait'` (`{poi}` forces a stop) walks to the nearest `bus_stop` POI and waits there
(phone / idle, glancing down the road) for 45–120 s; ambient civilians, office workers, students,
tourists and the elderly pick it by themselves near stops. Unknown behaviour names (e.g. traffic's
`'drive'` on an NPC that is not seated) fall back to `wander`.

**Held kinematically** (UFO tractor beam and the like): anything that overwrites `n.pos` / the
animal's `pos` while it is ragdolled makes the ragdoll body follow that position instead of
dropping out (no re-spawned bodies, no fall damage while held); re-issued `ragdoll()` calls are
harmless. After release the body falls, settles and the NPC / animal gets up as usual.

Damage goes through `G.combat.dealDamage` as usual. A civilian hit by the player flees at once
(aggressive ones turn round and fight a moment later); gangs, guards and police fight back via
`G.combat.melee` / `G.combat.fire`. Police officers only take up a fight when it may pre-empt
what they are doing (`prioOk(n, 6)`) and they are not on a scripted base without `baseP.react`
(e.g. a dispatcher-driven `goTo`), so the police AI keeps control of its officers.

**Death attribution**: when the lethal hit carries no `instigator` (fire, fall, explosion
splash, script kill), `takeDamage` / `kill` fall back to `npc._lastHit` (set by `G.combat` on every
hit) if it is younger than 12 s; `npc:died` then has `instigator` from it and `lastHit: true`.

**Ragdoll**: one dynamic capsule (group `RAGDOLL`) + the character's `'ragdoll'` state; at rest
the NPC gets up, stays down injured (low health), or lies dead. At most 10 ragdoll bodies at once
(the oldest settles early). Vehicles knock pedestrians down themselves (`veh_damage`); NPCs only
dive out of the way of fast cars they can see (within ~110° of where they face) or hear (`hornOn`
/ `sirenOn`); a quiet car from behind catches them unaware. Corpses persist, emit `corpse` stimuli every 3 s and drop a
cash bundle plus their pistol / bat: light `type: 'pickup'` entities with `collect()` (no physics
body, so loot never blocks cars; auto-collected by the interaction module; 90 s; removed by
`clear()`). `death {entity, info}` is emitted.

NPC capsules collide with terrain, statics, vehicles and sensors but not with props: pedestrians
steer round street furniture (forward probe) instead of shoving it with an unstoppable kinematic
body. Seated occupants have no capsule. Ground: `G.world.groundAt`, plus a short TERRAIN | STATIC
ray when the NPC stands clearly above it (static decks, roofs, platforms), so an NPC spawned or
walking on one stays on it; they stop at its edge instead of dropping off.

## Reactions (§13 stimuli)

Every kind has a handler (`REACT` in npc_brain.js) shaped by traits and archetype: gunfire →
flee screaming / cower / film from afar / fight (armed); aim at an NPC → hands up (cower if
timid), bystanders flee; melee → crowd round, film, call; crash → help a victim / gawk;
corpse → crowd, help, call, flee; dance / emote / stunt / music → cheer, dance along, film, wave
back; bump / nudge → look, complain, fight after repeated nudges; jumpOnCar → driver gets out
angry; money → people collect it; flash → cower; honk / siren / engineRev / speeding / alarm /
theft / vandalism → look round with a comment; weatherShelter → hurry. Panic spreads: screaming
NPCs emit internal `scream` stimuli (relayed next tick). Per-kind cooldowns per NPC.

**Witnesses**: on a `crime` near them, lawful NPCs schedule a call: after 1–5 s they take out a
phone (marker 「通報中」, `通報をやめさせる` in their menu, interrupted when aimed at / hit), and
5–7.5 s later call `G.police.reportCrime(type, pos, {severity × 0.6, instigator, victim, witness})`
and emit `npc:witnessCall {npc, type, pos, severity, instigator, victim}`. Witness reports are not
witnessed again. At most 2 callers at once.

## Interactions (tap → menu)

話しかける (dialog: 褒める / 挑発する / 道を聞く → POI list → map waypoint / じゃあね),
通報をやめさせる (while calling), 雇う ¥price (follower), カツアゲ (player armed: hands up, cash),
お金を渡す ¥1,000, 押す. Followers: 待て / ついて来い / 解雇する.

**Followers** (`G.npcs.hire(npc)` / `dismiss(npc)` / `followers`, max 3): follow the player,
fight whoever attacks or is attacked by the player, run to the player's vehicle and take the
passenger seats (`player:enterVehicle`), get out with the player. Minimap blip. Orders through
any follower's menu or `G.npcs.orderFollowers('follow' | 'wait' | 'attack', target?)` (ついて来い /
待て / 攻撃; the attack target defaults to the player's aim / lock-on target, else whoever attacked
the player last). `hirePrice(npc)` = archetype base × (1 − 0.35 × district reputation).
Hired NPCs get `follower = true` and `friendly = true` (so `G.combat.isFriendly` blocks player
damage to them); both are cleared on dismiss / death (`friendly` only if hiring set it).

## Vehicle occupants

`spawn({inVehicle, seat})` seats a cheap occupant (no capsule, no brain; `act 'vehicle'`). It
becomes a full pedestrian when it exits or is pulled out: carjacking (`vehicle:stolen`) ragdolls
the driver, who gets up and flees, fights (aggressive) or phones the police; passengers bail out.
Occupants leave burning / wrecked / sinking vehicles and flee. `G.vehicles.despawn` puts them
back on foot (`exitVehicle({instant})`). Drivers whose car is jumped on may get out and fight.

## System API

```js
G.npcs.list                      // every Npc (do not mutate)
G.npcs.setDensity(0..1)  G.npcs.density
G.npcs.riot(on)  G.npcs.rioting  // everyone (police excepted) fights the nearest person; emits npc:riot {on}
G.npcs.nearest(pos, r, filter?)  // alive by default
G.npcs.query(pos, r, out?, filter?)
G.npcs.hire(npc)  G.npcs.dismiss(npc)  G.npcs.followers  G.npcs.hirePrice(npc)  G.npcs.orderFollowers(cmd, target?)
G.npcs.reputation(districtId | {x,z} | null)  G.npcs.reputationAdd(id | pos, delta, reason)  G.npcs.reputationLabel(v)  G.npcs.reputations()
G.npcs.scenes.{start, list, kinds, defs, clear, enabled, max, stats}   // ambient scenes (below)
G.npcs.waitingAt(busStopPoi | {x,z}, r = 12)   // NPCs waiting for a bus there (reused array)
G.npcs.lines                     // LINES: add categories / lines; n.say('myCategory')
G.npcs.pickLine(category, npc?)  G.npcs.pickArchetype(x, z)  G.npcs.archetypes
G.npcs.emit(kind, pos, radius, intensity, source)   // convenience stimulus
G.npcs.stats()                   // {total, alive, ambient, far, seated, dead, target, ragdolls, followers, callers, heat, ms, …}
G.npcs.ambient = false           // ambient spawns off
```

Debug: `G.debug.npcStats()`, `G.debug.npcInfo(npc?)`, `G.debug.npcCrowd({count, radius,
archetype, preset, x, z, sidewalk})` (spawns a crowd on nearby sidewalks).

## Budgets

32 full NPCs ≈ 0.3–0.6 ms / frame in headless software rendering (`stats().ms`, moving
average of fixed + per-frame work). No per-frame allocations in the hot paths (reused temps,
interaction arrays, event objects); spawns are time-sliced.

## Social depth (`npc_social.js`)

**Reputation**: one value per district id in −1..1 (0 = unknown), saved (`reputation` save key),
drifting back towards 0 by ~0.1 per in-game hour. `G.debug.resetState()` (event
`debug:resetState`, called by the smoke harness between scenarios) clears it. Player crimes lower it (`crime` events weighted
by type × severity: murder 0.22, explosion 0.16, arson 0.12, gunfire / hit-and-run 0.1, robbery
0.08, assault 0.07 …); killing someone who was attacking civilians, stopping a mugging (+0.15),
mediating an argument (+0.05), giving directions (+0.04) and tipping buskers (+0.02) raise it.
Labels (`reputationLabel`): 英雄 ≥ 0.6, 好意的 ≥ 0.25, 普通, 警戒 ≤ −0.25, 恐怖 ≤ −0.6. Effects:
greetings / remarks switch to `greet:hero` / `greet:friendly` / `greet:wary` lines, wary NPCs
(rep < −0.45, not brave / gang / police) keep away from the player (`repWary`), hire prices change,
strays are warier of a feared player. `npc:reputation {district, value, delta, reason}` is emitted
on every change (payload object reused); tier changes show a notice.

**Night shift** (`isNight()` 21:00–05:00): different ambient activity weights (phones, smoking,
chatting, vending), nightlife / drunk archetypes, fewer tourists. **Rain**: ~45 % take out an
umbrella, the rest hurry or run for cover (`shelter` act: awnings / bus shelters / doorways found
with a short upward ray, `findCover`), beach-goers and joggers excepted. **Queues**: vending
machines and ATMs (`G.props` entities `vending_machine` / `atm`) are used in order (`use` act,
≤ 3 per prop, 0.85 m spacing, `queue` lines, a can in hand afterwards; `stats().queued`). **Chatter**:
groups standing together run scripted two-line conversations from `CONVOS` (bubbles alternate).

## Ambient scenes (`G.npcs.scenes`, `npc_scenes.js`)

Small scripted groups staged at fitting places and times, at most `scenes.max` (2; 1 on `low`)
active, checked every 4–7 s, never right after player violence (`heat`). Each member is a normal
`Npc` with `act 'scene'`, `scene` (the `Scene`), `sceneRole`; reactions pre-empt the scene as
usual and serious ones (flee / cower / fight / ragdoll …) break it up (`disperse(reason)`: members
wander off as ambient pedestrians). **Event crowds** (`start(kind, {event: true})`, used by the
world-events director for celebrity / performer events, or `disperse('event')`) do not join the
ambient population: members get `npc.vanish = true` and are despawned as soon as they are out of
view (or beyond the despawn radius), so an ended event leaves no crowd behind. Scenes end after `dur`, when everyone left, when the player is
> 170 m away, or when they are out of view for 25 s after dispersing.

| kind | where / when | interaction |
|---|---|---|
| `busker` | sidewalks 10–22:30, dry | listeners gather and clap (`music` stimulus); 投げ銭 ¥100 |
| `stall` | pier / marina / park / shrine / plaza / station / onsen 10:30–22:30 | たこ焼きを買う ¥500 (heals) |
| `construction` | sidewalks by day | cones / barrier / sand pile; workers dig, flag, drink |
| `taichi` | parks at dawn | slow synchronised moves |
| `football` | parks, afternoons | kids pass a ball (can be kicked away) |
| `beach` | beach, 10–17 | sunbathers + volleyball net and players |
| `anglers` | shore / pier | rods, occasional catch |
| `photog` | viewpoints / landmarks | tripod, framing |
| `monks` | temple, dawn / dusk | sweeping, prayer |
| `wedding` | shrine, 10–15, every third day | procession (white / black kimono, priest, guests) |
| `karaoke` | sidewalks late at night | drunk stragglers singing, staggering |
| `skaters` | sidewalks / plazas, afternoons | tricks, falls |
| `protest` | plazas by day | placards, chants; dispersed by police / violence |
| `mugging` | alleys, evenings / night | 助けて! marker; やめろ! (mugger bolts or fights); saving the victim → cash + reputation |
| `argument` | sidewalks | escalates to shoving / a fight; 仲裁する |
| `lost` | near the player, tourists | asks directions; 道を教える (reputation) |
| `celebrity` | sidewalks downtown / neon | fans mob a star; サインをもらう |

```js
G.npcs.scenes.start(kind, {x, z, yaw, forced, near, event})   // forced / near: ignore the 45 m minimum and placement filters; event: members vanish out of view on disperse → Scene | null
G.npcs.scenes.list      // live Scene[] (do not mutate)   .kinds   .defs (SCENE_DEFS, extendable)   .stats() {scenes, active, byKind}
G.npcs.scenes.clear()   G.npcs.scenes.enabled = false   G.npcs.scenes.max = 1
Scene: {id, kind, name, x, y, z, yaw, members[], props[], active, state ('on'|'dispersed'), t, dur, data, poi,
        at(r, f, out), spawn(role, r, f, opts), prop(kind, r, f, dyaw, variant), attach(npc, kind, bone), disperse(reason), alive()}
```

A definition is `{name, dur:[min,max], where: 'sidewalk'|'poi'|'park'|'beach'|'shore'|'plaza'|'alley'|'player',
pois?, when(ctx), weight, cooldown, setup(sc) → false to abort, update?(sc, dt), member(sc, npc, dt,
think, data), items?(sc, npc, out, player), onLeave?(sc, npc, next) → true keeps the scene,
onDisperse?(sc, reason), dispose?(sc)}`; `ctx` = `{hour, day, rain, biome, style, type, district,
urban, park, onFoot}`. Events: `npc:sceneStart {scene}`, `npc:sceneEnd {scene, reason}`,
`npc:heroic {kind, pos, npc}`.

## Animals (`G.animals`, order 70)

Entity `type 'animal'`, `faction 'animal'`. Quadrupeds / birds-on-foot are rigged procedural
`Animal`s (`kind` ∈ dog, cat, fox, tanuki, deer, boar, rabbit, monkey, cow, horse, sheep,
chicken) with gait animation, variants (`coats`), kinematic capsule only within 45 m of the
player (`body`), ragdoll ball on big hits, corpses that stay a while. Birds in the air / on the
ground (pigeon, crow, sparrow, seagull), koi, jumping fish, dolphin pods, the shark body,
butterflies, fireflies and happy hearts are **instanced critters** (`G.animals.critters`, a few
draw calls in total). Budget: ≤ 14 quadrupeds (`AMBIENT_MAX` 7 ambient), far ones tick every 3rd
step; `stats().ms` ≈ 0.05–0.1 ms with a full farm in headless.

Perf follow-up (animal_inst.js owner, from rel-final-perf): every critter pool except
butterflies, koi and fish casts shadows (`castShadow`), and all pools have `frustumCulled =
false`, so the bird flock InstancedMesh (`critters_birds`, ≤ 140 birds) is drawn in every shadow
pass while birds exist, about 13–20k tris measured. Suggest `castShadow = false` for birds, or
only at the higher quality levels.

```js
G.animals.spawn(kind, {pos:{x,y:NaN,z}, yaw, variant, home:{x,z,r}, radius, owner (npc), wild, tame, perch,
                       persistent, ambient, state, stateDur, count (birds), target (shark)}) → Animal | Flock | shark
G.animals.despawn(a)  G.animals.clear()  G.animals.list  G.animals.nearest(pos, r, kind?)  G.animals.setDensity(0..1)
G.animals.addFlock(kind, x, z, n, {radius, circling}) → Flock {kind, x, z, state 'ground'|'flying', birds[], home}
G.animals.scatter(x, z, r, strength)      // flocks take off
G.animals.leash(npc, 'dog') → Animal      // a dog walked on a leash (ribbon drawn to the owner's hand)
G.animals.spawnShark(target = player, {dist}) → shark   G.animals.sharks   G.animals.sharksEnabled = false
G.animals.pet(a) / feed(a) / tip(a) / ride(a) / dismount()   G.animals.riding   G.animals.koi (pond entity)
G.animals.ambient = false (off under ?test=1; &animals=1 on)   G.animals.cicadaLevel (0..1)   G.animals.stats()
Animal: {kind, name, displayName, pos, velocity, yaw, radius, height, alive, health, maxHealth, state, home, owner, friend,
         wild, tame, perch, rig, group, body, rag,
         flee(from, sec), attack(target), follow(target, sec), setState(s, dur), takeDamage(amount, info), ragdoll(info),
         ignite(), extinguish(), getInteractions(player), onTap()}
```

**States**: `idle wander graze peck sniff sit lie flee charge attack follow happy ridden tipped
ragdoll dead` (birds: ground / flying per flock). **Spawning** by biome, POI and time
(`BIOME_KINDS` / `BIRD_BIOME`): strays and leashed dogs in town, cats on walls / roofs in the old
town and fishing town (`perch`, body tilted to pitched roofs), pigeons / crows / sparrows in the
city, seagulls at the coast, deer and foxes in forests (deer also at the temple), boar in the
mountains, rabbits and tanuki in fields at dusk, monkeys at the onsen, farm herds (cows, horses,
sheep, chickens) on `farm` POIs, koi in `pond` water bodies, fish jumping near shores, a dolphin
pod offshore, butterflies in green biomes by day, fireflies at night in wetlands / fields / near
ponds, cicada chorus 8:30–17:30 in forests / parks / suburbs (`animals:cicada {pos, intensity}`
+ `cicada` sound hook). Sharks: a swimmer more than 16 m deep in the sea for 8 s gets one.

**Reactions**: `stimulus` gunfire / explosion / crash / honk / siren / engineRev / alarm / fire /
scream / melee / throw / bump / stunt / flash scatter flocks (per-kind radius) and send shy
animals running (`SHY` distances: deer 16 m, fox 13, rabbit 9 …); boar charge when hurt or
provoked (22 damage + knock-down), stray dogs bark at a feared player (district reputation < −0.4) and bite back only when hit while already riled (a first light hit makes any dog flee), cats keep their distance. Hurting a pet-kind animal in front of people costs 0.06 reputation and makes bystanders scream.
Vehicles knock animals down; `G.combat.dealDamage` → `takeDamage` → flee, ragdoll, `death
{entity, info}`. **Interactions**: なでる (pet → hearts, happy pose, strays follow the player a
while), えさをあげる (feed), 牛を倒す (cow tipping), 乗る / 牛に乗る (horse / cow ride: player
state `animalRide`, joystick + dash, 調べる to dismount), コイにエサをあげる at ponds. Events:
`animal:spawn / animal:despawn {animal}`, `animal:pet / animal:feed / animal:tip / animal:ride
{animal}`, `animal:sharkBite {animal, target}`.

Debug: `G.debug.animalStats()`, `G.debug.animalInfo(a?)`, `G.debug.animalSheet({kinds, variants,
spacing, rowSpacing, perRow, pose, speed, yaw})` → Group for `G.debug.showcase`.
