// MUGEN CITY — UI test room: skin components (button, pill, chip, label, panel, ring, wheel,
// sheet, toast, banner, stick ghost). They look like the concept mocks (which copy the game's
// touch-button glass) and sit on the skin's layer; positions are mock design px (390 × 844, the
// centre of the element) mapped to the screen by the layout (see skins.js `ctx.pos`).
//
// Every component: {node, spec, set(patch), show(on), remove(), visible}. Gesture handlers come
// from the spec (tap, double, hold, release, holdMs, swipeUp … see gestures.js) and may be swapped
// with set({tap: …}). Components do not drive the game themselves: handlers call ctx.input.

import { injectCSS, esc } from '../ui/theme.js';
import { icon } from '../ui/icons.js';
import { attachGestures, GESTURE } from './gestures.js';

const CSS = `
.ut-layer{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:hidden}
.ut-surface{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;touch-action:none}
.ut-layer.ut-off{display:none}
.ut-tb{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:0;margin:0;border-radius:50%;box-sizing:border-box;
  color:#fff;font-family:var(--mg-font);font-weight:800;font-size:9.5px;line-height:1;touch-action:none;pointer-events:auto;user-select:none;-webkit-user-select:none;
  background:radial-gradient(120% 120% at 30% 18%,rgba(255,255,255,.2),rgba(16,19,32,.5) 58%,rgba(8,10,18,.62)),rgba(10,14,24,.35);
  border:1.5px solid rgba(255,255,255,.3);box-shadow:0 0 0 1px rgba(0,0,0,.42),0 6px 18px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.18);
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);transition:transform .08s ease-out,border-color .12s,box-shadow .12s,opacity .12s}
.ut-tb>svg{width:44%;height:44%;flex:none;filter:drop-shadow(0 0 1px rgba(0,0,0,.75)) drop-shadow(0 1px 2px rgba(0,0,0,.6))}
.ut-tb .lb{max-width:94%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;letter-spacing:.02em;text-shadow:0 0 2px rgba(0,0,0,.9),0 1px 2px rgba(0,0,0,.9)}
.ut-tb.xl .lb{font-size:12px}.ut-tb.sm .lb{font-size:8px}.ut-tb.sm>svg{width:48%;height:48%}
.ut-tb.pl{border-radius:999px;flex-direction:row;gap:6px;padding:0 12px}.ut-tb.pl>svg{width:22px;height:22px}.ut-tb.pl .lb{font-size:12px}
.ut-tb.coral{border-color:rgba(255,61,113,.75);background:radial-gradient(120% 120% at 30% 18%,rgba(255,140,165,.4),rgba(92,14,40,.55) 58%,rgba(40,6,18,.66)),rgba(24,6,14,.35)}
.ut-tb.cyan{border-color:rgba(45,226,230,.7);background:radial-gradient(120% 120% at 30% 18%,rgba(150,250,252,.34),rgba(10,70,80,.52) 58%,rgba(4,26,32,.66)),rgba(4,18,24,.35)}
.ut-tb.gold{border-color:rgba(255,210,63,.8)}.ut-tb.dim{opacity:.6}
.ut-tb.ghost{background:rgba(10,14,24,.22);border-color:rgba(255,255,255,.18);box-shadow:none}
.ut-tb.dn{transform:scale(.9);border-color:#2DE2E6;box-shadow:0 0 0 3px rgba(45,226,230,.22),0 0 24px rgba(45,226,230,.55)}
.ut-tb.coral.dn{border-color:#FF3D71;box-shadow:0 0 0 3px rgba(255,61,113,.25),0 0 26px rgba(255,61,113,.6)}
.ut-tb.on{border-color:#FFD23F;box-shadow:0 0 18px rgba(255,210,63,.5)}
.ut-tb.off{opacity:.35}
.ut-tb .rg{position:absolute;inset:-6px;border-radius:50%;pointer-events:none;opacity:0;
  background:conic-gradient(#FFD23F calc(var(--p,0) * 360deg),transparent 0);
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 4px),#000 calc(100% - 3px));mask:radial-gradient(farthest-side,transparent calc(100% - 4px),#000 calc(100% - 3px))}
.ut-tb.pl .rg{border-radius:999px;inset:-5px;background:none;border:3px solid #FFD23F;-webkit-mask:none;mask:none;clip-path:inset(0 calc(100% - var(--p,0) * 100%) 0 0)}
.ut-tb.ring .rg{opacity:1}
.ut-tb .cg{position:absolute;inset:-6px;border-radius:inherit;border:3px solid #FFD23F;opacity:0;pointer-events:none}
.ut-tb.chg .cg{animation:ut-chg .38s linear forwards}
@keyframes ut-chg{0%{opacity:.15;transform:scale(1.18)}100%{opacity:0;transform:scale(1)}}
.ut-tb .bd{position:absolute;right:-4px;top:-6px;padding:2px 5px;border-radius:8px;background:#FFD23F;color:#1a1400;font-size:9px;font-weight:900;font-family:var(--mg-num)}
.ut-chip{position:absolute;transform:translate(-50%,-100%);display:flex;align-items:center;gap:8px;height:40px;padding:0 14px 0 4px;border-radius:22px;box-sizing:border-box;
  border:1.5px solid rgba(45,226,230,.85);background:linear-gradient(180deg,rgba(18,40,52,.92),rgba(8,18,28,.9));box-shadow:0 8px 22px rgba(0,0,0,.45),0 0 16px rgba(45,226,230,.35);
  color:#fff;font-family:var(--mg-font);font-size:13px;font-weight:900;white-space:nowrap;touch-action:none;pointer-events:auto;transition:transform .08s;user-select:none;-webkit-user-select:none}
.ut-chip::before{content:'';position:absolute;left:-2px;right:-2px;top:-4px;bottom:-4px}
.ut-chip .ci{width:32px;height:32px;border-radius:50%;background:#2DE2E6;color:#06202a;display:flex;align-items:center;justify-content:center;flex:none}
.ut-chip .ci svg{width:20px;height:20px}
.ut-chip::after{content:'';position:absolute;left:50%;bottom:-8px;margin-left:-6px;border:6px solid transparent;border-top-color:rgba(45,226,230,.85);border-bottom:0}
.ut-chip.dn{transform:translate(-50%,-100%) scale(.93)}
.ut-chip.coral{border-color:#FF3D71}.ut-chip.coral .ci{background:#FF3D71;color:#2a0612}.ut-chip.coral::after{border-top-color:#FF3D71}
.ut-chip.gold{border-color:#FFD23F}.ut-chip.gold .ci{background:#FFD23F;color:#2a2000}.ut-chip.gold::after{border-top-color:#FFD23F}
.ut-chip.ring .ci{box-shadow:0 0 0 3px rgba(255,210,63,calc(var(--p,0)))}
.ut-tag{position:absolute;padding:4px 8px;border-radius:10px;background:rgba(10,12,22,.66);border:1px solid rgba(255,255,255,.18);color:#F4F6FB;
  font-family:var(--mg-font);font-size:11px;font-weight:800;white-space:nowrap;pointer-events:none}
.ut-tag.coral{border-color:rgba(255,61,113,.7);color:#FFC2D2}.ut-tag.gold{border-color:rgba(255,210,63,.8);color:#FFE9A6}
.ut-panel{position:absolute;box-sizing:border-box;padding:8px 12px;border-radius:14px;background:rgba(10,12,22,.62);border:1px solid rgba(255,255,255,.16);
  color:#F4F6FB;font-family:var(--mg-font);pointer-events:none;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.ut-panel .bg{font-family:var(--mg-num);font-size:30px;font-weight:900;line-height:1}.ut-panel .un{font-size:11px;font-weight:700;color:#A3ABBF;margin-left:4px}
.ut-panel .ln{font-size:11px;font-weight:700;color:#DDE3F0;margin-top:4px;white-space:nowrap}
.ut-ring{position:absolute;border-radius:50%;pointer-events:none;transform:translate(-50%,-50%);
  background:conic-gradient(var(--c,#FFD23F) calc(var(--p,0) * 360deg),rgba(255,255,255,.14) 0);
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 5px),#000 calc(100% - 4px));mask:radial-gradient(farthest-side,transparent calc(100% - 5px),#000 calc(100% - 4px))}
.ut-toast{position:absolute;left:50%;transform:translateX(-50%);padding:8px 16px;border-radius:16px;background:rgba(13,16,28,.9);border:1.5px solid rgba(255,255,255,.22);
  color:#fff;font-family:var(--mg-font);font-size:13px;font-weight:900;white-space:nowrap;pointer-events:none;box-shadow:0 8px 22px rgba(0,0,0,.4);transition:opacity .18s}
.ut-toast.hide{opacity:0}
.ut-toast.warn{border-color:rgba(255,181,71,.85);color:#FFE2B0}
.ut-banner{position:absolute;left:50%;transform:translateX(-50%);padding:7px 14px;border-radius:16px;background:rgba(4,26,32,.82);border:1.5px solid #2DE2E6;
  color:#fff;font-family:var(--mg-font);font-size:12px;font-weight:900;white-space:nowrap;pointer-events:none}
.ut-hring{position:absolute;width:76px;height:76px;margin:-38px 0 0 -38px;border-radius:50%;pointer-events:none;display:none;
  background:conic-gradient(#FFD23F calc(var(--p,0) * 360deg),rgba(255,255,255,.16) 0);
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 5px),#000 calc(100% - 4px));mask:radial-gradient(farthest-side,transparent calc(100% - 5px),#000 calc(100% - 4px))}
.ut-ghost-ring{position:absolute;border-radius:50%;border:2px solid rgba(255,255,255,.28);background:rgba(255,255,255,.04);pointer-events:none;transform:translate(-50%,-50%)}
.ut-ghost-dot{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(255,255,255,.32);pointer-events:none}
.ut-pop{position:absolute;inset:0;pointer-events:auto;background:rgba(5,7,14,.55);touch-action:none}
.ut-pop .wt{position:absolute;width:108px;height:108px;margin:-54px 0 0 -54px;border-radius:50%;background:rgba(13,16,28,.9);border:1.5px solid rgba(255,255,255,.25);
  display:flex;align-items:center;justify-content:center;text-align:center;font-family:var(--mg-font);font-size:13px;font-weight:900;color:#fff;box-sizing:border-box;padding:10px;pointer-events:none}
.ut-pop .ut-tb.sel{border-color:#FFD23F;box-shadow:0 0 0 3px rgba(255,210,63,.3),0 0 20px rgba(255,210,63,.5)}
.ut-sheet{position:absolute;left:0;right:0;bottom:0;padding:18px 16px calc(var(--sab,0px) + 24px);border-radius:22px 22px 0 0;background:rgba(13,16,28,.96);
  border-top:1.5px solid rgba(255,255,255,.18);display:flex;flex-direction:column;gap:14px;font-family:var(--mg-font);color:#F4F6FB}
.ut-sheet .st{font-size:15px;font-weight:900}
.ut-sheet .sg{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.ut-sheet button{height:74px;border-radius:16px;border:1.5px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#F4F6FB;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:6px;font-family:inherit;font-size:11px;font-weight:800;padding:0;touch-action:manipulation}
.ut-sheet button svg{width:26px;height:26px}
`;

