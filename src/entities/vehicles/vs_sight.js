// MUGEN CITY — gunner sight overlay for armed vehicles (module vspecial).
//
// Shown while the player drives / mans a vehicle with a WeaponSet: a centre reticle (camera
// aim) with the primary weapon's reload / energy ring, a barrel marker where the gun really
// points right now (it converges as the turret slews), a secondary-weapon bar and a weapon
// readout above the controls. Plain DOM in G.ui.layer('hud'); only changed values touch it.

import * as THREE from 'three';
import { G } from '../../core/game.js';

const CSS = `
.mg-vsight{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .25s;font-family:"Hiragino Sans","Noto Sans JP","Yu Gothic",system-ui,sans-serif}
.mg-vsight.on{opacity:1}
.mg-vsight .vs-ret{position:absolute;left:50%;top:50%;width:84px;height:84px;margin:-42px 0 0 -42px}
.mg-vsight .vs-ret svg{width:100%;height:100%;overflow:visible;filter:drop-shadow(0 0 3px rgba(0,0,0,.65))}
.mg-vsight .vs-ring{transition:stroke .2s}
.mg-vsight .vs-bar{position:absolute;left:50%;top:50%;width:46px;height:4px;margin:50px 0 0 -23px;border-radius:2px;background:rgba(10,14,24,.55);overflow:hidden}
.mg-vsight .vs-bar i{display:block;height:100%;width:100%;background:#2DE2E6;transform-origin:0 50%}
.mg-vsight .vs-mark{position:absolute;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;will-change:transform}
.mg-vsight .vs-mark svg{width:100%;height:100%;filter:drop-shadow(0 0 2px rgba(0,0,0,.7))}
.mg-vsight .vs-info{position:absolute;left:50%;bottom:calc(var(--mg-ctl-h, 220px) + 14px);transform:translateX(-50%);display:flex;gap:10px;align-items:center;padding:6px 12px;border-radius:12px;background:rgba(12,16,28,.62);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.12);color:#fff;font-size:12px;letter-spacing:.04em;white-space:nowrap}
.mg-vsight .vs-info b{font-weight:700;color:#2DE2E6}
.mg-vsight .vs-info .vs-st{color:#9fb0c8}
.mg-vsight .vs-info .vs-st.r{color:#FF3D71}
.mg-vsight .vs-info .vs-am{color:#FFD23F;font-variant-numeric:tabular-nums}
`;

const R = 30;
const CIRC = 2 * Math.PI * R;

function svgReticle(style) {
  const cross = style === 'ray'
    ? '<circle cx="0" cy="0" r="3" fill="none" stroke="#fff" stroke-width="1.5"/><path d="M-12 0h6M6 0h6M0 -12v6M0 6v6" stroke="#fff" stroke-width="1.5"/>'
    : style === 'air'
      ? '<path d="M-16 0h10M6 0h10M0 6v8" stroke="#fff" stroke-width="1.6"/><circle cx="0" cy="0" r="1.8" fill="#fff"/>'
      : '<path d="M-20 0h12M8 0h12M0 8v10" stroke="#fff" stroke-width="1.6"/><path d="M-5 14h10M-3.5 20h7M-2 26h4" stroke="rgba(255,255,255,.7)" stroke-width="1.2"/><circle cx="0" cy="0" r="1.6" fill="#fff"/>';
  return '<svg viewBox="-42 -42 84 84"><circle cx="0" cy="0" r="' + R + '" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="3"/>' +
    '<circle class="vs-ring" cx="0" cy="0" r="' + R + '" fill="none" stroke="#2DE2E6" stroke-width="3" stroke-linecap="round" transform="rotate(-90)" stroke-dasharray="' + CIRC.toFixed(2) + '" stroke-dashoffset="0"/>' +
    cross + '</svg>';
}

const S = { root: null, ret: null, ring: null, bar: null, barI: null, mark: null, info: null, name: null, st: null, am: null, style: '', on: false, ringK: -1, ringC: '', barK: -1, mx: -1e9, my: -1e9, markOn: null, nameT: '', stT: '', stR: null, amT: '', w: 390, h: 844, sizeT: 0 };
const _p = new THREE.Vector3();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();

