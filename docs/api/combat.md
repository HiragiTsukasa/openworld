# Combat — `G.combat` (76), `G.weapons` (76.5), `G.inventory` (77), `G.fire` (78), `G.destruction` (79)

Stage 1 of the combat module: weapons, the combat core and the inventory. Source JSDoc is the
ground truth for signatures. Smoke coverage: `tools/smoke.d/76_combat.mjs` (definitions, inventory
+ save round-trip, hitscan zones / pellets / falloff, rockets, grenade fuse, explosion falloff, taser,
gravity gun, paint, lock-on rules, pickups, weapon wheel, every weapon through `G.weapons.use` and
the real trigger, NPC aim model, TTK table). Stage 2 (fire propagation, destruction, combat feel)
is documented from "Fire" down; its smoke coverage is `tools/smoke.d/78_fire.mjs`.

| file | role |
|---|---|
| `src/gameplay/combat.js` | `G.combat`: dealDamage, explode, melee, fire (hitscan), lockOnTarget / cycleTarget, npcFire, trackThrown, expectedTTK |
| `src/gameplay/weapons.js` | `WEAPON_DEFS`, `G.weapons`: trigger handling (`use`), magazines / reload / spin-up / cook / charge, hand models + IK poses, weapon wheel, sniper scope, NPC weapon models, pickups API |
| `src/gameplay/inventory.js` | `G.inventory`: weapons, ammo (clip + reserve), counted items (`ITEM_DEFS`), use, save |
| `src/gameplay/cmb_models.js` | procedural weapon / projectile / pickup models (`createWeaponModel`, `createProjectileModel`, `createPickupModel`) |
| `src/gameplay/cmb_projectiles.js` | rockets (homing optional), grenades (bouncing bodies + fuse), molotovs (fire pools), sticky bombs |
| `src/gameplay/cmb_special.js` | gravity gun (`G.weapons.gravity`), flame / water / foam jets (`G.weapons.jets`) |
| `src/gameplay/cmb_pickups.js` | world pickups (`G.weapons.pickups`) |
| `src/gameplay/cmb_ai.js` | NPC shooter model (`aimFor`, `canSee`, `hitChance`) |
| `src/gameplay/cmb_feel.js` | hit-stop, slow-motion beat, delayed / layered blast sound, per-weapon shake, ground chunks |
| `src/gameplay/fire.js` | `G.fire`: burning ground cells, entity fires, fuel spills / leaks, heat, extinguishing |
| `src/gameplay/fire_fx.js` | the flame field (one instanced shader mesh for every ground flame + ground glow) and the char field (instanced burnt-ground patches) |
| `src/gameplay/destruction.js` | `G.destruction`: break, breakable / glass registries, structures, debris, chips, part detachment |
| `src/gameplay/dst_debris.js` | `MATERIALS`, the pooled piece / debris instances (bodies in group DEBRIS) |
| `src/gameplay/dst_structs.js` | pre-fractured structure kinds (`STRUCTS`) |

## Weapon definitions (`G.weapons.defs[id]`, `G.weapons.get(id)`)

Ids: `fist bat knife katana pistol smg shotgun rifle sniper minigun rpg grenade molotov sticky_bomb
flamethrower taser gravity_gun paint_gun water_gun fire_extinguisher` (`G.weapons.ids`).

Fields other modules read (keep stable): `id, name (JP), type ('melee'|'gun'|'launcher'|'thrown'|
'spray'|'special'), cls ('pistol'|'smg'|'shotgun'|'rifle'|'sniper'|'heavy'|'launcher'|'thrown'|
'spray'|'special'|'melee'), damage, range (m), rate (uses per second), auto (hold to fire), spread
(rad, base half-cone), bloom (rad added per shot), pellets, ammo (rounds given with the weapon; 0 =
needs none), mag (magazine, 0 = belt / none), maxAmmo (reserve cap), reloadTime (s), falloff
{start, end, min}, headshot (×), impulse (N·s), knockdown (0..1), penetrate, noise (stimulus radius
m), price (¥), ammoPrice (¥ per `ammo` pack), icon ('w_<id>'), sound, anim, aim ('aim1h'|'aim2h'),
two (two-handed), heavy, tracer (every nth shot), casing, zoomFov, autoAimCone (rad), projectile
('rocket'|'grenade'|'molotov'|'sticky'), explosive {radius, damage, force}, fuse (s), fire, stun (s),
paint, water, extinguish, arc (melee, rad), spinUp (s), speed (projectile m/s), shortName`.

