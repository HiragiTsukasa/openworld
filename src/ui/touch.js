// MUGEN CITY — on-screen controls for portrait play (G.touch, ARCHITECTURE §4).
//
// * Left thumb: floating joystick (appears where the finger lands, follows past the rim) →
//   G.input.feedMove. Ground vehicles: the stick also feeds throttle / brake past a vertical dead
//   band, or two steering buttons replace it (setting `steeringMode: 'buttons'`). Full forward
//   for 0.6 s on foot latches sprint.
// * Right thumb: buttons on two arcs around a primary button (per input context), a contextual
//   action pill (interact; label / icon / visibility from G.input.setActionLabel) and a small
//   utility row above the cluster (beside the slider top in aircraft). Aircraft: throttle (plane, latched) / collective (heli, spring) slider +
//   rudder buttons. Hold the weapon / radio button to open the weapon / radio wheel.
// * Everything else on the canvas: drag = camera look, short tap = G.input.tap (tap-interact).
// Each control tracks its own pointerId (multi-touch safe). Settings: `leftHanded`,
// `touchButtonScale`, `touchOpacity`, `steeringMode`, `touchSensitivity`. On desktop the buttons
// are hidden (hud.js shows the key-hint strip). See docs/api/ui.md.

import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { ui, el, icon, esc, injectCSS, weaponIcon } from './theme.js';

const SIZE = { xl: 80, lg: 62, md: 52, sm: 46 };
const ICON_PX = { xl: 34, lg: 27, md: 23, sm: 21 };
const JOY_R = 52; // stick travel radius (css px, scaled)
const JOY_EDGE = 18; // idle ring: gap between the screen edge and the ring (css px)
const DEAD = 0.12;
const HOLD_MS = 320;

/** setting keys (G.settings) and their defaults */
export const TOUCH_SETTINGS = {
  leftHanded: false,
  touchButtonScale: 1,
  touchOpacity: 0.85,
  steeringMode: 'joystick',
  touchSensitivity: 1,
};

// ------------------------------------------------------------------------------------------------
// Layouts. Slots: p = primary (corner), {ring: 1|2, a: degrees (0 = left of the primary, 90 =
// above), r: optional explicit radius (css px, scaled)}, util: i (row above the cluster, below the
// action pill; beside the slider in aircraft), pill (contextual action), slider (aircraft).
// Button kinds: btn (G.input button), axis + value (G.input.feedAxis while held), hold (tap = btn,
// hold = wheel 'weapon' | 'radio'). `when` = dynamic default visibility.
// ------------------------------------------------------------------------------------------------

const PILL = { id: 'interact', btn: 'interact', label: '調べる', icon: 'interact', slot: 'pill', hidden: true };

const FOOT = [
  { id: 'attack', btn: 'attack', label: '攻撃', icon: 'attack', size: 'xl', slot: 'p', tone: 'coral', weaponIcon: true },
  { id: 'jump', btn: 'jump', label: 'ジャンプ', icon: 'jump', size: 'lg', ring: 1, a: 4 },
  { id: 'aim', btn: 'aim', label: '構える', icon: 'aim', size: 'md', ring: 1, a: 48 },
  { id: 'sprint', btn: 'sprint', label: 'ダッシュ', icon: 'sprint', size: 'md', ring: 1, a: 90 },
  { id: 'crouch', btn: 'crouch', label: 'しゃがむ', icon: 'crouch', size: 'sm', ring: 2, a: 13 },
  { id: 'weapon', btn: 'weaponNext', wheel: 'weapon', label: '武器', icon: 'weapon', size: 'sm', ring: 2, a: 38, weaponIcon: true },
  { id: 'reload', btn: 'reload', label: 'リロード', icon: 'reload', size: 'sm', ring: 2, a: 63, when: 'ranged' },
  { id: 'enterExit', btn: 'enterExit', label: '乗る', icon: 'car_enter', size: 'md', ring: 2, a: 89, hidden: true, tone: 'cyan' },
  PILL,
  { id: 'camera', btn: 'camera', label: '視点', icon: 'camera', size: 'sm', util: 0 },
  { id: 'emote', btn: 'emote', label: 'エモート', icon: 'emote', size: 'sm', util: 1 },
  { id: 'gadget', btn: 'gadget', label: 'ガジェット', icon: 'gadget', size: 'sm', util: 2 },
];

const GROUND = (o) => [
  { id: 'throttle', axis: 'throttle', value: 1, label: o.gas || 'アクセル', icon: 'gas', size: 'xl', slot: 'p', tone: 'cyan' },
  { id: 'brake', axis: 'brake', value: 1, label: o.brake || 'ブレーキ', icon: 'brake', size: 'lg', ring: 1, a: 4 },
  { id: 'handbrake', btn: 'handbrake', label: 'ドリフト', icon: 'handbrake', size: 'md', ring: 1, a: 50, hidden: !!o.noHandbrake },
  { id: 'nitro', btn: 'sprint', label: 'ニトロ', icon: 'nitro', size: 'md', ring: 1, a: 90, tone: 'coral', when: 'nitro' },
  { id: 'attack', btn: 'attack', label: '撃つ', icon: 'aim', size: 'md', ring: 2, a: 14, hidden: true, tone: 'coral' },
  { id: 'horn', btn: 'horn', label: 'ホーン', icon: 'horn', size: 'sm', ring: 2, a: 39 },
  { id: 'radio', btn: 'radio', wheel: 'radio', label: 'ラジオ', icon: 'radio', size: 'sm', ring: 2, a: 64 },
  { id: 'enterExit', btn: 'enterExit', label: '降りる', icon: 'exit', size: 'md', ring: 2, a: 89 },
  PILL,
  { id: 'camera', btn: 'camera', label: '視点', icon: 'camera', size: 'sm', util: 0 },
  { id: 'lights', btn: 'lights', label: 'ライト', icon: 'lights', size: 'sm', util: 1, hidden: !!o.noLights },
  { id: 'siren', btn: 'special1', label: 'サイレン', icon: 'siren', size: 'sm', util: 2, when: 'siren' },
  // vehicle-specific second action (hover boost …): hidden until the controller labels special2
  { id: 'special2', btn: 'special2', label: '特殊', icon: 'bolt', size: 'sm', util: 3, hidden: true, tone: 'coral' },
];

// bicycle (class 'bicycle', input context 'bike'): pedal, brake, bell, get off — no nitro, drift,
// radio or lights (vehicle flags noBoost / noHandbrake / noRadio / noLights)
const BICYCLE = [
  { id: 'throttle', axis: 'throttle', value: 1, label: 'こぐ', icon: 'bike', size: 'xl', slot: 'p', tone: 'cyan' },
  { id: 'brake', axis: 'brake', value: 1, label: 'ブレーキ', icon: 'brake', size: 'lg', ring: 1, a: 4 },
  { id: 'horn', btn: 'horn', label: 'ベル', icon: 'bell', size: 'md', ring: 1, a: 50 },
  { id: 'enterExit', btn: 'enterExit', label: '降りる', icon: 'exit', size: 'md', ring: 1, a: 92 },
  { id: 'attack', btn: 'attack', label: '撃つ', icon: 'aim', size: 'md', ring: 2, a: 40, hidden: true, tone: 'coral' },
  PILL,
  { id: 'camera', btn: 'camera', label: '視点', icon: 'camera', size: 'sm', util: 0 },
];

// riding along (taxi / bus / ferry, passenger seats): no pedals — look around, drive-by, get out
const PASSENGER = [
  { id: 'enterExit', btn: 'enterExit', label: '降りる', icon: 'exit', size: 'xl', slot: 'p' },
  { id: 'attack', btn: 'attack', label: '撃つ', icon: 'aim', size: 'lg', ring: 1, a: 4, hidden: true, tone: 'coral' },
  { id: 'radio', btn: 'radio', wheel: 'radio', label: 'ラジオ', icon: 'radio', size: 'md', ring: 1, a: 50 },
  PILL,
  { id: 'camera', btn: 'camera', label: '視点', icon: 'camera', size: 'sm', util: 0 },
];

