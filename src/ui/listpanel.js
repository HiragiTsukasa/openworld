// MUGEN CITY — generic list / grid / shop panel (panel 'list', helper of panels.js).
//
// G.ui.listPanel(opts) → handle. Rows or cards, pill tabs, ¥ prices with affordability from
// G.economy, owned / equipped states, a detail pane (description, stat bars, quantity stepper,
// total, primary action) and an optional 3D preview (opts.onPreview(item) → Object3D, shown with
// G.ui.preview3D above the sheet; drag to turn). See docs/api/ui.md.

import { G, reportError } from '../core/game.js';
import { ui, el, icon, esc, onTap, injectCSS, iconButton, tabs as tabsOf, stepper, button } from './theme.js';
import { preview3D, bindPreviewDrag, previewState } from './preview3d.js';

const CSS = `
.mg-lp{display:flex;flex-direction:column;min-height:0;flex:1}
.mg-sheet.mg-lp-host{height:auto}
.mg-sheet.mg-lp-prev{max-height:min(60%,560px)}
.mg-sheet-host.mg-lp-studio{background:linear-gradient(180deg,rgba(4,6,12,0) 0%,rgba(4,6,12,0) 45%,rgba(4,6,12,.5) 100%)}
.mg-lp-drag{position:absolute;left:0;right:0;top:0;pointer-events:auto;touch-action:none}
.mg-lp-drag .hint{position:absolute;left:50%;top:calc(var(--sat,0px) + 14px);transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:6px 12px;
  border-radius:16px;background:rgba(8,10,20,.55);border:1px solid var(--mg-line);font-size:11.5px;color:var(--mg-dim);white-space:nowrap;
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.mg-lp-wallet{display:flex;align-items:center;gap:5px;height:34px;padding:0 11px;border-radius:17px;flex:none;
  background:rgba(255,210,63,.1);border:1px solid rgba(255,210,63,.35);color:var(--mg-money);font:800 14px var(--mg-num);
  font-variant-numeric:tabular-nums;white-space:nowrap}
.mg-lp-body{flex:1;min-height:0;position:relative}
.mg-lp-list{display:flex;flex-direction:column;gap:6px;padding-bottom:4px}
.mg-lp .mg-row .chips{display:flex;gap:5px;flex:none;align-items:center}
.mg-lp-chip{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 9px;border-radius:12px;font:800 11.5px var(--mg-font);
  letter-spacing:.04em;white-space:nowrap;background:rgba(45,226,230,.14);color:var(--mg-cyan);border:1px solid rgba(45,226,230,.4)}
.mg-lp-chip.eq{background:rgba(255,61,113,.18);color:#ff8fae;border-color:rgba(255,61,113,.55)}
.mg-lp-chip.lock{background:rgba(255,255,255,.06);color:var(--mg-dim);border-color:var(--mg-line)}
.mg-lp-chip.lock.ic{width:26px;height:26px;padding:0;justify-content:center;border-radius:13px}
.mg-lp .mg-row-main{min-width:0}
.mg-fit-wrap{white-space:normal!important;display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.18!important;line-break:strict;word-break:auto-phrase}
/* fitOverflow(): a text that does not fit even at the minimum size wraps (no clamp, no "…"),
   breaking between phrases where the browser can (word-break:auto-phrase) */
.mg-fit-w{white-space:normal!important;text-overflow:clip!important;overflow:visible!important;line-height:1.25!important;line-break:strict;
  word-break:auto-phrase;overflow-wrap:anywhere}
.mg-fit-w.mg-fit-wrap{display:block!important;-webkit-line-clamp:none}
.mg-fit-sq{text-overflow:clip!important}
.mg-fit-sq>.mg-fit-in{display:inline-block;white-space:nowrap;transform-origin:0 50%;vertical-align:top;max-width:none!important;overflow:visible!important;text-overflow:clip!important}
/* card titles never break inside a word: a too-long word is shrunk / condensed by fitOverflow */
.mg-ph-bd .mg-card-title,.mg-lp .mg-card-title{word-break:keep-all;line-break:strict}
.mg-lp .mg-sheet-titles .mg-title{line-height:1.2}
/* narrow phones: a slimmer wallet chip leaves the shop name room for whole words */
@media (max-width:380px){.mg-lp .mg-sheet-head{gap:8px}.mg-lp-wallet{height:32px;padding:0 9px;gap:4px;font-size:12.5px}.mg-lp-wallet .mg-icon{display:none}
  .mg-lp .mg-sheet-ic{width:32px;height:32px}}
/* any width: a shop name that does not fit at 14 px first takes the slim wallet chip's room */
.mg-lp .mg-sheet-head.tight{gap:8px}.mg-lp .tight .mg-lp-wallet{height:32px;padding:0 9px;gap:4px;font-size:12.5px}.mg-lp .tight .mg-lp-wallet .mg-icon{display:none}
.mg-row-price.no,.mg-card-price.no{color:var(--mg-bad)}
.mg-lp .mg-row.equipped{border-color:rgba(255,61,113,.6);background:linear-gradient(90deg,rgba(255,61,113,.14),rgba(255,61,113,.04))}
.mg-lp .mg-row.poor .mg-row-icon{filter:saturate(.4);opacity:.8}
.mg-lp .mg-row.focus{border-color:rgba(45,226,230,.6);background:rgba(45,226,230,.09)}
.mg-lp-grid{display:grid;gap:9px;padding-bottom:4px}
.mg-lp .mg-card{min-height:112px;padding:12px 6px 10px}
.mg-lp .mg-card.equipped{border-color:rgba(255,61,113,.7);box-shadow:0 0 16px rgba(255,61,113,.25)}
.mg-lp .mg-card.focus{border-color:rgba(45,226,230,.7)}
.mg-lp .mg-card .mg-lp-chip{height:20px;padding:0 7px;font-size:10.5px}
.mg-lp-detail{display:flex;flex-direction:column;gap:12px;padding-bottom:4px;animation:mg-slide-up .22s both}
.mg-lp-hero{display:flex;gap:14px;align-items:center}
.mg-lp-hero .big{width:76px;height:76px;border-radius:22px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(150deg,color-mix(in srgb,var(--c,#2DE2E6) 70%,#fff 0%),color-mix(in srgb,var(--c,#2DE2E6) 45%,#120a24));
  box-shadow:0 10px 26px color-mix(in srgb,var(--c,#2DE2E6) 35%,transparent),inset 0 1px 0 rgba(255,255,255,.35)}
.mg-lp-hero .t{font-size:20px;font-weight:900;line-height:1.25;letter-spacing:.02em}
.mg-lp-hero .s{font-size:13px;color:var(--mg-dim);margin-top:3px}
.mg-lp-desc{font-size:14px;line-height:1.7;color:#d6dbe8}
.mg-lp-stats{display:grid;grid-template-columns:84px 1fr minmax(44px,auto);column-gap:10px;row-gap:9px;padding:12px;border-radius:14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.06)}
.mg-lp-stat{display:grid;grid-column:1/-1;grid-template-columns:84px 1fr minmax(44px,auto);grid-template-columns:subgrid;align-items:center;gap:10px;font-size:12.5px;color:var(--mg-dim);font-weight:700}
.mg-lp-stat .bar{height:7px;border-radius:4px;background:rgba(255,255,255,.1);overflow:hidden}
.mg-lp-stat .bar i{display:block;height:100%;border-radius:inherit;transform-origin:left center;background:linear-gradient(90deg,var(--mg-cyan),var(--mg-coral))}
.mg-lp-stat .v{text-align:right;color:var(--mg-text);font-family:var(--mg-num);font-variant-numeric:tabular-nums}
.mg-lp-buy{display:flex;align-items:center;gap:12px;padding-top:2px}
.mg-lp-buy .tot{flex:1;min-width:0}
.mg-lp-buy .tot .l{font-size:11.5px;color:var(--mg-dim);font-weight:700}
.mg-lp-buy .tot .p{font:900 22px var(--mg-num);color:var(--mg-money);font-variant-numeric:tabular-nums;white-space:nowrap}
.mg-lp-buy .tot .p.no{color:var(--mg-bad)}
.mg-lp-buy .mg-btn{min-width:46%}
.mg-lp-note{font-size:12px;color:var(--mg-bad);font-weight:700;text-align:right;margin-top:6px}
.mg-lp-foot{flex:none;margin-top:8px;padding-top:10px;border-top:1px solid rgba(255,255,255,.07)}
.mg-lp .mg-stepper{padding:0 2px;border-top:1px solid var(--mg-line);border-bottom:1px solid var(--mg-line)}
.mg-lp-shake{animation:mg-lp-shake .35s}
@keyframes mg-lp-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-7px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(2px)}}
`;

