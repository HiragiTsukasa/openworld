// MUGEN CITY — photo mode UI (module `sandbox`). Portrait overlay on the `top` layer: top bar
// (close, state chip, grid, hide UI), joystick + rise / sink buttons for the free camera, a tabbed
// glass panel (カメラ / フィルター / ポーズ / 装飾 / 環境), the shutter row (last shot → gallery,
// shutter, selfie), live decor preview canvas with draggable sticker handles, focus reticle,
// review sheet (the captured image as an <img>: long-press to save) and the gallery.
//
//   buildUI(photo) → {root, update(realDt), refresh(), redrawDecor(), showReview(shot), showGallery(),
//                     focusMark(x, y), destroy()}

import { G } from '../core/game.js';
import { el, icon, esc, injectCSS } from '../ui/theme.js';
import { FILTERS, FRAMES, STICKERS, drawDecor, drawSticker } from './pho_art.js';

const CSS = `
.pho{position:absolute;inset:0;pointer-events:none;color:#fff;font-family:var(--mg-font,system-ui);-webkit-user-select:none;user-select:none}
.pho *{box-sizing:border-box}
.pho .glass{background:linear-gradient(180deg,rgba(18,21,34,.72),rgba(10,12,20,.78));backdrop-filter:blur(14px) saturate(1.3);-webkit-backdrop-filter:blur(14px) saturate(1.3);
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.1),0 10px 30px rgba(0,0,0,.35)}
.pho-decor{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.pho-grid{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .2s}
.pho-grid.on{opacity:1}
.pho-grid i{position:absolute;background:rgba(255,255,255,.38);box-shadow:0 0 2px rgba(0,0,0,.4)}
.pho-top{position:absolute;left:10px;right:10px;top:calc(var(--sat,0px) + 10px);display:flex;align-items:center;gap:8px}
.pho-ib{pointer-events:auto;width:44px;height:44px;border-radius:22px;display:flex;align-items:center;justify-content:center;flex:none;cursor:pointer;
  color:#fff;transition:transform .08s,background .15s}
.pho-ib:active{transform:scale(.92)}
.pho-ib.on{background:#2DE2E6;color:#081018;box-shadow:0 0 16px rgba(45,226,230,.55)}
.pho-chipT{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;gap:8px;height:34px;border-radius:17px;padding:0 14px;
  font:800 12px var(--mg-font);letter-spacing:.06em;white-space:nowrap}
.pho-chipT .rec{width:8px;height:8px;border-radius:50%;background:#FF3D71;box-shadow:0 0 8px #FF3D71}
.pho-chipT .k{font:900 11px var(--mg-num,var(--mg-font));letter-spacing:.2em;color:#2DE2E6}
.pho-chipT .s{color:rgba(255,255,255,.7);font-weight:700}
.pho-joy{position:absolute;left:18px;bottom:calc(var(--pho-bh,300px) + 14px);width:112px;height:112px;border-radius:50%;pointer-events:auto;touch-action:none;
  background:radial-gradient(circle at 50% 50%,rgba(255,255,255,.06),rgba(10,12,20,.42) 70%);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.22)}
.pho-joy b{position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
  background:radial-gradient(circle at 35% 30%,#fff,#cfd6e6 60%,#9aa3b8);box-shadow:0 4px 12px rgba(0,0,0,.4)}
.pho-joy small{position:absolute;left:0;right:0;bottom:-18px;text-align:center;font:700 10px var(--mg-font);color:rgba(255,255,255,.75);text-shadow:0 1px 3px #000}
.pho-vert{position:absolute;right:16px;bottom:calc(var(--pho-bh,300px) + 14px);display:flex;flex-direction:column;gap:10px}
.pho-vert .pho-ib{width:50px;height:50px;border-radius:16px;touch-action:none}
.pho-bottom{position:absolute;left:0;right:0;bottom:0;padding:0 10px calc(var(--sab,0px) + 10px);display:flex;flex-direction:column;gap:8px}
.pho-panel{pointer-events:auto;border-radius:20px;padding:10px 12px 8px;overflow:hidden;touch-action:pan-x}
.pho-panel.closed{display:none}
.pho-tabs{pointer-events:auto;display:flex;gap:4px;padding:4px;border-radius:18px}
.pho-tab{flex:1;min-width:0;height:44px;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer;
  font:800 10px var(--mg-font);color:rgba(255,255,255,.62);transition:background .15s,color .15s}
.pho-tab.on{background:rgba(255,61,113,.2);color:#fff;box-shadow:inset 0 0 0 1px rgba(255,61,113,.6)}
.pho-tab.on svg{color:#FF3D71}
.pho-shoot{display:flex;align-items:center;justify-content:space-between;padding:2px 14px 0}
.pho-thumb{pointer-events:auto;width:52px;height:52px;border-radius:14px;overflow:hidden;cursor:pointer;display:flex;align-items:center;justify-content:center;
  background:rgba(255,255,255,.08);box-shadow:inset 0 0 0 2px rgba(255,255,255,.75),0 6px 16px rgba(0,0,0,.4);position:relative}
.pho-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.pho-thumb .n{position:absolute;right:-6px;top:-6px;min-width:20px;height:20px;border-radius:10px;padding:0 5px;background:#FFD23F;color:#111;
  font:900 11px/20px var(--mg-num,var(--mg-font));text-align:center}
.pho-shutter{pointer-events:auto;width:80px;height:80px;border-radius:50%;cursor:pointer;position:relative;
  background:radial-gradient(circle,rgba(255,255,255,0) 58%,#fff 60%,#fff 70%,rgba(255,255,255,0) 72%);transition:transform .08s}
.pho-shutter::after{content:'';position:absolute;left:12px;top:12px;right:12px;bottom:12px;border-radius:50%;
  background:radial-gradient(circle at 40% 35%,#fff,#e9edf5 55%,#c3cada);box-shadow:0 0 22px rgba(255,255,255,.35)}
.pho-shutter:active{transform:scale(.9)}
.pho-shutter.fire::after{background:#FF3D71}
.pho-selfie{pointer-events:auto;width:52px;height:52px;border-radius:16px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;cursor:pointer;
  font:800 9.5px var(--mg-font)}
.pho-selfie.on{background:#FF3D71;box-shadow:0 0 18px rgba(255,61,113,.6)}
.pho-row{display:flex;align-items:center;gap:10px;height:34px}
.pho-row+.pho-row{margin-top:2px}
.pho-row .l{width:58px;flex:none;font:800 11.5px var(--mg-font);color:rgba(255,255,255,.82)}
.pho-row .v{width:50px;flex:none;text-align:right;font:800 11.5px var(--mg-num,var(--mg-font));color:#2DE2E6}
.pho-sl{flex:1;height:34px;position:relative;touch-action:none;cursor:pointer}
.pho-sl::before{content:'';position:absolute;left:0;right:0;top:15px;height:4px;border-radius:2px;background:rgba(255,255,255,.16)}
.pho-sl i{position:absolute;left:0;top:15px;height:4px;border-radius:2px;background:linear-gradient(90deg,#FF3D71,#2DE2E6);width:0}
.pho-sl b{position:absolute;top:7px;width:20px;height:20px;margin-left:-10px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.45)}
.pho-sl.mid i{background:#2DE2E6}
.pho-strip{display:flex;gap:7px;overflow-x:auto;overflow-y:hidden;padding:2px 2px 6px;margin:0 -2px;scrollbar-width:none;-webkit-overflow-scrolling:touch;touch-action:pan-x}
.pho-strip::-webkit-scrollbar{display:none}
.pho-chip{flex:none;height:36px;border-radius:18px;padding:0 12px 0 6px;display:flex;align-items:center;gap:7px;cursor:pointer;white-space:nowrap;
  font:800 11.5px var(--mg-font);background:rgba(255,255,255,.07);box-shadow:inset 0 0 0 1px rgba(255,255,255,.1)}
.pho-chip.noi{padding:0 13px}
.pho-chip .sw{width:24px;height:24px;border-radius:12px;flex:none;box-shadow:inset 0 0 0 1px rgba(255,255,255,.25)}
.pho-chip .ic{width:24px;height:24px;border-radius:12px;flex:none;display:flex;align-items:center;justify-content:center;background:rgba(45,226,230,.16);color:#2DE2E6}
.pho-chip canvas{width:26px;height:26px;flex:none}
.pho-chip.on{background:#FF3D71;box-shadow:0 4px 14px rgba(255,61,113,.45)}
.pho-chip.on .ic{background:rgba(255,255,255,.25);color:#fff}
.pho-sub{font:800 10.5px var(--mg-font);letter-spacing:.08em;color:rgba(255,255,255,.55);margin:2px 2px 5px;display:flex;align-items:center;gap:6px}
.pho-sub b{margin-left:auto;color:#FFD23F;letter-spacing:0}
.pho-note{font:700 10.5px var(--mg-font);color:rgba(255,255,255,.6);padding:2px 2px 4px}
.pho-tip{display:flex;align-items:center;gap:6px;color:rgba(255,255,255,.66)}.pho-tip .mg-icon{flex:none;color:#2DE2E6}
.pho-stk{position:absolute;pointer-events:auto;border-radius:50%;touch-action:none;cursor:grab}
.pho-stk.sel{box-shadow:0 0 0 2px rgba(45,226,230,.85),0 0 0 5px rgba(45,226,230,.25)}
.pho-af{position:absolute;width:74px;height:74px;margin:-37px 0 0 -37px;border:2px solid #FFD23F;border-radius:10px;opacity:0;pointer-events:none;
  box-shadow:0 0 10px rgba(255,210,63,.5);transition:opacity .3s,transform .3s;transform:scale(1.25)}
.pho-af.on{opacity:1;transform:scale(1)}
.pho-flash{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;transition:opacity .35s}
.pho-flash.on{opacity:.85;transition:none}
.pho.hideui .pho-top>:not(.pho-eye),.pho.hideui .pho-joy,.pho.hideui .pho-vert,.pho.hideui .pho-bottom,.pho.hideui .pho-stk{display:none}
.pho-eye{margin-left:auto}
.pho.hideui .pho-eye{opacity:.45}
.pho-over{position:absolute;inset:0;pointer-events:auto;background:rgba(4,5,10,.82);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:calc(var(--sat,0px) + 16px) 16px calc(var(--sab,0px) + 16px)}
.pho-over .img{position:relative;max-width:100%;max-height:calc(100% - 140px);border-radius:14px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.15)}
.pho-over img{display:block;max-width:100%;max-height:calc(100vh - 220px);-webkit-user-select:auto;user-select:auto;-webkit-touch-callout:default;pointer-events:auto}
.pho-over .cap{font:700 12px var(--mg-font);color:rgba(255,255,255,.72);display:flex;align-items:center;gap:6px;text-align:center}
.pho-over .cap b{color:#FFD23F}
.pho-over .btns{display:flex;gap:10px;width:100%;max-width:360px}
.pho-btn{flex:1;height:48px;border-radius:16px;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;font:800 14px var(--mg-font);
  background:rgba(255,255,255,.1);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14)}
.pho-btn.pri{background:linear-gradient(135deg,#FF3D71,#ff6a5a);box-shadow:0 8px 20px rgba(255,61,113,.4)}
.pho-gal{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:100%;max-width:380px;overflow-y:auto;max-height:calc(100% - 120px)}
.pho-gal div{aspect-ratio:9/16;border-radius:10px;overflow:hidden;cursor:pointer;box-shadow:inset 0 0 0 1px rgba(255,255,255,.15)}
.pho-gal img{width:100%;height:100%;object-fit:cover;display:block}
.pho-over h3{margin:0;font:900 18px var(--mg-font)}
.pho-subj{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;max-width:360px}
.pho-subj span{height:24px;border-radius:12px;padding:0 10px;display:flex;align-items:center;font:800 11px var(--mg-font);background:rgba(45,226,230,.14);color:#bff7f8;
  box-shadow:inset 0 0 0 1px rgba(45,226,230,.35)}
`;

