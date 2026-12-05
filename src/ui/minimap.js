// MUGEN CITY — radar + full map (G.minimap, ARCHITECTURE §18).
//
// * Radar: round, heading-up (camera heading), drawn into a canvas mounted in G.hud.radarSlot at
//   ≤ 20 Hz: G.world.mapImage underlay + crisp vector roads (G.roads.segments), POI icons, GPS
//   route (G.roads.findPath, re-routed), police search circle + cop vision cones, blips (edge
//   clamped with height carets), north tick, pursuit rim. Range widens with speed / altitude.
// * Blip store (G.ui.minimap.addBlip / removeBlip / setWaypoint / setSearchArea) lives in
//   mapcore.js and is shared with the full map (mapview.js, panel 'map').
// See docs/api/ui.md.

import { G, registerSystem } from '../core/game.js';
import { ui } from './theme.js';
import { poiStyle } from './poi.js';
import { store, blipApi, blipPos, focusPos, mapExtent, updateRoute, drawRoads, drawLots, drawRoute, drawBadge, drawArrow, copsNear, entityYaw } from './mapcore.js';
import { mapView } from './mapview.js';

// the blip store is the public §18 entry point
ui.minimap = blipApi;

const R = {
  canvas: null,
  ctx: null,
  css: 0, // css px
  dpr: 1,
  px: 0, // device px
  range: 140, // meters centre → rim
  rangeOverride: 0,
  fx: 0,
  fz: 1, // camera heading (xz, normalised)
  timer: 0,
  vignette: null,
  mounted: false,
  needSize: true,
};

const P = { x: 0, y: 0, z: 0 };
const B = { x: 0, y: 0, z: 0 };
const S = { x: 0, y: 0, edge: false, d: 0 };

function dprNow() {
  const d = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return Math.max(1, Math.min(2.5, d));
}

function mount() {
  const hud = G.hud;
  const slot = hud && hud.radarSlot;
  if (!slot) return false;
  if (!R.canvas) {
    R.canvas = document.createElement('canvas');
    R.canvas.className = 'mg-radar-canvas';
    R.ctx = R.canvas.getContext('2d');
  }
  if (R.canvas.parentNode !== slot) slot.insertBefore(R.canvas, slot.firstChild);
  R.mounted = true;
  resize();
  return true;
}

function resize() {
  if (!R.canvas || !R.canvas.parentNode) return;
  const cw = R.canvas.parentNode.clientWidth;
  R.needSize = !cw;
  const w = cw || 112;
  const dpr = dprNow();
  const px = Math.round(w * dpr);
  if (px === R.px && R.css === w) return;
  R.css = w;
  R.dpr = dpr;
  R.px = px;
  R.canvas.width = px;
  R.canvas.height = px;
  const g = R.ctx.createRadialGradient(px / 2, px / 2, px * 0.3, px / 2, px / 2, px / 2);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.82, 'rgba(4,6,14,.18)');
  g.addColorStop(1, 'rgba(4,6,14,.62)');
  R.vignette = g;
}

/** camera heading on the xz plane (keeps the last value when looking straight down) */
function updateHeading() {
  const cam = G.camera;
  if (!cam || !cam.matrixWorld) return;
  const e = cam.matrixWorld.elements;
  const fx = -e[8];
  const fz = -e[10];
  const l = Math.hypot(fx, fz);
  if (l < 0.05) return;
  R.fx = fx / l;
  R.fz = fz / l;
}

/** radar range target (meters) from the player's speed / altitude */
function rangeTarget() {
  if (R.rangeOverride > 0) return R.rangeOverride;
  const p = G.player;
  const v = p && p.vehicle;
  if (!v) return p && (p.state === 'parachute' || p.state === 'glide') ? 260 : 140;
  let kmh = 0;
  let alt = 0;
  const t = v.telemetry;
  if (t) {
    kmh = Math.abs(t.kmh || 0);
    alt = t.agl || t.altitude || 0;
  } else if (v.velocity) kmh = Math.hypot(v.velocity.x, v.velocity.z) * 3.6;
  const ctx = v.inputContext || (G.input && G.input.context) || 'car';
  if (ctx === 'heli' || ctx === 'plane') return Math.min(1400, 320 + alt * 1.6 + kmh * 1.2);
  if (ctx === 'boat') return Math.min(600, 220 + kmh * 2.4);
  return Math.min(420, 160 + kmh * 1.6);
}

/** world (x, z) → radar screen px (S.x/S.y, device px), S.d = distance in px from the centre */
function project(x, z) {
  const k = (R.px / 2) / R.range;
  const dx = x - P.x;
  const dz = z - P.z;
  S.x = R.px / 2 + k * (-R.fz * dx + R.fx * dz);
  S.y = R.px / 2 - k * (R.fx * dx + R.fz * dz);
  S.d = Math.hypot(S.x - R.px / 2, S.y - R.px / 2);
  return S;
}

