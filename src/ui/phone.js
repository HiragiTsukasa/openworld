// MUGEN CITY — in-game smartphone (G.phone === G.ui.phone, ARCHITECTURE §18).
//
// A portrait phone that slides up over the game: status bar (game clock, weather, signal,
// the island's famous ∞ battery), home screen (clock widget + grid of the apps registered with
// `G.ui.registerPhoneApp({id, name, icon, color, order, render(container, nav), onOpen, onClose,
// badge, fill})`, sorted by order, with badges), app pages with a header + back navigation
// (page stack), a notification shade (pull down / tap the status bar) fed by `news` events and
// every `G.ui.notify`, and a bottom nav bar (戻る / ホーム / 閉じる). While open the game runs at
// 60 % speed and the input context is 'menu'.
//
//   G.phone.open(appId?) / close() / toggle() / isOpen / app / refresh()
//   G.phone.push({title, render(container, nav), fill, onLeave}) / back() / home()
//   G.phone.openShade() / closeShade() / shadeOpen / notifications / unread / clearNotifications()
//   G.phone.addContact({id, name, icon, color, sub, onCall(contact)}) / removeContact(id) / contacts
//   G.phone.createApp({...}) / G.phone.views.{list, grid, detail, section, tabs}   (phoneapps.js)
//
// Apps without `render` are launchers: the phone closes and `onOpen()` runs (map, camera …).

import { G, registerSystem, reportError } from '../core/game.js';
import { ui, el, icon, esc, onTap, injectCSS, iconButton } from './theme.js';
import { skylineSVG, emblemSVG } from './art.js';
import { initPhoneApps, contacts, views, createApp, addContact, removeContact, CATEGORY_LABEL } from './phoneapps.js';
import { fitText, fitOverflow } from './listpanel.js';