`shortName` (≤ 5 characters, e.g. `flamethrower` 火炎放射, `rpg` ロケラン, `sniper` スナイパー;
otherwise = `name`): what the HUD weapon chip and the touch weapon wheel show
(`def.shortName || def.name`, 素手 for none). Full names stay in shops and menus.

Vehicle guns (vspecial) call `G.combat.fire(vehicleOrGunner, 'minigun', …)`; unknown ids fall back
to a generic 20-damage gun.

## `G.combat` (ARCHITECTURE §11)

```js
G.combat.dealDamage(target, amount, info) → dealt
// info: {type:'bullet'|'melee'|'explosion'|'fire'|'collision'|'fall'|'drown'|'crush'|'electric',
//        source, instigator, point, dir, impulse, weapon, zone ('head'|'torso'|'legs'), mul}
G.combat.explode(pos, {radius=6, damage=100, force=6000, instigator, source, fire, size, los=true, weapon}) → entities damaged
G.combat.melee(attacker, {range=1.8, arc=1.7, damage=12, impulse=260, weapon, knockdown, charged, finisher}) → [entity]
G.combat.fire(shooter, weaponId, origin, dir, {spread, range, fxOrigin}) → lastHit | null
G.combat.lockOnTarget(from, {range=45, angle=0.42, types, vehicles, force}) → entity | null
G.combat.cycleTarget(from = G.player, {range, angle}) → entity | null
G.combat.announceShot(shooter, weaponId, origin, dir, noise, severity)
G.combat.npcFire(npc, target, weaponId, {skill, lead, spreadMul}) → bool
G.combat.trackThrown(entity, body, instigator, {mass}) → record
G.combat.aimFor(shooter, target, weaponId, outDir, {skill, lead, spreadMul}) → outDir;  G.combat.lastAim {visible, dist, error, blocked}
G.combat.canSee(shooter, target, {head}) → bool;  G.combat.hitChance(weaponId, dist, {skill, targetRadius, targetSpeed}) → 0..1
G.combat.expectedTTK(weaponId, dist, {health=100}) → {shots, time, hitChance, perShot}
G.combat.lastHit   // shared {point, normal, distance, entity, zone, body, hits}: copy what you keep
G.combat.stats()
```

* **dealDamage** — refuses dead targets, `invincible` (except the player, who absorbs through
  `player.takeDamage`), friendly fire (player ↔ entities with `friendly` / `follower` / faction
  `'friend'`; same non-civilian faction — police vehicles carry faction `'police'` while a unit
  owns them, so officers' stray rounds do not wreck their own cars; a stolen one is fair game
  again) for everything but fire and collisions; applies `info.mul`,
  armor absorption (60 % for non-player targets with `armor`), the `oneHitKill` cheat; calls
  `target.takeDamage(amount, info)` (or lowers `health` and emits `death` for plain entities);
  records `target._lastHit = {instigator, source, type, weapon, amount, time, zone}` for kill
  attribution; emits `damage {target, amount, info}`; the player's hits report crimes
  (`assault / murder / copAssault / copKill / propertyDamage`, throttled 0.5 s per type) and
  show damage numbers (`G.ui.floatText`, setting `damageNumbers`).
* **explode** — `G.physics.applyExplosion` impulse, damage × `(1 − d/r)^0.85` (× 0.35 behind
  terrain / static cover when `los`), knock-downs, `G.props.breakAll` beyond the entity radius,
  `G.fx.explosion(pos, size, {fire})` (its own decal / light / shake / sound — do not add more),
  `explosion {pos, radius, damage, instigator, source}` event, `explosion` stimulus (radius
  ≥ 60 m), crime `explosion`, optional `G.fire.ignite`. Re-entrant calls (chain reactions, barrels)
  are queued with a 0.1–0.35 s delay.
* **melee** — sweeps characters, props and vehicles in the arc (shop glass through a short ray),
  impulses, knock-downs (`knockdown` + `charged`), finishing blows on downed people (× 1.5),
  surface FX, `melee` stimulus, the `explosivePunch` ability.
* **fire** — hitscan with pellets, spread (uniform disc for pellets, triangular for single
  rounds), falloff, head × `headshot` / legs × 0.75, soft-body penetration (`penetrate`),
  ricochets off concrete / metal at grazing angles, taser stun (`type: 'electric'`, ragdoll +
  `stunnedUntil`), paint (decals; every 3rd hit recolours a vehicle, NPC tops recolour), surface
  FX via `G.fx.impact(kind, point, normal, {dir, decal, sound})` with the kind from the entity
  (`flesh / metal / wood / material`) or `G.world.surfaceAt`, tracers every `def.tracer` shots,
  shell casings, muzzle flash + sound, `weapon:fire`, `gunfire` stimulus (radius `noise`), crime
  `gunfire`. Launchers / thrown ids spawn projectiles, sprays run a jet tick, melee ids swing.
  **Vehicle-mounted shots** (shooter is a vehicle or an armed occupant) skip flash / tracer /
  sound / events — the vehicle weapon draws its own. Ammo is NOT consumed here (callers do).
