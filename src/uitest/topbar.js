// MUGEN CITY — UI test room: the room's own top bar (not part of any UI concept).
//
//   [今][A][B][C][D] | [場所][リセット][夜][？]
//
// A thin amber-edged strip at the very top of the screen, above every game layer. The game's
// safe-area top (--sat) is pushed down by the bar's height, so the HUD under test lays itself out
// below it exactly as it would below a phone's status bar.
//   UI switcher — one tap switches instantly (the situation is kept);
//   場所 — the stations; a tap teleports there and brings back missing props;
//   リセット — every prop back, ammo / health / money refilled, on foot at the start;
//   夜 / 昼 — night ↔ day;
//   ？ — the current UI's controls as plain text, only when tapped.

import { G } from '../core/game.js';
import { injectCSS, esc } from '../ui/theme.js';
import { icon } from '../ui/icons.js';

/** bar height (css px, below the device's own safe-area top) */
export const BAR_H = 40;
/** gap between the bar and the HUD under test */
const GAP = 4;

const CSS = `
.ut-bar{position:absolute;left:0;right:0;top:0;box-sizing:border-box;height:calc(env(safe-area-inset-top,0px) + ${BAR_H}px);padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) 0 env(safe-area-inset-left,0px);
  display:flex;align-items:stretch;background:#0f1013;border-bottom:2px solid #ffb020;pointer-events:auto;touch-action:manipulation;
  font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif;color:#d8dbe3;user-select:none;-webkit-user-select:none;z-index:2}
.ut-bar .seg{display:flex;flex:5 1 0;min-width:0}
.ut-bar .tools{display:flex;flex:4 1 0;min-width:0;border-left:1px solid rgba(255,176,32,.35)}
.ut-bar button{flex:1 1 0;min-width:0;height:100%;margin:0;padding:0 1px;border:0;background:transparent;color:inherit;font-family:inherit;
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.ut-bar button .g{font-size:15px;font-weight:900;line-height:1;height:16px;display:flex;align-items:center}
.ut-bar button .g svg{width:16px;height:16px}
.ut-bar button .c{font-size:9px;font-weight:700;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:clip;max-width:100%;opacity:.85}
@media (max-width:374px){.ut-bar button .c{font-size:8px;letter-spacing:-.2px}}
.ut-bar .seg button.on{background:#ffb020;color:#1a1200}
.ut-bar .seg button.on .c{opacity:1}
.ut-bar button:active{background:rgba(255,176,32,.25)}
.ut-bar .tools button.open{background:rgba(255,176,32,.22);color:#fff}
.ut-catch{position:absolute;inset:0;pointer-events:auto;background:rgba(0,0,0,.25);z-index:1;touch-action:none}
.ut-drop{position:absolute;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + ${BAR_H + 6}px);max-height:calc(100% - env(safe-area-inset-top,0px) - ${BAR_H + 24}px);overflow:auto;
  box-sizing:border-box;padding:6px 0;border-radius:12px;background:#15171c;border:1.5px solid #ffb020;box-shadow:0 14px 40px rgba(0,0,0,.6);pointer-events:auto;z-index:2;
  font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif;color:#eef0f5;-webkit-overflow-scrolling:touch;touch-action:pan-y}
.ut-drop .hd{display:flex;align-items:center;gap:8px;padding:4px 6px 6px 14px;font-size:13px;font-weight:900;color:#ffb020}
.ut-drop .hd span{flex:1;min-width:0}
.ut-drop .hd button{width:44px;height:44px;border:0;background:transparent;color:#eef0f5;display:flex;align-items:center;justify-content:center;padding:0}
.ut-drop .row{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 14px;box-sizing:border-box;border:0;background:transparent;color:inherit;
  font-family:inherit;font-size:14px;font-weight:800;text-align:left;border-top:1px solid rgba(255,255,255,.06);cursor:pointer}
.ut-drop .row:active{background:rgba(255,176,32,.18)}
.ut-drop .row .n{width:22px;height:22px;flex:none;border-radius:6px;background:#ffb020;color:#1a1200;font-size:12px;font-weight:900;display:flex;align-items:center;justify-content:center}
.ut-drop .ln{padding:7px 14px;font-size:13px;font-weight:600;line-height:1.5;border-top:1px solid rgba(255,255,255,.06)}
.ut-drop .ln b{color:#ffd27a;font-weight:800}
`;

function probeInsetTop() {
  try {
    const p = document.createElement('div');
    p.style.cssText = 'position:absolute;visibility:hidden;padding-top:env(safe-area-inset-top,0px)';
    document.body.appendChild(p);
    const v = parseFloat(getComputedStyle(p).paddingTop) || 0;
    p.remove();
    return v;
  } catch (_) {
    return 0;
  }
}

/**
 * createTopBar({skins, room}) → bar. `skins` = the skin manager, `room` = the uitest system
 * (goto(id), reset(), night, setNight(on)).
 */
/**
 * onTapOf(node, fn) — a tap on the node: pointer down and up on it without sliding away. Not
 * `click`: a browser sends no click for a second finger, and the bar must answer while another
 * finger still holds a game control (switching UI mid-drive). Keyboard activation still works.
 */
function onTapOf(node, fn) {
  let id = null;
  let x0 = 0;
  let y0 = 0;
  node.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    id = e.pointerId;
    x0 = e.clientX;
    y0 = e.clientY;
  });
  node.addEventListener('pointerup', (e) => {
    e.stopPropagation();
    if (e.pointerId !== id) return;
    id = null;
    if (Math.hypot(e.clientX - x0, e.clientY - y0) > 16) return;
    e.preventDefault();
    fn(e);
  });
  node.addEventListener('pointercancel', (e) => {
    if (e.pointerId === id) id = null;
  });
  // Enter / Space on a focused button (no pointer involved)
  node.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.detail === 0) fn(e);
  });
}

