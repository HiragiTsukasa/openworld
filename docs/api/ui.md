# UI — API notes (`G.ui` 24, `G.hud` 25, `G.touch` 26, `G.minimap` 27, `G.phone` 28, `G.menus` 29, `G.markers` 29.5)

Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/63_ui.mjs`
(API completeness, confirm / wheel / hint / loading, toast budget, banners, money count-up,
wanted stars, real CDP multi-touch: joystick + look + jump at once, tap-to-interact, hold weapon
button → wheel slide-select, action pill, car throttle / steering modes, left-handed mirror, heli
lift slider, full map tap → waypoint + card, pinch zoom, GPS route, every HUD mode; HUD layout
model: `banner(null)`, activity kicker, `registerIcon`, hint contexts / `clearHints`, toast cap +
stagger + merge, and pairwise rect checks of every visible HUD block during a race intro, a
mission in a car with the taxi meter, and a helicopter with the job chip on touch) and
`tools/smoke.d/64_menus.mjs` (title buttons, credits, new-game confirmation → loading → `game:new`,
pause rows, settings live-apply through the real controls: quality, render scale, bloom, look
sensitivity → `feedLook`, HUD scale, day length; phone home / registration / `createApp` page
stack / contact call / news → shade / built-in apps / phone button; list panel affordability,
quantity, detail, tabs, grid, 3D preview; dialog / confirm / result / wardrobe promises and
callbacks; one-time hint cards; every panel opens and closes with the input context restored).

| file | role |
|---|---|
| `src/ui/theme.js` | system `ui`: `#ui` root, layers, design tokens (CSS vars), components (`G.ui.c`), `icon()` |
| `src/ui/icons.js` | 120+ inline SVG icons (24×24, stroke `currentColor`), `ICON_GROUPS`, `weaponIcon(id)`, `drawIcon(ctx, …)`, `registerIcon(name, svg)` |
| `src/ui/panels.js` | panels (`registerPanel` / `openPanel` / `closePanel`), `listPanel`, `dialog`, `confirm`, `wheel`, phone app registry |
| `src/ui/hud.js` | system `hud`: radar slot, vitals, money, wanted, clock, weapon, vehicle / aircraft gauges, objective, toasts, banners, prompt, subtitles, crosshair, hit / damage FX, fade, loading, key hints (desktop) |
| `src/ui/touch.js` | system `touch`: per-context on-screen controls (portrait), floating joystick, wheels |
| `src/ui/minimap.js` | system `minimap`: heading-up radar canvas + `G.ui.minimap` blip API |
| `src/ui/mapcore.js` | shared blip / waypoint / search-area / GPS-route store + vector drawing (roads, lots, route, badges) |
| `src/ui/mapview.js` | panel `'map'`: north-up full map (pinch / pan / wheel zoom, filters, legend, POI card, fast travel) |
| `src/ui/poi.js` | `POI_TYPES` (icon / colour / JP label / category / priority for every world POI type), `POI_CATEGORIES`, `poiStyle(type)` |
| `src/ui/markers.js` | system `markers`: screen pins with edge arrows, 3D beams + rings, speech bubbles, floating text, lock-on brackets |
| `src/ui/menus.js` | system `menus`: title screen, loading screen with tips, pause menu, credits panel, new game / continue flow |
| `src/ui/settingsui.js` | settings panel + phone settings app (`buildSettings`), live-apply of every setting, UI setting defaults |
| `src/ui/phone.js` | system `phone`: in-game smartphone (panel `'phone'`, overlay layout): status bar, home grid, app page stack, notification shade |
| `src/ui/phoneapps.js` | phone app templates (`views`, `createApp`), contacts + call screen, built-in apps (マップ, 連絡先, ニュース, セーブ, 設定) |
| `src/ui/listpanel.js` | panel `'list'` behind `G.ui.listPanel` (shops / menus / garages) |
| `src/ui/screens.js` | result screen (`G.ui.result`), wardrobe panel, hint cards |
| `src/ui/preview3d.js` | `G.ui.preview3D`: turntable studio rendered by the main renderer (`setOverride`) above a sheet |
| `src/ui/art.js` | `emblemSVG` (∞ logo / loader), `skylineSVG` (procedural silhouettes) |

## Look

Dark glass + coral `#FF3D71` / cyan `#2DE2E6` / money yellow `#FFD23F`. Tokens live on `#ui`:
`--mg-coral --mg-cyan --mg-yellow --mg-text --mg-dim --mg-glass --mg-panel --mg-line --mg-good
--mg-bad --mg-warn --mg-money --mg-radius(-md|-sm) --mg-shadow --mg-glow(-coral) --mg-hit (44px)
--mg-font --mg-num`. Safe areas: `--sat --sar --sab --sal` (set by the shell), or
`G.ui.safe('bottom', 12)` / `G.ui.safeInsets()`. Every hit target ≥ 44 px. Icons are SVG only —
`G.ui.icon(name, px)` returns markup (`G.ui.iconNames` lists them; unknown names fall back to a dot).
Root classes: `mg-touch` / `mg-desktop`, `mg-test` (animations off in `?test=1`),
`mg-panel-open`.

