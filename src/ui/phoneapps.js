// MUGEN CITY — phone app toolkit + built-in apps (helper of phone.js).
//
// views.list(container, items, {onSelect, empty}) / views.grid(container, items, {onSelect, min})
// views.detail(container, {icon, color, title, sub, text, chips:[str], stats:[{label, value}],
//              actions:[{label, icon, variant, action(nav)}]}, nav)
// views.section(container, title) → node      views.tabs(container, tabs, renderTab(tab, node, i)) → {select(i)}
// createApp({id, name, icon, color, order, badge, type:'list'|'grid'|'tabs', title, items, tabs,
//            header(container, nav), detail(item) → spec, onSelect(item, nav), empty, onOpen, onClose})
// addContact({id, name, icon, color, sub, onCall(contact)}) / removeContact(id)
// Built-in apps: マップ(map), 連絡先(contacts), ニュース(news), セーブ(save), 設定(settings).

import { G, reportError } from '../core/game.js';
import { ui, el, icon, esc, onTap, injectCSS, tabs as tabsOf, button } from './theme.js';
import { buildSettings } from './settingsui.js';

const CSS = `
.mg-pa-sec{margin:14px 2px 8px;font:800 11.5px/1 var(--mg-font);letter-spacing:.2em;color:var(--mg-dim)}
.mg-pa-sec:first-child{margin-top:2px}
.mg-pa-det{display:flex;flex-direction:column;gap:14px}
.mg-pa-det .hero{display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding:10px 0 4px}
.mg-pa-det .big{width:84px;height:84px;border-radius:26px;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(155deg,color-mix(in srgb,var(--c,#2DE2E6) 90%,#fff),color-mix(in srgb,var(--c,#2DE2E6) 60%,#0a0618));
  box-shadow:0 12px 28px color-mix(in srgb,var(--c,#2DE2E6) 35%,transparent),inset 0 1px 0 rgba(255,255,255,.35)}
.mg-pa-det .t{font-size:21px;font-weight:900;line-height:1.3}
.mg-pa-det .s{font-size:13px;color:var(--mg-dim)}
.mg-pa-det .chips{display:flex;flex-wrap:wrap;gap:6px;justify-content:center}
.mg-pa-det .tx{font-size:14.5px;line-height:1.8;color:#dde2ee;white-space:pre-wrap}
.mg-pa-det .st{display:flex;flex-direction:column;border-radius:14px;background:rgba(255,255,255,.05);overflow:hidden}
.mg-pa-det .st div{display:flex;justify-content:space-between;padding:11px 13px;font-size:13.5px;border-bottom:1px solid rgba(255,255,255,.05)}
.mg-pa-det .st div:last-child{border-bottom:0}
.mg-pa-det .st span{color:var(--mg-dim)}
.mg-pa-det .st b{font-family:var(--mg-num);font-variant-numeric:tabular-nums}
.mg-pa-det .ac{display:flex;flex-direction:column;gap:8px}
.mg-pa-tabs{display:flex;flex-direction:column;min-height:0}
.mg-pa-tabs>.mg-tabs{margin-bottom:10px}
/* contacts */
.mg-pa-av{width:44px;height:44px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font:900 17px var(--mg-font);
  background:linear-gradient(155deg,color-mix(in srgb,var(--c,#5b7cfa) 85%,#fff),color-mix(in srgb,var(--c,#5b7cfa) 60%,#120a24))}
.mg-pa-call{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px 0 30px;min-height:100%}
.mg-pa-call .av{position:relative;width:112px;height:112px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;font:900 40px var(--mg-font);
  background:linear-gradient(155deg,color-mix(in srgb,var(--c,#5b7cfa) 85%,#fff),color-mix(in srgb,var(--c,#5b7cfa) 60%,#120a24))}
.mg-pa-call .av::before,.mg-pa-call .av::after{content:"";position:absolute;inset:-6px;border-radius:50%;border:2px solid color-mix(in srgb,var(--c,#5b7cfa) 70%,#fff);
  animation:mg-pa-ring 1.6s ease-out infinite}
.mg-pa-call .av::after{animation-delay:.8s}
@keyframes mg-pa-ring{from{transform:scale(1);opacity:.8}to{transform:scale(1.6);opacity:0}}
.mg-pa-call .nm{font-size:24px;font-weight:900;margin-top:16px}
.mg-pa-call .st{font-size:14px;color:var(--mg-dim);letter-spacing:.2em}
.mg-pa-call .end{margin-top:40px;width:68px;height:68px;border-radius:50%;border:0;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(180deg,#ff5d6e,#d92f45);box-shadow:0 10px 26px rgba(255,77,94,.45);pointer-events:auto;cursor:pointer}
/* news */
.mg-pa-brk{position:relative;padding:14px 14px 13px;border-radius:18px;margin-bottom:12px;overflow:hidden;
  background:linear-gradient(135deg,#ff3d71,#7a2bff);box-shadow:0 10px 26px rgba(255,61,113,.3)}
.mg-pa-brk .k{font:900 11px/1 var(--mg-num);letter-spacing:.3em;opacity:.9}
.mg-pa-brk .h{margin-top:8px;font-size:17px;font-weight:900;line-height:1.45}
.mg-pa-brk .m{margin-top:6px;font-size:11.5px;opacity:.85}
.mg-pa-news{display:flex;flex-direction:column;gap:8px}
.mg-pa-nw{display:flex;gap:11px;padding:11px 12px;border-radius:15px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.05);
  pointer-events:auto;cursor:pointer;touch-action:manipulation}
.mg-pa-nw:active{background:rgba(45,226,230,.1)}
.mg-pa-nw .bar{width:4px;border-radius:2px;flex:none;background:var(--c,#2DE2E6)}
.mg-pa-nw .h{font-size:14.5px;font-weight:700;line-height:1.5}
.mg-pa-nw .m{display:flex;gap:8px;align-items:center;margin-top:4px;font-size:11.5px;color:var(--mg-dim)}
.mg-pa-nw .m b{color:var(--c,#2DE2E6);font-weight:800}
/* save */
.mg-pa-save{display:flex;flex-direction:column;gap:14px}
.mg-pa-save .card{padding:16px;border-radius:18px;background:linear-gradient(160deg,rgba(45,226,230,.14),rgba(255,61,113,.1));border:1px solid rgba(255,255,255,.1)}
.mg-pa-save .card .k{font:800 11px/1 var(--mg-font);letter-spacing:.2em;color:var(--mg-cyan)}
.mg-pa-save .card .v{margin-top:8px;font-size:22px;font-weight:900}
.mg-pa-save .card .s{margin-top:4px;font-size:12.5px;color:var(--mg-dim)}
.mg-pa-save .card .sbx{margin-top:10px}
.mg-sbx-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 9px 2px 6px;border-radius:999px;white-space:nowrap;font:800 10.5px/1.5 var(--mg-font);color:#ffb8c9;background:rgba(255,61,113,.14);border:1px solid rgba(255,61,113,.5)}
.mg-pa-save .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mg-pa-save .grid div{padding:12px;border-radius:14px;background:rgba(255,255,255,.05)}
.mg-pa-save .grid span{display:block;font-size:11.5px;color:var(--mg-dim)}
.mg-pa-save .grid b{display:block;margin-top:4px;font:800 17px var(--mg-num)}
.mg-pa-save .note{font-size:12px;color:var(--mg-dim);line-height:1.6;text-align:center}
`;

