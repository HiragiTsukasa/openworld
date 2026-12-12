// MUGEN CITY — 「クリエイティブ」 phone app (module `sandbox`).
//
// Tabs: スポーン / ワールド / プレイヤー / ガジェット / テレポート / カオス / ビルド / 操作.
// Catalogues (vehicles, people, animals, props, weapons, items) open as list panels with a 3D
// turntable preview; choosing an entry closes the phone and starts the ghost placement in front of
// the player (sbx_build.js `placer.startSpawn`). Everything here only calls the public G.sandbox
// API so tests can drive the same paths without the UI.

import { G, reportError } from '../core/game.js';
import { el, icon, esc, onTap, injectCSS, button } from '../ui/theme.js';
import { VEHICLE_DEFS, VEHICLE_IDS, VEHICLE_CLASSES } from '../entities/vehicles/defs.js';
import { POI_CATEGORIES, poiStyle } from '../ui/poi.js';
import { PIECES, PIECE_IDS, pieceObject, disposePieceObject } from './sbx_pieces.js';
import { placer } from './sbx_build.js';
import { createWeaponModel } from './cmb_models.js';
import { CHEATS, NPC_PRESETS, NPC_MODES, ANIMALS, PROP_KINDS, STRUCTURE_KINDS, CLASS_LABEL, CLASS_ICON } from './sandbox.js';

const CORAL = '#FF3D71';
const CYAN = '#2DE2E6';
const YELLOW = '#FFD23F';

const CSS = `
.sbx-app{display:flex;flex-direction:column;flex:1;min-height:0}
.sbx-hero{display:flex;align-items:center;gap:12px;padding:2px 2px 10px;flex:none}
.sbx-hero .ic{width:44px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;color:#fff;flex:none;
  background:linear-gradient(135deg,#FF3D71,#a3267f 55%,#2DE2E6);box-shadow:0 6px 18px rgba(255,61,113,.35)}
.sbx-hero .t{font:900 18px/1.1 var(--mg-font)}
.sbx-hero .s{font-size:11.5px;color:var(--mg-dim);margin-top:3px}
.sbx-hero .used{margin-top:5px;display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 8px;border-radius:10px;
  font:800 10.5px var(--mg-font);color:#FF3D71;background:rgba(255,61,113,.14);box-shadow:inset 0 0 0 1px rgba(255,61,113,.4)}
.sbx-app>.mg-tabs{flex:none;margin:0 -2px 6px;padding-bottom:6px}
.sbx-app>.mg-tabs.fr{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 44px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 44px),transparent)}
.sbx-app>.mg-tabs.fl{-webkit-mask-image:linear-gradient(90deg,transparent,#000 34px);mask-image:linear-gradient(90deg,transparent,#000 34px)}
.sbx-app>.mg-tabs.fl.fr{-webkit-mask-image:linear-gradient(90deg,transparent,#000 34px,#000 calc(100% - 44px),transparent);mask-image:linear-gradient(90deg,transparent,#000 34px,#000 calc(100% - 44px),transparent)}
.sbx-body{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:2px 2px 16px;-webkit-overflow-scrolling:touch;touch-action:pan-y}
.sbx-sec{display:flex;align-items:center;gap:6px;margin:16px 2px 8px;font:800 11.5px var(--mg-font);letter-spacing:.08em;color:var(--mg-dim)}
.sbx-sec:first-child{margin-top:4px}
.sbx-sec b{margin-left:auto;font:800 11px var(--mg-num);color:var(--mg-text);letter-spacing:0}
.sbx-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.sbx-grid.g4{grid-template-columns:repeat(4,minmax(0,1fr))}
.sbx-grid.g2{grid-template-columns:repeat(2,minmax(0,1fr))}
.sbx-tile{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:82px;padding:10px 4px 9px;
  border-radius:16px;background:rgba(255,255,255,.055);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08);text-align:center;
  font:700 11.5px/1.2 var(--mg-font);cursor:pointer;user-select:none;transition:transform .08s,background .15s}
.sbx-tile:active{transform:scale(.95)}
.sbx-tile .i{width:38px;height:38px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:var(--c,#2DE2E6);background:var(--cb,rgba(45,226,230,.16))}
.sbx-tile small{display:block;font-weight:600;font-size:10px;color:var(--mg-dim);margin-top:1px}
/* one line per tile text; the phone's fitter shrinks / condenses a long name instead of breaking a word */
.sbx-tile .tx{max-width:100%;min-width:0}
.sbx-tile .nm,.sbx-tile small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sbx-tile.on{background:rgba(255,61,113,.15);box-shadow:inset 0 0 0 1.5px #FF3D71}
.sbx-tile.on .i{background:#FF3D71;color:#fff}
.sbx-tile .dot{position:absolute;top:8px;right:8px;width:8px;height:8px;border-radius:50%;background:#FF3D71;box-shadow:0 0 8px #FF3D71}
.sbx-tile.small{min-height:64px;padding:8px 2px 7px;gap:4px;font-size:10.5px}
.sbx-tile.small .i{width:30px;height:30px;border-radius:10px}
.sbx-card{border-radius:16px;padding:2px 12px;background:rgba(255,255,255,.045);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07)}
.sbx-card+.sbx-card{margin-top:8px}
.sbx-card>.mg-toggle-row,.sbx-card>.mg-stepper,.sbx-card>.sbx-line{border-bottom:1px solid rgba(255,255,255,.06)}
.sbx-card>:last-child{border-bottom:0}
.sbx-card .mg-slider{padding:10px 0}
.sbx-card .mg-seg{margin:10px 0}
.sbx-line{display:flex;align-items:center;gap:10px;min-height:48px;padding:6px 0;font:700 13.5px var(--mg-font)}
.sbx-line .sub{font-size:11px;font-weight:600;color:var(--mg-dim)}
.sbx-line .grow{flex:1;min-width:0}
.sbx-btns{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.sbx-btns .mg-btn{flex:1 1 0;min-width:0;padding:0 8px;gap:5px}
.sbx-btns .mg-btn .lb{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sbx-chaos{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:16px;background:rgba(255,255,255,.05);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);cursor:pointer;user-select:none}
.sbx-chaos+.sbx-chaos{margin-top:8px}
.sbx-chaos .i{width:42px;height:42px;border-radius:13px;display:flex;align-items:center;justify-content:center;flex:none;
  color:#FF3D71;background:rgba(255,61,113,.14)}
.sbx-chaos .tx{flex:1;min-width:0}
.sbx-chaos .tx b{display:block;font:800 14px var(--mg-font)}
.sbx-chaos .tx span{display:block;font-size:11px;color:var(--mg-dim);margin-top:2px}
.sbx-chaos .go{flex:none;height:32px;min-width:64px;padding:0 12px;border-radius:16px;display:flex;align-items:center;justify-content:center;gap:4px;
  font:800 12px var(--mg-font);background:#FF3D71;color:#fff}
.sbx-chaos.on{box-shadow:inset 0 0 0 1.5px #FF3D71;background:rgba(255,61,113,.1)}
.sbx-chaos.on .go{background:rgba(255,255,255,.14)}
.sbx-chaos.on .i{animation:sbx-pulse 1s ease-in-out infinite alternate}
@keyframes sbx-pulse{from{box-shadow:0 0 0 0 rgba(255,61,113,.0)}to{box-shadow:0 0 0 6px rgba(255,61,113,.25)}}
.sbx-note{display:flex;gap:8px;align-items:flex-start;margin-top:10px;padding:10px 12px;border-radius:14px;font-size:11.5px;line-height:1.5;
  color:var(--mg-dim);background:rgba(45,226,230,.07);box-shadow:inset 0 0 0 1px rgba(45,226,230,.18)}
.sbx-note svg{flex:none;color:#2DE2E6;margin-top:1px}
.sbx-big{display:flex;align-items:center;gap:12px;padding:14px;border-radius:18px;cursor:pointer;user-select:none;
  background:linear-gradient(135deg,rgba(255,61,113,.22),rgba(45,226,230,.14));box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.sbx-big .i{width:48px;height:48px;border-radius:15px;display:flex;align-items:center;justify-content:center;flex:none;background:#FF3D71;color:#fff;
  box-shadow:0 6px 16px rgba(255,61,113,.4)}
.sbx-big b{display:block;font:900 16px var(--mg-font)}
.sbx-big span{display:block;font-size:11.5px;color:var(--mg-dim);margin-top:3px}
.sbx-big:active{transform:scale(.98)}
.sbx-stat{display:flex;gap:8px}
.sbx-stat>div{flex:1;padding:10px;border-radius:14px;background:rgba(255,255,255,.05);text-align:center}
.sbx-stat b{display:block;font:800 18px var(--mg-num);color:#FFD23F}
.sbx-stat span{font-size:10.5px;color:var(--mg-dim)}
.sbx-big+.sbx-big,.sbx-card+.sbx-big{margin-top:8px}
.sbx-gal{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.sbx-gal img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:12px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12);background:#111}
`;