* **lockOnTarget** — best living target in the cone (score = distance × (1 + 2.5 × angle), the
  current `aimTarget` is sticky), never friendlies, never through terrain / buildings / vehicles /
  props; the player's cone scales with the `autoAim` setting (0 → no automatic lock unless
  `force`). While aiming, `tap:world` on a person locks it, on empty space cycles clockwise.
* **NPC shooter model** (`cmb_ai.js`) — 1σ aim error = 0.006 + 0.045 × (1 − skill) + distance /
  60 × 0.018 + target speed / 8 × 0.03 + own speed / 6 × 0.02 rad (× 1.6 when the chest is hidden,
  × 1.3 when only the head shows, × 0.4 for snipers), lead on moving targets. Police / gang
  modules: `npc.weapon = 'pistol'; npc.skill = 0.6; npc.aimTarget = player;
  G.weapons.use(npc)` (or `G.combat.npcFire`) and `G.weapons.attachTo(npc, 'pistol', {aiming})`
  for the hand model (two-handed weapons use left-hand IK while aiming).

### Events, stimuli, crimes

Emits `damage`, `explosion`, `weapon:fire {weapon, shooter, origin, dir}`, `weapon:change`,
`weapon:reload {weapon, active}`, `item:pickup {item:{id, count}}`, `item:use {item, count}`,
`inventory:change {id, count, delta}`; stimuli `gunfire` (radius `noise`), `explosion`, `melee`,
`aim` (player module), `throw` (gravity gun launch), `fire` (molotov / flamethrower), `theft`
(gravity gun on a vehicle), `crash` (thrown objects); `G.police.reportCrime` for the player's
gunfire / explosion / assault / murder / copAssault / copKill / propertyDamage / arson.
Listens: `tap:world` (lock-on), `interaction {id:'throw'}` (thrown carried objects deal
impulse damage for 4 s), `death` (NPC weapon drops), `npc:despawn`, `vehicle:despawn`,
`player:died`, `player:state`, `game:new`.

## `G.weapons`

```js
G.weapons.handlesInput === false   // the player module reads `attack` and calls use()
G.weapons.use(shooter = G.player) → bool   // one trigger pull / held-trigger tick
G.weapons.reload(id = current) → bool,  cancelReload(),  reloading, reloadProgress
G.weapons.openWheel() → handle | null      // G.ui.wheel, slow motion; also G.inventory.openWheel()
G.weapons.attachTo(entity, weaponId | null, {aiming, autoPose=true}) → {model, aiming, setAiming(b), dispose()} | null
  // while aiming: barrel toward entity.aimTarget, left-hand IK (two-handed), 'aim1h'/'aim2h' upper layer +
  // aimPitch/aimYaw on the character unless autoPose is false (the npc module owns the pose then)
G.weapons.detachFrom(entity),  attachedTo(entity)
G.weapons.spawnPickup(kind, pos, opts) → pickup   // kinds money | ammo | weapon | health | armor | item
G.weapons.dropWeapon(entity, weaponId, ammo) → pickup
G.weapons.showcaseGroup(ids?, {spacing, perRow}) → THREE.Group (userData.dispose())
G.weapons.current, model, spin, cooking, charge, bloom, holding, aimFov, activeWheel, stats(), clear()
G.weapons.projectiles  // {launch(kind, {owner, instigator, origin, dir, speed, def, weapon, fuse, target, velocity}), detonate(owner?), count, list, clear()}
G.weapons.gravity      // {grab(owner, origin, dir, range), beginCharge(), launch(), drop(silent), held, owner, charge, massLimit (3500 kg)}
G.weapons.jets         // {tick(shooter, def, muzzle, dir, eye), stop(), active, weapon,
                       //  ground → {ignitions, refreshed, capped, burning, cap, spacing, size, fuel}}
G.weapons.pickups      // {spawn, remove, clear, list, count, stats()}
```