function clampToRim(margin) {
  const c = R.px / 2;
  const rr = c - margin;
  if (S.d <= rr) {
    S.edge = false;
    return;
  }
  S.edge = true;
  const f = rr / (S.d || 1);
  S.x = c + (S.x - c) * f;
  S.y = c + (S.y - c) * f;
}

function drawRadar() {
  const ctx = R.ctx;
  const px = R.px;
  const c = px / 2;
  const dpr = R.dpr;
  const now = G.time ? G.time.now : 0;
  focusPos(P);
  updateHeading();
  const k = c / R.range; // device px per meter
  const mPerPx = 1 / k;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, px, px);
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, c - 0.5, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#0b1622';
  ctx.fillRect(0, 0, px, px);

  // world-space transform
  const a = -k * R.fz;
  const cc = k * R.fx;
  const b = -k * R.fx;
  const d = -k * R.fz;
  ctx.setTransform(a, b, cc, d, c - a * P.x - cc * P.z, c - b * P.x - d * P.z);
  const span = R.range * 1.45;
  const vx0 = P.x - span;
  const vz0 = P.z - span;
  const vx1 = P.x + span;
  const vz1 = P.z + span;
  const ext = mapExtent();
  if (ext.image) {
    const img = ext.image;
    const sx = img.width / (ext.x1 - ext.x0);
    const sz = img.height / (ext.z1 - ext.z0);
    let u0 = Math.floor((vx0 - ext.x0) * sx);
    let v0 = Math.floor((vz0 - ext.z0) * sz);
    let u1 = Math.ceil((vx1 - ext.x0) * sx);
    let v1 = Math.ceil((vz1 - ext.z0) * sz);
    u0 = Math.max(0, u0);
    v0 = Math.max(0, v0);
    u1 = Math.min(img.width, u1);
    v1 = Math.min(img.height, v1);
    if (u1 > u0 && v1 > v0) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, u0, v0, u1 - u0, v1 - v0, ext.x0 + u0 / sx, ext.z0 + v0 / sz, (u1 - u0) / sx, (v1 - v0) / sz);
    }
    // dim the map for the dark glass look
    ctx.fillStyle = 'rgba(8,12,24,.38)';
    ctx.fillRect(vx0, vz0, vx1 - vx0, vz1 - vz0);
  } else {
    // flat test scenes: subtle 50 m grid
    ctx.strokeStyle = 'rgba(120,150,200,.12)';
    ctx.lineWidth = mPerPx;
    ctx.beginPath();
    const g0x = Math.floor(vx0 / 50) * 50;
    const g0z = Math.floor(vz0 / 50) * 50;
    for (let x = g0x; x < vx1; x += 50) {
      ctx.moveTo(x, vz0);
      ctx.lineTo(x, vz1);
    }
    for (let z = g0z; z < vz1; z += 50) {
      ctx.moveTo(vx0, z);
      ctx.lineTo(vx1, z);
    }
    ctx.stroke();
  }
  drawLots(ctx, vx0, vz0, vx1, vz1, mPerPx);
  drawRoads(ctx, vx0, vz0, vx1, vz1, mPerPx, null);

  // police search area + cop vision cones
  const sa = store.search;
  if (sa) {
    const pulse = 0.5 + 0.5 * Math.sin(now * 4);
    ctx.beginPath();
    ctx.arc(sa.x, sa.z, sa.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,61,113,' + (0.1 + pulse * 0.08).toFixed(3) + ')';
    ctx.fill();
    ctx.lineWidth = mPerPx * 1.5;
    ctx.strokeStyle = 'rgba(255,61,113,.55)';
    ctx.stroke();
  }
  const cops = copsNear(P.x, P.z, R.range * 1.2);
  if (cops.length) {
    const flash = Math.floor(now * 4) % 2 === 0;
    for (let i = 0; i < cops.length; i++) {
      const e = cops[i];
      const yaw = entityYaw(e);
      const ang = Math.atan2(Math.cos(yaw), Math.sin(yaw));
      const cr = e.vehicle ? 46 : 32;
      ctx.beginPath();
      ctx.moveTo(e.pos.x, e.pos.z);
      ctx.arc(e.pos.x, e.pos.z, cr, ang - 0.55, ang + 0.55);
      ctx.closePath();
      ctx.fillStyle = flash ? 'rgba(92,141,255,.22)' : 'rgba(255,61,113,.2)';
      ctx.fill();
    }
  }

  // GPS route
  drawRoute(ctx, mPerPx, Math.max(3, 3.2 * dpr), P);

  // ---- screen space ----
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // POIs (in range only)
  const pois = G.world && G.world.pois;
  if (pois && pois.length) {
    const sz = 15 * dpr;
    const lim = c - sz * 0.6;
    for (let i = 0; i < pois.length; i++) {
      const q = pois[i];
      const st = poiStyle(q.type);
      if (st.prio < 1) continue;
      const dx = q.x - P.x;
      const dz = q.z - P.z;
      if (dx * dx + dz * dz > R.range * R.range * 1.1) continue;
      project(q.x, q.z);
      if (S.d > lim) continue;
      drawBadge(ctx, S.x, S.y, sz, st.icon, st.color, null);
    }
  }
  // cop dots
  if (cops.length) {
    const flash = Math.floor(now * 4) % 2 === 0;
    for (let i = 0; i < cops.length; i++) {
      const e = cops[i];
      project(e.pos.x, e.pos.z);
      if (S.d > c - 4 * dpr) continue;
      ctx.beginPath();
      ctx.arc(S.x, S.y, 3.6 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = (i + (flash ? 1 : 0)) % 2 ? '#5C8DFF' : '#FF3D71';
      ctx.fill();
      ctx.lineWidth = 1.2 * dpr;
      ctx.strokeStyle = 'rgba(0,0,0,.6)';
      ctx.stroke();
    }
  }
  // blips
  for (const bl of store.blips.values()) {
    if (bl.mapOnly || !blipPos(bl, B)) continue;
    const size = (bl.big ? 20 : 16) * bl.scale * dpr;
    project(B.x, B.z);
    clampToRim(size * 0.55);
    if (S.edge && !bl.edge) continue;
    let alpha = 1;
    if (bl.blink) alpha = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(now * 7));
    ctx.globalAlpha = alpha;
    const sc = S.edge ? 0.82 : 1;
    if (bl.icon) drawBadge(ctx, S.x, S.y, size * sc, bl.icon, bl.color, null);
    else {
      ctx.beginPath();
      ctx.arc(S.x, S.y, size * 0.32 * sc, 0, Math.PI * 2);
      ctx.fillStyle = bl.color;
      ctx.fill();
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = 'rgba(0,0,0,.65)';
      ctx.stroke();
    }
    // height caret
    const dy = B.y - P.y;
    if (!S.edge && Math.abs(dy) > 6) {
      const hx = S.x + size * 0.5;
      const hy = S.y - size * 0.42;
      ctx.beginPath();
      if (dy > 0) {
        ctx.moveTo(hx - 3 * dpr, hy + 2 * dpr);
        ctx.lineTo(hx, hy - 2 * dpr);
        ctx.lineTo(hx + 3 * dpr, hy + 2 * dpr);
      } else {
        ctx.moveTo(hx - 3 * dpr, hy - 2 * dpr);
        ctx.lineTo(hx, hy + 2 * dpr);
        ctx.lineTo(hx + 3 * dpr, hy - 2 * dpr);
      }
      ctx.closePath();
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // waypoint flag (edge clamped)
  const wp = store.waypoint;
  if (wp) {
    project(wp.x, wp.z);
    clampToRim(10 * dpr);
    drawBadge(ctx, S.x, S.y, 18 * dpr, 'pin', '#FF3D71', null);
  }

  // player arrow
  const pl = G.player;
  let yaw = 0;
  if (pl) {
    if (pl.vehicle && Number.isFinite(pl.vehicle.yaw)) yaw = pl.vehicle.yaw;
    else if (Number.isFinite(pl.yaw)) yaw = pl.yaw;
  }
  const head = Math.atan2(R.fx, R.fz);
  drawArrow(ctx, c, c, head - yaw, 7.5 * dpr, '#ffffff', 'rgba(6,8,16,.9)');

  // vignette + rim
  ctx.fillStyle = R.vignette;
  ctx.fillRect(0, 0, px, px);
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const pol = G.police;
  let rim = 'rgba(255,255,255,.26)';
  let rimW = 1.6 * dpr;
  if (pol && pol.level > 0) {
    if (pol.state === 'search') rim = 'rgba(255,210,63,.75)';
    else rim = Math.floor(now * 3) % 2 ? 'rgba(255,61,113,.95)' : 'rgba(92,141,255,.95)';
    rimW = 2.4 * dpr;
  }
  ctx.beginPath();
  ctx.arc(c, c, c - rimW / 2, 0, Math.PI * 2);
  ctx.lineWidth = rimW;
  ctx.strokeStyle = rim;
  ctx.stroke();
  // north tick
  const na = Math.atan2(-R.fx, -R.fz);
  const nr = c - 8.5 * dpr;
  const nx = c + Math.sin(na) * nr;
  const ny = c - Math.cos(na) * nr;
  ctx.beginPath();
  ctx.arc(nx, ny, 6.5 * dpr, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10,12,22,.9)';
  ctx.fill();
  ctx.lineWidth = 1.2 * dpr;
  ctx.strokeStyle = 'rgba(255,255,255,.5)';
  ctx.stroke();
  ctx.fillStyle = '#FF3D71';
  ctx.font = '800 ' + Math.round(8.5 * dpr) + 'px system-ui,sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', nx, ny + 0.5 * dpr);
  return true;
}