export function installCSS() {
  injectCSS('uitest-skin', CSS);
}

// ------------------------------------------------------------------------------------------------
// ghost taps
// ------------------------------------------------------------------------------------------------

/** the room's own layers: the skin's surface and components, and the room's top bar */
const OWN_LAYERS = '.mg-layer-uitest_skin, .mg-layer-uitest_surface, .mg-layer-uitest_top';
/** a click this long (ms) after the finger lifted is no longer the tap's own */
const GHOST_MS = 700;

/**
 * guardGhostClicks() — once per page. A browser follows a touch with a `click`, hit-tested where
 * the finger was only after it lifted. Rings, wheels, sheets, fans and drop-downs close on
 * pointerdown / pointerup and leave the screen at once, so that click would land on whatever lies
 * beneath (over the minimap it opens the map; over a HUD button it presses it). So: a click that
 * follows a touch begun on the room's own layers is let through only when it lands on the element
 * that touch began on (or inside it, e.g. a sheet's own buttons, which act on click); any other
 * target is swallowed. Keyboard clicks (detail 0) and scripted ones pass.
 */
export function guardGhostClicks() {
  if (typeof window === 'undefined' || window.__mgUtGhostGuard) return;
  window.__mgUtGhostGuard = true;
  const taps = new Map(); // pointerId → {target, own (began on the room's layers), up (ms of the lift, 0 while down)}
  const now = () => performance.now();
  const prune = (t) => {
    taps.forEach((r, id) => {
      if (r.up && t - r.up > GHOST_MS) taps.delete(id);
    });
  };
  window.addEventListener(
    'pointerdown',
    (e) => {
      prune(now());
      const n = e.target;
      taps.set(e.pointerId, { target: n, own: !!(n && n.closest && n.closest(OWN_LAYERS)), up: 0 });
    },
    true,
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      const r = taps.get(e.pointerId);
      if (r) r.up = now();
    },
    true,
  );
  window.addEventListener('pointercancel', (e) => taps.delete(e.pointerId), true);
  window.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || e.detail === 0 || !taps.size) return;
      const t = now();
      prune(t);
      // the click names its pointer (a PointerEvent); else it is the tap of the touch that lifted last
      let id = e.pointerId;
      let r = id !== undefined ? taps.get(id) : undefined;
      if (!r) {
        taps.forEach((q, k) => {
          if (q.up && (!r || q.up > r.up)) {
            r = q;
            id = k;
          }
        });
      }
      if (!r || !r.up) return;
      taps.delete(id);
      if (!r.own) return;
      const n = e.target;
      const own = r.target;
      if (own.isConnected && n && (own === n || own.contains(n) || (n.contains && n.contains(own)))) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
}

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
}