Layers (`G.ui.layer(name)`): `world 10` (markers) · `hud 20` · `controls 30` · `panel 40` ·
`overlay 50` (loading, fade) · `top 60`.

## Components (`G.ui.c`, also named exports of theme.js)

```js
const { button, iconButton, row, list, card, grid, tabs, segmented, slider, toggle, stepper,
        progress, badge, chip, sheetHeader, sheet } = G.ui.c;
button('購入', { icon: 'cart', variant: 'primary' | 'cyan' | 'danger' | 'ghost' | 'glass', size, block, onTap });
iconButton('close', { label: '閉じる', variant: 'glass', round: true, onTap });
list(items, { onSelect, empty: '何もありません' });      // items: {label, sub, icon, iconColor, price, value, badge, chevron, disabled, selected, locked, action}
tabs([{ id, label, icon, badge }], { active: 0, onChange(def, i) });  // → {node, select(i), index}
// tabs: 44 px pills; a row wider than its sheet fades on the cut side(s) (classes mg-more-l / -r)
// segmented buttons, stepper -/+ and settings action buttons are 44 px targets too
slider({ label, min, max, step, value, format, onChange });          // → {node, value, set(v)}
toggle({ label, sub, value, onChange }); stepper({ label, min, max, step, value, onChange });
progress({ value, color, label });  // transform-driven, no layout
const s = sheet({ title, sub, icon, onBack }); s.body.appendChild(...);   // inside a panel's open()
```

## Panels, dialogs, wheels (panels.js)

* `registerPanel(name, {open(container, data, ctl), close(), modal, layout, className})` — layout
  `'sheet'` (default, bottom sheet) | `'center'` | `'full'` | `'overlay'`. `openPanel(name, data)` →
  bool (closes the open one, pushes input context `'menu'`, emits `ui:open {panel}`);
  `closePanel()` (emits `ui:close {panel}`); `panelOpen` = name or null; `hasPanel(name)`.
  Tap-through guard: a panel opened while a pointer is down (the action pill fires on touch
  start) swallows the first click that reaches it before a fresh pointerdown inside it (expires
  700 ms after the finger lifts), so the row under the finger is not activated. Panels opened from
  a click and scripted `el.click()` are unaffected.
* `listPanel(opts)` → handle — see *List panel* below.
* `dialog({title, speaker, text, icon, portrait, color, speed = 48, choices:[{label, sub, icon,
  action, style, disabled}]})` → `Promise<index>` (-1 when closed programmatically). `portrait` is
  1–2 characters in a ring coloured `color`; the text types out (tap to complete); choices slide
  in once typing ends. Without choices a single 「OK」. `confirm(text | {title, text, ok, cancel,
  danger, icon})` → `Promise<boolean>`. Never `window.confirm`. Tests: `G.ui.activeDialog.choose(i)`.
* `wheel({title, items:[{id, label, icon, sub, badge, disabled}], current, onSelect(id, item),
  onCancel, slowmo = true})` → `{close(), select(id)}`. Radial picker: slide the opening finger
  and release, or tap; centre / backdrop cancels; keys 1–9 on desktop. Game runs at 25 % while
  open. Labels collapse into the centre read-out when items get dense. `G.ui.activeWheel`.
* `registerPhoneApp({id, name, icon, color, order, render(container, nav), onOpen, onClose, badge,
  fill})` — see *Phone* below. Re-registering an id replaces it; the open home grid refreshes.

## List panel (`G.ui.listPanel`, listpanel.js)

`listPanel(opts)` → `{close(), setItems(items), refresh(), select(id), showDetail(id), back(),
detailItem, node}`. One sheet for shops, garages, menus and inventories.

* opts: `title, sub, icon, items, tabs:[{id, label, icon, items?}], onTab(tab, handle) → items?,
  grid (cards instead of rows), gridMin (card px, 104), money (wallet chip, default on when an item
  has a price), detail (bool | fn(item) → bool: open a detail pane on tap; default when the item
  has desc / stats / qty / maxQty > 1 / a preview), actionLabel ('購入'), equipLabel ('装備'),
  checkMoney (default true), onPreview(item) → Object3D | null, previewOpts (see preview3D),
  closeOnSelect, onSelect(item, handle), empty, onClose`.
* item: `id, label, sub, desc, icon, iconColor, color, price (¥), value (right text when no
  price), badge, disabled, locked (+lockedLabel), owned (+ownedLabel), equipped (+equippedLabel),
  selected, free, stats:[{label, value 0..1, text}], qty:{min, max, step, value} | maxQty,
  actionLabel, detail:false, action(item, {qty, total, handle})`.
* Prices: `total = price × qty`. When `G.economy.canAfford(total)` is false the price is red, the
  row shakes with `ui_error` and the action is NOT called (detail pane: disabled button +
  「お金が足りません」). The panel never spends money itself: `action` does `G.economy.spend`.
  Owned items have no price chip (pass `owned:true, price` to show 「所持」).
* After `action` the list redraws (mutate the item, or call `handle.setItems`). The wallet chip
  follows `money:change`.