export const CATEGORY_LABEL = { general: '総合', crime: '事件', traffic: '交通', weather: '天気', sports: 'スポーツ', economy: '経済', entertainment: 'エンタメ', local: '地域', politics: '政治', science: '科学' };
const CATEGORY_COLOR = { general: '#5b7cfa', crime: '#FF4D5E', traffic: '#FFB547', weather: '#2DE2E6', sports: '#3DDC97', economy: '#FFD23F', entertainment: '#FF3D71', local: '#a78bfa' };

function colorCss(c) {
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  return c || '';
}

function call(fn, ...args) {
  if (typeof fn !== 'function') return undefined;
  try {
    return fn(...args);
  } catch (err) {
    reportError(err, 'phone', 'app.callback');
    return undefined;
  }
}

// ------------------------------------------------------------------------------------------------
// views
// ------------------------------------------------------------------------------------------------

export const views = {
  /** section(container, title) → the title node */
  section(container, title) {
    const n = el('div', { class: 'mg-pa-sec', text: title });
    container.appendChild(n);
    return n;
  },

  /** list(container, items, {onSelect(item), empty}) → list node (theme rows) */
  list(container, items, opts) {
    const o = opts || {};
    const node = ui.c.list((items || []).map((it) => Object.assign({}, it, { chevron: it.chevron !== undefined ? it.chevron : !!o.onSelect, action: () => {
      if (typeof it.action === 'function') call(it.action, it);
      if (o.onSelect) call(o.onSelect, it);
    } })), { empty: o.empty });
    container.appendChild(node);
    return node;
  },

  /** grid(container, items, {onSelect(item), min=92}) → grid node (theme cards) */
  grid(container, items, opts) {
    const o = opts || {};
    const arr = (items || []).map((it) => Object.assign({}, it, { title: it.label || it.title, action: () => {
      if (typeof it.action === 'function') call(it.action, it);
      if (o.onSelect) call(o.onSelect, it);
    } }));
    const node = arr.length ? ui.c.grid(arr, { min: o.min || 92 }) : el('div', { class: 'mg-empty', text: o.empty || '項目がありません' });
    container.appendChild(node);
    return node;
  },

  /** detail(container, spec, nav) — hero icon, title, chips, text, stat rows, action buttons */
  detail(container, spec, nav) {
    const s = spec || {};
    const d = el('div', { class: 'mg-pa-det' });
    const hero = el('div', { class: 'hero' });
    if (s.icon) {
      const big = el('div', { class: 'big', html: icon(s.icon, 40) });
      if (s.color) big.style.setProperty('--c', colorCss(s.color));
      hero.appendChild(big);
    }
    if (s.title) hero.appendChild(el('div', { class: 't', text: s.title }));
    if (s.sub) hero.appendChild(el('div', { class: 's', text: s.sub }));
    if (Array.isArray(s.chips) && s.chips.length) {
      const ch = el('div', { class: 'chips' });
      for (const c of s.chips) ch.appendChild(ui.c.chip(String(c)));
      hero.appendChild(ch);
    }
    d.appendChild(hero);
    if (s.text) d.appendChild(el('div', { class: 'tx', text: s.text }));
    if (Array.isArray(s.stats) && s.stats.length) {
      const st = el('div', { class: 'st' });
      for (const r of s.stats) st.appendChild(el('div', { html: '<span>' + esc(r.label) + '</span><b>' + esc(r.value) + '</b>' }));
      d.appendChild(st);
    }
    if (Array.isArray(s.actions) && s.actions.length) {
      const ac = el('div', { class: 'ac' });
      s.actions.forEach((a, i) => {
        const b = button(a.label, { icon: a.icon, variant: a.variant || (i === 0 ? 'primary' : 'glass'), block: true, size: 'lg', disabled: !!a.disabled });
        onTap(b, () => call(a.action, nav));
        ac.appendChild(b);
      });
      d.appendChild(ac);
    }
    container.appendChild(d);
    return d;
  },

  /** tabs(container, tabs:[{id, label, icon, badge}], renderTab(tab, node, index)) → {node, select(i)} */
  tabs(container, defs, renderTab) {
    const wrap = el('div', { class: 'mg-pa-tabs' });
    const body = el('div');
    const t = tabsOf(defs || [], { onChange: (tab, i) => {
      body.textContent = '';
      call(renderTab, tab, body, i);
    } });
    wrap.appendChild(t.node);
    wrap.appendChild(body);
    container.appendChild(wrap);
    if (defs && defs.length) t.select(0);
    return { node: wrap, select: (i) => t.select(i) };
  },
};

