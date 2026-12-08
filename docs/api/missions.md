# missions — `G.missions`, `G.missions.jobs`, `G.news`

Module `missions` (stage 1). Files: `src/gameplay/missions.js` (system, order 84),
`mis_core.js` (`Run`: one running mission / shift), `mis_obj.js` (objective types),
`mis_util.js` (place helpers), `mis_props.js` (cargo items, flight rings), `mis_world.js`
(givers, blips, phone app, contacts), `mis_jobs.js` (13 repeatable jobs), `content/story.js`
(14-mission story), `content/mis_chars.js` (characters), `news.js` (`G.news`, order 87.5).

Every place comes from POIs / world sites / road queries at run time (`poiNear`, `G.world.site`,
`G.roads.nearest`, `G.debug.findOpenGround`, `findShore`); nothing is hard-coded.

## G.missions

| member | |
|---|---|
| `register(def)` | adds a mission definition (story defs are registered at init) |
| `get(id)`, `list`, `story` | definition by id, every def, the 14 story defs in chapter order |
| `completed` (Set), `isCompleted(id)`, `isAvailable(id)`, `available()` | story progress; a story mission is available when its `requires` are done and it is not done |
| `start(id, {replay, force, teleport, checkpoint, cpSnap, botChoice, vars})` → bool | refused while a mission / shift runs, for unknown ids, for unavailable story missions (unless `force` / `replay`) and for replays of missions never completed. `teleport` / `replay` move the player to the start (`def.startAt` or the giver). |
| `complete()`, `fail(reason)`, `abort()` → bool | `abort` quits quietly (no fail screen); with a shift running it ends the shift |
| `retry(fromCheckpoint = true)` → bool | restarts the last failed mission (`lastFail = {id, checkpoint, …}`) from its last checkpoint (player + checkpoint vehicle are restored) or from the start |
| `offer(id)` → Promise\<bool\> | giver dialog (intro + 引き受ける / あとで) → start |
| `active` (def \| null), `run` (Run \| null), `work` (shift \| null) | running mission / job |
| `best(id)` → `{medal 1..3, time}` \| null, `medalName(m)` | ブロンズ / シルバー / ゴールド |
| `flags` | story variables (saved), e.g. `flags.ending` = `'A'` / `'B'` after the finale |
| `results` (bool, default true) | results / fail screens (`G.ui.result`); tests may switch them off |
| `objectives` | the objective type table (below); content may add types |
| `jobs` | `G.missions.jobs` (below); `startJob(id, opts)`, `endJob(reason)` are shortcuts |
| `setObjective(text)` | objective line of the running mission |
| `bot()` | debug: performs the current step with debug helpers (teleport, instant entry, damage) — mission bots and smoke tests use it to exercise the real completion logic; with no run it answers the open dialog |
| `state()` | `{active, work, step, stepType, stepId, waiting, checkpoint, entities, elapsed, completed, objective, sub, job: {id, tasks, streak, level, earned, fails, gap} \| null, givers: {role: {mission, spawned}}}` |