* Preview: with `onPreview` the sheet shrinks to the lower part of the screen and the 3D object is
  shown above it on a turntable (drag to rotate); the HUD hides while it is up. `onPreview` runs on
  open (first item), on tab change and on every selection; return `null` to clear.
* Reopen where the player was: `startTab` (tab id or index) selects that tab first, `startDetail`
  (item id or label) opens that item's detail pane (the dealer's confirm / refusal flow reopens on
  the same car this way).
* Shortfall: when the total is not affordable the detail pane's note reads
  「お金が足りません(所持 ¥X・あと ¥Y)」 and the action button is disabled.
* Detail layout: the price, stepper and action button (`.mg-lp-buy`) and the note sit in a fixed
  foot (`.mg-lp-foot`, border on top) below the scrolling description / stats, so price and
  購入する are on screen without scrolling at 360×640. Stat rows share one grid (subgrid): the value
  column grows to its widest text (「135km/h」) and the bars stay aligned.
* Title: a long shop name shrinks to 14 px, then the head gets class `tight` (slim wallet chip
  without its icon, like the ≤ 380 px layout), then the name takes two lines — never 「…」.

### Text fit (named exports of listpanel.js)

Japanese labels are never cut with 「…」 in the phone, list panels and HUD cards; these helpers
measure once (never per frame):

* `overflowPx(node)` → css px a single-line box's text is wider than its content box (0 when it
  fits). `scrollWidth` / `clientWidth` are whole px, so a text 0.2 px too wide reads as fitting
  while Chromium still draws 「…」: when they tie the text run is measured exactly with a Range.
* `fitText(node, minPx = 10, wrap)` → bool: shrinks the font (0.5 px steps) down to `minPx`; with
  `wrap` a text still too long gets `mg-fit-wrap` (two lines).
* `fitOverflow(root, {min = 11, ratio, skip, wrap})` → count: every visible box under `root` cut by
  `text-overflow: ellipsis` (exact test above) or a line clamp is shrunk to max(min, 0.8 × size),
  else condensed (`mg-fit-sq` + inner `.mg-fit-in` scaleX, ≤ 20 % too wide, not list-row text),
  else wrapped (`mg-fit-w`: phrase-aware breaks, `word-break: auto-phrase`, `line-break: strict`).
* `fitSoon(node, opts)` — `fitOverflow` now when laid out and again on the next frame.

Phone refit: the open phone page is watched by a MutationObserver; any DOM / text change marks it
dirty and `fitOverflow(page, {skip: '.mg-ph-app .nm'})` runs at most every 0.12 s while the phone
is open (app tabs, async lists and live text are refitted without per-app code).

## 3D preview (`G.ui.preview3D`, preview3d.js)

`preview3D(object3d | null, {yaw = 0.6, pitch = 0.2, spin = 0.35 rad/s, distance (auto-fit),
height, area (element whose top edge ends the view)})` → bool. Renders a studio scene (gradient
backdrop, glossy floor, contact shadow, ring light) with the main renderer via
`G.renderer.setOverride` (no second WebGL context). The object is re-parented while shown and put
back (or detached) on clear; the caller still owns it (dispose it yourself). Cleared automatically
on `ui:close`. `G.ui.previewState` = `{active, object}`. `bindPreviewDrag(node)` (named export)
turns a node into a rotate handle with inertia.

## Result screen, wardrobe, hint cards (screens.js)

* `G.ui.result({kicker, title, sub, style ('pass' | 'fail'), rank ('S'…), stats:[{label, value}],
  rewards:[{money} | {label, icon}], buttons:[{label, icon, style}]})` → `Promise<index>`.
  Full-screen overlay with a stamp animation; money rewards count up; plays `mission_pass` /
  `mission_fail`. `sub` may be an array of segments (each kept on one line, e.g. race standings).
  `G.ui.activeDialog.choose(i)` in tests.
* `G.ui.openPanel('wardrobe', {title, sub, icon, categories:[{id, label, icon, items:[{id, label,
  icon, color, price, owned, locked, equipped}], colors:[hex]}], value, onChange(catId, sel,
  value), onConfirm(value, cost), onClose(value, confirmed), onPreview() → Object3D, previewOpts,
  confirmLabel, freeNote})`. `value` = `{[catId]: {item, color}}`; `onChange` fires on every item /
  colour tap (apply it to the preview model); `cost` = sum of prices of chosen unowned items (the
  caller charges it). `G.ui.activeWardrobe` = `{value, select(catId, itemId, color), confirm()}`.
* `G.ui.hint(id, text, {title, icon, duration, context, while, place})` → true when queued (false
  when that id was already seen: remembered in the save under the hud section). Shows a card on
  top of the bottom stack (`--mg-stack-b`: above the prompt / subtitle / radio popup), one at a
  time, queued (max 6); held while a panel, the title, pause, loading or a cinematic hides the HUD.
  `place: 'top'` docks the card at the top of the centre stage instead (activities whose panel
  sits at the bottom, e.g. fishing). Text breaks at phrase boundaries (`line-break: strict`,
  `word-break: auto-phrase`, spans after 。、!?). Its OK button is a 52 × 44 px touch target.
