# UIテストルーム — the UI test room

A plain, playable test area inside the real game (real character, cars, guns, physics) where the
touch UIs are compared by feel: today's touch UI (**今**) and the four concepts **A**「おまかせボタン」,
**B**「親指アーク」, **C**「指ことば」, **D**「すっきりクラシック」. No quiz, no tasks, no hints: the
player walks around and uses each UI, switching at any time from the room's top bar.

Everything a concept UI does goes through `G.input` (the same entry points the game's own touch
UI uses), so every action is the real one. The concept UIs are **skins** on a shared framework in
`src/uitest/`. This README is the whole contract for writing one: you should not need to read the
framework's code.

```
src/uitest/
  room.js        system `uitest` (G.uitest): boot straight into the room, quiet world, refills, API
  stations.js    the stations and their props (車 銃 格闘 店 水 ヘリ ガジェット 夜)
  topbar.js      the room's own top bar (UI switcher, 場所, リセット, 夜/昼, ？)
  skins.js       skin registry + manager (switching, 今 hidden / restored) + the skin context `ctx`
  gestures.js    per-finger gesture recognition (elements and the full-screen surface)
  components.js  button, pill, chip, label, panel, ring, wheel, sheet, toast, banner, stick ghost
  state.js       the read-only state snapshot a skin is updated with every frame
  skin_A.js … skin_D.js   one module per concept (stubs until the concept agents fill them in)
tools/uitest/
  run.mjs        build + open the room in headless Chromium as a phone + helpers (this file, §6)
  check_room.mjs the foundation check (a worked example of every helper)
  integration.mjs all five UIs together: switching in every situation, the top bar, reload, sheet
  t_A.mjs … t_D.mjs   full flows of each concept skin
  t_ghost.mjs    no ghost taps: rings / wheels / sheets / fans closed over the minimap, A–D + top bar
  t_stations.mjs the stations after use (heli bail → リセット / 場所, car / bike / boat left), the radio
  tour.mjs       a screenshot tour of the room with one UI
```

---------------------------------------------------------------------------------------------------

## 1. Build and open

```sh
node build.mjs --uitest                       # → dist/uitest.html (minified fragment, <title>UIテストルーム)
node build.mjs --uitest --out /tmp/x/room.html  # another file: agents building at once never clobber each other
node build.mjs --uitest --out /tmp/x/room.html --debug   # unminified, readable names / stack traces
node build.mjs                                # the normal build: dist/index.html, artifact.html, dev.html
```

- `dist/uitest.html` is an artifact **fragment** like `dist/artifact.html` (title + style + markup +
  script, no doctype); `run.mjs` wraps it in a full page (`<name>.host.html`) to open it locally.
- Dev build: `dist/dev.html#uitest` also boots into the room (the hash is read once at boot).
- The release files are unaffected: the room is behind the build-time constants `__UITEST__`
  (only `--uitest`) and `__DEV__` + `#uitest` (only dev.html), so `dist/index.html` and
  `dist/artifact.html` are byte-identical with and without the room's sources.
- The room never reads or writes the real save game.

## 2. The room

A gravel apron of the port beach (ムゲン港), the sea to the east (+x), on a gentle slope. It boots
straight into play (the normal loading screen, then the player at スタート facing the sea): no
title, no new game flow, no tutorial or hint cards, no district banners, no story / mission / job
prompts.

| 場所 id | label | what is there | `where()` names |
|---|---|---|---|
| `start` | ★ スタート地点 | where the player starts and リセット puts them | |
| `car` | 1 車・自転車 | a sedan (unlocked, engine running) and a bicycle | `car` `bicycle` |
| `gun` | 2 銃・的 | pistol and rifle pickups, three target boards to the east | `pistol` `rifle` `target0..2` |
| `fight` | 3 格闘 | a bat pickup, three sparring partners | `bat` `npc0..2` |
| `shop` | 4 店（自販機） | a vending machine (買う ¥120: a drink, health +15) | `vending` |
| `water` | 5 水辺・ボート | the shore, swimmable water, a speedboat | `boat` |
| `heli` | 6 ヘリ | a helicopter on a helipad (a decal on the ground: walk onto it) | `heli` `pad` |
| `gadget` | 7 ガジェット | a jetpack stand: its 「ジェットパックを装備」 equips the game's jetpack gadget | `stand` |
| `night` | 8 夜（車のライト） | the car station, switched to night (21:30) | |

Rules of the room:
- No traffic, pedestrians, animals, world events or police; cheats on: `noWanted`, `invisible`
  (no one reacts), `invincible`. Crimes do nothing.
- Daytime 11:00, clear weather, the clock stands still. 夜 = 21:30.
- Money ¥50,000 (refilled by 場所 / リセット). Health is topped up when below half.
- A parachute is always carried (given again a moment after one is used), so falling from the
  heli opens it with `jump` like in the game.