const TANK = [
  { id: 'attack', btn: 'attack', label: '砲撃', icon: 'target', size: 'xl', slot: 'p', tone: 'coral' },
  { id: 'throttle', axis: 'throttle', value: 1, label: '前進', icon: 'gas', size: 'lg', ring: 1, a: 4, tone: 'cyan' },
  { id: 'brake', axis: 'brake', value: 1, label: '後退', icon: 'brake', size: 'md', ring: 1, a: 50 },
  { id: 'aim', btn: 'aim', label: 'ズーム', icon: 'zoom_in', size: 'md', ring: 1, a: 90 },
  { id: 'special1', btn: 'special1', label: '機銃', icon: 'w_minigun', size: 'md', ring: 2, a: 14 },
  { id: 'horn', btn: 'horn', label: 'ホーン', icon: 'horn', size: 'sm', ring: 2, a: 40 },
  { id: 'radio', btn: 'radio', wheel: 'radio', label: 'ラジオ', icon: 'radio', size: 'sm', ring: 2, a: 64 },
  { id: 'enterExit', btn: 'enterExit', label: '降りる', icon: 'exit', size: 'md', ring: 2, a: 89 },
  PILL,
  { id: 'camera', btn: 'camera', label: '視点', icon: 'camera', size: 'sm', util: 0 },
];

const AIR = (plane) => [
  { id: 'lift', slot: 'slider', axis: plane ? 'throttle' : 'lift', spring: !plane, label: plane ? 'スロットル' : '高度' },
  { id: 'yawR', axis: 'yaw', value: 1, label: '右旋回', icon: 'yaw_right', size: 'md', slot: 'p' },
  { id: 'yawL', axis: 'yaw', value: -1, label: '左旋回', icon: 'yaw_left', size: 'md', ring: 1, a: 0 },
  // two columns above the yaw pair (explicit radius r): clear of the stick ring and the slider
  { id: 'attack', btn: 'attack', label: '攻撃', icon: 'target', size: 'lg', ring: 1, a: 90, r: 74, hidden: true, tone: 'coral' },
  plane
    ? { id: 'airbrake', axis: 'brake', value: 1, label: 'ブレーキ', icon: 'brake', size: 'md', ring: 2, a: 42, r: 105 }
    : { id: 'special1', btn: 'special1', label: '特殊', icon: 'bolt', size: 'md', ring: 2, a: 42, r: 105, hidden: true },
  { id: 'enterExit', btn: 'enterExit', label: '降りる', icon: 'exit', size: 'md', ring: 2, a: 60, r: 157 },
  // UFO cloak / jet afterburner: hidden until the controller labels special2
  { id: 'special2', btn: 'special2', label: '特殊', icon: 'bolt', size: 'sm', ring: 2, a: 90, r: 136, hidden: true, tone: 'coral' },
  PILL,
  { id: 'camera', btn: 'camera', label: '視点', icon: 'camera', size: 'sm', util: 0 },
  { id: 'radio', btn: 'radio', wheel: 'radio', label: 'ラジオ', icon: 'radio', size: 'sm', util: 1 },
  plane ? { id: 'special1', btn: 'special1', label: '特殊', icon: 'bolt', size: 'sm', util: 2, hidden: true } : null,
].filter(Boolean);

const LAYOUTS = {
  foot: FOOT,
  car: GROUND({}),
  bike: GROUND({ noLights: false }),
  bicycle: BICYCLE,
  boat: GROUND({ brake: '後退', noHandbrake: true }),
  tank: TANK,
  passenger: PASSENGER,
  heli: AIR(false),
  plane: AIR(true),
  // 'photo' and 'menu' contexts show no controls (photo mode draws its own UI)
  menu: [],
};

const STEER_CTX = { car: 1, bike: 1, boat: 1, tank: 1, bicycle: 1 };

/** layout set for an input context: the 'bike' context on a bicycle uses the reduced cluster */
function layoutKey(context) {
  if (context === 'bike') {
    const v = G.player && G.player.vehicle;
    const d = v && v.def;
    if (d && (d.class === 'bicycle' || (d.flags && d.flags.noBoost && d.flags.noRadio && d.flags.noLights))) return 'bicycle';
  }
  return context;
}