const TONES = ['coral', 'cyan', 'gold', 'ghost'];
/** gesture options a component passes from its spec to the recogniser (gestures.js) */
const PASS = ['holdMs', 'waitDouble', 'ring', 'swipeEarly', 'tapMs', 'slop', 'doubleMs', 'doubleDist', 'swipeMin', 'swipeMs', 'swipeRatio'];

/**
 * Base for positioned, gesture-driven elements. `layout` = {box(spec) → {x, y, w, h} css px of the
 * element's top-left corner and size, or null to hide}, `root` = parent node.
 */
function base(kind, ctx, spec, node) {
  // test hook: [data-ut="<id>"] finds a skin's element (tools/uitest/run.mjs room.skinEl)
  if (spec && spec.id !== undefined) node.setAttribute('data-ut', String(spec.id));
  const c = {
    kind,
    node,
    spec: Object.assign({}, spec),
    visible: spec.hidden !== true,
    removed: false,
    _detach: null,
    set(patch) {
      if (!patch || c.removed) return c;
      let changed = false;
      for (const k in patch) {
        if (c.spec[k] !== patch[k]) {
          changed = true;
          break;
        }
      }
      if (!changed) return c;
      const before = c.spec.label;
      Object.assign(c.spec, patch);
      if ('hidden' in patch) c.visible = patch.hidden !== true;
      c.render();
      if (patch.label !== undefined && patch.label !== before && c.spec.flashOnChange !== false && c.flash) c.flash();
      return c;
    },
    show(on) {
      if (c.visible === (on !== false)) return c;
      c.visible = on !== false;
      c.node.style.display = c.visible ? '' : 'none';
      if (!c.visible && c._detach && c._detach.cancel) c._detach.cancel();
      if (c.visible) c.place();
      return c;
    },
    remove() {
      if (c.removed) return;
      c.removed = true;
      if (c._detach) c._detach();
      c.node.remove();
      ctx._forget(c);
    },
    render() {},
    place() {},
  };
  return c;
}