- Guns: a picked-up gun's **reserve** never runs dry, but the **magazine** and reloading are real.
- Picked-up weapons come back on their spot once the player is 6 m away.
- Sparring partners take every hit for real (damage, knock-down, ragdoll) but never flee, fight back
  or call anyone; they get up, walk back to their spot and face the player.
- Targets flash and swing when shot (static colliders, nothing breaks).
- 場所 / リセット bring every station back: a vehicle that is not parked on its spot (still,
  upright, on the ground, undamaged) is replaced by a fresh one — driven off and left, jumped out
  of at speed, a heli abandoned in the air (it hovers at the bail height, later drops and
  crash-lands), wrecked, flooded, upside down or scratched; a dead NPC is revived, the vending
  machine replaced.
- Every vehicle starts with its radio off, so getting in shows no station popup; the radio button
  still works while driving, and a vehicle left with the radio on starts quiet again next time.

`G.uitest` (also for test scripts):

| call | does |
|---|---|
| `goto(placeId)` | teleport there on foot (out of any vehicle); missing props come back; refill |
| `reset()` | every prop back, ammo / health / money refilled, gadget off, on foot at the start, day |
| `setNight(on)`, `night` | night ↔ day |
| `setSkin(id)`, `skin` | `'now'` `'A'` `'B'` `'C'` `'D'` (same as the switcher) |
| `state()` | the skin state snapshot (§4) |
| `props()` | what the stations hold now `{car, bicycle, boat, heli, pickups, npcs, vending, targets, stand, pad, signs}` |
| `where(name)` | `{x, y, z}` of a station piece or 場所 (table above) |
| `places` | `[{id, n, label, name, x, z, yaw}]` |
| `stations` | the live station objects (`car`, `heli`, `pickups`, `npcs`, `targets`, …) — read-only for tests |

## 3. The top bar

`[今][A][B][C][D] | [場所][リセット][夜][？]` — a thin, black, amber-edged strip at the very top
(40 css px + the device's safe-area top), above every game layer. It is not part of any concept.
The game's safe-area top (`--sat` on `#game`) is pushed below it, so the HUD under test lays itself
out under the bar exactly as under a phone's status bar; `ctx.insets.top` includes it.

- **UI switcher**: one tap switches instantly and keeps the situation (still driving, still holding
  the gun). The choice is remembered per browser (`localStorage`, key `mugen.uitest.skin`).
- **場所**: the station list; a tap teleports there and brings back missing props.
- **リセット**: everything back, on foot at the start.
- **夜 / 昼**: night ↔ day.
- **？**: the current UI's control list as plain text (the skin's `help`), only when tapped.

Test selectors: `[data-uitest="skin-A"]`, `places`, `place-<id>`, `reset`, `night`, `help`,
`drop-places`, `drop-help` (its lines are `.ln`).

---------------------------------------------------------------------------------------------------

## 4. Writing a skin

### 4.1 Skeleton

```js
// src/uitest/skin_A.js
import { registerSkin } from './skins.js';

registerSkin({
  id: 'A',                    // 'A' | 'B' | 'C' | 'D' (the switcher's letter)
  letter: 'A',
  name: 'おまかせボタン',     // ？ title: A「おまかせボタン」
  short: 'おまかせ',          // the switcher's caption (≤ 5 chars fits)
  ghost: 'faint',             // stick feedback while dragging: 'faint' (ring + dot) | 'none'
  stick: { radius: 56, sprint: 'any' },   // optional initial ctx.setStick(…)
  look: { delay: 0 },                     // optional initial ctx.setLook(…)
  probe: { jump: 'sb^', attack: null, ride: '.ut-skin-A [aria-label="乗る"]' },  // optional, for check_room.mjs:
                              // which element jumps / attacks / gets in / out / drives (jump, attack, ride, exit,
                              // throttle, brake): an element id or a CSS selector, '^' = a flick up instead of a
                              // tap, null = not offered there by design; default the ids jump / attack / ride.
                              // '@x,y' = a design point (390×844) on the bare surface: throttle / brake press
                              // there ('@x,yv' then slides 60 px down), jump '@x,y^' flicks up there, attack
                              // '@x,y*N' taps there N times 0.5 s apart
  help: (s) => [              // ？ lines: strings or [term, text] pairs; an array or a function of the state
    ['左半分をなぞる', '移動'],
    ['右半分をドラッグ', 'カメラ'],
  ],
  mount(ctx) {                // once, when switched in: create the controls
    ctx.data.main = ctx.button({ id: 'main', x: 316, y: 738, size: 88, icon: 'attack', label: '攻撃', tone: 'coral', btn: 'attack' });
    ctx.controlsHeight(170);
  },
  update(s, dt, ctx) {        // every frame while shown: s = the state snapshot (§4.9), dt = real seconds
    ctx.data.main.set({ label: s.weapon.kind === 'ranged' ? '撃つ' : '攻撃' });
  },
  unmount(ctx) {},            // optional; the framework removes your components and releases inputs anyway
});
```