const CSS = `
.mg-controls{position:absolute;inset:0;pointer-events:none;--o:.85}
#ui.mg-desktop .mg-controls{display:none}
.mg-controls.mg-off,.mg-controls.ctx-menu{opacity:0;visibility:hidden}
.mg-controls.mg-off *{pointer-events:none!important}
.mg-ctl-set{position:absolute;inset:0;pointer-events:none}
.mg-tb{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:0;margin:0;border-radius:50%;
  color:#fff;font:800 9.5px/1 var(--mg-font);pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;
  -webkit-tap-highlight-color:transparent;outline:none;opacity:var(--o);
  background:radial-gradient(120% 120% at 30% 18%,rgba(255,255,255,.2),rgba(16,19,32,.5) 58%,rgba(8,10,18,.62)),rgba(10,14,24,.35);
  border:1.5px solid rgba(255,255,255,.3);box-shadow:0 0 0 1px rgba(0,0,0,.42),0 6px 18px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.18);
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);transition:transform .08s ease-out,border-color .12s,box-shadow .12s,opacity .15s;
  animation:mg-tb-in .2s ease-out}
@keyframes mg-tb-in{from{transform:scale(.6);opacity:0}to{transform:scale(1);opacity:var(--o)}}
.mg-tb .mg-icon{filter:drop-shadow(0 0 1px rgba(0,0,0,.75)) drop-shadow(0 1px 2px rgba(0,0,0,.6));flex:none}
.mg-tb .lb{max-width:92%;overflow:hidden;white-space:nowrap;letter-spacing:.02em;text-shadow:0 0 2px rgba(0,0,0,.9),0 1px 2px rgba(0,0,0,.9)}
.mg-tb.xl .lb{font-size:11px}.mg-tb.lg .lb{font-size:10px}.mg-tb.sm{gap:1px}.mg-tb.sm .lb{font-size:8px;letter-spacing:0;max-width:96%;font-weight:800}
.mg-tb.coral{border-color:rgba(255,61,113,.75);background:radial-gradient(120% 120% at 30% 18%,rgba(255,140,165,.4),rgba(92,14,40,.55) 58%,rgba(40,6,18,.66)),rgba(24,6,14,.35)}
.mg-tb.cyan{border-color:rgba(45,226,230,.7);background:radial-gradient(120% 120% at 30% 18%,rgba(150,250,252,.34),rgba(10,70,80,.52) 58%,rgba(4,26,32,.66)),rgba(4,18,24,.35)}
.mg-tb.down{transform:scale(.9);opacity:1;border-color:var(--mg-cyan);box-shadow:0 0 0 3px rgba(45,226,230,.22),0 0 24px rgba(45,226,230,.55);
  background:radial-gradient(120% 120% at 30% 18%,rgba(160,252,255,.55),rgba(14,90,104,.62) 62%)}
.mg-tb.coral.down{border-color:#FF3D71;box-shadow:0 0 0 3px rgba(255,61,113,.25),0 0 26px rgba(255,61,113,.6);
  background:radial-gradient(120% 120% at 30% 18%,rgba(255,170,190,.6),rgba(130,20,55,.66) 62%)}
.mg-tb.disabled{opacity:.3}
.mg-tb.latched{border-color:#FFD23F;box-shadow:0 0 18px rgba(255,210,63,.5)}
.mg-tb>.rp{position:absolute;inset:-3px;border-radius:inherit;border:2px solid var(--mg-cyan);opacity:0;pointer-events:none}
.mg-tb.coral>.rp{border-color:var(--mg-coral)}
.mg-tb.pill{flex-direction:row;gap:9px;border-radius:28px;padding:0 18px 0 6px;height:52px;max-width:62vw;justify-content:flex-start;opacity:1;
  border-color:rgba(45,226,230,.85);background:linear-gradient(180deg,rgba(18,40,52,.92),rgba(8,18,28,.9));box-shadow:0 8px 24px rgba(0,0,0,.45),0 0 18px rgba(45,226,230,.35)}
.mg-tb.pill .ic{flex:none;width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--mg-cyan);color:#04181b}
.mg-tb.pill .ic .mg-icon{filter:none}
.mg-tb.pill .lb{font-size:15px;font-weight:900;max-width:none;overflow:hidden;text-overflow:ellipsis;min-width:0}
.mg-tb.pill .lb.two{white-space:normal;text-overflow:clip;line-height:1.12;word-break:auto-phrase;line-break:strict;overflow-wrap:anywhere}
.mg-tb.pill::after{content:'';position:absolute;inset:-4px;border-radius:32px;border:2px solid rgba(45,226,230,.6);animation:mg-pill-pulse 1.6s ease-out infinite;pointer-events:none}
@keyframes mg-pill-pulse{0%{transform:scale(.96);opacity:.9}100%{transform:scale(1.12,1.3);opacity:0}}
.mg-tb.pill.down{transform:scale(.95)}
.mg-joy{position:absolute;left:0;top:0;width:var(--jd);height:var(--jd);margin:calc(var(--jd) / -2) 0 0 calc(var(--jd) / -2);border-radius:50%;
  border:2px solid rgba(255,255,255,.62);background:radial-gradient(circle,rgba(8,10,20,.16) 0%,rgba(8,10,20,.26) 58%,rgba(8,10,20,.42) 100%);
  box-shadow:0 0 0 1px rgba(0,0,0,.28),inset 0 0 0 1px rgba(0,0,0,.22),0 4px 16px rgba(0,0,0,.25);
  opacity:calc(var(--o) * .82);transition:opacity .15s,border-color .15s;will-change:transform;pointer-events:none}
.mg-joy::before{content:'';position:absolute;inset:18%;border-radius:50%;border:1px dashed rgba(255,255,255,.28)}
.mg-joy.on{opacity:1;border-color:rgba(45,226,230,.75)}
.mg-joy .dir{position:absolute;inset:-2px;border-radius:50%;opacity:0;transition:opacity .12s;
  background:conic-gradient(from -35deg,rgba(45,226,230,.9) 0deg,rgba(45,226,230,0) 70deg,rgba(45,226,230,0) 290deg,rgba(45,226,230,.9) 360deg);
  -webkit-mask:radial-gradient(circle,transparent calc(50% - 5px),#000 calc(50% - 4px));mask:radial-gradient(circle,transparent calc(50% - 5px),#000 calc(50% - 4px))}
.mg-joy.on .dir{opacity:.9}
.mg-joy .tk{position:absolute;color:rgba(255,255,255,.7);filter:drop-shadow(0 1px 1px rgba(0,0,0,.6))}
.mg-joy .tk.u{left:50%;top:6px;transform:translateX(-50%)}.mg-joy .tk.d{left:50%;bottom:6px;transform:translateX(-50%) rotate(180deg)}
.mg-joy .tk.l{top:50%;left:6px;transform:translateY(-50%) rotate(-90deg)}.mg-joy .tk.r{top:50%;right:6px;transform:translateY(-50%) rotate(90deg)}
.mg-joy-knob{position:absolute;left:0;top:0;width:var(--jk);height:var(--jk);margin:calc(var(--jk) / -2) 0 0 calc(var(--jk) / -2);border-radius:50%;
  background:radial-gradient(circle at 35% 28%,rgba(255,255,255,.85),rgba(170,190,220,.42) 72%);border:1.5px solid rgba(255,255,255,.6);
  box-shadow:0 4px 14px rgba(0,0,0,.45);opacity:calc(var(--o) * .85);transition:opacity .15s,box-shadow .15s;will-change:transform;pointer-events:none}
.mg-joy-knob.on{opacity:1}
.mg-joy-knob.sprint{box-shadow:0 0 0 3px rgba(255,210,63,.55),0 0 22px rgba(255,210,63,.6)}
.mg-steer{position:absolute;display:flex;align-items:center;justify-content:center;border-radius:22px;pointer-events:auto;touch-action:none;color:#fff;opacity:var(--o);
  background:linear-gradient(180deg,rgba(30,34,52,.6),rgba(10,12,22,.62));border:1.5px solid rgba(255,255,255,.28);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  box-shadow:0 6px 18px rgba(0,0,0,.32);transition:transform .08s,border-color .12s,box-shadow .12s;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
.mg-steer.down{transform:scale(.93);border-color:var(--mg-cyan);box-shadow:0 0 22px rgba(45,226,230,.5);opacity:1}
.mg-sld{position:absolute;border-radius:34px;pointer-events:auto;touch-action:none;opacity:var(--o);
  background:linear-gradient(180deg,rgba(26,30,48,.66),rgba(8,10,18,.66));border:1.5px solid rgba(255,255,255,.26);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  box-shadow:0 6px 18px rgba(0,0,0,.32);-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
.mg-sld.on{opacity:1;border-color:rgba(45,226,230,.55)}
.mg-sld .fill{position:absolute;left:5px;right:5px;bottom:5px;top:5px;border-radius:28px;background:linear-gradient(0deg,rgba(45,226,230,.55),rgba(45,226,230,.12));
  transform-origin:50% 100%;will-change:transform}
.mg-sld.spring .fill{display:none}
.mg-sld .mid{position:absolute;left:10px;right:10px;top:50%;height:2px;margin-top:-1px;background:rgba(255,255,255,.25)}
.mg-sld:not(.spring) .mid{display:none}
.mg-sld .th{position:absolute;left:50%;top:0;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  background:radial-gradient(circle at 35% 28%,rgba(255,255,255,.9),rgba(170,200,230,.55) 75%);border:1.5px solid #fff;color:#0b1220;
  box-shadow:0 4px 14px rgba(0,0,0,.45);will-change:transform}
.mg-sld.spring:not(.on) .th{transition:transform .25s cubic-bezier(.3,1.4,.5,1)}
.mg-sld .cap{position:absolute;left:0;right:0;text-align:center;font:800 10px var(--mg-font);color:var(--mg-dim);text-shadow:0 1px 2px rgba(0,0,0,.8)}
.mg-sld .cap.t{top:-17px}.mg-sld .cap.b{bottom:-16px}
.mg-sld .val{font:800 11px var(--mg-num)}
#ui.mg-test .mg-tb,#ui.mg-test .mg-tb.pill::after{animation:none!important}
`;

// ------------------------------------------------------------------------------------------------
// state
// ------------------------------------------------------------------------------------------------

let container = null;
let joyBase = null;
let joyDir = null;
let joyKnob = null;
let canvas = null;
let frame = null;
let touchUI = false;
let visible = true; // effective: no setVisible(false) and no hide() token
let legacyHidden = false; // setVisible(false) channel
const hideTokens = new Set(); // hide(reason) tokens (death / busted screen, photo mode …)
let downRelease = null; // token held while the player is dead / busted
let hudHidden = false;
let ctxName = 'foot';
let layoutCtx = '';
/** context → {node, recs: Map<id, rec>, slider, steer: [recs]} */
const sets = new Map();
let cur = null;
const prefs = Object.assign({}, TOUCH_SETTINGS);
const geo = { W: 390, H: 844, S: 1, pcx: 0, pcy: 0, r1: 96, r2: 158, clusterH: 262, utilB: 0, pillB: 0, jr: JOY_R, sab: 0, sal: 0, sar: 0 };
const axisBtn = { throttle: 0, brake: 0, yaw: 0, lift: 0, pitch: 0, roll: 0, steer: 0 };
const axisStick = { throttle: 0, brake: 0, yaw: 0, lift: 0, pitch: 0, roll: 0, steer: 0 };
const axisSlider = { throttle: 0, brake: 0, yaw: 0, lift: 0, pitch: 0, roll: 0, steer: 0 };
const joy = { id: -1, ox: 0, oy: 0, x: 0, y: 0, active: false, sprintT: 0, sprint: false, lastRot: -999 };
const look = { id: -1, lastX: 0, lastY: 0, startX: 0, startY: 0, t0: 0, moved: 0, mouse: false };
let rect = { left: 0, top: 0, width: 390, height: 844 };
const dyn = { ranged: false, nitro: true, siren: false };

function setting(key) {
  const def = TOUCH_SETTINGS[key];
  const v = G.settings ? G.settings.get(key, def) : def;
  if (typeof def === 'number') return Number.isFinite(+v) ? +v : def;
  if (typeof def === 'boolean') return v === true;
  return v || def;
}

function readPrefs() {
  prefs.leftHanded = setting('leftHanded');
  prefs.touchButtonScale = Math.max(0.75, Math.min(1.35, setting('touchButtonScale')));
  prefs.touchOpacity = Math.max(0.3, Math.min(1, setting('touchOpacity')));
  prefs.steeringMode = setting('steeringMode') === 'buttons' ? 'buttons' : 'joystick';
  prefs.touchSensitivity = Math.max(0.3, Math.min(3, setting('touchSensitivity')));
}

function refreshRect() {
  if (frame) rect = frame.getBoundingClientRect();
}

// ------------------------------------------------------------------------------------------------
// axes
// ------------------------------------------------------------------------------------------------