* Title tagline: screens.js styles `.mg-ts .mg-ts-tag` (menus.js markup) as a dark blurred pill
  (white text, faded gradient edges) so 「無限島で、なんでもできる。」 stays readable over any
  city backdrop. The rule wins over menus.js's own `.mg-ts-tag` by specificity. Follow-up for the
  menus.js owner: move it into menus.js's CSS, next to the base rule.
* Hint context: `context` is a string id or `{id, while}`; `while()` (or the top-level `while`) is
  polled and a hint whose situation ended is dropped, queued or visible. `G.ui.clearHints(id?)` →
  number dropped (no id: all). A hint dropped before it was ever shown is not marked as seen, so
  it shows next time. Activities pass `{context: 'act_<id>', while: () => session alive}` and call
  `clearHints('act_<id>')` on stop (act_fish does).
* `G.ui.hintCard(text, opts)` shows one unconditionally (same options, `onDrop(shown)`),
  `G.ui.dismissHint()`, `G.ui.currentHint()` → `{text, title, context}` | null,
  `G.ui.queuedHints()` → `[{text, context}]`.
* `G.ui.registerIcon(name, svg, {override})` → bool (also a named export of icons.js / theme.js):
  adds an icon (`<svg>` wrapper optional; inner markup on a 24×24 stroke grid) to the set used by
  `icon()`, `G.ui.iconNames`, the radar / map badges and `drawIcon`. An existing name is kept
  unless `override`. Module icon packs (sbx_icons.js, act_util.js) register through it.

## Title, loading, pause (`G.menus`, menus.js)