export const minimap = registerSystem({
  name: 'minimap',
  order: 27,
  runWhenPaused: true,

  /** the radar is drawn here (hud.js only provides the slot) */
  ownsRadar: true,

  /** the radar canvas (null before the HUD exists) */
  get canvas() {
    if (!R.mounted) mount();
    return R.canvas;
  },

  /** current radar range in meters (centre → rim) */
  get range() {
    return R.range;
  },

  addBlip(b) {
    return blipApi.addBlip(b);
  },
  removeBlip(id) {
    blipApi.removeBlip(id);
  },
  setWaypoint(x, z) {
    blipApi.setWaypoint(x, z);
  },
  setSearchArea(x, z, r) {
    blipApi.setSearchArea(x, z, r);
  },
  get waypoint() {
    return store.waypoint;
  },
  get route() {
    return store.route;
  },

  /** full map view state {open, zoom (css px per meter), cx, cz, filter} (read only) */
  get view() {
    const v = mapView.state;
    return { open: v.open, zoom: v.zoom, cx: v.cx, cz: v.cz, filter: v.filter };
  },

  /** setRange(meters | 0) — fixes the radar range (0 = automatic, speed / altitude based) */
  setRange(m) {
    R.rangeOverride = m > 0 ? m : 0;
    if (R.rangeOverride) R.range = R.rangeOverride;
  },

  /**
   * setZoom(level) — full map zoom: 0 = whole island, 1 = district, 2 = street, or a non-integer
   * scale in css px per meter (clamped to 3.2).
   */
  setZoom(z) {
    mapView.setZoom(z);
  },

  /** open(opts?) → true; opens the full map panel ({focus: {x, z}, zoom (as setZoom), select: poiId}) */
  open(opts) {
    if (ui.panelOpen === 'map') return true;
    return ui.openPanel('map', opts || null);
  },

  close() {
    if (ui.panelOpen === 'map') ui.closePanel();
  },

  toggle() {
    if (ui.panelOpen === 'map') this.close();
    else this.open();
  },

  get isOpen() {
    return ui.panelOpen === 'map';
  },

  /** draw() → true when the radar was redrawn (forces a redraw now) */
  draw() {
    if (!R.mounted && !mount()) return false;
    if (!R.px) resize();
    if (!R.px) return false;
    try {
      return drawRadar();
    } catch (err) {
      if (G.debug && G.debug.log) G.debug.log('minimap', err && err.message);
      return false;
    }
  },

  init() {
    mapView.init();
    G.events.on('renderer:resize', () => {
      resize();
      R.timer = 0;
    });
    G.events.on('ui:hudmode', () => {
      resize();
      R.timer = 0;
    });
    G.events.on('game:new', () => {
      store.blips.clear();
      blipApi.setWaypoint(null);
      blipApi.setSearchArea(null);
    });
  },

  start() {
    mount();
  },

  update(dt) {
    const rdt = (G.time && G.time.realDt) || dt;
    const now = G.time ? G.time.now : 0;
    const inp = G.input;
    if (inp && inp.btn && inp.btn('map').pressed && !(G.menus && G.menus.titleShown)) {
      if (ui.panelOpen === 'map') ui.closePanel();
      else if (!ui.panelOpen && !G.time.paused) this.open();
    }
    if (!G.time.paused) updateRoute(now);
    // smooth range
    const tgt = rangeTarget();
    R.range += (tgt - R.range) * (1 - Math.exp(-rdt * 1.4));
    if (store.search) store.search.t += rdt;
    // radar redraw ≤ 20 Hz while visible
    R.timer -= rdt;
    if (R.timer <= 0) {
      R.timer = 0.05;
      const hud = G.hud;
      const mode = ui.hudMode;
      const vis = hud && hud.visible !== false && mode !== 'cinematic' && mode !== 'photo' && mode !== 'hidden' && ui.panelOpen !== 'map';
      if (vis) {
        if (!R.mounted) mount();
        else if (R.needSize) resize();
        this.draw();
      }
    }
    mapView.tick(rdt);
  },
});

export default minimap;
