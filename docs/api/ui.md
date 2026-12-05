# UI — API notes (`G.ui` 24, `G.hud` 25, `G.touch` 26, `G.minimap` 27, `G.markers` 29.5)

Source JSDoc is the ground truth for signatures. Smoke coverage: `tools/smoke.d/63_ui.mjs`
(API completeness, confirm / wheel / hint / loading, toast budget, banners, money count-up,
wanted stars, real CDP multi-touch: joystick + look + jump at once, tap-to-interact, hold weapon
button → wheel slide-select, action pill, car throttle / steering modes, left-handed mirror, heli
lift slider, full map tap → waypoint + card, pinch zoom, GPS route, every HUD mode).

| file | role |
|---|---|
| `src/ui/theme.js` | system `ui`: `#ui` root, layers, design tokens (CSS vars), components (`G.ui.c`), `icon()` |
| `src/ui/icons.js` | 120+ inline SVG icons (24×24, stroke `currentColor`), `ICON_GROUPS`, `weaponIcon(id)`, `drawIcon(ctx, …)` |
| `src/ui/panels.js` | panels (`registerPanel` / `openPanel` / `closePanel`), `listPanel`, `dialog`, `confirm`, `wheel`, phone app registry |
| `src/ui/hud.js` | system `hud`: radar slot, vitals, money, wanted, clock, weapon, vehicle / aircraft gauges, objective, toasts, banners, prompt, subtitles, crosshair, hit / damage FX, fade, loading, key hints (desktop) |
| `src/ui/touch.js` | system `touch`: per-context on-screen controls (portrait), floating joystick, wheels |
| `src/ui/minimap.js` | system `minimap`: heading-up radar canvas + `G.ui.minimap` blip API |
| `src/ui/mapcore.js` | shared blip / waypoint / search-area / GPS-route store + vector drawing (roads, lots, route, badges) |
| `src/ui/mapview.js` | panel `'map'`: north-up full map (pinch / pan / wheel zoom, filters, legend, POI card, fast travel) |
| `src/ui/poi.js` | `POI_TYPES` (icon / colour / JP label / category / priority for every world POI type), `POI_CATEGORIES`, `poiStyle(type)` |
| `src/ui/markers.js` | system `markers`: screen pins with edge arrows, 3D beams + rings, speech bubbles, floating text, lock-on brackets |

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
* `listPanel({title, sub, icon, items, tabs, onTab, grid, empty, closeOnSelect, onClose})` →
  `{close(), setItems(items)}` — shops / menus.
* `dialog({title, speaker, text, icon, choices:[{label, sub, icon, action, style}]})` →
  `Promise<index>` (typewriter text, tap to complete). `confirm(text | {title, text, ok, cancel,
  danger, icon})` → `Promise<boolean>`. Never `window.confirm`. Tests: `G.ui.activeDialog.choose(i)`.
* `wheel({title, items:[{id, label, icon, sub, badge, disabled}], current, onSelect(id, item),
  onCancel, slowmo = true})` → `{close(), select(id)}`. Radial picker: slide the opening finger
  and release, or tap; centre / backdrop cancels; keys 1–9 on desktop. Game runs at 25 % while
  open. Labels collapse into the centre read-out when items get dense. `G.ui.activeWheel`.
* `registerPhoneApp({id, name, icon, order, render(container), onOpen, onClose, badge})`.

## HUD (`G.ui` methods from hud.js)

| call | notes |
|---|---|
| `notify(text, {icon, type, duration = 3.5, sub, sound})` | toast; type `info good bad money hint`. Shown 1–4 at a time (fits the space between objective and controls; returned to the queue if room shrinks), queue max 8, held while a banner or panel covers the HUD. `icon: 'radio'` → radio popup |
| `banner(title, sub, {style, duration = 3, kicker})` | style `area mission pass fail down busted`; feed steps aside while shown |
| `objective(text \| null, {sub})` | card under the radar; shows in full for 9 s, then folds to a one-line strip (sub as a yellow chip, tap to unfold). Changing only `sub` (countdowns) updates in place without the flash |
| `prompt(text \| null, {icon, key = 'E'})` | interaction prompt above the controls (touch: hidden while the action pill shows) |
| `subtitle(text \| null, {speaker, duration})` | dialogue line above the controls / prompt |
| `hint(id, text, opts)` → bool | one-time tutorial toast |
| `loading({title, text, progress} \| false)` → `{set(p, text), hide()}` | full-screen loader with rotating `G.ui.tips` |
| `setHudMode(mode)` / `hudMode` | `foot vehicle aircraft boat cinematic photo hidden`; emits `ui:hudmode {mode}` (hud also switches automatically from the input context) |
| `fade(toBlack, s = 0.5)` → Promise / `faded` | instant in test mode |
| `fx.hitMarker(kill)`, `fx.damageArc(dir)` (direction the damage travelled), `fx.moneyDelta(n)` | normally event driven |

