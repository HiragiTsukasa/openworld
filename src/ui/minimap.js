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
import { poiStyle, poiFound, RADAR_NEAR_M } from './poi.js';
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

// ------------------------------------------------------------------------------------------------
// radar icon declutter: category priority by range, screen-space collision culling, icon cap
// ------------------------------------------------------------------------------------------------

/** at most this many icons (blips + POIs + waypoint) on the radar; essential blips always show */
const ICON_CAP = 12;
/** radius (css px) kept clear around the player arrow */
const ARROW_R = 10;
const cand = []; // pooled candidates
let candN = 0;
const acc = []; // accepted candidates, highest score first
let accN = 0;
/** last radar draw: icon counts (tests / debug) */
const RS = { icons: 0, pois: 0, blips: 0, culled: 0, capped: 0, arrowHits: 0, minPrio: 1, range: 0, indoors: false, interior: '' };

function nextCand() {
  let o = cand[candN];
  if (!o) o = cand[candN] = { x: 0, y: 0, size: 0, score: 0, essential: false, isBlip: false, icon: null, color: '', alpha: 1, edge: false, dy: 0, sc: 1 };
  candN++;
  return o;
}

/** minimum POI priority for the current radar range (wide range → only the important places) */
function minPrioFor(range) {
  if (range <= 220) return 1;
  if (range <= 480) return 2;
  if (range <= 900) return 3;
  return 4;
}

function collectIcons(c, dpr, now) {
  candN = 0;
  RS.minPrio = minPrioFor(R.range);
  RS.range = R.range;
  // blips
  for (const bl of store.blips.values()) {
    if (bl.mapOnly || !blipPos(bl, B)) continue;
    const size = (bl.big ? 20 : 16) * bl.scale * dpr;
    project(B.x, B.z);
    clampToRim(size * 0.55);
    if (S.edge && !bl.edge) continue;
    const o = nextCand();
    o.x = S.x;
    o.y = S.y;
    o.edge = S.edge;
    o.sc = S.edge ? 0.82 : 1;
    o.size = size * o.sc;
    o.isBlip = true;
    o.essential = bl.route || bl.big || bl.edge;
    o.score = (o.essential ? 1000 : 500) + (bl.big ? 50 : 0) - Math.min(49, (S.d / c) * 10);
    o.icon = bl.icon;
    o.color = bl.color;
    o.alpha = bl.blink ? 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(now * 7)) : 1;
    o.dy = B.y - P.y;
  }
  // waypoint flag (edge clamped)
  const wp = store.waypoint;
  if (wp) {
    project(wp.x, wp.z);
    clampToRim(10 * dpr);
    const o = nextCand();
    o.x = S.x;
    o.y = S.y;
    o.edge = S.edge;
    o.sc = 1;
    o.size = 18 * dpr;
    o.isBlip = true;
    o.essential = true;
    o.score = 900;
    o.icon = 'pin';
    o.color = '#FF3D71';
    o.alpha = 1;
    o.dy = 0;
  }
  // POIs in range, by category priority
  const pois = G.world && G.world.pois;
  if (pois && pois.length && !RS.indoors) {
    const sz = 15 * dpr;
    const lim = c - sz * 0.6;
    const r2 = R.range * R.range * 1.1;
    const near2 = RADAR_NEAR_M * RADAR_NEAR_M;
    for (let i = 0; i < pois.length; i++) {
      const q = pois[i];
      const st = poiStyle(q.type);
      if (st.radar === 0) continue;
      const dx = q.x - P.x;
      const dz = q.z - P.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      if (st.radar === 2) {
        if (d2 > near2 || R.range > 260 || poiFound(q)) continue;
      } else if (st.prio < RS.minPrio) continue;
      project(q.x, q.z);
      if (S.d > lim) continue;
      const o = nextCand();
      o.x = S.x;
      o.y = S.y;
      o.edge = false;
      o.sc = 1;
      o.size = sz;
      o.isBlip = false;
      o.essential = false;
      o.score = (st.radar === 2 ? 3 : st.prio) * 10 + 9 - Math.min(9, (Math.sqrt(d2) / R.range) * 9);
      o.icon = st.icon;
      o.color = st.color;
      o.alpha = 1;
      o.dy = 0;
    }
  }
  // sort by score (insertion sort on the pooled list: no allocation)
  for (let i = 1; i < candN; i++) {
    const o = cand[i];
    let j = i - 1;
    while (j >= 0 && cand[j].score < o.score) {
      cand[j + 1] = cand[j];
      j--;
    }
    cand[j + 1] = o;
  }
  // place: arrow zone first, then by score with collision culling and the cap
  accN = 0;
  RS.culled = RS.capped = RS.pois = RS.blips = RS.arrowHits = 0;
  const ar = ARROW_R * dpr;
  // the north tick on the rim is kept clear too
  const na = Math.atan2(-R.fx, -R.fz);
  const nr = c - 8.5 * dpr;
  const nx = c + Math.sin(na) * nr;
  const ny = c - Math.cos(na) * nr;
  const nrr = 6.5 * dpr;
  for (let i = 0; i < candN; i++) {
    const o = cand[i];
    const r = o.size * 0.5;
    const ax = o.x - c;
    const ay = o.y - c;
    const onArrow = ax * ax + ay * ay < (ar + r) * (ar + r) * 0.92;
    if (!o.essential) {
      let hit = onArrow;
      const tx = o.x - nx;
      const ty = o.y - ny;
      if (tx * tx + ty * ty < (nrr + r) * (nrr + r) * 0.85) hit = true;
      for (let j = 0; j < accN && !hit; j++) {
        const p = acc[j];
        const dx = p.x - o.x;
        const dy = p.y - o.y;
        const rr = (p.size * 0.5 + r) * 0.92;
        if (dx * dx + dy * dy < rr * rr) hit = true;
      }
      if (hit) {
        RS.culled++;
        continue;
      }
      if (accN >= ICON_CAP) {
        RS.capped++;
        continue;
      }
    }
    acc[accN++] = o;
    if (o.isBlip) RS.blips++;
    else RS.pois++;
    if (onArrow) RS.arrowHits++;
  }
  RS.icons = accN;
}