`src/uitest/room.js` already imports `skin_A.js` … `skin_D.js`; replace a stub's body, keep the id.
A skin module imports **only** `./skins.js` (and, if needed, `./gestures.js` for `GESTURE`,
`../ui/icons.js` for `registerIcon`). Keep all its state in `ctx.data` or module-level variables
reset in `mount`.

### 4.2 Rules

1. **Drive the game only through `ctx.input`** (§4.6). Read the game only through the snapshot `s`
   (and `ctx.state`). Never write to `G.*`. Never fake game state: if the game cannot do something
   the concept shows, keep the control and call `ctx.unsupported()` (toast 「このテストでは未対応」).
2. Show only what can be used right now: drive `show()` / `set()` from the snapshot in `update`.
3. Phone first: design space 390 × 844 css px; touch targets ≥ 44 px (`ctx.size` enforces it).
4. Japanese copy, short (round buttons ≤ 4–5 chars, ≤ 6 on ≥ 84 px).
5. The top 44 px belong to the room's bar; the game HUD (minimap top-left, money / clock / phone /
   pause top-right, health bar) stays as it is. Keep game controls out of the top ≈ 150 px.

### 4.3 Lifecycle and what the framework does for you

- **Switching in**: 今 (`G.touch`) is hidden through its reentrant `hide('uitest')` token (its held
  controls are released, its layer is inert); an invisible full-screen surface (layer z 15, above
  the canvas) takes the fingers; your layer (z 31, above the HUD) holds your components; the game's
  bottom interaction prompt (the HUD's 「乗る」「拾う」 pill) is hidden (`ctx.hudPrompt(true)` brings
  it back); `mount(ctx)` runs.
- **Every frame** (also while the game is paused by a menu, but then your layer is hidden): the
  snapshot is refreshed, the stick / sprint latch / pedals are applied, then `update(s, dt, ctx)`.
- **Hidden automatically** while a menu / phone / pause / map is open, in photo mode, on the ダウン /
  逮捕 screen and in cinematic HUD modes: every finger is dropped, every fed button released, the
  move / axes zeroed; `update` is not called until it comes back.
- **Switching out**: `unmount(ctx)` runs, then every component is removed, every button / axis this
  skin fed is released, move and look are zeroed, `ctx.on` subscriptions are removed; for 今 the
  touch UI's hide token is released and its layout restored exactly. A few frames after any switch,
  the game's sticky touch aim (latched by a quick tap on aim) is released too when nobody holds
  `aim`: every UI comes up not aiming, the weapon kept.

### 4.4 Layout

Positions are the mock's design px: the **centre** of the element in the 390 × 844 screen, exactly
as in the concept mocks (`cfg_<X>.mjs`). The framework maps them to the real screen:

- `S` = `clamp(min(W/390, H/760), 0.8, 1.14)` (1 at 390 × 844; 0.84 at 360 × 640) scales sizes and
  distances to the anchored edge.
