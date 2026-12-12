// MUGEN CITY — result screen, wardrobe / outfit editor shell, tutorial hint cards
// (helpers of menus.js / hud.js; see docs/api/ui.md).
//
//   G.ui.result({kicker, title, sub, style:'pass'|'fail'|'info', rank, stats:[{label, value}],
//                rewards:[{icon, label, value, money}], buttons:[{label, style, icon, action}]}) → Promise<index>
//   G.ui.openPanel('wardrobe', {title, categories:[{id, label, icon, items:[{id, label, icon, color, price, owned, locked}],
//                colors:[hex]}], value:{[catId]: {item, color}}, onChange(catId, sel, value), onConfirm(value),
//                onClose(value), onPreview() → Object3D})
//   showHintCard(text, {title, icon, duration}) — used by G.ui.hint (one-time hints)

import { G, reportError } from '../core/game.js';
import { ui, el, icon, esc, onTap, injectCSS, iconButton, tabs as tabsOf, button } from './theme.js';
import { openChoice } from './panels.js';
import { preview3D, bindPreviewDrag, previewState } from './preview3d.js';

const CSS = `
/* ---- result ---- */
.mg-result-host{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:calc(var(--sat,0px) + 24px) 20px calc(var(--sab,0px) + 24px);
  background:radial-gradient(120% 60% at 50% 30%,color-mix(in srgb,var(--rc) 26%,transparent),rgba(5,6,14,.9) 62%),rgba(5,6,14,.55);
  animation:mg-fade-in .3s both;--rc:#2DE2E6;overflow-y:auto}
.mg-result-host.fail{--rc:#FF4D5E}
.mg-result-host.pass{--rc:#FFD23F}
.mg-res{width:min(100%,380px);display:flex;flex-direction:column;align-items:center;text-align:center}
.mg-res .band{width:100%;height:3px;border-radius:2px;background:linear-gradient(90deg,transparent,var(--rc),transparent);margin-bottom:14px;
  animation:mg-res-band .6s cubic-bezier(.2,.9,.3,1) both}
.mg-res .kick{font:900 13px/1 var(--mg-font);letter-spacing:.42em;text-indent:.42em;color:var(--rc);text-shadow:0 0 14px color-mix(in srgb,var(--rc) 60%,transparent)}
.mg-res .ttl{margin-top:10px;font:900 clamp(26px,8.4vw,36px)/1.15 var(--mg-font);letter-spacing:.06em;text-shadow:0 4px 20px rgba(0,0,0,.6);
  animation:mg-res-pop .45s .1s cubic-bezier(.2,1.3,.4,1) both}
.mg-res .sub{margin-top:8px;font-size:14px;color:#cfd5e4;line-height:1.6;line-break:strict;word-break:auto-phrase}
.mg-res .sub.segs{display:flex;flex-wrap:wrap;justify-content:center;gap:2px 14px}
.mg-res .sub .seg{white-space:nowrap;font-variant-numeric:tabular-nums}
.mg-res .rank{position:relative;margin:18px 0 4px;width:92px;height:92px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  font:900 54px/1 var(--mg-num);color:#fff;background:radial-gradient(circle at 35% 30%,color-mix(in srgb,var(--rc) 70%,#fff),color-mix(in srgb,var(--rc) 45%,#1a0b2a));
  box-shadow:0 0 0 4px rgba(255,255,255,.08),0 0 40px color-mix(in srgb,var(--rc) 55%,transparent);animation:mg-res-stamp .55s .35s cubic-bezier(.2,1.5,.4,1) both}
.mg-res .rank small{position:absolute;bottom:-10px;font:800 10px/1 var(--mg-font);letter-spacing:.3em;text-indent:.3em;padding:4px 8px;border-radius:8px;
  background:rgba(8,10,20,.85);color:var(--rc);border:1px solid color-mix(in srgb,var(--rc) 50%,transparent)}
.mg-res .stats{width:100%;margin-top:18px;display:flex;flex-direction:column;gap:2px;padding:6px 14px;border-radius:16px;
  background:rgba(10,12,24,.72);border:1px solid var(--mg-line);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
.mg-res .st{display:flex;justify-content:space-between;align-items:center;min-height:38px;font-size:14px;border-bottom:1px solid rgba(255,255,255,.06);
  animation:mg-slide-up .3s both;animation-delay:calc(.5s + var(--i) * 90ms)}
.mg-res .st:last-child{border-bottom:0}
.mg-res .st .l{color:var(--mg-dim);font-weight:700}
.mg-res .st .v{font:800 15px var(--mg-num);font-variant-numeric:tabular-nums}
.mg-res .rw{width:100%;margin-top:12px;display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
.mg-res .rw .r{display:flex;align-items:center;gap:8px;padding:9px 14px;border-radius:14px;background:rgba(255,255,255,.06);border:1px solid var(--mg-line);
  font-weight:800;animation:mg-pop .35s both;animation-delay:calc(.8s + var(--i) * 110ms)}
.mg-res .rw .r.money{background:rgba(255,210,63,.12);border-color:rgba(255,210,63,.45);color:var(--mg-money);font:900 20px var(--mg-num)}
.mg-res .btns{width:100%;margin-top:22px;display:flex;flex-direction:column;gap:10px;animation:mg-slide-up .3s 1s both}
@keyframes mg-res-band{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes mg-res-pop{from{transform:scale(1.5);opacity:0;letter-spacing:.3em}to{transform:scale(1);opacity:1}}
@keyframes mg-res-stamp{0%{transform:scale(2.4) rotate(-25deg);opacity:0}100%{transform:scale(1) rotate(-8deg);opacity:1}}
/* ---- wardrobe ---- */
.mg-sheet.mg-wd{max-height:min(58%,540px)}
.mg-sheet.mg-wd.noprev{max-height:calc(100% - var(--sat,0px) - 56px)}
@media (max-height:720px){.mg-sheet.mg-wd{max-height:66%}}
.mg-wd .mg-sheet-body{display:flex;flex-direction:column;gap:12px}
.mg-wd-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(74px,1fr));gap:8px}
.mg-wd-it{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;min-height:84px;padding:8px 4px;border-radius:15px;
  background:rgba(255,255,255,.05);border:1.5px solid rgba(255,255,255,.07);pointer-events:auto;cursor:pointer;touch-action:manipulation;text-align:center;
  font-size:11.5px;font-weight:700;line-height:1.2;transition:transform .09s,border-color .15s}
.mg-wd-it:active{transform:scale(.95)}
.mg-wd-it .sw{width:40px;height:40px;border-radius:13px;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(150deg,color-mix(in srgb,var(--c,#5b6788) 85%,#fff),color-mix(in srgb,var(--c,#5b6788) 70%,#000))}
.mg-wd-it.on{border-color:var(--mg-coral);background:rgba(255,61,113,.12);box-shadow:0 0 14px rgba(255,61,113,.25)}
.mg-wd-it .pr{font:800 11px var(--mg-num);color:var(--mg-money)}
.mg-wd-it .pr.no{color:var(--mg-bad)}
.mg-wd-it.locked{opacity:.4;pointer-events:none}
.mg-wd-sec{font-size:12px;font-weight:800;color:var(--mg-dim);letter-spacing:.12em}
.mg-wd-colors{display:flex;gap:9px;overflow-x:auto;scrollbar-width:none;padding:3px 2px 4px;flex:none;touch-action:pan-x}
.mg-wd-colors::-webkit-scrollbar{display:none}
.mg-wd-col{flex:none}
.mg-wd-col{width:40px;height:40px;border-radius:50%;pointer-events:auto;cursor:pointer;touch-action:manipulation;border:2px solid rgba(255,255,255,.18);
  box-shadow:inset 0 -6px 10px rgba(0,0,0,.25),inset 0 4px 8px rgba(255,255,255,.25);transition:transform .1s}
.mg-wd-col:active{transform:scale(.9)}
.mg-wd-col.on{border-color:#fff;box-shadow:0 0 0 3px var(--mg-coral),inset 0 -6px 10px rgba(0,0,0,.25)}
.mg-wd-foot{display:flex;gap:10px;align-items:center;padding-top:10px;flex:none}
.mg-wd-foot .tot{flex:1;font:900 18px var(--mg-num);color:var(--mg-money)}
.mg-wd-foot .tot.no{color:var(--mg-bad)}
.mg-wd-foot .tot small{display:block;font:700 11px var(--mg-font);color:var(--mg-dim)}
/* ---- hint cards ---- */
.mg-hintcard{position:absolute;left:50%;width:min(calc(100% - 24px),400px);bottom:var(--mg-stack-b,calc(var(--sab,0px) + var(--mg-ctl-h,190px) + 14px));transition:bottom .25s;
  transform:translateX(-50%);display:flex;gap:12px;align-items:flex-start;padding:13px 12px 14px 14px;border-radius:18px;pointer-events:none;overflow:hidden;
  background:linear-gradient(160deg,rgba(24,30,52,.92),rgba(10,12,24,.92));border:1px solid rgba(45,226,230,.35);
  box-shadow:0 14px 34px rgba(0,0,0,.5),0 0 22px rgba(45,226,230,.12);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  animation:mg-hint-in .38s cubic-bezier(.2,1.2,.4,1) both}
.mg-hintcard.out{animation:mg-hint-out .25s both}
.mg-hintcard.top{bottom:auto;top:var(--mg-flow-top,190px);transition:top .25s}
/* photo mode's own hints: under its top bar, clear of the tool sheet / shutter at the bottom */
.mg-hintcard.photo{bottom:auto;top:calc(var(--sat,0px) + 72px);z-index:2}
.mg-hintcard .ic{width:40px;height:40px;flex:none;border-radius:13px;display:flex;align-items:center;justify-content:center;color:#04181b;
  background:linear-gradient(160deg,#7af7f9,#2DE2E6);box-shadow:0 4px 14px rgba(45,226,230,.35)}
.mg-hintcard .bd{flex:1;min-width:0}
.mg-hintcard .tt{font:900 11.5px/1 var(--mg-font);letter-spacing:.28em;color:var(--mg-cyan);margin:3px 0 6px}
.mg-hintcard .tx{font-size:14px;line-height:1.6;color:#eef1f8;line-break:strict;word-break:auto-phrase;text-wrap:pretty}
/* the card body lets camera drags through (it can sit mid-screen on top of the bottom stack); only OK is tappable */
.mg-hintcard .ok{flex:none;align-self:center;pointer-events:auto;min-height:44px;min-width:52px}
.mg-hintcard .tm{position:absolute;left:0;bottom:0;height:3px;width:100%;transform-origin:left center;background:linear-gradient(90deg,var(--mg-cyan),var(--mg-coral))}
@keyframes mg-hint-in{from{transform:translate(-50%,26px) scale(.96);opacity:0}to{transform:translate(-50%,0) scale(1);opacity:1}}
@keyframes mg-hint-out{to{transform:translate(-50%,16px);opacity:0}}
/* title screen tagline (menus.js): readable over the live city backdrop — a soft dark glass
   capsule behind the text instead of a bare shadow */
.mg-ts .mg-ts-tag{display:inline-block;padding:5px 14px 5px 16px;border-radius:999px;color:#fff;
  background:linear-gradient(90deg,rgba(6,8,18,.32),rgba(6,8,18,.58) 22%,rgba(6,8,18,.58) 78%,rgba(6,8,18,.32));
  -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);
  text-shadow:0 1px 2px rgba(0,0,0,.95),0 0 10px rgba(0,0,0,.55)}
`;

