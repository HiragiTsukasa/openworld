# Sandbox + gadgets — `G.sandbox`, `G.gadgets`

Creative tools (spawning, cheats, world controls, teleport, chaos effects, build mode, object
inspector) behind the 「クリエイティブ」 phone app, and the gadget belt (jetpack, grappling hook,
wingsuit, rocket boots, hoverboard, drone, scanner, megaphone, boombox, time watch, warp gates,
magnet glove, flashlight). Using any creative tool marks the save 「サンドボックス使用」; it never
blocks progress.

| file | role |
|---|---|
| `src/gameplay/sandbox.js` | system `sandbox` (order 88): spawn / caps / cheats / world / teleport / build / inspect API, save key `sandbox` |
| `src/gameplay/sbx_app.js` | the クリエイティブ phone app (8 tabs) and the spawn catalogues (`G.ui.listPanel` with 3D previews) |
| `src/gameplay/sbx_build.js` | build pieces (instanced, streamed, saved) and the placement controller (ghost, tool bar, undo) |
| `src/gameplay/sbx_pieces.js` | piece definitions + procedural geometry (ramps, loop, pipe, pads, trampoline, ball …) |
| `src/gameplay/sbx_chaos.js` | chaos effects (bounded, each with cleanup) |
| `src/gameplay/sbx_inspect.js` | object inspector panel + actions (freeze, clone, balloon, launch …) |
| `src/gameplay/sbx_fly.js` | player state `fly` (flight / noclip cheats) |
| `src/gameplay/sbx_icons.js` | extra inline SVG icons (merged into the UI icon table) |
| `src/gameplay/gadgets.js` | system `gadgets` (order 89): catalogue, ownership, equip / use, gadget button + wheel, HUD pill, save key `gadgets` |
| `src/gameplay/sbx_gd_move.js` | player states `jetpack`, `glide`, `skate`, `hoverboard`; `openParachute()` |
| `src/gameplay/sbx_gd_grapple.js` | player state `grapple` (zip / swing) + yank |
| `src/gameplay/sbx_gd_drone.js` | player state `drone` (free camera, bombs, cargo) |
| `src/gameplay/sbx_gd_tools.js` | scanner, megaphone, boombox, time watch, portals, magnet glove, flashlight |
| `src/gameplay/sbx_gd_models.js` | procedural gadget models (pooled / shared materials) |

## `G.sandbox`

