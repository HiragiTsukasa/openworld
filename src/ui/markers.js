// MUGEN CITY — world markers (G.markers, order 29.5; ARCHITECTURE §18 G.ui.marker / speechBubble /
// floatText).
//
// * Markers: screen-projected icon pins with label + distance, clamped to the screen edge with a
//   direction arrow when off-screen / behind; optional 3D objective beam + pulsing ground ring
//   (layer 2, additive, shared geometry).
// * Speech bubbles above heads: pooled (8), auto-fade, distance scale, one per entity.
// * Floating text (damage / money / heal / crit): pooled (24), rises and fades.
// * Lock-on brackets around the player's aim target (or `setLock(entity)`), with a health bar.
// Everything is positioned with transforms in one renderer pass hook ('beforeScene'), DOM is
// written only when a value changes. See docs/api/ui.md.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { ui, icon, el, injectCSS } from './theme.js';

const CSS = `
.mg-marker{position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;gap:2px;will-change:transform;--mk:#FFD23F;
  pointer-events:none;transition:opacity .25s}
.mg-marker .mk-pin{position:relative;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#0b0d16;
  background:var(--mk);box-shadow:0 0 0 2.5px rgba(10,12,22,.55),0 0 16px var(--mk)}
.mg-marker .mk-pin::after{content:"";position:absolute;left:50%;bottom:-6px;margin-left:-5px;border:5px solid transparent;border-top:6px solid var(--mk);border-bottom:0}
.mg-marker .mk-lbl{margin-top:6px;font:800 12px/1.2 var(--mg-font);color:#fff;text-shadow:var(--mg-ts);width:max-content;max-width:150px;text-align:center;
  word-break:auto-phrase;line-break:strict;overflow-wrap:anywhere}
.mg-marker .mk-dst{font:700 11px var(--mg-num);color:#fff;padding:1px 7px;border-radius:8px;background:rgba(6,8,16,.6);font-variant-numeric:tabular-nums;white-space:nowrap}
.mg-marker .mk-arw{position:absolute;left:50%;top:16px;width:0;height:0;display:none}
.mg-marker .mk-arw i{position:absolute;left:-7px;top:-29px;border:7px solid transparent;border-bottom:10px solid var(--mk);border-top:0;filter:drop-shadow(0 0 4px rgba(0,0,0,.6))}
.mg-marker.edge .mk-arw{display:block}
.mg-marker.edge .mk-lbl{display:none}
.mg-marker.edge .mk-pin::after{display:none}
.mg-marker.near{opacity:.35}
.mg-marker.near .mk-lbl,.mg-marker.near .mk-dst{display:none}
/* the pin would sit on the player character (screen centre): faded, text hidden */
.mg-marker.occ{opacity:.16}
.mg-marker.occ .mk-lbl,.mg-marker.occ .mk-dst{visibility:hidden}
/* decluttered: another chip with a higher priority (objective, nearer) holds this screen spot;
   only the pin shows (text keeps its layout box, so the chip size stays measurable) */
.mg-marker.crowd{opacity:.5}
.mg-marker.crowd .mk-lbl,.mg-marker.crowd .mk-dst{visibility:hidden}
.mg-bubble{position:absolute;left:0;top:0;max-width:200px;padding:7px 11px;border-radius:14px;background:#fbfcff;color:#141722;
  font:700 13px/1.4 var(--mg-font);box-shadow:0 4px 14px rgba(0,0,0,.35);text-align:center;white-space:normal;word-break:auto-phrase;overflow-wrap:anywhere;line-break:strict;text-wrap:balance;
  will-change:transform,opacity;transform-origin:50% 100%}
.mg-bubble::after{content:"";position:absolute;left:50%;bottom:-7px;margin-left:-7px;border:7px solid transparent;border-top:8px solid #fbfcff;border-bottom:0}
.mg-bubble.shout{background:#ffd23f;color:#2a1600;font-weight:900}
.mg-bubble.shout::after{border-top-color:#ffd23f}
.mg-bubble.angry{background:#ff3d71;color:#fff}
.mg-bubble.angry::after{border-top-color:#ff3d71}
.mg-float{position:absolute;left:0;top:0;font:900 18px var(--mg-num);color:#fff;white-space:nowrap;will-change:transform,opacity;
  text-shadow:0 2px 0 rgba(0,0,0,.5),0 0 8px rgba(0,0,0,.5)}
.mg-float.money{color:var(--mg-yellow)}
.mg-float.heal{color:#5ef0a6}
.mg-float.crit{color:#ffd23f;font-size:24px}
.mg-float.damage{color:#fff}
.mg-lock{position:absolute;left:0;top:0;width:0;height:0;will-change:transform;display:none}
.mg-lock{filter:drop-shadow(0 0 1px rgba(0,0,0,.95)) drop-shadow(0 1px 2px rgba(0,0,0,.6))}
.mg-lock i{position:absolute;width:10px;height:10px;border:3px solid var(--mg-coral);box-sizing:border-box}
.mg-lock::before{content:"";position:absolute;left:-2.5px;top:-2.5px;width:5px;height:5px;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px var(--mg-coral)}
.mg-lock i.a{left:calc(var(--s) / -2);top:calc(var(--s) / -2);border-right:0;border-bottom:0}
.mg-lock i.b{right:calc(var(--s) / -2);top:calc(var(--s) / -2);border-left:0;border-bottom:0}
.mg-lock i.c{left:calc(var(--s) / -2);bottom:calc(var(--s) / -2);border-right:0;border-top:0}
.mg-lock i.d{right:calc(var(--s) / -2);bottom:calc(var(--s) / -2);border-left:0;border-top:0}
.mg-lock .hb{position:absolute;left:-20px;width:40px;top:calc(var(--s) / 2 + 5px);height:4px;border-radius:2px;background:rgba(0,0,0,.6);overflow:hidden}
.mg-lock .hb b{display:block;height:100%;background:var(--mg-coral);transform-origin:left center}
`;

