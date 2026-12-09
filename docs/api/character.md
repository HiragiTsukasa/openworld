# Characters — `createCharacter`, `G.characters` (ARCHITECTURE §9)

Procedural, fully skinned humans built at run time from a seed: lofted torso / limbs, a sculpted
head (nose, ears, jaw) with a painted face (eyes, brows, mouth, blinking, expressions), hands with a
thumb and two finger joints, shoes, 15 hair styles, 14 hats, 37 tops / 15 bottoms / 11 shoes and
accessories (glasses, masks, bags, headphones, gloves). Each character is **one SkinnedMesh = one draw call** (shared geometry per shape and
LOD, one painted texture atlas per look), with a layered, allocation-free animator.

Files (all in `src/entities/`):

| file | contents |
| --- | --- |
| `character.js` | `createCharacter`, the `characters` system, runtime (skeleton, IK, LOD, studio) |
| `char_data.js` | catalogs (`TOPS`, `BOTTOMS`, `SHOES`, `HATS`, `HAIR_STYLES`, ...), `CHARACTER_PRESETS`, `resolveAppearance`, `presetFor` |
| `char_rig.js` | bone list, reference proportions (`profile`) |
| `char_geo.js` | geometry generator + cache (`acquireGeometry`, LOD 0 / 1 / 2) |
| `char_tex.js` | canvas atlas painter + cache (faces, garments, prints, patterns) |
| `char_anim.js` | poses (`POSES`), gait, one-shots (`ONESHOTS`), seats (`SEATS`) |

Smoke: `tools/smoke.d/45_character.mjs` (40 characters, every preset / state / one-shot / seat,
IK accuracy, LOD budgets, outfit changes, disposal, update time).

## Creating

```js
import { createCharacter, CHARACTER_PRESETS, CHARACTER_STATES } from './entities/character.js';
const ch = G.characters.create({ preset: 'police', seed: 42 });   // same as createCharacter
scene.add(ch.group);
ch.setState('walk');
// every frame (the owner drives it):
ch.group.position.copy(body);  ch.group.rotation.y = yaw;  ch.update(dt);
```

`createCharacter(opts)` options (everything optional; missing fields come from the preset + seed):

* `seed` (number), `preset` (name of `CHARACTER_PRESETS`)
* `gender` `'m'|'f'`, `age` `'young'|'adult'|'old'`, `build` `'slim'|'average'|'heavy'|'muscular'`,
  `height` (m, 1.3 – 2.3), `skin` (hex)
* `hair: {style, color}` — styles: `bald buzz short sidepart slick spiky mohawk curly afro bob long
  hime ponytail bun twintails`
* `face: {eyes, eyeColor, brows, nose, lips, beard, makeup, freckles, blush, mole}` (seeded)
* `outfit: {top, bottom, shoes, hat, glasses, mask, bag, headphones, gloves}` — each slot is
  `{type, color, color2, print}` or `null`; see `G.characters.catalog` for the type names (tops
  include tshirt, hoodie, suit, blazer, kimono, yukata, happi, dress, swimsuit, bikini, police,
  swat, soldier, medic, firefighter, chef, pilot, gakuran, sailor ...; bottoms jeans, slacks, skirt,
  pleated, robe, trunks ...). Unknown types fall back to a sensible default.
* `lod` (0 / 1 / 2: fixes the LOD; default automatic), `texSize` (256 / 512 / 1024 atlas; default
  1024 for the player preset, 512, or 256 at low quality)

The same `preset + seed` always gives the same character. `G.characters.resolveAppearance(opts)`
returns the full appearance without building anything; `getAppearance()` round-trips through
`createCharacter`.

**Presets** (`CHARACTER_PRESETS`): `player, civilian (random m/f), civilian_m, civilian_f,
civilian_rich, civilian_old, student (m/f), student_m, student_f, business (m/f), business_m,
business_f, tourist, beachgoer, night, festival, jogger, worker, clerk, chef, pilot, biker, farmer,
police, swat, soldier, medic, firefighter, gang_a, gang_b`.
`G.characters.presetFor({district, wealth, hour, biome, beach}, rngOrSeed)` picks an ambient
civilian preset (district type, wealth, time of day); `G.characters.civilianPresets` lists them.

## The character object