const TABS = [
  { id: 'spawn', label: 'スポーン', icon: 'spawn' },
  { id: 'world', label: 'ワールド', icon: 'cloud_sun' },
  { id: 'player', label: 'プレイヤー', icon: 'person' },
  { id: 'gadget', label: 'ガジェット', icon: 'gadget' },
  { id: 'teleport', label: 'テレポート', icon: 'teleport' },
  { id: 'chaos', label: 'カオス', icon: 'explosion' },
  { id: 'build', label: 'ビルド', icon: 'ramp' },
  { id: 'toys', label: 'おもちゃ', icon: 'balloon' },
  { id: 'camera', label: 'カメラ', icon: 'camera' },
  { id: 'inspect', label: '操作', icon: 'search' },
];
const WEATHER = [
  ['clear', '晴れ', 'sun'], ['cloudy', 'くもり', 'cloud'], ['rain', '雨', 'rain'],
  ['storm', '嵐', 'storm'], ['fog', '霧', 'fog'], ['snow', '雪', 'snow'],
];
const GRAVITY = [
  { value: 'normal', label: '通常' }, { value: 'moon', label: '月面' }, { value: 'zero', label: '無重力' }, { value: 'heavy', label: '重い' },
];
const SPEED = [
  { value: 'slow', label: 'スロー' }, { value: 'normal', label: '通常' }, { value: 'fast', label: '倍速' },
];
const CHEAT_GROUPS = [
  ['body', 'からだ'], ['move', '移動'], ['size', 'サイズ'], ['combat', '戦闘'], ['law', '警察'], ['world', '世界'],
];
const ANIMAL_ICON = { pigeon: 'wing', seagull: 'wing', shark: 'boat' };

let sb = null; // G.sandbox
let tabIndex = 0;
let pendingDispose = [];
let backToApp = false; // catalogue opened from the app → dismissing it returns to the app

function c() {
  return G.ui.c;
}
function hexA(hex, a) {
  const h = String(hex || CYAN).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16) || 0;
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}
function click() {
  if (G.audio) G.audio.play('ui_click', { volume: 0.4 });
}
function notify(text, ic, type) {
  if (G.ui && G.ui.notify) G.ui.notify(text, { icon: ic || 'sparkle', type: type || 'info', duration: 2 });
}
function closePhone() {
  if (G.phone && G.phone.isOpen) G.phone.close();
}
function reopen() {
  // back to the app after a catalogue panel (opened from the app) was dismissed without choosing
  if (!backToApp) return;
  setTimeout(() => {
    try {
      if (G.ui && !G.ui.panelOpen && !placer.active && G.phone && !G.phone.isOpen) G.phone.open('creative');
    } catch (err) {
      reportError(err, 'sandbox', 'app.reopen');
    }
  }, 60);
}
/** disposes preview models a moment after the preview released them (never while rendered) */
function disposeLater(fn) {
  if (typeof fn !== 'function') return;
  pendingDispose.push(fn);
  setTimeout(() => {
    const list = pendingDispose;
    pendingDispose = [];
    for (const f of list) {
      try {
        f();
      } catch (_) {
        /* already gone */
      }
    }
  }, 400);
}

function sec(parent, text, right) {
  const s = el('div', { class: 'sbx-sec', html: esc(text) + (right !== undefined ? '<b>' + esc(right) + '</b>' : '') });
  parent.appendChild(s);
  return s;
}
function tile(parent, o) {
  const t = el('div', { class: 'sbx-tile' + (o.small ? ' small' : '') + (o.on ? ' on' : ''), attrs: { role: 'button' } });
  const col = o.color || CYAN;
  t.style.setProperty('--c', col);
  t.style.setProperty('--cb', hexA(col, 0.16));
  t.innerHTML = '<div class="i">' + icon(o.icon || 'dot', o.small ? 18 : 22) + '</div><div class="tx"><div class="nm">' + esc(o.label) + '</div>' + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</div>' + (o.dot ? '<i class="dot"></i>' : '');
  onTap(t, () => {
    click();
    try {
      o.action(t);
    } catch (err) {
      reportError(err, 'sandbox', 'app.tile');
    }
  });
  parent.appendChild(t);
  return t;
}
function grid(parent, cls) {
  const g = el('div', { class: 'sbx-grid' + (cls ? ' ' + cls : '') });
  parent.appendChild(g);
  return g;
}
function card(parent) {
  const d = el('div', { class: 'sbx-card' });
  parent.appendChild(d);
  return d;
}
function btns(parent, defs) {
  const r = el('div', { class: 'sbx-btns' });
  for (const d of defs) {
    r.appendChild(button(d.label, { icon: d.icon, variant: d.variant || 'glass', size: 'sm', onTap: () => {
      click();
      d.action();
    } }));
  }
  parent.appendChild(r);
  return r;
}
function note(parent, text) {
  parent.appendChild(el('div', { class: 'sbx-note', html: icon('info', 16) + '<div>' + esc(text) + '</div>' }));
}
function big(parent, o) {
  const b = el('div', { class: 'sbx-big', attrs: { role: 'button' }, html: '<div class="i">' + icon(o.icon, 26) + '</div><div><b>' + esc(o.label) + '</b><span>' + esc(o.sub || '') + '</span></div>' });
  onTap(b, () => {
    click();
    o.action();
  });
  parent.appendChild(b);
  return b;
}
function dist(x, z) {
  const p = G.player;
  if (!p) return 0;
  return Math.hypot(x - p.pos.x, z - p.pos.z);
}
function fmtDist(d) {
  return d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
}
function hhmm(h) {
  const t = ((h % 24) + 24) % 24;
  const H = Math.floor(t);
  const M = Math.floor((t - H) * 60);
  return (H < 10 ? '0' : '') + H + ':' + (M < 10 ? '0' : '') + M;
}

