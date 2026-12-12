// MUGEN CITY — panel host + modal UI for G.ui (helper of hud.js, no system of its own).
//
// G.ui.registerPanel / openPanel / closePanel / panelOpen, listPanel, dialog (speaker + choices),
// confirm (→ Promise<boolean>), wheel (radial selector with drag-to-select + slow motion),
// registerPhoneApp / phoneApps. Panel layouts: 'sheet' (bottom sheet, default), 'center'
// (centred modal card), 'full' (full frame, e.g. the map) and 'overlay' (bare full-frame layer,
// e.g. the wheel). Every open panel pushes the 'menu' input context and emits ui:open / ui:close.

import { G, reportError } from '../core/game.js';
import { ui, el, icon, esc, onTap, injectCSS, button } from './theme.js';
import { registerListPanel } from './listpanel.js';

const CSS = `
.mg-dialog{padding-top:6px}
.mg-dialog .mg-dlg-top{display:flex;align-items:center;gap:12px;margin-bottom:10px}
.mg-dialog{--dlg-c:#FF3D71;border-top:2px solid color-mix(in srgb,var(--dlg-c) 70%,transparent)}
.mg-dialog .mg-dlg-face{width:52px;height:52px;border-radius:17px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(150deg,color-mix(in srgb,var(--dlg-c) 85%,#fff),color-mix(in srgb,var(--dlg-c) 55%,#1a0b3a));
  box-shadow:0 6px 18px color-mix(in srgb,var(--dlg-c) 40%,transparent),inset 0 1px 0 rgba(255,255,255,.35)}
.mg-dialog .mg-dlg-init{font:900 22px/1 var(--mg-font);text-shadow:0 1px 2px rgba(0,0,0,.4)}
.mg-dialog .mg-dlg-ch .mg-btn{transition:opacity .2s,transform .09s}
.mg-dialog .mg-dlg-ch.typing .mg-btn{opacity:.45}
.mg-dialog .mg-dlg-ch:not(.typing) .mg-btn{animation:mg-slide-up .25s both;animation-delay:calc(var(--i) * 50ms)}
.mg-dialog .mg-dlg-csub{margin-left:auto;font-size:12px;font-weight:700;opacity:.75;padding-left:8px;white-space:nowrap}
.mg-dialog .mg-dlg-who{min-width:0;flex:1}
.mg-dialog .mg-dlg-sp{display:inline-block;padding:3px 10px;border-radius:8px;background:color-mix(in srgb,var(--dlg-c) 18%,transparent);
  color:color-mix(in srgb,var(--dlg-c) 55%,#fff);
  font-weight:800;font-size:13px;letter-spacing:.05em}
.mg-dialog .mg-dlg-title{font-weight:800;font-size:17px;margin-top:2px}
.mg-dialog .mg-dlg-tx{font-size:16px;line-height:1.7;margin:2px 2px 14px;white-space:pre-wrap;min-height:2.6em;letter-spacing:.02em}
.mg-dialog .mg-dlg-ch{display:flex;flex-direction:column;gap:8px}
.mg-dialog .mg-dlg-ch .mg-btn{justify-content:flex-start;text-align:left;min-height:50px}
.mg-dialog .mg-dlg-ch .mg-btn .lb{flex:1}
.mg-confirm .mg-cf-ic{width:52px;height:52px;margin:0 auto 12px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  color:var(--mg-cyan);background:rgba(45,226,230,.12);border:1px solid rgba(45,226,230,.35)}
.mg-confirm.danger .mg-cf-ic{color:var(--mg-coral);background:rgba(255,61,113,.12);border-color:rgba(255,61,113,.4)}
.mg-confirm .mg-title{text-align:center;margin-bottom:6px}
.mg-confirm .mg-cf-tx{text-align:center;color:#d5dae6;font-size:14.5px;line-height:1.6;margin-bottom:18px;white-space:pre-wrap}
.mg-confirm .mg-cf-btns{display:flex;gap:10px}
.mg-confirm .mg-cf-btns .mg-btn{flex:1}
.mg-wheel-host{background:radial-gradient(circle at 50% 52%,rgba(6,8,16,.62),rgba(6,8,16,.88) 72%);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);touch-action:none;animation:mg-fade-in .15s}
.mg-wheel{position:absolute;left:50%;top:52%;width:var(--d);height:var(--d);margin:calc(var(--d) / -2) 0 0 calc(var(--d) / -2);
  animation:mg-wheel-in .22s cubic-bezier(.2,.9,.3,1.2)}
.mg-wheel svg.ring{position:absolute;inset:0;overflow:visible}
.mg-wheel .hl{transform-origin:50% 50%;transition:transform .12s cubic-bezier(.3,1.2,.5,1),opacity .12s}
.mg-wheel-item{position:absolute;left:50%;top:50%;width:64px;height:64px;margin:-32px 0 0 -32px;border-radius:50%;
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;color:#fff;pointer-events:auto;cursor:pointer;
  background:radial-gradient(circle at 35% 28%,rgba(255,255,255,.16),rgba(16,19,32,.86) 70%);border:1.5px solid rgba(255,255,255,.18);
  box-shadow:0 6px 16px rgba(0,0,0,.4);transition:transform .12s,border-color .12s,box-shadow .12s;touch-action:none}
.mg-wheel-item .wl{position:absolute;top:100%;margin-top:4px;left:50%;transform:translateX(-50%);white-space:nowrap;font:700 11.5px var(--mg-font);
  text-shadow:var(--mg-ts);color:#e8ecf5;max-width:96px;overflow:hidden;text-overflow:ellipsis}
.mg-wheel-item .wb{position:absolute;top:-4px;right:-4px}
.mg-wheel-item.on{border-color:var(--mg-coral);box-shadow:var(--mg-glow-coral);transform:scale(1.14);
  background:radial-gradient(circle at 35% 28%,rgba(255,120,160,.4),rgba(60,12,30,.9) 72%)}
.mg-wheel-item.cur{border-color:var(--mg-cyan)}
.mg-wheel-item.disabled{opacity:.35}
.mg-wheel.compact .mg-wheel-item .wl{display:none}
.mg-wheel-center{position:absolute;left:50%;top:50%;width:var(--c);height:var(--c);margin:calc(var(--c) / -2) 0 0 calc(var(--c) / -2);border-radius:50%;
  display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:10px;pointer-events:auto;cursor:pointer;
  background:radial-gradient(circle,rgba(20,24,40,.95),rgba(10,12,22,.92));border:1px solid rgba(255,255,255,.14);
  box-shadow:0 0 0 6px rgba(255,255,255,.03),0 10px 30px rgba(0,0,0,.5)}
.mg-wheel-center .wt{font-size:11px;letter-spacing:.18em;color:var(--mg-cyan);font-weight:800}
.mg-wheel-center .wn{font-size:15px;font-weight:800;line-height:1.25;margin-top:3px;max-width:100%;overflow:hidden;text-overflow:ellipsis;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.mg-wheel-center .ws{font-size:11.5px;color:var(--mg-dim);margin-top:2px;white-space:nowrap}
.mg-wheel-hint{position:absolute;left:0;right:0;bottom:calc(var(--sab,0px) + 26px);text-align:center;font-size:12.5px;color:var(--mg-dim);
  text-shadow:var(--mg-ts)}
@keyframes mg-wheel-in{from{transform:scale(.82);opacity:0}to{transform:scale(1);opacity:1}}
`;