const CSS = `
.mg-phone-host{display:flex;align-items:flex-end;justify-content:center;padding:calc(var(--sat,0px) + 12px) 10px calc(var(--sab,0px) + 8px);
  background:linear-gradient(180deg,rgba(3,5,12,.18),rgba(3,5,12,.58));animation:mg-fade-in .2s both}
.mg-ph{position:relative;width:min(100%,410px);height:min(100%,880px);border-radius:46px;padding:7px;flex:none;
  background:linear-gradient(160deg,#2b3047,#0d0f1a 40%,#171a2b);box-shadow:0 30px 80px rgba(0,0,0,.65),0 0 0 1px rgba(0,0,0,.9),inset 0 0 0 1.5px rgba(255,255,255,.16);
  animation:mg-ph-up .34s cubic-bezier(.2,.95,.3,1.04) both}
@keyframes mg-ph-up{from{transform:translateY(105%)}to{transform:translateY(0)}}
.mg-ph.out{animation:mg-ph-down .22s ease-in both}
@keyframes mg-ph-down{to{transform:translateY(105%)}}
.mg-ph-scr{position:relative;width:100%;height:100%;border-radius:39px;overflow:hidden;background:#05060d;display:flex;flex-direction:column;
  color:var(--mg-text);isolation:isolate}
.mg-ph-wall{position:absolute;inset:0;z-index:-1;background:
  radial-gradient(120% 55% at 85% 8%,rgba(255,61,113,.45),transparent 60%),radial-gradient(90% 50% at 0% 30%,rgba(45,226,230,.28),transparent 65%),
  linear-gradient(180deg,#151a3d 0%,#2a1846 42%,#47204a 62%,#1a0d22 80%,#07060c 100%)}
.mg-ph-wall .sk{position:absolute;left:0;right:0;bottom:0;height:34%}
.mg-ph-wall .sk::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,transparent 40%,rgba(5,5,10,.75))}
.mg-ph-wall .moon{position:absolute;right:16%;top:14%;width:46px;height:46px;border-radius:50%;background:radial-gradient(circle at 40% 40%,#fff6e0,#ffd9a8 60%,rgba(255,200,150,0) 72%);
  box-shadow:0 0 40px rgba(255,210,160,.45)}
.mg-ph-scr.app .mg-ph-wall::after{content:"";position:absolute;inset:0;background:rgba(7,8,16,.94)}
.mg-ph-scr.app .mg-ph-wall .moon,.mg-ph-scr.app .mg-ph-wall .sk{display:none}
.mg-ph-sb{position:relative;z-index:3;flex:none;height:46px;display:flex;align-items:center;justify-content:space-between;padding:6px 26px 0 30px;
  font:700 14.5px/1 var(--mg-num);font-variant-numeric:tabular-nums;pointer-events:auto;cursor:pointer;touch-action:none}
.mg-ph-sb .l,.mg-ph-sb .r{display:flex;align-items:center;gap:6px;min-width:84px}
.mg-ph-sb .r{justify-content:flex-end}
.mg-ph-sb .isl{position:absolute;left:50%;top:9px;width:96px;height:28px;margin-left:-48px;border-radius:15px;background:#000;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.05);display:flex;align-items:center;justify-content:flex-end;padding-right:9px}
.mg-ph-sb .isl i{width:9px;height:9px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#3a4a7a,#0b0f1d)}
.mg-ph-sb .dot{width:7px;height:7px;border-radius:50%;background:var(--mg-coral);box-shadow:0 0 8px var(--mg-coral)}
.mg-ph-sb .bat{display:flex;align-items:center;gap:3px;font-size:12px}
.mg-ph-sb .bat b{display:flex;align-items:center;justify-content:center;width:27px;height:14px;border-radius:4px;border:1.5px solid rgba(255,255,255,.85);
  font:900 12px/1 var(--mg-num);color:#fff;position:relative}
.mg-ph-sb .bat b::after{content:"";position:absolute;right:-4px;top:3px;width:2px;height:5px;border-radius:0 2px 2px 0;background:rgba(255,255,255,.85)}
.mg-ph-view{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
.mg-ph-home{flex:1;min-height:0;padding:8px 18px 8px}
.mg-ph-w{padding:18px 6px 20px;text-align:left}
.mg-ph-w .tm{font:200 66px/1 var(--mg-num);letter-spacing:-.02em;font-variant-numeric:tabular-nums;text-shadow:0 4px 24px rgba(0,0,0,.35)}
.mg-ph-w .dt{margin-top:8px;display:flex;align-items:center;gap:7px;font-size:14px;font-weight:700;color:rgba(255,255,255,.9)}
.mg-ph-w .lc{margin-top:4px;font-size:12.5px;color:rgba(255,255,255,.65);display:flex;align-items:center;gap:5px}
.mg-ph-note{display:flex;align-items:center;gap:10px;margin:0 2px 16px;padding:10px 12px;border-radius:16px;background:rgba(10,12,26,.55);
  border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);pointer-events:auto;cursor:pointer;font-size:13px}
.mg-ph-note .tx{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-ph-note .n{font:800 12px var(--mg-num);color:var(--mg-coral)}
.mg-ph-apps{display:grid;grid-template-columns:repeat(4,1fr);gap:16px 4px;padding:2px 0 12px}
.mg-ph-app{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:auto;cursor:pointer;touch-action:manipulation;
  font:700 11.5px/1.2 var(--mg-font);color:#fff;text-align:center;text-shadow:0 1px 3px rgba(0,0,0,.6);animation:mg-pop .3s both;animation-delay:calc(var(--i) * 22ms)}
.mg-ph-app .ic{width:58px;height:58px;border-radius:17px;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(155deg,color-mix(in srgb,var(--c) 92%,#fff),color-mix(in srgb,var(--c) 68%,#0a0618));
  box-shadow:0 8px 18px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.35),inset 0 -2px 0 rgba(0,0,0,.15);transition:transform .1s}
.mg-ph-app .ic svg{filter:drop-shadow(0 1px 1px rgba(0,0,0,.25))}
.mg-ph-app:active .ic{transform:scale(.9)}
.mg-ph-app{min-width:0}
.mg-tabs.mg-more-r{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 44px),rgba(0,0,0,.08));mask-image:linear-gradient(90deg,#000 calc(100% - 44px),rgba(0,0,0,.08))}
.mg-tabs.mg-more-l{-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px);mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px)}
.mg-tabs.mg-more-l.mg-more-r{-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px,#000 calc(100% - 44px),rgba(0,0,0,.08));mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px,#000 calc(100% - 44px),rgba(0,0,0,.08))}

.mg-ph-app .nm{width:100%;display:flex;justify-content:center;white-space:nowrap;letter-spacing:-.01em}
.mg-ph-app .nm span{display:inline-block;flex:none;transform-origin:50% 50%}
.mg-ph-app .mg-badge{position:absolute;top:-5px;right:calc(50% - 36px)}
.mg-ph-page{flex:1;min-height:0;display:flex;flex-direction:column;animation:mg-ph-in .22s cubic-bezier(.2,.9,.3,1) both}
.mg-ph-page.back{animation-name:mg-ph-back}
@keyframes mg-ph-in{from{transform:translateX(22px);opacity:0}to{transform:none;opacity:1}}
@keyframes mg-ph-back{from{transform:translateX(-22px);opacity:0}to{transform:none;opacity:1}}
.mg-ph-hd{flex:none;display:flex;align-items:center;gap:8px;padding:2px 12px 10px 8px;border-bottom:1px solid rgba(255,255,255,.07)}
.mg-ph-hd .mg-icon-btn{background:transparent;border-color:transparent;box-shadow:none}
.mg-ph-hd .ai{width:30px;height:30px;border-radius:9px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(155deg,color-mix(in srgb,var(--c) 92%,#fff),color-mix(in srgb,var(--c) 65%,#0a0618))}
.mg-ph-hd .tt{flex:1;min-width:0;font-size:18px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.03em}
.mg-ph-bd{flex:1;min-height:0;padding:12px 14px 14px}
.mg-ph-bd.fill{display:flex;flex-direction:column;overflow:hidden;padding-bottom:6px}
.mg-ph-nav{position:relative;z-index:3;flex:none;height:56px;display:flex;align-items:center;justify-content:space-around;padding:0 26px 4px;
  background:linear-gradient(180deg,rgba(5,6,12,0),rgba(5,6,12,.55))}
.mg-ph-nav button{width:64px;height:46px;border:0;border-radius:16px;background:transparent;color:rgba(255,255,255,.82);display:flex;align-items:center;
  justify-content:center;pointer-events:auto;cursor:pointer;touch-action:manipulation}
.mg-ph-nav button:active{background:rgba(255,255,255,.1)}
.mg-ph-nav .home i{display:block;width:22px;height:22px;border-radius:50%;border:2.5px solid rgba(255,255,255,.85)}
.mg-ph-shade{position:absolute;left:0;right:0;top:0;bottom:0;z-index:5;display:flex;flex-direction:column;padding:50px 12px 0;
  background:rgba(8,10,22,.9);backdrop-filter:blur(18px) saturate(130%);-webkit-backdrop-filter:blur(18px) saturate(130%);
  transform:translateY(-102%);transition:transform .28s cubic-bezier(.2,.9,.3,1);pointer-events:auto}
.mg-ph-shade.on{transform:translateY(0)}
.mg-ph-shade .sh{display:flex;align-items:center;gap:10px;padding:4px 6px 12px}
.mg-ph-shade .sh .tt{flex:1;font-size:20px;font-weight:900;letter-spacing:.05em}
.mg-ph-shade .ls{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;padding:2px 2px 10px}
.mg-ph-ntf{display:flex;gap:11px;align-items:flex-start;padding:11px 12px;border-radius:16px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.07);
  animation:mg-slide-down .22s both}
.mg-ph-ntf .ic{width:34px;height:34px;border-radius:11px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;
  background:color-mix(in srgb,var(--c,#2DE2E6) 70%,#101020)}
.mg-ph-ntf .tx{flex:1;min-width:0;font-size:13.5px;line-height:1.5}
.mg-ph-ntf .tx small{display:block;font-size:11.5px;color:var(--mg-dim);margin-top:2px}
.mg-ph-shade .grip{flex:none;height:40px;display:flex;align-items:center;justify-content:center;cursor:pointer;touch-action:none}
.mg-ph-shade .grip i{width:44px;height:5px;border-radius:3px;background:rgba(255,255,255,.4)}
@media (max-height:700px){.mg-ph-home{padding:4px 14px 6px}.mg-ph-w{display:grid;grid-template-columns:auto 1fr;column-gap:12px;align-items:center;padding:4px 6px 12px}
  .mg-ph-w .tm{grid-row:1/3;font-size:44px}.mg-ph-w .dt{margin-top:0;font-size:13px}.mg-ph-w .lc{margin-top:2px;font-size:12px}
  .mg-ph-note{margin-bottom:12px;padding:8px 11px}.mg-ph-apps{gap:10px 4px;padding-bottom:6px}.mg-ph-app{gap:5px}.mg-ph-app .ic{width:50px;height:50px;border-radius:15px}}
@media (max-height:600px){.mg-ph-w{display:none}}
/* narrow phones: the price / value column and the row icon give the label more room */
@media (max-width:380px){.mg-ph-bd .mg-row{gap:9px;padding:8px 10px}.mg-ph-bd .mg-row-icon{width:34px;height:34px;border-radius:10px}
  .mg-ph-bd .mg-row-price{font-size:13.5px}.mg-ph-bd .mg-row-value{font-size:13px}.mg-ph-bd{padding-left:12px;padding-right:12px}}
`;