// ---- spawn placement ------------------------------------------------------------------------------

/** closes the phone/panel and starts ghost placement for one catalogue entry */
function placeSpawn(spec) {
  if (G.ui && G.ui.panelOpen) G.ui.closePanel();
  closePhone();
  setTimeout(() => {
    try {
      placer.startSpawn(spec);
    } catch (err) {
      reportError(err, 'sandbox', 'app.placeSpawn');
    }
  }, 30);
}

function vehicleGhost(id) {
  return () => {
    if (!G.vehicleModels) return null;
    const m = G.vehicleModels.create(id, { lod: 1 });
    if (!m || !m.group) return null;
    m.group.userData.sbxModel = m;
    return m.group;
  };
}
function disposeModelGhost(g) {
  const m = g && g.userData && g.userData.sbxModel;
  if (m && typeof m.dispose === 'function') m.dispose();
  else if (g && g.userData && typeof g.userData.dispose === 'function') g.userData.dispose();
}
function characterGhost(preset) {
  return () => {
    if (!G.characters || !G.characters.create) return null;
    const ch = G.characters.create({ preset, lod: 1, seed: 7 });
    if (!ch || !ch.group) return null;
    ch.group.userData.sbxModel = ch;
    return ch.group;
  };
}
function propGhost(kind) {
  return () => {
    if (!G.props || !G.props.showcaseGroup) return null;
    const g = G.props.showcaseGroup([kind], { variants: 1 });
    if (g && g.children[0]) g.children[0].position.set(0, 0, 0);
    return g;
  };
}

// ---- catalogues -----------------------------------------------------------------------------------

/** top speed in km/h (vehicle defs hold maxSpeed in m/s — same figure as the car dealer) */
export function vehicleKmh(d) {
  const v = d && Number(d.maxSpeed);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 3.6) : 0;
}

/** seat count (defs hold `seats` as an array of seat descriptors) */
export function vehicleSeats(d) {
  const s = d && d.seats;
  if (Array.isArray(s)) return Math.max(1, s.length);
  return Number.isFinite(s) && s > 0 ? Math.round(s) : 1;
}

function openVehicles() {
  let shown = null;
  const byClass = {};
  for (const id of VEHICLE_IDS) {
    const d = VEHICLE_DEFS[id];
    (byClass[d.class] || (byClass[d.class] = [])).push(d);
  }
  const classes = VEHICLE_CLASSES.filter((k) => byClass[k] && byClass[k].length);
  // top speed in km/h exactly like the dealer (defs hold m/s), bars normalised to the catalogue max
  let kmhMax = 1;
  for (const id of VEHICLE_IDS) kmhMax = Math.max(kmhMax, vehicleKmh(VEHICLE_DEFS[id]));
  const items = (cls) =>
    byClass[cls].map((d) => ({
      id: d.id,
      label: d.name,
      sub: vehicleKmh(d) + ' km/h · ' + vehicleSeats(d) + '人乗り',
      icon: CLASS_ICON[d.class] || 'car',
      iconColor: CYAN,
      desc: (CLASS_LABEL[d.class] || '') + ' · ' + vehicleSeats(d) + '人乗り' + (d.class === 'boat' ? ' · 近くの水辺に出現' : ''),
      stats: [
        { label: '最高速', value: Math.max(0.04, Math.min(1, vehicleKmh(d) / kmhMax)), text: vehicleKmh(d) + ' km/h' },
        { label: '加速', value: Math.max(0.05, Math.min(1, 1 - ((d.accel || 8) - 2.5) / 14)) },
        { label: '重量', value: Math.min(1, (d.mass || 1000) / 40000), text: Math.round(d.mass || 0) + ' kg' },
      ],
      action: () => {
        chosen = true;
        const def = d;
        if (def.class === 'boat' || def.class === 'plane' || def.class === 'heli') {
          // aircraft and boats go straight to a sensible spot (water / open space)
          if (G.ui && G.ui.panelOpen) G.ui.closePanel();
          closePhone();
          const v = sb.spawn('vehicle', def.id, {});
          if (v) notify(def.name + 'を出現させた', CLASS_ICON[def.class]);
          return;
        }
        placeSpawn({
          label: def.name,
          icon: CLASS_ICON[def.class] || 'car',
          yaw: Math.PI / 2,
          radius: (def.dims ? def.dims.length : 4.6) / 2,
          makeGhost: vehicleGhost(def.id),
          disposeGhost: disposeModelGhost,
          place: (pt, yaw) => sb.spawn('vehicle', def.id, { pos: { x: pt.x, y: pt.y + 0.15, z: pt.z }, yaw }),
        });
      },
    }));
  let chosen = false;
  G.ui.listPanel({
    title: '乗り物',
    sub: VEHICLE_IDS.length + '台',
    icon: 'car',
    tabs: classes.map((k) => ({ id: k, label: CLASS_LABEL[k] || k, icon: CLASS_ICON[k], items: items(k) })),
    actionLabel: '出現させる',
    checkMoney: false,
    closeOnSelect: false,
    onPreview: (it) => {
      if (shown) {
        const old = shown;
        disposeLater(() => old.dispose());
      }
      shown = G.vehicleModels ? G.vehicleModels.create(it.id, { lod: 0 }) : null;
      return shown ? shown.group : null;
    },
    onClose: () => {
      if (shown) {
        const old = shown;
        disposeLater(() => old.dispose());
        shown = null;
      }
      if (!chosen) reopen();
    },
  });
}

function openPeople() {
  let shown = null;
  let chosen = false;
  const items = (mode) =>
    NPC_PRESETS.map(([id, label]) => ({
      id: id + ':' + mode,
      preset: id,
      label,
      sub: (NPC_MODES.find((m) => m[0] === mode) || [0, ''])[1],
      icon: id === 'police' || id === 'swat' ? 'police' : id === 'soldier' ? 'military' : id === 'medic' ? 'medkit' : id === 'firefighter' ? 'hydrant' : 'person',
      iconColor: mode === 'hostile' ? CORAL : mode === 'follower' ? '#3DDC97' : mode === 'dancer' ? YELLOW : CYAN,
      desc: mode === 'hostile' ? 'あなたを攻撃してくる' : mode === 'follower' ? 'あなたについてきて一緒に戦う' : mode === 'dancer' ? 'その場で踊り続ける' : '普通に暮らす住人',
      action: () => {
        chosen = true;
        placeSpawn({
          label: label + '(' + (NPC_MODES.find((m) => m[0] === mode) || [0, ''])[1] + ')',
          icon: 'person',
          yaw: Math.PI,
          radius: 0.6,
          multi: true,
          makeGhost: characterGhost(id),
          disposeGhost: disposeModelGhost,
          place: (pt, yaw) => sb.spawn('npc', id, { pos: { x: pt.x, y: pt.y + 0.05, z: pt.z }, yaw, mode }),
        });
      },
    }));
  G.ui.listPanel({
    title: '人物',
    sub: '性格を選んで配置',
    icon: 'users',
    tabs: NPC_MODES.map(([id, label, ic]) => ({ id, label, icon: ic, items: items(id) })),
    actionLabel: '配置する',
    checkMoney: false,
    closeOnSelect: false,
    onPreview: (it) => {
      if (shown) {
        const old = shown;
        disposeLater(() => old.dispose());
      }
      shown = null;
      try {
        shown = G.characters ? G.characters.create({ preset: it.preset, lod: 0, seed: 11 }) : null;
      } catch (err) {
        reportError(err, 'sandbox', 'app.previewNpc');
      }
      return shown ? shown.group : null;
    },
    onClose: () => {
      if (shown) {
        const old = shown;
        disposeLater(() => old.dispose());
        shown = null;
      }
      if (!chosen) reopen();
    },
  });
}