const TABS = [
  { id: 'camera', label: 'カメラ', icon: 'camera' },
  { id: 'filter', label: 'フィルター', icon: 'sliders' },
  { id: 'pose', label: 'ポーズ', icon: 'person' },
  { id: 'decor', label: '装飾', icon: 'sparkle' },
  { id: 'env', label: '環境', icon: 'cloud_sun' },
];

export const POSES = [
  { id: 'none', label: '自然体' },
  { id: 'wave', label: '手を振る', upper: 'wave' },
  { id: 'point', label: '指さし', upper: 'point' },
  { id: 'cheer', label: 'バンザイ', state: 'cheer' },
  { id: 'dance1', label: 'ダンス1', state: 'dance1' },
  { id: 'dance2', label: 'ダンス2', state: 'dance2' },
  { id: 'dance3', label: 'ダンス3', state: 'dance3' },
  { id: 'phone', label: '電話中', upper: 'phone' },
  { id: 'talk', label: '語る', state: 'talk' },
  { id: 'lean', label: 'もたれる', state: 'lean' },
  { id: 'crouch', label: 'しゃがむ', state: 'crouch' },
  { id: 'handsUp', label: 'ホールドアップ', state: 'handsUp' },
  { id: 'cower', label: 'こわがる', state: 'cower' },
  { id: 'skydive', label: 'スカイダイブ', state: 'skydive' },
];