/**
 * button(ctx, spec) — round (size = diameter, design px) or pill (w, h). spec: {id, x, y, size | w,h,
 * icon, label, tone: 'coral'|'cyan'|'gold'|'ghost', dim, on (lit), off (greyed: still tappable),
 * badge, btn (a G.input button held while the finger is down), gestures…, anchor}
 */
export function button(ctx, spec) {
  const node = el('div', 'ut-tb');
  node.setAttribute('role', 'button');
  const c = base('button', ctx, spec, node);
  const rg = el('span', 'rg');
  const cg = el('span', 'cg');
  let heldBtn = null;
  c.render = () => {
    const s = c.spec;
    const pill = !!(s.w && s.h) && !s.size;
    let cls = 'ut-tb' + (pill ? ' pl' : '');
    if (s.tone && TONES.includes(s.tone)) cls += ' ' + s.tone;
    if (s.dim) cls += ' dim';
    if (s.on) cls += ' on';
    if (s.off) cls += ' off';
    if (s.cls) cls += ' ' + s.cls;
    const d = pill ? 0 : s.size || 56;
    if (!pill && d >= 76) cls += ' xl';
    else if (!pill && d <= 50) cls += ' sm';
    const keep = node.className.split(' ').filter((k) => k === 'dn' || k === 'ring' || k === 'chg');
    node.className = cls + (keep.length ? ' ' + keep.join(' ') : '');
    let html = '';
    if (s.icon) html += icon(s.icon, 24);
    if (s.label) html += '<span class="lb">' + esc(s.label) + '</span>';
    if (s.badge !== undefined && s.badge !== null && s.badge !== '') html += '<span class="bd">' + esc(String(s.badge)) + '</span>';
    if (node._html !== html) {
      node._html = html;
      node.innerHTML = html;
      node.appendChild(rg);
      node.appendChild(cg);
    }
    node.setAttribute('aria-label', s.label || s.id || '');
    c.place();
    node.style.display = c.visible ? '' : 'none';
  };
  c.place = () => {
    const b = ctx._box(c.spec);
    if (!b) return;
    node.style.left = b.x + 'px';
    node.style.top = b.y + 'px';
    node.style.width = b.w + 'px';
    node.style.height = b.h + 'px';
  };
  c.flash = () => {
    node.classList.remove('chg');
    void node.offsetWidth;
    node.classList.add('chg');
  };
  /** ring(progress 0..1 | -1 to hide) — the hold ring (drawn automatically for `hold`) */
  c.ring = (p) => {
    if (p < 0) node.classList.remove('ring');
    else {
      node.classList.add('ring');
      node.style.setProperty('--p', p.toFixed(3));
    }
  };
  const spec2 = {};
  const live = () => {
    const s = c.spec;
    for (const k of PASS) spec2[k] = s[k];
    spec2.tap = s.tap;
    spec2.double = s.double;
    spec2.hold = s.hold;
    spec2.release = s.release;
    spec2.move = s.move;
    spec2.swipeUp = s.swipeUp;
    spec2.swipeDown = s.swipeDown;
    spec2.swipeLeft = s.swipeLeft;
    spec2.swipeRight = s.swipeRight;
    spec2.down = (e) => {
      node.classList.add('dn');
      if (s.btn) {
        heldBtn = s.btn;
        ctx.input.hold(heldBtn, true);
      }
      if (typeof s.down === 'function') s.down(e);
    };
    spec2.up = (e) => {
      node.classList.remove('dn');
      if (heldBtn) {
        ctx.input.hold(heldBtn, false);
        heldBtn = null;
      }
      if (typeof s.up === 'function') s.up(e);
    };
    return spec2;
  };
  c._detach = attachGestures(node, live, { onRing: (p) => c.ring(p) });
  c.render();
  return c;
}