* Title (layer `title`, z 35) over the live world with `G.cameraRig.setMode('cinematic')`: ∞ logo,
  intro animation (the first touch anywhere unlocks audio), then つづきから (only with `G.save.hasSave()`,
  shows the save's day / time / money) / はじめから or はじめる / 設定 / クレジット. Not shown
  automatically in test mode (`?test=1`).
* `showTitle()`, `hideTitle()`, `titleShown`, `titleMenuShown`, `continueGame()`,
  `startNewGame({confirm}) → Promise<boolean>` (confirmation when a save exists; false =
  cancelled), `loading`, `loadCount`.
* Loading screen (layer `loading`, z 37): skyline, ∞ loader, progress bar + %, status line and a
  TIPS card cycling `G.ui.tips` (array of strings; modules may push their own).
* Pause (layer `pause`, z 38; `openPause()`, `closePause()`, `pauseShown`): day / time, district,
  money; 再開 / マップ / 設定 / セーブ / タイトルへ (asks first). The pause button closes an open
  panel first, otherwise toggles the pause menu.
* `openSettings(tab)`, `openCredits()`, `saveNow()` (toast + returns bool), `afterSaveReset()`.

## Settings (settingsui.js, panel `'settings'` and the phone 設定 app)

Tabs 画質 / サウンド / 操作 / ゲーム / データ (`openSettings('graphics' | 'audio' | 'controls' |
'game' | 'data')`). Every control writes `G.settings` and applies live; `applySetting(key | '*')`
re-applies (also at start and after `quality:change`).

| key | default | applied by |
|---|---|---|
| `quality` | `'auto'` | `G.quality.set` / `detect` + `autoLevel` |
| `dynamicResolution`, `renderScale` | true, 1 | `G.quality.setRenderScale` when dynamic is off |
| `shadows` | true | `G.sky.setShadowsEnabled` if present, else `sunLight.castShadow` |
| `bloom` | true | `post.set('bloomStrength', 0 | base)` |
| `viewDistance` | 1 (0.7 / 1 / 1.35) | `G.chunks.setViewScale` if present, else scales `G.chunks.radii` |
| `fpsCap` | 60 | `G.setFpsCap` if present (stored otherwise) |
| `showFps` | false | `G.debug.setOverlay` |
| `volumeMaster/Music/Sfx/Ambient` | core | `G.audio` (core listens) |
| `lookSensitivity`, `invertY`, `leftHanded`, `haptics`, `pointerLock` | core | `G.input` / `G.touch` |
| `touchButtonScale`, `touchOpacity`, `steeringMode` | 1, 0.85, `'joystick'` | `G.touch` |
| `autoAim` | 0.5 | stored: combat reads it |
| `cameraShake` | 1 | stored: camera / fx multiply shake by it |
| `speechBubbles` | true | `G.ui.speechBubble` (skipped unless `opts.force`) |
| `hudScale` | 1 | root CSS var `--mg-hud-scale` |
| `clock24` | true | HUD + phone clock (12 h = 午前 / 午後) |
| `dayLength` | 1440 s | `G.time.dayLengthSec` |

データ: save now, delete save (confirm → `G.save.reset()`), reset settings (confirm).
`buildSettings(container, {tab})` → `{node, tab, select(id)}` embeds the same UI anywhere;
`G.ui.activeSettings` is the open instance.

## Phone (`G.phone`, phone.js + phoneapps.js)

Panel `'phone'` (overlay). Opening slows time (`G.time.pushScale(0.6)`) and switches the input
context to `'menu'`; the `phone` button toggles it (not during title / loading / death).

* `open(appId?) → bool`, `close()`, `toggle()`, `isOpen`, `app` (open app id | null), `refresh()`,
  `push({title, render(container, nav), fill, onLeave})`, `back()`, `home()`, `openShade()`,
  `closeShade()`, `shadeOpen`, `unread`, `notifications` (newest first, max 60:
  `{kind: 'news' | 'notify', text, sub, icon, type, time}`), `clearNotifications()`.
* Apps: `G.ui.registerPhoneApp({id, name, icon, color, order, badge (number | fn), render(container,
  nav), fill, onOpen, onClose})`. Sorted by `order`; an app without `render` is a launcher (the
  phone closes, then `onOpen` runs). `nav` = `{app, push, back, home, close, refresh,
  setTitle}`. Built-ins: マップ 10 (launcher), 連絡先 20, ニュース 30, セーブ 80, 設定 90.
* `G.phone.createApp({id, name, icon, color, order, badge, type ('list' | 'grid' | 'tabs'), items |
  fn, tabs:[{id, label, icon, items}], header(container, nav), detail(item) → spec, onSelect(item,
  nav), empty, min, onOpen, onClose})` builds a list / grid / tabbed app with a detail sub page.
* `G.phone.views`: `section(c, title)`, `list(c, items, {onSelect, empty})`, `grid(c, items,
  {onSelect, min})`, `detail(c, {icon, color, title, sub, chips, text, stats:[{label, value}],
  actions:[{label, icon, style, action(nav)}]}, nav)`, `tabs(c, defs, renderTab)`.
* Contacts: `G.phone.addContact({id, name, icon, color, sub, onCall(contact)})`,
  `removeContact(id)`, `contacts`. Calling shows a ringing screen, then runs `onCall`; the phone
  closes afterwards unless `onCall` returns `'keep'`.
* ニュース reads `G.news.feed` when present, else the `news` events it recorded. The notification
  shade (tap / pull the status bar) lists `news` events and every `G.ui.notify` (`ui:notify`).


## HUD (`G.ui` methods from hud.js)

| call | notes |
|---|---|
| `notify(text, {icon, type, duration = 3.5, sub, sound})` | toast; type `info good bad money hint`. At most 2 at once (`TOAST_MAX`; fewer when the room between the objective and the bottom stack / radio popup is short, extras go back to the queue), one new toast per 0.6 s (bursts read one by one), queue max 8, held while a banner or panel covers the HUD. Duplicates merge: the same text on screen refreshes it with a `×n` badge, a queued one is counted once. `icon: 'radio'` → radio popup |
| `banner(title \| null, sub, {style, duration = 3, kicker})` | style `area mission activity pass fail down busted`. `null` ends the current banner early. `kicker` = small label above the title; defaults ミッション開始 (mission) / アクティビティ (activity) / 失敗 (fail), none for `area` and `pass` (completions name themselves: 物件購入, ストライク!, …; pass a kicker such as フォトサファリ for context); hidden when equal to the title. Every banner hides the toast feed; all but `area` hide the radio popup. While an intro holds the stage (a non-area banner, an activity countdown, an open panel, or `holdAreaBanners`) or there is no room under the objective (radio popup, subtitle, tall vehicle controls), `area` banners wait: the latest is shown once the stage is free if still fresh (< 12 s). District names never make the objective yield |
| `holdAreaBanners(key, on)` | keeps area banners waiting while any key is held (activity countdowns use `'act-countdown'`) |
| `holdFeed(key, on)` | the toast feed steps aside while any key is held, as during a banner (fishing bite `!`) |
| `bannerShown` / `bannerStyle` | read-only: a banner is up / its style (`''` when none) |
| `objective(text \| null, {sub})` | card under the radar; shows in full for 9 s, then folds to a compact strip (sub as a yellow chip, tap to unfold) whose text wraps onto a second line instead of 「…」 (phrase-aware, 360 / 390 / 412 px). Changing only `sub` (countdowns) updates in place without the flash |
| `prompt(text \| null, {icon, key = 'E'})` | interaction prompt above the controls (touch: hidden while the action pill shows) |
| `subtitle(text \| null, {speaker, duration})` | dialogue line above the controls / prompt; a line that needs two rows is balanced (`text-wrap: balance`, phrase-aware breaks), so no single orphan character ends up on row 2 |
| `hint(id, text, opts)` → bool | one-time tutorial hint card (see screens.js above: `context`, `while`, `place`); `clearHints(id?)` |
| `loading({title, text, progress} \| false)` → `{set(p, text), hide()}` | full-screen loader with rotating `G.ui.tips` |
| `setHudMode(mode)` / `hudMode` | `foot vehicle aircraft boat cinematic photo hidden`; emits `ui:hudmode {mode}` (hud also switches automatically from the input context) |
| `fade(toBlack, s = 0.5)` → Promise / `faded` | instant in test mode. In the real game a fade-in from black (`fade(false)` while `faded`) first waits for `G.textures.settled()` (≤ 2.5 s), so a jump behind the fade opens on the final textures (docs/api/tex.md, cold jumps); the Promise resolves when the fade-in finished. A newer `fade()` call during that wait wins (the stale fade-in is dropped and its Promise resolves) |
| `fx.hitMarker(kill)`, `fx.damageArc(dir)` (direction the damage travelled), `fx.moneyDelta(n)` | normally event driven |

`G.hud`: `root`, `radarSlot` (minimap mounts its canvas here), `minimapCanvas`, `visible`,
`setVisible(b)`, `refresh()`, `relayout()`, `dock(node, opts)` / `undock(node)`, `stage`. Driven by events: `money:change wanted:change
weapon:change weapon:fire damage death player:hurt radio:change time:hour weather:change
input:context game:pause game:new ui:controls renderer:resize`. Vitals / speed / altitude are read
from `G.player` / vehicle at 8 Hz; only changed values touch the DOM (transforms, no layout reads
per frame). Desktop shows a key-hint strip per context (dims after 14 s).

### HUD layout model (hud.js `layoutFlow` / `layoutStage`)

Measured, never per frame (resize, HUD mode / controls changes, show / hide of a block, observed
size changes). Portrait slots, top to bottom:

| slot | contents |
|---|---|
| top-left column | radar, vitals, vehicle / aircraft block |
| top-right column | clock + buttons, money, wanted stars, weapon chip; then the `'right'` docks stacked under its measured bottom (`--mg-tr-b`): taxi meter (order 10), activity race panel (20), activity score panel (30) |
| top-centre stage | starts under the taller column (`--mg-flow-top`): `'top'` docks (stunt combo, activity result card), then the flow = objective card + toasts |
| middle | the banner under the objective, then the `'mid'` docks (activity countdown, splash) under the banner (`--mg-stage-top`) |
| bottom stack | from the controls up: `'bottom'` docks (`--mg-bot-x`), prompt, subtitle, radio popup (`--mg-radio-b`), hint card (`--mg-stack-b`); `--mg-stack-top` = top of prompt / subtitle |

When the middle cannot fit (non-area banner and / or mid docks): 1) the objective card yields (fades, `.mg-obj-yield`) for the
banner's duration, 2) the right / top docks yield too (`.mg-dock-yield`) and the stage starts under
the bare top clusters, 3) the mid docks are clamped above the bottom stack. The radio popup is
outside the flow (bottom stack) and hidden while a non-area banner shows.