const yen = (n) => '¥' + Math.round(Number(n) || 0).toLocaleString('ja-JP');
const counters = [];

function colorCss(c) {
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  return c || '';
}

function call(fn, ...args) {
  if (typeof fn !== 'function') return undefined;
  try {
    return fn(...args);
  } catch (err) {
    reportError(err, 'ui', 'screens.callback');
    return undefined;
  }
}

// ------------------------------------------------------------------------------------------------
// Result screen
// ------------------------------------------------------------------------------------------------

/**
 * result({kicker, title, sub, style, rank, stats, rewards, buttons}) → Promise<index>. Mission /
 * activity summary over the game. Money rewards count up. `G.ui.activeDialog.choose(i)` in tests.
 * @returns {Promise<number>}
 */
export function result(opts) {
  const o = opts || {};
  const choices = o.buttons && o.buttons.length ? o.buttons : [{ label: 'つづける', style: 'primary', icon: 'chevron_right' }];
  const style = o.style || 'pass';
  if (G.audio) G.audio.play(style === 'fail' ? 'mission_fail' : 'mission_pass', { volume: 0.8 });
  return openChoice('result', Object.assign({}, o, { choices }));
}

function registerResult() {
  ui.registerPanel('result', {
    modal: true,
    layout: 'overlay',
    className: 'mg-result-host',
    open(body, data) {
      const o = data.o;
      const style = o.style || 'pass';
      body.classList.add(style);
      const box = el('div', { class: 'mg-res' });
      box.appendChild(el('div', { class: 'band' }));
      const kick = o.kicker !== undefined ? o.kicker : style === 'fail' ? 'ミッション失敗' : style === 'pass' ? 'ミッション完了' : '';
      if (kick) box.appendChild(el('div', { class: 'kick', text: kick }));
      box.appendChild(el('div', { class: 'ttl', text: o.title || '' }));
      // sub: text, or an array of segments that never break inside (standings, chips)
      if (Array.isArray(o.sub)) {
        const sb = el('div', { class: 'sub segs' });
        for (const t of o.sub) if (t !== undefined && t !== null && t !== '') sb.appendChild(el('span', { class: 'seg', text: String(t) }));
        box.appendChild(sb);
      } else if (o.sub) box.appendChild(el('div', { class: 'sub', text: o.sub }));
      if (o.rank) box.appendChild(el('div', { class: 'rank', html: esc(String(o.rank).slice(0, 2)) + '<small>RANK</small>' }));
      if (Array.isArray(o.stats) && o.stats.length) {
        const st = el('div', { class: 'stats' });
        o.stats.forEach((s, i) => {
          const r = el('div', { class: 'st', html: '<span class="l">' + esc(s.label) + '</span><span class="v">' + esc(s.value) + '</span>' });
          r.style.setProperty('--i', String(i));
          st.appendChild(r);
        });
        box.appendChild(st);
      }
      if (Array.isArray(o.rewards) && o.rewards.length) {
        const rw = el('div', { class: 'rw' });
        o.rewards.forEach((r, i) => {
          const isMoney = Number.isFinite(r.money);
          const n = el('div', { class: 'r' + (isMoney ? ' money' : ''), html: icon(r.icon || (isMoney ? 'yen' : 'gift'), 20) + '<span></span>' });
          n.style.setProperty('--i', String(i));
          const span = n.lastChild;
          if (isMoney) {
            span.textContent = G.flags.test ? yen(r.money) : yen(0);
            if (!G.flags.test) counters.push({ node: span, to: r.money, t: -0.8 - i * 0.11, dur: 1.1 });
          } else span.textContent = (r.label || '') + (r.value !== undefined ? ' ' + r.value : '');
          rw.appendChild(n);
        });
        box.appendChild(rw);
      }
      const btns = el('div', { class: 'btns' });
      data.choices.forEach((c, i) => {
        const b = button(c.label, { icon: c.icon, variant: c.style || (i === 0 ? 'primary' : 'glass'), size: 'lg', block: true });
        onTap(b, () => data.choose(i));
        btns.appendChild(b);
      });
      box.appendChild(btns);
      body.appendChild(box);
      this._choose = data.choose;
    },
    close() {
      counters.length = 0;
      const choose = this._choose;
      this._choose = null;
      if (choose) choose(-1);
    },
  });
}