/**
 * createApp(def) → the registered app. Builds a list / grid / tabbed app in a few lines; tapping
 * an item runs `onSelect(item, nav)`, else opens `detail(item)` as a sub page, else `item.action`.
 * `items` / `tabs` may be functions (re-evaluated on every render).
 */
export function createApp(def) {
  const d = def || {};
  if (!d.id) return null;
  const tap = (it, nav) => {
    if (typeof d.onSelect === 'function') return call(d.onSelect, it, nav);
    if (typeof d.detail === 'function') {
      const spec = call(d.detail, it);
      if (spec) nav.push({ title: spec.pageTitle || it.label || d.name, render: (c, n2) => views.detail(c, spec, n2) });
      return undefined;
    }
    return call(it.action, it, nav);
  };
  const app = {
    id: d.id,
    name: d.name || d.id,
    icon: d.icon || 'dot',
    color: d.color,
    order: d.order,
    badge: d.badge,
    onOpen: d.onOpen,
    onClose: d.onClose,
    render(container, nav) {
      if (typeof d.header === 'function') call(d.header, container, nav);
      const val = (v) => (typeof v === 'function' ? call(v) || [] : v || []);
      if (d.type === 'tabs') {
        views.tabs(container, val(d.tabs), (tab, node) => {
          const items = val(tab.items);
          if (tab.grid || d.grid) views.grid(node, items, { onSelect: (it) => tap(it, nav), empty: d.empty });
          else views.list(node, items, { onSelect: (it) => tap(it, nav), empty: d.empty });
        });
      } else if (d.type === 'grid') views.grid(container, val(d.items), { onSelect: (it) => tap(it, nav), empty: d.empty, min: d.min });
      else views.list(container, val(d.items), { onSelect: (it) => tap(it, nav), empty: d.empty });
    },
  };
  ui.registerPhoneApp(app);
  return app;
}

