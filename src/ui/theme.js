// MUGEN CITY — UI theme: design tokens (CSS variables), base component styles + factories,
// inline-SVG icon set, DOM helpers and the `G.ui` system object (order 24).
//
// Pure helper too: any module may import { ui, icon, el, injectCSS, onTap, button, iconButton,
// row, list, card, grid, tabs, segmented, slider, toggle, stepper, progress, badge, chip,
// sheetHeader, sheet, toast, safe, esc, ICONS } from '../ui/theme.js'.
// Look: dark glass panels, coral #FF3D71 / cyan #2DE2E6 accents, money yellow #FFD23F,
// crisp Japanese typography, ≥ 44 px touch targets, safe-area aware. No emoji anywhere.
// See docs/api/ui.md.

import { G, registerSystem, reportError } from '../core/game.js';
import { formatYen } from '../core/mathx.js';
import { ICONS, ICON_GROUPS, icon, iconPath, drawIcon, weaponIcon, registerIcon, onIconRegistered } from './icons.js';

export { ICONS, ICON_GROUPS, icon, iconPath, drawIcon, weaponIcon, registerIcon };

const ICON_NAMES = Object.keys(ICONS);
onIconRegistered((name, isNew) => {
  if (isNew) ICON_NAMES.push(name);
});

// ------------------------------------------------------------------------------------------------
// DOM helpers
// ------------------------------------------------------------------------------------------------

/** esc(s) → HTML-escaped string (null / undefined → ''). */
export function esc(s) {
  return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
}

/**
 * el(tag, props?, children?) → HTMLElement. props: {class, text, html, style (string|object),
 * attrs:{}, on:{event: handler}, parent}. children: array of nodes / strings.
 * @param {string} tag
 * @param {object} [props]
 * @param {(Node|string)[]} [children]
 * @returns {HTMLElement}
 */