* **Player trigger** (`use(player)`): melee → wind-up swing (fists: 3-hit combo, hold after the
  jab → charged heavy punch / kick, knife quick stabs, bat / katana wide arcs, katana light
  trail); guns → magazine check (auto reload when empty with reserve, `empty` click otherwise),
  minigun spin-up (hold), bloom + movement / hip-fire / crouch spread, shot along
  `player.getAim`; thrown → starts cooking (release throws, the fuse shortens by the cook time,
  over-cooking explodes in the hand); launcher → rocket; sprays → jet tick per call; gravity gun
  → grab, then hold to charge and release to launch. Own buttons: `reload`, `weaponWheel`
  (`weaponNext / weaponPrev` are read by the player module).
* **Models**: the equipped weapon is attached to `character.bone('handR')` (grip at the origin,
  barrel +Z); while aiming / firing the barrel follows the aim direction and two-handed weapons
  put the left hand on `gripL` through `setIK`. Hidden while swimming, climbing, ragdolling, in a
  vehicle (except drive-by aiming) or carrying. Rocket warhead shows when loaded, minigun barrels
  spin, gravity gun glows with the charge.
* **Scope**: `zoomFov > 0` (sniper) → DOM overlay in `G.ui.layer('hud')` with range read-out and
  breath sway (less while crouching); the camera rig zooms (fov 26) for the sniper.
* **Pickups** (`type: 'pickup'`): glowing bobbing models, `collect(player)` (interaction.js
  auto-collects within `pickupRadius` unless `autoCollect: false` → 「拾う」), `name`, `icon`,
  `persistent`, `life` (default 120 s), ballistic drop with `velocity`. NPCs killed by the player
  drop cash (42 %) and sometimes ammo; armed NPCs with an attached model drop the weapon (75 %).

## `G.inventory`

```js
give(id, n = 1) → count     // weapon id (first: full mag + def.ammo reserve; again: ammo), 'ammo_<weapon>', or item
has(id, n = 1), count(id), capacity(id), remove(id, n = 1) → bool, use(itemId) → bool, list()
weapons (ids, 'fist' always), current, equip(id) → bool, next(), prev(), openWheel()
ammo(id) (clip + reserve, Infinity when none needed), clip(id) (null for belt / none), reserve(id)
needsReload(id), fillMag(id) → moved, canFire(id), addAmmo(id, n) → total, useAmmo(id, n = 1) → bool
itemDefs (ITEM_DEFS), registerItem(def) → def, sellPrice(id) → ¥
snapshot(), restore(data), clear(), startingLoadout()
```

* `weapon:change` payload: `{weapon: {id, name, icon, ammo, mag, reserve}, id, def, prev}` (one
  shared object; HUD / touch read it synchronously). `useAmmo` / `addAmmo` / `fillMag` on the
  equipped weapon re-emit it so ammo counters stay live.
* Items (`ITEM_DEFS`): `phone, medkit, onigiri, bento, ramune, can, coffee, armor_vest,
  repair_kit, parachute, lockpick, bait, fish, coconut, kaki, rice, cabbage, corn, collectible,
  key, camera_film, spray_can`; def `{id, name, icon, stack, price, sell, category
  ('heal'|'food'|'gear'|'misc'|'collect'), desc, use(player) → boolean}`. `use(id)` removes one on
  success. Shops: `registerItem(def)` (economy) then `G.inventory.give(id)` on purchase;
  `sellPrice(id)` for pawn shops. Weapons are sold by giving the weapon id (`def.price`,
  `def.ammoPrice` per `def.ammo` pack through `give('ammo_<id>', def.ammo)`).
* Save key `inventory` (weapons, ammo, clips, items, current). Starting loadout: fists + phone;
  `game:new` resets to it. The `infiniteAmmo` cheat (`G.sandbox.cheats`) makes ammo free.

## Balance (TTK vs 100 hp, torso, from `expectedTTK`; shots / seconds / per-shot hit chance)

| weapon | 10 m | 30 m | 80 m |
|---|---|---|---|
| pistol | 5 / 0.9 s / 1.00 | 5 / 0.9 s / 1.00 | 15 / 4.4 s / 0.59 |
| smg | 7 / 0.5 s / 1.00 | 10 / 0.75 s / 0.79 | 75 / 9.8 s / 0.20 |
| shotgun | 2 / 0.8 s / 0.60 | 67 (falloff + pellets miss) | — |
| rifle | 4 / 0.33 s / 1.00 | 4 / 0.33 s / 1.00 | 6 / 0.56 s / 0.69 |
| sniper | 1 | 1 | 1 |
| minigun | 6 / 0.9 s (spin-up) / 1.00 | 10 / 1.0 s / 0.50 | 71 / 3.0 s / 0.09 |