// ------------------------------------------------------------------------------------------------
// Wardrobe / outfit editor shell
// ------------------------------------------------------------------------------------------------

function registerWardrobe() {
  ui.registerPanel('wardrobe', {
    className: 'mg-wd',
    modal: false,
    open(body, data) {
      const d = data || {};
      const cats = Array.isArray(d.categories) ? d.categories.filter(Boolean) : [];
      const value = {};
      const src = d.value || {};
      for (const c of cats) {
        const v = src[c.id] || {};
        const items = c.items || [];
        const eq = items.find((it) => it.equipped) || items.find((it) => it.id === v.item);
        value[c.id] = { item: v.item !== undefined ? v.item : eq ? eq.id : items[0] ? items[0].id : null, color: v.color !== undefined ? v.color : c.colors && c.colors.length ? c.colors[0] : null };
      }
      this._d = d;
      this._value = value;
      this._confirmed = false;
      const host = body.parentNode;
      this._studio = host;
      let obj = null;
      if (typeof d.onPreview === 'function') obj = call(d.onPreview);
      const hasPrev = !!(obj && obj.isObject3D);
      if (!hasPrev) body.classList.add('noprev');
      // header
      const head = el('div', { class: 'mg-sheet-head' });
      head.appendChild(el('div', { class: 'mg-sheet-ic', html: icon(d.icon || 'shirt', 20) }));
      const titles = el('div', { class: 'mg-sheet-titles' });
      titles.appendChild(el('div', { class: 'mg-title', text: d.title || '着替え' }));
      if (d.sub) titles.appendChild(el('div', { class: 'mg-sub', text: d.sub }));
      head.appendChild(titles);
      head.appendChild(iconButton('close', { label: '閉じる', onTap: () => ui.panelOpen === 'wardrobe' && ui.closePanel() }));
      body.appendChild(head);
      let ci = 0;
      const t = tabsOf(cats.map((c) => ({ id: c.id, label: c.label, icon: c.icon })), { onChange: (_c, i) => {
        ci = i;
        render();
      } });
      body.appendChild(t.node);
      const scroller = el('div', { class: 'mg-scroll mg-sheet-body' });
      body.appendChild(scroller);
      const foot = el('div', { class: 'mg-wd-foot' });
      const tot = el('div', { class: 'tot' });
      foot.appendChild(tot);
      const ok = button(d.confirmLabel || '決定', { icon: 'check', variant: 'primary', size: 'lg' });
      foot.appendChild(ok);
      body.appendChild(foot);
      const cost = () => {
        let sum = 0;
        for (const c of cats) {
          const it = (c.items || []).find((x) => x.id === value[c.id].item);
          if (it && typeof it.price === 'number' && !it.owned) sum += it.price;
        }
        return sum;
      };
      const refreshFoot = () => {
        const sum = cost();
        const e = G.economy;
        const okMoney = sum <= 0 || !e || (typeof e.canAfford === 'function' ? e.canAfford(sum) : (e.money || 0) >= sum);
        tot.innerHTML = sum > 0 ? '<small>お支払い</small>' + esc(yen(sum)) : '<small>' + esc(d.freeNote || '変更は無料') + '</small>';
        tot.classList.toggle('no', !okMoney);
        ok.classList.toggle('disabled', !okMoney);
      };
      onTap(ok, () => {
        this._confirmed = true;
        call(d.onConfirm, cloneValue(value), cost());
        if (ui.panelOpen === 'wardrobe') ui.closePanel();
      });
      const change = (catId) => {
        call(d.onChange, catId, Object.assign({}, value[catId]), cloneValue(value));
        refreshFoot();
      };
      const render = () => {
        scroller.textContent = '';
        const c = cats[ci];
        if (!c) {
          scroller.appendChild(el('div', { class: 'mg-empty', text: '項目がありません' }));
          return;
        }
        const sel = value[c.id];
        if (Array.isArray(c.colors) && c.colors.length) {
          scroller.appendChild(el('div', { class: 'mg-wd-sec', text: c.colorsLabel || 'カラー' }));
          const row = el('div', { class: 'mg-wd-colors' });
          for (const colr of c.colors) {
            const sw = el('div', { class: 'mg-wd-col' + (colr === sel.color ? ' on' : ''), attrs: { role: 'button', 'aria-label': 'カラー' } });
            sw.style.background = colorCss(colr);
            onTap(sw, () => {
              sel.color = colr;
              render();
              change(c.id);
            });
            row.appendChild(sw);
          }
          scroller.appendChild(row);
        }
        if (Array.isArray(c.items) && c.items.length) {
          scroller.appendChild(el('div', { class: 'mg-wd-sec', text: c.itemsLabel || 'アイテム' }));
          const g = el('div', { class: 'mg-wd-items' });
          for (const it of c.items) {
            const n = el('div', { class: 'mg-wd-it' + (it.id === sel.item ? ' on' : '') + (it.locked ? ' locked' : ''), attrs: { role: 'button' } });
            const sw = el('div', { class: 'sw', html: icon(it.icon || c.icon || 'shirt', 22) });
            const col = it.color !== undefined ? it.color : sel.color;
            if (col !== null && col !== undefined) {
              sw.style.setProperty('--c', colorCss(col));
              if (light(col)) sw.style.color = '#1a1d2b';
            }
            n.appendChild(sw);
            n.appendChild(el('div', { text: it.label || '' }));
            if (typeof it.price === 'number' && !it.owned && it.price > 0) n.appendChild(el('div', { class: 'pr', text: yen(it.price) }));
            onTap(n, () => {
              sel.item = it.id;
              render();
              change(c.id);
            });
            g.appendChild(n);
          }
          scroller.appendChild(g);
        }
      };
      t.select(0, true);
      render();
      refreshFoot();
      if (hasPrev) {
        if (host) host.classList.add('mg-lp-studio');
        preview3D(obj, Object.assign({ area: body, yaw: 0.35 }, d.previewOpts || {}));
        const drag = el('div', { class: 'mg-lp-drag', html: '<div class="hint">' + icon('rotate_right', 14) + '<span>ドラッグで回転</span></div>' });
        bindPreviewDrag(drag);
        if (host) host.appendChild(drag);
        this._drag = drag;
        requestAnimationFrame(() => {
          drag.style.height = Math.max(0, body.offsetTop - 4) + 'px';
        });
      }
      this._api = { value, select: (catId, itemId, color) => {
        const i = cats.findIndex((c) => c.id === catId);
        if (i < 0) return false;
        if (itemId !== undefined && itemId !== null) value[catId].item = itemId;
        if (color !== undefined) value[catId].color = color;
        ci = i;
        t.select(i, true);
        render();
        change(catId);
        return true;
      }, confirm: () => ok.click() };
      ui.activeWardrobe = this._api;
    },
    close() {
      const d = this._d || {};
      if (this._drag) this._drag.remove();
      this._drag = null;
      if (this._studio) this._studio.classList.remove('mg-lp-studio');
      this._studio = null;
      if (previewState.active) preview3D(null);
      ui.activeWardrobe = null;
      call(d.onClose, cloneValue(this._value || {}), !!this._confirmed);
      this._d = null;
    },
  });
}