/**
 * chip(ctx, spec) — a world-anchored pill pointing down at something: {x, y (the arrow tip, design
 * px) | at: entity | {x, y, z} (world point; projected every frame, hidden off screen), lift (m
 * above `at`, default 1.2), icon, label, tone, gestures…}
 */
export function chip(ctx, spec) {
  const node = el('div', 'ut-chip');
  node.setAttribute('role', 'button');
  const c = base('chip', ctx, spec, node);
  c.render = () => {
    const s = c.spec;
    let cls = 'ut-chip';
    if (s.tone && TONES.includes(s.tone)) cls += ' ' + s.tone;
    if (s.cls) cls += ' ' + s.cls;
    const keep = node.classList.contains('dn') ? ' dn' : '';
    node.className = cls + keep;
    const html = '<span class="ci">' + icon(s.icon || 'interact', 20) + '</span><span>' + esc(s.label || '') + '</span>';
    if (node._html !== html) {
      node._html = html;
      node.innerHTML = html;
    }
    c.place();
  };
  c.place = () => {
    const s = c.spec;
    let p = null;
    if (s.at) p = ctx.project(s.at, s.lift !== undefined ? s.lift : 1.2);
    else p = ctx.pos(s.x, s.y, s.anchor);
    const on = c.visible && !!p;
    node.style.display = on ? '' : 'none';
    if (!p) return;
    node.style.left = p.x.toFixed(1) + 'px';
    node.style.top = (p.y - 8).toFixed(1) + 'px';
  };
  const live = () => {
    const s = c.spec;
    const out = {};
    for (const k of PASS) out[k] = s[k];
    return Object.assign(out, {
      tap: s.tap,
      double: s.double,
      hold: s.hold,
      release: s.release,
      swipeUp: s.swipeUp,
      swipeDown: s.swipeDown,
      swipeLeft: s.swipeLeft,
      swipeRight: s.swipeRight,
      down: (e) => {
        node.classList.add('dn');
        if (typeof s.down === 'function') s.down(e);
      },
      up: (e) => {
        node.classList.remove('dn');
        if (typeof s.up === 'function') s.up(e);
      },
    });
  };
  c._detach = attachGestures(node, live, {
    onRing: (p) => {
      node.classList.toggle('ring', p >= 0);
      node.style.setProperty('--p', Math.max(0, p).toFixed(3));
    },
  });
  c.render();
  return c;
}