```js
G.sandbox.spawn(kind, id, opts) → entity | value | null
  // kind: 'vehicle' (id = any G.vehicles.ids; boats go to the nearest water, aircraft get room)
  //       'npc' (id = preset, opts.mode 'friendly' | 'hostile' | 'follower' | 'dancer')
  //       'animal' (dog cat fox tanuki deer boar rabbit monkey cow horse sheep chicken; pigeon /
  //                 seagull → a flock; shark → spawned in nearby water)
  //       'flock' | 'prop' (any G.props kind, dynamic) | 'structure' (G.destruction kind)
  //       'piece' (build piece) | 'pickup' (weapon id or pickup kind) | 'weapon' | 'item'
  //       'money' (id = amount) → balance | 'explosion' | 'fire'
  // opts: {pos {x, y (NaN = ground), z}, yaw, distance (m in front of the player), ...passed on}
G.sandbox.caps          // {vehicle 24, npc 30, animal 12, prop 40, structure 12, pickup 24}: the oldest is recycled
G.sandbox.clear()       // despawns everything spawn() created (build pieces stay)
G.sandbox.remove(e) → bool   // anything the inspector can delete (vehicles, NPCs, animals, props, pieces, kaiju …)

G.sandbox.setCheat(name, on) → bool
G.sandbox.cheats        // {name: bool} (read by combat / inventory / police / interaction)
G.sandbox.cheatNames / cheatLabels / cheatDefs
G.sandbox.heal()        // full health + armor + stamina + oxygen, repairs the current vehicle
G.sandbox.unlockAll()   // every weapon (with ammo), gear items, every gadget

G.sandbox.world.setTime(h) / freezeTime(on) / setWeather(name) / lightning()
G.sandbox.world.setGravity('normal' | 'moon' | 'zero' | 'heavy' | number)   // physics gravity scale 1 / .17 / .03 / 2.2
G.sandbox.world.setSpeed('slow' | 'normal' | 'fast' | number)              // base time scale .35 / 1 / 2
G.sandbox.world.setTraffic(0..1) / setPedestrians(0..1) / setRiot(on)
G.sandbox.world.setWanted(0..6) / lockWanted(on) / setWaves(null | 0..1)    // waves: storm / sea state override
G.sandbox.world.state   // {frozen, gravity, speed, waves, wantedLock, riot}

G.sandbox.teleport.to(x, z, y?, yaw?) / poi(poi) / waypoint() / lastVehicle() / scenic() → bool

G.sandbox.chaos.start(id, {pos}?) → state | null      // one instance per id (restart replaces)
G.sandbox.chaos.stop(id?)  /  isActive(id)  /  active  /  ids  /  stats()

G.sandbox.build.start(kind?) / stop() / active        // interactive build mode (ghost at the cross)
G.sandbox.build.place(kind, pos, yaw, scale) → piece   // pos.y NaN = ground
G.sandbox.build.remove(piece) / undo() / clear() / list / save() → rows / load(rows)
G.sandbox.pieceIds / pieceDefs                         // see "Build pieces"

G.sandbox.inspect(entity)                              // opens the inspector panel
G.sandbox.act(action, entity) → bool                   // 'freeze' | 'unfreeze' | 'delete' | 'clone' | 'fire' | 'huge' | 'tiny' | 'balloon' | 'launch'
G.sandbox.setInspectMode(on) / inspectMode             // tap anything in the world to inspect it

G.sandbox.openApp(tab?)   // 'spawn' | 'world' | 'player' | 'gadget' | 'teleport' | 'chaos' | 'build' | 'inspect'
G.sandbox.openCatalog(kind) // 'vehicles' | 'people' | 'animals' | 'stunt' | 'props' | 'structures' | 'weapons' | 'items'
G.sandbox.used / markUsed()  // the 「サンドボックス使用」 save mark (saved, never cleared except by a new game)
G.sandbox.reset()            // cheats off, chaos stopped, spawns + pieces removed, world back to normal
G.sandbox.stats()            // {spawned, byKind, pieces {total, live}, chaos, cheats [on], used, placer, inspect}
```

### Cheats

Cheats stay on for the session (not saved) and are re-applied after respawns / scale or state
changes. Setting any cheat marks the save.

| name | effect |
|---|---|
| `invincible` | no damage (player and the vehicle being driven) |
| `infiniteAmmo` | no reloads / ammo use (inventory) |
| `infiniteStamina` / `infiniteOxygen` | player abilities; also infinite gadget fuel |
| `superJump` | jump × 2.8 velocity (≈ 8× height), no fall damage from it |
| `superSpeed` | 2.4× run speed |
| `explosivePunch` / `explosiveBullets` | melee hits / bullet impacts explode |
| `oneHitKill` | the player's damage ≥ 100000 (combat) |
| `superStrength` | carry anything, the gravity gun lifts everything |
| `noFallDamage` | |
| `noWanted` | crimes are ignored (police) |
| `invisible` | police ignore the player (`G.police.setIgnorePlayer`) |
| `flight` | player state `fly`: stick = move (camera relative), jump / crouch = up / down, sprint = fast |
| `noclip` | flight straight through everything (implies `flight`) |
| `giant` / `tiny` | `player.setScale(3)` / `(0.34)`, mutually exclusive |
| `lowGravity` | world gravity 'moon' |
| `slowMotion` | `G.time.pushScale(0.4)` |

### Chaos effects

Every effect has a fixed duration, a hard cap on what it creates, and a `stop()` that removes all
of it (vehicles, NPCs, meshes, bodies, sounds). There is no tsunami.