const panels = new Map();
const hosts = {};
let panelDef = null;
let panelRestore = null;
let container = null;
const warned = new Set();
const phoneApps = [];

// ------------------------------------------------------------------------------------------------
// Tap-through guard. A panel opened while a finger is still down (the action pill fires on touch
// start) appears under that finger; the click the browser synthesises when it lifts would land on
// whatever row now sits there. Pointers are tracked on window (capture); when a panel opens with a
// pointer down, the first click reaching the panel before a fresh pointerdown inside it is
// swallowed (expires 700 ms after the finger lifts). Panels opened from a click and scripted
// el.click() are unaffected (no pointer down at open time).
// ------------------------------------------------------------------------------------------------

const ptrDown = new Set();
const tapGuard = { on: false, until: 0, hard: 0 };
let ptrTracking = false;

function nowMs() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

function trackPointers() {
  if (ptrTracking || typeof window === 'undefined') return;
  ptrTracking = true;
  const up = (e) => {
    ptrDown.delete(e.pointerId);
    if (tapGuard.on && ptrDown.size === 0 && !tapGuard.until) tapGuard.until = nowMs() + 700;
  };
  window.addEventListener('pointerdown', (e) => ptrDown.add(e.pointerId), true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('blur', () => ptrDown.clear());
}

function armTapGuard() {
  if (!ptrDown.size) return;
  tapGuard.on = true;
  tapGuard.until = 0;
  tapGuard.hard = nowMs() + 4000;
}

function guardPanel(node) {
  // a fresh touch inside the panel is a real tap: disarm
  node.addEventListener('pointerdown', () => {
    tapGuard.on = false;
  }, true);
  node.addEventListener('click', (e) => {
    if (!tapGuard.on) return;
    const t = nowMs();
    tapGuard.on = false;
    if (t > tapGuard.hard || (tapGuard.until && t > tapGuard.until)) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
}

function host(layout) {
  if (hosts[layout]) return hosts[layout];
  let h;
  if (layout === 'center') {
    h = { node: el('div', { class: 'mg-center-host mg-hidden' }) };
    h.body = el('div', { class: 'mg-center-card mg-panel' });
    h.node.appendChild(h.body);
    h.base = 'mg-center-card mg-panel';
  } else if (layout === 'full') {
    h = { node: el('div', { class: 'mg-full-host mg-hidden' }) };
    h.body = h.node;
    h.base = 'mg-full-host';
  } else if (layout === 'overlay') {
    h = { node: el('div', { class: 'mg-overlay-host mg-hidden' }) };
    h.body = h.node;
    h.base = 'mg-overlay-host';
  } else {
    h = { node: el('div', { class: 'mg-sheet-host mg-hidden' }) };
    h.body = el('div', { class: 'mg-sheet mg-panel' });
    h.node.appendChild(h.body);
    h.base = 'mg-sheet mg-panel';
  }
  h.layout = layout;
  guardPanel(h.node);
  h.node.addEventListener('pointerdown', (e) => {
    if (e.target === h.node && panelDef && panelDef.modal !== true && h.body !== h.node) ui.closePanel();
  });
  ui.layer('panel').appendChild(h.node);
  hosts[layout] = h;
  return h;
}

// ------------------------------------------------------------------------------------------------
// Typewriter for dialog text (driven by hud.js update via tickPanels)
// ------------------------------------------------------------------------------------------------

const typer = { node: null, text: '', shown: 0, rate: 48, done: true, onDone: null };

function startTyping(node, text, onDone) {
  typer.node = node;
  typer.text = String(text || '');
  typer.onDone = onDone || null;
  if (G.flags.test || typer.text.length < 2) {
    node.textContent = typer.text;
    typer.shown = typer.text.length;
    typer.done = true;
    if (onDone) onDone();
    return;
  }
  typer.shown = 0;
  typer.done = false;
  node.textContent = '';
}

function finishTyping() {
  if (typer.done || !typer.node) return;
  typer.node.textContent = typer.text;
  typer.shown = typer.text.length;
  typer.done = true;
  if (typer.onDone) typer.onDone();
}

/** per-frame tick (real dt) — dialog typewriter */
export function tickPanels(rdt) {
  if (typer.done || !typer.node) return;
  const before = Math.floor(typer.shown);
  typer.shown += rdt * typer.rate;
  const k = Math.min(typer.text.length, Math.floor(typer.shown));
  if (k !== before) typer.node.textContent = typer.text.slice(0, k);
  if (k >= typer.text.length) finishTyping();
}

// ------------------------------------------------------------------------------------------------
// Wheel state
// ------------------------------------------------------------------------------------------------

const wheel = { opts: null, items: [], nodes: [], hl: null, hover: -1, cx: 0, cy: 0, rIn: 0, rOut: 0, pointer: -1, dragged: false, release: null, nameNode: null, subNode: null, keyFn: null, moveFn: null, upFn: null };

function wheelGeometry(n) {
  const r = ui.root ? ui.root.getBoundingClientRect() : { width: 390, height: 844, left: 0, top: 0 };
  const w = r.width || 390;
  const h = r.height || 844;
  const rOut = Math.max(118, Math.min(172, Math.min(w, h) * 0.4));
  const rIn = Math.max(50, rOut * 0.4);
  return { w, h, rOut, rIn, left: r.left || 0, top: r.top || 0, n };
}

function sectorPath(cx, cy, r0, r1, a0, a1) {
  const p = (r, a) => (cx + Math.sin(a) * r).toFixed(1) + ' ' + (cy - Math.cos(a) * r).toFixed(1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return 'M' + p(r1, a0) + 'A' + r1 + ' ' + r1 + ' 0 ' + large + ' 1 ' + p(r1, a1) + 'L' + p(r0, a1) + 'A' + r0 + ' ' + r0 + ' 0 ' + large + ' 0 ' + p(r0, a0) + 'Z';
}

function itemSub(it) {
  if (it.sub) return String(it.sub);
  if (it.badge !== undefined && it.badge !== null && it.badge !== '') return '残弾 ' + it.badge;
  return '';
}

function wheelHover(i) {
  if (i === wheel.hover) return;
  if (wheel.hover >= 0 && wheel.nodes[wheel.hover]) wheel.nodes[wheel.hover].classList.remove('on');
  wheel.hover = i;
  const it = i >= 0 ? wheel.items[i] : null;
  if (i >= 0 && wheel.nodes[i]) wheel.nodes[i].classList.add('on');
  if (wheel.hl) {
    wheel.hl.style.opacity = it ? '1' : '0';
    if (it) wheel.hl.style.transform = 'rotate(' + ((i * 360) / wheel.items.length).toFixed(2) + 'deg)';
  }
  const show = it || wheel.curItem;
  if (wheel.nameNode) {
    const t = show ? show.label || '' : '選択';
    wheel.nameNode.textContent = t;
    wheel.nameNode.style.fontSize = t.length > 9 ? '11.5px' : t.length > 6 ? '13px' : '';
  }
  if (wheel.subNode) wheel.subNode.textContent = show ? itemSub(show) : '';
  if (it) G.input.vibrate(6);
}

function wheelIndexAt(x, y) {
  const dx = x - wheel.cx;
  const dy = y - wheel.cy;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d < wheel.rIn * 0.7) return -1;
  const n = wheel.items.length;
  let a = Math.atan2(dx, -dy);
  if (a < 0) a += Math.PI * 2;
  const i = Math.round(a / ((Math.PI * 2) / n)) % n;
  return wheel.items[i] && !wheel.items[i].disabled ? i : -1;
}

function wheelSelect(i) {
  const it = wheel.items[i];
  if (!it || it.disabled) return false;
  const o = wheel.opts;
  ui.closePanel();
  if (o && typeof o.onSelect === 'function') {
    try {
      o.onSelect(it.id !== undefined ? it.id : i, it);
    } catch (err) {
      reportError(err, 'ui', 'wheel.onSelect');
    }
  }
  return true;
}

// ------------------------------------------------------------------------------------------------
// API
// ------------------------------------------------------------------------------------------------

const api = {
  /**
   * registerPanel(name, {open(container, data, ctl), close(), modal, layout, className}) —
   * registers a panel that `openPanel(name, data)` shows. layout: 'sheet' (default) | 'center' |
   * 'full' | 'overlay'. `ctl = {close(), name, layout}`. Non-modal panels close on a backdrop tap.
   * @param {string} name
   * @param {{open: Function, close?: Function, modal?: boolean, layout?: string, className?: string}} def
   */
  registerPanel(name, def) {
    if (def && typeof def.open === 'function') panels.set(name, def);
  },

  /** hasPanel(name) → bool */
  hasPanel(name) {
    return panels.has(name);
  },

  /**
   * openPanel(name, data?) → true when the panel was opened. Closes any other open panel,
   * pushes the 'menu' input context and emits `ui:open {panel}`.
   * @param {string} name
   * @param {any} [data]
   * @returns {boolean}
   */
  openPanel(name, data) {
    const d = panels.get(name);
    if (!d) {
      if (!warned.has(name)) {
        warned.add(name);
        console.warn('[MUGEN] ui.openPanel: unknown panel "' + name + '"');
      }
      return false;
    }
    if (ui.panelOpen) ui.closePanel();
    const h = host(d.layout || 'sheet');
    trackPointers();
    tapGuard.on = false;
    armTapGuard();
    panelDef = d;
    ui.panelOpen = name;
    container = h.body;
    if (h.body !== h.node) h.body.className = h.base + (d.className ? ' ' + d.className : '');
    else h.node.className = h.base + (d.className ? ' ' + d.className : '');
    h.body.textContent = '';
    h.node.classList.remove('mg-hidden');
    panelDef._host = h;
    if (ui.root) ui.root.classList.add('mg-panel-open');
    panelRestore = G.input.pushContext('menu');
    if (G.input.exitPointerLock) G.input.exitPointerLock();
    try {
      d.open(h.body, data, { close: () => ui.panelOpen === name && ui.closePanel(), name, layout: h.layout });
    } catch (err) {
      reportError(err, 'ui', 'panel.open:' + name);
    }
    if (d.sound !== false && G.audio) G.audio.play('ui_open', { volume: 0.5 });
    G.events.emit('ui:open', { panel: name });
    return true;
  },

  /**
   * closePanel() — closes the open panel (no-op when none), restores the input context and
   * emits `ui:close {panel}`.
   */
  closePanel() {
    const name = ui.panelOpen;
    if (!name) return;
    const d = panelDef;
    ui.panelOpen = null;
    panelDef = null;
    container = null;
    const h = d && d._host;
    if (h) {
      h.node.classList.add('mg-hidden');
      h.body.textContent = '';
    }
    if (ui.root) ui.root.classList.remove('mg-panel-open');
    if (panelRestore) {
      panelRestore();
      panelRestore = null;
    }
    try {
      if (d && typeof d.close === 'function') d.close();
    } catch (err) {
      reportError(err, 'ui', 'panel.close:' + name);
    }
    if (d && d.sound !== false && G.audio) G.audio.play('ui_close', { volume: 0.45 });
    G.events.emit('ui:close', { panel: name });
  },

  /** the DOM container of the open panel (or null) */
  get panelContainer() {
    return container;
  },

  /**
   * listPanel({title, sub, icon, items, tabs, onTab, onClose, onSelect, closeOnSelect, empty, grid,
   * gridMin, money, detail, actionLabel, equipLabel, checkMoney, onPreview, previewOpts}) →
   * {close(), setItems(items), refresh(), select(id), showDetail(id), back(), detailItem, node}.
   * Generic shop / menu list (see docs/api/ui.md): items [{id, label, sub, desc, icon, iconColor,
   * color, price, value, badge, disabled, locked, owned, equipped, selected, stats:[{label, value
   * 0..1, text}], qty:{min,max,step,value} | maxQty, actionLabel, action(item, {qty, total,
   * handle})}]. Prices are ¥; unaffordable items (G.economy.canAfford) show red and their action
   * is blocked. `onPreview(item)` → Object3D shows a turntable preview above the sheet.
   * @returns {{close: () => void, setItems: (items: object[]) => void}}
   */
  listPanel(opts) {
    const handle = { close: () => {}, setItems: () => {} };
    ui.openPanel('list', { opts: opts || {}, handle });
    return handle;
  },

  /**
   * dialog({title, text, speaker, icon, portrait (1–2 chars shown instead of the icon), color
   * (portrait / accent colour), speed (chars/s, 48), choices:[{label, sub, icon, action, style, disabled}]}) →
   * Promise<number>. Resolves with the chosen index after running its `action` (-1 when closed
   * programmatically). Without choices a single 「OK」 button is shown. The text types out (tap
   * to complete). `G.ui.activeDialog.choose(i)` selects programmatically (tests).
   * @returns {Promise<number>}
   */
  dialog(opts) {
    return openChoice('dialog', opts);
  },

  /**
   * confirm(text | {title, text, ok='OK', cancel='キャンセル', danger, icon}) → Promise<boolean>.
   * Centred confirmation card (never window.confirm). `G.ui.activeDialog.choose(0)` = OK.
   * @returns {Promise<boolean>}
   */
  confirm(opts) {
    const o = typeof opts === 'string' ? { text: opts } : opts || {};
    const choices = [{ label: o.ok || 'OK', style: o.danger ? 'danger' : 'primary' }, { label: o.cancel || 'キャンセル' }];
    return openChoice('confirm', Object.assign({}, o, { choices })).then((i) => i === 0);
  },

  /** the open dialog / confirm controller {choose(index), options} or null */
  activeDialog: null,

  /**
   * wheel({title, items:[{id, label, icon, sub, badge, disabled}], onSelect(id, item), onCancel(),
   * slowmo=true, current}) → {close(), select(id)}. Radial selector over the game (weapons, radio,
   * emotes, interactions): drag from the opening finger towards an item and release, or tap an
   * item; tap the centre / backdrop to cancel. Number keys 1–9 pick on desktop. While open the game
   * runs at 25 % speed (`slowmo: false` keeps full speed). Opens as panel 'wheel'.
   */
  wheel(opts) {
    const o = opts || {};
    const items = Array.isArray(o.items) ? o.items.slice(0, 12) : [];
    const handle = { close: () => ui.panelOpen === 'wheel' && ui.closePanel(), select: (id) => false, items };
    if (items.length === 0) return handle;
    ui.openPanel('wheel', { opts: o, items });
    handle.select = (id) => {
      for (let i = 0; i < items.length; i++) if (items[i].id === id) return ui.panelOpen === 'wheel' && wheelSelect(i);
      return false;
    };
    ui.activeWheel = ui.panelOpen === 'wheel' ? handle : null;
    return handle;
  },

  /** the open wheel's handle or null */
  activeWheel: null,

  /**
   * registerPhoneApp({id, name, icon, order, render(container), onOpen, onClose, badge}) —
   * adds an app to the in-game phone (replaces an app with the same id). Emits `ui:phoneapp`.
   */
  registerPhoneApp(app) {
    if (!app || !app.id) return;
    const i = phoneApps.findIndex((a) => a.id === app.id);
    if (i >= 0) phoneApps.splice(i, 1);
    phoneApps.push(app);
    phoneApps.sort((a, b) => (a.order || 0) - (b.order || 0));
    G.events.emit('ui:phoneapp', { app });
  },

  /** registered phone apps, sorted by order */
  phoneApps,
};

export function openChoice(kind, opts) {
  const o = opts || {};
  const choices = o.choices && o.choices.length ? o.choices : [{ label: 'OK' }];
  if (ui.activeDialog) ui.activeDialog.choose(-1);
  return new Promise((resolve) => {
    let done = false;
    const ctl = { options: o, kind, choose: null };
    ctl.choose = (i) => {
      if (done) return;
      done = true;
      if (ui.activeDialog === ctl) ui.activeDialog = null;
      if (ui.panelOpen === kind) ui.closePanel();
      const c = choices[i];
      if (c && typeof c.action === 'function') {
        try {
          c.action(c);
        } catch (err) {
          reportError(err, 'ui', kind + '.action');
        }
      }
      resolve(i);
    };
    ui.activeDialog = ctl;
    if (!ui.openPanel(kind, { o, choices, choose: ctl.choose })) ctl.choose(-1);
  });
}

Object.assign(ui, api);
// keep the accessor (Object.assign copies getters as values)
Object.defineProperty(ui, 'panelContainer', { get: () => container, configurable: true });

// ------------------------------------------------------------------------------------------------
// Built-in panels
// ------------------------------------------------------------------------------------------------

ui.registerPanel('dialog', {
  modal: true,
  className: 'mg-dialog',
  open(body, data) {
    const o = data.o;
    const top = el('div', { class: 'mg-dlg-top' });
    const col = typeof o.color === 'number' ? '#' + o.color.toString(16).padStart(6, '0') : o.color || '';
    if (col) body.style.setProperty('--dlg-c', col);
    else body.style.removeProperty('--dlg-c');
    if (o.speaker || o.icon || o.portrait) {
      const face = el('div', { class: 'mg-dlg-face' });
      if (o.portrait && !o.icon) face.appendChild(el('span', { class: 'mg-dlg-init', text: String(o.portrait).slice(0, 2) }));
      else face.innerHTML = icon(o.icon || 'person', 26);
      top.appendChild(face);
    }
    const who = el('div', { class: 'mg-dlg-who' });
    if (o.speaker) who.appendChild(el('div', { class: 'mg-dlg-sp', text: o.speaker }));
    if (o.title) who.appendChild(el('div', { class: 'mg-dlg-title', text: o.title }));
    top.appendChild(who);
    if (o.speaker || o.title || o.icon || o.portrait) body.appendChild(top);
    const tx = el('div', { class: 'mg-dlg-tx' });
    body.appendChild(tx);
    const ch = el('div', { class: 'mg-dlg-ch typing' });
    data.choices.forEach((c, i) => {
      const b = button(c.label, { icon: c.icon || (data.choices.length > 1 ? 'chevron_right' : null), variant: c.style || (i === 0 ? 'primary' : 'glass'), block: true });
      b.style.setProperty('--i', String(i));
      if (c.sub) b.insertAdjacentHTML('beforeend', '<span class="mg-dlg-csub">' + esc(c.sub) + '</span>');
      if (c.disabled) b.classList.add('disabled');
      onTap(b, () => {
        if (!typer.done) finishTyping();
        data.choose(i);
      });
      ch.appendChild(b);
    });
    body.appendChild(ch);
    tx.addEventListener('pointerdown', () => finishTyping());
    if (Number.isFinite(o.speed) && o.speed > 0) typer.rate = o.speed;
    else typer.rate = 48;
    startTyping(tx, o.text || '', () => ch.classList.remove('typing'));
    this._choose = data.choose;
  },
  close() {
    const choose = this._choose;
    this._choose = null;
    typer.node = null;
    typer.done = true;
    if (choose) choose(-1);
  },
});

ui.registerPanel('confirm', {
  modal: true,
  layout: 'center',
  className: 'mg-confirm',
  open(body, data) {
    const o = data.o;
    if (o.danger) body.classList.add('danger');
    body.appendChild(el('div', { class: 'mg-cf-ic', html: icon(o.icon || (o.danger ? 'warning' : 'help'), 26) }));
    if (o.title) body.appendChild(el('div', { class: 'mg-title', text: o.title }));
    if (o.text) body.appendChild(el('div', { class: 'mg-cf-tx', text: o.text }));
    const row = el('div', { class: 'mg-cf-btns' });
    // visual order: cancel (index 1) left, OK (index 0) right
    row.appendChild(onTap(button(data.choices[1].label, { variant: 'glass' }), () => data.choose(1)));
    row.appendChild(onTap(button(data.choices[0].label, { variant: data.choices[0].style }), () => data.choose(0)));
    body.appendChild(row);
    this._choose = data.choose;
  },
  close() {
    const choose = this._choose;
    this._choose = null;
    if (choose) choose(-1);
  },
});

ui.registerPanel('wheel', {
  layout: 'overlay',
  className: 'mg-wheel-host',
  sound: false,
  open(body, data) {
    const o = data.opts;
    const items = data.items;
    wheel.opts = o;
    wheel.items = items;
    wheel.nodes = [];
    wheel.hover = -1;
    wheel.pointer = -1;
    wheel.dragged = false;
    const g = wheelGeometry(items.length);
    wheel.rIn = g.rIn;
    wheel.rOut = g.rOut;
    const D = Math.round(g.rOut * 2 + 40);
    const node = el('div', { class: 'mg-wheel' });
    node.style.setProperty('--d', D + 'px');
    node.style.setProperty('--c', Math.round(g.rIn * 2 - 8) + 'px');
    const c = D / 2;
    const n = items.length;
    const step = (Math.PI * 2) / n;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ring');
    svg.setAttribute('viewBox', '0 0 ' + D + ' ' + D);
    svg.setAttribute('width', String(D));
    svg.setAttribute('height', String(D));
    const ring = document.createElementNS(NS, 'path');
    ring.setAttribute('d', sectorPath(c, c, g.rIn, g.rOut, 0, Math.PI * 2 - 0.0001));
    ring.setAttribute('fill', 'rgba(14,17,30,0.86)');
    ring.setAttribute('stroke', 'rgba(255,255,255,0.12)');
    svg.appendChild(ring);
    for (let i = 0; i < n; i++) {
      const sep = document.createElementNS(NS, 'path');
      const a = (i + 0.5) * step;
      sep.setAttribute('d', 'M' + (c + Math.sin(a) * (g.rIn + 6)).toFixed(1) + ' ' + (c - Math.cos(a) * (g.rIn + 6)).toFixed(1) + 'L' + (c + Math.sin(a) * (g.rOut - 6)).toFixed(1) + ' ' + (c - Math.cos(a) * (g.rOut - 6)).toFixed(1));
      sep.setAttribute('stroke', 'rgba(255,255,255,0.08)');
      sep.setAttribute('stroke-width', '1.5');
      if (n > 1) svg.appendChild(sep);
    }
    const hl = document.createElementNS(NS, 'path');
    hl.setAttribute('class', 'hl');
    hl.setAttribute('d', sectorPath(c, c, g.rIn + 2, g.rOut + 4, -step / 2 + 0.02, step / 2 - 0.02));
    hl.setAttribute('fill', 'rgba(255,61,113,0.28)');
    hl.setAttribute('stroke', '#FF3D71');
    hl.setAttribute('stroke-width', '2');
    hl.style.opacity = '0';
    svg.appendChild(hl);
    node.appendChild(svg);
    wheel.hl = hl;
    const rItem = (g.rIn + g.rOut) / 2;
    for (let i = 0; i < n; i++) {
      const it = items[i];
      const a = i * step;
      const b = el('div', { class: 'mg-wheel-item' + (it.disabled ? ' disabled' : '') + (o.current !== undefined && it.id === o.current ? ' cur' : ''), html: icon(it.icon || 'dot', 26) });
      b.style.transform = 'translate(' + (Math.sin(a) * rItem).toFixed(1) + 'px,' + (-Math.cos(a) * rItem).toFixed(1) + 'px)';
      b.appendChild(el('div', { class: 'wl', text: it.label || '' }));
      if (it.badge !== undefined && it.badge !== null && it.badge !== '') b.appendChild(el('span', { class: 'mg-badge wb', text: String(it.badge) }));
      onTap(b, () => wheelSelect(i), { sound: false });
      b.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse' && !it.disabled) wheelHover(i);
      });
      node.appendChild(b);
      wheel.nodes.push(b);
    }
    if ((Math.PI * 2 * rItem) / Math.max(1, n) < 108) node.classList.add('compact');
    let curIt = null;
    for (let i = 0; i < n; i++) if (o.current !== undefined && items[i].id === o.current) curIt = items[i];
    wheel.curItem = curIt;
    const center = el('div', { class: 'mg-wheel-center' });
    center.appendChild(el('div', { class: 'wt', text: o.title || '' }));
    wheel.nameNode = el('div', { class: 'wn', text: curIt ? curIt.label || '' : '選択' });
    wheel.subNode = el('div', { class: 'ws', text: curIt ? itemSub(curIt) : '' });
    const t0 = wheel.nameNode.textContent;
    wheel.nameNode.style.fontSize = t0.length > 9 ? '11.5px' : t0.length > 6 ? '13px' : '';
    center.appendChild(wheel.nameNode);
    center.appendChild(wheel.subNode);
    onTap(center, () => cancelWheel(), { sound: false });
    node.appendChild(center);
    body.appendChild(node);
    body.appendChild(el('div', { class: 'mg-wheel-hint', text: G.input.isTouch ? '指をスライドして選択 / 中央をタップで閉じる' : 'クリックで選択 / 数字キー 1〜9 / Esc で閉じる' }));
    // geometry in frame px for drag-select
    const r = ui.root.getBoundingClientRect();
    wheel.cx = r.left + r.width / 2;
    wheel.cy = r.top + r.height * 0.52;
    body.addEventListener('pointerdown', (e) => {
      if (e.target === body) cancelWheel();
    });
    wheel.moveFn = (e) => {
      const dx = e.clientX - wheel.cx;
      const dy = e.clientY - wheel.cy;
      if (dx * dx + dy * dy > wheel.rIn * wheel.rIn * 0.5) wheel.dragged = true;
      if (e.pointerType !== 'mouse' || e.buttons) wheelHover(wheelIndexAt(e.clientX, e.clientY));
    };
    wheel.upFn = (e) => {
      if (e.pointerType === 'mouse') return;
      if (wheel.dragged && wheel.hover >= 0) wheelSelect(wheel.hover);
      wheel.dragged = false;
    };
    wheel.keyFn = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelWheel();
      } else if (e.key >= '1' && e.key <= '9') {
        const i = e.key.charCodeAt(0) - 49;
        if (i < items.length) wheelSelect(i);
      }
    };
    document.addEventListener('pointermove', wheel.moveFn, true);
    document.addEventListener('pointerup', wheel.upFn, true);
    window.addEventListener('keydown', wheel.keyFn, true);
    if (o.slowmo !== false && G.time.pushScale && !G.time.paused) wheel.release = G.time.pushScale(0.25);
    if (G.audio) G.audio.play('whoosh', { volume: 0.35, pitch: 1.4 });
  },
  close() {
    document.removeEventListener('pointermove', wheel.moveFn, true);
    document.removeEventListener('pointerup', wheel.upFn, true);
    window.removeEventListener('keydown', wheel.keyFn, true);
    if (wheel.release) {
      wheel.release();
      wheel.release = null;
    }
    const cancelled = wheel.opts && wheel.cancelled;
    const o = wheel.opts;
    wheel.opts = null;
    wheel.items = [];
    wheel.nodes = [];
    wheel.hl = null;
    wheel.nameNode = wheel.subNode = null;
    wheel.cancelled = false;
    ui.activeWheel = null;
    if (cancelled && o && typeof o.onCancel === 'function') {
      try {
        o.onCancel();
      } catch (err) {
        reportError(err, 'ui', 'wheel.onCancel');
      }
    }
  },
});

function cancelWheel() {
  if (ui.panelOpen !== 'wheel') return;
  wheel.cancelled = true;
  ui.closePanel();
}

export function initPanels() {
  injectCSS('panels', CSS);
  trackPointers();
  registerListPanel();
}

export { esc };