Spread model: single rounds sample a triangular distribution of half-width `spread` (σ ≈ 0.41 ×
spread), pellets fill a uniform disc of radius `spread`; the torso target is a 0.35 m disc. The
table is printed by `tools/smoke.d/76_combat.mjs` ("TTK (10/30/80 m)") after every retune.

Flamethrower on the ground: every jet hit on a surface at least 1 m from the pools it already
lit starts a small ground fire through `G.fire.ignite` (size 1.3, ~10 s of fuel, also on tarmac /
concrete); holding the jet on one spot refreshes that pool (every 2.5 s) instead of stacking new
ones; ≤ 24 jet pools burn at a time (`G.weapons.jets.ground`). A 3 s sweep lays a ~10 m line.

Grenades in flight: the thrown model is about twice life size (entity radius 0.15), drags a thin
smoke ribbon that draws the arc and carries a red fuse light (`fuseRed`, emissive, blooms) that
blinks faster towards the bang (13 → 24 → 46 Hz); each blink throws a short red light flash on
the surroundings when the camera is within 45 m.

Explosions: rpg 7.5 m radius / 240 dmg, grenade 7 m / 170, sticky 6.5 m / 180; damage falls off
with `(1 − d/r)^0.85`, × 0.35 behind cover (the smoke prints the measured 3-NPC falloff). NPC
accuracy: `aimError(skill, dist, targetSpeed, shooterSpeed)` (exported from `cmb_ai.js`) is the
angular error σ used by both `aimFor` and `hitChance`: 0.0045 + (1 − skill) × 0.022 + distance and
point-blank terms + up to 0.02 for a running target and 0.015 for a moving shooter; at skill 0.5 a
standing player is hit ≈ 85 % at 10 m, 45 % at 30 m, 15 % at 80 m.

### Poses and screenshots

The weapon model hangs from `character.bone('handR')`; while aiming / firing its barrel is slerped
onto the aim direction in world space, two-handed weapons add a left-hand IK target that is the
model's `gripL` marker slid back along the gun whenever it is beyond the support arm's reach
(`IK_REACH` 0.58 m). Note for test scripts: `G.debug.advance()` renders only its last frame, which
leaves characters on their offscreen LOD (no hand IK) — step `advance(1/60, {render: true})` a few
frames before a pose screenshot.

## Fire — `G.fire` (order 78)

Fire is a world system on a 2 m ground grid. A *hearth* is one connected burning area (entity
`type: 'fire'`, `ground: true`, `pos` = centroid, `radius` ≤ 14, `cells`, `total`, `instigator`,
`extinguish()`); a burning entity gets an *entity fire* (`ground: false`, `target`). Both are in
`G.fire.list` and in the entity registry (`G.entities.byType('fire')`).