export const EXPRESSIONS = [
  { id: 'auto', label: '自然' },
  { id: 'smile', label: '笑顔' },
  { id: 'shout', label: '叫ぶ' },
  { id: 'angry', label: '怒り' },
  { id: 'pain', label: '渋い' },
];

export const WEATHERS = [
  { id: null, label: 'そのまま', icon: 'check' },
  { id: 'clear', label: '晴れ', icon: 'sun' },
  { id: 'cloudy', label: 'くもり', icon: 'cloud' },
  { id: 'rain', label: '雨', icon: 'rain' },
  { id: 'storm', label: '嵐', icon: 'storm' },
  { id: 'fog', label: '霧', icon: 'fog' },
  { id: 'snow', label: '雪', icon: 'snow' },
];

function fmtHour(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

/** compact slider: {label, min, max, value, format, onInput, log, mid} → {node, set(v)} */
function slider(o) {
  const node = el('div', { class: 'pho-row' });
  const lab = el('div', { class: 'l', text: o.label });
  const tr = el('div', { class: 'pho-sl' + (o.mid ? ' mid' : '') });
  const fill = el('i');
  const knob = el('b');
  tr.appendChild(fill);
  tr.appendChild(knob);
  const val = el('div', { class: 'v' });
  node.appendChild(lab);
  node.appendChild(tr);
  node.appendChild(val);
  const toT = (v) => (o.log ? Math.log(v / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min));
  const fromT = (t) => (o.log ? o.min * Math.pow(o.max / o.min, t) : o.min + t * (o.max - o.min));
  const h = { node, value: o.value };
  const render = () => {
    const t = Math.max(0, Math.min(1, toT(h.value)));
    knob.style.left = (t * 100).toFixed(2) + '%';
    if (o.mid) {
      const m = toT(o.midValue !== undefined ? o.midValue : 0);
      fill.style.left = (Math.min(m, t) * 100).toFixed(2) + '%';
      fill.style.width = (Math.abs(t - m) * 100).toFixed(2) + '%';
    } else fill.style.width = (t * 100).toFixed(2) + '%';
    val.textContent = o.format ? o.format(h.value) : String(Math.round(h.value));
  };
  h.set = (v, silent) => {
    let x = Math.max(o.min, Math.min(o.max, Number(v)));
    if (!Number.isFinite(x)) x = o.min;
    if (o.step) x = Math.round(x / o.step) * o.step;
    h.value = x;
    render();
    if (!silent && o.onInput) o.onInput(x);
  };
  let pid = -1;
  const at = (e) => {
    const r = tr.getBoundingClientRect();
    if (r.width > 0) h.set(fromT(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))));
  };
  tr.addEventListener('pointerdown', (e) => {
    pid = e.pointerId;
    try {
      tr.setPointerCapture(pid);
    } catch (_) {
      /* synthetic */
    }
    at(e);
    e.preventDefault();
    e.stopPropagation();
  });
  tr.addEventListener('pointermove', (e) => {
    if (e.pointerId === pid) at(e);
  });
  const up = (e) => {
    if (e.pointerId === pid) pid = -1;
  };
  tr.addEventListener('pointerup', up);
  tr.addEventListener('pointercancel', up);
  render();
  return h;
}