const markers = new Map();
const _v = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _p = { x: 0, y: 0, z: 0 };
let beamGeo = null;
let ringGeo = null;
let autoId = 0;
let worldLayer = null;
let layerHidden = null;
let lockNode = null;
let lockBar = null;
const lock = { manual: null, target: null, size: -1, x: -1e4, y: -1e4, hp: -1 };
const view = { w: 390, h: 844, top: 120, bottom: 220 };
/** markers shown this frame (declutter pass), reused */
const visList = [];
/** screen boxes of the chips that show text this frame: x0, y0, x1, y1 per chip (reused) */
const MAX_BOX = 64;
const boxes = new Float32Array(MAX_BOX * 4);
let nBoxes = 0;
/** distance text, same source and rounding as the mission objective (player → target, flat) */
export function distText(d) {
  return d >= 1000 ? (d / 1000).toFixed(d >= 10000 ? 0 : 1) + 'km' : Math.round(d) + 'm';
}
/** local PRNG (cosmetic jitter never consumes the seeded gameplay Math.random) */
let prng = 0x2545f491;
function rand() {
  prng ^= prng << 13;
  prng ^= prng >>> 17;
  prng ^= prng << 5;
  return (prng >>> 0) / 4294967296;
}

const BEAM_VS = `
varying float vY;
void main(){
  vY = position.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const BEAM_FS = `
