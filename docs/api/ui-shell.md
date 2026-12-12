# UI shell — touch + menus API additions (`G.touch`, `G.menus`, list panel, phone)

Additions on top of [ui.md](ui.md) (which documents the base systems). Files: `src/ui/touch.js`,
`src/ui/menus.js`, `src/ui/listpanel.js`, `src/ui/phone.js`, `src/ui/phoneapps.js`,
`src/gameplay/photomode.js`, `src/gameplay/gadgets.js`. Smoke: `64_menus`, `89_photo_toys`.
Shots: `tools/shot.d/touch_npc.mjs` (`--touch 1`).

## Touch visibility (`G.touch`)

Two channels decide whether the on-screen controls are drawn; both must allow it.

| member | meaning |
|---|---|
| `hide(reason) → release()` | reentrant hide token. Any number may be held; the controls come back when the last one is released. `release` is idempotent. Held buttons / joystick are released when hiding. |
| `setVisible(bool)` | legacy save / restore channel (`was = visible; setVisible(false); … setVisible(was)`), kept for cutscene callers. Independent of the tokens, so nesting both is safe. |
| `visible` | state of the `setVisible` channel only (not the tokens) — what save / restore callers read. |
| `shown` | effective: touch UI on, no token, `setVisible` channel on, HUD not hidden (`ui:hudmode`), context has a layout. |
| `hiddenBy` | reasons of the active tokens (+ `'setVisible'`). |

Built-in holders: `'down'` — held from `player:state` dead / busted (ダウン / 確保 screens) until
`player:respawn` (also re-synced on `debug:resetState`); `'photo'` — photo mode (`G.photo.enter`
→ `exit`). New code should use `hide()`; `act_stunt.js` / `pho_replay.js` still use `setVisible`.

`clusterHeight` is 0 while hidden by the HUD mode as well (anchors drop to the frame bottom).

## Layout changes

* `special2` (`特殊`, coral, hidden until labelled): ground vehicles (util slot 3) and aircraft
  (left column, top row above `attack`). Shown when the controller labels it — UFO ステルス (cloak), jet afterburner.
  Visible util buttons are packed side by side, so a hidden one leaves no gap.
* There is no `photo` layout: the `photo` and `menu` contexts show no controls (photo mode has its
  own UI in pho_ui.js).
* Plane throttle slider: the thumb tracks the effective throttle (`G.input.throttle`, falling
  back to `telemetry.throttle`) when something else drives it (keys, `G.input.simulate` axis);
  the latched touch value is unchanged until the slider is dragged again.
* Small buttons always carry a short Japanese label under the icon (武器, しゃがむ, ガジェット,
  エモート, 視点 …; 8 px, weight 800). The joystick base is an outlined ring (2 px light border,
  dark radial backdrop, dashed inner ring) so it reads over bright daytime ground.
* Release QA (rel-touch): bicycle layout (こぐ / ブレーキ / ベル / 降りる / 視点); ring-2 angles
  13–89° and the aircraft two-column cluster keep every button clear of the idle stick ring (ring
  edge 18 px from the screen edge); `.mg-tb` has a dark translucent base + 1 px dark outline +
  glyph / label shadows so buttons stay readable on fog and white sky (opacity slider still
  applies to the whole button).
* Gadget button: a 0.4 s hold opens the gadget wheel in every gadget state, not only on foot
  (`G.gadgets.wheelStates`: foot, jetpack, glide, skate, hoverboard, parachute).

## Pause rows (`G.menus.addPauseRow`)

```js
const remove = G.menus.addPauseRow({
  id: 'photo', icon: 'camera', label: 'フォトモード', sub: '時間を止めて撮影する', // sub: string | () => string
  order: 22,            // built-ins: resume 10, map 20, settings 30, save 40, title 50
  when: () => !G.photo.active, // evaluated each time the pause menu opens
  closePause: true,     // default: resume before action runs
  cls: undefined,       // optional style: 'danger' = coral destructive row (see below)
  action: ({ node, id }) => G.photo.enter(),
});
```

Styles: the default row is the cyan icon tile. `cls: 'danger'` marks a destructive row (coral
`--mg-coral` #FF3D71 icon, faint coral tile and border, pale coral label, coral border when
pressed); it is used by the mission `mission_abort` row (「ミッションを中断」). Use it only for
rows that throw away progress; the row still asks its own confirm.

Fit: with all 7 rows (resume, mission abort, map, photo, settings, save, title) the menu fits a
360×640 viewport. Under 700 px height a compact layout applies (rows ≥ 52 px tall, 38 px icon
tiles, smaller title and chips), so every row stays a ≥ 44 px touch target (64_menus checks every
row's rect is inside the viewport at 360×640).

`removePauseRow(id)`, `pauseRows` (sorted ids). Rows are rebuilt live if the pause menu is open.
Rows get `data-act=<id>` like the built-ins. Errors in `when` / `sub` / `action` are caught.
Photo mode registers its row this way (no HTML injection on `game:pause`).

## サンドボックス使用 badge

`sandboxBadgeHTML()` and `SANDBOX_BADGE_CSS` (named exports of menus.js; class `mg-sbx-badge`,
`data-badge="sandbox"`). Shown on the title つづきから card and in the phone セーブ app whenever
`G.sandbox.used`. The badge marks the save; it never blocks anything.

## Text fit (listpanel.js exports, used by phone.js)

* `fitText(node, minPx, wrap)` — shrinks the font size step by step until `scrollWidth ≤
  clientWidth`, stopping at `minPx`; with `wrap` it then allows a two-line clamp (`mg-fit-wrap`).
* `fitAll(root, selector, minPx, wrap)` — runs `fitText` on every match now, or on the next frame
  if the root is not laid out yet.
* Applied to: list panel title (14 px, wrap) and row labels (12.5 px, wrap); phone home app names
  (9 px); phone page titles (13 px). Locked list rows use an icon-only lock chip so the price column
  keeps its width.
* Horizontal tab rows (`.mg-tabs`) inside panels get a scroll cue: a fading mask on the side
  that has more tabs (`mg-more-r` / `mg-more-l`), updated on scroll and at 4 Hz while a panel is open;
  `theme.tabs()` also keeps the classes current itself (scroll + ResizeObserver) and theme.js
  carries the mask CSS, so every tab row shows the cue.

Smoke `64_menus` asserts `scrollWidth ≤ clientWidth` for phone home names and list panel
title / labels at 390 px.