function feedAxis(name) {
  const v = axisBtn[name] + axisStick[name] + axisSlider[name];
  G.input.feedAxis(name, v < -1 ? -1 : v > 1 ? 1 : v);
}

function setStickAxes(nx, ny) {
  // ground vehicles: the stick feeds throttle / brake beyond a vertical dead band
  let t = 0;
  let b = 0;
  if (STEER_CTX[ctxName] && prefs.steeringMode === 'joystick') {
    if (ny > 0.42) t = Math.min(1, (ny - 0.42) / 0.5);
    else if (ny < -0.42) b = Math.min(1, (-ny - 0.42) / 0.5);
  }
  if (t !== axisStick.throttle) {
    axisStick.throttle = t;
    feedAxis('throttle');
  }
  if (b !== axisStick.brake) {
    axisStick.brake = b;
    feedAxis('brake');
  }
}

// ------------------------------------------------------------------------------------------------
// joystick
// ------------------------------------------------------------------------------------------------

function joyHome(out) {
  const jr = geo.jr;
  // ring edge 18 px from the screen edge: keeps the idle ring clear of the far side of the cluster
  const x = prefs.leftHanded ? geo.W - (geo.sar + JOY_EDGE + jr + 10) : geo.sal + JOY_EDGE + jr + 10;
  out.x = x;
  out.y = geo.H - (geo.sab + 52 + jr + 10);
  return out;
}

const _h = { x: 0, y: 0 };
function placeJoy(bx, by, kx, ky) {
  joyBase.style.transform = 'translate3d(' + bx.toFixed(1) + 'px,' + by.toFixed(1) + 'px,0)';
  joyKnob.style.transform = 'translate3d(' + kx.toFixed(1) + 'px,' + ky.toFixed(1) + 'px,0)';
}

function setSprintLatch(on) {
  if (on === joy.sprint) return;
  joy.sprint = on;
  G.input.feedButton('sprint', on);
  if (joyKnob) joyKnob.classList.toggle('sprint', on);
  if (on) G.input.vibrate(12);
}

function resetJoy() {
  joy.id = -1;
  joy.active = false;
  joy.x = 0;
  joy.y = 0;
  joy.sprintT = 0;
  setSprintLatch(false);
  G.input.feedMove(0, 0);
  setStickAxes(0, 0);
  if (!joyBase) return;
  joyHome(_h);
  placeJoy(_h.x, _h.y, _h.x, _h.y);
  joyBase.classList.remove('on');
  joyKnob.classList.remove('on');
}

// noStick(reason) tokens: mini-games that only use buttons hide the stick while any is held
const stickTokens = new Set();

function joystickAllowed() {
  if (stickTokens.size) return false;
  if (!touchUI || !visible || hudHidden || ctxName === 'menu' || ctxName === 'photo' || ctxName === 'passenger') return false;
  if (STEER_CTX[ctxName] && prefs.steeringMode === 'buttons') return false;
  return true;
}

function inJoyZone(x, y) {
  if (y < geo.H * 0.42) return false;
  return prefs.leftHanded ? x > geo.W * 0.5 : x < geo.W * 0.5;
}

function updateJoy(x, y) {
  const R = geo.jr;
  let dx = x - joy.ox;
  let dy = y - joy.oy;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > R) {
    // drag the base along so the stick never sticks at the rim
    const k = (d - R) / d;
    joy.ox += dx * k;
    joy.oy += dy * k;
    dx = x - joy.ox;
    dy = y - joy.oy;
  }
  let nx = dx / R;
  let ny = -dy / R;
  const len = Math.sqrt(nx * nx + ny * ny);
  if (len < DEAD) {
    nx = 0;
    ny = 0;
  } else {
    const k = (len - DEAD) / (1 - DEAD) / len;
    nx *= k;
    ny *= k;
  }
  joy.x = nx;
  joy.y = ny;
  G.input.feedMove(nx, ny);
  setStickAxes(nx, ny);
  placeJoy(joy.ox, joy.oy, joy.ox + dx, joy.oy + dy);
  if (len > 0.3) {
    const rot = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI);
    if (rot !== joy.lastRot) {
      joy.lastRot = rot;
      joyDir.style.transform = 'rotate(' + rot + 'deg)';
    }
    joyDir.style.opacity = '';
  } else joyDir.style.opacity = '0';
}

// ------------------------------------------------------------------------------------------------
// buttons
// ------------------------------------------------------------------------------------------------

function ripple(rec) {
  if (G.flags.test || !rec.rp || typeof rec.rp.animate !== 'function') return;
  try {
    rec.rp.animate([{ opacity: 0.9, transform: 'scale(.85)' }, { opacity: 0, transform: 'scale(1.3)' }], { duration: 340, easing: 'ease-out' });
  } catch (_) {
    /* WAAPI unsupported */
  }
}

function openWheel(kind) {
  if (kind === 'weapon') return touch.openWeaponWheel();
  if (kind === 'radio') return touch.openRadioWheel();
  return false;
}

function pressButton(rec, e) {
  if (rec.pointer !== -1) return;
  if (rec.node.classList.contains('disabled')) return;
  const d = rec.def;
  rec.pointer = e.pointerId;
  try {
    rec.node.setPointerCapture(e.pointerId);
  } catch (_) {
    /* synthetic pointers */
  }
  rec.node.classList.add('down');
  ripple(rec);
  G.input.vibrate(8);
  if (d.axis) {
    axisBtn[d.axis] += d.value;
    feedAxis(d.axis);
  } else if (d.wheel) {
    rec.holding = false;
    rec.holdTimer = setTimeout(() => {
      rec.holdTimer = null;
      if (rec.pointer === -1) return;
      rec.holding = true;
      G.input.vibrate(14);
      openWheel(d.wheel);
    }, HOLD_MS);
  } else G.input.feedButton(d.btn, true);
}

function releaseButton(rec) {
  if (rec.pointer === -1) return;
  const d = rec.def;
  rec.pointer = -1;
  rec.node.classList.remove('down');
  if (d.axis) {
    axisBtn[d.axis] -= d.value;
    if (Math.abs(axisBtn[d.axis]) < 1e-6) axisBtn[d.axis] = 0;
    feedAxis(d.axis);
  } else if (d.wheel) {
    if (rec.holdTimer) {
      clearTimeout(rec.holdTimer);
      rec.holdTimer = null;
      G.input.press(d.btn);
    }
    rec.holding = false;
  } else G.input.feedButton(d.btn, false);
}

function releaseSet(set) {
  if (!set) return;
  set.recs.forEach(releaseButton);
  if (set.slider) releaseSlider(set.slider);
}

/** releases every control; `keepPointers` keeps the joystick / look drag of a finger still down */
function releaseAll(keepPointers) {
  sets.forEach(releaseSet);
  for (const k in axisBtn) {
    axisBtn[k] = 0;
    axisSlider[k] = 0;
    if (keepPointers !== true) axisStick[k] = 0;
    feedAxis(k);
  }
  if (keepPointers === true) return;
  if (joy.id !== -1 || joy.sprint) resetJoy();
  look.id = -1;
}

function labelOf(d) {
  return d.btn ? G.input.getActionLabel(d.btn) : null;
}

function defaultVisible(d) {
  if (d.when) return !!dyn[d.when];
  return !d.hidden;
}

function currentIcon(d, o) {
  if (o && o.icon !== undefined && o.icon !== null) return o.icon;
  if (d.weaponIcon && G.inventory && G.inventory.current) {
    const id = G.inventory.current;
    return id === 'fist' ? d.icon : weaponIcon(id, d.icon);
  }
  return d.icon;
}

/** action pill label: shrink (min 12 px), then two lines — never "…" (話を聞く「ストリートデビュー」) */
let pillRetry = null;
let pillRetryT = 0;
function fitPill(rec) {
  const lb = rec.body && rec.body.querySelector('.lb');
  if (!lb) return;
  lb.classList.remove('two');
  lb.style.fontSize = '';
  const cw = lb.clientWidth;
  if (!cw) {
    rec.fitPending = true;
    pillRetry = rec;
    return;
  }
  rec.fitPending = false;
  const sw = lb.scrollWidth;
  if (sw <= cw + 1) return;
  const f = Math.max(12, Math.floor(((15 * cw) / sw) * 2) / 2);
  lb.style.fontSize = f + 'px';
  if (lb.scrollWidth <= lb.clientWidth + 1) return;
  lb.style.fontSize = '13px';
  lb.classList.add('two');
}