| member | |
|---|---|
| `ignite(pos \| entity, {size=1, instigator, fuel, duration, normal, quiet})` → fire \| null | Ground: lights the cell under `pos` (joins a neighbouring hearth); `size ≥ 1.4` splashes onto the 4 neighbours, `≥ 2.2` onto 8 (molotov pools); `fuel` = seconds the igniter's own fuel burns where the ground has none (default 5 + 3 × size; molotov 22, flamethrower 7) — on vegetation or a spill the ground takes over and the fire spreads; an explicit `duration` makes a *contained* fire that burns exactly that long on any ground and spreads nowhere (scripted fires, camp fires); `normal` of a wall leaves soot and a short flame; water → steam, null. Entity: calls the entity's own `ignite({instigator, fromFire: true, type: 'fire'})` first (vehicles start their fuse, NPCs panic, props burn), trees char through vegetation and light the ground; structures → null. |
| `extinguish(fire \| entity \| pos, radius=2, strength=1)` → n | A fire / burning entity goes out whole. A position soaks everything within `radius`: `strength ≥ 1` kills at once (cannon, water drop, hydrant), less accumulates (the water gun's 0.45 ≈ 3 ticks per spot, foam 0.8); soaked ground cannot re-ignite for 20 s. |
| `at(pos, radius=0)` → boolean | anything burning within `radius` of `pos` |
| `heatAt(pos)` → 0..1.6 | flame heat at a point (0 outside ~3 m of a burning cell) |
| `fuelAt(x, z)` → 0..1 | what the ground would feed a fire (0: asphalt, concrete, sand, rock, water, burnt, soaked) |
| `risk(x, z)` → 0..1 | wildfire risk now: biome dryness × weather (rain / wet ground ≈ 0, dry wind high) |
| `spill(pos, {radius=1.2})`, `trail(from, to)` → n | fuel on the ground (oil decals, ≤ 160 cells): lights from any flame, `spark`, explosion or burning neighbour and races along on any surface (a 22 m trail in ~3 s) |
| `leak(vehicle, {length=45, duration=30, instigator})`, `leaking(vehicle)` | a punctured tank drips a trail while the vehicle moves; fire reaching a leaking vehicle ignites it and it explodes ~1 s later. Bullets into the rear lower third of a vehicle start a leak 45 % of the time. |
| `spark(pos, instigator, chance=1)` → fire \| null | lights spilled fuel at `pos` (bullet impacts call it with chance 0 = fuel only) |
| `list`, `cells`, `cellCount`, `cap`, `stats()`, `clear(resetBurnt)` | live fires, burning cells, budget, counters (`G.debug.fireStats()`), reset |

Behaviour:

* **Fuel**: `G.world.surfaceAt` base (grass 0.46, wood 0.8, dirt 0.1, mud 0.03, everything paved 0)
  + `G.vegetation.fuelAt × 0.75`, × biome dryness. A cell burns `6 + 11 × fuel` s; every ~1.2 s it
  tries its 8 neighbours with probability `0.09 × fuel^0.6 × wind × dryness` (faster downwind,
  slower upwind, by `G.weather.windSpeed` / `windDir`); above 5.5 m/s embers spot a few cells
  ahead. Burnt cells never burn again this session; behind the front the vegetation is charred
  per 8 m block through `G.vegetation.burnAt(pos, 6, {decal: false})` (≤ 1 call / 0.3 s,
  `stats().vegQueue` pending; the vegetation records the ground in its burnt-cell grid, so it stays
  bare however large the fire gets) and every burnt-out cell leaves a terrain-aligned charcoal
  patch of the fire's own (a ring of 280 / 480 / 800 / 1200 instances, one draw call, independent
  of the shared decal budget; `stats().chars`) — one char mark per place, no extra scorch decal.
* **Crown fire**: a cell that burns under a tree ≥ ~4 m owns that tree (`cell.crownH`, ≤ 26 m):
  after ~1 s the flames climb the trunk and torch the crown (one or two tall flame billboards at
  0.2–0.95 × tree height + a trunk flame near the camera, crown embers, the light / loop anchors
  prefer torching trees and sit at crown height), and when the cell burns out the tree is charred
  to a snag at once (`burnAt` at the trunk). `stats()`: `crowns`, `crownFlames`, `crownTop` (m
  above the ground).
* **Lightning**: `weather:lightning {dir, distance}` within ~420 m of the player lights the
  ground where it strikes with probability `0.1 + 1.3 × risk` when there is fuel (≤ 1 fire per
  25 s) — dry thunder over the desert or farmland starts wildfires, rain keeps `risk` near 0.
* **Budget**: active cells ≤ 56 / 100 / 160 / 240 (low … ultra). At the cap the most burnt-out
  cell makes room, so a wildfire becomes a moving front instead of stalling. Cells beyond 150 m
  from the player tick at quarter rate, beyond 460 m they are dropped (so are their fires).
  ≤ 28 hearths, ≤ 28 entity fires. Measured cost: 0.01–0.05 ms per tick, the same per frame for
  the flame field, ~100–140 soft + ~130 glow particles at the cap on `high`.
* **Rendering**: one instanced shader mesh draws every ground flame (≤ 4 billboards per cell +
  a ground glow, premultiplied, HDR, night-exposure compensated; the tongues are a noise height
  field measured in metres, so wide grass flames and tall tree flames share one look) — no
  particle emitters per cell.
  Smoke columns, embers and a tall plume over the biggest fire come from `G.particles` through
  rate budgets; light flicker and the fire loop use ≤ 3 `G.fx.attachFire` anchors on the hottest
  cells near the camera.
* **Heat**: everything standing in flames takes `fire` damage through `G.combat.dealDamage`
  every 0.5 s; wooden props catch after ~1 s, the living (NPCs, animals, the player) after ~3 s
  in the flames — running through a fire burns but does not set alight; heat cools off again
  outside. Once ignited NPCs / animals panic, vehicles start their fuse, the player burns for
  3.5 s, props char and break. Buildings only get soot decals.