| id | name | bound |
|---|---|---|
| `meteor` | 隕石落下 | one meteor at the cross (or `opts.pos`) |
| `meteors` | 流星群 | 10 meteors around the target, 14 s |
| `vehicleRain` | 車の雨 | 14 vehicles fall around the player, despawned after 35 s |
| `ufo` | UFO襲来 | 3 UFOs (tractor beams, death rays), 50 s |
| `zombies` | ゾンビ発生 | ≤ 16 zombies (nearby people + fresh shamblers, bites spread), 75 s |
| `kaiju` | 巨人出現 | one 20 m giant (3000 hp, can be killed), 90 s |
| `quake` | 大地震 | camera shake, impulses, falling street furniture, 14 s |
| `chain` | 連鎖大爆発 | the nearest ≤ 18 vehicles / explosive props within 140 m explode in sequence |
| `antigrav` | 反重力バブル | 16 m bubble, ≤ 48 bodies + ≤ 12 people float, 16 s |

### Build pieces

`ramp` ジャンプ台, `ramp_big` 大ジャンプ台, `kicker`, `quarter` クォーターパイプ, `loop` ループ,
`pipe`, `wall`, `block`, `bridge` 橋げた, `pillar`, `boost_pad` (launches along its axis),
`bounce_pad`, `trampoline`, `ball` (dynamic giant ball, 260 kg). At most 160 pieces; pieces are
instanced per kind, get colliders only within ~470 m of the player and are saved with the save
(key `sandbox`, rows `[kind, x, y, z, yaw, scale]`). Build mode: the ghost sits where the cross
(upper third of the screen) meets the ground; tool bar = piece strip, 削除 / 戻す / 設置 / 完了,
side buttons 回転 / 拡大 / 縮小 / 上へ / 下へ / スナップ. Keys: Enter place, R rotate, Z undo,
Delete remove the piece under the cross, T snap, + / − scale, PageUp / PageDown height,
1–9 pick a piece, Backspace leave.

### Events

`cheat:change {name, on}`, `sandbox:used {}`, `sandbox:spawn {kind, id, entity}`,
`sandbox:piece {piece, added}`, `sandbox:chaos {id, active}`, `sandbox:build {active}`.

## `G.gadgets`

```js
G.gadgets.list                // catalogue [{id, name, icon, color, price, kind, state?, desc, hint}] (do not mutate)
G.gadgets.owned               // Set of owned ids (starter: parachute, jetpack, scanner, flashlight)
G.gadgets.current             // equipped id | null
G.gadgets.active              // the equipped gadget is running (its state, magnet on, bullet time …)
G.gadgets.fuel                // jetpack / rocket-boot fuel 0..1 (regenerates after 1 s idle)
G.gadgets.get(id) / has(id) / itemId(id) → 'gadget_<id>'
G.gadgets.shopItems()         // [{id: 'gadget_<id>', gadget, name, icon, price, desc, owned}]
G.gadgets.unlock(id, {silent}) / unlockAll() / lock(id)
G.gadgets.equip(id, {grant}) → bool   // grant = unlock first (the creative app does this)
G.gadgets.unequip() / next() / openWheel()
G.gadgets.use() → bool        // what the gadget button does on release
G.gadgets.reset()             // everything off / removed (tests, new game)
G.gadgets.stats()             // {current, active, owned, fuel, state, move, grapple, drone, tools}

// tool passthroughs (missions / tests)
G.gadgets.scan() / megaphone('follow' | 'scatter' | 'dance') / placeBoombox() / removeBoombox(rec)
G.gadgets.timeStop() / placePortal({point, normal}?) / clearPortals() / magnet() / flashlight(on?)
G.gadgets.fireGrapple() → 'attach' | 'yank' | 'miss' / grappleTo(point, normal)
```

Controls: the touch / keyboard `gadget` button (G) uses the equipped gadget on release; holding it
0.4 s on foot opens the gadget wheel; the button shows the equipped gadget's name and icon. The
wingsuit (when equipped) also deploys on a jump while airborne more than 6 m above the ground.