/** label(ctx, {x, y, text, align: 'left'|'right'|'center', tone}) — a non-interactive tag */
export function label(ctx, spec) {
  const node = el('div', 'ut-tag');
  const c = base('label', ctx, spec, node);
  c.render = () => {
    const s = c.spec;
    node.className = 'ut-tag' + (s.tone && TONES.includes(s.tone) ? ' ' + s.tone : '');
    node.textContent = s.text || '';
    c.place();
  };
  c.place = () => {
    const s = c.spec;
    const p = ctx.pos(s.x, s.y, s.anchor);
    node.style.display = c.visible && p ? '' : 'none';
    if (!p) return;
    node.style.left = p.x + 'px';
    node.style.top = p.y + 'px';
    const tx = s.align === 'right' ? '-100%' : s.align === 'left' ? '0' : '-50%';
    node.style.transform = 'translate(' + tx + ',-50%)';
  };
  c.render();
  return c;
}

/** panel(ctx, {x, y (top-left), w, big, unit, lines: [string]}) — a read-only info box */
export function panel(ctx, spec) {
  const node = el('div', 'ut-panel');
  const c = base('panel', ctx, spec, node);
  c.render = () => {
    const s = c.spec;
    let html = '';
    if (s.big !== undefined && s.big !== null) html += '<div><span class="bg">' + esc(String(s.big)) + '</span>' + (s.unit ? '<span class="un">' + esc(s.unit) + '</span>' : '') + '</div>';
    for (const ln of s.lines || []) html += '<div class="ln">' + esc(String(ln)) + '</div>';
    if (node._html !== html) {
      node._html = html;
      node.innerHTML = html;
    }
    c.place();
  };
  c.place = () => {
    const s = c.spec;
    const p = ctx.pos(s.x, s.y, s.anchor);
    node.style.display = c.visible && p ? '' : 'none';
    if (!p) return;
    node.style.left = p.x + 'px';
    node.style.top = p.y + 'px';
    if (s.w) node.style.width = Math.round(s.w * ctx.S) + 'px';
  };
  c.render();
  return c;
}