const P = {
  host: null,
  scr: null,
  view: null,
  shade: null,
  sbClock: null,
  sbDot: null,
  stack: [],
  app: null,
  timeRelease: null,
  clock: '',
  homeClock: null,
  homeDate: null,
  noteNode: null,
  fitObs: null,
  fitDirty: false,
};
const notifications = [];
let unread = 0;

function clockText(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  if (G.settings && G.settings.get('clock24', true) === false) {
    const ap = hh < 12 ? '午前' : '午後';
    return ap + ' ' + (hh % 12 === 0 ? 12 : hh % 12) + ':' + String(mm).padStart(2, '0');
  }
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

const WEATHER = { clear: ['晴れ', 'sun'], cloudy: ['くもり', 'cloud'], rain: ['雨', 'rain'], storm: ['嵐', 'storm'], fog: ['霧', 'fog'], snow: ['雪', 'snow'] };

function weatherInfo() {
  const w = (G.weather && G.weather.current) || 'clear';
  const h = G.time.hour;
  const night = h < 5.5 || h >= 18.75;
  const base = WEATHER[w] || WEATHER.clear;
  let ic = base[1];
  if (night && w === 'clear') ic = 'moon';
  else if (night && w === 'cloudy') ic = 'cloud_moon';
  else if (!night && w === 'cloudy') ic = 'cloud_sun';
  // a believable island temperature: warm afternoons, cool nights, rain / snow cool it down
  const t = Math.round(22 + 6 * Math.sin(((h - 9) / 24) * Math.PI * 2) - (w === 'rain' || w === 'storm' ? 4 : 0) - (w === 'snow' ? 22 : 0) - (w === 'fog' ? 2 : 0));
  return { label: base[0], icon: ic, temp: t };
}

function badgeOf(app) {
  try {
    const b = typeof app.badge === 'function' ? app.badge() : app.badge;
    return b ? String(b) : '';
  } catch (err) {
    reportError(err, 'phone', 'badge:' + app.id);
    return '';
  }
}

const APP_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#14b8a6', '#f97316', '#64748b'];

function appColor(app, i) {
  return app.color || APP_COLORS[i % APP_COLORS.length];
}

// ------------------------------------------------------------------------------------------------
// shell
// ------------------------------------------------------------------------------------------------

function build(body) {
  P.host = body;
  body.textContent = '';
  const ph = el('div', { class: 'mg-ph' });
  const scr = el('div', { class: 'mg-ph-scr' });
  const wall = el('div', { class: 'mg-ph-wall', html: '<div class="moon"></div><div class="sk">' + skylineSVG({ seed: 23, width: 420, height: 170, back: 'rgba(130,70,170,.32)', color: '#0b0a16' }) + '</div>' });
  scr.appendChild(wall);
  // status bar
  const sb = el('div', { class: 'mg-ph-sb', attrs: { role: 'button', 'aria-label': '通知を表示' } });
  const l = el('div', { class: 'l' });
  P.sbClock = el('span', { text: clockText(G.time.hour) });
  l.appendChild(P.sbClock);
  P.sbDot = el('i', { class: 'dot' });
  l.appendChild(P.sbDot);
  sb.appendChild(l);
  sb.appendChild(el('div', { class: 'isl', html: '<i></i>' }));
  const r = el('div', { class: 'r', html: icon('signal', 15) + icon('wifi', 15) + '<span class="bat"><b>∞</b></span>' });
  sb.appendChild(r);
  scr.appendChild(sb);
  bindShadePull(sb);
  P.view = el('div', { class: 'mg-ph-view' });
  scr.appendChild(P.view);
  if (P.fitObs) P.fitObs.disconnect();
  P.fitObs = typeof MutationObserver === 'function' ? new MutationObserver(() => (P.fitDirty = true)) : null;
  if (P.fitObs) P.fitObs.observe(P.view, { childList: true, subtree: true, characterData: true });
  // nav bar
  const nav = el('div', { class: 'mg-ph-nav' });
  const nb = (cls, html, label, fn) => {
    const b = el('button', { class: cls, html, attrs: { type: 'button', 'aria-label': label } });
    onTap(b, fn);
    nav.appendChild(b);
    return b;
  };
  nb('back', icon('back', 22), '戻る', () => phone.back());
  nb('home', '<i></i>', 'ホーム', () => phone.home());
  nb('close', icon('chevron_down', 24), '閉じる', () => phone.close());
  scr.appendChild(nav);
  // notification shade
  const shade = el('div', { class: 'mg-ph-shade' });
  P.shade = shade;
  scr.appendChild(shade);
  ph.appendChild(scr);
  body.appendChild(ph);
  P.scr = scr;
  P.dev = ph;
  // backdrop tap closes (the overlay layout has no automatic backdrop)
  body.addEventListener('pointerdown', (e) => {
    if (e.target === body) phone.close();
  });
  syncDot();
}

function bindShadePull(node) {
  let pid = -1;
  let y0 = 0;
  node.addEventListener('pointerdown', (e) => {
    pid = e.pointerId;
    y0 = e.clientY;
    try {
      node.setPointerCapture(pid);
    } catch (_) {
      /* ignore */
    }
  });
  node.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pid) return;
    pid = -1;
    const dy = e.clientY - y0;
    if (dy > 24 || Math.abs(dy) < 10) phone.openShade();
  });
  node.addEventListener('pointercancel', () => (pid = -1));
}