const yen = (n) => '¥' + Math.round(Number(n) || 0).toLocaleString('ja-JP');

function money() {
  const e = G.economy;
  return e && Number.isFinite(e.money) ? e.money : 0;
}

function canAfford(n) {
  const e = G.economy;
  if (!e) return true;
  try {
    if (typeof e.canAfford === 'function') return !!e.canAfford(n);
  } catch (err) {
    reportError(err, 'ui', 'listPanel.canAfford');
  }
  return money() >= n;
}

function call(fn, ...args) {
  if (typeof fn !== 'function') return undefined;
  try {
    return fn(...args);
  } catch (err) {
    reportError(err, 'ui', 'listPanel.callback');
    return undefined;
  }
}

/** true when the item costs money the player still has to pay */
function priced(it) {
  return typeof it.price === 'number' && it.price > 0 && !it.owned && it.free !== true;
}

function colorCss(c) {
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  return c || '';
}

function stateChips(it, compact) {
  const box = el('div', { class: 'chips' });
  if (it.equipped) box.appendChild(el('span', { class: 'mg-lp-chip eq', text: it.equippedLabel || '装備中' }));
  else if (it.owned) box.appendChild(el('span', { class: 'mg-lp-chip', text: it.ownedLabel || '所持' }));
  // rows: the lock is an icon-only chip (the row sub / detail pane explain it) so the name fits
  if (it.locked && compact) box.appendChild(el('span', { class: 'mg-lp-chip lock ic', html: icon('lock', 13), attrs: { title: it.lockedLabel || 'ロック', 'aria-label': it.lockedLabel || 'ロック' } }));
  else if (it.locked) box.appendChild(el('span', { class: 'mg-lp-chip lock', html: icon('lock', 13) + '<span>' + esc(it.lockedLabel || 'ロック') + '</span>' }));
  return box;
}