* `G.hud.dock(node, {slot = 'right' | 'top' | 'mid' | 'bottom', order = 0, visible()})` → undock
  function. The HUD writes `top` (`bottom` for the bottom slot) in px; the owner keeps its
  horizontal placement and toggles visibility (`visible()` overrides the default `display` /
  `mg-hidden` test; call `G.hud.relayout()` after show / hide when only a class changes).
* `G.hud.stage` (read-only, px of the full-frame layers): `{w, h, top, baseTop, objTop, objBottom,
  free, trBottom, stackTop, bannerTop, bannerBottom, sab, rev}`. Markers keep distance pins between
  `objBottom` and `stackTop`; the job chip and the activity widgets read `free`. `rev` is the
  layout revision (bumped on every re-measure): free-floating owners re-place themselves when it
  changes (the job chip does, so a subtitle that lifts the radio popup never leaves them overlapping).
  Every re-measure also emits `hud:layout` (payload: `stage`), synchronously: the job chip re-places
  itself in a microtask right after it, so a block shown by a system that runs after missions in the
  frame (or by a timer between frames) never sits under a stale chip until the next frame.
* `G.hud.hideRadio()` → bool: dismisses the radio popup now. It is the lowest-priority block of the
  bottom stack; an owner that finds no room next to it (job chip over a subtitle under tall heli
  controls) asks it to yield. With no slot at all the job chip itself waits out of sight
  (`.mis-jobchip.wait`). A district (`area`) banner that no longer fits when a subtitle / prompt
  arrives ends at once.
* CSS vars on `#ui`: `--mg-tr-b`, `--mg-stage-top`, `--mg-stack-top`, `--mg-stack-b`,
  `--mg-bot-x` (and `--mg-ctl-h` from touch.js); on the HUD root: `--mg-flow-top`, `--mg-radio-b`.
* Vehicle block reads `v.hud` when a vehicle provides it: `{boost, altitude, vspeed, stall,
  flaps}` (flaps → a `FLAP n%` chip next to the altitude).
* No `Math.random` in the HUD: loading tips and marker float jitter use a seeded xorshift.

## Touch controls (`G.touch`)

Shown when `G.input.isTouch` (or the desktop has no pointer lock → `ui:controlsmode {touch}`).
Left half below 42 % of the screen: floating joystick (`feedMove`; on foot full forward for 0.6 s
latches sprint). Everything not a button: drag = `feedLook`, short tap = `G.input.tap` (tap
interact). Right thumb: primary button + two arcs per context, a utility row above (beside the
slider top in aircraft), and the contextual action pill (`G.input.setActionLabel('interact',
{label, icon, visible})`). Every control tracks its own pointer (true multi-touch).