/** ring(ctx, {x, y, size, value 0..1, color}) — a standalone progress ring (fuel, charge …) */
export function ring(ctx, spec) {
  const node = el('div', 'ut-ring');
  const c = base('ring', ctx, spec, node);
  c.render = () => {
    const s = c.spec;
    node.style.setProperty('--p', Math.max(0, Math.min(1, s.value || 0)).toFixed(3));
    if (s.color) node.style.setProperty('--c', s.color);
    c.place();
  };
  c.place = () => {
    const s = c.spec;
    const p = ctx.pos(s.x, s.y, s.anchor);
    node.style.display = c.visible && p ? '' : 'none';
    if (!p) return;
    const d = Math.round((s.size || 64) * ctx.S);
    node.style.left = p.x + 'px';
    node.style.top = p.y + 'px';
    node.style.width = d + 'px';
    node.style.height = d + 'px';
  };
  c.render();
  return c;
}

/**
 * wheel(ctx, {title, items: [{icon, label, act()}] (≤ 8), x = 195, y = 470, r = 122, onClose})
 * A radial pop-up over a dim backdrop: tap an item (its act runs, the wheel closes) or the
 * backdrop (closes). For hold-and-slide selection: highlight(x, y) while the finger moves and
 * pick(x, y) on release (both css px).
 */
export function wheel(ctx, spec) {
  const node = el('div', 'ut-pop');
  const c = base('wheel', ctx, spec, node);
  const btns = [];
  c.render = () => {
    const s = c.spec;
    node.innerHTML = '';
    btns.length = 0;
    const center = ctx.pos(s.x !== undefined ? s.x : 195, s.y !== undefined ? s.y : 470, 'c');
    const R = (s.r || 122) * ctx.S;
    const t = el('div', 'wt');
    t.textContent = s.title || '';
    t.style.left = center.x + 'px';
    t.style.top = center.y + 'px';
    node.appendChild(t);
    const items = (s.items || []).slice(0, 8);
    const d = Math.max(44, Math.round(64 * ctx.S));
    items.forEach((it, i) => {
      const a = -Math.PI / 2 + (i / items.length) * Math.PI * 2;
      const b = el('div', 'ut-tb sm');
      b.innerHTML = icon(it.icon || 'dot', 24) + '<span class="lb">' + esc(it.label || '') + '</span>';
      b.style.width = b.style.height = d + 'px';
      b.style.left = center.x + Math.cos(a) * R - d / 2 + 'px';
      b.style.top = center.y + Math.sin(a) * R - d / 2 + 'px';
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
      });
      b.addEventListener('pointerup', (e) => {
        e.stopPropagation();
        c.choose(i);
      });
      node.appendChild(b);
      btns.push({ node: b, x: center.x + Math.cos(a) * R, y: center.y + Math.sin(a) * R, it });
    });
  };
  node.addEventListener('pointerup', (e) => {
    if (e.target === node) c.close();
  });
  c.choose = (i) => {
    const b = btns[i];
    c.close();
    if (b && typeof b.it.act === 'function') b.it.act(b.it);
  };
  c.nearest = (x, y) => {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < btns.length; i++) {
      const d = Math.hypot(btns[i].x - x, btns[i].y - y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return bd < 60 * ctx.S ? best : -1;
  };
  c.highlight = (x, y) => {
    const i = c.nearest(x, y);
    btns.forEach((b, k) => b.node.classList.toggle('sel', k === i));
    return i;
  };
  c.pick = (x, y) => {
    const i = c.nearest(x, y);
    if (i >= 0) c.choose(i);
    else c.close();
    return i;
  };
  c.close = () => {
    if (c.removed) return;
    c.remove();
    if (typeof c.spec.onClose === 'function') c.spec.onClose();
  };
  c.render();
  return c;
}