export function createTopBar(opts) {
  const skins = opts.skins;
  const room = opts.room;
  injectCSS('uitest-bar', CSS);
  const layer = G.ui.layer('uitest_top', 65);
  const bar = document.createElement('div');
  bar.className = 'ut-bar';
  bar.setAttribute('data-uitest', 'bar');
  const seg = document.createElement('div');
  seg.className = 'seg';
  const tools = document.createElement('div');
  tools.className = 'tools';
  bar.appendChild(seg);
  bar.appendChild(tools);
  layer.appendChild(bar);

  let drop = null;
  let catcher = null;
  let dropKind = '';

  function cell(parent, glyph, caption, data, onTap) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-uitest', data);
    b.setAttribute('aria-label', caption);
    b.innerHTML = '<span class="g">' + glyph + '</span><span class="c">' + esc(caption) + '</span>';
    onTapOf(b, onTap);
    parent.appendChild(b);
    return b;
  }

  // ---- UI switcher ----
  const segBtns = new Map();
  for (const s of skins.list()) {
    const b = cell(seg, esc(s.letter), s.short, 'skin-' + s.id, () => {
      closeDrop();
      skins.set(s.id);
    });
    segBtns.set(s.id, b);
  }
  function syncSeg() {
    segBtns.forEach((b, id) => b.classList.toggle('on', id === skins.current));
  }
  skins.onChange(syncSeg);

  // ---- tools ----
  const placeBtn = cell(tools, icon('pin', 16), '場所', 'places', () => toggleDrop('places'));
  cell(tools, icon('reload', 16), 'リセット', 'reset', () => {
    closeDrop();
    room.reset();
  });
  const nightBtn = cell(tools, icon('moon', 16), '夜', 'night', () => {
    closeDrop();
    room.setNight(!room.night);
    syncNight();
  });
  const helpBtn = cell(tools, '？', '操作', 'help', () => toggleDrop('help'));
  function syncNight() {
    const n = room.night;
    nightBtn.querySelector('.g').innerHTML = icon(n ? 'sun' : 'moon', 16);
    nightBtn.querySelector('.c').textContent = n ? '昼' : '夜';
    nightBtn.setAttribute('aria-label', n ? '昼にする' : '夜にする');
  }

  // ---- drop-downs ----
  function closeDrop() {
    if (drop) drop.remove();
    if (catcher) catcher.remove();
    drop = null;
    catcher = null;
    dropKind = '';
    placeBtn.classList.remove('open');
    helpBtn.classList.remove('open');
  }
  function openDrop(kind, title, fill) {
    closeDrop();
    dropKind = kind;
    catcher = document.createElement('div');
    catcher.className = 'ut-catch';
    catcher.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      closeDrop();
    });
    drop = document.createElement('div');
    drop.className = 'ut-drop';
    drop.setAttribute('data-uitest', 'drop-' + kind);
    drop.addEventListener('pointerdown', (e) => e.stopPropagation());
    const hd = document.createElement('div');
    hd.className = 'hd';
    hd.innerHTML = '<span>' + esc(title) + '</span>';
    const x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', '閉じる');
    x.innerHTML = icon('close', 20);
    onTapOf(x, () => closeDrop());
    hd.appendChild(x);
    drop.appendChild(hd);
    fill(drop);
    layer.appendChild(catcher);
    layer.appendChild(drop);
    (kind === 'places' ? placeBtn : helpBtn).classList.add('open');
  }
  function toggleDrop(kind) {
    if (dropKind === kind) {
      closeDrop();
      return;
    }
    if (kind === 'places') {
      openDrop('places', '場所（タップで移動・小道具を補充）', (d) => {
        for (const p of room.places) {
          const r = document.createElement('button');
          r.type = 'button';
          r.className = 'row';
          r.setAttribute('data-uitest', 'place-' + p.id);
          r.innerHTML = '<span class="n">' + (p.n ? p.n : '★') + '</span><span>' + esc(p.name) + '</span>';
          onTapOf(r, () => {
            closeDrop();
            room.goto(p.id);
          });
          d.appendChild(r);
        }
      });
    } else {
      const s = skins.skin;
      openDrop('help', (s ? s.letter + '「' + s.name + '」' : '') + 'の操作', (d) => {
        const lines = skins.help();
        for (const ln of lines.length ? lines : ['（説明はまだありません）']) {
          const div = document.createElement('div');
          div.className = 'ln';
          if (Array.isArray(ln)) div.innerHTML = '<b>' + esc(ln[0]) + '</b>：' + esc(ln[1]);
          else div.textContent = String(ln);
          d.appendChild(div);
        }
      });
    }
  }

  // ---- push the HUD's safe-area top below the bar ----
  function applyInset() {
    const game = document.getElementById('game');
    if (!game) return;
    const top = probeInsetTop() + BAR_H + GAP;
    game.style.setProperty('--sat', top + 'px');
    if (G.hud && G.hud.relayout) G.hud.relayout();
    if (G.touch && G.touch.relayout && skins.current === 'now') G.touch.relayout();
  }
  applyInset();
  G.events.on('renderer:resize', applyInset);
  G.events.on('uitest:skin', closeDrop);
  syncSeg();
  syncNight();

  return {
    node: bar,
    close: closeDrop,
    syncNight,
    syncSeg,
    get open() {
      return dropKind;
    },
    /** height (css px) the bar covers, including the device safe area */
    get height() {
      return bar.getBoundingClientRect().height;
    },
  };
}