export function el(tag, props, children) {
  const node = document.createElement(tag);
  if (props) {
    if (props.class) node.className = props.class;
    if (props.text !== undefined) node.textContent = props.text;
    if (props.html !== undefined) node.innerHTML = props.html;
    if (props.style) {
      if (typeof props.style === 'string') node.style.cssText = props.style;
      else Object.assign(node.style, props.style);
    }
    if (props.attrs) for (const k in props.attrs) node.setAttribute(k, props.attrs[k]);
    if (props.on) for (const k in props.on) node.addEventListener(k, props.on[k]);
    if (props.parent) props.parent.appendChild(node);
  }
  if (children) {
    for (let i = 0; i < children.length; i++) {
      const c = children[i];
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
  }
  return node;
}

/**
 * injectCSS(id, css) — adds a <style> block once (later calls with the same id replace it).
 * @param {string} id
 * @param {string} css
 */
export function injectCSS(id, css) {
  let style = document.getElementById('mg-css-' + id);
  if (!style) {
    style = document.createElement('style');
    style.id = 'mg-css-' + id;
    document.head.appendChild(style);
  }
  style.textContent = css;
}

/**
 * onTap(node, handler) — touch-safe tap: `handler(event)` on click (no 300 ms delay with
 * `touch-action: manipulation`), stops propagation, plays the `ui_tap` sound. Errors in the
 * handler are reported, never thrown. Returns the node.
 * @param {HTMLElement} node
 * @param {(e: Event) => void} handler
 * @param {{sound?: string|false}} [opts]
 * @returns {HTMLElement}
 */
export function onTap(node, handler, opts) {
  node.addEventListener('click', (e) => {
    e.stopPropagation();
    if (node.classList.contains('disabled') || node.disabled) return;
    const snd = opts && opts.sound !== undefined ? opts.sound : 'ui_tap';
    if (snd && G.audio && G.audio.play) {
      try {
        G.audio.play(snd, { volume: 0.5 });
      } catch (_) {
        /* ignore */
      }
    }
    try {
      handler(e);
    } catch (err) {
      reportError(err, 'ui', 'onTap');
    }
  });
  return node;
}

/**
 * safe(side, addPx=0) → CSS length that includes the safe-area inset of 'top'|'right'|'bottom'|'left'
 * (e.g. `node.style.bottom = safe('bottom', 12)`).
 * @param {'top'|'right'|'bottom'|'left'} side
 * @param {number} [addPx]
 * @returns {string}
 */
export function safe(side, addPx = 0) {
  const v = side === 'top' ? '--sat' : side === 'right' ? '--sar' : side === 'bottom' ? '--sab' : '--sal';
  return 'calc(var(' + v + ', 0px) + ' + addPx + 'px)';
}

function colorCss(c) {
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  return c || '';
}

// ------------------------------------------------------------------------------------------------
// Components (factories). All return DOM nodes (or small handles with `.node`); none throws.
// ------------------------------------------------------------------------------------------------

/**
 * button(label, {icon, variant:'primary'|'cyan'|'danger'|'ghost'|'glass', size:'sm'|'md'|'lg',
 * block, disabled, onTap, badge}) → HTMLButtonElement (min 44 px tall).
 */
export function button(label, opts) {
  const o = opts || {};
  const cls = 'mg-btn' + (o.variant ? ' ' + o.variant : '') + (o.size && o.size !== 'md' ? ' ' + o.size : '') + (o.block ? ' block' : '') + (o.disabled ? ' disabled' : '');
  const b = el('button', { class: cls, attrs: { type: 'button' } });
  b.innerHTML = (o.icon ? icon(o.icon, o.size === 'sm' ? 16 : 20) : '') + '<span class="lb">' + esc(label) + '</span>' + (o.badge ? '<span class="mg-badge">' + esc(o.badge) + '</span>' : '');
  if (o.disabled) b.disabled = true;
  if (typeof o.onTap === 'function') onTap(b, o.onTap, o);
  return b;
}

/**
 * iconButton(name, {label (aria + tooltip), variant:'glass'|'solid'|'ghost'|'accent', size:'sm'|'md'|'lg',
 * round, badge, onTap}) → HTMLButtonElement (44 px default).
 */
export function iconButton(name, opts) {
  const o = opts || {};
  const cls = 'mg-icon-btn' + (o.variant ? ' ' + o.variant : '') + (o.size && o.size !== 'md' ? ' ' + o.size : '') + (o.round ? ' round' : '');
  const b = el('button', { class: cls, attrs: { type: 'button', 'aria-label': o.label || name } });
  b.innerHTML = icon(name, o.size === 'sm' ? 18 : o.size === 'lg' ? 26 : 22) + (o.badge ? '<span class="mg-badge">' + esc(o.badge) + '</span>' : '');
  if (typeof o.onTap === 'function') onTap(b, o.onTap, o);
  return b;
}

/**
 * row(item, {onSelect}) → list row. item: {label, sub, icon, iconColor, price (number → ¥),
 * value (right text), badge, chevron, disabled, selected, locked, action(item)}.
 */
export function row(item, opts) {
  const it = item || {};
  const r = el('div', { class: 'mg-row' + (it.disabled ? ' disabled' : '') + (it.selected ? ' selected' : ''), attrs: { role: 'button' } });
  if (it.icon) {
    const ic = el('div', { class: 'mg-row-icon', html: icon(it.icon, 22) });
    if (it.iconColor) ic.style.color = colorCss(it.iconColor);
    r.appendChild(ic);
  }
  const main = el('div', { class: 'mg-row-main' });
  main.appendChild(el('div', { class: 'mg-row-label', text: it.label || '' }));
  if (it.sub) main.appendChild(el('div', { class: 'mg-row-sub', text: it.sub }));
  r.appendChild(main);
  if (it.badge) r.appendChild(badge(it.badge));
  if (it.price !== undefined && it.price !== null) {
    r.appendChild(el('div', { class: 'mg-row-price', text: typeof it.price === 'number' ? formatYen(it.price) : String(it.price) }));
  } else if (it.value !== undefined && it.value !== null) {
    r.appendChild(el('div', { class: 'mg-row-value', text: String(it.value) }));
  }
  if (it.locked) r.appendChild(el('div', { class: 'mg-row-end', html: icon('lock', 18) }));
  else if (it.chevron) r.appendChild(el('div', { class: 'mg-row-end', html: icon('chevron_right', 18) }));
  onTap(r, () => {
    if (it.disabled) return;
    if (typeof it.action === 'function') it.action(it);
    if (opts && typeof opts.onSelect === 'function') opts.onSelect(it);
  });
  return r;
}

/**
 * list(items, {onSelect, empty}) → container of rows (renders `empty` text when there are no items).
 */
export function list(items, opts) {
  const node = el('div', { class: 'mg-list' });
  fillList(node, items, opts);
  return node;
}

/** fillList(node, items, opts) — re-renders a list container in place. */
export function fillList(node, items, opts) {
  node.textContent = '';
  const arr = items || [];
  for (let i = 0; i < arr.length; i++) node.appendChild(row(arr[i], opts));
  if (arr.length === 0) node.appendChild(el('div', { class: 'mg-empty', text: (opts && opts.empty) || '項目がありません' }));
}

/**
 * card({title, sub, icon, color, badge, price, disabled, selected, action}) → grid card (tile).
 */
export function card(item) {
  const it = item || {};
  const c = el('div', { class: 'mg-card' + (it.disabled ? ' disabled' : '') + (it.selected ? ' selected' : ''), attrs: { role: 'button' } });
  const ic = el('div', { class: 'mg-card-icon', html: icon(it.icon || 'dot', 28) });
  if (it.color) c.style.setProperty('--mg-card', colorCss(it.color));
  c.appendChild(ic);
  c.appendChild(el('div', { class: 'mg-card-title', text: it.title || it.label || '' }));
  if (it.sub) c.appendChild(el('div', { class: 'mg-card-sub', text: it.sub }));
  if (it.price !== undefined && it.price !== null) c.appendChild(el('div', { class: 'mg-card-price', text: typeof it.price === 'number' ? formatYen(it.price) : String(it.price) }));
  if (it.badge) {
    const b = badge(it.badge);
    b.classList.add('corner');
    c.appendChild(b);
  }
  onTap(c, () => {
    if (!it.disabled && typeof it.action === 'function') it.action(it);
  });
  return c;
}

/** grid(items, {min=96}) → responsive grid of cards. */
export function grid(items, opts) {
  const g = el('div', { class: 'mg-grid' });
  g.style.gridTemplateColumns = 'repeat(auto-fill,minmax(' + ((opts && opts.min) || 96) + 'px,1fr))';
  const arr = items || [];
  for (let i = 0; i < arr.length; i++) g.appendChild(card(arr[i]));
  return g;
}

/**
 * tabs(defs:[{id, label, icon, badge}], {active=0, onChange(def, index)}) →
 * {node, select(i, silent), index}. Horizontal scrolling pill tabs.
 */
export function tabs(defs, opts) {
  const o = opts || {};
  const node = el('div', { class: 'mg-tabs', attrs: { role: 'tablist' } });
  const h = { node, index: -1, select: null };
  const items = defs || [];
  h.select = (i, silent) => {
    if (i < 0 || i >= items.length) return;
    h.index = i;
    for (let k = 0; k < node.children.length; k++) node.children[k].classList.toggle('active', k === i);
    const t = node.children[i];
    if (t && t.scrollIntoView && node.scrollWidth > node.clientWidth) {
      try {
        t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } catch (_) {
        /* ignore */
      }
    }
    if (!silent && typeof o.onChange === 'function') {
      try {
        o.onChange(items[i], i);
      } catch (err) {
        reportError(err, 'ui', 'tabs.onChange');
      }
    }
  };
  items.forEach((d, i) => {
    const t = el('button', { class: 'mg-tab', attrs: { type: 'button', role: 'tab' }, html: (d.icon ? icon(d.icon, 16) : '') + '<span>' + esc(d.label) + '</span>' + (d.badge ? '<span class="mg-badge">' + esc(d.badge) + '</span>' : '') });
    onTap(t, () => h.select(i));
    node.appendChild(t);
  });
  if (items.length) h.select(o.active > 0 ? o.active : 0, true);
  // overflow cue: fade the cut side(s) of a row wider than its sheet
  let ro = null;
  let seen = false;
  const fade = () => {
    if (!node.isConnected) {
      // removed with its panel: stop observing
      if (seen && ro) ro.disconnect();
      return;
    }
    seen = true;
    const max = node.scrollWidth - node.clientWidth;
    node.classList.toggle('mg-more-l', max > 2 && node.scrollLeft > 2);
    node.classList.toggle('mg-more-r', max > 2 && node.scrollLeft < max - 2);
  };
  node.addEventListener('scroll', fade, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    try {
      ro = new ResizeObserver(fade);
      ro.observe(node);
    } catch (_) {
      /* ignore */
    }
  }
  return h;
}

/**
 * segmented(options:[{value, label}], {value, onChange(value)}) → {node, value, set(v)}.
 */
export function segmented(options, opts) {
  const o = opts || {};
  const node = el('div', { class: 'mg-seg', attrs: { role: 'radiogroup' } });
  const h = { node, value: o.value, set: null };
  const opt = options || [];
  h.set = (v, silent) => {
    h.value = v;
    for (let i = 0; i < node.children.length; i++) node.children[i].classList.toggle('active', opt[i].value === v);
    if (!silent && typeof o.onChange === 'function') o.onChange(v);
  };
  opt.forEach((op) => node.appendChild(onTap(el('button', { class: 'mg-seg-btn', text: op.label, attrs: { type: 'button' } }), () => h.set(op.value))));
  h.set(o.value, true);
  return h;
}

function clampStep(v, min, max, step) {
  let x = Math.max(min, Math.min(max, v));
  if (step > 0) x = Math.round((x - min) / step) * step + min;
  return Math.max(min, Math.min(max, +x.toFixed(4)));
}

/**
 * slider({label, min=0, max=1, step=0, value, format(v), onChange(v), onInput(v)}) →
 * {node, value, set(v)}. Touch-friendly custom slider (44 px hit area, drag anywhere on the track).
 */
export function slider(opts) {
  const o = opts || {};
  const min = Number.isFinite(o.min) ? o.min : 0;
  const max = Number.isFinite(o.max) ? o.max : 1;
  const step = o.step || 0;
  const node = el('div', { class: 'mg-slider' });
  const head = el('div', { class: 'mg-slider-head' });
  const lab = el('div', { class: 'mg-slider-label', text: o.label || '' });
  const val = el('div', { class: 'mg-slider-val' });
  head.appendChild(lab);
  head.appendChild(val);
  if (o.label) node.appendChild(head);
  const track = el('div', { class: 'mg-slider-track', attrs: { role: 'slider', tabindex: '0', 'aria-valuemin': String(min), 'aria-valuemax': String(max) } });
  const fill = el('div', { class: 'mg-slider-fill' });
  const thumb = el('div', { class: 'mg-slider-thumb' });
  track.appendChild(fill);
  track.appendChild(thumb);
  node.appendChild(track);
  const h = { node, value: min, set: null };
  const render = () => {
    const t = max > min ? (h.value - min) / (max - min) : 0;
    fill.style.transform = 'scaleX(' + t.toFixed(4) + ')';
    thumb.style.left = (t * 100).toFixed(2) + '%';
    val.textContent = typeof o.format === 'function' ? o.format(h.value) : String(Math.round(h.value * 100) / 100);
    track.setAttribute('aria-valuenow', String(h.value));
  };
  h.set = (v, silent) => {
    const x = clampStep(Number(v) || 0, min, max, step);
    const changed = x !== h.value;
    h.value = x;
    render();
    if (changed && !silent && typeof o.onInput === 'function') o.onInput(x);
    return changed;
  };
  let pid = -1;
  const fromEvent = (e) => {
    const r = track.getBoundingClientRect();
    if (!(r.width > 0)) return;
    h.set(min + ((e.clientX - r.left) / r.width) * (max - min));
  };
  track.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    pid = e.pointerId;
    try {
      track.setPointerCapture(pid);
    } catch (_) {
      /* ignore */
    }
    node.classList.add('drag');
    fromEvent(e);
  });
  track.addEventListener('pointermove', (e) => {
    if (e.pointerId === pid) fromEvent(e);
  });
  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = -1;
    node.classList.remove('drag');
    if (typeof o.onChange === 'function') {
      try {
        o.onChange(h.value);
      } catch (err) {
        reportError(err, 'ui', 'slider.onChange');
      }
    }
  };
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);
  track.addEventListener('keydown', (e) => {
    const d = step || (max - min) / 20;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') h.set(h.value - d);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') h.set(h.value + d);
    else return;
    e.preventDefault();
    if (typeof o.onChange === 'function') o.onChange(h.value);
  });
  h.set(Number.isFinite(o.value) ? o.value : min, true);
  return h;
}