Events: `mission:start {mission, replay}`, `mission:step {mission, index, step}`,
`mission:complete {mission, medal, time, replay, money}`, `mission:fail {mission, reason}`,
`mission:available {mission}`; jobs: `work:start {job}`, `work:task {job, pay, tip, streak, level,
failed, reason}`, `work:end {job, tasks, earned, best, reason}` (the economy's gigs keep `job:*`).

Save key `missions`: `{v: 2, completed, best, flags, jobs: {stats}}` (copies; `load` replaces the
state). `game:new` / `debug:resetState` reset everything (a running mission is aborted).

Legacy definitions without `steps` (`{id, name, description, reward (¥), objective, timeLimit,
onStart, onUpdate, onComplete, onFail}`) still work.

### Mission definition

```js
{
  id: 's05', chapter: 5, name: 'コンテナ大作戦', subtitle, intro (giver dialog), giver: 'smuggler'
  (mission_giver POI role), who: 'jin' (character), requires: ['s04'], hour: 23 (time jumps there
  when far off), weather, ambient: {traffic, npcs (densities), ignorePolice, keepWanted},
  startAt(run) → spot, setup(run) (named places in run.pos), guards: [...], timeLimit,
  par (s) | medals: {time: [gold, silver], damage: [gold, silver], accuracy: [gold, silver]},
  reward: {money | minutes + risk (G.economy.jobs.rewardFor), unlock: {gadgets: [id], vehicles:
  [{id, color, name}], weapons: [[id, ammo, label]], items: [[id, n, label]], property: {kind,
  best}, text: [rows]}}, bonus: [{text, money, check(run)}], passText, endingText(run),
  afterResult(run), onStart / onComplete / onFail,
  steps: [ step, … ]
}
```

Replays pay 30 % and grant no unlocks; the best medal / time is kept per mission. The medal is
the worst grade of time / damage taken / accuracy (≥ 5 shots).

### Step fields (all types)

`type` (default `talk`), `id`, `label` (string or `fn(run)`), `text(run)`, `talk: [[who, text,
{choices}], …]` (modal dialog before the step; who = character key, `'you'` or a name), `after`
(dialog after it), `say: [who, text]`, `chatter: [[t, who, text], …]` (subtitles during the step),
`time` (s or `fn(run)`) + `timeFail`, `optional` (skipped on time out), `checkpoint: true`,
`respawn(run)` → spot (retry placement), `setup(run)` / `persist` (re-run on checkpoint restore),
`when(run)` (skip when false), `guards`, `stealth`, `bonus` (¥ added to the reward), `onDone(run)`.

Guards (`def.guards` / `step.guards`): `fn(run)` → reason, or `{alive: key}` (entity must survive),
`{near: key, dist = 150, time = 8, warn}`, `{wanted: level}`, `{inVehicle: key, time = 25, warn}`,
each with optional `reason` and `when(run)`.

Stealth: `{group, view = 17, cone = 0.85, fill = 1.4, reason, onSpotted(run)}` — guards of the
group see the player within `view` m and the cone (line of sight; crouching halves the distance);
the meter (警戒 %) fills, then the mission fails or `onSpotted` turns the step loud.

Targets (`target`, `dest`, …): `fn(run)` → `{x, y?, z}` | entity, a tracked entity key, a key of
`run.pos`, or a plain `{x, z}`.

### Objective types (`G.missions.objectives`)

| type | step parameters | done when |
|---|---|---|
| `talk` / `wait` | `talk` / `duration` | dialog closed / time passed |
| `goto` | `target, radius, in ('foot' \| 'vehicle' \| key \| {class, id}), stop, hold, air, marker, icon, color` | player there (in the required way) |
| `enter` / `steal` | `vehicle (key), any (list of def ids), passenger, steal` | player seated in it |
| `deliver` | `vehicle \| npc \| what, target, radius, stop, minHealth, dropOff` | thing brought there (vehicle intact) |
| `board` | `npc, seat, greet, radius` | NPC rides in the player's vehicle |
| `pickup` | `items: [keys], count, radius` | count items collected |
| `follow` (tail) | `target, dest, min, max, loseTime, spotTime, duration` | target arrived without losing / alerting it |
| `chase` | `target, health, takedown, escape, escapeTime, dest` | target stopped / destroyed |
| `kill` / `destroy` | `targets (key \| group \| list), count` | targets down |
| `survive` / defend | `waves: [{n, …}], gap, duration, defend (key), at` | waves cleared (defended NPC alive) |
| `escort` | `target, dest, dist, time` | escorted entity reached dest |
| `losecops` / `wanted` | `level` | wanted 0 / wanted ≥ level |
| `photo` | `target, range, dead` | player taps the marked target within `range` (camera shutter) |
| `race` / `rings` | `checkpoints, rivals, grid, place, rings, ringRadius, in` | all checkpoints (place ≤ place) / rings flown through |
| `hold` | `target, radius, duration, stop, reset` | stayed in the zone |
| `choice` | `prompt, who, choices, key` | picked (`run.vars[key]`) |
| `phone`, `map`, `look`, `shop`, `save` | tutorial steps | phone / map opened, camera turned, bought, saved |
| `extinguish` | `fire, radius` | fire out |
| `tow` | `car, dest, radius` | car towed to dest |
| `lift` | `cargo, dest, radius` | cargo carried under a helicopter (magnet) and set down |
| `suspect` | — | police vigilante target taken down |
| `custom` | `onStart, update, onEnd, progress, bot` | `update` returns true |

`update` may return a string = fail reason. A type is `{text, start, update, end, progress, bot}`.

### Run (content API — the `run` passed to definitions)

`run.def, vars, pos, elapsed, stepTime, replay, level, metrics {damage, vdamage, shots, hits,
kills, crashes}`; `get(key)`, `group(key)`, `has(key)`, `remove(key)`; spawners that track their entity
for cleanup: `vehicle(key, defId, spot, {color, locked, engineOn})`, `ai(key, defId, spot, aiOpts)`
(`G.traffic.spawnAI`), `npc(key, npcOpts + char)`, `enemies(key, n, center, {radius, preset,
weapon, attack, health, faction})`, `item(key, kind, spot, {radius, label})`, `struct(key, kind,
spot)` (`G.destruction.spawn`), `fire(key, pos, {size, duration})`, `track(key, entity, kind)`;
`say(who, text, dur)`, `talk(lines)` → Promise; `mark / unmark / blip / unblip / dest(pos)`;
`setObjective(text, sub)`. `cleanup()` removes every tracked entity, marker, blip, subtitle and
the objective; the vehicle the player sits in is handed back to the normal vehicle lifecycle.

## Story (content/story.js)

14 chapters, givers ケン (contact), ミサキ (racer), サエキ (detective), ジン (smuggler),
リュウ (boss), ハルばあ (elder): s01 guided opening (look, walk, first car, map, shop, phone,
home, save) → street race → hot pizza delivery → tailing + photo → container heist (stealth) →
neon brawl (waves + boss) → mountain downhill chase → night smuggling by boat → helicopter
magnet rescue → airport infiltration + ring flight + parachute → island base assault in a tank →
bank job (choice of getaway) → festival defence + chase → finale with two endings
(`flags.ending`). Rewards unlock vehicles, gadgets, weapons and properties.

Givers stand at their `mission_giver` POI while they have an available mission (minimap blip,
3D marker with beam, speech bubble, interaction 「話を聞く」); phone contacts `mis_<char>` route
to them. A new game (not in test mode) starts s01 after the title closes.

## Jobs — `G.missions.jobs`

`list` (defs `{id, name, icon, color, vehicles, depot, risk, desc, task(run, w)}`), `get(id)`,
`forVehicle(defId)` → job id | null, `start(sys, id, {vehicle, spawn})`, `end(sys, reason)`,
`active`, `stats(id)` → `{tasks, shifts, best, earned, rank}`, `depotOf(id)`, `callVehicle(id)`.

Jobs: taxi (tips, VIP fares), delivery (kei truck), pizza (scooter, hot timer), ambulance,
fire (fire truck), vigilante (police), garbage, bus route, trucking, tow, courier flights,
fishing boat, farm tractor. Start by entering a job vehicle (chip 「仕事を始める」, key J), at a
depot marker (job POIs) or from the phone (仕事 tab). Tasks scale with the shift (level 1..5) and
the career rank; pay = `rewardFor(minutes, {risk, rank})` × speed bonus × combo (×1.1 per task in
a row, ≤ ×2) + tip. A failed task resets the combo; three fails, leaving the vehicle for 25 s or a
wreck end the shift, followed by a results screen.

## Phone

App ミッション (order 15): tabs ストーリー (chapters, medals, route to giver, replay), 仕事 (career
stats, call the vehicle, route to depot, end shift), 記録 (totals). The news reader is the ui's
ニュース app (`G.news.feed`).

## G.news

| member | |
|---|---|
| `post(text, category = 'general')` → entry `{text, category, day, hour, auto}` | always stored (newest first, max 40), emits `news` |
| `feed`, `unread`, `categories`, `clear()` | general crime traffic weather economy sports entertainment gossip |
| `headline(kind, data)` → text \| null | generate without posting |
| `trigger(kind, data)` → entry \| null | generate + post, bypassing the rate limit |
| `auto(kind, data, force)` → entry \| null | rate limited: 22 s global gap, per-category cooldowns, recent texts deduped |
| `radio(text)` | subtitle bulletin 「ムゲンFM ニュース」 (automatic ones only while driving, ≥ 80 s apart) |
| `state()` | `{gap, cool, radio, count}` |

Reacts to: explosions (batched over 4 s), wanted level ≥ 3 / escapes, vehicle wrecks, stunts,
fires, shop robberies, suspects down, weather changes, big stock moves, story completions (one
headline per chapter, two for the finale), long job shifts, the morning, plus ambient sports /
local stories every few minutes.

## Tools

* `node tools/shot.d/mis_bot.mjs [all | s01,s02…] [alljobs | taxi,…] [--shots]` — bots play
  every story mission and every job (3 tasks) end to end with `G.missions.bot()`.
* `node tools/shot.d/mis_shots.mjs [scene…]` — portrait screenshots (giver, offer, race, stealth,
  rings, lift, brawl, job, result, fail, app, appjobs, news) → `shots/misv_*.png`.
* Smoke: `tools/smoke.d/84_missions.mjs`.

## Notes for other modules

* Properties have no grant API: a property reward credits its price and buys it at once.
* Banners / subtitles advance with game time, so they stay up in paused test screenshots.
* A story start shows the chapter title card (`G.ui.banner`, style `mission`); the HUD objective
  is held back ~3.3 s so the two never overlap (`run.objText` / `state().objective` are set at once).
* Giver pins (`misg3d_<role>`) hide while the player is within 9 m (speech bubble + chip instead).