function openAnimals() {
  let chosen = false;
  G.ui.listPanel({
    title: '動物',
    sub: '最大' + sb.caps.animal + '匹',
    icon: 'paw',
    items: ANIMALS.map(([id, label]) => ({
      id,
      label,
      icon: ANIMAL_ICON[id] || 'paw',
      iconColor: '#3DDC97',
      action: () => {
        chosen = true;
        if (id === 'shark' || id === 'pigeon' || id === 'seagull') {
          if (G.ui.panelOpen) G.ui.closePanel();
          closePhone();
          const r = sb.spawn('animal', id, {});
          notify(r ? label + 'を呼んだ' : label + 'はここには出せない', 'paw', r ? 'info' : 'bad');
          return;
        }
        placeSpawn({
          label,
          icon: 'paw',
          yaw: Math.PI,
          radius: 0.8,
          multi: true,
          place: (pt, yaw) => sb.spawn('animal', id, { pos: { x: pt.x, y: pt.y + 0.05, z: pt.z }, yaw }),
        });
      },
    })),
    detail: false,
    closeOnSelect: false,
    onClose: () => {
      if (!chosen) reopen();
    },
  });
}

function openProps(startTab) {
  let shown = null;
  let chosen = false;
  const defs = (G.props && G.props.defs) || {};
  const tabs = [
    { id: 'stunt', label: 'スタント', icon: 'ramp' },
    { id: 'props', label: '小物', icon: 'crate' },
    { id: 'struct', label: '構造物', icon: 'wall' },
  ];
  const items = (t) => {
    if (t === 'stunt') {
      return PIECE_IDS.map((id) => ({
        id,
        kind: 'piece',
        label: PIECES[id].name,
        sub: PIECES[id].size.map((v) => +v.toFixed(1)).join(' × ') + ' m',
        icon: PIECES[id].icon,
        iconColor: CORAL,
        action: () => {
          chosen = true;
          placeSpawn({
            label: PIECES[id].name,
            icon: PIECES[id].icon,
            yaw: 0,
            radius: Math.max(PIECES[id].size[0], PIECES[id].size[2]) / 2,
            multi: true,
            anywhere: true,
            makeGhost: () => pieceObject(id),
            disposeGhost: (g) => disposePieceObject(g),
            place: (pt, yaw) => sb.build.place(id, pt, yaw, 1),
          });
        },
      }));
    }
    if (t === 'props') {
      return PROP_KINDS.filter((k) => !G.props || !G.props.kinds || G.props.kinds.indexOf(k) >= 0).map((k) => ({
        id: k,
        kind: 'prop',
        label: (defs[k] && defs[k].jp) || k,
        sub: defs[k] && defs[k].brk === 'explode' ? '爆発物' : defs[k] && defs[k].mass ? defs[k].mass + ' kg' : '',
        icon: k.indexOf('barrel') >= 0 || k === 'gas_canister' ? 'fire' : k === 'beach_ball' ? 'ball' : k === 'bicycle' ? 'bike' : 'crate',
        iconColor: defs[k] && defs[k].brk === 'explode' ? CORAL : YELLOW,
        action: () => {
          chosen = true;
          placeSpawn({
            label: (defs[k] && defs[k].jp) || k,
            icon: 'crate',
            yaw: 0,
            radius: 0.9,
            multi: true,
            makeGhost: propGhost(k),
            disposeGhost: disposeModelGhost,
            place: (pt, yaw) => sb.spawn('prop', k, { pos: { x: pt.x, y: pt.y + 0.02, z: pt.z }, yaw }),
          });
        },
      }));
    }
    return STRUCTURE_KINDS.map(([k, label]) => ({
      id: k,
      kind: 'structure',
      label,
      sub: '壊せる構造物',
      icon: 'wall',
      iconColor: '#B48CFF',
      action: () => {
        chosen = true;
        placeSpawn({
          label,
          icon: 'wall',
          yaw: 0,
          radius: 2,
          multi: true,
          place: (pt, yaw) => sb.spawn('structure', k, { pos: { x: pt.x, y: pt.y, z: pt.z }, yaw }),
        });
      },
    }));
  };
  // the chosen category first (list panels always open on their first tab)
  const k0 = Math.max(0, Math.min(tabs.length - 1, startTab | 0));
  const order = [tabs[k0]].concat(tabs.filter((_, i) => i !== k0));
  G.ui.listPanel({
    title: '小物・スタント',
    sub: 'ゴーストで位置を決めて配置',
    icon: 'ramp',
    tabs: order.map((t) => Object.assign({}, t, { items: items(t.id) })),
    actionLabel: '配置する',
    checkMoney: false,
    closeOnSelect: false,
    onPreview: (it) => {
      if (shown) {
        const old = shown;
        disposeLater(old);
      }
      shown = null;
      let obj = null;
      try {
        if (it.kind === 'piece') {
          obj = pieceObject(it.id);
          shown = () => disposePieceObject(obj);
        } else if (it.kind === 'prop' && G.props && G.props.showcaseGroup) {
          obj = G.props.showcaseGroup([it.id], { variants: 1 });
          if (obj && obj.children[0]) obj.children[0].position.set(0, 0, 0);
          shown = () => obj.userData.dispose && obj.userData.dispose();
        }
      } catch (err) {
        reportError(err, 'sandbox', 'app.previewProp');
      }
      return obj;
    },
    onClose: () => {
      if (shown) disposeLater(shown);
      shown = null;
      if (!chosen) reopen();
    },
  });
}