* **Out**: rain (a 160-cell wildfire is out in ~15 s of steady rain), water bodies, `extinguish()`
  — which is what hydrant jets (props), fire crews (traffic) and the water gun / extinguisher call
  — and fire trucks: a `fire_truck` standing (≤ 2 m/s) within 45 m of flames hoses the burning
  cell nearest to it with its roof monitor (one 3.2 m spot per 0.5 s). Fire engines take no heat
  damage from ground fire (a leaking tank, bullets and blasts still hurt them).
  `nearest(pos, maxDist = 60, out?)` → `{x, y, z, dist}` of the burning cell closest to `pos`
  (null when none) is what crews use to follow a moving front.
* **Explosions** light spilled fuel within 0.8 × radius; only incendiary blasts
  (`G.combat.explode(…, {fire: true})`, molotovs, burning wrecks) light the ground itself.
* **Consequences**: stimulus `'fire'` every 2.5 s per hearth, crime `arson` when a fire the player
  started reaches 6 cells, `G.traffic.dispatch('fire', …)` at 10 cells, `G.news.post` at 28.

Events: `fire:start {fire, pos}`, `fire:out {fire, pos}` (not for `quiet` fires).

## Destruction — `G.destruction` (order 79)

| member | |
|---|---|
| `break(target, info)` → boolean | The one way things break. Vehicles → `explode`; the entity's own `onBreak(info)` (props, structures, vegetation) or the registered config decides what happens; then debris by material, sound, `'vandalism'` stimulus, chain explosion for explosive breakables, session key, and **`prop:break {prop, kind, material, pos, info}`** with `kind = target._prop ? target.kind : material`. |
| `registerBreakable(entity, {material, hp, debris, key, explosive: {radius, damage, force, fire}, onBreak(info, entity)})` → boolean | Gives any entity `material`, `health` and a `takeDamage` (when it has none) that breaks it at 0 hp; bullets are scaled by the material (`materials[m].bulletMul`, 1 for explosives). `false` + `entity.broken = true` when `key` was broken earlier this session. Also `unregister(entity)`, `damage(entity, amount, info)`. |
| `registerGlass({pos \| x,y,z, w, h, nx, nz \| yaw, key, entity, alarm, onBreak(info, pane)})` → handle `{pane, broken, remove()}` | A pane somebody else draws: bullets (`rayGlass`, called by hitscan for every segment), blasts (1.6 × radius) and `breakGlassAt(point, radius, info)` break it with shards, sound, `'vandalism'` and — with `alarm` — a 7 s alarm loop + `'alarm'` stimuli (≤ 2 alarms). `breakGlassAt` also forwards to `G.buildings.breakGlass`. Building shop windows (broken by `buildings.js`, announced with `prop:break {prop: pane, kind: 'glass', pos}` and no `material`) get real shards, glints, a glass decal and the alarm from here. |
| `spawn(kind, pos, yaw, {key})` → structure \| null | A pre-fractured set piece (entity `type: 'prop'`, `_dst`, colliders, `takeDamage`, `ignite`): planks / panels come off one by one where it is hit as it weakens, panes shatter where they are shot (the bullet stops in the pane, the frame stands; a frame without glass is an opening), at 0 hp everything collapses. `kinds` lists them; ≤ 28 alive. |
| `spawnDebris(pos, material, count, impulse, {dir, spread, size, color, velocity, life})` → n | Pooled dynamic chunks (≤ 14 per call, nothing beyond 90 m from the player). |
| `chip(point, normal, material='concrete', scale)` | crack decal + a few chunks (≤ 6 / s): heavy rounds on concrete |
| `detachPart(vehicle, object3d, {impulse, dir, life, mass, onRemove})` → record \| null | Takes a vehicle part out of its model and lets it tumble as a body (≤ 10 at a time); also on `vehicle:detach {vehicle, part, …}`. |
| `isBroken(key)`, `markBroken(key)`, `stats()`, `clear(forget)`, `materials`, `structures` | session state (≤ 4000 keys, FIFO), counters (`G.debug.destructionStats()`) |

Materials: `wood`, `metal`, `concrete`, `glass`, `plastic`, `cardboard` — each with debris shape
and colours, density, break / impact sounds, particle preset, bullet multiplier, flammability.