function build() {
  const ui = G.ui;
  if (!ui || typeof ui.layer !== 'function' || typeof document === 'undefined') return false;
  let layer = null;
  try {
    layer = ui.layer('hud');
  } catch (_) {
    layer = null;
  }
  if (!layer) return false;
  if (!document.getElementById('mg-vsight-css')) {
    const st = document.createElement('style');
    st.id = 'mg-vsight-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const root = document.createElement('div');
  root.className = 'mg-vsight';
  root.innerHTML = '<div class="vs-ret"></div><div class="vs-bar"><i></i></div><div class="vs-mark"><svg viewBox="-11 -11 22 22"><path d="M0 -8L8 0L0 8L-8 0Z" fill="none" stroke="#FF3D71" stroke-width="2"/><circle r="1.6" fill="#FF3D71"/></svg></div><div class="vs-info"><b></b><span class="vs-st"></span><span class="vs-am"></span></div>';
  layer.appendChild(root);
  S.root = root;
  S.ret = root.querySelector('.vs-ret');
  S.bar = root.querySelector('.vs-bar');
  S.barI = root.querySelector('.vs-bar i');
  S.mark = root.querySelector('.vs-mark');
  S.info = root.querySelector('.vs-info');
  S.name = S.info.querySelector('b');
  S.st = S.info.querySelector('.vs-st');
  S.am = S.info.querySelector('.vs-am');
  return true;
}

function setStyle(style) {
  if (style === S.style) return;
  S.style = style;
  S.ret.innerHTML = svgReticle(style);
  S.ring = S.ret.querySelector('.vs-ring');
  S.ringK = -1;
  S.ringC = '';
}

function hide() {
  if (!S.on) return;
  S.on = false;
  if (S.root) S.root.classList.remove('on');
}

function statusOf(w) {
  if (!w) return '';
  if (w.kind === 'ray') return w.overheat > 0 ? 'オーバーヒート' : w.firing ? '照射中' : '充填 ' + Math.round(w.progress * 100) + '%';
  if (w.reloading > 0) return '装填中 ' + w.reloading.toFixed(1) + 's';
  if (w.salvoLeft > 0) return '発射中';
  return w.ready ? '発射可能' : '待機';
}

/** per frame (after the camera): shows / updates the sight for the player's armed vehicle */
export function updateSight(dt) {
  const p = G.player;
  const v = p && p.vehicle;
  const ws = v && v.weaponSet;
  const want = !!(ws && ws.list.length && !v.wrecked && ws.playerGunner() && !(G.ui && G.ui.panelOpen) && G.input && G.input.context !== 'menu');
  if (!want) {
    hide();
    return;
  }
  if (!S.root && !build()) return;
  if (!S.on) {
    S.on = true;
    S.root.classList.add('on');
  }
  S.sizeT -= dt;
  if (S.sizeT <= 0) {
    S.sizeT = 0.5;
    const w = S.root.clientWidth;
    const h = S.root.clientHeight;
    if (w > 0 && h > 0) {
      S.w = w;
      S.h = h;
    }
  }
  setStyle(ws.sight || 'gun');
  const w0 = ws.list[0];
  const w1 = ws.list[1] || null;
  // ring: primary reload / energy
  const k = Math.round(w0.progress * 100) / 100;
  if (k !== S.ringK && S.ring) {
    S.ringK = k;
    S.ring.setAttribute('stroke-dashoffset', (CIRC * (1 - k)).toFixed(2));
  }
  const col = w0.kind === 'ray' ? (w0.overheat > 0 ? '#FF3D71' : '#2DE2E6') : k >= 1 && w0.ready ? '#2DE2E6' : '#FF3D71';
  if (col !== S.ringC && S.ring) {
    S.ringC = col;
    S.ring.setAttribute('stroke', col);
  }
  // secondary bar
  const bk = w1 ? Math.round((w1.kind === 'ray' ? w1.progress : w1.magazine > 0 ? (w1.reloading > 0 ? w1.progress : w1.ammo / w1.magazine) : w1.progress) * 50) / 50 : -2;
  if (bk !== S.barK) {
    S.barK = bk;
    S.bar.style.display = bk < -1 ? 'none' : '';
    if (bk >= -1) S.barI.style.transform = 'scaleX(' + Math.max(0, bk) + ')';
  }
  // barrel marker (turret guns): where the barrel points now
  let mx = -1e9;
  let my = -1e9;
  if (w0.spec.aim === 'turret' && w0.spec.mount && G.camera && w0.spec.mount(_o, _d)) {
    const ph = G.physics;
    let dist = 400;
    if (ph && ph.raycast) {
      const h = ph.raycast(_o, _d, 600, { excludeBody: v.body });
      if (h) dist = h.distance;
    }
    _p.copy(_o).addScaledVector(_d, dist).project(G.camera);
    if (_p.z < 1 && Math.abs(_p.x) < 1.2 && Math.abs(_p.y) < 1.2) {
      mx = Math.round(((_p.x + 1) / 2) * S.w);
      my = Math.round(((1 - _p.y) / 2) * S.h);
    }
  }
  const markOn = mx > -1e8;
  if (markOn !== S.markOn) {
    S.markOn = markOn;
    S.mark.style.display = markOn ? '' : 'none';
  }
  if (markOn && (mx !== S.mx || my !== S.my)) {
    S.mx = mx;
    S.my = my;
    S.mark.style.transform = 'translate(' + mx + 'px,' + my + 'px)';
  }
  // readout
  const nm = w0.name + (w1 ? ' / ' + w1.name : '');
  if (nm !== S.nameT) {
    S.nameT = nm;
    S.name.textContent = nm;
  }
  const st = statusOf(w0);
  if (st !== S.stT) {
    S.stT = st;
    S.st.textContent = st;
  }
  const red = w0.reloading > 0 || w0.overheat > 0;
  if (red !== S.stR) {
    S.stR = red;
    S.st.classList.toggle('r', red);
  }
  const am = w0.magazine > 0 ? String(w0.ammo) + '/' + w0.magazine : w1 && w1.magazine > 0 ? String(w1.ammo) + '/' + w1.magazine : '';
  if (am !== S.amT) {
    S.amT = am;
    S.am.textContent = am;
  }
}

/** sight state for tests */
export function sightState() {
  return { on: S.on, style: S.style, ring: S.ringK, status: S.stT, name: S.nameT, mark: !!S.markOn };
}
