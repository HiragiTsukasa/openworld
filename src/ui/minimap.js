// MUGEN CITY — minimap + full map (G.minimap, ARCHITECTURE §18).
//
// FOUNDATION STUB — to be replaced by the `ui` module (keep the API).
// * Takes over the HUD radar canvas (`G.hud.minimapCanvas`; hud.js stops drawing its own radar
//   while `G.minimap.ownsRadar` is true): rotating map from `G.world.mapImage` when the world
//   provides one, blips / waypoint / search area from the `G.ui.minimap` store, player arrow.
// * Full map panel ('map', the HUD map button): 3 zoom steps around the player, tap = waypoint.
// The blip store stays in hud.js — `G.ui.minimap.addBlip / removeBlip / setWaypoint /
// setSearchArea` are the public entry points (§18); the methods here delegate to them.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { ui, el, icon, onTap } from './theme.js';

const _fwd = new THREE.Vector3();
const _p = new THREE.Vector3();
const uv = { u: 0, v: 0 };
const wp = { x: 0, z: 0 };
let timer = 0;
let fullCanvas = null;
let fullTimer = 0;

function focus(out) {
  const p = G.player && G.player.pos;
  if (p) return out.set(p.x, p.y, p.z);
  if (G.camera) return out.setFromMatrixPosition(G.camera.matrixWorld);
  return out.set(0, 0, 0);
}

function itemPos(item, out) {
  const e = item.entity;
  if (e && e.pos) {
    out.set(e.pos.x, e.pos.y, e.pos.z);
    return e.alive !== false;
  }
  if (item.pos) {
    out.set(item.pos.x, item.pos.y || 0, item.pos.z);
    return true;
  }
  return false;
}

/** world extent covered by the map image: {x0, z0, x1, z1, image} (image null without a world) */
const ext = { x0: -CONFIG.WORLD_HALF, z0: -CONFIG.WORLD_HALF, x1: CONFIG.WORLD_HALF, z1: CONFIG.WORLD_HALF, image: null };
function mapExtent() {
  const w = G.world;
  let img = null;
  try {
    img = w && w.mapImage ? w.mapImage : null;
  } catch (_) {
    img = null;
  }
  ext.image = img && img.width > 0 ? img : null;
  if (ext.image && w.mapToWorld) {
    const a = w.mapToWorld(0, 0, wp);
    const x0 = a.x;
    const z0 = a.z;
    const b = w.mapToWorld(1, 1, wp);
    if (Number.isFinite(x0 + z0 + b.x + b.z) && b.x > x0 && b.z > z0) {
      ext.x0 = x0;
      ext.z0 = z0;
      ext.x1 = b.x;
      ext.z1 = b.z;
    }
  } else if (!ext.image) {
    // no world map: a 1 km square around the origin (flat test scenes)
    ext.x0 = ext.z0 = -500;
    ext.x1 = ext.z1 = 500;
  }
  return ext;
}

/** full-map window: side length in meters per zoom step (0 = the whole map) */
const SPANS = [3000, 8000, 0];
const SPAN_LABELS = ['周辺', '広域', '全体'];
let zoom = 0;
const win = { x0: 0, z0: 0, x1: 1, z1: 1 };
/** world rectangle shown by the full map: a square around the player, clamped to the map */
function fullWindow() {
  mapExtent();
  const span = SPANS[zoom];
  const w = ext.x1 - ext.x0;
  const d = ext.z1 - ext.z0;
  if (!(span > 0) || span >= Math.min(w, d)) {
    win.x0 = ext.x0;
    win.z0 = ext.z0;
    win.x1 = ext.x1;
    win.z1 = ext.z1;
    return win;
  }
  focus(_p);
  const cx = Math.max(ext.x0 + span / 2, Math.min(ext.x1 - span / 2, _p.x));
  const cz = Math.max(ext.z0 + span / 2, Math.min(ext.z1 - span / 2, _p.z));
  win.x0 = cx - span / 2;
  win.z0 = cz - span / 2;
  win.x1 = cx + span / 2;
  win.z1 = cz + span / 2;
  return win;
}

function toMap(x, z) {
  uv.u = (x - win.x0) / (win.x1 - win.x0);
  uv.v = (z - win.z0) / (win.z1 - win.z0);
  return uv;
}