function openWeapons() {
  let shown = null;
  const W = G.weapons;
  if (!W) return;
  const cls = [
    { id: 'melee', label: '近接', icon: 'w_katana' },
    { id: 'gun', label: '銃', icon: 'w_rifle' },
    { id: 'other', label: '特殊', icon: 'w_rpg' },
  ];
  const kindOf = (d) => (d.type === 'melee' ? 'melee' : d.type === 'gun' ? 'gun' : 'other');
  const items = (k) =>
    W.ids
      .filter((id) => id !== 'fist' && W.defs[id] && kindOf(W.defs[id]) === k)
      .map((id) => {
        const d = W.defs[id];
        const owned = G.inventory && G.inventory.has && G.inventory.has(id);
        return {
          id,
          label: d.name,
          sub: owned ? '所持中' : d.ammo > 0 ? '弾 ' + d.ammo : '',
          icon: d.icon || 'weapon',
          iconColor: CORAL,
          owned,
          stats: [
            { label: '威力', value: Math.min(1, (d.damage || 10) / 120) },
            { label: '射程', value: Math.min(1, (d.range || 2) / 300) },
          ],
          action: () => {
            sb.spawn('weapon', id, { n: 1 });
            if (G.inventory && G.inventory.addAmmo && d.ammo > 0) G.inventory.addAmmo(id, d.maxAmmo || d.ammo * 4);
            notify(d.name + 'を手に入れた', d.icon || 'weapon', 'good');
            if (h) h.setItems(items(k));
          },
        };
      });
  const h = G.ui.listPanel({
    title: '武器',
    sub: 'タップで入手(弾薬つき)',
    icon: 'weapon',
    tabs: cls.map((t) => Object.assign({}, t, { items: items(t.id) })),
    actionLabel: '入手する',
    checkMoney: false,
    onPreview: (it) => {
      if (shown) {
        const old = shown;
        disposeLater(() => old.dispose());
      }
      shown = createWeaponModel(it.id);
      return shown ? shown.group : null;
    },
    onClose: () => {
      if (shown) {
        const old = shown;
        disposeLater(() => old.dispose());
        shown = null;
      }
      reopen();
    },
  });
}

function openItems() {
  const inv = G.inventory;
  const defs = (inv && inv.itemDefs) || {};
  const PICKUPS = [
    ['health', '回復パック', 'heart'], ['armor', 'アーマー', 'shield'], ['ammo', '弾薬箱', 'w_rifle'], ['money', '札束', 'cash'],
  ];
  let chosen = false;
  const items = (t) => {
    if (t === 'pickup') {
      return PICKUPS.map(([id, label, ic]) => ({
        id,
        label,
        sub: '地面に置く',
        icon: ic,
        iconColor: '#3DDC97',
        action: () => {
          chosen = true;
          placeSpawn({
            label,
            icon: ic,
            yaw: 0,
            radius: 0.5,
            multi: true,
            place: (pt) => sb.spawn('pickup', id, { pos: { x: pt.x, y: pt.y + 0.6, z: pt.z }, amount: id === 'money' ? 5000 : undefined }),
          });
        },
      }));
    }
    return Object.keys(defs)
      .filter((id) => id !== 'phone' && defs[id].category !== 'collect')
      .map((id) => ({
        id,
        label: defs[id].name,
        sub: defs[id].desc || '',
        icon: defs[id].icon || 'gift',
        iconColor: YELLOW,
        action: () => {
          sb.spawn('item', id, { n: 1 });
          notify(defs[id].name + 'を手に入れた', defs[id].icon || 'gift', 'good');
        },
      }));
  };
  G.ui.listPanel({
    title: 'アイテム',
    icon: 'gift',
    tabs: [{ id: 'item', label: '持ち物', icon: 'bag', items: items('item') }, { id: 'pickup', label: '置くアイテム', icon: 'heart', items: items('pickup') }],
    detail: false,
    closeOnSelect: false,
    checkMoney: false,
    onClose: () => {
      if (!chosen) reopen();
    },
  });
}

// ---- tabs -----------------------------------------------------------------------------------------

function tabSpawn(body) {
  sec(body, '出現させる', sb.spawned.length + ' 体');
  const g = grid(body);
  tile(g, { icon: 'car', label: '乗り物', sub: VEHICLE_IDS.length + '種', color: CYAN, action: openVehicles });
  tile(g, { icon: 'users', label: '人物', sub: '4つの性格', color: '#7FB2FF', action: openPeople });
  tile(g, { icon: 'paw', label: '動物', sub: ANIMALS.length + '種', color: '#3DDC97', action: openAnimals });
  tile(g, { icon: 'ramp', label: 'スタント', sub: 'ジャンプ台など', color: CORAL, action: () => openProps(0) });
  tile(g, { icon: 'crate', label: '小物', sub: 'ドラム缶など', color: YELLOW, action: () => openProps(1) });
  tile(g, { icon: 'wall', label: '構造物', sub: '壊せる', color: '#B48CFF', action: () => openProps(2) });
  tile(g, { icon: 'weapon', label: '武器', sub: '弾薬つき', color: CORAL, action: openWeapons });
  tile(g, { icon: 'gift', label: 'アイテム', sub: '回復・装備', color: YELLOW, action: openItems });
  tile(g, { icon: 'ball', label: '巨大ボール', sub: '転がせる', color: CYAN, action: () => {
    closePhone();
    sb.spawn('piece', 'ball', { distance: 8 });
  } });
  sec(body, 'すぐに');
  const q = grid(body, 'g4');
  tile(q, { small: true, icon: 'explosion', label: '爆発', color: CORAL, action: () => {
    closePhone();
    setTimeout(() => sb.spawn('explosion', null, { distance: 9 }), 250);
  } });
  tile(q, { small: true, icon: 'fire', label: '火', color: '#FF7A45', action: () => {
    closePhone();
    sb.spawn('fire', null, { distance: 4 });
  } });
  tile(q, { small: true, icon: 'yen', label: '¥100万', color: YELLOW, action: () => {
    sb.spawn('money', 1000000);
    notify('¥1,000,000 を受け取った', 'yen', 'good');
  } });
  tile(q, { small: true, icon: 'heart', label: '全回復', color: '#3DDC97', action: () => sb.heal() });
  btns(body, [
    { label: 'スポーンしたものを全部消す', icon: 'trash', action: () => {
      const n = sb.spawned.length;
      sb.clear();
      notify(n + ' 体を消去した', 'trash');
      refresh();
    } },
  ]);
  note(body, '置く場所はゴーストで確認できます。回転・決定・キャンセルは画面下のボタンで操作します。');
}

