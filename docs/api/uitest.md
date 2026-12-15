# UI test room — `G.uitest` (UIテストルーム)

A plain, playable test area inside the real game for comparing touch UIs by feel: today's touch
UI (**今**, `src/ui/touch.js`, unchanged) and four concept skins — **A**「おまかせボタン」,
**B**「親指アーク」, **C**「指ことば」, **D**「すっきりクラシック」. No quiz, tasks, hints or
ratings. The full contract for writing and testing a skin is `tools/uitest/README.md`.

## Build and open

| command | output |
|---|---|
| `node build.mjs --uitest` | `dist/uitest.html`: a minified fragment like `artifact.html` (no doctype / html / head / body; starts with `<title>UIテストルーム</title>`) |
| `node build.mjs --uitest --out <file> [--debug]` | the same, written elsewhere (agents building at once); `--debug` unminified |
| `dist/dev.html#uitest` | the dev build boots into the room (hash read once at boot) |

The room is compiled in only behind `__UITEST__` (the `--uitest` build) and `__DEV__` + `#uitest`
(dev.html), so `dist/index.html` and `dist/artifact.html` are byte-identical with and without it.
It never reads or writes the real save game and makes no network request (everything is inline;
workers and the physics WASM come from blob / data URLs).

## Files

| file | role |
|---|---|
| `src/uitest/room.js` | system `uitest` (order 99.5, runs while paused): boot into the room, quiet world, refills, the API below |
| `src/uitest/stations.js` | the stations and their props (車 銃 格闘 店 水 ヘリ ガジェット 夜) |
| `src/uitest/topbar.js` | the room's own top bar: `[今][A][B][C][D] \| [場所][リセット][夜][？]` |
| `src/uitest/skins.js` | skin registry, the switcher (今 hidden through `G.touch.hide('uitest')`), the skin context `ctx` |
| `src/uitest/gestures.js`, `components.js`, `state.js` | per-finger gestures, button / pill / chip / ring / wheel / sheet / toast, the read-only state snapshot |
| `src/uitest/skin_A.js` … `skin_D.js` | one module per concept; each drives the game only through `G.input` |

## The room

A gravel apron of the port beach (ムゲン港), the sea to the east. No traffic, pedestrians, animals,
world events or police (`noWanted`, `invisible`, `invincible`); daytime 11:00, the clock stands
still; ¥50,000; a parachute always carried; a picked-up gun's reserve never runs dry (magazine and
reloading are real); sparring partners take hits and get back up. Every vehicle starts with its
radio off (getting in shows no station popup; the radio button still works).

| 場所 id | station |
|---|---|
| `start` | スタート地点 (リセット puts the player here) |
| `car` | sedan (unlocked, engine running) + bicycle |
| `gun` | pistol and rifle pickups, three target boards |
| `fight` | bat pickup, three sparring partners |
| `shop` | vending machine (買う ¥120) |
| `water` | shore, swimmable water, speedboat |
| `heli` | helicopter on a pad |
| `gadget` | jetpack stand (equips the game's jetpack) |
| `night` | the car station at 21:30 |

## API

| call | does |
|---|---|
| `G.uitest.goto(placeId)` | out of any vehicle, every prop back (a vehicle not parked on its spot — moved, hovering, wrecked, upside down, damaged — is replaced by a fresh one), teleport there on foot, refill |
| `G.uitest.reset()` | every prop back (as `goto`), ammo / health / money refilled, gadget off, on foot at the start, day |
| `G.uitest.setNight(on)`, `.night` | night (21:30) ↔ day (11:00) |
| `G.uitest.setSkin(id)`, `.skin` | `'now'` `'A'` `'B'` `'C'` `'D'` — same as the switcher |
| `G.uitest.state()` | the skin state snapshot (README §4.9) |
| `G.uitest.props()`, `.where(name)`, `.places`, `.stations` | what the stations hold, positions, the 場所 list |

## Switching UIs

One tap on the bar switches instantly and keeps the situation (still driving, still holding the
gun, still swimming or flying). The old UI lets go of everything it held: buttons, axes, the
move vector, and the game's sticky touch aim (a quick tap on 今's 構える latches aiming; a few
frames after a switch, a latched aim with no aim button held is released by one press of `aim`).
The new UI shows the controls for the situation on its first frames. The choice is remembered
per browser (`localStorage` key `mugen.uitest.skin`, in try/catch). ？ shows the current UI's
control list only when tapped.

## Tests

```sh
node tools/uitest/run.mjs tools/uitest/check_room.mjs --out dist/uitest.html --no-build      # foundation
node tools/uitest/run.mjs tools/uitest/integration.mjs --out dist/uitest.html --no-build [--size 360x640]
node tools/uitest/run.mjs tools/uitest/t_A.mjs --out dist/uitest.html --no-build             # t_A … t_D: one per concept
node tools/uitest/run.mjs tools/uitest/tour.mjs --out dist/uitest.html --no-build --skin A   # screenshot tour
node tools/uitest/run.mjs tools/uitest/t_ghost.mjs --out dist/uitest.html --no-build         # no ghost taps
node tools/uitest/run.mjs tools/uitest/t_stations.mjs --out dist/uitest.html --no-build      # stations after use, radio
```

`t_ghost.mjs`: in A–D, the skin's own pop-up (A action ring, B ≡ fan, C self ring, D ⋯ fan) and the
shared wheel / sheet closed by a tap right over the minimap leave the map shut, while their items
(the sheet's buttons act on `click`) and a deliberate minimap tap still work; the top bar's 場所
list likewise. `t_stations.mjs`: heli bail from ~30 m → リセット, and again (abandoned heli left to
come down) → 場所→ヘリ, and a low bail → 場所→ヘリ: each time a fresh heli on the pad, boarded and
lifting off at once; car / bicycle / boat left elsewhere → fresh on their spots; in every UI the
car is entered with no station popup (screenshots in the car and driving).

`integration.mjs` (`INT_PARTS=switch,bar,reload,sheet`): 今→A→B→C→D→今 while standing, walking,
driving, aiming, in the heli and swimming with the old UI's fingers still down; every top-bar
function in every UI; the UI remembered across reloads with no outside network request; a
screenshot sheet (each UI × on foot, near the car, driving, armed, heli → `sheet_<W>x<H>.png`).