// ------------------------------------------------------------------------------------------------
// text fitting (phone / list panels at 390 px): measured once per render, never per frame
// ------------------------------------------------------------------------------------------------

/**
 * fitText(node, minPx, wrap) → true when the text fits. Shrinks a single-line text node's
 * font-size (down to `minPx`) until it fits its box; with `wrap` a text still too long gets
 * the `mg-fit-wrap` class (two lines). The node must be laid out (in the DOM, visible).
 * @param {HTMLElement} node
 * @param {number} [minPx]
 * @param {boolean} [wrap]
 * @returns {boolean}
 */
export function fitText(node, minPx, wrap) {
  if (!node || !node.isConnected) return true;
  node.classList.remove('mg-fit-wrap');
  node.style.fontSize = '';
  const cw = node.clientWidth;
  if (!cw) return true;
  const over = overflowPx(node);
  if (over <= 0) return true;
  const min = minPx || 10;
  const fs = parseFloat(getComputedStyle(node).fontSize) || 14;
  let f = Math.max(min, Math.floor(((fs * cw) / (cw + over)) * 2) / 2);
  node.style.fontSize = f + 'px';
  for (let k = 0; k < 4 && overflowPx(node) > 0 && f > min; k++) {
    f = Math.max(min, f - 0.5);
    node.style.fontSize = f + 'px';
  }
  if (overflowPx(node) <= 0) return true;
  if (wrap) {
    node.style.fontSize = Math.max(min, Math.min(fs, f + 1.5)) + 'px';
    node.classList.add('mg-fit-wrap');
  }
  return false;
}

let fitRange = null;
/**
 * overflowPx(node) → how many css px a single-line box's content is wider than its content box
 * (0 when it fits). scrollWidth / clientWidth are rounded integers, so a text 0.2 px too wide
 * reads as fitting while Chromium still draws its "…": the equal case is measured exactly.
 * @param {HTMLElement} node
 * @returns {number}
 */
export function overflowPx(node) {
  if (!node || !node.isConnected) return 0;
  const cw = node.clientWidth;
  const sw = node.scrollWidth;
  if (sw > cw + 1) return sw - cw;
  if (sw < cw || !cw) return 0;
  if (!fitRange) fitRange = document.createRange();
  fitRange.selectNodeContents(node);
  const tw = fitRange.getBoundingClientRect().width;
  const cs = getComputedStyle(node);
  const box = node.getBoundingClientRect().width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0);
  const d = tw - box;
  return d > 0.05 ? d : 0;
}

const fitSeen = new WeakMap();
const WRAP_SEL = '.mg-row-label,.mg-row-sub,.mg-row-main *';

function unsqueeze(node) {
  if (!node.classList.contains('mg-fit-sq')) return;
  node.classList.remove('mg-fit-sq');
  const inner = node.firstChild;
  if (inner && inner.nodeType === 1 && inner.classList.contains('mg-fit-in') && node.childNodes.length === 1) node.textContent = inner.textContent;
}