function tap(node, fn) {
  node.addEventListener('click', (e) => {
    e.stopPropagation();
    if (G.audio) G.audio.play('ui_tap', { volume: 0.4 });
    try {
      fn(e);
    } catch (err) {
      if (G.debug && G.debug.errors) G.debug.errors.push({ msg: String(err && err.message), stack: err && err.stack, system: 'photo', t: G.time.now });
    }
  });
  return node;
}

function chip(label, opts) {
  const o = opts || {};
  const n = el('div', { class: 'pho-chip' + (o.icon || o.swatch || o.canvas ? '' : ' noi') + (o.on ? ' on' : '') });
  if (o.swatch) n.appendChild(el('span', { class: 'sw', style: 'background:linear-gradient(135deg,' + o.swatch[0] + ',' + o.swatch[1] + ')' }));
  else if (o.icon) n.appendChild(el('span', { class: 'ic', html: icon(o.icon, 16) }));
  else if (o.canvas) n.appendChild(o.canvas);
  n.appendChild(el('span', { text: label }));
  if (o.onTap) tap(n, o.onTap);
  return n;
}

function stickerPreview(id) {
  const c = document.createElement('canvas');
  c.width = 52;
  c.height = 52;
  const g = c.getContext('2d');
  if (g) drawSticker(g, 52, 52, { id, x: 0.5, y: 0.5, size: 0.86, rot: 0 });
  return c;
}