Budget: every intact structure piece, flying chunk and resting bit of rubble is one instance of a
single `InstancedMesh` (640 instances, panes in a second transparent one). Its one material gets
per-instance surface detail in the shader from the piece's material kind (wood grain + board
seams, worn metal edges, concrete speckle, sign-board rims, cardboard fluting + tape, darker
face rims, per-kind roughness / metalness) — no textures, no extra draw calls. Dynamic bodies (group
`DEBRIS`: collide with the world and vehicles only) ≤ 14 / 24 / 40 / 60 by quality; a chunk that
lies still loses its body and stays as rubble (≤ 30 / 60 / 110 / 160) until it shrinks away. When
one blast frees more pieces than the budget, the biggest pieces get the bodies and the rest goes
up in dust. Rubble at rest is not just decoration: pieces are binned into 1.6 m cells and every
cell with enough of them gets one static box collider (≤ 0.42 m high — something to climb or
bump over, never a wall), ≤ 8 / 12 / 18 / 24 heaps by quality, oldest heap dropped first, removed
with its last piece (`stats().heaps`, `rubbleColliders`, `rubbleCap`). Charred pieces
(`debris.char(piece, k)`: burnt structures, burning wrecks) stay ~170 s and are readable at night:
thin ember cracks along the grain that breathe and cool over the first ~2 minutes (emissive, HDR
bloom) plus a pale ash rim and flecks (`stats().charred`).

## Combat feel (`cmb_feel.js`, cosmetic only)

* big explosions near the player: 0.45× slow motion for 0.1–0.25 s (≤ once per 3 s), haptics,
  debris clatter 0.3–0.5 s later, real chunks of the ground it hit; beyond 90 m the boom arrives
  late (distance / 343 m/s) and dull. `G.fx.explosion` keeps the flash, scorch, light and shake.
* melee that connects: shake by weight / charge, 2–5 frames of hit-stop on heavy hits and kills.
* per-weapon recoil shake for the player's shots; snipers and heavy rounds chip concrete; bullets
  shatter registered glass on their way; a shot from a weapon still hanging at rest starts from
  the shoulder line, not from the muzzle at the player's feet; level water / foam / flame jets
  come down on the ground ahead instead of ending in mid-air.

## Requests to other modules

* **npc / police**: give armed NPCs `weapon`, `skill`, `aimTarget` and call `G.weapons.use(npc)`
  at their fire rate; `G.weapons.attachTo` for the hand model; honour `stunnedUntil` (taser) and
  `_lastHit` for kill attribution; set `friendly = true` on recruited followers.
* **player / camerarig**: the sniper zoom is hard-coded to `inv.current === 'sniper'`; reading
  `G.weapons.aimFov` would let other zoomed weapons work.
* **engine (debug)**: a `G.debug.advance(s, {renderEach: true})` option would keep characters on
  their full LOD (hand IK, hand targets) during scripted screenshots instead of the per-frame loop
  test scripts need today.
* **props / buildings / landmarks**: street furniture built with `brk: 'none'` (fences, bus
  shelters, billboards, phone booths) cannot be broken from here. Either register it
  (`G.destruction.registerBreakable(entity, {material, hp, key})`, panes through
  `registerGlass({pos, w, h, nx, nz, key, alarm, onBreak})`) or place the ready-made set pieces
  (`G.destruction.spawn(kind, pos, yaw, {key})`: wood_fence, crate_stack, pallet_stack, cardboard_pile,
  glass_panel, shop_front, scaffold, shed, kiosk, billboard, sign, concrete_barrier).
* **vphys**: call `G.destruction.detachPart(vehicle, object3d, {impulse, dir})` (or emit
  `vehicle:detach {vehicle, part, impulse, dir}`) when a bumper / door / hood comes off, so the part
  becomes pooled debris instead of vanishing. `G.fx.attachFire(model.group, …)` follows
  `matrixWorld`, which is stale in frames that are not rendered (headless `debug.advance`): the
  engine fire then burns at the world origin until the next render.
* **vspecial**: helicopter water drops / fire-truck cannons driven by the player can call
  `G.fire.extinguish(pos, radius, strength)`; a `fire_truck` standing within 36 m of a fire already
  hoses it by itself.
* **traffic** (done in `trf_services.js`): `dispatch('fire', pos, {target: fireEntity})` is
  repeated every 35 s while a fire keeps ≥ 10 cells, with `pos` on the hottest cell. A crew on the
  scene looks for the burning cell nearest to its truck every 3 s (`G.fire.nearest`), aims the
  monitor / hoses there, and when the front is more than 30 m away packs up (`regroup`) and
  drives on (`enroute` again, ≤ 6 moves per job). Off the tarmac the truck stands on the road
  next to the flames (`job.stand`, ≤ 40 m from them) instead of driving into the verge.
* **npc**: `G.fire.heatAt(pos)` / `G.fire.at(pos, r)` for path costs and bystander distance.
* **sandbox**: `G.destruction.spawn`, `G.fire.spill / trail / ignite` are ready for the spawner.
* **props**: `src/world/props.js` has a duplicate `_shove` key (esbuild warning).