| id | item id | price ¥ | what it does |
|---|---|---|---|
| `jetpack` | `gadget_jetpack` | 250000 | state `jetpack`: jump = thrust, crouch = descend, sprint = boost; fuel drains, regenerates |
| `grapple` | `gadget_grapple` | 60000 | hook up to 70 m: tap = zip to the point (pops up over ledges), hold = swing; people / animals / light vehicles / props are yanked toward the player |
| `glider` | `gadget_glider` | 90000 | state `glide` (wingsuit): stick forward = dive / back = pull up (speed ↔ lift), jump = parachute; proximity scoring near terrain / buildings |
| `parachute` | `gadget_parachute` | 5000 | reusable parachute (player state `parachute`) |
| `skates` | `gadget_skates` | 45000 | state `skate` (rocket boots): momentum skating, sprint = rocket boost (fuel), jump = big jump |
| `hoverboard` | `gadget_hoverboard` | 120000 | state `hoverboard`: floats over ground and water, sprint = boost, jump = ollie |
| `drone` | `gadget_drone` | 80000 | state `drone`: own chase camera, 300 m range, attack = drop a bomb (3) / grab or drop cargo; gadget or enter/exit = back |
| `scanner` | `gadget_scanner` | 15000 | pulse (3 s cooldown): markers on threats, pickups, explosives within 90 m |
| `megaphone` | `gadget_megaphone` | 12000 | wheel: ≤ 14 people within 32 m follow (30 s) / scatter / dance (16 s) |
| `boombox` | `gadget_boombox` | 8000 | places a boombox (≤ 2): music stimulus, ≤ 10 dancers, radio plays nearby; use again to pick up |
| `timewatch` | `gadget_timewatch` | 180000 | bullet time: 6 s at 0.2× (20 s recharge) |
| `portal` | `gadget_portal` | 150000 | warp gates (ワープゲート): places A (coral) / B (cyan) alternately; the player, vehicles and NPCs pass through |
| `magnet` | `gadget_magnet` | 70000 | lifts ≤ 6 vehicles / props in front and pulls them along (12 s); use again to throw |
| `flashlight` | `gadget_flashlight` | 2000 | chest-mounted spot light |

Shops sell the `gadget_<id>` inventory items (registered with `G.inventory.registerItem`, price as
above); getting the item unlocks the gadget, using it equips it. Missions can call `unlock(id)`.
Every gadget is always available from the creative app (equip with grant).

### Events

`gadget:change {id, prev}`, `gadget:use {id, active}`, `gadget:unlock {id}`,
`gadget:state {id, active}` (jetpack / glide / skate / hoverboard / drone),
`gadget:grapple {mode: 'attach' | 'yank' | 'miss', point | entity}`,
`gadget:proximity {clearance, speed, score, combo}` (wingsuit near terrain),
`gadget:glideEnd {time, distance, score, best}`, `gadget:scan {npcs, hostiles, vehicles, pickups, explosives, animals}`,
`gadget:megaphone {mode, count}`, `gadget:boombox {boombox, placed}`, `gadget:timestop {active}`,
`gadget:portal {slot, pos}`, `gadget:warp {from, to}`, `gadget:magnet {active}`.
The boombox emits `stimulus {kind: 'music'}` every 2 s.

## Save

- `sandbox`: `{v, used, pieces: [[kind, x, y, z, yaw, scale], …]}`
- `gadgets`: `{v, owned: [ids], current}`

## Tests

`tools/smoke.d/88_sandbox.mjs`: every vehicle id / NPC preset × mode / animal / prop / structure
spawns within its cap; cheats measured (jump height, moon-gravity air time, sprint distance,
stamina, invincibility, police, size, slow motion, flight, noclip through a block); world tools;
every app tab and catalogue opens; build place → save → load round-trip, undo, inspector clone /
delete; jetpack climbs, grapple pulls to a wall, wingsuit glides 8 s, drone flies on its own
camera and returns, scanner / boombox / time watch / portals / magnet / skates / hoverboard;
every chaos effect starts, stays bounded and leaves nothing behind.