function syncDot() {
  if (P.sbDot) P.sbDot.style.display = unread > 0 ? '' : 'none';
}

function closeCurrentApp() {
  const app = P.app;
  P.app = null;
  phone.app = null;
  for (let i = P.stack.length - 1; i >= 0; i--) {
    const pg = P.stack[i];
    if (typeof pg.onLeave === 'function') {
      try {
        pg.onLeave();
      } catch (err) {
        reportError(err, 'phone', 'onLeave');
      }
    }
  }
  P.stack.length = 0;
  if (app && typeof app.onClose === 'function') {
    try {
      app.onClose();
    } catch (err) {
      reportError(err, 'phone', 'onClose:' + app.id);
    }
  }
}

function showHome(backAnim) {
  closeCurrentApp();
  const v = P.view;
  if (!v) return;
  v.textContent = '';
  P.scr.classList.remove('app');
  const home = el('div', { class: 'mg-ph-home mg-scroll' + (backAnim ? ' mg-ph-page back' : '') });
  const w = el('div', { class: 'mg-ph-w' });
  const wi = weatherInfo();
  P.homeClock = el('div', { class: 'tm', text: clockText(G.time.hour) });
  w.appendChild(P.homeClock);
  P.homeDate = el('div', { class: 'dt', html: icon(wi.icon, 18) + '<span>' + esc(G.time.day + '日目 ・ ' + wi.label + ' ' + wi.temp + '°C') + '</span>' });
  w.appendChild(P.homeDate);
  let dn = '';
  try {
    const p = G.player;
    const d = p && p.pos && G.world && G.world.districtAt ? G.world.districtAt(p.pos.x, p.pos.z) : null;
    dn = (d && d.name) || '';
  } catch (_) {
    dn = '';
  }
  w.appendChild(el('div', { class: 'lc', html: icon('pin', 14) + '<span>' + esc(dn ? '無限島 ・ ' + dn : '無限島') + '</span>' }));
  home.appendChild(w);
  if (notifications.length) {
    const n0 = notifications[0];
    const note = el('div', { class: 'mg-ph-note', attrs: { role: 'button' } });
    note.innerHTML = icon(n0.kind === 'news' ? 'news' : n0.icon || 'bell', 18) + '<span class="tx">' + esc(n0.text) + '</span>' + (unread > 0 ? '<span class="n">' + unread + '件</span>' : '');
    onTap(note, () => phone.openShade());
    home.appendChild(note);
  }
  const grid = el('div', { class: 'mg-ph-apps' });
  const apps = ui.phoneApps || [];
  if (!apps.length) grid.appendChild(el('div', { class: 'mg-empty', text: 'アプリがありません', style: 'grid-column:1/-1' }));
  apps.forEach((app, i) => {
    const node = el('div', { class: 'mg-ph-app', attrs: { role: 'button', 'data-app': app.id } });
    node.style.setProperty('--i', String(i));
    const ic = el('div', { class: 'ic', html: icon(app.icon || 'dot', 28) });
    ic.style.setProperty('--c', appColor(app, i));
    node.appendChild(ic);
    const nm = el('div', { class: 'nm' });
    nm.appendChild(el('span', { text: app.name || app.id }));
    node.appendChild(nm);
    const b = badgeOf(app);
    if (b) node.appendChild(el('span', { class: 'mg-badge', text: b }));
    onTap(node, () => openApp(app));
    grid.appendChild(node);
  });
  home.appendChild(grid);
  v.appendChild(home);
  // long app names (アクティビティ, クリエイティブ …) shrink (min 11 px), then condense, never "…"
  fitNames(grid);
  requestAnimationFrame(() => fitNames(grid));
}