```js
ch.group            // Object3D: feet at the origin, facing +Z (owner sets position / rotation.y)
ch.height, ch.radius
ch.state            // current state name (also a setter)
ch.setState(name, {fade = 0.2, dir, ...params})   // cross-fade; unknown name → 'idle'
ch.setParams({speed, turn, lean, aimPitch, aimYaw, lookAt, move, seat, tumble, velocity})
ch.update(dt)
ch.playOneShot(name, {onDone, duration, dir})     // onDone is always called (unknown names too)
ch.busy, ch.oneShot                               // playing one-shot
ch.setUpper(name | null, weight = 1)              // upper-body layer over any base state
ch.recoil(strength = 1)                           // additive weapon kick
ch.setIK(limb, target | null, weight = 1)         // 'handL'|'handR'|'footL'|'footR'
ch.bone(name) → Object3D                          // anchors, see below
ch.attach(obj, boneName), ch.detach(obj)
ch.setExpression(name | null, seconds), ch.blink()
ch.setOutfit(partial), ch.setAppearance(partial), ch.getAppearance()
ch.setLOD(0 | 1 | 2 | null), ch.lod, ch.tris
ch.setVisible(v)
ch.ragdollPose(t), ch.setPoseFromRagdoll({tumble})
ch.alwaysUpdate     // true: pose even off-screen and every frame at LOD 2 (cut-scenes, photo mode)
ch.mesh, ch.skeleton, ch.lastUpdateMs              // debug
ch.dispose()        // idempotent; releases the shared geometry / atlas references
```

### Parameters (`setParams`)

* `speed` m/s — gait speed when the group is not moved by the owner. Normally the animator
  **measures the group's own motion** (position delta / dt) and fits stride + cadence to it, so
  planted feet do not slide; `speed` is the fallback for a stationary group.
* `turn` −1..1 — steering (wheel / handlebar), glide bank, turn-in-place.
* `lean` — bike lean (rad).
* `aimPitch` (+ = down) / `aimYaw` (+ = left of the body), rad — aim layers and look direction.
* `lookAt` — world `Vector3` / `Object3D` (head + neck turn, clamped), `null` to release.
* `move` — `{x, y}` or `[x, y]`: local strafe direction (+x = right, +y = forward) for strafing
  while aiming; the legs walk sideways / backwards.
* `seat` — force a seat type (see Seats).
* `tumble` 0..1 and `velocity` (world `Vector3`) — the `ragdoll` state flails and leans into the
  velocity.

### States (`CHARACTER_STATES`)

`idle walk run sprint crouch crouchWalk jump fall land climb vault swim swimIdle dive sit drive ride
punch kick aim1h aim2h shoot reload throw carry push hit stagger die lie getUp handsUp cower flee
talk phone smoke lean cheer wave point dance1 dance2 dance3 parachute glide skydive jetpack grapple
ragdoll`. Unknown names fall back to `idle`.

* Locomotion (`walk run sprint crouchWalk flee carry push`) uses a speed-matched gait with turn
  lean and strafing; `idle` adds breathing, weight shifts and turn-in-place steps.
* Upper-body states (`aim1h aim2h shoot reload carry phone smoke talk wave point throw handsUp`)
  keep the legs walking when the character moves.
* `die` falls in the direction of `setState('die', {dir})` (the direction the blow travels) and
  ends lying; `lie` is the lying pose.
* `handsUp` (surrender): upper arms raised ~50° above the shoulders, elbows bent ~55°, open hands
  ~0.3 m above the head bone and ~0.22 m out, shoulders shrugged, a nervous tremble (45_character
  checks hand height and elbow angle).

### One-shots (`G.characters.oneShots`)

`punch` (combos: alternate hands when re-triggered), `kick throw reload wave point cheer pickUp
openDoor vault getUp landRoll land jump hit hitFront hitBack hitLeft hitRight stagger die shoot
talk dance1`; any state name also plays as a one-shot. `dir` (world Vector3) sets the hit
direction; `duration` stretches the action. Weapon recoil is `recoil()`.

### Upper layers

`setUpper('aim2h' | 'aim1h' | 'carry' | 'phone' | 'talk' | 'smoke' | 'point' | 'wave' | 'handsUp',
weight)` blends an upper-body pose over whatever the base state is (walk + aim, run + carry ...);
`setUpper(null)` fades it out. Two-handed aiming holds the rifle with hand IK (stock at the right
shoulder, support hand on the barrel) and follows `aimPitch` / `aimYaw`.

### IK

`setIK('handR', target, weight)` drives a two-bone arm IK every frame; the target (world `Vector3`
or `Object3D`, followed live) is the **grip point** — `bone('handR')` lands on it (≈ 1 cm).
Feet: the target is the **sole point** — `bone('footL')` lands on it, the ankle is solved above it.
Weights fade in / out over ~0.1 s; `setIK(limb, null)` releases.

### Anchors (`bone(name)`)

