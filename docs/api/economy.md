# Economy module — `G.economy`, `G.shops`, `G.stats`

Files: `src/gameplay/economy.js` (order 80), `shops.js` (82), `stats.js` (83) and helpers
`eco_util.js`, `eco_buffs.js`, `eco_stocks.js`, `eco_property.js`, `eco_vehicle.js`,
`eco_catalog.js`, `eco_style.js`, `eco_games.js`, `eco_jobs.js` (ムゲン便 gig jobs),
`eco_world.js` (blips, signage, clerks, owned-vehicle behaviour). Smoke scenarios:
`tools/smoke.d/80_economy.mjs`, `81_economy2.mjs` (balance, bounds, edge cases, migration).
Tools: `tools/shot.d/eco_speedrun.mjs` (money-curve bot), `tools/shot.d/eco_view.mjs` (map /
sign / night / closed / shop / courier screenshots, `ECO_VIEW`, `ECO_OUT`).

Scale: realistic yen. Start money ¥5,000; konbini snacks ¥100–600, meals ¥700–4,800, pistols
¥10k+. Every price shown in a shop goes through `G.economy.price` (district wealth, reputation,
perks), so the table below is the base before those ×0.9–1.3 modifiers.

## Balance (stage 2)

Anchor: an honest gig job pays **¥18,000 per minute of the player's time** (`jobs.PAY_PER_MINUTE`)
at rank 1, ×(1 + risk) for riskier work, × career rank (×1 → ×1.75). Missions and activities
should price rewards with `G.economy.jobs.rewardFor(minutes, {risk})` so every source of money
sits on one curve.

| goal | price | at ~¥18–20k/min |
|---|---|---|
| bicycle / scooter | ¥7,000 / ¥49,500 | first job |
| kei car (cheapest car) | ¥370,000 | **≈ 21 min** (bot: bought at 25.5 min incl. a ¥20k reserve) |
| compact / sedan / sports / muscle | ¥413k / ¥795k / ¥1.13M / ¥1.31M | 25 min – 1.2 h |
| cheapest safehouse | ¥1,200,000 | **≈ 70 min** (bot: bought at 82 min after the car) |
| safehouse median / p75 / top | ¥3.47M / ¥9.15M / ¥30M | 3 h / 8 h / long term |
| speedboat / limo | ¥1.93M / ¥3.24M | 2–3 h |
| supercar | ¥6.11M | ≈ 6 h |
| prop plane / helicopter | ¥6.65M / ¥12.1M | 6–11 h |
| yacht / jet | ¥22.9M / ¥96.7M | 20 h / endgame |
| businesses (9) | ¥0.85M – ¥6.1M, ¥4.2k – ¥26k per game hour | payback ≈ 200–234 game hours (≈ 3.5–4 real h) |

Vehicle value curve (`eco_vehicle.js` `priceCurve`): 25 % of the def list price up to a ¥2M list
price, then `¥500k × (list / 2M)^0.85`, so expensive vehicles stay long-term goals without
becoming absurd. Safehouses form a ladder: the free home, then the others ordered by
district wealth / helipad / dock and priced `¥1.2M × 25^(f^1.6)` (f = rank 0…1, nice-rounded).

Bounded exploits:

| source | rule |
|---|---|
| hold-ups | register haul = base × (0.75 + 0.5·wealth) × (0.85–1.15) × **1 / (1 + 0.35 n)** where n = hold-ups in the last 24 game h. Bases: konbini ¥14k, gas ¥11k, bar ¥16k, gun shop ¥30k, pawn ¥26k, casino ¥120k, **bank ¥260k**. Same register: 24 h (bank 48 h); **one bank job per game day island-wide** (vault time-lock bubble + toast). |
| casino | house limit: once the player's net casino win for the game day reaches **¥3,000,000** (`CASINO_DAY_CAP`), tables / slots refuse bets until the next day (arcade exempt) |
| stocks | position cap **¥30M market value per ticker**; selling within 1 game hour of the last buy costs a 2.5 % short-term fee instead of the normal 0.5 % |
| ATM hack | ¥4k–13k, 10 min cooldown per ATM (unchanged) |
| interest | 0.2 %/day on the bank balance (≈ nothing vs. jobs) |

