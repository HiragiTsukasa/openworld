# Pedestrians — API notes (`G.npcs`, order 68)

Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/68_npc.mjs`
(population bounds, sidewalks vs road, crosswalk wait / cross, a reaction to every §13 stimulus
kind, damage → ragdoll → get up → death → cash pickup, witness call + interruption, follower in
the player's car, occupants + carjacking, despawn leak check, riot).

| file | role |
|---|---|
| `src/entities/npc.js` | system: archetypes, population (spawn / despawn ring, density), public API, event wiring, update loops |
| `src/entities/npc_agent.js` | `Npc` entity: kinematic capsule, sidewalk-graph steering, crossings, avoidance, vehicle clearance, ragdoll / injury / death, seats, hand props, speech |
| `src/entities/npc_brain.js` | activities (`ACTS`), stimulus reactions (`REACT`), witnesses + calls, fights, panic relay, followers, loot |
| `src/entities/npc_talk.js` | interaction menu + dialogs (話しかける / 雇う / カツアゲ / お金を渡す / 押す …) |
| `src/entities/npc_lines.js` | Japanese line bank `LINES` (`category` and `category:variant`), `pickLine`, `VOICE_MOOD` |
| `src/entities/npc_props.js` | shared hand-prop meshes: phone, cigarette, umbrella, pistol, bat, rod, can, bag |
| `src/entities/npc_shared.js` | constants `C`, module state `S`, temps, helpers (npc files only) |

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
n.getInteractions(player)  n.onTap()
```

Damage goes through `G.combat.dealDamage` as usual. A civilian hit by the player flees at once
(aggressive ones turn round and fight a moment later); gangs, guards and police fight back via
`G.combat.melee` / `G.combat.fire`.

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
passenger seats (`player:enterVehicle`), get out with the player. Minimap blip.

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
G.npcs.hire(npc)  G.npcs.dismiss(npc)  G.npcs.followers  G.npcs.hirePrice(npc)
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