/** home grid names: font down to 11 px, then a horizontal squeeze down to 78 %, then two lines */
function fitNames(grid) {
  if (!grid || !grid.isConnected) return;
  const list = grid.querySelectorAll('.nm span');
  for (let i = 0; i < list.length; i++) {
    const sp = list[i];
    const box = sp.parentNode;
    const cw = box.clientWidth;
    if (!cw) continue;
    sp.style.fontSize = '';
    sp.style.transform = '';
    sp.style.whiteSpace = '';
    let w = sp.offsetWidth;
    if (w <= cw) continue;
    const fs = parseFloat(getComputedStyle(sp).fontSize) || 11.5;
    const f = Math.max(11, Math.floor(((fs * cw) / w) * 2) / 2);
    sp.style.fontSize = f + 'px';
    w = sp.offsetWidth;
    if (w <= cw) continue;
    const k = cw / w;
    if (k >= 0.78) sp.style.transform = 'scaleX(' + k.toFixed(3) + ')';
    else {
      sp.style.whiteSpace = 'normal';
      sp.style.width = cw + 'px';
      sp.style.wordBreak = 'auto-phrase';
    }
  }
}

/** every cut text inside the open phone page gets fitted (fitOverflow) once the DOM settles */
function fitPage() {
  P.fitDirty = false;
  if (!P.view || !P.view.isConnected) return;
  try {
    fitOverflow(P.view, { skip: '.mg-ph-app .nm' });
  } catch (err) {
    reportError(err, 'phone', 'fit');
  }
}