// ------------------------------------------------------------------------------------------------
// contacts
// ------------------------------------------------------------------------------------------------

/** contacts, in insertion order */
export const contacts = [];

/** addContact({id, name, icon, color, sub, onCall(contact)}) — adds / replaces a contact */
export function addContact(c) {
  if (!c || !c.id) return null;
  const i = contacts.findIndex((x) => x.id === c.id);
  if (i >= 0) contacts.splice(i, 1, c);
  else contacts.push(c);
  if (G.phone && G.phone.isOpen && G.phone.app === 'contacts') G.phone.refresh();
  return c;
}

/** removeContact(id) */
export function removeContact(id) {
  const i = contacts.findIndex((x) => x.id === id);
  if (i >= 0) contacts.splice(i, 1);
}

function avatar(c, cls) {
  const n = el('div', { class: cls || 'mg-pa-av' });
  if (c.icon) n.innerHTML = icon(c.icon, cls ? 46 : 22);
  else n.textContent = String(c.name || '?').slice(0, 1);
  if (c.color) n.style.setProperty('--c', colorCss(c.color));
  return n;
}

let callTimer = null;

function callPage(c) {
  return {
    title: '通話',
    fill: true,
    onLeave: () => {
      if (callTimer) clearTimeout(callTimer);
      callTimer = null;
    },
    render(container, nav) {
      const box = el('div', { class: 'mg-pa-call' });
      box.appendChild(avatar(c, 'av'));
      box.appendChild(el('div', { class: 'nm', text: c.name || '' }));
      const st = el('div', { class: 'st', text: '発信中…' });
      box.appendChild(st);
      const end = el('button', { class: 'end', html: icon('close', 30), attrs: { type: 'button', 'aria-label': '通話を終了' } });
      onTap(end, () => nav.back());
      box.appendChild(end);
      container.appendChild(box);
      if (G.audio) G.audio.play('ui_notify', { volume: 0.5 });
      const connect = () => {
        callTimer = null;
        if (!G.phone || !G.phone.isOpen) return;
        st.textContent = 'つながりました';
        const keep = call(c.onCall, c);
        if (keep !== 'keep' && G.phone && G.phone.isOpen && G.phone.app === 'contacts') G.phone.close();
      };
      if (G.flags.test) connect();
      else callTimer = setTimeout(connect, 1300);
    },
  };
}

