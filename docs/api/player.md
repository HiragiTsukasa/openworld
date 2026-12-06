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
offset; aim shoulder adapts to the aspect. Spherecast collision, auto-align, aim assist (setting
`aimAssist`), first person hides the head bone, per-class chase rigs, water surface avoidance,
near / far per mode (far ≥ `CONFIG.CAMERA_FAR`), `G.audio.setListener`.

## Interaction (`G.interaction`)

Entity hooks: `getInteractions(player)` → `[{id, label, icon, priority, hold, enabled, range,
action}]`, `onTap(hit)` → true when consumed. Built-ins when an entity offers none:
`carryable` (≤ 40 kg 「持つ」, heavier 「押す」), `sittable` / `seats [{pos, yaw}]` /
`getSeat(player)` 「座る」, `type:'shop'` with `shop` / `poi` 「店に入る」. Pickups:
`type:'pickup'` + `collect(player)` (auto, `pickupRadius`, `autoCollect`). Markers:
`type:'marker'` + `onEnter / onExit(player)` (`triggerRadius`, also in vehicles).
Carried entities: `onCarry, onDrop, onThrow(player, vel)`; thrown ones get `thrownBy, thrownAt`.
Fields: `current, target, holdProgress (0..1), charge (0..1)`; `refresh(), trigger(), list(e),
menu(e), carry(e), drop(), throwCarried(speed), shove(e), sit(e)`. Carrying: attack held =
charge with a dotted arc preview, release = throw; interact = put down.