function navFor(app) {
  return {
    app: app.id,
    push: (page) => phone.push(page),
    back: () => phone.back(),
    home: () => phone.home(),
    close: () => phone.close(),
    refresh: () => phone.refresh(),
    setTitle: (t) => {
      const tt = P.view && P.view.querySelector('.mg-ph-hd .tt');
      if (tt) {
        tt.textContent = t;
        fitText(tt, 13);
      }
    },
  };
}

function renderPage(backAnim) {
  const v = P.view;
  const app = P.app;
  const pg = P.stack[P.stack.length - 1];
  if (!v || !app || !pg) return;
  v.textContent = '';
  P.scr.classList.add('app');
  const page = el('div', { class: 'mg-ph-page' + (backAnim ? ' back' : '') });
  const hd = el('div', { class: 'mg-ph-hd' });
  hd.appendChild(iconButton('back', { label: '戻る', onTap: () => phone.back() }));
  const ai = el('div', { class: 'ai', html: icon(app.icon || 'dot', 17) });
  ai.style.setProperty('--c', appColor(app, Math.max(0, (ui.phoneApps || []).indexOf(app))));
  hd.appendChild(ai);
  hd.appendChild(el('div', { class: 'tt', text: pg.title || app.name || app.id }));
  page.appendChild(hd);
  const bd = el('div', { class: 'mg-ph-bd' + (pg.fill ? ' fill' : ' mg-scroll') });
  page.appendChild(bd);
  v.appendChild(page);
  fitText(hd.querySelector('.tt'), 13);
  try {
    pg.render(bd, navFor(app));
  } catch (err) {
    reportError(err, 'phone', 'render:' + app.id);
    bd.appendChild(el('div', { class: 'mg-empty', text: 'このアプリは開けませんでした' }));
  }
  if (pg.scroll) bd.scrollTop = pg.scroll;
  fitPage();
  // tab rows get their scroll cue as soon as the page is laid out
  cueAllTabs();
  requestAnimationFrame(cueAllTabs);
}

function openApp(app) {
  if (!app) return;
  if (P.shade && P.shade.classList.contains('on')) phone.closeShade();
  closeCurrentApp();
  if (G.audio) G.audio.play('ui_tap', { volume: 0.5 });
  // launchers: close the phone, then run (they usually open another panel or mode)
  if (typeof app.render !== 'function') {
    phone.close();
    try {
      if (typeof app.onOpen === 'function') app.onOpen();
    } catch (err) {
      reportError(err, 'phone', 'onOpen:' + app.id);
    }
    return;
  }
  P.app = app;
  phone.app = app.id;
  try {
    if (typeof app.onOpen === 'function') app.onOpen();
  } catch (err) {
    reportError(err, 'phone', 'onOpen:' + app.id);
  }
  if (P.app !== app) return; // onOpen navigated away
  P.stack.push({ title: app.name || app.id, render: (c, nav) => app.render(c, nav), fill: !!app.fill });
  renderPage(false);
  G.events.emit('phone:app', { app: app.id });
}