const MOM_LINES = [
  'ちゃんとご飯食べてる?野菜も食べなさいよ。',
  'ニュースで見たけど、街で爆発があったって…まさかあんたじゃないわよね?',
  'たまには実家に顔を出しなさい。温泉町のおまんじゅう、また送るからね。',
  '車の運転は安全第一よ。信号はちゃんと守ってる?',
];

function defaultContacts() {
  addContact({
    id: 'mom',
    name: 'ママ',
    icon: 'heart',
    color: '#FF7AA8',
    sub: '家族',
    onCall: () => {
      const line = MOM_LINES[(G.time.day + Math.floor(G.time.hour)) % MOM_LINES.length];
      ui.dialog({ speaker: 'ママ', portrait: '母', color: '#FF7AA8', text: line, choices: [{ label: 'わかったよ' }, { label: 'またね', style: 'glass' }] });
    },
  });
  addContact({
    id: 'weather',
    name: '天気ダイヤル',
    icon: 'cloud_sun',
    color: '#2DE2E6',
    sub: '無限島の天気',
    onCall: () => {
      const w = (G.weather && G.weather.current) || 'clear';
      const lab = { clear: '晴れ', cloudy: 'くもり', rain: '雨', storm: '嵐', fog: '霧', snow: '雪' }[w] || '晴れ';
      ui.notify('ただいまの無限島の天気は「' + lab + '」です', { icon: 'cloud_sun', type: 'info', duration: 4.5 });
    },
  });
  addContact({
    id: 'pizza',
    name: '無限ピザ',
    icon: 'bowl',
    color: '#FFB547',
    sub: 'デリバリー',
    onCall: () => ui.notify('「ただいま配達エリアの外です。またのご利用を!」', { icon: 'bowl', type: 'info', duration: 4 }),
  });
}

// ------------------------------------------------------------------------------------------------
// built-in apps
// ------------------------------------------------------------------------------------------------