uniform vec3 uColor; uniform float uOpacity; uniform float uTime;
varying float vY;
void main(){
  float a = pow(1.0 - clamp(vY, 0.0, 1.0), 1.7);
  float stripes = 0.78 + 0.22 * sin(vY * 70.0 - uTime * 4.0);
  gl_FragColor = vec4(uColor * 1.6, a * stripes * uOpacity);
}`;
const RING_VS = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RING_FS = `
uniform vec3 uColor; uniform float uOpacity; uniform float uTime;
varying vec2 vUv;
void main(){
  float r = length(vUv - 0.5) * 2.0;
  float pulse = fract(uTime * 0.6);
  float band = smoothstep(0.86, 0.9, r) * (1.0 - smoothstep(0.97, 1.0, r));
  float wave = smoothstep(pulse - 0.08, pulse, r) * (1.0 - smoothstep(pulse, pulse + 0.02, r)) * (1.0 - pulse);
  float fill = (1.0 - r) * 0.12;
  float a = (band * 0.9 + wave * 0.8 + fill) * uOpacity;
  if (r > 1.0) a = 0.0;
  gl_FragColor = vec4(uColor * 1.5, a);
}`;

function colorStr(c, fallback) {
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  return typeof c === 'string' && c ? c : fallback;
}

function makeFx(rec, color, radius, wantBeam) {
  if (!G.scene) return;
  if (!beamGeo) {
    beamGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
    beamGeo.translate(0, 0.5, 0);
    ringGeo = new THREE.PlaneGeometry(2, 2);
    ringGeo.rotateX(-Math.PI / 2);
  }
  const col = new THREE.Color(color);
  const common = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false };
  const beamMat = new THREE.ShaderMaterial(Object.assign({ vertexShader: BEAM_VS, fragmentShader: BEAM_FS, side: THREE.DoubleSide, uniforms: { uColor: { value: col }, uOpacity: { value: 0.5 }, uTime: { value: 0 } } }, common));
  const ringMat = new THREE.ShaderMaterial(Object.assign({ vertexShader: RING_VS, fragmentShader: RING_FS, uniforms: { uColor: { value: col }, uOpacity: { value: 0.9 }, uTime: { value: 0 } } }, common));
  const beam = wantBeam ? new THREE.Mesh(beamGeo, beamMat) : null;
  if (!beam) beamMat.dispose();
  const ring = new THREE.Mesh(ringGeo, ringMat);
  const r = radius > 0 ? radius : 1.6;
  if (beam) beam.scale.set(r * 0.55, 70, r * 0.55);
  ring.scale.set(r, 1, r);
  for (const m of [beam, ring]) {
    if (!m) continue;
    m.layers.set(CONFIG.LAYER_UI3D);
    m.renderOrder = 20;
    m.frustumCulled = false;
    m.visible = false;
    G.scene.add(m);
  }
  rec.beam = beam;
  rec.ring = ring;
  rec.radius = r;
}

function disposeFx(rec) {
  for (const m of [rec.beam, rec.ring]) {
    if (!m) continue;
    if (m.parent) m.parent.remove(m);
    m.material.dispose();
  }
  rec.beam = rec.ring = null;
}

function targetPos(rec, out) {
  const e = rec.entity;
  if (e && e.pos) {
    if (e.alive === false && !rec.keepDead) return false;
    out.x = e.pos.x;
    out.y = e.pos.y;
    out.z = e.pos.z;
    return true;
  }
  const p = rec.pos;
  if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
    out.x = p.x;
    out.y = Number.isFinite(p.y) ? p.y : 0;
    out.z = p.z;
    return true;
  }
  return false;
}

/** the player's screen box this frame (frame px), see update */
const plBox = { on: false, x0: 0, x1: 0, y0: 0, y1: 0 };

/** camera-space projection: fills scr {x, y, front, cx, cy} (frame px) */
const scr = { x: 0, y: 0, front: false, onScreen: false, cx: 0, cy: 0 };
function project(cam, x, y, z) {
  _v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
  scr.cx = _v.x;
  scr.cy = _v.y;
  scr.front = _v.z < -cam.near;
  if (scr.front) {
    _v.applyMatrix4(cam.projectionMatrix);
    scr.x = (_v.x * 0.5 + 0.5) * view.w;
    scr.y = (-_v.y * 0.5 + 0.5) * view.h;
    scr.onScreen = _v.x >= -1 && _v.x <= 1 && _v.y >= -1 && _v.y <= 1;
  } else scr.onScreen = false;
  return scr;
}

/** clamps the current projection to the screen edge; returns the arrow angle (deg, 0 = up) */
function clampEdge() {
  let dx;
  let dy;
  if (scr.front) {
    dx = scr.x - view.w / 2;
    dy = scr.y - view.h / 2;
  } else {
    dx = scr.cx;
    dy = Math.abs(scr.cy) + Math.abs(scr.cx) * 0.25 + 1;
    const k = view.w / 2 / Math.max(1e-3, Math.abs(dx) + Math.abs(dy));
    dx *= k;
    dy *= k;
  }
  if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
  const mx = view.w / 2 - 30;
  const myTop = view.h / 2 - view.top;
  const myBot = view.h / 2 - view.bottom;
  const my = dy < 0 ? myTop : myBot;
  const s = Math.min(mx / Math.max(1e-3, Math.abs(dx)), Math.max(20, my) / Math.max(1e-3, Math.abs(dy)));
  scr.x = view.w / 2 + dx * s;
  scr.y = view.h / 2 + dy * s;
  // never above the objective card / below the bottom stack (small screens: the band is narrow)
  // (the chip is centred on the point: keep its half height, ~26 px, inside the band too)
  if (scr.y < view.top + 26) scr.y = view.top + 26;
  if (scr.y > view.h - view.bottom - 26) scr.y = Math.max(view.top + 26, view.h - view.bottom - 26);
  return (Math.atan2(dx, -dy) * 180) / Math.PI;
}

function place(node, rec, x, y, mode) {
  if (Math.abs(x - rec.sx) < 0.4 && Math.abs(y - rec.sy) < 0.4 && mode === rec.smode) return;
  rec.sx = x;
  rec.sy = y;
  rec.smode = mode;
  node.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) ' + mode;
}

function show(rec, on) {
  if (rec.vis === on) return;
  rec.vis = on;
  rec.node.style.display = on ? '' : 'none';
}

// ------------------------------------------------------------------------------------------------
// Bubbles / floats (pools)
// ------------------------------------------------------------------------------------------------

const bubbles = [];
const floats = [];

function bubblePool() {
  if (bubbles.length) return;
  const layer = ui.layer('world');
  for (let i = 0; i < 8; i++) {
    const node = el('div', { class: 'mg-bubble' });
    node.style.display = 'none';
    layer.appendChild(node);
    bubbles.push({ node, entity: null, expire: 0, t0: 0, vis: false, sx: -1e4, sy: -1e4, smode: '', op: -1, style: '', bw: 0, bh: 0, d: 0, x: 0, y: 0, s: 1, on: false });
  }
  for (let i = 0; i < 24; i++) {
    const node = el('div', { class: 'mg-float' });
    node.style.display = 'none';
    layer.appendChild(node);
    floats.push({ node, active: false, x: 0, y: 0, z: 0, t0: 0, dur: 1.2, vis: false, sx: -1e4, sy: -1e4, smode: '', op: -1, jx: 0, kind: '' });
  }
}

function speechBubble(entity, text, duration = 3, opts) {
  if (!entity || !entity.pos || text === undefined || text === null) return;
  // user setting 吹き出し (settings → ゲーム); opts.force bypasses it (story lines)
  if (G.settings && G.settings.get('speechBubbles', true) === false && !(opts && opts.force)) return;
  bubblePool();
  let b = null;
  for (let i = 0; i < bubbles.length; i++) if (bubbles[i].entity === entity) b = bubbles[i];
  if (!b) {
    let oldest = null;
    for (let i = 0; i < bubbles.length; i++) {
      const c = bubbles[i];
      if (!c.entity) {
        b = c;
        break;
      }
      if (!oldest || c.t0 < oldest.t0) oldest = c;
    }
    if (!b) b = oldest;
  }
  b.entity = entity;
  b.node.textContent = String(text);
  b.bw = 0; // re-measured on the next frame it shows
  const style = opts && opts.style ? opts.style : /[!！]{1,}$/.test(String(text)) && String(text).length < 10 ? 'shout' : '';
  if (style !== b.style) {
    b.style = style;
    b.node.className = 'mg-bubble' + (style ? ' ' + style : '');
  }
  b.t0 = G.time.now;
  b.expire = G.time.now + (duration > 0 ? duration : 3);
  b.op = -1;
  if (b.node.animate && !G.flags.test) b.node.animate([{ transform: b.node.style.transform + ' scale(.6)' }, { transform: b.node.style.transform }], { duration: 160 });
}

function floatText(pos, text, opts) {
  if (!pos || text === undefined || text === null) return;
  bubblePool();
  const o = opts || {};
  let f = null;
  let oldest = null;
  for (let i = 0; i < floats.length; i++) {
    const c = floats[i];
    if (!c.active) {
      f = c;
      break;
    }
    if (!oldest || c.t0 < oldest.t0) oldest = c;
  }
  if (!f) f = oldest;
  f.active = true;
  f.x = pos.x;
  f.y = (pos.y || 0) + (o.offsetY !== undefined ? o.offsetY : 0.4);
  f.z = pos.z;
  f.t0 = G.time.now;
  f.dur = o.duration > 0 ? o.duration : 1.2;
  f.jx = (rand() - 0.5) * 30;
  f.op = -1;
  const t = String(text);
  const kind = o.kind || (t[0] === '+' && t.indexOf('¥') >= 0 ? 'money' : t[0] === '+' ? 'heal' : 'damage');
  f.node.className = 'mg-float ' + kind;
  f.node.textContent = t;
  f.node.style.color = o.color !== undefined ? colorStr(o.color, '') : '';
  f.node.style.fontSize = o.size ? o.size + 'px' : '';
}

// ------------------------------------------------------------------------------------------------
// Per-frame projection
// ------------------------------------------------------------------------------------------------

function frame() {
  const renderer = G.renderer;
  const cam = G.camera;
  if (!renderer || !cam) return;
  const hidden = !(G.hud ? G.hud.visible : true) || ui.hudMode === 'cinematic' || ui.hudMode === 'photo' || ui.hudMode === 'hidden';
  if (hidden !== layerHidden) {
    layerHidden = hidden;
    if (worldLayer) worldLayer.style.visibility = hidden ? 'hidden' : '';
  }
  view.w = renderer.width || view.w;
  view.h = renderer.height || view.h;
  // pins stay inside the free middle of the HUD layout: below the top clusters and the objective
  // card, above the bottom stack (controls, prompt, subtitle)
  const st = G.hud && G.hud.stage;
  const stTop = st ? Math.max(st.top || 0, st.objBottom ? st.objBottom + 6 : 0) : 0;
  view.top = stTop > 40 && stTop < view.h * 0.6 ? stTop + 22 : Math.min(view.h * 0.3, 150);
  const stBot = st && st.stackTop > view.h * 0.4 && st.stackTop <= view.h ? view.h - st.stackTop + 10 : 0;
  view.bottom = stBot > 0 ? Math.min(view.h * 0.5, stBot) : Math.min(view.h * 0.42, (G.touch && G.touch.clusterHeight ? G.touch.clusterHeight : 120) + 40);
  const bannerUp = !!ui.bannerShown;
  visList.length = 0;
  nBoxes = 0;
  cam.updateMatrixWorld();
  _cam.setFromMatrixPosition(cam.matrixWorld);
  const now = G.time.now;

  // the player's screen box (feet → head, or the vehicle): pins over it fade out
  plBox.on = false;
  const pe = G.player;
  if (pe && pe.pos && !hidden) {
    const veh = pe.vehicle && pe.vehicle.pos ? pe.vehicle : null;
    const bp = veh ? veh.pos : pe.pos;
    const hgt = veh ? 1.7 : (pe.height || 1.8) * (pe.scale || 1);
    project(cam, bp.x, bp.y, bp.z);
    if (scr.front) {
      const fx = scr.x;
      const fy = scr.y;
      project(cam, bp.x, bp.y + hgt, bp.z);
      if (scr.front) {
        const hgtPx = Math.max(24, fy - scr.y);
        plBox.on = true;
        plBox.x0 = Math.min(fx, scr.x) - Math.max(20, hgtPx * (veh ? 0.95 : 0.32));
        plBox.x1 = Math.max(fx, scr.x) + Math.max(20, hgtPx * (veh ? 0.95 : 0.32));
        plBox.y0 = scr.y - 10;
        plBox.y1 = fy + 6;
      }
    }
  }

  // ---- markers
  markers.forEach((m) => {
    if (!targetPos(m, _p)) {
      show(m, false);
      if (m.beam) m.beam.visible = false;
      if (m.ring) m.ring.visible = false;
      return;
    }
    const dx = _p.x - _cam.x;
    const dz = _p.z - _cam.z;
    const dist = Math.sqrt(dx * dx + (_p.y - _cam.y) * (_p.y - _cam.y) + dz * dz);
    if (m.ring) {
      const fxOn = !hidden && dist < m.fxRange;
      m.ring.visible = fxOn;
      const gy = m.entity ? _p.y : _p.y + 0.05;
      if (fxOn) {
        m.ring.position.set(_p.x, gy + 0.06, _p.z);
        m.ring.material.uniforms.uTime.value = now;
      }
      if (m.beam) {
        // the beam fades in with camera distance: never drawn with the camera inside / at it
        // (a screen-filling slab), full strength from ~18 m out
        const k = (Math.hypot(dx, dz) - m.radius * 0.55 - 0.8) / 16;
        const op = k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k);
        const on = fxOn && op > 0.02;
        m.beam.visible = on;
        if (on) {
          m.beam.position.set(_p.x, gy, _p.z);
          m.beam.material.uniforms.uOpacity.value = 0.55 * op;
          m.beam.material.uniforms.uTime.value = now;
        }
      }
    }
    if (hidden || dist > m.maxDist) {
      show(m, false);
      return;
    }
    project(cam, _p.x, _p.y + m.height, _p.z);
    let edge = false;
    let ang = 0;
    if (!scr.onScreen || scr.y < view.top || scr.y > view.h - view.bottom * 0.8) {
      if (!m.edge) {
        show(m, false);
        return;
      }
      ang = clampEdge();
      edge = true;
    }
    show(m, true);
    if (edge !== m.isEdge) {
      m.isEdge = edge;
      m.node.classList.toggle('edge', edge);
      m.bw = 0;
    }
    if (edge) {
      const a = Math.round(ang);
      if (a !== m.ang) {
        m.ang = a;
        m.arrow.style.transform = 'rotate(' + a + 'deg)';
      }
      // an edge arrow chip (~34 × 50 px, centred) clamped onto the player character (a target
      // behind the camera lands centre-low on tall screens) slides sideways off it, else fades
      let ex = scr.x;
      let eocc = false;
      if (plBox.on && ex + 20 > plBox.x0 && ex - 20 < plBox.x1 && scr.y + 28 > plBox.y0 && scr.y - 28 < plBox.y1) {
        const lx = plBox.x0 - 24;
        const rx = plBox.x1 + 24;
        const first = ex < (plBox.x0 + plBox.x1) / 2 ? lx : rx;
        const second = first === lx ? rx : lx;
        if (first >= 24 && first <= view.w - 24) ex = first;
        else if (second >= 24 && second <= view.w - 24) ex = second;
        else eocc = true;
      }
      if (eocc !== m.isOcc) {
        m.isOcc = eocc;
        m.node.classList.toggle('occ', eocc);
      }
      m.tx = ex;
      m.ty = scr.y;
    } else {
      // a pin (anchored bottom-centre, ~44 × 70 px with label / distance) that would cover the
      // player character: a far one moves up above the head, the one the player stands at (or one
      // with no room above) fades out
      let y = scr.y;
      let occ = false;
      if (plBox.on && scr.x + 22 > plBox.x0 && scr.x - 22 < plBox.x1 && y > plBox.y0 && y - 70 < plBox.y1) {
        const pl0 = G.player && G.player.pos;
        const atIt = pl0 ? Math.hypot(_p.x - pl0.x, _p.z - pl0.z) < Math.max(m.minDist, 6) : false;
        if (!atIt && plBox.y0 - 70 > view.top) y = plBox.y0;
        else occ = true;
      }
      if (occ !== m.isOcc) {
        m.isOcc = occ;
        m.node.classList.toggle('occ', occ);
      }
      m.tx = scr.x;
      m.ty = y;
    }
    // near = the player stands at it (its contextual button names it): pin only, faded
    const pl = G.player && G.player.pos;
    const near = (pl ? Math.hypot(_p.x - pl.x, _p.z - pl.z) : dist) < m.minDist;
    if (near !== m.isNear) {
      m.isNear = near;
      m.node.classList.toggle('near', near);
      m.bw = 0;
    }
    // the chip's distance is the objective's: flat distance from the player (or the vehicle)
    const pv = G.player && G.player.vehicle && G.player.vehicle.pos ? G.player.vehicle.pos : pl;
    m.pd = pv ? Math.hypot(_p.x - pv.x, _p.z - pv.z) : dist;
    if (m.distNode) {
      const dtxt = distText(m.pd);
      if (dtxt !== m.dtxt) {
        m.dtxt = dtxt;
        m.distNode.textContent = dtxt;
      }
    }
    visList.push(m);
  });
  declutter();

  // ---- bubbles: only the nearest two on screen (the farther one stacks above the nearer when they
  // would overlap); all fade out while a banner holds the stage
  let n1 = null;
  let n2 = null;
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    const e = b.entity;
    b.on = false;
    if (!e) continue;
    if (now >= b.expire || !e.pos || e.alive === false || (e.id !== undefined && G.entities && !G.entities.has(e))) {
      b.entity = null;
      show(b, false);
      continue;
    }
    const top = e.pos.y + (e.height || 1.85 * (e.scale || 1)) + 0.35;
    const dx = e.pos.x - _cam.x;
    const dy = top - _cam.y;
    const dz = e.pos.z - _cam.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    project(cam, e.pos.x, top, e.pos.z);
    if (hidden || bannerUp || !scr.onScreen || dist > 42) {
      show(b, false);
      continue;
    }
    b.on = true;
    b.d = dist;
    b.x = scr.x;
    b.y = scr.y;
    b.s = Math.max(0.62, Math.min(1, 11 / Math.max(1, dist)));
    if (!n1 || dist < n1.d) {
      n2 = n1;
      n1 = b;
    } else if (!n2 || dist < n2.d) n2 = b;
  }
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    if (!b.on) continue;
    if (b !== n1 && b !== n2) {
      show(b, false);
      continue;
    }
    show(b, true);
    if (!b.bw) {
      // one layout read per text change
      b.bw = b.node.offsetWidth || 120;
      b.bh = (b.node.offsetHeight || 34) + 8;
    }
  }
  if (n1 && n2) {
    const w1 = n1.bw * n1.s;
    const h1 = n1.bh * n1.s;
    const w2 = n2.bw * n2.s;
    const h2 = n2.bh * n2.s;
    const overlapX = Math.abs(n1.x - n2.x) < (w1 + w2) / 2 + 4;
    const overlapY = n2.y > n1.y - h1 - 4 && n2.y - h2 < n1.y + 4;
    if (overlapX && overlapY) n2.y = n1.y - h1 - 4;
  }
  // keep them on screen and out of the top clusters / objective card (view.top - 22 is its bottom)
  const bTop = view.top - 14;
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    if (!b.on || (b !== n1 && b !== n2)) continue;
    const hw = (b.bw * b.s) / 2 + 6;
    const bh = b.bh * b.s;
    if (b.y < bTop + bh * 0.5) {
      show(b, false);
      continue;
    }
    if (b.y - bh < bTop) b.y = bTop + bh;
    b.x = Math.max(hw, Math.min(view.w - hw, b.x));
    // never over a marker chip's text (the mission giver's name / distance): lift above it, or hide
    const hit = boxHit(b.x - hw + 6, b.y - bh, b.x + hw - 6, b.y, 2);
    if (hit >= 0) {
      const k = hit * 4;
      const ny = boxes[k + 1] - 4;
      if (ny - bh >= bTop && boxHit(b.x - hw + 6, ny - bh, b.x + hw - 6, ny, 2) < 0) b.y = ny;
      else {
        // no room above: beside the chip (the side with more room), else hidden this frame
        const right = boxes[k + 2] + hw - 2;
        const left = boxes[k] - hw + 2;
        const first = b.x >= (boxes[k] + boxes[k + 2]) / 2 ? right : left;
        const second = first === right ? left : right;
        let nx = NaN;
        if (first - hw >= 0 && first + hw <= view.w && boxHit(first - hw + 6, b.y - bh, first + hw - 6, b.y, 2) < 0) nx = first;
        else if (second - hw >= 0 && second + hw <= view.w && boxHit(second - hw + 6, b.y - bh, second + hw - 6, b.y, 2) < 0) nx = second;
        if (!Number.isFinite(nx)) {
          show(b, false);
          continue;
        }
        b.x = nx;
      }
    }
    place(b.node, b, b.x, b.y, 'translate(-50%,-100%) scale(' + b.s.toFixed(2) + ')');
    const left = b.expire - now;
    const op = left < 0.35 ? Math.round((left / 0.35) * 10) / 10 : 1;
    if (op !== b.op) {
      b.op = op;
      b.node.style.opacity = String(op);
    }
  }

  // ---- floating text
  for (let i = 0; i < floats.length; i++) {
    const f = floats[i];
    if (!f.active) continue;
    const t = (now - f.t0) / f.dur;
    if (t >= 1 || t < 0) {
      f.active = false;
      show(f, false);
      continue;
    }
    project(cam, f.x, f.y + t * 1.5, f.z);
    if (hidden || !scr.onScreen) {
      show(f, false);
      continue;
    }
    show(f, true);
    const pop = t < 0.12 ? 1.35 - (t / 0.12) * 0.35 : 1;
    place(f.node, f, scr.x + f.jx * t, scr.y, 'translate(-50%,-50%) scale(' + pop.toFixed(2) + ')');
    const op = t < 0.65 ? 1 : Math.round((1 - (t - 0.65) / 0.35) * 10) / 10;
    if (op !== f.op) {
      f.op = op;
      f.node.style.opacity = String(op);
    }
  }

  // ---- lock-on brackets
  lockFrame(cam, hidden);
}

/** index of the first text chip box overlapping the rect (grown by `pad` px), or -1 */
function boxHit(x0, y0, x1, y1, pad) {
  for (let i = 0; i < nBoxes; i++) {
    const k = i * 4;
    if (x0 - pad < boxes[k + 2] && x1 + pad > boxes[k] && y0 - pad < boxes[k + 3] && y1 + pad > boxes[k + 1]) return i;
  }
  return -1;
}

function byPriority(a, b) {
  return b.prio - a.prio || a.pd - b.pd;
}

/**
 * Screen-space declutter of the chips shown this frame: in priority order (objective /
 * destination, mission givers, then nearer first) each chip that shows text claims its box; a
 * later chip that would overlap one slides along the screen edge (edge chips) or keeps only its
 * pin (class `crowd`, text hidden) — two labels are never drawn on top of each other.
 */
function declutter() {
  if (visList.length > 1) visList.sort(byPriority);
  const yMin = view.top + 26;
  const yMax = Math.max(yMin, view.h - view.bottom - 26);
  for (let i = 0; i < visList.length; i++) {
    const m = visList[i];
    const edge = m.isEdge;
    let x = m.tx;
    let y = m.ty;
    let crowd = false;
    if (!m.isOcc && !m.isNear) {
      if (!m.bw) {
        // one layout read per size change (label / edge / near), never per frame
        m.bw = m.node.offsetWidth || 44;
        m.bh = m.node.offsetHeight || 56;
      }
      const hw = m.bw / 2;
      const top = edge ? m.bh / 2 : m.bh;
      const bot = edge ? m.bh / 2 : 0;
      const pad = m.isCrowd ? 4 : 2; // hysteresis: a crowded chip needs a little more room to come back
      if (boxHit(x - hw, y - top, x + hw, y + bot, pad) >= 0) {
        crowd = true;
        if (edge) {
          // slide along the edge: below, above, then further out
          const step = m.bh + 4;
          for (let k = 1; k <= 4 && crowd; k++) {
            const ny = y + (k & 1 ? 1 : -1) * Math.ceil(k / 2) * step;
            if (ny < yMin || ny > yMax) continue;
            if (boxHit(x - hw, ny - top, x + hw, ny + bot, 2) < 0) {
              y = ny;
              crowd = false;
            }
          }
        }
      }
      if (!crowd && nBoxes < MAX_BOX) {
        const k = nBoxes * 4;
        boxes[k] = x - hw;
        boxes[k + 1] = y - top;
        boxes[k + 2] = x + hw;
        boxes[k + 3] = y + bot;
        nBoxes++;
      }
    }
    if (crowd !== m.isCrowd) {
      m.isCrowd = crowd;
      m.node.classList.toggle('crowd', crowd);
    }
    place(m.node, m, x, y, edge ? 'translate(-50%,-50%)' : 'translate(-50%,-100%)');
  }
}

function lockFrame(cam, hidden) {
  const p = G.player;
  let t = lock.manual;
  if (t && (t.alive === false || !t.pos)) t = lock.manual = null;
  if (!t && p && p.aimTarget && p.aimTarget.pos && p.aimTarget.alive !== false && (p.aiming || p.state === 'vehicle')) t = p.aimTarget;
  if (!lockNode) return;
  if (!t || hidden) {
    if (lock.target) {
      lock.target = null;
      lockNode.style.display = 'none';
    }
    return;
  }
  const h = t.height || (t.type === 'vehicle' ? 1.6 : 1.8);
  project(cam, t.pos.x, t.pos.y + h * (t.type === 'vehicle' ? 0.5 : 0.62), t.pos.z);
  if (!scr.onScreen) {
    lockNode.style.display = 'none';
    lock.target = null;
    return;
  }
  const cx = scr.x;
  const cy = scr.y;
  const dist = Math.max(1, Math.hypot(t.pos.x - _cam.x, t.pos.z - _cam.z));
  const fovK = view.h / (2 * Math.tan(((cam.fov || 70) * Math.PI) / 360));
  // a clear, constant-size bracket (28–36 px, larger when close) instead of a body-sized frame
  const size = Math.round(Math.max(28, Math.min(36, 28 + (((h * fovK) / dist) - 60) * 0.08)) / 2) * 2;
  if (lock.target !== t) {
    lock.target = t;
    lockNode.style.display = 'block'; // the stylesheet default is display:none
    if (lockNode.animate && !G.flags.test) lockNode.animate([{ opacity: 0, filter: 'blur(2px)' }, { opacity: 1, filter: 'none' }], { duration: 180 });
    if (G.audio) G.audio.play('ui_tap', { volume: 0.25, pitch: 1.6 });
  }
  if (size !== lock.size) {
    lock.size = size;
    lockNode.style.setProperty('--s', size + 'px');
  }
  if (Math.abs(cx - lock.x) > 0.4 || Math.abs(cy - lock.y) > 0.4) {
    lock.x = cx;
    lock.y = cy;
    lockNode.style.transform = 'translate3d(' + cx.toFixed(1) + 'px,' + cy.toFixed(1) + 'px,0)';
  }
  const hp = t.maxHealth > 0 && typeof t.health === 'number' ? Math.max(0, Math.min(1, t.health / t.maxHealth)) : -1;
  if (hp !== lock.hp) {
    lock.hp = hp;
    lockBar.parentNode.style.display = hp < 0 ? 'none' : '';
    if (hp >= 0) lockBar.style.transform = 'scaleX(' + hp.toFixed(3) + ')';
  }
}

// ------------------------------------------------------------------------------------------------
// G.ui.marker (§18) + G.markers
// ------------------------------------------------------------------------------------------------

const markerApi = {
  /** live marker table (id → record) */
  markers,
  /**
   * add({id, pos | entity, icon='pin', color='#FFD23F', label, beam, ring, radius, height=2.4,
   * distance=true, edge=true, minDist=6, maxDist=6000, keepDead, priority}) → id. Screen pin with
   * label + distance (clamped to the screen edge with an arrow when off-screen; `edge:false` hides
   * it instead); `beam: true` adds the 3D objective beam + pulsing ground ring of `radius` m.
   * The distance is the flat player (vehicle) → target distance, formatted like the objective
   * card ('8m', '1.2km'). Overlapping chips are decluttered by `priority` (default: destination 3,
   * beams 2, others 1; ties: nearer first): the lower one slides along the edge or shows only its
   * pin. Replaces a marker with the same id.
   */
  add(marker) {
    if (!marker) return '';
    if (marker.id === undefined || marker.id === null) marker.id = 'marker' + ++autoId;
    markerApi.remove(marker.id);
    if (!worldLayer) worldLayer = ui.layer('world');
    const color = colorStr(marker.color, '#FFD23F');
    const node = el('div', { class: 'mg-marker' });
    node.style.setProperty('--mk', color);
    node.appendChild(el('div', { class: 'mk-pin', html: icon(marker.icon || 'pin', 18) }));
    const arrow = el('div', { class: 'mk-arw', html: '<i></i>' });
    node.appendChild(arrow);
    if (marker.label) node.appendChild(el('div', { class: 'mk-lbl', text: marker.label }));
    let distNode = null;
    if (marker.distance !== false) {
      distNode = el('div', { class: 'mk-dst' });
      node.appendChild(distNode);
    }
    node.style.display = 'none';
    worldLayer.appendChild(node);
    const rec = {
      id: marker.id, pos: marker.pos, entity: marker.entity, icon: marker.icon || 'pin', color, label: marker.label || '',
      node, arrow, distNode, dtxt: '', vis: false, isEdge: false, isNear: false, isOcc: false, isCrowd: false, ang: 9999, sx: -1e4, sy: -1e4, smode: '',
      tx: 0, ty: 0, pd: 0, bw: 0, bh: 0,
      // declutter order: destination 3, other objective beams 2, explicit `priority`, else 1
      prio: Number.isFinite(marker.priority) ? marker.priority : marker.id === DEST_ID ? 3 : marker.beam ? 2 : 1,
      height: marker.height !== undefined ? marker.height : marker.entity ? 2.4 : 2.2,
      edge: marker.edge !== false, minDist: marker.minDist > 0 ? marker.minDist : 6, maxDist: marker.maxDist > 0 ? marker.maxDist : 6000,
      keepDead: marker.keepDead !== false, beam: null, ring: null, radius: 0, fxRange: marker.fxRange > 0 ? marker.fxRange : 1400,
    };
    if (marker.beam || marker.ring) makeFx(rec, color, marker.radius, marker.beam !== undefined ? !!marker.beam : true);
    markers.set(marker.id, rec);
    return marker.id;
  },
  /** remove(id) — removes a marker (no-op for unknown ids). */
  remove(id) {
    const rec = markers.get(id);
    if (!rec) return;
    rec.node.remove();
    disposeFx(rec);
    markers.delete(id);
  },
  /** get(id) → marker record or undefined */
  get(id) {
    return markers.get(id);
  },
};

ui.marker = markerApi;
ui.speechBubble = speechBubble;
ui.floatText = floatText;

const WAYPOINT_ID = 'waypoint';
const DEST_ID = 'destination';

export const markersSystem = registerSystem({
  name: 'markers',
  order: 29.5,
  runWhenPaused: true,

  /** false hides the automatic waypoint marker */
  waypoint: true,
  /** live marker table */
  markers,

  /** add(marker) → id (same as G.ui.marker.add) */
  add(marker) {
    return markerApi.add(marker);
  },
  /** remove(id) */
  remove(id) {
    markerApi.remove(id);
  },
  /** clear(prefix?) — removes every marker (or those whose id starts with `prefix`). */
  clear(prefix) {
    for (const id of Array.from(markers.keys())) {
      if (prefix === undefined || String(id).indexOf(prefix) === 0) markerApi.remove(id);
    }
  },
  /**
   * destination(pos | null, {label, color='#FFD23F', radius=2, icon='flag'}) — sets / clears the
   * single mission destination (beam + ring + screen pin + minimap blip with GPS route).
   */
  destination(pos, opts) {
    markerApi.remove(DEST_ID);
    if (ui.minimap) ui.minimap.removeBlip(DEST_ID);
    if (!pos) return;
    const o = opts || {};
    const color = o.color || '#FFD23F';
    markerApi.add({ id: DEST_ID, pos, icon: o.icon || 'flag', color, label: o.label || '', beam: true, radius: o.radius || 2 });
    if (ui.minimap) ui.minimap.addBlip({ id: DEST_ID, pos, color, icon: o.icon || 'flag', label: o.label || '', edge: true, route: true, big: true });
  },
  /** speechBubble(entity, text, duration=3, {style:'shout'|'angry'}) */
  speechBubble,
  /** floatText(pos, text, {color, duration=1.2, size, kind:'damage'|'money'|'heal'|'crit'}) */
  floatText,
  /** setLock(entity | null) — shows the lock-on brackets on `entity` (overrides the aim target). */
  setLock(e) {
    lock.manual = e && e.pos ? e : null;
  },
  /** the entity the brackets are on, or null */
  get lockTarget() {
    return lock.target;
  },
  /** number of active bubbles / floats (tests) */
  get counts() {
    let b = 0;
    let f = 0;
    for (let i = 0; i < bubbles.length; i++) if (bubbles[i].entity) b++;
    for (let i = 0; i < floats.length; i++) if (floats[i].active) f++;
    return { markers: markers.size, bubbles: b, floats: f };
  },

  init() {
    injectCSS('markers', CSS);
    worldLayer = ui.layer('world');
    bubblePool();
    lockNode = el('div', { class: 'mg-lock', html: '<i class="a"></i><i class="b"></i><i class="c"></i><i class="d"></i><div class="hb"><b></b></div>' });
    lockBar = lockNode.querySelector('.hb b');
    worldLayer.appendChild(lockNode);
    if (G.renderer && G.renderer.addPassHook) {
      G.renderer.addPassHook(() => {
        try {
          frame();
        } catch (err) {
          reportError(err, 'markers', 'frame');
        }
      }, 'beforeScene');
    }
    G.events.on('ui:waypoint', (w) => {
      markerApi.remove(WAYPOINT_ID);
      if (!this.waypoint || !w || w.x === null || w.x === undefined) return;
      let y = 0;
      const world = G.world;
      if (world && world.groundAt) {
        const gy = world.groundAt(w.x, w.z);
        if (Number.isFinite(gy)) y = gy;
      }
      markerApi.add({ id: WAYPOINT_ID, pos: { x: w.x, y, z: w.z }, icon: 'pin', color: '#FF3D71', label: '目的地', beam: true, radius: 2.5 });
    });
    G.events.on('game:new', () => {
      for (let i = 0; i < bubbles.length; i++) bubbles[i].entity = null;
      lock.manual = null;
    });
  },
});

export { markersSystem as markers };
export default markersSystem;