function renderShade() {
  const s = P.shade;
  if (!s) return;
  s.textContent = '';
  const sh = el('div', { class: 'sh' });
  sh.appendChild(el('div', { class: 'tt', text: '通知' }));
  if (notifications.length) {
    const clr = el('button', { class: 'mg-btn sm glass', html: icon('trash', 15) + '<span class="lb">すべて消去</span>', attrs: { type: 'button' } });
    onTap(clr, () => {
      phone.clearNotifications();
      renderShade();
    });
    sh.appendChild(clr);
  }
  s.appendChild(sh);
  const ls = el('div', { class: 'ls mg-scroll' });
  if (!notifications.length) {
    const empty = el('div', { class: 'mg-empty', html: emblemSVG({ size: 64, stroke: 7 }) + '<div style="margin-top:10px">通知はありません</div>' });
    empty.firstChild.style.margin = '18px auto 0';
    empty.firstChild.style.opacity = '.5';
    ls.appendChild(empty);
  }
  const TYPE_COL = { good: '#3DDC97', bad: '#FF4D5E', money: '#d9a800', hint: '#2DE2E6', info: '#5b7cfa', news: '#FF3D71' };
  for (let i = 0; i < notifications.length && i < 40; i++) {
    const n = notifications[i];
    const node = el('div', { class: 'mg-ph-ntf' });
    node.style.animationDelay = Math.min(i, 10) * 25 + 'ms';
    const ic = el('div', { class: 'ic', html: icon(n.kind === 'news' ? 'news' : n.icon || 'bell', 18) });
    ic.style.setProperty('--c', TYPE_COL[n.kind === 'news' ? 'news' : n.type] || TYPE_COL.info);
    node.appendChild(ic);
    const meta = (n.kind === 'news' ? 'ニュース・' + (CATEGORY_LABEL[n.category] || '総合') : 'お知らせ') + '・' + n.day + '日目 ' + clockText(n.hour);
    node.appendChild(el('div', { class: 'tx', html: esc(n.text) + (n.sub ? '<small>' + esc(n.sub) + '</small>' : '') + '<small>' + esc(meta) + '</small>' }));
    if (n.kind === 'news') {
      node.style.cursor = 'pointer';
      node.style.pointerEvents = 'auto';
      onTap(node, () => {
        phone.closeShade();
        phone.open('news');
      });
    }
    ls.appendChild(node);
  }
  s.appendChild(ls);
  const grip = el('div', { class: 'grip', html: '<i></i>', attrs: { role: 'button', 'aria-label': '通知を閉じる' } });
  onTap(grip, () => phone.closeShade());
  s.appendChild(grip);
}

