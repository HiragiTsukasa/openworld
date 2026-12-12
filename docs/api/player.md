# Player — API notes (`G.player` 64, `G.cameraRig` 65, `G.interaction` 66)

Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/62_player.mjs`
(locomotion on a test floor in the sky, parkour, water, vehicles, flows, interaction, parachute).

| file | role |
|---|---|
| `src/entities/player.js` | system = player entity; state machine, vitals, damage, death / arrest flows, teleport, save, district banner, emotes |
| `src/entities/player_shared.js` | constants `C`, private state `S`, temps, `emitStimulus`, ground / water helpers |
| `src/entities/player_move.js` | Rapier KCC capsule (`applyShape`, `sweep`), foot / swim / climb ticks, ledges (vault ≤ 1.3 m, mantle ≤ 2.4 m), platforms, vehicle hits, people bumps, footsteps |
| `src/entities/player_vehicle.js` | enter (walk to the door, door, seat), carjack, passenger, exit / bail, driving controls per class, drive-by |
| `src/entities/player_ragdoll.js` | knock-downs: one dynamic capsule body + the character `'ragdoll'` state, get-up |
| `src/entities/player_combat.js` | aim state, lock-on, trigger protocol, recoil, `getAim` |
| `src/entities/player_parachute.js` | `'parachute'` state + procedural canopy |
| `src/render/camerarig.js` | camera modes |
| `src/entities/interaction.js` | prompts, hold ring, taps, carry / throw, sit, pickups, markers |

## State machine

`player.state`: `foot | swim | climb | vehicle | ragdoll | dead | busted | parachute | sit | cutscene`
plus registered states. `setState(name, params)` → bool (unknown names refused); emits
`player:state {state, prev}`.

```js
G.player.registerState('jetpack', {
  canInterrupt: true,              // or fn(next, reason) → bool; false blocks ragdoll / vehicle entry
  enter(params, prev, player) {}, exit(next, player) {},
  fixedUpdate(dt, player) {        // 60 Hz, before physics
    const m = player.motion;       // commanded velocity {vx, vy, vz} (shared with the built-ins)
    m.vy += 20 * dt;
    player.move(m.vx * dt, m.vy * dt, m.vz * dt, dt);   // collision-aware capsule move → grounded
  },
  update(dt, player) {},           // per frame (visuals)
});
G.player.setState('jetpack');      // … later setState('foot')
```

`player.locomotion(dt)` runs one tick of the built-in on-foot movement (for states that only add
something on top). Set the character animation yourself (`player.character.setState(...)`).

## API (besides the §14 contract)

* `teleport(x, y, z, yaw, {fade})` — y NaN → ground / swimming depth; fade → Promise.
* `enterVehicle(v, seat=0, {instant, passenger, force})` — synchronous seat; the walk-to-door
  animation is visual (`player.entering`); pedals / steering skip it. Driver in seat 0 is pulled
  out unless `passenger` → `vehicle:stolen {vehicle, from}`, `G.police.reportCrime('carjack')`,
  `theft` stimulus. Passengers (seat ≥ 1) get the `'passenger'` input context (look, drive-by, radio, exit — no pedals; keyboard bindings of the ground group).
  While `jackBlocked()` it refuses (→ false + the step's hint toast) any vehicle someone else
  drives — carjack or ride-along — unless `force` is passed.
* `nearestVehicle(maxDist = 3.2, {free})` → closest enterable vehicle by distance to its body box,
  or null. Default: a vehicle driven by someone else counts (entering it is a carjack); `free:
  true` returns only vehicles without another driver. `wouldJack(v)` → true when `v.driver` is
  someone else. `enterExitTarget(maxDist = 3.6)` → what the enterExit button (F) acts on: the
  nearest free vehicle in reach, else the nearest driven one (carjack) unless `jackBlocked()`,
  else null (swimming uses 3.2 m). `jackBlocked()` → true while the running mission step has
  `noJack` (missions.md; the s01 乗る step).
* `exitVehicle({instant, eject})` — > 7 m/s or `eject` = bail (ragdoll, damage > 9 m/s); aircraft
  higher than 4 m = free fall (parachute if carried).
* `ragdoll({impulse, duration, force})`, `takeDamage(n, info)` (armor absorbs 70 % except
  fall / drown; explosion > 14 and electric knock down; `player:hurt {amount, dir, info}` — `dir` is
  the travel direction of the blow), `kill(info)`, `respawn(pos?)`, `arrest()` (= `bust()`).
* Death: ragdoll + slow-mo + `cameraRig` cinematic `'death'` → 「ダウン」 banner → fade →
  respawn at the nearest `hospital` POI, 10 % of the cash via `G.economy.spend` (`player:died`,
  `death`, `player:respawn`). Arrest: hands up → 「逮捕」 → `police_station`, fine 8 % (min ¥500),
  weapons kept; both call `G.police.clear()`.
* `setAbility(name, on)` / `abilities`: `superJump, superSpeed, moonGravity, explosivePunch,
  noFallDamage, infiniteStamina, infiniteOxygen`. `setScale(0.25..6)` rescales capsule, steps,
  speed, jump, camera, character (`player:scale`).
* `emote(name)` → `dance` / `emote` stimulus; `emoteWheel()` (button `emote`) uses `G.ui.wheel`
  when present, else a list panel. `emotes` = the offered list.
* `sit({pos, yaw, entity, seat})`, `setLockTarget(e)`, `getAim(origin, dir)`, `nearestVehicle()`,
  `move()`, `motion`, `autoParachute`, `lastDamage {amount, dir, type, time}`.
* Events: `player:state`, `player:hurt`, `player:died`, `player:respawn`, `player:busted`,
  `player:districtEnter {district}` (+ area banner), `player:enterVehicle`, `player:exitVehicle`,
  `player:scale`. Stimuli: `bump, nudge, aim, jumpOnCar, honk, theft, dance, emote, throw`.

## Grounding, falls, swimming (player_move.js `sweep` / `land`)

* Ground = the KCC's `computedGrounded()`, plus two fallbacks for a capsule resting on a collider
  edge (kerb / sidewalk lip) that the KCC does not report: (a) a downward move that achieves
  < 15 % of the request clamps `motion.vy` to the achieved speed (gravity never piles up) and
  counts as ground after 6 ticks (`motion.downBlocked`); (b) while standing (built-in `foot` /
  `busted` only), a slim sphere cast finding a collider ≤ 0.2 m under the feet keeps the player
  grounded. Edge-grounded (`motion.edgeGround`) the sweep presses down at 1.5 m/s so the player
  steps off the lip once the support ends. The skydive / parachute check never runs while blocked.
* Landing impact = `min(-fallSpeed, sqrt(2·|g|·max(0, fallStartY − y)) + 1)` (m/s; g includes
  the gravity scale): a 0 m drop never hurts. Thresholds unchanged: > 13.5 hurts (roll ×0.45),
  > 24.5 knocks down (`(impact − 13) × 5.5`): 12 m ≈ 35 HP, 30 m ≈ 92 HP (g = 14.7).
* `'fall'` damage over deep water is capped at 15 HP when the player is at the surface or the
  `info.source` vehicle sits at water level (boat bail-outs; piers / bridge decks are no cushion). A ragdoll that
  floats hands over to `swim` at swimming depth (never on the sea bed, ≤ 3 m under the surface).
* Jump: low gravity (`moonGravity` ×0.28 or `G.physics.gravityScale` < 1) keeps the normal
  take-off speed, so the apex grows ×1/scale (max ×6; no short-press jump cut then). Measured
  apex: tap 0.57 m, hold 1.25 m, moon ability 4.6 m, sandbox moon (0.17) 7.6 m, superJump 10 m.
* Swimming keeps the capsule feet `C.SWIM_DEPTH` (1.38 m) under the surface; the character is
  lifted visually (`motion.swimLift`, damped): +1.0 m crawling (back at the surface, the
  recovering arm above it), +0.66 m treading (head and shoulders out), 0 diving.

## Combat protocol

The player owns the input side. Aim button held (touch: tap = sticky aim) → `aiming`, aim camera,
strafing, `setUpper('aim1h'|'aim2h')` + `setParams({aimPitch, aimYaw, move})`, lock-on via
`G.combat.lockOnTarget` (or a tapped target). **Trigger**: when `G.weapons.handlesInput === false`
the player reads `attack` and calls `G.weapons.use(player)` (or `G.combat.melee / fire`) and
kicks the camera; otherwise the weapons system reads the button itself. Melee turns to face a
nearby target. `weapon:fire` from the player → `character.recoil()`. Drive-by (car / bike / boat
with a gun): `attack` in a vehicle fires along the camera at the lock-on target.

## Camera rig (`G.cameraRig`)

Modes `follow | aim | first | vehicle | cinematic (sub 'title' | 'death') | free | photo`;
`setMode(mode, {blend, sub})`, `cycle()`, `snap()`, `kick(pitch)`, `shake(a, d)` (routes to
`G.fx.shake` — `consumesFxShake`), `getForward(out)`, `free {pos, yaw, pitch, roll, fov}`, `yaw`,
`pitch` (positive = down). Portrait framing: FOV 72, character in the lower third, shoulder
offset. Spherecast collision, auto-align, first person hides the head bone, per-class chase rigs,
water surface avoidance, near / far per mode (far ≥ `CONFIG.CAMERA_FAR`), `G.audio.setListener`.

- **Aim** (portrait): FOV 60, the boom length is solved from the aspect so the character spans
  ≤ 25 % of the frame width, left of the crosshair (62_player measures ~18 %); indoors 0.8 × that.
  Aim pull towards `G.player.aimTarget` reads the setting **`autoAim`** (自動照準 0..1; the old
  `aimAssist` key is not read); `aimPull` = the pull applied this frame (0 when off / off-target).
- **Scoped zoom**: while aiming a weapon with `G.weapons.aimFov > 0` (sniper 26°, any def with
  `zoomFov`) the lens moves to the eye and the FOV becomes `aimFov`; `scoped` (bool). The head is
  hidden while scoped; shake is damped to 0.4 ×.
- **Shake**: `G.fx` trauma (`consumesFxShake`) and the own `shake()` are both multiplied by the
  setting **`cameraShake`** (画面の揺れ 0..1, read every frame) → `shakeScale`; `shakeApplied` =
  the offset magnitude applied in the last frame (tests).
- **Vehicles**: `vehicle.cameraHints {dist, height, pitch, lag, fov, turret}` (vspecial: boats,
  plane, heli, tank, hover car, UFO) win over the `def.dims` defaults per class; `turret: true`
  = lag 0 + the view stays on the turret. `rig` (read only) = the last chase rig `{kind, dist,
  height, pitch, lag, fov, hinted, turret, minDist}`. The UFO auto-follows like a helicopter.
- **Indoors** (`indoors`, while `G.interiors.isIndoors` / `interior:enter`…`exit`): boom ≤ 3 m
  (2.6 crouched), lens height 1.32, FOV 78, boom radius 0.26, the lens is clamped inside the room
  rectangle (glass fronts / open doors do not let it out), a ceiling probe keeps it 0.3 m under the
  ceiling, and after 1.5 s standing still without look input whisker probes swing it toward the
  open side of the room.
- **Monorail car** (on foot inside a car: `G.transit.rail.cabinAt(player.pos)`, not in a vehicle,
  not cinematic): the same indoor ("tight room") branch — boom ≤ 3 m, the lens kept inside the
  car's interior box (no lens in the gangway / outside the walls) and under its roof (`ceilY`).
- **Close hide** (follow mode on foot, not scoped): when the boom is squeezed below 0.8 m (× player
  scale) — back to a wall, tight rooms — the player's character is hidden so the view shows the
  room, not the back of the head; it is shown again above 0.95 m or in any other mode / in a
  vehicle. The rig only undoes its own hiding (a character hidden by someone else stays hidden).
- **Title** (`setMode('cinematic', {sub:'title'})`, menus): slow dolly (±0.06 rad yaw sway, 5.6–6.3
  m boom), the player in the lower third left of centre, aimed at the best visible landmark
  (200–2600 m, LOS-checked) or the skyline, else the most open street heading; re-validated
  every 2 s (`title` = its state: `{ok, target, tx, ty, tz, …}`), never through a wall.
- **Start pose** (`startPose()` → bool, run on `title:closed {newGame}`): a new game turns the
  player toward the parked starter car (`G.traffic.starter`, 1.5–40 m away) a little off-axis
  (first of ±0.45 / ±0.75 / ±0.3 / ±1.05 rad whose camera spot has `shotClear` to the head), so
  the first frame shows the character in front of the car with nothing between them and the
  camera. No-op in a vehicle, off foot, or without a free starter car.
- `shotClear(from, to, {margin=1.5, skipEnd=2.5, excludeBody, veg=true})` → bool: the shared
  line-of-sight probe for scripted cameras (stunt cinematic, title): ground check, a 0.25 m
  spherecast (TERRAIN | STATIC | PROP), 9 rays at `margin` around the line, and the vegetation
  crowns / trunks along it (`G.vegetation.treesNear`; trees far from the player have no
  colliders). `lastBlock` = why the last probe failed (`ground | los | margin | tree | canopy |
  trunk`).

## Interaction (`G.interaction`)

Entity hooks: `getInteractions(player)` → `[{id, label, icon, priority, hold, enabled, range,
action}]`, `onTap(hit)` → true when consumed. Built-ins when an entity offers none:
`carryable` (≤ 40 kg 「持つ」, heavier 「押す」), `sittable` / `seats [{pos, yaw}]` /
`getSeat(player)` 「座る」, `type:'shop'` with `shop` / `poi` 「店に入る」. The enterExit touch
button (on foot) acts on `player.enterExitTarget()`: hidden when nothing is in reach or the pill
already offers 乗る / 奪う for it, labelled 奪う (person icon) when it would carjack — it never
reads 乗る for a carjack. While `player.jackBlocked()` the 奪う / 助手席に乗る pills are dropped and a
tap on a driven car only shows the step's hint. Pickups:
`type:'pickup'` + `collect(player)` (auto, `pickupRadius`, `autoCollect`). Markers:
`type:'marker'` + `onEnter / onExit(player)` (`triggerRadius`, also in vehicles).
Carried entities: `onCarry, onDrop, onThrow(player, vel)`; thrown ones get `thrownBy, thrownAt`.
Fields: `current, target, holdProgress (0..1), charge (0..1)`; `refresh(), trigger(), list(e),
menu(e), carry(e), drop(), throwCarried(speed), shove(e), sit(e)`. Carrying: attack held =
charge with a dotted arc preview, release = throw; interact = put down.

Pausing prompts and taps:
- `enabled` (get / set): the plain base switch. Reads `false` while any suspend token is out.
- `suspend(token = 'default')` → nesting count; `resume(token)` → `enabled`. Reentrant per token
  (every suspend needs one resume), owners with different tokens never undo each other, unknown
  tokens are ignored. `suspendedBy` → the tokens out. Prefer tokens over toggling `enabled` (a
  cutscene that saves and restores `enabled` can clobber another owner). Holds are cleared on
  `debug:resetState`.