/** sheet(ctx, {title, items: [{icon, label, act()}] (≤ 12), onClose}) — bottom sheet, 4 per row */
export function sheet(ctx, spec) {
  const node = el('div', 'ut-pop');
  const c = base('sheet', ctx, spec, node);
  c.render = () => {
    const s = c.spec;
    node.innerHTML = '';
    const box = el('div', 'ut-sheet');
    const t = el('div', 'st');
    t.textContent = s.title || '';
    box.appendChild(t);
    const g = el('div', 'sg');
    (s.items || []).slice(0, 12).forEach((it) => {
      const b = el('button', '', icon(it.icon || 'dot', 26) + '<span>' + esc(it.label || '') + '</span>');
      b.type = 'button';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        c.close();
        if (typeof it.act === 'function') it.act(it);
      });
      g.appendChild(b);
    });
    box.appendChild(g);
    box.addEventListener('pointerup', (e) => e.stopPropagation());
    node.appendChild(box);
  };
  node.addEventListener('pointerup', (e) => {
    if (e.target === node) c.close();
  });
  c.close = () => {
    if (c.removed) return;
    c.remove();
    if (typeof c.spec.onClose === 'function') c.spec.onClose();
  };
  c.render();
  return c;
}

/** toast + banner: one of each per skin layer (y in design px: toast 160, banner 112) */
export function createNotices(ctx, root) {
  const toast = el('div', 'ut-toast hide');
  const banner = el('div', 'ut-banner');
  banner.style.display = 'none';
  root.appendChild(toast);
  root.appendChild(banner);
  let timer = 0;
  let sticky = null;
  return {
    toast(text, opts) {
      const o = opts || {};
      clearTimeout(timer);
      toast.textContent = String(text || '');
      toast.className = 'ut-toast' + (o.warn ? ' warn' : '');
      const p = ctx.pos(195, o.y || 160, 'c');
      toast.style.top = p.y - 16 + 'px';
      sticky = o.sticky ? text : null;
      if (!o.sticky) timer = setTimeout(() => toast.classList.add('hide'), o.ms || 1400);
    },
    /** clearToast() — hides a sticky toast (a hold's toast stays while the finger is down) */
    clearToast() {
      clearTimeout(timer);
      sticky = null;
      toast.classList.add('hide');
    },
    banner(text) {
      if (!text) {
        banner.style.display = 'none';
        return;
      }
      banner.textContent = String(text);
      banner.style.display = '';
      const p = ctx.pos(195, 112, 'c');
      banner.style.top = p.y - 14 + 'px';
    },
    reset() {
      clearTimeout(timer);
      toast.classList.add('hide');
      banner.style.display = 'none';
    },
  };
}

/** the faint stick feedback (concept 'ghost': 'faint' | 'none') */
export function createGhost(root) {
  const ring = el('div', 'ut-ghost-ring');
  const dot = el('div', 'ut-ghost-dot');
  ring.style.display = dot.style.display = 'none';
  root.appendChild(ring);
  root.appendChild(dot);
  return {
    show(ox, oy, x, y, r) {
      ring.style.display = dot.style.display = '';
      ring.style.left = ox + 'px';
      ring.style.top = oy + 'px';
      ring.style.width = ring.style.height = r * 2 + 'px';
      dot.style.left = x + 'px';
      dot.style.top = y + 'px';
    },
    hide() {
      ring.style.display = dot.style.display = 'none';
    },
  };
}

export { GESTURE };

/** the ring that fills under a finger held on the bare screen (zone holds; see gestures.js) */
export function createHoldRing(root) {
  const node = el('div', 'ut-hring');
  root.appendChild(node);
  return {
    show(x, y, p, S) {
      const d = Math.round(76 * (S || 1));
      node.style.display = 'block';
      node.style.width = node.style.height = d + 'px';
      node.style.margin = -d / 2 + 'px 0 0 ' + -d / 2 + 'px';
      node.style.left = x + 'px';
      node.style.top = y + 'px';
      node.style.setProperty('--p', Math.max(0, Math.min(1, p)).toFixed(3));
    },
    hide() {
      node.style.display = 'none';
    },
  };
}
