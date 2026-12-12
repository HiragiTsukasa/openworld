# missions — `G.missions`, `G.missions.jobs`, `G.news`, `G.activities`, `G.worldEvents`

Module `missions` (stage 1 + stage 2, see the end for activities / world events). Files: `src/gameplay/missions.js` (system, order 84),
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
| `start(id, {replay, force, teleport, checkpoint, cpSnap, carry, botChoice, vars})` → bool | refused while a mission / shift runs, for unknown ids, for unavailable story missions (unless `force` / `replay`) and for replays of missions never completed. `teleport` / `replay` move the player to the start (`def.startAt` or the giver). `carry` (`lastFail.totals`, with a checkpoint restore only) continues the run totals |
| `complete()`, `fail(reason)`, `abort()` → bool | `abort` quits quietly (no fail screen; same cleanup as the fail screen's やめる: entities, markers, objective, ambient; the mission is offered again); with a shift running it ends the shift |
| `askAbort()` → Promise\<bool\> | danger confirm (「ミッションを中断」 / 「シフトを終える」, 続ける keeps playing; the mission clock and guards wait meanwhile), then `abort()`; closes an open pause menu when confirmed. Used by the pause row and the ミッション app |
| `abortName()` | `'第2話「ストリートデビュー」'` / `'<job>(勤務中)'` / `''` |
| `retry(fromCheckpoint = true)` → bool | restarts the last failed mission (`lastFail = {id, checkpoint, cpSnap, totals: {elapsed, metrics, retries}, …}`) from its last checkpoint or from the start. A checkpoint retry restores the player and the vehicle they sat in at the checkpoint: a live mission vehicle by key, else that same vehicle (any car, e.g. the starter car) is moved back (repaired if it lost health / burns), else one of its model is spawned (`_cpveh`); first the pose is cleared within 5.5 m (driverless wrecks, leftovers and non-persistent cars removed, persistent / mission cars moved ~6.5 m aside). It also carries the run totals: `elapsed`, `metrics` and `retries` + 1 add up over checkpoint retries (the medal, best time and result card use them; the card shows 「リトライ n」 when n > 0); 最初からやり直す starts fresh |
| `offer(id)` → Promise\<bool\> | giver dialog (intro + 引き受ける / あとで) → start |
| `active` (def \| null), `run` (Run \| null), `work` (shift \| null) | running mission / job |
| `best(id)` → `{medal 1..3, time}` \| null, `medalName(m)` | ブロンズ / シルバー / ゴールド |
| `flags` | story variables (saved), e.g. `flags.ending` = `'A'` / `'B'` after the finale |
| `results` (bool, default true) | results / fail screens (`G.ui.result`); tests may switch them off |
| `objectives` | the objective type table (below); content may add types |
| `jobs` | `G.missions.jobs` (below); `startJob(id, opts)`, `endJob(reason)` are shortcuts |
| `setObjective(text)` | objective line of the running mission |
| `bot()` | debug: performs the current step with debug helpers (teleport, instant entry, damage) — mission bots and smoke tests use it to exercise the real completion logic; with no run it answers the open dialog |
| `state()` | `{active, work, step, stepType, stepId, waiting, checkpoint, entities, elapsed (run total), retries, completed, objective, sub, job: {id, tasks, streak, level, earned, fails, gap} \| null, givers: {role: {mission, spawned}}}` |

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
`when(run)` (skip when false), `guards`, `stealth`, `bonus` (¥ added to the reward), `onDone(run)`,
`noJack` (true or a hint string: while the step runs the player cannot get into a vehicle someone
else drives — no carjack / ride-along via button, pill or tap; `G.player.jackBlocked()`; s01's
乗る step).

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
| `enter` / `steal` | `vehicle (key), any (list of def ids), passenger, steal` | player seated in it (default text `<label>に乗ろう`, steal `盗め: <label>`) |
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
| `phone`, `map`, `look`, `shop`, `save` | tutorial steps; `map`: `target` (a run position with a `poi`), `radius`; `shop`: `target, shop (type, default any), where, pocketMoney` | phone opened, map: a pin on the target (see below), camera turned, bought, saved |
| `extinguish` | `fire, radius` | fire out |
| `tow` | `car, dest, radius` | car towed to dest |
| `lift` | `cargo, dest, radius` | cargo carried under a helicopter (magnet) and set down |
| `suspect` | — | police vigilante target taken down |
| `custom` | `onStart, update, onEnd, progress, bot` | `update` returns true |

`map` with a `target` (s01: the konbini's run position, whose `poi` names the store): the step
text names the store; the target gets a big blinking cart blip (`mis_mapgoal`, radar + map,
removed at step end); while the step runs a no-argument `G.minimap.open()` (radar tap, phone
マップ) opens framed on the player → target midpoint with the store's card selected (`select:
poi.id`, zoom in px/m clamped 0.05–1.2; the original `open` is restored at step end). Only a
waypoint within max(60 m, `step.radius`) of the target — a pin on it or the card's ここへ向かう —
completes the step (then: close the map); a pin elsewhere does not count and, once the map is
closed, notifies 「そこじゃない! 光っている<店名>にピンを立てよう」. Without a target any pin counts.

`shop.pocketMoney` (`true` | `{who, text, reason}`, default off): when the player cannot afford the
cheapest item of the target shop (`step.shop` or `convenience_store`, priced with
`G.economy.price` at the target POI, ×1.5 without one), the giver grants the difference + ¥100,
at least ¥500 (`G.economy.add(n, reason)`, default reason `gift`), with a subtitle line from
`who` (default the mission's `who`) and a toast — at step start or later in the step when money
drops, at most once per step, never when an item is affordable. s01 uses it (ケンのおごり).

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
(`flags.ending`). Rewards unlock vehicles, gadgets, weapons and properties. s01 runs with
`ambient.ignorePolice` (no wanted level / arrest in the tutorial), `noJack` on its 乗る step,
`pocketMoney` on its shop step, and places Ken in the camera's view when the giver's door spot
would sit between the camera and the player (restart / re-accept).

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
depot marker (job POIs) or from the phone (仕事 tab). On touch the chip shows no key badge and
takes the lowest free slot (centre, left or right) clear of the touch controls and the HUD's
bottom stack (prompt, subtitle, radio popup), re-checked every 0.5 s; on desktop it sits on top of
the bottom stack with a `J` badge. Hospital / police-station depots are offset 6 m sideways so the
depot marker never sits on the respawn point. Tasks scale with the shift (level 1..5) and
the career rank; pay = `rewardFor(minutes, {risk, rank})` × speed bonus × combo (×1.1 per task in
a row, ≤ ×2) + tip. A failed task resets the combo; three fails, leaving the vehicle for 25 s or a
wreck end the shift, followed by a results screen.

## Phone

App ミッション (order 15): tabs ストーリー (chapters, medals, route to giver, replay), 仕事 (career
stats, call the vehicle, route to depot, end shift), 記録 (totals). The news reader is the ui's
ニュース app (`G.news.feed`). While a mission / shift runs, the header card 「進行中: …」 has a
中断 (シフトを終える) button (`data-act="mission_abort"`), the running chapter's row / detail show
進行中 and the detail a 「ミッションを中断」 action; all go through `askAbort()` (続ける reopens the app).

Pause menu: row `mission_abort` (`G.menus.addPauseRow`, order 12 = right after 再開, only while a
mission / shift runs): 「ミッションを中断」 (or 「シフトを終える」) with `abortName()` as sub text, drawn in the coral destructive style (`cls: 'danger'`);
the pause menu stays under the confirm and closes once the abort is confirmed.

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


---

# Stage 2 — `G.activities` (order 86) and `G.worldEvents` (order 87)

Files: `src/gameplay/activities.js` (registry, records, start points, app), `act_util.js`
(`Session`, helpers), `act_hud.js` (race / stunt / activity HUD, splash), `act_mg.js` (minigame
controls), `act_race.js`, `act_stunt.js`, `act_collect.js`, `act_fish.js`, `act_minis.js`,
`act_club.js`; `src/gameplay/worldevents.js` (director), `we_street.js`, `we_sky.js`,
`we_memory.js` (district memory). Places come from POIs / landmarks / roads / water queries.

## G.activities

| member | |
|---|---|
| `register(def)`, `get(id)`, `list`, `active` (def \| null), `session`, `elapsed` | registry; one activity at a time |
| `start(id, opts)` → bool | refused while a mission / another activity runs or `def.canStart(opts)` returns a reason (`opts.force` skips it) |
| `stop(result?)` → bool, `finish(result)` | `result` `{failed, reason, quiet, …}`; the `Session` cleans up everything it spawned |
| `record(id)` → `{best, medal, count, wins}`, `setRecord(id, value, medal, {lower, win})` → `{improved, medal}`, `medalCount()` | records / medals (0 none, 1 bronze, 2 silver, 3 gold) |
| `offer(id)`, `travelTo(def)` | start card / route to the start point |
| `appItems(tab)`, `recordItems()` | phone app rows (tabs `race stunt collect mini`) |
| `bot()` | debug: performs the current activity's next step (races drive the checkpoints, fishing casts / hooks / reels, …) |
| `state()` | `{active, t, data, shown, defs, medals, stunts, collect: {found, total}}` |
| `results` | result screens on / off (tests switch them off) |
| `spots` | world start points (glowing markers + interaction near each start); **off in test mode** until a test sets it |
| `parts` | `{race, stunts, collect, minis, fish, club}` (below) |
| `widgets` | the shared activity HUD widgets (act_hud.js): `{race, combo, panel, countdown, splash, card}` |

Definition: `{id, name, cat, type, icon, color, desc, area, spot: {x, y, z, yaw, radius, label,
show, vehicleOk}, canStart(opts) → reason | null, start(session, opts) → false aborts,
update(session, dt) → result, end(session, result), bot(session), appHidden}`.

**Session** (act_util.js) tracks vehicles / NPCs / objects / entities / markers / blips / FX /
listeners / disposers and the camera (`s.cam(blend)` → `{look(px,py,pz, tx,ty,tz, k, fov),
release()}`) and removes all of it in `cleanup()`. `act_mg.js` `mgControls({primary, secondary,
quit, stick})` relabels the on-screen attack / jump / enter buttons and hides the rest while a minigame
runs (player control off); `stick: false` also hides the movement stick through
`G.touch.noStick('minigame')` for button-only games (fishing, dance / arm battles), released by
`release()`; `mgPressed('a'|'b'|'q')`.

**Activity HUD and banners.** Intro / completion banners use `G.ui.banner(title, sub, {style:
'activity', kicker})` (cyan kicker, default アクティビティ; races pass `レース ・ <tier>` or
`タイムアタック`, generic starts pass the type label) and `style: 'pass'` with a kicker for
completions (フォトサファリ …). Widgets dock into the HUD layout model (`G.hud.dock`): the race
panel and the score panel stack under the money / wanted stars ('right', after the taxi meter), the
combo meter and the result card take the top of the centre stage, the countdown and the splash are
'mid' docks under the banner (the objective / right panels yield while they cannot fit). A
countdown holds district banners (`G.ui.holdAreaBanners('act-countdown')`) until shortly after GO.
Tutorial hints pass `{context: 'act_<id>', while: () => session alive}` (fishing:
`place: 'top'`, so the card never covers its bottom panel) and `G.ui.clearHints('act_<id>')` runs
on stop. Race standings are an array of lines (`'1. 名前 1:23.45'`, unfinished racers `走行中`)
that the result screen shows as unbreakable segments (`sub` may be an array), so a line never
wraps into a lone ー; hint text breaks at phrase boundaries.

Content (ids derive from POIs):

* `race_*` circuit / sprint / off-road / expressway / touge with 3 AI racers (tiers ルーキー / プロ
  / エース, no rubber band, bet × odds, place prizes priced with `G.economy.jobs.rewardFor`) or
  タイムアタック (medal times, ghost of the best run); `boat_*`, `air_city` (rings), flight school
  `school_*`. Countdown, live place, laps, splits. Event `activity:race {id, place, time, mode,
  tier}`. `parts.race.followRoad(x, z, yaw, len, spacing, pref, keepName)` → `{pts, length}`.
* Stunt jumps at `stunt_jump` POIs (`parts.stunts.jumps`, slow-mo + cinematic camera, distance /
  height / rotation / landing quality → score, medals) and free-form combos anywhere
  (`parts.stunts.trick(label, value, pts)`; air, flips, spins, near misses, drifts, wheelies).
  Events `activity:jump {id, phase: launch|land|fail, dist, height, rot, landing, medal, score,
  money}`, `activity:combo {points, mult, money, failed}`. Debug `botJump(index, speed)`.
* 100 招き猫 (`parts.collect`: `cats`, `found` Set, `total()`, `botNext()`) — glow + chime,
  rewards every 10, purchasable map hints. Event `activity:collect {index, count, total}`.
* `rmp_*` rampages (timed chaos with a loaned weapon), `bj_*` base jumps (bullseye landing
  targets), `dive_*` treasure diving (3 chests, `old_coin` sells at the pawn shop), `bounty`
  (capture the outlaw alive), hitchhikers (ambient on rural roads, some tell rumours), photo
  safari (12 animal kinds via `photo:shot`). Events `activity:rampage {district, pos, kills, ok}`,
  `activity:safari {count, total}`.
* `fish_*` fishing (cast power, bite timing, reel tension; species by region / hour / weather;
  records; fish sell at the pawn shop). Event `activity:fish {species, name, weight, value,
  first, record}`. Its panel is compact and sits at the very bottom between the thumbs (touch:
  fitted into the widest gap between the joystick and the buttons), the bite `!` floats above the
  bobber, clamped above the panel, so the character's upper body stays visible.
* `dance_*` dance battles (rhythm lanes, PERFECT / GOOD timing vs a rival) and `arm_*` arm
  wrestling in bars at night.

Phone app アクティビティ (tabs レース / スタント / 収集 / ミニゲーム / 記録), medal pins on the
full map. Save key `activities` `{v: 1, rec, parts}`.

## G.worldEvents

| member | |
|---|---|
| `register(def)`, `get(id)`, `list`, `active`, `isActive(id)` | registry / running events |
| `trigger(id, opts)` → ev \| null | `opts.force` ignores `when` / `canStart` / cooldowns and replaces a running instance |
| `stop(idOrEvent?, reason)` → n, `stopAll()` | always despawns everything the event spawned |
| `rumour(id, delay)` | queue a follow-up (hitchhiker / meteor shower → strike, UFO …) |
| `candidates(ctx?)`, `look()` → started id \| null | the director's choice now |
| `director` | `{enabled, every 12 s, gap 75 s, perTen 5, maxActive 2, chance 0.55, starts, history}`; off in test mode |
| `memory` | district memory (below) |
| `stats()`, `clock`, `resetAll()` | |

Definition: `{id, name, cat, weight, cooldown, life, radius, calm, when(ctx), canStart(ctx),
start(ev, opts) → false aborts, update(ev, dt) → truthy ends, stop(ev), bot(ev)}`; `ctx` =
`{pos, district, type, hour, night, evening, weather, rain, onFoot, vehicle, speed, wanted,
mission, activity, urban}`. Missions stop every non-`calm` event.

Events: purse_snatch, police_chase, gang_shootout, street_race (join it), cash_van (rob it),
accident (+ ambulance, first aid), building_fire / forest_fire (+ fire brigade, rescue),
runaway_bus, celebrity, performer, lost_dog, drunk_driver, prison_break, ufo_sighting (desert /
farm nights), meteor_shower, meteor_strike (meteorite pickup), festival (old town nights:
lanterns, stalls, crowd, fireworks), beach_fireworks, power_cut, earthquake (no tsunami), whale,
treasure_rumour. Each posts a news headline (`G.news.addKind`) and pays heroics with
`G.economy.jobs.rewardFor`.

**memory** (`we_memory.js`): `heat(pos)`, `hero(pos)`, `addHeat(pos, v, reason)`, `addHero(pos,
v, reason)`, `discountAt(pos)` → 0..0.15, `addWreck(pos)`, `stats()`. Rampages / player crimes
raise heat (boarded shop windows at ≥ 0.35, a parked police post at ≥ 0.5, wary pedestrians via
`G.npcs.reputationAdd`, news); heroics raise hero (cheers, discount); burnt-out wrecks and scorch
marks linger at remembered wreck sites. Decays over time. Event `district:memory`.
`memory.enabled` is **off in test mode** (other modules' scripted crimes / wrecks must not spawn
posts or props into their scene counts); streamed props live under one `activities` group in the scene.

Save key `worldEvents` `{v: 1, mem}`. Events: `worldevent:start {event}`, `worldevent:stop
{event, reason}`.

## Stage 2 debug + tools

`G.debug.actStart(id, opts)` (forced), `actStop(result)`, `actBot()`, `actState()`,
`actList(cat?)`; `G.debug.weTrigger(id, opts)` (forced), `weStop(id?)`, `weBot(id)`,
`weList()`, `weState()`. Smoke: `tools/smoke.d/85_activities.mjs`.

## Stage 2 notes for other modules

* `G.economy` may read `G.worldEvents.memory.discountAt(pos)` for hero-district discounts.
* Hitchhikers / meteor rumours call `G.worldEvents.rumour(id)` (queued rumours wait while a mission runs).
* The UFO sighting flies to the farm whose field holds vspecial's secret UFO (first farm by id, the
  same rule as `secretSite()`), else to the nearest farm. Tests forcing night events near farms set
  `G.debug.noSecrets = true`.
* Stunt-jump slow motion / cinematic camera are skipped in test mode except for `botJump()` runs,
  so other modules' scripted ramp drives keep real time.
* `G.news.addKind(kind, category, texts)` / `hasKind(kind)` register extra headline kinds.