/**
 * toggle({label, sub, value, onChange(bool)}) → {node, value, set(b)}. Full-width row with a switch.
 */
export function toggle(opts) {
  const o = opts || {};
  const node = el('div', { class: 'mg-toggle-row', attrs: { role: 'switch' } });
  const main = el('div', { class: 'mg-row-main' });
  main.appendChild(el('div', { class: 'mg-row-label', text: o.label || '' }));
  if (o.sub) main.appendChild(el('div', { class: 'mg-row-sub', text: o.sub }));
  node.appendChild(main);
  const sw = el('div', { class: 'mg-switch' });
  sw.appendChild(el('i'));
  node.appendChild(sw);
  const h = { node, value: false, set: null };
  h.set = (v, silent) => {
    h.value = !!v;
    node.classList.toggle('on', h.value);
    node.setAttribute('aria-checked', String(h.value));
    if (!silent && typeof o.onChange === 'function') o.onChange(h.value);
  };
  onTap(node, () => h.set(!h.value));
  h.set(o.value, true);
  return h;
}

/**
 * stepper({label, min, max, step=1, value, format(v), onChange(v)}) → {node, value, set(v)}.
 */
export function stepper(opts) {
  const o = opts || {};
  const min = Number.isFinite(o.min) ? o.min : 0;
  const max = Number.isFinite(o.max) ? o.max : 10;
  const step = o.step || 1;
  const node = el('div', { class: 'mg-stepper' });
  if (o.label) node.appendChild(el('div', { class: 'mg-row-label', text: o.label, style: 'flex:1' }));
  const minus = iconButton('minus', { label: '減らす', size: 'sm' });
  const val = el('div', { class: 'mg-stepper-val' });
  const plus = iconButton('plus', { label: '増やす', size: 'sm' });
  node.appendChild(minus);
  node.appendChild(val);
  node.appendChild(plus);
  const h = { node, value: min, set: null };
  h.set = (v, silent) => {
    h.value = clampStep(v, min, max, step);
    val.textContent = typeof o.format === 'function' ? o.format(h.value) : String(h.value);
    minus.classList.toggle('disabled', h.value <= min);
    plus.classList.toggle('disabled', h.value >= max);
    if (!silent && typeof o.onChange === 'function') o.onChange(h.value);
  };
  onTap(minus, () => h.set(h.value - step));
  onTap(plus, () => h.set(h.value + step));
  h.set(Number.isFinite(o.value) ? o.value : min, true);
  return h;
}