function drawIconCand(ctx, o, dpr) {
  ctx.globalAlpha = o.alpha;
  if (o.icon) drawBadge(ctx, o.x, o.y, o.size, o.icon, o.color, null);
  else {
    ctx.beginPath();
    ctx.arc(o.x, o.y, o.size * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = o.color;
    ctx.fill();
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = 'rgba(0,0,0,.65)';
    ctx.stroke();
  }
  // height caret (blips only)
  if (o.isBlip && !o.edge && Math.abs(o.dy) > 6) {
    const hx = o.x + o.size * 0.5;
    const hy = o.y - o.size * 0.42;
    ctx.beginPath();
    if (o.dy > 0) {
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

/** "屋内" caption + pill with the interior's name (lower half of the radar). A long name goes on
 * two lines split at a space / ・ (balanced), and a line still too wide is condensed
 * (fillText maxWidth) — never cut with "…". */
let pillName = null;
const pillLines = ['', ''];
let pillN = 1;
function splitPill(ctx, name, maxW) {
  pillLines[0] = name;
  pillLines[1] = '';
  pillN = 1;
  if (ctx.measureText(name).width <= maxW) return;
  let best = -1;
  let bestW = Infinity;
  for (let i = 1; i < name.length - 1; i++) {
    const ch = name[i];
    if (ch !== ' ' && ch !== '　' && ch !== '・' && ch !== '/') continue;
    const a = name.slice(0, ch === '・' || ch === '/' ? i + 1 : i);
    const b = name.slice(i + 1);
    const w = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
    if (w < bestW) {
      bestW = w;
      best = i;
    }
  }
  if (best < 0) {
    // no separator: split a long run in the middle only when condensing would go below ~70 %
    if (ctx.measureText(name).width <= maxW / 0.7 || name.length < 6) return;
    best = Math.ceil(name.length / 2);
    pillLines[0] = name.slice(0, best);
    pillLines[1] = name.slice(best);
  } else {
    const ch = name[best];
    pillLines[0] = name.slice(0, ch === '・' || ch === '/' ? best + 1 : best);
    pillLines[1] = name.slice(best + 1);
  }
  pillN = 2;
}
function drawInteriorPill(ctx, c, px, dpr) {
  const cur = G.interiors && G.interiors.current;
  const name = (cur && (cur.name || (cur.poi && cur.poi.name))) || '';
  RS.interior = name;
  const fs = Math.round(9.5 * dpr);
  ctx.font = '800 ' + fs + 'px "Hiragino Sans","Noto Sans JP",system-ui,sans-serif';
  // the pill sits at 0.26 r below the centre: the radar disc is ~0.85 px wide there
  const maxW = px * 0.74;
  if (name !== pillName) {
    pillName = name;
    splitPill(ctx, name || '屋内', maxW);
  }
  let tw = ctx.measureText(pillLines[0]).width;
  if (pillN > 1) tw = Math.max(tw, ctx.measureText(pillLines[1]).width);
  tw = Math.min(tw, maxW);
  const lh = fs * 1.18;
  const h = lh * pillN + 7 * dpr;
  const w = tw + 14 * dpr;
  const y = c + px * 0.26 + (pillN > 1 ? lh * 0.3 : 0);
  const x0 = c - w / 2;
  const y0 = y - h / 2;
  const rr = Math.min(h / 2, 11 * dpr);
  ctx.beginPath();
  ctx.moveTo(x0 + rr, y0);
  ctx.lineTo(x0 + w - rr, y0);
  ctx.arc(x0 + w - rr, y0 + rr, rr, -Math.PI / 2, 0);
  ctx.lineTo(x0 + w, y0 + h - rr);
  ctx.arc(x0 + w - rr, y0 + h - rr, rr, 0, Math.PI / 2);
  ctx.lineTo(x0 + rr, y0 + h);
  ctx.arc(x0 + rr, y0 + h - rr, rr, Math.PI / 2, Math.PI);
  ctx.lineTo(x0, y0 + rr);
  ctx.arc(x0 + rr, y0 + rr, rr, Math.PI, Math.PI * 1.5);
  ctx.closePath();
  ctx.fillStyle = 'rgba(10,12,22,.92)';
  ctx.fill();
  ctx.lineWidth = 1.2 * dpr;
  ctx.strokeStyle = 'rgba(45,226,230,.7)';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (pillN > 1) {
    ctx.fillText(pillLines[0], c, y - lh / 2 + 0.5 * dpr, maxW);
    ctx.fillText(pillLines[1], c, y + lh / 2 + 0.5 * dpr, maxW);
  } else ctx.fillText(pillLines[0], c, y + 0.5 * dpr, maxW);
  if (name) {
    ctx.font = '800 ' + Math.round(8 * dpr) + 'px "Hiragino Sans","Noto Sans JP",system-ui,sans-serif';
    ctx.fillStyle = 'rgba(45,226,230,.95)';
    ctx.fillText('屋内', c, c - px * 0.22);
  }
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
  } else if (ext.pending) {
    // the map image is still being painted (the first seconds after the loading screen): roads
    // and icons on plain dark glass
    ctx.fillStyle = 'rgb(17,27,40)';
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
  const indoors = !!(G.interiors && G.interiors.isIndoors);
  RS.indoors = indoors;
  if (!indoors) RS.interior = '';
  collectIcons(c, dpr, now);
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
  // icons: lowest score first so the most important ones end on top
  for (let i = accN - 1; i >= 0; i--) drawIconCand(ctx, acc[i], dpr);

  // interior: dim the radar, the name pill is drawn after the arrow
  if (indoors) {
    ctx.fillStyle = 'rgba(5,7,14,.62)';
    ctx.fillRect(0, 0, px, px);
  }

  // player arrow — always on top: dark halo + outlined arrow
  const pl = G.player;
  let yaw = 0;
  if (pl) {
    if (pl.vehicle && Number.isFinite(pl.vehicle.yaw)) yaw = pl.vehicle.yaw;
    else if (Number.isFinite(pl.yaw)) yaw = pl.yaw;
  }
  const head = Math.atan2(R.fx, R.fz);
  ctx.beginPath();
  ctx.arc(c, c, ARROW_R * dpr, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6,8,16,.45)';
  ctx.fill();
  ctx.lineWidth = 1.2 * dpr;
  ctx.strokeStyle = 'rgba(45,226,230,.55)';
  ctx.stroke();
  drawArrow(ctx, c, c, head - yaw, 7.5 * dpr, '#ffffff', 'rgba(6,8,16,.95)');
  if (indoors) drawInteriorPill(ctx, c, px, dpr);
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

  /**
   * last radar draw (read only): {icons, pois, blips, culled, capped, arrowHits, minPrio, range,
   * indoors, interior} — icons ≤ 12 except essential blips (route / big / edge), arrowHits counts
   * drawn icons overlapping the player arrow (only essential ones can).
   */
  get radarStats() {
    return RS;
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

  /**
   * full map view state {open, zoom (css px per meter), cx, cz, filter, pois (POIs drawn),
   * poiTypes (their types), blipKinds (kinds of the blips drawn)} of the last drawn frame (read only)
   */
  get view() {
    const v = mapView.state;
    return { open: v.open, zoom: v.zoom, cx: v.cx, cz: v.cz, filter: v.filter, pois: v.drawnPois | 0, poiTypes: v.poiTypes.slice(), blipKinds: v.blipKinds.slice() };
  },

  /** setMapFilter(categoryId) — the full map's category chip ('all', 'base', 'shop', …) */
  setMapFilter(id) {
    mapView.setFilter(id);
  },

  /** full map street-zoom terrain tiles {ready, pending, built, wanted} (read only) */
  get mapTiles() {
    return mapView.tileStats;
  },

  /** flushMapTiles(maxMs) → tiles still missing: builds the open full map's visible tiles now (tests / shots) */
  flushMapTiles(maxMs) {
    return mapView.flushTiles(maxMs);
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
    const redraw = () => {
      R.timer = 0;
    };
    G.events.on('interior:enter', redraw);
    G.events.on('interior:exit', redraw);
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