function tabWorld(body) {
  const ws = sb.world.state;
  sec(body, '時間');
  const t = card(body);
  const hour = G.time ? G.time.hour : 12;
  const sl = c().slider({ label: '時刻', min: 0, max: 23.75, step: 0.25, value: hour, format: hhmm, onChange: (v) => sb.world.setTime(v) });
  t.appendChild(sl.node);
  t.appendChild(c().toggle({ label: '時間を止める', sub: '空も太陽もそのまま', value: ws.frozen, onChange: (v) => sb.world.freezeTime(v) }).node);

  sec(body, '天気');
  const cur = G.weather ? G.weather.current : '';
  const wg = grid(body);
  for (const [id, label, ic] of WEATHER) {
    tile(wg, { small: true, icon: ic, label, on: cur === id, color: id === 'storm' ? CORAL : CYAN, action: (node) => {
      sb.world.setWeather(id);
      for (const n of wg.children) n.classList.remove('on');
      node.classList.add('on');
    } });
  }
  btns(body, [{ label: '雷を落とす', icon: 'bolt', action: () => sb.world.lightning() }]);

  sec(body, '重力');
  const gc = card(body);
  gc.appendChild(c().segmented(GRAVITY, { value: ws.gravity === 'custom' ? 'normal' : ws.gravity, onChange: (v) => sb.world.setGravity(v) }).node);
  sec(body, 'ゲームスピード');
  const sc = card(body);
  sc.appendChild(c().segmented(SPEED, { value: ws.speed === 'custom' ? 'normal' : ws.speed, onChange: (v) => sb.world.setSpeed(v) }).node);

  sec(body, '街');
  const city = card(body);
  const td = G.traffic && Number.isFinite(G.traffic.density) ? G.traffic.density : 1;
  const nd = G.npcs && Number.isFinite(G.npcs.density) ? G.npcs.density : 1;
  city.appendChild(c().slider({ label: '交通量', min: 0, max: 1, step: 0.05, value: td, format: (v) => Math.round(v * 100) + '%', onChange: (v) => sb.world.setTraffic(v) }).node);
  city.appendChild(c().slider({ label: '歩行者', min: 0, max: 1, step: 0.05, value: nd, format: (v) => Math.round(v * 100) + '%', onChange: (v) => sb.world.setPedestrians(v) }).node);
  city.appendChild(c().toggle({ label: '暴動', sub: '住人どうしがケンカを始める', value: ws.riot, onChange: (v) => sb.world.setRiot(v) }).node);

  sec(body, '手配度');
  const wc = card(body);
  const lv = G.police ? G.police.level | 0 : 0;
  wc.appendChild(c().stepper({ label: '手配レベル', min: 0, max: 6, value: lv, format: (v) => (v ? '★'.repeat(v) : 'なし'), onChange: (v) => sb.world.setWanted(v) }).node);
  wc.appendChild(c().toggle({ label: '手配度を固定', sub: '時間で下がらない', value: ws.wantedLock, onChange: (v) => sb.world.lockWanted(v) }).node);
  wc.appendChild(c().toggle({ label: '手配されない', sub: '何をしても警察が来ない', value: !!sb.cheats.noWanted, onChange: (v) => sb.setCheat('noWanted', v) }).node);

  sec(body, '海');
  const sea = card(body);
  sea.appendChild(c().toggle({ label: '波を自動にする', sub: '天気に合わせる', value: ws.waves === null, onChange: (v) => {
    sb.world.setWaves(v ? null : 0.5);
    refresh();
  } }).node);
  if (ws.waves !== null) {
    sea.appendChild(c().slider({ label: '波・嵐の強さ', min: 0, max: 1, step: 0.05, value: ws.waves, format: (v) => Math.round(v * 100) + '%', onChange: (v) => sb.world.setWaves(v) }).node);
  }
}

function tabPlayer(body) {
  for (const [grp, label] of CHEAT_GROUPS) {
    const names = Object.keys(CHEATS).filter((k) => CHEATS[k].group === grp);
    if (!names.length) continue;
    sec(body, label);
    const cd = card(body);
    for (const n of names) {
      const d = CHEATS[n];
      cd.appendChild(c().toggle({ label: d.label, sub: d.sub, value: !!sb.cheats[n], onChange: (v) => {
        sb.setCheat(n, v);
        // exclusive pairs update their partner
        if ((n === 'giant' || n === 'tiny' || n === 'flight' || n === 'noclip' || n === 'lowGravity') && v) refresh();
      } }).node);
    }
  }
  sec(body, 'その他');
  btns(body, [
    { label: '全回復', icon: 'heart', action: () => sb.heal() },
    { label: '¥100万', icon: 'yen', action: () => sb.spawn('money', 1000000) },
  ]);
  btns(body, [
    { label: 'すべて解放', icon: 'unlock', variant: 'primary', action: () => {
      sb.unlockAll();
      notify('武器・ガジェット・装備をすべて解放した', 'unlock', 'good');
    } },
    { label: 'チートを全部オフ', icon: 'close', action: () => {
      for (const k in sb.cheats) if (sb.cheats[k]) sb.setCheat(k, false);
      refresh();
    } },
  ]);
  note(body, 'チートはこのプレイ中だけ有効です。使うとセーブに「サンドボックス使用」の印がつきますが、進行には影響しません。');
}

function tabGadgets(body) {
  const gd = G.gadgets;
  if (!gd || !Array.isArray(gd.list)) {
    note(body, 'ガジェットは利用できません');
    return;
  }
  const list = gd.list;
  const cur = gd.current;
  sec(body, 'ガジェット', list.length + '種');
  const g = grid(body);
  for (const it of list) {
    tile(g, {
      icon: it.icon,
      label: it.name,
      sub: cur === it.id ? '装備中' : gd.owned && gd.owned.has(it.id) ? '所持' : '¥' + (it.price || 0).toLocaleString(),
      on: cur === it.id,
      color: it.color || CYAN,
      action: () => {
        if (cur === it.id) {
          gd.unequip();
          refresh();
          return;
        }
        sb.markUsed();
        gd.equip(it.id, { grant: true });
        closePhone();
        if (gd._tutorial) gd._tutorial(it.id);
        notify(it.name + 'を装備した', it.icon, 'good');
      },
    });
  }
  note(body, 'ここでは全ガジェットを無料で使えます。通常プレイではショップやミッションで入手します。ガジェットボタンを長押しすると切り替えホイールが開きます。');
}

function tabTeleport(body) {
  const tp = sb.teleport;
  sec(body, 'ワープ');
  const g = grid(body);
  tile(g, { icon: 'pin', label: 'ウェイポイント', color: CORAL, action: () => {
    closePhone();
    if (!tp.waypoint()) notify('マップでウェイポイントを置いてください', 'pin', 'bad');
  } });
  tile(g, { icon: 'car', label: '最後の乗り物', color: CYAN, action: () => {
    closePhone();
    if (!tp.lastVehicle()) notify('戻れる乗り物がない', 'car', 'bad');
  } });
  tile(g, { icon: 'binoculars', label: '絶景スポット', sub: 'ランダム', color: YELLOW, action: () => {
    closePhone();
    if (!tp.scenic()) notify('絶景スポットが見つからない', 'binoculars', 'bad');
  } });
  sec(body, '場所を選ぶ');
  const pois = (G.world && G.world.pois) || [];
  const counts = {};
  for (const q of pois) {
    const s = poiStyle(q.type);
    if (s && s.cat) counts[s.cat] = (counts[s.cat] || 0) + 1;
  }
  const cg = grid(body, 'g2');
  for (const cat of POI_CATEGORIES) {
    if (cat.id === 'all' || !counts[cat.id]) continue;
    tile(cg, { icon: cat.icon, label: cat.label, sub: counts[cat.id] + 'か所', color: cat.color || CYAN, action: () => openPoiList(cat) });
  }
}