/**
 * round button label (パラシュート on the jump button): tighter tracking, then a smaller font
 * (≥ 8.5 px), then a horizontal condense — never clipped. Measured on label change / show only.
 */
function fitRound(rec) {
  const lb = rec.body && rec.body.querySelector('.lb');
  if (!lb) return;
  lb.style.letterSpacing = '';
  lb.style.fontSize = '';
  lb.style.maxWidth = '';
  lb.style.transform = '';
  if (!lb.textContent) return;
  const cw = lb.clientWidth;
  if (!cw) {
    rec.fitPending = true;
    return;
  }
  rec.fitPending = false;
  if (lb.scrollWidth <= cw + 1) return;
  lb.style.letterSpacing = '0';
  let sw = lb.scrollWidth;
  if (sw <= cw + 1) return;
  const fs = parseFloat(getComputedStyle(lb).fontSize) || 10;
  const f = Math.max(Math.min(fs, 8.5), Math.floor(((fs * cw) / sw) * 2) / 2);
  if (f < fs) lb.style.fontSize = f + 'px';
  sw = lb.scrollWidth;
  if (sw <= lb.clientWidth + 1) return;
  // still too wide at the minimum size: let the box grow to the text and condense it back
  const k = lb.clientWidth / sw;
  lb.style.maxWidth = 'none';
  lb.style.transform = 'scaleX(' + Math.max(0.6, k).toFixed(3) + ')';
}

function applyLabel(rec) {
  const d = rec.def;
  if (d.slot === 'slider') return;
  const o = labelOf(d);
  const label = o && o.label !== undefined && o.label !== null ? o.label : d.label;
  const ic = currentIcon(d, o);
  const show = o && o.visible !== undefined ? o.visible !== false : defaultVisible(d);
  const enabled = o && o.enabled !== undefined ? o.enabled !== false : true;
  const key = label + '|' + ic;
  if (rec.key !== key) {
    rec.key = key;
    const px = d.slot === 'pill' ? 24 : ICON_PX[d.size] || 22;
    if (d.slot === 'pill') {
      rec.body.innerHTML = '<span class="ic">' + icon(ic, px) + '</span><span class="lb">' + esc(label || '') + '</span>';
      fitPill(rec);
    }
    else {
      rec.body.innerHTML = icon(ic, Math.round(px * Math.min(1.15, geo.S))) + '<span class="lb">' + esc(label || '') + '</span>';
      fitRound(rec);
    }
    rec.node.setAttribute('aria-label', label || d.id);
  }
  if (rec.shown !== show) {
    rec.shown = show;
    rec.node.classList.toggle('mg-hidden', !show);
    if (show && rec.fitPending) {
      if (d.slot === 'pill') fitPill(rec);
      else fitRound(rec);
    }
    if (d.slot === 'pill' && cur && cur.recs.get(d.id) === rec) syncActOn();
    if (d.util !== undefined && cur && cur.recs.get(d.id) === rec) layoutUtil(cur);
  }
  if (rec.enabled !== enabled) {
    rec.enabled = enabled;
    rec.node.classList.toggle('disabled', !enabled);
  }
  if ((!show || !enabled) && rec.pointer !== -1) releaseButton(rec);
}

/** top of the visible controls (css px above the safe-area bottom): the action pill when shown */
function ctlTop() {
  if (!cur) return 0;
  const pill = cur.recs.get('interact');
  if (pill && pill.shown) return cur.pillTop || cur.clusterH || 0;
  return cur.utilTop || cur.clusterH || 0;
}

function syncActOn() {
  const r = cur && cur.recs.get('interact');
  const on = !!(r && r.shown && touchUI && visible && ctxName !== 'menu');
  if (ui.root) ui.root.classList.toggle('mg-act-on', on);
  syncCtlHeight();
}

function makeButton(d) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'mg-tb ' + (d.slot === 'pill' ? 'pill' : d.size || 'md') + (d.tone ? ' ' + d.tone : '');
  node.dataset.id = d.id;
  const body = document.createElement('span');
  body.style.cssText = 'display:contents';
  node.appendChild(body);
  const rp = document.createElement('i');
  rp.className = 'rp';
  node.appendChild(rp);
  const rec = { def: d, node, body, rp, pointer: -1, holdTimer: null, holding: false, key: '', shown: null, enabled: null };
  node.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    pressButton(rec, e);
  });
  const up = (e) => {
    if (e.pointerId === rec.pointer) releaseButton(rec);
  };
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', up);
  node.addEventListener('lostpointercapture', up);
  node.addEventListener('contextmenu', (e) => e.preventDefault());
  return rec;
}

// ---- aircraft slider --------------------------------------------------------------------------

function makeSlider(d) {
  const node = el('div', { class: 'mg-sld' + (d.spring ? ' spring' : '') });
  const fill = el('div', { class: 'fill' });
  const mid = el('div', { class: 'mid' });
  const th = el('div', { class: 'th', html: icon(d.spring ? 'swap' : 'gas', 22) });
  if (d.spring) th.style.transform = 'rotate(90deg)';
  const capT = el('div', { class: 'cap t', text: d.spring ? '上昇' : '' });
  const capB = el('div', { class: 'cap b', text: d.spring ? '下降' : '' });
  const val = el('span', { class: 'val', text: '0%' });
  if (!d.spring) capT.appendChild(val);
  node.appendChild(fill);
  node.appendChild(mid);
  node.appendChild(th);
  node.appendChild(capT);
  node.appendChild(capB);
  const s = { def: d, node, fill, th, val, pointer: -1, value: 0, disp: -1, h: 200, top: 0, shownPct: -1 };
  node.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (s.pointer !== -1) return;
    s.pointer = e.pointerId;
    try {
      node.setPointerCapture(e.pointerId);
    } catch (_) {
      /* synthetic */
    }
    const r = node.getBoundingClientRect();
    s.top = r.top;
    s.h = r.height;
    node.classList.add('on');
    G.input.vibrate(6);
    sliderFrom(s, e.clientY);
  });
  node.addEventListener('pointermove', (e) => {
    if (e.pointerId === s.pointer) sliderFrom(s, e.clientY);
  });
  const up = (e) => {
    if (e.pointerId === s.pointer) releaseSlider(s);
  };
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', up);
  node.addEventListener('lostpointercapture', up);
  return s;
}

function sliderFrom(s, clientY) {
  const pad = 26;
  let t = 1 - (clientY - s.top - pad) / Math.max(1, s.h - pad * 2);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  setSlider(s, s.def.spring ? t * 2 - 1 : t);
}

function setSlider(s, v) {
  s.value = v;
  s.disp = -1;
  const d = s.def;
  axisSlider[d.axis] = v;
  feedAxis(d.axis);
  drawSlider(s);
}

function drawSlider(s) {
  const pad = 26;
  const val = s.disp >= 0 ? s.disp : s.value;
  const t = s.def.spring ? (val + 1) / 2 : val;
  const y = pad + (1 - t) * (s.h - pad * 2);
  s.th.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)' + (s.def.spring ? ' rotate(90deg)' : '');
  if (!s.def.spring) {
    s.fill.style.transform = 'scaleY(' + Math.max(0.001, t).toFixed(3) + ')';
    const pct = Math.round(val * 100);
    if (pct !== s.shownPct) {
      s.shownPct = pct;
      s.val.textContent = pct + '%';
    }
  }
}

function releaseSlider(s) {
  s.pointer = -1;
  s.node.classList.remove('on');
  // the collective springs back to hover; the plane throttle stays where it was left
  if (s.def.spring) setSlider(s, 0);
}

// ---- steering buttons (ground vehicles, steeringMode 'buttons') --------------------------------

function makeSteer(side) {
  const d = { id: side < 0 ? 'steerL' : 'steerR', axis: 'steer', value: side, label: side < 0 ? '左' : '右', icon: side < 0 ? 'chevron_left' : 'chevron_right', size: 'lg' };
  const rec = makeButton(d);
  rec.node.className = 'mg-steer';
  rec.body.innerHTML = icon(d.icon, 34);
  rec.key = 'fixed';
  rec.shown = true;
  rec.enabled = true;
  return rec;
}

// ------------------------------------------------------------------------------------------------
// building + layout
// ------------------------------------------------------------------------------------------------