| context | controls (ids) |
|---|---|
| foot | `attack` (weapon icon), `jump`, `aim`, `sprint`, `crouch`, `weapon` (tap = next, hold = weapon wheel), `reload` (ranged only), `enterExit`, `interact` pill, util `camera emote gadget` |
| car / bike / boat | `throttle` (axis), `brake`, `handbrake`, `nitro` (when the vehicle has boost), `attack` (drive-by, shown by its label), `horn`, `radio` (hold = radio wheel), `enterExit`, util `camera lights siren` |
| bicycle | layout `bicycle`, used in the `bike` context while `G.player.vehicle.def.class === 'bicycle'` (def flags `noBoost noLights noRadio noHandbrake`): `throttle` こぐ, `brake`, `horn` ベル, `enterExit`, `attack` (drive-by, by its label), util `camera`; the HUD speed card drops the gear chip and nitro bar (`.mg-hud[data-vclass=bicycle]`) |
| tank | `attack` 砲撃, `throttle` 前進, `brake` 後退, `aim` ズーム, `special1` 機銃, `horn`, `radio`, `enterExit` |
| passenger | riding along (seat ≥ 1: taxi / bus / ferry rides, NPC-driven cars): `enterExit` 降りる (primary), `attack` (drive-by, shown by its label), `radio`, `interact` pill, util `camera`; no joystick — the whole left half is camera look |
| heli / plane | slider `lift` (heli collective, springs to 0) / throttle (plane, latched), `yawR` `yawL`, `airbrake` (plane), `attack` / `special1` / `special2` (hidden until labelled), `enterExit` — two columns above the yaw pair; util `camera radio` beside the slider top; joystick = pitch / roll |
| photo | `shutter` (attack), `camera`, `exitPhoto` |
| menu | none |

Geometry: slot `{ring: 1|2, a}` (degrees, 0 = left of the primary, 90 = above) or `{ring, a, r}`
(explicit radius, css px × scale). The idle joystick ring sits 18 px from the screen edge; no
button of any layout may intersect it or another button at 360 / 390 / 412 px, either hand
(63_ui asserts this). The action pill is driven only by `G.interaction` (interaction.js clears it
whenever nothing is offered, re-sends on every `input:context` / `player:state` change).

Round-button labels (`.lb`, e.g. 「パラシュート」 on `jump` while falling) fit their button: letter
spacing first, then the font down to 8.5 px, then a horizontal condense (scaleX ≥ 0.6); a hidden
button is refitted when shown.

Stick: `G.touch.noStick(reason)` → `release()` — reentrant token that hides (and ignores) the
movement stick while the buttons stay (button-only mini-games: fishing, dance / arm battles; the
activities HUD calls it through `mgControls({stick: false})`). A finger on the stick is released;
`release()` is idempotent. `G.touch.stickShown` → true while the stick is shown and usable (also
false in menu / photo / passenger contexts, with buttons steering, or while the HUD is hidden).

API: `layouts` (edit + `rebuild()`), `joystick {active, x, y, sprint}`, `prefs`, `visible`,
`enabled`, `context`, `clusterHeight` (css px from the bottom covered by the controls),
`setVisible(b)`, `relayout()`, `button(id)` → element, `openWeaponWheel()`, `openRadioWheel()`.
Buttons follow `G.input` labels (`input:label`: `{label, icon, visible}` per action id).
`G.ui.autoWeaponWheel = false` stops touch.js from opening the weapon wheel on the
`weaponWheel` input (for a combat module that owns it).

Settings (`G.settings`, live via `settings:change`): `leftHanded` (mirror), `touchButtonScale`
(0.75–1.35), `touchOpacity`, `steeringMode` `'joystick' | 'buttons'` (ground vehicles: ◀ ▶ buttons
replace the stick), `touchSensitivity` (look drag).

Layout coupling: touch.js writes `--mg-ctl-h` on `#ui` and emits `ui:controls {height}` when the
controls' top edge moves; anything anchored above the controls should use
`bottom: calc(var(--sab) + var(--mg-ctl-h) + N px)`.

## Radar + map (`G.minimap`, `G.ui.minimap`)

Radar: heading-up (camera), ≤ 20 Hz, map image underlay + vector roads / lots, POIs, blips (edge
clamped, height carets), GPS route, police search circle + cop cones, pursuit rim. Range follows
speed / altitude (`setRange(m)` to fix, 0 = auto). Tap the radar or press M for the full map.

The map image (`G.world.mapImage`, 2048²) is painted in the background in the real game: the job
`world:map` runs after the first drawn frame (about 2 s of work on a phone, behind the title
screen). Until then `mapImage.mgReady === false` and `mapcore.mapExtent()` returns
`{image: null, pending: true}` with the right extent: the radar draws its roads and icons on
plain dark glass and never forces the build. An explicit look at the map does:
`mapcore.finishMapImage()` (the full map calls it when it draws; ≤ 0.6 s once, usually nothing
is left). Per-frame code must not call `mapImage.mgFinish()`. Test mode (`?test=1`) builds the
image while loading, as before.