`G.hud`: `root`, `radarSlot` (minimap mounts its canvas here), `minimapCanvas`, `visible`,
`setVisible(b)`, `refresh()`, `relayout()`. Driven by events: `money:change wanted:change
weapon:change weapon:fire damage death player:hurt radio:change time:hour weather:change
input:context game:pause game:new ui:controls renderer:resize`. Vitals / speed / altitude are read
from `G.player` / vehicle at 8 Hz; only changed values touch the DOM (transforms, no layout reads
per frame). Desktop shows a key-hint strip per context (dims after 14 s).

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
| tank | `attack` 砲撃, `throttle` 前進, `brake` 後退, `aim` ズーム, `special1` 機銃, `horn`, `radio`, `enterExit` |
| heli / plane | slider `lift` (heli collective, springs to 0) / throttle (plane, latched), `yawR` `yawL`, `airbrake` (plane), `attack` / `special1` (hidden until labelled), `enterExit`, util `camera radio`; joystick = pitch / roll |
| photo | `shutter` (attack), `camera`, `exitPhoto` |
| menu | none |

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

```js
const id = G.ui.minimap.addBlip({ id: 'target', entity | pos, icon: 'mission', color: '#FFD23F',
  label: 'タカハシ', edge: true, big, blink, route: true /* GPS to it */, radarOnly, mapOnly, scale });
G.ui.minimap.removeBlip(id); G.ui.minimap.getBlip(id);
G.ui.minimap.setWaypoint(x, z) / setWaypoint(null);   // emits ui:waypoint {x, z} | null; auto-clears on arrival
G.ui.minimap.setSearchArea(x, z, r) / setSearchArea(null);
G.ui.minimap.route;      // {n, length, failed, …} current GPS route (waypoint, else a route:true blip)
G.minimap.open({ focus: { x, z }, zoom: 0 | 1 | 2 | pxPerMeter, select: poiId }); close(); toggle(); isOpen();
G.minimap.setZoom(level); G.minimap.view;  // {open, zoom, cx, cz, filter}
```

Full map: north-up; pinch / drag / wheel; category chips
(すべて 拠点 ショップ サービス 交通 観光 アクティビティ) with counts; legend; tap empty = waypoint,
tap a POI / blip = card (ここへ向かう / 目的地を解除, safehouses ファストトラベル). Fast travel is refused while wanted, emits
`fasttravel:request {poi, x, y, z, handled}` — set `handled = true` to take over; otherwise fade →
exit vehicle → teleport in front of the door → `fasttravel:done {poi}` → fade in.

## Markers (`G.ui.marker`, `G.markers`)

```js
G.ui.marker.add({ id, pos | entity, icon = 'pin', color, label, beam, ring, radius, height = 2.4,
  distance = true, edge = true, minDist, maxDist, keepDead });   // → id; replaces same id
G.ui.marker.remove(id); G.ui.marker.get(id);
G.markers.destination(pos | null, { label, color, radius, icon });  // beam + ring + pin + GPS blip
G.markers.clear(prefix?); G.markers.waypoint = false;   // hide the automatic waypoint marker
G.ui.speechBubble(entity, text, seconds = 3, { style: 'shout' | 'angry' });
G.ui.floatText(pos, text, { kind: 'damage' | 'money' | 'heal' | 'crit', color, duration, size });
G.markers.setLock(entity | null); G.markers.lockTarget;   // lock-on brackets + health bar
```

Off-screen pins clamp to the screen edge (above the controls) with a direction arrow. Screen
positions are written as transforms once per frame; bubbles (8) and float texts (24) are pooled.

## Events emitted

`ui:open {panel}`, `ui:close {panel}`, `ui:hudmode {mode}`, `ui:controls {height}`,
`ui:controlsmode {touch}`, `ui:waypoint {x, z} | null`, `ui:phoneapp`, `fasttravel:request`,
`fasttravel:done`.