function buildSet(context) {
  const node = el('div', { class: 'mg-ctl-set mg-hidden' });
  node.dataset.ctx = context;
  const set = { ctx: context, node, recs: new Map(), slider: null, steer: [] };
  const defs = LAYOUTS[context] || [];
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    if (d.slot === 'slider') {
      set.slider = makeSlider(d);
      node.appendChild(set.slider.node);
      continue;
    }
    const rec = makeButton(d);
    set.recs.set(d.id, rec);
    node.appendChild(rec.node);
  }
  if (STEER_CTX[context]) {
    for (const side of [-1, 1]) {
      const r = makeSteer(side);
      set.steer.push(r);
      node.appendChild(r.node);
    }
  }
  container.appendChild(node);
  sets.set(context, set);
  return set;
}

function px(v) {
  return Math.round(v) + 'px';
}

/** horizontal anchor: right edge (right-handed) or left edge (mirrored) */
function anchor(node, fromEdge, bottom, w, h) {
  const st = node.style;
  if (prefs.leftHanded) {
    st.left = px(geo.sal + fromEdge);
    st.right = '';
  } else {
    st.right = px(geo.sar + fromEdge);
    st.left = '';
  }
  st.bottom = px(geo.sab + bottom);
  if (w) st.width = px(w);
  if (h) st.height = px(h);
}

function computeGeo() {
  const W = rect.width || 390;
  const H = rect.height || 844;
  geo.W = W;
  geo.H = H;
  const ins = ui.safeInsets ? ui.safeInsets() : { top: 0, right: 0, bottom: 0, left: 0 };
  geo.sal = ins.left || 0;
  geo.sar = ins.right || 0;
  geo.sab = ins.bottom || 0;
  const base = Math.max(0.8, Math.min(1.14, Math.min(W / 390, H / 760)));
  geo.S = base * prefs.touchButtonScale;
  geo.jr = JOY_R * Math.max(0.85, Math.min(1.15, geo.S));
}

function sizeOf(size) {
  return Math.max(44, Math.round((SIZE[size] || SIZE.md) * geo.S));
}

/** utility buttons: the visible ones sit side by side (a hidden siren leaves no gap) */
function layoutUtil(set) {
  if (!set || set.slider) return;
  const uSz = sizeOf('sm');
  let k = 0;
  const defs = LAYOUTS[set.ctx] || [];
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    if (d.util === undefined) continue;
    const rec = set.recs.get(d.id);
    if (!rec) continue;
    const show = rec.shown === null ? defaultVisible(d) : rec.shown;
    anchor(rec.node, 14 + k * (uSz + 10), set.utilB, uSz, uSz);
    if (show) k++;
  }
}

function layoutSet(set) {
  const S = geo.S;
  const air = set.ctx === 'heli' || set.ctx === 'plane';
  const sliderW = Math.round(62 * Math.max(0.9, S));
  const sliderH = Math.round(Math.min(geo.H * 0.34, 236 * S));
  // primary centre (offset from the corner)
  const prim = set.recs.get(firstPrimary(set));
  const pd = prim ? sizeOf(prim.def.size) : sizeOf('xl');
  let pcx = 20 * S + pd / 2;
  const pcy = 34 * S + pd / 2;
  if (air) pcx += sliderW + 14 * S;
  const r1 = (air ? 78 : 96) * S;
  const r2 = (air ? 140 : 160) * S;
  let top = pcy + pd / 2;
  set.recs.forEach((rec) => {
    const d = rec.def;
    if (d.slot === 'pill' || d.util !== undefined) return;
    const sz = sizeOf(d.size);
    let cx = pcx;
    let cy = pcy;
    if (d.ring) {
      const a = (d.a * Math.PI) / 180;
      const r = d.r > 0 ? d.r * S : d.ring === 1 ? r1 : r2;
      cx = pcx + Math.cos(a) * r;
      cy = pcy + Math.sin(a) * r;
    }
    anchor(rec.node, cx - sz / 2, cy - sz / 2, sz, sz);
    top = Math.max(top, cy + sz / 2);
  });
  if (set.slider) {
    anchor(set.slider.node, 14 * S, 30 * S, sliderW, sliderH);
    set.slider.h = sliderH;
    drawSlider(set.slider);
    top = Math.max(top, 30 * S + sliderH + 18);
  }
  const clusterH = Math.max(top, pcy + r2 + sizeOf('sm') / 2) + 10;
  // utility row right above the cluster, contextual action pill above it
  const uSz = sizeOf('sm');
  const utilB = clusterH + 2;
  let nUtil = 0;
  // aircraft: the utility buttons sit beside the top of the throttle / lift slider (inside the
  // cluster) instead of in a row above it - keeps the tall air cluster from eating the screen
  const sideUtil = !!set.slider;
  set.recs.forEach((rec) => {
    const d = rec.def;
    if (d.util === undefined) return;
    if (sideUtil) anchor(rec.node, 14 * S + sliderW + 12 + d.util * (uSz + 10), 30 * S + set.slider.h - uSz + 12 * S, uSz, uSz);
    else nUtil++;
  });
  set.utilB = utilB;
  layoutUtil(set);
  const pillB = nUtil ? utilB + uSz + 12 : clusterH + 6;
  const pill = set.recs.get('interact');
  if (pill) anchor(pill.node, 14, pillB, 0, 0);
  for (const r of set.steer) {
    const w = Math.round(78 * S);
    const left = r.def.value < 0;
    const st = r.node.style;
    // steering buttons live on the joystick side (left of the screen unless mirrored)
    if (prefs.leftHanded) {
      st.right = px(geo.sar + 18 + (left ? w + 14 : 0));
      st.left = '';
    } else {
      st.left = px(geo.sal + 18 + (left ? 0 : w + 14));
      st.right = '';
    }
    st.bottom = px(geo.sab + 40 * S);
    st.width = px(w);
    st.height = px(w);
  }
  set.clusterH = clusterH;
  set.utilTop = nUtil ? utilB + uSz : clusterH;
  set.pillTop = pillB + 52;
}

function firstPrimary(set) {
  const defs = LAYOUTS[set.ctx] || [];
  for (let i = 0; i < defs.length; i++) if (defs[i].slot === 'p') return defs[i].id;
  return '';
}

function relayout() {
  if (!container) return;
  refreshRect();
  computeGeo();
  container.style.setProperty('--o', String(prefs.touchOpacity));
  container.style.setProperty('--jd', px(geo.jr * 2 + 20));
  container.style.setProperty('--jk', px(Math.max(46, 54 * geo.S)));
  sets.forEach(layoutSet);
  if (joy.id === -1) resetJoy();
  syncCtlHeight();
}

function syncCtlHeight() {
  if (!ui.root) return;
  let h = 56;
  if (touchUI && visible && !hudHidden && cur && ctxName !== 'menu') h = Math.round(ctlTop());
  if (h !== syncCtlHeight.last) {
    syncCtlHeight.last = h;
    ui.root.style.setProperty('--mg-ctl-h', h + 'px');
    G.events.emit('ui:controls', { height: h });
  }
}
syncCtlHeight.last = -1;

function showContext(context) {
  ctxName = context;
  const keep = context !== 'menu';
  // a finger still down keeps steering across context switches (enter / exit vehicle)
  releaseAll(keep);
  if (!keep) {
    if (joy.id !== -1) resetJoy();
    look.id = -1;
  }
  const lk = layoutKey(context);
  let set = sets.get(lk);
  if (!set && LAYOUTS[lk]) {
    set = buildSet(lk);
    layoutSet(set);
  }
  if (cur && cur !== set) cur.node.classList.add('mg-hidden');
  cur = set || null;
  container.classList.toggle('ctx-menu', context === 'menu');
  if (cur) {
    refreshDynamic();
    cur.recs.forEach(applyLabel);
    cur.node.classList.remove('mg-hidden');
    const steerBtns = STEER_CTX[context] && prefs.steeringMode === 'buttons';
    for (const r of cur.steer) r.node.classList.toggle('mg-hidden', !steerBtns);
    if (cur.slider) {
      // aircraft: the plane throttle starts where the vehicle is (0 when unknown)
      const s = cur.slider;
      if (!s.def.spring) {
        const v = G.player && G.player.vehicle;
        const t = v && v.telemetry && Number.isFinite(v.telemetry.throttle) ? v.telemetry.throttle : s.value;
        setSlider(s, Math.max(0, Math.min(1, t || 0)));
      } else setSlider(s, 0);
    }
  }
  const ja = joystickAllowed();
  joyBase.classList.toggle('mg-hidden', !ja);
  joyKnob.classList.toggle('mg-hidden', !ja);
  syncActOn();
  syncCtlHeight();
}