/**
 * progress({value 0..1, color, label, size:'sm'|'md'}) → {node, set(v, label?)}. Bar moved with a
 * transform (no layout).
 */
export function progress(opts) {
  const o = opts || {};
  const node = el('div', { class: 'mg-progress' + (o.size === 'sm' ? ' sm' : '') });
  const lab = el('div', { class: 'mg-progress-label' });
  if (o.label) node.appendChild(lab);
  const bar = el('div', { class: 'mg-bar' });
  const fill = el('i');
  if (o.color) fill.style.background = colorCss(o.color);
  bar.appendChild(fill);
  node.appendChild(bar);
  let shown = -1;
  const h = { node, value: 0, set: null };
  h.set = (v, label) => {
    const x = Math.max(0, Math.min(1, Number(v) || 0));
    h.value = x;
    if (Math.abs(x - shown) > 0.002) {
      shown = x;
      fill.style.transform = 'scaleX(' + x.toFixed(4) + ')';
    }
    if (label !== undefined) lab.textContent = label;
  };
  if (o.label) lab.textContent = o.label;
  h.set(o.value || 0);
  return h;
}

/** badge(text, {color}) → small pill (counts, NEW, prices). */
export function badge(text, opts) {
  const b = el('span', { class: 'mg-badge', text: String(text) });
  if (opts && opts.color) b.style.background = colorCss(opts.color);
  return b;
}

/** chip(text, {icon, color}) → glass chip. */
export function chip(text, opts) {
  const o = opts || {};
  const c = el('span', { class: 'mg-chip', html: (o.icon ? icon(o.icon, 16) : '') + '<span>' + esc(text) + '</span>' });
  if (o.color) c.style.color = colorCss(o.color);
  return c;
}

/**
 * sheetHeader(title, {sub, icon, onBack, onClose}) → header row used by every sheet panel. Without
 * `onClose` the close button closes the open panel.
 */
export function sheetHeader(title, opts) {
  const o = opts || {};
  const head = el('div', { class: 'mg-sheet-head' });
  if (typeof o.onBack === 'function') head.appendChild(iconButton('back', { label: '戻る', onTap: o.onBack }));
  if (o.icon) head.appendChild(el('div', { class: 'mg-sheet-ic', html: icon(o.icon, 20) }));
  const t = el('div', { class: 'mg-sheet-titles' });
  t.appendChild(el('div', { class: 'mg-title', text: title || '' }));
  if (o.sub) t.appendChild(el('div', { class: 'mg-sub', text: o.sub }));
  head.appendChild(t);
  head.appendChild(iconButton('close', { label: '閉じる', onTap: typeof o.onClose === 'function' ? o.onClose : () => ui.closePanel && ui.closePanel() }));
  return head;
}

/**
 * sheet({title, sub, icon, onBack, onClose}) → {node, head, body}: sheet DOM (header + scrolling
 * body) to fill inside a panel's `open(container)`.
 */