Penalties (`G.economy.penaltyFor(kind, level)` / `chargePenalty`): hospital 6 % of cash, min
¥1,000, max ¥120,000. Arrest (`PENALTY.arrest = {rate 0.05, min 2000, max 200000, perLevel
4000, share [.25, .25, .35, .5, .7, .85]}`): cash × rate + perLevel × level, clamped to
min / max, then capped at `share[level]` of the cash on hand (so a broke player can pay less
than the ¥2,000 floor). E.g. at ¥5,000 levels 1–5 cost ¥1,200 / 1,700 / 2,500 / 3,500 / 4,200;
at ¥1M ¥54,000 … ¥70,000. Both never take more than the cash on hand and are rounded to ¥100
(¥1,000 above ¥10k; the share cap rounds down). The respawn / busted flows in
`player.js` call `chargePenalty('hospital' | 'arrest', level)` (the fine uses the wanted level at
the moment of the arrest) and show one toast; no refund follows. A `hospital` / `fine` charge
made any other way above the fair fee is still refunded at once (`refund`, 保険適用… toast).
Ferris wheel ride (`landmark:ride {on: true}`): ¥500 (`ride`, receipt toast, `shop:purchase
{shop: 'ride'}`), free with a toast when the player cannot pay; charged once per ride. Insurance on a destroyed owned
vehicle: 8 % of its value (¥8k – ¥2.5M). Garage delivery ¥500.

Money safety: `MONEY_MAX` = ¥999,999,999,999; `add` ignores NaN / ±Infinity and clamps,
`spend(NaN | negative)` → false, bank deposits / interest respect the cap, save load clamps
money / bank, caps the ledger and ignores malformed sub-states and unknown ids.

## G.economy

| member | |
|---|---|
| `money`, `bank`, `startMoney`, `interestRate` (0.2 %/day, paid at 00:00) | state |
| `add(n, reason)` → new money | clamps at 0, emits `money:change` only when it changed |
| `spend(n, reason)` → bool | false (no event, no change) when `n > money`, `n < 0` or not finite |
| `canAfford(n)`, `check(n)` → `{ok, reason, short, text}` | `text` is a ready Japanese message |
| `pay(n, reason, {silent})` → bool | spend + error sound / toast on failure |
| `set(n, reason)` | absolute (tests, debug) |
| `netWorth()` | money + bank + stock portfolio |
| `price(base, {poi, pos, kind, noRep, noDiscount})` | district wealth ×0.9–1.3, district reputation (`G.npcs.reputation`) −12 %…+15 %, the hero-district discount (`discountAt`), skill perks for `kind` `'garage' | 'ammo' | 'aircraft'`; nice rounding. No `poi`/`pos` → only perks. |
| `discountAt(poiOrPos)` → 0..0.15 | `G.worldEvents.memory.discountAt(pos)` (a district that loves the player); shops show a 割引 N% badge |
| `sellPrice(base, {poi})` | what a shop pays |
| `deposit(n | 'all')`, `withdraw(n | 'all')` → bool | reasons `bank:*`, emit `bank:change` |
| `payInterest(days)`, `ledger(n)` → newest first `[{day, hour, delta, reason, label, money}]`, `flow()` | |
| `openAtm(ent)` | ATM panel (props.js calls it); a `hack_tool` item adds 「不正操作」 |
| `hackAtm(ent)` | 3.2 s hack (stay within 3 m): ¥4k–13k, alarm stimulus, `robbery` crime, 10 min cooldown per ATM |
| `properties`, `stocks`, `buffs` | sub-APIs below |
| `reasonLabel(reason)` | Japanese ledger label |
| `MONEY_MAX` | ¥999,999,999,999 |
| `penaltyFor('hospital' | 'arrest', wantedLevel)` → ¥, `chargePenalty(kind, level)` → ¥ charged | fair capped fees (see Balance); reasons `hospital` / `fine` |
| `receipt({shop, poi, lines: [{label, qty, price}], total, icon})` | 領収書 toast (`G.ui.notify`) + `economy:receipt {shop, poi, total, lines}`; shops, dealer, insurance call it |
| `jobs`, `world` | gig jobs and world presence (below) |