function record(entry) {
  entry.day = G.time.day;
  entry.hour = G.time.hour;
  entry.t = G.time.now;
  notifications.unshift(entry);
  if (notifications.length > 60) notifications.length = 60;
  unread++;
  syncDot();
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

// ------------------------------------------------------------------------------------------------
// scroll cue for horizontal tab rows (.mg-tabs from theme.tabs, used by list panels and apps):
// overflowing rows fade out at the clipped edge(s). Updated on scroll and at 4 Hz
// while a panel / the phone is open (layout reads only then).
// ------------------------------------------------------------------------------------------------

function cueTabs(t) {
  const over = t.scrollWidth - t.clientWidth;
  const r = over > 2 && t.scrollLeft < over - 2;
  const l = over > 2 && t.scrollLeft > 2;
  if (t.classList.contains('mg-more-r') !== r) t.classList.toggle('mg-more-r', r);
  if (t.classList.contains('mg-more-l') !== l) t.classList.toggle('mg-more-l', l);
}

let cueT = 0;
let fitT = 0;
function cueAllTabs() {
  const root = ui.root;
  if (!root) return;
  const list = root.querySelectorAll('.mg-tabs');
  for (let i = 0; i < list.length; i++) cueTabs(list[i]);
}

export const phone = registerSystem({
  name: 'phone',
  order: 28,
  runWhenPaused: true,

  /** id of the app on screen, or null (home / closed) */
  app: null,
  /** notification history, newest first: [{kind:'news'|'notify', text, sub, type, icon, category, day, hour, t}] */
  notifications,
  /** contacts list (see addContact) */
  contacts,
  /** view helpers for app content (phoneapps.js) */
  views,

  /** true while the phone is open */
  get isOpen() {
    return ui.panelOpen === 'phone';
  },

  /** notifications since the shade was last opened */
  get unread() {
    return unread;
  },

  /** true while the notification shade is pulled down */
  get shadeOpen() {
    return !!(P.shade && P.shade.classList.contains('on'));
  },

  /** open(appId?) → true when the phone was opened (directly in an app when `appId` is given). */
  open(appId) {
    if (ui.panelOpen !== 'phone' && !ui.openPanel('phone')) return false;
    if (appId) {
      const app = (ui.phoneApps || []).find((a) => a.id === appId);
      if (app) openApp(app);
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

  /** refresh() — re-renders the home screen (badges) or the current app page. */
  refresh() {
    if (!this.isOpen) return;
    if (P.app) renderPage(false);
    else showHome(false);
  },

  /** push({title, render(container, nav), fill, onLeave}) — opens a sub page inside the current app. */
  push(page) {
    if (!this.isOpen || !P.app || !page || typeof page.render !== 'function') return false;
    const cur = P.stack[P.stack.length - 1];
    const bd = P.view && P.view.querySelector('.mg-ph-bd');
    if (cur && bd) cur.scroll = bd.scrollTop;
    P.stack.push(page);
    renderPage(false);
    return true;
  },

  /** back() — previous page, the home screen from an app's first page, closes from home. */
  back() {
    if (!this.isOpen) return;
    if (this.shadeOpen) {
      this.closeShade();
      return;
    }
    if (P.stack.length > 1) {
      const pg = P.stack.pop();
      if (pg && typeof pg.onLeave === 'function') {
        try {
          pg.onLeave();
        } catch (err) {
          reportError(err, 'phone', 'onLeave');
        }
      }
      renderPage(true);
    } else if (P.app) showHome(true);
    else this.close();
  },

  /** home() — back to the home screen. */
  home() {
    if (!this.isOpen) return;
    if (this.shadeOpen) this.closeShade();
    showHome(!!P.app);
  },

  /** openShade() / closeShade() — the notification shade */
  openShade() {
    if (!this.isOpen || !P.shade) return;
    renderShade();
    P.shade.classList.add('on');
    unread = 0;
    syncDot();
    if (G.news && typeof G.news.unread === 'number') G.news.unread = 0;
  },
  closeShade() {
    if (!P.shade) return;
    P.shade.classList.remove('on');
    if (!P.app && this.isOpen) showHome(false);
  },

  /** clearNotifications() */
  clearNotifications() {
    notifications.length = 0;
    unread = 0;
    syncDot();
  },

  addContact,
  removeContact,
  createApp,

  init() {
    injectCSS('phone', CSS);
    ui.phone = this;
    ui.registerPanel('phone', {
      layout: 'overlay',
      className: 'mg-phone-host',
      sound: false,
      open(body) {
        build(body);
        showHome(false);
        if (G.audio) G.audio.play('phone_open', { volume: 0.7 });
        if (P.timeRelease) P.timeRelease();
        P.timeRelease = G.time.pushScale ? G.time.pushScale(0.6) : null;
      },
      close() {
        closeCurrentApp();
        if (P.timeRelease) P.timeRelease();
        P.timeRelease = null;
        if (P.fitObs) P.fitObs.disconnect();
        P.fitObs = null;
        P.fitDirty = false;
        P.view = P.shade = P.scr = P.host = P.sbClock = P.sbDot = P.homeClock = P.homeDate = null;
        if (G.audio) G.audio.play('ui_close', { volume: 0.4 });
      },
    });
    initPhoneApps(this);
    G.events.on('news', (e) => {
      if (!e || !e.text) return;
      record({ kind: 'news', text: String(e.text), category: e.category || 'general', type: 'news', icon: 'news', sub: '' });
      if (this.isOpen && !P.app && !this.shadeOpen) showHome(false);
    });
    G.events.on('ui:notify', (e) => {
      if (!e || !e.text) return;
      record({ kind: 'notify', text: String(e.text), sub: e.sub || '', type: e.type || 'info', icon: e.icon || 'bell' });
    });
    G.events.on('ui:phoneapp', () => {
      if (this.isOpen && !P.app && !this.shadeOpen) showHome(false);
    });
    G.events.on('game:new', () => this.clearNotifications());
    // scroll events do not bubble: capture them for the tab-row cue
    document.addEventListener(
      'scroll',
      (e) => {
        const t = e.target;
        if (t && t.classList && t.classList.contains('mg-tabs')) cueTabs(t);
      },
      true
    );
    G.events.on('ui:open', () => {
      cueT = 0.05;
    });
  },

  update(dt) {
    if (ui.panelOpen) {
      cueT -= (G.time && G.time.realDt) || dt || 0.016;
      if (cueT <= 0) {
        cueT = 0.25;
        cueAllTabs();
      }
      if (P.fitDirty && ui.panelOpen === 'phone') {
        fitT -= (G.time && G.time.realDt) || dt || 0.016;
        if (fitT <= 0) {
          fitT = 0.12;
          fitPage();
        }
      }
    }
    if (ui.panelOpen === 'phone' && P.sbClock) {
      const c = clockText(G.time.hour);
      if (c !== P.clock) {
        P.clock = c;
        P.sbClock.textContent = c;
        if (P.homeClock && P.homeClock.isConnected) P.homeClock.textContent = c;
      }
    }
    if (!G.input.btn('phone').pressed || G.time.paused) return;
    if (G.menus && (G.menus.titleShown || G.menus.loading)) return;
    const p = G.player;
    if (p && (p.state === 'dead' || p.state === 'busted')) return;
    this.toggle();
  },
});

export default phone;