export function sheet(opts) {
  const node = el('div', { class: 'mg-sheet-inner' });
  const head = sheetHeader((opts && opts.title) || '', opts);
  const body = el('div', { class: 'mg-scroll mg-sheet-body' });
  node.appendChild(head);
  node.appendChild(body);
  return { node, head, body };
}

/** toast(text, opts) — shortcut for G.ui.notify. */
export function toast(text, opts) {
  if (ui.notify) ui.notify(text, opts);
}

// ------------------------------------------------------------------------------------------------
// Base CSS (tokens + components)
// ------------------------------------------------------------------------------------------------

const BASE_CSS = `
#game{
  --mg-font:"Hiragino Sans","Noto Sans JP","Yu Gothic",system-ui,sans-serif;
  --mg-num:"SF Pro Display","Roboto","Helvetica Neue","Noto Sans JP",system-ui,sans-serif;
  --mg-coral:#FF3D71;--mg-cyan:#2DE2E6;--mg-yellow:#FFD23F;
  --mg-text:#F4F6FB;--mg-dim:#A3ABBF;--mg-faint:rgba(255,255,255,.14);
  --mg-bg:rgba(12,14,24,.6);--mg-glass:rgba(13,16,28,.62);--mg-glass-hi:rgba(30,35,56,.72);
  --mg-panel:rgba(13,15,26,.93);--mg-panel-solid:#0d0f1a;
  --mg-line:rgba(255,255,255,.12);--mg-line-hi:rgba(255,255,255,.24);
  --mg-accent:#2DE2E6;--mg-accent2:#FF3D71;--mg-good:#3DDC97;--mg-bad:#FF4D5E;--mg-warn:#FFB547;--mg-money:#FFD23F;
  --mg-radius:18px;--mg-radius-md:14px;--mg-radius-sm:10px;
  --mg-shadow:0 10px 30px rgba(0,0,0,.45);
  --mg-glow:0 0 0 1px rgba(45,226,230,.5),0 0 18px rgba(45,226,230,.32);
  --mg-glow-coral:0 0 0 1px rgba(255,61,113,.55),0 0 20px rgba(255,61,113,.35);
  --mg-hit:44px;
  --mg-ts:0 1px 2px rgba(0,0,0,.85),0 0 10px rgba(0,0,0,.45);
}
#ui{font-family:var(--mg-font);color:var(--mg-text);font-size:14px;line-height:1.4;-webkit-font-smoothing:antialiased;
  -webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;font-feature-settings:"palt"}
#ui *{box-sizing:border-box}
#ui button{font-family:var(--mg-font)}
.mg-layer{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.mg-hidden{display:none!important}
.mg-icon{display:block;flex:none}
.mg-num{font-family:var(--mg-num);font-variant-numeric:tabular-nums;letter-spacing:.01em}
.mg-panel{background:var(--mg-panel);border:1px solid var(--mg-line);border-radius:var(--mg-radius);
  box-shadow:var(--mg-shadow),inset 0 1px 0 rgba(255,255,255,.06);backdrop-filter:blur(16px) saturate(140%);
  -webkit-backdrop-filter:blur(16px) saturate(140%);pointer-events:auto}
.mg-glass{background:linear-gradient(180deg,rgba(22,26,42,.7),rgba(10,12,22,.62));border:1px solid var(--mg-line);
  border-radius:var(--mg-radius-sm);box-shadow:0 6px 18px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.06)}
.mg-title{font-size:18px;font-weight:800;letter-spacing:.04em;line-height:1.25}
.mg-sub{font-size:12.5px;color:var(--mg-dim)}
.mg-text-shadow{text-shadow:var(--mg-ts)}
.mg-empty{padding:22px 12px;text-align:center;color:var(--mg-dim);font-size:13px}
/* buttons */
.mg-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:var(--mg-hit);
  padding:0 18px;border-radius:13px;border:1px solid var(--mg-line-hi);background:rgba(255,255,255,.08);color:var(--mg-text);
  font:700 15px/1.2 var(--mg-font);letter-spacing:.03em;pointer-events:auto;cursor:pointer;touch-action:manipulation;
  user-select:none;-webkit-user-select:none;outline:none;transition:transform .09s,background .15s,border-color .15s,box-shadow .15s}
.mg-btn:active{transform:scale(.96);background:rgba(255,255,255,.15)}
.mg-btn.block{display:flex;width:100%}
.mg-btn.sm{min-height:36px;padding:0 12px;font-size:13px;border-radius:10px}
.mg-btn.lg{min-height:54px;padding:0 24px;font-size:17px;border-radius:16px}
.mg-btn.primary{background:linear-gradient(180deg,#ff5a86,#ec2a5f);color:#fff;border-color:rgba(255,255,255,.18);
  box-shadow:0 6px 20px rgba(255,61,113,.35),inset 0 1px 0 rgba(255,255,255,.3)}
.mg-btn.cyan{background:linear-gradient(180deg,#4cf0f3,#18c4cf);color:#04181b;border-color:transparent;
  box-shadow:0 6px 20px rgba(45,226,230,.3),inset 0 1px 0 rgba(255,255,255,.4)}
.mg-btn.danger{background:linear-gradient(180deg,#ff6474,#d9314a);color:#fff;border-color:transparent}
.mg-btn.ghost{background:transparent;border-color:transparent}
.mg-btn.glass{background:rgba(14,17,30,.6);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.mg-btn[disabled],.mg-btn.disabled{opacity:.38;pointer-events:none}
.mg-btn .mg-badge{position:absolute;top:-6px;right:-6px}
.mg-icon-btn{position:relative;flex:none;width:var(--mg-hit);height:var(--mg-hit);display:flex;align-items:center;justify-content:center;
  padding:0;border-radius:14px;background:linear-gradient(180deg,rgba(26,30,48,.72),rgba(12,14,24,.66));
  border:1px solid var(--mg-line);color:var(--mg-text);pointer-events:auto;cursor:pointer;touch-action:manipulation;outline:none;
  box-shadow:0 4px 14px rgba(0,0,0,.3),inset 0 1px 0 rgba(255,255,255,.07);transition:transform .09s,border-color .15s,box-shadow .15s}
.mg-icon-btn:active{transform:scale(.9);border-color:var(--mg-cyan);box-shadow:var(--mg-glow)}
.mg-icon-btn.round{border-radius:50%}
.mg-icon-btn.sm{width:36px;height:36px;border-radius:11px}
.mg-icon-btn.lg{width:54px;height:54px;border-radius:17px}
.mg-icon-btn.ghost{background:transparent;border-color:transparent;box-shadow:none}
.mg-icon-btn.accent{color:var(--mg-cyan);border-color:rgba(45,226,230,.45)}
.mg-icon-btn.disabled{opacity:.35;pointer-events:none}
.mg-icon-btn .mg-badge{position:absolute;top:-5px;right:-5px}
/* lists */
.mg-list{display:flex;flex-direction:column;gap:6px}
.mg-row{position:relative;display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 12px;border-radius:14px;
  background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.05);pointer-events:auto;cursor:pointer;
  touch-action:manipulation;transition:background .12s,border-color .12s,transform .09s}
.mg-row:active{background:rgba(45,226,230,.13);border-color:rgba(45,226,230,.5);transform:scale(.99)}
.mg-row.selected{border-color:rgba(255,61,113,.6);background:rgba(255,61,113,.1)}
.mg-row.disabled{opacity:.42;pointer-events:none}
.mg-row-main{flex:1;min-width:0}
.mg-row-label{font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-row-sub{font-size:12.5px;color:var(--mg-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.mg-row-price{font:800 15px var(--mg-num);color:var(--mg-money);font-variant-numeric:tabular-nums;white-space:nowrap}
.mg-row-value{font-weight:700;font-size:14px;color:var(--mg-dim);white-space:nowrap}
.mg-row-end{color:var(--mg-dim)}
.mg-row-icon{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none;
  background:linear-gradient(160deg,rgba(45,226,230,.18),rgba(255,61,113,.12));border:1px solid rgba(255,255,255,.08);color:var(--mg-cyan)}
/* cards */
.mg-grid{display:grid;gap:10px}
.mg-card{--mg-card:var(--mg-cyan);position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px 8px 12px;
  min-height:104px;border-radius:16px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);text-align:center;
  pointer-events:auto;cursor:pointer;touch-action:manipulation;transition:transform .09s,border-color .15s}
.mg-card:active{transform:scale(.96);border-color:var(--mg-card)}
.mg-card.selected{border-color:var(--mg-card);box-shadow:0 0 16px color-mix(in srgb,var(--mg-card) 35%,transparent)}
.mg-card.disabled{opacity:.4;pointer-events:none}
.mg-card-icon{width:48px;height:48px;border-radius:15px;display:flex;align-items:center;justify-content:center;color:var(--mg-card);
  background:color-mix(in srgb,var(--mg-card) 16%,rgba(255,255,255,.04));border:1px solid color-mix(in srgb,var(--mg-card) 40%,transparent)}
.mg-card-title{font-weight:700;font-size:13px;line-height:1.25;max-width:100%;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;
  -webkit-line-clamp:2;-webkit-box-orient:vertical}
.mg-card-sub{font-size:11.5px;color:var(--mg-dim)}
.mg-card-price{font:800 13px var(--mg-num);color:var(--mg-money)}
.mg-card .mg-badge.corner{position:absolute;top:6px;right:6px}
/* tabs / segmented */
.mg-tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;pointer-events:auto;padding:0 0 2px;flex:none}
.mg-tabs::-webkit-scrollbar{display:none}
/* overflow cue (classes kept up to date by tabs(); same look as the phone's rows) */
.mg-tabs.mg-more-r{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 44px),rgba(0,0,0,.08));mask-image:linear-gradient(90deg,#000 calc(100% - 44px),rgba(0,0,0,.08))}
.mg-tabs.mg-more-l{-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px);mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px)}
.mg-tabs.mg-more-l.mg-more-r{-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px,#000 calc(100% - 44px),rgba(0,0,0,.08));mask-image:linear-gradient(90deg,rgba(0,0,0,.08),#000 44px,#000 calc(100% - 44px),rgba(0,0,0,.08))}
.mg-tab{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 15px;border-radius:22px;
  border:1px solid var(--mg-line);background:rgba(255,255,255,.04);color:var(--mg-dim);font:700 13.5px var(--mg-font);
  pointer-events:auto;cursor:pointer;touch-action:manipulation;transition:background .15s,color .15s,border-color .15s}
.mg-tab.active{background:linear-gradient(180deg,rgba(255,61,113,.28),rgba(255,61,113,.14));border-color:rgba(255,61,113,.7);color:#fff;
  box-shadow:0 0 14px rgba(255,61,113,.22)}
.mg-seg{display:flex;padding:0;gap:0;border-radius:13px;background:rgba(255,255,255,.06);border:1px solid var(--mg-line);pointer-events:auto}
.mg-seg-btn{flex:1;min-width:0;min-height:44px;padding:0 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border:3px solid transparent;background-clip:padding-box;border-radius:13px;background-color:transparent;color:var(--mg-dim);font:700 13px var(--mg-font);
  cursor:pointer;pointer-events:auto;touch-action:manipulation;transition:background .15s,color .15s}
.mg-seg-btn.active{background-color:rgba(45,226,230,.2);color:#fff;box-shadow:inset 0 0 0 1px rgba(45,226,230,.55)}
/* slider / toggle / stepper / progress */
.mg-slider{display:flex;flex-direction:column;gap:2px;pointer-events:auto}
.mg-slider-head{display:flex;justify-content:space-between;font-size:14px;font-weight:700}
.mg-slider-val{color:var(--mg-cyan);font-family:var(--mg-num);font-variant-numeric:tabular-nums}
.mg-slider-track{position:relative;height:var(--mg-hit);touch-action:none;cursor:pointer;outline:none}
.mg-slider-track::before{content:"";position:absolute;left:0;right:0;top:50%;height:6px;margin-top:-3px;border-radius:3px;background:rgba(255,255,255,.14)}
.mg-slider-fill{position:absolute;left:0;right:0;top:50%;height:6px;margin-top:-3px;border-radius:3px;transform-origin:left center;
  background:linear-gradient(90deg,var(--mg-cyan),var(--mg-coral))}
.mg-slider-thumb{position:absolute;top:50%;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;background:#fff;
  box-shadow:0 2px 8px rgba(0,0,0,.45),0 0 0 4px rgba(45,226,230,.25);transition:box-shadow .15s}
.mg-slider.drag .mg-slider-thumb{box-shadow:0 2px 8px rgba(0,0,0,.45),0 0 0 8px rgba(45,226,230,.3)}
.mg-toggle-row{display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 12px;border-radius:14px;background:rgba(255,255,255,.045);
  pointer-events:auto;cursor:pointer;touch-action:manipulation}
.mg-switch{position:relative;flex:none;width:50px;height:30px;border-radius:15px;background:rgba(255,255,255,.16);transition:background .2s}
.mg-switch i{position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.4);
  transition:transform .2s cubic-bezier(.3,1.4,.5,1)}
.mg-toggle-row.on .mg-switch{background:var(--mg-coral)}
.mg-toggle-row.on .mg-switch i{transform:translateX(20px)}
.mg-stepper{display:flex;align-items:center;gap:8px;min-height:52px;pointer-events:auto}
.mg-stepper .mg-icon-btn.sm{width:44px;height:44px;border-radius:13px}
.mg-stepper-val{min-width:56px;text-align:center;font:800 16px var(--mg-num);font-variant-numeric:tabular-nums}
.mg-progress{display:flex;flex-direction:column;gap:4px}
.mg-progress-label{font-size:12px;color:var(--mg-dim)}
.mg-bar{height:8px;border-radius:4px;background:rgba(255,255,255,.14);overflow:hidden}
.mg-progress.sm .mg-bar{height:4px}
.mg-bar>i{display:block;height:100%;width:100%;transform-origin:left center;border-radius:inherit;
  background:linear-gradient(90deg,var(--mg-cyan),#7af7f9);transition:transform .25s}
.mg-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:15px;background:var(--mg-glass);
  border:1px solid var(--mg-line);font-weight:700;font-size:13px;white-space:nowrap}
.mg-badge{display:inline-block;min-width:19px;height:19px;padding:0 6px;border-radius:10px;background:var(--mg-coral);color:#fff;
  font:800 11px/19px var(--mg-num);text-align:center;box-shadow:0 2px 6px rgba(255,61,113,.45)}
.mg-scroll{overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y;
  pointer-events:auto;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.25) transparent}
/* sheets / panels */
.mg-sheet-host{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;pointer-events:auto;
  background:linear-gradient(180deg,rgba(4,6,12,.25),rgba(4,6,12,.62));animation:mg-fade-in .18s}
.mg-sheet{position:relative;align-self:center;width:min(calc(100% - 16px),620px);margin:0 0 calc(var(--sab,0px) + 8px);max-height:calc(100% - var(--sat,0px) - 56px);display:flex;flex-direction:column;
  padding:8px 14px 14px;animation:mg-sheet-up .28s cubic-bezier(.2,.9,.3,1.05)}
.mg-sheet::before{content:"";display:block;width:40px;height:4px;border-radius:2px;background:rgba(255,255,255,.22);margin:0 auto 8px;flex:none}
.mg-sheet-inner{display:flex;flex-direction:column;min-height:0;flex:1}
.mg-sheet-head{display:flex;align-items:center;gap:10px;margin-bottom:10px;flex:none}
.mg-sheet-titles{flex:1;min-width:0}
.mg-sheet-titles .mg-title,.mg-sheet-head>.mg-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-sheet-ic{width:36px;height:36px;border-radius:11px;display:flex;align-items:center;justify-content:center;color:var(--mg-coral);
  background:rgba(255,61,113,.14);flex:none}
.mg-sheet-body{flex:1;min-height:0}
.mg-sheet .mg-tabs{margin-bottom:10px}
.mg-center-host{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;pointer-events:auto;
  background:rgba(4,6,12,.62);animation:mg-fade-in .15s}
.mg-center-card{width:min(100%,360px);padding:22px 20px 18px;animation:mg-pop .22s cubic-bezier(.2,.9,.3,1.2)}
.mg-full-host{position:absolute;inset:0;pointer-events:auto;animation:mg-fade-in .18s}
.mg-overlay-host{position:absolute;inset:0;pointer-events:auto}
/* phone grid (phone.js) */
.mg-apps{display:grid;grid-template-columns:repeat(4,1fr);gap:14px 6px;padding:6px 0}
.mg-app{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;padding:6px 2px;border-radius:14px;
  pointer-events:auto;cursor:pointer;font:700 11.5px/1.2 var(--mg-font);color:var(--mg-text);text-align:center;touch-action:manipulation}
.mg-app .ic{width:56px;height:56px;border-radius:17px;display:flex;align-items:center;justify-content:center;color:#fff;
  background:linear-gradient(150deg,rgba(45,226,230,.42),rgba(255,61,113,.34));border:1px solid rgba(255,255,255,.16);
  box-shadow:0 6px 16px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.25);transition:transform .1s}
.mg-app .mg-badge{position:absolute;top:0;right:8px}
.mg-app:active .ic{transform:scale(.92)}
.mg-pause{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;
  background:rgba(4,6,12,.72);pointer-events:auto;animation:mg-fade-in .15s}
.mg-pause .t{font:900 30px/1 var(--mg-font);letter-spacing:.2em}
@keyframes mg-pop{from{transform:scale(.9);opacity:0}to{transform:scale(1);opacity:1}}
@keyframes mg-slide-down{from{transform:translateY(-14px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes mg-slide-up{from{transform:translateY(24px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes mg-sheet-up{from{transform:translateY(60px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes mg-fade-in{from{opacity:0}to{opacity:1}}
@keyframes mg-blink{0%,100%{opacity:1}50%{opacity:.25}}
/* test mode: no animations, so scripted screenshots are deterministic */
#ui.mg-test *,#ui.mg-test *::before,#ui.mg-test *::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important}
`;