/** dynamic default visibilities: reload (ranged weapon), nitro, siren */
function refreshDynamic() {
  const inv = G.inventory;
  const wid = inv ? inv.current : 'fist';
  const def = G.weapons && typeof G.weapons.get === 'function' ? G.weapons.get(wid) : null;
  dyn.ranged = !!def && wid !== 'fist' && def.type !== 'melee' && def.type !== 'thrown';
  const v = G.player && G.player.vehicle;
  const vd = v && v.def;
  dyn.siren = !!(vd && vd.flags && vd.flags.siren);
  dyn.nitro = ctxName === 'car' || ctxName === 'bike' ? !(vd && vd.flags && vd.flags.noBoost) : !!(vd && vd.flags && vd.flags.boost);
}

function refreshLabels() {
  if (!cur) return;
  refreshDynamic();
  cur.recs.forEach(applyLabel);
}

// ------------------------------------------------------------------------------------------------
// canvas pointers: joystick / look / tap
// ------------------------------------------------------------------------------------------------

const P = { x: 0, y: 0 };
function local(e) {
  P.x = e.clientX - rect.left;
  P.y = e.clientY - rect.top;
  return P;
}

function onCanvasDown(e) {
  if (!G.ready) return;
  const mouse = e.pointerType === 'mouse';
  if (mouse && (e.button !== 0 || document.pointerLockElement)) return;
  if (G.input.context === 'menu') return;
  refreshRect();
  const p = local(e);
  if (!mouse && joystickAllowed() && joy.id === -1 && inJoyZone(p.x, p.y)) {
    joy.id = e.pointerId;
    joy.active = true;
    const R = geo.jr + 12;
    joy.ox = Math.max(R, Math.min(geo.W - R, p.x));
    joy.oy = Math.max(R, Math.min(geo.H - R, p.y));
    joyBase.classList.add('on');
    joyKnob.classList.add('on');
    updateJoy(p.x, p.y);
  } else if (look.id === -1) {
    look.id = e.pointerId;
    look.lastX = look.startX = p.x;
    look.lastY = look.startY = p.y;
    look.t0 = performance.now();
    look.moved = 0;
    look.mouse = mouse;
  } else return;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (_) {
    /* synthetic pointers */
  }
  e.preventDefault();
}

function onCanvasMove(e) {
  if (e.pointerId === joy.id) {
    const p = local(e);
    updateJoy(p.x, p.y);
  } else if (e.pointerId === look.id) {
    const p = local(e);
    const dx = p.x - look.lastX;
    const dy = p.y - look.lastY;
    look.lastX = p.x;
    look.lastY = p.y;
    look.moved += Math.abs(dx) + Math.abs(dy);
    if (G.input.context !== 'menu') {
      const s = CONFIG.TOUCH_SENSITIVITY * (look.mouse ? 1 : prefs.touchSensitivity);
      G.input.feedLook(dx * s, dy * s);
    }
  }
}