/** true for light colours (dark icon on top) */
function light(c) {
  let n = typeof c === 'number' ? c : parseInt(String(c).replace('#', ''), 16);
  if (!Number.isFinite(n)) return false;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 170;
}

function cloneValue(v) {
  const out = {};
  for (const k in v) out[k] = Object.assign({}, v[k]);
  return out;
}

// ------------------------------------------------------------------------------------------------
// Hint cards
// ------------------------------------------------------------------------------------------------

const hintQ = [];
const hint = { node: null, left: 0, dur: 0, bar: null, spec: null };

/**
 * showHintCard(text, {title='ヒント', icon='help', duration=8, context, while, onDrop}) — queued
 * tutorial card above the bottom stack (controls, docked bottom panels, prompt, subtitle); one at
 * a time, held while a panel / the title / a cinematic covers the HUD.
 * `place: 'top'` puts it first in the top-centre stage instead (activities with a bottom panel).
 * Context: `context` (string id, or `{id, while}`) tags the card so `clearHints(id)` drops it;
 * `while()` is polled and the card (queued or visible) is dropped as soon as it returns false
 * (e.g. the activity that asked for it ended). `onDrop(shown)` runs when a card is dropped that way
 * (shown: it had been on screen). Returns the queued spec.
 */
export function showHintCard(text, opts) {
  if (!text) return null;
  const o = opts || {};
  const ctx = o.context && typeof o.context === 'object' ? o.context : null;
  const spec = {
    text: String(text),
    title: o.title || 'ヒント',
    icon: o.icon && ui.icons[o.icon] ? o.icon : 'help',
    duration: o.duration > 0 ? o.duration : 8,
    context: ctx ? ctx.id || null : o.context || null,
    alive: typeof o.while === 'function' ? o.while : ctx && typeof ctx.while === 'function' ? ctx.while : null,
    onDrop: typeof o.onDrop === 'function' ? o.onDrop : null,
    place: o.place === 'top' ? 'top' : 'bottom',
    shown: false,
  };
  hintQ.push(spec);
  while (hintQ.length > 6) hintQ.shift();
  return spec;
}

