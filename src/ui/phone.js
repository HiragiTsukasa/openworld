// MUGEN CITY — in-game phone (G.phone, ARCHITECTURE §18).
//
// FOUNDATION STUB — to be replaced by the `ui` module (keep the API). A bottom-sheet "phone"
// with a grid of the apps registered through `G.ui.registerPhoneApp({id, name, icon, order,
// render(container), onOpen, onClose, badge})`. Registering `G.phone` makes hud.js hand the
// `phone` button over to this system.
//
//   G.phone.open(appId?), G.phone.close(), G.phone.toggle(), G.phone.isOpen, G.phone.app
// Built-in apps: マップ (full map), 設定 (settings). Other modules add their own (news, creative…).

import { G, registerSystem, reportError } from '../core/game.js';
import { ui, el, icon, onTap } from './theme.js';

let bodyNode = null;
let current = null;

function header(title, onBack) {
  const head = el('div', { class: 'mg-sheet-head' });
  if (onBack) head.appendChild(onTap(el('div', { class: 'mg-icon-btn', html: icon('back', 22) }), onBack));
  head.appendChild(el('div', { class: 'mg-title', text: title }));
  const clock = el('div', { class: 'mg-sub', text: clockText(), style: 'font-variant-numeric:tabular-nums' });
  head.appendChild(clock);
  head.appendChild(onTap(el('div', { class: 'mg-icon-btn', html: icon('close', 22) }), () => ui.closePanel()));
  return head;
}

function clockText() {
  const h = G.time.hour;
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

function closeApp() {
  const app = current;
  if (!app) return;
  current = null;
  phone.app = null;
  try {
    if (typeof app.onClose === 'function') app.onClose();
  } catch (err) {
    reportError(err, 'phone', 'onClose:' + app.id);
  }
}

function showHome() {
  closeApp();
  const body = bodyNode;
  if (!body) return;
  body.textContent = '';
  body.appendChild(header('スマホ'));
  const grid = el('div', { class: 'mg-apps mg-scroll mg-sheet-body' });
  const apps = ui.phoneApps || [];
  if (apps.length === 0) grid.appendChild(el('div', { class: 'mg-sub', text: 'アプリがありません', style: 'grid-column:1/-1;padding:14px;text-align:center' }));
  for (let i = 0; i < apps.length; i++) {
    const app = apps[i];
    const node = el('div', { class: 'mg-app' });
    node.appendChild(el('div', { class: 'ic', html: icon(app.icon || 'dot', 26) }));
    node.appendChild(el('div', { text: app.name || app.id }));
    let badge = 0;
    try {
      badge = typeof app.badge === 'function' ? app.badge() : app.badge;
    } catch (err) {
      reportError(err, 'phone', 'badge:' + app.id);
    }
    if (badge) node.appendChild(el('div', { class: 'mg-badge', text: String(badge) }));
    onTap(node, () => showApp(app));
    grid.appendChild(node);
  }
  body.appendChild(grid);
}

function showApp(app) {
  closeApp();
  const body = bodyNode;
  if (!body || !app) return;
  if (G.audio) G.audio.play('ui_tap');
  // launcher apps (no render): run onOpen only — they usually open another panel
  if (typeof app.render !== 'function') {
    try {
      if (typeof app.onOpen === 'function') app.onOpen();
    } catch (err) {
      reportError(err, 'phone', 'onOpen:' + app.id);
    }
    return;
  }
  body.textContent = '';
  body.appendChild(header(app.name || app.id, showHome));
  const content = el('div', { class: 'mg-scroll mg-sheet-body' });
  body.appendChild(content);
  current = app;
  phone.app = app.id;
  try {
    if (typeof app.onOpen === 'function') app.onOpen();
    app.render(content);
  } catch (err) {
    reportError(err, 'phone', 'render:' + app.id);
  }
}

export const phone = registerSystem({
  name: 'phone',
  order: 28,
  stub: true,
  runWhenPaused: true,

  /** id of the app on screen, or null (home / closed) */
  app: null,

  /** true while the phone is open */
  get isOpen() {
    return ui.panelOpen === 'phone';
  },

  /** open(appId?) → true when the phone was opened (directly in an app when `appId` is given). */
  open(appId) {
    if (ui.panelOpen !== 'phone' && !ui.openPanel('phone')) return false;
    if (appId) {
      const app = (ui.phoneApps || []).find((a) => a.id === appId);
      if (app) showApp(app);
    }
    return true;
  },

  /** close() */
  close() {
    if (ui.panelOpen === 'phone') ui.closePanel();
  },

  /** toggle() */
  toggle() {
    if (ui.panelOpen === 'phone') ui.closePanel();
    else if (!ui.panelOpen) this.open();
  },

  /** refresh() — re-renders the home screen (badges) or the open app. */
  refresh() {
    if (!bodyNode) return;
    if (current) showApp(current);
    else showHome();
  },

  init() {
    ui.registerPanel('phone', {
      open(body) {
        bodyNode = body;
        showHome();
        if (G.audio) G.audio.play('phone_open');
      },
      close() {
        closeApp();
        bodyNode = null;
      },
    });
    ui.registerPhoneApp({ id: 'map', name: 'マップ', icon: 'map', order: 10, onOpen: () => (G.minimap && G.minimap.open ? G.minimap.open() : ui.notify('マップは利用できません', { type: 'bad' })) });
    ui.registerPhoneApp({ id: 'settings', name: '設定', icon: 'gear', order: 90, onOpen: () => (G.menus && G.menus.openSettings ? G.menus.openSettings() : ui.notify('設定は利用できません', { type: 'bad' })) });
  },

  update() {
    if (!G.input.btn('phone').pressed || G.time.paused) return;
    if (G.menus && G.menus.titleShown) return;
    const p = G.player;
    if (p && (p.state === 'dead' || p.state === 'busted')) return;
    this.toggle();
  },
});

export default phone;
