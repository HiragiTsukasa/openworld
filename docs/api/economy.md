# Economy module — `G.economy`, `G.shops`, `G.stats`

Files: `src/gameplay/economy.js` (order 80), `shops.js` (82), `stats.js` (83) and helpers
`eco_util.js`, `eco_buffs.js`, `eco_stocks.js`, `eco_property.js`, `eco_vehicle.js`,
`eco_catalog.js`, `eco_style.js`, `eco_games.js`. Smoke scenario: `tools/smoke.d/80_economy.mjs`.

Scale: realistic yen. Start money ¥5,000; konbini snacks ¥100–600, meals ¥700–4,800, pistols
¥10k+, safehouses ¥0.3M–13M, businesses ¥0.9M–6M (≈ 8 game days payback), dealer vehicles at
25 % of the vehicle def list price. Every price shown in a shop goes through `G.economy.price`.

## G.economy

| member | |
|---|---|
| `money`, `bank`, `startMoney`, `interestRate` (0.2 %/day, paid at 00:00) | state |
| `add(n, reason)` → new money | clamps at 0, emits `money:change` only when it changed |
| `spend(n, reason)` → bool | false (no event, no change) when `n > money` |
| `canAfford(n)`, `check(n)` → `{ok, reason, short, text}` | `text` is a ready Japanese message |
| `pay(n, reason, {silent})` → bool | spend + error sound / toast on failure |
| `set(n, reason)` | absolute (tests, debug) |
| `netWorth()` | money + bank + stock portfolio |
| `price(base, {poi, pos, kind, noRep})` | district wealth ×0.9–1.3, district reputation (`G.npcs.reputation`) −12 %…+15 %, skill perks for `kind` `'garage' | 'ammo' | 'aircraft'`; nice rounding. No `poi`/`pos` → only perks. |
| `sellPrice(base, {poi})` | what a shop pays |
| `deposit(n | 'all')`, `withdraw(n | 'all')` → bool | reasons `bank:*`, emit `bank:change` |
| `payInterest(days)`, `ledger(n)` → newest first `[{day, hour, delta, reason, label, money}]`, `flow()` | |
| `openAtm(ent)` | ATM panel (props.js calls it); a `hack_tool` item adds 「不正操作」 |
| `hackAtm(ent)` | 3.2 s hack (stay within 3 m): ¥4k–13k, alarm stimulus, `robbery` crime, 10 min cooldown per ATM |
| `properties`, `stocks`, `buffs` | sub-APIs below |
| `reasonLabel(reason)` | Japanese ledger label |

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
| `hourly(id)`, `accrue(hours)`, `collect(id, {remote})` → ¥, `collectAll({remote})`, `incomeSummary()` → `{pending, perDay}` | remote collection (phone) costs 5 %; emits `business:collect {prop, amount}` |
| `garageList()` → records `{uid, id, color, plate, upgrades, home, state: 'stored'|'out'|'wrecked', live}` | |
| `addVehicle({id, color, plate, upgrades, home})`, `store(vehicle, propId?)`, `deliver(uid, {free, near})`, `insure(uid)`, `sellVehicle(uid)`, `recordOf(vehicle)`, `freeSlots(def?)`, `bestHome(def, pos)` | stored vehicles respawn parked at their safehouse when the player is near; `garage:store`, `garage:deliver` |
| `sleep(propId, hours | 'morning')` | skip time, heal, sober, `G.save.now()` (refused while wanted) |
| `fastTravel(propId)` | also answers `fasttravel:request` for owned safehouses |
| `stashList()`, `stashPut(id, n)`, `stashTake(id, n)` | home stash |
| `interactionsFor(poi, player)` | 家に入る / 物件を見る / ガレージに入れる / 売上を回収 … |

### stocks (`G.economy.stocks`)

14 fictional tickers (ホシノ自動車 HSN … ゼファロ ZPH), one tick per 12 s, 64-point history.
`list`, `get(id)` → `{id, name, price, prev, base, vol, hist, pending, note}`, `step()`,
`shock(id, pct, why, {limitKey, limit})` (queued, applied over the next ticks; emits
`stock:move`), `change(id)`, `holding(id)`, `holdingsList()`, `portfolioValue()`, `fee(gross)`
(0.5 %, min ¥50), `buy(id, n)` → `{ok, cost}`, `sell(id, n)` → `{ok, proceeds, profit}`
(emit `stock:trade`). World reactions: destroyed / stolen vehicles hit their maker and the
insurer, explosions, gunfire (arms maker up), robberies (bank / konbini chain), wanted ≥ 4
(TV ratings), storms, achievements; other modules may emit `stock:external {id, pct, why}`.

### buffs (`G.economy.buffs`)

`add(name, {duration, rate, amount, label, icon, silent})`, `has`, `level`, `list`, `clear`.
`regen` (heal `rate`/s), `stamina` (infinite stamina ability), `drunk` (stacking 0–1.6, decays;
camera roll / sway + blur, stumbles above 1.25), `luck`, `calm`. Emits `buff:change {name, active}`.

## G.shops

| member | |
|---|---|
| `register({type, name, icon, items | tabs | items(poi), open(poi, payload), hours, onBuy})` | |
| `get(type)`, `types`, `current`, `findItem(type, id)`, `isOpen(poiOrType)` | |
| `open(poiOrType, payload?)` → bool | POI or type string; landmark counters call `open(poi)`, service bays `open(poi, servicePayload)`; respects opening hours; a dead clerk opens the unattended (loot) screen |
| `buy(type, itemId, {poi, qty, price})` → bool | spends, delivers (`give: {item | weapon | ammo | health | armor, n}`, `eat`, `buff`, `drink`, `sober`, `meal`, `onBuy`), `shop:purchase {shop, item, price, poi}` |
| `sell(itemId, n, {poi, unit})` → ¥ | pawn / market / konbini buy-back |
| `steal(type, itemId, poi)` → bool | shoplifting (stealth skill raises the odds; failure = theft report) |
| `openWardrobe({home})`, `style` (`buyOutfit(partial, {poi})`, `haircut({style, color, beard})`, `owned`, `look`) | clothing / barber / home wardrobe with 3D preview; the look is saved and re-applied |
| `vehicles` — `price(id, poi)`, `buy(id, {poi, color})`, `upgrade(v, kind)`, `respray(v, paintId, {paintShop})`, `repair(v)`, `repairCost(v)` | dealer / mod garage / paint shop actions without UI |
| `games` — `slots.spin(bet, {instant, reels})`, `blackjack.deal(bet, rig?) / hit / stand / double`, `roulette.spin(bet, {type, n}, {instant, result})`, `arcade.finish(reactionMs[], misses)`, `gym.finish(kind, good, reps)`, `stayAt(poi, 'rest'|'night'|'suite')`, `openCasino(poi, {tab})` | in-game currency only |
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
starts a hold-up: cash every second for 8 s while you keep aiming (konbini ≈ ¥10–25k, bank
≈ ¥0.3–0.6M), alarm after 2–3.5 s (stealth perk delays it), `robbery` crimes via
`G.police.reportCrime` (bank: severity 3, floor 3), one robbery per register per game day.
Events: `shop:robbery {poi, stage: 'start'|'alarm'|'end', amount}`.

Other events: `shop:open {poi, type}`, `player:outfit {outfit, cost}`.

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

Save keys: `economy` (money, bank, ledger, properties, garage, stocks, buffs), `shops` (owned
clothes, look), `stats`. Tests reset with `G.debug.resetState()` (money kept; properties,
stocks, buffs, robberies and stats reset).