`head` (centre of the head), `chest`, `back` (between the shoulder blades, facing backwards: back
packs, parachutes), `hips`, `spine`, `handR` / `handL` (grip point in the palm: +Z along the
fingers, +Y towards the thumb), `footR` / `footL` (on the sole, 5 cm in front of the ankle), `root` (=
`group`), or any rig bone name. Anchors cancel the rig scale, so attached props keep their size.

### Seats (`drive`, `ride`, `sit`)

Seated states keep the **origin at floor level under the seat**: the vehicle module parents
`ch.group` to the model and puts it at `seat.pos` (`vehicle.enter`). The seat type is detected
from the vehicle the group is parented to (`G.vehicles.list[i].model.group`): `car truck bus kart
passenger heli plane boat tank` (sitting; feet planted on the floor by leg IK, hands on the
wheel / yoke / cyclic) and `motorcycle bike scooter bicycle jetski horse` (riding; hands on the
bars, feet on pegs or pedalling at the vehicle's speed). For two-wheelers the seat point is 0.3 m
under the saddle, as `vehicles/models_road.js` builds them. Override with `setParams({seat})`
(e.g. a park bench: `setState('sit', {seat: 'sit'})` with the group on the ground in front of it).

Gadget rides (`SEATS` entries with a `pose`; the origin stays on the ground / deck under the feet,
ridden through `setState('ride', {seat})`, cleared with `setParams({seat: null})` so the override
never leaks into the next vehicle):

| seat | pose | params |
|---|---|---|
| `skate` | rocket roller skates: speed-skater stroke (each foot pushes out sideways and back, then lifts back under the hips), crouched torso, alternating arm swing; the stride follows the measured speed and turns into long glides at top speed | `lean` 1 = boost tuck (lower, arms behind the back), `turn` = carve |
| `hoverboard` | sideways surf stance (left foot forward along the deck, knees soft), upper body turned back to the travel direction, arms out for balance | `lean` 0..1 = air / boost tuck, `turn` |
| `dronePilot` | standing, both thumbs on a controller held at the belly, head down to its screen | — |

`sbx_gd_move.js` rides `skate` on the ground (`jump` / `fall` in the air) and `hoverboard` all the
time; `sbx_gd_drone.js` rides `dronePilot` and parents a small controller prop to the group.

### Expressions

`setExpression('neutral' | 'smile' | 'shout' | 'angry' | 'pain' | 'dead', seconds)`; without a
manual expression the animator picks one from the state (open mouth while fleeing, effort when
cowering / fighting, smiles while cheering / dancing / waving, pain while dying, closed eyes when
lying dead). Automatic blinking; `talk` / `phone` animate the mouth.

## LOD and performance

| LOD | triangles (avg / max over all presets) | details |
| --- | --- | --- |
| 0 | ~2.57k / ~2.9k | face decals, fingers, collars, glasses, full hair |
| 1 | ~0.74k / ~0.97k | simplified hands, no face decals |
| 2 | ~0.34k / ~0.48k | no hands, coarse limbs; pose updated every 3rd frame |

Automatic LOD uses the distance to `G.camera` (0 → 1 at 16 m, → 2 at 42 m, with hysteresis; the
player preset 30 / 70 m). Characters that were not rendered for 3 frames are posed only every 12th
frame; `setVisible(false)` skips posing. Geometry is shared per (shape, LOD) (refcounted, 24 idle
kept), atlases per look (refcounted, 6 idle kept); one material per atlas.
Pose update: ~0.02 ms per character (smoke: 40 characters, mixed states, headless Chromium).

`G.characters.stats()` → `{live, geometry:{entries, refs, idle}, atlas:{entries, refs, idle,
painted, paintMs}, poses, skipped, avgMs}`.

## Debug

* `G.debug.charStudio({chars:[{preset, seed, x, y, z, yaw, state, t, walk, strafe, reset, oneShot,
  oneShotT, lod, params, appearance, expression, upper, parent}], vehicles:[{id, x, y, z, yaw,
  riders:[{preset, seed, seat, state, speed}]}], cam:{pos, target, fov}, ground, bg, ui})` — renders
  an isolated studio scene (line-ups, animation sheets, seated riders in real vehicle models)
  through `G.renderer.setOverride`; `G.debug.charStudioClear()` restores the game view.
* `G.debug.charFootSlide({speed, seconds, turn, strafe, preset})` → `{maxSlide, meanSlide,
  stances, minY}`: planted-foot drift per stance (walk / run / sprint ≈ 1.5 cm, turning / strafing
  ≈ 3 cm).