function clockText(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

/** news entries: G.news.feed when the news system keeps one, else the phone's own history */
function newsFeed(phone) {
  const f = G.news && Array.isArray(G.news.feed) ? G.news.feed : null;
  if (f && f.length) return f;
  return phone.notifications.filter((n) => n.kind === 'news');
}

let newsSeen = 0;

function articleBody(e) {
  const cat = e.category || 'general';
  const tail = {
    crime: '現場付近は一時騒然となった。ムゲンシティ警察が詳しい状況を調べている。目撃情報のある方は最寄りの交番まで。',
    traffic: '付近の道路では一時渋滞が発生した。ドライバーは安全運転を心がけてほしい。',
    weather: '気象台によると、この先数時間は変わりやすい天気が続く見込み。外出の際は空模様に注意を。',
    economy: '市場関係者は「無限島の景気はまだまだこれから」と話している。',
    sports: 'スタジアムには大勢のファンが詰めかけ、試合は大いに盛り上がった。',
    entertainment: 'SNSでは早くも話題となっており、関係者は「想像以上の反響」とコメントした。',
  }[cat] || '詳しい情報が入りしだい、ムゲンニュースでお伝えします。';
  return e.text + '。\n\n' + tail;
}

function renderNews(phone, container, nav) {
  const feed = newsFeed(phone);
  newsSeen = feed.length;
  if (!feed.length) {
    container.appendChild(el('div', { class: 'mg-empty', html: icon('news', 34) + '<div style="margin-top:8px">ニュースはまだありません</div><div style="font-size:12px;margin-top:4px">街で何かが起きると、ここに速報が届きます</div>' }));
    return;
  }
  const top = feed[0];
  const brk = el('div', { class: 'mg-pa-brk', attrs: { role: 'button' } });
  brk.innerHTML = '<div class="k">BREAKING ・ 速報</div><div class="h">' + esc(top.text) + '</div><div class="m">' + esc((CATEGORY_LABEL[top.category] || '総合') + ' ・ ' + (top.day || G.time.day) + '日目 ' + clockText(Number.isFinite(top.hour) ? top.hour : G.time.hour)) + '</div>';
  brk.style.pointerEvents = 'auto';
  brk.style.cursor = 'pointer';
  onTap(brk, () => openArticle(top, nav));
  container.appendChild(brk);
  const list = el('div', { class: 'mg-pa-news' });
  for (let i = 1; i < feed.length && i < 40; i++) {
    const e = feed[i];
    const n = el('div', { class: 'mg-pa-nw', attrs: { role: 'button' } });
    n.style.setProperty('--c', CATEGORY_COLOR[e.category] || CATEGORY_COLOR.general);
    n.innerHTML = '<div class="bar"></div><div style="min-width:0"><div class="h">' + esc(e.text) + '</div><div class="m"><b>' + esc(CATEGORY_LABEL[e.category] || '総合') + '</b><span>' + esc((e.day || G.time.day) + '日目 ' + clockText(Number.isFinite(e.hour) ? e.hour : G.time.hour)) + '</span></div></div>';
    onTap(n, () => openArticle(e, nav));
    list.appendChild(n);
  }
  container.appendChild(list);
}

function openArticle(e, nav) {
  nav.push({
    title: 'ムゲンニュース',
    render: (c, n2) =>
      views.detail(c, {
        icon: 'news',
        color: CATEGORY_COLOR[e.category] || CATEGORY_COLOR.general,
        title: e.text,
        sub: (CATEGORY_LABEL[e.category] || '総合') + ' ・ ' + (e.day || G.time.day) + '日目 ' + clockText(Number.isFinite(e.hour) ? e.hour : G.time.hour),
        text: articleBody(e),
      }, n2),
  });
}

function newsApp(phone) {
  return {
    id: 'news',
    name: 'ニュース',
    icon: 'news',
    color: '#FF3D71',
    order: 30,
    builtin: true,
    badge: () => {
      const u = G.news && typeof G.news.unread === 'number' ? G.news.unread : Math.max(0, newsFeed(phone).length - newsSeen);
      return u > 0 ? Math.min(99, u) : 0;
    },
    onOpen: () => {
      if (G.news && typeof G.news.unread === 'number') G.news.unread = 0;
    },
    render: (c, nav) => renderNews(phone, c, nav),
  };
}

function saveApp() {
  return {
    id: 'save',
    name: 'セーブ',
    icon: 'save',
    color: '#14b8a6',
    order: 80,
    render(container) {
      const box = el('div', { class: 'mg-pa-save' });
      const card = el('div', { class: 'card' });
      const s = G.save;
      const avail = !(s && s.available === false);
      card.innerHTML = '<div class="k">セーブデータ</div><div class="v">' + esc(G.time.day + '日目 ' + clockText(G.time.hour)) + '</div><div class="s"></div>';
      const sub = card.querySelector('.s');
      sub.textContent = !avail ? 'この環境ではセーブできません' : s && s.lastSaved ? '最後のセーブ: ' + Math.max(0, Math.round((Date.now() - s.lastSaved) / 60000)) + '分前' : 'オートセーブ: 1分ごと';
      // a save that used sandbox tools (creative spawns, cheats …) carries a mark
      if (G.sandbox && G.sandbox.used) card.appendChild(el('div', { class: 'sbx', html: '<span class="mg-sbx-badge" data-badge="sandbox">' + icon('bolt', 12) + 'サンドボックス使用</span>' }));
      box.appendChild(card);
      const grid = el('div', { class: 'grid' });
      const stat = (l, v) => grid.appendChild(el('div', { html: '<span>' + esc(l) + '</span><b>' + esc(v) + '</b>' }));
      if (G.economy && Number.isFinite(G.economy.money)) stat('所持金', '¥' + Math.round(G.economy.money).toLocaleString('ja-JP'));
      stat('経過日数', G.time.day + '日');
      const st = G.stats && typeof G.stats.get === 'function' ? G.stats : null;
      if (st) {
        try {
          const v = st.get('distanceDriven') || st.get('distance');
          if (Number.isFinite(v)) stat('走行距離', (v / 1000).toFixed(1) + ' km');
        } catch (_) {
          /* optional */
        }
      }
      box.appendChild(grid);
      const b = button('いますぐセーブ', { icon: 'save', variant: 'cyan', size: 'lg', block: true, disabled: !avail });
      onTap(b, () => {
        const ok = G.menus && G.menus.saveNow ? G.menus.saveNow() : !!(s && s.now && s.now());
        sub.textContent = ok ? 'セーブしました' : 'セーブできませんでした';
        b.querySelector('.lb').textContent = ok ? 'セーブしました' : 'もう一度';
      });
      box.appendChild(b);
      box.appendChild(el('div', { class: 'note', text: 'アプリを閉じたときにも自動でセーブされます。' }));
      container.appendChild(box);
    },
  };
}

function contactsApp() {
  return {
    id: 'contacts',
    name: '連絡先',
    icon: 'users',
    color: '#22c55e',
    order: 20,
    render(container, nav) {
      if (!contacts.length) {
        container.appendChild(el('div', { class: 'mg-empty', text: '連絡先はありません' }));
        return;
      }
      const list = el('div', { class: 'mg-list' });
      for (const c of contacts) {
        const r = el('div', { class: 'mg-row', attrs: { role: 'button', 'data-contact': c.id } });
        r.appendChild(avatar(c));
        const main = el('div', { class: 'mg-row-main' });
        main.appendChild(el('div', { class: 'mg-row-label', text: c.name || c.id }));
        if (c.sub) main.appendChild(el('div', { class: 'mg-row-sub', text: c.sub }));
        r.appendChild(main);
        r.appendChild(el('div', { class: 'mg-row-end', html: icon('phone', 18), style: 'color:var(--mg-good)' }));
        onTap(r, () => nav.push(callPage(c)));
        list.appendChild(r);
      }
      container.appendChild(list);
    },
  };
}

export function initPhoneApps(phone) {
  injectCSS('phoneapps', CSS);
  ui.registerPhoneApp({ id: 'map', name: 'マップ', icon: 'map', color: '#3b82f6', order: 10, onOpen: () => (G.minimap && G.minimap.open ? G.minimap.open() : ui.notify('マップは利用できません', { type: 'bad' })) });
  ui.registerPhoneApp(contactsApp());
  ui.registerPhoneApp(newsApp(phone));
  ui.registerPhoneApp(saveApp());
  ui.registerPhoneApp({
    id: 'settings',
    name: '設定',
    icon: 'gear',
    color: '#64748b',
    order: 90,
    fill: true,
    render: (c) => buildSettings(c, {}),
  });
  defaultContacts();
  // a stub news system registers its own plain app at init: keep the phone's richer reader
  G.events.on('game:ready', () => {
    const cur = (ui.phoneApps || []).find((a) => a.id === 'news');
    if (!cur || (!cur.builtin && G.news && G.news.stub === true)) ui.registerPhoneApp(newsApp(phone));
  });
  G.events.on('game:new', () => {
    newsSeen = 0;
  });
}