export function buildUI(photo) {
  injectCSS('pho-ui', CSS);
  const L = photo.look;
  const root = el('div', { class: 'pho' });
  const decor = document.createElement('canvas');
  decor.className = 'pho-decor';
  root.appendChild(decor);
  const grid = el('div', { class: 'pho-grid' });
  grid.innerHTML = '<i style="left:33.33%;top:0;bottom:0;width:1px"></i><i style="left:66.66%;top:0;bottom:0;width:1px"></i><i style="top:33.33%;left:0;right:0;height:1px"></i><i style="top:66.66%;left:0;right:0;height:1px"></i>';
  root.appendChild(grid);
  const stkLayer = el('div', { style: 'position:absolute;inset:0;pointer-events:none' });
  root.appendChild(stkLayer);
  const af = el('div', { class: 'pho-af' });
  root.appendChild(af);
  const flash = el('div', { class: 'pho-flash' });

  // ---- top bar
  const top = el('div', { class: 'pho-top' });
  const closeB = tap(el('div', { class: 'pho-ib glass', html: icon('close', 22), attrs: { 'data-act': 'close', 'aria-label': '終了' } }), () => photo.exit());
  const chipT = el('div', { class: 'pho-chipT glass' });
  const gridB = tap(el('div', { class: 'pho-ib glass', html: icon('grid', 20), attrs: { 'data-act': 'grid', 'aria-label': 'グリッド' } }), () => {
    photo.setLook({ grid: !L.grid });
  });
  const eyeB = tap(el('div', { class: 'pho-ib glass pho-eye', html: icon('eye_off', 20), attrs: { 'data-act': 'hideui', 'aria-label': 'UI非表示' } }), () => {
    root.classList.toggle('hideui');
    eyeB.innerHTML = icon(root.classList.contains('hideui') ? 'eye' : 'eye_off', 20);
    layout();
  });
  top.appendChild(closeB);
  top.appendChild(chipT);
  top.appendChild(gridB);
  top.appendChild(eyeB);
  root.appendChild(top);

  // ---- joystick + vertical
  const joy = el('div', { class: 'pho-joy', attrs: { 'data-act': 'joy' } });
  const knob = el('b');
  const joyLab = el('small', { text: '移動' });
  joy.appendChild(knob);
  joy.appendChild(joyLab);
  root.appendChild(joy);
  const J = { id: -1, cx: 0, cy: 0, x: 0, y: 0 };
  const joyMove = (e) => {
    const R = 44;
    let dx = e.clientX - J.cx;
    let dy = e.clientY - J.cy;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      dx *= R / d;
      dy *= R / d;
    }
    knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
    J.x = dx / R;
    J.y = -dy / R;
    photo._stick(J.x, J.y);
  };
  joy.addEventListener('pointerdown', (e) => {
    if (J.id !== -1) return;
    J.id = e.pointerId;
    const r = joy.getBoundingClientRect();
    J.cx = r.left + r.width / 2;
    J.cy = r.top + r.height / 2;
    try {
      joy.setPointerCapture(e.pointerId);
    } catch (_) {
      /* synthetic */
    }
    joyMove(e);
    e.preventDefault();
    e.stopPropagation();
  });
  joy.addEventListener('pointermove', (e) => {
    if (e.pointerId === J.id) joyMove(e);
  });
  const joyUp = (e) => {
    if (e.pointerId !== J.id) return;
    J.id = -1;
    J.x = J.y = 0;
    knob.style.transform = '';
    photo._stick(0, 0);
  };
  joy.addEventListener('pointerup', joyUp);
  joy.addEventListener('pointercancel', joyUp);

  const vert = el('div', { class: 'pho-vert' });
  const holdBtn = (ic, v, act) => {
    const b = el('div', { class: 'pho-ib glass', html: icon(ic, 24), attrs: { 'data-act': act } });
    let id = -1;
    b.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      try {
        b.setPointerCapture(id);
      } catch (_) {
        /* synthetic */
      }
      photo._vert = v;
      b.classList.add('on');
      e.preventDefault();
      e.stopPropagation();
    });
    const up = (e) => {
      if (e.pointerId !== id) return;
      id = -1;
      photo._vert = 0;
      b.classList.remove('on');
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    return b;
  };
  vert.appendChild(holdBtn('chevron_up', 1, 'up'));
  vert.appendChild(holdBtn('chevron_down', -1, 'down'));
  root.appendChild(vert);

  // ---- bottom: panel, tabs, shutter row
  const bottom = el('div', { class: 'pho-bottom' });
  const panel = el('div', { class: 'pho-panel glass' });
  const tabs = el('div', { class: 'pho-tabs glass' });
  const tabNodes = {};
  let tab = 'camera';
  for (const t of TABS) {
    const n = tap(el('div', { class: 'pho-tab', html: icon(t.icon, 18) + '<span>' + esc(t.label) + '</span>', attrs: { 'data-tab': t.id } }), () => {
      if (tab === t.id && !panel.classList.contains('closed')) panel.classList.add('closed');
      else {
        tab = t.id;
        panel.classList.remove('closed');
        renderPanel();
        if (t.id === 'decor' && G.ui && G.ui.hint) G.ui.hint('photo_decor', 'ステッカーはドラッグで動かせます。選んだステッカーは大きさ・回転・削除ができます');
      }
      for (const k in tabNodes) tabNodes[k].classList.toggle('on', k === tab && !panel.classList.contains('closed'));
      layout();
    });
    tabNodes[t.id] = n;
    tabs.appendChild(n);
  }
  const shootRow = el('div', { class: 'pho-shoot' });
  const thumb = tap(el('div', { class: 'pho-thumb', html: icon('photo', 22), attrs: { 'data-act': 'gallery' } }), () => {
    if (photo.gallery.length) api.showGallery();
  });
  const shutter = tap(el('div', { class: 'pho-shutter', attrs: { 'data-act': 'shutter', 'aria-label': '撮影' } }), () => photo.shoot());
  const selfieB = tap(el('div', { class: 'pho-selfie glass', html: icon('swap', 20) + '<span>自撮り</span>', attrs: { 'data-act': 'selfie' } }), () => photo.setLook({ selfie: !L.selfie }));
  shootRow.appendChild(thumb);
  shootRow.appendChild(shutter);
  shootRow.appendChild(selfieB);
  bottom.appendChild(panel);
  bottom.appendChild(tabs);
  bottom.appendChild(shootRow);
  root.appendChild(bottom);
  root.appendChild(flash);

  // ---- panel content per tab
  const sliders = {};
  function renderPanel() {
    panel.innerHTML = '';
    for (const k in sliders) delete sliders[k];
    if (tab === 'camera') {
      sliders.fov = slider({ label: '画角', min: 14, max: 110, value: L.fov, format: (v) => Math.round(v) + '°', onInput: (v) => photo.setLook({ fov: v }) });
      sliders.roll = slider({ label: '傾き', min: -45, max: 45, value: L.roll, mid: true, format: (v) => (v > 0 ? '+' : '') + Math.round(v) + '°', onInput: (v) => photo.setLook({ roll: v }) });
      sliders.dof = slider({ label: 'ボケ', min: 0, max: 1, value: L.dof, format: (v) => (v < 0.01 ? 'オフ' : Math.round(v * 100) + '%'), onInput: (v) => photo.setLook({ dof: v }) });
      sliders.focus = slider({ label: 'ピント', min: 0.5, max: 300, log: true, value: L.focus, format: (v) => (L.af ? 'AF ' : '') + (v < 10 ? v.toFixed(1) : Math.round(v)) + 'm', onInput: (v) => photo.setLook({ focus: v, af: false }) });
      for (const k of ['fov', 'roll', 'dof', 'focus']) panel.appendChild(sliders[k].node);
      const st = el('div', { class: 'pho-strip', style: 'margin-top:4px' });
      st.appendChild(chip('オートフォーカス', { icon: 'target', on: L.af, onTap: () => photo.setLook({ af: !L.af }) }));
      st.appendChild(chip('リセット', { icon: 'undo', onTap: () => photo.setLook({ fov: 60, roll: 0, dof: 0, af: true }) }));
      panel.appendChild(st);
      // a hint, not a button: its own line (as a chip it was clipped by the strip at 390 px)
      panel.appendChild(el('div', { class: 'pho-note pho-tip', html: icon('info', 13) + '<span>画面をタップした場所にピントを合わせます</span>' }));
    } else if (tab === 'filter') {
      panel.appendChild(el('div', { class: 'pho-sub', html: 'フィルター<b>' + esc(L.filter === 'none' ? '' : (FILTERS.find((f) => f.id === L.filter) || {}).name || '') + '</b>' }));
      const st = el('div', { class: 'pho-strip' });
      for (const f of FILTERS) {
        const c = chip(f.name, { swatch: f.swatch, on: L.filter === f.id, onTap: () => photo.setLook({ filter: f.id }) });
        c.dataset.filter = f.id;
        st.appendChild(c);
      }
      panel.appendChild(st);
      sliders.ev = slider({ label: '明るさ', min: -2, max: 2, step: 0.1, value: L.exposure, mid: true, format: (v) => (v > 0 ? '+' : '') + v.toFixed(1), onInput: (v) => photo.setLook({ exposure: v }) });
      sliders.vig = slider({ label: '周辺減光', min: 0, max: 1, value: L.vignette === null ? photo._gradeValue('vignette') : L.vignette, format: (v) => Math.round(v * 100) + '%', onInput: (v) => photo.setLook({ vignette: v }) });
      panel.appendChild(sliders.ev.node);
      panel.appendChild(sliders.vig.node);
    } else if (tab === 'pose') {
      const p = G.player;
      const canPose = !!(p && p.character && !p.vehicle && (p.state === 'foot' || p.state === 'swim' || p.state === 'parachute' || p.state === 'glide' || p.state === 'jetpack'));
      panel.appendChild(el('div', { class: 'pho-sub', text: canPose ? 'ポーズ' : 'ポーズ(徒歩のときに使えます)' }));
      const st = el('div', { class: 'pho-strip' });
      for (const ps of POSES) {
        const c = chip(ps.label, { on: L.pose === ps.id, onTap: () => photo.setLook({ pose: ps.id }) });
        c.dataset.pose = ps.id;
        if (!canPose && ps.id !== 'none') c.style.opacity = '0.4';
        st.appendChild(c);
      }
      panel.appendChild(st);
      panel.appendChild(el('div', { class: 'pho-sub', text: '表情' }));
      const ex = el('div', { class: 'pho-strip' });
      for (const e of EXPRESSIONS) ex.appendChild(chip(e.label, { on: L.expr === e.id, onTap: () => photo.setLook({ expr: e.id }) }));
      ex.appendChild(chip('カメラ目線', { icon: 'eye', on: L.lookCam, onTap: () => photo.setLook({ lookCam: !L.lookCam }) }));
      ex.appendChild(chip('自分を隠す', { icon: 'ghost', on: L.hidePlayer, onTap: () => photo.setLook({ hidePlayer: !L.hidePlayer }) }));
      panel.appendChild(ex);
    } else if (tab === 'decor') {
      panel.appendChild(el('div', { class: 'pho-sub', text: 'フレーム' }));
      const fr = el('div', { class: 'pho-strip' });
      for (const f of FRAMES) {
        const c = chip(f.name, { on: L.frame === f.id, onTap: () => photo.setLook({ frame: f.id }) });
        c.dataset.frame = f.id;
        fr.appendChild(c);
      }
      panel.appendChild(fr);
      panel.appendChild(el('div', { class: 'pho-sub', html: 'ステッカー<b>' + L.stickers.length + ' / ' + photo.maxStickers + '</b>' }));
      const sk = el('div', { class: 'pho-strip' });
      for (const s of STICKERS) sk.appendChild(chip(s.name, { canvas: stickerPreview(s.id), onTap: () => photo.addSticker(s.id) }));
      panel.appendChild(sk);
      const tools = el('div', { class: 'pho-strip' });
      tools.appendChild(chip('日付', { icon: 'calendar', on: L.date, onTap: () => photo.setLook({ date: !L.date }) }));
      if (photo._sel >= 0 && L.stickers[photo._sel]) {
        tools.appendChild(chip('大きく', { icon: 'plus', onTap: () => photo.editSticker(photo._sel, { scale: 1.2 }) }));
        tools.appendChild(chip('小さく', { icon: 'minus', onTap: () => photo.editSticker(photo._sel, { scale: 1 / 1.2 }) }));
        tools.appendChild(chip('回転', { icon: 'rotate_right', onTap: () => photo.editSticker(photo._sel, { rot: 0.26 }) }));
        tools.appendChild(chip('削除', { icon: 'trash', onTap: () => photo.removeSticker(photo._sel) }));
      }
      if (L.stickers.length) tools.appendChild(chip('全部消す', { icon: 'close', onTap: () => photo.clearStickers() }));
      panel.appendChild(tools);
    } else if (tab === 'env') {
      const curH = L.hour === null ? G.time.hour : L.hour;
      sliders.hour = slider({ label: '時刻', min: 0, max: 23.99, value: curH, format: (v) => fmtHour(v), onInput: (v) => photo.setLook({ hour: v }) });
      panel.appendChild(sliders.hour.node);
      panel.appendChild(el('div', { class: 'pho-sub', text: '天気' }));
      const wr = el('div', { class: 'pho-strip' });
      for (const w of WEATHERS) wr.appendChild(chip(w.label, { icon: w.icon, on: L.weather === w.id, onTap: () => photo.setLook({ weather: w.id }) }));
      panel.appendChild(wr);
      const tm = el('div', { class: 'pho-strip' });
      tm.appendChild(chip('時間停止', { icon: 'pause', on: L.timeMode === 'freeze', onTap: () => photo.setLook({ timeMode: 'freeze' }) }));
      tm.appendChild(chip('スロー', { icon: 'timer', on: L.timeMode === 'slow', onTap: () => photo.setLook({ timeMode: 'slow' }) }));
      tm.appendChild(chip('時刻を戻す', { icon: 'undo', onTap: () => photo.setLook({ hour: null, weather: null }) }));
      panel.appendChild(tm);
    }
  }

  // ---- stickers (draggable handles)
  const handles = [];
  function syncHandles() {
    const W = root.clientWidth || 390;
    const H = root.clientHeight || 844;
    while (handles.length > L.stickers.length) handles.pop().remove();
    while (handles.length < L.stickers.length) {
      const idx = handles.length;
      const h = el('div', { class: 'pho-stk' });
      let pid = -1;
      let ox = 0;
      let oy = 0;
      h.addEventListener('pointerdown', (e) => {
        const i = handles.indexOf(h);
        if (i < 0) return;
        pid = e.pointerId;
        try {
          h.setPointerCapture(pid);
        } catch (_) {
          /* synthetic */
        }
        const s = L.stickers[i];
        ox = e.clientX - s.x * (root.clientWidth || 390);
        oy = e.clientY - s.y * (root.clientHeight || 844);
        if (photo._sel !== i) {
          photo._sel = i;
          if (tab === 'decor') renderPanel();
        }
        syncHandles();
        e.preventDefault();
        e.stopPropagation();
      });
      h.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pid) return;
        const i = handles.indexOf(h);
        const s = L.stickers[i];
        if (!s) return;
        s.x = Math.max(0.02, Math.min(0.98, (e.clientX - ox) / (root.clientWidth || 390)));
        s.y = Math.max(0.02, Math.min(0.98, (e.clientY - oy) / (root.clientHeight || 844)));
        api.redrawDecor();
      });
      const up = (e) => {
        if (e.pointerId === pid) pid = -1;
      };
      h.addEventListener('pointerup', up);
      h.addEventListener('pointercancel', up);
      void idx;
      handles.push(h);
      stkLayer.appendChild(h);
    }
    for (let i = 0; i < handles.length; i++) {
      const s = L.stickers[i];
      const r = s.size * W * 0.5;
      const h = handles[i];
      h.style.left = (s.x * W - r).toFixed(1) + 'px';
      h.style.top = (s.y * H - r).toFixed(1) + 'px';
      h.style.width = h.style.height = (r * 2).toFixed(1) + 'px';
      h.classList.toggle('sel', i === photo._sel);
    }
  }

  function layout() {
    const hidden = root.classList.contains('hideui');
    const bh = hidden ? 0 : bottom.offsetHeight || 300;
    root.style.setProperty('--pho-bh', bh + 'px');
  }

  let chipKey = '';
  const api = {
    root,
    refresh() {
      tabNodes[tab].classList.toggle('on', !panel.classList.contains('closed'));
      for (const k in tabNodes) tabNodes[k].classList.toggle('on', k === tab && !panel.classList.contains('closed'));
      renderPanel();
      gridB.classList.toggle('on', !!L.grid);
      grid.classList.toggle('on', !!L.grid);
      selfieB.classList.toggle('on', !!L.selfie);
      joyLab.textContent = L.selfie ? '距離・回り込み' : '移動';
      this.redrawDecor();
      layout();
    },
    redrawDecor() {
      const W = root.clientWidth || 390;
      const H = root.clientHeight || 844;
      const k = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.max(1, Math.round(W * k));
      const ch = Math.max(1, Math.round(H * k));
      if (decor.width !== cw || decor.height !== ch) {
        decor.width = cw;
        decor.height = ch;
      }
      const g = decor.getContext('2d');
      if (g) {
        g.clearRect(0, 0, cw, ch);
        drawDecor(g, cw, ch, photo._decorLook());
      }
      syncHandles();
    },
    update(rdt) {
      // state chip (cheap: only rebuilt when the text changes)
      const s = (L.timeMode === 'slow' ? 'スロー' : '時間停止') + ' · ' + fmtHour(G.time.hour);
      if (s !== chipKey) {
        chipKey = s;
        chipT.innerHTML = '<span class="rec"></span><span class="k">PHOTO</span><span class="s">' + esc(s) + '</span>';
      }
      if (sliders.focus && L.af && Math.abs(sliders.focus.value - L.focus) > 0.05) sliders.focus.set(L.focus, true);
      if (api._afT > 0) {
        api._afT -= rdt;
        if (api._afT <= 0) af.classList.remove('on');
      }
    },
    _afT: 0,
    focusMark(x, y) {
      af.style.left = x + 'px';
      af.style.top = y + 'px';
      af.classList.add('on');
      api._afT = 0.9;
    },
    flash() {
      flash.classList.add('on');
      shutter.classList.add('fire');
      requestAnimationFrame(() => {
        flash.classList.remove('on');
        setTimeout(() => shutter.classList.remove('fire'), 160);
      });
    },
    setThumb(shot) {
      thumb.innerHTML = '';
      if (shot && shot.thumb) {
        const im = document.createElement('img');
        im.src = shot.thumb;
        im.alt = '';
        thumb.appendChild(im);
        thumb.appendChild(el('span', { class: 'n', text: String(photo.gallery.length) }));
      } else thumb.innerHTML = icon('photo', 22);
    },
    closeOverlay() {
      if (api._over) api._over.remove();
      api._over = null;
    },
    _over: null,
    showReview(shot) {
      api.closeOverlay();
      if (!shot) return;
      const o = el('div', { class: 'pho-over', attrs: { 'data-act': 'review' } });
      const box = el('div', { class: 'img' });
      const im = document.createElement('img');
      im.src = shot.url;
      im.alt = 'MUGEN CITY ' + (shot.id || '');
      box.appendChild(im);
      o.appendChild(box);
      o.appendChild(el('div', { class: 'cap', html: icon('info', 15) + '<span>画像を<b>長押し</b>すると保存・共有できます</span>' }));
      if (shot.subjects && shot.subjects.length) {
        const sj = el('div', { class: 'pho-subj' });
        // one tag per name (two parking lots with the same name are one tag)
        const seen = new Set();
        for (const s of shot.subjects) {
          if (!s || !s.name || seen.has(s.name)) continue;
          seen.add(s.name);
          sj.appendChild(el('span', { text: s.name }));
          if (seen.size >= 6) break;
        }
        o.appendChild(sj);
      }
      const btns = el('div', { class: 'btns' });
      btns.appendChild(tap(el('div', { class: 'pho-btn', html: icon('grid', 18) + '<span>ギャラリー</span>' }), () => api.showGallery()));
      btns.appendChild(tap(el('div', { class: 'pho-btn pri', html: icon('camera', 18) + '<span>撮影に戻る</span>', attrs: { 'data-act': 'back' } }), () => api.closeOverlay()));
      o.appendChild(btns);
      tap(o, (e) => {
        if (e.target === o) api.closeOverlay();
      });
      root.appendChild(o);
      api._over = o;
    },
    showGallery() {
      api.closeOverlay();
      const o = el('div', { class: 'pho-over', attrs: { 'data-act': 'galleryView' } });
      o.appendChild(el('h3', { text: 'ギャラリー(' + photo.gallery.length + ')' }));
      const g = el('div', { class: 'pho-gal' });
      for (let i = photo.gallery.length - 1; i >= 0; i--) {
        const s = photo.gallery[i];
        const c = el('div');
        const im = document.createElement('img');
        im.src = s.thumb || s.url;
        im.alt = '';
        c.appendChild(im);
        tap(c, () => api.showReview(s));
        g.appendChild(c);
      }
      o.appendChild(g);
      o.appendChild(el('div', { class: 'cap', text: '最新' + photo.maxGallery + '枚まで保持(ゲームを閉じると消えます)' }));
      const btns = el('div', { class: 'btns' });
      btns.appendChild(tap(el('div', { class: 'pho-btn pri', html: icon('camera', 18) + '<span>撮影に戻る</span>' }), () => api.closeOverlay()));
      o.appendChild(btns);
      root.appendChild(o);
      api._over = o;
    },
    destroy() {
      api.closeOverlay();
      root.remove();
    },
    layout,
  };
  api.refresh();
  if (photo.gallery.length) api.setThumb(photo.gallery[photo.gallery.length - 1]);
  // layout once the DOM is measured
  requestAnimationFrame(() => {
    layout();
    api.redrawDecor();
  });
  return api;
}