`money:change {money, delta, reason}` uses a fresh payload per emit (listeners may change money
inside it, e.g. achievement rewards). Reason prefixes used: `shop:<type>`, `casino:*`, `arcade`,
`gym`, `hotel`, `dealer:<id>`, `mod:*`, `paint:*`, `fuel`, `property:*`, `business:<key>`,
`stock:buy/sell`, `bank:*`, `robbery:shop|bank|atm|register`, `sell:<item>`, `achievement`,
`delivery`, `insurance`. Neutral (not counted as earned/spent by stats): `load new set test
debug reset bank:* stock:*`.

### properties (`G.economy.properties`)

Safehouses on every `safehouse` POI (`safe:<poiId>`): the one nearest `G.world.spawnPoint` is
the free home. Price by district wealth; garage 3–10 slots; wealthy ones get a helipad (+2 slots,
air vehicles), waterside ones a dock (boats). Businesses (`biz:<key>`) on taxi_stand / bar
(night club, earns ×1.6 at night) / farm / mod_garage / arcade / restaurant / hotel /
gas_station / marina POIs, income per game hour × notoriety (`1 − 0.08·wanted ± reputation`),
capped at 36 h of income.

| member | |
|---|---|
| `list`, `get(id)`, `forPoi(poi)`, `homeId()`, `ownedIds()`, `isOwned(id)`, `completion()` | |
| `buy(id)` → `{ok, text}` | emits `property:buy {prop}` |
| `grant(id, {source, quiet})` → `{ok, text}` | hands the deed over for free (mission rewards); money untouched; banner unless `quiet`; emits `property:buy {prop, source}` and `property:grant {prop, source}` |
| `hourly(id)`, `accrue(hours)`, `collect(id, {remote})` → ¥, `collectAll({remote})`, `incomeSummary()` → `{pending, perDay}` | remote collection (phone) costs 5 %; emits `business:collect {prop, amount}` |
| `garageList()` → records `{uid, id, color, plate, upgrades, home, state: 'stored'|'out'|'wrecked', live}` | |
| `addVehicle({id, color, plate, upgrades, home})`, `store(vehicle, propId?)`, `deliver(uid, {free, near, instant, courier})`, `insure(uid, {deliver})`, `insuranceFee(uid)`, `sellVehicle(uid)`, `recordOf(vehicle)`, `freeSlots(def?)`, `bestHome(def, pos)` | stored vehicles respawn parked at their safehouse when the player is near; `garage:store`, `garage:deliver` |
| `delivery` → `{uid, phase: 'driving'|'ready', t, vehicle, courier}` or null, `courier` (bool, default true), `completeDelivery()` | road vehicles (dealer purchases and garage deliveries) are **driven to the player by an NPC courier**: spawned on a lane 140–260 m away, `G.traffic.spawnAI(..., {mode: 'goto', keep, persistent})`, blinking route blip `eco_delivery`; if it is stuck / detouring it hops closer out of sight after 28 s; hand-over when it arrives, the player is near, or after 75 s: the courier gets out (「お待たせしました!」), walks away, the car is left unlocked. Air / water vehicles, `instant: true` or `courier = false` spawn directly. |
| `sleep(propId, hours | 'morning')` | skip time, heal, sober, `G.save.now()` (refused while wanted); a time skip accrues business income, pays interest, snaps auto weather to the schedule and steps the stock market (≤ 24 ticks) |
| `fastTravel(propId)` | also answers `fasttravel:request` for owned safehouses |
| `stashList()`, `stashPut(id, n)`, `stashTake(id, n)` | home stash |
| `interactionsFor(poi, player)` | 家に入る / 物件を見る / ガレージに入れる / 売上を回収 … |

### stocks (`G.economy.stocks`)

14 fictional tickers (ホシノ自動車 HSN … ゼファロ ZPH), one tick per 12 s, 64-point history.
`list`, `get(id)` → `{id, name, price, prev, base, vol, hist, pending, note}`, `step()`,
`shock(id, pct, why, {limitKey, limit})` (queued, applied over the next ticks; emits
`stock:move`), `change(id)`, `holding(id)`, `holdingsList()`, `portfolioValue()`, `fee(gross)`
(0.5 %, min ¥50; 2.5 % within 1 game hour of the last buy), `buy(id, n)` → `{ok, cost}` (refused
above ¥30M per ticker), `sell(id, n)` → `{ok, proceeds, profit}` (emit `stock:trade`). World reactions: destroyed / stolen vehicles hit their maker and the
insurer, explosions, gunfire (arms maker up), robberies (bank / konbini chain), wanted ≥ 4
(TV ratings), storms, achievements; other modules may emit `stock:external {id, pct, why}`.