const LAYER_Z = { world: 10, hud: 20, controls: 30, panel: 40, overlay: 50, top: 60 };
const layers = {};

// ------------------------------------------------------------------------------------------------
// G.ui
// ------------------------------------------------------------------------------------------------

export const ui = registerSystem({
  name: 'ui',
  order: 24,
  runWhenPaused: true,

  /** the #ui overlay element (pointer-events: none; controls opt back in) */
  root: null,
  /** icon markup table and names (see ICON_GROUPS for categories) */
  icons: ICONS,
  iconNames: ICON_NAMES,
  iconGroups: ICON_GROUPS,
  /** name of the open panel, or null */
  panelOpen: null,

  icon,
  /**
   * registerIcon(name, svg, {override}) → bool — adds an inline SVG icon (24×24 stroke markup, or a
   * whole `<svg>` string) usable everywhere (`icon()`, toasts, blips, canvas `drawIcon`). Existing
   * names are kept unless `override: true`.
   */
  registerIcon,
  el,
  esc,
  injectCSS,
  onTap,
  safe,
  /** component factories (same functions as the module exports) */
  c: { button, iconButton, row, list, fillList, card, grid, tabs, segmented, slider, toggle, stepper, progress, badge, chip, sheetHeader, sheet, toast },

  /**
   * layer(name, zIndex?) → HTMLElement. Returns (creating on first use) a full-frame layer
   * inside #ui. Built-in layers, back to front: world(10) hud(20) controls(30) panel(40)
   * overlay(50) top(60).
   * @param {string} name
   * @param {number} [zIndex]
   * @returns {HTMLElement}
   */
  layer(name, zIndex) {
    let node = layers[name];
    if (node) return node;
    const root = ensureRoot(this);
    node = el('div', { class: 'mg-layer mg-layer-' + name });
    node.style.zIndex = String(zIndex !== undefined ? zIndex : LAYER_Z[name] !== undefined ? LAYER_Z[name] : 25);
    root.appendChild(node);
    layers[name] = node;
    return node;
  },

  /**
   * safeInsets() → {top, right, bottom, left} in CSS px (resolved safe-area insets of #game).
   */
  safeInsets() {
    const out = { top: 0, right: 0, bottom: 0, left: 0 };
    try {
      const cs = getComputedStyle(document.getElementById('game') || document.documentElement);
      out.top = parseFloat(cs.getPropertyValue('--sat')) || 0;
      out.right = parseFloat(cs.getPropertyValue('--sar')) || 0;
      out.bottom = parseFloat(cs.getPropertyValue('--sab')) || 0;
      out.left = parseFloat(cs.getPropertyValue('--sal')) || 0;
    } catch (_) {
      /* ignore */
    }
    return out;
  },

  init() {
    ensureRoot(this);
    injectCSS('theme', BASE_CSS);
    for (const name in LAYER_Z) this.layer(name);
    const touchMode = G.input ? G.input.isTouch : false;
    this.root.classList.toggle('mg-touch', !!touchMode);
    this.root.classList.toggle('mg-desktop', !touchMode);
    this.root.classList.toggle('mg-test', !!G.flags.test);
    // desktop without pointer lock (sandboxed embed): the mouse cannot attack / aim, so the
    // on-screen buttons are shown and clicked instead
    G.events.on('input:pointerlock', (e) => {
      if (e && e.available === false) {
        this.root.classList.remove('mg-desktop');
        G.events.emit('ui:controlsmode', { touch: true });
      }
    });
  },
});

function ensureRoot(self) {
  if (self.root) return self.root;
  let root = document.getElementById('ui');
  if (!root) {
    const frame = document.getElementById('game') || document.body;
    root = el('div', { attrs: { id: 'ui' }, style: 'position:absolute;inset:0;pointer-events:none;overflow:hidden' });
    frame.appendChild(root);
  }
  self.root = root;
  return root;
}

export default ui;