function onCanvasUp(e) {
  if (e.pointerId === joy.id) {
    resetJoy();
  } else if (e.pointerId === look.id) {
    look.id = -1;
    if (e.type !== 'pointerup') return;
    const dt = performance.now() - look.t0;
    if (dt <= CONFIG.TAP_MAX_MS && look.moved <= CONFIG.TAP_MAX_MOVE && G.input.context !== 'menu') {
      if (look.mouse && G.input.wantsPointerLock) G.input.requestPointerLock();
      else G.input.tap(look.startX, look.startY);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// visibility (reentrant): setVisible(false) channel + hide(reason) tokens + the death screen
// ------------------------------------------------------------------------------------------------

function applyVisible() {
  visible = !legacyHidden && hideTokens.size === 0;
  if (!container) return;
  container.classList.toggle('mg-off', !visible || hudHidden);
  if (!visible) releaseAll();
  if (joyBase) {
    const ja = joystickAllowed();
    joyBase.classList.toggle('mg-hidden', !ja);
    joyKnob.classList.toggle('mg-hidden', !ja);
  }
  syncActOn();
  syncCtlHeight();
}

function addHide(reason) {
  const tok = { reason: String(reason || 'script'), done: false };
  hideTokens.add(tok);
  applyVisible();
  return () => {
    if (tok.done) return;
    tok.done = true;
    hideTokens.delete(tok);
    applyVisible();
  };
}

/** controls stay hidden on the ダウン / 逮捕 screens until the player is back on their feet */
function syncDown(state) {
  const down = state === 'dead' || state === 'busted';
  if (down && !downRelease) downRelease = addHide('down');
  else if (!down && downRelease) {
    const r = downRelease;
    downRelease = null;
    r();
  }
}

/** aircraft throttle slider: shows the commanded throttle when another source drives it */
function trackSlider() {
  const s = cur && cur.slider;
  if (!s || s.def.spring || s.pointer !== -1 || !touchUI || !visible) return;
  const inp = G.input;
  let t = inp && Number.isFinite(inp.throttle) ? inp.throttle : NaN;
  if (!Number.isFinite(t)) {
    const v = G.player && G.player.vehicle;
    t = v && v.telemetry && Number.isFinite(v.telemetry.throttle) ? v.telemetry.throttle : NaN;
  }
  if (!Number.isFinite(t)) return;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  // the slider itself is the source: show its latched value
  const want = Math.abs(t - s.value) > 0.015 ? t : -1;
  if (want === -1 ? s.disp === -1 : Math.abs(want - s.disp) < 0.004) return;
  s.disp = want;
  drawSlider(s);
}

// ------------------------------------------------------------------------------------------------
// wheels
// ------------------------------------------------------------------------------------------------

function weaponItems() {
  const inv = G.inventory;
  const out = [];
  if (!inv || !inv.weapons) return out;
  for (let i = 0; i < inv.weapons.length && out.length < 12; i++) {
    const id = inv.weapons[i];
    const def = G.weapons && G.weapons.get ? G.weapons.get(id) : null;
    const ammo = inv.ammo ? inv.ammo(id) : Infinity;
    out.push({
      id,
      label: def ? def.shortName || def.name || id : id === 'fist' ? '素手' : id,
      icon: weaponIcon(id, 'weapon'),
      badge: Number.isFinite(ammo) ? String(ammo) : '',
      disabled: Number.isFinite(ammo) && ammo <= 0 && id !== 'fist',
    });
  }
  return out;
}

function radioItems() {
  const r = G.radio;
  const out = [{ id: -1, label: 'オフ', icon: 'mute' }];
  const st = r && r.stations ? r.stations : [];
  for (let i = 0; i < st.length && out.length < 12; i++) out.push({ id: i, label: st[i].name, icon: 'music' });
  return out;
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

export const touch = registerSystem({
  name: 'touch',
  order: 26,
  runWhenPaused: true,

  /** button layouts per context (arrays of defs, see the top of touch.js); call rebuild() after edits */
  layouts: LAYOUTS,
  /** live joystick state {active, x, y, sprint} */
  joystick: joy,
  /** current control preferences (from G.settings) */
  prefs,

  /**
   * visible → false while a setVisible(false) request is in effect (the save / restore channel
   * of cutscenes: `was = visible; setVisible(false); … setVisible(was)`). Tokens from hide() and
   * the death screen do not change it; `shown` is the effective state.
   */
  get visible() {
    return !legacyHidden;
  },

  /** shown → true while the on-screen controls are actually on screen */
  get shown() {
    return touchUI && visible && !hudHidden && !!cur && ctxName !== 'menu';
  },

  /** hiddenBy → reasons of the active hide() tokens (+ 'setVisible') */
  get hiddenBy() {
    const out = [];
    hideTokens.forEach((t) => out.push(t.reason));
    if (legacyHidden) out.push('setVisible');
    return out;
  },

  /** true when the on-screen controls are active (touch device / touch fallback) */
  get enabled() {
    return touchUI;
  },

  /** height (css px from the frame bottom) covered by the right-hand cluster incl. the action pill */
  get clusterHeight() {
    if (!touchUI || !visible || hudHidden || !cur || ctxName === 'menu') return 0;
    return ctlTop() + geo.sab;
  },

  /** the current controls context */
  get context() {
    return ctxName;
  },

  /**
   * setVisible(show) — shows / hides all on-screen controls (cutscenes, photo mode). Held
   * controls are released when hiding.
   * @param {boolean} show
   */
  setVisible(show) {
    legacyHidden = !show;
    applyVisible();
  },

  /**
   * hide(reason) → release() — reentrant hide request: the controls stay hidden while any token
   * (or setVisible(false)) is held. release() is idempotent. Photo mode, the death / busted
   * screen ('down') and cinematics each hold their own token, so they never undo each other.
   * @param {string} [reason]
   * @returns {() => void}
   */
  hide(reason) {
    return addHide(reason);
  },

  /**
   * noStick(reason) → release() — reentrant request to hide (and ignore) the movement stick while
   * the buttons stay: mini-games driven by buttons only (fishing, dance / arm battles). A finger on
   * the stick is released. release() is idempotent.
   * @param {string} [reason]
   * @returns {() => void}
   */
  noStick(reason) {
    const tok = { reason: String(reason || 'script') };
    stickTokens.add(tok);
    applyVisible();
    return () => {
      if (!stickTokens.delete(tok)) return;
      applyVisible();
    };
  },

  /** true while the movement stick is shown and usable */
  get stickShown() {
    return joystickAllowed();
  },

  /** rebuild() — re-creates the controls of every context (after editing `layouts`). */
  rebuild() {
    if (!container) return;
    releaseAll();
    sets.forEach((s) => s.node.remove());
    sets.clear();
    cur = null;
    relayout();
    showContext(G.input.context);
  },

  /** relayout() — re-applies sizes / positions (settings or viewport change). */
  relayout() {
    readPrefs();
    relayout();
    showContext(G.input.context);
  },

  /**
   * button(id) → HTMLElement | null of an on-screen control of the current layout
   * (attack, jump, sprint, crouch, aim, interact, enterExit, weapon, reload, throttle, brake,
   * handbrake, nitro, horn, radio, lights, siren, yawL, yawR, steerL, steerR ...).
   * @param {string} id
   * @returns {HTMLElement|null}
   */
  button(id) {
    if (!cur) return null;
    const rec = cur.recs.get(id);
    if (rec) return rec.node;
    for (const r of cur.steer) if (r.def.id === id) return r.node;
    if (cur.slider && cur.slider.def.id === id) return cur.slider.node;
    return null;
  },

  /** openWeaponWheel() → wheel handle | null — weapon wheel from G.inventory (slow motion) */
  openWeaponWheel() {
    if (typeof ui.wheel !== 'function' || ui.panelOpen) return null;
    const items = weaponItems();
    if (items.length < 2) {
      if (items.length && G.ui) G.ui.notify('武器を持っていません', { icon: 'weapon', type: 'info', duration: 1.5 });
      return null;
    }
    return ui.wheel({
      title: '武器',
      items,
      current: G.inventory.current,
      onSelect: (id) => {
        if (G.inventory && G.inventory.equip) G.inventory.equip(id);
      },
    });
  },

  /** openRadioWheel() → wheel handle | null — station picker from G.radio */
  openRadioWheel() {
    if (typeof ui.wheel !== 'function' || ui.panelOpen || !G.radio) return null;
    return ui.wheel({
      title: 'ラジオ',
      items: radioItems(),
      current: G.radio.index,
      slowmo: false,
      onSelect: (id) => {
        if (G.radio && G.radio.setStation) G.radio.setStation(id < 0 ? null : id);
        const s = G.radio && G.radio.current;
        if (G.ui) G.ui.notify(s ? s.name + '(' + s.genre + ')' : 'ラジオ オフ', { icon: 'radio', duration: 2 });
      },
    });
  },

  init() {
    injectCSS('touch', CSS);
    readPrefs();
    touchUI = !!G.input.isTouch;
    frame = (G.renderer && G.renderer.frame) || document.getElementById('game');
    canvas = (G.renderer && G.renderer.canvas) || (frame && frame.querySelector('canvas'));
    container = el('div', { class: 'mg-controls' });
    joyBase = el('div', { class: 'mg-joy', html: '<i class="tk u">' + icon('chevron_up', 14) + '</i><i class="tk d">' + icon('chevron_up', 14) + '</i><i class="tk l">' + icon('chevron_up', 14) + '</i><i class="tk r">' + icon('chevron_up', 14) + '</i>' });
    joyDir = el('div', { class: 'dir' });
    joyBase.appendChild(joyDir);
    joyKnob = el('div', { class: 'mg-joy-knob' });
    container.appendChild(joyBase);
    container.appendChild(joyKnob);
    ui.layer('controls').appendChild(container);
    ui.touch = this;
    relayout();
    showContext(G.input.context);
    resetJoy();

    if (canvas) {
      canvas.addEventListener('pointerdown', onCanvasDown);
      canvas.addEventListener('pointermove', onCanvasMove);
      canvas.addEventListener('pointerup', onCanvasUp);
      canvas.addEventListener('pointercancel', onCanvasUp);
    }
    // iOS: stop pinch / double-tap gestures from zooming the page
    const stop = (e) => e.preventDefault();
    try {
      document.addEventListener('gesturestart', stop, { passive: false });
      document.addEventListener('dblclick', stop, { passive: false });
    } catch (_) {
      /* ignore */
    }

    G.events.on('input:context', (e) => {
      try {
        showContext(e.context);
        // re-feed the held stick into the new context (move ↔ steer / throttle mapping)
        if (joy.id !== -1 && joystickAllowed()) {
          G.input.feedMove(joy.x, joy.y);
          setStickAxes(joy.x, joy.y);
        } else resetJoy();
      } catch (err) {
        reportError(err, 'touch', 'context');
      }
    });
    G.events.on('input:label', (e) => {
      if (!cur) return;
      cur.recs.forEach((rec) => {
        if (rec.def.btn === e.name) applyLabel(rec);
      });
    });
    G.events.on('weapon:change', () => refreshLabels());
    G.events.on('player:state', (e) => syncDown(e && e.state));
    G.events.on('player:died', () => syncDown('dead'));
    G.events.on('player:busted', () => syncDown('busted'));
    G.events.on('player:respawn', () => syncDown(G.player ? G.player.state : 'foot'));
    G.events.on('debug:resetState', () => syncDown(G.player ? G.player.state : 'foot'));
    syncDown(G.player && G.player.state);
    G.events.on('renderer:resize', () => relayout());
    G.events.on('ui:controlsmode', (e) => {
      touchUI = !!(e && e.touch);
      relayout();
      showContext(G.input.context);
    });
    G.events.on('ui:hudmode', (e) => {
      const m = e && e.mode;
      hudHidden = m === 'cinematic' || m === 'hidden';
      container.classList.toggle('mg-off', !visible || hudHidden);
      if (hudHidden) releaseAll();
      syncCtlHeight();
    });
    G.events.on('settings:change', (e) => {
      const k = e && e.key;
      if (k === '*' || (k && Object.prototype.hasOwnProperty.call(TOUCH_SETTINGS, k))) {
        readPrefs();
        releaseAll();
        relayout();
        showContext(G.input.context);
      }
    });
    window.addEventListener('blur', () => releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') releaseAll();
    });
  },

  update(dt) {
    const rdt = (G.time && G.time.realDt) || dt;
    // sprint latch: stick held fully forward on foot
    if (joy.id !== -1 && ctxName === 'foot') {
      const full = joy.y > 0.9 && Math.abs(joy.x) < 0.45;
      if (full) {
        joy.sprintT += rdt;
        if (joy.sprintT > 0.6) setSprintLatch(true);
      } else {
        joy.sprintT = 0;
        if (joy.sprint && joy.y < 0.5) setSprintLatch(false);
      }
    } else if (joy.sprint) setSprintLatch(false);
    // bicycle ↔ motorbike within the same 'bike' context (spawned straight into another ride)
    if (ctxName === 'bike' && cur && cur.ctx !== layoutKey('bike')) showContext('bike');
    trackSlider();
    // a pill label set while the controls were hidden is fitted once they are laid out
    if (pillRetry && (pillRetryT -= rdt) <= 0) {
      pillRetryT = 0.2;
      if (!pillRetry.fitPending || !pillRetry.node.isConnected) pillRetry = null;
      else if (pillRetry.shown) fitPill(pillRetry);
    }
    // keyboard / gamepad weapon wheel (T) — unless another module owns it
    const inp = G.input;
    if (ui.autoWeaponWheel !== false && inp.btn('weaponWheel').pressed && !ui.panelOpen && ctxName === 'foot') this.openWeaponWheel();
  },
});

export default touch;