### jobs (`G.economy.jobs`) — ムゲン便

Phone app **ムゲン便** (`jobs`): three offers near the player (refreshed every 4 game hours or
after a job), 350–1,500 m: 出前 food (restaurant / bar → home, tips), 宅配 parcel (konbini / gas /
pawn), 回送 valet (dealer / mod garage / paint shop: drive the customer's car, paid × remaining
health). Pay `(base + perM × meters) × rank`; time limit `meters / speed + 35 s`; early (≤ 60 %)
×1.15, late ×0.6, fails at 2× the limit, on death / arrest / mission start / job-car destroyed.
Refused while wanted ≥ 2 or during a mission. Ranks by jobs done: ビギナー 0 ×1, レギュラー 5 ×1.15,
ベテラン 15 ×1.3, エース 35 ×1.5, 伝説の配達人 70 ×1.75.

| member | |
|---|---|
| `KINDS`, `RANKS`, `PAY_PER_MINUTE` | tables |
| `offers({refresh})`, `accept(offer | id)` → bool, `cancel()`, `pickup()`, `dropoff()` | `pickup` / `dropoff` are what arrival detection calls (also usable by tests / bots) |
| `active`, `done`, `earned`, `rank()` → `{name, mul, level, next}`, `stats()` | |
| `quote(kind, meters)`, `rewardFor(minutes, {risk, rank})` | the shared pay scale |
| `simElapsed` | test hook: overrides the elapsed time of the next `dropoff` |

Events: `job:start {job}`, `job:pickup {job}`, `job:complete {job, pay}`, `job:fail {job, reason}`.
Stats: `jobsDone`, `jobEarnings`. Saved under `economy.jobs`.

### world presence (`G.economy.world`)

- **Map blips** (`kind: 'base'`): owned safehouses (green, `eco_prop_<id>`), owned businesses
  (yellow, blinking when ≥ 24 h of income is waiting), owned vehicles out in the world and not
  driven by the player (cyan, `eco_veh_<uid>`). Shops already have POI blips from the minimap.
- **Signage**: A-frame stand signs at the door of nearby restaurants, bars, barbers, gyms, arcades,
  pawn / gun / clothing shops, konbini, dealers, casinos, hotels, farms: 営業中 OPEN (cyan) or 準備中
  CLOSED (coral) from `G.shops.isOpen`, lit at night (2 instanced draw calls, 24 max).
- **Clerks**: entering a shop (interior or within 4.5 m of the entrance) → greeting bubble
  (いらっしゃいませ…), a first-time `G.ui.hint` per service type (`eco_svc_<type>`), sometimes a
  landmark customer walks to the counter and is served (queue); leaving → thanks when something
  was bought. A drawn gun → nervous line; gunfire → scream and cower.
- **Owned vehicles**: alarm on, auto-unlock within 4.5 m on foot, auto-lock when left > 16 m away,
  alarm toast when tampered with, returned to the garage when > 700 m away (never despawned by
  traffic near the player). `v.plate` holds the personal plate text.