```js
const id = G.ui.minimap.addBlip({ id: 'target', entity | pos, icon: 'mission', color: '#FFD23F',
  label: 'タカハシ', edge: true, big, blink, route: true /* GPS to it */, radarOnly, mapOnly, scale });
G.ui.minimap.removeBlip(id); G.ui.minimap.getBlip(id);
G.ui.minimap.setWaypoint(x, z) / setWaypoint(null);   // emits ui:waypoint {x, z} | null; auto-clears on arrival
G.ui.minimap.setSearchArea(x, z, r) / setSearchArea(null);
G.ui.minimap.route;      // {n, length, failed, …} current GPS route (waypoint, else a route:true blip)
G.minimap.open({ focus: { x, z }, zoom: 0 | 1 | 2 | pxPerMeter, select: poiId }); close(); toggle(); G.minimap.isOpen; // getter (boolean), not a method
G.minimap.setZoom(level); G.minimap.view;  // {open, zoom, cx, cz, filter}
```

Full map: north-up; pinch / drag / wheel; category chips
(すべて 拠点 ショップ サービス 交通 観光 アクティビティ) with counts; legend; tap empty = waypoint,
tap a POI / blip = card (ここへ向かう / 目的地を解除, safehouses ファストトラベル). The card title
(`.mg-mv-ct b`, 17 px, one line) is still cut with 「…」 for long names (コンビニ ミナト24 南…).
Follow-up for the mapview.js owner: run `fitText` (listpanel.js) on it after the card is filled,
or let it wrap. Fast travel is refused while wanted, emits
`fasttravel:request {poi, x, y, z, handled}` — set `handled = true` to take over; otherwise fade →
exit vehicle → teleport in front of the door → `fasttravel:done {poi}` → fade in.

## Markers (`G.ui.marker`, `G.markers`)

```js
G.ui.marker.add({ id, pos | entity, icon = 'pin', color, label, beam, ring, radius, height = 2.4,
  distance = true, edge = true, minDist, maxDist, keepDead, priority });   // → id; replaces same id
G.ui.marker.remove(id); G.ui.marker.get(id);
G.markers.destination(pos | null, { label, color, radius, icon });  // beam + ring + pin + GPS blip
G.markers.clear(prefix?); G.markers.waypoint = false;   // hide the automatic waypoint marker
G.ui.speechBubble(entity, text, seconds = 3, { style: 'shout' | 'angry' });
G.ui.floatText(pos, text, { kind: 'damage' | 'money' | 'heal' | 'crit', color, duration, size });
G.markers.setLock(entity | null); G.markers.lockTarget;   // lock-on brackets + health bar
```

Off-screen pins clamp to the screen edge with a direction arrow, inside the free middle of the
HUD layout (below the objective card, above the bottom stack). Screen positions are written as
transforms once per frame; bubbles (8) and float texts (24) are pooled.

* Beams fade with the camera's horizontal distance to the marker (smoothstep over ~16 m past the
  ring) and are never drawn with the camera inside them; `beam: false` draws only the ring
  (default true).
* Near a marker (player closer than its `minDist`) the pin dims and its 3D label / distance hide,
  so only the context button (action pill / prompt) names the place.
* Distance text: flat distance from the player (or the vehicle they drive) to the target,
  formatted by `distText(d)` (named export: `'85m'`, `'1.2km'`) — the same numbers as the
  objective card, so a chip and the objective never disagree.
* `.occ` (covers the player): a pin that would sit on the player character moves up above the
  head; the one the player stands at (or one with no room above) gets class `occ` (opacity .16,
  label + distance hidden). An edge chip over the player slides sideways off them, else gets `occ`.
* Declutter (`.crowd`): every frame the visible pins / chips are sorted by priority (destination
  3, beam markers 2, `priority` option, else 1; nearer first) and placed in that order. A chip
  that would overlap an earlier one: edge chips slide up / down (±(height + 4) px, up to 4 tries,
  kept between the HUD's top and bottom stacks); otherwise it gets class `crowd` (opacity .5,
  label + distance hidden). Small hysteresis pads stop flicker.
* Speech bubbles never cover a marker chip: a bubble that would overlap one is lifted above it,
  else placed beside it (right, then left), else hidden for that frame. Bubble text uses
  phrase-aware, balanced wrapping.
* Speech bubbles: only the nearest two on screen are shown; when they would overlap the farther
  one stacks above the nearer. They stay inside the screen width and below the objective card,
  and all fade while a banner shows.
* Lock-on: a constant-size bracket (28–36 px, larger when close) with a dark outline and a centre
  dot, plus the health bar; projected at chest height (vehicles: centre).

## Events emitted

`ui:open {panel}`, `ui:close {panel}`, `ui:hudmode {mode}`, `hud:layout` (G.hud.stage), `ui:controls {height}`,
`ui:controlsmode {touch}`, `ui:waypoint {x, z} | null`, `ui:phoneapp`, `ui:notify {text, sub,
type, icon}` (every `G.ui.notify`), `phone:app {app}` (an app page opened), `title:shown`,
`title:closed {newGame}`, `game:new` (new game confirmed, before the world is re-entered),
`fasttravel:request`, `fasttravel:done`.