- Anchors (`anchor` in a spec, two letters, horizontal `l|c|r` + vertical `t|m|b`, e.g. `'rb'`):
  default = `c` when x is within 30 px of 195, else the nearer side; `b` when y ≥ 422, else `t`.
  `l` / `r` / `t` / `b` keep the distance to that edge (× S, plus the safe area; `t` is below the
  room's bar), `c` / `m` keep the offset from the middle.
- `ctx.pos(x, y, anchor?)` → `{x, y}` css px; `ctx.size(d, hit = true)` → css px (≥ 44 when `hit`);
  `ctx.S`, `ctx.W`, `ctx.H`, `ctx.insets {top, right, bottom, left}`.
- `ctx.project(entity | {x, y, z}, lift = 0)` → `{x, y}` css px on screen now, or `null` (behind the
  camera / off screen). For world chips use `chip({at})`, which re-projects every frame.
- On a resize everything is re-placed (`ctx._relayout`); the 360 × 640 phone must not overlap.

### 4.5 Components

All are created on `ctx` and return a component `c`:
`c.set(patch)` (merge into the spec and re-render; no-op when nothing changed), `c.show(on = true)`
(hiding drops a finger on it), `c.remove()`, `c.visible`, `c.spec`, `c.node`. A spec `id` becomes
`data-ut="<id>"` on the node (tests find it with `room.skinEl(id)`). Gesture handlers (§4.7) go in
the spec and may be swapped with `set({tap: …})`.

| create | spec (besides gestures) | notes |
|---|---|---|
| `ctx.button(spec)` | `id, x, y, size` (diameter, default 56), `icon, label, tone` (`'coral'` `'cyan'` `'gold'` `'ghost'`), `dim, on` (lit gold), `off` (greyed, still tappable), `badge` (e.g. `'12/36'`), `btn` (a `G.input` button held while the finger is down), `anchor, hidden, cls, flashOnChange` (default true: a label change flashes a gold ring) | ≥ 76 px: bigger label; ≤ 50 px: smaller |
| `ctx.pill(spec)` | as button with `w, h` instead of `size` | icon + label in a row |
| `ctx.chip(spec)` | `x, y` (the arrow tip) **or** `at` (an entity or `{x, y, z}`; projected every frame, hidden off screen) + `lift` (m, default 1.2), `icon, label, tone` | a world-anchored pill pointing down at something |
| `ctx.label(spec)` | `x, y, text, align` (`'left'` `'right'` `'center'`), `tone` | non-interactive tag |
| `ctx.panel(spec)` | `x, y` (top-left), `w, big, unit, lines: []` | read-only info box (e.g. speed) |
| `ctx.ring(spec)` | `x, y, size` (default 64), `value` 0..1, `color` | standalone progress ring (fuel, charge) |
| `ctx.wheel(spec)` | `title, items: [{icon, label, act(item)}]` (≤ 8), `x = 195, y = 470, r = 122, onClose` | radial pop-up over a dim backdrop; tap an item or the backdrop. Hold-and-slide: `w.highlight(x, y)` while moving, `w.pick(x, y)` on release; `w.close()` |
| `ctx.sheet(spec)` | `title, items` (≤ 12, 4 per row), `onClose` | bottom sheet |
| `ctx.toast(text, {warn, ms = 1400, sticky, y = 160})` | | one toast line (sticky: until `ctx.clearToast()`) |
| `ctx.banner(text)` / `ctx.banner('')` | | mode banner at y 112 |
| `ctx.unsupported()` | | toast 「このテストでは未対応」 |

A button with `hold` draws a filling ring while held (circle; a bar for pills; `ring: false` turns
it off). Icons: any name of the game's set (`src/ui/icons.js`: aim attack bike boat brake camera car
car_enter chat check climb close crouch dance emote enter exit eye gadget gas glider grapple hand
handbrake heli help horn interact jetpack jump lights map more nitro parachute pause phone punch
push radio reload rotate_left rotate_right run sprint steer store swap swim target throw w_bat
w_fist w_grenade w_pistol w_rifle wave weapon yaw_left yaw_right zoom_in …; unknown names draw a
dot). `registerIcon(name, '<path d="…"/>')` from `../ui/icons.js` adds one (24 × 24, stroked).
Your own DOM (ripples, trails, a pedal shadow) may go into `ctx.root` (position it in css px; it is
removed on unmount).