`signs`, `blipIds()`, `visit` (`{poi, clerk, bought}` or null), `refresh()`, `visitShop(poi)`,
`leaveShop(poi)`, `reset()`, `hints` (all economy tutorial hints go through `ecoHint`; false
under `?test=1` so queued cards never cover other scenarios' hint checks).

Garage app (ガレージ): stored → deliver (courier) / sell; out → ロック / アンロック, 地図で見る; wrecked
→ 保険で修理して届ける or 保険で修理 (garage), receipt from ムゲン海上火災.

### buffs (`G.economy.buffs`)

`add(name, {duration, rate, amount, label, icon, silent})`, `has`, `level`, `list`, `clear`.
`regen` (heal `rate`/s), `stamina` (infinite stamina ability), `drunk` (stacking 0–1.6, decays;
camera roll / sway + blur, stumbles above 1.25), `luck`, `calm`. Emits `buff:change {name, active}`.

## G.shops

| member | |
|---|---|
| `register({type, name, icon, items | tabs | items(poi), open(poi, payload), hours, onBuy})` | |
| `get(type)`, `types`, `current`, `findItem(type, id)`, `isOpen(poiOrType)` | |
| `open(poiOrType, payload?)` → bool | POI or type string; landmark counters call `open(poi)`, service bays `open(poi, servicePayload)`; respects opening hours; a dead clerk opens the unattended (loot) screen; re-entrant calls while a panel is opening are ignored |
| `refuse(poi)` → bool | true when the clerk refuses service: wanted ≥ 1 (bubble + toast; ≥ 2 also reports `trespass`, at most every 30 s per shop) or the player is in a vehicle (except drive-in gas / dealer / hangar / helipad / marina). Exempt: police, hospital, paint / mod garage, safehouse, ATM, unattended counters. Checked by `open(poi)` without payload. |
| `buy(type, itemId, {poi, qty, price})` → bool | spends, delivers (`give: {item | weapon | ammo | health | armor, n}`, `eat`, `buff`, `drink`, `sober`, `meal`, `onBuy`), `shop:purchase {shop, item, price, poi}`; owned (`disabled`) rows are refused |
| `sell(itemId, n, {poi, unit})` → ¥ | pawn / market / konbini buy-back |
| `steal(type, itemId, poi)` → bool | shoplifting (stealth skill raises the odds when a clerk — interior clerk, greeter or any live `isClerk` NPC whose `workplace.id` is the POI — is watching; caught = `shoplifting` crime, severity 0.5). Grab-and-run from an unattended till is also `shoplifting`; armed hold-ups stay `robbery` |
| `openWardrobe({home})`, `style` (`buyOutfit(partial, {poi})`, `haircut({style, color, beard})`, `owned`, `look`) | clothing / barber / home wardrobe with 3D preview; the look persists in the player save (`player.look`) and is re-applied after load / respawn |

Gun shop: a ガジェット tab lists `G.gadgets.shopItems()` as `gadget_<id>` items (buying one gives the
inventory item, which unlocks the gadget); owned gadgets stay listed and cannot be bought again:
their sub reads 所持中・タップで装備 and the detail button 装備する equips it
(`G.gadgets.equip(gadget)`, toast, list refresh); the equipped one reads 所持中 / 装備中 (disabled).
Car dealer: short tabs (車 / 二輪 / トラック / バス, bicycles under 二輪), karts listed after
the cars; the 3D preview frames the model's bounding box.

`openDealer(poi, kind = 'road', start)` (eco_vehicle.js; `G.shops.open` of a car_dealer / hangar /
helipad / marina calls it): `start = {id}` reopens on that vehicle's class tab and detail pane
(listPanel `startTab` / `startDetail`). 購入する never spends at once: it asks with
`G.ui.confirm({title: name, text: 購入しますか? 価格 ¥X / 購入後の残高 ¥Y, ok: 購入する, cancel:
やめる})`; OK buys (`buyVehicle`), やめる reopens the dealer on the same car. A purchase that cannot
be made opens a refusal dialog instead (`G.ui.dialog` 「<name>は購入できません」 + OK, `ui_error`):
no free garage / helipad / pier slot, or お金が足りません with price, 所持金 and あと ¥N; OK reopens on
the same car. The detail pane itself shows the shortfall note and keeps price + 購入する on screen
(ui.md, List panel). Re-entrant taps while a dialog is up are ignored.
| `vehicles` — `price(id, poi)`, `buy(id, {poi, color})`, `upgrade(v, kind)`, `respray(v, paintId, {paintShop})`, `repair(v)`, `repairCost(v)` | dealer / mod garage / paint shop actions without UI |
| `games` — `slots.spin(bet, {instant, reels})`, `blackjack.deal(bet, rig?) / hit / stand / double`, `roulette.spin(bet, {type: 'num'|'red'|'black'|'odd'|'even'|'low'|'high', n}, {instant, result})`, `arcade.finish(reactionMs[], misses)`, `gym.finish(kind, good, reps)`, `stayAt(poi, 'rest'|'night'|'suite')`, `openCasino(poi, {tab})`, `house` → `{day, net, cap}` | in-game currency only; daily house limit ¥3M |
| `robbery` → `{poi, paid, total, t, bank, alarm}` or null, `startRobbery(npc, {scripted})`, `stopRobbery()` | |
| `entranceIds()`, `entranceFor(poi)`, `clerkOf(poi)`, `spawnClerks` (false under `?test=1`) | |

Shop types: convenience_store (食品 / 日用品 / 買取 / 万引き), gas_station (kiosk; with a vehicle
in the bay → fuel / nitro refill / wash / tyres), restaurant (11–23), bar (17–5, drinks → drunk),
gun_shop (10–22; tiers unlock by shooting level 3/6/9 or 3/8/15 missions; ammo for owned guns;
armour), clothing_shop, barber, car_dealer, hangar / helipad (aircraft), marina (boats + fish
market), mod_garage (repair, engine / brakes / tyres / armour / nitro, plates, paint), paint_shop
(respray → `vehicle:respray`, `shop:respray`; police lose the description), pawn_shop (buys any
sellable item), farm (`market`: fish / produce at ×1.25), bank (counter = ATM panel), atm,
hospital (treatment priced by damage), police_station (fines for wanted ≤ 2, lost & found, 自首),
hotel, gym, arcade, casino, safehouse.

Non-landmark shop POIs (restaurant, bar, barber, gym, pawn_shop, arcade, hotel, safehouse,
marina, hangar, farm, owned-business POIs) get an entrance entity of type **`marker`** (never
`shop`) streamed within 140 m (interaction prompt at the door) and a greeter clerk NPC
(`isClerk`, `workplace`) when `spawnClerks`.

**Hold-ups**: aiming a gun (`player.aiming` + `aimTarget` or camera within ~20°) at a clerk
(`npc.isClerk && npc.workplace`, including landmark interior clerks / bank tellers) within 12 m
starts a hold-up: cash every second for 8 s while you keep aiming (konbini ≈ ¥10–20k, bank
≈ ¥0.2–0.4M, both shrinking with recent hold-ups, see Balance), alarm after 2–3.5 s (stealth perk
delays it), `robbery` crimes via `G.police.reportCrime` (bank: severity 3, floor 3), one robbery
per register per game day, one bank job per game day island-wide.
Events: `shop:robbery {poi, stage: 'start'|'alarm'|'end', amount}`.

Other events: `shop:open {poi, type}`, `player:outfit {outfit, cost}`, `economy:receipt` (every
non-zero purchase).

## G.stats

| member | |
|---|---|
| `inc(key, n)`, `get(key)`, `set(key, v)`, `max(key, v)`, `all()` | |
| `unlock(id, {silent})`, `isUnlocked(id)`, `achievements`, `achievementList()`, `ACHIEVEMENTS` (55) | toast + reward; `stats:achievement {id, def}` |
| `addXp(skill, n)`, `skillLevel(skill)`, `skill(skill)` → `{level, xp, next, progress, …}`, `perk(name)` | skills driving / shooting / stamina / strength / flying / stealth (Lv 0–10); `stats:skill {skill, level, prev}` |
| `completion()` → % | achievements 35, properties 20, skills 15, missions 20, collectibles 10 |

Tracked automatically: play time, distance by mode (`distFoot`, `distDrive`, `distBike`,
`distBoat`, `distFly`, `distSwim`, `distPassenger`), money earned / spent, `maxMoney`,
`maxNetWorth`, kills, cops killed, shots fired / hit, melee hits, vehicles stolen / destroyed,
explosions, stunts, longest air time, top speed, busted, fish, collectibles, and every shop /
casino / property counter above. Perks: garage / ammo / aircraft discounts, stunt bonus, gun
tier, stamina regen, +3 max health per strength level, stealth (shoplifting, alarms).

Phone apps: 銀行 (`bank`), 株 (`stocks`), 不動産 (`realestate`, map jump + fast travel),
ガレージ (`garage`, deliver a stored vehicle near the player), ステータス (`stats`: 概要 / スキル /
記録 / 実績).

Save keys: `economy` (money, bank, ledger, properties, garage, stocks, buffs, jobs), `shops`
(owned clothes; a copy of the look, applied only when an older save has no `player.look`), `stats`. Each sub-state loads in its own try/catch; unknown property /
vehicle / ticker ids are dropped. Tests reset with `G.debug.resetState()` (money kept;
properties, stocks, buffs, robberies, jobs, casino day and stats reset).