function dismissHint() {
  const n = hint.node;
  if (!n) return;
  if (n.classList.contains('top') && G.hud && typeof G.hud.undock === 'function') G.hud.undock(n);
  hint.node = null;
  hint.bar = null;
  hint.spec = null;
  if (G.flags.test) n.remove();
  else {
    n.classList.add('out');
    setTimeout(() => n.remove(), 260);
  }
}

/** photo mode is on (it hides the HUD; only its own hints — context 'photo' — show there) */
function photoActive() {
  return !!(G.photo && G.photo.active) || ui.hudMode === 'photo';
}

/** true while `spec` (or any card, when omitted) may not show: panel / menus / cinematic / photo */
function hintBlocked(spec) {
  if (ui.panelOpen) return true;
  const m = G.menus;
  if (m && (m.titleShown || m.pauseShown || m.loading)) return true;
  if (photoActive()) return !(spec && spec.context === 'photo');
  if (G.hud && G.hud.visible === false) return true;
  const mode = ui.hudMode;
  return mode === 'cinematic' || mode === 'hidden';
}

/** index of the first queued card that may show now, or -1 */
function nextShowable() {
  for (let i = 0; i < hintQ.length; i++) if (!hintBlocked(hintQ[i])) return i;
  return -1;
}

/** false when the spec's context has ended (its while() says so, or throws) */
function hintAlive(h) {
  if (!h || !h.alive) return true;
  try {
    return !!h.alive();
  } catch (_) {
    return false;
  }
}