Ghost taps are handled for every skin (`guardGhostClicks` in components.js, installed by the skin
manager): a browser follows a touch with a `click` hit-tested after the finger lifts, so a ring,
wheel, sheet, fan or drop-down that closes on that touch would pass the click to what lies beneath
(the minimap opens the map). A click that follows a touch begun on the room's layers (the skin's
surface and layer, the top bar) only reaches the element the touch began on or something inside it
(e.g. the sheet's buttons, which act on `click`); any other target is swallowed. So a pop-up of your
own may close on pointerdown / pointerup and go at once; act on gestures, not on `click`.

### 4.6 Input: `ctx.input`

Everything a skin does to the game. It counts what it holds, so switching away releases it all.

| call | use for |
|---|---|
| `hold(name, down)` | press / release a `G.input` button while a finger is down (counted: two holds need two releases). `btn:` on a component does this for you |
| `isHeld(name)` | this skin holds it now |
| `tapFor(name, ms = 90)` | a quick action from a gesture (tap, swipe): held `ms` of real time **and** at least 2 frames, then released by the frame loop |
| `press(name)` | a one-frame press (`G.input.press`: pressed on the next poll) — menus, toggles |
| `axis(name, v)` | `throttle` `brake` (0..1), `steer` `lift` `yaw` `pitch` `roll` (−1..1); kept until changed (re-asserted every frame) |
| `getAxis(name)` | |
| `move(x, y)` | the movement vector (−1..1, y forward); the invisible stick does this for you |
| `look(dx, dy)` / `lookPx(dx, dy)` | turn the camera (radians / css px of finger travel with the touch sensitivity) |
| `tap(x, y)` | a tap on the world at css px (`tap:world`: lock-on target / cycle when aiming, a single interaction of the tapped thing runs, several → the game's interaction wheel; tapping your own vehicle honks) |
| `vibrate(ms)` | haptics (no-op in tests / unsupported) |
| `labels` | `G.input.actionLabels` (read-only; the snapshot has the useful ones) |
| `releaseAll()` | everything up, axes and move 0 |

`G.input` buttons: `jump sprint crouch attack aim interact enterExit reload weaponNext weaponPrev
weaponWheel handbrake horn lights radio camera phone map pause emote gadget special1 special2`.
What they do (the real game, per context):

| context | button / axis → effect |
|---|---|
| foot | `attack` fist 3-hit combo (hold after the jab = charged punch), melee swing, guns fire (held = auto), thrown: hold to cook, release to throw; carrying: hold = charge, release = throw · `aim` **tap (< 0.22 s) = sticky aim toggle, hold = aim while held** (with fists / melee: lock-on + strafe, a fighting stance) · `jump` jump / vault / mantle; falling with a parachute → open it; swim: hop / rise · `sprint` held = sprint, tap while moving = sprint lock · `crouch` toggle; swim: dive (tap) / descend (hold) · `reload` (ranged only) · `interact` runs the offer in `s.near.interact` (話しかける 拾う 買う 乗る 座る …; `s.near.interactHold` > 0 → hold it that long) · `enterExit` enter the nearest vehicle (`s.near.enterExit` / `s.near.vehicle`), carjack · `weaponNext` / `weaponPrev` cycle · `weaponWheel` the game's weapon wheel (a menu) · `gadget` tap = use / toggle the equipped gadget (none: the gadget wheel), hold = wheel · `emote` emote wheel · `camera` follow ↔ first person · `phone` `map` `pause` the game's menus |
| car / bike / boat | `move.x` steers; `throttle` / `brake` axes (brake → reverse once stopped; the stick's y does it past `pedalDead`) · `handbrake` drift (not boats) · `sprint` nitro / boost (only nitro cars) · `horn` · `lights` toggle · `radio` next station (`weaponWheel`-style hold wheel only in 今) · `camera` near → far → first person · `attack` drive-by with a gun (aims along the camera) · `enterExit` exit; above 7 m/s a bail (`s.vehicle.canBail`) · bike: `move.y` also leans the rider |
| bicycle | as bike; `throttle` = pedal, `horn` = bell, no lights |
| heli / plane | `move` = pitch (y) / roll (x) · `lift` (heli collective, −1..1) or `throttle` / `brake` (plane) · `yaw` axis · `attack` / `special1` armed craft only · `enterExit` exit; > 4 m up = free fall, then `jump` opens the parachute · `special2` afterburner / cloak where labelled |
| passenger | `enterExit` exit, `attack` drive-by, look only |
| jetpack (foot state) | `jump` = rise, `crouch` = descend, `sprint` = boost; `gadget` tap toggles it |

The game's own action labels (`s.labels`, from `G.input.setActionLabel`) say what a button means
now where gameplay sets one (e.g. `jump` → パラシュート / 上昇, `attack` → 投げる, `interact` /
`enterExit` → the offer). `visible: false` means "not usable now".

### 4.7 Gestures

Every finger is tracked on its own: a left thumb on the stick and a right thumb on a button, a
hold or a swipe work at the same time. Handlers get a **GestureEvent** `{type, x, y, x0, y0, dx, dy,
tx, ty, ms, id, target, held, swiped, pointer}` (css px of the game frame; `tx/ty` since the
start, `dx/dy` since the previous move, `ms` since down).

Spec keys (components and zones): `down up move tap double hold release swipeUp swipeDown
swipeLeft swipeRight`, plus:

| option | default | meaning |
|---|---|---|
| `tapMs` / `slop` | 350 ms / 12 px | a tap: released within tapMs, moved ≤ slop |
| `holdMs` | 380 ms | a still press this long fires `hold`; lifting then fires `release` (not tap) |
| `doubleMs` / `doubleDist` | 300 ms / 40 px | second tap → `double` (only when a `double` handler exists) |
| `waitDouble` | false | deliver `tap` only after doubleMs without a second tap (when `double` exists) |
| `swipeMin` / `swipeMs` / `swipeRatio` | 40 px / 450 ms / 1.4 | a swipe: at least swipeMin within swipeMs, the main axis ≥ ratio × the other; fires on release |
| `swipeEarly` | false | fire the swipe the moment it is recognised, finger still down; that finger then gives no tap / hold / second swipe (its `up` still fires: "keep holding to continue") |
| `ring` | when `hold` exists | draw the hold ring (buttons: on the button; zones: under the finger) |

`GESTURE` (exported by `./gestures.js`) holds the defaults. `up` always fires (also after a hold or
a swipe); `type` is `'cancel'` when the finger was dropped (switching, a menu opening).

### 4.8 The invisible stick, the look and the bare screen

```js
ctx.setStick({ enabled, zone: {x0, x1, y0, y1} /* design px; default 0–195 × 250–844 */,
  radius: 52, dead: 0.12, follow: 1 /* origin follows the finger past follow × radius */,
  sprint: 'forward' | 'any' | false, sprintHold: 0.6, sprintOff: 0.5,
  pedals: true, pedalDead: 0.42, pedalSpan: 0.5,
  ghost: 'faint' | 'none', onChange(x, y, info) {} });
ctx.stick            // {active, x, y, raw, sprinting}
ctx.setLook({ enabled, delay: 0, scale: 1, onMove(dx, dy, e) { return true /* consumed */; } });
ctx.zone('left' | 'right', spec)   // gestures on the bare halves (spec as §4.7)
ctx.zone('pinch', ({scale, step, x, y}) => {})
ctx.edgeIgnore(px)   // fingers starting this close to the left / right edge are ignored
```

- A finger that starts inside the stick zone **is the stick** until it lifts: it feeds
  `move(x, y)` (dead zone, analogue walk → run), the faint ghost shows the origin and the finger.
  `sprint: 'forward'` latches sprint after `sprintHold` s fully forward (like 今), `'any'` fully in
  any direction; it lets go below `sprintOff`. In ground vehicles (`pedals`) the stick's y beyond
  `pedalDead` also feeds throttle / brake (full at `pedalDead + pedalSpan`); `pedals: false` leaves
  the pedals to your own controls. `onChange` gets `info = {active, raw (finger distance / radius,
  up to follow), px, py, ox, oy}` for custom sprint rules (`raw > 1.15` …) or trails.
- The same finger also reports to `zone('left')`: tap / double / hold / release / swipes (e.g. a
  double-tap-and-drag dash). A left tap with no handler is a world tap (`input.tap`).
- Any other finger **looks** (drag = camera at the game's touch sensitivity × `scale`) and reports
  to the zone it started in (`'right'`, or `'left'` above the stick zone). A right tap with no
  handler is a world tap. `look.delay` holds a drag back for that many ms so a quick swipe can be an
  action instead; a swipe that has a handler never turns the camera (what that finger turned is
  rewound). `onMove(dx, dy, e)` returning `true` consumes the movement (e.g. a pedal finger:
  `e.id`, `e.y0` say which finger and where it started).
- A second looking finger turns both into a **pinch** (`zone('pinch', fn)`; no camera turn while
  pinching).

### 4.9 The state snapshot `s`

Refreshed every frame, re-used in place (copy what you keep). All read from the real game.

```
s.context        G.input context: foot car bike boat heli plane tank passenger menu photo
s.base, s.menu   the gameplay context under a menu; true while a menu is open
s.player   {state ('foot' 'vehicle' 'swim' 'climb' 'ragdoll' 'parachute' 'glide' 'jetpack' 'dead' …),
            onFoot, inVehicle, entering (get-in animation), driver, swimming, diving (under the surface), oxygen 0..1, falling, parachute, climbing, ragdoll, down,
            aiming, crouching, sprinting, carrying, grounded, health, maxHealth, armor, speed (m/s),
            pos (live vector, read-only), yaw}
s.near     {enterExit, interact: {label, icon, visible, enabled} — the game's own offers
            (乗る / 拾う / 買う ¥120 / 話しかける / ジェットパックを装備 …),
            vehicle (the enterable vehicle entity or null), vehicleKind ('car' 'bike' 'bicycle'
            'boat' 'heli' 'plane' 'tank'), target (the interaction entity), targetKind, kind
            (what the nearest offer is about: + 'shop' 'npc' 'pickup' 'prop'),
            interactHold (s the offer must be held; 0 = tap), holdProgress 0..1,
            npc (nearest standing person within 6 m), npcDist, people (living persons on foot
            within 30 m, nearest first, ≤ 8: lock-on choices),
            rideOffer: null | {vehicle, kind, via, label, icon} — a vehicle you can get into
            now, by either offer: via 'enterExit' (the enter-vehicle reach) or 'interact' (the
            interaction's 乗る, which appears a few metres farther out). Tap that button:
            ctx.input.tapFor(s.near.rideOffer.via, 120),
            offers: [{entity, id, label, icon, hold, enabled, dist, kind}] — the best offer of
            each entity in reach (on foot / swimming; ≤ 4, best first, refreshed ≈ 6×/s). A
            ctx.input.tap at that entity's projection makes the game prefer it for 3 s and runs
            the offer (or opens the game's own list when it has several)}
s.weapon   {id, name, short, kind: 'fists' | 'melee' | 'ranged' | 'thrown', type, clip, mag,
            reserve, total (−1 = infinite), needsReload (clip not full), canReload, auto,
            usable (attack does something in this state), reloading, reloadProgress 0..1
            (a magazine change in progress), owned: [ids]}
           (the fists are always there: kind 'fists' is "no weapon in hand")
s.combat   {lock (the locked target or null), sinceAttack, sinceHurt (s since the player's last
            attack press / damage; Infinity = never)}
s.vehicle  null | {id, name, cls, ctx, speed (m/s), signed, kmh, stopped (< 0.8 m/s), canBail
            (> 7 m/s), airborne (aircraft > 2 m up), altitude (m above ground / water), lights,
            lightsMode, boost, nitro (sprint boosts this vehicle: nitro cars / the garage
            upgrade), health 0..1, entity}
s.gadget   {id (equipped, e.g. 'jetpack') | null, name, short, active, fuel 0..1, owned}
s.night, s.hour, s.money, s.labels (G.input.actionLabels), s.touchShown, s.t
```

Typical mapping (what the concepts change per situation): on foot vs `s.player.inVehicle`;
`s.near.rideOffer` → 乗る (tap `rideOffer.via`); in a vehicle `s.vehicle.canBail` → 飛び降りる
else 降りる; `s.weapon.kind === 'ranged'` → 構える / 撃つ / リロード (only when `needsReload`);
`'fists'` / `'melee'` + `s.near.npc` → パンチ / 振る; `s.player.swimming`; `s.vehicle.ctx === 'heli'`
and `s.vehicle.airborne`; `s.player.parachute` / `falling`; `s.gadget.id`; `s.night` → ライト.

### 4.10 HUD cooperation and events

- `ctx.controlsHeight(px)` — how high your bottom controls reach (design px from the bottom of
  844). The HUD keeps its bottom stack (prompt, subtitles, radio popup, hint cards) above it.
- `ctx.hudPrompt(on)` — show the HUD's own bottom interaction prompt again (hidden by default).
- `ctx.on(eventName, fn)` — a `G.events` subscription removed on unmount (e.g. `'weapon:change'`,
  `'input:context'`, `'input:label'`, `'vehicle:enter'`, `'vehicle:exit'`).
- `ctx.data` — free per-skin storage, dropped on unmount. `ctx.state` — the latest snapshot.

### 4.11 From a mock config to a skin

| `cfg_<X>.mjs` | framework |
|---|---|
| `CONTROL {id, x, y, size \| w,h, icon, label, tone, dim, badge}` | `ctx.button` / `ctx.pill` with the same keys |
| `flag` / `labelOn` / `iconOn` | your own state + `set({on, label, icon})` |
| `CHIP {x, y, icon, label}` | `ctx.chip({at: entity})` on the real object (`s.near.vehicle`, `s.near.target`, `s.near.npc`) |
| `labels`, `panels` | `ctx.label`, `ctx.panel` |
| `zones {left, right}` | `ctx.zone('left' \| 'right', spec)` |
| `modes` (aim, …) | your own `ctx.data.mode` switched in handlers / `update`, `ctx.banner` |
| `ACTION.toast` | the real action through `ctx.input`; a toast only to name it (optional) |
| `ACTION.go` (scene change) | nothing: the game's state changes by itself and `update` follows it |
| `ACTION.pop {wheel \| sheet}` | `ctx.wheel` / `ctx.sheet` (items' `act` call `ctx.input`) |
| `hold` + `while` | `hold` + `release` handlers (e.g. `hold: () => input.hold('aim', true), release: () => input.hold('aim', false)`) |
| `ghost`, `ghostText` | `ghost` in the skin def; text is the concept's choice (draw it in `onChange`) |
| scene `help` | the skin's `help` (function of the state if it should depend on the situation) |

---------------------------------------------------------------------------------------------------

## 5. Testing a skin

Use real touch everywhere (the driver's helpers send CDP `Input.dispatchTouchEvent`). Check the game
state, not only the DOM. One game browser at a time per agent; headless Chromium is slow (software
GL): boot ≈ 20–30 s, a full check a few minutes.

```sh
node tools/uitest/run.mjs my_check.mjs --out /tmp/<agent>/room.html --skin A
node tools/uitest/run.mjs my_check.mjs --out /tmp/<agent>/room.html --no-build --size 360x640
node tools/uitest/run.mjs tools/uitest/check_room.mjs --out /tmp/<agent>/room.html   # the foundation check
node tools/uitest/run.mjs tools/uitest/integration.mjs --out /tmp/<agent>/room.html --no-build   # all UIs together (INT_PARTS=switch,bar,reload,sheet)
node tools/uitest/run.mjs tools/uitest/tour.mjs --out /tmp/<agent>/room.html --no-build --skin A --size 360x640   # screenshot tour
node tools/uitest/run.mjs tools/uitest/t_ghost.mjs --out /tmp/<agent>/room.html --no-build      # no ghost taps (T_GHOST=A,B,C,D,bar)
node tools/uitest/run.mjs tools/uitest/t_stations.mjs --out /tmp/<agent>/room.html --no-build   # stations after use + radio (T_ST=heli,car,bike,boat,radio)
```

Options: `--out <file>` (build target; default a private temp file), `--no-build` (reuse `--out`),
`--size WxH` (default 390x844), `--skin <id>` (start in that UI), `--shots <dir>` (default
`shots/uitest`), `--live` (real-time loop instead of test mode), `--debug` (unminified build).

```js
// my_check.mjs
export default async function (room) {
  await room.setSkin('A');
  await room.goto('car');
  const w = await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
  await room.tapEl(room.skinEl('ride'));
  await room.advance(2.5);
  const s = await room.state();
  if (s.context !== 'car') throw new Error('not in the car: ' + s.context);
  await room.shot('A_in_car');
  return { walked: w, state: s };   // printed as JSON
}
```

**Test mode** (default): the game loop is stopped and only `room.advance(sec)` simulates (60 fps
steps). Touch events land immediately, but the game sees them on the next simulated frame, so
always `advance()` after a gesture before reading the state. Gesture timing (hold 380 ms, double
tap) is real time: `room.hold(x, y, ms)` waits real ms; to let a held control act in game time,
put the finger down (`room.pressEl` / `room.touch.start`), `advance()`, then lift it.

The `room` object (`openRoom()` in `run.mjs`; also importable as a library):

| helper | does |
|---|---|
| `advance(sec)` | simulate `sec` of game time (test mode) / wait (live) |
| `evalG((G, arg) => …, arg)` | run code in the page with `G` (serialised: no closures) |
| **touch** | |
| `touch.start(id, x, y)`, `touch.move(id, x, y)`, `touch.end(id)`, `touch.endAll()`, `touch.down` | raw fingers; several at once (two thumbs) |
| `tap(x, y, {id, ms = 60})`, `doubleTap(x, y)` | |
| `hold(x, y, ms = 600, {id, then})` | press, wait real ms (then `await then()`), release |
| `swipe(x, y, dx, dy, ms = 180, {id, steps})` | a flick |
| `drag(id, x, y, dx, dy, {steps, ms, keep})` | a finger moves (and lifts unless `keep`) |
| `stick(dx, dy, {x = 100, y = 83 % of the height, id = 1})` | left thumb down (stays down; y 700 at 390×844, 531 at 360×640) pushed by dx, dy from its origin; call again to re-aim; `release(id)` lifts |
| `release(id = 1)` | lift a finger |
| `box(selector)` | `{x, y, w, h, cx, cy}` of the first visible match or null (a control popping in — an opacity animation from 0 — counts as visible; one fading out does not) |
| `tapEl(selector, {id, ms})`, `pressEl(selector, {id = 80})` | tap / put a finger (and keep it) on an element |
| `skinEl(id)` | selector of a skin component made with that `id` |
| `nowBtn(id)` | selector of a 今 button (`attack jump aim enterExit interact throttle brake reload …`) |
| `aimAt({x, y, z}, {from: [300, 300], tol = 4})` | look drags until the point is under the crosshair |
| `project({x, y, z})` | screen position of a world point |
| **game state** | |
| `state()` | `{skin, context, playerState, inVehicle, swimming, aiming, vehicle {id, kmh, speed, stopped, canBail, altitude, lights}, weapon {id, kind, clip, reserve, needsReload, usable}, near {enterExit, interact, kind, npc}, lock, gadget, money, health, night, held, touchShown, pos}` |
| `recordPresses()` / `presses()` | every `G.input` button press from now on / the names since the last call — proof a control reached the game |
| `fed()` | `{held, move, skinAxes, skinHeld}` — what is held / fed right now (all should be empty after a switch) |
| `pos()`, `props()`, `where(name)` | |
| **the room** | |
| `setSkin(id)` | through the top bar |
| `goto(placeId)`, `reset()`, `night()`, `help()` (→ the ？ lines) | through the top bar |
| `teleport(placeId)` | `G.uitest.goto` without the UI |
| `walkTo(nameOr{x,z}, {stop = 1.5, until(info), max, step, r})` | walks with the current UI's stick; `info = {d, enterExit, interact, context, swimming}` |
| `face(nameOr{x,z})` | turn the player (and camera) towards it |
| `cam(px, py, pz, tx, ty, tz)` / `camRelease()` | debug camera for overview shots |
| `shot(name)` | render + screenshot → path (in `--shots`) |
| `errors()` | game errors + console errors so far (should stay empty) |
| `page`, `cdp`, `h` (tools/lib.mjs helpers) | escape hatches |

Look at your screenshots (390 × 844 and 360 × 640): buttons where the concept puts them, nothing
overlapping the HUD or each other, text not cut.

## 6. Known limits

- The room is on a gentle slope (about 5 %) — the flattest open seaside apron near the sea and the
  port; cars roll slowly when released on it.
- `G.touch` (今) is untouched code; the room only hides it with its public `hide()` token while a
  concept skin is active.
- Haptics (`vibrate`) do nothing in headless tests.