function arrow(ctx, x, y, angle, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.lineWidth = Math.max(1, s * 0.18);
  ctx.beginPath();
  ctx.moveTo(0, -7 * s);
  ctx.lineTo(5 * s, 6 * s);
  ctx.lineTo(0, 3 * s);
  ctx.lineTo(-5 * s, 6 * s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export const minimap = registerSystem({
  name: 'minimap',
  order: 27,
  stub: true,
  runWhenPaused: true,

  /** true → hud.js leaves the radar canvas to this system */
  ownsRadar: true,
  /** meters from the radar centre to its rim */
  range: 140,
  /** 'camera' (view direction up) | 'north' */
  rotation: 'camera',

  addBlip(blip) {
    return ui.minimap.addBlip(blip);
  },
  removeBlip(id) {
    ui.minimap.removeBlip(id);
  },
  setWaypoint(x, z) {
    ui.minimap.setWaypoint(x, z);
  },
  setSearchArea(x, z, radius) {
    ui.minimap.setSearchArea(x, z, radius);
  },

  /** setRange(meters) — radar zoom (40 .. 600 m). */
  setRange(m) {
    this.range = Math.max(40, Math.min(600, Number(m) || 140));
    timer = 0;
  },

  /** setZoom(step) — full map zoom: 0 = around the player (3 km), 1 = wide (8 km), 2 = whole map. */
  setZoom(step) {
    zoom = (((step | 0) % SPANS.length) + SPANS.length) % SPANS.length;
    this.zoom = zoom;
  },
  /** current full-map zoom step */
  zoom: 0,

  /** open() — opens the full map panel. */
  open() {
    return ui.openPanel('map');
  },

  /** close() — closes the full map panel. */
  close() {
    if (ui.panelOpen === 'map') ui.closePanel();
  },

  /** true while the full map is open */
  get isOpen() {
    return ui.panelOpen === 'map';
  },

  /** draw() — redraws the radar now. */
  draw() {
    const canvas = G.hud && G.hud.minimapCanvas;
    if (!canvas) return false;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const s = size / 108;
    const c = size / 2;
    const k = (c - 6 * s) / this.range;
    const e = mapExtent();
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, c - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = e.image ? '#17324a' : 'rgba(12,18,30,0.55)';
    ctx.fillRect(0, 0, size, size);

    // orientation: view direction up (or north up)
    let fx = 0;
    let fz = -1;
    if (this.rotation === 'camera' && G.camera) {
      G.camera.getWorldDirection(_fwd);
      const l = Math.hypot(_fwd.x, _fwd.z);
      if (l > 1e-4) {
        fx = _fwd.x / l;
        fz = _fwd.z / l;
      }
    }
    focus(_p);
    const px = _p.x;
    const pz = _p.z;

    if (e.image) {
      // world (dx, dz) → screen: x' = −fz·dx + fx·dz, y' = −fx·dx − fz·dz (meters, then × k)
      ctx.save();
      ctx.translate(c, c);
      ctx.transform(-fz * k, -fx * k, fx * k, -fz * k, 0, 0);
      const img = e.image;
      const mppX = (e.x1 - e.x0) / img.width;
      const mppZ = (e.z1 - e.z0) / img.height;
      const r = this.range * 1.45; // covers the rotated square
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, (px - r - e.x0) / mppX, (pz - r - e.z0) / mppZ, (2 * r) / mppX, (2 * r) / mppZ, -r, -r, 2 * r, 2 * r);
      ctx.restore();
      ctx.fillStyle = 'rgba(8,12,22,0.18)';
      ctx.fillRect(0, 0, size, size);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = s;
      for (let r = 1; r <= 2; r++) {
        ctx.beginPath();
        ctx.arc(c, c, ((c - 6 * s) * r) / 2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const max = c - 8 * s;
    const screen = (wx, wz, clampEdge) => {
      const dx = wx - px;
      const dz = wz - pz;
      let sx = (dx * -fz + dz * fx) * k;
      let sy = (dx * -fx - dz * fz) * k;
      const d = Math.hypot(sx, sy);
      let edge = false;
      if (d > max) {
        if (!clampEdge) return null;
        sx = (sx / d) * max;
        sy = (sy / d) * max;
        edge = true;
      }
      scr.x = c + sx;
      scr.y = c + sy;
      scr.edge = edge;
      return scr;
    };

    const store = ui.minimap;
    const area = store && store.searchArea;
    if (area) {
      const p = screen(area.x, area.z, true);
      if (p) {
        ctx.fillStyle = 'rgba(255,84,104,0.22)';
        ctx.strokeStyle = 'rgba(255,84,104,0.7)';
        ctx.lineWidth = s;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(4, area.radius * k), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    // north mark
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '700 ' + 10 * s + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', c - fx * (c - 9 * s), c + fz * (c - 9 * s)); // north = world (0, −1)

    if (store && store.blips) {
      for (const b of store.blips.values()) {
        if (!itemPos(b, _p)) continue;
        const p = screen(_p.x, _p.z, b.edge === true);
        if (!p) continue;
        ctx.fillStyle = typeof b.color === 'number' ? '#' + b.color.toString(16).padStart(6, '0') : b.color || '#36e0ff';
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = s;
        ctx.beginPath();
        ctx.arc(p.x, p.y, (p.edge ? 3 : 4) * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    const w = store && store.waypoint;
    if (w) {
      const p = screen(w.x, w.z, true);
      ctx.fillStyle = '#ff4fa3';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = s;
      ctx.beginPath();
      ctx.rect(p.x - 4 * s, p.y - 4 * s, 8 * s, 8 * s);
      ctx.fill();
      ctx.stroke();
    }
    // player arrow: heading relative to the map rotation
    const player = G.player;
    let ang = 0;
    if (player && typeof player.yaw === 'number') {
      const hx = Math.sin(player.yaw);
      const hz = Math.cos(player.yaw);
      ang = Math.atan2(hx * -fz + hz * fx, -(hx * -fx - hz * fz));
    }
    arrow(ctx, c, c, ang, s);
    ctx.restore();
    return true;
  },

  /** drawFull(canvas) — draws the full map (panel 'map') for the current zoom step. */
  drawFull(canvas) {
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    fullWindow();
    const e = ext;
    ctx.clearRect(0, 0, size, size);
    if (e.image) {
      const img = e.image;
      const kx = img.width / (e.x1 - e.x0);
      const kz = img.height / (e.z1 - e.z0);
      ctx.drawImage(img, (win.x0 - e.x0) * kx, (win.z0 - e.z0) * kz, (win.x1 - win.x0) * kx, (win.z1 - win.z0) * kz, 0, 0, size, size);
    } else {
      ctx.fillStyle = '#101826';
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 10; i++) {
        const p = (i / 10) * size;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, size);
        ctx.moveTo(0, p);
        ctx.lineTo(size, p);
        ctx.stroke();
      }
    }
    const s = size / 320;
    const store = ui.minimap;
    if (store && store.blips) {
      for (const b of store.blips.values()) {
        if (!itemPos(b, _p)) continue;
        const m = toMap(_p.x, _p.z);
        ctx.fillStyle = typeof b.color === 'number' ? '#' + b.color.toString(16).padStart(6, '0') : b.color || '#36e0ff';
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = s;
        ctx.beginPath();
        ctx.arc(m.u * size, m.v * size, 4 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    const w = store && store.waypoint;
    if (w) {
      const m = toMap(w.x, w.z);
      ctx.fillStyle = '#ff4fa3';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5 * s;
      ctx.beginPath();
      ctx.rect(m.u * size - 5 * s, m.v * size - 5 * s, 10 * s, 10 * s);
      ctx.fill();
      ctx.stroke();
    }
    focus(_p);
    const m = toMap(_p.x, _p.z);
    const yaw = G.player && typeof G.player.yaw === 'number' ? G.player.yaw : 0;
    // north-up map: heading (sin yaw, cos yaw) → screen (x east, y south)
    arrow(ctx, m.u * size, m.v * size, Math.atan2(Math.sin(yaw), -Math.cos(yaw)), 1.1 * s);
  },

  init() {
    ui.registerPanel('map', {
      open: (body) => {
        const head = el('div', { class: 'mg-sheet-head' });
        head.appendChild(el('div', { class: 'mg-title', text: 'マップ' }));
        head.appendChild(onTap(el('div', { class: 'mg-icon-btn', html: icon('close', 22) }), () => ui.closePanel()));
        body.appendChild(head);
        const px = Math.max(240, Math.min(480, Math.round((G.renderer ? G.renderer.width : 360) - 48)));
        const canvas = el('canvas', { style: 'display:block;width:100%;aspect-ratio:1/1;border-radius:12px;pointer-events:auto;touch-action:none;background:#101826' });
        canvas.width = canvas.height = px * 2;
        fullCanvas = canvas;
        canvas.addEventListener('click', (ev) => {
          const r = canvas.getBoundingClientRect();
          if (!(r.width > 0)) return;
          const u = (ev.clientX - r.left) / r.width;
          const v = (ev.clientY - r.top) / r.height;
          fullWindow();
          ui.minimap.setWaypoint(win.x0 + u * (win.x1 - win.x0), win.z0 + v * (win.z1 - win.z0));
          if (G.audio) G.audio.play('ui_tap');
          this.drawFull(canvas);
        });
        body.appendChild(canvas);
        body.appendChild(el('div', { class: 'mg-sub', text: 'マップをタップして目的地を設定', style: 'margin-top:8px;text-align:center' }));
        const row = el('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:8px' });
        const zoomBtn = onTap(el('button', { class: 'mg-btn', text: '表示: ' + SPAN_LABELS[zoom], style: 'flex:1', attrs: { type: 'button' } }), () => {
          this.setZoom(zoom + 1);
          zoomBtn.textContent = '表示: ' + SPAN_LABELS[zoom];
          this.drawFull(canvas);
        });
        row.appendChild(zoomBtn);
        row.appendChild(onTap(el('button', { class: 'mg-btn', text: '目的地を消す', style: 'flex:1', attrs: { type: 'button' } }), () => {
          ui.minimap.setWaypoint(null);
          this.drawFull(canvas);
        }));
        body.appendChild(row);
        this.drawFull(canvas);
      },
      close: () => {
        fullCanvas = null;
      },
    });
  },

  update(dt) {
    const rdt = G.time.realDt || dt;
    if (G.input.btn('map').pressed && !(G.menus && G.menus.titleShown)) {
      if (ui.panelOpen === 'map') ui.closePanel();
      else if (!ui.panelOpen && !G.time.paused) this.open();
    }
    timer -= rdt;
    if (timer <= 0 && G.hud && G.hud.visible) {
      timer = 0.1;
      this.draw();
    }
    if (fullCanvas) {
      fullTimer -= rdt;
      if (fullTimer <= 0) {
        fullTimer = 0.5;
        this.drawFull(fullCanvas);
      }
    }
  },
});

const scr = { x: 0, y: 0, edge: false };

export default minimap;