/**
 * fitOverflow(root, opts) — finds every visible text box under `root` that is cut with an
 * ellipsis (computed text-overflow: ellipsis with content wider than the box, or a
 * -webkit-line-clamp box with content taller than the box) and makes it fully readable:
 * 1. shrinks the font down to max(opts.min = 11, 0.8 × its size) px;
 * 2. a single-text box that is not a list-row text (opts.wrap selector) and is at most 20 % too
 *    wide is condensed horizontally (inner span `.mg-fit-in`, scaleX);
 * 3. otherwise wraps onto more lines (class `mg-fit-w`: no clamp, phrase-aware breaks).
 * Measured once per call, never per frame; cheap when nothing is cut (layout reads only).
 * Returns the number of boxes it changed.
 * @param {Element} root
 * @param {{min?:number, ratio?:number, skip?:string, wrap?:string}} [opts]  skip = selector of boxes to leave alone
 * @returns {number}
 */
export function fitOverflow(root, opts) {
  if (!root || !root.isConnected || !root.getElementsByTagName) return 0;
  const minAbs = (opts && opts.min) || 11;
  const ratio = (opts && opts.ratio) || 0.8;
  const skip = opts && opts.skip;
  const wrapSel = (opts && opts.wrap) || WRAP_SEL;
  const all = root.getElementsByTagName('*');
  let n = 0;
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    const cw = node.clientWidth;
    // the condensed inner span is never fitted again (a host rule like `.x span{max-width}` would
    // otherwise match it and nest spans forever)
    if (!cw || node.classList.contains('mg-fit-in')) continue;
    let wide = node.scrollWidth > cw + 1;
    const tall = !wide && node.scrollHeight > node.clientHeight + 2;
    let cs = null;
    if (!wide && !tall) {
      // a text box exactly full (scrollWidth == clientWidth) may still be cut by a sub-pixel:
      // measured exactly, only for text leaves that cut with "…"
      if (node.scrollWidth < cw || !node.firstChild || node.firstChild.nodeType !== 3) continue;
      cs = getComputedStyle(node);
      if (cs.textOverflow !== 'ellipsis' || overflowPx(node) <= 0) continue;
      wide = true;
    }
    if (!cs) cs = getComputedStyle(node);
    const clamp = cs.webkitLineClamp && cs.webkitLineClamp !== 'none';
    if (wide ? cs.textOverflow !== 'ellipsis' : !clamp) continue;
    if (skip && node.matches(skip)) continue;
    const txt = node.textContent;
    if (fitSeen.get(node) === txt && (node.classList.contains('mg-fit-w') || node.classList.contains('mg-fit-sq'))) continue;
    fitSeen.set(node, txt);
    node.classList.remove('mg-fit-w');
    unsqueeze(node);
    n++;
    if (!wide) {
      node.classList.add('mg-fit-w');
      continue;
    }
    const fs = parseFloat(cs.fontSize) || 14;
    const min = Math.max(minAbs, Math.round(fs * ratio * 2) / 2);
    if (fitText(node, min, false)) continue;
    if (node.childNodes.length === 1 && node.firstChild.nodeType === 3 && !node.matches(wrapSel)) {
      const k = node.clientWidth / (node.clientWidth + overflowPx(node));
      if (k >= 0.8) {
        const sp = document.createElement('span');
        sp.className = 'mg-fit-in';
        sp.textContent = txt;
        node.textContent = '';
        node.appendChild(sp);
        node.classList.add('mg-fit-sq');
        sp.style.transform = 'scaleX(' + Math.min(1, node.clientWidth / Math.max(1, sp.offsetWidth)).toFixed(3) + ')';
        continue;
      }
    }
    node.style.fontSize = min + 'px';
    node.classList.add('mg-fit-w');
  }
  return n;
}

/** fitOverflow once the node is laid out (now when it is, else on the next frame) */
export function fitSoon(node, opts) {
  if (!node) return;
  const run = () => {
    try {
      fitOverflow(node, opts);
    } catch (err) {
      reportError(err, 'ui', 'fitOverflow');
    }
  };
  if (node.isConnected && node.clientWidth) run();
  requestAnimationFrame(run);
}

export function fitAll(root, selector, minPx, wrap) {
  if (!root || !root.querySelectorAll) return;
  const run = () => {
    const list = root.querySelectorAll(selector);
    for (let i = 0; i < list.length; i++) fitText(list[i], minPx, wrap);
  };
  if (root.isConnected && root.clientWidth) run();
  else requestAnimationFrame(run);
}