function openPoiList(cat) {
  const pois = ((G.world && G.world.pois) || []).filter((q) => {
    const s = poiStyle(q.type);
    return s && s.cat === cat.id;
  });
  const rows = pois
    .map((q) => ({ q, d: dist(q.x, q.z), s: poiStyle(q.type) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 80)
    .map(({ q, d, s }) => ({
      label: q.name || s.label,
      sub: s.label,
      value: fmtDist(d),
      icon: s.icon,
      iconColor: s.color,
      action: () => {
        closePhone();
        sb.teleport.poi(q);
      },
    }));
  G.phone.push({
    title: cat.label,
    render: (cont) => {
      if (!rows.length) cont.appendChild(el('div', { class: 'mg-empty', text: '場所がありません' }));
      else cont.appendChild(c().list(rows));
    },
  });
}

function tabChaos(body) {
  const ch = sb.chaos;
  sec(body, 'カオス', ch.active.length ? ch.active.length + ' 発生中' : undefined);
  for (const id of ch.ids) {
    const d = ch.effects[id];
    const on = ch.isActive(id);
    const r = el('div', { class: 'sbx-chaos' + (on ? ' on' : ''), attrs: { role: 'button' } });
    r.innerHTML = '<div class="i">' + icon(d.icon || 'explosion', 24) + '</div><div class="tx"><b>' + esc(d.name) + '</b><span>' + esc(d.sub || '') + '</span></div><div class="go">' + (on ? '停止' : '発生') + '</div>';
    onTap(r, () => {
      click();
      if (ch.isActive(id)) {
        ch.stop(id);
        refresh();
        return;
      }
      missionGuard(d.name, () => {
        sb.markUsed();
        closePhone();
        // after the phone slid away so the aim point is the real view
        setTimeout(() => {
          try {
            ch.start(id);
          } catch (err) {
            reportError(err, 'sandbox', 'app.chaos');
          }
        }, 320);
      });
    });
    body.appendChild(r);
  }
  btns(body, [{ label: 'すべて停止して片付ける', icon: 'stop', variant: 'primary', action: () => {
    ch.stop();
    refresh();
  } }]);
  note(body, 'どのカオスも時間がたつと自然に終わり、出現したものは片付けられます。');
}

function tabBuild(body) {
  const st = sb.pieces.stats();
  const s = el('div', { class: 'sbx-stat', html:
    '<div><b>' + st.total + '</b><span>配置したパーツ</span></div><div><b>' + st.live + '</b><span>表示中</span></div><div><b>' + PIECE_IDS.length + '</b><span>パーツの種類</span></div>' });
  body.appendChild(s);
  sec(body, 'ビルドモード');
  big(body, { icon: 'ramp', label: 'ビルドを始める', sub: 'グリッドに合わせてパーツを置く・回す・拡大する', action: () => sb.build.start(placer.kind || 'ramp') });
  sec(body, 'パーツ');
  const g = grid(body);
  for (const id of PIECE_IDS) {
    const d = PIECES[id];
    tile(g, { small: true, icon: d.icon, label: d.name, color: d.pad ? YELLOW : CORAL, action: () => sb.build.start(id) });
  }
  btns(body, [
    { label: '元に戻す', icon: 'undo', action: () => {
      sb.build.undo();
      refresh();
    } },
    { label: '全部消す', icon: 'trash', action: () => {
      const doClear = () => {
        sb.build.clear();
        refresh();
      };
      if (G.ui.confirm) {
        Promise.resolve(G.ui.confirm({ title: 'パーツを全部消す', text: '配置したパーツ ' + st.total + ' 個をすべて削除します。', confirmLabel: '消す', danger: true }))
          .then((ok) => ok && doClear())
          .catch(() => {});
      } else doClear();
    } },
  ]);
  note(body, '置いたパーツはセーブスロットごとに保存され、次に遊ぶときも同じ場所にあります。');
}

function tabInspect(body) {
  sec(body, 'オブジェクト操作');
  const cd = card(body);
  cd.appendChild(c().toggle({ label: 'タップで調べる', sub: '画面の物をタップすると操作メニュー', value: !!sb.inspectMode, onChange: (v) => {
    sb.setInspectMode(v);
    if (v) closePhone();
  } }).node);
  sec(body, 'スポーンしたもの', sb.spawned.length + '');
  const rows = [];
  const list = sb.spawned.slice(-40).reverse();
  for (const e of list) {
    const label = (e.def && e.def.name) || e.name || e.kind || e.sbxKind;
    rows.push({
      label: String(label || '???'),
      sub: e.sbxKind,
      value: e.pos ? fmtDist(dist(e.pos.x, e.pos.z)) : '',
      icon: e.sbxKind === 'vehicle' ? 'car' : e.sbxKind === 'npc' ? 'person' : e.sbxKind === 'animal' ? 'paw' : 'crate',
      iconColor: CYAN,
      chevron: true,
      action: () => {
        closePhone();
        setTimeout(() => sb.inspect(e), 80);
      },
    });
  }
  if (rows.length) body.appendChild(c().list(rows));
  else body.appendChild(el('div', { class: 'mg-empty', text: 'まだ何もスポーンしていません' }));
}

/** runs fn when no story mission is active, else after a confirm (chaos never soft-locks missions) */
export function missionGuard(what, fn) {
  const m = G.missions;
  const active = m && (m.active || (typeof m.isActive === 'function' && m.isActive()));
  if (!active) return fn();
  if (G.ui && G.ui.confirm) {
    Promise.resolve(G.ui.confirm({ title: 'ミッション中です', text: what + 'はミッションの邪魔になるかもしれません。続けますか?', confirmLabel: '続ける' }))
      .then((ok) => ok && fn())
      .catch(() => {});
    return null;
  }
  notify('ミッション中は使えません', 'info', 'bad');
  return null;
}

function tabToys(body) {
  const ty = sb.toys;
  if (!ty) {
    note(body, 'おもちゃは利用できません');
    return;
  }
  const st = ty.stats();
  body.appendChild(el('div', { class: 'sbx-stat', html:
    '<div><b>' + st.toys + '/' + ty.cap + '</b><span>おもちゃ</span></div><div><b>' + st.ropes + '</b><span>ロープ</span></div><div><b>' + sb.spawned.length + '</b><span>スポーン</span></div>' }));
  sec(body, 'おもちゃを置く');
  const g = grid(body);
  for (const id of ty.ids) {
    const d = ty.defs[id];
    const n = st.byKind[id] || 0;
    tile(g, {
      icon: d.icon,
      label: d.name,
      sub: n ? n + '個 設置中' : d.desc,
      color: id === 'cannon' || id === 'crane' || id === 'dominoes' ? CORAL : id === 'fireworks' || id === 'dancefloor' ? YELLOW : CYAN,
      action: () => {
        missionGuard(d.name, () => {
          sb.markUsed();
          closePhone();
          setTimeout(() => {
            try {
              const t = ty.place(id);
              if (t) {
                notify(d.name + 'を置いた', d.icon, 'good');
                if (G.ui && G.ui.hint) G.ui.hint('toy_' + id, d.desc, { title: d.name, icon: d.icon });
              }
            } catch (err) {
              reportError(err, 'sandbox', 'app.toy');
            }
          }, 300);
        });
      },
    });
  }
  sec(body, 'ツール');
  const gd = G.gadgets;
  const tg = grid(body);
  if (gd && Array.isArray(gd.list)) {
    for (const it of gd.list) {
      if (it.kind !== 'toy') continue;
      tile(tg, {
        icon: it.icon,
        label: it.name,
        sub: gd.current === it.id ? '装備中' : it.desc,
        on: gd.current === it.id,
        color: it.color || CYAN,
        action: () => {
          sb.markUsed();
          gd.equip(it.id, { grant: true });
          closePhone();
          if (G.ui && G.ui.hint) G.ui.hint('tool_' + it.id, it.desc + (it.hint ? '。' + it.hint : '') + '。ガジェットボタンで使う', { title: it.name, icon: it.icon });
          notify(it.name + 'を装備した', it.icon, 'good');
        },
      });
    }
  }
  sec(body, 'スケートパーク・遊具');
  const pg = grid(body);
  for (const id of PIECE_IDS) {
    const d = PIECES[id];
    if (d.group !== 'skate' && d.group !== 'toy' && id !== 'trampoline') continue;
    tile(pg, { small: true, icon: d.icon, label: d.name, color: d.pad ? YELLOW : CORAL, action: () => sb.build.start(id) });
  }
  btns(body, [
    { label: 'ロープを外す', icon: 'rope', action: () => {
      ty.clearRopes();
      refresh();
    } },
    { label: 'おもちゃを片付ける', icon: 'broom', action: () => {
      ty.clear();
      refresh();
    } },
  ]);
  big(body, { icon: 'trash', label: '全消去', sub: 'スポーン・おもちゃ・ロープ・風船・カオスを一度に片付ける(ビルドのパーツは残る)', action: () => {
    const n = sb.clearAll ? sb.clearAll() : 0;
    notify(n ? n + '個 片付けた' : '片付けた', 'broom', 'good');
    refresh();
  } });
  note(body, 'おもちゃは保存されません。数が多すぎると古いものから自動で片付けます。ミッション中は確認が出ます。');
}

function tabCamera(body) {
  const ph = G.photo;
  if (!ph) {
    note(body, 'カメラは利用できません');
    return;
  }
  sec(body, 'フォトモード');
  big(body, { icon: 'camera', label: 'フォトモード', sub: '時間を止めて自由なカメラで撮影。フィルター・ポーズ・スタンプ', action: () => {
    closePhone();
    setTimeout(() => ph.enter(), 320);
  } });
  big(body, { icon: 'person', label: 'セルフィー', sub: '自撮りモードで始める', action: () => {
    closePhone();
    setTimeout(() => ph.enter({ selfie: true }), 320);
  } });
  sec(body, 'シネマ');
  const cd = card(body);
  cd.appendChild(c().toggle({ label: 'シネマカメラ', sub: '運転中に映画のようなカメラ(視点操作で一時解除)', value: !!ph.autoCinema, onChange: (v) => ph.setAutoCinema(v) }).node);
  const rp = ph.replay;
  const av = rp ? Math.floor(rp.available) : 0;
  big(body, { icon: 'replay', label: 'インスタントリプレイ', sub: av >= 3 ? '直前 ' + Math.min(15, av) + ' 秒をいろんな角度で再生' : 'まだ記録がありません(少し動いてから)', action: () => {
    if (!rp || rp.available < 3) {
      notify('記録がまだ足りません', 'replay');
      return;
    }
    closePhone();
    setTimeout(() => rp.play({ seconds: Math.min(12, rp.available) }), 320);
  } });
  const gal = ph.gallery || [];
  sec(body, 'ギャラリー', gal.length ? gal.length + '枚' : undefined);
  if (gal.length) {
    const gg = el('div', { class: 'sbx-gal' });
    for (let i = gal.length - 1; i >= 0; i--) {
      const shot = gal[i];
      const im = el('img', { attrs: { src: shot.thumb || shot.url, alt: '写真' } });
      onTap(im, () => {
        click();
        closePhone();
        setTimeout(() => ph.enter({ gallery: true }), 320);
      });
      gg.appendChild(im);
    }
    body.appendChild(gg);
  } else body.appendChild(el('div', { class: 'mg-empty', text: 'まだ写真がありません' }));
  note(body, '一時停止メニューからもフォトモードに入れます。撮った写真は長押しで端末に保存できます。');
}

const RENDER = { spawn: tabSpawn, world: tabWorld, player: tabPlayer, gadget: tabGadgets, teleport: tabTeleport, chaos: tabChaos, build: tabBuild, toys: tabToys, camera: tabCamera, inspect: tabInspect };

let refresh = () => {};

function render(container) {
  backToApp = true;
  injectCSS('sbx-app', CSS);
  const root = el('div', { class: 'sbx-app' });
  const hero = el('div', { class: 'sbx-hero', html:
    '<div class="ic">' + icon('sparkle', 26) + '</div><div><div class="t">サンドボックス</div><div class="s">なんでも出せる・変えられる</div>' +
    (sb.used ? '<div class="used">' + icon('sparkle', 12) + 'サンドボックス使用</div>' : '') + '</div>' });
  root.appendChild(hero);
  const body = el('div', { class: 'sbx-body mg-scroll' });
  const draw = (i) => {
    tabIndex = i;
    body.textContent = '';
    body.scrollTop = 0;
    try {
      RENDER[TABS[i].id](body);
    } catch (err) {
      reportError(err, 'sandbox', 'app.tab:' + TABS[i].id);
    }
  };
  const t = c().tabs(TABS, { active: tabIndex, onChange: (_, i) => draw(i) });
  root.appendChild(t.node);
  root.appendChild(body);
  container.appendChild(root);
  const act = t.node.children[tabIndex];
  if (act) t.node.scrollLeft = Math.max(0, act.offsetLeft - 28);
  // scroll fade cue: the tab row fades at the edge(s) with more tabs behind them
  const tabsNode = t.node;
  const tabFade = () => {
    const max = tabsNode.scrollWidth - tabsNode.clientWidth;
    tabsNode.classList.toggle('fl', tabsNode.scrollLeft > 4);
    tabsNode.classList.toggle('fr', max > 4 && tabsNode.scrollLeft < max - 4);
  };
  tabsNode.classList.add('fr');
  tabsNode.addEventListener('scroll', tabFade, { passive: true });
  requestAnimationFrame(tabFade);
  refresh = () => {
    const y = body.scrollTop;
    draw(tabIndex);
    body.scrollTop = y;
  };
  draw(tabIndex);
}

/** registers the 「クリエイティブ」 app on the phone (called from sandbox.init) */
export function registerCreativeApp(sandbox) {
  sb = sandbox;
  if (!G.ui || !G.ui.registerPhoneApp) return false;
  G.ui.registerPhoneApp({
    id: 'creative',
    name: 'クリエイティブ',
    icon: 'sparkle',
    color: CORAL,
    order: 60,
    fill: true,
    render,
  });
  return true;
}

/** openCatalog(kind) — opens one spawn catalogue panel */
export function openCatalog(kind) {
  if (!sb) return false;
  const f = { vehicles: openVehicles, people: openPeople, animals: openAnimals, stunt: () => openProps(0), props: () => openProps(1), structures: () => openProps(2), weapons: openWeapons, items: openItems }[kind];
  if (!f) return false;
  if (G.phone && G.phone.isOpen) G.phone.close();
  backToApp = false;
  f();
  return true;
}

/** test hook: open a tab by id (phone must be on the app) */
export function appTab(id) {
  const i = TABS.findIndex((t) => t.id === id);
  if (i >= 0) tabIndex = i;
  return i;
}
export const APP_TABS = TABS.map((t) => t.id);