function dropSpec(h) {
  if (!h || !h.onDrop) return;
  try {
    h.onDrop(!!h.shown);
  } catch (err) {
    reportError(err, 'ui', 'hint:onDrop');
  }
}

/** clause chunks (split after 。、!?) so lines break at clause ends first (CSS keeps phrases whole) */
function hintMarkup(text) {
  const parts = String(text).split(/(?<=[。、!?！？])/);
  let html = '';
  for (let i = 0; i < parts.length; i++) if (parts[i]) html += '<span class="cl">' + esc(parts[i]) + '</span>';
  return html;
}

function showNextHint(at) {
  let h = hintQ.splice(at > 0 ? at : 0, 1)[0];
  while (h && !hintAlive(h)) {
    dropSpec(h);
    h = hintQ.shift();
  }
  if (!h) return;
  const n = el('div', { class: 'mg-hintcard', attrs: { role: 'status', lang: 'ja' } });
  n.appendChild(el('div', { class: 'ic', html: icon(h.icon, 22) }));
  const bd = el('div', { class: 'bd' });
  bd.appendChild(el('div', { class: 'tt', text: h.title }));
  bd.appendChild(el('div', { class: 'tx', html: hintMarkup(h.text) }));
  n.appendChild(bd);
  const ok = button('OK', { variant: 'glass', size: 'sm' });
  ok.classList.add('ok');
  onTap(ok, () => dismissHint());
  n.appendChild(ok);
  const bar = el('i', { class: 'tm' });
  n.appendChild(bar);
  ui.layer('hint', 34).appendChild(n);
  // place: 'top' — first in the top-centre stage (the objective / toasts move below it), for
  // activities whose panel and character fill the lower screen
  if (h.context === 'photo' && photoActive()) n.classList.add('photo');
  else if (h.place === 'top' && G.hud && typeof G.hud.dock === 'function') {
    n.classList.add('top');
    G.hud.dock(n, { slot: 'top', order: 5 });
  }
  h.shown = true;
  hint.node = n;
  hint.bar = bar;
  hint.spec = h;
  hint.left = hint.dur = h.duration;
  if (G.audio) G.audio.play('ui_notify', { volume: 0.45 });
}