export function registerListPanel() {
  injectCSS('listpanel', CSS);
  ui.registerPanel('list', {
    className: 'mg-lp-host',
    open(body, data) {
      const o = data.opts;
      const handle = data.handle;
      const self = this;
      self._onClose = o.onClose;
      self._offMoney = null;
      const hasPreview = typeof o.onPreview === 'function';
      const host = body.parentNode;
      if (hasPreview) {
        body.classList.add('mg-lp-prev');
        if (host) host.classList.add('mg-lp-studio');
      }
      self._studio = host;
      const root = el('div', { class: 'mg-lp' });
      body.appendChild(root);

      // header: (back) icon title/sub  wallet  close
      const head = el('div', { class: 'mg-sheet-head' });
      const back = iconButton('back', { label: '戻る', onTap: () => showList() });
      back.classList.add('mg-hidden');
      head.appendChild(back);
      const headIc = o.icon ? el('div', { class: 'mg-sheet-ic', html: icon(o.icon, 20) }) : null;
      if (headIc) head.appendChild(headIc);
      const titles = el('div', { class: 'mg-sheet-titles' });
      const titleNode = el('div', { class: 'mg-title', text: o.title || '' });
      titles.appendChild(titleNode);
      if (o.sub) titles.appendChild(el('div', { class: 'mg-sub', text: o.sub }));
      head.appendChild(titles);
      const allItems = () => {
        const arr = (o.items || []).slice();
        if (o.tabs) for (const t of o.tabs) if (Array.isArray(t.items)) arr.push(...t.items);
        return arr;
      };
      const showWallet = o.money !== undefined ? !!o.money : allItems().some((it) => it && typeof it.price === 'number');
      let wallet = null;
      if (showWallet) {
        wallet = el('div', { class: 'mg-lp-wallet', html: icon('wallet', 16) + '<span></span>' });
        head.appendChild(wallet);
      }
      head.appendChild(iconButton('close', { label: '閉じる', onTap: () => ui.panelOpen === 'list' && ui.closePanel() }));
      root.appendChild(head);

      let tabIndex = 0;
      let tabsH = null;
      if (o.tabs && o.tabs.length) {
        tabsH = tabsOf(o.tabs, {
          onChange: (tab, i) => {
            tabIndex = i;
            showList();
            scroller.scrollTop = 0;
            call(o.onTab, tab, i);
          },
        });
        root.appendChild(tabsH.node);
      }
      const scroller = el('div', { class: 'mg-scroll mg-sheet-body mg-lp-body' });
      root.appendChild(scroller);
      // detail page: price + main action pinned under the scroller (never below the fold)
      const foot = el('div', { class: 'mg-lp-foot mg-hidden' });
      root.appendChild(foot);

      // studio drag area above the sheet (turns the model)
      let drag = null;
      if (hasPreview && host) {
        drag = el('div', { class: 'mg-lp-drag', html: '<div class="hint">' + icon('rotate_right', 14) + '<span>ドラッグで回転</span></div>' });
        bindPreviewDrag(drag);
        host.appendChild(drag);
        self._drag = drag;
      }
      const fitDrag = () => {
        if (!drag) return;
        const top = body.offsetTop;
        drag.style.height = Math.max(0, top - 4) + 'px';
      };

      let current = null; // item in the detail pane
      let focusId = null;
      let qty = 1;

      const itemsNow = () => {
        if (o.tabs && o.tabs.length) {
          const t = o.tabs[tabIndex];
          if (t && Array.isArray(t.items)) return t.items;
        }
        return o.items || [];
      };

      const refreshWallet = () => {
        if (wallet) wallet.lastChild.textContent = yen(money());
      };
      refreshWallet();
      if (wallet) {
        const fn = () => {
          refreshWallet();
          if (current) showDetail(current, true);
          else renderItems();
        };
        G.events.on('money:change', fn);
        self._offMoney = () => G.events.off('money:change', fn);
      }

      const wantsDetail = (it) => {
        if (it.detail === false) return false;
        if (typeof o.detail === 'function') return !!call(o.detail, it);
        if (o.detail !== undefined) return !!o.detail;
        return !!(it.desc || it.stats || it.qty || it.maxQty > 1 || hasPreview || it.detail === true);
      };

      const preview = (it) => {
        if (!hasPreview || !it) return;
        focusId = it.id !== undefined ? it.id : it.label;
        const obj = call(o.onPreview, it);
        if (obj && obj.isObject3D) preview3D(obj, Object.assign({ area: body }, o.previewOpts || {}));
        requestAnimationFrame(fitDrag);
      };

      const activate = (it, n, srcNode) => {
        if (!it || it.disabled || it.locked) return;
        const count = Math.max(1, n | 0);
        const total = priced(it) ? it.price * count : 0;
        if (total > 0 && o.checkMoney !== false && !canAfford(total)) {
          if (G.audio) G.audio.play('ui_error', { volume: 0.6 });
          G.input.vibrate && G.input.vibrate(30);
          const shakeNode = srcNode || body;
          shakeNode.classList.remove('mg-lp-shake');
          void shakeNode.offsetWidth;
          shakeNode.classList.add('mg-lp-shake');
          return;
        }
        if (total > 0 && G.audio) G.audio.play('ui_buy', { volume: 0.6 });
        const res = call(it.action, it, { qty: count, total, handle });
        call(o.onSelect, it, { qty: count, total, handle });
        if (o.closeOnSelect && res !== false) {
          if (ui.panelOpen === 'list') ui.closePanel();
          return;
        }
        // items may have changed (owned / equipped): redraw
        if (ui.panelOpen === 'list') {
          refreshWallet();
          if (current) showDetail(current, true);
          else renderItems();
        }
      };

      const tap = (it, node) => {
        if (!it || it.disabled) return;
        if (wantsDetail(it)) {
          showDetail(it);
          return;
        }
        preview(it);
        activate(it, 1, node);
      };

      const renderRow = (it) => {
        const poor = priced(it) && !canAfford(it.price);
        const r = el('div', {
          class: 'mg-row' + (it.disabled ? ' disabled' : '') + (it.selected ? ' selected' : '') + (it.equipped ? ' equipped' : '') + (poor ? ' poor' : '') + (hasPreview && focusId !== null && (it.id !== undefined ? it.id : it.label) === focusId ? ' focus' : ''),
          attrs: { role: 'button' },
        });
        if (it.icon) {
          const ic = el('div', { class: 'mg-row-icon', html: icon(it.icon, 22) });
          if (it.iconColor || it.color) ic.style.color = colorCss(it.iconColor || it.color);
          r.appendChild(ic);
        }
        const main = el('div', { class: 'mg-row-main' });
        main.appendChild(el('div', { class: 'mg-row-label', text: it.label || '' }));
        if (it.sub) main.appendChild(el('div', { class: 'mg-row-sub', text: it.sub }));
        r.appendChild(main);
        if (it.badge) r.appendChild(el('span', { class: 'mg-badge', text: String(it.badge) }));
        const chips = stateChips(it, true);
        if (chips.childNodes.length) r.appendChild(chips);
        if (!it.owned && !it.equipped && it.price !== undefined && it.price !== null) {
          r.appendChild(el('div', { class: 'mg-row-price' + (poor ? ' no' : ''), text: typeof it.price === 'number' ? (it.price > 0 ? yen(it.price) : '無料') : String(it.price) }));
        } else if (it.value !== undefined && it.value !== null) {
          r.appendChild(el('div', { class: 'mg-row-value', text: String(it.value) }));
        }
        if (it.chevron || wantsDetail(it)) r.appendChild(el('div', { class: 'mg-row-end', html: icon('chevron_right', 18) }));
        onTap(r, () => tap(it, r));
        return r;
      };

      const renderCard = (it) => {
        const poor = priced(it) && !canAfford(it.price);
        const c = el('div', {
          class: 'mg-card' + (it.disabled ? ' disabled' : '') + (it.selected ? ' selected' : '') + (it.equipped ? ' equipped' : '') + (hasPreview && focusId !== null && (it.id !== undefined ? it.id : it.label) === focusId ? ' focus' : ''),
          attrs: { role: 'button' },
        });
        if (it.color || it.iconColor) c.style.setProperty('--mg-card', colorCss(it.color || it.iconColor));
        c.appendChild(el('div', { class: 'mg-card-icon', html: icon(it.icon || 'dot', 28) }));
        c.appendChild(el('div', { class: 'mg-card-title', text: it.label || it.title || '' }));
        if (it.sub) c.appendChild(el('div', { class: 'mg-card-sub', text: it.sub }));
        const chips = stateChips(it);
        if (chips.childNodes.length) c.appendChild(chips);
        else if (it.price !== undefined && it.price !== null) c.appendChild(el('div', { class: 'mg-card-price' + (poor ? ' no' : ''), text: typeof it.price === 'number' ? (it.price > 0 ? yen(it.price) : '無料') : String(it.price) }));
        if (it.badge) c.appendChild(el('span', { class: 'mg-badge corner', text: String(it.badge) }));
        onTap(c, () => tap(it, c));
        return c;
      };

      function renderItems() {
        scroller.textContent = '';
        const arr = itemsNow();
        if (!arr.length) {
          scroller.appendChild(el('div', { class: 'mg-empty', text: o.empty || '項目がありません' }));
          return;
        }
        if (o.grid) {
          const g = el('div', { class: 'mg-lp-grid' });
          g.style.gridTemplateColumns = 'repeat(auto-fill,minmax(' + (o.gridMin || 96) + 'px,1fr))';
          for (const it of arr) if (it) g.appendChild(renderCard(it));
          scroller.appendChild(g);
          fitSoon(g);
        } else {
          const l = el('div', { class: 'mg-lp-list' });
          for (const it of arr) if (it) l.appendChild(renderRow(it));
          scroller.appendChild(l);
          fitSoon(l);
        }
      }
      // a long shop name shrinks to 14 px, then slims the wallet chip (class `tight` on the head),
      // then takes two lines (no clamp, never "…")
      const fitTitle = () => {
        titleNode.classList.remove('mg-fit-w');
        head.classList.remove('tight');
        if (fitText(titleNode, 14, false) || !titleNode.clientWidth) return;
        head.classList.add('tight');
        if (fitText(titleNode, 14, false)) return;
        titleNode.style.fontSize = '14px';
        titleNode.classList.add('mg-fit-w');
      };

      function showList() {
        current = null;
        back.classList.add('mg-hidden');
        if (headIc) headIc.classList.remove('mg-hidden');
        if (tabsH) tabsH.node.classList.remove('mg-hidden');
        titleNode.textContent = o.title || '';
        foot.textContent = '';
        foot.classList.add('mg-hidden');
        renderItems();
        if (titleNode.isConnected && titleNode.clientWidth) fitTitle();
        else requestAnimationFrame(fitTitle);
        requestAnimationFrame(fitDrag);
      }

      function showDetail(it, keepQty) {
        current = it;
        if (!keepQty) qty = Math.max(1, (it.qty && it.qty.value) | 0 || 1);
        back.classList.remove('mg-hidden');
        if (headIc) headIc.classList.add('mg-hidden');
        if (tabsH) tabsH.node.classList.add('mg-hidden');
        titleNode.textContent = o.title || '';
        fitTitle();
        scroller.textContent = '';
        const d = el('div', { class: 'mg-lp-detail' });
        const hero = el('div', { class: 'mg-lp-hero' });
        const big = el('div', { class: 'big', html: icon(it.icon || 'dot', 38) });
        if (it.color || it.iconColor) big.style.setProperty('--c', colorCss(it.color || it.iconColor));
        if (!hasPreview) hero.appendChild(big);
        const ht = el('div', { style: 'min-width:0;flex:1' });
        ht.appendChild(el('div', { class: 't', text: it.label || '' }));
        if (it.sub) ht.appendChild(el('div', { class: 's', text: it.sub }));
        const chips = stateChips(it);
        if (chips.childNodes.length) {
          chips.style.marginTop = '6px';
          ht.appendChild(chips);
        }
        hero.appendChild(ht);
        d.appendChild(hero);
        if (it.desc) d.appendChild(el('div', { class: 'mg-lp-desc', text: it.desc }));
        if (Array.isArray(it.stats) && it.stats.length) {
          const st = el('div', { class: 'mg-lp-stats' });
          for (const s of it.stats) {
            const v = Math.max(0, Math.min(1, Number(s.value) || 0));
            const rowN = el('div', { class: 'mg-lp-stat', html: '<span>' + esc(s.label) + '</span><div class="bar"><i style="transform:scaleX(' + v.toFixed(3) + ')"></i></div><span class="v">' + esc(s.text !== undefined ? s.text : Math.round(v * 100)) + '</span>' });
            st.appendChild(rowN);
          }
          d.appendChild(st);
        }
        const isPriced = priced(it);
        const maxQ = it.qty && Number.isFinite(it.qty.max) ? it.qty.max : it.maxQty > 1 ? it.maxQty : 1;
        const tot = el('div', { class: 'tot' });
        const totalNode = el('div', { class: 'p' });
        const refreshTotal = () => {
          const total = isPriced ? it.price * qty : 0;
          const ok = !isPriced || o.checkMoney === false || canAfford(total);
          totalNode.textContent = isPriced ? yen(total) : it.owned ? '' : it.price === 0 ? '無料' : typeof it.price === 'string' ? it.price : '';
          totalNode.classList.toggle('no', !ok);
          note.classList.toggle('mg-hidden', ok);
          if (!ok) note.textContent = 'お金が足りません(所持 ' + yen(money()) + '・あと ' + yen(Math.max(0, total - money())) + ')';
          main.classList.toggle('disabled', !ok || !!it.disabled || !!it.locked || (!!it.equipped && !it.actionLabel));
        };
        if ((it.qty || maxQ > 1) && !it.owned) {
          const st = stepper({ label: it.qtyLabel || '数量', min: (it.qty && it.qty.min) || 1, max: maxQ, step: (it.qty && it.qty.step) || 1, value: qty, onChange: (v) => {
            qty = v;
            refreshTotal();
          } });
          d.appendChild(st.node);
        }
        const buy = el('div', { class: 'mg-lp-buy' });
        if (isPriced) tot.appendChild(el('div', { class: 'l', text: (it.qty || maxQ > 1) ? '合計' : '価格' }));
        tot.appendChild(totalNode);
        buy.appendChild(tot);
        const label = it.actionLabel || (it.equipped ? it.equippedLabel || '装備中' : it.owned ? o.equipLabel || '装備する' : isPriced ? o.actionLabel || '購入する' : o.actionLabel || '選択');
        const main = button(label, { icon: it.equipped ? 'check' : isPriced ? 'cart' : it.owned ? 'check' : 'chevron_right', variant: isPriced ? 'primary' : 'cyan', size: 'lg' });
        onTap(main, () => {
          if (main.classList.contains('disabled')) return;
          activate(it, qty, main);
        }, { sound: false });
        // keep the "not enough money" feedback tappable: the button stays visible but greyed
        buy.appendChild(main);
        foot.textContent = '';
        foot.appendChild(buy);
        const note = el('div', { class: 'mg-lp-note mg-hidden', text: 'お金が足りません(所持 ' + yen(money()) + ')' });
        foot.appendChild(note);
        foot.classList.remove('mg-hidden');
        refreshTotal();
        scroller.appendChild(d);
        fitSoon(d);
        fitSoon(foot);
        scroller.scrollTop = 0;
        if (!keepQty) preview(it);
        requestAnimationFrame(fitDrag);
      }

      handle.close = () => {
        if (ui.panelOpen === 'list') ui.closePanel();
      };
      handle.setItems = (items) => {
        if (o.tabs && o.tabs.length && o.tabs[tabIndex] && Array.isArray(o.tabs[tabIndex].items)) o.tabs[tabIndex].items = items;
        else o.items = items;
        if (current) {
          const id = current.id !== undefined ? current.id : current.label;
          const again = (items || []).find((x) => x && (x.id !== undefined ? x.id : x.label) === id);
          if (again) showDetail(again, true);
          else showList();
        } else renderItems();
      };
      handle.refresh = () => {
        refreshWallet();
        if (current) showDetail(current, true);
        else renderItems();
      };
      handle.select = (id) => {
        const it = itemsNow().find((x) => x && (x.id === id || x.label === id));
        if (it) tap(it, null);
        return !!it;
      };
      handle.showDetail = (id) => {
        const it = itemsNow().find((x) => x && (x.id === id || x.label === id));
        if (it) showDetail(it);
        return !!it;
      };
      handle.back = () => showList();
      handle.node = body;
      Object.defineProperty(handle, 'detailItem', { get: () => current, configurable: true });

      // opts.startTab (tab id or index) / opts.startDetail (item id): reopen where the player was
      let t0 = 0;
      if (tabsH && o.startTab !== undefined && o.startTab !== null) {
        const ti = typeof o.startTab === 'number' ? o.startTab : o.tabs.findIndex((t) => t && t.id === o.startTab);
        if (ti > 0 && ti < o.tabs.length) t0 = ti;
      }
      if (tabsH) tabsH.select(t0);
      else showList();
      const startIt = o.startDetail !== undefined && o.startDetail !== null ? itemsNow().find((x) => x && (x.id === o.startDetail || x.label === o.startDetail)) : null;
      if (startIt) showDetail(startIt);
      // first preview: the equipped / selected / first item
      else if (hasPreview) {
        const arr = itemsNow();
        preview(arr.find((x) => x && x.equipped) || arr.find((x) => x && x.selected) || arr[0]);
      }
    },
    close() {
      const cb = this._onClose;
      this._onClose = null;
      if (this._offMoney) this._offMoney();
      this._offMoney = null;
      if (this._drag) this._drag.remove();
      this._drag = null;
      if (this._studio) this._studio.classList.remove('mg-lp-studio');
      this._studio = null;
      if (previewState.active) preview3D(null);
      if (typeof cb === 'function') {
        try {
          cb();
        } catch (err) {
          reportError(err, 'ui', 'listPanel.onClose');
        }
      }
    },
  });
}