/** the hint card on screen (tests): {text, title, context} | null */
export function currentHint() {
  return hint.node && hint.spec ? { text: hint.spec.text, title: hint.spec.title, context: hint.spec.context } : null;
}

/** queued (not yet shown) hint cards (tests): [{text, context}] */
export function queuedHints() {
  return hintQ.map((h) => ({ text: h.text, context: h.context }));
}

// ------------------------------------------------------------------------------------------------

/** per-frame (real dt): money count-ups, hint card timing */
export function tickScreens(rdt) {
  for (let i = counters.length - 1; i >= 0; i--) {
    const c = counters[i];
    c.t += rdt;
    if (c.t < 0) continue;
    const k = Math.min(1, c.t / c.dur);
    const e = 1 - Math.pow(1 - k, 3);
    c.node.textContent = yen(c.to * e);
    if (k >= 1) counters.splice(i, 1);
  }
  // queued cards whose context ended never show
  for (let i = hintQ.length - 1; i >= 0; i--) {
    if (hintAlive(hintQ[i])) continue;
    const h = hintQ[i];
    hintQ.splice(i, 1);
    dropSpec(h);
  }
  if (hint.node) {
    const h = hint.spec;
    if (!hintAlive(h)) {
      dismissHint();
      dropSpec(h);
      return;
    }
    if (hintBlocked(h)) {
      // put it back for later (keeps its context and callbacks)
      if (h) {
        h.duration = Math.max(4, hint.left);
        hintQ.unshift(h);
      }
      const n = hint.node;
      if (n.classList.contains('top') && G.hud && typeof G.hud.undock === 'function') G.hud.undock(n);
      hint.node = null;
      hint.spec = null;
      n.remove();
      return;
    }
    hint.left -= rdt;
    if (hint.bar) hint.bar.style.transform = 'scaleX(' + Math.max(0, hint.left / hint.dur).toFixed(3) + ')';
    if (hint.left <= 0) dismissHint();
  } else if (hintQ.length) {
    const at = nextShowable();
    if (at >= 0) showNextHint(at);
  }
}

/**
 * clearHints(context?) → number dropped. Drops queued and visible hint cards: all of them, or only
 * those tagged with `context` (the string id given to showHintCard / G.ui.hint).
 */
export function clearHints(context) {
  const all = context === undefined || context === null;
  let n = 0;
  for (let i = hintQ.length - 1; i >= 0; i--) {
    if (!all && hintQ[i].context !== context) continue;
    const h = hintQ[i];
    hintQ.splice(i, 1);
    dropSpec(h);
    n++;
  }
  if (hint.node && (all || (hint.spec && hint.spec.context === context))) {
    const h = hint.spec;
    dismissHint();
    dropSpec(h);
    n++;
  }
  return n;
}

export function initScreens() {
  injectCSS('screens', CSS);
  registerResult();
  registerWardrobe();
  ui.result = result;
  ui.hintCard = showHintCard;
  ui.dismissHint = dismissHint;
  ui.currentHint = currentHint;
  ui.queuedHints = queuedHints;
  ui.clearHints = clearHints;
}
